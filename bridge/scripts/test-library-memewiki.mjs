// 控制台图书馆页的「梗百科」标签（2026-11-11 老大：梗标签换成梗百科，只读，能教给她们）。
// 后端 src/library-console.js 的 /api/memewiki/*、src/meme-wiki.js 的 searchMemes / memeEntry / memeWikiInfo / memePayloadOfWiki。
// 只用临时词库和临时脑子：不碰妹妹插件里那份 memes.db、不碰真实的梗本、不起图书馆服务、不联网。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DatabaseSync } from 'node:sqlite';
import { createLibraryConsole, isLibraryPath } from '../src/library-console.js';
import { searchMemes, memeEntry, memeWikiInfo, memePayloadOfWiki } from '../src/meme-wiki.js';
import { createMemeBook } from '../src/meme-book.js';
import { createBrains } from '../src/brains.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'library-memewiki-'));
const file = path.join(tmp, 'memes.db');
const db = new DatabaseSync(file);

db.exec('CREATE TABLE memes (title TEXT PRIMARY KEY, slug TEXT, tags TEXT, usage TEXT, origin TEXT, other TEXT, summary TEXT, aliases TEXT)');
db.exec('CREATE TABLE meta (key TEXT PRIMARY KEY, value TEXT)');
db.exec("INSERT INTO meta VALUES ('built_at', '2026-11-05 12:48:06'), ('source', 'test'), ('count', '6')");
const add = db.prepare('INSERT INTO memes (title, tags, usage, origin, other, summary, aliases) VALUES (?, ?, ?, ?, ?, ?, ?)');

add.run('去码头整点薯条', '摆烂、日常', '想摆烂、不想干活时说', '网络', '', '来源 摆烂不干了', '整点薯条,码头薯条');
add.run('薯条', '吃', '', '', '', '来源 就是薯条', null);
add.run('康神开播了', '直播', '', '某直播间', '', '来源 直播梗', 'kskbl');
add.run('48上单', '游戏', '', '', '', '来源 战队梗', null);
add.run('摆烂人生', '日常', '', '', '', '来源 一种态度', null);
add.run('长释义', '', '用'.repeat(600), '', '', '来源 很长', null);
db.close();
const hash = () => crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex');
const before = hash();
const O = { file };

// ── 1. 搜索、取一条、词库情况 ──
{
  let r = searchMemes('', { ...O, limit: 2 });
  assert.equal(r.ok, true);
  assert.equal(r.total, 6);
  assert.deepEqual(r.items.map((x) => x.title), ['48上单', '去码头整点薯条'], '没写查询词按标题列');
  assert.equal(searchMemes('', { ...O, offset: 4, limit: 10 }).items.length, 2, '翻页');

  r = searchMemes('薯条', O);
  assert.equal(r.items[0].title, '薯条', '标题完全一样排第一');
  assert.equal(r.items[1].title, '去码头整点薯条', '标题含查询词的也在');
  assert.equal(searchMemes('KSKBL', O).items[0].title, '康神开播了', '别名不分大小写');
  assert.equal(searchMemes('去码头整点薯条是什么梗', O).items[0].title, '去码头整点薯条', '半句里含标题');
  r = searchMemes('摆烂', O);
  assert.deepEqual(r.items.map((x) => x.title).sort(), ['去码头整点薯条', '摆烂人生'].sort(), '标签、释义里有也能搜到');
  assert.equal(r.items[0].title, '摆烂人生', '标题里有的排在只是标签里有的前面');
  assert.equal(searchMemes('火星词', O).total, 0);
  assert.equal(searchMemes('x', { ...O, limit: 9999 }).ok, true, 'limit 有上限不报错');
  assert.ok(searchMemes("'; DROP TABLE memes; --", O).ok, '查询词走参数，不拼 SQL');

  const e = memeEntry('去码头整点薯条', O);
  assert.equal(e.usage, '想摆烂、不想干活时说');
  assert.equal(memeEntry('没有这条', O), null);
  assert.equal(memeEntry('', O), null);

  assert.deepEqual(memeWikiInfo(O), { ok: true, count: 6, builtAt: '2026-11-05 12:48:06', source: 'test' });
  const nope = { file: path.join(tmp, 'nope.db') };
  assert.equal(searchMemes('薯条', nope).ok, false, '词库没装上回 ok:false，不抛错');
  assert.equal(memeWikiInfo(nope).ok, false);
  assert.equal(memeEntry('薯条', nope), null);
  ok('搜索：完全一样 → 别名 → 标题 → 半句 → 标签 / 释义，翻页；取一条；词库情况；没装上不抛错');
}

// ── 2. 梗百科的一条 → 梗本要的样子 ──
{
  let p = memePayloadOfWiki(memeEntry('去码头整点薯条', O));
  assert.deepEqual(p, { trigger: '去码头整点薯条', meaning: '想摆烂、不想干活时说', source: '梗百科', next: '', variants: ['整点薯条', '码头薯条'] });
  assert.equal(memePayloadOfWiki(memeEntry('康神开播了', O)).meaning, '直播梗', '没有「怎么用」就用摘要，去掉开头的「来源」');
  assert.equal(memePayloadOfWiki(memeEntry('去码头整点薯条', O), { meaning: ' 老大自己的话 ' }).meaning, '老大自己的话', '老大改过的意思优先');
  assert.equal([...memePayloadOfWiki(memeEntry('长释义', O)).meaning].length, 400, '意思最多 400 字');
  p = memePayloadOfWiki(memeEntry('薯条', O));
  assert.deepEqual(p.variants, []);
  ok('教给她们的样子：意思用「怎么用」或老大改的，来源「梗百科」，别名当变体，400 字封顶');
}

// ── 3. 接口 ──
const brains = createBrains(path.join(tmp, 'qq'));
const books = {
  fish: createMemeBook({ brain: brains.brainOf('whale'), who: 'fish', name: '小鲸鱼', flushMs: 0 }),
  sister: createMemeBook({ brain: brains.brainOf('sister'), who: 'sister', name: '姐姐', flushMs: 0 })
};
let upstreamCalls = 0;
const cons = createLibraryConsole({
  dataHome: path.join(tmp, 'library', 'data'), port: 1, memeWikiFile: file,
  request: async () => { upstreamCalls += 1; return null; },
  teach: { fish: (x) => books.fish.teach(x), sister: (x) => books.sister.teach(x) }
});
const consNoDb = createLibraryConsole({ dataHome: path.join(tmp, 'library', 'data'), port: 1, memeWikiFile: path.join(tmp, 'nope.db'), request: async () => null, teach: {} });

let active = cons;
const front = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const sendJson = (obj, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const readBody = () => new Promise((resolve) => { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); } }); });
  if (!(await active.handle({ req, res, url, sendJson, readBody }))) sendJson({ ok: false, error: 'not mine' }, 404);
});
await new Promise((r) => front.listen(0, '127.0.0.1', r));
const call = async (method, p, { body, headers = {} } = {}) => {
  const r = await fetch(`http://127.0.0.1:${front.address().port}${p}`, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};

try {
  assert.ok(isLibraryPath('/api/memewiki/search') && isLibraryPath('/api/memewiki/teach'), '归图书馆页管（没令牌 403 那道闸一起管）');

  let r = await call('GET', '/api/memewiki/info');
  assert.equal(r.status, 200);
  assert.equal(r.json.count, 6);
  r = await call('GET', '/api/memewiki/search?q=' + encodeURIComponent('薯条') + '&limit=1');
  assert.equal(r.status, 200);
  assert.equal(r.json.total, 2);
  assert.deepEqual(r.json.items.map((x) => x.title), ['薯条']);
  r = await call('GET', '/api/memewiki/entry?title=' + encodeURIComponent('去码头整点薯条'));
  assert.equal(r.json.entry.origin, '网络');
  r = await call('GET', '/api/memewiki/entry?title=' + encodeURIComponent('没有'));
  assert.equal(r.status, 404);
  r = await call('POST', '/api/memewiki/search', { body: { q: 'x' } });
  assert.equal(r.status, 405);
  r = await call('GET', '/api/memewiki/whatever');
  assert.equal(r.status, 404);
  assert.equal(upstreamCalls, 0, '梗百科不经图书馆服务');
  ok('读：词库情况、搜索、取一条、方法不对 405、没有的 404；不经图书馆服务');

  r = await call('GET', '/api/memewiki/search?q=x', { headers: { 'x-agent-token': 'x' } });
  assert.equal(r.status, 403);
  r = await call('POST', '/api/memewiki/teach', { body: { title: '去码头整点薯条', teach: ['fish'], confirm: true }, headers: { 'x-agent-call': '1' } });
  assert.equal(r.status, 403);
  r = await call('POST', '/api/memewiki/teach', { body: { title: '去码头整点薯条', teach: ['fish'] } });
  assert.equal(r.status, 400, '没带 confirm:true 不写');
  r = await call('GET', '/api/memewiki/teach');
  assert.equal(r.status, 405);
  r = await call('POST', '/api/memewiki/teach', { body: { title: '去码头整点薯条', confirm: true } });
  assert.equal(r.status, 400, '没选教给谁');
  r = await call('POST', '/api/memewiki/teach', { body: { teach: ['fish'], confirm: true } });
  assert.equal(r.status, 400, '没写哪条');
  r = await call('POST', '/api/memewiki/teach', { body: { title: '没有这条', teach: ['fish'], confirm: true } });
  assert.equal(r.status, 404);
  assert.equal(books.fish.list().length + books.sister.list().length, 0, '上面这些都没往梗本里写');
  ok('写的闸：她们自己的工具 403、没确认 400、没选人 / 没写哪条 400、没有的 404，梗本一个字没动');

  r = await call('POST', '/api/memewiki/teach', { body: { title: '去码头整点薯条', teach: ['fish', 'sister'], confirm: true } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.taught.map((t) => [t.who, t.created, t.trigger]), [['fish', true, '去码头整点薯条'], ['sister', true, '去码头整点薯条']]);
  for (const who of ['fish', 'sister']) {
    const m = books[who].list().find((x) => x.trigger === '去码头整点薯条');
    assert.ok(m, `${who} 的梗本里有这条`);
    assert.equal(m.meaning, '想摆烂、不想干活时说');
    assert.equal(m.source, '梗百科');
    assert.equal(m.firstMet, '老大教的');
    assert.deepEqual(m.variants, ['整点薯条', '码头薯条']);
  }
  // 再教一次是改：老大自己的话、场合、小作文都进梗本
  r = await call('POST', '/api/memewiki/teach', { body: { title: '去码头整点薯条', teach: ['sister'], meaning: '不想干了', when: '想摆烂的时候', cues: ['不想干了'], texts: ['第一版', '第二版'], preferred: 2, confirm: true } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.taught.map((t) => [t.who, t.created]), [['sister', false]]);
  const s = books.sister.list().find((x) => x.trigger === '去码头整点薯条');
  assert.equal(s.meaning, '不想干了');
  assert.equal(s.when, '想摆烂的时候');
  assert.deepEqual([books.sister.recite('去码头整点薯条').text], ['第二版']);
  assert.equal(books.fish.list().find((x) => x.trigger === '去码头整点薯条').meaning, '想摆烂、不想干活时说', '只教了姐姐，妹妹那条不动');
  assert.equal(hash(), before, '梗百科词库一个字节没变');
  ok('教给她们：写进两人的梗本（来源梗百科、第一次碰到老大教的），再教是改，老大的话 / 场合 / 小作文都进；词库不变');

  active = consNoDb;
  r = await call('GET', '/api/memewiki/search?q=x');
  assert.equal(r.status, 503);
  assert.match(r.json.error, /梗百科词库没装上/);
  r = await call('GET', '/api/memewiki/info');
  assert.equal(r.status, 503);
  r = await call('GET', '/api/memewiki/entry?title=x');
  assert.equal(r.status, 503);
  r = await call('POST', '/api/memewiki/teach', { body: { title: 'x', teach: ['fish'], confirm: true } });
  assert.equal(r.status, 404);
  ok('词库没装上：给一句话（503），不报错');

  // ── 4. 页面源码 ──
  const page = fs.readFileSync(path.join(ROOT, 'public', 'library.html'), 'utf8');
  const script = page.slice(page.indexOf('<script>'), page.indexOf('<script data-site-nav>'));
  assert.match(page, /data-t="memes" aria-pressed="true">梗百科<\/button>/, '标签叫梗百科');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(page), '不拼 HTML');
  assert.ok(!/\/api\/library\/(list|entry|books|stats|action)/.test(script), '页面不再用手搓那本的接口');
  assert.match(script, /async function start\(\) \{\n {2}\/\/[^\n]*\n {2}try \{ await enter\(\); \}/, '梗百科不等图书馆服务，先进');
  assert.match(script, /if \(!path\.startsWith\('\/api\/memewiki\/'\)\) setService\(false\)/, '词库没装上不把图书馆服务标成没在跑');
  assert.match(script, /api\('\/api\/memewiki\/teach', \{title: e\.title, teach: who, meaning: meaning\.value\.trim\(\)/, '教的时候带上（可改的）意思');
  assert.match(page, /梗百科本身一个字不改/, '页头注释写明只读');
  assert.match(script, /if \(seq !== searchSeq\) return;/, '早发的搜索晚回来不盖掉新的');
  assert.ok(!/d\.append\(para\(/.test(script), '空的栏不往页面里塞（append(null) 会显示成 null）');
  ok('页面：标签叫梗百科、不拼 HTML、不再用手搓那本的接口、先进梗百科、可改意思再教');
} finally {
  front.close();
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n全部通过：${passed} 组`);
