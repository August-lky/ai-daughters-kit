// 3D 家（public/home3d/）：Q 版小人的零件清单（chibi.js）、场景里的纯计算（logic.js）、景物零件（scene-parts.js）、
// 页面源码的约束（不拼 HTML、不引外网、后台停画、分辨率封顶 2）、控制台路由（/home3d、人设图、快照多带天气）。不依赖 Three.js，在 node 里跑。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { HEAD, onHead, fishParts, sisterParts, sanmeiParts, partsBounds, CHIBI, CHIBI_SCALE } from '../public/home3d/chibi.js';
import { fishKindOf } from '../public/home3d/logic.js';
import { OWNER_DOOR, storedChairs, PANORAMA } from '../public/home3d/interior.js';
import { ROOM_SPOTS } from '../public/home3d/logic.js';
import { LAYOUT, BASE_Y, dirOf, seaLevel, weatherFlags, waveStrength, flashAt, FLASH, beamOverSea, beamSeaFade, beamPowerAt, BEAM_BASE, modelOfEvent, activeEvents, along, ROUTES, placeOf, skyColors, starSize, standeeView } from '../public/home3d/logic.js';
import { lighthouseParts, lensParts, islandParts, farIslandParts, roadParts, shipParts, birdParts, towerRadius, towerTop, ROAD, signHeading, villageHouses, YARD_WALLS, YARD_LAMPS, NET_RACK, BOAT, WALL_Z, REEFS, HUANIAO } from '../public/home3d/scene-parts.js';
import { ISLAND, PARK_LINES, PIER, POND, YARD_Y, beachAmount, cliffAmount, groundY, onIsland, sampleLine, shorePoint, shoreRadius, terrainMesh } from '../public/home3d/terrain.js';
import { bridgePoints } from '../public/home3d/park.js';
import { eventsOfHour, HOUSE } from '../src/home.js';
import { floorParts, ROOMS, roomAt, cutHeight, KITCHEN, WING, OWNER_ROOM, STAIR, FLOOR_Y, FURNITURE, furnitureOf, FIXTURES, furniturePieceList } from '../public/home3d/interior.js';
import { moveDelta, stickMove, isTypingTarget, actionOf } from '../public/home3d/keys.js';
import { walkRoute, pointAt, walkSpeed, walkVisible, floorAtY, ROOM_NODES } from '../public/home3d/walk.js';
import { WATCH, watchPose, aimAt, turnAz, clampFov, clampPitch, bearingOf, watchHeadline, soundscape, bjMonthOf } from '../public/home3d/logic.js';
import { nextCue, muffleOf, createSound } from '../public/home3d/sound.js';
import { listenerPlace } from '../public/home3d/logic.js';
import { HILL } from '../public/home3d/terrain.js';
import { SOUNDS as ambientSounds, soundsAround, soundsThen } from '../public/home3d/ambient.js';
import { SOUNDS as earSounds } from '../src/organs/ear-organ.js';
import { LEVELS, startLevel, nextLevel, tooSlow, createGovernor, WINDOW_S } from '../public/home3d/quality.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const SHAPES = new Set(['sphere', 'cyl', 'box', 'torus', 'lathe', 'tube', 'cone']);
const hex = (c) => /^#[0-9a-f]{6}$/i.test(c);
const rgb = (c) => [1, 3, 5].map((i) => parseInt(c.slice(i, i + 2), 16));
const colorsOf = (p) => (typeof p.c === 'string' ? [p.c] : [p.c.top, p.c.bot]);
const centerOf = (p) => (p.s === 'tube' ? p.pts.reduce((a, q) => a.map((v, k) => v + q[k] / p.pts.length), [0, 0, 0]) : p.at || [0, 0, 0]);
const finiteDeep = (v) => (Array.isArray(v) ? v.every(finiteDeep) : typeof v === 'number' ? Number.isFinite(v) : v && typeof v === 'object' ? Object.values(v).every(finiteDeep) : true);

// ── onHead：点在头的椭球面上，法线是单位长 ──
{
  const f = onHead(0, 0);
  assert.deepEqual(f.p, [0, HEAD.c[1], HEAD.r[2]]);
  assert.deepEqual(f.n, [0, 0, 1]);
  for (const [ax, ay] of [[0.4, -0.13], [-1.2, 0.5], [Math.PI, 0.9]]) {
    const { p, n } = onHead(ax, ay);
    const e = ((p[0] - HEAD.c[0]) / HEAD.r[0]) ** 2 + ((p[1] - HEAD.c[1]) / HEAD.r[1]) ** 2 + ((p[2] - HEAD.c[2]) / HEAD.r[2]) ** 2;
    assert.ok(Math.abs(e - 1) < 1e-3, `不在头面上 ${e}`);
    assert.ok(Math.abs(Math.hypot(...n) - 1) < 1e-3);
  }
  const lifted = onHead(0, 0, 0.01);
  assert.ok(Math.abs(lifted.p[2] - (HEAD.r[2] + 0.01)) < 1e-6, '抬起是沿法线往外');
  ok('onHead：头表面上的点、法线、抬起');
}

for (const [who, make] of Object.entries(CHIBI)) {
  const parts = make();
  // ── 每个零件形状认得、数都有限、颜色是合法的六位色 ──
  for (const p of parts) {
    assert.ok(SHAPES.has(p.s), `${who} 不认识的形状 ${p.s}`);
    assert.ok(finiteDeep(p), `${who} ${p.tag} 有非数`);
    for (const c of colorsOf(p)) assert.ok(hex(c), `${who} ${p.tag} 颜色 ${c}`);
    if (p.s === 'tube') { assert.ok(p.pts.length >= 2); assert.ok(p.r.length >= 1); }
    if (p.s === 'lathe') assert.ok(p.pts.length >= 2);
  }
  // ── 同一次调用和下一次一样（纯函数）──
  assert.deepEqual(make(), parts);
  // ── 身高约 1，Q 版大头：头占身高四成上下 ──
  const b = partsBounds(parts);
  assert.ok(b.min[1] > -0.02 && b.min[1] < 0.02, `${who} 脚底 ${b.min[1]}`);
  assert.ok(b.max[1] > 0.92 && b.max[1] < 1.12, `${who} 头顶 ${b.max[1]}`);
  const headH = HEAD.r[1] * 2;
  assert.ok(headH / b.max[1] > 0.34 && headH / b.max[1] < 0.5, `${who} 头身比 ${headH / b.max[1]}`);
  // ── 眼睛两只，左右对称 ──
  const eyes = parts.filter((p) => p.tag === 'eye');
  const left = eyes.filter((p) => p.at[0] > 0), right = eyes.filter((p) => p.at[0] < 0);
  assert.ok(left.length >= 5 && left.length === right.length, `${who} 眼睛零件 ${left.length}/${right.length}`);
  for (const p of left) assert.ok(p.at[2] > 0.15 && p.flat, `${who} 眼睛在脸上、不吃光`);
  ok(`${who}：零件合法、纯函数、身高头身比、两只眼睛`);
}

// ── 妹妹：照三视图——围裙和小鲸鱼在前、大白蝴蝶结和鲸尾在后、鳍耳左右各一、蓝头发上深下浅 ──
{
  const P = fishParts();
  const by = (t) => P.filter((p) => p.tag === t);
  assert.ok(by('apron').length >= 2 && by('apronWhale').every((p) => p.at[2] > 0.15), '围裙上的小鲸鱼在正面');
  assert.ok(by('backBow').every((p) => centerOf(p)[2] < -0.2), '大白蝴蝶结在背后');
  assert.ok(by('tail').every((p) => centerOf(p)[2] < -0.1), '鲸尾在背后');
  const fins = by('finEar');
  assert.ok(fins.some((p) => centerOf(p)[0] > 0.2) && fins.some((p) => centerOf(p)[0] < -0.2), '两只鳍耳');
  assert.ok(by('ahoge').length === 1 && by('ahoge')[0].pts.some((q) => q[1] > 1), '呆毛翘在头顶上');
  assert.ok(by('headdress').length > 10 && by('hairBow').length >= 6, '女仆头饰和两个蓝蝴蝶结');
  const hair = by('hair').flatMap(colorsOf);
  for (const c of hair) { const [r, , bl] = rgb(c); assert.ok(bl > r * 1.5, `头发是蓝的 ${c}`); }
  const g = by('hair').find((p) => typeof p.c === 'object').c;
  assert.ok(rgb(g.top).reduce((a, v) => a + v) < rgb(g.bot).reduce((a, v) => a + v), '上深下浅');
  assert.ok(by('sock').length && by('shoe').length && by('shoeBow').length, '白袜、玛丽珍鞋带金结');
  ok('妹妹：围裙小鲸鱼、背后蝴蝶结和鲸尾、鳍耳、呆毛、头饰、渐变蓝发、鞋袜');
}

// ── 姐姐：向日葵在她左边（+x）偏前、皮面书抱在胸前、白靴、橘发、腰上前后都有结 ──
{
  const P = sisterParts();
  const by = (t) => P.filter((p) => p.tag === t);
  const fl = by('flower');
  assert.ok(fl.length > 20 && fl.every((p) => p.at[0] > 0.12 && p.at[1] > 0.75), '向日葵在她左边头上');
  assert.ok(by('flowerBow').length && by('tassel').length >= 6, '黑蝴蝶结和金流苏');
  const book = by('book');
  assert.ok(book.length >= 2 && book.every((p) => p.at[2] > 0.1 && p.at[1] > 0.38 && p.at[1] < 0.5), '书抱在胸前');
  assert.ok(by('hand').every((p) => p.at[2] > 0.1), '两只手都在书边上');
  assert.ok(by('boot').length >= 6 && by('laces').length >= 8, '系带短靴');
  const wb = by('waistBow').map(centerOf);
  assert.ok(wb.some((c) => c[2] > 0.05) && wb.some((c) => c[2] < -0.2), '腰上的结前后都有（背面图看得见）');
  for (const c of by('hair').flatMap(colorsOf)) { const [r, , bl] = rgb(c); assert.ok(r > bl * 2.5, `头发是橘的 ${c}`); }
  assert.ok(by('skirtPanel').length === 4 && by('underskirt').length === 1, '白橘黑层叠裙');
  ok('姐姐：向日葵发饰、黑结金流苏、抱书、白靴、橘发、层叠裙');
}

// ── 三妹白珑（12-16）：照 sanmei/assets 的 Q 版图——银白头发、一对往后弯的龙角、尖耳朵、背后小龙翼和白龙尾、左边的结扣花、淡紫眼睛 ──
{
  const P = sanmeiParts();
  const by = (t) => P.filter((p) => p.tag === t);
  assert.deepEqual(Object.keys(CHIBI).sort(), ['fish', 'sanmei', 'sister'], '三个人都有小人');
  assert.ok(CHIBI_SCALE.sanmei > 0 && CHIBI_SCALE.sanmei < CHIBI_SCALE.fish, '三妹最小，比妹妹矮一点');
  const horns = by('horn').filter((p) => p.s === 'tube');
  assert.ok(horns.length === 2 && horns.some((p) => centerOf(p)[0] > 0.1) && horns.some((p) => centerOf(p)[0] < -0.1), '一对龙角，左右各一');
  for (const h of horns) { const top = h.pts.reduce((a, q) => (q[1] > a[1] ? q : a)); assert.ok(top[1] > HEAD.c[1] + HEAD.r[1] && h.pts.at(-1)[2] < h.pts[0][2] - 0.15, '角从头顶长出来、往后弯'); }
  const ears = by('ear');
  assert.ok(ears.length === 2 && ears.every((p) => Math.abs(p.at[0]) > HEAD.r[0] * 0.95 && p.s === 'cone'), '两只尖耳朵在头两边');
  assert.ok(by('tail').filter((p) => p.s === 'tube').every((p) => centerOf(p)[2] < -0.1) && by('tail').length >= 4, '龙尾在背后，背上有小鳍');
  assert.ok(by('tail').some((p) => p.s === 'tube' && p.pts.some((q) => q[1] < 0.1)), '尾巴拖到地上');
  const wings = by('wing');
  assert.ok(wings.length >= 8 && wings.every((p) => centerOf(p)[2] < -0.15) && wings.some((p) => centerOf(p)[0] > 0.2) && wings.some((p) => centerOf(p)[0] < -0.2), '一对小龙翼在背后两边');
  assert.ok(by('knot').length >= 5 && by('knot').every((p) => centerOf(p)[0] > 0.1 && centerOf(p)[1] > 0.6), '结扣花在她左边（+x）头上');
  for (const c of by('hair').flatMap(colorsOf)) { const [r, g, bl] = rgb(c); assert.ok(Math.min(r, g, bl) > 190 && bl >= r, `头发是银白（带一点淡紫）${c}`); }
  const iris = by('eye').filter((p) => typeof p.c === 'object').map((p) => rgb(p.c.bot));
  assert.ok(iris.length === 2 && iris.every(([r, g, bl]) => bl > g && r > g), '淡紫的眼睛');
  assert.ok(by('robe').length >= 3 && by('dress').length >= 2 && by('beads').length >= 2 && by('shoe').length >= 6, '白长裙、外袍、珠链、高跟鞋');
  for (const c of [...by('dress'), ...by('robe')].flatMap(colorsOf)) { const [r, g, bl] = rgb(c); assert.ok(r > 180 && g > 170 && bl > 210, `衣服是白和淡紫 ${c}`); }
  ok('三妹：龙角、尖耳朵、龙翼、龙尾、结扣花、银白发、淡紫眼睛、白裙外袍');
}

// ── 三妹接进 3D 的家：住户名单、名牌、没有立牌就直接用小人、快照里有她才露面 ──
{
  const src = (f) => fs.readFileSync(path.join(ROOT, 'public', 'home3d', f), 'utf8');
  const people = src('people.js');
  assert.match(people, /RESIDENTS = Object\.freeze\(\['fish', 'sister', 'sanmei'\]\)/);
  assert.match(people, /sanmei: '白珑'/, '名牌写白珑');
  assert.match(people, /HAS_STANDEE = new Set\(\['fish', 'sister', 'sanmei', 'owner'\]\)/, '三妹 12-16 有了 Q 版三视图，也用立牌');
  for (const v of ['front', 'side', 'back']) assert.ok(fs.existsSync(new URL(`../public/home3d/standee/sanmei-${v}.png`, import.meta.url)), `三妹立牌 ${v} 在`);
  assert.match(people, /OPTIONAL\.has\(who\) && !w\[who\]\) \{ hide\(who\)/, '快照里没有她就收着');
  assert.match(people, /function poseChibi/, '小人也能躺下、半躺');
  assert.match(src('main.js'), /out\.add\('sanmeiRoom'\)/, '走廊里有人，三妹的屋也算亮灯');
  assert.match(src('panels.js'), /sanmei: 'sanmeiRoom'/, '抱回她自己屋里睡');
  assert.match(src('ui.js'), /\[\.\.\.RESIDENTS, 'owner'\]/, '名牌三个人加老爹');
  for (const f of ['main.js', 'ui.js', 'panels.js', 'life3d.js']) assert.doesNotMatch(src(f), /for \(const \w+ of \['fish', 'sister'\]\)/, `${f} 还有只认两个人的循环`); // people.js 里只剩停车那一处（车只有两辆）
  ok('三妹接进 3D 的家：住户名单、名牌、小人后备、快照里有她才露面');
}

// ── partsBounds：给几个零件算外框 ──
{
  const b = partsBounds([{ s: 'sphere', r: 1, at: [0, 1, 0], sc: [0.1, 0.1, 0.1] }, { s: 'box', w: 0.2, h: 0.2, d: 0.2, at: [1, 0, 0] }]);
  assert.deepEqual(b.min.map((v) => Math.round(v * 100) / 100), [-0.1, -0.1, -0.1]);
  assert.deepEqual(b.max.map((v) => Math.round(v * 100) / 100), [1.1, 1.1, 0.1]);
  ok('partsBounds');
}

// ── logic：方位、潮、天气开关、灯的节奏、只往海上照 ──
{
  const close = (a, b) => a.every((v, k) => Math.abs(v - b[k]) < 1e-6);
  assert.ok(close(dirOf(0, 0), [0, 0, -1]) && close(dirOf(90, 0), [1, 0, 0]) && close(dirOf(180, 0), [0, 0, 1]) && close(dirOf(0, 90), [0, 1, 0]), '北 -z、东 +x、南 +z、天顶 +y');
  assert.equal(seaLevel(1), 1.4); assert.equal(seaLevel(-1), -1.4); assert.equal(seaLevel(5), 1.4); assert.equal(seaLevel('x'), 0);
  const raw = weatherFlags({ weather: { code: 45, text: '雾', cloudPct: 88, windLevel: 3 } });
  assert.ok(raw.fog && !raw.rain && raw.cloud === 88 && raw.wind === 3, '原始天气：雾');
  const fromText = weatherFlags({ sky: { weather: { text: '小雨，正在下（0.6 毫米）', cloud: '云量 95%', wind: '东北风 5 级' }, cloud: { blocked: true } } });
  assert.ok(fromText.rain && fromText.cloud === 95 && fromText.wind === 5 && fromText.blocked, '没有原始天气就从那几句话里认');
  assert.ok(!weatherFlags({}).rain && weatherFlags({}).cloud >= 0, '什么都没有也不报错');
  assert.ok(waveStrength({ wind: 7, rain: true, heavy: true }) > waveStrength({ wind: 1 }), '风大浪大');
  assert.ok(flashAt(0.22) > 0.9 && flashAt(1.27) > 0.9 && flashAt(0.75) === 0 && flashAt(3) === 0 && flashAt(FLASH.period + 0.22) > 0.9, '闪·闪——停，一轮五秒');
  assert.ok(beamOverSea(180) && beamOverSea(270) && !beamOverSea(45) && !beamOverSea(0) && !beamOverSea(-315), '光柱只往海上照：南、西有，东北（花鸟岛）和正北（翼房）没有');
  assert.ok(beamPowerAt(3) === BEAM_BASE && BEAM_BASE > 0.3 && beamPowerAt(0.225) > 0.95, '光柱在两次闪之间也亮着，看得出在转；闪的时候更亮');
  assert.ok(beamSeaFade(200) === 1 && beamSeaFade(45) === 0 && beamSeaFade(95) === 0 && beamSeaFade(330) === 0 && beamSeaFade(102) > 0 && beamSeaFade(102) < 1 && beamSeaFade(-30) === 0, '转到海面边上是慢慢收的');
  assert.doesNotMatch(fs.readFileSync(new URL('../public/home3d/lighthouse.js', import.meta.url), 'utf8'), /vN = normalize\(/, '光柱的法线不能在顶点里归一化：锥尖半径是 0，算出 NaN 整根光柱都不显示');
  ok('logic：方位、潮高、天气开关（原始 / 认字）、浪、闪·闪——停、只照海面、光柱一直亮着转');
}

// ── 海上的事 → 场景里的东西：home.js 事件池里外面看得见的都认得；看鱼间窗外的鱼不画 ──
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'home.js'), 'utf8');
  const texts = [...src.matchAll(/\{ k: '(\w+)', w: \d+, t: '([^']+)'/g)].map((m) => ({ k: m[1], t: m[2] }));
  assert.ok(texts.length > 25, `从 home.js 读到事件池 ${texts.length}`);
  for (const { k, t } of texts) {
    const m = modelOfEvent(t);
    if (k === 'fish' && !/江豚/.test(t)) { assert.equal(m?.model, 'fishWindow', `看鱼间窗外的画在圆窗里：${t}`); assert.ok(fishKindOf(t), `认得出是什么：${t}`); }
    if (k === 'ship' || k === 'bird') assert.ok(m, `船和鸟都认得：${t}`);
  }
  // 用真的 eventsOfHour 抽一天，认出来的都有进度
  const day = Date.parse('2026-11-04T00:00:00+08:00');
  const all = [];
  for (let h = 0; h < 24; h++) all.push(...eventsOfHour(day + h * 3600e3, { sunrise: 6.2, sunset: 17.0, code: 2 }));
  for (const a of activeEvents(all, day + 23.9 * 3600e3)) assert.ok(a.progress >= 0 && a.progress < 1 && a.key.includes(':'), `进度 ${a.model} ${a.progress}`);
  // 没到点的不算、过了时长的不算；民宿的灯亮到夜里 11 点
  const t0 = Date.parse('2026-11-05T20:00:00+08:00');
  const evs = [{ at: t0, text: '一条集装箱船往洋山港开过去，船身上码得满满当当' }, { at: t0 + 3600e3, text: '嵊泗的客轮突突地开过去' }, { at: t0, text: '对面岛上民宿亮起一串小灯' }, { at: t0, text: '看鱼间窗外游过一群小黄鱼' }];
  assert.deepEqual(activeEvents(evs, t0 + 10 * 60e3).map((e) => e.model), ['container', 'innLights', 'fishWindow']);
  assert.deepEqual(activeEvents(evs, t0 + 50 * 60e3).map((e) => e.model), ['innLights'], '集装箱船 45 分钟开过去，鱼 20 分钟游走');
  assert.equal(modelOfEvent('北风刮起来了，外廊的椅子得搬进值班室')?.model, 'chairsIn');
  assert.deepEqual(activeEvents(evs, Date.parse('2026-11-05T23:01:00+08:00')).map((e) => e.model), [], '民宿的灯 11 点熄');
  assert.deepEqual(activeEvents(null, t0), []);
  const a0 = along(ROUTES.container, 0), a1 = along(ROUTES.container, 1), ah = along(ROUTES.container, 0.5);
  assert.deepEqual(a0.p, ROUTES.container[0]); assert.deepEqual(a1.p, ROUTES.container[1]);
  assert.ok(ah.head > 230 && ah.head < 290, `集装箱船往西开 ${ah.head}`);
  assert.deepEqual(along(ROUTES.supplyBoat, 0.6, { arriveBy: 0.25 }).p, ROUTES.supplyBoat[1], '补给船到了就停着');
  // 厨房到老爹屋有门，案台让开；两把椅子只在北风时搬进值班室
  const f1 = floorParts(1);
  const doors = f1.filter((p) => p.tag === 'ownerDoor');
  assert.equal(doors.length, 1, '厨房和老爹屋共用一面墙，一扇门开着');
  for (const dr of doors) { assert.ok(dr.at[2] > OWNER_DOOR.z0 - 0.6 && dr.at[2] < OWNER_DOOR.z1 + 0.6); assert.ok(dr.at[0] <= KITCHEN.x1 + 0.01 && dr.at[0] > KITCHEN.x1 - 1.1, '门靠在墙边开着'); }
  assert.equal(KITCHEN.x1, OWNER_ROOM.x0, '厨房东墙就是老爹屋西墙');
  assert.ok(OWNER_DOOR.z1 < OWNER_ROOM.z1 && OWNER_DOOR.z0 > OWNER_ROOM.z0, '门开在老爹屋那面墙的范围里');
  const counters = f1.filter((p) => p.tag === 'counter' && p.at[0] > KITCHEN.x1 - 2.6 && p.s === 'box' && p.h > 0.5);
  for (const c of counters) assert.ok(c.at[2] + c.d / 2 <= OWNER_DOOR.z0 + 0.001 || c.at[2] - c.d / 2 >= OWNER_DOOR.z1 - 0.001, '案台不挡门');
  const stoveP = f1.find((p) => p.tag === 'stove');
  assert.ok(stoveP.at[0] > KITCHEN.x1 - 1, '灶台还在东墙');
  assert.ok(storedChairs().every((p) => p.at[1] > FLOOR_Y[3] && p.tag.startsWith('chair:')), '搬进值班室的椅子在值班室那层');
  assert.ok(lighthouseParts(LAYOUT).filter((p) => p.tag?.startsWith('chair:')).length >= 12, '外廊两把椅子还在外面那套里');
  ok('海上的事：船鸟都认得、看鱼间的鱼画进圆窗、北风搬椅子、时长和进度、民宿灯到 11 点、航线方向；厨房到老爹屋有门');
}

// ── 她们在哪：外面看得见的地方站那儿，屋里的挂名牌；两人同处错开 ──
{
  const lamp = placeOf({ room: 'lamp' }, 0), lamp2 = placeOf({ room: 'lamp', together: true }, 1);
  assert.ok(lamp.visible && lamp.through === 'glass' && lamp.at[1] === LAYOUT.floors[4] + 0.8);
  assert.notDeepEqual(lamp.at, lamp2.at, '两人同在灯室错开');
  const room = placeOf({ room: 'sisterRoom' }, 1);
  assert.ok(!room.visible && room.floor === 2 && room.at[1] > LAYOUT.floors[2], '在屋里：只给楼层挂名牌');
  assert.equal(placeOf({ room: 'fishroom' }).floor, 0, '看鱼间在海面下');
  const terrace = placeOf({ room: 'terrace' }, 0);
  assert.ok(terrace.visible && terrace.at[0] > 5 && terrace.at[1] === LAYOUT.floors[2], '露台在东边厨房顶上，跟二层一样平');
  // 剖开看某层：这层屋里的人站在她那间屋里；睡着的躺在自己床上；别的层的人不站出来
  const inK = placeOf({ room: 'kitchen' }, 1, LAYOUT, { open: 1, rooms: ROOMS });
  assert.ok(inK.visible && inK.inside && inK.at[1] === LAYOUT.floors[1] && inK.at[0] > KITCHEN.x0 && inK.at[0] < KITCHEN.x1 + 0.8, '剖开一层：站在厨房里');
  assert.equal(placeOf({ room: 'kitchen' }, 0, LAYOUT, { open: 2, rooms: ROOMS }).inside, undefined, '剖开二层时一层的人不站进二层');
  const sleep = placeOf({ room: 'fishRoom', doing: 'sleep' }, 0, LAYOUT, { open: 2, rooms: ROOMS });
  assert.ok(sleep.lying && Math.abs(sleep.at[0] - ROOMS.fishRoom.bed[0]) < 0.3 && sleep.at[1] > LAYOUT.floors[2] + 0.4, '睡着躺在自己床上');
  assert.ok(!placeOf({ room: 'fishRoom', doing: 'idle' }, 0, LAYOUT, { open: 2, rooms: ROOMS }).lying, '醒着站着');
  assert.ok(!placeOf(null).visible, '没有在哪也不报错');
  ok('在哪：灯室玻璃里、外廊、露台在厨房顶上；屋里挂名牌；剖开看站进屋里、睡着躺床上；同处错开');
}

// ── 立牌：按镜头在她哪边换正、侧、背；侧面是她左边，镜头在她右边就翻过来；六张图都在、是透明底 ──
{
  const v = (face, cam) => { const r = standeeView(face, cam); return `${r.view}${r.flip ? ':flip' : ''}`; };
  assert.equal(v(180, 180), 'front', '镜头在她正前方');
  assert.equal(v(180, 220), 'front'); assert.equal(v(180, 140), 'front');
  assert.equal(v(180, 0), 'back', '镜头在她正后方'); assert.equal(v(180, 330), 'back');
  assert.equal(v(180, 90), 'side', '朝南站，东边是她左边：三视图那张原样'); // 朝南（+z）她的左手在东（+x）
  assert.equal(v(180, 270), 'side:flip', '镜头在她右边：侧面翻过来');
  assert.equal(v(0, 270), 'side', '朝北站，西边是她左边'); assert.equal(v(-10, 710), 'front', '角度绕圈也认');
  const dir = path.join(ROOT, 'public', 'home3d', 'standee');
  for (const who of ['fish', 'sister']) for (const k of ['front', 'side', 'back']) {
    const buf = fs.readFileSync(path.join(dir, `${who}-${k}.png`));
    assert.equal(buf.toString('latin1', 1, 4), 'PNG', `${who}-${k} 是 png`);
    assert.equal(buf[25], 6, `${who}-${k} 带透明通道（RGBA）`);
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    assert.ok(h > 400 && w > 200 && w < h * 1.1, `${who}-${k} 尺寸 ${w}×${h}`);
  }
  assert.ok(fs.existsSync(path.join(ROOT, 'scripts', 'home3d-cut-standees.py')), '抠图脚本留着，三视图换了能重跑');
  ok('立牌：正侧背按角度换、右边翻转、六张透明底 png');
}

// ── 天色：白天亮、夜里暗、黄昏偏暖、阴天发灰、月光把夜照亮一点 ──
{
  const lum = (h) => [1, 3, 5].reduce((a, i) => a + parseInt(h.slice(i, i + 2), 16), 0);
  const day = skyColors(45, 0), night = skyColors(-40, 0), dusk = skyColors(-3, 0), grey = skyColors(45, 100), moon = skyColors(-40, 0, 1);
  assert.ok(lum(day.zenith) > lum(night.zenith) * 3 && day.light > night.light, '白天比夜里亮');
  const [r, , b] = rgb(dusk.horizon);
  assert.ok(r > b, `黄昏地平线偏暖 ${dusk.horizon}`);
  const [gr, , gb] = rgb(grey.zenith), [dr, , db] = rgb(day.zenith);
  assert.ok(Math.abs(gr - gb) < Math.abs(dr - db), '阴天发灰');
  assert.ok(lum(moon.zenith) > lum(night.zenith) && moon.light > night.light, '月光照亮夜');
  assert.ok(starSize(-1.5) > starSize(2) && starSize(9) >= 1.5, '亮星大');
  ok('天色：昼夜、黄昏、阴天、月光、星等');
}

// ── 景物零件：照 HOUSE 和她俩的图 ──
{
  const P = lighthouseParts(LAYOUT);
  const tag = (t) => P.filter((p) => p.tag === t);
  const top = Math.max(...P.map((p) => partsBounds([p]).max[1]));
  assert.ok(tag('rod').length && partsBounds(tag('rod')).max[1] === top, '避雷针是最高的');
  const wire = tag('rodWire')[0];
  assert.ok(wire.pts[0][1] > towerTop() && wire.pts.at(-1)[1] < BASE_Y, '避雷针的线顺外墙下地');
  assert.ok(tag('chair:sister')[0].c === '#e8833a' && tag('chair:fish')[0].c === '#3f7fb0', '外廊一把橘椅子一把蓝椅子');
  assert.ok(tag('chimney').every((p) => p.at[2] < -towerRadius(LAYOUT.floors[3]) + 0.5), '暖柱从北墙拐出去');
  assert.ok(tag('wing')[0].at[2] < -4, '第四版平面：北边两层翼房');
  const door = (lay) => lighthouseParts(lay).find((p) => p.tag === 'door');
  const kit = (lay) => lighthouseParts(lay).find((p) => p.tag === 'kitchen');
  assert.ok(door(LAYOUT).at[2] > 3 && kit(LAYOUT).at[0] > 5 && Math.abs(kit(LAYOUT).at[2]) < 0.5, '她俩定的：门朝南（海）、厨房在一楼东边');
  const roof = P.find((p) => p.tag === 'terrace');
  assert.ok(Math.abs(roof.at[1] + roof.h / 2 - LAYOUT.floors[2]) < 0.01, '厨房屋顶（露台）跟二层读书层一样平');
  const kwin = P.find((p) => p.tag === 'win:kitchen');
  assert.ok(kwin.at[0] > kit(LAYOUT).at[0] + 1.9, '厨房的窗开在东墙');
  assert.ok(P.some((p) => p.tag === 'win:reading') && P.some((p) => p.tag === 'shutter'), '读书层朝海大窗带风暴板');
  assert.ok(towerRadius(BASE_Y) > towerRadius(towerTop()), '塔身下粗上细');
  const SC = new Set(['arc', ...SHAPES, 'rock']);
  for (const list of [P, islandParts(), farIslandParts(), roadParts(), ...['container', 'bigShipNight', 'ferry', 'fishingBoat', 'tanker', 'pilot', 'supply'].map(shipParts), birdParts('gull').body]) {
    for (const p of list) { assert.ok(SC.has(p.s), p.s); assert.ok(finiteDeep(p), `${p.tag} 有非数`); for (const c of colorsOf(p)) assert.ok(hex(c), `${p.tag} ${c}`); }
  }
  assert.ok(islandParts().filter((p) => p.tag === 'reef').every((p) => p.at[1] < 0.5), '暗礁满潮淹掉');
  {
    // 2026-11-10 整座岛：一整块地形，灯塔站在海边（西、西南贴海），岛主体在东边和北边，路顺着大门往南，桥搭到对面的岛
    const WALL = WALL_Z;
    const crossesWall = (a, b) => {
      if ((a.z - WALL) * (b.z - WALL) >= 0) return false;

      const x = a.x + ((b.x - a.x) * (WALL - a.z)) / (b.z - a.z);

      return YARD_WALLS.some(([x0, x1]) => x >= x0 - 0.5 && x <= x1 + 0.5);
    };

    const seaFrom = (az) => { const a = (az * Math.PI) / 180; let r = 8.5;

      while (r < 200 && groundY(Math.sin(a) * r, -Math.cos(a) * r) > -0.2) r += 0.25;

      return r - 8.5; };

    for (const az of [225, 240, 255, 270, 285]) assert.ok(seaFrom(az) >= 3 && seaFrom(az) <= 8, `塔基外面 ${az} 度 3～8 米就下到海里：${seaFrom(az)}`);
    for (const [az, name] of [[0, '北'], [90, '东'], [180, '南']]) assert.ok(seaFrom(az) > 40, `灯塔${name}边是陆地 ${seaFrom(az)}`);
    assert.ok(onIsland(0, -60, 10), '灯塔后面不空');
    const radii = Array.from({ length: 72 }, (_, i) => shoreRadius(-180 + i * 5));
    assert.ok(Math.max(...radii) - Math.min(...radii) > 40, '岸线有海湾和岬角，不是一个圆');
    assert.ok(beachAmount(46) > 0.9 && cliffAmount(-44) > 0.9, '东南是沙滩，东北是崖');
    const slope = (deg) => { const [ax, az] = shorePoint(deg, 2), [bx, bz] = shorePoint(deg, 10);

      return (groundY(bx, bz) - groundY(ax, az)) / 8; };
    assert.ok(slope(46) < 0.15 && slope(-44) > 0.5, `沙滩缓、崖陡 ${slope(46)} ${slope(-44)}`);
    for (const [x, z] of [[0, 0], [-6, -15], [19, 7], [0, 14]]) assert.equal(groundY(x, z), YARD_Y, '房子脚下是平的');
    const axis = PARK_LINES.find((l) => l.kind === 'axis');
    assert.ok(axis.pts.every(([x]) => x === 0) && axis.pts.at(-1)[1] > 45, '大门朝南，正路一直往南到广场');
    const loop = PARK_LINES.find((l) => l.kind === 'loop');
    assert.equal(loop.pts[0][2], loop.pts.at(-1)[2], '主环线从广场出去，绕一圈回到广场');
    assert.ok(loop.pts.some(([, z]) => z < -60) && loop.pts.some(([x]) => x > 70) && loop.pts.every(([x]) => x >= 0), '环线走塔的东边和北边，不绕到塔西的海那一侧');

    for (const line of PARK_LINES) {
      const pts = sampleLine(line.pts, 1);

      for (let i = 0; i + 1 < pts.length; i++) {
        assert.ok(!crossesWall(pts[i], pts[i + 1]), `路不穿矮墙：${pts[i].x},${pts[i].z}`);
        assert.ok(groundY(pts[i].x, pts[i].z) > 0.3, `路在岸上：${pts[i].x},${pts[i].z}`);
        if (line.kind === 'loop') assert.ok(groundY(pts[i].x, pts[i].z) > 1.9, `环路不塌下去：${pts[i].x},${pts[i].z}`); // 11-10 西北角曾掉到 0.6
      }
    }

    const flatHere = ([x, z]) => Math.abs(groundY(x, z) - YARD_Y) < 0.02;
    for (const [x0, x1] of YARD_WALLS) assert.ok(flatHere([x0, WALL]) && flatHere([x1, WALL]), `矮墙两头落在平地上：${x0}～${x1}`);
    for (const lamp of YARD_LAMPS) assert.ok(flatHere(lamp), `路灯在地上：${lamp}`);
    assert.ok(flatHere([NET_RACK.x0, NET_RACK.z]) && flatHere([NET_RACK.x1, NET_RACK.z]) && flatHere([BOAT.x - 1.7, BOAT.z]) && flatHere([BOAT.x + 1.7, BOAT.z]), '晾网架和小船不悬空');
    assert.ok(onIsland(POND.x, POND.z, POND.r), '水塘在岛里头');
    for (const [x, z] of REEFS) assert.ok(groundY(x, z) < -1, `暗礁在海里：${x},${z}`);
    for (const p of islandParts().filter((q) => ['pine', 'flower', 'picnic', 'windTree', 'duneGrass', 'parkBench'].includes(q.tag))) assert.ok(onIsland(p.at[0], p.at[2], -1), `${p.tag} 在岛上`);
    const sand = islandParts().filter((q) => q.tag === 'umbrella');
    assert.ok(sand.length > 0 && sand.every((p) => p.at[1] > 1.4), '沙滩上的东西满潮淹不到');
    const mesh = terrainMesh();
    assert.equal(mesh.pos.length, mesh.color.length);
    assert.ok(mesh.pos.length / 9 < 45_000, '三角形别太多');
    assert.ok(!islandParts().some((q) => ['islet', 'yard', 'beach', 'beachSteps'].includes(q.tag)), '老的贴块都拿掉了');
    // 桥：从岛上一直到对面的岛，船不穿桥，也不穿岛
    const bridge = bridgePoints(), head = bridge[0], end = bridge.at(-1);
    assert.ok(onIsland(head[0], head[2], 2), '桥头在岛上');
    assert.ok(end[0] > 400 && end[2] < -280, '桥搭到花鸟岛那头');
    assert.ok(roadParts().filter((p) => p.tag === 'bridge').length > 100 && roadParts().some((p) => p.tag === 'bridgePier') && roadParts().some((p) => p.tag === 'sign'), '桥面、栏杆、桥墩、路牌都有');
    assert.ok(!roadParts().some((p) => p.tag === 'roadEnd' || p.tag === 'stoneRoad'), '原来的石路和拦绳撤了');
    assert.ok(PIER.x0 < -5 && Math.hypot(PIER.x0, PIER.z) < 45 && Math.abs(groundY(PIER.x0, PIER.z) - PIER.y) < 0.6, '码头在离塔不远的岸上');
    const sampleRoute = ([a, b], n = 400) => Array.from({ length: n + 1 }, (_, i) => [a[0] + ((b[0] - a[0]) * i) / n, a[2] + ((b[2] - a[2]) * i) / n]);
    const fishingHome = [ROUTES.fishingBoats[0], [HUANIAO.village[0] - 80, -2, HUANIAO.village[2] + 40]], supplyHome = [ROUTES.supplyBoat[0], [ROAD.pier[1][0] + 4, -2, ROAD.pier[1][2] + 4]];

    for (const [name, route] of [...['container', 'bigShipNight', 'ferry', 'pilot', 'cormorants'].map((k) => [k, ROUTES[k]]), ['fishingBoats', fishingHome], ['supplyBoat', supplyHome]]) for (const [x, z] of sampleRoute(route)) assert.ok(groundY(x, z) < 0, `${name} 不穿岛 ${x},${z}`);
    assert.ok(ISLAND.cx > 30, '岛的主体在塔的东边');
  }
  assert.ok(signHeading() > 20 && signHeading() < 70, `路牌指着东北方向的桥 ${signHeading()}`);
  assert.equal(villageHouses().length, 26); assert.deepEqual(villageHouses(), villageHouses(), '渔村每次一样');
  const L = (k) => { const b = partsBounds(shipParts(k)); return b.max[2] - b.min[2]; };
  assert.ok(L('container') > 150 && L('ferry') > 40 && L('ferry') < 70 && L('fishingBoat') < 20, '船按真的长短');
  { // 2026-11-09 透镜要跟光柱一起转：两面镜正对光柱方向（±x），不再有焊死在塔身上的透镜环
    const lens = lensParts(), src = fs.readFileSync(new URL('../public/home3d/lighthouse.js', import.meta.url), 'utf8');
    for (const side of [-1, 1]) assert.ok(lens.some((p) => p.s === 'cyl' && Math.sign(p.at[0]) === side && p.rot?.[2]), `${side > 0 ? '东' : '西'}面有镜`);
    assert.equal(P.filter((p) => p.tag === 'lens' && p.s === 'torus').length, 0, '透镜环不再焊在塔身上');
    assert.match(src, /lensSpin\.rotation\.y = beams\.rotation\.y/, '透镜和光柱同一个角度');
  }
  ok('景物：避雷针和线、两把椅子、暖柱朝北、翼房、厨房在东（屋顶露台跟二层平、东窗）、暗礁、去候潮城的路、船的长短');
}

// ── 屋里（第 2 步）：每间屋都有地方、名牌、站的位置；家具照 HOUSE 的固定陈设；厨房在一楼东边、灶台朝东 ──
{
  for (const id of Object.keys(HOUSE.rooms)) {
    if (['porch', 'terrace', 'rooftop', 'lamp', 'gallery', 'garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach'].includes(id)) continue; // 这几处在外面那套里
    const r = ROOMS[id];
    assert.ok(r, `屋里有 ${id}`);
    assert.equal(r.floor, HOUSE.rooms[id].floor, `${id} 的楼层跟 HOUSE 一样`);
    assert.equal(roomAt(r.floor, r.label[0], r.label[1]), id, `${id} 的名牌落在它自己屋里`);
    assert.equal(roomAt(r.floor, r.spot[0], r.spot[1]), id, `${id} 她站的地方在这间屋里`);
  }
  const all = [0, 1, 2, 3].flatMap((f) => floorParts(f).map((p) => ({ ...p, f })));
  const SC = new Set(['arc', ...SHAPES, 'rock']);
  for (const p of all) { assert.ok(SC.has(p.s), p.s); assert.ok(finiteDeep(p), `${p.tag} 有非数`); for (const c of colorsOf(p)) assert.ok(hex(c), `${p.tag} ${c}`); }
  const has = (tag, f) => all.some((p) => p.tag === tag && (f == null || p.f === f));
  // HOUSE 里写着的固定陈设都摆出来了
  for (const [tag, f] of [['fireplace', 1], ['fire', 1], ['warmColumn', 1], ['arcTable', 1], ['cushion', 1], ['curtain', 1], ['spiralStep', 1], ['umbrellaStand', 1], ['shoeCabinet', 1], ['coatHooks', 1], ['toilet', 1], ['washbasin', 1],
    ['stove', 1], ['sink', 1], ['fridge', 1], ['longTable', 1], ['riceJar', 1], ['teaCabinet', 1], ['straightStair', 1], ['quilts', 1], ['scoreBoxes', 1], ['spareParts', 1], ['washer', 1], ['ironingBoard', 1], ['ownerBed', 1],
    ['panorama', 0], ['panoramaGlass', 0], ['sofa', 0], ['fishTable', 0], ['fishLamp', 0], ['fishroomDoor', 0], ['bookshelf', 2], ['warmColumn', 2], ['windowSeat', 2], ['terraceDoor', 2], ['bed:sister', 2], ['wardrobe:sister', 2], ['desk:sister', 2], ['orangeLamp', 2], ['rockingChair', 2],
    ['bed:fish', 2], ['blueCloth', 2], ['wardrobe:fish', 2], ['notebookShelf', 2], ['bathtub', 2], ['occupiedSign', 2], ['logbook', 3], ['watchTable', 3], ['blanket', 3], ['winder', 3], ['oilCan', 3], ['tools', 3], ['warmColumn', 3]]) assert.ok(has(tag, f), `${f} 层有 ${tag}`);
  // 厨房：一楼东边那一间；灶台、水槽、冰箱挨着排在东墙；灶台朝东（在东窗底下，人站在西边面朝东）
  assert.ok(KITCHEN.x0 > 3.5 && Math.abs((KITCHEN.z0 + KITCHEN.z1) / 2) < 0.1, '厨房在塔东边');
  const row = ['fridge', 'sink', 'stove'].map((t) => all.find((p) => p.tag === t));
  for (const p of row) assert.ok(p.at[0] > KITCHEN.x1 - 0.7, `${p.tag} 靠东墙`);
  assert.ok(row[0].at[2] < row[1].at[2] && row[1].at[2] < row[2].at[2], '从北到南：冰箱、水槽、灶台挨着排');
  const stove = row[2], front = all.find((p) => p.tag === 'stoveFront');
  assert.ok(front.at[0] < stove.at[0], '灶门朝西：做饭的人站在西边、面朝东');
  assert.ok(Math.abs(stove.at[2]) < 0.75, '灶台在东窗底下（冲着日出）');
  assert.equal(LAYOUT.stoveFaces, 90, '灶台朝东');
  assert.equal(ROOMS.kitchen.face, 90, '在厨房做饭时面朝东');
  const tub = all.find((p) => p.tag === 'bathtub');
  assert.ok(Math.max(tub.w, tub.d) >= 1.8, '1.8 米的大浴缸，尾巴泡得开');
  const sh = all.filter((p) => p.tag === 'bookshelf');
  assert.ok(sh.length >= 6 && sh.every((p) => p.h <= 1.2), '读书层一圈书架，半人高');
  const col = all.find((p) => p.tag === 'warmColumn' && p.f === 2);
  assert.ok(sh.every((p) => Math.hypot(p.at[0], p.at[2]) - col.rt > 1), '书离暖柱一米以上');
  for (const p of all.filter((x) => x.tag === 'spiralStep')) assert.ok(Math.hypot(p.at[0] - STAIR.c[0], p.at[2] - STAIR.c[1]) <= STAIR.r, '旋梯踏步各层都绕着同一根柱子');
  assert.equal(roomAt(1, -0.7, 4.3), 'hall', '门厅在圆客厅里头，点门厅认出门厅'); assert.equal(roomAt(1, 0, 0), 'living'); assert.equal(roomAt(1, 9.1, 0), 'kitchen'); assert.equal(roomAt(1, 15.6, 3.9), 'owner'); assert.equal(roomAt(2, 0, -11.4), 'middleDoor'); assert.equal(roomAt(1, 39, 39), '');
  assert.ok(WING.z1 < -3.9 && OWNER_ROOM.x0 >= KITCHEN.x1, '翼房在北、老爹的屋在厨房东头');
  for (const f of [0, 1, 2, 3]) assert.ok(cutHeight(f) > FLOOR_Y[f] + 2 && (f === 3 || cutHeight(f) < FLOOR_Y[f + 1]), `第 ${f} 层剖口在这层墙半截`);
  ok('屋里：每间屋落位、HOUSE 的陈设都在、厨房在一楼东边灶台朝东、浴缸 1.8 米、书架半人高离暖柱一米、旋梯对齐、点屋子小间先认、剖口高度');
}

// ── 智能厨房（2026-11-30）：对开门大冰箱、水槽、洗碗机、灶台从北到南排在东墙，灶还在东窗底下；油烟机升起来碰不到窗台和锅；洗碗机 / 油烟机的状态 ──
{
  const L = await import('../public/home3d/life-data.js');
  const { HOOD_RISE } = await import('../public/home3d/interior.js');
  const { WALLS } = await import('../public/home3d/plan.js');
  const f1 = floorParts(1), tag = (t) => f1.filter((p) => p.tag === t);
  const zr = (list) => [Math.min(...list.map((p) => p.at[2] - (p.d || 0) / 2)), Math.max(...list.map((p) => p.at[2] + (p.d || 0) / 2))];
  const fridge = tag('fridge').find((p) => p.bev), sink = tag('sink').find((p) => p.bev), dw = zr(tag('dishwasher')), stove = tag('stove').find((p) => p.bev), hood = zr(tag('hood'));
  assert.ok(fridge.d >= 0.9 && fridge.d <= 1 && Math.abs(fridge.h - 1.8) < 0.01, '对开门冰箱：宽 90～100 厘米、高 1.8 米');
  assert.equal(tag('fridge').filter((p) => p.s === 'box' && p.h > 0.7 && p.w >= 0.02 && p.w <= 0.04).length, 2, '左右两扇门各一根拉手');
  assert.ok(tag('fridgeScreen').some((p) => p.flat), '冰箱门上有块亮着的屏');
  assert.ok(fridge.at[2] + fridge.d / 2 <= sink.at[2] - sink.d / 2 + 0.005 && sink.at[2] + sink.d / 2 <= stove.at[2] - stove.d / 2 + 0.03, '冰箱、水槽、灶台从北到南不重叠');
  assert.ok(dw[0] >= sink.at[2] - sink.d / 2 && dw[1] <= stove.at[2] - stove.d / 2 + 0.03 && Math.abs(dw[1] - dw[0] - 0.6) < 0.05, '洗碗机 60 厘米宽，嵌在水槽和灶台之间的台下');
  const win = WALLS[1].find((w) => w.gaps?.some((g) => g.kind === 'win' && g.sill === 1.25)), g = win.gaps.find((x) => x.kind === 'win' && x.sill === 1.25);
  assert.ok(stove.at[2] - stove.d / 2 >= g.at - g.w / 2 - 0.01 && stove.at[2] + stove.d / 2 <= g.at + g.w / 2 + 0.01, '灶整个在东窗底下');
  const cap = tag('hood').find((p) => p.role === 'hoodTop');
  assert.ok(cap.at[1] + cap.h / 2 + HOOD_RISE < FLOOR_Y[1] + g.sill, '油烟机升到顶还在窗台底下');
  assert.ok(hood[0] >= stove.at[2] - stove.d / 2 && hood[1] <= stove.at[2] + stove.d / 2, '油烟机嵌在灶台后沿里');
  const hx0 = Math.min(...tag('hood').map((p) => p.at[0] - p.w / 2));
  for (const p of [...tag('stove').filter((q) => q.s === 'cyl'), ...tag('kettle').filter((q) => q.s === 'lathe')]) { const r = p.s === 'lathe' ? Math.max(...p.pts.map((q) => q[0])) : Math.max(p.rt, p.rb); assert.ok(p.at[0] + r <= hx0 + 0.002, `灶上的 ${p.tag} 不碰升起来的油烟机`); }
  assert.ok(FIXTURES.kitchen.hood && FIXTURES.kitchen.dishwasher && FIXTURES.kitchen.disposer, '图纸认得油烟机、洗碗机、处理器');
  assert.ok(Math.abs(FIXTURES.kitchen.hood.at[1] - FIXTURES.kitchen.stove.at[1]) < 0.05, '油烟机的位置跟着灶台走');
  // 状态（真实时间）
  const now = 1.8e12, M = 60e3;
  assert.equal(L.dishwasherState(null, now).state, 'off', '没开过什么都不亮');
  assert.equal(L.dishwasherState({ state: 'running', start: now + M, until: now + 60 * M }, now).state, 'load', '还在往里放碗');
  const run = L.dishwasherState({ state: 'running', start: now - 15 * M, until: now + 45 * M }, now);
  assert.ok(run.state === 'run' && Math.abs(run.progress - 0.25) < 1e-9, '在洗：进度按开始到洗好算');
  assert.deepEqual(L.dishwasherState({ state: 'running', start: now - 61 * M, until: now - M }, now), { state: 'done', mode: 'standard', steam: true }, '过了点快照还没刷新：当洗好了、刚好冒汽');
  assert.equal(L.dishwasherState({ state: 'done', until: now - 10 * M, doneAt: now - 10 * M }, now).steam, false, '洗好十分钟只剩绿灯');
  assert.equal(L.dishwasherState({ state: 'done', doneAt: now - 13 * 60 * M }, now).state, 'off', '十二小时以后不亮了');
  assert.equal(L.hoodOn({ cooking: [{ startAt: now - M, readyAt: now + M }] }, now), true, '灶上在做：升着');
  assert.equal(L.hoodOn({ dishes: [{ stove: true, at: now - 3 * M }] }, now), true, '刚出锅五分钟内：再抽一会儿');
  assert.equal(L.hoodOn({ dishes: [{ stove: true, at: now - 6 * M }] }, now), false, '过了五分钟落回去');
  assert.equal(L.hoodOn({ hood: { on: true } }, now, now - 2 * M), false, '快照放久了不信');
  assert.deepEqual(L.fridgeAlerts({ counts: { soon: 2, bad: 0 } }), { soon: true, bad: false });
  ok('智能厨房：对开门冰箱、水槽、洗碗机、灶台从北到南排好，灶在东窗底下；油烟机升到顶在窗台底下、不碰锅；洗碗机 / 油烟机 / 冰箱屏的状态');
}

// ── 家具能点：每样都真摆在屋里，厨房那些对得上厨房数据里放东西的地方；一圈书架、坐垫一件一个框，不会罩住整间屋 ──
{
  const { PLACE_IDS } = await import('../src/kitchen.js');
  const { PLACE_IDS: bathPlaces } = await import('../src/bathroom.js');
  const all = [0, 1, 2, 3].flatMap((f) => floorParts(f));
  for (const [tag, f] of Object.entries(FURNITURE)) {
    assert.ok(all.some((p) => p.tag === tag), `能点的 ${tag} 真摆在屋里`);
    assert.ok(['kitchen', 'library', 'wardrobe', 'watchlog', 'person', 'tea', 'bathroom', 'fishlog'].includes(f.panel) && f.title, `${tag} 有面板、有标题`);
    for (const id of f.places || []) assert.ok((f.panel === 'bathroom' ? bathPlaces : PLACE_IDS).includes(id), `${tag} 对的地方 ${id} 在数据里`);
    if (f.who) assert.ok(['fish', 'sister', 'sanmei'].includes(f.who));
  }
  const covered = new Set(Object.values(FURNITURE).flatMap((f) => f.places || []));
  for (const id of bathPlaces) assert.ok(covered.has(id), `洗漱放东西的地方 ${id} 都有家具能点开看`);
  for (const id of PLACE_IDS) assert.ok(covered.has(id), `厨房里放东西的地方 ${id} 都有家具能点开看`);
  assert.equal(FURNITURE.bookshelf.panel, 'library', '点书架打开图书馆');
  assert.ok(FURNITURE['wardrobe:sister'].who === 'sister' && FURNITURE['wardrobe:fish'].who === 'fish', '点衣柜看她俩各自的衣柜');
  const f1 = furnitureOf(1, partsBounds), f2 = furnitureOf(2, partsBounds);
  const area = (x) => (x.max[0] - x.min[0]) * (x.max[2] - x.min[2]);
  assert.ok(f2.filter((x) => x.tag === 'bookshelf').length >= 6 && f2.filter((x) => x.tag === 'bookshelf').every((x) => area(x) < 4.5), '书架一件一个框');
  const arc = f1.find((x) => x.tag === 'arcTable');
  assert.ok(arc.max[0] < -1.3 && area(arc) < 5, '矮桌的框在火塘西边（12-16 挪的，门口空出来），不罩住火塘');
  for (const x of [...f1, ...f2]) assert.ok(x.max.every((v, k) => v >= x.min[k]) && area(x) < 12, `${x.tag} 的框合理`);
  // 页面：「老爹在家」按钮挨着切换屋子那一排；悬浮栏不跳页（不改 location、不开新窗口），老爹做的事走 home-act 带 confirm
  const html = fs.readFileSync(path.join(ROOT, 'public', 'home3d.html'), 'utf8');
  assert.match(html, /id="floorSeg"[\s\S]{0,400}id="ownerBtn"[^>]*>老爹在家</, '「老爹在家」按钮挨着楼层切换');
  const panels = fs.readFileSync(path.join(ROOT, 'public', 'home3d', 'panels.js'), 'utf8');
  assert.ok(!/location\.(href|assign|replace)|window\.open|<iframe|target="_blank"/.test(panels), '悬浮栏不跳页');
  assert.match(panels, /\/api\/daughters\/home-act[\s\S]{0,200}confirm: true/, '老爹做的事走 home-act、带 confirm');
  for (const api of ['/api/shelf/list', '/api/daughters/wardrobe?who=', '/api/daughters/wardrobe-image?who=']) assert.ok(panels.includes(api), `面板用 ${api}`);
  for (const t of ['回家', '出门', '洗干净', '做好摆长桌', '泡一壶，叫她俩来喝', '贴上', '写上', '掖掖被子', '摸摸头']) assert.ok(panels.includes(`'${t}'`), `老爹在家那块有「${t}」`);
  ok('家具能点：都摆在屋里、厨房各处对得上数据、书架开图书馆、衣柜看衣柜、框不罩整屋；老爹在家按钮、悬浮栏不跳页');
}

// ── 2026-11-08 重做：走的路只穿门、不穿墙；门窗数据对得上；洗漱用品按数据摆 ──
{
  const { NODES, EDGES } = await import('../public/home3d/walk.js');
  const plan = await import('../public/home3d/plan.js');
  const { goodsParts } = await import('../public/home3d/interior.js');
  const F = plan.F;
  const floorOf = (y) => [3, 2, 1, 0].find((k) => Math.abs(y - F[k]) < 0.05);
  const crossesWall = (a, b, w) => {
    const along = w.a[1] === w.b[1], fixed = along ? w.a[1] : w.a[0], pa = along ? a[1] : a[0], pb = along ? b[1] : b[0];
    if ((pa - fixed) * (pb - fixed) >= 0) return false; // 严格跨过才算（站在门洞上的点在墙线上）
    const t0 = (fixed - pa) / (pb - pa), at = along ? a[0] + (b[0] - a[0]) * t0 : a[1] + (b[1] - a[1]) * t0;
    const lo = Math.min(along ? w.a[0] : w.a[1], along ? w.b[0] : w.b[1]), hi = Math.max(along ? w.a[0] : w.a[1], along ? w.b[0] : w.b[1]);
    if (at < lo || at > hi) return false;
    return !(w.gaps || []).some((g) => g.kind === 'door' && Math.abs(at - g.at) <= g.w / 2);
  };
  let checked = 0;
  for (const [a, b, via] of EDGES) {
    if (via?.length) continue;
    const A = NODES[a], B = NODES[b], fa = floorOf(A.at[1]), fb = floorOf(B.at[1]);
    if (fa == null || fa !== fb) continue;
    const p = [A.at[0], A.at[2]], q = [B.at[0], B.at[2]];
    for (const w of plan.WALLS[fa]) assert.ok(!crossesWall(p, q, w), `${a}→${b} 穿墙了（${JSON.stringify(w.a)}-${JSON.stringify(w.b)}）`);
    // 圆墙：一里一外的，必须从门洞过
    const R = plan.FLOOR_R[fa], ra = Math.hypot(...p), rb = Math.hypot(...q);
    if ((ra - R - plan.WALL / 2) * (rb - R - plan.WALL / 2) < 0 && (ra < R - 0.01 || rb < R - 0.01) && !(A.out || B.out) && !(ra > R + plan.WALL + 0.2 && rb > R + plan.WALL + 0.2)) {
      const t1 = (R - ra) / (rb - ra || 1), x = p[0] + (q[0] - p[0]) * t1, z = p[1] + (q[1] - p[1]) * t1, az = (((Math.atan2(x, -z) * 180) / Math.PI) + 360) % 360;
      assert.ok(plan.RING[fa].gaps.some((g) => g.kind === 'door' && Math.min(Math.abs(az - g.az), 360 - Math.abs(az - g.az)) * (Math.PI / 180) * R <= g.w / 2 + 0.1), `${a}→${b} 穿过了圆墙（方位 ${az.toFixed(0)}）`);
    }
    checked += 1;
  }
  assert.ok(checked > 40, `查了 ${checked} 段路`);
  // 每道门都有路网的点站在门洞上；两间屋都认识；门都开在墙的 gap 上
  const knownRooms = new Set([...Object.keys(ROOMS), 'porch', 'terrace', 'garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach']);
  for (const d of plan.DOORS) { for (const r of d.rooms) assert.ok(knownRooms.has(r), `门 ${d.name} 连的 ${r} 不认识`); assert.ok(Object.values(NODES).some((n) => floorOf(n.at[1]) === d.floor && Math.hypot(n.at[0] - d.at[0], n.at[2] - d.at[1]) < 0.5), `${d.name} 有路网的点`); }
  // 量度：每间屋都有；家具的中心都在自己屋里
  for (const [room, items] of Object.entries(FIXTURES)) { assert.ok(plan.ROOM_SIZE[room], `${room} 有量度`); for (const [k, v] of Object.entries(items)) { const a = ROOMS[room].area, inside = a.shape === 'circle' ? Math.hypot(v.at[0] - a.x, v.at[1] - a.z) <= a.r + 0.05 : v.at[0] >= a.x0 - 0.05 && v.at[0] <= a.x1 + 0.05 && v.at[1] >= a.z0 - 0.05 && v.at[1] <= a.z1 + 0.05; assert.ok(inside, `${room} 的 ${k} 在屋里`); } }
  // 洗漱用品按数据摆：添一样就多一样、用完的不摆、浴室有人牌子变红
  const data = (extra = [], busy = null) => ({ places: [{ id: 'tubShelf', items: [{ name: '沐浴露', kind: '洗护', qty: 700, unit: '毫升' }, { name: '空瓶', kind: '洗护', qty: 0, empty: true }, ...extra] }, { id: 'towelRack', items: [{ name: '浴巾', kind: '用具', qty: 1, owner: 'fish' }] }], busy });
  const n0 = goodsParts(data(), 2), n1 = goodsParts(data([{ name: '薄荷洗发皂', kind: '洗护', qty: 1 }]), 2);
  assert.ok(n1.length > n0.length, '她们自己添的东西会出现');
  assert.ok(n0.some((p) => p.c === '#3f7fb0'), '妹妹的浴巾是蓝的');
  assert.ok(goodsParts(data([], { who: 'fish' }), 2).some((p) => p.c === '#d23b3b'), '有人时牌子变红');
  assert.ok(!n0.some((p) => p.c === '#d23b3b'), '没人不红');
  assert.deepEqual(goodsParts(null, 2), []);
  ok('新图纸：走的路只穿门不穿墙、门都有路网的点、家具在自己屋里、洗漱用品按真实数据摆、牌子跟着变');
}

// ── WASD：前后左右贴着地面、Q/E 上下；打字时不吃键 ──
{
  const held = (...a) => new Set(a);
  const north = [0, -1], sgn = (v) => Math.sign(v) || 0;
  assert.deepEqual(moveDelta(held('fwd'), north, 10, 1).map(sgn), [0, 0, -1], 'W 往前（朝镜头看的方向）');
  assert.deepEqual(moveDelta(held('back'), north, 10, 1).map(sgn), [0, 0, 1]);
  assert.deepEqual(moveDelta(held('right'), north, 10, 1).map(sgn), [1, 0, 0], '朝北看时 D 往东');
  assert.deepEqual(moveDelta(held('left'), north, 10, 1).map(sgn), [-1, 0, 0]);
  assert.deepEqual(moveDelta(held('up'), north, 10, 1).map(sgn), [0, 1, 0], 'E / 空格 往上');
  assert.deepEqual(moveDelta(held('down'), north, 10, 1).map(sgn), [0, -1, 0], 'Q / Shift 往下');
  const diag = moveDelta(held('fwd', 'right'), north, 10, 1), straight = moveDelta(held('fwd'), north, 10, 1);
  assert.ok(Math.abs(Math.hypot(diag[0], diag[2]) - Math.hypot(straight[0], straight[2])) < 1e-3, '斜着走不会更快');
  assert.ok(Math.abs(moveDelta(held('fwd'), north, 100, 1)[2]) > Math.abs(moveDelta(held('fwd'), north, 10, 1)[2]), '离得远走得快');
  assert.deepEqual(moveDelta(held('fwd', 'back'), north, 10, 1).map(Math.abs), [0, 0, 0], '前后一起按不动');
  assert.ok(isTypingTarget({ tagName: 'input' }) && isTypingTarget({ tagName: 'TEXTAREA' }) && isTypingTarget({ tagName: 'SELECT' }) && isTypingTarget({ tagName: 'DIV', isContentEditable: true }), '输入框有焦点时不吃键');
  assert.ok(!isTypingTarget({ tagName: 'CANVAS' }) && !isTypingTarget(null));
  assert.deepEqual(['w', 'S', 'a', 'D', 'q', 'E', ' ', 'Shift', 'x'].map(actionOf), ['fwd', 'back', 'left', 'right', 'down', 'up', 'up', 'down', '']);
  ok('WASD：前后左右贴地、Q/E 上下、斜走不加速、远走得快、打字不吃键');
}

// ── 走路（2026-11-06）：换屋子沿路网走过去，不瞬移 ──
{
  const F = LAYOUT.floors;
  const spotOf = (r) => (ROOMS[r] ? [ROOMS[r].spot[0], F[ROOMS[r].floor], ROOMS[r].spot[1]] : ROOM_SPOTS[r].at);
  const names = Object.keys(ROOM_NODES);
  for (const r of Object.keys(HOUSE.rooms)) assert.ok(names.includes(r), `路网里有 ${r}`);
  for (const a of names) for (const b of names) {
    if (a === b) continue;
    const route = walkRoute(a, spotOf(a), b, spotOf(b));
    assert.ok(Number.isFinite(route.len) && route.pts.length >= 3, `${a} 走得到 ${b}`);
    for (let i = 1; i < route.pts.length; i++) { const openAir = route.pts[i].out && route.pts[i - 1].out; // 东边新地是开阔的直路，一段可以长

      assert.ok(openAir || route.cum[i] - route.cum[i - 1] <= 9.9, `${a}→${b} 第 ${i} 段没有一步跨太远（最长是爬灯室的梯子）`); }
    assert.ok(route.len / walkSpeed(route.len) <= 25.01, '再远也不走过 25 秒，数据 30 秒才刷一回');
  }
  const toKitchen = walkRoute('living', spotOf('living'), 'kitchen', spotOf('kitchen'));
  assert.ok(toKitchen.pts.some((p) => p.at[0] === 5.6 && p.at[2] === 0), '进厨房走西边那扇门');
  assert.ok(toKitchen.pts.every((p) => p.at[1] === F[1]), '同一层不上下楼');
  const climb = walkRoute('fishroom', spotOf('fishroom'), 'gallery', spotOf('gallery'));
  // 2026-11-10 灯室地面在矮墙上沿，比外廊高 0.8：最后出门到外廊那一步是下来的，其余一路往上
  for (let i = 1; i < climb.pts.length; i++) assert.ok(climb.pts[i].at[1] >= climb.pts[i - 1].at[1] - (i >= climb.pts.length - 2 ? 0.85 : 1e-6), '从看鱼间到外廊一路往上走');
  const [cx, cz] = STAIR.c;
  // 2026-12-19 装了直通电梯：看鱼间上外廊坐电梯；隔一层（客厅到读书层）还是踩着旋梯走
  assert.ok(climb.pts.filter((p) => p.lift).length >= 2, '看鱼间到外廊坐电梯');
  const oneUp = walkRoute('living', spotOf('living'), 'reading', spotOf('reading'));
  assert.ok(!oneUp.pts.some((p) => p.lift) && oneUp.pts.filter((p) => Math.hypot(p.at[0] - cx, p.at[2] - cz) < STAIR.r).length > 10, '隔一层踩着旋梯走');
  assert.ok(climb.pts.at(-1).out && !climb.pts[0].out, '外廊在外面看得见，看鱼间看不见');
  const bed = walkRoute('fishRoom', spotOf('fishRoom'), 'sisterRoom', spotOf('sisterRoom'));
  assert.ok(bed.pts.some((p) => p.at[0] === 0 && p.at[2] === -11.405), '两间卧室之间走那道不关的门');

  const mid = pointAt(toKitchen, 2);
  assert.equal(mid.done, false); assert.ok(mid.head >= 0 && mid.head < 360);
  assert.ok(pointAt(toKitchen, toKitchen.len + 1).done, '走到头');
  assert.equal(pointAt(walkRoute('watchRoom', spotOf('watchRoom'), 'lamp', spotOf('lamp')), 0).done, false);
  const ladder = { pts: [{ at: [0, 0, 0], out: false }, { at: [0, 5, 0], out: false }], cum: [0, 5], len: 5 };
  assert.equal(pointAt(ladder, 2).head, null, '爬梯子时朝向不变');
  assert.equal(walkVisible({ at: [0, F[1], 0], out: false }, null), false, '外面看不见屋里走动');
  assert.equal(walkVisible({ at: [6, F[2], 0], out: true }, null), true, '露台上看得见');
  assert.equal(walkVisible({ at: [0, F[1], 0], out: false }, 1), true, '剖开这层看得见');
  assert.equal(walkVisible({ at: [0, F[1] + 2, 0], out: false }, 1), false, '上到楼梯半截就不在这层了');
  assert.equal(walkVisible({ at: [0, F[2], 0], out: false }, 1), false);
  assert.equal(floorAtY(F[3] + 1), 3); assert.equal(floorAtY(F[0]), 0);
  // 接口写了屋里哪儿就站那儿
  const at = (spot) => placeOf({ room: 'kitchen', spot }, 0, LAYOUT, { open: 1, rooms: ROOMS });
  assert.deepEqual([at('长桌边').at[0], at('长桌边').at[2]], ROOMS.kitchen.spots.find(([re]) => re.test('长桌边')).slice(1, 3));
  assert.deepEqual([at('灶台边').at[0], at('灶台边').face], [ROOMS.kitchen.spot[0], 90], '灶台边还是面朝东');
  assert.deepEqual([at('').at[0], at('').at[2]], ROOMS.kitchen.spot, '没写就站默认的地方');
  ok('走路：哪两间屋都走得到、走门和旋梯、不跨步、25 秒内到、看得见的时候才看得见；屋里哪儿照接口');
}

// ── 守灯视角、海上补的两样（2026-11-06） ──
{
  assert.equal(bearingOf(0, -1), 0); assert.equal(bearingOf(1, 0), 90); assert.equal(bearingOf(0, 1), 180); assert.equal(bearingOf(-1, 0), 270);
  const south = watchPose(180, 0);
  assert.deepEqual([south.pos[0], south.pos[2]], [0, WATCH.r], '朝南看就站在外廊南边');
  assert.equal(south.pos[1], LAYOUT.floors[4] + WATCH.eye);
  assert.ok(WATCH.r < LAYOUT.tower.r1 + 0.95, '站在栏杆里面');
  const far = aimAt([0, 0, 1000]);
  assert.equal(far.az, 180); assert.equal(far.off, 0); assert.ok(far.fov < 20, `远处的船拉近看（${far.fov}）`); assert.ok(far.pitch < 0);
  const close = aimAt([0, 0, 100]);
  assert.ok(close.fov > far.fov, '近的不用拉那么近');
  assert.ok(aimAt([0, 0, 1e5]).fov >= WATCH.fovMin);
  const gull = aimAt([-1.5, LAYOUT.floors[4] + 1.1, 3.2]);
  assert.notEqual(gull.off, 0, '塔跟前的东西：沿外廊走开，侧着看，不贴到脸上');
  const stand = watchPose(gull.az + gull.off, 0).pos;
  assert.ok(Math.hypot(stand[0] + 1.5, stand[2] - 3.2) > 2, '隔着两米多');
  assert.equal(turnAz(350, 10, 0.5), 0, '转近的那边，不绕一大圈');
  assert.equal(turnAz(10, 350, 1), 350);
  assert.equal(clampFov(1), WATCH.fovMin); assert.equal(clampFov(99), WATCH.fovWide); assert.equal(clampPitch(99), WATCH.pitchMax); assert.equal(clampPitch(-99), WATCH.pitchMin);
  const name = (w) => (w === 'fish' ? '妹妹' : '姐姐'), room = (r) => ({ watchRoom: '值班室', kitchen: '厨房' }[r] || r);
  const lit = { lit: true, who: 'fish', part: '前半夜' };
  assert.equal(watchHeadline(lit, { fish: { room: 'watchRoom' } }, name, room), '灯亮着，前半夜归妹妹，她在值班室');
  assert.equal(watchHeadline(lit, { fish: { room: 'kitchen' } }, name, room), '灯亮着，前半夜归妹妹，她这会儿在厨房', '没在值班室就照实说');
  assert.equal(watchHeadline(lit, {}, name, room), '灯亮着，前半夜归妹妹');
  assert.equal(watchHeadline({ lit: false, text: '白天，灯歇着' }, {}, name, room), '白天，灯歇着');
  // 民宿的灯：清晨亮的不留到下午
  const bjAt = (h) => Date.UTC(2026, 10, 6, h - 8);
  const inn = (at, now) => activeEvents([{ at, text: '对面岛上民宿亮起一串小灯' }], now).length;
  assert.equal(inn(bjAt(18), bjAt(22)), 1, '傍晚亮的到夜里还亮着'); assert.equal(inn(bjAt(18), bjAt(23) + 60e3), 0, '过了 11 点灭');
  assert.equal(inn(bjAt(5), bjAt(6)), 1, '天亮前亮的'); assert.equal(inn(bjAt(5), bjAt(15)), 0, '不留到下午');
  const dir = path.join(ROOT, 'public', 'home3d');
  const src = (f) => fs.readFileSync(path.join(dir, f), 'utf8');
  assert.match(src('sealife.js'), /m === 'surf'/, '浪拍礁石有白沫');
  assert.match(src('land.js'), /e\.model === 'fishRacks'/, '晒鱼鲞只在那阵子摆出来');
  assert.match(src('land.js'), /groundRay/, '村子贴着山坡');
  ok('守灯视角：站哪、往哪看、远的拉近、近的侧着看、转近的那边、灯归谁照实说；白沫、鱼鲞、民宿灯');
}

// ── 手机版（2026-11-06）：画质档位、摇杆、页面 ──
{
  assert.equal(startLevel(true), 1, '手机从中档起'); assert.equal(startLevel(false), 0);
  assert.equal(nextLevel(1, 20, true), 2, '手机掉到 24 帧以下降一档'); assert.equal(nextLevel(1, 30, true), 1, '够 30 帧不动');
  assert.equal(nextLevel(0, 26, false), 1); assert.equal(nextLevel(LEVELS.length - 1, 5, true), LEVELS.length - 1, '到底了');
  assert.ok(tooSlow(LEVELS.length - 1, 10)); assert.ok(!tooSlow(LEVELS.length - 1, 20)); assert.ok(!tooSlow(1, 5));
  assert.ok(LEVELS.every((q, i) => i === 0 || q.ratio < LEVELS[i - 1].ratio), '一档比一档糊'); assert.ok(LEVELS[0].ratio <= 2);
  const applied = []; let warned = 0;
  const g = createGovernor({ phone: true, apply: (l) => applied.push(l), onTooSlow: () => { warned += 1; } });
  assert.deepEqual(applied, [1], '开始就用起步档');
  const run = (fps, secs) => { for (let t = 0; t < secs; t += 1 / fps) g.tick(1 / fps); };
  run(10, 3); assert.deepEqual(applied, [1], '刚打开那几秒不算');
  run(10, WINDOW_S + 1 + 0.5); assert.ok(applied.includes(2), '掉帧降档');
  run(10, 40); assert.equal(g.state.level, LEVELS.length - 1); assert.equal(warned, 1, '最低档还卡才提示，只提示一回');
  const up = stickMove([0, -1], [0, -1], 10, 1);
  assert.ok(up[2] < 0 && up[0] === 0 && up[1] === 0, '往上推往前走');
  assert.ok(stickMove([1, 0], [0, -1], 10, 1)[0] > 0, '往右推往右走');
  assert.deepEqual(stickMove([0.02, 0], [0, -1], 10, 1), [0, 0, 0], '手指抖一下不算');
  assert.ok(Math.abs(stickMove([0, -0.5], [0, -1], 10, 1)[2]) < Math.abs(up[2]), '推得浅走得慢');
  const html = fs.readFileSync(path.join(ROOT, 'public', 'home3d.html'), 'utf8');
  assert.match(html, /viewport-fit=cover/); assert.match(html, /safe-area-inset-bottom/, '让开手机底部那条');
  assert.match(html, /id="stick"/); assert.match(html, /id="watchBar"/); assert.match(html, /pointer:coarse/, '摇杆只在触屏出现');
  ok('手机版：中档起、掉帧降档不回升、最低档才提示 2D；摇杆前后左右、浅推慢走；页面让开安全区');
}

// ── 页面源码的约束 ──
{
  const dir = path.join(ROOT, 'public', 'home3d');
  const files = fs.readdirSync(dir).filter((f) => f.endsWith('.js'));
  const html = fs.readFileSync(path.join(ROOT, 'public', 'home3d.html'), 'utf8');
  const all = files.map((f) => fs.readFileSync(path.join(dir, f), 'utf8')).join('\n') + html;
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(all), '不拼 HTML');
  assert.ok(!/https?:\/\/(?!127\.0\.0\.1|www\.w3\.org|houchao\.example\.com\/)/.test(all), '不引外网'); // 候潮按钮（nav.js，2026-12-01）是点了才去的链接，不算连外网
  assert.ok(/visibilitychange/.test(all) && /cancelAnimationFrame/.test(all), '切到后台停画');
  assert.match(all, /setPixelRatio\(Math\.min\(2,/, '分辨率倍率最高 2');
  assert.match(html, /\/vendor\/three\/three\.module\.min\.js/, 'Three.js 只用 public/vendor/three/ 那一份');
  const listed = [...html.matchAll(/'([a-z0-9-]+\.js)'/g)].map((m) => m[1]);
  for (const f of files.filter((x) => x !== 'lineup.js')) assert.ok(listed.includes(f), `importmap 里登记了 ${f}`);
  assert.match(html, /href="\/home\.html"/, '能切回 2D 的家');
  const home2d = fs.readFileSync(path.join(ROOT, 'public', 'home.html'), 'utf8');
  assert.match(home2d, /href="\/home3d\.html"/, '2D 的家能切到 3D');
  assert.ok(!/x: 30, y: 384, width: 72/.test(home2d) && /厨房在东头/.test(home2d), '2D 家页的立面小图也照「厨房在东头」');
  assert.ok(!/kitchenSeg|kitchenSides/.test(all), '厨房定了，切换按钮拿掉');
  assert.ok(fs.existsSync(path.join(ROOT, '共享', '家', '立面-第五版.说明.md')), '第五版立面旁边有说明：厨房以东边为准');
  assert.equal(fs.readFileSync(path.join(ROOT, 'public', 'vendor', 'three', 'VERSION'), 'utf8').split(/\r?\n/)[0], '0.170.0');
  assert.ok(fs.existsSync(path.join(ROOT, 'public', 'vendor', 'three', 'LICENSE')));
  ok('页面源码：不拼 HTML、不引外网、后台停画、倍率封顶、Three.js 本地一份、2D/3D 能互相切');
}

// ── 控制台路由：/home3d.html 和模块要令牌、只认一层文件；人设图只认四张；快照多带原始天气 ──
{
  const { createDaughtersConsole, isDaughtersPath, isDaughtersPage } = await import('../src/daughters-console.js');
  const work = fs.mkdtempSync(path.join(os.tmpdir(), 'home3d-'));
  const put = (rel, body) => { const f = path.join(work, rel); fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(f, body); };
  put('public/home3d.html', '<!doctype html><title>灯塔的家 · 3D</title>');
  put('public/home3d/main.js', 'export {}');
  put('public/home3d/sub/x.js', 'export {}');
  put('public/home3d/standee/fish-front.png', Buffer.from([137, 80, 78, 71, 9]));
  put('public/home3d/standee/x.js', 'export {}');
  put('家/小鲸鱼/形象图/sheet.png', Buffer.from([137, 80, 78, 71]));
  put('家/小鲸鱼/形象图/Q版三视图.png', Buffer.from([137, 80, 78, 71, 1]));
  put('sister/home/人设/设定图全图.jpg', Buffer.from([255, 216, 255]));
  put('sanmei/assets/small-chibi.jpg', Buffer.from([255, 216, 255, 1]));
  put('共享/家/天气.json', JSON.stringify({ code: 45, text: '雾', cloudPct: 90 }));
  const TOKEN = 'test-token-home3d';
  const dc = createDaughtersConsole({ data: {}, live: {}, fish: { home: () => ({ ok: true, now: 1, where: {} }) }, publicDir: path.join(work, 'public'), isAuthed: (rq, url) => String(url.searchParams.get('token') ?? rq.headers['x-console-token'] ?? '') === TOKEN });
  const server = http.createServer(async (rq, rs) => {
    const url = new URL(rq.url, 'http://127.0.0.1');
    const sendJson = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(obj)); };
    if (!(await dc.handle({ req: rq, res: rs, url, sendJson, readBody: async () => ({}), headers: { 'Content-Security-Policy': "default-src 'self'" } }))) sendJson({ ok: false }, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = async (p, tok = true) => { const r = await fetch(base + p, { headers: tok ? { 'x-console-token': TOKEN } : {} }); return { status: r.status, type: r.headers.get('content-type'), csp: r.headers.get('content-security-policy'), buf: Buffer.from(await r.arrayBuffer()) }; };
  try {
    assert.ok(isDaughtersPath('/home3d.html') && isDaughtersPath('/home3d/main.js') && isDaughtersPage('/home3d.html') && !isDaughtersPage('/home3d/main.js'));
    for (const p of ['/home3d.html', '/home3d/main.js', '/api/daughters/persona-image?who=fish']) assert.equal((await get(p, false)).status, 403, `${p} 没令牌不给`);
    const page = await get('/home3d.html');
    assert.match(page.buf.toString(), /灯塔的家/); assert.match(page.csp || '', /img-src 'self' blob:/, '人设图用 blob 地址显示');
    assert.match((await get(`/home3d/main.js?token=${TOKEN}`, false)).type, /javascript/, '?token= 也行（模块 import 带不了头）');
    for (const p of ['/home3d/sub/x.js', '/home3d/main.css', '/home3d/%2e%2e%2fhome3d.html', '/home3d/standee/x.js', '/home3d/standee/%2e%2e%2fmain.js', '/home3d/standee/sub/a.png']) assert.equal((await get(p)).status, 404, `${p} 拿不到`);
    const st = await get(`/home3d/standee/fish-front.png?token=${TOKEN}`, false);
    assert.equal(st.status, 200); assert.equal(st.type, 'image/png', '立牌图（img 带不了头，用 ?token=）');
    assert.equal((await get('/home3d/standee/fish-front.png', false)).status, 403, '立牌图没令牌不给');
    const img = await get('/api/daughters/persona-image?who=fish&kind=sheet');
    assert.equal(img.status, 200); assert.equal(img.type, 'image/png'); assert.deepEqual([...img.buf], [137, 80, 78, 71]);
    assert.equal((await get('/api/daughters/persona-image?who=sister')).type, 'image/jpeg', '默认完整设定图');
    { const s3 = await get('/api/daughters/persona-image?who=sanmei&kind=q'); assert.equal(s3.status, 200); assert.equal(s3.type, 'image/jpeg', '三妹的 Q 版图'); }
    for (const q of ['who=owner', 'who=sanmei&kind=../x', 'who=fish&kind=../../x', 'who=sister&kind=q', 'who=__proto__', 'who=fish&kind=constructor']) assert.equal((await get(`/api/daughters/persona-image?${q}`)).status, 404, `${q} 不给`);
    const home = JSON.parse((await get('/api/daughters/home')).buf.toString());
    assert.equal(home.weather.code, 45, '快照多带原始天气');
  } finally { server.close(); fs.rmSync(work, { recursive: true, force: true }); }
  ok('控制台路由：3D 家页面、模块、立牌图要令牌、只认登记的那几层；人设图只认四张；快照带原始天气');
}

{ // 家的声音（2026-11-06）：有事才有声，不编；发声在 sound.js，浏览器里另外验
  // 2026-11-10：声音跟她们的耳朵同一份（ambient.js），这里按真实天气的形状喂
  const NOV = Date.UTC(2026, 10, 10, 4), JUL = Date.UTC(2026, 6, 10, 4);
  const sw = (t, x = {}) => ({ at: t, rain: false, isDay: true, windLevel: 1, code: 2, precipMm: 0, ...x });
  const scapeAt = (t, x = {}, o = {}) => soundscape({ weather: sw(t, x), tide: { level: 0 }, now: t, real: t, ...o });
  const calm = scapeAt(NOV);
  assert.equal(calm.rain, 0); assert.equal(calm.cicada, 0); assert.equal(calm.engine, 0); assert.equal(calm.muffle, 0);
  assert.ok(calm.waves > 0, '海总有浪声');
  const rough = scapeAt(JUL, { windLevel: 8, rain: true, precipMm: 6 });
  assert.ok(rough.waves > calm.waves && rough.wind > calm.wind); assert.equal(rough.rain, 0.6);
  assert.equal(rough.cicada, 0, '下雨蝉不叫'); assert.equal(rough.gulls, 0, '下雨海鸥不出来');
  assert.ok(scapeAt(JUL).cicada > 0, '夏天白天有蝉');
  assert.equal(scapeAt(JUL, { isDay: false }).cicada, 0, '夜里没蝉');
  assert.equal(scapeAt(NOV).cicada, 0, '十一月没蝉');
  const ev = scapeAt(NOV, {}, { active: [{ model: 'ferry', key: 'a' }, { model: 'gullOnRail', key: 'b' }, { model: 'rainbow', key: 'c' }, { model: 'foghorn', key: 'd' }] });
  assert.deepEqual(ev.events.map((e) => [e.kind, e.key]), [['horn', 'a'], ['gull', 'b'], ['horn', 'd']], '彩虹没有声音');
  assert.equal(ev.events[2].long, true, '雾笛更长');
  assert.ok(scapeAt(NOV, {}, { active: [{ model: 'pilot', key: 'p' }] }).engine > 0, '引航船有发动机声');
  assert.equal(listenerPlace({ open: 0 }), 'under'); assert.equal(listenerPlace({ open: 2 }), 'indoor'); assert.equal(listenerPlace({ open: 3 }), 'top');
  assert.equal(scapeAt(NOV, {}, { place: 'under' }).muffle, 2); assert.equal(scapeAt(NOV, {}, { place: 'indoor' }).muffle, 1);
  assert.equal(listenerPlace({ x: HILL.x, z: HILL.z }), 'woods', '看着松林就是林子里'); assert.equal(listenerPlace({ x: -30, z: 0 }), 'shore', '海边');
  {
    // 跟耳朵算的是同一份：同一时刻、同一地方，3D 的响度 = 耳朵的响度
    const t = NOV + 37 * 60e3, w = sw(t, { windLevel: 4 });

    for (const [room, place] of [['beach', 'shore'], ['grove', 'woods'], ['meadow', 'open'], ['sisterRoom', 'indoor'], ['fishroom', 'under'], ['lamp', 'top']]) assert.deepEqual(soundscape({ weather: w, tide: { level: 0.5 }, now: t, real: t, place }).heard, soundsAround({ room, weather: w, tide: { level: 0.5 }, now: t, real: t }), `${room} 两边一样`);

    let thunderT = t;

    while (!soundsThen('雷', Math.floor(thunderT / 60e3), 0.3)) thunderT += 60e3;

    assert.ok(soundscape({ weather: sw(thunderT, { code: 95, rain: true }), now: thunderT, real: thunderT }).events.some((e) => e.kind === 'thunder'), '雷阵雨有雷声');
    assert.deepEqual(earSounds, ambientSounds, '耳朵的声音清单就是这一份');
    assert.ok(/thunder\(_, at\)/.test(fs.readFileSync(path.join(ROOT, 'public/home3d/sound.js'), 'utf8')), '合成了雷声');
    assert.ok(fs.readFileSync(path.join(ROOT, 'public/home3d.html'), 'utf8').includes("'ambient.js'"), 'ambient.js 登记进页面清单');
  }
  assert.ok(muffleOf(2).cutoff < muffleOf(1).cutoff && muffleOf(1).cutoff < muffleOf(0).cutoff);
  assert.ok(Math.abs(nextCue(10, 0) - 7) < 1e-9 && Math.abs(nextCue(10, 1) - 13) < 1e-9);
  assert.equal(bjMonthOf(Date.UTC(2026, 5, 30, 16)), 7, '北京已经 7 月了'); assert.equal(bjMonthOf(Date.UTC(2026, 5, 30, 15)), 6);
  const off = createSound({ AudioCtx: class { constructor() { throw new Error('没点之前不该建声音'); } }, doc: null });
  off.update(calm); off.door(); assert.equal(off.on, false); assert.equal(off.level(), 0);
  const src = fs.readFileSync(path.join(ROOT, 'public/home3d/sound.js'), 'utf8');
  assert.ok(!/https?:\/\/|\.(?:mp3|wav|ogg)\b|fetch\(|new Audio\(/.test(src), '声音全部现合成，不下载');
  const html = fs.readFileSync(path.join(ROOT, 'public/home3d.html'), 'utf8');
  assert.ok(/id="soundBtn"[^>]*>声音：关</.test(html), '默认关着');
  ok('家的声音：有事才有声；下雨没蝉没鸥，夏天白天才有蝉；屋里闷、水下更闷；没点之前不建声音；不下载文件');
}

// 2026-11-20 老大：散步在整张地图上到处逛，不下海、不进水塘、不穿房子，去候潮的桥在岛外不上
{
  const { wanderPlan, outingPose: oPose, NODES: WN } = await import('../public/home3d/walk.js');
  const { onIsland: onIs, POND: PD } = await import('../public/home3d/terrain.js');
  const inside = Object.values(WN).filter((v) => !v.out).map((v) => v.at);
  const box = { x0: Math.min(...inside.map((a) => a[0])), x1: Math.max(...inside.map((a) => a[0])), z0: Math.min(...inside.map((a) => a[2])), z1: Math.max(...inside.map((a) => a[2])) };
  for (const [room, anywhere] of [['meadow', false], ['grove', false], ['lookout', false], ['beach', false], ['shore', false], ['meadow', true]]) {
    for (const seed of [1, 1795170000000, 424242]) {
      const plan = wanderPlan(room, seed, { anywhere });
      assert.ok(plan && plan.route.len > 80, `${room} 逛得开（${plan?.route.len}）`);
      for (const { at } of plan.route.pts) {
        assert.ok(onIs(at[0], at[2], 0), `${room} 不下海 ${at}`);
        assert.ok(Math.hypot(at[0] - PD.x, at[2] - PD.z) > PD.r, `${room} 不进水塘`);
        assert.ok(!(at[0] > box.x0 && at[0] < box.x1 && at[2] > box.z0 && at[2] < box.z1), `${room} 不穿房子 ${at}`);
      }
      assert.deepEqual(wanderPlan(room, seed, { anywhere }).route.pts.map((p) => p.at), plan.route.pts.map((p) => p.at), '同一次出门算出来一样');
    }
  }
  const all = wanderPlan('meadow', 7, { anywhere: true }).route.pts.map((p) => p.at);
  assert.ok(Math.max(...all.map((a) => a[0])) - Math.min(...all.map((a) => a[0])) > 60, '到处走走真的走遍一大片');
  assert.notDeepEqual(wanderPlan('grove', 1).route.pts.map((p) => p.at), wanderPlan('grove', 2).route.pts.map((p) => p.at), '每次出门路不一样');
  const pose = oPose({ room: 'meadow', spot: '岛上到处走走', override: { at: 1000, why: '走走' } }, 1000 + 45000 + 300000);
  assert.ok(pose?.kind === 'walk' && onIs(pose.at[0], pose.at[2], 0), '走在岛上');
  ok('到处走：一片里随意逛 / 整座岛逛，不下海不进塘不穿房子，同一次出门两边一样');
}

// 2026-11-21 老大：家里 3D 对面的候潮岛换成现在这座；「她们人在岛上时应该显示在候潮岛上，之后她们在候潮上的哪儿，3D 家上就同步显示在哪儿」
{
  const { houchaoPlace, houchaoGround } = await import('../public/home3d/logic.js');
  const { HOUCHAO } = await import('../public/home3d/houchao-data.js');
  const { bridgePoints: bp } = await import('../public/home3d/park.js');
  const end = bp().at(-1);
  assert.ok(Math.hypot(end[0] - HOUCHAO.landing[0], end[2] - HOUCHAO.landing[2]) < 1 && Math.abs(end[1] - HOUCHAO.landing[1]) < 0.6, '桥那头落在候潮的桥头上');
  assert.ok(houchaoGround(HOUCHAO.landing[0], HOUCHAO.landing[2]) > 1, '候潮的桥头在岸上');
  // 在哪带 houchao：人出现在候潮岛上那个地方（候潮坐标 + 换岛的偏移），站在地面上
  const [ox, oz] = HOUCHAO.offset;
  const beach = houchaoPlace({ room: 'lamp', houchao: { place: '海滩', placeId: 'beach', x: 504, y: 471, at: 1 } });
  assert.ok(beach?.visible && beach.houchao && beach.room === 'houchao', '在候潮就站到候潮上');
  assert.ok(Math.abs(beach.at[0] - (504 + ox)) < 1e-6 && Math.abs(beach.at[2] - (471 + oz)) < 1e-6, `站在候潮的海滩上 ${beach.at}`);
  assert.ok(beach.at[1] > 0.3 && Math.abs(beach.at[1] - houchaoGround(beach.at[0], beach.at[2])) < 0.05, '脚落在候潮的地面上');
  const post = houchaoPlace({ houchao: { place: '邮局', placeId: 'post' } });
  assert.deepEqual([post.at[0], post.at[2]], HOUCHAO.spots.post, '只给地方代号也找得到（铺子站在门口）');
  assert.equal(houchaoPlace({ room: 'lamp', doing: 'idle' }), null, '没有 houchao 就是在家');
  const [a, b] = [houchaoPlace({ houchao: { placeId: 'beach', x: 504, y: 471 } }, 0, { together: true }), houchaoPlace({ houchao: { placeId: 'beach', x: 504, y: 471 } }, 1, { together: true })];
  assert.ok(Math.hypot(a.at[0] - b.at[0], a.at[2] - b.at[2]) > 0.5, '两个人在候潮同一处错开站');
  const people = fs.readFileSync(path.join(ROOT, 'public/home3d/people.js'), 'utf8');
  assert.match(people, /houchaoPlace\(wh,/, 'people.js 看到 houchao 就把人放到候潮');
  assert.match(people, /prev\.room === 'houchao'/, '从候潮回来直接在家里出现');
  ok('候潮岛：桥落在候潮桥头；在哪带 houchao 时人出现在候潮岛对应的地方，没有就在家');
}

console.log(`\n${passed} 项通过`);
