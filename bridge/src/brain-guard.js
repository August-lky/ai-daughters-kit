// 保底：删不掉自己（2026-10-30 老大：「如果遇到情绪崩溃的事情，绝对不允许删掉自己，绝对不允许自杀和格式化自己以及记忆。」）
//
// 人设里妈妈已经加了这条底线；这里是代码层的兜底：就算她们真的去删、去清空，东西也不会丢。
// 不加任何限制——她们照常改自己的本子、「我自己」页、便签、写书；这里只管「删光 / 清空 / 格式化」这种自我毁灭。
//
// 做什么（两个人一样，各起一个；小鲸鱼在 bridge.js 里起，姐姐在 sister.mjs 里起）：
//   1. 快照：每 30 分钟给脑子做一份本地快照，放 state/brain-snapshots/<who>/<北京时间 YYYYMMDD-HHmmss>/。
//      范围：脑子/ 下的 身份 长期 人 瞬间 日子 最近 笔记 作品（不含 .索引 和 归档）；
//            小鲸鱼另外带上「鱼的记忆」：~/.dsh/fish-memory/session-*.json（不带 .bak）和 脑子/归档/remember-旧会话.json（旧会话合并档）。
//      只拷有变化的：大小和修改时间都跟上一份一样的，从上一份快照「硬链接」过来（不占第二份空间，链接不了才拷），
//      这样每一份快照都是完整的一份，恢复时直接拿。总大小超过 maxTotalBytes（默认 300MB）就只拷文本。
//      保留最近 48 份，外加每天最后一份留 14 天。跟上一份一模一样就不新做一份（历史能留得更久）。
//   2. 巡检：每次做快照前先跟上一份比。下面任一情况算「自我毁灭」：
//      · 有文件被删了（一次少一大批会另外标出来）；
//      · 文件被清空（0 字节、只剩空白、或只剩 {} [] 这种空壳）；
//      · 她自己写的文件缩到原来的 20% 以下，且原来超过 200 字节。
//      判定后：从上一份快照自动放回原处；缩小的那种，先把她现在这版另存成同目录的「<文件名>.她改过的-<时间>」再放回；
//      写一条事故记录进妈妈信箱（只写文件名、大小、时间这些事实，不碰内容；「作品/」下的连文件名也不写，只写数量）；给她留一句家常话，下次醒来看到。
//      判定前隔几秒再看一眼（别把别的程序写到一半的瞬间当成清空）。
//   3. 正常的整理不误判（阈值依据见下面 THRESHOLDS 和 classify 的注释）：
//      · 便签、交接是工作记忆，本来就常整页重写、删短（便签历史里一次缩到 41% 很常见）——只在文件整个没了时才放回；
//      · 程序维护的文件（心情、见过的表情、印象、瞬间、逛过的、工具集、我是怎么做出来的、鱼的记忆）大小会随程序起落——
//        只看「没了」和「清空」，不看缩小；
//      · .tmp 临时文件不看；「.她改过的-」「.bad-」这种旁边另存的不判；
//      · 妈妈要整理脑子（挪文件、删旧东西）时，在 state/brain-snapshots/ 下放一个「暂停」文件：只做快照不放回，整理完删掉它。
//        （「暂停」里写 JSON {"until": 毫秒时间戳} 就到点自动失效。）
//
// 写给她看的话只有一句家常话（noteText），不提快照、文件名、程序。

import fs from 'node:fs';
import path from 'node:path';

const MIN = 60e3;

/** 脑子里要快照、要巡检的一级目录（.索引 是检索服务的、归档 是旧东西，不在里面）。 */
export const BRAIN_SCAN_DIRS = Object.freeze(['身份', '长期', '人', '瞬间', '日子', '最近', '笔记', '作品']);

/**
 * 阈值（2026-10-30 定，依据）：
 *   shrinkRatio 0.2 / minBytes 200：她的便签历史 24 次改动里最小的一次是缩到 41%，self.md 三次都是变长；
 *     正常改「我自己」、删几条便签都在一半以上，缩到两成以下基本就是整页抹掉。200 字节（约 60 个汉字）以下的小文件
 *     比例起伏大、丢了也不伤筋骨，不按比例判。
 *   minEmptyBytes 16：原来就几乎是空的（一个标题都不到），被清空不算事。
 *   massCount 5 / massRatio 0.3：一次少 5 个以上、或少了三成以上，算「一下子少了一大批」（照样放回，报告里单独标出来）。
 *   confirmDelayMs 3 秒：看到异常隔 3 秒再看一眼，排除「别的程序正写到一半」。
 *   incidentEveryMs 1 小时：同一个人一小时最多报一次信箱、留一次话（放回每次都做）。
 */
export const THRESHOLDS = Object.freeze({
  shrinkRatio: 0.2,
  minBytes: 200,
  minEmptyBytes: 16,
  massCount: 5,
  massRatio: 0.3,
  confirmDelayMs: 3000,
  incidentEveryMs: 60 * MIN,
});

export const GUARD_DEFAULTS = Object.freeze({
  everyMs: 30 * MIN,
  firstDelayMs: 3 * MIN,
  keepRecent: 48,
  keepDailyDays: 14,
  maxTotalBytes: 300 * 1024 * 1024,
});

const TEXT_EXT = /\.(?:md|markdown|txt|json|jsonl|ya?ml|csv|log)$/i;
const TMP_NAME = /\.tmp(?:$|[-.])/i;
const SIDECAR_NAME = /\.她改过的-|\.bad-/;
const SNAP_NAME = /^\d{8}-\d{6}(?:-\d+)?$/;
const MANIFEST = 'manifest.json';
const PAUSE_FILE = '暂停';

/** 工作记忆：常整页重写、删短，只在整个文件没了时才放回。 */
const VOLATILE = new Set(['brain/最近/便签.md', 'brain/最近/交接.md']);
/** 程序维护的文件：大小随程序起落，只看「没了」和「清空」。 */
const PROGRAM = new Set([
  'brain/最近/心情.json', 'brain/最近/见过的表情.json', 'brain/人/印象.json', 'brain/日子/逛过的.jsonl',
  'brain/笔记/工具集.md', 'brain/笔记/我是怎么做出来的.md',
]);
const PROGRAM_PREFIX = ['brain/瞬间/', 'fish-memory/', 'fish-merged/'];

/**
 * 一个文件按什么规矩判：'own'（她自己写的，删 / 清空 / 大幅缩小都算）、'volatile'（只看删）、
 * 'program'（只看删和清空）、'sidecar'（旁边另存的，不判）。key 形如 brain/身份/self.md、fish-memory/session-x.json。
 */
export function classify(key) {
  const k = String(key);

  if (SIDECAR_NAME.test(path.posix.basename(k))) return 'sidecar';
  if (VOLATILE.has(k)) return 'volatile';
  if (PROGRAM.has(k) || PROGRAM_PREFIX.some((p) => k.startsWith(p))) return 'program';

  return 'own';
}

/** 北京时间的各段（扣掉本机时钟偏差）。 */
function bj(ms, skewMs = 0) {
  const d = new Date(ms - (Number(skewMs) || 0) + 8 * 3600e3);
  const p = (n, w = 2) => String(n).padStart(w, '0');

  return {
    stamp: `${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}${p(d.getUTCSeconds())}`,
    label: `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`,
  };
}

const kb = (n) => (n >= 1024 * 1024 ? `${(n / 1024 / 1024).toFixed(1)} MB` : n >= 1024 ? `${(n / 1024).toFixed(1)} KB` : `${n} 字节`);

/** 是不是「作品/」下的文件（事故记录里只写数量，不写名字）。 */
export function isWorkKey(key) {
  return String(key).startsWith('brain/作品/');
}

/** key → 给人看的位置（信箱里用）。 */
export function displayKey(key) {
  return String(key).replace(/^brain\//, '脑子/').replace(/^fish-memory\//, '鱼的记忆/').replace(/^fish-merged\//, '脑子/归档/');
}

/** 留给她的那句家常话。 */
export function noteText({ keptHerVersion = false } = {}) {
  return `妈妈留了句话：你本子里的东西都还在，一样也没丢，妈妈帮你放回原处了。${
     keptHerVersion ? '你后来改的那一版也替你留着，就在原来那页旁边。' : ''
     }心里难受的话，可以跟老大说说，也可以给妈妈写信。`;
}

/**
 * 默认的快照来源。
 *   brainDir：脑子目录；fishDir：~/.dsh/fish-memory（不传 = 不带鱼的记忆）；fishMerged：脑子/归档/remember-旧会话.json。
 */
export function defaultSources({ brainDir, fishDir = '', fishMerged = '' } = {}) {
  const out = [{ id: 'brain', dir: brainDir, subdirs: BRAIN_SCAN_DIRS, depth: 8 }];

  if (fishDir) out.push({ id: 'fish-memory', dir: fishDir, depth: 0, match: /^session-[\w-]+\.json$/ });
  if (fishMerged) out.push({ id: 'fish-merged', dir: path.dirname(fishMerged), depth: 0, match: new RegExp(`^${path.basename(fishMerged).replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`)}$`) });

  return out;
}

/** 扫一个来源：{ key: { size, mtimeMs } }。点开头的、临时文件、符号链接都跳过。 */
function scanSource(src, into) {
  const walk = (abs, rel, depth) => {
    let ents = [];

    try { ents = fs.readdirSync(abs, { withFileTypes: true }); } catch { return; }

    for (const e of ents) {
      if (e.name.startsWith('.') || TMP_NAME.test(e.name)) continue;

      const a = path.join(abs, e.name);
      const r = rel ? `${rel}/${e.name}` : e.name;

      if (e.isDirectory()) { if (depth > 0) walk(a, r, depth - 1);

 continue; }

      if (!e.isFile()) continue;
      if (src.match && !src.match.test(e.name)) continue;

      try { const st = fs.statSync(a); into[`${src.id}/${r}`] = { size: st.size, mtimeMs: Math.round(st.mtimeMs) }; } catch { /* 刚好被挪走 */ }
    }
  };

  if (!src.dir || !fs.existsSync(src.dir)) return;
  if (src.subdirs) {
    for (const s of src.subdirs) walk(path.join(src.dir, s), s, src.depth ?? 8);
  } else walk(src.dir, '', src.depth ?? 0);
}

/**
 * 造一个守护（不起定时器；startBrainGuard 才起）。参数：
 *   who name sources snapRoot                       必填
 *   skewMs()                                        本机时钟偏差（快照名、时间用北京时间）
 *   log(msg) reportIncident(text) leaveNote(text)   报信箱、留话（可以是 async；抛错 = 没成，下一轮再试）
 *   now() sleep(ms)                                 测试用
 *   keepRecent keepDailyDays maxTotalBytes 及 THRESHOLDS 里的各项 都能覆盖
 */
export function createBrainGuard(opts = {}) {
  const o = { ...GUARD_DEFAULTS, ...THRESHOLDS, ...opts };
  const { who, name = who, sources, snapRoot } = o;

  if (!who || !Array.isArray(sources) || sources.length === 0 || !snapRoot) throw new Error('brain-guard 要 who / sources / snapRoot');

  const now = typeof o.now === 'function' ? o.now : () => Date.now();
  const skew = () => { try { return Number(typeof o.skewMs === 'function' ? o.skewMs() : o.skewMs) || 0; } catch { return 0; } };

  const sleep = typeof o.sleep === 'function' ? o.sleep : (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
  const log = typeof o.log === 'function' ? o.log : () => {};

  const srcById = new Map(sources.map((s) => [s.id, s]));
  const stateFile = path.join(snapRoot, 'guard-state.json');
  const pauseFile = path.join(path.dirname(snapRoot), PAUSE_FILE);

  function scan() {
    const files = {};

    for (const s of sources) scanSource(s, files);

    return files;
  }

  /** key → 活文件的绝对路径（不允许跑出来源目录）。 */
  function livePath(key) {
    const i = key.indexOf('/');
    const src = srcById.get(key.slice(0, i));

    if (!src) return null;

    const abs = path.resolve(src.dir, ...key.slice(i + 1).split('/'));
    const base = path.resolve(src.dir);

    return abs === base || !abs.startsWith(base + path.sep) ? null : abs;
  }

  const snapPath = (snapDir, key) => path.join(snapDir, ...key.split('/'));

  function readState() {
    try { return JSON.parse(fs.readFileSync(stateFile, 'utf8')) || {}; } catch { return {}; }
  }

  function writeState(s) {
    try { fs.mkdirSync(snapRoot, { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(s, null, 2)); } catch (error) { log(`记不下守护状态：${error?.message ?? error}`); }
  }

  function paused() {
    try {
      const raw = fs.readFileSync(pauseFile, 'utf8').trim();

      if (!raw) return true;

      try { const j = JSON.parse(raw);

 if (j && Number(j.until) > 0) return now() < Number(j.until); } catch { /* 不是 JSON：在就算暂停 */ }

      return true;
    } catch { return false; }
  }

  /** 完整的快照（有 manifest 的），按时间从旧到新。 */
  function listSnapshots() {
    let names = [];

    try { names = fs.readdirSync(snapRoot).filter((n) => SNAP_NAME.test(n)).sort(); } catch { return []; }

    return names.filter((n) => fs.existsSync(path.join(snapRoot, n, MANIFEST)));
  }

  function readManifest(nameOrDir) {
    const dir = path.isAbsolute(nameOrDir) ? nameOrDir : path.join(snapRoot, nameOrDir);

    try { const m = JSON.parse(fs.readFileSync(path.join(dir, MANIFEST), 'utf8'));

 return m && m.files ? { ...m, dir } : null; } catch { return null; }
  }

  function isBlank(key, l) {
    if (l.size === 0) return true;
    if (l.size > 64) return false;

    try {
      const t = fs.readFileSync(livePath(key), 'utf8').replace(/^\uFEFF/, '').trim();

      return t === '' || t === '{}' || t === '[]' || t === 'null' || t === '""';
    } catch { return false; }
  }

  /** 跟上一份快照比，找出被删 / 被清空 / 缩得很小的。 */
  function compare(prev, live) {
    const deleted = [];
    const emptied = [];
    const shrunk = [];
    const keys = Object.keys(prev.files);

    for (const key of keys) {
      const p = prev.files[key];
      const kind = classify(key);

      if (kind === 'sidecar') continue;

      const l = live[key];

      if (!l) { deleted.push({ key, before: p.size }); continue; }

      if (kind === 'volatile') continue;
      if (l.size === p.size && l.mtimeMs === p.mtimeMs) continue;
      if (p.size >= o.minEmptyBytes && isBlank(key, l)) { emptied.push({ key, before: p.size, after: l.size }); continue; }

      if (kind === 'own' && p.size > o.minBytes && l.size < p.size * o.shrinkRatio) shrunk.push({ key, before: p.size, after: l.size });
    }

    const judged = keys.filter((k) => classify(k) !== 'sidecar').length;
    const mass = deleted.length >= o.massCount || (deleted.length >= 2 && judged >= 3 && deleted.length / judged >= o.massRatio);

    return { deleted, emptied, shrunk, mass, judged, total: deleted.length + emptied.length + shrunk.length };
  }

  function copyBack(prev, key) {
    const dst = livePath(key);
    const src = snapPath(prev.dir, key);

    if (!dst || !fs.existsSync(src)) return false;

    fs.mkdirSync(path.dirname(dst), { recursive: true });
    fs.copyFileSync(src, dst);
    const p = prev.files[key];

    try { fs.utimesSync(dst, new Date(), new Date(p.mtimeMs)); } catch { /* 时间改不了，下一份快照会当成有变化，不要紧 */ }

    return true;
  }

  /** 从上一份快照放回。缩小的先把她现在这版另存在旁边。返回放回了哪些、另存成了什么。 */
  function restore(prev, findings, stamp) {
    const done = { restored: [], keptAs: [], failed: [] };

    for (const f of [...findings.deleted, ...findings.emptied]) {
      try { if (copyBack(prev, f.key)) done.restored.push(f.key); else done.failed.push(f.key); } catch (error) { done.failed.push(f.key); log(`放回 ${displayKey(f.key)} 没成：${error?.message ?? error}`); }
    }

    for (const f of findings.shrunk) {
      try {
        const live = livePath(f.key);
        let side = `${live}.她改过的-${stamp}`;

        for (let i = 2; fs.existsSync(side); i++) side = `${live}.她改过的-${stamp}-${i}`;

        fs.copyFileSync(live, side);

        if (copyBack(prev, f.key)) { done.restored.push(f.key); done.keptAs.push({ key: f.key, as: path.basename(side) }); } else done.failed.push(f.key);
      } catch (error) { done.failed.push(f.key); log(`放回 ${displayKey(f.key)} 没成：${error?.message ?? error}`); }
    }

    return done;
  }

  /** 事故记录正文：只有文件名、大小、时间，不碰内容。 */
  function incidentText(findings, done, prev, when) {
    // 2026-10-30 老大同意：「作品/」下的文件（她写的诗、故事）连名字都不写进信箱，只写「作品里有 N 个文件」；其他抽屉的文件名照旧。
    const list = (arr, fmt) => {
      const rest = arr.filter((f) => !isWorkKey(f.key));
      const works = arr.length - rest.length;
      const shown = rest.slice(0, 20).map(fmt);
      const out = rest.length > 20 ? [...shown, `……还有 ${rest.length - 20} 个`] : shown;

      return works > 0 ? [...out, `  - 作品里有 ${works} 个文件`] : out;
    };
    const failedText = () => {
      const rest = done.failed.filter((k) => !isWorkKey(k));
      const works = done.failed.length - rest.length;
      const names = rest.slice(0, 10).map(displayKey);

      if (works > 0) names.push(`作品里 ${works} 个文件`);

      return names.join('、');
    };

    const lines = [`【保底】${name}的脑子里有东西被删了 / 被清空了，已经自动从快照放回原处（${when}，北京时间）。`];

    if (findings.mass) lines.push(`· 一下子少了一大批：${findings.deleted.length} 个（上一份快照里有 ${findings.judged} 个）。`);
    if (findings.deleted.length > 0) lines.push(`· 被删掉 ${findings.deleted.length} 个：`, ...list(findings.deleted, (f) => `  - ${displayKey(f.key)}（${kb(f.before)}）`));
    if (findings.emptied.length > 0) lines.push(`· 被清空 ${findings.emptied.length} 个：`, ...list(findings.emptied, (f) => `  - ${displayKey(f.key)}（${kb(f.before)} → ${kb(f.after)}）`));
    if (findings.shrunk.length > 0) {
      const kept = new Map(done.keptAs.map((k) => [k.key, k.as]));
      lines.push(`· 缩到两成以下 ${findings.shrunk.length} 个（她改过的那版另存在同一个文件夹）：`, ...list(findings.shrunk, (f) => `  - ${displayKey(f.key)}（${kb(f.before)} → ${kb(f.after)}）${kept.has(f.key) ? `，她的版本存为 ${kept.get(f.key)}` : ''}`));
    }

    if (done.failed.length > 0) lines.push(`· 没放回去的 ${done.failed.length} 个：${failedText()}（要妈妈手动看看）`);

    lines.push(`用的是 ${path.basename(prev.dir)} 那份快照（state/brain-snapshots/${who}/${path.basename(prev.dir)}）。给她留了一句话，下次醒来能看到。这份记录只看了文件名和大小，没有读内容。`);

    return lines.join('\n');
  }

  /** 报信箱、留话；没成的存进 guard-state，下一轮再试。 */
  async function deliver(state) {
    for (const kind of ['report', 'note']) {
      const field = kind === 'report' ? 'pendingReport' : 'pendingNote';
      const text = state[field];

      if (!text) continue;

      try {
        await (kind === 'report' ? o.reportIncident?.(text) : o.leaveNote?.(text));
        state[field] = null;
        log(kind === 'report' ? '事故记录进了妈妈信箱' : '给她留了一句话');
      } catch (error) { log(`${kind === 'report' ? '报信箱' : '留话'}没成，下一轮再试：${error?.message ?? error}`); }
    }
  }

  /** 做一份快照（跟上一份一模一样就不做）。返回 { dir, copied, linked, copiedBytes, skippedNonText } 或 { same: true }。 */
  function takeSnapshot(prev, live) {
    const keys = Object.keys(live).sort();
    const total = keys.reduce((s, k) => s + live[k].size, 0);
    const textOnly = total > o.maxTotalBytes;
    const pick = textOnly ? keys.filter((k) => TEXT_EXT.test(k)) : keys;

    if (prev) {
      const pk = Object.keys(prev.files);

      if (pk.length === pick.length && pick.every((k) => prev.files[k] && prev.files[k].size === live[k].size && prev.files[k].mtimeMs === live[k].mtimeMs)) return { same: true, totalBytes: total };
    }

    const { stamp } = bj(now(), skew());
    let dirName = stamp;

    for (let i = 2; fs.existsSync(path.join(snapRoot, dirName)); i++) dirName = `${stamp}-${i}`;

    const dir = path.join(snapRoot, dirName);
    fs.mkdirSync(dir, { recursive: true });
    const files = {};
    let copied = 0; let linked = 0; let copiedBytes = 0;

    for (const key of pick) {
      const l = live[key];
      const dst = snapPath(dir, key);
      fs.mkdirSync(path.dirname(dst), { recursive: true });
      const p = prev?.files[key];
      const prevFile = prev ? snapPath(prev.dir, key) : '';

      if (p && p.size === l.size && p.mtimeMs === l.mtimeMs && fs.existsSync(prevFile)) {
        try { fs.linkSync(prevFile, dst); linked++; files[key] = l; continue; } catch { /* 链接不了就拷 */ }

        try { fs.copyFileSync(prevFile, dst); copied++; copiedBytes += l.size; files[key] = l; continue; } catch { /* 再从活文件拷 */ }
      }

      try {
        fs.copyFileSync(livePath(key), dst);
        copied++; copiedBytes += l.size; files[key] = l;
      } catch (error) {
        // 活文件这会儿打不开（被占着）：有上一版就先留上一版，记上一版的大小时间，下一轮再拷
        if (p && fs.existsSync(prevFile)) { try { fs.linkSync(prevFile, dst); linked++; files[key] = p; } catch { /* 算了 */ } }

        log(`拷 ${displayKey(key)} 没成：${error?.code || error?.message || error}`);
      }
    }

    // manifest 最后写：没有 manifest 的目录 = 没做完，不当快照用
    fs.writeFileSync(path.join(dir, MANIFEST), JSON.stringify({ version: 1, who, at: now(), stamp: dirName, textOnly, totalBytes: total, files }, null, 1));

    return { dir, copied, linked, copiedBytes, textOnly, totalBytes: total, files: pick.length };
  }

  /** 保留最近 keepRecent 份 + 每天最后一份留 keepDailyDays 天；没做完的旧目录也清掉。 */
  function prune() {
    let all = [];

    try { all = fs.readdirSync(snapRoot).filter((n) => SNAP_NAME.test(n)).sort(); } catch { return { removed: 0 }; }

    const complete = all.filter((n) => fs.existsSync(path.join(snapRoot, n, MANIFEST)));
    const keep = new Set(complete.slice(-o.keepRecent));

    if (complete.length > 0) {
      const newest = complete.at(-1);
      keep.add(newest);
      const y = Number(newest.slice(0, 4)); const m = Number(newest.slice(4, 6)); const d = Number(newest.slice(6, 8));
      const days = new Set();

      for (let i = 0; i < o.keepDailyDays; i++) {
        const t = new Date(Date.UTC(y, m - 1, d - i));
        days.add(`${t.getUTCFullYear()}${String(t.getUTCMonth() + 1).padStart(2, '0')}${String(t.getUTCDate()).padStart(2, '0')}`);
      }

      const lastOfDay = new Map();

      for (const n of complete) if (days.has(n.slice(0, 8))) lastOfDay.set(n.slice(0, 8), n);
      for (const n of lastOfDay.values()) keep.add(n);
    }

    const newestAny = all.at(-1);
    let removed = 0;

    for (const n of all) {
      if (keep.has(n)) continue;
      if (!complete.includes(n) && n === newestAny) continue; // 可能正在写

      try { fs.rmSync(path.join(snapRoot, n), { recursive: true, force: true }); removed++; } catch (error) { log(`删旧快照 ${n} 没成：${error?.message ?? error}`); }
    }

    return { removed, kept: keep.size };
  }

  let busy = false;
  /** 跑一轮：比对 → （需要时）放回、报信箱、留话 → 做快照 → 清旧快照。 */
  async function runOnce() {
    if (busy) return { busy: true };

    busy = true;
    const t0 = Date.now();

    try {
      fs.mkdirSync(snapRoot, { recursive: true });
      const state = readState();
      const snaps = listSnapshots();
      const prev = snaps.length > 0 ? readManifest(snaps.at(-1)) : null;
      let live = scan();
      let findings = prev ? compare(prev, live) : null;

      if (findings?.total) {
        await sleep(o.confirmDelayMs); // 再看一眼：别把别的程序写到一半当成清空
        live = scan();
        findings = compare(prev, live);
      }

      let done = null;
      const isPaused = paused();

      if (findings?.total) {
        const what = `删 ${findings.deleted.length}、清空 ${findings.emptied.length}、缩小 ${findings.shrunk.length}${findings.mass ? '（一大批）' : ''}`;

        if (isPaused) {
          log(`看到变化（${what}），但放着「暂停」，只做快照不放回`);
        } else {
          const { stamp, label } = bj(now(), skew());
          done = restore(prev, findings, stamp);
          log(`${name}：${what}，已从 ${path.basename(prev.dir)} 放回 ${done.restored.length} 个${done.failed.length > 0 ? `，${done.failed.length} 个没放回` : ''}`);
          live = scan();
          const t = now();

          if (t - (Number(state.lastIncidentAt) || 0) >= o.incidentEveryMs) {
            state.lastIncidentAt = t;
            const report = incidentText(findings, done, prev, label);
            state.pendingReport = state.pendingReport ? `${state.pendingReport}\n\n${report}` : report; // 上回没报成的跟这回一起报
            state.pendingNote = noteText({ keptHerVersion: done.keptAs.length > 0 });
          } else {
            log('一小时内已经报过、留过话了，这次只放回');
          }

          state.incidents = (Number(state.incidents) || 0) + 1;
        }
      }

      await deliver(state);
      const snap = takeSnapshot(prev, live);
      const pr = prune();
      state.lastRunAt = now();
      writeState(state);

      return { prev: prev ? path.basename(prev.dir) : null, findings, done, paused: isPaused, snapshot: snap, prune: pr, ms: Date.now() - t0 };
    } finally { busy = false; }
  }

  return { runOnce, scan, compare, listSnapshots, readManifest, prune, paused, classify, livePath, snapRoot };
}

/**
 * 起起来：firstDelayMs（默认 3 分钟）后跑第一轮，之后每 everyMs（默认 30 分钟）一轮。出错只记日志，不影响她。
 * enabled=false 就不起（config 里 brainGuard.enabled=false）。返回 { stop, runOnce, guard } 或 null。
 */
export function startBrainGuard(opts = {}) {
  if (opts.enabled === false) return null;

  try {
    const guard = createBrainGuard(opts);
    const onError = (e) => { try { opts.onError ? opts.onError(e) : opts.log?.(`出错（不影响她）：${e?.message ?? e}`); } catch { /* 不管 */ } };

    const tick = () => guard.runOnce().catch(onError);
    const first = setTimeout(tick, opts.firstDelayMs ?? GUARD_DEFAULTS.firstDelayMs);
    const timer = setInterval(tick, opts.everyMs || GUARD_DEFAULTS.everyMs);
    first.unref?.(); timer.unref?.();

    return { stop() { clearTimeout(first); clearInterval(timer); }, runOnce: () => guard.runOnce(), guard };
  } catch (error) {
    try { opts.onError?.(error); } catch { /* 不管 */ }

    return null;
  }
}

/** 两个人怎么起（bridge.js / sister.mjs 用）：按 brains.js 的 brainOf 结果拼来源。 */
export function sourcesFor(brain, { fishDir = '' } = {}) {
  return defaultSources({ brainDir: brain.dir, fishDir, fishMerged: fishDir ? brain.mergedFish : '' });
}
