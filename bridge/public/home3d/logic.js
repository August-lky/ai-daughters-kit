// 3D 家：场景里「什么时候、在哪、亮不亮」的纯计算（不依赖 Three.js，scripts/test-home3d.mjs 测）。
// 所有会动的东西都从 /api/daughters/home 的数据来：潮（tide）、天（sky：太阳月亮星星，src/sky.js 算的真方位）、
// 天气（weather，桥接每分钟存的 共享/家/天气.json）、海上的事（events，src/home.js 每小时抽的那一批）、她们在哪（where）。
// 坐标：x 朝东、z 朝南、y 朝上，单位米。灯塔中心在原点，石台基顶面在 y = BASE_Y。

import { HILL, OUTDOOR_SPOTS, PIER, groundY, shoreInfo, FISH_DECK, ROOF_STAIR } from './terrain.js';
import { THROUGH, outsideSounds, soundsAt } from './ambient.js';
import { OUTDOOR_POINTS, SHREDDER } from './park.js';
import { HOUCHAO, TERRAIN } from './houchao-data.js';

export const BASE_Y = 2.2;
export const TIDE_AMP = 1.4; // 潮差的一半（米）：level 1 满潮、-1 干潮

/**
 * 布局：照第四版平面（海在南、门朝南、北边两层的翼房、厨房在东）。
 * 2026-11-05 她俩定了厨房：一楼东边那一间，灶台冲着日出（朝东）。第五版立面把厨房画在南边，以这个为准（共享/家/立面-第五版.说明.md）。
 * 一层 3.1 米高：二层地面跟厨房屋顶的露台一样平，读书层东门一出去就是露台。
 */
// 2026-11-08 老大：室内太小，整座房子放大约 1.4 倍（层高基本不变，小人不变），细节放得下。房间、门窗、家具的位置都在 plan.js。
/** 2026-11-10 老大：灯塔拉大，屋里宽敞些。房子、院子、岛的水平尺寸都乘这个（家具、门窗宽、层高不变）。想调就改这一个数，再重渲拍照参考图。 */
export const HOUSE_SCALE = 1.3;
const hs = (v) => Math.round(v * HOUSE_SCALE * 1000) / 1000;
/** 2026-11-10 老大：塔不放大，只放大塔外住人的房子。翼房以塔北边（-5.75）为基准往北放，厨房和老爹屋以塔东边（5.75）为基准往东放。 */
export const wingZ = (z) => Math.round((-5.75 + (z + 5.75) * HOUSE_SCALE) * 1000) / 1000;
export const kitchenX = (x) => Math.round((5.75 + (x - 5.75) * HOUSE_SCALE) * 1000) / 1000;
const FLOORS = Object.freeze({ 0: -4.2, 1: BASE_Y + 0.6, 2: BASE_Y + 4.2, 3: BASE_Y + 12, 4: BASE_Y + 18.9 });
/** 放大之前的设计尺寸（plan-design.js 用）。 */
export const DESIGN_LAYOUT = Object.freeze({ tower: Object.freeze({ r0: 5.8, r1: 4.1, y0: BASE_Y + 0.5, h: 18, blueH: 3.6 }), kitchen: 'east', stoveFaces: 90, floors: FLOORS });
export const LAYOUT = Object.freeze({
  tower: Object.freeze({ r0: 5.8, r1: 4.1, y0: BASE_Y + 0.5, h: 18, blueH: 3.6 }),
  kitchen: 'east',
  stoveFaces: 90, // 灶台冲着日出
  floors: FLOORS
});

/** 塔身在高度 y 处的半径。 */
export function towerRadius(y, layout = LAYOUT) {
  const t = layout.tower;

  return Math.round((t.r0 + (t.r1 - t.r0) * Math.max(0, Math.min(1, (y - BASE_Y) / (t.y0 - BASE_Y + t.h)))) * 1000) / 1000;
}

/** 方位角（0 北、90 东）+ 高度角（度）→ 单位方向 [x, y, z]。 */
export function dirOf(azDeg, altDeg) {
  const az = (azDeg * Math.PI) / 180, alt = (altDeg * Math.PI) / 180;

  return [Math.sin(az) * Math.cos(alt), Math.sin(alt), -Math.cos(az) * Math.cos(alt)].map((v) => Math.round(v * 1e6) / 1e6);
}

/** 海面高度：潮 level（-1～1）→ 米。 */
export const seaLevel = (tideLevel) => (Number.isFinite(Number(tideLevel)) ? Math.max(-1, Math.min(1, Number(tideLevel))) : 0) * TIDE_AMP;

/**
 * 天气 → 场景用的几个开关。优先用原始天气（weather：code、rain、cloudPct、windLevel、precipMm），
 * 没有就从 sky.weather 那几句话里认（桥接没重启前接口里还没带原始天气）。
 */
export function weatherFlags(snap = {}) {
  const w = snap.weather || {};
  const sw = snap.sky?.weather || {};
  const text = String(w.text || sw.text || '');
  const code = Number(w.code);
  const num = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Number(v));
  let cloud = num(w.cloudPct);

  if (cloud == null) { const m = /云量\s*(\d+)%/.exec(String(sw.cloud || '')); cloud = m ? Number(m[1]) : (/阴/.test(text) ? 90 : /多云/.test(text) ? 60 : /晴/.test(text) ? 10 : 30); }

  let wind = num(w.windLevel);

  if (wind == null) { const m = /(\d+)\s*级/.exec(String(sw.wind || '')); wind = m ? Number(m[1]) : 2; }

  const fog = code === 45 || code === 48 || /雾/.test(text);
  const rain = Boolean(w.rain) || /雨/.test(text);
  const snow = /雪/.test(text);
  const heavy = (num(w.precipMm) ?? 0) >= 4 || /大雨|暴雨/.test(text);

  return { text, cloud: Math.max(0, Math.min(100, cloud)), wind: Math.max(0, Math.min(12, wind)), fog, rain: rain && !snow, snow, heavy, blocked: Boolean(snap.sky?.cloud?.blocked) };
}

/** 浪有多大（0～1）：风级、坏天气；冬天海上本来就大一点。 */
export function waveStrength(flags) {
  const w = Math.min(1, flags.wind / 7);

  return Math.round(Math.min(1, 0.15 + w * 0.7 + (flags.rain ? 0.1 : 0) + (flags.heavy ? 0.15 : 0)) * 100) / 100;
}

// 「闪·闪——停」：一下姐姐一下妹妹，然后停。一轮 5 秒。
export const FLASH = Object.freeze({ period: 5, flashes: Object.freeze([[0, 0.45], [1.05, 0.45]]) });
/** 灯此刻亮度（0～1）。t：秒。 */
export function flashAt(t) {
  const x = ((t % FLASH.period) + FLASH.period) % FLASH.period;

  for (const [s, len] of FLASH.flashes) {
    if (x >= s && x < s + len) { const u = (x - s) / len;

 return Math.round(Math.sin(u * Math.PI) * 1000) / 1000; }
  }

  return 0;
}

/** 灯光只往海面上照：朝向（方位角，度）落在这个范围才画光柱。海在南、西、东南（东北是花鸟岛，正北是翼房和礁石）。 */
export const BEAM_SEA = Object.freeze([[95, 330]]);
export const beamOverSea = (azDeg) => { const a = ((azDeg % 360) + 360) % 360;

 return BEAM_SEA.some(([lo, hi]) => a >= lo && a <= hi); };

/** 转到海面边上慢慢收：范围里面是 1，离边 BEAM_EDGE 度以内渐变到 0，不会一下子没了。 */
const BEAM_EDGE = 14;
export function beamSeaFade(azDeg) {
  const a = ((azDeg % 360) + 360) % 360;

  for (const [lo, hi] of BEAM_SEA) {
    if (a < lo || a > hi) continue;

    const u = Math.min(1, Math.min(a - lo, hi - a) / BEAM_EDGE);

    return u * u * (3 - 2 * u);
  }

  return 0;
}

/** 灯亮着时光柱的亮度（0～1）：一直有光，才看得出在转；「闪·闪」那两下更亮。t：秒。 */
export const BEAM_BASE = 0.62;
export const beamPowerAt = (t) => BEAM_BASE + (1 - BEAM_BASE) * flashAt(t);

// ── 海上的事 → 场景里的东西 ───────────────────────────────────────────────
// 每条事件是 src/home.js 在那个钟头里抽中的一句（kind + text + at）。按句子认出是哪样东西、在场景里待多久（分钟）。
// 认不出的（比如看鱼间窗外的鱼，外面看不见）就不画。
const EVENT_MODELS = [
  { re: /集装箱船/, model: 'container', mins: 45 },
  { re: /大船亮着灯/, model: 'bigShipNight', mins: 50 },
  { re: /客轮/, model: 'ferry', mins: 30 },
  { re: /渔火/, model: 'fishingLights', mins: 180 },
  { re: /小渔船回港/, model: 'fishingBoats', mins: 35 },
  { re: /油轮.*下了锚/, model: 'tanker', mins: 360 },
  { re: /引航船/, model: 'pilot', mins: 25 },
  { re: /海鸥落在外廊栏杆/, model: 'gullOnRail', mins: 20 },
  { re: /候鸟/, model: 'geese', mins: 8 },
  { re: /鸬鹚/, model: 'cormorants', mins: 15 },
  { re: /迷路的小鸟/, model: 'lostBird', mins: 10 },
  { re: /江豚/, model: 'porpoise', mins: 12 },
  { re: /流星/, model: 'meteor', mins: 2 },
  { re: /彩虹/, model: 'rainbow', mins: 40 },
  { re: /补给船/, model: 'supplyBoat', mins: 120 },
  { re: /民宿亮起/, model: 'innLights', mins: 0 }, // 亮到夜里 11 点（见 activeEvents）
  { re: /晒鱼鲞/, model: 'fishRacks', mins: 300 },
  { re: /浪一阵一阵拍在礁石/, model: 'surf', mins: 60 },
  { re: /雾笛/, model: 'foghorn', mins: 60 },
  { re: /外廊的椅子得搬进值班室/, model: 'chairsIn', mins: 360 }, // 风一般刮半天；这段时间外廊没椅子，值班室靠墙放着
  { re: /看鱼间窗外|看鱼间的圆窗|贴着圆窗|看鱼间的全景窗|贴着全景窗/, model: 'fishWindow', mins: 20 } // 只有剖开看鱼间才看得见
];
/** 看鱼间窗外这回是什么：群游的小黄鱼、竖着漂的带鱼、海蜇、鲳鱼。 */
export function fishKindOf(text) {
  const t = String(text || '');

  return /小黄鱼/.test(t) ? 'shoal' : /带鱼/.test(t) ? 'ribbon' : /海蜇/.test(t) ? 'jelly' : /鲳鱼/.test(t) ? 'pomfret' : '';
}

export const EVENT_MODEL_NAMES = Object.freeze(EVENT_MODELS.map((e) => e.model));

/** 一句事件认成哪样东西：{ model, mins } 或 null。 */
export function modelOfEvent(text) {
  const e = EVENT_MODELS.find((x) => x.re.test(String(text || '')));

  return e ? { model: e.model, mins: e.mins } : null;
}

const BJ = 8 * 3600e3;
const bjHourOf = (ms) => ((((ms + BJ) / 3600e3) % 24) + 24) % 24;

/**
 * 此刻场景里该有的东西：[{ model, text, at, progress(0～1), key }]。
 * nowReal：真实时间（毫秒）。事件还没到点的不算；过了时长的不算。同一样东西出现几次，各算各的（key 不同）。
 */
export function activeEvents(events, nowReal) {
  const out = [];

  for (const ev of Array.isArray(events) ? events : []) {
    const m = modelOfEvent(ev?.text);
    const at = Number(ev?.at);

    if (!m || !Number.isFinite(at) || at > nowReal) continue;

    let end = at + m.mins * 60e3;

    // 民宿的灯：傍晚亮的亮到夜里 11 点；后半夜到天亮前亮的，天亮（7 点）就算完，不留到第二天下午
    if (m.model === 'innLights') { const h = bjHourOf(at); end = at + Math.max(0, (h < 12 ? 7 : 23) - h) * 3600e3; }

    if (nowReal >= end) continue;

    out.push({ model: m.model, text: ev.text, at, progress: Math.round(((nowReal - at) / (end - at)) * 1000) / 1000, key: `${m.model}:${at}` });
  }

  return out;
}

/** 航道上的路线（起点 → 终点，米）。门前（南边）过的大船往西去长江口、往西南去洋山。 */
export const ROUTES = Object.freeze({
  container: Object.freeze([[900, -2, 520], [-1100, -2, 760]]),
  bigShipNight: Object.freeze([[1000, -2, 380], [-1200, -2, 300]]),
  ferry: Object.freeze([[-600, -2, 260], [700, -2, 420]]),
  fishingBoats: Object.freeze([[-300, -2, 800], [160, -2, -60]]),
  pilot: Object.freeze([[90, -2, 140], [700, -2, 520]]),
  supplyBoat: Object.freeze([[-260, -2, 420], [hs(-46), -2, hs(6)]]),
  cormorants: Object.freeze([[-260, 3, 190], [280, 3, 150]]),
  geese: Object.freeze([[-200, 80, -500], [200, 70, 700]])
});

/** 路线上 progress 处的位置和朝向（方位角，度）。补给船、回港的渔船：先开过来，到了就停着。 */
export function along(route, progress, { arriveBy = 1 } = {}) {
  const t = Math.max(0, Math.min(1, progress / arriveBy));
  const [a, b] = route;
  const p = a.map((v, k) => Math.round((v + (b[k] - v) * t) * 100) / 100);
  const head = (Math.atan2(b[0] - a[0], -(b[2] - a[2])) * 180) / Math.PI;

  return { p, head: Math.round(((head % 360) + 360) % 360) };
}

// ── 她们在哪 ─────────────────────────────────────────────────────────────
/** 屋子 → 在塔的哪儿：外面看得见的（灯室玻璃里、外廊、露台、门廊）给出站的位置；屋里的给楼层，只挂个名牌。 */
export const ROOM_SPOTS = {
  lamp: { see: true, at: [0.5, LAYOUT.floors[4] + 0.8, 1.75], face: 180, through: 'glass' }, // 2026-11-10：灯室矮墙在模型里是实心的，比外廊高 0.78，人要站在上沿，不然半截埋进去
  gallery: { see: true, at: [-1.5, LAYOUT.floors[4], 3.9], face: 180 },
  terrace: { see: true, at: [9.15, LAYOUT.floors[2], 2.6], face: 180 }, // 2026-11-10：原来这个点在小圆桌里，挪到南边栏杆旁
  porch: { see: true, at: [0.7, BASE_Y + 0.5, 7.5], face: 180 },
  rooftop: { see: true, at: [ROOF_STAIR.spot[0], LAYOUT.floors[2] + 3.4, ROOF_STAIR.spot[1]], face: 180 }, // 2026-11-10 翼房屋顶
  // 2026-11-10 外面能去的地方（walk.js 的路网通到这儿）
  garden: { see: true, at: [6.05, 2.18, 9.36], face: 90 }, // 菜地西头，朝着几垄地
  pier: { see: true, at: [PIER.x0 - 19, 1.72, PIER.z + 0.6], face: 180 }, // 码头边，朝南垂钓
  ...Object.fromEntries(Object.entries(OUTDOOR_SPOTS).map(([room, [, x, z, face]]) => [room, { see: true, at: [x, Math.round((groundY(x, z) + 0.1) * 100) / 100, z], face }])), // 岛上的地方（terrain.js）
};

/** 天台上晾的东西长什么样（名字认）。 */
export function clothKindOf(name) {
  const n = String(name || '');

  for (const [re, kind] of [[/[被褥毯]|床单/, 'big'], [/袜/, 'socks'], [/内衣|内裤|胸/, 'small'], [/连衣裙|女仆裙|长裙/, 'dress'], [/裙/, 'skirt'], [/短裤/, 'shorts'], [/裤/, 'pants'], [/毛巾|浴巾|枕/, 'towel'], [/外套|毛衣|卫衣|衬衫|睡衣|打底|长袖|大衣|羽绒|运动服|羊羔绒/, 'longTop']]) if (re.test(n)) return kind;

  return 'top';
}

/**
 * 灯室里的一对躺椅（2026-11-12，零件在 scene-parts.js 的 lampRoomParts）。透镜转起来半径 1.3 米，躺椅只能顺着玻璃摆：
 * 西边两把一前一后都朝着南边的海，橘的姐姐在前（方位角 222）、蓝的妹妹在后（302），中间（262）一张小圆几。
 */
export const LAMP_RECLINE = Object.freeze({ r: 2, sister: 222, fish: 302, table: 262, tableR: 2.2, out: 12 });
/** 12-16 三妹在灯室的白懒人沙发：东南边贴着玻璃、扫地机座南边，离梯子口到外廊门那条路 0.3 米多。 */
export const LAMP_BEANBAG = Object.freeze((() => { const az = 140, r = 2.28, a = (az * Math.PI) / 180, r3 = (v) => Math.round(v * 1000) / 1000;

  return { az, r, x: r3(Math.sin(a) * r), z: r3(-Math.cos(a) * r), size: 0.32 }; })());
export const lampSeatOf = (who) => { const az = LAMP_RECLINE[who], a = (az * Math.PI) / 180, r2 = (v) => Math.round(v * 1000) / 1000;

  return [r2(Math.sin(a) * LAMP_RECLINE.r), r2(-Math.cos(a) * LAMP_RECLINE.r), (az - 90 + LAMP_RECLINE.out + 360) % 360]; };

/**
 * 灯室的迷你躺床（2026-11-19 老大：姐姐在灯室睡觉都直接躺地上）：北边贴着玻璃，在妹妹那把躺椅（302，放倒了脚托伸到约 328）和梯子口（约 32）中间，床 1.6 米长刚好躺下一个人（立牌 1.5 米），
 * 顺着玻璃横着摆，枕头在西头、脚朝东（face 是脚朝的方位角，3D 里人照这个方向平躺）。len、wid 是床的长宽，top 是床垫面离灯室地面多高。
 */
export const LAMP_BED = Object.freeze((() => { const az = 357, r = 2.15, a = (az * Math.PI) / 180, r3 = (v) => Math.round(v * 1000) / 1000;

  return { az, r, x: r3(Math.sin(a) * r), z: r3(-Math.cos(a) * r), face: (az + 90) % 360, len: 1.6, wid: 0.56, top: 0.46 }; })());

/** 躺在小躺床上时人站的那个点：立牌平躺时整个人的中点在这点往头那边 0.15（people.js），往脚那边挪 0.15 人就落在床当中。 */
const lampBedLie = () => { const a = (LAMP_BED.face * Math.PI) / 180, k = 0.15, r3 = (v) => Math.round(v * 1000) / 1000;

  return [r3(LAMP_BED.x + Math.sin(a) * k), r3(LAMP_BED.z - Math.cos(a) * k)]; };

/** 躺椅放没放倒（2026-11-12）：{ 'watchRoom:sister': true, 'lamp:fish': false ... }。坐在自己那把上、放倒了（lean）或睡着了就是放倒。
 * 12-16 rooms（interior.js 的 ROOMS）给了就跟 placeOf 同一份认法：spot 空着、从她那句话里认出坐躺椅（或说了躺一会儿）也算。 */
export function reclineOf(whereMap, rooms = null) {
  const out = {};

  for (const who of ['fish', 'sister', 'sanmei']) { // 12-16 三妹在值班室也有一把
    const w = whereMap?.[who];

    if (!w || (w.room !== 'watchRoom' && w.room !== 'lamp')) continue;

    const me = { ...w, who }, pick = w.room === 'watchRoom' && rooms?.watchRoom ? indoorPick(rooms.watchRoom, me) : null;
    const on = pick ? Boolean(pick.row?.[7] && pick.row?.[6]?.[who]) : w.room === 'lamp' && rooms ? Boolean(OUTDOOR_PLACES[outdoorPick('lamp', me)]?.recline) : /躺椅/.test(String(w.spot || ''));

    if (!on) continue;

    out[`${w.room}:${who}`] = Boolean(w.lean || w.doing === 'sleep' || w.asleep || pick?.lean);
  }

  return out;
}

/** 外廊三把椅子的方位角（scene-parts.js：橘的姐姐 200°、蓝的妹妹 160°、白的三妹 240°，离塔中心 tower.r1，椅背朝塔）。 */
const GALLERY_CHAIR_AZ = Object.freeze({ sister: 200, fish: 160, sanmei: 240 }); // 12-16 三妹的白椅子在姐姐那把西边
const galleryChair = (who) => { const az = GALLERY_CHAIR_AZ[who], a = (az * Math.PI) / 180, r3 = (v) => Math.round(v * 1000) / 1000;

  return [r3(Math.sin(a) * LAYOUT.tower.r1), r3(-Math.cos(a) * LAYOUT.tower.r1), az]; };

/** 外面能待的具体位置：island 的（park.js）加上露台和外廊的椅子。 */
const PLACES_BASE = {
  ...Object.fromEntries(Object.entries(OUTDOOR_POINTS).map(([n, p]) => [n, { ...p, y: Math.round((groundY(p.at[0], p.at[1]) + 0.1) * 100) / 100 }])),
  躺椅上: { room: 'rooftop', at: [2.1, -12.3], y: LAYOUT.floors[2] + 3.4, face: 180, h: 0.4, re: /屋顶|天台|躺椅/, seats: { sister: [2.1, -12.3, 180], fish: [3.9, -12.3, 180], sanmei: [5.7, -12.3, 180] } }, // 橘的姐姐、蓝的妹妹（11-12 也能 home sit 了，免得在屋顶说「躺椅」被领去值班室）
  灯室的躺椅: { room: 'lamp', at: [-1.5, 0.7], y: LAYOUT.floors[4] + 0.78, face: 180, h: 0.44, re: /躺椅|放倒|半躺/, solo: true, recline: true, seats: { sister: lampSeatOf('sister'), fish: lampSeatOf('fish') } }, // 2026-11-12 一人一把，能放倒
  屋顶沙发上: { room: 'rooftop', at: [0.95, -8.9], y: LAYOUT.floors[2] + 3.4, face: 90, h: 0.5 },
  晾衣架旁: { room: 'rooftop', at: [-3.4, -11.2], y: LAYOUT.floors[2] + 3.4, face: 0 },
  钓鱼台上: { room: 'pier', at: [FISH_DECK.x - 2.5, FISH_DECK.z + 1.4], y: 1.76, face: 270 },
  露台的椅子: { room: 'terrace', at: [8.4, 1.3], y: LAYOUT.floors[2], face: 90, h: 0.45, re: /露台|橘色椅|蓝色椅|白色椅|椅子/, seats: { sister: [8.4, 1.3, 90], fish: [9.9, 1.3, 270], sanmei: [9.15, 0.55, 180] } }, // 小圆桌两边（scene-parts.js 的 terraceFurniture）
  外廊的椅子: { room: 'gallery', at: [-1.5, 3.9], y: LAYOUT.floors[4], face: 180, h: 0.45, re: /外廊|橘色椅|蓝色椅|白色椅|椅子/ },
  灯室的懒人沙发: { room: 'lamp', at: [LAMP_BEANBAG.x, LAMP_BEANBAG.z], y: LAYOUT.floors[4] + 0.78, face: 200, h: 0.3, re: /懒人|豆袋|白椅|坐垫/, any: true, seats: { sanmei: [LAMP_BEANBAG.x, LAMP_BEANBAG.z, 200] } }, // 12-16 三妹的（灯室放不下第三把躺椅）
  灯室的小躺床: { room: 'lamp', at: [LAMP_BED.x, LAMP_BED.z], y: LAYOUT.floors[4] + 0.78, face: (LAMP_BED.face + 90) % 360, h: LAMP_BED.top, re: /躺床|小床|折叠床|行军床/, bed: true }, // 2026-11-19 坐在床沿时脸朝屋里（透镜那边）；放在最后，拍照参考图按序号取名，插中间会把后面几张的名字挪了
  // 2026-11-28 晾衣服、倒垃圾站的地方（src/bathroom.js 的 HANG_SPOTS、src/trash.js 走过去时写的 spot，名字一字不差）；加在最后，前面参考图的序号不挪
  晾衣绳: { room: 'terrace', at: [8.1, -1], y: LAYOUT.floors[2], face: 270 }, // 露台的晾衣绳东边，脸朝绳子
  东边的晾衣架: { room: 'rooftop', at: [-2.2, -11.3], y: LAYOUT.floors[2] + 3.4, face: 0 }, // 天台西北角两排晾衣架：东边那一组（x -3.2～-1.2）
  西边的晾衣架: { room: 'rooftop', at: [-4.6, -11.3], y: LAYOUT.floors[2] + 3.4, face: 0 }, // 西边那一组（x -5.6～-3.6）
  院子里的垃圾粉碎机旁: { room: 'garden', at: [SHREDDER.stand[0], SHREDDER.stand[1]], y: Math.round((SHREDDER.y + 0.1) * 100) / 100, face: 0 }, // 站在粉碎机正面（朝南那面）前，脸朝它（北）
};

/**
 * 2026-12-16 从她那句话里认外面的位置（outdoorPick）：see 是只认话用的字（没有就用 re；re 里带着「屋顶」「露台」这种屋名，拿来认话会把「上天台收床单」也认成坐躺椅）。
 * any：说坐着 / 晒太阳没说坐哪，就坐这个；stay：人在这屋就坐自己那把（外廊，11-10 老大）；lounge：一直半躺（吊床）。
 * 只加在这里，home sit 认座位还是用 re，不变；参考图按名字的序号取，名字和顺序都不动。
 */
const PLACE_HINTS = Object.freeze({
  排球场上: { see: /排球/ }, 皮划艇上: { see: /划艇/ }, 海里: { see: /游泳|下海|泡海里/ }, 篝火边: { see: /篝火/ }, 沙堡旁边: { see: /沙堡/ }, 潮线边: { see: /潮线|海漂/ }, 水上摩托上: { see: /摩托/ },
  水塘边: { see: /水塘|水漂/ }, 草地中间: { see: /风筝/ }, 草地上的长椅: { see: /长椅/, any: true }, 吊床上: { lounge: true },
  沙滩躺垫: { see: /躺垫|垫子|沙滩.*椅/, any: true }, 望海崖的长椅: { see: /长椅/, any: true },
  躺椅上: { see: /躺椅/, any: true }, 灯室的躺椅: { see: /躺椅|放倒|半躺|橘椅|蓝椅|圆几/, any: true }, 屋顶沙发上: { see: /沙发/ },
  晾衣架旁: { see: /晾|收(?:衣服|床单|被|毛巾|浴巾)|床单/ }, 钓鱼台上: { see: /钓鱼|鱼竿|甩竿/ },
  露台的椅子: { see: /椅子|橘色椅|蓝色椅|白色椅|橘椅|蓝椅|白椅/, any: true },
  外廊的椅子: { see: /椅子|橘色椅|蓝色椅|白色椅|橘椅|蓝椅|白椅/, any: true, stay: true, seats: { sister: galleryChair('sister'), fish: galleryChair('fish'), sanmei: galleryChair('sanmei') } }, // 12-16 原来只在 3D 里各坐各的（placeOf 写死方位角），拍照、她看到的四周按外廊正南那一点算
  晾衣绳: { see: /晾|收衣服/ }
});

export const OUTDOOR_PLACES = Object.freeze(Object.fromEntries(Object.entries(PLACES_BASE).map(([n, p]) => [n, { ...p, ...PLACE_HINTS[n] }])));

// ── 她落在哪个点（2026-12-16 老大：「在长桌边吃番茄鸡蛋面」3D 里却站在灶台前，家里全部排查一次）────────────
// 3D（placeOf）、她看到的四周和走几步（src/home-space.js 的 spotIn / faceIn）、拍照取景（photo-views.js）都照这一份认，三处对得上。
// 认的顺序：spot 写的家具这屋有就认 spot；没有（spot 空着、或写的是别屋的家具）就认她那句话（pose / text）里点的家具；
// 话里没点家具、但说了坐 / 吃 / 喝 / 看书 / 晒太阳，就坐这屋平常坐的那个座（座位表里标 any 的，一人一把的坐自己那把）；
// 屋里有床、话里说回屋躺下 / 睡 / 眯，就躺床上。都没有就站这屋默认的地方。只认地方和姿势，她们看到的那句话不动。
const SIT_RE = /坐(?![僵麻久不])|(?<![不没别先])(?:吃|喝)(?![完饱撑过了])|看书|念书|读书(?!层)|翻书|听.{0,2}念|接着念|念《|给.{0,3}念|歇(?:会|着|一会|一下|口气)|晒.{0,2}太阳/;
const NOT_SIT_RE = /(?:不|别|没)坐|站(?:着|会|一会)|走走|走两步|活动活动/;
const LIE_RE = /躺(?![椅床])|睡|眯|打盹|补觉|闭.?眼/;
const NOT_LIE_RE = /睡醒|醒了|起床|该起|叫.{0,4}起|不睡|别睡|没睡|睡不着|睡前|起来了|爬起|(?<![陪跟和挨搂抱着])(?:她|姐姐|妹妹|老爹|三妹)(?:还在|还|已经|刚|在)?(?:睡|眯|躺)/;
/** 认地方用的那句话：原地睡着的样子（pose）或挪过来时写的那句（text）。 */
export const saidOf = (where) => String(where?.pose || where?.text || '');
export const sitsBySaying = (s) => SIT_RE.test(String(s || '')) && !NOT_SIT_RE.test(String(s || ''));
export const liesBySaying = (s) => LIE_RE.test(String(s || '')) && !NOT_LIE_RE.test(String(s || ''));

const G = new WeakMap();
/** 这个认字在话里最后一次出现在哪（没有回 -1）。一句话里点了好几样（「倒长桌上那杯可可，顺手把锅碗洗了」）认最后说的那样，那是她这会儿在干的。 */
const lastAt = (re, s) => { if (!G.has(re)) G.set(re, new RegExp(re.source, 'g'));

  let at = -1;

  for (const m of s.matchAll(G.get(re))) at = m.index;

  return at; };
/** 一串 [名字或下标, 认字] 里，话里最后说到的那个（一样靠后按顺序）。 */
const lastSaid = (list, s) => { let best = null, bestAt = -1;

  for (const [k, re] of list) { const at = re ? lastAt(re, s) : -1;

    if (at > bestAt) { best = k; bestAt = at; } }

  return best; };

/**
 * 屋里（interior.js 的 ROOMS[room]，r）她落在哪：{ bed: true } 躺床上；{ i, row } 第 i 个落脚点；{} 这屋默认的地方。how：spot / text / sit / sleep / lie 是怎么认出来的；lean：躺椅放倒。
 * 落脚点 row：[认字, x, z, 脸朝, 座面高, 只坐一人, 一人一把, 能放倒]；row.any：说坐没说坐哪就坐这个。
 */
export function indoorPick(r, where) {
  if (!r) return {};

  const asleep = where?.doing === 'sleep' || Boolean(where?.asleep), who = where?.who;

  if (asleep && r.bed) return { bed: true, how: 'sleep' };

  const spots = r.spots || [], spot = String(where?.spot || ''), said = saidOf(where);
  const at = (i, how, more = {}) => ({ i, row: spots[i], how, ...more });

  if (spot) { const i = spots.findIndex(([re]) => re.test(spot));

    if (i >= 0) return at(i, 'spot'); }

  const lies = Boolean(said) && liesBySaying(said);

  if (r.bed && lies) return { bed: true, how: 'text' };

  const j = said ? lastSaid(spots.map(([re], i) => [i, re]), said) : null;

  if (j != null && !(spots[j][4] > 0 && NOT_SIT_RE.test(said))) return at(j, 'text'); // 12-16 「站在火边烤手」：点到的是座位但说了站着，就站默认的地方

  // 没床的屋（值班室）睡着了、或说了躺一会儿：躺到自己那把躺椅上放倒（原来睡着就平躺在地上）
  const chair = spots.findIndex((row) => row.any && row[7] && row[6]?.[who]);

  if ((asleep || lies) && chair >= 0) return at(chair, asleep ? 'sleep' : 'lie', { lean: true });

  const k = said && sitsBySaying(said) ? spots.findIndex((row) => row.any && (!row[6] || row[6][who])) : -1;

  return k >= 0 ? at(k, 'sit') : {};
}

/** 外面（屋顶、露台、灯室、外廊、岛上）她在哪个具体位置：OUTDOOR_PLACES 的名字，没有回 ''。spot 正好是名字最准；不是就按认字（re）认 spot，再按 see（没有就 re）认她那句话。 */
export function outdoorPick(room, where) {
  const spot = String(where?.spot || ''), said = saidOf(where), who = where?.who;

  if (OUTDOOR_PLACES[spot]?.room === room) return spot;

  const here = Object.entries(OUTDOOR_PLACES).filter(([, p]) => p.room === room), mine = (p) => !p.seats || p.seats[who];
  const asleep = where?.doing === 'sleep' || Boolean(where?.asleep);
  const bySpot = spot ? here.find(([, p]) => p.re?.test(spot))?.[0] : null; // spot 写的（re 认）
  const bySaid = said ? lastSaid(here.map(([n, p]) => [n, p.see ?? p.re]), said) : null; // 话里最后点到的
  const bySit = said && sitsBySaying(said) ? here.find(([, p]) => p.any && mine(p))?.[0] : null; // 说坐没说坐哪
  const byStay = NOT_SIT_RE.test(said) ? null : here.find(([, p]) => p.stay && p.seats?.[who])?.[0]; // 外廊：坐自己那把
  const name = bySpot || bySaid || bySit || byStay || '';

  return !OUTDOOR_PLACES[name]?.recline && asleep && room === 'lamp' ? '灯室的小躺床' : name; // 2026-11-19 在灯室睡着又不在躺椅上：睡在小躺床上
}

const FLOOR_OF = { porch: 1, hall: 1, wc: 1, living: 1, kitchen: 1, owner: 1, northHall: 1, storage: 1, laundry: 1, utility: 1, fishroom: 0, reading: 2, corridor: 2, sisterRoom: 2, fishRoom: 2, sanmeiRoom: 2, middleDoor: 2, bath: 2, terrace: 2, rooftop: 2, watchRoom: 3, lamp: 4, gallery: 4, garden: 1, pier: 1, shore: 1, meadow: 1, grove: 1, lookout: 1, beach: 1 };

/**
 * where（在哪-*.json 那一份）→ { visible, at, face, floor, room }。
 * 两个人同在一处时错开一点（side：0 妹妹 1 姐姐 2 三妹，三妹往另一边让）。看不见的给楼层，名牌挂在塔外那一层。
 * 剖开看屋里（open：剖开的那层，rooms：interior.js 的 ROOMS）时，在这一层屋里的就站在那间屋她的位置上。
 */
export function placeOf(where, side = 0, layout = LAYOUT, { open = null, rooms = null, freeOff = null } = {}) {
  const room = String(where?.room || '');
  const floor = FLOOR_OF[room] ?? 1;
  const spot = ROOM_SPOTS[room];
  const inRoom = rooms?.[room];
  const asleep = where?.doing === 'sleep' || Boolean(where?.asleep);

  if (open != null && inRoom && inRoom.floor === open) {
    // 接口写了她在屋里哪儿（长桌边、灶台边、矮桌边）就站那儿，没写就站这间屋默认的地方；能坐的（第 4 个数是座面高）就坐下：身子落到座面上，腿在座面前
    // 12-16 老大：「在长桌边吃面」却站在灶台前——spot 空着时从她那句话（pose / text）里认地方，认法见 indoorPick（拍照、她看到的四周同一份）
    const pick = indoorPick(inRoom, where);

    if (pick.bed) { // 睡着、或说了回屋躺下：躺在床上（两个人挤一张床就一人一边）
      const [bx, bz, top] = inRoom.bed;

      return { visible: true, room, floor, at: [bx + ([-0.22, 0.22, 0][side] ?? 0) * (where?.shared || (pick.how === 'text' && where?.together) ? 1 : 0), layout.floors[open] + top, bz + 0.1], face: 180, through: '', inside: true, lying: true }; // 12-16 第三个人（side 2）睡中间
    }

    const sp = pick.row;
    // 2026-11-12 躺椅：一人一把的（第 7 个数）就坐自己那把；第 8 个是能放倒，她放倒了（where.lean）或在上面睡着了就半躺着
    const mine = sp?.[6]?.[where?.who];
    const [sx, sz, sf, seat0 = 0, solo = false] = mine ? [...mine, sp[4], true] : sp ? sp.slice(1) : [inRoom.spot[0], inRoom.spot[1], inRoom.face];
    // 12-16 只坐得下一个人的座（晃晃椅、书桌的椅子）是从话里认的、几个人挤到一处：头一个坐，后来的站在旁边（spot 写明同一个座的照旧叠坐，见下面 shareTag）
    const standBy = Boolean(side && solo && !mine && where?.together && !where?.shared && pick.how !== 'spot');
    // 2026-11-10 老大：姐姐一个人时也往旁边挪 0.75 米，挪进了书架。现在只有两个人站同一处（where.together，people.js 按 3D 里离得近不近标）才错开，往哪挪由 spot-free.js 找空地
    const pair = Boolean(side && (!solo || standBy) && where?.together);
    // 12-16 第三个人另找一格离第二个人和原点都有半米的空地（spot-free.js）：座上挤不下就站旁边；都找不到才照老办法往反方向让
    let seat = standBy ? 0 : seat0, own3 = null;

    if (pair && side === 2 && freeOff) {
      const taken = [[0, 0], freeOff(open, room, sx, sz, seat)];

      own3 = freeOff(open, room, sx, sz, seat, taken);
      if (!own3 && seat) { own3 = freeOff(open, room, sx, sz, 0, taken); if (own3) seat = 0; }
    }

    const reclined = Boolean(sp?.[7] && seat && (where?.lean || asleep || pick.lean));
    const [off0, offZ0] = own3 ?? (pair ? (freeOff?.(open, room, sx, sz, seat) ?? (seat ? [0.55, 0] : [0.75, 0.25])) : [0, 0]), third = side === 2 && !own3 ? -1 : 1;
    const [off, offZ] = [off0 * third, offZ0 * third];
    // 11-10 老大：两个人都在同一个只能坐一人的座位上（比如妹妹躺在姐姐身上），后坐的往前靠一点、高一点，别叠成一个人
    const shareTag = solo && where?.shared && !mine ? (side ? 1 : -1) : 0, onLap = shareTag === -1, lapA = (sf * Math.PI) / 180, lapX = onLap ? Math.sin(lapA) * 0.3 : 0, lapZ = onLap ? -Math.cos(lapA) * 0.3 : 0;

    // 2026-11-08 老大要状态跟 3D 对得上：原地睡着又没坐着（靠在火边、趴在长桌边），人躺倒在那儿，不能写着「睡着了」还站得笔直
    // 12-16 坐垫这种贴地的（座面不到 0.2 米）：在上面睡着就蜷在垫子上躺倒，不坐得笔直
    if (asleep && (!seat || seat < 0.2)) return { visible: true, room, floor, at: [sx + off, layout.floors[open] + 0.02, sz + offZ], face: sf, through: '', inside: true, lying: true };

    return { visible: true, room, floor, at: [sx + off + lapX, layout.floors[open] + (seat ? Math.max(0, seat - 0.24) : 0) + (onLap ? 0.14 : 0), sz + offZ + lapZ], face: sf, through: '', inside: true, sitting: seat > 0, ...(reclined ? { reclined: true } : {}), ...(shareTag ? { tagSide: shareTag } : {}) };
  }

  // 2026-11-10 老大：妹妹坐到了姐姐的椅子上。外廊的椅子各有各的（scene-parts.js：橘的 200°、蓝的 160°、12-16 白的三妹 240°，离中心 tower.r1，椅背朝塔）；风大搬进值班室时站在原地
  // 12-16 椅子没搬进去时照 OUTDOOR_PLACES 的「外廊的椅子」坐自己那把（拍照、她看到的四周同一份），这里只管搬进去以后
  const seatAz = room === 'gallery' && where?.chairsIn ? GALLERY_CHAIR_AZ[where?.who] : 0;

  if (seatAz) {
    const a = (seatAz * Math.PI) / 180, r = layout.tower.r1, sit = !asleep && !where.chairsIn;

    return { visible: true, room, floor, at: [Math.sin(a) * r, layout.floors[floor] + (sit ? 0.21 : 0), -Math.cos(a) * r], face: seatAz, through: '', lying: asleep, sitting: sit };
  }

  // 外面的具体位置：spot 写的、或从她那句话里认的（outdoorPick）；2026-11-19 在灯室睡着又不在躺椅上：睡在小躺床上
  const place = OUTDOOR_PLACES[outdoorPick(room, where)];

  if (place?.bed && place.room === room) { // 小躺床：睡着了或说了躺下就平躺（脚朝 LAMP_BED.face），不然坐在床沿
    const lie = asleep || Boolean(where?.lean), two = where?.together || where?.shared ? ([-0.17, 0.17, 0][side] ?? 0) : 0, ra = (LAMP_BED.az * Math.PI) / 180;
    const [x, z] = lie ? lampBedLie() : [place.at[0], place.at[1]];

    return { visible: true, room, floor, at: [x + Math.sin(ra) * two, place.y + (lie ? place.h : Math.max(0, place.h - 0.24)), z - Math.cos(ra) * two], face: lie ? LAMP_BED.face : place.face, through: 'glass', lying: lie, sitting: !lie, ...(lie ? { lieFace: LAMP_BED.face } : {}) };
  }

  if (place && place.room === room) {
    const mine = place.seats?.[where?.who]; // 成对的椅子各坐各的
    const standBy = Boolean(!mine && side && place.solo && where?.together && !where?.shared); // 12-16 只躺得下一个人的（吊床）：后来的站在旁边
    const off = !mine && side && (!place.solo || standBy) && where?.together ? (side === 2 ? -0.75 : 0.75) : 0;
    const h = standBy ? 0 : place.h || 0;

    const reclined = Boolean(h && ((place.recline && (where?.lean || asleep)) || place.lounge)); // 2026-11-12 灯室躺椅放倒了、或在上面睡着了：半躺着，不算平躺；12-16 吊床（lounge）一直半躺

    return { visible: true, room, floor, at: [(mine ? mine[0] : place.at[0]) + off, place.y + (h ? Math.max(0, h - 0.24) : 0), mine ? mine[1] : place.at[1]], face: mine ? mine[2] : place.face, through: place.room === 'lamp' ? 'glass' : '', lying: asleep && !reclined, sitting: Boolean(h), ...(reclined ? { reclined: true } : {}) };
  }

  if (spot) {
    const off = side && where?.together ? (side === 2 ? -0.9 : 0.9) : 0;

    return { visible: true, room, floor, at: [spot.at[0] + off, spot.at[1], spot.at[2] + (off ? -0.2 : 0)], face: spot.face, through: spot.through || '', lying: asleep };
  }

  const y = layout.floors[floor] ?? layout.floors[1];

  return { visible: false, room, floor, at: [side ? -1.6 : 1.6, y + 1.2, 0], face: 180, through: '' };
}

// ── 家的声音（2026-11-06 老大：「她们的世界好像没有声音，可以给家做一些声音」）。只算「此刻该有什么声」，发声在 sound.js ──
// 跟画面同一份数据：浪按风和坏天气，雨按天气，船鸟按海上的事。没有事件就没有那种声，不编。
const EVENT_SOUNDS = Object.freeze({
  container: { kind: 'horn', every: 90, pitch: 62 }, bigShipNight: { kind: 'horn', every: 120, pitch: 58 }, tanker: { kind: 'horn', every: 300, pitch: 55 },
  ferry: { kind: 'horn', every: 70, pitch: 92 }, pilot: { kind: 'horn', every: 80, pitch: 120 }, foghorn: { kind: 'horn', every: 30, pitch: 48, long: true },
  gullOnRail: { kind: 'gull', every: 18 }, fishingBoats: { kind: 'gull', every: 7 }, geese: { kind: 'goose', every: 6 }, lostBird: { kind: 'chirp', every: 5 },
  cormorants: { kind: 'splash', every: 12 }, porpoise: { kind: 'splash', every: 9 }, surf: { kind: 'crash', every: 7 }
});
const CUE_SOUND = Object.freeze({ horn: '汽笛', gull: '海鸥', goose: '鸟叫', chirp: '鸟叫', splash: '海浪', crash: '海浪' });
const MUFFLE_OF = Object.freeze({ under: 2, top: 1, indoor: 1 });
const SHORE_NEAR = 14;
const SHIP_HORN_PITCH = 66;
const MINUTE = 60e3;

/** 镜头此刻「在哪儿听」：剖开的那层、守灯的外廊，或者看着的地方（岸边、松林、开阔地）。给 ambient.js 的衰减表。 */
export function listenerPlace({ open = null, watching = false, x = 0, z = 0 } = {}) {
  if (open === 0) return 'under';
  if (open === 3) return 'top';
  if (open != null) return 'indoor';
  if (watching) return 'open';
  if (shoreInfo(x, z).d < SHORE_NEAR) return 'shore';

  return Math.hypot(x - HILL.x, z - HILL.z) < HILL.r ? 'woods' : 'open';
}

function eventCues(active, place) {
  const through = THROUGH[place];

  return active.filter((e) => EVENT_SOUNDS[e.model]).map((e) => ({ ...EVENT_SOUNDS[e.model], key: e.key, level: through[CUE_SOUND[EVENT_SOUNDS[e.model].kind]] })).filter((e) => e.level > 0);
}

/** 没有船事件时的汽笛、打雷：这一分钟响一声，key 带分钟，下一分钟算新的。 */
function minuteCues(heard, minute, hasShipHorn) {
  const cues = [];

  if (heard.汽笛 && !hasShipHorn) cues.push({ kind: 'horn', every: 60, pitch: SHIP_HORN_PITCH, key: `amb-horn:${minute}`, level: Math.min(1, heard.汽笛 / 5) });
  if (heard.雷) cues.push({ kind: 'thunder', every: 60, key: `amb-thunder:${minute}`, level: Math.min(1, heard.雷 / 9) });

  return cues;
}

/**
 * 此刻的声音（跟她们耳朵同一份，见 ambient.js）：{ waves, wind, rain, cicada, engine, gulls, birds（都是 0～1）, muffle（0 外面、1 屋里闷一层、2 看鱼间水下）, events: [{ kind, every, pitch, long, key, level }], place, heard（各声音响度 0～10） }。
 * weather：快照里的天气；now：跟天气同一个钟；real：真实时间；active：此刻场景里的事；place：listenerPlace 的结果。
 */
export function soundscape({ active = [], weather = null, tide = null, fed = false, now = 0, real = now, place = 'open' } = {}) {
  const heard = soundsAt(place, outsideSounds({ weather, tide, fed, now, real, events: active.map((e) => e.model) }));
  const of = (name) => Math.round(Math.min(1, (heard[name] || 0) / 10) * 100) / 100;
  const shipCues = eventCues(active, place), hasShipHorn = shipCues.some((e) => e.kind === 'horn');

  return {
    waves: of('海浪'), wind: of('风'), rain: of('雨'), cicada: of('蝉'), engine: of('船声'), gulls: of('海鸥'), birds: of('鸟叫'),
    muffle: MUFFLE_OF[place] ?? 0,
    events: [...shipCues, ...minuteCues(heard, Math.floor(real / MINUTE), hasShipHorn)],
    place, heard,
  };
}

/** 真实时间（毫秒）→ 北京月份。蝉鸣要用，页面用的是快照的 realNow，不看本机钟。 */
export const bjMonthOf = (realMs) => new Date(realMs + 8 * 3600e3).getUTCMonth() + 1;

/** 水平方向 [dx, dz] → 方位角（0 北、90 东，度）。 */
export const bearingOf = (dx, dz) => { const a = (Math.atan2(dx, -dz) * 180) / Math.PI;

 return Math.round((((a % 360) + 360) % 360) * 100) / 100; };

// ── 守灯视角：人站在外廊上，朝哪看就走到外廊的那一边（往外看，塔不挡着）；能拉近，当望远镜用 ───────
export const WATCH = Object.freeze({ r: 4.65, eye: 1.45, fovWide: 50, fovMin: 7, pitchMin: -45, pitchMax: 70, near: 10 }); // r：贴着栏杆站，低头看礁石不让栏杆挡着
/** 朝方位角 az、抬头 pitch 看时，人（镜头）站哪：{ pos, dir }。 */
export function watchPose(az, pitch, floors = LAYOUT.floors) {
  const a = (az * Math.PI) / 180;

  return { pos: [Math.round(Math.sin(a) * WATCH.r * 1000) / 1000, floors[4] + WATCH.eye, Math.round(-Math.cos(a) * WATCH.r * 1000) / 1000], dir: dirOf(az, pitch) };
}

export const clampFov = (v) => Math.max(WATCH.fovMin, Math.min(WATCH.fovWide, v));
export const clampPitch = (v) => Math.max(WATCH.pitchMin, Math.min(WATCH.pitchMax, v));
/**
 * 要看场景里 target 这一点：{ az（往哪看）, off（人站在外廊哪边，比 az 多转几度）, pitch, fov }。越远拉得越近，让百来米长的船在画面里看得清。
 * 塔跟前的（落在栏杆上的海鸥、绕着灯转的小鸟）：沿外廊走开一段，隔两三米侧着看，不贴到脸上。
 */
export function aimAt(target, floors = LAYOUT.floors) {
  const bearing = bearingOf(target[0], target[2]);
  const near = Math.hypot(target[0], target[2]) < WATCH.near;
  const standAz = near ? bearing + 55 : bearing;
  const { pos } = watchPose(standAz, 0, floors);
  const dx = target[0] - pos[0], dz = target[2] - pos[2], d = Math.hypot(dx, dz) || 1;
  const az = near ? bearingOf(dx, dz) : bearing;

  return { az, off: (((standAz - az) % 360) + 540) % 360 - 180, pitch: clampPitch((Math.atan2(target[1] - pos[1], d) * 180) / Math.PI), fov: near ? 38 : clampFov((2 * Math.atan(110 / d) * 180) / Math.PI) };
}

/** 从方位角 cur 朝 tar 转 k（0～1），走近的那边。 */
export function turnAz(cur, tar, k) {
  const diff = ((((tar - cur) % 360) + 540) % 360) - 180;

  return (((cur + diff * k) % 360) + 360) % 360;
}

/** 守灯栏第一句：灯亮没亮、这会儿归谁、她人在哪。都是接口里有的事，她没在值班室就照实说。 */
export function watchHeadline(watch, where, nameOf, roomNameOf) {
  if (!watch) return '';
  if (!watch.lit) return watch.text || '';

  const name = nameOf(watch.who), room = where?.[watch.who]?.room;
  const at = room ? room === 'watchRoom' || room === 'lamp' || room === 'gallery' ? `，她在${roomNameOf(room)}` : `，她这会儿在${roomNameOf(room)}` : '';

  return `灯亮着，${watch.part}归${name}${at}`;
}

/**
 * 立牌（2026-11-05 老大定：从 Q版三视图抠的正、侧、背三张）该显示哪一张。
 * faceAz：她朝哪（方位角）；camAz：从她那儿看镜头在哪个方位。镜头在她正前 ±45° 看正面，正后 ±45° 看背面，其余看侧面。
 * 三视图里的侧面是她的左边（向日葵、鲸尾那侧，脸朝画面左）；镜头在她右边时把侧面那张水平翻过来。
 */
export function standeeView(faceAz, camAz) {
  const rel = ((((Number(camAz) - Number(faceAz)) % 360) + 540) % 360) - 180; // -180～180，负的在她左边

  if (Math.abs(rel) <= 45) return { view: 'front', flip: false };
  if (Math.abs(rel) >= 135) return { view: 'back', flip: false };

  return { view: 'side', flip: rel > 0 };
}

// ── 天色：太阳高度 → 天顶、地平线、海的颜色 ─────────────────────────────────
const lerp = (a, b, t) => a + (b - a) * t;
const mixHex = (a, b, t) => {
  const pa = [1, 3, 5].map((i) => Number.parseInt(a.slice(i, i + 2), 16)), pb = [1, 3, 5].map((i) => Number.parseInt(b.slice(i, i + 2), 16));

  return `#${pa.map((v, k) => Math.round(lerp(v, pb[k], t)).toString(16).padStart(2, '0')).join('')}`;
};

const STOPS = [ // 太阳高度（度）→ [天顶, 地平线, 海]
  [-18, '#05070f', '#0b1222', '#04080f'],
  [-10, '#0a1230', '#1c2848', '#08111f'],
  [-4, '#1c2a5a', '#d0744a', '#1b2a44'],
  [0, '#3a5a9a', '#f2a060', '#2c4a6e'],
  [6, '#4f86c8', '#f4c89a', '#2f6290'],
  [20, '#3f82d4', '#bcd8ef', '#2a6a9c'],
  [60, '#2f74cc', '#b4d4f0', '#24679a']
];
/** 太阳高度 + 云量 → { zenith, horizon, sea, light(0～1 环境亮度) }。阴天整体发灰。moon：月亮多亮（0～1，亮着多少 × 有多高），夜里把天和海照亮一点。 */
export function skyColors(sunAlt, cloudPct = 0, moon = 0) {
  const a = Math.max(STOPS[0][0], Math.min(STOPS.at(-1)[0], Number(sunAlt) || 0));
  let i = 0;

  while (i < STOPS.length - 2 && a > STOPS[i + 1][0]) i++;

  const [a0, z0, h0, s0] = STOPS[i], [a1, z1, h1, s1] = STOPS[i + 1];
  const t = (a - a0) / (a1 - a0 || 1);
  let zenith = mixHex(z0, z1, t), horizon = mixHex(h0, h1, t), sea = mixHex(s0, s1, t);
  const gray = Math.max(0, Math.min(1, (cloudPct - 40) / 60)) * 0.7;
  const day = Math.max(0, Math.min(1, (a + 6) / 16));
  const g = mixHex('#101216', '#9aa3ad', day);
  zenith = mixHex(zenith, g, gray); horizon = mixHex(horizon, mixHex('#15171b', '#c3c8cd', day), gray); sea = mixHex(sea, mixHex('#0b0d10', '#56646f', day), gray * 0.8);
  const ml = Math.max(0, Math.min(1, Number(moon) || 0)) * (1 - day) * (1 - gray * 0.6);

  if (ml > 0) { zenith = mixHex(zenith, '#1c2b4c', ml * 0.75); horizon = mixHex(horizon, '#33415e', ml * 0.75); sea = mixHex(sea, '#13223a', ml * 0.7); }

  const light = Math.round(Math.min(1, Math.max(0.06, Math.min(1, (a + 8) / 20)) * (1 - gray * 0.35) + ml * 0.18) * 1000) / 1000;

  return { zenith, horizon, sea, light };
}

/** 星等 → 点的大小（像素）和亮度。 */
export const starSize = (mag) => Math.round(Math.max(1.5, Math.min(7, 4.6 - Number(mag) * 1.1)) * 10) / 10;

// ── 2026-11-21 老大：「她们人在岛上时应该显示在候潮岛上，之后她们在候潮上的哪儿，3D 家上就同步显示在哪儿」 ──
/** 候潮岛上这一点多高（米，烤好的地形格子插值；岛外是海底 -6）。坐标是家里的。 */
export function houchaoGround(x, z) {
  const { x0, z0, cell, nx, nz, h } = TERRAIN;
  const fx = (x - x0) / cell, fz = (z - z0) / cell;
  if (fx < 0 || fz < 0 || fx >= nx || fz >= nz) return -6;
  const i = Math.floor(fx), j = Math.floor(fz), u = fx - i, v = fz - j, at = (a, b) => h[b * (nx + 1) + a] / 10;
  return (at(i, j) * (1 - u) + at(i + 1, j) * u) * (1 - v) + (at(i, j + 1) * (1 - u) + at(i + 1, j + 1) * u) * v;
}

/**
 * 「在哪」里有 houchao（{ place, placeId, x, y, at }，x、y 是候潮 island-layout 的坐标）就是人在候潮：
 * 返回她在家里 3D 场景里站哪（跟换岛同一个偏移，铺子给的本来就是门口）；没有 houchao 就是在家，返回 null。
 * 只给了 placeId 没给 x、y 的，照候潮的地方表（HOUCHAO.spots）找。两个人同在一处时错开一点（side：0 妹妹 1 姐姐）。
 */
export function houchaoPlace(where, side = 0, { together = false } = {}) {
  const hc = where?.houchao;
  if (!hc || typeof hc !== 'object') return null;
  const [ox, oz] = HOUCHAO.offset;
  const byXY = Number.isFinite(Number(hc.x)) && Number.isFinite(Number(hc.y)) && hc.x !== null && hc.y !== null ? [Number(hc.x) + ox, Number(hc.y) + oz] : null;
  const spot = byXY ?? HOUCHAO.spots[String(hc.placeId || '')];
  if (!spot) return null;
  const x = spot[0] + (together ? ([-0.45, 0.45, 0][side] ?? 0) : 0), z = spot[1];
  return { visible: true, room: 'houchao', floor: 1, at: [x, Math.max(0.3, houchaoGround(x, z)), z], face: 180, through: '', houchao: true, place: String(hc.place || hc.placeId || '') };
}
