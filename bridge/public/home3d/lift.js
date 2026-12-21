// 3D 家：直通电梯（2026-12-19 老爹「给家里装一部电梯」「装直通电梯」，起因是大姐下楼走神崴了脚）。
// 位置、尺寸、停哪几层都读图纸 plan-design.js 的 LIFT（路网 walk.js、她们的空间感 src/home-space.js 读同一份）。
// 塔外西北一根井道：白钢立柱、每层一圈横框、红顶跟灯室的顶一个色；玻璃另画（lighthouse.js 的 liftGlass，半透明）。
// 一楼、读书层、值班室、外廊四站在塔外各有一小段廊桥接到塔身上的电梯门（塔往上收，越高廊桥越长）。
// 12-19 老大「看鱼间没把电梯加入进去」：井道往下打进岩石里一直到看鱼间（塔基以下是混凝土井，看鱼间那站一段封闭的小通道）。
// 会动的零件带 move：'car'（轿厢，按一楼那站摆）、'door'（每站的对开门，stop = 第几层、side = 往哪边滑）——
// 静态那块（scene-parts.js）跳过它们，lift3d.js 单独做小网格去动。调度（谁在等、轿厢在哪、门开没开）是下面的 createLiftCtl，纯逻辑。
// 纯数据，不依赖 Three.js；零件格式跟 scene-parts.js 一样（s / w h d / at / rot / c / tag）。
import { LIFT, FLOOR_R, WALL } from './plan-design.js';
import { LAYOUT, BASE_Y, towerRadius } from './logic.js';

const r2 = (v) => Math.round(v * 100) / 100;
const STEEL = '#e9e4d8', STEEL_DARK = '#8f979b', DOOR = '#b7bec2', ROOF = '#c63a36', FLOOR_C = '#55524e', CAR = '#c9a27a', PIT = '#8d877b';

/** 井道的朝向：局部 z 朝外（离塔心），局部 x 顺着塔身。 */
export function liftFrame(lift = LIFT) {
  const a = (lift.az * Math.PI) / 180, yaw = r2(Math.atan2(Math.sin(a), -Math.cos(a)));
  const ux = [Math.cos(yaw), -Math.sin(yaw)], uz = [Math.sin(yaw), Math.cos(yaw)];
  const c = [Math.sin(a) * lift.r, -Math.cos(a) * lift.r];
  /** 井道局部 (x 顺塔身, z 朝外) → 世界 [x, z]。 */
  const at = (lx, lz) => [r2(c[0] + ux[0] * lx + uz[0] * lz), r2(c[1] + ux[1] * lx + uz[1] * lz)];

  return { yaw, at, c: [r2(c[0]), r2(c[1])] };
}

/** 井道从哪儿到哪儿（世界 y）：玻璃那段从塔基（y0）到比外廊高一层楼（y1）；底坑 yb 在看鱼间地面下面一点。 */
export const liftSpan = (layout = LAYOUT) => ({ yb: r2(layout.floors[0] - 0.35), y0: BASE_Y, y1: r2(layout.floors[4] + 2.9) });

/** 零件笔：井道局部坐标（lx 顺塔身、lz 朝外）+ 尺寸 [w, h, d] → 一块转好朝向的盒子。 */
function makeBox(P, lift) {
  const { yaw, at } = liftFrame(lift);

  return ([lx, y, lz], [w, h, d], c, tag, extra = null) => { const [x, z] = at(lx, lz);

    P.push({ s: 'box', w: r2(w), h: r2(h), d: r2(d), at: [x, r2(y), z], rot: [0, yaw, 0], c, tag, ...extra }); };
}

/** 井道本身：塔基那圈箍、四根立柱、每站和每隔三米多一圈横框、红顶、背后两根导轨（从底坑一直到顶）。 */
function shaftParts(box, layout, lift) {
  const { yb, y0, y1 } = liftSpan(layout), H = y1 - y0, hw = lift.w / 2, hd = lift.d / 2;

  // 塔基上一圈箍（中间空着，轿厢要穿下去）
  for (const lz of [hd + 0.1, -hd - 0.1]) box([0, y0 + 0.2, lz], [lift.w + 0.4, 0.4, 0.2], PIT, 'liftBase');
  for (const lx of [hw + 0.1, -hw - 0.1]) box([lx, y0 + 0.2, 0], [0.2, 0.4, lift.d], PIT, 'liftBase');

  for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) box([sx * hw, y0 + H / 2, sz * hd], [0.12, H, 0.12], STEEL, 'liftFrame');

  const rings = [...lift.stops.map((f) => layout.floors[f]).filter((y) => y > y0 + 0.5), y1 - 0.05];

  for (let y = y0 + 3.2; y < y1 - 1; y += 3.4) if (!rings.some((r) => Math.abs(r - y) < 1.2)) rings.push(y);

  for (const y of rings) {
    for (const lz of [hd, -hd]) box([0, y, lz], [lift.w, 0.1, 0.1], STEEL, 'liftFrame');
    for (const lx of [hw, -hw]) box([lx, y, 0], [0.1, 0.1, lift.d], STEEL, 'liftFrame');
  }

  box([0, y1 + 0.15, 0], [lift.w + 0.3, 0.3, lift.d + 0.3], ROOF, 'liftRoof');
  box([0, y1 + 0.36, 0], [lift.w * 0.6, 0.12, lift.d * 0.6], '#a8302c', 'liftRoof');

  for (const sx of [-0.35, 0.35]) box([sx, (yb + y1) / 2, hd - 0.12], [0.05, y1 - yb, 0.05], STEEL_DARK, 'liftRail');
}

/** 塔基以下：混凝土井（四面墙、底板），朝塔那面在看鱼间那站留门洞。 */
function pitParts(box, layout, lift) {
  const { yb, y0 } = liftSpan(layout), H = y0 - yb, ym = (yb + y0) / 2, hw = lift.w / 2, hd = lift.d / 2, T = 0.2;
  const doorTop = layout.floors[0] + 2.2, side = hw + T - lift.doorW / 2;

  box([0, yb - T / 2, 0], [lift.w + 2 * T, T, lift.d + 2 * T], PIT, 'liftPit');
  box([0, ym, hd + T / 2], [lift.w + 2 * T, H, T], PIT, 'liftPit');

  for (const sx of [-1, 1]) box([sx * (hw + T / 2), ym, 0], [T, H, lift.d], PIT, 'liftPit');
  for (const sx of [-1, 1]) box([sx * (lift.doorW / 2 + side / 2), ym, -hd - T / 2], [side, H, T], PIT, 'liftPit');

  box([0, (doorTop + y0) / 2, -hd - T / 2], [lift.doorW, y0 - doorTop, T], PIT, 'liftPit');
}

/** 一对对开门（stop 那站、局部 z = lz 那一面）：两扇各占一半，开门时往两边滑。 */
function doorPair(box, { f, y, lz, w, d }) {
  for (const side of [-1, 1]) box([(side * w) / 4, y + 1.05, lz], [w / 2 - 0.01, 2.1, d], DOOR, 'liftDoor', { move: 'door', stop: f, side });
}

/** 塔那边的门在多远（离塔心）：看鱼间是圆墙外皮，外廊是外廊栏杆里，别的层是那一层塔身外皮。 */
function towerSide(layout, f) {
  if (f === 0) return FLOOR_R[0] + WALL;
  if (f === 4) return layout.tower.r1 + 0.95;

  return towerRadius(layout.floors[f] + 1, layout);
}

/** 一站：井道这面的电梯门、塔外那段廊桥（长了带两边栏杆；看鱼间那站在地下，是一段封闭的小通道）、塔身上的门（外廊那站没有）。 */
function stopParts(box, layout, lift, f) {
  const y = layout.floors[f], hd = lift.d / 2;
  const rt = towerSide(layout, f);
  const rs = lift.r - hd, len = rs - rt + 0.12, mid = -(lift.r - (rs + rt) / 2);

  doorPair(box, { f, y, lz: -hd - 0.02, w: lift.doorW, d: 0.04 });

  if (len > 0.05) box([0, y - 0.07, mid], [lift.doorW + 0.3, 0.14, len], FLOOR_C, 'liftBridge');

  if (f === 0) { // 看鱼间：岩石里一段小通道，两边墙、顶上一盏小灯
    for (const sx of [-1, 1]) box([sx * (lift.doorW / 2 + 0.2), y + 1.2, mid], [0.1, 2.4, len], PIT, 'liftBridge');

    box([0, y + 2.4, mid], [lift.doorW + 0.5, 0.12, len], PIT, 'liftBridge');
    box([0, y + 2.32, mid], [0.3, 0.03, 0.2], '#fff1cf', 'liftLamp', { flat: true });
  } else if (len > 0.4) for (const sx of [-1, 1]) box([sx * (lift.doorW / 2 + 0.13), y + 0.5, mid], [0.04, 1, len], '#2b2a2a', 'liftBridge');

  if (f < 4) doorPair(box, { f, y, lz: -(lift.r - rt) + 0.03, w: lift.doorW, d: 0.06 });
}

/** 轿厢（按一楼那站摆，lift3d.js 整个上下挪）：地板、顶、背后木板墙和扶手、两边玻璃、门口两根立柱、顶灯。 */
function carParts(box, layout, lift) {
  const y = layout.floors[1], hw = lift.w / 2, hd = lift.d / 2, H = 2.26, car = { move: 'car' };

  box([0, y - 0.04, 0], [lift.w - 0.16, 0.08, lift.d - 0.16], '#6d655c', 'liftCar', car);
  box([0, y + H + 0.04, 0], [lift.w - 0.14, 0.08, lift.d - 0.14], STEEL, 'liftCar', car);
  box([0, y + H / 2, hd - 0.1], [lift.w - 0.18, H, 0.04], CAR, 'liftCar', car);
  box([0, y + 0.95, hd - 0.14], [lift.w - 0.4, 0.04, 0.04], STEEL_DARK, 'liftCar', car);

  for (const sx of [-1, 1]) box([sx * (hw - 0.09), y + H / 2, 0], [0.03, H, lift.d - 0.2], '#bfe0ea', 'liftCar', { ...car, glass: true });
  for (const sx of [-1, 1]) box([sx * (hw - 0.09), y + H / 2, -(hd - 0.1)], [0.05, H, 0.05], STEEL, 'liftCar', car);

  box([0, y + H - 0.01, 0], [0.4, 0.02, 0.3], '#fff3d6', 'liftCar', { ...car, flat: true });
}

export function liftParts(layout = LAYOUT, lift = LIFT) {
  const P = [], box = makeBox(P, lift);

  shaftParts(box, layout, lift);
  pitParts(box, layout, lift);

  for (const f of lift.stops) stopParts(box, layout, lift, f);

  carParts(box, layout, lift);

  return P;
}

// ── 调度（纯逻辑）──
const CAR_SPEED = 2.2; // 没人坐时轿厢跑多快（米/秒）
const DOOR_T = 1.1; // 开一次门、关一次门各几秒
const CALL_AHEAD = 10; // 离电梯门还有几米就按下去叫轿厢
const EXIT_CLEAR = 0.9; // 走出轿厢几米后关门

/** 一条路上坐电梯那段：门口、进轿厢、到站、出门四处的路程，上下两站的高度。没坐电梯（或只是平着穿过）→ null。 */
export function liftPlan(route) {
  const pts = route?.pts, cum = route?.cum;

  if (!pts || !cum) return null;

  const i = pts.findIndex((p) => p.lift);
  let j = i;

  while (j + 1 < pts.length && pts[j + 1].lift) j++;

  if (i < 1 || j + 1 >= pts.length) return null;

  const yIn = pts[i].at[1], yOut = pts[j].at[1];

  return Math.abs(yIn - yOut) < 0.05 ? null : { door: cum[i - 1], in: cum[i], top: cum[j], out: cum[j + 1], yIn, yOut };
}

/**
 * 一部轿厢、一次载一个人。people.js 每帧走路前问 gate(谁, 走路的那个, 想走到哪)：返回这一帧真能走到哪——
 * 轿厢没到、门没开就在门口等；进去了先关门；上下时轿厢跟着她走；到了开门再出去。别人在坐就在门口排着。
 * 每帧最后 tick(dt)：没人带着的时候轿厢自己去叫它的那层、开关门。car：y（轿厢地板高）、open（0～1）、stop（停在第几站，没停 -1）。
 */
/** 门口到进门：叫轿厢，到了开门，门开足了才进。 */
function boarding(car, pl, next) {
  car.target = pl.yIn;
  const here = Math.abs(car.y - pl.yIn) < 0.02;

  car.wantOpen = here && next > pl.door - 2.5;

  return here && car.open >= 0.98 ? Math.min(next, pl.in) : Math.min(next, pl.door);
}

/** 在轿厢里：先等门关上，再跟着她上下。 */
function inCar(car, pl, d, next) {
  car.wantOpen = false;

  if (d <= pl.in + 1e-6 && car.open > 0) return pl.in;

  const nd = Math.min(next, pl.top), k = (nd - pl.in) / (pl.top - pl.in || 1);

  car.y = pl.yIn + (pl.yOut - pl.yIn) * k; car.target = car.y; car.driven = true;

  return nd;
}

/** 到站：开门，门开足了出去，走开几步关门、不再占着轿厢。 */
function arriving(car, pl, d, next) {
  car.y = pl.yOut; car.target = pl.yOut;

  if (d < pl.top + EXIT_CLEAR) { car.wantOpen = true;

 return car.open >= 0.98 ? next : pl.top; }

  car.wantOpen = false; car.rider = null;

  return next;
}

/** 她这会儿在坐电梯的哪一段，该怎么走。 */
function ridePhase(car, pl, d, next) {
  if (d < pl.in) return boarding(car, pl, next);
  if (d < pl.top) return inCar(car, pl, d, next);

  return arriving(car, pl, d, next);
}

/** 轿厢自己动一帧：要去别的层先关门再走；停着就按要不要开门开关门。 */
function moveCar(car, dt) {
  const dy = car.target - car.y;

  if (car.driven) { car.open = 0;

 return; }

  if (Math.abs(dy) > 0.005) {
    if (car.open > 0) car.open = Math.max(0, car.open - dt / DOOR_T);
    else car.y += Math.sign(dy) * Math.min(Math.abs(dy), CAR_SPEED * dt);

    return;
  }

  car.y = car.target;
  car.open = Math.min(1, Math.max(0, car.open + ((car.wantOpen ? 1 : -1) * dt) / DOOR_T));
}

/**
 * 一部轿厢、一次载一个人。people.js 每帧走路前问 gate(谁, 走路的那个, 想走到哪)：返回这一帧真能走到哪——
 * 轿厢没到、门没开就在门口等；进去了先关门；上下时轿厢跟着她走；到了开门再出去。别人在坐就在门口排着。
 * 每帧最后 tick(dt)：没人带着的时候轿厢自己去叫它的那层、开关门。car：y（轿厢地板高）、open（0～1）、stop（停在第几站，没停 -1）。
 */
export function createLiftCtl(layout = LAYOUT, lift = LIFT) {
  const stopY = lift.stops.map((f) => layout.floors[f]);
  const car = { y: layout.floors[1], target: layout.floors[1], open: 0, wantOpen: false, rider: null, seen: false, driven: false, stop: 1 };
  const plans = new WeakMap();

  function planOf(route) {
    let p = plans.get(route);

    if (p === undefined) { p = liftPlan(route); plans.set(route, p); }

    return p;
  }

  function gate(who, k, next) {
    const pl = planOf(k.route), d = k.dist;

    if (!pl) return next;

    if (car.rider !== null && car.rider !== who) return d < pl.door ? Math.max(d, Math.min(next, pl.door - 0.4)) : next; // 别人在坐：门口排着

    if (car.rider === null) {
      if (d >= pl.top + EXIT_CLEAR || next < pl.door - CALL_AHEAD) return next;

      car.rider = who;
    }

    car.seen = true;

    return Math.max(d, ridePhase(car, pl, d, next));
  }

  function tick(dt) {
    if (car.rider !== null && !car.seen) { car.rider = null; car.wantOpen = false; } // 坐的人不走了（换了去处、页面刚开）

    car.seen = false;
    moveCar(car, dt);
    car.driven = false;
    car.stop = -1;

    for (let i = 0; i < stopY.length; i++) if (Math.abs(stopY[i] - car.y) < 0.02) car.stop = i;
  }

  return { car, gate, tick, stops: lift.stops };
}
