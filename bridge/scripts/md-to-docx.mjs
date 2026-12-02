// Markdown → .docx 最小转换器（零依赖，只用 Node 自带的 zlib / fs）。
//
// 用法：node scripts/md-to-docx.mjs 输入.md 输出.docx [--no-title]
//   默认把第一个一级标题（# ）当作文档题目（Title 样式），其余 # / ## / ### 对应 Heading 1-3；
//   --no-title 时第一个 # 也按 Heading 1 处理。
//
// 也可以当库用：import { mdToDocx } from './md-to-docx.mjs'; const buf = mdToDocx(mdText, { title: true });
//
// 支持的 Markdown：
//   标题 #～###（####～###### 并入 Heading 3）；段落（连续行合并，中文之间不加空格）；
//   **加粗**、*斜体*、~~删除线~~、`行内代码`、^上角标^（如 ^[1]^、^[2-4]^）、<sup>…</sup>、<sub>…</sub>、<br>、[文字](链接)；
//   无序列表（- * +）与有序列表（1. 或 1)），按缩进分三级，编号照原文写出（不依赖 Word 自动编号，读 docx 文字时编号还在）；
//   表格（| 分隔 + |---| 分隔行，支持 :--: 对齐；带边框，首行加粗并在跨页时重复）；
//   ``` 围栏代码块（等宽字体、浅灰底、单倍行距）；> 引用；--- 分隔线；
//   以「[数字] 」开头的段落按参考文献格式排（悬挂缩进）。
// 不支持：缩进式代码块（缩进内容按列表续行处理）、图片、脚注、HTML 块、Word 自动编号。
//
// 版式：A4；正文宋体 / Times New Roman 小四（12pt）、1.5 倍行距、首行缩进 2 字；
//   标题黑体（一级三号、二级四号、三级小四）；表格、引用、参考文献五号；页脚居中页码。

import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { pathToFileURL } from 'node:url';

// ── zip（deflate 压缩，自算 CRC32）────────────────────────────────────────────

const CRC_TABLE = (() => {
  const t = new Uint32Array(256);

  for (let n = 0; n < 256; n += 1) {
    let c = n;

    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xed_b8_83_20 ^ (c >>> 1) : c >>> 1;

    t[n] = c >>> 0;
  }

  return t;
})();

export function crc32(buf) {
  let c = 0xff_ff_ff_ff;

  for (let i = 0; i < buf.length; i += 1) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);

  return (c ^ 0xff_ff_ff_ff) >>> 0;
}

function dosDateTime(d = new Date()) {
  const time = (d.getHours() << 11) | (d.getMinutes() << 5) | Math.floor(d.getSeconds() / 2);
  const date = ((d.getFullYear() - 1980) << 9) | ((d.getMonth() + 1) << 5) | d.getDate();

  return { time, date };
}

/** files: [{ name, data(Buffer|string) }] → zip Buffer。小于 64 字节的条目不压缩。 */
export function buildZip(files, { now = new Date() } = {}) {
  const { time, date } = dosDateTime(now);
  const locals = [];
  const centrals = [];
  let offset = 0;

  for (const f of files) {
    const name = Buffer.from(f.name, 'utf8');
    const raw = Buffer.isBuffer(f.data) ? f.data : Buffer.from(String(f.data), 'utf8');
    const deflated = raw.length >= 64 ? zlib.deflateRawSync(raw, { level: 9 }) : null;
    const useDeflate = deflated && deflated.length < raw.length;
    const body = useDeflate ? deflated : raw;
    const method = useDeflate ? 8 : 0;
    const crc = crc32(raw);

    const lh = Buffer.alloc(30);
    lh.writeUInt32LE(0x04_03_4b_50, 0);
    lh.writeUInt16LE(20, 4); // version needed
    lh.writeUInt16LE(0x08_00, 6); // UTF-8 名字
    lh.writeUInt16LE(method, 8);
    lh.writeUInt16LE(time, 10);
    lh.writeUInt16LE(date, 12);
    lh.writeUInt32LE(crc, 14);
    lh.writeUInt32LE(body.length, 18);
    lh.writeUInt32LE(raw.length, 22);
    lh.writeUInt16LE(name.length, 26);
    lh.writeUInt16LE(0, 28);
    locals.push(lh, name, body);

    const ch = Buffer.alloc(46);
    ch.writeUInt32LE(0x02_01_4b_50, 0);
    ch.writeUInt16LE(20, 4); // version made by
    ch.writeUInt16LE(20, 6); // version needed
    ch.writeUInt16LE(0x08_00, 8);
    ch.writeUInt16LE(method, 10);
    ch.writeUInt16LE(time, 12);
    ch.writeUInt16LE(date, 14);
    ch.writeUInt32LE(crc, 16);
    ch.writeUInt32LE(body.length, 20);
    ch.writeUInt32LE(raw.length, 24);
    ch.writeUInt16LE(name.length, 28);
    // extra / comment / disk / attrs 都是 0
    ch.writeUInt32LE(offset, 42);
    centrals.push(ch, name);

    offset += lh.length + name.length + body.length;
  }

  const central = Buffer.concat(centrals);
  const eocd = Buffer.alloc(22);
  eocd.writeUInt32LE(0x06_05_4b_50, 0);
  eocd.writeUInt16LE(files.length, 8);
  eocd.writeUInt16LE(files.length, 10);
  eocd.writeUInt32LE(central.length, 12);
  eocd.writeUInt32LE(offset, 16);

  return Buffer.concat([...locals, central, eocd]);
}

// ── XML 小工具 ─────────────────────────────────────────────────────────────

// 去掉 XML 1.0 不允许的控制字符，再转义
export function xmlEscape(s) {
  return String(s)
    // eslint-disable-next-line no-control-regex -- 故意去掉 XML 1.0 不允许的控制字符
    .replaceAll(/[\u0000-\u0008\v\f\u000E-\u001F￾￿]/g, '')
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;');
}

// ── 版式常量（单位：twip，1pt = 20 twip；字号单位：半磅）──────────────────────

const PAGE = { w: 11_906, h: 16_838, top: 1440, bottom: 1440, left: 1800, right: 1800, header: 851, footer: 992 };
const TEXT_WIDTH = PAGE.w - PAGE.left - PAGE.right;
const FONT = { latin: 'Times New Roman', song: '宋体', hei: '黑体', mono: 'Consolas' };
const LIST_STEP = 420; // 每级列表缩进（约 2 个五号字）
const BULLETS = ['•', '◦', '▪'];

// ── 行内解析：文本 → runs [{ text, b, i, strike, code, sup, sub, br }] ───────────

const INLINE_ESCAPABLE = '\\`*_{}[]()#+-.!|~^<>';

export function parseInline(text, fmt = {}) {
  const runs = [];
  let buf = '';
  const flush = () => { if (buf) { runs.push({ ...fmt, text: buf }); buf = ''; } };

  let i = 0;

  while (i < text.length) {
    const ch = text[i];
    const rest = text.slice(i);

    // 反斜杠转义
    if (ch === '\\' && i + 1 < text.length && INLINE_ESCAPABLE.includes(text[i + 1])) { buf += text[i + 1]; i += 2; continue; }

    // 行内代码
    if (ch === '`') {
      const ticks = /^`+/.exec(rest)[0];
      const end = text.indexOf(ticks, i + ticks.length);

      if (end > 0) {
        flush();
        let code = text.slice(i + ticks.length, end);

        if (/^ .* $/.test(code)) code = code.slice(1, -1);

        runs.push({ ...fmt, text: code, code: true });
        i = end + ticks.length;
        continue;
      }
    }

    // HTML 小标签
    const tag = /^<(sup|sub)>([\s\S]*?)<\/\1>/i.exec(rest);

    if (tag) { flush(); runs.push(...parseInline(tag[2], { ...fmt, [tag[1].toLowerCase()]: true })); i += tag[0].length; continue; }

    const br = /^<br\s*\/?>/i.exec(rest);

    if (br) { flush(); runs.push({ ...fmt, text: '', br: true }); i += br[0].length; continue; }

    // **加粗**（不支持 __加粗__ / _斜体_，免得把 snake_case 标识符当格式）
    if (rest.startsWith('**')) {
      const end = text.indexOf('**', i + 2);

      if (end > i + 2) { flush(); runs.push(...parseInline(text.slice(i + 2, end), { ...fmt, b: true })); i = end + 2; continue; }
    }

    // ~~删除线~~
    if (rest.startsWith('~~')) {
      const end = text.indexOf('~~', i + 2);

      if (end > i + 2) { flush(); runs.push(...parseInline(text.slice(i + 2, end), { ...fmt, strike: true })); i = end + 2; continue; }
    }

    // ^上角标^（中间不许有空白）
    if (ch === '^') {
      const m = /^\^([^\s^]+)\^/.exec(rest);

      if (m) { flush(); runs.push(...parseInline(m[1], { ...fmt, sup: true })); i += m[0].length; continue; }
    }

    // *斜体*（左边不跟空白，右边不在空白后）
    if (ch === '*' && text[i + 1] && !/\s|\*/.test(text[i + 1])) {
      const m = /^\*([^*\s](?:[^*]*[^*\s])?)\*/.exec(rest);

      if (m) { flush(); runs.push(...parseInline(m[1], { ...fmt, i: true })); i += m[0].length; continue; }
    }

    // [文字](链接) → 文字（链接）；文字和链接一样时只写一次
    if (ch === '[') {
      const m = /^\[([^\]]+)\]\(([^)\s]+)\)/.exec(rest);

      if (m) {
        flush();
        runs.push(...parseInline(m[1], fmt));

        if (m[2] !== m[1]) runs.push({ ...fmt, text: `（${m[2]}）` });

        i += m[0].length;
        continue;
      }
    }

    buf += ch;
    i += 1;
  }

  flush();

  return runs;
}

function runXml(r, base = {}) {
  const props = [];
  const f = { ...base, ...r };

  if (f.code || f.mono) props.push(`<w:rFonts w:ascii="${FONT.mono}" w:hAnsi="${FONT.mono}" w:cs="${FONT.mono}" w:eastAsia="${FONT.song}"/>`);
  else if (f.hei) props.push(`<w:rFonts w:eastAsia="${FONT.hei}"/>`);
  if (f.b) props.push('<w:b/><w:bCs/>');
  if (f.i) props.push('<w:i/><w:iCs/>');
  if (f.strike) props.push('<w:strike/>');
  if (f.code && !f.mono) props.push('<w:shd w:val="clear" w:color="auto" w:fill="EFEFEF"/>');
  if (f.sz) props.push(`<w:sz w:val="${f.sz}"/><w:szCs w:val="${f.sz}"/>`);
  if (f.sup) props.push('<w:vertAlign w:val="superscript"/>');
  else if (f.sub) props.push('<w:vertAlign w:val="subscript"/>');

  const rPr = props.length > 0 ? `<w:rPr>${props.join('')}</w:rPr>` : '';

  if (r.br) return `<w:r>${rPr}<w:br/></w:r>`;
  if (r.tab) return `<w:r>${rPr}<w:tab/></w:r>`;

  // 文字里的制表符拆成 <w:tab/>
  return String(r.text).split('\t').map((part, k) =>
    (k ? `<w:r>${rPr}<w:tab/></w:r>` : '') + (part ? `<w:r>${rPr}<w:t xml:space="preserve">${xmlEscape(part)}</w:t></w:r>` : '')).join('');
}

function paraXml({ style, runs, pPr = '', base }) {
  const ps = `${style ? `<w:pStyle w:val="${style}"/>` : ''}${pPr}`;

  return `<w:p>${ps ? `<w:pPr>${ps}</w:pPr>` : ''}${runs.map((r) => runXml(r, base)).join('')}</w:p>`;
}

// ── 块级解析 ───────────────────────────────────────────────────────────────

/** 标题文字：去掉首尾空白和结尾的一串 #（ATX 闭合写法）；不用回溯型正则 */
function headingText(s) {
  const t = s.trim();
  const stripped = t.replace(/#+$/, '');

  return stripped !== t && (stripped === '' || /\s$/.test(stripped)) ? stripped.trim() : t;
}

/** 表格分隔行的一格 → 对齐方式 */
function alignOf(c) {
  if (c.startsWith(':') && c.endsWith(':')) return 'center';

  return c.endsWith(':') ? 'right' : 'left';
}

const RE = {
  heading: /^(#{1,6})\s(.*)$/, // 结尾的 # 由 headingText() 去掉
  fence: /^(\s*)(`{3,}|~{3,})(.*)$/,
  hr: /^\s{0,3}([-*_])(\s*\1){2,}\s*$/,
  list: /^(\s*)([-*+]|\d{1,9}[.)])\s+(.*)$/,
  quote: /^\s{0,3}>\s?(.*)$/,
  tableRow: /^\s*\|.*\|\s*$/,
  tableSep: /^\s*(?:\|\s*)?:?-{2,}:?\s*(\|\s*:?-{2,}:?\s*)*\|?\s*$/,
  bib: /^\[\d+\]\s/,
};

const isCjk = (c) => /[⺀-鿿豈-﫿＀-￯]/.test(c || '');
function joinLines(lines) {
  let out = '';

  for (const raw of lines) {
    const l = raw.trim();

    if (!l) continue;
    if (!out) { out = l; continue; }

    out += isCjk(out.at(-1)) || isCjk(l[0]) ? l : ` ${l}`;
  }

  return out;
}

function splitRow(line) {
  let s = line.trim();

  if (s.startsWith('|')) s = s.slice(1);
  if (s.endsWith('|') && !s.endsWith(String.raw`\|`)) s = s.slice(0, -1);

  const cells = [];
  let cur = '';
  let inCode = false;

  for (let i = 0; i < s.length; i += 1) {
    const c = s[i];

    if (c === '\\' && s[i + 1] === '|') { cur += '|'; i += 1; continue; }

    if (c === '`') inCode = !inCode;
    if (c === '|' && !inCode) { cells.push(cur.trim()); cur = ''; continue; }

    cur += c;
  }

  cells.push(cur.trim());

  return cells;
}

const listLevel = (indent) => Math.min(2, Math.ceil(indent / 4));

/** Markdown 文本 → 块数组 */
export function parseBlocks(md) {
  const lines = String(md).replace(/^\uFEFF/, '').replaceAll(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let para = null; // { lines, indent }
  let lastList = null; // 最近一个列表项（用来接续行）
  let blankSince = true;
  const endPara = () => { if (para) { blocks.push({ type: 'para', text: joinLines(para.lines), indent: para.indent }); para = null; } };

  for (let i = 0; i < lines.length; i += 1) {
    const line = lines[i];

    if (!line.trim()) { endPara(); blankSince = true; continue; }

    let m = RE.fence.exec(line);

    if (m) {
      endPara();
      const fence = m[2];
      const indent = m[1].length;
      const body = [];
      i += 1;

      while (i < lines.length && !lines[i].trim().startsWith(fence)) {
        body.push(lines[i].slice(Math.min(indent, lines[i].length - lines[i].trimStart().length)));
        i += 1;
      }

      blocks.push({ type: 'code', lang: m[3].trim(), lines: body });
      lastList = null; blankSince = false;
      continue;
    }

    m = RE.heading.exec(line);

    if (m) { endPara(); blocks.push({ type: 'heading', level: m[1].length, text: headingText(m[2]) }); lastList = null; blankSince = false; continue; }

    if (RE.tableRow.test(line) && i + 1 < lines.length && RE.tableSep.test(lines[i + 1])) {
      endPara();
      const head = splitRow(line);
      const align = splitRow(lines[i + 1]).map((c) => alignOf(c));
      const rows = [];
      i += 2;

      while (i < lines.length && RE.tableRow.test(lines[i])) { rows.push(splitRow(lines[i])); i += 1; }

      i -= 1;
      blocks.push({ type: 'table', head, align, rows, indent: line.length - line.trimStart().length });
      blankSince = false;
      continue;
    }

    if (RE.hr.test(line) && !(para && /^\s*-+\s*$/.test(line))) { endPara(); blocks.push({ type: 'hr' }); lastList = null; blankSince = false; continue; }

    m = RE.quote.exec(line);

    if (m) {
      endPara();
      const prev = blocks.at(-1);

      if (prev && prev.type === 'quote' && !blankSince) prev.lines.push(m[1]);
      else blocks.push({ type: 'quote', lines: [m[1]] });

      lastList = null; blankSince = false;
      continue;
    }

    m = RE.list.exec(line);

    if (m) {
      endPara();
      const ordered = /\d/.test(m[2]);
      lastList = { type: 'item', ordered, marker: ordered ? m[2].replace(')', '.') : null, level: listLevel(m[1].length), lines: [m[3]] };
      blocks.push(lastList);
      blankSince = false;
      continue;
    }

    // 普通文字行
    const indent = line.length - line.trimStart().length;

    if (lastList && !blankSince && !para) { lastList.lines.push(line); continue; } // 列表项的接续行

    if (!para) {
      // 列表后面空一行再缩进写的文字 = 列表项里的续段；不缩进的就是新段落，列表到此结束
      if (indent >= 2 && lastList) para = { lines: [], indent: Math.max(1, listLevel(indent)) };
      else { para = { lines: [], indent: 0 }; lastList = null; }
    }

    para.lines.push(line);
    blankSince = false;
  }

  endPara();

  for (const b of blocks) if (b.type === 'item') b.text = joinLines(b.lines);

  return blocks;
}

// ── 块 → document.xml ──────────────────────────────────────────────────────

function tableXml(b) {
  const ncol = Math.max(b.head.length, ...b.rows.map((r) => r.length));
  const pad = (r) => [...r, ...Array.from({length: Math.max(0, ncol - r.length)}).fill('')].slice(0, ncol);
  const all = [pad(b.head), ...b.rows.map(pad)];
  // 列宽按内容长度分配（中文按 2 计），每列 4～40 之间
  const w = (s) => [...String(s)].reduce((n, c) => n + (isCjk(c) ? 2 : 1), 0);
  const weights = Array.from({ length: ncol }, (_, c) => Math.min(40, Math.max(4, ...all.map((r) => w(r[c])))));
  const total = weights.reduce((a, x) => a + x, 0);
  const indent = b.indent >= 2 ? LIST_STEP * listLevel(b.indent) : 0;
  const width = TEXT_WIDTH - indent;
  const cols = weights.map((x) => Math.floor((width * x) / total));
  const border = (side) => `<w:${side} w:val="single" w:sz="4" w:space="0" w:color="000000"/>`;
  const borders = `<w:tblBorders>${['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map(border).join('')}</w:tblBorders>`;
  const tblPr = `<w:tblPr><w:tblStyle w:val="TableGrid"/><w:tblW w:w="${width}" w:type="dxa"/>${indent ? `<w:tblInd w:w="${indent}" w:type="dxa"/>` : ''}${borders}<w:tblLayout w:type="fixed"/><w:tblCellMar><w:left w:w="85" w:type="dxa"/><w:right w:w="85" w:type="dxa"/></w:tblCellMar><w:tblLook w:val="04A0" w:firstRow="1" w:lastRow="0" w:firstColumn="0" w:lastColumn="0" w:noHBand="0" w:noVBand="1"/></w:tblPr>`;
  const grid = `<w:tblGrid>${cols.map((c) => `<w:gridCol w:w="${c}"/>`).join('')}</w:tblGrid>`;
  const rowXml = (cells, header) => {
    const trPr = header ? '<w:trPr><w:tblHeader/><w:cantSplit/></w:trPr>' : '<w:trPr><w:cantSplit/></w:trPr>';
    const tcs = cells.map((cell, c) => {
      const shd = header ? '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/>' : '';
      const jc = b.align[c] && b.align[c] !== 'left' ? `<w:jc w:val="${b.align[c]}"/>` : '';
      const runs = parseInline(cell);

      return `<w:tc><w:tcPr><w:tcW w:w="${cols[c]}" w:type="dxa"/>${shd}<w:vAlign w:val="center"/></w:tcPr>${paraXml({ style: 'TableText', runs: runs.length > 0 ? runs : [], pPr: header ? '<w:jc w:val="center"/>' : jc, base: header ? { b: true } : {} })}</w:tc>`;
    }).join('');

    return `<w:tr>${trPr}${tcs}</w:tr>`;
  };

  return `<w:tbl>${tblPr}${grid}${rowXml(all[0], true)}${all.slice(1).map((r) => rowXml(r, false)).join('')}</w:tbl>`
    + '<w:p><w:pPr><w:pStyle w:val="TableAfter"/></w:pPr></w:p>'; // 表后留一个小空段，避免两张表粘连
}

export function blocksToBody(blocks, { title = true } = {}) {
  const out = [];
  let titleUsed = !title;

  for (const b of blocks) {
    switch (b.type) {
      case 'heading': {
        if (b.level === 1 && !titleUsed) { titleUsed = true; out.push(paraXml({ style: 'Title', runs: parseInline(b.text) })); break; }

        titleUsed = true;
        out.push(paraXml({ style: `Heading${Math.min(3, b.level)}`, runs: parseInline(b.text) }));
        break;
      }

      case 'para': {
        if (RE.bib.test(b.text)) { out.push(paraXml({ style: 'Bibliography', runs: parseInline(b.text) })); break; }

        const pPr = b.indent ? `<w:ind w:left="${LIST_STEP * b.indent}" w:firstLine="0"/>` : '';
        out.push(paraXml({ style: b.indent ? 'ListContinue' : 'BodyText', runs: parseInline(b.text), pPr }));
        break;
      }

      case 'item': {
        const left = LIST_STEP * (b.level + 1);
        const marker = b.ordered ? b.marker : BULLETS[b.level];
        const pPr = `<w:tabs><w:tab w:val="left" w:pos="${left}"/></w:tabs><w:ind w:left="${left}" w:hanging="${LIST_STEP}"/>`;
        out.push(paraXml({ style: 'ListParagraph', runs: [{ text: marker }, { tab: true }, ...parseInline(b.text)], pPr }));
        break;
      }

      case 'quote': {
        out.push(paraXml({ style: 'Quote', runs: b.lines.flatMap((l, k) => (k ? [{ br: true, text: '' }] : []).concat(parseInline(l))) }));
        break;
      }

      case 'code': {
        for (const l of b.lines.length > 0 ? b.lines : ['']) out.push(paraXml({ style: 'CodeBlock', runs: l ? [{ text: l }] : [] }));

        break;
      }

      case 'table': {
        out.push(tableXml(b));
        break;
      }

      case 'hr': {
        out.push('<w:p><w:pPr><w:pStyle w:val="Rule"/></w:pPr></w:p>');
        break;
      }

      default: {
        break;
      }
    }
  }

  return out.join('\n');
}

// ── 包里的各个部件 ─────────────────────────────────────────────────────────

const NS_W = 'xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships"';
const XML_HEAD = '<?xml version="1.0" encoding="UTF-8" standalone="yes"?>\n';

function documentXml(body) {
  const sect = `<w:sectPr><w:footerReference w:type="default" r:id="rIdFooter1"/><w:pgSz w:w="${PAGE.w}" w:h="${PAGE.h}"/><w:pgMar w:top="${PAGE.top}" w:right="${PAGE.right}" w:bottom="${PAGE.bottom}" w:left="${PAGE.left}" w:header="${PAGE.header}" w:footer="${PAGE.footer}" w:gutter="0"/><w:cols w:space="425"/><w:docGrid w:linePitch="312"/></w:sectPr>`;

  return `${XML_HEAD}<w:document ${NS_W}><w:body>\n${body}\n${sect}</w:body></w:document>`;
}

function stylesXml() {
  const fonts = (east) => `<w:rFonts w:ascii="${FONT.latin}" w:hAnsi="${FONT.latin}" w:cs="${FONT.latin}" w:eastAsia="${east}"/>`;
  const pstyle = (id, name, { basedOn = 'Normal', next, pPr = '', rPr = '', extra = '' } = {}) =>
    `<w:style w:type="paragraph" w:customStyle="${/^(?:Normal|Title|Heading\d|Quote|ListParagraph|Bibliography|Footer|BodyText|ListContinue)$/.test(id) ? 0 : 1}" w:styleId="${id}"><w:name w:val="${name}"/>${basedOn ? `<w:basedOn w:val="${basedOn}"/>` : ''}${next ? `<w:next w:val="${next}"/>` : ''}${extra}<w:qFormat/>${pPr ? `<w:pPr>${pPr}</w:pPr>` : ''}${rPr ? `<w:rPr>${rPr}</w:rPr>` : ''}</w:style>`;
  const heading = (n, sz, before, after) => pstyle(`Heading${n}`, `heading ${n}`, {
    next: 'BodyText',
    pPr: `<w:keepNext/><w:keepLines/><w:spacing w:before="${before}" w:after="${after}" w:line="360" w:lineRule="auto"/><w:jc w:val="left"/><w:outlineLvl w:val="${n - 1}"/>`,
    rPr: `${fonts(FONT.hei)}<w:b/><w:bCs/><w:sz w:val="${sz}"/><w:szCs w:val="${sz}"/>`,
  });

  return `${XML_HEAD}<w:styles ${NS_W}>
<w:docDefaults><w:rPrDefault><w:rPr>${fonts(FONT.song)}<w:sz w:val="24"/><w:szCs w:val="24"/><w:lang w:val="en-US" w:eastAsia="zh-CN" w:bidi="ar-SA"/></w:rPr></w:rPrDefault><w:pPrDefault><w:pPr><w:spacing w:after="0" w:line="360" w:lineRule="auto"/><w:jc w:val="both"/></w:pPr></w:pPrDefault></w:docDefaults>
<w:style w:type="paragraph" w:default="1" w:styleId="Normal"><w:name w:val="Normal"/><w:qFormat/><w:pPr><w:widowControl w:val="0"/></w:pPr></w:style>
<w:style w:type="character" w:default="1" w:styleId="DefaultParagraphFont"><w:name w:val="Default Paragraph Font"/><w:uiPriority w:val="1"/><w:semiHidden/></w:style>
${pstyle('BodyText', 'Body Text', { pPr: '<w:ind w:firstLineChars="200" w:firstLine="480"/>' })}
${pstyle('Title', 'Title', { next: 'BodyText', pPr: '<w:keepNext/><w:spacing w:before="240" w:after="360" w:line="360" w:lineRule="auto"/><w:jc w:val="center"/><w:outlineLvl w:val="0"/>', rPr: `${fonts(FONT.hei)}<w:b/><w:bCs/><w:sz w:val="36"/><w:szCs w:val="36"/>` })}
${heading(1, 32, 360, 240)}
${heading(2, 28, 240, 120)}
${heading(3, 24, 180, 60)}
${pstyle('ListParagraph', 'List Paragraph', { pPr: '<w:ind w:left="420" w:hanging="420"/>' })}
${pstyle('ListContinue', 'List Continue', { pPr: '<w:ind w:left="420"/>' })}
${pstyle('Quote', 'Quote', { next: 'BodyText', pPr: '<w:pBdr><w:left w:val="single" w:sz="18" w:space="8" w:color="BFBFBF"/></w:pBdr><w:spacing w:before="60" w:after="60" w:line="300" w:lineRule="auto"/><w:ind w:left="300" w:right="200"/>', rPr: '<w:color w:val="404040"/><w:sz w:val="21"/><w:szCs w:val="21"/>' })}
${pstyle('CodeBlock', 'Code Block', { pPr: '<w:shd w:val="clear" w:color="auto" w:fill="F2F2F2"/><w:spacing w:line="240" w:lineRule="auto"/><w:ind w:left="200" w:right="200"/><w:jc w:val="left"/><w:contextualSpacing/>', rPr: `<w:rFonts w:ascii="${FONT.mono}" w:hAnsi="${FONT.mono}" w:cs="${FONT.mono}" w:eastAsia="${FONT.song}"/><w:sz w:val="20"/><w:szCs w:val="20"/>` })}
${pstyle('TableText', 'Table Text', { pPr: '<w:spacing w:before="20" w:after="20" w:line="260" w:lineRule="auto"/><w:jc w:val="left"/>', rPr: '<w:sz w:val="21"/><w:szCs w:val="21"/>' })}
${pstyle('TableAfter', 'Table After', { pPr: '<w:spacing w:line="240" w:lineRule="auto"/>', rPr: '<w:sz w:val="12"/><w:szCs w:val="12"/>' })}
${pstyle('Bibliography', 'Bibliography', { pPr: '<w:spacing w:after="60" w:line="300" w:lineRule="auto"/><w:ind w:left="560" w:hanging="560"/><w:jc w:val="left"/>', rPr: '<w:sz w:val="21"/><w:szCs w:val="21"/>' })}
${pstyle('Rule', 'Horizontal Rule', { pPr: '<w:pBdr><w:bottom w:val="single" w:sz="4" w:space="1" w:color="A6A6A6"/></w:pBdr><w:spacing w:before="60" w:after="120" w:line="240" w:lineRule="auto"/>', rPr: '<w:sz w:val="8"/><w:szCs w:val="8"/>' })}
${pstyle('Footer', 'footer', { pPr: '<w:tabs><w:tab w:val="center" w:pos="4153"/><w:tab w:val="right" w:pos="8306"/></w:tabs><w:jc w:val="center"/><w:spacing w:line="240" w:lineRule="auto"/>', rPr: '<w:sz w:val="18"/><w:szCs w:val="18"/>' })}
<w:style w:type="table" w:default="1" w:styleId="TableNormal"><w:name w:val="Normal Table"/><w:semiHidden/><w:tblPr><w:tblInd w:w="0" w:type="dxa"/><w:tblCellMar><w:top w:w="0" w:type="dxa"/><w:left w:w="108" w:type="dxa"/><w:bottom w:w="0" w:type="dxa"/><w:right w:w="108" w:type="dxa"/></w:tblCellMar></w:tblPr></w:style>
<w:style w:type="table" w:styleId="TableGrid"><w:name w:val="Table Grid"/><w:basedOn w:val="TableNormal"/><w:tblPr><w:tblBorders><w:top w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:left w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:bottom w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:right w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideH w:val="single" w:sz="4" w:space="0" w:color="auto"/><w:insideV w:val="single" w:sz="4" w:space="0" w:color="auto"/></w:tblBorders></w:tblPr></w:style>
</w:styles>`;
}

const SETTINGS_XML = `${XML_HEAD}<w:settings ${NS_W}><w:defaultTabStop w:val="420"/><w:characterSpacingControl w:val="compressPunctuation"/><w:compat><w:compatSetting w:name="compatibilityMode" w:uri="http://schemas.microsoft.com/office/word" w:val="15"/></w:compat></w:settings>`;

const FOOTER_XML = `${XML_HEAD}<w:ftr ${NS_W}><w:p><w:pPr><w:pStyle w:val="Footer"/></w:pPr><w:r><w:fldChar w:fldCharType="begin"/></w:r><w:r><w:instrText xml:space="preserve"> PAGE </w:instrText></w:r><w:r><w:fldChar w:fldCharType="separate"/></w:r><w:r><w:t>1</w:t></w:r><w:r><w:fldChar w:fldCharType="end"/></w:r></w:p></w:ftr>`;

const CONTENT_TYPES = `${XML_HEAD}<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">
<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>
<Default Extension="xml" ContentType="application/xml"/>
<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/>
<Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/>
<Override PartName="/word/settings.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.settings+xml"/>
<Override PartName="/word/footer1.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.footer+xml"/>
<Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/>
<Override PartName="/docProps/app.xml" ContentType="application/vnd.openxmlformats-officedocument.extended-properties+xml"/>
</Types>`;

const ROOT_RELS = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/>
<Relationship Id="rId2" Type="http://schemas.openxmlformats.org/package/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/>
<Relationship Id="rId3" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/extended-properties" Target="docProps/app.xml"/>
</Relationships>`;

const DOC_RELS = `${XML_HEAD}<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">
<Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>
<Relationship Id="rIdSettings" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/settings" Target="settings.xml"/>
<Relationship Id="rIdFooter1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/footer" Target="footer1.xml"/>
</Relationships>`;

// 元数据只写题目和时间，不写作者 / 账号 / 机器名
function coreXml(title, now) {
  const iso = now.toISOString().replace(/\.\d+Z$/, 'Z');

  return `${XML_HEAD}<cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/" xmlns:dcterms="http://purl.org/dc/terms/" xmlns:xsi="http://www.w3.org/2001/XMLSchema-instance"><dc:title>${xmlEscape(title)}</dc:title><dcterms:created xsi:type="dcterms:W3CDTF">${iso}</dcterms:created><dcterms:modified xsi:type="dcterms:W3CDTF">${iso}</dcterms:modified></cp:coreProperties>`;
}

const APP_XML = `${XML_HEAD}<Properties xmlns="http://schemas.openxmlformats.org/officeDocument/2006/extended-properties"><Application>md-to-docx.mjs</Application></Properties>`;

/** Markdown 文本 → .docx Buffer */
export function mdToDocx(md, { title = true, now = new Date() } = {}) {
  const blocks = parseBlocks(md);
  const firstH1 = blocks.find((b) => b.type === 'heading' && b.level === 1);
  const docTitle = firstH1 ? parseInline(firstH1.text).map((r) => r.text || '').join('') : '';
  const body = blocksToBody(blocks, { title });

  return buildZip([
    { name: '[Content_Types].xml', data: CONTENT_TYPES },
    { name: '_rels/.rels', data: ROOT_RELS },
    { name: 'docProps/core.xml', data: coreXml(docTitle, now) },
    { name: 'docProps/app.xml', data: APP_XML },
    { name: 'word/document.xml', data: documentXml(body) },
    { name: 'word/styles.xml', data: stylesXml() },
    { name: 'word/settings.xml', data: SETTINGS_XML },
    { name: 'word/footer1.xml', data: FOOTER_XML },
    { name: 'word/_rels/document.xml.rels', data: DOC_RELS },
  ], { now });
}

// ── 命令行 ─────────────────────────────────────────────────────────────────

if (process.argv[1] && import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href) {
  const args = process.argv.slice(2);
  const files = args.filter((a) => !a.startsWith('--'));

  if (files.length !== 2) {
    console.error('用法：node scripts/md-to-docx.mjs 输入.md 输出.docx [--no-title]');
    process.exit(2);
  }

  const [src, dst] = files;
  const buf = mdToDocx(fs.readFileSync(src, 'utf8'), { title: !args.includes('--no-title') });
  fs.writeFileSync(dst, buf);
  console.log(`已生成 ${dst}（${buf.length} 字节）`);
}
