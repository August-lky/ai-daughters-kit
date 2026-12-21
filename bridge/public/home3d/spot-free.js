// 3D 家：两个人站同一处时，后来的那个往哪边挪（2026-11-10 老大：姐姐嵌进了书架）。
// 按这层真实的家具算：身子（脚上 0.3～1.3 米，半径 0.16）不碰东西、还在这间屋里；坐着的还要脚下有座面。结果缓存，每个站位只算一次。
import { floorParts, roomAt, FLOOR_Y } from './interior.js';

const R = 0.16;
const NOT_SOLID = /^(?:floor|ceiling|.*[rR]ug|carpet|.*Mat|mat|doorFrame|door|ownerDoor|windowFrame|windowSill|windowGlass|panoramaGlass|panorama)$/;
const STAND = [[0.75, 0.25], [-0.75, 0.25], [0, 0.8], [0, -0.8], [0.6, -0.6], [-0.6, -0.6], [0.6, 0.6], [-0.6, 0.6], [0.45, 0.2], [-0.45, 0.2]];
const SIT = [[0.55, 0], [-0.55, 0], [0, 0.55], [0, -0.55]];
const TIGHT = [[0, 0.4], [0, -0.4], [0.3, 0], [-0.3, 0]]; // 哪儿都不合适（比如两个人一个浴缸）：靠近一点

const solids = new Map(), cache = new Map();

function solidsOf(floor) {
  if (!solids.has(floor)) solids.set(floor, floorParts(floor).filter((p) => p.tag && !p.flat && !NOT_SOLID.test(p.tag) && (p.s === 'box' || p.s === 'cyl') && !(p.rot && (Math.abs(p.rot[0]) > 0.3 || Math.abs(p.rot[2]) > 0.3))));

  return solids.get(floor);
}

/** (x,z) 这一点离这个零件的外沿还差多少（正数 = 在里面）。 */
function inside(p, x, z, margin) {
  if (p.s === 'cyl') return Math.max(p.rt ?? 0, p.rb ?? 0) + margin - Math.hypot(x - p.at[0], z - p.at[2]);

  const yaw = p.rot?.[1] ?? 0, c = Math.cos(yaw), s = Math.sin(yaw), dx = x - p.at[0], dz = z - p.at[2], sc = p.sc || [1, 1, 1];

  return Math.min((p.w * sc[0]) / 2 + margin - Math.abs(dx * c - dz * s), (p.d * sc[2]) / 2 + margin - Math.abs(dx * s + dz * c));
}

const halfH = (p) => ((p.h ?? 0) * (p.sc?.[1] ?? 1)) / 2;

/** 身子在这儿会不会插进东西。 */
export function bodyBlocked(floor, x, z, feet) {
  return solidsOf(floor).some((p) => p.at[1] + halfH(p) >= feet + 0.32 && p.at[1] - halfH(p) <= feet + 1.3 && inside(p, x, z, R) > 0.04);
}

const inRoom = (floor, room, x, z) => [[0, 0], [R, 0], [-R, 0], [0, R], [0, -R]].every(([a, b]) => roomAt(floor, x + a, z + b) === room);
const seatUnder = (floor, x, z, top) => solidsOf(floor).some((p) => Math.abs(p.at[1] + halfH(p) - top) < 0.14 && inside(p, x, z, 0) > 0);

/**
 * 第二个人相对这个站位的偏移 [dx, dz]。seat 是座面高（站着是 0）。
 * taken：第三个人（12-16 三妹搬进来）用，已经被占的偏移（第二个人那格、原点），另找一格离它们都有半米的空地；找不到回 null（logic.placeOf 再想办法）。原来直接取反，常常插进沙发、水槽、马桶。
 */
export function freeOffset(floor, room, x, z, seat = 0, taken = null) {
  const key = [floor, room, x, z, seat, taken ? taken.join(';') : ''].join(':');

  if (cache.has(key)) return cache.get(key);

  const base = FLOOR_Y[floor], feet = base + (seat ? Math.max(0, seat - 0.24) : 0);
  const ok = (dx, dz) => inRoom(floor, room, x + dx, z + dz) && !bodyBlocked(floor, x + dx, z + dz, feet) && (!seat || seatUnder(floor, x + dx, z + dz, base + seat));
  const apart = (dx, dz) => (taken || []).every(([a, b]) => Math.hypot(dx - a, dz - b) >= 0.5);
  const got = (seat ? SIT : STAND).find(([dx, dz]) => apart(dx, dz) && ok(dx, dz)) ?? (taken ? null : TIGHT.find(([dx, dz]) => inRoom(floor, room, x + dx, z + dz)) ?? [0, 0]);

  cache.set(key, got);

  return got;
}
