// 2026-11-08 空间感（src/home-space.js）：屋子多大、东西几步在哪边、门通哪儿、走过去穿过什么、对方隔着什么。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { directionWord, stepsOf, spotIn, roomSizeText, aroundText, walkText, relationText, relationWord } from '../src/home-space.js';
import { goTo, lookAround, HOUSE, homeLine, roomName, sitDown, writeFishLog, readFishLog, readWhere, reportWhere } from '../src/home.js';
import { photoScene, faceIn } from '../src/home-space.js';
import { placeOf, LAYOUT } from '../public/home3d/logic.js';
import { SEATS, FIXTURES } from '../public/home3d/interior.js';
import { ROOMS } from '../public/home3d/interior.js';
import { ROOM_SIZE, DOORS } from '../public/home3d/plan.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

{
  assert.equal(directionWord(1, 0), '东'); assert.equal(directionWord(-1, 0), '西'); assert.equal(directionWord(0, -1), '北'); assert.equal(directionWord(0, 1), '南'); assert.equal(directionWord(1, 1), '东南'); assert.equal(directionWord(-1, -1), '西北');
  assert.equal(stepsOf(5.5), 10); assert.equal(stepsOf(0.1), 1);
  ok('方向和步数');
}

{
  for (const id of Object.keys(ROOMS)) if (id !== 'middleDoor') { assert.ok(ROOM_SIZE[id], `${id} 有量度`); assert.ok(roomSizeText(id).length > 6, `${id} 说得出多大`); }
  assert.match(roomSizeText('kitchen'), /一楼，东西 6\.4 米、南北 6\.8 米，约 44 平/);
  assert.match(roomSizeText('living'), /圆的屋子，直径约/);
  assert.equal(roomSizeText('terrace'), '');
  // 陈设里写的面积和图纸对得上（差不到两成）
  for (const [id, s] of Object.entries(ROOM_SIZE)) { const area = HOUSE.rooms[id]?.area; if (area && s.w) { const real = s.area ?? s.w * s.d; assert.ok(Math.abs(area - real) / area < 0.2, `${id} 面积 ${area} 对 ${real}`); } }
  ok('每间屋说得出多大，面积跟图纸对得上');
}

{
  assert.deepEqual(spotIn('kitchen'), ROOMS.kitchen.spot.slice(0, 2));
  assert.deepEqual(spotIn('kitchen', { spot: '长桌边' }), [7.235, 0.6]); // 12-16 老大：长桌边就坐长凳（原来站在桌南头 [8.254, 2.78]）
  assert.deepEqual(spotIn('fishRoom', { doing: 'sleep' }), ROOMS.fishRoom.bed.slice(0, 2));
  assert.ok(spotIn('terrace'), '露台也有位置');
  assert.equal(spotIn('没这屋'), null);
  const lines = aroundText('kitchen', spotIn('kitchen'), roomName);
  assert.match(lines[0], /灶台(东边 1 步|就在手边)/, '站灶台前，灶台就在东边');
  assert.match(lines.join('\n'), /厨房门西边 \d+ 步，通圆客厅/);
  assert.match(lines.join('\n'), /东窗（朝东/);
  assert.ok(!/\d+\.\d+,/.test(lines.join('')), '不露坐标');
  assert.deepEqual(aroundText('kitchen', null), []);
  ok('站在哪、四周的东西几步在哪边、门通哪儿、窗朝哪');
}

{
  assert.match(walkText('kitchen', null, 'bath'), /穿过厨房门、北门、浴室的门，上了 18 级台阶，一共 \d+ 步/);
  assert.match(walkText('reading', null, 'gallery'), /坐电梯上了 2 层/); // 2026-12-19 装了直通电梯，读书层上外廊坐电梯
  assert.doesNotMatch(walkText('reading', null, 'gallery'), /梯子/);
  assert.match(walkText('sisterRoom', null, 'fishRoom'), /不关的门/);
  assert.equal(walkText('kitchen', null, 'kitchen'), '', '同屋不走');
  assert.equal(walkText('没这屋', null, 'kitchen'), '');
  ok('走过去这一路：穿哪些门、几级台阶、爬梯子、多少步');
}

{
  assert.match(relationText('kitchen', null, 'kitchen', { spot: '长桌边' }, '姐姐'), /跟你一屋，在你西边 \d+ 步/); // 12-16 长桌边改坐长凳，在灶台正西（原来西南）
  assert.match(relationText('sisterRoom', null, 'fishRoom', null, '妹妹'), /就隔壁.*门开着，说话听得见/);
  assert.match(relationText('kitchen', null, 'sisterRoom', null, '姐姐'), /在楼上，隔 1 层，走过去 \d+ 步加 \d+ 级台阶；隔一层，喊一声听得见/);
  assert.match(relationText('fishroom', null, 'watchRoom', null, '姐姐'), /隔 3 层.*喊也听不见/);
  assert.equal(relationWord('kitchen', 'kitchen'), '跟你一屋');
  assert.equal(relationWord('kitchen', 'living'), '隔壁');
  assert.equal(relationWord('kitchen', 'storage'), '同一层');
  assert.equal(relationWord('fishRoom', 'kitchen'), '楼下，隔 1 层');
  ok('对方离多远、隔着什么、说话听不听得见');
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'home-space-'));

  goTo(root, 'fish', 'kitchen', { why: '做饭' });
  goTo(root, 'sister', 'sisterRoom', { why: '看书' });
  const look = lookAround(root, 'fish', Date.now());

  assert.match(look, /这屋子：一楼，东西 6.4 米/);
  assert.match(look, /你四周：灶台/);
  assert.match(look, /门：/);
  assert.match(look, /姐姐在楼上，隔 1 层/);
  const r = goTo(root, 'fish', 'bath', { why: '泡澡' });

  assert.match(r.walk, /^走过去：穿过/);
  assert.equal(goTo(root, 'fish', 'bath', { why: '接着泡' }).walk, '', '没换屋不说路');
  assert.equal(goTo(root, 'fish', 'wc', { why: '刷牙', auto: true }).walk, '', '顺手挪的不说路');
  assert.match(homeLine(root, 'sister', Date.now(), null).text, /妹妹在.*同一层|妹妹在一楼卫生间.*楼下/);
  fs.rmSync(root, { recursive: true, force: true });
  ok('home 工具接上了：看一眼有空间、换屋子说这一路、叫醒那段带上隔着什么');
}

{
  const ROOT = new URL('..', import.meta.url);
  const fishSrc = fs.readFileSync(new URL('src/mcp-snowluma-safe.js', ROOT), 'utf8'), sisSrc = fs.readFileSync(new URL('sister/qq-mcp.mjs', ROOT), 'utf8');

  for (const s of [fishSrc, sisSrc]) assert.match(s, /\$\{r\.walk \? `\\n\$\{r\.walk\}` : ''\}/, '姐妹两边 go 都说这一路');
  for (const d of DOORS) assert.ok(d.name && d.rooms.length === 2);
  for (const room of Object.keys(FIXTURES)) assert.ok(aroundText(room, spotIn(room), roomName).length > 0, `${room} 说得出四周`);
  ok('姐妹同步、每间屋都说得出四周');
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'home-sit-'));

  goTo(root, 'fish', 'living', { why: '待着' });
  const r = sitDown(root, 'fish', '沙发');

  assert.equal(r.room, 'fishroom', '别的屋的沙发也能去');
  assert.equal(r.seat, '弧形大沙发');
  assert.match(r.walk, /坐电梯下了 1 层/); // 12-19 客厅下看鱼间（一层七米）坐直通电梯
  const w = readWhere(root, 'fish');

  assert.equal(w.spot, '弧形大沙发');
  const seen = placeOf(w, 0, LAYOUT, { open: 0, rooms: ROOMS });

  assert.ok(seen.sitting, '3D 里是坐着的');
  assert.ok(seen.at[1] > LAYOUT.floors[0], '身子落在座面上');
  const after = reportWhere(root, 'fish', 'idle');

  assert.equal(after.spot, '弧形大沙发', '定时报在哪时不把她从沙发上挪走');
  assert.throws(() => sitDown(root, 'fish', '月球'), /能坐的/);
  assert.equal(sitDown(root, 'sister', '床边').room, 'sisterRoom', '床边是自己的床');
  assert.equal(sitDown(root, 'fish', '床边').room, 'fishRoom');
  for (const s of SEATS) { assert.ok(s.re.test(s.n) || /圆凳|床边/.test(s.n), `${s.n} 认得自己的名字`); if (!ROOMS[s.room]) continue; const inRoom = ROOMS[s.room].spots.find(([re]) => re.test(s.n)); assert.ok(inRoom, `${s.n} 3D 里有位置`); }
  // 看鱼日记
  assert.deepEqual(readFishLog(root), []);
  assert.throws(() => writeFishLog(root, 'fish', '  '));
  assert.match(writeFishLog(root, 'fish', '一只海蜇漂过去').line, /妹妹：一只海蜇漂过去/);
  writeFishLog(root, 'sister', '小黄鱼一大群');
  assert.equal(readFishLog(root).length, 2, '两个人共用一本');
  fs.rmSync(root, { recursive: true, force: true });
  ok('坐下：别的屋走过去、3D 坐着、报在哪不挪走、床边是自己的床；看鱼日记两人共用');
}

{
  // 自拍的背景：站灶台前面朝东，身后（画面里）是西边的长桌
  const b = photoScene('kitchen', null);

  assert.equal(faceIn('kitchen'), 90);
  assert.match(b, /背景是她身后/);
  assert.match(b, /长桌/, '长桌在她身后');
  assert.match(b, /面朝[^。]*灶台[^。]*镜头后面/, '灶台在她眼前，点明拍不到');
  assert.doesNotMatch(b.split('她面朝')[0], /灶台/, '背景那段里没有灶台');
  const sofa = photoScene('fishroom', { spot: '弧形大沙发' });

  assert.doesNotMatch(sofa.split('她面朝')[0], /全景窗/, '坐沙发面朝全景窗：背景里没有窗');
  assert.match(sofa, /全景窗[^。]*镜头后面[^。]*也看不到窗外/);
  assert.equal(photoScene('没这屋'), '');
  assert.equal(photoScene('gallery'), '', '室外没有图纸上的家具，用陈设那段');
  assert.match(photoScene('wc', null), /素墙/, '身后贴墙就说是墙');
  assert.match(photoScene('sisterRoom', { spot: '晃晃椅' }), /画面(左边|正中|右边)/);
  ok('拍照的背景：按站的位置和朝向算身后，左中右都说得出，眼前的东西不进画面');
}

{
  const far = relationText('pier', null, 'lookout', null, '姐姐');
  assert.doesNotMatch(far, /隔壁|楼下|楼上/, '室外的距离不按楼层说');
  assert.match(far, /走过去 \d+ 步/);
  assert.match(relationText('beach', null, 'reading', null, '姐姐'), /在屋里/);
  assert.equal(relationWord('pier', 'lookout'), '在外面');
}

console.log(`\n全部通过：${passed} 组`);
