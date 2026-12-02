// 灯塔的家（src/home.js）：在哪、守灯、潮月、事件按小时固定、日志、自己挪地方
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { placeFor, watchState, moonOf, tideOf, eventsOfHour, recentEvents, reportWhere, goTo, readWhere, writeWatchLog, readWatchLog, homeLine, lookAround, homeSnapshot, HOUSE, roomNow, setRoomStuff, writeOwnerNote, ROOM_IDS, ownerPresenceLine } from '../src/home.js';
import { HOME_DIR_NAME, ownerLeave } from '../src/home.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const bj = (s) => Date.parse(`${s}+08:00`);
const sun = { sunrise: 6.2, sunset: 17.1, rain: false, code: 1 };

assert.equal(placeFor('fish', 'sleep', bj('2026-10-31T23:00:00')).room, 'fishRoom');
assert.equal(placeFor('sister', 'sleep', bj('2026-10-31T23:00:00')).room, 'sisterRoom');
assert.equal(placeFor('fish', 'read', bj('2026-10-31T10:00:00')).room, 'reading');
assert.notEqual(placeFor('fish', 'idle', bj('2026-10-31T15:30:00')).text, '喝下午茶', '2026-11-04：喝茶不规定钟点，闲着不自动算喝下午茶');
assert.deepEqual([placeFor('sister', 'tea', bj('2026-10-31T15:20:00')).room, placeFor('sister', 'tea', 0).spot], ['living', '弧形矮桌边']);
ok('在做的事 → 在哪间屋');

assert.equal(watchState(bj('2026-10-31T12:00:00'), sun).lit, false);
assert.equal(watchState(bj('2026-10-31T20:00:00'), sun).who, 'fish');
assert.equal(watchState(bj('2026-11-01T02:00:00'), sun).who, 'sister');
assert.equal(watchState(bj('2026-11-01T06:30:00'), sun).lit, false);
ok('守灯：日落到十二点妹妹，十二点到日出姐姐，白天灯歇着');

const m = moonOf(Date.UTC(2026, 9, 25, 12));
assert.ok(m.age >= 0 && m.age < 29.6);
const t = tideOf(bj('2026-10-31T12:00:00'));
assert.ok(t.level >= -1 && t.level <= 1 && t.text);
ok('月相和潮水算得出来');

const hour = bj('2026-10-31T21:00:00');
assert.deepEqual(eventsOfHour(hour, sun), eventsOfHour(hour, sun), '同一小时谁算都一样');
let any = 0;
for (let i = 0; i < 48; i++) any += eventsOfHour(hour + i * 3600e3, sun).length;
assert.ok(any > 15, `两天里海上总得有点事（${any}）`);
assert.ok(recentEvents(hour + 1800e3, sun, 6).every((e) => e.at <= hour + 1800e3), '没到点的事不报');
ok(`外面的事按小时固定、不是死海（48 小时 ${any} 件）`);

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'home-'));
reportWhere(root, 'fish', 'douyin', hour);
reportWhere(root, 'sister', 'sleep', hour);
assert.equal(readWhere(root, 'fish').room, 'living');
goTo(root, 'fish', 'terrace', { minutes: 30, why: '吹海风', now: hour });
assert.equal(reportWhere(root, 'fish', 'douyin', hour + 60e3).room, 'terrace', '自己挪了就听她的');
assert.equal(reportWhere(root, 'fish', 'sleep', hour + 120e3).room, 'terrace', '她自己挪的，睡着也听她的（老大：全屋位置都不写死）');
// 2026-11-05 醒来在哪就是哪：刚醒那 20 分钟还在原地，之后才跟着在做的事走
assert.equal(reportWhere(root, 'fish', 'douyin', hour + 40 * 60e3).room, 'terrace', '在外廊睡醒的，醒来还在外廊');
assert.equal(reportWhere(root, 'fish', 'douyin', hour + 61 * 60e3).room, 'terrace', '2026-11-11 晚：人不挪——醒了一阵也还在外廊，只换在干嘛');
assert.equal(readWhere(root, 'fish').text, '刷视频');
assert.throws(() => goTo(root, 'fish', 'moon'), /没有这间屋/);
goTo(root, 'fish', 'sisterRoom', { minutes: 600, why: '跟姐姐睡', now: hour });
assert.deepEqual(['room', 'spot'].map((k) => reportWhere(root, 'fish', 'sleep', hour + 3600e3)[k]), ['sisterRoom', '挤在被窝里'], '睡哪张床她自己定，睡着也算数');
assert.equal(reportWhere(root, 'fish', 'sleep', hour + 11 * 3600e3).room, 'sisterRoom', '2026-11-05 睡着以后只有被人挪了才变：给的时长过了也不会梦游回自己屋');
goTo(root, 'fish', 'sisterRoom', { why: '跟姐姐睡', now: hour });
assert.equal(reportWhere(root, 'fish', 'sleep', hour + 14 * 3600e3).room, 'sisterRoom', '不给时长：睡 14 个小时也不会被挪走');
assert.equal(reportWhere(root, 'fish', 'read', hour + 15 * 3600e3).room, 'sisterRoom', '醒了也还在，直到她自己再挪');
goTo(root, 'fish', 'auto', { now: hour });
assert.equal(reportWhere(root, 'fish', 'read', hour + 15 * 3600e3).room, 'reading', 'auto：她自己选跟着在做的事走');
assert.equal(reportWhere(root, 'fish', 'owner', hour + 15 * 3600e3 + 60e3).room, 'living', 'auto 一直算，跟着在做的事走');
goTo(root, 'fish', 'terrace', { why: '吹风', now: hour + 15 * 3600e3 + 2 * 60e3 });
assert.equal(readWhere(root, 'fish').follow, undefined, '她自己再挪就不跟了');
ok('空间感：报位置、自己挪地方、到点回来');

// 2026-11-11 晚（老大让主会话定的）：人不按钟点、不按在跟谁说话挪；闲着写「待着」不编吃饭烤火；守灯、睡觉照旧；config 能关
{
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'home-stay-'));
  const at = (s) => bj(`2026-11-11T${s}:00`);
  goTo(r, 'sister', 'living', { minutes: 60, why: '在弧形矮桌边喝下午茶', now: at('16:40'), auto: true });
  reportWhere(r, 'sister', 'idle', at('17:00'));
  const after = reportWhere(r, 'sister', 'idle', at('18:01'));
  assert.deepEqual([after.room, after.text], ['living', '待着'], '喝完茶不被挪去灶台「弄晚饭」');
  assert.deepEqual(['room', 'text'].map((k) => reportWhere(r, 'sister', 'idle', at('20:00'))[k]), ['living', '待着'], '晚上闲着不写「烤火发呆」');
  goTo(r, 'fish', 'gallery', { why: '外廊坐着', now: at('16:00') });
  const talk = reportWhere(r, 'fish', 'owner', at('16:10'));
  assert.deepEqual([talk.room, talk.text], ['gallery', '跟老爹说话'], '跟老爹说话也不挪，只换在干嘛');
  assert.deepEqual(['room', 'text'].map((k) => reportWhere(r, 'fish', 'owner', at('17:30'))[k]), ['gallery', '跟老爹说话'], '过一阵还在外廊');
  assert.equal(reportWhere(r, 'fish', 'group', at('17:31')).room, 'gallery', '看群也不挪');
  assert.equal(reportWhere(r, 'sister', 'watch', at('20:05')).room, 'watchRoom', '守灯照旧去值班室');
  assert.equal(reportWhere(r, 'sister', 'idle', at('23:00')).room, 'watchRoom', '守完留在那儿');
  fs.writeFileSync(path.join(r, 'config.json'), JSON.stringify({ homeStayPut: { enabled: false } }));
  const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'home-stay-off-'));
  fs.writeFileSync(path.join(r2, 'config.json'), JSON.stringify({ homeStayPut: { enabled: false } }));
  goTo(r2, 'sister', 'living', { minutes: 60, why: '喝茶', now: at('16:40'), auto: true });
  assert.deepEqual(['room', 'text'].map((k) => reportWhere(r2, 'sister', 'idle', at('18:01'))[k]), ['kitchen', '弄晚饭'], '开关关了回到原来的走位');
  for (const d of [r, r2]) fs.rmSync(d, { recursive: true, force: true });
  ok('人不挪：闲着留原处写待着，跟谁说话只换在干嘛；守灯照旧；开关关了回原来');
}

// 2026-11-06 老大：姐姐在跟妹妹看书，家里还写着「回火边，她还靠着睡」——挪地方时写的那句只说那一刻
{
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'home-why-'));
  const WHY = '回火边，她还靠着睡';
  reportWhere(r, 'sister', 'idle', hour);
  goTo(r, 'sister', 'living', { why: WHY, now: hour });
  assert.equal(reportWhere(r, 'sister', 'idle', hour + 5 * 60e3).text, WHY, '刚写的还算数');
  assert.equal(reportWhere(r, 'sister', 'sisters', hour + 6 * 60e3).text, '姐妹俩说话', '开始干别的了：写在干的事，不等 20 分钟');
  const later = reportWhere(r, 'sister', 'idle', hour + 37 * 60e3);
  assert.equal(later.text, '待着', '37 分钟前那句不再挂着，也不按钟点编「吃午饭」');
  assert.equal(later.room, 'living', '人还在那间屋（10-31 定的：不给时长就一直待着）');
  assert.equal(reportWhere(r, 'sister', 'read', hour + 38 * 60e3).text, '读书', '过了 20 分钟按在做的事写');
  goTo(r, 'sister', 'kitchen', { minutes: 40, why: '在灶台边做番茄炒蛋', now: hour + 39 * 60e3, auto: true });
  assert.equal(reportWhere(r, 'sister', 'owner', hour + 70 * 60e3).text, '在灶台边做番茄炒蛋', '给了时长的（做饭）到点前一直算数，边做边聊也是');
  assert.equal(reportWhere(r, 'sister', 'watch', hour + 71 * 60e3).text, '在灶台边做番茄炒蛋', '轮到她守灯、人在厨房：不写「厨房 · 守灯」');
  goTo(r, 'sister', 'watchRoom', { why: '上去看灯', now: hour + 72 * 60e3 });
  assert.equal(reportWhere(r, 'sister', 'watch', hour + 73 * 60e3).text, '守灯', '人在值班室才算守灯');
  goTo(r, 'sister', 'gallery', { why: '去这儿睡', now: hour + 80 * 60e3 });
  assert.equal(reportWhere(r, 'sister', 'sleep', hour + 81 * 60e3).text, '睡着');
  const woke = reportWhere(r, 'sister', 'sisters', hour + 90 * 60e3);
  assert.deepEqual([woke.room, woke.text], ['gallery', '姐妹俩说话'], '睡前写的「去这儿睡」醒了就过去了，人还在外廊');
  assert.equal(reportWhere(r, 'sister', 'idle', hour + 91 * 60e3).text, '待着');
  assert.match(homeLine(r, 'fish', hour + 91 * 60e3).text, /姐姐在外廊（待着）/, '她们看对方也是这句');
  fs.rmSync(r, { recursive: true, force: true });
  assert.match(ownerPresenceLine(r, 'fish', hour), /家里还没记过他在哪/, '没记过就照实说'); // 2026-11-11 根治 A：不替他猜在不在家，摆事实和时间
  goTo(r, 'owner', 'living', { minutes: 180, why: '回家了', now: hour });
  assert.match(ownerPresenceLine(r, 'sister', hour + 60e3), /家里记的：(今天|昨天) \d\d:\d\d 在圆客厅。/, '他点了回家：家里记的带时间');
  fs.appendFileSync(path.join(r, HOME_DIR_NAME, '老爹的动静.jsonl'), [{ at: hour - 4 * 3600e3, to: 'both', text: '{老爹}吃了隔夜面' }, { at: hour - 60e3, to: 'both', text: '{老爹}回家了，在圆客厅' }, { at: hour, to: 'both', text: '{老爹}吃了煮手擀面' }, { at: hour, to: 'both', text: '{老爹}往厨房添了土豆' }, { at: hour, to: 'fish', text: '{老爹}给妹妹喝了一口茶' }, { at: hour, to: 'sister', kind: 'touch', text: '{老爹}走过来，在你额头上亲了一下' }, { at: hour, to: 'fish', kind: 'touch', text: '{老爹}走过来，抱了你一下' }].map((e) => JSON.stringify(e)).join('\n') + '\n');
  const did = ownerPresenceLine(r, 'sister', hour + 60e3);
  assert.match(did, /这阵子：\d\d:\d\d 回家了，在圆客厅；\d\d:\d\d 吃了煮手擀面；\d\d:\d\d 走过来，在你额头上亲了一下。$/, did);
  assert.ok(!/隔夜面|土豆|一口茶|抱了你/.test(did), '太早的、添东西的、给另一个人的不带');
  assert.match(ownerPresenceLine(r, 'fish', hour + 60e3), /走过来，抱了你一下/, '亲抱这些动作只给被碰的那个人看');
  goTo(r, 'owner', 'owner', { why: '去了老大的屋', now: hour + 2 * 60e3 });
  const slept = ownerPresenceLine(r, 'fish', hour + 9 * 3600e3);
  assert.match(slept, /^【老爹】家里记的：(今天|昨天) \d\d:\d\d 在老爹的屋，之后没再记。$/, `太久没动静不替他说出门了：${slept}`);
  assert.ok(!/这会儿不在家/.test(slept), slept);
  ownerLeave(r, hour + 10 * 3600e3);
  assert.match(ownerPresenceLine(r, 'sister', hour + 10 * 3600e3 + 60e3), /^【老大】家里记的：(今天|昨天) \d\d:\d\d 出门了。/, '他自己点了出门：照实写几点出门');
  ok('挪地方时写的那句：只说那一刻，不挂着；老爹在不在家照他自己点的');
}

writeWatchLog(root, 'fish', '今晚灯亮着，闪两下，停一停。', hour);
assert.match(readWatchLog(root, 3)[0], /妹妹：今晚灯亮着/);
const line = homeLine(root, 'fish', hour + 60e3, sun);
assert.match(line.text, /^【家·灯塔】你在/);
assert.match(line.text, /姐姐在姐姐屋/);
assert.match(line.text, /前半夜归你守灯/);
assert.ok(line.text.length < 260, `叫醒那段要短（${line.text.length}）`);
assert.match(lookAround(root, 'sister', hour + 60e3, sun), /守灯日志最后几句/);
assert.equal(homeSnapshot(root, hour, sun).house.rooms.lamp.name, '灯室');
assert.ok(Object.keys(HOUSE.rooms).length >= 20);
ok('守灯日志、叫醒那一段、看一眼、控制台快照');

// ── 2026-11-05 屋子 = 固定陈设 + 现在实际在这儿的 ──
{
  const all = Object.values(HOUSE.rooms).flatMap((r) => r.items).join('\n');
  assert.ok(!/妹妹张罗|妹妹爱张罗/.test(all), '固定陈设里不写谁张罗（过时的话去掉）');
  assert.ok(!/下午茶的茶壶和杯子/.test(all), '茶具在哪由厨房记，不写死在陈设里');
  assert.ok(HOUSE.rooms.kitchen.items.some((x) => x.includes('茶柜')), '厨房陈设里有茶柜（家具）');
  const r3 = fs.mkdtempSync(path.join(os.tmpdir(), 'home-room-'));
  const T = bj('2026-11-05T15:00:00');
  goTo(r3, 'fish', 'reading', { now: T, why: '读书' });
  goTo(r3, 'owner', 'reading', { now: T, why: '看书' });
  writeOwnerNote(r3, '茶在窗台上', 'reading', T);
  const empty = roomNow(r3, 'reading', T + 60e3);
  assert.deepEqual(empty.people.map((p) => p.who), ['fish', 'owner']);
  assert.deepEqual(empty.stuff, [], '没接厨房时「放着什么」是空的');
  assert.deepEqual(empty.notes, ['茶在窗台上']);
  assert.doesNotMatch(lookAround(r3, 'fish', T + 60e3, sun), /现在这儿放着/, '什么都没放就不多说');
  setRoomStuff((rt, id, now, viewer) => (id === 'reading' ? [`窗台座上：司康 2 个（${viewer || '控制台'}）`] : []));
  assert.match(lookAround(r3, 'fish', T + 60e3, sun), /这间屋里：直书架[^\n]*。\n现在这儿放着：窗台座上：司康 2 个（fish）。/);
  const snap = homeSnapshot(r3, T + 60e3, sun);
  assert.deepEqual(Object.keys(snap.roomsNow), [...ROOM_IDS], '控制台快照每间屋都有「现在」');
  assert.deepEqual(snap.roomsNow.reading.stuff, ['窗台座上：司康 2 个（控制台）']);
  assert.deepEqual(snap.roomsNow.kitchen, { people: [], stuff: [], notes: [] });
  setRoomStuff(() => { throw new Error('坏了'); });
  assert.deepEqual(roomNow(r3, 'reading', T).stuff, [], '厨房读不了也不耽误看屋子');
  setRoomStuff(() => []);
  fs.rmSync(r3, { recursive: true, force: true });
  ok('屋子描述：固定陈设去掉过时的话；现在谁在、放着什么、字条按屋给；看一眼和控制台快照都带上');
}

// ── 2026-11-05 控制台家页的时间：本机时间存的（在哪、字条、now）扣掉偏差；厨房 / 海上的事 / 相册已经是真时间 ──
{
  const html = fs.readFileSync(new URL('../public/home.html', import.meta.url), 'utf8');
  assert.ok(html.includes('const hostHm = (ms) => hm(Number(ms) - hostShift());'));
  assert.ok(html.includes('从 ${hostHm(w.since || w.at)} 起'), '「从几点起」扣偏差');
  assert.ok(html.includes('更新于 ${hostHm(data.now)}'), '「更新于」扣偏差');
  assert.ok(html.includes('${hostHm(n.at)} ${n.text}'), '字条扣偏差');
  assert.ok(!/(?<!host)hm\((w\.since|w\.at|data\.now|n\.at)/i.test(html.replaceAll('hostHm(', 'HOST(')), '没有漏掉按本机时间显示的');
  // 页面上 hostHm 的算法：本机快 3 小时，本机 15:00 显示成北京 12:00
  const hm = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(11, 16);
  const data = { now: bj('2026-11-05T15:00:00'), realNow: bj('2026-11-05T12:00:00') };
  const hostShift = () => (data ? Number(data.now) - Number(data.realNow) || 0 : 0);
  const hostHm = (ms) => hm(Number(ms) - hostShift());
  assert.equal(hostHm(data.now), '12:00');
  assert.ok(html.includes('data.roomsNow'), '点开屋子读 roomsNow');
  assert.ok(html.includes('if (roomShown) showRoom(roomShown);'), '刷新时点开的屋子跟着更新');
  assert.ok(html.includes('k.elsewhere'), '厨房那块列出端到别的屋的东西');
  assert.ok(!html.includes('innerHTML'));
  ok('控制台家页：在哪 / 更新于 / 字条按北京真实时间；屋子「现在」和端走的东西都显示');
}

console.log(`全部通过：${passed} 组`);
