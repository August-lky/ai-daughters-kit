// 打扫（2026-11-28 老大「全修」那批）：屋子会落灰，住人的屋子一个礼拜不扫就挺明显；扫地拖地用储物间的扫帚拖把，要花真时间。
// home action="clean"（text 写哪间屋，不写就是你在的这间）。扫不扫、什么时候扫她们自己定；看屋子的时候灰多了会说。
import fs from 'node:fs';
import path from 'node:path';
import { HOME_DIR_NAME, HOUSE, roomName, goTo, paceWords, addRoomStuff, settleWhere, homeMoment, roomInText, onStop } from './home.js';
import { setHolding } from './trash.js';

const FILE = '打扫.json';
const DAY = 86_400e3;
// 常待的屋子落灰快（七天落满），别的屋子慢（二十天）；外头不算
const BUSY_ROOMS = new Set(['kitchen', 'living', 'fishRoom', 'sisterRoom', 'sanmeiRoom', 'reading', 'lamp', 'watchRoom', 'hall', 'wc', 'bath']);
const fileOf = (root) => path.join(root, HOME_DIR_NAME, FILE);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const OUTSIDE = new Set(['garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach', 'rooftop', 'terrace', 'porch']);

function load(root, rnow) {
  const s = readJson(fileOf(root), null) || { rooms: {} };

  for (const id of Object.keys(HOUSE.rooms)) if (!OUTSIDE.has(id)) s.rooms[id] ||= { at: rnow - 3 * DAY }; // 第一次：当三天前扫过

  return s;
}

function save(root, s) {
  fs.mkdirSync(path.dirname(fileOf(root)), { recursive: true });
  fs.writeFileSync(`${fileOf(root)}.tmp`, JSON.stringify(s, null, 2));
  fs.renameSync(`${fileOf(root)}.tmp`, fileOf(root));
}

/** 这间屋多脏（0 干净 ～ 1 灰挺厚）。 */
export function dustOf(s, room, rnow) {
  const r = s.rooms?.[room];

  if (!r) return 0;

  return Math.min(1, Math.max(0, rnow - Number(r.at)) / ((BUSY_ROOMS.has(room) ? 7 : 20) * DAY));
}

const dustText = (d) => (d >= 0.9 ? '灰挺厚了，桌面一抹一手灰，地上踩着沙沙的' : d >= 0.55 ? '地上、桌面有点灰了' : '');

/** 扫一间屋。返回一句。 */
/**
 * 2026-11-28 老大「家政间……她们搞卫生手上拿着抹布或者拖把吸尘器啥的」：text 里说怎么打扫就用哪样家伙（家政间里拿）。
 * 擦（抹布+喷雾，擦桌面柜面）、拖（拖把+水桶）、吸（吸尘器）、扫（扫帚簸箕）、掸（鸡毛掸子）各去掉一部分灰；
 * 说「打扫 / 大扫除」或者没说就是整套：吸一遍、拖一遍、擦一遍，干净透了，花的时间也长。
 */
export const CLEAN_WAYS = Object.freeze([
  { re: /擦|抹/, what: '擦桌面柜面', busy: '擦桌子', hold: { what: '抹布和清洁喷雾', kind: 'rag', items: ['rag', 'spray'] }, k: 0.45, base: 6, tools: '抹布和清洁喷雾' },
  { re: /拖/, what: '拖地', busy: '拖地', hold: { what: '拖把', kind: 'mop', items: ['mop', 'bucket'] }, k: 0.55, base: 8, tools: '拖把和水桶' },
  { re: /吸/, what: '吸尘', busy: '吸尘', hold: { what: '吸尘器', kind: 'vacuum', items: ['vacuum'] }, k: 0.55, base: 7, tools: '吸尘器' },
  { re: /扫/, what: '扫地', busy: '扫地', hold: { what: '扫帚', kind: 'broom', items: ['broom'] }, k: 0.45, base: 6, tools: '扫帚和簸箕' },
  { re: /掸/, what: '掸灰', busy: '掸灰', hold: { what: '鸡毛掸子', kind: 'duster', items: ['duster'] }, k: 0.3, base: 4, tools: '鸡毛掸子' },
]);
const FULL = { what: '从里到外打扫一遍', busy: '吸尘', hold: { what: '吸尘器', kind: 'vacuum', items: ['vacuum'] }, k: 1, base: 15, tools: '吸尘器、拖把和抹布' };

export function cleanRoom(root, who, text, { now = Date.now(), skewMs = 0 } = {}) {
  const rnow = now - skewMs;
  const q = String(text || '').trim();
  const here = settleWhere(root, who, now)?.room; // 2026-11-29 按这次的 now 结算（原来 readWhere 按真钟，假时间里会把手上的事提前结掉）
  const room = (Object.hasOwn(HOUSE.rooms, q) ? q : roomInText(q)) || here;

  if (!room || OUTSIDE.has(room)) return '外头不用扫。text 写打扫哪间屋、怎么打扫（擦、拖、吸、扫、掸，不写就是整套）。';

  const way = /打扫|大扫除|收拾/.test(q) || !CLEAN_WAYS.some((w) => w.re.test(q)) ? FULL : CLEAN_WAYS.find((w) => w.re.test(q));
  const s = load(root, rnow), d = dustOf(s, room, rnow);
  const mins = Math.round(way.base + (way === FULL ? 20 : 8) * d);
  let pace = '';

  // 灰去掉一部分：把「上次扫干净」往后挪到相当于剩下那么多灰
  const left = d * (1 - way.k), period = (BUSY_ROOMS.has(room) ? 7 : 20) * DAY;
  // 2026-11-29 老大「一旦开工就不能停了，当然要能让她们从半路停下来」：灰还是开工时先记掉（3D、看屋子马上对得上），
  // 半路撂下（home action="stop"）由 onStop('clean') 按做了几成把没做完那份灰加回去；排着没开始的全加回去
  const tag = { kind: 'clean', room, way: way.what, removedMs: Math.round((d - left) * period) };
  const moment = { kind: 'outdoor', extra: { what: 'clean', minutes: mins, level: way === FULL ? 0.25 : 0.18 } }; // 打扫算活动一阵；交给 goTo，真开始扫才记（排着被撂下就不记）
  let moved = false;

  // 先去家政间拿家伙（就在家政间的话不用走）
  try {
    const mv = goTo(root, who, room, { minutes: mins + 10, why: `拿${way.tools}${way.what}（${roomName(room)}）`, now, auto: true, busy: mins, busyWhat: way.busy, tag, moment });
    moved = true;
    pace = paceWords(mv, mins, way === FULL ? '打扫' : way.busy.slice(0, 1), { now });
    // 2026-11-29：排在后头时 goTo 的 doneAt 是前一件事完的时候，家伙要拿到这件事真开始 + 扫的时长
    setHolding(root, who, { ...way.hold, until: (Number(mv?.startAt) || now) + mins * 60e3 });
  } catch { /* 挪不了就算了 */ }

  s.rooms[room] = { at: rnow - left * period, by: who, way: way.what };
  save(root, s);
  if (!moved) homeMoment(root, who, moment.kind, moment.extra);

  const dirt = d >= 0.55 ? (way === FULL ? '吸出来一大团灰，拖完水都是灰的，' : '灰挺多，') : '本来就不怎么脏，';

  return `${pace}。从家政间拿了${way.tools}，${roomName(room)}${dirt}${way.what}${way === FULL ? '，干净透了' : left >= 0.3 ? `，还有些地方没顾上（换样家伙接着弄就更干净）` : '，干净多了'}。`;
}

/** 做了几成 → 家常话。 */
export function fracWords(frac) {
  const f = Number(frac) || 0;

  return f < 0.15 ? '刚开了个头' : f < 0.4 ? '弄了一小半' : f < 0.6 ? '弄了一半' : f < 0.9 ? '弄了一大半' : '差一点就弄完';
}

// 2026-11-29 撂下打扫：没做完那份灰加回去（「上次扫干净」往前挪回去），回她一句
onStop('clean', (root, who, { tag, frac, started }) => {
  const s = readJson(fileOf(root), null), r = s?.rooms?.[tag?.room];

  if (!r) return '';

  const back = (started ? 1 - frac : 1) * (Number(tag.removedMs) || 0);

  if (back > 0) { r.at = Number(r.at) - back; save(root, s); }

  return started ? `${roomName(tag.room)}${tag.way}${fracWords(frac)}，没弄到的地方灰还在。` : `${roomName(tag.room)}还没开始${tag.way}，灰照旧。`;
});

// 屋里「现在这儿放着」：灰多了说一句
addRoomStuff((root, roomId, nowMs) => {
  try {
    const skew = Number(readJson(path.join(root, 'state', 'clock-skew.json'), {})?.skewMs) || 0;
    const s = readJson(fileOf(root), null);

    if (!s) return [];

    const t = dustText(dustOf(s, roomId, nowMs - skew));

    return t ? [`${t}（home action="clean" 打扫）`] : [];
  } catch { return []; }
});

/** 起头用：建档（每间屋当三天前扫过）。 */
export function seedChores(root, rnow) {
  if (!fs.existsSync(fileOf(root))) save(root, load(root, rnow));
}

/**
 * 2026-11-28 老大「产生垃圾或者家里太久没搞卫生，3D 家里要乱糟糟的」：每间屋乱到什么程度（0～1）。
 * 灰（落了几天）+ 屋里的垃圾袋和垃圾味 + 桶满出来 + 厨房水槽堆的碗、长桌上放坏的菜。
 */
export function messSnapshot(root, rnow, trash = null) {
  const s = readJson(fileOf(root), null) || { rooms: {} };
  const out = {};
  const k = readJson(path.join(root, HOME_DIR_NAME, '厨房.json'), {});
  const sink = Array.isArray(k.sink) ? k.sink.length : 0;
  const bags = trash?.bags || [], bins = trash?.bins || {};

  for (const id of Object.keys(HOUSE.rooms)) {
    if (OUTSIDE.has(id)) continue;

    let m = 0.7 * dustOf(s, id, rnow);
    const here = bags.filter((g) => g.room === id);

    m += 0.12 * here.length + 0.3 * Math.max(0, ...here.map((g) => Number(g.smell) || 0));

    for (const b of Object.values(bins)) if (b.room === id) m += (b.overflow ? 0.35 : 0) + 0.25 * (Number(b.smell) || 0);

    if (id === 'kitchen') m += Math.min(0.35, sink * 0.04);

    out[id] = Math.round(Math.min(1, m) * 100) / 100;
  }

  return out;
}
