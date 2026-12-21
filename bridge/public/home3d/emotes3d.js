// 3D 家：她们头顶、手边冒的小东西（2026-12-19）：睡着冒 Z、唱歌冒音符、做饭冒热气油烟、洗碗刷牙冒泡泡、锻炼冒汗、
// 抱着冒爱心、下棋冒问号、想事情冒「…」、淋浴往下滴水……冒什么、多久冒一个照 acting.js 的 FX。
// 每人一小池精灵（POOL 个）反复用：页面打开时一次做好，之后每帧只改位置、大小、透明度，不新建东西。
import * as THREE from 'three';

const POOL = 9;
/** 每种小东西：画什么（字或形状）、颜色、多大（米）、活几秒。 */
const KINDS = Object.freeze({
  z: { glyph: 'Z', color: '#7fa8e0', size: 0.28, life: 2.6 },
  note: { glyph: '♪', alt: '♫', color: '#e0709a', size: 0.22, life: 2.2 },
  heart: { glyph: '♥', color: '#f06a8a', size: 0.2, life: 1.8 },
  q: { glyph: '?', color: '#f0b040', size: 0.26, life: 1.6 },
  dots: { glyph: '…', color: '#8a8f99', size: 0.28, life: 1.8 },
  spark: { glyph: '✦', color: '#ffd45a', size: 0.14, life: 1.1 },
  shine: { glyph: '✧', color: '#ffffff', size: 0.14, life: 0.9 },
  flash: { glyph: '✦', color: '#ffffff', size: 0.32, life: 0.45 },
  sweat: { shape: 'drop', color: '#8cc8f0', size: 0.12, life: 1 },
  drop: { shape: 'drop', color: '#6fb0e8', size: 0.07, life: 0.7 },
  steam: { shape: 'puff', color: '#f4f8fb', size: 0.2, life: 1.8 },
  smoke: { shape: 'puff', color: '#c9c4bd', size: 0.22, life: 1.5 },
  flour: { shape: 'puff', color: '#fff8ea', size: 0.1, life: 0.8 },
  bubble: { shape: 'ring', color: '#cfeaff', size: 0.07, life: 1.3 },
  chip: { shape: 'dot', color: '#7cc46a', size: 0.04, life: 0.5 },
  wind: { glyph: '~', color: '#cfe0f0', size: 0.18, life: 0.7 }
});


const TAU = Math.PI * 2;
const circle = (g, r) => { g.beginPath(); g.arc(0, 0, r, 0, TAU); };

/** 每种形状怎么画（画布 64×64，原点在中间）。 */
const PAINT = {
  glyph(g, k) {
    g.font = 'bold 46px "Segoe UI Symbol","Noto Sans Symbols","Microsoft YaHei",sans-serif';
    g.textAlign = 'center'; g.textBaseline = 'middle';
    g.lineWidth = 6; g.strokeStyle = 'rgba(30,34,44,0.55)'; g.strokeText(k.glyph, 0, 2);
    g.fillStyle = k.color; g.fillText(k.glyph, 0, 2);
  },
  puff(g, k) { // 卡通云朵：三个圆叠着，一圈淡描边（软团子贴在浅色墙前看不出来）
    const blobs = [[-9, 4, 15], [9, 3, 14], [0, -8, 16]];
    g.lineWidth = 5; g.strokeStyle = 'rgba(70,72,84,0.45)';
    for (const [x, y, r] of blobs) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.stroke(); }
    g.fillStyle = k.color;
    for (const [x, y, r] of blobs) { g.beginPath(); g.arc(x, y, r, 0, TAU); g.fill(); }
    g.fillStyle = 'rgba(255,255,255,0.55)'; g.beginPath(); g.arc(-4, -12, 6, 0, TAU); g.fill();
  },
  ring(g, k) {
    g.lineWidth = 5; g.strokeStyle = k.color; circle(g, 22); g.stroke();
    g.fillStyle = 'rgba(255,255,255,0.9)'; g.beginPath(); g.arc(-8, -8, 5, 0, TAU); g.fill();
  },
  drop(g, k) {
    g.fillStyle = k.color; g.strokeStyle = 'rgba(30,60,90,0.5)'; g.lineWidth = 3;
    g.beginPath(); g.moveTo(0, -26); g.bezierCurveTo(18, -2, 20, 24, 0, 24); g.bezierCurveTo(-20, 24, -18, -2, 0, -26); g.fill(); g.stroke();
  },
  dot(g, k) { g.fillStyle = k.color; circle(g, 22); g.fill(); }
};

function glyphTexture(k) {
  const c = document.createElement('canvas');
  c.width = c.height = 64;
  const g = c.getContext('2d');
  g.translate(32, 32);
  (k.glyph ? PAINT.glyph : PAINT[k.shape] || PAINT.dot)(g, k);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;

  return tex;
}

/** 从哪冒（相对她脚底，立牌平面里：x 往她右手、y 往上，单位是她的身高 h）。 */
const NEAR = 0.3; // 冒的东西比她往镜头那边靠多少（米）：跟立牌在一个面上会被头发挡住
const ANCHOR = Object.freeze({ head: [0.12, 1], hand: [0.27, 0.48], mouth: [0.06, 0.78], face: [-0.05, 0.8], body: [0, 0.4], feet: [0.15, 0.06], over: [0, 1.08] });

/**
 * 一颗冒出来后怎么走：p 是 0～1 的寿命进度，s 是这颗的随机数（-1～1），f 是淡入淡出（fadeIn × fadeOut）、fi 是淡入。
 * 写 o[0]=x 偏、o[1]=y 偏（米）、o[2]=大小倍数、o[3]=透明度（进来时已经是 1、1、f 的默认值）。
 */
const popHold = (p) => Math.min(1, p * 8) * (p > 0.8 ? (1 - p) * 5 : 1);
const MOVE = {
  z(p, s, o) { o[0] = p * 0.35 + Math.sin(p * 6) * 0.04; o[1] = p * 0.5; o[2] = 0.5 + p * 0.9; },
  note(p, s, o) { o[0] = s * 0.25 * p + Math.sin(p * 9 + s) * 0.06; o[1] = p * 0.55; o[2] = 0.8 + p * 0.4; },
  heart(p, s, o) { o[0] = s * 0.2 * p + Math.sin(p * 7) * 0.04; o[1] = p * 0.45; o[2] = 0.6 + Math.sin(p * Math.PI) * 0.6; },
  q(p, s, o) { o[1] = 0.06 + Math.min(p, 0.2) * 0.4; o[2] = p < 0.15 ? 0.5 + (p / 0.15) * 0.7 : 1.2 - (p - 0.15) * 0.25; o[3] = popHold(p); },
  spark(p, s, o) { o[0] = s * 0.12; o[1] = p * 0.12; o[2] = Math.sin(p * Math.PI) * 1.2; o[3] = Math.sin(p * Math.PI); },
  flash(p, s, o) { o[2] = 0.4 + p * 1.6; o[3] = 1 - p; },
  sweat(p, s, o) { o[0] = (0.12 + p * 0.12) * Math.sign(s || 1); o[1] = p * 0.1 - p * p * 0.35; },
  drop(p, s, o, fi) { o[0] = s * 0.18; o[1] = -p * p * 0.9; o[3] = fi * (1 - p * 0.6); }, // 往下掉
  steam(p, s, o, fi) { o[0] = s * 0.1 + Math.sin(p * 5 + s * 3) * 0.06; o[1] = p * 0.6; o[2] = 0.6 + p * 1.6; o[3] = fi * (1 - p) * 0.9; },
  flour(p, s, o, fi) { o[0] = s * 0.2 * p; o[1] = p * 0.12; o[2] = 0.6 + p * 1.2; o[3] = fi * (1 - p) * 0.8; },
  bubble(p, s, o) { o[0] = s * 0.16 * p + Math.sin(p * 10 + s * 4) * 0.03; o[1] = p * 0.4; o[2] = 0.7 + p * 0.5; },
  chip(p, s, o) { o[0] = s * 0.18 * p; o[1] = p * 0.12 - p * p * 0.3; },
  wind(p, s, o) { o[0] = -0.1 - p * 0.35; o[1] = Math.sin(p * 8) * 0.03; o[2] = 0.8 + p * 0.4; }
};
Object.assign(MOVE, { dots: MOVE.q, shine: MOVE.spark, smoke: MOVE.steam });

function drift(kind, p, s, o) {
  const fi = Math.min(1, p * 6);
  o[0] = 0; o[1] = 0; o[2] = 1; o[3] = fi * (1 - p);
  MOVE[kind]?.(p, s, o, fi);
}

/** 冒的位置、方向用的小随机数：固定种子，每回打开页面一样（只管好看，不管安全）。 */
function seeded(seed = 7) {
  let x = seed;

  return () => { x = (x * 1_103_515_245 + 12_345) % 2_147_483_648;

    return x / 2_147_483_648; };
}

/** 这一帧要不要冒新的：有得冒、她看得见、站定了。 */
const wants = (fx, fig, still) => Boolean(fx?.every > 0) && fig.visible && still !== false;

/** 每人一小池精灵（打开页面时做好）。 */
function makePool(group, map) {
  const out = [];

  for (let i = 0; i < POOL; i++) {
    const sp = new THREE.Sprite(new THREE.SpriteMaterial({ map, transparent: true, depthWrite: false, opacity: 0 }));
    sp.visible = false; sp.renderOrder = 3;
    sp.userData = { kind: '', age: 0, life: 1, s: 0, ax: 0, ay: 0, base: [0, 0, 0], h: 1 };
    group.add(sp);
    out.push(sp);
  }

  return out;
}

/** 一颗往前走一帧：到寿了、她看不见了就收。 */
function stepOne(sp, dt, { fig, camRight, side, light, tmp }) {
  const u = sp.userData;
  u.age += dt;
  const p = u.age / u.life;

  if (p >= 1 || !fig.visible) { sp.visible = false;

 return; }

  drift(u.kind, p, u.s, tmp);
  const x = u.ax + tmp[0] * side, k = KINDS[u.kind] || KINDS.spark;
  sp.position.set(u.base[0] + camRight.x * x - camRight.z * NEAR, u.base[1] + u.ay + tmp[1], u.base[2] + camRight.z * x + camRight.x * NEAR); // 往镜头这边挪一点，别被立牌挡住
  sp.scale.setScalar(k.size * tmp[2] * Math.max(0.6, u.h / 1.5));
  sp.material.opacity = Math.max(0, Math.min(1, tmp[3]));
  sp.material.color.setScalar(0.78 + 0.22 * light); // 夜里稍暗一点，不压得看不见
}

/**
 * 做一套：scene 加一组精灵；每帧 tick(who, fig, { fx, dt, camRight, h, side, still, light }) 推着冒、推着走。
 * fx：acting.FX 里那条（没有就只把这人还在飞的放完、不再冒新的）。h：她多高（米）。
 */
export function createEmotes(scene, people) {
  const group = new THREE.Group();
  group.name = 'emotes';
  scene.add(group);
  const tex = Object.fromEntries(Object.entries(KINDS).map(([k, v]) => [k, glyphTexture(v)]));
  const altNote = glyphTexture({ ...KINDS.note, glyph: KINDS.note.alt });
  const pools = Object.fromEntries(people.map((who) => [who, makePool(group, tex.spark)])), acc = Object.fromEntries(people.map((who) => [who, 0]));
  const tmp = [0, 0, 0, 0], rand = seeded();
  let flip = 0;

  function spawn(who, fig, { fx, h, side, low = 1 }) {
    const sp = pools[who].find((x) => !x.visible);

    if (!sp) return;

    const k = KINDS[fx.kind] || KINDS.spark, a = ANCHOR[fx.at] || ANCHOR.head, u = sp.userData;
    Object.assign(u, { kind: fx.kind, age: 0, life: k.life, s: rand() * 2 - 1, h, ax: a[0] * h * side + (fx.at === 'over' ? (rand() - 0.5) * 0.4 : 0), ay: a[1] * h * low }); // low：躺着从枕头那么高冒
    u.base[0] = fig.position.x; u.base[1] = fig.position.y; u.base[2] = fig.position.z;
    flip = 1 - flip;
    sp.material.map = fx.kind === 'note' && flip ? altNote : tex[fx.kind] || tex.spark;
    sp.material.needsUpdate = true;
    sp.visible = true;
  }

  /** 推一帧：先冒新的，再让这人还在飞的往前走。o：{ fx, dt, camRight, h, side = 1, still = true, light = 1 }。 */
  function tick(who, fig, o) {
    const { fx, dt } = o, side = o.side ?? 1, ctx = { fig, camRight: o.camRight, side, light: o.light ?? 1, tmp };
    const want = wants(fx, fig, o.still);
    acc[who] = want ? acc[who] + dt : 0;

    if (want && acc[who] >= fx.every) { acc[who] = 0; spawn(who, fig, { fx, h: o.h, side, low: o.low ?? 1 }); }

    for (const sp of pools[who]) if (sp.visible) stepOne(sp, dt, ctx);
  }

  /** 这人的全收起来（换层、出门、看不见了）。 */
  function clear(who) { for (const sp of pools[who]) sp.visible = false;

 acc[who] = 0; }

  return { group, tick, clear, kinds: Object.keys(KINDS) };
}
