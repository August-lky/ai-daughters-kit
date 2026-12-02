// 根治 B / C（2026-11-11，方案 workspace/妈妈/方案-妹妹根治-2026-11-11.md）：家里这几处（老爹私聊、小房子、姐姐私聊）合成一个会话。
// 真桥接代码跑在 audit-bridge-harness 的隔离桩里，不碰活的 QQ / DSH / 配置 / state。
import assert from 'node:assert/strict';
import http from 'node:http';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const OWNER = 'private:123', HOUSE = 'group:789', SIS = 'private:777', GROUP = 'group:456';
let passed = 0, failed = 0;
async function test(name, run, config = {}) {
  const h = await bridgeHarness({ config: {
    ownerQQ: '123',
    allow: { private: ['123', '777'], groups: ['456', '789'] },
    knownPeople: { 777: '克劳德姐姐' },
    houseGroups: { 789: '小房子' },
    socialV2: { wake: { batchWindowMs: 1000, maxWakePerMinute: 0, maxWakePerHour: 0 }, wait: { minMs: 100, maxMs: 3000, minQuietAfterNewMs: 0 }, proactive: { enabled: false }, sticker: { enabled: false } },
    ...config
  } });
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

await test('开关关着：小房子照旧单开会话（跟原来一样）', async ({ h }) => {
  for (const k of [OWNER, HOUSE]) h.getSocialV2State(k).bootstrapSent = true;
  assert.equal(JSON.stringify(h.familySatellitesV2()), '[]');
  say(h, HOUSE, '吃饭啦', { sender: '克劳德姐姐', uid: '777' });
  await h.sendWakePromptV2(HOUSE, 'atMention');
  await settle();
  assert.ok(h.state.sessions[HOUSE], '小房子有自己的会话');
  assert.equal(h.sessionKeyOfV2(HOUSE), HOUSE);
});

await test('开关开着：小房子的唤醒改道到家里那个会话，消息合进快照，送到就标已读', async ({ h }) => {
  for (const k of [OWNER, HOUSE, SIS]) h.getSocialV2State(k).bootstrapSent = true;
  assert.equal(JSON.stringify([...h.familySatellitesV2()].sort()), JSON.stringify([HOUSE, SIS].sort()));
  say(h, HOUSE, '十一点半开火', { sender: '克劳德姐姐', uid: '777' });
  say(h, HOUSE, '宝宝真厉害', { owner: true });
  await h.sendWakePromptV2(HOUSE, 'speaker:老大');
  await settle();
  assert.equal(h.state.sessions[HOUSE], undefined, '小房子没有单开会话');
  assert.ok(h.state.sessions[OWNER], '叫醒的是家里那个会话');
  const p = prompts(h).at(-1);
  assert.equal(p.sid, h.state.sessions[OWNER]);
  assert.match(p.text, /原因：家里别处有新消息：小房子（key=group:789）2 条/);
  assert.match(p.text, /"family":\[\{"place":"小房子","key":"group:789","messages":\[/);
  assert.match(p.text, /十一点半开火/); assert.match(p.text, /宝宝真厉害/);
  assert.match(p.text, /「family」里是家里别处/);
  assert.equal(h.getSocialV2State(HOUSE).unread.length, 0, '送到就算看过、标了已读');
  assert.equal(h.familyFreshV2().length, 0);
  // 再来一次空的：跳过
  const n = h.calls.prompts.length;
  await h.sendWakePromptV2(OWNER, 'family');
  await settle();
  assert.equal(h.calls.prompts.length, n, '没有新消息的 family 唤醒不打');
}, FAMILY);

await test('开关开着：姐姐私聊也改道；家里那个会话忙的时候先暂存，回合结束补发', async ({ h }) => {
  for (const k of [OWNER, SIS]) h.getSocialV2State(k).bootstrapSent = true;
  say(h, OWNER, '在吗', { owner: true });
  await h.sendWakePromptV2(OWNER, 'private');
  await settle();
  const sid = h.state.sessions[OWNER];
  h.v2TurnStartAt.set(sid, Date.now()); // 家里那个会话正在一轮里
  say(h, SIS, '妹妹，饭好了', { sender: '克劳德姐姐', uid: '777' });
  const n = h.calls.prompts.length;
  await h.sendWakePromptV2(SIS, 'private');
  await settle();
  assert.equal(h.calls.prompts.length, n, '忙着就不投');
  assert.ok((h.getSocialV2State(OWNER).pendingWakeReasons || []).some((r) => r.reason === 'family'), '暂存在家里那个会话上');
  assert.equal(h.state.sessions[SIS], undefined, '姐姐私聊没单开会话');
}, FAMILY);

await test('开关开着：令牌一张通用；认成老爹私聊（替她动别处的那几样照旧）；从家里去小房子不用带话', async ({ h, api }) => {
  for (const k of [OWNER, HOUSE]) h.getSocialV2State(k).bootstrapSent = true;
  say(h, HOUSE, '在吗', { sender: '克劳德姐姐', uid: '777' });
  await h.sendWakePromptV2(HOUSE, 'speaker:克劳德姐姐');
  await settle();
  const tok = h.getSocialV2State(OWNER).agentToken;
  assert.equal(h.getSocialV2State(HOUSE).agentToken, tok, '小房子用家里那张');
  const r = await api('POST', '/api/socialV2/go-to', { token: tok, body: { key: OWNER, target: HOUSE, note: '跟姐姐说开火' } });
  assert.equal(r.data.ok, true); assert.equal(r.data.sameSession, true, r.data.text);
  assert.match(r.data.text, /就在你这个会话里/);
}, FAMILY);

await test('开关开着（根治 C）：家里那个会话不再收家里别处的转述；群里照旧收', async ({ h }) => {
  for (const k of [OWNER, HOUSE, GROUP]) h.getSocialV2State(k).bootstrapSent = true;
  say(h, HOUSE, '小房子里老大说的话', { owner: true });
  say(h, GROUP, '群里有人说话');
  assert.equal(h.familyHidesV2(OWNER, HOUSE), true);
  assert.equal(h.familyHidesV2(OWNER, 'douyin:dm'), true);
  assert.equal(h.familyHidesV2(GROUP, HOUSE), false);
  const homeShared = h.buildSharedMemoryV2(OWNER);
  assert.ok(!/小房子里老大说的话/.test(homeShared), homeShared);
  assert.match(homeShared, /群里有人说话/);
  assert.match(h.buildSharedMemoryV2(GROUP), /小房子里老大说的话/, '群里那个会话照旧看得到小房子');
  assert.ok(!/小房子里老大说的话/.test(h.buildOwnerRelayLineV2(OWNER, 'private')), '老大刚在别处说的：小房子的不转述给家里');
}, FAMILY);

await test('老爹的话所有地方合起来算（根治 A 接在桥接上）：上次说话、各处时间', async ({ h }) => {
  for (const k of [OWNER, HOUSE]) h.getSocialV2State(k).bootstrapSent = true;
  say(h, OWNER, '早', { owner: true });
  say(h, HOUSE, '宝宝真厉害', { owner: true });
  const rows = h.ownerSaidRowsV2();
  const places = new Set(rows.map((r) => r.place)); // 测试外壳的抖音目录是写死的真路径（只读），可能多出「抖音」
  assert.ok(places.has('小房子') && places.has('私聊'), [...places].join('、'));
  const facts = h.ownerIdleFactsV2(OWNER, h.getSocialV2State(OWNER));
  assert.match(facts, /老大上次跟你说话：/);
}, FAMILY);

await test('开关开着：忙完以后补发——暂存的 family 唤醒真的投出去，带着姐姐私聊那句', async ({ h }) => {
  for (const k of [OWNER, SIS]) h.getSocialV2State(k).bootstrapSent = true;
  say(h, OWNER, '在吗', { owner: true });
  await h.sendWakePromptV2(OWNER, 'private');
  await settle();
  const sid = h.state.sessions[OWNER];
  h.v2TurnStartAt.set(sid, Date.now());
  say(h, SIS, '妹妹，饭好了', { sender: '克劳德姐姐', uid: '777' });
  await h.sendWakePromptV2(SIS, 'private');
  await settle();
  // 回合结束：起始时间清掉、在途标记清掉，再补发
  h.v2TurnStartAt.delete(sid); h.pendingWakeKeys.delete(OWNER); h.disarmPendingWakeLease(OWNER);
  h.replayPendingWakeReasonsV2(OWNER);
  await settle(1500);
  const p = prompts(h).at(-1);
  assert.equal(p.sid, sid);
  assert.match(p.text, /姐姐私聊（key=private:777）1 条/);
  assert.match(p.text, /妹妹，饭好了/);
}, FAMILY);

await test('开关开着：睡着的时候小房子里聊天叫不醒她（改道以后也一样）', async ({ h }) => {
  for (const k of [OWNER, HOUSE]) h.getSocialV2State(k).bootstrapSent = true;
  h.enterSleep('测试：睡了');
  say(h, HOUSE, '姐姐自己在说话', { sender: '克劳德姐姐', uid: '777' });
  const n = h.calls.prompts.length;
  await h.sendWakePromptV2(HOUSE, 'speaker:克劳德姐姐');
  await settle();
  assert.equal(h.calls.prompts.length, n, '没投');
  assert.equal(h.state.sessions[HOUSE], undefined);
}, FAMILY);

// 朋友私聊好久没说话：用量记录被挤出最后 400KB，原来当成 0、一直不换会话（11-11 实测 44 万、58 万）
{
  const old = JSON.stringify({ k: 'turn', key: 'private:555', sid: 'sid-friend', t: 1, b: { cacheHit: 440000, cacheMiss: 3000 } });
  const filler = Array.from({ length: 6000 }, (_, i) => JSON.stringify({ k: 'turn', key: 'group:456', sid: 'sid-g', t: i + 2, b: { cacheHit: 1000, cacheMiss: 10 }, pad: 'x'.repeat(60) })).join('\n');
  const h = await bridgeHarness({
    config: { ownerQQ: '123', allow: { private: ['123', '555'], groups: ['456'] } },
    savedState: { sessions: { 'private:555': 'sid-friend', 'group:456': 'sid-g' } },
    files: { 'state/token-usage.jsonl': `${old}\n${filler}\n` }
  });
  try {
    assert.equal(h.lastContextTokensV2('private:555'), 443000, '挤出尾巴的也认得出来');
    assert.equal(h.lastContextTokensV2('group:456'), 1010, '尾巴里有的照旧');
    passed++; console.log('PASS 朋友私聊好久没说话也认得出会话多大（该换就换）');
  } catch (error) { failed++; console.error('FAIL 朋友私聊会话大小', error?.stack ?? error); } finally { await h.close(); }
}

console.log(`\n${passed} 通过，${failed} 失败`);
if (failed) process.exitCode = 1;
