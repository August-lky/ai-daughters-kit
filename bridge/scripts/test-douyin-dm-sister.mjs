// 姐姐的抖音私信送对地方（2026-11-05 晚 dmsister）：把 bridge.js 里收私信、认人、攒通知、拼通知那几段抠出来，喂假的 chat-inbox / chat-policy 测。
// 不起桥接、不碰插件 state（全在临时目录）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import assert from 'node:assert/strict';

const src = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const cut = (from, to) => { const a = src.indexOf(from), b = src.indexOf(to, a + 1); assert.ok(a > 0 && b > a, `找不到 ${from}`); return src.slice(a, b); };
const contactSrc = cut('  function douyinContactV2(recipientId) {', '  const DOUYIN_FRIEND_PRIVACY_TEXT');
const collectSrc = cut('  function collectDouyinDmsV2() {', '  // ⚠ 2026-10-21：她在主人私聊里做 qq_wait_for_messages');
const pendingSrc = cut('  function pendingDouyinNoticeV2(key) {', '  function douyinNoticeTextV2(bundle) {');
const noticeStart = src.indexOf('  function douyinNoticeTextV2(bundle) {');
const noticeSrc = src.slice(noticeStart, src.indexOf('\n  function ', noticeStart + 10));
const wakeLine = src.split('\n').find((l) => l.includes("reason === 'douyinDm' && key && key === sisterPrivateKeyV2()"));
assert.ok(wakeLine, '唤醒原因那句不在了');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dm-sister-'));
const policy = { allowlist: [{ id: 'conv:owner', name: '便携式', role: 'owner' }, { id: 'conv:friend', name: '群友459', role: 'friend' }, { id: 'conv:sister', name: '克劳德', role: 'sister', mutual: true }] };
const inbox = [];
const wakes = [], chatLog = [];
const env = {
  cfg: { ownerQQ: '1', knownPeople: { 2: '姐姐（克劳德）', 3: '群友' } },
  isSisterQQ: (uid) => /姐姐/.test(String({ 2: '姐姐（克劳德）', 3: '群友' }[String(uid)] || '')),
  douyinMonitor: { dms: [], sisterDms: [], dmCursor: 0, notice: null, brk: null, played: null, tells: [] },
  readDouyinJsonV2: (name) => (name === 'chat-policy.json' ? policy : null),
  readDouyinJsonlV2: (name) => (name === 'chat-inbox.jsonl' ? inbox : []),
  saveDouyinMonitorV2: () => {},
  log: () => {},
  scheduleWakeV2: (key, reason) => wakes.push(`${key}|${reason}`),
  fishChatLog: { append: (row) => chatLog.push(row) },
  hormoneRecord: () => {},
  OWN: () => '老大',
  currentMode: 'reserved2', socialV2: { paused: false },
  DOUYIN_NOTICE_TTL_MS: 3600e3, clockSkewMs: 0,
  DOUYIN_FRIEND_PRIVACY_TEXT: () => '【隐私】他是朋友，不是老大。',
  douyinDmTextV2: (e) => e.text,
};
const names = Object.keys(env);
const build = new Function(...names, `${contactSrc}\n${collectSrc}\n${pendingSrc}\n${noticeSrc}\nreturn { douyinContactV2, sisterPrivateKeyV2, collectDouyinDmsV2, checkDouyinDmsV2, pendingDouyinNoticeV2, clearDouyinNoticeV2, douyinNoticeTextV2 };`);
const B = build(...names.map((k) => env[k]));
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

assert.deepEqual(B.douyinContactV2('conv:sister'), { name: '克劳德', isOwner: false, isSister: true });
assert.equal(B.douyinContactV2('conv:friend').isSister, false);
assert.equal(B.sisterPrivateKeyV2(), 'private:2');
ok('白名单 role sister 认成姐姐；跟姐姐的私聊是 private:2');

const t = Date.now();
inbox.push({ at: t, recipientId: 'conv:sister', name: '克劳德', direction: 'incoming', messageId: 'm1', text: '妹妹在干嘛' });
B.checkDouyinDmsV2();
assert.deepEqual(wakes, ['private:2|douyinDm'], '叫醒跟姐姐的私聊，不叫老大私聊');
assert.equal(env.douyinMonitor.dms.length, 0); assert.equal(env.douyinMonitor.sisterDms.length, 1);
assert.deepEqual(chatLog[0].session, { type: 'douyin-sister' }); assert.equal(chatLog[0].who, '姐姐');
ok('姐姐发来：叫醒跟姐姐的私聊；记成姐妹私信（douyin-sister），不进老大那份');

assert.equal(B.pendingDouyinNoticeV2('private:1'), null, '老大私聊不带姐姐的');
const bundle = B.pendingDouyinNoticeV2('private:2');
assert.ok(bundle?.sister && bundle.dms.length === 1);
const text = B.douyinNoticeTextV2(bundle);
assert.match(text, /【抖音私信·姐姐】/); assert.match(text, /妹妹在干嘛/);
assert.doesNotMatch(text, /他是朋友/); assert.doesNotMatch(text, /抖音私信·朋友/);
B.clearDouyinNoticeV2(bundle);
assert.equal(env.douyinMonitor.sisterDms.length, 0);
ok('跟姐姐的私聊带上【抖音私信·姐姐】，不带朋友隐私；送到就清掉');

wakes.length = 0;
inbox.push({ at: t + 1, recipientId: 'conv:friend', name: '群友459', direction: 'incoming', messageId: 'm2', text: '嗨' });
inbox.push({ at: t + 2, recipientId: 'conv:owner', name: '便携式', direction: 'incoming', messageId: 'm3', text: '在吗' });
B.checkDouyinDmsV2();
assert.deepEqual(wakes, ['private:1|douyinDm']);
const ownerText = B.douyinNoticeTextV2(B.pendingDouyinNoticeV2('private:1'));
assert.match(ownerText, /抖音私信·朋友/); assert.match(ownerText, /他是朋友/);
ok('朋友、老大的照旧：叫醒老大私聊，朋友的带隐私那段');

env.cfg.knownPeople = { 3: '群友' };
wakes.length = 0;
inbox.push({ at: t + 3, recipientId: 'conv:sister', name: '克劳德', direction: 'incoming', messageId: 'm4', text: '在吗' });
B.checkDouyinDmsV2();
assert.deepEqual(wakes, ['private:1|douyinDm'], '找不到跟姐姐的私聊：放老大这边，不丢');
ok('找不到跟姐姐的私聊会话时不丢，放老大这边');

assert.match(wakeLine, /姐姐在抖音私信里找你/);
const shared = src.slice(src.indexOf('// 2026-10-21：抖音私信也是她经历过的事'), src.indexOf('for (const [k, dmRows] of byContact)'));
assert.match(shared, /!who\.isOwner && !who\.isSister && !ownerView/);
ok('唤醒原因写「姐姐在抖音私信里找你」；共享记忆里姐姐的哪儿都看得到（只有朋友的只放主人私聊）');

console.log(`全部通过：${passed} 组`);
