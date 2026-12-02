// 控制台「需要令牌」小页带令牌跳回原页时，要把原地址的参数和 #锚点 带上（2026-11-11）。
// 老大点人体页「完整页 →」总落到「全部区块」的真正原因：浏览器直接打开页面不带令牌请求头，桥接先给这张小页，
// 它原来只拼「路径 + ?token=」，?view= / ?who=&organ= / #wardrobeCard 全丢了。
// 这里把 src/bridge.js 里那段小页的脚本原样取出来，在假的 location / localStorage 里跑，看它跳去哪。不起桥接、不碰正式目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import vm from 'node:vm';

const src = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const m = /<title>需要令牌<\/title><script>([\s\S]*?)<\/script>`\);/.exec(src);
assert.ok(m, '找得到那张「需要令牌」小页的脚本');
let passed = 0;
const ok = (n) => { passed += 1; console.log('✅', n); };

/** 在假环境里跑小页脚本：pathname 是桥接看到的路径，search / hash 是浏览器地址里的；stored 是本地存着的令牌；typed 是弹框里输的。 */
function run({ pathname, search = '', hash = '', stored = null, typed = null }) {
  const code = m[1].replace('${JSON.stringify(url.pathname)}', JSON.stringify(pathname));
  const store = new Map(stored ? [['consoleToken', stored]] : []);
  const location = { search, hash, href: `${pathname}${search}${hash}` };
  const ctx = { URLSearchParams, location, encodeURIComponent, localStorage: { getItem: (k) => store.get(k) ?? null, setItem: (k, v) => store.set(k, v) }, prompt: () => typed };
  vm.runInNewContext(code, ctx);

  return { href: location.href, saved: store.get('consoleToken') };
}

const params = (href) => Object.fromEntries(new URL(href, 'http://x').searchParams);

{
  const r = run({ pathname: '/organ.html', search: '?who=fish&organ=heart', stored: 'tok-a' });
  assert.deepEqual(params(r.href), { who: 'fish', organ: 'heart', token: 'tok-a' });
  assert.ok(r.href.startsWith('/organ.html?'));
  ok('器官页：带着 who、organ 跳回去');
}

{
  const r = run({ pathname: '/daughters.html', search: '?who=sister&view=core&sec=core-skin&from=body', stored: 'tok-a' });
  assert.deepEqual(params(r.href), { who: 'sister', view: 'core', sec: 'core-skin', from: 'body', token: 'tok-a' });
  const c = run({ pathname: '/daughters.html', search: '?view=clinic', stored: 'tok-a' });
  assert.deepEqual(params(c.href), { view: 'clinic', token: 'tok-a' });
  ok('全部区块页的单看一块（?view=）、顶栏「看病」（?view=clinic）不再丢');
}

{
  const r = run({ pathname: '/home.html', hash: '#wardrobeCard', stored: 'tok-a' });
  assert.ok(r.href.endsWith('#wardrobeCard'), r.href);
  assert.deepEqual(params(r.href), { token: 'tok-a' });
  const home = fs.readFileSync(new URL('../public/home.html', import.meta.url), 'utf8');
  assert.ok(home.includes("qs.delete('token'); history.replaceState({}, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash);"), '家页收令牌时留着 #锚点');
  // 锚点保住了还不够：家页内容是取完数据才画的，浏览器按锚点跳的时候衣柜还在上面，后来被挤下去（11-11 实测停在半路）
  assert.ok(home.includes('Promise.allSettled([load(), loadAlbum(), loadWardrobe()]).then(() => { goHash(); setTimeout(goHash, 1200); });'), '家页等三样画完再滚到锚点，过一会儿再对一次');
  assert.match(home, /function goHash\(\) \{[\s\S]{0,300}if \(el && !userMoved\) el\.scrollIntoView/, '老大自己动过就不替他滚');
  assert.ok(home.includes("for (const ev of ['wheel', 'touchstart', 'keydown', 'mousedown']) addEventListener(ev, () => { userMoved = true; }"), '滚轮、手指、键盘、鼠标都算自己动过');
  assert.ok(home.includes('.card[id]{scroll-margin-top:calc(var(--site-bar-h, 64px) + 8px)}'), '滚过来不被顶栏挡住');
  ok('顶栏「衣柜」（#wardrobeCard）跳回去还在，家页收令牌时也不抹掉，内容画完会滚到衣柜');
}

{
  const r = run({ pathname: '/body.html', stored: 'tok-a' });
  assert.equal(r.href, '/body.html?token=tok-a');
  const typed = run({ pathname: '/organ.html', search: '?who=fish&organ=sick', typed: '  tok-b  ' });
  assert.equal(typed.saved, 'tok-b', '弹框输的令牌去掉空格存起来');
  assert.deepEqual(params(typed.href), { who: 'fish', organ: 'sick', token: 'tok-b' });
  const wrong = run({ pathname: '/organ.html', search: '?who=fish&organ=heart&token=old', stored: 'tok-a', typed: 'tok-c' });
  assert.deepEqual(params(wrong.href), { who: 'fish', organ: 'heart', token: 'tok-c' }, '地址里带着错的令牌：重新问，换成新的，不重复');
  const none = run({ pathname: '/organ.html', search: '?who=fish', typed: null });
  assert.equal(none.href, '/organ.html?who=fish', '没令牌、弹框取消：不跳');
  ok('没参数照旧；弹框输的令牌照旧存；地址里旧令牌被换掉不重复；取消就不跳');
}

{
  const pages = ['body', 'daughters', 'organ', 'library', 'home', 'brain3d/index'].map((p) => fs.readFileSync(new URL(`../public/${p}.html`, import.meta.url), 'utf8'));

  for (const html of pages) assert.match(html, /qs\.delete\('token'\); history\.replaceState\(\{\}, '', location\.pathname \+ \(qs\.toString\(\) \? '\?' \+ qs : ''\)/, '各页收令牌时只抹掉令牌、留着其它参数');

  ok('各页收令牌时只抹掉 token，别的参数留着');
}

console.log(`\n令牌小页带参数跳回：${passed} 组全部通过`);
