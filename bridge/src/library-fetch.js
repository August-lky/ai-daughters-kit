// 图书馆「网上找书」（2026-10-31 老大：两人都能上网找公版 / 开放许可的书，直接上书架）。
//
// 只从白名单站点取书（见 FETCH_SITES，每个站为什么放进来写在 why 里）。盗版站、网盘、小说站一律不碰：
// 网址不在白名单里，连请求都不发。所有请求走 safe-fetch.js（内网防护、代理 fake-ip 处理、重定向逐跳校验）。
//
// 这里只管「从网上取回一本书的纯文本 + 来源 + 许可」，不管上架：上架由 library-link.js 把文本写成临时 txt，
// 交给核心的 shelf 导入（核心从不联网）。
//
// 守规矩的地方：
//   · 单本最多 5MB 文本（BOOK_MAX_BYTES），超了不收；
//   · 请求慢一点：同一个站两次请求之间至少隔 2.5 秒；
//   · 遇到 403 / 429 / 要验证的页面就停：这个站接下来半小时不再请求（记在 state 里，重启也记得）；
//   · 每人每天找书、取书的次数有上限（防刷）；
//   · 维基文库页面标了版权保护 / 未进入公有领域 / 疑似侵权的，拒收；
//   · 澳大利亚古腾堡（gutenberg.net.au）只收「在中国已是公版」的书：中国是作者去世后 50 年，所以作者卒年 ≤ 当前年份 − 51
//     才收（从书页头的 Author: 名字 (生年-卒年) 取；txt 版的页头没有生卒年，就查它的作者索引页）。取不到卒年、卒年太近的一律拒。
//

// 写给她们看的话都是家常话，不提花费、额度、控制台。
import fs from 'node:fs';
import path from 'node:path';
import { safeFetch, safeFetchRaw } from './safe-fetch.js';
import { bjParts } from './bj-time.js'; // 2026-11-06 年份按北京真实时间

export const BOOK_MAX_BYTES = 5 * 1024 * 1024;
export const BOOK_MIN_CHARS = 60;
export const MIN_GAP_MS = 2500;
export const BLOCK_MS = 30 * 60e3;
export const FETCH_DAILY_MAX = 1;  // 2026-10-31 老大：一天最多取 1 本（慢慢读，不囤书）
export const SEARCH_DAILY_MAX = 5; // 2026-10-31 老大：一天最多找 5 次
const USER_AGENT = 'DigitalLifeLibrary/1.0 (personal reading shelf; low-volume, public-domain books only)';
const SEARCH_LIMIT = 6;
const DAY_MS = 24 * 3600e3;
/** 澳大利亚古腾堡的作者索引页（按姓氏 A-M、N-Z 两页）；索引缓存一天。 */
const PGA_INDEX_PAGES = Object.freeze(['plusfifty-a-m.html', 'plusfifty-n-z.html']);
const PGA_INDEX_MAX_BYTES = 4 * 1024 * 1024;
/** 中国是作者去世后 50 年：卒年 ≤ 今年 − 51 才算已经是公版（去世满 50 年后的下一年 1 月 1 日起）。 */
export const CHINA_PD_YEARS = 51;
/** 澳大利亚是作者 1955 年以前去世的算公版（这个站收的书基本都是），用来决定许可说明怎么写。 */
const AU_PD_BEFORE = 1955;

/** 白名单。why 是放进来的理由（给妈妈 / 老大看，不给她们看）。 */
export const FETCH_SITES = Object.freeze([
  Object.freeze({
    id: 'wikisource', host: 'zh.wikisource.org', label: '维基文库',
    why: '维基媒体基金会的自由文库，站规只收公有领域或自由授权的作品，有官方 API（action=parse），页面带分类和模板可以核对版权状态；鲁迅这类中文公版作品最全。'
  }),
  Object.freeze({
    id: 'gutenberg', host: 'www.gutenberg.org', label: '古腾堡计划',
    why: '最老的公版电子书项目，每本都有统一的纯文本版和公版声明（在美国属于公有领域）；有官方的 OPDS 目录接口。外文书（英文居多）。'
  }),
  Object.freeze({
    id: 'gutenberg-au', host: 'gutenberg.net.au', label: '澳大利亚古腾堡',
    why: '澳大利亚的古腾堡计划，收的是在澳大利亚属于公有领域的书（作者 1955 年以前去世），法文、英文等外文书比较全，有按作者排的索引页。老大 10-31 批准。加拿大古腾堡（gutenberg.ca）现在是要读者证登录的网站，不是古腾堡了，不加。' +
      '老大定的口径是「只取在中国已是公版的书」（作者去世满 50 年），所以取书时从页头的生卒年核对卒年，取不到或太近的不收。'
  })
]);

export const SITE_LIST_TEXT = FETCH_SITES.map((s) => `${s.label}（${s.host}）`).join('、');
/** 维基文库的网址：标题里的 / 保持原样（子页面），其余转义。 */
export const wikisourceUrl = (title) => `https://zh.wikisource.org/wiki/${encodeURIComponent(String(title).replaceAll(' ', '_')).replaceAll('%2F', '/')}`;
const siteByHost = (host) => FETCH_SITES.find((s) => s.host === String(host || '').toLowerCase()) || null;

const oneLine = (s, max) => [...String(s ?? '').replaceAll(/\s+/g, ' ').trim()].slice(0, max).join('');

// ── 网页 → 纯文本（不引任何依赖；MediaWiki 输出的标签是配对的）──────────────────────────

const VOID_TAGS = new Set(['br', 'hr', 'img', 'meta', 'link', 'input', 'wbr', 'source', 'col', 'area', 'base', 'embed', 'param', 'track']);
const BLOCK_TAGS = new Set(['p', 'div', 'li', 'tr', 'h1', 'h2', 'h3', 'h4', 'h5', 'h6', 'section', 'article', 'blockquote', 'ul', 'ol', 'table', 'dl', 'dt', 'dd', 'pre', 'center', 'figure', 'figcaption', 'header', 'footer']);
const DROP_TAGS = new Set(['script', 'style', 'noscript', 'rt', 'rp', 'button', 'form', 'select']); // 注音（rt / rp）不要；脚注上标靠下面的 class 丢，别的上标 / 下标（m²、H₂O）留着
// 维基文库页面里不属于正文的块：脚注编号、编辑链接、页眉导航、目录、各种提示框、分页标记
const DROP_CLASS = /(^|\s)(reference|references|mw-references-wrap|mw-editsection|noprint|ws-noexport|printfooter|toc|navbox|navigation-not-searchable|ambox|mbox-small|header_notes|pagenum|mw-empty-elt|catlinks|hatnote|licenseContainer|licensetpl)(\s|$)/;
const DROP_ID = /^(headerContainer|toc|catlinks|siteSub|contentSub)$/;

// HTML 里 160~255 的命名字符（&Ccedil; &eacute; 之类，澳大利亚古腾堡的法文书全靠它们）；区分大小写（&Ccedil; 和 &ccedil; 不是一个字）
const LATIN1_NAMES = 'nbsp iexcl cent pound curren yen brvbar sect uml copy ordf laquo not shy reg macr deg plusmn sup2 sup3 acute micro para middot cedil sup1 ordm raquo frac14 frac12 frac34 iquest Agrave Aacute Acirc Atilde Auml Aring AElig Ccedil Egrave Eacute Ecirc Euml Igrave Iacute Icirc Iuml ETH Ntilde Ograve Oacute Ocirc Otilde Ouml times Oslash Ugrave Uacute Ucirc Uuml Yacute THORN szlig agrave aacute acirc atilde auml aring aelig ccedil egrave eacute ecirc euml igrave iacute icirc iuml eth ntilde ograve oacute ocirc otilde ouml divide oslash ugrave uacute ucirc uuml yacute thorn yuml'.split(' ');
const ENTITIES = {
  ...Object.fromEntries(LATIN1_NAMES.map((n, i) => [n, String.fromCodePoint(160 + i)])),
  nbsp: ' ', amp: '&', lt: '<', gt: '>', quot: '"', apos: "'", ensp: ' ', emsp: ' ', ldquo: '“', rdquo: '”', lsquo: '‘', rsquo: '’', hellip: '…', mdash: '—', ndash: '–',
  sbquo: '‚', bdquo: '„', bull: '•', euro: '€', trade: '™', OElig: 'Œ', oelig: 'œ', Scaron: 'Š', scaron: 'š', Yuml: 'Ÿ', dagger: '†', Dagger: '‡', permil: '‰', lsaquo: '‹', rsaquo: '›'
};

function decodeEntities(s) {
  return String(s).replaceAll(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1].toLowerCase() === 'x' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);

      try { return Number.isFinite(code) && code > 0 && code < 0x11_00_00 ? String.fromCodePoint(code) : ''; } catch { return ''; }
    }

    return ENTITIES[e] ?? ENTITIES[e.toLowerCase()] ?? m;
  });
}

const attrOf = (attrs, name) => {
  const m = new RegExp(String.raw`(?:^|\s)${name}\s*=\s*(?:"([^"]*)"|'([^']*)')`, 'i').exec(attrs);

  return m ? (m[1] ?? m[2] ?? '') : '';
};

/** 把一段 HTML 转成纯文本：块级标签换行，丢掉脚本 / 脚注 / 编辑链接 / 页眉导航，解 HTML 实体，压掉多余空行。 */
export function htmlToPlainText(html) {
  const re = /<!--[\s\S]*?-->|<(\/?)([a-z][a-z0-9:-]*)(?![a-z0-9:-])((?:"[^"]*"|'[^']*'|[^'">])*)>/gi;
  const out = [];
  let last = 0;
  let skipTag = '';
  let depth = 0;
  let m;
  const src = String(html ?? '');

  while ((m = re.exec(src))) {
    const text = src.slice(last, m.index);
    last = re.lastIndex;

    if (!skipTag && text) out.push(text);
    if (m[0].startsWith('<!--')) continue;

    const closing = m[1] === '/';
    const name = m[2].toLowerCase();
    const attrs = m[3] || '';
    const selfClosed = /\/\s*$/.test(attrs) || VOID_TAGS.has(name);

    if (skipTag) {
      if (name === skipTag && !selfClosed) {
        depth += closing ? -1 : 1;

        if (depth <= 0) { skipTag = ''; depth = 0; }
      }

      continue;
    }

    if (!closing && !selfClosed && (DROP_TAGS.has(name) || DROP_CLASS.test(attrOf(attrs, 'class')) || DROP_ID.test(attrOf(attrs, 'id')))) {
      skipTag = name;
      depth = 1;
      continue;
    }

    if (name === 'br') out.push('\n');
    else if (BLOCK_TAGS.has(name)) out.push('\n');
    else if ((name === 'td' || name === 'th') && closing) out.push(' ');
  }

  if (!skipTag) out.push(src.slice(last));

  return decodeEntities(out.join(''))
    .replaceAll('\r', '')
    .split('\n').map((l) => l.replaceAll(/[ \t\u00A0\u3000]+$/g, '').replace(/^[ \t\u00A0]+/, '')).join('\n')
    .replaceAll(/\n{3,}/g, '\n\n')
    .trim();
}

// ── 网址：认哪些、不认哪些 ────────────────────────────────────────────────────────

const WS_BAD_NS = /^(special|特殊|talk|讨论|討論|user|用户|用戶|file|文件|檔案|template|模板|category|分类|分類|help|帮助|幫助|index|page|portal|author|作者|mediawiki|wikisource|维基文库|維基文庫|translation|翻译|翻譯|module|模块|模組|topic|草稿|draft)\s*(?:(talk|讨论|討論)\s*)?:/i;
const REJECT_HOME = `这个网址不在我能取书的地方里。我只能从正规的公版 / 开放许可书站取书：${SITE_LIST_TEXT}。别的网站（盗版站、网盘、小说站这些）我不碰。`;

/**
 * 认出一个网址是哪个站的哪本书。返回 { ok, site, url（规整后的）, title / id } 或 { ok:false, error }。
 * 只认 https（http 的会自动当 https 用）；带账号密码、特别端口、查询参数乱七八糟的都不认。
 */
export function parseBookUrl(raw) {
  let u;

  try { u = new URL(String(raw ?? '').trim()); } catch { return { ok: false, error: '这不像一个网址，写完整的，比如 https://zh.wikisource.org/wiki/…' }; }

  if (!['https:', 'http:'].includes(u.protocol)) return { ok: false, error: REJECT_HOME };
  if (u.username || u.password || (u.port && u.port !== '443' && u.port !== '80')) return { ok: false, error: REJECT_HOME };

  const site = siteByHost(u.hostname);

  if (!site) return { ok: false, error: REJECT_HOME };

  if (site.id === 'wikisource') {
    let title = '';
    const pm = /^\/wiki\/(.+)$/.exec(u.pathname);

    if (pm) title = pm[1];
    else if (u.pathname === '/w/index.php' && u.searchParams.get('title') && [...u.searchParams.keys()].every((k) => k === 'title')) title = u.searchParams.get('title');
    else return { ok: false, error: '维基文库的网址要是一篇作品的页面，像 https://zh.wikisource.org/wiki/作品名 这样的。' };

    try { title = decodeURIComponent(title); } catch { /* 解不开就按原样 */ }

    title = title.replaceAll('_', ' ').trim();

    if (!title || title.length > 200 || /[\u0000-\u001F]/.test(title)) return { ok: false, error: '这个网址上看不出作品名。' };
    if (WS_BAD_NS.test(title)) return { ok: false, error: '这不是一篇作品的页面（是目录、作者页或者讨论页之类的），请用作品本身的页面。' };

    return { ok: true, site, title, url: wikisourceUrl(title) };
  }

  if (site.id === 'gutenberg-au') {
    const am = /^\/ebooks(\d\d)\/(\d{7})(h?)\.(html|txt)$/.exec(u.pathname);

    if (!am || u.search) return { ok: false, error: '澳大利亚古腾堡的网址要是一本书的页面，像 https://gutenberg.net.au/ebooks03/0300771h.html 这样的（用 book_search 找到的网址就行）。' };

    const [, dir, num, h, ext] = am;
    const mk = (hh, ee) => `https://${site.host}/ebooks${dir}/${num}${hh}.${ee}`;
    const url = mk(h, ext);
    // 同一本书常有网页版（…h.html）和文本版（….txt）两个网址，当成同一本，书架上有了就不再取
    const alt = [mk('h', 'html'), mk('', 'txt')].filter((x) => x !== url);

    return { ok: true, site, id: num, kind: ext, url, alt };
  }

  const gm = /^\/(?:ebooks|cache\/epub|files)\/(\d{1,7})(?:[./]|$)/.exec(u.pathname);

  if (!gm) return { ok: false, error: '古腾堡的网址要像 https://www.gutenberg.org/ebooks/1342 这样（带书的编号）。' };

  return { ok: true, site, id: gm[1], url: `https://${site.host}/ebooks/${gm[1]}` };
}

// ── 版权状态 ──────────────────────────────────────────────────────────────────

const WS_COPYRIGHT_RISK = /版[权權]保?[护護]|受版[权權]|尚未[进進]入?公[有共][领領]域|未[进進]入公[有共][领領]域|版[权權]未过期|版[權权]未過期|版[权權]存疑|侵[权權]|copyvio|copyrighted|copyright violation|non-?free|fair ?use|合理使用|待[删刪]除|快速[删刪]除|争议版权|爭議版權|版[权權]争议/i;
const WS_PD_SIGNAL = /公[有共][领領]域|公版|public domain|PD[- ]|PD$/i;
const WS_CC_SIGNAL = /CC[ -]BY|知[识識]共享|創用CC|创用CC|GFDL|自由文档/i;

/** 看维基文库页面的分类、模板、标题，判断版权状态。返回 { ok, rights, note } 或 { ok:false, error }。 */
export function judgeWikisource({ title = '', categories = [], templates = [], text = '' } = {}) {
  const tags = [...categories, ...templates, title].map((x) => String(x ?? ''));
  const risky = tags.find((t) => WS_COPYRIGHT_RISK.test(t));

  if (risky) return { ok: false, error: `这一页上标着版权方面的问题（「${oneLine(risky, 30)}」），不是能收的公版，我不收。` };
  if (WS_COPYRIGHT_RISK.test(String(text).slice(0, 500))) return { ok: false, error: '这一页开头写着版权保护之类的提示，不像是公版，我不收。' };

  const pd = tags.find((t) => WS_PD_SIGNAL.test(t));
  const cc = tags.find((t) => WS_CC_SIGNAL.test(t));

  if (pd) return { ok: true, rights: 'public-domain', note: `维基文库标注为公有领域（${oneLine(pd.replace(/^(Template|模板|Category|分类|分類):/i, ''), 40)}）；维基文库只收公有领域或自由授权的作品` };
  if (cc) return { ok: true, rights: 'open-license', note: `维基文库标注的自由授权（${oneLine(cc.replace(/^(Template|模板|Category|分类|分類):/i, ''), 40)}）` };

  return { ok: true, rights: 'public-domain', note: '维基文库收录（站规只收公有领域或自由授权的作品；页面上没有单独的许可标记）' };
}

// ── 澳大利亚古腾堡：编码、生卒年、公版判定、索引页、正文清理（纯函数）────────────────────

/** 字节 → 文字：先按 UTF-8 严格解，解不了就当 Windows-1252（那个站的网页和文本大多是 Latin-1，带重音的法文字母靠这个才不乱码）。 */
export function decodeBytes(buf) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf ?? []);
  let t;

  try { t = new TextDecoder('utf-8', { fatal: true }).decode(b); } catch { t = new TextDecoder('windows-1252').decode(b); }

  return t.replace(/^﻿/, '');
}

const LIFE_RE = /(?<!\d)(\d{3,4})\s*\??\s*[-–—]\s*(?:c\.?\s*|ca\.?\s*)?(\d{3,4})(?!\d)/g;
const DIED_ONLY_RE = /(?:\bdied|\bd\.|\?\s*[-–—])\s*(?:c\.?\s*|ca\.?\s*)?(\d{3,4})(?!\d)/gi; // (died 1948) (d. 1899) (?-1949)：只写了卒年

/** 从「名字 (1900-1944)」这样的文字里取生卒年。有几对就取卒年最晚的那对（保守）；只有生年（b. 1870）、年份带 fl.（活跃于）的不算，取不到返回 null。 */
export function parseLifeYears(s) {
  const text = String(s ?? '');
  let best = null;
  const take = (born, died) => { if (!best || died > best.died) best = { born, died }; };

  for (const m of text.matchAll(LIFE_RE)) {
    const born = Number(m[1]);
    const died = Number(m[2]);

    if (!(died >= born) || died - born > 130) continue; // 不像生卒年（乱码、年份区间之类）

    take(born, died);
  }

  for (const m of text.matchAll(DIED_ONLY_RE)) take(null, Number(m[1]));

  return best;
}

/**
 * 老大定的口径：只取在中国已是公版的书。中国是作者去世后 50 年，卒年 ≤ 当前年份 − 51 才收；取不到卒年、卒年太近、卒年在未来都拒。
 * 返回 { ok, rights, note, died } 或 { ok:false, reason: 'noYear'|'recent', error }。
 */
export function judgeChinaPd(life, year = bjParts().y) {
  const died = Number(life?.died);

  if (!Number.isInteger(died)) return { ok: false, reason: 'noYear', error: '这本书的页头上没有写作者的生卒年，我没法确定它在中国是不是已经公版，不收。' };
  if (died > year - CHINA_PD_YEARS) return { ok: false, reason: 'recent', error: `作者 ${died} 年才去世，在中国要作者去世满 50 年（${died + CHINA_PD_YEARS} 年起）才算公版，现在还不能收。` };

  const where = died < AU_PD_BEFORE ? '在中国（作者去世后 50 年）和澳大利亚均为公版' : '在中国（作者去世后 50 年）为公版';

  return { ok: true, rights: 'public-domain', died, note: `作者 ${died} 年去世，${where}；文本取自 Project Gutenberg Australia` };
}

/** 搜索用的归一化：去重音、转小写、标点变空格（中文字母数字原样留着）。 */
export const normSearch = (s) => String(s ?? '').normalize('NFD').replaceAll(/\p{M}+/gu, '').toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, ' ').trim();

const PGA_PATH_RE = /^ebooks(\d\d)\/(\d{7})(h?)\.(html|txt)$/;
const pgaPathOf = (href) => {
  const p = String(href ?? '').trim().replace(/^https?:\/\/(?:www\.)?gutenberg\.net\.au/i, '').replace(/^\/+/, '').split(/[?#]/)[0];

  return PGA_PATH_RE.test(p) ? p : '';
};
const plainOf = (h) => decodeEntities(String(h).replaceAll(/<[^>]*>/g, ' ')).replaceAll(/\s+/g, ' ').trim();

/**
 * 解析澳大利亚古腾堡的作者索引页（plusfifty-a-m.html / plusfifty-n-z.html）。
 * 每位作者：<a name="id"></a><b>名字 (生年-卒年)</b>，后面的 <li> 是他的书，链接里有 …h.html（网页版）和 ….txt（文本版）。
 * 返回 [{ name, born, died, books:[{ t: 书名, n: 编号, u: 首选的书页路径（优先网页版）}] }]；born / died 取不到是 null。
 */
export function parsePgaIndex(html) {
  const src = String(html ?? '');
  const starts = [...src.matchAll(/<a\s+name="([^"]+)"[^>]*>\s*<\/a>\s*<b>([\s\S]*?)<\/b>/gi)];
  const authors = [];

  starts.forEach((m, i) => {
    if (/^letter[a-z]$/i.test(m[1])) return;

    const head = plainOf(m[2]);

    if (!head) return;

    const life = parseLifeYears(head);
    const block = src.slice(m.index + m[0].length, i + 1 < starts.length ? starts[i + 1].index : src.length);
    const books = [];
    const seen = new Set();

    for (const li of block.matchAll(/<li[^>]*>([\s\S]*?)<\/li>/gi)) {
      const inner = li[1];
      const paths = [...inner.matchAll(/<a\s[^>]*href\s*=\s*"([^"]+)"/gi)].map((x) => pgaPathOf(x[1])).filter(Boolean);

      if (paths.length === 0) continue;

      const title = plainOf(inner.split(/<a\s/i)[0]).replace(/[\s\-–—]+$/, '').trim();
      const u = paths.find((p) => /h\.html$/.test(p)) || paths.find((p) => /\.html$/.test(p)) || paths[0];
      const n = PGA_PATH_RE.exec(u)[2];

      if (!title || seen.has(n)) continue;

      seen.add(n);
      books.push({ t: title, n, u });
    }

    if (books.length > 0) authors.push({ name: head.replace(/\s*\([^)]*\)\s*$/, '').trim(), born: life?.born ?? null, died: life?.died ?? null, books });
  });

  return authors;
}

const PGA_FIELD = /^(?:Title|Author|eBook No\.?|Language|Date first posted|Date most recently updated|Edition|Character set encoding):/i;
const PGA_HEAD_JUNK = /^(?:-{5,}|={5,}|\*{3,}|A Project Gutenberg(?: of)?(?: Australia)? eBook|Project Gutenberg(?: of)? Australia|Title:.*|Author:.*)$/i;
const PGA_TAIL_JUNK = /^(?:-{5,}|={5,}|\*{3,}|Project Gutenberg(?: of)? Australia|a treasure-trove of literature)$/i;

/**
 * 澳大利亚古腾堡书页的纯文本（网页版先过 htmlToPlainText）：取页头的 Title / Author 行，掐掉站点头
 * （到「licence and header」那行为止；文本版是到「…/licence.html」那行以及后面重复的一小块题名作者）和页尾广告。
 * 返回 { title, authorLine, body }。
 */
export function cleanPgaText(plain) {
  const lines = String(plain ?? '').replaceAll('\r', '').split('\n');
  const headN = Math.min(lines.length, 90);
  let title = '';
  let authorLine = '';

  for (let i = 0; i < headN; i += 1) {
    const l = lines[i].trim();

    if (!title) title = /^Title:(.*)$/i.exec(l)?.[1]?.trim() ?? '';
    if (!authorLine) authorLine = /^Author:(.*)$/i.exec(l)?.[1]?.trim() ?? '';
  }

  let start = -1;

  for (let i = 0; i < headN; i += 1) {
    if (/licen[cs]e and header/i.test(lines[i]) || /gutenberg\.net\.au\/licen[cs]e\.html/i.test(lines[i])) { start = i + 1; break; }
  }

  if (start < 0) { // 没找到分界线：从最后一个页头字段（Title / Author / eBook No. …）之后算起
    start = 0;

    for (let i = 0; i < Math.min(lines.length, 50); i += 1) if (PGA_FIELD.test(lines[i].trim())) start = i + 1;
  }

  let from = start;

  while (from < lines.length && (lines[from].trim() === '' || PGA_HEAD_JUNK.test(lines[from].trim()))) from += 1;

  let end = lines.length;

  for (let j = lines.length - 1; j >= Math.max(from, lines.length - 40); j -= 1) if (/This site is full of FREE ebooks/i.test(lines[j])) end = j;

  while (end > from && (lines[end - 1].trim() === '' || PGA_TAIL_JUNK.test(lines[end - 1].trim()))) end -= 1;

  const body = lines.slice(from, end).map((l) => l.replace(/[ \t]+$/, '')).join('\n').replaceAll(/\n{3,}/g, '\n\n').trim();

  return { title, authorLine, body };
}

// ── 每天的次数 + 被拦住以后停手（记在 state 里）──────────────────────────────────

/**
 * @param {object} o
 * @param {string} o.file 记录文件（state/library-fetch-<谁>.json）
 * @param {() => number} [o.nowMs]
 * @param {() => string} [o.dayOf] 北京时间的日期（由调用方按时钟偏差算）
 * @param {{fetch?: number, search?: number}} [o.limits] 每天的次数（测试用；不给就是 FETCH_DAILY_MAX / SEARCH_DAILY_MAX）
 */
export function createFetchGuard({ file, nowMs = () => Date.now(), dayOf = () => new Date(nowMs() + 8 * 3600e3).toISOString().slice(0, 10), limits = null } = {}) {
  const max = { fetch: limits?.fetch ?? FETCH_DAILY_MAX, search: limits?.search ?? SEARCH_DAILY_MAX };

  const load = () => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8'));

 return j && typeof j === 'object' ? j : {}; } catch { return {}; } };

  const save = (j) => { try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify(j)); } catch { /* 记不下就算了 */ } };

  const today = () => { const j = load(); const day = dayOf();

 return j.day === day ? j : { day, fetch: 0, search: 0, blocked: j.blocked || {} }; };

  return {
    /** kind: 'fetch' | 'search'。今天还能不能做。 */
    allow(kind) {
      const j = today();

      return (j[kind] || 0) < (kind === 'fetch' ? max.fetch : max.search);
    },
    note(kind) { const j = today(); j[kind] = (j[kind] || 0) + 1; save(j); },
    /** 今天已经做了几次（2026-10-31 姐姐不设限，回话里带一句今天的数，让她自己掂量）。 */
    count(kind) { return today()[kind] || 0; },
    /** 这个站还要停多久（毫秒），没被拦住返回 0。 */
    blockedLeft(host) { const left = Number(today().blocked?.[host] || 0) - nowMs();

 return Math.max(left, 0); },
    block(host, ms = BLOCK_MS) { const j = today(); j.blocked = { ...j.blocked, [host]: nowMs() + ms }; save(j); }
  };
}

// ── 取书 ──────────────────────────────────────────────────────────────────────

export const HOMELY = {
  down: '那个网站这会儿连不上，过一会儿再试试。',
  blocked: '那个网站这会儿不让取了（要验证，或者请求得太勤），我先停一停，过半个钟头再试。',
  unstable: '那个网站这会儿不太稳，过一会儿再试试。',
  missing: '那个网址上没有这本书，核对一下网址，或者用 book_search 找找。',
  tooBig: '这本书太大了（超过 5MB 的文字），我不收这么大的。',
  tooShort: '这一页上的字太少了，不像是一篇完整的作品。',
  limit: '今天找书找得够多了，明天再接着找吧。'
};
const CHALLENGE = /just a moment|cf-browser-verification|captcha|verify you are human|access denied|are you a robot|人机验证|安全验证|请完成验证/i;

/** 默认的网络请求：raw 的拿字节（澳大利亚古腾堡不是 UTF-8），其余照旧。 */
const defaultFetch = (url, maxChars, opts) => (opts?.raw ? safeFetchRaw(url, maxChars, opts) : safeFetch(url, maxChars, opts));

export function createBookFetcher({
  fetchImpl = defaultFetch, sleepImpl = (ms) => new Promise((r) => setTimeout(r, ms)), nowMs = () => Date.now(),
  minGapMs = MIN_GAP_MS, guard = null, log = () => {}, timeoutMs = 30_000, indexCacheFile = ''
} = {}) {
  const lastAt = new Map();

  async function pace(host) {
    const wait = (lastAt.get(host) || 0) + minGapMs - nowMs();

    if (wait > 0) await sleepImpl(wait);

    lastAt.set(host, nowMs());
  }

  /** 取一个网址。返回 { ok, body } 或 { ok:false, error }（家常话）。被拦住会记下来停手。 */
  async function get(url, { maxChars = BOOK_MAX_BYTES, expectJson = false, raw = false, challenge = false } = {}) {
    const host = new URL(url).hostname;
    const left = guard?.blockedLeft(host) || 0;

    if (left > 0) return { ok: false, error: HOMELY.blocked };

    await pace(host);

    let res;

    try { res = await fetchImpl(url, maxChars, { userAgent: USER_AGENT, timeoutMs, ...(raw ? { raw: true } : {}) }); } catch (error) {
      log(`[library-fetch] ${host} 没取到：${error?.message ?? error}`);

      return { ok: false, error: error?.code === 'TOO_LARGE' ? HOMELY.tooBig : HOMELY.down };
    }

    const status = Number(res?.statusCode) || 0;
    const body = Buffer.isBuffer(res?.buffer) ? decodeBytes(res.buffer) : String(res?.body ?? '');
    // 网页版 / 索引页返回 200 但其实是验证页（很短）的，也算被拦
    const challenged = challenge && status >= 200 && status < 300 && body.length < 20_000 && CHALLENGE.test(body.slice(0, 2000));

    if (status === 403 || status === 429 || status === 401 || challenged || (expectJson && CHALLENGE.test(body.slice(0, 2000)) && !body.trimStart().startsWith('{'))) {
      guard?.block(host);
      log(`[library-fetch] ${host} 拦了（HTTP ${status}），停手半小时`);

      return { ok: false, error: HOMELY.blocked };
    }

    if (status === 404) return { ok: false, error: HOMELY.missing };
    if (status >= 500) return { ok: false, error: HOMELY.unstable };
    if (status < 200 || status >= 300) return { ok: false, error: HOMELY.down };

    return { ok: true, body, truncated: res?.truncated === true };
  }

  async function getJson(url) {
    const r = await get(url, { maxChars: BOOK_MAX_BYTES, expectJson: true });

    if (!r.ok) return r;
    if (r.truncated) return { ok: false, error: HOMELY.tooBig };

    try { return { ok: true, json: JSON.parse(r.body) }; } catch { return { ok: false, error: HOMELY.unstable }; }
  }

  // ── 找 ──
  async function searchWikisource(query) {
    const q = new URLSearchParams({ action: 'query', list: 'search', srsearch: query, srnamespace: '0', srlimit: String(SEARCH_LIMIT), srprop: 'wordcount', format: 'json', formatversion: '2' });
    const r = await getJson(`https://zh.wikisource.org/w/api.php?${q}`);

    if (!r.ok) return r;

    const rows = Array.isArray(r.json?.query?.search) ? r.json.query.search : [];

    return {
      ok: true,
      items: rows.slice(0, SEARCH_LIMIT).map((x) => ({
        site: 'wikisource', title: oneLine(x.title, 80), chars: Number(x.wordcount) || 0,
        url: wikisourceUrl(x.title)
      })).filter((x) => x.title)
    };
  }

  async function searchGutenberg(query) {
    const r = await get(`https://www.gutenberg.org/ebooks/search.opds/?${new URLSearchParams({ query })}`, { maxChars: 400_000 });

    if (!r.ok) return r;

    const items = [];

    for (const em of r.body.matchAll(/<entry>([\s\S]*?)<\/entry>/g)) {
      const e = em[1];
      const id = /\/ebooks\/(\d{1,7})(?:\.opds|["'<\s])/.exec(e)?.[1] || /urn:gutenberg:(\d{1,7})/.exec(e)?.[1];
      const title = /<title[^>]*>([\s\S]*?)<\/title>/.exec(e)?.[1];

      if (!id || !title) continue;

      const author = /<content[^>]*>([\s\S]*?)<\/content>/.exec(e)?.[1] || /<name>([\s\S]*?)<\/name>/.exec(e)?.[1] || '';

      items.push({ site: 'gutenberg', title: oneLine(decodeEntities(title), 80), author: oneLine(decodeEntities(author), 60), url: `https://www.gutenberg.org/ebooks/${id}` });

      if (items.length >= SEARCH_LIMIT) break;
    }

    return { ok: true, items };
  }

  // ── 澳大利亚古腾堡：索引（缓存一天，存在 indexCacheFile 里，新起的进程也不用重拉）──
  let pgaMem = null;
  const pgaYear = () => bjParts(nowMs()).y; // nowMs 是本机钟（2026-11-06：原来是太平洋年份，北京元旦后十几小时还是去年）
  const pgaFresh = (j) => Boolean(j) && Array.isArray(j.authors) && nowMs() - j.at >= 0 && nowMs() - j.at < DAY_MS;
  const pgaReadCache = () => {
    if (!indexCacheFile) return null;

    try { const j = JSON.parse(fs.readFileSync(indexCacheFile, 'utf8')); return j && Number.isFinite(j.at) && Array.isArray(j.authors) ? j : null; } catch { return null; }
  };
  const pgaWriteCache = (j) => {
    if (!indexCacheFile) return;

    try { fs.mkdirSync(path.dirname(indexCacheFile), { recursive: true }); fs.writeFileSync(indexCacheFile, JSON.stringify(j)); } catch { /* 记不下就算了 */ }
  };
  const pgaNumbers = new WeakMap();
  const pgaByNumber = (index) => {
    if (!pgaNumbers.has(index)) {
      const m = new Map();

      for (const a of index.authors) for (const b of a.books) if (!m.has(b.n)) m.set(b.n, { author: a, book: b });

      pgaNumbers.set(index, m);
    }

    return pgaNumbers.get(index);
  };

  /** 取（或读缓存的）作者索引。拉新的失败了、手上有过期的缓存就先用着。返回 { ok, index } 或 { ok:false, error }。 */
  async function loadPgaIndex() {
    if (pgaFresh(pgaMem)) return { ok: true, index: pgaMem };

    const disk = pgaReadCache();

    if (pgaFresh(disk)) { pgaMem = disk; return { ok: true, index: disk }; }

    const stale = pgaMem || disk;
    const fallback = (error) => (stale ? { ok: true, index: stale, stale: true } : { ok: false, error });
    const authors = [];

    for (const page of PGA_INDEX_PAGES) {
      const r = await get(`https://gutenberg.net.au/${page}`, { maxChars: PGA_INDEX_MAX_BYTES, raw: true, challenge: true });

      if (!r.ok) return fallback(r.error);
      if (r.truncated) return fallback(HOMELY.tooBig);

      authors.push(...parsePgaIndex(r.body));
    }

    if (authors.length === 0) return fallback(HOMELY.unstable); // 一本都解析不出来：多半是那个站改版了

    const index = { at: nowMs(), authors };

    pgaMem = index;
    pgaWriteCache(index);

    return { ok: true, index };
  }

  /** 在作者 / 书名索引里找（每个词都要出现在「作者 + 书名」里）；只返回作者卒年能过中国公版口径的书。 */
  async function searchGutenbergAu(query) {
    const loaded = await loadPgaIndex();

    if (!loaded.ok) return loaded;

    const toks = normSearch(query).split(' ').filter(Boolean);

    if (toks.length === 0) return { ok: true, items: [] };

    const phrase = toks.join(' ');
    const year = pgaYear();
    const hits = [];

    for (const a of loaded.index.authors) {
      if (!judgeChinaPd(Number.isInteger(a.died) ? { died: a.died } : null, year).ok) continue;

      const an = normSearch(a.name);

      for (const b of a.books) {
        const bn = normSearch(b.t);
        const hay = `${an} ${bn}`;

        if (!toks.every((t) => hay.includes(t))) continue;

        hits.push({ score: (bn.includes(phrase) ? 4 : 0) + (an.includes(phrase) ? 2 : 0) + toks.filter((t) => bn.includes(t)).length, a, b });
      }
    }

    hits.sort((x, y) => y.score - x.score);

    return {
      ok: true,
      items: hits.slice(0, SEARCH_LIMIT).map(({ a, b }) => ({
        site: 'gutenberg-au', title: oneLine(b.t, 80), author: oneLine(`${a.name}（${a.born ?? '?'}–${a.died}）`, 60), url: `https://gutenberg.net.au/${b.u}`
      }))
    };
  }

  async function fetchGutenbergAu(p) {
    const r = await get(p.url, { maxChars: BOOK_MAX_BYTES, raw: true, challenge: true });

    if (!r.ok) return r;
    if (r.truncated) return { ok: false, error: HOMELY.tooBig };

    const plain = p.kind === 'txt'
      ? r.body.replaceAll('\r\n', '\n')
      : htmlToPlainText(/<body[^>]*>([\s\S]*)/i.exec(r.body)?.[1] ?? r.body); // 网页版先去掉 <head>（里面的 <title> 不是正文）

    if (!/Project Gutenberg (?:of )?Australia/i.test(plain.slice(0, 3000))) return { ok: false, error: '这一页看起来不是澳大利亚古腾堡的书页，我不收。' };

    const { title, authorLine, body } = cleanPgaText(plain);
    let life = parseLifeYears(authorLine); // 书页头上的「Author: 名字 (生年-卒年)」
    let indexName = '';

    if (!life) { // 文本版的页头没有生卒年：查它的作者索引页（缓存一天）；还是没有就拒
      const loaded = await loadPgaIndex();

      if (!loaded.ok) return loaded;

      const hit = pgaByNumber(loaded.index).get(p.id);

      if (hit && Number.isInteger(hit.author.died)) { life = { born: hit.author.born, died: hit.author.died }; indexName = hit.author.name; }
    }

    const verdict = judgeChinaPd(life, pgaYear());

    if (!verdict.ok) return verdict;
    if (Buffer.byteLength(body, 'utf8') > BOOK_MAX_BYTES) return { ok: false, error: HOMELY.tooBig };
    if (body.length < BOOK_MIN_CHARS) return { ok: false, error: HOMELY.tooShort };

    const author = oneLine(authorLine.replaceAll(/\([^)]*\)/g, '').trim() || indexName, 60);
    const bookTitle = oneLine(title, 80);
    const years = Number.isInteger(life.born) ? `${life.born}–${life.died}` : `${life.died} 年去世`;
    const text = `${bookTitle}\n${author}（${years}）\n（来源：Project Gutenberg Australia；${verdict.note.replace(/；文本取自 Project Gutenberg Australia$/, '')}。）\n\n${body}`;

    return { ok: true, site: p.site, title: bookTitle, author, text, rights: verdict.rights, licenseNote: verdict.note, sourceUrl: p.url };
  }

  /** site: all | wikisource | gutenberg | gutenberg-au。返回 { ok, items:[{site,title,author?,chars?,url}], notes:[别的站没成的话] }。 */
  async function search({ query, site = 'all' } = {}) {
    const q = oneLine(query, 80);

    if (!q) return { ok: false, error: '写一下想找什么书（书名或作者）。' };

    const want = FETCH_SITES.filter((s) => site === 'all' || s.id === site);

    if (want.length === 0) return { ok: false, error: 'site 只能是 all、wikisource（维基文库）、gutenberg（古腾堡）或 gutenberg-au（澳大利亚古腾堡）。' };

    const items = [];
    const notes = [];

    for (const s of want) {
      const searchers = { wikisource: searchWikisource, gutenberg: searchGutenberg, 'gutenberg-au': searchGutenbergAu };
      const r = await searchers[s.id](q);

      if (r.ok) items.push(...r.items);
      else notes.push(`${s.label}：${r.error}`);
    }

    return { ok: items.length > 0 || notes.length === 0, items, notes };
  }

  // ── 取 ──
  async function fetchWikisource(p) {
    const q = new URLSearchParams({ action: 'parse', page: p.title, prop: 'text|categories|templates|displaytitle', redirects: '1', disableeditsection: '1', disabletoc: '1', format: 'json', formatversion: '2' });
    const r = await getJson(`https://zh.wikisource.org/w/api.php?${q}`);

    if (!r.ok) return r;
    if (r.json?.error) return { ok: false, error: r.json.error.code === 'missingtitle' ? HOMELY.missing : HOMELY.unstable };

    const parsed = r.json?.parse;
    const html = String(parsed?.text ?? '');

    if (!parsed || !html) return { ok: false, error: HOMELY.missing };

    const categories = (parsed.categories || []).map((c) => c.category ?? c['*'] ?? '');
    const templates = (parsed.templates || []).map((t) => t.title ?? t['*'] ?? '');
    const pageTitle = String(parsed.title ?? p.title);
    const text = htmlToPlainText(html);
    // 版权提示常放在页顶的提示框里（正文转换时会被当成「不属于正文」丢掉），所以版权判断用没丢之前的页面文字
    const verdict = judgeWikisource({ title: pageTitle, categories, templates, text: decodeEntities(html.replaceAll(/<[^>]*>/g, ' ')).replaceAll(/\s+/g, ' ').trim() });

    if (!verdict.ok) return verdict;
    if (/class="(?:[^"]*\s)?warningLicenseContainer(?:\s[^"]*)?"/.test(html)) // 只看标签上的 class（样式表里也会出现这个名字）
      return { ok: false, error: '这一页的许可框是带警告的（维基文库在提醒版权有问题），不是确认的公版，我不收。' };
    if (Buffer.byteLength(text, 'utf8') > BOOK_MAX_BYTES) return { ok: false, error: HOMELY.tooBig };

    const links = (html.match(/<a\s/g) || []).length;

    if (text.length < 400 && links >= 5) return { ok: false, error: '这像是一个目录页（只有一串链接），请挑里面具体的一篇，用它自己的网址或 book_search 找。' };
    if (text.length < BOOK_MIN_CHARS) return { ok: false, error: HOMELY.tooShort };

    const author = /href="\/wiki\/(?:Author|作者):([^"#?]+)"/.exec(html)?.[1];
    let a = '';

    if (author) try { a = decodeURIComponent(author).replaceAll('_', ' '); } catch { a = author; }

    const shortTitle = pageTitle.includes('/') ? pageTitle.slice(pageTitle.lastIndexOf('/') + 1) : pageTitle;

    return {
      ok: true, site: p.site, title: oneLine(shortTitle, 80), author: oneLine(a, 60), text,
      rights: verdict.rights, licenseNote: verdict.note, sourceUrl: wikisourceUrl(pageTitle)
    };
  }

  async function fetchGutenberg(p) {
    const r = await get(`https://www.gutenberg.org/cache/epub/${p.id}/pg${p.id}.txt`, { maxChars: BOOK_MAX_BYTES });

    if (!r.ok) return r;
    if (r.truncated) return { ok: false, error: HOMELY.tooBig };

    const raw = r.body.replace(/^\uFEFF/, '').replaceAll('\r\n', '\n');
    const start = /^\*\*\* ?START OF (?:THE|THIS) PROJECT GUTENBERG[^\n]*\n/im.exec(raw);

    if (!start) return { ok: false, error: '这个文件里没有古腾堡的标准公版声明，我不收。' };

    const head = raw.slice(0, start.index);

    if (/\b(?:this|the) (?:e-?book|etext|work) is (?:still )?(?:under )?copyright(?:ed)?\b/i.test(head)) return { ok: false, error: '古腾堡在这本书的说明里写着它有版权，不是公版，我不收。' };

    const afterStart = raw.slice(start.index + start[0].length);
    const end = /^\*\*\* ?END OF (?:THE|THIS) PROJECT GUTENBERG[^\n]*/im.exec(afterStart);
    const text = (end ? afterStart.slice(0, end.index) : afterStart).replaceAll(/\n{3,}/g, '\n\n').trim();

    if (Buffer.byteLength(text, 'utf8') > BOOK_MAX_BYTES) return { ok: false, error: HOMELY.tooBig };
    if (text.length < BOOK_MIN_CHARS) return { ok: false, error: HOMELY.tooShort };

    const title = /^Title:[ \t]*(.+)$/im.exec(head)?.[1] || '';
    const author = /^Author:[ \t]*(.+)$/im.exec(head)?.[1] || '';

    return {
      ok: true, site: p.site, title: oneLine(title, 80), author: oneLine(author, 60), text, rights: 'public-domain',
      licenseNote: '古腾堡计划按公版收录（在美国属于公有领域；在别的国家是否公版请自己留意）', sourceUrl: `https://www.gutenberg.org/ebooks/${p.id}`
    };
  }

  /** 按网址取一本书。返回 { ok, site, title, author, text, rights, licenseNote, sourceUrl } 或 { ok:false, error }。 */
  async function fetchBook({ url } = {}) {
    const p = parseBookUrl(url);

    if (!p.ok) return p;

    if (p.site.id === 'wikisource') return fetchWikisource(p);

    return p.site.id === 'gutenberg-au' ? fetchGutenbergAu(p) : fetchGutenberg(p);
  }

  return { search, fetchBook, parseBookUrl, blockedLeft: (host) => guard?.blockedLeft(host) || 0 };
}
