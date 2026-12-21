// 灯塔家的厨房（2026-11-02 老大：「做个厨房，下午茶不能只有一个茶壶」）。
//
// 厨房在一楼东头（home.js 的 kitchen：灶台、水槽、冰箱挨着排，一张长桌，一口米缸）。这里管：
//   1. 厨房里有什么、每样放在哪（冰箱冷藏 / 冷冻、米缸、橱柜、调料架、灶台、挂钩、茶柜、长桌、窗台……）、新鲜不新鲜；
//   2. 她们做饭、吃东西、摆下午茶、添东西、扔东西、说今天想吃什么，都记下来（厨房日志），控制台看得到；
//   3. 做饭、吃饭、喝下午茶的时候顺手把她挪到对应的屋（home.js 的 goTo），人真的在那儿。
// 吃什么、做什么、怎么喝茶都是她们自己定，这里只给事实：有什么、在哪、还能放几天、长桌上摆着什么。
// 第一次打开厨房时种一份「老大送的」初始厨房（整套下午茶具、五罐茶、做点心的料、灶台和日常），只种一次，之后全由她们添减。
// 只读写 共享/家/厨房.json 和 共享/家/厨房日志.jsonl，不调模型、不联网。
// 时间按真实北京时间：本机时钟可能不准，读 state/clock-skew.json 的 skewMs，now - skew 才是真时间（函数都能注入 now / skewMs 方便测试）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { HOME_DIR_NAME, HOUSE, ROOM_IDS, roomName, goTo, readWhere, homeMoment as homeMomentOf, ownerCall, setRoomStuff, addWhereTimer, addHomeLineExtra, paceWords, onStop, stopNow, dropWhereTimers, settleWhere } from './home.js';
import { planCook, planRework, SEASONING, scheduleCook, stepsText, durText, cookStage } from './cook-steps.js'; // 2026-11-21 做菜按步骤花真时间
import { addTrash, setHolding } from './trash.js';
import { isMovedIn, others } from './residents.js'; // 2026-12-16 住户表
import { dishNutrition, nutritionLine, lookupRecipe, findIngredient } from './nutrition.js'; // 2026-11-27 营养

const BJ = 8 * 3600e3;
const DAY = 86_400e3;
const MAX_ITEMS = 400;
const MAX_DISHES = 60;
const TABLE_DISHES_MAX = 10;
const BOWLS = 6; // 2026-11-28 橱柜里碗六个 // 2026-11-28 长桌摆得下十来盘（3D 家里也按这个摆）
const MAX_TEAS = 40;
const LOG_MAX_BYTES = 400 * 1024;
const LOG_KEEP_LINES = 1500;

const kitchenFile = (root) => path.join(root, HOME_DIR_NAME, '厨房.json');
const logFile = (root) => path.join(root, HOME_DIR_NAME, '厨房日志.jsonl');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

const clip = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);
const newId = (p) => `${p}${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const bjDayOf = (ms) => new Date(ms + BJ).toISOString().slice(0, 10);
const hmOf = (ms) => new Date(ms + BJ).toISOString().slice(11, 16);
const WHO_NAME = { fish: '妹妹', sister: '姐姐', sanmei: '三妹', owner: '老大' }; // 2026-12-16 三妹登记上
const nameOf = (who) => WHO_NAME[who] || clip(who, 10) || '有人';
// 2026-11-03 老爹也在厨房里做事：他走动照样记（在哪-owner.json，就是「老爹在不在家」），影子记录只记她俩
const homeMoment = (root, who, ...rest) => { if (who !== 'owner') homeMomentOf(root, who, ...rest); };

// 给谁看就用谁的叫法：妹妹叫老爹，姐姐叫老大
const nameFor = (who, viewer) => (who === 'owner' && viewer ? ownerCall(viewer) : nameOf(who));

/** 真时间：now（本机）- skew。skewMs 不给就读 state/clock-skew.json（跟 library-link.js 一个读法）。 */
function clockOf(root, { now = Date.now(), skewMs } = {}) {
  let skew = Number(skewMs);

  if (!Number.isFinite(skew)) { try { skew = Number(JSON.parse(fs.readFileSync(path.join(root, 'state', 'clock-skew.json'), 'utf8')).skewMs) || 0; } catch { skew = 0; } }

  return { now, rnow: now - skew };
}

// ── 1. 位置和种类 ────────────────────────────────────────────────────────
export const PLACES = Object.freeze({
  fridge: '冰箱冷藏',
  freezer: '冰箱冷冻',
  riceJar: '米缸',
  cupboard: '橱柜',
  spiceRack: '调料架',
  stove: '灶台',
  counter: '案台',
  hooks: '挂钩',
  teaCabinet: '茶柜',
  table: '长桌',
  basket: '水槽边的菜篮',
  sill: '窗台'
});
export const PLACE_IDS = Object.freeze(Object.keys(PLACES));
export const KINDS = Object.freeze(['食材', '调料', '主食干货', '茶叶', '点心', '厨具', '茶具餐具', '其他']);
const NEVER_SPOILS = new Set(['厨具', '茶具餐具']);

/** 她写的位置（代号或中文名，比如「冰箱」「冷冻」「茶柜」）→ 代号；认不出来给 ''。 */
export function resolvePlace(p) {
  const s = clip(p, 20);

  if (!s) return '';
  if (Object.hasOwn(PLACES, s)) return s;

  const hit = PLACE_IDS.find((id) => PLACES[id] === s);

  if (hit) return hit;
  if (/冷冻|冻/.test(s)) return 'freezer';
  if (/冰箱|冷藏/.test(s)) return 'fridge';

  return PLACE_IDS.find((id) => PLACES[id].includes(s) || s.includes(PLACES[id])) || '';
}

/** 没写种类时按名字猜一个（猜不出就算食材）。 */
export function guessKind(name) {
  const n = String(name || '');

  if (/模具|烤盘|打蛋器|擀面杖|量杯|量勺|裱花|沙漏/.test(n)) return '厨具';
  if (/蛋糕|饼干|司康|曲奇|马卡龙|[挞酥糕]|布丁|点心|三明治|泡芙|玛德琳|费南雪|巧克力/.test(n)) return '点心';
  if (/茶叶$|红茶|绿茶|乌龙|普洱|白茶|大吉岭|伯爵|阿萨姆|祁门|小种|龙井|碧螺春|花茶/.test(n) && !/[壶杯匙碟]|罐子/.test(n)) return '茶叶';
  if (/茶壶|[杯碟盘碗筷叉]|茶匙|餐巾|桌布|奶盅|糖罐|点心架|茶罩|花瓶|糖夹|滤茶|托盘/.test(n)) return '茶具餐具';
  if (/[锅铲刀筛]|砧板|擀面杖|量杯|量勺|烤箱|漏勺|打蛋器|模具|沙漏|蒸笼|烤盘/.test(n)) return '厨具';
  if (/[盐糖醋]|酱油|生抽|老抽|食用油|香油|麻油|橄榄油|花生油|料酒|胡椒|花椒|八角|桂皮|果酱|蜂蜜|淀粉|鸡精|味精|蚝油|香草/.test(n)) return '调料';
  if (/米$|大米|面粉|面条|挂面|粉丝|燕麦|小米|糯米|红豆|绿豆|黄豆/.test(n)) return '主食干货';

  return '食材';
}

/** 这类东西常放的地方。 */
export function defaultPlace(kind, name = '') {
  switch (kind) {
    case '调料': { return 'spiceRack'; }

    case '主食干货': { return /米$|大米/.test(name) ? 'riceJar' : 'cupboard'; }

    case '茶叶':
    case '茶具餐具': { return /[碗筷盘]/.test(name) ? 'cupboard' : 'teaCabinet'; }

    case '点心': { return 'table'; }

    case '厨具': { return /锅|烤箱/.test(name) ? 'stove' : 'hooks'; }

    case '食材': { return /土豆|洋葱|姜|蒜|红薯|南瓜/.test(name) ? 'basket' : 'fridge'; }

    default: { return 'cupboard'; }
  }
}

// ── 单位（2026-11-05：妹妹写「牛奶 20」想要 20 毫升，厨房按盒算，两盒全倒进蛋液，第四回了）──────────
// 喝的、倒的东西一律按毫升记；整盒整瓶添进来就按一盒多少毫升换算好。用的时候可以带单位（克、斤、毫升、升、勺、盒……），
// 跟厨房里记的单位换得过去就换；换不过去就照实说，不瞎扣。
const MASS = { 克: 1, g: 1, 斤: 500, 两: 50, 公斤: 1000, 千克: 1000, kg: 1000 };
const VOLUME = { 毫升: 1, ml: 1, 升: 1000, l: 1000, 勺: 15, 汤勺: 15, 大勺: 15, 小勺: 5, 茶匙: 5, 杯: 250 };
const PACK_ML = { 盒: 250, 瓶: 500, 桶: 5000, 罐: 330, 袋: 250, 包: 250, 壶: 1000 };
const LIQUID = /牛奶|酸奶|豆浆|豆奶|椰奶|椰浆|奶油|炼乳|果汁|汁$|饮料|可乐|雪碧|汽水|矿泉水|纯净水|酒$|醋$|酱油|生抽|老抽|蚝油|香油|麻油|食用油|橄榄油|花生油|菜籽油|蜂蜜|糖浆/;
const normUnit = (u) => clip(u, 8).toLowerCase().replace(/^毫升$|^ml$/, '毫升').replace(/^l$/, '升');

export const isLiquid = (name) => LIQUID.test(String(name || '')) && !/黄油/.test(String(name || ''));

/** 一盒 / 一瓶有多少毫升：先看备注里写的（「一升一盒」「250 毫升一瓶」），再按常见包装。 */
function packMlOf(unit, note = '', name = '') {
  const n = String(note || '');
  const m = /(\d+(?:\.\d+)?)\s*(毫升|ml|升|l)/i.exec(n);

  if (m) return Number(m[1]) * (/^(升|l)$/i.test(m[2]) ? 1000 : 1);
  if (/一升|1\s*升/.test(n)) return 1000;
  if (/牛奶/.test(name) && unit === '盒') return 250;

  return PACK_ML[unit] || null;
}

/** 把 qty（单位 from）换成这样东西记账用的单位；换不过去返回 null。from 空着就当跟厨房里记的一样。 */
export function convertQty(qty, from, item) {
  const q = Number(qty);
  const f = normUnit(from), to = normUnit(item?.unit);

  if (!f || f === to) return q;
  if (MASS[f] && MASS[to]) return (q * MASS[f]) / MASS[to];
  if (VOLUME[f] && VOLUME[to]) return (q * VOLUME[f]) / VOLUME[to];

  const pack = item?.packMl || packMlOf(PACK_ML[f] ? f : to, item?.note, item?.name);

  if (PACK_ML[f] && VOLUME[to] && pack) return (q * pack) / VOLUME[to];
  if (VOLUME[f] && PACK_ML[to] && pack) return (q * VOLUME[f]) / pack;

  return null;
}

/** 喝的倒的整盒整瓶添进来 → 换成毫升记，备注一盒多少。别的原样。 */
function liquidToMl(name, qty, unit, note) {
  const u = normUnit(unit);

  if (!isLiquid(name) || u === '毫升' || MASS[u]) return { qty, unit, packMl: null };
  if (VOLUME[u]) return { qty: Math.round(qty * VOLUME[u] * 1000) / 1000, unit: '毫升', packMl: null };

  const pack = packMlOf(u, note, name);

  return pack ? { qty: Math.round(qty * pack * 1000) / 1000, unit: '毫升', packMl: pack, packUnit: u } : { qty, unit, packMl: null };
}

// 名字 → 大概能放几天（常识，粗一点）。按顺序找第一个对上的。
const SHELF_RULES = [
  [/牛奶|奶油|酸奶/, 7], [/黄油/, 30], [/果酱/, 60], [/吐司|面包/, 4], [/蛋/, 21],
  [/[肉鸡鸭鱼虾牛羊猪蟹贝]|排骨/, 2], [/土豆|洋葱|姜|蒜|红薯|南瓜/, 21],
  [/青菜|菠菜|生菜|白菜|叶|葱|香菜/, 3], [/柠檬|黄瓜|番茄|西红柿|胡萝卜|草莓|苹果|橙/, 7]
];

/** 不写能放多久时给的常识默认：冷冻约 90 天、冷藏叶菜约 3 天、肉约 2 天、点心约 3 天、茶叶调料干货约 180 天、厨具茶具不坏。null = 不会坏。 */
export function defaultShelfLife(kind, place, name = '') {
  if (NEVER_SPOILS.has(kind)) return null;
  if (place === 'freezer') return 90;
  if (kind === '点心') return 3;
  if (kind === '其他') return null;

  const hit = SHELF_RULES.find(([re]) => re.test(name));

  if (hit && kind === '食材') return hit[1];
  if (hit && (kind === '调料' || kind === '主食干货') && hit[1] < 180) return hit[1]; // 果酱、吐司这类放不了半年
  if (kind === '茶叶' || kind === '调料' || kind === '主食干货') return 180;

  return place === 'fridge' ? 3 : 5;
}

/**
 * 2026-11-28 老大「做好的菜放久了要倒掉」：做好的菜原来永远不坏（有吃到放了九十多小时的）。
 * lifeLeft 从 1 往下掉：长桌上、端到别的屋常温一天掉完，冰箱三天，冷冻一个月；挪地方时先结一下账（settleDish）。用了放坏的料做的（bad）直接算坏的。
 */
const DISH_LIFE_H = Object.freeze({ fridge: 72, freezer: 720 });
const dishLifeH = (d) => (inKitchenPlace(d) ? DISH_LIFE_H[d.place] : 0) || 24;
const inKitchenPlace = (d) => !d.room || d.room === 'kitchen';

export function dishLeft(d, rnow) {
  if (d?.bad) return 0;

  const from = Number(d?.lifeAt ?? d?.at) || rnow;

  return (Number.isFinite(Number(d?.lifeLeft)) ? Number(d.lifeLeft) : 1) - Math.max(0, rnow - from) / (dishLifeH(d) * 3600e3);
}

/** 菜新鲜不新鲜：fresh / soon（还能放不到四分之一）/ bad 放坏了。 */
export function dishFreshness(d, rnow) {
  const left = dishLeft(d, rnow);

  if (left <= 0) return { state: 'bad', label: '放坏了' };
  if (left <= 0.25) return { state: 'soon', label: '放久了，快坏了' };

  return { state: 'fresh', label: '' };
}

/** 「（这盘是 25 个钟头前做的）」；不知道哪会儿做的就空着。 */
function dishAgeText(d, rnow) {
  const at = Number(d.at);

  if (!at) return '';

  const hrs = Math.max(0, (rnow - at) / 3600e3);
  const age = hrs >= 48 ? `${Math.floor(hrs / 24)  } 天多` : `${Math.max(1, Math.round(hrs))  } 个钟头`;

  return `（这盘是 ${  age  }前做的）`;
}

/** 放坏了的那句：自己放过头的是馊味；用了放坏的料、自己还没放过头的是料的味儿。 */
function rottenNote(d, rnow, mouth) {
  const ownAge = rnow - Number(d.at || rnow) >= dishLifeH(d) * 3600e3;

  if (d.bad && !ownAge) return `${mouth ? '吃到嘴里' : '凑近一闻'}，${d.name}有股不对劲的味儿——做的时候用了放坏的料。`;

  return `${mouth ? '吃到嘴里一股馊味' : '凑近一闻有股馊味'}，${d.name}已经放坏了${dishAgeText(d, rnow)}。`;
}

/**
 * 2026-12-11 老大：姐姐热了、端了、吃了放了快 25 个钟头的上海青，厨房一句没说（只有 look 里写着放坏了），吃坏肚子难受了一夜。
 * 碰到放坏了 / 快坏了的菜，鼻子先闻得到：说一句事实（放了多久、什么味儿），吃不吃她们自己定。新鲜的不说。how：heat 热 / move 端 / eat 吃。
 */
export function smellNote(d, rnow, how = 'heat') {
  if (!d || !rnow) return '';

  const { state } = dishFreshness(d, rnow);

  if (state === 'soon') return `${d.name}放得有点久了${dishAgeText(d, rnow)}，闻着还行，再放就要坏了。`;

  return state === 'bad' ? rottenNote(d, rnow, how === 'eat') : '';
}

function settleDish(d, rnow) {
  d.lifeLeft = Math.round(dishLeft(d, rnow) * 1000) / 1000;
  d.lifeAt = rnow;
}

/**
 * 东西挪进 / 挪出冷冻室（2026-11-28：原来只改位置，保质期不变，冻着的土鸡照样两天就「放坏了」）：
 * 按还剩几天折算——进冷冻乘十（最多 180 天），出冷冻除以十；生鲜从冰箱拿到外头常温除以三。已经坏了的不变。
 */
function settleItemMove(it, fromPlace, toPlace, rnow) {
  const days = Number(it?.shelfLifeDays);

  if (it?.shelfLifeDays == null || !Number.isFinite(days) || fromPlace === toPlace) return;

  const left = (Number(it.addedAt || 0) + days * DAY - rnow) / DAY;

  if (left <= 0) return;

  let k = 1;

  if (toPlace === 'freezer') k = 10;
  else if (fromPlace === 'freezer') k = toPlace === 'fridge' ? 0.1 : 0.03;
  else if (fromPlace === 'fridge' && it.kind === '食材') k = 1 / 3;

  if (k === 1) return;

  it.addedAt = rnow;
  it.shelfLifeDays = Math.max(0.2, Math.min(180, Math.round(left * k * 10) / 10));
}

/** 新鲜不新鲜：fresh 新鲜 / soon 快坏了（剩 ≤1 天）/ bad 放坏了 / keeps 不会坏。只是事实，不自动扔。 */
export function freshnessOf(item, rnow) {
  const days = item?.shelfLifeDays;

  if (days == null || !Number.isFinite(Number(days))) return { state: 'keeps', label: '', daysLeft: null };

  const left = (Number(item.addedAt || 0) + Number(days) * DAY - rnow) / DAY;

  if (left <= 0) return { state: 'bad', label: '放坏了', daysLeft: Math.floor(left) };
  if (left <= 1) return { state: 'soon', label: '快坏了', daysLeft: Math.round(left * 10) / 10 };

  return { state: 'fresh', label: '新鲜', daysLeft: Math.floor(left) };
}

// ── 2. 老大送的初始厨房（只种一次） ─────────────────────────────────────
const SEED = [
  // 下午茶：西式老派人家大小姐那一套
  ['骨瓷茶壶', '茶具餐具', 1, '把', 'teaCabinet', '白底描金边，一整套里的'],
  ['骨瓷茶杯（带碟）', '茶具餐具', 6, '套', 'teaCabinet', '跟茶壶一套'],
  ['骨瓷奶盅', '茶具餐具', 1, '个', 'teaCabinet', '跟茶壶一套'],
  ['骨瓷糖罐', '茶具餐具', 1, '个', 'teaCabinet', '跟茶壶一套，带盖'],
  ['三层点心架', '茶具餐具', 1, '个', 'teaCabinet', '三层骨瓷盘，银把手'],
  ['银茶匙', '茶具餐具', 6, '把', 'teaCabinet', ''],
  ['银糖夹', '茶具餐具', 1, '把', 'teaCabinet', '夹方糖的'],
  ['蕾丝桌布', '茶具餐具', 1, '块', 'teaCabinet', '白的，铺矮桌刚好'],
  ['亚麻餐巾', '茶具餐具', 6, '块', 'teaCabinet', ''],
  ['保温茶罩', '茶具餐具', 1, '个', 'teaCabinet', '罩在茶壶上，茶凉得慢'],
  ['小花瓶', '茶具餐具', 1, '个', 'teaCabinet', '插一两枝花'],
  ['沙漏计时器', '厨具', 1, '个', 'teaCabinet', '三分钟的，看茶泡好没'],
  ['滤茶器', '茶具餐具', 1, '个', 'teaCabinet', '银的，架在杯口'],
  ['大吉岭', '茶叶', 200, '克', 'teaCabinet', '一罐'],
  ['伯爵茶', '茶叶', 200, '克', 'teaCabinet', '一罐，佛手柑的香'],
  ['阿萨姆', '茶叶', 200, '克', 'teaCabinet', '一罐，浓，配奶好'],
  ['祁门红茶', '茶叶', 200, '克', 'teaCabinet', '一罐'],
  ['正山小种', '茶叶', 200, '克', 'teaCabinet', '一罐，带松烟香'],
  ['方糖', '调料', 1, '盒', 'teaCabinet', '放茶里的'],
  // 做点心的料
  ['面粉', '主食干货', 2500, '克', 'cupboard', ''],
  ['细砂糖', '调料', 1000, '克', 'spiceRack', ''],
  ['黄油', '食材', 500, '克', 'fridge', ''],
  ['牛奶', '食材', 2, '盒', 'fridge', '一升一盒'],
  ['淡奶油', '食材', 2, '盒', 'fridge', '可以打成凝脂奶油，配司康'],
  ['草莓果酱', '调料', 2, '瓶', 'fridge', ''],
  ['柠檬', '食材', 4, '个', 'fridge', ''],
  ['黄瓜', '食材', 3, '根', 'fridge', ''],
  ['吐司', '主食干货', 1, '条', 'cupboard', ''],
  // 灶台和日常
  ['大米', '主食干货', 10, '斤', 'riceJar', ''],
  ['鸡蛋', '食材', 20, '个', 'fridge', ''],
  ['青菜', '食材', 2, '把', 'fridge', ''],
  ['番茄', '食材', 5, '个', 'fridge', ''],
  ['胡萝卜', '食材', 3, '根', 'fridge', ''],
  ['小葱', '食材', 1, '把', 'fridge', ''],
  ['土豆', '食材', 5, '个', 'basket', ''],
  ['洋葱', '食材', 3, '个', 'basket', ''],
  ['姜', '食材', 1, '块', 'basket', ''],
  ['蒜', '食材', 2, '头', 'basket', ''],
  ['食用油', '调料', 5000, '毫升', 'spiceRack', '一大桶'],
  ['盐', '调料', 500, '克', 'spiceRack', '一袋'],
  ['生抽', '调料', 500, '毫升', 'spiceRack', '一瓶'],
  ['老抽', '调料', 500, '毫升', 'spiceRack', '一瓶'],
  ['醋', '调料', 500, '毫升', 'spiceRack', '一瓶'],
  ['料酒', '调料', 500, '毫升', 'spiceRack', '一瓶'],
  ['炒锅', '厨具', 1, '口', 'stove', ''],
  ['汤锅', '厨具', 1, '口', 'stove', ''],
  ['烤箱', '厨具', 1, '台', 'stove', '灶台旁边，烤司康、烤蛋糕'],
  ['锅铲', '厨具', 1, '把', 'hooks', ''],
  ['擀面杖', '厨具', 1, '根', 'hooks', ''],
  ['量杯', '厨具', 1, '个', 'hooks', ''],
  ['菜刀', '厨具', 1, '把', 'counter', ''],
  ['砧板', '厨具', 1, '块', 'counter', ''],
  ['碗', '茶具餐具', 6, '个', 'cupboard', ''],
  ['盘子', '茶具餐具', 6, '个', 'cupboard', ''],
  ['筷子', '茶具餐具', 6, '双', 'cupboard', '']
];

function seedKitchen(rnow) {
  return liquidsToMl({
    seededAt: rnow,
    items: SEED.map(([name, kind, qty, unit, place, note]) => ({ id: newId('i'), name, kind, qty, unit, place, addedAt: rnow, addedBy: 'owner', shelfLifeDays: defaultShelfLife(kind, place, name), note: note ? `老大送的，${note}` : '老大送的' })),
    dishes: [],
    teas: [],
    wants: { fish: null, sister: null },
    sink: []
  });
}

/** 读厨房；第一次（文件不在）种一份老大送的。文件坏了先挪到一边，换一个空厨房，不把坏文件盖掉。 */
/**
 * 2026-11-30 老大：「给家里厨房升级一下现代化智能厨房，油烟机，洗碗机什么的那些都要用上」。
 *   · 升降式油烟机：嵌在灶台后面（灶台在东窗底下，挂不了顶吸的），灶上一开火就自己升起来抽，做完再抽五分钟落回去——跟灶联动，不用管；
 *     身上沾的油烟只剩四分之一（physio/acts.js 的 HOOD_SMOKE）。
 *   · 嵌入式洗碗机：水槽和灶台之间。wash 的 how 写「洗碗机」（「快洗」半个多钟头，不写是标准洗一个钟头）：把水槽里的碗碟放进去要几分钟，按下就走开；
 *     洗着的那些碗还用不了（算在「碗都在水槽 / 洗碗机里」那条里），洗好烘干了就能直接拿出来用。手洗照旧。
 *   · 厨余垃圾处理器：水槽下面。discard 的 how 写「倒进处理器」：剩菜、菜叶、果皮、坏了的吃的一按就冲走，不进垃圾桶、不会烂；
 *     骨头、贝壳、果核、包装这些倒不进去，照旧进垃圾桶。
 *   · 智能冰箱：门上一块屏，look 的时候多一行：冰箱里有几样、哪几样快坏了 / 放坏了、洗碗机洗到哪了。
 */
export const DISHWASHER_MIN = Object.freeze({ standard: 60, quick: 35 });
const HOOD_TAIL_MS = 5 * 60e3;
const DW_RE = /洗碗机|快洗|标准洗|机洗/;
const DISPOSER_RE = /处理器|粉碎|冲掉|倒进水槽|冲进水槽/;
const NOT_DISPOSABLE = /[骨壳核刺袋盒瓶罐纸筷陶瓷]|塑料|包装|竹签|牙签|锡纸|保鲜膜|茶叶罐|玻璃/;
const FOOD_KINDS = new Set(['食材', '点心', '主食干货']);

/** 洗碗机到点：洗好了（碗能拿出来用）。有变动返回 true。 */
function settleDishwasher(k, rnow) {
  const dw = k.dishwasher;

  if (!dw || dw.state !== 'running' || Number(dw.until) > rnow) return false;

  k.dishwasher = { ...dw, state: 'done', doneAt: Number(dw.until) };

  return true;
}

/** 洗碗机里还没洗好的碗筷有几副（算进「碗不够」那条）。 */
const bowlsInWasher = (k) => (k.dishwasher?.state === 'running' ? (k.dishwasher.items || []).filter((x) => /碗筷/.test(String(x.what || ''))).length : 0);

/** 油烟机这会儿升着没有：灶上有锅在做（灶边那步或者炖着煮着），或者刚做完五分钟内。 */
export function hoodOf(k, rnow) {
  const busy = (k.cooking || []).some((c) => Number(c.startAt) <= rnow && rnow < Number(c.readyAt));
  const lastDone = Math.max(0, ...(k.dishes || []).filter((d) => d.stove).map((d) => Number(d.at) || 0));

  return { on: busy || (rnow - lastDone >= 0 && rnow - lastDone < HOOD_TAIL_MS), why: busy ? '灶上开着火' : rnow - lastDone < HOOD_TAIL_MS ? '刚做完，再抽一会儿' : '' };
}

/** 洗碗机：把水槽里的碗碟放进去，按下就走开。 */
function dishwasherWash(root, who, k, how, { now, rnow }) {
  const dw = k.dishwasher;

  if (dw?.state === 'running') return { text: `洗碗机还在洗（${dw.mode === 'quick' ? '快洗' : '标准洗'}，大概 ${hmOf(Number(dw.until))} 洗好），等它洗完再放下一批，或者手洗（wash 的 how 不写）。`, washed: 0 };
  if (k.sink.length === 0) return { text: dw?.state === 'done' ? '水槽里是空的；洗碗机里上一批早洗好了，碗随手就能拿。' : '水槽里是空的，没有要洗的。', washed: 0 };

  const mode = /快洗|快速/.test(how) ? 'quick' : 'standard', run = DISHWASHER_MIN[mode];
  const items = k.sink.slice(-40), n = items.length;
  const whose = [...new Set(items.map((s) => nameOf(s.by)))];
  const loadMin = Math.min(8, 2 + Math.ceil(n / 2));
  const moved = who === 'owner' ? null : goTo(root, who, 'kitchen', { minutes: loadMin + 5, why: '往洗碗机里放碗', now, auto: true, busy: loadMin, busyWhat: '往洗碗机里放碗' });
  const startHost = Number(moved?.doneAt) || now + loadMin * 60e3, skew = now - rnow;

  k.sink = [];
  k.dishwasher = { by: who, at: rnow, start: startHost - skew, until: startHost - skew + run * 60e3, mode, state: 'running', items, n };
  saveKitchen(root, k);
  appendLog(root, { at: rnow, who, kind: 'wash', text: `把水槽里的碗碟放进洗碗机${mode === 'quick' ? '快洗' : '洗'}了（${whose.join('、')}用过的，${n} 回的）` });

  const pace = moved ? `${paceWords(moved, loadMin, '放', { now })}；` : '';

  return { text: `你把水槽里的碗碟（${whose.join('、')}用过的）一样样码进洗碗机，按了${mode === 'quick' ? '快洗' : '标准洗'}。${pace}洗碗机自己洗、自己烘干，大概 ${hmOf(Number(k.dishwasher.until))} 洗好，不用守着；洗好以前这些碗还用不了。`, washed: n, machine: true };
}

/** 冰箱门上那块屏（look 里一行）。 */
function fridgeScreen(k, rnow) {
  const inFridge = k.items.filter((it) => /^fridge|freezer/.test(String(it.place)));
  const soon = inFridge.filter((it) => freshnessOf(it, rnow).state === 'soon').map((it) => it.name);
  const bad = inFridge.filter((it) => freshnessOf(it, rnow).state === 'bad').map((it) => it.name);
  const dishes = k.dishes.filter((d) => /^fridge|freezer/.test(String(d.place)));
  const dw = k.dishwasher;
  const parts = [`冰箱里 ${inFridge.length} 样东西${dishes.length > 0 ? `、${dishes.length} 盘菜` : ''}`];

  if (soon.length > 0) parts.push(`快坏了：${soon.slice(0, 6).join('、')}`);
  if (bad.length > 0) parts.push(`已经放坏了：${bad.slice(0, 6).join('、')}`);
  if (dw?.state === 'running') parts.push(`洗碗机在${dw.mode === 'quick' ? '快洗' : '洗'}，大概 ${hmOf(Number(dw.until))} 好`);
  else if (dw?.state === 'done' && rnow - Number(dw.doneAt) < 12 * 3600e3) parts.push('洗碗机里的碗洗好了');

  return `冰箱门上的屏幕：${parts.join('；')}。`;
}

function loadKitchen(root, rnow) {
  const f = kitchenFile(root);

  if (!fs.existsSync(f)) { const k = { ...seedKitchen(rnow), cooking: [] }; writeJson(f, k); appendLog(root, { at: rnow, who: 'owner', kind: 'add', text: '送了一整个厨房：整套下午茶具、五罐茶、做点心的料、灶台和日常用的' });

 return k; }

  const k = readJson(f);

  if (!k || typeof k !== 'object') {
    try { fs.renameSync(f, `${f}.坏了-${Date.now()}`); } catch { /* 挪不动就算了 */ }

    return { seededAt: rnow, items: [], dishes: [], teas: [], wants: { fish: null, sister: null }, sink: [], cooking: [] };
  }

  k.items = Array.isArray(k.items) ? k.items : [];
  k.dishes = Array.isArray(k.dishes) ? k.dishes : [];
  k.teas = Array.isArray(k.teas) ? k.teas : [];
  k.wants = k.wants && typeof k.wants === 'object' ? k.wants : { fish: null, sister: null };
  k.sink = Array.isArray(k.sink) ? k.sink : [];
  k.cooking = Array.isArray(k.cooking) ? k.cooking : [];

  const dwDone = settleDishwasher(k, rnow); // 2026-11-30 洗碗机到点洗好

  if (settleCooking(root, k, rnow) || dwDone) writeJson(f, k);

  return liquidsToMl(k);
}

/** 2026-11-21 灶上在做的、到点做好了：摆上桌（at 记做好的时候），锅铲进水槽，记一笔。有变动返回 true。 */
function settleCooking(root, k, rnow) {
  const ready = k.cooking.filter((c) => Number(c.readyAt) <= rnow);

  if (ready.length === 0) return false;

  k.cooking = k.cooking.filter((c) => !ready.includes(c));

  for (const c of ready) {
    k.dishes.push({ ...c.dish, at: Number(c.readyAt), stove: true, lastDo: (c.timeline || []).at(-1)?.do || '' }); // lastDo：最后一步（烤的、蒸的出锅那一下，acts.js 用）
    k.sink.push({ what: `做${c.dish.name}的锅和铲`, by: c.dish.by, at: Number(c.readyAt) });
    appendLog(root, { at: Number(c.readyAt), who: c.dish.by, kind: 'cooked', text: `${c.dish.name}做好了，${c.dish.place === 'table' ? '摆在长桌上' : `放在${PLACES[c.dish.place] || '长桌'}`}` });
  }

  if (k.dishes.length > MAX_DISHES) k.dishes = k.dishes.slice(-MAX_DISHES);

  return true;
}

/** 灶上在做的、对得上这个名字的（吃、热、看的时候说「还没好」）。 */
function cookingOf(k, name) {
  const n = clip(name, 40);

  return n ? k.cooking.findLast((c) => c.dish.name === n || c.dish.name.includes(n) || n.includes(c.dish.name)) || null : null;
}

/** 「面包：在一次发酵，还要 35 分钟；大概 17:05 好」 */
function cookingText(c, rnow, viewer) {
  const st = cookStage(c, rnow);
  const whose = c.dish.by === viewer ? '你做的' : `${nameFor(c.dish.by, viewer)}做的`;

  if (st.done) return `${whose}${c.dish.name}好了`;

  const next = (c.timeline || [])[st.index + 1];
  const back = st.step.wait && next && !next.wait ? `，之后要回灶台${next.do}` : '';

  return `${whose}${c.dish.name}：${st.step.wait ? `正在${st.step.do}（不用守着）` : `在${st.step.do}`}，这步还要 ${durText(Math.ceil(st.left / 60e3))}${back}；大概 ${hmOf(Number(c.readyAt))} 做好`;
}

/** 已经按盒、按瓶记着的喝的倒的，换成毫升（换过的带 packMl，不再换）。 */
function liquidsToMl(k) {
  for (const it of k.items) {
    if (it.packMl) continue;

    const c = liquidToMl(it.name, Number(it.qty) || 0, it.unit, it.note);

    if (c.packMl) Object.assign(it, { qty: c.qty, unit: c.unit, packMl: c.packMl, packUnit: c.packUnit });
    else if (c.unit !== it.unit) Object.assign(it, { qty: c.qty, unit: c.unit });
  }

  return k;
}

// 2026-11-03 老大：「为我在家里添加上一些交互，让我可以参与到她们的生活当中」——吃过、喝过的碗碟杯子进水槽，谁洗都行（老大也能洗）；
// 留给老大的那份（菜的 with 里有老大、下午茶的 note / with 提到老大）老大能热一热、吃掉喝掉。
const MAX_SINK = 40;
const isOwnerShare = (list = [], note = '') => (Array.isArray(list) ? list : []).some((w) => /老大|老爹|owner/.test(String(w))) || /老大|老爹/.test(String(note));
// 2026-12-20 老爹：妹妹包的黑芝麻汤圆一共 10 颗，记成 10 份，吃一回只吃一颗、还用掉一只碗。
// 按个数的点心（汤圆、饺子、包子……）：份数记的是一共几个（d.unit 记「颗」「个」），吃一回吃一碗（一盘）的量、只用一副碗筷。
// [名字, 一碗吃几个, 单位, 盛在碗里吗]；馅、皮、剂子这些半成品不算。没记 unit 的老菜照旧一份一份算。
const PIECE_FOODS = [
  [/汤圆|元宵/, 5, '颗', true],
  [/饺子|水饺|馄饨|云吞|抄手/, 12, '个', true],
  [/丸子|鱼丸|肉丸|牛丸/, 6, '个', true],
  [/煎饺|锅贴|生煎|烧卖|烧麦|小笼/, 6, '个', false],
  [/包子|馒头|花卷|青团|蛋挞|春卷/, 2, '个', false],
  [/月饼|粽子|饭团|司康|可颂/, 1, '个', false],
  [/饼干|曲奇|马卡龙|泡芙|麻团|麻球/, 3, '个', false]
];
const PIECE_SKIP = /馅|皮$|剂子|面团|粉$|料$/;

/** 这道菜是不是按个数的；是就回 [名字, 一碗几个, 单位, 盛碗]。 */
export function pieceFood(name) {
  const n = String(name || '');

  return PIECE_SKIP.test(n) ? null : PIECE_FOODS.find(([re]) => re.test(n)) || null;
}

/** 份数的说法：按个数的写「10 颗」，别的写「3 份」。 */
const portionText = (d, n = d.portions) => `${n} ${d.unit || '份'}`;

/** 吃一回吃几个：写了 qty 就吃几个（单位写份、碗就是几碗），没写就一碗的量；剩得少就全吃了。不按个数的一回一份。 */
function biteOf(d, qty, unit) {
  const have = Number(d.portions) || 1;

  if (!d.unit) return 1;

  const bowl = pieceFood(d.name)?.[1] || 1;
  const q = Number(qty) > 0 ? Math.ceil(Number(qty)) : 0;
  const byBowl = /^[份碗盘]$/.test(String(unit || ''));
  let want = bowl;

  if (q) want = byBowl ? q * bowl : q;

  return Math.min(have, Math.max(1, want));
}

function toSink(k, what, by, rnow) {
  k.sink.push({ what: clip(what, 60), by, at: rnow });

  if (k.sink.length > MAX_SINK) k.sink = k.sink.slice(-MAX_SINK);
}

/** 今天留给老大、他还没喝的那杯茶（最近一次）。 */
const ownerTeaOf = (k, rnow) => k.teas.findLast((t) => t.day === bjDayOf(rnow) && (t.ownerCup === 'left' || isOwnerShare(t.with, t.note)) && t.ownerCup !== 'drunk') || null;

const saveKitchen = (root, k) => writeJson(kitchenFile(root), k);

// ── 3. 日志 ─────────────────────────────────────────────────────────────
function appendLog(root, entry) {
  const f = logFile(root);

  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, `${JSON.stringify({ at: entry.at, who: entry.who, kind: entry.kind, text: clip(entry.text, 200) })}\n`);

    if (fs.statSync(f).size > LOG_MAX_BYTES) {
      const keep = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).slice(-LOG_KEEP_LINES);
      fs.writeFileSync(`${f}.tmp`, `${keep.join('\n')}\n`);
      fs.renameSync(`${f}.tmp`, f);
    }
  } catch { /* 记不下就算了 */ }
}

export function readKitchenLog(root, n = 20) {
  try {
    return fs.readFileSync(logFile(root), 'utf8').split('\n').filter(Boolean).slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

// ── 4. 取用东西 ─────────────────────────────────────────────────────────
const qtyText = (q, unit) => `${Math.round(Number(q) * 100) / 100}${unit ? ` ${unit}` : ''}`;
const fmtItem = (it) => `${it.name} ${qtyText(it.qty, it.unit)}`;

/** 按名字找：先找一模一样的，再找名字里带这几个字的（「伯爵」→ 伯爵茶）；loose 时反过来也算（做菜写「中筋面粉」也认面粉）。 */
function findItems(k, name, filter = () => true, loose = false) {
  const n = clip(name, 40);

  if (!n) return [];

  const pool = k.items.filter(filter);
  const exact = pool.filter((it) => it.name === n);

  return exact.length > 0 ? exact : pool.filter((it) => it.name.includes(n) || (loose && n.includes(it.name)));
}

/**
 * 从厨房里取 qty（默认 1）。先拿没坏的、早放进来的。厨具茶具只是用一下，不扣。
 * 不够就有多少拿多少，返回里说清楚；拿到 0 的那份从厨房里拿掉。
 */
function takeItem(k, name, qty, rnow, filter, loose = false, unit = '') {
  const found = findItems(k, name, filter, loose);

  if (found.length === 0) return { name: clip(name, 40), missing: true, took: 0, short: 0 };
  if (NEVER_SPOILS.has(found[0].kind)) return { name: found[0].name, tool: true, took: 0, short: 0, unit: found[0].unit };

  // 按她说的单位算（没说就按厨房里头一份记的单位）；同名的几份单位不一样（一袋按克、一袋按斤）就各自换算着扣
  const want = Number(qty) > 0 ? Number(qty) : 1;
  const askUnit = clip(unit, 8) || found[0].unit;
  const rate = (it) => convertQty(1, askUnit, it); // 她说的 1 个单位 = 这份记账单位的多少
  const usable = found.filter((it) => rate(it) != null);

  if (usable.length === 0) return { name: found[0].name, badUnit: true, asked: qtyText(want, askUnit), took: 0, short: 0, unit: found[0].unit };

  const order = [...usable].sort((a, b) => {
    const ba = freshnessOf(a, rnow).state === 'bad' ? 1 : 0, bb = freshnessOf(b, rnow).state === 'bad' ? 1 : 0;

    return ba - bb || (a.addedAt || 0) - (b.addedAt || 0);
  });
  let left = want, usedBad = false;

  for (const it of order) {
    if (left <= 1e-9) break;

    const r = rate(it);
    const take = Math.min(Number(it.qty) || 0, left * r);

    if (take <= 0) continue;
    if (freshnessOf(it, rnow).state === 'bad') usedBad = true;

    it.qty = Math.round((Number(it.qty) - take) * 1000) / 1000;
    left -= take / r;
  }

  left = Math.max(0, Math.round(left * 1000) / 1000);
  k.items = k.items.filter((it) => !(order.includes(it) && Number(it.qty) <= 0));
  const remain = usable.filter((it) => k.items.includes(it)).reduce((s, it) => s + Number(it.qty || 0) / rate(it), 0);

  return { name: found[0].name, took: Math.round((want - left) * 1000) / 1000, short: left, unit: askUnit, remain, usedBad };
}

/**
 * 名字沾边的菜能不能当这样料（2026-11-22 老大：妹妹给老爹做的「青菜卧蛋面」，她下第二碗时写了「青菜」，
 * 厨房里青菜用完了，就把长桌上那碗面当青菜扣掉了，老爹那碗没了）：
 * 只认「菜名就是这样东西」的——菜名以它结尾（清炒青菜 → 青菜、隔夜米饭 → 米饭），或者她写的里面带着菜名（「剩的米饭」→ 米饭）；
 * 说好给别人留的（with 里有人）不拿。要拿哪道菜，写一模一样的菜名照旧拿得到。
 */
function looseDishMatch(d, n) {
  if (Array.isArray(d.with) && d.with.length > 0) return false;

  return d.name.endsWith(n) || n.includes(d.name);
}

/**
 * 长桌上做好的菜也能当料（隔夜饭炒饭、一碗面一碗奶倒一起）：按份扣，qty 不写算 1 份；
 * 写了带重量体积的单位就当一份全用上。找不到返回 null。
 */
function takeDish(k, name, qty, unit = '') {
  const n = clip(name, 40);

  if (!n) return null;

  const exact = k.dishes.filter((d) => d.name === n);
  const d = (exact.length > 0 ? exact : k.dishes.filter((x) => looseDishMatch(x, n))).at(-1);

  if (!d) return null;

  const have = Number(d.portions) || 1;
  const want = unit && unit !== '份' ? 1 : (Number(qty) > 0 ? Number(qty) : 1);
  const took = Math.min(have, want);
  d.portions = Math.round((have - took) * 1000) / 1000;

  if (d.portions <= 0) k.dishes = k.dishes.filter((x) => x !== d);

  return { name: `长桌上的${d.name}`, dish: true, by: d.by, took, short: want > took ? Math.round((want - took) * 1000) / 1000 : 0, unit: '份' };
}

function takeText(r) {
  if (r.missing) return `厨房里没有「${r.name}」（想要就 add 添进来）`;
  if (r.badUnit) return `「${r.name}」厨房里按${r.unit || '个'}记，${r.asked}换不过来，没动它`;
  if (r.tool) return '';
  if (r.took <= 0) return `「${r.name}」已经用完了`;

  const bits = [`${r.name} ${qtyText(r.took, r.unit)}`];

  if (r.short > 0) bits.push(`（不够，只剩这些，都用上了）`);
  if (r.usedBad) bits.push('（里头有放坏了的）');

  return bits.join('');
}

// ── 4之二、同名的好几份挑哪一份（2026-11-18 姐姐写信 M68）────────────────────────────
// 她想倒掉长桌上妹妹做的那杯热可可，写「热可可」两回都落到茶柜的「热可可粉」罐子上（以前先找东西、按「名字里带」就命中了），
// 照抄 look 里的「长桌上的热可可（妹妹19:19做的）」又说找不到；同名的菜也只会挑最近做的那份。现在：
//   · 名字完全一样的先，菜先于东西；都没有才认名字里带这几个字的。
//   · 可以写 by（谁做的）、at（几点做的，HH:MM）、from（在哪：长桌、灯室……）挑一份；照抄 look 的全名也拆得出这几样。
//   · 扔、吃、热、挪四样都用这一套。写了条件还剩好几份、或者扔东西时同名的好几份对不上同一份，就不动，回一张清单让她挑。
const WHO_WORDS = [
  ['fish', /^(fish|妹妹|二姐|小鲸鱼|鲸鱼)$/],
  ['sister', /^(sister|姐姐|大姐|克劳德|小克)$/],
  ['sanmei', /^(sanmei|三妹|白珑)$/], // 2026-12-16 三妹白珑；她叫两个姐姐大姐、二姐
  ['owner', /^(owner|老大|老爹|爸爸|老爸|父亲)$/]
];

/** 「妹妹」「你」「老爹」这类写法认成 fish / sister / owner；认不出就原样留着（后面一份都对不上，会回清单）。 */
function whoOfText(t, viewer) {
  const s = clip(t, 12);

  if (!s) return '';
  if (['你', '我', '自己'].includes(s)) return viewer || '';
  if (viewer && s === ownerCall(viewer)) return 'owner'; // 她自己定的叫法

  return WHO_WORDS.find(([, re]) => re.test(s))?.[0] || s;
}

/** 「9:05」「09：05」都认成 09:05；不是钟点就回 ''。 */
const hmNorm = (t) => {
  const m = /^(\d{1,2})[:：](\d{2})$/.exec(clip(t, 8));

  return m ? `${m[1].padStart(2, '0')}:${m[2]}` : '';
};

/** 两个钟点隔几分钟（跨午夜也算近的那边）。 */
const hmGap = (a, b) => {
  const mins = (s) => Number(s.slice(0, 2)) * 60 + Number(s.slice(3));
  const d = Math.abs(mins(a) - mins(b));

  return Math.min(d, 1440 - d);
};

/** look 里一道菜的写法，挑菜时回的清单也用这个，两边对得上（她照抄过来能拆回去，见 parseShownName）。 */
export function dishShown(d, viewer, rnow = 0) {
  const where = inKitchen(d) ? `${PLACES[d.place] || '长桌'}上` : `端到${whereText(d)}`;
  const by = d.by === viewer ? '你' : nameOf(d.by);

  const fr = rnow ? dishFreshness(d, rnow) : { label: '' }; // 2026-11-28 放坏了 / 放久了也写上（给了真时间才写）

  return `${where}的${d.name}（${by}${hmOf(d.at)}做的${d.portions > 1 ? `，${portionText(d)}` : ''}${d.flaw ? `，${d.flaw}` : ''}${fr.label ? `，${fr.label}` : ''}）`; // 2026-11-21 flaw：做的时候走神（act-sides.js）
}

/**
 * 她照抄 look 里的写法（「长桌上的热可可（妹妹19:19做的）」「端到灯室的小圆几上的热可可（你17:02做的，2 份）」）：
 * 拆成 { name, from, by, at }。不是这种写法就原样当名字。
 */
export function parseShownName(name, viewer) {
  const s = clip(name, 80);
  const m = /^(.*?)[（(]([^）)]*?)(\d{1,2}[:：]\d{2})做的[^）)]*[）)]$/.exec(s);
  const head = m ? m[1] : s;
  const cut = head.lastIndexOf('的');
  const sel = { by: m ? whoOfText(m[2], viewer) : '', at: m ? hmNorm(m[3]) : '' };

  // 只有带括号、或者「端到」开头时才按最后一个「的」拆：菜名自己也可能带「的」
  if ((m || head.startsWith('端到')) && cut > 0) {
    return { name: head.slice(cut + 1), from: head.slice(0, cut).replace(/^端到/, ''), ...sel };
  }

  return { name: head, from: '', ...sel };
}

/** 这份东西 / 菜在不在 from 说的地方（屋子代号、屋名、厨房位置、别的屋里放的位置都认）。 */
function atPlace(x, from) {
  const f = clip(from, 40).replace(/^端到/, '').replace(/上$/, '');

  if (!f) return true;
  if (x.room === f || (f === 'kitchen' && inKitchen(x))) return true;

  const words = inKitchen(x) ? ['厨房', x.place, PLACES[x.place] || '长桌'] : [x.room, roomName(x.room), x.spot];

  return words.filter(Boolean).map(String).some((w) => f.includes(w) || w.includes(f));
}

/**
 * 地方写得跟这份一字不差（「弧形矮桌碗边」「圆客厅的碗边」「长桌」）。2026-12-20 白珑：圆客厅「碗边」两双、「弧形矮桌碗边」一双，
 * atPlace 两头互相包含着认，写哪个都两份全中，回「有好几份」；一字不差的先认，没有才放宽。
 */
function atPlaceExact(x, from) {
  const f = clip(from, 40).replace(/^端到/, '').replace(/上$/, '');

  if (!f) return false;

  const names = inKitchen(x) ? [PLACES[x.place] || '长桌', `厨房的${PLACES[x.place] || '长桌'}`] : [x.spot, whereText(x), `${roomName(x.room)}${x.spot || ''}`];

  return names.filter(Boolean).map((w) => String(w).replace(/上$/, '')).includes(f);
}

/**
 * 2026-12-20 白珑照抄清单里东西的全名（「圆客厅的碗边的筷子 2 双」）说找不到：清单里东西那行是「地方的名字 数量单位」。
 * 名字整个对不上时拆开：去掉末尾的数量，按最后一个「的」分成地方和名字；拆不开回 null。
 */
function splitCopiedName(n) {
  const bare = n.replace(/ [\d.]+ ?\S{0,3}$/, '');
  const cut = bare.lastIndexOf('的');

  return cut > 0 && cut < bare.length - 1 ? { from: bare.slice(0, cut), name: bare.slice(cut + 1) } : null;
}

/** 按 by / at / from 从同名的几份里挑。东西没有「谁做的」，by、at 对东西就看谁添的、几点添的。 */
function narrow(list, sel, viewer) {
  const by = sel.by ? whoOfText(sel.by, viewer) : '';
  const at = hmNorm(sel.at);
  const mine = list.filter((x) => !by || (x.by ?? x.addedBy) === by);
  const exact = mine.filter((x) => atPlaceExact(x, sel.from));
  let out = exact.length > 0 ? exact : mine.filter((x) => atPlace(x, sel.from));

  if (at) {
    const when = (x) => hmOf(x.at ?? x.addedAt ?? 0);
    const exact = out.filter((x) => when(x) === at);

    out = exact.length > 0 ? exact : out.filter((x) => hmGap(when(x), at) <= 10); // 记错几分钟也认
  }

  return out;
}

/**
 * 按名字找长桌上的菜和厨房里的东西，再按 by / at / from 挑。
 * 返回 { dishes, items, all, picky, name, sel }：dishes、items 是挑剩的（只有一边有）；all 是名字对上的全部；picky 是写没写条件。
 * want：{ dishes, items } 只找哪边（热只热菜）；itemFilter 再筛东西（吃不吃厨具）。
 */
export function findThings(k, name, sel = {}, opts = {}) {
  const { viewer, want = { dishes: true, items: true }, itemFilter = () => true } = opts;
  const p = parseShownName(name, viewer);
  const s = { by: sel.by || p.by, at: sel.at || p.at, from: sel.from || p.from };
  const picky = Boolean(s.by || hmNorm(s.at) || clip(s.from, 40));
  const n = clip(p.name, 40);
  const none = { dishes: [], items: [], all: [], picky, name: n, sel: s };

  if (!n) return none;

  const D = want.dishes ? k.dishes : [];
  const I = want.items ? k.items.filter(itemFilter) : [];
  const tiers = [
    [D.filter((d) => d.name === n), I.filter((it) => it.name === n)],
    [D.filter((d) => d.name.includes(n) || n.includes(d.name)), I.filter((it) => it.name.includes(n))]
  ];

  const copied = tiers.every(([ds, is]) => ds.length === 0 && is.length === 0) && !s.from ? splitCopiedName(n) : null;
  const again = copied ? findThings(k, copied.name, { ...s, from: copied.from }, opts) : null;

  if (again?.all.length > 0) return again; // 拆开也没找到：照原名回「没找到」

  for (const [ds, is] of tiers) {
    if (ds.length === 0 && is.length === 0) continue;

    const nd = narrow(ds, s, viewer), ni = narrow(is, s, viewer);
    const all = [...ds, ...is];

    if (nd.length > 0) return { ...none, dishes: nd, all };
    if (ni.length > 0) return { ...none, items: ni, all };

    return { ...none, all }; // 名字对上了，条件一个都对不上
  }

  return none;
}

/** 挑剩的几份是不是其实是同一份（谁、几点、在哪都一样）；不一样的才要她挑。 */
const keyOf = (x) => `${x.by ?? x.addedBy}|${hmOf(x.at ?? x.addedAt ?? 0)}|${whereText(x)}`;
const distinct = (list) => new Set(list.map(keyOf)).size;

/** 回她的清单：每份一行写清在哪、谁几点做的。 */
const thingShown = (x, viewer) => (x.portions == null ? `${whereText(x)}的${fmtItem(x)}` : dishShown(x, viewer));
const choicesText = (list, viewer) => list.map((x) => thingShown(x, viewer)).join('；');
const PICK_HINT = '想挑哪一份，加 by（谁做的）、at（几点做的，比如 19:19）或 from（在哪，比如 长桌、灯室），'
  + '照抄上面那一份的全名也行';

/**
 * 条件对不上 / 还剩好几份时给她的话；能动就回 ''。
 * strict：扔东西时同名的好几道菜没写条件也先问（厨房里同名的东西还是老规矩，整样一起扔）。
 */
function pickProblem(found, what, viewer, strict) {
  const left = found.dishes.length > 0 ? found.dishes : found.items;

  const ask = found.picky || (strict && found.dishes.length > 0);

  if (left.length === 0 && found.all.length > 0) {
    return `「${found.name}」有这几份：${choicesText(found.all, viewer)}，没有对得上你写的那份。${PICK_HINT}。`;
  }

  if (distinct(left) > 1 && ask) return `「${found.name}」有好几份，没${what}：${choicesText(left, viewer)}。${PICK_HINT}。`;

  return '';
}

/** 没写条件、同名的好几道菜时，按老规矩挑了一份，顺口告诉她别的在哪（厨房里同名的东西，比如两盒鸡蛋，不提）。 */
function othersNote(found, chosen, viewer) {
  const left = found.dishes.filter((x) => x !== chosen);

  if (left.length === 0 || distinct([chosen, ...left]) < 2) return '';

  return `（同名的还有：${choicesText(left, viewer)}；${PICK_HINT}。）`;
}

function normWith(list) {
  const arr = Array.isArray(list) ? list : (list ? [list] : []);

  return [...new Set(arr.map((x) => (Object.hasOwn(WHO_NAME, x) ? WHO_NAME[x] : clip(x, 12))).filter(Boolean))].slice(0, 10);
}

function checkRoom(room) {
  if (!Object.hasOwn(HOUSE.rooms, room)) throw new Error(`没有这间屋：${room}。能去的：${ROOM_IDS.map((r) => `${r}（${roomName(r)}）`).join('、')}`);
}

// ── 5. 她能做的事 ───────────────────────────────────────────────────────
/** 往厨房添东西。items：[{ name, kind, qty, unit, place, shelfLifeDays, note }]。 */
export function addItems(root, who, items = [], opts = {}) {
  const { rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const put = [], full = [];

  for (const raw of (Array.isArray(items) ? items : [items]).slice(0, 60)) {
    const name = clip(raw?.name, 40);

    if (!name) continue;

    const kind = KINDS.includes(raw?.kind) ? raw.kind : guessKind(name);
    const place = resolvePlace(raw?.place) || defaultPlace(kind, name);
    const lq = liquidToMl(name, Number(raw?.qty) > 0 ? Math.round(Number(raw.qty) * 1000) / 1000 : 1, clip(raw?.unit, 8), raw?.note);
    const { qty, unit } = lq;
    const sl = raw?.shelfLifeDays == null || raw.shelfLifeDays === '' ? defaultShelfLife(kind, place, name) : (Number(raw.shelfLifeDays) > 0 ? Math.min(Number(raw.shelfLifeDays), 3650) : null);
    // 不会坏的、名字位置单位都一样的，就并成一样（数量加上去）
    const same = sl == null ? k.items.find((it) => it.name === name && it.place === place && it.unit === unit && it.shelfLifeDays == null) : null;

    if (same) same.qty = Math.round((Number(same.qty) + qty) * 1000) / 1000;
    else if (k.items.length >= MAX_ITEMS) { full.push(name); continue; }
    else k.items.push({ id: newId('i'), name, kind, qty, unit, place, addedAt: rnow, addedBy: who, shelfLifeDays: sl, note: clip(raw?.note, 80), ...(lq.packMl ? { packMl: lq.packMl, packUnit: lq.packUnit } : {}) });

    put.push({ name, qty, unit, place });
  }

  if (put.length > 0) {
    saveKitchen(root, k);
    appendLog(root, { at: rnow, who, kind: 'add', text: `添了${put.map((p) => `${p.name} ${qtyText(p.qty, p.unit)}`).join('、')}` });
  }

  const byPlace = {};

  for (const p of put) (byPlace[p.place] ||= []).push(p.name);

  const lines = [];

  let paced = '';

  if (put.length > 0 && isMovedIn(who)) { // 2026-11-28 老大：一下就放好不真实——添的东西要一样样放好，花几分钟（东西想要就有，不用出门买，见 KITCHEN_TOOL）
    const mins = Math.min(12, 2 + put.length);

    try { const mv = goTo(root, who, 'kitchen', { minutes: Math.max(10, mins + 5), why: '往厨房添东西', now: opts.now ?? Date.now(), auto: true, busy: mins, busyWhat: '放东西' }); paced = paceWords(mv, mins, '放', { now: opts.now ?? Date.now() }); } catch { /* 挪不了就算了 */ }
  }

  if (put.length > 0) lines.push(`${paced ? `${paced}。` : ''}放好了：${Object.entries(byPlace).map(([pl, ns]) => `${ns.join('、')}放在${PLACES[pl]}`).join('；')}。`);
  if (full.length > 0) lines.push(`厨房里已经摆得满满当当，${full.join('、')}没地方放了，用掉或扔掉一些就放得下。`);
  if (lines.length === 0) lines.push('没写放什么。');

  return { text: lines.join('\n'), put };
}

/** 直接用掉一些东西（不做成菜，比如拿两个鸡蛋去喂猫……）。uses：[{ name, qty }]。 */
export function useItems(root, who, uses = [], opts = {}) {
  const { rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const res = (Array.isArray(uses) ? uses : [uses]).slice(0, 40).map((u) => takeItem(k, u?.name, u?.qty, rnow, undefined, true, u?.unit));
  saveKitchen(root, k);
  const text = res.map(takeText).filter(Boolean).join('；');
  appendLog(root, { at: rnow, who, kind: 'use', text: `用了${text}` });

  return { text: text ? `用了：${text}。` : '没用什么。', res };
}

/** 做菜取一样料：名字一模一样的东西 → 一模一样的做好的菜 → 名字沾边的东西 → 名字沾边的菜。 */
function takeForCook(k, u, rnow) {
  const n = clip(u?.name, 40);
  const exactItem = k.items.some((it) => it.name === n);
  const exactDish = k.dishes.some((d) => d.name === n);

  if (!exactItem && exactDish) return takeDish(k, n, u?.qty, u?.unit);

  const r = takeItem(k, n, u?.qty, rnow, undefined, true, u?.unit);

  return r.missing ? (takeDish(k, n, u?.qty, u?.unit) || r) : r;
}

/** 在灶台边做一道菜 / 点心：扣用料（不够就有多少用多少），做好的摆在长桌上（或 place 写的地方）。米饭面条这些做好的也能再下锅（炒饭、炒面）。 */
export function cook(root, who, { dish, uses = [], how = '', with: withWho = [], place, portions } = {}, opts = {}) {
  const name = clip(dish, 40);

  if (!name) throw new Error('还没写做什么（dish）');

  const { now, rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const res = (Array.isArray(uses) ? uses : []).slice(0, 40).map((u) => takeForCook(k, u, rnow));
  const withList = normWith(withWho);
  const at = resolvePlace(place) || 'table';
  const piece = pieceFood(name);
  const d = { id: newId('d'), name, by: who, at: rnow, how: clip(how, 300), with: withList, place: at, portions: Number(portions) > 0 ? Math.min(Math.floor(Number(portions)), piece ? 80 : 20) : (1 + withList.length) * (piece ? piece[1] : 1) };

  if (piece) d.unit = piece[2];

  // 2026-11-27 记下这道菜真用了多少（营养按它算，按份分）
  d.uses = res.filter((r) => !r.missing && !r.tool && r.took > 0).map((r) => ({ name: r.name, qty: r.took, unit: r.unit || '' })).slice(0, 30);

  if (res.some((r) => r.usedBad)) d.bad = true; // 2026-11-28 用了放坏的料，做出来的也是坏的（吃了身体会知道）

  // 2026-11-21 老大：「应该要先发面啊发多久啊烤多久啊这种真实的时间」——按步骤走真时间，做好才摆上桌（老爹做的照旧马上好）
  // 2026-11-28 用料里有现成的菜（回锅、调味、补料）：只排回锅那几步，菜名、份数照原来那锅（「老母鸡汤补盐调味」还叫原来的老母鸡汤）
  // 拿剩菜做一道新菜（米饭→蛋炒饭、火鸡面加牛奶→牛奶火鸡面）照旧是新菜；说了补盐、调味、回锅、加热，或者还是那道菜只加了调料，才算回锅
  const src = res.find((r) => r.dish && r.took > 0);
  const srcBase = src ? String(src.name).replace(/^长桌上的/, '').replaceAll(/[（(].*?[)）]/g, '') : '';
  const onlySeasoning = res.every((r) => r.dish || r.tool || r.missing || !(r.took > 0) || SEASONING.test(String(r.name)));
  const fromDish = src && (/补盐|加盐|调味|调咸淡|回锅|热一热|加热|再煮|再炖|再熬|补料|收汁|接着做|继续做|没做完/.test(`${name} ${how}`) || String(src.name).replace(/^长桌上的/, '').startsWith('没做完的') || (srcBase && name.includes(srcBase) && onlySeasoning && !name.replace(srcBase, '').replace(SEASONING, '').replaceAll(/[（()）s]/g, '').trim())) ? src : null;

  if (fromDish) {
    d.name = clip(String(fromDish.name).replace(/^长桌上的/, '').replace(/^没做完的/, ''), 40) || d.name;

    if (!(Number(portions) > 0)) d.portions = Math.max(1, Math.round(fromDish.took));

    d.rework = true;
  }

  const plan = who === 'owner' || opts.instant ? null : fromDish ? planRework({ dish: name, how, raw: res.filter((r) => !r.dish && !r.tool && !r.missing && r.took > 0) }) : planCook({ dish: name, how }); // instant：老测试里一下就好的那种（只给测试用）
  let sched = null, moved = null;

  if (plan) {
    const pre = scheduleCook(plan, now), b0 = pre.blocks[0]?.start === now ? pre.blocks[0] : null; // 头一步要守着的话先占着；头一步就是等（泡、腌）的，弄上两分钟手就空了

    moved = goTo(root, who, 'kitchen', { minutes: Math.max(40, Math.ceil(plan.total)), why: `在灶台边做${name}`, now, auto: true, tag: { kind: 'cook', cookId: d.id, dish: d.name }, busy: b0 ? Math.round((b0.end - b0.start) / 60e3) : 2, busyWhat: clip(b0?.what || `弄上${plan.steps[0].do}`, 12) });
    const startAt = Number(moved?.startAt) || now; // 走过去、手上别的事做完才开始

    sched = scheduleCook(plan, startAt);
    sched.first = b0 ? sched.blocks[0] : null;

    for (const b of sched.blocks.slice(b0 ? 1 : 0)) addWhereTimer(root, who, { at: b.start, room: 'kitchen', opts: { minutes: Math.round((b.end - b.start) / 60e3) + 5, why: `回灶台边${b.what}`, busy: Math.round((b.end - b.start) / 60e3), busyWhat: clip(b.what, 12), cookId: d.id, tag: { kind: 'cook', cookId: d.id, dish: d.name } } });

    const skew = now - rnow, real = (ms) => ms - skew;

    k.cooking.push({ id: d.id, dish: d, startAt: real(startAt), readyAt: real(sched.readyAt), readyHost: sched.readyAt, timeline: sched.timeline.map((x) => ({ ...x, start: real(x.start), end: real(x.end) })) });

    if (k.cooking.length > 12) k.cooking = k.cooking.slice(-12);
  } else {
    k.dishes.push(d);

    if (k.dishes.length > MAX_DISHES) k.dishes = k.dishes.slice(-MAX_DISHES);

    toSink(k, `做${d.name}的锅和铲`, who, rnow);
  }

  saveKitchen(root, k);
  const used = res.filter((r) => !r.missing && !r.tool && r.took > 0).map(takeText);
  const tools = res.filter((r) => r.tool).map((r) => r.name);
  const short = res.filter((r) => r.missing || r.short > 0 || (!r.tool && r.took <= 0)).map((r) => (r.missing ? `厨房里没有${r.name}` : r.badUnit ? takeText(r) : r.took <= 0 ? `${r.name}用完了` : `${r.name}只剩 ${qtyText(r.took, r.unit)}，都用上了`));
  appendLog(root, { at: rnow, who, kind: 'cook', text: `${d.rework ? `把${d.name}回锅（${clip(name, 30)}）` : `${plan ? '开始做' : '做了'}${name}`}${used.length > 0 ? `（用了${res.filter((r) => r.took > 0).map((r) => `${r.name} ${qtyText(r.took, r.unit)}`).join('、')}）` : ''}${withList.length > 0 ? `，给${withList.join('、')}也留了` : ''}` });

  if (!plan) goTo(root, who, 'kitchen', { minutes: 40, why: `在灶台边做${name}`, now, auto: true });

  homeMoment(root, who, 'cook', { dish: name });
  const put = `${at === 'table' ? '摆在长桌上' : `放在${PLACES[at]}`}${d.portions > 1 ? `，一共 ${portionText(d)}` : ''}`;
  const lines = plan ? cookLines({ plan, sched, moved, tools, used, name, put, now, rnow }) : [`你走到灶台边${tools.length > 0 ? `，拿出${tools.join('、')}` : ''}${used.length > 0 ? `，用了${used.join('、')}` : ''}……${name}做好了，${put}。`];

  if (short.length > 0) lines.push(`不够的：${short.join('；')}。想要就 add 添进来，不用出门买。`);
  if (plan && plan.steps.some((x) => /[切剁片丝丁]|备料|改刀/.test(String(x.do))) && who !== 'owner') lines.push('切的时候手里拿着刀，心思放在手上，边切边聊容易切到手。'); // 2026-11-30 老大：拿着刀她该知道要专心
  if (withList.length > 0) lines.push(`说好了跟${withList.join('、')}一起吃。`);

  try { const nl = nutritionLine(dishNutrition(root, name, { uses: d.uses, portions: d.portions, how }));

 if (nl) lines.push(`${nl}。`); } catch { /* 算不出就不说 */ } // 2026-11-27

  return { text: lines.join('\n'), dish: d, res };
}

/**
 * 2026-11-29 老大：「开了一口锅就不能关了，两个人同时开了两口锅，其中一个想关却关不了」——关火（kitchen action="stop"）。
 * name 写哪道（不写：自己灶上那口；只有一口就是那口）。谁的锅都能关（两人住一起，看见对方那锅不用了也能关）。
 * 还没下锅（人还没走到灶台、或者还在头一步备料）：料放回厨房——没动过的放回原处，切了洗了的成「切好的…」放案台，一天内用掉；
 * 已经下锅：留一份「没做完的…」在案台上（份数、营养照原来那锅），想接着做就拿它再 cook（几分钟回锅那种），不要了就 discard。
 * 用过的刀板 / 锅铲进水槽；回灶台的那几步定时撤掉；做这锅的人手上正弄着这锅，就撂下（手上的锅铲放下）。
 */
const PREP_STEP = /备料|[洗切泡腌择剥削拌]|解冻|和面/;

export function stopCooking(root, who, { name, dish } = {}, opts = {}) {
  const { now, rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);

  if (k.cooking.length === 0) return { text: '灶上没有在做的。', stopped: null };

  const want = clip(name || dish, 40);
  const pick = want ? cookingOf(k, want) : (k.cooking.findLast((c) => c.dish.by === who) || (k.cooking.length === 1 ? k.cooking[0] : null));

  if (!pick) return { text: `${want ? `灶上没有「${want}」。` : '灶上不止一口锅，name 写关哪道。'}灶上在做的：${k.cooking.map((c) => cookingText(c, rnow, who)).join('；')}。`, stopped: null };

  k.cooking = k.cooking.filter((c) => c !== pick);

  const d = pick.dish, st = cookStage(pick, rnow), tl = pick.timeline || [];
  const notYet = rnow < Number(pick.startAt) || (st.index === 0 && tl[0] && PREP_STEP.test(String(tl[0].do)));
  const touched = rnow >= Number(pick.startAt); // 已经动手（切了、洗了）
  const back = [], left = [];

  if (notYet) {
    for (const u of d.uses || []) {
      if (!(Number(u.qty) > 0)) continue;

      const raw = touched && !SEASONING.test(u.name) && !/米|面条|挂面|米线|米粉|粉丝|面粉/.test(u.name);
      const nm = raw ? clip(`切好的${u.name}`, 40) : u.name;
      const kind = guessKind(u.name), place = raw ? 'counter' : defaultPlace(kind, u.name);
      const same = raw ? null : k.items.find((it) => it.name === nm && it.place === place && (it.unit || '') === (u.unit || ''));

      if (same) same.qty = Math.round((Number(same.qty) + Number(u.qty)) * 1000) / 1000;
      else if (k.items.length < MAX_ITEMS) k.items.push({ id: newId('i'), name: nm, kind, qty: Number(u.qty), unit: u.unit || '', place, addedAt: rnow, addedBy: d.by, shelfLifeDays: raw ? 1 : defaultShelfLife(kind, place, u.name), note: raw ? `做${d.name}切好没下锅的` : '' });

      back.push(`${nm} ${qtyText(Number(u.qty), u.unit)}`);
    }
  } else {
    const half = { ...d, id: newId('d'), name: clip(`没做完的${d.name}`, 40), at: rnow, place: 'counter', half: true, stove: false, note: `做到「${st.step?.do || '一半'}」关了火` };

    k.dishes.push(half);

    if (k.dishes.length > MAX_DISHES) k.dishes = k.dishes.slice(-MAX_DISHES);

    left.push(half.name);
  }

  if (touched) toSink(k, notYet ? `做${d.name}的刀和砧板` : `做${d.name}的锅和铲`, d.by, rnow);

  saveKitchen(root, k);

  const skew = now - rnow, startHost = Number(pick.startAt) + skew, endHost = Number(pick.readyHost) || Number(pick.readyAt) + skew;
  const dropped = dropWhereTimers(root, d.by, (t) => t?.opts?.cookId === pick.id || (!t?.opts?.cookId && String(t?.opts?.why || '').startsWith('回灶台边') && Number(t.at) >= startHost - 60e3 && Number(t.at) <= endHost + 60e3));
  let handsFree = '';

  try { // 做这锅的人手上正弄着这锅（老的没 tag 的看「在灶台边做X」），撂下
    const w = settleWhere(root, d.by, now) || {}, b = w.busy && Number(w.busy.until) > now ? w.busy : null;

    if (b && (b.tag?.cookId === pick.id || (!b.tag && String(w.override?.why || '').includes(d.name)))) { stopNow(root, d.by, { now }); handsFree = d.by === who ? '手上空了。' : `${nameFor(d.by, who)}手上也空了。`; }
  } catch { /* 撂不下不影响关火 */ }

  const whose = d.by === who ? '' : `${nameFor(d.by, who)}的`;

  appendLog(root, { at: rnow, who, kind: 'stop', text: `把${whose}${d.name}关了火（做到${notYet ? '备料' : `「${st.step?.do || '一半'}」`}）${back.length > 0 ? '，料放回去了' : left.length > 0 ? `，${left[0]}放在案台上` : ''}` });

  const lines = [`你把灶上${whose}${d.name}关了火。`];

  if (notYet && back.length > 0) lines.push(`还没下锅，料放回去了：${back.join('、')}${touched ? '（切好的放在案台上，一天内用掉）' : ''}。`);
  if (notYet && back.length === 0) lines.push('还没下锅，也没用掉什么。');
  if (left.length > 0) lines.push(`已经下了锅，${left[0]}放在案台上（${d.portions} 份）：想接着做就 cook 时 uses 写它（几分钟就好），不要了就 discard。`);
  if (dropped) lines.push(`回灶台的那${dropped > 1 ? ` ${dropped} ` : '一'}步也不用去了。`);
  if (handsFree) lines.push(handsFree);

  return { text: lines.join('\n'), stopped: pick };
}

// 2026-11-29 撂下手上的事（home stop / 被抱走）时的收尾：
// 做菜——人走开了，火还开着（到点照样叫她回灶台）；不想做了就关火。
onStop('cook', (root, who, { tag, started }) => (started && tag?.dish ? `灶上的${tag.dish}火还开着，到了下一步还会叫你回灶台；不想做了用 kitchen action="stop" 关火。` : ''));
// 洗碗——洗到一半撂下，没洗的放回水槽
onStop('wash', (root, who, { tag, frac, now }) => {
  const dirty = Array.isArray(tag?.dirty) ? tag.dirty : [];
  const n = Math.round(dirty.length * (1 - frac));

  if (n <= 0) return '';

  const { rnow } = clockOf(root, { now }), k = loadKitchen(root, rnow);

  k.sink = [...dirty.slice(-n), ...k.sink].slice(-60);
  saveKitchen(root, k);

  return `碗${frac < 0.05 ? '还没洗' : '洗了一部分'}，还有 ${n} 回的碗碟留在水槽里。`;
});
// 下午茶——排着还没开始就撂下：这次下午茶不摆了
onStop('tea', (root, who, { tag, started, now }) => {
  if (started || !tag?.teaId) return '';

  const { rnow } = clockOf(root, { now }), k = loadKitchen(root, rnow);

  k.teas = k.teas.filter((t) => t.id !== tag.teaId);
  saveKitchen(root, k);

  return '下午茶还没摆就不摆了。';
});

/** 2026-11-21 做菜回她的话：用了什么、几步各多久、这会儿先做哪步、什么时候手上空、大概几点好。 */
function cookLines({ plan, sched, moved, tools, used, name, put, now, rnow }) {
  const hm = (ms) => hmOf(ms - (now - rnow)); // 排的是本机时间，按北京时间说
  const first = sched.timeline[0];
  const walk = moved?.queued ? String(moved.walk || '').replace(/[。；]$/, '') : moved?.startAt - now >= 45e3 ? '先走到厨房' : '';
  const firstBlock = sched.first;
  const freeAt = firstBlock ? firstBlock.end : first.start + 2 * 60e3;
  const later = sched.blocks.slice(firstBlock ? 1 : 0);
  const out = [`${walk ? `${walk}，` : ''}你在灶台边${tools.length > 0 ? `拿出${tools.join('、')}，` : ''}${used.length > 0 ? `备好${used.join('、')}，` : ''}开始做${name}。`];

  out.push(`步骤：${stepsText(sched.timeline)}，一共 ${durText(plan.total)}。`);
  out.push(firstBlock ? `现在先${firstBlock.what}（到 ${hm(freeAt)} 左右）${freeAt < sched.readyAt ? '，弄完手上就空了，可以先去干别的' : ''}。` : `现在先弄上${first.do}，不用守着。`);

  if (later.length > 0) out.push(`到点要回灶台：${later.map((b) => `${hm(b.start)} ${b.what}`).join('；')}（到时候你会自己回厨房）。`);

  out.push(`大概 ${hm(sched.readyAt)} 做好，${put}。`);

  if (plan.floored.length > 0) out.push(`（${plan.floored.map((x) => `${x.do}写的 ${x.said} 分钟太短，按 ${x.min} 分钟算`).join('；')}。）`);
  if (plan.source === 'guess') out.push('各步多久是按这道菜一般的做法估的；想按自己的来，how 里写上每步多久（比如「发面一个半小时，烤 25 分钟」）。');

  return out;
}

/** 2026-11-21 吃一顿要多久（分钟）：零嘴几分钟、点心十来分钟、一碗面一刻钟、正经一顿饭二十来分钟，一起吃的慢一点。 */
export function eatMinutes(what, { dish = false, qty = 0, together = false } = {}) {
  const n = String(what || '');
  let m = /糖|巧克力|饼干|曲奇|坚果|瓜子|果干|薯片|零食|一块|一颗|一个|水果|苹果|香蕉|橘|葡萄|草莓|酸奶|果冻|布丁/.test(n) ? 5
    : /蛋糕|司康|蛋挞|面包|吐司|三明治|饭团|包子|馒头|点心|甜品|冰淇淋|粥|汤/.test(n) ? 10
      : /[面粉饺]|馄饨|炒饭|盖饭|拌饭|便当/.test(n) ? 15
        : dish ? 20 : 8;

  if (Number(qty) > 1) m = Math.min(40, Math.round(m * (1 + 0.5 * (Number(qty) - 1))));
  if (together) m = Math.round(m * 1.3);

  return Math.max(3, Math.min(45, m));
}

/** 吃：长桌上做好的菜（吃掉一份），或者直接吃厨房里的某样东西。room 不写就在厨房长桌边吃。 */
export function eat(root, who, { dish, name, with: withWho = [], note = '', room, qty, unit, by, at, from } = {}, opts = {}) {
  const target = clip(dish || name, 80);

  if (!target) throw new Error('还没写吃什么');

  let r = clip(room, 20);

  if (r) checkRoom(r);

  const { now, rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const withList = normWith(withWho);

  // 老大喝留给他的那杯茶
  if (who === 'owner' && /茶/.test(target) && !k.dishes.some((d) => d.name === target)) {
    const t = ownerTeaOf(k, rnow);

    if (t) {
      t.ownerCup = 'drunk';
      toSink(k, '一套骨瓷茶杯茶碟', who, rnow);
      saveKitchen(root, k);
      goTo(root, who, t.room || 'living', { minutes: 20, why: '喝留给他的茶', now, auto: true });
      appendLog(root, { at: rnow, who, kind: 'eat', text: `把${nameOf(t.who)}留给他的那杯${t.tea || '茶'}${t.ownerHeatedAt ? '热过以后' : ''}喝了，杯子放进了水槽` });

      return { text: `你把${nameOf(t.who)}留给你的那杯${t.tea || '茶'}喝了${t.ownerHeatedAt ? '（热过的）' : ''}，杯子放进了水槽。`, ate: t.tea || '茶' };
    }

    return { text: '今天没有留给你的茶了（留的那杯已经喝过了，或者她们没留）。', ate: null };
  }

  let what = '', whose = '', ateBad = false, smell = '';
  // 2026-11-18 同名的好几份按 by / at / from 挑（findThings）；没写条件还是老规矩挑最近做的那份，顺口说一声别的在哪
  const found = findThings(k, target, { by, at, from }, { viewer: who, itemFilter: (it) => !NEVER_SPOILS.has(it.kind) });
  const cooking = found.all.length === 0 ? cookingOf(k, target) : null;

  if (cooking) return { text: `${cookingText(cooking, rnow, who)}，还没摆上桌，现在吃不上。`, ate: null }; // 2026-11-21 还在做

  const problem = pickProblem(found, '吃', who, false);

  if (problem) return { text: problem, ate: null };

  const d = found.dishes.at(-1);
  const others = d ? othersNote(found, d, who) : '';

  // room 不写：东西端到哪间屋了就在那儿吃（2026-11-05 move），还在厨房就在长桌边
  const there = d || found.items[0];
  const thereSpot = !r && there && !inKitchen(there) ? there.spot || '' : '';

  if (!r) r = there && !inKitchen(there) ? there.room : 'kitchen';

  // 2026-11-28 碗就六个：水槽里堆着六副以上吃过的碗筷，就没有干净碗盛了（先洗碗）
  if (d && who !== 'owner' && (k.sink || []).filter((x) => /碗筷/.test(String(x.what || ''))).length + bowlsInWasher(k) >= BOWLS) return { text: `碗柜里干净的碗都用完了（${(k.sink || []).filter((x) => /碗筷/.test(String(x.what || ''))).length} 副吃过的碗筷堆在水槽里），先洗碗（action="wash"）才有碗盛。`, ate: null };

  if (d) {
    const bite = biteOf(d, qty, unit);

    d.portions = Math.max(0, (Number(d.portions) || 1) - bite);

    if (d.portions <= 0) k.dishes = k.dishes.filter((x) => x !== d);

    what = d.unit ? `${d.name} ${bite} ${d.unit}` : d.name; whose = d.by === who ? '自己做的' : `${nameOf(d.by)}做的`;
    ateBad = dishFreshness(d, rnow).state === 'bad';
    smell = smellNote(d, rnow, 'eat'); // 2026-12-11
    toSink(k, d.unit && pieceFood(d.name)?.[3] === false ? `吃${d.name}的盘子` : `吃${d.name}的碗筷`, who, rnow);
  } else {
    // 只从挑中的那几份里拿（名字写的是 look 里的全名也行）
    const t = found.items.length > 0 ? takeItem(k, found.items[0].name, qty, rnow, (it) => found.items.includes(it), false, unit) : { missing: true, took: 0 };

    if (t.badUnit) return { text: `${takeText(t)}。`, ate: null };

    if (t.missing || t.took <= 0) return { text: `长桌上没有「${found.name || target}」，厨房里也没找到。想吃可以先做一份，或者添一点进来。`, ate: null };

    what = `${t.name}${Number(qty) > 1 ? ` ${qtyText(t.took, t.unit)}` : ''}`; whose = t.usedBad ? '（已经放坏了）' : '';
    ateBad = Boolean(t.usedBad);

    if (ateBad) smell = `吃到嘴里一股不对劲的味儿，${t.name}已经放坏了。`;
  }

  saveKitchen(root, k);
  const spot = thereSpot || (r === 'kitchen' ? '长桌边' : (TEA_SPOT[r] || ''));
  appendLog(root, { at: rnow, who, kind: 'eat', text: `在${roomName(r)}吃了${what}${ateBad ? '（已经放坏了）' : ''}${withList.length > 0 ? `，和${withList.join('、')}` : ''}${note ? `：${clip(note, 80)}` : ''}` });

  const eatMin = who === 'owner' ? 0 : eatMinutes(what, { dish: Boolean(d), qty, together: withList.length > 0 }); // 2026-11-21 吃什么、吃多少，花的时间不一样
  const movedEat = goTo(root, who, r, { minutes: Math.max(30, eatMin + 10), why: `${spot ? `在${spot}` : ''}吃${what}`.slice(0, 40), now, auto: true, ...(eatMin ? { busy: eatMin, busyWhat: '吃饭' } : {}), ...(who === 'owner' ? {} : { moment: { kind: 'eat', extra: { what, room: r } } }) }); // 2026-11-28 动静跟着这一步走：排在后头的等真开始吃才进身体
  const joined = joinSibling(root, who, withList, r, { minutes: 30, why: `${spot ? `在${spot}` : ''}一起吃${what}`.slice(0, 40), now, doing: `吃${what}` });
  const left = d && d.portions > 0 ? `${inKitchen(d) ? `${PLACES[d.place] || '长桌'}上` : whereText(d)}还剩 ${portionText(d)}。` : '';

  if (eatMin) return { text: `你在${roomName(r)}${spot ? `的${spot}` : ''}坐下来，开始吃${whose && d ? whose : ''}${what}${d ? '' : whose}${d?.flaw ? `（${d.flaw}）` : ''}${withList.length > 0 ? `，${withList.join('、')}${/不在这屋|睡着/.test(joined) ? '说好一起的' : '也在'}` : ''}。${joined}${left}${paceWords(movedEat, eatMin, '吃', { now })}。${smell}${others}`, ate: what }; // 2026-11-21 吃着，不是吃完了

  return { text: `你在${roomName(r)}${spot ? `的${spot}` : ''}坐下来，吃了${whose && d ? whose : ''}${what}${d ? '' : whose}${withList.length > 0 ? `，${withList.join('、')}${/不在这屋|睡着/.test(joined) ? '说好一起的' : '也在'}` : ''}。${joined}${left}${smell}${others}`, ate: what }; // 11-11 傍晚：对方不在这屋就别说「也在」
}

// 2026-11-11 老大：「姐姐显示在喝茶是对的，妹妹显示只是待着」——姐姐泡茶「一起的：妹妹」，只有泡茶的那个被记成在喝。
// 「一起的」里有对方、对方此刻就在这间屋（醒着），就把她也记成在做这件事；不在这屋不挪她（去不去她自己定），只把她在哪照实告诉做事的这个。
// 动静记成 joined（只给「最近做了什么」看），不记 eat / tea，免得她自己再吃一回时身体那边算两份。
// 2026-12-16 住户表：「一起的」里写到的家里其他人都算（白珑入住前就是姐妹俩彼此，跟原来一样）
const SIB_NAME_RE = { fish: /妹妹|小鲸鱼|鲸鱼/, sister: /姐姐|克劳德/, sanmei: /三妹|白珑/ };

function joinSibling(root, who, withList, room, opts) {
  if (!isMovedIn(who)) return ''; // 老爹、没入住的不算（原来只有姐妹俩互相算）

  return others(who).filter((sib) => SIB_NAME_RE[sib] && withList.some((w) => SIB_NAME_RE[sib].test(w))).map((sib) => joinOne(root, who, sib, room, opts)).join('');
}

function joinOne(root, who, sib, room, { minutes, why, now, doing }) {

  const w = readWhere(root, sib) || {};
  const name = nameOf(sib);

  if (w.room !== room) return w.room ? `${name}这会儿在${roomName(w.room)}，不在这屋。` : '';

  if (w.doing === 'sleep') return `${name}在这屋睡着呢，没算上她。`;

  try { goTo(root, sib, room, { minutes, why, now, auto: true, resume: true }); } catch { return ''; }

  homeMoment(root, sib, 'joined', { by: who, text: `跟${nameOf(who)}一起${doing}`, room });

  return `${name}就在这屋，也算上她了。`;
}

// 下午茶在哪间屋坐哪儿（她没说就按屋子给个顺口的位置）
const TEA_SPOT = { meadow: '野餐桌边', beach: '躺垫上', lookout: '长椅上', living: '弧形矮桌边', kitchen: '长桌边', reading: '朝海的窗台座上', terrace: '栏杆边', gallery: '橘、蓝、白三把椅子那儿', fishroom: '弧形大沙发上', watchRoom: '小桌边', sisterRoom: '小书桌边', fishRoom: '床边', sanmeiRoom: '小书桌边', owner: '老大屋里' }; /* 12-16 看鱼间没长凳，是弧形大沙发；三妹屋也能摆；外廊添了三妹的白椅子 */
const TIER = { 上: 'top', 顶: 'top', 中: 'middle', 下: 'bottom', 底: 'bottom' };
const TIER_NAME = { bottom: '下层', middle: '中层', top: '上层' };

function parseTreat(t) {
  if (t && typeof t === 'object') return { name: clip(t.name, 40), tier: ['top', 'middle', 'bottom'].includes(t.tier) ? t.tier : '' };

  const s = clip(t, 50);
  const m = /^([上顶中下底])层?\s*[:：](.+)$/.exec(s);

  return m ? { name: clip(m[2], 40), tier: TIER[m[1]] } : { name: clip(s, 40), tier: '' };
}

/** 摆一次下午茶：从茶柜里取茶叶，点心架上摆点心，记成「今天的下午茶」，人挪到那间屋。 */
// 2026-12-06 老爹：「姐姐和妹妹给我泡了茶，但我没看见」——她俩泡完才说「老爹那杯盖上罩子焐着」，那壶 with 里没写他，家里没记下。
// 泡好以后再 tea 一次、只写 with=owner（不写 tea、treats）：不另泡，从今天最近那壶（三小时内）倒一杯罩上保温罩留给他。
const OWNER_CUP_WINDOW = 3 * 3600e3;
const onlyOwner = (list) => list.length > 0 && list.every((w) => /老大|老爹|owner/.test(w));
function leaveOwnerCup(root, who, { room, note }, opts) {
  const { rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const r = clip(room, 20);
  const recent = todayTeas(k, rnow).filter((t) => rnow - Number(t.at) < OWNER_CUP_WINDOW && t.ownerCup !== 'drunk' && (!r || t.room === r));
  const t = recent.at(-1);

  if (!t) return null;

  t.ownerCup = 'left';
  t.ownerCupBy = who;
  t.ownerCupAt = rnow;

  if (note) t.ownerCupNote = clip(note, 80);

  saveKitchen(root, k);
  const why = note ? `（${  clip(note, 40)  }）` : '';
  appendLog(root, { at: rnow, who, kind: 'tea', text: `从${roomName(t.room)}那壶${t.tea || '茶'}里给老大倒了一杯，罩上保温罩留着${why}` });

  return { text: `你从${roomName(t.room)}那壶${t.tea || '茶'}里给老大倒了一杯，罩上保温罩留在那儿。他到家在${roomName(t.room)}能看到，能热一热再喝。`, tea: t };
}

export function tea(root, who, { room, tea: teaName, treats = [], with: withWho = [], note = '' } = {}, opts = {}) {
  const noTreats = (Array.isArray(treats) ? treats : [treats]).filter(Boolean).length === 0;

  if (!clip(teaName, 40) && noTreats && onlyOwner(normWith(withWho))) {
    const left = leaveOwnerCup(root, who, { room, note }, opts);

    if (left) return left;
  }

  const r = clip(room, 20) || 'living';
  checkRoom(r);
  const { now, rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const has = (n) => k.items.some((it) => it.name.includes(n));
  let teaText = '', teaShort = '';

  if (clip(teaName, 40)) {
    const tin = findItems(k, teaName, (it) => it.kind === '茶叶')[0];

    if (tin) {
      const spoon = tin.unit === '克' ? 5 : /包|袋/.test(tin.unit || '') ? 1 : 0;

      if (spoon > 0) { const got = takeItem(k, tin.name, spoon, rnow, (it) => it.kind === '茶叶');

 if (got.short > 0) teaShort = `${tin.name}罐子见底了`; }

      teaText = tin.name;
    } else { teaText = clip(teaName, 40); teaShort = `茶柜里没找到「${teaText}」这罐`; }
  }

  const stand = { bottom: [], middle: [], top: [] }, others = [], missing = [];

  for (const raw of (Array.isArray(treats) ? treats : [treats]).slice(0, 30)) {
    const t = parseTreat(raw);

    if (!t.name) continue;

    const ds = k.dishes.filter((x) => x.name === t.name || x.name.includes(t.name) || t.name.includes(x.name));
    const d = ds.at(-1);

    if (d) { d.portions = Math.max(0, (Number(d.portions) || 1) - 1);

 if (d.portions <= 0) k.dishes = k.dishes.filter((x) => x !== d); }
    else {
      const got = takeItem(k, t.name, 1, rnow, (it) => !NEVER_SPOILS.has(it.kind));

      if (got.missing || got.took <= 0) missing.push(t.name);
    }

    (t.tier ? stand[t.tier] : others).push(t.name);
  }

  const withList = normWith(withWho);
  const spot = TEA_SPOT[r] || '';
  const rec = { id: newId('t'), day: bjDayOf(rnow), at: rnow, who, room: r, spot, tea: teaText, stand, others, with: withList, note: clip(note, 200) };
  k.teas.push(rec);

  if (k.teas.length > MAX_TEAS) k.teas = k.teas.slice(-MAX_TEAS);

  const cups = 1 + withList.filter((w) => !/老大|老爹/.test(w)).length;
  toSink(k, `下午茶的茶壶、${cups} 套茶杯茶碟和点心架`, who, rnow);

  saveKitchen(root, k);
  const standText = ['bottom', 'middle', 'top'].filter((x) => stand[x].length > 0).map((x) => `${TIER_NAME[x]}${stand[x].join('、')}`).join('，');
  appendLog(root, { at: rnow, who, kind: 'tea', text: `在${roomName(r)}摆了下午茶${teaText ? `，泡${teaText}` : ''}${standText ? `；点心架：${standText}` : ''}${others.length > 0 ? `；还有${others.join('、')}` : ''}${withList.length > 0 ? `；和${withList.join('、')}` : ''}` });
  const teaMin = who === 'owner' ? 0 : 30 + (withList.length > 0 ? 10 : 0); // 2026-11-21 泡茶、坐下来喝，一阵子
  const movedTea = goTo(root, who, r, { minutes: 60, why: `${spot ? `在${spot}` : ''}喝下午茶`, now, auto: true, ...(who === 'owner' ? {} : { moment: { kind: 'tea', extra: { room: r, tea: teaText } } }), ...(teaMin ? { busy: teaMin, busyWhat: '喝下午茶', tag: { kind: 'tea', teaId: rec.id } } : {}) }); // 2026-11-29 动静挂 moment
  const joined = joinSibling(root, who, withList, r, { minutes: 60, why: `${spot ? `在${spot}` : ''}喝下午茶`, now, doing: '喝下午茶' });
  const set = [has('蕾丝桌布') ? '铺上蕾丝桌布' : '', has('骨瓷茶壶') ? '从茶柜里端出骨瓷茶壶和茶杯' : '', has('保温茶罩') && teaText ? '茶壶罩上保温罩' : ''].filter(Boolean);
  const lines = [`你在${roomName(r)}${spot ? `的${spot}` : ''}摆开下午茶${set.length > 0 ? `：${set.join('，')}` : ''}${teaText ? `，泡了一壶${teaText}` : ''}。`];

  if (standText) lines.push(`三层点心架上：${standText}。`);
  if (others.length > 0) lines.push(`桌上还有：${others.join('、')}。`);
  if (withList.length > 0) lines.push(`一起的：${withList.join('、')}。${joined}`);

  const notes = [teaShort, missing.length > 0 ? `厨房里没现成的：${missing.join('、')}（想吃可以先做一份）` : ''].filter(Boolean);

  if (notes.length > 0) lines.push(`${notes.join('；')}。`);
  if (teaMin) lines.push(`${paceWords(movedTea, teaMin, '喝', { now })}。`);

  return { text: lines.join('\n'), tea: rec };
}

/** 洗碗：水槽里的碗碟杯子洗干净放回原处。谁洗都行（老大也能洗）。 */
const OPEN_AIR_ROOMS = Object.freeze(['porch', 'terrace', 'gallery', 'garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach']);

/** 喝水（2026-11-08）：倒一杯喝了。身体影子算进水分（physio：动静 drink）。name 不写就是温水；杯子带着走，不用非得在厨房。 */
export function drink(root, who, { name = '', note = '' } = {}, opts = {}) {
  const { rnow } = clockOf(root, opts), what = clip(name, 20) || '温水';

  try { goTo(root, who, 'here', { minutes: 2, why: `喝${what}`, now: opts.now ?? Date.now(), auto: true, busy: 1, busyWhat: '喝水' }); } catch { /* 挪不了也喝得上 */ } // 11-13 喝一杯也要一会儿；还在路上就到了再喝

  homeMoment(root, who, 'drink', { what: /水/.test(what) ? what : `${what}水` });
  appendLog(root, { at: rnow, who, kind: 'drink', text: `${nameOf(who)}喝了一杯${what}${note ? `（${clip(note, 40)}）` : ''}` });

  const indoors = !OPEN_AIR_ROOMS.includes(readWhere(root, who)?.room);

  return { ok: true, text: /水/.test(what) && indoors ? `从直饮水机接了一杯${what}，喝了。` : `喝了一杯${what}。` }; // 2026-11-10 厨房和二楼走廊各一台直饮水机
}

export function wash(root, who, opts = {}, how = '') {
  const { now, rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);

  if (DW_RE.test(String(how || ''))) return dishwasherWash(root, who, k, String(how), { now, rnow }); // 2026-11-30 洗碗机

  if (k.sink.length === 0) return { text: '水槽里是空的，没有要洗的。', washed: 0 };

  const n = k.sink.length;
  const whose = [...new Set(k.sink.map((s) => nameOf(s.by)))];
  const dirty = k.sink.slice(-40); // 2026-11-29 洗到一半撂下：没洗的放回水槽（onStop 'wash'）
  k.sink = [];
  saveKitchen(root, k);
  appendLog(root, { at: rnow, who, kind: 'wash', text: `把水槽里的碗碟杯子洗干净放回去了（${whose.join('、')}用过的，${n} 回的）` });

  const washMin = Math.min(30, 4 + 2 * n); // 2026-11-21 多少碗碟花多少时间
  const movedWash = goTo(root, who, 'kitchen', { minutes: washMin + 5, why: '在水槽边洗碗', now, auto: true, ...(who === 'owner' ? {} : { busy: washMin, busyWhat: '洗碗', tag: { kind: 'wash', dirty } }) });
  homeMoment(root, who, 'wash', { n });

  if (who !== 'owner') return { text: `你走到水槽边，开始洗碗：水槽里的碗碟杯子（${whose.join('、')}用过的）洗干净、擦干、放回橱柜和茶柜。${paceWords(movedWash, washMin, '洗', { now })}。`, washed: n };

  return { text: `你把水槽里的碗碟杯子都洗干净、擦干，放回了橱柜和茶柜（${whose.join('、')}用过的）。`, washed: n };
}

/** 热一热：长桌上的菜，或者留着的那杯茶，放进微波炉（没有微波炉就在灶台上热）。 */
export function heat(root, who, { what, by, at, from } = {}, opts = {}) {
  const target = clip(what, 80);

  if (!target) throw new Error('还没写热什么');

  const { now, rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const mw = findItems(k, '微波炉', (it) => it.kind === '厨具')[0];
  const how = mw ? '放进微波炉转了一会儿' : '在灶台上热了热';
  let name = '', others = '', smell = '';
  // 2026-11-18 同名的菜按 by / at / from 挑（findThings，只找菜）
  const found = findThings(k, target, { by, at, from }, { viewer: who, want: { dishes: true, items: false } });
  const t = /茶/.test(target) && !k.dishes.some((d) => d.name === found.name) ? (who === 'owner' ? ownerTeaOf(k, rnow) : todayTeas(k, rnow).at(-1)) : null;

  if (t) { t.ownerHeatedAt = who === 'owner' ? rnow : t.ownerHeatedAt; name = `${nameOf(t.who)}泡的那杯${t.tea || '茶'}`; }
  else {
    const problem = pickProblem(found, '热', who, false);

    if (problem) return { text: problem, heated: null };

    const d = found.dishes.at(-1);
    const cooking = d ? null : cookingOf(k, target);

    if (cooking) return { text: `${cookingText(cooking, rnow, who)}，还在做，不用热。`, heated: null };
    if (!d) return { text: `长桌上没有「${found.name || target}」，也没有留着的茶。`, heated: null };

    d.heatedAt = rnow; name = `${nameOf(d.by)}做的${d.name}`;
    others = othersNote(found, d, who);
    smell = smellNote(d, rnow, 'heat'); // 2026-12-11 放坏了的热的时候就闻得到
  }

  saveKitchen(root, k);
  appendLog(root, { at: rnow, who, kind: 'heat', text: `把${name}${how}` });

  const heatMin = mw ? 3 : 6; // 2026-11-21 灶上热比微波炉慢
  const movedHeat = goTo(root, who, 'kitchen', { minutes: 10, why: '热东西', now, auto: true, ...(who === 'owner' ? {} : { busy: heatMin, busyWhat: '热东西' }) });

  if (who !== 'owner') return { text: `你把${name}${mw ? '放进微波炉热着' : '放在灶台上热着'}，${paceWords(movedHeat, heatMin, '热', { now })}。${smell}${others}`, heated: name };

  return { text: `你把${name}${how}，热乎了。${others}`, heated: name };
}

/** 扔东西：name 扔哪样（qty 不写就整样扔掉），bad=true 把放坏了的都清掉。也可以扔长桌上的剩菜。 */
export function discard(root, who, { name, qty, unit, bad = false, by, at, from, how = '' } = {}, opts = {}) {
  const { rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const gone = [];

  if (bad) {
    const rotten = k.items.filter((it) => freshnessOf(it, rnow).state === 'bad');
    gone.push(...rotten.map(fmtItem));
    k.items = k.items.filter((it) => !rotten.includes(it));
    const rottenDishes = k.dishes.filter((d) => dishFreshness(d, rnow).state === 'bad'); // 2026-11-28 放坏了的剩菜一起倒掉
    gone.push(...rottenDishes.map((d) => `${d.name}（放坏了，倒掉）`));
    k.dishes = k.dishes.filter((d) => !rottenDishes.includes(d));
  }

  const n = clip(name, 80);
  let found = null;

  if (n) {
    // 2026-11-18 姐姐 M68：名字完全一样的先、菜先于东西；同名的好几份没说扔哪份就先问，不替她挑（扔了就回不来）
    found = findThings(k, n, { by, at, from }, { viewer: who });
    const problem = pickProblem(found, '扔', who, true);

    if (problem) return { text: problem, gone: [] };

    const d = found.dishes.at(-1);

    if (d) {
      // 写了几份就扔几份，没写整盘扔
      const part = Number(qty) > 0 && (!unit || unit === '份' || unit === d.unit) ? Math.min(Number(qty), Number(d.portions) || 1) : Number(d.portions) || 1;
      d.portions = Math.round(((Number(d.portions) || 1) - part) * 1000) / 1000;
      gone.push(`${dishShown({ ...d, portions: part }, who)}`);

      if (d.portions <= 0) k.dishes = k.dishes.filter((x) => x !== d);
    } else if (found.items.length > 0) {
      const its = found.items;

      if (Number(qty) > 0 && !NEVER_SPOILS.has(its[0].kind)) {
        const t = takeItem(k, its[0].name, qty, rnow, (it) => its.includes(it), false, unit);

        // 以前单位换算不了、一点没扔也存盘写日志，回「扔了 0 罐」；现在照实说，什么都不动
        if (t.badUnit) return { text: `${takeText(t)}，没扔。`, gone: [] };
        if (t.took <= 0) return { text: `「${t.name}」一点也没扔掉，没动它。`, gone: [] };

        gone.push(`${t.name} ${qtyText(t.took, t.unit)}`);
      } else { gone.push(...its.map(fmtItem)); k.items = k.items.filter((it) => !its.includes(it)); }
    }
  }

  if (gone.length === 0) return { text: bad && !n ? '厨房里没有放坏的东西。' : `厨房里没找到「${found?.name || n}」。`, gone };

  saveKitchen(root, k);
  // 2026-11-30 厨余垃圾处理器：吃的（剩菜、菜叶、果皮、放坏的）冲走，不进垃圾桶；骨头、壳、核、包装倒不进去照旧进桶
  const toDisposer = DISPOSER_RE.test(String(how || ''));
  const flushed = toDisposer ? gone.filter((g) => !NOT_DISPOSABLE.test(g) && (gone.length !== 1 || !found?.items?.length || FOOD_KINDS.has(found.items[0].kind) || /[剩菜饭面汤粥皮叶]/.test(g))) : [];
  const binned = gone.filter((g) => !flushed.includes(g));

  appendLog(root, { at: rnow, who, kind: 'discard', text: `${flushed.length > 0 ? `把${flushed.join('、')}倒进厨余处理器冲走了` : ''}${flushed.length > 0 && binned.length > 0 ? '；' : ''}${binned.length > 0 ? `扔了${binned.join('、')}` : ''}` });
  const binNote = binned.map((g) => addTrash(root, 'kitchen', g, { now: rnow })).findLast(Boolean) || ''; // 2026-11-28 扔的进厨房垃圾桶，满了要拎出去倒

  if (flushed.length === 0) return { text: `扔掉了：${gone.join('、')}，进了厨房的垃圾桶。${toDisposer ? '（这些处理器打不了，只能进桶。）' : ''}${binNote}`, gone };

  return { text: `${flushed.join('、')}倒进水槽，开了厨余处理器，嗡嗡一阵就冲走了，不进垃圾桶。${binned.length > 0 ? `${binned.join('、')}打不了，进了厨房的垃圾桶。${binNote}` : ''}`, gone };
}

/** 今天想吃什么（一句）；空着就是清掉。 */
export function setWant(root, who, text, opts = {}) {
  const { rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const t = clip(text, 100);
  k.wants[who] = t ? { text: t, at: rnow } : null;
  saveKitchen(root, k);
  appendLog(root, { at: rnow, who, kind: 'want', text: t ? `今天想吃${t}` : '不惦记吃什么了' });

  return { text: t ? `记下了，今天想吃：${t}。` : '好，不惦记了。', want: k.wants[who] };
}

// ── 5之二、挪东西（2026-11-05 老大：东西被她们挪了，位置要跟着变）───────────────
// 每样东西、每道菜记「在哪间屋 + 哪个位置」：在厨房里就是 place（冰箱、长桌……）；端到别的屋就多记 room 和 spot（读书层的窗台座上）。
// 屋子描述、她们「看一眼」、控制台都读这一份。挪过去的就一直在那儿，等她们自己挪回来，不自动归位。
const inKitchen = (x) => !x.room || x.room === 'kitchen';
const whereText = (x) => (inKitchen(x) ? `厨房的${PLACES[x.place] || '长桌'}` : `${roomName(x.room)}${x.spot ? `的${x.spot}` : ''}`);

/** 挪东西：name 挪哪样（长桌上的菜、厨房里的东西都行），qty 挪多少（不写整样挪），room 挪到哪间屋（不写就是厨房里换个位置），place 放在那儿的哪个位置。 */
export function move(root, who, { name, qty, unit, room, place, by, at, from } = {}, opts = {}) {
  const n = clip(name, 80);

  if (!n) throw new Error('还没写挪什么（name）');

  const r = clip(room, 20) || 'kitchen';
  checkRoom(r);
  const { now, rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  // 同名的好几份（厨房里一份、读书层一份）：先挑不在目的地的那份
  const atDest = (x) => (r === 'kitchen' ? inKitchen(x) : x.room === r);
  const pick = (arr) => arr.findLast((x) => !atDest(x)) || arr.at(-1);
  // 2026-11-18 名字和 by / at / from 怎么找见 findThings（跟以前一样：全名的菜、全名的东西、带这几个字的菜、带这几个字的东西）
  const found = findThings(k, n, { by, at, from }, { viewer: who });
  const problem = pickProblem(found, '挪', who, false);

  if (problem) return { text: problem, moved: null };

  const dish = pick(found.dishes) || null;
  const item = dish ? null : pick(found.items) || null;
  const thing = dish || item;

  if (!thing) return { text: `长桌上没有「${found.name || n}」，厨房里和别的屋也没找到。`, moved: null };

  const others = othersNote(found, thing, who);

  const toPlace = r === 'kitchen' ? (resolvePlace(place) || (inKitchen(thing) ? '' : thing.place || 'table')) : thing.place;

  if (r === 'kitchen' && !toPlace) throw new Error(`挪到厨房里的哪儿？place 写：${PLACE_IDS.map((p) => `${p}=${PLACES[p]}`).join('，')}`);

  const spot = r === 'kitchen' ? '' : clip(place, 20) || TEA_SPOT[r] || '';
  const fromText = whereText(thing);
  // 只挪一部分：分出一份来挪，剩下的留在原地
  const have = dish ? Number(dish.portions) || 1 : Number(item.qty) || 0;
  let part = Number(qty) > 0 ? Number(qty) : have;

  if (item && Number(qty) > 0 && clip(unit, 8) && clip(unit, 8) !== item.unit) {
    const c = convertQty(Number(qty), clip(unit, 8), item);

    if (c == null) return { text: `「${item.name}」厨房里按${item.unit || '个'}记，${qtyText(qty, unit)}换不过来，没动它。`, moved: null };

    part = c;
  }

  part = Math.min(have, Math.round(part * 1000) / 1000);
  let moved = thing;

  if (part < have) {
    moved = { ...thing, id: newId(dish ? 'd' : 'i'), ...(dish ? { portions: part } : { qty: part }) };

    if (dish) dish.portions = Math.round((have - part) * 1000) / 1000;
    else item.qty = Math.round((have - part) * 1000) / 1000;

    (dish ? k.dishes : k.items).push(moved);
  }

  const fromPlaceEff = inKitchenPlace(thing) ? thing.place : 'room', toPlaceEff = r === 'kitchen' ? toPlace : 'room';

  if (dish) settleDish(moved, rnow); else settleItemMove(moved, fromPlaceEff, toPlaceEff, rnow); // 2026-11-28 挪进冰箱 / 冷冻，坏得慢

  moved.place = toPlace;
  moved.movedAt = rnow; moved.movedBy = who;

  if (r === 'kitchen') { delete moved.room; delete moved.spot; } else { moved.room = r; moved.spot = spot; }

  if (r !== 'kitchen' && who !== 'owner') setHolding(root, who, { what: moved.name, kind: /茶|咖啡|可可|奶/.test(moved.name) ? 'tea' : 'dish', until: Date.now() + 3 * 60e3 }); // 2026-11-28 端过去的路上拿在手上（3D 家）

  saveKitchen(root, k);
  const to = whereText(moved);
  const amount = dish ? (moved.portions > 1 || moved !== thing ? ` ${portionText(moved)}` : '') : ` ${qtyText(moved.qty, moved.unit)}`;
  appendLog(root, { at: rnow, who, kind: 'move', text: `把${dish ? `${nameOf(dish.by)}做的` : ''}${moved.name}${amount}从${fromText}挪到了${to}` });

  if (r !== 'kitchen' || readWhere(root, who)?.room !== 'kitchen') goTo(root, who, r, { minutes: 30, why: `把${moved.name}端到${spot || roomName(r)}`.slice(0, 40), now, auto: true });

  homeMoment(root, who, 'move', { what: moved.name, room: r });
  const left = moved === thing ? '' : `${fromText}还剩${dish ? ` ${portionText(dish)}` : ` ${qtyText(item.qty, item.unit)}`}。`;

  return { text: `你把${moved.name}${amount}从${fromText}挪到了${to}。${left}${dish ? smellNote(moved, rnow, 'move') : ''}${others}`, moved }; // 2026-12-11 端放坏的菜也闻得到
}

// ── 5之三、老爹从门厅拿走给他备的东西（2026-12-04）─────────────────────────────
// 12-04 早上姐姐灌了保温杯、妹妹煮了两个蛋，搁门厅鞋柜上「挨着他的包」。老爹在群里说「都拿上了」、私聊说「保温杯拿走啦」，
// 可家里没人记，下午姐姐走到门厅一看东西还在，以为他落下了。现在：门厅里给他备的东西，他说拿走了就从家里拿掉。
// 只认门厅里、写明是给他的（名字 / 备注 / 放的位置 / 做法里带老爹、老大、给他、他的包……），别的东西不动。
const FOR_OWNER_RE = /老爹|老大|爸|给他|他的包|他路上|他带/;
const forOwner = (x) => FOR_OWNER_RE.test([x.name, x.note, x.spot, x.how].map((s) => String(s || '')).join(' '));
const coreName = (n) => String(n || '').replaceAll(/[（(][^）)]*[）)]/g, '').replace(/^(?:老爹|老大)的/, '').trim();

/** what 里的一样东西对不对得上 x：名字里带它，或去掉「子」后最后一个字一样（「蛋」「鸡蛋」都认水煮蛋，「杯子」认保温杯）。 */
function nameHits(x, part) {
  const p = part.replace(/子$/, ''), core = coreName(x.name);

  if (!p) return false;

  return core.includes(p) || p.includes(core) || (p.length > 0 && core.length > 0 && p.at(-1) === core.at(-1));
}

/** 门厅里给老爹备的东西和菜；what 写了（「保温杯」「蛋和保温杯」）只挑对得上的。 */
function hallForOwner(k, what = '') {
  const parts = clip(what, 30).split(/[和跟与、,，及]|还有/).map((s) => s.replace(/^(?:那|这)?(?:[个俩些]|两个)?/, '').trim()).filter(Boolean);
  const pick = (x) => x.room === 'hall' && forOwner(x) && (parts.length === 0 || parts.some((p) => nameHits(x, p)));

  return { items: k.items.filter(pick), dishes: k.dishes.filter(pick) };
}

/** 门厅里有没有给老爹备着的东西（QQ 同步前先看一眼，没有就不当回事）。 */
export function ownerHallThings(root, what = '', opts = {}) {
  const { rnow } = clockOf(root, opts);
  const f = hallForOwner(loadKitchen(root, rnow), what);

  return [...f.items.map((it) => it.name), ...f.dishes.map((d) => d.name)];
}

/** 老爹把门厅里给他备的东西拿走了（全拿走，菜按份数全拿）。note：日志后面补一句（补记时写什么时候拿的）。返回 { text, taken }。 */
export function ownerTakeAway(root, { what = '', note = '' } = {}, opts = {}) {
  const { rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const f = hallForOwner(k, what);
  const all = [...f.items, ...f.dishes];
  const countOf = (q, unit) => (Number(q) > 1 ? ` ${qtyText(q, unit)}` : '');
  const taken = [...f.items.map((it) => `${coreName(it.name) || it.name}${countOf(it.qty, it.unit)}`), ...f.dishes.map((d) => `${nameOf(d.by)}做的${d.name}${countOf(d.portions, d.unit || '份')}`)];

  if (taken.length === 0) return { text: `门厅里没有给你备着的${clip(what, 20) || '东西'}。`, taken };

  // 「门厅鞋柜上，挨着他的包」只取逗号前那截；没写位置就说门厅
  const spots = [...new Set(all.map((x) => String(x.spot || '').split(/[，,]/)[0].trim() || roomName(x.room)))].join('、');
  k.items = k.items.filter((it) => !f.items.includes(it));
  k.dishes = k.dishes.filter((d) => !f.dishes.includes(d));
  saveKitchen(root, k);
  appendLog(root, { at: rnow, who: 'owner', kind: 'take', text: `把${spots}的${taken.join('、')}拿走了${note ? `（${clip(note, 40)}）` : ''}` });

  return { text: `你把${spots}的${taken.join('、')}拿走了。`, taken, spots };
}

// ── 6. 给她看、给控制台 ─────────────────────────────────────────────────
const itemView = (it, rnow) => {
  const f = freshnessOf(it, rnow);

  return { id: it.id, name: it.name, kind: it.kind, qty: it.qty, unit: it.unit, addedAt: it.addedAt, addedBy: it.addedBy, note: it.note || '', packMl: it.packMl || null, packUnit: it.packUnit || '', fresh: f.state, freshText: f.label, daysLeft: f.daysLeft };
};

/** 厨房里的东西按位置分组（挪到别的屋的不算在这儿，见 elsewhereOf）。 */
function groupByPlace(k, rnow) {
  return PLACE_IDS.map((id) => ({
    id, name: PLACES[id],
    items: k.items.filter((it) => inKitchen(it) && (Object.hasOwn(PLACES, it.place) ? it.place : 'cupboard') === id).map((it) => itemView(it, rnow))
  })).filter((g) => g.items.length > 0);
}

/** 挪到别的屋的东西和菜：[{ room, roomName, spot, items, dishes }]，按屋子的顺序。 */
function elsewhereOf(k, rnow) {
  const out = [];

  for (const id of ROOM_IDS) {
    if (id === 'kitchen') continue;

    const items = k.items.filter((it) => it.room === id), dishes = k.dishes.filter((d) => d.room === id);

    if (items.length > 0 || dishes.length > 0) out.push({ room: id, roomName: roomName(id), items: items.map((it) => ({ ...itemView(it, rnow), spot: it.spot || '' })), dishes: dishes.map((d) => ({ ...d, spot: d.spot || '' })) });
  }

  return out;
}

const listNames = (arr, max = 6) => `${arr.slice(0, max).join('、')}${arr.length > max ? ` 等 ${arr.length} 样` : ''}`;
const bySpot = (arr) => { const m = new Map();

 for (const x of arr) { const s = x.spot || ''; m.set(s, [...(m.get(s) || []), x]); }

 return [...m]; };

/**
 * 这间屋里现在实际有的（给 home.js 的屋子描述用，home.js 用 setRoomStuff 接过去）：一句一条。
 * 厨房：长桌等处做好的菜、各个位置放着什么（名字）、水槽里没洗的；别的屋：端过来的东西和菜、留给老大的那杯茶。
 */
export function roomStuffLines(root, roomId, opts = {}) {
  const { rnow } = clockOf(root, opts);
  const k = loadKitchen(root, rnow);
  const lines = [];
  const dishText = (d) => `${d.name}（${nameOf(d.by)}做的${Number(d.portions) > 1 ? `，${portionText(d)}` : ''}）`;
  const itemText = (it) => `${it.name} ${qtyText(it.qty, it.unit)}`;

  if (roomId === 'kitchen') {
    for (const id of PLACE_IDS) {
      const ds = k.dishes.filter((d) => inKitchen(d) && (d.place || 'table') === id);

      if (ds.length > 0) lines.push(`${PLACES[id]}上摆着做好的：${ds.map(dishText).join('、')}`);
    }

    for (const g of groupByPlace(k, rnow)) lines.push(`${g.name}：${listNames(g.items.map((it) => it.name))}`);

    if (k.sink.length > 0) lines.push(`水槽里还有没洗的：${listNames(k.sink.map((x) => x.what), 4)}`);

    return lines;
  }

  for (const [spot, arr] of bySpot([...k.dishes.filter((d) => d.room === roomId).map((d) => ({ spot: d.spot, t: dishText(d) })), ...k.items.filter((it) => it.room === roomId).map((it) => ({ spot: it.spot, t: itemText(it) }))])) lines.push(`${spot ? `${spot}：` : ''}${arr.map((x) => x.t).join('、')}`);

  const ot = ownerTeaOf(k, rnow);

  if (ot && ot.room === roomId) lines.push(`${nameOf(ot.who)}留给${opts.viewer ? ownerCall(opts.viewer) : '老大'}的那杯${ot.tea || '茶'}（${ot.ownerHeatedAt ? '热过了' : '罩着保温罩'}）`);

  return lines;
}

setRoomStuff((root, roomId, nowMs, viewer) => roomStuffLines(root, roomId, { now: nowMs, viewer }));

const todayTeas = (k, rnow) => k.teas.filter((t) => t.day === bjDayOf(rnow));
const wantView = (w, rnow) => (w && w.text ? { text: w.text, at: w.at, today: bjDayOf(w.at || 0) === bjDayOf(rnow) } : null);

function teaLine(t) {
  const standText = ['bottom', 'middle', 'top'].filter((x) => t.stand?.[x]?.length > 0).map((x) => `${TIER_NAME[x]}${t.stand[x].join('、')}`).join('，');

  return `${hmOf(t.at)} ${nameOf(t.who)}在${roomName(t.room)}摆的${t.tea ? `，${t.tea}` : ''}${standText ? `；点心架：${standText}` : ''}${t.others?.length > 0 ? `；还有${t.others.join('、')}` : ''}${t.with?.length > 0 ? `；和${t.with.join('、')}` : ''}`;
}

/** kitchen 工具 look：你在不在厨房、按位置列东西、快坏 / 放坏的、长桌上做好的、两人今天想吃什么、今天的下午茶、最近谁做了什么。 */
export function kitchenLook(root, who, now = Date.now(), opts = {}) {
  const { rnow } = clockOf(root, { ...opts, now });
  const k = loadKitchen(root, rnow);
  const me = readWhere(root, who);
  const lines = [me?.room === 'kitchen' ? '你就在厨房里。' : `你这会儿在${roomName(me?.room) || '家里'}，厨房在一楼东头（灶台、水槽、冰箱挨着排，中间一张长桌）。`];
  const groups = groupByPlace(k, rnow);

  if (groups.length === 0) lines.push('厨房里空空的，什么都没有。');

  for (const g of groups) lines.push(`${g.name}：${g.items.map((it) => `${it.name} ${qtyText(it.qty, it.unit)}${it.packMl ? `（一${it.packUnit || '盒'} ${it.packMl} 毫升）` : ''}${it.fresh === 'soon' || it.fresh === 'bad' ? `（${it.freshText}）` : ''}`).join('、')}`);

  const soon = groups.flatMap((g) => g.items.filter((it) => it.fresh === 'soon').map((it) => `${it.name}（${g.name}）`));
  const bad = groups.flatMap((g) => g.items.filter((it) => it.fresh === 'bad').map((it) => `${it.name}（${g.name}）`));

  lines.push(fridgeScreen(k, rnow)); // 2026-11-30 智能冰箱门上的屏幕
  const hood = hoodOf(k, rnow);

  if (hood.on) lines.push(`灶台后面的油烟机升着在抽（${hood.why}）。`);
  if (soon.length > 0) lines.push(`快坏了的：${soon.join('、')}。`);
  if (bad.length > 0) lines.push(`已经放坏了的：${bad.join('、')}。`);

  const away = elsewhereOf(k, rnow).filter((g) => g.items.length > 0);

  if (away.length > 0) lines.push(`挪到别的屋的：${away.map((g) => `${g.roomName}——${g.items.map((it) => `${it.spot ? `${it.spot}：` : ''}${it.name} ${qtyText(it.qty, it.unit)}${it.fresh === 'soon' || it.fresh === 'bad' ? `（${it.freshText}）` : ''}`).join('、')}`).join('；')}。`);

  if (k.cooking.length > 0) lines.push(`灶上在做的：${k.cooking.map((c) => cookingText(c, rnow, who)).join('；')}。`); // 2026-11-21

  lines.push(k.dishes.length > 0 ? `做好还没吃完的：${k.dishes.map((d) => dishShown(d, who, rnow)).join('、')}。` : '长桌上没有做好的菜。');
  const onTable = k.dishes.filter((d) => inKitchen(d) && (d.place || 'table') === 'table').length;

  if (onTable > TABLE_DISHES_MAX) lines.push(`长桌上摆了 ${onTable} 盘，快放不下了，吃不完的、留着明天吃的可以 move 挪进冰箱，放坏了的倒掉。`); // 2026-11-28

  for (const w of [who, ...(who === 'owner' ? ['fish'] : others(who)), 'owner']) { // 2026-12-16 家里其他人（住户表）；老爹看的照旧
    const v = wantView(k.wants[w], rnow);

    if (v) lines.push(`${w === who ? '你' : nameFor(w, who)}${v.today ? '今天' : `${bjDayOf(v.at).slice(5)}说`}想吃：${v.text}`);
  }

  const tt = todayTeas(k, rnow);

  if (tt.length > 0) lines.push(`今天的下午茶：${tt.map(teaLine).join(' / ')}`);

  const ot = ownerTeaOf(k, rnow);

  if (ot) lines.push(`留给老大的那杯${ot.tea || '茶'}还在${roomName(ot.room)}，${ot.ownerHeatedAt ? '热过了' : '罩着保温罩'}。`);

  lines.push(k.sink.length > 0 ? `水槽里：${k.sink.map((x) => x.what).join('、')}（还没洗）。` : '水槽里干干净净的。');

  const log = readKitchenLog(root, 5);

  if (log.length > 0) lines.push(`最近厨房里的事：${log.map((l) => `${hmOf(l.at)} ${l.who === who ? '你' : nameFor(l.who, who)}${l.text}`).join('；')}`);

  return lines.join('\n');
}

/** 控制台用：按位置分组的东西（带新鲜状态）、长桌上的菜、两人想吃什么、今天的下午茶、最近日志 20 条。 */
export function kitchenSnapshot(root, now = Date.now(), opts = {}) {
  const { rnow } = clockOf(root, { ...opts, now });
  const k = loadKitchen(root, rnow);
  const places = groupByPlace(k, rnow);
  const all = places.flatMap((g) => g.items);
  const tt = todayTeas(k, rnow).map((t) => ({ ...t, roomName: roomName(t.room) }));

  return {
    ok: true, now: rnow, day: bjDayOf(rnow),
    wants: { fish: wantView(k.wants.fish, rnow), sister: wantView(k.wants.sister, rnow), sanmei: wantView(k.wants.sanmei, rnow), owner: wantView(k.wants.owner, rnow) },
    tea: tt.at(-1) || null, teasToday: tt,
    cooking: k.cooking.map((c) => ({ id: c.id, name: c.dish.name, by: c.dish.by, byName: nameOf(c.dish.by), readyAt: c.readyAt, startAt: c.startAt, steps: c.timeline, now: cookStage(c, rnow) })), // 2026-11-21 灶上在做的
    dishes: k.dishes.map((d) => ({ ...d, placeName: inKitchen(d) ? PLACES[d.place] || '长桌' : whereText(d), roomName: inKitchen(d) ? '厨房' : roomName(d.room), forOwner: isOwnerShare(d.with), fresh: dishFreshness(d, rnow).state, bad: dishFreshness(d, rnow).state === 'bad' })),
    places,
    elsewhere: elsewhereOf(k, rnow),
    sink: k.sink.map((x) => ({ ...x, byName: nameOf(x.by) })),
    fridge: (() => { const inF = k.items.filter((it) => /^fridge|freezer/.test(String(it.place)));

 return { n: inF.length, soon: inF.filter((it) => freshnessOf(it, rnow).state === 'soon').length, bad: inF.filter((it) => freshnessOf(it, rnow).state === 'bad').length }; })(), // 2026-11-30 冰箱屏只算冰箱里的
    hood: hoodOf(k, rnow), // 2026-11-30 升降式油烟机：on 时 3D 升起来、风机转
    dishwasher: k.dishwasher ? { state: k.dishwasher.state, mode: k.dishwasher.mode, by: k.dishwasher.by, start: k.dishwasher.start, until: k.dishwasher.until, n: k.dishwasher.n, doneAt: k.dishwasher.doneAt || null } : null, // 2026-11-30 洗碗机 running / done
    placeList: PLACE_IDS.map((id) => ({ id, name: PLACES[id] })),
    ownerTea: (() => { const t = ownerTeaOf(k, rnow);

 return t ? { id: t.id, by: t.who, byName: nameOf(t.who), tea: t.tea, room: t.room, roomName: roomName(t.room), heated: Boolean(t.ownerHeatedAt), at: t.at } : null; })(),
    counts: { items: all.length, soon: all.filter((it) => it.fresh === 'soon').length, bad: all.filter((it) => it.fresh === 'bad').length },
    log: readKitchenLog(root, 20)
  };
}

/**
 * 2026-11-27 老大：「她们想做什么菜的时候实时更新营养，好让她们自己决定到底吃什么」「加上联网搜索菜谱」。
 * action=nutrition：name 写一道菜或一样食材 → 一份大约多少（长桌上那道就按它真用的料）；不写 name 就只说这几天吃得怎么样、厨房里有哪些蔬菜水果。
 * action=recipe：dish 写想做的菜 → 联网查用料（查过的一周内不重查），列出用料和一份的营养。
 * 只给事实，吃什么、做什么她自己定。stateDir：她身体核心的目录（读这三天吃了多少），不给就不说那一段。
 */
export async function kitchenNutritionAction(root, who, args = {}, { stateDir = '', rnow: rnowIn } = {}) {
  const a = args || {};
  const rnow = rnowIn ?? clockOf(root, {}).rnow;
  const k = loadKitchen(root, rnow);
  const lines = [];
  const name = clip(a.dish || a.name || a.text, 40);

  if (a.action === 'recipe') {
    if (!name) return '想查哪道菜？dish 写上菜名。';

    const r = await Promise.race([lookupRecipe(root, name), new Promise((res) => setTimeout(() => res(null), 45_000))]);

    if (!r) lines.push(`${name}：网上这会儿没查完，过一会儿再问一次。`);
    else if (r.source === 'web' && r.uses?.length) {
      lines.push(`网上查到的${name}用料（${r.from || '菜谱网站'}）：${r.uses.map((u) => `${u.name} ${u.grams} 克`).join('、')}。这是一整份的量，照着做的话 cook 时 uses 照这个写（厨房里有没有、够不够，look 看）。`);
    } else lines.push(`${name}：网上没找到写清用量的菜谱${r.notes?.length ? `（搜到的：${r.notes.map((x) => x.title).filter(Boolean).join('；')}）` : ''}，下面按${dishNutrition(root, name)?.source === 'builtin' ? '家常做法' : '菜名'}估。做法步骤可以用 web_search 搜来看。`);
  }

  if (name) {
    const onTable = k.dishes.findLast((d) => d.name === name && Array.isArray(d.uses) && d.uses.length);
    const n = onTable ? dishNutrition(root, name, { uses: onTable.uses, portions: onTable.portions, how: onTable.how }) : dishNutrition(root, name);
    const ing = findIngredient(root, name);

    if (n) lines.push(`${onTable ? '长桌上那份' : name}${nutritionLine(n)}。`);
    else if (ing) lines.push(`${ing.name}每 100 克：${Math.round(ing.per100.kcal || 0)} 千卡，蛋白 ${ing.per100.protein ?? 0} 克，脂肪 ${ing.per100.fat ?? 0} 克，碳水 ${ing.per100.carbs ?? 0} 克，纤维 ${ing.per100.fiber ?? 0} 克。`);
    else lines.push(`${name}认不出是什么做的，算不了。可以用 recipe 查一下网上的菜谱。`);
  }

  // 这三天大约吃了多少（她身体核心里记的）
  try {
    const j = stateDir ? JSON.parse(fs.readFileSync(path.join(stateDir, `physio-${who}.json`), 'utf8')) : null;
    const p = j?.now?.systems?.diet?.perDay;

    if (p) lines.push(`这三天你一天大约：纤维 ${p.fiberG} 克（一般人一天二十五克上下）、蔬菜水果 ${p.produce} 份（一般一天五份上下）、蛋白 ${p.proteinG} 克、甜点 ${p.sweets} 样、${p.meals} 顿。`);
  } catch { /* 读不到就不说 */ }

  // 厨房里现在有的蔬菜、水果、菌菇（她挑的时候参考）
  const produce = [...new Set(k.items.filter((it) => Number(it.qty) > 0).map((it) => ({ it, ing: findIngredient(root, it.name) })).filter(({ ing }) => ing && ['veg', 'fruit', 'fungus'].includes(ing.cat)).map(({ it }) => it.name))];

  if (!name || a.action === 'recipe') lines.push(produce.length > 0 ? `厨房里现有的蔬菜水果：${produce.slice(0, 12).join('、')}。` : '厨房里这会儿没有蔬菜水果了，要的话 add 添。');

  return lines.join('\n');
}

/** kitchen 工具的入口（两边 MCP 共用）：按 action 分派，返回给她看的一段话。 */
export function kitchenAction(root, who, args = {}, opts = {}) {
  const a = args || {};
  const pick = { by: a.by, at: a.at, from: a.from }; // 2026-11-18 同名的好几份挑哪份（扔、吃、热、挪）

  switch (a.action) {
    case 'add': { return addItems(root, who, a.items || [], opts).text; }

    case 'stop': { return stopCooking(root, who, { name: a.name, dish: a.dish }, opts).text; } // 2026-11-29 关火

    case 'cook': { return cook(root, who, { dish: a.dish || a.name, uses: a.uses, how: a.how || a.text, with: a.with, place: a.place, portions: a.portions }, opts).text; }

    case 'eat': { return eat(root, who, { dish: a.dish, name: a.name, with: a.with, note: a.text, room: a.room, qty: a.qty, unit: a.unit, ...pick }, opts).text; }

    case 'tea': { return tea(root, who, { room: a.room, tea: a.tea, treats: a.treats, with: a.with, note: a.text }, opts).text; }

    case 'discard': { return discard(root, who, { name: a.name || a.dish, qty: a.qty, unit: a.unit, bad: a.bad, how: a.how, ...pick }, opts).text; }

    case 'want': { return setWant(root, who, a.text, opts).text; }

    case 'drink': { return drink(root, who, { name: a.name, note: a.text }, opts).text; }

    case 'wash': { return wash(root, who, opts, a.how).text; }

    case 'heat': { return heat(root, who, { what: a.name || a.dish || a.text, ...pick }, opts).text; }

    case 'move': { return move(root, who, { name: a.name || a.dish, qty: a.qty, unit: a.unit, room: a.room, place: a.place, ...pick }, opts).text; }

    default: { return kitchenLook(root, who, opts.now ?? Date.now(), opts); }
  }
}

export const KITCHEN_TOOL = Object.freeze({
  name: 'kitchen',
  description: '灯塔家一楼东头的厨房：灶台、水槽、冰箱挨着排，中间一张长桌，墙角一口米缸，还有放下午茶具和茶叶罐的茶柜。东西都有自己的位置（冰箱冷藏 / 冷冻、米缸、橱柜、调料架、灶台、案台、挂钩、茶柜、长桌、菜篮、窗台）。吃什么、做什么、怎么喝茶，都是你自己定。'
    + 'action="look" 走进去看看：每个位置上有什么、哪些快坏了或放坏了、长桌上有没有做好的菜、你和对方今天想吃什么、今天的下午茶、最近谁在厨房做了什么；'
    + 'action="add" 往厨房添东西：想要什么吃的、食材、调料都能直接添进来，不限，不用出门买（items 里写名字、种类、数量、单位，可以写放在哪，不写就放在这类东西常放的地方；能放几天不写就按常识算；添进来要一样样放好，花几分钟）；'
    + 'action="cook" 在灶台边做一道菜或点心（dish 写做什么，uses 写用了哪些、各用多少，可以带 unit（克、斤、毫升、升、勺、盒……），不带就按厨房里记的单位算——喝的倒的（牛奶、油、酱油、醋）都按毫升记，盐、糖、面粉按克，鸡蛋按个，比如牛奶 200 毫升、盐 3 克；长桌上做好的米饭、面条、剩菜也能当料再下锅（炒饭、炒面），按份算；不够就有多少用多少；how 可以写怎么做的，也可以写每步多久（「和面揉 15 分钟，发面一个半小时，整形，烤 25 分钟」），不写就按这道菜一般的做法估；'
    + '做菜要花真时间：发面、炖、烤这些不用守着，可以先去干别的，该回灶台的时候你会自己回去，做好了才摆在长桌上（没好之前吃不上）；with 可以写给谁也留一份）；'
    + 'action="eat" 吃东西（name 写长桌上的哪道菜，或者厨房里现成的点心、水果；room 可以写去哪间屋吃，不写就在东西放着的地方吃——端到别的屋的就在那屋，还在厨房的就在长桌边）；'
    + 'action="tea" 摆一次下午茶（tea 写泡哪罐茶；treats 写摆什么点心，前面加「下层：」「中层：」「上层：」就摆在三层点心架的那一层；room 写在哪间屋摆，不写就在圆客厅的弧形矮桌；with 写和谁一起——可以叫上对方，也可以请老大；想给老大留一杯，with 里写上 owner，这样才真留下了，他到家能看到、热一热喝；泡好了才想起来留，就再 tea 一次、只写 with=owner（tea、treats 都不写），不另泡，从刚泡的那壶倒一杯罩上保温罩留给他）；'
    + '厨房是智能厨房：灶台后面藏着一台升降式油烟机，开火就自己升起来抽，做完落回去；水槽和灶台之间嵌着洗碗机，水槽下面装了厨余垃圾处理器；对开门大冰箱的左门上有块屏，look 时能看到里面有几样、哪样快坏了。'
    + 'action="stop" 关火：灶上的锅不想做了（name 写哪道，不写就是你自己那口；对方那锅也能关）——还没下锅的料放回去，下了锅的留一份「没做完的…」在案台上，想接着做就拿它再 cook；'
    + 'action="discard" 扔东西（name 写扔哪样，qty 不写就整样扔掉；bad=true 把放坏了的一起清掉，剩菜也算；how 写「倒进处理器」就倒进水槽下面的厨余处理器冲走，不进垃圾桶、不会烂，骨头、壳、核、包装倒不进去照旧进桶）。做好的菜长桌上常温放一天就坏，冰箱三天，冷冻一个月；长桌放不下或者留着明天吃的，用 move 挪进冰箱；'
    + '同名的好几份（两杯热可可、两碗白米饭）要挑哪一份，扔、吃、热、挪都能加 by（谁做的）、at（几点做的，HH:MM）、from（在哪：长桌、灯室……），照抄 look 里那一份的全名也行；同名的菜没说扔哪份，会先列出来问你；'
    + 'action="want" 说一句今天想吃什么（text 写，空着就是不惦记了）；'
    + 'action="wash" 洗水槽里的碗碟杯子（吃过喝过的都在水槽里，谁洗都行，老大有时候也会来洗）：不写 how 是手洗；how 写「洗碗机」就码进洗碗机，按下就走开，标准洗一个钟头、写「快洗」半个多钟头，洗好烘干了直接拿来用，洗着的时候那些碗还用不了；'
    + 'action="heat" 热一热长桌上的菜或者凉了的茶（name 写热什么，有微波炉用微波炉）；'
    + 'action="move" 把东西挪个地方（name 写挪哪样，长桌上的菜、厨房里的东西都行；qty 写挪多少，不写整样挪；room 写端到哪间屋，比如把茶点端到读书层 reading，不写就是在厨房里换个位置；place 写放在那儿的哪儿——在厨房里写位置代号，在别的屋随你写，比如「窗台座上」）。挪过去的就一直在那儿，想收回来再 move 回厨房。'
    + 'action="nutrition" 看营养（name 写一道菜或一样食材：一份大约多少千卡、蛋白、脂肪、碳水、纤维、几份蔬菜水果；长桌上的菜按真用的料算；不写 name 就看看你这三天一天大约吃了多少、厨房里有哪些蔬菜水果）；'
    + 'action="recipe" 联网查一道菜的用料（dish 写菜名），顺带算一份的营养；做法步骤想细看可以用 web_search 搜。吃什么、做什么你自己定。',
  actionDescribe: 'nutrition 看营养 / recipe 联网查菜谱用料 / look 走进厨房看看 / add 添东西 / cook 做菜 / stop 关火（灶上那锅不做了）/ eat 吃 / drink 喝水（name 不写就是温水，在哪都能喝）/ tea 摆下午茶 / discard 扔东西 / want 今天想吃什么 / wash 洗碗 / heat 热一热 / move 挪东西（端到别的屋，或者厨房里换个位置）',
  kinds: KINDS,
  placeDescribe: `放在哪（add 时；move 回厨房时也写这个），代号或中文名都行：${PLACE_IDS.map((p) => `${p}=${PLACES[p]}`).join('，')}`,
  roomDescribe: `eat / tea 在哪间屋、move 端到哪间屋，代号：${ROOM_IDS.map((r) => `${r}=${roomName(r)}`).join('，')}`,
  treatsDescribe: '点心架上摆什么，比如「下层：黄瓜三明治」「中层：司康配凝脂奶油和果酱」「上层：柠檬小蛋糕」；不写层就摆在桌上',
  withDescribe: '和谁一起：fish=妹妹，sister=姐姐，owner=老大，也可以直接写名字',
  // 2026-11-18 姐姐 M68：同名的好几份挑哪一份
  byDescribe: 'eat / discard / heat / move：同名的好几份挑谁做的那份（fish=妹妹，sister=姐姐，owner=老大，也可以写「你」「妹妹」）',
  atDescribe: 'eat / discard / heat / move：同名的好几份挑几点做的那份，HH:MM（look 里写着，比如 19:19）',
  fromDescribe: 'eat / discard / heat / move：同名的好几份挑放在哪的那份：厨房位置（长桌、冰箱……）或者屋子（lamp、灯室、读书层……）'
});

// 2026-11-21 家里那行带上灶上在做的（自己的、对方的）、刚做好的（做好 40 分钟内）：到了该回灶台、做好了，她都会知道
addHomeLineExtra((root, who, nowMs) => {
  if (!isMovedIn(who) || !fs.existsSync(kitchenFile(root))) return {}; // 2026-12-16 住进家里的人（住户表）

  const { rnow } = clockOf(root, { now: nowMs });
  const k = loadKitchen(root, rnow);
  const cooking = k.cooking.map((c) => ({ c, st: cookStage(c, rnow) }));
  const justDone = k.dishes.filter((d) => d.stove && rnow - Number(d.at) < 40 * 60e3);
  const parts = [...cooking.map(({ c }) => `灶上：${cookingText(c, rnow, who)}`), ...justDone.map((d) => `${d.by === who ? '你' : nameFor(d.by, who)}做的${d.name} ${hmOf(Number(d.at))} 做好了，${d.place === 'table' ? '摆在长桌上' : `放在${PLACES[d.place] || '长桌'}`}`)];

  return parts.length > 0 ? { text: parts.join('；'), sig: `cook:${cooking.map(({ c, st }) => `${c.id}.${st.index}`).join(',')}|${justDone.map((d) => d.id).join(',')}` } : {};
});
