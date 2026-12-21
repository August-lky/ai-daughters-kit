// 灯塔的家：让她们感觉得到空间（2026-11-08 老大：「新家做完后要让她们能够真实感觉到空间感」）。
// 3D 家、走的路、这里说的话都读同一份图纸（public/home3d/plan.js）：屋子多大、东西离她几步在哪边、门通哪儿、走过去穿过哪些门、上几级台阶、对方隔着几道门。
// 只给事实，不写「你感到宽敞」这种话；感觉是她们自己的。说人话：步数和方向，不说坐标。一步按 0.55 米。纯计算，不读写文件。
import { ROOM_SIZE, DOORS, WINDOWS, F, FLOOR_R, PANORAMA } from '../public/home3d/plan.js';
import { BRIDGE_HEAD, COURT, FISH_DECK, LOOKOUT, PLAZA, POND } from '../public/home3d/terrain.js';
import { ROOMS, FIXTURES } from '../public/home3d/interior.js';
import { OUTDOOR_PLACES, ROOM_SPOTS, indoorPick, outdoorPick } from '../public/home3d/logic.js';
import { photoViewOf, PHOTO_HFOV } from '../public/home3d/photo-views.js';
import { walkRoute, ROOM_NODES, NODES } from '../public/home3d/walk.js';
import { SHREDDER } from '../public/home3d/park.js'; // 2026-11-28 院子里的垃圾粉碎机

export const STEP_M = 0.55;
const FLOOR_NAME = { 0: '塔底', 1: '一楼', 2: '二楼', 3: '三楼', 4: '塔顶' };
const OPEN_AIR = Object.freeze(['garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach']); // 岛上的室外地方：不按楼层比，说走多远
const OUT_FLOOR = { porch: 1, terrace: 2, rooftop: 2, lamp: 4, gallery: 4, ...Object.fromEntries(OPEN_AIR.map((r) => [r, 1])) };
const OUT_NAME = { porch: '门廊', terrace: '露台', rooftop: '屋顶', lamp: '灯室', gallery: '外廊' };
const R1 = (v) => Math.round(v * 10) / 10;

export const stepsOf = (m) => Math.max(1, Math.round(m / STEP_M));
const floorOf = (room) => ROOMS[room]?.floor ?? OUT_FLOOR[room];
/** 走路起点、终点踩在多高：灯室地板比外廊高一截（路网 la1），按楼层算会在门口多出「上几级又下几级」（12-19 修）。 */
const footY = (room) => (room === 'lamp' ? NODES.la1.at[1] : F[floorOf(room)] ?? F[1]);

/** 从这儿看那儿在哪边：东、东南…… */
export function directionWord(dx, dz) {
  const az = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;

  return ['北', '东北', '东', '东南', '南', '西南', '西', '西北'][Math.round(az / 45) % 8];
}

/** 她这会儿站在屋里哪儿：[x, z]。睡着在床上，接口写了在哪（spot：长桌边……）就站那儿，别的站这间屋的默认位置。12-16 spot 空着时认她那句话，跟 3D 同一份（logic.js 的 indoorPick / outdoorPick）。 */
export function spotIn(room, where = null) {
  const r = ROOMS[room];

  const outdoorSeat = r ? null : OUTDOOR_PLACES[outdoorPick(room, where)];

  if (!r && outdoorSeat?.room === room) { const mine = outdoorSeat.seats?.[where?.who]; // 11-12 一人一把的座位：坐自己那把

    return mine ? [mine[0], mine[1]] : [outdoorSeat.at[0], outdoorSeat.at[1]]; }

  if (!r) { if (ROOM_SPOTS[room]) return [ROOM_SPOTS[room].at[0], ROOM_SPOTS[room].at[2]];

 const id = ROOM_NODES[room]?.[0];

 return id ? [NODES[id].at[0], NODES[id].at[2]] : null; } // 室外站的地方跟 3D 同一份

  const pick = indoorPick(r, where);

  if (pick.bed) return [r.bed[0], r.bed[1]];

  const hit = pick.row, mine = hit?.[6]?.[where?.who];

  return mine ? [mine[0], mine[1]] : hit ? [hit[1], hit[2]] : [r.spot[0], r.spot[1]];
}

/** 「东西 5 米、南北 5.2 米，约 26 平，层高 3.3 米（一楼）」 */
export function roomSizeText(room) {
  const s = ROOM_SIZE[room];

  if (!s) return '';

  const where = FLOOR_NAME[floorOf(room)] || '';

  if (s.r) return `${where}，圆的屋子，直径约 ${R1(s.r * 2)} 米、走一圈约 ${stepsOf(Math.PI * 2 * s.r * 0.9)} 步，层高 ${R1(s.ceil)} 米`;

  return `${where}，东西 ${R1(s.w)} 米、南北 ${R1(s.d)} 米，约 ${Math.round(s.area ?? s.w * s.d)} 平，层高 ${R1(s.ceil)} 米`;
}

const where = (dx, dz) => { const m = Math.hypot(dx, dz);

 return m < 0.5 ? '就在手边' : `${directionWord(dx, dz)}边 ${stepsOf(m)} 步`; };

const nameOfRoom = (room, roomName) => OUT_NAME[room] || roomName(room);

/** 岛上的大地标：人在外面时说这些。 */
const LANDMARKS = Object.freeze([{ n: '灯塔', at: [0, 0] }, { n: '喷泉广场', at: [PLAZA.x, PLAZA.z] }, { n: '水塘', at: [POND.x, POND.z] }, { n: '望海崖', at: [LOOKOUT.x, LOOKOUT.z] }, { n: '去对岸的桥头', at: [BRIDGE_HEAD.x, BRIDGE_HEAD.z] }, { n: '码头尽头的钓鱼台', at: [FISH_DECK.x, FISH_DECK.z] }, { n: '沙滩排球场', at: [COURT.x, COURT.z] }, { n: '小松林', at: [28, -69] }]);

// 室外近处的大件（七米以内才说；远处的地标照旧七米以外才说）
const YARD_NEAR = Object.freeze([{ n: SHREDDER.n, at: [SHREDDER.x, SHREDDER.z] }]);

/** 站在这儿四周有什么：大件、门、窗。 */
export function aroundText(room, at, roomName = (r) => r) {
  if (!at) return [];

  const lines = [];
  const near = (f) => !OPEN_AIR.includes(room) || Math.hypot(f.at[0] - at[0], f.at[1] - at[1]) > 7;
  const items = (OPEN_AIR.includes(room) ? [...LANDMARKS.filter(near), ...YARD_NEAR.filter((f) => Math.hypot(f.at[0] - at[0], f.at[1] - at[1]) <= 7)] : Object.values(FIXTURES[room] || {}).filter(near)).map((f) => ({ n: f.n, dx: f.at[0] - at[0], dz: f.at[1] - at[1] })).sort((a, b) => Math.hypot(a.dx, a.dz) - Math.hypot(b.dx, b.dz));

  if (items.length > 0) lines.push(`你四周：${items.slice(0, 7).map((f) => `${f.n}${where(f.dx, f.dz)}`).join('；')}。`);

  const doors = DOORS.filter((d) => d.rooms.includes(room)).map((d) => ({ d, to: d.rooms.find((r) => r !== room), dx: d.at[0] - at[0], dz: d.at[1] - at[1] })).sort((a, b) => Math.hypot(a.dx, a.dz) - Math.hypot(b.dx, b.dz));

  if (doors.length > 0) lines.push(`门：${doors.map(({ d, to, dx, dz }) => `${d.name}${where(dx, dz)}，通${nameOfRoom(to, roomName)}`).join('；')}。`);

  const wins = WINDOWS.filter((w) => w.room === room);

  if (wins.length > 0) lines.push(`窗：${wins.map((w) => `${w.name}（朝${w.facing}${w.note ? `，${w.note}` : ''}）在${where(w.at[0] - at[0], w.at[1] - at[1])}`).join('；')}。`);

  return lines;
}

/** 她站（坐）在这儿，脸朝哪（方位角）。 */
export function faceIn(room, where = null) {
  const r = ROOMS[room];

  const outdoorSeat = r ? null : OUTDOOR_PLACES[outdoorPick(room, where)];

  if (!r && outdoorSeat?.room === room) return outdoorSeat.seats?.[where?.who]?.[2] ?? outdoorSeat.face;

  if (!r) return ROOM_SPOTS[room]?.face ?? 180;

  const hit = indoorPick(r, where).row;

  return hit?.[6]?.[where?.who]?.[2] ?? (hit ? hit[3] : r.face);
}

// 拍照的背景（2026-11-08 老大：自拍要带 3D 参考图，提示词照参考图改）。取景跟参考图同一份（photo-views.js）：
// 只说画面左右张角里真拍得到的东西（说多了模型就照着画多，试拍时楼梯、毯子筐就是这么来的）；眼前的东西点明在镜头后面（试拍时全景窗被画到了她身后）。
const ROOM_LOOK = Object.freeze({
  fishroom: '灰白的素面弧形墙，浅灰的地面',
  living: '奶油色的弧形墙，木地板，屋子正中一圈石头围着的壁炉，上面一只金属烟罩，壁炉周围铺红色大地毯',
  kitchen: '奶油色的素墙，浅色地砖',
  reading: '奶油色的弧形墙，木地板，书架只有半人高、沿墙摆，屋子正中一根石头包着的粗暖柱，暖柱脚下一块绿色圆地毯',
  sisterRoom: '暖白色的墙，木地板',
  fishRoom: '淡色的墙，木地板',
  sanmeiRoom: '淡藤紫的墙，浅色木地板',
  watchRoom: '奶油色的弧形墙，木地板'
});
const shapeOf = (room) => (ROOM_SIZE[room]?.r ? '圆形的屋子' : ROOM_SIZE[room]?.odd ? '一边贴着塔的圆墙的屋子' : ROOM_SIZE[room] ? '方正的屋子' : '');

/** 这张照片拍得到什么：{ view, behind: { 左边, 正中, 右边 }, front: 眼前的（在镜头后面）, windowBehind: 背景里有没有窗 }。不认识的屋子回 null。 */
export function photoFrame(room, where = null) {
  const view = photoViewOf(room, where);

  if (!view) return null;

  const [x, z] = view.at, back = (view.face + 180) % 360, half = PHOTO_HFOV / 2 + 6, relTo = (az, base) => ((az - base + 540) % 360) - 180;
  const items = [
    ...Object.values(FIXTURES[room] || {}).map((f) => ({ n: f.n, at: f.at })),
    ...WINDOWS.filter((w) => w.room === room).map((w) => ({ n: w.name, at: w.at, win: true })),
    ...DOORS.filter((d) => d.rooms.includes(room)).map((d) => ({ n: d.name, at: d.at }))
  ];
  const place = (it) => {
    const dx = it.at[0] - x, dz = it.at[1] - z, az = ((Math.atan2(dx, -dz) * 180) / Math.PI + 360) % 360;

    return { ...it, m: Math.hypot(dx, dz), rel: relTo(az, back), relFace: relTo(az, view.face) };
  };

  const all = items.map(place).sort((a, b) => a.m - b.m); // 看鱼间的全景窗是一大片，按弧每 20° 取一个点算拍不拍得到
  const windows = [...all.filter((it) => it.win), ...(room === 'fishroom' ? Array.from({ length: Math.round((PANORAMA.az1 - PANORAMA.az0) / 20) + 1 }, (_, i) => { const a = ((PANORAMA.az0 + i * 20) * Math.PI) / 180;

 return place({ win: true, at: [Math.sin(a) * FLOOR_R[0], -Math.cos(a) * FLOOR_R[0]] }); }) : [])];
  const inFrame = all.filter((it) => it.m > 0.6 && Math.abs(it.rel) <= half).slice(0, 6), behind = { 左边: [], 正中: [], 右边: [] };

  for (const it of inFrame) behind[it.rel > 12 ? '右边' : it.rel < -12 ? '左边' : '正中'].push(it.n);

  const front = view.lying ? [] : all.filter((it) => it.m > 0.15 && Math.abs(it.relFace) <= 60).sort((a, b) => Number(Boolean(b.win)) - Number(Boolean(a.win))).slice(0, 3).map((it) => it.n);

  return { view, behind, front, windowBehind: windows.some((it) => Math.abs(it.rel) <= half), frontWindow: !view.lying && windows.some((it) => Math.abs(it.relFace) <= 60) };
}

/** 给生图的场景描述（屋里）：屋子什么样、背景左中右、眼前的不进画面。室外、不认识的屋子回 ''（用陈设那段）。 */
export function photoScene(room, where = null) {
  const f = photoFrame(room, where);

  if (!f || f.view.outdoor) return '';

  const slots = Object.entries(f.behind).filter(([, v]) => v.length).map(([k, v]) => `画面${k}是${v.join('、')}`);
  const look = [shapeOf(room), ROOM_LOOK[room]].filter(Boolean).join('，');
  const back = slots.length > 0 ? `背景是她身后：${slots.join('；')}，只有这些大件，图里没有的不要添` : '她身后就是一面素墙，背景就是这面墙，不要添家具';
  const front = f.front.length > 0 ? `她面朝${f.front.join('、')}，这些在镜头后面，这张照片里看不到${f.frontWindow ? '，也看不到窗外' : ''}。${f.windowBehind ? '' : '她身后的墙是实心的，没有窗。'}` : '';

  return `${look ? `${look}。` : ''}${back}。${front}`;
}

/** 路上的事：穿过哪些门、上下几级台阶、爬没爬梯子、多少步。route 是 walkRoute 的结果。 */
// 2026-12-19 直通电梯：井道里那几段（两头都是 lift 点）不算台阶、不算梯子，记坐了几层、往上还是往下
const floorAtY = (y) => [4, 3, 2, 1, 0].find((k) => y >= F[k] - 0.25) ?? 0;
function routeFacts(route) {
  const doors = [];
  let up = 0, down = 0, ladder = 0, flat = 0, lift = 0, liftUp = 0;

  for (let i = 1; i < route.pts.length; i++) {
    const a = route.pts[i - 1].at, b = route.pts[i].at, dy = b[1] - a[1], run = Math.hypot(b[0] - a[0], b[2] - a[2]);

    if (route.pts[i - 1].lift && route.pts[i].lift) { const n = floorAtY(b[1]) - floorAtY(a[1]); lift += Math.abs(n); liftUp += n; continue; }

    if (Math.abs(dy) > 1.2 && run < 0.5) ladder += Math.abs(dy); // 竖着上去的是梯子
    else if (dy > 0.02) { up += dy; flat += run; } else if (dy < -0.02) { down -= dy; flat += run; } else flat += run;

    const f = [0, 1, 2, 3].find((k) => Math.abs(b[1] - F[k]) < 0.05);

    if (f != null) { const hit = DOORS.find((d) => d.floor === f && Math.hypot(d.at[0] - b[0], d.at[1] - b[2]) < 0.4);

 if (hit && doors.at(-1) !== hit.name) doors.push(hit.name); }
  }

  return { doors, up: Math.round(up / 0.2), down: Math.round(down / 0.2), ladder: R1(ladder), steps: stepsOf(flat), lift, liftUp };
}

/** 秒数说成人话。 */
/** 坐电梯要几秒：等门、进出 12 秒，一层 4 秒。 */
const liftSeconds = (n) => (n > 0 ? 12 + 4 * n : 0);
const secondsText = (steps, stairs, ladder, lift = 0) => { const s = Math.round(steps * 0.55 + stairs * 0.6 + ladder * 2 + liftSeconds(lift));

 return s < 20 ? '几秒钟的事' : s < 45 ? '半分钟左右' : s < 90 ? '一分来钟' : `大约 ${Math.round(s / 60)} 分钟`; };

/** 换屋子走过去要几秒（2026-11-13 走路要花时间：home.js 的 goTo 照这个算她什么时候走到）。跟 walkText 说的同一个数。 */
export function walkSeconds(fromRoom, fromWhere, toRoom, toWhere = null) {
  const a = spotIn(fromRoom, fromWhere), b = spotIn(toRoom, toWhere);

  if (!a || !b || fromRoom === toRoom) return 0;

  const f = routeFacts(walkRoute(fromRoom, [a[0], footY(fromRoom), a[1]], toRoom, [b[0], footY(toRoom), b[1]]));

  return Math.round(f.steps * 0.55 + (f.up + f.down) * 0.6 + f.ladder * 2 + liftSeconds(f.lift));
}

/** 换屋子走过去这一路：「穿过厨房门、北门，上了 18 级台阶，一共 41 步，半分钟左右」。 */
export function walkText(fromRoom, fromWhere, toRoom, toWhere = null) {
  const a = spotIn(fromRoom, fromWhere), b = spotIn(toRoom, toWhere);

  if (!a || !b || fromRoom === toRoom) return '';

  const route = walkRoute(fromRoom, [a[0], footY(fromRoom), a[1]], toRoom, [b[0], footY(toRoom), b[1]]);
  const f = routeFacts(route), bits = [];

  if (f.doors.length > 0) bits.push(`穿过${f.doors.join('、')}`);
  if (f.up) bits.push(`上了 ${f.up} 级台阶`);
  if (f.down) bits.push(`下了 ${f.down} 级台阶`);
  if (f.ladder) bits.push(`爬了 ${f.ladder} 米的梯子，梯子边一路亮着小灯`);
  if (f.lift) bits.push(`坐电梯${f.liftUp > 0 ? '上' : '下'}了 ${f.lift} 层`);

  bits.push(`一共 ${f.steps} 步，${secondsText(f.steps, f.up + f.down, f.ladder, f.lift)}`);

  return `走过去：${bits.join('，')}。`;
}

/** 一个人在岛上的室外：说方向和走多远，不说楼层和门。 */
function openAirText(myRoom, a, otherRoom, b, name) {
  const f = routeFacts(walkRoute(myRoom, [a[0], F[1], a[1]], otherRoom, [b[0], F[1], b[1]]));
  const hear = f.steps <= 25 ? '说话听得见' : f.steps <= 70 ? '喊一声听得见' : '隔得远，喊也听不见，走过去或者发消息';
  const place = OPEN_AIR.includes(otherRoom) ? `在外面，往${directionWord(b[0] - a[0], b[1] - a[1])}边` : '在屋里';

  return `${name}${place}，走过去 ${f.steps} 步；${hear}。`;
}

/** 对方离我多远、隔着什么、说话听不听得见。给 look 用。 */
export function relationText(myRoom, myWhere, otherRoom, otherWhere, name) {
  const a = spotIn(myRoom, myWhere), b = spotIn(otherRoom, otherWhere);

  if (!a || !b) return '';

  if (myRoom === otherRoom) { const m = Math.hypot(b[0] - a[0], b[1] - a[1]);

 return `${name}跟你一屋，在你${directionWord(b[0] - a[0], b[1] - a[1])}边 ${stepsOf(m)} 步，说话不用抬声。`; }

  if (OPEN_AIR.includes(myRoom) || OPEN_AIR.includes(otherRoom)) return openAirText(myRoom, a, otherRoom, b, name);

  const fa = floorOf(myRoom), fb = floorOf(otherRoom), yOf = (k) => F[k] ?? F[1];
  const f = routeFacts(walkRoute(myRoom, [a[0], yOf(fa), a[1]], otherRoom, [b[0], yOf(fb), b[1]]));
  const gap = Math.abs((fa ?? 1) - (fb ?? 1)), doors = f.doors.length, stairs = f.up + f.down;
  const up = fb > fa ? '楼上' : '楼下';
  const hear = gap === 0 ? (doors <= 1 ? '门开着，说话听得见' : doors === 2 ? '隔了两道门，喊一声听得见' : '隔得远，要喊才听得见') : gap === 1 ? '隔一层，喊一声听得见' : '隔着好几层，喊也听不见，走过去或者发消息';
  const place = gap === 0 ? (doors <= 1 ? '就隔壁' : `这一层，隔着 ${doors} 道门`) : `在${up}，隔 ${gap} 层`;

  return `${name}${place}，走过去 ${f.steps} 步${stairs ? `加 ${stairs} 级台阶` : ''}${f.lift ? `，坐电梯 ${f.lift} 层` : ''}${f.ladder ? '还要爬梯子' : ''}；${hear}。`;
}

/**
 * 2026-12-19 这一趟换楼层，走楼梯的有几层、坐电梯的有几层（身体核心按这个算上下楼磕碰：坐电梯不会踩空）。
 * 认不出的屋子返回 null（照旧当走楼梯）。
 */
export function floorsBy(fromRoom, toRoom) {
  const fa = floorOf(fromRoom), fb = floorOf(toRoom), a = spotIn(fromRoom), b = spotIn(toRoom);

  if (fa == null || fb == null || !a || !b || fromRoom === toRoom) return null;

  const f = routeFacts(walkRoute(fromRoom, [a[0], F[fa] ?? F[1], a[1]], toRoom, [b[0], F[fb] ?? F[1], b[1]]));

  return { lift: f.lift, stairs: Math.max(0, Math.abs(fb - fa) - f.lift) };
}

/** 叫醒那段用的一个词：同屋 / 隔壁 / 楼上 / 楼下。 */
export function relationWord(myRoom, otherRoom) {
  if (myRoom === otherRoom) return '跟你一屋';
  if (OPEN_AIR.includes(otherRoom)) return '在外面';
  if (OPEN_AIR.includes(myRoom)) return '在屋里';

  const fa = floorOf(myRoom), fb = floorOf(otherRoom);

  if (fa == null || fb == null) return '';
  if (fa !== fb) return `${fb > fa ? '楼上' : '楼下'}，隔 ${Math.abs(fb - fa)} 层`;

  return DOORS.some((d) => d.rooms.includes(myRoom) && d.rooms.includes(otherRoom)) ? '隔壁' : '同一层';
}
