// 轻量记忆的回收站（2026-10-30 老大同意：qq_memory_clear / qq_memory_remove 改成「挪进回收站」）。
//
// 小鲸鱼的 qq_memory_clear 不带类别时，会清掉这个会话的「在聊话题」「想说的话」，外加**所有会话**里对群友的印象
// （都在 state/social-v2.json，不在脑子里，保底快照管不到）。清之前把要清掉的东西原样存一份到
// state/memory-recycle/<北京时间>.json，留 30 天（2026-10-31 老大定，超过就由桥接每天清一次），想找回来老大在网页的「回收站」里点还原。
// qq_memory_remove（删一条）同样先存一份。小鲸鱼和姐姐的梗本划掉的（key 是 meme:<谁>）也存在这里。
//
// put 会写文件（写这个目录、删超出保险上限的旧文件）；purgeExpired / updateRecycle 删过期的、还原后改写；list / read 只读。
import fs from 'node:fs';
import path from 'node:path';

// 2026-10-31 老大定：回收站里的东西留 30 天，超过就真删（purgeExpired，桥接每天清一次，见 src/recycle-bin.js）。
// 原来「最多 30 份」的上限跟这条冲突（30 天里删得多就会提前丢），所以份数上限放宽成 500，只当防止失控的保险。
export const RECYCLE_DAYS = 30;
export const RECYCLE_KEEP = 500;
export const RECYCLE_NOTE = '已经挪进回收站，想找回来跟老大说一声就行';
const NAME_RE = /^\d{8}-\d{6}-\d{3}(?:-\d+)?\.json$/;
const DAY_MS = 24 * 3600e3;

/** 北京时间（扣掉本机时钟偏差）的文件名戳和给人看的时间。 */
function bjStamp(ms, skewMs = 0) {
  const d = new Date(ms - (Number(skewMs) || 0) + 8 * 3600e3);
  const p = (n, w = 2) => String(n).padStart(w, '0');

  return {
    stamp: `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}-${p(d.getUTCMilliseconds(), 3)}`,
    label: `${d.getUTCFullYear()}-${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`
  };
}

/** removed 里各有多少条：{ activeTopics, pendingThoughts, memberImpressions }。 */
export function countRemoved(removed = {}) {
  const arr = (v) => (Array.isArray(v) ? v.length : 0);
  let impressions = 0;
  const mi = removed?.memberImpressions;

  if (mi && typeof mi === 'object') for (const conv of Object.values(mi)) if (conv && typeof conv === 'object') impressions += Object.keys(conv).length;

  // 2026-10-30 梗本：划掉的梗也挪进这里（removed.memes）；只有真的带了 memes 才多一项，别的老格式不变
  const memes = arr(removed?.memes);

  return { activeTopics: arr(removed?.activeTopics), pendingThoughts: arr(removed?.pendingThoughts), memberImpressions: impressions, ...(memes ? { memes } : {}) };
}

const isEmpty = (c) => c.activeTopics + c.pendingThoughts + c.memberImpressions + (c.memes || 0) === 0;

/** 按名字从旧到新列出回收站里的文件名。 */
function listNames(dir) {
  try { return fs.readdirSync(dir).filter((n) => NAME_RE.test(n)).sort(); } catch { return []; }
}

/**
 * @param {object} o
 * @param {string} o.dir 回收站目录（桥接：state/memory-recycle）
 * @param {number} [o.keep] 留几份（默认 30）
 * @param {() => number} [o.now] 本机毫秒（测试用）
 * @param {() => number} [o.skewMs] 本机时钟比真实时间快多少毫秒（文件名用北京时间）
 */
export function createMemoryRecycle({ dir, keep = RECYCLE_KEEP, now = () => Date.now(), skewMs = () => 0 } = {}) {
  if (!dir) throw new Error('memory-recycle 要 dir');

  const skew = () => { try { return Number(typeof skewMs === 'function' ? skewMs() : skewMs) || 0; } catch { return 0; } };

  function prune() {
    const names = listNames(dir);
    let removed = 0;

    for (const n of names.slice(0, Math.max(0, names.length - keep))) {
      try { fs.unlinkSync(path.join(dir, n)); removed += 1; } catch { /* 删不掉下次再删 */ }
    }

    return removed;
  }

  /**
   * 存一份。entry：{ action: 'clear' | 'remove', key, category, removed: { activeTopics?, pendingThoughts?, memberImpressions?: { 会话key: { 名字: 印象 } } } }。
   * 什么都没有就不存，返回 null；存了返回 { file, counts }。写不进去会抛错（调用方据此不清，免得东西真丢了）。
   */
  function put(entry = {}) {
    const removed = JSON.parse(JSON.stringify(entry.removed ?? {})); // 断开引用：清空原对象后这份还在
    const counts = countRemoved(removed);

    if (isEmpty(counts)) return null;

    const at = now();
    const { stamp, label } = bjStamp(at, skew());
    fs.mkdirSync(dir, { recursive: true });
    let name = `${stamp}.json`;

    for (let i = 2; fs.existsSync(path.join(dir, name)); i += 1) name = `${stamp}-${i}.json`;

    const body = { version: 1, at, atBj: label, action: String(entry.action || ''), key: String(entry.key || ''), category: String(entry.category || 'all'), counts, removed };
    const tmp = path.join(dir, `.${name}.tmp`);
    fs.writeFileSync(tmp, JSON.stringify(body, null, 1));
    fs.renameSync(tmp, path.join(dir, name));
    prune();

    return { file: name, counts };
  }

  return { put, list: (opts) => listRecycle(dir, opts), read: (name) => readRecycle(dir, name), prune, dir };
}

/** 只读：回收站里有什么（新的在前）。每份只给时间、动作、会话、类别、各几条，不带正文。 */
export function listRecycle(dir, { limit = RECYCLE_KEEP } = {}) {
  const names = listNames(dir).toReversed().slice(0, Math.max(0, limit));
  const list = [];

  for (const name of names) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8'));
      list.push({ file: name, at: Number(j.at) || 0, atBj: String(j.atBj || ''), action: String(j.action || ''), key: String(j.key || ''), category: String(j.category || ''), counts: j.counts || countRemoved(j.removed) });
    } catch { list.push({ file: name, broken: true }); }
  }

  return list;
}

/** 只读：取一份的全文（找回时用）。名字不对或读不到返回 null。 */
export function readRecycle(dir, name) {
  const n = String(name || '');

  if (!NAME_RE.test(n)) return null;

  try { return JSON.parse(fs.readFileSync(path.join(dir, n), 'utf8')); } catch { return null; }
}

/** 这份是哪一类：梗本划掉的（key 以 meme: 开头）还是轻量记忆（话题 / 想说的话 / 印象）。 */
export const recycleKind = (key) => (String(key || '').startsWith('meme:') ? 'meme' : 'memory');

/**
 * 2026-10-31 老大定的 30 天：真正删掉存了超过 days 天的（按存的时刻 at；读不出 at 的用文件修改时间）。
 * 返回 { removed, byType: { memory?, meme? } }，只有数量和类型，不带内容（调用方只记这个到日志）。
 */
export function purgeExpired(dir, { now = Date.now(), days = RECYCLE_DAYS } = {}) {
  const limit = (Number(days) > 0 ? Number(days) : RECYCLE_DAYS) * DAY_MS;
  const byType = {};
  let removed = 0;

  for (const name of listNames(dir)) {
    const file = path.join(dir, name);
    let at = 0;
    let key = '';

    try { const j = JSON.parse(fs.readFileSync(file, 'utf8')); at = Number(j.at) || 0; key = String(j.key || ''); } catch { /* 坏文件按修改时间算 */ }

    if (!(at > 0)) { try { at = fs.statSync(file).mtimeMs; } catch { continue; } }
    if (now - at <= limit) continue;

    try { fs.unlinkSync(file); removed += 1; const type = recycleKind(key); byType[type] = (byType[type] || 0) + 1; } catch { /* 删不掉下次再删 */ }
  }

  return { removed, byType };
}

/**
 * 还原时用：把一份里「已经放回去的」拿掉，只留下没放回去的（原位置已有同名的）。
 * 留下的是空的就整份删掉；否则原样重写（存的时刻 at 不变，所以 30 天的期限不会被重新计时）。
 * 返回 { left: 各类还剩几条 | null（整份没了） }，名字不对或读不到返回 null。
 */
export function updateRecycle(dir, name, removed) {
  const n = String(name || '');

  if (!NAME_RE.test(n)) return null;

  const file = path.join(dir, n);
  let body;

  try { body = JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }

  const counts = countRemoved(removed ?? {});

  if (isEmpty(counts)) { fs.unlinkSync(file); return { left: null }; }

  const tmp = path.join(dir, `.${n}.tmp`);
  fs.writeFileSync(tmp, JSON.stringify({ ...body, removed, counts }, null, 1));
  fs.renameSync(tmp, file);

  return { left: counts };
}
