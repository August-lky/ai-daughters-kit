// 锻炼和户外（2026-11-10 老大：「她们的生活好像全部都在灯塔内」）。两边同名同参数的 activity 工具。
//
// 看鱼间东北边的锻炼区：跑步机、哑铃、龙门架、瑜伽垫。外面：海边走走、钓鱼、赶海、菜地和花带、放风筝、晒太阳、看星星、喂海鸥。
// 只给事实：今天能不能去由天气和潮水定（真下不去的才拦），去不去、干多久她们自己定，程序不催，也不因为胖瘦提醒。
// 没有抽奖式的随机：钓不钓得上按当时的潮水、风和第几次算，算出来是固定的。钓的、挖的、种的进厨房，身体影子里也算活动量。
// 只读写 共享/家/ 下的 户外.json、户外日志.jsonl，不调模型。
import fs from 'node:fs';
import path from 'node:path';
import { HOME_DIR_NAME, goTo, homeMoment, readWhere, realOf, recentEvents, tideOf, onStop, stopText, CUT_SHORT } from './home.js';
import { addItems } from './kitchen.js';
import { birdsNow, funActions, funCan, funLook, funUndo } from './activity-fun.js';
import { skyAt, skyLook } from './sky.js';
import { CROPS, FLOWERS } from './activity-fun-state.js';
import { raingearAction, useRainGear } from './raingear.js';
import { isMovedIn, others } from './residents.js'; // 2026-12-16 住户表

const DAY = 86_400e3;
const BJ = 8 * 3600e3;
const clip = (s, n) => String(s ?? '').trim().slice(0, n);

export { CROPS, FLOWERS } from './activity-fun-state.js';

const ROWS = 4;
const STRIP = 2;
const GYM = Object.freeze({ treadmill: { name: '跑步机', spot: '跑步机上', easy: 0.4, hard: 0.7 }, dumbbell: { name: '哑铃', spot: '哑铃架前', easy: 0.35, hard: 0.55 }, cable: { name: '龙门架', spot: '龙门架前', easy: 0.35, hard: 0.55 }, yoga: { name: '瑜伽垫上拉伸', spot: '瑜伽垫上', easy: 0.15, hard: 0.25 } });
const WALKS = Object.freeze({ anywhere: '岛上到处', shore: '礁石滩', pier: '小码头', garden: '小菜地', porch: '门口的石板路', meadow: '东坡草地', grove: '小松林', lookout: '望海崖', beach: '小沙滩', round: '环岛路', rooftop: '屋顶' });
// 这一带真能钓到的（2026-11-10 老大：钓鱼台）：哪几个月有、在哪儿钓、多长
const ALL_MONTHS = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
const FISHES = Object.freeze([{ n: '黑鲷', m: ALL_MONTHS, at: ['pier', 'shore'], cm: [18, 42] }, { n: '虾虎鱼', m: ALL_MONTHS, at: ['pier', 'shore'], cm: [8, 18] }, { n: '海鲈鱼', m: [9, 10, 11, 12, 1, 2, 3, 4], at: ['pier', 'shore'], cm: [28, 62] }, { n: '小黄鱼', m: [3, 4, 5, 10, 11, 12], at: ['pier'], cm: [14, 26] }, { n: '带鱼', m: [10, 11, 12, 1], at: ['pier'], cm: [50, 95] }, { n: '鲳鱼', m: [5, 6, 7, 8, 9], at: ['pier'], cm: [18, 32] }, { n: '石斑', m: [5, 6, 7, 8, 9, 10], at: ['shore'], cm: [20, 48] }, { n: '黄鱼', m: [4, 5, 6, 9, 10], at: ['pier'], cm: [24, 45] }]);
// 2026-11-11 老大：妹妹早上空手在礁石滩摸螃蟹，手背划了口子、指甲劈了，老大给添的赶海家伙，放一楼储物间门边，一人一套（12-16 三妹搬来，添了第三套）。
export const CLAM_GEAR = Object.freeze(['防割手套三副（一人一副，掌心一层防割纤维，礁石边和蟹钳都划不透）', '防滑溯溪鞋三双（软胶钉鞋底，湿礁石上不打滑）', '长柄捕蟹夹三把（一尺来长，夹口带齿，手不用伸进石缝）', '赶海小铲一把（撬牡蛎、翻沙）', '带盖的赶海桶一只（螃蟹爬不出来）']);
const CLAM_GEAR_SHORT = '防割手套、溯溪鞋、捕蟹夹、小铲和赶海桶';
const SUN_SPOTS = Object.freeze({ rooftop: ['屋顶', '躺椅上'], terrace: ['露台', '栏杆边'], meadow: ['东坡草地', '长椅上'], beach: ['小沙滩', '躺垫上'], lookout: ['望海崖', '长椅上'] });

const fileOf = (root) => path.join(root, HOME_DIR_NAME, '户外.json');
const logOf = (root) => path.join(root, HOME_DIR_NAME, '户外日志.jsonl');
function load(root) { try { const j = JSON.parse(fs.readFileSync(fileOf(root), 'utf8'));

 return { plots: j.plots || [], n: j.n || 0, fun: j.fun || {}, trips: j.trips || {} }; } catch { return { plots: [], n: 0, fun: {}, trips: {} }; } }

function save(root, d) { fs.mkdirSync(path.dirname(fileOf(root)), { recursive: true }); fs.writeFileSync(`${fileOf(root)}.tmp`, JSON.stringify(d, null, 2)); fs.renameSync(`${fileOf(root)}.tmp`, fileOf(root)); }

function weatherOf(root) { try { return JSON.parse(fs.readFileSync(path.join(root, HOME_DIR_NAME, '天气.json'), 'utf8')); } catch { return {}; } }

function logIt(root, row) { try { fs.appendFileSync(logOf(root), `${JSON.stringify(row)}\n`); } catch { /* 记不下不要紧 */ } }

/** 固定的 0～1：同一时候、同一次，结果一样。 */
export function fateOf(...keys) {
  let h = 5381;

  for (const c of keys.join('|')) h = (Math.imul(h, 33) + c.codePointAt(0)) >>> 0;

  return ((h >>> 3) % 10_007) / 10_007;
}

const monthOf = (rnow) => new Date(rnow + BJ).getUTCMonth() + 1;
const hourOf = (rnow) => Math.floor(rnow / 3600e3);
const conditions = (root, rnow, opts) => {
  const w = opts.weather || weatherOf(root);

  return { rain: Boolean(w.rain), wind: Number(w.windLevel) || 0, day: w.isDay !== false, sunny: Boolean(w.sunny), tide: (opts.tide || tideOf(rnow)), tempC: Number(w.tempC), w, text: String(w.text || '') };
};

/**
 * 2026-11-28 老大：菜地原来不浇水只是长得慢、草多了不碍事、冬天照长，算账那一刻下雨就当这些天都浇过。
 * 现在：土干三天以后开始蔫、干满七天枯死（得拔掉重种）；草多了抢肥长得慢；五度以下几乎不长，结冰天不耐寒的会冻坏；
 * 下雨只算从这会儿起浇过（以前那几天照算干的）。
 */
const HARDY = /菠菜|大蒜|蒜|葱|萝卜|白菜|青菜|上海青|油菜|豌豆|蚕豆|香菜/;

function grow(p, rnow, rain, tempC) {
  if (p.dead) { p.lastCalc = rnow; return p; }

  const days = Math.max(0, (rnow - p.lastCalc) / DAY);
  const dryFrom = p.wateredAt + 3 * DAY, dryDays = Math.max(0, (rnow - Math.max(dryFrom, p.lastCalc)) / DAY);
  const wetShare = days > 0 ? 1 - Math.min(1, dryDays / days) : 1;
  const t = Number(tempC), cold = Number.isFinite(t) ? (t < 5 ? 0.1 : t < 10 ? 0.6 : 1) : 1;
  const weedK = 1 - 0.6 * Math.max(0, Math.min(1, ((p.weeds || 0) - 0.5) / 0.5));

  p.grown += days * (wetShare + 0.3 * (1 - wetShare)) * cold * weedK;
  p.weeds = Math.min(1, (p.weeds || 0) + days / 10);
  p.dryDays = rnow > dryFrom ? (rnow - dryFrom) / DAY : 0;

  if (p.dryDays >= 4) { p.dead = true; p.why = '干死了'; }
  if (!p.dead && Number.isFinite(t) && t <= 0 && !HARDY.test(p.crop)) { p.frost = (p.frost || 0) + days; if (p.frost >= 1) { p.dead = true; p.why = '冻坏了'; } }
  if (rain) p.wateredAt = rnow; // 下着雨：从这会儿起算浇过

  p.lastCalc = rnow;

  return p;
}

const need = (p) => (CROPS[p.crop] || FLOWERS[p.crop])?.days ?? 60;
const plotText = (p, rnow) => (p.dead ? `${p.crop}（${FLOWERS[p.crop] ? '花带' : '菜垄'}）：${p.why || '枯死了'}，叶子都黄了，拔掉（do=clear）重种吧` : `${p.crop}（${FLOWERS[p.crop] ? '花带' : '菜垄'}）：${p.grown >= need(p) ? '可以收了' : `长了 ${Math.round((p.grown / need(p)) * 100)}%`}${(p.dryDays || 0) >= 2 ? '，干得叶子都蔫了' : rnow - p.wateredAt >= 3 * DAY ? '，土干了' : ''}${p.weeds > 0.5 ? '，草多了，抢着肥' : ''}`);

// 2026-11-29 老大「一旦开工就不能停了，当然要能让她们从半路停下来」：
// 这一次 activityAction 的钟点和「这一趟」的编号（同步调用，一次一份）。手上的事带 tag { kind: 'activity', trip }，
// 这一趟的收获（钓上来的、捡的、骑的公里数……）记在 户外.json 的 trips[编号]；撂下时 onStop('activity') 按做了几成收尾。
let CALL = { now: 0, rnow: 0, trip: '', moment: false };
const PACED = Object.freeze({ has: (who) => isMovedIn(who) }); // 2026-12-16 住进家里的人（住户表）
const TRIP_KEEP_MS = 2 * DAY;
/** 这一趟的记录（没有这一趟——老爹、没占时间的——给个用完就丢的空对象）。 */
const tripOf = (d) => (CALL.trip ? ((d.trips ||= {})[CALL.trip] ||= { at: CALL.rnow }) : {});

function record(root, who, rnow, kind, minutes, level, extra = {}) {
  if (!CALL.moment) homeMoment(root, who, kind === 'gym' ? 'exercise' : 'outdoor', { what: extra.what || kind, minutes, level }); // move 交给 goTo 记了的不再记
  logIt(root, { at: rnow, who, kind, minutes, level, ...(CALL.trip ? { trip: CALL.trip } : {}), ...extra });
}

/**
 * 走过去、占着手（11-13 跑步、赶海这些给了多久就占着多久）。body：{ kind, level, what } 身体那份——
 * 2026-11-29 交给 goTo 的 moment，真开始做（排着的轮到了）才记；排着没开始就撂下的不记。
 */
function move(root, who, room, minutes, why, spot, body = null) {
  const m = Number(minutes) > 0 ? Number(minutes) : 0;
  const trip = m && PACED.has(who) && body ? `a${Math.round(CALL.rnow).toString(36)}${Math.floor(Math.random() * 1296).toString(36)}` : '';
  const tag = trip ? { kind: 'activity', act: body.kind, what: String(why || '').slice(0, 10), trip, minutes: m, off: CALL.now - CALL.rnow } : null;
  const moment = body ? { kind: body.kind === 'gym' ? 'exercise' : 'outdoor', extra: { what: body.what || body.kind, minutes: m || Number(minutes) || 0, level: body.level } } : null;
  const r = goTo(root, who, room, { minutes, why, spot, now: CALL.now || Date.now(), ...(m ? { busy: m, busyWhat: String(why || '').slice(0, 10) } : {}), ...(tag ? { tag } : {}), ...(moment ? { moment } : {}) });

  if (moment) CALL.moment = true;
  if (trip) CALL.trip = trip;

  return r.walk ? `${r.walk.replace(/。$/, '')}。` : '';
}

const kitchenFile = (root) => path.join(root, HOME_DIR_NAME, '厨房.json');
const kitchenIds = (root) => { try { return new Set((JSON.parse(fs.readFileSync(kitchenFile(root), 'utf8')).items || []).map((it) => it.id)); } catch { return new Set(); } };

/** 往冰箱放这一趟的收获，记下新添那几样的编号（撂下时好撤回没到手的）。返回 [{ id, name }]。 */
function stash(root, who, items, opts) {
  const before = kitchenIds(root);

  addItems(root, who, items, opts);

  let fresh = [];

  try { fresh = (JSON.parse(fs.readFileSync(kitchenFile(root), 'utf8')).items || []).filter((it) => !before.has(it.id)); } catch { /* 读不到就不记 */ }

  return items.map((x) => { const i = fresh.findIndex((it) => it.name === x.name), it = i >= 0 ? fresh.splice(i, 1)[0] : null;

    return { id: it?.id || '', name: x.name }; });
}

/** 撂下时撤回冰箱里没到手的：picks [{ id, qty }]，按编号找，已经用掉的就不管了。返回撤回了几样。 */
function takeBack(root, picks) {
  const f = kitchenFile(root);
  let k;

  try { k = JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return 0; }

  if (!Array.isArray(k?.items)) return 0;

  let n = 0;

  for (const p of picks) {
    const it = k.items.find((x) => p.id && x.id === p.id);

    if (!it) continue;

    const q = Math.min(Number(it.qty) || 0, Number(p.qty) || 0);

    if (q <= 0) continue;

    it.qty = Math.round((Number(it.qty) - q) * 1000) / 1000;
    n += 1;

    if (it.qty <= 0) k.items = k.items.filter((x) => x !== it);
  }

  if (n > 0) { fs.writeFileSync(`${f}.tmp`, JSON.stringify(k, null, 2)); fs.renameSync(`${f}.tmp`, f); }

  return n;
}

/** 撂下时收获怎么算：做到一半以上算都到手了；不到一半按做了的比例少拿（往下取整）。排着没开始的什么也没有。 */
export const keepCount = (n, share) => (share >= 0.5 ? n : Math.floor(n * Math.max(0, share)));

/** 钓鱼、赶海撂下：没到手的从冰箱撤回、钓鱼本上的记录跟着改。返回一句（可空）。 */
function undoCatch(root, who, act, tr, d, share) {
  if (act === 'fish') {
    const all = tr.catches || [], k = keepCount(all.length, share), kept = all.slice(0, k), gone = all.slice(k);

    if (all.length === 0 || gone.length === 0) return all.length > 0 ? `钓上来的${all.length === 1 ? '那条' : ` ${all.length} 条`}都留着` : '';

    if (!tr.release) takeBack(root, gone.filter((x) => x.id).map((x) => ({ id: x.id, qty: 1 })));

    const log = d.fun?.fishLog;

    if (log) {
      log.n = Math.max(0, (Number(log.n) || 0) - gone.length);

      if (tr.fresh && !kept.some((x) => x.name === tr.fresh) && log.seen) delete log.seen[tr.fresh];
      if (tr.bestFromTrip) log.best = [tr.prevBest, ...kept.map((x) => ({ name: x.name, cm: x.cm, who }))].filter(Boolean).sort((a, b) => b.cm - a.cm)[0] || null;
    }

    const goneText = `后头那${gone.length === 1 ? '一' : ` ${gone.length} `}条还没来得及上钩`;

    return kept.length > 0 ? `只钓上来${kept.map((x) => `${x.name} ${x.cm} 厘米`).join('、')}，${goneText}${tr.release ? '' : '，冰箱里只放了钓到的'}` : `一条也没钓上来（${goneText}）${tr.release ? '' : '，冰箱里没放鱼'}`;
  }

  if (act === 'clam') {
    const it = tr.item;

    if (!it) return '';

    const keep = keepCount(Number(it.qty) || 0, share), back = (Number(it.qty) || 0) - keep;

    if (back <= 0) return '';

    takeBack(root, [{ id: it.id, qty: back }]);

    return keep > 0 ? `只捡了${keep}${it.unit}${it.name}放进冰箱` : `还没捡着什么，冰箱里没放${it.name}`;
  }

  return '';
}

// 撂下 activity 的事（home action="stop" / activity action="stop" / go 的 text 写「不钓了」）：按做了几成收尾
onStop('activity', (root, who, { tag, frac, started, now }) => {
  const d = load(root), tr = d.trips?.[tag?.trip] || {};
  const share = started ? frac : 0, rnow = now - (Number(tag?.off) || 0), planned = Number(tag?.minutes) || 0, done = Math.round(planned * share);
  const said = undoCatch(root, who, tag?.act, tr, d, share) || funUndo(tag?.act, { f: (d.fun ||= {}), tr, share, started, who, rnow });

  logIt(root, { at: rnow, who, kind: 'cut', act: tag?.act || '', minutes: done, planned, ...(tag?.trip ? { trip: tag.trip } : {}) });

  if (tag?.trip && d.trips) delete d.trips[tag.trip];

  save(root, d);

  const name = tag?.what || '这件事';

  return started ? `${name}做了 ${done} 分钟（打算 ${planned} 分钟）就收了${said ? `，${said}` : ''}。` : `${name}还没开始就不去了${said ? `，${said}` : ''}。`;
});

const ACTIONS = {
  gym(root, who, a, c, rnow) {
    const g = GYM[a.kind];

    if (!g) throw new Error('kind 填 treadmill（跑步机）、dumbbell（哑铃）、cable（龙门架）或 yoga（瑜伽垫）。');

    const minutes = Math.min(120, Number(a.minutes) || 20);
    const level = a.level === 'hard' ? g.hard : g.easy;
    // 两台跑步机：家里别人在 1 号上，就上 2 号（2026-12-16 住户表）
    const oneTaken = others(who).some((w) => { const other = readWhere(root, w); return other?.room === 'fishroom' && /1号/.test(other.spot || ''); });
    const spot = a.kind === 'treadmill' ? `${oneTaken ? '2' : '1'}号跑步机上` : g.spot;
    const walk = move(root, who, 'fishroom', minutes, g.name, spot, { kind: 'gym', what: a.kind, level });
    record(root, who, rnow, 'gym', minutes, level, { what: a.kind });

    return `${walk}在${g.name}这儿动了 ${minutes} 分钟。`;
  },
  walk(root, who, a, c, rnow) {
    if (a.where && !Object.hasOwn(WALKS, a.where)) throw new Error(`walk 的 where 填：${Object.keys(WALKS).join('、')}。屋里走动用 home 的 go。`);

    const where = a.where || 'porch';

    if (where === 'shore' && (c.wind >= 6 || c.tide.level > 0.8)) throw new Error(`礁石滩这会儿下不去：${c.wind >= 6 ? `风 ${c.wind} 级，浪大` : c.tide.text}。`);

    const minutes = Math.min(180, Number(a.minutes) || 30);
    // 2026-11-20 老大：可以在整张地图上到处跑——anywhere 在整座岛上随意逛（3D 里按出门时刻定路线，见 public/home3d/wander.js）
    const round = where === 'round', anywhere = where === 'anywhere';
    const walk = move(root, who, round || anywhere ? 'meadow' : where, minutes, round ? '绕岛散步' : '走走', round ? '环岛路' : anywhere ? '岛上到处走走' : '', { kind: 'walk', level: 0.25 });
    record(root, who, rnow, 'walk', minutes, 0.25, { where });

    return `${walk}在${WALKS[where]}走了走。${c.rain ? '外面下着雨。' : ''}`;
  },
  fish(root, who, a, c, rnow, d, opts) {
    if (a.where && !['pier', 'shore'].includes(a.where)) throw new Error('钓鱼的 where 填 pier（码头）或 shore（礁石滩）。');

    const where = a.where || 'pier';

    if (c.wind >= 7) throw new Error(`风 ${c.wind} 级，这会儿钓不了。`);

    const minutes = Math.min(240, Number(a.minutes) || 45), release = a.do === 'release';
    const walk = move(root, who, where, minutes, '钓鱼', where === 'pier' ? '钓鱼台上' : '礁石上', { kind: 'fish', level: 0.08 });
    const month = monthOf(rnow), kinds = FISHES.filter((x) => x.at.includes(where) && x.m.includes(month));
    const chance = 0.45 + (Math.abs(c.tide.level) < 0.6 ? 0.15 : 0) - (c.wind >= 5 ? 0.2 : 0) - (c.rain ? 0.05 : 0) + (where === 'pier' ? 0.05 : 0);
    const tries = Math.min(4, Math.ceil(minutes / 45)), got = [];

    d.n += 1;

    for (let i = 0; i < tries; i++) {
      const f = fateOf(who, hourOf(rnow), d.n, i);

      if (f >= chance || kinds.length === 0) continue;

      const x = kinds[Math.floor((f / chance) * kinds.length)], cm = Math.round(x.cm[0] + (x.cm[1] - x.cm[0]) * fateOf(who, hourOf(rnow), d.n, i, 'cm'));

      got.push({ name: x.n, cm, g: Math.round(0.012 * cm ** 3) });
    }

    d.fun ||= {};
    const log = (d.fun.fishLog ||= { n: 0, best: null, seen: {} });
    let fresh = '';

    const tr = tripOf(d), prevBest = log.best ? { ...log.best } : null;
    let bestFromTrip = false;

    for (const x of got) { log.n += 1; if (!log.seen[x.name]) { log.seen[x.name] = 1; fresh = x.name; } if (!log.best || x.cm > log.best.cm) { log.best = { name: x.name, cm: x.cm, who }; bestFromTrip = true; } }

    // 2026-11-29 一次放进冰箱（原来一条一次，排队排好几回「放东西」），记下编号：半路撂下好撤回没上钩的
    const ids = !release && got.length > 0 ? stash(root, who, got.map((x) => ({ name: x.name, qty: 1, unit: '条', kind: '食材', shelfLifeDays: 2 })), opts) : [];

    Object.assign(tr, { catches: got.map((x, i) => ({ name: x.name, cm: x.cm, id: ids[i]?.id || '' })), release, fresh, prevBest, bestFromTrip });

    record(root, who, rnow, 'fish', minutes, 0.08, { caught: got.map((x) => x.name).join('、') });
    const said = got.map((x) => `${x.name} ${x.cm} 厘米（约 ${x.g} 克）`).join('、');

    return `${walk}钓了 ${minutes} 分钟，${got.length > 0 ? `钓上来${got.length === 1 ? '一条' : ` ${got.length} 条：`}${said}，${release ? '都放回海里了' : '放进冰箱了'}` : '没钓着'}。${fresh ? `头一回钓到${fresh}。` : ''}${log.best ? `最大的一条是${log.best.who === who ? '你' : '她'}钓的${log.best.name}，${log.best.cm} 厘米。` : ''}潮：${c.tide.text}。`;
  },
  clam(root, who, a, c, rnow, d, opts) {
    if (c.tide.level > -0.4) throw new Error(`现在潮没退下去（${c.tide.text}），石缝露不出来。`);
    if (!c.day) throw new Error('天黑了，礁石上看不见脚下。');
    if (c.wind >= 6) throw new Error(`风 ${c.wind} 级，浪大，下不去。`);

    const minutes = Math.min(120, Number(a.minutes) || 30);
    const gear = a.gear !== false;
    const walk = move(root, who, 'shore', minutes, '赶海', '礁石缝边', { kind: 'clam', level: 0.3 });
    d.n += 1;
    const [name, qty, unit] = [['牡蛎', 6, '个'], ['海螺', 8, '个'], ['小螃蟹', 3, '只']][Math.floor(fateOf(who, hourOf(rnow), d.n) * 3)];
    const [put] = stash(root, who, [{ name, qty, unit, kind: '食材', shelfLifeDays: 1 }], opts);

    tripOf(d).item = { id: put?.id || '', name, qty, unit };
    record(root, who, rnow, 'clam', minutes, 0.3, { got: name, gear });

    return gear
      ? `${walk}从储物间拿上${CLAM_GEAR_SHORT}，在礁石缝里捡了${qty}${unit}${name}，放进冰箱了。家伙冲干净挂回储物间了。`
      : `${walk}没拿储物间的家伙，空着手在礁石缝里捡了${qty}${unit}${name}，放进冰箱了。`;
  },
  garden(root, who, a, c, rnow, d, opts) {
    for (const p of d.plots) grow(p, rnow, c.rain, c.tempC);

    const verb = a.do || 'look';

    if (verb === 'look') return d.plots.length > 0 ? d.plots.map((p) => plotText(p, rnow)).join('；') : `菜地还空着，${ROWS} 垄菜、${STRIP} 格花带都能种。这个月能种：${[...Object.keys(CROPS), ...Object.keys(FLOWERS)].filter((k) => (CROPS[k] || FLOWERS[k]).months.includes(monthOf(rnow))).join('、')}。`;

    const minutes = Math.min(120, Number(a.minutes) || 20);
    const walk = move(root, who, 'garden', minutes, '收拾菜地', '菜垄边', { kind: 'garden', level: 0.3 });
    let said;

    switch (verb) {
    case 'sow': {
      const crop = clip(a.crop, 8);
      const def = CROPS[crop] || FLOWERS[crop];

      if (!def) throw new Error(`crop 填：${[...Object.keys(CROPS), ...Object.keys(FLOWERS)].join('、')}。`);
      if (!def.months.includes(monthOf(rnow))) throw new Error(`${crop}这个月种不活。`);

      const isFlower = Boolean(FLOWERS[crop]);

      if (d.plots.filter((p) => Boolean(FLOWERS[p.crop]) === isFlower).length >= (isFlower ? STRIP : ROWS)) throw new Error(`${isFlower ? '花带' : '菜垄'}都种满了。`);

      d.plots.push({ crop, by: who, sownAt: rnow, lastCalc: rnow, wateredAt: rnow, grown: 0, weeds: 0 });
      said = `种下了${crop}，约 ${def.days} 天能收。`;
    
    break;
    }

    case 'water': {
      for (const p of d.plots) if (!p.dead) { p.wateredAt = rnow; p.dryDays = 0; }

      said = d.plots.length > 0 ? '都浇过水了。' : '地里还没种东西。';
    
    break;
    }

    case 'weed': {
      for (const p of d.plots) p.weeds = 0;

      said = '草拔干净了。';
    
    break;
    }

    case 'harvest': {
      const ready = d.plots.filter((p) => !p.dead && p.grown >= need(p));

      if (ready.length === 0) throw new Error('还没有能收的。');

      d.plots = d.plots.filter((p) => !ready.includes(p));
      const veg = ready.filter((p) => CROPS[p.crop]);

      const cut = ready.filter((p) => FLOWERS[p.crop]);

      if (veg.length > 0) addItems(root, who, veg.map((p) => ({ name: p.crop, qty: 1, unit: '把' })), opts);
      if (cut.length > 0) addItems(root, who, cut.map((p) => ({ name: p.crop, qty: 1, unit: '束', kind: '其他', shelfLifeDays: 7 })), opts);

      said = `收了${ready.map((p) => p.crop).join('、')}。${veg.length > 0 ? '菜放进厨房了。' : ''}${cut.length > 0 ? '花剪下来放在厨房了，插哪儿你定。' : ''}`;
    
    break;
    }

    case 'clear': { // 2026-11-28 枯死、冻坏的拔掉
      const gone = d.plots.filter((p) => p.dead);

      if (gone.length === 0) throw new Error('地里没有枯死的。');

      d.plots = d.plots.filter((p) => !p.dead);
      said = `把${gone.map((p) => `${p.why || '枯死'}的${p.crop}`).join('、')}拔掉了，那几垄空出来能重种。`;

      break;
    }

    default: { throw new Error('do 填 look、sow、water、weed、harvest 或 clear（拔掉枯死的）。');
    }
    }

    record(root, who, rnow, 'garden', minutes, 0.3, { do: verb });

    return `${walk}${said}`;
  },
  kite(root, who, a, c, rnow, d) {
    if (c.rain || !c.day) throw new Error(c.rain ? '下着雨，放不了风筝。' : '天黑了。');
    if (c.wind < 2 || c.wind > 5) throw new Error(`风 ${c.wind} 级，${c.wind < 2 ? '风太小，飞不起来' : '风太大，线要断'}。`);

    const minutes = Math.min(120, Number(a.minutes) || 30);
    const walk = move(root, who, 'meadow', minutes, '放风筝', '草地中间', { kind: 'kite', level: 0.2 });
    record(root, who, rnow, 'kite', minutes, 0.2);

    d.fun ||= {};
    d.n = (d.n || 0) + 1;

    const high = Math.round(c.wind * 14 + fateOf('kite', d.n) * 25);

    tripOf(d).prevKite = d.fun.kiteBest || 0;
    d.fun.kiteBest = Math.max(d.fun.kiteBest || 0, high);

    return `${walk}在草地上放了会儿风筝，风 ${c.wind} 级，线放出去大概 ${high} 米，最高的一回 ${d.fun.kiteBest} 米。`;
  },
  sun(root, who, a, c, rnow) {
    if (c.rain || !c.day) throw new Error(c.rain ? '外面下雨。' : '太阳下山了。');

    const minutes = Math.min(180, Number(a.minutes) || 30);

    if (a.where && !Object.hasOwn(SUN_SPOTS, a.where)) throw new Error(`晒太阳的 where 填：${Object.keys(SUN_SPOTS).join('、')}。`);

    const room = a.where || 'terrace';
    const [place, spot] = SUN_SPOTS[room];
    const walk = move(root, who, room, minutes, '晒太阳', spot, { kind: 'sun', level: 0.05 });
    record(root, who, rnow, 'sun', minutes, 0.05);

    const sk = skyAt(rnow, c.w);

    return `${walk}在${place}晒了会儿太阳。${sk.blocked ? `${sk.cloud.say}，太阳在云后面` : `太阳在${sk.sun.pos}`}${sk.clouds ? `，${sk.clouds}` : ''}。`;
  },
  stars(root, who, a, c, rnow) {
    if (c.day) throw new Error('天还亮着。');
    if (c.rain) throw new Error('下着雨，看不见星星。');
    if (skyAt(rnow, c.w).blocked) throw new Error('云盖着，今晚看不见星星。');

    const minutes = Math.min(180, Number(a.minutes) || 30);
    const up = a.where === 'rooftop', walk = move(root, who, up ? 'rooftop' : 'gallery', minutes, '看星星', up ? '躺椅上' : ({ fish: '蓝椅子上', sanmei: '白椅子上' })[who] || '橘椅子上', { kind: 'stars', level: 0.05 });
    record(root, who, rnow, 'stars', minutes, 0.05);

    return `${walk}在${up ? '屋顶' : '外廊'}看了会儿星星。${skyLook(rnow, c.w)}`;
  },
  telescope(root, who, a, c, rnow) {
    if (c.rain) throw new Error('下着雨，镜头上全是水。');

    const minutes = Math.min(60, Number(a.minutes) || 15), walk = move(root, who, 'lookout', minutes, '看望远镜', '望远镜前', { kind: 'telescope', level: 0.05 }), sea = recentEvents(rnow, c.w, 2).slice(-3).map((e) => e.text);
    record(root, who, rnow, 'telescope', minutes, 0.05);

    return `${walk}从望远镜里看：${sea.length > 0 ? `海上，${sea.join('；')}。` : '海上这会儿没什么动静。'}${birdsNow(rnow, c)}${skyLook(rnow, c.w)}`;
  },
  gulls(root, who, a, c, rnow) {
    if (!c.day) throw new Error('天黑了，海鸥都回去了。');

    const minutes = Math.min(60, Number(a.minutes) || 15);
    const walk = move(root, who, 'pier', minutes, '喂海鸥', '码头边', { kind: 'gulls', level: 0.1 });
    record(root, who, rnow, 'gulls', minutes, 0.1);

    return `${walk}在码头上喂了会儿海鸥。`;
  },
};

Object.assign(ACTIONS, funActions({ move, record, fateOf, monthOf, tripOf }));

function lookText(root, who, c, rnow, d) {
  for (const p of d.plots) grow(p, rnow, c.rain, c.tempC);

  const can = [`锻炼（看鱼间）`, c.wind < 6 && c.tide.level <= 0.8 ? '去礁石滩' : '', '去码头、门口、东坡草地、小松林、望海崖、小沙滩走走', c.wind < 7 ? '钓鱼' : '', c.tide.level <= -0.4 && c.day && c.wind < 6 ? '赶海' : '', '收拾菜地', !c.rain && c.day && c.wind >= 2 && c.wind <= 5 ? '放风筝' : '', !c.rain && c.day ? '晒太阳' : '', !c.rain && !c.day ? '看星星' : '', c.day ? '喂海鸥' : '', ...funCan(c, monthOf(rnow))].filter(Boolean);

  return `外面：${c.text || (c.rain ? '下雨' : c.sunny ? '晴' : '多云')}，风 ${c.wind} 级${Number.isFinite(c.tempC) ? `，${c.tempC} 度` : ''}；${c.tide.text}。\n${skyAt(rnow, c.w).season.text}。\n${skyLook(rnow, c.w)}\n${birdsNow(rnow, c)}\n这会儿能做的：${can.join('、')}。\n${c.rain ? '下着雨：门厅有雨衣、雨靴和伞，出门默认带上（raingear 看）。\n' : ''}${d.plots.length > 0 ? `菜地：${d.plots.map((p) => plotText(p, rnow)).join('；')}。` : '菜地还空着。'}${funLook(d, rnow, tideOf, who)}`;
}

/** 两边 MCP 共用。返回一段文字；真去不了的抛 Error（家常话）。opts：测试注入 now、weather、tide。 */
export function activityAction(root, who, args = {}, opts = {}) {
  const now = opts.now ?? Date.now();
  const rnow = opts.rnow ?? realOf(now);

  // 2026-11-29 半路停下：action="stop"（do="stop"、text 写「不钓了」也认），跟 home action="stop" 一样撂下手上的事
  if (args.action === 'stop' || args.do === 'stop' || (typeof args.text === 'string' && CUT_SHORT.test(args.text))) return stopText(root, who, { now });

  const c = conditions(root, rnow, opts);
  const d = load(root);

  if ((args.action || 'look') === 'look') return lookText(root, who, c, rnow, d);
  // 2026-11-11 老大：门厅的雨衣、雨靴、伞（src/raingear.js）
  if (args.action === 'raingear') return raingearAction(root, who, args, rnow);
  if (!Object.hasOwn(ACTIONS, args.action)) throw new Error(`action 填：look、raingear、${Object.keys(ACTIONS).join('、')}。`);

  CALL = { now, rnow, trip: '', moment: false };

  let text;

  try { text = ACTIONS[args.action](root, who, args, c, rnow, d, opts); } finally { CALL = { now: 0, rnow: 0, trip: '', moment: false }; }

  // 这一趟的记录只留两天、最多三十趟（撂下用；做完了的不用管，过期自己清）
  d.trips = Object.fromEntries(Object.entries(d.trips || {}).filter(([, v]) => rnow - Number(v?.at || 0) < TRIP_KEEP_MS).slice(-30));
  save(root, d);
  // 下雨天出门：按活儿（或 rain 自己挑）穿雨衣 / 打伞，回来晾着
  const wet = useRainGear(root, who, args.action, { rain: args.rain, umbrella: args.umbrella, wind: c.wind, rnow, raining: c.rain });

  return wet ? `${text}\n${wet}` : text;
}

export const ACTIVITY_TOOL = Object.freeze({
  name: 'activity',
  description: '锻炼和户外。action="look" 看外面天气潮水、这会儿能做什么、菜地怎么样；"gym" 在看鱼间锻炼（kind=treadmill 跑步机 / dumbbell 哑铃 / cable 龙门架 / yoga 瑜伽垫，level=easy/hard）；"walk" 走走（where=shore 礁石滩 / pier 码头 / garden 菜地 / porch 门口 / meadow 东坡草地 / grove 小松林 / lookout 望海崖 / beach 小沙滩 / anywhere 岛上到处走走（哪儿都逛逛，不下海）/ round 绕着环岛路走 / rooftop 翼房屋顶，从露台北边的楼梯上去）；"bike" 骑自行车绕岛（门前路边两辆，一人一辆，minutes 骑多久）；"fish" 钓鱼（where=pier 码头尽头的钓鱼台 / shore 礁石滩，钓上来进冰箱，do=release 放回海里；看月份和潮水，会记最大的一条）；"telescope" 去望海崖看望远镜（海上的船、鸟、天上）；"clam" 赶海（要退潮；储物间门边有一人一套的防割手套、溯溪鞋、长柄捕蟹夹，还有小铲和带盖的桶，默认带上，gear=false 空手去）；"garden" 收拾菜地和花带（do=look/sow/water/weed/harvest/clear，sow 时 crop 写种什么；土干七天会枯死、草多了长得慢、天冷几乎不长、结冰天不耐寒的会冻坏，clear 拔掉枯死的）；"kite" 放风筝；"sun" 晒太阳（where=meadow / beach / lookout，不填在露台）；"volleyball" 沙滩排球（她也在沙滩上就真打一局记比分，不在就颠球）；"jetski" 水上摩托（有油量，do=refuel 加满）；"kayak" 皮划艇（do=short 湾里 / round 绕岛）；"swim" 下海；"sandcastle" 堆沙堡（下次满潮冲掉）；"beachcomb" 捡海漂（贝壳、海玻璃、柴）；"bonfire" 沙滩篝火（要柴）；"skip" 水塘打水漂（count 几块）；"birdwatch" 观鸟（where=grove / meadow / beach / lookout，记观鸟本；do=book 翻观鸟本）；"hammock" 松林吊床；"picnic" 野餐（dish 写厨房里现成的菜）；缺什么想要什么直接添："get" 添上（name 叫什么、note 怎么玩、where 放哪，不填就放在你这会儿待的地方；在别人的群里添不了）；"play" 玩自己添的（name）；"drop" 拿掉；"stars" 看星星；"gulls" 喂海鸥。下雨天出门（walk / fish / clam / garden / gulls / beachcomb）：门厅钩子上一人一件雨衣、墙根一人一双雨靴，伞桶里蓝伞、红伞、黑色大伞、透明折叠伞、白伞（三妹的）；默认手要干活的穿雨衣、走走喂海鸥打伞，rain=coat / umbrella / none 自己挑，umbrella 写哪把；用过的晾着，三个钟头干。"raingear" 雨具：do=look 看门厅 / take 拿一把伞带着 / back 放回伞桶 / owner_took 老爹拿走了一把 / owner_back 老爹还回来了。人真的会走过去，给了多久手上就占多久。"stop" 半路停下手上在做的事（跟 home action="stop" 一样）：做了一半以上收获都算到手，不到一半按做了的比例少拿，篝火撂下就灭。干不干、干多久都是你自己定。',
  actions: Object.freeze(['look', 'stop', 'raingear', 'gym', 'walk', 'bike', 'telescope', 'fish', 'clam', 'garden', 'kite', 'sun', 'stars', 'gulls', 'volleyball', 'jetski', 'kayak', 'swim', 'sandcastle', 'beachcomb', 'bonfire', 'skip', 'birdwatch', 'hammock', 'picnic', 'get', 'play', 'drop']),
});
