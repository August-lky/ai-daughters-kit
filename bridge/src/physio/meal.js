// 吃完以后（2026-11-21 老大：「不只是开心，吃东西之后的感受，缺的是这部分，补上」）。
//
// 每次吃（eat 事件带着舌头那一行的 meal：九味、油脂、温度、她吃没吃惯 / 爱不爱吃、是不是家里人做的）：
//   - 好不好吃是嘴里尝出来的，不是查表：甜、鲜、适度的咸和油香天生让人舒服；太甜、太咸、太腻、苦、涩让人皱眉，吃惯了、爱吃的皱得少；
//     越饿越香，撑着就没那么香（饥饿让同一口更好吃）。→ 多巴胺（奖励）
//   - 温热的、甜的、吃饱了：踏实、松下来（→ 血清素「平静、舒服」）；不对胃口：有点别扭（→ 难受）。
//   - 家里人做的：一点点被惦记（→ 催产素）。
//   - 辣：先一激灵、冒汗（→ 肾上腺素），过一会儿反倒舒坦（辣完那阵松快，借平静这一路）。
//   - 吃得多（热量大）：饭后犯困（endocrine 的困意加 drowsy）。
// 只算身体，说什么由 src/body-felt.js 读这里的 view：words 是「刚吃完」那一句的几样（吃得舒坦 / 嘴里还甜丝丝的 / 有点腻……）。
import { clamp01, decay, r3 } from './util.js';

const PAST_MS = 3 * 3600e3;
const band = (v, lo, hi) => Math.max(lo, Math.min(hi, v));
const num = (v) => Number(v) || 0;

/** 嘴里尝出来的「好不好吃」，大约 -0.6～0.9。taste 是九味 0～10，fat 是油脂占比，liking 是她自己爱不爱吃（1 = 一般）。 */
export function palatability(taste = {}, { fat = 0, tempC = null, liking = 1 } = {}) {
  const t = (k) => num(taste[k]);
  const acquired = liking > 1.1 ? 0.5 : 1; // 爱吃的，苦涩辣皱得少
  let p = 0;

  p += 0.07 * Math.min(t('sweet'), 6) - 0.06 * Math.max(0, t('sweet') - 8);
  p += 0.06 * Math.min(t('umami'), 6);
  p += 0.04 * Math.min(t('salty'), 4) - 0.08 * Math.max(0, t('salty') - 6);
  p += 0.02 * Math.min(t('sour'), 3) - 0.05 * Math.max(0, t('sour') - 6);
  p -= acquired * (0.05 * t('bitter') + 0.04 * t('astringent'));
  p += liking > 1.1 ? 0.03 * Math.min(t('spicy'), 6) : -0.02 * Math.max(0, t('spicy') - 3);
  p += 0.6 * Math.min(num(fat), 0.25) - 1 * Math.max(0, num(fat) - 0.35);

  if (Number.isFinite(tempC) && tempC !== null) {
    if (tempC >= 40 && tempC <= 65) p += 0.05;
    else if (tempC > 70) p -= 0.05;
  }

  return band(p, -0.6, 0.9);
}

/** 嘴里留下的（吃完那一下最明显的一两样）。 */
export function lingering(taste = {}, fat = 0) {
  const t = (k) => num(taste[k]);
  const out = [];

  if (t('spicy') >= 4) out.push('嘴里辣得发烫，额头冒了点汗');
  if (t('sweet') >= 5) out.push('嘴里还甜丝丝的');
  if (num(fat) > 0.35) out.push('嘴里有点腻');
  if (t('sour') >= 6) out.push('嘴里酸酸的');
  if (t('bitter') >= 4) out.push('嘴里有点发苦');
  if (out.length === 0 && t('umami') >= 5) out.push('嘴里还留着鲜味');

  return out.slice(0, 2);
}

/** 吃得怎么样（一句）：越饿越香、爱吃的更香。 */
function enjoyWord(score) {
  if (score >= 0.45) return '吃得很舒坦';
  if (score >= 0.2) return '吃得挺香';
  if (score < -0.1) return '不太对胃口';

  return '';
}

export const SYSTEM = {
  id: 'meal',
  name: '吃完以后',
  stage: '已做（2026-11-21 接上）',
  init(s) { s.meal = { at: 0, what: '', words: [], drowsy: 0, spicy: 0, enjoy: 0, family: false }; },
  onEvent(s, ev, ctx) {
    if (ev.type !== 'eat' || !ev.meal) return;

    const m = ev.meal;
    const liking = band(num(m.liking) || 1, 0.6, 1.5);
    const p = palatability(m.taste, { fat: m.fat, tempC: m.tempC, liking });
    const hunger = clamp01(0.75 * num(s.h?.ghrelin));
    const full = clamp01(num(s.gut?.fillNow));
    const appetite = (0.4 + 1.2 * hunger) * (1 - 0.6 * full);
    const score = p * liking * appetite;
    const kcal = 4 * num(ev.food?.carbs) + 9 * num(ev.food?.fat) + 4 * num(ev.food?.protein);
    const spicy = num(m.taste?.spicy);
    const warm = Number.isFinite(m.tempC) && m.tempC >= 40 && m.tempC <= 65;

    s.imp.reward += band(0.4 * Math.max(0, score), 0, 0.6);
    s.imp.calm = num(s.imp.calm) + 0.04 + (warm ? 0.05 : 0) + (num(m.taste?.sweet) >= 3 ? 0.04 : 0);

    if (score < -0.1) s.imp.distress = num(s.imp.distress) + band(-0.3 * score, 0, 0.2);
    if (m.family) s.imp.bond += 0.12;
    if (spicy > 3) s.imp.acute += band(0.04 * (spicy - 3), 0, 0.25);

    const meal = (s.meal ||= {});

    meal.at = ctx.realMs || 0;
    meal.what = String(ev.what || '').slice(0, 20);
    meal.enjoy = r3(score);
    meal.family = Boolean(m.family);
    meal.spicy = Math.max(num(meal.spicy), spicy / 10);
    meal.drowsy = Math.min(1, num(meal.drowsy) + band(kcal / 1000, 0, 0.7));
    meal.words = [enjoyWord(score), ...lingering(m.taste, m.fat)].filter(Boolean);
  },
  step(s, ctx, dt) {
    const meal = (s.meal ||= { at: 0, words: [], drowsy: 0, spicy: 0 });

    // 辣完那阵松快：辣劲退的时候往平静里放一点
    if (meal.spicy > 0.01) { s.imp.calm = num(s.imp.calm) + 0.01 * meal.spicy * dt; meal.spicy = decay(meal.spicy, dt, 15); }

    // 吃饱了、刚吃完一两个钟头：踏实；吃撑了：难受
    const since = (ctx.realMs || 0) - num(meal.at);

    if (meal.at && since >= 0 && since < 2 * 3600e3) {
      const full = clamp01(num(s.gut?.fillNow));

      if (full >= 0.5 && full <= 0.95) s.imp.calm = num(s.imp.calm) + 0.002 * dt;
      if (full > 1.05) s.imp.distress = num(s.imp.distress) + 0.002 * dt;
    }

    meal.drowsy = decay(num(meal.drowsy), dt, 60);
  },
  view(s) {
    const m = s.meal || {};
    const recent = m.at && (s.t || 0) - m.at < PAST_MS;

    return { at: m.at || 0, what: m.what || '', words: recent ? m.words || [] : [], enjoy: m.enjoy || 0, family: Boolean(m.family), drowsy: r3(m.drowsy || 0), spicy: r3(m.spicy || 0) };
  },
};
