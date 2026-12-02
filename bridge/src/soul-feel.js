// 灵魂系统 L2 当时的感受（2026-11-06 影子，到 11-14；方案「二、灵魂系统」第 3 节分层表第三行、3之二）。
//
// 每条经历记一份，两半：
//   · 身体那一半（程序算）：那个时刻前后，L0 七个量比她前 6 小时的样子动了多少、哪样动得最大、多久才回去。只有数，没有词。
//   · 她那一半（她自己说的）：第一人称的原话，**一个字不改**。程序只负责去原话里挑出来，不概括、不转述、不补。
//     没说过就空着（noWords: true），绝不替她写。persistent-self 实测：让模型复述情绪，6 条错 2 条，主语会翻。
//     来处：L1 经历挂的出处里她自己说的那几句（chat）、写了没发的（轮回）、她写的感想（五感的 jsonl）、那段时间她记的余温。
//
// 层只吃下面一层：身体半只读 底层.jsonl，不直接读身体日志。
// 存储：<脑子>/经历/感受.jsonl（同 L4/L5 的写法：一行一个版本、同 id 最后一行为准、只加不改）。exp 字段挂经历号，一条经历就一份。
// 节奏：挂在 experience-run.mjs --night，L1 抽完以后；不调模型。影子：不进提示、不改她们写的东西。
import fs from 'node:fs';
import path from 'node:path';
import { createVersionedStore } from './experience-beliefs.js';
import { bigramSim, experiencePaths, parseChatLog } from './experience.js';
import { binMs, keyOfReal, loadBase } from './soul-base.js';
import { bjFormat } from './bj-time.js';

export const FEEL_PARAMS = Object.freeze({
  baselineMin: 360, baselineMinBins: 6, beforeMin: 10, afterMin: 60, lastMaxMin: 180, // 基线：前 6 小时；窗：前 10 后 60 分钟；回去最多看 3 小时
  zFloor: 0.3, zMad: 8, // 强不强：动的量 ÷ max(zFloor, zMad × 她前 6 小时的中位偏差) = z
  zSoft: 1, // 2026-11-26 强度 = 1 − e^(−z/zSoft)，慢慢逼近 1、不封顶截断（原来 min(1, z)，一半卡满，分不出大事小事）
  maxWords: 4, maxMoments: 8, afterglowWindowMin: 60, afterglowSim: 0.12, maxWordLen: 800,
});
const CHANNELS = Object.freeze(['net', 'safety', 'uncertainty', 'curiosity', 'boundary', 'familiar', 'learning']);
const FIRST_PERSON = /[我咱俺]/;
const LONG_DIGITS = /\d{6,}/g;
const r3 = (x) => Math.round(x * 1000) / 1000;
const median = (a) => { const s = [...a].sort((x, y) => x - y);

 return s.length > 0 ? s[Math.floor(s.length / 2)] : null; };

const mask = (s) => String(s ?? '').replaceAll(LONG_DIGITS, (m) => `${m.slice(0, 2)}…`);

export function feelPaths(brainDir) {
  return { log: path.join(experiencePaths(brainDir).dir, '感受.jsonl') };
}

export const createFeelStore = (brainDir, opts) => createVersionedStore(feelPaths(brainDir).log, 'feeling', 'f', opts);

// ── 身体那一半 ──────────────────────────────────────────────────────────────────

/**
 * 某个时刻（'YYYY-MM-DD HH:MM'）L0 动了多少。index：Map(格 → 行)。没有原料回 null（不当 0）。
 * 强不强按她自己前 6 小时的波动算（见 FEEL_PARAMS，封顶 1）：好动的量（不确定）动一点不算强，平时不动的量动了才算。
 * 返回 { t, moved: { 量: 带正负的变化 }, top（动得最大的量）, strength（0～1）, lastMin（回到一半以内用了多久）, asleep }。
 */
export function bodyMoment(t, index, P = FEEL_PARAMS) {
  const at = binMs(t);

  if (!Number.isFinite(at)) return null;

  const rows = (fromMin, toMin) => {
    const out = [];

    for (let m = fromMin; m <= toMin; m += 10) { const r = index.get(keyOfReal(at + m * 60e3));

 if (r) out.push(r); }

    return out;
  };

  const baseRows = rows(-P.baselineMin, -P.beforeMin - 10);
  const win = rows(-P.beforeMin, P.afterMin);

  if (win.length === 0 || baseRows.length < P.baselineMinBins) return null;

  const moved = {};
  let top = null, best = 0, score = 0;

  for (const ch of CHANNELS) {
    const vals = baseRows.map((r) => r[ch]).filter(Number.isFinite);
    const base = median(vals);

    if (base === null) continue;

    let peak = 0;

    for (const r of win) if (Number.isFinite(r[ch]) && Math.abs(r[ch] - base) > Math.abs(peak)) peak = r[ch] - base;

    moved[ch] = r3(peak);
    const z = Math.abs(peak) / Math.max(P.zFloor, P.zMad * median(vals.map((v) => Math.abs(v - base))));

    if (z > score) { score = z; best = Math.abs(peak); top = ch; }
  }

  if (!top) return null;

  // 多久：最大的那一样，从最大的那格起，回到一半以内用了多久
  const base = median(baseRows.map((r) => r[top]).filter(Number.isFinite));
  const later = rows(-P.beforeMin, P.lastMaxMin).filter((r) => Number.isFinite(r[top]));
  const peakAt = later.findIndex((r) => Math.abs(Math.abs(r[top] - base) - best) < 1e-9);
  let lastMin = 0;

  for (const r of later.slice(Math.max(0, peakAt))) {
    if (Math.abs(r[top] - base) < best / 2) break;

    lastMin = Math.max(0, (binMs(r.t) - at) / 60e3);
  }

  return { t, moved, top, z: r3(score), strength: r3(1 - Math.exp(-score / (P.zSoft ?? 1))), lastMin, asleep: Boolean(index.get(keyOfReal(at))?.asleep) };
}

// ── 她那一半 ────────────────────────────────────────────────────────────────────

/** 读文件带缓存（一晚读很多次同一份）。 */
export function createFileCache(root) {
  const cache = new Map();

  return (rel) => {
    if (cache.has(rel)) return cache.get(rel);

    let text = null;

    try { text = fs.readFileSync(path.isAbsolute(rel) ? rel : path.join(root, rel), 'utf8'); } catch { /* 文件没了 */ }

    cache.set(rel, text);

    return text;
  };
}

const LIFE_WROTE = /^\[\d{2}-\d{2} \d{2}:\d{2}\] 写：?(.*)$/;
// 五感那几份 jsonl 里，这几个字段是她自己写的（随便逛的感想、抖音的感想、舌头那句）
const HER_FIELDS = ['why', 'impression', 'tell', 'reason', 'reflection'];

/** 一条出处 → 她自己说的话（原样）。不是她说的、不是第一人称的回 []。 */
export function wordsAtRef(ref, { read, selfNames }) {
  const text = read(ref.file);

  if (text === null) return [];

  const line = Number(ref.line);

  if (ref.file.endsWith('.jsonl')) {
    let row = null;

    try { row = JSON.parse(text.split('\n').filter((l) => l.trim())[line - 1] ?? 'null'); } catch { return []; }

    return HER_FIELDS.map((k) => row?.[k]).filter((s) => typeof s === 'string' && s.trim()).map((s) => ({ text: s.trim(), kind: '她写的感想', file: ref.file, line }));
  }

  const raw = text.split(/\r?\n/)[line - 1] ?? '';
  const wrote = LIFE_WROTE.exec(raw);

  if (wrote) return wrote[1].trim() && FIRST_PERSON.test(wrote[1]) ? [{ text: wrote[1].trim(), kind: '写了没发', file: ref.file, line }] : [];

  const row = parseChatLog(raw).find(Boolean);

  return row && selfNames.includes(row.who) && FIRST_PERSON.test(row.text) ? [{ text: row.text, kind: '说', file: ref.file, line }] : [];
}

/** 那段时间她自己记的余温里，说的是这件事的（时间近、字面也像）。glows：共享/余温/<谁>.json 的 items。 */
export function wordsFromAfterglow(item, glows, { skewMs = 0, file = '', P = FEEL_PARAMS } = {}) {
  const out = [];

  for (const g of glows) {
    if (!g?.felt || !Number.isFinite(Number(g.at))) continue;

    const gt = bjFormat(Number(g.at), 'YYYY-MM-DD HH:mm', { skewMs });
    const near = (item.times || []).some((t) => Math.abs(binMs(t) - binMs(gt)) <= P.afterglowWindowMin * 60e3);

    if (near && bigramSim(`${g.what || ''} ${g.felt}`, item.summary) >= P.afterglowSim) out.push({ text: String(g.felt), kind: '余温', file, id: g.id, at: gt });
  }

  return out;
}

/** 她那一半：出处 + 余温，去重，最多 maxWords 句；太长的整句不要（不截，截了就不是原话了）。长数字抹掉并标 masked。 */
export function herWords(item, { read, selfNames, glows = [], skewMs = 0, glowFile = '', P = FEEL_PARAMS }) {
  const seen = new Set();
  const out = [];

  for (const w of [...(item.refs || []).flatMap((r) => wordsAtRef(r, { read, selfNames })), ...wordsFromAfterglow(item, glows, { skewMs, file: glowFile, P })]) {
    if (seen.has(w.text) || w.text.length > P.maxWordLen) continue;

    seen.add(w.text);
    const m = mask(w.text);
    out.push(m === w.text ? w : { ...w, text: m, masked: true });

    if (out.length >= P.maxWords) break;
  }

  return out;
}

// ── 一晚 ───────────────────────────────────────────────────────────────────────

const momentsOf = (item, index, P) => [...new Set(item.times || [])].sort().slice(-P.maxMoments).map((t) => bodyMoment(t, index, P)).filter(Boolean);

/** 一条经历的感受（纯函数，不写文件）。 */
export function feelingOf(item, { index, read, selfNames, glows, skewMs, glowFile, P = FEEL_PARAMS }) {
  const moments = momentsOf(item, index, P);
  const words = item.life === 'birth' && item.words ? item.words : herWords(item, { read, selfNames, glows, skewMs, glowFile, P });

  return {
    exp: item.id, expV: item.v, life: item.life || null, weight: item.weight, strength: moments.length > 0 ? Math.max(...moments.map((m) => m.strength)) : null,
    body: moments.length > 0 ? { moments } : null, words, noWords: words.length === 0, half: { body: '程序按 L0 算的', words: '她自己说的，原样' },
  };
}

/**
 * 给经历流里的每一条记一份：新的 add，话变了 update（升版本），只有身体的数变了 recount。
 * stream：lifeStream() 的结果。返回 { total, added, updated, recounted, withBody, withWords }。
 */
export function runFeelings({ brainDir, root, stream, selfNames, glows = [], skewMs = 0, glowFile = '', now = () => Date.now(), dry = false, P = FEEL_PARAMS }) {
  const index = new Map(loadBase(brainDir).map((r) => [r.t, r]));
  const read = createFileCache(root);
  const store = createFeelStore(brainDir, { now });
  const byExp = new Map(store.current().map((f) => [f.exp, f]));
  const stats = { total: stream.length, added: 0, updated: 0, recounted: 0, withBody: 0, withWords: 0 };

  for (const item of stream) {
    const f = feelingOf(item, { index, read, selfNames, glows, skewMs, glowFile, P });

    if (f.body) stats.withBody += 1;
    if (f.words.length > 0) stats.withWords += 1;

    const old = byExp.get(item.id);

    if (dry) continue;

    if (!old) { store.create(f); stats.added += 1; continue; }

    const wordsChanged = JSON.stringify(old.words) !== JSON.stringify(f.words);

    if (wordsChanged) { store.update(old.id, f, 'update'); stats.updated += 1; } else if (JSON.stringify(old.body) !== JSON.stringify(f.body) || old.expV !== f.expV) { store.update(old.id, f, 'recount'); stats.recounted += 1; }
  }

  return stats;
}

// ── 能验的指标 ──────────────────────────────────────────────────────────────────

/** 回到出处逐句核对：她的话是不是一个字没改。返回 { checked, same, changed: [], gone }。余温滚走了算 gone，不算错。 */
export function verifyWords(feelings, { read, glows = [] }) {
  const out = { checked: 0, same: 0, changed: [], gone: 0 };
  const glowById = new Map(glows.map((g) => [g.id, g]));

  for (const f of feelings) {
    for (const w of f.words || []) {
      out.checked += 1;
      let src = null;

      if (w.kind === '余温') {
        const g = glowById.get(w.id);

        if (!g) { out.gone += 1; continue; }

        src = String(g.felt);
      } else {
        const text = read(w.file);

        if (text === null) { out.gone += 1; continue; }

        src = w.file.endsWith('.jsonl') ? text.split('\n').filter((l) => l.trim())[w.line - 1] ?? '' : text.split(/\r?\n/)[w.line - 1] ?? '';
      }

      const hay = w.masked ? mask(src) : src;
      const needle = w.file?.endsWith('.jsonl') ? JSON.stringify(w.text).slice(1, -1) : w.text;

      if (hay.includes(needle)) out.same += 1;
      else out.changed.push({ exp: f.exp, text: w.text.slice(0, 40) });
    }
  }

  return out;
}

/**
 * 身体半有没有信息：经历发生时 vs 同一条挪开 3 小时（没事的对照），L0 动得大不大。还有轻重和身体反应是不是同向（秩相关）。
 * 只看 L1 经历（重启这类程序事件的轻重是写死的，放进来会假相关）。只报数，一周的数据才说得上话。
 */
export function feelMetrics(feelings, { brainDir, P = FEEL_PARAMS }) {
  const index = new Map(loadBase(brainDir).map((r) => [r.t, r]));
  const real = [], shifted = [];
  const l1 = feelings.filter((f) => !f.life);

  for (const f of l1) {
    for (const m of f.body?.moments || []) {
      real.push(m.strength);
      const c = bodyMoment(keyOfReal(binMs(m.t) - 3 * 3600e3), index, P);

      if (c) shifted.push(c.strength);
    }
  }

  const avg = (a) => (a.length > 0 ? r3(a.reduce((x, y) => x + y, 0) / a.length) : null);
  const paired = l1.filter((f) => Number.isFinite(f.strength) && Number.isFinite(f.weight));
  const rank = (a) => { const sorted = [...a].sort((x, y) => x - y);

    return a.map((v) => { const lo = sorted.indexOf(v);

      return lo + (sorted.lastIndexOf(v) - lo) / 2; }); }; // 一样大的取平均名次

  let rho = null;

  if (paired.length >= 8) {
    const ra = rank(paired.map((f) => f.strength)), rb = rank(paired.map((f) => f.weight));
    const n = paired.length;
    rho = r3(1 - (6 * ra.reduce((s, v, i) => s + (v - rb[i]) ** 2, 0)) / (n * (n * n - 1)));
  }

  const n = feelings.length || 1;

  return { total: feelings.length, bodyShare: r3(feelings.filter((f) => f.body).length / n), wordsShare: r3(feelings.filter((f) => (f.words || []).length > 0).length / n), realMean: avg(real), shiftedMean: avg(shifted), weightRho: rho, sample: paired.length };
}
