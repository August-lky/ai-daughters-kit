// 白珑（三妹）的脑子这一批（2026-12-16 老大「全部都接上」）：醒来提示里的块、说过就记账、心和当下整理、碰到你的、妈妈回信、
// 控制台留话 / 叫醒 / 让她睡、身体让睡 / 叫醒 / 被碰判醒、信箱认 sanmei、看病只体检、厨房尝味道、夜里整理认 --who sanmei。
// 全在临时目录里跑：不碰真的 sanmei/state、不起 Codex（askCodexOnce 换假的 run、ask 换假的）、不连记忆服务（post 换假的）、
// 不发 QQ、不重启任何进程。用法：node scripts/test-sanmei-brain.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const tmpRoot = () => {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'sanmei-brain-'));
  fs.mkdirSync(path.join(r, 'brain'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'brain', 'brains.json'), path.join(r, 'brain', 'brains.json'));

  return r;
};

const cleanups = [];

process.on('exit', () => { for (const d of cleanups) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 下回清 */ } } });

const { sectionDelta, freshRecall } = await import('../src/section-delta.js');
const { askCodexOnce } = await import('../sanmei/codex-engine.mjs');
const { createSanmeiBrain, personaBase } = await import('../sanmei/brain-tick.mjs');
const { residentBrain } = await import('../sister/qq-mcp-who.mjs');
const ops = await import('../src/sanmei-ops.js');
const { createSanmeiBody } = await import('../sanmei/body-tick.mjs');
const { createMomMailbox } = await import('../src/mom-mailbox.js');
const { createBrains } = await import('../src/brains.js');

// ① 挪出去的两个纯函数：姐姐那份还是从 sister.mjs 出去（源码里重新导出），行为没变
{
  const src = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  assert.ok(src.includes("import { freshRecall, sectionDelta } from '../src/section-delta.js';") && src.includes('export { freshRecall, sectionDelta };'));
  assert.ok(!/^export function (freshRecall|sectionDelta)/m.test(src), 'sister.mjs 里不再有第二份');
  const a = sectionDelta(null, '【当下】\n· 一\n· 二\n', { now: 1000 });
  assert.ok(a.text.includes('· 一'));
  const b = sectionDelta(a.next, '【当下】\n· 一\n· 二\n', { now: 2000 });
  assert.equal(b.text, '', '没变不重给');
  const c = sectionDelta(b.next, '【当下】\n· 一\n· 三\n', { now: 3000, title: '【变了的】' });
  assert.ok(c.text.includes('· 三') && !c.text.includes('· 一'), '只给变了的');
  const shown = { sid: null, at: new Map() };
  const r1 = freshRecall({ items: [{ id: 'x', text: '旧事' }], lines: ['旧事'] }, shown, 's1', 0);
  assert.ok(r1);
  ok('section-delta：姐姐 sister.mjs 照旧导出这两个；没变不重给、只给变了的');
}

// ② askCodexOnce：不留会话、只读、系统提示走临时文件；没回话报错
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sanmei-once-')); cleanups.push(tmp);
  let seen = null;
  const r = await askCodexOnce({ exe: 'codex', prompt: '想想', system: '你是白珑', workDir: tmp, run: ({ args, prompt, outFile }) => {
    const sysIdx = args.findIndex((x) => /model_instructions_file/.test(x));
    seen = { args, prompt, sys: sysIdx === -1 ? null : fs.readFileSync(args[sysIdx].split('=').slice(1).join('=').replaceAll('"', ''), 'utf8') };
    fs.writeFileSync(outFile, '心里话：今天挺好\n');

    return { code: 0, stdout: '{"type":"turn.completed","usage":{"input_tokens":10,"output_tokens":3}}\n', stderr: '' };
  } });
  assert.ok(r.ok, r.error); assert.equal(r.text, '心里话：今天挺好'); assert.equal(r.usage.input_tokens, 10);
  assert.ok(seen.args.includes('--ephemeral') && seen.args[seen.args.indexOf('-s') + 1] === 'read-only' && seen.args.includes('--ignore-user-config'));
  assert.ok(!seen.args.includes('--output-schema'), '要一段字，不要 JSON 结构');
  assert.equal(seen.prompt, '想想');

  if (seen.sys != null) assert.equal(seen.sys, '你是白珑');

  const bad = await askCodexOnce({ exe: 'codex', prompt: 'x', workDir: tmp, run: () => ({ code: 1, stdout: '', stderr: 'usage limit reached' }) });
  assert.equal(bad.ok, false); assert.ok(/usage limit/.test(bad.error));
  ok('askCodexOnce：--ephemeral、只读沙箱、不读老大配置；系统提示进临时文件；没回话带原因');
}

// ③ 脑子：块、说过就记账（跑成了才记）、碰到你的、心、当下整理、妈妈回信、被碰叫醒、夜里
{
  const root = tmpRoot(); cleanups.push(root);
  const stateDir = path.join(root, 'sanmei', 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  const B = residentBrain(root, 'sanmei');
  const ids = { ownerId: '10001', sisterId: '10002', fishId: '10003', selfId: '10004', houseKey: () => 'group:20001' };
  const woke = [];
  const asks = [];
  let reply = '';
  const posts = [];
  const post = async (p, body) => { posts.push([p, body]);

    if (p === '/hippocampus/recall' && body.purpose === 'heart') return { ok: true, purpose: 'heart', lines: ['老大以前也出过差'] };
    if (p === '/hippocampus/recall') return { ok: true, items: [{ id: 'r1', text: '上周老大说想去海边', ref: 'x.md#1' }], lines: ['上周老大说想去海边'] };
    if (p === '/sleep-replay') return { ok: true, sleepId: 'sl1', replayed: 0 };
    if (p === '/dreams') return { ok: true, dreams: [{ sleepId: 'sl1', elements: [{ word: '灯塔', kind: 'place' }, { word: '海浪', kind: 'thing' }] }] };

    return { ok: false }; };

  let sleeping = false;
  const bodyCalls = [];
  const fakeBody = { asleep: () => sleeping, judgeTouch: (stim) => { bodyCalls.push(['judge', stim]);

    return { wake: true, stage: 'light' }; }, wakeUp: (why) => { bodyCalls.push(['wakeUp', why]); sleeping = false;

    return true; } };
  const nights = [];
  const brain = createSanmeiBrain({ cfg: { afterglow: { mode: 'on' } }, root, stateDir, ids, body: fakeBody, wake: (why) => woke.push(why), timers: false, post,
    ask: async (prompt, o) => { asks.push({ prompt, system: o?.system || '' });

      return { ok: true, text: reply }; }, spawnNight: (o) => nights.push(o), skewMs: () => 0 });

  // 此刻的我：一个会话给一次，跑成了才记
  fs.mkdirSync(path.dirname(B.selfNow), { recursive: true });
  fs.writeFileSync(B.selfNow, '# 此刻的我\n\n最近在学着跟姐姐们一起住。\n');
  const has = (arr, s) => arr.some((x) => x.includes(s));
  let bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(has(bl, '最近在学着跟姐姐们一起住'), `第一回合有此刻的我：${bl.join(' / ').slice(0, 200)}`);
  brain.discard();
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(has(bl, '最近在学着跟姐姐们一起住'), '没跑成：下回合照样给');
  brain.commit();
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(!has(bl, '最近在学着跟姐姐们一起住'), '跑成了：同一会话不重给');
  brain.commit();
  bl = await brain.blocks({ key: '', isSelf: true, newSession: true });
  assert.ok(has(bl, '最近在学着跟姐姐们一起住'), '换新会话整份再给');
  brain.commit();
  ok('块：此刻的我一个会话给一次；没跑成（discard）下回合照给，跑成了（commit）才记账；新会话重给');

  // 碰到你的：老爹摸了她的头 → 下一回合提示里有【碰到你的】；说过就不再说
  const { touch } = await import('../src/touch.js');
  let touched = null;

  try { touched = await touch(root, { from: 'owner', to: 'sanmei', kind: 'pat_head', waitWakeMs: 0 }); } catch (error) { touched = { error: error?.message ?? String(error) }; }

  if (touched?.error) { // 临时目录里家没布置好就直接记一行（跟 touch() 写的同一个样子）
    fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
    fs.appendFileSync(path.join(root, '共享', '家', '触碰.jsonl'), `${JSON.stringify({ id: `t${Date.now()}`, at: Date.now(), from: 'owner', to: 'sanmei', kind: 'pat_head', verb: '摸了摸你的头', asleep: false, felt: true })}\n`);
  }

  assert.equal(brain.touchTick(), true, '醒着被碰：叫她一轮');
  assert.ok(woke.at(-1) && /碰了我一下/.test(woke.at(-1)), `叫醒原因说谁碰的：${woke.at(-1)}`);
  assert.equal(brain.touchTick(), false, '同一下不再叫');
  bl = await brain.blocks({ key: 'private:10001', fresh: [] });
  assert.ok(has(bl, '【碰到你的】'), `下一回合提示里有【碰到你的】：${bl.join(' / ').slice(0, 300)}`);
  brain.commit();
  bl = await brain.blocks({ key: 'private:10001', fresh: [] });
  assert.ok(!has(bl, '【碰到你的】'), '说过的不再说（markKnown）');
  brain.commit();
  ok(`碰到你的：老爹摸头（${touched?.error ? '临时目录直接记一行' : '真走 touch()'}）→ 醒着叫她一轮、下一回合提示里有【碰到你的】、说过不再说`);

  // 睡着被碰：判醒（body.judgeTouch）、写回结果、叫醒
  sleeping = true;
  fs.appendFileSync(path.join(root, '共享', '家', '触碰.jsonl'), `${JSON.stringify({ id: 'tS1', at: Date.now() + 5, from: 'sister', to: 'sanmei', kind: 'shake', verb: '摇了摇你', asleep: true, felt: true, wakeAsk: 0.8 })}\n`);
  brain.touchTick();
  assert.ok(bodyCalls.some(([k]) => k === 'judge') && bodyCalls.some(([k, w]) => k === 'wakeUp' && /大姐/.test(w)), JSON.stringify(bodyCalls));
  const results = fs.readFileSync(path.join(root, '共享', '家', '触碰-叫醒结果.jsonl'), 'utf8');
  assert.ok(results.includes('"id":"tS1"') && results.includes('"woke":true'), '结果写回（碰的那边在等）');
  ok('睡着被碰：按睡眠阶段判（body.judgeTouch），写回叫醒结果，醒了说「被大姐摇醒了」');

  // 想起的：同一会话 3 小时内同一条不重给
  bl = await brain.blocks({ key: 'private:10001', fresh: [{ uid: '<用户ID>', who: '老大', text: '下周想去海边玩，你去不去' }] });
  assert.ok(has(bl, '上周老大说想去海边'), `有【可能想起的】：${bl.join(' / ').slice(0, 300)}`);
  assert.ok(posts.some(([p, b]) => p === '/hippocampus/recall' && b.brain === 'sanmei'), '按她自己的脑子找');
  brain.commit();
  bl = await brain.blocks({ key: 'private:10001', fresh: [{ uid: '<用户ID>', who: '老大', text: '海边那边天气好吗' }] });
  assert.ok(!has(bl, '上周老大说想去海边'), '同一会话不重给');
  brain.commit();
  ok('可能想起的：按 brain=sanmei 找，同一会话给过的不再给');

  // 当下整理：老大的话静了 3 分钟以上 → 问模型 → 记进当下；下一回合【当下】里有
  const old = Date.now() - 10 * 60e3;
  fs.writeFileSync(path.join(stateDir, 'chat.jsonl'), `${JSON.stringify({ key: 'private:10001', n: 1, uid: '<用户ID>', who: '老大', text: '我明天出差三天', at: old })}\n`);
  reply = '新增：老大明天开始出差三天｜地方：和老大｜有效：三天';
  const nr = await brain.nowStep();
  assert.ok(nr && nr.added.length === 1, `当下整理记上了：${JSON.stringify(nr)}`);
  assert.ok(asks.at(-1).prompt.includes('我明天出差三天') && !asks.at(-1).prompt.includes('10001'), '提示里有老大的话、没有号码');
  bl = await brain.blocks({ key: 'private:10001', fresh: [] });
  assert.ok(has(bl, '老大明天开始出差三天'), '【当下】里有');
  brain.commit();
  ok('当下整理：等话说完问一次模型（不带号码）、记进她的当下、下一回合看到');

  // 心：想一会儿，写进心里话；冲动重的叫醒她
  sleeping = false;
  reply = '心里话：老大要出差了，有点舍不得。\n冲动：想找老大｜跟他说路上小心｜重';
  const hr = await brain.heartStep();
  assert.ok(hr, '心想了');
  assert.ok(asks.at(-1).system.length > 0, '心带她的人设当系统提示');
  const thoughts = fs.readdirSync(B.thoughtsDir);
  assert.ok(thoughts.length > 0 && fs.readFileSync(path.join(B.thoughtsDir, thoughts[0]), 'utf8').includes('舍不得'));
  assert.ok(woke.includes('心里冒出来一个念头'), '重的冲动叫醒她');
  assert.equal(personaBase('我是谁\n【我怎么把话写出去】\nJSON 格式'), '我是谁', '心不带回话格式那段');
  ok('心：带人设想一会儿、写进 日子/心里话/、重的冲动叫她一回');

  // 妈妈回信：留进她的留言、叫她；同一状态不重复
  fs.mkdirSync(path.join(root, 'state', 'mom-mailbox'), { recursive: true });
  fs.writeFileSync(path.join(root, 'state', 'mom-mailbox', 'letters.json'), JSON.stringify({ seq: 2, letters: [{ id: 'M1', key: 'sanmei', status: 'answered', reply: '收到啦' }, { id: 'M2', key: 'sister', status: 'answered', reply: '不是给她的' }] }));
  assert.equal(brain.pollMom(), 1);
  const inbox = fs.readFileSync(ops.sanmeiInboxFile(stateDir), 'utf8');
  assert.ok(inbox.includes('收到啦') && !inbox.includes('不是给她的') && inbox.includes('"from":"妈妈"'));
  assert.equal(brain.pollMom(), 0, '同一状态不重复');
  ok('妈妈回信：只认 key=sanmei 的，留进她的留言并叫她，同一状态只说一次');

  // 夜里：睡下 → 整理聊天记录 md、睡眠回放和梦、起 experience-run --who sanmei；醒来梦给一次
  brain.onSleep('night');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(nights.length, 1, '起了夜里整理');
  assert.ok(fs.readdirSync(path.join(stateDir, 'chatlog-md')).some((f) => f.endsWith('-老大.md')), '聊天记录整理成 md（老大私聊）');
  assert.ok(!fs.readFileSync(path.join(stateDir, 'chatlog-md', fs.readdirSync(path.join(stateDir, 'chatlog-md'))[0]), 'utf8').includes('10001'), 'md 里没有号码');
  brain.onSleep('night');
  assert.equal(nights.length, 1, '一晚只整理一次');
  const dream = JSON.parse(fs.readFileSync(path.join(stateDir, 'dream-note.json'), 'utf8'));
  assert.ok(dream.text && !dream.shown, `梦留着：${JSON.stringify(dream)}`);
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(has(bl, '[昨晚的梦'), '醒来看到梦');
  brain.commit();
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(!has(bl, '[昨晚的梦'), '梦只给一次');
  brain.commit();
  ok('夜里：聊天记录 md（不带号码）、睡眠回放和梦、夜里整理一晚一次；梦醒来给一次');
  brain.stop();
}

// ④ 控制台指令文件：留话、叫醒、让她睡、过期的不做
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanmei-ops-')); cleanups.push(dir);
  ops.appendSanmeiNote(dir, { from: '老大', text: '早点睡' });
  assert.ok(fs.readFileSync(ops.sanmeiInboxFile(dir), 'utf8').includes('早点睡'));
  const { id } = ops.postSanmeiOp(dir, { action: 'sleep', hours: 30 });
  const taken = ops.takeSanmeiOps(dir);
  assert.equal(taken.length, 1); assert.equal(taken[0].hours, 14);
  ops.finishSanmeiOp(dir, id, { ok: true, message: '睡了' });
  assert.equal(ops.takeSanmeiOps(dir).length, 0, '做过的不再拿');
  assert.deepEqual(await ops.waitSanmeiOp(dir, id, { waitMs: 100, pollMs: 20 }), { ok: true, message: '睡了' });
  const late = ops.postSanmeiOp(dir, { action: 'wake', now: Date.now() - 11 * 60e3 });
  assert.equal(ops.takeSanmeiOps(dir).length, 0, '过了十分钟的不做');
  assert.equal((await ops.waitSanmeiOp(dir, late.id, { waitMs: 100, pollMs: 20 })).ok, false);
  const none = ops.postSanmeiOp(dir, { action: 'wake' });
  assert.equal(await ops.waitSanmeiOp(dir, none.id, { waitMs: 100, pollMs: 20 }), null, '程序没回应：null');
  assert.throws(() => ops.postSanmeiOp(dir, { action: 'hormones' }));
  ok('控制台指令：留话进留言、让她睡夹到 14 小时、做过的不再拿、过十分钟的不做、没回应回 null、别的动作不接');
}

// ⑤ 身体：控制台让她睡 / 叫醒；睡下时叫 onSleep；醒着被碰不判
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sanmei-body-')); cleanups.push(dir);
  const root = tmpRoot(); cleanups.push(root);
  let t = Date.parse('2026-12-16T06:00:00Z');
  const slept = [];
  const body = createSanmeiBody({ cfg: { hormones: { enabled: false }, body: { enabled: false, autoCare: false }, physio: { enabled: false }, sleepStages: { enabled: false } }, stateDir: dir, root, clock: () => t, intervalMs: 3600e3, onSleep: (m) => slept.push(m) });
  assert.equal(body.judgeTouch({ kind: 'touch', strength: 1 }), null, '醒着不判');
  const until = body.sleepFor(2);
  assert.ok(body.asleep() && until === t + 2 * 3600e3 && body.forcedUntil() === until);
  assert.deepEqual(slept, ['told']);
  t += 3600e3;
  assert.equal(body.wakeUp('老爹叫醒的'), true);
  assert.ok(!body.asleep() && body.forcedUntil() === 0);
  assert.equal(body.wakeUp(), false, '醒着叫：返回本来没睡');
  body.stop();
  ok('身体：让她睡（到点、记 onSleep）、叫醒、醒着被碰不判');
}

// ⑥ 信箱：key=sanmei 的信各算各的、只看自己的
{
  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sanmei-mail-')); cleanups.push(tmp);
  const wakeNotes = [];
  const mb = createMomMailbox({ stateDir: tmp, root: tmp, sendOwner: async () => {}, addWakeNote: (k, m) => wakeNotes.push([k, m]), runClaude: async () => ({ ok: false, error: '测试不调' }), retryDelayMs: 3600e3 });
  const w = mb.writeLetter({ key: 'sanmei', fromLabel: '白珑（三妹）', text: '妈妈，我想要一个画画的工具' });
  assert.ok(w.ok);
  mb.writeLetter({ key: 'sister', fromLabel: '姐姐', text: '姐姐的信' });
  mb.writeLetter({ key: 'private:1', fromLabel: '老大私聊里', text: '妹妹的信' });
  const own = JSON.stringify(mb.listLetters({ key: 'sanmei' }));
  assert.ok(own.includes('画画') && !own.includes('姐姐的信') && !own.includes('妹妹的信'), '白珑只看自己的');
  const sis = JSON.stringify(mb.listLetters({ key: 'sister' }));
  assert.ok(sis.includes('姐姐的信') && !sis.includes('画画'), '姐姐看不到白珑的');
  const fish = JSON.stringify(mb.listLetters({ key: 'private:1' }));
  assert.ok(fish.includes('妹妹的信') && !fish.includes('画画') && !fish.includes('姐姐的信'), '妹妹看不到白珑的');

  for (let i = 0; i < 11; i += 1) mb.writeLetter({ key: 'sanmei', fromLabel: '白珑（三妹）', text: `第 ${i} 封` });

  assert.throws(() => mb.writeLetter({ key: 'sanmei', fromLabel: '白珑（三妹）', text: '第十三封' }), /一天最多/);
  assert.ok(mb.writeLetter({ key: 'sister', fromLabel: '姐姐', text: '姐姐还能写' }).ok, '白珑写满不占姐姐的');
  ok('信箱：白珑的信只她自己看、一天 12 封各算各的、不占姐姐和妹妹的');
}

// ⑦ 看病：白珑只体检（程序、工具报错、QQ、记忆、身体）；动作、群里一律不做
{
  const root = tmpRoot(); cleanups.push(root);
  const sd = path.join(root, 'sanmei', 'state');
  fs.mkdirSync(sd, { recursive: true });
  fs.writeFileSync(path.join(sd, 'chat.jsonl'), '{}\n');
  fs.writeFileSync(path.join(sd, 'tool-errors.jsonl'), `${JSON.stringify({ at: Date.now(), name: 'web_fetch', why: '超时' })}\n`);
  const { createHostClinic } = await import('../src/clinic-host.js');
  const hc = createHostClinic({ root, getCfg: () => ({ clinic: { enabled: true }, houseGroups: { 20_001: '小房子' } }), momMailbox: {}, fishQq: async () => ({}), sendFishOwner: async () => {} });
  const r = await hc.sanmeiRequest({ do: '体检' }, { procs: async () => [{ pid: 1, cmd: String.raw`node D:\x\sanmei\sanmei.mjs` }], memoryUp: async () => true });
  assert.ok(r.ok && r.text.includes('体检单（白珑') && r.text.includes('自己的程序：在跑') && r.text.includes('web_fetch 报错 1 次') && r.text.includes('都正常'), r.text);
  assert.equal((await hc.sanmeiRequest({ do: '清锁' })).ok, false, '动作不做');
  fs.writeFileSync(path.join(sd, 'current-peer.json'), JSON.stringify({ key: 'group:30001' }));
  assert.ok(/在群里不看病/.test((await hc.sanmeiRequest({ do: '体检' }, { procs: async () => [], memoryUp: async () => true })).text), '别人的群里不看');
  fs.writeFileSync(path.join(sd, 'current-peer.json'), JSON.stringify({ key: 'group:20001' }));
  assert.ok((await hc.sanmeiRequest({ do: '体检' }, { procs: async () => [], memoryUp: async () => false })).text.includes('〔要紧〕'), '小房子里能看；记忆服务不在是要紧');
  ok('看病：白珑只体检；群里不看（小房子能）；动作不做');
}

// ⑧ 厨房走手写那条路也尝味道；brains.json 认她；夜里整理认 --who sanmei
{
  const src = fs.readFileSync(path.join(ROOT, 'sanmei', 'home-acts.mjs'), 'utf8');
  assert.ok(/tasteKitchen\(root, WHO, a, said\)/.test(src) && /said \+ tastedLine\(tasted\)/.test(src), 'home-acts 的厨房接舌头');
  const Bs = createBrains(ROOT);
  assert.deepEqual([...Bs.BRAIN_IDS], ['whale', 'sister', 'sanmei'], '白珑排最后（检索服务「另一个人」的顺序给姐妹俩不变）');
  assert.equal(Bs.resolveBrainId('三妹'), 'sanmei'); assert.equal(Bs.resolveBrainId('姐姐'), 'sister'); assert.equal(Bs.resolveBrainId('妹妹'), 'whale');
  assert.ok(Bs.brainOf('sanmei').chatLogs.endsWith(path.join('sanmei', 'state', 'chatlog-md')));
  let out = '';

  try { execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'experience-run.mjs'), '--who', 'nobody'], { encoding: 'utf8', stdio: 'pipe' }); } catch (error) { out = String(error.stderr || ''); }

  assert.ok(out.includes('whale / sister / sanmei'), out);
  // --soul（不带 --needs 不调模型）在临时根目录里跑一遍白珑那条路
  const root = tmpRoot(); cleanups.push(root);
  fs.mkdirSync(path.join(root, 'sanmei'), { recursive: true });
  fs.writeFileSync(path.join(root, 'sanmei', 'config.json'), JSON.stringify({ model: 'x', codexExe: path.join(root, 'no-such-codex.exe') }));
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  fs.writeFileSync(path.join(root, 'state', 'clock-skew.json'), '{"skewMs":0}');
  const soul = execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'experience-run.mjs'), '--root', root, '--who', 'sanmei', '--soul', '--dry', '--skew-ms', '1'], { encoding: 'utf8', stdio: 'pipe', timeout: 120e3 });
  assert.ok(/\[灵魂\] 白珑/.test(soul) && !/\[激素对照\]|\[看护\]|\[共用号\]|\[瞬间\]/.test(soul), soul.slice(-600));
  ok('厨房尝味道、brains.json 认白珑（排最后）、夜里整理 --who sanmei 走她自己的路（不跑激素对照 / 看护 / 共用号 / 瞬间）');
}

console.log(`\n${passed} 组全过`);
