// 3D 家：看鱼间全景窗外面。2026-11-10 老大：鱼不要贴图、不要简单模型，建模真实存在的海洋生物；水体大一些；别穿模。
// 模型在 marine.js。每一种占自己的一条「游动层」（离窗多远 + 多高），同一层的鱼速度一样、前后拉开，所以谁也穿不过谁；高的海带和大礁石都在最后面，近处海底只放矮的。
// 水：越远、越靠海底越暗越蓝（红光先被吸收），上面有立体的丁达尔光柱，沙底有晃动的光斑，水里飘着微粒。
// 平时就有这些；海上的事里「看鱼间窗外游过……」那阵子，再多游过那样东西，跟她们被告知的是同一件事。剖开看鱼间、或者人走进了塔底才画。
import * as THREE from 'three';
import { fishKindOf, LAYOUT } from './logic.js';
import { PANORAMA } from './plan.js';
import { SPECIES, seabedGeometry } from './marine.js';

const { az0, az1, r: R } = PANORAMA;
const DEEP = 16; // 水体一直到窗外 16 米，大家伙游在后面
const FISH_SCALE = 1.4;
const BACK = R + DEEP;
const A0 = az0 - 20, SPAN = az1 - az0 + 40; // 从窗这头外面游进来，游到那头外面去
const rad = (d) => (d * Math.PI) / 180;

// 这几个颜色直接写进最终画面（sRGB），远处的水幕和近处物体的水色用同一组，接得上
const WATER_GLSL = 'const vec3 DEEP = vec3(0.012, 0.115, 0.29); const vec3 SHALLOW = vec3(0.05, 0.37, 0.58);';
const hash = (i, k) => { const x = Math.sin(i * 127.1 + k * 311.7) * 43_758.5453;

 return x - Math.floor(x); };

/** 一条游动层上排 n 条：lane 离窗多远，y 多高，sp 每秒走多少度，dir 方向，rows 上下几排（排间距 dy）。 */
const layer = (kind, n, lane, y, sp, dir, { rows = 1, dy = 0, gap, ph = 0 } = {}) => Array.from({ length: n }, (_, i) => ({ kind, lane: lane + (i % rows) * 0.001, y: y + (i % rows) * dy, sp, dir, ph: ph + i * (gap ?? SPAN / n) }));

const AMBIENT = [ // 层与层之间的距离都大于身子的宽和高
  // 贴着窗：小型珊瑚鱼
  ...layer('clown', 6, 1, 0.62, 5, 1, { gap: 13 }),
  ...layer('butterfly', 5, 1.1, 1.4, 4.2, -1, { gap: 24 }),
  ...layer('angel', 4, 1.25, 2.3, 3.4, 1, { gap: 33, ph: 12 }),
  ...layer('surgeon', 6, 1.2, 3.2, 5.2, -1, { gap: 21 }),
  ...layer('parrot', 3, 1.3, 4.1, 3, 1, { gap: 46, ph: 20 }),
  // 中间：东海的鱼
  ...layer('puffer', 3, 2.7, 0.95, 2.4, 1, { gap: 60, ph: 15 }),
  ...layer('lion', 3, 2.7, 1.85, 1.6, -1, { gap: 55 }),
  ...layer('yellow', 7, 2.75, 2.7, 4.6, -1, { rows: 2, dy: 0.5, gap: 17, ph: 30 }),
  ...layer('pomfret', 8, 2.7, 3.85, 5.4, 1, { rows: 2, dy: 0.56, gap: 15 }),
  ...layer('seabass', 3, 4.3, 0.85, 4, 1, { gap: 70, ph: 20 }),
  ...layer('squid', 2, 4.2, 2.15, 2.8, 1, { gap: 80, ph: 40 }),
  ...layer('seabream', 4, 4.4, 3.1, 3.4, -1, { gap: 42 }),
  ...layer('sardine', 32, 5.4, 3.95, 6.4, 1, { rows: 4, dy: 0.2, gap: 3.6 }),
  // 再远：大一些的
  ...layer('tuna', 4, 5.7, 3.05, 7, -1, { gap: 44 }),
  ...layer('turtle', 1, 6.2, 2.05, 2, 1, { ph: 50 }),
  ...layer('grouper', 2, 6.2, 0.78, 1.6, -1, { gap: 85 }),
  ...layer('moray', 2, 7.3, 0.62, 2.2, 1, { gap: 95 }),
  ...layer('ray', 1, 7.9, 1.36, 2.6, -1, { ph: 20 }),
  ...layer('hammer', 2, 8.2, 2.75, 3.4, 1, { gap: 80 }),
  ...layer('ribbon', 3, 9.2, 3.75, 1.8, 1, { gap: 50 }),
  ...layer('shark', 1, 9.4, 1.9, 3, -1, { ph: 90 }),
  ...layer('jelly', 3, 8.4, 3.85, 1.2, -1, { gap: 40 }),
  // 大家伙在最后面
  ...layer('sunfish', 1, 10.6, 3, 1.4, -1, { ph: 30 }),
  ...layer('whaleshark', 1, 13, 1.95, 1.7, 1, { ph: 40 }),
  ...layer('manta', 1, 13.4, 3.85, 2.2, -1, { ph: 100 }),
];
const EVENT = { // 只在那阵子多出来的，走自己的空层
  shoal: () => layer('yellow', 12, 3.5, 0.7, 7.5, 1, { rows: 4, dy: 0.46, gap: 12 }),
  pomfret: () => layer('pomfret', 3, 3.5, 3.05, 6, 1, { gap: 40 }),
  ribbon: () => layer('ribbon', 2, 9.2, 3.75, 1.8, 1, { gap: 50, ph: 25 }),
  jelly: () => layer('jelly', 4, 8.4, 3.85, 1.2, -1, { gap: 40, ph: 20 }),
};
const REAL_SIZE = new Set(['whaleshark', 'manta', 'sunfish', 'hammer', 'shark', 'tuna', 'turtle', 'ray']); // 大家伙按真实大小，小鱼放大一点好看

export function createFishWindow(scene) {
  const group = new THREE.Group();
  group.name = 'fishwindow';
  group.visible = false;
  scene.add(group);
  const floorY = LAYOUT.floors[0];

  // 大家共用的水：uRay 是这会儿日光有多强，uLight 是天色
  const shared = { uT: { value: 0 }, uR: { value: R }, uFloorY: { value: floorY }, uRay: { value: 0.7 }, uLight: { value: 1 }, uSunH: { value: new THREE.Vector2(-0.7, 0.7) } };

  // 远处的水幕：底下深蓝，往上渐亮，朝太阳那边更亮一点
  // 圆柱的 theta：x = sin θ，z = cos θ；方位角 az：x = sin az，z = -cos az，所以 θ = 180° - az
  const back = new THREE.Mesh(new THREE.CylinderGeometry(BACK, BACK, 40, 64, 1, true, rad(180 - (az1 + 34)), rad(az1 - az0 + 68)), new THREE.ShaderMaterial({
    side: THREE.BackSide, uniforms: shared,
    vertexShader: 'varying vec3 vW; void main(){ vec4 w = modelMatrix * vec4(position, 1.0); vW = w.xyz; gl_Position = projectionMatrix * viewMatrix * w; }',
    fragmentShader: `${WATER_GLSL} uniform float uFloorY, uRay, uLight; uniform vec2 uSunH; varying vec3 vW;
      void main(){ float h = vW.y - uFloorY; vec3 c = mix(DEEP, SHALLOW, smoothstep(0.0, 9.0, h)); c = mix(c, vec3(0.2, 0.68, 0.82), smoothstep(9.0, 26.0, h));
        float g = pow(max(dot(normalize(vW.xz), uSunH), 0.0), 5.0) * smoothstep(1.0, 14.0, h) * uRay; c += vec3(0.1, 0.3, 0.34) * g;
        gl_FragColor = vec4(c * uLight, 1.0); }`
  }));
  back.position.y = floorY + 19;
  back.name = 'fishwindow:water';
  group.add(back);

  /**
   * 给 Lambert 材质加上水：按离窗多远算光走了多少水，红光先没（吸收），再融进水色；靠海底更暗。
   * moving：尾巴翅膀会动；caustic：沙底和礁石上有晃动的光斑；glow：鱼身上的散射光，侧面不发黑。
   */
  const inWater = (mat, { moving = false, caustic = false, glow = 0 } = {}) => {
    mat.onBeforeCompile = (sh) => {
      Object.assign(sh.uniforms, shared);
      sh.vertexShader = `${moving ? 'attribute vec3 aWag;' : ''} uniform float uT, uR; varying float vLane; varying vec3 vW;\n${sh.vertexShader}`
        .replace('#include <begin_vertex>', `#include <begin_vertex>\n${moving ? 'float iid = float(gl_InstanceID) * 1.7; transformed.z += sin(uT * 6.5 + aWag.y + iid) * aWag.x; transformed.y += sin(uT * 2.1 + position.x * 1.4 + iid) * aWag.z;' : ''}`)
        .replace('#include <project_vertex>', '#include <project_vertex>\n vec4 wp4 = vec4(transformed, 1.0);\n #ifdef USE_INSTANCING\n wp4 = instanceMatrix * wp4;\n #endif\n wp4 = modelMatrix * wp4; vW = wp4.xyz; vLane = length(wp4.xz) - uR;');
      sh.fragmentShader = `${WATER_GLSL} uniform float uT, uFloorY, uRay, uLight; varying float vLane; varying vec3 vW;\n${sh.fragmentShader}`
        .replace('#include <emissivemap_fragment>', `#include <emissivemap_fragment>\n totalEmissiveRadiance += diffuseColor.rgb * ${glow.toFixed(2)};`)
        .replace('#include <dithering_fragment>', `#include <dithering_fragment>
          float path = max(vLane, 0.0) + 1.2, hgt = clamp((vW.y - uFloorY) / 9.0, 0.0, 1.0);
          ${caustic ? 'vec2 cp = vW.xz * 1.35; float ca = sin(cp.x + sin(cp.y * 0.8 + uT * 0.7)) + sin(cp.y * 1.2 + sin(cp.x * 0.7 - uT * 0.55)) + sin((cp.x + cp.y) * 0.6 + uT * 0.4); gl_FragColor.rgb += vec3(0.55, 0.85, 0.95) * pow(max(0.0, 1.0 - abs(ca) * 0.62), 5.0) * uRay * 0.9 * exp(-max(vLane, 0.0) * 0.12);' : ''}
          gl_FragColor.rgb *= exp(-vec3(0.11, 0.035, 0.016) * path) * mix(0.86, 1.0, hgt) * uLight;
          gl_FragColor.rgb = mix(gl_FragColor.rgb, mix(DEEP, SHALLOW, hgt) * uLight, clamp(1.0 - exp(-path * 0.1), 0.0, 0.93));`);
    };

    return mat;
  };

  const {uT} = shared;
  const bodyMat = inWater(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide }), { moving: true, glow: 0.6 });
  const jellyMat = inWater(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, transparent: true, opacity: 0.72, depthWrite: false }), { moving: true, glow: 0.6 });
  const staticMat = inWater(new THREE.MeshLambertMaterial({ vertexColors: true, side: THREE.DoubleSide, emissive: '#2a4048' }), { caustic: true });

  // 海底：沙、礁石、海带、海星海葵海胆梭子蟹珊瑚牙鲆
  const bedGeo = new THREE.RingGeometry(R - 0.1, BACK + 0.2, 64, 1).rotateX(-Math.PI / 2);
  const bed = new THREE.Mesh(bedGeo, inWater(new THREE.MeshLambertMaterial({ color: '#b6ac88', emissive: '#4a5650' }), { caustic: true }));
  bed.position.y = floorY - 0.2;
  group.add(bed);
  const spot = (az, lane) => [Math.sin(rad(az)) * (R + lane), -Math.cos(rad(az)) * (R + lane)];
  const bedGeos = seabedGeometry(spot, floorY - 0.2, [az0 - 22, az1 + 22], DEEP), seabed = new THREE.Mesh(bedGeos.low, staticMat), tall = new THREE.Mesh(bedGeos.tall, staticMat);
  seabed.name = 'fishwindow:seabed'; tall.name = 'fishwindow:kelp';
  group.add(seabed, tall);

  // 丁达尔光柱：一片片朝着塔的立面，软边、竖条纹、顶上亮往下淡，跟太阳方向斜着，慢慢晃
  const rayMat = new THREE.ShaderMaterial({
    uniforms: shared, transparent: true, depthWrite: false, side: THREE.DoubleSide, blending: THREE.AdditiveBlending,
    vertexShader: 'attribute vec3 aRay; uniform vec2 uSunH; uniform float uR; varying vec2 vP; varying float vSeed, vLane; void main(){ vP = uv; vSeed = aRay.x; vec3 p = position; p.xz -= uSunH * (1.0 - uv.y) * aRay.y * 0.3; vLane = length(position.xz) - uR; gl_Position = projectionMatrix * viewMatrix * vec4(p, 1.0); }',
    fragmentShader: `uniform float uT, uRay, uLight; varying vec2 vP; varying float vSeed, vLane;
      void main(){ float e = smoothstep(0.0, 0.34, vP.x) * smoothstep(1.0, 0.66, vP.x);
        float streak = 0.55 + 0.45 * sin(vP.x * 9.0 + vSeed * 7.0 + uT * 0.25) * sin(vP.x * 23.0 + vSeed * 3.0 - uT * 0.17);
        float fall = pow(vP.y, 1.5) * smoothstep(0.0, 0.12, vP.y), flick = 0.65 + 0.35 * sin(uT * 0.6 + vSeed * 11.0);
        float a = e * streak * fall * flick * uRay * uLight * exp(-max(vLane, 0.0) * 0.05);
        gl_FragColor = vec4(vec3(0.62, 0.9, 1.0) * a * 0.85, 1.0); }`
  });
  /** far：远处的光柱顶高过海面，只有人在塔底时才画。 */
  const rayMesh = (n, laneOf, far) => {
    const pos = [], uv = [], ray = [], idx = [];

    for (let i = 0; i < n; i++) {
      const az = rad(az0 - 20 + hash(i, far ? 3 : 1) * (az1 - az0 + 40)), lane = laneOf(i), r = R + lane, cx = Math.sin(az) * r, cz = -Math.cos(az) * r, tx = Math.cos(az), tz = Math.sin(az), w = 0.45 + hash(i, 2) * (far ? 2.6 : 1.3), top = floorY + (far ? 1.9 + r * 0.56 : 4.4), bot = floorY - 0.2, h = top - bot, seed = hash(i, 5) * 10, b = pos.length / 3;

      for (const [u, y] of [[0, bot], [1, bot], [1, top], [0, top]]) { const off = (u - 0.5) * w * (y === top ? 0.72 : 1.25); pos.push(cx + tx * off, y, cz + tz * off); uv.push(u, (y - bot) / h); ray.push(seed, h, 0); }

      idx.push(b, b + 1, b + 2, b, b + 2, b + 3);
    }

    const g = new THREE.BufferGeometry();

    g.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('aRay', new THREE.Float32BufferAttribute(ray, 3));
    g.setIndex(idx);
    const mesh = new THREE.Mesh(g, rayMat);

    mesh.frustumCulled = false; mesh.renderOrder = 5;
    group.add(mesh);

    return mesh;
  };

  rayMesh(26, (i) => 0.7 + hash(i, 4) * 4, false).name = 'fishwindow:raysNear';
  const raysFar = rayMesh(46, (i) => 4.6 + hash(i, 6) * 10.5, true);
  raysFar.name = 'fishwindow:raysFar';

  // 水里飘的微粒：光柱里才看得出空间感
  const snowN = 900, snowPos = new Float32Array(snowN * 3), snowSeed = new Float32Array(snowN);

  for (let i = 0; i < snowN; i++) { const az = rad(az0 - 20 + hash(i, 7) * (az1 - az0 + 40)), r = R + 0.3 + hash(i, 8) ** 1.4 * 13; snowPos.set([Math.sin(az) * r, hash(i, 9) * 9, -Math.cos(az) * r], i * 3); snowSeed[i] = hash(i, 10) * 6.28; }

  const snowGeo = new THREE.BufferGeometry();
  snowGeo.setAttribute('position', new THREE.BufferAttribute(snowPos, 3));
  snowGeo.setAttribute('aSeed', new THREE.BufferAttribute(snowSeed, 1));
  const snow = new THREE.Points(snowGeo, new THREE.ShaderMaterial({
    uniforms: shared, transparent: true, depthWrite: false, blending: THREE.AdditiveBlending,
    vertexShader: 'attribute float aSeed; uniform float uT, uFloorY, uR; varying float vA; void main(){ vec3 p = position; p.y = uFloorY + mod(p.y - uT * 0.05 + sin(uT * 0.2 + aSeed) * 0.2, 9.0); p.x += sin(uT * 0.17 + aSeed * 2.0) * 0.25; p.z += cos(uT * 0.13 + aSeed) * 0.25; vec4 mv = viewMatrix * vec4(p, 1.0); vA = exp(-max(length(position.xz) - uR, 0.0) * 0.12); gl_Position = projectionMatrix * mv; gl_PointSize = clamp(30.0 / -mv.z, 1.0, 3.6); }',
    fragmentShader: 'uniform float uLight; varying float vA; void main(){ float d = length(gl_PointCoord - 0.5); gl_FragColor = vec4(vec3(0.75, 0.92, 0.98) * smoothstep(0.5, 0.05, d) * vA * 0.5 * uLight, 1.0); }'
  }));
  snow.name = 'fishwindow:snow'; snow.frustumCulled = false; snow.renderOrder = 6;
  group.add(snow);

  const meshes = {};

  for (const [kind, make] of Object.entries(SPECIES)) {
    const m = new THREE.InstancedMesh(make(), kind === 'jelly' ? jellyMat : bodyMat, 40);
    m.name = `fishwindow:${kind}`; m.frustumCulled = false; m.count = 0;
    group.add(m);
    meshes[kind] = m;
  }

  const state = { kind: '', light: 1, open: false, roster: [] };
  const dummy = new THREE.Object3D();
  function setRoster() {
    state.roster = [...AMBIENT, ...(EVENT[state.kind]?.() || [])];

    for (const m of Object.values(meshes)) m.count = 0;
    for (const f of state.roster) { f.slot = meshes[f.kind].count; meshes[f.kind].count += 1; }
  }

  setRoster();

  /** 新数据：active（activeEvents）、open（剖开的那层）、light（环境亮度）。 */
  function update(active, open, light = 1, { sunDir = null, cloud = 0, blocked = false } = {}) {
    const ev = (active || []).find((e) => e.model === 'fishWindow'), kind = ev ? fishKindOf(ev.text) : '';

    if (kind !== state.kind) { state.kind = kind; setRoster(); }

    state.light = Math.max(0.15, light);
    shared.uLight.value = 0.3 + 0.7 * light;
    shared.uRay.value = (sunDir ? Math.max(0, Math.min(1, sunDir.y / 0.35)) : 0.7) * (1 - (cloud / 100) * 0.55) * (blocked ? 0.4 : 1) + 0.04;

    if (sunDir && Math.hypot(sunDir.x, sunDir.z) > 0.01) shared.uSunH.value.set(sunDir.x, sunDir.z).normalize();

    state.open = open === 0;
    group.visible = state.open;
  }

  /** 这一条此刻在哪：沿着自己那一层的弧走。 */
  function pose(f, i, t) {
    const u = (t * f.sp + f.ph) % SPAN, az = rad(A0 + (f.dir > 0 ? u : SPAN - u)), r = R + f.lane, tx = Math.cos(az) * f.dir, tz = Math.sin(az) * f.dir;

    dummy.position.set(Math.sin(az) * r, floorY + f.y + Math.sin(t * 0.8 + i) * 0.05, -Math.cos(az) * r);
    dummy.rotation.set(0, Math.atan2(-tz, tx), 0);

    if (f.kind === 'jelly') { const w = 0.5 + Math.sin(t * 1.8 + i) * 0.06; dummy.rotation.set(0, 0, 0); dummy.scale.set(w, 0.55 + Math.cos(t * 1.8 + i) * 0.05, w); } else dummy.scale.setScalar(REAL_SIZE.has(f.kind) ? 1 : FISH_SCALE);

    dummy.updateMatrix();
    meshes[f.kind].setMatrixAt(f.slot, dummy.matrix);
  }

  /** near：人走进了塔底（没剖开也要看得见窗外）。 */
  function tick(t, near = false, camY = floorY) {
    group.visible = state.open || near;

    if (!group.visible) return;

    back.visible = tall.visible = raysFar.visible = snow.visible = camY < floorY + 4.6; // 从上面往下看时，这几样会从海面冒出来

    uT.value = t;

    for (const [i, f] of state.roster.entries()) pose(f, i, t);

    for (const m of Object.values(meshes)) if (m.count > 0) m.instanceMatrix.needsUpdate = true;
  }

  return { group, update, tick, state };
}
