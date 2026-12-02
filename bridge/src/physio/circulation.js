// 循环系统（影子）：心率、血压、外周血管（手脚的血流）、核心体温和手脚温度、出汗。
//
// 体温：设定点 = 她自己的基础体温 + 昼夜起伏（醒后十来个小时最高、醒前最低）+ 周期后半段升一点 + 发烧；
//       冷了外周血管收紧（血少往手脚走，手脚先凉，核心体温保住），太冷才往下掉、开始发抖；热了血管扩张、出汗。
// 身边的温度：屋里按灯塔的暖柱算（外面再冷屋里也不会太冷），露台 / 外廊 / 门廊按室外体感温度，
//            泡澡按热水，睡着盖被按被窝，睡在外面要看有没有人给她盖毯子。
// 心率、血压：静息值 + 肾上腺素 / 去甲肾上腺素 + 在动 + 发烧 + 缺水 + 咖啡因；睡着降下来（夜间血压下沉）。

import { COMMON as C, USUAL_CLO } from './params.js';
import { tempCircadian } from './core.js';
import { clamp01, clampTo, r1, r2, r3, ramp, toward } from './util.js';


/**
 * 她身边的温度（°C）。cover：身上的毯子（0～1）。
 * env.clo（2026-11-10）：穿的衣服多保暖（度，见 shadow.js 的 warmthOfOutfit），没穿 / 不知道就是 undefined，当平常衣服。
 */
export function effectiveTemp(env = {}, { asleep = false, cover = 0 } = {}) {
  const out = Number.isFinite(env.feelsC) ? env.feelsC : Number.isFinite(env.tempC) ? env.tempC : 15;
  const wind = Math.max(0, (Number(env.windLevel) || 0) - 3);
  const clo = Number.isFinite(env.clo) ? env.clo : null;

  if (env.bath) return C.bathTemp;

  if (env.outdoors) return out - wind + (asleep ? 6 * clamp01(cover) : (clo ?? USUAL_CLO));

  // 2026-11-19 灯室（玻璃屋）的屋温是算出来的（aircon.js：开没开空调、外面多冷多热、有没有太阳）：睡着盖着被也跟着屋温走一点，醒着照屋温，送风再凉一度
  if (Number.isFinite(env.roomC)) return asleep && env.sleepBed === false ? env.roomC + 1 + 4 * clamp01(cover) : asleep ? C.bedTemp + 0.3 * (env.roomC - C.indoorBase) + clamp01(cover) : env.roomC - (env.fan ? 1 : 0) + (clo === null ? 0 : 0.5 * (clo - USUAL_CLO));

  if (asleep && env.sleepBed === false) { // 2026-11-28 没在床上睡（沙发、躺椅、桌边）：屋里多少度就多少度，盖了毯子暖四度
    const t0 = Number.isFinite(env.tempC) ? env.tempC : 15;

    return clampTo(C.indoorBase + 0.2 * (t0 - 15), C.indoorMin, C.indoorMax) + 1 + 4 * clamp01(cover);
  }

  if (asleep) return C.bedTemp + clamp01(cover);

  const t = Number.isFinite(env.tempC) ? env.tempC : 15;

  return clampTo(C.indoorBase + 0.2 * (t - 15), C.indoorMin, C.indoorMax) + (clo === null ? 0 : 0.5 * (clo - USUAL_CLO)); // 屋里穿得比平常多少，差一半
}

export const SYSTEM = {
  id: 'circulation',
  name: '循环',
  stage: '已做',
  phase: 'post',
  step(s, ctx, dt) {
    const {P} = ctx;
    const T = s.temp;
    const {h} = s;
    const bathing = ctx.env.bath || (s.skin?.bathMin ?? 0) > 0;
    const eff = effectiveTemp({ ...ctx.env, bath: bathing }, { asleep: ctx.asleep, cover: s.skin?.cover ?? 0 }) - (bathing ? 0 : (ctx.env.outdoors ? 3 : 1.5) * clamp01(s.skin?.hairWet ?? 0)); // 2026-11-28 湿头发 // bathMin：2026-11-10 冲澡泡澡的那几分钟
    T.eff = r1(eff);
    T.setpoint = P.tempBase + tempCircadian(ctx.tau) + (s.cyc?.tempShift ?? 0) + (s.imm?.fever ?? 0);

    const coldL = ramp(22 - eff, 0, 14);
    const heatL = ramp(eff - 28, 0, 6);
    // 外周血管：冷了收紧，热了 / 发烧退的时候扩张；入睡时手脚的血管会张开一点（散热好睡）
    const perfT = clampTo(0.6 - 0.55 * coldL + 0.4 * heatL + 1.2 * (T.core - T.setpoint) - 0.25 * (h.noradrenaline - 0.25) + (ctx.asleep ? 0.12 : 0), 0.05, 1);
    s.circ.perf = toward(s.circ.perf, perfT, dt, 5);
    const {perf} = s.circ;

    // 发抖：手冰了、又真冷，肌肉自己产热
    T.shiver = r3(coldL > 0.4 && T.hand < 20 ? ramp(20 - T.hand, 0, 6) * coldL : 0);
    const coldDrop = 0.5 * coldL * (1 - perf) * (1 - 0.5 * T.shiver);
    const coreT = T.setpoint + 0.6 * s.act - coldDrop + 0.3 * heatL;
    T.core = toward(T.core, coreT, dt, C.coreHalfLife);
    T.hand = toward(T.hand, eff + (T.core - eff) * (0.3 + 0.62 * perf), dt, C.handHalfLife);
    T.foot = toward(T.foot, eff + (T.core - eff) * (0.25 + 0.6 * perf), dt, C.handHalfLife * 1.5);

    // 出汗（毫升/分）：太热或体温高过设定点
    s.circ.sweat = r3(0.6 * heatL + 4 * Math.max(0, T.core - T.setpoint - 0.25) + 2 * s.act * heatL);
    s.water.deficit += s.circ.sweat * dt;

    const dry = clamp01((s.water.deficit - 800) / 1500);
    const hrT = (ctx.asleep ? P.sleepHr : P.restHr) + 35 * (h.adrenaline - 0.06) + 14 * (h.noradrenaline - 0.25) + 75 * s.act
      + 10 * Math.max(0, T.core - T.setpoint) + 8 * dry + 6 * s.sig.caffF + 10 * T.shiver + 10 * (h.thyroid - 0.5) + 18 * (s.skin?.flush ?? 0); // flush：2026-11-06 说梗难为情，心跳快一下
    s.circ.hr = toward(s.circ.hr, hrT, dt, C.hrHalfLife);
    const sysT = P.sys + 16 * (h.noradrenaline - 0.25) + 10 * (h.adrenaline - 0.06) + 22 * s.act + 10 * (1 - perf) * coldL + 4 * s.sig.caffF
      + 8 * (s.chronic.cort - 0.3) - (ctx.asleep ? 10 : 0) - 8 * dry;
    const diaT = P.dia + 9 * (h.noradrenaline - 0.25) + 4 * s.act + 6 * (1 - perf) * coldL - (ctx.asleep ? 7 : 0) + 4 * (s.chronic.cort - 0.3) - 4 * dry;
    s.circ.sys = toward(s.circ.sys, sysT, dt, 3);
    s.circ.dia = toward(s.circ.dia, diaT, dt, 3);
  },
  view(s) {
    const T = s.temp;

    return {
      hr: Math.round(s.circ.hr), sys: Math.round(s.circ.sys), dia: Math.round(s.circ.dia),
      perfusion: r3(s.circ.perf), // 手脚的血流（0 收得很紧，0.6 平常，1 全开）
      core: r2(T.core), setpoint: r2(T.setpoint), hand: r1(T.hand), foot: r1(T.foot), around: T.eff, shiver: T.shiver, sweat: s.circ.sweat,
      coldHands: T.hand < 26,
    };
  },
};
