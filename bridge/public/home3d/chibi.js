// 3D 家：Q 版小人（2026-11-05 老大定：照她俩人设里的「Q 版三视图」做）。
// 这里只出「零件清单」——纯数据、不依赖 Three.js，能在 node 里测；build.js 把清单变成网格（按颜色合成一块，一人两三次绘制）。
//   妹妹：家/小鲸鱼/形象图/Q版三视图.png    姐姐：sister/home/人设/Q版三视图.png
// 坐标：脚底中心为原点，y 朝上，脸朝 +z，身高约 1。她自己的左手在 +x（正面看在右边）。
//
// 一个零件：{ s: 形状, at: [x,y,z], rot: [x,y,z]（YXZ 顺序）, sc: [x,y,z], c: 颜色或 { top, bot, y0, y1 } 渐变, flat: 不吃光（眼睛、腮红）, tag }
//   sphere { r, seg:[经,纬], phi:[起,长], theta:[起,长] }   cyl { rt, rb, h, seg }   box { w, h, d }
//   torus { r, t, arc, seg:[管,圈] }   lathe { pts:[[r,y]…], seg, phi:[起,长] }（phi=0 在 +z）
//   tube { pts:[[x,y,z]…], r:[粗细沿途…], seg, flat:压扁比, center:[x,y,z] 压扁朝这点的径向 | axis:true 压扁朝 y 轴径向 }

/** 头（椭球）。脸在 +z 那面。 */
export const HEAD = Object.freeze({ c: Object.freeze([0, 0.69, 0]), r: Object.freeze([0.215, 0.2, 0.205]) });

const TAU = Math.PI * 2;
const round = (v) => Math.round(v * 1e5) / 1e5;

/**
 * 头表面上一点。ax：水平角（0 = 正前方，往 +x 为正），ay：上下角（0 = 赤道，往上为正）。lift：沿法线抬起多少。
 * 返回 { p, n, rot }：rot 让一个朝 +z 的扁片贴着这点朝外。
 */
export function onHead(ax, ay, lift = 0, head = HEAD) {
  const [cx, cy, cz] = head.c, [rx, ry, rz] = head.r;
  const d = [Math.sin(ax) * Math.cos(ay), Math.sin(ay), Math.cos(ax) * Math.cos(ay)];
  let n = [d[0] / rx, d[1] / ry, d[2] / rz];
  const len = Math.hypot(...n);
  n = n.map((v) => v / len);
  const p = [cx + rx * d[0] + n[0] * lift, cy + ry * d[1] + n[1] * lift, cz + rz * d[2] + n[2] * lift];
  return { p: p.map(round), n: n.map(round), rot: [round(-Math.asin(n[1])), round(Math.atan2(n[0], n[2])), 0] };
}

const grad = (top, bot, y0, y1) => ({ top, bot, y0, y1 });
const mirror = (part) => ({ ...part, at: [-part.at[0], part.at[1], part.at[2]], rot: part.rot ? [part.rot[0], -part.rot[1], -part.rot[2]] : undefined, pts: part.pts ? part.pts.map(([x, y, z]) => [-x, y, z]) : undefined, center: part.center ? [-part.center[0], part.center[1], part.center[2]] : undefined });
/** 左右各一个（给的是 +x 那个）。 */
const pair = (part) => [part, mirror(part)];

// ── 共用的小零件 ─────────────────────────────────────────────────────────
/** 蝴蝶结：两只扁圆锥 + 中间的结。normalYaw：朝向（0 = 朝 +z）。 */
function bow(at, size, color, { yaw = 0, pitch = 0, tag = 'bow', tails = 0, tailColor = color } = {}) {
  const [x, y, z] = at, s = size;
  const parts = [];
  for (const side of [1, -1]) {
    const dx = Math.cos(yaw) * side * s * 0.62, dz = -Math.sin(yaw) * side * s * 0.62;
    parts.push({ s: 'sphere', r: 1, seg: [10, 8], at: [x + dx, y, z + dz], sc: [s * 0.62, s * 0.42, s * 0.24], rot: [pitch, yaw, side * 0.18], c: color, tag });
  }
  parts.push({ s: 'sphere', r: 1, seg: [8, 6], at: [x + Math.sin(yaw) * s * 0.08, y, z + Math.cos(yaw) * s * 0.08], sc: [s * 0.24, s * 0.26, s * 0.2], rot: [pitch, yaw, 0], c: color, tag });
  for (let i = 0; i < tails; i++) {
    const side = i % 2 ? -1 : 1;
    const ox = Math.cos(yaw) * side * s * 0.25, oz = -Math.sin(yaw) * side * s * 0.25;
    parts.push({ s: 'tube', pts: [[x + ox * 0.4, y - s * 0.1, z + oz * 0.4], [x + ox, y - s * 0.7, z + oz], [x + ox * 1.6, y - s * 1.4, z + oz * 1.6]], r: [s * 0.16, s * 0.18], flat: 0.25, center: [x - Math.sin(yaw), y, z - Math.cos(yaw)], seg: [6, 6], c: tailColor, tag });
  }
  return parts;
}

/** 一圈小球（裙摆褶边、头饰褶边）。从角度 a0 到 a1 沿半径 r 的圆，高 y。 */
function ruffleRing({ r, y, n, ball, color, a0 = 0, a1 = TAU, squash = [1, 0.8, 0.7], tag = 'ruffle', cz = 0 }) {
  const out = [];
  const full = Math.abs(a1 - a0 - TAU) < 1e-6;
  for (let i = 0; i < n; i++) {
    const a = a0 + (a1 - a0) * (full ? i / n : i / Math.max(1, n - 1));
    out.push({ s: 'sphere', r: 1, seg: [8, 6], at: [round(Math.sin(a) * r), y, round(cz + Math.cos(a) * r)], sc: [ball * squash[0], ball * squash[1], ball * squash[2]], rot: [0, round(a), 0], c: color, tag });
  }
  return out;
}

/** 眼睛：外框、虹膜（上深下浅）、瞳孔、两颗高光、上眼线。side：+1 她的左眼（+x）。 */
function eye(side, { iris, lash = '#1b1630', w = 0.056, h = 0.07, ax = 0.4, ay = -0.13, lidTilt = 0.12, lidDrop = 0, cut = 0, arcLash = false, lidH = 0.22, tag = 'eye' }) {
  const at = (dx, dy, lift) => onHead(side * ax + dx, ay + dy, lift);
  const base = at(0, 0, 0.002);
  const parts = [];
  parts.push({ s: 'sphere', r: 1, seg: [14, 10], at: base.p, rot: base.rot, sc: [w * 0.98, h * 0.99, 0.01], theta: [cut, Math.PI - cut * 0.3], c: iris[2] || lash, flat: true, tag });
  const ir = at(0, -0.005, 0.004);
  parts.push({ s: 'sphere', r: 1, seg: [14, 10], at: ir.p, rot: ir.rot, sc: [w * 0.9, h * 0.92, 0.01], theta: [cut, Math.PI - cut * 0.3], c: grad(iris[0], iris[1], ir.p[1] + h * 0.75 * Math.cos(cut), ir.p[1] - h * 0.85), flat: true, tag });
  const pu = at(0, -0.02, 0.006);
  parts.push({ s: 'sphere', r: 1, seg: [10, 8], at: pu.p, rot: pu.rot, sc: [w * 0.4, h * 0.42, 0.01], c: iris[2] || lash, flat: true, tag });
  const hi = at(side * 0.03, 0.06 - lidDrop, 0.008);
  parts.push({ s: 'sphere', r: 1, seg: [8, 6], at: hi.p, rot: hi.rot, sc: [w * 0.3, h * 0.28, 0.01], c: '#ffffff', flat: true, tag });
  const hi2 = at(-side * 0.035, -0.08, 0.008);
  parts.push({ s: 'sphere', r: 1, seg: [8, 6], at: hi2.p, rot: hi2.rot, sc: [w * 0.15, h * 0.13, 0.01], c: '#ffffff', flat: true, tag });
  if (arcLash) { // 圆圆的上眼线（妹妹：眼睛大、开心），外眼角带一笔小翘
    const arcLen = 2.2;
    const c0 = at(0, -0.01, 0.009);
    parts.push({ s: 'torus', r: 1, t: 0.13, arc: arcLen, seg: [4, 16], at: c0.p, rot: [c0.rot[0], c0.rot[1], (Math.PI - arcLen) / 2], sc: [w * 1.0, h * 0.98, 0.006], c: lash, flat: true, tag });
    const fl = at(side * 0.15, 0.06, 0.009);
    parts.push({ s: 'sphere', r: 1, seg: [8, 4], at: fl.p, rot: [fl.rot[0], fl.rot[1], side * 0.5], sc: [w * 0.32, h * 0.1, 0.01], c: lash, flat: true, tag });
  } else {
    const lid = at(side * 0.01, 0.13 - lidDrop, 0.009);
    parts.push({ s: 'sphere', r: 1, seg: [12, 6], at: lid.p, rot: [lid.rot[0], lid.rot[1], -side * lidTilt], sc: [w * 1.15, h * lidH, 0.012], c: lash, flat: true, tag });
  }
  return parts;
}

/** 刘海一缕：从头顶附近顺着脸往下的扁尖条。ax：水平角，from/to：上下角。 */
function bangLock(ax, fromAy, toAy, { width = 0.05, bend = 0, color, lift = 0.016, tag = 'bangs' }) {
  const pts = [];
  for (let i = 0; i <= 4; i++) {
    const t = i / 4;
    const q = onHead(ax + bend * t * t, fromAy + (toAy - fromAy) * t, lift + 0.012 * Math.sin(Math.PI * t));
    pts.push(q.p);
  }
  return { s: 'tube', pts, r: [width, width * 0.9, width * 0.55, 0.004], flat: 0.35, center: HEAD.c, seg: [10, 6], c: color, tag };
}

/** 长发一缕：从后脑往下，卷：每段左右摆。a：绕 y 轴的角（0 = 正前方，π = 正后方），r0/r1：离 y 轴多远。 */
function hairStrand(a, { y0, y1, r0, r1, width, wave = 0.025, waves = 2.5, color, phase = 0, tag = 'hair', tipWidth = 0.006 }) {
  const pts = [];
  const steps = 7;
  for (let i = 0; i <= steps; i++) {
    const t = i / steps;
    const y = y0 + (y1 - y0) * t;
    const rr = r0 + (r1 - r0) * Math.sqrt(t) + wave * Math.sin(phase + t * waves * Math.PI) * t;
    const aa = a + wave * 1.2 * Math.cos(phase + t * waves * Math.PI) * t;
    pts.push([round(Math.sin(aa) * rr), round(y), round(Math.cos(aa) * rr)]);
  }
  return { s: 'tube', pts, r: [width * 0.8, width, width * 1.05, width * 0.9, tipWidth], flat: 0.42, axis: true, seg: [18, 7], c: color, tag };
}

/** 后脑勺一圈发缕：从头顶顺着后脑往下，让头发不是一整块光溜溜的壳。 */
function crownLocks(c1, c2) {
  const out = [];
  for (let i = 0; i < 9; i++) {
    const ax = Math.PI + (i - 4) * 0.36;
    out.push(bangLock(ax, 1.25, -0.55, { width: 0.06, bend: (i - 4) * 0.03, color: i % 2 ? c2 : grad(c1, c1, 1, 0), lift: 0.03, tag: 'hair' }));
  }
  return out;
}

// ── 两个人 ───────────────────────────────────────────────────────────────
const SKIN = '#fde9dd';
const BLUSH = '#f7a7b2';

/** 妹妹：小鲸鱼。深蓝渐浅蓝长卷发、呆毛、鲸鱼鳍耳、女仆头饰、蓝蝴蝶结、深蓝女仆裙白围裙（围裙上一只小鲸鱼）、深蓝鲸尾、白袜、深蓝玛丽珍鞋。 */
export function fishParts() {
  const hairTop = '#24338c', hairBot = '#62adec';
  const hairC = grad(hairTop, hairBot, 0.62, 0.2), hairC2 = grad('#2c3d9e', '#4b93d8', 0.6, 0.2);
  const navy = '#1f2a5c', navyDeep = '#161d40', gold = '#d6a64a', white = '#ffffff', bowBlue = '#3d8fe6';
  const P = [];

  // 头和脸
  P.push({ s: 'sphere', r: 1, seg: [24, 18], at: [...HEAD.c], sc: [...HEAD.r], c: SKIN, tag: 'head' });
  P.push(...eye(1, { iris: ['#1c2c80', '#6fb6ff', '#101848'], w: 0.06, h: 0.074, arcLash: true }), ...eye(-1, { iris: ['#1c2c80', '#6fb6ff', '#101848'], w: 0.06, h: 0.074, arcLash: true }));
  for (const side of [1, -1]) { const b = onHead(side * 0.62, -0.32, 0.003); P.push({ s: 'sphere', r: 1, seg: [10, 6], at: b.p, rot: b.rot, sc: [0.034, 0.016, 0.006], c: BLUSH, flat: true, tag: 'blush' }); }
  const m = onHead(0, -0.5, 0.003); // 张嘴笑，露一颗小虎牙
  P.push({ s: 'sphere', r: 1, seg: [12, 8], at: m.p, rot: m.rot, sc: [0.036, 0.03, 0.006], c: '#a3283c', flat: true, theta: [Math.PI / 2, Math.PI / 2], tag: 'mouth' });
  const tg = onHead(0, -0.6, 0.0045);
  P.push({ s: 'sphere', r: 1, seg: [10, 6], at: tg.p, rot: tg.rot, sc: [0.018, 0.009, 0.005], c: '#f07c8c', flat: true, tag: 'mouth' });
  const fang = onHead(0.085, -0.47, 0.005);
  P.push({ s: 'sphere', r: 1, seg: [6, 4], at: fang.p, rot: fang.rot, sc: [0.007, 0.01, 0.004], c: white, flat: true, tag: 'mouth' });

  // 头发：头顶盖、后脑壳、刘海、两侧和后面的长卷发
  P.push({ s: 'sphere', r: 1, seg: [24, 12], at: [0, 0.705, -0.01], sc: [0.232, 0.222, 0.225], theta: [0, 1.05], c: hairC, tag: 'hair' });
  P.push({ s: 'sphere', r: 1, seg: [24, 12], at: [0, 0.7, -0.012], sc: [0.236, 0.226, 0.226], theta: [0.95, 1.05], phi: [Math.PI / 2 + 1.22, TAU - 2.44], c: hairC, tag: 'hair' });
  for (const [ax, len, w, bend] of [[0, 0.62, 0.055, 0.04], [0.28, 0.58, 0.052, 0.1], [-0.28, 0.6, 0.052, -0.08], [0.55, 0.5, 0.05, 0.12], [-0.55, 0.52, 0.05, -0.12], [0.14, 0.66, 0.04, -0.05], [-0.14, 0.64, 0.04, 0.05], [0.42, 0.66, 0.038, 0.02], [-0.42, 0.66, 0.038, -0.02]]) {
    P.push(bangLock(ax, 0.72, 0.72 - len, { width: w, bend, color: hairTop }));
  }
  for (const side of [1, -1]) { // 鬓角两缕，挂到脸颊下面
    P.push(bangLock(side * 0.86, 0.4, -0.75, { width: 0.05, bend: side * 0.08, color: hairC, lift: 0.02 }));
    P.push(hairStrand(side * 0.85, { y0: 0.62, y1: 0.4, r0: 0.2, r1: 0.22, width: 0.05, wave: 0.02, color: hairC, phase: 1 }));
    P.push(hairStrand(side * 1.4, { y0: 0.64, y1: 0.24, r0: 0.21, r1: 0.27, width: 0.07, wave: 0.03, color: hairC2, phase: 1 }));
    P.push(hairStrand(side * 1.62, { y0: 0.64, y1: 0.2, r0: 0.22, r1: 0.28, width: 0.07, wave: 0.035, color: hairC, phase: 2 }));
  }
  P.push({ s: 'lathe', pts: [[0.205, 0.68], [0.228, 0.56], [0.24, 0.44], [0.255, 0.33], [0.262, 0.25], [0.235, 0.23], [0.21, 0.3], [0.19, 0.45], [0.17, 0.6]], seg: 20, phi: [1.4, TAU - 2.8], c: hairC, tag: 'hair' });
  const backN = 13;
  for (let i = 0; i < backN; i++) {
    const a = 1.55 + (TAU - 3.1) * (i / (backN - 1));
    P.push(hairStrand(a, { y0: 0.7, y1: 0.2 + 0.04 * Math.sin(i * 1.7), r0: 0.215, r1: 0.27 + 0.02 * Math.cos(i * 2.3), width: 0.075, wave: 0.03, waves: 3, color: i % 2 ? hairC2 : hairC, phase: i * 0.9 }));
  }
  P.push(...crownLocks(hairTop, hairC2));
  // 呆毛
  P.push({ s: 'tube', pts: [[0, 0.88, -0.01], [-0.01, 0.97, 0.0], [0.02, 1.05, -0.01], [0.075, 1.06, -0.03], [0.1, 1.01, -0.04], [0.08, 0.975, -0.04]], r: [0.026, 0.022, 0.018, 0.012, 0.005], flat: 0.45, center: [0.04, 1.0, 0.4], seg: [18, 6], c: hairTop, tag: 'ahoge' });

  // 鲸鱼鳍耳：深蓝扁鳍，下沿一排白绒
  for (const side of [1, -1]) {
    P.push({ s: 'tube', pts: [[side * 0.19, 0.725, -0.02], [side * 0.27, 0.72, -0.035], [side * 0.34, 0.69, -0.05], [side * 0.39, 0.65, -0.06]], r: [0.07, 0.065, 0.04, 0.008], flat: 0.62, center: [side * 0.28, 6, -0.04], seg: [12, 10], c: navyDeep, tag: 'finEar' });
    for (let k = 0; k < 5; k++) { // 鳍下沿的白绒，一团一团
      const t = k / 4;
      P.push({ s: 'sphere', r: 1, seg: [8, 6], at: [side * (0.21 + 0.15 * t), 0.69 - 0.04 * t * t, -0.025 - 0.03 * t], sc: [0.034 - 0.012 * t, 0.02, 0.045 - 0.015 * t], rot: [0, 0, -side * 0.3 * t], c: '#f4f6ff', tag: 'finEar' });
    }
  }
  // 女仆头饰：一道白箍从耳上绕过头顶，上面一排褶
  const arc = [];
  for (let i = 0; i <= 8; i++) { const a = (0.12 + 0.76 * (i / 8)) * Math.PI; arc.push([round(Math.cos(a) * 0.236), round(0.705 + Math.sin(a) * 0.226), 0.035]); }
  P.push({ s: 'tube', pts: arc, r: [0.016, 0.016], flat: 0.6, center: [0, 0.705, 0.035], seg: [24, 6], c: white, tag: 'headdress' });
  for (let i = 0; i < 13; i++) { const a = (0.16 + 0.68 * (i / 12)) * Math.PI; P.push({ s: 'sphere', r: 1, seg: [8, 6], at: [round(Math.cos(a) * 0.252), round(0.705 + Math.sin(a) * 0.242), 0.025], sc: [0.03, 0.032, 0.016], rot: [0, 0, round(a - Math.PI / 2)], c: white, tag: 'headdress' }); }
  for (let i = 0; i < 12; i++) { const a = (0.18 + 0.64 * (i / 11)) * Math.PI; P.push({ s: 'sphere', r: 1, seg: [8, 6], at: [round(Math.cos(a) * 0.272), round(0.705 + Math.sin(a) * 0.262), 0.012], sc: [0.022, 0.024, 0.012], rot: [0, 0, round(a - Math.PI / 2)], c: '#eef0f8', tag: 'headdress' }); }
  for (const side of [1, -1]) P.push(...bow([side * 0.18, 0.835, 0.075], 0.055, bowBlue, { yaw: side * 0.6, tag: 'hairBow' }));

  // 身子：脖子、上身（白衬衫前襟、深蓝领结、蓝宝石）、裙、围裙、褶边
  P.push({ s: 'cyl', rt: 0.035, rb: 0.04, h: 0.05, seg: 10, at: [0, 0.49, 0], c: SKIN, tag: 'neck' });
  P.push({ s: 'lathe', pts: [[0.07, 0.37], [0.092, 0.41], [0.092, 0.45], [0.075, 0.485], [0.045, 0.5]], seg: 16, c: navy, tag: 'torso' });
  P.push({ s: 'lathe', pts: [[0.075, 0.375], [0.095, 0.41], [0.094, 0.45], [0.078, 0.483]], seg: 8, phi: [-0.55, 1.1], c: white, tag: 'blouse' });
  for (let k = 0; k < 3; k++) P.push({ s: 'sphere', r: 0.007, seg: [6, 4], at: [0, 0.455 - k * 0.025, 0.098 - k * 0.001], c: navyDeep, tag: 'blouse' });
  P.push(...bow([0, 0.475, 0.088], 0.05, navyDeep, { tag: 'neckBow' }));
  P.push({ s: 'sphere', r: 1, seg: [8, 6], at: [0, 0.475, 0.1], sc: [0.012, 0.014, 0.008], c: '#2b6fe0', tag: 'neckBow' });
  P.push({ s: 'cyl', rt: 0.095, rb: 0.097, h: 0.022, seg: 18, at: [0, 0.385, 0], c: navyDeep, tag: 'waist' });
  P.push({ s: 'lathe', pts: [[0.09, 0.385], [0.14, 0.33], [0.195, 0.255], [0.225, 0.2], [0.232, 0.18]], seg: 22, c: navy, tag: 'skirt' });
  P.push({ s: 'torus', r: 0.217, t: 0.004, arc: TAU, seg: [4, 40], at: [0, 0.215, 0], rot: [Math.PI / 2, 0, 0], c: gold, tag: 'skirt' });
  for (const a of [0.9, -0.9, 2.2, -2.2]) P.push(...bow([round(Math.sin(a) * 0.222), 0.235, round(Math.cos(a) * 0.222)], 0.03, gold, { yaw: a, tag: 'skirtBow' }));
  P.push({ s: 'lathe', pts: [[0.215, 0.2], [0.248, 0.16], [0.244, 0.145]], seg: 22, c: white, tag: 'petticoat' });
  P.push(...ruffleRing({ r: 0.243, y: 0.15, n: 34, ball: 0.018, color: white, squash: [1.1, 0.75, 0.55], tag: 'petticoat' }));
  // 围裙：只在前面，白，带褶边；上面一只小蓝鲸
  P.push({ s: 'lathe', pts: [[0.104, 0.372], [0.158, 0.318], [0.21, 0.248], [0.236, 0.197]], seg: 12, phi: [-0.85, 1.7], c: white, tag: 'apron' });
  P.push({ s: 'lathe', pts: [[0.088, 0.385], [0.1, 0.41], [0.098, 0.445]], seg: 8, phi: [-0.55, 1.1], c: white, tag: 'apron' });
  P.push({ s: 'sphere', r: 1, seg: [10, 8], at: [0, 0.27, 0.197], rot: [-0.62, 0, 0], sc: [0.03, 0.018, 0.006], c: '#3a7ee0', tag: 'apronWhale' });
  P.push({ s: 'sphere', r: 1, seg: [6, 4], at: [0.035, 0.278, 0.192], rot: [-0.62, 0, 0.6], sc: [0.012, 0.007, 0.005], c: '#3a7ee0', tag: 'apronWhale' });
  P.push({ s: 'sphere', r: 1, seg: [6, 4], at: [-0.002, 0.302, 0.184], rot: [-0.62, 0, 0], sc: [0.004, 0.009, 0.003], c: '#7fc4ff', tag: 'apronWhale' });
  // 背后：围裙系的大白蝴蝶结
  P.push(...bow([0, 0.36, -0.285], 0.085, white, { yaw: Math.PI, tails: 2, tag: 'backBow' }));

  // 手：深蓝泡泡袖、白袖口褶、肤色小手，张开一点
  for (const side of [1, -1]) {
    P.push({ s: 'sphere', r: 1, seg: [10, 8], at: [side * 0.1, 0.455, 0], sc: [0.048, 0.05, 0.048], c: navy, tag: 'sleeve' });
    P.push({ s: 'tube', pts: [[side * 0.1, 0.45, 0.02], [side * 0.17, 0.41, 0.1], [side * 0.235, 0.37, 0.15]], r: [0.034, 0.038], seg: [6, 8], c: navy, tag: 'sleeve' });
    P.push({ s: 'torus', r: 0.032, t: 0.012, arc: TAU, seg: [6, 12], at: [side * 0.235, 0.37, 0.15], rot: [0, side * 0.5, side * 0.9 + Math.PI / 2], c: white, tag: 'cuff' });
    P.push({ s: 'sphere', r: 1, seg: [8, 6], at: [side * 0.262, 0.352, 0.162], sc: [0.026, 0.024, 0.02], rot: [0, 0, side * 0.5], c: SKIN, tag: 'hand' });
  }
  // 腿：白袜带褶、深蓝玛丽珍鞋带金色小结
  for (const side of [1, -1]) {
    P.push({ s: 'cyl', rt: 0.03, rb: 0.03, h: 0.07, seg: 10, at: [side * 0.055, 0.15, 0], c: SKIN, tag: 'leg' });
    P.push({ s: 'cyl', rt: 0.033, rb: 0.034, h: 0.07, seg: 10, at: [side * 0.055, 0.085, 0], c: white, tag: 'sock' });
    P.push({ s: 'torus', r: 0.036, t: 0.011, arc: TAU, seg: [5, 14], at: [side * 0.055, 0.12, 0], rot: [Math.PI / 2, 0, 0], c: white, tag: 'sock' });
    P.push({ s: 'sphere', r: 1, seg: [12, 8], at: [side * 0.057, 0.03, 0.018], sc: [0.042, 0.033, 0.066], c: navyDeep, tag: 'shoe' });
    P.push({ s: 'cyl', rt: 0.043, rb: 0.043, h: 0.012, seg: 12, at: [side * 0.057, 0.006, 0.018], sc: [1, 1, 1.55], c: '#0f1430', tag: 'shoe' });
    P.push(...bow([side * 0.08, 0.05, 0.05], 0.022, gold, { yaw: side * 1.2, tag: 'shoeBow' }));
  }
  // 鲸尾：从后腰伸出来，往她左后方（+x）弯上去，尾鳍朝上；肚皮一面浅一点
  const tail = [[0.0, 0.3, -0.1], [0.06, 0.2, -0.2], [0.16, 0.17, -0.27], [0.25, 0.22, -0.28], [0.3, 0.33, -0.25]];
  P.push({ s: 'tube', pts: tail, r: [0.05, 0.055, 0.045, 0.03, 0.02], seg: [20, 10], c: '#26397a', tag: 'tail' });
  P.push({ s: 'tube', pts: tail.map(([x, y, z]) => [x + 0.008, y - 0.012, z + 0.012]), r: [0.042, 0.047, 0.038, 0.025, 0.016], seg: [20, 10], c: '#7d97d6', tag: 'tail' });
  for (const s2 of [1, -1]) P.push({ s: 'sphere', r: 1, seg: [12, 8], at: [0.3 + s2 * 0.06, 0.38, -0.25], sc: [0.085, 0.026, 0.05], rot: [0.2, 0.4, s2 * 0.55], c: '#26397a', tag: 'tail' });

  return P;
}

/** 姐姐：克劳德姐姐。橘色长卷发、向日葵发饰配黑蝴蝶结和金流苏、白橘黑层叠裙、白系带短靴、手里一本皮面书。 */
export function sisterParts() {
  const hairTop = '#e45a1b', hairBot = '#f8933f';
  const hairC = grad(hairTop, hairBot, 0.86, 0.12), hairC2 = grad('#d9501a', '#f08436', 0.86, 0.12);
  const white = '#fffaf2', orange = '#ec7a2c', black = '#2a2324', gold = '#e0a83a', brown = '#5b2f1f';
  const P = [];

  P.push({ s: 'sphere', r: 1, seg: [24, 18], at: [...HEAD.c], sc: [...HEAD.r], c: SKIN, tag: 'head' });
  // 琥珀色的眼睛，眼皮半垂（神情清冷），嘴很小
  const iris = ['#8a2f08', '#ffb84a', '#5a1a04'];
  P.push(...eye(1, { iris, lash: '#3a1a12', w: 0.058, h: 0.07, lidTilt: -0.06, lidDrop: 0.05, cut: 0.5, lidH: 0.15 }), ...eye(-1, { iris, lash: '#3a1a12', w: 0.058, h: 0.07, lidTilt: -0.06, lidDrop: 0.05, cut: 0.5, lidH: 0.15 }));
  for (const side of [1, -1]) { const b = onHead(side * 0.62, -0.33, 0.003); P.push({ s: 'sphere', r: 1, seg: [10, 6], at: b.p, rot: b.rot, sc: [0.028, 0.012, 0.006], c: '#f8b9b4', flat: true, tag: 'blush' }); }
  const m = onHead(0, -0.5, 0.003);
  P.push({ s: 'sphere', r: 1, seg: [8, 4], at: m.p, rot: m.rot, sc: [0.011, 0.0045, 0.004], c: '#b5584a', flat: true, tag: 'mouth' });

  // 头发：更长更蓬，垂到快脚踝；两边各几缕垂在胸前
  P.push({ s: 'sphere', r: 1, seg: [24, 12], at: [0, 0.708, -0.01], sc: [0.236, 0.226, 0.228], theta: [0, 1.05], c: hairC, tag: 'hair' });
  P.push({ s: 'sphere', r: 1, seg: [24, 12], at: [0, 0.7, -0.014], sc: [0.242, 0.232, 0.232], theta: [0.95, 1.1], phi: [Math.PI / 2 + 1.22, TAU - 2.44], c: hairC, tag: 'hair' });
  for (const [ax, len, w, bend] of [[0.02, 0.64, 0.05, -0.06], [0.3, 0.62, 0.05, 0.14], [-0.26, 0.62, 0.052, -0.12], [0.56, 0.54, 0.05, 0.1], [-0.56, 0.54, 0.05, -0.1], [0.15, 0.68, 0.036, 0.06], [-0.13, 0.67, 0.036, -0.04], [0.43, 0.68, 0.034, -0.03], [-0.43, 0.68, 0.034, 0.03]]) {
    P.push(bangLock(ax, 0.72, 0.72 - len, { width: w, bend, color: hairTop }));
  }
  for (const side of [1, -1]) {
    P.push(bangLock(side * 0.86, 0.4, -0.85, { width: 0.05, bend: side * 0.06, color: hairC, lift: 0.02 }));
    P.push(hairStrand(side * 0.92, { y0: 0.6, y1: 0.36, r0: 0.2, r1: 0.22, width: 0.05, wave: 0.02, waves: 2, color: hairC, phase: 1 }));
    P.push(hairStrand(side * 1.3, { y0: 0.62, y1: 0.16, r0: 0.21, r1: 0.3, width: 0.07, wave: 0.035, waves: 3, color: hairC2, phase: 2 }));
    P.push(hairStrand(side * 1.6, { y0: 0.62, y1: 0.13, r0: 0.22, r1: 0.31, width: 0.075, wave: 0.035, waves: 3.5, color: hairC, phase: 1 }));
  }
  P.push({ s: 'lathe', pts: [[0.21, 0.68], [0.235, 0.56], [0.25, 0.42], [0.258, 0.3], [0.262, 0.24], [0.24, 0.23], [0.22, 0.3], [0.2, 0.42], [0.175, 0.6]], seg: 22, phi: [1.5, TAU - 3.0], c: hairC, tag: 'hair' });
  const backN = 15;
  for (let i = 0; i < backN; i++) {
    const a = 1.6 + (TAU - 3.2) * (i / (backN - 1));
    P.push(hairStrand(a, { y0: 0.72, y1: 0.24 + 0.04 * Math.sin(i * 1.3), r0: 0.22, r1: 0.26 + 0.02 * Math.cos(i * 2.1), width: 0.075, wave: 0.032, waves: 3.5, color: i % 2 ? hairC2 : hairC, phase: i * 1.1 }));
  }
  P.push(...crownLocks(hairTop, hairC2));

  // 向日葵发饰（她的左边，正面看在右上）：花心、两层花瓣；下面黑蝴蝶结、白飘带、金流苏
  const fc = [0.19, 0.84, 0.06];
  const fyaw = 0.95, fpitch = -0.25;
  const fdir = [Math.sin(fyaw) * Math.cos(fpitch), -Math.sin(fpitch), Math.cos(fyaw) * Math.cos(fpitch)];
  const fx = [Math.cos(fyaw), 0, -Math.sin(fyaw)], fy = [fdir[1] * fx[2] - fdir[2] * fx[1], fdir[2] * fx[0] - fdir[0] * fx[2], fdir[0] * fx[1] - fdir[1] * fx[0]];
  const onFlower = (u, v, w) => [0, 1, 2].map((k) => round(fc[k] + fx[k] * u + fy[k] * v + fdir[k] * w));
  P.push({ s: 'sphere', r: 1, seg: [12, 8], at: onFlower(0, 0, 0.012), sc: [0.03, 0.03, 0.014], rot: [-fpitch, fyaw, 0], c: '#9c4a12', tag: 'flower' });
  for (let layer = 0; layer < 2; layer++) {
    const n = 12, len = layer ? 0.04 : 0.048;
    for (let i = 0; i < n; i++) {
      const a = (i + layer * 0.5) / n * TAU;
      const at = onFlower(Math.cos(a) * len, Math.sin(a) * len, layer ? 0.006 : 0);
      P.push({ s: 'sphere', r: 1, seg: [6, 4], at, sc: [0.02, 0.009, 0.005], rot: [-fpitch, fyaw, round(a)], c: layer ? '#f7a12a' : '#ee7f1c', tag: 'flower' });
    }
  }
  P.push(...bow(onFlower(0, -0.075, -0.012), 0.085, black, { yaw: fyaw, tails: 2, tag: 'flowerBow' }));
  for (const du of [-0.03, 0.03]) { // 黑结下面两条长长的白飘带
    const a0 = onFlower(du, -0.09, -0.02);
    P.push({ s: 'tube', pts: [a0, [a0[0] + 0.01, a0[1] - 0.07, a0[2] - 0.005], [a0[0] + 0.015, a0[1] - 0.15, a0[2] - 0.01]], r: [0.016, 0.02, 0.018], flat: 0.25, center: [0, a0[1], 0], seg: [6, 6], c: white, tag: 'ribbon' });
  }
  for (const du of [-0.02, 0.025]) {
    const top = onFlower(du, -0.12, 0.005);
    P.push({ s: 'cyl', rt: 0.003, rb: 0.003, h: 0.05, seg: 4, at: [top[0], top[1] - 0.02, top[2]], c: gold, tag: 'tassel' });
    P.push({ s: 'sphere', r: 0.012, seg: [6, 4], at: [top[0], top[1] - 0.05, top[2]], c: gold, tag: 'tassel' });
    P.push({ s: 'cyl', rt: 0.007, rb: 0.02, h: 0.06, seg: 8, at: [top[0], top[1] - 0.09, top[2]], c: gold, tag: 'tassel' });
  }
  for (const side of [1, -1]) P.push({ s: 'cyl', rt: 0.004, rb: 0.009, h: 0.03, seg: 6, at: [side * 0.2, 0.585, 0.05], c: gold, tag: 'earring' });

  // 身子：白上衣、蓬领、胸前小向日葵、白披肩金边
  P.push({ s: 'cyl', rt: 0.035, rb: 0.04, h: 0.05, seg: 10, at: [0, 0.49, 0], c: SKIN, tag: 'neck' });
  P.push({ s: 'lathe', pts: [[0.07, 0.37], [0.09, 0.41], [0.09, 0.45], [0.072, 0.485], [0.045, 0.5]], seg: 16, c: white, tag: 'torso' });
  P.push(...ruffleRing({ r: 0.05, y: 0.49, n: 12, ball: 0.02, color: white, squash: [1, 0.9, 0.8], tag: 'collar' }));
  P.push({ s: 'sphere', r: 1, seg: [10, 6], at: [0, 0.468, 0.085], sc: [0.022, 0.022, 0.01], c: orange, tag: 'brooch' });
  P.push(...bow([0, 0.448, 0.083], 0.04, black, { tag: 'brooch' }));
  P.push({ s: 'lathe', pts: [[0.05, 0.5], [0.105, 0.47], [0.14, 0.43], [0.15, 0.405]], seg: 20, c: white, tag: 'capelet' });
  P.push({ s: 'torus', r: 0.149, t: 0.005, arc: TAU, seg: [4, 32], at: [0, 0.405, 0], rot: [Math.PI / 2, 0, 0], c: gold, tag: 'capelet' });
  // 层叠裙：外层白、前面两片和两侧橘、底下一层黑、最下白褶边
  P.push({ s: 'lathe', pts: [[0.09, 0.385], [0.15, 0.32], [0.215, 0.24], [0.248, 0.19]], seg: 24, c: white, tag: 'skirt' });
  for (const a of [0.55, -0.55, 1.9, -1.9]) {
    P.push({ s: 'lathe', pts: [[0.12, 0.35], [0.17, 0.3], [0.222, 0.24], [0.254, 0.19]], seg: 4, phi: [a - 0.24, 0.48], c: orange, tag: 'skirtPanel' });
  }
  P.push({ s: 'torus', r: 0.252, t: 0.004, arc: TAU, seg: [4, 40], at: [0, 0.195, 0], rot: [Math.PI / 2, 0, 0], c: gold, tag: 'skirt' });
  P.push({ s: 'lathe', pts: [[0.235, 0.21], [0.268, 0.165], [0.27, 0.15]], seg: 24, c: black, tag: 'underskirt' });
  P.push({ s: 'lathe', pts: [[0.255, 0.16], [0.282, 0.125], [0.278, 0.115]], seg: 24, c: white, tag: 'petticoat' });
  P.push(...ruffleRing({ r: 0.277, y: 0.12, n: 36, ball: 0.018, color: white, squash: [1.1, 0.75, 0.55], tag: 'petticoat' }));
  P.push({ s: 'cyl', rt: 0.093, rb: 0.096, h: 0.02, seg: 18, at: [0, 0.385, 0], c: black, tag: 'waist' });
  for (const a of [0.85, -0.85, 2.5, -2.5]) { // 腰上前后四个：小向日葵 + 黑结 + 金流苏（背后那两个挂在头发外面，背面图里看得见）
    const r0 = Math.abs(a) > 1.5 ? 0.27 : 0.135, at = (dr, y) => [round(Math.sin(a) * (r0 + dr)), y, round(Math.cos(a) * (r0 + dr))];
    P.push(...bow(at(0, 0.355), 0.05, black, { yaw: a, tails: 2, tag: 'waistBow' }));
    P.push({ s: 'sphere', r: 1, seg: [8, 6], at: at(0.012, 0.36), sc: [0.022, 0.022, 0.01], rot: [0, a, 0], c: orange, tag: 'waistBow' });
    P.push({ s: 'cyl', rt: 0.005, rb: 0.015, h: 0.045, seg: 8, at: at(0.01, 0.3), c: gold, tag: 'tassel' });
  }

  // 手：白蕾丝袖、抱着书
  for (const side of [1, -1]) {
    P.push({ s: 'sphere', r: 1, seg: [10, 8], at: [side * 0.098, 0.455, 0], sc: [0.046, 0.048, 0.046], c: white, tag: 'sleeve' });
    P.push({ s: 'tube', pts: [[side * 0.105, 0.45, 0], [side * 0.12, 0.39, 0.04], [side * 0.075, 0.405, 0.1]], r: [0.032, 0.036, 0.04], seg: [8, 8], c: white, tag: 'sleeve' });
    P.push({ s: 'torus', r: 0.036, t: 0.012, arc: TAU, seg: [6, 12], at: [side * 0.075, 0.405, 0.1], rot: [0, side * 1.1, 0], c: white, tag: 'cuff' });
    P.push({ s: 'sphere', r: 1, seg: [8, 6], at: [side * 0.055, 0.415, 0.132], sc: [0.022, 0.026, 0.02], c: SKIN, tag: 'hand' });
  }
  P.push({ s: 'box', w: 0.1, h: 0.13, d: 0.028, at: [0.005, 0.44, 0.125], rot: [-0.12, 0, -0.12], c: brown, tag: 'book' });
  P.push({ s: 'box', w: 0.092, h: 0.122, d: 0.02, at: [0.009, 0.44, 0.122], rot: [-0.12, 0, -0.12], c: '#f3e6c8', tag: 'book' });
  P.push({ s: 'sphere', r: 1, seg: [8, 6], at: [0.005, 0.445, 0.14], rot: [-0.12, 0, 0], sc: [0.02, 0.02, 0.004], c: gold, tag: 'book' });

  // 腿：白袜、白色系带短靴（带跟，前面一排橘红鞋带）
  for (const side of [1, -1]) {
    P.push({ s: 'cyl', rt: 0.03, rb: 0.03, h: 0.06, seg: 10, at: [side * 0.055, 0.14, 0], c: white, tag: 'leg' });
    P.push({ s: 'cyl', rt: 0.036, rb: 0.038, h: 0.1, seg: 12, at: [side * 0.055, 0.07, 0], c: '#f4ede4', tag: 'boot' });
    P.push({ s: 'sphere', r: 1, seg: [12, 8], at: [side * 0.056, 0.028, 0.025], sc: [0.04, 0.03, 0.06], c: '#f4ede4', tag: 'boot' });
    P.push({ s: 'box', w: 0.04, h: 0.03, d: 0.03, at: [side * 0.055, 0.012, -0.022], c: '#d9cfc2', tag: 'boot' });
    for (let k = 0; k < 4; k++) P.push({ s: 'sphere', r: 0.0055, seg: [6, 4], at: [side * 0.055, 0.045 + k * 0.022, 0.037], c: '#b34a32', tag: 'laces' });
  }

  return P;
}

/**
 * 三妹白珑（2026-12-16 搬进来）：白龙。照 sanmei/persona.md 和 sanmei/assets 的 Q 版图、三视图搭的：
 * 银白长卷发（发梢带一点淡紫）、呆毛、一对往后弯的白龙角（一节一节）、尖耳朵、淡紫眼睛半垂（有点傲）、她左边角根下一朵白色结扣花配流苏；
 * 白色高领无袖长裙、腰上一圈银珠链垂流苏、外面罩一件前面敞开的淡紫白薄纱长袍（荷叶边、袍角结扣花纹）、宽大的垂袖、臂环；
 * 背后一对小小的淡紫龙翼，一条白色带鳞的龙尾从后腰垂到地上、往她左后方（+x）卷起来；白色高跟鞋、脚踝细链。
 */
export function sanmeiParts() {
  const hairTop = '#f3f2f8', hairBot = '#d8d0ec';
  const hairC = grad(hairTop, hairBot, 0.86, 0.1), hairC2 = grad('#e9e7f2', '#cdc3e6', 0.86, 0.1);
  const white = '#fbfaff', robe = '#eee8f8', lilac = '#cdbdeb', silver = '#bdb8cc', horn = '#f2efe9', hornLine = '#bab2c8', wing = '#dcd0f2', wingBone = '#ece8f4';
  const P = [];

  // 头和脸：淡紫的眼睛、眼皮半垂（胸有成竹的那种），嘴角往上一点
  P.push({ s: 'sphere', r: 1, seg: [24, 18], at: [...HEAD.c], sc: [...HEAD.r], c: SKIN, tag: 'head' });
  const iris = ['#5a3d9c', '#cbb4f6', '#2c1d58'];
  for (const side of [1, -1]) P.push(...eye(side, { iris, lash: '#3e3358', w: 0.058, h: 0.072, lidTilt: -0.04, lidDrop: 0.035, cut: 0.38, lidH: 0.17 }));
  for (const side of [1, -1]) { const b = onHead(side * 0.62, -0.33, 0.003); P.push({ s: 'sphere', r: 1, seg: [10, 6], at: b.p, rot: b.rot, sc: [0.03, 0.013, 0.006], c: '#f6b8c4', flat: true, tag: 'blush' }); }
  const m = onHead(0.02, -0.5, 0.003), smile = 1.9;
  P.push({ s: 'torus', r: 1, t: 0.16, arc: smile, seg: [4, 12], at: m.p, rot: [m.rot[0], m.rot[1], Math.PI + (Math.PI - smile) / 2], sc: [0.017, 0.01, 0.005], c: '#a85466', flat: true, tag: 'mouth' });
  // 尖耳朵：从头两边往外、往上斜着伸出来
  P.push(...pair({ s: 'cone', r: 0.026, h: 0.085, seg: 8, at: [0.235, 0.665, -0.005], rot: [0, 0, -1.2], sc: [1, 1, 0.45], c: SKIN, tag: 'ear' }));

  // 头发：银白，蓬，一直垂到小腿；刘海有一缕搭在两眼中间
  P.push({ s: 'sphere', r: 1, seg: [24, 12], at: [0, 0.708, -0.01], sc: [0.236, 0.226, 0.228], theta: [0, 1.05], c: hairC, tag: 'hair' });
  P.push({ s: 'sphere', r: 1, seg: [24, 12], at: [0, 0.7, -0.014], sc: [0.242, 0.232, 0.232], theta: [0.95, 1.1], phi: [Math.PI / 2 + 1.22, TAU - 2.44], c: hairC, tag: 'hair' });
  for (const [ax, len, w, bend] of [[0.0, 0.7, 0.042, 0.02], [0.24, 0.62, 0.052, 0.12], [-0.22, 0.63, 0.052, -0.12], [0.5, 0.55, 0.05, 0.1], [-0.5, 0.56, 0.05, -0.1], [0.12, 0.66, 0.036, -0.06], [-0.12, 0.66, 0.036, 0.06], [0.38, 0.68, 0.034, -0.02], [-0.38, 0.68, 0.034, 0.02]]) {
    P.push(bangLock(ax, 0.72, 0.72 - len, { width: w, bend, color: hairTop }));
  }
  for (const side of [1, -1]) {
    P.push(bangLock(side * 0.86, 0.4, -0.9, { width: 0.05, bend: side * 0.07, color: hairC, lift: 0.02 }));
    P.push(hairStrand(side * 0.95, { y0: 0.6, y1: 0.3, r0: 0.2, r1: 0.23, width: 0.05, wave: 0.025, waves: 2.5, color: hairC, phase: 1.3 }));
    P.push(hairStrand(side * 1.3, { y0: 0.62, y1: 0.14, r0: 0.21, r1: 0.31, width: 0.07, wave: 0.04, waves: 3.5, color: hairC2, phase: 2.2 }));
    P.push(hairStrand(side * 1.62, { y0: 0.62, y1: 0.11, r0: 0.22, r1: 0.32, width: 0.075, wave: 0.04, waves: 4, color: hairC, phase: 0.6 }));
  }
  P.push({ s: 'lathe', pts: [[0.21, 0.68], [0.235, 0.56], [0.252, 0.42], [0.262, 0.3], [0.268, 0.2], [0.245, 0.18], [0.222, 0.3], [0.2, 0.42], [0.175, 0.6]], seg: 22, phi: [1.5, TAU - 3.0], c: hairC, tag: 'hair' });
  const backN = 15;
  for (let i = 0; i < backN; i++) {
    const a = 1.6 + (TAU - 3.2) * (i / (backN - 1));
    P.push(hairStrand(a, { y0: 0.72, y1: 0.12 + 0.04 * Math.sin(i * 1.9), r0: 0.22, r1: 0.28 + 0.025 * Math.cos(i * 1.7), width: 0.075, wave: 0.04, waves: 4, color: i % 2 ? hairC2 : hairC, phase: i * 0.8 }));
  }
  P.push(...crownLocks(hairTop, hairC2));
  // 呆毛：一根往前弯的小弧
  P.push({ s: 'tube', pts: [[0.01, 0.885, 0.0], [0.0, 0.96, 0.02], [0.03, 1.02, 0.05], [0.07, 1.01, 0.08], [0.075, 0.975, 0.08]], r: [0.022, 0.019, 0.015, 0.01, 0.004], flat: 0.45, center: [0.03, 0.97, -0.4], seg: [16, 6], c: hairTop, tag: 'ahoge' });

  // 龙角：从头顶两边长出来，先往上、再往后弯，角尖往外翘；一节一节的灰线
  const hornPts = [[0.11, 0.86, -0.01], [0.15, 0.95, -0.05], [0.18, 1.01, -0.11], [0.19, 1.03, -0.18], [0.215, 1.0, -0.235]];
  for (const side of [1, -1]) P.push({ s: 'tube', pts: hornPts.map(([x, y, z]) => [side * x, y, z]), r: [0.034, 0.03, 0.023, 0.014, 0.004], seg: [16, 10], c: horn, tag: 'horn' });
  for (const [i, t] of [[0, 0.5], [1, 0.4], [2, 0.5]]) {
    const a = hornPts[i], b = hornPts[i + 1], at = a.map((v, k) => round(v + (b[k] - v) * t)), d = b.map((v, k) => v - a[k]);
    const pitch = round(Math.atan2(Math.hypot(d[0], d[2]), d[1])), yaw = round(Math.atan2(d[0], d[2]));
    P.push(...pair({ s: 'torus', r: [0.03, 0.025, 0.017][i], t: 0.004, arc: TAU, seg: [4, 14], at, rot: [round(pitch - Math.PI / 2), yaw, 0], c: hornLine, tag: 'horn' }));
  }

  // 她左边角根下面一朵白色结扣花（四个小圈一个心），垂一小串流苏
  const kc = onHead(0.78, 0.38, 0.03).p;
  for (let i = 0; i < 4; i++) {
    const a = (i / 4) * TAU + Math.PI / 4;
    P.push({ s: 'torus', r: 0.016, t: 0.005, arc: TAU, seg: [5, 12], at: [round(kc[0] + Math.cos(a) * 0.016 * 0.6), round(kc[1] + Math.sin(a) * 0.016), round(kc[2] + Math.cos(a) * 0.016 * 0.8)], rot: [0, 0.9, 0], c: white, tag: 'knot' });
  }
  P.push({ s: 'sphere', r: 0.011, seg: [8, 6], at: kc, c: silver, tag: 'knot' });
  P.push({ s: 'cyl', rt: 0.003, rb: 0.003, h: 0.05, seg: 4, at: [kc[0] + 0.005, kc[1] - 0.04, kc[2]], c: silver, tag: 'knot' });
  P.push({ s: 'cyl', rt: 0.005, rb: 0.016, h: 0.045, seg: 8, at: [kc[0] + 0.005, kc[1] - 0.085, kc[2]], c: white, tag: 'knot' });

  // 小龙翼：背后两只，像蝙蝠翼——一根翼骨伸到两边的「腕」，往下分三根细骨，骨缝之间是淡紫的膜，膜的下沿一弧一弧
  for (const side of [1, -1]) {
    const X = (p) => [round(side * p[0]), p[1], p[2]];
    const root = [0.05, 0.45, -0.2], elbow = [0.17, 0.56, -0.3], wrist = [0.3, 0.62, -0.31];
    P.push({ s: 'tube', pts: [root, elbow, wrist, [0.33, 0.665, -0.3]].map(X), r: [0.016, 0.014, 0.01, 0.003], seg: [12, 6], c: wingBone, tag: 'wing' });
    const tips = [[0.44, 0.47, -0.28], [0.35, 0.41, -0.3], [0.23, 0.41, -0.31], [0.08, 0.4, -0.22]];
    for (const t of tips.slice(0, 3)) P.push({ s: 'tube', pts: [wrist, t].map(X), r: [0.007, 0.0025], seg: [6, 5], c: wingBone, tag: 'wing' });
    for (let i = 0; i < 3; i++) { // 两根骨之间一片膜：扁椭圆，长轴顺着两根骨尖连线，往腕那边鼓
      const A = tips[i], B = tips[i + 1], W = i < 2 ? wrist : elbow;
      const mid = [0, 1, 2].map((k) => (A[k] + B[k]) / 2), c = [0, 1, 2].map((k) => round(mid[k] * 0.62 + W[k] * 0.38));
      const sx = round(Math.hypot(A[0] - B[0], A[1] - B[1]) * 0.56), sy = round(Math.hypot(W[0] - mid[0], W[1] - mid[1]) * 0.55), roll = round(Math.atan2(A[1] - B[1], A[0] - B[0]));
      P.push({ s: 'sphere', r: 1, seg: [14, 8], at: X(c), sc: [sx, sy, 0.008], rot: [0, side * -0.3, side * roll], c: wing, tag: 'wing' });
    }
  }

  // 身子：脖子、高领、白色无袖上身、露肩、腰上一圈银珠链和流苏
  P.push({ s: 'cyl', rt: 0.035, rb: 0.04, h: 0.05, seg: 10, at: [0, 0.49, 0], c: SKIN, tag: 'neck' });
  P.push({ s: 'cyl', rt: 0.04, rb: 0.045, h: 0.03, seg: 12, at: [0, 0.495, 0], c: white, tag: 'collar' });
  P.push({ s: 'lathe', pts: [[0.07, 0.37], [0.088, 0.41], [0.088, 0.45], [0.07, 0.478], [0.045, 0.488]], seg: 16, c: white, tag: 'torso' });
  for (const side of [1, -1]) P.push({ s: 'sphere', r: 1, seg: [10, 8], at: [side * 0.088, 0.462, 0], sc: [0.036, 0.034, 0.036], c: SKIN, tag: 'shoulder' });
  P.push({ s: 'torus', r: 0.094, t: 0.006, arc: TAU, seg: [5, 26], at: [0, 0.38, 0], rot: [Math.PI / 2, 0, 0], c: silver, tag: 'beads' });
  for (let i = 0; i < 9; i++) { const a = -1.1 + (2.2 * i) / 8; P.push({ s: 'sphere', r: 0.008, seg: [6, 4], at: [round(Math.sin(a) * 0.1), round(0.372 - 0.025 * Math.cos(a * 1.4) + 0.025), round(Math.cos(a) * 0.1)], c: silver, tag: 'beads' }); }
  for (const x of [0.05, -0.03]) {
    P.push({ s: 'cyl', rt: 0.003, rb: 0.003, h: 0.05, seg: 4, at: [x, 0.345, 0.115], c: silver, tag: 'tassel' });
    P.push({ s: 'cyl', rt: 0.005, rb: 0.015, h: 0.04, seg: 8, at: [x, 0.305, 0.122], c: white, tag: 'tassel' });
  }
  // 长裙：白，垂到脚踝，下摆一圈淡紫小褶
  P.push({ s: 'lathe', pts: [[0.088, 0.385], [0.125, 0.32], [0.16, 0.24], [0.19, 0.16], [0.21, 0.1], [0.212, 0.085]], seg: 24, c: white, tag: 'dress' });
  P.push(...ruffleRing({ r: 0.21, y: 0.09, n: 30, ball: 0.016, color: lilac, squash: [1.1, 0.7, 0.55], tag: 'dress' }));
  // 外袍：前面敞开，比裙子大一圈，荷叶边、袍角绣着结扣花纹
  const open = 0.75;
  P.push({ s: 'lathe', pts: [[0.096, 0.47], [0.115, 0.43], [0.14, 0.36], [0.18, 0.26], [0.22, 0.16], [0.245, 0.085], [0.25, 0.075]], seg: 26, phi: [open, TAU - 2 * open], c: robe, tag: 'robe' });
  P.push(...ruffleRing({ r: 0.252, y: 0.08, n: 26, ball: 0.022, color: robe, a0: open + 0.05, a1: TAU - open - 0.05, squash: [1.1, 0.8, 0.5], tag: 'robe' }));
  for (const a of [open + 0.25, TAU - open - 0.25]) { // 前襟两边各一道褶边，从肩垂到下摆
    const pts = [0.45, 0.36, 0.26, 0.16, 0.09].map((y) => { const r = 0.1 + (0.47 - y) * 0.39; return [round(Math.sin(a) * r), y, round(Math.cos(a) * r)]; });
    P.push({ s: 'tube', pts, r: [0.01, 0.014, 0.016, 0.018], flat: 0.5, axis: true, seg: [12, 6], c: lilac, tag: 'robe' });
  }
  for (const a of [1.3, -1.3, 2.4, -2.4, Math.PI]) P.push({ s: 'torus', r: 0.014, t: 0.004, arc: TAU, seg: [4, 12], at: [round(Math.sin(a) * 0.24), 0.125, round(Math.cos(a) * 0.24)], rot: [0, round(a), 0], c: '#b8a8d8', tag: 'robeKnot' });

  // 手：宽大的垂袖（淡紫边）、臂环、小手垂在两边
  for (const side of [1, -1]) {
    P.push({ s: 'torus', r: 0.026, t: 0.005, arc: TAU, seg: [5, 12], at: [side * 0.112, 0.43, 0.005], rot: [0, 0, side * 0.6 + Math.PI / 2], c: silver, tag: 'armband' });
    P.push({ s: 'tube', pts: [[side * 0.115, 0.425, 0.005], [side * 0.165, 0.385, 0.035], [side * 0.21, 0.33, 0.06]], r: [0.028, 0.045, 0.062], seg: [8, 10], c: robe, tag: 'sleeve' });
    P.push({ s: 'torus', r: 0.06, t: 0.007, arc: TAU, seg: [5, 16], at: [side * 0.21, 0.33, 0.06], rot: [Math.PI / 2 - 0.5, 0, side * 0.6], c: lilac, tag: 'sleeve' });
    P.push({ s: 'sphere', r: 1, seg: [8, 6], at: [side * 0.225, 0.305, 0.075], sc: [0.022, 0.026, 0.02], rot: [0, 0, side * 0.4], c: SKIN, tag: 'hand' });
    P.push({ s: 'torus', r: 0.02, t: 0.004, arc: TAU, seg: [4, 10], at: [side * 0.218, 0.322, 0.07], rot: [Math.PI / 2, 0, side * 0.4], c: silver, tag: 'armband' });
  }
  // 腿：白色高跟鞋，脚踝一圈细链，鞋尖一颗淡紫小钻
  for (const side of [1, -1]) {
    P.push({ s: 'cyl', rt: 0.027, rb: 0.026, h: 0.07, seg: 10, at: [side * 0.05, 0.1, 0.01], c: SKIN, tag: 'leg' });
    P.push({ s: 'torus', r: 0.029, t: 0.004, arc: TAU, seg: [4, 12], at: [side * 0.05, 0.062, 0.012], rot: [Math.PI / 2, 0, 0], c: silver, tag: 'anklet' });
    P.push({ s: 'sphere', r: 1, seg: [12, 8], at: [side * 0.052, 0.032, 0.03], sc: [0.036, 0.028, 0.058], c: '#f7f5fb', tag: 'shoe' });
    P.push({ s: 'cyl', rt: 0.006, rb: 0.009, h: 0.026, seg: 6, at: [side * 0.052, 0.013, -0.012], c: '#e6e2ee', tag: 'shoe' });
    P.push({ s: 'cyl', rt: 0.036, rb: 0.036, h: 0.008, seg: 12, at: [side * 0.052, 0.004, 0.045], sc: [1, 1, 1.1], c: '#e6e2ee', tag: 'shoe' });
    P.push({ s: 'sphere', r: 1, seg: [6, 4], at: [side * 0.052, 0.045, 0.082], sc: [0.009, 0.009, 0.006], c: '#b49ae6', tag: 'shoe' });
  }

  // 龙尾：从后腰垂下来拖在地上，往她左后方（+x）卷，尾尖翘起；肚皮一面浅一点，背上一排小鳍
  const tail = [[0.0, 0.3, -0.15], [0.03, 0.19, -0.28], [0.1, 0.09, -0.36], [0.22, 0.06, -0.37], [0.33, 0.06, -0.28], [0.38, 0.1, -0.15], [0.36, 0.16, -0.08]];
  P.push({ s: 'tube', pts: tail, r: [0.058, 0.055, 0.048, 0.04, 0.03, 0.018, 0.004], seg: [28, 10], c: '#f4f1f9', tag: 'tail' });
  P.push({ s: 'tube', pts: tail.map(([x, y, z]) => [round(x * 0.97), y - 0.008, round(z * 0.95)]), r: [0.05, 0.047, 0.04, 0.033, 0.024, 0.014, 0.003], seg: [28, 10], c: '#e4dcf2', tag: 'tail' });
  for (let i = 1; i < tail.length - 1; i++) {
    const [x, y, z] = tail[i], rr = [0, 0.055, 0.048, 0.04, 0.03, 0.018][i], [nx, , nz] = tail[i + 1], yaw = round(Math.atan2(nx - x, nz - z));
    P.push({ s: 'cone', r: 0.016, h: 0.035, seg: 6, at: [round(x), round(y + rr * 0.95), round(z)], rot: [0, yaw, 0], sc: [0.35, 1, 1], c: '#ddd6ea', tag: 'tail' });
  }

  return P;
}

export const CHIBI = Object.freeze({ fish: fishParts, sister: sisterParts, sanmei: sanmeiParts });
/** 身高缩放：姐姐稍高一点；三妹最小，比妹妹再矮一点点。 */
export const CHIBI_SCALE = Object.freeze({ fish: 0.95, sister: 1, sanmei: 0.93 });

/** 欧拉角（YXZ 顺序，跟 build.js 一样）→ 3×3 旋转矩阵（行优先）。 */
function rotYXZ([x, y, z]) {
  const [cx, sx, cy, sy, cz, sz] = [Math.cos(x), Math.sin(x), Math.cos(y), Math.sin(y), Math.cos(z), Math.sin(z)];
  return [
    [cy * cz + sy * sx * sz, -cy * sz + sy * sx * cz, sy * cx],
    [cx * sz, cx * cz, -sx],
    [-sy * cz + cy * sx * sz, sy * sz + cy * sx * cz, cy * cx]
  ];
}

/** 粗算一份零件的外框（测试、摆放用）：每个零件按「位置 ± 最大尺寸」算。 */
export function partsBounds(parts) {
  const lo = [Infinity, Infinity, Infinity], hi = [-Infinity, -Infinity, -Infinity];
  const grow = (p, e) => { for (let k = 0; k < 3; k++) { lo[k] = Math.min(lo[k], p[k] - e); hi[k] = Math.max(hi[k], p[k] + e); } };
  for (const q of parts) {
    if (q.pts && q.s === 'tube') { const rr = Math.max(...q.r); for (const p of q.pts) grow(p, rr); continue; }
    if (q.s === 'lathe') { const rmax = Math.max(...q.pts.map(([r]) => r)), [ax, , az] = q.at || [0, 0, 0]; for (const [, y] of q.pts) grow([ax, y, az], 0); for (const [k, c] of [[0, ax], [2, az]]) { lo[k] = Math.min(lo[k], c - rmax); hi[k] = Math.max(hi[k], c + rmax); } continue; }
    const sc = q.sc || [1, 1, 1];
    const at = q.at || [0, 0, 0];
    const ext = q.s === 'sphere' ? [q.r, q.r, q.r] : q.s === 'box' ? [q.w / 2, q.h / 2, q.d / 2] : q.s === 'torus' ? [q.r + q.t, q.r + q.t, q.t] : [Math.max(q.rt ?? 0, q.rb ?? 0), (q.h ?? 0) / 2, Math.max(q.rt ?? 0, q.rb ?? 0)];
    const e = ext.map((v, k) => v * sc[k]);
    const R = rotYXZ(q.rot || [0, 0, 0]);
    for (let k = 0; k < 3; k++) { const d = Math.abs(R[k][0]) * e[0] + Math.abs(R[k][1]) * e[1] + Math.abs(R[k][2]) * e[2]; lo[k] = Math.min(lo[k], at[k] - d); hi[k] = Math.max(hi[k], at[k] + d); }
  }
  return { min: lo, max: hi };
}
