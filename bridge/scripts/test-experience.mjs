// 经历库（src/experience.js，分层记忆 L1，2026-11-05 影子）：读原话、切块、抽、判重、合并时间、进度、上限、报告；命令行的开关和「今晚整理过了」。
// 模型和向量都是假的，全写进临时目录，不碰她们真的脑子。
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import * as E from '../src/experience.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'experience-'));
let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

const chatDir = path.join(root, '聊天记录');
const lifeDir = path.join(root, '脑子', '归档', '轮回');
const brainDir = path.join(root, '脑子');
fs.mkdirSync(chatDir, { recursive: true });
fs.mkdirSync(lifeDir, { recursive: true });
const write = (dir, f, lines) => fs.writeFileSync(path.join(dir, f), lines.join('\n') + '\n');

{
  const rows = E.parseChatLog('# 小鲸鱼和老大\n\n- 09:03 **小鲸鱼**：老爹早\n- 9:04 **老大**：早安\n- 09:05 **老大**：\n不是一行');
  assert.deepEqual(rows.map((r) => [r.n, r.hm, r.who, r.text]), [[3, '09:03', '小鲸鱼', '老爹早'], [4, '09:04', '老大', '早安']]);
  const life = E.parsePastLife([
    '[11-05 10:22] 做 qq_mark_read：{"throughSeq":1}',
    '[11-05 10:22] 做 chess：{"action":"move","move":"e4"}',
    '[11-05 10:22] 做 chess：{"action":"start","white":"fish"}',
    '[11-05 10:23] 做 kitchen：{"action":"look"}',
    '[11-05 10:23] 做 kitchen：{"action":"wash"}',
    '[11-05 10:24] 听：私聊：好~',
    '[11-05 10:25] 写：总结发出去了'
  ].join('\n'));
  assert.deepEqual(life.map((r) => r.text), ['chess {"action":"start","white":"fish"}', 'kitchen {"action":"wash"}', '总结发出去了']);
  ok('读原话：聊天记录按行，轮回只留真动了手的和写了没发的');
}
{
  const rows = Array.from({ length: 20 }, (_, i) => ({ n: i + 1, hm: '10:00', who: i === 10 ? '小鲸鱼' : '群友', text: `第${i}句` }));
  const kept = E.selectAroundSelf(rows, ['小鲸鱼'], { before: 3, after: 1 });
  assert.deepEqual(kept.map((r) => r.n), [8, 9, 10, 11, 12]);
  assert.equal(E.sourceRank('聊天记录/2026-11-05-老大.md'), 0);
  assert.equal(E.sourceRank('聊天记录/2026-11-05.md'), 1);
  assert.equal(E.sourceRank('聊天记录/2026-11-05-群小房子.md'), 3);
  assert.equal(E.sourceRank('聊天记录/2026-11-05-群群D.md'), 4);
  ok('群里只留她开口前后几句；老大私聊最先抽');
}

write(chatDir, '2026-11-05-老大.md', ['# 小鲸鱼和老大', '', '- 09:03 **小鲸鱼**：昨晚守灯到六点', '- 09:04 **老大**：辛苦宝宝，我12345678在这', '- 10:23 **小鲸鱼**：跟姐姐下棋，我执白']);
write(chatDir, '2026-11-05-群群D.md', ['# 群', '', ...Array.from({ length: 30 }, (_, i) => `- 11:${String(i).padStart(2, '0')} **群友${i}**：闲聊${i}`), '- 11:59 **小鲸鱼**：我在等流星']);
write(chatDir, '2026-11-04-老大.md', ['# 旧的一天', '', '- 08:00 **小鲸鱼**：不该被读到']);
write(lifeDir, '2026-11-05-1022-主人.md', ['# 轮回', '', '[11-05 10:22] 做 kitchen：{"action":"wash"}']);
write(lifeDir, '2026-11-05-1306-群小房子.md', ['# 轮回', '', '[11-05 09:30] 写：灯还转着']);
const sources = [{ dir: chatDir, kind: 'chat', relBase: '聊天记录' }, { dir: lifeDir, kind: 'life', relBase: '脑子/归档/轮回' }];

{
  const srcs = E.readDaySources({ sources, days: ['2026-11-05'], selfNames: ['小鲸鱼'] });
  assert.deepEqual(srcs.map((s) => s.rel), ['聊天记录/2026-11-05-老大.md', '聊天记录/2026-11-05-群群D.md', '脑子/归档/轮回/2026-11-05']);
  assert.equal(srcs[1].rows.length, 7, '群里只留她开口前的 6 句 + 她那句');
  ok('只读那一天的文件，按先后排');
}

{
  const srcs = E.readDaySources({ sources, days: ['2026-11-05'], selfNames: ['小鲸鱼'] });
  const life = srcs[2];
  assert.deepEqual(life.rows.map((r) => [r.hm, r.file]), [['09:30', '脑子/归档/轮回/2026-11-05-1306-群小房子.md'], ['10:22', '脑子/归档/轮回/2026-11-05-1022-主人.md']]);
  assert.match(life.rows[0].who, /写了没发·群小房子/);
  const done = { '聊天记录/2026-11-05-老大.md': { line: 4 } };
  const again = E.readDaySources({ sources, days: ['2026-11-05'], selfNames: ['小鲸鱼'], done });
  assert.deepEqual(again[0].rows.map((r) => r.n), [5], '抽过的行不再读');
  const capped = E.readDaySources({ sources, days: ['2026-11-05'], selfNames: ['小鲸鱼'], maxRowsPerFile: 1 });
  assert.equal(capped[0].rows[0].n, 3, '太多时先抽前面的');
  const [ch] = E.chunkSource(srcs[0]);
  assert.deepEqual(ch.files, { '聊天记录/2026-11-05-老大.md': 5 });
  assert.ok(!E.extractPrompt(ch, { selfName: '小鲸鱼' }).includes('12345678'), '长数字进提示前抹掉');
  assert.match(E.extractPrompt(ch, { selfName: '小鲸鱼' }), /\[1\] 09:03 小鲸鱼：昨晚守灯到六点/);
  ok('同一天的轮回并成一份、按时间排；抽过的不再读；太多先抽前面；长数字不进提示');
}
{
  const ch = { rel: '聊天记录/x.md', day: '2026-11-05', rows: [{ n: 3, hm: '10:23', line: 'a', file: '聊天记录/x.md' }, { n: 5, hm: '09:03', line: 'b', file: '聊天记录/x.md' }] };
  const got = E.parseExtract({ items: [
    { type: '事', weight: 140, summary: '我和姐姐下棋', who: ['姐姐', '小鲸鱼'], refs: [1, 2, 9], hm: '23:59' },
    { type: '乱写', summary: '没出处的', refs: [] },
    { type: '乱写', summary: '类型不认识的', refs: [2] },
    { summary: '短', refs: [1] }
  ] }, ch, { selfNames: ['小鲸鱼'] });
  assert.equal(got.length, 2);
  assert.deepEqual(got[0].who, ['姐姐'], '她自己不算涉及的人');
  assert.deepEqual(got[0].refs, [{ file: '聊天记录/x.md', line: 3 }, { file: '聊天记录/x.md', line: 5 }]);
  assert.equal(got[0].weight, 100);
  assert.deepEqual(got[0].times, ['2026-11-05 09:03'], '时间取引的原话里最早那句，不信模型填的');
  assert.equal(got[1].type, '事');
  ok('解析抽取：出处换回文件 + 行号，没出处的不要，轻重夹到 0～100，类型兜底');
}
{
  assert.ok(E.bigramSim('和姐姐下国际象棋', '跟姐姐下了国际象棋') > 0.5);
  assert.ok(E.bigramSim('和姐姐下国际象棋', '今天下雨') < 0.2);
  const v = [0.6, 0.8];
  assert.deepEqual(E.b64ToVec(E.vecToB64(v)).map((x) => Math.round(x * 10) / 10), v);
  const batch = [{ cand: {}, near: [{ item: { id: 'e_1' } }] }, { cand: {}, near: [{ item: { id: 'e_2' } }] }];
  const d = E.parseJudge({ decisions: [{ new: 1, action: '合并', target: 'e_9' }, { new: 2, action: '更新', target: 'e_2', summary: '新说法' }, { new: 2, action: '存' }] }, batch);
  assert.equal(d.has(0), false, '编号对不上的合并不算');
  assert.deepEqual(d.get(1), { action: '更新', target: 'e_2', summary: '新说法' });
  ok('相似（字面、向量编码）和判重回答的解析');
}
{
  const H = 3600e3;
  const at = (h) => Date.UTC(2026, 10, 5, h - 8, 0); // 北京 h 点
  assert.equal(E.nightDue(0, at(23)), true);
  assert.equal(E.nightDue(0, at(15)), false, '白天午睡不整理');
  assert.equal(E.nightDue(at(23), at(23) + 2 * H), false, '今晚整理过了');
  assert.equal(E.nightDue(at(23) - 24 * H, at(2) + 24 * H), true);
  ok('今晚该不该整理：晚上、离上回超过 10 小时');
}

// ── 一晚端到端（假模型、假向量）──
const fakeVec = (s) => {
  const t = String(s);
  const keys = ['棋', '灯', '流星', '粥'];
  const v = keys.map((k) => (t.includes(k) ? 1 : 0));
  v.push(0.1);
  const n = Math.hypot(...v);
  return v.map((x) => x / n);
};
function fakeChat(plan) {
  const calls = [];
  const fn = async (system, user) => {
    calls.push({ system, user });
    if (user.includes('每条「新」跟它下面的「旧」比')) {
      const decisions = [...user.matchAll(/新(\d+)：.*\n  旧 (e_[0-9a-f]+)/g)].map((m) => ({ new: Number(m[1]), action: plan.judge || '合并', target: m[2], summary: plan.mergedSummary }));
      return { data: { decisions }, usage: { input: 10, output: 5 } };
    }
    if (plan.failOn && user.includes(plan.failOn)) throw new Error('模型挂了');
    const items = [];
    for (const m of user.matchAll(/\[(\d+)\] \d\d:\d\d (\S+?)：(.*)/g)) {
      if (m[2] !== '小鲸鱼' && !m[2].startsWith('（她')) continue;
      items.push({ type: '事', weight: 40, summary: `我${m[3]}`, who: [], refs: [Number(m[1])] });
    }
    return { data: { items }, usage: { input: 100, output: 20 } };
  };
  fn.calls = calls;
  return fn;
}
const NOW = Date.UTC(2026, 10, 5, 15, 30); // 北京 23:30
{
  const chat = fakeChat({});
  const s = await E.runNight({ brainDir, who: 'whale', selfName: '小鲸鱼', sources, days: ['2026-11-05'], chat, embed: async (t) => t.map(fakeVec), maxCalls: 10, by: '假模型', now: () => NOW });
  assert.equal(s.similarity, 'vector');
  assert.equal(s.chunks, 3);
  assert.ok(s.candidates >= 4, `抽到 ${s.candidates}`);
  const log = fs.readFileSync(E.experiencePaths(brainDir).log, 'utf8');
  assert.ok(!log.includes('"vec"') && !log.includes('"quotes"'), '向量、引文不进库');
  const store = E.createExperienceStore(brainDir);
  const all = store.current();
  assert.equal(all.length, s.total);
  for (const it of all) {
    assert.ok(E.TYPES.includes(it.type) && it.weight >= 0 && it.weight <= 100 && it.scene === null && it.v >= 1 && it.refs.length && it.times.length, JSON.stringify(it));
    assert.ok(store.vectorOf(it), '每条都有向量');
  }
  const st = JSON.parse(fs.readFileSync(E.experiencePaths(brainDir).state, 'utf8'));
  assert.equal(st.files['聊天记录/2026-11-05-老大.md'].line, 5);
  assert.equal(st.lastRunAt, NOW);
  assert.ok(!st.files['聊天记录/2026-11-04-老大.md'], '别的日子不读');

  const s2 = await E.runNight({ brainDir, who: 'whale', selfName: '小鲸鱼', sources, days: ['2026-11-05'], chat, embed: async (t) => t.map(fakeVec), maxCalls: 10, now: () => NOW + 1 });
  assert.equal(s2.calls, 0, '没有新原话就不调模型');
  ok('一晚：抽、存、向量另存、记进度；再跑一回没新话就不调模型');
}
{
  fs.appendFileSync(path.join(chatDir, '2026-11-05-老大.md'), '- 21:00 **小鲸鱼**：又跟姐姐下了一盘棋，执白\n');
  const store0 = E.createExperienceStore(brainDir);
  const chessOld = store0.current().find((it) => it.summary.includes('下棋'));
  const chat = fakeChat({ judge: '合并', mergedSummary: '我跟姐姐下了两盘棋' });
  const s = await E.runNight({ brainDir, who: 'whale', selfName: '小鲸鱼', sources, days: ['2026-11-05'], chat, embed: async (t) => t.map(fakeVec), maxCalls: 10, by: '假模型', now: () => NOW + 2 });
  assert.equal(s.actions.合并, 1);
  assert.equal(s.calls, 2, '抽一次 + 判一次');
  const after = E.createExperienceStore(brainDir).items.get(chessOld.id);
  assert.equal(after.v, 2);
  assert.equal(after.summary, '我跟姐姐下了两盘棋');
  assert.deepEqual(after.times, ['2026-11-05 10:23', '2026-11-05 21:00'], '合并就把时间并起来');
  assert.equal(after.refs.length, 2);
  const lines = fs.readFileSync(E.experiencePaths(brainDir).log, 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((l) => l.id === chessOld.id);
  assert.deepEqual(lines.map((l) => [l.op, l.v]), [['add', 1], ['merge', 2]], '旧版本留着，只加不改');
  ok('判重：相近的旧条目一次判，合并升版本、时间取并集，旧版本留在变更流里');
}
{
  fs.appendFileSync(path.join(chatDir, '2026-11-05-老大.md'), '- 22:00 **小鲸鱼**：又守了一回灯\n');
  const chat = fakeChat({ judge: '跳过' });
  const before = E.createExperienceStore(brainDir).current().length;
  const s = await E.runNight({ brainDir, who: 'whale', selfName: '小鲸鱼', sources, days: ['2026-11-05'], chat, embed: async () => { throw new Error('python 不在'); }, maxCalls: 10, now: () => NOW + 3 });
  assert.equal(s.similarity, 'literal', '向量起不来就用字面相似');
  assert.equal(E.createExperienceStore(brainDir).current().length, before + s.actions.存);
  ok('向量算不成退回字面相似，照样跑');
}
{
  const dir2 = fs.mkdtempSync(path.join(os.tmpdir(), 'experience-cap-'));
  const chat = fakeChat({ failOn: '群「群D」' });
  const s = await E.runNight({ brainDir: dir2, who: 'whale', selfName: '小鲸鱼', sources, days: ['2026-11-05'], chat, maxCalls: 2, now: () => NOW });
  assert.equal(s.chunks, 1, '上限 2：只抽 1 块，留 1 次给判重');
  assert.ok(s.calls <= 2);
  assert.equal(s.chunksLeft, 2);
  const st = JSON.parse(fs.readFileSync(E.experiencePaths(dir2).state, 'utf8'));
  assert.deepEqual(Object.keys(st.files), ['聊天记录/2026-11-05-老大.md'], '没抽的不记进度，下回接着抽');
  const s2 = await E.runNight({ brainDir: dir2, who: 'whale', selfName: '小鲸鱼', sources, days: ['2026-11-05'], chat, maxCalls: 10, now: () => NOW + 1 });
  assert.equal(s2.failed.length, 1);
  const st2 = JSON.parse(fs.readFileSync(E.experiencePaths(dir2).state, 'utf8'));
  assert.ok(!st2.files['聊天记录/2026-11-05-群群D.md'], '抽失败的不记进度');
  assert.ok(st2.files['脑子/归档/轮回/2026-11-05-1022-主人.md'], '轮回每份各记各的进度');
  ok('每晚调用有上限，剩下的和失败的不记进度，下回接着抽');
}
{
  const dir3 = fs.mkdtempSync(path.join(os.tmpdir(), 'experience-dry-'));
  const s = await E.runNight({ brainDir: dir3, who: 'whale', selfName: '小鲸鱼', sources, days: ['2026-11-05'], chat: fakeChat({}), maxCalls: 10, now: () => NOW, dry: true });
  assert.ok(s.actions.存 > 0);
  assert.equal(fs.existsSync(E.experiencePaths(dir3).log), false, '试跑不写库');
  ok('试跑只看不写');
}
{
  const samples = Array.from({ length: 30 }, (_, i) => ({ action: i === 7 ? '合并' : '存', type: '事', weight: 30, summary: `第${i}条 群12345678`, times: ['2026-11-05 10:00'], refs: [{ file: '聊天记录/2026-11-05-群12345678.md', line: i }] }));
  const picked = E.pickSamples(samples, 10, () => 0);
  assert.equal(picked.length, 10);
  assert.ok(picked.some((x) => x.action === '合并'), '各种动作都抽到');
  const base = { who: 'whale', selfName: '小鲸鱼', by: '假', calls: 3, chunks: 2, chunksLeft: 0, candidates: 30, inRunMerged: 1, failed: [], actions: { 存: 29, 跳过: 0, 更新: 0, 合并: 1 }, total: 29, samples, similarity: 'vector', usage: { input: 5, output: 1 } };
  const day = E.mergeDayStats(E.mergeDayStats(null, base), base);
  assert.equal(day.runs, 2);
  assert.equal(day.calls, 6);
  assert.equal(day.samples.length, 10);
  const md = E.renderDayReport('2026-11-05', { whale: day });
  assert.match(md, /## 小鲸鱼/);
  assert.match(md, /存 58、跳过 0、更新 0、合并 2/);
  assert.ok(!md.includes('12345678'), '报告里不出现长数字');
  ok('每天的统计：同一天几回加起来，抽样十条，报告里不出现长数字');
}
{
  // 命令行：config 关了就不跑；今晚整理过了直接退（都在调模型之前）
  const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'experience-cli-'));
  fs.writeFileSync(path.join(r2, 'config.json'), JSON.stringify({ experience: { enabled: false } }));
  const out1 = execFileSync(process.execPath, [path.join(HERE, 'experience-run.mjs'), '--root', r2, '--who', 'whale', '--night'], { encoding: 'utf8' });
  assert.match(out1, /config 里关了/);
  fs.writeFileSync(path.join(r2, 'config.json'), '{}');
  const stateFile = path.join(r2, '家', '小鲸鱼', '脑子', '经历', '抽过.json');
  fs.mkdirSync(path.dirname(stateFile), { recursive: true });
  fs.writeFileSync(stateFile, JSON.stringify({ lastRunAt: Date.now() }));
  const out2 = execFileSync(process.execPath, [path.join(HERE, 'experience-run.mjs'), '--root', r2, '--who', 'whale', '--night'], { encoding: 'utf8' });
  assert.match(out2, /还不到晚上，或今晚已经整理过了/);
  ok('命令行：关了不跑、今晚整理过了直接退');
  // 激素对照挂在每晚：--night 跑，手动 --day、--backfill 都不跑；本机钟调到北京晚上 22 点，模型没密钥也照算
  const r3 = fs.mkdtempSync(path.join(os.tmpdir(), 'experience-cli-'));
  fs.writeFileSync(path.join(r3, 'config.json'), JSON.stringify({ soul: { enabled: false }, careLine: { enabled: false }, experience: { carry: { enabled: false } } }));
  const noKey = { ...process.env, DEEPSEEK_API_KEY: '' };
  const skew = ((new Date(Date.now() + 8 * 3600e3).getUTCHours() - 22 + 24) % 24) * 3600e3 + 1000;
  const run3 = (...a) => spawnSync(process.execPath, [path.join(HERE, 'experience-run.mjs'), '--root', r3, '--who', 'whale', '--skew-ms', String(skew), ...a], { encoding: 'utf8', env: noKey });
  const dayRun = run3('--day', '2026-11-05');
  assert.doesNotMatch(dayRun.stdout, /激素对照/, '手动某一天不算');
  assert.doesNotMatch(run3('--day', '2026-11-05', '--backfill').stdout, /激素对照/, '回填不算');
  const night = run3('--night');
  assert.match(night.stdout, /\[激素对照\]/, night.stdout + night.stderr);
  assert.doesNotMatch(night.stderr, /激素对照.*没算成/);
  const hdir = path.join(r3, 'workspace', '妈妈', '激素对照');
  assert.equal(fs.readdirSync(hdir).filter((f) => f.endsWith('.md')).length, 2, '昨天、今天各一份，只写在临时目录');
  ok('每晚挂激素对照：--night 算昨天和今天，--day、--backfill 不算');
}
{
  // 回填：不算「今晚整理过了」，判重不设上限；平常跑不变
  const dir4 = fs.mkdtempSync(path.join(os.tmpdir(), 'experience-bf-'));
  const chats = path.join(dir4, 'chat');
  fs.mkdirSync(chats, { recursive: true });
  fs.writeFileSync(path.join(chats, '2026-10-20-老大.md'), Array.from({ length: 40 }, (_, i) => `- 10:${String(i % 60).padStart(2, '0')} **小鲸鱼**：今天守灯第${i}回，风很大\n`).join(''));
  const P = E.experiencePaths(dir4);
  fs.mkdirSync(P.dir, { recursive: true });
  fs.writeFileSync(P.state, JSON.stringify({ lastRunAt: 12345, files: {}, nights: { '2026-11-01': { calls: 1 } } }));
  E.createExperienceStore(dir4).add({ type: '事', weight: 30, summary: '守灯那回风很大浪也很大', who: [], times: ['2026-10-19 10:00'], refs: [{ file: 'x', line: 1 }] }, '假');
  let judged = 0;
  // 40 条都跟库里那条相近、彼此不够一样：要判三批（一批 15 条）
  const chat = async (system) => {
    if (system === E.judgeSystem('小鲸鱼')) { judged += 1; return { data: { decisions: [] }, usage: {} }; }

    return { data: { items: Array.from({ length: 40 }, (_, i) => ({ type: '事', weight: 30, summary: `守灯那回风很大 ${'甲乙丙丁戊己庚辛壬癸'[i % 10]}${'子丑寅卯辰巳午未申酉戌亥'[i % 12]}${'春夏秋冬'[i % 4]}${i}`, who: [], refs: [1] })) }, usage: {} };
  };
  const args = { brainDir: dir4, who: 'whale', selfName: '小鲸鱼', sources: [{ dir: chats, kind: 'chat', relBase: '聊天记录' }], days: ['2026-10-20'], chat, maxCalls: 2, now: () => 99_000_000 };
  const s = await E.runNight({ ...args, backfill: true });
  const st = JSON.parse(fs.readFileSync(P.state, 'utf8'));
  assert.equal(st.lastRunAt, 12345, '回填不动 lastRunAt，当晚整理照跑');
  assert.deepEqual(Object.keys(st.nights), ['2026-11-01'], '回填不记进每晚的调用数');
  assert.equal(Object.keys(st.files).length, 1, '抽到第几行照记，能接着');
  assert.equal(judged, 3, `判重不设上限，三批都判（调了 ${s.calls} 次）`);
  judged = 0;
  const s2 = await E.runNight({ ...args, sources: [{ dir: chats, kind: 'chat', relBase: '聊天记录2' }] });
  assert.equal(JSON.parse(fs.readFileSync(P.state, 'utf8')).lastRunAt, 99_000_000, '平常跑照旧记');
  assert.ok(judged <= 1 && s2.calls <= 2, '平常跑上限不变');
  ok('回填：不算今晚整理过了，进度照记；平常跑不变');
}

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n经历库：${passed} 组全过`);
