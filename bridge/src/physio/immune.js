// 免疫（影子，骨架已能算）：跟睡眠、消化、冷接上——吃坏了、着凉了。
//
// 底子（reserve 0～1）：睡眠债、长期压力（皮质醇长期偏高）、长期吃不够都会让它慢慢变差（两天的尺度）。
// 着凉：手凉、体温往下掉的时候攒「冷量」（六小时退一半）。冷量超过门槛、底子又不好，才会种下感冒；
//       感冒自己会长，底子好的清得掉（清除速度看底子），底子差的就发起来：发炎 → 发烧（体温设定点往上调）→ 皮质醇、心率跟着变。
//       底子好的人冷一下也没事——不是随机的「今天倒霉」。
// 吃坏了：厨房日志里写着「已经放坏了」的那一口，过两三个小时肠胃开始闹（胃排得慢、拉肚子、肚子疼），十来个小时退一半。

import { COMMON as C } from './params.js';
import { bump, clamp01, decay, fracOf, r2, r3, ramp, toward } from './util.js';

export const SYSTEM = {
  id: 'immune',
  name: '免疫',
  stage: '骨架（能算，待校准）',
  init(s) { s.imm = { reserve: 0.85, chill: 0, infect: 0, inflam: 0, gutDose: 0, gut: 0, fever: 0, adapt: 0 }; },
  onEvent(s, ev) {
    if (ev.type === 'spoiled') { s.imm.gutDose += 0.7; bump(s, 'spoiled'); }

    if (ev.type === 'collapse') { s.imm.collapseMin = 360; s.imm.reserve = Math.max(0, (s.imm.reserve ?? 0.85) - 0.08); bump(s, 'collapse'); } // 2026-11-28 累到原地倒下就睡：身体不适，虚上半天
  },
  step(s, ctx, dt) {
    const m = s.imm;
    const reserveT = 1 - 0.35 * s.sig.debtF - 0.25 * clamp01((s.chronic.cort - 0.35) / 0.4) - 0.15 * clamp01(-s.chronic.kcal / 1500)
      - 0.15 * ramp(s.sleep?.chronicH ?? 0, 1, 5) - 0.12 * (s.diet?.nutri ?? 0); // 2026-11-27 长期缺觉、吃得差（缺蔬果蛋白纤维）也拖底子
    m.reserve = toward(m.reserve, reserveT, dt, C.reserveHalfLife);
    const T = s.temp;
    const chilling = ramp(22 - T.hand, 0, 8) + ramp(T.setpoint - T.core - 0.15, 0, 0.5);
    m.chill = decay(m.chill + chilling * dt, dt, C.chillHalfLife);

    if (m.chill > C.chillThreshold) m.infect += 0.0004 * (m.chill / C.chillThreshold - 1) * (1 - m.reserve) * dt;

    // 2026-11-18 后天的那一层：病着的时候身体慢慢练出对付它的本事（头两天还没起作用，约五天练满），练出来就清得掉，底子差也一样，只是好得慢；
    // 好了以后这份本事慢慢淡（两周剩一半）。原来只靠底子清，底子低于 0.7 左右感冒就永远好不了（两人 11-10 起一直发烧到 11-18）。
    const adapt = m.adapt ?? 0;
    m.adapt = m.infect > 0.01 ? Math.min(1, adapt + dt / C.adaptRiseMin) : decay(adapt, dt, C.adaptHalfLife);
    m.infect = Math.max(0, m.infect + (C.infectGrow * m.infect * (1 - m.infect) - C.infectClear * (m.reserve + C.adaptClear * ramp(m.adapt, C.adaptLag, 1)) * m.infect) * dt);

    if (m.infect < 1e-4) m.infect = 0;

    m.inflam = toward(m.inflam, ramp(m.infect, 0.05, 0.5), dt, 60);
    // 吃坏了：先潜伏（三小时转一半），再慢慢好
    if ((m.collapseMin || 0) > 0) { m.collapseMin = Math.max(0, m.collapseMin - dt); s.sig.illness = Math.max(s.sig.illness || 0, 0.35); }
    const t = m.gutDose * fracOf(dt, 180);
    m.gutDose -= t;
    m.gut = clamp01(decay(m.gut + t, dt, C.gutClearHalfLife * (1.5 - m.reserve)));
    m.fever = r2(1.2 * m.inflam);
    s.sig.illness = Math.max(s.sig.illness, m.inflam, m.gut);
    s.sig.pain += 0.3 * m.inflam;
  },
  view(s) {
    const m = s.imm;
    const phase = m.inflam > 0.3 ? '病着' : m.infect > 0.02 ? '在扛' : m.gut > 0.2 ? '肠胃闹着' : '没事';

    return { collapsed: (m.collapseMin || 0) > 0 ? 1 : 0, reserve: r3(m.reserve), chill: Math.round(m.chill), chillThreshold: C.chillThreshold, infection: r3(m.infect), adapted: r3(m.adapt ?? 0), inflammation: r3(m.inflam), fever: m.fever, gutUpset: r3(m.gut), phase };
  },
};
