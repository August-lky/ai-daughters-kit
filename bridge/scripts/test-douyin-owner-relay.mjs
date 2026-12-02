// 抖音上跟老爹说的话转回私聊会话（2026-11-12）。只用临时目录，不碰正式 state、不碰浏览器。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readRelayEntries, readyBatches, relayTexts, RELAY_QUIET_MS } from '../src/douyin-owner-relay.js';
import { ownerRelayDecision, relayToHome } from 'file:///C:/Users/admin/.dsh/profiles/tauri/node_modules/dsh-douyin-browser-local/owner-relay.mjs';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-relay-'));
const root = path.join(tmp, 'qq'), plug = path.join(tmp, 'plugin-state');
fs.mkdirSync(path.join(root, 'state'), { recursive: true });
fs.mkdirSync(plug, { recursive: true });
fs.writeFileSync(path.join(plug, 'chat-policy.json'), JSON.stringify({ allowlist: [{ role: 'owner', id: 'conv:owner' }, { role: 'friend', id: 'conv:friend' }] }));
fs.writeFileSync(path.join(root, 'config.json'), `﻿${JSON.stringify({ ownerQQ: 111 })}`);
fs.writeFileSync(path.join(root, 'state', 'sessions.json'), JSON.stringify({ sessions: { 'private:111': 'session-home', 'group:222': 'session-group' } }));

let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`✅ ${name}`); };

ok('从群里的会话发给老爹：转回去', () => {
  const d = ownerRelayDecision({ recipientId: 'conv:owner', sessionId: 'session-group', root, pluginState: plug });
  assert.deepEqual([d.relay, d.fromKey], [true, 'group:222']);
});
ok('从老爹私聊那个会话发：照常发', () => assert.equal(ownerRelayDecision({ recipientId: 'conv:owner', sessionId: 'session-home', root, pluginState: plug }).relay, false));
ok('发给朋友：照常发', () => assert.equal(ownerRelayDecision({ recipientId: 'conv:friend', sessionId: 'session-group', root, pluginState: plug }).why, 'not-owner'));
ok('认不出会话 / 没有会话编号：照常发，不丢', () => {
  assert.equal(ownerRelayDecision({ recipientId: 'conv:owner', sessionId: 'session-x', root, pluginState: plug }).why, 'unknown-session');
  assert.equal(ownerRelayDecision({ recipientId: 'conv:owner', sessionId: '', root, pluginState: plug }).why, 'no-session-id');
});
ok('开关关了：照常发', () => {
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ ownerQQ: 111, douyinOwnerRelay: { enabled: false } }));
  assert.equal(ownerRelayDecision({ recipientId: 'conv:owner', sessionId: 'session-group', root, pluginState: plug }).why, 'off');
  fs.writeFileSync(path.join(root, 'config.json'), JSON.stringify({ ownerQQ: 111 }));
});

const file = path.join(root, 'state', 'douyin-owner-relay.jsonl');
const t0 = 1_800_000_000_000;
ok('记下来、工具结果说没发', () => {
  const r1 = relayToHome({ fromKey: 'group:222', recipientId: 'conv:owner', message: '早', root, now: t0 });
  relayToHome({ fromKey: 'group:222', recipientId: 'conv:owner', message: '下雨了', root, now: t0 + 3000 });
  assert.equal(r1.sent, false); assert.equal(r1.relayed, true); assert.match(r1.note, /先没在抖音发/);
  fs.appendFileSync(file, 'not json\n');
  assert.equal(readRelayEntries(file, 0).length, 2);
});
ok('还在说（不到 15 秒）：先不带、不推进', () => {
  const r = readyBatches(readRelayEntries(file, 0), t0 + 3000 + RELAY_QUIET_MS - 1);
  assert.deepEqual([r.ready.length, r.cursor], [0, 0]);
});
ok('说完了：两句一起带，游标推进后不重复', () => {
  const r = readyBatches(readRelayEntries(file, 0), t0 + 3000 + RELAY_QUIET_MS);
  assert.equal(r.ready.length, 1); assert.deepEqual(r.ready[0].messages, ['早', '下雨了']);
  assert.equal(readRelayEntries(file, r.cursor).length, 0);
});
ok('太旧的不带', () => {
  const r = readyBatches(readRelayEntries(file, 0), t0 + 7 * 3600e3);
  assert.deepEqual([r.ready.length, r.stale], [0, 2]); assert.ok(r.cursor > 0);
});
ok('带过去的话：原话、北京时间、怎么发都在，不替她拿主意', () => {
  const t = relayTexts({ fromLabel: '在群「群D」里', messages: ['早', '下雨了'], recipientId: 'conv:owner', lastAt: Date.UTC(2026, 10, 12, 5, 17), owner: '老爹' });
  assert.match(t.noteText, /【你自己从在群「群D」里带过来的】13:17/);
  assert.match(t.noteText, /「早」\n「下雨了」/);
  assert.match(t.wakeText, /douyin_chat_send（recipientId=conv:owner）/);
  assert.match(t.wakeText, /不用发都行/);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n全部通过：${n} 组`);
