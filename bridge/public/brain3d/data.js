// 3D 大脑页（2026-11-05）的数据层：把记忆服务的图（brain/graph.py 的 /graph，控制台代理在 /api/brain/graph）整理成 3D 要的样子。
// 纯函数，不碰 DOM、不碰 Three.js，测试在 scripts/test-brain3d.mjs。隐私抹号在 graph.py 里已经做了，这里不再碰正文。
//
// 为了不卡（老大 10-29：「3D 容易卡」）：
//   先只给最近 30 天和重要的（selectWindow）；线只留每个点权重最高的几条、全图再封顶（topLinks）。

export const DAY = 86_400_000;
export const WINDOW_DAYS = 30;
export const IMPORTANT = 0.75;   // 重要度到这儿，再老也留着
export const LINKS_PER_NODE = 3;
export const LINKS_MAX = 500;
export const RECENT_HOURS = 72;  // 「最近」：脑区亮不亮看这三天
export const HALF_HOURS = 12;    // 这三天里按半天减半加权

/** compact=1 的线是 [起点下标, 终点下标, 类型下标, 权重]；旧格式是 { source, target, type, weight }（source / target 是编号）。都换成下标。 */
export function decodeGraph(g) {
  const nodes = Array.isArray(g?.nodes) ? g.nodes.filter((n) => n && n.id != null) : [];
  const index = new Map(nodes.map((n, i) => [String(n.id), i]));
  const types = Array.isArray(g?.linkTypes) ? g.linkTypes : [];
  const links = [];

  for (const l of Array.isArray(g?.links) ? g.links : []) {
    let s, t, type, w;

    if (Array.isArray(l)) { [s, t] = l; type = types[l[2]] ?? String(l[2] ?? ''); w = l[3]; }
    else if (l && typeof l === 'object') { s = index.get(String(l.source?.id ?? l.source)); t = index.get(String(l.target?.id ?? l.target)); type = l.type; w = l.weight; }

    if (!Number.isInteger(s) || !Number.isInteger(t) || s === t || s < 0 || t < 0 || s >= nodes.length || t >= nodes.length) continue;

    links.push({ s, t, type: String(type || ''), w: Number.isFinite(+w) ? +w : 0.5 });
  }

  return { nodes, links, now: Number(g?.generatedAt) || Date.now(), recent: new Set((g?.recent || []).map(String)) };
}

/** 该不该先给：身份、实体、最近 days 天、重要的、刚想起的。 */
export function keepNode(n, now, { days = WINDOW_DAYS, minImportance = IMPORTANT, recent = new Set() } = {}) {
  if (n.type === 'identity' || n.type === 'entity' || n.type === 'experience') return true;
  if (n.recentlyRecalled || recent.has(String(n.id))) return true;
  if ((+n.importance || 0) >= minImportance) return true;

  const at = +n.at || 0;

  return at > 0 && now - at <= days * DAY;
}

/** 按窗口挑点，返回新的 { nodes, links }（线的下标重排过，两头都留下的线才留）。all = true 就全给。 */
export function selectWindow(graph, opts = {}) {
  const { all = false } = opts;
  const map = new Int32Array(graph.nodes.length).fill(-1), nodes = [];

  for (const [i, n] of graph.nodes.entries()) { if (all || keepNode(n, graph.now, { ...opts, recent: graph.recent })) { map[i] = nodes.length; nodes.push(n); } }

  const links = [];

  for (const l of graph.links) { const s = map[l.s], t = map[l.t];

 if (s >= 0 && t >= 0) links.push({ ...l, s, t }); }

  return { ...graph, nodes, links };
}

/** 线只留每个点权重最高的 perNode 条（两头谁要都算），再按权重全图封顶 max 条。 */
export function topLinks(links, nodeCount, { perNode = LINKS_PER_NODE, max = LINKS_MAX } = {}) {
  const byNode = Array.from({ length: nodeCount }, () => []);

  for (const [i, l] of links.entries()) { byNode[l.s]?.push(i); byNode[l.t]?.push(i); }

  const keep = new Set();

  for (const list of byNode) {
    list.sort((a, b) => links[b].w - links[a].w);

    for (const i of list.slice(0, perNode)) keep.add(i);
  }

  return [...keep].sort((a, b) => links[b].w - links[a].w || a - b).slice(0, max).map((i) => links[i]);
}

/** 一个点有多「新」：0.5 ^ (过了几天)，没有时间的算 0。 */
export const freshness = (n, now) => { const at = +n.at || 0;

 return at > 0 ? 0.5 ** (Math.max(0, now - at) / DAY) : 0; };

/**
 * 每个脑区现在有多亮（0..1）：最近三天进来的点越多越亮（半天减半加权；最忙的区按饱和曲线，别的区跟它比）；
 * 杏仁核另算心情起伏：最近带情绪的点，正负都有、越强越亮，取两者大的。刚想起的点所在的区加一点。
 * 返回 { 区: { level, recent, swing, count } }。
 */
export function regionActivity(nodes, now, regionIds, { hours = RECENT_HOURS, recent = new Set() } = {}) {
  const out = Object.fromEntries(regionIds.map((r) => [r, { level: 0, recent: 0, swing: 0, count: 0, recalled: 0 }]));
  const vals = [];

  for (const n of nodes) {
    const o = out[n.region];

 if (!o) continue;

    o.count += 1;
    const at = +n.at || 0, fresh = at > 0 && now - at <= hours * 3_600_000;

    // 半天减半：今天的事比前天的分量重得多（她们整个经历才几个礼拜，按天算的话所有区都是「最近」）
    if (fresh && n.type !== 'identity' && n.type !== 'entity') o.recent += 0.5 ** (Math.max(0, now - at) / (HALF_HOURS * 3_600_000));
    if (n.recentlyRecalled || recent.has(String(n.id))) o.recalled += 1;
    if (fresh && n.emotion && Number.isFinite(+n.valence)) vals.push(+n.valence);
  }

  // 起伏：|情绪| 的平均 + 正负都有时的加成（又开心又难过 = 起伏大）
  let swing = 0;

  if (vals.length > 0) {
    const mag = vals.reduce((a, v) => a + Math.abs(v), 0) / vals.length;
    const pos = vals.filter((v) => v > 0).length / vals.length, mixed = 1 - Math.abs(pos * 2 - 1);
    swing = Math.min(1, mag * 1.4 * (0.6 + 0.4 * mixed) * Math.min(1, vals.length / 6));
  }

  // 亮度按「跟最忙的那个区比」：最忙的区按饱和曲线定多亮，别的区按自己占它的比例（开个 0.7 次方，小区不至于全黑）
  const top = Math.max(0, ...regionIds.map((r) => out[r].recent)), topLevel = top / (top + 3);

  for (const r of regionIds) {
    const o = out[r];
    o.level = top > 0 ? (o.recent / top) ** 0.7 * topLevel : 0;

    if (r === 'amygdala') { o.swing = swing; o.level = Math.max(o.level, swing); }

    if (o.recalled) o.level = Math.min(1, o.level + 0.15);

    o.level = Math.round(o.level * 1000) / 1000;
  }

  return out;
}

/** 左边的统计：总数、按类型、按脑区、按情绪；给的是 [{ id, label, count, color }]，按数量排。 */
export function stats(nodes, links, meta = {}) {
  const tally = (key, list = []) => {
    const m = new Map(list.map((x) => [x.id, { id: x.id, label: x.label ?? x.name ?? x.id, color: x.color || '#8899aa', count: 0 }]));

    for (const n of nodes) { const k = n[key];

 if (k == null) continue; if (!m.has(k)) m.set(k, { id: k, label: String(k), color: '#8899aa', count: 0 });

 m.get(k).count += 1; }

    return [...m.values()].filter((x) => x.count > 0).sort((a, b) => b.count - a.count);
  };

  return { nodes: nodes.length, links: links.length, types: tally('type', meta.types), regions: tally('region', meta.regions), emotions: tally('emotion', meta.emotions) };
}

/**
 * 一条信念在脑子上亮哪些点：信念的证据就是 L1 经历，经历号就是图上的点（brain/graph.py）；再顺着真连线（source：文件 + 行现对出来的）带上它的出处。
 * belief.evidence：[{ id, side, … }]；nodes、links：当前画的（links 里 s、t 是下标）。
 * 返回 { lit: Map(下标 → 'support' | 'against' | 'support-link' | 'against-link'), pairs: [[经历, 出处]…], evidence: [{ ...ev, node, linked }], matched }。
 * 图上没有这个点（记忆服务还没重启）node 是 -1，不猜。又撑又反的算反（反例不能被盖掉）。
 */
export function beliefPoints(belief, nodes, links = []) {
  const index = new Map(nodes.map((n, i) => [String(n.id), i]));
  const near = new Map();
  for (const l of links) {
    if (l.type !== 'source') continue;
    const [e, t] = nodes[l.s]?.type === 'experience' ? [l.s, l.t] : [l.t, l.s];
    if (!near.has(e)) near.set(e, []);
    near.get(e).push(t);
  }
  const lit = new Map(), pairs = [];
  const RANK = { 'support-link': 0, 'against-link': 1, support: 2, against: 3 }; // 经历本身比出处重；同一层反的比撑的重
  const put = (i, v) => { if (!lit.has(i) || RANK[v] > RANK[lit.get(i)]) lit.set(i, v); };
  const evidence = (belief?.evidence || []).map((ev) => {
    const i = index.has(String(ev.id)) ? index.get(String(ev.id)) : -1;
    const side = ev.side === 'against' ? 'against' : 'support';
    const linked = i >= 0 ? near.get(i) || [] : [];
    if (i >= 0) put(i, side);
    for (const t of linked) { put(t, `${side}-link`); pairs.push([i, t]); }
    return { ...ev, node: i, linked };
  });
  return { lit, pairs, evidence, matched: evidence.filter((e) => e.node >= 0).length };
}

/** 牢不牢的颜色（记#10）：淡的偏红，牢的偏青；没有强度的（经历、实体）给灰。0..1 → [r, g, b]。 */
export function strengthRgb(v) {
  if (v === null || v === undefined || !Number.isFinite(+v)) return [0.3, 0.33, 0.38];
  const x = Math.max(0, Math.min(1, (+v - 0.4) / 0.6)); // 强度大多在 0.5 以上：拉开这一段，不然全是一个色
  return [1 - x * 0.9, 0.3 + x * 0.6, 0.25 + x * 0.85];
}

/** 点的大小、亮度：重要的大，新的亮，实体按连线数长。 */
export function nodeLook(n, now) {
  const imp = Math.max(0, Math.min(1, +n.importance || 0)), fresh = freshness(n, now);
  const deg = Math.sqrt(Math.max(0, +n.degree || 0));
  const size = n.type === 'entity' ? 5 + Math.min(6, deg) : n.type === 'identity' ? 9 : 3.5 + imp * 5;
  const alpha = 0.35 + 0.45 * Math.max(fresh, imp * 0.8) + (n.recentlyRecalled ? 0.2 : 0);

  return { size: Math.round(size * 100) / 100, alpha: Math.round(Math.min(1, alpha) * 1000) / 1000 };
}

/**
 * 挤在一起的地方别叠爆（叠加混合下 400 个点 / 上百条线叠在一片会白成一团）：
 * 一个区的点越多，每个点越淡，整片的总亮度按点数的平方根长 —— 多的地方还是更亮，只是不刺眼。点数 ≤ 60 的区不压。
 */
export const DENSITY_FREE = 60;
export function densityScale(count, free = DENSITY_FREE) {
  const n = Math.max(0, +count || 0);

  return n <= free ? 1 : Math.max(0.3, Math.sqrt(free / n));
}

/** 线也一样：同一对脑区之间的线越多，每条越淡（总亮度按条数的平方根长）。返回跟 links 一一对应的系数。 */
export function linkScales(links, nodes, free = 12) {
  const key = (l) => [nodes[l.s]?.region, nodes[l.t]?.region].sort().join('|');
  const count = new Map();

  for (const l of links) count.set(key(l), (count.get(key(l)) || 0) + 1);

  return links.map((l) => Math.max(0.25, Math.min(1, Math.sqrt(free / count.get(key(l))))));
}

/** "#rrggbb" → [r, g, b]（0..1），认不出来给灰。 */
export function hexRgb(hex) {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex || ''));

  if (!m) return [0.55, 0.6, 0.67];

  const v = Number.parseInt(m[1], 16);

  return [((v >> 16) & 255) / 255, ((v >> 8) & 255) / 255, (v & 255) / 255];
}
