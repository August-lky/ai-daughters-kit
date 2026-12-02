// 统一状态中心（src/state-center.js）：版本号、自上次看过之后的变化、隐私、回合中途 / 发送前、原子落盘加锁。
// 只在系统临时目录里写文件，不碰 E:\qq-bridge\state。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createStateCenter, detectCommitment, isMeatyText, learnedFromTool, normalizeStateCenterConfig, toolBrief, visibility, privateMark, _internals } from '../src/state-center.js';

let passed = 0;
let failed = 0;
async function test(name, run) {
  try { await run(); passed++; console.log('PASS', name); } catch (error) { failed++; console.error('FAIL', name, '—', error?.stack ?? error); }
}
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'state-center-test-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 清不掉就算了 */ } });

function make(cfg = {}, file = '') {
  const clock = { t: 5_000_000 };
  const sc = createStateCenter({ file, getConfig: () => cfg, now: () => clock.t });
  return { sc, clock };
}

await test('版本号每次改动 +1，只增不减；同一处同一句 60 秒内不重复记', () => {
  const { sc, clock } = make();
  assert.equal(sc.version, 0);
  sc.append({ kind: 'promise', key: 'group:1', scope: 'group', label: '群', text: '我等下帮你查' });
  sc.append({ kind: 'learned', key: 'group:1', scope: 'group', text: '便签上记了：买牛奶' });
  assert.equal(sc.version, 2);
  const dup = sc.append({ kind: 'promise', key: 'group:1', scope: 'group', text: '我等下帮你查' });
  assert.equal(sc.version, 2, '重复的没涨版本');
  assert.ok(dup);
  clock.t += 61_000;
  sc.append({ kind: 'promise', key: 'group:1', scope: 'group', text: '我等下帮你查' });
  assert.equal(sc.version, 3);
  sc.setDoing('group:1', '在群里回话');
  assert.equal(sc.version, 4);
  sc.setDoing('group:1', '在群里回话');
  assert.equal(sc.version, 4, '没变不涨');
});

await test('自上次这个会话看过之后的变化：自己会话里的不带；看过就不再带；别处新增的带', () => {
  const { sc } = make();
  sc.append({ kind: 'promise', key: 'group:A', scope: 'group', label: '甲群', text: '周末一起去看海' });
  sc.append({ kind: 'learned', key: 'private:O', scope: 'owner', text: '记进本子了：老大不爱吃香菜' });
  let d = sc.deltaFor('group:A');
  assert.equal(d.entries.length, 1, '自己会话里的事不带');
  assert.equal(d.entries[0].kind, 'learned');
  sc.markSeen('group:A', d.version);
  assert.equal(sc.deltaFor('group:A').entries.length, 0, '看过就不再带');
  sc.append({ kind: 'promise', key: 'group:B', scope: 'group', label: '乙群', text: '明天给你发歌单' });
  d = sc.deltaFor('group:A');
  assert.equal(d.entries.length, 1);
  assert.equal(d.entries[0].key, 'group:B');
  assert.equal(sc.seenOf('group:A'), 2);
  sc.markSeen('group:A', 1);
  assert.equal(sc.seenOf('group:A'), 2, '看过的版本只往前走');
});

await test('叫醒时：回看窗口外的不带；心情和老大的话另有出处，不在这里重复', () => {
  const { sc, clock } = make({ windowMin: 30 });
  sc.append({ kind: 'promise', key: 'group:B', scope: 'group', text: '老的约定' });
  clock.t += 31 * 60e3;
  sc.append({ kind: 'promise', key: 'group:B', scope: 'group', text: '新的约定' });
  sc.append({ kind: 'owner', key: 'group:B', scope: 'group', text: '老大说了句话', important: true });
  sc.setMood('平静');
  sc.setMood('难过', { delta: 30 });
  const wake = sc.deltaFor('group:A', { mode: 'wake' }).entries.map((e) => e.text);
  assert.deepEqual(wake, ['新的约定']);
  const mid = sc.deltaFor('group:A', { mode: 'mid' }).entries.map((e) => e.kind);
  assert.deepEqual(mid, ['owner', 'mood'], '回合中途只带 important 的');
});

await test('回合中途 / 发送前：只要 important；发送前只看老大的话；两次递话隔一会儿', () => {
  const { sc, clock } = make({ midGapSec: 20, preSendGapSec: 90 });
  sc.append({ kind: 'owner', key: 'group:B', scope: 'group', label: '乙群', text: '别去了，改天', important: true });
  sc.append({ kind: 'learned', key: 'group:B', scope: 'group', text: '便签：x', important: true });
  sc.append({ kind: 'promise', key: 'group:B', scope: 'group', text: '普通承诺', important: false });
  const send = sc.deltaFor('group:A', { mode: 'send' }).entries.map((e) => e.kind);
  assert.deepEqual(send, ['owner']);
  assert.equal(sc.midReady('group:A'), true);
  sc.noteMid('group:A');
  assert.equal(sc.midReady('group:A'), false);
  clock.t += 21_000;
  assert.equal(sc.midReady('group:A'), true);
  sc.noteSend('group:A');
  clock.t += 60_000;
  assert.equal(sc.sendReady('group:A'), false);
  clock.t += 31_000;
  assert.equal(sc.sendReady('group:A'), true);
  clock.t += 25 * 60e3;
  assert.equal(sc.deltaFor('group:A', { mode: 'mid' }).entries.length, 0, '超过回合中途的回看窗口就不带');
});

await test('回合中途递过的单条（markShown）：不再重复递，叫醒时也不重复带；没递过的照样等着', () => {
  const { sc } = make();
  sc.append({ kind: 'promise', key: 'group:B', scope: 'group', label: '乙群', text: '关键的承诺要记着', important: true });
  sc.append({ kind: 'learned', key: 'group:B', scope: 'group', label: '乙群', text: '便签上记了：普通的事', important: false });
  const mid = sc.deltaFor('group:A', { mode: 'mid' });
  assert.equal(mid.entries.length, 1);
  sc.markShown('group:A', mid.entries);
  assert.equal(sc.deltaFor('group:A', { mode: 'mid' }).entries.length, 0, '递过的不再递');
  const wake = sc.deltaFor('group:A', { mode: 'wake' }).entries.map((e) => e.kind);
  assert.deepEqual(wake, ['learned'], '叫醒时只带没递过的');
  assert.equal(sc.seenOf('group:A'), 0, '单条递过不挪叫醒的水位');
});

await test('记忆是通的（2026-11-01 老大纠正）：哪儿来的都给原话，私聊来的在别处标一句', () => {
  for (const src of ['owner', 'group', 'house', 'sister', 'friend']) for (const v of ['owner', 'group', 'house', 'sister', 'friend']) assert.equal(visibility(src, v), 'full', src + '→' + v);
  assert.equal(privateMark('owner', 'group'), '〔私聊里的，别往外讲〕');
  assert.equal(privateMark('friend', 'house'), '〔私聊里的，别往外讲〕');
  assert.equal(privateMark('owner', 'owner'), '', '在老大私聊里不用标');
  assert.equal(privateMark('group', 'house'), '', '群里来的不用标');
});

await test('渲染：老大私聊里的承诺 / 记下的事，到群里也带原话，标「私聊里的，别往外讲」', () => {
  const { sc } = make();
  sc.append({ kind: 'promise', key: 'private:O', scope: 'owner', text: '今晚陪你看电影，别告诉别人腰疼的事' });
  sc.append({ kind: 'learned', key: 'private:O', scope: 'owner', text: '记进本子了：他今天腰疼' });
  sc.append({ kind: 'promise', key: 'group:B', scope: 'group', label: '乙群', text: '明天把歌单发到群里给大家看看吧' });
  const list = sc.deltaFor('group:A').entries;
  const inGroup = sc.render(list, { viewScope: 'group' });
  const joined = inGroup.join('\n');
  assert.match(joined, /你在老大私聊答应了：今晚陪你看电影，别告诉别人腰疼的事〔私聊里的，别往外讲〕/, joined);
  assert.match(joined, /记进本子了：他今天腰疼〔私聊里的，别往外讲〕/, joined);
  assert.match(joined, /你在「乙群」群里答应了：明天把歌单发到群里给大家看看吧/, joined);
  const inOwner = sc.render(list, { viewScope: 'owner' }).join('\n');
  assert.match(inOwner, /你在老大私聊答应了：今晚陪你看电影/, '老大私聊里的事在老大私聊里本来就能看');
  assert.match(inOwner, /你在「乙群」群里答应了/, '老大私聊视角：群里的事带原话');
});

await test('渲染：同样的行去重，最多 max 行，留最近的；不出现版本号 / 数字时间', () => {
  const { sc } = make();
  for (let i = 0; i < 12; i++) sc.append({ kind: 'promise', key: 'group:B', scope: 'group', label: '乙群', text: `约定第${i}件事要做的哦` });
  const lines = sc.render(sc.deltaFor('group:A').entries, { viewScope: 'owner', max: 5 });
  assert.equal(lines.length, 5);
  assert.match(lines.at(-1), /第11件/);
  assert.ok(lines.every((l) => !/版本|\bv\d+\b|\d{4,}/.test(l)), lines.join('|'));
});

await test('心情：词变了才记一条；第一次只是记下现在是什么', () => {
  const { sc } = make();
  assert.equal(sc.setMood('平静'), null);
  assert.equal(sc.version, 0);
  assert.equal(sc.setMood('平静'), null);
  const e = sc.setMood('开心', { reason: '老大夸了她', delta: 20 });
  assert.match(e.text, /从「平静」变成了「开心」（老大夸了她）/);
  assert.equal(e.important, true);
  const small = sc.setMood('有点开心', { delta: 3 });
  assert.equal(small.important, false);
  // 不给 delta 就拿「上次换词时的分」比
  const b = make().sc;
  b.setMood('平静', { score: 70 });
  assert.equal(b.setMood('平静', { score: 66 }), null, '词没变：不记，也不涨版本');
  assert.equal(b.version, 0);
  assert.equal(b.setMood('低落', { score: 40 }).important, true, '掉了三十分：是大起伏');
  assert.equal(b.setMood('有点累', { score: 33 }).important, false, '又掉七分：小起伏');
});

await test('承诺识别：保守，闲聊和反话不算', () => {
  for (const t of ['我等下帮你查一下哈', '答应你了，周末一起去', '我明天去给你发歌单', '好，我记得的', '保证不骗你']) assert.equal(detectCommitment(t), true, t);
  for (const t of ['哈哈哈', '今天天气不错', '我才不去呢', '我不会帮你的', '（发了个表情）', '[图片]', '嗯', '我去吃饭了']) assert.equal(detectCommitment(t), false, t);
});

await test('老大的话值不值得提：有点内容才算', () => {
  assert.equal(isMeatyText('别去了，改天吧'), true);
  for (const t of ['嗯', '好', '。。。', '（发了张图）', '[表情]', '[图片]']) assert.equal(isMeatyText(t), false, t);
});

await test('工具调用 → 「新记下的」一句；不认得的工具不记；摘要里不带令牌类字段', () => {
  assert.equal(learnedFromTool('mcp__qq-snowluma__qq_note', { text: '周五交作业' }), '便签上记了：周五交作业');
  assert.equal(learnedFromTool('remember', 'x'.repeat(100)).length < 70, true);
  assert.match(learnedFromTool('qq_remember_sticker', { note: '这张是撒娇用的' }), /表情的印象：这张是撒娇用的/);
  assert.equal(learnedFromTool('qq_send_message', { messages: ['hi'] }), null);
  assert.equal(learnedFromTool('qq_note', {}), null);
  const b = toolBrief('mcp__x__qq_get_unread_messages', { key: 'group:1', token: 'SECRET', limit: 30 });
  assert.equal(b.name, 'qq_get_unread_messages');
  assert.ok(!b.brief.includes('SECRET') && !/token/.test(b.brief), b.brief);
});

await test('关掉开关：不记、不涨版本、不给', () => {
  const { sc } = make({ enabled: false });
  assert.equal(sc.append({ kind: 'promise', key: 'group:B', scope: 'group', text: '会被忽略的约定内容' }), null);
  sc.setDoing('group:B', 'x');
  assert.equal(sc.version, 0);
  assert.deepEqual(sc.deltaFor('group:A').entries, []);
});

await test('落盘：原子写（临时文件 → rename）、不留 .tmp / .lock；重新打开读得回来，版本接着涨', () => {
  const file = path.join(tmp, 'a', 'state-center.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const { sc, clock } = make({}, file);
  sc.append({ kind: 'promise', key: 'group:B', scope: 'group', label: '乙群', text: '周末一起去看海' });
  sc.setMood('平静');
  assert.equal(sc.flush(), true);
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ['state-center.json']);
  const onDisk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(onDisk.version, 1);
  assert.equal(onDisk.entries[0].text, '周末一起去看海');
  // 重新打开
  const sc2 = createStateCenter({ file, getConfig: () => ({}), now: () => clock.t });
  assert.equal(sc2.version, 1);
  sc2.append({ kind: 'promise', key: 'group:C', scope: 'group', text: '再答应一件事情吧' });
  assert.equal(sc2.version, 2);
  assert.equal(sc2.snapshot().mood.word, '平静');
  sc.close(); sc2.close();
});

await test('落盘：锁被别人占着就先不写（不踩别人），过期的锁会被清掉；写不进去不抛错', () => {
  const file = path.join(tmp, 'b', 'state-center.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const lock = `${file}.lock`;
  fs.writeFileSync(lock, 'someone-else');
  const { sc } = make({}, file);
  sc.append({ kind: 'promise', key: 'group:B', scope: 'group', text: '占着锁的时候写' });
  assert.equal(sc.flush(), false, '锁在别人手里：不写');
  assert.ok(!fs.existsSync(file));
  assert.equal(sc.snapshot().file.dirty, true);
  // 锁过期了（上次写到一半崩了）：清掉再写
  const old = new Date(Date.now() - 60_000);
  fs.utimesSync(lock, old, old);
  assert.equal(sc.flush(), true);
  assert.ok(fs.existsSync(file) && !fs.existsSync(lock));
  // 目录没了：不抛错，留在内存里
  fs.rmSync(path.dirname(file), { recursive: true, force: true });
  sc.append({ kind: 'promise', key: 'group:B', scope: 'group', text: '目录没了也别崩' });
  assert.equal(sc.flush(), false);
  assert.ok(sc.version >= 2);
  sc.close();
});

await test('落盘：读到坏文件不崩，从空的开始（下一次整份重写）；老于 maxAgeH 的条目读回时丢掉', () => {
  const file = path.join(tmp, 'c', 'state-center.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '{"version": 7, "entries": [');
  const { sc } = make({}, file);
  assert.equal(sc.version, 0);
  sc.close();
  const clock = { t: 100 * 3600e3 };
  fs.writeFileSync(file, JSON.stringify({ version: 9, updatedAt: 1, entries: [{ v: 8, at: clock.t - 20 * 3600e3, kind: 'promise', key: 'g', scope: 'group', label: '', text: '太老的', important: false }, { v: 9, at: clock.t - 3600e3, kind: 'promise', key: 'g', scope: 'group', label: '', text: '一小时前的', important: false }] }));
  const sc3 = createStateCenter({ file, getConfig: () => ({ maxAgeH: 12 }), now: () => clock.t });
  assert.equal(sc3.version, 9, '版本接着文件里的走');
  assert.deepEqual(sc3.snapshot().entries.map((e) => e.text), ['一小时前的']);
  sc3.close();
});

await test('并发写：两个中心同时 flush 同一个文件，文件始终是完整的 JSON', () => {
  const file = path.join(tmp, 'd', 'state-center.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const a = make({}, file).sc;
  const b = make({}, file).sc;
  for (let i = 0; i < 50; i++) {
    a.append({ kind: 'promise', key: 'group:A', scope: 'group', text: `甲的第${i}件事情要办` });
    b.append({ kind: 'promise', key: 'group:B', scope: 'group', text: `乙的第${i}件事情要办` });
    (i % 2 ? a : b).flush();
    JSON.parse(fs.readFileSync(file, 'utf8'));
  }
  assert.deepEqual(fs.readdirSync(path.dirname(file)).sort(), ['state-center.json']);
  a.close(); b.close();
});

await test('配置收敛', () => {
  const c = normalizeStateCenterConfig({ wakeMax: 999, midMax: 0, enabled: 'x', clip: 'abc' });
  assert.equal(c.wakeMax, 30);
  assert.equal(c.midMax, 1);
  assert.equal(c.enabled, true);
  assert.equal(c.clip, 40);
});

await test('writeAtomic 导出可用（内部）', () => {
  assert.equal(typeof _internals.writeAtomic, 'function');
});

console.log(`\n${passed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);
