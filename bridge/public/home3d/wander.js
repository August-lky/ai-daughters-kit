// 3D 家：在岛上到处走（2026-11-20 老大：「女儿们在家那里只能沿着固定路线走走，改一下让她们可以在整张地图上到处跑」）。
// 原来散步是两点之间来回走（walk.js 的 STROLLS），现在岛上铺一张能走的网格（约 5 米一格）：
//   能走 = 在岛上（不下海，下海那是游泳）、不进水塘、不撞喷泉、不穿房子、不爬太陡的坡；
//   去候潮的桥在岛外，网格不铺上去，走到桥头为止。
// 一次散步：按出门那一刻定好几个想去的地方（两边、谁打开页面算出来都一样），沿网格一个个走过去，走完绕回来接着逛。
// 纯计算，不依赖 Three.js；scripts/test-home3d.mjs 测。
import { GRID, POND, PLAZA, groundY, onIsland } from './terrain.js';

export const WANDER = Object.freeze({
  step: 5, // 网格间距（米）
  maxSlope: 0.7, // 坡度上限（tan，约 35°）
  shoreMargin: 2, // 离水边至少 2 米
  pondClear: 2, // 离水塘边 2 米
  fountainR: 3.2, // 广场中间的喷泉
  houseMargin: 1.5, // 房子外墙留 1.5 米
  stops: 7, // 一次逛几个地方
  minHop: 18, // 相邻两个地方至少隔多远
});

const r2 = (v) => Math.round(v * 100) / 100;
const hyp = (ax, az, bx, bz) => Math.hypot(ax - bx, az - bz);

/** 一个确定的随机数（同一个种子同一串）。 */
export function rng(seed) {
  let a = (Number(seed) >>> 0) || 0x9e3779b9;

  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);

    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/**
 * 建网：houseBox = { x0, x1, z0, z1 }（房子占的地，walk.js 按屋里的点算），parkNodes = { id: { at } }（岛上的路，连进网里）。
 * 返回 { nodes: Map(id → [x, y, z]), adj: Map(id → [{ to, len }]), grid: [id] }。
 */
export function buildWanderNet({ houseBox, parkNodes = {}, parkEdges = [], cfg = WANDER } = {}) {
  const inHouse = (x, z) => houseBox && x > houseBox.x0 - cfg.houseMargin && x < houseBox.x1 + cfg.houseMargin && z > houseBox.z0 - cfg.houseMargin && z < houseBox.z1 + cfg.houseMargin;
  const walkable = (x, z) => onIsland(x, z, cfg.shoreMargin)
    && hyp(x, z, POND.x, POND.z) > POND.r + cfg.pondClear
    && hyp(x, z, PLAZA.x, PLAZA.z) > cfg.fountainR
    && !inHouse(x, z);
  const nodes = new Map(), adj = new Map(), grid = [];
  const y = (x, z) => r2(groundY(x, z) + 0.1);
  const add = (id, at) => { nodes.set(id, at); adj.set(id, []); };
  const link = (a, b) => {
    const A = nodes.get(a), B = nodes.get(b), flat = hyp(A[0], A[2], B[0], B[2]);

    if (flat < 0.01 || Math.abs(A[1] - B[1]) / flat > cfg.maxSlope) return;

    const len = Math.hypot(flat, A[1] - B[1]);
    adj.get(a).push({ to: b, len });
    adj.get(b).push({ to: a, len });
  };
  const nx = Math.floor((GRID.nx * GRID.cell) / cfg.step), nz = Math.floor((GRID.nz * GRID.cell) / cfg.step);
  const idOf = (i, k) => `w${i}_${k}`;

  for (let i = 0; i <= nx; i++) {
    for (let k = 0; k <= nz; k++) {
      const x = GRID.x0 + i * cfg.step, z = GRID.z0 + k * cfg.step;

      if (walkable(x, z)) { add(idOf(i, k), [x, y(x, z), z]); grid.push(idOf(i, k)); }
    }
  }

  for (const id of grid) {
    const [, i, k] = /^w(\d+)_(\d+)$/.exec(id).map(Number);

    for (const [di, dk] of [[1, 0], [0, 1], [1, 1], [1, -1]]) {
      const other = idOf(i + di, k + dk);

      if (!nodes.has(other)) continue;

      const [ax, , az] = nodes.get(id), [bx, , bz] = nodes.get(other);

      if (walkable((ax + bx) / 2, (az + bz) / 2)) link(id, other);
    }
  }

  // 岛上的路接进来：每个路点连最近的两格（路本身的前后也连上，见 walk.js 传进来的 edges）
  for (const [pid, p] of Object.entries(parkNodes)) {
    add(pid, p.at);
    const near = grid.map((g) => [g, hyp(nodes.get(g)[0], nodes.get(g)[2], p.at[0], p.at[2])]).filter(([, d]) => d <= cfg.step * 1.5).sort((a, b) => a[1] - b[1]).slice(0, 2);

    for (const [g] of near) link(pid, g);
  }

  for (const [a, b] of parkEdges) if (nodes.has(a) && nodes.has(b)) link(a, b);

  return { nodes, adj, grid };
}

/** 网上 a 到 b 最短的路：[id…]；走不通 null。 */
export function wanderPath(net, a, b) {
  if (a === b) return [a];

  const dist = new Map([[a, 0]]), prev = new Map(), heap = [[0, a]], done = new Set();
  const push = (item) => { heap.push(item); let i = heap.length - 1;

    while (i > 0) { const p = (i - 1) >> 1; if (heap[p][0] <= heap[i][0]) break; [heap[p], heap[i]] = [heap[i], heap[p]]; i = p; } };
  const pop = () => { const top = heap[0], last = heap.pop();

    if (heap.length > 0) { heap[0] = last; let i = 0;

      for (;;) { const l = 2 * i + 1, r = l + 1; let m = i;

        if (l < heap.length && heap[l][0] < heap[m][0]) m = l;
        if (r < heap.length && heap[r][0] < heap[m][0]) m = r;
        if (m === i) break;
        [heap[m], heap[i]] = [heap[i], heap[m]]; i = m; } }

    return top; };

  while (heap.length > 0) {
    const [d, cur] = pop();

    if (done.has(cur)) continue;
    done.add(cur);

    if (cur === b) break;

    for (const e of net.adj.get(cur) || []) {
      const nd = d + e.len;

      if (!dist.has(e.to) || nd < dist.get(e.to)) { dist.set(e.to, nd); prev.set(e.to, cur); push([nd, e.to]); }
    }
  }

  if (!dist.has(b)) return null;

  const out = [b];

  for (let k = b; k !== a; k = prev.get(k)) out.unshift(prev.get(k));

  return out;
}

/**
 * 一次散步怎么逛：从 start（岛上的路点）出发，按 seed 挑 stops 个地方（center + radius 给了就只在那一片，没给就整座岛），
 * 沿网走过去，最后绕回 start。返回 [[x, y, z]…]；挑不出两个地方返回 null（调用的退回老办法）。
 */
export function wanderLoop(net, start, { seed = 1, center = null, radius = Infinity, cfg = WANDER } = {}) {
  if (!net.nodes.has(start)) return null;

  const rand = rng(seed);
  const pool = net.grid.filter((g) => { const p = net.nodes.get(g);

    return !center || hyp(p[0], p[2], center[0], center[1]) <= radius; });

  if (pool.length < 2) return null;

  const stops = [start];

  for (let tries = 0; stops.length <= cfg.stops && tries < cfg.stops * 12; tries++) {
    const g = pool[Math.floor(rand() * pool.length)], p = net.nodes.get(g), last = net.nodes.get(stops.at(-1));

    if (hyp(p[0], p[2], last[0], last[2]) >= Math.min(cfg.minHop, radius / 2)) stops.push(g);
  }

  stops.push(start);
  const ids = [];

  for (let i = 1; i < stops.length; i++) {
    const seg = wanderPath(net, stops[i - 1], stops[i]);

    if (!seg) continue; // 那个地方走不过去（网断开的一小块），跳过

    ids.push(...(ids.length ? seg.slice(1) : seg));
  }

  return ids.length >= 3 ? ids.map((id) => net.nodes.get(id)) : null;
}
