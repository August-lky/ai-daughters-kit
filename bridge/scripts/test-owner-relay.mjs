// 「老大刚在别处说的」（2026-10-30 妈妈：会话之间同步老大的话）。
// 纯函数部分不碰任何东西；桥接部分跑在 audit-bridge-harness 的隔离桩里；
// 回放部分只读 家/小鲸鱼/聊天记录/ 和 state/social-v2.json（读不到就跳过，不写任何东西）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { OWNER_RELAY_DEFAULTS, isOwnerMessage, ownerRelay, ownerRelayBlock, relayText } from '../src/owner-relay.js';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
async function test(name, run) {
  try { await run(); passed++; console.log('PASS', name); } catch (error) { failed++; console.error('FAIL', name, '—', error?.stack ?? error); }
}

const MIN = 60e3;
const now = 10_000 * 60 * MIN;
const kinds = { 'private:owner': 'owner', 'group:house': 'house', 'group:big': 'group', 'group:other': 'group', 'private:friend': 'friend', 'private:sis': 'sister' };
const kindOf = (k) => kinds[k] || 'group';
const owner = (text, ago) => ({ isOwner: true, isSelf: false, sender: '老大', text, plain: text, time: now - ago * MIN });
const self = (text, ago) => ({ isOwner: true, isSelf: true, sender: '我', ownerLabel: '我', text, plain: text, time: now - ago * MIN });
const other = (text, ago, sender = '舰长') => ({ isOwner: false, isSelf: false, sender, text, plain: text, time: now - ago * MIN });
const conv = (key, messages, label = '') => ({ key, label, messages });

await test('群里说的事能带到老大私聊（原话 + 她在那边回的）', () => {
  const conversations = [
    conv('group:house', [other('姐姐先说一句', 9, '克劳德姐姐'), owner('吃完啦，三个菜给我吃美了', 8), self('三个菜，行。我这一中午就等这句', 7), other('报一下', 7, '克劳德姐姐')], '小房子'),
    conv('private:owner', [owner('在去食堂路上噢', 30), self('那替我多盛一碗', 29)])
  ];
  const block = ownerRelayBlock({ currentKey: 'private:owner', now, conversations, kindOf });
  assert.match(block, /^【老大刚在别处说的】在小房子：吃完啦，三个菜给我吃美了。你在那边回过：「三个菜，行。我这一中午就等这句」/, block);
  assert.ok(!block.includes('在去食堂路上'), '本会话自己的话不重复带');
  assert.ok(!block.includes('姐姐先说一句') && !block.includes('报一下'), '别人的话不带');
  assert.ok(block.endsWith('\n\n'));
});

await test('记忆是通的（2026-11-01 老大纠正）：私聊原话也带到别处，标一句「私聊里的，别往外讲」', () => {
  const conversations = [conv('private:owner', [owner('今天腰有点疼，别跟别人说', 5), self('那你歇着', 4)]), conv('group:house', [owner('姐妹俩好', 3)], '小房子')];
  for (const cur of ['group:big', 'group:house', 'private:friend', 'private:sis']) {
    const block = ownerRelayBlock({ currentKey: cur, now, conversations, kindOf });
    assert.match(block, /在老大私聊那边：今天腰有点疼，别跟别人说。你在那边回过：「那你歇着」〔私聊里的，心里知道就好，别往外讲〕/, `${cur}\n${block}`);
  }
  assert.doesNotMatch(ownerRelayBlock({ currentKey: 'group:big', now, conversations, kindOf }), /那边说的留在那边/, '不再只说「那边说过话」');
});

await test('群到另一个群：也带老大的原话和她在那边回的（别人的话不带）', () => {
  const conversations = [conv('group:house', [owner('今天中午吃了炒煎鸡蛋外婆菜炒蛋煎豆腐还有一碗免费的豆浆', 5), self('两个蛋一个豆腐', 4), other('嘴快是因为饿', 4)], '小房子')];
  const block = ownerRelayBlock({ currentKey: 'group:big', now, conversations, kindOf });
  assert.match(block, /^【老大刚在别处说的】在小房子：今天中午吃了炒煎鸡蛋外婆菜炒蛋煎豆腐还有一碗免费的豆浆。你在那边回过：「两个蛋一个豆腐」/, block);
  assert.ok(!block.includes('嘴快'), '别人的话不带');
  const toGroup = ownerRelayBlock({ currentKey: 'group:house', now, conversations: [conv('group:big', [owner('大家晚上好', 2)], '群D')], kindOf });
  assert.match(toGroup, /在「群D」群里：大家晚上好/, toGroup);
  const noName = ownerRelayBlock({ currentKey: 'private:owner', now, conversations: [conv('group:big', [owner('大家晚上好', 2)])], kindOf });
  assert.match(noName, /在另一个群里：大家晚上好/, '不知道群名就说「另一个群」，不报群号');
});

await test('本会话自己的消息不重复带；她自己发的（也带 isOwner）不算老大说的', () => {
  assert.equal(isOwnerMessage(self('我说的', 1)), false);
  assert.equal(isOwnerMessage(owner('他说的', 1)), true);
  const conversations = [conv('group:house', [self('我在小房子说的', 3)], '小房子'), conv('private:owner', [owner('私聊里说的', 2)])];
  assert.equal(ownerRelayBlock({ currentKey: 'private:owner', now, conversations, kindOf }), '', '别处只有她自己的话、老大的话在本会话：什么都不带');
  assert.equal(ownerRelay({ currentKey: 'group:house', now, conversations: [conv('group:house', [owner('就在这儿说的', 1)])], kindOf }).items.length, 0);
});

await test('时间窗：最多回看 12 小时（2026-11-01 从 90 分钟放宽），且只算上次叫醒之后的', () => {
  const conversations = [conv('group:house', [owner('昨天说的', 13 * 60), owner('一小时前说的', 60), owner('刚刚说的', 2)], '小房子')];
  const all = ownerRelay({ currentKey: 'private:owner', now, conversations, kindOf }).items.map((x) => x.text);
  assert.deepEqual(all, ['一小时前说的', '刚刚说的'], '超过 12 小时的不带');
  const since = ownerRelay({ currentKey: 'private:owner', now, sinceAt: now - 10 * MIN, conversations, kindOf }).items.map((x) => x.text);
  assert.deepEqual(since, ['刚刚说的'], '上次叫醒之前的不再带');
  assert.equal(OWNER_RELAY_DEFAULTS.windowMs, 12 * 60 * MIN);
  assert.deepEqual(ownerRelay({ currentKey: 'private:owner', now, conversations: [conv('group:house', [owner('剪完啦，寸头', 109)], '小房子')], kindOf }).items.map((x) => x.text), ['剪完啦，寸头'], '109 分钟前说的也带上（11-01 剪头发那次）');
  const future = ownerRelay({ currentKey: 'private:owner', now, conversations: [conv('group:house', [{ ...owner('时间不对的', 0), time: now + 10 * MIN }])], kindOf }).items;
  assert.equal(future.length, 0, '时间戳在将来的不算');
});

await test('条数上限：最多 8 条，留最近的；超了先让掉只发图 / 一两个字的', () => {
  const many = Array.from({ length: 9 }, (_, i) => owner(`第${'一二三四五六七八九'[i]}句话说的事`, 30 - i));
  const r = ownerRelay({ currentKey: 'private:owner', now, conversations: [conv('group:house', many, '小房子')], kindOf });
  assert.equal(r.items.length, 8);
  assert.equal(r.items[0].text, '第二句话说的事');
  assert.equal(r.items[7].text, '第九句话说的事');
  const withPic = [owner('吃完啦，三个菜给我吃美了', 10), owner('好像看到你们说眼睛出了点问题？', 9), owner('炒煎蛋，煎豆腐，外婆菜炒蛋，豆浆', 8), owner('好，我看看给你们提点权限能不能解决', 7), owner('[图片]', 6), owner('嗯', 5.5), owner('妈妈有说怎么解决吗', 5), owner('我回去看看妈妈怎么解决', 4)];
  const r2 = ownerRelay({ currentKey: 'private:owner', now, max: 6, conversations: [conv('group:house', withPic, '小房子')], kindOf }).items.map((x) => x.text);
  assert.equal(r2.length, 6);
  assert.equal(r2[0], '吃完啦，三个菜给我吃美了', '要紧的那句没被一张图和一个「嗯」挤掉');
  assert.ok(!r2.includes('（发了张图）') && !r2.includes('嗯'));
  assert.equal(relayText(owner('[图片]', 1)), '（发了张图）');
  assert.equal(relayText({ text: '[引用 你：那句]好呀', plain: '' }), '好呀');
  const long = ownerRelayBlock({ currentKey: 'private:owner', now, conversations: [conv('group:house', [owner('这'.repeat(80), 1)], '小房子')], kindOf });
  assert.ok(long.includes(`${'这'.repeat(OWNER_RELAY_DEFAULTS.clipOwner - 1)}…`) && !long.includes('这'.repeat(OWNER_RELAY_DEFAULTS.clipOwner)), '每条限长');
});

await test('没有就不输出；措辞里不出现数字和时间戳、不写命令', () => {
  assert.equal(ownerRelayBlock({ currentKey: 'private:owner', now, conversations: [], kindOf }), '');
  assert.equal(ownerRelayBlock({}), '');
  const conversations = [conv('group:house', [owner('吃完啦', 5), self('好', 4)], '小房子'), conv('group:big', [owner('晚上好', 3)], '群D'), conv('private:owner', [owner('私话', 2)])];
  for (const cur of ['private:owner', 'group:big', 'group:house']) {
    const block = ownerRelayBlock({ currentKey: cur, now, conversations, kindOf });
    assert.ok(block, cur);
    assert.ok(!/\d/.test(block), `不出现数字：${block}`);
    assert.ok(!/要|必须|一定|钱|花费|token/i.test(block), block);
  }
  const multi = ownerRelayBlock({ currentKey: 'private:owner', now, conversations, kindOf });
  assert.match(multi, /^【老大刚在别处说的】\n· 在小房子：吃完啦。你在那边回过：「好」\n· 在「群D」群里：晚上好。\n（只是让你知道/, multi);
});

// ── 桥接真代码：唤醒提示里带上了，隐私规则走的是同一套 ───────────────────────────────
await test('桥接：私聊唤醒带上小房子里老大的话，群里的唤醒不带私聊原话', async () => {
  const h = await bridgeHarness({ config: { ownerQQ: '123', allow: { private: ['123', '777'], groups: ['456', '789'] }, knownPeople: { 777: '克劳德姐姐' }, houseGroups: { 789: '小房子' }, socialV2: { wake: { batchWindowMs: 1000 } } } });
  try {
    h.setMode('reserved2');
    h.setSelfIdentity('小鲸鱼测试', '999');
    const t = Date.now();
    h.getSocialV2State('group:789').recentMessages.push(
      { sender: '老大', userId: '123', isOwner: true, isSelf: false, text: '吃完啦，三个菜给我吃美了', plain: '吃完啦，三个菜给我吃美了', time: t - 5 * MIN },
      { sender: '我', isOwner: true, isSelf: true, text: '三个菜，行', plain: '三个菜，行', time: t - 4 * MIN });
    h.getSocialV2State('private:123').recentMessages.push({ sender: '私聊', userId: '123', isOwner: true, isSelf: false, text: '腰有点疼', plain: '腰有点疼', time: t - 3 * MIN });
    const line = h.buildOwnerRelayLineV2('private:123', 'ownerIdle');
    assert.match(line, /^【老爹刚在别处说的】在小房子：\d\d:\d\d 吃完啦，三个菜给我吃美了。你在那边回过：「三个菜，行」/, line);
    const prompt = h.buildWakePromptV2('private:123', 'ownerIdle');
    assert.match(prompt, /【老爹刚在别处说的】在小房子：\d\d:\d\d 吃完啦/, '私聊的唤醒提示里带了，还带几点说的');
    assert.ok(prompt.indexOf('【老爹刚在别处说的】') > 0);
    const groupPrompt = h.buildWakePromptV2('group:456', 'ownerIdle');
    const groupLine = h.buildOwnerRelayLineV2('group:456', 'ownerIdle');
    assert.match(groupLine, /在小房子：\d\d:\d\d 吃完啦/, groupLine);
    assert.match(groupLine, /在老爹私聊那边：\d\d:\d\d 腰有点疼。〔私聊里的，心里知道就好，别往外讲〕/, '记忆是通的：群里的她也知道，标了别往外讲');
    assert.ok(groupPrompt.includes('腰有点疼'));
    assert.ok(!/\d{5,}/.test(line + groupLine), '不出现群号 / QQ 号');
  } finally { await h.close(); }
});

// ── 回放：10-30 中午那一段（老大说的「10-29 晚上 20:40」，日志和聊天记录里是 10-30 12:40） ─────────────────
// 私聊 12:45:56 换了新会话（引导唤醒），这次应该带上 12:40 老大在小房子说的「吃完啦」。
function parseChatLog(file, day) {
  const out = [];
  const lines = fs.readFileSync(file, 'utf8').split('\n');
  lines.forEach((l, i) => {
    const m = /^- (\d{2}):(\d{2}) \*\*([^*]+)\*\*：(.*)$/.exec(l);
    if (!m) return;
    const time = Date.UTC(2026, 9, day, Number(m[1]) - 8, Number(m[2])) + i; // 北京时间；同一分钟里按行号排先后
    const who = m[3];
    out.push({ sender: who, text: m[4], plain: m[4], time, isSelf: who === '小鲸鱼', isOwner: who === '老大' || who === '小鲸鱼' });
  });
  return out;
}
await test('回放 10-30 聊天记录：私聊 12:45:56 那次唤醒带上了「吃完啦」', () => {
  const dir = path.join(ROOT, '家', '小鲸鱼', '聊天记录');
  const house = path.join(dir, '2026-10-30-群小房子.md');
  const priv = path.join(dir, '2026-10-30-老大.md');
  if (!fs.existsSync(house) || !fs.existsSync(priv)) { console.log('  （聊天记录不在，跳过回放）'); return; }
  const wakeAt = Date.UTC(2026, 9, 30, 4, 45, 56);
  const cut = (list) => list.filter((m) => m.time <= wakeAt);
  const conversations = [conv('group:house', cut(parseChatLog(house, 30)), '小房子'), conv('private:owner', cut(parseChatLog(priv, 30)))];
  const big = path.join(dir, '2026-10-30-群群D.md');
  if (fs.existsSync(big)) conversations.push(conv('group:big', cut(parseChatLog(big, 30)), '群D'));
  const block = ownerRelayBlock({ currentKey: 'private:owner', now: wakeAt, sinceAt: 0, conversations, kindOf });
  console.log(`  回放片段：\n${block.trimEnd().split('\n').map((l) => `    ${l}`).join('\n')}`);
  assert.ok(block.includes('吃完啦，三个菜给我吃美了'), block);
  assert.ok(block.includes('炒煎蛋，煎豆腐，外婆菜炒蛋，豆浆'), block);
  // 同一时刻小房子里的她：也知道私聊里老大说的「在去食堂路上」，标了别往外讲（11-01 记忆是通的）
  const inHouse = ownerRelayBlock({ currentKey: 'group:house', now: wakeAt, conversations, kindOf });
  assert.ok(inHouse.includes('食堂') && inHouse.includes('〔私聊里的'), inHouse);
});
await test('回放 state/social-v2.json（还在的话，用真实毫秒时间）', () => {
  const file = path.join(ROOT, 'state', 'social-v2.json');
  let all;
  try { all = JSON.parse(fs.readFileSync(file, 'utf8')).conversations; } catch { console.log('  （读不到，跳过）'); return; }
  const houseKey = Object.keys(all).find((k) => (all[k].recentMessages || []).some((m) => String(m.text).includes('吃完啦，三个菜给我吃美了')));
  if (!houseKey) { console.log('  （那段已经滚出 recentMessages，跳过）'); return; }
  const hit = all[houseKey].recentMessages.find((m) => String(m.text).includes('吃完啦，三个菜给我吃美了'));
  const wakeAt = Number(hit.time) + (5 * 60 + 52) * 1000; // 12:40:04 → 12:45:56
  const ownerKey = Object.keys(all).find((k) => k.startsWith('private:') && (all[k].recentMessages || []).some((m) => m.isOwner && !m.isSelf));
  const kind2 = (k) => (k === ownerKey ? 'owner' : k === houseKey ? 'house' : k.startsWith('group:') ? 'group' : 'friend');
  const conversations = Object.entries(all).map(([k, c]) => ({ key: k, label: k === houseKey ? '小房子' : '', messages: (c.recentMessages || []).filter((m) => Number(m.time) <= wakeAt) }));
  const block = ownerRelayBlock({ currentKey: ownerKey, now: wakeAt, conversations, kindOf: kind2 });
  assert.ok(block.includes('吃完啦，三个菜给我吃美了'), block);
});

await test('传了 clock 每句带几点说的，老大回家那句不会被当成刚刚', () => {
  const block = ownerRelayBlock({ currentKey: 'private:owner', now, clock: (at) => `T${Math.round((now - at) / MIN)}`, conversations: [conv('group:house', [owner('我回来啦', 7), owner('放冰箱了', 3)], '小房子')], kindOf });
  assert.match(block, /在小房子：T7 我回来啦／T3 放冰箱了/);
});

console.log(`\n老大刚在别处说的：${passed} 项通过，${failed} 项失败`);
if (failed) process.exit(1);
