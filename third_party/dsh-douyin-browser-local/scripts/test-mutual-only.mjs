// 只有互相关注的才能私信（2026-11-05，mutual）：离线，只读源码和策略文件
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';

const src = fs.readFileSync(new URL('../chat-service.mjs', import.meta.url), 'utf8');
const a = src.indexOf('const mutualOk');
const b = src.indexOf('function messagesOf(');
assert.ok(a > 0 && b > a, '找不到 validatePolicy');
const validatePolicy = new Function(`${src.slice(a, b)}\nreturn validatePolicy;`)();
const entry = (extra = {}) => ({ id: 'conv:x', name: 'x', followed: true, isGroup: false, verifiedAt: '2026-11-05T00:00:00Z', ...extra });
const pol = (...allowlist) => ({ version: 1, enabled: true, allowlist, dailyReplyLimit: 40 });

test('陌生人 / 单向关注不放行', () => {
  assert.throws(() => validatePolicy(pol(entry())), /互相关注/);
  assert.throws(() => validatePolicy(pol(entry({ mutual: false }))), /互相关注/);
});
test('互关放行；老大和朋友照旧', () => {
  validatePolicy(pol(entry({ mutual: true })));
  validatePolicy(pol(entry({ role: 'owner' }), entry({ id: 'conv:y', role: 'friend' })));
});
test('原有检查还在：群聊、没核对不放行', () => {
  assert.throws(() => validatePolicy(pol(entry({ mutual: true, isGroup: true }))), /核对/);
  assert.throws(() => validatePolicy(pol(entry({ mutual: true, verifiedAt: '' }))), /核对/);
});
test('configure 只在读到「相互关注」时写 mutual:true', () => {
  assert.match(src, /mutual: contact\.relationshipEvidence\?\.label === '相互关注'/);
});
test('现在的白名单文件照常过关', () => {
  validatePolicy(JSON.parse(fs.readFileSync(new URL('../state/chat-policy.json', import.meta.url), 'utf8')));
});
