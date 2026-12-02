// 听觉通路（2026-10-30 老大批准「旋律第一期」）。
// 两个模型都没有音频输入。小鲸鱼在 M15 里说不想「靠别人说好不好听」，想自己判断，哪怕判断得不准。
// 老大的想法是照人的听觉通路做「生物模拟」：耳蜗 → 听觉皮层 →（以后）身体反应 / 激素。这一期做到听觉皮层，不接激素。
// 原则：给她原始的感知材料，不给结论。这里只量结构事实（往哪走、跳多大、哪里重复、哪里出乎意料、紧张在哪落地），
// 不写「好听 / 抓耳 / 动人」这种评价；所有输出都标明是机器量出来的、声音画成的图，不是「你听到了」。
//
// 三层：
//   (a) 耳蜗层 cochlea()：按 mel 频段（耳蜗基底膜的粗略近似）随时间统计能量，只用来画图和算响度、亮度起伏。
//   (b) 听觉皮层层 analyzeAuditory()：几行短句（facts）+ 一个结构化对象 features（以后给激素用，字段名见 FEATURES 注释）。
//   (c) 画图 renderAuditoryImage()：交给系统 Python 的 Pillow 画 PNG（本机没有 matplotlib，不新装包）。
// 输入都是读谱（score.js）已经算出来的东西：crepe 音高帧、节拍、和弦、调性；耳蜗层另外要那段混音的采样。
// 纯函数为主，测试（scripts/test-auditory.mjs）直接喂合成数据。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseChord, jianpu, spellFor, barMeter, voicedPitches, keyFromPitches } from './score.js';

export const AUDITORY_VERSION = 1;
const HERE = path.dirname(fileURLToPath(import.meta.url));
// AUDITORY_STATE_DIR 只给实测用（不往活的 state 里写测试记录）
const STATE = process.env.AUDITORY_STATE_DIR || path.join(HERE, '..', 'state');
/** 给控制台读的「最近听过的曲子」：一行一首（格式见 recordHeard）。 */
export const HEARD_FILE = path.join(STATE, 'heard-music.jsonl');
export const HEARD_IMAGE_DIR = path.join(STATE, 'heard-music');
const HEARD_MAX_ROWS = 200;
const HEARD_MAX_IMAGES = 100;
const PLOT_SCRIPT = path.join(HERE, 'auditory_plot.py');

const MAJOR = [6.35, 2.23, 3.48, 2.33, 4.38, 4.09, 2.52, 5.19, 2.39, 3.66, 2.29, 2.88];
const MINOR = [6.33, 2.68, 3.52, 5.38, 2.6, 3.53, 2.54, 4.75, 3.98, 2.69, 3.34, 3.17];
const INTERVALS = ['同音', '小二度', '大二度', '小三度', '大三度', '纯四度', '三全音', '纯五度', '小六度', '大六度', '小七度', '大七度', '八度'];
const mod12 = (x) => ((x % 12) + 12) % 12;
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;
const pct = (x) => `${Math.round(x * 100)}%`;
const round = (x, d = 2) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10 ** d) / 10 ** d);
const sum = (a) => a.reduce((x, y) => x + y, 0);
const dur = (n) => n.t1 - n.t0;
const wmean = (notes) => sum(notes.map((n) => n.midi * dur(n))) / Math.max(1e-9, sum(notes.map(dur)));

/** 音程名（半音数 → 「大六度」）；超过八度的写「八度又……」。 */
export function intervalName(semi) {
  const a = Math.abs(Math.round(semi));

  if (a <= 12) return INTERVALS[a];

  return a % 12 === 0 ? `${a / 12} 个八度` : `八度又${INTERVALS[a % 12]}`;
}

// ── (a) 耳蜗层 ─────────────────────────────────────────────────────────────
function fft(re, im) {
  const n = re.length;

  for (let i = 1, j = 0; i < n; i++) {
    let bit = n >> 1;

    for (; j & bit; bit >>= 1) j ^= bit;

    j ^= bit;

    if (i < j) { [re[i], re[j]] = [re[j], re[i]]; [im[i], im[j]] = [im[j], im[i]]; }
  }

  for (let len = 2; len <= n; len <<= 1) {
    const ang = (-2 * Math.PI) / len, wr = Math.cos(ang), wi = Math.sin(ang), half = len >> 1;

    for (let i = 0; i < n; i += len) {
      let cr = 1, ci = 0;

      for (let k = 0; k < half; k++) {
        const a = i + k, b = a + half;
        const tr = re[b] * cr - im[b] * ci, ti = re[b] * ci + im[b] * cr;
        re[b] = re[a] - tr; im[b] = im[a] - ti; re[a] += tr; im[a] += ti;
        const nr = cr * wr - ci * wi; ci = cr * wi + ci * wr; cr = nr;
      }
    }
  }
}

const mel = (f) => 2595 * Math.log10(1 + f / 700);
const unmel = (m) => 700 * (10 ** (m / 2595) - 1);
function melBank(bands, size, rate, fmin, fmax) {
  const edges = Array.from({ length: bands + 2 }, (_, i) => unmel(mel(fmin) + ((mel(fmax) - mel(fmin)) * i) / (bands + 1)));
  const binHz = rate / size;

  return Array.from({ length: bands }, (_, b) => {
    const [lo, mid, hi] = [edges[b], edges[b + 1], edges[b + 2]];
    const k0 = Math.max(1, Math.floor(lo / binHz)), k1 = Math.min(size / 2, Math.ceil(hi / binHz));
    const w = [];

    for (let k = k0; k <= k1; k++) {
      const f = k * binHz;
      w.push(f <= mid ? Math.max(0, (f - lo) / (mid - lo)) : Math.max(0, (hi - f) / (hi - mid)));
    }

    return { k0, w, center: mid };
  });
}

/**
 * 耳蜗层：mono 采样 → 每帧各 mel 频段的能量（dB）、响度（各频段能量的 0.3 次方相加，约等于人对响度的压缩，归一到 0–1）、
 * 亮度（频谱重心 Hz，太轻的帧为 null）、起音强度 flux（各频段对数能量的正增量之和，用来找重音）。
 */
export function cochlea(samples, rate, { bands = 40, fmin = 60, fmax = 11_000, hop = 0.02, size = 2048 } = {}) {
  const hopN = Math.max(1, Math.round(hop * rate));
  const frames = samples.length >= size ? Math.floor((samples.length - size) / hopN) + 1 : 0;
  const bank = melBank(bands, size, rate, fmin, Math.min(fmax, rate / 2 - 1));
  const win = Float64Array.from({ length: size }, (_, i) => 0.5 - 0.5 * Math.cos((2 * Math.PI * i) / (size - 1)));
  const re = new Float64Array(size), im = new Float64Array(size), pow = new Float64Array(size / 2 + 1);
  const energyDb = [], loud = new Float64Array(frames), bright = new Array(frames).fill(null), flux = new Float64Array(frames);
  const binHz = rate / size, kLo = Math.floor(fmin / binHz), kHi = Math.min(size / 2, Math.ceil(fmax / binHz));
  let prev = null;

  for (let f = 0; f < frames; f++) {
    const off = f * hopN;

    for (let i = 0; i < size; i++) { re[i] = samples[off + i] * win[i]; im[i] = 0; }

    fft(re, im);
    let ps = 0, pf = 0;

    for (let k = 0; k <= size / 2; k++) {
      pow[k] = re[k] * re[k] + im[k] * im[k];

      if (k >= kLo && k <= kHi) { ps += pow[k]; pf += pow[k] * k * binHz; }
    }

    const e = new Float32Array(bands);
    let l = 0, fl = 0;

    for (let b = 0; b < bands; b++) {
      let s = 0;
      const { k0, w } = bank[b];

      for (let j = 0; j < w.length; j++) s += w[j] * pow[k0 + j];

      e[b] = 10 * Math.log10(s + 1e-10);
      l += s ** 0.3;

      if (prev) fl += Math.max(0, e[b] - prev[b]);
    }

    energyDb.push(e);
    loud[f] = l; flux[f] = fl / bands;
    bright[f] = ps > 0 ? pf / ps : null;
    prev = e;
  }

  const maxL = Math.max(1e-12, ...loud);

  for (let f = 0; f < frames; f++) { loud[f] /= maxL;

 if (loud[f] < 0.05) bright[f] = null; }

  return { hop: hopN / rate, rate, bands, centers: bank.map((b) => b.center), energyDb, loudness: [...loud], brightness: bright, flux: [...flux] };
}

// ── (b) 听觉皮层层 ─────────────────────────────────────────────────────────
/**
 * crepe 音高帧 → 音符 [{t0, t1, midi}]：有声帧中值平滑后取整到半音，相邻同音连起来；短于 minDur 的毛刺去掉
 * （毛刺两边是同一个音就接回去）；离前后几个音差将近一个八度以上的当泛音挪回去。
 */
export function melodyNotes(frames, { minDur = 0.08, joinGap = 0.07 } = {}) {
  const v = voicedPitches(frames).map((x) => ({ t: x.t, m: Math.round(x.ms) }));

  if (v.length === 0) return [];

  const gaps = v.slice(1).map((x, i) => x.t - v[i].t).filter((g) => g > 0).sort((a, b) => a - b);
  const hop = Math.min(0.05, gaps[Math.floor(gaps.length / 2)] || 0.02);
  const raw = [];

  for (const f of v) {
    const last = raw.at(-1);

    if (last && f.m === last.midi && f.t - last.t1 <= joinGap) last.t1 = f.t + hop;
    else raw.push({ t0: f.t, t1: f.t + hop, midi: f.m });
  }

  const join = (list) => {
    const out = [];

    for (const n of list) {
      const last = out.at(-1);

      if (last && last.midi === n.midi && (n.t0 - last.t1 <= joinGap || (n.bridged && n.t0 - last.t1 <= 0.15))) last.t1 = n.t1;
      else out.push({ t0: n.t0, t1: n.t1, midi: n.midi });
    }

    return out;
  };

  const kept = [];
  let dropped = false;

  for (const n of raw) {
    if (dur(n) < minDur) { dropped = true; continue; }

    kept.push({ ...n, bridged: dropped });
    dropped = false;
  }

  const notes = join(kept);

  for (let i = 0; i < notes.length; i++) {
    const near = notes.slice(Math.max(0, i - 4), i + 5).filter((_, j) => j !== Math.min(i, 4)).map((n) => n.midi).sort((a, b) => a - b);

    if (near.length < 3) continue;

    const med = near[Math.floor(near.length / 2)];

    while (notes[i].midi - med > 9) notes[i].midi -= 12;
    while (med - notes[i].midi > 9) notes[i].midi += 12;
  }

  return join(notes).map((n) => ({ t0: round(n.t0, 3), t1: round(n.t1, 3), midi: n.midi }));
}

/** 不加点的八度：选让「加了点的音」最少的那个（同 renderCard）。 */
function jianpuCenter(notes, doh) {
  const sung = notes.map((n) => n.midi).sort((a, b) => a - b);
  const med = sung[Math.floor(sung.length / 2)] ?? 64;
  const base = doh + 12 * Math.floor((med - doh) / 12);
  const marks = (c) => sung.filter((m) => m < c || m >= c + 12).length;

  return [base - 12, base, base + 12].sort((x, y) => marks(x) - marks(y))[0];
}

export function contourOf(notes) {
  if (notes.length < 4) return null;

  const n = notes.length, third = Math.max(1, Math.floor(n / 3));
  const first = wmean(notes.slice(0, third)), middle = wmean(notes.slice(third, n - third)), last = wmean(notes.slice(n - third));
  // 时长加权的直线拟合：每 10 秒升 / 降几个半音
  const w = notes.map(dur), x = notes.map((m) => (m.t0 + m.t1) / 2), y = notes.map((m) => m.midi);
  const W = sum(w), mx = sum(x.map((v, i) => v * w[i])) / W, my = sum(y.map((v, i) => v * w[i])) / W;
  const sxx = sum(x.map((v, i) => w[i] * (v - mx) ** 2)), sxy = sum(x.map((v, i) => w[i] * (v - mx) * (y[i] - my)));
  const slope = sxx > 0 ? (sxy / sxx) * 10 : 0;
  let direction = 'flat';

  if (middle - Math.max(first, last) >= 2) direction = 'arch';
  else if (Math.min(first, last) - middle >= 2) direction = 'valley';
  else if (last - first >= 2) direction = 'up';
  else if (first - last >= 2) direction = 'down';

  const solid = notes.filter((m) => dur(m) >= 0.1);
  const pool = solid.length >= 3 ? solid : notes;
  const peak = pool.reduce((a, b) => (b.midi > a.midi ? b : a));
  const low = pool.reduce((a, b) => (b.midi < a.midi ? b : a));

  return { direction, slope: round(slope, 2), first: round(first, 1), middle: round(middle, 1), last: round(last, 1), peak, low, range: peak.midi - low.midi };
}

/**
 * 最大音程跳跃：只算一句里相邻两个音（中间停顿不超过 maxGap 秒）。
 * 挑最大的那一跳时两头的音都要唱够 0.12 秒、都不是尖刺；正好一个八度的，两头都要 0.25 秒以上——
 * 实测（10-30）crepe 偶尔把一个短音听成高 / 低八度，最大跳跃就成了假的「八度」。
 */
export function leapsOf(notes, { maxGap = 0.5 } = {}) {
  const steps = [];

  for (let i = 1; i < notes.length; i++) if (notes[i].t0 - notes[i - 1].t1 <= maxGap) steps.push({ i, d: notes[i].midi - notes[i - 1].midi });

  if (steps.length === 0) return null;

  // 尖刺：一个短音比前后两个音都高（或都低）出 9 个半音以上，多半是听错的八度，碰到它的两跳都不算
  const spike = (i) => {
    const n = notes[i], a = notes[i - 1], b = notes[i + 1];

    if (!a || !b || dur(n) >= 0.25) return false;

    return (n.midi - a.midi >= 9 && n.midi - b.midi >= 9) || (a.midi - n.midi >= 9 && b.midi - n.midi >= 9);
  };

  const solid = (st) => {
    const need = Math.abs(st.d) === 12 ? 0.25 : 0.12;

    return dur(notes[st.i]) >= need && dur(notes[st.i - 1]) >= need && !spike(st.i) && !spike(st.i - 1);
  };

  const pool = steps.some(solid) ? steps.filter(solid) : steps;
  const max = pool.reduce((a, b) => (Math.abs(b.d) > Math.abs(a.d) ? b : a));

  return {
    max: { semitones: max.d, from: notes[max.i - 1], to: notes[max.i], at: notes[max.i].t0 },
    meanAbs: round(sum(steps.map((s) => Math.abs(s.d))) / steps.length, 2),
    leapShare: round(steps.filter((s) => Math.abs(s.d) >= 5).length / steps.length, 3),
    steps: steps.length
  };
}

/**
 * 重复：同一串音（相邻同音并成一个，不看时值）出现了几次、在哪。在 4–10 个音里挑「次数 × 长度」最大的；
 * 不跨过 1.2 秒以上的停顿；出现位置互不重叠。返回 null 表示没有重复两次以上的一句。
 */
export function repetitionOf(notes, { minLen = 4, maxLen = 10, maxGap = 1.2 } = {}) {
  const tokens = [];

  for (const n of notes) {
    const last = tokens.at(-1);

    if (last && last.midi === n.midi && n.t0 - last.t1 <= maxGap) last.t1 = n.t1;
    else tokens.push({ midi: n.midi, t0: n.t0, t1: n.t1 });
  }

  let best = null;

  for (let L = Math.min(maxLen, tokens.length); L >= minLen; L--) {
    const at = new Map();

    for (let i = 0; i + L <= tokens.length; i++) {
      const win = tokens.slice(i, i + L);

      if (win.some((t, j) => j > 0 && t.t0 - win[j - 1].t1 > maxGap)) continue;
      if (new Set(win.map((t) => t.midi)).size < 2) continue;

      const k = win.map((t) => t.midi).join(',');

      if (!at.has(k)) at.set(k, []);

      at.get(k).push(i);
    }

    for (const [k, starts] of at) {
      const picked = [];

      for (const s of starts) if (picked.length === 0 || s >= picked.at(-1) + L) picked.push(s);

      if (picked.length < 2) continue;

      const score = picked.length * L;

      if (!best || score > best.score || (score === best.score && L > best.length)) {
        best = { score, length: L, count: picked.length, pattern: k.split(',').map(Number), starts: picked };
      }
    }
  }

  if (!best) return null;

  const occ = best.starts.map((s) => ({ t0: tokens[s].t0, t1: tokens[s + best.length - 1].t1 }));

  return { length: best.length, count: best.count, pattern: best.pattern, occurrences: occ, coverage: round((best.count * best.length) / tokens.length, 3), hookCandidate: best.count >= 3 || best.length >= 6 };
}

function rotatedProfile(key) {
  const tpl = key.mode === 'minor' ? MINOR : MAJOR;
  const rot = tpl.map((_, i) => tpl[mod12(i - key.tonic)]);
  const s = sum(rot);

  return rot.map((x) => x / s);
}

const stableSet = (key) => new Set([key.tonic, mod12(key.tonic + (key.mode === 'minor' ? 3 : 4)), mod12(key.tonic + 7)]);

/**
 * 出乎意料：一个很简单的预期模型。每个音只看它之前唱过的：
 *   音程预期 = 前面出现过的音程次数 + 先验（小音程更常见，exp(-|d|/2.5)）；
 *   音级预期 = 前面出现过的音级次数 + 先验（这个调的音级轮廓）。
 * 两个取几何平均、在上下一个八度的候选音里归一化，得到「猜中这个音」的概率 p，意外度 = -log2 p（越大越没想到）。
 * 意外点：意外度最高的几个（前 3 个音不算，彼此隔开 1.5 秒），并看之后 2 秒 / 4 个音内有没有落到主音或稳定音（主三和弦的音）。
 */
export function expectationOf(notes, key, { top = 3 } = {}) {
  if (notes.length < 5) return null;

  const prof = rotatedProfile(key);
  const prior = new Map();

  for (let d = -12; d <= 12; d++) prior.set(d, Math.exp(-Math.abs(d) / 2.5));

  const pz = sum([...prior.values()]);

  for (const [d, p] of prior) prior.set(d, p / pz);

  const A = 3, B = 5, intCount = new Map(), pcCount = Array.from({length: 12}).fill(0);
  let nInt = 0, nPc = 1;
  pcCount[mod12(notes[0].midi)] = 1;
  const s = [null];

  for (let i = 1; i < notes.length; i++) {
    const prev = notes[i - 1].midi, act = notes[i].midi;
    let z = 0, hit = 0;

    for (let m = prev - 12; m <= prev + 12; m++) {
      const d = m - prev;
      const pi = ((intCount.get(d) || 0) + A * prior.get(d)) / (nInt + A);
      const pp = (pcCount[mod12(m)] + B * prof[mod12(m)]) / (nPc + B);
      // 两个专家取几何平均（直接相乘会把意外度叠得太夸张）
      const q = Math.sqrt(pi * pp);
      z += q;

      if (m === act) hit = q;
    }

    const p = hit > 0 ? hit / z : 1e-3;
    s.push(-Math.log2(p));
    const d = act - prev;

    if (Math.abs(d) <= 12) { intCount.set(d, (intCount.get(d) || 0) + 1); nInt++; }

    pcCount[mod12(act)]++; nPc++;
  }

  const vals = s.filter((x) => x != null);
  const mean = sum(vals) / vals.length;
  const stable = stableSet(key);
  const cands = s.map((v, i) => ({ i, v })).filter((c) => c.v != null && c.i >= 3 && dur(notes[c.i]) >= 0.1).sort((a, b) => b.v - a.v);
  const peaks = [];

  for (const c of cands) {
    if (peaks.length >= top) break;
    if (peaks.some((p) => Math.abs(notes[p.i].t0 - notes[c.i].t0) < 1.5)) continue;

    const n = notes[c.i];
    let resolved = null;

    for (let j = c.i + 1; j < notes.length && j <= c.i + 4 && notes[j].t0 - n.t1 <= 2; j++) {
      const pc = mod12(notes[j].midi);

      if (stable.has(pc)) { resolved = { to: pc === key.tonic ? 'tonic' : 'stable', after: round(notes[j].t0 - n.t0, 2), midi: notes[j].midi }; break; }
    }

    peaks.push({ i: c.i, t: n.t0, midi: n.midi, surprisal: round(c.v, 2), selfStable: stable.has(mod12(n.midi)), resolved });
  }

  peaks.sort((a, b) => a.t - b.t);

  return { mean: round(mean, 2), max: round(Math.max(...vals), 2), perNote: s.map((x) => round(x, 2)), peaks, resolvedShare: peaks.length > 0 ? round(peaks.filter((p) => p.resolved).length / peaks.length, 3) : null };
}

// 和弦在调里的稳定度：0 = 主和弦，越大离家越远。按根音在调里的级数给底数，品质不合调式、带七音、减 / 增 / 挂留再往上加。
const MAJOR_FN = { 0: [0, 'maj'], 2: [0.45, 'min'], 4: [0.35, 'min'], 5: [0.3, 'maj'], 7: [0.6, 'maj'], 9: [0.2, 'min'], 11: [0.8, 'dim'] };
const MINOR_FN = { 0: [0, 'min'], 2: [0.6, 'dim'], 3: [0.2, 'maj'], 5: [0.35, 'min'], 7: [0.6, 'any'], 8: [0.3, 'maj'], 10: [0.45, 'maj'] };
export function chordTension(label, key) {
  const p = parseChord(label);

  if (!p) return null;

  const qual = String(label).split(':')[1] || 'maj';
  const cls = /dim/.test(qual) ? 'dim' : qual === 'aug' ? 'aug' : p.minor ? 'min' : 'maj';
  const rel = mod12(p.root - key.tonic);
  const fn = (key.mode === 'minor' ? MINOR_FN : MAJOR_FN)[rel];
  let v = fn ? fn[0] : 0.75;

  if (fn && fn[1] !== 'any' && fn[1] !== cls && cls !== 'aug') v += 0.15;
  if (qual === '7') v += 0.15;
  else if (cls === 'dim' && fn?.[1] !== 'dim') v += 0.15;
  else if (cls === 'aug') v += 0.2;
  else if (qual.startsWith('sus')) v += 0.1;
  else if (/7|6/.test(qual)) v += 0.05;

  return round(Math.min(1, Math.max(0, v)), 2);
}

function chordName(label, spell) {
  const p = parseChord(label);

  return p ? `${spell[p.root]}${p.name.replace(/^[A-G][#b]?/, '')}` : null;
}

/** 紧张与解决：和弦稳定度曲线；紧张从哪攒起、哪里最高、在哪落回主和弦。 */
export function tensionOf(chords, key, { spell = spellFor(key.doh) } = {}) {
  const segs = [];

  for (const c of [...chords].sort((a, b) => a.start_ms - b.start_ms)) {
    const v = chordTension(c.chord, key), name = chordName(c.chord, spell);
    const t0 = c.start_ms / 1000, t1 = c.end_ms / 1000;
    const last = segs.at(-1);

    if (last && last.name === name) last.t1 = t1;
    else segs.push({ t0, t1, v, name, rel: parseChord(c.chord) ? mod12(parseChord(c.chord).root - key.tonic) : null });
  }

  const real = segs.filter((s) => s.v != null);

  if (real.length === 0) return null;

  const builds = [];
  let cadences = 0;

  for (let i = 1; i < real.length; i++) {
    if (real[i].v > 0.15 || real[i - 1].v < 0.45) continue;

    let k = i - 1;

    while (k > 0 && real[k - 1].v <= real[k].v && real[k - 1].v > 0.15) k--;

    // 从哪攒起：前面紧挨着的是主和弦就从主和弦算，否则从这一路往上的最低处算
    const from = k > 0 && real[k - 1].v <= 0.15 ? real[k - 1] : real[k];
    const span = real.slice(k, i);
    const peak = span.reduce((a, b) => (b.v > a.v ? b : a));
    const cadence = real[i - 1].rel === 7;

    if (cadence) cadences++;

    builds.push({ from: from.t0, fromChord: from.name, peakAt: peak.t0, peakChord: peak.name, peak: peak.v, resolveAt: real[i].t0, resolveChord: real[i].name, cadence });
  }

  const W = sum(real.map((s) => s.t1 - s.t0));
  const mean = sum(real.map((s) => s.v * (s.t1 - s.t0))) / Math.max(1e-9, W);
  const tail = real.at(-1);

  return {
    curve: segs.map((s) => ({ t0: round(s.t0, 2), t1: round(s.t1, 2), v: s.v, chord: s.name })),
    mean: round(mean, 2), max: Math.max(...real.map((s) => s.v)),
    tonicShare: round(sum(real.filter((s) => s.v <= 0.15).map((s) => s.t1 - s.t0)) / Math.max(1e-9, W), 3),
    builds, resolutions: builds.length, cadences,
    endsUnresolved: tail.v >= 0.45 ? { at: tail.t0, chord: tail.name, v: tail.v } : null
  };
}

function accentAt(coch, t, win = 0.07) {
  if (!coch) return null;

  const a = Math.max(0, Math.floor((t - win) / coch.hop)), b = Math.min(coch.flux.length - 1, Math.ceil((t + win) / coch.hop));
  let m = 0;

  for (let i = a; i <= b; i++) m = Math.max(m, coch.flux[i]);

  return m;
}

/**
 * 节奏：起音落在拍子中间（不在拍点上）的比例；切分 = 从拍子中间起、拖过下一拍的音，或者从弱拍起、拖过下一个强拍的音；
 * 弱拍重音 = 弱拍上的起音强度比同小节强拍还大（要耳蜗层的 flux）。
 */
export function rhythmOf(notes, beats, { coch = null, meter = barMeter(beats) } = {}) {
  const bt = beats.map((b) => b.time).sort((a, b) => a - b);

  if (bt.length < 3 || notes.length === 0) return null;

  // 每拍在小节里的位置：从最近的强拍数起
  const pos = [];
  let since = -1;
  const sorted = [...beats].sort((a, b) => a.time - b.time);

  for (const b of sorted) { since = b.downbeat ? 0 : since < 0 ? -1 : since + 1; pos.push(since); }

  const strong = (p) => p === 0 || (meter === 4 && p === 2);
  let onsets = 0, offbeat = 0, synco = 0;

  for (const n of notes) {
    if (n.t0 < bt[0] || n.t0 >= bt.at(-1)) continue;

    let b = 0;

    while (b + 1 < bt.length && bt[b + 1] <= n.t0) b++;

    const len = bt[b + 1] - bt[b], ph = (n.t0 - bt[b]) / len;
    onsets++;
    const nextBeat = ph > 0.85 ? b + 2 : b + 1;
    const onBeat = ph < 0.15 || ph > 0.85;

    if (onBeat) {
      const here = ph > 0.85 ? b + 1 : b;

      if (pos[here] >= 0 && !strong(pos[here])) {
        let s = here + 1;

        while (s < bt.length && !(pos[s] >= 0 && strong(pos[s]))) s++;

        if (s < bt.length && s - here <= 2 && n.t1 > bt[s] + 0.25 * len) synco++;
      }
    } else {
      offbeat++;

      if (bt[nextBeat] != null && n.t1 > bt[nextBeat] + 0.25 * len) synco++;
    }
  }

  let weakAccent = null;

  if (coch && pos.includes(0)) {
    let weak = 0, louder = 0, down = null;

    for (const [i, element] of bt.entries()) {
      if (pos[i] < 0) continue;

      const a = accentAt(coch, element);

      if (pos[i] === 0) { down = a; continue; }

      if (strong(pos[i]) || down == null) continue;

      weak++;

      if (a > down * 1.2) louder++;
    }

    weakAccent = weak ? round(louder / weak, 3) : null;
  }

  return { onsets, offbeatShare: onsets ? round(offbeat / onsets, 3) : null, syncopationShare: onsets ? round(synco / onsets, 3) : null, weakAccentShare: weakAccent, meter };
}

const CHORD_TONES = { maj: [0, 4, 7], min: [0, 3, 7], '7': [0, 4, 7, 10], maj7: [0, 4, 7, 11], min7: [0, 3, 7, 10], dim: [0, 3, 6], dim7: [0, 3, 6, 9], hdim7: [0, 3, 6, 10], aug: [0, 4, 8], sus2: [0, 2, 7], sus4: [0, 5, 7], maj6: [0, 4, 7, 9], min6: [0, 3, 7, 9], minmaj7: [0, 3, 7, 11] };
/** 协和：旋律音（按时长）落在当时和弦里的比例、跟和弦音差半音（会「碰」）的比例。 */
export function consonanceOf(notes, chords) {
  let inside = 0, clash = 0, total = 0;

  for (const n of notes) {
    const mid = ((n.t0 + n.t1) / 2) * 1000;
    const c = chords.find((x) => x.start_ms <= mid && mid < x.end_ms);
    const p = c && parseChord(c.chord);

    if (!p) continue;

    const qual = String(c.chord).split(':')[1] || 'maj';
    const tones = (CHORD_TONES[qual] || (p.minor ? CHORD_TONES.min : CHORD_TONES.maj)).map((x) => mod12(p.root + x));
    const pc = mod12(n.midi), d = dur(n);
    total += d;

    if (tones.includes(pc)) inside += d;
    else if (tones.some((t) => mod12(pc - t) === 1 || mod12(t - pc) === 1)) clash += d;
  }

  if (!total) return null;

  return { chordToneShare: round(inside / total, 3), clashShare: round(clash / total, 3), otherShare: round((total - inside - clash) / total, 3) };
}

/** 响度、亮度：每秒一个值；最响 / 最轻在哪、后半段比前半段响多少、亮度前后半段。 */
export function dynamicsOf(coch) {
  if (!coch || coch.loudness.length === 0) return null;

  const per = Math.max(1, Math.round(1 / coch.hop));
  const secs = [];

  for (let i = 0; i < coch.loudness.length; i += per) {
    const l = coch.loudness.slice(i, i + per), b = coch.brightness.slice(i, i + per).filter((x) => x != null);
    secs.push({ t: i * coch.hop, l: sum(l) / l.length, b: b.length > 0 ? sum(b) / b.length : null });
  }

  if (secs.length < 2) return null;

  const loudest = secs.reduce((a, c) => (c.l > a.l ? c : a)), quietest = secs.reduce((a, c) => (c.l < a.l ? c : a));
  const half = Math.floor(secs.length / 2);
  const avg = (a) => (a.length > 0 ? sum(a) / a.length : null);
  const l1 = avg(secs.slice(0, half).map((s) => s.l)), l2 = avg(secs.slice(half).map((s) => s.l));
  const b1 = avg(secs.slice(0, half).map((s) => s.b).filter((x) => x != null)), b2 = avg(secs.slice(half).map((s) => s.b).filter((x) => x != null));

  return {
    loudestAt: loudest.t, quietestAt: quietest.t, loudRange: round(loudest.l - quietest.l, 3),
    secondHalfLouder: l1 > 0 ? round(l2 / l1 - 1, 3) : null,
    brightFirst: b1 == null ? null : Math.round(b1), brightSecond: b2 == null ? null : Math.round(b2),
    perSecond: secs.map((s) => ({ t: round(s.t, 2), loud: round(s.l, 3), bright: s.b == null ? null : Math.round(s.b) }))
  };
}

/**
 * 听觉皮层层：一段的结构事实。返回 { key, notes, facts（几行短句）, features（以后给激素用）, marks（画图用的标注）}。
 *
 * FEATURES（字段名定下来，以后激素按这个读；以后加字段只往里加，不改已有的名字）：
 *   version, span{start,duration}, notes（音符数）, key{tonic,mode,doh}
 *   contour{direction: up|down|flat|arch|valley, slope（半音 / 10 秒）, range（半音）, peakAt, peakMidi, lowMidi}
 *   leap{maxSemitones（带正负，正是往上）, at, meanAbs, leapShare（≥5 个半音的比例）}
 *   repetition{length, count, times[], coverage, hookCandidate} | null          ← 将来：熟悉感
 *   expectation{mean, max, peaks[{t, midi, surprisal, selfStable, resolved:{to: tonic|stable, after}|null}], resolvedShare}
 *                                                                               ← 将来：多巴胺的「预期 → 意外 → 解决」
 *   tension{mean, max, tonicShare, resolutions, cadences, builds[{from, peakAt, peak, resolveAt, cadence}], endsUnresolved}
 *                                                                               ← 将来：期待 / 释放
 *   rhythm{tempo, meter, offbeatShare, syncopationShare, weakAccentShare}      ← 将来：想跟着动
 *   consonance{chordToneShare, clashShare, otherShare}
 *   dynamics{loudestAt, quietestAt, loudRange, secondHalfLouder, brightFirst, brightSecond} ← 将来：唤醒度
 * 时间都是相对这段开头的秒数（span.start 是这段在原曲里的起点）。
 */
export function analyzeAuditory({ frames = [], beats = [], chords = [], tempo = null, offset = 0, duration = null, key = null, coch = null }) {
  const voiced = voicedPitches(frames);
  key ??= keyFromPitches(voiced, chords);
  const spell = spellFor(key.doh);
  const notes = melodyNotes(frames);
  const center = jianpuCenter(notes, key.doh);
  const deg = (m) => jianpu(m, key.doh, center);
  const at = (t) => clock(offset + t);
  const contour = contourOf(notes), leaps = leapsOf(notes), rep = repetitionOf(notes);
  const exp = expectationOf(notes, key), ten = tensionOf(chords, key, { spell }), rhy = rhythmOf(notes, beats, { coch });
  const con = consonanceOf(notes, chords), dyn = dynamicsOf(coch);
  const bpm = tempo ? Math.round(tempo) : null;
  const facts = [];

  if (notes.length < 6) facts.push(`旋律：这段量到的音不到 6 个（几乎没唱，或者人声没分出来），旋律那几行先空着`);
  if (contour && notes.length >= 6) {
    const dir = { up: '整体往上走', down: '整体往下走', flat: '整体在一个高度附近打转', arch: '先往上、再往下', valley: '先往下、再往上' }[contour.direction];
    facts.push(`旋律轮廓：${dir}；最高音 ${deg(contour.peak.midi)} 在 ${at(contour.peak.t0)}；音域从 ${deg(contour.low.midi)} 到 ${deg(contour.peak.midi)}，共 ${contour.range} 个半音`);
  }

  if (leaps && notes.length >= 6) {
    const m = leaps.max;
    facts.push(`最大跳跃：${at(m.at)} 从 ${deg(m.from.midi)} ${m.semitones >= 0 ? '往上' : '往下'}跳到 ${deg(m.to.midi)}，${Math.abs(m.semitones)} 个半音（${intervalName(m.semitones)}）`);
  }

  if (notes.length >= 6) {
    if (rep) facts.push(`重复：「${rep.pattern.map(deg).join(' ')}」这 ${rep.length} 个音出现了 ${rep.count} 次，在 ${rep.occurrences.map((o) => at(o.t0)).join('、')}${rep.hookCandidate ? '（洗脑段的候选）' : ''}`);
    else facts.push('重复：这段里没有哪一串音（4 个以上）原样出现两次');
  }

  if (exp && exp.peaks.length > 0) {
    const items = exp.peaks.map((p) => {
      const back = p.resolved ? `之后 ${p.resolved.after} 秒落到${p.resolved.to === 'tonic' ? '主音' : '稳定音'} ${deg(p.resolved.midi)}` : '之后两秒内没落回主音或稳定音';

      return `${at(p.t)} 的 ${deg(p.midi)}（意外度 ${p.surprisal}）${back}`;
    });
    facts.push(`出乎意料的音（按这段前面唱过的推下一个音，推得最不中的）：${items.join('；')}`);
  }

  if (ten) {
    const top = [...ten.builds].sort((a, b) => b.peak - a.peak).slice(0, 2).sort((a, b) => a.from - b.from);
    const parts = top.map((b) => (b.from === b.peakAt
      ? `${at(b.peakAt)} 的 ${b.peakChord} 上紧着，${at(b.resolveAt)} 落回主和弦 ${b.resolveChord}`
      : `${at(b.from)} 从 ${b.fromChord} 起攒，${at(b.peakAt)} 的 ${b.peakChord} 最紧，${at(b.resolveAt)} 落回主和弦 ${b.resolveChord}`));
    let s = parts.length > 0 ? `紧张与解决：${parts.join('；')}；这段一共落地 ${ten.resolutions} 次${ten.cadences ? `（属和弦直接落主和弦 ${ten.cadences} 次）` : ''}` : `紧张与解决：这段没有「攒起来再落回主和弦」的地方（平均紧张度 ${ten.mean}，0 是主和弦、1 最远）`;

    if (ten.endsUnresolved) s += `；结尾停在 ${ten.endsUnresolved.chord} 上，没落地`;

    facts.push(s);
  }

  if (rhy) {
    const bits = [];

    if (bpm) bits.push(`约 ${bpm} BPM，每小节 ${rhy.meter} 拍`);
    if (rhy.offbeatShare != null) bits.push(`起音在拍子中间的占 ${pct(rhy.offbeatShare)}`);
    if (rhy.syncopationShare != null) bits.push(`切分（从弱的位置起、拖过下一拍）的占 ${pct(rhy.syncopationShare)}`);
    if (rhy.weakAccentShare != null) bits.push(`弱拍比同小节强拍还重的占 ${pct(rhy.weakAccentShare)}`);

    facts.push(`节奏：${bits.join('；')}`);
  }

  if (con) facts.push(`协和：旋律音落在当时和弦里的占 ${pct(con.chordToneShare)}，跟和弦音只差半音、会碰到的占 ${pct(con.clashShare)}，其余是和弦外但不碰的音`);
  if (dyn) {
    const more = dyn.secondHalfLouder == null ? '' : Math.abs(dyn.secondHalfLouder) < 0.08 ? '；前后半段差不多响' : `；后半段比前半段${dyn.secondHalfLouder > 0 ? '响' : '轻'}约 ${pct(Math.abs(dyn.secondHalfLouder))}`;
    const br = dyn.brightFirst && dyn.brightSecond ? `；亮度（高频多少）前半段约 ${(dyn.brightFirst / 1000).toFixed(1)} kHz、后半段约 ${(dyn.brightSecond / 1000).toFixed(1)} kHz` : '';
    facts.push(`响度和亮度：最响在 ${at(dyn.loudestAt)}，最轻在 ${at(dyn.quietestAt)}${more}${br}`);
  }

  if (facts.length > 0) facts.push('（这几行是按数字算出来的结构，算法很粗：意外度是按前面唱过的音去猜下一个音、猜不中的程度；紧张度是和弦离主和弦有多远。）');

  const features = {
    version: AUDITORY_VERSION,
    span: { start: offset, duration },
    notes: notes.length,
    key: { tonic: key.tonic, mode: key.mode, doh: key.doh },
    contour: contour && { direction: contour.direction, slope: contour.slope, range: contour.range, peakAt: contour.peak.t0, peakMidi: contour.peak.midi, lowMidi: contour.low.midi },
    leap: leaps && { maxSemitones: leaps.max.semitones, at: leaps.max.at, meanAbs: leaps.meanAbs, leapShare: leaps.leapShare },
    repetition: rep && { length: rep.length, count: rep.count, times: rep.occurrences.map((o) => o.t0), coverage: rep.coverage, hookCandidate: rep.hookCandidate },
    expectation: exp && { mean: exp.mean, max: exp.max, peaks: exp.peaks.map(({ t, midi, surprisal, selfStable, resolved }) => ({ t, midi, surprisal, selfStable, resolved })), resolvedShare: exp.resolvedShare },
    tension: ten && { mean: ten.mean, max: ten.max, tonicShare: ten.tonicShare, resolutions: ten.resolutions, cadences: ten.cadences, builds: ten.builds.map(({ from, peakAt, peak, resolveAt, cadence }) => ({ from, peakAt, peak, resolveAt, cadence })), endsUnresolved: ten.endsUnresolved && { at: ten.endsUnresolved.at, v: ten.endsUnresolved.v } },
    rhythm: rhy && { tempo: bpm, meter: rhy.meter, offbeatShare: rhy.offbeatShare, syncopationShare: rhy.syncopationShare, weakAccentShare: rhy.weakAccentShare },
    consonance: con,
    dynamics: dyn && { loudestAt: dyn.loudestAt, quietestAt: dyn.quietestAt, loudRange: dyn.loudRange, secondHalfLouder: dyn.secondHalfLouder, brightFirst: dyn.brightFirst, brightSecond: dyn.brightSecond }
  };
  const marks = {
    repeats: rep ? rep.occurrences.map((o, i) => ({ ...o, n: i + 1 })) : [],
    leap: leaps && notes.length >= 6 ? { t0: leaps.max.from.t0, t1: leaps.max.to.t1, m0: leaps.max.from.midi, m1: leaps.max.to.midi, semitones: leaps.max.semitones } : null,
    surprises: exp ? exp.peaks.map((p) => ({ t: p.t, midi: p.midi, resolved: p.resolved })) : []
  };

  return { key, center, notes, facts, features, marks, tension: ten, dynamics: dyn };
}

// ── (c) 画成一张图 ─────────────────────────────────────────────────────────
/** 把分析结果整理成画图脚本要的 JSON（时间轴相对这段开头，标签按简谱）。耳蜗图压到最多 cols 列、0–255。 */
export function plotData(an, { title = '', offset = 0, duration = null, beats = [], chords = [], frames = [], coch = null, cols = 600 } = {}) {
  const deg = (m) => jianpu(m, an.key.doh, an.center);
  const end = duration ?? Math.max(1, ...an.notes.map((n) => n.t1), ...beats.map((b) => b.time), ...chords.map((c) => c.end_ms / 1000));
  const vp = voicedPitches(frames);
  // 原始音高线也按音符那样挪八度（离最近音符差将近一个八度的挪回去），细线画在音符下面
  const curve = [];
  let ni = 0;

  for (const v of vp) {
    while (ni + 1 < an.notes.length && an.notes[ni + 1].t0 <= v.t) ni++;

    let m = v.ms;
    const ref = an.notes[ni]?.midi;

    if (ref != null) { while (m - ref > 9) m -= 12; while (ref - m > 9) m += 12; }

    curve.push([round(v.t, 2), round(m, 2)]);
  }

  const mids = an.notes.map((n) => n.midi);
  const lo = mids.length > 0 ? Math.min(...mids) - 2 : 55, hi = mids.length > 0 ? Math.max(...mids) + 2 : 76;
  const ticks = [];

  for (let m = lo; m <= hi; m++) ticks.push({ midi: m, label: deg(m), diatonic: !/[#b]/.test(deg(m)), tonic: mod12(m) === an.key.tonic });

  let cochlea = null;

  if (coch && coch.energyDb.length > 0) {
    const per = Math.max(1, Math.ceil(coch.energyDb.length / cols));
    const grid = [];
    let top = -Infinity;

    for (let i = 0; i < coch.energyDb.length; i += per) {
      const blk = coch.energyDb.slice(i, i + per);
      const col = Array.from({ length: coch.bands }, (_, b) => 10 * Math.log10(sum(blk.map((e) => 10 ** (e[b] / 10))) / blk.length + 1e-10));
      top = Math.max(top, ...col);
      grid.push(col);
    }

    const floor = top - 60;
    // 画出来的响度 / 亮度按约 0.3 秒滑动平均（逐帧的太毛，看不出起伏）
    const ser = (arr) => {
      const w = Math.max(1, Math.round(0.15 / coch.hop)), out = [];

      for (let i = 0; i < arr.length; i += per) {
        const s = arr.slice(Math.max(0, i + Math.floor(per / 2) - w), i + Math.floor(per / 2) + w + 1).filter((x) => x != null);
        out.push(s.length > 0 ? round(sum(s) / s.length, 3) : null);
      }

      return out;
    };

    cochlea = {
      dt: round(per * coch.hop, 4),
      grid: grid.map((col) => col.map((x) => Math.max(0, Math.min(255, Math.round(((x - floor) / 60) * 255))))),
      loudness: ser(coch.loudness),
      brightness: ser(coch.brightness)
    };
  }

  return {
    title: `旋律画成的图${title ? ` · ${title}` : ''} · ${clock(offset)}–${clock(offset + end)}`,
    offset, duration: round(end, 2),
    notes: an.notes.map((n) => ({ t0: n.t0, t1: n.t1, midi: n.midi, label: deg(n.midi) })),
    curve, ticks,
    downbeats: beats.filter((b) => b.downbeat).map((b) => round(b.time, 3)),
    repeats: an.marks.repeats, leap: an.marks.leap && { ...an.marks.leap, label: `最大跳跃 ${an.marks.leap.semitones > 0 ? '↑' : '↓'}${Math.abs(an.marks.leap.semitones)}` },
    surprises: an.marks.surprises.map((s) => ({ t: s.t, midi: s.midi, label: s.resolved ? `意外→${deg(s.resolved.midi)}` : '意外' })),
    chords: an.tension ? an.tension.curve.map((c) => ({ t0: c.t0, t1: c.t1, label: c.chord || '', v: c.v })) : [],
    cochlea
  };
}

function pythonExe() {
  // 系统 Python（记忆服务用的同一份；有 Pillow + numpy，没有 matplotlib，所以画图用 Pillow）
  const sys = path.join(os.homedir(), 'AppData', 'Local', 'Programs', 'Python', 'Python312', 'python.exe');

  return process.env.AUDITORY_PYTHON || (fs.existsSync(sys) ? sys : 'python');
}

/** 画 PNG：data（plotData 的结果）→ out。成功返回 { ok, out, width, height, bytes }，失败抛错。 */
export function renderAuditoryImage(data, out, { timeoutMs = 30_000, width = 1200 } = {}) {
  return new Promise((resolve, reject) => {
    fs.mkdirSync(path.dirname(out), { recursive: true });
    const child = spawn(pythonExe(), ['-I', '-X', 'utf8', PLOT_SCRIPT], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    let so = '', se = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已经退出 */ }

 reject(new Error('画图超时')); }, timeoutMs);
    child.stdout.on('data', (d) => { so += d; });
    child.stderr.on('data', (d) => { se += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);

      if (code !== 0) return reject(new Error(`画图失败（退出码 ${code}）：${se.trim().split('\n').pop()?.slice(0, 200)}`));

      try {
        const r = JSON.parse(so.trim().split('\n').pop());
        resolve({ ...r, bytes: fs.statSync(out).size });
      } catch { reject(new Error('画图脚本输出看不懂')); }
    });
    child.stdin.end(JSON.stringify({ ...data, out, width }));
  });
}

// ── 记下来给控制台看 ───────────────────────────────────────────────────────
/** 这次的图存哪：state/heard-music/<时间>-<谁>-<随机>.png。 */
export function heardImagePath({ who = 'fish', dir = HEARD_IMAGE_DIR, now = new Date() } = {}) {
  const stamp = now.toISOString().replaceAll(/[-:]/g, '').replace(/\.\d+Z$/, '').replace('T', '-');

  return path.join(dir, `${stamp}-${String(who).replaceAll(/[^\w-]/g, '')}-${Math.random().toString(36).slice(2, 6)}.png`);
}

/**
 * 追加一行到 heard-music.jsonl（超过 maxRows 行就留最后 maxRows 行，先写临时文件再改名）；图片目录只留最新 maxImages 张。
 * 一行：{ at（ISO，主机时间）, who: fish|sister, source: bili|audio|douyin|file, title, start, seconds, engine, took,
 *         facts: [事实行], image: 绝对路径 | null, ear: 本机耳朵的描述 | '', features,
 *         keyCheck: { score, ear, agree: same|relative|differ|unknown }（2026-11-06 起，见 compareKeys）}
 */
export function recordHeard(row, { file = HEARD_FILE, imageDir = HEARD_IMAGE_DIR, maxRows = HEARD_MAX_ROWS, maxImages = HEARD_MAX_IMAGES } = {}) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const line = `${JSON.stringify(row)  }\n`;
  let rows = [];

  try { rows = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean); } catch { /* 第一次 */ }

  if (rows.length + 1 > maxRows) {
    const tmp = `${file}.tmp-${process.pid}`;
    fs.writeFileSync(tmp, [...rows.slice(-(maxRows - 1)), ''].join('\n') + line);
    fs.renameSync(tmp, file);
  } else {
    fs.appendFileSync(file, line);
  }

  try {
    const pngs = fs.readdirSync(imageDir).filter((f) => f.endsWith('.png')).sort();

    for (const f of pngs.slice(0, Math.max(0, pngs.length - maxImages))) fs.rmSync(path.join(imageDir, f), { force: true });
  } catch { /* 没有图片目录 */ }
}

// ── 读谱和耳朵的调对一对（2026-11-06 全身打通检查 身6）──────────────────────────
// 同一段歌两路各算一个调：读谱（score.js 的 keyFromPitches，旋律音高 + 和弦）、耳朵（插件 local_music.py，整段混音的色度），以前同存一行没人比。
// 这里只记差不差，不判哪个对；差了把两个说法并列给她。耳朵没说调（没听成、不是音乐、它自己拿不准就不写）是 unknown，不算一样。
const LETTER_PC = Object.freeze({ C: 0, D: 2, E: 4, F: 5, G: 7, A: 9, B: 11 });

/** 耳朵的描述 → { tonic, mode, name }；没说调返回 null。只看「配乐 / 音乐」那行里单独成段的调名（歌词是听写的，里面写什么都不算）。 */
export function earKeyOf(ear) {
  const line = String(ear ?? '').split('\n').find((l) => l.startsWith('配乐 / 音乐：'));

  if (!line) return null;

  for (const part of line.slice('配乐 / 音乐：'.length).split('；')) {
    const m = /^([A-G])([#♯b♭]?) ?(大调|小调)$/.exec(part.trim());

    if (m) return { tonic: mod12(LETTER_PC[m[1]] + (/[#♯]/.test(m[2]) ? 1 : m[2] ? -1 : 0)), mode: m[3] === '大调' ? 'major' : 'minor', name: `${m[1]}${m[2]} ${m[3]}` };
  }

  return null;
}

/**
 * 两路差不差。scoreKey：读谱的调（analyzeAuditory 的 key）；ear：耳朵的描述。
 * 返回 { score, ear（调名，没说就空）, agree: same 一样 | relative 关系大小调（用的音一样、主音不同）| differ 不一样 | unknown 耳朵没说调 }；读谱没有调返回 null。
 */
export function compareKeys(scoreKey, ear) {
  if (!scoreKey) return null;

  const score = `${spellFor(scoreKey.doh)[scoreKey.tonic]} ${scoreKey.mode === 'major' ? '大调' : '小调'}`;
  const heard = earKeyOf(ear);

  if (!heard) return { score, ear: '', agree: 'unknown' };

  const minorThirdUp = (minor, major) => mod12(minor.tonic + 3) === major.tonic;
  let agree = 'differ';

  if (heard.mode === scoreKey.mode) agree = heard.tonic === scoreKey.tonic ? 'same' : 'differ';
  else if (scoreKey.mode === 'minor' ? minorThirdUp(scoreKey, heard) : minorThirdUp(heard, scoreKey)) agree = 'relative';

  return { score, ear: heard.name, agree };
}

/** 给她看的那一节：两路差了才有，照实并列，不说哪个对。 */
export function keyCheckLine(check) {
  if (!check || !['differ', 'relative'].includes(check.agree)) return '';

  const both = `读谱（按旋律音高和和弦）：${check.score}；耳朵（按整段混音）：${check.ear}。`;

  if (check.agree === 'relative') return `【调：读谱和耳朵说的是一对关系大小调】\n${both}这两个调用的音一样，主音不同。两路各算各的，都是机器估的。`;

  return `【调：读谱和耳朵说的不一样】\n${both}两路各算各的，都是机器估的。`;
}

/** 卡片末尾那几节。facts 空就不写听觉通路；ear 空就不写耳朵；keyCheck（compareKeys 的结果）两路没差就不写。 */
export function auditorySection(facts, ear = '', keyCheck = null) {
  const parts = [];

  if (facts?.length) parts.push(`【听觉通路（机器量出来的，不是声音本身）】\n${facts.map((f) => `· ${f}`).join('\n')}`);
  if (ear) parts.push(`【本机耳朵的描述（机器把声音翻成的文字，不是声音本身）】\n${ear}`);

  const keys = keyCheckLine(keyCheck);

  if (keys) parts.push(keys);

  return parts.join('\n\n');
}

export const IMAGE_CAPTION = '这是这段旋律画成的图（机器量出来的，不是声音本身）：上面是音高怎么走，中间是响度，下面是和弦的紧张和放松。好不好听你自己判断。';
