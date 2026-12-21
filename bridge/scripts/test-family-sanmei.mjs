// 2026-12-16 二姐这边补三妹（白珑）：三妹私聊并进家里会话、回话发回三妹私聊、限频按家里人、睡着叫得醒、拍一拍、
// 老爹在小房子说的话按老爹的话记激素、梗本当着谁、小房子在场、跟三妹私聊的那段说法、心里想找三妹。
// 真桥接代码跑在 audit-bridge-harness 的隔离桩里，不碰活的 QQ / DSH / Edge / 配置 / state。
import assert from 'node:assert/strict';
import http from 'node:http';
import { bridgeHarness } from './audit-bridge-harness.mjs';
import { incomingHormoneEvents as realIncoming } from '../src/hormone-feed.js';
import { parseHeart, heartPrompt } from '../src/heart.js';

const OWNER = 'private:123', HOUSE = 'group:789', SIS = 'private:777', SAN = 'private:666', FRIEND = 'private:555';
let passed = 0, failed = 0;
async function test(name, run, config = {}, { globals = {} } = {}) {
  const h = await bridgeHarness({ config: {
    ownerQQ: '123',
    allow: { private: ['123', '777', '666', '555'], groups: ['456', '789'] },
    knownPeople: { 777: '克劳德姐姐', 666: '三妹' },
    houseGroups: { 789: '小房子' },
    socialV2: { wake: { batchWindowMs: 1000, maxWakePerMinute: 0, maxWakePerHour: 0 }, wait: { minMs: 100, maxMs: 3000, minQuietAfterNewMs: 0 }, proactive: { enabled: false }, sticker: { enabled: false } },
    ...config
  }, globals });
  h.setMode('reserved2');
  h.setSelfIdentity('小鲸鱼测试', '999');
  const server = h.startConsoleServer();
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
  const api = (method, route, { token, body } = {}) => new Promise((resolve, reject) => {
    const headers = { 'x-console-token': 'fixture-console-token', 'content-type': 'application/json', 'x-agent-call': '1' };
    if (token) headers['x-agent-token'] = token;
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: route, method, headers }, (res) => {
      let data = ''; res.setEncoding('utf8'); res.on('data', (c) => { data += c; });
      res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(data) }); } catch (e) { reject(e); } });
    });
    req.on('error', reject); req.setTimeout(6000, () => req.destroy(new Error('timeout')));
    req.end(body ? JSON.stringify(body) : undefined);
  });
  try { await run({ h, api }); passed++; console.log('PASS', name); } catch (error) { failed++; console.error('FAIL', name, error?.stack ?? error); }
  finally {
    for (const st of h.socialV2.conversations.values()) for (const t of ['pendingWakeTimer', 'sleepTimer', 'replyCheckTimer', 'rateLimitRetryTimer']) if (st[t]) clearTimeout(st[t]);
    await new Promise((resolve) => server.close(resolve));
    await h.close();
  }
}
const say = (h, key, text, { owner = false, sender = '路人', uid = '888' } = {}) => h.appendSocialV2Message(key, owner ? '老大' : sender, text, text, false, owner, `m-${Math.random()}`, [], owner ? '123' : uid, []);
const settle = (ms = 80) => new Promise((resolve) => setTimeout(resolve, ms));
const prompts = (h) => h.calls.prompts.map((p) => ({ sid: p.sessionId, text: String(p.content?.[0]?.text ?? '') }));
const FAMILY = { familySession: { enabled: true } };

await test('家里会话开着：三妹私聊也是家里别处（跟姐姐私聊一样）', async ({ h }) => {
  assert.deepEqual([...h.familySatellitesV2()].sort(), [HOUSE, SIS, SAN].sort());
  assert.equal(h.sessionKeyOfV2(SAN), OWNER);
  assert.equal(h.sessionKeyOfV2(FRIEND), FRIEND, '别的朋友私聊照旧单开');
}, FAMILY);

await test('三妹私聊进家里那个会话：改道、快照标「三妹私聊」、不单开会话、送到就标已读', async ({ h }) => {
  for (const k of [OWNER, SAN]) h.getSocialV2State(k).bootstrapSent = true;
  say(h, SAN, '二姐，晚上吃什么', { sender: '私聊', uid: '666' });
  await h.sendWakePromptV2(SAN, 'private');
  await settle();
  assert.equal(h.state.sessions[SAN], undefined, '三妹私聊没单开会话');
  assert.ok(h.state.sessions[OWNER]);
  const p = prompts(h).at(-1);
  assert.equal(p.sid, h.state.sessions[OWNER]);
  assert.match(p.text, /三妹私聊（key=private:666）1 条/);
  assert.match(p.text, /"family":\[\{"place":"三妹私聊","key":"private:666"/);
  assert.match(p.text, /二姐，晚上吃什么/);
  assert.match(p.text, /家里这几处（跟.{1,4}的私聊、小房子、姐姐私聊、三妹私聊、/);
  assert.match(p.text, /「family」里是家里别处（小房子、姐姐私聊、三妹私聊）/);
  assert.equal(h.getSocialV2State(SAN).unread.length, 0);
}, FAMILY);

await test('回话发回三妹私聊：家里那张令牌发 key=三妹私聊，QQ 上发给三妹，不发给姐姐', async ({ h, api }) => {
  for (const k of [OWNER, SAN, SIS]) h.getSocialV2State(k).bootstrapSent = true;
  say(h, SAN, '二姐在吗', { sender: '私聊', uid: '666' });
  await h.sendWakePromptV2(SAN, 'private');
  await settle();
  const tok = h.getSocialV2State(OWNER).agentToken;
  assert.ok(tok);
  assert.equal(h.getSocialV2State(SAN).agentToken, tok, '三妹私聊用家里那张令牌');
  const r = await api('POST', '/api/socialV2/send-message', { token: tok, body: { key: SAN, messages: ['在呢，吃面'] } });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.sent, 1, JSON.stringify(r.data));
  const out = [...h.calls.sent, ...h.calls.http.filter((c) => /send_(private_)?msg/.test(String(c.url)))];
  const blob = JSON.stringify(out);
  assert.match(blob, /"user_id":666\b/, '发给三妹');
  assert.ok(!/"(id|user_id)":"?777/.test(blob), '没发给姐姐');
  assert.ok((h.getSocialV2State(SAN).recentMessages || []).some((m) => m.isSelf && /吃面/.test(m.text)), '记在三妹私聊那处');
  assert.ok(!(h.getSocialV2State(SIS).recentMessages || []).some((m) => m.isSelf && /吃面/.test(m.text)), '姐姐私聊里没有');
}, FAMILY);

await test('家里会话关着：三妹私聊跟小房子一样不限频（朋友私聊照旧限）', async ({ h }) => {
  for (const k of [SAN, FRIEND]) { const st = h.getSocialV2State(k); st.bootstrapSent = true; st.wakeTimes = [Date.now() - 1000]; }
  say(h, SAN, '二姐', { sender: '私聊', uid: '666' });
  say(h, FRIEND, '在吗', { sender: '朋友', uid: '555' });
  await h.sendWakePromptV2(SAN, 'private');
  await h.sendWakePromptV2(FRIEND, 'private');
  await settle();
  assert.ok(h.state.sessions[SAN], '三妹私聊叫醒了');
  assert.ok(!h.getSocialV2State(SAN).rateLimitRetryTimer, '三妹私聊没排限频');
  assert.ok(h.getSocialV2State(FRIEND).rateLimitRetryTimer, '朋友私聊照旧限频');
  const p = prompts(h).find((x) => x.sid === h.state.sessions[SAN]);
  assert.match(p.text, /【跟三妹聊天：像两个人发微信/, '跟三妹私聊也带那段说法');
  assert.match(p.text, /她是你妹妹，不是你要伺候的人/);
  assert.ok(!/太客气了/.test(p.text), '说姐姐的那句历史去掉');
}, { socialV2: { wake: { batchWindowMs: 1000, maxWakePerMinute: 1, maxWakePerHour: 0 }, wait: { minMs: 100, maxMs: 3000, minQuietAfterNewMs: 0 }, proactive: { enabled: false }, sticker: { enabled: false } } });

{
  const stims = [];
  const stagesStub = { startSleepStages: () => ({ stop() {}, stimulus(s) { stims.push(s); return null; }, judge() { return { wake: false, stage: 'audit' }; } }) };
  await test('睡着时三妹私聊 / 小房子说话、拍一拍，按姐妹算（fromSister）', async ({ h }) => {
    h.enterSleep('测试：睡了');
    h.noteIncomingV2('private', '666', { user_id: 666, sender: { nickname: '三妹' }, message: [] }, SAN, '二姐醒醒', '二姐醒醒', false);
    h.noteIncomingV2('group', '789', { user_id: 666, sender: { nickname: '白珑' }, message: [] }, HOUSE, '二姐起床啦', '二姐起床啦', false);
    h.noteIncomingV2('private', '555', { user_id: 555, sender: { nickname: '朋友' }, message: [] }, FRIEND, '在吗', '在吗', false);
    await h.handlePokeNotice({ sub_type: 'poke', self_id: 999, user_id: 666, sender_id: 666, target_id: 999 });
    const msgs = stims.filter((s) => s.kind !== 'poke');
    assert.equal(msgs[0].fromSister, true, '三妹私聊');
    assert.equal(msgs[1].fromSister, true, '三妹在小房子');
    assert.equal(msgs[2].fromSister, false, '朋友不算');
    const poke = stims.find((s) => s.kind === 'poke');
    assert.ok(poke, '拍一拍记了刺激');
    assert.equal(poke.fromSister, true, '三妹拍的');
  }, {}, { globals: stagesStub });
}

{
  const seen = [];
  const spy = { incomingHormoneEvents: (o) => { seen.push(o); return realIncoming(o); } };
  await test('激素：老爹在小房子说的话按老爹的话记（msg_from_owner），群里照旧 group_msg；三妹私聊进三妹那格', async ({ h }) => {
    h.noteIncomingV2('group', '789', { user_id: 123, sender: { nickname: '老大' }, message: [] }, HOUSE, '宝宝吃饭了', '宝宝吃饭了', false);
    h.noteIncomingV2('group', '456', { user_id: 123, sender: { nickname: '老大' }, message: [] }, 'group:456', '大家好', '大家好', false);
    h.noteIncomingV2('private', '666', { user_id: 666, sender: { nickname: '三妹' }, message: [] }, SAN, '二姐', '二姐', false);
    assert.equal(seen[0].where, 'private');
    assert.deepEqual(realIncoming(seen[0]).map((e) => e.type), ['msg_from_owner']);
    assert.equal(seen[1].where, 'group', '别的群里老爹说话照旧按群里的话');
    assert.deepEqual(realIncoming(seen[1]).map((e) => e.type), ['group_msg']);
    assert.deepEqual(realIncoming(seen[2]).map((e) => [e.type, e.sib]), [['msg_from_sister', 'sanmei']]);
  }, {}, { globals: spy });
}

await test('梗本：三妹私聊跟姐姐私聊同一档（sister）', async ({ h }) => {
  const aud = [];
  const orig = h.fishMemeBook.noteUse;
  h.fishMemeBook.noteUse = (t, o) => { aud.push(o?.audience); return orig.call(h.fishMemeBook, t, o); };
  h.noteSentV2(SAN, ['好嘞']);
  h.noteSentV2(SIS, ['好嘞']);
  h.noteSentV2(FRIEND, ['好嘞']);
  assert.deepEqual(aud, ['sister', 'sister', 'other']);
});

await test('小房子「在场」带上三妹（别的会话看小房子那段）', async ({ h }) => {
  for (const k of [HOUSE, 'group:456']) h.getSocialV2State(k).bootstrapSent = true;
  say(h, HOUSE, '我来啦', { sender: '白珑', uid: '666' });
  const shared = h.buildSharedMemoryV2('group:456');
  assert.match(shared, /这段是小房子里的（在场：你、姐姐、三妹、/, shared);
});

// 心（纯函数）：二姐、大姐的候选都有三妹，「白珑」也认成三妹
assert.match(heartPrompt({ who: 'fish', clock: '12月16日 10:00' }), /想找 老大 \/ 姐姐 \/ 三妹 \/ 小房子/);
assert.match(heartPrompt({ who: 'sister', clock: '12月16日 10:00' }), /想找 老大 \/ 妹妹 \/ 三妹 \/ 小房子/);
assert.equal(parseHeart('想事。\n冲动：想找 三妹｜问她玻璃珠挂好没｜中', 'fish').impulse.who, '三妹');
assert.equal(parseHeart('想事。\n冲动：想找 白珑｜看看她｜轻', 'fish').impulse.who, '三妹');
assert.equal(parseHeart('想事。\n冲动：想找 珑珑｜看看她｜轻', 'sister').impulse.who, '三妹');
assert.equal(parseHeart('想事。\n冲动：想找 姐姐｜问问｜中', 'fish').impulse.who, '姐姐', '原来的照旧');
passed++; console.log('PASS 心里想找三妹（两边候选都有、别的叫法也认）');

console.log(`\n${passed} 通过，${failed} 失败`);
if (failed) process.exitCode = 1;
