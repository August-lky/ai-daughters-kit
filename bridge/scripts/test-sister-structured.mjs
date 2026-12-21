// 大姐回话分栏（2026-12-17）：只有 replies / to_others 发出去，note 不发；交回话的那一步不算她用的工具
// 12-17 晚：--json-schema 换成回话工具 reply（中文按字节拼错），起进程不再带 --json-schema，回话从 mcp__sister-qq__reply 的参数里捡
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { structuredToRaw, routeReply, runClaude, spawnClaude, replyBlocks, outsideBlocks, noBlockNoteText } from '../sister/sister.mjs';
import { REPLY_TOOL, REPLY_FIELD_DESC, REPLY_TOOL_DESC, mergeReply, replyShape } from '../sister/reply-tool.mjs';
import { z } from 'zod';
import fs from 'node:fs';

let n = 0;
const t = async (name, fn) => { await fn(); n += 1; console.log('ok', name); };
const lines = (r) => r.sends.map((s) => `${s.peer}|${s.line}`);
const groups = { 小房子: 'group:1', 群D: 'group:2' };

await t('replies 发给找她的那一处，note 不发', () => {
  const so = { replies: ['姜茶十点二十好', '橘坐垫给你焐着'], note: '我带着鲸鲸和皎皎进城了。从灯塔门廊出发，大概 08:52 到。交接写好了。' };
  const r = routeReply(structuredToRaw(so), 'group:1', groups);
  assert.deepEqual(lines(r), ['group:1|姜茶十点二十好', 'group:1|橘坐垫给你焐着']);
  assert.ok(!structuredToRaw(so).includes('08:52'), 'note 不进要发的字');
});

await t('to_others：小鲸鱼、三妹、老大、群「名」、说说', () => {
  const so = { replies: [], to_others: [{ to: '小鲸鱼', text: '下来吃饭' }, { to: '→三妹：', text: '粥好了' }, { to: '老大', text: '伞带上' }, { to: '群「群D」', text: '早' }, { to: '说说', text: '今天落潮早' }] };
  const r = routeReply(structuredToRaw(so), 'group:1', groups);
  assert.deepEqual(lines(r).sort(), ['fish|下来吃饭', 'group:2|早', 'owner|伞带上', 'qzone|今天落潮早', 'sanmei|粥好了'].sort());
});

await t('不想回：replies 空的就一句不发', () => {
  const r = routeReply(structuredToRaw({ replies: [], note: '群里在互相催睡觉，不用我插嘴。' }), 'group:2', groups, { lurk: true });
  assert.deepEqual(r.sends, []);
  assert.equal(structuredToRaw({ replies: [] }), '[不回]');
});

await t('心情、下次醒、去睡、陪看都认，不发出去', () => {
  const raw = structuredToRaw({ replies: ['晚安'], mood: '心情：踏实，因为灯点上了', next_wake_min: 20, sleep: '自然醒', cowatch_every_min: 15, cowatch_pause_min: 30 });
  const r = routeReply(raw, 'owner', groups);
  assert.deepEqual(lines(r), ['owner|晚安']);
  assert.equal(r.moodSpec, '踏实，因为灯点上了');
  assert.equal(r.nextWakeMin, 20);
  assert.equal(r.sleepSpec, '自然醒');
  assert.equal(r.cowatchEveryMin, 15);
  assert.equal(r.pauseCowatchMin, 30);
});

await t('自己醒（没有「这一处」）：replies 发不出去，to_others 照发', () => {
  const r = routeReply(structuredToRaw({ replies: ['这句没处发'], to_others: [{ to: '小鲸鱼', text: '醒了没' }] }), null, groups);
  assert.deepEqual(lines(r), ['fish|醒了没']);
});

await t('一条里带换行拆成几条，每人还是最多 3 条，漏话拦截照旧', () => {
  const r = routeReply(structuredToRaw({ replies: ['一\n二', '三', '四', '我带着鲸鲸进城了。从门廊出发，过桥、码头，往公园走，大概 08:52 到。'] }), 'fish', groups);
  assert.deepEqual(lines(r), ['fish|一', 'fish|二', 'fish|三']);
  const r2 = routeReply(structuredToRaw({ replies: ['我带着鲸鲸进城了。从门廊出发，过桥、码头，往公园走，大概 08:52 到。', '走吧'] }), 'fish', groups);
  assert.deepEqual(lines(r2), ['fish|走吧']);
});

await t('runClaude：回话工具 reply 不算她用的工具，参数拿出来', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { end() {} };
  child.kill = () => {};
  const so = { replies: ['好'], note: '看了眼灶' };
  const p = runClaude({ child }, { prompt: 'x', sessionId: 's1' });
  const emit = (o) => child.stdout.emit('data', Buffer.from(`${JSON.stringify(o)}\n`));
  emit({ type: 'system', subtype: 'init' });
  emit({ type: 'assistant', message: { id: 'm1', content: [{ type: 'tool_use', id: 't1', name: 'mcp__sister-qq__home', input: { action: 'look' } }] } });
  emit({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 't2', name: REPLY_TOOL, input: so }] } });
  emit({ type: 'result', is_error: false, result: '交完了，收工。', session_id: 's1' });
  const r = await p;
  assert.deepEqual(r.structured, so);
  assert.deepEqual(r.toolsUsed.map((x) => x.name), ['mcp__sister-qq__home']);
});

await t('runClaude：一轮里交了两次，要发的话接起来，note 接起来', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { end() {} };
  child.kill = () => {};
  const p = runClaude({ child }, { prompt: 'x', sessionId: 's1' });
  const emit = (o) => child.stdout.emit('data', Buffer.from(`${JSON.stringify(o)}\n`));
  emit({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 't2', name: REPLY_TOOL, input: { replies: ['嗯'], note: '先应一声', next_wake_min: 10 } }] } });
  emit({ type: 'assistant', message: { id: 'm3', content: [{ type: 'tool_use', id: 't3', name: REPLY_TOOL, input: { replies: ['马上到'], to_others: [{ to: '三妹', text: '等我' }], note: '往灯室走' } }] } });
  emit({ type: 'result', is_error: false, result: '', session_id: 's1' });
  const r = await p;
  assert.deepEqual(r.structured, { replies: ['嗯', '马上到'], to_others: [{ to: '三妹', text: '等我' }], note: '先应一声 / 往灯室走', next_wake_min: 10 });
  assert.deepEqual(r.toolsUsed, []);
});

await t('回话工具：replies 必填、note 写明不会发出去、数字写成字符串也收；起进程不带 --json-schema', () => {
  const shape = z.object(replyShape(z));
  assert.ok(!shape.safeParse({ note: 'x' }).success, 'replies 必填');
  assert.ok(shape.safeParse({ replies: [], next_wake_min: '20' }).success);
  assert.match(REPLY_FIELD_DESC.note, /不会发出去/);
  assert.match(REPLY_TOOL_DESC, /每一轮最后调一次/);
  assert.equal(REPLY_TOOL, 'mcp__sister-qq__reply');
  let args = null;
  spawnClaude({ exe: 'x', sessionId: 's', resume: true, model: 'm', effort: 'medium', cwd: '.', spawnImpl: (exe, a) => { args = a; const c = { on() {} }; return c; } });
  assert.ok(!args.includes('--json-schema'), '不再硬按格式生成');
  assert.equal(mergeReply(null, { replies: ['a'] }).replies[0], 'a');
});

await t('工具服务：12-18 起不再登记 reply（工具参数一样出错字）', () => {
  const src = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
  assert.ok(!/registerTool\(REPLY_TOOL_NAME/.test(src));
  assert.ok(!src.includes("from './reply-tool.mjs'"));
});

// ── 12-18 <回话> 块：要说的话回到正文
const NL = '\n';
await t('<回话> 块：块里的发，块外是自己记的，不发', () => {
  const texts = ['先看了眼灶台，姜茶十点二十好。', '<回话>' + NL + '十点二十' + NL + '→三妹：杯子我摆好了' + NL + '心情：踏实，因为灯点上了' + NL + '</回话>' + NL + '交接写好了，等会儿上灯室。'];
  const said = replyBlocks(texts);
  assert.equal(said, '十点二十' + NL + '→三妹：杯子我摆好了' + NL + '心情：踏实，因为灯点上了');
  const r = routeReply(said, 'group:1', groups);
  assert.deepEqual(lines(r).sort(), ['group:1|十点二十', 'sanmei|杯子我摆好了'].sort());
  assert.equal(r.moodSpec, '踏实，因为灯点上了');
  assert.match(outsideBlocks(texts), /交接写好了/);
  assert.ok(!outsideBlocks(texts).includes('杯子我摆好了'));
});

await t('<回话> 块：没写块是 null（退回老办法）；空块是不回；两个块接起来；没收尾也认', () => {
  assert.equal(replyBlocks(['我回了小鲸鱼两条。']), null);
  assert.equal(replyBlocks(['<回话></回话>' + NL + '群里在互相催睡觉，不插嘴。']), '');
  assert.deepEqual(routeReply('', 'group:2', groups, { lurk: true }).sends, []);
  assert.equal(replyBlocks(['<回话>一</回话>', '看了下灶', '<回话>二</回话>']), '一' + NL + '二');
  assert.equal(replyBlocks(['<回话>' + NL + '马上到']), '马上到');
});

await t('runClaude：每段正文都收着（块不一定在最后那段）', async () => {
  const child = new EventEmitter();
  child.stdout = new EventEmitter();
  child.stderr = new EventEmitter();
  child.stdin = { end() {} };
  child.kill = () => {};
  const p = runClaude({ child }, { prompt: 'x', sessionId: 's1' });
  const emit = (o) => child.stdout.emit('data', Buffer.from(JSON.stringify(o) + NL));
  emit({ type: 'assistant', message: { id: 'm1', content: [{ type: 'text', text: '<回话>' + NL + '碗我洗' + NL + '</回话>' }] } });
  emit({ type: 'assistant', message: { id: 'm2', content: [{ type: 'tool_use', id: 't1', name: 'mcp__sister-qq__kitchen', input: { action: 'wash' } }] } });
  emit({ type: 'assistant', message: { id: 'm3', content: [{ type: 'text', text: '洗完了，回灯室。' }] } });
  emit({ type: 'result', is_error: false, result: '洗完了，回灯室。', session_id: 's1' });
  const r = await p;
  assert.equal(replyBlocks(r.texts), '碗我洗');
  assert.deepEqual(r.toolsUsed.map((x) => x.name), ['mcp__sister-qq__kitchen']);
});

await t('runClaude：一个汉字被拆在两块里也不乱码', async () => {
  const child = new EventEmitter();
  let enc = null;
  child.stdout = new EventEmitter();
  child.stdout.setEncoding = (e) => { enc = e; };
  child.stderr = new EventEmitter();
  child.stdin = { end() {} };
  child.kill = () => {};
  runClaude({ child }, { prompt: 'x', sessionId: 's1' }).catch(() => {});
  assert.equal(enc, 'utf8');
  child.emit('close', 0);
});

await t('没写块：一句不发（13:33 那段「多半是手滑，我就不回了」就是这么漏的）；下一轮递一句，一小时后不提', () => {
  const src = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  assert.ok(src.includes("const said = block !== null ? block : so ? structuredToRaw(so) : '';"), '没写块不再退回整段最后那段字');
  assert.deepEqual(routeReply('', 'owner', groups).sends, []);
  assert.match(noBlockNoteText(1000, 1000 + 60e3), /没放进 <回话> 块/);
  assert.equal(noBlockNoteText(1000, 1000 + 2 * 3600e3), '');
  assert.equal(noBlockNoteText(0), '');
});

console.log(`大姐回话分栏：${n} 组全过`);
