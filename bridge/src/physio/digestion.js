// 消化系统（影子）：胃（饱、饿、撑）、小肠（吸收）、大肠、胰（胰岛素）、肝（糖原、放糖），连带血糖。
//
// 吃进来的东西先进胃：液体十来分钟排空一半，固体四十来分钟，脂肪越多越慢；
// 到了小肠按各自的快慢吸收：糖最快（进血就是血糖），蛋白质中等，脂肪最慢；纤维慢慢推到大肠。
// 血糖：吸收进来的糖 + 肝放的糖 − 大脑用的 − 胰岛素收进细胞的。胰岛素高了肝就少放，糖收进肝和肌肉存成糖原。
// 不知道份量，一次「吃」按一人份算（params.js 的 FOODS 表）；喝茶一杯。

import { COMMON as C, DRINK_DEFAULT, DRINKS, FOOD_DEFAULT, FOODS } from './params.js';
import { bump, clamp01, clampTo, decay, fracOf, r1, r3, ramp } from './util.js';
import { dishNutrition } from '../nutrition.js';

/**
 * 名字 → 一人份的营养（认不出来当普通点心）。
 * 2026-11-28 体检：原来只查 FOODS 表、一道菜只认第一个词（「热牛奶」认成肉 308 千卡、「江西炒米粉（挂面顶）」154、「清汤挂面卧鸡蛋」97），
 * 现在先按营养数据表（src/nutrition.js：用料 / 内置菜谱 / 网上菜谱 / 菜名里的食材）算一人份；表里一样都认不出才回 FOODS。好吃程度还按 FOODS。
 */
export function nutritionOf(name) {
  const t = String(name ?? '');
  const hit = FOODS.find((f) => f.re.test(t)) || FOOD_DEFAULT;
  const { re, ...n } = hit;
  const table = { ...n, known: hit !== FOOD_DEFAULT };

  try {
    const d = t ? dishNutrition(undefined, t) : null;
    const p = d?.per;

    if (p && p.kcal > 0) {
      const dry = p.carbs + p.fat + p.protein + p.fiber;

      let water = p.g > dry ? 0.8 * (p.g - dry) : table.water;

      if (/粥|汤|羹/.test(t)) water = Math.max(water, table.water); // 菜谱里的「水」「高汤」表里不算重量，粥和汤按 FOODS 的水

      return { carbs: p.carbs, fat: p.fat, protein: p.protein, fiber: p.fiber, water, tasty: table.tasty, known: true, fromTable: d.source };
    }
  } catch { /* 表读不到就用 FOODS */ }

  return table;
}

/** 一杯喝的。名字里带「奶」「糖」的另加。 */
export function drinkOf(name) {
  const t = String(name ?? '');
  const hit = DRINKS.find((d) => d.re.test(t)) || DRINK_DEFAULT;
  const { re, ...d } = hit;
  const out = { ...d };

  if (/奶/.test(t) && !/^牛奶/.test(t) && !/奶$/.test(t)) { out.carbs += 5; out.fat += 3; }

  if (/糖|蜜/.test(t)) out.carbs += 8;

  return out;
}

const KCAL = { carbs: 4, protein: 4, fat: 9 };

export const SYSTEM = {
  id: 'digestion',
  name: '消化',
  stage: '已做',
  init(s) {
    s.gut = { st: { carbs: 0, lcarbs: 0, fat: 0, protein: 0, fiber: 0, water: 150 }, in: { carbs: 0, fat: 0, protein: 0, water: 0 }, colon: 0.3, lastMealAt: 0, carbRecent: 0, absorbedCarb: 0 };
  },
  onEvent(s, ev, ctx) {
    const {st} = s.gut;

    if (ev.type === 'eat') {
      const n = ev.food || nutritionOf(ev.what);
      st.carbs += n.carbs; st.fat += n.fat; st.protein += n.protein; st.fiber += n.fiber; st.water += n.water;
      s.gut.lastMealAt = ctx.realMs;
      if (!ev.meal) s.imp.reward += 0.3 * (n.tasty ?? 0.4) * (1 - clamp01(s.gut.fillNow ?? 0)); // 饿的时候吃到好吃的更开心，撑了就没那么香（2026-11-21：舌头尝过的由 meal.js 按嘴里的味道算）
      bump(s, 'eat');
    } else if (ev.type === 'salty') { // 2026-11-10：吃得咸（舌头 尝过 的 salty 0～10）→ 口渴一点
      s.water.deficit += 6 * clampTo(Number(ev.s) || 0, 0, 10);
    } else if (ev.type === 'pee' && s.gut.colon >= 0.5) { // 2026-11-10：她自己去上厕所，大肠里的也一起
      s.gut.colon = 0.1;
      bump(s, 'poop');
    } else if (ev.type === 'drink') {
      const d = ev.drink || drinkOf(ev.what);
      st.water += d.water; st.lcarbs += d.carbs; st.fat += d.fat || 0;
      s.caff += d.caffeine || 0;
      s.imp.reward += 0.05;
      // 2026-11-11：真喝了一杯，这杯先顶掉接下来「随手喝」的那份（原来两样都加，喝一杯算了两杯）；最多攒 600 毫升
      s.gut.sipCredit = Math.min(C.sipCreditMaxMl, (s.gut.sipCredit || 0) + d.water);
      bump(s, 'drink');
    }
  },
  step(s, ctx, dt) {
    const g = s.gut;
    const {st} = g;
    const sick = clamp01(s.imm?.gut ?? 0); // 吃坏了：胃排得慢，肠子乱

    if (!ctx.asleep) { // 随手喝的：真喝过的那几杯先抵掉（sipCredit），抵完了再按假设加
      const sip = C.habitualSipMlPerH * dt / 60;
      const covered = Math.min(sip, g.sipCredit || 0);
      g.sipCredit = (g.sipCredit || 0) - covered;
      st.water += sip - covered;
    }

    // 胃 → 小肠
    const fl = fracOf(dt, C.liquidEmptyHalfLife * (1 + sick));
    const solidHalf = Math.min(C.solidEmptyMax, C.solidEmptyHalfLife + C.fatSlowPerGram * st.fat) * (1 + sick);
    const fs = fracOf(dt, solidHalf);
    const mv = { water: st.water * fl, carbs: st.carbs * fs + st.lcarbs * fl, fat: st.fat * fs, protein: st.protein * fs, fiber: st.fiber * fs };
    st.water -= mv.water; st.carbs -= st.carbs * fs; st.lcarbs -= st.lcarbs * fl; st.fat -= mv.fat; st.protein -= mv.protein; st.fiber -= mv.fiber;

    for (const k of ['carbs', 'fat', 'protein', 'water']) g.in[k] += mv[k];

    // 小肠吸收
    const ab = {};

    for (const k of ['carbs', 'fat', 'protein', 'water']) { ab[k] = g.in[k] * fracOf(dt, C.absorbHalfLife[k] * (k === 'water' ? 1 + sick : 1)); g.in[k] -= ab[k]; }

    s.water.deficit -= ab.water * (1 - 0.5 * sick); // 拉肚子时水吸收得少
    g.absorbedCarb = ab.carbs / Math.max(dt, 1e-6);
    g.carbRecent = decay(g.carbRecent, dt, 120) + ab.carbs / 40;

    // 大肠
    g.colon += C.colonBase * dt + mv.fiber * C.colonPerFiberGram + sick * 0.004 * dt;

    if (!ctx.asleep && g.colon >= C.colonUrge * (1 - 0.5 * sick)) { g.colon = 0.1; bump(s, 'poop'); bump(s, 'poopAuto'); } // poopAuto：影子里程序替她去的

    // 血糖：吸收 + 肝放 − 大脑用 − 胰岛素收
    const gl = s.glu;
    const ins = s.h.insulin;
    const uptake = C.insulinUptake * ins * gl.g * (1 + 2 * ins);
    const want = C.hgoMax * clampTo(1 - 1.4 * ins, 0.05, 1) * (1 + 0.6 * s.h.adrenaline + 0.4 * Math.max(0, s.h.cortisol - 0.4));
    const low = clamp01(gl.liver / 10); // 肝糖原快用光时，靠糖异生顶上
    const gng = Math.min(want, C.gngFloor * (0.4 + 0.6 * (1 - low))) + 0.1 * ab.protein / Math.max(dt, 1e-6); // 糖异生（吃进来的蛋白质也会变一点糖）
    const fromLiver = Math.min(Math.max(0, want - gng) * low, gl.liver / Math.max(dt, 1e-6));
    const hgo = gng + fromLiver;
    gl.liver = Math.max(0, gl.liver - fromLiver * dt);
    const use = C.brainUse + 0.03 * s.act;
    gl.g = clampTo(gl.g + C.mmolPerGram * (g.absorbedCarb + hgo - use - uptake) * dt, 2.5, 20);
    // 收进来的糖：先存肝，再存肌肉，满了变脂肪（只算在热量账上）
    const stored = uptake * dt;
    const toLiver = Math.min(stored * 0.4, C.liverMax - gl.liver);
    gl.liver += toLiver;
    gl.muscle = Math.min(C.muscleMax, gl.muscle + stored - toLiver);
    gl.muscle = Math.max(0, gl.muscle - 0.25 * s.act * dt); // 肌肉动起来先烧自己的糖原

    // 热量账（近一天的漏桶）：吸收进来的 − 消耗
    const kin = ab.carbs * KCAL.carbs + ab.protein * KCAL.protein + ab.fat * KCAL.fat;
    const kout = C.kcalBurnPerMin * (1 + 3 * s.act) * (0.8 + 0.4 * s.h.thyroid) * (ctx.asleep ? 0.9 : 1) * (1 + 0.75 * (s.mass?.deltaKg ?? 0) / C.referenceKg) * dt;
    s.chronic.kcal = decay(s.chronic.kcal + kin - kout, dt, 24 * 60);
    s.sig.netKcal = kin - kout; // 给 mass.js

    // 信号
    const vol = st.water + (st.carbs + st.fat + st.protein + st.fiber) * C.bulkPerGram;
    g.vol = vol;
    g.fillNow = vol / C.stomachComfortMl;
    const sg = s.sig;
    sg.fill = g.fillNow;
    sg.carbFlux = g.absorbedCarb;
    sg.carbRecent = g.carbRecent;
    sg.mealHoursAgo = g.lastMealAt ? (ctx.realMs - g.lastMealAt) / 3600e3 : 8;
    sg.hypo = ramp(C.hypo + 0.6 - gl.g, 0, 1.5);
    g.stretch = ramp(vol, C.stomachComfortMl * 1.15, C.stomachStretchMl * 1.2);
    g.pangs = s.h.ghrelin > 0.7 && vol < 120 ? ramp(s.h.ghrelin, 0.7, 0.95) * 0.3 : 0;
    sg.pain += 0.5 * g.stretch + g.pangs + 0.5 * sick;
    sg.illness = Math.max(sg.illness, sick);
  },
  view(s) {
    const g = s.gut;
    const hunger = clamp01(0.75 * s.h.ghrelin + 0.35 * ramp(4.6 - s.glu.g, 0, 1) - 0.5 * clamp01((g.vol ?? 0) / C.stomachComfortMl - 0.3));

    return {
      stomachMl: Math.round(g.vol ?? 0),
      full: r3(clamp01((g.vol ?? 0) / C.stomachComfortMl)),
      stretched: r3(g.stretch ?? 0),
      hunger: r3(hunger),
      glucose: r1(s.glu.g),
      insulin: s.h.insulin,
      ghrelin: s.h.ghrelin,
      liverGlycogen: Math.round(s.glu.liver),
      muscleGlycogen: Math.round(s.glu.muscle),
      gutAbsorbing: r3(g.absorbedCarb),
      colon: r3(g.colon),
      kcalDay: Math.round(s.chronic.kcal),
      mealHoursAgo: g.lastMealAt ? r1((s.t - g.lastMealAt) / 3600e3) : null,
      upset: r3(s.imm?.gut ?? 0),
    };
  },
};
