// 心（src/heart.js）：拼提示、解析心里话和冲动、该不该想（醒着、隔够久、一天有上限）、重的冲动一天最多叫醒几次、
// 浮上来的那段（心里话几小时内、冲动只给一次）、心里话落盘；两边接线。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { HEART_DEFAULTS, heartPrompt, heartRecallQuery, parseHeart, appendThought, heartDue, recordThought, surfaceLine, applyFeelings } from '../src/heart.js';
import { brainHeartRecall, postJson } from '../src/brain-client.js';
// 2026-11-06：这里的时间都是「没有偏差」的假钟；heart.js 现在默认读活的 state/clock-skew.json 扣偏差，测试里钉成 0。
process.env.BJ_TIME_SKEW_MS = '0';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const t0 = Date.UTC(2026, 9, 31, 6); // 北京 14:00

const p = heartPrompt({ who: 'fish', clock: '10-31 14:00', soulCore: '我怕的：被丢下（重）', selfNow: '最近老想灯塔', body: '有点困', happened: ['小房子 [13:10] 姐姐：晚上一起守灯'], lastThought: '' });
assert.match(p, /^【心】这里不是在跟谁说话，是你自己心里。现在是 10-31 14:00。/);
assert.match(p, /【灵魂内核】\n我怕的：被丢下/);
assert.match(p, /【上次想过以后发生的事】\n小房子 \[13:10\] 姐姐：晚上一起守灯/);
assert.match(p, /想找 老大 \/ 姐姐 \/ 三妹 \/ 小房子/); // 2026-12-16 三妹也在候选里
assert.doesNotMatch(p, /【上次心里想的】/, '没有就不写');
assert.match(heartPrompt({ who: 'sister', clock: 'x' }), /想找 老大 \/ 妹妹 \/ 三妹 \/ 小房子/);
assert.match(heartPrompt({ who: 'sister', clock: 'x' }), /【上次想过以后】没什么特别的事/);
ok('拼提示：自己、身上、发生的事都在；姐妹俩能找的人不一样');

let r = parseHeart('姐姐说晚上一起守灯，我有点开心。\n又有点怕自己睡着。\n冲动：想找 姐姐｜问她要不要带点心｜重', 'fish');
assert.equal(r.thought, '姐姐说晚上一起守灯，我有点开心。\n又有点怕自己睡着。');
assert.deepEqual(r.impulse, { who: '姐姐', what: '问她要不要带点心', strength: '重' });
assert.equal(parseHeart('发呆。\n冲动：没有', 'fish').impulse, null);
assert.equal(parseHeart('心里话：发呆。', 'fish').thought, '发呆。', '去掉「心里话：」前缀');
assert.equal(parseHeart('想事。\n冲动：想找 妹妹｜抱抱她｜中', 'fish').impulse, null, '妹妹不能「想找妹妹」');
assert.equal(parseHeart('想事。\n冲动：想找 妹妹｜抱抱她｜中', 'sister').impulse.who, '妹妹');
assert.equal(parseHeart('想事。\n冲动：想找 老大｜说晚安', 'fish').impulse.strength, '中', '没写轻重算中');
ok('解析：心里话 + 一条冲动；没有 / 找错人 / 没写轻重都处理');

// 2026-11-01 印象是潜意识里的感觉：心里写「感觉：」行，程序记进印象；谁都算（包括老大）；原不原谅看她的性子
{
  const r2 = parseHeart('今天群里乱。\n感觉：群友215｜远了很多｜又追着骂妹妹\n感觉：老大｜近一点｜他护着我们\n感觉：路人甲｜远一点\n感觉：第四个｜近一点｜多的不要\n冲动：没有', 'sister');
  assert.equal(r2.thought, '今天群里乱。', '感觉行不算心里话');
  assert.deepEqual(r2.feelings.map((f) => [f.name, f.delta]), [['群友215', -2], ['老大', 1], ['路人甲', -1]], '最多三行；「很多」算两档');
  const calls = [];
  const ids = { 群友215: '10301', 老大: '10111' };
  const felt = applyFeelings(r2.feelings, { resolve: (n) => ids[n] || '', update: (id, o) => calls.push([id, o.delta, o.note]) });
  assert.deepEqual(calls.map((c) => [c[0], c[1]]), [['10301', -2], ['10111', 1]], '认不出的（路人甲）就算了');
  assert.match(calls[0][2], /^（心里）又追着骂妹妹/);
  assert.equal(felt.length, 2);
  assert.match(heartPrompt({ who: 'fish', clock: 'x' }), /原不原谅、记多久，都是你自己心里的事/);
  ok('心里的感觉：解析「感觉：」行（最多三行、很多=两档），认得出的记进印象（老大也算），认不出的不记');
}

assert.equal(heartDue({}, { now: t0 }), true, '第一次就想');
assert.equal(heartDue({}, { now: t0, asleep: true }), false, '睡着不想');
assert.equal(heartDue({ lastAt: t0 - 3600e3 }, { now: t0 }), false, '离上次不够 3 小时');
const day = new Date(t0 + 8 * 3600e3).toISOString().slice(0, 10);
assert.equal(heartDue({ lastAt: t0 - 4 * 3600e3, day, thinks: 6 }, { now: t0 }), false, '今天想满了');
assert.equal(heartDue({ lastAt: t0 - 4 * 3600e3, day: '2026-10-30', thinks: 6 }, { now: t0 }), true, '换了一天重新算');
ok('该不该想：醒着、隔够 3 小时、一天最多 6 次');

let st = {};
let rec = recordThought(st, { at: t0, thought: '想姐姐', impulse: { who: '姐姐', what: '找她', strength: '重' }, target: 'group:222' });
assert.equal(rec.wake, true); st = rec.st;
assert.equal(st.thinks, 1); assert.equal(st.impulseWakes, 1);
rec = recordThought(st, { at: t0 + 1, thought: 'x', impulse: { who: '姐姐', what: '再找', strength: '重' }, target: 'group:222' }); st = rec.st;
assert.equal(rec.wake, true);
rec = recordThought(st, { at: t0 + 2, thought: 'x', impulse: { who: '姐姐', what: '又找', strength: '重' }, target: 'group:222' }); st = rec.st;
assert.equal(rec.wake, false, '重的一天最多叫醒两次');
assert.equal(recordThought({}, { at: t0, thought: 'x', impulse: { who: '老大', what: 'a', strength: '中' }, target: 'private:1' }).wake, false, '中的不叫醒');
ok('记下：重的冲动一天最多叫醒两次，中 / 轻的只浮上来');

let s = surfaceLine(st, { target: 'group:222', now: t0 + 60e3 });
assert.match(s.text, /^【心里】（你自己心里的，不是谁说的）\n心里刚想过（14:00）：x/);
assert.match(s.text, /想找姐姐——又找（重）。想不想去做、怎么做，你定/);
assert.equal(s.impulseShown, true);
assert.doesNotMatch(surfaceLine(st, { target: 'private:1', now: t0 + 60e3 }).text, /念头/, '冲动只给它想找的那边');
st = { ...st, impulse: { ...st.impulse, shown: true } };
assert.doesNotMatch(surfaceLine(st, { target: 'group:222', now: t0 + 60e3 }).text, /念头/, '冲动只给一次');
assert.equal(surfaceLine(st, { target: 'group:222', now: t0 + 5 * 3600e3 }).text, '', '4 小时后心里话也不浮了');
ok('浮上来：心里话 4 小时内、冲动只给想找的那边一次');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'heart-'));
const f = appendThought(path.join(dir, '心里话'), t0, '发呆了一下午', { who: '老大', what: '说晚安' });
assert.match(fs.readFileSync(f, 'utf8'), /^# 心里话 2026-10-31\n[\s\S]*## 14:00\n发呆了一下午\n（冒出来的念头：想找老大——说晚安）/);
assert.equal(appendThought(path.join(dir, '心里话'), t0, '', null), '', '空的不写');
fs.rmSync(dir, { recursive: true, force: true });
ok('心里话落盘：日子/心里话/<日期>.md，一段一个时间');

const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
assert.ok(bridge.includes('frame.sessionId !== heartSessionId'), '妹妹「心」的会话一轮完了不被移出');
assert.ok(bridge.includes("scheduleWakeV2(target, 'impulse')") && bridge.includes("reason === 'impulse'"), '妹妹重的冲动叫醒，有自己的唤醒说明');
assert.ok(bridge.includes("freshOnlyV2(key, 'heart', heartLineV2(key))"), '妹妹叫醒时浮上来（没变不重发）');
assert.ok(bridge.includes("heart: { ...(file.heart ?? {}) }"), 'config.json 的 heart 带进来（能关）');
assert.ok(sister.includes("'--tools', ''") && sister.includes('--no-session-persistence'), '姐姐的心不带工具、不留会话');
assert.ok(sister.includes('maxThinksPerDay: 2'), '姐姐的心一天最多 2 次（省 Claude 额度）');
assert.ok(HEART_DEFAULTS.maxImpulseWakesPerDay === 2);
ok('接线：妹妹单独的「心」会话 + 冲动叫醒 + 浮上来；姐姐不带工具的小进程、一天两次');

// 2026-11-03 老大：「小鲸鱼的心好像一直在记录」——当下整理不再借心的会话，而且等聊天停一停再整理
{
  const step = bridge.slice(bridge.indexOf('async function nowIntegrateStepV2'), bridge.indexOf('const nowTimer'));
  assert.ok(step.includes('await ensureNowSessionV2()') && !step.includes('ensureHeartSessionV2'), '当下整理用自己的会话');
  assert.ok(bridge.includes("file: path.join(STATE_DIR, 'now-session.json')"), '当下会话单独存');
  // 2026-12-02 跟上 11-10 改动：判断挪进 now-facts.js 的 shouldIntegrateNow（规则本身由 test-now-facts 测），这里只查接线和 3 / 10 分钟
  assert.ok(step.includes('shouldIntegrateNow({') && step.includes('lullMs: NOW_LULL_MS') && step.includes('maxWaitMs: NOW_MAX_WAIT_MS')
    && bridge.includes('const NOW_LULL_MS = 3 * 60e3;') && bridge.includes('const NOW_MAX_WAIT_MS = 10 * 60e3;'), '醒着时等聊天停 3 分钟，最多 10 分钟一次');
  assert.ok(bridge.includes('frame.sessionId !== nowSessionId'), '当下会话一轮完了不被移出');
  ok('当下整理跟心分开、等一口气再整理');
}

// 2026-11-06 全身打通检查 记#17：心能翻旧事，妹妹（M40）只翻她自己写的，姐姐（M41）都能翻，范围在 brains.json
{
  for (const who of ['fish', 'sister']) {
    const withOld = heartPrompt({ who, clock: 'x', happened: ['小房子 [13:10] 姐姐：晚上守灯'], recalled: ['· 你：那盏灯我修过（出处：瞬间 · 10/01 12:00 群里，一个月前）', '· 灯塔的事（出处：笔记/灯塔）'] });
    assert.match(withOld, /【想起来的旧事】[^\n]*\n· 你：那盏灯我修过[^\n]*\n· 灯塔的事/, '有就写，一行一条');
    assert.ok(withOld.indexOf('【上次想过以后发生的事】') < withOld.indexOf('【想起来的旧事】') && withOld.indexOf('【想起来的旧事】') < withOld.indexOf('随便想一想'), '放在发生的事后面、要她想之前');
    assert.doesNotMatch(heartPrompt({ who, clock: 'x', recalled: [] }), /想起来的旧事/, '没有就不写');
    assert.doesNotMatch(heartPrompt({ who, clock: 'x' }), /想起来的旧事/, '不传也不写');
  }
  assert.equal(heartRecallQuery({}), null, '上一念和发生的事都没有就不翻');
  assert.deepEqual(heartRecallQuery({ lastThought: '想灯塔', happened: [] }), { query: '想灯塔', prev: [] });
  const q = heartRecallQuery({ lastThought: '想灯塔', happened: ['一 [01:00] 甲：早', '二 [02:00] 乙：12345678 号来了', '三 [03:00] 丙：海鸥', '四 [04:00] 丁：灯塔'] });
  assert.equal(q.prev[0], '想灯塔');
  assert.ok(q.query.includes('灯塔') && !q.query.includes('一') && !q.query.includes('12345678') && !q.query.includes('[04:00]'), q.query);
  assert.ok(heartRecallQuery({ lastThought: '想'.repeat(500), happened: ['说'.repeat(500)] }).query.length <= 160, '裁短，太长的话关键词覆盖率上不去');
  ok('拼提示：【想起来的旧事】两边一样，有才写；查询 = 刚发生的事 + 上一念，裁短、去钟点和长数字');

  const seen = [];
  const good = { ok: true, purpose: 'heart', scope: 'own', items: [{ id: 'a' }], lines: ['· 旧事'] };
  const r2 = await brainHeartRecall({ brain: 'sister', query: '这句', prev: ['上一念'], post: async (p, b, o) => { seen.push([p, b, o]); return good; } });
  assert.deepEqual(r2.lines, ['· 旧事']);
  assert.equal(seen[0][0], '/hippocampus/recall');
  assert.deepEqual(seen[0][1], { brain: 'sister', query: '这句', prev: ['上一念'], k: 3, purpose: 'heart', log: false });
  assert.equal(await brainHeartRecall({ query: '' }), null);
  assert.equal(await brainHeartRecall({ query: 'x', post: async () => null }), null, '服务没起来');
  assert.equal(await brainHeartRecall({ query: 'x', post: async () => { throw new Error('炸了'); } }), null, '出错');
  assert.equal(await brainHeartRecall({ query: 'x', post: async () => ({ ok: false, error: '还没就绪' }) }), null, '服务报错');
  assert.equal(await brainHeartRecall({ query: 'x', post: async () => ({ ...good, lines: [] }) }), null, '没想起');
  assert.equal(await brainHeartRecall({ query: 'x', post: async () => ({ ok: true, mode: 'private', items: [{ id: 'a' }], lines: ['· 聊天记录里别人说的'] }) }), null, '记忆服务没重启、不认 purpose 时回的是平常的想起，不能给心');
  assert.equal(await brainHeartRecall({ query: 'x', timeoutMs: 100, post: (p, b, o) => postJson(p, b, { ...o, service: { host: '127.0.0.1', port: 1 } }) }), null, '连不上（只连 1 号端口，不碰活的服务）');
  ok('心的想起：没起来、出错、超时、没想起都是 null；老版本服务回的不要');

  const bridgeStep = bridge.slice(bridge.indexOf('async function heartStepV2'), bridge.indexOf('function heartLineV2'));
  const sisterStep = sister.slice(sister.indexOf('async function heartStep()'), sister.indexOf('const heartTimer = setInterval(() => { void heartStep()'));
  assert.ok(bridgeStep.includes("brainHeartRecall({ brain: 'whale', ...recallQ })") && bridgeStep.includes('lastThought: st.last?.text ||') && /heartPrompt\([\s\S]*recalled \}\)/.test(bridgeStep), '妹妹接上了');
  assert.ok(sisterStep.includes("brainHeartRecall({ brain: 'sister', ...recallQ })") && /heartPrompt\([\s\S]*recalled \}\)/.test(sisterStep), '姐姐接上了');
  assert.ok(bridgeStep.indexOf('brainHeartRecall') < bridgeStep.indexOf('api.sessions.prompt'), '妹妹：想起在问心之前');
  assert.ok(sisterStep.indexOf('brainHeartRecall') < sisterStep.indexOf('runHeartClaude(prompt)'), '姐姐：想起在问心之前');
  assert.equal(sisterStep.split('runHeartClaude(').length - 1, 1, '姐姐的心还是只调一次模型，多的只是本地检索');
  const brains = JSON.parse(fs.readFileSync(new URL('../brain/brains.json', import.meta.url), 'utf8'));
  assert.equal(brains.brains.whale.heartRecall, 'own', '妹妹：只翻她自己写的');
  assert.equal(brains.brains.sister.heartRecall, 'all', '姐姐：都能翻');
  ok('接线：两边的心都先翻旧事再想，姐姐不多调模型；范围按人在 brains.json');
}
console.log(`全部通过：${passed} 组`);
