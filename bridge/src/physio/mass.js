// 体重（2026-11-10，影子）：吃进来的和用掉的差，慢慢变成比平常重了 / 轻了多少。
//
// 人设里没写过她们的身高体重，这里不编具体数字，只记「比平常」差多少公斤；具体多重以后让她们自己定。
// 约 7700 千卡合一公斤。体重变了消耗也跟着变（digestion.js 的 kout），所以不会一路往一个方向走。
// 称出来的数还带着当下的水和吃下去的东西，一天里上下差零点几公斤是正常的。

import { COMMON as C } from './params.js';
import { clampTo, r1, r3, toward } from './util.js';

const KCAL_PER_KG = 7700;
const massOf = (s) => (s.mass ||= { deltaKg: 0, week: 0 });

export const SYSTEM = {
  id: 'mass',
  name: '体重',
  stage: '骨架（能算，待校准）',
  init(s) { massOf(s); },
  step(s, ctx, dt) {
    const m = massOf(s);
    m.deltaKg = clampTo(m.deltaKg + (s.sig.netKcal || 0) / KCAL_PER_KG, -C.massDeltaMax, C.massDeltaMax);
    m.week = toward(m.week, m.deltaKg, dt, 7 * 24 * 60); // 一周的趋势
  },
  view(s) {
    const m = massOf(s);
    const fluidKg = ((s.gut?.vol ?? 0) + (s.water?.bladder ?? 0) - (s.water?.deficit ?? 0)) / 1000;

    return { deltaKg: r3(m.deltaKg), scaleDeltaKg: r1(m.deltaKg + fluidKg), trendKg: r3(m.deltaKg - m.week) };
  },
};
