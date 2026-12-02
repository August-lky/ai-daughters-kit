// QQ 里的文件（2026-10-31 老大：群里发了个 .md 的论文大纲，她们只看得到「[文件]」读不了 —— 给她们「下载文件、读文件」的权限）。
//
// 两个人同名同参数的两个工具，共用这里的逻辑：
//   qq_read_file   给一条消息的 messageId（或者群文件的 fileId），取出文件 → 拿下载地址 → 下载 → 存进她自己的收件夹 → 把字给她看
//   qq_group_files 列群文件根目录（和文件夹），找以前传过的文件，再用 qq_read_file 按 fileId 打开
// 小鲸鱼：src/mcp-snowluma-safe.js → 桥接 /api/socialV2/read-file、/api/socialV2/group-files（令牌、白名单在桥接验）→ 这里，call 是桥接的 bot.call
// 姐姐：  sister/qq-mcp.mjs → 这里，call 是她自己那个号的 OneBot call
//
// 用到的 OneBot 动作（SnowLuma 实现见 E:\SnowLuma\index.mjs）：
//   get_msg                  { message_id } → 消息段里的 file 段：{ file_id, name, size, url, file_hash }（群文件段没有 busid，默认 102）
//   get_group_file_url       { group_id, file_id, busid? } → { url }
//   get_private_file_url     { user_id, file_id, file_hash } → { url }（私聊文件要 file_hash）
//   get_group_root_files     { group_id } → { files: [{ file_id, file_name, busid, file_size, upload_time, uploader, uploader_name }], folders: [{ folder_id, folder_name, total_file_count, ... }] }
//   get_group_files_by_folder { group_id, folder_id } → 同上
// 下载一律走 src/safe-fetch.js（内网防护、重定向逐跳校验、限量读取），单个文件最多 20MB。
//
// 收件夹：她自己脑子里的「收件/」（小鲸鱼 家/小鲸鱼/脑子/收件/，姐姐 sister/home/脑子/收件/，路径从 brains.js 取）。
//   · 记忆检索（brain/index.py）、脑子快照（brain-guard）、私人备份（backup-her）都不收这个文件夹——别人发来的文件不是她的记忆；
//   · 同名不覆盖（加「 (2)」）；同一个文件（fileId 一样）再读直接用存好的，不重新下载（翻页 offset 就靠这个）；
//   · 超过 200 个或总大小超过 500MB，最旧的挪进项目的回收站目录 state/memory-recycle/收件/<谁>/（30 天后自动清）。
// 工具说明、返回的话只给她们看：大白话，不提运维的事。
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { safeFetchRaw } from './safe-fetch.js';
import { viewImage } from './image-view.js';
import { realMs } from './bj-time.js'; // 2026-11-06

export const FILE_LIMITS = Object.freeze({
  maxBytes: 20 * 1024 * 1024,      // 单个文件
  pageChars: 20_000,                // 一次给多少字
  inboxMaxFiles: 200,
  inboxMaxBytes: 500 * 1024 * 1024,
  trashDays: 30,
  downloadTimeoutMs: 90_000,
  zipEntryMaxBytes: 64 * 1024 * 1024 // docx 里 document.xml 解压后的上限（防压缩炸弹）
});

export const INBOX_DIR_NAME = '收件';
const INDEX_FILE = '.收件记录.json';
const INDEX_MAX = 1000;

// ── 两个工具的说明（两人共用；小鲸鱼那边另有 key / token 两个参数，是桥接要的）────────────────
export const READ_FILE_TOOL = Object.freeze({
  name: 'qq_read_file',
  description: '打开别人在 QQ 里发的文件（消息里写着「[文件：…]」的那种）：下载下来，存进你自己的收件夹（脑子/收件/），再把里面的字给你看。' +
    '能读出字的：.md .txt .csv .json .log .yaml .srt 这类纯文本（中文编码会自己认）和 Word 文档（.docx）；图片会直接给你看；.pdf 和别的类型先存下来，告诉你存在哪。' +
    '一次最多给 2 万字左右，没读完会告诉你下一段从哪开始，带上 offset 接着读就行（同一个文件不会重新下载）。' +
    '单个文件最大 20MB；能直接运行的程序和压缩包（exe、bat、ps1、msi、zip、rar、7z 这些）不下载。' +
    '找文件两种方法选一个：messageId 填那条带文件的消息；或者 fileId 填 qq_group_files 列出来的群文件编号（再带上 groupId 说是哪个群）。',
  params: Object.freeze({
    messageId: '带文件的那条消息的消息号',
    fileId: '群文件的编号（qq_group_files 列出来的 fileId）；用 messageId 找的话不用填',
    offset: '从第几个字开始读（上一次读到没完时会告诉你），不填就是从头读'
  })
});

export const GROUP_FILES_TOOL = Object.freeze({
  name: 'qq_group_files',
  description: '看一个群的群文件：列出群里传过的文件（名字、大小、谁传的、什么时候传的、fileId）和文件夹。' +
    '想看某个文件夹里面有什么，把它的 folderId 带上再看一次。找到想看的文件，用 qq_read_file 带上 fileId 打开。',
  params: Object.freeze({
    folderId: '文件夹的编号（上一次列出来的 folderId）；不填就是看最外面一层'
  })
});

// ── 文件类型 ────────────────────────────────────────────────────────────────
const TEXT_EXTS = new Set(['md', 'markdown', 'txt', 'text', 'csv', 'tsv', 'json', 'jsonl', 'log', 'yaml', 'yml', 'srt', 'vtt', 'lrc', 'ass', 'ssa', 'ini', 'toml', 'xml', 'html', 'htm']);
const IMAGE_EXTS = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp']);
// 能直接运行的、脚本、快捷方式、安装包，和压缩包：一律不下载
const BLOCKED_EXTS = new Set([
  'exe', 'com', 'scr', 'pif', 'cpl', 'dll', 'sys', 'drv', 'ocx', 'msi', 'msix', 'msp', 'appx', 'appxbundle', 'apk', 'xapk', 'ipa', 'deb', 'rpm', 'jar', 'app',
  'bat', 'cmd', 'ps1', 'psm1', 'psd1', 'vbs', 'vbe', 'js', 'jse', 'wsf', 'wsh', 'hta', 'lnk', 'url', 'reg', 'inf', 'scf', 'sh', 'command', 'py', 'pyw', 'msc', 'gadget',
  'zip', 'rar', '7z', 'tar', 'gz', 'tgz', 'bz2', 'tbz', 'xz', 'txz', 'zst', 'lz', 'lzma', 'lzh', 'arj', 'cab', 'iso', 'img', 'vhd', 'vhdx', 'dmg', 'wim', 'z', '001'
]);

/** 扩展名（小写，不带点）。 */
export function extOf(name) {
  const m = /\.([A-Z0-9]{1,12})$/i.exec(String(name || ''));

  return m ? m[1].toLowerCase() : '';
}

/** 'text' | 'docx' | 'pdf' | 'image' | 'blocked' | 'other' */
export function classifyFile(name) {
  const ext = extOf(name);

  if (BLOCKED_EXTS.has(ext)) return 'blocked';
  if (TEXT_EXTS.has(ext)) return 'text';
  if (ext === 'docx') return 'docx';
  if (ext === 'pdf') return 'pdf';
  if (IMAGE_EXTS.has(ext)) return 'image';

  return 'other';
}

const BLOCKED_REASON = (name) => `「${name}」是能直接运行的程序或者压缩包，这种文件不下载（里面可能藏着会在电脑上乱跑的东西，压缩包也看不到里面装了什么）。想知道里面是什么，可以请对方把内容直接发出来，或者存成 .txt / .md 再发。`;

/** 下载下来的字节其实是程序 / 压缩包（改了扩展名的也算）：返回一句原因，没问题返回 ''。docx 本身就是 zip，放过。 */
export function sniffDangerous(buf, kind) {
  if (!buf || buf.length < 4) return '';

  const b = buf;

  if (b[0] === 0x4d && b[1] === 0x5a) return '这个文件其实是个程序（exe 一类），不留';
  if (b[0] === 0x7f && b[1] === 0x45 && b[2] === 0x4c && b[3] === 0x46) return '这个文件其实是个程序，不留';
  if (b[0] === 0x50 && b[1] === 0x4b && kind !== 'docx' && kind !== 'other') return '这个文件其实是个压缩包，不留';
  if (b.toString('latin1', 0, 4) === 'Rar!') return '这个文件其实是个压缩包，不留';
  if (b[0] === 0x37 && b[1] === 0x7a && b[2] === 0xbc && b[3] === 0xaf) return '这个文件其实是个压缩包，不留';

  return '';
}

// ── 文件名 ──────────────────────────────────────────────────────────────────
const RESERVED_WIN = /^(con|prn|aux|nul|com\d|lpt\d)(\..*)?$/i;

/** 文件名清洗：只留最后一段名字；不许 ..、盘符、绝对路径、控制字符和 Windows 不认的字符；太长截短（保留扩展名）。 */
export function sanitizeFileName(raw, fallback = '文件') {
  let s = String(raw ?? '');
  s = s.split(/[\\/]/).pop() || '';
  s = s.replaceAll(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u202A-\u202E\u2066-\u2069\uFEFF]/g, '');
  s = s.replaceAll(/[<>:"|?*]/g, '_');
  s = s.replaceAll(/\.{2,}/g, '.');
  s = s.replaceAll(/^[\s.]+|[\s.]+$/g, '');

  if (!s) s = fallback;
  if (RESERVED_WIN.test(s)) s = `_${s}`;

  const ext = extOf(s);
  const MAX = 120;

  if ([...s].length > MAX) {
    const tail = ext ? `.${ext}` : '';
    const stem = [...s.slice(0, s.length - tail.length)].slice(0, MAX - tail.length).join('');
    s = `${stem}${tail}`;
  }

  return s;
}

/** dir 里不重名的文件名：重名就加「 (2)」「 (3)」…（扩展名前面）。 */
export function uniqueName(dir, name) {
  if (!fs.existsSync(path.join(dir, name))) return name;

  const ext = extOf(name);
  const stem = ext ? name.slice(0, -(ext.length + 1)) : name;

  for (let i = 2; i < 10_000; i += 1) {
    const n = `${stem} (${i})${ext ? `.${ext}` : ''}`;

    if (!fs.existsSync(path.join(dir, n))) return n;
  }

  return `${stem}-${Date.now()}${ext ? `.${ext}` : ''}`;
}

// ── 读出字 ──────────────────────────────────────────────────────────────────

/** 纯文本字节 → 字：认 BOM（UTF-8 / UTF-16），否则先按 UTF-8 严格解，解不通按 GBK（GB18030）。返回 { text, encoding } 或 { text:'', binary:true }。 */
export function decodeText(buf) {
  if (!buf || buf.length === 0) return { text: '', encoding: 'utf-8' };
  if (buf[0] === 0xef && buf[1] === 0xbb && buf[2] === 0xbf) return { text: buf.subarray(3).toString('utf8'), encoding: 'utf-8' };
  if (buf[0] === 0xff && buf[1] === 0xfe) return { text: new TextDecoder('utf-16le').decode(buf.subarray(2)), encoding: 'utf-16' };
  if (buf[0] === 0xfe && buf[1] === 0xff) {
    const body = Buffer.from(buf.subarray(2));

    for (let i = 0; i + 1 < body.length; i += 2) { const t = body[i]; body[i] = body[i + 1]; body[i + 1] = t; }

    return { text: new TextDecoder('utf-16le').decode(body), encoding: 'utf-16' };
  }

  // NUL 多的不是文字文件
  const probe = buf.subarray(0, Math.min(buf.length, 8192));
  let nul = 0;

  for (const c of probe) if (c === 0) nul += 1;

  if (nul > probe.length / 100 + 1) return { text: '', encoding: '', binary: true };

  try {
    return { text: new TextDecoder('utf-8', { fatal: true }).decode(buf), encoding: 'utf-8' };
  } catch { /* 不是 UTF-8 */ }

  return { text: new TextDecoder('gb18030').decode(buf), encoding: 'gbk' };
}

/**
 * 最小的 zip 读取（只为 docx：找中央目录，取一个条目；支持「不压缩」和 deflate）。
 * 解压有上限（maxBytes），超了抛错；找不到条目返回 null。
 */
export function readZipEntry(buf, entryName, { maxBytes = FILE_LIMITS.zipEntryMaxBytes } = {}) {
  if (!Buffer.isBuffer(buf) || buf.length < 22) throw new Error('不是有效的 zip');

  let eocd = -1;

  for (let i = buf.length - 22; i >= Math.max(0, buf.length - 22 - 65_535); i -= 1) {
    if (buf.readUInt32LE(i) === 0x06_05_4b_50) { eocd = i; break; }
  }

  if (eocd < 0) throw new Error('不是有效的 zip');

  const count = buf.readUInt16LE(eocd + 10);
  let p = buf.readUInt32LE(eocd + 16);

  for (let n = 0; n < count && p + 46 <= buf.length; n += 1) {
    if (buf.readUInt32LE(p) !== 0x02_01_4b_50) break;

    const method = buf.readUInt16LE(p + 10);
    const compSize = buf.readUInt32LE(p + 20);
    const size = buf.readUInt32LE(p + 24);
    const nameLen = buf.readUInt16LE(p + 28);
    const extraLen = buf.readUInt16LE(p + 30);
    const commentLen = buf.readUInt16LE(p + 32);
    const localOff = buf.readUInt32LE(p + 42);
    const name = buf.toString('utf8', p + 46, p + 46 + nameLen);
    p += 46 + nameLen + extraLen + commentLen;

    if (name !== entryName) continue;
    if (size > maxBytes) throw new Error('文档里的内容太大了');
    if (localOff + 30 > buf.length || buf.readUInt32LE(localOff) !== 0x04_03_4b_50) throw new Error('zip 结构坏了');

    const start = localOff + 30 + buf.readUInt16LE(localOff + 26) + buf.readUInt16LE(localOff + 28);
    const data = buf.subarray(start, start + compSize);

    if (method === 0) return Buffer.from(data);
    if (method === 8) return zlib.inflateRawSync(data, { maxOutputLength: maxBytes });

    throw new Error(`不认识的压缩方式（${method}）`);
  }

  return null;
}

const XML_ENTITIES = { lt: '<', gt: '>', amp: '&', quot: '"', apos: "'" };
function decodeXmlEntities(s) {
  return String(s).replaceAll(/&(#x[0-9a-f]+|#\d+|[a-z]+);/gi, (m, e) => {
    if (e[0] === '#') {
      const code = e[1] === 'x' || e[1] === 'X' ? Number.parseInt(e.slice(2), 16) : Number.parseInt(e.slice(1), 10);

      return Number.isFinite(code) && code > 0 && code <= 0x10_ff_ff ? String.fromCodePoint(code) : '';
    }

    return XML_ENTITIES[e.toLowerCase()] ?? m;
  });
}

/** docx（word/document.xml）→ 段落文字，一段一行；表格每格一段。 */
export function docxText(buf) {
  const xml = readZipEntry(buf, 'word/document.xml');

  if (!xml) throw new Error('这个 Word 文档里找不到正文');

  const s = xml.toString('utf8');
  const out = [];
  const re = /<w:t(?:\s[^>]*)?>([^<]*)<\/w:t>|<w:tab\/>|<w:(?:br|cr)(?:\s[^>]*)?\/>|<\/w:p>/g;
  let m;

  while ((m = re.exec(s))) {
    if (m[1] !== undefined) out.push(decodeXmlEntities(m[1]));
    else if (m[0] === '<w:tab/>') out.push('\t');
    else if (m[0] === '</w:p>') out.push('\n');
    else out.push('\n');
  }

  return out.join('').replaceAll(/\n{3,}/g, '\n\n').trim();
}

/** 从 offset 起取一页（默认 2 万字）；尽量停在换行处。 */
export function pageOf(text, offset = 0, pageChars = FILE_LIMITS.pageChars) {
  const total = text.length;
  let start = Math.max(0, Math.floor(Number(offset) || 0));

  if (start > total) start = total;
  if (start > 0 && start < total && /[\uDC00-\uDFFF]/.test(text[start])) start -= 1; // 别从一个字的半截开始

  let end = Math.min(total, start + pageChars);

  if (end < total) {
    const nl = text.lastIndexOf('\n', end);

    if (nl > start + pageChars - 1500) end = nl + 1;
    else if (/[\uD800-\uDBFF]/.test(text[end - 1])) end -= 1;
  }

  return { text: text.slice(start, end), start, end, total, more: end < total };
}

// ── 收件夹 ──────────────────────────────────────────────────────────────────

/** 一个人的收件夹（brains.js 的 brainOf(...) 结果）。 */
export const inboxDirOf = (brain) => path.join(brain.dir, INBOX_DIR_NAME);

function readIndex(dir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dir, INDEX_FILE), 'utf8'));

    return j && typeof j === 'object' && !Array.isArray(j) ? j : {};
  } catch { return {}; }
}

function writeIndex(dir, idx) {
  const entries = Object.entries(idx).sort((a, b) => (b[1]?.at || 0) - (a[1]?.at || 0)).slice(0, INDEX_MAX);
  const file = path.join(dir, INDEX_FILE);
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(entries), null, 1));
  fs.renameSync(tmp, file);
}

function bjStamp(ms) {
  const d = new Date(realMs(ms) + 8 * 3600e3).toISOString(); // ms 是本机钟，扣偏差（2026-11-06）

  return `${d.slice(0, 10).replaceAll('-', '')}-${d.slice(11, 19).replaceAll(':', '')}`;
}

function moveFile(src, dst) {
  try { fs.renameSync(src, dst); } catch {
    fs.copyFileSync(src, dst);
    fs.unlinkSync(src);
  }
}

/**
 * 收件夹超过 maxFiles 个或 maxBytes 总大小：最旧的（按修改时间）挪进 trashDir（文件名前加北京时间），keep 里的不动。
 * 顺带把 trashDir 里超过 trashDays 天的真删掉。返回 { moved: [名字], purged: 数量 }。
 */
export function pruneInbox({ inboxDir, trashDir, maxFiles = FILE_LIMITS.inboxMaxFiles, maxBytes = FILE_LIMITS.inboxMaxBytes, trashDays = FILE_LIMITS.trashDays, keep = [], now = Date.now() } = {}) {
  const moved = [];
  let purged = 0;
  let list = [];

  try {
    list = fs.readdirSync(inboxDir, { withFileTypes: true })
      .filter((e) => e.isFile() && !e.name.startsWith('.') && !e.name.endsWith('.tmp'))
      .map((e) => { const st = fs.statSync(path.join(inboxDir, e.name));

 return { name: e.name, size: st.size, mtime: st.mtimeMs }; })
      .sort((a, b) => a.mtime - b.mtime);
  } catch { list = []; }

  let total = list.reduce((s, x) => s + x.size, 0);
  let count = list.length;
  const keepSet = new Set(keep);

  for (const x of list) {
    if (count <= maxFiles && total <= maxBytes) break;
    if (keepSet.has(x.name)) continue;
    if (!trashDir) break;

    try {
      fs.mkdirSync(trashDir, { recursive: true });
      const dst = path.join(trashDir, uniqueName(trashDir, `${bjStamp(now)}-${x.name}`));
      moveFile(path.join(inboxDir, x.name), dst);
      const t = new Date(now);

      try { fs.utimesSync(dst, t, t); } catch { /* 改不了时间就按原来的算 */ }

      moved.push(x.name);
      count -= 1;
      total -= x.size;
    } catch { /* 挪不动就留着，下次再挪 */ }
  }

  if (moved.length > 0) {
    const idx = readIndex(inboxDir);

    for (const [k, v] of Object.entries(idx)) if (moved.includes(v?.file)) delete idx[k];

    try { writeIndex(inboxDir, idx); } catch { /* 记录写不下不要紧 */ }
  }

  if (trashDir) {
    try {
      for (const e of fs.readdirSync(trashDir, { withFileTypes: true })) {
        if (!e.isFile()) continue;

        const f = path.join(trashDir, e.name);

        if (now - fs.statSync(f).mtimeMs > trashDays * 24 * 3600e3) { try { fs.unlinkSync(f); purged += 1; } catch { /* 下次再删 */ } }
      }
    } catch { /* 回收站还没建 */ }
  }

  return { moved, purged };
}

// ── 消息里的文件段 ──────────────────────────────────────────────────────────

/** 消息段 → 文件列表 [{ fileId, name, size, url, fileHash, busid }]。 */
export function fileSegsOf(segments) {
  const out = [];

  for (const s of Array.isArray(segments) ? segments : []) {
    if (s?.type !== 'file') continue;

    const d = s.data || {};
    const fileId = String(d.file_id ?? d.fileId ?? d.id ?? '').trim();
    const name = String(d.name ?? d.file_name ?? d.fileName ?? d.file ?? '').trim();
    const url = String(d.url ?? '').trim();

    if (!fileId && !url) continue;

    out.push({ fileId, name, size: Number(d.file_size ?? d.size ?? d.fileSize) || 0, url, fileHash: String(d.file_hash ?? d.fileHash ?? '').trim(), busid: d.busid ?? null });
  }

  return out;
}

export function humanSize(n) {
  const b = Number(n) || 0;

  if (b < 1024) return `${b}B`;
  if (b < 1024 * 1024) return `${(b / 1024).toFixed(1)}KB`;

  return `${(b / 1024 / 1024).toFixed(1)}MB`;
}

/** 消息里文件段给她看的样子：「[文件：大纲.md 12.3KB，可以用 qq_read_file 打开]」。 */
export function fileSegLabel(d = {}) {
  const name = String(d.name ?? d.file_name ?? d.file ?? '').replaceAll(/[\u0000-\u001F\u007F\]]/g, '').trim().slice(0, 80);
  const size = Number(d.file_size ?? d.size) || 0;

  return `[文件${name ? `：${name}` : ''}${size ? ` ${humanSize(size)}` : ''}，可以用 qq_read_file 打开]`;
}

// ── 主体 ────────────────────────────────────────────────────────────────────

const errOf = (e) => String(e?.message ?? e ?? '').slice(0, 200);
const bjTime = (sec) => {
  const ms = Number(sec) * 1000;

  if (!ms) return '';

  const d = new Date(ms + 8 * 3600e3);

  return `${d.getUTCFullYear()}年${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
};

/**
 * @param {object} o
 * @param {(action: string, params: object) => Promise<any>} o.call OneBot 调用（返回 data，失败抛错）
 * @param {string} o.inboxDir 收件夹
 * @param {string} [o.trashDir] 收件夹满了挪到哪（项目回收站下的 收件/<谁>/）
 * @param {string} [o.homeDir] 她的家目录（返回「存到哪了」时显示相对这里的路径）
 * @param {string|number} [o.selfId] 她自己的 QQ 号（私聊里她自己发的文件，对方是 target_id）
 * @param {Function} [o.fetchRaw] 测试注入：(url, maxBytes, options) => { statusCode, buffer }，默认 safeFetchRaw
 * @param {Function} [o.view] 测试注入：看图（默认 image-view.js 的 viewImage）
 */
export function createQqFiles({ call, inboxDir, trashDir = '', homeDir = '', selfId = null, fetchRaw = safeFetchRaw, view = viewImage, limits = {}, now = () => Date.now(), log = () => {} } = {}) {
  if (typeof call !== 'function') throw new Error('createQqFiles 要 call');
  if (!inboxDir) throw new Error('createQqFiles 要 inboxDir');

  const L = { ...FILE_LIMITS, ...limits };
  const relOf = (file) => {
    if (!homeDir) return file;

    const r = path.relative(homeDir, file);

    return r && !r.startsWith('..') && !path.isAbsolute(r) ? r.split(path.sep).join('/') : file;
  };

  async function folderList(groupId, folderId) {
    const d = folderId
      ? await call('get_group_files_by_folder', { group_id: Number(groupId), folder_id: String(folderId) })
      : await call('get_group_root_files', { group_id: Number(groupId) });

    return { files: Array.isArray(d?.files) ? d.files : [], folders: Array.isArray(d?.folders) ? d.folders : [] };
  }

  /** 按 fileId 在群文件里找名字、大小、busid：先看最外层，再看各个文件夹（最多 20 个）。 */
  async function findGroupFile(groupId, fileId) {
    const pick = (f) => ({ fileId: String(f.file_id), name: String(f.file_name || ''), size: Number(f.file_size) || 0, busid: f.busid ?? null, uploader: String(f.uploader_name || f.uploader || '') });
    const root = await folderList(groupId, '');
    const hit = root.files.find((f) => String(f.file_id) === String(fileId));

    if (hit) return pick(hit);

    for (const folder of root.folders.slice(0, 20)) {
      try {
        const sub = await folderList(groupId, folder.folder_id);
        const h = sub.files.find((f) => String(f.file_id) === String(fileId));

        if (h) return pick(h);
      } catch { /* 这个文件夹打不开就看下一个 */ }
    }

    return null;
  }

  /** 找到文件在哪：{ ok, source } 或 { ok:false, reason }。 */
  async function locate({ messageId, groupId, fileId, expect }) {
    if (messageId != null && String(messageId).trim() !== '') {
      const mid = Number(String(messageId).trim().replace(/^#/, ''));

      if (!Number.isSafeInteger(mid)) return { ok: false, reason: '消息号不对，可以再确认一下' };

      let m = null;

      try { m = await call('get_msg', { message_id: mid }); } catch (error) { return { ok: false, reason: `找不到这条消息（可能太久远了，或者已经撤回了）：${errOf(error)}` }; }

      if (!m) return { ok: false, reason: '找不到这条消息（可能太久远了，或者已经撤回了）' };

      const isGroup = m.message_type === 'group' || (m.message_type !== 'private' && m.group_id != null);

      if (expect) {
        const okWhere = expect.kind === 'group'
          ? isGroup && String(m.group_id) === String(expect.id)
          : !isGroup && [m.user_id, m.target_id, m.sender?.user_id].some((x) => x != null && String(x) === String(expect.id));

        if (!okWhere) return { ok: false, reason: '这条消息不在你现在这个聊天里，找不到' };
      }

      const segs = fileSegsOf(m.message);

      if (segs.length === 0) return { ok: false, reason: '这条消息里没有文件，可以确认一下消息号；群里以前传过的文件可以用 qq_group_files 找' };

      const f = segs[0];
      let peer = m.user_id ?? m.sender?.user_id;

      if (selfId != null && String(peer) === String(selfId) && m.target_id != null) peer = m.target_id;
      if (!isGroup && expect?.kind === 'private') peer = expect.id;

      return { ok: true, source: { ...f, kind: isGroup ? 'group' : 'private', groupId: isGroup ? Number(m.group_id) : null, userId: isGroup ? null : Number(peer), from: m.sender?.card || m.sender?.nickname || '' } };
    }

    if (fileId && groupId) {
      let info = null;

      try { info = await findGroupFile(groupId, fileId); } catch (error) { log(`[qq-files] 群文件列表取不到 ${groupId}: ${errOf(error)}`); }

      return { ok: true, source: { kind: 'group', groupId: Number(groupId), userId: null, fileId: String(fileId), name: info?.name || '', size: info?.size || 0, busid: info?.busid ?? null, url: '', fileHash: '', from: info?.uploader || '' } };
    }

    if (fileId) return { ok: false, reason: '按 fileId 找要说清楚是哪个群（groupId）' };

    return { ok: false, reason: '要给 messageId（带文件的那条消息），或者 fileId（群文件编号）' };
  }

  async function downloadUrl(src) {
    let url = '';

    try {
      if (src.kind === 'group') {
        const params = { group_id: src.groupId, file_id: src.fileId };

        if (src.busid != null && src.busid !== '') params.busid = Number(src.busid);

        url = String((await call('get_group_file_url', params))?.url || '');
      } else if (src.fileId) {
        url = String((await call('get_private_file_url', { user_id: src.userId, file_id: src.fileId, file_hash: src.fileHash || '' }))?.url || '');
      }
    } catch (error) { log(`[qq-files] 取下载地址失败 ${src.kind} ${src.fileId}: ${errOf(error)}`); }

    return url || src.url || '';
  }

  /** 从存好的文件里读出字 / 图。 */
  async function extract(file, kind, offset) {
    const out = {};

    if (kind === 'text' || kind === 'docx') {
      const buf = fs.readFileSync(file);
      let text = '';

      if (kind === 'text') {
        const d = decodeText(buf);

        if (d.binary) return { note: '这个文件看起来不是文字文件，读不出字来' };

        text = d.text;
        out.encoding = d.encoding;
      } else {
        try { text = docxText(buf); } catch (error) { return { note: `这个 Word 文档打不开：${errOf(error)}` }; }
      }

      const pg = pageOf(text.replaceAll(/\r\n?/g, '\n'), offset, L.pageChars);
      Object.assign(out, { text: pg.text, start: pg.start, end: pg.end, total: pg.total, more: pg.more });

      if (!pg.total) out.note = '这个文件是空的';
      else if (!pg.text) out.note = `已经读到头了（一共 ${pg.total} 字）`;

      return out;
    }

    if (kind === 'image') {
      const v = await view(fs.readFileSync(file));

      if (v?.ok) return { image: { data: v.buffer.toString('base64'), mimeType: v.mimeType, note: v.note || '' } };

      return { note: `这张图没法直接给你看：${v?.reason || '格式不认识'}` };
    }

    return {};
  }

  /**
   * 打开一个文件。返回 { ok:true, name, file, rel, size, kind, reused, text?, start, end, total, more, encoding?, image?, note? }
   * 或 { ok:false, reason, blocked? }。不抛错（OneBot / 网络的错都变成 reason）。
   * expect：{ kind, id } 消息必须属于这个会话（小鲸鱼的桥接传；姐姐不传）。
   */
  async function readFile({ messageId = null, groupId = null, fileId = null, offset = 0, expect = null } = {}) {
    try {
      const where = await locate({ messageId, groupId, fileId, expect });

      if (!where.ok) return where;

      const src = where.source;
      fs.mkdirSync(inboxDir, { recursive: true });
      const idx = readIndex(inboxDir);
      const idKey = src.fileId ? `${src.kind}:${src.fileId}` : '';
      const known = idKey ? idx[idKey] : null;

      // 同一个文件存过了：直接用存好的（翻页不重新下载）
      if (known?.file && fs.existsSync(path.join(inboxDir, known.file))) {
        const file = path.join(inboxDir, known.file);
        const kind = classifyFile(known.file);
        const got = await extract(file, kind, offset);

        return { ok: true, name: known.name || known.file, file, rel: relOf(file), size: fs.statSync(file).size, kind, reused: true, ...got };
      }

      const name = sanitizeFileName(src.name, src.kind === 'group' ? '群文件' : '文件');
      const kind = classifyFile(name);

      if (kind === 'blocked') return { ok: false, blocked: true, reason: BLOCKED_REASON(name) };
      if (src.size > L.maxBytes) return { ok: false, reason: `「${name}」有 ${humanSize(src.size)}，太大了（一个文件最多 ${humanSize(L.maxBytes)}），没下载` };

      const url = await downloadUrl(src);

      if (!url) return { ok: false, reason: `「${name}」拿不到下载地址（可能已经过期了），可以请对方再发一次` };

      let got;

      try {
        got = await fetchRaw(url, L.maxBytes, { timeoutMs: L.downloadTimeoutMs });
      } catch (error) {
        if (error?.code === 'TOO_LARGE' || /超过大小限制/.test(errOf(error))) return { ok: false, reason: `「${name}」太大了（一个文件最多 ${humanSize(L.maxBytes)}），没下载完就停了` };

        return { ok: false, reason: `「${name}」没下载下来：${errOf(error)}` };
      }

      if (!got || got.statusCode < 200 || got.statusCode >= 300) return { ok: false, reason: `「${name}」没下载下来（对方服务器回了 ${got?.statusCode ?? '?'}），可能链接过期了，过一会儿再试或者请对方再发一次` };

      const buf = got.buffer || Buffer.alloc(0);

      if (buf.length > L.maxBytes) return { ok: false, reason: `「${name}」太大了（一个文件最多 ${humanSize(L.maxBytes)}）` };

      const danger = sniffDangerous(buf, kind);

      if (danger) return { ok: false, blocked: true, reason: `「${name}」${danger}。` };

      const saveAs = uniqueName(inboxDir, name);
      const file = path.join(inboxDir, saveAs);
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, buf);
      fs.renameSync(tmp, file);

      if (idKey) {
        idx[idKey] = { name, file: saveAs, size: buf.length, at: now(), from: src.kind === 'group' ? `group:${src.groupId}` : `private:${src.userId}` };

        try { writeIndex(inboxDir, idx); } catch (error) { log(`[qq-files] 收件记录写不下：${errOf(error)}`); }
      }

      const pr = pruneInbox({ inboxDir, trashDir, maxFiles: L.inboxMaxFiles, maxBytes: L.inboxMaxBytes, trashDays: L.trashDays, keep: [saveAs], now: now() });

      if (pr.moved.length > 0) log(`[qq-files] 收件夹满了，${pr.moved.length} 个旧文件挪进回收站`);

      const ex = await extract(file, kind, offset);

      return { ok: true, name, file, rel: relOf(file), size: buf.length, kind, reused: false, renamed: saveAs === name ? '' : saveAs, ...ex };
    } catch (error) {
      log(`[qq-files] 打开文件出错：${errOf(error)}`);

      return { ok: false, reason: `没打开：${errOf(error)}` };
    }
  }

  /** 列群文件：{ ok, groupId, folderId, files, folders } 或 { ok:false, reason }。 */
  async function listGroupFiles({ groupId, folderId = '' } = {}) {
    if (!groupId) return { ok: false, reason: '要说是哪个群' };

    try {
      const d = await folderList(groupId, folderId);

      return {
        ok: true, groupId: Number(groupId), folderId: String(folderId || ''),
        files: d.files.map((f) => ({ fileId: String(f.file_id ?? ''), name: String(f.file_name ?? ''), size: Number(f.file_size) || 0, uploadTime: Number(f.upload_time) || 0, uploader: String(f.uploader_name || f.uploader || ''), busid: f.busid ?? null })).filter((f) => f.fileId),
        folders: d.folders.map((f) => ({ folderId: String(f.folder_id ?? ''), name: String(f.folder_name ?? ''), count: Number(f.total_file_count) || 0 })).filter((f) => f.folderId)
      };
    } catch (error) {
      return { ok: false, reason: `群文件打不开：${errOf(error)}` };
    }
  }

  return { readFile, listGroupFiles, inboxDir, trashDir };
}

// ── 给她看的话 ──────────────────────────────────────────────────────────────

/**
 * readFile 的结果 → 给她看的一段话。reader：'whale' | 'sister'（姐姐有自己的 Read，可以提一句）。
 * 返回 { text, image }（image 是 { data, mimeType } 或 null，调用方拼成图片内容）。
 */
export function readFileReport(r, { reader = 'whale' } = {}) {
  if (!r?.ok) return { text: r?.reason || '没打开', image: null, isError: true };

  const lines = [];
  const where = r.rel || r.file;
  lines.push(`文件「${r.name}」（${humanSize(r.size)}）${r.reused ? '之前存过了，这次直接从收件夹里读的' : '已经存好了'}：${where}${r.renamed ? `（收件夹里已经有同名的，这个存成了「${r.renamed}」）` : ''}`);

  switch (r.kind) {
  case 'text': 
  case 'docx': {
    if (r.note) lines.push(r.note);
    if (r.text) {
      lines.push(`下面是第 ${r.start + 1}–${r.end} 字（一共 ${r.total} 字）${r.encoding === 'gbk' ? '，这个文件是 GBK 编码的，已经转好了' : ''}：`, '-----', r.text, '-----', r.more ? `还没完，接着读就用 qq_read_file，别的不变，带上 offset: ${r.end}（不会重新下载）。` : '读完了。');
    }
  
  break;
  }

  case 'image': {
    lines.push(r.image ? `是一张图，在下面${r.image.note ? `（${r.image.note}）` : ''}。想再看一次，再用 qq_read_file 打开它就行${reader === 'sister' ? `，也可以用 Read 打开「${where}」` : ''}。` : (r.note || '这张图没法直接给你看'));
  
  break;
  }

  case 'pdf': {
    lines.push(reader === 'sister' ? `PDF 这边还读不出字，先存下来了；你可以用 Read 打开「${where}」看看。` : 'PDF 现在还读不出里面的字，先存进收件夹了。想知道内容，可以请对方把要紧的部分直接发文字。');
  
  break;
  }

  default: {
    lines.push(`这种文件（.${extOf(r.name) || '没有扩展名'}）现在还读不出里面的字，先存进收件夹了。`);
  }
  }

  return { text: lines.join('\n'), image: r.image ? { data: r.image.data, mimeType: r.image.mimeType } : null, isError: false };
}

/** listGroupFiles 的结果 → 给她看的一段话。 */
export function groupFilesReport(r, { maxFiles = 60 } = {}) {
  if (!r?.ok) return { text: r?.reason || '群文件打不开', isError: true };

  const lines = [`群文件（${r.folderId ? '文件夹里面' : '最外面一层'}）：${r.files.length} 个文件${r.folders.length > 0 ? `，${r.folders.length} 个文件夹` : ''}`];

  if (r.folders.length > 0) {
    lines.push('文件夹：');

    for (const f of r.folders.slice(0, 40)) lines.push(`- 「${f.name}」${f.count ? `，${f.count} 个文件` : ''}　folderId: ${f.folderId}`);
  }

  if (r.files.length > 0) {
    lines.push('文件：');
    const files = [...r.files].sort((a, b) => b.uploadTime - a.uploadTime);

    for (const f of files.slice(0, maxFiles)) {
      const blocked = classifyFile(sanitizeFileName(f.name)) === 'blocked';
      lines.push(`- 「${f.name}」${humanSize(f.size)}${f.uploader ? `，${f.uploader}` : ''}${f.uploadTime ? ` ${bjTime(f.uploadTime)}` : ''}${f.uploader || f.uploadTime ? '传的' : ''}　fileId: ${f.fileId}${blocked ? '（程序或压缩包，不能打开）' : ''}`);
    }

    if (files.length > maxFiles) lines.push(`……还有 ${files.length - maxFiles} 个（只列了最新的 ${maxFiles} 个）`);
  }

  if (r.files.length === 0 && r.folders.length === 0) lines.push('这里是空的。');
  else lines.push('想打开哪个：qq_read_file 带上它的 fileId。');

  return { text: lines.join('\n'), isError: false };
}
