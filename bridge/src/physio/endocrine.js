// 内分泌腺（影子）：肾上腺、甲状腺、垂体、松果体、胰岛——激素本身在 core.js 里按目标和半衰期走，这里看「腺体在干什么」。
//
// 垂体：促肾上腺皮质激素（ACTH，跟着皮质醇的「目标」走，比皮质醇本身快）、促甲状腺激素（TSH，甲状腺素低了它就高）、
//       抗利尿激素（ADH，缺水、夜里高）。
// 松果体：褪黑素。困意 = 睡眠压力（醒得越久越高，咖啡因挡掉一部分）+ 褪黑素（天黑了）− 早上的皮质醇。
//   2026-11-05 先影子对比：跟激素心理量里现有的「困」（lv2 的 sleepy）并排记下来，看两个差多少，
//   老大看过再决定要不要让松果体接过「困」。

import { clamp01, r3 } from './util.js';

/** 松果体这边算出来的困（0～1）。 */
export function sleepinessOf(s) {
  const sEff = s.sleep.S * (1 - 0.35 * clamp01(s.caff / 200));

  return clamp01(0.85 * sEff + 0.6 * s.h.melatonin - 0.25 * Math.max(0, s.h.cortisol - 0.3) - 0.1 + 0.15 * clamp01((s.meal?.drowsy ?? 0) + (s.active?.drowsy ?? 0))); // 2026-11-21 饭后、泡完澡犯困
}

export const SYSTEM = {
  id: 'endocrine',
  name: '内分泌腺',
  stage: '已做（松果体接困意：影子对比中）',
  phase: 'post',
  init(s) { s.endo = { sleepy: 0, lv2Sleepy: null }; },
  step(s, ctx) {
    s.endo.sleepy = r3(sleepinessOf(s));
    const lv = Number(ctx.levels?.sleepy);
    s.endo.lv2Sleepy = Number.isFinite(lv) ? r3(lv) : null;
    s.endo.acth = r3(clamp01(s.h.cortisol + 0.5 * ((s.why.cortisol || []).reduce((a, w) => a + Math.max(0, w.v), 0) - 0.1)));
  },
  view(s) {
    const {h} = s;

    return {
      adrenal: { cortisol: h.cortisol, adrenaline: h.adrenaline },
      thyroid: { thyroid: h.thyroid, tsh: r3(clamp01(0.5 + (0.5 - h.thyroid))) },
      pituitary: { acth: s.endo.acth ?? null, oxytocin: h.oxytocin, adh: r3(clamp01(0.3 + s.water.deficit / 1500 + (s.sleep.asleep ? 0.3 : 0))) },
      pineal: { melatonin: h.melatonin, sleepy: s.endo.sleepy, lv2Sleepy: s.endo.lv2Sleepy, sleepPressure: r3(s.sleep.S) },
      pancreas: { insulin: h.insulin },
    };
  },
};
