// 见过的表情（表情本）：两个女儿各一本，存在各自脑子的 最近/见过的表情.json（2026-10-29 主人）。
//
// 为什么要有：老大说「同一张表情包第二次发出来，姐妹俩都像第一次见一样」。
//   - 姐姐：sister.mjs 按 imageKey 去重，但同一会话里第二次只说「你看过了」，换会话就清空（st.seenImages）；
//   - 小鲸鱼：消息里只有「[图片]」「[表情:…]」，看完没地方记，也不知道跟上次是同一张。
// 现在：按 image-view.js 的 imageKey 记（表情按 emoji_id，图按文件名里的 md5；只记这两种稳定的，
// 「u:地址」那种每次发都不一样，不记）。每张记：第一次 / 最近见到的时间、见过几次、第一次是谁发的（显示名，不存号码）、
// 她自己写的一句印象（note，≤60 字，可以改、可以清空）。最多 2000 张，按最近见到的时间淘汰；写文件先写临时文件再改名。
//
// 计数：每条消息只算一次（按消息号去重，entry.msgs 记最近 20 条消息号 → 第几次见到）。
// 「见过 N 次」= 这条消息之前见过几次；第一次见到（N=0）又没有印象的，消息里保持原样。
// 印象：她自己写的优先；没写过的，如果表情库（state/stickers.json：md5 / resId / id）里对得上，用那边的备注当印象。
//
// 姐姐那边两个进程会写同一个文件（sister.mjs 计数、qq-mcp.mjs 记印象），所以写之前都先读盘合并（mergeStickerBooks），
// 计数攒一会儿再写（flushMs），记印象当场写。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { imageKey, emojiIdFromFileName, segImageRef } from './image-view.js';
import { faceLabel } from './qq-face.js'; // 2026-10-30 老大：黄豆小表情（face 段）也能记印象，key 写成 s:<编号>

export const STICKER_BOOK_FILE_NAME = '见过的表情.json';
export const STICKER_BOOK_MAX = 2000;
export const STICKER_NOTE_MAX = 60;
const MSGS_PER_ENTRY = 20;

/** 两边共用的工具名、说明、参数说明（小鲸鱼 src/mcp-snowluma-safe.js，姐姐 sister/qq-mcp.mjs）。 */
export const STICKER_MEMO_TOOL = Object.freeze({
  name: 'qq_remember_sticker',
  description: '这张表情（或图）是什么意思，记一句，下次再见到就直接想起来。messageId 是那条消息的消息号；一条里有好几张就用 index 选第几张（从 1 数，不填就是第一张）。note 写你看懂的意思，60 字以内，比如「狗头保命，开玩笑时用」；想改就再记一次，想清掉就把 note 写成空的。不懂的梗可以先搜一下再记。QQ 自带的黄豆小表情（消息里写成「[表情:捂脸]」那种）也能记，比如「老大发捂脸是在笑我，不是难过」；它们排在图片和商城表情后面数。',
  messageIdDescribe: '那条消息的消息号',
  noteDescribe: '一句话印象，60 字以内；写空的就是清掉',
  indexDescribe: '那条消息里的第几张图 / 表情，从 1 数（先数图片和商城表情，再数黄豆小表情），不填就是第一张'
});

/** 一个人的表情本放在哪：脑子/最近/见过的表情.json（brain 来自 src/brains.js 的 brainOf）。 */
export function stickerBookFile(brain) {
  return path.join(brain.recent, STICKER_BOOK_FILE_NAME);
}

/** 只记稳定的 key：e:（表情 emoji_id）、f:（文件名，QQ 给的是内容摘要式的名字）、s:（黄豆小表情 face 段的编号）。 */
export function isTrackableStickerKey(key) {
  return /^[efs]:\S+$/.test(String(key ?? ''));
}

/** 黄豆小表情（face 段）的 key：s:<编号>；编号不是非负整数返回 ''。 */
export function faceStickerKey(id) {
  const s = String(id ?? '').trim();

  return /^(?:0|[1-9]\d{0,9})$/.test(s) ? `s:${s}` : '';
}

/** 存好的媒体（{ kind, file, url, emojiId }）→ key；不是图 / 表情、或 key 不稳定的返回 ''。face 媒体 → s:<编号>。 */
export function stickerKeyOfMedia(m) {
  if (m?.kind === 'face') return faceStickerKey(m.faceId);

  if (!m || (m.kind !== 'image' && m.kind !== 'sticker')) return '';

  const file = String(m.file ?? '');
  const key = imageKey({ url: String(m.url ?? ''), file, emojiId: String(m.emojiId ?? '') || emojiIdFromFileName(file) });

  return isTrackableStickerKey(key) ? key : '';
}

/** QQ 消息段（image / mface / face）→ { key, sticker }；记不了的返回 null。face 段的 key 是 s:<编号>，只在她记过印象时才显示（不计次数）。 */
export function stickerRefOfSeg(seg) {
  if (seg?.type === 'face') {
    const key = faceStickerKey(seg?.data?.id);

    return key ? { key, sticker: true } : null;
  }

  const ref = segImageRef(seg);

  if (!ref || !isTrackableStickerKey(ref.key)) return null;

  return { key: ref.key, sticker: Boolean(ref.sticker) };
}

/** 印象：压成一行、去掉方括号（免得把「[表情：…]」提前收尾）、按字截到 60。返回 { note, cut }。 */
export function cleanStickerNote(value) {
  const flat = String(value ?? '')
    .replaceAll(/\s+/g, ' ')
    .replaceAll(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\uFEFF]/g, '')
    .replaceAll(/[[【]/g, '（').replaceAll(/[\]】]/g, '）')
    .trim();
  const chars = [...flat];

  return { note: chars.slice(0, STICKER_NOTE_MAX).join('').trim(), cut: chars.length > STICKER_NOTE_MAX };
}

/** 谁发的：只留显示名；空的、纯数字（多半是 QQ 号）都不要。 */
export function cleanStickerFrom(name) {
  const s = String(name ?? '').replaceAll(/\s+/g, ' ').replaceAll(/[\u0000-\u001F]/g, '').trim();

  if (!s || /^\d{5,}$/.test(s)) return '';

  return [...s.replaceAll(/\d{5,}/g, '')].slice(0, 20).join('').trim();
}

// ── 表情库里的名字 ──────────────────────────────────────────────────────────

/** 表情库（sticker-lib 的条目数组）→ Map：'md5:<小写>' / 'id:<小写>' → 名字（desc，没有就用 localNote）。 */
export function stickerLibraryIndex(entries) {
  const map = new Map();

  for (const e of Array.isArray(entries) ? entries : []) {
    if (!e || typeof e !== 'object') continue;

    const name = cleanStickerNote(e.desc || e.localNote || '').note;

    if (!name) continue;

    const md5 = String(e.md5 || '').trim().toLowerCase();

    if (/^[0-9a-f]{32}$/.test(md5) && !map.has(`md5:${md5}`)) map.set(`md5:${md5}`, name);

    for (const id of [e.id, e.resId, e.emoji_id]) {
      const v = String(id || '').trim().toLowerCase();

      if (v && !map.has(`id:${v}`)) map.set(`id:${v}`, name);
    }
  }

  return map;
}

/** 这张表情在表情库里叫什么：e:<id> 对 id / resId；f:<文件名> 里的 32 位 md5 对 md5（再对一次 id）。 */
export function stickerLibraryName(index, key) {
  if (!index?.size) return '';

  const k = String(key ?? '');

  if (k.startsWith('e:')) {
    const id = k.slice(2);

    return index.get(`id:${id}`) || (/^[0-9a-f]{32}$/.test(id) ? index.get(`md5:${id}`) || '' : '');
  }

  if (k.startsWith('f:')) {
    const body = k.slice(2);
    const md5 = /[0-9a-f]{32}/.exec(body)?.[0];

    return (md5 && index.get(`md5:${md5}`)) || index.get(`id:${body.replace(/\.(?:gif|png|jpe?g|webp)$/, '')}`) || '';
  }

  return '';
}

// ── 本子本身（纯函数，测试直接用） ─────────────────────────────────────────────

export function emptyStickerBook() {
  return { version: 1, items: {} };
}

function normEntry(raw) {
  const e = raw && typeof raw === 'object' ? raw : {};
  const msgs = {};

  for (const [id, n] of Object.entries(e.msgs && typeof e.msgs === 'object' ? e.msgs : {})) if (Number(n) > 0) msgs[String(id)] = Math.floor(Number(n));

  return {
    firstSeenAt: Number(e.firstSeenAt) || 0,
    lastSeenAt: Number(e.lastSeenAt) || 0,
    count: Math.max(0, Math.floor(Number(e.count) || 0)),
    firstFrom: cleanStickerFrom(e.firstFrom),
    note: cleanStickerNote(e.note).note,
    noteAt: Number(e.noteAt) || 0,
    msgs
  };
}

/** 读进来的东西（可能是坏的、旧的）→ 规整的本子。 */
export function normalizeStickerBook(raw) {
  const book = emptyStickerBook();
  const items = raw && typeof raw === 'object' && raw.items && typeof raw.items === 'object' ? raw.items : {};

  for (const [key, e] of Object.entries(items)) if (isTrackableStickerKey(key)) book.items[key] = normEntry(e);

  return book;
}

/** 消息号 → 字符串；没有（null / undefined / 空串）就是 ''。 */
const msgKey = (v) => (v === null || v === undefined || v === '' ? '' : String(v));

function trimMsgs(msgs) {
  const ids = Object.keys(msgs);

  if (ids.length <= MSGS_PER_ENTRY) return msgs;

  const keep = ids.sort((a, b) => msgs[a] - msgs[b]).slice(-MSGS_PER_ENTRY);

  return Object.fromEntries(keep.map((id) => [id, msgs[id]]));
}

/**
 * 见到一次：msgId 已经算过的不再加（返回那次的「之前见过几次」）；没有 msgId 的不计数、只查。
 * 返回 { prior, counted }：prior = 这条消息之前见过几次。
 */
export function observeSticker(book, key, { msgId = null, from = '', now = Date.now() } = {}) {
  if (!isTrackableStickerKey(key)) return { prior: 0, counted: false };

  const id = msgKey(msgId);
  const cur = book.items[key];

  if (!id) return { prior: cur ? cur.count : 0, counted: false };
  if (cur && cur.msgs[id]) return { prior: cur.msgs[id] - 1, counted: false };

  const e = cur || normEntry({ firstSeenAt: now, firstFrom: from });
  const prior = e.count;
  e.count += 1;
  e.lastSeenAt = now;

  if (!e.firstSeenAt) e.firstSeenAt = now;
  if (!e.firstFrom) e.firstFrom = cleanStickerFrom(from);

  e.msgs[id] = e.count;
  e.msgs = trimMsgs(e.msgs);
  // 重新插到最后：Object 的键顺序就是「最近见到」的顺序，淘汰时省一次排序
  delete book.items[key];
  book.items[key] = e;

  return { prior, counted: true };
}

/** 只查不计：这条消息（msgId）看到这张时，之前见过几次 + 她的印象。 */
export function stickerSeenInfo(book, key, msgId = null) {
  const e = book.items[String(key ?? '')];

  if (!e) return { prior: 0, note: '', count: 0, firstFrom: '' };

  const id = msgKey(msgId);
  const prior = id && e.msgs[id] ? e.msgs[id] - 1 : e.count;

  return { prior, note: e.note, count: e.count, firstFrom: e.firstFrom };
}

/** 记 / 改 / 清印象。没见过的也建一条（她是看着这张记的，至少算见过一次）。返回 { entry, cut }。 */
export function setStickerNote(book, key, note, { from = '', now = Date.now() } = {}) {
  if (!isTrackableStickerKey(key)) throw new Error('这张图认不出是哪一张（没有固定的编号），记不了');

  const { note: clean, cut } = cleanStickerNote(note);
  const e = book.items[key] || normEntry({ firstSeenAt: now, lastSeenAt: now, count: 1, firstFrom: from });

  if (!e.count) e.count = 1;

  e.note = clean;
  e.noteAt = now;
  book.items[key] = e;

  return { entry: e, cut };
}

/** 超过上限就按最近见到的时间淘汰最旧的。 */
export function pruneStickerBook(book, max = STICKER_BOOK_MAX) {
  const keys = Object.keys(book.items);

  if (keys.length <= max) return 0;

  const drop = keys.sort((a, b) => (book.items[a].lastSeenAt || book.items[a].noteAt) - (book.items[b].lastSeenAt || book.items[b].noteAt)).slice(0, keys.length - max);

  for (const k of drop) delete book.items[k];

  return drop.length;
}

/** 同一张表情的两条记录合成一条：次数取大的、消息号并起来、时间取早 / 晚、第一次是谁发的跟着更早的那条、印象取后写的。 */
function mergeStickerEntry(x, y) {
  const later = (y.noteAt || 0) >= (x.noteAt || 0) ? y : x;
  const firsts = [x.firstSeenAt, y.firstSeenAt].filter(Boolean);
  const xFirst = Boolean(x.firstSeenAt) && (!y.firstSeenAt || x.firstSeenAt <= y.firstSeenAt);
  return {
    firstSeenAt: firsts.length > 0 ? Math.min(...firsts) : 0,
    lastSeenAt: Math.max(x.lastSeenAt || 0, y.lastSeenAt || 0),
    count: Math.max(x.count || 0, y.count || 0),
    firstFrom: (xFirst ? x.firstFrom || y.firstFrom : y.firstFrom || x.firstFrom) || '',
    note: later.note || '',
    noteAt: later.noteAt || 0,
    msgs: trimMsgs({ ...x.msgs, ...y.msgs })
  };
}

/** 两份合起来（两个进程各写各的）：次数取大的、消息号并起来、时间取早 / 晚、印象取后写的那份。 */
export function mergeStickerBooks(a, b) {
  const out = emptyStickerBook();
  const keys = new Set([...Object.keys(a?.items || {}), ...Object.keys(b?.items || {})]);

  for (const key of keys) {
    const x = a?.items?.[key];
    const y = b?.items?.[key];

    if (!x || !y) { out.items[key] = normEntry(x || y); continue; }

    out.items[key] = mergeStickerEntry(x, y);
  }

  // 按最近见到排回去（淘汰、「最近」的顺序都靠它）
  const sorted = Object.keys(out.items).sort((p, q) => (out.items[p].lastSeenAt || 0) - (out.items[q].lastSeenAt || 0));

  return { version: 1, items: Object.fromEntries(sorted.map((k) => [k, out.items[k]])) };
}

/**
 * 消息里这张表情 / 图该显示成什么：
 *   见过、记过   →「[表情：见过 N 次，你记的：……]」（第一次见到但记过 / 表情库里有名字的 →「[表情：你记的：……]」）
 *   见过、没记   →「[表情：见过 N 次，你还没记它是什么]」（QQ 自带名字的在后面带一句）
 *   第一次见、没记 → ''（调用方保持原样）
 */
export function stickerLabel({ prior = 0, note = '', sticker = true, summary = '' } = {}) {
  const word = sticker ? '表情' : '图片';
  const times = prior > 0 ? `见过 ${prior} 次，` : '';

  if (note) return `[${word}：${times}你记的：${note}]`;
  if (prior <= 0) return '';

  const s = cleanStickerNote(String(summary || '').replaceAll(/^\[|\]$/g, '')).note;
  const named = s && !/^(?:图片|动画表情|表情)$/.test(s) ? `（QQ 上叫「${s}」）` : '';

  return `[${word}：见过 ${prior} 次，你还没记它是什么${named}]`;
}

// ── 带文件的仓库 ────────────────────────────────────────────────────────────

function readBook(file) {
  try {
    let text = fs.readFileSync(file, 'utf8');

    if (text.codePointAt(0) === 0xfe_ff) text = text.slice(1);

    return normalizeStickerBook(JSON.parse(text));
  } catch (error) {
    if (error?.code === 'ENOENT') return emptyStickerBook();
    // 一时读不动（被别的程序占着）：报错，这次不写，免得拿空本子盖掉
    if (!(error instanceof SyntaxError)) throw error;

    // 内容坏了：不当空本子覆盖，先把坏文件挪开留着
    try { fs.renameSync(file, `${file}.bad-${Date.now()}`); } catch { /* 挪不动就算了 */ }

    return emptyStickerBook();
  }
}

function writeBook(file, book) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;

  try {
    fs.writeFileSync(tmp, `${JSON.stringify(book, null, 1)  }\n`, 'utf8');

    for (let i = 0; ; i += 1) {
      try { fs.renameSync(tmp, file); break; } catch (error) {
        // Windows 上目标正被别的进程打开时会 EPERM / EBUSY，退避重试几次
        if (i >= 3 || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error;

        try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (i + 1)); } catch { /* 等不了就直接重试 */ }
      }
    }
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* 没有就算了 */ }

    throw error;
  }
}

/**
 * 一个人的表情本。
 *   file      本子文件（stickerBookFile(brainOf(...))）
 *   library   () => 表情库条目数组（取名字用；不传就没有）
 *   flushMs   计数攒多久写一次盘（0 = 每次都当场写；记印象总是当场写）
 *   log       出错时说一声
 * 方法：
 *   observe(ref, { msgId, from })  见到一次（ref 是 { key, sticker, summary }），返回显示用的 label（第一次见又没印象就是 ''）
 *   labelFor(ref, msgId)          只查不计，返回 label
 *   info(key, msgId)              只查不计，返回 { prior, note（含表情库名字）, ownNote, count, firstFrom }
 *   remember(key, note, { from }) 记 / 改 / 清印象，当场写盘，返回 { entry, cut }
 *   flush()                       把攒着的计数写下去
 */
export function createStickerMemory({ file, library = null, flushMs = 3000, max = STICKER_BOOK_MAX, now = () => Date.now(), log = () => {} } = {}) {
  let book = emptyStickerBook();
  let loadedMtime = -1;
  let dirty = false;
  let timer = null;
  let libCache = { src: null, index: new Map() };

  const mtimeOf = () => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };

  /** 盘上的比内存新（另一个进程写过）就合进来。 */
  function refresh() {
    const m = mtimeOf();

    if (m === loadedMtime) return;

    const disk = readBook(file);
    book = dirty ? mergeStickerBooks(disk, book) : disk;
    loadedMtime = m;
  }

  function libraryIndex() {
    if (typeof library !== 'function') return libCache.index;

    let src;

    try { src = library(); } catch { src = null; }

    if (src !== libCache.src) libCache = { src, index: stickerLibraryIndex(src) };

    return libCache.index;
  }

  function writeNow() {
    try {
      const disk = readBook(file);
      book = mergeStickerBooks(disk, book);
      pruneStickerBook(book, max);
      writeBook(file, book);
      loadedMtime = mtimeOf();
      dirty = false;
    } catch (error) { log(`表情本没写下去：${error?.message ?? error}`); }
  }

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }

    if (dirty) writeNow();
  }

  function scheduleFlush() {
    dirty = true;

    if (!Number.isFinite(flushMs) || flushMs <= 0) { writeNow(); return; }

    if (timer) return;

    timer = setTimeout(() => { timer = null; flush(); }, flushMs);
    timer.unref?.();
  }

  function info(key, msgId = null) {
    refresh();
    const s = stickerSeenInfo(book, key, msgId);
    const libName = s.note ? '' : stickerLibraryName(libraryIndex(), key);

    return { ...s, ownNote: s.note, note: s.note || libName };
  }

  function labelFor(ref, msgId = null) {
    if (!ref || !isTrackableStickerKey(ref.key)) return '';

    const s = info(ref.key, msgId);

    // 黄豆小表情：只在她记过印象时才改写（「[表情:捂脸，你记的：……]」）；没记过保持原样，不报「见过几次」
    if (ref.key.startsWith('s:')) return s.note ? `${faceLabel(ref.key.slice(2)).slice(0, -1)}，你记的：${s.note}]` : '';

    return stickerLabel({ prior: s.prior, note: s.note, sticker: ref.sticker !== false, summary: ref.summary });
  }

  function observe(ref, { msgId = null, from = '' } = {}) {
    if (!ref || !isTrackableStickerKey(ref.key)) return '';

    // 黄豆小表情天天见，不计次数（免得把本子撑满、把真正的表情包挤掉）；只查她记过的印象
    if (ref.key.startsWith('s:')) return labelFor(ref, msgId);

    refresh();
    const r = observeSticker(book, ref.key, { msgId, from, now: now() });

    if (r.counted) {
      if (Object.keys(book.items).length > max) pruneStickerBook(book, max);

      scheduleFlush();
    }

    return labelFor(ref, msgId);
  }

  function remember(key, note, { from = '' } = {}) {
    refresh();
    const r = setStickerNote(book, key, note, { from, now: now() });
    dirty = true;
    flush();

    return r;
  }

  return {
    observe, labelFor, info, remember, flush,
    get size() { refresh(); return Object.keys(book.items).length; }
  };
}

/** 表情库文件（state/stickers.json）按修改时间缓存着读；读不到就当没有。给 createStickerMemory 的 library 用。 */
export function stickerLibraryReader(files, loader) {
  const list = (Array.isArray(files) ? files : [files]).filter(Boolean);
  let cache = { sig: '', entries: [] };

  return () => {
    const sig = list.map((f) => { try { return `${f}:${fs.statSync(f).mtimeMs}`; } catch { return `${f}:0`; } }).join('|');

    if (sig === cache.sig) return cache.entries;

    const entries = [];

    for (const f of list) { try { entries.push(...(loader ? loader(f) : JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')))); } catch { /* 没有库就算了 */ } }

    cache = { sig, entries };

    return entries;
  };
}
