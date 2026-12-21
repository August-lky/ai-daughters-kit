// 3D 家：生活的动静（2026-11-28 老大：「生活反应必须在 3D 家里体现」——洗衣机烘干机在转、衣服晾在她们挑的地方、做了几道菜长桌上就几道、家具要有真动画）。
// 这一份是纯计算，不依赖 Three.js（node 里也能 import）：机器此刻在不在转、衣服挂哪根杆、菜摆长桌哪一格、灶上开没开火……
// 画在 life3d.js。数据全从 /api/daughters/home 来（bathroom、kitchen、trash、where.holding），字段可能还没有（旧数据），都要兜得住。
// 时间：洗衣、浴室、粉碎机、手上拿的用本机时间（host，snap.now）；厨房（做菜、菜、茶）用真实时间（snap.realNow）。
import { clothKindOf, placeOf, LAYOUT, OUTDOOR_PLACES, ROOM_SPOTS } from './logic.js';
import { KITCHEN, F, DOORS } from './plan.js';
import { dryRackBars, ROOMS, roomAt } from './interior.js';
import { bodyBlocked } from './spot-free.js';
import { rng } from './wander.js';
import { SHREDDER as SHREDDER_FIXTURE } from './park.js';

const r3 = (v) => Math.round(v * 1000) / 1000;
const num = (v, d = 0) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
const MIN = 60e3;

// ── 颜色小工具（纯函数，零件的 c 用十六进制字符串）────────────────────────
const hex2 = (h) => { const s = String(h).replace('#', ''); return [0, 2, 4].map((i) => parseInt(s.slice(i, i + 2), 16) || 0); };
/** 两个颜色按 k 混（0 = a，1 = b）。 */
export function mixHex(a, b, k) {
  const A = hex2(a), B = hex2(b);

  return `#${A.map((v, i) => Math.round(v + (B[i] - v) * k).toString(16).padStart(2, '0')).join('')}`;
}
const hashOf = (s) => { let h = 7; for (const ch of String(s)) h = (h * 31 + ch.codePointAt(0)) % 9973; return h; };

// ── 洗衣机、烘干机 ──────────────────────────────────────────────────────
/** 洗衣机最后几分钟是甩干（转得最快、抖得最厉害）。 */
export const SPIN_MS = 4 * MIN;

/** 一台机器此刻：idle 空着、run 在转（spin：在甩干）、done 好了等人拿。m 是 laundry.washers[i] / dryers[i]。 */
export function machineState(m, now) {
  if (!m || typeof m !== 'object') return { state: 'idle', who: '' };

  const until = num(m.until, 0), who = m.who === 'fish' || m.who === 'sister' || m.who === 'sanmei' ? m.who : '';

  if (until <= now) return { state: 'done', who, sour: Boolean(m.sour) };

  const left = until - now;

  return { state: 'run', who, left, spin: left < SPIN_MS };
}

/** 三台洗衣机、两台烘干机此刻（数组长度固定，旧数据缺了补 null）。 */
export function machinesOf(laundry, now) {
  const w = Array.isArray(laundry?.washers) ? laundry.washers : [], d = Array.isArray(laundry?.dryers) ? laundry.dryers : [];

  return { washers: [0, 1, 2].map((i) => machineState(w[i], now)), dryers: [0, 1].map((i) => machineState(d[i], now)) };
}

// ── 晾衣服：九处地方（src/bathroom.js 的 HANG_SPOTS），她们自己挑 ─────────────
export const HANG_SPOT_IDS = Object.freeze(['rod1', 'rod2', 'rod3', 'rack', 'livingRack', 'towelRack', 'terrace', 'roofEast', 'roofWest']);
/** 每处在哪层、外头还是屋里、衣服最多放大到几成（小架子上的衣服缩一点）。 */
export const SPOT_INFO = Object.freeze({
  rod1: { floor: 1, outdoor: false, max: 1 }, rod2: { floor: 1, outdoor: false, max: 1 }, rod3: { floor: 1, outdoor: false, max: 1 },
  rack: { floor: 1, outdoor: false, max: 0.62 }, livingRack: { floor: 1, outdoor: false, max: 0.75 }, towelRack: { floor: 2, outdoor: false, max: 0.6 },
  terrace: { floor: 2, outdoor: true, max: 1 }, roofEast: { floor: 2, outdoor: true, max: 1 }, roofWest: { floor: 2, outdoor: true, max: 1 }
});
const SPOT_CAP_DRAWN = 4; // 一处最多画几桶（数据里 cap 是 1～2，多的是旧数据堆的）

/** laundry → { 地方 id: [那一桶...] }。旧数据没写 spot：晾衣杆上的算一号杆，天台的算东边。 */
export function hangBySpot(laundry) {
  const out = {};
  const add = (list, def) => {
    for (const m of Array.isArray(list) ? list : []) {
      if (!m || typeof m !== 'object') continue;

      const id = HANG_SPOT_IDS.includes(m.spot) ? m.spot : def;

      (out[id] ||= []).push(m);
    }
  };

  add(laundry?.line, 'rod1');
  add(laundry?.roof, 'roofEast');

  for (const k of Object.keys(out)) out[k] = out[k].slice(0, SPOT_CAP_DRAWN);

  return out;
}

/** 一处挂着的还在晾（没干）的有没有。屋里晾衣区的在晾，除湿机就开着。 */
export const dryingIn = (bySpot, ids, now) => ids.some((id) => (bySpot[id] || []).some((m) => num(m.until, 0) > now));

/** 一桶里有哪几件：{ kind（clothKindOf 的形状）, who }。pieces 没有（旧数据）就按 what 猜几件。最多 max 件。 */
export function garmentsOf(m, max = 5) {
  const list = [];

  for (const p of Array.isArray(m?.pieces) ? m.pieces : []) {
    const name = String(p?.outer || p?.drawer || p?.name || p?.what || ''), n = Math.max(1, Math.min(2, Math.round(num(p?.n, 1))));

    for (let i = 0; i < n; i++) list.push({ kind: clothKindOf(name), who: p?.who || m.who || '' });
  }

  if (list.length === 0) {
    const what = String(m?.what || ''), kind = clothKindOf(what), who = m?.who || '';

    if (kind === 'big') list.push({ kind, who });
    else if (kind !== 'top' || /衣服|一筐|一桶|一篮/.test(what) || !what) for (const k of kind === 'top' ? ['top', 'pants', 'towel', 'socks'] : [kind, kind]) list.push({ kind: k, who });
    else list.push({ kind: 'top', who }, { kind: 'top', who });
  }

  return list.slice(0, max);
}

/** 形状的宽、高（米），跟 life3d.js 的 CLOTH 一致：上沿挂在杆上往下垂。 */
export const CLOTH_SIZE = Object.freeze({ big: [1.04, 1.45], towel: [0.52, 0.82], small: [0.3, 0.26], socks: [0.42, 0.37], top: [0.92, 0.72], longTop: [1.16, 0.76], pants: [0.5, 1], shorts: [0.52, 0.44], skirt: [0.74, 0.62], dress: [0.8, 1.05] });

const TONES = Object.freeze({ fish: ['#3f7fb0', '#f4f4f0', '#7fb5d6', '#cfe0ec', '#2f5d7c', '#e8eef2'], sister: ['#e8833a', '#f6efe2', '#f3d9b8', '#d98a4e', '#fbf3e4', '#e8a06a'], sanmei: ['#f6f3fb', '#d9cdef', '#ece6f6', '#c9b8e8', '#fbfaff', '#b9a7d6'], '': ['#d9c7ad', '#e8e1d2', '#b7cbd8', '#c9bfe0'] });
const BIG = Object.freeze({ fish: '#cfe0ec', sister: '#f6e3cf', sanmei: '#ece6f6', '': '#f4efe4' });

/** 一件衣服什么颜色：妹妹蓝白、姐姐橘和奶白、三妹白和淡紫；闷馊了发黄发灰，淋过雨颜色深一点（湿的）。 */
export function garmentColor(g, i, m) {
  const who = g.who === 'fish' || g.who === 'sister' || g.who === 'sanmei' ? g.who : ''; // 12-16 三妹白珑：白和淡紫
  let c = g.kind === 'big' ? BIG[who] : TONES[who][(i + hashOf(m?.what || '')) % TONES[who].length];

  if (m?.sour) c = mixHex(c, '#a8a070', 0.3);
  if (m?.rained && num(m?.until, 0) > 0) c = mixHex(c, '#4a5560', 0.22);

  return c;
}

/**
 * 一处的衣服摆在哪：bars 是这处的杆 [{ a:[x,y,z], b:[x,y,z], sag? }]，floorY 是脚下地面（衣服不拖地）。
 * 返回 [{ at:[x,y,z], yaw, scale, kind, color, phase }]：上沿挂在 at，yaw 让衣服顺着杆，scale 让一根杆挂得下。
 */
export function hangLayout(entries, bars, { floorY = 0, max = 1 } = {}) {
  if (!Array.isArray(bars) || bars.length === 0) return [];

  const items = [];

  for (const m of entries || []) for (const [i, g] of garmentsOf(m).entries()) items.push({ g, i, m });

  if (items.length === 0) return [];

  // 一件一件轮流挂到每根杆上
  const per = bars.map(() => []);

  items.forEach((it, k) => per[k % bars.length].push(it));

  const out = [];

  bars.forEach((bar, bi) => {
    const list = per[bi], n = list.length;

    if (n === 0) return;

    const [ax, ay, az] = bar.a, [bx, by, bz] = bar.b, len = Math.hypot(bx - ax, bz - az) || 0.01, yaw = r3(Math.atan2(-(bz - az), bx - ax)), step = len / n;

    list.forEach(({ g, i, m }, k) => {
      const t = (k + 0.5) / n, y = ay + (by - ay) * t - (bar.sag || 0) * 4 * t * (1 - t), [w, h] = CLOTH_SIZE[g.kind] || CLOTH_SIZE.top;
      const scale = r3(Math.max(0.3, Math.min(max, Math.max(0.55, (step * 1.25) / w), (y - floorY - 0.06) / h))); // 挨着挂、稍微叠一点，跟真晾衣杆一样

      out.push({ at: [r3(ax + (bx - ax) * t), r3(y), r3(az + (bz - az) * t)], yaw, scale, kind: g.kind, color: garmentColor(g, i, m), phase: r3((bi * 7 + k * 1.7 + i) % 6.28) });
    });
  });

  return out;
}

// ── 露台、天台的杆（外面那套的真实坐标；屋里剖开看二层时露台用 interior.js 那根绳）───────────
const ROOF_Y = F[2] + 3.34 + 1.72; // 天台晾衣架的横杆（scene-parts.js：屋顶面 + 1.72）
export const OUTDOOR_BARS = Object.freeze({
  roofWest: [{ a: [-5.6, ROOF_Y, -12.75], b: [-3.6, ROOF_Y, -12.75] }, { a: [-5.6, ROOF_Y, -12], b: [-3.6, ROOF_Y, -12] }],
  roofEast: [{ a: [-3.2, ROOF_Y, -12.75], b: [-1.2, ROOF_Y, -12.75] }, { a: [-3.2, ROOF_Y, -12], b: [-1.2, ROOF_Y, -12] }],
  // 露台的绳子（scene-parts.js：厨房西边往里 1.4 米，两头离南北墙 0.35，中间垂 0.18）
  terrace: [{ a: [r3(KITCHEN.x0 + 1.4), r3(F[2] + 1.8), r3(KITCHEN.z0 + 0.35)], b: [r3(KITCHEN.x0 + 1.4), r3(F[2] + 1.8), r3(KITCHEN.z1 - 0.35)], sag: 0.18 }]
});
export const ROOF_FLOOR_Y = F[2] + 3.34;

// ── 两个新晾衣架（落地架 floorRack、客厅折叠架 foldRack）是真家具，在 interior.js 的 DRY_RACKS 摆，挂衣服的杆从那儿取 ───

/** 屋里的杆从这层的家具零件里认（interior.js floorParts 的结果）：洗衣间晾衣区四根横杆、浴室毛巾架、露台的绳。 */
export function barsFromParts(floor, parts) {
  const out = {};

  if (floor === 1) {
    const rods = (parts || []).filter((p) => p.tag === 'dryLine' && p.s === 'cyl' && Math.abs(p.rot?.[2] || 0) > 1).sort((a, b) => a.at[2] - b.at[2]);
    const bar = (p) => ({ a: [r3(p.at[0] - p.h / 2 + 0.05), p.at[1], p.at[2]], b: [r3(p.at[0] + p.h / 2 - 0.05), p.at[1], p.at[2]] });

    if (rods[0]) out.rod1 = [bar(rods[0])];
    if (rods[1]) out.rod2 = [bar(rods[1])];
    if (rods[2]) out.rod3 = [bar(rods[2]), ...(rods[3] ? [bar(rods[3])] : [])]; // 最短那根算三号杆的延长

    out.rack = dryRackBars('floorRack');
    out.livingRack = dryRackBars('foldRack');
  }

  if (floor === 2) {
    const towel = (parts || []).find((p) => p.tag === 'towelRack' && p.s === 'cyl');

    if (towel) out.towelRack = [{ a: [towel.at[0], towel.at[1], r3(towel.at[2] - towel.h / 2 + 0.06)], b: [towel.at[0], towel.at[1], r3(towel.at[2] + towel.h / 2 - 0.06)] }];

    const rope = (parts || []).find((p) => p.tag === 'rope' && p.s === 'tube');

    if (rope?.pts?.length >= 3) { const [a, m, b] = [rope.pts[0], rope.pts[1], rope.pts.at(-1)]; out.terraceIn = [{ a, b, sag: r3((a[1] + b[1]) / 2 - m[1]) }]; }
  }

  return out;
}

/** 屋里家具里原来画死的几件衣服（晾衣区、旧晾衣架、露台绳上），现在照数据挂，rooms3d.js 合并网格时跳过它们。 */
export function isStaticCloth(p) {
  if (p.tag === 'laundryOut') return true;

  return (p.tag === 'dryLine' || p.tag === 'dryingRack') && p.s === 'box' && p.c !== '#b0b6bc';
}

// ── 长桌上的菜 ──────────────────────────────────────────────────────────
const inKitchen = (d) => !d.room || d.room === 'kitchen';

/** 摆在长桌上的（厨房里、place 是 table 或没写）。旧的在前。 */
export function tableDishes(dishes) {
  return (Array.isArray(dishes) ? dishes : []).filter((d) => d && typeof d === 'object' && inKitchen(d) && (!d.place || d.place === 'table')).sort((a, b) => num(a.at, 0) - num(b.at, 0));
}

/** 冰箱里的（厨房里、place 是 fridge / freezer）。 */
export const fridgeDishes = (dishes) => (Array.isArray(dishes) ? dishes : []).filter((d) => d && inKitchen(d) && (d.place === 'fridge' || d.place === 'freezer'));

/** 长桌一格一格（相对桌子中心，米）：东西两排，南北 11 行；桌上原来的花瓶在当中、一只空盘子在西边那排偏北，让开。 */
const TABLE_ROWS = Array.from({ length: 11 }, (_, i) => r3(-1.5 + i * 0.3));
export const TABLE_SLOTS = Object.freeze(TABLE_ROWS.flatMap((dz) => [-0.29, 0.29].map((dx) => [dx, dz])).filter(([dx, dz]) => !(dx > 0 && Math.abs(dz + 0.9) < 0.2)));
const STACK_MAX = 3; // 摆不下的叠起来，最多叠三层

/** 每道菜摆哪格、叠第几层：[{ d, dx, dz, level }]。 */
export function dishLayout(dishes) {
  const list = tableDishes(dishes), n = TABLE_SLOTS.length;

  return list.slice(0, n * STACK_MAX).map((d, i) => ({ d, dx: TABLE_SLOTS[i % n][0], dz: TABLE_SLOTS[i % n][1], level: Math.floor(i / n) }));
}

const FOOD = [[/汤|羹/, '#e0b46a', 'soup'], [/粥/, '#f1ead6', 'soup'], [/面|粉丝|米线|河粉/, '#ecd38c', 'bowl'], [/饭|饭团|寿司/, '#f6f2e6', 'bowl'], [/青菜|菠菜|白菜|生菜|西兰花|菜心|豆角|黄瓜|沙拉|蔬菜|苦瓜/, '#6f9a4a', 'plate'],
  [/番茄|西红柿|虾|蟹/, '#d9583a', 'plate'], [/蛋/, '#f2c94c', 'plate'], [/豆腐/, '#efe6c8', 'plate'], [/鱼/, '#c9a77a', 'plate'], [/红烧|排骨|肉|鸡|鸭|牛|猪|羊/, '#9a4a2a', 'plate'],
  [/饺子|馄饨|包子|馒头|花卷/, '#f2ead8', 'plate'], [/蛋糕|面包|饼|挞|派|披萨|曲奇/, '#d9a15a', 'plate'], [/土豆|薯/, '#e2c27a', 'plate'], [/水果|苹果|橙|梨|葡萄|草莓/, '#e06a5a', 'plate']];

/** 一道菜长什么样：{ food 颜色, kind: soup 汤碗 / bowl 饭碗面碗 / plate 盘子 }。 */
export function dishLook(name) {
  const n = String(name || ''), hit = FOOD.find(([re]) => re.test(n));

  return hit ? { food: hit[1], kind: hit[2] } : { food: ['#c9a26b', '#8a6a3a', '#b4574a', '#7d8f6a', '#d0a26b'][hashOf(n) % 5], kind: 'plate' };
}

/**
 * 长桌上的菜的零件（build.js 格式，真实坐标）。table：长桌中心 [x, z]（interior.js 的 FIXTURES.kitchen.longTable.at），top：桌面高。
 * 一道菜一盘（一碗）；几人份就再摆几只小碗（最多再摆三只）；放坏了的发灰发绿；留给老爹的压一张小字条。
 */
export function dishParts(dishes, [tx, tz], top) {
  const P = [];

  for (const { d, dx, dz, level } of dishLayout(dishes)) {
    const look = dishLook(d.name), bad = Boolean(d.bad), portions = Math.max(1, Math.min(20, Math.round(num(d.portions, 1)))), tag = 'life:dish';
    const food = bad ? mixHex(look.food, '#7f8a5c', 0.55) : look.food, china = bad ? '#d8d8cc' : '#f6f3ec', rim = bad ? '#a9ad98' : '#c9d6dc';
    const out = dx > 0 ? 1 : -1, cx = tx + dx + out * 0.12, cz = tz + dz, y = top + level * 0.045;

    if (look.kind === 'soup') P.push({ s: 'cyl', rt: 0.085, rb: 0.055, h: 0.065, seg: 14, at: [r3(cx), r3(y + 0.0325), r3(cz)], c: china, tag }, { s: 'cyl', rt: 0.078, rb: 0.078, h: 0.004, seg: 14, at: [r3(cx), r3(y + 0.058), r3(cz)], c: food, tag });
    else if (look.kind === 'bowl') P.push({ s: 'cyl', rt: 0.07, rb: 0.045, h: 0.055, seg: 12, at: [r3(cx), r3(y + 0.0275), r3(cz)], c: china, tag }, { s: 'sphere', r: 0.062, seg: [10, 5], phi: [0, Math.PI * 2], theta: [0, Math.PI / 2], at: [r3(cx), r3(y + 0.045), r3(cz)], sc: [1, 0.45, 1], c: food, tag });
    else {
      const r = portions > 2 ? 0.125 : 0.105;

      P.push({ s: 'cyl', rt: r, rb: r * 0.8, h: 0.016, seg: 16, at: [r3(cx), r3(y + 0.008), r3(cz)], c: china, tag }, { s: 'cyl', rt: r + 0.002, rb: r + 0.002, h: 0.004, seg: 16, at: [r3(cx), r3(y + 0.015), r3(cz)], c: rim, tag });
      P.push({ s: 'sphere', r: r * 0.72, seg: [10, 5], phi: [0, Math.PI * 2], theta: [0, Math.PI / 2], at: [r3(cx), r3(y + 0.016), r3(cz)], sc: [1, 0.38, 1], c: food, tag });
    }

    if (level === 0) for (let k = 0; k < Math.min(3, portions - 1); k++) { const bx = tx + dx - out * (0.06 + k * 0.085); P.push({ s: 'cyl', rt: 0.036, rb: 0.024, h: 0.034, seg: 10, at: [r3(bx), r3(top + 0.017), r3(cz + 0.07)], c: china, tag }, { s: 'cyl', rt: 0.033, rb: 0.033, h: 0.003, seg: 10, at: [r3(bx), r3(top + 0.032), r3(cz + 0.07)], c: food, tag }); }
    if (bad && level === 0) for (const [ox, oz] of [[0.03, -0.02], [-0.04, 0.03]]) P.push({ s: 'sphere', r: 0.012, seg: [6, 4], at: [r3(cx + ox), r3(y + 0.05), r3(cz + oz)], c: '#6d7a4a', tag }); // 长了点毛
    if (d.forOwner && level === 0) P.push({ s: 'box', w: 0.07, h: 0.002, d: 0.05, at: [r3(cx - out * 0.02), r3(top + 0.002), r3(cz - 0.11)], rot: [0, 0.3, 0], c: '#f6e58d', tag });
  }

  return P;
}

// ── 灶台、烧水壶、浴室 ───────────────────────────────────────────────────
const HEAT_RE = /炒|煎|炸|煮|烧|炖|熬|焖|蒸|卤|煲|煨|下锅|焯|烙|爆|煸|汆|涮|热|烫|翻|收汁|出锅/;

/** 灶上开没开火：在做的菜（kitchen.cooking）此刻那一步要火（炒、煮、蒸……）。now：真实时间。 */
export function stoveHeat(cooking, now) {
  for (const c of Array.isArray(cooking) ? cooking : []) {
    if (!c || now >= num(c.readyAt, 0) || now < num(c.startAt, 0)) continue;

    const steps = Array.isArray(c.steps) ? c.steps : [], step = steps.find((s) => num(s?.start, 0) <= now && now < num(s?.end, 0)) || c.now?.step;

    if (!step || HEAT_RE.test(String(step.do || step.what || ''))) return { on: true, name: c.name || '' };
  }

  return { on: false, name: '' };
}

/** 刚泡过茶（10 分钟内）：烧水壶冒热气。tea：kitchen.tea（今天最后一回下午茶）。 */
export const kettleHot = (tea, now) => Boolean(tea && num(tea.at, 0) > 0 && now - num(tea.at, 0) < 10 * MIN && now >= num(tea.at, 0) - MIN);

// ── 智能厨房（2026-11-30）：升降油烟机、洗碗机、冰箱屏。时间都是真实时间（跟 src/kitchen.js 一样）──
/** 做完以后油烟机再抽多久（跟 src/kitchen.js 的 hoodOf 一样）。 */
export const HOOD_TAIL_MS = 5 * MIN;

/**
 * 油烟机此刻升没升着：灶上有锅在做（cooking 的 startAt～readyAt），或者灶上刚出锅的菜五分钟内。每秒按此刻算，不等 30 秒一回的快照。
 * 算不出来（旧数据的菜没带 stove）就信快照里的 hood.on，但快照放了一分钟以上不信（免得关了火还一直升着）。snapAt：快照的真实时间。
 */
export function hoodOn(kitchen, now, snapAt = null) {
  const cooking = Array.isArray(kitchen?.cooking) ? kitchen.cooking : [], dishes = Array.isArray(kitchen?.dishes) ? kitchen.dishes : [];

  if (cooking.some((c) => c && num(c.startAt, 0) <= now && now < num(c.readyAt, 0))) return true;

  const last = Math.max(0, ...dishes.filter((d) => d?.stove).map((d) => num(d.at, 0)));

  if (last > 0 && now - last >= 0 && now - last < HOOD_TAIL_MS) return true;

  return Boolean(kitchen?.hood?.on) && (snapAt == null || Math.abs(now - num(snapAt, now)) < 60e3);
}

/** 洗好以后门缝冒多久水汽；绿灯亮多久（跟冰箱屏一样，十二小时以后不再提）。 */
export const DW_STEAM_MS = 6 * MIN;
export const DW_GREEN_MS = 12 * 60 * MIN;

/**
 * 洗碗机此刻：off 没开过 / 早洗好了不亮；load 她还在往里放碗（start 还没到）；run 在洗（progress 0～1、left 还剩几毫秒）；done 洗好了（steam：刚洗好几分钟门缝冒水汽）。
 * dw：snap.kitchen.dishwasher（{ state:'running'|'done', mode, start, until, doneAt } 或 null）。running 过了 until 就当洗好了（快照还没刷新）。
 */
export function dishwasherState(dw, now) {
  if (!dw || typeof dw !== 'object') return { state: 'off' };

  const start = num(dw.start, 0), until = num(dw.until, 0), mode = dw.mode === 'quick' ? 'quick' : 'standard';

  if (dw.state === 'running' && until > now) {
    if (start > now) return { state: 'load', mode };

    const span = Math.max(MIN, until - start);

    return { state: 'run', mode, left: until - now, progress: Math.min(1, Math.max(0, (now - start) / span)) };
  }

  if (dw.state !== 'running' && dw.state !== 'done') return { state: 'off' };

  const doneAt = num(dw.doneAt, 0) || until, since = now - doneAt;

  if (!(doneAt > 0) || since >= DW_GREEN_MS) return { state: 'off' };

  return { state: 'done', mode, steam: since >= 0 && since < DW_STEAM_MS };
}

/** 冰箱屏上的提醒：soon 有快坏的、bad 有放坏的（kitchen.counts，旧数据没有就都不亮）。 */
export const fridgeAlerts = (kitchen) => { const c = kitchen?.fridge || kitchen?.counts; return { soon: num(c?.soon, 0) > 0, bad: num(c?.bad, 0) > 0 }; }; // 2026-11-30 优先读冰箱里单独的数（kitchen.fridge），旧快照退回整个厨房的

/** 浴室：二楼泡澡 / 冲澡、一楼冲澡。now：本机时间。 */
export function bathFx(bathroom, now) {
  const b = bathroom?.busy, w = bathroom?.busyWc, on = (x) => Boolean(x && num(x.until, 0) > now);

  return { tub: on(b) && b.how === 'soak', shower2: on(b) && b.how !== 'soak', shower1: on(w) };
}

// ── 垃圾 ─────────────────────────────────────────────────────────────
/** 粉碎机在不在转。trash：snap.trash（src/trash.js 的 trashSnapshot），now：本机时间。 */
export function shredderState(trash, now) {
  const s = trash?.shredder, until = num(s?.busyUntil, 0);

  return until > now ? { busy: true, left: until - now } : { busy: false, left: 0 };
}

/** 一只垃圾桶：fill 满了几成、桶边堆了几袋（最多画三袋）、盖子顶起来没有。 */
export function binLook(bin) {
  const raw = num(bin?.fill, 0), fill = Math.max(0, Math.min(1, raw)), bags = Math.max(0, Math.min(3, Math.round(num(bin?.bags, 0))));

  return { fill, bags, bagTop: fill >= 0.35, lidUp: fill > 0.8, over: raw > 1 }; // over：满出来了，桶边撒一圈
}

/** 粉碎机放哪：真家具在 park.js（院子里门前正路东边，正面朝西对着路），这里只转一下手。 */
export const SHREDDER = SHREDDER_FIXTURE;

// ── 手上拿着的 ─────────────────────────────────────────────────────────
export const HELD_KINDS = Object.freeze(['knife', 'spatula', 'wok', 'pot', 'bowl', 'whisk', 'chopsticks', 'plate', 'sponge', 'dish', 'toothbrush', 'towel', 'hairdryer', 'broom', 'mop', 'watering', 'rod', 'book', 'teacup', 'cookie', 'sketchbook', 'notebook', 'pencil', 'rag', 'vacuum', 'duster', 'spray', 'bucket', 'trash', 'laundry', 'umbrella', 'phone', 'other']);
const HELD_ALIAS = Object.freeze({ tea: 'teacup', cup: 'teacup', fishing: 'rod', can: 'watering' });
const heldKind = (k) => { const x = HELD_ALIAS[k] || k;

  return HELD_KINDS.includes(x) ? x : 'other'; };
export const OUTDOOR_ROOMS = new Set(['porch', 'terrace', 'rooftop', 'gallery', 'garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach', 'park', 'houchao']);

/** 手上拿着什么（where.holding）：过了 until 就是空手。返回 kind 或 ''。 */
export function heldOf(where, now) {
  const h = where?.holding;

  if (!h || typeof h !== 'object') return '';
  if (num(h.until, 0) > 0 && num(h.until, 0) <= now) return '';

  return heldKind(h.kind);
}

/** 两只手上各拿什么（最多两样，先右手后左手）：holding.items 有就按它（炒菜 ['wok', 'spatula']），没有就是 holding.kind 那一样。 */
export function heldItems(where, now) {
  const first = heldOf(where, now);

  if (!first) return [];

  const items = Array.isArray(where.holding.items) ? where.holding.items.filter((k) => typeof k === 'string' && k).slice(0, 2).map(heldKind) : [];

  return items.length > 0 ? items : [first];
}

/** 伞撑没撑开：下雨、人在外头（或正走在外面）才撑。 */
export const umbrellaOpen = (where, { outing = false, rain = false } = {}) => Boolean(rain && (outing || OUTDOOR_ROOMS.has(String(where?.room || '')) || where?.houchao));

// ── 家具的小动静 ─────────────────────────────────────────────────────────
/** 坐在哪件东西上：她在 room，spot 认得出 re。 */
export const sittingOn = (where, room, re) => Boolean(where && where.room === room && re.test(String(where.spot || '')));

/** 挂钟三根针的角度（弧度，从 12 点顺时针），按北京时间。 */
export function clockAngles(realMs) {
  const d = new Date(num(realMs, Date.now()) + 8 * 3600e3), s = d.getUTCSeconds() + d.getUTCMilliseconds() / 1000, m = d.getUTCMinutes() + s / 60, h = (d.getUTCHours() % 12) + m / 60;

  return { h: (h / 12) * Math.PI * 2, m: (m / 60) * Math.PI * 2, s: (Math.floor(s) / 60) * Math.PI * 2 };
}

/** 晾着的衣服晃多大（弧度）：外头看风，屋里开着除湿机微微动。 */
export const swayAmp = (outdoor, wind = 2, fan = false) => (outdoor ? Math.min(0.32, 0.04 + num(wind, 2) * 0.026) : fan ? 0.018 : 0.006);

// ── 2026-11-28 屋里乱不乱（snap.mess：每间屋 0～1，灰、垃圾、水槽堆的、桶满出来的）────────────────
/** 乱到哪一档：0 干净、1 有点灰（>0.3）、2 乱（>0.6，散着小垃圾、墙根积灰）、3 很乱（>0.85）。 */
export const messBucket = (v) => { const x = num(v, 0);

  if (x > 0.85) return 3;

  if (x > 0.6) return 2;

  return x > 0.3 ? 1 : 0; };
const MESS_N = Object.freeze({ specks: [0, 14, 26, 42], litter: [0, 0, 5, 11], fluff: [0, 0, 6, 12], tint: [0, 0.05, 0.1, 0.16] });

const areaBounds = (a) => (a.shape === 'circle' ? { x0: a.x - a.r, x1: a.x + a.r, z0: a.z - a.r, z1: a.z + a.r } : { x0: a.x0, x1: a.x1, z0: a.z0, z1: a.z1 });

/** 墙根的一点：圆屋子贴着圆墙，方屋子贴着四边。 */
function wallPoint(area, box, rand) {
  if (area.shape === 'circle') { const a = rand() * Math.PI * 2, d = area.r - 0.22 - rand() * 0.15;

    return [r3(area.x + Math.sin(a) * d), r3(area.z - Math.cos(a) * d)]; }

  const side = Math.floor(rand() * 4), t = rand(), m = 0.2 + rand() * 0.12, along = (a0, a1) => r3(a0 + t * (a1 - a0));

  return [[r3(box.x0 + m), along(box.z0, box.z1)], [r3(box.x1 - m), along(box.z0, box.z1)], [along(box.x0, box.x1), r3(box.z0 + m)], [along(box.x0, box.x1), r3(box.z1 - m)]][side];
}

/**
 * 一间屋乱成什么样：撒在哪些点上（真实坐标，地面高 y）。同一间屋每次撒在同样的地方（种子按屋名），档位升上去只是多撒几颗。
 * 不撒进家具底下、不撒出屋。返回 { floor, y, bucket, specks: [[x, z, 转角, 大小]], litter: [[x, z, 转角, 0 纸团 / 1 包装纸]], fluff: [[x, z, 大小]], tint }；干净或不认识的屋 null。
 */
export function messLayout(room, value) {
  const r = ROOMS[room], b = messBucket(value);

  if (!r || b === 0) return null;

  const floor = r.floor, y = LAYOUT.floors[floor], box = areaBounds(r.area), rand = rng(hashOf(room) * 7919 + 13);
  const ok = (x, z) => roomAt(floor, x, z) === room && !bodyBlocked(floor, x, z, y - 0.3);
  const scatter = (n, pick) => { const out = [];

    for (let tries = 0; out.length < n && tries < n * 40; tries++) { const p = pick();

      if (ok(p[0], p[1])) out.push(p); }

    return out; };
  const anywhere = () => [r3(box.x0 + rand() * (box.x1 - box.x0)), r3(box.z0 + rand() * (box.z1 - box.z0))];
  const specks = scatter(MESS_N.specks[b], () => [...anywhere(), r3(rand() * 6.28), r3(0.6 + rand() * 0.8)]);
  const litter = scatter(MESS_N.litter[b], () => [...anywhere(), r3(rand() * 6.28), rand() < 0.55 ? 0 : 1]);
  const fluff = scatter(MESS_N.fluff[b], () => [...wallPoint(r.area, box, rand), r3(0.7 + rand() * 0.7)]);
  // 地面发灰：按 0.5 米一格铺，格子中心在这间屋里才铺（圆客厅里隔出来的门厅、卫生间不跟着灰）
  const cells = [];

  for (let x = box.x0 + 0.25; x < box.x1; x += 0.5) for (let z = box.z0 + 0.25; z < box.z1; z += 0.5) if (roomAt(floor, x, z) === room) cells.push([r3(x), r3(z)]);

  const tint = { cells, opacity: MESS_N.tint[b] };

  return { floor, y, bucket: b, specks, litter, fluff, tint };
}

// ── 2026-11-28 屋里屋外放着的垃圾袋（snap.trash.bags）────────────────────────────
const bagCount = (bag) => Object.values(bag?.kinds || {}).reduce((n, v) => n + Math.max(0, num(v, 0)), 0);

/** 屋里一袋放哪：spot 认得出（跟人站位同一套）就在那旁边，认不出就进门那儿往屋里一点，再不行放屋子默认站的地方旁边。 */
function indoorBase(room, spot, r) {
  const floor = r.floor, y = LAYOUT.floors[floor], clear = (x, z) => roomAt(floor, x, z) === room && !bodyBlocked(floor, x, z, y - 0.3);
  const hit = spot && r.spots?.find(([re]) => re.test(spot));

  if (hit) {
    const p = placeOf({ room, spot }, 0, LAYOUT, { open: floor, rooms: ROOMS }), a = (p.face * Math.PI) / 180, x = p.at[0] + Math.cos(a) * 0.38, z = p.at[2] + Math.sin(a) * 0.38;

    if (clear(x, z)) return { floor, at: [r3(x), y, r3(z)] };
  }

  const door = DOORS.find((d) => d.floor === floor && d.rooms.includes(room));

  if (door) {
    const [sx, sz] = r.spot, dx = sx - door.at[0], dz = sz - door.at[1], L = Math.hypot(dx, dz) || 1;

    for (const k of [0.6, 0.9, 1.3]) { const x = door.at[0] + (dx / L) * k + (dz / L) * 0.45, z = door.at[1] + (dz / L) * k - (dx / L) * 0.45;

      if (clear(x, z)) return { floor, at: [r3(x), y, r3(z)] }; }
  }

  return { floor, at: [r3(r.spot[0] + 0.4), y, r3(r.spot[1] + 0.3)] };
}

/** 一袋放在哪个基准点：屋里见 indoorBase；外头的按 OUTDOOR_PLACES（spot 一字不差）/ 那地方站的点，往旁边挪一点。 */
function bagBase(bag) {
  const room = String(bag?.room || ''), spot = String(bag?.spot || ''), r = ROOMS[room];

  if (r) return indoorBase(room, spot, r);

  const place = OUTDOOR_PLACES[spot]?.room === room ? OUTDOOR_PLACES[spot] : null;

  if (place) return { floor: null, at: [r3(place.at[0] + 0.45), r3(place.y - 0.1), r3(place.at[1] + 0.2)] };

  const o = ROOM_SPOTS[room];

  return o ? { floor: null, at: [r3(o.at[0] + 0.45), r3(o.at[1] - 0.1), r3(o.at[2] + 0.2)] } : null;
}

/** 每一袋画在哪、多大、漏不漏、招不招苍蝇：[{ id, floor（外头 null）, room, at, size, lumps, hazard, leak（水渍半径，0 不画）, flies（几只） }]。同一处的几袋挨着堆。 */
export function bagLayout(bags) {
  const out = [], count = new Map();

  for (const bag of (Array.isArray(bags) ? bags : []).slice(0, 24)) {
    const base = bag && typeof bag === 'object' ? bagBase(bag) : null;

    if (!base) continue;

    const key = `${base.floor}:${base.at[0]}:${base.at[2]}`, k = count.get(key) || 0, a = k * 2.1, d = k ? 0.26 + Math.floor(k / 3) * 0.12 : 0;
    count.set(key, k + 1);
    const n = bagCount(bag), leak = Math.max(0, Math.min(1, num(bag.leak, 0))), smell = Math.max(0, Math.min(1, num(bag.smell, 0)));
    out.push({ id: String(bag.id ?? out.length), floor: base.floor, room: bag.room, at: [r3(base.at[0] + Math.cos(a) * d), base.at[1], r3(base.at[2] + Math.sin(a) * d)], size: r3(0.75 + 0.08 * Math.min(6, n || 2)), lumps: bag.mixed ? 2 : 1, hazard: num(bag.kinds?.hazard, 0) > 0, leak: leak > 0.3 ? r3(0.12 + leak * 0.32) : 0, flies: smell > 0.5 ? Math.round(2 + smell * 4) : 0 });
  }

  return out;
}

// ── 2026-11-28 走路像纸片人一蹦一蹦（立牌在 3D 里走）─────────────────────────────
/** stepLen 一步多远（米，走路 1.4 米/秒时约 2.2 步/秒），height 蹦多高，roll 左右歪（弧度），squash / stretch 落地压扁、半空拉长，turn 翻面要几秒，settle 站定时那一蹦几秒。 */
export const HOP = Object.freeze({ stepLen: 0.64, height: 0.07, roll: 0.09, squash: 0.08, stretch: 0.04, turn: 0.18, settle: 0.32, settleH: 0.035 });

/** 走到第 phase 步（1 步 1 个整数）时：往上蹦多高、横竖缩放、左右歪多少（弧度）。落地那一下压扁一点，蹦到顶拉长一点，每一步往另一边歪。 */
export function hopPose(phase) {
  const f = phase - Math.floor(phase), land = Math.cos(Math.PI * f) ** 8; // 落地附近 1，半空 0
  const sy = 1 + HOP.stretch * Math.sin(Math.PI * f) ** 2 - HOP.squash * land;

  return { y: r3(HOP.height * Math.sin(Math.PI * f)), sy: r3(sy), sx: r3(1 / Math.sqrt(sy)), roll: r3(HOP.roll * Math.sin(Math.PI * phase) * 0.6) };
}

/** 到了站定时最后轻轻一蹦：t 是站定后过了几秒。 */
export function settlePose(t) {
  if (!(t >= 0) || t >= HOP.settle) return { y: 0, sy: 1, sx: 1 };

  const k = t / HOP.settle, sy = 1 - HOP.squash * 0.7 * Math.sin(Math.PI * k) * (1 - k);

  return { y: r3(HOP.settleH * Math.sin(Math.PI * k)), sy: r3(sy), sx: r3(1 / Math.sqrt(sy)) };
}

// ── 2026-11-28 每层一台扫地机器人（snap.robots）───────────────────────────────
// 在哪间屋扫：按割草机那样一行一行来回扫（0.3 米一行），扫完再沿着墙边绕一圈，再从头来；只走空着的地（不钻家具底下、不出屋）。
// 扫到哪按真实时间算（谁打开页面看到的都在同一处）；回座的时候从此刻的位置走回去（同一间屋按空地绕，别的屋走路网穿门）。
export const ROBOT = Object.freeze({ speed: 0.28, cell: 0.3, r: 0.165 });
const robotCache = new Map();

/** 一间屋能扫的格子：{ x0, z0, at(i,k), has(i,k), list: [[i,k]] }。 */
function robotGrid(floor, room) {
  const r = ROOMS[room];

  if (!r || r.floor !== floor) return null;

  const box = areaBounds(r.area), y = LAYOUT.floors[floor], c = ROBOT.cell, x0 = box.x0 + 0.2, z0 = box.z0 + 0.2, set = new Set(), list = [];
  const ni = Math.floor((box.x1 - 0.2 - x0) / c), nk = Math.floor((box.z1 - 0.2 - z0) / c);

  for (let k = 0; k <= nk; k++) for (let i = 0; i <= ni; i++) { const x = x0 + i * c, z = z0 + k * c;

    if (roomAt(floor, x, z) === room && !bodyBlocked(floor, x, z, y - 1.2)) { set.add(`${i},${k}`); list.push([i, k]); } } // 只看贴地 0.1 米以内的（桌子床底下能钻进去）

  // 只留连成一片的最大那块（被家具隔开的小角落够不着，就不去）
  const seen = new Set(), comps = [];

  for (const [i0, k0] of list) {
    if (seen.has(`${i0},${k0}`)) continue;

    const comp = [], q = [[i0, k0]];
    seen.add(`${i0},${k0}`);

    for (let h = 0; h < q.length; h++) { const [i, k] = q[h]; comp.push(q[h]);

      for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const key = `${i + di},${k + dk}`; if (set.has(key) && !seen.has(key)) { seen.add(key); q.push([i + di, k + dk]); } } }

    comps.push(comp);
  }

  const main = comps.sort((a, b) => b.length - a.length)[0] || [], keep = new Set(main.map(([i, k]) => `${i},${k}`));
  const at = (i, k) => [r3(x0 + i * c), r3(z0 + k * c)];

  return { x0, z0, list: main, has: (i, k) => keep.has(`${i},${k}`), at, cellOf: (x, z) => [Math.round((x - x0) / c), Math.round((z - z0) / c)], free: (x, z) => !bodyBlocked(floor, x, z, y - 1.2) };
}

/** 格子里从 a 走到 b（四邻 BFS），返回经过的格子 [[i,k]]（不含 a）。走不通就直接到 b。 */
function gridPath(g, a, b) {
  const key = ([i, k]) => `${i},${k}`, prev = new Map([[key(a), null]]), q = [a];

  for (let h = 0; h < q.length; h++) {
    const cur = q[h];

    if (cur[0] === b[0] && cur[1] === b[1]) break;

    for (const [di, dk] of [[1, 0], [-1, 0], [0, 1], [0, -1]]) { const nx = [cur[0] + di, cur[1] + dk];

      if (g.has(...nx) && !prev.has(key(nx))) { prev.set(key(nx), cur); q.push(nx); } }
  }

  if (!prev.has(key(b))) return [b];

  const out = [];

  for (let p = b; p && key(p) !== key(a); p = prev.get(key(p))) out.unshift(p);

  return out;
}

/** 两个格子之间能不能直着过去（中间每 0.1 米都在空地上）。 */
function straight(g, a, b) {
  const n = Math.max(1, Math.ceil(Math.hypot(b[0] - a[0], b[1] - a[1]) * 6)), [ax, az] = g.at(...a), [bx, bz] = g.at(...b);

  for (let s = 1; s < n; s++) { const t = s / n, i = Math.round(a[0] + (b[0] - a[0]) * t), k = Math.round(a[1] + (b[1] - a[1]) * t);

    if (!g.has(i, k) || !g.free(ax + (bx - ax) * t, az + (bz - az) * t)) return false; } // 每 0.05 米真看一眼有没有家具

  return true;
}

/** 一串格子连成路：挨着的直着走，中间隔着家具的按格子绕过去。 */
function chainCells(g, cells) {
  const out = [];

  for (const c of cells) {
    const last = out.at(-1);

    if (last && !straight(g, last, c)) out.push(...gridPath(g, last, c));
    else out.push(c);
  }

  return out;
}

/** 墙边那一圈：有一边挨不着空地的格子，绕着屋子中心按方位排好。 */
function edgeCells(g, room) {
  const lab = ROOMS[room].label, edge = g.list.filter(([i, k]) => [[1, 0], [-1, 0], [0, 1], [0, -1]].some(([di, dk]) => !g.has(i + di, k + dk)));

  return edge.map((c) => { const [x, z] = g.at(...c);

    return [Math.atan2(x - lab[0], -(z - lab[1])), c]; }).sort((a, b) => a[0] - b[0]).map((x) => x[1]);
}

/** 灯室（第 4 层，没在 ROOMS 里）：沿着透镜和玻璃之间那一圈的空当（东南边那一段，躺椅、躺床、梯子口、空调都让开）来回扫三圈。 */
function lampLoop() {
  const y = LAYOUT.floors[4] + 0.78, pts = [];

  for (const [i, r] of [1.72, 1.95, 2.18].entries()) { const azs = []; for (let az = 84; az <= 190; az += 4) azs.push(az);

    for (const az of i % 2 ? azs.reverse() : azs) { const a = (az * Math.PI) / 180; pts.push([r3(Math.sin(a) * r), r3(-Math.cos(a) * r)]); } }

  return { pts: [...pts, ...[...pts].reverse()], y };
}

/** 扫地的一圈路线：{ pts: [[x, z]], cum, len, y }。room 在这层认不出就扫充电座那间。 */
export function robotLoop(floor, room) {
  const key = `${floor}:${room}`;

  if (robotCache.has(key)) return robotCache.get(key);

  let out = null;

  if (floor === 4) out = lampLoop();
  else {
    const g = robotGrid(floor, room);

    if (g && g.list.length > 0) {
      const rows = new Map();

      for (const c of g.list) { if (!rows.has(c[1])) rows.set(c[1], []); rows.get(c[1]).push(c); }

      const seq = [];

      [...rows.keys()].sort((a, b) => a - b).forEach((k, n) => {
        const cells = rows.get(k).sort((a, b) => a[0] - b[0]), runs = [];

        for (const c of cells) { const run = runs.at(-1); if (run && c[0] === run.at(-1)[0] + 1) run.push(c); else runs.push([c]); }

        const ends = runs.map((run) => [run[0], run.at(-1)]);

        for (const [a, b] of n % 2 ? ends.reverse().map(([a, b]) => [b, a]) : ends) seq.push(a, b); // 一行往东、下一行往西
      });

      const path = chainCells(g, [...seq, ...edgeCells(g, room), seq[0]]);
      out = { pts: path.map((c) => g.at(...c)), y: LAYOUT.floors[floor] };
    }
  }

  if (!out) return null;

  const cum = [0];

  for (let i = 1; i < out.pts.length; i++) cum.push(cum[i - 1] + Math.hypot(out.pts[i][0] - out.pts[i - 1][0], out.pts[i][1] - out.pts[i - 1][1]));

  const res = { ...out, cum, len: cum.at(-1) || 0.01 };
  robotCache.set(key, res);

  return res;
}

/** 一串点上走到 s 米处：{ at: [x, z], dir: 方位角（度） }。loop 为 true 时绕回开头。 */
export function alongPath(path, s, loop = true) {
  const { pts, cum, len } = path;

  if (pts.length < 2) return { at: pts[0] || [0, 0], dir: 0, done: true };

  const d = loop ? ((s % len) + len) % len : Math.min(s, len);
  let lo = 1, hi = pts.length - 1;

  while (lo < hi) { const m = (lo + hi) >> 1; if (cum[m] < d) lo = m + 1; else hi = m; } // 二分：点多（一间大屋两千来个）

  const i = lo;

  const a = pts[i - 1], b = pts[i], t = Math.max(0, Math.min(1, (d - cum[i - 1]) / (cum[i] - cum[i - 1] || 1)));

  return { at: [r3(a[0] + (b[0] - a[0]) * t), r3(a[1] + (b[1] - a[1]) * t)], dir: (Math.atan2(b[0] - a[0], -(b[1] - a[1])) * 180) / Math.PI, done: !loop && s >= len };
}

/** 从 from（[x, z]，在 room 里）回到充电座前 home：同一间屋在空地上绕，别的屋按家里的路网穿门（routeOf 是 walk.js 的 walkRoute）。 */
export function robotReturnPath(floor, room, from, dockRoom, home, routeOf) {
  let pts;

  if (floor === 4 || !ROOMS[room] || room === dockRoom) {
    const g = floor === 4 ? null : robotGrid(floor, dockRoom);

    if (g) { const a = g.cellOf(...from), b = g.cellOf(...home); pts = [from, ...(g.has(...a) && g.has(...b) ? gridPath(g, a, b).map((c) => g.at(...c)) : []), home]; } else pts = [from, home];
  } else {
    const y = LAYOUT.floors[floor];

    pts = routeOf(room, [from[0], y, from[1]], dockRoom, [home[0], y, home[1]]).pts.map((p) => [p.at[0], p.at[2]]);
  }

  const cum = [0];

  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + Math.hypot(pts[i][0] - pts[i - 1][0], pts[i][1] - pts[i - 1][1]));

  return { pts, cum, len: cum.at(-1) || 0.01 };
}

// ── 2026-11-28 扫地机器人真的会躲（老大）：底下那条按时间走的路线不变，实际开的时候看前面有没有人、垃圾袋、晾衣架腿 ──
// 前面 0.35 米内有东西：减速、停、原地转，绕过去（路线上被挡住的那几点跳过去，接着前面空着的点）；绝不穿过去。
// 碰到家具边（下一步就要压到家具）：停一下、往后退一点、转个角度再走（像真机器人撞了一下）。
export const AVOID = Object.freeze({ keep: 0.08, look: 0.35, turnDeg: 200, rotateIn: 35, catchUp: 1.8, bump: 0.42 });

/** 这一点机器人能不能开过去：0～3 层看贴地 0.1 米内有没有家具、在不在屋里；灯室在透镜和玻璃之间那一圈。 */
export function robotFree(floor, x, z) {
  if (floor === 4) { const r = Math.hypot(x, z);

    return r > 1.45 && r < 2.52; }

  const y = LAYOUT.floors[floor];

  const inDoor = () => DOORS.some((d) => d.floor === floor && Math.hypot(x - d.at[0], z - d.at[1]) < Math.max(0.45, d.w / 2)); // 门口那一小截不算哪间屋，也能过

  return (Boolean(roomAt(floor, x, z)) || inDoor()) && !bodyBlocked(floor, x, z, y - 1.2);
}

const segInfo = (o, a, b) => { const dx = b[0] - a[0], dz = b[1] - a[1], L = dx * dx + dz * dz || 1e-9, t = ((o.x - a[0]) * dx + (o.z - a[1]) * dz) / L, tc = Math.max(0, Math.min(1, t));

  return { t, d: Math.hypot(o.x - a[0] - tc * dx, o.z - a[1] - tc * dz) }; };
const bearing = (dx, dz) => (Math.atan2(dx, -dz) * 180) / Math.PI;
const wrap = (a) => ((((a + 180) % 360) + 360) % 360) - 180;

/**
 * 一帧的开法。st：{ pos: [x, z], head（度）, bumpT, bumpDir }；pathPoint(s) → { at, dir }（底下那条路线 s 米处）；s 此刻路线走到哪；
 * obstacles：[{ x, z, r }]（人、垃圾袋、晾衣架腿）；free(x, z) 能不能开过去；speed 米/秒。返回新的 st（多一个 mode：follow 跟着路线 / skip 跳过挡住的那段 / avoid 绕开 / turn 原地转 / slow 前面有东西减速 / bump 撞了一下）。
 */
export function robotSteer(st, { pathPoint, s, obstacles = [], free = () => true, dt, speed = ROBOT.speed }) {
  const keep = (o) => o.r + ROBOT.r + AVOID.keep, pos = st.pos, rad = (st.head * Math.PI) / 180, fx = Math.sin(rad), fz = -Math.cos(rad);

  if (st.bumpT > 0) { // 撞了一下：先停、再退、再转
    const t = st.bumpT - dt;
    let p = pos, head = st.head;

    if (st.bumpT < AVOID.bump - 0.12 && st.bumpT > 0.16) { const back = [pos[0] - fx * 0.3 * dt, pos[1] - fz * 0.3 * dt]; if (free(...back)) p = back; }
    else if (st.bumpT <= 0.16) head += (st.bumpDir || 1) * 240 * dt;

    return { ...st, pos: p, head, bumpT: Math.max(0, t), mode: 'bump' };
  }

  const inside = (x, z) => obstacles.find((o) => Math.hypot(x - o.x, z - o.z) < keep(o));
  let ss = s, tgt = pathPoint(ss), mode = 'follow';

  for (let k = 0; k < 60 && inside(...tgt.at); k++) { ss += 0.1; tgt = pathPoint(ss); mode = 'skip'; } // 路线上被挡住的那段跳过去

  let aim = tgt.at;

  let around = null;

  for (const o of obstacles) { // 直着过去会擦到：从它旁边绕
    const { t, d } = segInfo(o, pos, aim);

    if (t > 0 && t < 1 && d < keep(o) && Math.hypot(o.x - pos[0], o.z - pos[1]) > 0.02) {
      const vx = aim[0] - pos[0], vz = aim[1] - pos[1], L = Math.hypot(vx, vz) || 1, side = Math.sign(vx * (o.z - pos[1]) - vz * (o.x - pos[0])) || 1;
      const px = (vz / L) * side, pz = (-vx / L) * side; // 往远离它的那一侧
      aim = [o.x + px * (keep(o) + 0.12), o.z + pz * (keep(o) + 0.12)];
      mode = 'avoid'; around = o;
      break;
    }
  }

  const dx = aim[0] - pos[0], dz = aim[1] - pos[1], dist = Math.hypot(dx, dz);

  if (dist < 0.004) return { ...st, pos: aim, head: st.head + wrap(tgt.dir - st.head) * Math.min(1, dt * 5), mode };

  const diff = wrap(bearing(dx, dz) - st.head), turn = Math.max(-AVOID.turnDeg * dt, Math.min(AVOID.turnDeg * dt, diff)), head = st.head + turn;

  if (Math.abs(diff) > AVOID.rotateIn) return { ...st, head, mode: mode === 'follow' ? 'turn' : mode }; // 先原地转过去

  // 前面 0.35 米内有东西：减速，贴上去就停
  let ahead = Infinity;

  for (const o of obstacles) { if (o === around) continue; // 正在绕的那个不算挡在前面

    const ox = o.x - pos[0], oz = o.z - pos[1], along = ox * fx + oz * fz, lat = Math.abs(ox * fz - oz * fx);

    if (along > 0 && lat < keep(o)) ahead = Math.min(ahead, along - keep(o)); }

  const slow = ahead < AVOID.look ? Math.max(0, Math.min(1, ahead / AVOID.look)) : 1, v = Math.min(dist / dt, speed * AVOID.catchUp) * slow, h2 = (head * Math.PI) / 180;
  const next = [pos[0] + Math.sin(h2) * v * dt, pos[1] - Math.cos(h2) * v * dt];

  if (v > 0 && !free(...next)) {
    const direct = [pos[0] + (dx / dist) * v * dt, pos[1] + (dz / dist) * v * dt]; // 沿着墙边、门框蹭过去：直着朝目标挪一点能过就过

    if (free(...direct)) return { ...st, pos: [r3(direct[0]), r3(direct[1])], head, mode: 'slide' };

    return { ...st, head, bumpT: AVOID.bump, bumpDir: -(st.bumpDir || 1), mode: 'bump' }; // 下一步要压到家具：撞了一下
  }

  return { ...st, pos: [r3(next[0]), r3(next[1])], head, mode: slow < 1 ? (slow === 0 ? 'stop' : 'slow') : mode };
}
