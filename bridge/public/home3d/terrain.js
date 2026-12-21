// 3D 家：整座岛的地形（2026-11-10 老大：别贴块地上去，把咱们家做成一个小岛）。纯计算，不依赖 Three.js，scripts/test-home3d.mjs 测。
// 一张高度场：岸线按方位角写一圈半径（有海湾和岬角），再加噪声；离岸越近越低，沙滩缓、礁岸陡、崖最陡。
// 地带从水边往里一层层过渡：湿沙 → 干沙 → 沙丘 → 灌丛 → 草甸 → 北边小山的松林。
// 3D 里看到的地面、路、树、她们走的路网都从这里取高度，所以贴得上。坐标：x 东、z 南、y 上，米。
const r2 = (v) => Math.round(v * 100) / 100;
const lerp = (a, b, t) => a + (b - a) * t;
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const smooth = (a, b, v) => { const t = clamp01((v - a) / (b - a));

  return t * t * (3 - 2 * t); };

/** 岛的中心（只用来量方位角和半径，不是灯塔）。 */
export const ISLAND = Object.freeze({ cx: 70, cz: 8 });
/** 房子脚下那块平地的高度（跟原来的院子一样）。 */
export const YARD_Y = 2.08;

// 2026-11-10 老大：灯塔要在海边，离了海就错了；朝向是她们定的不能变，实在不行改岛的方向。
// 所以塔在原点不动，岸线按世界坐标画一圈：塔的西边、西南边紧贴海（塔基外面只留窄窄一圈礁石），岛的主体在塔的东边和北边，大门朝南留够走路的地方。
const COAST = Object.freeze([[-14, -6], [-12.5, 5], [-10, 11.5], [-11, 24], [-19, 40], [-22, 62], [-8, 84], [22, 100], [52, 110], [88, 112], [122, 96], [150, 68], [164, 36], [156, 8], [150, -20], [146, -44], [132, -68], [110, -86], [88, -94], [58, -100], [26, -103], [0, -94], [-17, -68], [-21, -40], [-18, -20]]);
const spline = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
const CELLS = 720;

/** 把岸线换成「从岛中心往这个方向走多远到岸」：半度一格。 */
const RADII = (() => {
  const n = COAST.length, samples = [];

  for (let i = 0; i < n; i++) for (let k = 0; k < 24; k++) {
    const [a, b, c, d] = [COAST[(i + n - 1) % n], COAST[i], COAST[(i + 1) % n], COAST[(i + 2) % n]], t = k / 24;
    const dx = spline(a[0], b[0], c[0], d[0], t) - ISLAND.cx, dz = spline(a[1], b[1], c[1], d[1], t) - ISLAND.cz;

    samples.push([((Math.atan2(dz, dx) * 180) / Math.PI + 360) % 360, Math.hypot(dx, dz)]);
  }

  samples.sort((p, q) => p[0] - q[0]);

  const m = samples.length, out = new Float64Array(CELLS);

  for (let c = 0, j = 0; c < CELLS; c++) {
    const deg = c / 2;

    while (j < m && samples[j][0] < deg) j += 1;

    const hi = samples[j % m], lo = samples[(j + m - 1) % m], span = ((hi[0] - lo[0]) + 360) % 360 || 1;

    out[c] = lerp(lo[1], hi[1], (((deg - lo[0]) + 360) % 360) / span);
  }

  return out;
})();

const window01 = (deg, center, half) => 1 - smooth(half * 0.45, half, Math.abs((((deg - center + 180) % 360) + 360) % 360 - 180));

/** 这个方位是沙滩（东南海湾）的程度。 */
export const beachAmount = (deg) => window01(deg, 46, 58);
/** 这个方位是崖（东北岬角）的程度。 */
export const cliffAmount = (deg) => window01(deg, -44, 30);
/** 这个方位是小港（塔南边不远的码头）的程度。 */
export const harborAmount = (deg) => window01(deg, 165, 10);
/** 这个方位是塔跟前那段贴海的岸的程度：岸线齐整，几米就下到海里。 */
export const towerCoastAmount = (deg) => window01(deg, 178, 36);

function tableRadius(deg) {
  const u = ((((deg % 360) + 360) % 360) * CELLS) / 360, i = Math.floor(u) % CELLS;

  return lerp(RADII[i], RADII[(i + 1) % CELLS], u - Math.floor(u));
}

/** 这个方位上岸线离中心多远（米）。沙滩段噪声小，礁岸段碎，塔跟前的岸齐整。 */
export function shoreRadius(deg) {
  const th = (deg * Math.PI) / 180;
  const ragged = 3.2 * Math.sin(7 * th + 1.1) + 2.2 * Math.sin(13 * th + 0.4) + 1.3 * Math.sin(23 * th + 2) + 0.7 * Math.sin(41 * th + 0.9);

  return tableRadius(deg) + ragged * (1 - 0.85 * beachAmount(deg)) * (1 - 0.7 * harborAmount(deg)) * (1 - 0.92 * towerCoastAmount(deg));
}

/** 值噪声：格点上按哈希取值，中间平滑插值。同样的坐标永远同样的值。 */
function lattice(i, j) {
  let h = Math.imul(i, 374_761_393) + Math.imul(j, 668_265_263);
  h = Math.imul(h ^ (h >>> 13), 1_274_126_177);

  return (((h ^ (h >>> 16)) >>> 0) / 2 ** 32) * 2 - 1;
}

function noise(x, z) {
  const i = Math.floor(x), j = Math.floor(z), u = smooth(0, 1, x - i), v = smooth(0, 1, z - j);

  return lerp(lerp(lattice(i, j), lattice(i + 1, j), u), lerp(lattice(i, j + 1), lattice(i + 1, j + 1), u), v);
}

const fbm = (x, z) => noise(x, z) * 0.6 + noise(x * 2.1 + 7, z * 2.1 + 3) * 0.28 + noise(x * 4.3 + 1, z * 4.3 + 9) * 0.12;
const bump = (x, z, cx, cz, sx, amp) => amp * Math.exp(-(((x - cx) / sx) ** 2 + ((z - cz) / sx) ** 2));

/** 地势：缓缓起伏的草地，北边一座小山（灯塔后面），东北岬角抬高。 */
function inland(x, z) {
  return 2.5 + fbm(x / 34, z / 34) * 1.05 + bump(x, z, 10, -58, 26, 7.5) + bump(x, z, 132, -54, 14, 6.5) + bump(x, z, 72, 8, 24, 0.9);
}

/** 平地：院子（圆角矩形）、广场、望海崖的平台、桥头。 */
export const PLAZA = Object.freeze({ x: 55, z: 10, r: 7.5 }); // 11-10 老大：喷泉在岛中央
export const POND = Object.freeze({ x: 119, z: -18, r: 8 });
export const POND_EDGE = Object.freeze([109.5, -18]); // 水塘边打水漂的地方
export const HILL = Object.freeze({ x: 10, z: -58, r: 34 });
export const LOOKOUT = Object.freeze((() => { const [x, z] = shorePoint(-44, 11);

  return { x, z, r: 6 }; })());
export const BRIDGE_HEAD = Object.freeze((() => { const [x, z] = shorePoint(-68, 7);

  return { x, z, r: 4 }; })());

const padDist = (x, z) => { const dx = Math.max(-8 - x, 0, x - 22), dz = Math.max(-17 - z, 0, z - 18);

  return Math.hypot(dx, dz); };

function polar(x, z) {
  const dx = x - ISLAND.cx, dz = z - ISLAND.cz;

  return { r: Math.hypot(dx, dz), deg: (Math.atan2(dz, dx) * 180) / Math.PI };
}

/** 没有压平之前的地面。 */
function rawGround(x, z) {
  const { r, deg } = polar(x, z), d = shoreRadius(deg) - r;
  const beach = beachAmount(deg), cliff = cliffAmount(deg), harbor = harborAmount(deg);

  if (d <= 0) return Math.max(-8, -0.15 + d * lerp(0.5, 0.09, beach));

  const high = inland(x, z), width = lerp(lerp(lerp(9, 15, harbor), 4, cliff), 4.5, towerCoastAmount(deg));
  const rocky = -0.15 + (high + 0.15) * smooth(0, width, d);
  const dune = 0.75 * smooth(38, 48, d) * (1 - smooth(58, 74, d)) * (0.55 + 0.45 * noise(x / 6, z / 6));
  const sandy = lerp(-0.15 + 0.06 * d + dune, high, smooth(46, 78, d));

  return lerp(rocky, sandy, beach);
}

/** 沙滩排球场：沿岸摆，脚下一块平的。tx,tz 沿岸，nx,nz 朝海。 */
export const COURT = Object.freeze((() => { const deg = 30, th = (deg * Math.PI) / 180, [x, z] = shorePoint(deg, 30);

  return { x, z, r: 11, yaw: -th, nx: Math.cos(th), nz: Math.sin(th), tx: -Math.sin(th), tz: Math.cos(th) }; })());

const FLATS = Object.freeze([
  { x: COURT.x, z: COURT.z, r: COURT.r, fall: 6 },
  { x: PLAZA.x, z: PLAZA.z, r: PLAZA.r, fall: 8 },
  { x: LOOKOUT.x, z: LOOKOUT.z, r: LOOKOUT.r, fall: 3 },
  { x: BRIDGE_HEAD.x, z: BRIDGE_HEAD.z, r: BRIDGE_HEAD.r, fall: 5 },
].map((f) => Object.freeze({ ...f, y: rawGround(f.x, f.z) })));

function shaped(x, z) {
  let y = rawGround(x, z);

  for (const f of FLATS) y = lerp(y, f.y, 1 - smooth(f.r, f.r + f.fall, Math.hypot(x - f.x, z - f.z)));

  // 院子压平，但只压岸上的：塔跟前几米就要下到海里
  const { r, deg } = polar(x, z);

  y = lerp(y, YARD_Y, (1 - smooth(0, 16, padDist(x, z))) * smooth(0.8, 4.5, shoreRadius(deg) - r));

  const wobble = 1 + 0.25 * noise(x / 5 + 40, z / 5);
  const inPond = 1 - smooth(POND.r * 0.3, POND.r * wobble, Math.hypot(x - POND.x, z - POND.z));

  return y - 2.2 * inPond;
}

/** 水塘的水面（比岸低一点，地形自然把水围成不规则的形状）。 */
export const POND_WATER_Y = r2(rawGround(POND.x, POND.z) - 1.05);

// 一整块网格：范围和格距。地面高度按三角形插值，跟画出来的面严丝合缝，东西不会悬空也不会埋进去。
export const GRID = Object.freeze({ x0: -60, z0: -122, cell: 1.5, nx: 162, nz: 172 });
const cache = new Float64Array((GRID.nx + 1) * (GRID.nz + 1)).fill(Number.NaN);

function corner(i, j) {
  const k = j * (GRID.nx + 1) + i;

  if (Number.isNaN(cache[k])) cache[k] = shaped(GRID.x0 + i * GRID.cell, GRID.z0 + j * GRID.cell);

  return cache[k];
}

/** 这一点的地面有多高（米）。岛外面是海底，负数。 */
export function groundY(x, z) {
  const u = (x - GRID.x0) / GRID.cell, v = (z - GRID.z0) / GRID.cell;

  if (u < 0 || v < 0 || u >= GRID.nx || v >= GRID.nz) return -8;

  const i = Math.floor(u), j = Math.floor(v), s = u - i, t = v - j;
  const a = corner(i, j), c = corner(i + 1, j + 1);

  return s >= t ? a + (corner(i + 1, j) - a) * s + (c - corner(i + 1, j)) * t : a + (c - corner(i, j + 1)) * s + (corner(i, j + 1) - a) * t;
}

/** 码头：西边小港里，从地面低到码头面的地方起，往西 24 米。 */
export const PIER = (() => { const z = 30, y = 1.7; let x = -4;

  while (groundY(x, z) > y - 0.05 && x > -70) x -= 0.5;

  return Object.freeze({ x0: x, x1: x - 24, y, z }); })();

/** 码头尽头的钓鱼台（2026-11-10 老大：这里适合钓鱼，改造一下）。 */
export const FISH_DECK = Object.freeze({ x: PIER.x1 - 2.6, z: PIER.z, w: 7.6, d: 10 });

/** 上大屋顶的楼梯（2026-11-10 老大：两个天台都上不去）：从小露台北边沿翼房东墙往北上，女儿墙在 gapZ 这段开口。 */
// 2026-12-16 从翼房东墙边挪到白珑屋东边（她的屋接在翼房二层东头，原来那道楼梯正好在那儿）
export const ROOF_STAIR = Object.freeze({ x: 11.75, w: 1, z0: -3.55, z1: -8.5, gapZ: Object.freeze([-9.6, -8.6]), landZ: -9.1, spot: Object.freeze([3.2, -8.4]) });

/** 这一点在岛上吗（平均潮位以上）。 */
export const onIsland = (x, z, margin = 0) => { const { r, deg } = polar(x, z);

  return shoreRadius(deg) - r >= margin; };

/** 这一点离岸多远、在什么方位（给摆东西用）。 */
export const shoreInfo = (x, z) => { const { r, deg } = polar(x, z);

  return { d: shoreRadius(deg) - r, deg, beach: beachAmount(deg), cliff: cliffAmount(deg), harbor: harborAmount(deg) }; };

/** 方位角上离岸 d 米的点（d 负的是海里）。 */
export function shorePoint(deg, d = 0) {
  const r = shoreRadius(deg) - d, th = (deg * Math.PI) / 180;

  return [r2(ISLAND.cx + Math.cos(th) * r), r2(ISLAND.cz + Math.sin(th) * r)];
}

/** 她们能去的外面的地方：路网上的点、脸朝哪（方位角）。 */
const BEACH_SPOT = shorePoint(46, 27);

export const OUTDOOR_SPOTS = Object.freeze({ meadow: ['md', 42, -1, 180], grove: ['gv', 28, -69, 45], lookout: ['lk', LOOKOUT.x, LOOKOUT.z, 45], beach: ['bc', BEACH_SPOT[0], BEACH_SPOT[1], 135], shore: ['so', -8, 76, 225] });

// ── 路 ──────────────────────────────────────────────────────────────
// 公园的路分层：大门往南一条正路（axis）→ 小广场 → 主环线（loop）绕全岛 → 支路（branch）去各处。
// 点：[x, z] 或 [x, z, 路网里的名字]；同名的点是路口。
export const PARK_LINES = Object.freeze([
  { kind: 'axis', pts: [[0, 10.4, 'y0'], [0, 15.6, 'yGate'], [0, 30, 'pJ'], [0, 50, 'sJ']] },
  // 主环线照老大画的黄线：从门前路口往南绕，东岸、东北岸，穿松林到塔后面，再沿塔东边回到路口
  { kind: 'loop', pts: [[0, 50, 'sJ'], [10.9, 59.8], [20.7, 69.1], [33.7, 74.4], [54.1, 78.6, 'sS'], [68.2, 74.2], [80.8, 65.8], [90.8, 53, 'bJ'], [95.7, 33.7], [102.4, 15, 'eJ'], [107, -2], [106.7, -16.1, 'pdJ'], [105.8, -28.1], [101.1, -43.8, 'lJ'], [91, -56.7, 'nJ'], [76.7, -72.3], [57.5, -81.4, 'nS'], [39.4, -85.5], [21.4, -84.8, 'gJ'], [9.9, -76.1], [5.8, -63.5], [7.1, -43.2], [10.7, -32.6], [22.1, -20.3], [27.7, -3.2], [29.4, 10.3, 'eY'], [23.7, 24.6], [15.9, 38.2], [0, 50, 'sJ']] },
  // 四条放射路：从环线到岛中央的广场
  { kind: 'spoke', pts: [[29.4, 10.3, 'eY'], [42, 10, 'plW'], [PLAZA.x, PLAZA.z, 'plz']] },
  { kind: 'spoke', pts: [[54.1, 78.6, 'sS'], [56, 46], [PLAZA.x, PLAZA.z, 'plz']] },
  { kind: 'spoke', pts: [[102.4, 15, 'eJ'], [80, 12], [PLAZA.x, PLAZA.z, 'plz']] },
  { kind: 'spoke', pts: [[57.5, -81.4, 'nS'], [58, -36], [PLAZA.x, PLAZA.z, 'plz']] },
  { kind: 'branch', pts: [[0, 30, 'pJ'], [-4, 30], [r2(PIER.x0 + 0.4), PIER.z, 'yP6']] }, // 去码头
  { kind: 'branch', pts: [[0, 10.4, 'y0'], [4.42, 12.48, 'gW'], [14, 12.6], [22, 12], [29.4, 10.3, 'eY']] }, // 菜地南边，接环线
  { kind: 'branch', pts: [[42, 10, 'plW'], [42, 4], [42, -1, 'md']] }, // 东坡草地的野餐桌
  { kind: 'branch', pts: [[0, 50, 'sJ'], [3, 62], [2, 76, 'sP']] }, // 南头看海
  { kind: 'branch', pts: [[2, 76, 'sP'], [-4, 78], [-8, 76, 'so']] }, // 礁石滩
  { kind: 'branch', pts: [[90.8, 53, 'bJ'], [(90.8 + BEACH_SPOT[0]) / 2, (53 + BEACH_SPOT[1]) / 2 + 2], [BEACH_SPOT[0], BEACH_SPOT[1], 'bc']] }, // 下沙滩
  { kind: 'branch', pts: [[101.1, -43.8, 'lJ'], [(101.1 + LOOKOUT.x) / 2, (-43.8 + LOOKOUT.z) / 2 + 2], [LOOKOUT.x, LOOKOUT.z, 'lk']] }, // 上望海崖
  { kind: 'branch', pts: [[91, -56.7, 'nJ'], [(91 + BRIDGE_HEAD.x) / 2 + 1, (-56.7 + BRIDGE_HEAD.z) / 2], [BRIDGE_HEAD.x, BRIDGE_HEAD.z, 'bH']] }, // 桥头
  { kind: 'branch', pts: [[21.4, -84.8, 'gJ'], [25, -77], [28, -69, 'gv']] }, // 松林里的空地
  { kind: 'branch', pts: [[106.7, -16.1, 'pdJ'], [POND_EDGE[0], POND_EDGE[1], 'pd']] }, // 水塘边
]);

const catmull = (a, b, c, d, t) => 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);

/** 一条路按大约 step 米取点（平滑弯过控制点）。返回 [{ x, z, id? }]，控制点都留着。 */
export function sampleLine(pts, step) {
  const out = [];

  for (let i = 0; i + 1 < pts.length; i++) {
    const a = pts[Math.max(0, i - 1)], b = pts[i], c = pts[i + 1], d = pts[Math.min(pts.length - 1, i + 2)];
    const n = Math.max(1, Math.round(Math.hypot(c[0] - b[0], c[1] - b[1]) / step));

    for (let k = 0; k < n; k++) out.push({ x: r2(catmull(a[0], b[0], c[0], d[0], k / n)), z: r2(catmull(a[1], b[1], c[1], d[1], k / n)), ...(k === 0 && b[2] ? { id: b[2] } : {}) });
  }

  const last = pts.at(-1);
  out.push({ x: last[0], z: last[1], ...(last[2] ? { id: last[2] } : {}) });

  return out;
}

const SAMPLED = PARK_LINES.map((l) => sampleLine(l.pts, 2));

/** 这一点在不在路上（树、草别长在路上）。 */
export function nearPath(x, z, clear = 1.4) {
  return SAMPLED.some((line) => line.some((p) => Math.hypot(p.x - x, p.z - z) < clear + 1));
}

// ── 地面颜色：按地带一层层过渡，不留硬边 ─────────────────────────────
const C = Object.freeze({
  deep: [0.17, 0.27, 0.32], wet: [0.61, 0.54, 0.4], sand: [0.86, 0.78, 0.6], dune: [0.71, 0.7, 0.47], shrub: [0.47, 0.53, 0.33], grass: [0.53, 0.57, 0.39], light: [0.62, 0.64, 0.42], forest: [0.33, 0.42, 0.27], rock: [0.45, 0.43, 0.39], dark: [0.36, 0.35, 0.33],
});
const mix = (a, b, t) => [lerp(a[0], b[0], t), lerp(a[1], b[1], t), lerp(a[2], b[2], t)];

function landColor(x, z, y, info) {
  const n = noise(x / 7 + 11, z / 7 + 5), m = noise(x / 19 + 31, z / 19 + 17);
  let c = mix(C.grass, C.light, smooth(-0.4, 0.5, m));

  c = mix(c, C.forest, smooth(0.45, 0.85, Math.exp(-(((x - HILL.x) / HILL.r) ** 2 + ((z - HILL.z) / HILL.r) ** 2)) * 1.25 + n * 0.12));
  // 沙滩的层次：水边湿沙 → 干沙 → 沙丘带草 → 灌丛 → 草甸，边界按噪声抖开
  const reach = info.d + n * 4;
  const band = (a, b) => 1 - smooth(a, b, reach);
  const sandy = [[C.shrub, band(70, 88)], [C.dune, band(56, 72)], [C.sand, band(42, 58)], [C.wet, 1 - smooth(0.2, 1.05, y + n * 0.2)]];

  for (const [color, t] of sandy) c = mix(c, color, t * info.beach);

  return c;
}

/** 一个三角形的颜色（中心点、法线的 y、离岸距离）。 */
function triColor(x, z, y, ny) {
  const info = shoreInfo(x, z), n = noise(x / 3 + 5, z / 3 + 8);

  if (y < -2.2) return C.deep;

  const steep = smooth(0.9, 0.74, ny), shoreRock = (1 - info.beach) * (1 - smooth(1.5, lerp(7, 3, info.cliff) + n * 2, info.d));
  const rock = mix(C.rock, C.dark, smooth(-0.3, 0.5, n));
  const land = mix(landColor(x, z, y, info), rock, clamp01(Math.max(steep, shoreRock)));

  return mix(land, C.deep, smooth(-0.6, -2.2, y));
}

/** 整块地形的三角形：{ pos: Float32Array, color: Float32Array }，都是不共用顶点（平面着色），深海底的格子不要。颜色是 sRGB 0～1。 */
export function terrainMesh() {
  const { x0, z0, cell, nx, nz } = GRID, pos = [], col = [];
  const tri = (a, b, c) => {
    const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
    const nX = uy * vz - uz * vy, nY = uz * vx - ux * vz, nZ = ux * vy - uy * vx, len = Math.hypot(nX, nY, nZ) || 1;
    const color = triColor((a[0] + b[0] + c[0]) / 3, (a[2] + b[2] + c[2]) / 3, (a[1] + b[1] + c[1]) / 3, Math.abs(nY) / len);

    for (const p of [a, b, c]) { pos.push(p[0], p[1], p[2]); col.push(color[0], color[1], color[2]); }
  };

  const vert = (i, j) => [x0 + i * cell, corner(i, j), z0 + j * cell];

  for (let j = 0; j < nz; j++) for (let i = 0; i < nx; i++) {
    const a = vert(i, j), b = vert(i + 1, j), c = vert(i + 1, j + 1), d = vert(i, j + 1);

    if (Math.max(a[1], b[1], c[1], d[1]) < -7.5) continue;

    tri(a, c, b);
    tri(a, d, c);
  }

  return { pos: new Float32Array(pos), color: new Float32Array(col) };
}

/** 暗礁：[x, z, 大小]，都在岛外的海里，沙滩那段不放。 */
export const reefSpots = () => [-170, -140, -100, -28, 8, 84, 110, 128, 152, -118].map((deg, i) => { const [x, z] = shorePoint(deg, -(14 + (i % 3) * 7));

  return [x, z, 1.8 + (i % 4) * 0.55]; });

