// 唤醒里没变的段不重发（2026-10-25 省钱）：同一个会话、没压缩、12 小时内，没变的段不带；【你只有一个】只给新的几行；
// 发出去成功（commit）才算给过；换会话 / 压缩过就全量。从 bridge.js 源码里抠出这几个函数，配假的状态跑。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import { truncateText } from '../src/md-to-plain.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const src = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const start = src.indexOf('  const sentSectionsV2 = new Map();');
const end = src.indexOf('  // ── 会话互通（2026-10-31'); // 会话互通那段起定时器，不切进来
assert.ok(start > 0 && end > start, '找到那段源码');
const body = src.slice(start, end);

const now = Date.now();
const env = {
  state: { sessions: { 'private:1': 'sid-a' } },
  comps: { 'sid-a': 0 },
  conversations: new Map([['group:9', { recentMessages: [{ at: now - 60e3, sender: '群友', text: '在吗' }, { at: now - 30e3, isSelf: true, text: '在' }] }]])
};
const make = new Function('crypto', 'state', 'compactionCountV2', 'socialV2', 'knownNameV2', 'readDouyinJsonlV2', 'douyinContactV2', 'douyinDmTextV2', 'cfg', 'clockSkewMs', 'truncateText', 'SHARED_MEMORY_WINDOW_MS', 'SHARED_MEMORY_PER_SESSION', 'sharedKeyLabelV2', 'isSisterQQ', 'OWN', 'familyHidesV2',
  `${body}\nreturn { freshOnlyV2, freshDiffV2, commitSectionsV2, buildSharedMemoryV2, pendingSectionsV2, pendingSharedV2 };`);
const f = make(crypto, env.state, (sid) => env.comps[sid] || 0, { conversations: env.conversations }, () => '', () => [], () => ({}), () => '', { ownerQQ: '1' }, 0, truncateText, 6 * 3600e3, 30, (k) => k, () => false, () => '老爹', () => false); // familyHidesV2：根治 C，开关关着就是什么都不藏
const begin = () => { f.pendingSectionsV2.set('private:1', {}); f.pendingSharedV2.delete('private:1'); };

// ① 没变的段：第一次带，commit 后第二次不带；变了又带；没 commit（没发出去）就照带
{
  begin();
  assert.equal(f.freshOnlyV2('private:1', 'self', 'A'), 'A');
  begin();
  assert.equal(f.freshOnlyV2('private:1', 'self', 'A'), 'A', '上一次没发出去（没 commit）就照带');
  f.commitSectionsV2('private:1');
  begin();
  assert.equal(f.freshOnlyV2('private:1', 'self', 'A'), '', '发出去过、没变：不带');
  assert.equal(f.freshOnlyV2('private:1', 'self', 'B'), 'B', '变了就带');
  ok('没变的段：发出去过才不带；变了、没发出去都照带');
}
// ② 压缩过 / 换了会话：全量
{
  begin(); f.freshOnlyV2('private:1', 'x', 'X'); f.commitSectionsV2('private:1');
  env.comps['sid-a'] = 1;
  begin();
  assert.equal(f.freshOnlyV2('private:1', 'x', 'X'), 'X', '压缩过就重给');
  f.commitSectionsV2('private:1');
  env.state.sessions['private:1'] = 'sid-b';
  begin();
  assert.equal(f.freshOnlyV2('private:1', 'x', 'X'), 'X', '换了会话就重给');
  ok('压缩过、换了会话：重新给全的');
}
// ③ 【你只有一个】：第一次全量，之后只给新的；没新的就不带
{
  begin();
  const full = f.buildSharedMemoryV2('private:1', { delta: true });
  assert.ok(full.startsWith('【你只有一个】') && full.includes('在吗') && full.includes('私事的分寸'));
  f.commitSectionsV2('private:1');
  begin();
  assert.equal(f.buildSharedMemoryV2('private:1', { delta: true }), '', '没新的就不带');
  env.conversations.get('group:9').recentMessages.push({ at: now - 5e3, sender: '群友', text: '吃了吗' });
  begin();
  const d = f.buildSharedMemoryV2('private:1', { delta: true });
  assert.ok(d.startsWith('【你只有一个 · 新的】') && d.includes('吃了吗') && !d.includes('在吗'), d);
  begin();
  assert.ok(f.buildSharedMemoryV2('private:1', { delta: false }).startsWith('【你只有一个】'), 'staticDue 时全量');
  ok('【你只有一个】：第一次全的，之后只给新说的，没新的就不带');
}
// ④ 2026-11-01：群里一热闹，老大那句被挤出最后 30 句——更早的老大的话也补上（最多 10 句）
{
  const rows = [{ at: now - 120 * 60e3, sender: '老大', isOwner: true, text: '剪完啦，就那种寸头的感觉' }];
  for (let i = 0; i < 58; i++) rows.push({ at: now - (100 - i) * 60e3, sender: i % 2 ? '姐姐' : '群友', text: `闲聊第${i}句` });
  env.conversations.set('group:house', { recentMessages: rows });
  begin();
  const out = f.buildSharedMemoryV2('private:1', { delta: false });
  assert.ok(out.includes('剪完啦，就那种寸头的感觉'), '老大那句没被 58 句闲聊挤掉');
  assert.ok(!out.includes('闲聊第0句') && out.includes('闲聊第57句'), '别人的话照旧只留最后 30 句');
  env.conversations.delete('group:house');
  ok('老大的话不被群里的热闹挤掉：最后 30 句之外，更早的老大的话也补上');
}
// ⑤ 2026-11-02 唤醒瘦身：便签 / 当下变了只发改的行；改太多、没 commit、压缩过就整份
{
  env.state.sessions['private:1'] = 'sid-c';
  const render = ({ added, removed }) => `改了 +${added.join(',')} -${removed.join(',')}`;
  const full = (t) => `【便签】\n${t}`;
  begin();
  assert.equal(f.freshDiffV2('private:1', 'sticky', '买药\n交电费\n周三看牙', full('买药\n交电费\n周三看牙'), render), full('买药\n交电费\n周三看牙'), '第一次整份');
  f.commitSectionsV2('private:1');
  begin();
  assert.equal(f.freshDiffV2('private:1', 'sticky', '买药\n交电费\n周三看牙', full('x'), render), '', '没变不发');
  assert.equal(f.freshDiffV2('private:1', 'sticky', '买药\n交电费\n周三看牙\n给老大带奶茶', full('x'), render), '改了 +给老大带奶茶 -', '加了一行只发那一行');
  f.commitSectionsV2('private:1');
  begin();
  assert.equal(f.freshDiffV2('private:1', 'sticky', '买药\n周三看牙\n给老大带奶茶', full('x'), render), '改了 + -交电费', '划掉一行只说划掉的');
  begin();
  assert.equal(f.freshDiffV2('private:1', 'sticky', '全都换成新的了', full('新'), render), full('新'), '改得太多就整份');
  env.comps['sid-c'] = 1;
  begin();
  assert.equal(f.freshDiffV2('private:1', 'sticky', '买药\n交电费\n周三看牙\n给老大带奶茶', full('全'), render), full('全'), '压缩过就整份');
  ok('便签 / 当下：没变不发，改了只发改的行；改太多、压缩过就整份');
}
// ⑥ 2026-11-02 唤醒瘦身：「新的」每个地方只留最新 8 句，更早的说一声；全量那次不截
{
  env.state.sessions['private:1'] = 'sid-d';
  begin(); f.buildSharedMemoryV2('private:1', { delta: true }); f.commitSectionsV2('private:1');
  for (let i = 0; i < 20; i++) env.conversations.get('group:9').recentMessages.push({ at: now - 4e3 + i, sender: '群友', text: `刷屏${i}` });
  begin();
  const d = f.buildSharedMemoryV2('private:1', { delta: true });
  assert.ok(d.includes('更早的 12 句省了') && d.includes('刷屏19') && d.includes('刷屏12') && !d.includes('刷屏11'), d);
  begin();
  const all = f.buildSharedMemoryV2('private:1', { delta: false });
  assert.ok(!all.includes('省了'), '全量不截');
  ok('【你只有一个 · 新的】每个地方只留最新 8 句，更早的说一声；全量不截');
}
console.log(`全部通过：${passed} 组`);
