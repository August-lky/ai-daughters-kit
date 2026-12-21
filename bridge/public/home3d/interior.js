// 3D 家：屋里（2026-11-08 重做，老大：做大、做精细、房间别被墙挡死）。纯数据（不依赖 Three.js，scripts/test-home3d.mjs 测）。
// 图纸在 plan.js（屋子多大、墙和门窗在哪、大件摆哪），这里照图纸盖：先出墙和门窗，再一间间摆家具，最后是「东西」（洗漱用品按真实数据摆）。
// 2026-11-05 她俩定的不变：厨房在一楼东边那一间，灶台冲着日出（靠东墙、在东窗底下，做饭的人面朝东）。
// 剖开看的时候：靠里的墙（北、东）整面高，靠近镜头的和隔断矮下去，门都是真开着的，一眼看得见屋子怎么连着。
// 坐标跟 scene-parts.js 一样：x 东、z 南、y 上，米，塔中心在原点。

import { chairParts, terraceFurniture, reclinerParts, reclinerBlanket, sideTableParts } from './scene-parts.js';
import * as WP from './plan.js'; // 真实尺寸：墙、地面、门窗照它生成

// 家具是照设计坐标摆的，这几个名字都是设计坐标；摆完在文件最后挪到真实位置（toWorld）
const { F, WALL, FLOOR_R, WALL_H, WING, KITCHEN, OWNER_ROOM, HALL, WC, STORAGE, NORTH_HALL, LAUNDRY, UTILITY, SISTER_ROOM, FISH_ROOM, SANMEI_ROOM, CORRIDOR, CORRIDOR_EAST, BATH, OWNER_DOOR, PANORAMA, STAIR, STAIR_TOP_Z, FIXTURES, SEATS, ANNEX, BATH_SPLIT, BATH_WC_X0, BATH_SHOWER, WC_EXT, WC_SHOWER, SIDEBOARD_AZ } = WP.DESIGN;
const { RING_FULL } = WP.DESIGN;

export { WING, KITCHEN, OWNER_ROOM, OWNER_DOOR, PANORAMA, STAIR } from './plan.js';

const TAU = Math.PI * 2;
const r2 = (v) => Math.round(v * 1000) / 1000;
const box = (x0, x1, z0, z1, y0, h, c, tag, extra = {}) => ({ s: 'box', w: r2(x1 - x0), h: r2(h), d: r2(z1 - z0), at: [r2((x0 + x1) / 2), r2(y0 + h / 2), r2((z0 + z1) / 2)], c, tag, ...extra });
/** 倒角的盒子：软的、木头边的东西用。 */
const soft = (x0, x1, z0, z1, y0, h, c, tag, bev = 0.025) => box(x0, x1, z0, z1, y0, h, c, tag, { bev });
const cyl = (x, z, y0, r, h, c, tag, extra = {}) => ({ s: 'cyl', rt: extra.rt ?? r, rb: r, h, seg: extra.seg || 12, at: [r2(x), r2(y0 + h / 2), r2(z)], c, tag, ...extra });
const ball = (x, y, z, r, c, tag, extra = {}) => ({ s: 'sphere', r, seg: [10, 8], at: [r2(x), r2(y), r2(z)], c, tag, ...extra });
const arc = (ri, ro, a0, a1, y, h, c, tag, extra = {}) => ({ s: 'arc', ri: r2(ri), ro: r2(ro), a0: r2(a0), a1: r2(a1), y: r2(y), h: r2(h), c, tag, ...extra });
/** 方位角（度）+ 离中心多远 → [x, z]。 */
const polar = (az, d, cx = 0, cz = 0) => { const a = (az * Math.PI) / 180;

 return [r2(cx + Math.sin(a) * d), r2(cz - Math.cos(a) * d)]; };

const yawOf = (az) => { const a = (az * Math.PI) / 180;

 return r2(Math.atan2(Math.sin(a), -Math.cos(a))); };

/** 朝向方位角 az 的扁盒子（贴墙、贴弧用）。 */
const radial = (az, d, y0, w, h, t, c, tag, extra = {}) => { const [x, z] = polar(az, d);

 return { s: 'box', w: r2(w), h: r2(h), d: r2(t), at: [x, r2(y0 + h / 2), z], rot: [0, yawOf(az), 0], c, tag, ...extra }; };

/** 电梯门两扇（12-19）：每扇占门洞一半，带 move/stop/side，合并网格时跳过、lift3d.js 让它们往两边滑；stop 按地面高认是哪一层。 */
const liftLeaves = (g, R, y) => { const half = (g.w - 0.04) / 2, stop = Number(Object.keys(F).find((k) => Math.abs(F[k] - y) < 0.05));

  return [-1, 1].map((side) => { const p = radial(g.az, R + WALL / 2, y, half - 0.01, 2.08, 0.05, '#b7bec2', 'liftDoor', { move: 'door', stop, side }), yaw = p.rot[1], off = (side * half) / 2;

    p.at = [r2(p.at[0] + Math.cos(yaw) * off), p.at[1], r2(p.at[2] - Math.sin(yaw) * off)]; // 顺着门自己的横向摆开（跟 lift3d.js 滑的方向一致）

    return p; }); };

const WOOD = { dark: '#5b3a26', mid: '#7a5434', warm: '#9b6b43', light: '#b98a5e', frame: '#6b4a30', pale: '#d9c7ad' };
const FRAME = '#6f4f35', GLASS = '#a9d6ee', BASEBOARD = '#b7a68e', CAP = '#cdbfa8';

/** 拍照参考图用（2026-11-08）：站在屋里看，墙要整面高、有天花板；平时剖开看时不用。 */
let solidWalls = false;
export const setSolidWalls = (on) => { solidWalls = Boolean(on); };

// ── 墙、门、窗 ─────────────────────────────────────────────────────────────
function wallParts(wall, y) {
  const P = [], H = solidWalls ? WALL_H.full : WALL_H[wall.h], t = 0.08;
  const along = wall.a[1] === wall.b[1], fixed = along ? wall.a[1] : wall.a[0];
  const from = Math.min(along ? wall.a[0] : wall.a[1], along ? wall.b[0] : wall.b[1]), to = Math.max(along ? wall.a[0] : wall.a[1], along ? wall.b[0] : wall.b[1]);
  const piece = (a, b, y0, h, c, tag = 'wall', th = t, extra = {}) => (along ? box(a, b, fixed - th, fixed + th, y0, h, c, tag, extra) : box(fixed - th, fixed + th, a, b, y0, h, c, tag, extra));
  const solid = (a, b) => { if (b - a < 0.02) return;

 P.push(piece(a, b, y, H, wall.c), piece(a, b, y, 0.11, BASEBOARD, 'wall', t + 0.015));

 if (wall.h !== 'full') P.push(piece(a, b, y + H, 0.025, CAP, 'wall', t + 0.02)); };

  let cur = from;

  for (const g of [...(wall.gaps || [])].sort((p, q) => p.at - q.at)) {
    const a = g.at - g.w / 2, b = g.at + g.w / 2;

    solid(cur, a);
    cur = b;

    if (g.kind === 'door') {
      const top = Math.min(2.1, H);

      for (const e of [a, b]) P.push(piece(e - 0.04, e + 0.04, y, top, FRAME, 'doorFrame', t + 0.03));

      P.push(along ? box(a, b, fixed - t, fixed + t, y - 0.01, 0.02, '#8a7a64', 'floor') : box(fixed - t, fixed + t, a, b, y - 0.01, 0.02, '#8a7a64', 'floor'));

      if (H > 2.15) { P.push(piece(a, b, y + 2.1, H - 2.1, wall.c), piece(a - 0.04, b + 0.04, y + 2.1, 0.09, FRAME, 'doorFrame', t + 0.03)); }

      if (!g.always) { // 门开着靠在一边，屋子是通的
        const w = b - a - 0.1, hh = Math.min(2.05, H), hinge = g.hinge === 'b' ? b - 0.07 : a + 0.07, f0 = g.swing > 0 ? fixed : fixed - w, f1 = g.swing > 0 ? fixed + w : fixed; // swing 1：开向 x / z 大的那边

        P.push(along ? box(hinge - 0.02, hinge + 0.02, f0, f1, y + 0.01, hh, WOOD.mid, g.tag || 'door') : box(f0, f1, hinge - 0.02, hinge + 0.02, y + 0.01, hh, WOOD.mid, g.tag || 'door'));
      }
    } else { // 窗
      const sill = g.sill ?? 0.75, head = g.head ?? 2.45; // 2026-11-08 老大：全屋的窗开大

      if (H <= sill + 0.2) { P.push(piece(a, b, y, H, wall.c), piece(a, b, y + H, 0.03, CAP, 'wall', t + 0.02)); continue; }

      P.push(piece(a, b, y, sill, wall.c), piece(a - 0.05, b + 0.05, y + sill, 0.05, WOOD.pale, 'windowSill', t + 0.07));
      P.push(piece(a, b, y + head, H - head, wall.c));
      P.push(piece(a, b, y + sill + 0.02, head - sill - 0.02, GLASS, 'windowGlass', 0.02, { flat: true }));

      for (const e of [a, (a + b) / 2, b]) P.push(piece(e - 0.03, e + 0.03, y + sill, head - sill, FRAME, 'windowFrame', 0.05));

      P.push(piece(a, b, y + (sill + head) / 2 - 0.02, 0.04, FRAME, 'windowFrame', 0.05), piece(a, b, y + head - 0.04, 0.06, FRAME, 'windowFrame', 0.05));
    }
  }

  solid(cur, to);

  return P;
}

const inFull = (az, [a0, a1]) => { const m = (v) => ((v % 360) + 360) % 360, span = m(a1 - a0);

 return m(az - a0) <= span; };

/** 塔的圆墙：实心厚墙，按 RING 开门窗；靠里那半圈整面高，靠镜头这半圈矮下去。 */
function ringParts(f, y, color, full = RING_FULL) {
  const P = [], R = WP.FLOOR_R[f], ro = R + WALL, spec = WP.RING[f], Hf = solidWalls ? WALL_H.full : spec.h ?? 2.45; // 圆墙靠里那半圈也只到窗顶上面一点，不挡后面的翼房和厨房
  const m = (v) => ((v % 360) + 360) % 360;
  const gaps = spec.gaps.map((g) => { const half = ((g.w / 2 / R) * 180) / Math.PI;

 return { ...g, a0: g.az - half, a1: g.az + half }; }).sort((p, q) => m(p.a0) - m(q.a0));
  const cuts = [...new Set([...gaps.flatMap((g) => [m(g.a0), m(g.a1)]), m(full[0]), m(full[1])].map(r2))].sort((p, q) => p - q);

  for (const [i, c0] of cuts.entries()) {
    const c1 = i + 1 < cuts.length ? cuts[i + 1] : cuts[0] + 360, mid = (c0 + c1) / 2;

    if (c1 - c0 < 0.05) continue;

    const g = gaps.find((x) => m(mid - x.a0) <= m(x.a1 - x.a0));
    const H = solidWalls || inFull(mid, full) ? Hf : WALL_H.low;

    if (!g) { P.push(arc(R, ro, c0, c1, y, H, color, 'wall'), arc(R - 0.02, R, c0, c1, y, 0.11, BASEBOARD, 'wall'));

 if (H < Hf) P.push(arc(R - 0.02, ro + 0.02, c0, c1, y + H, 0.025, CAP, 'wall'));

 continue; }

    if (g.kind === 'door') {
      for (const e of [g.a0, g.a1]) P.push(radial(e, R + WALL / 2, y, 0.08, Math.min(2.1, H), WALL + 0.06, FRAME, 'doorFrame'));

      P.push(arc(R, ro, c0, c1, y - 0.01, 0.02, '#8a7a64', 'floor'));

      if (H > 2.15) P.push(arc(R, ro, c0, c1, y + 2.1, H - 2.1, color, 'wall'), arc(R - 0.02, ro, c0, c1, y + 2.1, 0.09, FRAME, 'doorFrame'));
      // 2026-12-19 直通电梯的门：不锈钢对开门（两扇，lift3d.js 单独做、会滑开）、门右手边墙上一个呼叫按钮
      if (g.tag === 'liftDoor') P.push(...liftLeaves(g, R, y), radial(g.a1 + 4, R - 0.02, y + 1.1, 0.09, 0.16, 0.03, '#d8d2c4', 'liftButton'));
      if (g.tag === 'terraceDoor') P.push(radial(g.a1 + 7, R - 0.36, y, 0.05, Math.min(2.05, H), g.w - 0.18, WOOD.dark, 'terraceDoor', { rot: [0, yawOf(g.a1 + 97), 0] }));
    } else if (g.kind === 'panorama') { // 一整面弧形玻璃：窗台、窗楣、一根根铜窗柱、两道横档
      const { y0, y1 } = PANORAMA, brass = '#b08d57', steel = '#3c4347';

      P.push(arc(R, ro, c0, c1, y, y0, color, 'wall'), arc(R, ro, c0, c1, y + y1, H - y1, color, 'wall'));
      P.push(arc(R + 0.12, R + 0.16, c0, c1, y + y0, 0.03, '#1d5a7a', 'panoramaGlass', { flat: true, seg: 40 })); // 11-10：鱼建模了，玻璃只留下沿，窗外是真的水
      P.push(arc(R - 0.12, ro, c0, c1, y + y0 - 0.02, 0.07, WOOD.warm, 'panorama', { seg: 40 }), arc(R - 0.08, ro, c0, c1, y + y1 - 0.05, 0.1, steel, 'panorama', { seg: 40 }));


      const n = 3; // 11-10 老大：支撑太密，一面窗三大块

      for (let k = 0; k <= n; k++) { const az = g.a0 + ((g.a1 - g.a0) * k) / n; P.push(radial(az, R + 0.03, y + y0, 0.08, y1 - y0, 0.14, steel, 'panorama')); P.push(radial(az, R - 0.05, y + y0 + 0.08, 0.1, 0.05, 0.03, brass, 'panorama'), radial(az, R - 0.05, y + y1 - 0.14, 0.1, 0.05, 0.03, brass, 'panorama')); }
    } else if (H <= 0.9) { // 窗在矮下去的那半圈：只留窗台
      P.push(arc(R, ro, c0, c1, y, H, color, 'wall'), arc(R - 0.06, ro + 0.04, c0, c1, y + H, 0.04, WOOD.pale, 'windowSill'));
    } else {
      const sill = 0.75, head = 2.34;

      P.push(arc(R, ro, c0, c1, y, sill, color, 'wall'), arc(R - 0.08, ro + 0.04, c0, c1, y + sill, 0.05, WOOD.pale, 'windowSill'), arc(R, ro, c0, c1, y + head, H - head, color, 'wall'));
      P.push(arc(R + 0.13, R + 0.17, c0, c1, y + sill + 0.02, head - sill - 0.02, GLASS, 'windowGlass', { flat: true }));
      const n = Math.max(1, Math.round(g.w / 0.6));

      for (let k = 0; k <= n; k++) P.push(radial(g.a0 + ((g.a1 - g.a0) * k) / n, R + 0.15, y + sill, 0.05, head - sill, 0.1, FRAME, 'windowFrame'));

      P.push(arc(R + 0.1, R + 0.2, c0, c1, y + 1.55, 0.04, FRAME, 'windowFrame'), arc(R + 0.1, R + 0.2, c0, c1, y + head - 0.04, 0.05, FRAME, 'windowFrame'));
    }
  }

  return P;
}

// ── 地面 ─────────────────────────────────────────────────────────────────
function plankFloor({ x0, x1, z0, z1 }, y, c, line) {
  const P = [box(x0, x1, z0, z1, y - 0.12, 0.12, c, 'floor')];

  for (let z = z0 + 0.22; z < z1 - 0.05; z += 0.22) P.push(box(x0, x1, z - 0.004, z + 0.004, y, 0.003, line, 'floor'));

  return P;
}

function tileFloor({ x0, x1, z0, z1 }, y, c, line, step = 0.4) {
  const P = [box(x0, x1, z0, z1, y - 0.12, 0.12, c, 'floor')];

  for (let x = x0 + step; x < x1 - 0.02; x += step) P.push(box(x - 0.005, x + 0.005, z0, z1, y, 0.003, line, 'floor'));
  for (let z = z0 + step; z < z1 - 0.02; z += step) P.push(box(x0, x1, z - 0.005, z + 0.005, y, 0.003, line, 'floor'));

  return P;
}

/** 红线那块地：x0～x1、从 z0 往南一直到塔的外皮（压在圆墙下面一点）；一条条窄条拼，弧边藏在圆墙底下。grid 给了就画砖缝，否则只画木板缝。 */
function annexFloor(x0, x1, z0, f, y, c, line, grid = 0) {
  const P = [], step = 0.08, end = (x) => Math.min(WP.ANNEX.z1, WP.ringZ(x, f) + 0.12), ro = WP.FLOOR_R[f] + WALL;

  for (let x = x0; x < x1 - 1e-6; x += step) { const a = Math.min(x + step, x1); P.push(box(x, a, z0, end((x + a) / 2), y - 0.12, 0.12, c, 'floor')); }

  const seam = grid || 0.22;

  for (let z = z0 + seam; z < WP.ANNEX.z1 - 0.02; z += seam) { const half = Math.sqrt(Math.max(0, ro * ro - z * z)), a = Math.max(x0, half - 0.1);

 if (a < x1) P.push(box(a, x1, z - 0.005, z + 0.005, y, 0.003, line, 'floor')); }

  if (grid) for (let x = x0 + grid; x < x1 - 0.02; x += grid) P.push(box(x - 0.005, x + 0.005, z0, end(x), y, 0.003, line, 'floor'));

  return P;
}

/** 一层卫生间往东扩的那块地：贴着圆墙里面。 */
function wcExtFloor(y, c, line) {
  const { x0, z0, z1 } = WP.WC_EXT, R = WP.FLOOR_R[1], P = [], step = 0.08, grid = 0.3, end = (z) => Math.sqrt(R * R - z * z) + 0.06;

  for (let z = z0; z < z1 - 1e-6; z += step) { const b = Math.min(z + step, z1); P.push(box(x0, end((z + b) / 2), z, b, y - 0.12, 0.12, c, 'floor')); }

  for (let z = z0 + grid; z < z1 - 0.02; z += grid) P.push(box(x0, end(z) - 0.06, z - 0.005, z + 0.005, y, 0.003, line, 'floor'));
  for (let x = x0 + grid; x < WP.WC_EXT.x1 - 0.05; x += grid) { const zb = Math.min(z1, Math.sqrt(Math.max(0, R * R - x * x)));

 if (zb > z0) P.push(box(x - 0.005, x + 0.005, z0, zb, y, 0.003, line, 'floor')); }

  return P;
}

function roundFloor(r, y, c, line) {
  const P = [cyl(0, 0, y - 0.12, r + WALL, 0.12, c, 'floor', { seg: 48 })];

  for (let z = -r + 0.22; z < r - 0.05; z += 0.22) { const half = Math.sqrt(Math.max(0, r * r - z * z)); P.push(box(-half, half, z - 0.004, z + 0.004, y, 0.003, line, 'floor')); }

  return P;
}

// ── 家具模块 ───────────────────────────────────────────────────────────────
/** 旋梯：中柱、踏步、外沿扶手，从 yFrom 上到 yTo（踏步算法 walk.js 的 helix 也用，脚踩在踏步上）。 */
function spiral(yFrom, yTo, startAz = 0) {
  const P = [], [cx, cz] = STAIR.c, n = Math.max(8, Math.round((yTo - yFrom) / 0.2)), rail = [];

  P.push(cyl(cx, cz, yFrom, 0.09, yTo - yFrom, '#5b4a3a', 'spiralPole', { seg: 10 }));

  for (let i = 0; i < n; i++) {
    const az = startAz + i * 26, stepY = r2(yFrom + ((i + 1) / n) * (yTo - yFrom) - 0.03), [mx, mz] = polar(az, STAIR.r * 0.52, cx, cz);

    P.push({ s: 'box', w: STAIR.r, h: 0.055, d: 0.36, at: [mx, stepY, mz], rot: [0, r2(yawOf(az) + Math.PI / 2), 0], c: i % 2 ? '#8a6a48' : '#94734f', tag: 'spiralStep', bev: 0.012 });
    const [ox, oz] = polar(az, STAIR.r * 0.96, cx, cz);

    P.push(cyl(ox, oz, stepY, 0.012, 0.86, '#3a3836', 'spiralRail', { seg: 4 }));
    rail.push([ox, r2(stepY + 0.86), oz]);
  }

  P.push({ s: 'tube', pts: rail, r: [0.022], seg: [Math.min(120, n * 3), 5], c: WOOD.mid, tag: 'spiralRail' });

  return P;
}

/**
 * 值班室上灯室的旋转楼梯（2026-11-28 老大：梯子换成楼梯）：中柱、一级级扇形踏步、外圈扶手，最上面一级正好到灯室的口子（walk.js 的 la1）。
 * 跟 walk.js 的 LAMP_STAIR 同一份（脚踩的点在踏步中间那一圈），原来梯子边的五盏小灯挪到扶手上。
 */
export const LAMP_STAIR = Object.freeze((() => {
  const c = [1.55, -1.85], top = [1.1, -1.75], rw = Math.hypot(top[0] - c[0], top[1] - c[1]), azTop = ((Math.atan2(top[0] - c[0], -(top[1] - c[1])) * 180) / Math.PI + 360) % 360;
  const yFrom = F[3], yTo = r2(F[4] + 0.8), n = Math.round((yTo - yFrom) / 0.2), step = 24, startAz = (((azTop - (n - 1) * step) % 360) + 360) % 360;

  return { c, R: r2(rw / 0.52), rw: r2(rw), yFrom, yTo, n, step, startAz: r2(startAz) };
})());

function lampStair() {
  const S = LAMP_STAIR, [cx, cz] = S.c, P = [], rail = [];

  P.push(cyl(cx, cz, S.yFrom, 0.08, S.yTo - S.yFrom, '#5b4a3a', 'lampStair', { seg: 10 }));

  for (let i = 0; i < S.n; i++) {
    const az = S.startAz + i * S.step, stepY = r2(S.yFrom + ((i + 1) / S.n) * (S.yTo - S.yFrom) - 0.03), [mx, mz] = polar(az, S.R * 0.52, cx, cz);

    P.push({ s: 'box', w: S.R, h: 0.055, d: 0.36, at: [mx, stepY, mz], rot: [0, r2(yawOf(az) + Math.PI / 2), 0], c: i % 2 ? '#8a6a48' : '#94734f', tag: 'lampStair', bev: 0.012 });
    const [ox, oz] = polar(az, S.R * 0.96, cx, cz);

    P.push(cyl(ox, oz, stepY, 0.012, 0.86, '#3a3836', 'lampStairRail', { seg: 4 }));
    rail.push([ox, r2(stepY + 0.86), oz]);
  }

  P.push({ s: 'tube', pts: rail, r: [0.022], seg: [Math.min(160, S.n * 3), 5], c: WOOD.mid, tag: 'lampStairRail' });
  // 妹妹说爬上去黑、害怕（2026-11-10）：一路五盏小灯，原来在梯子边，现在挂在扶手外侧
  for (const up of [1.3, 2.7, 4.1, 5.5, 6.6]) {
    const i = Math.max(0, Math.min(S.n - 1, Math.round((up / (S.yTo - S.yFrom)) * S.n) - 1)), az = S.startAz + i * S.step, stepY = S.yFrom + ((i + 1) / S.n) * (S.yTo - S.yFrom) - 0.03;
    const [bx, bz] = polar(az, S.R * 0.96 + 0.05, cx, cz), [lx0, lz0] = polar(az, S.R * 0.96 + 0.13, cx, cz), ly = stepY + 0.98;

    P.push(box(Math.min(bx, lx0) - 0.01, Math.max(bx, lx0) + 0.01, Math.min(bz, lz0) - 0.01, Math.max(bz, lz0) + 0.01, ly - 0.08, 0.03, '#2b2a2a', 'ladderLamp'), ball(lx0, ly, lz0, 0.065, '#ffe3a6', 'ladderLamp', { flat: true }), cyl(lx0, lz0, ly + 0.055, 0.075, 0.025, '#2b2a2a', 'ladderLamp', { seg: 8 }));
  }

  return P;
}

/** 床（头朝北）：床架、床头板、褥子、两个枕头、被子、折起来的被头。 */
function bed(x, z, y, { blanket = '#e9e2d6', trim = '#ffffff', frame = WOOD.frame, tag, w = 1.25, L = 2.1 }) {
  const x0 = x - w / 2, x1 = x + w / 2, z0 = z - L / 2, z1 = z + L / 2;
  const P = [soft(x0, x1, z0, z1, y + 0.16, 0.16, frame, tag, 0.02)];

  for (const [lx, lz] of [[x0 + 0.05, z0 + 0.05], [x1 - 0.05, z0 + 0.05], [x0 + 0.05, z1 - 0.05], [x1 - 0.05, z1 - 0.05]]) P.push(box(lx - 0.04, lx + 0.04, lz - 0.04, lz + 0.04, y, 0.16, frame, tag));

  P.push(soft(x0 - 0.03, x1 + 0.03, z0 - 0.07, z0 - 0.01, y, 1.02, frame, tag, 0.02), soft(x0 + 0.03, x1 - 0.03, z0 + 0.02, z1 - 0.03, y + 0.32, 0.17, '#f4f1ea', tag, 0.05));
  P.push(soft(x0 + 0.08, x + -0.03, z0 + 0.08, z0 + 0.5, y + 0.49, 0.12, '#ffffff', tag, 0.05), soft(x + 0.03, x1 - 0.08, z0 + 0.08, z0 + 0.5, y + 0.49, 0.12, '#f7f3ec', tag, 0.05));
  P.push(soft(x0 - 0.02, x1 + 0.02, z0 + 0.72, z1 - 0.01, y + 0.46, 0.09, blanket, tag, 0.035), soft(x0 - 0.01, x1 + 0.01, z0 + 0.62, z0 + 0.92, y + 0.53, 0.05, trim, tag, 0.02));

  return P;
}

/** 衣柜：柜身、两扇门的缝、拉手、顶线。w 沿 x，靠北墙。 */
function wardrobe(x0, x1, z0, z1, y, c, tag) {
  const P = [soft(x0, x1, z0, z1, y + 0.08, 2.02, c, tag, 0.012), box(x0 - 0.03, x1 + 0.03, z0 - 0.02, z1 + 0.03, y + 2.1, 0.06, WOOD.mid, tag), box(x0 + 0.02, x1 - 0.02, z0, z1 - 0.02, y, 0.08, WOOD.dark, tag)];
  const mid = (x0 + x1) / 2;

  P.push(box(mid - 0.006, mid + 0.006, z1, z1 + 0.004, y + 0.12, 1.94, WOOD.dark, tag));

  for (const sx of [mid - 0.07, mid + 0.07]) P.push(cyl(sx, z1 + 0.02, y + 1, 0.012, 0.16, '#b08d57', tag, { seg: 6 }));
  for (const [a, b] of [[x0 + 0.08, mid - 0.06], [mid + 0.06, x1 - 0.08]]) P.push(box(a, b, z1, z1 + 0.006, y + 0.26, 1.7, r2Color(c), tag));

  return P;
}

const r2Color = (c) => c; // 面板跟柜身同色，靠倒角和缝出层次

/** 书架一面：框 + 几层 + 每层一排书。沿 x（alongX）或 z。 */
function books(x0, x1, z0, z1, y, h, seed, tag) {
  const P = [], colors = ['#8c3b2e', '#2f5d7c', '#c9a227', '#4f6b3a', '#6b4a8a', '#d8cfc0', '#a05a2c', '#30343f'];
  const alongX = x1 - x0 > z1 - z0, len = alongX ? x1 - x0 : z1 - z0;
  let t = 0, k = seed;

  while (t < len - 0.05) {
    const wdt = 0.035 + ((k * 37) % 5) * 0.012, hh = h * (0.72 + ((k * 13) % 4) * 0.08), a = t, b = Math.min(len, t + wdt);

    P.push(alongX ? box(x0 + a, x0 + b, z0, z1, y, hh, colors[k % colors.length], tag) : box(x0, x1, z0 + a, z0 + b, y, hh, colors[k % colors.length], tag));
    t = b + 0.006;
    k += 1;
  }

  return P;
}

function shelfUnit(x0, x1, z0, z1, y, H, rows, c, tag, seed = 1, withBooks = true) {
  const P = [], alongX = x1 - x0 > z1 - z0, th = 0.03, step = (H - 0.1) / rows;

  if (alongX) { P.push(box(x0, x0 + th, z0, z1, y, H, c, tag), box(x1 - th, x1, z0, z1, y, H, c, tag), box(x0, x1, z0, z0 + 0.02, y, H, WOOD.dark, tag)); } else { P.push(box(x0, x1, z0, z0 + th, y, H, c, tag), box(x0, x1, z1 - th, z1, y, H, c, tag), box(x0, x0 + 0.02, z0, z1, y, H, WOOD.dark, tag)); }

  for (let i = 0; i <= rows; i++) {
    const sy = y + 0.05 + i * step;

    P.push(box(x0, x1, z0, z1, sy, th, c, tag));

    if (withBooks && i < rows) P.push(...(alongX ? books(x0 + 0.05, x1 - 0.05, z0 + 0.03, z1 - 0.04, sy + th, step - 0.1, seed + i * 7, tag) : books(x0 + 0.03, x1 - 0.04, z0 + 0.05, z1 - 0.05, sy + th, step - 0.1, seed + i * 7, tag)));
  }

  return P;
}

/** 带靠背的椅子，面朝 az。 */
function dining(x, z, y, az, c, tag) {
  const a = (az * Math.PI) / 180, bx = x - Math.sin(a) * 0.19, bz = z + Math.cos(a) * 0.19, yaw = yawOf(az);
  const P = [{ s: 'box', w: 0.42, h: 0.05, d: 0.42, at: [r2(x), r2(y + 0.45), r2(z)], rot: [0, yaw, 0], c, tag, bev: 0.012 }, { s: 'box', w: 0.42, h: 0.42, d: 0.04, at: [r2(bx), r2(y + 0.68), r2(bz)], rot: [-0.08, yaw, 0], c, tag, bev: 0.012 }];

  for (const [dx, dz] of [[-0.17, -0.17], [0.17, -0.17], [-0.17, 0.17], [0.17, 0.17]]) P.push(cyl(x + dx, z + dz, y, 0.02, 0.45, WOOD.frame, tag, { seg: 5 }));

  return P;
}

/** 花盆。 */
function plant(x, z, y, s = 1, tag = 'plant') {
  const P = [cyl(x, z, y, 0.14 * s, 0.26 * s, '#a85c3c', tag, { rt: 0.18 * s, seg: 10 })];

  for (const [dx, dz, h, r] of [[0, 0, 0.55, 0.24], [0.13, 0.06, 0.42, 0.17], [-0.12, 0.08, 0.46, 0.18], [0.02, -0.14, 0.38, 0.16]]) P.push(ball(x + dx * s, y + h * s, z + dz * s, r * s, ['#4f7f4a', '#5f9154', '#467243'][Math.round(h * 10) % 3], tag));

  return P;
}

// ── 厨房电器（2026-11-30 老大：「给家里厨房升级一下现代化智能厨房，油烟机，洗碗机什么的那些都要用上」）──
// 会动的（油烟机那块升降板、洗碗机的门）在 life3d.js 单独做小网格，静态那块里跳过；这里只出零件。设计坐标，门和面板都朝西（做饭的人站西边面朝东）。
/** 东墙那排每样占的 z（设计坐标，北→南）：冰箱 95 厘米、水槽案 1.1 米（槽在北半截）、灶 90 厘米（东窗 -1.35～0.45 底下）、备餐台到老爹屋门。 */
const KROW = Object.freeze({ fridge: [-2.52, -1.57], sink: [-1.57, -0.47], basin: [-1.54, -1.06], stove: [-0.45, 0.45], prep: [0.47] });
/** 洗碗机：水槽案南半截的台下（挨着灶台），宽 58 厘米。 */
const DW = Object.freeze({ z0: -1.05, z1: -0.47 });
/** 升降油烟机升起来多高（米）：顶在抬高了的东窗窗台底下。 */
export const HOOD_RISE = 0.33;

/** 升降油烟机：灶台后沿里一块竖板（不锈钢 + 黑玻璃面板，顶上一条吸风口格栅）。这里摆的是收着的样子：整块藏在台面里，只露顶盖那一条。 */
function hoodParts(ex, top) {
  const x0 = r2(ex - 0.05), x1 = r2(ex - 0.015), z0 = -0.38, z1 = 0.38, pt = top + 0.006, H = 0.4, band = 0.07, steel = '#b8bec4';
  const P = [
    box(x0 - 0.006, x1 + 0.004, z0 - 0.01, z1 + 0.01, top - 0.001, 0.004, '#1c1d1f', 'hoodSlot'), // 台面上那条缝（不动）
    box(x0, x1, z0, z1, pt - H, H - band, steel, 'hood'), // 机身
    box(x0 - 0.004, x0, z0 + 0.02, z1 - 0.02, pt - H + 0.07, 0.25, '#14161a', 'hood', { role: 'hoodGlass' }), // 黑玻璃面板：升到顶时下沿刚好齐台面
    box(x1 - 0.008, x1, z0, z1, pt - band, band, '#2a2c30', 'hood'), // 吸风口里的背板
    box(x0 - 0.004, x1, z0, z1, pt - 0.008, 0.008, steel, 'hood', { role: 'hoodTop' }), // 顶盖
    box(x0, x1, z0, z0 + 0.01, pt - band, band, steel, 'hood'), box(x0, x1, z1 - 0.01, z1, pt - band, band, steel, 'hood')
  ];

  for (let k = 0; k < 3; k++) P.push(box(x0 - 0.003, x0 + 0.003, z0 + 0.01, z1 - 0.01, pt - band + 0.012 + k * 0.018, 0.006, '#3a3d42', 'hood')); // 吸风口格栅（缝里看得见风机）

  return P;
}

/** 嵌入式洗碗机：门是跟橱柜同色的面板，门上沿一条控制条（一排小按键、一块小屏），下面一根拉手。地上的投影光点、屏亮不亮在 life3d.js。 */
function dishwasherParts(cx0, y) {
  const { z0, z1 } = DW, mid = r2((z0 + z1) / 2), fx = r2(cx0 - 0.022);
  const P = [
    soft(fx, cx0 - 0.002, z0, z1, y + 0.1, 0.7, '#b5a48a', 'dishwasher', 0.006),
    box(fx - 0.002, cx0 - 0.002, z0, z1, y + 0.8, 0.065, '#3a3d42', 'dishwasher'),
    box(fx - 0.005, fx - 0.002, mid - 0.055, mid + 0.055, y + 0.815, 0.035, '#101214', 'dishwasher', { role: 'dwScreen' }),
    box(fx - 0.012, fx, mid - 0.16, mid + 0.16, y + 0.765, 0.014, '#8e979f', 'dishwasher')
  ];

  for (const zc of [z0 + 0.04, z0 + 0.08, z0 + 0.12, z1 - 0.12, z1 - 0.08]) P.push(box(fx - 0.005, fx - 0.002, zc - 0.012, zc + 0.012, y + 0.826, 0.012, '#9aa3ab', 'dishwasher'));

  return P;
}

/** 厨余垃圾处理器：机器在水槽下的柜子里看不见；水槽下水口是它的入口（黑圈 + 防溅胶圈），台面上一个空气开关。 */
function disposerParts(cx0, ex, top, sz) {
  const bx = r2((cx0 + 0.1 + ex - 0.08) / 2), sw = r2(KROW.basin[1] + 0.07);

  return [cyl(bx, sz, top + 0.005, 0.045, 0.003, '#202226', 'sink', { seg: 14 }), cyl(bx, sz, top + 0.007, 0.028, 0.002, '#0d0e10', 'sink', { seg: 12 }),
    cyl(ex - 0.07, sw, top, 0.02, 0.014, '#c7ccd1', 'sink', { seg: 10 }), cyl(ex - 0.07, sw, top + 0.014, 0.014, 0.004, '#e8ecef', 'sink', { seg: 10 })];
}

/** 智能冰箱门上那块竖着的小屏：一点亮光的面板，几条色块是格子（快坏、放坏的提醒那两条 life3d.js 按厨房数据亮）。不写字。 */
function fridgeScreenParts(cx0, fr, y) {
  const z0 = r2(fr - 0.335), z1 = r2(fr - 0.185), fx = r2(cx0 - 0.008);
  const P = [box(fx, cx0 - 0.001, z0, z1, y + 1.32, 0.3, '#22252a', 'fridgeScreen'), box(fx - 0.003, fx, z0 + 0.01, z1 - 0.01, y + 1.33, 0.28, '#1d3240', 'fridgeScreen', { flat: true, role: 'fridgeGlass' })];

  for (const [yy, w, c] of [[1.575, 0.05, '#e8eef2'], [1.535, 0.11, '#6fc3e8'], [1.5, 0.09, '#8fd9b6'], [1.465, 0.1, '#5a9fd6']]) P.push(box(fx - 0.005, fx - 0.003, z0 + 0.02, z0 + 0.02 + w, y + yy, 0.022, c, 'fridgeScreen', { flat: true }));

  return P;
}

/** 带罩的落地灯。 */
function floorLamp(x, z, y, shade = '#f2dcae', tag = 'lamp') {
  return [cyl(x, z, y, 0.15, 0.03, '#3a3836', tag), cyl(x, z, y, 0.015, 1.5, '#3a3836', tag, { seg: 6 }), { s: 'cyl', rt: 0.13, rb: 0.2, h: 0.24, seg: 14, at: [x, r2(y + 1.55), z], c: shade, flat: true, tag }];
}

/** 墙上一幅画：贴在 z 为常量（沿 x）的墙上，dir=1 朝南。 */
function pictureZ(x, z, y, w, h, c, dir = 1, tag = 'picture') {
  return [box(x - w / 2, x + w / 2, z, z + 0.03 * dir, y, h, WOOD.dark, tag), box(x - w / 2 + 0.04, x + w / 2 - 0.04, z + 0.03 * dir, z + 0.035 * dir, y + 0.04, h - 0.08, c, tag)];
}

function pictureX(x, z, y, w, h, c, dir = -1, tag = 'picture') {
  return [box(x, x + 0.03 * dir, z - w / 2, z + w / 2, y, h, WOOD.dark, tag), box(x + 0.03 * dir, x + 0.035 * dir, z - w / 2 + 0.04, z + w / 2 - 0.04, y + 0.04, h - 0.08, c, tag)];
}

function rugRect(x0, x1, z0, z1, y, c, edge, tag = 'rug') {
  return [soft(x0, x1, z0, z1, y, 0.015, edge, tag, 0.004), box(x0 + 0.1, x1 - 0.1, z0 + 0.1, z1 - 0.1, y + 0.015, 0.003, c, tag), box(x0 + 0.22, x1 - 0.22, z0 + 0.22, z1 - 0.22, y + 0.018, 0.002, edge, tag), box(x0 + 0.27, x1 - 0.27, z0 + 0.27, z1 - 0.27, y + 0.02, 0.002, c, tag)];
}

/** 淋浴间：石托盘、地漏、立杆花洒、玻璃隔断（玻璃按隔断的高矮画，剖开看时不挡人）。head：['e', z] 花洒挂东墙，['n', x] 挂北墙；glass：[[x0, z0, x1, z1], …]。 */
function showerStall({ x0, x1, z0, z1 }, y, head, glass, tag) {
  const P = [soft(x0, x1, z0, z1, y, 0.05, '#e9edef', tag, 0.01), cyl((x0 + x1) / 2, (z0 + z1) / 2, y + 0.05, 0.06, 0.006, '#8e979f', tag, { seg: 12 })], steel = '#b0b6bc', H = solidWalls ? 2 : WALL_H.part;

  if (head[0] === 'e') { const z = head[1]; P.push(cyl(x1 - 0.04, z, y + 0.7, 0.012, 1.4, steel, tag, { seg: 5 }), box(x1 - 0.3, x1 - 0.04, z - 0.01, z + 0.01, y + 2.08, 0.02, steel, tag), cyl(x1 - 0.3, z, y + 2.04, 0.11, 0.03, steel, tag, { seg: 14 }), box(x1 - 0.1, x1, z - 0.09, z + 0.09, y + 1.02, 0.1, steel, tag)); } else { const x = head[1]; P.push(cyl(x, z0 + 0.04, y + 0.7, 0.012, 1.4, steel, tag, { seg: 5 }), box(x - 0.01, x + 0.01, z0 + 0.04, z0 + 0.3, y + 2.08, 0.02, steel, tag), cyl(x, z0 + 0.3, y + 2.04, 0.11, 0.03, steel, tag, { seg: 14 }), box(x - 0.09, x + 0.09, z0, z0 + 0.1, y + 1.02, 0.1, steel, tag)); }

  for (const [a, b, c, d] of glass) P.push(box(a - (a === c ? 0.012 : 0), c + (a === c ? 0.012 : 0), b - (b === d ? 0.012 : 0), d + (b === d ? 0.012 : 0), y + 0.05, H - 0.05, '#cfe6ef', 'showerGlass', { flat: true }), box(a - (a === c ? 0.02 : 0), c + (a === c ? 0.02 : 0), b - (b === d ? 0.02 : 0), d + (b === d ? 0.02 : 0), y + H, 0.025, steel, 'showerGlass'));

  return P;
}

// ── 每层 ──────────────────────────────────────────────────────────────────
function floor0() { // 看鱼间：塔底，泡在海面下；镜头从东北看，圆窗在远处那面墙上
  const y = F[0], r = FLOOR_R[0];
  const P = [cyl(0, 0, y - 0.12, WP.FLOOR_R[0] + WALL, 0.12, '#7d868a', 'floor', { seg: 40 }), ...ringParts(0, y, '#8f9a9e', [0.01, 359.99]), cyl(0, 0, y + 4.75, WP.FLOOR_R[0] + WALL, 0.08, '#aeb6ba', 'ceiling', { seg: 40 }), cyl(WP.STAIR.c[0], WP.STAIR.c[1], y + 4.71, WP.STAIR.r + 0.14, 0.04, '#26282c', 'ceiling', { seg: 20 }), ...[40, 112, 184, 256, 328].map((a) => ball(polar(a, 3)[0], y + 4.69, polar(a, 3)[1], 0.13, '#ffe9c0', 'fishLampGlow', { flat: true }))];

  for (let i = 1; i < 5; i++) P.push({ s: 'torus', r: r2(i * 0.9), t: 0.008, arc: TAU, seg: [3, 48], at: [0, r2(y + 0.003), 0], rot: [Math.PI / 2, 0, 0], c: '#6c7579', tag: 'floor' });

  // 一张弧形大沙发，背朝屋中间，正对全景窗（2026-11-08 老大：看鱼应该有个沙发）
  const sofaC = FIXTURES.fishroom.sofa, a0 = 208, a1 = 280, sofa = '#6f8fa6', sofa2 = '#5d7c93';

  void sofaC;
  P.push(arc(1.9, 4.05, 198, 288, y + 0.003, 0.014, '#b9a78a', 'rug', { seg: 28 }), arc(2.02, 3.93, 200, 286, y + 0.017, 0.006, '#3f6f8f', 'rug', { seg: 28 }), arc(2.14, 3.81, 202, 284, y + 0.024, 0.006, '#d8cfba', 'rug', { seg: 28 }));
  P.push(arc(2.25, 3.08, a0, a1, y + 0.12, 0.2, sofa2, 'sofa', { seg: 22 }), arc(2.08, 2.34, a0 - 1, a1 + 1, y + 0.12, 0.72, sofa2, 'sofa', { seg: 22 }));
  const seats = 5;

  for (let i = 0; i < seats; i++) {
    const s0 = a0 + ((a1 - a0) * i) / seats + 0.5, s1 = a0 + ((a1 - a0) * (i + 1)) / seats - 0.5;

    P.push(arc(2.34, 3.06, s0, s1, y + 0.32, 0.13, sofa, 'sofa', { seg: 5 }), arc(2.34, 2.5, s0, s1, y + 0.45, 0.36, sofa, 'sofa', { seg: 5 }));
  }

  for (const e of [a0 - 3.5, a1 + 3.5]) { const [ax, az] = polar(e, 2.66); P.push({ s: 'box', w: 0.2, h: 0.58, d: 0.92, at: [ax, r2(y + 0.41), az], rot: [0, r2(yawOf(e) + 0), 0], c: sofa2, tag: 'sofa', bev: 0.05 }); }

  for (const e of [a0 + 8, 244, a1 - 8]) { const [fx, fz] = polar(e, 3); P.push(cyl(fx, fz, y, 0.03, 0.12, WOOD.dark, 'sofa', { seg: 6 })); }

  for (const [e, c2] of [[218, '#d98a4e'], [232, '#efe5d3'], [258, '#3f7fb0'], [272, '#e8833a']]) { const [ix, iz] = polar(e, 2.62); P.push({ s: 'box', w: 0.42, h: 0.38, d: 0.14, at: [ix, r2(y + 0.66), iz], rot: [-0.25, yawOf(e), 0], c: c2, tag: 'sofa', bev: 0.06 }); }

  { const [mx, mz] = polar(244, 2.72); P.push({ s: 'box', w: 1, h: 0.05, d: 0.7, at: [mx, r2(y + 0.47), mz], rot: [0, yawOf(244), 0], c: '#c9a26b', tag: 'sofa', bev: 0.02 }); }

  // 矮几：一壶茶、两只杯、一本鱼谱
  { const [tx, tz] = FIXTURES.fishroom.table.at; P.push(cyl(tx, tz, y + 0.34, 0.42, 0.04, WOOD.warm, 'fishTable', { seg: 18 }), cyl(tx, tz, y + 0.32, 0.38, 0.02, WOOD.frame, 'fishTable', { seg: 18 }));

    for (let k = 0; k < 3; k++) { const q = (k / 3) * TAU; P.push(cyl(tx + Math.cos(q) * 0.28, tz + Math.sin(q) * 0.28, y, 0.022, 0.33, WOOD.dark, 'fishTable', { seg: 6 })); }

    P.push(ball(tx + 0.1, y + 0.45, tz - 0.05, 0.075, '#f4efe4', 'fishTable'), { s: 'torus', r: 0.05, t: 0.01, arc: TAU, seg: [4, 10], at: [r2(tx + 0.19), r2(y + 0.46), r2(tz - 0.05)], c: '#f4efe4', tag: 'fishTable' });

    for (const [dx, dz] of [[-0.14, 0.1], [0.02, 0.2]]) P.push(cyl(tx + dx, tz + dz, y + 0.38, 0.03, 0.05, '#f4efe4', 'fishTable', { rt: 0.04, seg: 10 }));

    P.push({ s: 'box', w: 0.26, h: 0.03, d: 0.2, at: [r2(tx - 0.18), r2(y + 0.395), r2(tz - 0.16)], rot: [0, 0.4, 0], c: '#2f5d7c', tag: 'fishTable', bev: 0.006 }); }

  // 小灯、放鱼谱的小书架
  { const [lx0, lz0] = FIXTURES.fishroom.lamp.at; P.push(cyl(lx0, lz0, y, 0.16, 0.04, '#3a3836', 'fishLamp'), cyl(lx0, lz0, y, 0.03, 1.3, '#5b4a3a', 'fishLamp', { seg: 8 }), ball(lx0, y + 1.42, lz0, 0.18, '#ffe2a6', 'fishLampGlow', { flat: true }), { s: 'torus', r: 0.18, t: 0.012, arc: TAU, seg: [4, 16], at: [lx0, r2(y + 1.42), lz0], rot: [Math.PI / 2, 0, 0], c: '#b08d57', tag: 'fishLamp' }); }

  { const [sx, sz] = FIXTURES.fishroom.shelf.at; P.push({ s: 'box', w: 1.2, h: 1.1, d: 0.3, at: [sx, r2(y + 0.55), sz], rot: [0, yawOf(115), 0], c: WOOD.mid, tag: 'fishShelf', bev: 0.012 });

 for (let k = 0; k < 8; k++) { const a2 = (115 * Math.PI) / 180, off = -0.46 + k * 0.13, [ix, iz] = polar(115, FLOOR_R[0] - 0.47); P.push({ s: 'box', w: 0.1, h: 0.3, d: 0.03, at: [r2(ix + Math.cos(a2) * off), r2(y + 0.76), r2(iz + Math.sin(a2) * off)], rot: [0, yawOf(115), 0], c: ['#2f5d7c', '#c9a227', '#4f6b3a', '#8c3b2e'][k % 4], tag: 'fishShelf' }); } }

  // 妈妈添的：靠窗的懒人垫、毯子筐、记看鱼日记的小桌和凳子、鱼谱挂图、小暖炉（塔底贴着海水，冬天冷）
  { const [px, pz] = FIXTURES.fishroom.poufs.at;

    // 12-16 添一只白的（三妹的）：东边 az≈178.5、离中心 3.75，跟橘、蓝两只、毯子筐、小灯都隔开半米上下
    for (const [dx0, dz0, c0, c1] of [[-0.02, -0.5, '#e8833a', '#f2a266'], [-0.28, 0.42, '#3f7fb0', '#6a9fc6'], [0.84, 0.28, '#e6e8ee', '#f6f7fa']]) { P.push({ s: 'cyl', rt: 0.38, rb: 0.44, h: 0.24, seg: 12, at: [r2(px + dx0), r2(y + 0.12), r2(pz + dz0)], c: c0, tag: 'pouf' }, { s: 'sphere', r: 0.38, seg: [12, 6], theta: [0, Math.PI / 2], at: [r2(px + dx0), r2(y + 0.24), r2(pz + dz0)], sc: [1, 0.55, 1], c: c1, tag: 'pouf' }); } }

  { const [bx0, bz0] = FIXTURES.fishroom.basket.at;

    P.push(cyl(bx0, bz0, y, 0.22, 0.38, '#b89a78', 'blanketBasket', { rt: 0.28, seg: 12 }), { s: 'torus', r: 0.28, t: 0.02, arc: TAU, seg: [5, 14], at: [bx0, r2(y + 0.38), bz0], rot: [Math.PI / 2, 0, 0], c: '#8c6a42', tag: 'blanketBasket' }, { s: 'sphere', r: 0.25, seg: [10, 6], at: [bx0, r2(y + 0.38), bz0], sc: [1, 0.5, 1], c: '#d9a273', tag: 'blanketBasket' }, { s: 'sphere', r: 0.15, seg: [8, 5], at: [r2(bx0 + 0.1), r2(y + 0.46), r2(bz0 - 0.06)], sc: [1, 0.5, 1], c: '#6f8a7a', tag: 'blanketBasket' }); }

  { const [tx2, tz2] = FIXTURES.fishroom.desk.at, yaw2 = yawOf(138), a2 = (138 * Math.PI) / 180, along = (off) => [r2(tx2 + Math.cos(a2) * off), r2(tz2 + Math.sin(a2) * off)], inward = (d) => [r2(tx2 - Math.sin(a2) * d), r2(tz2 + Math.cos(a2) * d)];

    P.push({ s: 'box', w: 1.15, h: 0.05, d: 0.56, at: [tx2, r2(y + 0.72), tz2], rot: [0, yaw2, 0], c: WOOD.warm, tag: 'fishDesk', bev: 0.012 });

    for (const off of [-0.5, 0.5]) { const [lx2, lz2] = along(off); P.push({ s: 'box', w: 0.05, h: 0.72, d: 0.48, at: [lx2, r2(y + 0.36), lz2], rot: [0, yaw2, 0], c: WOOD.frame, tag: 'fishDesk' }); }

    const [nx, nz] = along(-0.18), [lx3, lz3] = along(0.38), [sx2, sz2] = inward(0.68);

    P.push({ s: 'box', w: 0.34, h: 0.03, d: 0.25, at: [nx, r2(y + 0.76), nz], rot: [0, yaw2, 0], c: '#f0e8d4', tag: 'fishDesk' }, { s: 'box', w: 0.01, h: 0.032, d: 0.25, at: [nx, r2(y + 0.76), nz], rot: [0, yaw2, 0], c: '#b9a78a', tag: 'fishDesk' }, cyl(lx3, lz3, y + 0.77, 0.08, 0.02, '#3a3836', 'fishDesk'), cyl(lx3, lz3, y + 0.77, 0.012, 0.3, '#3a3836', 'fishDesk', { seg: 5 }), { s: 'cyl', rt: 0.06, rb: 0.11, h: 0.11, seg: 12, at: [lx3, r2(y + 1.1), lz3], c: '#f2dcae', flat: true, tag: 'fishDesk' });
    P.push(cyl(sx2, sz2, y + 0.42, 0.18, 0.05, '#7d6a4a', 'fishStool', { seg: 12 }), cyl(sx2, sz2, y, 0.03, 0.42, WOOD.dark, 'fishStool', { seg: 6 }), cyl(sx2, sz2, y, 0.16, 0.025, WOOD.dark, 'fishStool', { seg: 10 })); }

  { // 鱼谱挂图：墙上一张大图，画着几种常见的鱼
    const [cx3, cz3] = polar(132, r - 0.03), yaw3 = yawOf(132), a3 = (132 * Math.PI) / 180;

    P.push({ s: 'box', w: 1.1, h: 0.8, d: 0.02, at: [cx3, r2(y + 1.85), cz3], rot: [0, yaw3, 0], c: '#efe5d3', tag: 'fishChart' });

    for (let k = 0; k < 6; k++) { const off = -0.32 + (k % 3) * 0.32, up = k < 3 ? 0.17 : -0.17; P.push({ s: 'sphere', r: 0.1, seg: [8, 5], at: [r2(cx3 + Math.cos(a3) * off - Math.sin(a3) * 0.015), r2(y + 1.85 + up), r2(cz3 + Math.sin(a3) * off + Math.cos(a3) * 0.015)], rot: [0, yaw3, 0], sc: [1, 0.42, 0.12], c: ['#e3b23c', '#9fb0ba', '#d0705a', '#6f9db8', '#c9d4da', '#7d8f6a'][k], tag: 'fishChart' }); } }

  { // 小暖炉：铸铁炉身、炉门的火光、一截烟管
    const [hx, hz] = FIXTURES.fishroom.heater.at;

    P.push(cyl(hx, hz, y, 0.34, 0.06, '#3a3836', 'fishHeater', { seg: 14 }), cyl(hx, hz, y + 0.06, 0.28, 0.62, '#2f2f30', 'fishHeater', { seg: 14 }), cyl(hx, hz, y + 0.68, 0.32, 0.05, '#3a3836', 'fishHeater', { seg: 14 }), cyl(hx, hz, y + 0.73, 0.075, 4.02, '#3a3836', 'fishHeater', { seg: 8 }));
    const [fx2, fz2] = polar(12, r - 1.03);

    P.push({ s: 'box', w: 0.26, h: 0.2, d: 0.02, at: [fx2, r2(y + 0.34), fz2], rot: [0, yawOf(12), 0], c: '#ff9a3c', flat: true, tag: 'fishHeater' });

    for (let k = 0; k < 5; k++) { const [kx3, kz3] = polar(12, r - 1.05); P.push(cyl(kx3 - 0.3 + k * 0.15, kz3 + 0.32 + (k % 2) * 0.08, y, 0.045, 0.32, k % 2 ? '#6e4c2e' : '#7f5a38', 'fishHeater', { seg: 6 })); } }

  P.push(...plant(polar(78, 4.1)[0], polar(78, 4.1)[1], y, 0.75), ...plant(polar(154, 4)[0], polar(154, 4)[1], y, 0.65)); // 2026-11-10 东边那盆往后挪，给跑步机让地方
  P.push(...spiral(y, F[1], 90));
  const [dx, dz] = polar(305, r - 0.04); // 旋梯口那扇能关紧的门，贴在圆墙上
  P.push({ s: 'box', w: 1, h: 2.05, d: 0.08, at: [dx, r2(y + 1.03), dz], rot: [0, yawOf(305), 0], c: '#5b3a26', tag: 'fishroomDoor', bev: 0.015 });

  for (const yy of [0.45, 1.05, 1.65]) { const [ix, iz] = polar(305, r - 0.09); P.push({ s: 'box', w: 0.8, h: 0.4, d: 0.02, at: [ix, r2(y + yy), iz], rot: [0, yawOf(305), 0], c: '#6b4630', tag: 'fishroomDoor' }); }

  // 地上放的：一卷绳、一只旧木箱、一块看鱼记的小牌
  P.push({ s: 'torus', r: 0.26, t: 0.05, arc: TAU, seg: [6, 14], at: [2.9, r2(y + 0.05), 1.3], rot: [Math.PI / 2, 0, 0], c: '#c9b48a', tag: 'rope' }, soft(3.51, 4.21, 0.47, 1.17, y, 0.5, WOOD.mid, 'crate', 0.02), box(3.56, 4.16, 0.52, 1.12, y + 0.5, 0.02, WOOD.warm, 'crate')); // 2026-11-10 木箱和绳子挪到东边，地方给锻炼区

  return P;
}

function floor1() { // 一层：圆客厅、门厅、卫生间；北边储物、北走廊、洗衣；东边厨房、老爹的屋
  const y = F[1], R = FLOOR_R[1], plaster = '#efe5d3', wood = '#b98a5e', line = '#9b7350', tile = '#d9d4cb', tileLine = '#bcb6aa';
  const P = [...roundFloor(WP.FLOOR_R[1], y, wood, line), ...ringParts(1, y, plaster)];

  for (const w of WP.WALLS[1]) P.push(...wallParts(w, y));

  // 塔到翼房、厨房之间的墙厚那一截地面
  P.push(box(-0.7, 0.7, WP.WING.z1 - 0.02, -WP.FLOOR_R[1] + 0.05, y - 0.12, 0.12, '#8a7a64', 'floor'));

  // ── 壁炉：一圈石头围着火，暖柱从这儿竖着上去 ──
  P.push(cyl(0, 0, y, 1.25, 0.08, '#7b746b', 'fireplace', { seg: 24 }), cyl(0, 0, y + 0.08, 1.02, 0.03, '#3d3a37', 'fireplace', { seg: 24 }));

  for (let i = 0; i < 16; i++) { const [x, z] = polar(i * 22.5, 0.98); P.push({ s: 'rock', r: 1, sc: [0.24, 0.24, 0.24], at: [x, r2(y + 0.24), z], seed: 100 + i, rough: 0.16, detail: 1, c: i % 3 ? '#8a8278' : '#9b9388', tag: 'fireplace' }); }

  for (const [a, l] of [[30, 0.8], [110, 0.86], [200, 0.76]]) P.push({ s: 'cyl', rt: 0.07, rb: 0.08, h: l, seg: 7, at: [r2(Math.sin(a) * 0.1), r2(y + 0.17), r2(Math.cos(a) * 0.1)], rot: [0, r2((a * Math.PI) / 180), Math.PI / 2], c: '#5a3d28', tag: 'fireLogs' });

  P.push({ s: 'cone', r: 0.42, h: 0.72, seg: 8, at: [0, r2(y + 0.5), 0], c: '#ff9a3c', flat: true, tag: 'fire' }, { s: 'cone', r: 0.26, h: 0.56, seg: 7, at: [0.1, r2(y + 0.44), 0.06], c: '#ffd25a', flat: true, tag: 'fire' }, { s: 'cone', r: 0.15, h: 0.34, seg: 6, at: [-0.14, r2(y + 0.36), -0.05], c: '#fff0b0', flat: true, tag: 'fire' });
  P.push({ s: 'cyl', rt: 0.55, rb: 1.05, h: 0.5, seg: 16, at: [0, r2(y + 1.55), 0], c: '#9a8f84', tag: 'warmColumn' }, cyl(0, 0, y + 1.8, 0.55, F[3] - y, '#9a8f84', 'warmColumn', { seg: 16 }));

  for (let k = 0; k < 4; k++) P.push({ s: 'torus', r: 0.56, t: 0.02, arc: TAU, seg: [3, 20], at: [0, r2(y + 2.1 + k * 0.28), 0], rot: [Math.PI / 2, 0, 0], c: '#857a70', tag: 'warmColumn' });

  // 柴筐、火钳
  { const [bx, bz] = polar(70, 1.65); P.push(cyl(bx, bz, y, 0.3, 0.34, '#8c6a42', 'firewood', { rt: 0.36, seg: 12 }));

 for (let i = 0; i < 6; i++) P.push({ s: 'cyl', rt: 0.05, rb: 0.05, h: 0.6, seg: 6, at: [r2(bx - 0.14 + (i % 3) * 0.14), r2(y + 0.38 + Math.floor(i / 3) * 0.1), r2(bz)], rot: [Math.PI / 2, 0, 0.2], c: i % 2 ? '#6e4c2e' : '#7f5a38', tag: 'firewood' }); }

  { const [tx, tz] = polar(100, 1.5); P.push(cyl(tx, tz, y, 0.08, 0.02, '#2b2a2a', 'poker', { seg: 8 }), cyl(tx, tz, y, 0.012, 0.75, '#2b2a2a', 'poker', { seg: 5 })); }

  const CUSHIONS = ['#d98a4e', '#5a86b0', '#ece9e2', '#d98a4e', '#5a86b0', '#ece9e2', '#d98a4e', '#5a86b0']; // 橘、蓝、白（三妹）各一份；当中 235.5 橘 / 246 蓝 / 256.5 白 是三人各自那只（plan-design.js SEATS）
  const RUG_YAW = -(61 * Math.PI) / 180; // 地毯跟着矮桌一起转到西边
  // ── 火西边一张弧形矮桌（喝茶的地方），一圈坐垫（12-16 老大：原来在火南边，一进门就踩在坐垫上，整套绕火转到西边；坐垫添了两只白的，三妹的）──
  P.push(arc(2.1, 2.62, 196, 286, y + 0.34, 0.05, WOOD.warm, 'arcTable', { seg: 16 }), arc(2.15, 2.57, 196, 286, y + 0.31, 0.03, WOOD.frame, 'arcTable', { seg: 16 }));

  for (const az of [202, 228, 254, 280]) { const [x, z] = polar(az, 2.36); P.push(cyl(x, z, y, 0.035, 0.31, WOOD.dark, 'arcTable', { seg: 6 })); }

  P.push({ s: 'cyl', rt: 3.25, rb: 3.25, h: 0.012, seg: 40, at: [-1.006, r2(y + 0.006), 0.558], rot: [0, RUG_YAW, 0], c: '#a1503f', tag: 'rug', sc: [1, 1, 0.68] }, { s: 'cyl', rt: 3.05, rb: 3.05, h: 0.012, seg: 40, at: [-1.006, r2(y + 0.012), 0.558], rot: [0, RUG_YAW, 0], c: '#c9a26b', tag: 'rug', sc: [1, 1, 0.66] }, { s: 'cyl', rt: 2.85, rb: 2.85, h: 0.012, seg: 40, at: [-1.006, r2(y + 0.018), 0.558], rot: [0, RUG_YAW, 0], c: '#8c3b2e', tag: 'rug', sc: [1, 1, 0.64] });

  for (const [i, c] of CUSHIONS.entries()) { const az = 204 + i * 10.5, [x, z] = polar(az, 3.02); /* 最北那只别碰旋梯脚 */ P.push({ s: 'box', w: 0.5, h: 0.11, d: 0.5, at: [x, r2(y + 0.075), z], rot: [0, yawOf(az), 0], c, tag: 'cushion', bev: 0.05 }); }

  // 桌上一把小茶壶、两只杯、一碟
  { const [tx, tz] = polar(241, 2.36); P.push(ball(tx, y + 0.45, tz, 0.075, '#f4efe4', 'teaOnTable'), { s: 'torus', r: 0.05, t: 0.01, arc: TAU, seg: [4, 10], at: [r2(tx + 0.09), r2(y + 0.46), tz], c: '#f4efe4', tag: 'teaOnTable' });

 for (const az of [233, 249]) { const [cx, cz] = polar(az, 2.36); P.push(cyl(cx, cz, y + 0.39, 0.03, 0.05, '#f4efe4', 'teaOnTable', { rt: 0.04, seg: 10 })); } }

  // ── 靠墙的：扶手椅、落地灯、矮柜、花、画 ──
  { const [ax, az0] = FIXTURES.living.armchair.at; P.push(soft(ax - 0.42, ax + 0.42, az0 - 0.42, az0 + 0.42, y + 0.12, 0.3, '#7d8f6a', 'armchair', 0.05), soft(ax + 0.28, ax + 0.48, az0 - 0.44, az0 + 0.44, y + 0.12, 0.72, '#6e7f5d', 'armchair', 0.05), soft(ax - 0.44, ax + 0.32, az0 - 0.5, az0 - 0.34, y + 0.12, 0.48, '#6e7f5d', 'armchair', 0.05), soft(ax - 0.44, ax + 0.32, az0 + 0.34, az0 + 0.5, y + 0.12, 0.48, '#6e7f5d', 'armchair', 0.05), soft(ax - 0.36, ax + 0.26, az0 - 0.32, az0 + 0.32, y + 0.42, 0.1, '#8a9c76', 'armchair', 0.04));

 for (const [dx, dz] of [[-0.36, -0.36], [0.36, -0.36], [-0.36, 0.36], [0.36, 0.36]]) P.push(cyl(ax + dx, az0 + dz, y, 0.03, 0.12, WOOD.dark, 'armchair', { seg: 6 }));

 P.push(...floorLamp(ax + 0.5, az0 - 0.85, y)); }

  { const [sx, sz] = FIXTURES.living.sideboard.at; const yaw = yawOf(SIDEBOARD_AZ); P.push({ s: 'box', w: 1.8, h: 0.8, d: 0.44, at: [sx, r2(y + 0.42), sz], rot: [0, yaw, 0], c: WOOD.warm, tag: 'sideboard', bev: 0.015 }, { s: 'box', w: 1.86, h: 0.04, d: 0.5, at: [sx, r2(y + 0.84), sz], rot: [0, yaw, 0], c: WOOD.mid, tag: 'sideboard' }); P.push(ball(sx, y + 1, sz, 0.14, '#3f6f8f', 'sideboard'), cyl(sx + 0.4, sz + 0.25, y + 0.86, 0.06, 0.2, '#c9a227', 'sideboard', { seg: 8 })); }

  P.push(...plant(polar(30, R - 0.5)[0], polar(30, R - 0.5)[1], y, 1.2), ...plant(polar(225, R - 0.45)[0], polar(225, R - 0.45)[1], y, 1.05));

  // 北边那面整墙上的画
  for (const [az, w, h, c] of [[-28, 0.7, 0.5, '#6f9db8'], [22, 0.5, 0.7, '#d0a26b']]) { const [x, z] = polar(az, R - 0.03); P.push({ s: 'box', w, h, d: 0.03, at: [x, r2(y + 1.7), z], rot: [0, yawOf(az), 0], c: WOOD.dark, tag: 'picture' }); const [ix, iz] = polar(az, R - 0.05); P.push({ s: 'box', w: w - 0.08, h: h - 0.08, d: 0.01, at: [ix, r2(y + 1.7), iz], rot: [0, yawOf(az), 0], c, tag: 'picture' }); }

  // 西窗挂厚帘子（拉开着）
  for (const k of [-1, 1]) { const [x, z] = polar(270 + k * 16.5, R - 0.14);

 for (let i = 0; i < 3; i++) P.push(box(x - 0.05 + i * 0.03, x + 0 + i * 0.03, z - 0.2 + i * 0.13, z - 0.08 + i * 0.13, y + 0.1, 2.3, i % 2 ? '#7a2f2a' : '#8a3a33', 'curtain')); }

  P.push(...spiral(y, F[2], 200));

  // ── 门厅 ──
  P.push(...tileFloor(WP.HALL, y + 0.004, tile, tileLine, 0.5));
  { const { x0, x1, z0 } = HALL; P.push(soft(x0 + 0.08, x0 + 0.48, z0 + 0.25, z0 + 1.55, y, 1.1, WOOD.mid, 'shoeCabinet', 0.012));

 for (let i = 0; i < 3; i++) P.push(box(x0 + 0.48, x0 + 0.49, z0 + 0.3 + i * 0.42, z0 + 0.68 + i * 0.42, y + 0.15, 0.85, WOOD.warm, 'shoeCabinet'), ball(x0 + 0.5, y + 0.8, z0 + 0.49 + i * 0.42, 0.018, '#b08d57', 'shoeCabinet'));

 P.push(cyl(x1 - 0.3, z0 + 0.35, y, 0.17, 0.6, '#3f6f8f', 'umbrellaStand', { seg: 12, open: false }));

 for (const [dx, c] of [[-0.05, '#d04a35'], [0.06, '#2f5d7c'], [0, '#26282c'], [0.11, '#c9d4da'], [-0.1, '#f4f1ec']]) P.push({ s: 'cyl', rt: 0.012, rb: 0.012, h: 0.92, seg: 5, at: [r2(x1 - 0.3 + dx), r2(y + 0.66), r2(z0 + 0.35)], rot: [0.08, 0, dx], c, tag: 'umbrellaStand' }); for (let i = 0; i < 5; i++) P.push(ball(x1 - 0.1, y + 1.12, z0 + 0.45 + i * 0.25, 0.03, '#3a3836', 'coatHooks'));

 P.push(soft(x1 - 0.16, x1 - 0.1, z0 + 0.4, z0 + 0.72, y + 0.42, 0.68, '#7a8ea3', 'coatHooks', 0.02), soft(x1 - 0.16, x1 - 0.1, z0 + 0.92, z0 + 1.22, y + 0.5, 0.6, '#b4574a', 'coatHooks', 0.02), soft(x1 - 0.17, x1 - 0.1, z0 + 1.3, z0 + 1.5, y + 0.32, 0.78, '#e2b93b', 'raincoat', 0.02), soft(x1 - 0.23, x1 - 0.17, z0 + 0.44, z0 + 0.7, y + 0.32, 0.78, '#3f7fb0', 'raincoat', 0.02), soft(x1 - 0.23, x1 - 0.17, z0 + 0.95, z0 + 1.2, y + 0.32, 0.78, '#f1eef6', 'raincoat', 0.02), ...rugRect(-0.7, 0.7, z0 + 0.2, z0 + 1.2, y + 0.01, '#8a6a4a', '#5b4631')); }

  // ── 卫生间 ──
  P.push(...tileFloor(WP.WC, y + 0.004, '#cfdde3', '#aebfc7', 0.3));
  { const tz = WC.z1 - 0.1; P.push(soft(2.92, 3.38, tz - 0.17, tz + 0.02, y + 0.45, 0.42, '#ffffff', 'toilet', 0.03), soft(2.9, 3.4, tz - 0.2, tz + 0.03, y + 0.86, 0.04, '#f0efe9', 'toilet', 0.012), cyl(3.15, tz - 0.42, y, 0.17, 0.4, '#ffffff', 'toilet', { rt: 0.21, seg: 14 }), { s: 'cyl', rt: 0.23, rb: 0.23, h: 0.035, seg: 16, at: [3.15, r2(y + 0.42), r2(tz - 0.44)], sc: [1, 1, 1.22], c: '#f2f1ec', tag: 'toilet' }, ball(3.33, y + 0.82, tz - 0.19, 0.015, '#b0b6bc', 'toilet')); }

  P.push(soft(1.72, 2.26, 2.72, 3.38, y, 0.84, '#d7cfbf', 'washbasin', 0.012), box(1.7, 2.28, 2.7, 3.4, y + 0.84, 0.03, '#ece7dc', 'washbasin'), { s: 'cyl', rt: 0.2, rb: 0.13, h: 0.09, seg: 16, at: [2.02, r2(y + 0.85), 3.05], c: '#ffffff', tag: 'washbasin' }, cyl(1.8, 3.05, y + 0.87, 0.015, 0.16, '#b0b6bc', 'washbasin', { seg: 6 }), box(1.8, 1.98, 3.04, 3.06, y + 1.02, 0.02, '#b0b6bc', 'washbasin'));
  P.push(box(1.69, 1.8, 2.75, 3.35, y + 1.3, 0.62, '#bcd0d9', 'wcCabinet'), box(1.8, 1.803, 2.8, 3.3, y + 1.35, 0.52, '#e6f1f6', 'wcCabinet', { flat: true }));
  P.push(box(2.48, 2.74, 3.96, 4.02, y + 0.66, 0.04, '#9aa3ab', 'wcPaper'));
  P.push(...rugRect(2.05, 2.75, 3.1, 3.55, y + 0.008, '#7fa8b8', '#5f8798'));
  // 2026-11-08 老大：一层也要能洗澡，干湿分离：西边马桶、洗手（干），东边扩出来一间玻璃淋浴房，外头一小块更衣的地方
  P.push(...wcExtFloor(y + 0.004, '#cfdde3', '#aebfc7'));
  { const s = WC_SHOWER, doorA = 3.95, doorB = 4.55;

    P.push(...showerStall(s, y, ['n', 4.5], [[s.x0, s.z1, doorA, s.z1], [doorB, s.z1, s.x1, s.z1], [s.x1, s.z0, s.x1, s.z1]], 'wcShower'));
    P.push(box(3.7, 4.3, s.z0 - 0.02, s.z0 + 0.12, y + 1.1, 0.04, '#b79a72', 'wcShowerShelf'), ...rugRect(3.7, 4.3, 2.62, 3.3, y + 0.008, '#7fa8b8', '#5f8798'));
    P.push(radial(128, R - 0.07, y + 1.25, 0.86, 0.025, 0.025, '#b08d57', 'wcTowel'));

    for (const az of [122.8, 133.2]) P.push(radial(az, R - 0.04, y + 1.22, 0.03, 0.08, 0.07, '#b08d57', 'wcTowel')); }

  // ── 北边翼房一层 ──
  P.push(...plankFloor(WP.WING, y, '#a8a197', '#8f887e'), ...annexFloor(WP.ANNEX.x0, WP.ANNEX.x1, WP.ANNEX.z0, 1, y, '#a8a197', '#8f887e'));
  { const s = STORAGE, cols = ['#e7dccb', '#c9b48a', '#8b8f96'], tags = ['quilts', 'scoreBoxes', 'spareParts'];

    for (let i = 0; i < 3; i++) { const [fx, fz] = [FIXTURES.storage[tags[i]].at[0], FIXTURES.storage[tags[i]].at[1]]; const h = 0.5 + i * 0.2;

      for (let k = 0; k < 2 + i; k++) P.push(soft(fx - 0.42 + k * 0.02, fx + 0.42 - k * 0.02, fz - 0.6, fz + 0.6, y + k * h, h - 0.02, k % 2 ? cols[i] : (i === 0 ? '#d8cdb7' : cols[i]), tags[i], i === 0 ? 0.06 : 0.015)); }

    P.push(...shelfUnit(s.x1 - 0.55, s.x1 - 0.1, -11.7, -9.2, y, 2, 4, WOOD.mid, 'shelf', 3, false));

    for (let i = 0; i < 4; i++) for (let k = 0; k < 5; k++) P.push(soft(s.x1 - 0.5, s.x1 - 0.14, -11.6 + k * 0.45, -11.25 + k * 0.45, y + 0.09 + i * 0.475, 0.3, ['#c9b48a', '#a58a62', '#8b8f96', '#7a5434'][(i + k) % 4], 'shelf', 0.01));

    P.push(soft(s.x1 - 0.55, s.x1 - 0.1, -8.85, -7.7, y, 0.9, WOOD.warm, 'storageShelf', 0.012), box(s.x1 - 0.57, s.x1 - 0.08, -8.87, -7.68, y + 0.9, 0.03, WOOD.mid, 'storageShelf'));
    // 药箱：白箱红十字
    P.push(soft(s.x1 - 0.5, s.x1 - 0.14, -8.7, -8.25, y + 0.93, 0.24, '#f4f4f0', 'medBox', 0.015), box(s.x1 - 0.34, s.x1 - 0.3, -8.6, -8.35, y + 1.17, 0.005, '#d23b3b', 'medBox'), box(s.x1 - 0.42, s.x1 - 0.22, -8.5, -8.45, y + 1.17, 0.005, '#d23b3b', 'medBox')); }

  // 直楼梯：两跑掉头。从南往北上半层，平台掉头，往南上到二层走廊
  { const nh = NORTH_HALL, steps = 9, mid = y + (F[2] - y) / 2, run = 2.8, zs = STAIR_TOP_Z, zt = zs - run, wStep = 1.45, c = '#8a6a48';

    for (let i = 0; i < steps; i++) { const t = (i + 1) / steps; P.push(box(nh.x1 - 0.12 - wStep, nh.x1 - 0.12, zs - t * run, zs - ((i) / steps) * run, y, r2((mid - y) * t), i % 2 ? c : '#94734f', 'straightStair'), box(nh.x0 + 0.12, nh.x0 + 0.12 + wStep, zt + (i / steps) * run, zt + t * run, mid, r2((F[2] - mid) * t), i % 2 ? c : '#94734f', 'straightStair')); }

    P.push(box(nh.x0 + 0.12, nh.x1 - 0.12, WING.z0 + 0.1, zt, y, r2(mid - y), '#7a5c3e', 'straightStair'));
    // 楼梯扶手
    const rail1 = [[nh.x1 - 0.12 - wStep, y + 1.02, zs], [nh.x1 - 0.12 - wStep, mid + 1.02, zt]];

    P.push({ s: 'tube', pts: rail1, r: [0.025], seg: [4, 5], c: WOOD.mid, tag: 'stairRail' });

    for (let i = 0; i <= 3; i++) { const t = i / 3; P.push(cyl(nh.x1 - 0.12 - wStep, zs + (zt - zs) * t, y + (mid - y) * t, 0.018, 1.02, '#3a3836', 'stairRail', { seg: 5 })); } }

  // 洗衣间
  { const l = LAUNDRY, wx0 = l.x1 - 0.75, wx1 = l.x1 - 0.08, wz0 = WING.z0 + 0.1, wz1 = wz0 + 0.68;

    P.push(soft(wx0, wx1, wz0, wz1, y, 0.86, '#f2f2f0', 'washer', 0.03), box(wx0 + 0.04, wx1 - 0.04, wz1, wz1 + 0.005, y + 0.72, 0.1, '#c7ccd1', 'washer'), { s: 'cyl', rt: 0.24, rb: 0.24, h: 0.03, seg: 20, at: [r2((wx0 + wx1) / 2), r2(y + 0.4), r2(wz1 + 0.012)], rot: [Math.PI / 2, 0, 0], c: '#30343f', tag: 'washer' }, { s: 'torus', r: 0.25, t: 0.02, arc: TAU, seg: [6, 20], at: [r2((wx0 + wx1) / 2), r2(y + 0.4), r2(wz1 + 0.025)], c: '#aab1b8', tag: 'washer' });
    P.push(box(l.x1 - 1.25, l.x1 - 0.09, WING.z0 + 0.09, WING.z0 + 0.37, y + 1.35, 0.04, WOOD.mid, 'laundryShelf'));

    for (const lx of [l.x1 - 1.15, l.x1 - 0.16]) P.push(box(lx - 0.015, lx + 0.015, WING.z0 + 0.09, WING.z0 + 0.33, y + 1.2, 0.15, WOOD.dark, 'laundryShelf'));

    const [ix, iz] = FIXTURES.laundry.ironing.at;

    P.push({ s: 'box', w: 1.35, h: 0.03, d: 0.38, at: [ix, r2(y + 0.88), iz], rot: [0, 0.3, 0], c: '#cfc6b8', tag: 'ironingBoard', bev: 0.012 }, { s: 'box', w: 0.04, h: 0.95, d: 0.04, at: [r2(ix - 0.3), r2(y + 0.42), iz], rot: [0, 0.3, 0.45], c: '#7d858c', tag: 'ironingBoard' }, { s: 'box', w: 0.04, h: 0.95, d: 0.04, at: [r2(ix + 0.3), r2(y + 0.42), iz], rot: [0, 0.3, -0.45], c: '#7d858c', tag: 'ironingBoard' });
    P.push(soft(ix - 0.1, ix + 0.08, iz - 0.06, iz + 0.06, y + 0.91, 0.08, '#d9dde0', 'ironingBoard', 0.02), box(l.x0 + 0.25, l.x0 + 0.95, WING.z0 + 0.5, WING.z0 + 1, y, 0.75, '#b7c0c7', 'laundrySink')); }

  // 2026-11-08 红线那块：东墙根两摞「洗衣机 + 烘干机」，门朝西；中间往北一片是晾衣区（架子、一排晾衣杆、除湿机）
  { const x0 = 4.45, x1 = 5.12, drum = (tag, yy, z, c) => [{ s: 'cyl', rt: 0.24, rb: 0.24, h: 0.03, seg: 20, at: [r2(x0 - 0.012), r2(yy), r2(z)], rot: [0, 0, Math.PI / 2], c, tag }, { s: 'torus', r: 0.25, t: 0.02, arc: TAU, seg: [6, 20], at: [r2(x0 - 0.025), r2(yy), r2(z)], rot: [0, Math.PI / 2, 0], c: '#aab1b8', tag }];

    for (const z0 of [-5.62, -4.93]) { const z1 = z0 + 0.67, mid = (z0 + z1) / 2;

      P.push(soft(x0, x1, z0, z1, y, 0.86, '#f2f2f0', 'washer', 0.03), box(x0 - 0.005, x0, z0 + 0.04, z1 - 0.04, y + 0.72, 0.1, '#c7ccd1', 'washer'), ...drum('washer', y + 0.4, mid, '#30343f'));
      P.push(soft(x0, x1, z0, z1, y + 0.87, 0.8, '#e1e5e8', 'dryer', 0.03), box(x0 - 0.005, x0, z0 + 0.04, z1 - 0.04, y + 1.54, 0.09, '#b7bec5', 'dryer'), ...drum('dryer', y + 1.22, mid, '#59616b')); }

    P.push(box(4.75, x1, -5.62, -4.26, y + 1.76, 0.04, WOOD.mid, 'dryerShelf'));

    for (const z of [-5.55, -4.33]) P.push(box(4.75, x1, z - 0.015, z + 0.015, y + 1.68, 0.08, WOOD.dark, 'dryerShelf'));

    const steel = '#b0b6bc', top = y + 2.05;

    for (const [px, pz] of [[2.3, -6.05], [2.3, -5.45], [3.9, -6.05], [3.9, -4.6], [2.75, -5.15], [3.4, -4.75]]) P.push(cyl(px, pz, y, 0.022, 2.05, steel, 'dryLine', { seg: 6 }), cyl(px, pz, y, 0.1, 0.02, '#8a9199', 'dryLine', { seg: 10 }));

    P.push(box(3.88, 3.92, -6.05, -4.6, top, 0.04, steel, 'dryLine'), box(2.28, 2.32, -6.05, -5.45, top, 0.04, steel, 'dryLine'));

    for (const [xa, z] of [[2.3, -5.95], [2.3, -5.55], [2.75, -5.15], [3.4, -4.75]]) P.push({ s: 'cyl', rt: 0.012, rb: 0.012, h: r2(3.9 - xa), seg: 5, at: [r2((xa + 3.9) / 2), r2(top + 0.02), z], rot: [0, 0, Math.PI / 2], c: steel, tag: 'dryLine' });
    for (const [a, b, z, h, c] of [[2.5, 3.05, -5.95, 0.85, '#e8e1d2'], [3.2, 3.75, -5.95, 0.7, '#b7cbd8'], [2.5, 2.95, -5.55, 0.62, '#e8a06a'], [3.1, 3.75, -5.55, 0.92, '#f3efe6'], [2.95, 3.7, -5.15, 0.55, '#7fa8c8'], [3.5, 3.8, -4.75, 0.6, '#d9c7ad']]) P.push(box(a, b, z - 0.012, z + 0.012, top - h, h, c, 'dryLine'));

    P.push(...rugRect(2.45, 3.8, -6.02, -5.45, y + 0.004, '#9aa3ab', '#7d858c'));
    const [hx, hz] = FIXTURES.laundry.dehumidifier.at;

    P.push(soft(hx - 0.13, hx + 0.13, hz - 0.11, hz + 0.11, y, 0.55, '#eef0f1', 'dehumidifier', 0.03), box(hx - 0.09, hx + 0.09, hz + 0.11, hz + 0.114, y + 0.34, 0.14, '#9aa3ab', 'dehumidifier')); }

  // ── 东边厨房 ──
  P.push(...tileFloor(WP.KITCHEN, y, tile, tileLine, 0.45));
  { const K = KITCHEN, D = OWNER_DOOR, cx0 = K.x1 - 0.66, ex = K.x1 - 0.09, top = y + 0.9;
    // 2026-11-30 老大：智能厨房，东墙那排重新排过（北→南）：对开门大冰箱、水槽（台下北边处理器柜、南边洗碗机）、90 厘米的灶（还在东窗底下，后沿嵌升降油烟机）、灶边一段备餐台、老爹屋的门
    const R = KROW, fr = FIXTURES.kitchen.fridge.at[1], sz = FIXTURES.kitchen.sink.at[1], fx0 = r2(K.x1 - 0.73);

    // 对开门大冰箱：宽 95 厘米、高 1.8 米、深 64 厘米（比台面往外多出一点），左右两扇门，屏嵌在左边那扇上
    P.push(soft(fx0, ex, R.fridge[0], R.fridge[1], y, 1.8, '#dfe3e6', 'fridge', 0.03), box(fx0 - 0.004, fx0, fr - 0.003, fr + 0.003, y + 0.06, 1.7, '#7d858c', 'fridge'), box(fx0 - 0.003, fx0, R.fridge[0] + 0.02, R.fridge[1] - 0.02, y, 0.06, '#5f666c', 'fridge'));

    for (const s of [-1, 1]) P.push(box(fx0 - 0.035, fx0 - 0.005, fr + s * 0.025 - 0.0125, fr + s * 0.025 + 0.0125, y + 0.7, 0.75, '#9aa3ab', 'fridge'));

    P.push(...fridgeScreenParts(fx0, fr, y));
    // 水槽案：50 厘米的单槽在北半截（台下是处理器和水管的柜子），南半截台下嵌洗碗机
    P.push(soft(cx0, ex, R.sink[0], R.sink[1], y, 0.87, '#c9b9a0', 'sink', 0.012), box(cx0 - 0.02, ex, R.sink[0], R.sink[1], y + 0.87, 0.03, '#e7dfd0', 'sink'), box(cx0 + 0.1, ex - 0.08, R.basin[0], R.basin[1], y + 0.86, 0.045, '#8e979f', 'sink'), cyl(ex - 0.05, sz, top, 0.016, 0.26, '#b0b6bc', 'sink', { seg: 6 }), box(ex - 0.26, ex - 0.04, sz - 0.01, sz + 0.01, top + 0.25, 0.02, '#b0b6bc', 'sink'));
    P.push(box(cx0 - 0.005, cx0, R.sink[0] + 0.02, DW.z0 - 0.025, y + 0.1, 0.68, '#b5a48a', 'sink'));
    P.push(...disposerParts(cx0, ex, top, sz), ...dishwasherParts(cx0, y));

    // 灶台：靠东墙、在东窗底下（90 厘米四眼灶，前后两排）；后沿腾出来嵌升降油烟机
    P.push(soft(cx0, ex, R.stove[0], R.stove[1], y, 0.87, '#5f5a55', 'stove', 0.012), box(cx0 - 0.02, ex, R.stove[0] - 0.02, R.stove[1] + 0.02, y + 0.87, 0.03, '#3d3a37', 'stove'));

    for (const [dx, dz] of [[0.15, -0.22], [0.15, 0.22], [0.37, -0.22], [0.37, 0.22]]) P.push(cyl(cx0 + dx, dz, top, 0.1, 0.018, '#1f1f1f', 'stove', { seg: 14 }), { s: 'torus', r: 0.075, t: 0.008, arc: TAU, seg: [3, 12], at: [r2(cx0 + dx), r2(top + 0.02), dz], rot: [Math.PI / 2, 0, 0], c: '#6a6560', tag: 'stove' });

    P.push(box(cx0 - 0.03, cx0, -0.37, 0.37, y + 0.3, 0.42, '#3a3836', 'stoveFront'), box(cx0 - 0.05, cx0 - 0.03, -0.3, 0.3, y + 0.66, 0.02, '#b0b6bc', 'stoveFront'));

    for (const dz of [-0.3, -0.1, 0.1, 0.3]) P.push(cyl(cx0 - 0.02, dz, y + 0.8, 0.02, 0.03, '#d0d0d0', 'stoveFront', { seg: 8, rot: [0, 0, Math.PI / 2] }));

    P.push(cyl(cx0 + 0.15, -0.22, top + 0.02, 0.095, 0.13, '#2f2f30', 'stove', { seg: 14, open: false }), cyl(cx0 + 0.37, 0.22, top + 0.02, 0.1, 0.2, '#b23a2c', 'stove', { seg: 12 }), ball(cx0 + 0.37, top + 0.24, 0.22, 0.02, '#2b2a2a', 'stove'));
    P.push(...hoodParts(ex, top));
    // 灶边到老大屋门之间的备餐台
    P.push(soft(cx0, ex, R.prep[0], D.z0 - 0.02, y, 0.87, '#c9b9a0', 'counter', 0.012), box(cx0 - 0.02, ex, R.prep[0], D.z0 - 0.02, y + 0.87, 0.03, '#e7dfd0', 'counter'));
    // 墙上挂的：锅铲勺、一排调料
    // 2026-11-30 老大：挂锅错位了——横杆横穿东窗、锅还挂在杆子北边半米。东墙北头是对开门冰箱、中间是东窗、南头是老爹屋门，
    // 窗和门之间那段整墙正好在灶边备餐台上头（南墙在 3D 里是切矮的那面，挂上去像飘着），横杆挪到这儿，挂三口锅
    P.push(box(ex - 0.02, ex, 0.5, 1.0, y + 1.75, 0.02, '#8e979f', 'hooks'));
    // 案台靠南墙，东墙南头留给门
    const c0 = 8.15, c1 = K.x1 - 0.09;

    P.push(soft(c0, c1, D.z1 + 0.04, K.z1 - 0.1, y, 0.87, '#c9b9a0', 'counter', 0.012), box(c0 - 0.02, c1, D.z1 + 0.02, K.z1 - 0.09, y + 0.87, 0.03, '#e7dfd0', 'counter'));

    for (let i = 0; i < 4; i++) P.push(box(c0 + 0.08 + i * 0.6, c0 + 0.62 + i * 0.6, D.z1 + 0.035, D.z1 + 0.04, y + 0.1, 0.68, '#b5a48a', 'counter'), ball(c0 + 0.35 + i * 0.6, y + 0.72, D.z1 + 0.03, 0.016, '#b08d57', 'counter'));

    P.push(soft(9.05, 9.5, D.z1 + 0.12, D.z1 + 0.42, top + 0.02, 0.03, '#b98a5e', 'counter', 0.008), ...plant(10.2, 2.28, top + 0.03, 0.55, 'herb'));
    // 长桌
    const [tx, tz] = FIXTURES.kitchen.longTable.at, tl = 1.7, tw = 0.6;

    P.push(soft(tx - tw, tx + tw, tz - tl, tz + tl, y + 0.72, 0.06, '#8a6040', 'longTable', 0.012));

    for (let i = -1; i <= 1; i++) P.push(box(tx - tw + 0.02, tx + tw - 0.02, tz + i * 1.1 - 0.003, tz + i * 1.1 + 0.003, y + 0.78, 0.001, '#6b4a30', 'longTable'));
    for (const [dx, dz] of [[-tw + 0.1, -tl + 0.1], [tw - 0.1, -tl + 0.1], [-tw + 0.1, tl - 0.1], [tw - 0.1, tl - 0.1]]) P.push(box(tx + dx - 0.05, tx + dx + 0.05, tz + dz - 0.05, tz + dz + 0.05, y, 0.72, '#6b4a30', 'longTable'));

    P.push(box(tx - tw + 0.1, tx + tw - 0.1, tz - 0.03, tz + 0.03, y + 0.2, 0.05, '#6b4a30', 'longTable'), box(tx - 0.03, tx + 0.03, tz - tl + 0.1, tz + tl - 0.1, y + 0.2, 0.05, '#6b4a30', 'longTable'));

    for (const dx of [-1, 1]) { P.push(soft(tx + dx * 0.92 - 0.17, tx + dx * 0.92 + 0.17, tz - 1.4, tz + 1.4, y + 0.42, 0.05, '#7a5434', 'bench', 0.012));

 for (const dz of [-1.2, 1.2]) P.push(box(tx + dx * 0.92 - 0.14, tx + dx * 0.92 + 0.14, tz + dz - 0.03, tz + dz + 0.03, y, 0.42, '#6b4a30', 'bench')); }

    P.push(cyl(tx, tz + 0.2, y + 0.78, 0.09, 0.18, '#f2ece0', 'longTableDeco', { rt: 0.06, seg: 12 }), ball(tx - 0.03, y + 1.05, tz + 0.2, 0.06, '#d97b6c', 'longTableDeco'), ball(tx + 0.05, y + 1.04, tz + 0.22, 0.05, '#e8c75a', 'longTableDeco'), cyl(tx + 0.1, tz - 0.9, y + 0.78, 0.15, 0.015, '#f4efe4', 'longTableDeco', { seg: 16 }));
    // 米缸、茶柜
    const [rx, rz] = FIXTURES.kitchen.riceJar.at;

    P.push({ s: 'lathe', pts: [[0, y], [0.24, y], [0.33, y + 0.3], [0.3, y + 0.6], [0.2, y + 0.68]], seg: 16, at: [rx, 0, rz], c: '#7d5b45', tag: 'riceJar' }, cyl(rx, rz, y + 0.68, 0.23, 0.04, WOOD.warm, 'riceJar', { seg: 16 }), ball(rx, y + 0.75, rz, 0.035, WOOD.dark, 'riceJar'));
    const [cabx] = FIXTURES.kitchen.teaCabinet.at, cz0 = K.z0 + 0.1, cz1 = K.z0 + 0.6, cx1 = cabx - 0.8, cx2 = cabx + 0.8;

    P.push(soft(cx1, cx2, cz0, cz1, y, 0.9, '#9b6b43', 'teaCabinet', 0.012), box(cx1 - 0.03, cx2 + 0.03, cz0, cz1 + 0.04, y + 0.9, 0.04, WOOD.mid, 'teaCabinet'));

    for (let i = 0; i < 3; i++) { P.push(box(cx1 + 0.06 + i * 0.52, cx1 + 0.52 + i * 0.52, cz1, cz1 + 0.006, y + 0.08, 0.76, WOOD.warm, 'teaCabinet'), ball(cx1 + 0.29 + i * 0.52, y + 0.55, cz1 + 0.02, 0.016, '#b08d57', 'teaCabinet')); }

    P.push(box(cx1, cx2, cz0, cz0 + 0.04, y + 0.94, 1.1, '#8a6040', 'teaCabinet'), box(cx1, cx2, cz0, cz0 + 0.28, y + 1.42, 0.03, WOOD.mid, 'teaCabinet'), box(cx1, cx2, cz0, cz0 + 0.28, y + 2.02, 0.03, WOOD.mid, 'teaCabinet'));

    for (let i = 0; i < 5; i++) P.push(cyl(cx1 + 0.22 + i * 0.28, cz0 + 0.14, y + 1.45, 0.07, 0.17, ['#c0392b', '#2e86c1', '#d68910', '#1e8449', '#7d3c98'][i], 'teaCabinet', { seg: 10 }));
    for (let i = 0; i < 6; i++) { const tx2 = cx1 + 0.2 + i * 0.24; P.push(cyl(tx2, cz0 + 0.15, y + 0.97, 0.03, 0.05, '#f4efe4', 'teaCabinet', { rt: 0.04, seg: 10 }), cyl(tx2, cz0 + 0.15, y + 0.95, 0.065, 0.012, '#f4efe4', 'teaCabinet', { seg: 12 })); }

    P.push(ball(cabx, y + 2.14, cz0 + 0.15, 0.1, '#f4efe4', 'teaCabinet'));
    // 东窗窗台上的小盆（2026-11-30 窗台抬到 1.25 米；小盆挪到北头，让开升起来的油烟机）
    P.push(...plant(K.x1 - 0.22, -0.8, y + 1.29, 0.36, 'herb')); }

  // ── 老爹的屋 ──
  P.push(...plankFloor(WP.OWNER_ROOM, y, wood, line));
  { const O = OWNER_ROOM, [bx, bz] = FIXTURES.owner.bed.at, [tx, tz] = FIXTURES.owner.table.at, [wx] = FIXTURES.owner.wardrobe.at;

    P.push(...bed(bx, bz, y, { blanket: '#8fa3b8', trim: '#e8edf2', tag: 'ownerBed' }));
    P.push(soft(bx - 1.1, bx - 0.74, bz - 1, bz - 0.64, y, 0.55, WOOD.warm, 'ownerTable', 0.012), cyl(bx - 0.92, bz - 0.82, y + 0.55, 0.05, 0.2, '#c9a227', 'ownerTable', { seg: 8 }), { s: 'cyl', rt: 0.09, rb: 0.14, h: 0.16, seg: 12, at: [r2(bx - 0.92), r2(y + 0.83), r2(bz - 0.82)], c: '#f2dcae', flat: true, tag: 'ownerTable' });
    P.push(soft(tx - 0.5, tx + 0.5, tz - 0.38, tz + 0.38, y + 0.72, 0.04, '#8a6a48', 'ownerTable', 0.012));

    for (const [dx, dz] of [[-0.44, -0.32], [0.44, -0.32], [-0.44, 0.32], [0.44, 0.32]]) P.push(box(tx + dx - 0.03, tx + dx + 0.03, tz + dz - 0.03, tz + dz + 0.03, y, 0.72, '#6b4a30', 'ownerTable'));

    P.push(...dining(tx, tz + 0.62, y, 0, WOOD.warm, 'ownerTable'), ...wardrobe(wx - 0.6, wx + 0.6, O.z0 + 0.1, O.z0 + 0.67, y, '#b89a78', 'ownerWardrobe'), ...rugRect(12, 13.5, 2.3, 4.6, y + 0.004, '#6e8aa3', '#4f6a82'), ...plant(O.x1 - 0.4, O.z0 + 0.5, y, 0.95)); }

  return P;
}

function floor2() { // 二层：读书层；北边翼房二层（姐姐屋、她的屋、走廊、浴室）；东门外的露台
  const y = F[2], R = FLOOR_R[2], wood = '#b98a5e', line = '#9b7350';
  const P = [...roundFloor(WP.FLOOR_R[2], y, wood, line), ...ringParts(2, y, '#e9dcc6')];

  for (const w of WP.WALLS[2]) P.push(...wallParts(w, y));

  // 塔到翼房之间：上面塔收窄了，这一截廊桥把门连起来
  P.push(box(-0.8, 0.8, WP.WING.z1 - 0.02, -WP.FLOOR_R[2] + 0.05, y - 0.12, 0.12, '#8a7a64', 'floor'));

  for (const sx of [-0.8, 0.8]) P.push(box(sx - 0.07, sx + 0.07, WP.WING.z1 - 0.02, -WP.FLOOR_R[2], y, WALL_H.part, '#efe5d3', 'wall'));

  // ── 读书层：直书架拼成一圈，半人高；北门、东门、朝海窗台座、西北的旋梯四处留口 ──
  const Rs = R - 0.75, RsReal = WP.FLOOR_R[2] - 0.75, gapsAt = new Set([0, 90, 180, 300, 330]); // 书架本身不变（chord 按设计算），只是围的圈大了

  for (let i = 0; i < 12; i++) {
    const az = i * 30;

    if (gapsAt.has(az)) continue;

    const yaw = yawOf(az), chord = 2 * Rs * Math.sin((15 * Math.PI) / 180) - 0.1, [sx, sz] = polar(az, RsReal);

    P.push({ s: 'box', w: r2(chord), h: 1.2, d: 0.4, at: [sx, r2(y + 0.6), sz], rot: [0, yaw, 0], c: WOOD.mid, tag: 'bookshelf', bev: 0.012 });
    P.push({ s: 'box', w: r2(chord + 0.06), h: 0.04, d: 0.46, at: [sx, r2(y + 1.22), sz], rot: [0, yaw, 0], c: WOOD.warm, tag: 'bookshelf' });

    for (let k = 0; k < 3; k++) {
      const n = Math.floor(chord / 0.085), [ix, iz] = polar(az, RsReal - 0.21);

      for (let b = 0; b < n; b++) {
        const t = (b + 0.5) / n - 0.5, off = t * (chord - 0.1), a = (az * Math.PI) / 180, bx = ix + Math.cos(a) * off, bz = iz + Math.sin(a) * off, seed = (i * 7 + b * 3 + k * 5) % 8, h = 0.24 + ((b * 13 + i) % 4) * 0.018;

        P.push({ s: 'box', w: 0.07, h: r2(h), d: 0.05, at: [r2(bx), r2(y + 0.1 + k * 0.38 + h / 2), r2(bz)], rot: [0, yaw, 0], c: ['#8c3b2e', '#2f5d7c', '#c9a227', '#4f6b3a', '#6b4a8a', '#d8cfc0', '#a05a2c', '#30343f'][seed], tag: 'books' });
      }
    }
  }

  P.push(cyl(0, 0, y, 0.6, F[3] - y, '#9a8f84', 'warmColumn', { seg: 16 }));

  for (let k = 0; k < 6; k++) P.push({ s: 'torus', r: 0.61, t: 0.02, arc: TAU, seg: [3, 20], at: [0, r2(y + 0.3 + k * 0.42), 0], rot: [Math.PI / 2, 0, 0], c: '#857a70', tag: 'warmColumn' });

  // 朝海大窗底下的窗台座：坐垫、靠枕、一杯茶
  { const [sx, sz] = FIXTURES.reading.seat.at; P.push(soft(sx - 1.18, sx + 1.18, sz - 0.34, sz + 0.34, y, 0.48, WOOD.warm, 'windowSeat', 0.015), soft(sx - 1.12, sx + 1.12, sz - 0.3, sz + 0.3, y + 0.48, 0.09, '#d98a4e', 'windowSeat', 0.04));

 for (const [dx, c] of [[-0.95, '#5a86b0'], [0.9, '#efe5d3']]) P.push({ s: 'box', w: 0.36, h: 0.3, d: 0.12, at: [r2(sx + dx), r2(y + 0.7), r2(sz + 0.16)], rot: [-0.2, dx > 0 ? 0.25 : -0.25, 0], c, tag: 'windowSeat', bev: 0.05 });

 P.push(cyl(sx + 0.45, sz + 0.2, y + 0.57, 0.035, 0.06, '#f4efe4', 'windowSeat', { rt: 0.045, seg: 10 })); }

  // 窗台座旁的小圆桌和读书灯、地上圆毯
  P.push({ s: 'cyl', rt: 2.2, rb: 2.2, h: 0.012, seg: 40, at: [0, r2(y + 0.006), 0], c: '#6f8a7a', tag: 'rug' }, { s: 'cyl', rt: 2.05, rb: 2.05, h: 0.012, seg: 40, at: [0, r2(y + 0.012), 0], c: '#d8cfba', tag: 'rug' }, { s: 'cyl', rt: 1.9, rb: 1.9, h: 0.012, seg: 40, at: [0, r2(y + 0.018), 0], c: '#55715f', tag: 'rug' });
  { const [lx, lz] = polar(150, 2.6); P.push(...floorLamp(lx, lz, y, '#f2dcae', 'readingLamp'), ...dining(polar(205, 2.1)[0], polar(205, 2.1)[1], y, 25, WOOD.warm, 'readingChair'), ...dining(polar(155, 2.1)[0] + 0.3, polar(155, 2.1)[1], y, 335, WOOD.warm, 'readingChair')); }

  P.push(...spiral(y - 0.01, F[3], 330));

  // ── 翼房二层 ──
  P.push(...plankFloor(WP.WING, y, wood, line), ...plankFloor(WP.SANMEI_ROOM, y, '#c9a27a', '#a8845e')); // 12-16 白珑的屋（翼房东头接出去的）浅一点的木地板
  // 直楼梯上来的口：走廊西半边一个方洞、最上面几级、三面栏杆
  { const hx0 = NORTH_HALL.x0 + 0.12, hx1 = hx0 + 1.45, hz0 = SISTER_ROOM.z1, hz1 = STAIR_TOP_Z, n = 4;

    P.push(box(hx0, hx1, hz0, hz1, y + 0.002, 0.004, '#2e2620', 'stairHole'));

    for (let i = 0; i < n; i++) P.push(box(hx0 + 0.02, hx1 - 0.02, hz1 - (i + 1) * 0.28, hz1 - i * 0.28, y + 0.006, 0.006, i % 2 ? '#8a6a48' : '#6e5339', 'straightStair'));
    for (const [ax, az, bx, bz] of [[hx0, hz0 + 0.1, hx0, hz1], [hx1, hz0 + 0.1, hx1, hz1]]) { const m = Math.ceil(Math.hypot(bx - ax, bz - az) / 0.35); P.push({ s: 'tube', pts: [[r2(ax), r2(y + 0.95), r2(az)], [r2(bx), r2(y + 0.95), r2(bz)]], r: [0.022], seg: [1, 5], c: WOOD.mid, tag: 'stairRail' });

 for (let k = 0; k <= m; k++) { const t = k / m; P.push(cyl(ax + (bx - ax) * t, az + (bz - az) * t, y, 0.014, 0.95, '#3a3836', 'stairRail', { seg: 5 })); } } }

  const sis = SISTER_ROOM, fish = FISH_ROOM, W = WING;

  // 姐姐屋：暖白墙、橘色台灯、晃晃椅、西窗；一张床、一个衣柜、一张小书桌
  { const [bx, bz] = FIXTURES.sisterRoom.bed.at, [dx] = FIXTURES.sisterRoom.desk.at, [wx] = FIXTURES.sisterRoom.wardrobe.at, [rx, rz] = FIXTURES.sisterRoom.chair.at;

    P.push(...bed(bx, bz, y, { blanket: '#e8833a', trim: '#f6e3cf', tag: 'bed:sister' }));
    P.push(soft(sis.x0 + 0.09, sis.x0 + 0.36, bz - 1.2, bz - 0.82, y, 0.52, WOOD.warm, 'nightstand', 0.012), { s: 'cyl', rt: 0.06, rb: 0.09, h: 0.13, seg: 10, at: [r2(sis.x0 + 0.225), r2(y + 0.74), r2(bz - 1.09)], c: '#ff9a3c', flat: true, tag: 'orangeLamp' }, cyl(sis.x0 + 0.225, bz - 1.09, y + 0.52, 0.015, 0.16, '#3a3836', 'orangeLamp', { seg: 6 }));
    P.push(...wardrobe(wx - 0.75, wx + 0.75, sis.z0 + 0.1, sis.z0 + 0.7, y, '#d9c7ad', 'wardrobe:sister'));
    const dz0 = sis.z1 - 0.72, dz1 = sis.z1 - 0.1, d0 = dx - 0.75, d1 = dx + 0.75;

    P.push(soft(d0, d1, dz0, dz1, y + 0.72, 0.05, '#9b6b43', 'desk:sister', 0.012));

    for (const [lx, lz] of [[d0 + 0.05, dz0 + 0.05], [d1 - 0.05, dz0 + 0.05], [d0 + 0.05, dz1 - 0.05], [d1 - 0.05, dz1 - 0.05]]) P.push(box(lx - 0.03, lx + 0.03, lz - 0.03, lz + 0.03, y, 0.72, '#7a5434', 'desk:sister'));

    P.push(soft(d1 - 0.55, d1 - 0.05, dz0 + 0.04, dz1 - 0.04, y + 0.45, 0.27, '#7a5434', 'desk:sister', 0.01));
    P.push(ball(d1 - 0.15, y + 1.2, dz1 - 0.25, 0.14, '#ff9a3c', 'orangeLamp', { flat: true }), cyl(d1 - 0.15, dz1 - 0.25, y + 0.77, 0.08, 0.02, '#3a3836', 'orangeLamp'), cyl(d1 - 0.15, dz1 - 0.25, y + 0.77, 0.014, 0.32, '#3a3836', 'orangeLamp', { seg: 6 }));
    P.push(soft(dx - 0.5, dx - 0.12, dz0 + 0.14, dz0 + 0.44, y + 0.77, 0.018, '#f4efe4', 'desk:sister', 0.005), box(dx - 0.42, dx - 0.2, dz0 + 0.18, dz0 + 0.4, y + 0.788, 0.012, '#2f5d7c', 'desk:sister'));
    P.push(...dining(dx - 0.2, dz0 - 0.1, y, 180, WOOD.warm, 'desk:sister'));
    // 晃晃椅（摇椅）：弧形底、坐面、靠背
    P.push({ s: 'box', w: 0.62, h: 0.07, d: 0.56, at: [rx, r2(y + 0.42), rz], c: '#b06a3a', tag: 'rockingChair', bev: 0.015 }, { s: 'box', w: 0.62, h: 0.72, d: 0.06, at: [rx, r2(y + 0.8), r2(rz - 0.3)], rot: [-0.25, 0, 0], c: '#b06a3a', tag: 'rockingChair', bev: 0.015 }, { s: 'box', w: 0.56, h: 0.06, d: 0.5, at: [rx, r2(y + 0.48), r2(rz + 0.02)], c: '#e8a06a', tag: 'rockingChair', bev: 0.025 });

    for (const dd of [-0.28, 0.28]) P.push({ s: 'torus', r: 0.62, t: 0.028, arc: 1.5, seg: [5, 12], at: [r2(rx + dd), r2(y + 0.66), rz], rot: [0, Math.PI / 2, r2(-Math.PI / 2 - 0.75)], c: '#7a5434', tag: 'rockingChair' }, cyl(rx + dd, rz - 0.22, y + 0.15, 0.02, 0.28, '#7a5434', 'rockingChair', { seg: 5 }), cyl(rx + dd, rz + 0.22, y + 0.15, 0.02, 0.28, '#7a5434', 'rockingChair', { seg: 5 }));

    P.push(...rugRect(-4.4, -2.6, -10.2, -8.9, y + 0.004, '#d9a273', '#a86f43'), ...pictureZ(-1.3, sis.z1 - 0.1, y + 0.55, 0.8, 0.55, '#d9a273', -1)); } // 北墙开了大窗，画挪到南墙

  // 她的屋：淡青灰的墙、床头一块深蓝布、东窗；一张床、一个衣柜、一架放本子的小书架
  { const [bx, bz] = FIXTURES.fishRoom.bed.at, [wx] = FIXTURES.fishRoom.wardrobe.at;

    P.push(box(bx - 0.65, bx + 0.65, fish.z0 + 0.09, fish.z0 + 0.13, y + 0.5, 1.9, '#1f2f5c', 'blueCloth'));

    for (let i = 0; i < 7; i++) P.push(box(bx - 0.63 + i * 0.21, bx - 0.61 + i * 0.21, fish.z0 + 0.13, fish.z0 + 0.14, y + 0.5, 1.9, '#2a3d73', 'blueCloth'));

    P.push(...bed(bx, bz, y, { blanket: '#3f7fb0', trim: '#cfe0ec', tag: 'bed:fish' }));
    P.push(soft(fish.x1 - 0.36, fish.x1 - 0.09, bz - 1.2, bz - 0.82, y, 0.52, '#c9d3d6', 'nightstand', 0.012), cyl(fish.x1 - 0.225, bz - 1.09, y + 0.52, 0.015, 0.2, '#3a3836', 'nightstand', { seg: 6 }), ball(fish.x1 - 0.225, y + 0.78, bz - 1.09, 0.08, '#cfe8ff', 'nightstand', { flat: true }));
    P.push(...wardrobe(wx - 0.75, wx + 0.75, fish.z0 + 0.1, fish.z0 + 0.7, y, '#c9d3d6', 'wardrobe:fish'));
    P.push(...shelfUnit(3.7, 4.6, fish.z1 - 0.34, fish.z1 - 0.09, y, 1.25, 3, '#7a5434', 'notebookShelf', 3)); // 12-16 东墙开了通三妹屋的门，书架挪到南墙东头（画在它西边）
    P.push(...rugRect(1.6, 3.4, -10.6, -8.8, y + 0.004, '#6b8fa6', '#3f6f8f'), ...plant(fish.x0 + 0.5, fish.z1 - 0.5, y, 0.8), ...pictureZ(3.3, fish.z1 - 0.1, y + 0.55, 0.5, 0.65, '#7fa8b8', -1)); } // 北墙开了大窗，画挪到南墙

  // 白珑的屋（2026-12-16 入住）：淡藤紫的墙、银白被子；一张床、一个衣柜、一张小书桌、一个放亮晶晶小东西的玻璃柜。往后的摆设她自己添。
  { const sm = SANMEI_ROOM, [bx, bz] = FIXTURES.sanmeiRoom.bed.at, [wx] = FIXTURES.sanmeiRoom.wardrobe.at, [dx, dz] = FIXTURES.sanmeiRoom.desk.at, [gx, gz] = FIXTURES.sanmeiRoom.glassCase.at;

    P.push(...bed(bx, bz, y, { blanket: '#dfe3ee', trim: '#b9a7d6', tag: 'bed:sanmei' }));
    P.push(soft(sm.x1 - 0.36, sm.x1 - 0.09, bz - 1.2, bz - 0.82, y, 0.52, '#e9e4f0', 'nightstand', 0.012), cyl(sm.x1 - 0.225, bz - 1.09, y + 0.52, 0.015, 0.2, '#3a3836', 'nightstand', { seg: 6 }), ball(sm.x1 - 0.225, y + 0.78, bz - 1.09, 0.08, '#f2ecff', 'nightstand', { flat: true }));
    P.push(...wardrobe(wx - 0.7, wx + 0.7, sm.z0 + 0.1, sm.z0 + 0.7, y, '#e4e0ea', 'wardrobe:sanmei'));
    // 12-16 白珑要的：东窗靠南那头挂一串透明的切面玻璃珠（老爹添的），晴天早上太阳一照，墙上落一片小彩虹
    { const cx = sm.x1 - 0.12, cz = -9.05, top = y + 2.38;

      P.push(cyl(cx, cz, top, 0.012, 0.03, '#c9ccd2', 'suncatcher:sanmei', { seg: 6 }), cyl(cx, cz, top - 0.78, 0.0025, 0.78, '#e8eef4', 'suncatcher:sanmei', { seg: 4 }));

      for (let k = 1; k <= 7; k++) P.push(ball(cx, top - k * 0.095, cz, k % 2 ? 0.02 : 0.015, k % 3 === 0 ? '#e9e2ff' : '#eaf6ff', 'suncatcher:sanmei', { flat: true, seg: [6, 4] }));

      P.push(ball(cx, top - 0.82, cz, 0.04, '#dff1ff', 'suncatcher:sanmei', { flat: true, seg: [6, 4] })); } // 最底下一颗大的切面水晶
    // 小书桌靠南墙（南窗边），椅子在北边、人脸朝南
    { const d0 = dx - 0.6, d1 = dx + 0.6, dz0 = dz - 0.3, dz1 = dz + 0.3;

      P.push(soft(d0, d1, dz0, dz1, y + 0.72, 0.05, '#b98a5e', 'desk:sanmei', 0.012));

      for (const [lx, lz] of [[d0 + 0.05, dz0 + 0.05], [d1 - 0.05, dz0 + 0.05], [d0 + 0.05, dz1 - 0.05], [d1 - 0.05, dz1 - 0.05]]) P.push(box(lx - 0.03, lx + 0.03, lz - 0.03, lz + 0.03, y, 0.72, '#8a6545', 'desk:sanmei'));

      P.push(soft(dx - 0.4, dx - 0.05, dz0 + 0.1, dz0 + 0.38, y + 0.77, 0.018, '#f4efe4', 'desk:sanmei', 0.005), ball(d1 - 0.15, y + 0.86, dz1 - 0.15, 0.06, '#cfe6f2', 'desk:sanmei', { flat: true }));
      P.push(...dining(dx - 0.2, dz0 - 0.1, y, 180, '#d9c7ad', 'desk:sanmei')); }
    // 玻璃柜：靠西墙（隔着妹妹屋），三层玻璃隔板，摆着她捡的亮晶晶的小石头、贝壳
    { const g0 = gz - 0.6, g1 = gz + 0.6, gx0 = sm.x0 + 0.09, gx1 = sm.x0 + 0.5;

      P.push(box(gx0, gx1, g0, g1, y, 0.12, '#8a6545', 'glassCase'), box(gx0, gx1, g0, g1, y + 1.6, 0.05, '#8a6545', 'glassCase'), box(gx0, gx0 + 0.03, g0, g1, y + 0.12, 1.48, '#8a6545', 'glassCase'));

      for (const zz of [g0, g1 - 0.03]) P.push(box(gx0, gx1, zz, zz + 0.03, y + 0.12, 1.48, '#8a6545', 'glassCase'));

      for (const k of [1, 2]) P.push(box(gx1 - 0.015, gx1, g0 + k * 0.4 - 0.01, g0 + k * 0.4 + 0.01, y + 0.12, 1.48, "#c8d3da", "glassCase")); // 玻璃门的框（玻璃本身不画）

      for (let k = 0; k < 3; k++) { const sy = y + 0.5 + k * 0.4; P.push(box(gx0 + 0.03, gx1 - 0.01, g0 + 0.03, g1 - 0.03, sy, 0.015, '#e6f3f8', 'glassCase', { flat: true }));
        P.push(box(gx0 + 0.05, gx1 - 0.03, g0 + 0.05, g1 - 0.05, sy + 0.015, 0.012, '#1f2f5c', 'velvet', { flat: true })); /* 12-16 老爹给的深蓝绒布，铺在每层隔板上 */

        for (let i = 0; i < 5; i++) P.push(ball(gx0 + 0.2 + ((i * 7) % 3) * 0.05, sy + 0.062, g0 + 0.15 + i * 0.22, 0.035 + ((i + k) % 3) * 0.01, ['#bfe3f0', '#e8d9f7', '#f7f1d9', '#cfe6da', '#ffffff'][(i + k) % 5], 'shinyStones', { flat: true })); } }
    P.push(...rugRect(sm.x0 + 1.1, sm.x0 + 2.9, -10.4, -8.9, y + 0.004, '#c9c3dc', '#9d93bd'), ...plant(sm.x1 - 0.4, sm.z1 - 0.45, y, 0.7), ...pictureZ(6.4, sm.z0 + 0.1, y + 1.4, 0.6, 0.45, '#9fb8d6', 1)); }

  // 走廊：一条长地毯、矮柜、靠墙的小花
  P.push(...rugRect(-4.9, -1.95, -6.75, -6, y + 0.004, '#8c6a4a', '#5b4631'));
  { const [cx, cz] = FIXTURES.corridor.wardrobe.at; P.push(soft(cx - 0.7, cx + 0.7, cz - 0.2, cz + 0.2, y, 0.78, WOOD.warm, 'corridorChest', 0.012), box(cx - 0.72, cx + 0.72, cz - 0.22, cz + 0.22, y + 0.78, 0.03, WOOD.mid, 'corridorChest'), ...plant(cx - 0.4, cz, y + 0.81, 0.5), ...pictureX(W.x0 + 0.1, -6.65, y + 0.55, 0.7, 0.5, '#c9a26b', 1)); }

  // ── 浴室：2026-11-08 老大：用上红线那块，三分离。进门是干区（两个盆的洗手台）；南边一道门进马桶间；东边一道门进湿区（1.8 米大浴缸靠东墙、玻璃淋浴房、布草柜） ──
  P.push(...tileFloor(WP.BATH, y + 0.004, '#cfdde3', '#aebfc7', 0.3), ...annexFloor(WP.BATH_WC_X0, WP.ANNEX.x1, WP.ANNEX.z0, 2, y + 0.004, '#cfdde3', '#aebfc7', 0.3));
  { const b = BATH, steel = '#b0b6bc';

    // 干区：洗手台（下面是浴室柜）、镜柜
    { const vx0 = 2.34, vx1 = BATH_SPLIT - 0.08, vz0 = b.z0 + 0.08, vz1 = b.z0 + 0.6;

      P.push(soft(vx0, vx1, vz0, vz1, y, 0.84, '#e7e3da', 'bathCabinet', 0.012));

      for (let i = 0; i < 3; i++) P.push(box(vx0 + 0.06 + i * 0.37, vx0 + 0.4 + i * 0.37, vz1, vz1 + 0.005, y + 0.08, 0.68, '#d6d1c6', 'bathCabinet'), ball(vx0 + 0.35 + i * 0.37, y + 0.62, vz1 + 0.015, 0.015, '#b08d57', 'bathCabinet'));

      P.push(box(vx0 - 0.02, vx1, vz0, vz1 + 0.02, y + 0.84, 0.03, '#ece7dc', 'bathBasin'));

      for (const bx of [2.62, 3.2]) P.push({ s: 'cyl', rt: 0.19, rb: 0.12, h: 0.09, seg: 16, at: [bx, r2(y + 0.91), -7.22], c: '#ffffff', tag: 'bathBasin' }, cyl(bx, vz0 + 0.07, y + 0.87, 0.015, 0.16, steel, 'bathBasin', { seg: 6 }), box(bx - 0.01, bx + 0.01, vz0 + 0.07, vz0 + 0.24, y + 1.02, 0.02, steel, 'bathBasin'));

      P.push(box(2.36, 3.46, vz0, vz0 + 0.1, y + 1.3, 0.66, '#bcd0d9', 'bathMirror'), box(2.42, 3.4, vz0 + 0.1, vz0 + 0.103, y + 1.35, 0.56, '#e6f1f6', 'bathMirror', { flat: true }));
      P.push(...rugRect(2.6, 3.4, -6.75, -6.1, y + 0.008, '#7fa8b8', '#5f8798')); }

    // 马桶间：水箱靠东边那道墙，人朝西
    { const tx = BATH_SPLIT - 0.08, tz = FIXTURES.bath.toilet.at[1];

      P.push(soft(tx - 0.19, tx, tz - 0.25, tz + 0.25, y + 0.45, 0.42, '#ffffff', 'bathToilet', 0.03), soft(tx - 0.21, tx + 0.01, tz - 0.27, tz + 0.27, y + 0.86, 0.04, '#f0efe9', 'bathToilet', 0.012), cyl(tx - 0.48, tz, y, 0.17, 0.4, '#ffffff', 'bathToilet', { rt: 0.21, seg: 14 }), { s: 'cyl', rt: 0.23, rb: 0.23, h: 0.035, seg: 16, at: [r2(tx - 0.5), r2(y + 0.42), tz], sc: [1.22, 1, 1], c: '#f2f1ec', tag: 'bathToilet' }, ball(tx - 0.1, y + 0.91, tz + 0.18, 0.015, steel, 'bathToilet'));
      P.push(box(tx - 0.06, tx, -5.62, -5.36, y + 0.66, 0.04, '#9aa3ab', 'bathPaper'));
      P.push(cyl(2.3, -5.42, y, 0.1, 0.26, '#9aa3ab', 'wcBin', { rt: 0.12, seg: 10 }), cyl(3.4, -5.56, y, 0.05, 0.12, '#dfe3e6', 'toiletBrush', { seg: 8 }), cyl(3.4, -5.56, y + 0.12, 0.012, 0.3, '#dfe3e6', 'toiletBrush', { seg: 5 })); }

    // 湿区：大浴缸靠东墙，脚边的水龙头在北头，上面一溜架子；南边玻璃淋浴房
    { const tx0 = 4.27, tx1 = 5.12, tz0 = b.z0 + 0.1, tz1 = tz0 + 2;

      P.push(soft(tx0, tx1, tz0, tz1, y, 0.58, '#f5f5f2', 'bathtub', 0.06), box(tx0 + 0.1, tx1 - 0.1, tz0 + 0.1, tz1 - 0.1, y + 0.5, 0.06, '#8cc6dd', 'bathtub', { flat: true }));

      for (const [lx, lz] of [[tx0 + 0.12, tz0 + 0.12], [tx1 - 0.12, tz0 + 0.12], [tx0 + 0.12, tz1 - 0.12], [tx1 - 0.12, tz1 - 0.12]]) P.push(ball(lx, y + 0.05, lz, 0.05, '#b08d57', 'bathtub'));

      P.push(cyl((tx0 + tx1) / 2, tz0 + 0.05, y + 0.6, 0.015, 0.22, steel, 'bathtub', { seg: 6 }), box((tx0 + tx1) / 2 - 0.01, (tx0 + tx1) / 2 + 0.01, tz0 + 0.05, tz0 + 0.24, y + 0.8, 0.02, steel, 'bathtub'));
      P.push(box(tx1 - 0.14, tx1, tz0 + 0.1, tz1 - 0.1, y + 1.1, 0.04, '#b79a72', 'tubShelf'));

      for (const lz of [tz0 + 0.2, tz1 - 0.2]) P.push(box(tx1 - 0.12, tx1, lz - 0.015, lz + 0.015, y + 0.98, 0.12, '#7a5434', 'tubShelf'));

      P.push(...rugRect(3.72, 4.22, -6.65, -5.75, y + 0.008, '#7fa8b8', '#5f8798')); }

    { const s = BATH_SHOWER, doorA = -4.95, doorB = -4.35;

      P.push(...showerStall(s, y, ['e', -4.1], [[s.x0, s.z0, s.x1, s.z0], [s.x0, s.z1, s.x1, s.z1], [s.x0, s.z0, s.x0, doorA], [s.x0, doorB, s.x0, s.z1]], 'bathShower'));
      P.push(box(s.x1 - 0.14, s.x1, -5.28, -4.5, y + 1.1, 0.04, '#b79a72', 'showerShelf')); }

    // 毛巾架：贴着马桶间那道墙（湿区这一面），伸手够得着
    { const rx = BATH_SPLIT + 0.12;

      for (const rz of [-5.62, -4.28]) P.push(box(BATH_SPLIT + 0.08, rx, rz - 0.015, rz + 0.015, y + 1.2, 0.05, '#b08d57', 'towelRack'));

      P.push({ s: 'cyl', rt: 0.016, rb: 0.016, h: 1.34, seg: 6, at: [rx, r2(y + 1.22), -4.95], rot: [Math.PI / 2, 0, 0], c: '#b08d57', tag: 'towelRack' }); }

    // 布草柜：湿区最南头，门朝西
    { const [lx, lz] = FIXTURES.bath.linen.at, x0 = lx - 0.29, x1 = lx + 0.28, z0 = lz - 0.33, z1 = lz + 0.37;

      P.push(soft(x0, x1, z0, z1, y, 1.9, '#e7e3da', 'bathLinen', 0.012), box(x0 - 0.005, x0, z0 + 0.04, z1 - 0.04, y + 0.08, 1.74, '#d6d1c6', 'bathLinen'), ball(x0 - 0.018, y + 0.95, lz, 0.016, '#b08d57', 'bathLinen')); }

    P.push(box(BATH_SPLIT - 0.11, BATH_SPLIT - 0.08, -6.97, -6.79, y + 0.92, 0.24, '#c9a227', 'occupiedSign')); }

  // ── 东门外的露台（厨房屋顶）：一圈矮栏杆、晾被子的绳子 ──
  { const K = KITCHEN, KR = WP.KITCHEN; P.push(...tileFloor({ x0: WP.FLOOR_R[2] + 0.2, x1: KR.x1, z0: KR.z0, z1: KR.z1 }, y - 0.01, '#a9a297', '#8f887e', 0.6));
    P.push(box(WP.FLOOR_R[2] + 0.28, KR.x0 + 0.1, -0.7, 0.7, y - 0.12, 0.11, '#a9a297', 'floor'));

    for (const [x0, x1, z0, z1] of [[KR.x0, 7.2, KR.z0, KR.z0], [8.3, KR.x1, KR.z0, KR.z0], [KR.x1, KR.x1, KR.z0, KR.z1], [KR.x0, KR.x1, KR.z1, KR.z1]]) {
      const n = Math.ceil(Math.max(x1 - x0, z1 - z0) / 0.6);

      P.push(box(x0 - 0.03, x1 + 0.03, z0 - 0.03, z1 + 0.03, y + 0.72, 0.05, WOOD.mid, 'terraceRail'), box(x0 - 0.03, x1 + 0.03, z0 - 0.03, z1 + 0.03, y + 0.1, 0.04, WOOD.mid, 'terraceRail'));

      for (let k = 0; k <= n; k++) { const t = k / n; P.push(cyl(x0 + (x1 - x0) * t, z0 + (z1 - z0) * t, y, 0.028, 0.72, WOOD.mid, 'terraceRail', { seg: 6 })); }
    }

    for (const rz of [K.z0 + 0.35, K.z1 - 0.35]) P.push(cyl(K.x0 + 1.4, rz, y, 0.04, 1.8, WOOD.mid, 'rope', { seg: 6 }));

    P.push({ s: 'tube', pts: [[K.x0 + 1.4, y + 1.75, K.z0 + 0.35], [K.x0 + 1.4, y + 1.62, 0], [K.x0 + 1.4, y + 1.75, K.z1 - 0.35]], r: [0.012], seg: [10, 3], c: '#d8d2c4', tag: 'rope' });
    P.push(box(K.x0 + 1.37, K.x0 + 1.43, -1.1, -0.25, y + 0.72, 0.9, '#e8e1d2', 'laundryOut'), box(K.x0 + 1.37, K.x0 + 1.43, 0.4, 1, y + 0.9, 0.72, '#b7cbd8', 'laundryOut'));
    P.push(...plant(K.x1 - 0.5, K.z0 + 0.5, y, 1.1), ...plant(K.x1 - 1.2, K.z0 + 0.45, y, 0.85)); }

  return P;
}

function floor3() { // 值班室：守灯日志本、小桌、毯子（姐姐的）、上发条的机关、灯油和工具；暖柱从北墙拐出去
  const y = F[3], R = FLOOR_R[3], h = WALL_H.full;
  const P = [...roundFloor(WP.FLOOR_R[3], y, '#a98060', '#8b6a4c'), ...ringParts(3, y, '#e4d8c4')];

  P.push(cyl(0, 0, y, 0.5, 0.85, '#9a8f84', 'warmColumn', { seg: 14 }), box(-0.45, 0.45, -WP.FLOOR_R[3], 0, y + 0.35, 0.75, '#9a8f84', 'warmColumn'));

  for (let i = 0; i < 5; i++) P.push(box(-0.46, 0.46, -WP.FLOOR_R[3] + 0.4 + i * 0.9, -WP.FLOOR_R[3] + 0.42 + i * 0.9, y + 0.35, 0.76, '#857a70', 'warmColumn'));

  const [tx, tz] = FIXTURES.watchRoom.table.at;

  P.push(soft(tx - 0.65, tx + 0.65, tz - 0.42, tz + 0.42, y + 0.72, 0.05, '#8a6040', 'watchTable', 0.012));

  for (const [dx, dz] of [[-0.58, -0.36], [0.58, -0.36], [-0.58, 0.36], [0.58, 0.36]]) P.push(box(tx + dx - 0.04, tx + dx + 0.04, tz + dz - 0.04, tz + dz + 0.04, y, 0.72, '#6b4a30', 'watchTable'));

  P.push(soft(tx - 0.2, tx + 0.2, tz - 0.14, tz + 0.14, y + 0.77, 0.05, '#5b2f1f', 'logbook', 0.008), box(tx - 0.19, tx + 0.19, tz - 0.13, tz + 0.13, y + 0.82, 0.003, '#f0e8d4', 'logbook'), { s: 'cyl', rt: 0.012, rb: 0.012, h: 0.2, seg: 5, at: [r2(tx + 0.28), r2(y + 0.79), r2(tz)], rot: [Math.PI / 2, 0.4, 0], c: '#2b2a2a', tag: 'logbook' });
  P.push(cyl(tx - 0.42, tz + 0.2, y + 0.77, 0.07, 0.03, '#b08d57', 'watchLamp', { seg: 10 }), { s: 'lathe', pts: [[0.03, y + 0.8], [0.09, y + 0.86], [0.07, y + 1], [0.03, y + 1.04]], seg: 10, at: [r2(tx - 0.42), 0, r2(tz + 0.2)], c: '#f6d58c', flat: true, tag: 'watchLamp' });
  // 写日志的椅子在小桌北边、脸朝南（2026-11-12 南墙边让给了躺椅；姐姐的毯子搭到她那把躺椅上）
  const [cx, cz] = SEATS.find((s) => s.n === '值班室的椅子').at;

  P.push(soft(cx - 0.28, cx + 0.28, cz - 0.28, cz + 0.28, y, 0.45, '#7a5434', 'watchChair', 0.015), soft(cx - 0.29, cx + 0.29, cz - 0.29, cz + 0.29, y + 0.45, 0.08, '#c9a27a', 'watchChair', 0.03), soft(cx - 0.3, cx + 0.3, cz - 0.32, cz - 0.23, y + 0.53, 0.55, '#7a5434', 'watchChair', 0.012));
  { const [sx, sz] = FIXTURES.watchRoom.sideTable.at;

    P.push(...sideTableParts(sx, sz, y, { tag: 'watchSideTable' })); }
  { const [bx0, bz0, bf] = SEATS.find((s) => s.n === '值班室的躺椅').seats.sister;

    P.push(...reclinerBlanket(bx0, bz0, y, bf, '#f3d2a8')); } // 姐姐的毯子，搭在她那把躺椅的扶手上
  const [mx, mz] = FIXTURES.watchRoom.winder.at;

  P.push(soft(mx - 0.42, mx + 0.42, mz - 0.36, mz + 0.36, y, 1.05, '#4d4a46', 'winder', 0.015), { s: 'torus', r: 0.26, t: 0.04, arc: TAU, seg: [5, 16], at: [r2(mx + 0.46), r2(y + 0.75), mz], rot: [0, Math.PI / 2, 0], c: '#b08d57', tag: 'winder' });

  for (let k = 0; k < 6; k++) { const q = (k / 6) * Math.PI; P.push({ s: 'box', w: 0.02, h: 0.5, d: 0.02, at: [r2(mx + 0.46), r2(y + 0.75), mz], rot: [q, 0, 0], c: '#b08d57', tag: 'winder' }); }

  P.push(cyl(mx, mz, y + 1.05, 0.14, 0.1, '#3a3836', 'winder', { seg: 12 }), cyl(mx, mz, y + 1.15, 0.03, 1.8, '#6b6862', 'winder', { seg: 6 }));
  const [ox, oz] = polar(150, R - 0.55);

  for (let i = 0; i < 3; i++) P.push(cyl(ox + i * 0.26, oz, y, 0.11, 0.34, '#a33a2c', 'oilCan', { seg: 10 }), cyl(ox + i * 0.26, oz, y + 0.34, 0.03, 0.08, '#6b6862', 'oilCan', { seg: 6 }));

  const [lx, lz] = polar(60, R - 0.8);

  P.push(soft(lx - 0.42, lx + 0.42, lz - 0.24, lz + 0.24, y, 0.32, '#7d6a4a', 'tools', 0.012), box(lx - 0.38, lx + 0.38, lz - 0.2, lz + 0.2, y + 0.32, 0.015, '#3a3836', 'tools'), box(lx - 0.25, lx + 0.1, lz - 0.03, lz + 0.03, y + 0.335, 0.025, '#b0b6bc', 'tools'));
  P.push(...lampStair()); // 2026-11-28 老大：上灯室的梯子换成旋转楼梯（小灯沿着扶手）

  P.push(...spiral(y - 0.02, y + 0.4, 330), ...plant(polar(275, R - 0.5)[0], polar(275, R - 0.5)[1], y, 0.7));

  // 墙上挂的：潮汐表、望远镜
  { const [ax, az0] = polar(30, R - 0.03); P.push({ s: 'box', w: 0.5, h: 0.7, d: 0.02, at: [ax, r2(y + 1.7), az0], rot: [0, yawOf(30), 0], c: '#efe5d3', tag: 'tideChart' }); }

  { const [ax, az0] = polar(115, R - 0.42); P.push({ s: 'cyl', rt: 0.04, rb: 0.055, h: 0.6, seg: 10, at: [ax, r2(y + 1.55), az0], rot: [0, 0, Math.PI / 2], c: '#b08d57', tag: 'telescope' }); }

  void h;

  return P;
}

// ── 妈妈添的（2026-11-08，老大：觉得家里缺什么也可以加）：她俩天天下棋、唱歌、读书，家里得有对应的东西；再补些过日子用得上的 ──
function decor(f) {
  const y = F[f], P = [];

  if (f === 1) {
    // 立式钢琴（靠北墙）：琴身、键盘、谱架、琴凳
    const az0 = 335, [px, pz] = FIXTURES.living.piano.at, yaw = yawOf(az0), a = (az0 * Math.PI) / 180, inw = (d, along = 0) => [r2(px - Math.sin(a) * d + Math.cos(a) * along), r2(pz + Math.cos(a) * d + Math.sin(a) * along)];

    P.push({ s: 'box', w: 1.45, h: 1.25, d: 0.5, at: [px, r2(y + 0.63), pz], rot: [0, yaw, 0], c: '#2b2320', tag: 'piano', bev: 0.015 }, { s: 'box', w: 1.5, h: 0.04, d: 0.54, at: [px, r2(y + 1.27), pz], rot: [0, yaw, 0], c: '#3a2f2a', tag: 'piano' });
    const [kx, kz] = inw(0.36);

    P.push({ s: 'box', w: 1.38, h: 0.06, d: 0.28, at: [kx, r2(y + 0.74), kz], rot: [0, yaw, 0], c: '#2b2320', tag: 'piano' }, { s: 'box', w: 1.26, h: 0.012, d: 0.2, at: [kx, r2(y + 0.775), kz], rot: [0, yaw, 0], c: '#f4f1ea', tag: 'piano' });

    for (let k = 0; k < 18; k++) { const [bx, bz] = inw(0.3, -0.56 + k * 0.066);

 if (k % 7 !== 2 && k % 7 !== 6) P.push({ s: 'box', w: 0.03, h: 0.02, d: 0.12, at: [bx, r2(y + 0.79), bz], rot: [0, yaw, 0], c: '#1d1a18', tag: 'piano' }); }

    const [sx, sz] = inw(0.28), [bx, bz] = inw(0.92);

    P.push({ s: 'box', w: 0.5, h: 0.32, d: 0.02, at: [sx, r2(y + 1.02), sz], rot: [-0.22, yaw, 0], c: '#f0e8d4', tag: 'piano' }, { s: 'box', w: 0.9, h: 0.08, d: 0.36, at: [bx, r2(y + 0.47), bz], rot: [0, yaw, 0], c: '#7a2f2a', tag: 'pianoBench', bev: 0.03 }, { s: 'box', w: 0.8, h: 0.44, d: 0.3, at: [bx, r2(y + 0.22), bz], rot: [0, yaw, 0], c: '#2b2320', tag: 'pianoBench' });
    // 下棋的小桌：棋盘格、三只圆凳（橘北、蓝南、白东）、几颗棋子
    const [cx, cz] = FIXTURES.living.chess.at;

    P.push(cyl(cx, cz, y + 0.66, 0.42, 0.04, WOOD.warm, 'chessTable', { seg: 16 }), cyl(cx, cz, y, 0.05, 0.66, WOOD.dark, 'chessTable', { seg: 8 }), cyl(cx, cz, y, 0.26, 0.03, WOOD.dark, 'chessTable', { seg: 12 }));

    for (const [dx, dz, c] of [[0, -0.72, '#e8833a'], [0, 0.72, '#3f7fb0'], [0.72, 0, '#ece9e2']]) /* 12-16 东边（朝屋里）一只白的，三妹的 */ P.push(cyl(cx + dx, cz + dz, y, 0.14, 0.42, WOOD.frame, 'chessStool', { rt: 0.17, seg: 12 }), cyl(cx + dx, cz + dz, y + 0.42, 0.19, 0.06, c, 'chessStool', { seg: 12 }));

    // 墙上的挂钟、矮柜上一排相框
    { const [wx, wz] = polar(14, FLOOR_R[1] - 0.05), yw = yawOf(14), q = (14 * Math.PI) / 180; P.push({ s: 'torus', r: 0.27, t: 0.03, arc: TAU, seg: [6, 24], at: [wx, r2(y + 2.05), wz], rot: [0, yw, 0], c: WOOD.dark, tag: 'clock' }, { s: 'cyl', rt: 0.26, rb: 0.26, h: 0.02, seg: 24, at: [wx, r2(y + 2.05), wz], rot: [Math.PI / 2, yw, 0], c: '#f4efe4', tag: 'clock' }); void q; }

    { const [sx2, sz2] = FIXTURES.living.sideboard.at, q = (SIDEBOARD_AZ * Math.PI) / 180;

 for (const [off, c] of [[-0.62, '#d0a26b'], [-0.42, '#7fa8b8'], [0.62, '#d97b6c']]) P.push({ s: 'box', w: 0.16, h: 0.22, d: 0.02, at: [r2(sx2 + Math.cos(q) * off), r2(y + 0.97), r2(sz2 + Math.sin(q) * off)], rot: [-0.12, yawOf(SIDEBOARD_AZ), 0], c, tag: 'photoFrame' }); }

    // 门厅：雨靴、风雨灯
    P.push(soft(HALL.x0 + 0.55, HALL.x0 + 0.7, HALL.z1 - 0.62, HALL.z1 - 0.3, y, 0.3, '#d9a23c', 'boots', 0.03), soft(HALL.x0 + 0.76, HALL.x0 + 0.91, HALL.z1 - 0.62, HALL.z1 - 0.3, y, 0.3, '#d9a23c', 'boots', 0.03), soft(HALL.x0 + 1.05, HALL.x0 + 1.2, HALL.z1 - 0.62, HALL.z1 - 0.3, y, 0.3, '#3f7fb0', 'boots', 0.03), soft(HALL.x0 + 1.26, HALL.x0 + 1.41, HALL.z1 - 0.62, HALL.z1 - 0.3, y, 0.3, '#3f7fb0', 'boots', 0.03), soft(HALL.x1 - 0.62, HALL.x1 - 0.47, HALL.z1 - 0.62, HALL.z1 - 0.3, y, 0.3, '#eeeaf4', 'boots', 0.03), soft(HALL.x1 - 0.41, HALL.x1 - 0.26, HALL.z1 - 0.62, HALL.z1 - 0.3, y, 0.3, '#eeeaf4', 'boots', 0.03)); // 2026-12-16 东墙根一双白的是三妹的
    P.push(cyl(HALL.x0 + 0.28, HALL.z0 + 0.5, y + 1.1, 0.07, 0.02, '#3a3836', 'stormLamp', { seg: 10 }), { s: 'cyl', rt: 0.05, rb: 0.065, h: 0.16, seg: 10, at: [r2(HALL.x0 + 0.28), r2(y + 1.2), r2(HALL.z0 + 0.5)], c: '#ffe2a6', flat: true, tag: 'stormLamp' }, { s: 'torus', r: 0.07, t: 0.008, arc: Math.PI, seg: [4, 10], at: [r2(HALL.x0 + 0.28), r2(y + 1.28), r2(HALL.z0 + 0.5)], c: '#3a3836', tag: 'stormLamp' });
    // 卫生间：垃圾桶
    P.push(cyl(1.78, 3.88, y, 0.1, 0.26, '#9aa3ab', 'wcBin', { rt: 0.12, seg: 10 }));
    // 厨房：灶上的烧水壶、挂着的锅、垃圾桶、冰箱上的字条贴、水杯
    { const K = KITCHEN, cx0 = K.x1 - 0.66, top = y + 0.9;
      // 2026-11-30 跟着后排灶眼往前让 5 厘米、小一号，别碰升起来的油烟机
      P.push({ s: 'lathe', pts: [[0.11, top + 0.02], [0.128, top + 0.08], [0.1, top + 0.18], [0.043, top + 0.215], [0, top + 0.225]], seg: 12, at: [r2(cx0 + 0.37), 0, -0.22], c: '#c7ccd1', tag: 'kettle' }, { s: 'torus', r: 0.08, t: 0.01, arc: Math.PI, seg: [4, 10], at: [r2(cx0 + 0.37), r2(top + 0.235), -0.22], rot: [0, Math.PI / 2, 0], c: '#2b2a2a', tag: 'kettle' }, { s: 'cyl', rt: 0.016, rb: 0.03, h: 0.12, seg: 6, at: [r2(cx0 + 0.24), r2(top + 0.13), -0.22], rot: [0, 0, 0.7], c: '#c7ccd1', tag: 'kettle' });

      for (let i = 0; i < 3; i++) { const hz = 0.59 + i * 0.16, hx = K.x1 - 0.1; P.push(cyl(hx + 0.07, hz, y + 1.72, 0.012, 0.1, '#6a6560', 'hangingPots', { seg: 4 }), { s: 'cyl', rt: 0.075 - i * 0.006, rb: 0.06 - i * 0.006, h: 0.03, seg: 12, at: [r2(hx), r2(y + 1.66), r2(hz)], rot: [0, 0, Math.PI / 2.1], c: ['#3a3836', '#7d5b45', '#b0b6bc'][i], tag: 'hangingPots' }); } // 2026-11-30 跟横杆一起挪到窗和门之间，三口锅

      P.push(cyl(K.x0 + 0.35, K.z1 - 0.35, y, 0.17, 0.5, '#7d858c', 'kitchenBin', { rt: 0.19, seg: 12 }), cyl(K.x0 + 0.35, K.z1 - 0.35, y + 0.5, 0.2, 0.03, '#5f666c', 'kitchenBin', { seg: 12 }));
      const nx = K.x1 - 0.73; // 2026-11-30 对开门冰箱的门面（比台面往外多出 7 厘米）；字条贴在右边那扇门上，左门是屏
      P.push(box(nx - 0.008, nx - 0.005, -1.97, -1.76, y + 1.3, 0.22, '#f6e58d', 'fridgeNote'), box(nx - 0.008, nx - 0.005, -1.72, -1.6, y + 1.36, 0.16, '#9fd3b4', 'fridgeNote'));
      P.push(cyl(9.15, 2.2, y + 0.95, 0.035, 0.1, '#e8833a', 'cups', { rt: 0.04, seg: 10 }), cyl(9.3, 2.25, y + 0.95, 0.035, 0.1, '#3f7fb0', 'cups', { rt: 0.04, seg: 10 }), cyl(9.43, 2.18, y + 0.95, 0.035, 0.1, '#ece9e2', 'cups', { rt: 0.04, seg: 10 })); } // 12-16 白的三妹的

    // 储物间：扫帚拖把靠着；洗衣间：晾衣架
    { const s = STORAGE; P.push({ s: 'cyl', rt: 0.015, rb: 0.015, h: 1.45, seg: 5, at: [r2(s.x0 + 0.3), r2(y + 0.74), -6.2], rot: [0.1, 0, 0.06], c: '#b89a78', tag: 'broom' }, { s: 'cone', r: 0.14, h: 0.3, seg: 8, at: [r2(s.x0 + 0.26), r2(y + 0.15), -6.13], c: '#c9b48a', tag: 'broom' }, { s: 'cyl', rt: 0.015, rb: 0.015, h: 1.4, seg: 5, at: [r2(s.x0 + 0.65), r2(y + 0.72), -6.2], rot: [0.08, 0, -0.05], c: '#8a7a64', tag: 'broom' }, soft(s.x0 + 0.55, s.x0 + 0.85, -6.25, -6.05, y, 0.1, '#d8d2c4', 'broom', 0.03), cyl(s.x0 + 1.15, -6.15, y, 0.16, 0.3, '#3f6f8f', 'broom', { rt: 0.2, seg: 10 })); }

    { const l = LAUNDRY, x0 = l.x0 + 1.3, x1 = l.x0 + 2.7, z = -9.8; // 11-28 往东挪了 0.8，西边隔出家政间

 for (const xx of [x0, x1]) P.push({ s: 'box', w: 0.03, h: 1.35, d: 0.6, at: [r2(xx), r2(y + 0.67), z], c: '#b0b6bc', tag: 'dryingRack' }); for (let k = 0; k < 5; k++) P.push({ s: 'cyl', rt: 0.01, rb: 0.01, h: r2(x1 - x0), seg: 4, at: [r2((x0 + x1) / 2), r2(y + 1.33), r2(z - 0.24 + k * 0.12)], rot: [0, 0, Math.PI / 2], c: '#b0b6bc', tag: 'dryingRack' });

 P.push(box(x0 + 0.15, x0 + 0.7, z - 0.13, z - 0.11, y + 0.8, 0.53, '#e8e1d2', 'dryingRack'), box(x0 + 0.8, x0 + 1.25, z + 0.11, z + 0.13, y + 0.92, 0.41, '#b7cbd8', 'dryingRack')); }
  }

  if (f === 2) {
    const sis = SISTER_ROOM, fish = FISH_ROOM;

    // 穿衣镜、拖鞋、床头的书
    for (const [mx, c, sx0, nx] of [[sis.x1 - 0.28, '#d9c7ad', FIXTURES.sisterRoom.bed.at[0], sis.x0 + 0.225], [fish.x0 + 0.28, '#c9d3d6', FIXTURES.fishRoom.bed.at[0], fish.x1 - 0.225]]) {
      P.push(box(mx - 0.04, mx + 0.04, -11.3, -10.75, y, 1.75, c, 'mirror'), box(mx + (mx < 0 ? -0.05 : 0.04), mx + (mx < 0 ? -0.04 : 0.05), -11.25, -10.8, y + 0.08, 1.6, '#e6f1f6', 'mirror', { flat: true }), box(mx - 0.16, mx + 0.16, -11.05, -11, y, 0.03, c, 'mirror'));
      const sz0 = mx < 0 ? -9.68 : -9.88; // 12-16 妹妹的拖鞋往床脚靠：东墙开了通三妹屋的门，走过去那条路在 z -9.4

      P.push(soft(sx0 - 0.28, sx0 - 0.1, sz0, sz0 + 0.26, y, 0.05, mx < 0 ? '#e8a06a' : '#7fa8c8', 'slippers', 0.02), soft(sx0 - 0.05, sx0 + 0.13, sz0, sz0 + 0.26, y, 0.05, mx < 0 ? '#e8a06a' : '#7fa8c8', 'slippers', 0.02));
      P.push(soft(nx - 0.11, nx + 0.11, -12.13 + 0.26, -12.13 + 0.39, y + 0.52, 0.03, mx < 0 ? '#8c3b2e' : '#2f5d7c', 'bedsideBook', 0.006));
    }

    // 12-16 三妹屋：床边一双白拖鞋、床头柜上一本书（穿衣镜没地方挂：西墙开了门、放着玻璃柜，东墙是窗）
    { const sx0 = FIXTURES.sanmeiRoom.bed.at[0], nx = SANMEI_ROOM.x1 - 0.225;

      P.push(soft(sx0 - 0.28, sx0 - 0.1, -9.68, -9.42, y, 0.05, '#eeeae4', 'slippers', 0.02), soft(sx0 - 0.05, sx0 + 0.13, -9.68, -9.42, y, 0.05, '#eeeae4', 'slippers', 0.02));
      P.push(soft(nx - 0.11, nx + 0.11, -12.13 + 0.26, -12.13 + 0.39, y + 0.52, 0.03, '#6b5a8e', 'bedsideBook', 0.006)); }

    // 读书层：地球仪
    { const [gx, gz] = polar(115, 2.6); P.push(cyl(gx, gz, y, 0.16, 0.03, WOOD.dark, 'globe', { seg: 12 }), cyl(gx, gz, y, 0.022, 0.75, WOOD.dark, 'globe', { seg: 6 }), ball(gx, y + 0.98, gz, 0.24, '#5f93b0', 'globe'), ball(gx + 0.08, y + 1.06, gz - 0.14, 0.1, '#7d9a55', 'globe'), { s: 'torus', r: 0.27, t: 0.01, arc: TAU, seg: [4, 20], at: [gx, r2(y + 0.98), gz], rot: [0, 0, 0.4], c: '#b08d57', tag: 'globe' }); }

    // 浴室：小板凳（湿区北头）、脏衣篮（干区进门这边）
    P.push(cyl(3.95, -6.86, y, 0.15, 0.3, '#b79a72', 'bathStool', { seg: 10 }));
    P.push(cyl(3.93, -7.28, y, 0.17, 0.5, '#c9b48a', 'hamper', { rt: 0.2, seg: 10 }));
    P.push(...terraceFurniture(y, WP.KITCHEN).map((p) => ({ ...p, real: true })));
  }

  return P;
}

/** 值班室的一对躺椅（2026-11-12）：每把坐直、放倒各一套，rooms3d.js 按她坐没坐、放没放倒挑一套显示。 */
export function watchRecliners() {
  const seat = SEATS.find((s) => s.n === '值班室的躺椅'), P = [];

  for (const who of Object.keys(seat.seats)) { // 12-16 白珑那把（银白的）也在
    const [x, z, face] = seat.seats[who];

    for (const back of [false, true]) P.push(...reclinerParts(x, z, F[3], face, { color: ({ sister: '#e39a5f', fish: '#5b8fbf', sanmei: '#d9dde6' })[who] || '#cccccc', back, tag: `recliner:watchRoom:${who}:${back ? 'back' : 'up'}` }));
  }

  return P;
}

/** 外廊两把椅子搬进值班室时放哪：靠东墙，「风大就搬进值班室」（src/home.js）。 */
export const storedChairs = () => [...chairParts(85, WP.FLOOR_R[3] - 1, F[3], '#e8833a', 'chair:sister'), ...chairParts(125, WP.FLOOR_R[3] - 1, F[3], '#3f7fb0', 'chair:fish'), ...chairParts(45, WP.FLOOR_R[3] - 1, F[3], '#e6e8ee', 'chair:sanmei')]; // 12-16 三妹的白椅子也搬进来

/** 每层的家具零件（第 4 层灯室和外廊在外面那套里就有）。 */
// ── 2026-11-10 老大添的：锻炼区（看鱼间）、直饮水机（厨房、二楼走廊）、全屋新风 ──────────
/** 一个朝向的小坐标系：x 是横向，z 是朝前。 */
const frame = (cx, cz, yaw) => (x, z) => [r2(cx + x * Math.cos(yaw) + z * Math.sin(yaw)), r2(cz - x * Math.sin(yaw) + z * Math.cos(yaw))];

function treadmill(cx, cz, y, yaw) {
  const at = frame(cx, cz, yaw), rot = [0, yaw, 0], T = 'treadmill';
  const bx = (x, z, yy, w, h, d, c, extra = {}) => { const [a, b] = at(x, z);

 return { s: 'box', w, h, d, at: [a, r2(yy), b], rot, c, tag: T, ...extra }; };

  return [
    bx(0, 0, y + 0.08, 0.82, 0.16, 1.8, '#3a3d42', { bev: 0.03 }), bx(0, -0.03, y + 0.165, 0.56, 0.02, 1.56, '#202226'),
    bx(-0.36, 0.74, y + 0.68, 0.06, 1.05, 0.06, '#55595f'), bx(0.36, 0.74, y + 0.68, 0.06, 1.05, 0.06, '#55595f'),
    bx(-0.36, 0.42, y + 1.03, 0.045, 0.045, 0.66, '#7d828a'), bx(0.36, 0.42, y + 1.03, 0.045, 0.045, 0.66, '#7d828a'),
    bx(0, 0.76, y + 1.24, 0.66, 0.24, 0.07, '#2c2e33', { bev: 0.015 }), bx(0, 0.72, y + 1.25, 0.44, 0.13, 0.012, '#5fd0c4', { flat: true })
  ];
}

function gymParts(y) {
  const P = [], G = FIXTURES.fishroom, yaw = yawOf(225);

  P.push(...treadmill(G.treadmill1.at[0], G.treadmill1.at[1], y, yaw), ...treadmill(G.treadmill2.at[0], G.treadmill2.at[1], y, yaw));
  // 哑铃架：靠东北的墙，三层
  { const [cx, cz] = G.dumbbells.at, ry = yawOf(35), at = frame(cx, cz, ry), T = 'dumbbells', rot = [0, ry, 0];

    for (const x of [-0.58, 0.58]) { const [a, b] = at(x, 0); P.push({ s: 'box', w: 0.06, h: 0.95, d: 0.4, at: [a, r2(y + 0.47), b], rot, c: '#3a3d42', tag: T, bev: 0.01 }); }

    for (const [i, h] of [0.24, 0.52, 0.8].entries()) {
      P.push({ s: 'box', w: 1.1, h: 0.03, d: 0.34, at: [cx, r2(y + h), cz], rot, c: '#55595f', tag: T });

      for (let k = 0; k < 4; k++) {
        const x = -0.42 + k * 0.28, [dx, dz] = at(x, 0), c = i === 2 ? '#3f7fb0' : i === 1 ? '#e8833a' : '#2c2e33', dd = 0.11 - i * 0.012;

        P.push({ s: 'box', w: 0.14, h: 0.03, d: 0.03, at: [dx, r2(y + h + 0.06), dz], rot, c: '#b0b6bc', tag: T });

        for (const e of [-0.07, 0.07]) { const [ex, ez] = at(x + e, 0); P.push({ s: 'box', w: 0.05, h: 0.1, d: dd, at: [ex, r2(y + h + 0.065), ez], rot, c, tag: T, bev: 0.01 }); }
      }
    } }

  // 龙门架：靠北墙，两根立柱带配重片，上面一道横梁、引体杆，两根拉索
  { const [cx, cz] = G.gantry.at, ry = yawOf(345), at = frame(cx, cz, ry), T = 'gantry', rot = [0, ry, 0], H = 2.3;
    const pt = (x, z, yy, w, h, d, c, extra = {}) => { const [a, b] = at(x, z);

 return { s: 'box', w, h, d, at: [a, r2(yy), b], rot, c, tag: T, ...extra }; };

    P.push(pt(0, 0, y + 0.03, 1.6, 0.06, 0.68, '#2c2e33'));

    for (const x of [-0.66, 0.66]) P.push(pt(x, 0.14, y + H / 2, 0.26, H, 0.26, '#3a3d42', { bev: 0.015 }), pt(x, -0.02, y + 0.55, 0.2, 0.9, 0.08, '#6b7078'), pt(x, -0.14, y + H - 0.14, 0.05, 0.05, 0.28, '#7d828a'), pt(x, -0.32, y + 1.25, 0.012, H - 0.45, 0.012, '#c9ced4'), pt(x, -0.32, y + 0.5, 0.14, 0.03, 0.03, '#2c2e33'));

    P.push(pt(0, 0.14, y + H - 0.04, 1.58, 0.09, 0.14, '#3a3d42', { bev: 0.015 }), pt(0, -0.05, y + H - 0.14, 1.1, 0.035, 0.035, '#b0b6bc')); }

  // 瑜伽垫
  { const [mx, mz] = G.mat.at, ry = yawOf(20); P.push({ s: 'box', w: 1.75, h: 0.012, d: 0.62, at: [mx, r2(y + 0.008), mz], rot: [0, ry, 0], c: '#7fa8b8', tag: 'yogaMat' }); }

  return P;
}

/** 直饮水机：faceAz 是出水口朝哪（方位角）。 */
function waterDispenser([cx, cz], y, faceAz) {
  const ry = yawOf(faceAz), at = frame(cx, cz, ry), rot = [0, ry, 0], T = 'waterDispenser';
  const pt = (z, yy, w, h, d, c, extra = {}) => { const [a, b] = at(0, z);

 return { s: 'box', w, h, d, at: [a, r2(yy), b], rot, c, tag: T, ...extra }; };

  return [pt(0, y + 0.55, 0.36, 1.1, 0.36, '#eef0ee', { bev: 0.02 }), pt(0.185, y + 0.92, 0.26, 0.2, 0.01, '#2c2e33'), pt(0.192, y + 0.93, 0.15, 0.05, 0.004, '#5fd0c4', { flat: true }), pt(0.17, y + 0.56, 0.3, 0.26, 0.03, '#6f7780'), pt(0.205, y + 0.71, 0.05, 0.06, 0.09, '#b0b6bc'), pt(0.2, y + 0.45, 0.3, 0.03, 0.14, '#55595f')];
}

/** 新风：每间常待的屋子顶上一只圆风口（剖开的那层在 3.05 米，风口挂在这下面）。 */
const FRESH_VENTS = Object.freeze({
  0: [[0.9, 1.2]], 1: [[2.4, 2], [7.8, 0.8], [12.4, 3], [0, -8], [-3.4, -9.5], [3.2, -9.2], [0.2, 4.4]], 2: [[-1.6, 2.2], [-1.2, -6.6], [-2.8, -10.4], [2.8, -10.4], [3.1, -6.6]], 3: [[1.2, 2.2]]
});

// ── 2026-11-28 老大：晾衣服有很多地方可以晾，她们自己挑（src/bathroom.js 的 HANG_SPOTS）。新添两个晾衣架 ─────────
// 这两件直接按真实坐标摆（real，不再挪）：位置是在放大后的图纸上找的空地（不压家具、离走的路至少 0.45 米、不出屋）；
// plan-design.js 的 FIXTURES 里也登记了（floorRack / foldRack），设计坐标换算过来正好落在这儿（scripts/test-home3d.mjs 那套一起查）。
// 上面挂什么、挂几件在 life3d.js 照数据画，挂衣服的杆用 dryRackBars。
export const DRY_RACKS = Object.freeze({
  floorRack: Object.freeze({ floor: 1, x: 3.43, z: -5.33, along: 'z', len: 0.74, wid: 0.3, h: 0.86, n: '除湿机旁的落地晾衣架' }), // 除湿机东边 0.6 米，晾衣杆底下（矮，杆上的衣服垂不到它）
  foldRack: Object.freeze({ floor: 1, x: -4.9, z: 0, along: 'z', len: 0.9, wid: 0.44, h: 1.08, n: '客厅的折叠晾衣架' }) // 客厅西墙边
});
const rackAt = (R) => (u, v, y) => (R.along === 'z' ? [r2(R.x + v), r2(y), r2(R.z + u)] : [r2(R.x + u), r2(y), r2(R.z + v)]); // u 顺着架子，v 横着

/** 晾衣架的零件：两头各一个人字架、顶上一根杆、两侧各一根杆、脚垫。 */
function dryRackParts(floor) {
  const P = [], steel = '#b9bfc5', dark = '#8a9199', y0 = F[floor];

  for (const [tag, R] of Object.entries(DRY_RACKS)) {
    if (R.floor !== floor) continue;

    const L = R.len / 2, W = R.wid / 2, top = y0 + R.h, at = rackAt(R), mid = y0 + R.h * 0.62;

    for (const u of [-L, L]) for (const v of [-W, W]) P.push({ s: 'tube', pts: [at(u, v, y0 + 0.01), at(u, v * 0.12, top)], r: [0.011], seg: [1, 4], c: steel, tag, real: true });

    P.push({ s: 'tube', pts: [at(-L, 0, top), at(L, 0, top)], r: [0.012], seg: [1, 4], c: steel, tag, real: true });

    for (const v of [-W * 0.62, W * 0.62]) P.push({ s: 'tube', pts: [at(-L, v, mid), at(L, v, mid)], r: [0.009], seg: [1, 4], c: steel, tag, real: true });
    for (const u of [-L, L]) P.push({ s: 'tube', pts: [at(u, -W * 0.7, y0 + 0.28), at(u, W * 0.7, y0 + 0.28)], r: [0.008], seg: [1, 3], c: dark, tag, real: true });
    for (const u of [-L, L]) for (const v of [-W, W]) { const [x, , z] = at(u, v, 0); P.push({ ...cyl(x, z, y0, 0.022, 0.024, '#55595f', tag, { seg: 6 }), real: true }); }
  }

  return P;
}

/** 晾衣架上能挂衣服的杆（真实坐标）：顶上一根、两侧两根。[{ a:[x,y,z], b:[x,y,z] }] */
export function dryRackBars(tag) {
  const R = DRY_RACKS[tag];

  if (!R) return [];

  const L = R.len / 2 - 0.03, W = R.wid / 2, y0 = F[R.floor], top = y0 + R.h, mid = y0 + R.h * 0.62, at = rackAt(R);

  return [{ a: at(-L, 0, top), b: at(L, 0, top) }, { a: at(-L, -W * 0.62, mid), b: at(L, -W * 0.62, mid) }, { a: at(-L, W * 0.62, mid), b: at(L, W * 0.62, mid) }];
}

// ── 2026-11-28 家政间（老大：家政间和洗衣间分开、干湿分离）：洗衣间西边隔出的一长条（plan-design.js 的 UTILITY）─────
// 北头湿区：铺瓷砖、有地漏，挡水的小门槛（5 厘米）和半截玻璃隔断；拖把池靠西墙，拖把挂在池子上面滴水，水桶放在湿区。
// 南头干区：家政柜、插在座上的吸尘器、挂扫帚簸箕抹布鸡毛掸子的墙钩。门在东边隔墙南头，通洗衣间。
// 都是真实坐标（real）：FIXTURES（plan-design.js）里写了 world，跟这里一致；life3d.js 画玻璃、滴水。
export const WET_ZONE = Object.freeze({ x0: 2.34, x1: 3.64, z0: -12.796, z1: -11.35, glassX1: 3.0, wallIn: 0.1 }); // wallIn：墙有厚度，东西离墙中线至少这么远 // 湿区；隔断玻璃从西墙到 glassX1，东边留口子进出

function utilityParts() {
  const y = F[1], P = [], T = (tag, p) => ({ ...p, tag, real: true }), steel = '#b0b6bc', W = WET_ZONE;
  // 湿区地面：浅色瓷砖、缝、地漏（tag 叫 floor：不算挡路的东西）
  P.push(T('floor', box(W.x0, W.x1, W.z0, W.z1, y + 0.003, 0.006, '#d5e2e7', 'floor')));

  for (let x = W.x0 + 0.3; x < W.x1; x += 0.3) P.push(T('floor', box(x - 0.004, x + 0.004, W.z0, W.z1, y + 0.0095, 0.001, '#a9bcc4', 'floor')));
  for (let z = W.z0 + 0.3; z < W.z1; z += 0.3) P.push(T('floor', box(W.x0, W.x1, z - 0.004, z + 0.004, y + 0.0095, 0.001, '#a9bcc4', 'floor')));

  P.push(T('floor', box(3.24, 3.36, -11.76, -11.64, y + 0.01, 0.003, '#7d858c', 'floor')));

  for (const dz of [-0.035, 0, 0.035]) P.push(T('floor', box(3.25, 3.35, -11.7 + dz - 0.006, -11.7 + dz + 0.006, y + 0.0125, 0.001, '#3a3d42', 'floor'))); // 地漏的缝
  // 挡水的门槛 + 半截玻璃隔断（玻璃本身在 life3d.js 画成透明的，这里是框）
  P.push(T('wetCurb', box(W.x0 + W.wallIn, W.x1 - W.wallIn, W.z1 - 0.03, W.z1 + 0.03, y, 0.05, '#c9d3d6', 'wetCurb')));

  for (const gx of [W.x0 + W.wallIn + 0.02, W.glassX1]) P.push(T('wetGlass', cyl(gx, W.z1, y + 0.05, 0.015, 1.2, steel, 'wetGlass', { seg: 6 })));

  P.push(T('wetGlass', box(W.x0 + W.wallIn, W.glassX1 + 0.015, W.z1 - 0.012, W.z1 + 0.012, y + 1.23, 0.025, steel, 'wetGlass')));
  // 拖把池：湿区西墙，方方的深池子落地，墙上一个龙头
  { const x0 = 2.4, x1 = 2.95, z0 = -12.65, z1 = -12.1, t = 'mopSink', cz = (z0 + z1) / 2;

    P.push(T(t, soft(x0, x1, z0, z1, y, 0.42, '#e9edef', t, 0.02)), T(t, box(x0 + 0.06, x1 - 0.06, z0 + 0.06, z1 - 0.06, y + 0.12, 0.31, '#9aa3ab', t)), T(t, cyl((x0 + x1) / 2, cz, y + 0.121, 0.03, 0.004, '#5f666c', t, { seg: 8 })));
    P.push(T(t, { s: 'cyl', rt: 0.015, rb: 0.015, h: 0.16, seg: 6, at: [2.48, r2(y + 0.85), r2(cz - 0.12)], rot: [0, 0, Math.PI / 2], c: steel, tag: t }), T(t, cyl(2.56, cz - 0.12, y + 0.74, 0.013, 0.11, steel, t, { seg: 6 })), T(t, box(2.4, 2.43, cz - 0.2, cz - 0.04, y + 0.8, 0.1, steel, t))); } // 龙头在北半边，南半边上面挂拖把
  // 池子上面的钩子：两把拖把头朝下挂着，拖把头悬在池子上方滴水
  { const t = 'mopHooks';

    P.push(T(t, box(2.36, 2.41, -12.62, -12.13, y + 1.55, 0.04, '#7a5434', t)));

    for (const [hz, c] of [[-12.3, '#e9edef'], [-12.16, '#cfe0ec']]) P.push(T(t, box(2.41, 2.46, hz - 0.01, hz + 0.01, y + 1.52, 0.04, '#3a3836', t)), T(t, cyl(2.48, hz, y + 0.72, 0.012, 0.82, steel, t, { seg: 6 })), T(t, box(2.42, 2.6, hz - 0.065, hz + 0.065, y + 0.48, 0.24, c, t))); }
  // 水桶：湿区东北角
  P.push(T('bucket', cyl(3.38, -12.57, y, 0.11, 0.28, '#3f7fb0', 'bucket', { rt: 0.13, seg: 12, open: true })), T('bucket', cyl(3.38, -12.57, y + 0.01, 0.105, 0.01, '#2f5d7c', 'bucket', { seg: 12 })), T('bucket', { s: 'torus', r: 0.13, t: 0.006, arc: Math.PI, seg: [3, 10], at: [3.38, r2(y + 0.28), -12.57], c: steel, tag: 'bucket' }));
  // 家政柜（干区）：上面两扇门关着，下面敞着四层，放喷壶、抹布、清洁剂
  { const x0 = 2.4, x1 = 2.95, z0 = -11.15, z1 = -10.25, t = 'utilityCabinet', c = '#d9d2c4';

    P.push(T(t, soft(x0, x1, z0, z0 + 0.03, y, 2, c, t, 0.008)), T(t, soft(x0, x1, z1 - 0.03, z1, y, 2, c, t, 0.008)), T(t, box(x0, x0 + 0.03, z0, z1, y, 2, c, t)), T(t, box(x0, x1, z0, z1, y + 1.97, 0.03, c, t)), T(t, box(x0, x1, z0, z1, y, 0.06, '#bdb5a6', t)));
    P.push(T(t, box(x1 - 0.02, x1, z0 + 0.02, (z0 + z1) / 2 - 0.005, y + 1.1, 0.86, '#e6e0d4', t)), T(t, box(x1 - 0.02, x1, (z0 + z1) / 2 + 0.005, z1 - 0.02, y + 1.1, 0.86, '#e6e0d4', t)), T(t, ball(x1 + 0.01, y + 1.5, (z0 + z1) / 2 - 0.05, 0.015, '#b08d57', t)), T(t, ball(x1 + 0.01, y + 1.5, (z0 + z1) / 2 + 0.05, 0.015, '#b08d57', t)));

    for (const h of [0.28, 0.56, 0.84, 1.1]) P.push(T(t, box(x0 + 0.03, x1 - 0.02, z0 + 0.03, z1 - 0.03, y + h, 0.025, c, t)));

    const goods = [[0.06, [['spray', '#7fb5d6'], ['spray', '#9fd3b4'], ['jug', '#e8c94f'], ['jug', '#6fa8dc']]], [0.305, [['cloth', '#e8a06a'], ['cloth', '#7fa8c8'], ['cloth', '#f3efe6'], ['sponge', '#e8c94f']]], [0.585, [['jug', '#c9a6dc'], ['spray', '#e06a5a'], ['box', '#f4efe4'], ['box', '#d9a273']]], [0.865, [['cloth', '#9fd3b4'], ['spray', '#7fb5d6'], ['jug', '#f0d9a8'], ['roll', '#fbfbf6']]]];

    for (const [h, row] of goods) row.forEach(([k, gc], i) => { const gz = z0 + 0.14 + i * 0.205, gx = 2.68, gy = y + h + 0.025;

      if (k === 'spray') P.push(T(t, cyl(gx, gz, gy, 0.04, 0.17, gc, t, { seg: 8 })), T(t, box(gx - 0.025, gx + 0.03, gz - 0.015, gz + 0.015, gy + 0.17, 0.05, '#ffffff', t)));
      else if (k === 'jug') P.push(T(t, soft(gx - 0.07, gx + 0.07, gz - 0.06, gz + 0.06, gy, 0.2, gc, t, 0.02)), T(t, cyl(gx + 0.03, gz, gy + 0.2, 0.02, 0.03, '#ffffff', t, { seg: 6 })));
      else if (k === 'cloth') P.push(T(t, soft(gx - 0.12, gx + 0.12, gz - 0.08, gz + 0.08, gy, 0.07, gc, t, 0.02)));
      else if (k === 'sponge') P.push(T(t, box(gx - 0.05, gx + 0.05, gz - 0.035, gz + 0.035, gy, 0.04, gc, t)));
      else if (k === 'roll') P.push(T(t, cyl(gx, gz, gy, 0.06, 0.12, gc, t, { seg: 10 })));
      else P.push(T(t, box(gx - 0.09, gx + 0.09, gz - 0.07, gz + 0.07, gy, 0.16, gc, t)));
    }); }
  // 干区的墙钩：扫帚、簸箕、抹布、鸡毛掸子（拖把挂在湿区）
  { const t = 'cleanHooks';

    P.push(T(t, box(2.36, 2.41, -10.05, -9.15, y + 1.5, 0.04, '#7a5434', t)));

    for (const hz of [-9.95, -9.7, -9.45, -9.25]) P.push(T(t, box(2.41, 2.46, hz - 0.01, hz + 0.01, y + 1.47, 0.04, '#3a3836', t)));

    P.push(T(t, cyl(2.47, -9.95, y + 0.25, 0.012, 1.25, '#b89a78', t, { seg: 6 })), T(t, box(2.42, 2.53, -10.08, -9.82, y + 0.05, 0.2, '#c9b48a', t))); // 扫帚
    P.push(T(t, box(2.42, 2.45, -9.82, -9.58, y + 1.06, 0.32, '#3f7fb0', t)), T(t, box(2.42, 2.46, -9.72, -9.68, y + 1.38, 0.1, '#3f7fb0', t))); // 簸箕
    P.push(T(t, box(2.42, 2.44, -9.53, -9.37, y + 1.18, 0.29, '#e8a06a', t))); // 抹布
    P.push(T(t, cyl(2.46, -9.25, y + 1.05, 0.01, 0.42, '#9b6b43', t, { seg: 6 })), T(t, ball(2.46, y + 0.9, -9.25, 0.07, '#a0522d', t, { sc: [1, 1.5, 1] }))); } // 鸡毛掸子
  // 吸尘器：立着插在充电座上（干区南头）
  { const t = 'vacuum';

    P.push(T(t, box(2.4, 2.7, -8.95, -8.65, y, 0.05, '#55595f', t)), T(t, box(2.4, 2.45, -8.9, -8.7, y + 0.05, 0.9, '#3a3d42', t)), T(t, cyl(2.52, -8.8, y + 0.06, 0.016, 1.05, '#b0b6bc', t, { seg: 6 })), T(t, cyl(2.52, -8.8, y + 0.55, 0.055, 0.28, '#e8833a', t, { seg: 10 })), T(t, box(2.47, 2.66, -8.9, -8.7, y + 0.05, 0.05, '#3a3d42', t)), T(t, cyl(2.52, -8.8, y + 1.08, 0.025, 0.12, '#2c2e33', t, { seg: 6 }))); }

  // 靠西墙的那几样整体离墙 6 厘米（墙有厚度，别嵌进去）
  return P.map((p) => (/^(mopSink|mopHooks|utilityCabinet|cleanHooks|vacuum)$/.test(p.tag) ? (p.s === 'tube' ? { ...p, pts: p.pts.map((q) => [r2(q[0] + 0.06), q[1], q[2]]) } : { ...p, at: [r2(p.at[0] + 0.06), p.at[1], p.at[2]] }) : p));
}

/** 扫地机器人的充电座（2026-11-28 老大：每层一台扫地机器人）：靠墙一个小立座、前面一块底板，朝屋里。at 座子贴墙的那点，face 朝屋里的方位角。 */
export const ROBOT_DOCKS = Object.freeze({
  0: Object.freeze({ room: 'fishroom', at: polar(50, WP.FLOOR_R[0] - 0.12), face: 230 }),
  1: Object.freeze({ room: 'laundry', at: [2.47, -7.25], face: 90 }), // 洗衣间西南角：家政间南墙和去北走廊的门中间
  2: Object.freeze({ room: 'reading', at: polar(300, WP.FLOOR_R[2] - 0.12), face: 120 }),
  3: Object.freeze({ room: 'watchRoom', at: polar(340, WP.FLOOR_R[3] - 0.12), face: 160 })
});
/** 机器人回座时停在哪（座子前面 0.24 米）、脸朝座子。 */
export const robotHome = (d) => { const a = (d.face * Math.PI) / 180;

  return [r2(d.at[0] + Math.sin(a) * 0.24), r2(d.at[1] - Math.cos(a) * 0.24)]; };

function robotDockParts(floor) {
  const d = ROBOT_DOCKS[floor];

  if (!d) return [];

  const y = F[floor], yaw = yawOf(d.face), a = (d.face * Math.PI) / 180, fwd = (k) => [r2(d.at[0] + Math.sin(a) * k), r2(d.at[1] - Math.cos(a) * k)], tag = `robotDock:${floor}`;
  const bx = (k, yy, w, h, dd, c, extra = {}) => { const [x, z] = fwd(k); return { s: 'box', w, h, d: dd, at: [x, r2(yy), z], rot: [0, yaw, 0], c, tag, real: true, ...extra }; };

  return [bx(0.04, y + 0.075, 0.3, 0.15, 0.08, '#f2f0ea', { bev: 0.02 }), bx(0.15, y + 0.006, 0.3, 0.012, 0.22, '#d9d6cf'), bx(0.085, y + 0.03, 0.06, 0.02, 0.01, '#b0b6bc'), bx(0.085, y + 0.11, 0.05, 0.012, 0.004, '#4cd964', { flat: true })];
}

function addedParts(floor) {
  const y = F[floor], P = [];

  if (floor === 0) P.push(...gymParts(y));

  if (floor === 1) {
    P.push(...waterDispenser(FIXTURES.kitchen.water.at, y, 0));
    const [ux, uz] = FIXTURES.storage.freshAir.at;

    P.push({ s: 'box', w: 0.95, h: 0.34, d: 0.5, at: [ux, r2(y + 2.55), uz], c: '#d9dcdf', tag: 'freshAirUnit', bev: 0.02 }, { s: 'box', w: 0.18, h: 0.1, d: 0.02, at: [ux, r2(y + 2.55), r2(uz + 0.26)], c: '#5fd0c4', flat: true, tag: 'freshAirUnit' });

    for (const dx of [-0.3, 0.3]) P.push(cyl(ux + dx, uz, y + 2.72, 0.07, 0.3, '#b9bdc2', 'freshAirUnit', { seg: 10 }));
  }

  if (floor === 2) P.push(...waterDispenser(FIXTURES.corridor.water.at, y, 90));

  P.push(...dryRackParts(floor), ...robotDockParts(floor));

  if (floor === 1) P.push(...utilityParts());

  const ventUp = floor === 0 ? 4.73 : 2.93; // 看鱼间下沉后层高变了，出风口贴新天花板
  for (const [vx, vz] of FRESH_VENTS[floor] || []) P.push(cyl(vx, vz, y + ventUp, 0.13, 0.02, '#e8e6e0', 'freshAirVent', { seg: 16 }), cyl(vx, vz, y + ventUp - 0.015, 0.08, 0.015, '#9aa0a6', 'freshAirVent', { seg: 16 }));

  return P;
}

export function floorParts(floor) {
  const base = ({ 0: floor0, 1: floor1, 2: floor2, 3: floor3 })[floor];

  if (!base) return [];

  const P = [...base(), ...decor(floor), ...addedParts(floor)];

  if (solidWalls) { const y = F[floor] + WALL_H.full, c = '#efe8da'; P.push(cyl(0, 0, y, WP.FLOOR_R[floor] + WALL, 0.04, c, 'ceiling', { seg: 48 }), box(WP.WING.x0 - 0.2, WP.WING.x1 + 0.2, WP.WING.z0 - 0.2, WP.WING.z1 + 0.1, y, 0.04, c, 'ceiling'), box(WP.ANNEX.x0 - 0.1, WP.ANNEX.x1 + 0.2, WP.ANNEX.z0, WP.ANNEX.z1 + 0.1, y, 0.04, c, 'ceiling'));

 if (floor === 2) P.push(box(WP.SANMEI_ROOM.x0, WP.SANMEI_ROOM.x1 + 0.2, WP.SANMEI_ROOM.z0 - 0.2, WP.SANMEI_ROOM.z1 + 0.1, y, 0.04, c, 'ceiling'));

 if (floor === 1) P.push(box(WP.KITCHEN.x0 - 0.1, WP.KITCHEN.x1, WP.KITCHEN.z0 - 0.1, WP.KITCHEN.z1 + 0.1, y, 0.04, c, 'ceiling'), box(WP.OWNER_ROOM.x0, WP.OWNER_ROOM.x1 + 0.1, WP.OWNER_ROOM.z0 - 0.1, WP.OWNER_ROOM.z1 + 0.1, y, 0.04, c, 'ceiling')); }

  return toWorld(P, floor);
}

// ── 东西（洗漱用品）：按 src/bathroom.js 的真实数据摆，她们自己添的也会出现 ───────
// 敞开放的地方才画一个个的东西；柜子里的（镜柜、浴室柜、药箱）关着，点开看。
const GOODS_SLOTS = Object.freeze({
  wcSink: { f: 1, x: 1.74, z: 2.78, y: 0.87, dx: 0.085, dz: 0.11, cols: 2, rows: 6 },
  wcShower: { f: 1, x: 3.76, z: 1.55, y: 1.14, dx: 0.12, dz: 0, cols: 5, rows: 1 },
  tubShelf: { f: 2, x: 5.05, z: BATH.z0 + 0.3, y: 1.14, dx: 0, dz: 0.2, cols: 1, rows: 9 },
  bathBasin: { f: 2, x: 2.36, z: BATH.z0 + 0.14, y: 0.87, dx: 0.095, dz: 0, cols: 12, rows: 1 },
  showerShelf: { f: 2, x: 5.05, z: -5.22, y: 1.14, dx: 0, dz: 0.13, cols: 1, rows: 6 }, // 2026-12-16 三妹的沐浴球进来是第六样：挨紧一点，还在架板（-5.28～-4.5）上
  dryerShelf: { f: 1, x: 4.93, z: -5.5, y: 1.8, dx: 0, dz: 0.17, cols: 1, rows: 8 },
  storageShelf: { f: 1, x: STORAGE.x1 - 0.5, z: -8.1, y: 0.93, dx: 0.16, dz: 0.14, cols: 3, rows: 3 },
  laundryShelf: { f: 1, x: LAUNDRY.x1 - 1.1, z: WING.z0 + 0.23, y: 1.39, dx: 0.17, dz: 0, cols: 7, rows: 1 }
});
const NAMED = [[/洗发/, '#7fb5d6'], [/护发/, '#e3b7c8'], [/沐浴/, '#f0d9a8'], [/身体乳/, '#f4e6cf'], [/浴盐/, '#cfe6ef'], [/洗手/, '#9fd3b4'], [/牙膏/, '#f4f4f4'], [/洗面/, '#d7ecf5'], [/洗衣液/, '#6fa8dc'], [/柔顺/, '#c9a6dc'], [/暖水袋/, '#c0604a']];
const hashColor = (name) => { let h = 7;

 for (const ch of String(name)) h = (h * 31 + ch.charCodeAt(0)) % 997;

 return ['#c9a26b', '#7d8f6a', '#b4574a', '#6f9db8', '#d0a26b', '#8a6a9a', '#e0c070'][h % 7]; };

const OWNER_C = { sister: '#e8833a', fish: '#3f7fb0', sanmei: '#ece4f6' }; // 2026-12-16 三妹的是白里带点淡紫
const colorOf = (it) => OWNER_C[it.owner] || NAMED.find(([re]) => re.test(it.name))?.[1] || hashColor(it.name);

/** 一样东西的小模型。 */
function goodsItem(it, x, z, y) {
  const c = colorOf(it), k = it.low ? 0.65 : 1, tag = 'goods';

  if (/牙刷/.test(it.name)) return [cyl(x, z, y, 0.008, 0.17, c, tag, { seg: 5 }), box(x - 0.01, x + 0.01, z - 0.01, z + 0.01, y + 0.17, 0.03, '#ffffff', tag)];
  if (/杯/.test(it.name)) return [cyl(x, z, y, 0.03, 0.08, c, tag, { rt: 0.036, seg: 10 })];
  if (/牙膏|洗面/.test(it.name)) return [{ s: 'box', w: 0.09, h: 0.03, d: 0.035, at: [r2(x), r2(y + 0.015), r2(z)], c, tag, bev: 0.01 }];
  if (/毛巾/.test(it.name)) return [soft(x - 0.06, x + 0.06, z - 0.04, z + 0.04, y, 0.07, c, tag, 0.02)];
  if (/暖水袋/.test(it.name)) return [{ s: 'box', w: 0.13, h: 0.04, d: 0.2, at: [r2(x), r2(y + 0.02), r2(z)], c, tag, bev: 0.015 }];
  if (/夹/.test(it.name)) return [box(x - 0.05, x + 0.05, z - 0.04, z + 0.04, y, 0.06, '#d9c7ad', tag)];

  return [cyl(x, z, y, 0.042, r2(0.16 * k), c, tag, { seg: 10 }), cyl(x, z, y + 0.16 * k, 0.018, 0.035, '#f4f4f0', tag, { seg: 6 }), box(x - 0.003, x + 0.003, z - 0.046, z - 0.04, y + 0.05 * k, 0.07 * k, '#f4f4f0', tag)];
}

/** 下棋小桌上的棋盘和棋子，照真实的棋局（src/chess-game.js 的 boardView）；没在下就一块空棋盘。 */
function chessPartsDesign(view) {
  const [cx, cz] = FIXTURES.living.chess.at, y = F[1] + 0.7, P = [], xq = view?.kind === 'xiangqi', files = xq ? 9 : 8, ranks = xq ? 10 : 8, cell = xq ? 0.056 : 0.07, w = (files - (xq ? 1 : 0)) * cell, d = (ranks - (xq ? 1 : 0)) * cell;
  const X = (f) => cx - w / 2 + (xq ? f : f + 0.5) * cell, Z = (r) => cz - d / 2 + (xq ? r : r + 0.5) * cell;

  P.push(box(cx - w / 2 - 0.035, cx + w / 2 + 0.035, cz - d / 2 - 0.035, cz + d / 2 + 0.035, y, 0.006, xq ? '#e2c58c' : '#e7dccb', 'chessBoard'));

  if (xq) {
    for (let f = 0; f < 9; f++) P.push(box(X(f) - 0.002, X(f) + 0.002, cz - d / 2, cz + d / 2, y + 0.006, 0.001, '#6b4a30', 'chessBoard'));
    for (let r = 0; r < 10; r++) P.push(box(cx - w / 2, cx + w / 2, Z(r) - 0.002, Z(r) + 0.002, y + 0.006, 0.001, '#6b4a30', 'chessBoard'));

    P.push(box(cx - w / 2 + 0.003, cx + w / 2 - 0.003, Z(4) + 0.003, Z(5) - 0.003, y + 0.0065, 0.001, '#e2c58c', 'chessBoard')); // 楚河汉界
  } else for (let r = 0; r < 8; r++) for (let f = 0; f < 8; f++) if ((r + f) % 2) P.push(box(X(f) - cell / 2, X(f) + cell / 2, Z(r) - cell / 2, Z(r) + cell / 2, y + 0.006, 0.001, '#3a2f2a', 'chessBoard'));

  const tall = { p: 0.04, r: 0.055, n: 0.06, b: 0.065, q: 0.075, k: 0.085 };

  for (const p of view?.pieces || []) {
    const light = p.c === 'w', px = X(view.flip ? files - 1 - p.x : p.x), pz = Z(view.flip ? ranks - 1 - p.y : p.y);

    if (xq) { P.push(cyl(px, pz, y + 0.007, 0.024, 0.016, '#efdcae', 'chessPiece', { seg: 12 }), cyl(px, pz, y + 0.023, 0.015, 0.001, light ? '#b3392e' : '#2b2320', 'chessPiece', { seg: 10 })); continue; }

    const h = tall[p.t] || 0.05, c = light ? '#f0e8d4' : '#2b2320';

    P.push(cyl(px, pz, y + 0.007, 0.022, h, c, 'chessPiece', { rt: 0.012, seg: 8 }), ball(px, y + 0.007 + h + 0.008, pz, p.t === 'p' ? 0.013 : 0.016, c, 'chessPiece'));
  }

  return P;
}

/** 这一层该摆的东西：bathroom 是 /api/daughters/home 的 bathroom 字段。 */
function goodsPartsDesign(bathroom, floor, chess = null) {
  const P = floor === 1 ? chessPartsDesign(chess) : [], y0 = F[floor];

  if (!bathroom || !Array.isArray(bathroom.places)) return P;

  const place = (id) => bathroom.places.find((p) => p.id === id)?.items.filter((it) => !it.empty) || [];

  for (const [id, s] of Object.entries(GOODS_SLOTS)) {
    if (s.f !== floor) continue;

    for (const [i, it] of place(id).slice(0, s.cols * s.rows).entries()) { const col = i % s.cols, row = Math.floor(i / s.cols); P.push(...goodsItem(it, s.x + col * s.dx, s.z + row * s.dz, y0 + s.y)); }
  }

  if (floor === 1) {
    const paper = place('wcPaper').find((it) => /纸/.test(it.name));

    if (paper) for (let i = 0; i < Math.min(3, Math.ceil(paper.qty)); i++) P.push(cyl(2.61, 3.93, y0 + 0.7 + i * 0.105, 0.05, 0.1, '#fbfbf6', 'goods', { seg: 12 }));

    for (const [i, it] of place('wcTowel').filter((it) => /巾/.test(it.name)).slice(0, 3).entries()) P.push(radial(123.5 + i * 4.5, FLOOR_R[1] - 0.1, y0 + 0.66, 0.34, 0.6, 0.04, colorOf(it), 'goods'));

    if (place('laundryShelf').some((it) => /篓/.test(it.name))) P.push(cyl(LAUNDRY.x1 - 1.3, WING.z0 + 0.55, y0, 0.2, 0.5, '#b89a78', 'goods', { rt: 0.25, seg: 12, open: true }));
    if (place('wcSink').some((it) => /擦手/.test(it.name))) P.push(box(2.26, 2.28, 2.85, 3.2, y0 + 0.42, 0.42, '#d8e4ea', 'goods'));
  }

  if (floor === 2) {
    const towels = place('towelRack').filter((it) => /巾/.test(it.name)).slice(0, 6), tight = towels.length > 4; // 2026-12-16 三妹来了，六条

    for (const [i, it] of towels.entries()) {
      const z = -5.48 + i * (tight ? 0.2 : 0.33) - (tight ? 0.05 : 0), hw = tight ? 0.09 : 0.14, rx = BATH_SPLIT + 0.12, c = colorOf(it);

      P.push(soft(rx - 0.02, rx + 0.02, z - hw, z + hw, y0 + 0.62, 0.6, c, 'goods', 0.008));
    }

    const paper2 = place('bathPaper').find((it) => /纸/.test(it.name));

    if (paper2) for (let i = 0; i < Math.min(3, Math.ceil(paper2.qty)); i++) P.push(cyl(BATH_SPLIT - 0.17, -5.49, y0 + 0.7 + i * 0.105, 0.05, 0.1, '#fbfbf6', 'goods', { seg: 12 }));
    if (bathroom.busy) P.push(box(BATH_SPLIT - 0.125, BATH_SPLIT - 0.11, -6.98, -6.78, y0 + 0.91, 0.26, '#d23b3b', 'goods', { flat: true }));
  }

  return P;
}

/**
 * 每间屋：在哪层、名牌挂哪（[x, z]）、她站哪（spot，[x, z]，脸朝哪 face）、点屋子用的地面（circle 圆心半径 / box 四边）。
 * 圆客厅、读书层这种圆屋子画在塔里；门厅、卫生间是圆客厅南边隔出来的小间（点的时候先认小间）。
 */
const C = (x, z, r) => ({ shape: 'circle', x, z, r });
const B = ({ x0, x1, z0, z1 }) => ({ shape: 'box', x0, x1, z0, z1 });
const spotAt = (az, d) => polar(az, d);
/** 红线那块（塔外皮和翼房南墙之间）：点的时候不能把塔里也算进去。 */
const annexArea = (x0, f) => ({ shape: 'annex', x0, x1: ANNEX.x1, z0: ANNEX.z0, z1: ANNEX.z1, R: FLOOR_R[f] + WALL });

// 第 7、8 个：一人一把的座位 { sister: [x, z, 脸朝], fish: [...] }、能不能放倒（2026-11-12 躺椅）
// 12-16 see：只认她那句话用的字，并进认字里（spot 是程序按座位名写的，认宽一点不碍事）；any：说坐没说坐哪就坐这个（logic.js 的 indoorPick）
const seatSpots = (room) => SEATS.filter((x) => x.room === room).map((x) => Object.assign([x.see ? new RegExp(`${x.re.source}|${x.see.source}`) : x.re, x.at[0], x.at[1], x.face, x.h, Boolean(x.solo), ...(x.seats ? [x.seats, Boolean(x.recline)] : [])], x.any ? { any: true } : {}));

/** 站位直接写真实坐标（2026-11-28 家政区那几处：靠墙的放大以后换算会跳）。 */
const W = (re, x, z, face) => Object.assign([re, x, z, face], { real: true });

const DESIGN_ROOMS = Object.freeze({
  fishroom: { floor: 0, label: [0.3, -1.6], spot: spotAt(232, 3.75), face: 240, spots: [...seatSpots('fishroom'), [/2号跑步机/, FIXTURES.fishroom.treadmill2.at[0], FIXTURES.fishroom.treadmill2.at[1], 225, 0, true], [/跑步机/, FIXTURES.fishroom.treadmill1.at[0], FIXTURES.fishroom.treadmill1.at[1], 225, 0, true], [/哑铃/, ...spotAt(35, 3.05), 35], [/龙门架/, ...spotAt(345, 2.85), 345], [/瑜伽|垫上/, FIXTURES.fishroom.mat.at[0], FIXTURES.fishroom.mat.at[1], 200]], area: C(0, 0, FLOOR_R[0]) },
  hall: { floor: 1, label: [0.2, 4.5], spot: [0.2, 4.4], face: 0, area: B(HALL) },
  wc: { floor: 1, label: [2.5, 3.5], spot: [2.45, 3.3], face: 0, spots: [[/淋浴|冲个?澡|洗个?澡/, 4.18, 2, 0], [/马桶|厕所|卫生间|憋|大号|小号|肚子/, 3.15, 2.95, 180], [/洗手|洗把?脸|刷牙|镜|吹头|吹风|梳头/, 2.45, 3.05, 270]], area: { shape: 'parts', parts: [B(WC), B(WC_EXT)], x0: WC.x0, x1: WC_EXT.x1, z0: WC_EXT.z0, z1: WC.z1 } },
  // spots：接口写了她在屋里哪儿（src/home.js 的 spot）就站那儿：[认字, x, z, 脸朝哪]
  living: { floor: 1, label: [2.9, -3], spot: [0.9, 1.75], face: 333, spots: [...seatSpots('living'), [/折叠晾衣架|晾衣架/, -4.15, 0, 270]], area: C(0, 0, FLOOR_R[1]) }, // 火边（12-16 矮桌挪到西边后，站在火南边朝着火）
  kitchen: { floor: 1, label: [8.2, -1.5], spot: [9.55, 0], face: 90, spots: [...seatSpots('kitchen'), [/长桌/, 7.6, 2, 0], [/水槽|洗碗|[碗杯碟盘锅].{0,12}洗(?!手)|洗.{0,3}[碗杯碟盘锅]/, 9.55, -1.3, 90], [/冰箱/, 9.4, -2.045, 90], [/灶台|灶前|灶边|掌勺|做(?:早|午|晚)?饭|做菜/, 9.55, 0, 90]], area: B(KITCHEN) }, // 站在灶台前，面朝东（冲着日出）；2026-11-30 洗碗机就在水槽边，站水槽前；开冰箱站冰箱前（加在最后，前面几个的参考图编号不变）
  owner: { floor: 1, label: [12.5, 1.9], spot: [12.5, 2.6], face: 270, spots: [...seatSpots('owner'), [/衣柜|换衣服|换好衣服|换身/, 13.2, 2, 0]], bed: [FIXTURES.owner.bed.at[0], FIXTURES.owner.bed.at[1], 0.62], area: B(OWNER_ROOM) },
  storage: { floor: 1, label: [-3.5, -7.2], spot: [-3.3, -6.6], face: 0, area: B(STORAGE) },
  northHall: { floor: 1, label: [0, -6.3], spot: [0.2, -6.15], face: 0, area: B(NORTH_HALL) },
  laundry: { floor: 1, label: [3.5, -7.2], spot: [3.3, -6.6], face: 0, spots: [[/洗衣机|烘干|烘好|[一二三123]号机|出机|机子/, 4.2, -4.95, 90], [/^(?!.*(?:落地|号杆)).*晾/, 3.3, -6.18, 180], [/落地晾衣架|落地架/, 3.02, -5.29, 270], [/一号杆/, 3.07, -6.34, 180], [/二号杆/, 3.37, -5.72, 180], [/三号杆/, 3.42, -5.32, 180]], area: { shape: 'parts', parts: [B(LAUNDRY), annexArea(ANNEX.x0, 1)], x0: LAUNDRY.x0, x1: LAUNDRY.x1, z0: LAUNDRY.z0, z1: ANNEX.z1 } },
  // 2026-11-28 家政间（干湿分离，从洗衣间西边隔出来）：站位直接写真实坐标
  utility: { floor: 1, label: [2.3, -9.3], spot: [3.25, -9.5], spotReal: true, face: 270, spots: [W(/家政柜/, 3.3, -10.7, 270), W(/拖把池/, 3.2, -12.3, 270), W(/湿区|地漏|水桶/, 3.25, -11.9, 0)], area: B(UTILITY) },
  reading: { floor: 2, label: [2, 1.6], spot: [0.8, 3.9], face: 180, spots: seatSpots('reading'), area: C(0, 0, FLOOR_R[2]) }, // 朝海的窗台座边上
  corridor: { floor: 2, label: [-3.4, -6.5], spot: [-3, -6.3], face: 90, area: { shape: 'parts', parts: [B(CORRIDOR), B(CORRIDOR_EAST)], x0: CORRIDOR.x0, x1: CORRIDOR_EAST.x1, z0: CORRIDOR_EAST.z0, z1: CORRIDOR.z1 } }, // 12-16 往北拐到白珑门口那截也算走廊
  // bed：床在哪（[x, z, 床面高]），睡着的时候躺在这儿，头朝北（枕头那头）
  sisterRoom: { floor: 2, label: [-2.6, -9.6], spot: [-1.9, -9.1], face: 90, spots: [...seatSpots('sisterRoom'), [/衣柜|换衣服|换好衣服|换身/, -1.2, -11, 0]], bed: [FIXTURES.sisterRoom.bed.at[0], FIXTURES.sisterRoom.bed.at[1], 0.62], area: B(SISTER_ROOM) }, // 晃晃椅边上
  fishRoom: { floor: 2, label: [2.6, -9.6], spot: [2.4, -9.2], face: 0, spots: [...seatSpots('fishRoom'), [/衣柜|换衣服|换好衣服|换身/, 1.2, -11, 0]], bed: [FIXTURES.fishRoom.bed.at[0], FIXTURES.fishRoom.bed.at[1], 0.62], area: B(FISH_ROOM) },
  sanmeiRoom: { floor: 2, label: [6.9, -9.6], spot: [6.6, -9.3], face: 90, spots: [...seatSpots('sanmeiRoom'), [/衣柜|换衣服|换好衣服|换身/, 6.15, -11, 0], [/门口/, 5.75, -8.45, 270] /* 12-16 门口：跟三妹私聊时站这儿 */], bed: [FIXTURES.sanmeiRoom.bed.at[0], FIXTURES.sanmeiRoom.bed.at[1], 0.62], area: B(SANMEI_ROOM) },
  middleDoor: { floor: 2, label: [0, -10.1], spot: [0, -10.1], face: 180, area: B({ x0: -0.5, x1: 0.5, z0: -10.6, z1: -9.6 }) },
  bath: { floor: 2, label: [2.95, -6.4], spot: [3.1, -6.3], face: 0, spots: [...seatSpots('bath'), [/淋浴|冲个?澡|洗个?澡/, 4.66, -4.6, 90], [/马桶|厕所|憋|大号|小号|肚子/, 2.5, -5.08, 90], [/洗手|洗把?脸|刷牙|镜|吹头|吹风|梳头/, 2.9, -6.72, 0], [/毛巾架/, 4.024, -5.5, 270]], area: { shape: 'parts', parts: [B(BATH), annexArea(BATH_WC_X0, 2)], x0: BATH_WC_X0, x1: BATH.x1, z0: BATH.z0, z1: ANNEX.z1 } },
  watchRoom: { floor: 3, label: [0.9, 1.9], spot: spotAt(222, 2.9), face: 235, spots: seatSpots('watchRoom'), area: C(0, 0, FLOOR_R[3]) } // 小桌边
});

/** 屋子点的时候认哪间：给一个地面上的点 [x, z] 和楼层，先认小间（门厅、卫生间、中间那道门），再认大屋。 */
export function roomAt(floor, x, z) {
  const inRect = (a) => x >= a.x0 && x <= a.x1 && z >= a.z0 && z <= a.z1;
  const inside = (a) => (a.shape === 'circle' ? Math.hypot(x - a.x, z - a.z) <= a.r : a.shape === 'parts' ? a.parts.some(inside) : a.shape === 'annex' ? inRect(a) && Math.hypot(x, z) >= a.R : inRect(a));
  const list = Object.entries(ROOMS).filter(([, r]) => r.floor === floor);
  const size = (a) => (a.shape === 'circle' ? Math.PI * a.r * a.r : (a.x1 - a.x0) * (a.z1 - a.z0));

  list.sort((p, q) => size(p[1].area) - size(q[1].area));

  return list.find(([, r]) => inside(r.area))?.[0] || '';
}

/**
 * 家具能点（2026-11-05 老大：点厨房的桌子餐具就出现上面有的东西、点书柜打开图书馆、点衣柜看衣柜……都在 3D 家页面里浮出来，不跳页）。
 * 零件的 tag → 点了弹哪个悬浮栏。kitchen 的 places 是厨房数据（src/kitchen.js）里的放东西的地方 id；bathroom 的 places 是 src/bathroom.js 的。
 */
export const FURNITURE = Object.freeze({
  longTable: { panel: 'kitchen', title: '长桌', places: ['table'], dishes: true },
  fridge: { panel: 'kitchen', title: '冰箱', places: ['fridge', 'freezer'] },
  riceJar: { panel: 'kitchen', title: '米缸', places: ['riceJar'] },
  teaCabinet: { panel: 'kitchen', title: '茶柜', places: ['teaCabinet'], tea: true },
  stove: { panel: 'kitchen', title: '灶台', places: ['stove', 'sill'] },
  stoveFront: { panel: 'kitchen', title: '灶台', places: ['stove', 'sill'] },
  counter: { panel: 'kitchen', title: '案台和橱柜', places: ['counter', 'cupboard', 'spiceRack', 'hooks'] },
  sink: { panel: 'kitchen', title: '水槽', places: ['basket'], sink: true },
  dishwasher: { panel: 'kitchen', title: '洗碗机和水槽', places: ['basket'], sink: true }, // 2026-11-30 智能厨房
  fridgeScreen: { panel: 'kitchen', title: '冰箱', places: ['fridge', 'freezer'] },
  bookshelf: { panel: 'library', title: '书架（图书馆）', each: true },
  books: { panel: 'library', title: '书架（图书馆）', each: true },
  notebookShelf: { panel: 'library', title: '小书架（图书馆）' },
  'wardrobe:sister': { panel: 'wardrobe', who: 'sister', title: '姐姐的衣柜' },
  'wardrobe:fish': { panel: 'wardrobe', who: 'fish', title: '妹妹的衣柜' },
  'wardrobe:sanmei': { panel: 'wardrobe', who: 'sanmei', title: '白珑的衣柜' }, // 12-16 白珑的衣柜也能点
  logbook: { panel: 'watchlog', title: '守灯日志' },
  watchTable: { panel: 'watchlog', title: '守灯日志' },
  'bed:sister': { panel: 'person', who: 'sister', title: '姐姐的床' },
  'bed:fish': { panel: 'person', who: 'fish', title: '妹妹的床' },
  'bed:sanmei': { panel: 'person', who: 'sanmei', title: '白珑的床' },
  arcTable: { panel: 'tea', title: '弧形矮桌（喝茶的地方）', box: [-2.65, -0.8, -1.5, 2.55, 0.6] } /* 12-16 转到火西边；x 只到 -1.5，不罩住火塘（石圈半径 1.25） */, // 半圈桌子按零件算外框不准，给个实的：[x0, z0, x1, z1, 高]
  cushion: { panel: 'tea', title: '弧形矮桌（喝茶的地方）', each: true },
  // 洗漱和日用品（2026-11-08）
  washbasin: { panel: 'bathroom', title: '洗手池', places: ['wcSink'] },
  wcCabinet: { panel: 'bathroom', title: '镜柜', places: ['wcCabinet'] },
  wcPaper: { panel: 'bathroom', title: '纸巾架', places: ['wcPaper'] },
  toilet: { panel: 'bathroom', title: '马桶', places: ['wcPaper'] },
  bathtub: { panel: 'bathroom', title: '浴缸', places: ['tubShelf'], status: true },
  tubShelf: { panel: 'bathroom', title: '浴缸边的架子', places: ['tubShelf'] },
  towelRack: { panel: 'bathroom', title: '毛巾架', places: ['towelRack'] },
  bathCabinet: { panel: 'bathroom', title: '浴室柜', places: ['bathCabinet'] },
  occupiedSign: { panel: 'bathroom', title: '浴室门口的牌子', places: [], status: true },
  medBox: { panel: 'bathroom', title: '药箱', places: ['medBox'] },
  storageShelf: { panel: 'bathroom', title: '储物间的架子', places: ['storageShelf'] },
  laundryShelf: { panel: 'bathroom', title: '洗衣机上面的架子', places: ['laundryShelf'] },
  washer: { panel: 'bathroom', title: '洗衣机', places: ['laundryShelf', 'dryerShelf'] },
  dryer: { panel: 'bathroom', title: '烘干机', places: ['dryerShelf'] },
  dryerShelf: { panel: 'bathroom', title: '烘干机上面的架子', places: ['dryerShelf'] },
  dryLine: { panel: 'bathroom', title: '晾衣区', places: ['dryerShelf'] },
  wcShower: { panel: 'bathroom', title: '一楼淋浴间', places: ['wcShower'] },
  wcShowerShelf: { panel: 'bathroom', title: '淋浴间的架子', places: ['wcShower'] },
  wcTowel: { panel: 'bathroom', title: '毛巾杆', places: ['wcTowel'] },
  bathBasin: { panel: 'bathroom', title: '洗手台', places: ['bathBasin'] },
  bathMirror: { panel: 'bathroom', title: '洗手台上面的镜柜', places: ['bathMirror'] },
  bathToilet: { panel: 'bathroom', title: '马桶', places: ['bathPaper'] },
  bathPaper: { panel: 'bathroom', title: '纸巾架', places: ['bathPaper'] },
  bathShower: { panel: 'bathroom', title: '二楼淋浴间', places: ['showerShelf'], status: true },
  showerShelf: { panel: 'bathroom', title: '淋浴间的架子', places: ['showerShelf'] },
  bathLinen: { panel: 'bathroom', title: '布草柜', places: ['bathLinen'] },
  fishDesk: { panel: 'fishlog', title: '看鱼日记' },
  // 2026-11-28：两个新晾衣架点开看上面晾着什么；家政区；每层扫地机器人的充电座
  floorRack: { panel: 'bathroom', view: 'hang', title: '除湿机旁的落地晾衣架', spot: 'rack' },
  foldRack: { panel: 'bathroom', view: 'hang', title: '客厅的折叠晾衣架', spot: 'livingRack' },
  utilityCabinet: { panel: 'bathroom', title: '家政柜', places: ['utilityCabinet'] },
  mopSink: { panel: 'bathroom', title: '拖把池', places: ['mopSink'] },
  mopHooks: { panel: 'bathroom', title: '拖把池上面挂拖把的钩子', places: ['mopSink'] },
  cleanHooks: { panel: 'bathroom', title: '挂扫帚簸箕抹布的墙钩', places: ['mopSink'] },
  vacuum: { panel: 'bathroom', title: '吸尘器', places: ['utilityCabinet'] },
  bucket: { panel: 'bathroom', title: '水桶', places: ['mopSink'] },
  'robotDock:0': { panel: 'bathroom', view: 'robot', title: '扫地机器人的充电座', floor: 0 },
  'robotDock:1': { panel: 'bathroom', view: 'robot', title: '扫地机器人的充电座', floor: 1 },
  'robotDock:2': { panel: 'bathroom', view: 'robot', title: '扫地机器人的充电座', floor: 2 },
  'robotDock:3': { panel: 'bathroom', view: 'robot', title: '扫地机器人的充电座', floor: 3 }
});

/** 每层剖开看时剖在哪（y）：这层地面往上 3.05 米，家具不剪，只剪穿层的柱子、楼梯。 */
export const cutHeight = (floor) => r2((F[floor] ?? F[1]) + (floor === 0 ? 4.85 : 3.05));
export const FLOOR_NAMES = Object.freeze({ 0: '看鱼间', 1: '一层', 2: '二层', 3: '值班室' });
export const FLOOR_Y = Object.freeze({ 0: F[0], 1: F[1], 2: F[2], 3: F[3] });


/**
 * 某层能点的家具：[{ tag, ...FURNITURE[tag], min:[x,y,z], max:[x,y,z] }]，同一个 tag 的零件合成一个外框（点的时候用）；
 * each 的（一圈书架、一圈坐垫）一件一个外框，不然合起来的框会把整间屋都罩住。boundsOf 由调用方给（chibi.js 的 partsBounds）。
 */
export function furnitureOf(floor, boundsOf) {
  const groups = new Map();

  for (const [i, p] of floorParts(floor).entries()) {
    const f = FURNITURE[p.tag];

    if (!f) continue;

    const key = f.each ? `${p.tag}#${i}` : p.tag;

    if (!groups.has(key)) groups.set(key, { tag: p.tag, parts: [] });

    groups.get(key).parts.push(p);
  }

  return [...groups.values()].map(({ tag, parts }) => {
    const f = FURNITURE[tag];

    if (f.box) { const [x0, z0, x1, z1, h] = f.box, y = FLOOR_Y[floor];

 return { tag, ...f, min: [x0, y, z0], max: [x1, r2(y + h), z1] }; }

    const b = boundsOf(parts);

    return { tag, ...f, min: b.min.map(r2), max: b.max.map(r2) };
  });
}

// ── 放大（2026-11-10 老大：灯塔拉大、屋里宽敞，家具别一起大）──────────────────
// 上面的 floor0～3、decor、addedParts 摆家具用的都是设计坐标（plan-design.js）；墙、地面、门窗直接按真实图纸（plan.js）生成。
// 这里把家具挪到真实位置：相接的零件算一件，整件平移，尺寸不变。靠墙的跟墙走（离墙的距离不变），其余按中心跟着所在的区走（塔里不动，翼房、厨房放大，见 plan.js）。
// 已经是真实坐标的零件（结构，或者照真实图纸生成的）
const BUILT_REAL = new Set(['floor', 'wall', 'panoramaGlass', 'panorama', 'doorFrame', 'windowSill', 'door', 'windowGlass', 'windowFrame', 'ownerDoor', 'terraceDoor', 'terraceRail', 'ceiling', 'bookshelf', 'books', 'warmColumn']);
const spiralShift = [r2(WP.STAIR.c[0] - STAIR.c[0]), r2(WP.STAIR.c[1] - STAIR.c[1])];
const stairShift = [0, WP.STAIR_DZ];
// 楼梯上下层要对齐，不按相接算，整段一起走
const FIXED_SHIFT = Object.freeze({ fireplace: [0, 0], fireLogs: [0, 0], fire: [0, 0], firewood: [0, 0], poker: [0, 0], spiralPole: spiralShift, spiralStep: spiralShift, spiralRail: spiralShift, straightStair: stairShift, stairRail: stairShift, stairHole: stairShift });
// 这几样跟下面的家具不算一件（地毯铺在脚下，新风口在天花板上）
const LOOSE = new Set(['rug', 'freshAirVent', 'rope', 'treadmill']);
// 成套的东西（桌子和凳子隔着一点缝），算一件，不然缝会被拉大
const SETS = [['longTable', 'bench', 'longTableDeco'], ['chessTable', 'chessStool'], ['arcTable', 'cushion', 'teaOnTable'], ['piano', 'pianoBench'], ['watchTable', 'watchChair', 'logbook', 'watchLamp', 'blanket'], ['fishDesk', 'fishStool', 'fishChart'], ['readingLamp', 'readingChair'], ['fishTable', 'sofa'], ['stove', 'kettle'], ['hooks', 'hangingPots']]; // 2026-11-30 烧水壶的壶身（lathe）外框算不准，跟灶台算一件，别跟壶嘴、把手错开；东墙挂的几口锅跟挂钩算一件
const setOf = (tag) => SETS.findIndex((x) => x.includes(tag));
const WALL_NEAR = 0.32, SPOT_NEAR = 0.75;

const RECTS = Object.freeze({
  0: [],
  1: [HALL, WC, WC_EXT, STORAGE, NORTH_HALL, LAUNDRY, ANNEX, KITCHEN, OWNER_ROOM],
  2: [{ ...BATH, x1: BATH_SPLIT }, { ...BATH, x0: BATH_SPLIT }, { ...ANNEX, x0: BATH_WC_X0, x1: BATH_SPLIT }, { ...ANNEX, x0: BATH_SPLIT }, CORRIDOR, SISTER_ROOM, FISH_ROOM, KITCHEN],
  3: [],
});

function boxExtent(p) {
  const yaw = p.rot?.[1] || 0, c = Math.abs(Math.cos(yaw)), s = Math.abs(Math.sin(yaw));

  return [(p.w / 2) * c + (p.d / 2) * s, (p.w / 2) * s + (p.d / 2) * c];
}

function roundExtent(p) {
  const base = p.s === 'cyl' ? Math.max(p.rt, p.rb) : p.s === 'torus' ? p.r + p.t : p.s === 'rock' ? 1 : p.r || 0.3;
  const k = p.sc ? Math.max(p.sc[0], p.sc[2]) : 1;
  const laid = p.s === 'cyl' && (p.rot?.[0] || p.rot?.[2]) ? p.h / 2 : 0;

  return Math.max(base * k, laid);
}

function pointsOf(p) {
  if (p.s === 'tube') return p.pts;

  if (p.s !== 'arc') return null;

  const out = [];

  for (let i = 0; i <= 8; i++) { const a = ((p.a0 + ((p.a1 - p.a0) * i) / 8) * Math.PI) / 180;

 for (const r of [p.ri, p.ro]) out.push([Math.sin(a) * r, p.y, -Math.cos(a) * r], [Math.sin(a) * r, p.y + p.h, -Math.cos(a) * r]); }

  return out;
}

/** 零件占的范围 [x0, x1, z0, z1, y0, y1]。 */
function extentOf(p) {
  const pts = pointsOf(p);

  if (pts) { const xs = pts.map((q) => q[0]), ys = pts.map((q) => q[1]), zs = pts.map((q) => q[2]);

    return [Math.min(...xs), Math.max(...xs), Math.min(...zs), Math.max(...zs), Math.min(...ys), Math.max(...ys)]; }

  const [x, y, z] = p.at;
  const [hx, hz] = p.s === 'box' ? boxExtent(p) : [roundExtent(p), roundExtent(p)];
  const hy = (p.h || 2 * roundExtent(p)) / 2;

  return [x - hx, x + hx, z - hz, z + hz, y - hy, y + hy];
}

const touches = (a, b, eps = 0.012) => a[0] <= b[1] + eps && b[0] <= a[1] + eps && a[2] <= b[3] + eps && b[2] <= a[3] + eps && a[4] <= b[5] + eps * 4 && b[4] <= a[5] + eps * 4;

/** 一条轴上：靠墙的跟墙走，两边都靠或都不靠就按中心。 */
function axisShift([lo, hi], [wlo, whi], [a0, a1], c, wc) {
  const nearLo = Math.abs(a0 - lo) < WALL_NEAR, nearHi = Math.abs(hi - a1) < WALL_NEAR;

  if (nearLo === nearHi || a1 - a0 > 0.55 * (hi - lo)) return wc - c; // 占了大半面墙的（一排橱柜）按中心

  return nearLo ? wlo - lo : whi - hi;
}

function clusterShift(floor, [x0, x1, z0, z1], loose = false) {
  const cx = (x0 + x1) / 2, cz = (z0 + z1) / 2, room = RECTS[floor].find((r) => cx >= r.x0 && cx <= r.x1 && cz >= r.z0 && cz <= r.z1);

  const [wx, wz] = WP.housePoint(cx, cz, floor);

  if (room && !loose) { const w = WP.houseRect(room, floor);

    return [axisShift([room.x0, room.x1], [w.x0, w.x1], [x0, x1], cx, wx), axisShift([room.z0, room.z1], [w.z0, w.z1], [z0, z1], cz, wz)]; }

  return [wx - cx, wz - cz];
}

/** 把一层的家具零件分成一件一件：[{ list: 零件序号, box: 范围, shift: [dx, dz] }]。 */
function furniturePieces(parts, floor) {
  const items = [];

  const roomIndex = (e) => { const cx = (e[0] + e[1]) / 2, cz = (e[2] + e[3]) / 2;

 return RECTS[floor].findIndex((r) => cx >= r.x0 && cx <= r.x1 && cz >= r.z0 && cz <= r.z1); };

  for (const [i, p] of parts.entries()) { if (!BUILT_REAL.has(p.tag) && !p.real && !FIXED_SHIFT[p.tag]) { const ext = extentOf(p); items.push({ i, ext, cls: LOOSE.has(p.tag) ? p.tag : 'piece', room: roomIndex(ext) }); } }

  items.sort((a, b) => a.ext[0] - b.ext[0]);

  const up = items.map((_, k) => k);
  const find = (k) => { let n = k;

 while (up[n] !== n) { up[n] = up[up[n]]; n = up[n]; }

 return n; };

  for (let a = 0; a < items.length; a++) {
    for (let b = a + 1; b < items.length && items[b].ext[0] <= items[a].ext[1] + 0.012; b++) {
      if (items[a].cls === items[b].cls && items[a].room === items[b].room && touches(items[a].ext, items[b].ext)) up[find(a)] = find(b);
    }
  }

  const setHead = new Map();

  for (const [k, it] of items.entries()) { const set = setOf(parts[it.i].tag);

 if (set >= 0) { if (setHead.has(set)) up[find(k)] = find(setHead.get(set)); else setHead.set(set, k); } }

  const groups = new Map();

  for (const [k, it] of items.entries()) { const root = find(k);

 if (!groups.has(root)) groups.set(root, []);

 groups.get(root).push(it); }

  return [...groups.values()].map((g) => {
    const box = [Math.min(...g.map((it) => it.ext[0])), Math.max(...g.map((it) => it.ext[1])), Math.min(...g.map((it) => it.ext[2])), Math.max(...g.map((it) => it.ext[3]))];

    return { list: g.map((it) => it.i), box, loose: g[0].cls !== 'piece', shift: clusterShift(floor, box, g[0].cls !== 'piece') };
  });
}

function moved(p, [dx, dz]) {
  const x = r2(dx), z = r2(dz);

  if (p.s === 'tube') return { ...p, pts: p.pts.map(([a, b, c]) => [r2(a + x), b, r2(c + z)]) };
  if (p.s === 'arc') return { ...p, at: [x, 0, z] };

  return { ...p, at: [r2(p.at[0] + x), p.at[1], r2(p.at[2] + z)] };
}

/** 设计坐标的一层 → 真实位置。 */
function toWorld(parts, floor) {
  const out = [...parts];

  for (const piece of furniturePieces(parts, floor)) for (const i of piece.list) out[i] = moved(parts[i], piece.shift);

  for (const [i, p] of parts.entries()) { if (FIXED_SHIFT[p.tag]) out[i] = moved(p, FIXED_SHIFT[p.tag]); }

  return out;
}

const designFloor = (floor) => [...({ 0: floor0, 1: floor1, 2: floor2, 3: floor3 })[floor](), ...decor(floor), ...addedParts(floor)];
const piecesCache = new Map();
const piecesOf = (floor) => { if (!piecesCache.has(floor)) piecesCache.set(floor, furniturePieces(designFloor(floor), floor));

 return piecesCache.get(floor); };

/** 测试和调试用：这一层的家具一件件是什么、在哪、挪了多少。 */
export const furniturePieceList = (floor) => { const parts = designFloor(floor);

  return furniturePieces(parts, floor).map((x) => ({ box: x.box, shift: x.shift, tags: [...new Set(x.list.map((i) => parts[i].tag))] })); };

/** 设计坐标的一个点（座位、站的地方、小摆件）→ 真实位置：挨着哪件家具就跟它走，不挨着就按比例外推。 */
export function worldPoint(floor, x, z) {
  let best = null, bestD = SPOT_NEAR, bestArea = Infinity;

  for (const piece of piecesOf(floor)) {
    if (piece.loose) continue; // 地毯、吊的东西不算

    const [x0, x1, z0, z1] = piece.box, d = Math.hypot(Math.max(x0 - x, 0, x - x1), Math.max(z0 - z, 0, z - z1));

    const area = (x1 - x0) * (z1 - z0); // 叠在一起的挑小的那件（点在矮柜上，别算到大桌子头上）

    if (d < bestD || (d === bestD && area < bestArea)) { best = piece; bestD = d; bestArea = area; }
  }

  return best ? [r2(x + best.shift[0]), r2(z + best.shift[1])] : WP.housePoint(x, z, floor);
}

const scaleArea = (a, floor) => {
  if (a.shape === 'circle') return a;

  const box = { ...a, ...WP.houseRect(a, floor) };

  if (a.parts) box.parts = a.parts.map((p) => scaleArea(p, floor));

  return box;
};

/** 一人一把的座位换到真实坐标。 */
const seatsAt = (seats, at) => Object.fromEntries(Object.entries(seats).map(([who, [x, z, face]]) => [who, [...at(x, z), face]]));

export const ROOMS = Object.freeze(Object.fromEntries(Object.entries(DESIGN_ROOMS).map(([id, r]) => {
  const at = (x, z) => worldPoint(r.floor, x, z), out = { ...r, label: WP.housePoint(r.label[0], r.label[1], r.floor), spot: r.spotReal ? [...r.spot] : at(...r.spot) };

  if (r.spots) out.spots = r.spots.map((row) => { const [re, x, z, ...rest] = row, o = [re, ...(row.real ? [x, z] : at(x, z)), ...rest];

    if (rest[3]) o[6] = seatsAt(rest[3], at);
    if (row.any) o.any = true; // 12-16 说坐没说坐哪就坐这个

    return o; });
  if (r.bed) out.bed = [...at(r.bed[0], r.bed[1]), r.bed[2]];
  if (r.area) out.area = scaleArea(r.area, r.floor);

  return [id, out];
})));

/** 能坐的地方、屋里的大件的真实位置（放大以后跟着家具走）。 */
const OUTDOOR_SEATS = Object.entries(OUTDOOR_PLACES).filter(([, p]) => p.re).map(([n, p]) => ({ room: p.room, n, re: p.re, at: p.at, face: p.face, h: p.h, ...(p.solo ? { solo: true } : {}), ...(p.recline ? { recline: true } : {}), ...(p.bed ? { bed: true } : {}), ...(p.seats ? { seats: p.seats } : {}) }));
export const SEATS_WORLD = Object.freeze([...SEATS.map((s) => { const at = (x, z) => worldPoint(ROOMS[s.room].floor, x, z);

  return { ...s, at: at(s.at[0], s.at[1]), ...(s.seats ? { seats: seatsAt(s.seats, at) } : {}) }; }), ...OUTDOOR_SEATS]);
export const FIXTURES_WORLD = Object.freeze(Object.fromEntries(Object.entries(FIXTURES).map(([room, items]) => [room, Object.freeze(Object.fromEntries(Object.entries(items).map(([k, v]) => [k, { ...v, at: v.world ? [...v.world] : worldPoint(ROOMS[room].floor, v.at[0], v.at[1]) }])))])));
export { SEATS_WORLD as SEATS, FIXTURES_WORLD as FIXTURES };

/** 洗漱用品、棋子：跟着底下的家具走。 */
export function goodsParts(bathroom, floor, chess = null) {
  return goodsPartsDesign(bathroom, floor, chess).map((p) => { const [x, z] = worldPoint(floor, p.at[0], p.at[2]);

    return moved(p, [x - p.at[0], z - p.at[2]]); });
}

export const chessParts = (view) => chessPartsDesign(view).map((p) => { const [x, z] = worldPoint(1, p.at[0], p.at[2]);

  return moved(p, [x - p.at[0], z - p.at[2]]); });
export {BASE_Y} from './logic.js';
import { OUTDOOR_PLACES } from './logic.js';
