// 鼻子器官（2026-11-05 老大点头：五感里只有嗅觉什么都没有）。
//
// 每分钟算一遍「她现在闻到什么」，四个来处：
//   1. 在哪间屋：屋子的固定陈设（src/home.js 的 HOUSE）带的味道——灯室、值班室的煤油，读书层的旧纸，看鱼间的海藻潮气，洗衣间的肥皂……
//   2. 厨房和茶：跟舌头接同一个口——舌头每尝一口往 共享/味道/尝过-<谁>.jsonl 记的那行里有香气（aroma.notes），
//      鼻子读两个人的这份：做饭、泡茶的香从厨房 / 客厅矮桌往别的屋飘，隔得越远越淡（隔一层楼剩一成多），二十分钟淡一半；
//      她自己刚吃进嘴的那口，香从后鼻腔上来（嘴里的香），几分钟就过去。吃的香用的是舌头那份名字（AROMAS），两边共用一份气味词。
//   3. 天气：共享/家/天气.json（桥接每分钟存一份）——海风（风越大越浓，屋里只漏进来一点）、下雨的土腥味、要下雨时的潮土味、潮气、晴天露台上晒着的被子。
//   4. 对方身上：刚被抱、靠着、亲了一下（共享/家/触碰.jsonl），闻到对方身上的味道——只拿查得到的事实：对方刚做过 / 吃过 / 泡过的东西的香，
//      对方刚在外面吹的海风。她们自己身上本来是什么味道，设定里没有，先不写。
// 闻久了会淡（嗅觉适应）：同一个味道一直在，几分钟就淡到三成左右；没了以后几分钟恢复，换间屋就又能闻出来。睡着了鼻子还在，只是淡得多。
//
// 影子期：结果只记进 共享/鼻子/闻-<who>.jsonl（什么味、多浓、从哪来），不进提示、不改她看到的、不调模型。
// 所有系数都是看着常识定的，11-14 跟身体核心一起校准。
import fs from 'node:fs';
import path from 'node:path';
import { AROMAS, tastingFile } from '../tongue.js';
import { HOUSE, HOME_DIR_NAME, readWhere } from '../home.js';
import { DAY, appendRow, bjDayStart, clamp01, num, readRows } from './organ-log.js';

export const NOSE_VERSION = 1;
export const noseLogFile = (root, who) => path.join(root, '共享', '鼻子', `闻-${who}.jsonl`);

// 屋里屋外的味道（吃的香不在这里，用舌头那份 AROMAS）
export const ENV_ODORS = Object.freeze(['海风', '土腥', '潮气', '太阳晒过', '煤油', '旧纸', '木头烟', '肥皂', '机油', '海藻', '青草', '松脂']);
export const ODORS = Object.freeze([...AROMAS, ...ENV_ODORS]);
// 算室外的屋（跟身体核心一样：门廊、露台、外廊）
export const OUTDOOR_ROOMS = Object.freeze(['porch', 'terrace', 'gallery', 'garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach']);

// 屋子固定陈设带的味道（0–10，跟舌头的香一个尺度）。照 HOUSE 里写的摆设来：
export const ROOM_SMELLS = Object.freeze({
  lamp: { 煤油: 2 },                        // 灯和透镜
  watchRoom: { 煤油: 2.5 },                 // 给灯上发条的机关、灯油和工具
  gallery: { 煤油: 0.4 },                   // 绕着灯室，灯室门口带出来一点
  reading: { 旧纸: 3 },                     // 一圈书架，谱和书混着摆
  storage: { 旧纸: 1, 机油: 1 },            // 装谱的箱子、灯塔的备用零件和工具
  kitchen: { 酱: 0.8, 辛香: 0.6, 谷: 0.4, 茶: 0.3 }, // 调料、米缸、茶柜
  living: { 茶: 0.4 },                      // 弧形矮桌，喝茶的地方
  fishroom: { 海藻: 2, 潮气: 2 },           // 塔底，泡在海面下
  bath: { 肥皂: 1.5 },
  laundry: { 肥皂: 2 },
  garden: { 土腥: 2, 青草: 1.5 },
  meadow: { 青草: 2 },
  grove: { 松脂: 3 },
  beach: { 海藻: 1 },
});
const FIRE_BELOW_C = 15; // 外面低于 15 度，客厅壁炉生着（假设，校准时看）

// 碰法 → 离得多近（闻得到对方身上的几成）
const CLOSE = Object.freeze({ hug: 1, carry: 1, lean: 0.9, kiss_cheek: 0.9, kiss_forehead: 0.9, hold_hand: 0.4, pat_head: 0.4, ruarua_tail: 0.6, ruarua_wings: 0.6, poke: 0.3 });
const FOOD_SOURCE = Object.freeze({ 'cook-taste': ['kitchen', 1], eat: ['kitchen', 0.5], tea: ['living', 0.7] }); // 哪间屋飘出来、多浓
const FOOD_HALF_MS = 20 * 60e3;
const MOUTH_HALF_MS = 3 * 60e3;
const PERSON_MS = 10 * 60e3;
const ADAPT_MAX = 0.7, ADAPT_ON_MS = 4 * 60e3, ADAPT_OFF_MS = 3 * 60e3;
const ASLEEP_FELT = 0.3;
export const FELT_MIN = 0.3; // 低于这个算闻不出来
const HEARTBEAT_MS = 10 * 60e3;

const floorOf = (room) => HOUSE.rooms[room]?.floor ?? 1;
const halfLife = (age, half) => (age < 0 ? 1 : 0.5 ** (age / half));

/** 从 a 屋飘到 b 屋还剩几成（同屋 1，同层 0.35，隔一层 0.12，隔两层 0.05，再远 0.02；室外跟屋里之间按隔着门算 0.15）。 */
export function driftBetween(a, b) {
  if (!a || !b) return 0;

  if (a === b) return 1;

  if (OUTDOOR_ROOMS.includes(a) !== OUTDOOR_ROOMS.includes(b)) return 0.15;

  const d = Math.abs(floorOf(a) - floorOf(b));

  return [0.35, 0.12, 0.05][d] ?? 0.02;
}

/** 天气 → 屋外 / 屋里的味道。weather：共享/家/天气.json 那份；三个小时没更新就不算。 */
export function weatherSmells(weather, { outdoors = false, room = '', now = Date.now() } = {}) {
  const w = weather && now - num(weather.at, now) < 3 * 3600e3 ? weather : null;

  if (!w) return {};

  const out = {};
  const inside = (x) => (outdoors ? x : x * 0.12); // 屋里只从窗缝漏进来一点（2026-11-10 全屋新风：0.25 → 0.12，海风和潮气大多滤掉了）
  const wind = clamp01(num(w.windLevel) / 6);

  if (room !== 'fishroom') out.海风 = inside(2 + 6 * wind);

  if (w.rain) { out.土腥 = inside(4); out.潮气 = inside(2); } else if (num(w.rainProb) >= 60) out.土腥 = inside(1.5); // 要下雨了的潮土味

  if (num(w.humidity) >= 85) out.潮气 = Math.max(out.潮气 || 0, inside(1.5));

  if (w.sunny && w.isDay && !w.rain && room === 'terrace') out.太阳晒过 = 2; // 晾被子的绳子


  return out;
}

/** 客厅壁炉：外面冷（低于 15 度）就当生着火，木头烟从客厅往别的屋飘；室外闻不到。天气读不到就当没生。 */
export function fireSmoke(weather, room, now = Date.now()) {
  const fresh = weather && now - num(weather.at, now) < 3 * 3600e3;

  if (!fresh || OUTDOOR_ROOMS.includes(room) || num(weather.tempC, 20) >= FIRE_BELOW_C) return 0;

  return 2 * driftBetween('living', room);
}

/**
 * 纯函数：她此刻鼻子前面有哪些味道（还没算适应）。返回 { odor: { conc, from: [{ src, conc }] } }。
 * room：她在哪间屋；tastings：{ fish: [舌头的行], sister: [...] }；touches：触碰.jsonl 的行；whereOf(who) 给对方在哪。
 */
export function smellsAround({ who, room, weather = null, tastings = {}, touches = [], whereOf = () => null, now = Date.now() }) {
  const acc = {};
  const add = (odor, conc, src) => {
    if (conc <= 0.01 || !Number.isFinite(conc)) return;

    const a = (acc[odor] ||= { conc: 0, from: [] });
    a.conc += conc;
    a.from.push({ src, conc });
  };

  for (const [o, c] of Object.entries(ROOM_SMELLS[room] || {})) add(o, c, `room:${room}`);

  for (const [o, c] of Object.entries(weatherSmells(weather, { outdoors: OUTDOOR_ROOMS.includes(room), room, now }))) add(o, c, 'weather');

  add('木头烟', fireSmoke(weather, room, now), 'fire');

  for (const [person, rows] of Object.entries(tastings)) for (const r of rows || []) foodSmells(r, { mine: person === who, room, now, add });

  for (const t of touches) personSmells(t, { who, tastings, whereOf, now, add });

  return acc;
}

/** 舌头的一行（做饭 / 吃 / 喝茶）→ 飘到她这屋的香；她自己刚吃进嘴的那口，香从后鼻腔上来。 */
function foodSmells(r, { mine, room, now, add }) {
  const notes = Object.entries(r?.aroma?.notes || {});
  const [srcRoom, k] = FOOD_SOURCE[r?.kind] || ['kitchen', 0.5];
  const age = now - num(r?.at);
  const drift = halfLife(age, FOOD_HALF_MS) * k * driftBetween(srcRoom, room);
  const dish = String(r?.what || '').slice(0, 12);

  for (const [o, c] of notes) add(o, num(c) * drift, `food:${dish}`);

  if (!mine || (r.kind !== 'eat' && r.kind !== 'tea') || age >= 6 * MOUTH_HALF_MS) return;

  for (const [o, c] of notes) add(o, 0.8 * num(c) * halfLife(age, MOUTH_HALF_MS), 'mouth');
}

/** 刚凑近过的人（触碰.jsonl 的一行）→ 她身上查得到的味道：一小时内做过 / 吃过的香，刚在外面吹的海风。 */
function personSmells(t, { who, tastings, whereOf, now, add }) {
  const near = CLOSE[t?.kind];
  let other = '';

  if (t?.to === who) other = t.from;
  else if (t?.from === who) other = t.to;

  const age = now - num(t?.at);

  if (!near || !other || other === who || age > PERSON_MS || age < 0) return;

  const fade = near * (1 - age / PERSON_MS);

  for (const r of tastings[other] || []) {
    if (now - num(r.at) > 3600e3) continue;

    for (const [o, c] of Object.entries(r?.aroma?.notes || {})) add(o, 0.25 * num(c) * fade, `person:${other}`);
  }

  if (OUTDOOR_ROOMS.includes(whereOf(other)?.room)) add('海风', 1.2 * fade, `person:${other}`);
}

/** 嗅觉适应一步：present 是此刻有的味道 { odor: conc }，adapt 是上一拍的适应度 { odor: 0–0.7 }。返回新的 adapt。 */
export function adaptStep(adapt, present, dtMs) {
  const next = {};
  const on = 1 - Math.exp(-dtMs / ADAPT_ON_MS), off = Math.exp(-dtMs / ADAPT_OFF_MS);

  for (const o of new Set([...Object.keys(adapt), ...Object.keys(present)])) {
    const a = num(adapt[o]);
    const v = present[o] > 0.3 ? a + (ADAPT_MAX - a) * on : a * off;

    if (v > 0.01) next[o] = Math.round(v * 1000) / 1000;
  }

  return next;
}

const r1 = (x) => Math.round(x * 10) / 10;

/**
 * 一个人的鼻子（影子）。tick() 每分钟一次：读她在哪、天气、两人的舌头记录、触碰，算闻到什么，变了（或者十分钟一次）记一行。
 * isAsleep () => 睡着没。绝不抛（出错走 onError）。
 */
export function createNose({ root, who, isAsleep = () => false, now = () => Date.now(), onError = () => {}, readers = {} } = {}) {
  const read = {
    where: (w) => readWhere(root, w),
    weather: () => readJson(path.join(root, HOME_DIR_NAME, '天气.json')),
    tastings: (w, since) => readRows(tastingFile(root, w), { since, max: 300 }),
    touches: (since) => readRows(path.join(root, HOME_DIR_NAME, '触碰.jsonl'), { since, max: 200 }),
    ...readers,
  };
  let adapt = {};
  let last = { at: 0, logged: 0, sig: '', felt: new Set() };

  function tick() {
    try {
      const t = now();
      const me = read.where(who) || {};
      const room = HOUSE.rooms[me.room] ? me.room : 'living';
      const asleep = Boolean(isAsleep());
      const around = smellsAround({
        who, room, now: t, weather: read.weather(),
        tastings: { fish: read.tastings('fish', t - 90 * 60e3), sister: read.tastings('sister', t - 90 * 60e3) },
        touches: read.touches(t - PERSON_MS), whereOf: read.where,
      });
      const present = Object.fromEntries(Object.entries(around).map(([o, v]) => [o, v.conc]));
      // 先按上一拍的适应度闻（刚进门那一下是满的），再把这一分钟的适应记上；离开了的味道这一分钟里在恢复
      const before = adaptStep(adapt, {}, 0);
      adapt = adaptStep(adapt, present, last.at ? Math.min(10 * 60e3, t - last.at) : 0);
      const smells = Object.entries(around)
        .map(([odor, v]) => ({ odor, conc: r1(Math.min(10, v.conc)), felt: r1(Math.min(10, v.conc) * (1 - num(before[odor])) * (asleep ? ASLEEP_FELT : 1)), from: [...new Set(v.from.sort((a, b) => b.conc - a.conc).map((f) => f.src))].slice(0, 3) }))
        .filter((s) => s.conc >= FELT_MIN)
        .sort((a, b) => b.felt - a.felt);
      const felt = new Set(smells.filter((s) => s.felt >= FELT_MIN).map((s) => s.odor));
      const onset = [...felt].filter((o) => !last.felt.has(o));
      const gone = [...last.felt].filter((o) => !felt.has(o));
      const sig = `${room}|${asleep}|${smells.filter((x) => felt.has(x.odor)).map((x) => `${x.odor}<${x.from.join('+')}`).sort().join(',')}`;
      let row = null;

      if (sig !== last.sig || t - last.logged >= HEARTBEAT_MS) {
        row = appendRow(noseLogFile(root, who), { v: NOSE_VERSION, at: t, who, room, outdoors: OUTDOOR_ROOMS.includes(room), asleep, smells, onset, gone });
        last.logged = t;
      }

      last = { ...last, at: t, sig, felt };

      return row;
    } catch (error) { onError(error);

 return null; }
  }

  return { tick, get adapt() { return { ...adapt }; } };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

/** 两边进程起的时候调：每分钟一拍（定时器不拖住进程退出）。enabled=false 不起。返回 { tick, stop } 或 null。 */
export function startNoseShadow({ root, who, isAsleep, enabled = true, intervalMs = 60e3, onError = () => {} } = {}) {
  if (enabled === false || !root || !who) return null;

  try {
    const nose = createNose({ root, who, isAsleep, onError });
    const timer = setInterval(() => nose.tick(), intervalMs);
    timer.unref?.();
    nose.tick();

    return { tick: nose.tick, stop: () => clearInterval(timer) };
  } catch (error) { onError(error);

 return null; }
}

// ── 给控制台 / 人体页 ────────────────────────────────────────────────────────
/** 鼻子现在的样子：最近一行（闻到什么、多浓、从哪来、哪些闻久了淡了），今天闻到过几种味道、各从哪来。 */
export function noseOrgan(root, who, { now = Date.now(), n = 10 } = {}) {
  const rows = readRows(noseLogFile(root, who), { since: now - DAY });

  if (rows.length === 0) return { ok: false, missing: true, shadow: true, reason: '还没有数据（刚接上，重启后开始记）', recent: [] };

  const lastRow = rows.at(-1);
  const today = rows.filter((r) => r.at >= bjDayStart(now));
  const kinds = {};

  for (const r of today) for (const s of r.smells || []) if (s.felt >= FELT_MIN) kinds[s.odor] = Math.max(kinds[s.odor] || 0, s.felt);

  return {
    ok: true, shadow: true, who, stale: now - lastRow.at > 15 * 60e3,
    now: { at: lastRow.at, room: lastRow.room, outdoors: lastRow.outdoors, asleep: lastRow.asleep, smells: lastRow.smells || [] },
    today: { kinds: Object.keys(kinds).length, strongest: Object.entries(kinds).sort((a, b) => b[1] - a[1]).slice(0, 5).map(([odor, felt]) => ({ odor, felt })) },
    recent: rows.filter((r) => (r.onset || []).length > 0).slice(-n).reverse().map((r) => ({ at: r.at, room: r.room, onset: r.onset })),
  };
}
