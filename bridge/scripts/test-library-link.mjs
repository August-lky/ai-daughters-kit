// 图书馆联动层（src/library-link.js）的测试。
// 全部在临时目录里跑：图书馆数据、脑子、state 都是临时造的，不碰 library/data、不碰真实的脑子；不联网。
// 核心用真的（E:\digital-life-library，python -m dlolib），所以这套测试要本机有 python 和那个仓库。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { z } from 'zod';
import {
  createLibraryLink, registerLibraryTools, libraryWho, libraryEnabled, momentsFile, setupLibrary, LIBRARY_TOOL_DOCS, GIFT_DIR_NAME
} from '../src/library-link.js';
import { brainsAt } from '../src/home-files.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const REPO = path.resolve(ROOT, '..', 'digital-life-library'); // 核心仓库（独立的一份）
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'library-link-'));
const dataHome = path.join(tmp, 'library', 'data');
fs.mkdirSync(path.join(dataHome, 'books', 'memes'), { recursive: true });
fs.writeFileSync(path.join(dataHome, 'books.json'), JSON.stringify({ books: [{ id: 'memes', title: '中文互联网热梗', dir: 'books/memes', passiveDefault: false, public: false }] }));
fs.writeFileSync(path.join(dataHome, 'library.config.json'), JSON.stringify({
  ownerName: '老大', agents: { fish: { name: '小鲸鱼' }, sister: { name: '克劳德姐姐' } }, shelf: { dailyChars: { default: 100000, fish: 2600, sister: null } }
}));
fs.writeFileSync(path.join(dataHome, 'books', 'memes', 'entries.jsonl'), '');
const gift = path.join(dataHome, 'shelf', GIFT_DIR_NAME);
fs.mkdirSync(gift, { recursive: true });
fs.mkdirSync(path.join(tmp, 'state'), { recursive: true });
fs.mkdirSync(path.join(tmp, 'sister', 'state'), { recursive: true });
fs.writeFileSync(path.join(tmp, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: 0 }));

// 我自己写的小文字，不是任何真实的书
const body = Array.from({ length: 30 }, (_, i) => `这是小样第${i + 1}段。${'风把窗帘吹起来一点点。'.repeat(14)}\n\n`).join('');
fs.writeFileSync(path.join(gift, '小样.txt'), body);

const brains = brainsAt(tmp);
const bFish = brains.brainOf('whale');
const bSis = brains.brainOf('sister');
fs.mkdirSync(bSis.notes, { recursive: true });
// 测试不联网：所有链接的网络请求都换成桩。默认的桩一被调用就记下来并抛错；要测网上找书的用例自己传 fetchImpl。
const netCalls = [];
const noNet = async (url) => { netCalls.push(String(url)); throw new Error('测试不联网'); };
const mk = (who, extra = {}) => createLibraryLink({ who, root: tmp, dataHome, repo: REPO, brain: who === 'sister' ? bSis : bFish, env: { ...process.env, DLOLIB_HOME: '' }, fetchImpl: noNet, minGapMs: 0, sleepImpl: async () => {},
  fetchLimits: { fetch: 100, search: 100, unfinished: 100 }, readPace: { chunkMax: 6000, readsBeforeThought: 1000 }, selfPaced: false, ...extra }); // selfPaced（姐姐不设限）另有一节测 // 次数和慢慢读另有专门的一节测
const fish = mk('fish');
const sister = mk('sister');

// ── 谁 / 是否启用 / 文件位置 ──
{
  assert.equal(libraryWho({}), 'fish');
  assert.equal(libraryWho({ BILI_WATCHER: 'sister' }), 'sister');
  assert.equal(libraryWho({ BILI_WATCHER: 'sister', LIBRARY_WHO: 'fish' }), 'fish');
  assert.equal(libraryEnabled({ env: { LIBRARY_ENABLED: '0' }, root: tmp }), false);
  assert.equal(libraryEnabled({ env: { DLOLIB_HOME: dataHome }, root: tmp }), true);
  assert.equal(libraryEnabled({ env: { DLOLIB_HOME: path.join(tmp, '没有') }, root: tmp }), false);
  assert.equal(momentsFile('R', 'sister'), path.join('R', 'sister', 'state', 'library-moments-sister.jsonl'));
  assert.equal(momentsFile('R', 'fish'), path.join('R', 'state', 'library-moments-fish.jsonl'));
  ok('认是谁、开关、影子记录文件放哪');
}

// ── 工具表：两人同名（收书、网上找书、逛梗百科都有），书架管理员的四个只有姐姐有；说明里没有运维词 ──
{
  const collect = (link) => { const names = []; registerLibraryTools({ tool: (n, d) => names.push([n, d]) }, z, link, { memeTools: true }); return names; };
  const f = collect(fish).map((x) => x[0]);
  const s = collect(sister).map((x) => x[0]);
  assert.deepEqual(f, ['library_lookup', 'library_save', 'library_mark', 'library_scan', 'library_browse', 'shelf_list', 'shelf_status', 'shelf_read', 'shelf_reread', 'shelf_bookmark', 'shelf_inbox', 'shelf_add', 'book_search', 'book_fetch']);
  assert.deepEqual(s, [...f, 'shelf_arrange', 'shelf_edit', 'shelf_remove', 'shelf_trash']);
  for (const admin of ['shelf_arrange', 'shelf_edit', 'shelf_remove', 'shelf_trash']) assert.ok(!f.includes(admin), `妹妹不该有 ${admin}`);
  for (const [n, d] of collect(sister)) {
    assert.ok(d.length > 10, n);
    for (const bad of ['控制台', '花费', '额度', '上限', '令牌', 'token', '重启', '必须', '禁止', '后台']) assert.ok(!d.includes(bad), `${n} 的说明里不该有「${bad}」`);
  }
  assert.equal(Object.keys(LIBRARY_TOOL_DOCS).length, 18); // 10-31 加了 shelf_reread（回头翻读过的部分）
  assert.match(LIBRARY_TOOL_DOCS.book_fetch, /zh\.wikisource\.org/);
  assert.match(LIBRARY_TOOL_DOCS.book_fetch, /www\.gutenberg\.org/);
  assert.match(LIBRARY_TOOL_DOCS.book_fetch, /gutenberg\.net\.au/);
  assert.match(LIBRARY_TOOL_DOCS.book_search, /gutenberg-au/);
  for (const bad of ['页面', '控制台']) for (const k of ['book_search', 'book_fetch']) assert.ok(!LIBRARY_TOOL_DOCS[k].includes(bad), `${k} 的说明里不该有「${bad}」`);
  assert.doesNotMatch(LIBRARY_TOOL_DOCS.shelf_add, /只有你能做/);
  ok('两人同名的工具（含收书 / 网上找书 / 逛梗百科）；书架管理员四个只有姐姐有；说明里没有运维词');
}

// ── 查 / 存：谁存的由进程固定；两人互相看得到 ──
{
  let r = await fish.lookup({ query: '蓝色大肥鱼' });
  assert.match(r.text, /书里没找到/);
  r = await fish.save({ name: '蓝色大肥鱼', brief: '测试用的一句话意思', where: '某个测试群' });
  assert.match(r.text, /存好了/);
  r = await sister.lookup({ query: '蓝色大肥鱼' });
  assert.match(r.text, /蓝色大肥鱼/);
  assert.match(r.text, /小鲸鱼/);
  r = await sister.save({ name: '蓝色大肥鱼', brief: '重复', where: '群' });
  assert.match(r.text, /没存成/);
  r = await sister.save({ name: '带号码', brief: '加我13812345678', where: '群' });
  assert.match(r.text, /没存成/);
  const rows = fs.readFileSync(path.join(dataHome, 'books', 'memes', 'entries.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].source.by, 'fish');
  r = await fish.scan({ message: '今天天气不错' });
  assert.equal(r.isError, false);
  ok('library_lookup / save / scan：谁存的固定、重复和带号码的存不进去');
}

// ── 收书：只认收件夹，rights 要写清，路径守卫 ──
{
  let r = sister.inbox();
  assert.deepEqual(r.find((d) => d.id === 'gift').files, ['小样.txt']);
  assert.ok(!r.some((d) => d.id === 'own' && d.files.length), '她自己的收书夹还没有东西');
  for (const bad of ['../x.txt', '..\\x.txt', 'C:\\Windows\\win.ini', '/etc/passwd', '//host/share/a.txt', '小样.txt:evil', `${GIFT_DIR_NAME}/../小样.txt`, '子/小样.txt']) {
    assert.equal(sister.resolveIntake(bad).ok, false, `应该拒绝 ${bad}`);
  }
  assert.equal(sister.resolveIntake('不存在.txt').ok, false);
  assert.equal(sister.resolveIntake('小样.txt').ok, true);
  assert.equal(sister.resolveIntake(`${GIFT_DIR_NAME}/小样.txt`).ok, true);
  r = await sister.shelfAdd({ file: '小样.txt', title: '小样', rights: 'pirated' });
  assert.equal(r.isError, true);
  assert.match(r.text, /不收来路不明/);
  r = await sister.shelfAdd({ file: '小样.txt', title: '小样', rights: 'user-owned', author: '测试' });
  assert.ok(!r.isError, r.text);
  r = await sister.shelfAdd({ file: '小样.txt', title: '小样', rights: 'user-owned', author: '测试' });
  assert.equal(r.isError, true);
  assert.match(r.text, /已经在书架上/);
  // 她自己放的收书夹：只收公版 / 开放许可，而且要写来源网址
  fs.mkdirSync(sister.ownDir, { recursive: true });
  fs.writeFileSync(path.join(sister.ownDir, '公版小样.txt'), body.slice(0, 5000));
  assert.deepEqual(sister.inbox().find((d) => d.id === 'own').files, ['公版小样.txt']);
  r = await sister.shelfAdd({ file: '公版小样.txt', title: '公版小样', rights: 'user-owned', url: 'https://example.org/a' });
  assert.match(r.text, /rights 只能是/);
  r = await sister.shelfAdd({ file: '公版小样.txt', title: '公版小样', rights: 'public-domain' });
  assert.match(r.text, /网址/);
  r = await sister.shelfAdd({ file: '公版小样.txt', title: '公版小样', rights: 'public-domain', url: 'https://example.org/a' });
  assert.ok(!r.isError, r.text);
  // 链接（有的机器没权限造链接，造不出来就跳过这一条）
  try {
    fs.symlinkSync(path.join(tmp, 'state', 'clock-skew.json'), path.join(gift, '链接.txt'));
    assert.equal(sister.resolveIntake('链接.txt').ok, false, '链接不收');
  } catch (e) { if (e.code !== 'EPERM' && e.code !== 'EEXIST') throw e; }
  const list = await sister.shelfList();
  assert.match(list.text, /小样/);
  assert.match(list.text, /公版小样/);
  ok('收书：只认收件夹、路径守卫、rights 要写清、自己放的要附网址');
}

// ── 读书：状态、分段、额度（各人各算）、一起读、书签、读书笔记、影子记录 ──
{
  const momentsOf = (who) => { try { return fs.readFileSync(momentsFile(tmp, who), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
  let r = await fish.shelfStatus({ book: '小样', status: 'want' });
  assert.match(r.text, /想读/);
  r = await fish.shelfRead({ book: '小样', chars: 1500 });
  assert.match(r.text, /小样第1段/);
  assert.match(r.text, /今天读了 \d+ 字，一天能读2600 字，还剩 \d+ 字/); // 2026-10-31 老大：每段都带今天的字数
  let m = momentsOf('fish');
  assert.equal(m.length, 1);
  assert.equal(m[0].kind, 'reading');
  assert.ok(m[0].chars > 1000);
  assert.match((await fish.shelfList()).text, /（在读）/);
  // 姐姐自己的进度不受影响
  r = await sister.shelfRead({ book: '小样', chars: 600 });
  assert.match(r.text, /小样第1段/);
  // 一起读：进度共用，姐姐读了一段，妹妹接着读下一段
  const a = await sister.shelfRead({ book: '小样', chars: 800, together: true });
  const b = await fish.shelfRead({ book: '小样', chars: 800, together: true });
  assert.notEqual(a.text, b.text);
  assert.match(b.text, /小样第/);
  // 小鲸鱼的额度（2600）用完了：告诉她今天的字数读完了、明天接着读；姐姐不受影响
  let last = null, prev = null;
  for (let i = 0; i < 6; i += 1) { prev = last; last = await fish.shelfRead({ book: '小样', chars: 1500 }); if (last.structured?.limitReached) break; }
  assert.ok(last.structured?.limitReached, '额度应该用完');
  assert.match(last.text, /今天的2600 字读完了，新的明天接着读.*shelf_reread 回头翻（不算字数）/);
  if (prev && !prev.structured?.limitReached) assert.match(prev.text, /读得有点快|剩得不多|今天的读完了/); // 读快了、剩少了只叮嘱一句
  assert.ok(!(await sister.shelfRead({ book: '小样', chars: 600 })).structured?.limitReached);
  // 书签 + 感想 → 脑子 日子/读书/
  r = await fish.shelfBookmark({ book: '小样', note: '风吹窗帘这一句我喜欢' });
  assert.match(r.text, /夹好了/);
  assert.match(r.text, /日子\/读书\//);
  const noteFile = fish.readingNoteFile('小样');
  const note = fs.readFileSync(noteFile, 'utf8');
  assert.match(note, /^# 《小样》读书笔记/);
  assert.match(note, /风吹窗帘这一句我喜欢/);
  assert.ok(noteFile.startsWith(bFish.days));
  r = await fish.shelfBookmark({ book: '小样' }); // 没写感想：不往脑子里写
  assert.equal(fs.readFileSync(noteFile, 'utf8').split('\n').filter((l) => l.startsWith('- ')).length, 1);
  assert.ok(!fs.existsSync(sister.readingNoteFile('小样')), '姐姐没写感想，她的脑子里没有东西');
  // 一起读的书签：两人共用，感想进写它的人自己的脑子
  r = await sister.shelfBookmark({ book: '小样', together: true, note: '一起读到这里' });
  assert.match(fs.readFileSync(sister.readingNoteFile('小样'), 'utf8'), /一起读到这里/);
  assert.match(fs.readFileSync(sister.readingNoteFile('小样'), 'utf8'), /一起读的/);
  // 读完一本：成就感的影子记录 + 提示去哪写读后感
  let done = null;
  for (let i = 0; i < 40; i += 1) { done = await sister.shelfRead({ book: '公版小样', chars: 3000 }); if (done.structured?.finished) break; }
  assert.ok(done.structured?.finished);
  assert.match(done.text, /读完了/);
  assert.match(done.text, /日子\/读书\/公版小样\.md/);
  assert.ok(momentsOf('sister').some((x) => x.kind === 'book_done' && x.title === '公版小样'));
  assert.ok(momentsOf('sister').filter((x) => x.kind === 'reading').length >= 2);
  // 出错的读（没有这本书）不记影子
  const before = momentsOf('sister').length;
  r = await sister.shelfRead({ book: '没有这本书' });
  assert.equal(momentsOf('sister').length, before);
  ok('读书：状态 / 分段 / 各人额度 / 一起读 / 书签感想进脑子 / 读完的影子记录');
}

// ── 2026-10-31 图书馆权限调整：小鲸鱼也能收书 ──
{
  const gift2 = path.join(gift, '鱼的书.txt');
  fs.writeFileSync(gift2, `${'这是妹妹放上书架的一本小书。'.repeat(80)}\n\n`.repeat(6));
  assert.ok(fish.inbox().some((d) => d.id === 'gift' && d.files.includes('鱼的书.txt')), '妹妹也看得到老大送的书');
  const own = fish.inbox().find((d) => d.id === 'own');
  assert.ok(own, '妹妹有自己的收书夹');
  assert.equal(fish.ownDir, path.join(bFish.notes, '读书', '收书'), '照姐姐的位置：脑子/笔记/读书/收书/');
  // 同一套规矩：rights 要写清、不收来路不明的
  let r = await fish.shelfAdd({ file: '鱼的书.txt', title: '鱼的书', rights: 'pirated' });
  assert.equal(r.isError, true);
  assert.match(r.text, /不收来路不明/);
  r = await fish.shelfAdd({ file: '鱼的书.txt', title: '鱼的书', rights: 'user-owned', author: '老大送的' });
  assert.ok(!r.isError, r.text);
  assert.match((await fish.shelfList()).text, /鱼的书/);
  assert.match((await sister.shelfList()).text, /鱼的书/, '姐姐也看得到');
  const rows = (await sister.cli(['shelf', 'list'])).json;
  assert.equal(rows.find((b) => b.title === '鱼的书').addedBy, 'fish', '谁收的由进程固定');
  // 她自己的收书夹：只收公版 / 开放许可，要写来源网址
  fs.mkdirSync(fish.ownDir, { recursive: true });
  fs.writeFileSync(path.join(fish.ownDir, '妹妹的公版.txt'), body.slice(0, 4000));
  assert.deepEqual(fish.inbox().find((d) => d.id === 'own').files, ['妹妹的公版.txt']);
  assert.match((await fish.shelfAdd({ file: '妹妹的公版.txt', title: '妹妹的公版', rights: 'user-owned', url: 'https://example.org/f' })).text, /rights 只能是/);
  assert.match((await fish.shelfAdd({ file: '妹妹的公版.txt', title: '妹妹的公版', rights: 'public-domain' })).text, /网址/);
  r = await fish.shelfAdd({ file: '妹妹的公版.txt', title: '妹妹的公版', rights: 'public-domain', url: 'https://example.org/f', category: '散文' });
  assert.ok(!r.isError, r.text);
  assert.equal((await fish.cli(['shelf', 'list'])).json.find((b) => b.title === '妹妹的公版').category, '散文');
  // 路径守卫两人一样
  for (const bad of ['../x.txt', 'C:\\Windows\\win.ini', '/etc/passwd', '//host/share/a.txt']) assert.equal(fish.resolveIntake(bad).ok, false, `妹妹也不能收 ${bad}`);
  assert.equal(fish.resolveIntake(path.join(sister.ownDir, '公版小样.txt')).ok, false, '妹妹碰不到姐姐的收书夹');
  // 书名以 - 开头也不会被当成参数
  fs.writeFileSync(path.join(gift, '横杠.txt'), '一点内容。\n'.repeat(30));
  r = await fish.shelfAdd({ file: '横杠.txt', title: '--不是参数', rights: 'user-owned' });
  assert.ok(!r.isError, r.text);
  ok('小鲸鱼也能收书上架：同一套规矩（rights 必填、自己放的要附来源、路径守卫），收书夹在她自己脑子里的 笔记/读书/收书');
}

// ── 2026-10-31 老大：慢慢读（读两段提醒写一句感想、自己取来没读完的书最多两本、放下要写原因；说出来的都是提醒）──
{
  for (const f of [path.join(tmp, 'state', 'library-reading-fish.json'), path.join(tmp, 'sister', 'state', 'library-reading-sister.json')]) fs.rmSync(f, { force: true }); // 前面读过的段数清零
  const slowS = mk('sister', { readPace: null });
  let r = await slowS.shelfRead({ book: '小样' });
  assert.ok(r.structured?.ok, r.text);
  assert.ok(r.structured.chars <= 1300, `默认一段一千字左右：${r.structured.chars}`);
  r = await slowS.shelfRead({ book: '小样', chars: 3000 });
  assert.ok(r.structured.chars <= 1800, `一段最多一千五（停在段落结尾，可能多一点）：${r.structured.chars}`);
  r = await slowS.shelfRead({ book: '小样' });
  assert.equal(r.structured?.needThought, true, '连着两段以后先提醒写感想');
  assert.equal(r.isError, false, '是提醒，不是报错');
  assert.match(r.text, /停一停/);
  assert.doesNotMatch(r.text, /必须|不许|禁止|不准/);
  assert.ok((await slowS.shelfRead({ book: '小样', together: true })).structured?.ok, '一起读的进度另算');
  r = await slowS.shelfBookmark({ book: '小样', note: '好' });
  assert.match(r.text, /多写几个字/);
  assert.equal((await slowS.shelfRead({ book: '小样' })).structured?.needThought, true, '太短的不算感想');
  await slowS.shelfBookmark({ book: '小样', note: '窗帘一直被风吹起来，像在等谁回来' });
  assert.ok((await slowS.shelfRead({ book: '小样' })).structured?.ok, '写了感想就接着读');
  // 自己取来、没读完的书最多两本；老大送的不算
  const slowF = mk('fish', { fetchLimits: { unfinished: 2 } });
  fs.writeFileSync(path.join(fish.ownDir, '第二本.txt'), body.slice(0, 3000));
  fs.writeFileSync(path.join(fish.ownDir, '第三本.txt'), body.slice(0, 3000));
  r = await slowF.shelfAdd({ file: '第二本.txt', title: '第二本', rights: 'public-domain', url: 'https://example.org/2' });
  assert.ok(!r.isError, r.text);
  r = await slowF.shelfAdd({ file: '第三本.txt', title: '第三本', rights: 'public-domain', url: 'https://example.org/3' });
  assert.equal(r.isError, true, '手上已经有两本没读完');
  assert.match(r.text, /《妹妹的公版》、《第二本》/);
  assert.doesNotMatch(r.text, /鱼的书/, '老大送的书不算');
  assert.match(r.text, /放下/);
  assert.equal((await slowF.shelfStatus({ book: '第二本', status: 'drop' })).isError, true, '放下要写一句为什么');
  r = await slowF.shelfStatus({ book: '第二本', status: 'drop', reason: '有点难懂，过阵子再读' });
  assert.ok(!r.isError, r.text);
  assert.match(fs.readFileSync(fish.readingNoteFile('第二本'), 'utf8'), /先放下了：有点难懂/);
  r = await slowF.shelfAdd({ file: '第三本.txt', title: '第三本', rights: 'public-domain', url: 'https://example.org/3' });
  assert.ok(!r.isError, `放下一本以后能再收：${r.text}`);
  await slowF.shelfStatus({ book: '第二本', status: 'reading' });
  fs.writeFileSync(path.join(fish.ownDir, '第四本.txt'), body.slice(0, 3000));
  assert.equal((await slowF.shelfAdd({ file: '第四本.txt', title: '第四本', rights: 'public-domain', url: 'https://example.org/4' })).isError, true, '又拿起来读就又算在手上');
  ok('慢慢读：一段一千字左右、连读两段提醒写一句感想（提醒不是报错）、自己取来没读完的最多两本、放下要写原因并记进读书笔记');
}

// ── 逛梗百科：按话题 / 来源 / 最近新增 / 随便翻翻，分页，短 ──
{
  for (const n of ['测试梗一', '测试梗二', '测试梗三', '测试梗四']) {
    const r = await sister.save({ name: n, brief: `${n}的意思，随便写的一句话`, where: '测试群' });
    assert.match(r.text, /存好了/, r.text);
  }
  for (const who of [fish, sister]) {
    let r = await who.browse({ mode: 'source' });
    assert.match(r.text, /自己学的（5）/);
    r = await who.browse({ mode: 'recent', per_page: 2 });
    assert.equal(r.text.match(/· 「/g).length, 2);
    assert.match(r.text, /第 1\/3 页/);
    assert.match(r.text, /page=2/);
    const p3 = await who.browse({ mode: 'recent', per_page: 2, page: 3 });
    assert.equal(p3.text.match(/· 「/g).length, 1);
    assert.doesNotMatch(p3.text, /接着翻/);
    assert.match((await who.browse({ mode: 'recent', per_page: 2, page: 9 })).text, /这一页没有了/);
    r = await who.browse({ mode: 'topic', value: '测试梗' });
    assert.equal(r.text.match(/· 「/g).length, 4, '不是类型就当关键词找');
    assert.match((await who.browse({ mode: 'topic' })).text, /话题/);
    r = await who.browse({ mode: 'random', per_page: 3 });
    assert.match(r.text, /随手翻到 3 条/);
    assert.match((await who.browse({ mode: 'bogus' })).text, /没翻成/);
    assert.ok((await who.browse({ mode: 'recent', per_page: 10 })).text.length < 1200, '输出要短');
  }
  // 同一个 browse 在工具里：每页条数有上限（zod 拦在 10 条）
  const handlers = {};
  registerLibraryTools({ tool: (n, d, schema, h) => { handlers[n] = { schema, h }; } }, z, fish, { memeTools: true });
  assert.equal(handlers.library_browse.schema.per_page.safeParse(11).success, false);
  assert.equal(handlers.library_browse.schema.per_page.safeParse(10).success, true);
  assert.equal(handlers.library_browse.schema.mode.safeParse('nonsense').success, false);
  ok('逛梗百科：话题 / 来源 / 最近新增 / 随便翻翻，分页，每页上限 10，输出短，两人一样');
}

// ── 网上找书：HTML 转文本、网址白名单、版权判断（纯函数，不联网）──
const { htmlToPlainText, parseBookUrl, judgeWikisource, createBookFetcher, createFetchGuard, FETCH_SITES, BOOK_MAX_BYTES, FETCH_DAILY_MAX, SEARCH_DAILY_MAX,
  decodeBytes, parseLifeYears, judgeChinaPd, parsePgaIndex, cleanPgaText, normSearch, CHINA_PD_YEARS } = await import('../src/library-fetch.js');
{
  const html = '<div class="mw-parser-output"><div id="headerContainer"><table class="header"><tr><td>页眉：不要这个</td></tr></table></div>'
    + '<p>第一段&nbsp;有&amp;符号&#20013;。<sup class="reference"><a href="#n1">[1]</a></sup></p>'
    + '<script>var bad = 1;</script><style>.x{}</style><!-- 注释 -->'
    + '<div class="poem"><p>窗外的风<br />吹过屋檐<br /></p></div>'
    + '<p><ruby>汉<rt>han</rt></ruby>字<span class="mw-editsection">[编辑]</span></p>'
    + '<div class="noprint"><div>嵌套的<div>提示</div>也要丢</div></div><p>最后一段</p></div>';
  const t = htmlToPlainText(html);
  assert.match(t, /^第一段 有&符号中。/);
  assert.match(t, /窗外的风\n吹过屋檐/);
  assert.match(t, /汉字/);
  assert.match(t, /最后一段$/);
  for (const bad of ['页眉', '[1]', 'bad', 'han', '[编辑]', '提示', '注释', '.x{']) assert.ok(!t.includes(bad), `不该留下 ${bad}`);
  assert.ok(!/\n{3,}/.test(t));
  // 站点表：两个，各有理由
  assert.deepEqual(FETCH_SITES.map((s) => s.host), ['zh.wikisource.org', 'www.gutenberg.org', 'gutenberg.net.au']);
  assert.ok(FETCH_SITES.every((s) => s.why.length > 20));
  // 网址：认哪些
  let p = parseBookUrl('https://zh.wikisource.org/wiki/%E4%B8%80%E4%BB%B6%E5%B0%8F%E4%BA%8B');
  assert.deepEqual([p.ok, p.title], [true, '一件小事']);
  p = parseBookUrl('http://zh.wikisource.org/wiki/呐喊/一件小事');
  assert.deepEqual([p.ok, p.title, p.url.startsWith('https://')], [true, '呐喊/一件小事', true], 'http 当 https 用');
  p = parseBookUrl('https://zh.wikisource.org/w/index.php?title=一件小事');
  assert.equal(p.ok, true);
  for (const g of ['https://www.gutenberg.org/ebooks/1342', 'https://www.gutenberg.org/cache/epub/1342/pg1342.txt', 'https://www.gutenberg.org/files/1342/1342-0.txt', 'https://www.gutenberg.org/ebooks/1342.txt.utf-8']) {
    p = parseBookUrl(g);
    assert.deepEqual([p.ok, p.id, p.url], [true, '1342', 'https://www.gutenberg.org/ebooks/1342'], g);
  }
  // 不认哪些：白名单外、像是白名单其实不是、内网、别的协议、带账号、乱端口、维基文库的非作品页
  for (const bad of [
    'https://evil.example.com/wiki/x', 'https://zh.wikisource.org.evil.com/wiki/x', 'https://zh.wikisource.org@evil.com/wiki/x', 'https://evil.com/?u=zh.wikisource.org',
    'https://en.wikisource.org/wiki/Foo', 'https://zh.wikipedia.org/wiki/鲁迅', 'https://zh.m.wikisource.org/wiki/x', 'http://127.0.0.1/wiki/x', 'http://localhost:3212/api', 'file:///etc/passwd', 'ftp://zh.wikisource.org/wiki/x',
    'https://user:pw@zh.wikisource.org/wiki/x', 'https://zh.wikisource.org:8443/wiki/x', 'https://www.gutenberg.org:8080/ebooks/1',
    'https://zh.wikisource.org/wiki/Special:Search', 'https://zh.wikisource.org/wiki/Author:鲁迅', 'https://zh.wikisource.org/wiki/作者:魯迅', 'https://zh.wikisource.org/wiki/Talk:x', 'https://zh.wikisource.org/wiki/',
    'https://zh.wikisource.org/w/index.php?title=x&oldid=5', 'https://zh.wikisource.org/w/api.php?action=query', 'https://www.gutenberg.org/', 'https://www.gutenberg.org/ebooks/search/?query=x', 'https://gutenberg.org/ebooks/1342',
    'https://book.qidian.com/info/1', 'https://pan.baidu.com/s/xxx', 'not a url', ''
  ]) assert.equal(parseBookUrl(bad).ok, false, `应该拒绝 ${bad}`);
  // 版权判断
  assert.equal(judgeWikisource({ title: '一件小事', categories: ['公有领域作品'] }).rights, 'public-domain');
  assert.equal(judgeWikisource({ categories: ['CC BY-SA 4.0 授权作品'] }).rights, 'open-license');
  assert.equal(judgeWikisource({ title: 'x', categories: ['小说'] }).rights, 'public-domain', '没有单独标记时按站规算公版，并在说明里写明');
  for (const risky of [{ categories: ['受版权保护的作品'] }, { templates: ['Template:Copyrighted'] }, { categories: ['尚未进入公有领域的作品'] }, { categories: ['Copyright violations'] }, { categories: ['疑似侵权'] }, { templates: ['Template:Copyvio'] }, { text: '版权保护：本作品尚未进入公有领域。' }]) {
    const v = judgeWikisource(risky);
    assert.equal(v.ok, false, JSON.stringify(risky));
    assert.match(v.error, /不收/);
  }
  ok('网上找书的纯函数：网页转文本、网址白名单（白名单外 / 内网 / 仿冒域名 / 非作品页都拒）、版权状态判断');
}

// ── 网上找书：整条路（桩，不联网）──
const clock = { t: Date.now() };
const makeNet = () => {
  const calls = [];
  const wsPages = {};
  const pg = {};
  const pga = { files: {} };
  const status = {};
  const fetchImpl = async (url, maxChars, opts) => {
    const u = new URL(url);
    calls.push({ url: String(url), host: u.hostname, path: u.pathname, maxChars, ua: opts?.userAgent, raw: opts?.raw === true });

    if (status[u.hostname]) return { statusCode: status[u.hostname], body: status[u.hostname] === 403 ? '<html>Just a moment...</html>' : '', truncated: false };

    if (u.hostname === 'zh.wikisource.org') {
      const act = u.searchParams.get('action');

      if (act === 'parse') {
        const page = wsPages[u.searchParams.get('page')];

        if (!page) return { statusCode: 200, body: JSON.stringify({ error: { code: 'missingtitle', info: 'x' } }), truncated: false };
        if (page.raw) return { statusCode: 200, body: page.raw, truncated: page.truncated === true };

        return { statusCode: 200, body: JSON.stringify({ parse: { title: page.title, pageid: 1, text: page.html, categories: (page.categories || []).map((c) => ({ category: c })), templates: (page.templates || []).map((t) => ({ ns: 10, title: t })) } }), truncated: false };
      }

      if (act === 'query') {
        const q = u.searchParams.get('srsearch');

        return { statusCode: 200, body: JSON.stringify({ query: { search: q === '没有的书' ? [] : [{ title: `测试集/${q}`, wordcount: 321 }, { title: `${q} 二`, wordcount: 99 }] } }), truncated: false };
      }
    }

    if (u.hostname === 'www.gutenberg.org') {
      if (u.pathname.startsWith('/ebooks/search.opds')) {
        return { statusCode: 200, truncated: false, body: '<?xml version="1.0"?><feed xmlns="http://www.w3.org/2005/Atom"><title>Search</title>'
          + '<entry><title>A Small Test Book</title><content type="text">Test Writer</content><id>https://www.gutenberg.org/ebooks/99001.opds</id><link rel="subsection" href="/ebooks/99001.opds"/></entry>'
          + '<entry><title>Next Page</title><link href="/ebooks/search.opds/?query=x&amp;start_index=26" rel="next"/></entry></feed>' };
      }

      const m = /^\/cache\/epub\/(\d+)\/pg\d+\.txt$/.exec(u.pathname);

      if (m && pg[m[1]]) return { statusCode: 200, body: pg[m[1]], truncated: false };

      return { statusCode: 404, body: 'not found', truncated: false };
    }

    // 澳大利亚古腾堡：pga.files 里放书页 / 索引页的字节（Latin-1），没有的就 404；返回的是字节（buffer），和真实的网络层一样
    if (u.hostname === 'gutenberg.net.au') {
      const f = pga.files[u.pathname];

      if (f) return { statusCode: 200, buffer: Buffer.isBuffer(f) ? f : Buffer.from(f, 'latin1') };

      return { statusCode: 404, buffer: Buffer.from('not found') };
    }

    throw new Error(`桩不认识的地址：${url}`);
  };

  return { fetchImpl, calls, wsPages, pg, status, pga };
};
const WS_BODY = `<p>${'这是我自己写的一小段测试文字，不是任何真实的书。'.repeat(8)}<sup class="reference"><a href="#n1">[1]</a></sup></p><p>第二段&nbsp;有&amp;符号。<br />换一行。</p>`;
const wsHtml = (extra = '') => `<div class="mw-content-ltr mw-parser-output" lang="zh-Hans"><div id="headerContainer"><table class="header"><tr><td>作者：<a href="/wiki/Author:%E6%B5%8B%E8%AF%95%E4%BD%9C%E8%80%85" title="Author:测试作者">测试作者</a></td></tr></table></div>${WS_BODY}${extra}</div>`;
const PG_TXT = (id, { copyright = false, marker = true } = {}) => ['\uFEFFThe Project Gutenberg eBook of A Small Test Book', '', 'This eBook is for the use of anyone anywhere in the United States and', 'most other parts of the world at no cost and with almost no restrictions whatsoever.', '',
  'Title: A Small Test Book', 'Author: Test Writer', `Release date: January 1, 2000 [eBook #${id}]`, copyright ? 'This ebook is copyrighted and used by permission.' : '', '',
  marker ? '*** START OF THE PROJECT GUTENBERG EBOOK A SMALL TEST BOOK ***' : '', '', 'Chapter 1', '', `It was a quiet morning and the wind moved the curtains a little. ${'Nothing else happened for a long while. '.repeat(6)}`, '', 'Chapter 2', '', 'The end of a very short invented story.', '',
  '*** END OF THE PROJECT GUTENBERG EBOOK A SMALL TEST BOOK ***', '', 'License boilerplate that must be stripped.'].join('\r\n');
const shelfOf = async (l) => (await l.cli(['shelf', 'list'])).json;
const resetFetchState = () => { for (const f of [path.join(tmp, 'state', 'library-fetch-fish.json'), path.join(tmp, 'sister', 'state', 'library-fetch-sister.json')]) fs.rmSync(f, { force: true }); };

{
  resetFetchState();
  const net = makeNet();
  const fishNet = mk('fish', { fetchImpl: net.fetchImpl, nowMs: () => clock.t });
  const sisNet = mk('sister', { fetchImpl: net.fetchImpl, nowMs: () => clock.t });

  // 1. 白名单外的网址：连请求都不发，给家常话
  for (const bad of ['https://evil.example.com/wiki/x', 'https://zh.wikisource.org.evil.com/wiki/x', 'http://127.0.0.1/', 'https://pan.baidu.com/s/abc', 'https://www.gutenberg.org:8080/ebooks/1']) {
    const r = await fishNet.bookFetch({ url: bad });
    assert.equal(r.isError, true, bad);
    assert.match(r.text, /不在我能取书的地方/);
    assert.match(r.text, /盗版站/);
  }
  assert.equal(net.calls.length, 0, '白名单外一次请求都没发');

  // 2. 维基文库：取回、转文本、上架，来源和许可自动写上；妹妹也行
  net.wsPages['测试集/测试文章'] = { title: '测试集/测试文章', html: wsHtml('<div class="licenseContainer licenseBanner"><div><p>这部作品属于公有领域。</p></div></div><div class="licensetpl"><p><span>Public domain</span><span>false</span></p></div>'), categories: ['公有领域作品'], templates: ['Template:Header'] };
  let r = await fishNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/测试集/测试文章', category: '测试' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /取回来了/);
  assert.match(r.text, /维基文库/);
  assert.match(r.text, /公版/);
  assert.equal(net.calls.length, 1);
  assert.equal(net.calls[0].host, 'zh.wikisource.org');
  assert.match(net.calls[0].url, /action=parse/);
  assert.match(net.calls[0].ua, /DigitalLifeLibrary/);
  assert.ok(net.calls[0].maxChars <= BOOK_MAX_BYTES);
  let row = (await shelfOf(fishNet)).find((b) => b.title === '测试文章');
  assert.ok(row, '上了书架');
  assert.deepEqual([row.author, row.addedBy, row.category], ['测试作者', 'fish', '测试']);
  assert.equal(row.sourceUrl, `https://zh.wikisource.org/wiki/${encodeURIComponent('测试集/测试文章').replaceAll('%2F', '/')}`);
  assert.match(row.license, /公有领域/);
  const read = await sisNet.shelfRead({ book: '测试文章', chars: 3000 });
  assert.match(read.text, /这是我自己写的一小段测试文字/);
  assert.match(read.text, /第二段 有&符号。\n换一行。/);
  assert.doesNotMatch(read.text, /\[1\]|作者：|这部作品属于公有领域|Public domain|false/, '页眉、脚注、页脚的许可框都不进正文');

  // 3. 同一个网址再取：直接说已经在书架上，不再请求
  const before = net.calls.length;
  r = await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/测试集/测试文章' });
  assert.equal(r.isError, true);
  assert.match(r.text, /已经在书架上/);
  assert.equal(net.calls.length, before);

  // 4. 版权保护的页面：拒；开放许可的：收，许可类别是 open-license；目录页：拒；不存在：拒
  net.wsPages['受保护的作品'] = { title: '受保护的作品', html: wsHtml(), categories: ['受版权保护的作品'] };
  r = await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/受保护的作品' });
  assert.equal(r.isError, true);
  assert.match(r.text, /版权/);
  assert.match(r.text, /不收/);
  net.wsPages['未到公版期'] = { title: '未到公版期', html: `<div class="mw-parser-output"><div class="ambox">版权保护：本作品尚未进入公有领域。</div>${WS_BODY}</div>` };
  assert.equal((await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/未到公版期' })).isError, true, '页面开头写着版权保护的也拒');
  net.wsPages['带警告许可框'] = { title: '带警告许可框', html: wsHtml('<div class="licenseContainer warningLicenseContainer"><div>版权状态存在争议</div></div>'), categories: ['小说'] };
  assert.match((await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/带警告许可框' })).text, /警告/, '许可框带警告的拒');
  net.wsPages['自由授权的作品'] = { title: '自由授权的作品', html: wsHtml(), categories: ['CC BY-SA 4.0 授权作品'] };
  r = await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/自由授权的作品' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /开放许可/);
  assert.equal((await shelfOf(sisNet)).find((b) => b.title === '自由授权的作品').addedBy, 'sister');
  net.wsPages['目录页'] = { title: '目录页', html: `<div class="mw-parser-output"><ul>${'<li><a href="/wiki/x">某一篇</a></li>'.repeat(8)}</ul></div>` };
  r = await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/目录页' });
  assert.match(r.text, /目录页/);
  net.wsPages['太短'] = { title: '太短', html: '<div class="mw-parser-output"><p>一句话。</p></div>' };
  assert.match((await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/太短' })).text, /字太少/);
  r = await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/没有这一页' });
  assert.match(r.text, /没有这本书/);
  const titles = (await shelfOf(sisNet)).map((b) => b.title);
  for (const no of ['受保护的作品', '未到公版期', '目录页', '太短']) assert.ok(!titles.includes(no), `${no} 不该上架`);

  // 5. 太大：被截断的、没截断但字节数超 5MB 的，都不收
  net.wsPages['太大一'] = { raw: '{"parse":{"title":"太大一","text":"', truncated: true };
  assert.match((await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/太大一' })).text, /太大了/);
  net.wsPages['太大二'] = { title: '太大二', html: `<div class="mw-parser-output"><p>${'字'.repeat(1_900_000)}</p></div>` };
  r = await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/太大二' });
  assert.equal(r.isError, true);
  assert.match(r.text, /5MB/);
  assert.ok(!(await shelfOf(sisNet)).some((b) => b.title === '太大二'));

  // 6. 古腾堡：取纯文本，去掉头尾的声明，标题作者从文件头取
  net.pg['99001'] = PG_TXT('99001');
  r = await fishNet.bookFetch({ url: 'https://www.gutenberg.org/ebooks/99001' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /古腾堡/);
  assert.match(net.calls.at(-1).url, /^https:\/\/www\.gutenberg\.org\/cache\/epub\/99001\/pg99001\.txt$/);
  row = (await shelfOf(fishNet)).find((b) => b.title === 'A Small Test Book');
  assert.deepEqual([row.author, row.rights, row.sourceUrl], ['Test Writer', 'public-domain', 'https://www.gutenberg.org/ebooks/99001']);
  assert.match(row.license, /古腾堡/);
  const gr = await sisNet.shelfRead({ book: 'A Small Test Book', chars: 3000 }); // 妹妹今天的字数在前面的读书测试里读满了，换姐姐读
  assert.match(gr.text, /Chapter 1/);
  assert.doesNotMatch(gr.text, /START OF|END OF|License boilerplate|Release date/);
  net.pg['99002'] = PG_TXT('99002', { copyright: true });
  assert.match((await fishNet.bookFetch({ url: 'https://www.gutenberg.org/ebooks/99002' })).text, /有版权/);
  net.pg['99003'] = PG_TXT('99003', { marker: false });
  assert.match((await fishNet.bookFetch({ url: 'https://www.gutenberg.org/ebooks/99003' })).text, /公版声明/);
  assert.match((await fishNet.bookFetch({ url: 'https://www.gutenberg.org/ebooks/99004' })).text, /没有这本书/);

  // 7. 找书：两个站都找，来源网址给出来；只找一个站；找不到；一个站不稳也不耽误另一个
  r = await sisNet.bookSearch({ query: '测试' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /维基文库｜《测试集\/测试》/);
  assert.match(r.text, /https:\/\/zh\.wikisource\.org\/wiki\/%E6%B5%8B%E8%AF%95%E9%9B%86\/%E6%B5%8B%E8%AF%95/);
  assert.match(r.text, /古腾堡计划｜《A Small Test Book》 Test Writer/);
  assert.match(r.text, /https:\/\/www\.gutenberg\.org\/ebooks\/99001/);
  assert.doesNotMatch(r.text, /Next Page/);
  assert.match(r.text, /book_fetch/);
  const n0 = net.calls.length;
  r = await sisNet.bookSearch({ query: '测试', site: 'gutenberg' });
  assert.deepEqual(net.calls.slice(n0).map((c) => c.host), ['www.gutenberg.org']);
  r = await sisNet.bookSearch({ query: '没有的书', site: 'wikisource' });
  assert.ok(!r.isError);
  assert.match(r.text, /没找到/);
  net.status['www.gutenberg.org'] = 503;
  r = await sisNet.bookSearch({ query: '测试' });
  assert.ok(!r.isError, '一个站不稳，另一个的结果照给');
  assert.match(r.text, /维基文库｜/);
  assert.match(r.text, /古腾堡计划：.*不太稳/);
  delete net.status['www.gutenberg.org'];

  resetFetchState(); // 前面取过不少本，次数另外测，这里清零
  // 8. 遇到 403 / 验证就停：这个站接下来半小时一次请求都不发（记在 state 里，换个进程也记得）
  net.status['zh.wikisource.org'] = 403;
  net.wsPages['另一篇'] = { title: '另一篇', html: wsHtml() };
  const c0 = net.calls.length;
  r = await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/另一篇' });
  assert.equal(r.isError, true);
  assert.match(r.text, /不让取/);
  assert.equal(net.calls.length, c0 + 1);
  delete net.status['zh.wikisource.org'];
  r = await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/另一篇' });
  assert.match(r.text, /不让取/, '拦住以后先停手');
  assert.equal(net.calls.length, c0 + 1, '没有再发请求');
  const sisNet2 = mk('sister', { fetchImpl: net.fetchImpl, nowMs: () => clock.t });
  assert.match((await sisNet2.bookSearch({ query: '测试', site: 'wikisource' })).text + '', /不让取/, '新起的进程也记得');
  assert.equal(net.calls.length, c0 + 1);
  assert.ok((await sisNet2.bookSearch({ query: '测试', site: 'gutenberg' })).text.includes('古腾堡'), '另一个站不受影响');
  clock.t += 31 * 60e3;
  r = await sisNet2.bookFetch({ url: 'https://zh.wikisource.org/wiki/另一篇' });
  assert.ok(!r.isError, r.text);
  // 429 一样；对方回的是验证页面（200 但不是 JSON）也算
  net.status['zh.wikisource.org'] = 429;
  assert.match((await sisNet2.bookFetch({ url: 'https://zh.wikisource.org/wiki/测试集/测试文章2' })).text, /不让取/);
  delete net.status['zh.wikisource.org'];
  ok('网上找书：白名单外不发请求、维基文库 / 古腾堡取回上架并写来源许可、版权保护 / 目录页 / 太大 / 不存在都拒、找书、403 就停');
}

// ── 澳大利亚古腾堡（gutenberg.net.au）：只取在中国已是公版的书（作者去世满 50 年）。桩，不联网；样书全是我自己编的 ──
const PGA_Y = new Date(clock.t).getFullYear();
const pgaBook = ({ author = 'Jean Testeur (1890-1944)', num = '0399991', title = 'Un Livre Test' } = {}) => Buffer.from(`<!DOCTYPE HTML PUBLIC "-//W3C//DTD HTML 4.01 Transitional//EN">
<html><head><title>${title} By ${author}</title><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1"></head><body>
<!--ebook header include-->
<table align="center"><tr><td><b><a href="/" target="_blank">Project Gutenberg Australia</a></b><br><i>a treasure-trove of literature</i></td><td><a href="/plusfifty.html">BROWSE</a> the site</td></tr></table>
<!--END ebook header include-->
<hr>
<p style="text-align:center">Project Gutenberg Australia<br>
Title: ${title}<br>
Author: ${author}<br>
eBook No.: ${num}h.html<br>
Language: French<br>
Date first posted: April 2003<br>
Date most recently updated: November 2023<br></p>
<p style="text-align:center"><a href="/licence.html">View our
licence and header</a>
</p>
<hr>
<h2>${title}</h2>
<h3>by</h3>
<h2>Jean Testeur</h2>
<hr>
<p>Il était une fois un petit test, écrit pour vérifier les accents. &Ccedil;a c'est l'histoire d'une pomme. ${'La pomme roulait doucement sur la table. '.repeat(8)}</p>
<p>Fin de la deuxième page &mdash; &laquo;&nbsp;voilà&nbsp;&raquo;.</p>
<hr>
<h2>THE END</h2>
<!--ebook footer include-->
<p style="text-align:center"><b>This site is full of FREE ebooks - <a href="http://gutenberg.net.au" target="_blank">Project Gutenberg Australia</a></b></p>
<hr align="center" width="40%">
</body></html>`, 'latin1');
const pgaTxt = ({ author = 'Jean Testeur', num = '0399992', title = 'Un Texte Test' } = {}) => Buffer.from([
  '', '', 'Project Gutenberg Australia', '', '', '', `Title:      ${title}`, `Author:     ${author}`, '* A Project Gutenberg of Australia eBook *', `eBook No.:  ${num}.txt`, 'Edition:    1', 'Language:   French',
  'Character set encoding:     Latin-1(ISO-8859-1)--8 bit', 'Date first posted:          February 2003', 'Date most recently updated: February 2003', '',
  'Project Gutenberg of Australia eBooks are created from printed editions', 'which are in the public domain in Australia, unless a copyright notice', 'is included.', '',
  'of the Project Gutenberg of Australia License which may be viewed online at', 'http://gutenberg.net.au/licence.html', '', '---------------------------------------------------------------------------', '',
  'A Project Gutenberg of Australia eBook', '', `Title:      ${title}`, `Author:     ${author}`, '', '', '',
  'PREMIER CHAPITRE', '', `Il était une fois un texte de test. ${"Rien d'autre ne se passait. ".repeat(8)}`, '', 'THE END', '', '', '', 'Project Gutenberg Australia', ''
].join('\n'), 'latin1');
const pgaIndexPage = (authors) => Buffer.from(`<html><head><title>PGA authors</title><meta http-equiv="Content-Type" content="text/html; charset=iso-8859-1"></head><body><table><tr><td><a name="letterA" id="letterA"></a><b>A -</b></td></tr>
${authors.map(([id, head, books]) => `<tr><td><a name="${id}" id="${id}"></a><b>${head}</b></td></tr><tr><td><p>&nbsp;&nbsp;Other</p><ul type="disc">${books.map(([t, links]) => `<li>${t}--${links.map(([href, kind]) => `<a href="${href}" target="_blank">${kind}</a>`).join('--')}\n</li>`).join('\n')}</ul></td></tr>`).join('\n')}
</table></body></html>`, 'latin1');
const pgaOne = (n) => [[`/ebooks03/${n}h.html`, 'HTML']];
const PGA_AM = [
  ['testeur', 'Jean\n\nTESTEUR (1890-1944)', [['Un Livre Test', [['/ebooks03/0399991.txt', 'Text'], ['/ebooks03/0399991h.html', 'HTML']]], ['Un Texte Test', [['/ebooks03/0399992.txt', 'Text']]]]],
  ['ecrivain', 'Émile ÉCRIVAIN (1850-1920)', [['Les Pommes (1900)', pgaOne('0399993')]]],
  ['recent', `Marc RECENT (1950-${PGA_Y - 5})`, [['Livre Trop Recent', pgaOne('0399994')]]],
  ['sansannee', 'Anne SANSANNEE', [['Livre Sans Annee', pgaOne('0399995')]]],
  ['limite', `Lise LIMITE (1900-${PGA_Y - CHINA_PD_YEARS})`, [['Livre Limite Ok', pgaOne('0399996')]]],
  ['limite2', `Luc LIMITE (1900-${PGA_Y - CHINA_PD_YEARS + 1})`, [['Livre Limite Non', pgaOne('0399997')]]]
];
const PGA_NZ = [['zola', 'Zacharie ZOLA (1840-1902)', [['Les Poires', pgaOne('0399998')]]]];

{
  // 纯函数
  assert.equal(decodeBytes(Buffer.from('é à Ç', 'latin1')), 'é à Ç', 'Latin-1 的字节按 Windows-1252 解');
  assert.equal(decodeBytes(Buffer.from('é à Ç', 'utf8')), 'é à Ç', 'UTF-8 的照旧');
  assert.equal(normSearch('Saint-Exupéry, Le Petit  Prince!'), 'saint exupery le petit prince');
  assert.equal(CHINA_PD_YEARS, 51);
  assert.deepEqual(parseLifeYears('Antoine de Saint-Exupéry (1900-1944)'), { born: 1900, died: 1944 });
  assert.deepEqual(parseLifeYears('A (1850-1900) and B (1860-1910)'), { born: 1860, died: 1910 }, '几对年份取卒年最晚的');
  assert.equal(parseLifeYears('Weston A PRICE (died 1948)').died, 1948);
  assert.equal(parseLifeYears('Edward PALMER (d. 1899)').died, 1899);
  assert.equal(parseLifeYears('Captain VON RINTELEN (?-1949)').died, 1949);
  for (const none of ['', 'Jean Testeur', 'John TREVENA (b.1870)', 'James Hardy VAUX (fl. 1812)', 'TACITUS (56-fl.117)', 'X (1950-1900)', 'Y (1500-1900)']) assert.equal(parseLifeYears(none), null, `不算生卒年：${none}`);
  // 公版判定：卒年 ≤ 当前年份 − 51 才收
  assert.equal(judgeChinaPd({ died: 1975 }, 2026).ok, true);
  assert.equal(judgeChinaPd({ died: 1976 }, 2026).ok, false);
  assert.match(judgeChinaPd({ died: 1976 }, 2026).error, /1976 年才去世.*2027 年起.*不能收/);
  assert.equal(judgeChinaPd({ died: 1976 }, 2026).reason, 'recent');
  assert.equal(judgeChinaPd({ died: 2030 }, 2026).ok, false, '卒年在未来也拒');
  assert.equal(judgeChinaPd(null, 2026).reason, 'noYear');
  assert.match(judgeChinaPd(null, 2026).error, /生卒年/);
  assert.equal(judgeChinaPd({ died: 1976 }, 2027).ok, true, '过了年就到期');
  assert.equal(judgeChinaPd({ born: 1890, died: 1944 }, 2026).note, '作者 1944 年去世，在中国（作者去世后 50 年）和澳大利亚均为公版；文本取自 Project Gutenberg Australia');
  assert.doesNotMatch(judgeChinaPd({ died: 1960 }, 2026).note, /澳大利亚均/, '1955 年以后去世的，澳大利亚的公版状态不替它说');
  // 网址
  for (const g of ['https://gutenberg.net.au/ebooks03/0300771h.html', 'http://gutenberg.net.au/ebooks03/0300771h.html', 'https://gutenberg.net.au/ebooks03/0300771.txt']) {
    const p = parseBookUrl(g);

    assert.equal(p.ok, true, g);
    assert.equal(p.site.id, 'gutenberg-au');
    assert.equal(p.id, '0300771');
    assert.ok(p.url.startsWith('https://gutenberg.net.au/ebooks03/0300771'));
    assert.equal(p.alt.length, 1);
  }

  assert.deepEqual(parseBookUrl('https://gutenberg.net.au/ebooks03/0300771h.html').alt, ['https://gutenberg.net.au/ebooks03/0300771.txt']);
  assert.deepEqual(parseBookUrl('https://gutenberg.net.au/ebooks03/0300771.txt').alt, ['https://gutenberg.net.au/ebooks03/0300771h.html']);

  for (const bad of ['https://gutenberg.ca/ebooks/1', 'https://www.gutenberg.net.au/ebooks03/0300771h.html', 'https://gutenberg.net.au.evil.com/ebooks03/0300771h.html', 'https://gutenberg.net.au@evil.com/ebooks03/0300771h.html',
    'http://gutenberg.net.au:8080/ebooks03/0300771h.html', 'https://user:pw@gutenberg.net.au/ebooks03/0300771h.html', 'https://evil.com/?u=gutenberg.net.au/ebooks03/0300771h.html',
    'https://gutenberg.net.au/', 'https://gutenberg.net.au/plusfifty-a-m.html', 'https://gutenberg.net.au/ebooks/m00030.txt', 'https://gutenberg.net.au/ebooks03/030077h.html', 'https://gutenberg.net.au/ebooks03/0300771h.html?x=1',
    'https://gutenberg.net.au/ebooks03/0300771.pdf', 'https://gutenberg.net.au/ebooks3/0300771h.html', 'https://gutenberg.net.au/epub-ebooks/Saint-Joan--George-Bernard-Shaw.epub']) assert.equal(parseBookUrl(bad).ok, false, `应该拒绝 ${bad}`);

  // 页头 / 页尾清理（文本版）
  const t = cleanPgaText(decodeBytes(pgaTxt()));

  assert.equal(t.title, 'Un Texte Test');
  assert.equal(t.authorLine, 'Jean Testeur');
  assert.match(t.body, /^PREMIER CHAPITRE/);
  assert.match(t.body, /THE END$/);
  assert.doesNotMatch(t.body, /licence\.html|A Project Gutenberg of Australia eBook|Character set|Date first posted|Project Gutenberg Australia/);
  // 索引页
  const idx = parsePgaIndex(decodeBytes(pgaIndexPage(PGA_AM)));
  const jt = idx.find((a) => a.name === 'Jean TESTEUR');

  assert.deepEqual([jt.born, jt.died, jt.books.length], [1890, 1944, 2]);
  assert.deepEqual(jt.books[0], { t: 'Un Livre Test', n: '0399991', u: 'ebooks03/0399991h.html' }, '同一本有网页版和文本版时，首选网页版');
  assert.deepEqual(jt.books[1], { t: 'Un Texte Test', n: '0399992', u: 'ebooks03/0399992.txt' });
  assert.equal(idx.find((a) => /ÉCRIVAIN/.test(a.name)).name, 'Émile ÉCRIVAIN');
  assert.equal(idx.find((a) => /SANSANNEE/.test(a.name)).died, null);
  assert.ok(!idx.some((a) => /^A -/.test(a.name)), '字母导航不算作者');
  ok('澳大利亚古腾堡的纯函数：Latin-1 解码、生卒年解析、「卒年 ≤ 今年 − 51」公版判定的边界、网址白名单、页头页尾清理、索引页解析');
}

{
  resetFetchState();
  for (const f of [path.join(tmp, 'state', 'library-pga-index-fish.json'), path.join(tmp, 'sister', 'state', 'library-pga-index-sister.json')]) fs.rmSync(f, { force: true });

  const net = makeNet();
  net.pga.files['/plusfifty-a-m.html'] = pgaIndexPage(PGA_AM);
  net.pga.files['/plusfifty-n-z.html'] = pgaIndexPage(PGA_NZ);

  const fishNet = mk('fish', { fetchImpl: net.fetchImpl, nowMs: () => clock.t });
  const sisNet = mk('sister', { fetchImpl: net.fetchImpl, nowMs: () => clock.t });
  const pgaCalls = () => net.calls.filter((c) => c.host === 'gutenberg.net.au');
  const shelfTitles = async () => (await shelfOf(sisNet)).map((b) => b.title);

  // 1. 白名单外的 host、站内但不是书页的网址：连请求都不发
  for (const bad of ['https://gutenberg.ca/ebooks/1', 'https://www.gutenberg.net.au/ebooks03/0399991h.html', 'https://gutenberg.net.au.evil.com/ebooks03/0399991h.html', 'https://gutenberg.net.au@evil.com/ebooks03/0399991h.html', 'http://gutenberg.net.au:8080/ebooks03/0399991h.html']) {
    const r = await fishNet.bookFetch({ url: bad });

    assert.equal(r.isError, true, bad);
    assert.match(r.text, /不在我能取书的地方/);
    assert.match(r.text, /澳大利亚古腾堡/, '提示里列出了第三个站');
  }

  for (const bad of ['https://gutenberg.net.au/plusfifty-a-m.html', 'https://gutenberg.net.au/ebooks/m00030.txt', 'https://gutenberg.net.au/ebooks03/0399991h.html?x=1']) {
    const r = await fishNet.bookFetch({ url: bad });

    assert.equal(r.isError, true, bad);
    assert.match(r.text, /一本书的页面/);
  }

  assert.equal(net.calls.length, 0, '一次请求都没发');

  // 2. 找书：索引页第一次拉两张、缓存一天（换个进程也读得到）；只给卒年过得了口径的；去重音、大小写不论
  let r = await fishNet.bookSearch({ query: 'testeur', site: 'gutenberg-au' });

  assert.ok(!r.isError, r.text);
  assert.deepEqual(pgaCalls().map((c) => c.path), ['/plusfifty-a-m.html', '/plusfifty-n-z.html'], '第一次拉两张索引页');
  assert.ok(pgaCalls().every((c) => c.raw && /DigitalLifeLibrary/.test(c.ua)), '按字节拿、带自己的 UA');
  assert.match(r.text, /澳大利亚古腾堡｜《Un Livre Test》 Jean TESTEUR（1890–1944）/);
  assert.match(r.text, /https:\/\/gutenberg\.net\.au\/ebooks03\/0399991h\.html/);
  assert.match(r.text, /https:\/\/gutenberg\.net\.au\/ebooks03\/0399992\.txt/);
  assert.match(r.text, /book_fetch/);

  const c1 = pgaCalls().length;

  assert.match((await fishNet.bookSearch({ query: 'ECRIVAIN pommes', site: 'gutenberg-au' })).text, /《Les Pommes \(1900\)》 Émile ÉCRIVAIN（1850–1920）/);
  assert.match((await fishNet.bookSearch({ query: 'Écrivain', site: 'gutenberg-au' })).text, /Les Pommes/);
  assert.match((await fishNet.bookSearch({ query: 'zola poires', site: 'gutenberg-au' })).text, /Les Poires/, '第二张索引页里的也找得到');
  assert.equal(pgaCalls().length, c1, '同一天不再拉索引页');
  assert.equal((await mk('fish', { fetchImpl: net.fetchImpl, nowMs: () => clock.t }).bookSearch({ query: 'pommes', site: 'gutenberg-au' })).isError, undefined);
  assert.equal(pgaCalls().length, c1, '新起的进程读磁盘缓存，也不拉');

  r = await fishNet.bookSearch({ query: 'recent', site: 'gutenberg-au' });
  assert.match(r.text, /没找到/);
  assert.doesNotMatch(r.text, /Trop Recent/, `作者 ${PGA_Y - 5} 年去世的不给`);
  assert.match((await fishNet.bookSearch({ query: 'sansannee', site: 'gutenberg-au' })).text, /没找到/, '索引里没写生卒年的作者不给');
  r = await fishNet.bookSearch({ query: 'limite', site: 'gutenberg-au' });
  assert.match(r.text, /Livre Limite Ok/, '卒年正好是今年 − 51 的收');
  assert.doesNotMatch(r.text, /Livre Limite Non/, '再晚一年的不给');
  assert.equal(pgaCalls().length, c1);

  // 3. 取书：网页版（Latin-1）取回、转文本、掐头去尾、上架，来源和许可自动写上
  net.pga.files['/ebooks03/0399991h.html'] = pgaBook();
  r = await fishNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399991h.html', category: '测试' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /取回来了/);
  assert.match(r.text, /澳大利亚古腾堡/);
  assert.equal(pgaCalls().length, c1 + 1, '页头有生卒年，不用再查索引');
  assert.equal(pgaCalls().at(-1).path, '/ebooks03/0399991h.html');
  assert.ok(pgaCalls().at(-1).maxChars <= BOOK_MAX_BYTES);

  const row = (await shelfOf(fishNet)).find((b) => b.title === 'Un Livre Test');

  assert.ok(row, '上了书架');
  assert.deepEqual([row.author, row.rights, row.addedBy, row.category, row.sourceUrl], ['Jean Testeur', 'public-domain', 'fish', '测试', 'https://gutenberg.net.au/ebooks03/0399991h.html']);
  assert.match(row.license, /作者 1944 年去世，在中国（作者去世后 50 年）和澳大利亚均为公版；文本取自 Project Gutenberg Australia/);

  const read = (await sisNet.shelfRead({ book: 'Un Livre Test', chars: 3000 })).text;

  assert.match(read, /Il était une fois un petit test, écrit pour vérifier les accents\. Ça c'est l'histoire/, 'Latin-1 的重音和 &Ccedil; 都对');
  assert.match(read, /« voilà »/);
  assert.match(read, /来源：Project Gutenberg Australia；作者 1944 年去世/, '正文开头加了一行来源说明');
  assert.match(read, /THE END/);
  assert.doesNotMatch(read, /treasure-trove|BROWSE|licence and header|View our|Date most recently updated|eBook No|Date first posted|This site is full of FREE ebooks|Un Livre Test By Jean|�/, '站点头、页头字段、页尾广告、<title> 都掐掉了');

  // 4. 同一本书的文本版网址：书架上已经有了，不再请求
  const c2 = pgaCalls().length;
  r = await sisNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399991.txt' });
  assert.equal(r.isError, true);
  assert.match(r.text, /已经在书架上/);
  assert.equal(pgaCalls().length, c2);

  // 5. 公版判定：卒年太近拒；刚好到期的收；没有卒年（页头没写、索引里也没有）拒；写的是出生年也拒
  net.pga.files['/ebooks03/0399994h.html'] = pgaBook({ author: `Marc Recent (1950-${PGA_Y - 5})`, num: '0399994', title: 'Livre Trop Recent' });
  r = await fishNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399994h.html' });
  assert.equal(r.isError, true);
  assert.match(r.text, new RegExp(`${PGA_Y - 5} 年才去世`));
  assert.match(r.text, /不能收/);
  net.pga.files['/ebooks03/0399997h.html'] = pgaBook({ author: `Luc Limite (1900-${PGA_Y - CHINA_PD_YEARS + 1})`, num: '0399997', title: 'Livre Limite Non' });
  assert.equal((await fishNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399997h.html' })).isError, true, '再差一年也不收');
  net.pga.files['/ebooks03/0399996h.html'] = pgaBook({ author: `Lise Limite (1900-${PGA_Y - CHINA_PD_YEARS})`, num: '0399996', title: 'Livre Limite Ok' });
  r = await fishNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399996h.html' });
  assert.ok(!r.isError, r.text);
  assert.match((await shelfOf(fishNet)).find((b) => b.title === 'Livre Limite Ok').license, new RegExp(`作者 ${PGA_Y - CHINA_PD_YEARS} 年去世，在中国（作者去世后 50 年）为公版`));
  net.pga.files['/ebooks03/0399995h.html'] = pgaBook({ author: 'Anne Sansannee', num: '0399995', title: 'Livre Sans Annee' });
  r = await fishNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399995h.html' });
  assert.equal(r.isError, true);
  assert.match(r.text, /没有写作者的生卒年/);
  net.pga.files['/ebooks03/0399989h.html'] = pgaBook({ author: 'Jean Inconnu (b. 1870)', num: '0399989', title: 'Livre Naissance Seule' });
  assert.match((await fishNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399989h.html' })).text, /没有写作者的生卒年/);

  const titles = await shelfTitles();

  for (const no of ['Livre Trop Recent', 'Livre Limite Non', 'Livre Sans Annee', 'Livre Naissance Seule']) assert.ok(!titles.includes(no), `${no} 不该上架`);

  // 6. 文本版：页头没有生卒年，就查作者索引页（缓存着的），查到卒年过得了才收；查到的太近也拒
  net.pga.files['/ebooks03/0399992.txt'] = pgaTxt();
  r = await sisNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399992.txt' });
  assert.ok(!r.isError, r.text);

  const trow = (await shelfOf(sisNet)).find((b) => b.title === 'Un Texte Test');

  assert.deepEqual([trow.author, trow.rights, trow.sourceUrl], ['Jean Testeur', 'public-domain', 'https://gutenberg.net.au/ebooks03/0399992.txt']);
  assert.match(trow.license, /1944 年去世/);

  const tread = (await sisNet.shelfRead({ book: 'Un Texte Test', chars: 3000 })).text;

  assert.match(tread, /PREMIER CHAPITRE/);
  assert.match(tread, /Il était une fois un texte de test/);
  assert.match(tread, /THE END/);
  assert.doesNotMatch(tread, /licence\.html|A Project Gutenberg of Australia eBook|Character set|Date first posted|Production|THE END\s*\n+\s*Project Gutenberg Australia/);
  net.pga.files['/ebooks03/0399994.txt'] = pgaTxt({ author: 'Marc Recent', num: '0399994', title: 'Texte Trop Recent' });
  r = await sisNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399994.txt' });
  assert.equal(r.isError, true);
  assert.match(r.text, /才去世/);
  assert.ok(!(await shelfTitles()).includes('Texte Trop Recent'));

  // 7. 不是那个站的书页（改版 / 软 404）、404、太大
  net.pga.files['/ebooks03/0399980h.html'] = Buffer.from(`<html><body><p>${'这是别的网页。'.repeat(40)}</p></body></html>`);
  assert.match((await fishNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399980h.html' })).text, /不是澳大利亚古腾堡的书页/);
  assert.match((await fishNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399979h.html' })).text, /没有这本书/);

  const tooBig = createBookFetcher({ fetchImpl: async () => { const e = new Error('big'); e.code = 'TOO_LARGE'; throw e; }, sleepImpl: async () => {}, minGapMs: 0 });

  assert.match((await tooBig.fetchBook({ url: 'https://gutenberg.net.au/ebooks03/0399991h.html' })).error, /太大了/);

  // 8. 索引过了一天重新拉；拉不下来（站不稳）就先用着旧的；遇到 403 就停半小时，书页和索引都不再请求
  clock.t += 25 * 3600e3;

  const c3 = pgaCalls().length;
  const fishLater = mk('fish', { fetchImpl: net.fetchImpl, nowMs: () => clock.t });

  assert.match((await fishLater.bookSearch({ query: 'zola', site: 'gutenberg-au' })).text, /Les Poires/);
  assert.equal(pgaCalls().length, c3 + 2, '过了一天重新拉两张');
  clock.t += 25 * 3600e3;
  net.status['gutenberg.net.au'] = 503;
  r = await mk('fish', { fetchImpl: net.fetchImpl, nowMs: () => clock.t }).bookSearch({ query: 'zola', site: 'gutenberg-au' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /Les Poires/, '站不稳时用旧索引');
  delete net.status['gutenberg.net.au'];
  clock.t += 25 * 3600e3;
  net.status['gutenberg.net.au'] = 403;
  r = await mk('fish', { fetchImpl: net.fetchImpl, nowMs: () => clock.t }).bookSearch({ query: 'zola', site: 'gutenberg-au' });
  assert.match(r.text, /Les Poires/, '拦了也先用旧索引（并且停手）');
  delete net.status['gutenberg.net.au'];

  const c4 = pgaCalls().length;

  r = await fishNet.bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399996h.html' });
  assert.match(r.text, /已经在书架上/);
  net.pga.files['/ebooks03/0399978h.html'] = pgaBook({ num: '0399978', title: 'Livre Encore' });
  r = await mk('fish', { fetchImpl: net.fetchImpl, nowMs: () => clock.t }).bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399978h.html' });
  assert.equal(r.isError, true);
  assert.match(r.text, /不让取/);
  assert.equal(pgaCalls().length, c4, '被拦以后一次请求都不再发');
  clock.t += 31 * 60e3;
  assert.ok(!(await mk('fish', { fetchImpl: net.fetchImpl, nowMs: () => clock.t }).bookFetch({ url: 'https://gutenberg.net.au/ebooks03/0399978h.html' })).isError, '半个钟头以后可以再取');
  assert.equal(netCalls.length, 0);
  ok('澳大利亚古腾堡：白名单外 host / 非书页不发请求、索引搜索（去重音，缓存一天，旧索引兜底）、只给卒年 ≤ 今年 − 51 的书、Latin-1 网页版与文本版取回并掐头尾、卒年太近 / 没有卒年 / 只有出生年都拒、文本版查索引、403 就停');
}

// ── 网上找书：每天的次数、请求要慢一点、5MB 的上限定在代码里 ──
{
  resetFetchState();
  const net = makeNet();
  const sisNet = mk('sister', { fetchImpl: net.fetchImpl, nowMs: () => clock.t, fetchLimits: { unfinished: 100 } }); // 次数用真的上限；没读完几本另有一节测

  for (let i = 0; i < FETCH_DAILY_MAX; i += 1) {
    const r = await sisNet.bookFetch({ url: `https://zh.wikisource.org/wiki/没有的第${i}页` });
    assert.match(r.text, /没有这本书/);
  }

  const n = net.calls.length;
  const r = await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/没有的最后一页' });
  assert.equal(r.isError, true);
  assert.match(r.text, /明天/);
  assert.doesNotMatch(r.text, /\d/, '只说一句家常话，不露数字');
  assert.equal(net.calls.length, n, '到次数以后不再发请求');
  clock.t += 24 * 3600e3;
  assert.match((await sisNet.bookFetch({ url: 'https://zh.wikisource.org/wiki/没有的第二天' })).text, /没有这本书/, '过了一天重新算');

  for (let i = 0; i < SEARCH_DAILY_MAX; i += 1) await sisNet.bookSearch({ query: `找${i}`, site: 'gutenberg' });

  assert.match((await sisNet.bookSearch({ query: '再找', site: 'gutenberg' })).text, /明天/);
  // 找书和取书的次数分开算、两个人各算各的
  const fishNet = mk('fish', { fetchImpl: net.fetchImpl, nowMs: () => clock.t });
  assert.ok(!(await fishNet.bookSearch({ query: '妹妹找', site: 'gutenberg' })).isError);

  // 同一个站两次请求之间隔一会儿（测试里用假的睡觉，记下要睡多久）
  const slept = [];
  let now = 1_000_000;
  const f = createBookFetcher({ fetchImpl: async () => ({ statusCode: 200, body: '{"query":{"search":[]}}', truncated: false }), sleepImpl: async (ms) => { slept.push(ms); now += ms; }, nowMs: () => now, minGapMs: 2500 });
  await f.search({ query: 'a', site: 'wikisource' });
  await f.search({ query: 'b', site: 'wikisource' });
  assert.deepEqual(slept, [2500], '第二次请求前等了 2.5 秒');
  assert.equal(BOOK_MAX_BYTES, 5 * 1024 * 1024);
  assert.ok(createFetchGuard({ file: path.join(tmp, 'g.json') }).allow('fetch'));
  assert.deepEqual(netCalls, [], '测试里没有一次真的联网');
  ok('网上找书：每人每天的次数有限（到了只说一句家常话、过一天重算）、同站请求隔 2.5 秒、整个测试没联网');
}

// ── 书架管理员（只有姐姐）：调分类 / 位置 / 状态、改书名来源、删书进回收站并能还原 ──
{
  const handlers = {};
  registerLibraryTools({ tool: (n, d, schema, h) => { handlers[n] = h; } }, z, fish, { memeTools: true });
  assert.ok(!handlers.shelf_remove && !handlers.shelf_arrange && !handlers.shelf_edit && !handlers.shelf_trash, '妹妹的工具表里没有管理员工具');
  const before = JSON.stringify(await shelfOf(sister));

  // 妹妹直接调 link 的方法也不行（再认一次是谁）
  for (const [name, args] of [['shelfArrange', { book: '小样', category: '偷改' }], ['shelfEdit', { book: '小样', title: '偷改' }], ['shelfRemove', { book: '小样' }], ['shelfTrash', {}], ['shelfTrash', { restore: '小样' }]]) {
    const r = await fish[name](args);
    assert.equal(r.isError, true, name);
    assert.match(r.text, /姐姐/);
  }
  assert.equal(JSON.stringify(await shelfOf(sister)), before, '妹妹什么都没改成');

  // 调整：分类 + 位置 + 状态一起
  let r = await sister.shelfArrange({ book: '小样', category: '随笔', position: 'top', status: 'want' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /分类「随笔」/);
  assert.match(r.text, /第 1 本/);
  let rows = await shelfOf(sister);
  assert.equal(rows[0].title, '小样');
  assert.deepEqual([rows[0].category, rows[0].status.sister], ['随笔', 'want']);
  r = await sister.shelfArrange({ book: '小样', status: 'reading', for: 'fish' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /妹妹/);
  rows = await shelfOf(sister);
  assert.equal(rows[0].status.fish, 'reading');
  r = await sister.shelfArrange({ book: '小样', position: 3, category: '' });
  assert.match(r.text, /第 3 本/);
  assert.match(r.text, /不放在任何分类/);
  assert.equal((await shelfOf(sister))[2].title, '小样');
  assert.equal((await sister.shelfArrange({ book: '小样' })).isError, true, '什么都没给');
  assert.equal((await sister.shelfArrange({ book: '没有这本书', category: 'x' })).isError, true);
  assert.equal((await sister.shelfArrange({ book: '小样', position: 'abc' })).isError, true);

  // 改书名 / 作者 / 来源：id 不变，读到哪、书签跟着
  const idBefore = (await shelfOf(sister)).find((b) => b.title === '公版小样').id;
  r = await sister.shelfEdit({ book: '公版小样', title: '公版小样（修订）', author: '某某人', source_url: 'https://example.org/new', license_note: '公版，姐姐核对过' });
  assert.ok(!r.isError, r.text);
  const edited = (await shelfOf(sister)).find((b) => b.title === '公版小样（修订）');
  assert.deepEqual([edited.id, edited.author, edited.sourceUrl, edited.license], [idBefore, '某某人', 'https://example.org/new', '公版，姐姐核对过']);
  assert.ok(edited.progress.sister > 0, '读到哪还在');
  assert.equal((await sister.shelfEdit({ book: '公版小样（修订）', source_url: 'ftp://x/y' })).isError, true, '来源要是网址');
  assert.equal((await sister.shelfEdit({ book: '公版小样（修订）', title: '小样', author: '测试' })).isError, true, '不能和别的书撞名');
  assert.equal((await sister.shelfEdit({ book: '公版小样（修订）' })).isError, true, '什么都没给');
  assert.equal((await sister.shelfEdit({ book: '--help', title: 'x' })).isError, true, '书名以 - 开头也只是说没有这本书');

  // 删书：进回收站，不是硬删；还原后和原来一模一样
  const bookmarkRes = await sister.shelfBookmark({ book: '公版小样（修订）', note: '回收站测试' });
  assert.match(bookmarkRes.text, /夹好了/);
  const snapshot = (await shelfOf(sister)).find((b) => b.title === '公版小样（修订）');
  const textFile = path.join(dataHome, 'shelf', 'texts', `${snapshot.id}.txt`);
  const textBefore = fs.readFileSync(textFile, 'utf8');
  r = await sister.shelfRemove({ book: '公版小样（修订）' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /回收站/);
  assert.ok(!(await shelfOf(sister)).some((b) => b.title === '公版小样（修订）'));
  assert.match((await sister.shelfList()).text, /^(?![\s\S]*公版小样（修订）)/, 'shelf_list 里没有了');
  assert.ok(!fs.existsSync(textFile), '正文挪走了');
  assert.equal(fs.readFileSync(path.join(dataHome, 'shelf', 'trash', `${snapshot.id}.txt`), 'utf8'), textBefore, '正文在回收站里原样留着，不是硬删');
  assert.equal(JSON.parse(fs.readFileSync(path.join(dataHome, 'shelf', 'trash.json'), 'utf8')).books[0].removedBy, 'sister');
  r = await sister.shelfTrash();
  assert.match(r.text, /公版小样（修订）/);
  assert.match(r.text, /restore/);
  assert.match((await sister.shelfRead({ book: '公版小样（修订）' })).text, /书架上没有/);
  assert.equal((await sister.shelfRemove({ book: '公版小样（修订）' })).isError, true, '已经不在书架上');
  r = await sister.shelfTrash({ restore: '公版小样（修订）' });
  assert.ok(!r.isError, r.text);
  assert.match(r.text, /放回书架/);
  const restored = (await shelfOf(sister)).find((b) => b.title === '公版小样（修订）');
  assert.deepEqual(restored, snapshot, '还原以后连读到哪、书签数、来源都和拿下去之前一样');
  assert.equal(fs.readFileSync(textFile, 'utf8'), textBefore);
  assert.match((await sister.shelfTrash()).text, /回收站是空的/);
  assert.equal((await sister.shelfTrash({ restore: '不在回收站的' })).isError, true);
  assert.equal((await sister.shelfBookmark({ book: '公版小样（修订）', note: '还原后书签还在' })).structured.ok, true);
  assert.equal((await sister.cli(['shelf', 'bookmarks', '公版小样（修订）'])).json.length >= 2, true);
  ok('书架管理员（只有姐姐）：调分类 / 位置 / 状态、改书名来源、删书进回收站（不是硬删）并能原样还原；妹妹没有这四个工具，直接调也不行');
}

// ── 笔记文件名安全 ──
{
  const f = fish.appendReadingNote({ title: '../../坏:名字*', quote: '一句', note: '感想' });
  assert.ok(f.startsWith('日子/读书/'), f);
  assert.ok(!f.includes('..'));
  assert.equal(fish.appendReadingNote({ title: '书', note: '' }), '');
  ok('读书笔记的文件名不会跑出 日子/读书/');
}

// ── 核心不可用时：给一句家常话，不抛错 ──
{
  const broken = createLibraryLink({ who: 'fish', root: tmp, dataHome, repo: REPO, brain: bFish, python: path.join(tmp, '不存在的python.exe') });
  const r = await broken.lookup({ query: '泰裤辣' });
  assert.equal(r.isError, true);
  assert.match(r.text, /翻不开/);
  const slow = createLibraryLink({ who: 'fish', root: tmp, dataHome, repo: REPO, brain: bFish, timeoutMs: 1 });
  assert.equal((await slow.lookup({ query: 'yyds' })).isError, true);
  ok('核心起不来 / 超时：回一句家常话');
}

// ── 挂到服务上：没有数据目录时什么都不挂 ──
{
  const names = [];
  const srv = { tool: (n) => names.push(n) };
  assert.equal(setupLibrary(srv, z, { env: { LIBRARY_ENABLED: '0' }, root: tmp }), null);
  assert.deepEqual(names, []);
  const link = setupLibrary(srv, z, { env: { BILI_WATCHER: 'sister', DLOLIB_HOME: dataHome }, root: tmp, brains });
  assert.equal(link.who, 'sister');
  assert.ok(names.includes('shelf_add'));
  assert.ok(names.includes('shelf_remove'), '姐姐有书架管理员的工具');
  const fishNames = [];
  const fishLink = setupLibrary({ tool: (n) => fishNames.push(n) }, z, { env: { DLOLIB_HOME: dataHome }, root: tmp, brains });
  assert.equal(fishLink.who, 'fish');
  assert.ok(fishNames.includes('shelf_add') && fishNames.includes('book_fetch') && !fishNames.includes('library_browse'), '妹妹也有收书、网上找书，梗的工具不挂了');
  assert.ok(!fishNames.some((n) => ['shelf_arrange', 'shelf_edit', 'shelf_remove', 'shelf_trash'].includes(n)), '妹妹没有书架管理员的工具');
  ok('setupLibrary：关了不挂，两人都有收书和网上找书，管理员四个只有姐姐挂');
}

// ── 身体反应（只进影子记录）：读书 → 专注，读完一本 → 成就感，下午茶 → 放松；熟能生巧多一项「读书」 ──
{
  const { createHormoneFeed } = await import('../src/hormone-feed.js');
  const { createState, step, levels } = await import('../src/hormones.js');
  const { skillOf, SKILLS } = await import('../src/practice.js');
  // 1. hormone-feed 每分钟从 library-moments-<谁>.jsonl 取走新的（启动前的旧记录不补）
  const dir = path.join(tmp, 'feedstate');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'library-moments-sister.jsonl');
  fs.writeFileSync(file, `${JSON.stringify({ at: 1, kind: 'reading', chars: 900 })}
`);
  const got = [];
  const feed = createHormoneFeed({ who: 'sister', stateDir: dir, nerves: false, createShadow: () => ({ record: (e) => got.push(e), tick: () => null, snapshot: () => null, setInterests() {} }) });
  feed.tick();
  assert.deepEqual(got, [], '启动前的旧记录不补');
  fs.appendFileSync(file, `${JSON.stringify({ at: 2, kind: 'reading', chars: 900 })}
${JSON.stringify({ at: 3, kind: 'book_done', title: '小样' })}
{坏的一行
${JSON.stringify({ at: 4, kind: 'reading', chars: 10 })}`);
  feed.tick();
  assert.deepEqual(got, [{ type: 'reading' }, { type: 'created', kind: 'book' }], '坏行跳过，没写完整的最后一行等下次');
  fs.appendFileSync(file, '\n');
  feed.tick();
  assert.equal(got.length, 3);
  feed.tick();
  assert.equal(got.length, 3, '同一行不重复取');
  // 2. 激素：读书让专注热度升、读完一本成就感升、下午茶压力和无聊松下来；读完一本不算写了日记
  const T0 = 3 * 3600e3;
  const base = step(createState(null, { now: T0, persona: 'sister' }), { now: T0 + 60e3 });
  const after = (events, from = base) => step(from, { now: base.t + 1000, events });
  assert.ok(after([{ type: 'reading' }]).engage > after([]).engage, '读书：专注热度升');
  const done = after([{ type: 'created', kind: 'book' }]);
  assert.ok(levels(done).pride > levels(after([])).pride, '读完一本：成就感升');
  assert.deepEqual(done.last, after([]).last, '读完一本书不动「写东西」的冷却');
  const tense = { ...base, stress: 0.6, boredom: 0.6 };
  const calmer = after([{ type: 'tea' }], tense);
  assert.ok(levels(calmer).stress < levels(after([], tense)).stress, '下午茶：压力松下来');
  // 3. 熟能生巧：读书是一项技能
  assert.equal(SKILLS.reading, '读书');
  assert.equal(skillOf('mcp__web-search-safe__shelf_read'), 'reading');
  assert.equal(skillOf('shelf_bookmark'), 'reading');
  assert.equal(skillOf('library_lookup'), '');
  ok('身体反应：读书=专注、读完=成就感、下午茶=放松（只进影子）；熟能生巧多一项读书');
}

// ── 2026-10-31 老大：「书的限制可以对姐姐放宽，姐姐管书库的嘛」「完全不设限，但是你得让她自己掂量掂量」──
{
  fs.rmSync(path.join(tmp, 'sister', 'state', 'library-reading-sister.json'), { force: true });
  fs.rmSync(path.join(tmp, 'sister', 'state', 'library-fetch-sister.json'), { force: true });
  const fakeFetcher = { search: async () => ({ ok: true, items: [{ site: 'gutenberg', title: '某书', url: 'https://www.gutenberg.org/ebooks/1' }] }), fetchBook: async () => ({ ok: false, error: '测试里不联网' }) };
  const free = createLibraryLink({ who: 'sister', root: tmp, dataHome, repo: REPO, brain: bSis, env: { ...process.env, DLOLIB_HOME: '' }, fetcher: fakeFetcher, minGapMs: 0, sleepImpl: async () => {} });
  let r;
  for (let i = 0; i < 7; i += 1) r = await free.bookSearch({ query: '某书' });
  assert.ok(!r.isError, '找第 7 次也不拦');
  assert.match(r.text, /今天找了 7 次书/);
  assert.match(r.text, /自己掂量/, '过了妹妹那份量（5 次）提醒一句');
  assert.doesNotMatch(r.text, /找得够多了|明天再/);
  // 读书：连着读不拦着写感想，读完那段在后面提一句；字数只报不拦
  for (let i = 0; i < 3; i += 1) {
    r = await free.shelfRead({ book: '小样', restart: i === 0 }); // 从头读，前面几节读过的进度不算
    assert.ok(r.structured?.ok, `第 ${i + 1} 段照读：${r.text}`);
    assert.notEqual(r.structured?.needThought, true);
    assert.match(r.text, /今天读了 \d+ 字/);
    assert.doesNotMatch(r.text, /还剩|一天能读/);
  }
  assert.match(r.text, /还没写过感想.*你自己掂量/s, `第三段后面提一句写感想：${r.text.slice(-200)}`);
  // 妹妹照旧（默认的 selfPaced 只给姐姐）
  const fishDefault = createLibraryLink({ who: 'fish', root: tmp, dataHome, repo: REPO, brain: bFish, env: { ...process.env, DLOLIB_HOME: '' }, fetcher: fakeFetcher });
  const fishGuardFile = path.join(tmp, 'state', 'library-fetch-fish.json');
  fs.rmSync(fishGuardFile, { force: true });
  for (let i = 0; i < 5; i += 1) await fishDefault.bookSearch({ query: '某书' });
  r = await fishDefault.bookSearch({ query: '某书' });
  assert.equal(r.isError, true, '妹妹一天还是 5 次');
  assert.doesNotMatch((await fishDefault.bookSearch({ query: '某书' })).text, /今天找了/);
  fs.rmSync(fishGuardFile, { force: true });
  ok('姐姐不设限：找书、读书都不拦，回话带今天的数，过了妹妹那份量提醒自己掂量；妹妹照旧');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 组`);
