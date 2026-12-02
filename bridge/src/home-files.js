// 小鲸鱼读写「自己家里」的文件（2026-10-30 老大：姐姐能用 Read / Write / Edit / Glob / Grep 管自己家，小鲸鱼也要一样）。
//
// 为什么自己写一套，而不是放开 DSH 自带的 read / write / edit / glob / grep：
//   DSH 自带那几个是不受限的本地工具（能读写整台电脑），在 plugins/qq-agent-presets/qq-tool-restrict.mjs 里是明令禁止的，
//   那条硬边界不动。这里是另一套：名字不同（home_ 开头）、从头到尾只认「家」这一个根目录，挂在 web-search-safe 这个工具服务下
//   （它的前缀 mcp__web-search-safe__ 本来就在执行期白名单里），只在小鲸鱼那个进程里注册（见 homeFilesEnabled）。
//
// 工具（跟姐姐的 Glob / Read / Grep / Write / Edit 一一对应；不做删除，姐姐也没有）：
//   home_list   列文件夹，或按 pattern 找文件（glob）
//   home_read   读文字（offset/limit，单次约 200KB）；png/jpg/gif/webp 直接给她看
//   home_search 在家里搜一段文字
//   home_write  写 / 新建文字文件（单次约 200KB，自动建父文件夹，原子写：先写临时文件再换名）
//   home_edit   精确替换：old_text 必须在文件里正好出现一次
//
// 安全（所有路径都先过这几关，写之前再多几关）：
//   · 只认相对家的路径；绝对路径、盘符、UNC、.. 、冒号（盘符 / 数据流）、Windows 设备名（NUL、CON…）、结尾带点或空格的名字，一律拒绝。
//   · 路径解开真实位置（realpath，会把符号链接和联接点 junction 都解开）后必须还在家里；指到家外面的链接，读写列搜一概不认；
//     列目录和搜索时不顺着任何链接往下走。
//   · 只读名单（只拦写，读照旧）：脑子/.索引/**（检索服务的）、脑子/笔记/工具集.md 和 我是怎么做出来的.md（程序维护的）、
//     聊天记录/**（桥接在写）。再加：.bak 备份、藏起来的点开头的东西、desktop.ini / Thumbs.db、可执行 / 脚本 / 二进制类的后缀。
//     名单同时按「她写的路径」和「解开链接后的真实路径」两边比对，所以从家里别的名字绕过去也写不进。
//   · state/brain-snapshots/<谁>/暂停 在，写和改一律拒绝（妈妈在收拾脑子），读照常。
//   · 防刷屏：一个钟头最多写 / 改 120 次（只是防循环，正常写笔记碰不到）。
//   · 出错一律是家常话，不带路径全名、堆栈、程序词。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { createBrains, brainOf as realBrainOf, PROJECT_ROOT as REAL_ROOT } from './brains.js';
import { bjFormat } from './bj-time.js'; // 2026-11-06

export const MAX_TEXT_BYTES = 200 * 1024;            // 单次读 / 写的文字上限
export const MAX_READ_FILE_BYTES = 16 * 1024 * 1024; // 再大的文件不整个读进来（用 home_search 找）
export const MAX_IMAGE_BYTES = 5 * 1024 * 1024;
export const MAX_WRITES_PER_HOUR = 120;
export const HOME_FILE_TOOLS = Object.freeze(['home_list', 'home_read', 'home_search', 'home_write', 'home_edit']);

const LIST_LIMIT = 300;
const GLOB_LIMIT = 200;
const GLOB_MAX_DEPTH = 12;
const WALK_MAX_FILES = 20_000;
const SEARCH_MAX_FILES = 5000;
const SEARCH_MAX_FILE_BYTES = 2 * 1024 * 1024;
const SEARCH_MAX_TOTAL_BYTES = 64 * 1024 * 1024;
const SEARCH_DEFAULT = 50;
const SEARCH_MAX = 200;
const READ_DEFAULT_LINES = 2000;

const IMAGE_MIME = { '.png': 'image/png', '.jpg': 'image/jpeg', '.jpeg': 'image/jpeg', '.gif': 'image/gif', '.webp': 'image/webp' };
// 不往这些后缀写：可执行 / 脚本 / 快捷方式 / 数据库 / 压缩包 / 图片（home_write 写的是文字，不该把图片内容盖掉）
const NO_WRITE_EXT = new Set([
  '.exe', '.dll', '.bat', '.cmd', '.ps1', '.psm1', '.vbs', '.vbe', '.wsf', '.lnk', '.scr', '.msi', '.com', '.cpl', '.hta', '.reg', '.jar', '.sh',
  '.db', '.sqlite', '.sqlite3', '.zip', '.7z', '.rar', '.gz', '.mp3', '.wav', '.mp4', '.webm', '.mov',
  '.png', '.jpg', '.jpeg', '.gif', '.webp', '.ico', '.bmp'
]);
const SEARCH_SKIP_EXT = new Set([...NO_WRITE_EXT, '.silk', '.m4a', '.flac', '.ogg', '.avif', '.pdf', '.woff', '.woff2', '.ttf']);
const NO_WRITE_NAMES = new Set(['desktop.ini', 'thumbs.db']);
const RESERVED_DEVICE = /^(?:con|prn|aux|nul|com[1-9]|lpt[1-9])(?:\..*)?$/i;

class HomeError extends Error {}
const say = (message) => new HomeError(message);

const MSG = {
  outside: '那个地方不在你家里，我只能帮你管家里面的东西。',
  badName: '这个名字我认不得（家里的路径只能写家里面的相对位置，不要带盘符、冒号、..，也不要用奇怪的符号）。',
  missing: '家里没有这个地方，名字是不是写错了？可以先用 home_list 看看。',
  brokenLink: '那是个指不到东西的快捷方式，用不了。',
  blocked: '路上有个文件挡着，走不通。',
  notText: '这不是文字文件，没法读。',
  isDir: '这是个文件夹，想看里面有什么用 home_list。',
  isFile: '这是个文件，不是文件夹。',
  tooBig: `这个文件太大了，整个读不了（超过 ${MAX_READ_FILE_BYTES / 1024 / 1024} MB）。想找里面的某一段，用 home_search。`,
  paused: '家里这会儿正在收拾，先别动笔，过一会儿再来写。读还是可以的。',
  readonly: '这个地方是别人在照看的（程序自己维护，你只能看不能改），换个地方写吧。',
  hiddenName: '藏起来的东西（点开头的）和备份文件我不替你改，换个名字吧。',
  badKind: '这种文件（程序、脚本、图片、压缩包这类）我不替你写，家里只写文字。',
  tooMuch: '这一个钟头里写得有点多了，歇一会儿再来。'
};

// ── 路径 ──────────────────────────────────────────────────────────────────

const IS_WIN = process.platform === 'win32';
const norm = (p) => (IS_WIN ? String(p).toLowerCase() : String(p));
const posix = (p) => String(p).split(path.sep).join('/');

function stripNamespace(p) {
  const s = String(p);

  return /^\\\\\?\\[A-Z]:/i.test(s) ? s.slice(4) : s;
}

function realNative(p) {
  return stripNamespace(fs.realpathSync.native(p));
}

/** target 是不是 base 本身或在 base 里面（Windows 不分大小写）。 */
export function isWithin(base, target) {
  const b = norm(path.resolve(base));
  const t = norm(path.resolve(target));

  return t === b || t.startsWith(b.endsWith(path.sep) ? b : b + path.sep);
}

/** 她写的路径 → 段列表；越界、奇怪的写法一律抛家常话。allowEmpty：空 / "." 表示家的根。 */
export function splitHomePath(input, { allowEmpty = false } = {}) {
  const raw = String(input ?? '');

  if (raw.includes('\0')) throw say(MSG.badName);

  const s = raw.trim().replaceAll('\\', '/');

  if (!s || s === '.' || s === './') {
    if (allowEmpty) return [];

    throw say('要写清楚是家里的哪个位置。');
  }

  if (s.startsWith('/') || /^[A-Z]:/i.test(s)) throw say(MSG.outside);

  const segs = s.split('/').filter((x) => x !== '' && x !== '.');

  for (const seg of segs) {
    if (seg === '..') throw say(MSG.outside);
    if (seg.length > 200 || /[<>:"|?*\u0000-\u001F]/.test(seg) || /[. ]$/.test(seg) || RESERVED_DEVICE.test(seg)) throw say(MSG.badName);
  }

  return segs;
}

/** glob → 正则（只支持 * ** ?）。 */
export function globToRegExp(glob) {
  const g = String(glob ?? '').replaceAll('\\', '/').replace(/^\.?\//, '');

  if (!g || g.length > 100) throw say('想找的名字样式（pattern）是空的，或者太长了。');

  let re = '';

  for (let i = 0; i < g.length; i += 1) {
    const c = g[i];

    if (c === '*') {
      if (g[i + 1] === '*') {
        i += 1;

        if (g[i + 1] === '/') { i += 1; re += '(?:.*/)?'; } else re += '.*';
      } else re += '[^/]*';
    } else if (c === '?') re += '[^/]';
    else re += c.replaceAll(/[.+^${}()|[\]\\]/g, String.raw`\$&`);
  }

  return new RegExp(`^${re}$`, 'i');
}

const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} 字节`);
const text = (t) => ({ content: [{ type: 'text', text: t }] });
const fail = (t) => ({ content: [{ type: 'text', text: t }], isError: true });

function friendlyFsError(e) {
  const code = e?.code;

  if (code === 'ENOENT') return MSG.missing;
  if (code === 'ENOTDIR') return MSG.blocked;
  if (code === 'EISDIR') return MSG.isDir;
  if (code === 'EACCES' || code === 'EPERM' || code === 'EBUSY') return '这个文件这会儿改不了（可能被别的东西占着，或者是只读的），过一会儿再试试。';
  if (code === 'ENOSPC') return '地方不够了，写不进去。跟老大说一声。';

  return '这次没弄成，可以过一会儿再试。';
}

/** 每个工具外面包一层：家常话的错误直接给，别的错误换成一句通用的话（不露路径和堆栈）。 */
function guarded(fn) {
  return async (args) => {
    try {
      return await fn(args ?? {});
    } catch (error) {
      if (error instanceof HomeError) return fail(error.message);

      return fail(friendlyFsError(error));
    }
  };
}

function sniffImage(buf) {
  if (buf.length >= 4 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'image/png';
  if (buf.length >= 3 && buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'image/jpeg';
  if (buf.length >= 3 && buf.toString('ascii', 0, 3) === 'GIF') return 'image/gif';
  if (buf.length >= 12 && buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'image/webp';

  return '';
}

const looksBinary = (buf) => buf.subarray(0, Math.min(buf.length, 8000)).includes(0);

// ── 核心 ──────────────────────────────────────────────────────────────────

/**
 * 造一套「家里的文件工具」。
 *   home      家的根目录（绝对路径）
 *   readonly  只读名单：相对家的路径，末尾 /** 表示整个文件夹
 *   pauseFile 「暂停」文件（在就拒写）；不给就没有这一关
 *   logFile   写 / 改的流水（jsonl）；不给就不记
 *   now       当前毫秒（测试用）
 */
export function createHomeFiles({ home, readonly = [], pauseFile = '', logFile = '', now = () => Date.now() } = {}) {
  if (!home) throw new Error('createHomeFiles 需要 home');

  const HOME = path.resolve(home);
  const rules = readonly.map((r) => {
    const rel = String(r).replaceAll('\\', '/').replace(/^\.?\//, '');
    const dir = rel.endsWith('/**');

    return { dir, p: (dir ? rel.slice(0, -3) : rel).normalize('NFC').toLowerCase() };
  });
  const isReadonlyRel = (rel) => {
    const key = String(rel).replaceAll('\\', '/').normalize('NFC').toLowerCase();

    return rules.some((r) => (r.dir ? key === r.p || key.startsWith(`${r.p}/`) : key === r.p));
  };

  const writeTimes = [];

  function realHome() {
    try { return realNative(HOME); } catch { throw say('家里这会儿找不到，晚点再试试。'); }
  }

  /** 路径 → { real, rel, lexRel, segs, exists, stat }。real 是解开链接后的位置，一定在家里。 */
  function resolveIn(input, { allowRoot = false } = {}) {
    const segs = splitHomePath(input, { allowEmpty: allowRoot });
    const rh = realHome();
    let k = segs.length;
    let base = '';

    for (; k >= 0; k -= 1) {
      const p = path.join(HOME, ...segs.slice(0, k));

      try { fs.lstatSync(p); } catch (error) {
        if (error.code === 'ENOENT' || error.code === 'ENOTDIR') continue;

        throw error;
      }

      try { base = realNative(p); } catch { throw say(MSG.brokenLink); }

      break;
    }

    if (!base) throw say(MSG.missing);
    if (!isWithin(rh, base)) throw say(MSG.outside);

    const rest = segs.slice(k);

    if (rest.length > 0 && !fs.statSync(base).isDirectory()) throw say(MSG.blocked);

    const real = rest.length > 0 ? path.join(base, ...rest) : base;
    const exists = rest.length === 0;

    return { real, rel: posix(path.relative(rh, real)), lexRel: segs.join('/'), segs, exists, stat: exists ? fs.statSync(real) : null, realHome: rh };
  }

  /** 不顺着任何链接：这个目录项真的就在它看起来的位置上吗？ */
  function plainEntry(parentReal, entry) {
    if (entry.isSymbolicLink()) return false;
    if (entry.isDirectory()) {
      try { return norm(realNative(path.join(parentReal, entry.name))) === norm(path.join(parentReal, entry.name)); } catch { return false; }
    }

    return entry.isFile();
  }

  /** 从一个文件夹往下走（不跟链接），按相对 start 的路径吐出文件。 */
  function* walkFiles(startReal, { maxDepth = GLOB_MAX_DEPTH, skipDirs = () => false } = {}) {
    const stack = [{ dir: startReal, rel: '', depth: 0 }];
    let seen = 0;

    while (stack.length > 0) {
      const { dir, rel, depth } = stack.pop();
      let entries;

      try { entries = fs.readdirSync(dir, { withFileTypes: true }); } catch { continue; }

      entries.sort((a, b) => a.name.localeCompare(b.name, 'zh'));
      const subdirs = [];

      for (const entry of entries) {
        if (!plainEntry(dir, entry)) continue;

        const childRel = rel ? `${rel}/${entry.name}` : entry.name;

        if (entry.isDirectory()) {
          if (depth + 1 <= maxDepth && !skipDirs(childRel, entry.name)) subdirs.push({ dir: path.join(dir, entry.name), rel: childRel, depth: depth + 1 });
        } else {
          seen += 1;

          if (seen > WALK_MAX_FILES) return;

          yield { abs: path.join(dir, entry.name), rel: childRel, name: entry.name };
        }
      }

      for (let i = subdirs.length - 1; i >= 0; i -= 1) stack.push(subdirs[i]);
    }
  }

  // ── 写之前的几关 ──
  function isPaused() {
    if (!pauseFile) return false;

    try {
      const raw = fs.readFileSync(pauseFile, 'utf8').trim();

      if (!raw) return true;

      try { const j = JSON.parse(raw);

 if (j && Number(j.until) > 0) return now() < Number(j.until); } catch { /* 不是 JSON：在就算暂停 */ }

      return true;
    } catch { return false; }
  }

  function checkWritable(target) {
    if (isPaused()) throw say(MSG.paused);
    if (isReadonlyRel(target.lexRel) || isReadonlyRel(target.rel)) throw say(MSG.readonly);

    const names = [...target.segs, ...target.rel.split('/').filter(Boolean)];

    if (names.some((n) => n.startsWith('.'))) throw say(MSG.hiddenName);

    const lower = (target.segs.at(-1) ?? '').toLowerCase();

    if (/\.bak(?:$|[-._])/i.test(lower) || NO_WRITE_NAMES.has(lower)) throw say(MSG.hiddenName);
    if (NO_WRITE_EXT.has(path.extname(lower)) || NO_WRITE_EXT.has(path.extname(target.rel.toLowerCase()))) throw say(MSG.badKind);

    const cutoff = now() - 3600e3;

    while (writeTimes.length > 0 && writeTimes[0] < cutoff) writeTimes.shift();

    if (writeTimes.length >= MAX_WRITES_PER_HOUR) throw say(MSG.tooMuch);
  }

  function noteWrite(op, rel, bytes) {
    writeTimes.push(now());

    if (!logFile) return;

    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });

      if (fs.existsSync(logFile) && fs.statSync(logFile).size > 512 * 1024) {
        const keep = `${fs.readFileSync(logFile, 'utf8').trim().split('\n').slice(-300).join('\n')  }\n`;
        fs.writeFileSync(logFile, keep);
      }

      fs.appendFileSync(logFile, `${JSON.stringify({ at: now(), op, path: rel, bytes })}\n`);
    } catch { /* 记不下不影响她写 */ }
  }

  function atomicWrite(file, buf) {
    const tmp = path.join(path.dirname(file), `.${path.basename(file)}.tmp-${crypto.randomBytes(4).toString('hex')}`);

    try {
      fs.writeFileSync(tmp, buf, { flag: 'wx' });
      fs.renameSync(tmp, file);
    } catch (error) {
      try { fs.unlinkSync(tmp); } catch { /* 没有就算了 */ }

      throw error;
    }
  }

  function readTextFile(target) {
    if (target.stat.isDirectory()) throw say(MSG.isDir);
    if (target.stat.size > MAX_READ_FILE_BYTES) throw say(MSG.tooBig);

    const buf = fs.readFileSync(target.real);

    if (looksBinary(buf)) throw say(MSG.notText);

    return buf.toString('utf8').replace(/^\uFEFF/, '');
  }

  // ── 工具 ──

  const list = guarded(({ path: p = '', pattern = '' }) => {
    const target = resolveIn(p, { allowRoot: true });

    if (!target.exists) throw say(MSG.missing);

    const shown = target.rel || '（家里最外面）';

    if (!target.stat.isDirectory()) return text(`${target.rel}  ${kb(target.stat.size)}，改于 ${stamp(target.stat.mtime)}`);
    if (String(pattern ?? '').trim()) {
      const g = String(pattern).trim();
      const re = globToRegExp(g);
      const anyDepth = !g.replaceAll('\\', '/').includes('/');
      const hits = [];
      let more = false;

      for (const f of walkFiles(target.real)) {
        if (re.test(anyDepth ? f.name : f.rel)) {
          if (hits.length >= GLOB_LIMIT) { more = true; break; }

          hits.push(f);
        }
      }

      if (hits.length === 0) return text(`在「${shown}」下没找到符合「${g}」的文件。`);

      const lines = hits.map((f) => {
        const full = target.rel ? `${target.rel}/${f.rel}` : f.rel;
        let size = '';

        try { size = `  ${kb(fs.statSync(f.abs).size)}`; } catch { /* 刚好没了 */ }

        return `${full}${size}`;
      });

      return text(`在「${shown}」下找到 ${hits.length}${more ? '+' : ''} 个：\n${lines.join('\n')}${more ? `\n（只列了前 ${GLOB_LIMIT} 个，把 pattern 写得更具体些）` : ''}`);
    }

    const entries = fs.readdirSync(target.real, { withFileTypes: true });
    const rows = [];

    for (const entry of entries) {
      let ok = true;

      if (entry.isSymbolicLink()) {
        try { ok = isWithin(target.realHome, realNative(path.join(target.real, entry.name))); } catch { ok = false; }
      }

      if (!ok) continue;

      let st;

      try { st = fs.statSync(path.join(target.real, entry.name)); } catch { continue; }

      rows.push({ name: entry.name, dir: st.isDirectory(), size: st.size, mtime: st.mtime });
    }

    rows.sort((a, b) => (a.dir === b.dir ? a.name.localeCompare(b.name, 'zh') : a.dir ? -1 : 1));

    if (rows.length === 0) return text(`「${shown}」是空的。`);

    const lines = rows.slice(0, LIST_LIMIT).map((r) => (r.dir ? `${r.name}/` : `${r.name}  ${kb(r.size)}，改于 ${stamp(r.mtime)}`));

    return text(`「${shown}」里有 ${rows.length} 项：\n${lines.join('\n')}${rows.length > LIST_LIMIT ? `\n（只列了前 ${LIST_LIMIT} 项）` : ''}`);
  });

  const read = guarded(({ path: p, offset, limit }) => {
    const target = resolveIn(p);

    if (!target.exists) throw say(MSG.missing);
    if (target.stat.isDirectory()) throw say(MSG.isDir);

    const ext = path.extname(target.real).toLowerCase();

    if (IMAGE_MIME[ext]) {
      if (target.stat.size > MAX_IMAGE_BYTES) throw say(`这张图太大了（${kb(target.stat.size)}），超过 ${MAX_IMAGE_BYTES / 1024 / 1024} MB，看不了。`);

      const buf = fs.readFileSync(target.real);
      const mime = sniffImage(buf);

      if (!mime) throw say('这张图读不出来（可能是坏的）。');

      return {
        content: [
          { type: 'text', text: `图片：${target.rel}（${kb(buf.length)}）` },
          { type: 'image', mimeType: mime, data: buf.toString('base64') }
        ]
      };
    }

    const body = readTextFile(target);

    if (!body) return text(`${target.rel} 是空文件。`);

    const lines = body.split(/\r?\n/);

    if (lines.length > 0 && lines.at(-1) === '') lines.pop();

    const total = lines.length;
    const start = Math.max(1, Math.floor(Number(offset)) || 1);
    const want = Math.min(10_000, Math.max(1, Math.floor(Number(limit)) || READ_DEFAULT_LINES));

    if (start > total) throw say(`这个文件一共只有 ${total} 行，没有第 ${start} 行。`);

    const out = [];
    let bytes = 0;
    let i = start - 1;
    let cut = false;

    for (; i < total && out.length < want; i += 1) {
      const lineBytes = Buffer.byteLength(lines[i], 'utf8') + 1;

      if (bytes + lineBytes > MAX_TEXT_BYTES) {
        if (out.length === 0) {
          out.push(lines[i].slice(0, Math.floor(MAX_TEXT_BYTES / 3)));
          cut = true;
          i += 1;
        }

        break;
      }

      out.push(lines[i]);
      bytes += lineBytes;
    }

    const last = start + out.length - 1;
    const head = `【${target.rel} · 第 ${start}–${last} 行 / 共 ${total} 行】`;
    const tail = i < total ? `\n（后面还有，接着读用 offset=${i + 1}${cut ? '；那一行太长，只给了开头' : ''}）` : '';

    return text(`${head}\n${out.join('\n')}${tail}`);
  });

  const search = guarded(({ query, path: p = '', max_results: maxResults }) => {
    const q = String(query ?? '').trim();

    if (!q) throw say('要搜什么字？');
    if (q.length > 100) throw say('要搜的字太长了，挑最关键的一小段。');

    const cap = Math.min(SEARCH_MAX, Math.max(1, Math.floor(Number(maxResults)) || SEARCH_DEFAULT));
    const target = resolveIn(p, { allowRoot: true });

    if (!target.exists) throw say(MSG.missing);

    const needle = q.toLowerCase();
    const hits = [];
    let files = 0;
    let bytes = 0;
    let skippedBig = 0;
    let partial = false;
    const candidates = target.stat.isDirectory()
      ? walkFiles(target.real, { skipDirs: (_rel, name) => name === '.索引' })
      : [{ abs: target.real, rel: '', name: path.basename(target.real) }];

    for (const f of candidates) {
      if (SEARCH_SKIP_EXT.has(path.extname(f.name).toLowerCase())) continue;

      let st;

      try { st = fs.statSync(f.abs); } catch { continue; }

      if (st.size > SEARCH_MAX_FILE_BYTES) { skippedBig += 1; continue; }

      files += 1;
      bytes += st.size;

      if (files > SEARCH_MAX_FILES || bytes > SEARCH_MAX_TOTAL_BYTES) { partial = true; break; }

      let buf;

      try { buf = fs.readFileSync(f.abs); } catch { continue; }

      if (looksBinary(buf)) continue;

      const lines = buf.toString('utf8').split(/\r?\n/);
      const shownPath = target.stat.isDirectory() ? (target.rel ? `${target.rel}/${f.rel}` : f.rel) : target.rel;

      for (const [n, line] of lines.entries()) {
        if (!line.toLowerCase().includes(needle)) continue;
        if (hits.length >= cap) { partial = true; break; }

        const flat = line.trim();
        hits.push(`${shownPath}:${n + 1}: ${flat.length > 160 ? `${flat.slice(0, 160)}…` : flat}`);
      }

      if (hits.length >= cap && partial) break;
    }

    if (hits.length === 0) return text(`没搜到「${q}」。${skippedBig ? `（有 ${skippedBig} 个太大的文件没翻。）` : ''}`);

    return text(`搜到 ${hits.length}${partial ? '+' : ''} 处：\n${hits.join('\n')}${partial ? '\n（只列了一部分，把要搜的字写具体些，或者用 path 限定在某个文件夹里）' : ''}${skippedBig ? `\n（有 ${skippedBig} 个太大的文件没翻。）` : ''}`);
  });

  const write = guarded(({ path: p, content, append }) => {
    const body = String(content ?? '');

    if (body.includes('\0')) throw say('文字里夹了奇怪的字符，写不进去。');

    const size = Buffer.byteLength(body, 'utf8');

    if (size > MAX_TEXT_BYTES) {
      throw say(`一次最多写 ${MAX_TEXT_BYTES / 1024} KB，这次有 ${kb(size)}。分几次写：先写开头，后面用 append=true 接着写。`);
    }

    const target = resolveIn(p);
    checkWritable(target);

    if (target.exists && target.stat.isDirectory()) throw say(MSG.isDir);

    let out = body;
    let oldSize = 0;

    if (target.exists) {
      oldSize = target.stat.size;

      if (append) {
        if (oldSize + size > MAX_READ_FILE_BYTES) throw say('这个文件已经很大了，别再往后接了，新开一个文件吧。');

        const prev = fs.readFileSync(target.real);

        if (looksBinary(prev)) throw say(MSG.notText);

        out = prev.toString('utf8') + body;
      }
    } else {
      fs.mkdirSync(path.dirname(target.real), { recursive: true });
      const again = resolveIn(p); // 建完文件夹再核一遍，确保还在家里

      if (norm(again.real) !== norm(target.real)) throw say(MSG.outside);
    }

    const buf = Buffer.from(out, 'utf8');
    atomicWrite(target.real, buf);
    noteWrite(append && target.exists ? 'append' : target.exists ? 'overwrite' : 'create', target.rel, buf.length);
    const head = target.exists ? append ? '接在后面写好了' : '写好了（换掉了原来的内容）' : '写好了（新文件）';
    const shrank = target.exists && !append && oldSize > 200 && buf.length < oldSize * 0.2 && /^脑子\//.test(target.rel);
    const note = shrank ? '\n提醒：这个文件一下子缩小了很多。脑子里的本子这样改，会被自动放回原样（防误删）。真要精简，分几次慢慢改，或者先把要留的存到别处。' : '';

    return text(`${head}：${target.rel}（现在 ${kb(buf.length)}）${note}`);
  });

  const edit = guarded(({ path: p, old_text: oldText, new_text: newText }) => {
    let from = String(oldText ?? '');
    let to = String(newText ?? '');

    if (!from) throw say('old_text 是空的：要写清楚想换掉的那一段原话。');
    if (from === to) throw say('换前换后一模一样，没有要改的。');
    if (Buffer.byteLength(from, 'utf8') > MAX_TEXT_BYTES || Buffer.byteLength(to, 'utf8') > MAX_TEXT_BYTES) {
      throw say(`一次替换的文字最多 ${MAX_TEXT_BYTES / 1024} KB。`);
    }

    if (to.includes('\0')) throw say('文字里夹了奇怪的字符，写不进去。');

    const target = resolveIn(p);

    if (!target.exists) throw say(MSG.missing);

    checkWritable(target);

    if (target.stat.isDirectory()) throw say(MSG.isDir);

    const raw = readTextFile(target);

    // 文件是 Windows 换行、她写的是 \n：自动对上
    if (raw.includes('\r\n') && !from.includes('\r\n') && from.includes('\n')) {
      from = from.replaceAll('\n', '\r\n');
      to = to.replaceAll(/\r?\n/g, '\r\n');
    }

    const first = raw.indexOf(from);

    if (first === -1) throw say('文件里没找到这一段原话。得和文件里一模一样（空格、换行、标点都算），可以先用 home_read 看一眼原文。');

    let count = 0;

    for (let at = first; at >= 0; at = raw.indexOf(from, at + from.length)) count += 1;

    if (count > 1) throw say(`这段话在文件里出现了 ${count} 次，没法确定改哪一处。多带一点前后的字，让它只出现一次。`);

    const next = raw.slice(0, first) + to + raw.slice(first + from.length);

    if (Buffer.byteLength(next, 'utf8') > MAX_READ_FILE_BYTES) throw say('改完这个文件会太大，不改了。');

    const buf = Buffer.from(next, 'utf8');
    atomicWrite(target.real, buf);
    noteWrite('edit', target.rel, buf.length);

    return text(`改好了：${target.rel}（换了 1 处，现在 ${kb(buf.length)}）`);
  });

  return { list, read, search, write, edit, resolveIn, isReadonlyRel, isPaused };
}

// 2026-11-06：文件改动时间是本机钟，写给她看的「改于」按北京真实时间（原来快 3 小时）
function stamp(d) {
  return bjFormat(d.getTime(), 'M月D日 HH:mm');
}

// ── 小鲸鱼那一份 ──────────────────────────────────────────────────────────

/** 按一套 brains（createBrains 的结果，不传 = 真的那套）造小鲸鱼的家里文件工具。 */
export function createWhaleHomeFiles(brains = { brainOf: realBrainOf, PROJECT_ROOT: REAL_ROOT }, who = 'whale') {
  const b = brains.brainOf(who);
  const rel = (p) => posix(path.relative(b.home, p));
  const readonly = [
    `${rel(b.indexDir)}/**`,
    rel(b.toolset),
    rel(path.join(b.notes, '我是怎么做出来的.md'))
  ];

  if (b.chatLogs) readonly.push(`${rel(b.chatLogs)}/**`);

  return createHomeFiles({
    home: b.home,
    readonly,
    pauseFile: path.join(brains.PROJECT_ROOT, 'state', 'brain-snapshots', b.id, '暂停'),
    logFile: path.join(brains.PROJECT_ROOT, 'state', 'home-files.jsonl')
  });
}

/** 一套测试用的 brains：根目录换成 root。 */
export function brainsAt(root) {
  return createBrains(root);
}

/**
 * 这个工具服务进程要不要带上家里的文件工具？只有小鲸鱼那个进程要。
 *   · HOME_FILES_WHO 写了就只认 whale（姐姐那边起服务时写 sister）。
 *   · 没写：看 BILI_WATCHER——姐姐起的会带 BILI_WATCHER=sister；DSH 起小鲸鱼的不带任何变量（就是这种），算小鲸鱼。
 */
export function homeFilesEnabled(env = process.env) {
  const flag = String(env?.HOME_FILES_WHO ?? '').trim().toLowerCase();

  if (flag) return flag === 'whale';

  const watcher = String(env?.BILI_WATCHER ?? '').trim().toLowerCase();

  return !watcher || watcher === 'fish';
}

const DESCRIPTIONS = {
  home_list: '看自己家里有什么：不填 path 就是家里最外面；填 path 看某个文件夹里有什么。想按名字找文件，填 pattern（比如「**/*.md」找所有 md，「*日记*」找名字里带「日记」的）。只管你自己家里的东西，家外面的看不了。',
  home_read: '读你家里的一个文字文件（路径写家里面的相对位置，比如「脑子/长期/日常.md」）。长的文件用 offset（从第几行）和 limit（读几行）分段读，一次最多约 200KB。png / jpg / gif / webp 的图片会直接给你看。',
  home_search: '在你家里搜一段字，返回「文件:行号: 那一行」。path 可以限定在某个文件夹或文件里，不填就是整个家。就是普通的字，不用写正则，大小写不分。',
  home_write: '往你家里写一个文字文件（路径写家里面的相对位置；文件夹不存在会自己建）。会换掉原来的内容，所以改一小处请用 home_edit；想往后接着写，append 填 true。一次最多约 200KB。有些地方是别人在照看的（比如检索用的索引、聊天记录、工具集那页），只能看不能写。',
  home_edit: '精确替换你家里一个文字文件里的一小段：old_text 是要换掉的原话，必须和文件里一模一样，而且在文件里只出现一次（不然会告诉你，多带点前后文就行）；new_text 是换成什么。'
};

/** 把五个工具挂到一个 McpServer 上。files 不传就用小鲸鱼真的家。 */
export function registerHomeFiles(server, z, files = createWhaleHomeFiles()) {
  server.tool('home_list', DESCRIPTIONS.home_list, {
    path: z.string().optional().describe('家里的哪个文件夹，不填 = 家里最外面'),
    pattern: z.string().optional().describe('按名字找文件的样式：* 任意字、** 跨文件夹、? 一个字；不带斜杠的样式会在所有文件夹里找')
  }, async (args) => files.list(args));
  server.tool('home_read', DESCRIPTIONS.home_read, {
    path: z.string().describe('家里面的相对路径'),
    offset: z.number().int().min(1).optional().describe('从第几行开始读，默认 1'),
    limit: z.number().int().min(1).max(10_000).optional().describe('读几行，默认 2000')
  }, async (args) => files.read(args));
  server.tool('home_search', DESCRIPTIONS.home_search, {
    query: z.string().describe('要搜的字'),
    path: z.string().optional().describe('限定在家里的某个文件夹或文件，不填 = 整个家'),
    max_results: z.number().int().min(1).max(SEARCH_MAX).optional().describe('最多给几条，默认 50')
  }, async (args) => files.search(args));
  server.tool('home_write', DESCRIPTIONS.home_write, {
    path: z.string().describe('家里面的相对路径'),
    content: z.string().describe('要写的文字'),
    append: z.boolean().optional().describe('true = 接在原来内容的后面，不换掉原来的')
  }, async (args) => files.write(args));
  server.tool('home_edit', DESCRIPTIONS.home_edit, {
    path: z.string().describe('家里面的相对路径'),
    old_text: z.string().describe('要换掉的原话（和文件里一模一样，且只出现一次）'),
    new_text: z.string().describe('换成什么')
  }, async (args) => files.edit(args));
}
