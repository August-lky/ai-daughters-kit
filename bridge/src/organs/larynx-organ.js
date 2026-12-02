// 声带器官（2026-11-05 老大：「语音系统应该是声带器官」）。
//
// 发语音原来各管一块：voice-core.js（音频检查、调音量）、send-voice-lib.js（转发层）、voice-service.js（合成服务按需起、闲了自己退）、
// qq_send_voice（妹妹 src/mcp-snowluma-safe.js 走桥接 /api/socialV2/send-voice，带上限和回读校验 verified；姐姐 sister/qq-mcp.mjs 直接发，一小时上限）。
// 这里是它们的门面：代码不搬家，原来的 import 都不改；qq_send_voice 开口时拿一个 beginUtterance()，一路记下来，说完记一行进
// 共享/声带/说-<who>.jsonl：现场合成还是发库里的、多长、有没有真发出去（verified）、被上限挡掉没有、合成服务当时开着没、等了多久。
// 今天说了几句、离上限还剩多少，从这些行算（larynxState）。
//
// 规矩：
//   · 不记说的原话（只记几个字）、不记 QQ 号（会话只留指纹，用来按会话算上限）、不记文件名和路径。
//   · 影子期：只记、只算，不改她发出去的东西，不进提示。
//   · 身体影子（一小时里说多了嗓子累、生病着凉声音哑）只算成器官状态，11-14 跟身体核心一起校准，接不接到行为上老大定。
import fs from 'node:fs';
import path from 'node:path';
import { DAY, HOUR, appendRow, bjDayStart, clamp01, cleanReason, fingerprint, num, numOrNull, physioNowOf, processOwner, r2, readRows } from './organ-log.js';

export const LARYNX_ORGAN_VERSION = 1;
export const larynxLogFile = (root, who) => path.join(root, '共享', '声带', `说-${who}.jsonl`);

// 声音从哪来：现场合成（她自己的嗓子）/ 合成过的同一句（缓存）/ 备用合成音 / 语音库里现成的
export const SOURCES = Object.freeze({ synth: '现场合成', cache: '合成过的同一句', edge: '备用合成音', library: '语音库里的' });
// 没发出去的原因
export const BLOCKED = Object.freeze({ hour: '一小时上限', minute: '一分钟上限', hold: '发前看一眼压住了', peek: '发前看一眼压住了', off: '语音关着', other: '' });
export const VOICE_LIMITS = Object.freeze({ fish: { perHour: 10, perMinute: 2, scope: 'session' }, sister: { perHour: 6, perMinute: 0, scope: 'all' } });

/** 一个 16 位 PCM wav 有几秒（只读头）；不是 wav / 读不了返回 null。 */
export function wavSeconds(file) {
  let fd = null;

  try {
    fd = fs.openSync(file, 'r');
    const head = Buffer.alloc(4096);
    const n = fs.readSync(fd, head, 0, head.length, 0);
    const {size} = fs.fstatSync(fd);

    if (n < 44 || head.toString('ascii', 0, 4) !== 'RIFF' || head.toString('ascii', 8, 12) !== 'WAVE') return null;

    let off = 12, byteRate = 0;

    while (off + 8 <= n) {
      const id = head.toString('ascii', off, off + 4), len = head.readUInt32LE(off + 4);

      if (id === 'fmt ') byteRate = head.readUInt32LE(off + 8 + 8);

      if (id === 'data' && byteRate > 0) return r2(Math.min(len, size - off - 8) / byteRate);

      off += 8 + len + (len % 2);
    }

    return null;
  } catch { return null; } finally { if (fd !== null) { try { fs.closeSync(fd); } catch { /* 关不上算了 */ } } }
}

/** 桥接回来的「0分03秒 · 12KB · …」→ 秒数。 */
export function secondsFromDetail(detail) {
  const m = /(?:(\d+)分)?(\d+)秒/.exec(String(detail ?? ''));

  return m ? num(m[1]) * 60 + num(m[2]) : null;
}

/** 发语音的报错 → 被哪个上限挡了（没挡就是 ''）。 */
export function blockedOf(error) {
  const s = String(error?.message ?? error ?? '');

  if (/每分钟最多|一分钟/.test(s)) return 'minute';

  if (/每小时最多|这一小时已经发了|一小时/.test(s)) return 'hour';

  if (/语音功能已关闭|工具未启用/.test(s)) return 'off';

  return '';
}

/** 合成服务开着没（只问一下 /health，不拉起来）。 */
export async function voiceServiceUp(url, { timeoutMs = 800, fetchImpl = globalThis.fetch } = {}) {
  try { return (await fetchImpl(`${url}/health`, { signal: AbortSignal.timeout(timeoutMs) })).ok === true; } catch { return false; }
}

/** 记一次发声。u 见 beginUtterance 的 finish。返回写下的那行。 */
export function recordUtterance(root, who, u = {}, { now = Date.now() } = {}) {
  const sent = Boolean(u.sent);
  const blocked = sent ? '' : (u.blocked in BLOCKED ? u.blocked : '');
  const row = {
    v: LARYNX_ORGAN_VERSION, at: now, who, type: 'say',
    source: u.source in SOURCES ? u.source : 'synth',
    chars: numOrNull(u.chars, Math.round), seconds: numOrNull(u.seconds, r2),
    sent, verified: typeof u.verified === 'boolean' ? u.verified : null,
    blocked, warm: typeof u.warm === 'boolean' ? u.warm : null,
    waitMs: numOrNull(u.waitMs, Math.round), ms: numOrNull(u.ms, Math.round),
    scope: /^[\da-f]{10}$/.test(String(u.scope || '')) ? u.scope : '',
    limit: u.limit && typeof u.limit === 'object' ? { perHour: num(u.limit.perHour), perMinute: num(u.limit.perMinute), scope: u.limit.scope === 'all' ? 'all' : 'session' } : null,
    ...(sent || blocked || !u.error ? {} : { error: cleanReason(u.error) }),
  };

  return appendRow(larynxLogFile(root, who), row);
}

/**
 * qq_send_voice 开口时拿一个：一路记（warm / synthesized），说完 finish 记一行。绝不抛。
 *   const v = beginUtterance({ source: 'synth', text, key, limit });
 *   v.warm(await voiceServiceUp(url));  v.synthesized({ how: 'cache' | 'synth' | 'edge', file });
 *   v.finish({ sent, verified, blocked, error, seconds });
 * owner 认不出（测试、别的脚本）就什么都不记。
 */
export function beginUtterance({ source = 'synth', text = '', key = '', limit = null, owner = processOwner(), now = () => Date.now() } = {}) {
  const t0 = now();
  const u = { source, chars: [...String(text || '')].length, scope: key ? fingerprint(String(key)) : '', limit, warm: null, waitMs: null, seconds: null };
  let done = false;

  return {
    warm(up) { u.warm = typeof up === 'boolean' ? up : null; },
    synthesized({ how = '', file = '', ms = null } = {}) {
      if (how in SOURCES) u.source = how;

      u.waitMs = ms ?? now() - t0;

      if (file && /\.wav$/i.test(file)) u.seconds = wavSeconds(file);
    },
    finish({ sent = false, verified = null, blocked = '', error = '', seconds = null } = {}) {
      if (done || !owner) return null;

      done = true;

      try {
        return recordUtterance(owner.root, owner.who, { ...u, sent, verified, blocked: blocked || (sent ? '' : blockedOf(error)), error, seconds: seconds ?? u.seconds, ms: now() - t0 }, { now: now() });
      } catch { return null; }
    },
  };
}

// ── 算：今天说了几句、离上限还剩多少、身体影子 ─────────────────────────────────────

/** 离上限还剩多少：按会话算的（妹妹）取最紧的那个会话；按人算的（姐姐）算全部。纯函数。 */
export function remainingOf(rows, limit, now = Date.now()) {
  if (!limit || !(limit.perHour > 0)) return { perHour: null, remainingHour: null, perMinute: null, remainingMinute: null };

  const sent = rows.filter((r) => r.sent);
  const count = (since) => {
    if (limit.scope === 'all') return sent.filter((r) => r.at >= since).length;

    const by = new Map();

    for (const r of sent) if (r.at >= since) by.set(r.scope, (by.get(r.scope) || 0) + 1);

    return by.size > 0 ? Math.max(...by.values()) : 0;
  };

  return {
    perHour: limit.perHour, remainingHour: Math.max(0, limit.perHour - count(now - HOUR)),
    perMinute: limit.perMinute > 0 ? limit.perMinute : null, remainingMinute: limit.perMinute > 0 ? Math.max(0, limit.perMinute - count(now - 60e3)) : null,
    scope: limit.scope,
  };
}

/** 一批行 → 统计（纯函数）。 */
export function larynxStats(rows) {
  const sent = rows.filter((r) => r.sent);
  const bySource = Object.fromEntries(Object.keys(SOURCES).map((k) => [k, 0]));
  const blocked = {};

  for (const r of sent) bySource[r.source] = (bySource[r.source] || 0) + 1;

  for (const r of rows) if (!r.sent && r.blocked) blocked[r.blocked] = (blocked[r.blocked] || 0) + 1;

  const waits = rows.map((r) => r.waitMs).filter((x) => Number.isFinite(x));
  const checked = sent.filter((r) => typeof r.verified === 'boolean');

  return {
    tries: rows.length, said: sent.length,
    seconds: r2(sent.reduce((a, r) => a + num(r.seconds), 0)),
    bySource, blocked,
    failed: rows.filter((r) => !r.sent && !r.blocked).length,
    verified: checked.length > 0 ? { checked: checked.length, ok: checked.filter((r) => r.verified).length } : null,
    coldStarts: rows.filter((r) => r.warm === false).length,
    avgWaitMs: waits.length > 0 ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : null,
    maxWaitMs: waits.length > 0 ? Math.max(...waits) : null,
  };
}

/**
 * 身体影子：嗓子累不累、哑不哑（只算不用）。
 *   累：一小时里说了多少秒、几句（说 2 分钟以上开始累）；
 *   哑：免疫在扛 / 病着（炎症、感染、发烧）、着凉（免疫的 chill、皮肤冷）；睡着了就是不出声。
 * 系数是看着常识定的，11-14 跟身体核心一起校准。
 */
export function larynxBody(physio, { secondsLastHour = 0, saidLastHour = 0 } = {}) {
  const nw = physio?.now || null;
  const im = nw?.systems?.immune || {}, sk = nw?.systems?.skin || {};
  const tired = clamp01(Math.max((secondsLastHour - 120) / 480, (saidLastHour - 8) / 16));
  const sick = clamp01(Math.max(num(im.inflammation), num(im.infection), num(im.fever) / 1.5));
  const chill = clamp01(Math.max(num(im.chill) / Math.max(1, num(im.chillThreshold, 60)), num(sk.cold) - 0.3));
  const hoarse = clamp01(0.7 * sick + 0.35 * chill + 0.3 * tired);
  const why = [];

  if (tired > 0.2) why.push(`一小时里说了 ${saidLastHour} 句、${Math.round(secondsLastHour)} 秒`);

  if (sick > 0.2) why.push(im.phase && im.phase !== '没事' ? `免疫：${String(im.phase).slice(0, 8)}` : '身上在发炎');

  if (chill > 0.2) why.push('着凉了');

  return { asleep: Boolean(nw?.sleep?.asleep), tired: r2(tired), hoarse: r2(hoarse), why, physio: nw ? 'ok' : 'missing' };
}

/** 声带器官现在的样子（控制台、人体页用）。 */
export function larynxState(root, who, { now = Date.now() } = {}) {
  const rows = readRows(larynxLogFile(root, who), { since: now - DAY });
  const today = rows.filter((r) => r.at >= bjDayStart(now));
  const lastHour = rows.filter((r) => r.at >= now - HOUR);
  const last = rows.length > 0 ? rows.at(-1) : null;
  const limit = [...rows].reverse().find((r) => r.limit)?.limit || VOICE_LIMITS[who] || null;
  const h = larynxStats(lastHour);

  return {
    ok: true, shadow: true, who,
    today: larynxStats(today),
    lastHour: h,
    limit: remainingOf(rows, limit, now),
    last: last ? { at: last.at, source: last.source, seconds: last.seconds, sent: last.sent, verified: last.verified, blocked: last.blocked, warm: last.warm, waitMs: last.waitMs, error: last.error || '' } : null,
    body: larynxBody(physioNowOf(root, who), { secondsLastHour: h.seconds, saidLastHour: h.said }),
  };
}

/** 控制台「声带」块：今天、上限、身体影子、最近十次（没有原话）。 */
export function larynxOrgan(root, who, { now = Date.now(), n = 10 } = {}) {
  const st = larynxState(root, who, { now });
  const recent = readRows(larynxLogFile(root, who), { since: now - DAY }).slice(-n).reverse()
    .map((r) => ({ at: r.at, source: r.source, chars: r.chars, seconds: r.seconds, sent: r.sent, verified: r.verified, blocked: r.blocked, warm: r.warm, waitMs: r.waitMs, error: r.error || '' }));

  if (!st.last) return { ...st, ok: false, missing: true, reason: '还没有数据（刚接上，重启后开始记）', recent };

  return { ...st, recent };
}
