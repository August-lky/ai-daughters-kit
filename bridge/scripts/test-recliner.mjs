// 2026-11-12 老大：灯室、值班室添桌椅，椅子是能放倒半躺的躺椅（守灯时坐），要真能用，不只是模型。
// 查两样：摆得下（两个姿势都不插墙、不插家具、不挡路、灯室里不碰转着的透镜），用得上（home sit 放倒 / 坐直，3D、文字、报位置都跟着）。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { floorParts, watchRecliners, ROOMS, SEATS } from '../public/home3d/interior.js';
import { lighthouseParts } from '../public/home3d/scene-parts.js';
import { placeOf, reclineOf, LAYOUT, ROOM_SPOTS, OUTDOOR_PLACES } from '../public/home3d/logic.js';
import { NODES, EDGES } from '../public/home3d/walk.js';
import { FLOOR_R } from '../public/home3d/plan-design.js';
import { goTo, sitDown, readWhere, reportWhere, lookAround, placeText, HOUSE, HOME_TOOL } from '../src/home.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

// ── 平面上的定向盒：零件 → 四个角（只看绕竖轴转的；椅背、脚托斜着的按外框算，偏保守） ──
function corners(p) {
  if (p.s === 'cyl') { const r = Math.max(p.rt ?? 0, p.rb ?? 0);

 return [[p.at[0] - r, p.at[2] - r], [p.at[0] + r, p.at[2] - r], [p.at[0] + r, p.at[2] + r], [p.at[0] - r, p.at[2] + r]]; }

  const yaw = p.rot?.[1] ?? 0, tilt = p.rot?.[0] ?? 0, c = Math.cos(yaw), s = Math.sin(yaw);
  const hw = p.w / 2, hd = (Math.abs(Math.cos(tilt)) * p.d + Math.abs(Math.sin(tilt)) * p.h) / 2; // 往后仰的椅背：前后的影子变长

  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => [p.at[0] + x * c + z * s, p.at[2] - x * s + z * c]);
}

const yRange = (p) => { const h = p.s === 'cyl' || p.s === 'box' ? (p.h ?? 0) : 0, tilt = Math.abs(p.rot?.[0] ?? 0), hh = p.s === 'box' ? (Math.abs(Math.cos(tilt)) * p.h + Math.abs(Math.sin(tilt)) * p.d) / 2 : h / 2;

  return [p.at[1] - hh, p.at[1] + hh]; };

const axes = (q) => q.map((a, i) => { const b = q[(i + 1) % 4];

 return [b[1] - a[1], a[0] - b[0]]; });
function overlap(A, B, gap = 0) { // 分离轴：两个凸四边形（gap 是还要留的空）
  for (const [ax, az] of [...axes(A), ...axes(B)]) {
    const L = Math.hypot(ax, az) || 1, pa = A.map(([x, z]) => (x * ax + z * az) / L), pb = B.map(([x, z]) => (x * ax + z * az) / L);

    if (Math.max(...pa) + gap <= Math.min(...pb) || Math.max(...pb) + gap <= Math.min(...pa)) return false;
  }

  return true;
}

const segQuad = (a, b, w) => { const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1, nx = (-dz / L) * w, nz = (dx / L) * w;

  return [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]]; };

// 不算实心的：地面、地毯、门窗、墙上挂的、桌上的小东西、毯子
const IGNORE_TAGS = new Set(['floor', 'ceiling', 'carpet', 'mat', 'doorFrame', 'door', 'windowFrame', 'windowSill', 'windowGlass', 'ladderLamp', 'tideChart', 'telescope', 'watchLamp', 'logbook', 'blanket']);
const IGNORE = { test: (tag) => IGNORE_TAGS.has(tag) || /[rR]ug$|Mat$/.test(tag) };
const routeSegs = (ids) => EDGES.filter(([a, b]) => ids.has(a) && ids.has(b)).flatMap(([a, b, via]) => { const pts = [NODES[a].at, ...(via || []), NODES[b].at].map((q) => [q[0], q[2]]);

  return pts.slice(1).map((q, i) => [pts[i], q]); });

{ // 值班室：两把躺椅坐直、放倒都摆得下
  const F3 = LAYOUT.floors[3], chairs = watchRecliners(), solids = floorParts(3).filter((p) => p.tag && !IGNORE.test(p.tag) && !p.tag.startsWith('wall') && (p.s === 'box' || p.s === 'cyl') && p.at[1] < F3 + 2.2 && p.at[1] > F3 - 0.2);
  const tags = [...new Set(chairs.map((p) => p.tag))];

  assert.deepEqual(tags.sort(), ['recliner:watchRoom:fish:back', 'recliner:watchRoom:fish:up', 'recliner:watchRoom:sanmei:back', 'recliner:watchRoom:sanmei:up', 'recliner:watchRoom:sister:back', 'recliner:watchRoom:sister:up']); // 12-16 三妹白珑也有一把

  for (const tag of tags) {
    const mine = chairs.filter((p) => p.tag === tag);

    for (const p of mine) {
      for (const [x, z] of corners(p)) assert.ok(Math.hypot(x, z) < FLOOR_R[3] - 0.05, `${tag} 插进圆墙`);

      const [y0, y1] = yRange(p);

      for (const q of solids) { const [q0, q1] = yRange(q);

        if (q0 < y1 && q1 > y0) assert.ok(!overlap(corners(p), corners(q)), `${tag} 插进 ${q.tag}`); }
    }

    const other = tags.filter((t) => t !== tag && t.split(':')[2] !== tag.split(':')[2]).flatMap((t) => chairs.filter((p) => p.tag === t));

    for (const p of mine) for (const q of other) assert.ok(!overlap(corners(p), corners(q), 0.05), `${tag} 跟另一把挤在一起`);

    // 值班室里走的路（旋梯口 → 南边 → 梯子）离躺椅至少 0.2 米
    for (const [a, b] of routeSegs(new Set(['st3', 'w1', 'wS', 'w2', 'wE', 'w3', 'lad']))) for (const p of mine) assert.ok(!overlap(corners(p), segQuad(a, b, 0.2)), `${tag} 挡了值班室的路 ${a}→${b}`);
  }

  // 默认站的地方、写日志的椅子不跟躺椅打架
  const sp = ROOMS.watchRoom.spot;

  for (const p of chairs) assert.ok(!overlap(corners(p), segQuad([sp[0] - 0.01, sp[1]], [sp[0] + 0.01, sp[1]], 0.2)), '默认站的地方插进躺椅');

  assert.ok(floorParts(3).some((p) => p.tag === 'blanket'), '姐姐的毯子还在值班室');
  assert.ok(floorParts(3).some((p) => p.tag === 'watchSideTable'), '躺椅中间的小圆几');
  ok('值班室：三把躺椅（12-16 加了三妹的）坐直、放倒都不插墙不插家具、不挡路；毯子、小圆几在');
}

{ // 灯室：贴着玻璃，不碰转着的透镜，不挡上来的梯子口、去外廊的路
  const gy = LAYOUT.floors[4], P = lighthouseParts().filter((p) => p.tag?.startsWith('recliner:lamp') || p.tag === 'lampTable');

  assert.equal(new Set(P.filter((p) => p.tag !== 'lampTable').map((p) => p.tag)).size, 4); // 12-16 三妹放不下第三把躺椅，给的是白懒人沙发（lampBeanbag）

  for (const p of P) {
    const [y0] = yRange(p);

    assert.ok(y0 >= gy + 0.78 - 0.01, `${p.tag} 埋进灯室矮墙`);

    for (const [x, z] of corners(p)) { const r = Math.hypot(x, z);

      assert.ok(r > 1.38 && r < 2.62, `${p.tag} 离中心 ${r.toFixed(2)} 米：碰透镜或玻璃`); }

    for (const [a, b] of routeSegs(new Set(['la1', 'la2', 'gal']))) assert.ok(!overlap(corners(p), segQuad(a, b, 0.2)), `${p.tag} 挡了灯室里的路`);
  }

  const stand = ROOM_SPOTS.lamp.at;

  for (const p of P) assert.ok(!overlap(corners(p), segQuad([stand[0] - 0.01, stand[2]], [stand[0] + 0.01, stand[2]], 0.2)), '灯室里站的地方插进躺椅');

  ok('灯室：两把躺椅、小圆几贴着玻璃，不碰透镜、不埋进矮墙、不挡梯子口和去外廊的路');
}

{ // 3D：一人一把，放倒了半躺
  const W = (who, extra) => ({ room: 'watchRoom', spot: '值班室的躺椅', who, ...extra });
  const a = placeOf(W('sister'), 0, LAYOUT, { open: 3, rooms: ROOMS }), b = placeOf(W('fish', { shared: true }), 1, LAYOUT, { open: 3, rooms: ROOMS });
  const seat = SEATS.find((s) => s.n === '值班室的躺椅');

  assert.deepEqual([a.at[0], a.at[2]], seat.seats.sister.slice(0, 2), '姐姐坐她那把');
  assert.deepEqual([b.at[0], b.at[2]], seat.seats.fish.slice(0, 2), '妹妹坐她那把，不坐姐姐腿上');
  assert.equal(a.sitting, true); assert.equal(a.reclined, undefined, '没放倒就坐着');
  assert.equal(placeOf(W('sister', { lean: true }), 0, LAYOUT, { open: 3, rooms: ROOMS }).reclined, true, '放倒了半躺');
  assert.equal(placeOf(W('fish', { doing: 'sleep' }), 0, LAYOUT, { open: 3, rooms: ROOMS }).reclined, true, '在躺椅上睡着也是半躺');
  const lamp = placeOf({ room: 'lamp', spot: '灯室的躺椅', who: 'fish', lean: true }, 0);

  assert.deepEqual([lamp.at[0], lamp.at[2], lamp.face], OUTDOOR_PLACES['灯室的躺椅'].seats.fish);
  assert.equal(lamp.reclined, true); assert.equal(lamp.lying, false); assert.equal(lamp.through, 'glass');
  assert.deepEqual(reclineOf({ sister: { room: 'lamp', spot: '灯室的躺椅', lean: true }, fish: { room: 'watchRoom', spot: '值班室的躺椅' } }), { 'lamp:sister': true, 'watchRoom:fish': false });
  assert.deepEqual(reclineOf({ sister: { room: 'watchRoom', spot: '小桌边', lean: true } }), {}, '不在躺椅上的 lean 不算');
  assert.deepEqual(reclineOf({ sanmei: { room: 'watchRoom', spot: '值班室的躺椅', lean: true } }), { 'watchRoom:sanmei': true }, '三妹那把也认');
  { const c = placeOf({ room: 'watchRoom', spot: '值班室的躺椅', who: 'sanmei' }, 2, LAYOUT, { open: 3, rooms: ROOMS });

    assert.deepEqual([c.at[0], c.at[2]], seat.seats.sanmei.slice(0, 2), '三妹坐她自己那把'); }
  ok('3D：一人一把，放倒了 / 睡着了半躺，灯室隔着玻璃看得见');
}

{ // home sit：放倒、坐直、换地方收回来
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'home-recliner-'));

  try {
    goTo(root, 'sister', 'watchRoom', { why: '守灯' });
    let r = sitDown(root, 'sister', '躺椅');

    assert.equal(r.room, 'watchRoom'); assert.equal(r.seat, '值班室的躺椅'); assert.equal(r.lean, false);
    assert.doesNotMatch(r.line, /值班室的值班室/);
    r = sitDown(root, 'sister', '放倒，半躺一会儿');
    assert.equal(r.lean, true); assert.match(r.line, /椅背放倒了，半躺着/);
    assert.equal(readWhere(root, 'sister').lean, true);
    assert.equal(reportWhere(root, 'sister', 'watch').lean, true, '定时报位置不把椅子扳回来');
    assert.match(lookAround(root, 'sister', Date.now()), /你在值班室的躺椅上，椅背放倒了，半躺着/);
    assert.match(placeText(readWhere(root, 'sister')), /值班室的躺椅上，椅背放倒了/);
    r = sitDown(root, 'sister', '坐直');
    assert.equal(r.lean, false); assert.match(r.line, /坐直/); assert.equal(readWhere(root, 'sister').lean, undefined);
    sitDown(root, 'sister', '躺椅 放倒');
    goTo(root, 'sister', 'living', { why: '下楼' });
    assert.equal(readWhere(root, 'sister').lean, undefined, '起身走了就不算放倒');
    r = sitDown(root, 'fish', '灯室的躺椅 半躺');
    assert.equal(r.room, 'lamp'); assert.equal(r.lean, true, '别的屋点名灯室：走上去放倒');
    r = sitDown(root, 'fish', '值班室 放倒');
    assert.equal(r.room, 'watchRoom', '点了值班室就去值班室那把');
    goTo(root, 'fish', 'rooftop', { why: '晒太阳' });
    assert.equal(sitDown(root, 'fish', '躺椅').room, 'rooftop', '在屋顶说躺椅就是屋顶那张，不被领去值班室');
    assert.equal(sitDown(root, 'fish', '灯室躺椅').room, 'lamp', '在屋顶点名灯室：去灯室');
    assert.equal(sitDown(root, 'sister', '值班室的椅子').room, 'watchRoom', '写日志的椅子照旧');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }

  assert.match(HOUSE.rooms.watchRoom.items.join(''), /躺椅/); assert.match(HOUSE.rooms.lamp.items.join(''), /躺椅/);
  assert.match(HOME_TOOL.description, /放倒/);

  for (const f of ['sister/qq-mcp.mjs', 'src/mcp-snowluma-safe.js']) assert.match(fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8'), /r\.line \|\|/, `${f} 坐下回的话用 sitDown 的`);

  ok('home sit：放倒、坐直、报位置不扳回、起身收回；点名哪间屋去哪间；屋顶躺椅不被抢；两姐妹回话一样');
}

console.log(`\n全部通过：${passed} 组`);
