// 2026-11-19 老大：灯室加一台迷你空调（夏冷冬热），再加一张迷你躺床（姐姐守灯困了原来直接躺地上）。
// 查：摆得下（不碰透镜和玻璃、不埋矮墙、不挤躺椅小圆几、不挡梯子口和去外廊的路，室外机在外廊上）；
// 用得上（在灯室睡着就躺床上、3D 平躺在床当中、走过去不穿透镜；home sit 躺床；遥控器开关调温、屋温跟着走、身体影子跟着走）。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lighthouseParts, LAMP_AIRCON } from '../public/home3d/scene-parts.js';
import { placeOf, LAYOUT, ROOM_SPOTS, OUTDOOR_PLACES, LAMP_BED } from '../public/home3d/logic.js';
import { NODES, EDGES, walkRoute } from '../public/home3d/walk.js';
import { SEATS } from '../public/home3d/interior.js';
import { goTo, sitDown, readWhere, fallAsleep, lookAround, homeSnapshot, homeAircon, HOUSE, HOME_TOOL } from '../src/home.js';
import { lampClimate, glassRoomC, airconAction, AIRCON } from '../src/aircon.js';
import { envOf } from '../src/physio/shadow.js';
import { effectiveTemp } from '../src/physio/circulation.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

// ── 平面上的定向盒（跟 test-recliner 同一套）──
function corners(p) {
  if (p.s === 'cyl' || p.s === 'torus') { const r = p.s === 'torus' ? p.r + p.t : Math.max(p.rt ?? 0, p.rb ?? 0);

    return [[p.at[0] - r, p.at[2] - r], [p.at[0] + r, p.at[2] - r], [p.at[0] + r, p.at[2] + r], [p.at[0] - r, p.at[2] + r]]; }

  const yaw = p.rot?.[1] ?? 0, tilt = p.rot?.[0] ?? 0, c = Math.cos(yaw), s = Math.sin(yaw);
  const hw = p.w / 2, hd = (Math.abs(Math.cos(tilt)) * p.d + Math.abs(Math.sin(tilt)) * p.h) / 2;

  return [[-hw, -hd], [hw, -hd], [hw, hd], [-hw, hd]].map(([x, z]) => [p.at[0] + x * c + z * s, p.at[2] - x * s + z * c]);
}
const axes = (q) => q.map((a, i) => { const b = q[(i + 1) % 4];

  return [b[1] - a[1], a[0] - b[0]]; });
function overlap(A, B, gap = 0) {
  for (const [ax, az] of [...axes(A), ...axes(B)]) {
    const L = Math.hypot(ax, az) || 1, pa = A.map(([x, z]) => (x * ax + z * az) / L), pb = B.map(([x, z]) => (x * ax + z * az) / L);

    if (Math.max(...pa) + gap <= Math.min(...pb) || Math.max(...pb) + gap <= Math.min(...pa)) return false;
  }

  return true;
}
const segQuad = (a, b, w) => { const dx = b[0] - a[0], dz = b[1] - a[1], L = Math.hypot(dx, dz) || 1, nx = (-dz / L) * w, nz = (dx / L) * w;

  return [[a[0] + nx, a[1] + nz], [b[0] + nx, b[1] + nz], [b[0] - nx, b[1] - nz], [a[0] - nx, a[1] - nz]]; };
const routeSegs = (ids) => EDGES.filter(([a, b]) => ids.has(a) && ids.has(b)).flatMap(([a, b, via]) => { const pts = [NODES[a].at, ...(via || []), NODES[b].at].map((q) => [q[0], q[2]]);

  return pts.slice(1).map((q, i) => [pts[i], q]); });
const yLow = (p) => p.at[1] - (p.s === 'box' || p.s === 'cyl' ? p.h / 2 : 0);
const distToSeg = ([px, pz], [ax, az], [bx, bz]) => { const dx = bx - ax, dz = bz - az, L2 = dx * dx + dz * dz || 1, t = Math.max(0, Math.min(1, ((px - ax) * dx + (pz - az) * dz) / L2));

  return Math.hypot(px - ax - t * dx, pz - az - t * dz); };

const gy = LAYOUT.floors[4], all = lighthouseParts();

{ // 摆得下
  const inside = all.filter((p) => p.tag === 'lampBed' || p.tag === 'aircon' || p.tag === 'airconLed'), others = all.filter((p) => p.tag?.startsWith('recliner:lamp') || p.tag === 'lampTable');

  assert.ok(inside.some((p) => p.tag === 'lampBed') && inside.some((p) => p.tag === 'aircon') && inside.some((p) => p.tag === 'airconLed'), '床、空调、指示灯都有');

  for (const p of inside) {
    assert.ok(yLow(p) >= gy + 0.78 - 0.01, `${p.tag} 埋进灯室矮墙`);

    for (const [x, z] of corners(p)) { const r = Math.hypot(x, z);

      assert.ok(r > 1.38 && r < 2.62, `${p.tag} 离中心 ${r.toFixed(2)} 米：碰透镜或玻璃`); }

    for (const q of others) assert.ok(!overlap(corners(p), corners(q), 0.05), `${p.tag} 挤着 ${q.tag}`);
    for (const [a, b] of routeSegs(new Set(['la1', 'la2', 'gal']))) assert.ok(!overlap(corners(p), segQuad(a, b, 0.2)), `${p.tag} 挡了灯室里的路 ${a}`);

    const stand = ROOM_SPOTS.lamp.at;

    assert.ok(!overlap(corners(p), segQuad([stand[0] - 0.01, stand[2]], [stand[0] + 0.01, stand[2]], 0.2)), `${p.tag} 插进灯室里站的地方`);
  }

  // 梯子口（la1，上来的那一步）周围留 0.4 米：口子本身约 0.5 × 0.7
  for (const p of inside) assert.ok(!overlap(corners(p), segQuad([NODES.la1.at[0] - 0.01, NODES.la1.at[2]], [NODES.la1.at[0] + 0.01, NODES.la1.at[2]], 0.4)), `${p.tag} 堵着梯子口`);

  const out = all.filter((p) => p.tag === 'airconOut' && p.s !== 'tube'), chairs = all.filter((p) => p.tag?.startsWith('chair:'));

  assert.ok(out.length >= 4, '室外机在');

  for (const p of out) {
    assert.ok(yLow(p) >= gy - 0.01, `${p.tag} 埋进外廊地面`);

    for (const [x, z] of corners(p)) { const r = Math.hypot(x, z);

      assert.ok(r > 2.97 && r < 3.8, `室外机离中心 ${r.toFixed(2)} 米：插进灯室矮墙或出了外廊`); }

    for (const q of chairs) assert.ok(!overlap(corners(p), corners(q), 0.1), '室外机挤着外廊的椅子');
    for (const [a, b] of routeSegs(new Set(['la2', 'gal']))) assert.ok(!overlap(corners(p), segQuad(a, b, 0.2)), '室外机挡了去外廊的路');
  }

  assert.equal(LAMP_AIRCON.az, 72);
  ok('摆得下：躺床、空调贴着玻璃，不碰透镜、不埋矮墙、不挤躺椅和小圆几、不挡梯子口和路；室外机在外廊上');
}

{ // 3D：在灯室睡着就平躺在床当中，走过去不穿透镜
  const bed = OUTDOOR_PLACES['灯室的小躺床'], top = gy + 0.78 + LAMP_BED.top;
  const p = placeOf({ who: 'sister', room: 'lamp', doing: 'sleep', spot: '' }, 1, LAYOUT);

  assert.equal(p.lying, true); assert.equal(p.lieFace, LAMP_BED.face); assert.ok(Math.abs(p.at[1] - top) < 1e-6, '躺在床垫上，不在地上');

  // 立牌平躺（people.js）：整个人中点在这点往头那边 0.15，头脚各离中点 0.75（STANDEE_H 1.5）——两头都在床上
  const a = (LAMP_BED.face * Math.PI) / 180, dir = [Math.sin(a), -Math.cos(a)];
  const bedBox = corners({ s: 'box', w: LAMP_BED.len + 0.1, d: LAMP_BED.wid + 0.1, h: 0.1, at: [LAMP_BED.x, 0, LAMP_BED.z], rot: [0, ((90 - LAMP_BED.face) * Math.PI) / 180, 0] });

  for (const k of [-0.9, 0.6]) { const pt = [p.at[0] + dir[0] * k, p.at[2] + dir[1] * k];

    assert.ok(!overlap(bedBox, segQuad([pt[0] - 0.001, pt[1]], [pt[0] + 0.001, pt[1]], 0.001)) === false, `立牌 ${k > 0 ? '脚' : '头'}伸出床外`); }

  assert.equal(placeOf({ who: 'sister', room: 'lamp', doing: 'sleep', spot: '灯室的躺椅' }, 1, LAYOUT).reclined, true, '在躺椅上睡着还是半躺在躺椅上');
  const sit = placeOf({ who: 'fish', room: 'lamp', spot: '灯室的小躺床' }, 0, LAYOUT);

  assert.equal(sit.sitting, true); assert.equal(sit.lying, false, '醒着坐床沿');
  assert.equal(placeOf({ who: 'fish', room: 'lamp', spot: '灯室的小躺床', lean: true }, 0, LAYOUT).lying, true, '说躺下就躺平');
  assert.equal(placeOf({ who: 'fish', room: 'living', doing: 'sleep' }, 0, LAYOUT).lieFace, undefined, '别处照旧');

  const route = walkRoute('watchRoom', NODES.w3.at, 'lamp', [p.at[0], p.at[1], p.at[2]]);

  for (let i = 1; i < route.pts.length; i++) { const A = route.pts[i - 1].at, B = route.pts[i].at;

    if (A[1] > gy + 0.5 && B[1] > gy + 0.5) assert.ok(distToSeg([0, 0], [A[0], A[2]], [B[0], B[2]]) > 1.0, '去躺床的路穿过透镜'); }

  assert.ok(SEATS.some((s) => s.n === '灯室的小躺床' && s.bed), 'home sit 认得躺床');
  ok('3D：灯室睡着躺在小躺床上（不躺地上），立牌头脚都在床上；躺椅上睡照旧半躺；去床的路不穿透镜');
}

{ // 家里：睡着、坐 / 躺、看一眼、遥控器
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'lamp-aircon-'));
  const winterNight = { tempC: 3, isDay: false, cloudPct: 20, humidity: 60 };

  try {
    fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
    fs.writeFileSync(path.join(root, '共享', '家', '天气.json'), JSON.stringify(winterNight));
    goTo(root, 'sister', 'lamp', { why: '守灯', now: Date.now() - 10 * 60e3 });
    fallAsleep(root, 'sister', { where: 'here', reason: '眯会儿' });
    const w = readWhere(root, 'sister');

    assert.equal(w.room, 'lamp'); assert.equal(w.spot, '灯室的小躺床', '灯室原地睡就是躺床上'); assert.match(w.pose || '', /小躺床上睡着了/);

    goTo(root, 'fish', 'lamp', { why: '上来看看', now: Date.now() - 10 * 60e3 });
    let r = sitDown(root, 'fish', '躺床');

    assert.equal(r.lean, false); assert.match(r.line, /床沿/);
    r = sitDown(root, 'fish', '躺到小躺床上');
    assert.equal(r.lean, true); assert.match(r.line, /躺下了/);
    assert.match(lookAround(root, 'fish', Date.now()), /迷你空调关着，灯室里大约 \d+ 度，外面 3 度/);

    goTo(root, 'fish', 'living', { why: '下楼', now: Date.now() - 10 * 60e3 });
    assert.match(homeAircon(root, 'fish', '开'), /人在灯室才按得到/, '不在灯室按不到');
    goTo(root, 'fish', 'lamp', { why: '上来', now: Date.now() - 10 * 60e3 });
    assert.match(homeAircon(root, 'fish', '开'), /打开了，自动 24 度/);
    assert.match(homeAircon(root, 'fish', ''), /迷你空调开着（自动 24 度，这会儿在制热）/, '冬夜自动就制热');
    assert.match(homeAircon(root, 'fish', '调高两度'), /调成自动 26 度/);
    assert.match(homeAircon(root, 'fish', '35度'), /30 度/, '最高 30');
    assert.match(homeAircon(root, 'fish', '关'), /关掉了/);
    assert.match(homeAircon(root, 'fish', '关'), /本来就关着/);
    assert.equal(homeSnapshot(root, Date.now()).aircon.on, false);
    assert.ok(fs.readFileSync(path.join(root, '共享', '家', '动静-fish.jsonl'), 'utf8').includes('"kind":"aircon"'), '动静里记一笔');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }

  assert.match(HOUSE.rooms.lamp.items.join(''), /迷你躺床/); assert.match(HOUSE.rooms.lamp.items.join(''), /空调/);
  assert.match(HOME_TOOL.description, /action="aircon"/); assert.match(HOME_TOOL.description, /躺床/);

  for (const f of ['sister/qq-mcp.mjs', 'src/mcp-snowluma-safe.js']) { const t = fs.readFileSync(new URL(`../${f}`, import.meta.url), 'utf8');

    assert.match(t, /'sit', 'aircon'/, `${f} 的 action 有 aircon`); assert.match(t, /homeAircon\(root, (?:'(sister|fish)'|WHO), text\)/, `${f} 接了 homeAircon`); }

  ok('家里：灯室原地睡躺到小躺床上；home sit 床沿 / 躺平；遥控器在灯室才按得到，开关调温、上限、看一眼；两姐妹都有');
}

{ // 屋温和身体
  const t0 = Date.now(), summer = { tempC: 32, isDay: true, cloudPct: 0 }, winter = { tempC: 2, isDay: false, cloudPct: 0 };

  assert.ok(glassRoomC(summer) > 31, '夏天晒着的玻璃屋很热'); assert.ok(glassRoomC(winter) < 17, '冬夜玻璃屋冷');

  const cool = { on: true, mode: 'cool', setC: 26, fromC: glassRoomC(summer), at: t0 };

  assert.ok(lampClimate(cool, summer, t0 + 60e3).roomC > 29, '刚开一分钟还热'); assert.ok(Math.abs(lampClimate(cool, summer, t0 + 40 * 60e3).roomC - 26) < 0.3, '开了四十分钟到 26');
  const heat = { on: true, mode: 'auto', setC: 24, fromC: glassRoomC(winter), at: t0 };

  assert.equal(lampClimate(heat, winter, t0).run, 'heat'); assert.equal(lampClimate({ ...heat, fromC: 24 }, summer, t0).run, 'cool', '自动：夏冷冬热');
  assert.equal(lampClimate({ on: true, mode: 'cool', setC: 26 }, winter, t0).run, 'fan', '冬天开制冷只吹风，降不下来');
  assert.ok(lampClimate({ on: true, mode: 'heat', setC: 30, fromC: -5, at: t0 - 3600e3 }, { tempC: -20, isDay: false }, t0).roomC < 30, '迷你的有劲儿上限');
  const off = { on: false, fromC: 24, at: t0 };

  assert.ok(lampClimate(off, winter, t0 + 5 * 60e3).roomC > 20, '关了先慢慢凉'); assert.ok(Math.abs(lampClimate(off, winter, t0 + 3 * 3600e3).roomC - glassRoomC(winter)) < 0.2, '关久了回到玻璃屋本来的温度');

  const hot = envOf({ room: 'lamp' }, summer, null, t0), cooled = envOf({ room: 'lamp' }, summer, { ...cool, at: t0 - 3600e3 }, t0);

  assert.ok(effectiveTemp(hot) - effectiveTemp(cooled) > 4, '身体影子：开了空调身边凉下来');
  assert.equal(envOf({ room: 'living' }, summer, cool, t0).roomC, undefined, '别的屋不受灯室空调影响');
  assert.ok(airconAction(fs.mkdtempSync(path.join(os.tmpdir(), 'ac-')), 'fish', '开', { here: 'lamp', weather: summer }).state.setC === AIRCON.set.auto);
  ok('屋温：夏天晒、冬夜冷，开了慢慢到设的温度，自动夏冷冬热，关了慢慢回去；身体影子跟着走，别的屋不受影响');
}

console.log(`\n全部通过：${passed} 组`);
