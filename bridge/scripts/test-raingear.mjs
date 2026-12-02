// 门厅的雨衣、雨靴、伞（src/raingear.js，2026-11-11）。只用临时目录，不碰活的 共享/家/、不起服务。
//   ① 下雨天出门默认带上、自己挑、淋着；风大伞撑不住；伞桶空了改穿雨衣；用过的晾着，三个钟头干；
//   ② 拿伞、放回、老爹拿走 / 还回（她俩记的、控制台、QQ 说的）；③ 屋里看得见、叫醒时看得见；④ 不下雨不碰雨具。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.BJ_TIME_SKEW_MS = '0';
const { activityAction, ACTIVITY_TOOL } = await import('../src/activity.js');
const { loadGear, raingearLine, umbrellaOf, DRY_MS } = await import('../src/raingear.js');
const { ownerAct, readOwnerEvents } = await import('../src/owner-home.js');
const { ownerUmbrellaSaid, ownerPresenceSaid, syncOwnerPresence } = await import('../src/owner-arrive.js');
const { roomNow, HOUSE } = await import('../src/home.js');

let passed = 0;
const ok = (n) => { passed += 1; console.log('✅', n); };

const mk = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'raingear-'));

 fs.mkdirSync(path.join(r, '共享', '家'), { recursive: true });

 return r; };

const T0 = Date.parse('2026-11-11T02:00:00Z');
const rainy = { rain: true, isDay: true, windLevel: 3, tempC: 12, text: '小雨' };
const nice = { rain: false, sunny: true, isDay: true, windLevel: 3, tempC: 14 };
const O = (x = {}) => ({ now: T0, rnow: T0, weather: rainy, tide: { level: -0.9, text: '干潮' }, ...x });
const at = (root, id) => loadGear(root).umbrellas.find((u) => u.id === id).at;

{
  const root = mk();
  assert.ok(ACTIVITY_TOOL.actions.includes('raingear'));
  assert.match(ACTIVITY_TOOL.description, /雨衣/);
  assert.match(HOUSE.rooms.hall.items.join(''), /雨衣/);
  const w = activityAction(root, 'fish', { action: 'walk', where: 'pier' }, O());
  assert.match(w, /伞/);
  assert.match(w, /蓝雨靴/);
  assert.match(w, /晾在门廊下/);
  const f = activityAction(root, 'sister', { action: 'fish' }, O());
  assert.match(f, /黄雨衣/, '钓鱼手要空出来，默认穿雨衣');
  const g = loadGear(root);
  assert.equal(g.coats.sister.wetAt, T0);
  assert.equal(g.boots.fish.wetAt, T0);
  assert.equal(g.umbrellas.filter((u) => u.wetAt === T0).length, 1, '走走用了一把伞');
  ok('下雨天出门：默认按活儿带上，回来晾着');
}

{
  const root = mk();
  assert.match(activityAction(root, 'fish', { action: 'walk', rain: 'coat' }, O()), /蓝雨衣/);
  assert.match(activityAction(root, 'fish', { action: 'walk', rain: 'none' }, O()), /淋着雨/);
  assert.match(activityAction(root, 'fish', { action: 'gulls', rain: 'umbrella', umbrella: '红伞' }, O()), /红伞/);
  assert.match(activityAction(root, 'fish', { action: 'walk', rain: 'umbrella' }, O({ weather: { ...rainy, windLevel: 6 } })), /伞撑不住.*雨衣/);
  ok('自己挑：雨衣 / 打伞（哪把）/ 淋着；风 6 级伞撑不住');
}

{
  const root = mk();
  const before = activityAction(root, 'fish', { action: 'walk' }, O({ weather: nice }));
  assert.doesNotMatch(before, /雨靴|伞/);
  assert.equal(fs.existsSync(path.join(root, '共享', '家', '雨具.json')), false, '不下雨不碰雨具');
  assert.doesNotMatch(activityAction(root, 'fish', { action: 'gym', kind: 'yoga' }, O()), /雨靴/, '屋里的不穿');
  ok('不下雨、在屋里：不碰雨具');
}

{
  const root = mk();
  assert.match(activityAction(root, 'fish', { action: 'raingear', do: 'take', umbrella: '透明' }, O()), /透明折叠伞/);
  assert.equal(at(root, 'clear'), 'fish');
  assert.match(activityAction(root, 'sister', { action: 'raingear' }, O()), /透明折叠伞在妹妹那儿/);
  assert.throws(() => activityAction(root, 'sister', { action: 'raingear', do: 'take', umbrella: '透明' }, O()), /不在伞桶里/);
  assert.match(activityAction(root, 'fish', { action: 'walk', rain: 'umbrella' }, O()), /撑着手上的透明折叠伞/, '手上有伞先用手上的');
  assert.equal(at(root, 'clear'), 'hall', '用完放回去晾着');
  activityAction(root, 'fish', { action: 'raingear', do: 'take' }, O());
  assert.match(activityAction(root, 'fish', { action: 'raingear', do: 'back' }, O()), /放回门厅伞桶/);
  assert.throws(() => activityAction(root, 'fish', { action: 'raingear', do: 'back' }, O()), /没拿着/);
  ok('她拿一把伞带着、放回；别人看得见在谁那儿');
}

{
  const root = mk();
  assert.match(activityAction(root, 'fish', { action: 'raingear', do: 'owner_took' }, O()), /老爹从伞桶里拿走了黑色大伞/);
  assert.equal(at(root, 'black'), 'owner');
  assert.match(raingearLine(root, 'fish', T0).text, /黑色大伞被老爹拿走了/);
  assert.match(raingearLine(root, 'sister', T0).text, /被老大拿走了/, '姐姐那边按她的叫法');
  assert.match(activityAction(root, 'sister', { action: 'raingear', do: 'owner_back' }, O()), /放回伞桶/);
  assert.equal(at(root, 'black'), 'hall');
  assert.equal(raingearLine(root, 'fish', T0).text, '');
  ok('她俩记老爹拿走 / 还回；叫醒时看得见');
}

{
  const root = mk();
  const r = await ownerAct(root, { action: 'umbrella', do: 'take', which: '蓝' }, { now: T0 });
  assert.equal(r.ok, true);
  assert.equal(at(root, 'blue'), 'owner');
  assert.match(readOwnerEvents(root, 'fish', 0).at(-1).text, /\{老爹\}从伞桶里拿走了蓝伞/);
  const r2 = await ownerAct(root, { action: 'umbrella', do: 'back' }, { now: T0 + 1000 });
  assert.equal(r2.ok, true);
  assert.equal(at(root, 'blue'), 'hall');
  const r3 = await ownerAct(root, { action: 'umbrella', do: 'back' }, { now: T0 + 2000 });
  assert.equal(r3.ok, false, '手上没伞还不了');
  ok('控制台：老爹拿伞 / 还伞，记动静');
}

{
  for (const s of ['我拿了把伞', '带了把伞', '拿把伞走了', '伞我拿走了', '我带了黑伞出门了', '拿了把蓝伞~']) assert.equal(ownerUmbrellaSaid(s)?.kind, 'take', s);
  for (const s of ['伞还回来了', '我把伞放回去了', '黑伞放回伞桶了', '伞还你们了']) assert.equal(ownerUmbrellaSaid(s)?.kind, 'back', s);
  for (const s of ['借了把伞', '撑了把伞', '带把伞', '记得带伞', '要不要带伞？', '明天我拿把伞', '等会拿了伞再说', '你拿了伞吗', '外面下雨了', '「我拿了把伞」', '伞', '拿了把伞，伞还回来了']) assert.equal(ownerUmbrellaSaid(s), null, s);

  assert.equal(ownerUmbrellaSaid('拿了把蓝伞').which, '蓝');
  assert.equal(ownerUmbrellaSaid('我拿了把伞', { hasReply: true }), null);
  assert.equal(ownerPresenceSaid('我拿了把伞'), '', '拿伞不当出门');
  ok('QQ 认拿伞 / 还伞：只认整句、做完了的，反例都不认');
}

{
  const root = mk();
  await syncOwnerPresence(root, '我拿了把伞', { now: T0 });
  assert.equal(at(root, 'black'), 'owner', '没说哪把先拿黑色大伞');
  await syncOwnerPresence(root, '我拿了把伞', { now: T0 + 1000 });
  assert.equal(loadGear(root).umbrellas.filter((u) => u.at === 'owner').length, 1, '两个进程收到同一句只算一次');
  await syncOwnerPresence(root, '伞还回来了', { now: T0 + 5 * 60e3 });
  assert.equal(at(root, 'black'), 'hall');
  await syncOwnerPresence(root, '出门了', { now: T0 + 10 * 60e3 });
  assert.equal(at(root, 'black'), 'hall', '只说出门不动伞');
  ok('QQ 同步：拿伞、同一句只算一次、还伞');
}

{
  const root = mk();
  activityAction(root, 'fish', { action: 'walk', rain: 'umbrella', umbrella: '红伞' }, O());
  activityAction(root, 'sister', { action: 'garden' }, O());
  const hall = roomNow(root, 'hall', T0 + 60e3, 'fish').stuff.join('；');
  assert.match(hall, /伞桶里：蓝伞、黑色大伞、透明折叠伞/);
  assert.match(hall, /黄雨衣还在滴水/);
  assert.match(roomNow(root, 'porch', T0 + 60e3, 'fish').stuff.join(''), /晾着红伞/);
  const later = T0 + DRY_MS + 60e3;
  assert.doesNotMatch(roomNow(root, 'hall', later, 'fish').stuff.join(''), /滴水|湿着/);
  assert.deepEqual(roomNow(root, 'porch', later, 'fish').stuff, []);
  assert.match(roomNow(root, 'hall', later, 'fish').stuff.join(''), /红伞/, '干了回到伞桶');
  ok('门厅、门廊看得见：伞桶里有哪几把、谁的雨衣在滴水、门廊晾着的伞，三个钟头干');
}

{
  assert.equal(umbrellaOf('黑伞'), 'black');
  assert.equal(umbrellaOf('折叠的'), 'clear');
  assert.equal(umbrellaOf(''), '');
  const root = mk();

  for (const id of ['blue', 'red', 'clear', 'black']) activityAction(root, 'fish', { action: 'raingear', do: 'take', umbrella: id }, O());

  assert.match(activityAction(root, 'sister', { action: 'walk', rain: 'umbrella' }, O()), /伞桶里没伞了.*黄雨衣/, '伞桶空了改穿雨衣');
  ok('认伞的叫法；伞桶空了改穿雨衣');
}

console.log(`\n全部通过：${passed} 组`);
