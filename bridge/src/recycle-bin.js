// 回收站（2026-10-31 老大定的三件事：①放进控制台能看、能还原 ②进私人备份 ③超过 30 天自动删）。
//
// 回收站其实有两处，这里把它们合成「两人各一份」的一个视图：
//   · state/memory-recycle/<北京时间>.json（src/memory-recycle.js）：小鲸鱼的 qq_memory_clear / qq_memory_remove 清掉的话题 / 想说的话 / 印象，
//     以及两人梗本里划掉的梗（key 是 meme:whale / meme:sister）。归谁：梗按 key，其余都是小鲸鱼的（姐姐没有这套工具）。
//   · 图书馆书架的回收站（核心 digital-life-library 的 shelf/trash.json + trash/）：书架管理员（姐姐）拿下书架的书，显示在姐姐这一边。
//     列表直接读 trash.json（只读）；还原和清理走核心自己的命令行（shelf restore / shelf purge-trash），不绕过核心的锁。
//
// 还原的规矩：原位置已经有同名的内容就**不覆盖**，报出来，那一条留在回收站里；放回去的从回收站拿掉。
// 清理的规矩：超过 30 天真删；只记数量和类型到日志，不记内容。
// 写操作（还原）的令牌 + confirm:true 由 src/daughters-console.js 的路由管；这个模块只管做事。
// 这里的说明文字只给老大看，不进她们的提示和工具说明。
import fs from 'node:fs';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { RECYCLE_DAYS, listRecycle, readRecycle, purgeExpired, updateRecycle, recycleKind } from './memory-recycle.js';
import { maskNumbers } from './daughters-ear.js';

const DAY = 24 * 3600e3;
export const RECYCLE_WHOS = Object.freeze(['fish', 'sister']);
const NAME_RE = /^\d{8}-\d{6}-\d{3}(?:-\d+)?\.json$/;
const BOOK_ID_RE = /^b-[0-9a-f]{6,16}$/;
const UNSAFE_KEYS = new Set(['__proto__', 'constructor', 'prototype']);
const CATEGORY_LABEL = { activeTopic: '在聊的话题', pendingThought: '想说的话', memberImpression: '对群友的印象', all: '全部（话题、想说的话、印象）', 梗本: '梗本' };
const PREVIEW_LINES = 8;

const clip = (s, n) => { const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim();

 return [...t].length > n ? `${[...t].slice(0, n - 1).join('')}…` : t; };

/** 梗本的 key（meme:whale / meme:sister）→ 谁；别的（轻量记忆）都是小鲸鱼的。 */
export const recycleWho = (key) => (String(key || '') === 'meme:sister' ? 'sister' : 'fish');

/** 一份里「删了什么」的几行摘要（给老大看；长数字打码，每行截短）。 */
function previewOf(removed = {}) {
  const lines = [];
  const mem = removed?.memes;

  for (const m of Array.isArray(mem) ? mem : []) lines.push(`梗：${clip(m?.trigger, 30)}${m?.next ? ` → ${clip(m.next, 20)}` : ''}${m?.meaning ? `（${clip(m.meaning, 40)}）` : ''}`);
  for (const t of Array.isArray(removed?.activeTopics) ? removed.activeTopics : []) lines.push(`话题：${clip(t?.text, 60)}`);
  for (const t of Array.isArray(removed?.pendingThoughts) ? removed.pendingThoughts : []) lines.push(`想说的话：${clip(t?.text, 60)}`);

  const mi = removed?.memberImpressions;

  if (mi && typeof mi === 'object') {
    for (const names of Object.values(mi)) {
      for (const [name, imp] of Object.entries(names && typeof names === 'object' ? names : {})) {
        const traits = Array.isArray(imp?.traits) ? imp.traits.join('、') : '';
        const text = traits || (typeof imp === 'string' ? imp : String(imp?.summary ?? imp?.impression ?? imp?.text ?? ''));
        lines.push(`印象：${clip(name, 20)}${text ? `——${clip(text, 50)}` : ''}`);
      }
    }
  }

  const shown = lines.slice(0, PREVIEW_LINES).map((l) => maskNumbers(l));

  if (lines.length > PREVIEW_LINES) shown.push(`……还有 ${lines.length - PREVIEW_LINES} 条`);

  return shown;
}

function howOf(kind, action, category) {
  if (kind === 'meme') return '划掉了一个梗（梗本里「这个我记错了」）';
  if (action === 'clear') return category && category !== 'all' ? `清空了「${CATEGORY_LABEL[category] || category}」` : '清空了记忆（话题、想说的话、所有会话里的印象）';

  return `删了一条「${CATEGORY_LABEL[category] || category}」`;
}

const daysLeftOf = (at, now, days) => Math.max(0, Math.ceil((at + days * DAY - now) / DAY));

// ── 书架回收站（只读 trash.json；还原 / 清理走核心的命令行）──────────────────────

function defaultExec(cmd, args, opts) {
  return new Promise((resolve) => {
    try {
      execFile(cmd, args, { ...opts, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => resolve({ code: error ? (Number(error.code) || 1) : 0, stdout: String(stdout || ''), error }));
    } catch (error) { resolve({ code: 1, stdout: '', error }); }
  });
}

/**
 * @param {object} o
 * @param {string} o.dataHome 图书馆数据目录（library/data）
 * @param {string} [o.repo]   核心仓库（E:\digital-life-library）
 * @param {string} [o.python]
 * @param {Function} [o.exec] 测试注入：(cmd, args, opts) => Promise<{ code, stdout }>
 */
export function createShelfTrash({ dataHome, repo = '', python = 'python', exec = defaultExec, env = {}, timeoutMs = 30_000 } = {}) {
  if (!dataHome) throw new Error('createShelfTrash 要 dataHome');

  const trashFile = path.join(dataHome, 'shelf', 'trash.json');
  const childEnv = { ...env, PYTHONPATH: [repo, env.PYTHONPATH].filter(Boolean).join(path.delimiter), PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };

  async function cli(args) {
    const r = await exec(python, ['-X', 'utf8', '-m', 'dlolib', '--home', dataHome, '--json', ...args], { env: childEnv, timeout: timeoutMs });
    let json = null;

    try { json = JSON.parse(String(r.stdout || '').trim()); } catch { /* 读不懂 */ }

    return { code: r.code, json };
  }

  /** 回收站里的书（读不到就是空）。removedAt 是核心写的 ISO 时间（UTC）。 */
  function list() {
    let j;

    try { j = JSON.parse(fs.readFileSync(trashFile, 'utf8')); } catch { return []; }

    return (Array.isArray(j?.books) ? j.books : []).map((b) => ({
      id: String(b.id || ''), title: String(b.title || ''), author: String(b.author || ''), chars: Number(b.chars) || 0, category: String(b.category || ''),
      removedBy: String(b.removedBy || ''), removedAt: Date.parse(String(b.removedAt || '')) || 0, bookmarks: Array.isArray(b.bookmarks) ? b.bookmarks.length : 0
    })).filter((b) => BOOK_ID_RE.test(b.id));
  }

  async function restore(id) {
    if (!BOOK_ID_RE.test(String(id))) return { ok: false, error: '书的编号不对' };

    const r = await cli(['shelf', 'restore', '--', String(id)]);

    if (!r.json) return { ok: false, error: '图书馆那边没有回应（命令行起不来）' };

    return r.json.ok === false ? { ok: false, error: String(r.json.error || '没放回去'), conflict: /已经有/.test(String(r.json.error || '')) } : { ok: true, book: String(r.json.book || '') };
  }

  async function purge(days = RECYCLE_DAYS) {
    const r = await cli(['shelf', 'purge-trash', '--days', String(Math.max(1, Math.floor(Number(days)) || RECYCLE_DAYS))]);

    if (!r.json || r.json.ok === false) return { ok: false, purged: 0 };

    return { ok: true, purged: Number(r.json.purged) || 0 };
  }

  return { list, restore, purge, trashFile };
}

// ── 轻量记忆还原（纯逻辑：状态访问器递进来，测试里用假的）────────────────────────

/**
 * 把一份回收站里的话题 / 想说的话 / 印象放回去。同样的内容（话题和想说的话按原文，印象按名字）已经在了就不覆盖。
 * @param {{ getState: (key: string) => object, save: () => void }} social
 * @returns {{ restored: object, conflicts: Array<{type, label, reason}>, left: object }} left：没放回去的，形状跟 removed 一样
 */
export function restoreSocialInto(social, entry) {
  const removed = entry?.removed && typeof entry.removed === 'object' ? entry.removed : {};
  const restored = { activeTopics: 0, pendingThoughts: 0, memberImpressions: 0 };
  const conflicts = [];
  const left = {};
  const keepLeft = (field, item) => { (left[field] ||= []).push(item); };

  for (const [field, label] of [['activeTopics', '话题'], ['pendingThoughts', '想说的话']]) {
    const list = Array.isArray(removed[field]) ? removed[field] : [];

    if (list.length === 0) continue;

    let st = null;

    try { st = social.getState(entry.key); } catch { st = null; }

    if (!st) { for (const t of list) { keepLeft(field, t); conflicts.push({ type: label, label: maskNumbers(clip(t?.text, 30)), reason: '原来的会话找不到了' }); }

 continue; }

    if (!Array.isArray(st[field])) st[field] = [];

    const have = new Set(st[field].map((t) => String(t?.text ?? '')));

    for (const t of list) {
      const text = String(t?.text ?? '');

      if (have.has(text)) { keepLeft(field, t); conflicts.push({ type: label, label: maskNumbers(clip(text, 30)), reason: '原来的位置已经有同样的了' }); continue; }

      st[field].push(t);
      have.add(text);
      restored[field] += 1;
    }
  }

  const mi = removed.memberImpressions && typeof removed.memberImpressions === 'object' ? removed.memberImpressions : {};

  for (const [ck, names] of Object.entries(mi)) {
    let conv = null;

    try { conv = social.getState(ck); } catch { conv = null; }

    for (const [name, imp] of Object.entries(names && typeof names === 'object' ? names : {})) {
      const miss = (reason) => { ((left.memberImpressions ||= {})[ck] ||= {})[name] = imp; conflicts.push({ type: '印象', label: maskNumbers(clip(name, 20)), reason }); };

      if (!conv) { miss('原来的会话找不到了'); continue; }

      if (UNSAFE_KEYS.has(name)) { miss('名字不合法'); continue; }

      if (!conv.memberImpressions || typeof conv.memberImpressions !== 'object') conv.memberImpressions = {};
      if (Object.hasOwn(conv.memberImpressions, name)) { miss('原来的位置已经有这个人的印象了'); continue; }

      conv.memberImpressions[name] = imp;
      restored.memberImpressions += 1;
    }
  }

  if (restored.activeTopics + restored.pendingThoughts + restored.memberImpressions > 0) social.save();

  return { restored, conflicts, left };
}

// ── 合起来 ──────────────────────────────────────────────────────────────────

/**
 * @param {object} o
 * @param {string} o.dir 轻量记忆回收站目录（state/memory-recycle）
 * @param {object} [o.social]  { getState, save }（小鲸鱼的轻量记忆）
 * @param {{fish?: {restore: Function}, sister?: {restore: Function}}} [o.memes] 两人的梗本
 * @param {object} [o.shelf]   createShelfTrash(...) 的结果
 * @param {number} [o.days]    留几天（默认 30）
 * @param {() => number} [o.now]    本机毫秒
 * @param {() => number} [o.skewMs] 本机时钟比真实时间快多少毫秒（书架的时间是真实时间，换成本机毫秒再跟别的一起算，页面按 meta 的 skewMs 校成北京时间）
 * @param {Function} [o.log]
 */
export function createRecycleBin({ dir, social = null, memes = {}, shelf = null, days = RECYCLE_DAYS, now = () => Date.now(), skewMs = () => 0, log = () => {} } = {}) {
  if (!dir) throw new Error('recycle-bin 要 dir');

  const keepDays = Number(days) > 0 ? Number(days) : RECYCLE_DAYS;
  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };

  /** 一个人的回收站：列表（新的在前）。 */
  function list(who) {
    if (!RECYCLE_WHOS.includes(who)) return { ok: false, error: 'who 要是 fish 或 sister' };

    const t = now();
    const items = [];

    for (const x of listRecycle(dir, { limit: 100_000 })) {
      if (x.broken) {
        let at = 0;

        try { at = fs.statSync(path.join(dir, x.file)).mtimeMs; } catch { /* 没了 */ }

        if (who === 'fish') items.push({ id: x.file, kind: 'broken', who: 'fish', broken: true, how: '这一份读不出来（文件坏了）', at, daysLeft: daysLeftOf(at, t, keepDays), preview: [], counts: {} });

        continue;
      }

      if (recycleWho(x.key) !== who) continue;

      const kind = recycleKind(x.key);
      const full = readRecycle(dir, x.file);

      items.push({
        id: x.file, kind, who, action: x.action, category: x.category, categoryLabel: CATEGORY_LABEL[x.category] || x.category,
        how: howOf(kind, x.action, x.category), by: '她自己（用自己的工具）', where: kind === 'meme' ? '梗本' : maskNumbers(x.key),
        at: x.at, atBj: x.atBj, expiresAt: x.at + keepDays * DAY, daysLeft: daysLeftOf(x.at, t, keepDays),
        counts: x.counts, preview: previewOf(full?.removed)
      });
    }

    let shelfInfo = null;

    if (who === 'sister' && shelf) {
      try {
        for (const raw of shelf.list()) {
          const b = { ...raw, removedAt: raw.removedAt + skew() };

          items.push({
            id: `shelf:${b.id}`, kind: 'shelf', who, action: 'remove', category: b.category, categoryLabel: '书架',
            how: `拿下了书架（${b.removedBy === 'sister' ? '姐姐自己' : b.removedBy === 'owner' ? '老大' : b.removedBy || '不知道谁'}）`, by: b.removedBy === 'owner' ? '老大' : '姐姐（书架管理员）',
            where: '图书馆书架', at: b.removedAt, atBj: '', expiresAt: b.removedAt + keepDays * DAY, daysLeft: daysLeftOf(b.removedAt, t, keepDays),
            counts: { books: 1 }, preview: [`《${clip(b.title, 40)}》${b.author ? ` ${clip(b.author, 20)}` : ''}　${b.chars} 字${b.bookmarks ? `　书签 ${b.bookmarks} 个` : ''}（读到哪、书签都还留着）`]
          });
        }

        shelfInfo = { ok: true };
      } catch (error) { shelfInfo = { ok: false, reason: `暂时读不到书架的回收站：${clip(error?.message ?? error, 80)}` }; }
    }

    items.sort((a, b) => (b.at || 0) - (a.at || 0));

    return { ok: true, who, now: t, days: keepDays, total: items.length, items, shelf: shelfInfo, note: items.length > 0 ? '' : '回收站是空的' };
  }

  async function restoreMemes(who, file, entry) {
    const book = memes[who];

    if (!book || typeof book.restore !== 'function') return [503, { ok: false, error: '这个人的梗本这会儿接不上，没有放回去' }];

    const all = Array.isArray(entry.removed?.memes) ? entry.removed.memes : [];
    const leftMemes = [];
    const conflicts = [];
    let restored = 0;

    for (const m of all) {
      try { book.restore(m); restored += 1; } catch (error) {
        leftMemes.push(m);
        conflicts.push({ type: '梗', label: clip(m?.trigger, 30), reason: error?.conflict ? '原来的位置已经有同名的梗了' : clip(error?.message ?? error, 60) });
      }
    }

    return finishRestore(file, restored, conflicts, { removed: leftMemes.length > 0 ? { memes: leftMemes } : {} });
  }

  function finishRestore(file, restored, conflicts, { removed }) {
    const upd = updateRecycle(dir, file, removed);
    const stillThere = Boolean(upd?.left);

    if (restored === 0) {
      return [409, { ok: false, restored: 0, conflicts, kept: true, error: `原来的位置已经有同名的了，没有覆盖，还留在回收站里（${conflicts.map((c) => `${c.type}「${c.label}」`).join('、')}）` }];
    }

    return [200, {
      ok: true, restored, conflicts, kept: stillThere,
      message: conflicts.length > 0 ? `放回去了 ${restored} 条；另外 ${conflicts.length} 条原来的位置已经有同名的，没有覆盖，还留在回收站里` : `放回去了 ${restored} 条`
    }];
  }

  /** 还原一份。返回 [状态码, 对象]。id：回收站文件名，或 shelf:<书的编号>。 */
  async function restore({ who, id } = {}) {
    if (!RECYCLE_WHOS.includes(who)) return [400, { ok: false, error: 'who 要是 fish 或 sister' }];

    const key = String(id ?? '');

    if (key.startsWith('shelf:')) {
      if (who !== 'sister') return [400, { ok: false, error: '书架的回收站在姐姐这一边' }];
      if (!shelf) return [503, { ok: false, error: '书架的回收站这会儿接不上' }];

      const r = await shelf.restore(key.slice(6));

      log(`[recycle] 老大还原了一本书（${r.ok ? '成功' : '没成'}）`);

      if (r.ok) return [200, { ok: true, restored: 1, conflicts: [], kept: false, message: `《${r.book}》放回书架了，读到哪、书签都和拿下去之前一样` }];

      return [r.conflict ? 409 : 502, { ok: false, error: r.error, conflicts: r.conflict ? [{ type: '书', label: '', reason: r.error }] : [] }];
    }

    if (!NAME_RE.test(key)) return [400, { ok: false, error: 'id 不对' }];

    const entry = readRecycle(dir, key);

    if (!entry) return [404, { ok: false, error: '回收站里没有这一份了（可能已经还原或到期清掉了）' }];
    if (recycleWho(entry.key) !== who) return [400, { ok: false, error: '这一份不是这个人的' }];

    const kind = recycleKind(entry.key);
    let out;

    if (kind === 'meme') out = await restoreMemes(who, key, entry);
    else {
      if (!social) return [503, { ok: false, error: '小鲸鱼的记忆这会儿接不上，没有放回去' }];

      const r = restoreSocialInto(social, entry);
      const n = r.restored.activeTopics + r.restored.pendingThoughts + r.restored.memberImpressions;
      out = finishRestore(key, n, r.conflicts, { removed: r.left });

      if (out[1].ok) out[1].detail = r.restored;
    }

    log(`[recycle] 老大还原了一份${kind === 'meme' ? '梗' : '记忆'}（放回 ${out[1].restored ?? 0} 条，没覆盖 ${out[1].conflicts?.length ?? 0} 条）`);

    return out;
  }

  /** 每天一次：超过 days 天的真删。日志只记数量和类型，不记内容。 */
  async function purge() {
    const mem = purgeExpired(dir, { now: now(), days: keepDays });
    let books = 0;
    let shelfOk = true;

    if (shelf) {
      try { const r = await shelf.purge(keepDays); shelfOk = r.ok; books = r.purged || 0; } catch { shelfOk = false; }
    }

    const parts = [`记忆 ${mem.byType.memory || 0} 份`, `梗 ${mem.byType.meme || 0} 份`, `书 ${books} 本`];

    log(`[recycle] 每日清理：超过 ${keepDays} 天的已真删（${parts.join('，')}）${shelfOk ? '' : '；书架那边没问成，下次再清'}`);

    return { ok: true, removed: mem.removed + books, byType: { ...mem.byType, ...(books ? { book: books } : {}) }, shelfOk };
  }

  return { list, restore, purge, days: keepDays, dir };
}

// ── 备份 ────────────────────────────────────────────────────────────────────

/**
 * 给私人备份（scripts/backup-her.mjs）用：把 30 天内的回收站原样复制到 outDir。脱敏和扫描由备份脚本之后统一做（跟聊天记录一样）。
 *   outDir/memory-recycle/<文件名>.json   轻量记忆 + 梗本划掉的（跟桥接里 state/memory-recycle 同名同格式，搬家还原时回到原处）
 *   outDir/书架回收站.json                 图书馆书架回收站的记录（只有 30 天内的；含读到哪、书签，不含书的正文）
 * 返回复制了几个文件。
 */
export function exportRecycleForBackup({ memoryDir, libraryHome = '', outDir, now = Date.now(), days = RECYCLE_DAYS } = {}) {
  const limit = (Number(days) > 0 ? Number(days) : RECYCLE_DAYS) * DAY;
  let n = 0;

  for (const x of listRecycle(memoryDir, { limit: 100_000 })) {
    if (x.broken) continue;
    if (now - x.at > limit) continue;

    fs.mkdirSync(path.join(outDir, 'memory-recycle'), { recursive: true });
    fs.copyFileSync(path.join(memoryDir, x.file), path.join(outDir, 'memory-recycle', x.file));
    n += 1;
  }

  if (libraryHome) {
    let j = null;

    try { j = JSON.parse(fs.readFileSync(path.join(libraryHome, 'shelf', 'trash.json'), 'utf8')); } catch { /* 没有书架回收站 */ }

    const books = (Array.isArray(j?.books) ? j.books : []).filter((b) => { const at = Date.parse(String(b?.removedAt || ''));

 return !Number.isFinite(at) || now - at <= limit; });

    if (books.length > 0) {
      fs.mkdirSync(outDir, { recursive: true });
      fs.writeFileSync(path.join(outDir, '书架回收站.json'), `${JSON.stringify({ note: '图书馆书架回收站里 30 天内的记录（含读到哪、书签；书的正文不在备份里）', books }, null, 1)}\n`);
      n += 1;
    }
  }

  return n;
}
