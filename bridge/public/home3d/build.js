// 3D 家：把零件清单（chibi.js、scene-parts.js 出的纯数据）变成 Three.js 网格。
// 同一类材质的零件合成一块几何（顶点颜色），所以一个小人只要三次绘制：吃光的、不吃光的（眼睛腮红）、描边。
import * as THREE from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';

const tmpColor = new THREE.Color();
const topColor = new THREE.Color();
const botColor = new THREE.Color();

/** 沿一串点的管子，粗细沿途变化；flat 把截面压扁（压扁方向朝 center 的径向，或朝 y 轴的径向）。两头封口。 */
export function taperedTube(part) {
  const pts = part.pts.map((p) => new THREE.Vector3(...p));
  const curve = new THREE.CatmullRomCurve3(pts, false, 'centripetal');
  const [lenSeg, radSeg] = part.seg || [12, 8];
  const rs = part.r;
  const flat = part.flat ?? 1;
  const center = part.center ? new THREE.Vector3(...part.center) : null;
  const radiusAt = (t) => {
    if (rs.length === 1) return rs[0];
    const x = t * (rs.length - 1), i = Math.min(rs.length - 2, Math.floor(x));
    return rs[i] + (rs[i + 1] - rs[i]) * (x - i);
  };
  const pos = [];
  const idx = [];
  const T = new THREE.Vector3(), D = new THREE.Vector3(), W = new THREE.Vector3(), P = new THREE.Vector3(), up = new THREE.Vector3(0, 1, 0);
  let lastD = null;
  for (let i = 0; i <= lenSeg; i++) {
    const t = i / lenSeg;
    curve.getPointAt(t, P);
    curve.getTangentAt(t, T).normalize();
    if (center) D.copy(P).sub(center);
    else if (part.axis) D.set(P.x, 0, P.z);
    else D.copy(Math.abs(T.y) > 0.9 ? new THREE.Vector3(1, 0, 0) : up).cross(T);
    D.addScaledVector(T, -D.dot(T));
    if (D.lengthSq() < 1e-10) D.copy(lastD || new THREE.Vector3(0, 0, 1));
    D.normalize();
    lastD = D.clone();
    W.crossVectors(T, D).normalize();
    const r = radiusAt(t);
    for (let j = 0; j < radSeg; j++) {
      const a = (j / radSeg) * Math.PI * 2;
      pos.push(P.x + W.x * Math.cos(a) * r + D.x * Math.sin(a) * r * flat, P.y + W.y * Math.cos(a) * r + D.y * Math.sin(a) * r * flat, P.z + W.z * Math.cos(a) * r + D.z * Math.sin(a) * r * flat);
    }
  }
  for (let i = 0; i < lenSeg; i++) {
    for (let j = 0; j < radSeg; j++) {
      const a = i * radSeg + j, b = i * radSeg + ((j + 1) % radSeg), c = (i + 1) * radSeg + j, d = (i + 1) * radSeg + ((j + 1) % radSeg);
      idx.push(a, c, b, b, c, d);
    }
  }
  for (const [ring, flip] of [[0, true], [lenSeg, false]]) { // 封口
    const t = ring / lenSeg;
    curve.getPointAt(t, P);
    const ci = pos.length / 3;
    pos.push(P.x, P.y, P.z);
    for (let j = 0; j < radSeg; j++) {
      const a = ring * radSeg + j, b = ring * radSeg + ((j + 1) % radSeg);
      if (flip) idx.push(ci, b, a); else idx.push(ci, a, b);
    }
  }
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  g.setIndex(idx);
  g.computeVertexNormals();
  return g;
}

/** 礁石、岛：二十面体细分后按噪声把顶点推进推出（同一位置的顶点推得一样，不裂缝），压扁成 sc 的样子。 */
export function rockGeometry(part) {
  const g = new THREE.IcosahedronGeometry(part.r ?? 1, part.detail ?? 2);
  const pos = g.attributes.position;
  const seed = Number(part.seed) || 1, rough = part.rough ?? 0.2;
  const v = new THREE.Vector3();
  const n3 = (x, y, z) => { const h = Math.sin(x * 12.9898 + y * 78.233 + z * 37.719 + seed * 4.1) * 43758.5453; return h - Math.floor(h); };
  for (let i = 0; i < pos.count; i++) {
    v.fromBufferAttribute(pos, i);
    const k = 2.3;
    const n = 0.55 * n3(Math.round(v.x * k), Math.round(v.y * k), Math.round(v.z * k)) + 0.45 * n3(Math.round(v.x * k * 2.1), Math.round(v.y * k * 2.1), Math.round(v.z * k * 2.1));
    v.multiplyScalar(1 + (n - 0.5) * 2 * rough);
    if (v.y < -0.2) v.y = -0.2 - (v.y + 0.2) * 0.3; // 底下压平一点，坐得住
    pos.setXYZ(i, v.x, v.y, v.z);
  }
  g.computeVertexNormals();
  return g;
}

const flatGeometry = (tris) => {
  const g = new THREE.BufferGeometry();
  g.setAttribute('position', new THREE.Float32BufferAttribute(tris, 3));
  g.computeVertexNormals();
  return g;
};
/** 四边形（a b c d 绕一圈）两个三角，朝 out 那边。 */
function pushQuad(out, a, b, c, d, dir) {
  const ux = b[0] - a[0], uy = b[1] - a[1], uz = b[2] - a[2], vx = c[0] - a[0], vy = c[1] - a[1], vz = c[2] - a[2];
  const n = [uy * vz - uz * vy, uz * vx - ux * vz, ux * vy - uy * vx];
  const face = n[0] * dir[0] + n[1] * dir[1] + n[2] * dir[2] >= 0 ? [a, b, c, a, c, d] : [a, c, b, a, d, c];
  for (const p of face) out.push(p[0], p[1], p[2]);
}
/** 倒角的盒子（2026-11-08 重做家具：直角太硬，边上切一刀光才有层次）。b：倒角多宽。 */
export function bevelBoxGeometry(w, h, d, b) {
  const W = w / 2, H = h / 2, D = d / 2, e = Math.min(b, W * 0.9, H * 0.9, D * 0.9);
  const A = (x, y, z) => [x * W, y * (H - e), z * (D - e)], B = (x, y, z) => [x * (W - e), y * H, z * (D - e)], C = (x, y, z) => [x * (W - e), y * (H - e), z * D];
  const T = [];
  for (const k of [-1, 1]) {
    pushQuad(T, A(k, -1, -1), A(k, 1, -1), A(k, 1, 1), A(k, -1, 1), [k, 0, 0]);
    pushQuad(T, B(-1, k, -1), B(1, k, -1), B(1, k, 1), B(-1, k, 1), [0, k, 0]);
    pushQuad(T, C(-1, -1, k), C(1, -1, k), C(1, 1, k), C(-1, 1, k), [0, 0, k]);
    for (const m of [-1, 1]) {
      pushQuad(T, A(k, m, -1), B(k, m, -1), B(k, m, 1), A(k, m, 1), [k, m, 0]);
      pushQuad(T, A(k, -1, m), C(k, -1, m), C(k, 1, m), A(k, 1, m), [k, 0, m]);
      pushQuad(T, B(-1, k, m), C(-1, k, m), C(1, k, m), B(1, k, m), [0, k, m]);
      for (const q of [-1, 1]) { const a = A(k, m, q), bb = B(k, m, q), c = C(k, m, q); pushQuad(T, a, bb, c, c, [k, m, q]); }
    }
  }
  return flatGeometry(T);
}
/** 一段弧形的厚墙：方位角 a0 到 a1（度，0 北 90 东），里半径 ri、外半径 ro，从 y 往上 h。上面封口，墙看着是实的。 */
export function arcGeometry({ ri, ro, a0, a1, y = 0, h = 1, seg }) {
  const n = seg || Math.max(2, Math.ceil(Math.abs(a1 - a0) / 7));
  const P = (r, a, yy) => [Math.sin(a) * r, yy, -Math.cos(a) * r];
  const T = [], y1 = y + h;
  for (let i = 0; i < n; i++) {
    const p = ((a0 + ((a1 - a0) * i) / n) * Math.PI) / 180, q = ((a0 + ((a1 - a0) * (i + 1)) / n) * Math.PI) / 180, m = (p + q) / 2, out = [Math.sin(m), 0, -Math.cos(m)];
    pushQuad(T, P(ro, p, y), P(ro, q, y), P(ro, q, y1), P(ro, p, y1), out);
    pushQuad(T, P(ri, p, y), P(ri, q, y), P(ri, q, y1), P(ri, p, y1), [-out[0], 0, -out[2]]);
    pushQuad(T, P(ri, p, y1), P(ri, q, y1), P(ro, q, y1), P(ro, p, y1), [0, 1, 0]);
    pushQuad(T, P(ri, p, y), P(ri, q, y), P(ro, q, y), P(ro, p, y), [0, -1, 0]);
  }
  const ra0 = (a0 * Math.PI) / 180, ra1 = (a1 * Math.PI) / 180, s = a1 >= a0 ? 1 : -1;
  pushQuad(T, P(ri, ra0, y), P(ro, ra0, y), P(ro, ra0, y1), P(ri, ra0, y1), [-Math.cos(ra0) * s, 0, -Math.sin(ra0) * s]);
  pushQuad(T, P(ri, ra1, y), P(ro, ra1, y), P(ro, ra1, y1), P(ri, ra1, y1), [Math.cos(ra1) * s, 0, Math.sin(ra1) * s]);
  return flatGeometry(T);
}

/** 一个零件 → 一块几何（已经摆到位置上，带顶点颜色）。 */
export function partGeometry(part) {
  let g;
  switch (part.s) {
    case 'sphere': {
      const [ws, hs] = part.seg || [12, 8];
      const [ps, pl] = part.phi || [0, Math.PI * 2];
      const [ts, tl] = part.theta || [0, Math.PI];
      g = new THREE.SphereGeometry(part.r ?? 1, ws, hs, ps, pl, ts, tl);
      break;
    }
    case 'cyl': g = new THREE.CylinderGeometry(part.rt, part.rb, part.h, part.seg || 10, 1, Boolean(part.open)); break;
    case 'box': g = part.bev ? bevelBoxGeometry(part.w, part.h, part.d, part.bev) : new THREE.BoxGeometry(part.w, part.h, part.d); break;
    case 'arc': g = arcGeometry(part); break;
    case 'torus': { const [ts, rs] = part.seg || [6, 16]; g = new THREE.TorusGeometry(part.r, part.t, ts, rs, part.arc ?? Math.PI * 2); break; }
    case 'lathe': {
      const [ps, pl] = part.phi || [0, Math.PI * 2];
      // 点按从下往上排，面才朝外（外形从上往下写的就倒过来）；inward：屋里的墙，要面朝里，照写的顺序（从上往下）
      const pts = !part.inward && part.pts[0][1] > part.pts.at(-1)[1] ? [...part.pts].reverse() : part.pts;
      g = new THREE.LatheGeometry(pts.map(([r, y]) => new THREE.Vector2(r, y)), part.seg || 16, ps, pl);
      break;
    }
    case 'tube': g = taperedTube(part); break;
    case 'cone': g = new THREE.ConeGeometry(part.r, part.h, part.seg || 8); break;
    case 'rock': g = rockGeometry(part); break;
    default: throw new Error(`不认识的零件形状：${part.s}`);
  }
  if (part.s !== 'lathe' && part.s !== 'tube') {
    const m = new THREE.Matrix4();
    const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(...(part.rot || [0, 0, 0]), 'YXZ'));
    m.compose(new THREE.Vector3(...(part.at || [0, 0, 0])), q, new THREE.Vector3(...(part.sc || [1, 1, 1])));
    g.applyMatrix4(m);
  } else if (part.at && part.s === 'lathe' && (part.at[0] || part.at[1] || part.at[2])) {
    g.translate(...part.at);
  }
  paint(g, part.c);
  for (const k of Object.keys(g.attributes)) if (k !== 'position' && k !== 'normal' && k !== 'color') g.deleteAttribute(k);
  return g;
}

/** 涂顶点颜色：单色，或按 y 从 top 渐变到 bot。 */
export function paint(g, c) {
  const pos = g.attributes.position;
  const col = new Float32Array(pos.count * 3);
  if (c && typeof c === 'object') {
    topColor.set(c.top); botColor.set(c.bot);
    const span = (c.y0 - c.y1) || 1;
    for (let i = 0; i < pos.count; i++) {
      const t = Math.min(1, Math.max(0, (c.y0 - pos.getY(i)) / span));
      tmpColor.copy(topColor).lerp(botColor, t);
      col.set([tmpColor.r, tmpColor.g, tmpColor.b], i * 3);
    }
  } else {
    tmpColor.set(c || '#ff00ff');
    for (let i = 0; i < pos.count; i++) col.set([tmpColor.r, tmpColor.g, tmpColor.b], i * 3);
  }
  g.setAttribute('color', new THREE.BufferAttribute(col, 3));
}

/** 一串零件合成一块：{ lit, flat }（两块几何，可能为空）。 */
export function mergeParts(parts) {
  const lit = [], flat = [];
  for (const p of parts) (p.flat ? flat : lit).push(partGeometry(p));
  const merge = (arr) => {
    if (!arr.length) return null;
    const same = arr.some((g) => !g.index) ? arr.map((g) => (g.index ? g.toNonIndexed() : g)) : arr; // 二十面体没有索引：那就全拆成不带索引的再合
    return mergeGeometries(same, false);
  };
  return { lit: merge(lit), flat: merge(flat) };
}

let toonRamp = null;
/** 三阶的卡通光照（Q 版用）。 */
export function toonGradient() {
  if (toonRamp) return toonRamp;
  const data = new Uint8Array([165, 165, 165, 255, 222, 222, 222, 255, 255, 255, 255, 255]);
  toonRamp = new THREE.DataTexture(data, 3, 1, THREE.RGBAFormat);
  toonRamp.minFilter = THREE.NearestFilter; toonRamp.magFilter = THREE.NearestFilter; toonRamp.needsUpdate = true;
  return toonRamp;
}

/** 描边材质：背面朝外，顶点沿法线推出去一点（倒壳法）。 */
export function outlineMaterial(width = 0.006, color = '#2a1d2a') {
  const m = new THREE.MeshBasicMaterial({ color, side: THREE.BackSide });
  m.onBeforeCompile = (sh) => {
    sh.uniforms.outlineW = { value: width };
    sh.vertexShader = sh.vertexShader.replace('#include <common>', '#include <common>\nuniform float outlineW;')
      .replace('#include <begin_vertex>', '#include <begin_vertex>\ntransformed += normalize(normal) * outlineW;');
  };
  return m;
}

/** 景物（灯塔、礁石、船）：顶点颜色 + 低多边形的平面着色，一种材质一块。emissive 的零件（夜里的灯）放进不吃光那块。 */
export function buildScenery(parts, { name = '', flatShading = true, shadow = false } = {}) {
  const { lit, flat } = mergeParts(parts);
  const group = new THREE.Group();
  group.name = name;
  if (lit) {
    const m = new THREE.Mesh(lit, new THREE.MeshLambertMaterial({ vertexColors: true, flatShading }));
    m.name = `${name}:lit`; m.castShadow = shadow; m.receiveShadow = shadow;
    group.add(m);
  }
  if (flat) { const m = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ vertexColors: true })); m.name = `${name}:glow`; group.add(m); }
  return group;
}

/** 零件 → 一个可以放进场景的 Group（吃光的一块 + 不吃光的一块 + 描边）。 */
export function buildFigure(parts, { outline = 0.0055, name = '' } = {}) {
  const { lit, flat } = mergeParts(parts);
  const group = new THREE.Group();
  group.name = name;
  if (lit) {
    const body = new THREE.Mesh(lit, new THREE.MeshToonMaterial({ vertexColors: true, gradientMap: toonGradient() }));
    body.name = `${name}:body`; body.castShadow = true;
    group.add(body);
    if (outline > 0) { const ol = new THREE.Mesh(lit, outlineMaterial(outline)); ol.name = `${name}:outline`; group.add(ol); }
  }
  if (flat) {
    const face = new THREE.Mesh(flat, new THREE.MeshBasicMaterial({ vertexColors: true, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 }));
    face.name = `${name}:face`;
    group.add(face);
  }
  return group;
}
