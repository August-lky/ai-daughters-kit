// 3D 家：灯塔外观、礁石、远处的岛、码头和去候潮城的桥、船和鸟的零件清单（对面的候潮岛在 houchao.js）。纯数据，不依赖 Three.js（build.js 变成网格）。
// 照 HOUSE（src/home.js）和她俩画的图：塔身底下一截刷蓝，往上橘白相间七道，红顶，避雷针线顺外墙下地，石台基，
// 门槛垫高，外廊一圈栏杆、橘蓝白三把椅子（12-16 添了三妹的白椅子），暖柱从值班室北墙拐出去。平面（第四版）：海在南、门朝南、北边两层翼房、厨房在东。
// 坐标：x 东、z 南、y 上，米。塔中心在原点。
import { LAYOUT, BASE_Y, towerRadius, HOUSE_SCALE, kitchenX, wingZ, LAMP_RECLINE, lampSeatOf, LAMP_BED, LAMP_BEANBAG } from './logic.js';
import { BRIDGE_HEAD, FISH_DECK, PIER, ROOF_STAIR, groundY, reefSpots } from './terrain.js';
import { bridgeParts, bridgePoints, parkParts } from './park.js';
import { HOUCHAO } from './houchao-data.js';

/** 设计尺寸 → 真实尺寸（2026-11-10 放大，见 logic.js 的 HOUSE_SCALE）。 */
const hs = (v) => Math.round(v * HOUSE_SCALE * 1000) / 1000;
import { WING, KITCHEN, OWNER_ROOM, SANMEI_ROOM } from './plan.js';
import { liftParts } from './lift.js'; // 2026-12-19 直通电梯



const TAU = Math.PI * 2;
const r2 = (v) => Math.round(v * 1000) / 1000;
export const towerTop = (layout = LAYOUT) => layout.tower.y0 + layout.tower.h;
/** 塔面上一点：方位角 az（0 北 90 东），高度 y，往外抬 out。返回 { at, yaw }，yaw 让朝 +z 的扁片贴墙朝外。 */
export function onTower(az, y, out = 0, layout = LAYOUT) {
  const a = (az * Math.PI) / 180, r = towerRadius(y, layout) + out;

  return { at: [r2(Math.sin(a) * r), r2(y), r2(-Math.cos(a) * r)], yaw: r2(Math.atan2(Math.sin(a), -Math.cos(a))) };
}

/** 塔面的窗：石框、玻璃（夜里按屋子亮）、窗棂、窗台、过梁，可带一对风暴板。tag 是玻璃的。 */
function towerWindow(az, y, w, h, { tag = 'window', shutters = false, frame = '#5a4636', muntin = 2, sides = [-1, 1], narrow = false } = {}) {
  // 2026-11-08 窗放大后一整块平板贴不住弧形塔身，塔面会从玻璃里顶出来：宽窗顺着弧拆成几扇；高窗往外让一点（塔身下宽上窄）
  if (w > 1.3) {
    const R = Math.hypot(onTower(az, y, 0).at[0], onTower(az, y, 0).at[2]), n = Math.ceil(w / 1.05), pw = w / n, panes = [];

    for (let i = 0; i < n; i++) panes.push(...towerWindow(az + (((i - (n - 1) / 2) * pw) / R) * (180 / Math.PI), y, pw, h, { tag, frame, muntin: 1, shutters: shutters && (i === 0 || i === n - 1), sides: i === 0 ? [-1] : [1] }));

    return panes;
  }

  const lift = h >= 1.5 ? 0.07 : 0;
  const f = onTower(az, y, 0.03 + lift), g = onTower(az, y, 0.09 + lift), r = onTower(az, y, 0.13 + lift);
  const P = [
    { s: 'box', w: w + 0.3, h: h + 0.3, d: 0.1, at: f.at, rot: [0, f.yaw, 0], c: '#d9d2c4', tag: 'frame' },
    { s: 'box', w: w + 0.1, h: h + 0.1, d: 0.14, at: f.at, rot: [0, f.yaw, 0], c: frame, tag: 'frame' },
    { s: 'box', w, h, d: 0.12, at: g.at, rot: [0, g.yaw, 0], c: '#9fd0ee', tag }
  ];
  const off = (dx, dy, out) => { const a = (az * Math.PI) / 180, base = onTower(az, y + dy, out + lift);

 return { at: [r2(base.at[0] + Math.cos(a) * dx), base.at[1], r2(base.at[2] + Math.sin(a) * dx)], yaw: base.yaw }; };

  for (let i = 1; i < muntin; i++) { const p = off(-w / 2 + (w * i) / muntin, 0, 0.14); P.push({ s: 'box', w: 0.05, h, d: 0.04, at: p.at, rot: [0, p.yaw, 0], c: frame, tag: 'frame' }); }

  if (h > 0.8) { const p = off(0, 0, 0.14); P.push({ s: 'box', w, h: 0.05, d: 0.04, at: p.at, rot: [0, p.yaw, 0], c: frame, tag: 'frame' }); }

  const sill = off(0, -h / 2 - 0.2, 0.12), lintel = off(0, h / 2 + 0.2, 0.08);

  P.push({ s: 'box', w: w + (narrow ? 0.28 : 0.5), h: 0.1, d: 0.3, at: sill.at, rot: [0, sill.yaw, 0], c: '#c4bcac', tag: 'sill', bev: 0.015 }, { s: 'box', w: w + (narrow ? 0.26 : 0.46), h: 0.16, d: 0.18, at: lintel.at, rot: [0, lintel.yaw, 0], c: '#c4bcac', tag: 'sill', bev: 0.015 });

  if (shutters) for (const side of sides) {
    const s = off(side * (w / 2 + 0.34), 0, 0.09);

    P.push({ s: 'box', w: w * 0.3 + 0.18, h: h + 0.12, d: 0.07, at: s.at, rot: [0, s.yaw, 0], c: '#7a5434', tag: 'shutter', bev: 0.012 });

    for (let k = 0; k < 5; k++) { const b = off(side * (w / 2 + 0.34), -h / 2 + ((k + 0.5) / 5) * h, 0.13); P.push({ s: 'box', w: w * 0.3 + 0.1, h: 0.03, d: 0.02, at: b.at, rot: [0, b.yaw, 0], c: '#5f4128', tag: 'shutter' }); }
  }

  void r;

  return P;
}

/** 平墙上的窗（翼房、厨房、老爹屋）：facing 'x' 墙面朝 ±x（dir），'z' 墙面朝 ±z。 */
function flatWindow(x, y, z, facing, dir, w, h, { tag = 'window', shutters = false, box: flower = false } = {}) {
  const P = [], frame = '#5a4636', stone = '#d3cbbb';
  const put = (dA, dY, out, W, H, D, c, t, extra = {}) => P.push(facing === 'x' ? { s: 'box', w: D, h: H, d: W, at: [r2(x + dir * out), r2(y + dY), r2(z + dA)], c, tag: t, ...extra } : { s: 'box', w: W, h: H, d: D, at: [r2(x + dA), r2(y + dY), r2(z + dir * out)], c, tag: t, ...extra });

  put(0, 0, 0.02, w + 0.26, h + 0.26, 0.06, stone, 'frame');
  put(0, 0, 0.05, w + 0.08, h + 0.08, 0.08, frame, 'frame');
  put(0, 0, 0.07, w, h, 0.1, '#9fd0ee', tag);
  put(0, 0, 0.13, 0.05, h, 0.03, frame, 'frame');
  put(0, 0, 0.13, w, 0.05, 0.03, frame, 'frame');
  put(0, -h / 2 - 0.17, 0.11, w + 0.4, 0.09, 0.26, '#c4bcac', 'sill', { bev: 0.012 });
  put(0, h / 2 + 0.2, 0.05, w + 0.42, 0.15, 0.14, '#c4bcac', 'sill', { bev: 0.012 });

  if (shutters) { const sw = Math.min(0.55, w * 0.42), off = w / 2 + 0.15 + sw / 2;

 for (const s of [-1, 1]) { put(s * off, 0, 0.05, sw, h + 0.12, 0.06, '#7a5434', 'shutter', { bev: 0.012 });

 for (let k = 0; k < 5; k++) put(s * off, -h / 2 + ((k + 0.5) / 5) * h, 0.09, sw - 0.04, 0.03, 0.02, '#5f4128', 'shutter'); } }

  if (flower) {
    put(0, -h / 2 - 0.34, 0.3, w + 0.1, 0.22, 0.24, '#7a5434', 'flowerBox', { bev: 0.012 });

    for (let i = 0; i < 7; i++) { const dA = -w / 2 + ((i + 0.5) / 7) * w; P.push(facing === 'x' ? { s: 'sphere', r: 0.09, seg: [6, 5], at: [r2(x + dir * 0.33), r2(y - h / 2 - 0.2), r2(z + dA)], c: ['#d04a55', '#e8c75a', '#5f9154'][i % 3], tag: 'flowerBox' } : { s: 'sphere', r: 0.09, seg: [6, 5], at: [r2(x + dA), r2(y - h / 2 - 0.2), r2(z + dir * 0.33)], c: ['#d04a55', '#e8c75a', '#5f9154'][i % 3], tag: 'flowerBox' }); }
  }

  return P;
}

/** 灯塔（塔身本体另外画：橘白斜道要着色器；这里是塔身以外的所有东西）。 */
export function lighthouseParts(layout = LAYOUT) {
  const P = [];
  const top = towerTop(layout);
  const stone = '#8d877b', stone2 = '#9a9488', white = '#efe8dc', dark = '#3d3b3a', red = '#c63a36', wood = '#7a5434', F2 = layout.floors[2], gy = layout.floors[4];
  const doorAz = 180; // 第四版平面：门朝南（海）
  const tr = towerRadius(BASE_Y, layout);

  // ── 石台基：两层、一圈圈石块，门槛垫高 ──
  P.push({ s: 'cyl', rt: 7.7, rb: 8.5, h: 1.6, seg: 32, at: [0, BASE_Y - 0.8, 0], c: stone, tag: 'plinth' }, { s: 'cyl', rt: tr + 0.55, rb: tr + 0.65, h: 0.5, seg: 32, at: [0, BASE_Y + 0.25, 0], c: stone2, tag: 'plinth' }, { s: 'torus', r: 8.05, t: 0.02, arc: TAU, seg: [3, 48], at: [0, BASE_Y - 0.82, 0], rot: [Math.PI / 2, 0, 0], c: '#716b60', tag: 'plinthJoint' }, { s: 'torus', r: tr + 0.61, t: 0.02, arc: TAU, seg: [3, 48], at: [0, BASE_Y + 0.25, 0], rot: [Math.PI / 2, 0, 0], c: '#807a6e', tag: 'plinthJoint' });

  for (let i = 0; i < 36; i++) { const a = (i / 36) * TAU, even = i % 2; P.push({ s: 'box', w: 0.03, h: 0.76, d: 0.04, at: [r2(Math.sin(a) * (even ? 7.88 : 8.28)), r2(BASE_Y - (even ? 0.42 : 1.2)), r2(Math.cos(a) * (even ? 7.88 : 8.28))], rot: [0, r2(a), 0], c: '#716b60', tag: 'plinthJoint' }); }

  // 翼房和厨房底下的石基
  P.push({ s: 'box', w: hs(11.5), h: 2, d: r2(-5.25 - wingZ(-12.75)), at: [0, BASE_Y - 1, r2((-5.25 + wingZ(-12.75)) / 2)], c: stone, tag: 'plinth' }, { s: 'box', w: r2(kitchenX(15.7) - 4.7), h: 2, d: hs(6.4), at: [r2((4.7 + kitchenX(15.7)) / 2), BASE_Y - 1, 0], c: stone, tag: 'plinth' }, { s: 'box', w: r2(kitchenX(15.6) - kitchenX(10.2)), h: 2, d: hs(5.6), at: [r2((kitchenX(10.2) + kitchenX(15.6)) / 2), BASE_Y - 1, hs(3.2)], c: stone, tag: 'plinth' });

  // ── 大门 + 带顶的门廊 + 台阶 ──
  const dz = tr + 0.05, py = BASE_Y + 0.5;

  P.push({ s: 'box', w: 2.1, h: 2.85, d: 0.18, at: [0, r2(BASE_Y + 1.92), r2(dz)], c: '#c4bcac', tag: 'doorSurround', bev: 0.02 });
  P.push({ s: 'box', w: 1.6, h: 2.4, d: 0.16, at: [0, r2(BASE_Y + 1.72), r2(dz + 0.06)], c: '#5b3a26', tag: 'door' });

  for (const x of [-0.4, 0.4]) { P.push({ s: 'box', w: 0.68, h: 2.24, d: 0.04, at: [x, r2(BASE_Y + 1.72), r2(dz + 0.15)], c: '#6b4630', tag: 'door', bev: 0.012 });

 for (const yy of [0.72, 1.72]) P.push({ s: 'box', w: 0.5, h: 0.8, d: 0.02, at: [x, r2(BASE_Y + yy + 0.5), r2(dz + 0.175)], c: '#5b3a26', tag: 'door', bev: 0.01 }); }

  P.push({ s: 'box', w: 0.03, h: 2.3, d: 0.03, at: [0, r2(BASE_Y + 1.72), r2(dz + 0.17)], c: '#3a2618', tag: 'door' }, { s: 'torus', r: 0.07, t: 0.012, arc: TAU, seg: [4, 12], at: [0.18, r2(BASE_Y + 1.7), r2(dz + 0.19)], c: '#b08d57', tag: 'door' }, { s: 'torus', r: 0.07, t: 0.012, arc: TAU, seg: [4, 12], at: [-0.18, r2(BASE_Y + 1.7), r2(dz + 0.19)], c: '#b08d57', tag: 'door' });
  P.push({ s: 'box', w: 2.4, h: 0.5, d: 0.55, at: [0, r2(BASE_Y + 0.26), r2(dz + 0.3)], c: '#8c867a', tag: 'threshold', bev: 0.02 });
  // 门廊平台、三级台阶、四根柱子、两坡顶
  const pz0 = dz + 0.55, pz1 = pz0 + 2.3, px = 2;

  P.push({ s: 'box', w: px * 2, h: 0.5, d: pz1 - pz0, at: [0, r2(BASE_Y + 0.25), r2((pz0 + pz1) / 2)], c: stone2, tag: 'porch', bev: 0.02 });

  for (let i = 0; i < 3; i++) P.push({ s: 'box', w: px * 2 - 0.3 - i * 0.2, h: 0.16, d: 0.32, at: [0, r2(BASE_Y + 0.42 - (i + 1) * 0.16), r2(pz1 + 0.16 + i * 0.32)], c: i % 2 ? '#9a9488' : '#a39d90', tag: 'porchStep', bev: 0.015 });

  for (const x of [-px + 0.25, px - 0.25]) for (const z of [pz0 + 0.3, pz1 - 0.25]) { P.push({ s: 'box', w: 0.34, h: 0.14, d: 0.34, at: [x, r2(py + 0.07), r2(z)], c: '#d3cbbb', tag: 'porch', bev: 0.015 }, { s: 'cyl', rt: 0.1, rb: 0.13, h: 2.5, seg: 10, at: [x, r2(py + 1.39), r2(z)], c: white, tag: 'porch' }, { s: 'box', w: 0.3, h: 0.12, d: 0.3, at: [x, r2(py + 2.7), r2(z)], c: '#d3cbbb', tag: 'porch', bev: 0.015 }); }

  const rimY = py + 2.82, ridgeY = rimY + 0.85, half = px + 0.2, slope = Math.atan2(0.85, half), slab = Math.hypot(half, 0.85), roofZ = (pz0 + pz1) / 2 - 0.05, roofD = pz1 - pz0 + 0.5;

  P.push({ s: 'box', w: px * 2 + 0.2, h: 0.14, d: pz1 - pz0, at: [0, r2(rimY), r2((pz0 + pz1) / 2)], c: white, tag: 'porch' });

  for (const s of [-1, 1]) { P.push({ s: 'box', w: r2(slab), h: 0.1, d: r2(roofD), at: [r2((s * half) / 2), r2(rimY + 0.48), r2(roofZ)], rot: [0, 0, r2(-s * slope)], c: red, tag: 'porchRoof', bev: 0.015 });

 for (let i = 0; i < 12; i++) P.push({ s: 'box', w: r2(slab), h: 0.03, d: 0.03, at: [r2((s * half) / 2), r2(rimY + 0.545), r2(roofZ - roofD / 2 + 0.1 + i * (roofD / 12))], rot: [0, 0, r2(-s * slope)], c: '#a92f2c', tag: 'porchRoof' }); }

  P.push({ s: 'box', w: 0.1, h: 0.1, d: r2(roofD + 0.04), at: [0, r2(ridgeY + 0.04), r2(roofZ)], c: '#a92f2c', tag: 'porchRoof' });
  // 山花（三角）
  // 2026-11-08 老大看见门口一个倒三角：原来转反了尖朝下，还是个尖锥。这里是三棱柱，尖朝上，贴在两坡顶底下：底边半宽 2 米、高 0.78 米
  P.push({ s: 'cyl', rt: 1, rb: 1, h: 0.1, seg: 3, at: [0, r2(rimY + 0.33), r2(pz1 + 0.02)], rot: [-Math.PI / 2, 0, 0], sc: [2.309, 1, 0.52], c: white, tag: 'porch' });
  // 门口的地垫、柱子上的救生圈（灯塔人家）、台阶两边的花盆
  P.push({ s: 'box', w: 1.3, h: 0.015, d: 0.7, at: [0, r2(py + 0.008), r2(pz0 + 0.6)], c: '#6d5238', tag: 'doorMat', bev: 0.004 }, { s: 'torus', r: 0.3, t: 0.075, arc: TAU, seg: [8, 20], at: [r2(-px + 0.25), r2(py + 1.45), r2(pz1 - 0.08)], c: '#e8562f', tag: 'lifeRing' });

  for (let k = 0; k < 4; k++) { const q = (k / 4) * TAU + 0.78; P.push({ s: 'box', w: 0.14, h: 0.17, d: 0.16, at: [r2(-px + 0.25 + Math.cos(q) * 0.3), r2(py + 1.45 + Math.sin(q) * 0.3), r2(pz1 - 0.08)], rot: [0, 0, q], c: '#f4f1ea', tag: 'lifeRing' }); }

  for (const x of [-px + 0.72, px - 0.72]) P.push({ s: 'cyl', rt: 0.2, rb: 0.14, h: 0.3, seg: 10, at: [x, r2(py + 0.15), r2(pz0 + 0.1)], c: '#a85c3c', tag: 'porchPot' }, { s: 'sphere', r: 0.24, seg: [8, 6], at: [x, r2(py + 0.5), r2(pz0 + 0.1)], c: '#5f9154', tag: 'porchPot' }, { s: 'sphere', r: 0.05, seg: [6, 4], at: [r2(x + 0.1), r2(py + 0.68), r2(pz0 + 0.18)], c: '#d04a55', tag: 'porchPot' });

  // 门上方的灯
  P.push({ s: 'box', w: 0.2, h: 0.28, d: 0.2, at: [0, r2(py + 2.56), r2(pz0 + 1)], c: '#ffe2a6', flat: true, tag: 'porchLamp' }, { s: 'box', w: 0.26, h: 0.03, d: 0.26, at: [0, r2(py + 2.72), r2(pz0 + 1)], c: dark, tag: 'porchLamp' });

  // ── 塔身：每层一道腰线，门窗 ──
  for (const yy of [layout.floors[2] - 0.2, layout.floors[3] - 0.2]) { const r = towerRadius(yy, layout); P.push({ s: 'torus', r: r + 0.02, t: 0.09, arc: TAU, seg: [6, 56], at: [0, r2(yy), 0], rot: [Math.PI / 2, 0, 0], sc: [1, 1, 0.8], c: '#e9e2d4', tag: 'band' }); }

  for (const k of [-15, 15]) P.push(...towerWindow(doorAz + k, BASE_Y + 2.1, 0.55, 1.6, { tag: 'win:hall', muntin: 1, narrow: true })); // 紧挨门框，窗台窗楣收窄，别顶进门框

  P.push(...towerWindow(270, BASE_Y + 2.15, 2.5, 1.6, { tag: 'win:living', muntin: 4 })); // 2026-11-08 老大：全屋的窗开大；东北边那扇被红线那块盖住，封了
  P.push(...towerWindow(180, F2 + 1.55, 3.5, 1.6, { tag: 'win:reading', shutters: true, muntin: 5 }), ...towerWindow(225, F2 + 1.55, 1.7, 1.6, { tag: 'win:reading', muntin: 3 }));

  for (let i = 0; i < 9; i++) { const az = i * 40 + 20;

 if (Math.abs(((az - 90 + 540) % 360) - 180) > 18 || az > 130) P.push(...towerWindow(az, F2 + 5.1, 1.2, 1.05, { tag: 'win:reading', muntin: 2 })); }

  P.push(...towerWindow(250, layout.floors[3] + 1.5, 1.6, 1.35, { tag: 'win:watchRoom', muntin: 3 }), ...towerWindow(90, layout.floors[3] + 1.5, 1.4, 1.35, { tag: 'win:watchRoom', muntin: 3 }));

  // ── 外廊：托架、平台、三道栏杆、橘蓝白三把椅子（白的 12-16 三妹的）──
  const gr = layout.tower.r1 + 0.95;

  for (let i = 0; i < 28; i++) { const a = (i / 28) * TAU; P.push({ s: 'box', w: 0.14, h: 0.5, d: 0.7, at: [r2(Math.sin(a) * (gr - 0.55)), r2(gy - 0.5), r2(Math.cos(a) * (gr - 0.55))], rot: [0, r2(a), 0], c: '#55524e', tag: 'gallery' }); }

  P.push({ s: 'cyl', rt: gr + 0.1, rb: gr - 0.35, h: 0.28, seg: 40, at: [0, r2(gy - 0.14), 0], c: dark, tag: 'gallery' }, { s: 'cyl', rt: gr + 0.02, rb: gr + 0.02, h: 0.015, seg: 40, at: [0, r2(gy + 0.008), 0], c: '#4c4946', tag: 'gallery' });

  for (let i = 0; i < 28; i++) { const a = (i / 28) * TAU; P.push({ s: 'cyl', rt: 0.03, rb: 0.04, h: 1.1, seg: 5, at: [r2(Math.sin(a) * gr), r2(gy + 0.55), r2(Math.cos(a) * gr)], c: '#2b2a2a', tag: 'rail' }, { s: 'sphere', r: 0.05, seg: [6, 4], at: [r2(Math.sin(a) * gr), r2(gy + 1.13), r2(Math.cos(a) * gr)], c: '#2b2a2a', tag: 'rail' }); }

  for (const [yy, t] of [[1.1, 0.05], [0.72, 0.022], [0.36, 0.022]]) P.push({ s: 'torus', r: gr, t, arc: TAU, seg: [5, 56], at: [0, r2(gy + yy), 0], rot: [Math.PI / 2, 0, 0], c: '#2b2a2a', tag: 'rail' });

  P.push(...chairParts(200, gr - 0.95, gy, '#e8833a', 'chair:sister'), ...chairParts(160, gr - 0.95, gy, '#3f7fb0', 'chair:fish'), ...chairParts(240, gr - 0.95, gy, '#e6e8ee', 'chair:sanmei')); // 12-16 三妹的白椅子

  // ── 灯室：矮墙、十二根窗柱和两道横档（玻璃另画）、透镜；檐口、红顶带肋、通风球、风向标、避雷针 ──
  const lr = 2.75;

  P.push({ s: 'cyl', rt: lr + 0.05, rb: lr + 0.2, h: 0.78, seg: 24, at: [0, r2(gy + 0.39), 0], c: white, tag: 'lampBase' }, { s: 'torus', r: lr + 0.1, t: 0.05, arc: TAU, seg: [5, 40], at: [0, r2(gy + 0.8), 0], rot: [Math.PI / 2, 0, 0], c: dark, tag: 'lampBase' });

  for (let i = 0; i < 12; i++) { const a = ((i + 0.5) / 12) * TAU; P.push({ s: 'box', w: 0.9, h: 0.46, d: 0.02, at: [r2(Math.sin(a) * (lr + 0.14)), r2(gy + 0.4), r2(Math.cos(a) * (lr + 0.14))], rot: [0, r2(a), 0], c: '#dfd8ca', tag: 'lampBase' }); }

  for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; P.push({ s: 'box', w: 0.09, h: 2.95, d: 0.11, at: [r2(Math.sin(a) * (lr - 0.05)), r2(gy + 2.3), r2(Math.cos(a) * (lr - 0.05))], rot: [0, r2(a), 0], c: dark, tag: 'mullion' }); }

  for (const yy of [1.75, 2.75]) P.push({ s: 'torus', r: lr - 0.05, t: 0.025, arc: TAU, seg: [4, 40], at: [0, r2(gy + yy), 0], rot: [Math.PI / 2, 0, 0], c: dark, tag: 'mullion' });

  P.push({ s: 'cyl', rt: lr + 0.25, rb: lr + 0.05, h: 0.2, seg: 24, at: [0, r2(gy + 3.84), 0], c: dark, tag: 'lampTop' }, { s: 'torus', r: lr + 0.26, t: 0.05, arc: TAU, seg: [4, 40], at: [0, r2(gy + 3.95), 0], rot: [Math.PI / 2, 0, 0], c: '#2b2a2a', tag: 'lampTop' });
  const roofH = 2.3, roofR = lr + 0.5, roofY = gy + 3.94;

  P.push({ s: 'cyl', rt: 0.3, rb: roofR, h: roofH, seg: 24, at: [0, r2(roofY + roofH / 2), 0], c: red, tag: 'roof' });

  for (let i = 0; i < 12; i++) { const a = (i / 12) * TAU; P.push({ s: 'tube', pts: [[r2(Math.sin(a) * roofR), r2(roofY + 0.02), r2(Math.cos(a) * roofR)], [r2(Math.sin(a) * 0.32), r2(roofY + roofH + 0.02), r2(Math.cos(a) * 0.32)]], r: [0.03], seg: [2, 4], c: '#a92f2c', tag: 'roof' }); }

  const ventY = roofY + roofH;

  P.push({ s: 'cyl', rt: 0.2, rb: 0.28, h: 0.22, seg: 12, at: [0, r2(ventY + 0.11), 0], c: dark, tag: 'roof' }, { s: 'sphere', r: 0.34, seg: [14, 10], at: [0, r2(ventY + 0.5), 0], c: red, tag: 'roof' }, { s: 'torus', r: 0.34, t: 0.018, arc: TAU, seg: [4, 18], at: [0, r2(ventY + 0.5), 0], rot: [Math.PI / 2, 0, 0], c: dark, tag: 'roof' });
  const rodY = ventY + 0.82;

  P.push({ s: 'cyl', rt: 0.03, rb: 0.05, h: 2.6, seg: 5, at: [0, r2(rodY + 1.3), 0], c: '#cfcfcf', tag: 'rod' }, { s: 'box', w: 0.9, h: 0.03, d: 0.03, at: [0, r2(rodY + 1), 0], c: dark, tag: 'vane' }, { s: 'cone', r: 0.08, h: 0.24, seg: 4, at: [0.54, r2(rodY + 1), 0], rot: [0, 0, -Math.PI / 2], c: dark, tag: 'vane' }, { s: 'box', w: 0.26, h: 0.2, d: 0.02, at: [-0.5, r2(rodY + 1), 0], c: dark, tag: 'vane' });
  // 灯座和透镜（玻璃里看得见）
  P.push({ s: 'cyl', rt: 0.55, rb: 0.75, h: 1.05, seg: 12, at: [0, r2(gy + 0.53), 0], c: '#4d4a46', tag: 'lens' });
  // 透镜组本身要转，单独在 lensParts() 里，lighthouse.js 跟光柱一起转
  // 2026-11-10 老大：灯室里吊两盏、屋檐下挂两盏（亮的那截 tag 是 towerLanternGlow，lighthouse.js 按昼夜调亮）
  const lantern = (x, y, z, k = 1) => {
    const L = [{ s: 'cone', r: 0.15 * k, h: 0.1 * k, seg: 8, at: [r2(x), r2(y + 0.18 * k), r2(z)], c: '#2b2a2a', tag: 'towerLantern' }, { s: 'cyl', rt: 0.1 * k, rb: 0.1 * k, h: 0.26 * k, seg: 8, at: [r2(x), r2(y), r2(z)], c: '#ffe3a6', flat: true, tag: 'towerLanternGlow' }, { s: 'cyl', rt: 0.125 * k, rb: 0.125 * k, h: 0.03 * k, seg: 8, at: [r2(x), r2(y - 0.14 * k), r2(z)], c: '#2b2a2a', tag: 'towerLantern' }];

    for (const q of [0.4, 1.97, 3.54, 5.11]) L.push({ s: 'box', w: 0.014 * k, h: 0.27 * k, d: 0.014 * k, at: [r2(x + Math.sin(q) * 0.105 * k), r2(y), r2(z + Math.cos(q) * 0.105 * k)], c: '#2b2a2a', tag: 'towerLantern' });

    return L;
  };
  const onRing = (az, r) => { const a = (az * Math.PI) / 180; return [Math.sin(a) * r, -Math.cos(a) * r]; };

  for (const az of [150, 275]) { const [x, z] = onRing(az, 2.1); P.push({ s: 'cyl', rt: 0.012, rb: 0.012, h: 0.52, seg: 5, at: [r2(x), r2(gy + 3.54), r2(z)], c: '#2b2a2a', tag: 'towerLantern' }, ...lantern(x, gy + 3.1, z)); }

  for (const az of [165, 225]) { const [x0, z0] = onRing(az, 2.95), [x1, z1] = onRing(az, 3.3), [x2, z2] = onRing(az, 3.55); P.push({ s: 'tube', pts: [[r2(x0), r2(roofY + 0.24), r2(z0)], [r2(x1), r2(roofY + 0.34), r2(z1)], [r2(x2), r2(roofY + 0.2), r2(z2)]], r: [0.022, 0.022], seg: [10, 5], c: '#2b2a2a', tag: 'towerLantern' }, ...lantern(x2, roofY - 0.13, z2, 1.3)); }
  P.push(...lampRoomParts(r2(gy + 0.78))); // 2026-11-12 灯室的一对躺椅、小圆几（lighthouse.js 按坐直 / 放倒挑一套显示）
  // 避雷针的线：顺着红顶滑到外廊，再沿北边外墙一路下地
  // 2026-11-08 改走西北面（翼房和红线那块都在北面、东北面，原来穿过去了），绕开外廊边沿
  const wire = [[0, r2(rodY), 0], [-0.3, r2(ventY - 0.2), -0.6], [-1.5, r2(roofY + 0.9), -2.2], [-2.9, r2(gy + 1.6), -3.7], [-3.85, r2(gy + 1.22), -4.75]];

  wire.push(onTower(318, gy - 0.7, 0.45, layout).at, onTower(318, gy - 1.6, 0.14, layout).at); // 从外廊外沿收回塔身，多给两个点，别让曲线拐进塔里

  for (let y = gy - 3; y > BASE_Y - 0.4; y -= 1.6) wire.push(onTower(318, y, 0.1, layout).at);

  wire.push([-4.3, BASE_Y - 0.6, -4.8]);
  P.push({ s: 'tube', pts: wire, r: [0.04], seg: [80, 4], c: '#b9b9b9', tag: 'rodWire' });

  // ── 暖柱从值班室北墙拐出去：一截横的，再竖着往上，烟往北边带（砖砌、有腰线和压顶）──
  const cy = layout.floors[3] + 0.7, cw = onTower(0, cy, 0, layout), chimZ = cw.at[2] - 1.5;

  P.push({ s: 'box', w: 0.9, h: 0.9, d: 2.2, at: [0, r2(cy), r2(cw.at[2] - 0.75)], c: '#8b6d58', tag: 'chimney' }, { s: 'box', w: 1, h: 5, d: 1, at: [0, r2(cy + 2.05), r2(chimZ)], c: '#8b6d58', tag: 'chimney' });

  for (let i = 0; i < 16; i++) P.push({ s: 'box', w: 1.02, h: 0.015, d: 1.02, at: [0, r2(cy - 0.4 + i * 0.32), r2(chimZ)], c: '#6f5645', tag: 'chimney' });

  P.push({ s: 'box', w: 1.25, h: 0.12, d: 1.25, at: [0, r2(cy + 4.6), r2(chimZ)], c: '#c4bcac', tag: 'chimney', bev: 0.015 });

  for (const dx of [-0.2, 0.2]) P.push({ s: 'cyl', rt: 0.14, rb: 0.17, h: 0.5, seg: 8, at: [dx, r2(cy + 4.92), r2(chimZ)], c: '#a65c3f', tag: 'chimney' });

  // ── 北边两层翼房（一层储物、北走廊、洗衣；二层姐姐屋、走廊、她的屋、浴室），平顶带女儿墙 ──
  const W = WING, wy0 = BASE_Y - 0.1, wTop = F2 + 3.1, wh = wTop - wy0, wx0 = W.x0 - 0.15, wx1 = W.x1 + 0.15, wz0 = W.z0 - 0.15, wz1 = W.z1 + 0.05, wx = (wx0 + wx1) / 2, wz = (wz0 + wz1) / 2, wW = wx1 - wx0, wD = wz1 - wz0;

  P.push({ s: 'box', w: wW, h: wh, d: wD, at: [wx, r2(wy0 + wh / 2), r2(wz)], c: '#ece4d6', tag: 'wing' });
  P.push({ s: 'box', w: wW + 0.12, h: 0.75, d: wD + 0.12, at: [wx, r2(wy0 + 0.37), r2(wz)], c: stone2, tag: 'wingBase', bev: 0.02 }, { s: 'box', w: wW + 0.08, h: 0.14, d: wD + 0.08, at: [wx, r2(F2 - 0.1), r2(wz)], c: '#d3cbbb', tag: 'band', bev: 0.015 });
  P.push({ s: 'box', w: wW + 0.3, h: 0.22, d: wD + 0.3, at: [wx, r2(wTop + 0.05), r2(wz)], c: '#d3cbbb', tag: 'wingRoof', bev: 0.02 });

  for (const [dx0, dx1, dz0, dz1] of [[wx0, wx1, wz0, wz0 + 0.2], [wx0, wx1, wz1 - 0.2, wz1], [wx0, wx0 + 0.2, wz0, wz1], [wx1 - 0.2, wx1, SANMEI_ROOM.z1 + 0.05, wz1]]) { /* 12-16 东边北段接着白珑屋的屋顶连成一片，女儿墙只留南段 */ P.push({ s: 'box', w: r2(dx1 - dx0), h: 0.7, d: r2(dz1 - dz0), at: [r2((dx0 + dx1) / 2), r2(wTop + 0.5), r2((dz0 + dz1) / 2)], c: '#ece4d6', tag: 'wingRoof' }, { s: 'box', w: r2(dx1 - dx0 + 0.06), h: 0.08, d: r2(dz1 - dz0 + 0.06), at: [r2((dx0 + dx1) / 2), r2(wTop + 0.89), r2((dz0 + dz1) / 2)], c: '#6f675e', tag: 'wingRoof' }); }

  P.push({ s: 'box', w: wW - 0.3, h: 0.08, d: wD - 0.3, at: [wx, r2(wTop + 0.2), r2(wz)], c: '#6f675e', tag: 'wingRoof' });

  // 2026-12-16 白珑的屋：接在翼房二层东头，楼下架空（四根柱子、铺一块石板地，下雨能在底下站站）；屋顶跟翼房屋顶连成一片，上屋顶的楼梯靠在它东边
  const S3 = SANMEI_ROOM, sx0 = S3.x0, sx1 = S3.x1 + 0.15, sz0 = wz0, sz1 = S3.z1 + 0.05, sy0 = F2 - 0.35, sxm = (sx0 + sx1) / 2, szm = (sz0 + sz1) / 2, sW = sx1 - sx0, sD = sz1 - sz0;

  P.push({ s: 'box', w: r2(sW), h: r2(wTop - sy0), d: r2(sD), at: [r2(sxm), r2((sy0 + wTop) / 2), r2(szm)], c: '#ece4d6', tag: 'wing' });
  P.push({ s: 'box', w: r2(sW + 0.08), h: 0.14, d: r2(sD + 0.08), at: [r2(sxm), r2(F2 - 0.1), r2(szm)], c: '#d3cbbb', tag: 'band', bev: 0.015 }, { s: 'box', w: r2(sW - 0.1), h: 0.04, d: r2(sD - 0.1), at: [r2(sxm), r2(sy0 - 0.02), r2(szm)], c: '#bfb6a6', tag: 'wing' });
  P.push({ s: 'box', w: r2(sW + 0.3), h: 0.22, d: r2(sD + 0.3), at: [r2(sxm + 0.15), r2(wTop + 0.05), r2(szm)], c: '#d3cbbb', tag: 'wingRoof', bev: 0.02 }, { s: 'box', w: r2(sW - 0.3), h: 0.08, d: r2(sD - 0.3), at: [r2(sxm), r2(wTop + 0.2), r2(szm)], c: '#6f675e', tag: 'wingRoof' });

  for (const [dx0, dx1, dz0, dz1] of [[sx0 - 0.2, sx1, sz0, sz0 + 0.2], [wx1 - 0.2, sx1, sz1 - 0.2, sz1], [sx1 - 0.2, sx1, sz0, ROOF_STAIR.gapZ[0]], [sx1 - 0.2, sx1, ROOF_STAIR.gapZ[1], sz1]]) P.push({ s: 'box', w: r2(dx1 - dx0), h: 0.7, d: r2(dz1 - dz0), at: [r2((dx0 + dx1) / 2), r2(wTop + 0.5), r2((dz0 + dz1) / 2)], c: '#ece4d6', tag: 'wingRoof' }, { s: 'box', w: r2(dx1 - dx0 + 0.06), h: 0.08, d: r2(dz1 - dz0 + 0.06), at: [r2((dx0 + dx1) / 2), r2(wTop + 0.89), r2((dz0 + dz1) / 2)], c: '#6f675e', tag: 'wingRoof' });

  P.push({ s: 'box', w: r2(sW + 0.4), h: 0.15, d: r2(sD + 0.2), at: [r2(sxm + 0.1), r2(BASE_Y - 0.075), r2(szm)], c: stone2, tag: 'porchFloor' });

  for (const [px, pz] of [[sx1 - 0.15, sz0 + 0.15], [sx1 - 0.15, sz1 - 0.15], [sxm, sz0 + 0.15], [sxm, sz1 - 0.15]]) P.push({ s: 'box', w: 0.3, h: r2(sy0 - BASE_Y), d: 0.3, at: [r2(px), r2((sy0 + BASE_Y) / 2), r2(pz)], c: '#d9d1c2', tag: 'porchPost', bev: 0.02 }, { s: 'box', w: 0.38, h: 0.12, d: 0.38, at: [r2(px), r2(BASE_Y + 0.06), r2(pz)], c: stone2, tag: 'porchPost' });

  for (const [vx, vz] of [[-3, wz + 1], [2.5, wz - 1.4]]) P.push({ s: 'cyl', rt: 0.12, rb: 0.16, h: 0.55, seg: 8, at: [vx, r2(wTop + 0.5), r2(vz)], c: '#8a8176', tag: 'wingRoof' }, { s: 'cyl', rt: 0, rb: 0.2, h: 0.15, seg: 8, at: [vx, r2(wTop + 0.85), r2(vz)], c: '#6f675e', tag: 'wingRoof' });

  // 2026-11-10 老大：两个天台都上不去。屋顶铺木平台、放躺椅和花槽；从小露台沿东墙修一道楼梯上来
  { const RS = ROOF_STAIR, ry = wTop + 0.24, steel = '#55595e', tread = '#8a6a48', n = 18, dy = ry - F2, x0 = RS.x - RS.w / 2, x1 = RS.x + RS.w / 2, gy = groundY(RS.x, RS.z1);

    for (let i = 1; i <= n; i++) { const t = i / n; P.push({ s: 'box', w: RS.w, h: 0.05, d: 0.3, at: [RS.x, r2(F2 + dy * t - 0.03), r2(RS.z0 + (RS.z1 - RS.z0) * t)], c: tread, tag: 'roofStair' }); }

    for (const x of [x0, x1]) { P.push({ s: 'tube', pts: [[x, r2(F2 - 0.04), RS.z0], [x, r2(ry - 0.05), RS.z1]], r: [0.05], seg: [1, 5], c: steel, tag: 'roofStair' }, { s: 'tube', pts: [[x, r2(F2 + 0.92), RS.z0], [x, r2(ry + 0.92), RS.z1]], r: [0.028], seg: [1, 5], c: tread, tag: 'roofStair' }); for (const t of [0, 0.33, 0.66, 1]) P.push({ s: 'cyl', rt: 0.018, rb: 0.018, h: 0.95, seg: 5, at: [x, r2(F2 + dy * t + 0.45), r2(RS.z0 + (RS.z1 - RS.z0) * t)], c: steel, tag: 'roofStair' }); }

    P.push({ s: 'box', w: RS.w + 0.1, h: 0.08, d: 1.2, at: [RS.x, r2(ry - 0.04), RS.landZ], c: tread, tag: 'roofStair' }, { s: 'box', w: r2(x0 - SANMEI_ROOM.x1 + 0.15), h: 0.08, d: 1, at: [r2((x0 + SANMEI_ROOM.x1 - 0.15) / 2), r2(ry - 0.03), RS.landZ], c: tread, tag: 'roofStair' }); // 12-16 楼梯挪到白珑屋东边
    P.push({ s: 'tube', pts: [[x1 + 0.05, r2(ry + 0.92), RS.z1], [x1 + 0.05, r2(ry + 0.92), r2(RS.landZ - 0.6)], [x0, r2(ry + 0.92), r2(RS.landZ - 0.6)]], r: [0.028], seg: [6, 5], c: tread, tag: 'roofStair' });

    for (const [x, z] of [[x0, RS.z1 + 1.6], [x1, RS.z1 + 1.6], [x1 + 0.05, RS.landZ - 0.55], [x0, RS.landZ - 0.55]]) P.push({ s: 'cyl', rt: 0.05, rb: 0.06, h: r2(ry - gy), seg: 6, at: [x, r2((ry + gy) / 2), z], c: steel, tag: 'roofStair' });

    // 屋顶：木平台、两张躺椅、小桌、花槽、一圈挂灯的柱子
    for (let z = -13.7, k = 0; z < -6.4; z += 0.5, k++) P.push({ s: 'box', w: 6.2, h: 0.04, d: 0.46, at: [3.3, r2(ry + 0.02), r2(z)], c: k % 2 ? '#8f7050' : '#7f6246', tag: 'roofDeck' });

    for (let z = -13.7, k = 0; z < -8.4; z += 0.5, k++) P.push({ s: 'box', w: r2(SANMEI_ROOM.x1 - 6.5), h: 0.04, d: 0.46, at: [r2((6.4 + SANMEI_ROOM.x1 - 0.1) / 2), r2(ry + 0.02), r2(z)], c: k % 2 ? '#8f7050' : '#7f6246', tag: 'roofDeck' }); // 12-16 白珑屋顶上也铺

    for (const [cx, c] of [[2.1, '#e8833a'], [3.9, '#3f7fb0'], [5.7, '#e4e0ea']]) /* 12-16 整排西挪 0.2，白的那张不顶盆栽和柱子 */ P.push({ s: 'box', w: 0.7, h: 0.1, d: 1.7, at: [cx, r2(ry + 0.34), -12.2], c, tag: 'roofChair', bev: 0.03 }, { s: 'box', w: 0.7, h: 0.08, d: 0.75, at: [cx, r2(ry + 0.62), -13.32], rot: [0.7, 0, 0], c, tag: 'roofChair', bev: 0.03 }, { s: 'box', w: 0.62, h: 0.3, d: 1.5, at: [cx, r2(ry + 0.18), -12.3], c: '#6b4e36', tag: 'roofChair' });

    P.push({ s: 'cyl', rt: 0.34, rb: 0.34, h: 0.04, seg: 16, at: [3.0, r2(ry + 0.56), -12.1], c: '#b98a5e', tag: 'roofChair' }, { s: 'cyl', rt: 0.04, rb: 0.06, h: 0.54, seg: 8, at: [3.0, r2(ry + 0.3), -12.1], c: '#6b4e36', tag: 'roofChair' });

    for (const x of [0.8, 2.6, 4.4]) { P.push({ s: 'box', w: 1.5, h: 0.4, d: 0.45, at: [x, r2(ry + 0.22), -13.84], c: '#7a5c42', tag: 'roofPlanter', bev: 0.02 }); for (let i = 0; i < 6; i++) P.push({ s: 'sphere', r: 0.15, seg: [8, 6], at: [r2(x - 0.6 + i * 0.24), r2(ry + 0.5), r2(-13.84 + (i % 2 ? 0.08 : -0.08))], c: ['#5f8a54', '#e88a6a', '#6f9a58', '#e8c94f'][i % 4], tag: 'roofPlanter' }); }

    // 遮阳伞在沙发那边，躺椅在北边太阳地（灯塔在南，屋顶越靠南越晒不到：11 月南边一天三成多，北边七成多）
    P.push({ s: 'cyl', rt: 0.03, rb: 0.035, h: 2.45, seg: 8, at: [1.95, r2(ry + 1.25), -8.9], c: '#d8d2c4', tag: 'roofUmbrella' }, { s: 'cyl', rt: 0.05, rb: 1.75, h: 0.55, seg: 16, at: [1.95, r2(ry + 2.5), -8.9], c: '#e8833a', tag: 'roofUmbrella' }, { s: 'sphere', r: 0.06, seg: [8, 6], at: [1.95, r2(ry + 2.8), -8.9], c: '#d8d2c4', tag: 'roofUmbrella' });

    P.push({ s: 'torus', r: 1.74, t: 0.025, arc: TAU, seg: [4, 28], at: [1.95, r2(ry + 2.23), -8.9], rot: [Math.PI / 2, 0, 0], c: '#f4efe4', tag: 'roofUmbrella' });

    // 西边一张户外沙发、地毯、矮茶几、靠垫
    P.push({ s: 'box', w: 2.2, h: 0.03, d: 2.4, at: [1.75, r2(ry + 0.05), -8.9], c: '#c7b28f', tag: 'roofRug' }, { s: 'box', w: 0.8, h: 0.34, d: 2.2, at: [0.85, r2(ry + 0.21), -8.9], c: '#8a6a48', tag: 'roofSofa', bev: 0.03 }, { s: 'box', w: 0.74, h: 0.14, d: 2.1, at: [0.85, r2(ry + 0.44), -8.9], c: '#efe5d3', tag: 'roofSofa', bev: 0.05 }, { s: 'box', w: 0.16, h: 0.6, d: 2.2, at: [0.48, r2(ry + 0.62), -8.9], c: '#8a6a48', tag: 'roofSofa', bev: 0.03 });

    for (const [z, c] of [[-9.6, '#3f7fb0'], [-9.13, '#ece9e2'], [-8.67, '#d9a24e'], [-8.2, '#e8833a']]) /* 12-16 添了三妹的白靠垫 */ P.push({ s: 'box', w: 0.14, h: 0.4, d: 0.42, at: [0.68, r2(ry + 0.72), z], rot: [0, 0, -0.22], c, tag: 'roofSofa', bev: 0.06 });

    P.push({ s: 'box', w: 0.7, h: 0.05, d: 1.1, at: [1.95, r2(ry + 0.4), -8.9], c: '#b98a5e', tag: 'roofSofa', bev: 0.015 });

    for (const [dx, dz] of [[-0.28, -0.46], [0.28, -0.46], [-0.28, 0.46], [0.28, 0.46]]) P.push({ s: 'cyl', rt: 0.025, rb: 0.025, h: 0.36, seg: 6, at: [r2(1.95 + dx), r2(ry + 0.2), r2(-8.9 + dz)], c: '#6b4e36', tag: 'roofSofa' });

    // 西北角两排晾衣架（屋顶太阳最足的地方之一，晒着什么由 people.js 画）
    for (const z of [-12.75, -12]) for (const [ax, bx] of [[-5.6, -3.6], [-3.2, -1.2]]) {
      P.push({ s: 'tube', pts: [[ax, r2(ry + 1.72), z], [bx, r2(ry + 1.72), z]], r: [0.022], seg: [1, 5], c: '#c9cdd0', tag: 'roofRack' });

      for (const x of [ax, bx]) P.push({ s: 'cyl', rt: 0.025, rb: 0.03, h: 1.72, seg: 6, at: [x, r2(ry + 0.88), z], c: '#7d8488', tag: 'roofRack' }, { s: 'box', w: 0.5, h: 0.04, d: 0.05, at: [x, r2(ry + 0.06), z], c: '#7d8488', tag: 'roofRack' });
    }

    // 角上两棵小盆栽、一只收东西的长木箱、一个洒水壶
    for (const [x, z, s] of [[r2(SANMEI_ROOM.x1 - 0.55), -13.35, 1], [0.6, -13.4, 0.85]]) /* 12-16 大的那盆挪到三妹屋顶东北角 */ P.push({ s: 'cyl', rt: 0.34 * s, rb: 0.26 * s, h: 0.46 * s, seg: 12, at: [x, r2(ry + 0.27 * s), z], c: '#a65c3f', tag: 'roofPot' }, { s: 'cyl', rt: 0.04, rb: 0.06, h: 0.9 * s, seg: 6, at: [x, r2(ry + 0.9 * s), z], c: '#6b4e36', tag: 'roofPot' }, { s: 'sphere', r: 0.55 * s, seg: [10, 8], at: [x, r2(ry + 1.65 * s), z], c: '#5f8a54', tag: 'roofPot' });

    P.push({ s: 'box', w: 1.4, h: 0.5, d: 0.55, at: [5.75, r2(ry + 0.29), -6.95], c: '#7a5c42', tag: 'roofBox', bev: 0.02 }, { s: 'box', w: 1.45, h: 0.05, d: 0.6, at: [5.75, r2(ry + 0.56), -6.95], c: '#8f7050', tag: 'roofBox' }, { s: 'cyl', rt: 0.1, rb: 0.13, h: 0.24, seg: 10, at: [4.95, r2(ry + 0.16), -6.75], c: '#6f9db8', tag: 'roofBox' });

    const poles = [[0.4, -13.6], [6.2, -13.6], [6.2, -6.8], [0.4, -6.8]];

    for (const [x, z] of poles) P.push({ s: 'cyl', rt: 0.03, rb: 0.04, h: 2.3, seg: 6, at: [x, r2(ry + 1.15), z], c: steel, tag: 'roofLights' });

    for (let i = 0; i < 4; i++) { const [ax, az] = poles[i], [bx, bz] = poles[(i + 1) % 4]; P.push({ s: 'tube', pts: [[ax, r2(ry + 2.28), az], [(ax + bx) / 2, r2(ry + 2.05), (az + bz) / 2], [bx, r2(ry + 2.28), bz]], r: [0.008], seg: [8, 3], c: '#3a3836', tag: 'roofLights' }); for (let k = 1; k < 8; k++) { const t = k / 8; P.push({ s: 'sphere', r: 0.05, seg: [6, 4], at: [r2(ax + (bx - ax) * t), r2(ry + 2.28 - 0.92 * t * (1 - t)), r2(az + (bz - az) * t)], c: '#ffe2a6', flat: true, tag: 'roofLights' }); } }
  }

  const y1w = layout.floors[1] + 1.6, y2w = F2 + 1.6;

  // 2026-11-08 红线那块：翼房南墙、东墙延长线和塔外皮之间补上的两层小体量，朝塔里那一头埋在塔身里看不见
  { const ax0 = hs(1.65), ax1 = wx1, az0 = wz1 - 0.02, az1 = -2.8, ax = (ax0 + ax1) / 2, azm = (az0 + az1) / 2, aW = ax1 - ax0, aD = az1 - az0;

    P.push({ s: 'box', w: aW, h: wh, d: aD, at: [r2(ax), r2(wy0 + wh / 2), r2(azm)], c: '#ece4d6', tag: 'wing' });
    P.push({ s: 'box', w: aW + 0.12, h: 0.75, d: aD + 0.12, at: [r2(ax), r2(wy0 + 0.37), r2(azm)], c: stone2, tag: 'wingBase', bev: 0.02 }, { s: 'box', w: aW + 0.08, h: 0.14, d: aD + 0.08, at: [r2(ax), r2(F2 - 0.1), r2(azm)], c: '#d3cbbb', tag: 'band', bev: 0.015 });
    P.push({ s: 'box', w: aW + 0.3, h: 0.22, d: aD + 0.3, at: [r2(ax), r2(wTop + 0.05), r2(azm)], c: '#d3cbbb', tag: 'wingRoof', bev: 0.02 }, { s: 'box', w: aW - 0.1, h: 0.08, d: aD - 0.1, at: [r2(ax), r2(wTop + 0.2), r2(azm)], c: '#6f675e', tag: 'wingRoof' });

    for (const [dx0, dx1, dz0, dz1] of [[ax1 - 0.2, ax1, az0, az1], [ax0, ax1, az1 - 0.2, az1]]) P.push({ s: 'box', w: r2(dx1 - dx0), h: 0.7, d: r2(dz1 - dz0), at: [r2((dx0 + dx1) / 2), r2(wTop + 0.5), r2((dz0 + dz1) / 2)], c: '#ece4d6', tag: 'wingRoof' }, { s: 'box', w: r2(dx1 - dx0 + 0.06), h: 0.08, d: r2(dz1 - dz0 + 0.06), at: [r2((dx0 + dx1) / 2), r2(wTop + 0.89), r2((dz0 + dz1) / 2)], c: '#6f675e', tag: 'wingRoof' });

    P.push(...flatWindow(wx1, y1w, -3.55, 'x', 1, 1, 1.7, { tag: 'win:laundry' }), ...flatWindow(wx1, F2 + 2, -4.75, 'x', 1, 1, 1, { tag: 'win:bath' })); }

  P.push(...flatWindow(wx0, y2w, wingZ(-9.9), 'x', -1, 2.2, 1.7, { tag: 'win:sisterRoom', shutters: true, box: true }), ...flatWindow(SANMEI_ROOM.x1 + 0.15, y2w, wingZ(-9.9), 'x', 1, 2.2, 1.7, { tag: 'win:sanmeiRoom', shutters: true, box: true })); // 12-16 东窗归白珑（妹妹屋东边接了她的屋）
  P.push(...flatWindow(hs(6.85), y2w, wz0, 'z', -1, 1.5, 1.7, { tag: 'win:sanmeiRoom', shutters: true }), ...flatWindow(hs(7.3), y2w, SANMEI_ROOM.z1 + 0.05, 'z', 1, 1.4, 1.5, { tag: 'win:sanmeiRoom', shutters: true }));
  P.push(...flatWindow(wx1, F2 + 2, wingZ(-6.5), 'x', 1, 1.4, 1, { tag: 'win:bath' }));
  P.push(...flatWindow(wx0, y1w, wingZ(-9), 'x', -1, 2, 1.7, { tag: 'win:storage' }), ...flatWindow(wx1, y1w, wingZ(-9), 'x', 1, 2, 1.7, { tag: 'win:laundry' }));

  for (const [x, t, w] of [[-3.5, 'win:storage', 1.8], [3.1, 'win:laundry', 1.6]]) P.push(...flatWindow(hs(x), y1w, wz0, 'z', -1, w, 1.7, { tag: t }));
  for (const [x, t] of [[-2.75, 'win:sisterRoom'], [2.75, 'win:fishRoom']]) P.push(...flatWindow(hs(x), y2w, wz0, 'z', -1, 1.5, 1.7, { tag: t, shutters: true }));
  // 落水管
  for (const [x, z] of [[wx0 - 0.09, wz0 + 0.3], [SANMEI_ROOM.x1 + 0.24, wz0 + 0.3]]) { P.push({ s: 'cyl', rt: 0.05, rb: 0.05, h: wh - 0.82, seg: 6, at: [r2(x), r2(wy0 + 0.75 + (wh - 0.82) / 2), r2(z)], c: '#6f675e', tag: 'drainpipe' });

 for (let k = 1; k < 5; k++) P.push({ s: 'torus', r: 0.06, t: 0.012, arc: TAU, seg: [3, 8], at: [r2(x), r2(wy0 + k * 1.8), r2(z)], rot: [Math.PI / 2, 0, 0], c: '#55524e', tag: 'drainpipe' }); }

  // ── 厨房（一楼东边那一间，单层，顶上是露台：矮栏杆、晾被子的绳子；露台跟二层读书层一样平）+ 东头老大的屋 ──
  const K = KITCHEN, ky0 = BASE_Y - 0.1, kTop = F2 - 0.16, kx = (K.x0 + K.x1) / 2 + 0.08, kW = K.x1 - K.x0 + 0.16, kD = K.z1 - K.z0 + 0.3;

  P.push({ s: 'box', w: kW, h: kTop - ky0, d: kD, at: [r2(kx), r2((ky0 + kTop) / 2), 0], c: white, tag: 'kitchen' });
  P.push({ s: 'box', w: kW + 0.08, h: 0.6, d: kD + 0.08, at: [r2(kx), r2(ky0 + 0.3), 0], c: stone2, tag: 'wingBase', bev: 0.02 });
  P.push({ s: 'box', w: kW + 0.3, h: 0.16, d: kD + 0.3, at: [r2(kx), r2(kTop + 0.08), 0], c: '#8a8176', tag: 'terrace', bev: 0.02 });
  const ty = F2;

  for (const [ax, az, bx, bz] of [[K.x0, K.z0 - 0.1, ROOF_STAIR.x - 0.55, K.z0 - 0.1], [ROOF_STAIR.x + 0.55, K.z0 - 0.1, K.x1 + 0.1, K.z0 - 0.1], [K.x1 + 0.1, K.z0 - 0.1, K.x1 + 0.1, K.z1 + 0.1], [K.x1 + 0.1, K.z1 + 0.1, K.x0, K.z1 + 0.1]]) {
    const n = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.55);

    P.push({ s: 'tube', pts: [[ax, r2(ty + 0.76), az], [bx, r2(ty + 0.76), bz]], r: [0.045], seg: [1, 5], c: wood, tag: 'terraceRail' }, { s: 'tube', pts: [[ax, r2(ty + 0.12), az], [bx, r2(ty + 0.12), bz]], r: [0.03], seg: [1, 4], c: wood, tag: 'terraceRail' });

    for (let k = 0; k <= n; k++) { const t = k / n; P.push({ s: 'cyl', rt: 0.03, rb: 0.03, h: 0.76, seg: 5, at: [r2(ax + (bx - ax) * t), r2(ty + 0.38), r2(az + (bz - az) * t)], c: wood, tag: 'terraceRail' }); }
  }

  // 2026-11-10 老大：塔外面得看得见露台门
  { const tr = towerRadius(ty, layout);

    P.push({ s: 'box', w: 0.7, h: 2.3, d: 1.5, at: [r2(tr - 0.1), r2(ty + 1.15), 0], c: '#c4bcac', tag: 'terraceDoorOut', bev: 0.02 }, { s: 'box', w: 0.7, h: 2.1, d: 1.2, at: [r2(tr - 0.08), r2(ty + 1.05), 0], c: '#5b3a26', tag: 'terraceDoorOut' }, { s: 'sphere', r: 0.05, seg: [8, 6], at: [r2(tr + 0.31), r2(ty + 1), 0.42], c: '#b08d57', tag: 'terraceDoorOut' });

    for (const z of [-0.28, 0.28]) P.push({ s: 'box', w: 0.02, h: 1.7, d: 0.42, at: [r2(tr + 0.28), r2(ty + 1.05), z], c: '#6b4630', tag: 'terraceDoorOut' }); }

  P.push(...terraceFurniture(ty, K));
  const rope0 = [K.x0 + 1.4, ty + 1.8, K.z0 + 0.35], rope1 = [K.x0 + 1.4, ty + 1.8, K.z1 - 0.35];

  for (const p of [rope0, rope1]) P.push({ s: 'cyl', rt: 0.04, rb: 0.04, h: 1.8, seg: 5, at: [r2(p[0]), r2(ty + 0.9), r2(p[2])], c: wood, tag: 'rope' });

  P.push({ s: 'tube', pts: [rope0, [(rope0[0] + rope1[0]) / 2, ty + 1.62, (rope0[2] + rope1[2]) / 2], rope1], r: [0.015], seg: [8, 3], c: '#d8d2c4', tag: 'rope' });
  const y1k = layout.floors[1] + 1.7;

  P.push(...flatWindow(K.x1 + 0.16, y1k + 0.12, hs(-0.45), 'x', 1, 1.8, 1.2, { tag: 'win:kitchen', box: true })); // 东窗：灶台上头，做饭的时候冲着日出
  P.push(...flatWindow(kitchenX(9.15), y1k, K.z0 - 0.15, 'z', -1, 1.6, 1.6, { tag: 'win:kitchen', shutters: true, box: true }), ...flatWindow(kitchenX(8.2), y1k, K.z1 + 0.15, 'z', 1, 2, 1.5, { tag: 'win:kitchen', shutters: true, box: true }));
  // 灶台的烟道：露台角上一截小烟囱
  P.push({ s: 'box', w: 0.5, h: 2.2, d: 0.5, at: [r2(K.x1 - 0.4), r2(F2 + 0.9), 1.9], c: '#8b6d58', tag: 'kitchenFlue' }, { s: 'box', w: 0.66, h: 0.08, d: 0.66, at: [r2(K.x1 - 0.4), r2(F2 + 2.04), 1.9], c: '#c4bcac', tag: 'kitchenFlue' });
  // 老大的屋：厨房东头那间，四坡顶
  const O = OWNER_ROOM, ow = O.x1 - O.x0 + 0.3, od = O.z1 - O.z0 + 0.3, ox = (O.x0 + O.x1) / 2 + 0.08, oz = (O.z0 + O.z1) / 2, oTop = layout.floors[1] + 3.15;

  P.push({ s: 'box', w: ow, h: oTop - ky0, d: od, at: [r2(ox), r2((ky0 + oTop) / 2), r2(oz)], c: '#e9e1d3', tag: 'ownerRoom' });
  P.push({ s: 'box', w: ow + 0.08, h: 0.6, d: od + 0.08, at: [r2(ox), r2(ky0 + 0.3), r2(oz)], c: stone2, tag: 'wingBase', bev: 0.02 });
  P.push({ s: 'box', w: ow + 0.5, h: 0.16, d: od + 0.5, at: [r2(ox), r2(oTop + 0.08), r2(oz)], c: '#d3cbbb', tag: 'ownerRoom', bev: 0.02 });
  P.push({ s: 'cyl', rt: 0, rb: 3.55, h: 1.7, seg: 4, at: [r2(ox), r2(oTop + 1), r2(oz)], rot: [0, Math.PI / 4, 0], sc: [1, 1, Math.min(1.05, od / ow)], c: '#a8513f', tag: 'ownerRoom' });
  P.push(...flatWindow(O.x1 + 0.15, y1k, hs(3.2), 'x', 1, 2.2, 1.6, { tag: 'win:owner', shutters: true, box: true }), ...flatWindow(kitchenX(11.85), y1k, O.z0 - 0.15, 'z', -1, 1.4, 1.6, { tag: 'win:owner' }));

  P.push(...liftParts(layout).filter((p) => !p.move)); // 2026-12-19 塔外西北的直通电梯（lift.js）；轿厢和门会动，在 lift3d.js

  return P;
}

/**
 * 会转的透镜组（2026-11-09 老大：只有光在转，灯没转）：以灯心为原点，左右（±x，正是两道光柱的方向）各一面牛眼镜，装在铜框里，底下一只转盘。
 * 一圈圈对称的环转起来看不出，所以做成两面朝外的镜。
 */
export function lensParts() {
  const brass = '#b08d57', tag = 'lensSpin', P = [{ s: 'cyl', rt: 1.3, rb: 1.3, h: 0.07, seg: 28, at: [0, -1.08, 0], c: brass, tag }, { s: 'torus', r: 1.26, t: 0.035, arc: TAU, seg: [5, 40], at: [0, 1.08, 0], rot: [Math.PI / 2, 0, 0], c: brass, tag }];

  for (const side of [-1, 1]) {
    const x = side * 0.92;

    P.push({ s: 'cyl', rt: 0.82, rb: 0.82, h: 0.02, seg: 28, at: [x, 0, 0], rot: [0, 0, Math.PI / 2], c: '#cfe2dd', tag });

    for (const r of [0.2, 0.34, 0.48, 0.62, 0.76]) P.push({ s: 'torus', r, t: 0.024, arc: TAU, seg: [5, 32], at: [r2(x + side * 0.015), 0, 0], rot: [0, Math.PI / 2, 0], c: '#e8f2ee', tag });
    for (const z of [-0.86, 0.86]) P.push({ s: 'box', w: 0.05, h: 2.1, d: 0.05, at: [x, 0, z], c: brass, tag });
    for (const y of [-0.86, 0.86]) P.push({ s: 'box', w: 0.05, h: 0.05, d: 1.72, at: [x, y, 0], c: brass, tag });
  }

  for (const z of [-0.86, 0.86]) P.push({ s: 'box', w: 1.84, h: 0.04, d: 0.05, at: [0, 1.06, z], c: brass, tag });

  return P;
}

// ── 2026-11-12 老大：灯室、值班室添躺椅（守灯时坐），扳扶手边的把手能放倒半躺，脚托跟着抬起来 ──
/** 躺椅放倒时椅背往后仰多少（弧度，0 是笔直）。坐直时也微微往后靠一点。 */
export const RECLINE_TILT = Object.freeze({ up: -0.17, back: -0.98 });

/**
 * 一把能放倒的躺椅：坐在 (cx, cz)，地面高 y，脸朝方位角 face。back=true 是放倒的样子（椅背仰下去、脚托抬平）。
 * 座面高 0.44，宽 0.74；坐直时前后 0.9，放倒时前后约 1.75。
 */
const reclinerAt = (cx, cz, y, face) => { const th = Math.PI - (face * Math.PI) / 180, cs = Math.cos(th), sn = Math.sin(th);

  return [th, (lx, ly, lz) => [r2(cx + lx * cs + lz * sn), r2(y + ly), r2(cz - lx * sn + lz * cs)]]; };

export function reclinerParts(cx, cz, y, face, { color, tag, back = false }) {
  const [th, at] = reclinerAt(cx, cz, y, face);
  const frame = '#5a3f2a', dark = '#2b2a2a';
  const bx = (lx, ly, lz, w, h, d, c, tilt = 0, bev = 0) => ({ s: 'box', w, h, d, at: at(lx, ly, lz), rot: [tilt, th, 0], c, tag, ...(bev ? { bev } : {}) });
  const P = [
    bx(0, 0.05, 0, 0.62, 0.1, 0.62, frame), // 底座
    bx(0, 0.19, 0, 0.6, 0.2, 0.6, color, 0, 0.02), // 座下的箱体
    bx(0, 0.36, 0.02, 0.56, 0.16, 0.58, color, 0, 0.05) // 座垫，面高 0.44
  ];

  for (const side of [-1, 1]) P.push(bx(side * 0.325, 0.38, -0.02, 0.09, 0.42, 0.66, color, 0, 0.03), bx(side * 0.325, 0.6, 0, 0.11, 0.04, 0.7, frame, 0, 0.012)); // 扶手、扶手面

  P.push(bx(0.385, 0.42, 0.12, 0.025, 0.04, 0.03, dark), bx(0.39, 0.36, 0.13, 0.02, 0.14, 0.02, dark)); // 右边扶手外的把手
  // 椅背：转轴在座垫后沿，长 0.82，顶上一只头枕
  const tilt = back ? RECLINE_TILT.back : RECLINE_TILT.up, L = 0.82, py = 0.42, pz = -0.27;
  const up = (d) => [py + Math.cos(tilt) * d, pz + Math.sin(tilt) * d];
  const [by, bz] = up(L / 2), [hy, hz] = up(L - 0.1), ny = -Math.sin(tilt) * 0.1, nz = Math.cos(tilt) * 0.1; // (ny, nz)：椅背正面的法向，头枕往前凸一点

  P.push(bx(0, by, bz, 0.56, L, 0.17, color, tilt, 0.05), bx(0, hy + ny, hz + nz, 0.4, 0.16, 0.1, color, tilt, 0.04));
  // 脚托：坐直时收在座垫前面竖着，放倒时翻上来、往前伸平
  if (back) P.push(bx(0, 0.39, 0.57, 0.52, 0.11, 0.5, color, 0, 0.04), bx(0, 0.24, 0.42, 0.04, 0.03, 0.3, dark, -0.5), bx(-0.2, 0.24, 0.42, 0.03, 0.03, 0.3, dark, -0.5), bx(0.2, 0.24, 0.42, 0.03, 0.03, 0.3, dark, -0.5));
  else P.push(bx(0, 0.22, 0.33, 0.52, 0.26, 0.07, color, 0, 0.02));

  return P;
}

/** 叠好搭在躺椅左边扶手上的毯子（扶手不跟着放倒动，所以单独一件，一直摆着）。 */
export function reclinerBlanket(cx, cz, y, face, color, tag = 'blanket') {
  const [th, at] = reclinerAt(cx, cz, y, face);

  return [{ s: 'box', w: 0.13, h: 0.08, d: 0.5, at: at(-0.325, 0.66, 0.05), rot: [0, th, 0], c: color, tag, bev: 0.03 }, { s: 'box', w: 0.03, h: 0.34, d: 0.48, at: at(-0.385, 0.48, 0.05), rot: [0, th, 0], c: color, tag }];
}

/** 两把躺椅中间的小圆几：保温壶、一橘一蓝一白三只杯子（12-16 添白的）；spyglass 加一副望远镜（灯室那张）。 */
export function sideTableParts(x, z, y, { tag, spyglass = false }) {
  const wood = '#7a5434', top = r2(y + 0.55);
  const P = [{ s: 'cyl', rt: 0.28, rb: 0.28, h: 0.035, seg: 16, at: [r2(x), top, r2(z)], c: '#9a6f48', tag }, { s: 'cyl', rt: 0.03, rb: 0.04, h: 0.53, seg: 6, at: [r2(x), r2(y + 0.27), r2(z)], c: wood, tag }, { s: 'cyl', rt: 0.17, rb: 0.19, h: 0.025, seg: 12, at: [r2(x), r2(y + 0.012), r2(z)], c: wood, tag }];

  P.push({ s: 'cyl', rt: 0.045, rb: 0.05, h: 0.24, seg: 10, at: [r2(x - 0.1), r2(top + 0.14), r2(z - 0.05)], c: '#3f6d5c', tag }, { s: 'cyl', rt: 0.03, rb: 0.045, h: 0.04, seg: 10, at: [r2(x - 0.1), r2(top + 0.28), r2(z - 0.05)], c: '#2b2a2a', tag });

  for (const [dx, dz, c] of [[0.09, -0.1, '#e8833a'], [0.12, 0.06, '#3f7fb0'], [-0.07, -0.19, '#ece9e2']]) /* 12-16 白的三妹的，挨着保温壶（望远镜在 +z 那边，不挤） */ P.push({ s: 'cyl', rt: 0.042, rb: 0.036, h: 0.085, seg: 10, at: [r2(x + dx), r2(top + 0.06), r2(z + dz)], c, tag });

  if (spyglass) for (const dx of [-0.035, 0.035]) P.push({ s: 'cyl', rt: 0.028, rb: 0.033, h: 0.13, seg: 8, at: [r2(x - 0.05 + dx), r2(top + 0.05), r2(z + 0.14)], rot: [Math.PI / 2, 0, 0], c: '#2b2a2a', tag });

  return P;
}

/**
 * 灯室里的一对躺椅和小圆几（2026-11-12）。透镜转起来半径 1.3 米，躺椅只能顺着玻璃摆：
 * 西边两把一前一后都朝着南边的海，橘的姐姐在前（方位角 222）、蓝的妹妹在后（302），中间（262）一张小圆几。
 * floorY：灯室地面（矮墙上沿，比外廊高 0.78）。
 */
export function lampRoomParts(floorY) {
  const a = (LAMP_RECLINE.table * Math.PI) / 180, P = sideTableParts(Math.sin(a) * LAMP_RECLINE.tableR, -Math.cos(a) * LAMP_RECLINE.tableR, floorY, { tag: 'lampTable', spyglass: true });

  for (const who of ['sister', 'fish']) {
    const [x, z, face] = lampSeatOf(who), color = who === 'sister' ? '#e39a5f' : '#5b8fbf';

    for (const back of [false, true]) P.push(...reclinerParts(x, z, floorY, face, { color, back, tag: `recliner:lamp:${who}:${back ? 'back' : 'up'}` }));
  }

  // 12-16 三妹的白懒人沙发（放不下第三把躺椅）：压扁的一团，上面一个窝
  { const B = LAMP_BEANBAG; P.push({ s: 'sphere', r: B.size, seg: [14, 10], sc: [1, 0.62, 1], at: [B.x, r2(floorY + B.size * 0.6), B.z], c: '#ece9e2', tag: 'lampBeanbag' }, { s: 'sphere', r: B.size * 0.62, seg: [12, 8], sc: [1, 0.45, 1], at: [B.x, r2(floorY + B.size * 1.02), B.z], c: '#f6f3ec', tag: 'lampBeanbag' }); }

  P.push(...lampBedParts(floorY), ...lampAirconParts(floorY), ...lampDockParts(floorY));

  return P;
}

/** 在 (cx, cz) 处、绕竖轴转 th 的局部坐标：lx 顺着长边，lz 往屋里（朝透镜那边）。 */
const localAt = (cx, cz, th) => (lx, y, lz) => [r2(cx + lx * Math.cos(th) + lz * Math.sin(th)), r2(y), r2(cz - lx * Math.sin(th) + lz * Math.cos(th))];

/**
 * 2026-11-19 老大：灯室的迷你躺床（姐姐守灯困了原来直接躺地上）。北边贴着玻璃顺着摆（logic.js 的 LAMP_BED），
 * 矮床架、薄床垫，西头一块矮床头板和枕头，东头叠着一条薄被。
 */
export function lampBedParts(floorY) {
  const B = LAMP_BED, th = ((90 - B.face) * Math.PI) / 180, at = localAt(B.x, B.z, th), tag = 'lampBed', wood = '#b98a5e', leg = '#7a5434';
  const bx = (lx, y, lz, w, h, d, c, bev = 0) => ({ s: 'box', w, h, d, at: at(lx, floorY + y, lz), rot: [0, r2(th), 0], c, tag, ...(bev ? { bev } : {}) });
  const P = [];

  const lx0 = B.len / 2 - 0.06, lz0 = B.wid / 2 - 0.04;

  for (const [lx, lz] of [[-lx0, -lz0], [lx0, -lz0], [-lx0, lz0], [lx0, lz0]]) P.push({ s: 'cyl', rt: 0.025, rb: 0.025, h: 0.24, seg: 6, at: at(lx, floorY + 0.12, lz), c: leg, tag });

  P.push(
    bx(0, 0.28, 0, B.len, 0.08, B.wid, wood, 0.01), // 床架
    bx(0.02, 0.39, 0, B.len - 0.06, 0.14, B.wid - 0.04, '#ece6da', 0.03), // 床垫，面在 B.top
    bx(-B.len / 2 + 0.02, 0.48, 0, 0.05, 0.32, B.wid, wood, 0.012), // 西头矮床头板
    bx(-B.len / 2 + 0.24, 0.505, 0, 0.32, 0.09, B.wid - 0.12, '#f7f4ee', 0.03), // 枕头
    bx(B.len / 2 - 0.22, 0.495, 0, 0.3, 0.07, B.wid - 0.06, '#9fb7cc', 0.02), // 脚头叠着的薄被
  );

  return P;
}

/** 灯室扫地机器人的充电座（2026-11-28 老大：每层一台，灯室也有）：东南边贴着玻璃（空调和去外廊的路中间），朝屋里。life3d.js 的机器人回这儿。 */
export const LAMP_DOCK = Object.freeze({ az: 125, r: 2.42 });
export function lampDockParts(floorY) {
  const a = (LAMP_DOCK.az * Math.PI) / 180, th = -a, at = localAt(Math.sin(a) * LAMP_DOCK.r, -Math.cos(a) * LAMP_DOCK.r, th), tag = 'robotDock:4';
  const bx = (lz, y, w, h, d, c, extra = {}) => ({ s: 'box', w, h, d, at: at(0, y, lz), rot: [0, r2(th), 0], c, tag, ...extra }); // lz 往屋里为正（朝塔中心）

  return [bx(0.04, floorY + 0.075, 0.3, 0.15, 0.08, '#f2f0ea', { bev: 0.02 }), bx(0.15, floorY + 0.006, 0.3, 0.012, 0.22, '#d9d6cf'), bx(0.085, floorY + 0.03, 0.06, 0.02, 0.01, '#b0b6bc'), bx(0.085, floorY + 0.11, 0.05, 0.012, 0.004, '#4cd964', { flat: true })];
}

/** 迷你空调摆哪：灯室东边贴着玻璃（梯子口和去外廊的路中间），室外机在外廊同一个方位。 */
export const LAMP_AIRCON = Object.freeze({ az: 72, r: 2.42, outR: 3.3 });

/**
 * 2026-11-19 老大：灯室的迷你空调，夏冷冬热。小立柜式，正面朝屋里：上面出风口带三片导风板，中间小屏和指示灯（tag airconLed，
 * lighthouse.js 按开没开、制冷制热换颜色），下面进风格栅。室外机挂在外廊上，一根包白的管子从灯室矮墙穿进去。
 */
export function lampAirconParts(floorY) {
  const A = LAMP_AIRCON, a = (A.az * Math.PI) / 180, th = -a, gy = floorY - 0.78, dark = '#3a3d40', white = '#f2f0ea';
  const inAt = localAt(Math.sin(a) * A.r, -Math.cos(a) * A.r, th), outAt = localAt(Math.sin(a) * A.outR, -Math.cos(a) * A.outR, th);
  const box = (at, tag) => (lx, y, lz, w, h, d, c, bev = 0) => ({ s: 'box', w, h, d, at: at(lx, y, lz), rot: [0, r2(th), 0], c, tag, ...(bev ? { bev } : {}) });
  const ib = box(inAt, 'aircon'), ob = box(outAt, 'airconOut');
  const P = [
    ib(0, floorY + 0.02, 0, 0.4, 0.04, 0.24, '#cfcac0'), // 底座
    ib(0, floorY + 0.5, 0, 0.42, 0.92, 0.26, white, 0.03), // 机身
    ib(0, floorY + 0.83, 0.125, 0.34, 0.16, 0.02, dark), // 出风口
    ib(0, floorY + 0.6, 0.132, 0.14, 0.06, 0.01, '#1e2226'), // 小屏
    ib(0, floorY + 0.3, 0.128, 0.34, 0.3, 0.012, '#dedad2'), // 进风格栅
    { ...ib(0.1, floorY + 0.6, 0.14, 0.03, 0.03, 0.012, '#ffffff'), flat: true, tag: 'airconLed' }, // 指示灯（白的，lighthouse.js 用材质色染：关着灰、制冷蓝、制热橙、送风除湿绿）
  ];

  for (const y of [0.77, 0.83, 0.89]) P.push(ib(0, floorY + y, 0.138, 0.33, 0.012, 0.035, '#d9d6cf')); // 导风板
  for (const y of [0.2, 0.27, 0.34, 0.41]) P.push(ib(0, floorY + y, 0.136, 0.32, 0.012, 0.01, '#bdb8ae')); // 格栅条

  // 室外机：外廊地上两条托架，机身，朝外一面是风扇罩
  P.push(ob(-0.25, gy + 0.06, 0, 0.05, 0.12, 0.3, '#555555'), ob(0.25, gy + 0.06, 0, 0.05, 0.12, 0.3, '#555555'), ob(0, gy + 0.35, 0, 0.66, 0.46, 0.26, '#e9e6df', 0.02), ob(-0.08, gy + 0.35, -0.132, 0.36, 0.36, 0.012, dark));

  for (const [r, t] of [[0.16, 0.012], [0.1, 0.01]]) P.push({ s: 'torus', r, t, arc: TAU, seg: [4, 20], at: outAt(-0.08, gy + 0.35, -0.142), rot: [0, r2(th), 0], c: '#9a9a9a', tag: 'airconOut' });

  const b = ((A.az + 4) * Math.PI) / 180; // 管子从室外机侧面拐进灯室矮墙
  P.push({ s: 'tube', pts: [outAt(0.34, gy + 0.3, 0.05), outAt(0.4, gy + 0.5, 0.12), [r2(Math.sin(b) * 2.96), r2(gy + 0.55), r2(-Math.cos(b) * 2.96)]], r: [0.022], seg: [8, 5], c: '#e8e4dc', tag: 'airconOut' });

  return P;
}

/** 露台上的小圆桌和三把椅子（12-16 添了三妹的白椅子）（从外面看、剖开二层看都是这一套）。 */
export function terraceFurniture(y, K) {
  const x = K.x0 + 3.4, z = 1.3, wood = '#7a5434';
  const P = [{ s: 'cyl', rt: 0.45, rb: 0.45, h: 0.04, seg: 16, at: [x, r2(y + 0.72), z], c: '#b98a5e', tag: 'terraceSet' }, { s: 'cyl', rt: 0.04, rb: 0.05, h: 0.72, seg: 6, at: [x, r2(y + 0.36), z], c: wood, tag: 'terraceSet' }, { s: 'cyl', rt: 0.26, rb: 0.28, h: 0.03, seg: 12, at: [x, r2(y + 0.02), z], c: wood, tag: 'terraceSet' }, { s: 'sphere', r: 0.08, seg: [8, 5], at: [r2(x + 0.12), r2(y + 0.82), r2(z - 0.08)], c: '#f4efe4', tag: 'terraceSet' }];

  for (const [dx, c, yaw] of [[-0.75, '#e8833a', Math.PI / 2], [0.75, '#3f7fb0', -Math.PI / 2]]) {
    const cx = r2(x + dx);

    P.push({ s: 'box', w: 0.44, h: 0.05, d: 0.44, at: [cx, r2(y + 0.45), z], rot: [0, yaw, 0], c, tag: 'terraceSet', bev: 0.012 }, { s: 'box', w: 0.44, h: 0.46, d: 0.04, at: [r2(cx + Math.sign(dx) * 0.2), r2(y + 0.7), z], rot: [0, yaw, 0], c, tag: 'terraceSet', bev: 0.012 });

    for (const [lx, lz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) P.push({ s: 'cyl', rt: 0.02, rb: 0.02, h: 0.45, seg: 5, at: [r2(cx + lx), r2(y + 0.22), r2(z + lz)], c: wood, tag: 'terraceSet' });
  }

  // 12-16 三妹的白椅子：圆桌北边，背朝北、脸朝南边的海
  { const cz = r2(z - 0.75), c = '#e6e8ee';

    P.push({ s: 'box', w: 0.44, h: 0.05, d: 0.44, at: [x, r2(y + 0.45), cz], c, tag: 'terraceSet', bev: 0.012 }, { s: 'box', w: 0.44, h: 0.46, d: 0.04, at: [x, r2(y + 0.7), r2(cz - 0.2)], c, tag: 'terraceSet', bev: 0.012 });

    for (const [lx, lz] of [[-0.18, -0.18], [0.18, -0.18], [-0.18, 0.18], [0.18, 0.18]]) P.push({ s: 'cyl', rt: 0.02, rb: 0.02, h: 0.45, seg: 5, at: [r2(x + lx), r2(y + 0.22), r2(cz + lz)], c: wood, tag: 'terraceSet' }); }

  return P;
}

/** 一把椅子：摆在方位角 az、离中心 d 米处，地面高 gy（外廊的两把；北风大时搬进值班室也是它们）。 */
export function chairParts(az, d, gy, color, tag) {
  const P = [];
  const a = (az * Math.PI) / 180, x = r2(Math.sin(a) * d), z = r2(-Math.cos(a) * d), yaw = r2(Math.atan2(Math.sin(a), -Math.cos(a)));
  P.push({ s: 'box', w: 0.6, h: 0.08, d: 0.55, at: [x, gy + 0.45, z], rot: [0, yaw, 0], c: color, tag });
  P.push({ s: 'box', w: 0.6, h: 0.6, d: 0.07, at: [r2(x - Math.sin(a) * 0.27), gy + 0.75, r2(z + Math.cos(a) * 0.27)], rot: [-0.15, yaw, 0], c: color, tag });

  for (const [dx, dz] of [[-0.25, -0.22], [0.25, -0.22], [-0.25, 0.22], [0.25, 0.22]]) {
    const rx = dx * Math.cos(yaw) + dz * Math.sin(yaw), rz = -dx * Math.sin(yaw) + dz * Math.cos(yaw);
    P.push({ s: 'cyl', rt: 0.03, rb: 0.03, h: 0.45, seg: 4, at: [r2(x + rx), gy + 0.22, r2(z + rz)], c: color, tag });
  }

  return P;
}

/** 暗礁：[x, z, 大小]，围着新岸线（terrain.js），干潮露出来。 */
export const REEFS = Object.freeze(reefSpots());

/** 小岛上的东西：院子、公园、暗礁。地面本身是一整块高度场（terrain.js，land.js 里建）。 */
export function islandParts() {
  const P = [...yardParts(), ...parkParts()];

  // 暗礁：-1.6～0.4 米，满潮淹掉、干潮露出来（牡蛎壳的颜色浅一点）
  for (const [i, [x, z, r]] of REEFS.entries()) P.push({ s: 'rock', r: 1, sc: [r * 1.3, r * 0.7, r], at: [x, -1.4 + (i % 3) * 0.45, z], seed: 10 + i, rough: 0.3, detail: 1, c: i % 2 ? '#5d5a55' : '#7d776d', tag: 'reef' });

  return P;
}

/** 院子里的摆设，都要落在台地上（scripts/test-home3d.mjs 查路不穿墙、东西不悬空）。 */
export const YARD_WALLS = Object.freeze([[-5.4, hs(-2.2)], [hs(2.2), hs(13)]]); // 南边矮墙，中间留院门
export const WALL_Z = hs(11.6);
export const YARD_LAMPS = Object.freeze([[-4.4, 13], [3.4, 17.6], [hs(13), hs(9.3)]]);
export const NET_RACK = Object.freeze({ x0: 11, x1: 14, z: 17 });
export const BOAT = Object.freeze({ x: 7.5, z: 17 });

/** 房子四周的院子：石砌矮墙和院门（对着往南的正路）、信箱、路灯、小菜地、晾网架、倒扣的小船、长凳。地面、路在 terrain.js 和 park.js。 */
function yardParts() {
  const P = [], top = 2.08, stone = '#8f897d', cap = '#a39d90', post = '#5c4632';

  // 南边一道石砌矮墙，留路口
  for (const [x0, x1] of YARD_WALLS) { const n = Math.round((x1 - x0) / 0.62); P.push({ s: 'box', w: r2(x1 - x0), h: 0.55, d: 0.42, at: [r2((x0 + x1) / 2), r2(top + 0.28), WALL_Z], c: stone, tag: 'yardWall', bev: 0.02 }, { s: 'box', w: r2(x1 - x0 + 0.1), h: 0.1, d: 0.5, at: [r2((x0 + x1) / 2), r2(top + 0.6), WALL_Z], c: cap, tag: 'yardWall', bev: 0.015 });

 for (let i = 0; i < n; i++) P.push({ s: 'box', w: 0.02, h: i % 2 ? 0.27 : 0.25, d: 0.44, at: [r2(x0 + 0.3 + i * 0.62), r2(top + (i % 2 ? 0.14 : 0.41)), WALL_Z], c: '#726c61', tag: 'yardWall' }); }

  for (const x of [hs(-2.2), hs(2.2)]) P.push({ s: 'box', w: 0.6, h: 1, d: 0.6, at: [x, r2(top + 0.5), WALL_Z], c: stone, tag: 'yardWall', bev: 0.02 }, { s: 'box', w: 0.72, h: 0.1, d: 0.72, at: [x, r2(top + 1.05), WALL_Z], c: cap, tag: 'yardWall', bev: 0.015 }, { s: 'sphere', r: 0.17, seg: [8, 6], at: [x, r2(top + 1.26), WALL_Z], c: cap, tag: 'yardWall' });

  // 院门边的信箱
  P.push({ s: 'cyl', rt: 0.04, rb: 0.05, h: 1.1, seg: 6, at: [hs(3.1), r2(top + 0.55), hs(12.1)], c: post, tag: 'mailbox' }, { s: 'box', w: 0.46, h: 0.26, d: 0.28, at: [hs(3.1), r2(top + 1.23), hs(12.1)], c: '#3f7fb0', tag: 'mailbox', bev: 0.03 }, { s: 'box', w: 0.04, h: 0.16, d: 0.1, at: [r2(hs(3.1) + 0.26), r2(top + 1.3), hs(12.1)], c: '#d04a55', tag: 'mailbox' });

  // 路灯
  for (const [x, z] of YARD_LAMPS) P.push({ s: 'box', w: 0.26, h: 0.14, d: 0.26, at: [x, r2(top + 0.07), z], c: '#3a3836', tag: 'lampPost' }, { s: 'cyl', rt: 0.04, rb: 0.06, h: 2.5, seg: 6, at: [x, r2(top + 1.39), z], c: '#3a3836', tag: 'lampPost' }, { s: 'box', w: 0.26, h: 0.34, d: 0.26, at: [x, r2(top + 2.82), z], c: '#ffe2a6', flat: true, tag: 'lampPost' }, { s: 'cyl', rt: 0.03, rb: 0.24, h: 0.14, seg: 4, at: [x, r2(top + 3.05), z], rot: [0, Math.PI / 4, 0], c: '#3a3836', tag: 'lampPost' });

  // 小菜地（厨房南边）：几垄、竹架
  P.push({ s: 'box', w: 7.2, h: 0.2, d: 3.9, at: [8, r2(top + 0.1), 7.45], c: '#6d5238', tag: 'garden', bev: 0.03 });

  for (let i = 0; i < 5; i++) { P.push({ s: 'box', w: 6.8, h: 0.08, d: 0.42, at: [8, r2(top + 0.24), r2(6 + i * 0.7)], c: '#5a432e', tag: 'garden', bev: 0.025 });

 for (let n = 0; n < 15; n++) P.push({ s: 'sphere', r: 0.12 + ((n + i) % 3) * 0.03, seg: [6, 4], at: [r2(5 + n * 0.43), r2(top + 0.38), r2(6 + i * 0.7)], sc: [1, 0.8, 1], c: ['#5f9154', '#4f7f4a', '#79a35f'][(n + i) % 3], tag: 'garden' }); }

  for (const x of [4.8, 8, 11.2]) P.push({ s: 'cyl', rt: 0.02, rb: 0.03, h: 1.3, seg: 4, at: [x, r2(top + 0.75), 9.3], c: '#b7a05f', tag: 'garden' });

  P.push({ s: 'cyl', rt: 0.018, rb: 0.018, h: 6.8, seg: 4, at: [8, r2(top + 1.32), 9.3], rot: [0, 0, Math.PI / 2], c: '#b7a05f', tag: 'garden' });
  // 晾网架、倒扣的小船（台地西边，路的北面）、长凳
  const rackX = (NET_RACK.x0 + NET_RACK.x1) / 2;

  for (const x of [NET_RACK.x0, NET_RACK.x1]) P.push({ s: 'cyl', rt: 0.05, rb: 0.07, h: 2, seg: 5, at: [x, r2(top + 1), NET_RACK.z], c: post, tag: 'netRack' });

  P.push({ s: 'cyl', rt: 0.03, rb: 0.03, h: 3.2, seg: 5, at: [rackX, r2(top + 1.95), NET_RACK.z], rot: [0, 0, Math.PI / 2], c: post, tag: 'netRack' }, { s: 'box', w: 2.8, h: 1.5, d: 0.03, at: [rackX, r2(top + 1.15), NET_RACK.z], c: '#a8b7a0', tag: 'netRack' });

  for (let i = 0; i < 12; i++) P.push({ s: 'box', w: 0.012, h: 1.5, d: 0.04, at: [r2(rackX - 1.3 + i * 0.24), r2(top + 1.15), NET_RACK.z], c: '#7e8e77', tag: 'netRack' });

  P.push({ s: 'cyl', rt: 0.62, rb: 0.5, h: 3.4, seg: 8, phi: 0, at: [BOAT.x, r2(top + 0.36), BOAT.z], rot: [0, 0.5, Math.PI / 2], sc: [0.55, 1, 1], c: '#3f6f8f', tag: 'boat' });

  for (const [x, z] of [[BOAT.x - 1.2, BOAT.z - 0.7], [BOAT.x + 1, BOAT.z + 0.5]]) P.push({ s: 'box', w: 0.2, h: 0.3, d: 1.1, at: [x, r2(top + 0.15), z], rot: [0, 0.5, 0], c: post, tag: 'boat' });

  P.push({ s: 'box', w: 1.9, h: 0.08, d: 0.48, at: [12.5, r2(top + 0.5), 10.4], c: '#8a6a48', tag: 'yardBench', bev: 0.02 }, { s: 'box', w: 1.9, h: 0.42, d: 0.05, at: [12.5, r2(top + 0.76), 10.14], rot: [-0.12, 0, 0], c: '#8a6a48', tag: 'yardBench', bev: 0.015 });

  for (const x of [11.7, 13.3]) P.push({ s: 'box', w: 0.08, h: 0.5, d: 0.44, at: [x, r2(top + 0.25), 10.4], c: '#3a3836', tag: 'yardBench' });

  // 这两样照原来的数摆的，整件挪到放大后的位置
  const slide = { garden: [hs(7) - 7, hs(7.2) - 7.2], yardBench: [hs(12.5) - 12.5, hs(10.4) - 10.4] };

  return P.map((p) => (slide[p.tag] ? { ...p, at: [r2(p.at[0] + slide[p.tag][0]), p.at[1], r2(p.at[2] + slide[p.tag][1])] } : p));
}

/**
 * 对面（东北边）过桥那头是候潮岛（2026-11-21 老大：家里的候潮岛换成现在这座，原来的花鸟岛撤了）：岛本身在 houchao.js 画。
 * 名字沿用 HUANIAO（海上的事、渔船回港、守灯转过去看都认它）：at 是镇子当中，village 是码头那一带。
 */
export const HUANIAO = Object.freeze({ at: Object.freeze(HOUCHAO.center), village: Object.freeze(HOUCHAO.village) });
/** 更远处嵊泗的几座岛（南边、西南边海天线上）。 */
export function farIslandParts() {
  const P = [];
  const far = [[-1500, 2600, 420, 120, 200], [900, 2900, 520, 150, 240], [-2900, 1400, 360, 90, 200], [2400, 2000, 300, 80, 180]];

  for (const [i, [x, z, rx, ry, rz]] of far.entries()) P.push({ s: 'rock', r: 1, sc: [rx, ry, rz], at: [x, -ry * 0.3, z], seed: 40 + i, rough: 0.15, detail: 2, c: '#6b7682', tag: 'farIsland' });

  return P;
}

/** 候潮岛上夜里亮灯的地方（公共房子的门脸、集市摊子）：[{ at, yaw, w, h, d, roof }]，民宿的那串灯就亮在这些地方。 */
export function villageHouses(n = 26) {
  return HOUCHAO.lights.slice(0, n).map(([x, y, z], i) => ({ at: [x, y, z], yaw: 0, w: 6, h: 4, d: 6, roof: ['#b5523e', '#3f6f8f', '#8c8c8c', '#a86a3c'][i % 4] }));
}
/** 小码头（西边小港）+ 桥：从岛北边的桥头一直搭到对面候潮岛的岸上（park.js），路牌立在桥头「往候潮城」。 */
const bridgeLine = bridgePoints();
export const ROAD = Object.freeze({
  pier: Object.freeze([[PIER.x0, PIER.y, PIER.z], [PIER.x1, PIER.y, PIER.z]]),
  boardwalk: Object.freeze(bridgeLine.map((p) => Object.freeze(p))),
  sign: Object.freeze([BRIDGE_HEAD.x - 2.4, groundY(BRIDGE_HEAD.x - 2.4, BRIDGE_HEAD.z + 1.5), BRIDGE_HEAD.z + 1.5]),
  end: Object.freeze(bridgeLine.at(-1))
});
export function roadParts() {
  const P = [];
  const concrete = '#a8a49b', post = '#5c4632';
  const [[ax, ay, az], [bx, , bz]] = ROAD.pier;
  P.push({ s: 'box', w: Math.abs(bx - ax), h: 0.5, d: 3.2, at: [(ax + bx) / 2, ay - 0.25, az], c: concrete, tag: 'pier' });

  for (let x = ax - 1; x > bx; x -= 4) for (const dz of [-1.3, 1.3]) P.push({ s: 'cyl', rt: 0.3, rb: 0.34, h: 4, seg: 6, at: [x, ay - 2.4, az + dz], c: '#8b877e', tag: 'pier' });
  for (const x of [ax - 4, bx + 1.5]) P.push({ s: 'cyl', rt: 0.18, rb: 0.24, h: 0.55, seg: 8, at: [x, ay + 0.27, az + 1.35], c: '#3a3836', tag: 'bollard' });
  // 2026-11-10 老大：码头改造：尽头一片丁字形钓鱼台，木地板、栏杆、遮阳棚、长椅、插竿、饵料桶、杀鱼台、救生圈
  { const D = FISH_DECK, wood = '#8a6a48', wood2 = '#75593d', rail = '#5c4632', top = ay + 0.04, xW = D.x - D.w / 2, xE = D.x + D.w / 2, zS = az + D.d / 2, zN = az - D.d / 2;

    P.push({ s: 'box', w: D.w, h: 0.5, d: D.d, at: [D.x, ay - 0.25, az], c: concrete, tag: 'pier' });
    for (let z = zN + 0.3, k = 0; z < zS; z += 0.6, k++) P.push({ s: 'box', w: D.w - 0.16, h: 0.05, d: 0.54, at: [D.x, top - 0.01, z], c: k % 2 ? wood : wood2, tag: 'fishDeck' });
    for (const x of [xW + 0.5, D.x, xE - 0.5]) for (const z of [zN + 0.5, az, zS - 0.5]) P.push({ s: 'cyl', rt: 0.3, rb: 0.34, h: 4, seg: 6, at: [x, ay - 2.4, z], c: '#8b877e', tag: 'pier' });
    const post = (x, z) => P.push({ s: 'box', w: 0.09, h: 1.05, d: 0.09, at: [x, top + 0.52, z], c: rail, tag: 'fishRail' });
    for (let z = zN + 0.06; z <= zS; z += 1.2) post(xW + 0.06, z);
    for (let x = xW + 1.2; x < xE; x += 1.2) { post(x, zN + 0.06); post(x, zS - 0.06); }
    for (const y of [0.62, 1.03]) P.push({ s: 'box', w: 0.06, h: 0.06, d: D.d - 0.1, at: [xW + 0.06, top + y, az], c: wood, tag: 'fishRail' }, { s: 'box', w: D.w - 0.1, h: 0.06, d: 0.06, at: [D.x, top + y, zN + 0.06], c: wood, tag: 'fishRail' }, { s: 'box', w: D.w - 0.1, h: 0.06, d: 0.06, at: [D.x, top + y, zS - 0.06], c: wood, tag: 'fishRail' });
    // 插在栏杆上的四根竿
    for (const [i, z] of [zN + 1.6, zN + 3.8, az + 1.2, az + 3.4].entries()) { const tilt = 0.72, L = 3; P.push({ s: 'box', w: 0.05, h: 0.5, d: 0.05, at: [xW + 0.16, top + 0.82, z], c: '#3a3836', tag: 'fishRod' }, { s: 'box', w: 0.035, h: L, d: 0.035, at: [xW + 0.16 - Math.sin(tilt) * L / 2, top + 0.8 + Math.cos(tilt) * L / 2, z], rot: [0, 0, tilt], c: i % 2 ? '#c8a35a' : '#7d9aa8', tag: 'fishRod' }); }
    // 遮阳棚和棚下长椅（东北角，人坐着朝西看海）
    const sx = xE - 1.5, sz = zN + 1.7;
    for (const [dx, dz] of [[-1.25, -1.2], [1.25, -1.2], [-1.25, 1.2], [1.25, 1.2]]) P.push({ s: 'box', w: 0.12, h: 2.5, d: 0.12, at: [sx + dx, top + 1.25, sz + dz], c: rail, tag: 'fishShelter' });
    P.push({ s: 'box', w: 3.2, h: 0.1, d: 3, at: [sx, top + 2.58, sz], rot: [0, 0, -0.12], c: '#b5553f', tag: 'fishShelter' });
    P.push({ s: 'box', w: 0.5, h: 0.07, d: 2.1, at: [sx - 0.7, top + 0.45, sz], c: wood, tag: 'fishBench' }, { s: 'box', w: 0.07, h: 0.45, d: 2.1, at: [sx - 0.45, top + 0.72, sz], c: wood, tag: 'fishBench' });
    for (const dz of [-0.9, 0.9]) P.push({ s: 'box', w: 0.42, h: 0.45, d: 0.07, at: [sx - 0.7, top + 0.22, sz + dz], c: rail, tag: 'fishBench' });
    // 饵料桶、渔具箱、杀鱼台、救生圈
    P.push({ s: 'cyl', rt: 0.2, rb: 0.16, h: 0.34, seg: 10, at: [xW + 1.1, top + 0.17, az - 0.6], c: '#3f7fb0', tag: 'fishGear' }, { s: 'cyl', rt: 0.22, rb: 0.18, h: 0.38, seg: 10, at: [xW + 1.15, top + 0.19, az + 2.4], c: '#e8833a', tag: 'fishGear' });
    P.push({ s: 'box', w: 0.7, h: 0.32, d: 0.42, at: [xW + 1.3, top + 0.16, az + 0.8], c: '#6b8a5a', tag: 'fishGear', bev: 0.02 }, { s: 'box', w: 0.72, h: 0.05, d: 0.44, at: [xW + 1.3, top + 0.34, az + 0.8], c: '#55704a', tag: 'fishGear' });
    P.push({ s: 'box', w: 0.9, h: 0.06, d: 1.5, at: [xE - 0.8, top + 0.9, zS - 1.5], c: '#c9cdd0', tag: 'fishTableTop' }, { s: 'box', w: 0.8, h: 0.9, d: 0.1, at: [xE - 0.8, top + 0.45, zS - 2.1], c: rail, tag: 'fishTableTop' }, { s: 'box', w: 0.8, h: 0.9, d: 0.1, at: [xE - 0.8, top + 0.45, zS - 0.9], c: rail, tag: 'fishTableTop' });
    P.push({ s: 'torus', r: 0.3, t: 0.07, arc: Math.PI * 2, seg: [8, 18], at: [xW + 2.4 + 2.4, top + 0.92, zS - 0.14], c: '#e8603a', tag: 'lifeRing' });
  }

  P.push(...bridgeParts());

  // 路牌：一根桩子 + 一块指着路的木牌（字另画）
  const [sx, sy, sz] = ROAD.sign;
  P.push({ s: 'cyl', rt: 0.08, rb: 0.1, h: 2.4, seg: 6, at: [sx, sy + 1.2, sz], c: post, tag: 'sign' });

  return P;
}

/** 路牌朝向（木牌指着栈道去的方向，方位角）。 */
export function signHeading() {
  const [a, b] = [ROAD.boardwalk[0], ROAD.boardwalk[1]];
  const az = (Math.atan2(b[0] - a[0], -(b[2] - a[2])) * 180) / Math.PI;

  return Math.round(((az % 360) + 360) % 360);
}

// ── 船（长度按真的来：集装箱船两百米、客轮五十米、渔船十几米）────────────────
/** 船的零件：船头朝 +z，水线 y=0。kind：container | bigShipNight | ferry | fishingBoat | tanker | pilot | supply。 */
export function shipParts(kind) {
  const P = [];
  const hull = (L, W, H, c, deck = '#5a5a5a') => {
    P.push({ s: 'box', w: W, h: H, d: L * 0.86, at: [0, H / 2 - H * 0.35, -L * 0.04], c, tag: 'hull' }, { s: 'cyl', rt: W / 2, rb: W * 0.18, h: H, seg: 8, at: [0, H / 2 - H * 0.35, L * 0.39], sc: [1, 1, 0.9], c, tag: 'hull' }, { s: 'box', w: W * 0.96, h: 0.2, d: L * 0.86, at: [0, H * 0.66, -L * 0.04], c: deck, tag: 'deck' });
  };

  const light = (x, y, z, c = '#ffd27a') => P.push({ s: 'sphere', r: 0.6, seg: [6, 4], at: [x, y, z], c, flat: true, tag: 'shipLight' });

  switch (kind) {
  case 'container': 
  case 'bigShipNight': {
    const L = 200, W = 30, H = 14;
    hull(L, W, H, kind === 'container' ? '#24384d' : '#3b3330');
    const colors = ['#c0392b', '#2e86c1', '#d68910', '#1e8449', '#7d3c98', '#909497', '#cb4335'];

    for (let i = 0; i < 12; i++) for (let j = 0; j < 3; j++) P.push({ s: 'box', w: W * 0.9, h: 2.6, d: 12, at: [0, H * 0.66 + 1.3 + j * 2.6, -L * 0.36 + i * 13.4], c: colors[(i * 3 + j * 5) % colors.length], tag: 'containers' });

    P.push({ s: 'box', w: W * 0.8, h: 16, d: 12, at: [0, H * 0.66 + 8, -L * 0.42], c: '#e8e4dc', tag: 'bridge' });

    for (let i = 0; i < 8; i++) light(i % 2 ? 6 : -6, H * 0.66 + 10, -L * 0.42 + i * 26);

    light(0, H + 26, -L * 0.42, '#ffffff'); light(0, H + 12, L * 0.38, '#ffffff');
  
  break;
  }

  case 'tanker': {
    const L = 230, W = 40, H = 16;
    hull(L, W, H, '#4a2a26', '#7a4a3a');
    P.push({ s: 'box', w: W * 0.7, h: 14, d: 14, at: [0, H * 0.66 + 7, -L * 0.42], c: '#ece6da', tag: 'bridge' });

    for (let i = 0; i < 6; i++) P.push({ s: 'cyl', rt: 0.8, rb: 0.8, h: W * 0.8, seg: 6, at: [0, H * 0.7 + 0.8, -L * 0.25 + i * 28], rot: [0, 0, Math.PI / 2], c: '#9a9a9a', tag: 'pipes' });

    P.push({ s: 'cyl', rt: 0.3, rb: 0.4, h: 14, seg: 5, at: [0, H + 7, L * 0.3], c: '#cfcfcf', tag: 'mast' });
    light(0, H + 14.5, L * 0.3, '#ffffff'); light(0, H + 22, -L * 0.42, '#ffffff');
  
  break;
  }

  case 'ferry': {
    const L = 50, W = 11, H = 4;
    hull(L, W, H, '#f2f2f0', '#bdbdbd');
    P.push({ s: 'box', w: W * 0.86, h: 3.2, d: L * 0.55, at: [0, H * 0.66 + 1.6, -2], c: '#ffffff', tag: 'cabin' }, { s: 'box', w: W * 0.88, h: 0.8, d: L * 0.56, at: [0, H * 0.66 + 1.9, -2], c: '#2a6ea6', tag: 'windows' }, { s: 'box', w: W * 0.6, h: 2.4, d: L * 0.25, at: [0, H * 0.66 + 4.4, 2], c: '#ffffff', tag: 'cabin' }, { s: 'box', w: W * 1.01, h: 0.6, d: L * 0.86, at: [0, 0.4, -L * 0.04], c: '#c0392b', tag: 'stripe' });

    for (let i = 0; i < 6; i++) light(i % 2 ? 4 : -4, H + 1.8, -12 + i * 4.5);
  
  break;
  }

  case 'fishingBoat': 
  case 'pilot': 
  case 'supply': {
    const L = kind === 'supply' ? 22 : kind === 'pilot' ? 16 : 13, W = L * 0.3, H = 2;
    const body = kind === 'pilot' ? '#e9a03b' : kind === 'supply' ? '#3d6b8a' : '#2f6d8c';
    hull(L, W, H, body, '#d8cdb8');
    P.push({ s: 'box', w: W * 0.6, h: 2.2, d: L * 0.25, at: [0, H * 0.66 + 1.1, -L * 0.18], c: '#f2efe8', tag: 'cabin' }, { s: 'cyl', rt: 0.08, rb: 0.1, h: 5, seg: 4, at: [0, H * 0.66 + 2.5, L * 0.1], c: '#5a4636', tag: 'mast' });

    if (kind === 'supply') for (let i = 0; i < 4; i++) P.push({ s: 'box', w: 1.2, h: 0.9, d: 1, at: [(i % 2 ? 0.7 : -0.7), H * 0.66 + 0.45, L * 0.15 + Math.floor(i / 2) * 1.2], c: i % 3 ? '#c8a774' : '#a0b4c0', tag: 'cargo' });
    if (kind === 'pilot') P.push({ s: 'box', w: W * 1.02, h: 0.5, d: L * 0.7, at: [0, H * 0.4, 0], c: '#1b1b1b', tag: 'stripe' });

    light(0, H + 4.8, L * 0.1, kind === 'fishingBoat' ? '#ffe7a3' : '#ffffff');
  
  break;
  }
  // No default
  }

  return P;
}

/** 一只鸟（翅膀另算角度）：身子 + 两只翅膀，翅膀 tag 分左右（场景里扇）。kind：gull | goose | cormorant | small。 */
export function birdParts(kind = 'gull') {
  const SONG = { sparrow: '#8a6a48', bluebird: '#4f86c8', oriole: '#e0b030' }; // 林子里的小鸟（远看要认得出，比真鸟大一点）
  const s = SONG[kind] ? 0.7 : kind === 'goose' ? 1.4 : kind === 'small' ? 0.35 : kind === 'cormorant' ? 1 : 0.9;
  const body = SONG[kind] || (kind === 'gull' ? '#f2f2f2' : kind === 'cormorant' ? '#1e1e22' : kind === 'goose' ? '#6d6458' : '#8a6a48');
  const wing = kind === 'gull' ? '#b9c0c8' : body;

  return {
    body: [
      { s: 'sphere', r: 1, seg: [8, 6], at: [0, 0, 0], sc: [0.16 * s, 0.14 * s, 0.42 * s], c: body, tag: 'body' },
      { s: 'sphere', r: 1, seg: [6, 4], at: [0, 0.06 * s, 0.36 * s], sc: [0.1 * s, 0.1 * s, 0.12 * s], c: body, tag: 'head' },
      { s: 'cyl', rt: 0, rb: 0.03 * s, h: 0.12 * s, seg: 4, at: [0, 0.05 * s, 0.5 * s], rot: [Math.PI / 2, 0, 0], c: kind === 'gull' ? '#e0b030' : '#333333', tag: 'beak' }
    ],
    wing: [{ s: 'box', w: 0.7 * s, h: 0.03 * s, d: 0.26 * s, at: [0.36 * s, 0, 0], c: wing, tag: 'wing' }]
  };
}

export {towerRadius} from './logic.js';
