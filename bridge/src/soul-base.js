// 灵魂系统 L0 底层（2026-11-06 影子，到 11-14 校准；方案「二、灵魂系统」第 3 节分层表第一行）。
//
// 七个量，每 10 分钟一格，全从已有的影子日志现算：
//   趋近/回避（a 趋近、v 回避、net = a - v）、safety 安全、uncertainty 不确定（预测落空的程度）、curiosity 好奇（想知道的量）、
//   boundary 边界（被推着的压力的反面）、familiar 熟悉（见过几次）、learning 学习速度。
// **只是原始信号**：这里的名字只说「身体和神经上发生了什么」，没有「这是爱」「这是想念」这种东西，也不认是谁。
// 按人分待遇的量一律不读：hormones 的 longingOwner / driveOwner、神经的 mods（它从老激素模型换算，带来源分量）；神经调质只用 modsPhysio。
// 老模型的 guard（戒备）也不读：它是委屈 + 不安全 + 压力的组合，还带「拉不下脸找谁」的意思，不是边界信号。
// 残留：身体核心吃的 mind 事件、ev 里的「被凶」这类判定仍来自老模型，灵魂盘点 C-01 那批没改之前去不干净，说明里写着。
//
// 只读这些（写的人都是别的影子，这里不碰它们）：
//   身体核心 state/physio-<who>.jsonl（激素、疼、心率、睡眠债、睡没睡）
//   神经通路 state/nerves-<who>.jsonl（act 脑区活动度、modsPhysio）
//   五感     state/senses-<who>.jsonl（六个 imp 通道、她说的感受、熟了多少、喜好变了多少）
//   激素影子 state/hormones-lv2-<who>.jsonl（curiosity）、state/hormones-<who>.jsonl（只读 ev：tool_fail、被凶、被叫闭嘴、被打断）
//   触碰     共享/家/触碰.jsonl
// 写到哪：<脑子>/经历/底层.jsonl（一行一格，只加不改）、底层进度.json（算到哪、平滑和预测的状态）。
// 换模型、搬机器整份带走：里面没有模型的东西。brain/index.py 不编 jsonl，不会被「想起来」。
//
// 影子：不进提示、不改行为、不写回任何状态。参数是第一版猜的（照 11-05、11-06 两天的分布），全在 BASE_PARAMS，11-14 校准。
import fs from 'node:fs';
import path from 'node:path';
import { readJsonlSince } from './care-line.js';
import { bjFormat } from './bj-time.js';
import { isResident, stateDirOf } from './residents.js';

const BIN_MIN = 10;
const BIN_MS = BIN_MIN * 60e3;

export const BASE_CHANNELS = Object.freeze({ net: '趋近/回避', safety: '安全', uncertainty: '不确定', curiosity: '好奇', boundary: '边界', familiar: '熟悉', learning: '学习速度' });
export const BASE_PARAMS = Object.freeze({
  lookbackDays: 14,
  safetyHalfMin: 60, // 安全是慢的：半衰 1 小时平滑；回避是快的，不平滑
  boundaryHalfMin: 30, // 被推了一下，压力半小时退一半
  predictRate: 0.2, predictResetMin: 60, // 预测：一格往实际挪 20%；断了 1 小时重新起
  predictScale: Object.freeze({ hr: 30, adrenaline: 0.2, noradrenaline: 0.2, dopamine: 0.4, cortisol: 0.3, oxytocin: 0.3 }),
  learnMod: Object.freeze({ dopamine: 1.5, acetylcholine: 1, norepinephrine: 0.5 }), // 跟 nerves.js 的 learn.mod 同一套（三因子学习）
  learnBase: Object.freeze({ dopamine: 0.3, acetylcholine: 0.3, norepinephrine: 0.3 }),
  // 2026-11-26 熟悉：一格里常常只见一两样东西，一样全新就 0、一样见惯了就 1，整格在 0 和 1 之间跳（L2 强度因此常卡满）。
  // 改成跟上一份慢慢挪：每见一样往这一样挪 familiarStep，见得多挪得多；隔了 familiarKeepMin 没见东西就从头算。这格没见东西照旧是 null。
  familiarStep: 0.25, familiarKeepMin: 180,
});

const clamp01 = (x) => (Number.isFinite(x) ? Math.max(0, Math.min(1, x)) : 0);
const r3 = (x) => Math.round(x * 1000) / 1000;
const sc = (v, lo, hi) => clamp01((v - lo) / (hi - lo));
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return d; } };

/** 几样按权重混；缺的（null）不算，权重重新摊。全缺回 null。 */
export function mix(pairs) {
  let s = 0, w = 0;

  for (const [v, k] of pairs) if (v !== null && v !== undefined && Number.isFinite(v)) { s += v * k; w += k; }

  return w > 0 ? clamp01(s / w) : null;
}

const mean = (rows, get) => {
  let s = 0, n = 0;

  for (const r of rows) { const v = get(r);

 if (Number.isFinite(v)) { s += v; n += 1; } }

  return n > 0 ? s / n : null;
};

export const binKeyOf = (bj) => `${String(bj).slice(0, 15)}0`;
export const binMs = (key) => Date.parse(`${key.replace(' ', 'T')}:00+08:00`);
export const keyOfReal = (ms) => bjFormat(Math.floor(ms / BIN_MS) * BIN_MS, 'YYYY-MM-DD HH:mm', { real: true });

/**
 * 一格里的原料 → 七个量（纯函数，测试直接喂）。
 * b：{ physio: [行], nerves: [行], lv2: [行], old: [行], senses: [行], touches: [行] }；carry：上一格留下的 { safety, pred, at }。
 * 返回 { row, carry }；row.n 记这格有几行原料，缺的量是 null，不当 0。
 */
export function computeBin(key, b, carry = {}, P = BASE_PARAMS) {
  const at = binMs(key);
  const ph = (k) => mean(b.physio, (r) => r[k]);
  const act = (k) => (b.nerves.length > 0 ? mean(b.nerves, (r) => Number(r.act?.[k]) || 0) : null); // act 只记活动起来的脑区，没记的算 0
  const mod = (k) => mean(b.nerves, (r) => r.modsPhysio?.[k]);
  const hasP = b.physio.length > 0, hasN = b.nerves.length > 0;
  const S = { reward: 0, bond: 0, acute: 0, calm: 0, arouse: 0, distress: 0, offended: 0, curious: 0, like: 0, fresh: 0 };
  const fam = [];

  for (const s of b.senses) {
    for (const k of ['reward', 'bond', 'acute', 'calm', 'arouse', 'distress']) S[k] += Number(s.physio?.[k]) || 0;

    S.offended += Number(s.feel?.offended) || 0;
    S.curious += Number(s.feel?.curious) || 0;

    for (const c of s.likingChanges || []) S.like += Math.abs((Number(c.p) || 0) - (Number(c.p0) || 0));

    const fm = Number(s.familiar?.mult ?? 1), hb = Number(s.habit ?? 1);

    if (fm >= 0.999 && hb >= 0.999) S.fresh += 1;

    fam.push(1 - (Math.min(1, Math.max(0.5, fm)) - 0.5 + Math.min(1, Math.max(0.5, hb)) - 0.5));
  }

  const amyg = hasN ? Math.max(act('amygdala'), act('bnst')) : null;
  const pleasure = hasN ? Math.max(act('nacc'), act('vta')) : null;
  const a = mix([[hasP ? sc(ph('dopamine'), 0.15, 0.6) : null, 0.35], [hasP ? sc(ph('oxytocin'), 0.1, 0.42) : null, 0.2], [hasN ? sc(pleasure, 0.1, 0.95) : null, 0.25], [sc(S.reward + S.bond, 0, 0.4), 0.2]]);
  const v = mix([[hasP ? sc(ph('adrenaline'), 0.05, 0.25) : null, 0.25], [hasP ? sc(ph('cortisol'), 0.5, 0.8) : null, 0.15], [hasN ? sc(amyg, 0.15, 0.85) : null, 0.3], [hasP ? sc(ph('pain'), 0.2, 0.6) : null, 0.1], [sc(S.distress + S.acute, 0, 0.4), 0.2]]);
  const threat = mix([[hasP ? Math.max(sc(ph('adrenaline'), 0.05, 0.25), sc(ph('cortisol'), 0.55, 0.85), sc(ph('pain'), 0.25, 0.6)) : null, 0.35], [hasN ? sc(amyg, 0.2, 0.85) : null, 0.35], [sc(S.distress + S.acute, 0, 0.3), 0.3]]);
  const gapMin = Number.isFinite(carry.at) ? (at - carry.at) / 60e3 : Infinity;
  const fresh = gapMin > P.predictResetMin;
  const alpha = 1 - 0.5 ** (BIN_MIN / P.safetyHalfMin);
  const rawSafe = threat === null ? null : 1 - threat;
  const safety = rawSafe === null ? (fresh ? null : carry.safety ?? null) : (fresh || !Number.isFinite(carry.safety) ? rawSafe : carry.safety + alpha * (rawSafe - carry.safety));

  // 不确定：身体上「跟刚才料的差多少」+ 前扣带（冲突）+ 突然的刺激 + 工具失败（她做了事，结果没如料）
  const pred = fresh ? {} : { ...carry.pred };
  const errs = [];

  for (const [k, scale] of Object.entries(P.predictScale)) {
    const val = ph(k);

    if (val === null) continue;
    if (Number.isFinite(pred[k])) errs.push(Math.abs(val - pred[k]) / scale);

    pred[k] = Number.isFinite(pred[k]) ? pred[k] + P.predictRate * (val - pred[k]) : val;
  }

  errs.sort((x, y) => y - x);
  const pe = errs.length > 0 ? clamp01((errs[0] + (errs[1] ?? errs[0])) / 2) : null;
  const fails = b.old.reduce((n, r) => n + (Array.isArray(r.ev) ? r.ev.filter((e) => e === 'tool_fail').length : 0), 0);
  const uncertainty = mix([[pe, 0.5], [hasN ? sc(act('acc'), 0.15, 0.95) : null, 0.25], [sc(S.acute + S.arouse * 0.5, 0, 0.3), 0.15], [sc(fails, 0, 2), 0.1]]);

  const lv2Cur = mean(b.lv2, (r) => r.lv?.curiosity);
  const curiosity = mix([[lv2Cur === null ? null : sc(lv2Cur, 0, 0.7), 0.45], [hasN ? Math.max(sc(act('lc'), 0.2, 0.7), sc(act('hippocampus'), 0.3, 0.95)) : null, 0.2], [hasN ? sc(mod('dopamine') ?? 0, 0.1, 0.6) : null, 0.15], [sc(S.curious + S.fresh * 0.1, 0, 0.4), 0.2]]);

  // 边界：被推着的压力。睡着时被碰、被摇醒：她没法说好不好（不看是谁、是什么碰法的好坏）；被凶、被叫闭嘴、被打断；她自己说被冒犯
  let intrude = 0;

  for (const t of b.touches) intrude += t.asleep ? 1 : (t.kind === 'shake' ? 1 : (t.kind === 'poke' ? 0.5 : 0));

  for (const r of b.old) for (const e of Array.isArray(r.ev) ? r.ev : []) intrude += { scolded: 1.5, hushed: 1, interrupted: 0.5 }[e] || 0;

  const pressed = Math.max(Math.min(1, intrude * 0.3), sc(S.offended, 0, 0.4));
  const pressure = Math.max(pressed, fresh || !Number.isFinite(carry.pressure) ? 0 : carry.pressure * 0.5 ** (gapMin / P.boundaryHalfMin));
  const boundary = hasP || hasN ? 1 - pressure : null;
  const famRaw = fam.length > 0 ? clamp01(fam.reduce((x, y) => x + y, 0) / fam.length) : null; // 这格没东西见，就没有「熟不熟」
  const famGap = Number.isFinite(carry.famAt) ? (at - carry.famAt) / 60e3 : Infinity;
  const famPrev = famGap <= (P.familiarKeepMin ?? 180) && Number.isFinite(carry.familiar) ? carry.familiar : null;
  const familiar = famRaw === null ? null : (famPrev === null ? famRaw : famPrev + (1 - (1 - (P.familiarStep ?? 0.25)) ** fam.length) * (famRaw - famPrev));

  let learning = null;

  if (hasN && mod('acetylcholine') !== null) {
    let f = 1;

    for (const [m, k] of Object.entries(P.learnMod)) f += k * ((mod(m) ?? P.learnBase[m]) - P.learnBase[m]);

    const debt = hasP ? sc(ph('debt') ?? 0, 2, 10) : 0;
    learning = mix([[clamp01((Math.max(0.2, f) - 0.2) / 1.3) * (1 - debt * 0.5), 0.7], [sc(S.like, 0, 0.1), 0.3]]);
  }

  const asleep = hasP ? b.physio.filter((r) => r.asleep).length * 2 > b.physio.length : b.nerves.filter((r) => r.asleep).length * 2 > b.nerves.length;
  const rd = (x) => (x === null || x === undefined ? null : r3(x));

  return {
    row: {
      t: key, asleep, a: rd(a), v: rd(v), net: a === null || v === null ? null : r3(a - v), safety: rd(safety), uncertainty: rd(uncertainty), curiosity: rd(curiosity), boundary: rd(boundary), familiar: rd(familiar), learning: rd(learning),
      n: { physio: b.physio.length, nerves: b.nerves.length, lv2: b.lv2.length, old: b.old.length, senses: b.senses.length, touches: b.touches.length },
    },
    carry: { safety: Number.isFinite(safety) ? safety : carry.safety, pred, at, pressure, familiar: familiar ?? carry.familiar, famAt: familiar === null ? carry.famAt : at },
  };
}

export function basePaths(brainDir) {
  const dir = path.join(brainDir, '经历');

  return { dir, log: path.join(dir, '底层.jsonl'), state: path.join(dir, '底层进度.json') };
}

/** 底层.jsonl → 按时间排的行（同一格后写的为准）。 */
export function loadBase(brainDir) {
  const m = new Map();

  try {
    for (const l of fs.readFileSync(basePaths(brainDir).log, 'utf8').split('\n')) {
      if (!l.trim()) continue;

      try { const j = JSON.parse(l);

 if (j?.t) m.set(j.t, j); } catch { /* 坏行跳过 */ }
    }
  } catch { /* 还没有 */ }

  return [...m.values()].sort((x, y) => x.t.localeCompare(y.t));
}

const readLines = (file) => { try { return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };

/** 某人的日志在哪（路径都从外面给，测试换临时目录）。 */
export function baseSources(root, who) {
  // 2026-12-16 住户表：白珑的在 sanmei/state；不认识的照老样子当姐姐
  return { stateDir: isResident(who) ? stateDirOf(root, who) : path.join(root, 'sister', 'state'), touchFile: path.join(root, '共享', '家', '触碰.jsonl') };
}

/** 从 hostFrom～hostTo 的日志读原料，按格分好。 */
export function collectBins({ sources, who, hostFrom, hostTo, skewMs = 0 }) {
  const bins = new Map();
  const bin = (key) => bins.get(key) || bins.set(key, { physio: [], nerves: [], lv2: [], old: [], senses: [], touches: [] }).get(key);
  const keyOfHost = (t) => binKeyOf(bjFormat(t, 'YYYY-MM-DD HH:mm', { skewMs }));

  for (const [stem, slot] of [['physio', 'physio'], ['nerves', 'nerves'], ['hormones-lv2', 'lv2'], ['hormones', 'old']]) {
    for (const { t, j } of readJsonlSince(sources.stateDir, stem, who, hostFrom, hostTo)) bin(j.bj ? binKeyOf(j.bj) : keyOfHost(t))[slot].push(j);
  }

  const sensesBase = path.join(sources.stateDir, `senses-${who}`);

  for (const s of [...readLines(`${sensesBase}.1.jsonl`), ...readLines(`${sensesBase}.jsonl`)]) {
    const at = Number(s.at);

    if (at >= hostFrom && at < hostTo) bin(s.bj ? binKeyOf(s.bj) : keyOfHost(at)).senses.push(s);
  }

  for (const t of readLines(sources.touchFile)) {
    const at = Number(t.at);

    if (t.to === who && at >= hostFrom && at < hostTo) bin(keyOfHost(at)).touches.push(t);
  }

  return bins;
}

/**
 * 接着上回算到哪往后算；now 是真实毫秒。只算写完了的格子（这一格还没完的留到下回）。
 * 只有 physio、nerves 都没有的格子不写（她不在）。dry=true 只算不写。返回 { rows, from, to, wrote, cover }。
 */
export function runBase({ brainDir, sources, who, now = Date.now(), skewMs = 0, params = BASE_PARAMS, dry = false }) {
  const P = basePaths(brainDir);
  const st = readJson(P.state, {}) || {};
  const toKey = keyOfReal(now);
  const fromKey = st.lastBin ? keyOfReal(binMs(st.lastBin) + BIN_MS) : keyOfReal(now - params.lookbackDays * 86_400e3);
  const bins = collectBins({ sources, who, hostFrom: binMs(fromKey) + skewMs - 3600e3, hostTo: binMs(toKey) + skewMs + 3600e3, skewMs });
  let carry = st.carry || {};
  const rows = [];

  for (const key of [...bins.keys()].sort()) {
    if (key < fromKey || key >= toKey) continue;

    const b = bins.get(key);

    if (b.physio.length === 0 && b.nerves.length === 0) continue;

    const r = computeBin(key, b, carry, params);
    carry = r.carry;
    rows.push(r.row);
  }

  if (!dry && rows.length > 0) {
    fs.mkdirSync(P.dir, { recursive: true });
    fs.appendFileSync(P.log, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
    fs.writeFileSync(P.state, JSON.stringify({ lastBin: rows.at(-1).t, carry, lastRunAt: now }));
  }

  return { rows, from: fromKey, to: toKey, wrote: dry ? 0 : rows.length, bins };
}

// ── 能验的指标 ──────────────────────────────────────────────────────────────────

const RANGE = Object.freeze({ a: [0, 1], v: [0, 1], net: [-1, 1], safety: [0, 1], uncertainty: [0, 1], curiosity: [0, 1], boundary: [0, 1], familiar: [0, 1], learning: [0, 1] });
// 拿没进公式的事件对一对：事件那一格和前后一小时的量比，有没有往该动的方向动。tool_fail 进了公式，只算「接通了」
const CHECK_EVENTS = Object.freeze([
  { name: '被凶、被嫌、被打断', ev: ['scolded', 'hushed', 'cold', 'misunderstood', 'interrupted'], ch: 'v', dir: 1 },
  { name: '被凶、被叫闭嘴（接通检查）', ev: ['scolded', 'hushed'], ch: 'boundary', dir: -1 },
  { name: '被夸、被安慰、做了东西', ev: ['praised', 'comforted', 'coquette', 'created', 'explored', 'novelty'], ch: 'a', dir: 1 },
  { name: '工具失败（接通检查）', ev: ['tool_fail'], ch: 'uncertainty', dir: 1 },
  { name: '逛、读、新东西', ev: ['explored', 'novelty', 'reading'], ch: 'curiosity', dir: 1 },
]);

/**
 * L0 的指标：① 七个量都在该在的范围里；② 名字里没有感情词；③ 算得齐（三样原料都有的格子占多少）；
 * ④ 拿事件对一对，只报数，不设及格线（第一版公式，11-14 校准看）。rows 是底层行，evByBin：{ key: [事件名] }。
 */
export function baseMetrics(rows, evByBin = {}) {
  const out = { bins: rows.length, outOfRange: 0, emotionWords: 0, full: 0, nullShare: {}, means: {}, checks: [] };
  const AFFECT = /爱|喜欢|想念|亲密|依恋|信任|love|like|trust|attach/i;
  const keys = rows[0] ? Object.keys(rows[0]) : [];

  out.emotionWords = keys.filter((k) => AFFECT.test(k)).length;

  for (const r of rows) {
    for (const [k, [lo, hi]] of Object.entries(RANGE)) if (r[k] !== null && r[k] !== undefined && (r[k] < lo || r[k] > hi)) out.outOfRange += 1;

    if (r.n?.physio > 0 && r.n?.nerves > 0 && r.n?.lv2 > 0) out.full += 1;
  }

  for (const k of Object.keys(RANGE)) {
    const vals = rows.filter((r) => !r.asleep).map((r) => r[k]).filter(Number.isFinite);
    out.means[k] = vals.length > 0 ? r3(vals.reduce((x, y) => x + y, 0) / vals.length) : null;
    out.nullShare[k] = rows.length > 0 ? r3(rows.filter((r) => r[k] === null || r[k] === undefined).length / rows.length) : 0;
  }

  const byKey = new Map(rows.map((r) => [r.t, r]));

  for (const c of CHECK_EVENTS) {
    const on = [], off = [];

    for (const [key, evs] of Object.entries(evByBin)) {
      if (!evs.some((e) => c.ev.includes(e))) continue;

      const r = byKey.get(key);

      if (!r || !Number.isFinite(r[c.ch])) continue;

      on.push(r[c.ch]);

      for (const d of [-6, -5, -4, 4, 5, 6]) { const o = byKey.get(keyOfReal(binMs(key) + d * BIN_MS));

 if (o && Number.isFinite(o[c.ch])) off.push(o[c.ch]); }
    }

    const avg = (a) => (a.length > 0 ? r3(a.reduce((x, y) => x + y, 0) / a.length) : null);
    out.checks.push({ name: c.name, ch: c.ch, n: on.length, on: avg(on), off: avg(off), moved: on.length > 0 && off.length > 0 ? r3(avg(on) - avg(off)) : null });
  }

  return out;
}

/** 老激素日志的 ev → { 格: [事件名] }，给 baseMetrics 用（只对账，不进公式）。 */
export function eventsByBin(bins) {
  const out = {};

  for (const [key, b] of bins) {
    const evs = b.old.flatMap((r) => (Array.isArray(r.ev) ? r.ev : []));

    if (evs.length > 0) out[key] = evs;
  }

  return out;
}
