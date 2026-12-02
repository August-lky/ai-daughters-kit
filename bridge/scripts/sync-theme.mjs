#!/usr/bin/env node
// 控制台统一深色主题 + 共用顶栏（2026-11-05）：把 public/theme-dark.css、public/nav.js 原样抄进每个控制台页面。
//   每页三处，都带标记，脚本只换标记里面的内容：
//   ① <head> 最前面一小段 <script data-theme-dark>：把主题固定成深色（写 data-theme="dark"，并把各页记的主题偏好改成 dark，这样各页自己按深浅色画的图也走深色那条路）；
//   ② </head> 前面一段 <style data-theme-dark>：theme-dark.css 的全文（在各页自己的样式后面，同名变量以它为准）；
//   ③ </body> 前面一段 <script data-site-nav>：nav.js 的全文（共用顶栏：老大说各页顶栏不统一）。
//   （不用 <link> / <script src>：桥接的令牌闸门要请求头，样式表、脚本请求带不了，会 403。）
// 用法：node scripts/sync-theme.mjs          写入（改前每页留 .bak-theme-1105 / .bak-nav-1105，已有就不覆盖）
//       node scripts/sync-theme.mjs --check  只检查每页是不是最新的（测试用），不写
// 3D 家（home3d.html）11-05 晚接上了：顶栏是它那条 header[data-site-bar]，3D 场景本身不动；public/home3d/ 下的模块不套。
// 3D 大脑页本来就是这套颜色，套上是为了顶栏一样。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'public');
export const THEME_PAGES = ['console.html', 'daughters.html', 'body.html', 'brain.html', 'brain3d/index.html', 'home.html', 'home3d.html', 'library.html', 'soul.html', 'chess.html', 'meeting.html', 'organ.html'];
const KEYS = ['qq-console-theme', 'brainTheme'];
const FORCE = `(function(){try{${KEYS.map((k) => `localStorage.setItem('${k}','dark');`).join('')}}catch(e){}document.documentElement.setAttribute('data-theme','dark');})();`;

const SCRIPT_RE = /<script data-theme-dark>[\s\S]*?<\/script>\n?/;
const STYLE_RE = /<style data-theme-dark>[\s\S]*?<\/style>\n?/;
const NAV_RE = /<script data-site-nav>[\s\S]*?<\/script>\n?/;

/** 给一页的 HTML 套上（或更新）主题和顶栏，返回新的 HTML。nav 为空就不放顶栏。 */
export function applyTheme(html, css, nav = '') {
  const script = `<script data-theme-dark>/* 主题固定深色：见 public/theme-dark.css、scripts/sync-theme.mjs */${FORCE}</script>\n`;
  const style = `<style data-theme-dark>\n${css.trim()}\n</style>\n`;
  let out = SCRIPT_RE.test(html) ? html.replace(SCRIPT_RE, () => script) : html.replace(/<head>\r?\n?/i, (m) => `${m}${script}`);
  out = STYLE_RE.test(out) ? out.replace(STYLE_RE, () => style) : out.replace(/<\/head>/i, () => `${style}</head>`);
  if (nav) {
    const block = `<script data-site-nav>\n${nav.trim()}\n</script>\n`;
    out = NAV_RE.test(out) ? out.replace(NAV_RE, () => block) : out.replace(/<\/body>(?![\s\S]*<\/body>)/i, () => `${block}</body>`);
  }
  return out;
}

const readLf = (f) => fs.readFileSync(f, 'utf8').replace(/\r\n/g, '\n');

function main() {
  const check = process.argv.includes('--check');
  const css = readLf(path.join(PUB, 'theme-dark.css'));
  const nav = readLf(path.join(PUB, 'nav.js'));
  const stale = [];
  for (const name of THEME_PAGES) {
    const file = path.join(PUB, name);
    const raw = fs.readFileSync(file, 'utf8');
    const crlf = raw.includes('\r\n');
    const html = raw.replace(/\r\n/g, '\n');
    if (!/<head>/i.test(html) || !/<\/head>/i.test(html) || !/<\/body>/i.test(html)) { console.error(`✗ ${name}：找不到 <head> / </head> / </body>`); process.exitCode = 1; continue; }
    const next = applyTheme(html, css, nav);
    if (next === html) { console.log(`= ${name}`); continue; }
    if (check) { stale.push(name); continue; }
    // 第一次套主题留 .bak-theme，第一次加顶栏留 .bak-nav（都是改之前的样子）
    const bak = `${file}.bak-${STYLE_RE.test(html) ? 'nav' : 'theme'}-1105`;
    if (!fs.existsSync(bak)) fs.copyFileSync(file, bak);
    fs.writeFileSync(file, crlf ? next.replace(/\n/g, '\r\n') : next);
    console.log(`✓ ${name}`);
  }
  if (stale.length) { console.error(`没同步的页面：${stale.join('、')}（跑 node scripts/sync-theme.mjs）`); process.exitCode = 1; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
