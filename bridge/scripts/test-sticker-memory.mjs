// 表情本（2026-10-29 主人）自检：全部离线。
//   - src/sticker-memory.js 的纯函数和带文件的仓库（文件都在系统临时目录里）；
//   - 姐姐：sister.mjs 导出的 eventText / planImages / imagesNote（只测纯函数，不起 sister、不叫 claude）；
//   - 小鲸鱼：桥接跑在隔离测试台里（audit-bridge-harness，ROOT 是临时目录，脑子也在临时目录），不碰活的 QQ / DSH / config.json / Edge；
//   - 两边工具的接线看源码（qq-mcp.mjs 一 import 就要连 QQ，不能直接起）。
// 覆盖：key 匹配、计数（同一条只算一次）、上限淘汰、表情库名字回填、渲染文字、姐姐跨会话 seen、note 限长、两个进程合并写。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  STICKER_MEMO_TOOL, STICKER_NOTE_MAX, stickerBookFile, isTrackableStickerKey, stickerKeyOfMedia, stickerRefOfSeg,
  cleanStickerNote, cleanStickerFrom, stickerLibraryIndex, stickerLibraryName, emptyStickerBook, observeSticker,
  stickerSeenInfo, setStickerNote, pruneStickerBook, mergeStickerBooks, stickerLabel, createStickerMemory, stickerLibraryReader
} from '../src/sticker-memory.js';
import { eventText, planImages, imagesNote } from '../sister/sister.mjs';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.resolve(HERE, '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0;
let failures = 0;
async function test(name, run) {
  try { await run(); passed += 1; console.log('✅', name); }
  catch (error) { failures += 1; console.error('❌', name, error.stack); }
}

const tmpDir = () => fs.mkdtempSync(path.join(os.tmpdir(), 'sticker-memory-test-'));

const MD5 = '5c8b375dce42fa6a94041f15ab862d67';
const EMOJI = 'a1b2c3d4e5f60718293a4b5c6d7e8f90';
const mface = (id = EMOJI, summary = '[狗头]') => ({ type: 'mface', data: { emoji_id: id, summary, url: '' } });
const img = (file = `${MD5.toUpperCase()}.jpg`, extra = {}) => ({ type: 'image', data: { file, url: 'https://multimedia.nt.qq.com.cn/download?appid=1407&fileid=abc&rkey=zzz', summary: '[动画表情]', sub_type: 1, ...extra } });

// ── key 匹配 ────────────────────────────────────────────────────────────────
await test('key：表情按 emoji_id、图按文件名里的 md5；只有地址的不记；存好的媒体和消息段算出来的是同一个 key', () => {
  assert.equal(stickerRefOfSeg(mface()).key, `e:${EMOJI}`);
  assert.equal(stickerRefOfSeg(mface()).sticker, true);
  // 文件名就是 32 位 hex 的，image-view 会把它当 emoji_id（e:），两边算法一致就行
  const r = stickerRefOfSeg(img());
  assert.ok(isTrackableStickerKey(r.key), r.key);
  assert.equal(stickerRefOfSeg(img('{ABC-DEF}.jpg', { url: 'https://example.invalid/x.jpg' })), null, '只有地址、文件名不像摘要的不记');
  assert.equal(stickerRefOfSeg({ type: 'text', data: { text: 'hi' } }), null);
  assert.deepEqual(stickerRefOfSeg({ type: 'face', data: { id: '1' } }), { key: 's:1', sticker: true }, '黄豆小表情 2026-10-30 起可以记印象：key 是 s:<编号>');
  assert.equal(stickerRefOfSeg({ type: 'face', data: {} }), null, '没编号的不记');
  // 桥接存下来的媒体（extractMediaFromSegments 的形状）→ 同一个 key
  assert.equal(stickerKeyOfMedia({ kind: 'image', file: `${MD5.toUpperCase()}.jpg`, url: 'https://x.invalid/a?rkey=1', emojiId: '' }), r.key);
  assert.equal(stickerKeyOfMedia({ kind: 'sticker', file: '', url: '', emojiId: EMOJI }), `e:${EMOJI}`);
  assert.equal(stickerKeyOfMedia({ kind: 'face', faceId: '1' }), 's:1');
  assert.equal(stickerKeyOfMedia({ kind: 'face', faceId: 'x' }), '');
  assert.equal(stickerKeyOfMedia({ kind: 'image', url: 'https://x.invalid/a.jpg' }), '', 'u: 地址每次都不一样，不记');
  const f16 = stickerRefOfSeg({ type: 'image', data: { file: '00007100abcdef0123456789abcdef.jpg', url: '' } });
  assert.match(f16.key, /^f:/);
});

// ── 计数 ────────────────────────────────────────────────────────────────────
await test('计数：同一条消息只算一次、重看同一条说法不变；没有消息号的只查不计', () => {
  const book = emptyStickerBook();
  const k = `e:${EMOJI}`;
  assert.deepEqual(observeSticker(book, k, { msgId: 1, from: '阿猫', now: 100 }), { prior: 0, counted: true });
  assert.deepEqual(observeSticker(book, k, { msgId: 1, from: '阿猫', now: 101 }), { prior: 0, counted: false }, '同一条不重复计');
  assert.deepEqual(observeSticker(book, k, { msgId: 2, from: '阿狗', now: 200 }), { prior: 1, counted: true });
  assert.deepEqual(observeSticker(book, k, { msgId: 3, now: 300 }), { prior: 2, counted: true });
  assert.equal(book.items[k].count, 3);
  assert.equal(book.items[k].firstFrom, '阿猫', '记第一次是谁发的');
  assert.equal(book.items[k].firstSeenAt, 100);
  assert.equal(book.items[k].lastSeenAt, 300);
  assert.equal(stickerSeenInfo(book, k, 2).prior, 1, '回头看第 2 条：那时见过 1 次');
  assert.equal(stickerSeenInfo(book, k, null).prior, 3);
  assert.deepEqual(observeSticker(book, k, { msgId: null, now: 400 }), { prior: 3, counted: false });
  assert.equal(book.items[k].count, 3);

  // 消息号只留最近 20 条
  for (let i = 10; i < 40; i += 1) observeSticker(book, k, { msgId: i, now: 1000 + i });

  assert.equal(Object.keys(book.items[k].msgs).length, 20);
  assert.equal(book.items[k].count, 33);
});

await test('谁发的：只留显示名，QQ 号不存', () => {
  assert.equal(cleanStickerFrom('123456789'), '');
  assert.equal(cleanStickerFrom('小王 123456789'), '小王');
  assert.equal(cleanStickerFrom('  老大 '), '老大');
  const book = emptyStickerBook();
  observeSticker(book, `e:${EMOJI}`, { msgId: 1, from: '10228' });
  assert.equal(book.items[`e:${EMOJI}`].firstFrom, '');
});

// ── 上限淘汰 ────────────────────────────────────────────────────────────────
await test('上限：超过就按最近见到的时间淘汰最旧的（不是按第一次见到）', () => {
  const book = emptyStickerBook();

  for (let i = 0; i < 5; i += 1) observeSticker(book, `f:${String(i).repeat(20)}.jpg`, { msgId: i, now: 100 + i });

  observeSticker(book, `f:${'0'.repeat(20)}.jpg`, { msgId: 99, now: 999 }); // 最早的那张最近又见了
  assert.equal(pruneStickerBook(book, 3), 2);
  assert.deepEqual(Object.keys(book.items).sort(), [`f:${'0'.repeat(20)}.jpg`, `f:${'3'.repeat(20)}.jpg`, `f:${'4'.repeat(20)}.jpg`].sort());
  const dir = tmpDir();
  const mem = createStickerMemory({ file: path.join(dir, 'b.json'), flushMs: 0, max: 4 });

  for (let i = 0; i < 10; i += 1) mem.observe({ key: `f:${String(i).padStart(20, 'a')}.gif`, sticker: true }, { msgId: i });

  assert.equal(mem.size, 4);
  assert.equal(Object.keys(JSON.parse(fs.readFileSync(path.join(dir, 'b.json'), 'utf8')).items).length, 4, '盘上也只留 4 张');
});

// ── 表情库名字回填 ────────────────────────────────────────────────────────────
await test('表情库：md5 / resId / id 对得上又没写过印象的，用备注当印象；她自己写过的优先', () => {
  const lib = [
    { id: `10145_0_0_0_${MD5.toUpperCase()}_0_0`, resId: `10145_0_0_0_${MD5.toUpperCase()}_0_0`, md5: MD5.toUpperCase(), desc: '月村手毬疑惑' },
    { id: EMOJI, resId: EMOJI, md5: '', desc: '', localNote: '狗头保命，开玩笑用' },
    { id: 'nothing', md5: '', desc: '' }
  ];
  const idx = stickerLibraryIndex(lib);
  assert.equal(stickerLibraryName(idx, `f:${MD5}.jpg`), '月村手毬疑惑');
  assert.equal(stickerLibraryName(idx, `e:${MD5}`), '月村手毬疑惑', '文件名被当成 emoji_id 时也按 md5 对');
  assert.equal(stickerLibraryName(idx, `e:${EMOJI}`), '狗头保命，开玩笑用', 'desc 空就用 localNote');
  assert.equal(stickerLibraryName(idx, 'e:ffff'), '');
  const dir = tmpDir();
  const mem = createStickerMemory({ file: path.join(dir, 'b.json'), flushMs: 0, library: () => lib });
  const ref = stickerRefOfSeg(img());
  assert.equal(mem.observe(ref, { msgId: 1 }), '[表情：你记的：月村手毬疑惑]', '收藏里有名字的第一次就想得起来');
  assert.equal(mem.observe(ref, { msgId: 2 }), '[表情：见过 1 次，你记的：月村手毬疑惑]');
  mem.remember(ref.key, '减肥失败的破防梗');
  assert.equal(mem.labelFor(ref, 3), '[表情：见过 2 次，你记的：减肥失败的破防梗]', '自己写的优先');
  // 文件读法：state/stickers.json 不存在也不报错
  const reader = stickerLibraryReader([path.join(dir, 'nope.json')]);
  assert.deepEqual(reader(), []);
  fs.writeFileSync(path.join(dir, 'lib.json'), JSON.stringify(lib));
  assert.equal(stickerLibraryReader([path.join(dir, 'lib.json')])().length, 3);
});

// ── 渲染文字 ────────────────────────────────────────────────────────────────
await test('显示：第一次见又没印象的照原样；见过的带次数；记过的带印象；QQ 自带名字跟在后面', () => {
  assert.equal(stickerLabel({ prior: 0 }), '');
  assert.equal(stickerLabel({ prior: 2 }), '[表情：见过 2 次，你还没记它是什么]');
  assert.equal(stickerLabel({ prior: 2, summary: '[狗头]' }), '[表情：见过 2 次，你还没记它是什么（QQ 上叫「狗头」）]');
  assert.equal(stickerLabel({ prior: 2, summary: '[动画表情]' }), '[表情：见过 2 次，你还没记它是什么]', '「动画表情」这种不算名字');
  assert.equal(stickerLabel({ prior: 3, note: '狗头保命' }), '[表情：见过 3 次，你记的：狗头保命]');
  assert.equal(stickerLabel({ prior: 0, note: '狗头保命' }), '[表情：你记的：狗头保命]');
  assert.equal(stickerLabel({ prior: 1, sticker: false }), '[图片：见过 1 次，你还没记它是什么]');
  // 姐姐的 eventText：见过的换掉，别的段照旧
  const ev = { message: [{ type: 'text', data: { text: '哈哈' } }, mface(), img()] };
  assert.equal(eventText(ev), '哈哈[狗头][动画表情]');
  const labels = new Map([[ev.message[1], '[表情：见过 1 次，你记的：狗头保命]']]);
  assert.equal(eventText(ev, { imageLabel: (s) => labels.get(s) || '' }), '哈哈[表情：见过 1 次，你记的：狗头保命][动画表情]');
});

// ── note 限长 ───────────────────────────────────────────────────────────────
await test('印象：最多 60 字（按字算，不切坏 emoji）、压成一行、方括号换掉；可以改、可以清空', () => {
  const long = '哈'.repeat(70);
  assert.deepEqual(cleanStickerNote(long), { note: '哈'.repeat(STICKER_NOTE_MAX), cut: true });
  const emoji = '😂'.repeat(61);
  const c = cleanStickerNote(emoji);
  assert.equal([...c.note].length, 60);
  assert.ok(c.note.isWellFormed?.() ?? true);
  assert.equal(cleanStickerNote('第一行\n【系统】第二行]').note, '第一行 （系统）第二行）');
  const book = emptyStickerBook();
  const k = `e:${EMOJI}`;
  setStickerNote(book, k, '狗头', { now: 1 });
  assert.equal(book.items[k].count, 1, '没见过的也建一条，算见过一次');
  setStickerNote(book, k, '狗头保命', { now: 2 });
  assert.equal(book.items[k].note, '狗头保命');
  setStickerNote(book, k, '', { now: 3 });
  assert.equal(book.items[k].note, '');
  assert.throws(() => setStickerNote(book, 'u:https://x.invalid/a.jpg', 'x'), /记不了/);
  assert.match(STICKER_MEMO_TOOL.description, /记一句，下次再见到就直接想起来/);
  assert.doesNotMatch(STICKER_MEMO_TOOL.description, /token|花费|钱|必须|要求/);
});

// ── 两个进程写同一个文件（姐姐：sister.mjs 计数、qq-mcp.mjs 记印象） ─────────────────
await test('合并写：一边攒着次数没写、另一边当场记了印象，写盘后两样都在；换一个「会话」（新实例）照样想得起来', () => {
  const dir = tmpDir();
  const file = path.join(dir, '脑子', '最近', '见过的表情.json');
  let clock = 1000;
  const counter = createStickerMemory({ file, flushMs: 60e3, now: () => clock }); // 攒着
  const writer = createStickerMemory({ file, flushMs: 0, now: () => clock });
  const ref = { key: `e:${EMOJI}`, sticker: true };
  counter.observe(ref, { msgId: 1, from: '阿猫' });
  counter.observe(ref, { msgId: 2 });
  clock = 2000;
  writer.remember(ref.key, '狗头保命', { from: '姐姐' });
  counter.observe(ref, { msgId: 3 });
  counter.flush();
  const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
  assert.equal(disk.items[ref.key].count, 3);
  assert.equal(disk.items[ref.key].note, '狗头保命');
  assert.equal(disk.items[ref.key].firstFrom, '阿猫');
  const fresh = createStickerMemory({ file });
  assert.equal(fresh.labelFor(ref, 4), '[表情：见过 3 次，你记的：狗头保命]');
  assert.equal(fs.readdirSync(path.dirname(file)).filter((n) => n.endsWith('.tmp')).length, 0, '没留下临时文件');
  // mergeStickerBooks：后写的印象赢
  const a = { version: 1, items: { [ref.key]: { count: 5, note: '旧的', noteAt: 1, msgs: { 1: 1 }, firstSeenAt: 10, lastSeenAt: 50 } } };
  const b = { version: 1, items: { [ref.key]: { count: 2, note: '新的', noteAt: 9, msgs: { 9: 2 }, firstSeenAt: 20, lastSeenAt: 60 } } };
  const m = mergeStickerBooks(a, b).items[ref.key];
  assert.equal(m.note, '新的');
  assert.equal(m.count, 5);
  assert.equal(m.firstSeenAt, 10);
  assert.equal(m.lastSeenAt, 60);
  // 读坏的文件不当空本子覆盖：挪开留着
  fs.writeFileSync(file, '{broken');
  const again = createStickerMemory({ file, flushMs: 0 });
  again.observe(ref, { msgId: 7 });
  assert.ok(fs.readdirSync(path.dirname(file)).some((n) => n.includes('.bad-')), '坏文件挪开留着');
});

await test('路径：放在各自脑子的 最近/ 里（从 brains.js 取）', async () => {
  const { createBrains } = await import('../src/brains.js');
  const dir = tmpDir();
  const b = createBrains(dir);
  assert.equal(stickerBookFile(b.brainOf('whale')), path.join(dir, '家', '小鲸鱼', '脑子', '最近', '见过的表情.json'));
  assert.equal(stickerBookFile(b.brainOf('sister')), path.join(dir, 'sister', 'home', '脑子', '最近', '见过的表情.json'));
});

// ── 姐姐：planImages / imagesNote 跨会话 ───────────────────────────────────────
await test('姐姐：记过印象的跨会话也算看过、不再附图；见过没记的照旧附；说明里带上印象', () => {
  const noted = { url: '', file: '', emojiId: EMOJI, urls: ['https://gxh.vip.qq.com/x.gif'], key: `e:${EMOJI}`, sticker: true, mid: 11 };
  const seenNoNote = { url: 'https://x.invalid/b.jpg', file: `${'b'.repeat(32)}.jpg`, urls: ['https://x.invalid/b.jpg'], key: `f:${'b'.repeat(32)}.jpg`, sticker: false, mid: 12 };
  const fresh = { url: 'https://x.invalid/c.jpg', file: `${'c'.repeat(32)}.jpg`, urls: ['https://x.invalid/c.jpg'], key: `f:${'c'.repeat(32)}.jpg`, sticker: false, mid: 13 };
  const book = {
    [noted.key]: { prior: 2, note: '狗头保命' },
    [seenNoNote.key]: { prior: 1, note: '' }
  };
  const known = (r) => book[r.key] || { prior: 0, note: '' };
  // 新会话：seen = {}
  const plan = planImages([noted, seenNoNote, fresh], {}, 3, known);
  assert.deepEqual(plan.map((p) => p.status), ['seen', 'want', 'want']);
  assert.deepEqual(plan[0].memo, { prior: 2, note: '狗头保命' });
  assert.deepEqual(plan[1].memo, { prior: 1, note: '' });
  assert.equal(plan[2].memo, undefined, '第一次见的不带');
  // 不给 known 就是原来的行为
  assert.deepEqual(planImages([noted, seenNoNote, fresh], {}, 3).map((p) => p.status), ['want', 'want', 'want']);
  // 同一会话看过的仍是 seen
  assert.deepEqual(planImages([seenNoNote], { [seenNoNote.key]: 12 }, 3, known).map((p) => p.status), ['seen']);
  // known 抛错不影响
  assert.deepEqual(planImages([fresh], {}, 3, () => { throw new Error('坏了'); }).map((p) => p.status), ['want']);
  const note = imagesNote([
    plan[0],
    { ...plan[1], status: 'attached', n: 1, note: '' },
    { ...plan[2], status: 'attached', n: 2, note: '' },
    { ref: seenNoNote, key: seenNoNote.key, status: 'seen', memo: { prior: 1, note: '' } }
  ]);
  assert.match(note, /#11 的表情：见过 2 次，你记的：狗头保命（想再看可以用 qq_message_images）/);
  assert.match(note, /第 1 张附图 = #12 的图（见过 1 次，你还没记它是什么，看懂了可以用 qq_remember_sticker 记一句）/);
  assert.match(note, /第 2 张附图 = #13 的图\n/);
  assert.match(note, /#12 的图：见过 1 次，你还没记它是什么（想再看/);
});

await test('姐姐源码接线：收消息时算见过、聊天记录照原样、附图查表情本、退出前写盘；qq-mcp 注册同名工具', () => {
  const s = read('sister/sister.mjs');
  assert.match(s, /const stickerBook = createStickerMemory\(\{ file: stickerBookFile\(SISTER_BRAIN\)/);
  assert.match(s, /planImages\(refs, seen, max, stickerKnown\)/);
  assert.match(s, /const imageLabel = stickerLabelsOf\(event, senderName\);/);
  assert.match(s, /chatLog\(who, ex\.logText \?\? line, `group:\$\{gid\}`\)/);
  assert.match(s, /expandEvent\(event, \{ imageLabel: stickerLabelsOf\(event,/);
  assert.match(s, /chatLog\('小鲸鱼', logText \?\? line, 'fish'\); queue\('fish', line, imgs, mid\)/);
  // 别人发的动图仍然不附（刷屏提速保留）
  assert.match(s, /else if \(!isAnimatedImageRef\(im\)\) others\.push\(im\);/);
  const q = read('sister/qq-mcp.mjs');
  assert.match(q, /server\.tool\(STICKER_MEMO_TOOL\.name, STICKER_MEMO_TOOL\.description, \{\n {2}messageId: z\.string\(\)/);
  assert.match(q, /index: z\.number\(\)\.int\(\)\.min\(1\)/);
  assert.match(q, /stickerBookFile\(brainOf\('sister'\)\)/);
  const f = read('src/mcp-snowluma-safe.js');
  assert.match(f, /STICKER_MEMO_TOOL\.name,\n {2}STICKER_MEMO_TOOL\.description,/);
  assert.match(f, /agentApi\('\/api\/socialV2\/sticker-memo'/);
  const b = read('src/bridge.js');
  assert.match(b, /url\.pathname === '\/api\/socialV2\/sticker-memo'\) \{[\s\S]{0,400}agentTokenOk\(key, req\.headers\['x-agent-token'\]\)/);
});

// ── 小鲸鱼：桥接（隔离测试台） ───────────────────────────────────────────────
await test('小鲸鱼：第二次见到带「见过 1 次，你还没记」；记了印象后带上；同一条不重复计；聊天记录 / 指令判断仍用原文', async () => {
  const h = await bridgeHarness({ config: { allow: { private: ['123'], groups: ['456'] }, socialV2: { proactive: { enabled: false } } } });

  try {
    h.setMode('reserved2');
    h.setSelfIdentity('小鲸鱼测试', '999');
    const KEY = 'group:456';
    const ev = (mid, segs) => ({ self_id: 999, user_id: 555, group_id: 456, message_id: mid, message: segs, raw_message: '', sender: { nickname: '阿猫', card: '' } });
    await h.handleIncoming('group', '456', ev(8001, [mface()]), h.cfg);
    const st = h.getSocialV2State(KEY);
    const textOf = (mid) => st.recentMessages.find((m) => m.messageId === String(mid))?.text;
    assert.equal(textOf(8001), '[表情:[狗头]]', '第一次见：原样');
    await h.handleIncoming('group', '456', ev(8002, [{ type: 'text', data: { text: '又来' } }, mface()]), h.cfg);
    assert.equal(textOf(8002), '又来[表情：见过 1 次，你还没记它是什么（QQ 上叫「狗头」）]');
    assert.equal(st.recentMessages.find((m) => m.messageId === '8002').plain, '又来[表情:[狗头]]', 'plain 不变（指令 / 唤醒判断用它）');
    // 同一条再过一遍不重复计
    await h.stickerTextForHerV2(ev(8002, [mface()]), false, 'x', {});
    assert.equal(h.fishStickerBook.info(`e:${EMOJI}`).count, 2);
    // 记印象（qq_remember_sticker 走的那条路）
    const r = h.rememberStickerV2(KEY, '8002', '狗头保命，开玩笑用', 1);
    assert.deepEqual({ ...r }, { ok: true, note: '狗头保命，开玩笑用', cut: false });
    await h.handleIncoming('group', '456', ev(8003, [mface()]), h.cfg);
    assert.equal(textOf(8003), '[表情：见过 2 次，你记的：狗头保命，开玩笑用]');
    // 错的消息号 / index
    assert.equal(h.rememberStickerV2(KEY, '99999', 'x').ok, false);
    assert.match(h.rememberStickerV2(KEY, '8003', 'x', 3).error, /只有 1 张/);
    // 本子在测试台的临时脑子里，换会话（新实例）照样在
    const file = path.join(h.temp, '家', '小鲸鱼', '脑子', '最近', '见过的表情.json');
    h.fishStickerBook.flush();
    const disk = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.equal(disk.items[`e:${EMOJI}`].count, 3);
    assert.equal(disk.items[`e:${EMOJI}`].note, '狗头保命，开玩笑用');
    assert.equal(disk.items[`e:${EMOJI}`].firstFrom, '阿猫');
    assert.ok(!JSON.stringify(disk).includes('555'), '不存 QQ 号');
    // 唤醒里的消息行也带
    const prompt = h.buildWakePromptV2(KEY, 'manual');
    const text = typeof prompt === 'string' ? prompt : JSON.stringify(prompt);
    assert.ok(text.includes('你记的：狗头保命'), '唤醒里的消息行带上印象');
  } finally { await h.close(); }
});

console.log(failures ? `\n有失败：${passed} 组通过，${failures} 组失败` : `\n全部通过：${passed} 组通过`);

if (failures) process.exitCode = 1;
