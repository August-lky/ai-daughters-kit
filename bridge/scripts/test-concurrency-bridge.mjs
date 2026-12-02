// 并发 + 统一状态中心（2026-10-30 老大）接进桥接的部分：真桥接代码跑在 audit-bridge-harness 的隔离桩里，不碰活的 QQ / DSH / 配置 / state。
// 覆盖：说话用队列（占名额、排队、老大私聊优先、回合结束还名额、干等让出、递话）、状态中心（叫醒时的一段、回合中途、发送前看一眼、隐私）、
// 事件日志的接线（收到 / 发出 / 工具）、控制台只读接口（agent 令牌进不来）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import { bridgeHarness } from './audit-bridge-harness.mjs';

let passed = 0;
let failed = 0;
async function test(name, run, config = {}) {
  const h = await bridgeHarness({ config: {
    ownerQQ: '123',
    allow: { private: ['123', '777'], groups: ['456', '789', '555'] },
    knownPeople: { 777: '克劳德姐姐' },
    houseGroups: { 789: '小房子' },
    socialV2: { wake: { batchWindowMs: 1000, maxWakePerMinute: 0, maxWakePerHour: 0 }, wait: { minMs: 100, maxMs: 3000, minQuietAfterNewMs: 0 }, proactive: { enabled: false }, sticker: { enabled: false } },
    ...config
  } });
  h.setMode('reserved2');
  h.setSelfIdentity('小鲸鱼测试', '999');
  const server = h.startConsoleServer();
  if (!server.listening) await new Promise((resolve) => server.once('listening', resolve));
  const api = (method, route, { key, body, agent = false } = {}) => new Promise((resolve, reject) => {
    const headers = { 'x-console-token': 'fixture-console-token', 'content-type': 'application/json' };
    if (agent) headers['x-agent-token'] = h.getSocialV2State(key).agentToken;
    const req = http.request({ hostname: '127.0.0.1', port: server.address().port, path: route, method, headers }, (res) => {
      let data = '';
      res.setEncoding('utf8');
      res.on('data', (c) => { data += c; });
      res.on('end', () => { try { resolve({ status: res.statusCode, data: JSON.parse(data) }); } catch (e) { reject(e); } });
    });
    req.on('error', reject);
    req.setTimeout(6000, () => req.destroy(new Error('fixture HTTP request timed out')));
    req.end(body ? JSON.stringify(body) : undefined);
  });
  try { await run({ h, api }); passed++; console.log('PASS', name); } catch (error) { failed++; console.error('FAIL', name, error?.stack ?? error); }
  finally {
    for (const st of h.socialV2.conversations.values()) for (const t of ['pendingWakeTimer', 'sleepTimer', 'replyCheckTimer', 'rateLimitRetryTimer']) if (st[t]) clearTimeout(st[t]);
    await new Promise((resolve) => server.close(resolve));
    h.stateCenter.close();
    await h.close();
  }
}

const OWNER = 'private:123';
const say = (h, key, text, { owner = false, sender = '路人' } = {}) => h.appendSocialV2Message(key, owner ? '老大' : sender, text, text, false, owner, `m-${Math.random()}`, [], owner ? '123' : '888', []);
/** 叫醒是异步的（建会话、拼提示），等它投递出去 */
const settle = async (ms = 60) => new Promise((resolve) => setTimeout(resolve, ms));
const wakePrompts = (h) => h.calls.prompts.map((p) => String(p.content?.[0]?.text ?? ''));

await test('占名额：第一个群直接说，第二个群排队，老大私聊不用排（留给它的那一路）', async ({ h }) => {
  for (const k of ['group:456', 'group:555', OWNER]) { h.getSocialV2State(k).bootstrapSent = true; say(h, k, '在吗', { owner: k === OWNER }); }
  await h.sendWakePromptV2('group:456', 'atMention');
  await h.sendWakePromptV2('group:555', 'atMention');
  await h.sendWakePromptV2(OWNER, 'private');
  await settle();
  const snap = h.speechQueue.snapshot();
  assert.deepEqual(snap.holders.map((x) => x.key).sort(), ['group:456', OWNER].sort(), '在说的：群 456 + 老大私聊');
  assert.deepEqual(snap.queue.map((x) => x.key), ['group:555'], '第二个群排着');
  assert.equal(h.calls.prompts.length, 2, '只投递了两个回合');
  assert.equal(snap.queue[0].reason, 'atMention');
});

await test('回合结束（disarm）还名额，排队的被叫起来，叫醒提示是现拼的、带着排队期间攒的消息', async ({ h }) => {
  for (const k of ['group:456', 'group:555']) h.getSocialV2State(k).bootstrapSent = true;
  say(h, 'group:456', '你好');
  say(h, 'group:555', '第一句');
  await h.sendWakePromptV2('group:456', 'atMention');
  h.speechQueue.request(OWNER, 'private'); // 占住第二路，让 555 只能排着
  await h.sendWakePromptV2('group:555', 'atMention');
  assert.equal(h.speechQueue.isQueued('group:555'), true);
  say(h, 'group:555', '排队期间又来的第二句'); // 排队期间来的消息攒在未读里
  say(h, 'group:555', '第三句');
  const before = h.calls.prompts.length;
  h.disarmPendingWakeLease('group:456'); // 456 的回合结束
  await settle(120);
  assert.equal(h.speechQueue.isQueued('group:555'), false);
  assert.equal(h.speechQueue.holds('group:555'), true);
  assert.equal(h.calls.prompts.length, before + 1);
  const p = wakePrompts(h).at(-1);
  assert.ok(p.includes('第一句') && p.includes('排队期间又来的第二句') && p.includes('第三句'), '轮到时一起看');
});

await test('排队等的时候消息已经被别处处理掉了：轮到时不白叫', async ({ h }) => {
  for (const k of ['group:456', 'group:555']) h.getSocialV2State(k).bootstrapSent = true;
  say(h, 'group:456', 'a'); say(h, 'group:555', 'b');
  await h.sendWakePromptV2('group:456', 'atMention');
  h.speechQueue.request(OWNER, 'private');
  await h.sendWakePromptV2('group:555', 'atMention');
  h.getSocialV2State('group:555').unread.splice(0); // 排队这会儿被别的回合读掉了
  const before = h.calls.prompts.length;
  h.disarmPendingWakeLease('group:456');
  await settle(80);
  assert.equal(h.calls.prompts.length, before, '没叫');
  assert.equal(h.speechQueue.holds('group:555'), false);
});

await test('老大私聊来了而她正在群里说话：群里的回合中途收到一句家常话', async ({ h, api }) => {
  const key = 'group:456';
  h.getSocialV2State(key).bootstrapSent = true; h.getSocialV2State(OWNER).bootstrapSent = true;
  say(h, key, 'x'); say(h, OWNER, '在吗', { owner: true });
  await h.sendWakePromptV2(key, 'atMention');
  await h.sendWakePromptV2(OWNER, 'private');
  assert.equal(h.speechQueue.hasNudges(key), true);
  assert.equal(h.speechQueue.hasNudges(OWNER), false, '老大自己的会话不递这句');
  const r = await api('GET', `/api/socialV2/unread?key=${encodeURIComponent(key)}`, { key, agent: true });
  assert.equal(r.status, 200, JSON.stringify(r.data));
  assert.equal(r.data.elsewhereNotes.length, 1);
  assert.match(r.data.elsewhereNotes[0], /老爹在私聊找你/);
  assert.ok(!/排队|队列|名额|并发|控制台|花费/.test(JSON.stringify(r.data.elsewhereNotes) + r.data.elsewhereNotesHint), '家常话，不带运维词');
  assert.equal(h.speechQueue.hasNudges(key), false, '取走就清掉');
  const again = await api('GET', `/api/socialV2/unread?key=${encodeURIComponent(key)}`, { key, agent: true });
  assert.equal(again.data.elsewhereNotes, undefined);
});

await test('并发 1：老大私聊排在最前，并且正在说话的群提示「等着呢」', async ({ h }) => {
  const key = 'group:456';
  for (const k of [key, 'group:555', OWNER]) h.getSocialV2State(k).bootstrapSent = true;
  say(h, key, 'x'); say(h, 'group:555', 'y'); say(h, OWNER, 'z', { owner: true });
  await h.sendWakePromptV2(key, 'atMention');
  await h.sendWakePromptV2('group:555', 'atMention');
  await h.sendWakePromptV2(OWNER, 'private');
  assert.deepEqual(h.speechQueue.snapshot().queue.map((x) => x.key), [OWNER, 'group:555'], '老大排在前面');
  assert.match(h.speechQueue.takeNudges(key)[0], /正等着呢/);
  h.disarmPendingWakeLease(key);
  await settle(80);
  assert.equal(h.speechQueue.holds(OWNER), true, '先叫老大');
  assert.equal(h.speechQueue.isQueued('group:555'), true);
}, { speechQueue: { maxConcurrent: 1 } });

await test('开关关掉：老样子，谁来都直接叫，不记账', async ({ h }) => {
  for (const k of ['group:456', 'group:555', 'group:789']) { h.getSocialV2State(k).bootstrapSent = true; say(h, k, 'hi'); }
  await h.sendWakePromptV2('group:456', 'atMention');
  await h.sendWakePromptV2('group:555', 'atMention');
  await h.sendWakePromptV2('group:789', 'atMention');
  await settle();
  assert.equal(h.calls.prompts.length, 3);
  assert.equal(h.speechQueue.snapshot().holders.length, 0);
}, { speechQueue: { enabled: false } });

await test('干等消息（qq_wait_for_messages）时让出名额，等完回来；老大私聊来了会提前叫醒这次等待', async ({ h, api }) => {
  const key = 'group:456';
  h.getSocialV2State(key).bootstrapSent = true; h.getSocialV2State(OWNER).bootstrapSent = true;
  say(h, key, 'x'); say(h, OWNER, '在吗', { owner: true });
  await h.sendWakePromptV2(key, 'atMention');
  assert.equal(h.speechQueue.snapshot().slots.used, 1);
  const waiting = api('POST', '/api/socialV2/wait', { key, agent: true, body: { key, purpose: 'messages', timeoutMs: 2500 } });
  await settle(250);
  let snap = h.speechQueue.snapshot();
  assert.equal(snap.slots.idle, 1, '干等时没在说话：让出这一路');
  assert.equal(snap.slots.used, 0);
  await h.sendWakePromptV2(OWNER, 'private'); // 老大私聊来了 → 递话 → 等待被叫醒
  const t0 = Date.now();
  const r = await waiting;
  assert.ok(Date.now() - t0 < 1500, `等待被提前叫醒（${Date.now() - t0}ms）`);
  assert.equal(r.status, 200);
  assert.match(r.data.elsewhereNotes?.[0] ?? '', /老爹在私聊找你/);
  snap = h.speechQueue.snapshot();
  assert.equal(snap.slots.idle, 0, '等完回来重新占着');
  assert.ok(snap.holders.some((x) => x.key === key && !x.idle));
}, { speechQueue: { waitIdleMinSec: 1 } });

await test('状态中心：她在别处答应的事，下一次叫醒带着；带过一次（投递成功）就不再带；自己会话里的不带', async ({ h }) => {
  for (const k of ['group:456', 'group:555']) h.getSocialV2State(k).bootstrapSent = true;
  h.noteSentV2('group:555', ['行，我明天给你发歌单']);
  h.noteSentV2('group:555', ['哈哈哈哈']);
  const first = h.buildStateCenterLineV2('group:456');
  assert.match(first, /^【你在别处刚经历的】\n· \d\d:\d\d 你在「群555」群里答应了：行，我明天给你发歌单/, first); // 2026-11-11 根治 A：每行带几点
  assert.ok(!first.includes('哈哈哈'), '闲聊不算');
  assert.equal(h.buildStateCenterLineV2('group:555'), '', '自己会话里的不带');
  say(h, 'group:456', '在吗');
  await h.sendWakePromptV2('group:456', 'atMention'); // 投递成功 → 算看过
  await settle();
  assert.equal(h.buildStateCenterLineV2('group:456'), '');
  assert.ok(wakePrompts(h).at(-1).includes('你在别处刚经历的'), '真的拼进了叫醒提示');
});

await test('私聊的事到群里：11-01 起记忆互通，原话带去但标注〔私聊里的，别往外讲〕；老大私聊本人看不到自己会话里的重复', async ({ h }) => {
  h.noteSentV2(OWNER, ['我今晚陪你看电影，腰疼的事我不说']);
  h.noteSentV2('group:456', ['我晚点把歌单整理出来发群里']);
  const inGroup = h.buildStateCenterLineV2('group:555');
  assert.match(inGroup, /你在老大私聊答应了：我今晚陪你看电影，腰疼的事我不说〔私聊里的，别往外讲〕/, '私聊原话带过去且带标注（只标注不过滤）');
  assert.match(inGroup, /歌单/, '群里的事到别的群带短句');
  const inOwner = h.buildStateCenterLineV2(OWNER);
  assert.ok(!inOwner.includes('电影'), '自己会话里的事不重复');
  assert.match(inOwner, /歌单/);
});

await test('回合中途：老大在小房子说的话（关键的）递到别处正在说话的回合；老大私聊里的话不带原话', async ({ h, api }) => {
  const key = 'group:456';
  h.getSocialV2State(key).bootstrapSent = true;
  h.noteIncomingV2('group', 789, { user_id: 123, sender: { nickname: '老大' }, message: [] }, 'group:555', '今晚不吃饭了改吃夜宵', '今晚不吃饭了改吃夜宵', false);
  h.noteIncomingV2('group', 789, { user_id: 123, sender: { nickname: '老大' }, message: [] }, 'group:789', '小房子里的话不出小房子', '小房子里的话不出小房子', false);
  h.noteIncomingV2('private', 123, { user_id: 123, sender: { nickname: '老大' }, message: [] }, OWNER, '私聊里这句不能出门', '私聊里这句不能出门', false);
  const r = await api('GET', `/api/socialV2/unread?key=${encodeURIComponent(key)}`, { key, agent: true });
  const notes = r.data.elsewhereNotes || [];
  assert.equal(notes.length, 2, JSON.stringify(notes)); // 11-01 起记忆互通：别的群 + 小房子的话都带（只有私聊另算）
  assert.match(notes[0], /在「群555」群里，老大说：今晚不吃饭了改吃夜宵/);
  assert.match(notes[1], /在小房子，老大说：小房子里的话不出小房子/);
  assert.ok(!JSON.stringify(r.data).includes('私聊里这句不能出门'));
  const again = await api('GET', `/api/socialV2/unread?key=${encodeURIComponent(key)}`, { key, agent: true });
  assert.equal(again.data.elsewhereNotes, undefined, '递过的不重复');
});

await test('发送前看一眼：别处刚有老大的话 → 这一次先压住并提醒；再发一次放行；没新情况直接发', async ({ h, api }) => {
  const key = 'group:456';
  h.getSocialV2State(key).bootstrapSent = true;
  h.noteIncomingV2('group', 789, { user_id: 123, sender: { nickname: '老大' }, message: [] }, 'group:555', '别去了，改天再说', '别去了，改天再说', false);
  const send = () => api('POST', '/api/socialV2/send-message', { key, agent: true, body: { key, messages: ['那我们一起去吧'] } });
  const first = await send();
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.sent, 0);
  assert.equal(first.data.preSendCheck, true);
  assert.deepEqual(first.data.held, ['那我们一起去吧']);
  assert.match(first.data.heldHint, /发之前提一句.*在「.*」群里，老大说：别去了，改天再说.*照发就再发一次/);
  assert.equal(h.calls.sent.length + h.calls.http.filter((c) => /send_(group|msg)/.test(c.url)).length, 0, '真的没发');
  const second = await send();
  assert.equal(second.data.sent, 1, JSON.stringify(second.data));
  await settle(100);
  assert.ok(h.calls.http.some((c) => /send_(group|msg)/.test(c.url)), '第二次真的发出去了');
  const third = await send();
  assert.equal(third.data.sent, 1, '没有新情况就直接发');
});

await test('发送前看一眼：老大私聊的话（只能说「那边有动静」）不拦；关掉 preSend 就不拦', async ({ h, api }) => {
  const key = 'group:456';
  h.getSocialV2State(key).bootstrapSent = true;
  h.noteIncomingV2('private', 123, { user_id: 123, sender: { nickname: '老大' }, message: [] }, OWNER, '私聊里的悄悄话', '私聊里的悄悄话', false);
  const r = await api('POST', '/api/socialV2/send-message', { key, agent: true, body: { key, messages: ['好的'] } });
  assert.equal(r.data.sent, 1, '只有「那边有动静」可说的不值得拦');
  h.noteIncomingV2('group', 789, { user_id: 123, sender: { nickname: '老大' }, message: [] }, 'group:555', '别去了，改天再说', '别去了，改天再说', false);
  const off = await api('POST', '/api/socialV2/send-message', { key, agent: true, body: { key, messages: ['好的'] } });
  assert.equal(off.data.sent, 1, 'preSend 关了不拦');
}, { stateCenter: { preSend: false } });

// ── 2026-10-30 收尾：发送前看一眼扩到别的发送口（共用 preSendHoldV2） ──
const ownerSaidElsewhere = (h) => h.noteIncomingV2('group', 789, { user_id: 123, sender: { nickname: '老大' }, message: [] }, 'group:555', '别去了，改天再说', '别去了，改天再说', false);
const sentToQQ = (h) => h.calls.sent.length + h.calls.http.filter((c) => /send_(group|msg)/.test(c.url)).length;

await test('发送前看一眼（qq_send_burst）：同样压住一次并提醒，再发放行；没真发出去', async ({ h, api }) => {
  const key = 'group:456';
  h.getSocialV2State(key).bootstrapSent = true;
  ownerSaidElsewhere(h);
  const send = () => api('POST', '/api/socialV2/send-burst', { key, agent: true, body: { key, messages: ['那我们一起去吧', '几点'] } });
  const first = await send();
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.sent, 0);
  assert.equal(first.data.preSendCheck, true);
  assert.deepEqual(first.data.held, ['那我们一起去吧', '几点']);
  assert.match(first.data.heldHint, /发之前提一句.*在「.*」群里，老大说：别去了，改天再说.*这几句还没发出去/);
  assert.equal(sentToQQ(h), 0, '真的没发');
  assert.equal(h.getSocialV2State(key).sendTimes.length, 0, '没占发送额度');
  // 再发放行（只发一条：多条之间有随机的间隔，会拖慢测试）
  const second = await api('POST', '/api/socialV2/send-burst', { key, agent: true, body: { key, messages: ['那我们一起去吧'] } });
  assert.equal(second.data.sent, 1, JSON.stringify(second.data));
  assert.ok(second.data.preSendCheck === undefined);
});

await test('发送前看一眼：几个口子共用一份「提醒过一次」——文字口提醒过，紧接着从 burst 发就直接放行；换会话各算各的', async ({ h, api }) => {
  h.getSocialV2State('group:456').bootstrapSent = true; h.getSocialV2State('group:555').bootstrapSent = true;
  ownerSaidElsewhere(h);
  const viaMessage = await api('POST', '/api/socialV2/send-message', { key: 'group:456', agent: true, body: { key: 'group:456', messages: ['嗯'] } });
  assert.equal(viaMessage.data.preSendCheck, true);
  const viaBurst = await api('POST', '/api/socialV2/send-burst', { key: 'group:456', agent: true, body: { key: 'group:456', messages: ['嗯'] } });
  assert.equal(viaBurst.data.sent, 1, '同一个会话刚提醒过：放行');
  // 老大的话来自 group:555 自己，不拦 group:555 本身（e.key !== key）
  const own = await api('POST', '/api/socialV2/send-burst', { key: 'group:555', agent: true, body: { key: 'group:555', messages: ['嗯'] } });
  assert.equal(own.data.sent, 1, '老大是在这个会话里说的：不用提醒');
});

await test('发送前看一眼（旧的发送端点 /api/send/group，带会话令牌）：同样压住一次；再发放行', async ({ h, api }) => {
  const key = 'group:456';
  h.getSocialV2State(key).bootstrapSent = true;
  ownerSaidElsewhere(h);
  const token = h.getSocialV2State(key).agentToken;
  const send = () => api('POST', '/api/send/group', { key, agent: true, body: { groupId: '456', message: '那我们一起去吧', token } });
  const first = await send();
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.preSendCheck, true);
  assert.deepEqual(first.data.held, ['那我们一起去吧']);
  assert.equal(sentToQQ(h), 0);
  const second = await send();
  assert.equal(second.data.ok, true, JSON.stringify(second.data));
  assert.equal(second.data.sent, 1);
});

await test('发送前看一眼（语音）：压住一次并提醒「这条语音还没发出去」；试发不算；提醒过再发就放行（不再被拦）', async ({ h, api }) => {
  const key = 'group:456';
  h.getSocialV2State(key).bootstrapSent = true;
  fs.mkdirSync(`${h.temp}/audio`, { recursive: true });
  fs.writeFileSync(`${h.temp}/audio/hello.amr`, Buffer.alloc(2048, 1));
  ownerSaidElsewhere(h);
  const dry = await api('POST', '/api/socialV2/send-voice', { key, agent: true, body: { key, voice: 'hello.amr', dryRun: true } });
  assert.ok(dry.data.preSendCheck === undefined, `试发不拦：${JSON.stringify(dry.data)}`);
  const first = await api('POST', '/api/socialV2/send-voice', { key, agent: true, body: { key, voice: 'hello.amr' } });
  assert.equal(first.status, 200, JSON.stringify(first.data));
  assert.equal(first.data.preSendCheck, true, JSON.stringify(first.data));
  assert.equal(first.data.held, true);
  assert.match(first.data.heldHint, /发之前提一句.*在「.*」群里，老大说：别去了，改天再说.*这条语音还没发出去/);
  assert.equal(sentToQQ(h), 0);
  const second = await api('POST', '/api/socialV2/send-voice', { key, agent: true, body: { key, voice: 'hello.amr' } });
  assert.ok(second.data.preSendCheck === undefined, `提醒过一次就放行（后面可能因为测试桩没有真音频而失败，那不是被拦）：${JSON.stringify(second.data)}`);
}, { socialV2: { wake: { batchWindowMs: 1000, maxWakePerMinute: 0, maxWakePerHour: 0 }, wait: { minMs: 100, maxMs: 3000, minQuietAfterNewMs: 0 }, proactive: { enabled: false }, sticker: { enabled: false }, voice: { enabled: true }, tools: { sendVoice: true } } });

await test('发送前看一眼：拍一拍、表情包不拦（没有字，不会说反）', async ({ h, api }) => {
  const key = 'private:777';
  h.getSocialV2State(key).bootstrapSent = true;
  ownerSaidElsewhere(h);
  const poke = await api('POST', '/api/socialV2/send-poke', { key, agent: true, body: { key } });
  assert.ok(poke.data.preSendCheck === undefined, JSON.stringify(poke.data));
  const stick = await api('POST', '/api/socialV2/send-sticker', { key, agent: true, body: { key, stickerId: 'nope' } });
  assert.ok(stick.data.preSendCheck === undefined, JSON.stringify(stick.data));
  // 文字这条口子还是会拦（没被上面的动作吃掉提醒）
  const text = await api('POST', '/api/socialV2/send-message', { key, agent: true, body: { key, messages: ['嗯'] } });
  assert.equal(text.data.preSendCheck, true, '拍一拍没把提醒吃掉');
});

await test('事件日志的接线：收到 / 发出各记一条，工具只记名字和简短摘要不带令牌；新记下的进状态中心', async ({ h }) => {
  h.noteIncomingV2('group', 456, { user_id: 888, sender: { nickname: '路人甲' }, message: [] }, 'group:456', '今天天气不错', '今天天气不错', false);
  h.noteSentV2('group:456', ['是呀，出去走走']);
  const msgIn = h.calls.events.find((e) => e.kind === 'msg_in');
  const msgOut = h.calls.events.find((e) => e.kind === 'msg_out');
  assert.equal(msgIn.who, 'fish'); assert.equal(msgIn.chat, 'group:456'); assert.equal(msgIn.text, '今天天气不错'); assert.ok(msgIn.at > 0);
  assert.equal(msgOut.who, 'fish'); assert.equal(msgOut.chat, 'group:456'); assert.equal(msgOut.text, '是呀，出去走走');
  // 工具：事件泵在 DSH 事件流里（不在测试桩里），这里只核对接线的源码形状
  const src = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  assert.match(src, /logEvent\(\{ who: 'fish', kind: 'tool', chat: key, at: Date\.now\(\), text: tb\.name, meta: tb\.brief \? \{ args: tb\.brief \} : undefined \}\)/);
  h.stateNoteToolV2('group:456', 'mcp__qq__qq_note', JSON.stringify({ key: 'group:456', token: 'SECRET', text: '周五交作业' }));
  assert.ok(h.stateCenter.snapshot().entries.some((e) => e.kind === 'learned' && e.text.includes('周五交作业')));
  assert.ok(!JSON.stringify(h.stateCenter.snapshot()).includes('SECRET'));
});

await test('控制台只读接口：状态中心和队列状况；agent 令牌进不来；落盘文件在 state/ 下', async ({ h, api }) => {
  h.noteSentV2('group:555', ['我明天去给你发歌单']);
  h.speechQueue.request('group:456', 'atMention');
  h.speechQueue.request('group:555', 'atMention');
  const sc = await api('GET', '/api/state-center');
  assert.equal(sc.status, 200);
  assert.ok(sc.data.version >= 1);
  assert.ok(sc.data.entries.some((e) => e.kind === 'promise'));
  const q = await api('GET', '/api/speech-queue');
  assert.equal(q.status, 200);
  assert.equal(q.data.slots.max, 2);
  assert.equal(q.data.holders.length, 1);
  assert.equal(q.data.queued, 1);
  assert.equal(typeof q.data.longestWaitSec, 'number');
  // 2026-10-30 收尾：控制台页面要的——会话旁边补了名字 label；等待统计的几个数都在
  assert.ok(q.data.holders.every((x) => typeof x.label === 'string' && x.label), JSON.stringify(q.data.holders));
  assert.ok(q.data.queue.every((x) => typeof x.label === 'string' && x.label && typeof x.waitedSec === 'number' && x.reason));
  for (const k of ['avgWaitSec', 'p90WaitSec', 'maxWaitSec', 'recentWaits', 'directGranted', 'queued', 'dropped', 'reclaimed']) assert.equal(typeof q.data.stats[k], 'number', `stats.${k}`);
  h.stateCenter.setDoing('group:456', '在群里回话');
  const sc2 = await api('GET', '/api/state-center');
  assert.ok(sc2.data.doing.length === 1 && typeof sc2.data.doing[0].label === 'string' && sc2.data.doing[0].label, JSON.stringify(sc2.data.doing));
  // 页面（public/daughters.html 的 row-queue）读这两个接口、不拼 HTML、跳转条里有入口
  const page = fs.readFileSync(new URL('../public/daughters.html', import.meta.url), 'utf8');
  assert.ok(page.includes("id: 'row-queue'") && page.includes("'/api/speech-queue'") && page.includes("'/api/state-center'") && page.includes('href="#row-queue"'), '页面里有说话队列和状态中心这一块');
  const script = page.slice(page.indexOf('<script>'));
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(script), '页面不拼 HTML');
  h.getSocialV2State('group:456');
  assert.equal((await api('GET', '/api/state-center', { key: 'group:456', agent: true })).status, 403, '她自己进不了');
  assert.equal((await api('GET', '/api/speech-queue', { key: 'group:456', agent: true })).status, 403);
  assert.equal(h.stateCenter.flush(), true);
  assert.ok(fs.existsSync(`${h.temp}/state/state-center.json`));
});

await test('配置：config.json 里的 speechQueue / stateCenter 读得到（并发数、开关）', async ({ h }) => {
  assert.equal(h.speechQueue.snapshot().config.maxConcurrent, 3);
  assert.equal(h.speechQueue.snapshot().config.nudgeGapSec, 5);
  assert.equal(h.stateCenter.snapshot().config.wakeMax, 2);
}, { speechQueue: { maxConcurrent: 3, nudgeGapSec: 5 }, stateCenter: { wakeMax: 2 } });

console.log(`\n${passed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);
