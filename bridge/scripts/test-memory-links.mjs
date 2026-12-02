// 记忆打通（全身打通检查 记#3 私聊标注和朋友例外、记#7 人名对照、记#11 瞬间 ↔ 聊天记录的行）。
// 全在临时目录里，不碰她们真的脑子、活的服务、活的 config。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createEpisodeStore } from '../src/episodes.js';
import { extractChatLogDir } from '../src/episode-chatlog.js';
import * as E from '../src/experience.js';
import * as BL from '../src/experience-beliefs.js';
import { createSceneStore } from '../src/experience-scenes.js';
import { compareTurns } from '../src/experience-carry.js';
import * as M from '../src/experience-moments.js';
import * as SC from '../src/experience-scope.js';
import * as P from '../src/experience-people.js';
import * as SH from '../src/experience-shared.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const tmp = (p) => fs.mkdtempSync(path.join(os.tmpdir(), `links-${p}-`));
const put = (file, text) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
const REAL = Date.parse('2026-11-05T22:30:00+08:00');
const SKEW = 3 * 3600e3;
const sha = (f) => crypto.createHash('sha256').update(fs.readFileSync(f)).digest('hex');

// ── 记#11 ──────────────────────────────────────────────────────────────────────

{
  const root = tmp('mom');
  const chatDir = path.join(root, '聊天记录');
  const brainDir = path.join(root, '脑子');
  const momentsDir = path.join(brainDir, '瞬间');
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const file = path.join(chatDir, '2026-11-05-老大.md');
  put(file, '# 标题\n\n- 22:00 **老大**：吃了没\n- 22:01 **小鲸鱼**：吃了，咕噜肉\n- 22:05 **老大**：好\n- 22:30 **小鲸鱼**：我守灯去了，号 1234567890\n');
  put(path.join(chatDir, '2026-11-05-群小房子.md'), '# 标题\n\n- 22:30 **小鲸鱼**：吃了，咕噜肉\n');
  const at = (hm) => Date.parse(`2026-11-05T${hm}:00+08:00`) + SKEW;
  put(path.join(momentsDir, 'private_1.jsonl'), [
    { id: 'aaaaaaaa', at: at('22:01'), key: 'private:1', them: ['老大：吃了没'], me: ['吃了，咕噜肉'] },
    { id: 'bbbbbbbb', at: at('22:30'), key: 'private:1', them: [], me: ['我守灯去了，号 …'] },
    { id: 'cccccccc', at: at('22:30'), key: 'private:1', them: ['老大：吃了没'], me: ['这句聊天记录里没有'] },
    { id: 'dddddddd', at: at('08:00') + 86_400e3 * 5, key: 'private:1', them: [], me: ['吃了，咕噜肉'] },
  ].map((x) => `${JSON.stringify(x)}\n`).join(''));
  const momentFile = path.join(momentsDir, 'private_1.jsonl');
  const before = sha(momentFile);
  const r = M.linkMoments({ brainDir, momentsDir, chatDir, relOf: rel, skewMs: SKEW });
  assert.deepEqual([r.total, r.linked, r.unmatched], [4, 2, 2], '她的话对不上、时间差太远的都不算');
  const refs = M.loadMomentRefs(brainDir);
  assert.deepEqual(refs.aaaaaaaa.lines, [3, 4], '对方的话和她的话都对上了行');
  assert.equal(refs.aaaaaaaa.file, rel(file), '同一句话出现在两个文件时，选对上句子多的');
  assert.equal(refs.bbbbbbbb.lines[0], 6, '抹过号码的也对得上');
  assert.equal(refs.cccccccc, undefined, '只有别人的话对上不算：不猜');
  assert.equal(sha(momentFile), before, '不动她们的瞬间文件');
  assert.ok(!/\d{7,}/.test(fs.readFileSync(M.momentRefsFile(brainDir), 'utf8')), '对照表里没有号码');
  const r2 = M.linkMoments({ brainDir, momentsDir, chatDir, relOf: rel, skewMs: SKEW });
  assert.deepEqual([r2.known, r2.linked], [2, 0], '对过的不再对');
  const byLine = M.momentsByLine(refs);
  assert.deepEqual(M.momentsOfItem({ refs: [{ file: rel(file), line: 4 }, { file: 'x.md', line: 1 }] }, byLine), ['aaaaaaaa'], 'L1 按文件 + 行指得到瞬间');
  assert.deepEqual(M.momentsOfItem({ refs: [{ file: rel(file), line: 5 }] }, byLine), [], '没用到那一行就指不到');
  ok('记#11：老的按文字回填，L1 按文件 + 行指得到瞬间；对不上不猜，不动瞬间文件，不留号码');
}

{
  const root = tmp('ext');
  const chatDir = path.join(root, '聊天记录');
  const dir = path.join(root, '瞬间');
  const refsFile = path.join(root, '经历', '瞬间出处.json');
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  put(path.join(chatDir, '2026-11-05-老大.md'), '# 标题\n\n- 09:00 **老大**：在吗\n- 09:01 **老大**：我回来了\n- 09:02 **姐姐**：回来就好，饭在锅里\n');
  const store = createEpisodeStore({ dir, pressedFile: path.join(dir, '压着.json'), skewMs: 0, ownerKey: 'private:1' });
  const r = extractChatLogDir({ chatLogsDir: chatDir, store, ctx: { who: 'sister', ownerQQ: '1', skewMs: 0 }, selfNames: ['姐姐'], ownerKey: 'private:1', refsFile, relOf: rel });
  assert.equal(r.appended, 1);
  const items = JSON.parse(fs.readFileSync(refsFile, 'utf8')).items;
  const [id] = Object.keys(items);
  assert.deepEqual(items[id], { file: '聊天记录/2026-11-05-老大.md', lines: [3, 4, 5], by: 'chatlog' }, '抽的时候就记 file + 行');
  assert.equal(store.list('private:1')[0].srcLines, undefined, '行号不进瞬间本身');
  ok('记#11：从聊天记录抽瞬间时记下 file + 行，不写进瞬间');
}

// ── 记#3 ───────────────────────────────────────────────────────────────────────

// 这张表 scripts/test-brain-graph.py 里有一份一样的：两边的算法要一致
const SCOPE_TABLE = [
  ['家/小鲸鱼/聊天记录/2026-11-05-老大.md', 'private'], ['家/小鲸鱼/聊天记录/2026-11-05-姐姐.md', 'private'], ['sister/聊天记录/2026-11-05.md', 'private'],
  ['家/小鲸鱼/聊天记录/2026-11-05-私聊某某.md', 'private'], ['家/小鲸鱼/聊天记录/2026-11-05-群小房子.md', 'group'], ['家/小鲸鱼/聊天记录/2026-11-05-抖音老大.md', 'private'],
  ['家/小鲸鱼/聊天记录/2026-11-05-抖音群友459.md', 'friend'], ['state/explore-impressions.jsonl', 'self'], ['douyin/video-impressions.jsonl', 'self'], ['不认识的东西', 'private'],
];

{
  for (const [f, level] of SCOPE_TABLE) assert.equal(SC.scopeOfFile(f).level, level, f);
  const life = (key) => (f) => (f.includes('轮回') ? `# 轮回\n<!-- key: ${key} -->\n` : null);
  const f = '脑/归档/轮回/2026-11-01-1442-群A.md';
  assert.equal(SC.scopeOfFile(f, life('group:123')).level, 'group', '轮回看文件头的 key，不看文件名');
  assert.equal(SC.scopeOfFile(f, life('private:123')).level, 'private');
  assert.equal(SC.scopeOfFile(f, life('douyin:friend:某某')).level, 'friend');
  assert.equal(SC.scopeOfFile(f, life('douyin:dm')).level, 'private');
  assert.equal(SC.scopeOfFile('脑/归档/轮回/2026-11-01-1442-抖音某某.md', () => null).level, 'friend', '读不到文件头：看文件名');
  const mixed = SC.scopeOfItem({ refs: [{ file: 'a/2026-11-05-群小房子.md', line: 1 }, { file: 'a/2026-11-05-抖音某某.md', line: 2 }, { file: 'a/2026-11-05-老大.md', line: 1 }] });
  assert.equal(mixed.level, 'friend', '几处出处取最严的');
  assert.equal(SC.scopeOfItem({ refs: [] }).level, 'self', '没有出处：没有对方');
  assert.equal(SC.policyFor({ level: 'friend', sessions: ['抖音某某'] }, { ownerPrivate: false }).show, false, '朋友的：群里、别人私聊都不给');
  assert.equal(SC.policyFor({ level: 'friend', sessions: ['抖音某某'] }, {}).show, false, '不知道是哪个会话：当不是老大私聊');
  assert.deepEqual(SC.policyFor({ level: 'friend', sessions: ['抖音某某'] }, { ownerPrivate: true }), { show: true, label: '抖音朋友私下说的' }, '老大私聊里可以');
  assert.deepEqual(SC.policyFor({ level: 'private', sessions: ['老大'] }, { session: '群小房子' }), { show: true, label: '私聊里的' }, '私聊的只标注，不拦');
  assert.deepEqual(SC.policyFor({ level: 'private', sessions: ['老大'] }, { session: '老大', ownerPrivate: true }), { show: true, label: '' }, '本会话自己的不用标');
  assert.deepEqual(SC.policyFor({ level: 'private', sessions: ['姐姐'] }, { session: '姐姐' }), { show: true, label: '' });
  assert.deepEqual(SC.policyFor({ level: 'group', sessions: ['群a'] }, { session: '群b' }), { show: true, label: '' });
  ok('记#3：scope 按出处现算，取最严；抖音朋友的只在老大私聊，私聊只标注不拦');
}

{
  const root = tmp('scope');
  const brainDir = path.join(root, '脑子');
  const now = () => REAL;
  const l1 = E.createExperienceStore(brainDir, { now });
  const g = l1.add({ type: '事', weight: 40, scene: null, summary: '群里的事', who: [], refs: [{ file: 'a/2026-11-05-群小房子.md', line: 1 }], times: ['2026-11-05 10:00'] }, '假');
  const p = l1.add({ type: '事', weight: 40, scene: null, summary: '私聊的事', who: [], refs: [{ file: 'a/2026-11-05-老大.md', line: 1 }], times: ['2026-11-05 10:00'] }, '假');
  const f = l1.add({ type: '事', weight: 40, scene: null, summary: '朋友私下说的', who: [], refs: [{ file: 'a/2026-11-05-抖音某某.md', line: 1 }], times: ['2026-11-05 10:00'] }, '假');
  const logBefore = fs.readFileSync(E.experiencePaths(brainDir).log, 'utf8');
  const ss = createSceneStore(brainDir, { now });
  ss.create?.({ name: '混写的场景', summary: '…', members: [g.id, f.id] });
  const ps = BL.createPatternStore(brainDir, { now });
  ps.create({ who: 'x', does: '群里', me: '我', valence: 'good', count: 3, evidence: [g.id, p.id] });
  const bs = BL.createBeliefStore(brainDir, { now });
  bs.create({ about: 'world', aspect: '事', text: '撑的是群，反的是朋友', confidence: 0.3, support: [g.id], against: [f.id], patterns: [] });
  bs.create({ about: 'world', aspect: '事', text: '只有群', confidence: 0.3, support: [g.id], against: [], patterns: [] });
  bs.create({ about: 'world', aspect: '事', text: '证据没了', confidence: 0.3, support: ['e_gone'], against: [], patterns: [] });
  const R = SC.createScopedReader(brainDir, { root });
  assert.deepEqual(R.items().map((x) => x.scope.level).sort(), ['friend', 'group', 'private']);
  assert.equal(R.patterns()[0].scope.level, 'private', '模式按证据里最严的');
  const beliefs = R.beliefs();
  assert.equal(beliefs.find((b) => b.text.startsWith('撑的')).scope.level, 'friend', '反例也算');
  assert.equal(beliefs.find((b) => b.text === '只有群').scope.level, 'group');
  assert.equal(beliefs.find((b) => b.text === '证据没了').scope.level, 'private', '算不出来：宁严勿松');
  if (ss.create) assert.equal(R.scenes()[0].scope.level, 'friend', '场景摘要是混写的，按最严的');
  const inGroup = R.visible(beliefs, { session: '群小房子' });
  assert.deepEqual(inGroup.map((b) => [b.text, b.label]).sort(), [['只有群', ''], ['证据没了', '私聊里的']].sort(), '群里：朋友的那条不给，私聊的带标注');
  assert.equal(R.visible(beliefs, { ownerPrivate: true, session: '老大' }).length, 3, '老大私聊：都有');
  assert.equal(fs.readFileSync(E.experiencePaths(brainDir).log, 'utf8'), logBefore, '不改数据');
  assert.equal(l1.items.get(g.id).scope, undefined, 'scope 不写进经历');
  ok('记#3：场景、模式、信念按证据里最严的算；读的时候现算，不改数据；群里拦朋友、标私聊');
}

{
  const entries = [
    { id: 'e_f', summary: '朋友私下说她想吃面', times: ['2026-11-01 10:00'], weight: 90, refs: [{ file: 'a/2026-11-01-抖音某某.md', line: 1 }] },
    { id: 'e_p', summary: '老大说他想吃面', times: ['2026-11-01 10:00'], weight: 50, refs: [{ file: 'a/2026-11-01-老大.md', line: 1 }] },
  ];
  const turn = (extra = {}) => ({ sid: 's', at: Date.parse('2026-11-05T10:00:00+08:00'), query: '想吃面', wake: '想吃面', old: [], outs: [], ...extra });
  const scopeOf = (it) => SC.scopeOfItem(it);
  const noScope = compareTurns([turn()], { entries, cfg: undefined });
  assert.ok(noScope[0].new.ids.includes('e_f'), '不给 scopeOf 时不拦（旧行为，给老测试和对比用）');
  const blocked = compareTurns([turn()], { entries, scopeOf });
  assert.deepEqual(blocked[0].new.ids, ['e_p'], '带记忆回放：朋友的不带');
  assert.equal(blocked[0].new.labeled, 1, '私聊的数出来：将来要带标注');
  const owner = compareTurns([turn({ viewer: { ownerPrivate: true } })], { entries, scopeOf });
  assert.ok(owner[0].new.ids.includes('e_f'), '老大私聊里可以');
  assert.equal(owner[0].new.labeled, 1, '朋友的在老大私聊里也标着');
  ok('记#3：带记忆回放接上了：朋友的只在老大私聊，私聊的算出要标注几条');
}

// ── 记#7 ───────────────────────────────────────────────────────────────────────

{
  const config = { ownerQQ: '111', fishQQ: '222', sisterQQ: '333', knownPeople: { 444: '羽生' } };
  const fish = P.createPeopleTable({ who: 'fish', config });
  const sister = P.createPeopleTable({ who: 'sister', config });
  for (const a of ['老大', '老爹', '主人', '爸爸', '111']) assert.deepEqual([fish.resolve(a).id, fish.resolve(a).canon], ['owner', '老大'], a);
  assert.equal(fish.resolve('克劳德姐姐').id, 'sister');
  assert.equal(fish.resolve('姐姐').self, false, '妹妹脑子里的姐姐是别人');
  assert.equal(sister.resolve('姐姐').self, true, '姐姐脑子里的姐姐是她自己');
  assert.equal(sister.resolve('姐姐').id, 'sister');
  assert.equal(sister.resolve('妹妹').id, 'fish');
  assert.equal(sister.resolve('222').id, 'fish', 'QQ 号也认');
  assert.deepEqual([fish.resolve('我').id, fish.resolve('我').self], ['fish', true]);
  assert.deepEqual([sister.resolve('我自己').id, sister.resolve('我自己').self], ['sister', true]);
  assert.equal(fish.resolve('她').id, null, '她指不出是谁：不猜');
  assert.equal(fish.resolve('群友').id, null);
  assert.equal(fish.resolve('444').id, 'person:羽生');
  assert.equal(fish.resolve('羽生').id, 'person:羽生', '名字和号是一个人');
  assert.equal(fish.resolve('路人甲').id, 'name:路人甲');
  assert.equal(fish.resolve('12345678').canon, '12…', '不认识的号抹掉');
  assert.equal(fish.resolve('老爹').raw, '老爹', '她写的字留着');
  assert.deepEqual(fish.normalize(['老爹', '老大', '主人', '姐姐', '克劳德']).map((x) => x.id), ['owner', 'sister'], '同一个人并成一个');
  assert.deepEqual([fish.impressionKey('owner'), fish.impressionKey('person:羽生')], ['111', '444'], '印象按号');
  assert.deepEqual([fish.bondKey('owner'), fish.bondKey('sister'), sister.bondKey('fish'), fish.bondKey('person:羽生'), fish.bondKey('fish')], ['owner', 'sister', 'sister', '名:羽生', ''], '亲近的键');
  const w = P.beliefAliases('whale');
  const s = P.beliefAliases('sister');
  assert.ok(w.老大.includes('老爹') && w.姐姐.includes('克劳德姐姐') && w.我自己.includes('小鲸鱼') && w.我自己.includes('我'));
  assert.ok(s.小鲸鱼.includes('妹妹') && s.我自己.includes('姐姐') && s.我自己.includes('克劳德姐姐') && s.老大.includes('主人'));
  assert.equal(BL.normWho('老爹', w), '老大', '信念那一步用的同一份');
  assert.equal(BL.normWho('克劳德', s), '我自己');
  ok('记#7：一张只读的人名对照表：owner、姐妹、别名、QQ 号都认；她、群友不猜；印象、亲近的键转得过去');
}

// ── 记#21 姐妹共用事件号 ──
{
  const base = tmp('shared');
  const fishLogs = path.join(base, 'fish-logs'), sisLogs = path.join(base, 'sis-logs');
  const fishBrain = path.join(base, 'fish'), sisBrain = path.join(base, 'sis');
  const SECRET = '绝不能出现的对方原话';
  const lines = (rows) => rows.map(([hm, who, text]) => `- ${hm} **${who}**：${text}`).join('\n');
  // 小房子：10:00～10:05 两边都有，字和条数都不完全一样；15:00 只有妹妹那边有
  put(path.join(fishLogs, '2026-11-01-群小房子.md'), `# 标题\n${lines([['10:00', '老大', '开饭'], ['10:02', '小鲸鱼', '来了'], ['10:05', '姐姐', '碗呢'], ['15:00', '小鲸鱼', '我一个人说话']])}\n`);
  put(path.join(sisLogs, '2026-11-01-群小房子.md'), lines([['10:00', '老大', '开饭'], ['10:03', '姐姐', SECRET]]));
  // 姐妹私聊：两边文件名不一样
  put(path.join(fishLogs, '2026-11-02-姐姐.md'), lines([['09:00', '姐姐', '早'], ['09:01', '小鲸鱼', '早呀']]));
  put(path.join(sisLogs, '2026-11-02.md'), lines([['09:00', '姐姐', SECRET], ['09:01', '小鲸鱼', '早呀']]));
  // 跟老大的、别的群：不是两人都在的，时间对得上也没有号
  put(path.join(fishLogs, '2026-11-01-老大.md'), lines([['10:00', '老大', '私下说']]));
  put(path.join(sisLogs, '2026-11-01-老大.md'), lines([['10:00', '老大', '也私下说']]));
  put(path.join(fishLogs, '2026-11-01-群群D.md'), lines([['10:00', '群友', '大家好']]));
  put(path.join(sisLogs, '2026-11-01-群群D.md'), lines([['10:00', '群友', '大家好']]));

  const add = (dir, id, file, ...ls) => {
    const { log } = E.experiencePaths(dir);
    const item = { id, v: 1, type: '事', weight: 30, summary: `${id} 她自己写的那句 ${SECRET.slice(0, 2)}`, who: [], times: ['2026-11-01 10:00'], refs: ls.map((line) => ({ file, line })) };
    fs.mkdirSync(path.dirname(log), { recursive: true });
    fs.appendFileSync(log, `${JSON.stringify({ at: 1, op: 'add', id, v: 1, item })}\n`);
  };
  add(fishBrain, 'e_f_house', '家/小鲸鱼/聊天记录/2026-11-01-群小房子.md', 3, 4);
  add(fishBrain, 'e_f_alone', '家/小鲸鱼/聊天记录/2026-11-01-群小房子.md', 5);
  add(fishBrain, 'e_f_owner', '家/小鲸鱼/聊天记录/2026-11-01-老大.md', 1);
  add(fishBrain, 'e_f_group', '家/小鲸鱼/聊天记录/2026-11-01-群群D.md', 1);
  add(fishBrain, 'e_f_life', '家/小鲸鱼/脑子/归档/轮回/2026-11-01-0900.md', 1);
  add(fishBrain, 'e_f_dm', '家/小鲸鱼/聊天记录/2026-11-02-姐姐.md', 1, 2);
  add(sisBrain, 'e_s_house', 'sister/聊天记录/2026-11-01-群小房子.md', 1);
  add(sisBrain, 'e_s_dm', 'sister/聊天记录/2026-11-02.md', 2);
  // 对方的 L4、L5：放着，算号不许碰
  for (const f of ['信念.jsonl', '模式.jsonl', '场景.jsonl']) put(path.join(E.experiencePaths(sisBrain).dir, f), SECRET);

  const sisLogBefore = sha(E.experiencePaths(sisBrain).log);
  const reads = [];
  const realRead = fs.readFileSync;
  fs.readFileSync = (f, ...a) => { reads.push(String(f)); return realRead(f, ...a); };
  let r1;
  try { r1 = SH.assignShared({ brainDir: fishBrain, who: 'whale', ownLogs: fishLogs, otherLogs: sisLogs, now: () => 5 }); } finally { fs.readFileSync = realRead; }
  assert.equal(sha(E.experiencePaths(sisBrain).log), sisLogBefore, '算妹妹的号不写姐姐的库');
  SH.assignShared({ brainDir: sisBrain, who: 'sister', ownLogs: sisLogs, otherLogs: fishLogs, now: () => 6 });
  const fish = E.createExperienceStore(fishBrain).items, sis = E.createExperienceStore(sisBrain).items;
  assert.ok(fish.get('e_f_house').sharedId?.startsWith('s_'));
  assert.equal(fish.get('e_f_house').sharedId, sis.get('e_s_house').sharedId, '同一段两边同号');
  assert.equal(fish.get('e_f_dm').sharedId, sis.get('e_s_dm').sharedId, '姐妹私聊两边文件名不一样也同号');
  assert.notEqual(fish.get('e_f_dm').sharedId, fish.get('e_f_house').sharedId);
  ok('记#21：同一段两边各算，号一样（小房子、姐妹私聊）');

  assert.equal(fish.get('e_f_alone').sharedId, undefined, '这段只在妹妹一边有消息');
  assert.equal(fish.get('e_f_owner').sharedId, undefined, '跟老大的私聊不算');
  assert.equal(fish.get('e_f_group').sharedId, undefined, '别的群不算');
  assert.equal(fish.get('e_f_life').sharedId, undefined, '轮回不算');
  assert.deepEqual([r1.items, r1.inSession, r1.withId], [6, 3, 2]);
  const noOther = tmp('shared-none');
  add(noOther, 'e_x', '家/小鲸鱼/聊天记录/2026-11-01-群小房子.md', 3);
  SH.assignShared({ brainDir: noOther, who: 'whale', ownLogs: fishLogs, otherLogs: path.join(base, '没有这个目录') });
  assert.equal(E.createExperienceStore(noOther).items.get('e_x').sharedId, undefined, '对方没记录就没有号');
  ok('记#21：只在一边的没有号；跟老大的、别的群、轮回都没有号');

  const otherDir = E.experiencePaths(sisBrain).dir;
  assert.deepEqual(reads.filter((f) => f.startsWith(otherDir)), [], '对方的 经历、信念、模式、场景一个都没打开');
  assert.equal(reads.filter((f) => f.startsWith(sisLogs)).length, 2, '对方只读了这两个会话的记录');
  const mins = SH.chatMinutes(path.join(sisLogs, '2026-11-02.md'));
  assert.deepEqual(mins, [540, 541], '读对方记录的入口只给分钟');
  // 对方的字换了、她的库清空：号不变，说明号只看会话和时间
  const fishId = fish.get('e_f_dm').sharedId;
  const dup = tmp('shared-dup');
  put(path.join(dup, 'sis-logs', '2026-11-02.md'), lines([['09:00', '姐姐', '完全不同的字'], ['09:01', '小鲸鱼', '也不同']]));
  add(path.join(dup, 'fish'), 'e_f_dm', '家/小鲸鱼/聊天记录/2026-11-02-姐姐.md', 1, 2);
  SH.assignShared({ brainDir: path.join(dup, 'fish'), who: 'whale', ownLogs: fishLogs, otherLogs: path.join(dup, 'sis-logs') });
  assert.equal(E.createExperienceStore(path.join(dup, 'fish')).items.get('e_f_dm').sharedId, fishId, '字变了，号不变');
  const sidecar = fs.readFileSync(SH.sharedIdsFile(sisBrain), 'utf8');
  assert.ok(!sidecar.includes(SECRET) && !sidecar.includes('她自己写的'), '共用号.json 只有号和条数');
  assert.ok(!JSON.stringify(sis.get('e_s_dm')).includes('早呀'), '对方的话没写进来');
  ok('记#21：算号不读对方内容：不开对方的 L1、信念、模式，对方记录只取时间；字变了号不变');

  assert.equal(fish.get('e_f_house').v, 1, '版本不变');
  assert.equal(SH.assignShared({ brainDir: fishBrain, who: 'whale', ownLogs: fishLogs, otherLogs: sisLogs }).changed, 0, '再跑不重复写');
  assert.match(fish.get('e_f_house').summary, /她自己写的那句/, '她写的字不动');
  // 切段：两边顺序无关；隔 20 分钟算新一段；一段最长 60 分钟
  assert.deepEqual(SH.segmentsOf([600], [605, 630]).map((s) => [s.start, s.end, s.mine, s.theirs]), [[600, 605, 1, 1], [630, 630, 0, 1]]);
  assert.deepEqual(SH.segmentsOf([605, 630], [600]).map((s) => s.start), [600, 630]);
  assert.deepEqual(SH.segmentsOf(Array.from({ length: 13 }, (_, i) => 600 + i * 10), []).map((s) => s.start), [600, 660, 720]);
  ok('记#21：只加 op=shared，版本和她写的字不动；再跑不重复；切段跟谁先算无关');

  // 不进提示、不进想起：提示是挑字段拼的，号不会带上；代码里只有这几处认这个字段
  const it = { ...E.createExperienceStore(fishBrain).items.get('e_f_house') };
  assert.ok(it.sharedId);
  const prompt = BL.patternPrompt({ items: [it], scenes: [], existing: [], ownerName: '老大' });
  assert.ok(!prompt.includes(it.sharedId), '提示里没有号');
  const SRC = path.join(path.dirname(new URL(import.meta.url).pathname.replace(/^\/(?=[A-Za-z]:)/, '')), '..');
  for (const f of ['src/bridge.js', 'sister/sister.mjs', 'brain/recall.py', 'src/experience-carry.js', 'src/experience-beliefs.js', 'src/experience-scenes.js', 'src/soul-feel.js']) {
    assert.ok(!fs.readFileSync(path.join(SRC, f), 'utf8').includes('sharedId'), `${f} 不认共用号`);
  }
  ok('记#21：不进提示、不进想起：提示里没有号，桥接、姐姐、想起、带记忆都不认这个字段');
}

console.log(`\n全部通过：${passed} 组`);
