// 3D 家：岛上的公园（2026-11-10 老大：大门开在哪路就往哪走，灯塔后面别空着，桥接到对面的岛）。零件清单，纯数据，不依赖 Three.js。
// 结构：大门 → 正路往南 → 小广场和水景 → 主环线绕全岛 → 支路去各处。开阔的草地和有遮蔽的林子交替。
// 所有东西的高度都从 terrain.js 取。
import { HOUCHAO } from './houchao-data.js';
import { BRIDGE_HEAD, COURT, HILL, LOOKOUT, PARK_LINES, PLAZA, POND, POND_EDGE, POND_WATER_Y, beachAmount, cliffAmount, groundY, harborAmount, nearPath, onIsland, sampleLine, shoreInfo, shorePoint,  } from './terrain.js';

const r2 = (v) => Math.round(v * 100) / 100;
const WOOD = '#8a6a48', POST = '#5c4632', IRON = '#3a3836', STONE = '#a39d90';
const golden = (i, spread) => [Math.sin(i * 2.399) * Math.sqrt(i) * spread, Math.cos(i * 2.399) * Math.sqrt(i) * spread];
const box = (w, h, d, x, y, z, c, tag, extra = {}) => ({ s: 'box', w: r2(w), h: r2(h), d: r2(d), at: [r2(x), r2(y), r2(z)], c, tag, ...extra });
const cyl = (r, h, x, y, z, c, tag, extra = {}) => ({ s: 'cyl', rt: extra.rt ?? r, rb: r, h: r2(h), seg: extra.seg || 8, at: [r2(x), r2(y), r2(z)], c, tag, ...extra });
const cone = (r, h, x, y, z, c, tag, seg = 7) => ({ s: 'cone', r: r2(r), h: r2(h), seg, at: [r2(x), r2(y), r2(z)], c, tag });
const ball = (r, x, y, z, c, tag, extra = {}) => ({ s: 'sphere', r: r2(r), seg: [6, 4], at: [r2(x), r2(y), r2(z)], c, tag, ...extra });
const rock = (s, x, y, z, seed, c, tag = 'boulder', detail = 1) => ({ s: 'rock', r: 1, sc: [r2(s * 1.35), r2(s * 0.72), r2(s)], at: [r2(x), r2(y), r2(z)], seed, rough: 0.28, detail, c, tag });

/** 路面按层级铺：正路是整齐的大石板，环线是连着的浅色路面，支路是踏石。 */
const PAVE = Object.freeze({
  axis: { step: 0.92, w: 2.6, d: 0.84, colors: ['#bcb39e', '#b0a792'], jitter: 0 },
  loop: { step: 0.8, w: 1.9, d: 0.78, colors: ['#b4a88f', '#ab9f87'], jitter: 0 },
  spoke: { step: 0.84, w: 1.55, d: 0.7, colors: ['#b9ae98', '#aca28c'], jitter: 0 },
  branch: { step: 0.74, w: 1.15, d: 0.58, colors: ['#a7a196', '#979186'], jitter: 1 },
});

function linePaving(line, seq) {
  const pave = PAVE[line.kind], pts = sampleLine(line.pts, pave.step), P = [];

  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[i], b = pts[i + 1], yaw = Math.atan2(b.x - a.x, b.z - a.z), mx = (a.x + b.x) / 2, mz = (a.z + b.z) / 2;

    if (Math.hypot(mx - PLAZA.x, mz - PLAZA.z) < PLAZA.r) continue;

    seq.k = (seq.k * 37) % 101;
    const off = pave.jitter * ((seq.k % 5) - 2) * 0.05, wide = pave.w + pave.jitter * (seq.k % 3) * 0.12;
    const x = mx + Math.cos(yaw) * off, z = mz - Math.sin(yaw) * off;

    P.push(box(wide, 0.12, pave.d, x, groundY(x, z) + 0.04, z, pave.colors[seq.k % 2], 'path', { rot: [0, r2(yaw + pave.jitter * (seq.k % 7) * 0.02), 0] }));
  }

  return P;
}

function paving() {
  const seq = { k: 3 };

  return PARK_LINES.flatMap((line) => linePaving(line, seq));
}

/** 长凳：yaw = 0 朝南。 */
function bench(x, z, yaw) {
  const fx = Math.sin(yaw), fz = Math.cos(yaw), y = groundY(x, z), rot = [0, r2(yaw), 0];
  const P = [box(1.9, 0.08, 0.48, x, y + 0.5, z, WOOD, 'parkBench', { rot }), box(1.9, 0.42, 0.05, x - fx * 0.26, y + 0.76, z - fz * 0.26, WOOD, 'parkBench', { rot })];

  for (const side of [-0.8, 0.8]) P.push(box(0.08, 0.5, 0.44, x + fz * side, y + 0.25, z - fx * side, IRON, 'parkBench', { rot }));

  return P;
}

function lamp(x, z) {
  const y = groundY(x, z);

  return [box(0.26, 0.14, 0.26, x, y + 0.07, z, IRON, 'lampPost'), cyl(0.06, 2.5, x, y + 1.39, z, IRON, 'lampPost', { rt: 0.04, seg: 6 }), box(0.26, 0.34, 0.26, x, y + 2.82, z, '#ffe2a6', 'lampPost', { flat: true }), cyl(0.24, 0.14, x, y + 3.05, z, IRON, 'lampPost', { rt: 0.03, seg: 4, rot: [0, Math.PI / 4, 0] })];
}

/** 广场：路的焦点，一圈铺装、当中一口水景、四张长椅。 */
function plaza() {
  const { x, z, r } = PLAZA, y = groundY(x, z);
  const P = [cyl(r + 0.35, 0.08, x, y + 0.03, z, '#8f897d', 'plaza', { seg: 32 }), cyl(r, 0.08, x, y + 0.06, z, '#bcb39e', 'plaza', { seg: 32 })];

  P.push(cyl(2.3, 0.55, x, y + 0.36, z, STONE, 'fountain', { rt: 2.15, seg: 20 }), cyl(1.9, 0.03, x, y + 0.62, z, '#6fa8c8', 'fountain', { seg: 20 }), cyl(0.42, 1, x, y + 0.9, z, STONE, 'fountain', { seg: 10 }), cyl(0.35, 0.3, x, y + 1.5, z, STONE, 'fountain', { rt: 0.95, seg: 12 }), ball(0.22, x, y + 1.8, z, '#cfe6ef', 'fountain'));

  for (const deg of [45, 135, 225, 315]) { const a = (deg * Math.PI) / 180, bx = x + Math.sin(a) * 5.4, bz = z + Math.cos(a) * 5.4;

    P.push(...bench(bx, bz, a + Math.PI), cyl(0.55, 0.5, x + Math.sin(a + 0.55) * 6.5, y + 0.33, z + Math.cos(a + 0.55) * 6.5, '#8f897d', 'planter', { seg: 10 }), ball(0.62, x + Math.sin(a + 0.55) * 6.5, y + 0.85, z + Math.cos(a + 0.55) * 6.5, '#5f8a54', 'planter')); }

  return P;
}

function pine(x, z, k, size = 1) {
  const y = groundY(x, z), h = (3.4 + (k % 4) * 0.55) * size, c = k % 2 ? '#3f6a48' : '#4c7a52';

  return [cyl(0.18 * size, 1.5 * size, x, y + 0.75 * size, z, POST, 'pine', { rt: 0.12 * size, seg: 6 }), cone(1.3 * size, h, x, y + 1.2 * size + h / 2, z, c, 'pine'), cone(0.9 * size, h * 0.7, x, y + 1.9 * size + h * 0.65, z, c, 'pine')];
}

export const CLEARING = Object.freeze({ x: 28, z: -65, r: 5 }); // 松林里放吊床的空地
const sandy = (x, z) => { const { d, beach } = shoreInfo(x, z);

  return beach > 0.3 && d < 60; };

const canGrow = (x, z, clear = 1.6) => onIsland(x, z, 6) && !nearPath(x, z, clear) && Math.hypot(x - POND.x, z - POND.z) > POND.r + 2 && Math.hypot(x - CLEARING.x, z - CLEARING.z) > CLEARING.r && Math.hypot(x - PLAZA.x, z - PLAZA.z) > PLAZA.r + 3 && !sandy(x, z);

/** 松林：灯塔后面的小山，挤一点，走进去看不到头；中间有疏有密。 */
function groveSpots() {
  const out = [];

  for (let i = 1; i < 470; i++) {
    const [dx, dz] = golden(i, 1.82), x = r2(HILL.x + dx), z = r2(HILL.z + dz * 0.82);

    if (z < -20 && i % 11 !== 3 && canGrow(x, z)) out.push({ x, z, k: i, size: 0.85 + (i % 5) * 0.12 });
  }

  return out;
}

function grove() {
  return groveSpots().flatMap(({ x, z, k, size }) => pine(x, z, k, size));
}

/** 几丛树：把开阔的草地隔出几块，路拐过去才看见下一块。 */
function clumps() {
  const P = [];
  const spots = [[34, 50, 8, 22], [60, 96, 7, 18], [96, 80, 6, 12], [30, -10, 4, 8], [20, 86, 6, 12], [122, -40, 6, 10]];

  for (const [cx, cz, spread, n] of spots) for (let i = 1; i <= n; i++) {
    const [dx, dz] = golden(i, spread / Math.sqrt(n)), x = r2(cx + dx), z = r2(cz + dz);

    if (canGrow(x, z)) P.push(...pine(x, z, i * 3 + cx, 0.72 + (i % 4) * 0.1));
  }

  return P;
}

/** 迎风的岸边：矮小的树，树梢被风推向岛里面。 */
function windTrees() {
  const P = [];

  for (let deg = -176; deg < 180; deg += 7) {
    if (beachAmount(deg) > 0.1 || harborAmount(deg) > 0.2 || deg % 3 === 0) continue;

    const [x, z] = shorePoint(deg, 8 + Math.abs(deg % 5));

    if (nearPath(x, z, 1.4)) continue;

    const y = groundY(x, z), th = (deg * Math.PI) / 180, lean = 0.5;
    const tx = x - Math.cos(th) * lean, tz = z - Math.sin(th) * lean, c = Math.abs(deg) % 2 ? '#4f7050' : '#5b7a4f';

    P.push(cyl(0.14, 1, x, y + 0.5, z, POST, 'windTree', { rt: 0.08, seg: 5 }), { s: 'cone', r: 0.9, h: 1.7, seg: 6, at: [r2(tx), r2(y + 1.7), r2(tz)], rot: [r2(-Math.sin(th) * 0.3), 0, r2(Math.cos(th) * 0.3)], sc: [1.2, 0.8, 0.9], c, tag: 'windTree' });
  }

  return P;
}

/** 岸上的石头：礁岸一路都有，崖下大一些，沙滩那段没有。 */
function shoreRocks() {
  const P = [];

  for (let i = 0; i < 190; i++) {
    const deg = -180 + (i * 360) / 190 + (i % 3) * 0.7;

    const clump = Math.sin(deg * 0.13) + Math.sin(deg * 0.41 + 1) + cliffAmount(deg) * 2; // 一堆一堆的，不排成一圈

    if (beachAmount(deg) > 0.18 || (harborAmount(deg) > 0.5 && i % 2) || clump < -0.25) continue;

    const size = 1 + ((i * 7) % 9) * 0.3 * (0.55 + 0.45 * Math.abs(Math.sin(deg * 0.7))) + cliffAmount(deg) * 1.2, [x, z] = shorePoint(deg, 1.5 - (i % 5) * 1.1);

    if (bridgePoints().slice(0, 5).some(([bx, , bz]) => Math.hypot(bx - x, bz - z) < 8)) continue;

    P.push(rock(size, x, Math.max(groundY(x, z), -1) + size * 0.22, z, 300 + i, i % 3 ? '#7a756c' : '#66625b', 'boulder', i % 4 ? 1 : 2));
  }

  // 礁石滩：退潮时下去的几块大的
  for (const [i, [x, z, s]] of [[-14, 82, 2.4], [-18, 78, 3], [-11, 87, 1.9], [-21, 73, 2.2], [-15, 90, 1.6]].entries()) P.push(rock(s, x, 0.5 + s * 0.2, z, 40 + i, i % 2 ? '#7d776d' : '#66625b', 'shoreRock', 2));

  return P;
}

function tufts() {
  const P = [];

  for (let i = 1; i < 3000; i++) {
    const [dx, dz] = golden(i, 2.05), x = r2(70 + dx), z = r2(8 + dz), inHouse = x > -11 && x < 22 && z > -19 && z < 13;

    if (inHouse || !onIsland(x, z, 6) || nearPath(x, z, 0.7)) continue;

    const y = groundY(x, z);

    if (y > 1.4 && shoreInfo(x, z).beach < 0.5) P.push(cone(0.09 + (i % 3) * 0.03, 0.26 + (i % 4) * 0.08, x, y + 0.13, z, ['#6f8a4c', '#7f9a55', '#5f7a44'][i % 3], 'grass', 4));
  }

  return P;
}

function flowers() {
  const P = [];

  for (const [cx, cz, spread, n] of [[44, -2, 1.1, 90], [32, 18, 0.8, 60], [20, 74, 0.7, 40]]) for (let i = 1; i < n; i++) {
    const [dx, dz] = golden(i, spread), x = r2(cx + dx), z = r2(cz + dz);

    if (!nearPath(x, z, 0.6)) P.push(ball(0.09, x, groundY(x, z) + 0.14, z, ['#e8c94f', '#f0efe6', '#b08ad0', '#e88a6a'][i % 4], 'flower'));
  }

  return P;
}

/** 沙滩后头：沙丘草一丛一丛，再往里灌木。按离岸距离来，跟地面颜色的层次对上；位置打散，别排成线。 */

/** 宽叶树：圆冠，夹在松树中间，岛上不至于只有一种绿。 */
function broadTree(x, z, k, size = 1) {
  const y = groundY(x, z), c = ['#5f8a54', '#6f9a58', '#4f7f4a'][k % 3], s = size * (1 + (k % 3) * 0.12);

  return [cyl(0.16 * s, 1.5 * s, x, y + 0.75 * s, z, POST, 'broadTree', { rt: 0.11 * s, seg: 6 }), { s: 'sphere', r: 1, seg: [8, 6], at: [x, r2(y + 2.3 * s), z], sc: [1.35 * s, 1.15 * s, 1.35 * s], c, tag: 'broadTree' }, { s: 'sphere', r: 1, seg: [7, 5], at: [r2(x + 0.7 * s), r2(y + 1.9 * s), r2(z + 0.4 * s)], sc: [0.8 * s, 0.7 * s, 0.8 * s], c, tag: 'broadTree' }];
}

/** 路拐弯处和草地边的树丛：疏疏密密，把大片草地隔成几块，走过去才看见下一块。 */
function woodlands() {
  const spots = [[42, 40, 8, 14], [74, 44, 7, 12], [36, -30, 8, 14], [78, -34, 8, 12], [88, 32, 6, 9], [24, 54, 6, 9], [68, -58, 7, 10], [92, -10, 5, 7], [14, -22, 4, 5], [50, 62, 6, 9]], P = [];

  for (const [i, [cx, cz, spread, n]] of spots.entries()) for (let j = 1; j <= n; j++) {
    const [dx, dz] = golden(j, spread / Math.sqrt(n)), x = r2(cx + dx), z = r2(cz + dz);

    if (canGrow(x, z, 2)) P.push(...((i + j) % 3 ? broadTree(x, z, j + i, 0.8 + (j % 3) * 0.14) : pine(x, z, j * 5 + i, 0.75 + (j % 3) * 0.1)));
  }

  return P;
}

/** 灌木带：路边和空地边缘一丛一丛矮的。 */
function shrubs() {
  const P = [];

  for (let i = 1; i < 420; i++) {
    const deg = fr(i, 5) * 360 - 180, d0 = 10 + fr(i, 6) * 70, [x, z] = shorePoint(deg, d0);

    if (!canGrow(x, z, 1.2) || (x > -11 && x < 24 && z > -20 && z < 20)) continue;

    P.push(ball(0.45 + fr(i, 7) * 0.6, x, groundY(x, z) + 0.28, z, ['#6f8a50', '#7d9456', '#5f7f4a', '#88a062'][i % 4], 'shrub', { sc: [1.3, 0.72, 1.1] }));
  }

  return P;
}

/** 花带：正路两边、广场一圈、放射路边，再加草地上一片一片的野花。 */
function flowerBeds() {
  const P = [], colors = ['#e8c94f', '#f0efe6', '#b08ad0', '#e88a6a', '#d9607a'], put = (x, z, i) => { if (!nearPath(x, z, 0.3) && onIsland(x, z, 4)) P.push(ball(0.11, x, groundY(x, z) + 0.14, z, colors[i % colors.length], 'flower')); };

  for (let z = 18; z < 48; z += 0.55) for (const s of [-1, 1]) put(s * (2.7 + (Math.round(z * 3) % 3) * 0.25), z, Math.round(z * 2));

  for (let i = 0; i < 150; i++) { const a = (i / 150) * Math.PI * 2, rr = PLAZA.r + 1.3 + (i % 3) * 0.32; put(PLAZA.x + Math.cos(a) * rr, PLAZA.z + Math.sin(a) * rr, i); }

  for (const [cx, cz, spread, n] of [[44, -14, 0.9, 120], [38, 28, 0.8, 90], [76, 20, 0.8, 90], [62, 62, 0.7, 70], [86, -28, 0.7, 70], [20, 48, 0.6, 60]]) for (let i = 1; i < n; i++) { const [dx, dz] = golden(i, spread); put(r2(cx + dx), r2(cz + dz), i); }

  return P;
}

const fr = (i, k) => { const v = Math.sin(i * 12.9898 + k * 78.233) * 43_758.5453;

  return v - Math.floor(v); };

function dunePlants() {
  const P = [];

  for (let i = 1; i < 1500; i++) {
    const deg = 46 + (fr(i, 1) - 0.5) * 100, d0 = 42 + fr(i, 2) * 46, [x, z] = shorePoint(deg, d0), { d, beach } = shoreInfo(x, z);

    if (beach < 0.35 || nearPath(x, z, 0.8) || Math.hypot(x - COURT.x, z - COURT.z) < COURT.r + 1) continue;

    const y = groundY(x, z);

    if (d < 72) P.push(cone(0.09, 0.42 + fr(i, 3) * 0.42, x, y + 0.24, z, ['#a8a862', '#93985a', '#b5b16e'][i % 3], 'duneGrass', 4));
    else if (i % 4 === 0) P.push(ball(0.3 + fr(i, 4) * 0.34, x, y + 0.2, z, ['#6f8a50', '#7d9456', '#5f7f4a'][i % 3], 'shrub', { sc: [1.3, 0.62, 1.1] }));
  }

  return P;
}

function meadowProps() {
  const x = 44, z = -4, y = groundY(x, z);
  const P = [...bench(38, 15, 0), ...bench(62, -10, 2.8), ...bench(2, 80, 0), box(2.2, 0.08, 1.1, x, y + 0.74, z, WOOD, 'picnic')];

  for (const dx of [-0.9, 0.9]) P.push(box(0.1, 0.72, 0.9, x + dx, y + 0.36, z, POST, 'picnic'));

  for (const dz of [-1, 1]) P.push(box(2.1, 0.07, 0.34, x, y + 0.44, z + dz, WOOD, 'picnic'));

  return P;
}

/** 水塘：地形低下去，水面平着，岸是地形自己围出来的；岸边几块石头和芦苇。 */
function pond() {
  const P = [cyl(POND.r + 1.5, 0.02, POND.x, POND_WATER_Y, POND.z, '#4f86a8', 'pond', { seg: 28 })];

  for (let i = 0; i < 26; i++) {
    const a = (i / 26) * Math.PI * 2, rim = POND.r * (0.74 + (i % 3) * 0.05), x = POND.x + Math.cos(a) * rim, z = POND.z + Math.sin(a) * rim;

    if (i % 3) P.push(cone(0.08, 0.9 + (i % 4) * 0.15, x, Math.max(groundY(x, z), POND_WATER_Y) + 0.42, z, '#7a8a4f', 'reed', 4));
    else P.push(rock(0.34 + (i % 4) * 0.1, x, groundY(x, z) + 0.08, z, 400 + i, '#8f897d', 'pond'));
  }

  return P;
}

/** 望海崖：一块平台，朝海一长段木栏杆。 */
function lookout() {
  const { x, z, r } = LOOKOUT, y = groundY(x, z), N = 18;
  const P = [cyl(r, 0.1, x, y + 0.05, z, STONE, 'lookout', { seg: 18 }), cyl(r + 0.35, 0.05, x, y + 0.025, z, '#8f897d', 'lookout', { seg: 18 }), ...bench(x + 2.6, z + 2.2, 2.2), ...bench(x - 1.8, z - 3, 2.6)];

  // 投币望远镜、一根旗杆：远远看得出是看海的地方
  P.push(cyl(0.09, 1.1, x + 3.4, y + 0.6, z - 1.4, IRON, 'lookout', { seg: 8 }), { s: 'cyl', rt: 0.15, rb: 0.11, h: 0.55, seg: 8, at: [r2(x + 3.5), r2(y + 1.3), r2(z - 1.5)], rot: [0.6, 0, -0.6], c: IRON, tag: 'lookout' }, cyl(0.05, 5.2, x - 3.6, y + 2.65, z + 1.5, '#d8d4c8', 'lookout', { seg: 6 }), box(1.2, 0.7, 0.02, x - 3, y + 4.9, z + 1.5, '#3f7fb0', 'lookout'));
  const pt = (i) => { const deg = -55 + (i * 22) / N, [px, pz] = shorePoint(deg, 3);

 return [px, pz, groundY(px, pz)]; };

  for (let i = 0; i <= N; i++) {
    const [px, pz, py] = pt(i);

    P.push(cyl(0.06, 1.1, px, py + 0.55, pz, POST, 'lookout', { rt: 0.05, seg: 6 }));

    if (i < N) { const [qx, qz, qy] = pt(i + 1), yaw = r2(Math.atan2(qx - px, qz - pz)), len = Math.hypot(qx - px, qz - pz);

      for (const h of [0.6, 1.05]) P.push(box(0.06, 0.06, len + 0.05, (px + qx) / 2, (py + qy) / 2 + h, (pz + qz) / 2, '#6f5640', 'lookout', { rot: [r2(-Math.atan2(qy - py, len)), yaw, 0] })); }
  }

  return P;
}

const DOCK_DEG = 46;

/** 沙滩上的小栈桥：从干沙一直伸到水里，水上摩托就系在两边。 */
function skiDock() {
  const P = [], DECK_Y = 1.75, N = 16; // 大潮也淹不到

  for (let i = 0; i <= N; i++) {
    const d = 30 - (i * 32) / N, [x, z] = shorePoint(DOCK_DEG, d), [ax, az] = shorePoint(DOCK_DEG, d + 1), yaw = r2(Math.atan2(ax - x, az - z));

    P.push(box(2.2, 0.1, 2.1, x, DECK_Y, z, WOOD, 'skiDock', { rot: [0, yaw, 0] }));

    if (i % 2 === 0) for (const s of [-1, 1]) { const nx = Math.cos(yaw) * s, nz = -Math.sin(yaw) * s; P.push(cyl(0.1, 4.2, x + nx, DECK_Y - 2.1, z + nz, POST, 'skiDock', { seg: 6 })); }
  }

  return P;
}

/** 沙滩上的东西：小小一把伞、两张垫子、一根漂来的木头、几个贝壳。 */
function beachThings() {
  const [wx, wz] = shorePoint(62, 21), P = [];

  P.push(cyl(0.14, 3, wx, groundY(wx, wz) + 0.12, wz, '#9a8a70', 'driftwood', { rt: 0.09, seg: 6, rot: [0, 0.8, Math.PI / 2] }));

  for (let i = 0; i < 26; i++) { const [sx, sz] = shorePoint(22 + i * 2.4, 13 + (i % 6) * 1.8); P.push(ball(0.07, sx, groundY(sx, sz) + 0.05, sz, ['#efe6d8', '#d9b9a4', '#c8c0b0'][i % 3], 'shell')); }

  return P;
}

function axisLamps() {
  const axis = [[-3, 24], [3, 24], [-3, 38], [3, 38], [-4, 49], [4, 49]];
  const around = [[PARK_LINES[1], 38], [PARK_LINES[2], 8], [PARK_LINES[3], 26], [PARK_LINES[4], 26], [PARK_LINES[5], 30]].flatMap(([line, step]) => sampleLine(line.pts, step).slice(1, -1).map((p) => { const [cx, cz] = [PLAZA.x, PLAZA.z], len = Math.hypot(p.x - cx, p.z - cz) || 1;

 return [r2(p.x + ((cx - p.x) / len) * 2.4), r2(p.z + ((cz - p.z) / len) * 2.4)]; }));

  return [...axis, ...around].filter(([x, z]) => !nearPath(x, z, -0.2) && onIsland(x, z, 2) && Math.hypot(x - PLAZA.x, z - PLAZA.z) > PLAZA.r + 1).flatMap(([x, z]) => lamp(x, z));
}


// ── 沙滩上能玩的（2026-11-10 老大：娱乐要丰富，都有真实功能，规则在 src/activity-fun.js）────────
const ON_SAND = (deg, d) => { const [x, z] = shorePoint(deg, d);

  return [x, z, groundY(x, z)]; };

/** 沙滩排球场：两根柱子、一张网、四条边线、一个球。 */
function volleyballCourt() {
  const { x, z, yaw, nx, nz, tx, tz } = COURT, y = groundY(x, z), rot = [0, r2(yaw), 0], W = '#e8e4dc';
  const P = [box(0.08, 0.02, 16, x + nx * 4, y + 0.03, z + nz * 4, W, 'court', { rot }), box(0.08, 0.02, 16, x - nx * 4, y + 0.03, z - nz * 4, W, 'court', { rot }), box(8, 0.02, 0.08, x + tx * 8, y + 0.03, z + tz * 8, W, 'court', { rot }), box(8, 0.02, 0.08, x - tx * 8, y + 0.03, z - tz * 8, W, 'court', { rot })];

  for (const s of [-1, 1]) P.push(cyl(0.06, 2.5, x + nx * 4.6 * s, y + 1.25, z + nz * 4.6 * s, '#3a3836', 'court', { seg: 6 }));

  P.push(box(9.2, 0.9, 0.02, x, y + 1.95, z, '#f0efe6', 'courtNet', { rot }), box(9.2, 0.07, 0.04, x, y + 2.42, z, '#3f7fb0', 'courtNet', { rot }), ball(0.17, x + tx * 3.4 + nx, y + 0.18, z + tz * 3.4 + nz, '#e8c94f', 'court'));

  return P;
}

function umbrellaSet(deg, d, color) {
  const [x, z, y] = ON_SAND(deg, d), P = [cyl(0.03, 2.2, x, y + 1.1, z, '#e8e4dc', 'umbrella', { seg: 6 }), cone(1.3, 0.55, x, y + 2.35, z, color, 'umbrella', 8)];

  for (const s of [-0.75, 0.75]) P.push(box(0.62, 0.04, 1.7, x + s, groundY(x + s, z + 0.8) + 0.04, z + 0.8, s < 0 ? '#d98a4a' : '#5a86b0', 'umbrella'));
  P.push(box(0.62, 0.04, 1.7, x, groundY(x, z + 1) + 0.04, z + 1, '#ece9e2', 'umbrella')); // 12-16 当中添一张白的（三妹的），往外让 20 厘米别压着伞杆

  return P;
}

function kayakAt(deg, d, yaw, color) {
  const [x, z, y] = ON_SAND(deg, d), rot = [0, r2(yaw), 0];

  return [{ s: 'sphere', r: 1, seg: [10, 6], at: [r2(x), r2(y + 0.2), r2(z)], rot, sc: [0.34, 0.2, 1.9], c: color, tag: 'kayak' }, box(0.3, 0.05, 0.7, x, y + 0.38, z, '#3a3836', 'kayak', { rot }), box(0.05, 0.04, 2, x + 0.5, y + 0.06, z, '#c8c0b0', 'kayak', { rot: [0, r2(yaw + 0.4), 0] })];
}

export const BONFIRE = Object.freeze((() => { const [x, z, y] = ON_SAND(50, 33);

  return { x, y, z }; })());

function firePit() {
  const { x, y, z } = BONFIRE, P = [];

  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2; P.push(rock(0.28, x + Math.cos(a) * 1.05, y + 0.1, z + Math.sin(a) * 1.05, 500 + i, '#6f6a62', 'firePit')); }

  for (const a of [0.4, 1.5, 2.6]) P.push(cyl(0.08, 1, x, y + 0.14, z, '#5c4632', 'firePit', { seg: 6, rot: [0, a, Math.PI / 2] }));

  for (const [dx, dz, yaw] of [[-3, 0.6, 1.4], [2.8, 1.2, 1.9], [0.2, -3.2, 0]]) P.push(cyl(0.22, 2.2, x + dx, groundY(x + dx, z + dz) + 0.2, z + dz, '#9a8a70', 'firePit', { seg: 7, rot: [0, yaw, Math.PI / 2] }));

  return P;
}

/** 沙堡的位置（哪座堆得大由真实数据定，sealife.js 按数据摆）。 */
export const CASTLE_SPOTS = Object.freeze([52, 56, 60, 64, 48, 68].map((deg) => { const [x, z, y] = ON_SAND(deg, 19);

  return Object.freeze([x, y, z]); }));

/** 一座沙堡（放在原点，高度按 size 由外面缩放）。 */
export function castleParts() {
  const S = '#d6c592', P = [box(1.5, 0.5, 1.5, 0, 0.25, 0, S, 'castle'), box(0.8, 0.45, 0.8, 0, 0.72, 0, S, 'castle')];

  for (const [x, z] of [[-0.7, -0.7], [0.7, -0.7], [-0.7, 0.7], [0.7, 0.7]]) P.push(cyl(0.24, 0.75, x, 0.37, z, S, 'castle', { seg: 7 }), cone(0.28, 0.3, x, 0.9, z, S, 'castle', 7));

  return P;
}

/** 水上摩托（水面在 y = 0）。 */
export function jetskiParts(color) {
  return [
    { s: 'sphere', r: 1, seg: [10, 6], at: [0, 0.22, 0], sc: [0.55, 0.3, 1.45], c: color, tag: 'jetski' },
    box(0.72, 0.16, 1.5, 0, 0.42, -0.1, '#f0efe6', 'jetski'), box(0.36, 0.16, 0.95, 0, 0.58, -0.3, '#2c2c30', 'jetski'),
    cyl(0.05, 0.42, 0, 0.72, 0.55, '#3a3836', 'jetski', { seg: 6, rot: [0.5, 0, 0] }), box(0.7, 0.05, 0.05, 0, 0.92, 0.66, '#3a3836', 'jetski'),
  ];
}

/** 停在水上的：三台摩托（12-16 添了三妹的白色那台）、一圈浮球围出能玩的水面。 */
export const WATER_TOYS = Object.freeze((() => {
  const at = (deg, d) => shorePoint(deg, d);
  // 系在沙滩栈桥两边，浮球围出一片水面（11-10 老大：摩托离沙滩太远）
  // 12-16 白的三妹那台系在橘的同一边、再往外 3.4 米（out），一前一后错开不碰（摩托长 2.9），挨着栈桥头
  const skis = [[44, 0.75, '#e8833a', 0], [48, 0.85, '#3f7fb0', 0], [44, 0.75, '#e6e8ee', 3.4]].map(([deg, yaw, c, out]) => { const [x, z] = at(deg, -out);

    return Object.freeze({ deg, x, z, yaw, c, out }); });
  const buoys = Array.from({ length: 13 }, (_, i) => at(28 + i * 3, -12));

  return Object.freeze({ skis, buoys });
})());

/** 吊床：松林里一小块空地，两根立柱挂一张布。 */
function hammockSet() {
  const { x, z } = CLEARING, y = groundY(x, z), P = [];

  for (const s of [-1.5, 1.5]) P.push(cyl(0.09, 1.9, x + s, y + 0.95, z, POST, 'hammock', { seg: 6 }));

  P.push({ s: 'sphere', r: 1, seg: [10, 6], at: [r2(x), r2(y + 0.74), r2(z)], sc: [1.5, 0.14, 0.42], c: '#c9574a', tag: 'hammock' });

  return P;
}

/** 水塘边打水漂的一小堆扁石片、草地上一块野餐布。 */
function smallThings() {
  const P = [];

  for (let i = 0; i < 7; i++) { const x = POND.x - POND.r - 1.2 + i * 0.22, z = POND.z + 3 + (i % 3) * 0.2; P.push({ s: 'sphere', r: 1, seg: [6, 4], at: [r2(x), r2(groundY(x, z) + 0.05), r2(z)], sc: [0.13, 0.04, 0.1], c: '#8f897d', tag: 'skipStones' }); }

  { // 2026-11-10 老大：野餐毯埋进去了。坡上要顺着地势斜着铺，再抬到比这块地最高处都高
    const cx = 47.5, cz = -1, sx = (groundY(cx + 1.2, cz) - groundY(cx - 1.2, cz)) / 2.4, sz = (groundY(cx, cz + 1) - groundY(cx, cz - 1)) / 2, y0 = groundY(cx, cz), plane = (x, z) => y0 + sx * (x - cx) + sz * (z - cz);
    let lift = 0;

    for (let i = -4; i <= 4; i++) for (let j = -4; j <= 4; j++) { const x = cx + i * 0.3, z = cz + j * 0.25; lift = Math.max(lift, groundY(x, z) - plane(x, z)); }

    const rot = [-Math.atan(sz), 0, Math.atan(sx)], at = (z, h) => plane(cx, z) + lift + h;

    P.push({ ...box(2.4, 0.03, 2, cx, at(cz, 0.05), cz, '#c9574a', 'picnicCloth'), rot }, { ...box(2.4, 0.04, 0.3, cx, at(-0.4, 0.06), -0.4, '#f0efe6', 'picnicCloth'), rot });
  }

  return P;
}

const PERCH_COLORS = Object.freeze(['#8a6a48', '#4f86c8', '#e0b030', '#c9574a', '#3a3836']);

/** 落在树梢上的小鸟（飞着的在 sealife.js）。 */

/** 她们能待的具体位置（活动写的 spot、能坐的地方）：3D 站位、拍照取景都读这份。h 是座面高，re 表示能用 home sit 坐上去。 */
export const OUTDOOR_POINTS = Object.freeze((() => {
  const sand = (deg, d, face, extra = {}) => ({ room: 'beach', at: shorePoint(deg, d), face, ...extra });
  const [cx, cz] = CASTLE_SPOTS[0] ? [CASTLE_SPOTS[0][0], CASTLE_SPOTS[0][2]] : [0, 0];

  return {
    排球场上: { room: 'beach', at: [r2(COURT.x + COURT.tx * 3.6), r2(COURT.z + COURT.tz * 3.6)], face: 0 },
    皮划艇上: sand(40, 27.5, 135),
    海里: sand(50, 16, 135),
    篝火边: { room: 'beach', at: [r2(BONFIRE.x + 2), r2(BONFIRE.z + 1)], face: 270 },
    沙堡旁边: { room: 'beach', at: [r2(cx + 1.8), r2(cz + 0.6)], face: 270 },
    潮线边: sand(50, 24, 135),
    水上摩托上: sand(44, 14, 135),
    水塘边: { room: 'meadow', at: POND_EDGE, face: 90 },
    草地中间: { room: 'meadow', at: [42, 2], face: 90 },
    草地上的长椅: { room: 'meadow', at: [38, 15], face: 180, h: 0.5, re: /草地.*长椅|长椅/ },
    野餐桌边: { room: 'meadow', at: [44, -3], face: 0, h: 0.46, re: /野餐/ },
    吊床上: { room: 'grove', at: [CLEARING.x, CLEARING.z], face: 90, h: 0.74, re: /吊床/, solo: true },
    沙滩躺垫: { room: 'beach', at: (() => { const [x, z] = shorePoint(53, 31);

 return [r2(x - 0.75), r2(z + 0.8)]; })(), face: 135, h: 0.1, re: /躺垫|沙滩.*椅/ },
    望海崖的长椅: { room: 'lookout', at: [r2(LOOKOUT.x + 2.6), r2(LOOKOUT.z + 2.2)], face: 45, h: 0.5, re: /望海崖|长椅/ },
  };
})());

function perchedBirds() {
  return groveSpots().filter((_, i) => i % 5 === 0).flatMap(({ x, z, k, size }) => {
    const h = (3.4 + (k % 4) * 0.55) * size, top = groundY(x, z) + 1.9 * size + h, c = PERCH_COLORS[k % PERCH_COLORS.length], yaw = r2(k * 1.3);

    return [{ s: 'sphere', r: 1, seg: [6, 4], at: [x, r2(top + 0.05), z], rot: [0, yaw, 0], sc: [0.17, 0.15, 0.3], c, tag: 'perchBird' }, ball(0.12, x + Math.sin(yaw) * 0.26, top + 0.18, z + Math.cos(yaw) * 0.26, c, 'perchBird')];
  });
}

function beachFun() {
  return [...volleyballCourt(), ...umbrellaSet(53, 31, '#c9574a'), ...umbrellaSet(60, 31, '#3f7fb0'), ...umbrellaSet(67, 31, '#e8c94f'), ...kayakAt(40, 28, 0.8, '#e8833a'), ...kayakAt(41.5, 28.5, 0.9, '#4f9d6a'), ...skiDock(), ...firePit(), ...hammockSet(), ...smallThings(), ...perchedBirds()];
}

// ── 2026-11-28 老大：「在家外添加一个垃圾粉碎机器……她们扔垃圾得出门扔到这儿」（src/trash.js，room 'garden'）──────────
// 门廊东头、台阶东边（离门廊 0.1 米）：在图上找的空地（不压门廊和别的东西、不在铺的路上，走的路网和岛上随意逛的网格都离它 0.45 米以上）。
// 正面（出料口、面板）朝南对着院子，人站在它南边倒；前后深 d、左右宽 w。会动的（盖子、刀辊、指示灯、碎屑）在 life3d.js。
export const SHREDDER = Object.freeze({ x: 2.6, z: 8.9, face: 180, w: 1, d: 0.7, h: 1.1, y: r2(groundY(2.6, 8.9)), n: '垃圾粉碎机', stand: Object.freeze([2.6, 9.8]) });

/** 垃圾粉碎机的机身（静态）：底座、机身、出料口、小面板、黄色警示条、上面一圈敞着的漏斗口。 */
function shredderParts() {
  const S = SHREDDER, a = (S.face * Math.PI) / 180, fx = Math.sin(a), fz = -Math.cos(a), sx = -fz, sz = fx; // f 正面朝的方向，s 横着顺路
  const at = (f, y, l) => [r2(S.x + fx * f + sx * l), r2(S.y + y), r2(S.z + fz * f + sz * l)], yaw = r2(Math.atan2(fx, fz)), T = 'shredder';
  const pt = (f, y, l, w, h, d, c, extra = {}) => ({ s: 'box', w: r2(w), h: r2(h), d: r2(d), at: at(f, y, l), rot: [0, yaw, 0], c, tag: T, ...extra }); // w 横、d 前后
  const D = S.d, W = S.w, top = S.h - 0.2, t = 0.03, steel = '#7d858c', hop = '#5f666c';

  return [
    pt(0, 0.05, 0, W + 0.06, 0.1, D + 0.06, '#55595f'),
    pt(0, 0.1 + (top - 0.1) / 2, 0, W, top - 0.1, D, steel, { bev: 0.025 }),
    pt(D / 2 + 0.004, 0.42, 0, 0.5, 0.22, 0.012, '#2c2e33'), // 出料口
    pt(D / 2 + 0.008, top - 0.16, -0.28, 0.26, 0.12, 0.02, '#2c2e33'), // 小面板
    pt(D / 2 + 0.006, 0.66, 0.2, 0.18, 0.03, 0.004, '#e8c94f'), // 黄色警示条
    pt(0, top + 0.1, -W / 2 + t / 2, t, 0.2, D, hop), pt(0, top + 0.1, W / 2 - t / 2, t, 0.2, D, hop), // 漏斗口四面
    pt(D / 2 - t / 2, top + 0.1, 0, W, 0.2, t, hop), pt(-D / 2 + t / 2, top + 0.1, 0, W, 0.2, t, hop),
    pt(0, top + 0.005, 0, W - 2 * t, 0.01, D - 2 * t, '#1d1f22') // 口里黑黑的
  ];
}

/** 岛上全部的公园零件。 */
export function parkParts() {
  return [...paving(), ...plaza(), ...axisLamps(), ...grove(), ...clumps(), ...windTrees(), ...shoreRocks(), ...tufts(), ...flowers(), ...flowerBeds(), ...shrubs(), ...woodlands(), ...dunePlants(), ...meadowProps(), ...pond(), ...lookout(), ...beachThings(), ...beachFun(), ...shredderParts()];
}

// ── 桥：从岛北边的桥头，略带弯，一直搭到对面候潮岛西南角的桥头（候潮那边的桥头对到这一点，houchao-data.js） ───────────
export const BRIDGE_CONTROL = Object.freeze([[BRIDGE_HEAD.x, BRIDGE_HEAD.z], [180, -168], [300, -232], [441, -322]]);
const DECK_W = 2.6;
export const bridgePoints = () => {
  const pts = sampleLine(BRIDGE_CONTROL, 8), n = pts.length - 1, y0 = groundY(BRIDGE_HEAD.x, BRIDGE_HEAD.z) + 0.18;
  // 那头落在候潮岛的岸上（地面高度 + 桥面厚）；中间拱起的高度跟原来一样（原来那头是 8.2 米高的礁石）
  const y1 = HOUCHAO.landing[1] + 0.18, arch = 2.2 + Math.max(0, (8.2 - y1) / 2);

  return pts.map((p, i) => { const t = i / n;

    return [p.x, r2(y0 + (y1 - y0) * t + arch * Math.sin(Math.PI * t)), p.z]; });
};

export function bridgeParts() {
  const pts = bridgePoints(), P = [];

  for (let i = 0; i + 1 < pts.length; i++) {
    const [ax, ay, az] = pts[i], [bx, by, bz] = pts[i + 1], dx = bx - ax, dz = bz - az, len = Math.hypot(dx, dz), yaw = r2(Math.atan2(dx, dz)), pitch = r2(-Math.atan2(by - ay, len));
    const side = (s) => [ax + (s * DECK_W * Math.cos(yaw)) / 2, az - (s * DECK_W * Math.sin(yaw)) / 2];

    P.push(box(DECK_W, 0.2, len + 0.15, (ax + bx) / 2, (ay + by) / 2, (az + bz) / 2, WOOD, 'bridge', { rot: [pitch, yaw, 0] }));

    for (const s of [-1, 1]) {
      const [px, pz] = side(s);

      P.push(cyl(0.07, 1.15, px, ay + 0.58, pz, POST, 'bridge', { seg: 5 }), box(0.07, 0.07, len + 0.1, px + dx / 2, (ay + by) / 2 + 1.1, pz + dz / 2, '#6f5640', 'bridge', { rot: [pitch, yaw, 0] }));

      if (i % 3 === 1) P.push(cyl(0.3, ay + 5, px, (ay - 5) / 2, pz, '#7a7468', 'bridgePier', { rt: 0.24, seg: 6 }));
    }
  }

  // 桥头：一块石台、一道桥门，远远看得出路从这儿上桥
  { const [hx, hy, hz] = pts[0], [nx, , nz] = pts[1], yaw = r2(Math.atan2(nx - hx, nz - hz)), cs = Math.cos(yaw), sn = Math.sin(yaw), gy0 = groundY(BRIDGE_HEAD.x, BRIDGE_HEAD.z);

    P.push(cyl(BRIDGE_HEAD.r, 0.1, BRIDGE_HEAD.x, gy0 + 0.05, BRIDGE_HEAD.z, STONE, 'bridgeHead', { seg: 18 }));

    for (const s of [-1, 1]) P.push(box(0.34, 3.4, 0.34, hx + cs * 1.7 * s, hy + 1.7, hz - sn * 1.7 * s, POST, 'bridgeGate', { rot: [0, yaw, 0] }));

    P.push(box(4.2, 0.26, 0.34, hx, hy + 3.5, hz, POST, 'bridgeGate', { rot: [0, yaw, 0] }), box(2.2, 0.55, 0.06, hx, hy + 3, hz, '#d8cdb5', 'bridgeGate', { rot: [0, yaw, 0] })); }

  // 那头落在候潮岛的桥头上（候潮自己的桥门、石台在 houchao.js 里跟着岛一起画），不再垫礁石

  return P;
}


export {shoreRadius} from './terrain.js';
