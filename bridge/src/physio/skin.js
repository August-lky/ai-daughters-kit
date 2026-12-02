// 皮肤（影子，骨架已能算）：冷热、痛、痒、压、出汗、起鸡皮疙瘩；接碰一碰（touch.js 的记录）和天气。
//
// 被碰：压觉一下子上来、两分钟退一半；抱、靠、牵手是暖的；催产素冲一下（睡着没感觉到的打折）。
//       盖毯子、掖被子：身上有了「盖着」，睡在外面也没那么冷（六小时退一半）。
// 冷热：皮肤温度 = 躯干（离核心近）和手（看血管）合起来；低于三十一度觉得冷，高于三十四度半觉得热。
// 鸡皮疙瘩：皮肤一下子变凉（出门吹风），或冷得厉害。
// 痒：空气干（湿度低于四十）一点点，生病时组胺多一点。
// 痛：手冻到十五度以下会疼。
// 脸热（2026-11-06 说梗难为情，meme-shy-shadow.js）：一下子上来，按她自己的半衰期退（姐姐短）；flush 0～1，心跳在循环系统里跟着。
// 这一系统在激素前面跑，用的是上一分钟的手温（体温在循环系统里算）。

import { COMMON as C, TOUCHES } from './params.js';
import { bump, clamp01, decay, r3, ramp, toward } from './util.js';

export const SYSTEM = {
  id: 'skin',
  name: '皮肤',
  stage: '骨架（能算，待校准）',
  init(s) { s.skin = { press: 0, warm: 0, cover: 0, goose: 0, itch: 0.05, coldPain: 0, lastSkinT: null, coldFeel: 0, hotFeel: 0, lastTouch: '' }; },
  onEvent(s, ev, ctx) {
    if (ev.type === 'shy') {
      s.skin.flush = Math.max(s.skin.flush || 0, clamp01(ev.s));
      s.skin.flushHl = ev.halfLife || 5;

      return;
    }

    // 2026-11-10 洗澡（bathroom.js → 动静 bath，带 how / minutes）：那几分钟身边是热水，洗完干净；刷牙：嘴里清爽
    if (ev.type === 'bath') {
      s.skin.bathMin = Math.max(s.skin.bathMin || 0, Math.min(60, Number(ev.minutes) || 10));
      s.skin.dirt = 0;

      if (ev.hair) s.skin.hairWet = 1; // 2026-11-28 洗了头：头发湿着（吹干或者自己干）

      return;
    }

    if (ev.type === 'use' && /吹风/.test(String(ev.name || ''))) { s.skin.hairWet = 0; s.skin.blowDried = true; return; } // 2026-11-28 吹干了

    if (ev.type === 'groom') {
      if (ev.kind === 'teeth') s.skin.mouth = 0;

      return;
    }

    if (ev.type !== 'touch') return;

    const k = TOUCHES[ev.kind] || TOUCHES.other;
    const felt = (ctx.asleep ? (ev.felt ? 0.5 : 0.2) : 1) * (ev.giver ? 0.6 : 1); // 抱别人的人也暖，但比被抱的少一点
    const sk = s.skin;
    sk.press = Math.max(sk.press, k.press * felt);
    sk.warm = Math.min(1, sk.warm + k.warm * felt);
    s.imp.bond += k.bond * felt;

    if (!ev.giver && (ev.kind === 'blanket' || ev.kind === 'tuck' || ev.kind === 'carry' || ev.kind === 'coat')) sk.cover = 1;

    sk.lastTouch = ev.kind;
    bump(s, ev.giver ? 'touchGave' : 'touched');
  },
  step(s, ctx, dt) {
    const sk = s.skin;
    const T = s.temp;
    const eff = T.eff ?? 21;
    sk.press = decay(sk.press, dt, 2);
    sk.warm = decay(sk.warm, dt, 10);
    sk.cover = decay(sk.cover, dt, 360);
    sk.flush = decay(sk.flush || 0, dt, sk.flushHl || 5); // 老状态没有 flush，当 0
    sk.bathMin = Math.max(0, (sk.bathMin || 0) - dt);
    sk.dirt = clamp01((sk.dirt || 0) + (1 + 2 * (s.circ.sweat ?? 0)) * dt / (C.bathDirtDays * 1440));
    // 湿头发自己干：还在洗澡的那几分钟不算，屋里大约 70 分钟、外头冷风里慢一倍
    if ((sk.hairWet || 0) > 0 && !((sk.bathMin || 0) > 0)) sk.hairWet = Math.max(0, sk.hairWet - dt / (ctx.env?.outdoors ? 140 : 70));
    sk.mouth = clamp01((sk.mouth || 0) + dt / (C.mouthDirtHours * 60));
    const skinT = 0.6 * (eff + (T.core - eff) * 0.75) + 0.4 * T.hand;
    sk.coldFeel = r3(clamp01(ramp(31 - skinT, 0, 7) - 0.3 * sk.warm));
    sk.hotFeel = r3(clamp01(ramp(skinT - 34.5, 0, 2.5) + ramp(s.circ.sweat ?? 0, 0.2, 2)));
    const drop = sk.lastSkinT === null ? 0 : (sk.lastSkinT - skinT) / Math.max(dt, 1e-6);
    sk.goose = Math.max(decay(sk.goose, dt, 2), ramp(drop, 0.05, 0.3) + 0.6 * ramp(sk.coldFeel, 0.5, 0.9));
    sk.lastSkinT = skinT;
    sk.itch = toward(sk.itch, 0.05 + 0.3 * ramp(40 - (Number(ctx.env.humidity) || 60), 0, 25) + 0.15 * (s.imm?.inflam ?? 0) + 0.1 * ramp(sk.dirt, 0.6, 1) - 0.3 * (s.care?.lotion ?? 0), dt, 30);
    sk.coldPain = r3(ramp(15 - T.hand, 0, 8));
    s.sig.cold = clamp01(Math.max(sk.coldFeel, ramp(26 - T.hand, 0, 8)));
    s.sig.pain += 0.5 * sk.coldPain;
  },
  view(s) {
    const sk = s.skin;

    return { pressure: r3(sk.press), warmTouch: r3(sk.warm), covered: r3(sk.cover), flush: r3(sk.flush || 0), cold: sk.coldFeel, hot: sk.hotFeel, goosebumps: r3(Math.min(1, sk.goose)), itch: r3(sk.itch), coldPain: sk.coldPain, sweat: s.circ.sweat ?? 0, lastTouch: sk.lastTouch, touchedToday: s.count.touched || 0, dirt: r3(sk.dirt || 0), mouth: r3(sk.mouth || 0), hairWet: r3(sk.hairWet || 0) };
  },
};
