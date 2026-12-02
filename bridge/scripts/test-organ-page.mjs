// 器官详情页（public/organ.html，2026-11-11 老大：人体页每个器官的「完整页 →」要有自己的页面）的测试：
//   ① 共用样式 / 画卡代码只有一份源头（public/daughters-cards.*），全部区块页和器官页里抄的都是最新的；
//   ② 器官页的器官表跟人体页的器官表一一对上（key、名字、块、小节），每个块、小节在画卡代码里真的有；
//   ③ 人体页「完整页 →」去 organ.html，大脑还是 brain.html；
//   ④ 页面源码约束：不拼 HTML、不引外部脚本、不带令牌、后面的脚本不重复声明共用代码里的名字、两段脚本合起来语法对；
//   ⑤ 服务端：/organ.html 归她们俩的网页管，没令牌 403、有令牌 200、能显示 blob 图片（耳朵的旋律图）；顶栏里「人体」在器官页亮着。
// 只读仓库里的文件 + 127.0.0.1 随机端口；不碰活的桥接、config.json、state/，不起浏览器。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import vm from 'node:vm';
import { fileURLToPath } from 'node:url';
import { applyCards, CARD_PAGES } from './sync-daughters-cards.mjs';
import { applyTheme } from './sync-theme.mjs';
import { createDaughtersConsole, isDaughtersPage, isDaughtersPath } from '../src/daughters-console.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'public');
const read = (f) => fs.readFileSync(path.join(PUB, f), 'utf8').replaceAll('\r\n', '\n');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const css = read('daughters-cards.css'), js = read('daughters-cards.js');
const organ = read('organ.html'), all = read('daughters.html'), body = read('body.html'), nav = read('nav.js');

{
  assert.deepEqual(CARD_PAGES, ['daughters.html', 'organ.html']);

  for (const name of CARD_PAGES) assert.equal(applyCards(read(name), css, js), read(name), `${name} 里抄的共用代码是最新的（没同步就跑 node scripts/sync-daughters-cards.mjs）`);

  assert.ok(all.includes(`<script data-daughters-cards>\n${js.trimEnd()}\n</script>\n<script>\n'use strict';`), '全部区块页：共用代码在前，页面自己的脚本另起一段、照旧严格模式');
  assert.equal(applyTheme(organ, read('theme-dark.css'), nav), organ, '器官页套了深色主题和共用顶栏（没同步就跑 node scripts/sync-theme.mjs）');
  assert.throws(() => applyCards('<html></html>', css, js), /找不到/, '页面里没放标记就报错，不乱插');
  // 新页面先放一对空标记：同步只填这两块，不越过结尾标签把后面页面自己的样式、脚本吞掉（11-11 第一次就踩了）
  const fresh = '<style data-daughters-cards>\n</style>\n<style>\nmine{}\n</style>\n<script data-daughters-cards>\n</script>\n<script>\nmine();\n</script>';
  const filled = applyCards(fresh, 'C{}\n', 'J();\n');
  assert.equal(filled, '<style data-daughters-cards>\nC{}\n</style>\n<style>\nmine{}\n</style>\n<script data-daughters-cards>\nJ();\n</script>\n<script>\nmine();\n</script>');
  assert.equal(applyCards(filled, 'C{}\n', 'J();\n'), filled, '再同步一遍不变');
  // 共用代码不能用到只在全部区块页后半段声明的东西（器官页没有那一段；11-11 睡眠卡的 tbl 就是这么漏的）。
  // R、every 是函数里同名的局部变量（图表的右边距、刻度间隔），不算。
  const start = all.indexOf("<script>\n'use strict';");
  const pagePart = all.slice(start, all.indexOf('</script>', start));
  const decl = /^(?:const|let|var|function|async function|class) ([A-Za-z_$][\w$]*)/gm;
  const sharedNames = new Set([...js.matchAll(decl)].map((m) => m[1]));
  const crossed = [...pagePart.matchAll(decl)].map((m) => m[1]).filter((n) => !sharedNames.has(n) && new RegExp(String.raw`(^|[^\w$.'"])${n.replaceAll('$', String.raw`\$`)}\b(?!['"])`, 'm').test(js));
  assert.deepEqual(crossed.filter((n) => !['R', 'every'].includes(n)), [], `共用代码用到了只在全部区块页里声明的：${crossed.join('、')}（挪进 daughters-cards.js）`);

  for (const n of ['R', 'every']) assert.ok(new RegExp(String.raw`const (?:[^\n]*, )?${n} = `).test(js), `${n} 在共用代码里是局部变量`);

  ok('共用样式和画卡代码只有一份源头，两页都是最新的；器官页套了主题和顶栏；共用代码不靠全部区块页的后半段');
}

// ── 器官表：人体页 ↔ 器官页 ─────────────────
const field = (line, k) => (new RegExp(`${k}: '([^']*)'`).exec(line) || [])[1];
const bodyOrgans = body.split('\n').filter((l) => /^\s*\{key: '[a-z]+', name: '/.test(l)).map((l) => ({ key: field(l, 'key'), name: field(l, 'name'), view: field(l, 'view'), sec: field(l, 'sec'), brain: /brain: true/.test(l) }));
const pageBlock = /const ORGAN_PAGES = \{\n([\s\S]*?)\n\};/.exec(organ)[1];
const pageOrgans = pageBlock.split('\n').map((l) => { const m = /^\s*([a-z]+): \{(.*)\},?$/.exec(l);

 return m && { key: m[1], name: field(m[2], 'name'), view: field(m[2], 'view'), sec: field(m[2], 'sec'), felt: field(m[2], 'felt') }; }).filter(Boolean);
{
  assert.equal(bodyOrgans.length, 29, '人体页每人 29 个器官（含大脑）');
  const want = bodyOrgans.filter((o) => !o.brain);
  assert.deepEqual(pageOrgans.map((o) => o.key).sort(), want.map((o) => o.key).sort(), '器官页的器官跟人体页一样多、一样的 key（大脑除外）');

  for (const o of want) {
    const p = pageOrgans.find((x) => x.key === o.key);
    assert.equal(p.name, o.name, `${o.key} 名字一样`);
    assert.equal(p.view, o.view, `${o.key} 在同一块`);
    assert.equal(p.sec, o.sec, `${o.key} 同一个小节`);
  }

  const views = new Set((/const ORGAN_VIEWS = \{\n([\s\S]*?)\n\};/.exec(js)[1]).split('\n').map((l) => (/^\s*([a-z]+): \{/.exec(l) || [])[1]).filter(Boolean));
  const coreIds = new Set([...js.matchAll(/sysCard\('([a-z]+)'/g)].map((m) => m[1]));

  for (const p of pageOrgans) {
    assert.ok(p.view === 'body' || views.has(p.view), `${p.key} 的块 ${p.view} 有画法`);

    if (p.sec) assert.ok(js.includes(`'data-sec': '${p.sec}'`) || (p.sec.startsWith('core-') && coreIds.has(p.sec.slice(5))), `${p.key} 的小节 ${p.sec} 在画卡代码里真的有`);
    if (p.felt) assert.ok(new RegExp(String.raw`const ORGAN_NAME = \{[^\n]*\b${p.felt}: '`).test(js), `${p.key} 的体感句 ${p.felt} 是身体那一块认的名字`);
  }

  assert.ok(views.has('causes'), '「为什么」那一块有画法');
  ok(`器官页 ${pageOrgans.length} 个器官跟人体页一一对上；块、小节、体感句在画卡代码里都有`);
}

{
  assert.ok(body.includes('const hrefOf = (o, who) => (o.brain ? `/brain.html?who=${who}` : `/organ.html?who=${who}&organ=${o.key}`);'), '人体页「完整页 →」去 organ.html，大脑去 brain.html');
  assert.ok(body.includes("h('a', {href: hrefOf(o, who), text: '完整页 →'})"), '卡右上角的「完整页 →」用的就是 hrefOf');
  assert.ok(/const SEC = \/\^\[a-z\]\[a-z-\]\{1,23\}\$\/\.test/.test(all), '全部区块页的旧地址认带横杠的小节（core-<系统>）');

  for (const sec of ['core-endocrine', 'core-reproductive', 'energy', 'practice']) assert.ok(/^[a-z][a-z-]{1,23}$/.test(sec), `${sec} 过得了小节规则`);

  ok('人体页按钮去器官页；全部区块页的旧地址也能滚到身体核心的小节');
}

// ── 页面源码约束 ─────────────────
const scripts = [...organ.matchAll(/<script(?: [^>]*)?>\n?([\s\S]*?)<\/script>/g)].map((m) => ({ tag: m[0].slice(0, m[0].indexOf('>') + 1), code: m[1] }));
const own = scripts.find((s) => s.tag === '<script>').code;
{
  assert.ok(!/<script[^>]+src=/i.test(organ) && !/<link[^>]+href=/i.test(organ), '不用外链脚本、样式表（令牌闸门带不了请求头）');
  assert.ok(!/https?:\/\//.test(own) && !/https?:\/\/(?!www\.w3\.org|houchao\.example\.com\/)/.test(organ), '不引外网'); // 候潮按钮（nav.js，2026-12-01）是点了才去的链接，不算连外网
  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(own), '器官页自己的脚本不拼 HTML');
  assert.ok(!/consoleToken|x-console-token|token=/.test(own), '器官页自己的脚本不碰令牌（用共用的 api()）');
  const shared = new Set([...js.matchAll(/^(?:const|let|var|function|async function|class) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]));
  const mine = [...own.matchAll(/^(?:const|let|var|function|async function|class) ([A-Za-z_$][\w$]*)/gm)].map((m) => m[1]);
  const dup = mine.filter((n) => shared.has(n));
  assert.deepEqual(dup, [], `器官页别重复声明共用代码里的名字：${dup.join('、')}`);

  for (const s of scripts) new vm.Script(s.code, { filename: `organ.html ${s.tag}` });

  new vm.Script(scripts.filter((s) => s.tag !== '<script data-theme-dark>' && s.tag !== '<script data-site-nav>').map((s) => s.code).join('\n;\n'), { filename: 'organ.html 共用+页面' });
  assert.ok(own.includes("const WHY_VIEWS = ['body', 'vitals', 'core', 'nerves'];"), '身体类的器官下面接「为什么」');
  assert.ok(/document\.title = `\$\{ORG \? ORG\.name : '器官'\} · \$\{NAME\[OWHO\]\}`/.test(own), '浏览器标签是器官名 · 谁');
  ok('器官页：不外链、不拼 HTML、不碰令牌、不重复声明、两段脚本合起来语法对、标题是器官名');
}

{
  assert.ok(isDaughtersPath('/organ.html') && isDaughtersPage('/organ.html'), '/organ.html 归她们俩的网页管');
  assert.ok(/\{ label: '人体', href: '\/body\.html', match: \(\) => path === '\/body\.html' \|\| path === '\/organ\.html' \}/.test(nav), '顶栏「人体」在器官页亮着');
  assert.ok(!/label: '[^']*', href: '\/organ\.html/.test(nav), '器官页不单独进全站入口（它是人体页底下的）');
  const TOKEN = 'test-token-organ-0123456789';
  const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'";
  const dc = createDaughtersConsole({ data: {}, live: { serve() {}, stats: () => ({}) }, publicDir: PUB, memoryPort: 1, isAuthed: (rq, url) => String(url.searchParams.get('token') ?? rq.headers['x-console-token'] ?? '') === TOKEN, fish: {}, sister: { port: 1, token: () => TOKEN } });
  const server = http.createServer(async (rq, rs) => {
    const url = new URL(rq.url, 'http://127.0.0.1');
    const sendJson = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(obj)); };

    if (!(await dc.handle({ req: rq, res: rs, url, sendJson, readBody: async () => ({}), headers: { 'Content-Security-Policy': CSP } }))) sendJson({ ok: false }, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const get = (p, headers = {}) => new Promise((resolve, reject) => http.get(base + p, { headers }, (res) => { const c = []; res.on('data', (x) => c.push(x)); res.on('end', () => resolve({ status: res.statusCode, headers: res.headers, text: Buffer.concat(c).toString('utf8') })); }).on('error', reject));

  try {
    const no = await get('/organ.html?who=fish&organ=heart');
    assert.ok(no.status === 403 || no.status === 401, `没令牌不给（回了 ${no.status}）`);
    const yes = await get('/organ.html?who=fish&organ=heart', { 'x-console-token': TOKEN });
    assert.equal(yes.status, 200);
    assert.match(yes.headers['content-type'], /text\/html/);
    assert.equal(yes.text.replaceAll('\r\n', '\n'), organ, '给的就是 public/organ.html');
    assert.match(yes.headers['content-security-policy'] || '', /img-src 'self' blob:/, '能显示带令牌取来的图（blob）');
    const src = await get('/daughters-cards.js', { 'x-console-token': TOKEN });
    assert.notEqual(src.status, 200, '源头文件不单独对外给（页面里已经抄进去了）');
  } finally { server.closeAllConnections?.(); await new Promise((r) => server.close(r)); }

  ok('服务端：器官页要令牌、给的是原文件、CSP 放行 blob 图片；顶栏「人体」在器官页亮着');
}

console.log(`\n器官详情页：${passed} 组全部通过`);
