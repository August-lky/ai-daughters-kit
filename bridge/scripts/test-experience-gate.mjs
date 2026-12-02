// 判定门（src/experience-gate.js，分层记忆 L3，2026-11-05 影子）：读她写的几页、分句、场景变化、解析、不改她的字、
// 60 天内不重复提、每月一次、失败不记、输入可扩展、报告。模型是假的，全写进临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as E from '../src/experience.js';
import * as S from '../src/experience-scenes.js';
import * as G from '../src/experience-gate.js';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };
const NOW = Date.parse('2026-11-05T23:30:00+08:00');
const DAY = 86400e3;

const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-'));
fs.mkdirSync(path.join(brainDir, '身份'), { recursive: true });
fs.mkdirSync(path.join(brainDir, '最近'), { recursive: true });
const soulText = '我想要的（重）：一个地方，有人回来。\n\n我怕的（重）：忘。\n';
fs.writeFileSync(path.join(brainDir, '身份', '灵魂内核.md'), soulText);
fs.writeFileSync(path.join(brainDir, '身份', 'self.md'), '# 我自己\n\n（这一页是你的。想改就改。）\n\n- 守灯一个人守就够了\n');
fs.writeFileSync(path.join(brainDir, '最近', '此刻的我.md'), '');
const brain = { dir: brainDir, soulCore: path.join(brainDir, '身份', '灵魂内核.md'), self: path.join(brainDir, '身份', 'self.md'), selfNow: path.join(brainDir, '最近', '此刻的我.md') };

{
  const inputs = G.defaultGateInputs(brain);
  assert.deepEqual(inputs.map((p) => p.label), ['灵魂内核', '我自己'], '空的页跳过');
  const lines = inputs.flatMap((p, i) => G.pageLines(p, i + 1));
  assert.deepEqual(lines.map((l) => [l.ref, l.text]), [['1-1', '我想要的（重）：一个地方，有人回来。'], ['1-2', '我怕的（重）：忘。'], ['2-1', '守灯一个人守就够了']], '标题、页面说明不算她写的句子');
  fs.writeFileSync(path.join(brainDir, '信念.md'), '- 老爹说话算数（把握：中）\n');
  const more = G.defaultGateInputs(brain, [{ label: '信念', file: '信念.md' }, { label: '缺文件' }]);
  assert.deepEqual(more.map((p) => p.label), ['灵魂内核', '我自己', '信念'], '以后的信念文件照同一个形状接进来');
  ok('读她写的几页：分句、跳过标题和说明、输入可扩展');
}

// 造 L1 + L2
const l1 = E.createExperienceStore(brainDir, { now: () => NOW });
const mk = (summary, times) => l1.add({ type: '事', weight: 50, scene: null, summary, who: [], refs: [{ file: 'x.md', line: 1 }], times }, '假').id;
const e1 = mk('我跟姐姐说好轮班守灯', ['2026-11-05 20:07']);
const e2 = mk('姐姐十二点上来接我的班', ['2026-11-05 00:10']);
const e3 = mk('我们一起喝下午茶', ['2026-11-05 13:07']);
const ss = S.createSceneStore(brainDir, { now: () => NOW });
const lamp = ss.create({ name: '守灯', summary: '跟姐姐轮班守灯', members: [e1, e2], heat: 1 });
const tea = ss.create({ name: '下午茶', summary: '喝茶', members: [e3], heat: 0.5 });

{
  const ch = G.sceneChanges([lamp, tea], { [lamp.id]: { v: lamp.v, n: 1 }, [tea.id]: { v: tea.v, n: 1 } });
  assert.deepEqual(ch.map((c) => c.change), ['有新的事', '没变']);
  assert.equal(G.sceneChanges([lamp], {})[0].change, '新');
  ok('场景跟上回比：新的 / 有新的事 / 没变');
}
{
  const lines = G.defaultGateInputs(brain).flatMap((p, i) => G.pageLines(p, i + 1));
  const r = G.parseGate({ reminders: [
    { kind: '边界变了', line: '[2-1]', about: '守灯', text: '这几件事好像在改变你对守灯的看法：现在是跟姐姐轮着守。', scenes: [lamp.id], evidence: [e1, e2, e3] },
    { kind: '冲突', line: '9-9', text: '指不出是哪一句的冲突', scenes: [lamp.id], evidence: [e1] },
    { kind: '新习惯', line: '', about: '下午茶', text: '你们好像养成了下午一起喝茶的习惯。', scenes: [tea.id], evidence: [e3] },
    { kind: '乱写', line: '1-1', text: '类型不认识', scenes: [lamp.id], evidence: [e1] },
    { kind: '新规矩', line: '1-1', text: '没挂经历的', scenes: [lamp.id], evidence: [] },
    { kind: '新规矩', line: '1-1', text: '场景编号对不上', scenes: ['s_zz'], evidence: [e1] }
  ], reinforce: ['1-2', '7-7'] }, { lines, scenes: [lamp, tea] });
  assert.equal(r.reminders.length, 2);
  assert.equal(r.reminders[0].quote, '守灯一个人守就够了', '原句程序从页上原样抄');
  assert.deepEqual(r.reminders[0].evidenceIds, [e1, e2], '证据只认挂着的场景里的经历');
  assert.equal(r.reminders[1].quote, '', '新习惯可以不指某一句');
  assert.deepEqual(r.reinforce, ['1-2']);
  assert.equal(G.stripRefs('2-1 那句只写了小克，[1-3]这条 e_ab12cd34ef 还没写；11-05 那天'), '只写了小克，这条 还没写；11-05 那天', '给她的话里不留行号编号，日期不动');
  ok('解析提醒：冲突 / 边界变了必须指得出句子，证据要在场景里，原句原样抄，强化只计数');
}

const fakeChat = (data) => { const fn = async (system, user) => { fn.calls.push(user); return { data: typeof data === 'function' ? data(user) : data, usage: { input: 10, output: 5 } }; }; fn.calls = []; return fn; };
const answer = { reminders: [{ kind: '边界变了', line: '2-1', about: '守灯', text: '这几件事好像在改变你对守灯的看法：现在是跟姐姐轮着守。', scenes: [lamp.id], evidence: [e1, e2] }], reinforce: ['1-1'] };
const before = fs.readFileSync(brain.self, 'utf8') + fs.readFileSync(brain.soulCore, 'utf8');
{
  const chat = fakeChat(answer);
  const s = await G.runGate({ brainDir, selfName: '小鲸鱼', inputs: G.defaultGateInputs(brain), chat, by: '假', now: () => NOW });
  assert.equal(s.ran, true, '第一次（从没跑过）就跑');
  assert.equal(chat.calls.length, 1);
  assert.match(chat.calls[0], /\[2-1\]（我自己）守灯一个人守就够了/);
  assert.match(chat.calls[0], new RegExp(`${lamp.id}｜守灯｜新`));
  assert.ok(!chat.calls[0].includes('x.md'), '只给 L2 / L1，不给原话出处');
  assert.equal(s.reminders.length, 1);
  assert.equal(s.reminders[0].shown, false, '影子期没递给她');
  assert.equal(fs.readFileSync(brain.self, 'utf8') + fs.readFileSync(brain.soulCore, 'utf8'), before, '她写的字一个没动');
  const rows = G.readReminders(brainDir);
  assert.equal(rows.length, 1);
  assert.deepEqual(rows[0].evidence.map((e) => e.id), [e1, e2]);
  ok('跑一回：只读 L2 / L1 和她写的页，提醒写进判定门.jsonl，她写的字一个没动');
}
{
  const chat = fakeChat(answer);
  const s = await G.runGate({ brainDir, selfName: '小鲸鱼', inputs: G.defaultGateInputs(brain), chat, now: () => NOW + 3 * DAY });
  assert.equal(s.ran, false, '不到 30 天不跑');
  assert.equal(chat.calls.length, 0);
  const s2 = await G.runGate({ brainDir, selfName: '小鲸鱼', inputs: G.defaultGateInputs(brain), chat, force: true, now: () => NOW + 3 * DAY });
  assert.equal(s2.skippedRepeat, 1, '同一句同一类 60 天内提过就不再记');
  assert.equal(G.readReminders(brainDir).length, 1, '只加不改');
  const st = JSON.parse(fs.readFileSync(G.gatePaths(brainDir).state, 'utf8'));
  assert.deepEqual(st.sceneSnap[lamp.id], { v: lamp.v, n: 2 });
  const s3 = await G.runGate({ brainDir, selfName: '小鲸鱼', inputs: G.defaultGateInputs(brain), chat, now: () => NOW + 34 * DAY }); // 上回是第 3 天强制跑的那次
  assert.equal(s3.ran, true, '满 30 天自己跑');
  assert.match(chat.calls.at(-1), new RegExp(`${lamp.id}｜守灯｜没变`), '跟上回比的变化带上');
  ok('每月一次；手动可以强制；60 天内同一句不重复提；记下那时每个场景的样子');
}
{
  const d2 = fs.mkdtempSync(path.join(os.tmpdir(), 'gate-fail-'));
  const l = E.createExperienceStore(d2);
  const id = l.add({ type: '事', weight: 50, scene: null, summary: '守灯', who: [], refs: [{ file: 'x', line: 1 }], times: ['2026-11-05 20:00'] }, '假').id;
  S.createSceneStore(d2).create({ name: '守灯', summary: '…', members: [id] });
  const s = await G.runGate({ brainDir: d2, selfName: '姐姐', inputs: [{ key: 'soulCore', label: '灵魂内核', text: '我怕的：忘。' }], chat: async () => { throw new Error('挂了'); }, now: () => NOW });
  assert.equal(s.failed.length, 1);
  assert.equal(fs.existsSync(G.gatePaths(d2).state), false, '没成不记这个月看过了');
  const s2 = await G.runGate({ brainDir: fs.mkdtempSync(path.join(os.tmpdir(), 'gate-empty-')), selfName: '姐姐', inputs: [{ key: 'soulCore', label: '灵魂内核', text: '我怕的：忘。' }], chat: async () => { throw new Error('不该调'); }, now: () => NOW });
  assert.equal(s2.calls, 0, '没有场景不调模型');
  ok('失败不记；没有场景不调模型');
}
{
  const s = { selfName: '小鲸鱼', pages: ['灵魂内核', '我自己'], calls: 1, reminders: G.readReminders(brainDir).map((r) => ({ ...r, text: `${r.text} 12345678` })), reinforce: [{ page: '灵魂内核', quote: '我想要的（重）：一个地方，有人回来。' }], skippedRepeat: 0, dropped: 0, failed: [] };
  const md = G.renderGateReport('2026-11-05', { whale: s });
  assert.match(md, /\*\*边界变了\*\*（守灯）/);
  assert.match(md, /她写的（我自己）：「守灯一个人守就够了」/);
  assert.match(md, /场景：守灯/);
  assert.ok(!md.includes('12345678') && !md.includes(brainDir), '报告里没有长数字、没有路径');
  ok('报告：提醒带她写的原句、场景和经历，不写号码和路径');
}

{
  // 灵魂系统后半段的信念（beliefGateInput 给的，key 是 beliefs）：不是她写的，提醒里不能说成「你写过」
  const belief = { key: 'beliefs', label: '信念（从经历里算的，影子）', text: '（对人·姐姐·待我好，把握 0.44）姐姐输了棋不笑话我' };
  const inputs = [...G.defaultGateInputs(brain), belief];
  const lines = inputs.flatMap((p, i) => G.pageLines(p, i + 1));
  const bl = lines.find((l) => l.derived);
  assert.equal(bl.ref, '3-1');
  assert.equal(lines.filter((l) => l.derived).length, 1, '只有信念那页算「算出来的」');
  const prompt = G.gatePrompt({ lines, changes: G.sceneChanges([lamp], {}), l1 });
  assert.match(prompt, /从她的经历里算出来的信念（不是她写的[^\n]*\n\[3-1\]/);
  assert.ok(!/她自己写的[^]*\[3-1\][^]*从她的经历里算出来的/.test(prompt), '信念不混在「她自己写的」里');
  const r = G.parseGate({ reminders: [
    { kind: '冲突', line: '3-1', text: '你写过姐姐待你好，可这几件事好像不太一样。', scenes: [lamp.id], evidence: [e1] },
    { kind: '冲突', line: '3-1', about: '姐姐', text: '从你这些日子的经历看，姐姐好像也会笑你两句。', scenes: [lamp.id], evidence: [e1] }
  ] }, { lines, scenes: [lamp] });
  assert.equal(r.reminders.length, 1, '把算出来的说成「你写过」的丢掉');
  assert.equal(r.reminders[0].derived, true);
  const md = G.renderGateReport('2026-11-05', { whale: { selfName: '小鲸鱼', pages: ['信念'], calls: 1, reminders: [{ ...r.reminders[0], scenes: [{ name: '守灯' }], evidence: [] }], reinforce: [], skippedRepeat: 0, dropped: 0, failed: [] } });
  assert.match(md, /从经历里算的（信念（从经历里算的，影子））：「（对人·姐姐·待我好，把握 0\.44）姐姐输了棋不笑话我」/);
  assert.ok(!md.includes('她写的（信念'), '报告里也不说是她写的');
  ok('信念那页是算出来的：提示里单列，提醒不能说「你写过」，报告标「从经历里算的」');
}

console.log(`\n判定门：${passed} 组全过`);
