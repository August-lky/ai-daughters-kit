// 记忆是通的（2026-11-01 老大：「我在群里说了剪头发，再在私聊里唤醒她会不会知道？」）——端到端：真的桥接代码，模拟一遍。
// 小房子：老大说去剪头发 → 姐姐和她闲聊 60 句 → 老大说剪完了、寸头 → 又闲聊 40 句；然后叫醒私聊，看唤醒提示里有没有。
// 反过来：老大私聊里说的，群里叫醒时也要知道（标「私聊里的，别往外讲」）。不需要模型（「当下」要模型整理，另有 test-now-facts）。
import assert from 'node:assert/strict';
import { bridgeHarness } from './audit-bridge-harness.mjs';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const MIN = 60e3;

const h = await bridgeHarness({ config: { ownerQQ: '123', allow: { private: ['123', '777'], groups: ['456', '789'] }, knownPeople: { 777: '克劳德姐姐' }, houseGroups: { 789: '小房子' }, socialV2: { wake: { batchWindowMs: 1000 } } } });
try {
  h.setMode('reserved2');
  h.setSelfIdentity('小鲸鱼测试', '999');
  const t = Date.now();
  const house = h.getSocialV2State('group:789').recentMessages;
  const say = (sender, uid, text, ago, extra = {}) => house.push({ sender, userId: uid, isOwner: uid === '123', isSelf: false, text, plain: text, time: t - ago * MIN, ...extra });
  say('老大', '123', '我先去剪个头发', 200);
  for (let i = 0; i < 60; i++) say(i % 2 ? '克劳德姐姐' : '我', i % 2 ? '777' : '999', `闲聊第${i}句`, 199 - i, i % 2 ? {} : { isSelf: true, isOwner: true });
  say('老大', '123', '剪完啦，就那种寸头的感觉', 109);
  for (let i = 0; i < 40; i++) say('克劳德姐姐', '777', `后面又聊了第${i}句`, 100 - i);
  h.getSocialV2State('private:123').recentMessages.push({ sender: '私聊', userId: '123', isOwner: true, isSelf: false, text: '今天腰有点疼', plain: '今天腰有点疼', time: t - 30 * MIN });

  const priv = h.buildWakePromptV2('private:123', 'ownerIdle');
  assert.ok(priv.includes('剪完啦，就那种寸头的感觉'), '私聊叫醒：知道老大在小房子说剪完了、寸头');
  assert.ok(priv.includes('我先去剪个头发'), '也知道他之前说去剪头发（老大的话不会被闲聊挤掉）');
  ok('群里说剪头发 → 私聊叫醒：知道「去剪了」和「剪完了、寸头」，60 + 40 句闲聊也挤不掉');

  const group = h.buildWakePromptV2('group:456', 'ownerIdle');
  assert.ok(group.includes('剪完啦，就那种寸头的感觉'), '别的群叫醒也知道');
  assert.ok(group.includes('今天腰有点疼'), '群里叫醒：也知道老大私聊里说的');
  assert.match(group, /今天腰有点疼[^\n]*〔私聊里的/, '私聊来的在群里标了别往外讲');
  ok('反过来：老大私聊里说的，群里叫醒也知道，标了「私聊里的，别往外讲」');
} finally { await h.close(); }
console.log(`全部通过：${passed} 组`);
