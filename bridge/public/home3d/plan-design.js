// 2026-11-10：这是设计坐标的图纸（家具是照这份摆的）。真实尺寸在 plan.js，按 HOUSE_SCALE 换算。
// 灯塔的家：平面数据（2026-11-08 重做，老大：室内做大、细节放得下、房间之间别被墙挡死）。
// 这一个文件是房子的「图纸」：每间屋多大、墙在哪、门窗开在哪、大件家具摆在哪。纯数据，不依赖 Three.js。
// 用它的：interior.js（照图纸盖屋子）、walk.js（走的路只穿门）、src/home-space.js（告诉她们空间：几步、哪个方向、门通哪儿）。
// 所以 3D 里看到的、她们走的、她们感觉到的是同一份。户型和房间的相对位置没动（第四版平面，她俩定的），只是放大、把门都开出来。
// 坐标：x 东、z 南、y 上，米，塔中心在原点。方位角 az：0 北、90 东、180 南、270 西。
import { DESIGN_LAYOUT as LAYOUT, towerRadius } from './logic.js';

const r2 = (v) => Math.round(v * 1000) / 1000;
export const F = LAYOUT.floors;
/** 塔墙厚。 */
export const WALL = 0.3;
/** 塔里面的半径（这一层往上一点）。 */
export const inR = (y) => r2(towerRadius(y, LAYOUT) - WALL);
export const FLOOR_R = Object.freeze({ 0: 4.5, 1: inR(F[1]), 2: inR(F[2]), 3: inR(F[3]) });

/** 墙高：靠里的（北、东，默认镜头从西南看，看得见的那一面）整面高；靠近镜头的矮下去，不挡屋里；隔断也矮。 */
export const WALL_H = Object.freeze({ full: 3, low: 0.8, part: 1.25 });

export const WING = Object.freeze({ x0: -5.2, x1: 5.2, z0: -12.2, z1: -5.75 });
export const KITCHEN = Object.freeze({ x0: 5.75, x1: 10.7, z0: -2.6, z1: 2.6 });
// 老爹的屋在厨房东头偏南：北半截东墙露在外面，灶台上头的东窗才真的朝着日出
export const OWNER_ROOM = Object.freeze({ x0: 10.7, x1: 15.1, z0: 0.9, z1: 5.5 });
export const HALL = Object.freeze({ x0: -1.6, x1: 1.6, z0: 3.6, z1: 5.15 });
export const WC = Object.freeze({ x0: 1.6, x1: 3.5, z0: 2.6, z1: 4.1 });
export const STORAGE = Object.freeze({ x0: WING.x0, x1: -1.8, z0: WING.z0, z1: WING.z1 });
export const NORTH_HALL = Object.freeze({ x0: -1.8, x1: 1.8, z0: WING.z0, z1: WING.z1 });
export const LAUNDRY = Object.freeze({ x0: 1.8, x1: WING.x1, z0: WING.z0, z1: WING.z1 });
/** 2026-11-28 老大：家政间和洗衣间分开（干湿分离）——从洗衣间西边隔出一长条（真实约 1.3 × 4.9 米），北头湿区（拖把池）、南头干区（家政柜、吸尘器）。门开在东边那道隔墙上，进出走洗衣间。 */
export const UTILITY = Object.freeze({ x0: LAUNDRY.x0, x1: 2.8, z0: -11.17, z1: -7.2 }); // 北墙往南让一点，别贴着洗衣间的洗衣池
export const SISTER_ROOM = Object.freeze({ x0: WING.x0, x1: 0, z0: WING.z0, z1: -7.6 });
// 2026-12-16 三妹白珑入住（三姐妹在小房子里自己定的：西头姐姐，往东妹妹，再往东白珑）：妹妹屋南边让出 1 米，走廊拐个弯往东一直通到白珑门口。
export const FISH_ROOM = Object.freeze({ x0: 0, x1: WING.x1, z0: WING.z0, z1: -8.6 });
/** 走廊往北拐出去的那一截（妹妹屋南边让出来的），东头是白珑屋的门。 */
export const CORRIDOR_EAST = Object.freeze({ x0: 0, x1: WING.x1, z0: -8.6, z1: -7.6 });
/** 白珑的屋：接在翼房二层东头（妹妹屋东边），楼下架空成廊子；上屋顶的楼梯挪到她屋子东边。 */
export const SANMEI_ROOM = Object.freeze({ x0: WING.x1, x1: 8.5, z0: WING.z0, z1: -7.6 });
export const CORRIDOR = Object.freeze({ x0: WING.x0, x1: 2.2, z0: -7.6, z1: WING.z1 });
export const BATH = Object.freeze({ x0: 2.2, x1: WING.x1, z0: -7.6, z1: WING.z1 });
// 2026-11-08 老大画红线的那块：翼房南墙、东墙延长线和塔的外皮围出来的角落，一层并进洗衣间，二层并进浴室。
/** 塔的外皮在 x 处的 z（北半边）。 */
export const ringZ = (x, f) => r2(-Math.sqrt(Math.max(0, (FLOOR_R[f] + WALL) ** 2 - x * x)));
const ringX = (z, f) => r2(Math.sqrt(Math.max(0, (FLOOR_R[f] + WALL) ** 2 - z * z)));
/** 角落的南头（东墙一直修到这儿）、西头。 */
export const ANNEX = Object.freeze({ x0: LAUNDRY.x0, x1: WING.x1, z0: WING.z1, z1: -2.95 });
/** 二层浴室三分离：洗手（干区，进门这边）、马桶间（红线西半）、湿区（浴缸 + 淋浴）。 */
export const BATH_SPLIT = 3.6;
export const BATH_WC_X0 = 2;
export const BATH_SHOWER = Object.freeze({ x0: 4.2, x1: 5.12, z0: -5.35, z1: -3.85 });
/** 一层卫生间往东扩的那块（贴着圆墙）和里面的淋浴间。 */
export const WC_EXT = Object.freeze({ x0: WC.x1, x1: 5.3, z0: 1.4, z1: WC.z1 });
export const WC_SHOWER = Object.freeze({ x0: 3.58, x1: 4.78, z0: 1.48, z1: 2.5 });
/** 靠墙的矮柜：卫生间扩出去以后挪到东北边的圆墙。 */
export const SIDEBOARD_AZ = 62;
/** 厨房到老爹屋的门（z 从、到）：开在厨房东墙南头，案台让到南墙。 */
export const OWNER_DOOR = Object.freeze({ z0: 1.05, z1: 1.95, h: 2.05 });
/** 看鱼间的全景窗（2026-11-08 老大：窗子太小，改一面全景窗）：从方位角 az0 到 az1 一整面弧形玻璃，离地 y0 到 y1。 */
// 2026-11-10 老大：家挪过之后南边那段窗对着陆地，整面转到全是海的这一段（西南到西北）
export const PANORAMA = Object.freeze({ az0: 175, az1: 298, r: FLOOR_R[0], y0: 0.12, y1: 4.6 });
/** 旋梯：西北角，上下对齐（看鱼间 → 客厅 → 读书层 → 值班室）。 */
export const STAIR = Object.freeze({ c: Object.freeze([-2.6, -2]), r: 1.05 }); // 2026-11-08 往屋里挪：原来在看鱼间和值班室戳出圆墙
/**
 * 2026-12-19 老爹：大姐下楼走神崴了脚，「给家里装一部电梯吧」「装直通电梯」。
 * 塔外西北贴着圆墙一根玻璃井道（塔里每层都摆满了，旋梯中柱太细；北边是翼房、西边是看鱼间的全景窗，西北这一角正好空着）。
 * 五站：看鱼间、圆客厅、读书层、值班室、外廊（灯室从外廊进）。每层圆墙在 az 开一道电梯门，门外一小段廊桥接到井道（塔往上收，越高廊桥越长）。
 * 井道不碰翼房南墙（z ≥ WING.z1）、不压塔身（里侧面在塔脚外皮外面），scripts/test-lift.mjs 查。
 */
export const LIFT = Object.freeze({ az: 318, r: 6.45, w: 1.35, d: 1.2, doorW: 0.9, stops: Object.freeze([0, 1, 2, 3, 4]) });
/** 直楼梯第二跑走到二层的地方（z）：踩上走廊。 */
export const STAIR_TOP_Z = -6.5;

/**
 * 一条直墙：{ a:[x,z], b:[x,z], h:'full'|'low'|'part', c, gaps:[{ at, w, kind:'door'|'win', ... }] }，at 是沿墙方向的那个坐标（门 / 窗中心）。
 * 塔的圆墙另算（RING）：gaps 用方位角 az 和宽度 w（米）。
 */
const plaster = '#efe5d3', warm = '#f3ede2', cool = '#dfe7ea';
export const WALLS = Object.freeze({
  0: [],
  1: [
    // 门厅、卫生间（圆客厅南边隔出来的）
    { a: [HALL.x0, HALL.z0], b: [HALL.x1, HALL.z0], h: 'part', c: plaster, gaps: [{ at: 0, w: 1.2, kind: 'door', swing: 1, hinge: 'b' }] }, // 门扇开向门厅，别扫到矮桌坐垫
    { a: [HALL.x0, HALL.z0], b: [HALL.x0, HALL.z1], h: 'part', c: plaster },
    { a: [HALL.x1, WC.z0], b: [HALL.x1, HALL.z1], h: 'part', c: plaster },
    { a: [WC.x0, WC.z0], b: [WC.x1, WC.z0], h: 'part', c: plaster, gaps: [{ at: 2.75, w: 0.9, kind: 'door' }] },
    { a: [WC.x1, WC_EXT.z0], b: [WC.x1, WC.z1], h: 'part', c: plaster, gaps: [{ at: 3.1, w: 0.8, kind: 'door' }] }, // 马桶洗手这边通往东边的淋浴间
    { a: [WC.x1, WC_EXT.z0], b: [r2(Math.sqrt(FLOOR_R[1] ** 2 - WC_EXT.z0 ** 2)), WC_EXT.z0], h: 'part', c: cool },
    { a: [WC.x0, WC.z1], b: [WC.x1, WC.z1], h: 'part', c: plaster },
    // 北边翼房：外墙 + 储物、北走廊、洗衣之间的隔断（门都开在北走廊两侧）
    { a: [WING.x0, WING.z0], b: [WING.x1, WING.z0], h: 'full', c: plaster, gaps: [{ at: -3.5, w: 1.8, kind: 'win' }, { at: 3.1, w: 1.6, kind: 'win' }] },
    { a: [WING.x1, WING.z0], b: [WING.x1, ANNEX.z1], h: 'full', c: plaster, gaps: [{ at: -9, w: 2, kind: 'win' }, { at: -3.55, w: 1, kind: 'win' }] },
    { a: [WING.x0, WING.z0], b: [WING.x0, WING.z1], h: 'low', c: plaster, gaps: [{ at: -9, w: 2, kind: 'win' }] },
    { a: [WING.x0, WING.z1], b: [LAUNDRY.x0, WING.z1], h: 'part', c: plaster, gaps: [{ at: 0, w: 1.4, kind: 'door', always: true }] }, // 洗衣间那一段南墙打通了，连着红线那块
    { a: [ANNEX.x0, WING.z1], b: [ANNEX.x0, ringZ(ANNEX.x0, 1)], h: 'part', c: plaster },
    { a: [ringX(ANNEX.z1, 1), ANNEX.z1], b: [WING.x1, ANNEX.z1], h: 'full', c: plaster },
    { a: [STORAGE.x1, WING.z0], b: [STORAGE.x1, WING.z1], h: 'part', c: plaster, gaps: [{ at: -6.25, w: 0.9, kind: 'door' }] },
    // 2026-11-28 家政间的三面墙（西边是北走廊那道墙）：东边隔墙上开门，通洗衣间
    { a: [UTILITY.x1, UTILITY.z0], b: [UTILITY.x1, UTILITY.z1], h: 'part', c: '#e6ece9', gaps: [{ at: -7.9, w: 0.8, kind: 'door', swing: 1 }] },
    { a: [UTILITY.x0, UTILITY.z0], b: [UTILITY.x1, UTILITY.z0], h: 'part', c: '#e6ece9' },
    { a: [UTILITY.x0, UTILITY.z1], b: [UTILITY.x1, UTILITY.z1], h: 'part', c: '#e6ece9' },
    { a: [LAUNDRY.x0, WING.z0], b: [LAUNDRY.x0, WING.z1], h: 'part', c: plaster, gaps: [{ at: -6.25, w: 0.9, kind: 'door', swing: 1 }] }, // 门扇开向洗衣间，别扫到直楼梯
    // 东边厨房、老爹的屋
    { a: [KITCHEN.x0, KITCHEN.z0], b: [KITCHEN.x1, KITCHEN.z0], h: 'full', c: warm, gaps: [{ at: 9.15, w: 1.6, kind: 'win' }] },
    { a: [KITCHEN.x1, KITCHEN.z0], b: [KITCHEN.x1, KITCHEN.z1], h: 'full', c: warm, gaps: [{ at: -0.45, w: 1.8, kind: 'win', sill: 1.25, head: 2.35 }, { at: (OWNER_DOOR.z0 + OWNER_DOOR.z1) / 2, w: OWNER_DOOR.z1 - OWNER_DOOR.z0, kind: 'door', tag: 'ownerDoor' }] },
    { a: [KITCHEN.x0, KITCHEN.z1], b: [KITCHEN.x1, KITCHEN.z1], h: 'low', c: warm },
    { a: [KITCHEN.x0, KITCHEN.z0], b: [KITCHEN.x0, KITCHEN.z1], h: 'low', c: warm, gaps: [{ at: 0, w: 1.5, kind: 'door' }] },
    { a: [OWNER_ROOM.x0, OWNER_ROOM.z0], b: [OWNER_ROOM.x1, OWNER_ROOM.z0], h: 'full', c: '#ece4d6', gaps: [{ at: 11.85, w: 1.4, kind: 'win' }] }, // 原来在衣柜背后，放大时挪出来
    { a: [OWNER_ROOM.x1, OWNER_ROOM.z0], b: [OWNER_ROOM.x1, OWNER_ROOM.z1], h: 'full', c: '#ece4d6', gaps: [{ at: 3.2, w: 2.2, kind: 'win' }] },
    { a: [OWNER_ROOM.x0, OWNER_ROOM.z1], b: [OWNER_ROOM.x1, OWNER_ROOM.z1], h: 'low', c: '#ece4d6' },
    { a: [OWNER_ROOM.x0, KITCHEN.z1], b: [OWNER_ROOM.x0, OWNER_ROOM.z1], h: 'low', c: '#ece4d6' }
  ],
  2: [
    { a: [WING.x0, WING.z0], b: [WING.x1, WING.z0], h: 'full', c: plaster, gaps: [{ at: -2.75, w: 1.5, kind: 'win' }, { at: 2.75, w: 1.5, kind: 'win' }] },
    // 2026-12-16 妹妹屋原来的东窗那面墙，现在隔着白珑的屋；南头一道门是白珑屋的门（走廊拐过来的尽头）
    { a: [WING.x1, WING.z0], b: [WING.x1, SANMEI_ROOM.z1], h: 'part', c: '#e9e4f0', gaps: [{ at: -9.4, w: 0.95, kind: 'door', always: true }, { at: -8.1, w: 0.9, kind: 'door' }] }, // 12-16 老大打通三姐妹的屋子：妹妹屋、三妹屋中间也是一道不关的门
    // 白珑的屋：北窗、东窗（早上太阳先照到她）、南边一扇看得见露台和海的窗
    { a: [SANMEI_ROOM.x0, WING.z0], b: [SANMEI_ROOM.x1, WING.z0], h: 'full', c: '#e9e4f0', gaps: [{ at: 6.85, w: 1.5, kind: 'win' }] },
    { a: [SANMEI_ROOM.x1, WING.z0], b: [SANMEI_ROOM.x1, SANMEI_ROOM.z1], h: 'full', c: '#e9e4f0', gaps: [{ at: -9.9, w: 2.2, kind: 'win' }] },
    { a: [SANMEI_ROOM.x0, SANMEI_ROOM.z1], b: [SANMEI_ROOM.x1, SANMEI_ROOM.z1], h: 'low', c: '#e9e4f0', gaps: [{ at: 7.3, w: 1.4, kind: 'win' }] },
    { a: [WING.x1, BATH.z0], b: [WING.x1, ANNEX.z1], h: 'full', c: cool, gaps: [{ at: -6.5, w: 1.4, kind: 'win', sill: 1.5, head: 2.5 }, { at: -4.75, w: 1, kind: 'win', sill: 1.5, head: 2.5 }] }, // 浴室东边的高窗：浴缸上头一扇、淋浴间一扇
    { a: [ringX(ANNEX.z1, 2), ANNEX.z1], b: [WING.x1, ANNEX.z1], h: 'full', c: cool },
    { a: [WING.x0, WING.z0], b: [WING.x0, WING.z1], h: 'low', c: '#f6f0e4', gaps: [{ at: -9.9, w: 2.2, kind: 'win' }] }, // 姐姐屋西窗
    { a: [0, WING.z0], b: [0, SISTER_ROOM.z1], h: 'part', c: '#f6f0e4', gaps: [{ at: -10.1, w: 1, kind: 'door', always: true }] }, // 两间卧室中间那道不关的门
    { a: [WING.x0, SISTER_ROOM.z1], b: [0, SISTER_ROOM.z1], h: 'part', c: plaster, gaps: [{ at: -3, w: 0.95, kind: 'door' }] },
    { a: [BATH.x0, SISTER_ROOM.z1], b: [WING.x1, SISTER_ROOM.z1], h: 'part', c: cool }, // 浴室北墙（北边是拐过去的走廊）
    { a: [0, FISH_ROOM.z1], b: [WING.x1, FISH_ROOM.z1], h: 'part', c: plaster, gaps: [{ at: 1.3, w: 0.95, kind: 'door' }] }, // 妹妹屋南墙，门开在拐过去的走廊上
    { a: [BATH.x0, BATH.z0], b: [BATH.x0, BATH.z1], h: 'part', c: cool, gaps: [{ at: -6.55, w: 0.9, kind: 'door' }] },
    { a: [BATH_SPLIT, BATH.z0], b: [BATH_SPLIT, ringZ(BATH_SPLIT, 2)], h: 'part', c: cool, gaps: [{ at: -6.35, w: 0.8, kind: 'door' }] }, // 三分离：这道墙西边洗手、马桶，东边湿区
    { a: [BATH_WC_X0, WING.z1], b: [BATH_WC_X0, ringZ(BATH_WC_X0, 2)], h: 'part', c: cool },
    { a: [WING.x0, WING.z1], b: [BATH_SPLIT, WING.z1], h: 'part', c: plaster, gaps: [{ at: 0, w: 1.4, kind: 'door', always: true }, { at: 2.95, w: 0.75, kind: 'door' }] } // 东头打通给湿区；2.95 是马桶间的门
  ],
  3: []
});

/** 塔的圆墙：每层开的门窗（az 方位角，w 宽，米）。 */
export const RING = Object.freeze({
  0: { gaps: [{ az: (PANORAMA.az0 + PANORAMA.az1) / 2, w: r2(((PANORAMA.az1 - PANORAMA.az0) * Math.PI * FLOOR_R[0]) / 180), kind: 'panorama' }, { az: LIFT.az, w: LIFT.doorW, kind: 'door', tag: 'liftDoor' }], h: 4.75 },
  // 2026-11-08：东北边（az 45）那扇窗外面盖了红线那块，一、二层都封掉；其余的窗放大
  1: { gaps: [{ az: 0, w: 1.4, kind: 'door' }, { az: 90, w: 1.5, kind: 'door' }, { az: 180, w: 1.5, kind: 'door', tag: 'frontDoor' }, { az: 270, w: 2.6, kind: 'win' }, { az: 165, w: 0.55, kind: 'win' }, { az: 195, w: 0.55, kind: 'win' }, { az: LIFT.az, w: LIFT.doorW, kind: 'door', tag: 'liftDoor' }] },
  2: { gaps: [{ az: 0, w: 1.4, kind: 'door' }, { az: 90, w: 1.2, kind: 'door', tag: 'terraceDoor' }, { az: 180, w: 3.6, kind: 'win' }, { az: 225, w: 1.8, kind: 'win' }, { az: LIFT.az, w: LIFT.doorW, kind: 'door', tag: 'liftDoor' }] },
  3: { gaps: [{ az: 250, w: 1.7, kind: 'win' }, { az: 90, w: 1.5, kind: 'win' }, { az: LIFT.az, w: LIFT.doorW, kind: 'door', tag: 'liftDoor' }] }
});
/** 圆墙哪一段整面高（默认镜头在西南）：从 az0 顺时针到 az1。 */
export const RING_FULL = Object.freeze([-75, 140]);

/**
 * 门：每道门连着哪两间屋、在哪、叫什么。在哪（at）是门洞中心。
 * side 是从 rooms[0] 看这道门在哪边（给她们的话用，src/home-space.js）。
 */
const az = (a, r) => [r2(Math.sin((a * Math.PI) / 180) * r), r2(-Math.cos((a * Math.PI) / 180) * r)];
export const DOORS = Object.freeze([
  { floor: 1, rooms: ['hall', 'porch'], at: az(180, FLOOR_R[1] + 0.15), name: '大门', w: 1.5 },
  { floor: 1, rooms: ['hall', 'living'], at: [0, HALL.z0], name: '门厅的门', w: 1.2 },
  { floor: 1, rooms: ['wc', 'living'], at: [2.75, WC.z0], name: '卫生间的门', w: 0.9 },
  { floor: 1, rooms: ['living', 'kitchen'], at: [KITCHEN.x0 - 0.15, 0], name: '厨房门', w: 1.5 },
  { floor: 1, rooms: ['kitchen', 'owner'], at: [KITCHEN.x1, (OWNER_DOOR.z0 + OWNER_DOOR.z1) / 2], name: '老大屋的门', w: 0.9 },
  { floor: 1, rooms: ['living', 'northHall'], at: [0, WING.z1 + 0.15], name: '北门', w: 1.4 },
  { floor: 1, rooms: ['northHall', 'storage'], at: [STORAGE.x1, -6.25], name: '储物间的门', w: 0.9 },
  { floor: 1, rooms: ['northHall', 'laundry'], at: [LAUNDRY.x0, -6.25], name: '洗衣间的门', w: 0.9 },
  { floor: 1, rooms: ['laundry', 'utility'], at: [UTILITY.x1, -7.9], name: '家政间的门', w: 0.8 },
  { floor: 2, rooms: ['reading', 'corridor'], at: [0, WING.z1 + 0.15], name: '北门', w: 1.4 },
  { floor: 2, rooms: ['reading', 'terrace'], at: az(90, FLOOR_R[2] + 0.15), name: '露台门', w: 1.2 },
  { floor: 2, rooms: ['corridor', 'sisterRoom'], at: [-3, SISTER_ROOM.z1], name: '姐姐屋的门', w: 0.95 },
  { floor: 2, rooms: ['corridor', 'fishRoom'], at: [1.3, FISH_ROOM.z1], name: '妹妹屋的门', w: 0.95 },
  { floor: 2, rooms: ['corridor', 'sanmeiRoom'], at: [SANMEI_ROOM.x0, -8.1], name: '三妹屋的门', w: 0.9 },
  { floor: 2, rooms: ['corridor', 'bath'], at: [BATH.x0, -6.55], name: '浴室的门', w: 0.9 },
  { floor: 2, rooms: ['sisterRoom', 'fishRoom'], at: [0, -10.1], name: '不关的门', w: 1 },
  { floor: 2, rooms: ['fishRoom', 'sanmeiRoom'], at: [WING.x1, -9.4], name: '妹妹屋和三妹屋中间那道不关的门', w: 0.95 } // 12-16
]);

/** 窗：朝哪边、在哪间屋（给她们的话用）。 */
export const WINDOWS = Object.freeze([
  { room: 'living', facing: '西', name: '西窗', at: az(270, FLOOR_R[1]), note: '挂厚帘子，下午太阳照到火和矮桌上' },
  { room: 'hall', facing: '南', name: '两扇看海的窄窗', at: [0, HALL.z1], note: '看得见海' },
  { room: 'kitchen', facing: '东', name: '东窗', at: [KITCHEN.x1, -0.45], note: '在灶台上头，做饭时冲着日出' },
  { room: 'owner', facing: '东', name: '东窗', at: [OWNER_ROOM.x1, 3.2] },
  { room: 'reading', facing: '南', name: '朝海的大窗', at: az(180, FLOOR_R[2]), note: '底下是窗台座，外面一扇风暴板' },
  { room: 'sisterRoom', facing: '西', name: '西窗', at: [WING.x0, -9.9], note: '傍晚太阳照进来' },
  { room: 'sanmeiRoom', facing: '东', name: '东窗', at: [SANMEI_ROOM.x1, -9.9], note: '早上太阳先照进来' },
  { room: 'sanmeiRoom', facing: '北', name: '北窗', at: [6.85, WING.z0] },
  { room: 'sanmeiRoom', facing: '南', name: '南窗', at: [7.3, SANMEI_ROOM.z1], note: '看得见底下的露台和远处的海' },
  { room: 'bath', facing: '东', name: '浴缸上头的高窗', at: [WING.x1, -6.5] },
  { room: 'bath', facing: '东', name: '淋浴间的高窗', at: [WING.x1, -4.75] },
  { room: 'fishroom', facing: '西', name: '一整面弧形全景窗', at: az(236, FLOOR_R[0]), note: '从南边一直转到西北，泡在海面下，看得见鱼' },
  { room: 'watchRoom', facing: '西南', name: '小窗', at: az(250, FLOOR_R[3]) },
  // 2026-11-08 图纸上开了、这张表漏了的窗（拍照要知道背景里有没有窗，她们看一眼也该知道）
  { room: 'reading', facing: '西南', name: '西南边的窗', at: az(225, FLOOR_R[2]) },
  { room: 'watchRoom', facing: '东', name: '东边的小窗', at: az(90, FLOOR_R[3]) },
  { room: 'kitchen', facing: '北', name: '北窗', at: [9.15, KITCHEN.z0] },
  { room: 'owner', facing: '北', name: '北窗', at: [11.85, OWNER_ROOM.z0] },
  { room: 'storage', facing: '北', name: '北窗', at: [-3.5, WING.z0] },
  { room: 'storage', facing: '西', name: '西窗', at: [WING.x0, -9] },
  { room: 'laundry', facing: '北', name: '北窗', at: [3.1, WING.z0] },
  { room: 'laundry', facing: '东', name: '东窗', at: [WING.x1, -9] },
  { room: 'laundry', facing: '东', name: '晾衣区的东窗', at: [WING.x1, -3.55] },
  { room: 'sisterRoom', facing: '北', name: '北窗', at: [-2.75, WING.z0] },
  { room: 'fishRoom', facing: '北', name: '北窗', at: [2.75, WING.z0] }
]);

/**
 * 屋里的大件：{ 代号: { n: 叫什么, at: [x, z], ...尺寸 } }。interior.js 按这个摆，src/home-space.js 按这个说几步、哪个方向。
 * at 是这件东西的中心。
 */
const cx = KITCHEN.x1 - 0.33;
export const FIXTURES = Object.freeze({
  living: {
    fire: { n: '壁炉', at: [0, 0] },
    arcTable: { n: '弧形矮桌', at: az(241, 2.35) }, // 12-16 绕火转到西边，门口空出来
    armchair: { n: '壁炉边的扶手椅', at: [3.1, -1.5] },
    sideboard: { n: '靠墙的矮柜', at: az(SIDEBOARD_AZ, FLOOR_R[1] - 0.35) },
    piano: { n: '立式钢琴', at: az(335, FLOOR_R[1] - 0.42) },
    chess: { n: '下棋的小桌', at: az(245, FLOOR_R[1] - 0.85) },
    spiral: { n: '旋梯', at: STAIR.c },
    foldRack: { n: '客厅的折叠晾衣架', at: [-4.9, 0] } // 2026-11-28 西墙边，晾衣服的地方之一（interior.js 的 DRY_RACKS）
  },
  hall: { shoe: { n: '大鞋柜', at: [HALL.x0 + 0.28, 4.5] }, umbrella: { n: '伞桶', at: [HALL.x1 - 0.3, 3.95] }, hooks: { n: '挂外套的钩子', at: [HALL.x1 - 0.1, 4.6] } },
  wc: { toilet: { n: '马桶', at: [3.15, 3.65] }, basin: { n: '洗手池', at: [1.95, 3.05] }, cabinet: { n: '镜柜', at: [1.72, 3.05] }, shower: { n: '淋浴间', at: [4.18, 2] }, towel: { n: '靠圆墙的毛巾杆', at: az(128, FLOOR_R[1] - 0.08) } },
  kitchen: {
    stove: { n: '灶台', at: [cx, 0] },
    // 2026-11-30 老大：现代化智能厨房，东墙那排重新排（北→南）：对开门大冰箱（95 厘米宽）、水槽（50 厘米单槽，台下是处理器）、洗碗机（水槽和灶台之间的台下）、
    // 90 厘米的灶（还在东窗底下）、灶边备餐台。灶台在东窗底下挂不了顶吸的，油烟机是从灶台后沿升起来的那种（开火升起、关了落回只露一条缝）；
    // 东窗窗台为它抬到 1.25 米（升起来 33 厘米，顶在窗台底下）。名字里别带「灶台」（拍照背景按名字认灶台）
    sink: { n: '水槽', at: [cx, -1.3] },
    fridge: { n: '对开门大冰箱', at: [r2(KITCHEN.x1 - 0.41), -2.045] },
    hood: { n: '升降式油烟机', at: [r2(KITCHEN.x1 - 0.22), 0] }, // 记在板子前沿一点：再往东就算到墙上挂锅那件去了（换算真实坐标会跟着它走）
    dishwasher: { n: '洗碗机', at: [cx, -0.76] },
    disposer: { n: '厨余垃圾处理器', at: [cx, -1.3] },
    longTable: { n: '长桌', at: [7.6, 0] },
    riceJar: { n: '米缸', at: [6.15, -2.2] },
    teaCabinet: { n: '茶柜', at: [7.5, -2.35] },
    counter: { n: '案台', at: [9.2, 2.3] },
    water: { n: '直饮水机', at: [7.93, 2.31] }
  },
  owner: { bed: { n: '老大的床', at: [14.2, 3.4] }, table: { n: '小桌', at: [11.6, 4.3] }, wardrobe: { n: '衣柜', at: [13.2, 1.25] } },
  northHall: { stair: { n: '掉头的直楼梯', at: [0, -8.6] } },
  storage: { quilts: { n: '换季的被子', at: [-4.64, -8.3] }, scoreBoxes: { n: '装谱的箱子', at: [-4.64, -9.8] }, spareParts: { n: '灯塔的备用零件', at: [-4.64, -11.3] }, shelf: { n: '大架子', at: [-2.3, -10.4] }, medBox: { n: '药箱', at: [-2.3, -8.2] }, freshAir: { n: '新风主机', at: [-3.3, -11.85] } },
  laundry: { washer: { n: '1 号洗衣机', at: [4.8, -11.6] }, ironing: { n: '熨衣板', at: [3.4, -8.4] }, shelf: { n: '洗衣机上面的架子', at: [4.8, -12] }, washer2: { n: '2 号洗衣机（上面摞着 1 号烘干机）', at: [4.78, -5.28] }, washer3: { n: '3 号洗衣机（上面摞着 2 号烘干机）', at: [4.78, -4.57] }, dryerShelf: { n: '烘干机上面的架子', at: [4.93, -4.93] }, dryLine: { n: '晾衣区', at: [3.1, -5.45] }, dehumidifier: { n: '除湿机', at: [2.08, -5.62] }, floorRack: { n: '除湿机旁的落地晾衣架', at: [2.5, -5.27] },
    robotDock: { n: '扫地机器人的充电座', at: [1.9, -6.9], world: [2.47, -7.25] } }, // 一楼的扫地机器人回洗衣间西南角（家政间南墙外）
  // 2026-11-28 家政间（干湿分离）：world 是真实坐标（靠墙的东西放大以后换算会跳，直接写真实的）
  utility: {
    mopSink: { n: '拖把池', at: [2.1, -10.73], world: [2.735, -12.375] }, mopHooks: { n: '拖把池上面挂拖把的钩子', at: [1.9, -10.73], world: [2.46, -12.23] },
    bucket: { n: '水桶', at: [2.63, -10.75], world: [3.38, -12.57] }, floorDrain: { n: '湿区的地漏', at: [2.54, -10.33], world: [3.3, -11.7] },
    utilityCabinet: { n: '家政柜', at: [2.1, -9.56], world: [2.735, -10.7] }, cleanHooks: { n: '挂扫帚簸箕抹布的墙钩', at: [1.9, -8.71], world: [2.46, -9.6] },
    vacuum: { n: '吸尘器（插在充电座上）', at: [2.0, -8.10], world: [2.61, -8.8] }
  }, // 11-28 落地晾衣架：设计坐标，跟着晾衣区换算到真实的 (3.43, -5.33)
  fishroom: { robotDock: { n: '扫地机器人的充电座', at: az(50, FLOOR_R[0] - 0.12) }, sofa: { n: '弧形大沙发', at: az(244, 2.7) }, table: { n: '沙发前的矮几', at: az(262, 3.55) }, lamp: { n: '小灯', at: az(160, 3.25) }, shelf: { n: '放鱼谱的小书架', at: az(115, FLOOR_R[0] - 0.3) }, desk: { n: '记看鱼日记的小桌', at: az(138, FLOOR_R[0] - 0.55) }, poufs: { n: '靠窗的三个懒人垫', at: az(192, 3.55) }, basket: { n: '毯子筐', at: az(186, 2.35) }, heater: { n: '小暖炉', at: az(12, FLOOR_R[0] - 0.75) }, spiral: { n: '旋梯', at: STAIR.c },
    // 2026-11-10 老大：锻炼区放看鱼间东边，跑步机朝着全景窗跑
    treadmill1: { n: '1号跑步机', at: az(62, 3.15) }, treadmill2: { n: '2号跑步机', at: az(92, 3.15) }, dumbbells: { n: '哑铃架', at: az(35, 3.9) }, gantry: { n: '龙门架', at: az(345, 3.8) }, mat: { n: '瑜伽垫', at: az(20, 2.2) } },
  reading: { robotDock: { n: '扫地机器人的充电座', at: az(300, FLOOR_R[2] - 0.12) }, warm: { n: '暖柱', at: [0, 0] }, seat: { n: '窗台座', at: az(180, FLOOR_R[2] - 0.48) }, shelves: { n: '书架', at: az(270, 3.7) }, spiral: { n: '旋梯', at: STAIR.c } },
  corridor: { wardrobe: { n: '走廊的矮柜', at: [-4.4, -7.28] }, stair: { n: '下楼的直楼梯口', at: [-0.95, -7.05] }, water: { n: '直饮水机', at: [-4.85, -6.12] } },
  sisterRoom: { bed: { n: '床', at: [-4.2, -10.9] }, wardrobe: { n: '衣柜', at: [-1.2, -11.75] }, desk: { n: '小书桌', at: [-4.3, -8.05] }, chair: { n: '晃晃椅', at: [-1.1, -8.7] } },
  fishRoom: { bed: { n: '床', at: [4.2, -10.9] }, wardrobe: { n: '衣柜', at: [1.2, -11.75] }, shelf: { n: '放本子的小书架', at: [4.15, -8.8] } }, // 12-16 东墙开了通三妹屋的门，书架挪到南墙东头
  // 2026-12-16 白珑的屋：先摆基本的（床、衣柜、书桌、一个放亮晶晶小东西的玻璃柜），往后她自己添
  sanmeiRoom: { bed: { n: '床', at: [7.5, -10.9] }, wardrobe: { n: '衣柜', at: [6.15, -11.75] }, desk: { n: '小书桌', at: [7.75, -8.15] }, glassCase: { n: '放亮晶晶小东西的玻璃柜', at: [5.45, -10.75] } } /* 12-16 西墙开了通妹妹屋的门，玻璃柜往北挪 */,
  bath: { tub: { n: '大浴缸', at: [4.695, -6.5] }, shower: { n: '淋浴间', at: [4.66, -4.6] }, basin: { n: '两个盆的洗手台', at: [2.91, -7.25] }, cabinet: { n: '洗手台下面的浴室柜', at: [2.91, -7.2] }, toilet: { n: '马桶', at: [3.1, -5] }, rack: { n: '毛巾架', at: [3.72, -5] }, linen: { n: '布草柜', at: [4.84, -3.42] } },
  // 2026-11-12 老大：添一对能放倒半躺的躺椅（守灯时坐），橘的姐姐、蓝的妹妹，南墙边朝着暖柱；写日志的椅子挪到小桌北边
  watchRoom: { table: { n: '小桌', at: az(235, 2.2) }, recliners: { n: '三把躺椅', at: az(180, 3.12) }, sideTable: { n: '躺椅中间的小圆几', at: az(180, 3.55) }, winder: { n: '给灯上发条的机关', at: az(110, 2) }, spiralUp: { n: '上灯室的旋转楼梯', at: [1.55, -1.85] }, robotDock: { n: '扫地机器人的充电座', at: az(340, FLOOR_R[3] - 0.12) }, spiral: { n: '旋梯', at: STAIR.c } }
});

/**
 * 能坐的地方（2026-11-08 老大：新添的东西要有实际功能）：home action="sit" 真坐上去，3D 里人也在那儿。
 * n 叫什么（也是写进「在哪」的 spot）、re 认哪些说法、at 坐在哪、face 脸朝哪（方位角）、h 座面多高、solo 只坐得下一个人。
 */
const chessAt = FIXTURES.living.chess.at, pianoInner = az(335, FLOOR_R[1] - 0.42 - 0.92);
// 2026-12-16 any：话里说了坐着 / 吃 / 喝 / 看书、没说坐哪，3D、拍照、她看到的四周就当她坐在这个座上（logic.js 的 indoorPick）；
// see：只拿来认她那句话的字（home sit 认座位还是只用 re）
export const SEATS = Object.freeze([
  { room: 'fishroom', n: '弧形大沙发', re: /沙发/, at: az(244, 2.72), face: 245, h: 0.45, any: true },
  { room: 'fishroom', n: '靠窗的懒人垫', re: /懒人|垫子/, at: FIXTURES.fishroom.poufs.at, face: 235, h: 0.32 },
  { room: 'fishroom', n: '小桌边的圆凳', re: /圆凳|小桌|日记/, at: az(138, FLOOR_R[0] - 0.55 - 0.68), face: 138, h: 0.47, solo: true },
  { room: 'living', n: '矮桌边的坐垫', re: /矮桌|坐垫|火边|炉边|烤火/, at: az(225, 3.02), face: 45, h: 0.14, any: true, seats: { sister: [...az(235.5, 3.02), 55.5], fish: [...az(246, 3.02), 66], sanmei: [...az(256.5, 3.02), 76.5] } }, // 12-16 一人一只：橘的姐姐、蓝的妹妹、白的三妹
  { room: 'living', n: '扶手椅', re: /扶手椅/, at: FIXTURES.living.armchair.at, face: 270, h: 0.5, solo: true },
  { room: 'living', n: '琴凳', re: /琴凳|钢琴/, at: pianoInner, face: 335, h: 0.5 },
  { room: 'living', n: '橘色圆凳', re: /橘色圆凳|棋桌北/, at: [chessAt[0], r2(chessAt[1] - 0.72)], face: 180, h: 0.46, solo: true },
  { room: 'living', n: '蓝色圆凳', re: /蓝色圆凳|棋桌南/, at: [chessAt[0], r2(chessAt[1] + 0.72)], face: 0, h: 0.46, solo: true },
  { room: 'living', n: '白色圆凳', re: /白色圆凳|棋桌东/, at: [r2(chessAt[0] + 0.72), chessAt[1]], face: 270, h: 0.46, solo: true }, // 12-16 三妹的，坐东边朝着窗
  { room: 'kitchen', n: '长桌的长凳', re: /长凳|长桌/, at: [6.68, 0.6], face: 90, h: 0.47, any: true },
  { room: 'reading', n: '朝海的窗台座', re: /窗台座/, at: [FIXTURES.reading.seat.at[0], r2(FIXTURES.reading.seat.at[1] - 0.05)], face: 180, h: 0.57, any: true },
  { room: 'reading', n: '读书的椅子', re: /读书.*椅|(?<![长露廊橘蓝白色])椅子/, at: az(205, 2.1), face: 25, h: 0.5 },
  { room: 'sisterRoom', n: '晃晃椅', re: /晃晃椅|摇椅/, at: FIXTURES.sisterRoom.chair.at, face: 180, h: 0.5, solo: true, any: true },
  { room: 'sisterRoom', n: '小书桌的椅子', re: /书桌/, at: [-4.5, -8.42], face: 180, h: 0.5, solo: true },
  { room: 'sisterRoom', n: '姐姐的床边', re: /床边/, at: [-3.75, -10.6], face: 90, h: 0.55 },
  { room: 'fishRoom', n: '妹妹的床边', re: /床边/, at: [3.75, -10.6], face: 270, h: 0.55, any: true },
  { room: 'sanmeiRoom', n: '三妹的床边', re: /床边/, at: [7.05, -10.6], face: 270, h: 0.55 },
  { room: 'sanmeiRoom', n: '小书桌的椅子', re: /书桌/, at: [7.55, -8.55], face: 180, h: 0.5, solo: true, any: true },
  { room: 'bath', n: '大浴缸里', re: /浴缸/, see: /泡个?澡/, at: FIXTURES.bath.tub.at, face: 180, h: 0.12 },
  { room: 'owner', n: '小桌边的椅子', re: /(?<![长露廊橘蓝白色])椅子|小桌/, at: [FIXTURES.owner.table.at[0], r2(FIXTURES.owner.table.at[1] + 0.62)], face: 0, h: 0.5, solo: true, any: true },
  { room: 'watchRoom', n: '值班室的椅子', re: /(?<![长露廊橘蓝白色])椅子|小桌/, at: [-1.8, 0.42], face: 180, h: 0.55, solo: true },
  // 躺椅（2026-11-12）：一人一把，seats 是各坐各的那把 [x, z, 脸朝]；recline 能放倒（home sit 的 text 带「放倒」「半躺」）
  { room: 'watchRoom', n: '值班室的躺椅', re: /躺椅|放倒|半躺/, see: /圆几/, at: az(180, 3.12), face: 0, h: 0.44, solo: true, recline: true, any: true, seats: { sister: [...az(197, 3.12), 17], fish: [...az(163, 3.12), 343], sanmei: [...az(142, 3.12), 302] } } // 12-16 三妹那把：142° 斜一点朝 302，放倒了才不压到油桶、不挡值班室的路（test-recliner 扫过）
]);

/** 每间屋的量度（米），给她们的话用。圆屋子给 r，方屋子给 w（东西）、d（南北）。ceil 层高。 */
const rect = (r, ceil) => ({ w: r2(r.x1 - r.x0), d: r2(r.z1 - r.z0), ceil });
export const ROOM_SIZE = Object.freeze({
  fishroom: { r: FLOOR_R[0], ceil: 4.75 },
  living: { r: FLOOR_R[1], ceil: r2(F[2] - F[1] - 0.12) },
  hall: rect(HALL, 3.3), wc: { w: 3.7, d: 2.7, ceil: 3.3, area: 6, odd: true }, kitchen: rect(KITCHEN, 3.3), owner: rect(OWNER_ROOM, 3.3),
  storage: rect(STORAGE, 3.3), northHall: rect(NORTH_HALL, 3.3), laundry: { w: 3.4, d: 9.25, ceil: 3.3, area: 22, odd: true }, utility: rect(UTILITY, 3.3),
  reading: { r: FLOOR_R[2], ceil: r2(F[3] - F[2] - 0.12) },
  corridor: rect(CORRIDOR, 3), sisterRoom: rect(SISTER_ROOM, 3), fishRoom: rect(FISH_ROOM, 3), sanmeiRoom: rect(SANMEI_ROOM, 3), bath: { w: 3.2, d: 4.65, ceil: 3, area: 12, odd: true },
  watchRoom: { r: FLOOR_R[3], ceil: r2(F[4] - F[3] - 0.3) }
});
