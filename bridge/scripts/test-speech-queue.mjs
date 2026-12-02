// 说话用队列（src/speech-queue.js）：纯逻辑，假时钟，不碰任何文件和网络。
import assert from 'node:assert/strict';
import { createSpeechQueue, normalizeSpeechConfig, SPEECH_DEFAULTS } from '../src/speech-queue.js';

let passed = 0;
let failed = 0;
async function test(name, run) {
  try { await run(); passed++; console.log('PASS', name); } catch (error) { failed++; console.error('FAIL', name, '—', error?.stack ?? error); }
}

const OWNER = 'private:1';
const PRIO = { private: 100, atMention: 90, question: 80, nameMention: 70, anyMessage: 50, replyCheck: 40, timeout: 30, proactiveCheck: 20 };
function make(cfg = {}) {
  const clock = { t: 1_000_000 };
  const started = [];
  const logs = [];
  const q = createSpeechQueue({
    getConfig: () => cfg,
    now: () => clock.t,
    isOwnerKey: (k) => k === OWNER,
    priorityOf: (r) => PRIO[String(r).split(':')[0]] ?? 0,
    // 真实的 bridge 里 onReady 会同步调 request()：这里照样做，保证「叫起来」真的占到名额
    onReady: (e) => { started.push(e.key); q.request(e.key, e.reason); },
    log: (m) => logs.push(m)
  });
  return { q, clock, started, logs, cfg };
}

await test('配置收敛：缺项用默认，乱写的值收回区间', () => {
  assert.deepEqual(normalizeSpeechConfig(undefined), { ...SPEECH_DEFAULTS });
  const c = normalizeSpeechConfig({ maxConcurrent: 99, ownerReserve: 5, maxHoldSec: 1, enabled: 'yes' });
  assert.equal(c.maxConcurrent, 8);
  assert.equal(c.ownerReserve, 5);
  assert.equal(c.maxHoldSec, 60);
  assert.equal(c.enabled, true, '不是布尔就用默认');
  const one = normalizeSpeechConfig({ maxConcurrent: 1, ownerReserve: 1 });
  assert.equal(one.ownerReserve, 0, '只有一路时没有「留一路」');
});

await test('默认 2 路：老大私聊一路 + 其他一路；第二个群要排队', () => {
  const { q } = make();
  assert.equal(q.request('group:1', 'atMention').granted, true);
  const r2 = q.request('group:2', 'atMention');
  assert.equal(r2.granted, false);
  assert.equal(r2.queued, true);
  assert.equal(r2.position, 1);
  assert.equal(q.request(OWNER, 'private').granted, true, '留给老大私聊的那一路没被占');
  assert.equal(q.snapshot().slots.used, 2);
});

await test('回合结束把名额还回来，排队的按顺序被叫起来', () => {
  const { q, started } = make();
  q.request('group:1', 'atMention');
  q.request('group:2', 'question');
  q.request('group:3', 'anyMessage');
  assert.deepEqual(q.queuedKeys().sort(), ['group:2', 'group:3']);
  q.release('group:1');
  assert.deepEqual(started, ['group:2'], '更急的（question 80）先');
  assert.equal(q.holds('group:2'), true);
  assert.equal(q.isQueued('group:3'), true);
  q.release('group:2');
  assert.deepEqual(started, ['group:2', 'group:3']);
});

await test('老大私聊插队：排队里排最前，且别的会话占不满它的那一路', () => {
  const { q, started } = make({ maxConcurrent: 1 });
  q.request('group:1', 'atMention');
  q.request('group:2', 'atMention');
  const r = q.request(OWNER, 'private');
  assert.equal(r.granted, false);
  assert.equal(r.position, 1, '老大排在 group:2 前面');
  q.release('group:1');
  assert.deepEqual(started, [OWNER]);
});

await test('关掉插队（ownerFirst=false）就按原因优先级排', () => {
  const { q, started } = make({ maxConcurrent: 1, ownerFirst: false });
  q.request('group:1', 'atMention');
  q.request('group:2', 'atMention');
  q.request(OWNER, 'anyMessage');
  q.release('group:1');
  assert.deepEqual(started, ['group:2']);
});

await test('排队期间又被叫醒：合成一次，原因取更急的，排队时间从头算', () => {
  const { q, clock, started } = make();
  q.request('group:1', 'atMention');
  q.request('group:2', 'anyMessage');
  clock.t += 20_000;
  const again = q.request('group:2', 'atMention');
  assert.equal(again.queued, true);
  const snap = q.snapshot();
  assert.equal(snap.queued, 1);
  assert.equal(snap.queue[0].reason, 'atMention');
  assert.equal(snap.queue[0].merged, 2);
  assert.equal(snap.queue[0].waitedSec, 20);
  clock.t += 5_000;
  q.release('group:1');
  assert.deepEqual(started, ['group:2']);
  assert.equal(q.snapshot().stats.maxWaitSec, 25);
});

await test('她在 qq_wait_for_messages 里干等：这一路让出来，等完回来再占（可能短暂多出一路）', () => {
  const { q, started } = make();
  q.request('group:1', 'atMention');
  q.request('group:2', 'atMention');
  assert.equal(q.setIdle('group:1', true), true);
  assert.deepEqual(started, ['group:2'], '让出来立刻就有人接上');
  assert.equal(q.snapshot().slots.idle, 1);
  q.setIdle('group:1', false);
  const s = q.snapshot();
  assert.equal(s.slots.used, 2, '回来不赶人：暂时两路都在说');
  assert.equal(s.slots.idle, 0);
});

await test('waitReleasesSlot=false：干等也占着', () => {
  const { q, started } = make({ waitReleasesSlot: false });
  q.request('group:1', 'atMention');
  q.request('group:2', 'atMention');
  assert.equal(q.setIdle('group:1', true), false);
  assert.deepEqual(started, []);
});

await test('漏掉的名额会收回（占太久没动静 / 让出去太久没回来）', () => {
  const { q, clock, started } = make({ maxHoldSec: 120, maxIdleSec: 300 });
  q.request('group:1', 'atMention');
  q.request('group:2', 'atMention');
  clock.t += 121_000;
  q.tick();
  assert.deepEqual(started, ['group:2']);
  assert.equal(q.holds('group:1'), false);
  assert.equal(q.snapshot().stats.reclaimed, 1);
  q.setIdle('group:2', true);
  clock.t += 301_000;
  q.request('group:9', 'atMention');
  assert.equal(q.holds('group:2'), false, '让出去的路太久没回来也收回');
});

await test('排队里过时的「回复检查」「主动机会」不再叫；真消息类的不丢', () => {
  const { q, clock, started } = make({ staleWakeSec: 60 });
  q.request('group:1', 'atMention');
  q.request('group:2', 'replyCheck');
  q.request('group:3', 'proactiveCheck');
  q.request('group:4', 'timeout');
  clock.t += 90_000;
  q.release('group:1');
  assert.deepEqual(started, ['group:4'], 'timeout 是定时器类，丢了会让会话停在没定时器的静默态，所以不丢');
  assert.equal(q.snapshot().stats.dropped, 2);
});

await test('开关关掉：谁来都直接放行，不记账', () => {
  const { q } = make({ enabled: false });
  for (const k of ['group:1', 'group:2', 'group:3']) {
    const r = q.request(k, 'atMention');
    assert.equal(r.granted, true);
    assert.equal(r.tracked, false);
  }
  assert.equal(q.snapshot().holders.length, 0);
});

await test('同一个 key 重复 request 不会占两路；release 没占着的 key 什么都不做', () => {
  const { q } = make();
  q.request('group:1', 'atMention');
  assert.equal(q.request('group:1', 'question').again, true);
  assert.equal(q.snapshot().slots.used, 1);
  assert.equal(q.release('group:404'), false);
});

await test('回合中途递话：同一个会话两次之间隔一会儿；取走就清掉；开关可关', () => {
  const { q, clock } = make({ nudgeGapSec: 60 });
  assert.equal(q.addNudge('group:1', '老大在私聊找你'), true);
  assert.equal(q.addNudge('group:1', '老大在私聊找你'), false, '隔得太近不重复');
  assert.deepEqual(q.takeNudges('group:1'), ['老大在私聊找你']);
  assert.deepEqual(q.takeNudges('group:1'), []);
  clock.t += 61_000;
  assert.equal(q.addNudge('group:1', '老大还在等'), true);
  const off = make({ nudge: false });
  assert.equal(off.q.addNudge('group:1', 'x'), false);
});

await test('排队上限：超了丢最老的低优先级（老大私聊不丢）', () => {
  const { q } = make({ maxConcurrent: 1, maxQueue: 4 });
  q.request('group:0', 'atMention');
  q.request(OWNER, 'private');
  for (let i = 1; i <= 5; i++) q.request(`group:${i}`, i === 5 ? 'atMention' : 'anyMessage');
  const keys = q.queuedKeys();
  assert.ok(keys.includes(OWNER));
  assert.ok(keys.includes('group:5'));
  assert.ok(keys.length <= 4, String(keys));
});

await test('snapshot：排队数、等待时长、最近等待的平均 / 最长', () => {
  const { q, clock } = make();
  q.request('group:1', 'atMention');
  q.request('group:2', 'atMention');
  clock.t += 30_000;
  let s = q.snapshot();
  assert.equal(s.queued, 1);
  assert.equal(s.longestWaitSec, 30);
  assert.equal(s.queue[0].key, 'group:2');
  q.release('group:1');
  s = q.snapshot();
  assert.equal(s.queued, 0);
  assert.equal(s.stats.avgWaitSec, 30);
  assert.equal(s.holders[0].key, 'group:2');
});

console.log(`\n${passed} 通过，${failed} 失败`);
process.exit(failed ? 1 : 0);
