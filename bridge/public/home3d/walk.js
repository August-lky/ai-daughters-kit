// 3D 家：她们换屋子怎么走过去（2026-11-06，方案第 3 阶段「换屋子沿楼梯走过去，不瞬移」）。纯计算，不依赖 Three.js，scripts/test-home3d.mjs 测。
// 一张路网：每层的门和屋里能走的点，楼层之间走旋梯（跟 interior.js 画的踏步同一个算法）；值班室到灯室原来爬梯子，2026-11-28 换成旋转楼梯（interior.js 的 LAMP_STAIR）。
// 什么时候走、走到哪都照数据（接口 where 变了才走），这里只算中间这段路，不编她们没做的事。
import { LAYOUT, BASE_Y, bearingOf } from './logic.js';
import { STAIR, STAIR_TOP_Z, DESIGN, housePoint } from './plan.js';
import { PARK_LINES, PIER, ROOF_STAIR, groundY, sampleLine } from './terrain.js';
import { buildWanderNet, wanderLoop } from './wander.js'; // 2026-11-20 岛上到处走
import { LAMP_STAIR } from './interior.js';

const STAIR_D = DESIGN.STAIR.c;

const F = LAYOUT.floors;
const r2 = (v) => Math.round(v * 100) / 100;

/** 值班室上灯室的旋转楼梯：一级一级踩着踏步中间那圈绕上去，最后一步就是灯室的口子（la1）。 */
function lampHelix() {
  const S = LAMP_STAIR, [cx, cz] = S.c, out = [];

  for (let i = 0; i < S.n - 1; i++) { const a = ((S.startAz + i * S.step) * Math.PI) / 180;

    out.push([r2(cx + Math.sin(a) * S.rw), r2(S.yFrom + ((i + 1) / S.n) * (S.yTo - S.yFrom)), r2(cz - Math.cos(a) * S.rw)]); }

  return out;
}
/** 楼梯底下进去的那一点：第一级外边一点。 */
const lampStairFoot = () => { const S = LAMP_STAIR, a = (S.startAz * Math.PI) / 180;

  return [Math.round((S.c[0] + Math.sin(a) * (S.rw + 0.5)) * 100) / 100, Math.round((S.c[1] - Math.cos(a) * (S.rw + 0.5)) * 100) / 100]; };

/** 旋梯的一段：从 yFrom 绕着中柱上到 yTo。startAz、步数跟 interior.js 的 spiral 一样，脚踩在踏步上。 */
function helix(yFrom, yTo, startAz) {
  const [cx, cz] = STAIR.c, R = STAIR.r * 0.52, n = Math.max(8, Math.round((yTo - yFrom) / 0.2));
  const out = [];

  for (let i = 0; i < n; i++) {
    const a = ((startAz + i * 26) * Math.PI) / 180;
    out.push([r2(cx + Math.sin(a) * R), r2(yFrom + ((i + 1) / n) * (yTo - yFrom)), r2(cz - Math.cos(a) * R)]);
  }

  return out;
}

const n = (x, y, z, out = false) => { const [wx, wz] = housePoint(x, z);

  return { at: [wx, y, wz], out }; };

/** 已经是真实坐标的点：直楼梯首尾、门廊下来的第一块石板。 */
const real = (x, y, z, out = false) => ({ at: [x, y, z], out });
/** 旋梯边上的点：跟着旋梯整个外推，离旋梯的距离不变。 */
const byStair = (x, y, z) => ({ at: [Math.round((x + STAIR.c[0] - STAIR_D[0]) * 1000) / 1000, y, Math.round((z + STAIR.c[1] - STAIR_D[1]) * 1000) / 1000], out: false });
const zt = STAIR_TOP_Z - 2.8, midY = (F[1] + F[2]) / 2, YARD = 2.18;
const RS = ROOF_STAIR, ROOF_Y = F[2] + 3.34;
const roofStairVia = Array.from({ length: 11 }, (_, i) => { const t = (i + 1) / 12; return [RS.x, Math.round((F[2] + (ROOF_Y - F[2]) * t) * 100) / 100, Math.round((RS.z0 + (RS.z1 - RS.z0) * t) * 100) / 100]; });
// 2026-12-19 直通电梯（plan-design.js 的 LIFT）：每站三个点——井道里（eC，lift）、电梯门（eD，圆墙上）、门里一步（eI）；
// 门正对着旋梯背后，进出都往东北拐（eJ）绕开旋梯，值班室再绕开上灯室的小旋梯（eK）。外廊那站从井道过一小段廊桥上外廊，沿外廊走到门口（gal）。
const LIFT = DESIGN.LIFT;
const pAz = (azDeg, r, y, extra = {}) => { const a = (azDeg * Math.PI) / 180;

  return { at: [r2(Math.sin(a) * r), r2(y), r2(-Math.cos(a) * r)], out: false, ...extra }; };
const LIFT_NODES = Object.fromEntries([
  ...LIFT.stops.map((f) => [`eC${f}`, pAz(LIFT.az, LIFT.r, F[f], { out: true, lift: true })]),
  ...[0, 1, 2, 3].map((f) => [`eD${f}`, pAz(LIFT.az, DESIGN.FLOOR_R[f] + DESIGN.WALL / 2, F[f])]),
  ['eJ0', pAz(335, 3.9, F[0])],
  ['eI1', pAz(322, 4.9, F[1])], ['eJ1', pAz(340, 3.9, F[1])],
  ['eI2', pAz(322, 4.6, F[2])], ['eJ2', pAz(340, 3.9, F[2])],
  ['eI3', pAz(326, 4.0, F[3])], ['eJ3', real(-0.9, F[3], -3.4)], ['eK3', real(2.3, F[3], -3)],
  ['eD4', pAz(LIFT.az, 4.95, F[4], { out: true })], ['gA', pAz(300, 4.55, F[4], { out: true })], ['gB', pAz(260, 4.55, F[4], { out: true })], ['gC', pAz(225, 4.55, F[4], { out: true })]
]);
const LIFT_EDGES = [
  ...LIFT.stops.slice(1).map((f, i) => [`eC${LIFT.stops[i]}`, `eC${f}`]),
  ...LIFT.stops.map((f) => [`eC${f}`, `eD${f}`]),
  ['eD0', 'eJ0'], ['eJ0', 'gy'],
  ['eD1', 'eI1'], ['eI1', 'eJ1'], ['eJ1', 'lN'],
  ['eD2', 'eI2'], ['eI2', 'eJ2'], ['eJ2', 'rN'],
  ['eD3', 'eI3'], ['eI3', 'eJ3'], ['eJ3', 'st3'], ['eJ3', 'eK3'], ['eK3', 'lad'],
  ['eD4', 'gA'], ['gA', 'gB'], ['gB', 'gC'], ['gC', 'gal']
];
// 岛上的路（terrain.js）：大约 8 米一个点，路口同名
const PARK_NODES = {}, PARK_EDGES = [];

for (const [li, line] of PARK_LINES.entries()) {
  let prev = null;

  for (const [k, p] of sampleLine(line.pts, 8).entries()) {
    const id = p.id || `p${li}_${k}`;

    PARK_NODES[id] ??= { at: [p.x, Math.round((groundY(p.x, p.z) + 0.1) * 100) / 100, p.z], out: true };

    if (prev && prev !== id) PARK_EDGES.push([prev, id]);

    prev = id;
  }
}

/** 路网的点：out = 外面看得见（门廊、露台、灯室、外廊）。门都有一个点（d 开头），只穿门不穿墙（scripts/test-home3d.mjs 查）。 */
export const NODES = Object.freeze({
  // 看鱼间
  fr: n(0.62, F[0], 3.7), frE: n(0.75, F[0], 1.7), st0: byStair(-2, F[0], -1.6), gy: n(1.5, F[0], -0.2),
  ...PARK_NODES,
  gd: real(6.05, YARD, 9.36, true), pr: real(PIER.x0 - 6, 1.72, PIER.z, true), prE: real(PIER.x0 - 19, 1.72, PIER.z + 0.6, true),
  // 一层：圆客厅绕着火走一圈；南边门厅、卫生间，北门进翼房，东门进厨房
  st1: byStair(-1.8, F[1], -1.2), lW: n(-3.9, F[1], 0.2), lSW: n(-3.05, F[1], 2.5), lS: n(-1.95, F[1], 3), lDoor: n(0, F[1], 3.42), lNW: n(-1.5, F[1], -2.1), lN: n(0, F[1], -3.9), lNE: n(2.75, F[1], -2.75), lEa: n(2.35, F[1], -1.4), lEb: n(2.5, F[1], -0.4), lE: n(3.9, F[1], 0), lSE: n(3.2, F[1], 2.15), lWc: n(2.75, F[1], 2.3),
  dHall: n(0, F[1], 3.6), hl: n(0.2, F[1], 4.4), dFront: n(0, F[1], 5.55), po: n(0.6, BASE_Y + 0.5, 7.4, true),
  dWc: n(2.75, F[1], 2.6), wcI: n(2.5, F[1], 3.3), dWcS: n(3.5, F[1], 3.1), wcS: n(4.15, F[1], 2.9),
  dWing: n(0, F[1], -5.6), nh: n(0, F[1], -6.15), dSto: n(-1.8, F[1], -6.25), sto: n(-3.3, F[1], -6.6), dLau: n(1.8, F[1], -6.25), lau: n(3.3, F[1], -6.6), lauA: n(4.2, F[1], -6.3), lauW: n(4.2, F[1], -5.1),
  dUt: n(2.8, F[1], -7.9), utD: n(2.5, F[1], -8.635), utW: n(2.5, F[1], -10.481), // 11-28 家政间：门（东边隔墙上）、干区、湿区
  dKit: n(5.6, F[1], 0), kI: n(6.25, F[1], 0), kM: n(6.25, F[1], 1.6), kS: n(6.75, F[1], 2.2), kSb: n(8.32, F[1], 1.8), kE: n(9.45, F[1], 1.6), kT: n(9.55, F[1], 0.2), oD: n(10.7, F[1], 1.5), oI: n(11.9, F[1], 2),
  // 直楼梯（北走廊 → 半层平台掉头 → 二层走廊）
  sA: real(0.95, F[1], STAIR_TOP_Z + 0.05), sL: real(0, midY, zt - 1.2), sB: real(-0.95, F[2], STAIR_TOP_Z + 0.05),
  // 二层：读书层绕着暖柱走，北门进走廊，东门上露台
  st2: byStair(-1.8, F[2], -1.2), rNW: n(-1.5, F[2], -1.6), rW: n(-2.9, F[2], 0.2), rSW: n(-2.4, F[2], 2.45), rS: n(0, F[2], 3), rSE: n(2.9, F[2], 2.45), rE: n(3.05, F[2], 0), rN: n(0, F[2], -2.9),
  dN: n(0, F[2], -5.1), dC: n(0, F[2], -5.75), cI: n(-0.2, F[2], -6.15), cW: n(-3, F[2], -6.3), dSis: n(-3, F[2], -7.6), sI: n(-3, F[2], -8.6), dFish: n(1.3, F[2], -8.6), fI: n(1.6, F[2], -9.4), aW: n(1.1, F[2], -8.1), aE: n(4.6, F[2], -8.1), dSm: n(5.2, F[2], -8.1), smI: n(6.4, F[2], -8.9), mid2: n(5.2, F[2], -9.4) /* 12-16 妹妹屋、三妹屋中间那道不关的门 */, /* 12-16 走廊拐过去到白珑门口 */ mid: n(0, F[2], -10.1), dBath: n(2.2, F[2], -6.55), bI: n(3.1, F[2], -6.3), dBathW: n(3.6, F[2], -6.35), bW: n(3.98, F[2], -6), bS: n(3.95, F[2], -4.65), dBathT: n(2.95, F[2], -5.75), bT: n(2.7, F[2], -5.3),
  tD: n(5.2, F[2], 0), tO: n(5.9, F[2], 0, true), tM: n(7.15, F[2], 0.08, true), tI: n(8, F[2], 0.6, true),
  tN: real(RS.x, F[2], -2.6, true), rS0: real(RS.x, F[2], RS.z0, true), rS1: real(RS.x, ROOF_Y, RS.z1, true), rLand: real(RS.x, ROOF_Y, RS.landZ, true), rGap: real(10.85, ROOF_Y, RS.landZ, true), rf: real(RS.spot[0], ROOF_Y, RS.spot[1], true),
  // 值班室：暖柱往北拐，绕南边走到梯子
  st3: byStair(-1.8, F[3], -1.2), w1: n(-2.95, F[3], 0.6), wS: n(-2.8, F[3], 2.2), w2: n(0.2, F[3], 1.6) /* 11-12 往里挪：南墙边摆了躺椅 */, wE: n(2.95, F[3], 1.6), w3: n(3.05, F[3], 0.1), lad: n(lampStairFoot()[0], F[3], lampStairFoot()[1]), // 11-28 梯子换成旋转楼梯：从楼梯底下第一级旁边上
  // 灯室、外廊
  la1: n(1.1, F[4] + 0.8, -1.75, true), la2: n(1.5, F[4] + 0.8, 0.8, true), gal: n(-1.5, F[4], 3.9, true),
  ...LIFT_NODES
});

/** 路网的边：[a, b] 或 [a, b, a 到 b 中间的点]。 */
export const EDGES = Object.freeze([
  ['fr', 'frE'], ['frE', 'st0'], ['frE', 'gy'],
  ['po', 'y0'], ['gW', 'gd'], ['yP6', 'pr'], ['pr', 'prE'], ...PARK_EDGES,
  ['st0', 'st1', helix(F[0], F[1], 90)],
  ['st1', 'lNW'], ['st1', 'lW'], ['lNW', 'lN'], ['lW', 'lSW'], ['lSW', 'lS'], ['lS', 'lDoor'], ['lDoor', 'dHall'], ['lN', 'lNE'], ['lNE', 'lEa'], ['lEa', 'lEb'], ['lEb', 'lE'], ['lE', 'lSE'], ['lSE', 'lWc'], ['lWc', 'dWc'], ['dWc', 'wcI'], ['wcI', 'dWcS'], ['dWcS', 'wcS'],
  ['dHall', 'hl'], ['hl', 'dFront'], ['dFront', 'po'],
  ['lN', 'dWing'], ['dWing', 'nh'], ['nh', 'dSto'], ['dSto', 'sto'], ['nh', 'dLau'], ['dLau', 'lau'], ['lau', 'lauA'], ['lauA', 'lauW'], ['lau', 'dUt'], ['dUt', 'utD'], ['utD', 'utW'],
  ['lE', 'dKit'], ['dKit', 'kI'], ['kI', 'kM'], ['kM', 'kS'], ['kS', 'kSb'], ['kSb', 'kE'], ['kE', 'kT'], ['kE', 'oD'], ['oD', 'oI'],
  ['nh', 'sA'], ['sA', 'sL', [[0.95, midY, zt]]], ['sL', 'sB', [[-0.95, midY, zt]]], ['sB', 'cI'],
  ['st1', 'st2', helix(F[1], F[2], 200)],
  ['st2', 'rNW'], ['rNW', 'rW'], ['rNW', 'rN'], ['rW', 'rSW'], ['rSW', 'rS'], ['rS', 'rSE'], ['rSE', 'rE'], ['rE', 'rN'],
  ['rN', 'dN'], ['dN', 'dC'], ['dC', 'cI'], ['cI', 'cW'], ['cW', 'dSis'], ['dSis', 'sI'], ['cI', 'aW'], ['aW', 'dFish'], ['dFish', 'fI'], ['aW', 'aE'], ['aE', 'dSm'], ['dSm', 'smI'], ['sI', 'mid'], ['fI', 'mid'], ['fI', 'mid2'], ['mid2', 'smI'], ['cI', 'dBath'], ['dBath', 'bI'], ['bI', 'dBathW'], ['dBathW', 'bW'], ['bW', 'bS'], ['bI', 'dBathT'], ['dBathT', 'bT'],
  ['rE', 'tD'], ['tD', 'tO'], ['tO', 'tM'], ['tM', 'tI'],
  ['tI', 'tN'], ['tN', 'rS0'], ['rS0', 'rS1', roofStairVia], ['rS1', 'rLand'], ['rLand', 'rGap'], ['rGap', 'rf'],
  ['st2', 'st3', helix(F[2], F[3], 330)],
  ['st3', 'w1'], ['w1', 'wS'], ['wS', 'w2'], ['w2', 'wE'], ['wE', 'w3'], ['w3', 'lad'], ['lad', 'la1', lampHelix()], ['la1', 'la2'], ['la2', 'gal'],
  ...LIFT_EDGES
]);

/** 每间屋算哪几个点（她从屋里哪儿出发、走到屋里哪儿，挑最近的那个进路网）。 */
export const ROOM_NODES = Object.freeze({
  fishroom: ['fr', 'gy'], porch: ['po'], garden: ['gd'], pier: ['prE'], shore: ['so'], meadow: ['md', 'pd'], grove: ['gv'], lookout: ['lk'], beach: ['bc'], hall: ['hl'], wc: ['wcI', 'wcS'], living: ['lW', 'lSW', 'lS', 'lSE', 'lE', 'lNE', 'lN', 'lNW'], kitchen: ['kI', 'kS', 'kE', 'kT'], owner: ['oI'], northHall: ['nh'], storage: ['sto'], laundry: ['lau', 'lauA', 'lauW'], utility: ['utD', 'utW'],
  reading: ['rW', 'rSW', 'rN', 'rE', 'rSE', 'rS', 'rNW'], corridor: ['cI', 'cW'], sisterRoom: ['sI'], fishRoom: ['fI'], sanmeiRoom: ['smI'], middleDoor: ['mid'], bath: ['bI', 'bW', 'bS', 'bT'], terrace: ['tI'], rooftop: ['rf'],
  watchRoom: ['w1', 'wS', 'w2', 'wE', 'w3'], lamp: ['la2', 'la1'] /* 11-19 去北边小躺床从梯子口直接过去，不穿透镜 */, gallery: ['gal']
});
const OUTSIDE = new Set(['park', 'porch', 'terrace', 'rooftop', 'lamp', 'gallery', 'garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach']);

const dist3 = (a, b) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
function chainLen(pts) { let s = 0;

 for (let i = 1; i < pts.length; i++) s += dist3(pts[i - 1], pts[i]);

 return s; }

/**
 * 挑路按「费不费劲」：爬楼梯每升降 1 米多算 2 米（腿上的劲）；电梯里上下几乎不费劲，进出电梯（等门、按键）各算 4 米。
 * 这样隔一层（客厅到读书层）还是走旋梯，两层以上、看鱼间上下、去值班室外廊就坐电梯。
 */
const liftNode = (k) => Boolean(NODES[k]?.lift);
function edgeCost(a, b, len) {
  const dy = Math.abs(NODES[a].at[1] - NODES[b].at[1]);

  if (liftNode(a) && liftNode(b)) return 0.4 * dy;
  if (liftNode(a) || liftNode(b)) return len + 4;

  return len + 2 * dy;
}

const ADJ = (() => {
  const m = new Map(Object.keys(NODES).map((k) => [k, []]));

  for (const [a, b, via = []] of EDGES) {
    const len = chainLen([NODES[a].at, ...via, NODES[b].at]), cost = edgeCost(a, b, len);
    m.get(a).push({ to: b, via, len, cost });
    m.get(b).push({ to: a, via: [...via].reverse(), len, cost });
  }

  return m;
})();

/** 路网上 a 到 b 最短的路：[{ id, via }]（via 是走到 id 之前经过的点）。 */
function shortest(a, b) {
  const best = new Map([[a, 0]]), prev = new Map(), todo = new Set([a]);

  while (todo.size > 0) {
    let cur = null;

    for (const k of todo) if (cur == null || best.get(k) < best.get(cur)) cur = k;

    todo.delete(cur);

    if (cur === b) break;

    for (const e of ADJ.get(cur)) {
      const d = best.get(cur) + e.cost;

      if (!best.has(e.to) || d < best.get(e.to)) { best.set(e.to, d); prev.set(e.to, { from: cur, via: e.via }); todo.add(e.to); }
    }
  }

  if (!best.has(b)) return null;

  const out = [];

  for (let k = b; k !== a; k = prev.get(k).from) out.unshift({ id: k, via: prev.get(k).via });

  return [{ id: a, via: [] }, ...out];
}

const nearest = (room, at) => (room === 'park' ? Object.keys(PARK_NODES) : ROOM_NODES[room] || []).reduce((best, id) => (best == null || dist3(NODES[id].at, at) < dist3(NODES[best].at, at) ? id : best), null);

/**
 * 从 fromRoom 的 from 走到 toRoom 的 to：{ pts: [{ at, out }], cum: 每个点走了多远, len }。
 * 不认识的屋子、或同一间屋里挨着的两点，就直接走过去。
 */
export function walkRoute(fromRoom, from, toRoom, to) {
  const a = nearest(fromRoom, from), b = nearest(toRoom, to);
  const pts = [{ at: from, out: OUTSIDE.has(fromRoom) }];

  if (a && b && a !== b) {
    for (const { id, via } of shortest(a, b) || []) {
      for (const p of via) pts.push({ at: p, out: false });

      pts.push({ at: NODES[id].at, out: NODES[id].out, ...(NODES[id].lift ? { lift: true } : {}) });
    }
  } else if (a && a === b && fromRoom !== toRoom) pts.push({ at: NODES[a].at, out: NODES[a].out });

  pts.push({ at: to, out: OUTSIDE.has(toRoom) });
  const cum = [0];

  for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist3(pts[i - 1].at, pts[i].at));

  return { pts, cum, len: cum.at(-1) };
}

/** 走到 d 米处：{ at, head（朝哪，方位角；竖着爬梯子时为 null）, out（这段在外面看得见）, done }。 */
export function pointAt(route, d) {
  const { pts, cum, len } = route;

  if (d >= len || pts.length < 2) return { at: pts.at(-1).at, head: null, out: pts.at(-1).out, done: true };

  let i = 1;

  while (i < pts.length - 1 && cum[i] < d) i++;

  const a = pts[i - 1], b = pts[i], seg = cum[i] - cum[i - 1] || 1, t = Math.max(0, (d - cum[i - 1]) / seg);
  const dx = b.at[0] - a.at[0], dz = b.at[2] - a.at[2];

  return { at: [0, 1, 2].map((k) => a.at[k] + (b.at[k] - a.at[k]) * t), head: Math.hypot(dx, dz) > 0.02 ? bearingOf(dx, dz) : null, out: a.out && b.out, done: false };
}

/** 走多快（米/秒）：平时散步的速度；路太长也不走过 25 秒，数据 30 秒才刷一回。 */
export const walkSpeed = (len) => Math.max(1.4, len / 25);

/** 走在路上看不看得见。open：剖开的那层（null = 在外面看）：外面看只看得见外面那几段；剖开时只露这层地面往上一人高的这段。 */
export function walkVisible(p, open) {
  if (open == null) return p.out;

  const y = p.at[1];

  return y >= F[open] - 0.25 && y <= F[open] + 1.4;
}

/** 这个高度算哪层。 */
export const floorAtY = (y) => [4, 3, 2, 1, 0].find((f) => y >= F[f] - 0.25) ?? 0;

// ── 在外面走（2026-11-10 老大：散步要有真实位置，晚一点画也行）─────────────────────
// 不靠每帧上报：出门的时刻（override.at）+ 走哪条路 + 走多快，就能算出此刻走到哪。两边、谁打开页面看到的都一样。
// 数据 30 秒才刷一回，所以画面整体晚 OUTING_LAG 秒：等数据到了，她才从门口开始走，不会一出现就在半路上。
export const OUTING_LAG = 45;
export const STROLL_SPEED = 1.15, BIKE_SPEED = 4.2;

const withCum = (pts) => { const cum = [0];

 for (let i = 1; i < pts.length; i++) cum.push(cum[i - 1] + dist3(pts[i - 1].at, pts[i].at));

 return { pts, cum, len: cum.at(-1) }; };
const pathBetween = (a, b) => (shortest(a, b) || []).flatMap(({ id, via }) => [...via.map((at) => ({ at, out: false })), { at: NODES[id].at, out: NODES[id].out }]);
const thereAndBack = (a, b) => { const p = pathBetween(a, b);

 return { start: a, route: withCum([...p, ...[...p].reverse().slice(1)]) }; };
const RING_LINE = PARK_LINES.find((l) => l.kind === 'loop');
const RING = { start: 'sJ', route: withCum(sampleLine(RING_LINE.pts, 8).map((p) => ({ at: [p.x, Math.round((groundY(p.x, p.z) + 0.1) * 100) / 100, p.z], out: true }))) };
/** 环岛路一圈多少米。 */
export const RING_LEN = Math.round(RING.route.len);
const STROLLS = Object.freeze({ meadow: thereAndBack('md', 'plz'), grove: thereAndBack('gv', 'gJ'), lookout: thereAndBack('lk', 'lJ'), beach: thereAndBack('bc', 'bJ'), shore: thereAndBack('so', 'sP'), garden: thereAndBack('gd', 'eY'), porch: thereAndBack('po', 'pJ'), pier: thereAndBack('prE', 'yP6') });
// 2026-11-20 老大：「只能沿着固定路线走走，改一下让她们可以在整张地图上到处跑」——散步改成在一片（或整座岛）里随意逛。
// 房子占的地按屋里的点算（外面的点不算），网格不穿房子；码头、门口石板路这种小地方还是来回走。
const HOUSE_BOX = (() => { const inside = Object.values(NODES).filter((v) => !v.out).map((v) => v.at);

  return { x0: Math.min(...inside.map((a) => a[0])), x1: Math.max(...inside.map((a) => a[0])), z0: Math.min(...inside.map((a) => a[2])), z1: Math.max(...inside.map((a) => a[2])) }; })();
let NET = null;
const wanderNet = () => (NET ??= buildWanderNet({ houseBox: HOUSE_BOX, parkNodes: PARK_NODES, parkEdges: PARK_EDGES }));
/** 每处散步逛哪一片：中心（路点）和半径；到处走走是整座岛。 */
const WANDER_AREAS = Object.freeze({ meadow: ['md', 45], grove: ['gv', 40], lookout: ['lk', 35], beach: ['bc', 30], shore: ['so', 25], garden: ['gd', 25] });
const wanderCache = new Map();
/** 这次散步的路：按出门时刻定（谁打开页面算出来都一样）。anywhere=true 整座岛逛。挑不出来返回 null。 */
export function wanderPlan(room, seed, { anywhere = false } = {}) {
  const key = `${anywhere ? '*' : room}:${seed}`;

  if (wanderCache.has(key)) return wanderCache.get(key);

  const area = WANDER_AREAS[room], start = anywhere ? 'plz' : area?.[0];
  let plan = null;

  if (start && NODES[start]) {
    const c = NODES[start].at, pts = wanderLoop(wanderNet(), start, { seed, center: anywhere ? null : [c[0], c[2]], radius: anywhere ? Infinity : area[1] });

    if (pts) plan = { start, route: withCum(pts.map((at) => ({ at, out: true }))) };
  }

  if (wanderCache.size > 50) wanderCache.delete(wanderCache.keys().next().value);
  wanderCache.set(key, plan);

  return plan;
}
const leadCache = new Map();
const leadTo = (id) => { if (!leadCache.has(id)) leadCache.set(id, withCum(pathBetween('po', id)));

 return leadCache.get(id); };

/**
 * 她这会儿是不是在外面走，走到哪了。nowHost：本机时钟（跟 override.at 同一个钟）。
 * 不是走路的返回 null；出门了但画面还没轮到（晚 lag 秒）返回 { pending: true }；否则 { at, head, kind: 'walk' | 'bike', dist }。
 */
export function outingPose(where, nowHost, lag = OUTING_LAG) {
  const o = where?.override, why = String(o?.why || where?.text || ''), spot = String(where?.spot || '');
  const riding = /自行车/.test(spot + why), kind = riding ? 'bike' : /走走|散步/.test(why) ? 'walk' : '';

  if (!kind || !Number.isFinite(o?.at) || !OUTSIDE.has(where.room)) return null;

  const anywhere = /到处/.test(spot + why);
  const plan = riding || /环岛/.test(spot) ? RING : (wanderPlan(where.room, o.at, { anywhere }) || STROLLS[where.room]);

  if (!plan) return null;

  const t = (nowHost - lag * 1000 - o.at) / 1000;

  if (t < 0) return { pending: true };

  const dist = t * (riding ? BIKE_SPEED : STROLL_SPEED), lead = leadTo(plan.start);
  const p = dist < lead.len ? pointAt(lead, dist) : pointAt(plan.route, (dist - lead.len) % plan.route.len);

  return { at: [p.at[0], Math.max(p.at[1], groundY(p.at[0], p.at[2]) + 0.1), p.at[2]], head: p.head, kind, dist };
}
