// 梗本（src/meme-book.js，2026-10-30 老大：梗学进她们自己身上）自检。
// 全部在临时目录里；梗是这里编的样本（「听雨的声音~ → 一点点清晰~」是老大举的例子），不往她们真的脑子里塞任何东西；不联网，不碰真服务。
// 覆盖：学会（含改、变体、太短 / 没写意思被拒）、认出（波浪号 / 标点 / 空格 / 大小写变体）、只认自己学会的、同会话冷却不重复附、
//       淡忘后不附但条目还在、被认出会加固（淡得慢）、接龙（上句给下句、下句反认、两句都说了不再提醒）、谐音（假拼音表 / 真的助手 / 助手起不来）、
//       划掉进回收站（并且不会被另一个进程的计数写回来）、老大教的接口（令牌闸门之外：confirm、agent 头拒绝、both）、睡眠回放复习（Python）、
//       两个进程写同一份不互相盖、唤醒里带最近学会的梗、接线检查。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import {
  MEME_FILE_NAME, MEME_MD_NAME, MEME_STRENGTH, MEME_TOOL, MEME_RECITE_TOOL, cleanMemeInput, createMemeBook, createMemeConsole, createPinyinProvider,
  memeStrength, normalizeMeme, renderMemeMd
} from '../src/meme-book.js';
import { createMemoryRecycle, listRecycle, readRecycle } from '../src/memory-recycle.js';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAY = 86400e3;
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };

const TMP = fs.mkdtempSync(path.join(os.tmpdir(), 'meme-book-'));
let seq = 0;
const clock = { t: Date.UTC(2026, 9, 30, 4, 0, 0) };

/** 一套临时的本子：长期/ 和 .索引/ 在临时目录里。 */
function newSpace(tag = 'a') {
  seq += 1;
  const dir = path.join(TMP, `${tag}${seq}`);
  const files = { json: path.join(dir, '长期', MEME_FILE_NAME), md: path.join(dir, '长期', MEME_MD_NAME), replay: path.join(dir, '.索引', '梗本复习.json') };
  const recycleDir = path.join(dir, 'recycle');
  const recycle = createMemoryRecycle({ dir: recycleDir, now: () => clock.t });
  return { dir, files, recycle, recycleDir };
}
function newBook(sp, extra = {}) {
  return createMemeBook({ files: sp.files, name: '小鲸鱼', who: 'whale', recycle: sp.recycle, now: () => clock.t, flushMs: 0, checkMs: 0, ...extra });
}

const TING = { trigger: '听雨的声音', next: '一点点清晰', meaning: '咒术回战新宿决战的梗，有人说前半句就该接后半句', source: '咒术回战', firstMet: '群D里老大发的', fun: 5 };

// ── 1. 整理 ──────────────────────────────────────────────────────────────────
{
  assert.equal(normalizeMeme(' 听雨的声音~！ ABC，'), '听雨的声音abc');
  assert.equal(normalizeMeme('听雨的声音～'), normalizeMeme('听雨的声音'));
  const c = cleanMemeInput({ ...TING, variants: ['听雨的声音~', '听雨 的 声音', '雨声 点点清晰'], meaning: '  这是\n[一个]梗  ' });
  assert.deepEqual(c.variants, ['雨声 点点清晰'], '和主触发规整后一样的变体去掉');
  assert.equal(c.meaning, '这是 （一个）梗', '换行压平、方括号换圆括号');
  assert.equal(c.fun, 5);
  assert.throws(() => cleanMemeInput({ trigger: '嗯', meaning: 'x' }), /至少要两个字/);
  assert.throws(() => cleanMemeInput({ trigger: '听雨的声音' }), /自己的话/);
  assert.equal(cleanMemeInput({ trigger: '听雨的声音' }, { requireMeaning: false }).meaning, '', '老大教的可以不写意思');
  assert.equal(cleanMemeInput({ ...TING, fun: 9 }).fun, 0, '好玩程度超范围当没写');
  assert.match(MEME_TOOL.description, /不懂的梗先搜一下/);
  assert.ok(!/控制台|花费|余额|额度|token|令牌/i.test(JSON.stringify(MEME_TOOL)), '给她的说明不带运维词');
  ok('整理：规整、变体去重、方括号、太短 / 没写意思被拒、工具说明里没有运维词');
}

// ── 2. 学会、改、摘要 ──────────────────────────────────────────────────────────
{
  const sp = newSpace();
  const b = newBook(sp);
  assert.equal(b.size, 0);
  assert.ok(!fs.existsSync(sp.files.json), '没学之前不会凭空有文件（不预先塞梗）');
  const r = b.learn(TING);
  assert.equal(r.created, true);
  assert.equal(r.entry.by, 'self');
  assert.ok(fs.existsSync(sp.files.json) && fs.existsSync(sp.files.md));
  const md = fs.readFileSync(sp.files.md, 'utf8');
  assert.match(md, /^# 梗本/);
  assert.match(md, /- 听雨的声音 → 接「一点点清晰」｜咒术回战新宿决战的梗.*出处：咒术回战；2026-10-30 学会；第一次是在群D里老大发的碰到；好玩 5\/5/);
  // 再记一次 = 改：变体加进去、写了的字段换掉、不新增
  clock.t += 5 * 60e3;
  const r2 = b.learn({ trigger: '听雨的声音~', variants: ['听雨的声音一点点清晰'], meaning: '新宿决战里的名场面，我自己的理解', fun: 4 });
  assert.equal(r2.created, false);
  assert.equal(b.size, 1);
  const e = b.list()[0];
  assert.equal(e.meaning, '新宿决战里的名场面，我自己的理解');
  assert.equal(e.next, '一点点清晰', '没写的字段保留');
  assert.equal(e.source, '咒术回战');
  assert.deepEqual(e.variants, ['听雨的声音一点点清晰']);
  assert.equal(e.fun, 4);
  assert.match(fs.readFileSync(sp.files.md, 'utf8'), /也有这些说法：听雨的声音一点点清晰/);
  // 没写意思的新梗被拒，文件不变
  const before = fs.readFileSync(sp.files.json, 'utf8');
  assert.throws(() => b.learn({ trigger: '蓝色大肥鱼' }), /自己的话/);
  assert.equal(fs.readFileSync(sp.files.json, 'utf8'), before);
  // 另一本（别人的脑子）完全不受影响
  const other = newSpace();
  assert.equal(newBook(other).size, 0);
  ok('学会：写梗本.json + 梗本.md；再记一次是修改（变体并入、没写的保留）；被拒的不写盘；各人各一本');
}

// ── 3. 认出：变体、只认学会的、冷却 ─────────────────────────────────────────────
{
  const sp = newSpace();
  const b = newBook(sp);
  assert.equal(await b.noteFor('听雨的声音~', { sessionKey: 'g1' }), '', '没学之前什么都不认');
  b.learn({ ...TING, source: '咒术回战' });
  const hint = await b.noteFor('听雨的声音~', { sessionKey: 'g1' });
  assert.equal(hint, '（你会这个：咒术回战新宿决战的梗，有人说前半句就该接后半句，下一句是『一点点清晰』）');
  assert.ok(!/控制台|花费|工具|调用/.test(hint), '提示是家常话');
  // 冷却：同会话 30 分钟内不再附
  clock.t += 60e3;
  assert.equal(await b.noteFor('听雨的声音~', { sessionKey: 'g1' }), '');
  // 别的会话照附
  assert.match(await b.noteFor('听雨的声音~', { sessionKey: 'g2' }), /你会这个/);
  // 过了冷却再附
  clock.t += 31 * 60e3;
  assert.match(await b.noteFor('听雨的声音~', { sessionKey: 'g1' }), /你会这个/);
  // 变体：波浪号、全角标点、空格、夹在长句里
  for (const [i, s] of ['听雨的声音～～', '听 雨 的 声 音！', '「听雨，的声音」', '哈哈哈哈今晚大家一起听雨的声音吧'].entries()) {
    clock.t += 31 * 60e3;
    assert.match(await b.noteFor(s, { sessionKey: `v${i}` }), /下一句是『一点点清晰』/, `认得出：${s}`);
  }
  // 不相干的、她自己说的、太短的、没学的
  clock.t += 31 * 60e3;
  assert.equal(await b.noteFor('今天吃什么', { sessionKey: 'x' }), '');
  assert.equal(await b.noteFor('听雨的声音~', { sessionKey: 'x2', fromSelf: true }), '', '她自己说的不附');
  assert.equal(await b.noteFor('听雨的', { sessionKey: 'x3' }), '', '只说一半（没有触发说法）不认');
  assert.equal(await b.noteFor('', { sessionKey: 'x3' }), '');
  assert.equal(await b.noteFor(undefined, { sessionKey: 'x3' }), '');
  // 只有她学会的才认：另一个人的本子是空的
  assert.equal(await newBook(newSpace()).noteFor('听雨的声音~', { sessionKey: 'g1' }), '');
  // 被认出会计数、写进盘
  const e = b.list()[0];
  assert.ok(e.recognized >= 6, `认出次数 ${e.recognized}`);
  assert.ok(e.lastRecognizedAt > 0);
  ok('认出：照老大的例子附一句；波浪号 / 全角标点 / 空格 / 夹在长句都认；同会话 30 分钟内不重复；她自己说的、没学的不附；计数写盘');
}

// ── 4. 接龙：下一句 / 反认 / 说全了 / 两个字的梗 ─────────────────────────────────
{
  const sp = newSpace();
  const b = newBook(sp);
  b.learn(TING);
  b.learn({ trigger: '尊嘟', meaning: '真的吗的可爱说法', source: '网络用语' });
  b.learn({ trigger: '芭比Q了', meaning: '完蛋了的谐音梗' });
  assert.match(await b.noteFor('听雨的声音~', { sessionKey: 'a' }), /下一句是『一点点清晰』/, '认出上句直接给下句');
  // 反过来：有人只说了下一句
  assert.equal(await b.noteFor('一点点清晰~', { sessionKey: 'b' }), '（你会这个：咒术回战新宿决战的梗，有人说前半句就该接后半句，这是接在『听雨的声音』后面的那句）');
  // 两句都说了：不再提醒下一句
  const full = await b.noteFor('听雨的声音~ 一点点清晰~', { sessionKey: 'c' });
  assert.match(full, /你会这个/);
  assert.ok(!/下一句是/.test(full), `两句都说了：${full}`);
  // 两个字的触发说法只在整条消息就是它的时候才认，免得乱认
  assert.match(await b.noteFor('尊嘟！', { sessionKey: 'd' }), /真的吗的可爱说法/);
  assert.equal(await b.noteFor('我尊嘟不信', { sessionKey: 'd2' }), '');
  // 英文夹汉字的：大小写不影响
  assert.match(await b.noteFor('芭比q了啊', { sessionKey: 'e' }), /完蛋了的谐音梗/);
  // 一条消息里有两个梗：最多附两个，合成一句括号
  clock.t += 31 * 60e3;
  const two = await b.noteFor('芭比Q了，听雨的声音~', { sessionKey: 'f' });
  assert.equal((two.match(/你会这个/g) || []).length, 1, '一个括号里');
  assert.match(two, /咒术回战.*这里还有一个你会的：完蛋了的谐音梗|完蛋了的谐音梗.*这里还有一个你会的：.*咒术回战/);
  ok('接龙：上句给下句；只说下句也认并指回上句；说全了不再提醒；两个字的只整句匹配；一条里两个梗合成一句');
}

// ── 5. 记牢和淡忘 ──────────────────────────────────────────────────────────────
{
  const sp = newSpace();
  const b = newBook(sp);
  b.learn(TING);
  b.learn({ trigger: '蓝色大肥鱼', meaning: '大肥鱼群里叫小鲸鱼的外号', fun: 3 });
  const t0 = clock.t;
  // 纯函数：没人碰就按遗忘曲线淡，碰了就慢
  const base = { learnedAt: t0, fun: 3, events: [] };
  const s60 = memeStrength(base, t0 + 60 * DAY).strength;
  assert.ok(s60 < MEME_STRENGTH.hintMin, `没碰过 60 天：${s60}`);
  assert.ok(memeStrength({ ...base, events: [[t0 + 15 * DAY, 'recall'], [t0 + 35 * DAY, 'recall']] }, t0 + 60 * DAY).strength >= MEME_STRENGTH.hintMin, '碰过两次 60 天还在');
  assert.ok(memeStrength({ ...base, events: [[t0 + 30 * DAY, 'use']] }, t0 + 60 * DAY).strength > memeStrength({ ...base, events: [[t0 + 30 * DAY, 'recall']] }, t0 + 60 * DAY).strength, '用上比被认出加固得多');
  assert.ok(memeStrength({ ...base, events: [[t0 + 1000, 'recall'], [t0 + 2000, 'recall'], [t0 + 3000, 'recall']] }, t0 + 30 * DAY).strength < memeStrength({ ...base, events: [[t0 + 15 * DAY, 'recall']] }, t0 + 30 * DAY).strength, '集中刷屏不如隔开了想起');
  assert.ok(memeStrength({ ...base, events: [] }, t0 + 30 * DAY).strength < memeStrength({ ...base, events: [[t0 + 29 * DAY, 'replay']] }, t0 + 30 * DAY).strength, '睡眠回放复习也加固');
  // 带文件的：隔一阵被认出一次的那条还记得，没人碰的那条淡了
  clock.t = t0 + 15 * DAY;
  assert.match(await b.noteFor('听雨的声音~', { sessionKey: 'k1' }), /你会这个/);
  clock.t = t0 + 35 * DAY;
  assert.match(await b.noteFor('听雨的声音~', { sessionKey: 'k2' }), /你会这个/);
  clock.t = t0 + 60 * DAY;
  assert.match(await b.noteFor('听雨的声音~', { sessionKey: 'k3' }), /你会这个/, '一直有人碰的还记得');
  assert.equal(await b.noteFor('蓝色大肥鱼', { sessionKey: 'k3' }), '', '没人碰的淡了，不再自动附');
  const rows = b.list();
  const fish = rows.find((r) => r.trigger === '蓝色大肥鱼');
  assert.equal(fish.faded, true);
  assert.equal(fish.recognized, 0, '淡了的不加固（没附就不算认出）');
  assert.ok(rows.find((r) => r.trigger === '听雨的声音').strength >= MEME_STRENGTH.hintMin);
  assert.match(fs.readFileSync(sp.files.md, 'utf8'), /蓝色大肥鱼/, '条目不删，翻梗本.md 还想得起来');
  // 淡了的梗，她再记一次（想起来了）就回来
  b.learn({ trigger: '蓝色大肥鱼', meaning: '想起来了，是群里叫小鲸鱼的外号' });
  assert.match(await b.noteFor('蓝色大肥鱼', { sessionKey: 'k4' }), /想起来了/, '再记一次就重新记牢');
  ok('记牢淡忘：隔开的想起比刷屏强、用上比被认出强、睡眠回放也加固；久不碰的淡了不再附但条目还在；再记一次就回来');
}

// ── 6. 用上 ────────────────────────────────────────────────────────────────────
{
  const sp = newSpace();
  const b = newBook(sp);
  b.learn(TING);
  assert.equal(b.noteUse('哈哈我也来：听雨的声音~'), 1);
  assert.equal(b.noteUse('听雨的声音~'), 0, '10 分钟内同一条只算一次');
  assert.equal(b.noteUse('今天天气好'), 0);
  clock.t += 11 * 60e3;
  assert.equal(b.noteUse('一点点清晰~'), 1, '接下句也算用上');
  const e = b.list()[0];
  assert.equal(e.used, 2);
  assert.ok(e.lastUsedAt > 0);
  ok('用上：她自己说了上句或下句算用上并加固，10 分钟内不重复');
}

// ── 7. 划掉进回收站 ────────────────────────────────────────────────────────────
{
  const sp = newSpace();
  const b = newBook(sp);
  b.learn(TING);
  b.learn({ trigger: '蓝色大肥鱼', meaning: '外号' });
  assert.throws(() => b.forget('不存在的梗'), /没有「不存在的梗」/);
  const r = b.forget('听雨的声音~');
  assert.equal(r.entry.trigger, '听雨的声音');
  assert.ok(r.recycled);
  assert.equal(b.size, 1);
  assert.ok(!/听雨的声音/.test(fs.readFileSync(sp.files.json, 'utf8')) && !/听雨的声音/.test(fs.readFileSync(sp.files.md, 'utf8')), '本子和摘要里都没了');
  assert.equal(await b.noteFor('听雨的声音~', { sessionKey: 'z' }), '', '划掉以后不再认');
  // 回收站里原样存着
  const files = fs.readdirSync(sp.recycleDir);
  assert.equal(files.length, 1);
  const back = readRecycle(sp.recycleDir, files[0]);
  assert.equal(back.action, 'remove');
  assert.equal(back.category, '梗本');
  assert.equal(back.key, 'meme:whale');
  assert.equal(back.removed.memes[0].trigger, '听雨的声音');
  assert.equal(back.removed.memes[0].next, '一点点清晰');
  assert.deepEqual(back.counts, { activeTopics: 0, pendingThoughts: 0, memberImpressions: 0, memes: 1 });
  assert.equal(listRecycle(sp.recycleDir)[0].counts.memes, 1);
  // 没有回收站就划不了（不能悄悄真删）
  const noBin = newBook(newSpace(), { recycle: null });
  noBin.learn(TING);
  assert.throws(() => noBin.forget('听雨的声音'), /没有回收站/);
  assert.equal(noBin.size, 1);
  // 回收站写不进去：这条保留
  const brokenBin = newBook(newSpace(), { recycle: { put: () => { throw new Error('磁盘满了'); } } });
  brokenBin.learn(TING);
  assert.throws(() => brokenBin.forget('听雨的声音'), /磁盘满了/);
  assert.equal(brokenBin.size, 1);
  // 老格式的回收站不受影响
  assert.deepEqual(createMemoryRecycle({ dir: path.join(TMP, 'r2') }).put({ action: 'clear', removed: { activeTopics: [1], pendingThoughts: [], memberImpressions: {} } }).counts, { activeTopics: 1, pendingThoughts: 0, memberImpressions: 0 });
  ok('划掉：从本子和摘要里去掉、不再认、原样进回收站（计数里多一项 memes）；没有回收站 / 回收站写不进就不划；老格式不变');
}

// ── 8. 两个进程写同一份 ────────────────────────────────────────────────────────
{
  const sp = newSpace();
  const a = newBook(sp, { flushMs: 60e3 }); // 攒着不写
  const b = newBook(sp);
  a.learn(TING);
  assert.match(await a.noteFor('听雨的声音~', { sessionKey: 's' }), /你会这个/);
  assert.equal(a.stats().pending, 1, '计数攒着');
  // 另一个进程（b）这时学了一条新的，又划掉第一条
  b.reload();
  b.learn({ trigger: '蓝色大肥鱼', meaning: '外号' });
  b.forget('听雨的声音');
  // a 把攒着的计数写下去：不能把划掉的写回来，也不能把 b 新学的盖掉
  a.flush();
  const onDisk = JSON.parse(fs.readFileSync(sp.files.json, 'utf8')).items.map((x) => x.trigger);
  assert.deepEqual(onDisk, ['蓝色大肥鱼']);
  // 另一种：计数加在盘上新的条目上
  b.learn({ trigger: '芭比Q了', meaning: '完蛋了' });
  a.reload();
  assert.match(await a.noteFor('芭比Q了', { sessionKey: 's2' }), /完蛋了/, 'a 能看到 b 新学的');
  a.flush();
  b.reload();
  assert.equal(b.list().find((x) => x.trigger === '芭比Q了').recognized, 1);
  assert.equal(b.list().find((x) => x.trigger === '蓝色大肥鱼').recognized, 0);
  // 坏文件：挪开留着，不当空本子盖掉
  fs.writeFileSync(sp.files.json, '{坏了');
  const c = newBook(sp);
  assert.equal(c.size, 0);
  c.learn({ trigger: '尊嘟假嘟', meaning: '真的假的' });
  assert.ok(fs.readdirSync(path.dirname(sp.files.json)).some((n) => n.includes('.bad-')), '坏文件挪开留着');
  ok('两个进程写同一份：计数只加增量、不把划掉的写回来、不盖掉别人新学的；坏文件挪开不覆盖');
}

// ── 9. 谐音 ────────────────────────────────────────────────────────────────────
{
  const TABLE = { 听: 'ting', 停: 'ting', 雨: 'yu', 鱼: 'yu', 的: 'de', 地: 'de', 声: 'sheng', 生: 'sheng', 音: 'yin', 银: 'yin' };
  let calls = 0;
  const fakePy = { batch: async (texts) => { calls += 1; return texts.map((t) => [...t].map((ch) => TABLE[ch] ?? ch)); } };
  const sp = newSpace();
  const b = newBook(sp, { pinyin: fakePy });
  b.learn(TING);
  b.learn({ trigger: '尊嘟', meaning: '真的吗' });
  assert.equal(calls, 0, '没用到拼音就不问');
  assert.match(await b.noteFor('听雨的声音', { sessionKey: 'p1' }), /^（你会这个：/, '直接中的不问拼音');
  assert.equal(calls, 0);
  const homo = await b.noteFor('停鱼地生银~', { sessionKey: 'p2' });
  assert.match(homo, /^（你会这个（他这句像是用了谐音）：咒术回战新宿决战的梗/);
  assert.match(homo, /下一句是『一点点清晰』/);
  assert.ok(calls >= 1);
  const n = calls;
  clock.t += 31 * 60e3;
  assert.match(await b.noteFor('停鱼地生银~', { sessionKey: 'p3' }), /谐音/);
  assert.equal(calls, n, '同一条消息和梗本里的拼音都缓存着，不再问');
  clock.t += 31 * 60e3;
  assert.match(await b.noteFor('停鱼地生音~', { sessionKey: 'p3b' }), /谐音/);
  assert.equal(calls, n + 1, '换了一条消息只问这一条，梗本里的触发说法不重问');
  assert.equal(await b.noteFor('今天吃什么好呢', { sessionKey: 'p4' }), '');
  assert.equal(await b.noteFor('停鱼', { sessionKey: 'p5' }), '', '太短的不做谐音');
  // 拼音助手拿不到就跳过，其余照常
  const dead = newBook(newSpace(), { pinyin: { batch: async () => null } });
  dead.learn(TING);
  assert.equal(await dead.noteFor('停鱼地生银~', { sessionKey: 'q' }), '');
  assert.match(await dead.noteFor('听雨的声音~', { sessionKey: 'q' }), /你会这个/);
  assert.ok(dead.stats().homophones === 0);
  ok('谐音：直接中的不问拼音；谐音中了会说「像是用了谐音」；拼音缓存；太短不做；助手拿不到就跳过其余照常');
}

// ── 10. 真的拼音助手 / 起不来的助手 ───────────────────────────────────────────────
{
  const offScript = path.join(TMP, 'off.mjs');
  fs.writeFileSync(offScript, 'process.stdout.write(JSON.stringify({ready:false})+"\\n");setTimeout(()=>{},100);');
  const off = createPinyinProvider({ command: process.execPath, args: [offScript], startTimeoutMs: 3000 });
  assert.equal(await off.batch(['听雨']), null, '没有拼音库就是 null');
  assert.equal(off.state, 'off');
  assert.equal(await off.batch(['听雨']), null, '之后不再起');
  const missing = createPinyinProvider({ command: path.join(TMP, '没有这个程序.exe'), args: [], startTimeoutMs: 3000 });
  assert.equal(await missing.batch(['听雨']), null, '程序不存在也只是 null');
  missing.close();

  const fakeScript = path.join(TMP, 'fakepy.mjs');
  fs.writeFileSync(fakeScript, `process.stdout.write(JSON.stringify({ready:true})+"\\n");
let buf='';process.stdin.setEncoding('utf8');process.stdin.on('data',(d)=>{buf+=d;let i;while((i=buf.indexOf("\\n"))>=0){const l=buf.slice(0,i);buf=buf.slice(i+1);if(!l.trim())continue;const r=JSON.parse(l);process.stdout.write(JSON.stringify({id:r.id,out:r.texts.map((t)=>[...t].map((c)=>c==='听'?'ting':c))})+"\\n");}});`);
  const fake = createPinyinProvider({ command: process.execPath, args: [fakeScript], startTimeoutMs: 5000 });
  assert.deepEqual(await fake.batch(['听a', '听听']), [['ting', 'a'], ['ting', 'ting']], '协议：一行进一行出');
  assert.deepEqual(await fake.batch(['听']), [['ting']], '常驻，可以接着问');
  fake.close();

  // 真的 brain/meme_pinyin.py：装了 pypinyin 就真测谐音；没装就测「跳过」
  const real = createPinyinProvider({ command: 'python', script: path.join(ROOT, 'brain', 'meme_pinyin.py'), startTimeoutMs: 15000 });
  const got = await real.batch(['听雨的声音abc']);
  if (got) {
    assert.deepEqual(got[0], ['ting', 'yu', 'de', 'sheng', 'yin', 'a', 'b', 'c']);
    const sp = newSpace();
    const b = newBook(sp, { pinyin: real });
    b.learn(TING);
    assert.match(await b.noteFor('停鱼的生音~', { sessionKey: 'real' }), /像是用了谐音.*下一句是『一点点清晰』/);
    assert.equal(await b.noteFor('停鱼的生活', { sessionKey: 'real2' }), '', '音不全对不算');
    ok('真的拼音助手（pypinyin）：停鱼的生音 认成 听雨的声音；音不全对不认');
  } else {
    assert.equal(real.state, 'off');
    ok('真的拼音助手：这台机器没有 pypinyin，按约定跳过谐音（其余照常）');
  }
  real.close();
  ok('拼音助手：协议一行进一行出、常驻；没有拼音库 / 程序不存在都只是 null，之后不再起');
}

// ── 11. 老大教（控制台接口） ───────────────────────────────────────────────────
{
  const w = newSpace('w');
  const s = newSpace('s');
  const books = { whale: newBook(w), sister: newBook(s, { name: '姐姐', who: 'sister' }) };
  const con = createMemeConsole({ books });
  const call = async (method, pathname, { body = {}, headers = {} } = {}) => {
    let out = null;
    const handled = await con.handle({
      req: { method, headers }, url: new URL(`http://127.0.0.1:3100${pathname}`),
      sendJson: (obj, status = 200) => { out = { status, obj }; }, readBody: async () => body
    });
    return { handled, ...out };
  };
  assert.equal((await call('GET', '/api/status')).handled, false, '别的路径不管');
  let r = await call('POST', '/api/memes/teach', { body: { who: 'fish', trigger: '听雨的声音', next: '一点点清晰', meaning: '咒术回战新宿决战的梗', source: '咒术回战' } });
  assert.equal(r.status, 400, '没带 confirm 不写');
  assert.match(r.obj.error, /confirm:true/);
  assert.equal(books.whale.size, 0);
  r = await call('POST', '/api/memes/teach', { body: { who: 'fish', trigger: '听雨的声音', next: '一点点清晰', meaning: '咒术回战新宿决战的梗', source: '咒术回战', confirm: true }, headers: { 'x-agent-token': 'abc' } });
  assert.equal(r.status, 403, '她们自己（带 agent 令牌）不能走这条路');
  r = await call('POST', '/api/memes/teach', { body: { who: 'fish', trigger: '听雨的声音', confirm: true }, headers: { 'x-agent-call': '1' } });
  assert.equal(r.status, 403);
  assert.equal(books.whale.size, 0);
  r = await call('POST', '/api/memes/teach', { body: { who: '谁', trigger: '听雨的声音', confirm: true } });
  assert.equal(r.status, 400);
  r = await call('GET', '/api/memes/teach');
  assert.equal(r.status, 405);
  r = await call('POST', '/api/memes/teach', { body: { who: 'fish', trigger: '听雨的声音', next: '一点点清晰', meaning: '咒术回战新宿决战的梗', source: '咒术回战', confirm: true } });
  assert.equal(r.status, 200);
  assert.equal(r.obj.results[0].who, 'whale');
  assert.equal(r.obj.results[0].created, true);
  const e = books.whale.list()[0];
  assert.equal(e.by, '老大');
  assert.equal(e.firstMet, '老大教的');
  assert.match(fs.readFileSync(w.files.md, 'utf8'), /老大教的/);
  assert.equal(books.sister.size, 0, '只教了小鲸鱼');
  // 教进去就认得出
  assert.match(await books.whale.noteFor('听雨的声音~', { sessionKey: 't' }), /下一句是『一点点清晰』/);
  // 教给两个人；意思可以不写；坏的输入报错且不写
  r = await call('POST', '/api/memes/teach', { body: { who: 'both', trigger: '蓝色大肥鱼', confirm: true } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.obj.results.map((x) => x.who).sort(), ['sister', 'whale']);
  assert.match(await books.sister.noteFor('蓝色大肥鱼', { sessionKey: 't' }), /「蓝色大肥鱼」的梗/, '没写意思就说是这句的梗');
  r = await call('POST', '/api/memes/teach', { body: { who: 'both', trigger: '嗯', confirm: true } });
  assert.equal(r.status, 400);
  assert.equal(r.obj.errors.length, 2);
  r = await call('POST', '/api/memes/teach', { body: { who: 'sister', trigger: '听雨的声音', meaning: '又教一遍', confirm: true } });
  assert.equal(r.obj.results[0].created, true);
  r = await call('POST', '/api/memes/teach', { body: { who: 'sister', trigger: '听雨的声音~', meaning: '改一改', confirm: true } });
  assert.equal(r.obj.results[0].created, false, '教过的再教是修改');
  // 只读列表
  r = await call('GET', '/api/memes/list?who=sister');
  assert.equal(r.status, 200);
  assert.equal(r.obj.memes.length, 2);
  assert.ok(r.obj.memes.every((m) => typeof m.strength === 'number' && !('events' in m && m.events)));
  assert.equal((await call('GET', '/api/memes/list?who=nobody')).status, 400);
  assert.equal((await call('GET', '/api/memes/list?who=fish', { headers: { 'x-agent-token': 'x' } })).status, 403);
  ok('老大教的接口：要 confirm:true、agent 令牌 / 调用头一律拒绝、fish / sister / both、意思可不写、教过的再教是修改、教进去就认得出、只读列表');
}

// ── 12. 睡眠回放当晚复习（Python） ──────────────────────────────────────────────
{
  const sp = newSpace('sleep');
  const b = newBook(sp);
  const t0 = clock.t;
  clock.t = t0 - 10 * 3600e3; // 昨晚学的，在窗口里
  b.learn(TING);
  clock.t = t0 - 5 * DAY; // 五天前学的，不在窗口里
  b.learn({ trigger: '蓝色大肥鱼', meaning: '外号' });
  clock.t = t0;
  const py = `
import sys, json, types
from pathlib import Path
sys.path.insert(0, r"${path.join(ROOT, 'brain')}")
import sleep
d = Path(r"${sp.dir}")
brain = types.SimpleNamespace(id="whale", dir=d, index_dir=d / ".索引")
ctx = {"brain": brain, "since": ${(t0 - 24 * 3600e3) / 1000}, "until": ${t0 / 1000}, "sleepId": "2026-10-29"}
rv = sleep.meme_review(ctx)
print(json.dumps({"review": rv, "saved": sleep.save_meme_replay(brain, rv, "2026-10-29")}, ensure_ascii=False))
rv2 = sleep.meme_review(ctx)
sleep.save_meme_replay(brain, rv2, "2026-10-29")
print(json.dumps(json.loads((d / ".索引" / "梗本复习.json").read_text(encoding="utf-8")), ensure_ascii=False))
`;
  const out = execFileSync('python', ['-X', 'utf8', '-c', py], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, timeout: 180000 }).trim().split(/\r?\n/);
  const first = JSON.parse(out[0]);
  assert.equal(first.review.learned, 1, '只复习窗口里新学的');
  assert.equal(first.review.reviewed[0].trigger, '听雨的声音');
  assert.equal(first.saved, true);
  const side = JSON.parse(out[1]);
  const id = b.list().find((x) => x.trigger === '听雨的声音').id;
  assert.equal(Object.keys(side.items).length, 1);
  assert.equal(side.items[id].length, 1, '同一觉重跑不重复');
  assert.equal(side.items[id][0][1], 'replay');
  // 梗本读到复习：强度比没复习的高；梗本文件本身没被睡眠改过
  const before = JSON.parse(fs.readFileSync(sp.files.json, 'utf8'));
  const plain = memeStrength(before.items.find((x) => x.id === id), t0 + 40 * DAY).strength;
  b.reload();
  clock.t = t0 + 40 * DAY;
  const withReplay = b.list().find((x) => x.id === id).strength;
  assert.ok(withReplay > plain, `复习后更牢：${withReplay} > ${plain}`);
  assert.deepEqual(JSON.parse(fs.readFileSync(sp.files.json, 'utf8')), before, '睡眠只写 .索引/，不改梗本');
  // 梗被划掉以后，复习记录下次整理时顺手清掉
  b.forget('听雨的声音');
  const out2 = execFileSync('python', ['-X', 'utf8', '-c', py.replace('rv = sleep.meme_review(ctx)', 'rv = {"events": {}}')], { encoding: 'utf8', env: { ...process.env, PYTHONIOENCODING: 'utf-8' }, timeout: 180000 });
  assert.ok(out2.length > 0);
  clock.t = t0;
  ok('睡眠回放：窗口里新学的梗当晚各记一次复习（写 .索引/梗本复习.json，同一觉重跑不重复）；梗本读到后更牢；梗本文件本身不被改');
}

// ── 13. 唤醒里带最近学会的梗 ────────────────────────────────────────────────────
{
  const sp = newSpace();
  const b = newBook(sp);
  assert.equal(b.recentLine(), '', '没有就是空的');
  b.learn(TING);
  clock.t += DAY;
  b.learn({ trigger: '蓝色大肥鱼', meaning: '大肥鱼群里叫小鲸鱼的外号' });
  const line = b.recentLine();
  assert.match(line, /^【你最近学会的梗】/);
  assert.ok(line.indexOf('蓝色大肥鱼') < line.indexOf('听雨的声音'), '新学的在前');
  assert.match(line, /听雨的声音 → 一点点清晰（咒术回战新宿决战的梗/);
  assert.ok(!/控制台|花费|余额|额度|令牌/.test(line));
  clock.t += 30 * DAY;
  assert.equal(b.recentLine(), '', '过了两周就不再带');
  ok('唤醒提示：带最近两周学会的几个梗（新的在前，只当信息）；没有 / 太久就不带');
}

// ── 14. 摘要渲染 ────────────────────────────────────────────────────────────────
{
  const md = renderMemeMd([], { name: '姐姐' });
  assert.match(md, /^# 梗本[\s\S]*姐姐自己会的梗/);
  assert.ok(!/^- /m.test(md), '空本子没有条目行');
  ok('摘要：空本子只有说明，没有凭空的梗');
}

// ── 14b. 桥接（隔离测试台）：别人的消息旁边附上，原话不变；唤醒带最近学会的；她的工具那条路 ──────────────
{
  const h = await bridgeHarness({ config: { allow: { private: ['123'], groups: ['456'] }, socialV2: { proactive: { enabled: false } } } });
  try {
    h.setMode('reserved2');
    h.setSelfIdentity('小鲸鱼测试', '999');
    const KEY = 'group:456';
    const ev = (mid, text, uid = 555) => ({ self_id: 999, user_id: uid, group_id: 456, message_id: mid, message: [{ type: 'text', data: { text } }], raw_message: text, sender: { nickname: '阿猫', card: '' } });
    const st = () => h.getSocialV2State(KEY);
    const msg = (mid) => st().recentMessages.find((m) => m.messageId === String(mid));
    await h.handleIncoming('group', '456', ev(9001, '听雨的声音~'), h.cfg);
    assert.equal(msg(9001).text, '听雨的声音~', '还没学会，什么都不附');
    // 她用工具学一个（走桥接里 qq_learn_meme 的那条函数）
    const learned = h.learnMemeV2(KEY, { trigger: '听雨的声音', next: '一点点清晰', meaning: '咒术回战新宿决战的梗', source: '咒术回战' });
    assert.equal(learned.created, true);
    assert.equal(h.fishMemeBook.list()[0].firstMet, '群456', '没写在哪碰到的，就记成当时的会话');
    await h.handleIncoming('group', '456', ev(9002, '听雨的声音~'), h.cfg);
    assert.equal(msg(9002).text, '听雨的声音~ （你会这个：咒术回战新宿决战的梗，下一句是『一点点清晰』）', '她看到的这条旁边附了一句');
    assert.equal(msg(9002).plain, '听雨的声音~', 'plain（指令 / 唤醒判断用的）不变');
    await h.handleIncoming('group', '456', ev(9003, '听雨的声音～', 777), h.cfg);
    assert.equal(msg(9003).text, '听雨的声音～', '同一个会话里 30 分钟内不重复附');
    await h.handleIncoming('group', '456', ev(9004, '今天好累啊真的不想上班了'), h.cfg);
    assert.equal(msg(9004).text, '今天好累啊真的不想上班了', '平常聊天不附');
    const prompt = h.buildWakePromptV2(KEY, 'manual');
    const text = typeof prompt === 'string' ? prompt : JSON.stringify(prompt);
    assert.ok(text.includes('你会这个：咒术回战新宿决战的梗'), '唤醒里的消息行带上');
    assert.ok(text.includes('【你最近学会的梗】') && text.includes('听雨的声音 → 一点点清晰'), '唤醒里带最近学会的梗');
    // 划掉（记错了）
    const gone = h.learnMemeV2(KEY, { trigger: '听雨的声音', wrong: true });
    assert.equal(gone.forgot, true);
    assert.match(gone.note, /回收站/);
    assert.equal(h.fishMemeBook.size, 0);
    // 老大教给姐姐：写的是姐姐脑子里的本子（临时目录），不是小鲸鱼的
    const r = h.sisterMemeBook.teach({ trigger: '蓝色大肥鱼', meaning: '外号' });
    assert.equal(r.entry.by, '老大');
    assert.equal(h.fishMemeBook.size, 0);
    ok('桥接：学会前不附、学会后别人说起就在旁边附一句（plain 不变、同会话不重复、平常聊天不附）；唤醒带最近学会的；划掉进回收站；教给姐姐写的是姐姐的本子');
  } finally { await h.close(); }
}

// ── 14c. 小作文（2026-10-31 老大：「我还想听那个！」接一整段；意思放宽到 400 字）──────────────────────────
{
  const sp = newSpace('recite');
  const b = newBook(sp);
  const long = '意思'.repeat(150);
  const v1 = '你的意思是…\n真拿你没办法，坐好喽\n第一版正文';
  const v3 = '唉真是拿你没办法，听好了\n第三版正文\n\n\n\n最强的战绩，铭刻于新宿';
  b.teach({ trigger: '我还想听那个', variants: ['还想听那个'], meaning: long, texts: [v1, '第二版', v3], preferred: 3 });
  const e = b.list()[0];
  assert.equal([...e.meaning].length, 300, '意思 300 字也收得下（上限 400）');
  assert.equal(e.texts.length, 3);
  assert.equal(e.texts[2], '唉真是拿你没办法，听好了\n第三版正文\n\n最强的战绩，铭刻于新宿', '留着换行，连着的空行压成一个');
  assert.equal(e.preferred, 3);
  const hint = await b.noteFor('我还想听那个！', { sessionKey: 'group:1' });
  assert.match(hint, /小作文/);
  assert.match(hint, /最常用第 3 版/);
  assert.match(hint, /唉真是拿你没办法/);
  assert.match(hint, /qq_meme_recite/);
  let r = b.recite('还想听');
  assert.equal(r.version, 3, '不写版本就背最常用的');
  assert.equal(r.text, e.texts[2]);
  r = b.recite('我还想听那个', 1);
  assert.equal(r.text, v1);
  assert.throws(() => b.recite('我还想听那个', 4), /1 到 3/);
  assert.throws(() => b.recite('没有这个梗'), /梗本里没有/);
  b.teach({ trigger: '听雨的声音', next: '一点点清晰', meaning: '接龙' });
  assert.throws(() => b.recite('听雨的声音'), /一点点清晰/, '没有小作文的说下一句');
  assert.ok(b.list().find((x) => x.trigger === '我还想听那个').used >= 2, '背一次算用上一次');
  assert.match(fs.readFileSync(sp.files.md, 'utf8'), /会背 3 版小作文（最常用第 3 版）/);
  // 再教一次只改意思，小作文还在
  b.teach({ trigger: '我还想听那个', meaning: '改过的意思' });
  assert.equal(b.list().find((x) => x.trigger === '我还想听那个').texts.length, 3);
  assert.match(MEME_RECITE_TOOL.description, /整段/);
  assert.ok(!/控制台|花费|余额|额度|token|令牌/i.test(JSON.stringify(MEME_RECITE_TOOL)), '说明不带运维词');
  ok('小作文：存几版（留换行）、提醒里说接法和开头、背最常用 / 指定那版、没有的说清楚、背一次算用上、摘要写着会背几版');
}

// ── 14d. 看场合（2026-10-31 老大：「她们会主动用上梗吗」）──────────────────────────
{
  const sp = newSpace('scene');
  const b = newBook(sp);
  b.learn({ trigger: '我被无量空处了', meaning: '看到抽象过头的东西，大脑直接宕机', when: '看到抽象过头、完全看不懂的东西', cues: ['看不懂', '好抽象', '看不懂', '我被无量空处了', '啊'] });
  let e = b.list()[0];
  assert.deepEqual(e.cues, ['看不懂', '好抽象'], '去重、跟触发说法重复的不收、一个字的不收');
  assert.equal(e.when, '看到抽象过头、完全看不懂的东西');
  assert.match(fs.readFileSync(sp.files.md, 'utf8'), /什么时候用：看到抽象过头、完全看不懂的东西（听到「看不懂」「好抽象」这类话时）/);

  let hint = await b.noteFor('这图我完全看不懂啊', { sessionKey: 'group:1' });
  assert.match(hint, /这种场合你会一个梗：「我被无量空处了」——看到抽象过头/);
  assert.match(hint, /用不用你自己定/);
  assert.equal(b.list()[0].recognized, 0, '场合提醒不算被认出、不加固');
  assert.equal(await b.noteFor('还是好抽象', { sessionKey: 'group:1' }), '', '同一会话 2 小时内不再提');
  assert.match(await b.noteFor('好抽象', { sessionKey: 'group:2' }), /这种场合/, '别的会话照提');
  clock.t += 2 * 3600e3 + 1;
  assert.match(await b.noteFor('看不懂', { sessionKey: 'group:1' }), /这种场合/, '过了 2 小时再提');
  // 触发说法中了就走原来的提醒，不再提场合
  hint = await b.noteFor('我被无量空处了，看不懂', { sessionKey: 'group:3' });
  assert.match(hint, /你会这个/);
  assert.doesNotMatch(hint, /这种场合/);
  // 自己说了 cue 不算用上；peek 不认 cue
  assert.equal(b.noteUse('看不懂'), 0);
  assert.equal(b.peek('好抽象'), null);
  // 改：when 换新的，cues 往里加
  b.learn({ trigger: '我被无量空处了', meaning: '大脑宕机', when: '被信息量砸晕', cues: ['什么鬼'] });
  e = b.list()[0];
  assert.equal(e.when, '被信息量砸晕');
  assert.deepEqual(e.cues, ['看不懂', '好抽象', '什么鬼']);
  // 淡了的不提
  clock.t += 400 * DAY;
  assert.equal(await b.noteFor('什么鬼', { sessionKey: 'group:9' }), '', '淡忘了就想不起来');
  // 小作文梗的场合提醒说怎么接
  b.teach({ trigger: '我坐好了', meaning: '五条悟新宿决战', texts: ['唉真是拿你没办法'], cues: ['讲讲五条悟'] });
  assert.match(await b.noteFor('给我讲讲五条悟吧', { sessionKey: 'group:1' }), /「我坐好了」.*qq_meme_recite/);
  assert.match(MEME_TOOL.description, /cues/);
  assert.ok(MEME_TOOL.whenDescribe && MEME_TOOL.cuesDescribe);
  assert.match(MEME_RECITE_TOOL.description, /我坐好了/);
  ok('看场合：when / cues 记得下、写进摘要；没说触发句但场合对上就轻轻提一句（不加固、同会话 2 小时一次、淡了不提）；触发句中了不提场合；改的时候 cues 往里加');
}

// ── 15. 接线 ────────────────────────────────────────────────────────────────────
{
  const read = (...p) => fs.readFileSync(path.join(ROOT, ...p), 'utf8');
  const bridge = read('src', 'bridge.js');
  assert.match(bridge, /import \{ createMemeBook, createMemeConsole, createPinyinProvider, memeOnlyTrigger \} from '\.\/meme-book\.js'/);
  assert.match(bridge, /await fishMemeBook\.noteFor\(plainContent, \{ sessionKey: key, audience: memeAudienceV2\(key\) \}\)/);
  assert.match(bridge, /\/api\/socialV2\/learn-meme/);
  assert.match(bridge, /createMemeConsole\(\{ books: \{ whale: fishMemeBook, sister: sisterMemeBook, \.\.\.\(sanmeiMemeBook \? \{ sanmei: sanmeiMemeBook \} : \{\}\) \} \}\)/); // 12-16 白珑也有一本（brains.json 里有她才接）
  assert.match(bridge, /memeConsole\.handle\(\{ req, res, url, sendJson, readBody \}\)/);
  assert.match(bridge, /fishMemeBook\.recentLine\(\)/);
  const mcp = read('src', 'mcp-snowluma-safe.js');
  assert.match(mcp, /MEME_TOOL\.name/);
  assert.match(mcp, /\/api\/socialV2\/learn-meme/);
  const sister = read('sister', 'sister.mjs');
  assert.match(sister, /memeBook\.noteFor\(eventText\(event\), \{ sessionKey: `group:\$\{gid\}`, audience: memeAudience\(`group:\$\{gid\}`\) \}\)/);
  assert.match(sister, /memeBook\.noteFor\(eventText\(event\), \{ sessionKey: peer \}\)/); // 12-16 三个人：私聊按 peer（老大 / 妹妹 / 三妹）
  assert.match(sister, /memeBook\.recentLine\(\)/);
  assert.match(sister, /chatLog\(who, ex\.logText \?\? line/, '姐姐的聊天记录仍记原话');
  const qm = read('sister', 'qq-mcp.mjs');
  assert.match(qm, /MEME_TOOL\.name/);
  assert.match(qm, /forget\(/);
  const h = read('scripts', 'audit-bridge-harness.mjs');
  assert.match(h, /meme-book\.js/, '测试台里有梗本');
  const tools = read('workspace', '工具集.md');
  assert.match(tools, /qq_learn_meme/);
  const rec = read('src', 'memory-recycle.js');
  assert.match(rec, /removed\?\.memes/);
  ok('接线：桥接 / 姐姐都在消息渲染处问梗本；工具两边都注册；老大教的路由；唤醒带最近的梗；测试台和工具集已更新');
}

fs.rmSync(TMP, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
