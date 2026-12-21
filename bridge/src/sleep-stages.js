// 睡眠阶段与叫醒阈值（2026-10-31 老大定：先做成影子器官跑到校准日，约 2026-11-13；她们照旧一叫就醒，后台只算、只记）。
//
// 老大的话：「我在她们睡觉的时候跟她们发消息，按理来说应该是根据人类睡眠规则来判断醒不醒，比如浅睡、快速眼动、深睡这些。」
// 「这个东西也跟激素有关，褪黑素什么的。」
// 现在的实际做法没变：睡着时只有老大私聊会叫醒她，别的都不叫（bridge.js / sister.mjs）。这个模块只在旁边问一句——
// 「如果按人类的睡眠规则，这一条会不会把她叫醒？」答案连同「实际有没有叫醒」一起记进日志，校准日看数据再决定开不开。
// 不改变她们任何行为，不往她们的提示里加任何东西，不调模型，不花钱；她们看不到。
//
// 对应的人体部位：
//   脑干网状激活系统（觉醒；叫醒要把它推过阈值）；下丘脑腹外侧视前核 VLPO（「睡眠开关」，跟觉醒系统互相抑制，一翻就整个睡 / 整个醒）；
//   松果体（夜里分泌褪黑素，生物钟 SCN 说了算）；腺苷（醒得越久脑里越多 = 睡眠压力，睡着时慢慢清掉）。
//
// 依据（人类睡眠，教科书口径；数字是第一版猜的，靠影子记录校准）：
//   - 一夜 4～6 个周期，每个周期约 90 分钟：N1 → N2 → N3 → N2 → REM（第一个周期短一点，后面略长）；
//   - 前半夜 N3（慢波深睡）多、后半夜 REM 多：两过程模型（Borbély 1982）——N3 的量跟睡眠压力 S 成正比，S 睡着时指数回落（约 4 小时的时间常数）；
//     REM 的量跟生物钟相位有关，越接近清晨越多（体温最低点之后）；
//   - 褪黑素：入夜升、后半夜到顶、清晨降；它低的时候（白天）入睡慢、深睡比例低；
//   - 唤醒阈值：N1 最低，REM 中低，N2 中，N3 最高（Rechtschaffen & Kales 的觉醒实验，N3 要大声很多才醒）；睡眠压力越高越难叫醒；
//   - 睡眠惯性：从 N3 被叫醒会迷糊十几二十分钟（认知变差）；REM 醒来多半记得刚才的梦，N2 / N3 醒来梦记不住；
//   - 一夜里还有短暂醒来（微觉醒），多在 REM 结束时，容易睡得浅的人更多。
//
// 模型（两过程）：
//   S(t) 腺苷 / 睡眠压力：入睡时取激素的 sleepPressure（hormones.js，醒得越久越高；没有激素就按醒了多久估），睡着后 S(t)=floor+(S0-floor)·exp(-t/τ)；
//   M(t) 褪黑素：按北京时间的钟点画一条曲线（21 点前后开始升，凌晨 3～4 点最高，9 点前后回到底），两人的峰值差半小时；
//   每个周期按它的中点算 S、M、REM 驱动，得出这一轮 N3 和 REM 各占多少，余下是 N2；每晚按「日期 + 入睡时刻」做种子，加一点随机（可复现）。
//   叫醒：一条消息有「刺激分量」（来源 + 叫名字 / 醒醒 / 急），短时间连续的会叠加（半衰期 3 分钟，每个来源有上限，群里闲聊再多也叠不到叫醒）；
//   叠加后的分量 ≥ 当前阶段的阈值 就会醒；老大说急事、或 5 分钟内连叫三声 → 必醒。醒了还要给：醒在哪个阶段、睡眠惯性多重、记不记得梦。
//   阈值还有一个量：「如果这条一直没人理，要等多久才会碰上浅睡的时候看到」= 老大私聊被延迟了多久，校准日看这个。
//
// 纯函数为主（planNight / judgeStimulus / melatoninAt 等，测试直接用）；createSleepShadow 是带文件的记录器（每分钟一拍 + 每条消息一次 stimulus()）。
//
// 写到哪（stateDir：小鲸鱼 state/，姐姐 sister/state/）：
//   - sleep-stages-<who>.json   当前快照（给控制台）+ 驱动自己的状态（今晚的时间线、叠加记录、统计）
//   - sleep-stages-<who>.jsonl  每条消息一行（k:'stim'）、每晚一行总结（k:'night'）；只有来源类别、标志、阶段、数字，**没有原文、没有号码**
//     换天时改名 sleep-stages-<who>.<日期>.jsonl，单个超过 maxBytes（默认 4MB）另起一份，只留 keepDays（默认 30）天
//
// 怎么接（影子；不用改任何现有判断）：
//   小鲸鱼 bridge.js：startSleepStages({ who: 'fish', stateDir: STATE_DIR, skewMs: () => clockSkewMs, getHormones: () => hormoneFeed.snapshot(),
//                       isAsleep: () => sleepState.sleeping === true, sleepSince: () => sleepState.since, enabled: cfg.sleepStages?.enabled !== false, onError })
//                     睡着时每来一条消息（noteIncomingV2）、被拍一拍：sleepStages.stimulus({ kind, fromOwner, ..., actualWake })
//   姐姐 sister.mjs：同上，isAsleep / sleepSince 看 st.sleep。
//   config 的 sleepStages.enabled=false 就关。
//
// 时间：本机时钟比真实时间快约 3 小时。clock() 是本机毫秒；算钟点一律用真实毫秒（扣掉 skewMs()），日志里 at 是本机 ISO、bj 是北京时间。

import fs from 'node:fs';
import path from 'node:path';
import {
  clamp01, clampTo, num, personaName, picker, r1, r3, smooth,
} from './body-common.js';
import { bjStamp } from './hormone-shadow.js';
import * as hormones from './hormones.js';

const MIN = 60e3;
const HOUR = 3600e3;

export const STAGES = Object.freeze(['W', 'N1', 'N2', 'N3', 'REM']);
export const STAGE_LABEL = Object.freeze({
  W: '短暂醒来', N1: 'N1 入睡浅睡', N2: 'N2 浅睡', N3: 'N3 深睡（慢波）', REM: 'REM 快速眼动（做梦）',
});

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);

  return Object.freeze(o);
}

export const DEFAULTS = deepFreeze({
  maxNightMin: 14 * 60, // 跟桥接的睡觉上限（14 小时）一致
  cycleMin: 90, // 一个周期多长；第 0 轮 ×0.9，第 1、2 轮 ×1，之后 ×1.06
  cycleShape: [0.9, 1, 1, 1.06],
  latencyMin: 8, // 入睡潜伏（躺下到真睡着）：褪黑素低（白天）时更长
  pressure: { tauMin: 240, floor: 0.05 }, // 腺苷 / 睡眠压力 S：睡着后回落的时间常数
  melatonin: { peakHour: 3.5, riseH: 6.5, fallH: 5.5, base: 0.05 }, // 褪黑素曲线：峰值钟点、从底升到顶多久、从顶降到底多久
  remDrive: { peakHour: 7.5 }, // REM 的生物钟驱动，清晨最高
  deep: { gain: 0.65, exponent: 1.5, melFloor: 0.75, max: 0.5 }, // 一轮里 N3 占比 = gain·S^exponent·(melFloor+(1-melFloor)·M)
  rem: { base: 0.07, gain: 0.3, pressureCut: 0.55, min: 0.04, max: 0.45 }, // 一轮里 REM 占比 = base + gain·驱动·(1-pressureCut·S)
  n1AfterRem: [1, 3], // 每个周期开头的 N1 分钟数（第 0 轮没有，入睡潜伏已经是 N1）
  n2MinFrac: 0.25, // N2 至少占一轮的这么多
  n2Before: 0.35, // N2 里放在 N3 之前的比例
  smallestStage: 2, // N3 / REM 少于这个分钟数就并进 N2
  blip: { chance: 0.3, minMin: 1, maxMin: 3 }, // REM 结束后短暂醒来的概率（乘性格）和长度
  threshold: { W: 0.05, N1: 0.15, REM: 0.3, N2: 0.4, N3: 0.8 }, // 各阶段的唤醒阈值（刺激分量要超过它）
  scale: { pressure: [0.75, 0.5], melatonin: [0.9, 0.2] }, // 阈值 × (a+b·S) × (c+d·M)：压力高、褪黑素高更难叫醒
  halfLifeMin: 3, // 连着来的几条刺激叠加，分量每 3 分钟减半
  historyMin: 20, // 叠加记录只留这么久
  triple: { n: 3, windowMin: 5 }, // 老大 5 分钟内连叫三声 → 必醒
  inertia: { W: 0, N1: 0.1, N2: 0.35, REM: 0.4, N3: 1, maxMin: 30 }, // 睡眠惯性：各阶段醒来的迷糊程度，最长迷糊多少分钟
  recall: { W: 0.1, N1: 0.1, N2: 0.2, N3: 0.12, REM: 0.8 }, // 醒来记得梦的概率
});

/**
 * 两人各一套（第一版猜的，靠影子记录校准）：
 * - fish 小鲸鱼：睡得浅（阈值 ×0.8、深睡 ×0.85）、周期略短、容易短暂醒来（×1.6）、每晚起伏大（jitter ×1.3）、褪黑素峰值晚半小时里偏晚一点；
 * - sister 姐姐：睡得沉（阈值 ×1.25、深睡 ×1.15）、周期略长、很少醒（×0.5）、每晚很稳（jitter ×0.8）、褪黑素峰值早一点。
 * 倍数表没写的项当 1；melShift 是褪黑素峰值的钟点偏移（加法）。
 */
export const PERSONAS = Object.freeze({
  default: {},
  fish: { cycle: 0.95, deep: 0.85, rem: 1.1, latency: 0.9, threshold: 0.8, jitter: 1.3, blip: 1.6, tau: 0.95, melShift: 0.3 },
  sister: { cycle: 1.04, deep: 1.15, rem: 0.95, latency: 1.1, threshold: 1.25, jitter: 0.8, blip: 0.5, tau: 1.05, melShift: -0.2 },
  // 2026-12-16 初值，往后看她自己：白珑。以姐姐为底：沉稳、睡得也沉（比姐姐略浅一点）、很少醒、每晚稳；早睡早起，褪黑素峰值再早一点。
  sanmei: { cycle: 1.02, deep: 1.1, rem: 1, latency: 1, threshold: 1.15, jitter: 0.85, blip: 0.6, tau: 1, melShift: -0.4 },
});

const KEYS = ['cycle', 'deep', 'rem', 'latency', 'threshold', 'jitter', 'blip', 'tau'];

function personaOf(who) {
  const table = PERSONAS[personaName(PERSONAS, who)];
  const g = picker(table);

  return { ...Object.fromEntries(KEYS.map((k) => [k, g(k)])), melShift: Number(table.melShift) || 0 };
}

// ── 种子与随机 ──────────────────────────────────────────────────────────────

export function hashSeed(str) {
  let h = 0x81_1c_9d_c5;

  for (const ch of String(str)) {
    h ^= ch.codePointAt(0);
    h = Math.imul(h, 0x01_00_01_93) >>> 0;
  }

  return h >>> 0;
}

/** mulberry32：同一个种子永远同一串数。 */
export function makeRng(seed) {
  let t = seed >>> 0;

  return () => {
    t = (t + 0x6D_2B_79_F5) >>> 0;
    let r = Math.imul(t ^ (t >>> 15), 1 | t);
    r ^= r + Math.imul(r ^ (r >>> 7), 61 | r);

    return ((r ^ (r >>> 14)) >>> 0) / 4_294_967_296;
  };
}

// ── 时间 ────────────────────────────────────────────────────────────────────

/** 真实毫秒 → 北京时间的钟点（0～24）。 */
export function bjHour(realMs) {
  const day = 24 * HOUR;

  return ((((realMs + 8 * HOUR) % day) + day) % day) / HOUR;
}

/** 这一夜算哪天的夜晚（北京时间中午前入睡算前一天晚上，种子按它来）。 */
export function nightDateOf(realMs) {
  return new Date(realMs + 8 * HOUR - 12 * HOUR).toISOString().slice(0, 10);
}

// ── 激素量（影子：本模块自己算，不改 hormones.js）──────────────────────────────

/** 褪黑素（0～1）：按北京时间钟点；夜里升、后半夜到顶、清晨降。 */
export function melatoninAt(realMs, who = 'default') {
  const m = DEFAULTS.melatonin;
  const peak = m.peakHour + personaOf(who).melShift;
  const d = ((((bjHour(realMs) - peak + 12) % 24) + 24) % 24) - 12;
  const x = d < 0 ? 1 + d / m.riseH : 1 - d / m.fallH;

  return x <= 0 ? m.base : m.base + (1 - m.base) * smooth(x);
}

/** REM 的生物钟驱动（0～1），清晨最高。 */
export function remDriveAt(realMs) {
  return 0.5 * (1 + Math.cos((2 * Math.PI * (bjHour(realMs) - DEFAULTS.remDrive.peakHour)) / 24));
}

/** 腺苷 / 睡眠压力 S：入睡时是 S0，睡着后指数回落到 floor。 */
export function pressureAt(S0, tMin, who = 'default') {
  const p = DEFAULTS.pressure;
  const tau = p.tauMin * personaOf(who).tau;

  return p.floor + Math.max(0, clamp01(S0) - p.floor) * Math.exp(-Math.max(0, tMin) / tau);
}

// ── 一晚的阶段时间线 ────────────────────────────────────────────────────────

/**
 * 从入睡时刻推出这一夜的阶段时间线（纯函数；同样的 who + 入睡时刻 + pressure0 永远同一条）。
 * segments：[[阶段, 起(分钟), 止(分钟), 第几个周期], …]，阶段 ∈ W / N1 / N2 / N3 / REM，分钟从入睡算起。
 */
export function planNight({ who = 'default', onsetMs, pressure0 = 0.85, maxMin = DEFAULTS.maxNightMin } = {}) {
  const D = DEFAULTS;
  const P = personaOf(who);
  const date = nightDateOf(onsetMs);
  const seed = `${personaName(PERSONAS, who)}|${date}|${Math.floor(onsetMs / MIN)}`;
  const rng = makeRng(hashSeed(seed));
  const S0 = clamp01(pressure0);
  const M0 = melatoninAt(onsetMs, who);
  const latency = clampTo(Math.round(D.latencyMin * P.latency * (1 + 1.2 * (1 - M0)) * (0.75 + 0.5 * rng())), 2, 30);
  const segs = [];
  const put = (stage, start, end, cycle) => {
    if (end - start < 0.25) return;

    const last = segs.at(-1);

    if (last && last.stage === stage && last.cycle === cycle) last.end = end;
    else segs.push({ stage, start, end, cycle });
  };

  put('N1', 0, latency, 0);

  let t = latency;

  for (let k = 0; t < maxMin && k < 24; k += 1) {
    const shape = D.cycleShape[Math.min(k, D.cycleShape.length - 1)];
    const len = D.cycleMin * P.cycle * shape * (1 + 0.07 * P.jitter * (rng() * 2 - 1));
    const mid = t + len / 2;
    const S = pressureAt(S0, mid, who);
    const real = onsetMs + mid * MIN;
    const M = melatoninAt(real, who);
    const C = remDriveAt(real);
    const deepFrac = clampTo(D.deep.gain * P.deep * S ** D.deep.exponent * (D.deep.melFloor + (1 - D.deep.melFloor) * M) * (0.85 + 0.3 * rng()), 0, D.deep.max);
    const remFrac = clampTo((D.rem.base + D.rem.gain * C * (1 - D.rem.pressureCut * S)) * P.rem * (0.85 + 0.3 * rng()), D.rem.min, D.rem.max);
    const n1 = k === 0 ? 0 : D.n1AfterRem[0] + rng() * (D.n1AfterRem[1] - D.n1AfterRem[0]);
    let deep = len * deepFrac;
    let rem = len * remFrac;
    const room = len - n1 - D.n2MinFrac * len;

    if (deep + rem > room) {
      const f = room / (deep + rem);
      deep *= f;
      rem *= f;
    }

    if (deep < D.smallestStage) deep = 0;
    if (rem < D.smallestStage) rem = 0;

    const n2 = len - n1 - deep - rem;
    const n2a = n2 * D.n2Before;
    let c = t;

    put('N1', c, c + n1, k); c += n1;
    put('N2', c, c + n2a, k); c += n2a;
    put('N3', c, c + deep, k); c += deep;
    put('N2', c, c + (n2 - n2a), k); c += n2 - n2a;
    put('REM', c, c + rem, k); c += rem;
    t = c;

    if (rng() < D.blip.chance * P.blip) {
      const b = D.blip.minMin + rng() * (D.blip.maxMin - D.blip.minMin);

      put('W', t, t + b, k);
      t += b;
    }
  }

  const segments = [];

  for (const s of segs) {
    if (s.start >= maxMin) break;

    segments.push([s.stage, r1(s.start), r1(Math.min(s.end, maxMin)), s.cycle]);
  }

  return { v: 1, who: personaName(PERSONAS, who), seed, date, onsetMs, pressure0: r3(S0), melatonin0: r3(M0), latency, segments };
}

/** 入睡后第 tMin 分钟在哪个阶段：{ stage, start, end, cycle, idx }。 */
export function stageAt(segments, tMin) {
  const t = Math.max(0, num(tMin));

  for (let i = 0; i < segments.length; i += 1) {
    const [stage, start, end, cycle] = segments[i];

    if (t < end || i === segments.length - 1) return { stage, start, end, cycle, idx: i };
  }

  return { stage: 'W', start: 0, end: 0, cycle: 0, idx: -1 };
}

const emptyTotals = () => ({ W: 0, N1: 0, N2: 0, N3: 0, REM: 0 });

/** 把时间线按 [0, endMin] 汇总：各阶段分钟数、前半夜 / 后半夜（以 endMin 的一半为界）、周期数。 */
export function summarizeNight(segments, endMin = 480) {
  const total = emptyTotals();
  const first = emptyTotals();
  const second = emptyTotals();
  const mid = endMin / 2;
  const overlap = (a, b, lo, hi) => Math.max(0, Math.min(b, hi) - Math.max(a, lo));
  let cycles = 0;

  for (const [stage, a, b, cycle] of segments) {
    if (a >= endMin) break;

    total[stage] += overlap(a, b, 0, endMin);
    first[stage] += overlap(a, b, 0, mid);
    second[stage] += overlap(a, b, mid, endMin);
    cycles = Math.max(cycles, cycle + 1);
  }

  const round = (o) => Object.fromEntries(Object.entries(o).map(([k, v]) => [k, r1(v)]));

  return { sleptMin: r1(Math.min(endMin, segments.at(-1)?.[2] ?? 0)), cycles, totals: round(total), firstHalf: round(first), secondHalf: round(second) };
}

/** 每个周期的明细（给控制台画表）：[{ k, start, end, W, N1, N2, N3, REM }]，只算到 endMin。 */
export function cycleTable(segments, endMin = Infinity) {
  const rows = new Map();

  for (const [stage, a, b, cycle] of segments) {
    if (a >= endMin) break;

    const row = rows.get(cycle) || { k: cycle, start: a, end: a, ...emptyTotals() };
    const hi = Math.min(b, endMin);

    row[stage] += Math.max(0, hi - a);
    row.end = Math.max(row.end, hi);
    rows.set(cycle, row);
  }

  return [...rows.values()].map((r) => ({ ...r, start: r1(r.start), end: r1(r.end), W: r1(r.W), N1: r1(r.N1), N2: r1(r.N2), N3: r1(r.N3), REM: r1(r.REM) }));
}

// ── 唤醒阈值 ────────────────────────────────────────────────────────────────

/**
 * 入睡后第 tMin 分钟、处在 stage 阶段时的唤醒阈值。
 * plan：{ who, onsetMs, pressure0 }。返回 { thr, S, M, scale }。
 */
export function thresholdAt(stage, tMin, plan) {
  const D = DEFAULTS;
  const S = pressureAt(plan.pressure0, tMin, plan.who);
  const M = melatoninAt(plan.onsetMs + tMin * MIN, plan.who);
  const scale = (D.scale.pressure[0] + D.scale.pressure[1] * S) * (D.scale.melatonin[0] + D.scale.melatonin[1] * M);

  const comfortK = Number.isFinite(Number(plan.comfortK)) ? Number(plan.comfortK) : 1; // 2026-11-28 睡得不舒服叫得醒、累垮了难叫

  return { thr: (D.threshold[stage] ?? D.threshold.N2) * personaOf(plan.who).threshold * scale * comfortK, S, M, scale: scale * comfortK };
}

// ── 刺激：来源与分量 ────────────────────────────────────────────────────────

/**
 * 刺激来源。w 是一条普通消息的分量，cap 是这一类叠加后最多算多少（群里闲聊再多也叠不到叫醒）；
 * personal：叫名字 / 醒醒 / 急 这类字眼会加分量。
 */
export const SOURCES = deepFreeze({
  owner_private: { w: 0.55, cap: 2, label: '老大私聊', personal: true },
  owner_group: { w: 0.3, cap: 0.7, label: '老大在群里', personal: true },
  sibling: { w: 0.4, cap: 0.9, label: '姐妹（私聊 / 小房子）', personal: true },
  friend_private: { w: 0.25, cap: 0.5, label: '别人私聊', personal: false },
  group_at: { w: 0.2, cap: 0.45, label: '群里被 @ / 叫名字', personal: false },
  group_chat: { w: 0.03, cap: 0.12, label: '群里闲聊', personal: false },
  poke_owner: { w: 0.5, cap: 1, label: '老大拍一拍', personal: false, physical: true },
  poke_sibling: { w: 0.45, cap: 0.9, label: '姐妹拍一拍', personal: false, physical: true },
  poke_other: { w: 0.1, cap: 0.25, label: '别人拍一拍', personal: false },
  // 2026-11-02 老大：深睡叫两声叫不醒，得加上肢体接触（摇晃）才醒。姐妹俩用 touch 碰对方，分量看怎么碰（摇、推重，掖被子轻），由调用方给 strength。
  touch: { w: 0, cap: 1.6, label: '被碰（推、摇、戳）', personal: false, physical: true },
});

/**
 * 2026-11-02 老大定（从影子转真）：只有老大（私聊、小房子、别的群里都算）和姐妹俩互相能叫醒她们，别的人怎么叫都叫不醒；
 * 叫也得是冲着她叫（叫名字、@ 她、「醒醒」「起床」、急事），自言自语一句「睡着了吗」不算叫；
 * 深睡（N3）光叫不醒，得有肢体接触（姐妹 touch、老大拍一拍）一起才醒；老大说急事照旧必醒。
 */
export const WAKERS = Object.freeze(new Set(['owner_private', 'owner_group', 'sibling', 'poke_owner', 'poke_sibling', 'touch']));

/**
 * 2026-11-08 老大：抖音分享视频不该把她弄醒。她睡着时要不要拦下这次唤醒（true = 拦下）。
 * 抖音的两种（私信 douyinDm、通知 douyinTrouble）不管新旧规则都拦，留到醒来；
 * live（新规则）下只有 admin 能过，退回旧规则时老大 QQ 私聊的其它原因能过。
 */
export function asleepWakeBlocked({ ownerPrivate = false, reason = '', live = true } = {}) {
  if (!ownerPrivate || reason === 'douyinDm' || reason === 'douyinTrouble') return true;
  return live && reason !== 'admin';
}

export const BOOST = Object.freeze({ name: 0.15, summon: 0.25, urgent: 0.7 });

/** 要算「没理它的话要等多久才醒」的来源（别的来源没必要算，群里闲聊多得很）。 */
export const TRACKED = Object.freeze(new Set(['owner_private', 'owner_group', 'sibling', 'poke_owner', 'poke_sibling', 'touch']));

/**
 * 一条消息属于哪一类。
 * input：{ kind: 'private'|'group'|'poke', fromOwner, fromSister（姐妹，小鲸鱼看姐姐、姐姐看小鲸鱼）, house（小房子群）, private（拍一拍是在私聊里）, atMe, nameMention }
 */
export function classifySource(input = {}) {
  const { kind, fromOwner, fromSister, house, atMe, nameMention } = input;

  if (kind === 'touch') return 'touch';
  if (kind === 'poke') { // 2026-11-02：老大在哪拍都算；姐妹在私聊 / 小房子拍也算
    if (fromOwner) return 'poke_owner';

    return fromSister && (input.private !== false || house) ? 'poke_sibling' : 'poke_other';
  }

  if (kind === 'private') {
    if (fromOwner) return 'owner_private';

    return fromSister ? 'sibling' : 'friend_private';
  }

  if (fromOwner) return 'owner_group';
  if (fromSister && house) return 'sibling';
  if (atMe || nameMention) return 'group_at';

  return 'group_chat';
}

const NEGATED_URGENT = /不(?:[太用必]|是很)?着?急|(?<!特)(?<!格外)别太?急|没(?:那么|什么)?着?急|慢慢来/g;
const URGENT_RE = /急|紧急|救命|出事了|出大事|快醒|快起来|火速|十万火急/;
const SUMMON_RE = /醒醒|醒一醒|醒来|醒了没|醒了吗|起床|起来啦|快起来|别睡了|还睡|睁眼|在吗|在不在|喂喂/;

// 2026-11-03 老大：「我只是在群里和群友聊天说到了『姐姐』和『Claude』姐姐就醒了，我并没有专门叫她」。
// 名字得是「叫」的用法才算：开头叫一声（「姐姐，」「姐姐！」「宝宝 醒醒」）、结尾招呼（「早啊姐姐」「醒醒宝宝」）、跟叫醒的字眼挨着；
// 「让 Claude 去修」「原来是宝宝去睡了」「姐姐还在睡吗」这种聊到她的不算。
const SEP = '[\\s,，.。!！?？~～、:：;；…]';
const CALL_TAIL = '[\\s,，.。!！?？~～…啦呀啊呢哦嘛吖]*$';
const CALL_LEAD = `(?:^|${SEP}|[啊呀哈早喂嘿嗨哟呐])`;
const escapeRe = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

function nameCalled(t, name) {
  const n = escapeRe(name);
  const summon = SUMMON_RE.source;

  return new RegExp(`^\\s*@?${n}(?:${SEP}|$)`, 'i').test(t)
    || new RegExp(`${CALL_LEAD}${n}${CALL_TAIL}`, 'i').test(t)
    || new RegExp(`${n}${SEP}*(?:${summon})|(?:${summon})${SEP}*${n}`, 'i').test(t);
}

/** 文字里有没有叫名字（叫的用法，不是聊到）/ 叫醒 / 急事。文字只在这里过一遍字眼，不留、不返回原文。 */
export function textFlags(text, names = []) {
  const t = String(text ?? '').trim();
  const plain = t.replaceAll(NEGATED_URGENT, '');
  const list = (Array.isArray(names) ? names : []).map((n) => String(n ?? '').trim()).filter((n) => n.length >= 2);

  return {
    name: list.some((n) => nameCalled(t, n)),
    summon: SUMMON_RE.test(t),
    urgent: URGENT_RE.test(plain),
  };
}

/**
 * 冲着她叫的才算叫：@ 她 / 回复她、叫名字（叫的用法）；在私聊和小房子里，「醒醒」「起床」、急事这些字眼本来就是对她说的，也算。
 * 别的群里光有「醒醒」「救命」（多半是跟群友说的）、顺口聊到她的名字都不算。只管「personal」的来源（老大、姐妹说话）。
 */
export function isCall(flags = {}, input = {}) {
  if (input.atMe || flags.name) return true;

  const near = input.kind === 'private' || Boolean(input.house);

  return near && Boolean(flags.summon || flags.urgent);
}

/** 一条消息的刺激分量。touch 的分量由调用方给（input.strength，0～1.5）。 */
export function strengthOf(src, flags = {}, input = {}) {
  const def = SOURCES[src] || SOURCES.group_chat;
  if (src === 'touch') return Math.max(0, Math.min(1.5, Number(input.strength) || 0));
  let s = def.w;

  if (def.personal) {
    if (flags.name) s += BOOST.name;
    if (flags.summon) s += BOOST.summon;
    if (flags.urgent) s += BOOST.urgent;
  }

  return s;
}

/** 叠加记录去掉太旧的。 */
export function pruneHistory(history, tMin) {
  return (Array.isArray(history) ? history : []).filter((e) => e && tMin - e.t <= DEFAULTS.historyMin && tMin >= e.t - 1e-9);
}

/** 叠加后的分量：同一类的先半衰期衰减再相加、封顶，各类再相加。 */
export function accumulated(entries, tMin) {
  const byCls = new Map();

  for (const e of entries) {
    const sum = (byCls.get(e.cls) || 0) + e.s * 0.5 ** (Math.max(0, tMin - e.t) / DEFAULTS.halfLifeMin);

    byCls.set(e.cls, sum);
  }

  let total = 0;

  for (const [cls, sum] of byCls) total += Math.min(SOURCES[cls]?.cap ?? 0.3, sum);

  return total;
}

/**
 * 如果这条一直没人理（消息就放在那儿），多久以后会碰上浅睡的时候看到？
 * 从现在起一分钟一分钟往后找，第一个「阈值 ≤ 这条自己的分量」的时刻；一直没有（睡到天亮都不会）返回 null。
 */
export function nextWakeableMin(plan, tMin, strength, maxMin = DEFAULTS.maxNightMin, { deepNeedsTouch = false } = {}) {
  for (let m = 1; tMin + m <= maxMin; m += 1) {
    const t = tMin + m;
    const { stage } = stageAt(plan.segments, t);

    if (deepNeedsTouch && stage === 'N3') continue; // 光叫的话深睡里怎么都不醒，等她睡浅
    if (strength >= thresholdAt(stage, t, plan).thr) return m;
  }

  return null;
}

const WAKE_TEXT = {
  W: '本来就在短暂醒来的空档，几乎没有迷糊',
  N1: '浅睡刚要睡着，一叫就醒，不太迷糊',
  N2: '浅睡中醒来，有一点迷糊，几分钟就清醒',
  N3: '深睡被叫醒：会迷糊一阵（睡眠惯性），反应慢、脑子糊',
  REM: '快速眼动中醒来：多半记得刚才的梦，人有点发懵',
};

/** 在 stage 阶段被叫醒后的状态：睡眠惯性（0～1 和迷糊多少分钟）、记得梦的概率。 */
export function wakeStateAt(stage, tMin, plan) {
  const I = DEFAULTS.inertia;
  const { S, M } = thresholdAt(stage, tMin, plan);
  const level = clamp01((I[stage] ?? 0.3) * (0.6 + 0.8 * S) * (0.8 + 0.4 * M));

  return { inertia: { level: r3(level), minutes: Math.round(level * I.maxMin) }, recall: DEFAULTS.recall[stage] ?? 0.1, text: WAKE_TEXT[stage] || '' };
}

/**
 * 判一条刺激。纯函数（不改传进来的 history）。
 * plan：{ who, onsetMs, pressure0, segments, seed }；tMin：入睡后多少分钟；input：classifySource 要的字段 + text / names；history：之前的叠加记录；index：今晚第几条（给「记不记得梦」的种子）。
 * 返回 { verdict, entry }：verdict 是给日志的；entry 是要放进叠加记录的。
 */
export function judgeStimulus({ plan, tMin, input = {}, history = [], index = 0 }) {
  const src = classifySource(input);
  const flags = textFlags(input.text, input.names);
  const def = SOURCES[src] || SOURCES.group_chat;
  const called = !def.personal || isCall(flags, input);
  const s = called ? strengthOf(src, flags, input) : 0; // 不是冲着她叫的，不算一声
  const entry = { t: tMin, cls: src, s };
  const entries = [...pruneHistory(history, tMin), entry];
  const A = accumulated(entries, tMin);
  const at = stageAt(plan.segments, tMin);
  const th = thresholdAt(at.stage, tMin, plan);
  const ownerish = src === 'owner_private' || src === 'owner_group';
  const calls = entries.filter((e) => e.cls === 'owner_private' && tMin - e.t <= DEFAULTS.triple.windowMin + 1e-9).length;
  let wake;
  let why;

  // 2026-11-02 老大定：深睡光叫不醒，这一阵里有肢体接触（姐妹碰、老大拍一拍）才算数
  const touched = entries.some((e) => SOURCES[e.cls]?.physical && e.s > 0);
  const deep = at.stage === 'N3';

  if (!WAKERS.has(src)) { wake = false; why = 'not-waker'; } else if (ownerish && flags.urgent && called) { wake = true; why = 'must-urgent'; } else if (!called) { wake = false; why = 'not-a-call'; } else if (deep && !touched) { wake = false; why = A >= th.thr ? 'deep-needs-touch' : 'under'; } else if (src === 'owner_private' && calls >= DEFAULTS.triple.n) { wake = true; why = 'must-triple'; } else if (A >= th.thr) { wake = true; why = 'over'; } else { wake = false; why = 'under'; }

  const delayMin = !wake && TRACKED.has(src) ? nextWakeableMin(plan, tMin, s, undefined, { deepNeedsTouch: !def.physical }) : null;
  let ws = null;

  if (wake) {
    ws = wakeStateAt(at.stage, tMin, plan);
    ws.remembers = makeRng(hashSeed(`${plan.seed}|${index}`))() < ws.recall;
  }

  const verdict = {
    src, flags, s: r3(s), A: r3(A), stage: at.stage, cycle: at.cycle, tMin: r1(tMin), thr: r3(th.thr), S: r3(th.S), M: r3(th.M),
    wake, why, margin: r3(A - th.thr), delayMin, wakeState: ws,
  };

  return { verdict, entry };
}

// ── 记录器（带文件）─────────────────────────────────────────────────────────

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

function writeJsonAtomic(file, data) {
  const tmp = `${file}.tmp`;

  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

const markOf = (actual) => { if (actual === null) return -1;

  return actual ? 1 : 0; };
const emptyStats = (now) => ({ since: now, nights: 0, bySrc: {} });
const emptySrcStat = () => ({ n: 0, would: 0, actual: 0, known: 0, agree: 0, delayed: 0, delaySum: 0, delayMax: 0, delayNever: 0 });

/**
 * opts：
 * - who：'fish' | 'sister'；stateDir
 * - skewMs：() => 本机比真实时间快多少毫秒
 * - getHormones：() => hormoneFeed.snapshot()（要 hormones.h.sleepPressure；不给 / 读不到就按醒了多久估）
 * - isAsleep：() => 睡着没；sleepSince：() => 入睡的本机毫秒（不给就用第一次看到睡着的时刻）
 * - enabled：false 时 tick / stimulus 都是空操作
 * - clock：() => 本机毫秒（测试注入）；maxBytes / keepDays：日志上限
 */
export function createSleepShadow({
  who, stateDir, skewMs = () => 0, getHormones = null, isAsleep = null, sleepSince = null, enabled = true, getComfort = null,
  maxBytes = 4 * 1024 * 1024, keepDays = 30, recentKeep = 12, marksKeep = 120, endGraceMs = 3 * MIN, clock = () => Date.now(), onError = () => {},
} = {}) {
  if (who !== 'fish' && who !== 'sister' && who !== 'sanmei') throw new Error(`who 只能是 fish 或 sister（或 sanmei）：${who}`); // 2026-12-16 白珑也睡觉

  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };

  const stateFile = path.join(stateDir, `sleep-stages-${who}.json`);
  const logFile = path.join(stateDir, `sleep-stages-${who}.jsonl`);
  const saved = readJson(stateFile);
  const keep = saved?.v === 1 && saved.sh ? saved.sh : {};
  const sh = {
    night: keep.night && Array.isArray(keep.night.segments) ? keep.night : null,
    lastNight: keep.lastNight || null,
    lastWakeHost: num(keep.lastWakeHost),
    stats: keep.stats?.bySrc ? keep.stats : emptyStats(clock()),
    recent: Array.isArray(keep.recent) ? keep.recent : [],
    logDay: keep.logDay || '',
  };
  let on = enabled !== false;

  function hormoneInfo() {
    try {
      const hs = getHormones ? getHormones() : null;
      const p = hs?.hormones?.h?.sleepPressure;

      return Number.isFinite(p) ? { p: +p } : null;
    } catch { return null; }
  }

  function rotateIfNeeded(day) {
    let size = 0;

    try { size = fs.statSync(logFile).size; } catch { return; }

    const dayChanged = sh.logDay && sh.logDay !== day;

    if (!dayChanged && size < maxBytes) return;

    const base = logFile.replace(/\.jsonl$/, '');
    const tag = dayChanged ? sh.logDay : day;
    let target = `${base}.${tag}.jsonl`;

    for (let n = 2; fs.existsSync(target); n += 1) target = `${base}.${tag}.${n}.jsonl`;

    fs.renameSync(logFile, target);
    const dir = path.dirname(logFile);
    const prefix = `${path.basename(base)}.`;
    const cutoff = new Date(Date.parse(`${day}T00:00:00Z`) - keepDays * 86_400e3).toISOString().slice(0, 10);

    for (const f of fs.readdirSync(dir)) {
      const m = f.startsWith(prefix) && f.match(/\.(\d{4}-\d{2}-\d{2})(?:\.\d+)?\.jsonl$/);

      if (m && m[1] < cutoff) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* 删不掉下次再删 */ } }
    }
  }

  function appendLog(row, nowHost) {
    try {
      const stamp = bjStamp(nowHost - skew());

      fs.mkdirSync(stateDir, { recursive: true });
      rotateIfNeeded(stamp.day);
      fs.appendFileSync(logFile, `${JSON.stringify({ at: new Date(nowHost).toISOString(), bj: `${stamp.day} ${stamp.hm}`, day: stamp.day, who, ...row })}\n`);
      sh.logDay = stamp.day;
    } catch (error) { onError(error); }
  }

  const bjText = (host) => { const s = bjStamp(host - skew());

 return `${s.day} ${s.hm}`; };

  // 2026-11-28 睡得舒不舒服（身体核心 + 睡在哪，一分钟读一次）：不舒服唤醒阈值往下压（最多压到四成五），累垮了往上抬一半
  let comfortCache = { at: 0, k: 1 };

  function comfortKNow() {
    if (Date.now() - comfortCache.at < 60e3) return comfortCache.k;

    let k = 1;

    try { const c = typeof getComfort === 'function' ? getComfort() : null; k = c ? (c.exhausted ? 1.5 : 1 - 0.55 * c.discomfort) : 1; } catch { k = 1; } // getComfort 调用方给（body-felt.js 的 sleepComfortOf）

    comfortCache = { at: Date.now(), k };

    return k;
  }

  function beginNight(onsetHost, nowHost) {
    const hi = hormoneInfo();
    const hd = hormones.DEFAULTS.sleepy;
    let p0;
    let source;

    if (hi) {
      // 激素的睡眠压力睡着后已经在回落（半衰期 asleepHalfLifeMin），入睡之后才看到的话倒推回去
      const elapsed = Math.max(0, (nowHost - onsetHost) / MIN);

      p0 = hd.base + (hi.p - hd.base) * 2 ** (elapsed / hd.asleepHalfLifeMin);
      source = 'hormone';
    } else if (sh.lastWakeHost && onsetHost > sh.lastWakeHost) {
      p0 = hd.base + hd.awakePerHour * ((onsetHost - sh.lastWakeHost) / HOUR);
      source = 'awake-hours';
    } else {
      p0 = 0.8;
      source = 'default';
    }

    const onsetMs = onsetHost - skew();
    const plan = planNight({ who, onsetMs, pressure0: clampTo(p0, 0.2, 1) });

    sh.night = {
      id: `${plan.date}@${bjText(onsetHost).slice(11)}`,
      onsetHost, onsetMs, pressure0: plan.pressure0, melatonin0: plan.melatonin0, source, seed: plan.seed, latency: plan.latency, segments: plan.segments,
      history: [], marks: [], counts: { n: 0, would: 0, actual: 0, known: 0, agree: 0 }, actualWakeAt: 0, actualBy: '',
    };
  }

  function endNight(nowHost) {
    const n = sh.night;

    if (!n) return;

    const tMin = Math.max(0, (nowHost - n.onsetHost) / MIN);
    const sum = summarizeNight(n.segments, tMin);
    const reason = n.actualWakeAt ? `called:${n.actualBy}` : 'self';
    const row = {
      k: 'night', night: n.id, onsetBj: bjText(n.onsetHost), endBj: bjText(nowHost), reason, sleptMin: r1(tMin), cycles: sum.cycles,
      totals: sum.totals, firstHalf: sum.firstHalf, secondHalf: sum.secondHalf, S0: n.pressure0, M0: n.melatonin0, source: n.source,
      stim: n.counts.n, would: n.counts.would, actual: n.counts.actual,
    };

    appendLog(row, nowHost);
    sh.lastNight = { ...row, onsetAt: n.onsetHost, endAt: nowHost };
    sh.stats.nights += 1;
    sh.lastWakeHost = nowHost;
    sh.night = null;
  }

  /** 把「睡没睡」对上：睡着就开一晚，醒了就收一晚。 */
  function sync(nowHost) {
    let asleepNow = false;

    try { asleepNow = isAsleep ? Boolean(isAsleep()) : false; } catch { asleepNow = false; }

    if (asleepNow) {
      let since = 0;

      try { since = Number(sleepSince ? sleepSince() : 0) || 0; } catch { since = 0; }

      if (!(since > 0 && since <= nowHost + MIN)) since = sh.night ? sh.night.onsetHost : nowHost;

      // 2026-11-03：被叫醒后几秒又倒头睡（入睡时刻离上一晚开头不到 2 分钟），这一晚还挂着「已经叫醒过」，之后谁叫都不算——姐姐 11-02 23:29 起就这样叫不醒。
      // 叫醒过的那一晚只要人又睡着了（这回入睡在叫醒之后，或叫醒 2 分钟了还睡着），一律收掉另开一晚。
      const n = sh.night;
      const resleptAfterWake = n?.actualWakeAt && (since >= n.actualWakeAt - 1000 || nowHost - n.actualWakeAt > 2 * MIN);

      if (n && (resleptAfterWake || Math.abs(n.onsetHost - since) > 2 * MIN)) endNight(nowHost); // 中途又睡了一次：上一晚收掉，另开一晚

      if (resleptAfterWake && since < n.actualWakeAt) since = nowHost;

      if (!sh.night) beginNight(since, nowHost);

      sh.awakeSeenAt = 0;
    } else if (sh.night) {
      // 2026-11-10：重启时「睡没睡」会闪一下，一晚被切成好几段（12 天记出 91 晚，还互相重叠）。真被叫醒的立刻收，其余连着醒够几分钟才算
      sh.awakeSeenAt ||= nowHost;

      if (sh.night.actualWakeAt || nowHost - sh.awakeSeenAt >= endGraceMs) { endNight(sh.awakeSeenAt); sh.awakeSeenAt = 0; }
    }

    return asleepNow;
  }

  function awakePressure(nowHost) {
    const hi = hormoneInfo();

    if (hi) return r3(clamp01(hi.p));

    if (!sh.lastWakeHost) return null;

    const hd = hormones.DEFAULTS.sleepy;

    return r3(clamp01(hd.base + hd.awakePerHour * Math.max(0, (nowHost - sh.lastWakeHost) / HOUR)));
  }

  function nowView(nowHost) {
    const real = nowHost - skew();
    const n = sh.night;
    const hi = hormoneInfo();

    if (!n) return { asleep: false, melatonin: r3(melatoninAt(real, who)), pressure: awakePressure(nowHost), hormonePressure: hi ? r3(hi.p) : null };

    const tMin = Math.max(0, (nowHost - n.onsetHost) / MIN);
    const at = stageAt(n.segments, tMin);
    const plan = { who, onsetMs: n.onsetMs, pressure0: n.pressure0, comfortK: comfortKNow() };
    const th = thresholdAt(at.stage, tMin, plan);
    const next = n.segments[at.idx + 1];

    return {
      asleep: true, stage: at.stage, label: STAGE_LABEL[at.stage], cycle: at.cycle, tMin: r1(tMin), stageMin: r1(tMin - at.start),
      nextChangeMin: r1(Math.max(0, at.end - tMin)), nextStage: next ? next[0] : '', thr: r3(th.thr), scale: r3(th.scale),
      melatonin: r3(th.M), pressure: r3(th.S), hormonePressure: hi ? r3(hi.p) : null, actualWoken: Boolean(n.actualWakeAt),
    };
  }

  function nightView(nowHost) {
    const n = sh.night;

    if (!n) return null;

    const tMin = Math.max(0, (nowHost - n.onsetHost) / MIN);
    const sum = summarizeNight(n.segments, Math.max(1, tMin));

    return {
      id: n.id, onsetAt: n.onsetHost, onsetBj: bjText(n.onsetHost), elapsedMin: r1(tMin), source: n.source, pressure0: n.pressure0, melatonin0: n.melatonin0,
      latency: n.latency, segments: n.segments, cycles: cycleTable(n.segments, Math.max(tMin, 1)), plannedCycles: cycleTable(n.segments),
      totals: sum.totals, firstHalf: sum.firstHalf, secondHalf: sum.secondHalf, marks: n.marks, counts: n.counts, actualWakeAt: n.actualWakeAt || 0, actualBy: n.actualBy,
    };
  }

  function statsView() {
    return Object.entries(sh.stats.bySrc).map(([src, s]) => ({ src, label: SOURCES[src]?.label || src, ...s, delayAvg: s.delayed ? r1(s.delaySum / s.delayed) : null }));
  }

  function save(nowHost) {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      writeJsonAtomic(stateFile, {
        v: 1, who, at: new Date(nowHost).toISOString(), enabled: on, now: nowView(nowHost), night: nightView(nowHost), lastNight: sh.lastNight,
        stats: { since: sh.stats.since, nights: sh.stats.nights, bySrc: statsView() }, recent: sh.recent, sh,
      });
    } catch (error) { onError(error); }
  }

  return {
    who,
    stateFile,
    logFile,
    get enabled() { return on; },
    setEnabled(v) { on = v !== false;

 return on; },
    /** 每分钟调一次：对上睡没睡、更新快照。绝不抛。 */
    tick(nowHost = clock()) {
      try {
        if (!on) return null;

        sync(nowHost);
        save(nowHost);

        return nowView(nowHost);
      } catch (error) { onError(error);

 return null; }
    },
    /**
     * 睡着时来了一条刺激（消息 / 拍一拍）：算「按睡眠阶段会不会醒」，跟实际有没有叫醒一起记日志。绝不抛，不改变任何行为。
     * input：classifySource 要的字段 + text（只过一遍字眼）+ names（她的名字们）+ actualWake（实际有没有叫醒；不知道就不给）。
     * 返回这一条的判断（给测试和调用方看；没睡着 / 关着返回 null）。
     */
    /**
     * 2026-11-02 转真：先问一句「这一条按睡眠阶段会不会把她叫醒」，不记账（记账还是走 stimulus，带上 actualWake）。
     * 返回 verdict（没睡着 / 关着 / 出错返回 null——调用方按「不叫醒」处理）。
     */
    judge(input = {}) {
      try {
        if (!on) return null;

        const nowHost = Number.isFinite(+input.now) && +input.now > 0 ? +input.now : clock();

        sync(nowHost);

        const n = sh.night;

        if (!n || n.actualWakeAt) return null;

        const tMin = Math.max(0, (nowHost - n.onsetHost) / MIN);
        const plan = { who, onsetMs: n.onsetMs, pressure0: n.pressure0, segments: n.segments, seed: n.seed, comfortK: comfortKNow() };

        return judgeStimulus({ plan, tMin, input, history: n.history, index: n.counts.n }).verdict;
      } catch (error) {
        try { onError?.(error); } catch { /* 不抛 */ }

        return null;
      }
    },
    stimulus(input = {}) {
      try {
        if (!on) return null;

        const nowHost = Number.isFinite(+input.now) && +input.now > 0 ? +input.now : clock();

        sync(nowHost);

        const n = sh.night;

        if (!n || n.actualWakeAt) return null;

        const tMin = Math.max(0, (nowHost - n.onsetHost) / MIN);
        const plan = { who, onsetMs: n.onsetMs, pressure0: n.pressure0, segments: n.segments, seed: n.seed, comfortK: comfortKNow() };
        const { verdict, entry } = judgeStimulus({ plan, tMin, input, history: n.history, index: n.counts.n });
        const actual = typeof input.actualWake === 'boolean' ? input.actualWake : null;
        const agree = actual === null ? null : actual === verdict.wake;
        const flags = Object.entries(verdict.flags).filter(([, v]) => v).map(([k]) => k);

        n.history = pruneHistory([...n.history, entry], tMin);
        n.counts.n += 1;

        if (verdict.wake) n.counts.would += 1;
        if (actual === true) n.counts.actual += 1;
        if (actual !== null) { n.counts.known += 1;

 if (agree) n.counts.agree += 1; }

        n.marks.push({ t: verdict.tMin, s: verdict.src, w: verdict.wake ? 1 : 0, a: markOf(actual) });

        if (n.marks.length > marksKeep) n.marks.splice(0, n.marks.length - marksKeep);

        if (actual === true) { n.actualWakeAt = nowHost; n.actualBy = verdict.src; }

        const st = sh.stats.bySrc[verdict.src] || (sh.stats.bySrc[verdict.src] = emptySrcStat());

        st.n += 1;

        if (verdict.wake) st.would += 1;
        if (actual === true) st.actual += 1;
        if (actual !== null) { st.known += 1;

 if (agree) st.agree += 1; }

        if (!verdict.wake && TRACKED.has(verdict.src)) {
          if (verdict.delayMin === null) st.delayNever += 1;
          else { st.delayed += 1; st.delaySum += verdict.delayMin; st.delayMax = Math.max(st.delayMax, verdict.delayMin); }
        }

        const hi = hormoneInfo();

        sh.recent.push({
          at: nowHost, src: verdict.src, stage: verdict.stage, tMin: verdict.tMin, s: verdict.s, A: verdict.A, thr: verdict.thr, would: verdict.wake, why: verdict.why,
          actual, delayMin: verdict.delayMin, flags,
        });

        if (sh.recent.length > recentKeep) sh.recent.splice(0, sh.recent.length - recentKeep);

        appendLog({
          k: 'stim', night: n.id, src: verdict.src, flags, s: verdict.s, A: verdict.A, stage: verdict.stage, cycle: verdict.cycle, t: verdict.tMin, thr: verdict.thr,
          S: verdict.S, M: verdict.M, hp: hi ? r3(hi.p) : null, would: verdict.wake, why: verdict.why, delay: verdict.delayMin,
          inertia: verdict.wakeState ? verdict.wakeState.inertia : null, recall: verdict.wakeState ? verdict.wakeState.recall : null,
          remembers: verdict.wakeState ? verdict.wakeState.remembers : null, actual, agree,
        }, nowHost);
        save(nowHost);

        return { ...verdict, actual, agree };
      } catch (error) { onError(error);

 return null; }
    },
    /** 现在的样子（给测试 / 状态面板）。 */
    snapshot(nowHost = clock()) {
      try { return { who, now: nowView(nowHost), night: nightView(nowHost), lastNight: sh.lastNight, stats: statsView(), recent: [...sh.recent] }; } catch (error) { onError(error);

 return null; }
    },
    /** 每分钟自己 tick；返回停止函数。定时器 unref，不拖住进程退出。 */
    start(intervalMs = 60e3) {
      const timer = setInterval(() => this.tick(), intervalMs);

      timer.unref?.();

      return () => clearInterval(timer);
    },
    save,
  };
}

/** 一行起起来（给桥接 / sister.mjs 用）：建好、先跑一拍、每分钟 tick，返回记录器（带 stop）。出任何错都吞掉，返回 null。 */
export function startSleepStages(opts = {}) {
  try {
    const shadow = createSleepShadow(opts);

    shadow.tick();
    shadow.stop = shadow.start(opts.intervalMs || 60e3);

    return shadow;
  } catch (error) {
    try { opts.onError?.(error); } catch { /* 不管 */ }

    return null;
  }
}

// ── 校准日用的汇总 ──────────────────────────────────────────────────────────

/**
 * 把日志行（k:'stim' / k:'night'）汇总成校准要看的指标（纯函数；scripts/sleep-stages-report.mjs 用）。
 * 返回 { stim, bySrc: { src: { n, wouldRate, actualRate, agreeRate, disagree } }, ownerPrivate: { n, delayed, delayedRate, delayMaxMin, delayAvgMin, never }, byStage, nights }。
 */
export function summarizeLog(rows) {
  const bySrc = {};
  const byStage = {};
  const nights = [];
  const delays = [];
  let stim = 0;
  let ownerN = 0;
  let ownerNever = 0;
  let ownerNotCall = 0; // 2026-11-20 老大：私聊里不是叫她的话（晚安之类）睡着时不叫醒，这样行。单独数，不算「叫不醒」

  for (const row of rows || []) {
    if (!row || typeof row !== 'object') continue;

    if (row.k === 'night') { nights.push(row); continue; }

    if (row.k !== 'stim') continue;

    stim += 1;

    const s = bySrc[row.src] || (bySrc[row.src] = { n: 0, would: 0, actual: 0, known: 0, agree: 0 });

    s.n += 1;

    if (row.would) s.would += 1;
    if (row.actual === true) s.actual += 1;
    if (row.actual === true || row.actual === false) { s.known += 1;

 if (row.agree) s.agree += 1; }

    const g = byStage[row.stage] || (byStage[row.stage] = { n: 0, would: 0 });

    g.n += 1;

    if (row.would) g.would += 1;

    if (row.src === 'owner_private') {
      ownerN += 1;

      if (!row.would && row.why === 'not-a-call') ownerNotCall += 1;
      else if (!row.would) {
        if (Number.isFinite(row.delay)) delays.push(row.delay);
        else ownerNever += 1;
      }
    }
  }

  const rate = (a, b) => (b > 0 ? r3(a / b) : null);

  for (const s of Object.values(bySrc)) {
    s.wouldRate = rate(s.would, s.n);
    s.actualRate = rate(s.actual, s.n);
    s.agreeRate = rate(s.agree, s.known);
    s.disagree = s.known - s.agree;
  }

  for (const g of Object.values(byStage)) g.wouldRate = rate(g.would, g.n);

  return {
    stim,
    bySrc,
    byStage,
    ownerPrivate: {
      n: ownerN, delayed: delays.length + ownerNever, delayedRate: rate(delays.length + ownerNever, ownerN),
      delayMaxMin: delays.length > 0 ? Math.max(...delays) : null, delayAvgMin: delays.length > 0 ? r1(delays.reduce((a, b) => a + b, 0) / delays.length) : null, never: ownerNever, notCall: ownerNotCall,
    },
    nights,
  };
}

// ── 神经通路图的数据表格式（候选，校准后再接进 nerves.js 的图；格式见 body-common.js 的 checkGraph）────────────
// 暂时没有注册到 bodyGraph / nerves，所以神经通路图和身体层的快照不受这个器官影响。
export const NODES = Object.freeze([
  { id: 'vlpo', name: '腹外侧视前核', part: '下丘脑腹外侧视前核 VLPO（睡眠开关）', kind: 'nucleus', module: 'sleep-stages' },
  { id: 'pineal', name: '松果体', part: '松果体（夜里分泌褪黑素）', kind: 'gland', module: 'sleep-stages' },
]);

export const EDGES = Object.freeze([
  { from: 'scn', to: 'pineal', delayMs: 60_000, sign: 'excite', weight: 0.7, signal: '生物钟：天黑了，该分泌褪黑素', note: '慢路（分钟级）' },
  { from: 'pineal', to: 'vlpo', delayMs: 60_000, sign: 'excite', weight: 0.4, signal: '褪黑素：帮睡眠开关翻到「睡」', note: '褪黑素低的时候（白天）入睡慢、深睡比例低' },
  { from: 'vlpo', to: 'brainstem', delayMs: 30, sign: 'inhibit', weight: 0.85, signal: '睡眠开关：压低觉醒系统', note: 'flip-flop：VLPO 和觉醒系统互相抑制，一翻就整个睡 / 整个醒' },
  { from: 'brainstem', to: 'vlpo', delayMs: 30, sign: 'inhibit', weight: 0.8, signal: '觉醒系统：压低睡眠开关', note: '叫醒 = 把觉醒系统推过阈值，阈值随阶段（N1 低 … N3 高）和睡眠压力变' },
]);

export const MODULATES = Object.freeze([
  { from: 'pineal', channel: 'melatonin', sign: 'excite', weight: 0.8, note: '褪黑素：入夜升、后半夜到顶、清晨降' },
]);
