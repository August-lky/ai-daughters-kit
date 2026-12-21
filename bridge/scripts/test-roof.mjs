// 天台：小露台的门和上大屋顶的路、屋顶晒衣服晒被褥、野餐毯贴地。只用临时目录，不碰活的 共享/家/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { laundry, bathroomSnapshot, bathroomLook, loadBathroom } from '../src/bathroom.js';
import { readWhere, HOUSE } from '../src/home.js';
import { ROOM_NODES, walkRoute, NODES } from '../public/home3d/walk.js';
import { ROOM_SPOTS, placeOf, LAYOUT, clothKindOf } from '../public/home3d/logic.js';
import { lighthouseParts } from '../public/home3d/scene-parts.js';
import { floorParts } from '../public/home3d/interior.js';
import { parkParts } from '../public/home3d/park.js';
import { groundY } from '../public/home3d/terrain.js';

let passed = 0;
const ok = (n) => { passed += 1; console.log('✅', n); };
const T0 = Date.UTC(2026, 10, 10, 2, 0, 0), H = 3600e3;
const sunny = { rain: false, sunny: true, isDay: true, cloudPct: 10 };
const O = (now = T0, weather = sunny) => ({ now, skewMs: 0, weather });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'roof-'));

{
  const parts = lighthouseParts();
  assert.ok(parts.some((p) => p.tag === 'terraceDoorOut'), '塔外面有露台门');
  for (const t of ['roofStair', 'roofDeck', 'roofChair', 'roofUmbrella', 'roofSofa', 'roofRack', 'roofPot', 'roofBox']) assert.ok(parts.some((p) => p.tag === t), `屋顶有 ${t}`);
  assert.ok(HOUSE.rooms.rooftop, '家里有屋顶这个地方');
  assert.ok(ROOM_NODES.rooftop);
  const r = walkRoute('reading', NODES.rE.at, 'rooftop', ROOM_SPOTS.rooftop.at);
  assert.ok(r.pts.some((p) => Math.abs(p.at[1] - LAYOUT.floors[2]) < 0.05 && p.at[0] > 7), '先出露台');
  assert.ok(r.pts.at(-1).at[1] > LAYOUT.floors[2] + 3, '走到屋顶上');
  for (let i = 1; i < r.pts.length; i++) assert.ok(Math.hypot(r.pts[i].at[0] - r.pts[i - 1].at[0], r.pts[i].at[1] - r.pts[i - 1].at[1], r.pts[i].at[2] - r.pts[i - 1].at[2]) < 8, '不跨步');
  assert.equal(placeOf({ room: 'rooftop' }, 0).visible, true);
  ok('露台有门，读书层走得到露台、再上屋顶；屋顶家具都在');
}

{
  for (const p of parkParts().filter((x) => x.tag === 'picnicCloth')) assert.ok(p.at[1] > groundY(p.at[0], p.at[2]), '毯子在地面上');
  ok('野餐毯在地面上');
}

{
  assert.equal(laundry(root, 'fish', { step: 'air', what: '被子' }, O(T0, { ...sunny, rain: true })).ok, false);
  assert.equal(laundry(root, 'fish', { step: 'air', what: '被子' }, O(T0, { ...sunny, isDay: false })).ok, false);
  assert.match(laundry(root, 'fish', { step: 'air', what: '被子' }, O()).text, /被子搭到天台.*3 小时/);
  assert.equal(readWhere(root, 'fish').room, 'rooftop');
  assert.equal(bathroomSnapshot(root, 'fish', T0, O()).laundry.roof.length, 1);
  assert.match(bathroomLook(root, 'fish', T0 + H, O(T0 + H)), /天台[^：]*：你的被子，晒着/);
  assert.match(laundry(root, 'fish', { step: 'collect' }, O(T0 + H)).text, /还没干/);
  assert.match(laundry(root, 'fish', { step: 'collect' }, O(T0 + 4 * H)).text, /收好了：被子.*太阳味/);
  assert.equal(loadBathroom(root, O()).laundry.roof.length, 0);
  ok('晒被褥：白天不下雨才行，人上屋顶，太阳好三小时，收回来一股太阳味');
}

{
  assert.equal(laundry(root, 'sister', { step: 'roof' }, O()).ok, false, '没洗好的不能晒');
  laundry(root, 'sister', { what: '衬衫' }, O());
  assert.match(laundry(root, 'sister', { step: 'roof' }, O(T0 + 41 * 60e3, { ...sunny, sunny: false, cloudPct: 80 })).text, /衬衫搭到天台.*6 小时/);
  ok('洗好的能拿去天台晒，云多干得慢');
}

{
  const k = { 被子: 'big', 床单: 'big', 袜子: 'socks', 内裤: 'small', 女仆裙: 'dress', 百褶裙: 'skirt', 运动短裤: 'shorts', 运动长裤: 'pants', 打底裤: 'pants', 毛巾: 'towel', 羊羔绒外套: 'longTop', 最花的衬衫: 'longTop', 运动T恤: 'top', 一筐衣服: 'top' };
  for (const [n, kind] of Object.entries(k)) assert.equal(clothKindOf(n), kind, n);
  assert.ok(ROOM_SPOTS.lamp.at[1] >= LAYOUT.floors[4] + 0.78, '灯室里站在矮墙上沿，不埋进去');
  ok('晾的东西按名字认形状；灯室里人不埋进矮墙');
}

{
  const glow = lighthouseParts().filter((p) => p.tag === 'towerLanternGlow'), gy = LAYOUT.floors[4];
  assert.equal(glow.filter((p) => p.at[1] < gy + 3.5).length, 2, '灯室里两盏');
  assert.equal(glow.filter((p) => p.at[1] > gy + 3.5).length, 2, '屋檐下两盏');
  for (const p of glow.filter((q) => q.at[1] < gy + 3.5)) assert.ok(Math.hypot(p.at[0], p.at[2]) > 1.6, '吊灯碰不到转着的透镜');
  assert.equal(floorParts(3).filter((p) => p.tag === 'ladderLamp' && p.flat).length, 5, '梯子边五盏');
  ok('梯子、灯室、屋檐的灯都在');
}

{
  const chairs = (tag) => lighthouseParts().filter((p) => p.tag === tag && p.s === 'box' && p.h === 0.08)[0].at;
  for (const [who, tag] of [['fish', 'chair:fish'], ['sister', 'chair:sister']]) {
    const c = chairs(tag), p = placeOf({ room: 'gallery', who }, who === 'fish' ? 0 : 1);
    assert.ok(Math.hypot(p.at[0] - c[0], p.at[2] - c[2]) < 0.05, `${who} 坐自己的椅子`);
    assert.equal(p.sitting, true);
  }
  assert.equal(placeOf({ room: 'gallery', who: 'fish', chairsIn: true }).sitting, false, '椅子搬进值班室了：站着');
  assert.equal(placeOf({ room: 'gallery', who: 'fish', doing: 'sleep' }).lying, true);
  ok('外廊两把椅子各坐各的');
}

{
  const { freeOffset, bodyBlocked } = await import('../public/home3d/spot-free.js');
  const { ROOMS } = await import('../public/home3d/interior.js');
  const alone = placeOf({ room: 'reading' }, 1, LAYOUT, { open: 2, rooms: ROOMS }), first = placeOf({ room: 'reading' }, 0, LAYOUT, { open: 2, rooms: ROOMS });
  assert.deepEqual(alone.at, first.at, '一个人就站那个点本身');
  for (const [id, r] of Object.entries(ROOMS)) for (const sp of [null, ...(r.spots || [])]) {
    const [sx, sz, , seat = 0, solo = false] = sp ? sp.slice(1) : [r.spot[0], r.spot[1], r.face];
    if (solo || /浴缸/.test(String(sp?.[0]))) continue;
    const feet = LAYOUT.floors[r.floor] + (seat ? Math.max(0, seat - 0.24) : 0), [dx, dz] = freeOffset(r.floor, id, sx, sz, seat);
    assert.ok(!bodyBlocked(r.floor, sx, sz, feet) || seat, `${id} ${sp?.[0] ?? '默认'}：一个人站的点插进家具`);
    assert.ok(!bodyBlocked(r.floor, sx + dx, sz + dz, feet), `${id} ${sp?.[0] ?? '默认'}：第二个人错开后插进家具`);
  }
  const terraceChair = (who) => placeOf({ room: 'terrace', spot: '露台的椅子', who }, 0);
  assert.deepEqual([terraceChair('sister').at[0], terraceChair('fish').at[0], terraceChair('sanmei').at[2]], [8.4, 9.9, 0.55], '露台三把椅子各坐各的（三妹在圆桌北边）');
  const lounge = (who) => placeOf({ room: 'rooftop', spot: '躺椅上', who }, 0);
  assert.deepEqual([lounge('sister').at[0], lounge('fish').at[0], lounge('sanmei').at[0]], [2.1, 3.9, 5.7], '屋顶三张躺椅各躺各的（12-16 整排西挪 0.2）');
  ok('屋里每个站位不插家具，两人同处错开也不插；露台屋顶的椅子各坐各的');
}

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 组`);
