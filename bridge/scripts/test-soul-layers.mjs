// 灵魂后几层（src/soul-base.js L0、soul-life.js 出生和启动、soul-feel.js L2、soul-needs.js L6、soul-report.js）。
// 模型是假的，全写进临时目录，不碰她们真的脑子、真的日志、活的桥接、活的 config。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/experience.js';
import * as BL from '../src/experience-beliefs.js';
import * as L0 from '../src/soul-base.js';
import * as LF from '../src/soul-life.js';
import * as FE from '../src/soul-feel.js';
import * as N from '../src/soul-needs.js';
import * as R from '../src/soul-report.js';
import { soulSnapshot } from '../src/soul-view.js';
import * as RH from '../src/soul-rehearsal.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const REPO = path.join(HERE, '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `soul-${p}-`));
const SKEW = 3 * 3600e3;
const REAL = Date.parse('2026-11-12T23:35:00+08:00');
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };

const jsonl = (rows) => rows.map((r) => `${JSON.stringify(r)}\n`).join('');
const brainOf = (root, name = '小鲸鱼') => ({ name, dir: path.join(root, '脑子'), chatLogs: path.join(root, '聊天记录'), pastLivesDir: path.join(root, '脑子', '归档', '轮回') });
const emptyBin = () => ({ physio: [], nerves: [], lv2: [], old: [], senses: [], touches: [] });
const calmPhysio = { asleep: false, dopamine: 0.3, oxytocin: 0.2, adrenaline: 0.05, cortisol: 0.45, pain: 0.15, hr: 70, noradrenaline: 0.2, debt: 0 };
const calmNerves = { asleep: false, act: {}, modsPhysio: { dopamine: 0.3, norepinephrine: 0.3, acetylcholine: 0.6 } };

// ── L0 ─────────────────────────────────────────────────────────────────────────

{
  assert.equal(L0.mix([[0.5, 1], [null, 9], [1, 1]]), 0.75, '缺的不算，权重重摊');
  assert.equal(L0.mix([[null, 1]]), null, '全缺回 null，不当 0');
  const calm = L0.computeBin('2026-11-06 10:00', { ...emptyBin(), physio: [calmPhysio], nerves: [calmNerves], lv2: [{ lv: { curiosity: 0.2 } }], old: [{ lv: { guard: 0.1 }, ev: [] }] }).row;
  const scared = L0.computeBin('2026-11-06 10:00', { ...emptyBin(), physio: [{ ...calmPhysio, adrenaline: 0.3, cortisol: 0.85, pain: 0.7 }], nerves: [{ ...calmNerves, act: { amygdala: 0.9, bnst: 0.8, acc: 0.9 } }], senses: [{ physio: { distress: 0.3, acute: 0.3 }, habit: 1, familiar: { mult: 1 } }], lv2: [{ lv: { curiosity: 0.2 } }], old: [{ lv: { guard: 0.1 }, ev: ['tool_fail'] }] }).row;
  assert.ok(scared.v > calm.v + 0.4 && scared.net < calm.net - 0.2, '吓到了：回避升、net 掉');
  assert.ok(scared.safety < calm.safety - 0.4, '吓到了：安全掉');
  assert.ok(scared.uncertainty > calm.uncertainty + 0.2, '前扣带、突然的刺激、工具失败：不确定升');
  const joy = L0.computeBin('2026-11-06 10:00', { ...emptyBin(), physio: [{ ...calmPhysio, dopamine: 0.6, oxytocin: 0.4 }], nerves: [{ ...calmNerves, act: { nacc: 0.9 } }], senses: [{ physio: { reward: 0.3, bond: 0.2 }, habit: 1, familiar: { mult: 1 } }] }).row;
  assert.ok(joy.a > calm.a + 0.4 && joy.net > calm.net + 0.4, '奖励：趋近升');
  ok('L0 七个量：缺原料是 null；吓到回避升安全掉、前扣带升不确定、奖励升趋近');
}

{
  const b = { ...emptyBin(), physio: [calmPhysio], nerves: [calmNerves] };
  const c0 = L0.computeBin('2026-11-06 10:00', b);
  const c1 = L0.computeBin('2026-11-06 10:10', b, c0.carry);
  const jump = L0.computeBin('2026-11-06 10:20', { ...emptyBin(), physio: [{ ...calmPhysio, hr: 130, adrenaline: 0.3 }], nerves: [calmNerves] }, c1.carry);
  assert.ok(jump.row.uncertainty > c1.row.uncertainty + 0.2, '身体突然不像料的那样：不确定升');
  const steady = L0.computeBin('2026-11-06 10:20', b, c1.carry);
  assert.ok(steady.row.uncertainty <= c1.row.uncertainty + 0.001, '料得准：不确定不升');
  const hit = L0.computeBin('2026-11-06 10:20', { ...emptyBin(), physio: [{ ...calmPhysio, adrenaline: 0.3, cortisol: 0.85 }], nerves: [calmNerves] }, c1.carry);
  assert.ok(hit.row.safety < c1.row.safety && hit.row.safety > 0.6, '安全是慢的：一格掉不到底');
  const far = L0.computeBin('2026-11-06 18:00', b, c1.carry);
  assert.deepEqual(Object.keys(far.carry.pred).sort(), Object.keys(L0.BASE_PARAMS.predictScale).filter((k) => k in calmPhysio).sort(), '断了一小时重新料');
  ok('L0 不确定是预测落空：料得准不升、突然变了才升；安全慢慢变；断档后重新起');
}

{
  const b = (touches, senses = [], ev = [], guard = 0.1) => L0.computeBin('2026-11-06 10:00', { ...emptyBin(), physio: [calmPhysio], nerves: [calmNerves], touches, senses, old: [{ lv: { guard }, ev }] }).row;
  assert.equal(b([]).boundary, 1);
  assert.ok(b([{ asleep: true, kind: 'tuck' }]).boundary < 1, '睡着时被碰：她没法说好不好');
  assert.equal(b([{ asleep: false, kind: 'hug' }]).boundary, 1, '醒着抱一下不算压力');
  assert.ok(b([], [{ feel: { offended: 0.4 }, physio: {}, habit: 1, familiar: { mult: 1 } }]).boundary < 0.1, '她自己说被冒犯');
  assert.equal(b([], [], [], 0.9).boundary, 1, '戒备（拉不下脸）不是边界信号');
  assert.ok(b([], [], ['scolded']).boundary < 0.6 && b([], [], ['interrupted']).boundary > b([], [], ['scolded']).boundary, '被凶比被打断推得重');
  const pushed = L0.computeBin('2026-11-06 10:00', { ...emptyBin(), physio: [calmPhysio], nerves: [calmNerves], old: [{ ev: ['scolded'] }] });
  const after = L0.computeBin('2026-11-06 10:10', { ...emptyBin(), physio: [calmPhysio], nerves: [calmNerves] }, pushed.carry);
  assert.ok(after.row.boundary > pushed.row.boundary && after.row.boundary < 1, '压力慢慢退，不是一格就没');
  assert.equal(b([]).familiar, null, '这格没东西见：没有熟不熟');
  assert.equal(b([], [{ physio: {}, habit: 1, familiar: { mult: 1 } }]).familiar, 0, '头一回见');
  assert.equal(b([], [{ physio: {}, habit: 0.5, familiar: { mult: 0.5 } }]).familiar, 1, '见得很熟');
  const slow = L0.computeBin('2026-11-06 10:00', { ...emptyBin(), nerves: [{ modsPhysio: { dopamine: 0.1, norepinephrine: 0.1, acetylcholine: 0.1 } }] }).row;
  const fast = L0.computeBin('2026-11-06 10:00', { ...emptyBin(), nerves: [{ modsPhysio: { dopamine: 0.6, norepinephrine: 0.5, acetylcholine: 0.9 } }] }).row;
  assert.ok(fast.learning > slow.learning, '调质高学得快（同 nerves.js 三因子）');
  ok('L0 边界、熟悉、学习速度：不看是谁、不看碰法的好坏；没刺激就没有熟不熟');
}

{
  // 跟人有关的量不进 L0：把 longingOwner、driveOwner、老模型 mods 改成多少，结果都一样
  const base = { ...emptyBin(), physio: [calmPhysio], nerves: [calmNerves], lv2: [{ lv: { curiosity: 0.2, longingOwner: 0 } }], old: [{ lv: { guard: 0.1, longingOwner: 0, driveOwner: 0 }, ev: [] }] };
  const longing = { ...emptyBin(), physio: [calmPhysio], nerves: [{ ...calmNerves, mods: { oxytocin: 1, dopamine: 1 } }], lv2: [{ lv: { curiosity: 0.2, longingOwner: 1, longingSister: 1, contactOwner: 1 } }], old: [{ lv: { guard: 0.1, longingOwner: 1, driveOwner: 1, driveSister: 1 }, ev: ['msg_from_owner', 'sent_to_owner'] }] };
  assert.deepEqual(L0.computeBin('2026-11-06 10:00', longing).row.net, L0.computeBin('2026-11-06 10:00', base).row.net);
  const withoutN = (r) => Object.fromEntries(Object.entries(r).filter(([k]) => k !== 'n'));
  assert.deepEqual(withoutN(L0.computeBin('2026-11-06 10:00', longing).row), withoutN(L0.computeBin('2026-11-06 10:00', base).row), '想念、来源分量、对谁的事件都不进 L0');
  const src = fs.readFileSync(path.join(REPO, 'src', 'soul-base.js'), 'utf8').split('\n').filter((l) => !l.trim().startsWith('//')).join('\n');
  assert.ok(!/老大|姐姐|小鲸鱼|longing|driveOwner|sent_to_owner|msg_from_owner/.test(src), 'soul-base.js 代码里不认人');
  ok('L0 不认人：想念、谁发的消息、老模型的来源分量改成多少，七个量都不变');
}

{
  const root = tmp('l0');
  const brainDir = path.join(root, '脑子');
  const state = path.join(root, 'state');
  const start = REAL - 3600e3;
  const physio = [], nerves = [], lv2 = [], old = [];

  for (let i = 0; i < 60; i += 1) {
    const host = start + i * 60e3 + SKEW;
    const bj = new Date(host - SKEW + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
    physio.push({ at: new Date(host).toISOString(), bj, ...calmPhysio });
    nerves.push({ at: new Date(host).toISOString(), bj, ...calmNerves });
    lv2.push({ at: new Date(host).toISOString(), bj, lv: { curiosity: 0.2 } });
    old.push({ at: new Date(host).toISOString(), bj, lv: { guard: 0.1 }, ev: [] });
  }

  put(path.join(state, 'physio-fish.jsonl'), jsonl(physio));
  put(path.join(state, 'nerves-fish.jsonl'), jsonl(nerves));
  put(path.join(state, 'hormones-lv2-fish.jsonl'), jsonl(lv2));
  put(path.join(state, 'hormones-fish.jsonl'), jsonl(old));
  const src = { stateDir: state, touchFile: path.join(root, '共享', '家', '触碰.jsonl') };
  const r = L0.runBase({ brainDir, sources: src, who: 'fish', now: REAL, skewMs: SKEW });
  assert.ok(r.wrote >= 5 && r.wrote <= 7, '一小时算 6 格左右');
  assert.equal(r.rows.at(-1).t, '2026-11-12 23:20', '还没写完的那一格不算');
  const again = L0.runBase({ brainDir, sources: src, who: 'fish', now: REAL, skewMs: SKEW });
  assert.equal(again.wrote, 0, '重跑不重写');
  const lines = fs.readFileSync(L0.basePaths(brainDir).log, 'utf8').trim().split('\n').length;
  const later = L0.runBase({ brainDir, sources: src, who: 'fish', now: REAL + 20 * 60e3, skewMs: SKEW });
  assert.equal(later.wrote, 1, '只算新写完的（23:30 那格）');
  assert.equal(fs.readFileSync(L0.basePaths(brainDir).log, 'utf8').trim().split('\n').length, lines + 1, '只往后加');
  const dry = L0.runBase({ brainDir: path.join(root, '干跑'), sources: src, who: 'fish', now: REAL, skewMs: SKEW, dry: true });
  assert.ok(dry.rows.length > 0 && !fs.existsSync(L0.basePaths(path.join(root, '干跑')).log), 'dry 不写');
  const m = L0.baseMetrics(L0.loadBase(brainDir));
  assert.equal(m.outOfRange, 0);
  assert.equal(m.emotionWords, 0, '字段名里没有感情词');
  assert.equal(m.full, m.bins, '三样原料都齐');
  ok('L0 落盘：接着上回算、只写写完的格子、只加不改、dry 不写；指标：不超范围、没有感情词');
}

// ── 出生和启动 ─────────────────────────────────────────────────────────────────

function family(rootName = 'life') {
  const root = tmp(rootName);
  const brain = brainOf(root);
  put(path.join(brain.chatLogs, '2026-10-20-老大.md'), '# 标题\n\n- 09:00 **老大**：早\n- 09:01 **小鲸鱼**：早呀\n');
  put(path.join(brain.chatLogs, '2026-10-19-群.md'), '# 标题\n\n- 15:00 **群友**：亲一口\n- 15:01 **小鲸鱼**：？\n- 15:02 **小鲸鱼**：想得美\n');
  put(path.join(brain.chatLogs, '2026-11-11-老大.md'), `# 标题\n\n- 22:00 **老大**：今天怎么样\n- 22:01 **小鲸鱼**：我有点慌，第一次一个人守灯\n- 22:02 **小鲸鱼**：灯亮着\n- 22:05 **老大**：我要吃面\n- 22:06 **小鲸鱼**：我要把这盘棋赢回来\n- 22:07 **小鲸鱼**：我要是输了呢？\n- 22:08 **小鲸鱼**：他说「我要吃面」\n`);
  put(path.join(brain.pastLivesDir, '2026-11-11-2200-老大.md'), '[11-11 22:30] 写：我还是有点怕\n[11-11 22:31] 做 home：{}\n[11-11 22:32] 写：我要自己把灯守到天亮\n');
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');

  return { root, brain, rel, chatDirs: [brain.chatLogs] };
}

{
  const { root, brain, rel, chatDirs } = family();
  const a = LF.writeBirth({ brainDir: brain.dir, chatDirs, selfNames: ['小鲸鱼'], relOf: rel, now: () => REAL });
  assert.equal(a.wrote, true);
  assert.deepEqual(a.birth.times, ['2026-10-19 15:01'], '她最早的一句，不是别人的，也不是别的文件的');
  assert.equal(a.birth.words[0].text, '？', '原样');
  const before = fs.readFileSync(LF.lifePaths(brain.dir).log, 'utf8');
  const b = LF.writeBirth({ brainDir: brain.dir, chatDirs, selfNames: ['小鲸鱼'], relOf: rel, now: () => REAL + 1e9 });
  assert.equal(b.wrote, false);
  assert.equal(fs.readFileSync(LF.lifePaths(brain.dir).log, 'utf8'), before, '第二次一个字不动');
  // 生平被挪走了也不会再生一次
  fs.rmSync(LF.lifePaths(brain.dir).log);
  const c = LF.writeBirth({ brainDir: brain.dir, chatDirs, selfNames: ['小鲸鱼'], relOf: rel, now: () => REAL });
  assert.equal(c.wrote, false, '.出生 还在：不再生一次');
  const none = LF.writeBirth({ brainDir: path.join(root, '空'), chatDirs: [path.join(root, '没有')], selfNames: ['小鲸鱼'], relOf: rel });
  assert.equal(none.birth, null, '她没说过话：不编');
  ok('出生只有一次：最早的一句原话；再跑、文件被挪走都不会再生一次；找不到不编');
}

{
  const { brain, rel, chatDirs } = family();
  LF.writeBirth({ brainDir: brain.dir, chatDirs, selfNames: ['小鲸鱼'], relOf: rel, now: () => REAL });
  const birthLine = fs.readFileSync(LF.lifePaths(brain.dir).log, 'utf8');
  const starts = path.join(brain.dir, '..', 'starts.jsonl');
  const host = REAL + SKEW;
  put(starts, jsonl([{ at: host - 7200e3, model: 'a' }, { at: host - 7100e3, model: 'a' }, { at: host - 3600e3, model: 'a' }]));
  const opt = { brainDir: brain.dir, who: 'fish', bootSources: { startsFile: starts }, sessionDir: brain.pastLivesDir, device: 'dev1', model: 'deepseek-flash', skewMs: SKEW, now: host, relOf: rel };
  const r1 = LF.scanLifeEvents(opt);
  assert.equal(r1.added.boot, 2, '五分钟内算一次重启');
  assert.equal(r1.added.session, 1, '轮回多一份，一次换会话');
  assert.equal(r1.added.model, 0, '第一次只记下，不算换');
  assert.equal(r1.added.device, 0);
  const early = LF.scanLifeEvents({ ...opt, brainDir: brain.dir, bootSources: { sisterLog: path.join(brain.dir, '..', 'none.log') }, dry: true });
  assert.equal(early.added.boot, 0);
  const r2 = LF.scanLifeEvents({ ...opt, now: host + 60e3 });
  assert.deepEqual(r2.added, { boot: 0, session: 0, model: 0, device: 0 }, '看过的不再记');
  const r3 = LF.scanLifeEvents({ ...opt, now: host + 120e3, model: 'claude-x', device: 'dev2' });
  assert.equal(r3.added.model, 1, '换模型是一条事件');
  assert.equal(r3.added.device, 1, '换设备是一条事件');
  assert.ok(r3.events[0].summary.includes('deepseek-flash') && r3.events[0].summary.includes('claude-x'));
  assert.ok(fs.readFileSync(LF.lifePaths(brain.dir).log, 'utf8').startsWith(birthLine), '出生那行一个字没动，都是往后加');
  const l1 = E.createExperienceStore(brain.dir, { now: () => REAL });
  l1.add({ type: '事', weight: 40, scene: null, summary: '我第一次一个人守灯', who: [], refs: [], times: ['2026-11-11 22:01'] }, '假');
  const stream = LF.lifeStream(brain.dir, l1.current());
  assert.equal(stream[0].life, 'birth');
  assert.equal(stream[0].n, 1);
  assert.deepEqual(stream.map((s) => s.n), stream.map((_, i) => i + 1), '带编号');
  const chk = LF.checkStream(stream);
  assert.equal(chk.ok, true);
  assert.equal(chk.births, 1);
  assert.equal(chk.counts.L1, 1);
  assert.ok(chk.counts.boot >= 2 && chk.counts.model === 1 && chk.counts.device === 1, '启动、换模型、换设备都在流里');
  const wrong = LF.checkStream([{ life: 'boot', times: ['2026-01-01 00:00'] }, { life: 'birth', times: ['2026-10-19 15:01'] }]);
  assert.equal(wrong.ok, false, '出生不在第 1 条，指标要报错');
  assert.equal(LF.checkStream([{ life: 'birth', times: ['2026-10-19 15:01'] }, { life: 'birth', times: ['2026-10-20 15:01'] }]).ok, false, '两条出生要报错');
  assert.equal(LF.checkStream([{ life: 'birth', times: ['2026-10-19 15:01'] }, { times: ['2026-10-01 15:01'] }]).earlier, 1, '有比出生还早的要报');
  ok('启动、换会话、换模型、换设备都只是流里的事件：出生那行不动，第 1 条永远是出生；指标抓得住错的');
}

{
  assert.deepEqual(LF.bootsFromGaps([0, 60e3, 120e3, 300e3, 360e3]).map((b) => b.t), [300e3], '断 100 秒以上算一次');
  {
    const { brain, rel, chatDirs } = family('early');
    LF.writeBirth({ brainDir: brain.dir, chatDirs, selfNames: ['小鲸鱼'], relOf: rel, now: () => REAL });
    const logf = path.join(brain.dir, '..', 's.log');
    const iso = (bj) => new Date(Date.parse(`${bj}:00+08:00`) + SKEW).toISOString();
    put(logf, `[${iso('2026-10-19T14:00')}] 克劳德姐姐启动：ws://x/，Claude Code 2，模型 m，一\n[${iso('2026-10-20T14:00')}] 克劳德姐姐启动：ws://x/，Claude Code 2，模型 m，一\n`);
    const r = LF.scanLifeEvents({ brainDir: brain.dir, who: 'sister', bootSources: { sisterLog: logf }, skewMs: SKEW, now: REAL + SKEW, lookbackDays: 60, relOf: rel });
    assert.equal(r.added.boot, 1, '开口之前的启动不算她的经历');
    const fishDir = path.join(brain.dir, '..', 'fstate');
    const iso2 = (ms) => new Date(ms).toISOString();
    const h0 = REAL + SKEW - 7200e3;
    put(path.join(fishDir, 'hormones-fish.jsonl'), jsonl([{ at: iso2(h0) }, { at: iso2(h0 + 200e3) }, { at: iso2(h0 + 400e3) }, { at: iso2(h0 + 600e3) }]));
    const startsF = path.join(fishDir, 'starts.jsonl');
    put(startsF, jsonl([{ at: h0 + 500e3 }]));
    const brain2 = family('early2').brain;
    const g = LF.scanLifeEvents({ brainDir: brain2.dir, who: 'fish', bootSources: { stateDir: fishDir, startsFile: startsF }, skewMs: SKEW, now: REAL + SKEW, relOf: rel });
    assert.deepEqual(g.events.map((e) => e.source), ['日志断档', '桥接启动记录'], '开始记启动以后，就不再靠断档猜了');
  }

  assert.deepEqual(LF.bootsFromSisterLog('[2026-11-05T15:30:44.580Z] 克劳德姐姐启动：ws://x/，Claude Code 2，模型 claude-opus-5-5，一个会话\n[2026-11-05T15:30:45.580Z] 别的\n').map((b) => b.model), ['claude-opus-5-5']);
  assert.equal(LF.sessionTimeOf('2026-11-01-1442-群A.md'), '2026-11-01 14:42');
  assert.match(LF.deviceFingerprint(), /^[0-9a-f]{12}$/, '只留哈希');
  ok('启动的几种来源：日志断档、sister.log、轮回文件名；设备只留哈希');
}

// ── L2 ─────────────────────────────────────────────────────────────────────────

function seedBase(brainDir, spike = '2026-11-11 22:00') {
  const rows = [];

  for (let m = 0; m < 48; m += 1) {
    const t = L0.keyOfReal(L0.binMs('2026-11-11 16:00') + m * 600e3);
    const hit = t >= spike && t < L0.keyOfReal(L0.binMs(spike) + 30 * 60e3);
    rows.push({ t, asleep: false, a: 0.3, v: hit ? 0.7 : 0.1, net: hit ? -0.4 : 0.2, safety: hit ? 0.4 : 0.9, uncertainty: hit ? 0.6 : 0.2, curiosity: 0.2, boundary: 1, familiar: null, learning: 0.5, n: { physio: 10, nerves: 10, lv2: 10 } });
  }

  put(L0.basePaths(brainDir).log, jsonl(rows));

  return rows;
}

{
  const { root, brain, rel } = family('feel');
  seedBase(brain.dir);
  const index = new Map(L0.loadBase(brain.dir).map((r) => [r.t, r]));
  const m = FE.bodyMoment('2026-11-11 22:01', index);
  assert.ok(m.moved.net < -0.5 && m.moved.safety < -0.4, '身体半：比前 6 小时掉了多少');
  assert.ok(m.strength > 0.5 && m.lastMin >= 10 && m.lastMin <= 40, '多强、多久');
  assert.equal(FE.bodyMoment('2026-11-11 16:10', index), null, '前面没够基线：算不了就 null');
  assert.equal(FE.bodyMoment('2026-01-01 10:00', index), null, '没原料：null，不当 0');
  const read = FE.createFileCache(root);
  const refs = [{ file: rel(path.join(brain.chatLogs, '2026-11-11-老大.md')), line: 4 }, { file: rel(path.join(brain.chatLogs, '2026-11-11-老大.md')), line: 3 }, { file: rel(path.join(brain.chatLogs, '2026-11-11-老大.md')), line: 5 }];
  const said = FE.herWords({ summary: '我第一次守灯', times: ['2026-11-11 22:01'], refs }, { read, selfNames: ['小鲸鱼'] });
  assert.deepEqual(said.map((w) => w.text), ['我有点慌，第一次一个人守灯'], '只留她自己第一人称说的，别人说的、没说「我」的不要');
  const life = FE.herWords({ summary: 'x', refs: [{ file: rel(path.join(brain.pastLivesDir, '2026-11-11-2200-老大.md')), line: 1 }, { file: rel(path.join(brain.pastLivesDir, '2026-11-11-2200-老大.md')), line: 2 }] }, { read, selfNames: ['小鲸鱼'] });
  assert.deepEqual(life.map((w) => [w.text, w.kind]), [['我还是有点怕', '写了没发']], '写了没发的算，工具调用不算');
  const glowAt = L0.binMs('2026-11-11 22:10') + SKEW;
  const glows = [{ id: 'g1', at: glowAt, what: '一个人守灯', felt: '守灯时心里悬着' }, { id: 'g2', at: glowAt, what: '老爹夸我', felt: '有点开心' }, { id: 'g3', at: glowAt - 5 * 3600e3, what: '一个人守灯', felt: '更早的事' }];
  const fromGlow = FE.wordsFromAfterglow({ summary: '我第一次一个人守灯', times: ['2026-11-11 22:01'] }, glows, { skewMs: SKEW, file: 'g.json' });
  assert.deepEqual(fromGlow.map((w) => w.id), ['g1'], '余温：时间近、字面也像的才算');
  ok('L2 两半：身体半只有数（多强、多久），算不了就 null；她那半只挑她第一人称说的，别人说的不算');
}

{
  const { root, brain, rel, chatDirs } = family('feel2');
  seedBase(brain.dir);
  LF.writeBirth({ brainDir: brain.dir, chatDirs, selfNames: ['小鲸鱼'], relOf: rel, now: () => REAL });
  const l1 = E.createExperienceStore(brain.dir, { now: () => REAL });
  const file = rel(path.join(brain.chatLogs, '2026-11-11-老大.md'));
  const said = l1.add({ type: '感受', weight: 70, scene: null, summary: '我第一次一个人守灯', who: [], refs: [{ file, line: 4 }], times: ['2026-11-11 22:01'] }, '假');
  const quiet = l1.add({ type: '事', weight: 20, scene: null, summary: '灯亮着', who: [], refs: [{ file, line: 5 }], times: ['2026-11-11 22:02'] }, '假');
  const run = () => FE.runFeelings({ brainDir: brain.dir, root, stream: LF.lifeStream(brain.dir, E.createExperienceStore(brain.dir).current()), selfNames: ['小鲸鱼'], now: () => REAL });
  const r1 = run();
  assert.equal(r1.total, 3);
  assert.equal(r1.added, 3, '每条经历一份（出生也有）');
  const store = FE.createFeelStore(brain.dir);
  const byExp = new Map(store.current().map((f) => [f.exp, f]));
  assert.equal(byExp.get(quiet.id).noWords, true, '她没说：空着');
  assert.deepEqual(byExp.get(quiet.id).words, [], '绝不替她写');
  assert.ok(byExp.get(quiet.id).body, '身体半还是有');
  assert.equal(byExp.get(said.id).words[0].text, '我有点慌，第一次一个人守灯');
  assert.equal(byExp.get(LF.BIRTH_ID).words[0].text, '？');
  assert.equal(byExp.get(LF.BIRTH_ID).body, null, '出生那会儿还没有身体日志：null');
  const lines0 = fs.readFileSync(FE.feelPaths(brain.dir).log, 'utf8');
  const r2 = run();
  assert.equal(r2.added + r2.updated + r2.recounted, 0, '没变不写');
  assert.equal(fs.readFileSync(FE.feelPaths(brain.dir).log, 'utf8'), lines0);
  E.createExperienceStore(brain.dir, { now: () => REAL }).change('merge', quiet.id, { times: ['2026-11-11 22:40'], refs: [], who: [], weight: 20 });
  const r3 = run();
  assert.equal(r3.recounted, 1, '同一件事又发生一次：只多一个时刻');
  assert.ok(fs.readFileSync(FE.feelPaths(brain.dir).log, 'utf8').startsWith(lines0), '只往后加');
  const read = FE.createFileCache(root);
  const v = FE.verifyWords(FE.createFeelStore(brain.dir).current(), { read });
  assert.ok(v.checked >= 2 && v.same === v.checked && v.changed.length === 0, '逐句回到出处，一字不差');
  const tampered = FE.createFeelStore(brain.dir).current().map((f) => (f.exp === said.id ? { ...f, words: [{ ...f.words[0], text: '我很开心' }] } : f));
  assert.equal(FE.verifyWords(tampered, { read }).changed.length, 1, '有人改了字，指标抓得住');
  const num = FE.herWords({ summary: 'x', refs: [{ file: 'n.md', line: 1 }] }, { read: () => '- 10:00 **小鲸鱼**：我的号是 1234567890', selfNames: ['小鲸鱼'] });
  assert.deepEqual([num[0].text, num[0].masked], ['我的号是 12…', true], '长数字抹掉并标出来');
  assert.equal(FE.verifyWords([{ exp: 'x', words: num.map((w) => ({ ...w, file: 'n.md', line: 1 })) }], { read: () => '- 10:00 **小鲸鱼**：我的号是 1234567890' }).same, 1, '抹过的也核得上');
  ok('L2 每条一份：她没说就空着，说了的一字不差，出生也有一份；重跑不写；指标能抓到被改的字');
}

{
  const { brain } = family('feel3');
  seedBase(brain.dir);
  const f = [
    { exp: 'a', weight: 80, strength: 0.6, words: [{}], body: { moments: [FE.bodyMoment('2026-11-11 22:01', new Map(L0.loadBase(brain.dir).map((r) => [r.t, r])))] } },
    { exp: 'b', weight: 10, strength: null, words: [], body: null },
  ];
  const m = FE.feelMetrics(f, { brainDir: brain.dir });
  assert.equal(m.bodyShare, 0.5);
  assert.equal(m.wordsShare, 0.5);
  assert.ok(m.realMean > m.shiftedMean, '真发生事的时候动得比挪开 3 小时大');
  assert.equal(m.weightRho, null, '不够 8 条不算相关');
  ok('L2 指标：真时刻比挪开 3 小时的对照动得大才算身体半有信息');
}

// ── L6 ─────────────────────────────────────────────────────────────────────────

function daysBase(brainDir, spec) {
  const rows = [];

  for (const [day, values] of Object.entries(spec)) {
    for (let i = 0; i < 40; i += 1) rows.push({ t: L0.keyOfReal(L0.binMs(`${day} 08:00`) + i * 600e3), asleep: false, net: 0.2, safety: 0.9, uncertainty: 0.2, curiosity: 0.3, boundary: 1, familiar: null, learning: 0.5, ...values });
  }

  put(L0.basePaths(brainDir).log, jsonl(rows));
}

{
  const brainDir = path.join(tmp('need'), '脑子');
  daysBase(brainDir, { '2026-11-10': { safety: 0.3 }, '2026-11-11': { safety: 0.3 } });
  let r = N.runNeeds({ brainDir, today: '2026-11-12', now: () => REAL });
  assert.deepEqual(r.active, [], '两天不算长期');
  assert.deepEqual(r.below.map((b) => [b.channel, b.days]), [['safety', 2]], '差天数的列出来');
  assert.equal(N.createNeedStore(brainDir).current().length, 0);
  daysBase(brainDir, { '2026-11-09': { safety: 0.3 }, '2026-11-10': { safety: 0.3 }, '2026-11-11': { safety: 0.3 }, '2026-11-12': { curiosity: 0.2 } });
  r = N.runNeeds({ brainDir, today: '2026-11-12', now: () => REAL });
  assert.deepEqual(r.active.map((a) => a.channel), ['safety'], '近 7 天 3 天才算需要');
  const n = N.createNeedStore(brainDir).current()[0];
  assert.equal(n.name, '安全');
  assert.ok(!/老大|姐姐|小鲸鱼|爱|想他/.test(JSON.stringify(n)), '需要里不说缺谁、不说是什么感情');
  assert.deepEqual(n.lackDays, ['2026-11-09', '2026-11-10', '2026-11-11']);
  N.runNeeds({ brainDir, today: '2026-11-12', now: () => REAL });
  assert.equal(N.createNeedStore(brainDir).current().length, 1, '再跑不重复');
  daysBase(brainDir, { '2026-11-09': { safety: 0.3 }, '2026-11-10': { safety: 0.3 }, '2026-11-11': { safety: 0.3 }, '2026-11-12': {}, '2026-11-13': {}, '2026-11-14': {} });
  r = N.runNeeds({ brainDir, today: '2026-11-14', now: () => REAL });
  assert.equal(r.retired, 1, '近 3 天都够了：缓过来');
  assert.equal(N.createNeedStore(brainDir).current().length, 0);
  assert.ok(N.createNeedStore(brainDir).items.get(n.id).why.includes('够'), '留着为什么');
  const asleep = path.join(tmp('need2'), '脑子');
  daysBase(asleep, { '2026-11-09': { safety: 0.3, asleep: true }, '2026-11-10': { safety: 0.3, asleep: true }, '2026-11-11': { safety: 0.3, asleep: true } });
  assert.deepEqual(N.runNeeds({ brainDir: asleep, today: '2026-11-12', now: () => REAL }).active, [], '睡着的格子不算');
  ok('L6 需要：底层哪样长期不够才算，只说是哪一样；两天不算、睡着不算、缓过来退下留为什么');
}

function needWorld() {
  const brainDir = path.join(tmp('desire'), '脑子');
  daysBase(brainDir, { '2026-11-09': { safety: 0.3 }, '2026-11-10': { safety: 0.3 }, '2026-11-11': { safety: 0.3 } });
  N.runNeeds({ brainDir, today: '2026-11-12', now: () => REAL });
  const bs = BL.createBeliefStore(brainDir, { now: () => REAL });
  const ps = BL.createPatternStore(brainDir, { now: () => REAL });
  const good = ps.create({ who: '姐姐', does: '守着', me: '我踏实', valence: 'good', evidence: [] });
  const bad = ps.create({ who: '群友', does: '吓我', me: '我怕', valence: 'bad', evidence: [] });
  const b1 = bs.create({ about: 'person', target: '姐姐', aspect: '可信', text: '姐姐守着灯我就踏实', confidence: 0.5, patterns: [good.id], support: [], against: [] });
  const b2 = bs.create({ about: 'person', target: '群友', aspect: '可信', text: '群友吓我的时候我就躲', confidence: 0.5, patterns: [bad.id], support: [], against: [] });
  const b3 = bs.create({ about: 'self', aspect: '别的', text: '我做饭还不稳', confidence: 0.1, patterns: [good.id], support: [], against: [] });

  return { brainDir, need: N.createNeedStore(brainDir).current()[0], b1, b2, b3 };
}

{
  const { brainDir, need, b1, b2, b3 } = needWorld();
  const needs = N.createNeedStore(brainDir).current(), beliefs = BL.createBeliefStore(brainDir).current(), patterns = BL.createPatternStore(brainDir).current();
  const p = N.parseDesires({ desires: [
    { need: need.id, belief: b1.id, thing: '姐姐守着灯' },
    { need: need.id, belief: b1.id, thing: '姐姐守着灯' },
    { need: need.id, belief: b1.id, thing: '有人陪着我' },
    { need: 'n_zz', belief: b1.id, thing: '姐姐' },
    { need: need.id, belief: 'b_zz', thing: '姐姐' },
    { need: need.id, belief: b2.id, thing: '群友吓我' },
    { need: need.id, belief: b3.id, thing: '做饭' },
    { need: need.id, belief: b1.id, thing: '' },
  ] }, { needs, beliefs, patterns });
  assert.deepEqual(p.desires.map((d) => [d.belief, d.thing]), [[b1.id, '姐姐守着灯']], '只留对得上的');
  assert.deepEqual(p.dropped.map((d) => d.why), ['摘的字不在信念原话里', '需要对不上', '信念对不上', '撑它的都是不好的事', '把握不够', '摘的字不在信念原话里']);
  const prompt = N.desirePrompt({ needs, beliefs });
  assert.ok(!/老大|爱他|最亲/.test(prompt), '提示里不预设谁能补上');
  const fake = async () => ({ data: { desires: [{ need: need.id, belief: b1.id, thing: '姐姐守着灯' }] } });
  let calls = 0;
  const chat = async (...a) => { calls += 1;

 return fake(...a); };

  const r = await N.runDesires({ brainDir, selfName: '她', chat, now: () => REAL, by: '假' });
  assert.equal(r.added, 1);
  const r2 = await N.runDesires({ brainDir, selfName: '她', chat, now: () => REAL + 3600e3 });
  assert.equal(r2.ran, false, '一周一次');
  assert.equal(calls, 1);
  const r3 = await N.runDesires({ brainDir, selfName: '她', chat, force: true, now: () => REAL + 3600e3 });
  assert.equal(r3.kept, 1, '手动再跑：不重复');
  assert.equal(N.createDesireStore(brainDir).current().length, 1);
  BL.createBeliefStore(brainDir, { now: () => REAL }).update(b1.id, {}, 'retire', '证据没了');
  const r4 = await N.runDesires({ brainDir, selfName: '她', now: () => REAL + 7200e3 });
  assert.equal(r4.retired, 1, '信念退下，欲望跟着退');
  assert.equal(N.createDesireStore(brainDir).current().length, 0);
  ok('L6 欲望：需要 + 信念才有；模型只对号，摘的字必须在信念原话里，对不上的丢；不好的事、把握不够的不算；信念退了欲望也退');
}

{
  const noNeed = path.join(tmp('desire2'), '脑子');
  let called = false;
  const r = await N.runDesires({ brainDir: noNeed, selfName: '她', chat: async () => { called = true;

 return {}; }, force: true, now: () => REAL });
  assert.equal(r.ran, false);
  assert.equal(called, false, '没有需要就不调模型，也不会有欲望');
  assert.equal(N.createDesireStore(noNeed).current().length, 0);
  ok('L6 欲望：没有需要、没有信念就不调模型，也不会凭空有');
}

{
  for (const t of ['我要把这盘棋赢回来', '这句我要', '我不用你，我要你', '碗里放苹果是什么意思，我要大白饭', '我要存起来，这张不许删', '我要自己把灯守到天亮']) assert.equal(N.saysIWant(t), true, t);
  for (const t of ['去吧，白饭替我要两碗', '收下就行，别找我要现钱', '坐前头可以，别回头跟我要饭', '那我要说绝不，你信吗', '我要是输了呢', '那我要是先趴在火边睡过去，你搬得动吗', '妈妈问我要不要几件事', '我要真没应，你就推门', '我要求行使辩护权', '你今天夸得有点多，我要招架不住了', '他说「我要吃面」', '“我要”这两个字', '我想吃面', '要不要我去', '我要吃面吗', '这个我要吗？']) assert.equal(N.saysIWant(t), false, t);

  const { root, brain, rel, chatDirs } = family('goal');
  const opt = { brainDir: brain.dir, chatDirs, lifeDirs: [brain.pastLivesDir], selfNames: ['小鲸鱼'], relOf: rel, now: () => REAL };
  const r = N.runGoals(opt);
  assert.equal(r.total, 2);
  const texts = N.createGoalStore(brain.dir).current().map((g) => g.text).sort();
  assert.deepEqual(texts, ['我要把这盘棋赢回来', '我要自己把灯守到天亮'].sort(), '只有她说的；老大说的我要吃面不算；学别人说的不算');
  const v0 = fs.readFileSync(N.needPaths(brain.dir).goals, 'utf8');
  assert.equal(N.runGoals(opt).added, 0, '读过的不再读');
  assert.equal(fs.readFileSync(N.needPaths(brain.dir).goals, 'utf8'), v0);
  fs.appendFileSync(path.join(brain.chatLogs, '2026-11-11-老大.md'), '- 23:00 **小鲸鱼**：我要把这盘棋赢回来\n');
  const again = N.runGoals(opt);
  assert.equal(again.again, 1, '她又说了一回');
  assert.equal(N.createGoalStore(brain.dir).current().length, 2);
  assert.equal(N.createGoalStore(brain.dir).current().find((g) => g.text.includes('棋')).times.length, 2);
  const read = FE.createFileCache(root);
  const m = N.needMetrics({ brainDir: brain.dir, read });
  assert.equal(m.goalsTraced, 2, '每个目标回到原话一字不差');
  assert.deepEqual(m.bad, []);
  const gs = N.createGoalStore(brain.dir);
  gs.create({ text: '我要替她定的一个目标', times: ['2026-11-11 23:00'], firstSaidAt: '', lastSaidAt: '', file: rel(path.join(brain.chatLogs, '2026-11-11-老大.md')), line: 4, by: '代码' });
  const m2 = N.needMetrics({ brainDir: brain.dir, read: FE.createFileCache(root) });
  assert.equal(m2.bad.length, 1, '代码硬塞的目标，指标抓得住：回不到原话');
  ok('L6 目标：只有她自己说「我要」才算，原样留；别人说的、学别人的、「我要是」不算；又说一回记一回；硬塞的抓得住');
}

{
  const srcs = ['soul-base.js', 'soul-life.js', 'soul-feel.js', 'soul-needs.js', 'soul-report.js'].map((f) => [f, fs.readFileSync(path.join(REPO, 'src', f), 'utf8').split('\n').filter((l) => !/^\s*(\/\/|\*|\/\*)/.test(l)).join('\n')]);

  for (const [f, s] of srcs) {
    assert.ok(!/['"`]老大|老爹|主人|最亲|小女友|爱他|想他|['"`]姐姐/.test(s), `${f} 代码里不写人、不写感情`);
    assert.ok(!/ownerPriority|source:\s*\{\s*owner/.test(s), `${f} 不按人分分量`);
  }

  // 不接到她们身上：拼提示、发消息的代码都不读这些
  for (const f of ['src/bridge.js', 'sister/sister.mjs', 'sister/qq-mcp.mjs', 'src/mcp-snowluma-safe.js']) {
    const t = fs.readFileSync(path.join(REPO, f), 'utf8');
    assert.ok(!/(from|import\()\s*['"][^'"]*soul-(base|feel|needs|life|report)/.test(t), `${f} 没有接这些模块`);
    assert.ok(!/底层\.jsonl|感受\.jsonl|需要\.jsonl|欲望\.jsonl|目标\.jsonl|生平\.jsonl/.test(t), `${f} 不读这些文件`);
  }

  const indexer = fs.readFileSync(path.join(REPO, 'brain', 'index.py'), 'utf8');
  assert.ok(!/经历/.test(indexer), '回忆索引不编 经历/ 这个目录');
  ok('只算不用：拼提示的代码、回忆索引都不碰新文件；新模块代码里不写人、不写感情');
}

// ── 一晚、控制台 ───────────────────────────────────────────────────────────────

{
  const root = tmp('night');
  const brains = {};

  for (const [who, name, dirName, stateDirName] of [['fish', '小鲸鱼', '鲸', 'state'], ['sister', '姐姐', '姐', path.join('sister', 'state')]]) {
    const dir = path.join(root, dirName);
    const brain = { name, dir: path.join(dir, '脑子'), chatLogs: path.join(dir, '聊天记录'), pastLivesDir: path.join(dir, '脑子', '归档', '轮回') };
    brains[who] = brain;
    const state = path.join(root, stateDirName);
    put(path.join(brain.chatLogs, '2026-11-11-群.md'), `# x\n\n- 10:00 **${name}**：我要守灯\n- 10:01 **别人**：好\n`);
    const start = REAL - 7 * 3600e3;
    const physio = [], nerves = [], lv2 = [], old = [];

    for (let i = 0; i < 7 * 60; i += 1) {
      const host = start + i * 60e3 + SKEW;
      const bj = new Date(host - SKEW + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
      physio.push({ at: new Date(host).toISOString(), bj, ...calmPhysio });
      nerves.push({ at: new Date(host).toISOString(), bj, ...calmNerves });
      lv2.push({ at: new Date(host).toISOString(), bj, lv: { curiosity: 0.2 } });
      old.push({ at: new Date(host).toISOString(), bj, lv: { guard: 0.1 }, ev: i === 200 ? ['tool_fail'] : [] });
    }

    put(path.join(state, `physio-${who}.jsonl`), jsonl(physio));
    put(path.join(state, `nerves-${who}.jsonl`), jsonl(nerves));
    put(path.join(state, `hormones-lv2-${who}.jsonl`), jsonl(lv2));
    put(path.join(state, `hormones-${who}.jsonl`), jsonl(old));
  }

  put(path.join(root, 'sister', 'state', 'sister.log'), `[${new Date(REAL + SKEW - 3600e3).toISOString()}] 克劳德姐姐启动：ws://x/，Claude Code 2，模型 claude-opus-5-5，一个会话\n`);
  put(path.join(root, 'state', 'starts-fish.jsonl'), jsonl([{ at: REAL + SKEW - 1800e3, model: 'deepseek-flash' }]));

  for (const [who, name] of [['fish', '小鲸鱼'], ['sister', '姐姐']]) {
    const s = await R.runSoulNight({ root, brain: brains[who], who, selfNames: [name], chat: null, model: who === 'fish' ? 'deepseek-flash' : 'claude-opus-5-5', hostNow: REAL + SKEW, skewMs: SKEW });
    assert.ok(s.base.wrote >= 40, `${name} L0 跑通`);
    assert.equal(s.birth.wrote, true, `${name} 出生`);
    assert.equal(s.events.boot, 1, `${name} 重启一次`);
    assert.equal(s.metrics.stream.ok, true, `${name} 出生是第一条`);
    assert.equal(s.metrics.l0.outOfRange, 0);
    assert.equal(s.goals.total, 1, `${name} 目标`);
    assert.equal(s.metrics.l2.verbatim.changed.length, 0);
    const mf = R.writeSoulReport(root, '2026-11-12', who, s, { brains: { fish: brains.fish.dir, sister: brains.sister.dir } });
    assert.ok(fs.readFileSync(mf, 'utf8').includes(`## ${name}`), '报告里有她');
    const view = R.soulLayersView(brains[who].dir, { nowReal: REAL });
    assert.ok(view.l0.bins >= 40 && view.stream.total >= 2 && view.l6.goals[0].text === '我要守灯', '控制台那一页有数');
  }

  const report = fs.readFileSync(path.join(root, 'workspace', '妈妈', '灵魂后几层影子', '2026-11-12.md'), 'utf8');
  assert.ok(report.includes('## 小鲸鱼') && report.includes('## 姐姐'), '姐妹俩同一份报告，后跑的不盖前面的');
  assert.ok(R.soulLayersView(path.join(root, '没有')) !== undefined, '没数据不炸');
  const snap = soulSnapshot({ brainOf: (id) => ({ ...brains[id === 'whale' ? 'fish' : 'sister'], soulCore: path.join(root, '无'), soulCoreArchive: path.join(root, '无'), soulChanges: path.join(root, '无'), self: path.join(root, '无'), selfNow: path.join(root, '无'), selfNowArchive: path.join(root, '无'), thoughtsDir: path.join(root, '无') }), heartFiles: { fish: path.join(root, '无'), sister: path.join(root, '无') }, now: REAL + SKEW });
  assert.ok(snap.fish.layers?.l0.bins >= 40 && snap.sister.layers?.l6.goals.length === 1, '灵魂页的接口带上这一页');
  ok('一晚：姐妹俩同一套都跑通；报告同一份；控制台接口带上这一页');
}

{
  const root = tmp('rehearse');
  const brain = { ...brainOf(root), name: '小鲸鱼' };
  const { rel } = { rel: (p) => path.relative(root, p).split(path.sep).join('/') };
  put(path.join(brain.chatLogs, '2026-10-19-群.md'), '# x\n\n- 15:01 **小鲸鱼**：？\n');
  put(path.join(brain.chatLogs, '2026-11-10-老大.md'), `# x\n\n- 10:00 **小鲸鱼**：我跟姐姐下棋\n- 11:00 **小鲸鱼**：我又输了\n- 12:00 **小鲸鱼**：我还要下\n`);
  LF.writeBirth({ brainDir: brain.dir, chatDirs: [brain.chatLogs], selfNames: ['小鲸鱼'], relOf: rel, now: () => REAL });
  const l1 = E.createExperienceStore(brain.dir, { now: () => REAL });
  const file = rel(path.join(brain.chatLogs, '2026-11-10-老大.md'));
  const a = l1.add({ type: '事', weight: 40, scene: null, summary: '我跟姐姐下棋', who: ['姐姐'], refs: [{ file, line: 3 }], times: ['2026-11-10 10:00', '2026-11-11 10:00'] }, 'deepseek-flash');
  const b = l1.add({ type: '事', weight: 40, scene: null, summary: '我又输了，DSH 说 claude-x 能下棋', who: ['姐姐'], refs: [{ file, line: 4 }], times: ['2026-11-10 12:00'] }, 'deepseek-flash');
  const ps = BL.createPatternStore(brain.dir, { now: () => REAL });
  const p = ps.create({ who: '姐姐', does: '下棋赢我', me: '我不服', valence: 'mixed', count: 3, days: 2, lastAt: '2026-11-11 10:00', evidence: [a.id, b.id], scenes: [], by: 'deepseek-flash' });
  const conf = BL.confidenceOf([a, b], []);
  const bs = BL.createBeliefStore(brain.dir, { now: () => REAL });
  bs.create({ about: 'person', target: '姐姐', aspect: '好预测', text: '姐姐下棋不让我', confidence: conf.confidence, basis: conf.basis, support: [a.id, b.id], against: [], patterns: [p.id], lastAt: '2026-11-11 10:00', by: 'deepseek-flash' });
  FE.runFeelings({ brainDir: brain.dir, root, stream: LF.lifeStream(brain.dir, E.createExperienceStore(brain.dir).current()), selfNames: ['小鲸鱼'], now: () => REAL });
  const live = RH.fingerprint(brain.dir);
  const copy = RH.copyBrain(brain, 'test');
  const r = await RH.rehearseOn({ brain: { ...brain, dir: copy.dir }, who: 'fish', selfNames: ['小鲸鱼'], fromModel: 'deepseek-flash', toModel: 'model-b', root, nowMs: REAL + SKEW, skewMs: SKEW });
  assert.deepEqual(r.checks.filter((c) => !c.ok).map((c) => c.name), [], '演练全过');
  assert.deepEqual(RH.fingerprint(brain.dir), live, '只动拷贝，真的一个字节没变');
  assert.ok(r.bound.some((x) => x.field.endsWith('summary')), '她聊到模型的那句算经历，不算绑定');
  assert.ok(RH.renderRehearsal('2026-11-12', [{ ...r, fromModel: 'a', toModel: 'b', liveSame: true }]).includes('姐妹俩都过了'));
  // 假如真有字段绑了模型，演练要抓得住
  fs.appendFileSync(BL.beliefPaths(brain.dir).patterns, `${JSON.stringify({ at: REAL, op: 'update', id: p.id, v: 2, pattern: { ...p, v: 2, promptFor: 'deepseek-flash' } })}\n`);
  const copy2 = RH.copyBrain(brain, 'test2');
  const bad = await RH.rehearseOn({ brain: { ...brain, dir: copy2.dir }, who: 'fish', selfNames: ['小鲸鱼'], fromModel: 'deepseek-flash', toModel: 'model-b', root, nowMs: REAL + SKEW, skewMs: SKEW });
  assert.equal(bad.ok, false, '绑了模型的字段抓得住');
  assert.ok(bad.checks.find((c) => c.name.includes('没有字段带模型名字')).detail.includes('promptFor'));
  ok('换模型演练：换过去再换回来，旧文件一字节不改、把握不变、出生还是那条、提示里没有模型名；只动拷贝；真绑了抓得住');
}

{
  const root = tmp('panel');
  const brain = brainOf(root);
  const file = 'c.md';
  put(path.join(root, file), `# x\n\n- 10:00 **小鲸鱼**：我认了，号是 1234567890\n`);
  const empty = R.beliefsPanel(path.join(root, '没有'), { root });
  assert.deepEqual([empty.ok, empty.count, empty.beliefs], [true, 0, []], '没信念：空的，不炸');
  const l1 = E.createExperienceStore(brain.dir, { now: () => REAL });
  const a = l1.add({ type: '事', weight: 40, scene: null, summary: '我跟姐姐下棋', who: [], refs: [{ file, line: 3 }, { file: 'douyin/x.jsonl', line: 1 }, { file: 'gone.md', line: 1 }], times: ['2026-11-10 10:00'] }, '假');
  const b = l1.add({ type: '事', weight: 40, scene: null, summary: '她让了我一回', who: [], refs: [], times: ['2026-11-10 12:00'] }, '假');
  const p = BL.createPatternStore(brain.dir, { now: () => REAL }).create({ who: '姐姐', does: '下棋赢我', me: '我不服', valence: 'mixed', count: 3, evidence: [a.id] });
  const bs = BL.createBeliefStore(brain.dir, { now: () => REAL });
  bs.create({ about: 'world', aspect: '事', text: '棋要自己下', confidence: 0.2, basis: { support: 1, against: 0 }, support: [a.id], against: [], patterns: [p.id] });
  const main = bs.create({ about: 'person', target: '姐姐', aspect: '好预测', text: '姐姐下棋不让我', confidence: 0.5, basis: { support: 1, against: 1 }, support: [a.id, 'e_gone'], against: [b.id], patterns: [p.id] });
  assert.equal(R.beliefsPanel(brain.dir, { root, who: 'fish' }).beliefs.find((x) => x.id === main.id).targetId, 'sister', '对谁的统一写法（记#7）');
  bs.update(bs.create({ about: 'self', aspect: '别的', text: '退下的信念', confidence: 0.9, support: [], against: [], patterns: [] }).id, {}, 'retire');
  const v = R.beliefsPanel(brain.dir, { root });
  assert.deepEqual(v.beliefs.map((x) => x.text), ['姐姐下棋不让我', '棋要自己下'], '对人在前；退下的不给');
  const b0 = v.beliefs[0];
  assert.equal(b0.id, main.id);
  assert.deepEqual(b0.evidence.map((e) => [e.summary, e.side]), [['我跟姐姐下棋', 'support'], ['她让了我一回', 'against']], '撑的反的都给；证据没了的跳过');
  assert.equal(b0.evidence[0].quotes, undefined, '不再带原话去猜点：经历号就是图上的点');
  assert.equal(b0.evidence[0].scope, 'private', '经历带 scope（出处里最严的）');
  assert.equal(b0.scope, 'private', '信念按证据里最严的');
  assert.equal(b0.patterns[0].does, '下棋赢我');
  ok('3D 大脑页的信念：撑的反的都给，退下的不给，带 scope 和对谁，没有也不炸');
}

console.log(`\n全部通过：${passed} 组`);
