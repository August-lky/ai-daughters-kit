// 她睡着时哪些唤醒要拦下（2026-11-08：抖音分享视频不该把她弄醒）。纯函数 + 读源码，不碰活的桥接和 config.json。
// 跑法：node scripts/test-sleep-wake-gate.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { asleepWakeBlocked as blocked } from '../src/sleep-stages.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let pass = 0;
const ok = (name) => { pass += 1; console.log(`✅ ${name}`); };

for (const live of [true, false]) {
  for (const reason of ['douyinDm', 'douyinTrouble']) {
    assert.equal(blocked({ ownerPrivate: true, reason, live }), true, `${reason} live=${live}`);
  }
}
ok('抖音私信和抖音通知：新旧规则下都拦');

for (const reason of ['replyCheck', 'proactiveCheck', 'timeout', 'ownerIdle']) {
  assert.equal(blocked({ ownerPrivate: true, reason, live: true }), true, reason);
}
assert.equal(blocked({ ownerPrivate: true, reason: 'admin', live: true }), false);
ok('新规则：老大私聊只有 admin 能过，回复检查、主动检查都拦');

assert.equal(blocked({ ownerPrivate: true, reason: 'replyCheck', live: false }), false);
assert.equal(blocked({ ownerPrivate: true, reason: 'admin', live: false }), false);
ok('退回旧规则：老大 QQ 私聊的其它原因照旧能过');

for (const live of [true, false]) {
  for (const reason of ['admin', 'replyCheck', 'douyinDm']) {
    assert.equal(blocked({ ownerPrivate: false, reason, live }), true, `${reason} live=${live}`);
  }
}
ok('不是老大私聊：一律拦');

const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
assert.ok(bridge.includes('asleepWakeBlocked({ ownerPrivate, reason, live: sleepWakeLiveV2() })'), '桥接要走这个判断');
assert.ok(/import \{[^}]*asleepWakeBlocked[^}]*\} from '\.\/sleep-stages\.js'/.test(bridge), '桥接要引入它');
ok('桥接的 sendWakePromptV2 走的是这个判断');

console.log(`全部通过：${pass} 组`);
