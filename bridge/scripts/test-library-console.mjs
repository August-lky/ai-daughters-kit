// 控制台图书馆页的后端（src/library-console.js）和页面（public/library.html）的测试。
// 上游（图书馆小服务）用本机随机端口上的假服务代替，核对：令牌只往上游发、不返回给浏览器；没带 confirm 的写操作被拒；
// 带 agent 头的请求被拒；「教给她们」写进两人的梗本（真的 meme-book，临时目录）；服务没在跑时给一句话。
// 不碰 library/data、不碰真实的脑子、不起图书馆服务、不联网。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLibraryConsole, isLibraryPath, teachTargets, memePayloadOf, GIFT_DIR_NAME } from '../src/library-console.js';
import { isDaughtersPage, isDaughtersPath } from '../src/daughters-console.js';
import { createMemeBook } from '../src/meme-book.js';
import { createBrains } from '../src/brains.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'library-console-'));
const dataHome = path.join(tmp, 'library', 'data');
const gift = path.join(dataHome, 'shelf', GIFT_DIR_NAME);
fs.mkdirSync(gift, { recursive: true });
fs.writeFileSync(path.join(gift, '随便一本.epub'), 'x');
fs.writeFileSync(path.join(gift, '不是书.exe'), 'x');
fs.writeFileSync(path.join(dataHome, 'library.config.json'), JSON.stringify({ ownerName: '老大', shelf: { dailyChars: { default: 10000 } } }));
const UP_TOKEN = 'up-token-0123456789abcdef0123456789';
fs.writeFileSync(path.join(dataHome, 'server.token'), UP_TOKEN);

// ── 假的图书馆小服务 ──
const seen = [];
const ENTRY = { id: 'e1', name: '蓝色大肥鱼', brief: 'DeepSeek 鲸鱼的外号', aliases: ['大肥鱼'], source: { kind: 'owner', by: 'owner' } };
const upstream = http.createServer((req, res) => {
  let raw = '';
  req.on('data', (c) => { raw += c; });
  req.on('end', () => {
    const body = raw ? JSON.parse(raw) : null;
    seen.push({ method: req.method, url: req.url, token: req.headers['x-library-token'], body });
    const send = (code, obj) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
    if (req.url.startsWith('/api/library/health')) return send(200, { ok: true });
    if (req.headers['x-library-token'] !== UP_TOKEN) return send(401, { ok: false, error: '需要令牌' });
    if (req.url.startsWith('/api/library/entry')) return send(200, { ok: true, entry: ENTRY });
    if (req.url.startsWith('/api/library/list')) return send(200, { total: 1, items: [ENTRY] });
    if (req.url.startsWith('/api/shelf/list')) return send(200, { books: [], log: {} });
    if (req.url.startsWith('/api/library/action')) return send(200, { ok: true, entry: ENTRY });
    return send(404, { ok: false });
  });
});
await new Promise((r) => upstream.listen(0, '127.0.0.1', r));
const port = upstream.address().port;

// ── 两人的梗本（临时目录）──
const brains = createBrains(path.join(tmp, 'qq'));
const books = {
  fish: createMemeBook({ brain: brains.brainOf('whale'), who: 'fish', name: '小鲸鱼', flushMs: 0 }),
  sister: createMemeBook({ brain: brains.brainOf('sister'), who: 'sister', name: '姐姐', flushMs: 0 })
};
const ownDir = path.join(brains.brainOf('sister').notes, '读书', '收书');
const cons = createLibraryConsole({ dataHome, port, ownDir, teach: { fish: (p) => books.fish.teach(p), sister: (p) => books.sister.teach(p) } });

// ── 把 handle 挂到一个本机小服务上，像桥接那样 ──
const front = http.createServer(async (req, res) => {
  const url = new URL(req.url, 'http://127.0.0.1');
  const sendJson = (obj, code = 200) => { res.writeHead(code, { 'content-type': 'application/json' }); res.end(JSON.stringify(obj)); };
  const readBody = () => new Promise((resolve) => { let raw = ''; req.on('data', (c) => { raw += c; }); req.on('end', () => { try { resolve(JSON.parse(raw || '{}')); } catch { resolve({}); } }); });
  if (!(await cons.handle({ req, res, url, sendJson, readBody }))) sendJson({ ok: false, error: 'not mine' }, 404);
});
await new Promise((r) => front.listen(0, '127.0.0.1', r));
const call = async (method, p, { body, headers = {} } = {}) => {
  const r = await fetch(`http://127.0.0.1:${front.address().port}${p}`, { method, headers: { ...(body ? { 'content-type': 'application/json' } : {}), ...headers }, body: body ? JSON.stringify(body) : undefined });
  const text = await r.text();
  return { status: r.status, text, json: (() => { try { return JSON.parse(text); } catch { return null; } })() };
};

try {
  // 路径归属
  assert.ok(isLibraryPath('/api/library/list') && isLibraryPath('/api/shelf/list'));
  assert.ok(!isLibraryPath('/api/memes/list') && !isLibraryPath('/library.html'));
  assert.ok(isDaughtersPage('/library.html') && isDaughtersPath('/library.html'), '页面归「她们俩的网页」管：没令牌回 403');
  assert.ok(!isDaughtersPath('/api/library/list'), '接口由图书馆这一路接，不跟 daughters 抢');
  assert.deepEqual(teachTargets(['fish', '姐姐', 'fish', 'x']), ['fish', 'sister']);
  assert.deepEqual(teachTargets('both'), ['fish', 'sister']);
  assert.deepEqual(teachTargets(undefined), []);
  assert.deepEqual(memePayloadOf(ENTRY), { trigger: '蓝色大肥鱼', meaning: 'DeepSeek 鲸鱼的外号', source: '老大手填', next: '', variants: ['大肥鱼'] });
  // 接龙 / 歌词梗：带上下一句，下一句不重复塞进变体
  assert.deepEqual(memePayloadOf({ name: '听雨的声音', brief: '雨爱', next: '一滴滴清晰', aliases: ['一滴滴清晰', '一点点清晰'], source: { kind: 'import' } }), { trigger: '听雨的声音', meaning: '雨爱', source: '图书馆', next: '一滴滴清晰', variants: ['一点点清晰'] });
  ok('路径归属、teach 目标、梗本要的样子');

  // 读：只放行固定的查询参数；令牌只发给上游，不出现在回给浏览器的东西里
  let r = await call('GET', '/api/library/list?source=owner&q=%E9%B1%BC&evil=1&limit=5');
  assert.equal(r.status, 200);
  const sent = seen.at(-1);
  assert.equal(sent.token, UP_TOKEN);
  assert.ok(sent.url.includes('source=owner') && sent.url.includes('limit=5') && !sent.url.includes('evil'), sent.url);
  assert.ok(!r.text.includes(UP_TOKEN));
  r = await call('GET', '/api/shelf/list');
  assert.equal(r.status, 200);
  r = await call('POST', '/api/library/list', { body: {} });
  assert.equal(r.status, 405);
  r = await call('GET', '/api/library/不存在');
  assert.equal(r.status, 404);
  ok('读：只放行固定参数、令牌只发给上游、方法不对被拒');

  // 写：要 confirm；不带的不会发给上游
  const before = seen.length;
  r = await call('POST', '/api/library/action', { body: { action: 'add', name: 'x', brief: 'y' } });
  assert.equal(r.status, 400);
  assert.equal(seen.length, before, '没确认就不往上游发');
  r = await call('GET', '/api/library/action');
  assert.equal(r.status, 405);
  ok('写：没带 confirm:true 一律拒绝');

  // 带 agent 头的一律拒绝（她们自己的工具走不到这里）
  for (const h of [{ 'x-agent-token': 'abc' }, { 'x-agent-call': '1' }]) {
    r = await call('GET', '/api/library/list', { headers: h });
    assert.equal(r.status, 403);
  }
  ok('带 agent 头的请求被拒');

  // 手填 + 教给她们
  r = await call('POST', '/api/library/action', { body: { action: 'add', name: '蓝色大肥鱼', brief: 'DeepSeek 鲸鱼的外号', aliases: ['大肥鱼'], confirm: true, teach: ['fish', 'sister'], bogus: 1 } });
  assert.equal(r.status, 200, r.text);
  const fwd = seen.at(-1);
  assert.equal(fwd.body.confirm, true);
  assert.ok(!('teach' in fwd.body) && !('bogus' in fwd.body), '教给谁、乱填的字段不转给图书馆');
  assert.deepEqual(r.json.taught.map((t) => [t.who, t.created]), [['fish', true], ['sister', true]]);
  for (const who of ['fish', 'sister']) {
    const m = books[who].list().find((x) => x.trigger === '蓝色大肥鱼');
    assert.ok(m, `${who} 的梗本里有这条`);
    assert.equal(m.meaning, 'DeepSeek 鲸鱼的外号');
    assert.equal(m.source, '老大手填');
    assert.equal(m.firstMet, '老大教的');
    assert.deepEqual(m.variants, ['大肥鱼']);
  }
  // 已有的一条补教，只教一个人；再教一次是修改
  r = await call('POST', '/api/library/action', { body: { action: 'teach', id: 'e1', teach: ['sister'], confirm: true } });
  assert.equal(r.status, 200, r.text);
  assert.deepEqual(r.json.taught.map((t) => [t.who, t.created]), [['sister', false]]);
  // 2026-10-31：补教时带上几版小作文，进她的梗本（不转给图书馆）
  r = await call('POST', '/api/library/action', { body: { action: 'teach', id: 'e1', teach: ['sister'], texts: ['第一版', '第二版'], preferred: 2, confirm: true } });
  assert.equal(r.status, 200, r.text);
  const recited = books.sister.recite('蓝色大肥鱼');
  assert.deepEqual([recited.text, recited.version, recited.total], ['第二版', 2, 2]);
  r = await call('POST', '/api/library/action', { body: { action: 'teach', id: 'e1', confirm: true } });
  assert.equal(r.status, 400);
  r = await call('POST', '/api/library/action', { body: { action: 'teach', id: 'e1', teach: ['乱写'], confirm: true } });
  assert.equal(r.status, 400);
  // 不教（没勾）：梗本不动
  const n0 = books.fish.list().length;
  r = await call('POST', '/api/library/action', { body: { action: 'mark', id: 'e1', status: 'dated', confirm: true } });
  assert.equal(r.status, 200);
  assert.equal(books.fish.list().length, n0);
  ok('手填 + 教给她们：写进两人的梗本（来源老大手填、第一次碰到老大教的）；没勾就不动梗本');

  // 状态：放书目录、在等的书（只列电子书文件名）、上限
  r = await call('GET', '/api/library/status');
  assert.equal(r.status, 200);
  assert.equal(r.json.running, true);
  assert.equal(r.json.giftDir, gift);
  assert.deepEqual(r.json.giftFiles, ['随便一本.epub']);
  assert.deepEqual(r.json.dailyChars, { default: 10000 });
  assert.ok(!r.text.includes(UP_TOKEN));
  ok('状态：放书目录、等着收的书、每天读多少的设定');

  // 上游令牌对不上 → 一句话，不泄露令牌
  fs.writeFileSync(path.join(dataHome, 'server.token'), 'x'.repeat(30));
  r = await call('GET', '/api/library/list');
  assert.equal(r.status, 502);
  assert.match(r.json.error, /重启一下图书馆服务/);
  assert.ok(!r.text.includes('xxxxxxxx') && !r.text.includes(UP_TOKEN));
  fs.writeFileSync(path.join(dataHome, 'server.token'), UP_TOKEN);

  // 服务没在跑 / 还没有令牌文件：503 + 家常话，别的不受影响
  fs.rmSync(path.join(dataHome, 'server.token'));
  r = await call('GET', '/api/library/list');
  assert.equal(r.status, 503);
  assert.match(r.json.error, /没在跑/);
  r = await call('POST', '/api/library/action', { body: { action: 'add', name: 'a', brief: 'b', confirm: true, teach: ['fish'] } });
  assert.equal(r.status, 503);
  fs.writeFileSync(path.join(dataHome, 'server.token'), UP_TOKEN);
  await new Promise((resolve) => upstream.close(resolve));
  r = await call('GET', '/api/library/status');
  assert.equal(r.json.running, false);
  r = await call('GET', '/api/library/stats');
  assert.equal(r.status, 503);
  ok('图书馆服务没在跑 / 令牌对不上：给一句话，不泄露令牌');

  // 页面源码
  const page = fs.readFileSync(path.join(ROOT, 'public', 'library.html'), 'utf8');
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(page), '不拼 HTML');
  assert.ok(!/<script[^>]+src=|<link[^>]+href=["']https?:|https?:\/\/(?!www\.w3\.org|houchao\.example\.com\/)/.test(page), '不引外部库、不连外网'); // 候潮按钮（nav.js，2026-12-01）是点了才去的链接，不算连外网
  assert.match(page, /x-console-token/);
  assert.ok(!/x-library-token|server\.token/.test(page.replace(/<!--[\s\S]*?-->/, '')), '页面里不出现图书馆服务的令牌');
  assert.match(page, /@media \(max-width:\d+px\)/, '手机宽度样式');
  assert.match(page, /data-theme="dark"/, '深色');
  assert.match(page, /<a href="\/body\.html">人体<\/a>/);
  // 2026-11-11 老大：梗标签换成梗百科（只读，能教给她们）；手搓那本的手填、标过时、隐藏不在页面上了
  for (const t of ['梗百科', '教给她们', '/api/memewiki/search', '/api/memewiki/entry', '/api/memewiki/teach', '/api/shelf/list', '/api/library/status']) assert.ok(page.includes(t), `页面里要有「${t}」`);
  for (const t of ['手动新增', '标成过时', '保存修改', '/api/library/action', '/api/library/list']) assert.ok(!page.includes(t), `页面里不该再有「${t}」`);
  const body = fs.readFileSync(path.join(ROOT, 'public', 'body.html'), 'utf8');
  assert.match(body, /<a href="\/library\.html"[^>]*>图书馆<\/a>/, '人体总览页的导航里有图书馆');
  // 给她们看的文字里不提控制台（本模块只给老大看；工具说明在 library-link.js）
  const link = fs.readFileSync(path.join(ROOT, 'src', 'library-link.js'), 'utf8');
  const docs = link.slice(link.indexOf('LIBRARY_TOOL_DOCS'), link.indexOf('/** 把图书馆的工具挂到'));
  assert.ok(!/控制台|花费|额度/.test(docs), '给她们的工具说明里不提控制台 / 花费 / 额度');
  ok('页面源码：不拼 HTML、不连外网、带 x-console-token、没有图书馆令牌、手机宽度和深色、人体页有入口');
} finally {
  front.close();
  try { upstream.close(); } catch { /* 已关 */ }
  fs.rmSync(tmp, { recursive: true, force: true });
}
console.log(`\n全部通过：${passed} 组`);
