// 事件日志客户端：把「发生过的事」（收到 / 发出的消息、工具调用、激素读数……）发给记忆服务（brain/service.py）的 POST /events，
// 由服务里唯一的写者线程写进 SQLite 的 events 表（只追加）。小鲸鱼（bridge.js）和姐姐（sister.mjs）共用这一份。
//
// 2026-10-30 记忆存储迁 SQLite 第一阶段（workspace/大脑方案-2026-10-29.md「记忆存储方案」）。双轨并行：这只是多记一份，
// 不改变她们的任何行为，所以铁律是：**永不抛错、永不阻塞调用方**。
//   - logEvent 同步部分只做「整理成一条记录、放进内存缓冲」，几微秒；网络、写盘都在后面异步做。
//   - 服务没起 / 超时 / 5xx：这批记录写进本地 spool（state/event-spool.jsonl），下次发送成功时补发。
//   - 每条记录有自己的 eid，服务按 eid 去重——补发多少次、两边都收到，都只会入库一条。
//   - 进程退出时还没发出去的缓冲，同步写进 spool（不丢）。
//
// 用法：
//   import { logEvent } from './event-log.js';
//   logEvent({ who: 'fish', kind: 'msg_in', chat: 'group:123', at: Date.now(), text: '…', meta: { sender: '…' }, hormone: { stress: 0.2 } });
//   who：'fish'（小鲸鱼，库里叫 whale）| 'sister'；kind：msg_in msg_out tool hormone note recall sleep …；
//   at：本机毫秒（不传就是现在；和瞬间、激素一个口径，不扣时钟偏差）；chat：会话 key（private:xx / group:xx / 空）。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import crypto from 'node:crypto';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** 单条 text 最多留多少字（长转发、整篇贴文只留开头；服务端另有 8000 的硬上限）。 */
export const MAX_TEXT_CHARS = 4000;
const MAX_META_CHARS = 8000;
const MAX_HORMONE_CHARS = 4000;
const WHO = Object.freeze({ fish: 'whale', whale: 'whale', sister: 'sister' });

const cfg = {
  host: '127.0.0.1',
  port: Number(process.env.MEMORY_PORT || 3210),
  spool: path.join(ROOT, 'state', 'event-spool.jsonl'),
  flushMs: 300,        // 缓冲攒多久发一次
  timeoutMs: 2000,     // 一次请求最多等多久
  retryMs: 10_000,     // 失败后多久再试（这段时间内的记录直接进 spool，不再白等超时）
  batch: 100,          // 一次最多发几条
  maxBuffer: 2000,     // 内存缓冲上限，超了直接进 spool
  maxSpoolBytes: 64 * 1024 * 1024
};

const stats = { logged: 0, dropped: 0, sent: 0, spooled: 0, replayed: 0, failures: 0, lastError: '' };
let buffer = [];
let timer = null;
let flushing = null;       // 正在发的那一轮（Promise）
let downUntil = 0;
let draining = null;
let spoolBytes = null;     // 本进程估计的 spool 大小（第一次用的时候 stat 一下）
let exitHooked = false;

/** 改配置（测试用，或者端口不是默认的）。只认已有的键。 */
export function configureEventLog(opts = {}) {
  for (const k of Object.keys(cfg)) if (opts[k] !== undefined) cfg[k] = opts[k];

  spoolBytes = null;
  downUntil = 0;
}

export function eventLogStats() {
  return { ...stats, buffered: buffer.length, down: Date.now() < downUntil, spool: cfg.spool };
}

const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

function jsonOrNull(obj, limit) {
  if (obj === undefined || obj === null) return undefined;

  let s;

  try { s = JSON.stringify(obj); } catch { return undefined; }   // 循环引用、BigInt 之类：这一项不要了，别的照记

  if (s === undefined) return undefined;
  if (s.length <= limit) return JSON.parse(s);

  return { truncated: true, chars: s.length, head: s.slice(0, Math.floor(limit / 2)) };
}

function makeRecord({ who, kind, chat, at, text, meta, hormone } = {}) {
  const owner = WHO[String(who ?? '').toLowerCase()];
  const k = String(kind ?? '').trim();

  if (!owner || !/^[A-Z][\w-]{0,31}$/i.test(k)) return null;

  const t = Number(at);

  return {
    eid: crypto.randomUUID(),
    owner,
    kind: k,
    chat: String(chat ?? '').slice(0, 200),
    at: Number.isFinite(t) && t > 0 ? Math.round(t) : Date.now(),
    text: clip(String(text ?? ''), MAX_TEXT_CHARS),
    meta: jsonOrNull(meta, MAX_META_CHARS),
    hormone: jsonOrNull(hormone, MAX_HORMONE_CHARS)
  };
}

/**
 * 记一件事。永不抛错、永不阻塞（只放进内存缓冲，网络和写盘在后台做）。返回 true = 收下了，false = 参数不合格被丢了。
 */
export function logEvent(ev) {
  try {
    hookExit();
    const rec = makeRecord(ev);

    if (!rec) { stats.dropped += 1;

 return false; }

    stats.logged += 1;

    if (buffer.length >= cfg.maxBuffer) { spoolAsync([rec]);

 return true; }

    buffer.push(rec);
    schedule(buffer.length >= cfg.batch ? 0 : cfg.flushMs);

    return true;
  } catch (error) {
    stats.dropped += 1;
    stats.lastError = String(error?.message ?? error).slice(0, 200);

    return false;
  }
}

function schedule(ms) {
  if (timer) { if (ms > 0) return;

 clearTimeout(timer); }

  timer = setTimeout(() => { timer = null; void flush(); }, ms);
  timer.unref?.();
}

function hookExit() {
  if (exitHooked) return;

  exitHooked = true;
  // 退出时缓冲里还没发的：同步写进 spool，下次启动补发
  process.once('exit', () => {
    try {
      if (buffer.length === 0) return;

      fs.mkdirSync(path.dirname(cfg.spool), { recursive: true });
      fs.appendFileSync(cfg.spool, `${buffer.map((r) => JSON.stringify(r)).join('\n')  }\n`);
      buffer = [];
    } catch { /* 退出时写不下来就算了 */ }
  });
}

/** 发一批 records。返回 'ok' | 'drop'（服务认为这批不合格，补发也没用） | 'retry'（服务不在 / 忙 / 超时，要补发）。永不 reject。 */
function post(records) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };

    try {
      const payload = Buffer.from(JSON.stringify({ events: records }), 'utf8');
      const req = http.request({
        host: cfg.host, port: cfg.port, path: '/events', method: 'POST', timeout: cfg.timeoutMs,
        headers: { 'content-type': 'application/json; charset=utf-8', 'content-length': payload.length }
      }, (res) => {
        res.resume();
        res.on('end', () => {
          if (res.statusCode >= 200 && res.statusCode < 300) done('ok');
          else if (res.statusCode === 400) done('drop');           // 这批里有服务认不得的，重发也一样
          else done('retry');                                       // 404（服务还是老版本）、5xx、503（队列满）：等
        });
        res.on('error', () => done('retry'));
      });
      req.on('timeout', () => { req.destroy(); done('retry'); });
      req.on('error', (e) => { stats.lastError = String(e?.code ?? e?.message ?? e).slice(0, 200); done('retry'); });
      const hard = setTimeout(() => { try { req.destroy(); } catch { /* 已经没了 */ }

 done('retry'); }, cfg.timeoutMs + 300);
      hard.unref?.();
      req.end(payload);
    } catch (error) { stats.lastError = String(error?.message ?? error).slice(0, 200); done('retry'); }
  });
}

/** 把记录追加进 spool（异步）。spool 太大就不再写（宁可丢也不撑爆磁盘）。 */
function spoolAsync(records) {
  return new Promise((resolve) => {
    try {
      if (records.length === 0) { resolve();

 return; }

      if (spoolBytes === null) try { spoolBytes = fs.statSync(cfg.spool).size; } catch { spoolBytes = 0; }

      if (spoolBytes > cfg.maxSpoolBytes) { stats.dropped += records.length; resolve();

 return; }

      const data = `${records.map((r) => JSON.stringify(r)).join('\n')  }\n`;
      fs.mkdir(path.dirname(cfg.spool), { recursive: true }, () => {
        fs.appendFile(cfg.spool, data, (err) => {
          if (err) { stats.lastError = String(err.message).slice(0, 200); stats.dropped += records.length; } else { spoolBytes += Buffer.byteLength(data); stats.spooled += records.length; }

          resolve();
        });
      });
    } catch { resolve(); }
  });
}

/** 把缓冲发出去。同时只跑一轮；失败的进 spool；成功后顺手补发 spool。 */
export function flush() {
  if (flushing) return flushing;

  flushing = (async () => {
    await Promise.resolve();      // 先让出一拍：保证 `flushing = …` 赋值发生在 finally 里的 `flushing = null` 之前

    try {
      while (buffer.length > 0) {
        const records = buffer.splice(0, cfg.batch);

        if (Date.now() < downUntil) { await spoolAsync(records); continue; }

        const r = await post(records);

        if (r === 'ok') { stats.sent += records.length; downUntil = 0; } else if (r === 'drop') { stats.dropped += records.length; downUntil = 0; } else {
          stats.failures += 1;
          downUntil = Date.now() + cfg.retryMs;
          await spoolAsync(records);
        }
      }

      if (Date.now() >= downUntil) await drainSpool();
    } catch (error) {
      stats.lastError = String(error?.message ?? error).slice(0, 200);
    } finally {
      flushing = null;

      if (buffer.length > 0) schedule(cfg.flushMs);
      else if (Date.now() < downUntil) schedule(downUntil - Date.now() + 50);   // 服务不在：到点自己再试一次，把 spool 补发出去（不用等下一条新事件）
    }
  })();

  return flushing;
}

/** 补发 spool：先把它改名成 .draining 再读，补发期间新进来的记录写新的 spool，互不踩。补发到一半失败，剩下的放回 spool。 */
function drainSpool() {
  if (draining) return draining;

  draining = (async () => {
    await Promise.resolve();      // 同上：没有 spool 时整段不会 await，不让出这一拍 draining 会卡成非空
    const work = `${cfg.spool}.draining`;

    try {
      if (!fs.existsSync(work)) {
        if (!fs.existsSync(cfg.spool)) return;

        fs.renameSync(cfg.spool, work);
        spoolBytes = 0;
      }

      const lines = fs.readFileSync(work, 'utf8').split('\n').filter((l) => l.trim());
      const records = [];

      for (const l of lines) { try { const j = JSON.parse(l);

 if (j && typeof j === 'object') records.push(j); } catch { /* 半行 */ } }

      for (let i = 0; i < records.length; i += cfg.batch) {
        const part = records.slice(i, i + cfg.batch);
        const r = await post(part);

        if (r === 'retry') {
          stats.failures += 1;
          downUntil = Date.now() + cfg.retryMs;
          await spoolAsync(records.slice(i));
          break;
        }

        if (r === 'ok') stats.replayed += part.length;
        else stats.dropped += part.length;
      }

      fs.rmSync(work, { force: true });
    } catch (error) {
      stats.lastError = String(error?.message ?? error).slice(0, 200);
    } finally {
      draining = null;
    }
  })();

  return draining;
}

/** 测试 / 关机前用：把缓冲发完、spool 补发完。永不 reject。 */
export async function flushEventLog() {
  try {
    if (timer) { clearTimeout(timer); timer = null; }

    await flush();

    if (Date.now() >= downUntil) await drainSpool();
  } catch { /* 永不抛错 */ }
}
