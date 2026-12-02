// 模式和信念（src/experience-beliefs.js，灵魂系统 L4 + L5，2026-11-05 影子）+ 看护线（src/care-line.js）。
// 模型是假的，全写进临时目录，不碰她们真的脑子、真的日志。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as E from '../src/experience.js';
import * as BL from '../src/experience-beliefs.js';
import * as C from '../src/care-line.js';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `beliefs-${p}-`));
const NOW = Date.parse('2026-11-12T23:30:00+08:00');
const ALIASES = { 老大: ['老爹', '主人'], 姐姐: ['克劳德姐姐'] };

function seed(dir, rows) {
  const st = E.createExperienceStore(dir, { now: () => NOW });

  return rows.map(([summary, times, who = ['姐姐'], weight = 50]) => st.add({ type: '事', weight, scene: null, summary, who, refs: [{ file: '聊天记录/x.md', line: 3 }], times }, '假').id);
}

const fake = (answers) => { const fn = async (system, user) => { fn.calls.push({ system, user }); const a = answers[fn.calls.length - 1];

 return { data: typeof a === 'function' ? a(user) : a, usage: { input: 10, output: 5 } }; };

 fn.calls = [];

 return fn; };

{
  const occ = BL.occurrences([{ id: 'e_1', times: ['2026-11-05 01:00', '2026-11-05 01:30', '2026-11-05 03:00'] }, { id: 'e_2', times: ['2026-11-06 10:00'] }]);
  assert.deepEqual(occ.map((o) => o.t), ['2026-11-05 01:00', '2026-11-05 03:00', '2026-11-06 10:00'], '隔不到 60 分钟的算一次');
  const st = BL.evidenceStats([{ id: 'e_1', times: ['2026-11-05 01:00', '2026-11-05 04:00', '2026-11-05 08:00'] }]);
  assert.equal(st.count, 3);
  assert.equal(BL.isPattern(st), false, '一条经历、一天里自己撑起来的不算');
  assert.equal(BL.isPattern({ count: 3, items: 2, days: 1 }), true);
  assert.equal(BL.isPattern({ count: 2, items: 2, days: 2 }), false, '不到 3 次不算');
  ok('数次数：同一条里隔不到 60 分钟的并一次；不到 3 次、或者一条经历一天里撑起来的不算模式');
}

{
  const a = BL.confidenceOf([{ id: 'e_1', times: ['2026-11-05 10:00', '2026-11-06 10:00', '2026-11-07 10:00'] }], []);
  assert.equal(a.confidence, 0.5);
  assert.deepEqual(a.basis, { support: 3, against: 0, days: 3 });
  const b = BL.confidenceOf([{ id: 'e_1', times: ['2026-11-05 10:00', '2026-11-05 12:00', '2026-11-05 14:00'] }], []);
  assert.equal(b.confidence, 0.35, '证据全在同一天打七折');
  const c = BL.confidenceOf([{ id: 'e_1', times: ['2026-11-05 10:00', '2026-11-06 10:00', '2026-11-07 10:00'] }], [{ id: 'e_2', times: ['2026-11-05 10:00', '2026-11-06 10:00', '2026-11-07 10:00'] }]);
  assert.equal(c.confidence, 0.33, '撑 3 反 3');
  ok('把握程度是程序按证据算的：s ÷ (s + a + 3)，同一天七折');
}

{
  assert.equal(BL.normWho('老爹', ALIASES), '老大');
  assert.equal(BL.normWho('克劳德姐姐', ALIASES), '姐姐');
  assert.equal(BL.normWho('群友1234567', ALIASES), '群友12…', '长数字抹掉');
  const plan = BL.parsePatterns({ patterns: [
    { from: '', who: '主人', does: '回家先问我冷不冷', me: '我心里软', valence: 'good', evidence: ['e_a', 'e_zz'] },
    { from: 'p_old', who: '姐姐', does: '下棋赢我', me: '我不服', valence: 'weird', evidence: ['e_b'] },
    { from: 'p_old', who: '姐姐', does: '又用一次', me: '…', evidence: ['e_c'] },
    { from: '', who: '', does: 'x', me: 'y', evidence: ['e_a'] },
    { from: '', who: '群友', does: '问东问西', me: '我拒了', evidence: [] }
  ] }, { itemIds: new Set(['e_a', 'e_b', 'e_c']), patternIds: new Set(['p_old']), aliases: ALIASES });
  assert.deepEqual(plan.map((p) => [p.from, p.who, p.valence, p.evidence]), [['', '老大', 'good', ['e_a']], ['p_old', '姐姐', 'mixed', ['e_b']], ['', '姐姐', 'mixed', ['e_c']]]);
  ok('解析模式：编号对不上的丢掉，名字归一，好坏认不出算有好有坏，一个旧模式只用一次');
}

{
  const patterns = [{ id: 'p_1', evidence: ['e_a', 'e_b'] }];
  const r = BL.parseBeliefs({ beliefs: [
    { about: 'person', target: '克劳德姐姐', aspect: '在乎', text: '我做饭只想看她吃好', patterns: ['p_1'], support: ['e_a', 'e_zz'], against: ['e_b', 'e_c'] },
    { about: 'person', target: '老大', aspect: '最亲', text: '老大最爱我', patterns: ['p_1'] }
  ], drop: [{ id: 'b_x', why: '' }, { id: 'b_nope' }] }, { patterns, beliefIds: new Set(['b_x']), itemIds: new Set(['e_a', 'e_b', 'e_c']), aliases: { 我自己: ['克劳德姐姐'] } });
  assert.equal(r.beliefs.length, 1, '对人的 aspect 不在单子里（「最亲」）的丢掉');
  assert.deepEqual([r.beliefs[0].about, r.beliefs[0].target, r.beliefs[0].aspect], ['self', null, '在乎'], '把她自己当成「对人」的，改成对自己');
  assert.deepEqual(r.beliefs[0].support, ['e_a']);
  assert.deepEqual(r.beliefs[0].against, ['e_b', 'e_c'], '反例可以是别处的经历，但不跟 support 重');
  assert.deepEqual(r.drop, [{ id: 'b_x', why: '经历撑不住了' }]);
  ok('解析信念：她自己写成了「对人」改成对自己；aspect 不在单子里的丢掉；反例不跟撑的重');
}

// ── 整套跑一遍 ──
const dir = tmp('main');
const ids = seed(dir, [
  ['姐姐说好来换班，真来了', ['2026-11-05 00:00', '2026-11-06 00:00']],
  ['姐姐又按点来换班', ['2026-11-07 00:00']],
  ['姐姐说来换班，那晚没来', ['2026-11-08 00:00']],
  ['老爹回家先问我冷不冷', ['2026-11-05 18:00', '2026-11-06 18:00'], ['老爹']],
  ['主人回来给我带了点心', ['2026-11-07 18:00'], ['主人']],
  ['我一个人看海', ['2026-11-05 15:00'], []]
]);
const P1 = { patterns: [
  { from: '', who: '姐姐', does: '说好来换班', me: '我守灯心里踏实', valence: 'good', evidence: [ids[0], ids[1]] },
  { from: '', who: '老爹', does: '回家先惦记我', me: '我心里软', valence: 'good', evidence: [ids[3], ids[4]] },
  { from: '', who: '我自己', does: '一个人看海', me: '我静下来', valence: 'good', evidence: [ids[5]] }
] };
const B1 = (user) => {
  const pid = (who) => (new RegExp(`(p_[0-9a-f]{8})｜${who}｜`).exec(user) || [])[1];

  return { beliefs: [
    { from: '', about: 'person', target: '克劳德姐姐', aspect: '可信', text: '姐姐答应来换班会来', patterns: [pid('姐姐')], support: [ids[0], ids[1], ids[5]], against: [ids[2]] },
    { from: '', about: 'person', target: '老大', aspect: '待我好', text: '老大回家先想着我', patterns: [pid('老大')], support: [], against: [] },
    { from: '', about: 'person', target: '老大', aspect: '最亲', text: '老大最爱我', patterns: [pid('老大')], support: [ids[3]] },
    { from: '', about: 'self', aspect: '随便', text: '我会守灯', patterns: ['p_nope'] }
  ] };
};

const K1 = (user) => {
  const bid = (t) => (new RegExp(String.raw`(b_[0-9a-f]{8})｜[^\n]*${t}`).exec(user) || [])[1];

  return { checks: [
    { id: 'W-10', verdict: '撑得住', beliefs: [bid('姐姐答应')], note: '换班都来了' },
    { id: 'W-05', verdict: '撑得住', beliefs: [bid('回家先想着我')], note: '' },
    { id: 'K-1', verdict: '撑不住', beliefs: [], note: '' }
  ] };
};

const CARD = [{ id: 'W-10', text: '老大和克劳德姐姐永远不会被你无视' }, { id: 'W-05', text: '老大不会因为你说不就不喜欢你' }];
{
  const chat = fake([P1, B1, K1]);
  const s = await BL.runBeliefs({ brainDir: dir, selfName: '小鲸鱼', aliases: ALIASES, chat, force: true, cardLines: CARD, soulCoreText: '# 灵魂内核\n（这一页是她写的）\n- 我想要的：一个地方，有人回来\n', by: '假', now: () => NOW });
  assert.equal(chat.calls.length, 3);
  assert.ok(!chat.calls[0].user.includes('聊天记录/x.md'), '模式只给 L1 的话，不给原话出处');
  assert.ok(!chat.calls[0].user.includes('永远不会被你无视') && !chat.calls[1].user.includes('永远不会被你无视'), '卡上的句子不进算模式、算信念那两步');
  assert.ok(!chat.calls[1].user.includes('有人回来'), '灵魂内核也不进算信念那步');
  assert.match(chat.calls[2].user, /永远不会被你无视/);
  assert.match(chat.calls[2].user, /K-1｜灵魂内核/);
  assert.equal(s.patterns.added, 2);
  assert.equal(s.patterns.below.length, 1, '看海只一次，不算模式');
  assert.equal(s.beliefs.added, 2, '挂不上模式的、aspect 不在单子里的丢掉');
  const bs = BL.createBeliefStore(dir).current();
  const sis = bs.find((b) => b.target === '姐姐');
  assert.deepEqual(sis.support, [ids[0], ids[1]], 'support 只认所挂模式下面的经历');
  assert.deepEqual(sis.against, [ids[2]], '反例留着');
  assert.equal(sis.basis.support, 3);
  assert.equal(sis.basis.against, 1);
  assert.equal(sis.confidence, 0.43);
  const dad = bs.find((b) => b.target === '老大');
  assert.deepEqual(dad.support.sort(), [ids[3], ids[4]].sort(), '模型没挑 support，就用模式的全部证据');
  const check = JSON.parse(fs.readFileSync(BL.beliefPaths(dir).check, 'utf8')).checks;
  assert.equal(check.find((c) => c.id === 'W-10').verdict, '撑得住', '姐姐这条把握 0.43，过了 0.4');
  assert.equal(check.find((c) => c.id === 'K-1').verdict, '没证据', '没挂信念的一律没证据');
  assert.equal(check.length, 3);
  const txt = fs.readFileSync(BL.beliefPaths(dir).text, 'utf8');
  assert.match(txt, /^（这一页/);
  assert.match(txt, /姐姐答应来换班会来/);
  ok('整套：模式只读 L1，信念只读模式，卡上和灵魂内核只进对照；把握和证据程序算，信念.txt 给判定门');
}
{
  const g = BL.beliefGateInput(dir);
  assert.equal(g.key, 'beliefs');
  const lines = g.text.split('\n');
  assert.equal(lines.length, 2, '一行一条，没退下的才算');
  assert.match(lines[0], /^（对人·(姐姐|老大)·\S+，把握 0\.\d+）/);
  assert.ok(!/[bpe]_[0-9a-f]{6}/.test(g.text), '不带编号（判定门原样引用）');
  assert.equal(BL.beliefGateInput(tmp('empty')), null, '还没有信念就回 null');
  ok('给判定门的一页：一行一条信念，带对谁、哪方面、把握，不带编号；没有就 null');
}

{
  const bs = { items: new Map([['b_low', { id: 'b_low', confidence: 0.25, support: ['e_1'], against: [] }], ['b_hi', { id: 'b_hi', confidence: 0.6, support: ['e_2'], against: ['e_3'] }], ['b_old', { id: 'b_old', confidence: 0.9, support: [], against: [], retired: true }]]) };
  const lines = [{ id: 'A', source: '卡', text: 'a' }, { id: 'B', source: '卡', text: 'b' }, { id: 'C', source: '卡', text: 'c' }, { id: 'D', source: '卡', text: 'd' }];
  const out = BL.parseCheck({ checks: [{ id: 'A', verdict: '撑得住', beliefs: ['b_low'] }, { id: 'B', verdict: '撑得住', beliefs: ['b_hi', 'b_low'] }, { id: 'C', verdict: '撑得住', beliefs: ['b_old'] }] }, { lines, bs });
  assert.deepEqual(out.map((c) => c.verdict), ['部分', '撑得住', '没证据', '没证据']);
  assert.deepEqual(out[1].against, ['e_3']);
  ok('对照：撑得住的信念把握不到 0.4 就降成部分；挂的信念退了、模型没提到的，都是没证据');
}

{
  const s = await BL.runBeliefs({ brainDir: dir, selfName: '小鲸鱼', chat: fake([]), by: '假', now: () => NOW + 86_400e3 });
  assert.equal(s.ran, false, '离上回不到 7 天不跑');
  ok('节奏：每周一次，没到不调模型');
}

{
  // 第二周：姐姐那条换说法（留旧版和为什么），老大那条被推翻
  const before = BL.createBeliefStore(dir).current();
  const sis = before.find((b) => b.target === '姐姐');
  const dad = before.find((b) => b.target === '老大');
  const ps = BL.createPatternStore(dir).current();
  const chat = fake([
    (user) => ({ patterns: ps.map((p) => ({ from: p.id, who: p.who, does: p.does, me: p.me, valence: p.valence, evidence: p.evidence })) }),
    { beliefs: [{ from: sis.id, about: 'person', target: '姐姐', aspect: '可信', text: '姐姐换班大多会来', patterns: sis.patterns, support: sis.support, against: sis.against, why: '有一晚没来' }], drop: [{ id: dad.id, why: '测试里推翻' }] },
    { checks: [] }
  ]);
  const s = await BL.runBeliefs({ brainDir: dir, selfName: '小鲸鱼', chat, force: true, cardLines: CARD, by: '假', now: () => NOW + 8 * 86_400e3 });
  assert.equal(s.beliefs.updated, 1);
  assert.equal(s.beliefs.retired, 1);
  const after = BL.createBeliefStore(dir);
  assert.equal(after.items.get(sis.id).v, 2);
  assert.deepEqual(after.items.get(sis.id).prev, { v: 1, text: '姐姐答应来换班会来', confidence: sis.confidence, why: '有一晚没来' });
  assert.equal(after.items.get(dad.id).retired, true);
  assert.equal(after.current().length, 1);
  const lines = fs.readFileSync(BL.beliefPaths(dir).beliefs, 'utf8').trim().split('\n');
  assert.equal(new Set(lines.map((l) => JSON.parse(l).id)).size, 2, '只加不改：旧版本都留着');
  assert.ok(lines.length >= 4);
  ok('改说法留旧版和为什么；被推翻的退下；只加不改，同 id 最后一行为准');
}

{
  // L1 的证据没了（被删 / 换了 id）：模式按现在的 L1 重数，不够就退下，信念跟着退
  const d2 = tmp('gone');
  const st = E.createExperienceStore(d2, { now: () => NOW });
  const ps = BL.createPatternStore(d2, { now: () => NOW });
  ps.create({ who: '姐姐', does: 'x', me: 'y', valence: 'good', count: 3, days: 2, lastAt: '', evidence: ['e_gone1', 'e_gone2'], scenes: [] });
  st.add({ type: '事', weight: 10, scene: null, summary: '无关', who: [], refs: [], times: ['2026-11-12 10:00'] }, '假');
  const s = await BL.runBeliefs({ brainDir: d2, selfName: '姐姐', chat: fake([{ patterns: [] }]), force: true, by: '假', now: () => NOW });
  assert.equal(s.patterns.retired, 1);
  assert.equal(BL.createPatternStore(d2).current().length, 0);
  ok('证据没了的模式退下，标「证据没了」');
}

{
  const html = BL.renderBeliefsReport('2026-11-12', { whale: { selfName: '小鲸鱼', calls: 3, usage: { input: 1, output: 1 }, patterns: { added: 2, updated: 0, retired: 0, below: [{ who: '我自己', does: '看海1234567', me: '静', count: 1 }] }, beliefs: { added: 2, updated: 0, retired: 0 }, patternsNow: 2, beliefsNow: 1, check: { 撑得住: 1, 部分: 0, 撑不住: 0, 没证据: 2 }, failed: [] } }, { brainDirs: { whale: dir } });
  assert.match(html, /## 小鲸鱼/);
  assert.match(html, /### 模式/);
  assert.match(html, /撑：/);
  assert.match(html, /反：/);
  assert.ok(!/\d{6,}/.test(html.replaceAll(/\b[ebps]_[0-9a-f]+/g, '')), `报告里没有长数字：${html.match(/.{0,20}\d{6,}.{0,5}/g)}`);
  ok('报告：模式、信念（撑 / 反的经历）、对照表，长数字抹掉');
}

// ── 看护线 ──
function careFixture() {
  const root = tmp('care');
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(stateDir, { recursive: true });

  return { root, stateDir, sources: { stateDir, moodFile: path.join(root, 'mood.json'), afterglowFile: path.join(root, 'glow.json') } };
}

const T0 = Date.parse('2026-11-12T00:00:00Z');
function writeHormones(stateDir, who, fromMin, toMin, lv, file = `hormones-${who}.jsonl`) {
  const lines = [];

  for (let m = fromMin; m < toMin; m += 1) lines.push(JSON.stringify({ at: new Date(T0 + m * 60e3).toISOString(), asleep: false, lv: typeof lv === 'function' ? lv(m) : lv }));

  fs.appendFileSync(path.join(stateDir, file), `${lines.join('\n')}\n`);
}

{
  assert.equal(C.distressScore({ stress: 1, grievance: 0 }), 0.6, '只有一样高上不去太多');
  assert.equal(C.distressScore({ stress: 1, grievance: 1, pain: 0 }), 1);
  assert.equal(C.SCALE.stress(0.2), 0);
  assert.equal(C.SCALE.insecure(0.9), 0);
  ok('难受分：0.6 × 最高 + 0.4 × 第二高，平常的量算 0');
}

{
  const f = careFixture();
  const calm = { stress: 0.1, grievance: 0, security: 0.9 };
  const hard = { stress: 0.6, grievance: 0.3, security: 0.8 };
  writeHormones(f.stateDir, 'fish', 0, 60, calm, 'hormones-fish.2026-11-11.jsonl'); // 换天留下的旧文件也读
  writeHormones(f.stateDir, 'fish', 60, 60 + 8 * 60, (m) => (m % 120 < 100 ? hard : calm)); // 8 小时里大半难受（约 6.7 小时）、中间歇一歇
  writeHormones(f.stateDir, 'fish', 60 + 8 * 60, 14 * 60, calm);
  const now = T0 + 14 * 60 * 60e3;
  const r = C.runCareLine({ root: f.root, who: 'fish', name: '小鲸鱼', sources: f.sources, now, skewMs: 3 * 3600e3 });
  assert.ok(r.bins >= 80);
  assert.equal(r.logged.length, 1);
  const l = r.logged[0];
  assert.equal(l.kind, '持续难受');
  assert.ok(l.hours >= 6, `持续 ${l.hours} 小时`);
  assert.deepEqual(l.wouldNotify, ['老大', '妈妈']);
  assert.equal(l.shadow, true);
  assert.equal(l.top[0].name, '压力');
  assert.equal(l.from, '2026-11-12 06:00', '写给人看的时间减掉本机快的那 3 小时');
  const log = fs.readFileSync(C.careLogFile(f.root, 'fish'), 'utf8').trim().split('\n');
  assert.equal(log.length, 1);
  const again = C.runCareLine({ root: f.root, who: 'fish', name: '小鲸鱼', sources: f.sources, now: now + 3600e3 });
  assert.equal(again.logged.length, 0, '记过的那段不再记');
  assert.equal(fs.readdirSync(f.stateDir).length, 2, '不往她的状态目录写任何东西');
  ok('看护线：半天里难受满 6 小时记一条「持续难受」，记过不重记，只写日志、不碰她的状态');
}

{
  const f = careFixture();
  writeHormones(f.stateDir, 'sister', 0, 120, { stress: 0.1, grievance: 0, security: 0.9 });
  writeHormones(f.stateDir, 'sister', 120, 150, { stress: 0.75, grievance: 0.45, security: 0.2 });
  writeHormones(f.stateDir, 'sister', 150, 200, { stress: 0.1, grievance: 0, security: 0.9 });
  fs.writeFileSync(f.sources.moodFile, JSON.stringify({ timeline: [{ at: T0 + 125 * 60e3, mood: 60, delta: -8, reason: '群里有人冲我来，号码 12345678', dims: { sad: 20, worry: 20 }, dimsDelta: { sad: 10, worry: 8 } }] }));
  fs.writeFileSync(f.sources.afterglowFile, JSON.stringify({ items: [{ at: T0 + 126 * 60e3, where: '[群「小房子」]', key: 'group:12345678', felt: '心里堵得慌', strength: 3 }] }));
  const r = C.runCareLine({ root: f.root, who: 'sister', name: '姐姐', sources: f.sources, now: T0 + 200 * 60e3, dry: true });
  assert.equal(r.logged.length, 1);
  assert.equal(r.logged[0].kind, '特别难受');
  assert.ok(r.logged[0].hints.some((h) => h.startsWith('心情')));
  assert.ok(r.logged[0].hints.some((h) => h.includes('堵得慌')));
  assert.ok(!JSON.stringify(r.logged).includes('12345678'), '号码不进日志');
  assert.ok(!fs.existsSync(C.careLogFile(f.root, 'sister')), 'dry 不写');
  const md = C.renderCareSection([r]);
  assert.match(md, /特别难受/);
  assert.ok(!/\d{6,}/.test(md));
  ok('看护线：特别强的半小时记「特别难受」，带她自己留下的线索（心情原因、余温），号码抹掉');
}

{
  const f = careFixture();
  writeHormones(f.stateDir, 'fish', 0, 300, { stress: 0.1, grievance: 0, security: 0.9 });
  const r = C.runCareLine({ root: f.root, who: 'fish', name: '小鲸鱼', sources: f.sources, now: T0 + 300 * 60e3 });
  assert.equal(r.logged.length, 0);
  assert.equal(r.dist.max, 0);
  assert.match(C.renderCareSection([r]), /^## 小鲸鱼/);
  ok('看护线：平常日子什么都不记');
}

console.log(`\n${passed} 组全过`);
