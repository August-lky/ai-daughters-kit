// 2026-11-09 妹妹收尾干净就不再多调一次模型。只测插件的判断，不碰活的 DSH。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const file = path.join(os.homedir(), '.dsh', 'plugins', 'qq-agent-presets', 'qq-turn-close.mjs');

if (!fs.existsSync(file)) { console.log('跳过：本机没有插件'); process.exit(0); }

const { closeVerdict, createTurnClose, installTurnClose } = await import(pathToFileURL(file).href);
const P = 'mcp__snowluma__';
const READ = '已读 3 条（到 #120），还剩 0 条未读。下次怎么醒：潜水、不定时；@ / 叫名字。';
const SENT = JSON.stringify({ ok: true, key: 'group:1', sent: 1, failed: [], delays: [], quoted: false, now: '11/09 11:32' });

// 标已读
assert.equal(closeVerdict(`${P}qq_mark_read`, { throughSeq: 1 }, READ), 'close');
assert.equal(closeVerdict(`${P}qq_mark_read`, {}, `${READ}（下回说完就不等的话，发的时候填 markReadThroughSeq，就不用多走这一步了）`), 'close', '省步提醒不算要她看');
assert.equal(closeVerdict(`${P}qq_mark_read`, {}, READ.replace('还剩 0', '还剩 2')), 'open', '还有未读');
assert.equal(closeVerdict(`${P}qq_mark_read`, {}, `${READ} 刚还有人在说话。`), 'open', '桥接附了提醒');
assert.equal(closeVerdict(`${P}qq_mark_read`, {}, '已读 3 条，还剩 0 条未读。⚠ 现在没有能叫醒你的条件。'), 'open', '没有能叫醒的条件');
assert.equal(closeVerdict(`${P}qq_mark_read`, {}, READ, true), 'open', '工具报错');
assert.equal(closeVerdict(`${P}qq_mark_read`, {}, '{"ok":true}'), 'open', '认不出的样子算要看');

// 发消息
assert.equal(closeVerdict(`${P}qq_send_message`, { markReadThroughSeq: 9 }, `${SENT}\n${READ}`), 'close');
assert.equal(closeVerdict(`${P}qq_send_sticker`, { markReadThroughSeq: 9 }, `${SENT}\n${READ}`), 'close');
assert.equal(closeVerdict(`${P}qq_send_message`, {}, SENT), 'neutral', '没填水位：发了话但没收尾');
assert.equal(closeVerdict(`${P}qq_send_message`, { markReadThroughSeq: 9 }, SENT), 'open', '标已读没回来');
assert.equal(closeVerdict(`${P}qq_send_message`, { markReadThroughSeq: 9 }, `${SENT}\n（顺手标已读没成：x，要的话再调 qq_mark_read）`), 'open', '顺手标没成');

for (const extra of [{ newWhileTyping: [{ seq: 1 }] }, { held: 1, heldHint: 'x' }, { hint: 'x' }, { failed: ['a'] }, { ok: false }, { newSinceThinking: 2 }]) {
  assert.equal(closeVerdict(`${P}qq_send_message`, { markReadThroughSeq: 9 }, `${JSON.stringify({ ...JSON.parse(SENT), ...extra })}\n${READ}`), 'open', `要她看：${Object.keys(extra)}`);
}

assert.equal(closeVerdict(`${P}qq_send_message`, { markReadThroughSeq: 9 }, `${JSON.stringify({ ...JSON.parse(SENT), warn: '分太多条', splitWarn: 'x', stickerHint: 'x' })}\n${READ}`), 'close', '写法建议不留她');

// 唤醒设置
const WAKE = { ok: true, key: 'group:1', markedCount: 1, unreadCount: 0, readThroughSeq: 5, wakeConfig: {}, wakeSafety: { guaranteed: true } };
assert.equal(closeVerdict(`${P}qq_set_wake_config`, { throughSeq: 5 }, JSON.stringify(WAKE)), 'close');
assert.equal(closeVerdict(`${P}qq_set_wake_config`, {}, JSON.stringify(WAKE)), 'open', '没确认已读只是改设置');
assert.equal(closeVerdict(`${P}qq_set_wake_config`, { throughSeq: 5 }, JSON.stringify({ ...WAKE, unreadCount: 1 })), 'open');
assert.equal(closeVerdict(`${P}qq_set_wake_config`, { throughSeq: 5 }, JSON.stringify({ ...WAKE, hint: 'x' })), 'open');
assert.equal(closeVerdict(`${P}qq_set_wake_config`, { throughSeq: 5 }, JSON.stringify({ ...WAKE, wakeSafety: { guaranteed: false } })), 'open');

// 别的工具
assert.equal(closeVerdict(`${P}home`, {}, READ), 'open');
assert.equal(closeVerdict('qq_mark_read', {}, READ), 'open', '不是她的 QQ 工具');

// 一步里几个工具一起看
const agent = {}, res = (text, isError = false) => ({ isError, content: [{ type: 'text', text }] });
const run = (calls, payload = {}, opts = {}) => {
  const c = createTurnClose({ isOff: () => false, ...opts });

  for (const [name, args, text, err] of calls) c.onResult({ agent, name: `${P}${name}`, arguments: args }, res(text, err));

  return c.shouldStop({ agent, step: 3, messages: [], ...payload });
};

assert.equal(run([['qq_mark_read', {}, READ]]), true, '收尾干净：结束');
assert.equal(run([['qq_send_message', {}, SENT], ['qq_mark_read', {}, READ]]), true, '同一步发话加收尾');
assert.equal(run([['qq_send_message', {}, SENT]]), false, '只发话不收尾：她可能还要等回复');
assert.equal(run([['home', {}, 'x'], ['qq_mark_read', {}, READ]]), false, '同一步有别的结果要看');
assert.equal(run([['qq_mark_read', {}, READ]], { messages: [{ role: 'user' }] }), false, '有新消息递进来');
assert.equal(run([['qq_mark_read', {}, READ]], { step: 1 }), false, '第一步不拦');
assert.equal(run([['qq_mark_read', {}, READ]], {}, { isOff: () => true }), false, '开关关着');
assert.equal(run([['qq_mark_read', '{"throughSeq":3}', READ]]), true, '参数是字符串也认');
assert.equal(run([]), false, '没工具结果');

{
  const c = createTurnClose({ isOff: () => false });

  c.onResult({ agent, name: `${P}qq_mark_read`, arguments: {} }, res(READ));
  assert.equal(c.shouldStop({ agent, step: 2, messages: [] }), true);
  assert.equal(c.shouldStop({ agent, step: 3, messages: [] }), false, '记录一步一清');
  c.onResult({ agent, parent: 'x', name: `${P}qq_mark_read`, arguments: {} }, res(READ));
  assert.equal(c.shouldStop({ agent, step: 2, messages: [] }), false, '嵌套调用不算');
}

// 接线：该结束时不走后面的流程，不该结束时照常往下
{
  const on = {};

  installTurnClose({ on: (name, fn) => { on[name] = fn; } });
  on['tools/result']({ agent, name: `${P}qq_mark_read`, arguments: {} }, res(READ));
  let called = 0;
  const off = path.join(os.homedir(), '.dsh', 'qq-turn-close.off');

  if (!fs.existsSync(off)) assert.deepEqual(await on['agent/pre-step']({ agent, step: 2, messages: [] }, () => { called += 1; }), { kind: 'reject' });

  assert.equal(called, 0);
  assert.deepEqual(await on['agent/pre-step']({ agent, step: 3, messages: [] }, () => { called += 1;

 return { kind: 'enter', messages: [] }; }), { kind: 'enter', messages: [] });
  assert.equal(called, 1);
}

// 她知道这件事
assert.match(fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8'), /这是这一轮的最后一个动作/);
assert.match(fs.readFileSync(path.join(path.dirname(file), 'presets', 'qq-chat-v2.patch.yml'), 'utf8'), /收尾是这一轮的最后一个动作/);
assert.match(fs.readFileSync(path.join(path.dirname(file), 'qq-tool-restrict.mjs'), 'utf8'), /typeof ctx\.on === 'function'\) installTurnClose\(ctx\)/);

console.log('收尾判断全部通过');
