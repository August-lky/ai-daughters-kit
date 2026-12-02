// 吃得怎么样（2026-11-27 老大：「不健康的生活习惯和不健康不丰富的饮食习惯也会影响身体，之前要求过但好像没起作用」）。
//
// 原来身体核心只看吃够没吃够热量（长没长肉、瘦素、甲状腺）。两人这一周天天蛋、米饭、面，一天纤维两三克到八克（人一天要二十五克上下）、
// 蔬菜水果几乎没有、甜点隔一两天一块——真人这样吃，几天下来会便秘、人发乏、抵抗力往下走；饭点乱、饿过头胃会隐隐不舒服。
//
// 不掷骰子，按这几天真吃了什么算（时间常数三天的滚动量，「一天大概吃了多少」= 滚动量 / 3）：
//   纤维少 → 大肠走得慢（digestion 的 colon 本来就按纤维算），好几天没上大号 → 肚子胀（constipation）
//   蔬菜水果少、蛋白质少、纤维少 → 营养跟不上（nutri）→ 过几天人发乏（malaise），免疫底子往下（immune.js 读 nutri）
//   醒着六七个钟头以上没吃东西、又一直饭点乱 → 胃里隐隐不舒服（gastric）
// 吃好一点几天就慢慢回来，不是一顿就好。她们吃什么、怎么改，她们自己定；这里只让身体如实地跟着走。

import { nutritionOf } from './digestion.js';
import { dishNutrition } from '../nutrition.js'; // 2026-11-27 营养数据表（美国农业部 SR Legacy + 中文食材对照）
import { clamp01, r1, r3, ramp } from './util.js';

const TAU_MIN = 3 * 1440; // 滚动量的时间常数：三天
const DAYS = TAU_MIN / 1440;
// 一份蔬菜 / 水果 / 甜点：按菜名认（一道菜里有就算一份）
const VEG = /青菜|菜心|白菜|菠菜|生菜|油麦|空心菜|西兰花|花菜|黄瓜|番茄|西红柿|茄子|豆角|四季豆|萝卜|土豆|南瓜|冬瓜|丝瓜|苦瓜|蘑菇|香菇|菌|木耳|芹菜|韭菜|蒜苗|豆芽|海带|紫菜|蔬菜|沙拉|莴笋|笋|玉米|山药|藕/;
const FRUIT = /苹果|香蕉|橙|橘|柚|梨|桃|葡萄|草莓(?!酱)|蓝莓|西瓜|哈密瓜|芒果|菠萝|猕猴桃|火龙果|荔枝|龙眼|樱桃|柿子|枣|水果/;
const SWEET = /蛋糕|布丁|甜点|奶茶|饼干|巧克力|冰淇淋|雪糕|甜甜圈|蛋挞|夹心|糖水|糖葫芦|糖果|奶油/;
// 刚接上时没有记录：先当她们按一般的样子吃（第一次重启时 scripts 会按这一周真吃的东西重算一遍）
const SEED = Object.freeze({ fiber: 18, produce: 3, protein: 55, sweets: 0.3, meals: 3 });

const dietOf = (s) => (s.diet ||= {
  acc: Object.fromEntries(Object.entries(SEED).map(([k, v]) => [k, v * DAYS])),
  lastMealAt: 0, lastBowelAt: 0, prevColon: 0, longGap: 0,
  constipation: 0, nutri: 0, malaise: 0, gastric: 0,
});

/** 一天大概吃了多少（滚动量换成「每天」）。 */
export const perDay = (d) => Object.fromEntries(Object.entries(d.acc).map(([k, v]) => [k, v / DAYS]));

const distinct = (re, t) => new Set([...t.matchAll(new RegExp(re.source, 'g'))].map((m) => m[0])).size;
const MEAT = /肉|牛腩|牛排|排骨|鸡|鸭|鱼|虾|蟹|贝|鱿/;
const EGG = /蛋(?!糕|挞)/;
const BEAN = /豆腐|豆干|豆浆|腐竹|毛豆|黄豆|红豆|绿豆/;
const GRAIN = /燕麦|杂粮|糙米|全麦|玉米|红薯|紫薯/;

/** 一道菜算几份蔬菜水果、是不是甜点。 */
export function dishKind(name) {
  const t = String(name || '');

  return { produce: Math.min(3, distinct(VEG, t) + distinct(FRUIT, t)), sweet: SWEET.test(t) ? 1 : 0 };
}

/**
 * 判断「吃得好不好」用的纤维、蛋白质（克）。热量那套（digestion 的 FOODS 表）一道菜只认第一个关键词（「青菜炒肉配米饭」按米饭算、「番茄炒蛋」纤维 0），
 * 拿来判断缺不缺纤维会永远缺；这里按菜名里的蔬菜、水果、粗粮、肉蛋豆奶各补一份，只用在这个系统里，不改热量。
 */
export function dishNutrients(name, base = nutritionOf(name)) {
  const t = String(name || '');
  // 2026-11-27 先按营养数据表算（用料 / 内置菜谱 / 网上菜谱 / 菜名里的食材）；表里一样都认不出才用下面按菜名补的粗算
  try {
    const n = dishNutrition(undefined, t);

    if (n) return { fiber: n.per.fiber, protein: n.per.protein, produce: Math.min(3, Math.round(n.per.produce * 10) / 10), sweet: (n.cats.sweet || 0) > 0 || SWEET.test(t) ? 1 : 0 };
  } catch { /* 表读不到就粗算 */ }
  const k = dishKind(t);
  const fiber = (Number(base.fiber) || 0) + 2.5 * k.produce + (GRAIN.test(t) ? 3 : 0) + (BEAN.test(t) ? 2 : 0);
  const protein = Math.max(Number(base.protein) || 0, (MEAT.test(t) ? 15 : 0) + (EGG.test(t) ? 7 : 0) + (BEAN.test(t) ? 8 : 0) + (/奶/.test(t) ? 6 : 0) + 4);

  return { fiber, protein, ...k };
}

export const SYSTEM = {
  id: 'diet',
  name: '吃得怎么样',
  stage: '已接（2026-11-27）',
  init(s) { dietOf(s); },
  onEvent(s, ev, ctx) {
    if (ev.type !== 'eat') return;

    const d = dietOf(s);
    const k = dishNutrients(ev.what, ev.food || nutritionOf(ev.what));

    d.acc.fiber += k.fiber;
    d.acc.protein += k.protein;
    d.acc.produce += k.produce;
    d.acc.sweets += k.sweet;
    d.acc.meals += 1;
    d.lastMealAt = ctx.realMs;
  },
  step(s, ctx, dt) {
    const d = dietOf(s);
    const keep = Math.exp(-dt / TAU_MIN);

    for (const k of Object.keys(d.acc)) d.acc[k] *= keep;

    // 上大号：digestion 的 colon 一下子落下去 = 刚上过
    const colon = s.gut?.colon ?? 0;

    if (d.prevColon - colon > 0.3 || !d.lastBowelAt) d.lastBowelAt = ctx.realMs;
    d.prevColon = colon;

    const day = perDay(d);
    const lowFiber = ramp(day.fiber, 18, 6); // 人一天要二十五克上下；十八克以上不算少
    const lowProduce = ramp(day.produce, 3, 0.5);
    const lowProtein = ramp(day.protein, 50, 25);
    const sinceBowelH = (ctx.realMs - d.lastBowelAt) / 3600e3;
    const sinceMealH = d.lastMealAt ? (ctx.realMs - d.lastMealAt) / 3600e3 : 0;

    d.constipation = clamp01(lowFiber * ramp(sinceBowelH, 30, 80));
    d.nutri = clamp01(0.45 * lowProduce + 0.3 * lowProtein + 0.25 * lowFiber + 0.1 * ramp(day.sweets, 1, 3));
    d.malaise = ctx.asleep ? 0 : ramp(d.nutri, 0.45, 0.95);
    // 饭点乱：醒着饿过头（七个钟头以上没吃）的时候攒，按时吃饭慢慢退（时间常数五天）
    d.longGap = d.longGap * Math.exp(-dt / (5 * 1440)) + (!ctx.asleep && sinceMealH > 7 ? dt / 60 : 0);
    d.gastric = ctx.asleep ? 0 : clamp01(ramp(d.longGap, 3, 15) * ramp(sinceMealH, 5, 9));

    s.sig.pain += 0.08 * d.constipation + 0.12 * d.gastric; // 肚子胀、胃里不舒服也是疼的一份
    s.sig.malaise = d.malaise;
  },
  view(s) {
    const d = dietOf(s);
    const day = perDay(d);

    return {
      perDay: { fiberG: r1(day.fiber), produce: r1(day.produce), proteinG: Math.round(day.protein), sweets: r1(day.sweets), meals: r1(day.meals) },
      constipation: r3(d.constipation), nutri: r3(d.nutri), malaise: r3(d.malaise), gastric: r3(d.gastric),
      sinceBowelH: r1((s.t - d.lastBowelAt) / 3600e3),
    };
  },
};
