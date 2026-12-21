// 海马体器官（2026-11-06 老大批：管记忆的几块收归一个真正的海马体，记、存、想起、睡觉整理都归它；SQLite 也放在它里面）。
//
// 第一步只「立器官」：不搬文件、不改记忆、不改想起的结果、不动记忆插件和姐姐的回忆块、不动经历库的流程。方案见 workspace/妈妈/方案-海马体-2026-11-06.md。
// 状态由记忆服务算（brain/hippocampus.py，GET /hippocampus/status）：今天记了几件、想起几次、递过去她真用上几段、最近一觉加固 / 淡化多少、
// 本子和库各多大、双轨对得上多少、服务在不在。这里是门面：
//   hippocampusOrgan()       控制台读：先问服务；服务没回应就拿上次存下的样子（共享/海马体/状态-<who>.json）+ 现数的几样，标明「服务没开」。
//   createHippocampusTap()   神经图取：每分钟看一眼新记下的瞬间 / 经历、新递过去的 / 她自己搜的，变成 remembered / recalled 事件，海马体节点就亮。
//   createHippocampusDownWatch()  桥接的看门用：服务断太久给妈妈留一句话。
// 只读她们的记忆文件；只写自己的 共享/海马体/状态-<who>.json（上次的样子，服务断了时的退路）。姐妹俩一套代码各存各的。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { createBrains } from '../brains.js';
import { DAY } from './organ-log.js';

export const HIPPO_VERSION = 1;
export const hippocampusSnapshotFile = (root, who) => path.join(root, '共享', '海马体', `状态-${who}.json`);
const SNAPSHOT_EVERY_MS = 5 * 60e3; // 存「上次的样子」最多五分钟一回
const BJ = 8 * 3600e3;

export const brainIdOf = (who) => (who === 'fish' ? 'whale' : who === 'sanmei' ? 'sanmei' : 'sister'); // 2026-12-16 白珑进了 brains.json（记忆服务重启后认她）

/** 北京时间「今天」从几点开始（本机毫秒）。本机时钟有偏差（state/clock-skew.json），扣掉再算日界，跟记忆服务那边一样。 */
export function dayStartOf(root, now = Date.now()) {
  let skew = 0;

  try { skew = Number(JSON.parse(fs.readFileSync(path.join(root, 'state', 'clock-skew.json'), 'utf8').replace(/^\uFEFF/, '')).skewMs) || 0; } catch { /* 没量过就当没偏差 */ }

  const real = now - skew;

  return Math.floor((real + BJ) / DAY) * DAY - BJ + skew;
}

const brainsCache = new Map();
function brainOf(root, who) {
  if (!brainsCache.has(root)) brainsCache.set(root, createBrains(root));

  return brainsCache.get(root).brainOf(brainIdOf(who));
}

const AT_RE = /"at"\s*:\s*(\d{10,})/;
const atOf = (line) => Number(AT_RE.exec(line.slice(0, 200))?.[1] || 0);

function linesOf(file) {
  try { return fs.readFileSync(file, 'utf8').split('\n'); } catch { return []; }
}

/** 服务断了也数得出来的几样：今天记下的瞬间、递过去的、她自己搜的（都只看行首的 at）。 */
export function liveCounts(root, who, { now = Date.now() } = {}) {
  const b = brainOf(root, who);
  const day0 = dayStartOf(root, now);
  let moments = 0;

  try {
    for (const f of fs.readdirSync(b.moments)) {
      if (f.endsWith('.jsonl')) moments += linesOf(path.join(b.moments, f)).filter((l) => l.trim() && atOf(l) >= day0).length;
    }
  } catch { /* 还没有瞬间 */ }

  const today = (file) => linesOf(file).filter((l) => l.trim() && atOf(l) >= day0).length;

  return { day0, moments, offered: today(path.join(b.indexDir, 'recall-log.jsonl')), self: today(path.join(b.indexDir, 'search-log.jsonl')) };
}

/** GET 本机记忆服务；返回 { status, body } 或 null（连不上 / 超时）。 */
function getJson(port, pathname, timeoutMs) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };

    try {
      const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'GET', timeout: timeoutMs }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let body = null;

          try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { body = null; }

          done({ status: res.statusCode, body });
        });
        res.on('error', () => done(null));
      });
      req.on('timeout', () => { req.destroy(); done(null); });
      req.on('error', () => done(null));
      req.end();
    } catch { done(null); }
  });
}

function saveSnapshot(root, who, status, now) {
  const file = hippocampusSnapshotFile(root, who);

  const last = Number(readSnapshot(root, who)?.savedAt) || 0;

  if (Math.abs(now - last) < SNAPSHOT_EVERY_MS) return;

  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.${process.pid}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify({ v: HIPPO_VERSION, savedAt: now, status }));
    fs.renameSync(tmp, file);
  } catch { /* 存不下就算了，下回再存 */ }
}

function readSnapshot(root, who) {
  try {
    const j = JSON.parse(fs.readFileSync(hippocampusSnapshotFile(root, who), 'utf8'));

    return j?.status && typeof j.status === 'object' ? j : null;
  } catch { return null; }
}

/**
 * 控制台读一个人的海马体。
 * @param {string} root 项目根
 * @param {'fish'|'sister'} who
 * @param {object} [o]
 * @param {number} [o.port] 记忆服务端口，默认 3210
 * @param {number} [o.timeoutMs] 等服务多久（deep 版第一次要把今天递过去的判一遍，一两秒；之后服务缓存 60 秒）
 * @param {(who: string) => Promise<{status: number, body: object}|null>} [o.fetchStatus] 测试注入
 * @returns {Promise<object>} { ok, from: 'service'|'snapshot'|'files', who, service: { up, … }, encode, recall, consolidate, store, … }
 */
export async function hippocampusOrgan(root, who, { port = 3210, timeoutMs = 8000, now = Date.now(), fetchStatus = null, deep = true } = {}) {
  if (who !== 'fish' && who !== 'sister' && who !== 'sanmei') return { ok: false, reason: 'who 要是 fish、sister 或 sanmei' };

  const get = fetchStatus || ((w) => getJson(port, `/hippocampus/status?brain=${brainIdOf(w)}${deep ? '' : '&deep=0'}`, timeoutMs));
  const r = await get(who).catch(() => null);
  const b = r?.body;

  if (r && r.status === 200 && b?.ok) {
    saveSnapshot(root, who, b, now);

    return { ...b, ok: true, from: 'service', who };
  }

  return fallbackOf(root, who, r, now);
}

/** 服务没回应时为什么。 */
function downReason(r) {
  if (!r) return '记忆服务没有回应（它可能没开，或正在重建索引）';

  if (r.status === 404) return '记忆服务还是旧版本，没有海马体接口，重启一下才有';

  return `记忆服务回了：${String(r.body?.error || r.status).slice(0, 80)}`;
}

/** 服务没回应：她这会儿想不起事。拿上次存下的样子，再现数今天记了几件 / 递过去几回（服务断着，递过去的不会再涨）。 */
function fallbackOf(root, who, r, now) {
  const service = { up: Boolean(r), reason: downReason(r) };
  let live = null;

  try { live = liveCounts(root, who, { now }); } catch { live = null; }

  const snap = readSnapshot(root, who);

  if (snap) return { ...snap.status, ok: true, from: 'snapshot', who, stale: true, snapshotAt: snap.savedAt, service, live };

  return { ok: true, from: 'files', who, service, live };
}

export const HIPPO_DOWN_NOTICE_MS = 15 * 60e3;

/**
 * 记忆服务断太久要有人知道（2026-11-06 方案第六节）：看门（桥接的 memoryHealthTimer）每 5 分钟问一次 /health 就调一次 tick。
 * 一直问不到超过 15 分钟、而且看门拉过一回还没好：留一句话。服务开着但索引一直没建好（她同样想不起事），不用看门拉，超过 15 分钟也留。
 * 一次断只留一回（留成了才算）；好了清零，只记日志。
 * @param {object} o
 * @param {(text: string) => void} o.notify 留话（桥接里是 momMailbox.writeNotice，抛错下一轮再试）
 * @returns {{ tick: (state: 'up'|'notReady'|'down') => void, pulled: () => void }}
 */
export function createHippocampusDownWatch({ notify, log = () => {}, clock = () => Date.now(), noticeMs = HIPPO_DOWN_NOTICE_MS } = {}) {
  let badSince = 0, didPull = false, told = false;

  return {
    pulled() { didPull = true; },
    tick(state) {
      const t = clock();

      if (state === 'up') {
        if (told) log(`[memory] 记忆服务好了（断了 ${Math.round((t - badSince) / 60e3)} 分钟）`);

        badSince = 0;
        didPull = false;
        told = false;

        return;
      }

      if (!badSince) badSince = t;

      const mins = Math.round((t - badSince) / 60e3);

      if (told || t - badSince < noticeMs || (state === 'down' && !didPull)) return;

      try {
        notify(state === 'down'
          ? `记忆服务断了 ${mins} 分钟，看门拉过还没好，她俩这会儿想不起事。先看 brain/service.log。`
          : `记忆服务开着，但索引 ${mins} 分钟了还没建好，她俩这会儿想不起事。先看 brain/service.log。`);
        told = true;
      } catch (error) { log(`[memory] 留话没成（下一轮再试）：${error?.message ?? error}`); }
    }
  };
}

const parseLine = (l) => { try { return JSON.parse(l); } catch { return null; } };

/** 从 at 字节读到最后一个整行，返回 { lines, next }（next = 读到哪了）；半截的行留着下回读。 */
function readLinesFrom(file, at, size) {
  const fd = fs.openSync(file, 'r');

  try {
    const buf = Buffer.alloc(Math.min(size - at, 512 * 1024));
    fs.readSync(fd, buf, 0, buf.length, at);
    const text = buf.toString('utf8');
    const cut = text.lastIndexOf('\n');

    if (cut === -1) return { lines: [], next: at };

    const whole = text.slice(0, cut + 1);

    return { lines: whole.split('\n').filter((l) => l.trim()), next: at + Buffer.byteLength(whole) };
  } finally { fs.closeSync(fd); }
}

/**
 * 神经图用：每次 drain() 取走上次以后新记下 / 新想起的，变成事件（第一次只对齐到文件末尾，不补以前的）。
 *   remembered { what: 'moment' | 'experience', n }   新瞬间（<脑子>/瞬间/*.jsonl 新行）、经历库新记 / 改说法 / 合并（经历/经历.jsonl 的 add / update / merge 行）
 *   recalled   { how: 'offered' | 'self', n }          叫醒时递过去了东西（recall-log 有 picks 的行）、她自己搜了（search-log 的行）
 * 一回 drain 同一种只出一个事件，n 是条数（经历库一晚整理几十条，别一口气打几十下）。读不到的文件就当没有，不抛。
 */
export function createHippocampusTap({ root, who }) {
  const b = brainOf(root, who);
  const tails = new Map(); // 文件 → 读到哪个字节

  const readNew = (file) => {
    let size = 0;

    try { size = fs.statSync(file).size; } catch {
      if (!tails.has(file)) tails.set(file, 0); // 还没有这个文件：等它出现时从头读

      return [];
    }

    const at = tails.get(file);

    if (at === undefined || size < at) { // 第一次见 / 被截短重写：对齐到末尾
      tails.set(file, size);

      return [];
    }

    if (size === at) return [];

    const { lines, next } = readLinesFrom(file, at, size);
    tails.set(file, next);

    return lines;
  };

  const rows = (file) => readNew(file).map((l) => parseLine(l));

  let first = true;

  return {
    drain() {
      const out = [];
      let moments = 0;
      let momentFiles = [];

      try { momentFiles = fs.readdirSync(b.moments).filter((f) => f.endsWith('.jsonl')); } catch { momentFiles = []; }

      for (const f of momentFiles) {
        const file = path.join(b.moments, f);

        // 第一次 drain 之后新冒出来的瞬间文件（新会话），从头算
        if (!first && !tails.has(file)) tails.set(file, 0);

        moments += readNew(file).length;
      }

      const exp = rows(path.join(b.dir, '经历', '经历.jsonl')).filter((r) => r && ['add', 'update', 'merge'].includes(r.op)).length;
      const offered = rows(path.join(b.indexDir, 'recall-log.jsonl')).filter((r) => r && Array.isArray(r.picks) && r.picks.length > 0).length;
      const self = rows(path.join(b.indexDir, 'search-log.jsonl')).filter(Boolean).length;
      first = false;

      if (moments > 0) out.push({ type: 'remembered', what: 'moment', n: moments });

      if (exp > 0) out.push({ type: 'remembered', what: 'experience', n: exp });

      if (offered > 0) out.push({ type: 'recalled', how: 'offered', n: offered });

      if (self > 0) out.push({ type: 'recalled', how: 'self', n: self });

      return out;
    }
  };
}
