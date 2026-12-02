// 呼吸系统（影子）：呼吸快慢、血氧、说话唱歌耗的那口气、叹气。
//
// 呼吸频率：醒着十四次上下，睡着十二次；动起来、发烧、惊一下、心里紧都会快。
// 「气」：一口气 0～1。说话（她发出去一条话）、唱歌都用掉一些，一两分钟就回来；
//        连着说很多、又在动，气就不够——喘、叹气多。
// 叹气：人平常一小时自发叹十来次（给肺泡重新撑开），压力大、气不够、疼的时候多。
//       用累加器数，不用随机数：每分钟加「这一小时该叹几次 / 60」，满一次记一次。

import { COMMON as C } from './params.js';
import { bump, clamp01, r1, r3, toward } from './util.js';

export const SYSTEM = {
  id: 'respiration',
  name: '呼吸',
  stage: '已做',
  phase: 'post',
  onEvent(s, ev) {
    // 2026-11-10：打字不费气，只有真开口（发语音，voice: true）才费；次数照记
    if (ev.type === 'talk') { if (ev.voice) s.resp.air = Math.max(0, s.resp.air - C.airPerMessage * Math.max(1, Number(ev.n) || 1)); bump(s, 'talk', Math.max(1, Number(ev.n) || 1)); }

    if (ev.type === 'sing') { s.resp.air = Math.max(0, s.resp.air - 0.35); bump(s, 'sing'); }
  },
  step(s, ctx, dt) {
    const r = s.resp;
    const fever = Math.max(0, s.temp.core - s.temp.setpoint);
    const demand = 1 + 3 * s.act + 0.4 * s.h.adrenaline + 0.5 * fever + 0.3 * (s.temp.shiver ?? 0);
    r.air = toward(r.air, 1, dt, C.airRecoverHalfLife * (1 + 2 * s.act));
    const short = r.air < 0.35;
    const rateT = (ctx.asleep ? C.respSleep : C.respBase) * (0.75 + 0.25 * demand) + 4 * s.imp.acute + (ctx.asleep ? 0 : 3 * s.sig.stress) + (short ? 3 : 0) + 3 * (1 - r.air) + 2 * fever; // 说着话换气多，气不够就喘
    r.rate = toward(r.rate, rateT, dt, 1);
    r.spo2 = toward(r.spo2, 98.2 - (ctx.asleep ? 0.8 : 0) - 1.5 * clamp01(s.imm?.inflam ?? 0) - (short ? 0.4 : 0), dt, 2);
    r.sighsH = C.sighsPerHour * (1 + 0.8 * s.sig.stress + (r.air < 0.5 ? 0.8 : 0) + 0.5 * clamp01(s.sig.pain)) * (ctx.asleep ? 0.5 : 1);
    r.sighAcc += r.sighsH / 60 * dt;

    while (r.sighAcc >= 1) { r.sighAcc -= 1; bump(s, 'sigh'); }
  },
  view(s) {
    const r = s.resp;

    return { rate: r1(r.rate), spo2: r1(r.spo2), air: r3(r.air), breathless: r.air < 0.35, sighsPerHour: r1(r.sighsH), sighsToday: s.count.sigh || 0 };
  },
};
