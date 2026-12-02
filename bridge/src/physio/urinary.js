// 泌尿系统（影子，骨架已能算）：肾（管体内的水）、膀胱（憋、上厕所）。
//
// 水的账：吃喝进来的水在小肠吸收（digestion.js），不知不觉蒸发掉一些（皮肤和呼吸），出汗（circulation.js），尿。
//   deficit > 0 是缺水（毫升），< 0 是喝多了。
// 肾：缺水时尿浓、尿少；喝多了多出来的很快尿掉；睡着时抗利尿激素多，尿只有白天一半不到；咖啡因、冷会多尿一点。
// 膀胱：醒着憋到三百五十毫升左右就去上厕所（影子里自动算她去了）；睡着憋到四百五十会被憋醒（只记下来）。
// 喝水：她们自己喝（kitchen drink、下午茶 → 动静 drink）算真的；醒着另按每小时随手喝一点算（params.habitualSipMlPerH），
//   真喝的那几杯先抵掉随手喝的（digestion.js sipCredit，2026-11-11），不重复算。

import { COMMON as C } from './params.js';
import { bump, clamp01, clampTo, r3, ramp } from './util.js';

export const SYSTEM = {
  id: 'urinary',
  name: '泌尿',
  stage: '骨架（能算，待校准）',
  init(s) { s.water.nightUrgeOn = false; },
  // 2026-11-08：她自己上了厕所（bathroom.js → 动静 toilet）。没什么可尿的时候（五十毫升以下）不算一次
  onEvent(s, ev) { if (ev.type === 'pee' && s.water.bladder > 50) { s.water.bladder = 20; bump(s, 'pee'); } },
  step(s, ctx, dt) {
    const w = s.water;
    w.deficit += C.insensibleMl * (1 + 0.3 * s.act + 0.2 * (s.resp.rate / 14 - 1)) * dt;
    const hydr = clampTo(1 - w.deficit / 1500, 0.25, 1.3);
    const coldL = ramp(22 - (s.temp.eff ?? 21), 0, 14);
    const urine = C.urineBase * hydr * (ctx.asleep ? C.urineNightFactor : 1) + Math.max(0, -w.deficit) / 90 + 0.3 * s.sig.caffF + 0.15 * coldL;
    w.urine = r3(urine);
    w.bladder += urine * dt;
    w.deficit += urine * dt;

    // 2026-11-21 身体接上：尿意由身上那句告诉她（src/body-felt.js），她自己 bathroom toilet 去；只有憋到 bladderHoldMax 才替她去一趟（lastAutoAt 让身上那句说一声）
    if (!ctx.asleep && w.bladder >= C.bladderHoldMax) { w.bladder = 20; w.lastAutoAt = ctx.realMs || 0; bump(s, 'pee'); bump(s, 'peeAuto'); }

    if (ctx.asleep && w.bladder >= C.bladderNightWake && !w.nightUrgeOn) { w.nightUrgeOn = true; bump(s, 'nightUrge'); }

    if (!ctx.asleep) w.nightUrgeOn = false;

    s.sig.thirst = ramp(w.deficit, C.thirstStart, C.thirstStart + 1200);
    s.sig.pain += 0.3 * ramp(w.bladder, C.bladderVoid, C.bladderNightWake + 100);
  },
  view(s) {
    const w = s.water;

    return {
      deficitMl: Math.round(w.deficit), thirst: r3(s.sig.thirst ?? 0), urinePerMin: w.urine, bladderMl: Math.round(w.bladder),
      urge: r3(clamp01(w.bladder / C.bladderVoid)), peeToday: s.count.pee || 0, nightUrge: s.count.nightUrge || 0, lastAutoAt: w.lastAutoAt || 0, nightWakeMl: C.bladderNightWake,
      adh: r3(clamp01(0.3 + w.deficit / 1500 + (s.sleep.asleep ? 0.3 : 0))),
    };
  },
};
