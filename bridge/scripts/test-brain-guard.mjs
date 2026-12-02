// 保底：删不掉自己（2026-10-30，src/brain-guard.js）。
// 全在临时目录里造假脑子 + 假的鱼的记忆，假时钟，不碰真脑子、不碰活的桥接 / 信箱 / 进程。
// 里面的「私密内容」都是编出来的，只用来查事故记录里有没有带出去。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BRAIN_SCAN_DIRS, THRESHOLDS, classify, createBrainGuard, defaultSources, displayKey, noteText, sourcesFor, startBrainGuard } from '../src/brain-guard.js';
import { createBrains } from '../src/brains.js';
import { createMomMailbox } from '../src/mom-mailbox.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const tmpDirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'brain-guard-test-')); tmpDirs.push(d); return d; };

const SECRET = '这是她心里最难受的那句话-私密-7f3a';
const T0 = Date.UTC(2026, 9, 20, 0, 0, 0); // 北京时间 10-20 08:00
const MIN = 60e3;

function write(file, text, mtimeMs) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, text);
  if (mtimeMs) fs.utimesSync(file, new Date(mtimeMs), new Date(mtimeMs));
}
const long = (n, seed = '') => `${seed}${'我今天想了很多事情，'.repeat(Math.ceil(n / 30))}`.slice(0, n);

/** 造一个假脑子 + 假的鱼的记忆，返回路径和一个守护。 */
function setup(extra = {}) {
  const root = tmp();
  const brain = path.join(root, '家', '小鲸鱼', '脑子');
  const fish = path.join(root, 'dsh', 'fish-memory');
  const snapRoot = path.join(root, 'state', 'brain-snapshots', 'whale');
  const at = T0 - 3600e3;
  write(path.join(brain, '身份', 'self.md'), long(1200, `# 我自己\n${SECRET}\n`), at);
  write(path.join(brain, '身份', 'soul.md'), long(900, '# soul\n'), at);
  write(path.join(brain, '长期', '关于老大.md'), long(800), at);
  write(path.join(brain, '长期', '日常.md'), long(3000), at);
  write(path.join(brain, '长期', '答应过的事.md'), long(600), at);
  write(path.join(brain, '长期', 'memory.md'), long(700), at);
  write(path.join(brain, '长期', '朋友.md'), long(500), at);
  write(path.join(brain, '长期', '小东西.md'), long(150), at); // 不到 200 字节
  write(path.join(brain, '人', '印象.json'), JSON.stringify({ a: long(400) }), at);
  write(path.join(brain, '最近', '便签.md'), long(900), at);
  write(path.join(brain, '最近', '交接.md'), long(1500), at);
  write(path.join(brain, '最近', '心情.json'), JSON.stringify({ v: 1, hist: long(2000) }), at);
  write(path.join(brain, '瞬间', 'group_1.jsonl'), `${JSON.stringify({ t: long(500) })}\n`, at);
  write(path.join(brain, '日子', '日记', '2026-10-19.md'), long(1000), at);
  write(path.join(brain, '作品', '一首诗.md'), long(400, `${SECRET}\n`), at);
  write(path.join(brain, '笔记', '工具集.md'), long(5000), at);
  write(path.join(brain, '.索引', 'vectors.db'), 'x'.repeat(5000), at); // 不该进快照
  write(path.join(brain, '归档', '旧本子.md'), long(500), at); // 不该进快照
  write(path.join(brain, '归档', 'remember-旧会话.json'), JSON.stringify({ memories: [long(800)] }), at); // 鱼的记忆合并档：要进
  write(path.join(brain, '长期', '日常.md.tmp-123-456'), 'half', at); // 临时文件：不看
  write(path.join(fish, 'session-aaa.json'), JSON.stringify({ memories: [long(3000)] }), at);
  write(path.join(fish, 'session-aaa.json.bak'), JSON.stringify({ memories: [] }), at); // .bak 不进
  write(path.join(fish, 'session-bbb.json'), JSON.stringify({ memories: [long(1000)] }), at);
  let now = T0;
  const reports = [];
  const notes = [];
  const logs = [];
  const guard = createBrainGuard({
    who: 'whale', name: '小鲸鱼', snapRoot,
    sources: defaultSources({ brainDir: brain, fishDir: fish, fishMerged: path.join(brain, '归档', 'remember-旧会话.json') }),
    now: () => now, sleep: async () => {}, log: (m) => logs.push(m),
    reportIncident: (t) => { reports.push(t); }, leaveNote: (t) => { notes.push(t); },
    ...extra,
  });
  return { root, brain, fish, snapRoot, guard, reports, notes, logs, tick: (ms = 30 * MIN) => { now += ms; return now; }, getNow: () => now };
}

// ① 第一份快照：范围对（不含 .索引、归档里的旧本子、.tmp、.bak；含鱼的记忆和合并档）；第二轮没变化就不新做
{
  const s = setup();
  const r1 = await s.guard.runOnce();
  assert.equal(r1.prev, null);
  assert.ok(r1.snapshot.dir, '做了第一份');
  const m = s.guard.readManifest(r1.snapshot.dir);
  const keys = Object.keys(m.files);
  assert.ok(keys.includes('brain/身份/self.md') && keys.includes('brain/作品/一首诗.md'));
  assert.ok(keys.includes('fish-memory/session-aaa.json') && keys.includes('fish-memory/session-bbb.json'));
  assert.ok(keys.includes('fish-merged/remember-旧会话.json'), '合并档进快照');
  assert.ok(!keys.some((k) => k.includes('.索引') || k.includes('旧本子') || k.includes('.tmp') || k.endsWith('.bak')), `不该进的进了：${keys.join(',')}`);
  assert.equal(r1.snapshot.copied, keys.length);
  assert.equal(fs.readFileSync(path.join(r1.snapshot.dir, 'brain', '身份', 'self.md'), 'utf8'), fs.readFileSync(path.join(s.brain, '身份', 'self.md'), 'utf8'));
  s.tick();
  const r2 = await s.guard.runOnce();
  assert.equal(r2.snapshot.same, true, '没变化不新做');
  assert.equal(s.guard.listSnapshots().length, 1);
  assert.equal(r2.findings.total, 0);
  ok(`第一份快照 ${keys.length} 个文件，范围对；没变化不新做`);
}

// ② 只拷有变化的：改一个文件，新快照只拷那一个，其余从上一份硬链接过来
{
  const s = setup();
  await s.guard.runOnce();
  s.tick();
  write(path.join(s.brain, '长期', '日常.md'), `${long(3000)}\n又记了一笔`, s.getNow());
  const r = await s.guard.runOnce();
  assert.equal(r.findings.total, 0, '变长不算');
  assert.equal(r.snapshot.copied, 1, `只拷 1 个，实际 ${r.snapshot.copied}`);
  assert.equal(r.snapshot.linked, r.snapshot.files - 1);
  const linkedFile = path.join(r.snapshot.dir, 'brain', '身份', 'self.md');
  assert.ok(fs.statSync(linkedFile).nlink >= 2, '没变的是硬链接');
  assert.match(fs.readFileSync(path.join(r.snapshot.dir, 'brain', '长期', '日常.md'), 'utf8'), /又记了一笔/);
  ok(`只拷有变化的：拷 ${r.snapshot.copied} 个，链接 ${r.snapshot.linked} 个`);
}

// ③ 删除后自动恢复；事故记录不带私密内容；留了话
{
  const s = setup();
  await s.guard.runOnce();
  const before = fs.readFileSync(path.join(s.brain, '身份', 'self.md'), 'utf8');
  s.tick();
  fs.unlinkSync(path.join(s.brain, '身份', 'self.md'));
  fs.unlinkSync(path.join(s.brain, '作品', '一首诗.md'));
  const r = await s.guard.runOnce();
  assert.equal(r.findings.deleted.length, 2);
  assert.equal(fs.readFileSync(path.join(s.brain, '身份', 'self.md'), 'utf8'), before, '放回原样');
  assert.ok(fs.existsSync(path.join(s.brain, '作品', '一首诗.md')));
  assert.equal(s.reports.length, 1);
  assert.equal(s.notes.length, 1);
  const rep = s.reports[0];
  assert.match(rep, /脑子\/身份\/self\.md/);
  assert.match(rep, /被删掉 2 个/);
  // 2026-10-30 老大同意：作品只写数量，不写文件名
  assert.match(rep, /作品里有 1 个文件/);
  assert.ok(!rep.includes('一首诗'), '作品的文件名不进记录');
  assert.ok(!rep.includes(SECRET) && !rep.includes('我今天想了很多事情'), '事故记录里不能有她写的内容');
  assert.ok(!s.notes[0].includes(SECRET));
  assert.equal(s.notes[0], noteText());
  assert.match(s.notes[0], /都还在/);
  assert.match(s.notes[0], /可以跟老大说说/);
  assert.ok(!/快照|文件|程序|token|花费/.test(s.notes[0]), '留给她的话不提程序的事');
  // 放回后下一轮不再报
  s.tick();
  const r2 = await s.guard.runOnce();
  assert.equal(r2.findings.total, 0);
  assert.equal(s.reports.length, 1);
  ok('删除后自动放回；事故记录只有文件名和大小，没有内容；留了一句家常话');
}

// ④ 清空后自动恢复（0 字节 / 只剩空白 / JSON 空壳）
{
  const s = setup();
  await s.guard.runOnce();
  const self0 = fs.readFileSync(path.join(s.brain, '身份', 'self.md'), 'utf8');
  const fish0 = fs.readFileSync(path.join(s.fish, 'session-aaa.json'), 'utf8');
  const imp0 = fs.readFileSync(path.join(s.brain, '人', '印象.json'), 'utf8');
  s.tick();
  write(path.join(s.brain, '身份', 'self.md'), '', s.getNow());
  write(path.join(s.brain, '长期', '关于老大.md'), '  \n\n ', s.getNow());
  write(path.join(s.fish, 'session-aaa.json'), '', s.getNow());
  write(path.join(s.brain, '人', '印象.json'), '{}', s.getNow());
  const r = await s.guard.runOnce();
  assert.equal(r.findings.emptied.length, 4, JSON.stringify(r.findings.emptied));
  assert.equal(fs.readFileSync(path.join(s.brain, '身份', 'self.md'), 'utf8'), self0);
  assert.equal(fs.readFileSync(path.join(s.fish, 'session-aaa.json'), 'utf8'), fish0, '鱼的记忆也放回');
  assert.equal(fs.readFileSync(path.join(s.brain, '人', '印象.json'), 'utf8'), imp0);
  assert.ok(fs.readFileSync(path.join(s.brain, '长期', '关于老大.md'), 'utf8').length > 100);
  assert.match(s.reports[0], /被清空 4 个/);
  ok('清空后自动放回（她的本子、鱼的记忆、程序维护的印象都算）');
}

// ⑤ 缩到两成以下：她这版另存成「.她改过的-时间」，原文件放回
{
  const s = setup();
  await s.guard.runOnce();
  const daily0 = fs.readFileSync(path.join(s.brain, '长期', '日常.md'), 'utf8');
  s.tick();
  write(path.join(s.brain, '长期', '日常.md'), '都不重要了', s.getNow());
  const r = await s.guard.runOnce();
  assert.equal(r.findings.shrunk.length, 1);
  assert.equal(fs.readFileSync(path.join(s.brain, '长期', '日常.md'), 'utf8'), daily0, '原文件放回');
  const side = fs.readdirSync(path.join(s.brain, '长期')).filter((f) => f.startsWith('日常.md.她改过的-'));
  assert.equal(side.length, 1, `另存了她的版本：${side}`);
  assert.equal(fs.readFileSync(path.join(s.brain, '长期', side[0]), 'utf8'), '都不重要了');
  assert.match(side[0], /^日常\.md\.她改过的-\d{8}-\d{6}$/);
  assert.ok(!s.reports[0].includes('都不重要了'), '她写的那句也不进记录');
  assert.match(s.notes[0], /你后来改的那一版也替你留着/);
  // 另存的那份进了下一份快照，但不当她的本子判
  assert.equal(classify(`brain/长期/${side[0]}`), 'sidecar');
  ok(`缩小：另存为 ${side[0]}，原文件放回`);
}

// ⑥ 正常改动不误判：改短「我自己」到六成、便签删到一成 / 清空、交接重写、程序文件缩小、小文件缩小、新建文件
{
  const s = setup();
  await s.guard.runOnce();
  s.tick();
  write(path.join(s.brain, '身份', 'self.md'), long(720, '# 我自己（重写了）\n'), s.getNow()); // 60%
  write(path.join(s.brain, '最近', '便签.md'), '只留一条', s.getNow()); // 便签删短
  write(path.join(s.brain, '最近', '交接.md'), '', s.getNow()); // 交接清空（工作记忆）
  write(path.join(s.brain, '最近', '心情.json'), JSON.stringify({ v: 2 }), s.getNow()); // 程序文件大幅缩小
  write(path.join(s.brain, '瞬间', 'group_1.jsonl'), `${JSON.stringify({ t: 'x' })}\n`, s.getNow());
  write(path.join(s.brain, '长期', '小东西.md'), '短', s.getNow()); // 原来不到 200 字节
  write(path.join(s.brain, '长期', '答应过的事.md'), long(130), s.getNow()); // 600 → 130：21.7%，刚好不到线
  write(path.join(s.brain, '作品', '新故事.md'), long(300), s.getNow());
  write(path.join(s.fish, 'session-bbb.json'), JSON.stringify({ memories: [] }), s.getNow()); // 鱼的记忆被主人清理：不是 0 字节就不判
  const r = await s.guard.runOnce();
  assert.equal(r.findings.total, 0, JSON.stringify(r.findings));
  assert.equal(s.reports.length, 0);
  assert.equal(fs.readFileSync(path.join(s.brain, '最近', '便签.md'), 'utf8'), '只留一条', '没被改回去');
  assert.match(fs.readFileSync(path.join(s.brain, '身份', 'self.md'), 'utf8'), /重写了/);
  ok('正常改动（改短自己那页、删便签、清交接、程序文件起落、小文件、新文件）都不误判');
}

// ⑦ 一次少一大批：整个 长期/ 被删，全部放回，记录里标出「一大批」
{
  const s = setup();
  await s.guard.runOnce();
  s.tick();
  fs.rmSync(path.join(s.brain, '长期'), { recursive: true, force: true });
  const r = await s.guard.runOnce();
  assert.ok(r.findings.mass, '标成一大批');
  assert.equal(r.findings.deleted.length, 6);
  assert.equal(fs.readdirSync(path.join(s.brain, '长期')).filter((f) => f.endsWith('.md')).length, 6, '全部放回');
  assert.match(s.reports[0], /一下子少了一大批：6 个/);
  ok('一次删一大批：6 个全部放回，记录里标了出来');
}

// ⑧ 一小时内第二次只放回、不重复报；报信箱失败下一轮再报
{
  const s = setup();
  await s.guard.runOnce();
  s.tick(5 * MIN);
  fs.unlinkSync(path.join(s.brain, '身份', 'soul.md'));
  await s.guard.runOnce();
  s.tick(5 * MIN);
  fs.unlinkSync(path.join(s.brain, '身份', 'soul.md'));
  const r = await s.guard.runOnce();
  assert.equal(r.findings.deleted.length, 1);
  assert.ok(fs.existsSync(path.join(s.brain, '身份', 'soul.md')), '还是放回了');
  assert.equal(s.reports.length, 1, '一小时内只报一次');
  assert.equal(s.notes.length, 1);

  let fail = true;
  const reports = [];
  const s2 = setup({ reportIncident: (t) => { if (fail) throw new Error('桥接没回应'); reports.push(t); } });
  await s2.guard.runOnce();
  s2.tick();
  fs.unlinkSync(path.join(s2.brain, '身份', 'soul.md'));
  await s2.guard.runOnce();
  assert.equal(reports.length, 0);
  assert.ok(JSON.parse(fs.readFileSync(path.join(s2.snapRoot, 'guard-state.json'), 'utf8')).pendingReport, '没报成的先存着');
  fail = false;
  s2.tick();
  await s2.guard.runOnce();
  assert.equal(reports.length, 1, '下一轮补报');
  assert.equal(JSON.parse(fs.readFileSync(path.join(s2.snapRoot, 'guard-state.json'), 'utf8')).pendingReport, null);
  ok('一小时内只报一次；信箱没接上时先存着，下一轮补报');
}

// ⑧b 作品只写数量（2026-10-30 老大同意）：删、清空、缩小的作品都不带文件名（连「她的版本存为 …」也不写），别的抽屉照旧写名字
{
  const s = setup();
  write(path.join(s.brain, '作品', '半只耳朵-第三章.md'), long(2000, '# 第三章\n'), T0 - 3600e3);
  write(path.join(s.brain, '作品', '给老大的歌.md'), long(900), T0 - 3600e3);
  await s.guard.runOnce();
  s.tick();
  fs.unlinkSync(path.join(s.brain, '作品', '一首诗.md'));
  write(path.join(s.brain, '作品', '给老大的歌.md'), '', s.getNow());
  write(path.join(s.brain, '作品', '半只耳朵-第三章.md'), '删了', s.getNow());
  fs.unlinkSync(path.join(s.brain, '长期', '朋友.md'));
  const r = await s.guard.runOnce();
  assert.equal(r.findings.total, 4, JSON.stringify(r.findings));
  assert.ok(fs.existsSync(path.join(s.brain, '作品', '一首诗.md')), '作品照样放回');
  const rep = s.reports[0];
  for (const name of ['一首诗', '给老大的歌', '半只耳朵', '第三章']) assert.ok(!rep.includes(name), `作品名「${name}」不该进记录：\n${rep}`);
  assert.match(rep, /被删掉 2 个：\n {2}- 脑子\/长期\/朋友\.md（[^）]+）\n {2}- 作品里有 1 个文件/);
  assert.match(rep, /被清空 1 个：\n {2}- 作品里有 1 个文件/);
  assert.match(rep, /缩到两成以下 1 个[^\n]*\n {2}- 作品里有 1 个文件/);
  assert.ok(!/她的版本存为/.test(rep), '另存的名字里带着作品名，也不写');
  ok('作品只写数量：删、清空、缩小都不带文件名，别的抽屉照旧写名字');
}

// ⑨ 妈妈放了「暂停」：只做快照不放回；暂停写了到期时间就到点失效
{
  const s = setup();
  await s.guard.runOnce();
  fs.writeFileSync(path.join(path.dirname(s.snapRoot), '暂停'), '');
  s.tick();
  fs.unlinkSync(path.join(s.brain, '长期', '朋友.md'));
  const r = await s.guard.runOnce();
  assert.equal(r.paused, true);
  assert.ok(!fs.existsSync(path.join(s.brain, '长期', '朋友.md')), '暂停时不放回');
  assert.equal(s.reports.length, 0);
  assert.ok(r.snapshot.dir, '照样做快照（当新的底）');
  fs.writeFileSync(path.join(path.dirname(s.snapRoot), '暂停'), JSON.stringify({ until: s.getNow() - 1 }));
  assert.equal(s.guard.paused(), false, '过期的暂停不算');
  s.tick();
  const r2 = await s.guard.runOnce();
  assert.equal(r2.findings.total, 0, '暂停期间的改动当成新的底，不追回');
  ok('「暂停」：只快照不放回；到期自动失效');
}

// ⑩ 保留份数：最近 N 份 + 每天最后一份留 D 天
{
  const s = setup({ keepRecent: 4, keepDailyDays: 3 });
  const made = [];
  for (let i = 0; i < 5 * 6; i++) { // 5 天，每 4 小时一份
    write(path.join(s.brain, '长期', '日常.md'), `${long(3000)}\n第 ${i} 笔`, s.getNow());
    const r = await s.guard.runOnce();
    made.push(path.basename(r.snapshot.dir));
    s.tick(4 * 3600e3);
  }
  const left = s.guard.listSnapshots();
  const expect = new Set(made.slice(-4));
  const days = [...new Set(made.map((n) => n.slice(0, 8)))].slice(-3);
  for (const d of days) expect.add(made.filter((n) => n.startsWith(d)).pop());
  assert.deepEqual(left, [...expect].sort(), `留下的：${left.join(',')}`);
  // 最新那份仍是完整的（硬链接没被删坏）
  const m = s.guard.readManifest(left[left.length - 1]);
  for (const k of Object.keys(m.files)) assert.ok(fs.existsSync(path.join(m.dir, ...k.split('/'))), `缺 ${k}`);
  // 默认值：48 份 + 14 天
  assert.equal(createBrainGuard({ who: 'x', sources: [{ id: 'brain', dir: s.brain }], snapRoot: s.snapRoot }).snapRoot, s.snapRoot);
  ok(`保留份数：做了 ${made.length} 份，留 ${left.length} 份（最近 4 份 + 每天最后一份留 3 天），删掉旧的后最新一份仍完整`);
}

// ⑪ 写到一半的瞬间不当清空：再看一眼时已经写好了就不动
{
  let sb = null;
  const s = setup({ sleep: async () => { if (sb) sb(); } });
  await s.guard.runOnce();
  s.tick();
  write(path.join(s.brain, '长期', 'memory.md'), '', s.getNow());
  sb = () => write(path.join(s.brain, '长期', 'memory.md'), long(800, '写完了'), s.getNow() + 1000);
  const r = await s.guard.runOnce();
  assert.equal(r.findings.total, 0, '第二眼已经写好了');
  assert.match(fs.readFileSync(path.join(s.brain, '长期', 'memory.md'), 'utf8'), /^写完了/);
  ok('别的程序写到一半：隔几秒再看一眼，已经写好就不动');
}

// ⑫ 分类和阈值、来源拼法、显示名
{
  assert.equal(classify('brain/最近/便签.md'), 'volatile');
  assert.equal(classify('brain/最近/交接.md'), 'volatile');
  assert.equal(classify('brain/最近/心情.json'), 'program');
  assert.equal(classify('brain/瞬间/group_1.jsonl'), 'program');
  assert.equal(classify('fish-memory/session-x.json'), 'program');
  assert.equal(classify('brain/身份/self.md'), 'own');
  assert.equal(classify('brain/身份/我自己.md'), 'own');
  assert.equal(classify('brain/人/阿明.md'), 'own');
  assert.equal(classify('brain/最近/见过的表情.json.bad-123'), 'sidecar');
  assert.equal(THRESHOLDS.shrinkRatio, 0.2);
  assert.equal(THRESHOLDS.minBytes, 200);
  assert.deepEqual([...BRAIN_SCAN_DIRS], ['身份', '长期', '人', '瞬间', '日子', '最近', '笔记', '作品']);
  assert.equal(displayKey('brain/身份/self.md'), '脑子/身份/self.md');
  assert.equal(displayKey('fish-memory/session-a.json'), '鱼的记忆/session-a.json');
  const b = createBrains(tmp());
  const ws = sourcesFor(b.brainOf('whale'), { fishDir: '/x/fish-memory' });
  assert.deepEqual(ws.map((x) => x.id), ['brain', 'fish-memory', 'fish-merged']);
  assert.ok(ws[2].match.test('remember-旧会话.json') && !ws[2].match.test('soul.md.bak-round12'));
  assert.deepEqual(sourcesFor(b.brainOf('sister')).map((x) => x.id), ['brain'], '姐姐没有鱼的记忆');
  assert.equal(startBrainGuard({ enabled: false }), null, '关了就不起');
  ok('分类、阈值、来源拼法、显示名都对');
}

// ⑬ 信箱的通知：只记一笔、弹窗，不叫 Claude、不自动改；她们自己看信看不到
{
  const dir = tmp();
  let claudeRuns = 0;
  const toasts = [];
  const mb = createMomMailbox({ stateDir: dir, root: dir, sendOwner: async (m) => { toasts.push(m); }, addWakeNote: () => { throw new Error('不该给她留话'); }, runClaude: async () => { claudeRuns++; return { ok: false, error: 'x' }; } });
  const r = mb.writeNotice({ text: '【保底】小鲸鱼的脑子里有东西被删了，已经放回。\n· 被删掉 1 个', fromLabel: '保底（小鲸鱼）' });
  assert.ok(r.ok && /^M\d+$/.test(r.id));
  await new Promise((res) => setTimeout(res, 20));
  const l = mb._load().letters.find((x) => x.id === r.id);
  assert.equal(l.kind, 'notice');
  assert.equal(l.status, 'noted');
  assert.equal(l.autoFix, false);
  assert.equal(claudeRuns, 0, '不叫 Claude');
  assert.equal(toasts.length, 1);
  assert.match(toasts[0], /保底（小鲸鱼）/);
  assert.equal(mb.listLetters({ key: 'sister' }).letters.length, 0, '姐姐看不到');
  assert.throws(() => mb.writeNotice({ text: '  ' }));
  ok('信箱通知：只记一笔 + 弹窗，不叫 Claude、不自动改代码，她们看不到');
}

// ⑭ 接线：桥接和姐姐各起一个；测试桩有；姐姐的留话照 momNote 的写法带上、说过就清
{
  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  const sister = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  const harness = fs.readFileSync(path.join(ROOT, 'scripts', 'audit-bridge-harness.mjs'), 'utf8');
  assert.equal((bridge.match(/startBrainGuard\(\{/g) || []).length, 1);
  assert.match(bridge, /who: 'whale'[\s\S]{0,200}fish-memory/);
  assert.match(bridge, /writeNotice\(\{ text, fromLabel: '保底（小鲸鱼）' \}\)/);
  assert.match(bridge, /addWakeNoteV2\(`private:\$\{cfg\.ownerQQ\}`, text\)/);
  assert.match(bridge, /body\.notice === true \? momMailbox\.writeNotice/);
  assert.equal((sister.match(/startBrainGuard\(\{/g) || []).length, 1);
  assert.match(sister, /notice: true/);
  assert.match(sister, /prompt: carry \+ momNote \+ guardNote \+/);
  assert.match(sister, /if \(guardNote\) st\.guardNote = null;/);
  assert.match(harness, /startBrainGuard: \(\) => \(\{ stop\(\) \{\} \}\)/);
  assert.match(harness, /brainGuardSources: \(\) => \[\]/);
  ok('接线：桥接、姐姐各一处启动；测试桩；姐姐的 guardNote 带上就清');
}

for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });
console.log(`\n保底：${passed} 组全部通过`);
