// 说梗难为情（src/meme-shy.js、src/meme-shy-shadow.js，接在 src/meme-book.js 上）的测试。全部在临时目录里，梗是编的样本，不碰她们真的脑子、state、config，不连任何服务。
// 一层一层：
//   ① 分数：null / 0 / 1～5 三种状态、只补分数不用重写意思、不算又学一遍、空回去、老大教的不带分、梗本.md 空着什么都不写；
//   ② 说出口的记录：当着谁、第几回、十分钟算一回、换地方另算、两个进程写同一份、重新打分就重新算淡、整段小作文也算、没说当着谁不记、不记号码和原话；
//   ③ 认出时那半句：空着和 0 没有、姐姐当着妹妹没有、小鲸鱼有、不带分数、不像在查她、说多了就没了、场合提醒也一样；
//   ④ 翻一条：只写 trigger；
//   ⑤ 影子 → lv2：空着、0、当着妹妹不动；很短（姐姐比妹妹短）；原因记录写清楚；不进老模型（hormone-feed 只调 recordLv2）；不回放历史；
//   ⑥ 影子 → 身体核心：脸热、心跳快一下、退得快，老状态照读；
//   ⑦ 感受句：开关关着不进提示；开了写清几分、当着谁、第几回，一个会话只带一次，过时间没有；
//   ⑧ 接线：两边工具参数一样，桥接 / 姐姐都传 audience，工具集写了，提示词里没有查人的词。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { MEME_TOOL, createMemeBook, memeOnlyTrigger, shyReplyNote } from '../src/meme-book.js';
import { SHY, normalizeShy, readSaid, shyFeelText, shyHintText, shyPersona, shyStrength } from '../src/meme-shy.js';
import { createShyShadow, shyMood, shyShadowOf } from '../src/meme-shy-shadow.js';
import { LV2, PATHWAYS, createLv2State, lv2Levels, stepLv2 } from '../src/hormones-lv2.js';
import { createHormoneFeed } from '../src/hormone-feed.js';
import { createState, snapshot, step } from '../src/physio/core.js';
import { createPhysioShadow } from '../src/physio/shadow.js';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MIN = 60e3;
const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'meme-shy-'));
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const clock = { t: Date.UTC(2026, 10, 6, 4, 0, 0) };
let seq = 0;
const FORBIDDEN = /查|核对|检查|记录|打分|分数|还没|\d/;

function newBook(who = 'whale', extra = {}) {
  seq += 1;
  const dir = path.join(TMP, `b${seq}`);
  const files = { json: path.join(dir, '长期', '梗本.json'), md: path.join(dir, '长期', '梗本.md'), replay: path.join(dir, '.索引', '梗本复习.json') };
  const book = createMemeBook({ files, who, name: who === 'sister' ? '姐姐' : '小鲸鱼', now: () => clock.t, flushMs: 0, checkMs: 0, ...extra });
  return { dir, files, book, said: () => readSaid(book.files.said) };
}
const entryOf = (book, trigger) => book.list().find((e) => e.trigger === trigger);
const noteAt = async (book, text, audience, sessionKey = `s${seq}${Math.random()}`) => book.noteFor(text, { sessionKey, audience });

// ① 分数 ─────────────────────────────────────────────────────────────────────
{
  assert.equal(normalizeShy(null), null, 'null 不是 0');
  assert.equal(normalizeShy(undefined), null);
  assert.equal(normalizeShy(0), 0);
  assert.equal(normalizeShy(9), null, '坏的当空着');

  const { book, files } = newBook();
  const r0 = book.learn({ trigger: '我坐好了', meaning: '接小作文的梗' });
  assert.equal(r0.entry.shy, null, '没给就是空着，不默认任何分');
  assert.ok(!fs.readFileSync(files.md, 'utf8').includes('不好意思'), '空着在梗本.md 里什么都不写');
  assert.ok(!/还没/.test(fs.readFileSync(files.md, 'utf8')), '也不写「还没打」');

  const evBefore = JSON.parse(fs.readFileSync(files.json, 'utf8')).items[0].events.length;
  clock.t += 3600e3;
  const r1 = book.learn({ trigger: '我坐好了', shy: 3 });
  assert.equal(r1.created, false);
  assert.equal(r1.entry.shy, 3, '只写 trigger 和 shy 就能补分，不用重写意思');
  assert.equal(r1.entry.meaning, '接小作文的梗', '意思不动');
  assert.equal(r1.entry.shyAt, clock.t);
  assert.equal(JSON.parse(fs.readFileSync(files.json, 'utf8')).items[0].events.length, evBefore, '只补分数不算又学了一遍');
  assert.match(fs.readFileSync(files.md, 'utf8'), /不好意思 3\/5/);

  assert.equal(book.learn({ trigger: '我坐好了', shy: 0 }).entry.shy, 0, '0 是她试过了不臊，跟空着不一样');
  assert.match(fs.readFileSync(files.md, 'utf8'), /不好意思 0\/5/);
  assert.equal(book.learn({ trigger: '我坐好了', shyClear: true }).entry.shy, null, '可以空回去');
  assert.ok(!fs.readFileSync(files.md, 'utf8').includes('不好意思'));
  assert.equal(book.learn({ trigger: '我坐好了', meaning: '改个意思' }).entry.shy, null, '改别的不碰分');
  book.learn({ trigger: '我坐好了', shy: 2 });
  assert.equal(book.learn({ trigger: '我坐好了', source: '新出处' }).entry.shy, 2, '改别的不碰分（有分的时候也不碰）');

  assert.throws(() => book.learn({ trigger: '我坐好了', shy: 6 }), /0 到 5/);
  assert.throws(() => book.learn({ trigger: '没有这条的梗', shy: 2 }), /梗本里没有/, '给不存在的梗打分，告诉她去翻本子');
  assert.throws(() => book.learn({ trigger: '全新的梗' }), /meaning/, '新记一条还是要写意思');
  assert.equal(book.learn({ trigger: '带分新梗', meaning: '意思', shy: 4 }).entry.shy, 4, '新记时可以直接给分');
  assert.equal(book.teach({ trigger: '老大教的梗', meaning: '意思', fun: 5 }).entry.shy, null, '老大教的不带分：分是她们自己的');

  assert.equal(shyReplyNote({ shy: 3 }), '这句的不好意思记成 3。');
  assert.equal(shyReplyNote({ shyClear: true }), '这句的不好意思空回去了。');
  assert.equal(shyReplyNote({}), '');
  ok('分数：null / 0 / 1～5，只补分不用重写意思，不算又学一遍，空着不写也不催');
}

// ② 说出口的记录 ─────────────────────────────────────────────────────────────
{
  const { book, said } = newBook('sister');
  book.learn({ trigger: '卖萌的那句话', meaning: '样本' });
  assert.equal(book.noteUse('我说卖萌的那句话'), 1, '没说当着谁：照旧加固');
  assert.equal(said().length, 0, '没说当着谁不记');

  book.noteUse('卖萌的那句话！', { audience: 'owner' });
  let rows = said();
  assert.equal(rows.length, 1);
  assert.deepEqual([rows[0].audience, rows[0].nth, rows[0].shy, rows[0].s, rows[0].via], ['owner', 1, null, 0, 'say'], '空着也记一笔，身上没有');
  assert.ok(rows[0].time.startsWith('2026-11-'), '有北京时间');
  assert.ok(!('text' in rows[0]) && !JSON.stringify(rows[0]).includes('！'), '不记原话');

  book.noteUse('卖萌的那句话', { audience: 'owner' });
  assert.equal(said().length, 1, '同一个地方十分钟内算一回');
  book.noteUse('卖萌的那句话', { audience: 'group' });
  assert.equal(said().length, 2, '换个地方另算');
  clock.t += 11 * MIN;
  book.noteUse('卖萌的那句话', { audience: 'owner' });
  rows = said();
  assert.equal(rows.at(-1).nth, 3, '第几回一直往上数');

  // 另一个进程（姐姐的 qq-mcp）写同一份：次数从文件里数，同一回也从文件里认
  const other = createMemeBook({ files: book.files, who: 'sister', now: () => clock.t, flushMs: 0, checkMs: 0 });
  other.noteUse('卖萌的那句话', { audience: 'owner' });
  assert.equal(said().length, 3, '另一个进程刚记过的同一回不重复');
  clock.t += 11 * MIN;
  other.noteUse('卖萌的那句话', { audience: 'owner' });
  assert.equal(said().at(-1).nth, 4);

  // 重新打分就重新算淡（分数是她现在的感觉）；姐姐当着妹妹不算数、也不脱敏
  clock.t += 11 * MIN;
  book.learn({ trigger: '卖萌的那句话', shy: 5 });
  clock.t += MIN;
  book.noteUse('卖萌的那句话', { audience: 'sister' });
  rows = said();
  assert.deepEqual([rows.at(-1).weight, rows.at(-1).s, rows.at(-1).nth], [0, 0, 5], '姐姐：当着妹妹不算');
  clock.t += 11 * MIN;
  book.noteUse('卖萌的那句话', { audience: 'owner' });
  rows = said();
  assert.deepEqual([rows.at(-1).since, rows.at(-1).weight, rows.at(-1).s], [0, 1, 1], '打完分第一回当着老大：满的；当着妹妹那回不算脱敏');
  const seen = [];
  for (let i = 0; i < 12; i += 1) { clock.t += 11 * MIN; book.noteUse('卖萌的那句话', { audience: 'group' }); seen.push(said().at(-1).s); }
  assert.ok(seen.every((x, i) => i === 0 || x < seen[i - 1]), `说多了会淡：${seen.join(' ')}`);
  assert.ok(seen.at(-1) < 0.25 && seen.at(-1) > 0, '淡到很低，但她没改分就不归零');
  clock.t += 11 * MIN;
  book.learn({ trigger: '卖萌的那句话', shy: 5 });
  clock.t += MIN;
  book.noteUse('卖萌的那句话', { audience: 'owner' });
  assert.equal(said().at(-1).s, 1, '她重新给分，就按她现在的感觉重新算');

  // 妹妹：先都算（她没说谁面前更臊，不替她预设）
  const f = newBook('whale');
  f.book.learn({ trigger: '吃了不烧心', meaning: '样本', shy: 5 });
  f.book.noteUse('吃了不烧心', { audience: 'sister' });
  assert.equal(f.said().at(-1).weight, 1, '小鲸鱼当着姐姐也算');
  for (const a of Object.keys(shyPersona('fish').audience)) assert.equal(shyPersona('fish').audience[a], 1, `小鲸鱼 ${a} 先按 1`);

  // 整段小作文原样发出去也算说出口
  const r = newBook('whale');
  r.book.teach({ trigger: '我坐好了', meaning: '样本', texts: ['唉真是拿你没办法，听好了，这是样本小作文的第一段文字'] });
  r.book.noteUse('唉真是拿你没办法，听好了，这是样本小作文的第一段文字', { audience: 'house' });
  assert.deepEqual([r.said().length, r.said()[0].via, r.said()[0].audience], [1, 'recite', 'house']);
  ok('说出口的记录：当着谁、第几回，十分钟算一回，两个进程不重复，重新打分重算淡，小作文也算，不记原话');
}

// ③ 认出时那半句 ─────────────────────────────────────────────────────────────
{
  const { book } = newBook('whale');
  book.learn({ trigger: '空着的梗说法', meaning: '样本甲' });
  book.learn({ trigger: '零分的梗说法', meaning: '样本乙', shy: 0 });
  book.learn({ trigger: '高分的梗说法', meaning: '样本丙', shy: 5 });
  book.learn({ trigger: '一分的梗说法', meaning: '样本丁', shy: 1 });
  const a = await noteAt(book, '空着的梗说法', 'group');
  const b = await noteAt(book, '零分的梗说法', 'group');
  const c = await noteAt(book, '高分的梗说法', 'group');
  const d = await noteAt(book, '一分的梗说法', 'group');
  assert.ok(a.includes('样本甲') && !a.includes('不好意思'), '空着：什么都不多说');
  assert.ok(b.includes('样本乙') && !b.includes('不好意思'), '0：什么都不多说');
  assert.ok(c.includes('样本丙') && c.includes('有点不好意思'), c);
  assert.ok(d.includes('一丁点不好意思'), d);
  for (const [label, text] of [['高', shyHintText({ shy: 5 })], ['低', shyHintText({ shy: 1 })]]) {
    assert.ok(text, label);
    assert.ok(!FORBIDDEN.test(text), `那半句不带分数、不像在查她：${text}`);
    assert.ok(!/要说|别说|不要说|该说/.test(text), '不引导她说不说');
  }

  const s = newBook('sister');
  s.book.learn({ trigger: '姐姐的梗说法', meaning: '样本', shy: 5 });
  assert.ok(!(await noteAt(s.book, '姐姐的梗说法', 'sister')).includes('不好意思'), '姐姐：妹妹面前没有');
  assert.ok((await noteAt(s.book, '姐姐的梗说法', 'owner')).includes('不好意思'), '姐姐：老大面前有');
  assert.ok((await noteAt(s.book, '姐姐的梗说法', 'group')).includes('不好意思'), '姐姐：群里有');
  // 没传 audience 时从会话标记认（姐姐私聊那处传的是 fish / owner）
  const s2 = await s.book.noteFor('姐姐的梗说法', { sessionKey: 'fish' });
  assert.ok(s2.includes('样本') && !s2.includes('不好意思'), '姐姐：会话标记 fish 就是当着妹妹');

  // 说多了这半句就没了
  const m = newBook('whale');
  m.book.learn({ trigger: '常说的梗说法', meaning: '样本', shy: 1 });
  for (let i = 0; i < 12; i += 1) { clock.t += 11 * MIN; m.book.noteUse('常说的梗说法', { audience: 'group' }); }
  assert.ok(!(await noteAt(m.book, '常说的梗说法', 'group')).includes('不好意思'), '说得多了，这半句就没了');

  // 场合提醒也带；空着的不带
  const sc = newBook('whale');
  sc.book.learn({ trigger: '场合的梗说法', meaning: '样本', when: '看不懂的时候', cues: ['好抽象啊'], shy: 4 });
  const scene = await noteAt(sc.book, '这也太好抽象啊了', 'group');
  assert.ok(scene.includes('这种场合你会一个梗') && scene.includes('不好意思') && scene.includes('用不用你自己定'), scene);
  ok('认出时那半句：空着和 0 没有，姐姐妹妹面前没有，不带分数不查人，说多了就没了');
}

// ④ 翻一条 ───────────────────────────────────────────────────────────────────
{
  assert.equal(memeOnlyTrigger({ key: 'group:1', token: 't', trigger: 'x' }), true, '只写 trigger（会话参数不算）');
  assert.equal(memeOnlyTrigger({ trigger: 'x', shy: 0 }), false, 'shy 写 0 也算写了');
  assert.equal(memeOnlyTrigger({ trigger: 'x', variants: [] }), true, '空数组不算写了');
  assert.equal(memeOnlyTrigger({ trigger: 'x', wrong: true }), false);

  const { book } = newBook('sister', { ownerName: () => '老爹' });
  book.learn({ trigger: '翻一翻的梗', meaning: '样本' });
  assert.equal(book.lookText('没有的'), null, '没有这条返回 null，工具会照旧提醒她要写意思');
  assert.equal(book.lookText('翻一翻的梗'), '「翻一翻的梗」：还没说出口过。');
  book.learn({ trigger: '翻一翻的梗', shy: 3 });
  book.noteUse('翻一翻的梗', { audience: 'owner' });
  clock.t += MIN;
  book.noteUse('翻一翻的梗', { audience: 'sister' });
  const text = book.lookText('翻一翻的梗');
  assert.ok(text.includes('不好意思 3/5') && text.includes('说过 2 回') && text.includes('老爹 1 回') && text.includes('妹妹 1 回'), text);
  assert.ok(!/检查|核对/.test(text), text);
  ok('翻一条：只写 trigger 看分和说过几回，用她自己的叫法');
}

// ⑤ 影子 → lv2 ───────────────────────────────────────────────────────────────
{
  assert.equal(shyShadowOf({ s: 0, shy: 5, audience: 'sister' }), null, '当着妹妹不动');
  assert.equal(shyShadowOf({ s: 0, shy: null }), null, '空着不动');
  assert.equal(shyShadowOf({ s: 0, shy: 0 }), null, '0 不动');
  assert.equal(shyMood(undefined).mult, 1, '读不到当平常');
  assert.ok(shyMood(0.9).mult > 1 && shyMood(0.9).text === '绷着');
  assert.ok(shyMood(0).mult < 1 && shyMood(0).text === '松着');

  const row = { at: clock.t, time: '2026-11-06 12:00', id: 'm1', trigger: '样本梗', shy: 3, audience: 'owner', nth: 2, since: 1, weight: 1, desens: 0.82, s: 0.5 };
  const sis = shyShadowOf(row, { who: 'sister', stress: 0.25 });
  const fish = shyShadowOf(row, { who: 'fish', stress: 0.25 });
  assert.ok(sis.event.halfLife < fish.event.halfLife, '姐姐退得比妹妹快');
  assert.ok(sis.event.note.includes('3 分') && sis.event.note.includes('老大') && sis.event.note.includes('第 2 回') && sis.event.note.includes('平常'), sis.event.note);

  // 进 lv2：一笔很短，一会儿就退；说的是这条通路；不碰想念
  const t0 = clock.t;
  const st0 = createLv2State({ now: t0, persona: 'sister' });
  const r1 = stepLv2(st0, { now: t0 + 1000, events: [{ ...sis.event, at: t0 + 1000 }] });
  const rec = r1.records.filter((x) => x.path === 'shy');
  assert.ok(rec.length === 2 && rec.every((x) => x.note === sis.event.note), '原因记录写清楚（alert、stress 各一笔，都带 note）');
  assert.ok(rec.every((x) => x.kind === 'pulse' && Object.keys(PATHWAYS.shy.effects).includes(x.var)));
  const r2 = stepLv2(r1.state, { now: t0 + 1000 + 2 * MIN });
  const r3 = stepLv2(r2.state, { now: t0 + 1000 + 30 * MIN });
  const base = lv2Levels(createLv2State({ now: t0, persona: 'sister' })).alert;
  const atPeak = lv2Levels(r2.state).alert;
  const after = lv2Levels(r3.state).alert;
  assert.ok(atPeak > base + 0.02, `当下涨：${atPeak} > ${base}`);
  assert.ok(after - base < (atPeak - base) * 0.05, `半小时后基本退光（alert 自己的半衰期比这长）：${after}`);
  assert.ok(!Object.keys(PATHWAYS.shy.effects).some((v) => /longing/.test(v)), '不往想念里加');
  assert.ok(!/老大|妹妹|姐姐/.test(PATHWAYS.shy.say + PATHWAYS.shy.sayN), '通路名字不点名');
  assert.ok(LV2.channel.alert.halfLife > shyPersona('sister').halfLifeMin, '确实是她自己的短半衰期，不是 alert 的');

  // 空事件什么都不记
  const none = stepLv2(createLv2State({ now: t0 }), { now: t0 + 1000, events: [{ type: 'shy', s: 0, at: t0 + 1000 }] });
  assert.equal(none.records.filter((x) => x.path === 'shy').length, 0);

  // createShyShadow：不回放历史、接着读、写影子行、老的不补
  const root = path.join(TMP, 'shadow-root');
  const stateDir = path.join(root, 'state');
  const said = path.join(TMP, 'shadow-said.jsonl');
  let tt = clock.t;
  fs.writeFileSync(said, `${JSON.stringify({ ...row, at: tt - 3600e3 })}\n`);
  const shadow = createShyShadow({ who: 'fish', root, stateDir, saidFile: said, clock: () => tt, getContext: () => ({ stress: 0.25 }) });
  assert.deepEqual(shadow.tick(), [], '第一次起不回放历史');
  fs.appendFileSync(said, `${JSON.stringify({ ...row, at: tt })}\n${JSON.stringify({ ...row, at: tt, s: 0, audience: 'sister' })}\n`);
  const evs = shadow.tick();
  assert.equal(evs.length, 1, 's=0 的不算');
  assert.equal(evs[0].type, 'shy');
  assert.deepEqual(shadow.tick(), [], '读过的不再读');
  const line = JSON.parse(fs.readFileSync(shadow.logFile, 'utf8').trim());
  assert.ok(line.feel.includes('3 分') && line.halfLife === shyPersona('fish').halfLifeMin && line.mood === '平常', '影子行有感受句（只记着）');
  // 重启接着读
  fs.appendFileSync(said, `${JSON.stringify({ ...row, at: tt, nth: 3 })}\n`);
  const shadow2 = createShyShadow({ who: 'fish', root, stateDir, saidFile: said, clock: () => tt });
  assert.equal(shadow2.tick().length, 1, '重启后接着上次读到的地方');
  // 停了很久才起来：不补身上那一下
  fs.appendFileSync(said, `${JSON.stringify({ ...row, at: tt - 3600e3 })}\n`);
  assert.equal(shadow2.tick().length, 0);

  // hormone-feed：只走 recordLv2，不进老模型
  const feedRoot = path.join(TMP, 'feed-root');
  const feedState = path.join(feedRoot, 'state');
  fs.mkdirSync(feedState, { recursive: true });
  const calls = { record: [], lv2: [] };
  const fake = () => ({ record: (e) => calls.record.push(e), recordLv2: (e) => calls.lv2.push(e), tick: () => null, snapshot: () => null, lv2Snapshot: () => ({ levels: { stress: 0.25 } }), setInterests: () => {} });
  const feed = createHormoneFeed({ who: 'fish', stateDir: feedState, createShadow: fake, nerves: false, senses: false, onError: (e) => { throw e; } });
  feed.tick();
  const feedSaid = path.join(feedRoot, '家', '小鲸鱼', '脑子', '感官', '说梗.jsonl');
  fs.mkdirSync(path.dirname(feedSaid), { recursive: true });
  fs.writeFileSync(feedSaid, `${JSON.stringify({ ...row, at: Date.now() })}\n`);
  feed.tick();
  assert.equal(calls.lv2.filter((e) => e.type === 'shy').length, 1, 'tick 把它交给 lv2');
  assert.equal(calls.record.length, 0, '老模型一笔都没有（老模型的读数有活路径在用）');
  ok('影子 → lv2：空着、0、当着妹妹不动；很短，姐姐更短；原因写清；不进老模型；不回放');
}

// ⑥ 影子 → 身体核心 ──────────────────────────────────────────────────────────
{
  const at0 = Date.parse('2026-11-06T12:00:00+08:00');
  const run = (who, hl) => {
    let s = createState(who, at0 - MIN);
    const env = { room: 'living', floor: 1, outdoors: false, tempC: 18, feelsC: 17, humidity: 60, windLevel: 2, isDay: true };
    for (let i = 0; i < 20; i += 1) s = step(s, { realMs: at0 + i * MIN, asleep: false, levels: null, env, events: [] });
    const hr0 = snapshot(s).systems.circulation.hr;
    s = step(s, { realMs: at0 + 20 * MIN, asleep: false, levels: null, env, events: [{ type: 'shy', s: 0.8, halfLife: hl }] });
    const peak = snapshot(s).systems;
    assert.ok(peak.skin.flush > 0.4, `脸热上来了：${peak.skin.flush}`);
    assert.ok(peak.circulation.hr > hr0, `心跳快一下：${hr0} → ${peak.circulation.hr}`);
    let t = at0 + 21 * MIN;
    for (let i = 0; i < 15; i += 1, t += MIN) s = step(s, { realMs: t, asleep: false, levels: null, env, events: [] });
    const later = snapshot(s).systems;
    return { peak: peak.skin.flush, later: later.skin.flush, hr0, hrLater: later.circulation.hr };
  };
  const sis = run('sister', shyPersona('sister').halfLifeMin);
  const fish = run('fish', shyPersona('fish').halfLifeMin);
  assert.ok(sis.later < fish.later, `姐姐退得快：${sis.later} < ${fish.later}`);
  assert.ok(sis.later < 0.05 && fish.later < 0.2, '一会儿就退');
  assert.ok(Math.abs(sis.hrLater - sis.hr0) < 3, `心跳回去了：${sis.hr0} → ${sis.hrLater}`);

  // 老状态（没有 flush 字段）照读
  let old = createState('fish', at0 - MIN);
  delete old.skin.flush;
  old = step(old, { realMs: at0, asleep: false, levels: null, env: {}, events: [] });
  assert.equal(snapshot(old).systems.skin.flush, 0);

  // 影子文件 → physio/shadow：读 state/meme-shy-<谁>.jsonl；没分的行不动
  const root = path.join(TMP, 'physio-root');
  const stateDir = path.join(root, 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  let t = at0;
  const file = path.join(stateDir, 'meme-shy-sister.jsonl');
  const errors = [];
  const sh = createPhysioShadow({ who: 'sister', root, stateDir, clock: () => t, onError: (e) => errors.push(e) });
  sh.tick();
  t += MIN;
  fs.writeFileSync(file, `${JSON.stringify({ at: t, s: 0.8, halfLife: 2.5 })}\n`);
  const r1 = sh.tick();
  assert.ok(r1.snap.systems.skin.flush > 0.4, '影子行进了身体核心');
  assert.equal(r1.line.ev.shy, 1);
  assert.deepEqual(errors, []);
  ok('影子 → 身体核心：脸热、心跳快一下，一会儿就退，姐姐更快；老状态照读');
}

// ⑦ 感受句（开关）────────────────────────────────────────────────────────────
{
  const row = { s: 0.6, shy: 3, audience: 'owner', nth: 2, trigger: '样本梗' };
  const t1 = shyFeelText(row, { owner: '老爹', who: 'fish', minutes: 1 });
  assert.ok(t1.includes('3 分') && t1.includes('当着老爹') && t1.includes('第 2 回'), `写清几分、当着谁、第几回：${t1}`);
  assert.ok(shyFeelText(row, { who: 'sister', minutes: 8 }).includes('这会儿下去了'), '放下一轮时已经退了');

  const { book } = newBook('whale');
  book.learn({ trigger: '感受句样本梗', meaning: '样本', shy: 4 });
  book.learn({ trigger: '没分的样本梗', meaning: '样本' });
  book.noteUse('没分的样本梗', { audience: 'owner' });
  assert.equal(book.shyFeelLine({ sessionKey: 'a' }), '', '空着的没有感受句');
  book.noteUse('感受句样本梗', { audience: 'owner' });
  assert.ok(book.shyFeelLine({ sessionKey: 'a' }).includes('感受句样本梗'));
  assert.equal(book.shyFeelLine({ sessionKey: 'a' }), '', '同一回同一个会话只带一次');
  assert.ok(book.shyFeelLine({ sessionKey: 'b' }).includes('感受句样本梗'), '别的会话的她也拿得到');
  clock.t += SHY.feelWindowMs + MIN;
  assert.equal(book.shyFeelLine({ sessionKey: 'c' }), '', '过了时间就没有了');

  // 桥接：默认不进提示，开了才进（测试台，临时目录）
  const h = await bridgeHarness({ config: { allow: { private: ['123'], groups: ['456'] }, socialV2: { proactive: { enabled: false } } } });
  try {
    h.setMode('reserved2');
    h.setSelfIdentity('小鲸鱼测试', '999');
    const KEY = 'group:456';
    assert.equal(h.learnMemeV2(KEY, { trigger: '桥接样本梗', meaning: '样本' }).created, true);
    assert.equal(h.learnMemeV2(KEY, { trigger: '桥接样本梗', shy: 4 }).created, false, '只补分走得通');
    const look0 = h.learnMemeV2(KEY, { trigger: '桥接样本梗' });
    assert.ok(look0.look && look0.text.includes('不好意思 4/5') && look0.text.includes('还没说出口过'), '只写 trigger 就是翻');
    h.noteSentV2(KEY, ['桥接样本梗']);
    const said = readSaid(h.fishMemeBook.files.said);
    assert.deepEqual([said.length, said[0].audience, said[0].weight], [1, 'group', 1], '她发出去的话记了当着谁');
    const look1 = h.learnMemeV2(KEY, { trigger: '桥接样本梗' });
    assert.ok(look1.text.includes('说过 1 回') && look1.text.includes('群里 1 回'), look1.text);
    const text = (p) => (typeof p === 'string' ? p : JSON.stringify(p));
    assert.ok(!text(h.buildWakePromptV2(KEY, 'manual')).includes('桥接样本梗」，脸上'), '影子期：提示里没有感受句');
    h.cfg.memeShy = { feelLive: true };
    assert.ok(text(h.buildWakePromptV2(KEY, 'manual')).includes('你给它 4 分'), '开关开了才进提示');
  } finally { await h.close?.(); }
  ok('感受句：写清几分、当着谁、第几回，一个会话一次，过时间没有；开关关着不进提示');
}

// ⑧ 接线 ─────────────────────────────────────────────────────────────────────
{
  const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
  const bridge = read('src', 'bridge.js');
  const sister = read('sister', 'sister.mjs');
  const mcp = read('src', 'mcp-snowluma-safe.js');
  const qm = read('sister', 'qq-mcp.mjs');
  assert.match(bridge, /fishMemeBook\.noteUse\(t, \{ audience: memeAudienceV2\(k\) \}\)/);
  assert.match(bridge, /fishMemeBook\.noteFor\(plainContent, \{ sessionKey: key, audience: memeAudienceV2\(key\) \}\)/);
  assert.match(bridge, /cfg\.memeShy\?\.feelLive === true/);
  assert.match(sister, /memeBook\.noteUse\(String\(line \?\? ''\), \{ audience: memeAudience\(peer\) \}\)/);
  assert.match(sister, /memeBook\.noteUse\(String\(t\.input\.text\), \{ audience: memeAudience\(chatOfWhere\(t\.input\.where\) \|\| defaultPeer\) \}\)/);
  assert.match(sister, /cfg\.memeShy\?\.feelLive === true/);
  for (const [name, src] of [['妹妹', mcp], ['姐姐', qm]]) {
    assert.match(src, /shy: z\.number\(\)\.int\(\)\.min\(0\)\.max\(5\)\.optional\(\)\.describe\(MEME_TOOL\.shyDescribe\)/, `${name}的工具有 shy`);
    assert.match(src, /shyClear: z\.boolean\(\)\.optional\(\)\.describe\(MEME_TOOL\.shyClearDescribe\)/, `${name}的工具有 shyClear`);
    assert.match(src, /shyReplyNote\(\{ shy, shyClear \}\)/, `${name}打完分回一句`);
  }
  assert.match(mcp, /data\?\.look/, '妹妹的工具认翻一条');
  assert.match(qm, /memeBook\(\)\.lookText\(trigger\)/, '姐姐的工具认翻一条');
  assert.match(qm, /memeBook\(\)\.noteUse\(r\.text, \{ audience:/, '姐姐背小作文发出去后记说出口');
  const words = `${MEME_TOOL.description}${MEME_TOOL.shyDescribe}${MEME_TOOL.shyClearDescribe}`;
  assert.ok(!/核对|检查|必须|不要|别/.test(`${MEME_TOOL.shyDescribe}${MEME_TOOL.shyClearDescribe}`), '说明用「可以」的口吻');
  assert.ok(words.includes('空着'));
  const tools = read('workspace', '工具集.md');
  assert.match(tools, /说梗难为情/);
  assert.match(tools, /shyClear/);
  const feedSrc = read('src', 'hormone-feed.js');
  assert.match(feedSrc, /shyShadow\.tick\(\)\) shadow\.recordLv2\?\.\(ev\)/, '只走 recordLv2');
  ok('接线：两边工具一样，桥接 / 姐姐都传当着谁，工具集写了，影子只走 lv2');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
