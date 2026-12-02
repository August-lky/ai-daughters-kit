// 做菜要按步骤花真时间（2026-11-21 老大：「做饭都是说自己去做然后调用工具就这么做好了。按理来说应该要先发面啊、发多久啊、烤多久啊这种真实的时间」）。
// 这里只做纯函数：一道菜拆成几步，每步多久、要不要守着（hands：手上占着；wait：发面、烤、炖、冷藏这些不用守着）。
// 步骤来源按先后：她自己写的 steps → how 里写的「发面一小时、烤 30 分钟」→ 按菜名估。
// 发面、炖、烤这些有个最短（写得太短按最短算，回话里会说一声），每步最长 10 小时、整道菜最长 14 小时。

const clip = (s, n) => String(s ?? '').trim().slice(0, n);

/** 不用守着的步骤（发、醒、烤、蒸、炖、焖、卤、熬、腌、冷藏……）。 */
const WAIT_RE = /发酵|[一二]发|发面|醒|烤|蒸|炖|焖|煲|卤|熬|腌|冷藏|冷冻|冻|凝固|晾|放凉|泡|浸|焗|煨|慢炖|电饭|煮饭|闷/;

/** 写得太短按最短算（分钟）。按先后匹配第一条。 */
const FLOORS = Object.freeze([
  [/二发|二次发酵|醒发/, 20, '二次发酵'],
  [/发酵|发面|一发/, 40, '发面'],
  [/醒面|醒/, 10, '醒面'],
  [/卤/, 40, '卤'],
  [/炖|煲|煨|慢炖/, 40, '炖'],
  [/焖|红烧/, 25, '焖'],
  [/熬粥|熬/, 25, '熬'],
  [/煮饭|电饭/, 25, '煮饭'],
  [/冷藏|冷冻|冻|凝固/, 60, '冷藏'],
  [/腌/, 10, '腌'],
  [/烤/, 10, '烤'],
  [/蒸/, 8, '蒸'],
]);

/**
 * 按菜名估的几套做法（按先后匹配第一条）。每步 [做什么, 分钟, 'h' 手上 / 'w' 不用守着]。
 * 时间按家常做法取中间值；她自己写了步骤或时间就按她的。
 */
const RECIPES = Object.freeze([
  { re: /披萨|比萨|pizza/i, steps: [['和面揉面', 15, 'h'], ['发面', 60, 'w'], ['擀饼铺料', 15, 'h'], ['烤', 15, 'w']] },
  { re: /面包|吐司|欧包|贝果|可颂|牛角|餐包|司康|法棍|布里欧/, steps: [['和面揉面', 20, 'h'], ['一次发酵', 60, 'w'], ['排气整形', 15, 'h'], ['二次发酵', 40, 'w'], ['烤', 30, 'w']] },
  { re: /包子|生煎|锅贴(?!饺)/, steps: [['和面', 15, 'h'], ['发面', 60, 'w'], ['调馅', 20, 'h'], ['擀皮包包子', 30, 'h'], ['醒一会儿', 15, 'w'], ['上锅蒸', 15, 'w']] },
  { re: /馒头|花卷|发糕|银丝卷|窝头/, steps: [['和面揉面', 15, 'h'], ['发面', 60, 'w'], ['揉面整形', 15, 'h'], ['醒一会儿', 15, 'w'], ['上锅蒸', 18, 'w']] },
  { re: /饺子|水饺|馄饨|抄手|云吞/, steps: [['和面', 10, 'h'], ['醒面', 20, 'w'], ['调馅', 20, 'h'], ['擀皮包', 40, 'h'], ['下锅煮', 10, 'h']] },
  { re: /饼干|曲奇|司康/, steps: [['拌面团', 20, 'h'], ['冷藏面团', 30, 'w'], ['整形', 10, 'h'], ['烤', 15, 'w'], ['放凉', 10, 'w']] },
  { re: /蛋挞|挞|派(?!对)/, steps: [['做挞皮调挞液', 25, 'h'], ['烤', 22, 'w'], ['稍微放凉', 10, 'w']] },
  { re: /芝士蛋糕|乳酪蛋糕|慕斯/, steps: [['做饼底和糊', 30, 'h'], ['烤或定型', 50, 'w'], ['冷藏', 120, 'w']] },
  { re: /蛋糕|戚风|海绵|玛芬|马芬|布朗尼|磅蛋糕|纸杯/, steps: [['备料打发', 25, 'h'], ['烤', 35, 'w'], ['放凉脱模', 20, 'w']] },
  { re: /布丁|果冻|双皮奶|奶冻|提拉米苏|冰淇淋|雪糕|凉粉|龟苓膏|椰汁糕/, steps: [['做糊', 20, 'h'], ['冷藏凝固', 120, 'w']] },
  { re: /卤/, steps: [['焯水备料', 20, 'h'], ['卤', 90, 'w'], ['泡着入味', 30, 'w']] },
  { re: /佛跳墙|老火汤|煲汤|靓汤|骨头汤|排骨汤|鸡汤|鸭汤|牛尾汤|炖/, steps: [['焯水备料', 20, 'h'], ['炖', 90, 'w'], ['调味', 5, 'h']] },
  { re: /红烧|焖|东坡|扣肉|梅菜|酱(牛|猪|鸭)|黄焖|啤酒鸭/, steps: [['切块焯水', 20, 'h'], ['煸炒上色', 10, 'h'], ['小火焖', 50, 'w'], ['收汁', 10, 'h']] },
  { re: /咕噜肉|糖醋|锅包肉|菠萝咕|炸鸡|炸排|天妇罗|炸串|春卷|酥肉|椒盐/, steps: [['切肉腌上', 15, 'h'], ['腌', 20, 'w'], ['裹粉下锅炸', 20, 'h'], ['调汁翻炒', 10, 'h']] },
  { re: /粥/, steps: [['淘米', 5, 'h'], ['熬粥', 40, 'w'], ['调味', 3, 'h']] },
  { re: /^(白)?米饭$|^(白)?饭$|蒸饭|焖饭|煲仔饭/, steps: [['淘米', 5, 'h'], ['煮饭', 35, 'w']] },
  { re: /汤|羹/, steps: [['备料', 10, 'h'], ['煮汤', 20, 'w'], ['调味', 3, 'h']] },
  { re: /面条|拉面|汤面|拌面|炸酱面|担担面|意面|意大利面|乌冬|米线|粉/, steps: [['烧水备料', 10, 'h'], ['煮面', 8, 'h'], ['拌好装碗', 3, 'h']] },
  { re: /凉拌|沙拉|三明治|吐司夹|饭团|寿司|手卷/, steps: [['备料', 10, 'h'], ['拌好装盘', 8, 'h']] },
  { re: /煎蛋|荷包蛋|水煮蛋|煮蛋|蒸蛋|鸡蛋羹|泡面|方便面|热牛奶|牛奶/, steps: [['做', 8, 'h']] },
  { re: /炒饭|炒面|炒粉|炒|爆|煎|小炒|干煸|宫保|鱼香/, steps: [['洗菜切配', 12, 'h'], ['下锅炒', 10, 'h']] },
  { re: /蒸(鱼|排骨|蛋|肉|虾|饺)|清蒸|粉蒸/, steps: [['备料调味', 15, 'h'], ['上锅蒸', 15, 'w']] },
  { re: /烤(鸡|肉|翅|串|鱼|红薯|土豆|蔬菜)|焗/, steps: [['腌上备料', 15, 'h'], ['烤', 30, 'w']] },
]);
const DEFAULT_STEPS = Object.freeze([['备料', 15, 'h'], ['做', 20, 'h']]);

const CN_NUM = Object.freeze({ 半: 0.5, 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9, 十: 10 });
const DUR_RE = /(\d+(?:\.\d+)?|[半一两二三四五六七八九十]+)\s*(?:个)?(半)?(小时|钟头|分钟|分|h|min)(半)?/i;

function numOf(s) {
  if (/^\d/.test(s)) return Number(s);
  if (s === '十') return 10;
  if (s.startsWith('十')) return 10 + (CN_NUM[s[1]] || 0);
  if (s.includes('十')) { const [a, b] = s.split('十');

    return (CN_NUM[a] || 1) * 10 + (CN_NUM[b] || 0); }

  return CN_NUM[s] ?? NaN;
}

/** 「发面一个半小时」→ 90；「烤 30 分钟」→ 30；没写时间是 null。 */
export function minutesIn(text) {
  const m = DUR_RE.exec(String(text || ''));

  if (!m) return null;

  const n = numOf(m[1]);

  if (!Number.isFinite(n)) return null;

  const hour = /小时|钟头|h/i.test(m[3]);

  return Math.round((hour ? n * 60 : n) + (hour && (m[2] || m[4]) ? 30 : 0));
}

const isWait = (what) => WAIT_RE.test(what) && !(/熬糖|收汁/.test(what));

/** 一步按最短补齐：返回 { min, floored }。 */
function floorOf(what, min) {
  for (const [re, lo] of FLOORS) if (re.test(what)) return min < lo ? { min: lo, floored: true } : { min, floored: false };

  return { min, floored: false };
}

function normStep(what, min, waitHint) {
  const doWhat = clip(what, 16) || '做';
  const raw = Math.max(1, Math.min(600, Math.round(Number(min) || 0) || 1));
  const wait = waitHint ?? isWait(doWhat);
  const f = wait ? floorOf(doWhat, raw) : { min: raw, floored: false };

  return { do: doWhat, min: f.min, wait, ...(f.floored ? { floored: true, said: raw } : {}) };
}

/** 她写的 steps：["和面 15 分钟", "发面 1 小时"] 或 [{ do, minutes, wait }]。 */
function fromSteps(steps) {
  let list = [];

  if (Array.isArray(steps)) list = steps.slice(0, 12);
  else if (typeof steps === 'string') list = steps.split(/[，,；;→\n]|然后|再/).slice(0, 12);

  return list.map((s) => {
    if (s && typeof s === 'object') return normStep(s.do || s.what || s.name, s.minutes ?? s.min, typeof s.wait === 'boolean' ? s.wait : undefined);

    const t = String(s || '').trim();

    if (!t) return null;

    const m = minutesIn(t);

    return m === null ? null : normStep(t.replace(DUR_RE, '').replace(/[，,。\s]+$/, '').replace(/^[，,\s]+/, ''), m);
  }).filter(Boolean);
}

/** how 里写的时间（「先腌二十分钟，炸到金黄，最后烤 15 分钟」）：有时间的那几段拆成步骤。 */
function fromHow(how) {
  const segs = String(how || '').split(/[，,。；;、\n]|然后|之后|再/).map((s) => s.trim()).filter(Boolean);
  const out = [];

  for (const s of segs) {
    const m = minutesIn(s);

    if (m === null) continue;

    const what = s.replace(DUR_RE, '').replace(/^(先|再|最后|接着|然后)/, '').replace(/[左右大概约差不多]+$/, '').trim();

    out.push(normStep(what || '做', m));
  }

  return out;
}

/** 按菜名（和 how）估。 */
export function recipeOf(dish, how = '') {
  const key = `${dish || ''}`;
  const hit = RECIPES.find((r) => r.re.test(key)) || RECIPES.find((r) => r.re.test(`${how || ''}`));

  return (hit ? hit.steps : DEFAULT_STEPS).map(([d, m, k]) => ({ do: d, min: m, wait: k === 'w' }));
}

/**
 * 一道菜的步骤：{ steps:[{do,min,wait}], total, source:'steps'|'how'|'guess', floored:[...] }。
 * how 里只写了一两步的时间（「烤 30 分钟」）：按菜名估的那套里同类的那步换成她说的时间。
 */
export function planCook({ dish = '', how = '', steps } = {}) {
  let list = fromSteps(steps), source = 'steps';

  if (list.length === 0) {
    const said = fromHow(how), base = recipeOf(dish, how);

    if (said.length === 0) { list = base; source = 'guess'; } else {
      source = 'how';
      // 她说的那几步盖掉估的里同一类的（烤→烤、发→发面），说了估的里没有的就按她说的顺序插在等的那步前后
      const used = new Set();

      list = base.map((b) => {
        const i = said.findIndex((s, j) => !used.has(j) && sameKind(s.do, b.do));

        if (i < 0) return b;

        used.add(i);

        return { ...said[i], do: said[i].do.length >= 1 ? said[i].do : b.do };
      });
      said.forEach((s, j) => { if (!used.has(j)) list.push(s); });
    }
  }

  // 整道菜最长 14 小时（卤一夜那种按 14 小时算）
  let total = 0;

  list = list.map((s) => { const min = Math.max(1, Math.min(s.min, 14 * 60 - total));

    total += min;

    return { ...s, min }; }).filter((s) => s.min > 0);

  return { steps: list, total, source, floored: list.filter((s) => s.floored).map((s) => ({ do: s.do, said: s.said, min: s.min })) };
}

/**
 * 2026-11-28 回锅、调味、补料（妹妹「补盐补出岔子」：拿长桌上现成的鸡汤补 3 克盐，被当成重做一锅从头焯水，排到两个钟头后）：
 * 用料里有现成的菜就不是从头做一道新菜——倒回锅里烧开（凉了的热透），加了生料就把生料煮熟，最后调味尝一口。
 * raw：这回另外加的料 [{ name }]；盐、糖、酱油、葱姜蒜这类调料不算生料。how 里她自己写了时间（「再炖 20 分钟」）照她说的加上。
 */
export const SEASONING = /盐|糖|酱|油|醋|料酒|胡椒|味精|鸡精|蚝油|葱|姜|蒜|香菜|花椒|辣椒|孜然|芝麻|淀粉/;

export function planRework({ dish = '', how = '', raw = [] } = {}) {
  const t = `${dish} ${how}`;
  const food = (Array.isArray(raw) ? raw : []).filter((r) => r?.name && !SEASONING.test(r.name));
  const cold = /冰箱|凉了|冷了|热一热|加热|回锅/.test(t);
  const steps = [{ do: cold ? '倒回锅里热透' : '倒回锅里烧开', min: cold ? 6 : 3, wait: false }];

  if (food.length > 0) {
    const slow = food.some((r) => /肉|鸡|鸭|鹅|鱼|虾|蟹|贝|排骨|牛|猪|羊|蛋/.test(r.name));
    steps.push({ do: `下${food.map((r) => r.name).slice(0, 3).join('、')}煮熟`, min: slow ? 12 : 4, wait: false });
  }

  for (const s of fromHow(how)) if (s.min > 0 && !steps.some((x) => sameKind(x.do, s.do))) steps.push(s); // 她说了「再炖 20 分钟」这类

  steps.push({ do: '调味、尝一口', min: 2, wait: false });

  return { steps, total: steps.reduce((a, s) => a + s.min, 0), source: 'rework', floored: [] };
}

const KINDS = [/发/, /醒/, /烤|焗/, /蒸/, /炖|煲|煨/, /焖/, /卤/, /熬|煮粥/, /腌/, /冷藏|冻|凝固/, /炸/, /炒/, /煮/, /揉|和面/, /晾|放凉/];

function sameKind(a, b) { return KINDS.some((re) => re.test(a) && re.test(b)); }

/**
 * 排时间：从 startMs 起每步的开始结束，连着的「手上」步骤并成一段（她要在灶台边的时候）。
 * 返回 { timeline:[{...step, start, end}], blocks:[{start, end, what}], readyAt }。
 */
export function scheduleCook(plan, startMs) {
  let t = startMs;
  const timeline = plan.steps.map((s) => { const start = t;

    t += s.min * 60e3;

    return { ...s, start, end: t }; });
  const blocks = [];

  for (const s of timeline) {
    if (s.wait) continue;

    const last = blocks.at(-1);

    if (last && last.end === s.start) { last.end = s.end; last.what = clip(`${last.what}、${s.do}`, 24); } else blocks.push({ start: s.start, end: s.end, what: s.do });
  }

  return { timeline, blocks, readyAt: t };
}

/** 「和面揉面 20 分钟 → 发面 60 分钟（不用守着）→ …」 */
export function stepsText(timeline) {
  return timeline.map((s) => `${s.do} ${durText(s.min)}${s.wait ? '（不用守着）' : ''}`).join(' → ');
}

export function durText(min) {
  const m = Math.round(min);

  if (m < 60) return `${m} 分钟`;

  const h = Math.floor(m / 60), r = m % 60;

  if (r === 0) return `${h} 小时`;

  return r === 30 ? `${h} 个半小时` : `${h} 小时 ${r} 分钟`;
}

/** 这一刻做到哪步了：{ step, index, left(ms), done }。 */
export function cookStage(entry, nowMs) {
  const tl = Array.isArray(entry?.timeline) ? entry.timeline : [];

  if (tl.length === 0 || nowMs >= Number(entry.readyAt)) return { done: true, index: tl.length, step: null, left: 0 };

  const index = Math.max(0, tl.findIndex((s) => nowMs < s.end));
  const step = tl[index];

  return { done: false, index, step, left: Math.max(0, step.end - nowMs), toReady: Math.max(0, Number(entry.readyAt) - nowMs) };
}
