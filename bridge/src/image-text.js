// 图里的字自动对梗（2026-10-31 老大批准装 RapidOCR；Windows 自带 OCR 装不上中文）。
//
// 别人发了一张梗图，图里的字先本地认出来（常驻的小 Python 助手 brain/ocr_worker.py，RapidOCR，不联网），
// 再去对她自己的梗本、对图书馆里的梗；对上了，就在那张图旁边附一句家常话：
//   （这张图里的字像是「我打宿傩」那个梗：……）
// 没对上就什么都不附。只当信息，用不用、怎么接由她自己定。
//
// 几条规矩：
//   · 识别是常驻子进程（一行 JSON 进、一行 JSON 出），不用每次等初始化；按图片内容哈希缓存，同一张图不会认第二遍。
//   · 单张限时（默认 3 秒），一条消息最多前 4 张、总共最多 4 秒；超时 / 出错一律静默当没认出。
//   · 子进程挂了下次自动重启；rapidocr 导入不了就整个功能静默关掉（不再试）；连续起不来三次也一样。
//   · OCR 偶尔会认错字（「宿傩」认成「宿滩」），所以梗名 4 个字以上的允许有 1 个汉字不一样；3 个字及以下必须全对。
//   · 梗本命中优先，一张图只附一条；同一张图（内容哈希）同一个会话 30 分钟内不重复附。
//   · 附的话里只有「梗本 / 图书馆里那条梗自己的名字和意思」，不带图里认出来的原文：图里写的任何话都进不了给她的提示。
//   · 图书馆这一步直接读图书馆数据目录里的 books/memes/entries.jsonl（核心的存储格式：一行一条，只读），
//     筛选规则跟核心的 scan 一样（隐藏、过时、冒犯的不提示），但图里只认 3 个字以上的梗名。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { normalizeMeme, fuzzyContains } from './meme-book.js';
import { postJson } from './brain-client.js';
import { noteRead } from './organs/eyes-organ.js'; // 2026-11-05 认字是眼睛器官的一部分：认过的每张报一声（认出字没有、对上什么，不带字）

export const IMAGE_TEXT_DEFAULTS = Object.freeze({
  perImageMs: 3000, totalMs: 4000, maxImages: 4, startGraceMs: 2500, startTimeoutMs: 15_000, hangKillMs: 20_000,
  maxQueued: 8, cacheMax: 300, maxBytes: 8_000_000, cooldownMs: 30 * 60e3
});

// 2026-11-06 全家共用记忆服务里那一份认字（brain/ocr_shared.py）。各起一个助手的话，冷启动 21 秒、第一张再 15 秒，永远是冷的，图就都看不到了。
export const REMOTE_OCR_MS = 60_000;
export const ocrViaService = (buffer) => postJson('/ocr', { b64: buffer.toString('base64') }, { timeoutMs: REMOTE_OCR_MS });

/** 图片内容的哈希（缓存和「同一张图 30 分钟内不重复附」都用它）。 */
export function imageHash(buffer) {
  return crypto.createHash('sha1').update(buffer).digest('hex').slice(0, 20);
}

const oneLine = (s, max) => [...String(s ?? '').replaceAll(/[\r\n\t]+/g, ' ').replaceAll(/[「」『』[\]【】]/g, '').replaceAll(/\s+/g, ' ').trim()].slice(0, max).join('');

/** config.json 的 imageText 段 → 参数（缺项用默认）。 */
export function imageTextOptions(cfg) {
  const c = cfg?.imageText && typeof cfg.imageText === 'object' ? cfg.imageText : {};
  const num = (v, d, lo, hi) => { const n = Number(v);

 return Number.isFinite(n) && n >= lo ? Math.min(hi, n) : d; };

  return {
    enabled: c.enabled !== false,
    perImageMs: num(c.perImageSec * 1000, IMAGE_TEXT_DEFAULTS.perImageMs, 500, 20_000),
    totalMs: num(c.totalSec * 1000, IMAGE_TEXT_DEFAULTS.totalMs, 1000, 30_000),
    maxImages: Math.floor(num(c.maxImages, IMAGE_TEXT_DEFAULTS.maxImages, 1, 9)),
    cooldownMs: num(c.cooldownMin * 60e3, IMAGE_TEXT_DEFAULTS.cooldownMs, 0, 24 * 3600e3)
  };
}

// ── 识别：常驻的小 Python 助手 ──────────────────────────────────────────────

/**
 * @param {object} o
 * @param {string} o.script       brain/ocr_worker.py 的路径
 * @param {string} [o.python]     默认 python
 * @param {function} [o.spawnImpl] 测试注入
 * @returns {{ read: Function, readMany: Function, close: Function, state: string, stats: Function }}
 */
export function createImageText({
  script = '', python = 'python', spawnImpl = spawn, args = null, log = () => {}, env = process.env, remote = null,
  perImageMs = IMAGE_TEXT_DEFAULTS.perImageMs, totalMs = IMAGE_TEXT_DEFAULTS.totalMs, maxImages = IMAGE_TEXT_DEFAULTS.maxImages,
  startGraceMs = IMAGE_TEXT_DEFAULTS.startGraceMs, startTimeoutMs = IMAGE_TEXT_DEFAULTS.startTimeoutMs, hangKillMs = IMAGE_TEXT_DEFAULTS.hangKillMs,
  maxQueued = IMAGE_TEXT_DEFAULTS.maxQueued, cacheMax = IMAGE_TEXT_DEFAULTS.cacheMax, maxBytes = IMAGE_TEXT_DEFAULTS.maxBytes
} = {}) {
  let child = null;
  let phase = remote ? 'ready' : 'idle'; // idle | starting | ready | off（remote 问共用的认字，不起助手）
  let remoteBusy = 0;
  let fails = 0;
  let buf = '';
  let seq = 0;
  let readyResolve = null;
  let readyPromise = null;
  const pending = new Map(); // 请求号 → 收到回答的回调
  const inflight = new Map(); // 哈希 → 正在认的 promise（同一张图不重复认）
  const cache = new Map(); // 哈希 → 文字（可以是空串）
  const stats = { reads: 0, cacheHits: 0, ok: 0, empty: 0, timeouts: 0, errors: 0, restarts: 0 };

  const settleReady = (v) => { if (readyResolve) { const r = readyResolve; readyResolve = null; r(v); } };

  const failAll = () => { for (const fn of pending.values()) fn(null);

 pending.clear(); };

  function gone(c) {
    if (child !== c) return;

    child = null;
    buf = '';

    if (phase !== 'off' && !c.__killedByUs) {
      fails += 1;
      phase = fails >= 3 ? 'off' : 'idle';

      if (phase === 'off') log('[image-text] 识别助手连续起不来，这个功能先关掉');
    } else if (phase !== 'off') phase = 'idle';

    settleReady(false);
    failAll();
  }

  function onData(chunk) {
    buf += chunk;
    let at;

    while ((at = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, at).trim();
      buf = buf.slice(at + 1);

      if (!line) continue;

      let msg;

      try { msg = JSON.parse(line); } catch { continue; }

      if (msg?.ready === false) {
        phase = 'off';
        log(`[image-text] 没有可用的文字识别库，图里认字这一步跳过（${msg.reason ?? ''}）`);
        settleReady(false);

        try { child?.kill(); } catch { /* 已经退了 */ }
      } else if (msg?.ready === true) {
        phase = 'ready';
        fails = 0;
        settleReady(true);
      } else if (msg && pending.has(msg.id)) {
        const fn = pending.get(msg.id);
        pending.delete(msg.id);
        fn(msg.error || typeof msg.text !== 'string' ? null : msg);
      }
    }
  }

  function start() {
    phase = 'starting';
    stats.restarts += 1;
    readyPromise = new Promise((resolve) => { readyResolve = resolve; });

    try {
      const c = spawnImpl(python, args || ['-X', 'utf8', script], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
      child = c;
      buf = '';
      c.stdout.setEncoding('utf8');
      c.stdout.on('data', onData);
      c.on('error', () => gone(c));
      c.on('exit', () => gone(c));
      c.stdin.on('error', () => {});
      c.unref?.();
      c.stdin.unref?.();
      c.stdout.unref?.();
    } catch {
      child = null;
      fails += 1;
      phase = fails >= 3 ? 'off' : 'idle';
      settleReady(false);
    }
  }

  async function ensureReady() {
    if (remote) return true;
    if (phase === 'off') return false;
    if (phase === 'ready' && child) return true;
    if (phase === 'idle') start();

    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), startTimeoutMs); timer.unref?.(); });
    const ok = await Promise.race([readyPromise, timeout]);
    clearTimeout(timer);

    return ok === true && phase === 'ready' && Boolean(child);
  }

  function killChild() {
    const c = child;

    if (!c) return;

    c.__killedByUs = true;

    try { c.kill(); } catch { /* 已经退了 */ }
  }

  /** 真正去问助手一次，等它答完（不受调用方超时影响；答案会进缓存，下次同一张图直接用）。 */
  async function ask(hash, buffer) {
    if (remote) {
      if (remoteBusy >= maxQueued) return null;
      remoteBusy += 1;
      try {
        const msg = await remote(buffer);
        return msg && !msg.error && typeof msg.text === 'string' ? msg : null;
      } catch { return null; } finally { remoteBusy -= 1; }
    }
    if (!(await ensureReady())) return null;
    if (pending.size >= maxQueued) return null;

    const id = (seq += 1);

    return new Promise((resolve) => {
      const hang = setTimeout(() => { pending.delete(id); stats.errors += 1; log('[image-text] 有一张图认了太久，重启识别助手'); killChild(); resolve(null); }, hangKillMs);
      hang.unref?.();
      pending.set(id, (v) => { clearTimeout(hang); resolve(v); });

      try { child.stdin.write(`${JSON.stringify({ id, b64: buffer.toString('base64') })}\n`); } catch { pending.delete(id); clearTimeout(hang); resolve(null); }
    });
  }

  function remember(hash, detail) {
    cache.set(hash, detail);

    while (cache.size > cacheMax) cache.delete(cache.keys().next().value);
  }

  /** 认一张图里的字：返回文字字符串，认不出（不可用 / 超时 / 出错）返回 null。永不抛错。 */
  async function read(buffer, opts = {}) {
    const d = await readDetail(buffer, opts);

    return d ? d.text : null;
  }

  /**
   * 认一张图：返回 { text（没字是 ''）, rows?, w?, h? }（2026-11-06 身8：rows 是每行的字和位置框 { t, b }，助手没给就没有）；
   * 识别不可用 / 超时 / 出错返回 null。永不抛错。
   * @param {Buffer} buffer
   * @param {{ timeoutMs?: number, deadlineAt?: number, hash?: string }} [o]
   */
  async function readDetail(buffer, { timeoutMs = perImageMs, deadlineAt = Infinity, hash = '' } = {}) {
    try {
      if (phase === 'off' || !Buffer.isBuffer(buffer) || buffer.length < 16 || buffer.length > maxBytes) return null;

      stats.reads += 1;
      const h = hash || imageHash(buffer);

      if (cache.has(h)) { stats.cacheHits += 1;

 return cache.get(h); }

      let p = inflight.get(h);

      if (!p) {
        p = ask(h, buffer).then((msg) => {
          if (!msg) return null;

          const d = { text: msg.text, ...(Array.isArray(msg.rows) ? { rows: msg.rows, w: msg.w, h: msg.h } : {}) };
          remember(h, d);

          if (d.text) stats.ok += 1; else stats.empty += 1;

          return d;
        }).finally(() => inflight.delete(h));
        inflight.set(h, p);
        p.catch(() => {});
      }

      // 第一次起助手要多等一会儿（导入库 + 加载模型），这段不算在单张限时里
      const budget = Math.min(timeoutMs + (phase === 'ready' ? 0 : startGraceMs), deadlineAt - Date.now());

      if (budget <= 0) { stats.timeouts += 1;

 return null; }

      let timer;
      const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(), budget); timer.unref?.(); });
      const got = await Promise.race([p, timeout]);
      clearTimeout(timer);

      if (got === undefined) { stats.timeouts += 1;

 return null; }

      return got || null;
    } catch { return null; }
  }

  /**
   * 一条消息里的几张图：只认前 maxImages 张，整条最多 totalMs。返回和 buffers 一一对应的数组（没认的 / 没认出的是 null）。
   */
  async function readMany(buffers, { max = maxImages, totalMs: total = totalMs, perMs = perImageMs, hashes = null } = {}) {
    const list = Array.isArray(buffers) ? buffers : [];
    const out = list.map(() => null);
    const deadlineAt = Date.now() + total;

    for (let i = 0; i < Math.min(list.length, max); i += 1) {
      if (Date.now() >= deadlineAt) break;

      out[i] = await read(list[i], { timeoutMs: perMs, deadlineAt, hash: hashes?.[i] || '' });
    }

    return out;
  }

  function close() {
    phase = 'off';
    killChild();
    settleReady(false);
    failAll();
  }

  return { read, readDetail, readMany, close, get state() { return phase; }, stats: () => ({ ...stats, cached: cache.size, state: phase }) };
}

// ── 图书馆：读核心的词条文件，只认 3 个字以上的梗名 ─────────────────────────

/** 图书馆「梗」那本书的词条文件（核心的存储：<数据目录>/books/memes/entries.jsonl）。 */
export function libraryEntriesFile(root, env = process.env) {
  const home = String(env?.DLOLIB_HOME || '') || path.join(root, 'library', 'data');

  return path.join(home, 'books', 'memes', 'entries.jsonl');
}

/**
 * @param {object} o
 * @param {string} o.file        词条文件
 * @param {number} [o.recheckMs] 多久看一眼文件有没有变
 */
export function createLibraryMatcher({ file, entries = null, recheckMs = 60_000, log = () => {} } = {}) {
  let idx = null; // [{ n, name, brief }]，按梗名长短排
  let mtime = 0;
  let checkedAt = 0;
  let loading = null;

  async function load() {
    const st = await fs.promises.stat(file);

    if (idx && st.mtimeMs === mtime) return;

    const text = entries ? '' : await fs.promises.readFile(file, 'utf8');
    const list = [];

    // 2026-11-09 给了 entries 就读它（梗百科），不读图书馆那本词条
    for (const e of entries ? entries(file) : []) {
      const seen = new Set();

      for (const key of [e.name, ...e.aliases]) { const n = normalizeMeme(key); if (n.length >= 3 && !seen.has(n)) { seen.add(n); list.push({ n, name: e.name, brief: e.brief }); } }
    }

    for (const line of text.split('\n')) {
      if (!line.trim()) continue;

      let e;

      try { e = JSON.parse(line); } catch { continue; }

      if (!e || typeof e.name !== 'string' || e.hidden || e.status === 'dated' || e.flags?.offense || e.passive === false) continue;

      const seen = new Set();

      for (const key of [e.name, ...(Array.isArray(e.aliases) ? e.aliases : [])]) {
        const n = normalizeMeme(key);

        if (n.length >= 3 && !seen.has(n)) { seen.add(n); list.push({ n, name: e.name, brief: e.brief || e.meaning || '' }); }
      }
    }

    idx = list.sort((a, b) => b.n.length - a.n.length);
    mtime = st.mtimeMs;
  }

  function refresh() {
    if (loading) return loading;

    checkedAt = Date.now();
    loading = load().catch((error) => { log(`[image-text] 图书馆词条没读上：${error?.message ?? error}`); }).finally(() => { loading = null; });

    return loading;
  }

  /** 这段文字像不像图书馆里的哪个梗。返回 null 或 { name, brief, via }。第一次要读文件，最多等 waitMs。 */
  async function match(text, { waitMs = 1500, fuzzy = true } = {}) {
    try {
      if (!idx || Date.now() - checkedAt > recheckMs) {
        const p = refresh();

        if (!idx) {
          let timer;
          await Promise.race([p, new Promise((resolve) => { timer = setTimeout(resolve, Math.max(0, waitMs)); timer.unref?.(); })]);
          clearTimeout(timer);
        }
      }

      if (!idx) return null;

      const norm = normalizeMeme(text).slice(0, 400);

      if (norm.length < 3) return null;

      let best = null;

      for (const it of idx) {
        const via = fuzzyContains(norm, it.n, { fuzzy });

        if (!via) continue;

        const rank = via === 'exact' ? 1 : 0;

        if (!best || rank > best.rank || (rank === best.rank && it.n.length > best.len)) best = { rank, len: it.n.length, via, name: it.name, brief: it.brief };
      }

      return best ? { name: best.name, brief: best.brief, via: best.via } : null;
    } catch { return null; }
  }

  return { match, get size() { return idx?.length ?? 0; } };
}

// ── 对梗：把识别、梗本、图书馆串起来 ────────────────────────────────────────

const LEAD = Object.freeze({ exact: '这张图里的字像是', fuzzy: '这张图里的字有点看不清，像是' });
const SEARCH_HINT = '（这张图里有字，没对上你会的梗；看不懂的话可以先用 search_meme_wiki 查查，梗百科没有就搜一下这个梗）';
const withColon = (s) => (s ? `：${s}` : '');

/** 梗本命中的提示：只用梗本里那条梗自己的字（名字、意思、下一句），不带图里认出来的原文。 */
function bookHint(h) {
  const next = h.role === 'trigger' && h.next ? `，下一句是『${oneLine(h.next, 30)}』` : '';
  const tail = h.role === 'next' ? '那个梗里接的那句' : '那个梗';

  return `（${LEAD[h.via] ?? LEAD.exact}「${oneLine(h.trigger, 20)}」${tail}${withColon(oneLine(h.meaning, 30))}${next}）`;
}

/** 图书馆命中的提示。 */
function libraryHint(h) {
  return `（${LEAD[h.via] ?? LEAD.exact}「${oneLine(h.name, 20)}」那个梗，梗百科里有${withColon(oneLine(h.brief, 40))}）`;
}

/**
 * @param {object} o
 * @param {{ readMany: Function }} o.ocr
 * @param {{ peek: Function }|null} [o.book]        她自己的梗本（src/meme-book.js 的 peek，只看不计数）
 * @param {{ match: Function }|null} [o.library]    图书馆（createLibraryMatcher）
 * @param {function} [o.enabled]                    () => boolean，每次现看（config 热改）
 * @param {function} [o.options]                    () => { maxImages, totalMs, perImageMs, cooldownMs }，每次现看
 */
export function createImageMemeHints({ ocr, book = null, library = null, enabled = () => true, options = () => ({}), now = () => Date.now(), log = () => {} } = {}) {
  const shown = new Map(); // `${会话}|${图片哈希}` → 上次附的时间
  const stats = { messages: 0, images: 0, bookHints: 0, libraryHints: 0, repeats: 0 };

  /**
   * 一条消息里的几张图（Buffer 数组）→ 同样长的数组，每张是要附的那句话（没有就是 ''）。永不抛错、不拖慢：整条最多 totalMs。
   * @param {Buffer[]} buffers
   * @param {{ sessionKey?: string }} [ctx]
   */
  async function hintsFor(buffers, { sessionKey = '' } = {}) {
    const list = Array.isArray(buffers) ? buffers : [];
    const out = list.map(() => '');

    try {
      if (list.length === 0 || !enabled()) return out;

      const opt = options() || {};
      const t0 = Date.now();
      const totalMs = opt.totalMs ?? IMAGE_TEXT_DEFAULTS.totalMs;
      const cooldownMs = opt.cooldownMs ?? IMAGE_TEXT_DEFAULTS.cooldownMs;
      const max = opt.maxImages ?? IMAGE_TEXT_DEFAULTS.maxImages;
      const hashes = list.map((b) => (Buffer.isBuffer(b) && b.length > 0 ? imageHash(b) : ''));
      const tNow = now();
      stats.messages += 1;

      // 这个会话里刚附过的同一张图，不用再认了
      const todo = list.map((b, i) => {
        if (i >= max || !hashes[i]) return null;

        const last = shown.get(`${sessionKey}|${hashes[i]}`);

        if (last !== undefined && tNow - last < cooldownMs) { stats.repeats += 1;

 return null; }

        return b;
      });

      const texts = await ocr.readMany(todo.map((b) => b ?? Buffer.alloc(0)), { max, totalMs, perMs: opt.perImageMs, hashes });

      const seen = []; // 眼睛器官：这条消息里认过的几张

      for (let i = 0; i < list.length; i += 1) {
        const text = todo[i] ? texts[i] : null;

        if (todo[i]) seen.push({ buffer: list[i], read: Boolean(text), match: '' });

        if (!text) continue;

        stats.images += 1;
        let hint = '';
        const b = book?.peek ? book.peek(text) : null;

        if (b) { hint = bookHint(b); stats.bookHints += 1; } else if (library) {
          const l = await library.match(text, { waitMs: Math.max(0, totalMs - (Date.now() - t0)) });

          if (l) { hint = libraryHint(l); stats.libraryHints += 1; }
        }

        // 2026-10-31 老大：没对上的，提醒她们可以去查——只在图里认出不少字（像是一句话 / 一个梗）时提，不转述图里写了什么
        if (!hint && opt.searchHint !== false && (String(text).match(/[一-鿿]/g) || []).length >= 4) {
          hint = SEARCH_HINT;
          stats.searchHints = (stats.searchHints || 0) + 1;
        }

        if (!hint) continue;

        // 2026-11-05 老大问「她们用上了吗」：附上的没留痕，查不出来；记一笔是哪一种（不记图里的字、不记会话）
        log(`[image-text] 图里认出字，附了一句：${hint === SEARCH_HINT ? '提醒可以去查' : b ? '对上梗本' : '对上图书馆'}`);
        seen.at(-1).match = hint === SEARCH_HINT ? 'search' : (b ? 'book' : 'library');
        out[i] = hint;
        shown.set(`${sessionKey}|${hashes[i]}`, now());
      }

      while (shown.size > 800) shown.delete(shown.keys().next().value);
      noteRead(seen, { ms: Date.now() - t0 });
    } catch (error) {
      log(`[image-text] 对梗出错：${error?.message ?? error}`);
    }

    return out;
  }

  return { hintsFor, stats: () => ({ ...stats, shown: shown.size }) };
}
