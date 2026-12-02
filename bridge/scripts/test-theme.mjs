// 控制台统一深色主题 + 共用顶栏（public/theme-dark.css、public/nav.js、scripts/sync-theme.mjs，2026-11-05）的测试：
//   ① 每个控制台页面都抄了最新的主题和顶栏（跟源文件一字不差），各一处，位置对；
//   ② 共用顶栏：14 个全站入口（11-06 加了「开会」，12-01 加了「候潮」：服务器上的家长页，新标签页打开）齐、指向的页面都在、不拼 HTML、不碰令牌；
//   ③ 3D 家：页面（home3d.html）套上了，顶栏是它自己那条 header[data-site-bar]；public/home3d/ 下的模块不套；
//   ④ 主题里不引外网、不用 @import；同步是幂等的，内容里的 $ 原样抄。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { THEME_PAGES, applyTheme } from './sync-theme.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'public');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const readLf = (f) => fs.readFileSync(f, 'utf8').split('\r\n').join('\n');
const css = readLf(path.join(PUB, 'theme-dark.css'));
const nav = readLf(path.join(PUB, 'nav.js'));
const count = (s, needle) => s.split(needle).length - 1;

for (const name of THEME_PAGES) {
  const html = readLf(path.join(PUB, name));
  assert.equal(count(html, '<script data-theme-dark>'), 1, `${name}：固定深色的脚本只有一处`);
  assert.equal(count(html, '<style data-theme-dark>'), 1, `${name}：主题样式只有一处`);
  assert.equal(count(html, '<script data-site-nav>'), 1, `${name}：共用顶栏只有一处`);
  assert.ok(html.indexOf('<script data-theme-dark>') < html.indexOf('<style'), `${name}：固定深色的脚本在所有样式前面（不闪浅色）`);
  assert.ok(html.indexOf('<style data-theme-dark>') > html.lastIndexOf('<style>'), `${name}：主题样式在页面自己的样式后面`);
  assert.ok(html.indexOf('<script data-site-nav>') > html.lastIndexOf('<body'), `${name}：顶栏脚本在 body 里`);
  assert.equal(applyTheme(html, css, nav), html, `${name}：跟 theme-dark.css、nav.js 一致（没同步就跑 node scripts/sync-theme.mjs）`);
}
ok(`${THEME_PAGES.length} 个页面都套了最新的深色主题和共用顶栏，各一处，位置对`);

assert.doesNotMatch(nav, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(/, 'nav.js 不拼 HTML');
assert.doesNotMatch(nav, /consoleToken|x-console-token|\?token=/, 'nav.js 不碰令牌（链接照现有做法，令牌由桥接那张小页补）');
assert.doesNotMatch(nav, /<\/?script|<!--/i, 'nav.js 里不能出现 script 标签字样（它是内联进页面的）');
const hrefs = [...nav.matchAll(/href: '([^']+)'/g)].map((m) => m[1]);
assert.equal(hrefs.length, 14, `全站入口 14 个（${hrefs.length}）`);
for (const h of hrefs) {
  if (/^https?:/.test(h)) continue; // 站外的（候潮）不在 public 里
  const p = new URL(h, 'http://x').pathname;
  if (p !== '/') assert.ok(fs.existsSync(path.join(PUB, p.slice(1))), `入口 ${h} 指向的页面在`);
}
for (const want of ['控制台', '人体', '全部区块', '看病', '大脑', '3D 大脑', '灵魂', '家', '衣柜', '3D 家', '图书馆', '棋', '候潮']) assert.ok(nav.includes(`label: '${want}'`), `入口里有「${want}」`);
assert.ok(readLf(path.join(PUB, 'home.html')).includes('id="wardrobeCard"'), '衣柜的锚点还在');
assert.ok(readLf(path.join(PUB, 'daughters.html')).includes("clinic: {"), '看病那一块还在（?view=clinic）');
assert.match(nav, /label: '候潮', href: 'https:\/\/houchao\.example\.com\/', external: true, match: \(\) => false/, '候潮入口指向服务器、永远不算当前页');
assert.match(nav, /p\.external \? \{ target: '_blank', rel: 'noopener'/, '站外入口新标签页打开、带 noopener');
assert.match(nav, /PAGES\.filter\(\(p\) => !p\.external\)/, '站外入口不进 SITE_PATHS（不然 / 会被当成本站重复链接收起来）');
ok('共用顶栏：14 个入口齐（含候潮）、页面都在、不拼 HTML、不碰令牌');

assert.ok(THEME_PAGES.includes('home3d.html'), '3D 家页面接上了主题和顶栏');
assert.match(readLf(path.join(PUB, 'home3d.html')), /<header class="bar" data-site-bar>/, '3D 家的顶栏就是它自己那条（屋里楼层、视角留在第二行）');
for (const f of fs.readdirSync(path.join(PUB, 'home3d')).map((x) => `home3d/${x}`)) {
  const p = path.join(PUB, f);
  if (fs.statSync(p).isFile()) { const t = fs.readFileSync(p, 'utf8'); assert.ok(!t.includes('data-theme-dark') && !t.includes('data-site-nav'), `${f} 是模块和图，不套`); }
}
ok('3D 家：页面套上了，模块不套');

assert.doesNotMatch(css.replace(/\/\*[\s\S]*?\*\//g, ''), /https?:|@import|url\(/i, '主题不引外网、不 @import、不引图片');
const sample = '<!doctype html><html><head>\n<meta charset="utf-8"><style>a{}</style>\n</head><body><p>x</p></body></html>';
const once = applyTheme(sample, css, nav);
assert.equal(applyTheme(once, css, nav), once, '套两遍跟套一遍一样');
assert.ok(applyTheme(once, `${css}\n/* 改了一行 */`, nav).includes('改了一行'), '改了主题再同步，页面跟着变');
assert.ok(applyTheme(sample, '$& $1 a{}', 'x = `$&`').includes('$& $1 a{}'), '内容里的 $ 原样抄（不当替换符）');
ok('主题不引外网；同步幂等，改了能跟上，$ 原样抄');

console.log(`\n${passed} 项全过`);
