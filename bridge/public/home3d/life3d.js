// 3D 家：生活的动静画出来（2026-11-28 老大：「生活反应必须在 3D 家里体现」）。算的部分在 life-data.js（纯计算），这里只管网格和每帧怎么动。
// 状态驱动的：洗衣机（滚筒转、机身抖，最后几分钟甩干抖得最厉害）、烘干机（滚筒翻、轻轻嗡嗡震）、好了没拿亮琥珀灯；
//   衣服照数据挂在她们挑的那处（九处，外头的随风晃）；长桌上做了几道菜就几盘（放坏了发灰发绿）；灶上在做菜时开火冒热气；
//   刚泡过茶烧水壶冒汽；浴室有人泡澡、冲澡时冒热气、淋浴喷头出水；屋里晾着衣服时除湿机开着；垃圾桶满没满、桶边几袋；院子里的垃圾粉碎机（机身是 park.js 的真家具）在转时盖子掀缝、刀辊转、碎屑往外蹦；
//   晃晃椅有人坐就摇；跑步机有人跑皮带就走。
//   智能厨房（2026-11-30）：灶上开火时灶台后沿的升降油烟机升起来、吸风口里风机转、灯带照着灶面，关了慢慢落回；
//   洗碗机在洗时地上投蓝光点、机身轻轻震、小屏倒计时那条一点点变短，洗好了光点变绿、刚好那几分钟门缝冒水汽；冰箱屏上快坏、放坏的提醒照厨房数据亮。
// 一直有的小动静（便宜）：挂钟三根针按北京时间走、壁炉火苗跳、冰箱指示灯慢慢呼吸。
// 做法跟别的会动的东西一样：家具是合成一块的静态网格，会动的那几样（滚筒、机身、火苗、盖子……）单独做小网格，静态那块里跳过它们（rooms3d.js 问 skipPart）。
// 不逐帧重建几何：每帧只改位置、角度、材质颜色和透明度；数据变了才重摆衣服、菜、垃圾袋。最低画质档不放热气和碎屑。
import * as THREE from 'three';
import { buildScenery } from './build.js';
import { FIXTURES, ROOMS, ROBOT_DOCKS, robotHome, DRY_RACKS, WET_ZONE, HOOD_RISE } from './interior.js';
import { LAMP_DOCK } from './scene-parts.js';
import { walkRoute } from './walk.js';
import { LAYOUT } from './logic.js';
import * as L from './life-data.js';

const TAU = Math.PI * 2;
const v3 = (a) => new THREE.Vector3(a[0], a[1], a[2]);
const rel = (p, c) => (p.s === 'tube' ? { ...p, pts: p.pts.map((q) => [q[0] - c[0], q[1] - c[1], q[2] - c[2]]) } : { ...p, at: [p.at[0] - c[0], p.at[1] - c[1], p.at[2] - c[2]] });
const dispose = (o) => o?.traverse?.((x) => { if (!x.geometry?.userData?.shared) x.geometry?.dispose(); if (x.material && !x.material.userData?.shared) x.material.dispose?.(); });
const shared = (o) => { o.userData.shared = true;

  return o; };
const basic = (color, extra = {}) => new THREE.MeshBasicMaterial({ color, ...extra });
const lambert = (color, extra = {}) => new THREE.MeshLambertMaterial({ color, ...extra });

// ── 衣服的形状（单位米，上沿 y=0 挂在杆上往下垂；原来在 people.js 只画天台，现在九处都用这一套）──
const outline = (pts) => { const s = new THREE.Shape(); pts.forEach(([x, y], i) => (i ? s.lineTo(x, y) : s.moveTo(x, y))); s.closePath();

 return s; };

const mirrored = (half) => [...half, ...[...half].reverse().map(([x, y]) => [-x, y])];
const CLOTH = {
  big: () => [outline([[-0.52, 0], [0.52, 0], [0.52, -1.45], [-0.52, -1.45]])],
  towel: () => [outline([[-0.26, 0], [0.26, 0], [0.26, -0.82], [-0.26, -0.82]])],
  small: () => [outline([[-0.15, 0], [0.15, 0], [0.15, -0.26], [-0.15, -0.26]])],
  socks: () => [-0.1, 0.1].map((dx) => outline([[-0.05, 0], [0.05, 0], [0.05, -0.24], [0.16, -0.3], [0.16, -0.37], [-0.05, -0.37]].map(([x, y]) => [x + dx - 0.05, y]))),
  top: () => [outline(mirrored([[0, -0.07], [0.11, 0], [0.27, -0.03], [0.46, -0.2], [0.36, -0.32], [0.27, -0.22], [0.27, -0.72]]))],
  longTop: () => [outline(mirrored([[0, -0.07], [0.12, 0], [0.29, -0.03], [0.58, -0.66], [0.47, -0.72], [0.29, -0.28], [0.29, -0.76]]))],
  pants: () => [outline(mirrored([[0, -0.3], [0.07, -1], [0.25, -1], [0.2, 0]]).reverse())],
  shorts: () => [outline(mirrored([[0, -0.22], [0.06, -0.44], [0.26, -0.44], [0.2, 0]]).reverse())],
  skirt: () => [outline(mirrored([[0.19, 0], [0.37, -0.62]]))],
  dress: () => [outline(mirrored([[0.14, 0], [0.19, -0.32], [0.4, -1.05]]))],
};
const clothGeo = new Map();
const clothOf = (kind) => { const k = CLOTH[kind] ? kind : 'top';

  if (!clothGeo.has(k)) clothGeo.set(k, new THREE.ShapeGeometry(CLOTH[k]()));

  return clothGeo.get(k); };

// ── 热气：几张软圆点的小精灵，一直往上飘、变大、变淡，循环 ───────────────────
let puffTex = null;
function puffTexture() {
  if (puffTex) return puffTex;

  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d'), grad = g.createRadialGradient(32, 32, 2, 32, 32, 30);
  grad.addColorStop(0, 'rgba(255,255,255,0.9)'); grad.addColorStop(0.5, 'rgba(255,255,255,0.35)'); grad.addColorStop(1, 'rgba(255,255,255,0)');
  g.fillStyle = grad; g.fillRect(0, 0, 64, 64);
  puffTex = new THREE.CanvasTexture(c);

  return puffTex;
}

/** 一处冒热气：at 起点，spread 起点散开多大，rise 飘多高，size 最后多大，n 几团。 */
function steam(parent, at, { spread = [0.06, 0.06], rise = 0.45, size = 0.2, n = 6, color = '#ffffff', alpha = 0.5, period = 2.6 } = {}) {
  const g = new THREE.Group();
  g.position.copy(v3(at));
  g.visible = false;
  const puffs = [];

  for (let i = 0; i < n; i++) {
    const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTexture(), color, transparent: true, depthWrite: false, opacity: 0 }));
    s.userData = { ph: i / n, ox: (((i * 37) % 11) / 11 - 0.5) * 2 * spread[0], oz: (((i * 53) % 13) / 13 - 0.5) * 2 * spread[1] };
    g.add(s); puffs.push(s);
  }

  parent.add(g);
  let on = 0; // 慢慢起、慢慢收

  return {
    group: g,
    set(v) { g.userData.want = v ? 1 : 0; },
    tick(dt, t, lite) {
      on += ((g.userData.want || 0) - on) * Math.min(1, dt * 1.5);
      g.visible = on > 0.02 && !lite;

      if (!g.visible) return;

      for (const s of puffs) {
        const p = (t / period + s.userData.ph) % 1;
        s.position.set(s.userData.ox * (1 + p) + Math.sin(t * 0.7 + s.userData.ph * 9) * 0.03, p * rise, s.userData.oz * (1 + p));
        const k = size * (0.35 + p);
        s.scale.set(k, k, k);
        s.material.opacity = alpha * on * Math.sin(Math.PI * p);
      }
    }
  };
}

/** 淋浴喷头出水：几道往下落的细线。head 喷头中心，floorY 地面。 */
function showerWater(parent, head, floorY) {
  const n = 14, pos = new Float32Array(n * 6), geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  const lines = new THREE.LineSegments(geo, new THREE.LineBasicMaterial({ color: '#cfeefc', transparent: true, opacity: 0.7, depthWrite: false }));
  lines.visible = false;
  parent.add(lines);
  const drops = Array.from({ length: n }, (_, i) => ({ ph: (i * 0.37) % 1, a: (i / n) * TAU, r: 0.02 + ((i * 7) % 5) * 0.016 }));
  const H = head[1] - floorY;

  return {
    set(v) { lines.visible = v; },
    tick(dt, t) {
      if (!lines.visible) return;

      drops.forEach((d, i) => {
        const p = (t * 1.6 + d.ph) % 1, y0 = head[1] - 0.03 - p * H, y1 = Math.max(floorY + 0.02, y0 - 0.22), spreadK = 1 + p * 1.6;
        const x = head[0] + Math.cos(d.a) * d.r * spreadK, z = head[2] + Math.sin(d.a) * d.r * spreadK;
        pos.set([x, y0, z, x, y1, z], i * 6);
      });
      geo.attributes.position.needsUpdate = true;
    }
  };
}

// ── 手上拿着的（people.js 挂在她手边）：一样东西一个小模型，单位米，原点在握着的那只手（立牌 1.5 米高时手在 0.64 米）──────────
// +z 朝前（朝看的人 / 她脸朝的方向），+x 是她的右手边。每样东西带一个循环的小动作（animateHeld）：切菜上下剁、锅铲画圈翻炒、炒锅颠一下、
// 打蛋器转圈、扫帚拖把左右扫、海绵来回擦、牙刷在嘴边刷、浇水壶一歪一歪、鱼竿轻轻点。
const HAND_Y = 0.64;
const heldCache = new Map();
const C = { steel: '#c7ccd1', dark: '#3a3836', wood: '#9b6b43', china: '#f6f3ec', bag: '#25272b' };
const g3 = {
  cyl: (rt, rb, h, seg = 8) => new THREE.CylinderGeometry(rt, rb, h, seg),
  box: (w, h, d) => new THREE.BoxGeometry(w, h, d),
  ball: (r, sx = 1, sy = 1, sz = 1) => new THREE.SphereGeometry(r, 10, 7).scale(sx, sy, sz),
  half: (r, sy = 1) => new THREE.SphereGeometry(r, 12, 6, 0, TAU, Math.PI / 2, Math.PI / 2).scale(1, sy, 1) // 下半个球：碗、锅
};
const LAY = Math.PI / 2; // 横过来（绕 x 转 90°：圆柱顺着 z 朝前）

/** 每样东西的零件：[几何, 颜色, [x, y, z], [转角]?]，原点是手。 */
const HELD_PARTS = {
  knife: () => [[g3.cyl(0.012, 0.012, 0.1), C.dark, [0, 0, 0.03], [LAY, 0, 0]], [g3.box(0.004, 0.035, 0.16), C.steel, [0, -0.008, 0.16]]],
  spatula: () => [[g3.cyl(0.008, 0.008, 0.28), C.wood, [0, -0.06, 0.12], [LAY + 0.45, 0, 0]], [g3.box(0.07, 0.004, 0.08), C.steel, [0, -0.14, 0.25], [0.45, 0, 0]]],
  wok: () => [[g3.half(0.16, 0.42), '#2f2f30', [0, -0.02, 0.26]], [g3.cyl(0.014, 0.014, 0.18), C.wood, [0, 0, 0.06], [LAY, 0, 0]]],
  pot: () => [[g3.cyl(0.12, 0.11, 0.12, 14), '#b23a2c', [0, -0.03, 0.2]], [g3.cyl(0.012, 0.012, 0.1), C.dark, [0, 0, 0.04], [LAY, 0, 0]]],
  bowl: () => [[g3.half(0.065, 0.7), C.china, [0, 0.05, 0.08]], [g3.cyl(0.058, 0.058, 0.004, 12), '#e0b46a', [0, 0.05, 0.08]]],
  whisk: () => [[g3.cyl(0.009, 0.009, 0.12), C.dark, [0, 0.02, 0.05], [LAY - 0.5, 0, 0]], [g3.ball(0.035, 1, 1.6, 1), C.steel, [0, -0.04, 0.14]]],
  chopsticks: () => [[g3.cyl(0.004, 0.003, 0.24), C.wood, [-0.008, 0.02, 0.1], [LAY - 0.2, 0, 0]], [g3.cyl(0.004, 0.003, 0.24), C.wood, [0.008, 0.02, 0.1], [LAY - 0.25, 0, 0]]],
  plate: () => [[g3.cyl(0.11, 0.085, 0.018, 16), C.china, [0, 0.06, 0.08]]],
  dish: () => [[g3.cyl(0.11, 0.085, 0.02, 14), C.china, [0, 0.06, 0.08]], [g3.half(0.075, -0.4), '#c9783a', [0, 0.07, 0.08]]],
  sponge: () => [[g3.box(0.1, 0.04, 0.07), '#e8c94f', [0, 0, 0.06]], [g3.box(0.1, 0.012, 0.07), '#4f9d6a', [0, -0.026, 0.06]]],
  toothbrush: () => [[g3.cyl(0.006, 0.006, 0.17), '#7fb5d6', [0, 0.56, 0.12], [LAY, 0, 0]], [g3.box(0.012, 0.02, 0.03), '#ffffff', [0, 0.57, 0.2]]], // 举到嘴边
  towel: () => [[g3.box(0.26, 0.42, 0.02), '#f4efe4', [0, -0.16, 0.04]]],
  hairdryer: () => [[g3.cyl(0.04, 0.045, 0.18, 10), '#e8833a', [0, 0.72, 0.14], [LAY, 0, 0]], [g3.cyl(0.02, 0.02, 0.12), '#e8833a', [0, 0.64, 0.08]], [g3.cyl(0.03, 0.03, 0.02, 10), C.dark, [0, 0.72, 0.24], [LAY, 0, 0]]], // 举到头边
  broom: () => [[g3.cyl(0.012, 0.012, 1.05), C.wood, [0, -0.3, 0.2], [0.42, 0, 0]], [g3.box(0.3, 0.12, 0.06), '#c9b48a', [0, -0.6, 0.42], [0.42, 0, 0]]],
  mop: () => [[g3.cyl(0.012, 0.012, 1.05), '#b0b6bc', [0, -0.3, 0.2], [0.42, 0, 0]], [g3.box(0.32, 0.05, 0.12), '#e9edef', [0, -0.62, 0.43]]],
  watering: () => [[g3.cyl(0.08, 0.09, 0.16, 12), '#4f9d6a', [0, -0.08, 0.12]], [g3.cyl(0.008, 0.014, 0.22), '#4f9d6a', [0, -0.04, 0.28], [LAY - 0.6, 0, 0]], [g3.box(0.02, 0.1, 0.02), '#3f7d52', [0, 0.02, 0.08]]],
  rod: () => [[g3.cyl(0.006, 0.016, 1.6), '#7d6a4a', [0, 0.55, 0.55], [0.8, 0, 0]], [g3.cyl(0.03, 0.03, 0.04, 10), C.dark, [0, 0.02, 0.06], [LAY, 0, 0]]],
  book: () => [[g3.box(0.17, 0.012, 0.23), '#8c3b2e', [-0.085, 0.06, 0.16], [0.5, 0, 0.18]], [g3.box(0.17, 0.012, 0.23), '#8c3b2e', [0.085, 0.06, 0.16], [0.5, 0, -0.18]], [g3.box(0.16, 0.014, 0.21), '#f4efe4', [-0.082, 0.068, 0.16], [0.5, 0, 0.18]], [g3.box(0.16, 0.014, 0.21), '#f4efe4', [0.082, 0.068, 0.16], [0.5, 0, -0.18]]], // 读书：两只手捧着摊开
  sketchbook: () => [[g3.box(0.24, 0.012, 0.18), '#3f6f8f', [0, 0.04, 0.14], [0.6, 0, 0]], [g3.box(0.22, 0.004, 0.16), '#fbf8f0', [0, 0.048, 0.14], [0.6, 0, 0]], [g3.box(0.08, 0.002, 0.05), '#e8a06a', [0.03, 0.052, 0.13], [0.6, 0, 0]]],
  notebook: () => [[g3.box(0.15, 0.01, 0.2), '#d9a273', [0, 0.04, 0.12], [0.6, 0, 0]], [g3.box(0.14, 0.004, 0.19), '#fbf8f0', [0, 0.047, 0.12], [0.6, 0, 0]]],
  pencil: () => [[g3.cyl(0.004, 0.004, 0.15, 6), '#e8c94f', [0, 0.01, 0.08], [LAY + 0.5, 0, 0]], [new THREE.ConeGeometry(0.004, 0.02, 6), '#d9b38c', [0, -0.025, 0.145], [LAY + 0.5, 0, 0]]],
  cookie: () => [[g3.cyl(0.03, 0.03, 0.008, 12), '#c98a4a', [0, 0.04, 0.07]], [g3.cyl(0.024, 0.024, 0.003, 12), '#8a5a2a', [0, 0.045, 0.07]]],
  teacup: () => [[g3.cyl(0.045, 0.035, 0.07, 12), C.china, [0, 0.1, 0.07]], [g3.cyl(0.075, 0.07, 0.01, 12), C.china, [0, 0.065, 0.07]], [g3.cyl(0.04, 0.04, 0.004, 12), '#a8642a', [0, 0.132, 0.07]]],
  trash: () => [[g3.ball(0.13, 1, 1.2, 0.9), C.bag, [0, -0.22, 0]], [new THREE.ConeGeometry(0.045, 0.09, 6), C.bag, [0, -0.04, 0]], [new THREE.TorusGeometry(0.035, 0.008, 4, 8), '#3a3d42', [0, 0.03, 0]]],
  laundry: () => [[g3.box(0.46, 0.22, 0.32), '#c9a26b', [0, -0.02, 0.16]], ...[[-0.12, '#7fb5d6'], [0.02, '#f4f4f0'], [0.14, '#e8a06a']].map(([x, c]) => [g3.ball(0.09, 1, 0.55, 1), c, [x, 0.1, 0.16]])],
  'umbrella:open': () => [[new THREE.ConeGeometry(0.62, 0.26, 10, 1, true), '#3f7fb0', [0, 1.14, 0]], [g3.cyl(0.012, 0.012, 1.1, 5), C.dark, [0, 0.56, 0]]],
  umbrella: () => [[new THREE.ConeGeometry(0.04, 0.62, 8), '#3f7fb0', [0, -0.28, 0], [Math.PI, 0, 0.12]], [new THREE.TorusGeometry(0.04, 0.01, 4, 8, Math.PI), C.dark, [0, 0.06, 0]]],
  rag: () => [[g3.box(0.18, 0.012, 0.14), '#e8a06a', [0, 0.11, 0.3]]], // 抹布：按在 0.75 米高的桌面上
  vacuum: () => [[g3.cyl(0.014, 0.014, 0.95), '#b0b6bc', [0, -0.3, 0.2], [0.42, 0, 0]], [g3.cyl(0.05, 0.05, 0.22, 10), '#e8833a', [0, -0.05, 0.08], [0.42, 0, 0]], [g3.box(0.26, 0.05, 0.1), '#3a3d42', [0, -0.62, 0.42]], [g3.box(0.03, 0.012, 0.012), '#5fd0c4', [0, 0.02, 0.06]]],
  duster: () => [[g3.cyl(0.01, 0.01, 0.4), C.wood, [0, 0.12, 0.12], [LAY - 0.9, 0, 0]], [g3.ball(0.07, 1, 1.6, 1), '#a0522d', [0, 0.32, 0.25], [-0.9, 0, 0]]], // 鸡毛掸子
  spray: () => [[g3.cyl(0.035, 0.04, 0.17, 10), '#7fb5d6', [0, 0.02, 0.08]], [g3.box(0.03, 0.05, 0.06), '#ffffff', [0, 0.13, 0.1]], [g3.box(0.01, 0.04, 0.012), '#ffffff', [0, 0.09, 0.13]]],
  bucket: () => [[g3.cyl(0.14, 0.12, 0.26, 12), '#3f7fb0', [0, -0.34, 0]], [new THREE.TorusGeometry(0.14, 0.006, 3, 10, Math.PI), '#b0b6bc', [0, -0.21, 0], [0, LAY, 0]]], // 拎在身边
  phone: () => [[g3.box(0.07, 0.14, 0.01), '#2c2e33', [0, 0.16, 0.1], [-0.4, 0, 0]], [g3.box(0.06, 0.12, 0.002), '#7fc6e8', [0, 0.16, 0.106], [-0.4, 0, 0]]],
  other: () => [[g3.box(0.16, 0.12, 0.14), '#b98a5e', [0, 0.02, 0.07]]]
};
/** 抱在身前、举过头顶的（两只手一起），不往旁边挪。 */
const CENTER = new Set(['laundry', 'umbrella:open', 'wok', 'pot', 'book']);

/** 一样东西的小模型（几何、材质共用）：外面一层是手的位置，里面一层（userData.inner）做小动作。 */
export function makeHeld(kind) {
  const k = HELD_PARTS[kind] ? kind : 'other';

  if (!heldCache.has(k)) heldCache.set(k, HELD_PARTS[k]().map(([geo, color, at, rot]) => { const mat = lambert(color, { side: THREE.DoubleSide }); mat.userData.shared = true;

    return { geo, mat, at, rot }; }));

  const g = new THREE.Group(), inner = new THREE.Group();
  g.name = `held:${k}`;
  g.add(inner);

  for (const p of heldCache.get(k)) { const m = new THREE.Mesh(p.geo, p.mat); m.position.set(...p.at);

    if (p.rot) m.rotation.set(...p.rot);

    inner.add(m); }

  g.userData = { kind: k, inner, center: CENTER.has(k) };

  if (k === 'spray') { const puff = new THREE.Mesh(new THREE.SphereGeometry(0.05, 8, 6), basic('#eef6fa', { transparent: true, opacity: 0, depthWrite: false })); puff.position.set(0, 0.14, 0.2); inner.add(puff); g.userData.puff = puff; } // 一按一小团水雾

  return g;
}

/**
 * 两只手的东西放一起：items 最多两样（先右手后左手），一样的时候抱在身前的放中间、别的在右手。
 * 返回 Group（原点在她脚下，+z 朝前）；people.js 每帧摆位置、朝向，再调 animateHeld。
 */
export function makeHands(items) {
  const g = new THREE.Group();
  g.name = 'held';
  items.slice(0, 2).forEach((kind, i) => {
    const h = makeHeld(kind), side = items.length === 1 ? (h.userData.center ? 0 : 1) : i === 0 ? 1 : -1;
    h.position.set(side * 0.24, HAND_Y, 0.1);
    h.userData.side = side;
    g.add(h);
  });

  return g;
}

/** 每帧的小动作（只动里面那层，便宜）。t 秒。 */
export function animateHeld(g, t) {
  for (const h of g.children) {
    const { kind, inner, side = 1 } = h.userData, ph = side < 0 ? 1.3 : 0;

    if (!inner) continue;

    inner.position.set(0, 0, 0); inner.rotation.set(0, 0, 0);

    switch (kind) {
      case 'knife': inner.position.y = -0.045 * Math.abs(Math.sin(t * 8 + ph)); inner.rotation.x = 0.35 * Math.abs(Math.sin(t * 8 + ph)); break; // 一下一下剁
      case 'spatula': inner.position.x = 0.04 * Math.cos(t * 5 + ph); inner.position.z = 0.04 * Math.sin(t * 5 + ph); break; // 画圈翻炒
      case 'wok': { const hop = Math.max(0, Math.sin(t * 5.5)); inner.position.y = 0.05 * hop; inner.rotation.x = -0.25 * hop; break; } // 颠一下
      case 'whisk': inner.position.x = 0.03 * Math.cos(t * 13 + ph); inner.position.z = 0.03 * Math.sin(t * 13 + ph); break;
      case 'chopsticks': inner.rotation.x = 0.12 * Math.sin(t * 4 + ph); break;
      case 'sponge': inner.position.x = 0.035 * Math.cos(t * 7 + ph); inner.position.z = 0.02 * Math.sin(t * 7 + ph); break; // 来回擦
      case 'toothbrush': inner.position.x = 0.018 * Math.sin(t * 16); break;
      case 'hairdryer': inner.rotation.y = 0.35 * Math.sin(t * 3); inner.position.y = 0.02 * Math.sin(t * 1.7); break;
      case 'broom': inner.rotation.y = 0.38 * Math.sin(t * 2.6 + ph); break; // 左右扫
      case 'mop': inner.position.z = 0.12 * Math.sin(t * 2.2 + ph); inner.rotation.y = 0.15 * Math.sin(t * 1.1 + ph); break; // 拖地：前推后拉，带一点拧
      case 'rag': inner.position.x = 0.05 * Math.cos(t * 5 + ph); inner.position.z = 0.04 * Math.sin(t * 5 + ph); break; // 擦桌子：一圈一圈
      case 'vacuum': inner.position.z = 0.15 * Math.sin(t * 2.6); break; // 吸尘：前后推
      case 'duster': inner.rotation.x = -0.5 * Math.max(0, Math.sin(t * 7 + ph)); break; // 掸灰：一甩一甩
      case 'bucket': inner.rotation.z = 0.08 * Math.sin(t * 2.4); break;
      case 'spray': { const p = (t % 1.4) / 1.4, puff = h.userData.puff; inner.rotation.x = p < 0.12 ? -0.08 : 0;

        if (puff) { puff.material.opacity = p < 0.4 ? 0.55 * (1 - p / 0.4) : 0; puff.scale.setScalar(0.4 + p * 3); puff.position.z = 0.2 + p * 0.25; }

        break; }
      case 'watering': inner.rotation.x = 0.35 + 0.18 * Math.sin(t * 2.2); break; // 一歪一歪地浇
      case 'rod': inner.rotation.x = 0.05 * Math.sin(t * 1.4); break; // 轻轻点
      case 'pencil': inner.position.x = 0.025 * Math.sin(t * 3.1); inner.position.z = 0.012 * Math.sin(t * 7.3); break; // 一笔一笔地写、画
      case 'book': inner.rotation.x = 0.02 * Math.sin(t * 0.8); break;
      case 'pot': case 'bowl': case 'dish': case 'plate': case 'teacup': inner.position.y = 0.006 * Math.sin(t * 2 + ph); break;
      default: break;
    }
  }
}

/**
 * 生活的动静。rooms3d.js 盖每层时：合并网格前问 skipPart(层, 零件)，盖完调 attachFloor(层, 这层的 Group, 全部零件, 裁剪面)。
 * main.js：数据来了 update(snap, ctx)，每帧 tick(dt, t, ctx)。ctx：{ hostNow(), realNow(), open, wind, rain, lite }。
 */
export function createLife(scene) {
  const root = new THREE.Group();
  root.name = 'life';
  scene.add(root);
  const floors = new Map(); // 层 → 这层的东西
  let snap = null, ctx = { hostNow: () => Date.now(), realNow: () => Date.now(), open: null, wind: 2, rain: false, lite: false };
  let derived = { machines: L.machinesOf(null, 0), bySpot: {}, heat: { on: false }, kettle: false, bath: {}, shredder: { busy: false }, dehumid: false, hood: false, dw: { state: 'off' }, fridge: { soon: false, bad: false } };

  const SKIP = {
    1: (p) => p.tag === 'washer' || p.tag === 'dryer' || p.tag === 'fire' || p.tag === 'hood' || p.tag === 'dishwasher' || L.isStaticCloth(p) || (p.tag === 'kitchenBin' && p.s === 'cyl' && p.h < 0.05),
    2: (p) => p.tag === 'rockingChair' || L.isStaticCloth(p)
  };
  /** 合并静态网格时跳过的零件（会动的、照数据画的）。 */
  const skipPart = (f, p) => Boolean(SKIP[f]?.(p));

  const clipAll = (o, planes) => { if (!planes) return; o.traverse((x) => { if (x.material) x.material.clippingPlanes = planes; }); };

  // ── 一层的东西 ──
  function machinesOn(parts) {
    const mp = parts.filter((p) => p.tag === 'washer' || p.tag === 'dryer'), drums = mp.filter((p) => p.s === 'cyl' && p.rot);
    const list = drums.map((d) => ({ tag: d.tag, drum: d, axis: Math.abs(d.rot[2] || 0) > 0.5 ? 'x' : 'z', parts: [] }));

    for (const p of mp) {
      let best = null, bd = Infinity;

      for (const m of list) { if (m.tag !== p.tag) continue; const dd = Math.hypot(p.at[0] - m.drum.at[0], p.at[2] - m.drum.at[2]) + Math.abs(p.at[1] - m.drum.at[1]) * 0.5; if (dd < bd) { bd = dd; best = m; } }

      best?.parts.push(p);
    }

    return list;
  }

  function buildMachine(m, g, planes) {
    const body = m.parts.find((p) => p.s === 'box' && p.bev) || m.parts[0], c = [body.at[0], body.at[1] - body.h / 2, body.at[2]];
    const isDrum = (p) => p === m.drum || (p.s === 'torus' && Math.hypot(p.at[0] - m.drum.at[0], p.at[2] - m.drum.at[2]) < 0.05 && Math.abs(p.at[1] - m.drum.at[1]) < 0.02);
    const mg = new THREE.Group();
    mg.position.set(...c);
    mg.add(buildScenery(m.parts.filter((p) => !isDrum(p)).map((p) => rel(p, c)), { name: `life:${m.tag}:body` }));
    const dg = new THREE.Group(), dc = m.drum.at;
    dg.position.set(dc[0] - c[0], dc[1] - c[1], dc[2] - c[2]);
    dg.add(buildScenery(m.parts.filter(isDrum).map((p) => rel(p, dc)), { name: `life:${m.tag}:drum` }));
    // 滚筒玻璃后面看得见的：一道提升筋、一团衣服（跟着滚筒转，才看得出在转）
    const front = m.axis === 'x' ? new THREE.Vector3(-0.022, 0, 0) : new THREE.Vector3(0, 0, 0.022);
    const lifter = new THREE.Mesh(m.axis === 'x' ? new THREE.BoxGeometry(0.004, 0.4, 0.03) : new THREE.BoxGeometry(0.4, 0.03, 0.004), lambert('#9aa3ab'));
    lifter.position.copy(front);
    const load = new THREE.Mesh(new THREE.SphereGeometry(0.1, 10, 7), lambert('#7fb5d6'));
    load.scale.set(m.axis === 'x' ? 0.25 : 1, 0.75, m.axis === 'x' ? 1 : 0.25);
    load.position.copy(front).multiplyScalar(1.2).add(new THREE.Vector3(0, -0.1, 0));
    dg.add(lifter, load);
    mg.add(dg);
    // 面板上的指示灯
    const panel = m.parts.find((p) => p.s === 'box' && Math.min(p.w, p.d) <= 0.006) || body, led = new THREE.Mesh(new THREE.BoxGeometry(m.axis === 'x' ? 0.006 : 0.035, 0.022, m.axis === 'x' ? 0.035 : 0.006), basic('#3a3d40'));
    const minX = Math.min(...m.parts.map((p) => p.at[0] - (p.w || 0) / 2)), maxZ = Math.max(...m.parts.map((p) => p.at[2] + (p.d || 0) / 2));
    led.position.set(m.axis === 'x' ? minX - c[0] - 0.004 : 0.2, panel.at[1] - c[1], m.axis === 'x' ? 0.2 : maxZ - c[2] + 0.004);
    mg.add(led);
    clipAll(mg, planes);
    g.add(mg);

    return { ...m, group: mg, base: mg.position.clone(), drumG: dg, load, led, angle: 0, dir: 1, flip: 0 };
  }

  // ── 智能厨房（2026-11-30）：零件在 interior.js（hoodParts、dishwasherParts、fridgeScreenParts），这里拎出来单独成小网格 ──
  function buildKitchenTech(rec, parts, planes) {
    // 升降油烟机：整块一起升；原点在顶盖中心，-x 是正面（朝做饭的人）
    const hp = parts.filter((p) => p.tag === 'hood'), cap = hp.find((p) => p.role === 'hoodTop');

    if (cap) {
      const base = [...cap.at], g = new THREE.Group(), w = cap.w, len = cap.d;
      g.name = 'life:hood';
      g.position.set(...base);
      g.add(buildScenery(hp.map((p) => rel(p, base)), { name: 'life:hood:body' }));
      // 吸风口里的风机：一根贯流风轮（顺着板子长），格栅缝里看得见它转
      const fan = new THREE.Group(), bladeMat = lambert('#6a6f76');
      fan.position.set(-0.002, -0.035, 0);

      for (let i = 0; i < 8; i++) { const a = (i / 8) * TAU, b = new THREE.Mesh(new THREE.BoxGeometry(0.003, 0.009, len - 0.04), bladeMat); b.position.set(Math.cos(a) * 0.008, Math.sin(a) * 0.008, 0); b.rotation.z = a + 0.5; fan.add(b); }

      // 风机后面一圈微光（开着才亮）
      const glow = new THREE.Mesh(new THREE.PlaneGeometry(len - 0.04, 0.05), basic('#7fd4ff', { transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
      glow.rotation.y = -Math.PI / 2; glow.position.set(w / 2 - 0.0095, -0.035, 0);
      // 灯带：顶盖下面朝前那一条，暖白
      const strip = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.006, len - 0.08), basic('#5a5856'));
      strip.position.set(-w / 2 - 0.003, -0.01, 0);
      // 黑玻璃上的一排触控键（开着微微亮）
      const keys = [-0.18, -0.09, 0, 0.09, 0.18].map((z, i) => { const k = new THREE.Mesh(new THREE.BoxGeometry(0.002, 0.012, i === 2 ? 0.04 : 0.022), basic('#1a1c20')); k.position.set(-w / 2 - 0.002, -0.11, z); g.add(k);

        return k; });
      g.add(fan, glow, strip);
      clipAll(g, planes);
      rec.extra.add(g);
      // 灶面上一片暖光（灯带照下来的）
      const slab = parts.find((p) => p.tag === 'stove' && p.s === 'box' && Math.abs(p.h - 0.03) < 0.002);
      let pool = null;

      if (slab) {
        pool = new THREE.Mesh(new THREE.PlaneGeometry(slab.w * 0.95, slab.d * 0.9).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: puffTexture(), color: '#ffdca0', transparent: true, opacity: 0, depthWrite: false, blending: THREE.AdditiveBlending }));
        pool.position.set(slab.at[0], slab.at[1] + slab.h / 2 + 0.002, slab.at[2]);
        pool.visible = false;
        clipAll(pool, planes); rec.extra.add(pool);
      }

      rec.hood = { group: g, baseY: base[1], rise: 0, fan, spin: 0, glow, strip, keys, pool };
    }

    // 洗碗机：门（连控制条、拉手）一块，洗的时候轻轻震；原点在门底边中心
    const dp = parts.filter((p) => p.tag === 'dishwasher'), door = dp.find((p) => p.bev), scr = dp.find((p) => p.role === 'dwScreen');

    if (door && scr) {
      const c = [door.at[0], door.at[1] - door.h / 2, door.at[2]], g = new THREE.Group();
      g.name = 'life:dishwasher';
      g.position.set(...c);
      g.add(buildScenery(dp.map((p) => rel(p, c)), { name: 'life:dishwasher:body' }));
      const sx = scr.at[0] - scr.w / 2 - c[0], sy = scr.at[1] - c[1], sz = scr.at[2] - c[2];
      const screen = new THREE.Mesh(new THREE.BoxGeometry(0.0015, scr.h * 0.75, scr.d * 0.88), basic('#101214'));
      screen.position.set(sx - 0.0008, sy, sz);
      // 倒计时那一条：剩多少就多长，一点点短下去
      const barLen = scr.d * 0.78, barGeo = new THREE.BoxGeometry(0.0015, 0.006, barLen);
      barGeo.translate(0, 0, barLen / 2);
      const bar = new THREE.Mesh(barGeo, basic('#5ab8ff'));
      bar.position.set(sx - 0.0018, sy - 0.006, sz - barLen / 2);
      bar.visible = false;
      g.add(screen, bar);
      clipAll(g, planes);
      rec.extra.add(g);
      // 地上的投影光点：门前地面一小圈
      const front = Math.min(...dp.map((p) => p.at[0] - (p.w || 0) / 2));
      const spot = new THREE.Mesh(new THREE.PlaneGeometry(0.2, 0.2).rotateX(-Math.PI / 2), new THREE.MeshBasicMaterial({ map: puffTexture(), color: '#3fa9ff', transparent: true, opacity: 0.9, depthWrite: false, blending: THREE.AdditiveBlending }));
      spot.position.set(front - 0.11, F1Y + 0.004, c[2]);
      spot.visible = false;
      clipAll(spot, planes); rec.extra.add(spot);
      const top = door.at[1] + door.h / 2 + 0.07; // 门上沿那条缝（在台面前沿外面一点冒，别被台面挡住）
      const vapor = steam(rec.extra, [front - 0.05, top - 0.03, c[2]], { spread: [0.015, door.d * 0.35], rise: 0.4, size: 0.16, n: 6, alpha: 0.38, period: 2.6, color: '#f2f7fa' });
      rec.dw = { group: g, base: g.position.clone(), screen, bar, spot, vapor };
    }

    // 冰箱屏：快坏（琥珀）、放坏（红）两条提醒
    const gl = parts.find((p) => p.tag === 'fridgeScreen' && p.role === 'fridgeGlass');

    if (gl) {
      const fx = gl.at[0] - gl.w / 2 - 0.001, zs = gl.at[2] - gl.d / 2 + 0.01;
      const mk = (w, y, color) => { const geo = new THREE.BoxGeometry(0.002, 0.022, w); geo.translate(0, 0, w / 2); const m = new THREE.Mesh(geo, basic(color)); m.position.set(fx, y, zs); m.visible = false; clipAll(m, planes); rec.extra.add(m);

        return m; };
      rec.fridgeAlert = { soon: mk(0.08, gl.at[1] - 0.05, '#f0b440'), bad: mk(0.05, gl.at[1] - 0.085, '#e8584a') };
    }
  }

  /** 每帧：油烟机升降、风机、灯带；洗碗机光点、震、屏；冰箱屏提醒。 */
  function tickKitchenTech(rec, dt, t, lite) {
    const h = rec.hood;

    if (h) {
      const on = Boolean(derived.hood), want = on ? HOOD_RISE : 0;
      h.rise += Math.max(-0.06 * dt, Math.min(0.12 * dt, want - h.rise)); // 升起来三秒，落回去慢一点
      h.group.position.y = h.baseY + h.rise;
      const up = h.rise / HOOD_RISE, run = on && up > 0.6;
      h.spin += ((run ? 30 : 0) - h.spin) * Math.min(1, dt * (run ? 1.2 : 0.6)); // 风机慢慢转起来、慢慢停
      h.fan.rotation.z += h.spin * dt;
      const k = Math.min(1, h.spin / 30);
      h.glow.material.opacity = 0.45 * k * (0.85 + 0.15 * Math.sin(t * 3));
      h.strip.material.color.set(on && up > 0.3 ? '#fff1d6' : '#5a5856');
      h.keys.forEach((m, i) => m.material.color.set(on ? (i === 2 ? '#7fd4ff' : '#cfd6dc') : '#1a1c20'));

      if (h.pool) { const a = on ? Math.min(1, up / 0.6) : up * 0.5; h.pool.visible = a > 0.02; h.pool.material.opacity = 0.32 * a; }
    }

    const d = rec.dw;

    if (d) {
      const st = derived.dw || { state: 'off' };

      if (st.state === 'run') d.group.position.set(d.base.x + shake(t + 3.3, 0.0012, 0.9), d.base.y + Math.abs(shake(t + 1.7, 0.0005, 1.2)), d.base.z + shake(t + 5.1, 0.0009, 0.7)); // 洗的时候机身轻轻嗡嗡震
      else d.group.position.copy(d.base);

      const spotC = st.state === 'run' ? '#3fa9ff' : st.state === 'done' ? '#4cd964' : null;
      d.spot.visible = Boolean(spotC);

      if (spotC) { d.spot.material.color.set(spotC); d.spot.material.opacity = st.state === 'run' ? 0.75 + 0.2 * Math.sin(t * 1.4) : 0.85; }

      d.screen.material.color.set({ run: '#0f2a3d', done: '#12301c', load: '#1a2833' }[st.state] || '#101214');
      d.bar.visible = st.state === 'run' || st.state === 'done' || (st.state === 'load' && Math.sin(t * 4) > 0);

      if (d.bar.visible) { d.bar.scale.z = st.state === 'run' ? Math.max(0.04, 1 - (st.progress || 0)) : 1; d.bar.material.color.set(st.state === 'done' ? '#4cd964' : '#5ab8ff'); }

      d.vapor.set(st.state === 'done' && st.steam); d.vapor.tick(dt, t, lite);
    }

    const fa = rec.fridgeAlert;

    if (fa) {
      fa.soon.visible = Boolean(derived.fridge?.soon);
      fa.bad.visible = Boolean(derived.fridge?.bad) && Math.sin(t * 2.2) > -0.4; // 放坏了的那条慢慢一闪一闪

      if (fa.soon.visible) fa.soon.material.color.setHSL(0.11, 0.85, 0.52 + 0.08 * Math.sin(t * 1.5));
    }
  }

  /** 找某个 tag 的零件（第一个满足 f 的）。 */
  const partOf = (parts, tag, f = () => true) => parts.find((p) => p.tag === tag && f(p));

  const F1Y = LAYOUT.floors[1];

  function attachFloor(f, g, parts, planes = null) {
    const old = floors.get(f);

    if (old?.extra) dispose(old.extra);

    const rec = { group: g, planes, extra: new THREE.Group(), bars: L.barsFromParts(f, parts), cloths: null, clothSig: '' };
    rec.extra.name = `life:floor${f}`;
    g.add(rec.extra);

    if (f === 1) {
      // 洗衣机、烘干机：1 号洗衣机是北墙那台（门朝南），2、3 号在南头两摞（门朝西），1、2 号烘干机摞在 2、3 号上面
      const ms = machinesOn(parts).map((m) => buildMachine(m, rec.extra, planes));
      const washers = ms.filter((m) => m.tag === 'washer').sort((a, b) => (a.axis === b.axis ? a.drum.at[2] - b.drum.at[2] : a.axis === 'z' ? -1 : 1));
      rec.washers = washers; rec.dryers = ms.filter((m) => m.tag === 'dryer').sort((a, b) => a.drum.at[2] - b.drum.at[2]);
      // 除湿机：开着亮绿灯、顶上一点点水汽
      const dh = partOf(parts, 'dehumidifier', (p) => p.bev);

      if (dh) {
        rec.dhLed = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.018, 0.004), basic('#3a3d40'));
        rec.dhLed.position.set(dh.at[0] + 0.07, dh.at[1] + 0.2, dh.at[2] + dh.d / 2 + 0.003);
        rec.extra.add(rec.dhLed);
        rec.dhMist = steam(rec.extra, [dh.at[0], dh.at[1] + dh.h / 2 + 0.02, dh.at[2]], { spread: [0.05, 0.04], rise: 0.3, size: 0.16, n: 4, alpha: 0.22, period: 3.4, color: '#e8f4fa' });
      }

      // 灶上的火（有锅的两个灶眼）、锅里的热气、烧水壶的汽
      const pots = parts.filter((p) => p.tag === 'stove' && p.s === 'cyl' && p.h >= 0.12);
      rec.flames = pots.map((p) => {
        const fg = new THREE.Group(), mat = basic('#5aa8ff', { transparent: true, opacity: 0.85, depthWrite: false });
        fg.position.set(p.at[0], p.at[1] - p.h / 2 - 0.004, p.at[2]);

        for (let i = 0; i < 10; i++) { const a = (i / 10) * TAU, r = (p.rt || 0.1) + 0.004, cone = new THREE.Mesh(new THREE.ConeGeometry(0.012, 0.035, 5), mat); cone.position.set(Math.cos(a) * r, 0.012, Math.sin(a) * r); fg.add(cone); } // 火苗从锅底边上舔出来

        fg.visible = false;
        rec.extra.add(fg);

        return fg;
      });
      rec.potSteam = pots.map((p) => steam(rec.extra, [p.at[0], p.at[1] + p.h / 2 + 0.02, p.at[2]], { spread: [0.05, 0.05], rise: 0.55, size: 0.22, n: 6, alpha: 0.45 }));
      const spout = partOf(parts, 'kettle', (p) => p.s === 'cyl');
      rec.kettleSteam = spout ? steam(rec.extra, [spout.at[0] - 0.05, spout.at[1] + 0.05, spout.at[2]], { spread: [0.015, 0.015], rise: 0.35, size: 0.12, n: 5, alpha: 0.5, period: 1.8 }) : null;
      // 壁炉的火苗：三团火单独拎出来，一直跳
      rec.fires = parts.filter((p) => p.tag === 'fire').map((p, i) => {
        const base = [p.at[0], p.at[1] - (p.h || 0) / 2, p.at[2]], fg = buildScenery([rel(p, base)], { name: 'life:fire' });
        fg.position.set(...base); fg.userData.ph = i * 1.9;
        rec.extra.add(fg);

        return fg;
      });
      // 挂钟的针：表盘朝屋里那面
      const face = partOf(parts, 'clock', (p) => p.s === 'cyl');

      if (face) {
        const c = v3(face.at), inward = new THREE.Vector3(-c.x, 0, -c.z).normalize(), hg = new THREE.Group(), dark = basic('#2b2320');
        hg.position.copy(c).addScaledVector(inward, 0.016);
        hg.lookAt(c.clone().addScaledVector(inward, 2));
        const hand = (w, h, mat, z) => { const geo = new THREE.BoxGeometry(w, h, 0.004); geo.translate(0, h / 2 - 0.02, z); const m = new THREE.Mesh(geo, mat); hg.add(m);

 return m; };

        rec.hands = { h: hand(0.014, 0.13, dark, 0), m: hand(0.009, 0.2, dark, 0.004), s: hand(0.004, 0.22, basic('#c0392b'), 0.008) };
        const hub = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.012, 10), dark);
        hub.rotation.x = Math.PI / 2; hg.add(hub);
        rec.extra.add(hg);
      }

      buildKitchenTech(rec, parts, planes);
      // 冰箱的指示灯：慢慢呼吸（压缩机一阵一阵的）
      const fr = partOf(parts, 'fridge', (p) => p.bev);

      if (fr) { rec.fridgeLed = new THREE.Mesh(new THREE.BoxGeometry(0.004, 0.012, 0.05), basic('#7fd4ff')); rec.fridgeLed.position.set(fr.at[0] - fr.w / 2 - 0.003, fr.at[1] + 0.82, fr.at[2] + 0.18); rec.extra.add(rec.fridgeLed); }

      // 厨房垃圾桶的盖子（单独一块，满了顶起来）、一楼卫生间的垃圾桶（桶边堆袋子）
      const lid = partOf(parts, 'kitchenBin', (p) => p.s === 'cyl' && p.h < 0.05), kb = partOf(parts, 'kitchenBin', (p) => p.s === 'cyl' && p.h >= 0.05);

      if (lid && kb) {
        const hinge = new THREE.Group();
        hinge.position.set(lid.at[0] - lid.rt, lid.at[1], lid.at[2]);
        const m = buildScenery([rel(lid, [lid.at[0] - lid.rt, lid.at[1], lid.at[2]])], { name: 'life:binLid' });
        hinge.add(m); rec.extra.add(hinge);
        rec.kBin = { lid: hinge, at: kb.at, r: kb.rt, top: kb.at[1] + kb.h / 2, floorY: kb.at[1] - kb.h / 2, up: 0 };
      }

      const wb = parts.filter((p) => p.tag === 'wcBin' && p.s === 'cyl').sort((a, b) => b.at[2] - a.at[2])[0];

      if (wb) rec.wBin = { at: wb.at, r: wb.rt, top: wb.at[1] + wb.h / 2, floorY: wb.at[1] - wb.h / 2 };

      rec.binGroup = new THREE.Group(); rec.extra.add(rec.binGroup); rec.binSig = '';
      // 一楼淋浴间
      const head1 = partOf(parts, 'wcShower', (p) => p.s === 'cyl' && p.rt > 0.09), tray1 = partOf(parts, 'wcShower', (p) => p.s === 'box' && p.bev);

      if (head1 && tray1) { rec.shower1 = showerWater(rec.extra, head1.at, tray1.at[1] + tray1.h / 2); rec.shower1Steam = steam(rec.extra, [head1.at[0], tray1.at[1] + 1.1, head1.at[2]], { spread: [0.3, 0.3], rise: 0.9, size: 0.5, n: 6, alpha: 0.28, period: 4 }); }

      // 家政间湿区：半截玻璃隔断（透明，框在 interior.js）；挂在池子上的拖把头一滴一滴往池子里滴水
      { const W = WET_ZONE, gl = new THREE.Mesh(new THREE.PlaneGeometry(W.glassX1 - W.x0 - 0.04, 1.15), basic('#cfe8f2', { transparent: true, opacity: 0.28, depthWrite: false, side: THREE.DoubleSide }));
        gl.position.set((W.x0 + W.glassX1) / 2 + 0.01, F1Y + 0.05 + 0.6, W.z1); rec.extra.add(gl); rec.wetGlass = gl;
        rec.drips = [-12.3, -12.16].map((z, i) => { const m = new THREE.Mesh(shared(new THREE.SphereGeometry(0.009, 5, 4)), shared(basic('#bfe6f5', { transparent: true, opacity: 0.85 }))); m.userData = { x: 2.57, z, top: F1Y + 0.36, bottom: F1Y + 0.13, ph: i * 0.45 }; rec.extra.add(m);

          return m; }); }

      // 长桌上的菜
      rec.table = { at: FIXTURES.kitchen.longTable.at, top: (partOf(parts, 'longTable', (p) => p.bev)?.at[1] ?? 3.55) + 0.03, group: null, sig: null };
    }

    if (f === 2) {
      // 晃晃椅：单独一块，绕脚下转（前后摇）
      const rc = parts.filter((p) => p.tag === 'rockingChair');

      if (rc.length > 0) {
        const seat = rc.find((p) => p.s === 'box') || rc[0], pivot = [seat.at[0], Math.min(...rc.map((p) => p.at[1] - (p.h || 0) / 2)), seat.at[2]];
        const rg = new THREE.Group();
        rg.position.set(...pivot);
        rg.add(buildScenery(rc.map((p) => rel(p, pivot)), { name: 'life:rockingChair' }));
        clipAll(rg, planes); rec.extra.add(rg);
        rec.rocker = { group: rg, amp: 0 };
      }

      // 二楼浴室：大浴缸冒热气、水面一圈圈；淋浴房出水、冒汽
      const water = partOf(parts, 'bathtub', (p) => p.flat), head2 = partOf(parts, 'bathShower', (p) => p.s === 'cyl' && p.rt > 0.09), tray2 = partOf(parts, 'bathShower', (p) => p.s === 'box' && p.bev);

      if (water) {
        rec.tubSteam = steam(rec.extra, [water.at[0], water.at[1] + 0.05, water.at[2]], { spread: [0.22, 0.7], rise: 0.8, size: 0.45, n: 8, alpha: 0.32, period: 4.2 });
        const rip = new THREE.Mesh(new THREE.PlaneGeometry(water.w * 0.96, water.d * 0.96), basic('#e6f6fc', { transparent: true, opacity: 0, depthWrite: false }));
        rip.rotation.x = -Math.PI / 2; rip.position.set(water.at[0], water.at[1] + water.h / 2 + 0.004, water.at[2]); rip.visible = false;
        rec.extra.add(rip); rec.ripple = rip;
      }

      if (head2 && tray2) { rec.shower2 = showerWater(rec.extra, head2.at, tray2.at[1] + tray2.h / 2); rec.shower2Steam = steam(rec.extra, [head2.at[0] - 0.3, tray2.at[1] + 1.1, head2.at[2] - 0.4], { spread: [0.3, 0.4], rise: 0.9, size: 0.5, n: 6, alpha: 0.28, period: 4 }); }
    }

    if (f === 0) {
      // 跑步机的皮带：几道浅色条纹，有人在上面跑就往后走
      rec.belts = parts.filter((p) => p.tag === 'treadmill' && p.c === '#202226').map((p) => {
        const bg = new THREE.Group(), mat = basic('#3a3d44'), stripes = [];
        bg.position.set(p.at[0], p.at[1] + p.h / 2 + 0.001, p.at[2]);
        bg.rotation.y = p.rot?.[1] || 0;

        for (let i = 0; i < 6; i++) { const s = new THREE.Mesh(new THREE.BoxGeometry(p.w * 0.92, 0.002, 0.025), mat); s.userData.z = -p.d / 2 + (i + 0.5) * (p.d / 6); s.position.z = s.userData.z; stripes.push(s); bg.add(s); }

        rec.extra.add(bg);

        return { group: bg, stripes, len: p.d, at: p.at, run: false };
      });
    }

    addRobot(f, rec.extra, planes);
    floors.set(f, rec);
    applyFloor(f);
  }

  // ── 扫地机器人（每层一台，snap.robots）：在座上充电（绿灯一闪一闪）、在扫（蓝灯，边刷转，按割草机路线一行行扫）、往回走（琥珀灯）──
  const RB = { body: shared(new THREE.CylinderGeometry(0.165, 0.165, 0.07, 24)), top: shared(new THREE.CylinderGeometry(0.15, 0.15, 0.012, 24)), bumper: shared(new THREE.TorusGeometry(0.168, 0.012, 4, 16, Math.PI).rotateX(Math.PI / 2).rotateY(Math.PI)), turret: shared(new THREE.CylinderGeometry(0.045, 0.045, 0.03, 12)), bristle: shared(new THREE.BoxGeometry(0.075, 0.003, 0.008)), led: shared(new THREE.BoxGeometry(0.03, 0.006, 0.012)) };
  const RBM = { body: shared(lambert('#f2f0ea')), top: shared(lambert('#3a3d42')), bumper: shared(lambert('#55595f')), turret: shared(lambert('#2c2e33')), bristle: shared(lambert('#c9b48a')) };

  function makeRobot() {
    const g = new THREE.Group(), add = (geo, mat, x, y, z) => { const m = new THREE.Mesh(geo, mat); m.position.set(x, y, z); g.add(m);

      return m; };
    g.name = 'life:robot';
    add(RB.body, RBM.body, 0, 0.045, 0); add(RB.top, RBM.top, 0, 0.086, 0); add(RB.bumper, RBM.bumper, 0, 0.04, 0);
    const turret = add(RB.turret, RBM.turret, 0, 0.105, -0.04), brush = new THREE.Group();
    brush.position.set(0.11, 0.008, 0.11);

    for (let i = 0; i < 3; i++) { const b = new THREE.Mesh(RB.bristle, RBM.bristle); b.rotation.y = (i / 3) * TAU; b.position.set(Math.cos((i / 3) * TAU) * 0.035, 0, -Math.sin((i / 3) * TAU) * 0.035); brush.add(b); }

    g.add(brush);
    const led = add(RB.led, basic('#4cd964'), 0, 0.094, 0.1);
    const glow = new THREE.Sprite(new THREE.SpriteMaterial({ map: puffTexture(), color: '#4cd964', transparent: true, depthWrite: false, opacity: 0.7, blending: THREE.AdditiveBlending }));
    glow.position.set(0, 0.11, 0.1); glow.scale.setScalar(0.16); g.add(glow); // 灯边一圈柔光：剖开看一层时一眼找得到它（机器人本身还是真大小）

    return { group: g, turret, brush, led, glow };
  }

  /** 每层机器人的家：充电座那间屋、座前停的点、脸朝座子的方位角、地面高。 */
  function robotSpec(floor) {
    if (floor === 4) { const a = (LAMP_DOCK.az * Math.PI) / 180, r = LAMP_DOCK.r - 0.24;

      return { dockRoom: 'lamp', home: [Math.sin(a) * r, -Math.cos(a) * r], face: LAMP_DOCK.az, y: LAYOUT.floors[4] + 0.78 }; }

    const d = ROBOT_DOCKS[floor];

    return d ? { dockRoom: d.room, home: robotHome(d), face: (d.face + 180) % 360, y: LAYOUT.floors[floor] } : null;
  }

  const robots = new Map(); // 层 → { m（模型）, spec, pos, head, ret, mode }

  function addRobot(floor, parent, planes) {
    const old = robots.get(floor);

    if (old?.m) old.m.group.parent?.remove(old.m.group);

    const spec = robotSpec(floor);

    if (!spec) return;

    const m = makeRobot();
    clipAll(m.group, planes);
    parent.add(m.group);
    robots.set(floor, { m, spec, pos: [...spec.home], head: spec.face, ret: null, phase: floor * 37.3 });
  }

  const robotData = (floor) => (Array.isArray(snap?.robots) ? snap.robots : []).find((r) => Number(r?.floor) === floor) || null;
  const angleTo = (from, to, k) => { const d = ((((to - from) % 360) + 540) % 360) - 180;

    return from + d * k; };

  /** 这一层地上此刻挡路的东西：站着走着的人（立牌的位置，main.js 递进来）、放着的垃圾袋、晾衣架的腿。 */
  const RACK_LEGS = Object.values(DRY_RACKS).flatMap((R) => [-1, 1].flatMap((u) => [-1, 1].map((v) => ({ floor: R.floor, x: R.along === 'z' ? R.x + (v * R.wid) / 2 : R.x + (u * R.len) / 2, z: R.along === 'z' ? R.z + (u * R.len) / 2 : R.z + (v * R.wid) / 2, r: 0.03 }))));

  function obstaclesOn(floor, y) {
    const out = [];

    for (const p of ctx.people?.() || []) if (Math.abs(p[1] - y) < 0.7) out.push({ x: p[0], z: p[2], r: 0.22, kind: 'person' });
    for (const b of derived.bags || []) if ((b.floor ?? 4.5) === floor || (floor === 4 && b.floor == null && b.room === 'lamp')) out.push({ x: b.at[0], z: b.at[2], r: 0.15 * b.size, kind: 'bag' });
    for (const l of RACK_LEGS) if (l.floor === floor) out.push({ ...l, kind: 'rackLeg' });

    return out;
  }

  function tickRobot(floor, r, dt, t) {
    const d = robotData(floor), state = d?.state === 'cleaning' || d?.state === 'returning' ? d.state : 'docked', { spec } = r;
    const room = floor === 4 ? 'lamp' : ROOMS[d?.room]?.floor === floor ? d.room : spec.dockRoom;
    let pathPoint = null, s = 0, moving = false;

    if (state === 'cleaning') {
      const path = L.robotLoop(floor, room);

      if (path) { s = (ctx.realNow() / 1000) * L.ROBOT.speed + r.phase; pathPoint = (x) => L.alongPath(path, x); }

      if (r.mode0 !== 'cleaning' && path) { const p0 = pathPoint(s); if (!r.started) { r.pos = p0.at; r.head = p0.dir; } } // 第一次看到就在路线上
      r.ret = null; r.room = room;
    } else if (state === 'returning') {
      if (!r.ret) r.ret = { path: L.robotReturnPath(floor, r.room || room, r.pos, spec.dockRoom, spec.home, walkRoute), s: 0 };

      r.ret.s += dt * L.ROBOT.speed * 1.2;
      s = r.ret.s;
      pathPoint = (x) => L.alongPath(r.ret.path, x, false);
    } else { r.pos = [...spec.home]; r.head = spec.face; r.ret = null; r.mode = 'docked'; }

    r.started = true; r.mode0 = state;

    if (pathPoint) { // 底下那条路线照时间走；实际开的时候躲人、躲垃圾袋，撞到家具边退一下转个弯
      const st = L.robotSteer({ pos: r.pos, head: r.head, bumpT: r.bumpT || 0, bumpDir: r.bumpDir || 1 }, { pathPoint, s, obstacles: obstaclesOn(floor, spec.y), free: (x, z) => Math.hypot(x - spec.home[0], z - spec.home[1]) < 0.35 || L.robotFree(floor, x, z), dt: Math.min(dt, 0.1) }); // 自己的充电座底板不算撞
      const home = state === 'returning' && Math.hypot(st.pos[0] - spec.home[0], st.pos[1] - spec.home[1]) < 0.02;
      moving = st.mode !== 'stop' && !home;
      r.pos = st.pos; r.head = home ? r.head + (((((spec.face - r.head) % 360) + 540) % 360) - 180) * Math.min(1, dt * 4) : st.head; r.bumpT = st.bumpT; r.bumpDir = st.bumpDir; r.mode = home ? 'docking' : st.mode;
    }

    const g = r.m.group;
    g.position.set(r.pos[0], spec.y, r.pos[1]);
    g.rotation.y = Math.PI - (r.head * Math.PI) / 180;

    if (moving) { r.m.brush.rotation.y += dt * 16; r.m.turret.rotation.y += dt * 6; }

    const c = state === 'cleaning' ? (r.mode === 'bump' ? '#ff5a4a' : '#3fa9ff') : state === 'returning' ? '#ffb340' : new THREE.Color('#4cd964').multiplyScalar(0.45 + 0.55 * Math.abs(Math.sin(t * 1.6))); // 充电：绿灯慢慢一闪一闪；撞了一下闪红
    r.m.led.material.color.set(c);
    r.m.glow.material.color.set(c);
  }

  // ── 外头的：天台、露台的衣服，院子里的粉碎机 ──
  const outdoor = new THREE.Group();
  outdoor.name = 'life:outdoor';
  root.add(outdoor);
  let outCloths = null, outSig = '';
  const shredder = buildShredder();
  addRobot(4, outdoor, null);

  function buildShredder() {
    // 机身是真家具（park.js 的 shredderParts，跟岛上的东西合在一块）；这里只有会动的：刀辊、盖子、指示灯、碎屑。局部 -x 是正面，z 顺着路
    const S = L.SHREDDER, g = new THREE.Group(), dark = '#3a3d42', W = S.d, D = S.w, H = S.h, top = H - 0.2;
    g.name = 'life:shredder';
    g.position.set(S.x, S.y, S.z);
    const fa = (S.face * Math.PI) / 180;
    g.rotation.y = Math.atan2(-Math.cos(fa), -Math.sin(fa)); // 局部 -x 是正面：转到朝 face（方位角）
    const body = new THREE.Group();
    g.add(body);
    // 刀辊：两根带齿的辊子，转起来看得见
    const grind = [];

    for (const dx of [-0.07, 0.07]) {
      const rg = new THREE.Group();
      rg.position.set(dx, top + 0.07, 0);
      const roll = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.06, D * 0.7, 10).rotateX(Math.PI / 2), lambert('#2c2e33'));
      rg.add(roll);

      for (let k = 0; k < 6; k++) { const tooth = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, D * 0.66), lambert('#9aa3ab')); const a = (k / 6) * TAU; tooth.position.set(Math.cos(a) * 0.065, Math.sin(a) * 0.065, 0); tooth.rotation.z = a; rg.add(tooth); }

      body.add(rg); grind.push(rg);
    }

    // 盖子：铰链在后边（+x），转的时候掀开一条缝，看得见刀辊
    const hinge = new THREE.Group();
    hinge.position.set(W / 2 + 0.01, H - 0.0, 0);
    const lid = new THREE.Mesh(new THREE.BoxGeometry(W + 0.04, 0.035, D * 0.86), lambert('#6b7078'));
    lid.position.set(-(W + 0.04) / 2, 0.018, 0);
    const handle = new THREE.Mesh(new THREE.BoxGeometry(0.03, 0.03, 0.26), lambert(dark));
    handle.position.set(-W - 0.01, 0.045, 0);
    hinge.add(lid, handle);
    body.add(hinge);
    const led = new THREE.Mesh(new THREE.BoxGeometry(0.006, 0.03, 0.03), basic('#6a5a2a'));
    led.position.set(-W / 2 - 0.02, top - 0.14, -0.32);
    body.add(led);
    // 碎屑：几小块往上蹦又落回去
    const bits = [];

    for (let i = 0; i < 9; i++) { const b = new THREE.Mesh(new THREE.BoxGeometry(0.025, 0.012, 0.02), lambert(['#6d5a44', '#8a8f6a', '#c9c2b0', '#3a3d42'][i % 4])); b.visible = false; b.userData = { ph: i / 9, a: i * 2.4 }; body.add(b); bits.push(b); }

    outdoor.add(g);

    return { group: g, body, grind, hinge, led, bits, open: 0, H };
  }

  // ── 照数据摆 ──
  function rebuildCloths(parent, list, outdoorSpot) {
    const g = new THREE.Group();

    for (const it of list) {
      const m = new THREE.Mesh(clothOf(it.kind), lambert(it.color, { side: THREE.DoubleSide }));
      m.position.set(...it.at);
      m.rotation.set(0, it.yaw, 0, 'YXZ');
      m.scale.setScalar(it.scale);
      m.userData = { phase: it.phase, outdoor: outdoorSpot(it) };
      g.add(m);
    }

    parent.add(g);

    return g;
  }

  /** 屋里这层：衣服、机器、菜、垃圾袋。 */
  function applyFloor(f) {
    const rec = floors.get(f);

    if (!rec || !snap) return;

    // 衣服
    const mine = Object.entries(derived.bySpot).filter(([id]) => L.SPOT_INFO[id]?.floor === f && !L.SPOT_INFO[id]?.outdoor && rec.bars[id]);
    const sig = JSON.stringify(mine.map(([id, list]) => [id, list.map((m) => [m.who, m.what, m.sour, m.pieces?.length || 0])]));

    if (sig !== rec.clothSig) {
      if (rec.cloths) { rec.extra.remove(rec.cloths); rec.cloths.traverse((o) => { if (o.material) o.material.dispose(); }); }

      const items = mine.flatMap(([id, list]) => L.hangLayout(list, rec.bars[id], { floorY: f === 2 ? 6.4 : 2.8, max: L.SPOT_INFO[id].max }).map((x) => ({ ...x, spot: id })));
      rec.cloths = rebuildCloths(rec.extra, items, () => false);
      clipAll(rec.cloths, rec.planes);
      rec.clothSig = sig;
    }

    if (f === 1) {
      const st = derived.machines;

      rec.washers?.forEach((m, i) => { m.st = st.washers[i] || { state: 'idle' }; });
      rec.dryers?.forEach((m, i) => { m.st = st.dryers[i] || { state: 'idle' }; });
      // 菜
      const t = rec.table, dishes = snap.kitchen?.dishes, dsig = JSON.stringify(L.tableDishes(dishes).map((d) => [d.name, d.portions, d.bad, d.forOwner]));

      if (t && dsig !== t.sig) {
        if (t.group) { rec.extra.remove(t.group); dispose(t.group); t.group = null; }

        const parts = L.dishParts(dishes, t.at, t.top);

        if (parts.length > 0) { t.group = buildScenery(parts, { name: 'life:dishes' }); clipAll(t.group, rec.planes); rec.extra.add(t.group); }

        t.sig = dsig;
      }

      // 垃圾桶
      const bins = snap.trash?.bins || {}, kl = L.binLook(bins.kitchen), wl = L.binLook(bins.bath), bsig = JSON.stringify([kl, wl]);

      if (bsig !== rec.binSig) {
        rec.binSig = bsig;
        rec.binGroup.children.slice().forEach((o) => { rec.binGroup.remove(o); dispose(o); });
        const parts = [];
        const bagsBy = (b, look, out) => {
          if (!b) return;

          if (look.bagTop) parts.push({ s: 'sphere', r: b.r * 0.82, seg: [10, 6], phi: [0, TAU], theta: [0, Math.PI / 2], at: [b.at[0], b.top - 0.03 + look.fill * 0.05, b.at[2]], sc: [1, 0.55, 1], c: '#33363b', tag: 'life:bin' });

          if (look.over) for (let k = 0; k < 8; k++) { const a = k * 0.79 + 0.3, d = b.r + 0.08 + (k % 3) * 0.08, x = b.at[0] + Math.cos(a) * d, z = b.at[2] + Math.sin(a) * d; parts.push(k % 2 ? { s: 'box', w: 0.06, h: 0.004, d: 0.04, at: [x, b.floorY + 0.004, z], rot: [0, a, 0], c: ['#e8c94f', '#d9583a', '#7fb5d6'][k % 3], tag: 'life:bin' } : { s: 'sphere', r: 0.026, seg: [6, 4], at: [x, b.floorY + 0.022, z], c: '#ece8de', tag: 'life:bin' }); } // 满出来了：纸团、包装纸撒在桶边

          for (let k = 0; k < look.bags; k++) { const side = -k * 0.28, x = b.at[0] + out[0] * (b.r + 0.17) - out[1] * side, z = b.at[2] + out[1] * (b.r + 0.17) + out[0] * side; parts.push({ s: 'sphere', r: 0.14, seg: [10, 8], at: [x, b.floorY + 0.15, z], sc: [1, 1.1, 0.95], c: '#25272b', tag: 'life:bin' }, { s: 'cone', r: 0.04, h: 0.08, seg: 6, at: [x, b.floorY + 0.34, z], c: '#25272b', tag: 'life:bin' }); }
        };

        bagsBy(rec.kBin, kl, [1, 0]); // 厨房的桶靠西墙、南墙：袋子堆在桶东边
        bagsBy(rec.wBin, wl, [0, -1]);

        if (parts.length > 0) { const m = buildScenery(parts, { name: 'life:bins' }); clipAll(m, rec.planes); rec.binGroup.add(m); }
      }

      if (rec.kBin) rec.kBin.want = kl.lidUp ? 0.42 : kl.fill > 0.6 ? 0.12 : 0;

      rec.dhOn = derived.dehumid;
    }

    applyMess(f, rec);
    applyBags(f, rec);
  }

  // ── 屋里乱（snap.mess）：灰点、纸团包装纸、墙根的灰团、地面发灰；档位变了才重摆这间屋 ──
  const MESS_GEO = { speck: shared(new THREE.BoxGeometry(0.022, 0.003, 0.016)), ball: shared(new THREE.IcosahedronGeometry(0.026, 0)), wrap: shared(new THREE.BoxGeometry(0.06, 0.004, 0.04)), fluff: shared(new THREE.SphereGeometry(0.045, 6, 4).scale(1, 0.45, 1)), cell: shared(new THREE.PlaneGeometry(0.5, 0.5).rotateX(-Math.PI / 2)) };
  const MESS_MAT = { speck: shared(lambert('#8a8070')), ball: shared(lambert('#ece8de')), wrap: shared(lambert('#ffffff')), fluff: shared(lambert('#a8a49c', { transparent: true, opacity: 0.85 })) };
  const WRAP_C = ['#e8c94f', '#d9583a', '#7fb5d6', '#9fd3b4'].map((c) => new THREE.Color(c));
  const dummy = new THREE.Object3D();

  function instanced(geo, mat, list, place) {
    const m = new THREE.InstancedMesh(geo, mat, Math.max(1, list.length));
    m.count = list.length;
    list.forEach((p, i) => { place(dummy, p, i); dummy.updateMatrix(); m.setMatrixAt(i, dummy.matrix); });
    m.instanceMatrix.needsUpdate = true;

    return m;
  }

  function buildMess(lay) {
    const g = new THREE.Group(), y = lay.y;
    g.name = 'life:mess';
    const tintMat = basic('#5e5646', { transparent: true, opacity: lay.tint.opacity, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -2, polygonOffsetUnits: -2 });
    g.add(instanced(MESS_GEO.cell, tintMat, lay.tint.cells, (d, [x, z]) => { d.position.set(x, y + 0.016, z); d.rotation.set(0, 0, 0); d.scale.set(1, 1, 1); }));
    g.add(instanced(MESS_GEO.speck, MESS_MAT.speck, lay.specks, (d, [x, z, a, k]) => { d.position.set(x, y + 0.019, z); d.rotation.set(0, a, 0); d.scale.setScalar(k); }));
    const balls = lay.litter.filter((p) => p[3] === 0), wraps = lay.litter.filter((p) => p[3] === 1);
    g.add(instanced(MESS_GEO.ball, MESS_MAT.ball, balls, (d, [x, z, a]) => { d.position.set(x, y + 0.03, z); d.rotation.set(a, a * 2, 0); d.scale.setScalar(1); }));
    const wm = instanced(MESS_GEO.wrap, MESS_MAT.wrap, wraps, (d, [x, z, a]) => { d.position.set(x, y + 0.02, z); d.rotation.set(0.1, a, 0.05); d.scale.setScalar(1); });
    wraps.forEach((_, i) => wm.setColorAt(i, WRAP_C[i % WRAP_C.length]));
    g.add(wm);
    g.add(instanced(MESS_GEO.fluff, MESS_MAT.fluff, lay.fluff, (d, [x, z, k]) => { d.position.set(x, y + 0.025, z); d.rotation.set(0, 0, 0); d.scale.setScalar(k); }));

    return g;
  }

  function applyMess(f, rec) {
    rec.mess ||= new Map();

    for (const [id, r] of Object.entries(ROOMS)) {
      if (r.floor !== f) continue;

      const v = snap.mess?.[id], b = L.messBucket(v), cur = rec.mess.get(id);

      if ((cur?.b ?? 0) === b) continue;
      if (cur?.group) { rec.extra.remove(cur.group); dispose(cur.group); }

      const lay = b ? L.messLayout(id, v) : null, group = lay ? buildMess(lay) : null;

      if (group) { clipAll(group, rec.planes); rec.extra.add(group); }

      rec.mess.set(id, { b, group });
    }
  }

  // ── 放着的垃圾袋（snap.trash.bags）：扎好的黑袋子，漏了地上一摊，馊了有苍蝇绕着飞 ──
  const PUDDLE_GEO = shared(new THREE.CircleGeometry(1, 18).rotateX(-Math.PI / 2)), PUDDLE_MAT = shared(basic('#3b2f22', { transparent: true, opacity: 0.55, depthWrite: false, polygonOffset: true, polygonOffsetFactor: -3, polygonOffsetUnits: -3 }));
  const FLY_GEO = shared(new THREE.SphereGeometry(0.009, 4, 3)), FLY_MAT = shared(basic('#151515'));

  function buildBags(list) {
    const g = new THREE.Group(), parts = [];
    g.name = 'life:bags';

    for (const b of list) {
      const [x, y, z] = b.at, r = 0.15 * b.size;
      parts.push({ s: 'sphere', r, seg: [10, 8], at: [x, y + r * 1.05, z], sc: [1, 1.1, 0.95], c: '#25272b', tag: 'life:bag' }, { s: 'cone', r: 0.045 * b.size, h: 0.09 * b.size, seg: 6, at: [x, y + r * 2.15, z], c: '#25272b', tag: 'life:bag' }, { s: 'torus', r: 0.03 * b.size, t: 0.008, arc: TAU, seg: [4, 8], at: [x, y + r * 2.1, z], rot: [Math.PI / 2, 0, 0], c: b.hazard ? '#d23b3b' : '#3a3d42', tag: 'life:bag' });

      if (b.lumps > 1) parts.push({ s: 'sphere', r: r * 0.6, seg: [8, 6], at: [x + r * 0.55, y + r * 0.75, z + r * 0.3], c: '#2c2e33', tag: 'life:bag' }); // 混着装的：鼓出一块

      if (b.leak) { const m = new THREE.Mesh(PUDDLE_GEO, PUDDLE_MAT); m.position.set(x + 0.05, y + 0.006, z + 0.04); m.scale.set(b.leak, 1, b.leak * 0.8); g.add(m); }

      for (let k = 0; k < b.flies; k++) { const m = new THREE.Mesh(FLY_GEO, FLY_MAT); m.userData.fly = { c: [x, y + r * 2.4, z], r: 0.12 + (k % 3) * 0.05, sp: 2.2 + k * 0.37, ph: k * 1.9 }; g.add(m); }
    }

    if (parts.length > 0) g.add(buildScenery(parts, { name: 'life:bags:body' }));

    return g;
  }

  const bagSigOf = (list) => JSON.stringify(list.map((b) => [b.id, b.at, b.size, b.lumps, b.hazard, b.leak, b.flies]));

  function applyBags(f, rec) {
    const list = L.bagLayout(snap.trash?.bags).filter((b) => b.floor === f), sig = bagSigOf(list);

    if (sig === rec.bagSig) return;

    rec.bagSig = sig;

    if (rec.bagGroup) { rec.extra.remove(rec.bagGroup); dispose(rec.bagGroup); rec.bagGroup = null; }
    if (list.length > 0) { rec.bagGroup = buildBags(list); clipAll(rec.bagGroup, rec.planes); rec.extra.add(rec.bagGroup); }
  }

  let outBags = null, outBagSig = '';

  function applyOutdoorBags() {
    const list = L.bagLayout(snap?.trash?.bags).filter((b) => b.floor == null), sig = bagSigOf(list);

    if (sig !== outBagSig) {
      outBagSig = sig;

      if (outBags) { outdoor.remove(outBags); dispose(outBags); outBags = null; }
      if (list.length > 0) { outBags = buildBags(list); outdoor.add(outBags); }
    }

    if (outBags) outBags.visible = ctx.open == null;
  }

  const flyTick = (g, t) => { if (!g) return;

    for (const m of g.children) { const f = m.userData.fly;

      if (f) m.position.set(f.c[0] + Math.cos(t * f.sp + f.ph) * f.r, f.c[1] + 0.06 * Math.sin(t * f.sp * 1.7 + f.ph), f.c[2] + Math.sin(t * f.sp + f.ph) * f.r * 0.8); } };

  function applyOutdoor() {
    if (!snap) return;

    const open2 = ctx.open === 2, show = ctx.open == null || open2;
    const items = [];

    for (const id of ['terrace', 'roofEast', 'roofWest']) {
      const list = derived.bySpot[id];

      if (!list?.length) continue;
      if (id !== 'terrace' && ctx.open != null) continue; // 剖开看屋里时天台剪掉了

      const bars = id === 'terrace' && open2 ? floors.get(2)?.bars.terraceIn || L.OUTDOOR_BARS.terrace : L.OUTDOOR_BARS[id];
      items.push(...L.hangLayout(list, bars, { floorY: id === 'terrace' ? 6.4 : L.ROOF_FLOOR_Y, max: 1 }).map((x) => ({ ...x, spot: id })));
    }

    const sig = JSON.stringify([show, open2, items.map((x) => [x.kind, x.color, x.at])]);

    if (sig === outSig) return;

    outSig = sig;

    if (outCloths) { outdoor.remove(outCloths); outCloths.traverse((o) => { if (o.material) o.material.dispose(); }); outCloths = null; }

    if (show && items.length > 0) outCloths = rebuildCloths(outdoor, items, () => true);
  }

  function derive() {
    const now = ctx.hostNow(), real = ctx.realNow(), lau = snap?.bathroom?.laundry;
    derived = {
      machines: L.machinesOf(lau, now),
      bySpot: L.hangBySpot(lau),
      heat: L.stoveHeat(snap?.kitchen?.cooking, real),
      kettle: L.kettleHot(snap?.kitchen?.tea, real),
      bath: L.bathFx(snap?.bathroom, now),
      shredder: L.shredderState(snap?.trash, now),
      dehumid: L.dryingIn(L.hangBySpot(lau), ['rod1', 'rod2', 'rod3', 'rack'], now),
      bags: L.bagLayout(snap?.trash?.bags),
      hood: L.hoodOn(snap?.kitchen, real, snap?.realNow ?? null),
      dw: L.dishwasherState(snap?.kitchen?.dishwasher, real),
      fridge: L.fridgeAlerts(snap?.kitchen)
    };
  }

  /** 数据来了（或剖开的那层换了）。 */
  function update(s, c = {}) {
    snap = s; ctx = { ...ctx, ...c };
    derive();

    for (const f of floors.keys()) applyFloor(f);

    applyOutdoor();
    applyOutdoorBags();
  }

  // ── 每帧 ──
  let since = 0;
  const shake = (t, amp, k = 1) => amp * (Math.sin(t * 97 * k) + 0.5 * Math.sin(t * 61 * k + 1.3));
  const LED = { idle: '#3a3d40', run: '#4cd964', done: '#ffb340', sour: '#ff7a3a' };

  function tickMachine(m, dt, t, dryer) {
    const st = m.st || { state: 'idle' }, ph = m.base.z * 7;

    m.load.visible = st.state !== 'idle';

    if (st.state !== 'idle') m.load.material.color.set(({ sister: '#e8a06a', fish: '#7fb5d6', sanmei: '#c9b8e8' })[st.who] || '#d9c7ad');

    if (st.state === 'run') {
      let speed;

      if (dryer) speed = 5;
      else if (st.spin) speed = 30;
      else { m.flip += dt; if (m.flip > 6) { m.flip = 0; m.dir = -m.dir; } speed = 2.4 * m.dir * Math.min(1, Math.sin((m.flip / 6) * Math.PI) * 3); } // 洗：一会儿正转一会儿反转

      m.angle += speed * dt;
      const amp = dryer ? 0.0009 : st.spin ? 0.0045 : 0.0016;
      m.group.position.set(m.base.x + shake(t + ph, amp), m.base.y + Math.abs(shake(t + ph, amp * 0.4, 1.3)), m.base.z + shake(t + ph + 2.1, amp, 0.87));
      m.group.rotation.y = st.spin ? shake(t + ph, 0.004, 0.6) : 0;
      const blink = st.spin ? Math.sin(t * 12) > 0 : Math.sin(t * 3) > -0.3;
      m.led.material.color.set(blink ? LED.run : '#1f5a2a');
    } else {
      m.angle += (Math.round(m.angle / TAU) * TAU - m.angle) * Math.min(1, dt * 2); // 停下来：衣服落回底下
      m.group.position.copy(m.base); m.group.rotation.y = 0;
      m.led.material.color.set(st.state === 'done' ? (st.sour ? LED.sour : LED.done) : LED.idle);
    }

    if (m.axis === 'x') m.drumG.rotation.x = m.angle; else m.drumG.rotation.z = -m.angle;
  }

  function tick(dt, t, c = {}) {
    ctx = { ...ctx, ...c };
    since += dt;

    if (snap && since > 1) { // 每秒按此刻重算一遍（数据 30 秒才来一回，机器转完了要马上停）
      since = 0;
      const before = JSON.stringify([derived.machines, derived.heat.on, derived.kettle, derived.bath, derived.shredder.busy, derived.dehumid]);
      derive();

      if (JSON.stringify([derived.machines, derived.heat.on, derived.kettle, derived.bath, derived.shredder.busy, derived.dehumid]) !== before) { for (const f of floors.keys()) applyFloor(f); }
    }

    const lite = Boolean(ctx.lite), open = ctx.open;

    for (const [f, rec] of floors) {
      if (open !== f) continue; // 只动看得见的那层

      if (!lite) flyTick(rec.bagGroup, t);

      const rb = robots.get(f);

      if (rb && rb.m.group.parent) tickRobot(f, rb, dt, t);

      if (rec.cloths) for (const m of rec.cloths.children) m.rotation.x = Math.sin(t * 1.1 + m.userData.phase) * L.swayAmp(false, 0, f === 1 && rec.dhOn);

      if (f === 1) {
        rec.washers?.forEach((m) => tickMachine(m, dt, t, false));
        rec.dryers?.forEach((m) => tickMachine(m, dt, t, true));

        if (rec.dhLed) rec.dhLed.material.color.set(rec.dhOn ? '#4cd964' : '#3a3d40');

        rec.dhMist?.set(rec.dhOn); rec.dhMist?.tick(dt, t, lite);
        rec.flames.forEach((fg, i) => { fg.visible = derived.heat.on; if (fg.visible) { fg.scale.set(1, 0.8 + 0.35 * Math.abs(Math.sin(t * 13 + i * 2)) + 0.15 * Math.sin(t * 29 + i), 1); } });
        rec.potSteam.forEach((s) => { s.set(derived.heat.on); s.tick(dt, t, lite); });
        rec.kettleSteam?.set(derived.kettle); rec.kettleSteam?.tick(dt, t, lite);
        tickKitchenTech(rec, dt, t, lite);

        for (const fg of rec.fires) { const k = fg.userData.ph; fg.scale.set(1 + 0.06 * Math.sin(t * 7 + k), 0.85 + 0.2 * Math.abs(Math.sin(t * 5.3 + k)) + 0.08 * Math.sin(t * 17 + k * 2), 1 + 0.06 * Math.cos(t * 6 + k)); fg.rotation.y = 0.15 * Math.sin(t * 1.3 + k); }

        if (rec.hands) { const a = L.clockAngles(ctx.realNow()); rec.hands.h.rotation.z = -a.h; rec.hands.m.rotation.z = -a.m; rec.hands.s.rotation.z = -a.s; }

        if (rec.fridgeLed) rec.fridgeLed.material.color.setHSL(0.55, 0.8, 0.45 + 0.25 * Math.max(0, Math.sin((t / 7) * TAU)));

        if (rec.kBin) { rec.kBin.up += ((rec.kBin.want || 0) - rec.kBin.up) * Math.min(1, dt * 3); rec.kBin.lid.rotation.z = rec.kBin.up; }

        for (const m of rec.drips || []) { const u = m.userData, p = ((t * 0.9 + u.ph) % 1.5) / 1.5; m.position.set(u.x, u.top - (u.top - u.bottom) * Math.min(1, p * p * 2.2), u.z); m.visible = p < 0.7; } // 拖把滴水

        rec.shower1?.set(Boolean(derived.bath.shower1)); rec.shower1?.tick(dt, t);
        rec.shower1Steam?.set(Boolean(derived.bath.shower1)); rec.shower1Steam?.tick(dt, t, lite);
      }

      if (f === 2) {
        if (rec.rocker) {
          const w = snap?.where || {}, sat = ['fish', 'sister', 'sanmei'].some((who) => L.sittingOn(w[who], 'sisterRoom', /晃晃椅|摇椅/));
          rec.rocker.amp += ((sat ? 0.085 : 0) - rec.rocker.amp) * Math.min(1, dt * 0.8);
          rec.rocker.group.rotation.x = rec.rocker.amp * Math.sin(t * 1.7);
        }

        const tub = Boolean(derived.bath.tub), sh = Boolean(derived.bath.shower2);
        rec.tubSteam?.set(tub); rec.tubSteam?.tick(dt, t, lite);

        if (rec.ripple) { rec.ripple.visible = tub; if (tub) { const k = (t * 0.5) % 1; rec.ripple.material.opacity = 0.25 * (1 - k); rec.ripple.scale.set(0.6 + 0.4 * k, 0.6 + 0.4 * k, 1); } }

        rec.shower2?.set(sh); rec.shower2?.tick(dt, t);
        rec.shower2Steam?.set(sh); rec.shower2Steam?.tick(dt, t, lite);
      }

      if (f === 0 && rec.belts) {
        const w = snap?.where || {}, on = (re) => ['fish', 'sister', 'sanmei'].some((who) => L.sittingOn(w[who], 'fishroom', re));
        const t1 = FIXTURES.fishroom?.treadmill1?.at, t2 = FIXTURES.fishroom?.treadmill2?.at;

        for (const b of rec.belts) {
          const is2 = t1 && t2 && Math.hypot(b.at[0] - t2[0], b.at[2] - t2[1]) < Math.hypot(b.at[0] - t1[0], b.at[2] - t1[1]);
          const run = is2 ? on(/2号跑步机/) : on(/^(?!.*2号).*跑步机/);

          if (!run) continue;

          for (const s of b.stripes) { s.userData.z += dt * 1.8; if (s.userData.z > b.len / 2) s.userData.z -= b.len; s.position.z = s.userData.z; }
        }
      }
    }

    if (!lite && ctx.open == null) flyTick(outBags, t);

    { const rb = robots.get(4); if (rb) { rb.m.group.visible = ctx.open == null; if (rb.m.group.visible) tickRobot(4, rb, dt, t); } } // 灯室那台：外面看隔着玻璃

    // 外头的衣服随风晃
    if (outCloths) { const amp = L.swayAmp(true, ctx.wind); for (const m of outCloths.children) m.rotation.x = Math.sin(t * (1.2 + ctx.wind * 0.12) + m.userData.phase) * amp + Math.sin(t * 3.1 + m.userData.phase * 2) * amp * 0.25; }

    // 粉碎机
    const sh = shredder, busy = derived.shredder.busy;
    sh.open += ((busy ? 0.3 : 0) - sh.open) * Math.min(1, dt * 2);
    sh.hinge.rotation.z = -sh.open;
    sh.group.visible = ctx.open == null; // 剖开看屋里时院子里的机身被剪掉了，会动的这几样也收起来
    sh.body.position.set(busy ? shake(t, 0.004) : 0, busy ? Math.abs(shake(t, 0.002, 1.4)) : 0, busy ? shake(t + 1, 0.004, 0.8) : 0); // 转的时候盖子、刀辊跟着嗡嗡抖
    sh.grind.forEach((g, i) => { if (busy) g.rotation.z += dt * (i ? -9 : 9); });
    sh.led.material.color.set(busy ? (Math.sin(t * 6) > 0 ? '#4cd964' : '#1f5a2a') : '#6a5a2a');

    for (const b of sh.bits) {
      b.visible = busy && !lite;

      if (!b.visible) continue;

      const p = (t * 1.3 + b.userData.ph) % 1, a = b.userData.a;
      b.position.set(Math.cos(a) * 0.12 * p, sh.H - 0.1 + Math.sin(Math.PI * p) * 0.35, Math.sin(a) * 0.2 * p);
      b.rotation.set(t * 5 + a, t * 3, 0);
    }
  }

  return { group: root, skipPart, attachFloor, update, tick, shredder, robots, get derived() { return derived; }, floors };
}
