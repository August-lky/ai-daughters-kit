// 3D 家：看鱼间窗外的海洋生物（2026-11-10 老大：不要简单的鱼，建模真实存在的鱼和各种海洋生物）。
// 平时游的品种照水族馆配，有热带珊瑚鱼，也有鲸鲨、蝠鲼、翻车鱼这样的大家伙。东海这一带真有的：大黄鱼、银鲳、黑鲷、海鲈、青石斑、红鳍东方鲀、带鱼、皱唇鲨、赤鳐、绿海龟、乌贼、海蜇；海底有牙鲆、梭子蟹、海星、海葵、海胆、珊瑚、海带。
// 做法：身体按真实的侧面轮廓和厚度放样，鳍一根根鳍条，花纹画在顶点上。鼻子朝 +x，单位是米。aWag：x 摆幅、y 相位、z 上下扇动（着色器里动）。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const col = (hex) => new THREE.Color(hex);
const lerp = (a, b, t) => a + (b - a) * t;
const smooth = (a, b, x) => { const t = Math.max(0, Math.min(1, (x - a) / (b - a)));

 return t * t * (3 - 2 * t); };

const mixC = (a, b, t) => a.clone().lerp(b, Math.max(0, Math.min(1, t)));
/** 花纹用的起伏。 */
const wavy = (u, v, f) => Math.sin(u * f * 6.3 + 1.3 * Math.sin(v * f)) * Math.sin(v * f * 4.1 + u * 3);

function val(tb, u) {
  const n = tb.length;

  if (u <= tb[0][0]) return tb[0][1];
  if (u >= tb[n - 1][0]) return tb[n - 1][1];

  let i = 0;

  while (u > tb[i + 1][0]) i++;

  const a = tb[Math.max(0, i - 1)][1], b = tb[i][1], c = tb[i + 1][1], d = tb[Math.min(n - 1, i + 2)][1], t = (u - tb[i][0]) / (tb[i + 1][0] - tb[i][0]);

  return 0.5 * (2 * b + (c - a) * t + (2 * a - 5 * b + 4 * c - d) * t * t + (3 * b - a - 3 * c + d) * t * t * t);
}

function geoOf(pos, cols, idx, normals = true) {
  const g = new THREE.BufferGeometry();

  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setAttribute('color', new THREE.Float32BufferAttribute(cols, 3));
  g.setIndex(idx);

  if (normals) g.computeVertexNormals();

  return g.toNonIndexed();
}

/** 给现成的几何涂色，统一成 position + normal + color。 */
function painted(geo, paint) {
  const g = geo.index ? geo.toNonIndexed() : geo, p = g.attributes.position, c = new Float32Array(p.count * 3), solid = paint instanceof THREE.Color ? paint : null, v = new THREE.Vector3();

  for (let i = 0; i < p.count; i++) { const k = solid || paint(v.fromBufferAttribute(p, i)); c.set([k.r, k.g, k.b], i * 3); }

  g.setAttribute('color', new THREE.BufferAttribute(c, 3));
  g.deleteAttribute('uv');

  if (!g.attributes.normal) g.computeVertexNormals();

  return g;
}

/** 身体放样。top / bot / wid：沿身长 u（0 鼻尖，1 尾柄）的上缘、下缘、半宽，都是身长的倍数。paint(u, v, side)：v 1 背 0 肚。 */
function loft({ L, top, bot, wid, paint, rings = 34, seg = 18, x0 = 0 }) {
  const pos = [], cols = [], idx = [];

  for (let r = 0; r <= rings; r++) {
    const u = r / rings, x = L * (0.5 - u) + x0, T = val(top, u) * L, B = val(bot, u) * L, W = Math.max(0.0005, val(wid, u) * L), cy = (T + B) / 2, hh = Math.max(0.0005, (T - B) / 2);

    for (let k = 0; k <= seg; k++) {
      const a = (k / seg) * Math.PI * 2, ca = Math.cos(a), sa = Math.sin(a), c = paint(u, (ca + 1) / 2, Math.sign(sa));

      pos.push(x, cy + ca * hh, sa * W);
      cols.push(c.r, c.g, c.b);
    }
  }

  for (let r = 0; r < rings; r++) for (let k = 0; k < seg; k++) { const a = r * (seg + 1) + k, b = a + seg + 1; idx.push(a, b, a + 1, a + 1, b, b + 1); }

  return geoOf(pos, cols, idx);
}

/** 一片鳍：从 base(t) 到 tip(t)，一根根鳍条，鳍条和鳍膜颜色交替。 */
function fin(base, tip, c1, c2, n = 18) {
  const pos = [], cols = [], idx = [], ray = mixC(c2, c1, 0.55);

  for (let i = 0; i <= n; i++) {
    const t = i / n, b = base(t), e = tip(t), edge = i % 2 ? c2 : ray;

    pos.push(b[0], b[1], 0, e[0], e[1], 0);
    cols.push(c1.r, c1.g, c1.b, edge.r, edge.g, edge.b);
  }

  for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }

  return geoOf(pos, cols, idx);
}

/** 一节管子（触手、腿、海带）。 */
function tube(a, b, r0, r1, c, seg = 6) {
  const A = new THREE.Vector3(...a), B = new THREE.Vector3(...b), g = new THREE.CylinderGeometry(r1, r0, A.distanceTo(B), seg, 1).toNonIndexed(), q = new THREE.Quaternion().setFromUnitVectors(new THREE.Vector3(0, 1, 0), B.clone().sub(A).normalize());

  g.applyQuaternion(q);
  g.translate((A.x + B.x) / 2, (A.y + B.y) / 2, (A.z + B.z) / 2);

  return painted(g, c);
}

/** 一段弯的东西：沿一串点接管子。 */
const chain = (pts, r0, r1, c) => pts.slice(1).map((p, i) => tube(pts[i], p, lerp(r0, r1, i / (pts.length - 1)), lerp(r0, r1, (i + 1) / (pts.length - 1)), c));

function eyes(x, y, z, r, iris) {
  const out = [];

  for (const s of [1, -1]) out.push(painted(new THREE.SphereGeometry(r, 10, 8).translate(x, y, s * z), iris), painted(new THREE.SphereGeometry(r * 0.56, 8, 6).translate(x + r * 0.12, y, s * (z + r * 0.62)), col('#050608')));

  return out;
}

/** 给全身标上怎么动：鱼尾巴摆，鳐和龟的翅膀扇。 */
function withMotion(g, fn) {
  const p = g.attributes.position, w = new Float32Array(p.count * 3), v = new THREE.Vector3();

  for (let i = 0; i < p.count; i++) w.set(fn(v.fromBufferAttribute(p, i)), i * 3);

  g.setAttribute('aWag', new THREE.BufferAttribute(w, 3));

  return g;
}

const swims = (L, k = 0.085) => (v) => { const u = (L / 2 - v.x) / L;

 return [L * k * smooth(0.22, 1.1, u) ** 1.5, u * 4.6, 0]; };

/** 按描述拼一条鱼。 */
function makeFish(s) {
  const { L } = s, X = (u) => L * (0.5 - u), T = (u) => val(s.top, u) * L, B = (u) => val(s.bot, u) * L, parts = [loft(s)];

  for (const f of s.fins || []) {
    const up = f.at === 'top', edge = up ? T : B, [u0, u1] = f.u, c1 = col(f.c[0]), c2 = col(f.c[1]);

    parts.push(fin((t) => { const u = lerp(u0, u1, t);

 return [X(u), edge(u) * 0.96]; }, (t) => { const u = lerp(u0, u1, t);

 return [X(u) - (f.back ?? 0.03) * L, edge(u) + (up ? 1 : -1) * val(f.h, t) * L]; }, c1, c2));
  }

  if (s.tail) {
    const { len, up, down, notch, c } = s.tail, x0 = X(1), c1 = col(c[0]), c2 = col(c[1]);

    parts.push(fin((t) => [x0 + 0.01 * L, lerp(B(1), T(1), t)], (t) => [x0 - len * L * (1 - notch * Math.sin(Math.PI * t) ** 0.8), lerp(-down, up, t) * L], c1, c2, 22));
  }

  for (const p of s.pecs || []) {
    const c1 = col(p.c[0]), c2 = col(p.c[1]), x = X(p.u), y = p.y * L, l = p.len * L, w = p.w * L, z = val(s.wid, p.u) * L * 0.9;

    for (const side of [1, -1]) parts.push(fin((t) => [x, y + lerp(-w / 2, w / 2, t)], (t) => [x - l * (0.55 + 0.45 * Math.sin(Math.PI * t) ** 0.7), y + lerp(-w, w * 0.6, t) - l * 0.32], c1, c2, 12).translate(-x, -y, 0).rotateY(side * (p.spread ?? 0.6)).translate(x, y, side * z));
  }

  if (s.eye) parts.push(...eyes(X(s.eye.u), s.eye.y * L, val(s.wid, s.eye.u) * L * 0.86, s.eye.r * L, col(s.eye.iris)));
  if (s.extra) parts.push(...s.extra(L, X, T, B));

  return withMotion(mergeGeometries(parts), s.motion || swims(L, s.wag));
}

// ── 鱼 ─────────────────────────────────────────────────────────
const belly = (back, side, under, v, a = 0.42, b = 0.72) => mixC(mixC(col(under), col(side), smooth(0.08, a, v)), col(back), smooth(a, b, v));

const FISH = {
  yellow: () => makeFish({ // 大黄鱼：头大，身子金黄，尾柄细长，背鳍长
    L: 0.82, top: [[0, 0.012], [0.07, 0.07], [0.2, 0.122], [0.42, 0.132], [0.68, 0.085], [0.88, 0.04], [1, 0.034]], bot: [[0, -0.012], [0.07, -0.058], [0.2, -0.112], [0.42, -0.128], [0.68, -0.075], [0.88, -0.036], [1, -0.03]], wid: [[0, 0.004], [0.1, 0.05], [0.3, 0.078], [0.6, 0.056], [0.85, 0.02], [1, 0.011]],
    paint: (u, v) => { const c = belly('#7c7a58', '#d2a632', '#f3c63c', v);

 return u > 0.2 && u < 0.255 && v > 0.3 ? c.multiplyScalar(0.78) : c; },
    fins: [{ at: 'top', u: [0.27, 0.5], h: [[0, 0.02], [0.2, 0.1], [0.8, 0.075], [1, 0.03]], c: ['#b08e3a', '#d9b24e'] }, { at: 'top', u: [0.5, 0.86], h: [[0, 0.03], [0.3, 0.075], [1, 0.02]], c: ['#b08e3a', '#d9b24e'] }, { at: 'bot', u: [0.68, 0.82], h: [[0, 0.02], [0.4, 0.07], [1, 0.02]], c: ['#d9a93a', '#f0c850'] }, { at: 'bot', u: [0.34, 0.42], h: [[0, 0.02], [0.5, 0.08], [1, 0.01]], c: ['#d9a93a', '#f0c850'], back: 0.06 }],
    tail: { len: 0.17, up: 0.085, down: 0.085, notch: 0.12, c: ['#b89a3e', '#d9bc5a'] }, pecs: [{ u: 0.27, y: -0.03, len: 0.15, w: 0.06, c: ['#d9a93a', '#efcb60'] }], eye: { u: 0.115, y: 0.035, r: 0.024, iris: '#e6c44e' }
  }),
  pomfret: () => makeFish({ // 银鲳：菱形扁身，小嘴，没有腹鳍，尾巴深叉
    L: 0.56, top: [[0, 0.015], [0.09, 0.15], [0.3, 0.32], [0.45, 0.375], [0.75, 0.17], [0.92, 0.04], [1, 0.03]], bot: [[0, -0.02], [0.09, -0.15], [0.3, -0.3], [0.48, -0.36], [0.75, -0.16], [0.92, -0.04], [1, -0.03]], wid: [[0, 0.004], [0.15, 0.045], [0.4, 0.062], [0.8, 0.028], [1, 0.01]],
    paint: (u, v) => mixC(belly('#8fa3b4', '#cfd9e1', '#f1f4f6', v), col('#ffffff'), 0.12 + 0.12 * wavy(u, v, 9)),
    fins: [{ at: 'top', u: [0.45, 0.82], h: [[0, 0.02], [0.16, 0.26], [0.6, 0.08], [1, 0.02]], c: ['#9db0be', '#c2d0da'], back: 0.09 }, { at: 'bot', u: [0.46, 0.82], h: [[0, 0.02], [0.16, 0.26], [0.6, 0.08], [1, 0.02]], c: ['#9db0be', '#c2d0da'], back: 0.09 }],
    tail: { len: 0.26, up: 0.2, down: 0.2, notch: 0.72, c: ['#9db0be', '#c9d6df'] }, pecs: [{ u: 0.26, y: 0, len: 0.2, w: 0.07, c: ['#c2d0da', '#e0e8ee'] }], eye: { u: 0.1, y: 0.03, r: 0.034, iris: '#dfe6ea' }
  }),
  seabream: () => makeFish({ // 黑鲷：高背椭圆，灰黑带几道暗横纹，硬棘背鳍
    L: 0.66, top: [[0, 0.02], [0.1, 0.15], [0.32, 0.262], [0.55, 0.235], [0.8, 0.1], [0.93, 0.052], [1, 0.05]], bot: [[0, -0.035], [0.12, -0.115], [0.35, -0.208], [0.6, -0.175], [0.82, -0.08], [1, -0.046]], wid: [[0, 0.006], [0.12, 0.06], [0.35, 0.088], [0.7, 0.05], [1, 0.012]],
    paint: (u, v) => { const c = belly('#2f353b', '#5f6a72', '#aeb7bc', v);

 return c.multiplyScalar(0.84 + 0.2 * Math.sin(u * 30)); },
    fins: [{ at: 'top', u: [0.3, 0.6], h: [[0, 0.03], [0.15, 0.14], [1, 0.1]], c: ['#2f353b', '#4d565d'] }, { at: 'top', u: [0.6, 0.88], h: [[0, 0.1], [0.5, 0.09], [1, 0.02]], c: ['#2f353b', '#4d565d'] }, { at: 'bot', u: [0.66, 0.84], h: [[0, 0.03], [0.3, 0.11], [1, 0.02]], c: ['#3d464d', '#5a646b'] }, { at: 'bot', u: [0.34, 0.42], h: [[0, 0.02], [0.5, 0.12], [1, 0.01]], c: ['#3d464d', '#5a646b'], back: 0.06 }],
    tail: { len: 0.2, up: 0.13, down: 0.13, notch: 0.42, c: ['#333a40', '#4f5960'] }, pecs: [{ u: 0.3, y: -0.05, len: 0.22, w: 0.06, c: ['#59636a', '#7d8890'] }], eye: { u: 0.13, y: 0.075, r: 0.03, iris: '#c9b07a' }
  }),
  seabass: () => makeFish({ // 海鲈：细长流线，下颌略长，背上散着黑点，两个背鳍分开
    L: 1.15, top: [[0, 0.002], [0.08, 0.038], [0.22, 0.09], [0.42, 0.102], [0.7, 0.064], [0.9, 0.034], [1, 0.03]], bot: [[0, -0.016], [0.08, -0.05], [0.22, -0.082], [0.42, -0.094], [0.7, -0.06], [0.9, -0.03], [1, -0.027]], wid: [[0, 0.004], [0.1, 0.038], [0.3, 0.056], [0.6, 0.042], [0.9, 0.016], [1, 0.01]],
    paint: (u, v) => { const c = belly('#4f6068', '#a9b5b9', '#f0f2f0', v);

 return v > 0.52 && wavy(u, v, 13) > 0.62 ? c.multiplyScalar(0.38) : c; },
    fins: [{ at: 'top', u: [0.3, 0.5], h: [[0, 0.03], [0.2, 0.085], [1, 0.02]], c: ['#3f4d54', '#6f7f86'] }, { at: 'top', u: [0.53, 0.72], h: [[0, 0.02], [0.3, 0.07], [1, 0.02]], c: ['#3f4d54', '#6f7f86'] }, { at: 'bot', u: [0.7, 0.82], h: [[0, 0.02], [0.3, 0.06], [1, 0.01]], c: ['#a7b1b5', '#cfd6d9'] }, { at: 'bot', u: [0.36, 0.43], h: [[0, 0.02], [0.5, 0.07], [1, 0.01]], c: ['#a7b1b5', '#cfd6d9'], back: 0.05 }],
    tail: { len: 0.13, up: 0.075, down: 0.075, notch: 0.3, c: ['#46555c', '#73838a'] }, pecs: [{ u: 0.26, y: -0.025, len: 0.12, w: 0.04, c: ['#a7b1b5', '#d0d8db'] }], eye: { u: 0.1, y: 0.03, r: 0.018, iris: '#d8c78a' }
  }),
  grouper: () => makeFish({ // 青石斑：粗壮，大嘴，褐底满身深色斑块，圆尾
    L: 1, top: [[0, 0.012], [0.09, 0.075], [0.26, 0.14], [0.5, 0.135], [0.78, 0.082], [1, 0.062]], bot: [[0, -0.05], [0.1, -0.1], [0.3, -0.15], [0.55, -0.13], [0.8, -0.07], [1, -0.058]], wid: [[0, 0.01], [0.1, 0.07], [0.32, 0.098], [0.65, 0.066], [1, 0.018]],
    paint: (u, v) => { const c = belly('#5a4a36', '#8b7350', '#c9b995', v, 0.3, 0.7), s = wavy(u, v, 8);

 return s > 0.25 ? c.multiplyScalar(0.55) : s < -0.62 ? c.multiplyScalar(1.3) : c; },
    fins: [{ at: 'top', u: [0.3, 0.86], h: [[0, 0.03], [0.1, 0.085], [0.6, 0.075], [0.85, 0.09], [1, 0.02]], c: ['#4b3d2d', '#7a6548'] }, { at: 'bot', u: [0.7, 0.86], h: [[0, 0.02], [0.4, 0.085], [1, 0.02]], c: ['#574735', '#826c4e'] }, { at: 'bot', u: [0.33, 0.42], h: [[0, 0.02], [0.5, 0.09], [1, 0.01]], c: ['#574735', '#826c4e'], back: 0.05 }],
    tail: { len: 0.13, up: 0.1, down: 0.1, notch: -0.22, c: ['#4b3d2d', '#7a6548'] }, pecs: [{ u: 0.3, y: -0.05, len: 0.15, w: 0.08, c: ['#6b583f', '#94795a'] }], eye: { u: 0.13, y: 0.055, r: 0.022, iris: '#d6a94e' }, wag: 0.06
  }),
  puffer: () => makeFish({ // 红鳍东方鲀：圆滚滚，背上深色带斑，肚子雪白，小嘴，鳍小
    L: 0.6, top: [[0, 0.018], [0.1, 0.13], [0.34, 0.25], [0.6, 0.215], [0.85, 0.07], [1, 0.05]], bot: [[0, -0.018], [0.1, -0.13], [0.34, -0.27], [0.62, -0.2], [0.85, -0.055], [1, -0.045]], wid: [[0, 0.01], [0.12, 0.13], [0.36, 0.25], [0.65, 0.17], [0.88, 0.04], [1, 0.015]],
    paint: (u, v) => { const c = belly('#3f4a4a', '#6c7570', '#fbfbf8', v, 0.45, 0.62);

 return v > 0.55 && wavy(u, v, 7) > 0.45 ? c.multiplyScalar(0.42) : c; },
    fins: [{ at: 'top', u: [0.72, 0.85], h: [[0, 0.02], [0.4, 0.11], [1, 0.02]], c: ['#7a2e2a', '#c0473e'] }, { at: 'bot', u: [0.74, 0.86], h: [[0, 0.02], [0.4, 0.1], [1, 0.02]], c: ['#7a2e2a', '#c0473e'] }],
    tail: { len: 0.17, up: 0.1, down: 0.1, notch: -0.08, c: ['#5a2a28', '#a33c35'] }, pecs: [{ u: 0.34, y: 0.02, len: 0.12, w: 0.09, c: ['#7a2e2a', '#c0473e'], spread: 1 }], eye: { u: 0.16, y: 0.085, r: 0.034, iris: '#d9c24e' }, wag: 0.04,
    extra: (L, X) => [painted(new THREE.SphereGeometry(0.028 * L, 8, 6).scale(1, 0.7, 1).translate(X(0) + 0.008 * L, 0, 0), col('#d8d4c0'))]
  }),
  ribbon: () => makeFish({ // 带鱼：又长又扁，银亮，整条背鳍，没有尾鳍，尾巴尖成一根线
    L: 2.1, top: [[0, 0.002], [0.05, 0.022], [0.15, 0.034], [0.55, 0.03], [0.85, 0.01], [1, 0.0008]], bot: [[0, -0.008], [0.05, -0.022], [0.15, -0.03], [0.55, -0.028], [0.85, -0.009], [1, -0.0008]], wid: [[0, 0.002], [0.1, 0.009], [0.5, 0.008], [1, 0.0004]], rings: 60, seg: 10,
    paint: (u, v) => mixC(col('#e8eef2'), col('#ffffff'), 0.35 + 0.4 * Math.sin(u * 40 + v * 6)),
    fins: [{ at: 'top', u: [0.08, 0.98], h: [[0, 0.012], [0.5, 0.017], [1, 0.002]], c: ['#cfd9e0', '#f2f6f8'], back: 0.005 }],
    eye: { u: 0.042, y: 0.008, r: 0.0085, iris: '#efe6a8' }, wag: 0.05,
    motion: (v) => { const L = 2.1, u = (L / 2 - v.x) / L;

 return [L * 0.05 * smooth(0, 1, u), u * 11, 0]; }
  }),
  shark: () => makeFish({ // 皱唇鲨：纺锤形，灰背白肚，三角背鳍，上长下短的尾，鳃裂
    L: 2.5, top: [[0, 0.002], [0.08, 0.036], [0.3, 0.078], [0.55, 0.068], [0.85, 0.022], [1, 0.016]], bot: [[0, -0.008], [0.08, -0.036], [0.3, -0.07], [0.55, -0.06], [0.85, -0.02], [1, -0.015]], wid: [[0, 0.003], [0.1, 0.05], [0.32, 0.075], [0.6, 0.052], [0.9, 0.012], [1, 0.008]],
    paint: (u, v) => { const c = belly('#5b6670', '#8b969e', '#f2f2ee', v, 0.36, 0.5);

 if (u > 0.2 && u < 0.27 && v > 0.3 && v < 0.6 && Math.sin(u * 240) > 0.3) return c.multiplyScalar(0.45);

 return v > 0.55 && wavy(u, v, 10) > 0.74 ? c.multiplyScalar(0.72) : c; },
    fins: [{ at: 'top', u: [0.34, 0.5], h: [[0, 0.01], [0.28, 0.12], [1, 0.005]], c: ['#55606a', '#7a858e'], back: 0.06 }, { at: 'top', u: [0.66, 0.74], h: [[0, 0.01], [0.3, 0.05], [1, 0.005]], c: ['#55606a', '#7a858e'], back: 0.03 }, { at: 'bot', u: [0.7, 0.77], h: [[0, 0.01], [0.3, 0.04], [1, 0.005]], c: ['#7d8891', '#a5afb6'], back: 0.03 }],
    tail: { len: 0.2, up: 0.14, down: 0.055, notch: 0.42, c: ['#55606a', '#7a858e'] }, pecs: [{ u: 0.3, y: -0.05, len: 0.17, w: 0.08, c: ['#67727b', '#909ba3'], spread: 0.9 }], eye: { u: 0.075, y: 0.016, r: 0.0075, iris: '#222a2e' }, wag: 0.07
  }),
  ray: () => { const L = 1.7;

 return makeFish({ // 赤鳐：菱形大翅，背面红褐，长鞭尾，翅膀上下扇
    L, top: [[0, 0.002], [0.3, 0.04], [0.65, 0.032], [1, 0.006]], bot: [[0, -0.002], [0.3, -0.02], [0.65, -0.016], [1, -0.005]], wid: [[0, 0.03], [0.14, 0.2], [0.38, 0.5], [0.46, 0.53], [0.72, 0.19], [1, 0.02]], rings: 40, seg: 22,
    paint: (u, v) => { if (v < 0.5) return col('#f1e6dc');

 const c = mixC(col('#7a5138'), col('#a06c48'), 0.5 + 0.5 * wavy(u, v, 6));

 return c; },
    eye: { u: 0.2, y: 0.03, r: 0.012, iris: '#8a6a3c' },
    extra: (_, X) => chain([[X(1), 0, 0], [X(1.18), 0.01, 0], [X(1.42), 0.03, 0], [X(1.7), 0.01, 0]], 0.014, 0.002, col('#6c4631')),
    motion: (v) => [Math.abs(v.x) > L * 0.5 ? L * 0.03 : 0, v.x * 3, L * 0.13 * (Math.abs(v.z) / (0.5 * L)) ** 2]
  }); },
  turtle: () => { const L = 1.25, shell = (u, v) => { if (v < 0.42) return col('#e0cf9e');

 const s = wavy(u, v, 4.2);

 return mixC(col('#4a5a34'), col('#7f6f3e'), 0.5 + 0.5 * s).multiplyScalar(Math.abs(s) < 0.08 ? 0.55 : 1); }, skin = col('#5f6e4e'), skin2 = col('#8a9570');

 return makeFish({ // 绿海龟：扁圆背甲一块块，四片桨状鳍肢
    L, top: [[0, 0.015], [0.14, 0.08], [0.45, 0.14], [0.8, 0.075], [1, 0.012]], bot: [[0, -0.01], [0.14, -0.035], [0.45, -0.05], [0.8, -0.03], [1, -0.008]], wid: [[0, 0.05], [0.14, 0.28], [0.42, 0.36], [0.75, 0.23], [1, 0.03]], paint: shell, rings: 36, seg: 24,
    extra: (_, X) => { const p = [loft({ L: 0.3, x0: X(0) + 0.11, top: [[0, 0.05], [0.4, 0.2], [1, 0.14]], bot: [[0, -0.05], [0.4, -0.16], [1, -0.12]], wid: [[0, 0.05], [0.4, 0.2], [1, 0.14]], paint: (u, v) => (v > 0.45 && wavy(u, v, 5) > 0.2 ? col('#39452f') : v > 0.4 ? col('#6a7a55') : col('#d9cfa0')), rings: 16, seg: 14 }), ...eyes(X(0) + 0.19, 0.03, 0.05, 0.022, col('#2d2a20'))]; const flip = (x, len, w, tilt) => { for (const s of [1, -1]) p.push(fin((t) => [x + lerp(-w / 2, w / 2, t), 0], (t) => [x + lerp(-w / 2, w / 2, t) - len * 0.25, -len * (0.45 + 0.55 * Math.sin(Math.PI * t) ** 0.6)], skin, skin2, 10).rotateX(s * tilt).translate(0, -0.02, s * 0.36)); };

 flip(X(0.3), 0.72, 0.26, 1.42); flip(X(0.85), 0.3, 0.18, 1.42);

 return p; },
    motion: (v) => [0, 0, Math.abs(v.z) > 0.38 ? 0.26 * ((Math.abs(v.z) - 0.38) / 0.6) : 0]
  }); },
  squid: () => { const L = 0.7;

 return makeFish({ // 乌贼：椭圆外套膜，周身一圈肉鳍，头上十条腕
    L, top: [[0, 0.06], [0.1, 0.13], [0.5, 0.16], [0.85, 0.09], [1, 0.012]], bot: [[0, -0.06], [0.1, -0.11], [0.5, -0.13], [0.85, -0.08], [1, -0.012]], wid: [[0, 0.06], [0.2, 0.15], [0.55, 0.17], [0.88, 0.08], [1, 0.012]],
    paint: (u, v) => { const c = belly('#a0663f', '#d8b08a', '#f4e8dc', v, 0.4, 0.72);

 return v > 0.5 && Math.sin(u * 42) * Math.sin(v * 25) > 0.45 ? c.multiplyScalar(0.55) : c; }, wag: 0.012,
    extra: (l, X) => { const p = [...eyes(X(0) + 0.05, 0.015, 0.09, 0.03, col('#dfe6d6'))], c = col('#c79a74'), head = loft({ L: 0.16, x0: X(0) + 0.06, top: [[0, 0.3], [0.5, 0.5], [1, 0.42]], bot: [[0, -0.3], [0.5, -0.5], [1, -0.42]], wid: [[0, 0.3], [0.5, 0.56], [1, 0.46]], paint: () => col('#d0a581'), rings: 8, seg: 12 }); p.push(head);

 for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2, x0 = X(0) + 0.12, len = i % 5 === 0 ? 0.42 : 0.24, y = Math.cos(a) * 0.05, z = Math.sin(a) * 0.05; p.push(...chain([[x0, y, z], [x0 + len * 0.45, y * 1.6, z * 1.6], [x0 + len, y * 1.1 - 0.02, z * 1.2]], 0.014, 0.003, c)); }

 for (const s of [1, -1]) p.push(fin((t) => [X(lerp(0.08, 0.98, t)), 0], (t) => [X(lerp(0.08, 0.98, t)), 0.075 * Math.sin(Math.PI * t) ** 0.6 + 0.005], col('#c8976e'), col('#ead1b6'), 22).rotateX(s * 1.5).translate(0, 0, s * 0).translate(0, -0.005, s * 0.1));

 return p; }
  }); },
  sardine: () => makeFish({ // 沙丁鱼：一大群，蓝背银肚，体侧一排黑点
    L: 0.3, rings: 18, seg: 10, top: [[0, 0.01], [0.15, 0.08], [0.42, 0.105], [0.8, 0.05], [1, 0.03]], bot: [[0, -0.012], [0.15, -0.085], [0.42, -0.11], [0.8, -0.05], [1, -0.03]], wid: [[0, 0.005], [0.2, 0.05], [0.5, 0.058], [1, 0.012]],
    paint: (u, v) => { const c = belly('#2c6f98', '#c9dbe5', '#f6f9fa', v, 0.5, 0.68);

 return v > 0.56 && v < 0.64 && u > 0.25 && Math.sin(u * 62) > 0.6 ? c.multiplyScalar(0.3) : c; },
    fins: [{ at: 'top', u: [0.42, 0.58], h: [[0, 0.02], [0.3, 0.09], [1, 0.02]], c: ['#7898ac', '#bcd0db'] }], tail: { len: 0.19, up: 0.11, down: 0.11, notch: 0.68, c: ['#7898ac', '#bcd0db'] }, eye: { u: 0.11, y: 0.02, r: 0.03, iris: '#eef2f2' }
  }),
  tuna: () => makeFish({ // 黄鳍金枪鱼：纺锤形，深蓝背，镰刀状黄鳍，一排小离鳍，月牙尾
    L: 1.8, rings: 40, top: [[0, 0.004], [0.1, 0.06], [0.35, 0.125], [0.62, 0.09], [0.9, 0.018], [1, 0.012]], bot: [[0, -0.008], [0.1, -0.065], [0.35, -0.13], [0.62, -0.09], [0.9, -0.018], [1, -0.012]], wid: [[0, 0.004], [0.12, 0.07], [0.36, 0.115], [0.7, 0.06], [1, 0.006]],
    paint: (u, v) => mixC(belly('#16325e', '#7f97ad', '#eff3f5', v, 0.4, 0.62), col('#e5c23c'), v > 0.5 && v < 0.58 && u > 0.15 && u < 0.7 ? 0.45 : 0),
    fins: [{ at: 'top', u: [0.36, 0.46], h: [[0, 0.01], [0.3, 0.1], [1, 0.01]], c: ['#223d66', '#3b5a84'], back: 0.04 }, { at: 'top', u: [0.54, 0.62], h: [[0, 0.01], [0.28, 0.28], [1, 0.01]], c: ['#e0b52e', '#f2d458'], back: 0.13 }, { at: 'bot', u: [0.57, 0.64], h: [[0, 0.01], [0.28, 0.26], [1, 0.01]], c: ['#e0b52e', '#f2d458'], back: 0.13 }],
    tail: { len: 0.17, up: 0.19, down: 0.19, notch: 0.82, c: ['#223d66', '#44668c'] }, pecs: [{ u: 0.29, y: 0.01, len: 0.27, w: 0.05, c: ['#223d66', '#3f5f88'], spread: 0.25 }], eye: { u: 0.08, y: 0.022, r: 0.013, iris: '#d9dfc0' },
    extra: (L, X, T, B) => { const p = [], c = col('#efc93a');

 for (let i = 0; i < 7; i++) { const u = 0.68 + i * 0.038;

 for (const [edge, s] of [[T, 1], [B, -1]]) p.push(fin((t) => [X(u + t * 0.018), edge(u)], (t) => [X(u + t * 0.018) - 0.025, edge(u) + s * 0.05 * (1 - t * 0.5)], c, c, 2)); }

 return p; }
  }),
  butterfly: () => makeFish({ // 丝蝴蝶鱼：圆盘身子，白底斜纹，黑带穿过眼睛，后半身明黄
    L: 0.34, rings: 26, seg: 12, top: [[0, 0.01], [0.12, 0.13], [0.36, 0.36], [0.56, 0.4], [0.82, 0.22], [1, 0.12]], bot: [[0, -0.01], [0.12, -0.13], [0.36, -0.34], [0.58, -0.38], [0.82, -0.2], [1, -0.11]], wid: [[0, 0.01], [0.2, 0.06], [0.5, 0.075], [1, 0.02]],
    paint: (u, v) => { if (u > 0.13 && u < 0.2) return col('#15161a');

 const base = u > 0.62 ? col('#f2c81e') : col('#f7f4e8');

 return u <= 0.62 && Math.sin((u + v * 0.7) * 44) > 0.5 ? col('#3d3a36') : base; },
    fins: [{ at: 'top', u: [0.4, 0.98], h: [[0, 0.03], [0.5, 0.12], [1, 0.06]], c: ['#f2c81e', '#fae05a'], back: 0.06 }, { at: 'bot', u: [0.5, 0.98], h: [[0, 0.03], [0.5, 0.11], [1, 0.05]], c: ['#f2c81e', '#fae05a'], back: 0.05 }], tail: { len: 0.17, up: 0.13, down: 0.13, notch: -0.06, c: ['#f6dc6a', '#fbf2c8'] }, pecs: [{ u: 0.3, y: -0.02, len: 0.14, w: 0.07, c: ['#f8efc8', '#fdf8e4'] }], eye: { u: 0.165, y: 0.07, r: 0.03, iris: '#1a1b1f' }
  }),
  angel: () => makeFish({ // 主刺盖鱼：蓝底金色细条纹，脸上一块黑，尾巴金黄
    L: 0.48, rings: 28, seg: 12, top: [[0, 0.015], [0.12, 0.17], [0.38, 0.32], [0.6, 0.31], [0.85, 0.15], [1, 0.1]], bot: [[0, -0.02], [0.14, -0.15], [0.4, -0.3], [0.62, -0.29], [0.85, -0.13], [1, -0.09]], wid: [[0, 0.01], [0.2, 0.07], [0.5, 0.085], [1, 0.02]],
    paint: (u, v) => { if (u < 0.22 && v > 0.32 && v < 0.62) return col('#101825');

 return Math.sin((u * 0.4 + v) * 62) > 0.1 ? col('#f0c52a') : col('#1d4fa6'); },
    fins: [{ at: 'top', u: [0.32, 1], h: [[0, 0.04], [0.55, 0.11], [0.92, 0.19], [1, 0.04]], c: ['#1d4fa6', '#f0c52a'], back: 0.1 }, { at: 'bot', u: [0.42, 1], h: [[0, 0.04], [0.6, 0.1], [0.92, 0.17], [1, 0.04]], c: ['#1d4fa6', '#3f7cd0'], back: 0.09 }], tail: { len: 0.16, up: 0.12, down: 0.12, notch: -0.12, c: ['#e8b82a', '#f8dc62'] }, pecs: [{ u: 0.3, y: -0.03, len: 0.13, w: 0.07, c: ['#f0c52a', '#f8e090'] }], eye: { u: 0.14, y: 0.07, r: 0.028, iris: '#2b6fb0' }
  }),
  surgeon: () => makeFish({ // 拟刺尾鲷：宝蓝身子一道黑「调色板」，黄尾巴
    L: 0.4, rings: 26, seg: 12, top: [[0, 0.015], [0.14, 0.15], [0.42, 0.25], [0.72, 0.19], [1, 0.06]], bot: [[0, -0.015], [0.14, -0.13], [0.42, -0.23], [0.72, -0.17], [1, -0.055]], wid: [[0, 0.008], [0.2, 0.05], [0.5, 0.062], [1, 0.012]],
    paint: (u, v) => { const inPal = v > 0.42 && v < 0.82 && u > 0.22 && u < 0.86 && Math.abs(v - 0.62 - 0.14 * Math.sin(u * 8)) < 0.13; const loop = v > 0.46 && v < 0.62 && u > 0.56 && u < 0.76;

 return inPal && !loop ? col('#090d18') : col('#1f5fd2'); },
    fins: [{ at: 'top', u: [0.3, 0.96], h: [[0, 0.03], [0.5, 0.08], [1, 0.03]], c: ['#15264f', '#2f6fdc'] }, { at: 'bot', u: [0.5, 0.96], h: [[0, 0.03], [0.5, 0.07], [1, 0.03]], c: ['#15264f', '#2f6fdc'] }], tail: { len: 0.2, up: 0.14, down: 0.14, notch: 0.28, c: ['#f2c81e', '#fae05a'] }, pecs: [{ u: 0.3, y: 0, len: 0.14, w: 0.08, c: ['#f2c81e', '#3a6fd8'] }], eye: { u: 0.13, y: 0.05, r: 0.03, iris: '#142040' }
  }),
  clown: () => makeFish({ // 公子小丑鱼：橘红，三道镶黑边的白带
    L: 0.2, rings: 20, seg: 10, top: [[0, 0.03], [0.14, 0.15], [0.42, 0.2], [0.75, 0.13], [1, 0.08]], bot: [[0, -0.03], [0.14, -0.13], [0.42, -0.18], [0.75, -0.12], [1, -0.075]], wid: [[0, 0.02], [0.2, 0.09], [0.5, 0.1], [1, 0.03]],
    paint: (u) => { for (const [a, b] of [[0.2, 0.28], [0.52, 0.63], [0.9, 0.98]]) { if (u > a && u < b) return col('#fbfbf6'); if (u > a - 0.025 && u < b + 0.025) return col('#15120f'); }

 return col('#ee6a1a'); },
    fins: [{ at: 'top', u: [0.3, 0.9], h: [[0, 0.04], [0.2, 0.12], [0.6, 0.08], [1, 0.05]], c: ['#ee6a1a', '#17120f'] }, { at: 'bot', u: [0.58, 0.9], h: [[0, 0.04], [0.5, 0.11], [1, 0.04]], c: ['#ee6a1a', '#17120f'] }], tail: { len: 0.17, up: 0.12, down: 0.12, notch: -0.12, c: ['#ee6a1a', '#17120f'] }, pecs: [{ u: 0.3, y: -0.02, len: 0.14, w: 0.09, c: ['#ee6a1a', '#17120f'] }], eye: { u: 0.13, y: 0.055, r: 0.04, iris: '#e4b070' }
  }),
  parrot: () => makeFish({ // 鹦嘴鱼：绿松石底粉色花纹，鸟嘴一样的牙板
    L: 0.8, rings: 30, top: [[0, 0.02], [0.1, 0.115], [0.36, 0.17], [0.7, 0.12], [1, 0.06]], bot: [[0, -0.02], [0.1, -0.09], [0.36, -0.15], [0.7, -0.1], [1, -0.055]], wid: [[0, 0.015], [0.14, 0.075], [0.42, 0.098], [1, 0.016]],
    paint: (u, v) => (wavy(u, v, 9) > 0.32 ? col('#ef83a8') : mixC(col('#1ea99a'), col('#7fd14f'), v)),
    fins: [{ at: 'top', u: [0.28, 0.9], h: [[0, 0.03], [0.5, 0.06], [1, 0.03]], c: ['#d96a94', '#35b9b0'] }, { at: 'bot', u: [0.56, 0.9], h: [[0, 0.03], [0.5, 0.055], [1, 0.03]], c: ['#d96a94', '#35b9b0'] }], tail: { len: 0.17, up: 0.14, down: 0.14, notch: 0.68, c: ['#1ea99a', '#ef83a8'] }, pecs: [{ u: 0.3, y: -0.02, len: 0.12, w: 0.05, c: ['#35b9b0', '#f4a5c2'] }], eye: { u: 0.12, y: 0.05, r: 0.018, iris: '#ecc85a' },
    extra: (L, X) => [painted(new THREE.SphereGeometry(0.038 * L, 8, 6).scale(1, 0.75, 1.1).translate(X(0) + 0.006, 0, 0), col('#d8f0e4'))]
  }),
  lion: () => makeFish({ // 蓑鲉（狮子鱼）：红白横纹，背鳍长刺，胸鳍像两把大扇子
    L: 0.46, rings: 26, seg: 12, top: [[0, 0.03], [0.14, 0.12], [0.4, 0.17], [0.76, 0.1], [1, 0.05]], bot: [[0, -0.05], [0.14, -0.13], [0.42, -0.16], [0.76, -0.09], [1, -0.045]], wid: [[0, 0.03], [0.2, 0.09], [0.5, 0.095], [1, 0.016]],
    paint: (u, v) => (Math.sin(u * 62 + v * 2) > 0.1 ? col('#8d2a1e') : col('#f3e7d4')),
    fins: [{ at: 'top', u: [0.2, 0.62], h: [[0, 0.1], [0.3, 0.42], [0.7, 0.34], [1, 0.1]], c: ['#8d2a1e', '#f0dfc6'], back: 0.09 }, { at: 'top', u: [0.62, 0.92], h: [[0, 0.08], [0.5, 0.13], [1, 0.04]], c: ['#9c3a2a', '#ead6ba'] }, { at: 'bot', u: [0.66, 0.92], h: [[0, 0.04], [0.5, 0.12], [1, 0.03]], c: ['#9c3a2a', '#ead6ba'] }], tail: { len: 0.2, up: 0.12, down: 0.12, notch: -0.1, c: ['#a3402f', '#efdcc0'] }, pecs: [{ u: 0.26, y: -0.04, len: 0.46, w: 0.26, c: ['#8d2a1e', '#f0dfc6'], spread: 1.05 }], eye: { u: 0.14, y: 0.06, r: 0.032, iris: '#c5892e' }
  }),
  moray: () => { const L = 1.7;

 return makeFish({ // 裸胸鳝（海鳗）：长条，黄绿底黑斑，一条背鳍到尾
    L, rings: 54, seg: 12, top: [[0, 0.004], [0.06, 0.04], [0.2, 0.052], [0.75, 0.042], [1, 0.004]], bot: [[0, -0.012], [0.06, -0.038], [0.2, -0.05], [0.75, -0.04], [1, -0.004]], wid: [[0, 0.01], [0.1, 0.034], [0.6, 0.03], [1, 0.003]],
    paint: (u, v) => (wavy(u, v, 16) > 0.1 ? col('#2a3320') : col('#b4b94a')), fins: [{ at: 'top', u: [0.14, 1], h: [[0, 0.01], [0.3, 0.022], [1, 0.006]], c: ['#7c8240', '#a9ad52'], back: 0.003 }, { at: 'bot', u: [0.5, 1], h: [[0, 0.006], [0.4, 0.02], [1, 0.005]], c: ['#7c8240', '#a9ad52'], back: 0.003 }], eye: { u: 0.05, y: 0.018, r: 0.0085, iris: '#e6d66e' },
    motion: (v) => { const u = (L / 2 - v.x) / L;

 return [L * 0.1 * smooth(0, 0.5, u), u * 12, 0]; }
  }); },
  hammer: () => { const L = 2.9;

 return makeFish({ // 路氏双髻鲨：T 字形的头，高背鳍，上长下短的尾
    L, rings: 40, top: [[0, 0.018], [0.09, 0.04], [0.3, 0.08], [0.56, 0.066], [0.86, 0.018], [1, 0.012]], bot: [[0, -0.018], [0.09, -0.036], [0.3, -0.07], [0.56, -0.058], [0.86, -0.016], [1, -0.011]], wid: [[0, 0.02], [0.09, 0.04], [0.32, 0.07], [0.62, 0.046], [1, 0.006]],
    paint: (u, v) => belly('#6a6f6a', '#969b92', '#f4f3ec', v, 0.36, 0.5), fins: [{ at: 'top', u: [0.31, 0.43], h: [[0, 0.01], [0.26, 0.17], [1, 0.005]], c: ['#585e59', '#83897f'], back: 0.09 }, { at: 'top', u: [0.72, 0.78], h: [[0, 0.01], [0.3, 0.04], [1, 0.005]], c: ['#585e59', '#83897f'], back: 0.03 }], tail: { len: 0.2, up: 0.16, down: 0.05, notch: 0.45, c: ['#585e59', '#83897f'] }, pecs: [{ u: 0.3, y: -0.05, len: 0.14, w: 0.06, c: ['#6c726c', '#979d94'], spread: 0.9 }],
    extra: (l, X) => { const head = loft({ L: 0.82, top: [[0, 0.02], [0.5, 0.05], [1, 0.02]], bot: [[0, -0.02], [0.5, -0.045], [1, -0.02]], wid: [[0, 0.09], [0.5, 0.14], [1, 0.09]], paint: (u, v) => (v > 0.45 ? col('#73786f') : col('#eeece2')), rings: 18, seg: 12 }).rotateY(Math.PI / 2).translate(X(0.035), 0, 0), p = [head];

 for (const s of [1, -1]) p.push(painted(new THREE.SphereGeometry(0.024, 8, 6).translate(X(0.035), 0.01, s * 0.41), col('#d8c88a')), painted(new THREE.SphereGeometry(0.013, 6, 5).translate(X(0.035), 0.01, s * 0.43), col('#050608')));

 return p; }
  }); },
  sunfish: () => makeFish({ // 翻车鱼：巨大的圆盘，没有尾柄，上下两片高鳍，银灰带斑
    L: 2.3, rings: 34, seg: 22, top: [[0, 0.03], [0.1, 0.2], [0.42, 0.42], [0.76, 0.38], [1, 0.1]], bot: [[0, -0.03], [0.1, -0.2], [0.42, -0.42], [0.76, -0.38], [1, -0.1]], wid: [[0, 0.02], [0.2, 0.09], [0.55, 0.115], [1, 0.03]],
    paint: (u, v) => mixC(belly('#6c7a84', '#a8b4ba', '#eef1f2', v, 0.3, 0.8), col('#59666f'), wavy(u, v, 7) > 0.4 ? 0.55 : 0), fins: [{ at: 'top', u: [0.7, 0.92], h: [[0, 0.03], [0.5, 0.58], [1, 0.03]], c: ['#59666f', '#8b98a0'], back: 0.2 }, { at: 'bot', u: [0.7, 0.92], h: [[0, 0.03], [0.5, 0.56], [1, 0.03]], c: ['#59666f', '#8b98a0'], back: 0.2 }], tail: { len: 0.09, up: 0.3, down: 0.3, notch: -0.3, c: ['#59666f', '#8b98a0'] }, pecs: [{ u: 0.3, y: 0.02, len: 0.13, w: 0.1, c: ['#6c7a84', '#9ca9b1'], spread: 0.5 }], eye: { u: 0.13, y: 0.09, r: 0.022, iris: '#b8bcae' }, wag: 0.014,
    motion: (v) => [Math.abs(v.y) > 0.8 ? 0.34 * ((Math.abs(v.y) - 0.8) / 1.2) : 0, 0, 0]
  }),
  whaleshark: () => makeFish({ // 鲸鲨：世界上最大的鱼，宽扁的大嘴，蓝灰底上满身白点和横纹
    L: 7, rings: 60, seg: 26, top: [[0, 0.012], [0.06, 0.06], [0.3, 0.1], [0.55, 0.09], [0.85, 0.03], [1, 0.018]], bot: [[0, -0.03], [0.06, -0.062], [0.3, -0.088], [0.55, -0.074], [0.85, -0.025], [1, -0.016]], wid: [[0, 0.035], [0.08, 0.095], [0.3, 0.105], [0.6, 0.07], [0.9, 0.012], [1, 0.007]],
    paint: (u, v) => { const c = belly('#34506a', '#4f6e86', '#f1f2ee', v, 0.32, 0.46);

 if (v > 0.38 && Math.sin(u * 150 + Math.sin(v * 40)) * Math.sin(v * 92) > 0.62) return col('#e5edf0');

 return v > 0.38 && Math.sin(u * 54) > 0.96 ? col('#c6d4dc') : c; },
    fins: [{ at: 'top', u: [0.48, 0.61], h: [[0, 0.01], [0.3, 0.1], [1, 0.005]], c: ['#2d4760', '#4c6b84'], back: 0.06 }, { at: 'top', u: [0.77, 0.83], h: [[0, 0.01], [0.3, 0.045], [1, 0.005]], c: ['#2d4760', '#4c6b84'], back: 0.03 }], tail: { len: 0.2, up: 0.2, down: 0.09, notch: 0.5, c: ['#2d4760', '#4c6b84'] }, pecs: [{ u: 0.26, y: -0.05, len: 0.2, w: 0.09, c: ['#2d4760', '#4c6b84'], spread: 0.9 }], eye: { u: 0.055, y: 0.012, r: 0.0045, iris: '#242a2e' }, wag: 0.055
  }),
  manta: () => { const L = 2.6;

 return makeFish({ // 蝠鲼：翼展很大，背黑肚白，头前一对卷起的头鳍，慢慢扇着飞
    L, rings: 44, seg: 26, top: [[0, 0.004], [0.3, 0.05], [0.65, 0.04], [1, 0.006]], bot: [[0, -0.004], [0.3, -0.03], [0.65, -0.024], [1, -0.005]], wid: [[0, 0.16], [0.12, 0.3], [0.36, 0.86], [0.44, 0.94], [0.7, 0.25], [1, 0.03]],
    paint: (u, v) => { if (v < 0.5) return wavy(u, v, 8) > 0.72 ? col('#3c4148') : col('#f4f4ee');

 return u < 0.42 && v > 0.66 && v < 0.86 ? col('#d9dcd8') : col('#15191f'); },
    eye: { u: 0.07, y: 0, r: 0.012, iris: '#3b3b34' },
    extra: (l, X) => { const p = chain([[X(1), 0, 0], [X(1.12), 0.01, 0], [X(1.26), 0.03, 0]], 0.022, 0.003, col('#14181e')), c = col('#20252c'), c2 = col('#3b424b');

 for (const s of [1, -1]) p.push(fin((t) => [X(0) - lerp(0, 0.14, t), 0], (t) => [X(0) - lerp(0, 0.14, t) + 0.5 * (1 - t * 0.25), 0.04 + 0.05 * t], c, c2, 8).rotateX(s * 1.1).translate(0, 0, s * 0.38));

 return p; },
    motion: (v) => [Math.abs(v.x) > L * 0.5 ? L * 0.02 : 0, v.x * 2, L * 0.2 * (Math.abs(v.z) / (0.94 * L)) ** 1.7]
  }); },
};

/** 海蜇：半透明的伞，下面八条褶皱的口腕，一圈细丝。 */
function jellyGeometry() {
  const pts = [[0.001, 0.62], [0.28, 0.6], [0.58, 0.46], [0.8, 0.22], [0.92, 0], [0.86, -0.05], [0.62, 0.02], [0.3, 0.1], [0.001, 0.12]].map(([x, y]) => new THREE.Vector2(x, y));
  const parts = [painted(new THREE.LatheGeometry(pts, 24), (v) => mixC(col('#f0e2ee'), col('#d7a6c6'), smooth(0.1, 0.62, v.y)))], oral = col('#eadcef'), thread = col('#f4d9cf');

  for (let i = 0; i < 8; i++) {
    const a = (i / 8) * Math.PI * 2, c = Math.cos(a), s = Math.sin(a), arm = [];

    for (let k = 0; k <= 7; k++) { const d = 0.16 + k * 0.012, w = 0.05 * Math.sin(k * 2.3); arm.push([c * d - s * w, 0.08 - k * 0.2, s * d + c * w]); }

    parts.push(...chain(arm, 0.075, 0.018, oral));
  }

  for (let i = 0; i < 18; i++) { const a = (i / 18) * Math.PI * 2; parts.push(tube([Math.cos(a) * 0.88, -0.02, Math.sin(a) * 0.88], [Math.cos(a) * 0.9, -1.1 - (i % 3) * 0.28, Math.sin(a) * 0.9], 0.012, 0.002, thread, 4)); }

  return withMotion(mergeGeometries(parts), () => [0, 0, 0]);
}

export const SPECIES = Object.freeze({ ...FISH, jelly: jellyGeometry });

// ── 海底的东西（不动的，合成一块）──────────────────────────────
function starfish(c) {
  const sh = new THREE.Shape();

  for (let i = 0; i < 10; i++) { const a = (i / 10) * Math.PI * 2, r = i % 2 ? 0.08 : 0.24; sh[i ? 'lineTo' : 'moveTo'](Math.cos(a) * r, Math.sin(a) * r); }

  return painted(new THREE.ExtrudeGeometry(sh, { depth: 0.035, bevelEnabled: true, bevelThickness: 0.02, bevelSize: 0.018, bevelSegments: 2 }).rotateX(-Math.PI / 2), c);
}

function anemone(c, tip) {
  const parts = [painted(new THREE.CylinderGeometry(0.1, 0.14, 0.14, 12).translate(0, 0.07, 0), col('#c9a68a'))];

  for (let i = 0; i < 26; i++) { const a = i * 2.4, r = 0.03 + (i / 26) * 0.09, h = 0.18 + (i % 4) * 0.02; parts.push(...chain([[Math.cos(a) * r, 0.13, Math.sin(a) * r], [Math.cos(a) * (r + 0.05), 0.13 + h * 0.6, Math.sin(a) * (r + 0.05)], [Math.cos(a) * (r + 0.1), 0.13 + h, Math.sin(a) * (r + 0.1)]], 0.012, 0.003, i % 2 ? c : tip)); }

  return mergeGeometries(parts);
}

function urchin() {
  const parts = [painted(new THREE.SphereGeometry(0.11, 12, 8).scale(1, 0.75, 1).translate(0, 0.08, 0), col('#2c1e3a'))], c = col('#3c2a52');

  for (let i = 0; i < 46; i++) { const y = 1 - (i / 45) * 1.5, r = Math.sqrt(Math.max(0, 1 - y * y)), a = i * 2.4, d = [Math.cos(a) * r, y, Math.sin(a) * r]; parts.push(tube([d[0] * 0.09, 0.08 + d[1] * 0.07, d[2] * 0.09], [d[0] * 0.27, 0.08 + d[1] * 0.2, d[2] * 0.27], 0.007, 0.0015, c, 3)); }

  return mergeGeometries(parts);
}

function crab() { // 梭子蟹：宽壳两头尖，八条腿一对大螯
  const shell = loft({ L: 0.15, top: [[0, 0.1], [0.5, 0.42], [1, 0.1]], bot: [[0, -0.08], [1, -0.08]], wid: [[0, 0.6], [0.3, 1.45], [0.42, 1.65], [0.7, 1.05], [1, 0.34]], paint: (u, v) => (v > 0.45 ? mixC(col('#5a7a78'), col('#7c6a4a'), 0.5 + 0.5 * wavy(u, v, 5)) : col('#e7e3d4')), rings: 14, seg: 16 }).translate(0, 0.08, 0), parts = [shell], leg = col('#6a8a8c');

  for (const s of [1, -1]) {
    for (let i = 0; i < 4; i++) { const x = 0.03 - i * 0.035; parts.push(...chain([[x, 0.08, s * 0.15], [x - 0.02, 0.15, s * 0.3], [x - 0.05, 0.02, s * 0.42]], 0.016, 0.005, leg)); }

    parts.push(...chain([[0.05, 0.08, s * 0.16], [0.17, 0.14, s * 0.28], [0.28, 0.11, s * 0.2]], 0.024, 0.014, leg), painted(new THREE.SphereGeometry(0.05, 8, 6).scale(1.5, 0.75, 0.75).translate(0.32, 0.11, s * 0.18), col('#3f7fa8')));
  }

  return mergeGeometries(parts);
}

function coral(c, seed) {
  const parts = [], grow = (p, a, b, len, r, d) => { const e = [p[0] + Math.cos(a) * Math.sin(b) * len, p[1] + Math.cos(b) * len, p[2] + Math.sin(a) * Math.sin(b) * len]; parts.push(tube(p, e, r, r * 0.72, c, 5));

 if (d > 0) for (let i = 0; i < 3; i++) grow(e, a + i * 2.1 + d * seed, b + 0.32, len * 0.74, r * 0.72, d - 1); };

  grow([0, 0, 0], seed, 0.12, 0.09, 0.024, 3);

  return mergeGeometries(parts);
}

function seahorse() { // 海马：站在海底的小东西，弯脖子卷尾巴
  const c = col('#e0a83a'), c2 = col('#c67f2a'), p = chain([[0.02, 0.48, 0], [0, 0.42, 0], [-0.03, 0.34, 0], [-0.02, 0.24, 0], [0.01, 0.15, 0], [0.03, 0.08, 0], [0, 0.03, 0], [-0.03, 0.05, 0]], 0.042, 0.008, c);

  p.push(tube([0.02, 0.48, 0], [0.09, 0.47, 0], 0.016, 0.01, c2), ...eyes(0.03, 0.49, 0.022, 0.009, col('#f1e4a4')));

  return mergeGeometries(p);
}

function lobster() { // 龙虾：分节的身子，两根长须
  const shell = (u) => (Math.sin(u * 40) > 0 ? col('#a33b24') : col('#7a2b1c')), body = loft({ L: 0.42, top: [[0, 0.1], [0.35, 0.2], [1, 0.08]], bot: [[0, -0.03], [1, -0.03]], wid: [[0, 0.08], [0.35, 0.17], [1, 0.1]], paint: shell, rings: 16, seg: 10 }).translate(0, 0.07, 0), p = [body], leg = col('#8a3322');

  for (const s of [1, -1]) {
    for (let i = 0; i < 4; i++) { const x = 0.1 - i * 0.05; p.push(...chain([[x, 0.07, s * 0.05], [x, 0.13, s * 0.14], [x - 0.03, 0.01, s * 0.2]], 0.01, 0.004, leg)); }

    p.push(...chain([[0.2, 0.09, s * 0.03], [0.42, 0.18, s * 0.15], [0.66, 0.1, s * 0.26]], 0.008, 0.002, col('#b76a3c')), ...chain([[0.16, 0.07, s * 0.06], [0.28, 0.07, s * 0.12], [0.36, 0.05, s * 0.1]], 0.018, 0.012, leg));
  }

  p.push(...eyes(0.2, 0.13, 0.04, 0.012, col('#14100c')));

  return mergeGeometries(p);
}

function giantClam() { // 砗磲：两片波浪壳，中间一圈发蓝的外套膜
  const pos = [], cols = [], idx = [], n = 34, shell = col('#d8d0be'), lip = col('#2c7fc4'), lip2 = col('#7ed0d8');

  for (const s of [1, -1]) for (let i = 0; i <= n; i++) { const a = (i / n) * Math.PI, wave = 0.03 * Math.sin(a * 12), x = Math.cos(a) * 0.3, h = Math.sin(a) * 0.17 + wave; const base = pos.length / 3; pos.push(x, 0, 0, x, h + 0.02, s * 0.1, x, h, s * 0.015); cols.push(shell.r, shell.g, shell.b, shell.r, shell.g, shell.b, ...(i % 2 ? [lip.r, lip.g, lip.b] : [lip2.r, lip2.g, lip2.b]));

 if (i < n) idx.push(base, base + 1, base + 3, base + 1, base + 4, base + 3, base + 1, base + 2, base + 4, base + 2, base + 5, base + 4); }

  return geoOf(pos, cols, idx);
}

function flounder() { // 牙鲆：贴在沙底上，两只眼都在朝上的这一面
  const L = 0.62, g = loft({ L, top: [[0, 0.002], [0.5, 0.03], [1, 0.004]], bot: [[0, -0.002], [0.5, -0.01], [1, -0.003]], wid: [[0, 0.015], [0.3, 0.2], [0.6, 0.2], [0.92, 0.05], [1, 0.03]], paint: (u, v) => (wavy(u, v, 8) > 0.3 ? col('#6c5f49') : col('#94866a')), rings: 24, seg: 20 });

  return mergeGeometries([g, painted(new THREE.SphereGeometry(0.018, 8, 6).translate(0.2, 0.022, 0.03), col('#d8c67a')), painted(new THREE.SphereGeometry(0.018, 8, 6).translate(0.16, 0.022, -0.03), col('#d8c67a'))]).translate(0, 0.012, 0);
}

function rock(r, seed, c) {
  const g = new THREE.IcosahedronGeometry(r, 1).toNonIndexed(), p = g.attributes.position, v = new THREE.Vector3();

  for (let i = 0; i < p.count; i++) { v.fromBufferAttribute(p, i); const k = 1 + 0.22 * Math.sin(v.x * 7 + seed) * Math.cos(v.z * 6 - seed) + 0.1 * Math.sin(v.y * 13 + seed * 2); p.setXYZ(i, v.x * k, v.y * k * 0.62, v.z * k); }

  g.computeVertexNormals();

  return painted(g, c);
}

function kelp(h, seed) { // 海带：一条宽宽的带子往上长，边上起皱
  const n = 16, w = 0.09, pos = [], cols = [], idx = [], c1 = col('#6c5a26'), c2 = col('#8f7c33');

  for (let i = 0; i <= n; i++) { const t = i / n, sway = Math.sin(t * 5 + seed) * 0.16 * t, wid = w * (0.4 + Math.sin(Math.PI * Math.min(1, t * 1.15)) * 0.8), ruffle = Math.sin(t * 40 + seed) * 0.02; pos.push(sway - wid, t * h, ruffle, sway + wid, t * h, -ruffle); const c = mixC(c1, c2, t); cols.push(c.r, c.g, c.b, c.r, c.g, c.b); }

  for (let i = 0; i < n; i++) { const a = i * 2; idx.push(a, a + 1, a + 2, a + 1, a + 3, a + 2); }

  return geoOf(pos, cols, idx);
}

/** 把一件东西放到 (x, y, z)，绕 y 转 a。 */
const placed = (g, x, y, z, a = 0) => g.rotateY(a).translate(x, y, z);

/**
 * 海底全家福：spot(az, 离窗多远) → [x, z]；近处只放矮的（鱼游的层在上面），高的海带和大礁石都在最后面，不跟鱼穿插。
 */
export function seabedGeometry(spot, y, azs, deep) {
  const parts = [], back = [], [a0, a1] = azs, at = (i, n) => lerp(a0, a1, i / (n - 1)), put = (make, az, lane, rot = 0, to = parts) => { const [x, z] = spot(az, lane); to.push(placed(make(), x, y, z, rot)); };

  const rockC = [col('#556d73'), col('#4a6068'), col('#667c7e')];

  for (let i = 0; i < 24; i++) put(() => rock(0.55 + (i % 4) * 0.28, i * 1.7, rockC[i % 3]), at(i, 24), deep - 0.5 - (i % 3) * 0.4, i, back);
  for (let i = 0; i < 80; i++) put(() => kelp(3.4 + (i % 5) * 0.7, i), at(i, 80), deep - 0.25 - (i % 4) * 0.3, i * 1.3, back);

  const low = [() => starfish(col('#d8703e')), () => anemone(col('#d9638a'), col('#f4c0d0')), () => urchin(), () => crab(), () => coral(col('#e27a5a'), 1.4), () => flounder(), () => starfish(col('#7a58b0')), () => coral(col('#e8c15c'), 2.6), () => anemone(col('#e8a23e'), col('#fbe2a4')), () => rock(0.17, 3, rockC[1]), () => seahorse(), () => lobster(), () => giantClam(), () => coral(col('#c96fd0'), 3.7), () => starfish(col('#3f8fc4'))];

  for (let i = 0; i < 66; i++) put(low[i % low.length], at(i, 66), 0.55 + ((i * 7) % 13) * 0.5, i * 2.1);

  return { low: mergeGeometries(parts), tall: mergeGeometries(back) };
}
