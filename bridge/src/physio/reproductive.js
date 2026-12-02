// 生殖周期（影子，骨架已能算）：约二十八天一轮，经期、卵泡期、排卵、黄体期、经前。
//
// 第几天：从 params.js 里每人的起点日期按北京日期数（固定的，不随机；以后可以改成跟着生活方式变长变短）。
// 雌激素：经期低，排卵前一路升到最高，排卵后掉一下，黄体期中段再起一个小峰，经前落下来。
// 孕激素：排卵前几乎没有，排卵后一周左右最高；它让体温升零点三度上下。
// 疼不疼看「生活方式负担」（近十来天的滑动平均）：睡眠债、长期压力、长期冷、作息乱、久坐。
//   作息健康 → 负担低 → 经期不疼（老大定的：生活方式健康就不痛经）；负担越高，经期头三天越疼，经前越难受。
// 注：10-31 老大说过「不做经期」，11-05 的派活又要做；这里只是影子，只算只显示，开不开等老大看了再定。

import { COMMON as C, PEOPLE } from './params.js';
import { clamp01, mod, r2, r3, ramp, toward } from './util.js';

const DAY = 86_400e3;
const bell = (x, mu, sd) => Math.exp(-((x - mu) ** 2) / (2 * sd * sd));

/** 周期第几天（1 起）。 */
export function cycleDay(dayStr, anchor, len) {
  const d = Math.round((Date.parse(`${dayStr}T00:00:00Z`) - Date.parse(`${anchor}T00:00:00Z`)) / DAY);

  return mod(d, len) + 1;
}

/** 这一天的雌激素、孕激素目标（相对 0～1）和阶段。 */
export function cycleHormones(day, len = 28) {
  const ov = len - 14;
  let estrogen;

  if (day < ov) estrogen = 0.2 + 0.7 * ramp(day, 5, ov - 1);
  else if (day <= ov + 2) estrogen = 0.9 - 0.5 * (day - ov) / 2;
  else estrogen = 0.4 + 0.2 * bell(day, ov + 7, 3) - 0.2 * ramp(day, len - 3, len);

  const progesterone = day <= ov ? 0.05 : 0.05 + 0.85 * bell(day, ov + 7, 3.5);
  const phase = day <= 5 ? 'menses' : day >= ov - 1 && day <= ov + 1 ? 'ovulation' : day < ov ? 'follicular' : day > len - 4 ? 'premenstrual' : 'luteal';

  return { estrogen, progesterone, phase };
}

export const PHASE_NAME = Object.freeze({ menses: '经期', follicular: '卵泡期', ovulation: '排卵前后', luteal: '黄体期', premenstrual: '经前' });

export const SYSTEM = {
  id: 'reproductive',
  name: '生殖周期',
  stage: '骨架（能算，待校准）',
  init(s) { s.cyc = { day: 1, phase: 'follicular', risk: 0.12, cramps: 0, pms: 0, tempShift: 0 }; },
  step(s, ctx, dt) {
    const P = PEOPLE[s.who];
    const c = s.cyc;
    c.day = cycleDay(ctx.day, P.cycleAnchor, P.cycleLen);
    const t = cycleHormones(c.day, P.cycleLen);
    c.phase = t.phase;
    s.sig.estrTarget = t.estrogen;
    s.sig.progTarget = t.progesterone;
    c.tempShift = r2(0.3 * clamp01((s.h.progesterone - 0.1) / 0.7));
    const inst = 0.35 * s.sig.debtF + 0.2 * clamp01((s.chronic.stress - 0.3) / 0.5) + 0.2 * clamp01(s.chronic.chill * 3)
      + 0.15 * clamp01(s.sleep.lastIrregular ?? 0) + 0.1 * (s.mus?.stiff ?? 0);
    c.risk = toward(c.risk, inst, dt, C.lifestyleHalfLife);
    const dayW = [1, 0.8, 0.4][c.day - 1] ?? 0;
    c.cramps = r3(ramp(c.risk, C.crampFrom, C.crampFrom + C.crampSpan) * dayW);
    c.pms = r3(c.phase === 'premenstrual' ? 0.6 * ramp(c.risk, 0.25, 0.65) : 0);
    s.sig.pain += c.cramps;
  },
  view(s) {
    const c = s.cyc;

    return { day: c.day, len: PEOPLE[s.who].cycleLen, phase: c.phase, phaseName: PHASE_NAME[c.phase], estrogen: r3(s.h.estrogen), progesterone: r3(s.h.progesterone), tempShift: c.tempShift, lifestyleLoad: r3(c.risk), cramps: c.cramps, pms: c.pms };
  },
};
