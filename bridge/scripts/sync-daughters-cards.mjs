// 全部区块页和器官详情页共用的样式、画卡代码（2026-11-11 老大：人体页每个器官要有自己的详情页）。
//   唯一源头：public/daughters-cards.css、public/daughters-cards.js。
//   这个脚本把它们原样抄进 CARD_PAGES 每一页里带标记的两块：<style data-daughters-cards>、<script data-daughters-cards>。
//   （不用 <link> / <script src>：桥接的令牌闸门要请求头，样式表、脚本请求带不了，会 403。做法同 sync-theme.mjs。）
// 用法：node scripts/sync-daughters-cards.mjs          写入（改前每页留 .bak-cards-1111，已有就不覆盖）
//       node scripts/sync-daughters-cards.mjs --check  只检查每页是不是最新的（测试用），不写
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const PUB = path.join(ROOT, 'public');
export const CARD_PAGES = ['daughters.html', 'organ.html'];

// 块里可以是空的（新页面先放一对空标记）。内容那一组用懒惰的 ??：先试空块，不行再找本块最近的结尾标签，不会越过它吞到下一段。
const STYLE_RE = /<style data-daughters-cards>\n(?:[\s\S]*?\n)??<\/style>/;
const SCRIPT_RE = /<script data-daughters-cards>\n(?:[\s\S]*?\n)??<\/script>/;

/** 把一页里两块带标记的内容换成源头的全文；页面里缺标记就抛错（标记要先手动放好位置）。 */
export function applyCards(html, css, js) {
  if (!STYLE_RE.test(html) || !SCRIPT_RE.test(html)) throw new Error('页面里找不到 <style data-daughters-cards> / <script data-daughters-cards> 标记');
  if (/<\/script/i.test(js) || /<\/style/i.test(css)) throw new Error('源头里不能出现 </script> / </style>');

  return html.replace(STYLE_RE, () => `<style data-daughters-cards>\n${css.trimEnd()}\n</style>`)
    .replace(SCRIPT_RE, () => `<script data-daughters-cards>\n${js.trimEnd()}\n</script>`);
}

const readLf = (f) => fs.readFileSync(f, 'utf8').replaceAll('\r\n', '\n');

function main() {
  const check = process.argv.includes('--check');
  const css = readLf(path.join(PUB, 'daughters-cards.css'));
  const js = readLf(path.join(PUB, 'daughters-cards.js'));
  const stale = [];

  for (const name of CARD_PAGES) {
    const file = path.join(PUB, name);
    const raw = fs.readFileSync(file, 'utf8');
    const crlf = raw.includes('\r\n');
    const html = raw.replaceAll('\r\n', '\n');
    let next;

    try { next = applyCards(html, css, js); } catch (error) { console.error(`✗ ${name}：${error.message}`); process.exitCode = 1; continue; }

    if (next === html) { console.log(`= ${name}`); continue; }

    if (check) { stale.push(name); continue; }

    const bak = `${file}.bak-cards-1111`;

    if (!fs.existsSync(bak)) fs.copyFileSync(file, bak);

    fs.writeFileSync(file, crlf ? next.replaceAll('\n', '\r\n') : next);
    console.log(`✓ ${name}`);
  }

  if (stale.length > 0) { console.error(`没同步的页面：${stale.join('、')}（跑 node scripts/sync-daughters-cards.mjs）`); process.exitCode = 1; }
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) main();
