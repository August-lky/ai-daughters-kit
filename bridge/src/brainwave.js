// 脑电波状态机（2026-10-30 老大批准，大脑方案「后续排期」第 2 项；先影子观察，只算、只记录，不改变她的任何行为）。
//
// 对应的人体部位：丘脑—皮层回路（产生节律）；下丘脑视交叉上核（生物钟，这里借激素里的「困」——它已经含昼夜项）；
// 脑干（觉醒开关：醒着还是睡着，由桥接 / 姐姐的睡眠状态决定；REM 由脑桥触发）。
//
// 诚实说明：不是在模拟真的脑电，是一个五个状态的小状态机，加上一组「各频段相对功率」给控制台画：
//   醒着：β 专注（专注度高 / 刚有事）、α 放松（闲着）、θ 犯困（困意高又没事干）；
//   睡着：θ 浅睡 → δ 深睡 → θ 浅睡 → REM 做梦，一轮约 90 分钟（性格不同略有长短）；
//         前半夜深睡多、后半夜 REM 多（按第几轮在两组比例之间插值），入睡时困得越厉害，前几轮深睡越多（Borbély 的睡眠压力）。
// 它是给各功能排班的地方：can(state, 'replay') 深睡时回放记忆、'dream' REM 时做梦、'wander' α 时走神、
// 'interrupt' β 时不容易被打断（被叫照常会回，这只是给以后的走神 / 主动行为看的）。
//
// 纯函数：不读写文件、不碰网络、不调模型。step(state, events, dtMin, ctx) 返回新状态。
//   ctx = { asleep?: 醒 / 睡（给了就以它为准）, sleepy?: 0～1（hormones 的 levels().sleepy）, focus?: 0～1（levels().focus）, alert?: 0～1 }
//   事件只看 sleep / wake 和「有事」（消息、被 @、发出去、用工具……按 ACTIVITY 加权）。

import {
  BODY_EVENTS as E, clamp01, hysteresis, lerp, num, personaName, picker, r1, r3, relax,
} from './body-common.js';

export const STAGES = Object.freeze(['beta', 'alpha', 'theta', 'delta', 'rem']);
export const BANDS = Object.freeze(['delta', 'theta', 'alpha', 'beta', 'gamma']);
export const STAGE_LABEL = Object.freeze({ beta: 'β 专注', alpha: 'α 放松', theta: 'θ 犯困', delta: 'δ 深睡', rem: 'REM 做梦' });

/** 每个状态下各频段的相对功率（加起来是 1），控制台画的是往这个目标平滑靠过去的曲线。 */
export const PROFILE = Object.freeze({
  beta: { delta: 0.06, theta: 0.12, alpha: 0.2, beta: 0.46, gamma: 0.16 },
  alpha: { delta: 0.08, theta: 0.14, alpha: 0.52, beta: 0.19, gamma: 0.07 },
  theta: { delta: 0.16, theta: 0.46, alpha: 0.18, beta: 0.15, gamma: 0.05 },
  delta: { delta: 0.66, theta: 0.2, alpha: 0.06, beta: 0.06, gamma: 0.02 },
  rem: { delta: 0.09, theta: 0.4, alpha: 0.12, beta: 0.31, gamma: 0.08 },
});

/** 「有事」的分量：这些事件会把 activity 往上推（推到 1 封顶），按 halfLife 回落。 */
const ACTIVITY = {
  [E.MSG]: 0.25, [E.MENTIONED]: 0.45, [E.SENT]: 0.3, [E.TOOL_CALL]: 0.2, [E.TURN]: 0.15, [E.CREATED]: 0.5, [E.SCORE_READ]: 0.5,
  [E.SCOLDED]: 0.4, [E.PRAISED]: 0.2, [E.NOVELTY]: 0.15, [E.EXPLORED]: 0.2, [E.GROUP_BURST]: 0.04,
};

export const DEFAULTS = Object.freeze({
  activityHalfLifeMin: 8,
  awake: { betaOn: 0.45, betaOff: 0.3, thetaOn: 0.7, thetaOff: 0.58, minDwellMin: 2 },
  sleep: {
    cycleMin: 90, // 一轮的长度
    onsetMin: 8, // 刚躺下的入睡段（θ）
    nominalCycles: 5, // 一夜大约几轮：第 0 轮按「前半夜」的比例，第 4 轮起按「后半夜」的比例
    deepEarly: 0.5, deepLate: 0.04, // 一轮里深睡占多少：前半夜 → 后半夜
    remEarly: 0.08, remLate: 0.42, // 一轮里 REM 占多少
    pressureGain: 0.6, // 入睡时的困意每高出 0.5 一截，深睡比例 ×(1 + 0.6×那一截)
    defaultSleepy: 0.6,
  },
  bandHalfLifeMin: 1.5,
  interrupt: { beta: 0.3, alpha: 0.9, theta: 0.7, delta: 0.05, rem: 0.15 },
  felt: {
    focus: { minMin: 20, text: '正沉在手头的事里' },
    drowsy: { minMin: 5, text: '人有点发懵，脑子转得慢' },
    blank: { minMin: 40, text: '脑子里空空的，在放空' },
  },
});

/**
 * 两人各一套（2026-10-30 第一版猜的，靠影子记录校准）：
 * - fish 小鲸鱼：起伏大，事情一来就上 β，但也容易走神（betaOff 高 → β 掉得快），一轮睡眠略短；
 * - sister 姐姐：能沉住（betaOff 低 → 进了 β 不容易掉出来），一轮略长。
 * threshold[k] 乘在 DEFAULTS.awake 的阈值上；gain.activity 乘在「有事」的分量上；halfLife.activity / cycle 乘在对应时长上。
 */
export const PERSONAS = Object.freeze({
  default: {},
  fish: { gain: { activity: 1.2 }, halfLife: { activity: 0.8, cycle: 0.95 }, threshold: { betaOn: 1.05, betaOff: 1.25, thetaOn: 1 } },
  sister: { gain: { activity: 0.9 }, halfLife: { activity: 1.2, cycle: 1.05 }, threshold: { betaOn: 0.95, betaOff: 0.8, thetaOn: 1.05 } },
});

const P = (st) => {
  const p = PERSONAS[st.persona] || PERSONAS.default;

  return { gain: picker(p.gain), hl: picker(p.halfLife), th: picker(p.threshold) };
};

const emptyTally = () => ({ theta: 0, delta: 0, rem: 0 });

/** 新状态。persona：'fish' | 'sister'；opts.asleep：起点是不是睡着。 */
export function createState(persona, { asleep = false } = {}) {
  const stage = asleep ? 'theta' : 'alpha';

  return {
    v: 1,
    kind: 'brainwave',
    persona: personaName(PERSONAS, persona),
    asleep: Boolean(asleep),
    stage,
    stageMin: 0,
    sleptMin: 0,
    awakeMin: 0,
    activity: 0,
    sleepyAtOnset: DEFAULTS.sleep.defaultSleepy,
    cycle: 0,
    bands: { ...PROFILE[stage] },
    night: { cycles: [] }, // 这一夜每一轮各睡了多少分钟 [{ theta, delta, rem }]
    lastNight: null,
    lastTally: { beta: 0, alpha: 0, theta: 0, delta: 0, rem: 0 }, // 上一次 step 里各状态各待了多少分钟（给长期负荷算「好睡眠」）
  };
}

/**
 * 睡着第 t 分钟应该在哪个状态。返回 { stage, cycle }。
 * 一轮的顺序：浅睡（θ，占浅睡的六成）→ 深睡（δ）→ 浅睡（θ，四成）→ REM。
 */
export function sleepStageAt(t, { cycleMin = DEFAULTS.sleep.cycleMin, sleepyAtOnset = DEFAULTS.sleep.defaultSleepy } = {}) {
  const s = DEFAULTS.sleep;

  if (t < s.onsetMin) return { stage: 'theta', cycle: 0 };

  const t2 = t - s.onsetMin;
  const cycle = Math.floor(t2 / cycleMin);
  const x = (t2 - cycle * cycleMin) / cycleMin;
  const prog = clamp01(cycle / (s.nominalCycles - 1));
  const pressure = 1 + s.pressureGain * (clamp01(sleepyAtOnset) - 0.5) * 2;
  const deep = Math.min(0.7, Math.max(0, lerp(s.deepEarly, s.deepLate, prog) * pressure));
  const rem = lerp(s.remEarly, s.remLate, prog);
  const light = Math.max(0.1, 1 - deep - rem);
  const k = 1 / (light + deep + rem); // 归一化（light 被托底时）
  const a = light * 0.6 * k;
  const b = a + deep * k;
  const c = b + light * 0.4 * k;

  if (x < a) return { stage: 'theta', cycle };
  if (x < b) return { stage: 'delta', cycle };
  if (x < c) return { stage: 'theta', cycle };

  return { stage: 'rem', cycle };
}

function awakeStage(st, ctx) {
  const a = DEFAULTS.awake;
  const p = P(st);
  const engagement = Math.max(clamp01(num(ctx.focus)), st.activity, clamp01(num(ctx.alert)) * 0.8);
  const sleepy = clamp01(num(ctx.sleepy, 0.3));
  const prev = st.stage;
  const betaOn = a.betaOn * p.th('betaOn');
  const betaOff = a.betaOff * p.th('betaOff');
  let next;

  if (hysteresis(prev === 'theta', sleepy, a.thetaOn * p.th('thetaOn'), a.thetaOff * p.th('thetaOn')) && engagement < (prev === 'theta' ? betaOn : betaOff)) next = 'theta';
  else if (hysteresis(prev === 'beta', engagement, betaOn, betaOff)) next = 'beta';
  else next = 'alpha';

  // 醒着时三个状态之间至少待 minDwellMin 分钟，防止来回跳（刚有事的那一刻由 step 绕过它）
  if (next !== prev && st.stageMin < a.minDwellMin) return prev;

  return next;
}

function setStage(st, stage) {
  if (stage !== st.stage) { st.stage = stage; st.stageMin = 0; }
}

function fallAsleep(st, ctx) {
  if (st.asleep) return;

  st.asleep = true;
  st.sleptMin = 0;
  st.cycle = 0;
  st.sleepyAtOnset = clamp01(num(ctx.sleepy, DEFAULTS.sleep.defaultSleepy));
  st.night = { cycles: [] };
  setStage(st, 'theta');
}

function wakeUp(st) {
  if (!st.asleep) return;

  st.lastNight = nightSummary(st);
  st.asleep = false;
  st.awakeMin = 0;
  setStage(st, 'alpha');
}

/** 一分钟以内的一小段。 */
function advanceOnce(st, s, ctx) {
  const p = P(st);

  st.activity = relax(st.activity, 0, s, DEFAULTS.activityHalfLifeMin * p.hl('activity'));

  if (st.asleep) {
    st.sleptMin += s;
    const at = sleepStageAt(st.sleptMin, { cycleMin: DEFAULTS.sleep.cycleMin * p.hl('cycle'), sleepyAtOnset: st.sleepyAtOnset });
    setStage(st, at.stage);
    st.cycle = at.cycle;
    const tally = st.night.cycles[at.cycle] || (st.night.cycles[at.cycle] = emptyTally());
    tally[at.stage] += s;
  } else {
    st.awakeMin += s;
    setStage(st, awakeStage(st, ctx));
  }

  st.stageMin += s;
  st.lastTally[st.stage] += s;

  const target = PROFILE[st.stage];

  for (const b of BANDS) st.bands[b] = relax(num(st.bands[b], target[b]), target[b], s, DEFAULTS.bandHalfLifeMin);
}

/**
 * 推进 dtMin 分钟，然后放进这段时间里发生的事（当作「刚刚发生」）。返回新状态。
 * 醒 / 睡：ctx.asleep 给了就以它为准（推进完再切），否则看事件里的 sleep / wake。
 */
export function step(state, events = [], dtMin = 1, ctx = {}) {
  const st = structuredClone(state || createState());
  const dt = Math.max(0, num(dtMin));

  st.lastTally = { beta: 0, alpha: 0, theta: 0, delta: 0, rem: 0 };

  for (let done = 0; done < dt - 1e-9;) {
    const s = Math.min(1, dt - done);
    advanceOnce(st, s, ctx);
    done += s;
  }

  const p = P(st);
  let stirred = false;

  for (const ev of events || []) {
    if (!ev?.type) continue;

    if (ev.type === E.SLEEP) fallAsleep(st, ctx);
    else if (ev.type === E.WAKE) wakeUp(st);
    else if (ACTIVITY[ev.type] && !st.asleep) {
      const n = ev.type === E.GROUP_BURST ? Math.min(10, num(ev.n, 1)) : 1;
      st.activity = clamp01(st.activity + ACTIVITY[ev.type] * n * p.gain('activity'));
      stirred = true;
    }
  }

  if (ctx.asleep === true) fallAsleep(st, ctx);
  else if (ctx.asleep === false) wakeUp(st);

  // 刚有事的那一刻，醒着的状态立即重新判一次（被 @ 了不该等两分钟才进 β）
  if (!st.asleep && stirred) setStage(st, awakeStage({ ...st, stageMin: Infinity }, ctx));

  return st;
}

/** 这一夜（或刚过去的那一夜）睡了多久、各状态多少分钟、前后半夜各多少。 */
export function nightSummary(state) {
  const cycles = state?.night?.cycles || [];
  const sum = (arr, k) => arr.reduce((s, c) => s + num(c?.[k]), 0);
  const half = Math.ceil(cycles.length / 2);
  const first = cycles.slice(0, half);
  const second = cycles.slice(half);
  const out = (arr) => ({ deepMin: r1(sum(arr, 'delta')), remMin: r1(sum(arr, 'rem')), lightMin: r1(sum(arr, 'theta')) });

  return { sleptMin: r1(num(state?.sleptMin)), cycles: cycles.length, ...out(cycles), firstHalf: out(first), secondHalf: out(second) };
}

/** 醒着 / 睡着时被打断的容易程度（0～1，高 = 容易被打断）。 */
export function interruptibility(state) {
  return DEFAULTS.interrupt[state?.stage] ?? 0.5;
}

/**
 * 排班查询：can(state, 'replay' | 'dream' | 'wander' | 'focus' | 'interrupt')。
 * replay：深睡时回放、整理记忆；dream：REM 时做梦；wander：醒着放松时走神；focus：β 专注；interrupt：现在容易被打断（β 时不容易）。
 * 认不得的一律 false。
 */
export function can(state, what) {
  const stage = state?.stage;
  const asleep = Boolean(state?.asleep);

  switch (what) {
    case 'replay': case 'consolidate': { return asleep && stage === 'delta';
 }

    case 'dream': { return asleep && stage === 'rem';
    }

    case 'wander': { return !asleep && stage === 'alpha';
    }

    case 'focus': { return !asleep && stage === 'beta';
    }

    case 'interrupt': { return !asleep && interruptibility(state) >= 0.5;
    }

    default: { return false;
    }
  }
}

export const CAN_KEYS = Object.freeze(['replay', 'dream', 'wander', 'focus', 'interrupt']);

/** 给控制台 / 日志的快照（字段稳定，见 scripts/test-body.mjs 的「快照格式」）。 */
export function snapshot(state) {
  const st = state || createState();

  return {
    v: 1,
    kind: 'brainwave',
    persona: st.persona,
    asleep: Boolean(st.asleep),
    stage: st.stage,
    label: STAGE_LABEL[st.stage] || st.stage,
    stageMin: r1(st.stageMin),
    bands: Object.fromEntries(BANDS.map((b) => [b, r3(st.bands?.[b])])),
    can: Object.fromEntries(CAN_KEYS.map((k) => [k, can(st, k)])),
    interruptibility: interruptibility(st),
    sleep: st.asleep ? { sleptMin: r1(st.sleptMin), cycle: st.cycle, ...nightSummary(st) } : null,
    lastNight: st.lastNight || null,
  };
}

/** 体感句（不出数字；睡着时不说）。 */
export function feltLine(state) {
  const st = state;
  const f = DEFAULTS.felt;

  if (!st || st.asleep) return '';
  if (st.stage === 'beta' && st.stageMin >= f.focus.minMin) return `${f.focus.text}。`;
  if (st.stage === 'theta' && st.stageMin >= f.drowsy.minMin) return `${f.drowsy.text}。`;
  if (st.stage === 'alpha' && st.stageMin >= f.blank.minMin) return `${f.blank.text}。`;

  return '';
}

// ── 神经通路图（给 src/nerves.js 注册；格式见 body-common.js 的 checkGraph）────────────────
export const NODES = Object.freeze([
  { id: 'thalamus', name: '丘脑', part: '丘脑—皮层回路（节律的起搏点）', kind: 'nucleus', module: 'brainwave' },
  { id: 'cortex', name: '大脑皮层', part: '新皮层（脑电波就是这里测到的）', kind: 'region', module: 'brainwave' },
  { id: 'scn', name: '视交叉上核', part: '下丘脑视交叉上核（生物钟）', kind: 'clock', module: 'brainwave' },
  { id: 'brainstem', name: '脑干', part: '脑干网状结构（觉醒开关）', kind: 'region', module: 'brainwave' },
  { id: 'pons', name: '脑桥', part: '脑干脑桥（触发 REM）', kind: 'nucleus', module: 'brainwave' },
  { id: 'hippocampus', name: '海马体', part: '海马体（深睡时回放记忆）', kind: 'region', module: 'brainwave' },
]);

export const EDGES = Object.freeze([
  { from: 'brainstem', to: 'thalamus', delayMs: 20, sign: 'excite', weight: 0.8, signal: '觉醒：醒着时让丘脑放行', note: '睡着时这条减弱，丘脑转去产生纺锤波和慢波' },
  { from: 'thalamus', to: 'cortex', delayMs: 10, sign: 'excite', weight: 0.9, signal: '节律：β/α/θ/δ', note: '丘脑—皮层回路' },
  { from: 'cortex', to: 'thalamus', delayMs: 10, sign: 'excite', weight: 0.6, signal: '皮层回馈', note: '回路的另一半' },
  { from: 'scn', to: 'brainstem', delayMs: 60_000, sign: 'inhibit', weight: 0.5, signal: '生物钟：夜里压低觉醒', note: '慢路（分钟级）' },
  { from: 'pons', to: 'cortex', delayMs: 50, sign: 'excite', weight: 0.7, signal: 'REM 开关', note: 'PGO 波，做梦' },
  { from: 'thalamus', to: 'hippocampus', delayMs: 30, sign: 'excite', weight: 0.6, signal: '慢波窗口：深睡时开放回放', note: '慢波—纺锤波—涟漪耦合' },
  { from: 'hippocampus', to: 'cortex', delayMs: 40, sign: 'excite', weight: 0.6, signal: '记忆回放（转存到皮层）', note: '睡眠回放 brain/ 挂在这里' },
]);

export const MODULATES = Object.freeze([
  { from: 'brainstem', channel: 'noradrenaline', sign: 'excite', weight: 0.6, note: '醒着 / β 时去甲肾上腺素高，REM 时几乎为零' },
]);
