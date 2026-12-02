// 脑子里的小黑板（src/mind-board.js）：按地方叫、只给别处的她看、看过不再带、最多 3 条、回应带回给问的那个、号码不收
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { placeOf, writeBoard, replyBoard, listBoard, boardLine } from '../src/mind-board.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'board-'));
const cfg = { ownerQQ: '111', houseGroups: { 222: '小房子' }, groupAliases: { 333: '群D' }, knownPeople: { 444: '克劳德姐姐' } };
const OWNER = 'private:111', HOUSE = 'group:222', GROUP = 'group:333';

assert.equal(placeOf(OWNER, cfg), '跟老大说话的我');
assert.equal(placeOf(HOUSE, cfg), '小房子里的我');
assert.equal(placeOf(GROUP, cfg), '群「群D」里的我');
assert.equal(placeOf('private:444', cfg), '跟克劳德姐姐私聊的我');
ok('按地方叫，不起小名');

const t0 = Date.UTC(2026, 9, 31, 12);
const q = writeBoard(root, { key: HOUSE, cfg, text: '客厅那面墙刷暖白还是浅灰？', ask: true, now: t0 });
writeBoard(root, { key: HOUSE, cfg, text: '我在小房子已经跟老大说过 QQ 堵了的事了', now: t0 + 1000 });
assert.throws(() => writeBoard(root, { key: OWNER, cfg, text: '他的号码是 13800138000', now: t0 }), /号码/);
assert.throws(() => writeBoard(root, { key: OWNER, cfg, text: '', now: t0 }), /要写点什么/);
ok('写：问一句 / 留一句；带号码、空的不收');

let own = boardLine(root, { key: HOUSE, seen: {}, now: t0 + 2000 });
assert.equal(own.text, '', '自己写的、还没人回：不给自己看');
const priv = boardLine(root, { key: OWNER, seen: {}, now: t0 + 2000 });
assert.match(priv.text, /小房子里的我在问：「客厅那面墙/);
assert.match(priv.text, /已经跟老大说过 QQ 堵了/);
assert.equal(boardLine(root, { key: OWNER, seen: priv.seen, now: t0 + 3000 }).text, '', '看过的不再带');
ok('叫醒时：别处的她能看到，看过的不再带');

replyBoard(root, { key: OWNER, cfg, id: q.id, text: '暖白，跟姐姐的台灯配', now: t0 + 4000 });
own = boardLine(root, { key: HOUSE, seen: own.seen, now: t0 + 5000 });
assert.match(own.text, /你问的「客厅那面墙.*跟老大说话的我说「暖白/s);
replyBoard(root, { key: HOUSE, cfg, id: q.id, close: true, now: t0 + 6000 });
assert.equal(boardLine(root, { key: GROUP, seen: {}, now: t0 + 7000 }).text.includes('客厅那面墙'), false, '定了的不再给别处看');
assert.match(listBoard(root, { key: HOUSE, now: t0 + 7000 }), /定了/);
ok('回应带回给问的那个；定了就收起');

for (let i = 0; i < 6; i++) writeBoard(root, { key: GROUP, cfg, text: `第 ${i} 句`, now: t0 + 8000 + i });
const many = boardLine(root, { key: OWNER, seen: {}, now: t0 + 9000 });
assert.equal((many.text.match(/^· /gm) || []).length, 3, '最多 3 条');
assert.equal(boardLine(root, { key: OWNER, seen: {}, now: t0 + 8 * 86400e3 }).text, '', '7 天前的收起来');
ok('一次最多 3 条，7 天前的自动收起');

// 2026-10-31 急事：一条不落、排最前，不被「最多 3 条」挤掉
const urg = writeBoard(root, { key: HOUSE, cfg, text: '老大发烧了，群里别闹他', urgent: true, now: t0 + 8100 });
assert.equal(urg.urgent, true);
const withUrgent = boardLine(root, { key: OWNER, seen: {}, now: t0 + 9000 });
assert.match(withUrgent.text, /^【小黑板】[^\n]*\n· 【急事】\d\d:\d\d 小房子里的我写了：「老大发烧了/); // 2026-11-11 根治 A：带几点写的
assert.equal((withUrgent.text.match(/^· /gm) || []).length, 4, '急事 + 平常的 3 条');
assert.equal(writeBoard(root, { key: GROUP, cfg, text: '平常一句', now: t0 + 8200 }).urgent, undefined, '不标就不是急事');
ok('急事：一条不落、排最前，标着【急事】');

// 会话互通只递这一轮以后新写的（审查 10-31：旧的没看过的不能每 15 秒三条往里倒）
assert.equal(boardLine(root, { key: OWNER, seen: {}, now: t0 + 9000, since: t0 + 8150 }).text.includes('第 0 句'), false, 'since 之前的不递');
assert.match(boardLine(root, { key: OWNER, seen: {}, now: t0 + 9000, since: t0 + 8150 }).text, /平常一句/);
ok('since：只看这之后新写 / 新回的');

// 2026-10-31 睡前小会
{
  const { pickMeetingSelves, meetingPrompt } = await import('../src/mind-board.js');
  const n = t0 + 20 * 3600e3;
  const convs = [
    [OWNER, { recentMessages: [{ isSelf: true, at: n - 3600e3 }] }],                  // 睡觉的那个（排除）
    [HOUSE, { recentMessages: [{ isSelf: true, at: n - 600e3 }] }],                   // 今天说过 ✓（最近）
    [GROUP, { recentMessages: [{ isSelf: false, time: n - 60e3 }, { isSelf: true, time: n - 7200e3 }] }], // incoming 用 time ✓
    ['group:777', { recentMessages: [{ isSelf: false, time: n - 60e3 }] }],          // 今天只有别人说话 ✗
    ['group:888', { recentMessages: [{ isSelf: true, at: n - 20 * 3600e3 }] }],      // 昨天说的 ✗
    ['private:999', { recentMessages: [{ isSelf: true, at: n - 60e3 }] }]            // 当前模式没这个会话 ✗
  ];
  const keys = new Set([OWNER, HOUSE, GROUP, 'group:777', 'group:888']);
  assert.deepEqual(pickMeetingSelves(convs, { exclude: OWNER, keys, now: n, minSaid: 1 }), [HOUSE, GROUP]);
  assert.deepEqual(pickMeetingSelves(convs, { exclude: OWNER, keys, now: n }), [], '2026-11-06 她 M38：只回了一两句的不问，有话说才开');
  assert.deepEqual(pickMeetingSelves([[HOUSE, { recentMessages: Array.from({ length: 6 }, () => ({ isSelf: true, at: n - 600e3 })) }]], { keys, now: n }), [HOUSE], '说得多的照旧问');
  assert.equal(pickMeetingSelves(convs, { exclude: OWNER, keys, now: n, max: 1, minSaid: 1 }).length, 1, '最多几个');
  const p = meetingPrompt(HOUSE, cfg);
  assert.match(p, /^【睡前小会】/);
  assert.match(p, /你是小房子里的我/);
  assert.ok(p.includes(`mind_board(action="write", key="${HOUSE}")`));
  assert.match(p, /没有就什么都不用做/);
  assert.match(p, /不用在这边发消息/);
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  const meet = bridge.slice(bridge.indexOf('function holdMindMeetingV2'), bridge.indexOf('const now36'));
  assert.ok(meet.includes('social.silentTurns.set(sessionId') && meet.includes('{ silent: true }'), '闲着的走后台静默回合');
  assert.ok(meet.includes("mode: 'inject'"), '正在说话的直接 inject');
  assert.ok(meet.includes('MEETING_DEFAULTS.cooldownMs'), '8 小时内只开一次');
  assert.ok(bridge.includes('const meetingSelves = holdMindMeetingV2(key);'), '她自己睡下时开');
  ok('睡前小会：今天别处说过话的几个她（不含睡觉的那个），一句短提示、只写黑板；静默回合；8 小时一次');
}
console.log(`全部通过：${passed} 组`);
