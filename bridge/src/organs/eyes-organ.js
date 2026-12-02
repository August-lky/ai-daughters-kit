// 眼睛器官（2026-11-05 老大：「认图里的字应该是眼睛器官的一部分」）。
//
// 眼睛原来散成四块，彼此不认识：
//   1. 看图 src/image-view.js（群聊、私聊收到的图、动图、视频抽帧拼图），现在在用；
//   2. 新眼睛 src/eyes.js（see-now，影子期，记 logs/eyes-shadow.jsonl，11-14 换上）；
//   3. 认字 src/image-text.js（RapidOCR，认出图里的字去对梗）；
//   4. eyes_look 工具（看家里的图片、视频，逻辑在 eyes.js 的 seeFile）。
//   刷抖音、B 站看视频是插件自己抽帧，这里不管（只记个账：那条线不在眼睛器官里）。
// 这里是它们的门面：代码不搬家，原来的 import 都不改；四块各在自己干完活的地方报一声（noteLook / noteRead），
// 眼睛器官记一行进 共享/眼睛/看-<who>.jsonl，再从这些行算出今天看了多少、看清没有、认没认出字、对没对上梗、慢不慢、新眼睛影子差多少。
//
// 2026-11-06 全身打通检查 身1：姐姐的图一到就提前下载（sister.mjs prefetchImages），下载不等于看。提前下载只记一行 type:'fetch'（from:'prefetch'），
// 不算「看」，不打视网膜，也不进五感；真附进提示、叫成功了才记 type:'look'（image-view.js 的 noteAttached）。新眼睛影子的差别和快慢还记在 fetch 行上，校准照用。
//
// 规矩：
//   · 不记图里的原文，不记 QQ 号、链接、文件名；同一张图只留 10 位指纹（把「看」和「认字」两行对上用）。
//   · 影子期：只记、只算，不改她看到的内容，不进提示。
//   · 身体影子（看久了眼睛酸、困了眼睛花）只算成器官状态，11-14 跟身体核心一起校准，接不接到行为上老大定。
import path from 'node:path';
import { DAY, HOUR, appendRow, bjDayStart, clamp01, cleanReason, fingerprint, num, numOrNull, physioNowOf, processOwner, r2, readRows } from './organ-log.js';

export const EYES_ORGAN_VERSION = 1;
export const eyesLogFile = (root, who) => path.join(root, '共享', '眼睛', `看-${who}.jsonl`);

// 看的是哪种
export const LOOK_KINDS = Object.freeze({ image: '聊天的图', anim: '动图', video: '视频', file: '家里的文件' });
// 没看清的原因（只存代码，不存原话）
export const WHY = Object.freeze({ too_big: '太大', download: '下载失败', extract: '抽帧失败', format: '不是能看的格式', empty: '没画面', shield: '图里有疑似指令，挡了', other: '别的原因' });
// 认字以后对上了什么
export const MATCH = Object.freeze({ book: '对上梗本', library: '对上图书馆', search: '提醒可以去查' });
export const SLOW_MS = 5000; // 看一张超过 5 秒算慢

/** 看图那边给的一句原因 → 原因代码。 */
export function whyOf(reason) {
  const s = String(reason ?? '');

  if (!s) return '';

  if (/像在下指令/.test(s)) return 'shield';

  if (/太大|尺寸|超限|超过/.test(s)) return 'too_big';

  if (/抽帧|拼图|ffmpeg/i.test(s)) return 'extract';

  if (/下载|过期|超时|没给到|没取到|没拿到|获取失败|没有能下载|链接/.test(s)) return 'download';

  if (/格式|不是图片|不是能看|不是视频/.test(s)) return 'format';

  if (/没看到画面|纯音频|没有画面/.test(s)) return 'empty';

  return 'other';
}

/** 新眼睛影子那一行（eyes.js 的 shadowLook / video-watch.js 的 shadowVideo 返回的）→ 只留数字：老路 / 新眼睛各多少 token、几帧。 */
export function shadowDiff(rec) {
  if (!rec || typeof rec !== 'object') return null;

  if (rec.error) return { error: cleanReason(rec.error, 40) };

  const o = rec.old || {}, n = rec.new || {};

  return {
    oldTokens: numOrNull(o.tokens), newTokens: numOrNull(n.tokens),
    oldFrames: numOrNull(o.frames), newFrames: numOrNull(n.frames), ms: numOrNull(n.ms),
  };
}

const kindOk = (k) => (k in LOOK_KINDS ? k : 'image');

/** 记一次「看」。look: { kind, from, clear, why, how, frames, ms, fp, shadow }。返回写下的那行（写不下 null）。 */
export function recordLook(root, who, look = {}, { now = Date.now() } = {}) {
  const clear = Boolean(look.clear);
  const row = {
    v: EYES_ORGAN_VERSION, at: now, who, type: 'look',
    kind: kindOk(look.kind), from: look.from === 'home' ? 'home' : 'chat', clear,
    why: clear ? '' : (look.why in WHY ? look.why : whyOf(look.why) || 'other'),
    how: String(look.how || '').slice(0, 16),
    frames: numOrNull(look.frames, Math.round), ms: numOrNull(look.ms, Math.round),
    fp: /^[\da-f]{10}$/.test(String(look.fp || '')) ? look.fp : '',
    shadow: look.shadow && typeof look.shadow === 'object' ? look.shadow : null,
  };

  return appendRow(eyesLogFile(root, who), row);
}

/** 记一次提前下载（身1）：只是图到手了，她还没看。字段跟 look 一样，type 是 fetch；别的地方按 type === 'look' 数「看」，自然数不到它。 */
export function recordFetch(root, who, look = {}, { now = Date.now() } = {}) {
  const clear = Boolean(look.clear);
  const row = {
    v: EYES_ORGAN_VERSION, at: now, who, type: 'fetch',
    kind: kindOk(look.kind), from: 'prefetch', clear,
    why: clear ? '' : (look.why in WHY ? look.why : whyOf(look.why) || 'other'),
    how: String(look.how || '').slice(0, 16),
    frames: numOrNull(look.frames, Math.round), ms: numOrNull(look.ms, Math.round),
    fp: /^[\da-f]{10}$/.test(String(look.fp || '')) ? look.fp : '',
    shadow: look.shadow && typeof look.shadow === 'object' ? look.shadow : null,
  };

  return appendRow(eyesLogFile(root, who), row);
}

/**
 * 记一次挡图里的疑似指令（身8，src/image-shield.js）。shield: { action: mask | block | busy | unread, lines, rules, snip, fp }。
 * 不留原文：只有几行、哪条规则、抹了号的很短一截。同一进程同一张图 30 分钟只记一回（提前下载、工具再看都会过这里）。
 */
const shieldSeen = new Map();

export function noteShield(shield, { owner = processOwner(), now = Date.now() } = {}) {
  if (!owner) return null;

  const key = `${shield.fp}|${shield.action}`;

  if (shield.fp && now - (shieldSeen.get(key) || 0) < 30 * 60e3) return null;

  shieldSeen.set(key, now);

  if (shieldSeen.size > 300) shieldSeen.delete(shieldSeen.keys().next().value);

  return appendRow(eyesLogFile(owner.root, owner.who), {
    v: EYES_ORGAN_VERSION, at: now, who: owner.who, type: 'shield', action: String(shield.action).slice(0, 8), lines: numOrNull(shield.lines, Math.round),
    rules: (shield.rules || []).map((r) => String(r).slice(0, 16)).slice(0, 5), snip: String(shield.snip || '').replaceAll(/\d{4,}/g, '#').slice(0, 10),
    fp: /^[\da-f]{10}$/.test(String(shield.fp || '')) ? shield.fp : '',
  });
}

/** 记一次「认字」。read: { fp, read（认出字没有）, match（book / library / search / ''）, ms }。 */
export function recordRead(root, who, read = {}, { now = Date.now() } = {}) {
  const row = {
    v: EYES_ORGAN_VERSION, at: now, who, type: 'read',
    fp: /^[\da-f]{10}$/.test(String(read.fp || '')) ? read.fp : '',
    read: Boolean(read.read), match: read.match in MATCH ? read.match : '',
    ms: numOrNull(read.ms, Math.round),
  };

  return appendRow(eyesLogFile(root, who), row);
}

// ── 四块各自报一声（按进程认是谁；认不出就不记）─────────────────────────────────────
const SHADOW_WAIT_MS = 120e3;

/**
 * 看完了报一声。shadow 可以是新眼睛影子的 Promise（等它看完把差别一起记上，最多等两分钟；等不到就不带）。
 * 不 await 也行，绝不抛。owner 测试时可以直接给 { root, who }。
 */
export function noteLook(look, { shadow = null, owner = processOwner(), now = () => Date.now() } = {}) {
  if (!owner) return Promise.resolve(null);

  const record = look?.from === 'prefetch' ? recordFetch : recordLook; // 提前下载不算看（身1）
  const write = (rec) => record(owner.root, owner.who, { ...look, shadow: shadowDiff(rec) }, { now: now() });

  if (!shadow || typeof shadow.then !== 'function') return Promise.resolve(write(null));

  let timer = null;
  const late = new Promise((r) => { timer = setTimeout(() => r(null), SHADOW_WAIT_MS); timer.unref?.(); });

  return Promise.race([Promise.resolve(shadow).catch(() => null), late]).then((rec) => { clearTimeout(timer);

 return write(rec); });
}

/** 认字那边报一声：一条消息里认过的几张。rows: [{ buffer, read, match }]，ms 是这条消息认字一共花的。 */
export function noteRead(rows, { ms = null, owner = processOwner(), now = () => Date.now() } = {}) {
  if (!owner || !Array.isArray(rows)) return [];

  return rows.map((r) => recordRead(owner.root, owner.who, { fp: fingerprint(r.buffer), read: r.read, match: r.match, ms }, { now: now() }));
}

/** 字节的指纹（给调用方：看的那张和认字的那张用同一份字节算，两行才对得上）。 */
export { fingerprint as lookFingerprint } from './organ-log.js';

// ── 算：今天看了多少、看清没有、认没认出字、对没对上梗、慢不慢、影子差多少 ──────────────────────
const avg = (xs) => (xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : null);

/** 一批行 → 统计（纯函数）。 */
export function eyesStats(rows) {
  const looks = rows.filter((r) => r.type === 'look');
  const reads = rows.filter((r) => r.type === 'read');
  const fetches = rows.filter((r) => r.type === 'fetch'); // 提前下载（身1）：不算看，快慢和新眼睛影子的差别还从它们算
  const byKind = Object.fromEntries(Object.keys(LOOK_KINDS).map((k) => [k, 0]));
  const blurred = Object.fromEntries(Object.keys(WHY).map((k) => [k, 0]));
  const matched = Object.fromEntries(Object.keys(MATCH).map((k) => [k, 0]));

  for (const l of looks) {
    byKind[l.kind] = (byKind[l.kind] || 0) + 1;

    if (!l.clear) blurred[l.why || 'other'] = (blurred[l.why || 'other'] || 0) + 1;
  }

  for (const r of reads) if (r.match) matched[r.match] = (matched[r.match] || 0) + 1;

  const ms = [...looks, ...fetches].map((l) => l.ms).filter((x) => Number.isFinite(x));
  const sh = [...looks, ...fetches].map((l) => l.shadow).filter((s) => s && Number.isFinite(s.oldTokens) && Number.isFinite(s.newTokens));
  const clear = looks.filter((l) => l.clear).length;

  return {
    looks: looks.length, clear, unclear: looks.length - clear, fetched: fetches.length,
    shielded: rows.filter((r) => r.type === 'shield' && (r.action === 'mask' || r.action === 'block')).length,
    clearRate: looks.length > 0 ? r2(clear / looks.length) : null,
    byKind, blurred,
    read: { tried: reads.length, gotText: reads.filter((r) => r.read).length, matched },
    avgMs: ms.length > 0 ? Math.round(avg(ms)) : null,
    slow: ms.filter((x) => x > SLOW_MS).length,
    shadow: sh.length > 0
      ? { n: sh.length, oldTokens: Math.round(avg(sh.map((s) => s.oldTokens))), newTokens: Math.round(avg(sh.map((s) => s.newTokens))), saved: r2(1 - avg(sh.map((s) => s.newTokens)) / Math.max(1, avg(sh.map((s) => s.oldTokens)))) }
      : null,
  };
}

/**
 * 身体影子：眼睛花不花（只算不用）。
 * 困（睡眠压力 S、睡眠债）、累（肌肉骨骼的累）、一小时里看得多（眼睛酸）都会让眼睛花；睡着了就是闭着眼。
 * 系数是看着常识定的，11-14 跟身体核心一起校准。
 */
export function eyesBody(physio, { lookedLastHour = 0 } = {}) {
  const nw = physio?.now || null;

  if (nw?.sleep?.asleep) return { closed: true, blur: 0, strain: 0, why: ['睡着了，闭着眼'] };

  const sleepy = clamp01((num(nw?.sleep?.S) - 0.55) / 0.35);
  const debt = clamp01(num(nw?.sleep?.debtH) / 6);
  const tired = clamp01((num(nw?.systems?.musculo?.fatigue) - 0.5) / 0.5);
  const strain = clamp01((lookedLastHour - 20) / 40);
  const blur = clamp01(0.55 * sleepy + 0.25 * debt + 0.15 * tired + 0.3 * strain);
  const why = [];

  if (sleepy > 0.2) why.push('困了');

  if (debt > 0.2) why.push('欠着觉');

  if (tired > 0.2) why.push('身上累');

  if (strain > 0.2) why.push(`一小时里看了 ${lookedLastHour} 回`);

  return { closed: false, blur: r2(blur), strain: r2(strain), why, physio: nw ? 'ok' : 'missing' };
}

/** 眼睛器官现在的样子（控制台、人体页用）。 */
export function eyesState(root, who, { now = Date.now() } = {}) {
  const rows = readRows(eyesLogFile(root, who), { since: now - DAY });
  const dayStart = bjDayStart(now);
  const today = rows.filter((r) => r.at >= dayStart);
  const lastHour = rows.filter((r) => r.at >= now - HOUR);
  const lastLook = [...rows].reverse().find((r) => r.type === 'look') || null;

  return {
    ok: true, shadow: true, who,
    today: eyesStats(today),
    lastHour: eyesStats(lastHour),
    last: lastLook ? { at: lastLook.at, kind: lastLook.kind, from: lastLook.from, clear: lastLook.clear, why: lastLook.why, ms: lastLook.ms } : null,
    body: eyesBody(physioNowOf(root, who), { lookedLastHour: lastHour.filter((r) => r.type === 'look').length }),
  };
}

/** 控制台「眼睛」块：今天的统计、身体影子、最近十次（只有种类、看清没有、原因、快慢，没有内容）。 */
export function eyesOrgan(root, who, { now = Date.now(), n = 10 } = {}) {
  const st = eyesState(root, who, { now });
  const recent = readRows(eyesLogFile(root, who), { since: now - DAY }).filter((r) => r.type === 'look').slice(-n).reverse()
    .map((r) => ({ at: r.at, kind: r.kind, from: r.from, clear: r.clear, why: r.why, how: r.how, frames: r.frames, ms: r.ms, shadow: r.shadow }));

  if (!st.last) return { ...st, ok: false, missing: true, reason: '还没有数据（刚接上，重启后开始记）', recent };

  return { ...st, recent };
}

