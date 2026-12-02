// 3D 大脑页（2026-11-05）：脑区 → 皮层网格上的那一片。纯函数，不碰 DOM、不碰 Three.js，测试在 scripts/test-brain3d.mjs。
//
// 皮层网格（third_party/dafeiyu-3d-brain/cortex/，Anderson Winkler，CC BY-SA 3.0）用的是 RAS 坐标：
//   x 向右（左半球 x < 0），y 向前，z 向上。网格只有大脑皮层的表面，没有海马、杏仁核、下丘脑、基底节、脑干、小脑这些皮层下面的结构，
//   所以这些区挂在「皮层上离它最近的那一片」：海马 → 内侧颞叶（海马旁回），杏仁核 → 颞叶内侧最前面（钩回），
//   下丘脑 → 眶额内侧、靠中线的底面，基底节 → 岛叶，脑干 / 丘脑 → 中线后下方，小脑 → 枕叶颞叶的底面。页面上照实说「最近的那片」。
//
// site.at = [离中线多远 0..1（0 = 内侧面，1 = 外侧最鼓的地方）, 前后 -1..1（1 = 最前）, 上下 -1..1（1 = 头顶）]
// site.r  = 这一片的半径（按前后半长的比例）；点多的区会再放大一点（见 regionRadius）。
// site.side：both = 两个半球各一片（每个点按编号哈希挑一边）；left = 只在左半球（语言区）。

export const REGION_SITES = Object.freeze({
  core: { side: 'both', at: [0.05, 0.55, 0.35], r: 0.22, where: '内侧前额叶' },
  hippo: { side: 'both', at: [0.32, -0.2, -0.5], r: 0.24, where: '内侧颞叶（海马旁回）' },
  temporal: { side: 'both', at: [1.0, 0.0, -0.45], r: 0.26, where: '颞叶外侧' },
  tpj: { side: 'both', at: [0.95, -0.45, 0.3], r: 0.2, where: '颞顶联合区' },
  amygdala: { side: 'both', at: [0.4, 0.22, -0.62], r: 0.16, where: '颞叶内侧最前（钩回）' },
  hypo: { side: 'both', at: [0.08, 0.25, -0.42], r: 0.14, where: '眶额内侧、靠中线的底面' },
  dlpfc: { side: 'both', at: [0.75, 0.55, 0.55], r: 0.18, where: '背外侧前额叶' },
  pfc: { side: 'both', at: [0.45, 0.95, 0.05], r: 0.24, where: '额极' },
  cereb: { side: 'both', at: [0.5, -0.8, -0.55], r: 0.22, where: '枕颞底面（离小脑最近）' },
  basal: { side: 'both', at: [0.7, 0.12, 0.0], r: 0.13, where: '岛叶（基底节的外侧）' },
  occipital: { side: 'both', at: [0.45, -1.0, 0.15], r: 0.2, where: '枕叶' },
  auditory: { side: 'both', at: [0.95, -0.12, -0.1], r: 0.13, where: '颞上回（听觉皮层）' },
  broca: { side: 'left', at: [0.95, 0.42, 0.08], r: 0.13, where: '左侧额下回' },
  wernicke: { side: 'left', at: [0.95, -0.38, 0.02], r: 0.13, where: '左侧颞上回后部' },
  brainstem: { side: 'both', at: [0.06, -0.3, -0.25], r: 0.15, where: '中线后下方（离丘脑最近）' },
});

export const REGION_IDS = Object.freeze(Object.keys(REGION_SITES));
const MIN_PATCH = 60; // 一片至少这么多个顶点，太少就把半径放大再找

/** FNV-1a + 末尾混洗，0..1，确定性：同一个编号永远落在同一个位置。 */
export function hash01(s) {
  const t = String(s);
  let n = 2166136261;
  for (let i = 0; i < t.length; i++) { n ^= t.charCodeAt(i); n = Math.imul(n, 16777619); }
  n ^= n >>> 16; n = Math.imul(n, 0x85ebca6b); n ^= n >>> 13; n = Math.imul(n, 0xc2b2ae35); n ^= n >>> 16;
  return (n >>> 0) / 4294967296;
}

/** 一个半球的包围盒：positions 是 [x,y,z,x,y,z,…]。 */
export function boundsOf(positions) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) { const v = positions[i + k]; if (v < min[k]) min[k] = v; if (v > max[k]) max[k] = v; }
  }
  return { min, max };
}

/** 点多的区片大一点：半径随点数的平方根长（六十个点起算），封顶 2.2 倍（姐姐布洛卡区两百多个点原来挤在一小片，白成一团）。 */
export function regionRadius(rid, count = 0) {
  const base = REGION_SITES[rid]?.r ?? 0.15;
  return base * Math.min(2.2, Math.max(1, Math.sqrt(Math.max(0, count) / 60)));
}

/**
 * 把 site.at 换成这个半球里的真实坐标。
 * hemi = { side: -1 | 1, positions }，bounds 来自 boundsOf；front/top 用两个半球合起来的中心和半长（两边对称）。
 */
export function anchorPoint(site, side, bounds, whole) {
  const [lat, ant, sup] = site.at;
  // 内侧面：左半球是 x 最大的那边，右半球是 x 最小的那边
  const medial = side < 0 ? bounds.max[0] : bounds.min[0];
  const lateral = side < 0 ? bounds.min[0] : bounds.max[0];
  const cy = (whole.min[1] + whole.max[1]) / 2, hy = (whole.max[1] - whole.min[1]) / 2;
  const cz = (whole.min[2] + whole.max[2]) / 2, hz = (whole.max[2] - whole.min[2]) / 2;
  return [medial + (lateral - medial) * lat, cy + ant * hy, cz + sup * hz];
}

/** 球内的顶点编号；锚点在皮层里面（皮层下的结构）时，球放大到碰到表面为止：等于「离它最近的那片皮层」。 */
function sphereAround(p, a, r0) {
  const n = p.length / 3;
  let r = r0, list = [];
  for (let tries = 0; tries < 12; tries++, r *= 1.3) {
    list = [];
    const r2 = r * r;
    for (let i = 0; i < n; i++) {
      const dx = p[i * 3] - a[0], dy = p[i * 3 + 1] - a[1], dz = p[i * 3 + 2] - a[2];
      if (dx * dx + dy * dy + dz * dz < r2) list.push(i);
    }
    if (list.length >= MIN_PATCH || list.length >= n) break;
  }
  return { r, list };
}

/**
 * 给每个半球分片：每个顶点归到「d / r 最小」的那个区（只算 d < r 的），没落进任何片的是 -1。
 * hemis = [{ side: -1, positions }, { side: 1, positions }]，counts = { 区: 点数 }（片的大小跟点数走）。
 * 返回每个半球 { side, regionOf: Int8Array(顶点数), patches: { 区: Uint32Array(顶点编号) }, anchors: { 区: [x,y,z] } }。
 * 某个区的片被邻居挤得太小（< MIN_PATCH）时，它自己的候选改用「半径内全部顶点」（允许跟邻居重叠），保证每个区都有地方落。
 */
export function buildPatches(hemis, counts = {}) {
  const all = hemis.map((h) => boundsOf(h.positions));
  const whole = { min: [0, 1, 2].map((k) => Math.min(...all.map((b) => b.min[k]))), max: [0, 1, 2].map((k) => Math.max(...all.map((b) => b.max[k]))) };
  const unit = (whole.max[1] - whole.min[1]) / 2; // 半径的单位：前后半长
  return hemis.map((h, hi) => {
    const n = h.positions.length / 3, p = h.positions;
    const regionOf = new Int8Array(n).fill(-1), best = new Float32Array(n).fill(Infinity);
    const anchors = {}, radii = {}, raw = {};
    REGION_IDS.forEach((rid, ri) => {
      const site = REGION_SITES[rid];
      if (site.side === 'left' && h.side > 0) return;
      const a = anchorPoint(site, h.side, all[hi], whole);
      anchors[rid] = a;
      const { r, list } = sphereAround(p, a, regionRadius(rid, counts[rid]) * unit);
      radii[rid] = r; raw[rid] = list;
      for (const i of list) {
        const d = Math.hypot(p[i * 3] - a[0], p[i * 3 + 1] - a[1], p[i * 3 + 2] - a[2]) / r;
        if (d < best[i]) { best[i] = d; regionOf[i] = ri; }
      }
    });
    const patches = {};
    REGION_IDS.forEach((rid, ri) => {
      if (!raw[rid]) return;
      const own = raw[rid].filter((i) => regionOf[i] === ri);
      patches[rid] = Uint32Array.from(own.length >= MIN_PATCH ? own : raw[rid]);
    });
    return { side: h.side, regionOf, patches, anchors, radii };
  });
}

/** 这个点落在哪个半球：语言区只在左边，其余按编号哈希。没有片的区（左右都没有）返回 -1。 */
export function hemiFor(id, rid, patched) {
  const sides = patched.map((h, i) => (h.patches[rid]?.length ? i : -1)).filter((i) => i >= 0);
  if (!sides.length) return -1;
  return sides[Math.floor(hash01(`side:${id}`) * sides.length)];
}

/**
 * 记忆点挂到皮层上：按它的脑区挑那一片，片里按编号哈希挑一个顶点，再沿法线往外抬一点。
 * nodes = [{ id, region }]，hemis = [{ side, positions, normals }]，patched = buildPatches 的结果。
 * 不认识的区（graph.py 以后加了新区、这里还没登记）落到身份核心，不丢点。返回 Float32Array(点数 * 3) 和每个点的 { hemi, vertex }。
 */
export function placeNodes(nodes, hemis, patched, lift = 0.03) {
  const xyz = new Float32Array(nodes.length * 3), at = new Array(nodes.length);
  nodes.forEach((node, k) => {
    const rid = REGION_SITES[node.region] ? node.region : 'core';
    const hi = hemiFor(node.id, rid, patched);
    if (hi < 0) { at[k] = null; return; }
    const patch = patched[hi].patches[rid];
    const v = patch[Math.floor(hash01(`vertex:${node.id}`) * patch.length)];
    const { positions: p, normals: nm } = hemis[hi];
    for (let c = 0; c < 3; c++) xyz[k * 3 + c] = p[v * 3 + c] + (nm ? nm[v * 3 + c] * lift : 0);
    at[k] = { hemi: hi, vertex: v };
  });
  return { xyz, at };
}

/** 皮层点云（每隔 stride 个顶点取一个）每个点属于哪个区：给着色器用，-1 = 不属于任何区。 */
export function cloudRegions(regionOf, stride = 3) {
  const out = new Float32Array(Math.ceil(regionOf.length / stride));
  for (let i = 0, j = 0; i < regionOf.length; i += stride, j++) out[j] = regionOf[i];
  return out;
}
