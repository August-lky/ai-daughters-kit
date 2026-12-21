// 灯塔的家：真实尺寸的图纸（2026-11-10 老大：塔瘦回去，放大只放大灯塔外住人的房子，家具别一起大）。
// plan-design.js 是原来的图纸（设计坐标）。这里按区换算成真实坐标：塔和塔里的屋 1 倍；翼房以塔北边（WING.z1）为基准往北放 HOUSE_SCALE 倍、东西也放；
// 厨房和老爹的屋以塔东边（KITCHEN.x0）为基准往东放、南北也放；翼房南边贴着圆墙的那块（ANNEX）东西放、南北不放。门窗宽度、层高、楼梯本身不变。
// 家具的落点在 interior.js 算（靠墙的还贴墙，其余按中心跟着区走），FIXTURES、SEATS 的真实位置从 interior.js 取。
import * as DESIGN from './plan-design.js';
import { HOUSE_SCALE, kitchenX, wingZ } from './logic.js';

const S = HOUSE_SCALE;
const r3 = (v) => Math.round(v * 1000) / 1000;

export const { F, WALL, WALL_H, RING_FULL, SIDEBOARD_AZ, FLOOR_R, inR, PANORAMA, STAIR } = DESIGN;

const ringR = (f = 1) => (FLOOR_R[f] ?? FLOOR_R[1]) + WALL;
export const ringZ = (x, f) => r3(-Math.sqrt(Math.max(0, ringR(f) ** 2 - x * x)));

const ZW = DESIGN.WING.z1, XK = DESIGN.KITCHEN.x0;

/** 设计坐标的一个点 → 真实坐标。floor 只用来认圆墙有多大（圆墙里的不放大）。 */
export function housePoint(x, z, floor = 1) {
  if (z <= ZW) return [r3(x * S), wingZ(z)]; // 2026-12-16 先认翼房：白珑的屋接在翼房东头（x 超过厨房西墙了也还是翼房）；厨房、老爹屋都在 ZW 南边
  if (x >= XK) return [kitchenX(x), r3(z * S)];
  if (x >= DESIGN.ANNEX.x0 && z <= DESIGN.ANNEX.z1 && Math.hypot(x, z) >= ringR(floor) - 0.02) return [r3(x * S), r3(z)];

  return [r3(x), r3(z)];
}

/** 设计坐标的矩形 → 真实矩形（跟 housePoint 一样分区）。 */
export function houseRect(r, floor = 1) {
  const [x0, z0] = housePoint(r.x0, r.z0, floor), [x1] = housePoint(r.x1, r.z0, floor), [, z1] = housePoint(r.x0, r.z1, floor);

  return Object.freeze({ ...r, x0, x1, z0, z1 });
}

export const WING = houseRect(DESIGN.WING), KITCHEN = houseRect(DESIGN.KITCHEN), OWNER_ROOM = houseRect(DESIGN.OWNER_ROOM), HALL = houseRect(DESIGN.HALL), WC = houseRect(DESIGN.WC);
export const STORAGE = houseRect(DESIGN.STORAGE), NORTH_HALL = houseRect(DESIGN.NORTH_HALL), LAUNDRY = houseRect(DESIGN.LAUNDRY), UTILITY = houseRect(DESIGN.UTILITY), SISTER_ROOM = houseRect(DESIGN.SISTER_ROOM), FISH_ROOM = houseRect(DESIGN.FISH_ROOM);
export const SANMEI_ROOM = houseRect(DESIGN.SANMEI_ROOM), CORRIDOR_EAST = houseRect(DESIGN.CORRIDOR_EAST);
export const CORRIDOR = houseRect(DESIGN.CORRIDOR), BATH = houseRect(DESIGN.BATH), ANNEX = houseRect(DESIGN.ANNEX), WC_EXT = houseRect(DESIGN.WC_EXT), WC_SHOWER = houseRect(DESIGN.WC_SHOWER), BATH_SHOWER = houseRect(DESIGN.BATH_SHOWER, 2);
export const OWNER_DOOR = Object.freeze({ ...DESIGN.OWNER_DOOR, z0: r3(DESIGN.OWNER_DOOR.z0 * S), z1: r3(DESIGN.OWNER_DOOR.z1 * S) });
export const BATH_SPLIT = r3(DESIGN.BATH_SPLIT * S), BATH_WC_X0 = r3(DESIGN.BATH_WC_X0 * S);

/** 直楼梯整段往北挪多少：上到走廊的那头跟走廊北墙的距离不变。 */
export const STAIR_DZ = r3(wingZ(DESIGN.SISTER_ROOM.z1) - DESIGN.SISTER_ROOM.z1);
export const STAIR_TOP_Z = r3(DESIGN.STAIR_TOP_Z + STAIR_DZ);

const onRing = ([x, z], f) => Math.abs(Math.hypot(x, z) - ringR(f)) < 0.03;

/** 一条墙的一头：落在圆墙上的那头要重新贴到圆墙（房子放大了，圆墙没大）。 */
function wallEnd(p, other, f, alongX) {
  if (!onRing(p, f)) return housePoint(p[0], p[1], f);
  if (alongX) return [r3(p[0]), r3(p[1])];

  const [x] = housePoint(other[0], other[1], f);

  return [x, ringZ(x, f)];
}

function mapWall(w, f) {
  const alongX = w.a[1] === w.b[1];
  const gapAt = (at) => (alongX ? housePoint(at, w.a[1], f)[0] : housePoint(w.a[0], at, f)[1]);

  return { ...w, a: wallEnd(w.a, w.b, f, alongX), b: wallEnd(w.b, w.a, f, alongX), ...(w.gaps ? { gaps: w.gaps.map((g) => ({ ...g, at: gapAt(g.at) })) } : {}) };
}

export const WALLS = Object.freeze(Object.fromEntries(Object.entries(DESIGN.WALLS).map(([f, list]) => [f, list.map((w) => mapWall(w, Number(f)))])));
export const {RING} = DESIGN;
export const DOORS = Object.freeze(DESIGN.DOORS.map((d) => ({ ...d, at: housePoint(d.at[0], d.at[1], d.floor) })));
export const WINDOWS = Object.freeze(DESIGN.WINDOWS.map((w) => ({ ...w, at: housePoint(w.at[0], w.at[1]) })));

const TOWER_ROOMS = new Set(['fishroom', 'living', 'hall', 'wc', 'reading', 'watchRoom']);

const sized = (id, s) => {
  if (TOWER_ROOMS.has(id)) return s;

  const out = { ...s };

  if (s.w) out.w = r3(s.w * S);
  if (s.d) out.d = r3(s.d * S);
  if (s.area) out.area = Math.round(s.area * S * S);

  return Object.freeze(out);
};

export const ROOM_SIZE = Object.freeze(Object.fromEntries(Object.entries(DESIGN.ROOM_SIZE).map(([k, v]) => [k, sized(k, v)])));
export * as DESIGN from './plan-design.js';
export {HOUSE_SCALE} from './logic.js';
