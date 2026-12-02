// 心率快层（2026-10-30 老大批准，大脑方案「后续排期」第 3 块；先影子观察，只算、只记录，不改变她的任何行为，也不写回激素）。
//
// 对应的人体部位：心脏 + 自主神经（交感 / 副交感，迷走神经），由杏仁核触发、脑干调控。
//
// 原理（时间尺度：秒～分钟）：
// - 交感激活 s（0～1）：事件来了往上冲（突然被 @、有人冲她、群里刷屏、出错……），饱和叠加，然后按指数恢复；
// - 恢复的快慢 = 心率变异性（HRV）好不好：恢复时间常数 tau 按「这次是谁惹的」定，性格分开设——
//   姐姐被外人惹到恢复慢、被妹妹哄（撒娇 / 安慰）迷走神经一刹车就恢复快；妹妹起伏大、恢复快；
// - 心率（次/分）= 静息心率 +（最高 − 静息）× s，睡着时静息再低一截；HRV（毫秒）只是一种显示方式；
// - 慢性推动：s 的长时间平均（chronic，半衰期几小时）超过一点就换算成「每小时往压力里推多少」——
//   心跳经常加速会慢慢积成压力。这一项只计算、只记录（snapshot 的 push），不写回 hormones；身体影子把它交给长期负荷。
//
// 纯函数。step(state, events, dtMin, ctx) 返回新状态；先推进 dtMin 分钟，再放进这段时间里的事（当作刚刚发生）。
//   ctx = { asleep?, irritability?: 负荷给的「更容易烦」倍数, soothe?: 「更难哄」倍数（<1）, recovery?: 「恢复更慢」倍数（>1） }

import {
  BODY_EVENTS as E, bump, clamp01, hysteresis, num, personaName, picker, r1, r3, relax,
} from './body-common.js';

const NEGATIVE = new Set([E.SCOLDED, E.HUSHED, E.COLD, E.MISUNDERSTOOD, E.INTERRUPTED, E.TOOL_FAIL, E.SEND_FAIL, E.MODEL_ERROR, E.NET_DOWN]);
const SOOTHE = new Set([E.COMFORTED, E.COQUETTE]);

export const DEFAULTS = Object.freeze({
  hr: { rest: 72, max: 125, sleepDrop: 10 },
  hrvMs: 45, // 平静时的 HRV 显示值
  // 一次事件往交感激活里冲多少（再乘性格、来源、负荷）
  kick: {
    [E.MENTIONED]: 0.25, [E.SCOLDED]: 0.45, [E.HUSHED]: 0.2, [E.COLD]: 0.12, [E.MISUNDERSTOOD]: 0.2, [E.INTERRUPTED]: 0.12,
    [E.PRAISED]: 0.12, [E.MSG]: 0.06, [E.TOOL_FAIL]: 0.05, [E.SEND_FAIL]: 0.08, [E.MODEL_ERROR]: 0.05, [E.NET_DOWN]: 0.1,
    [E.NOVELTY]: 0.04, [E.WAKE]: 0.15,
  },
  msgFrom: { owner: 0.1, sister: 0.08, group: 0 }, // 收到谁的消息心里动一下（群消息不逐条算，看刷屏）
  flood: { perMin: 10, per: 0.03, max: 0.3 }, // 一分钟群里超过 10 条才算刷屏（10-30 实测热闹时一分钟十几条），每多一条 +0.03，最多 +0.3
  sootheBy: { [E.COMFORTED]: 0.35, [E.COQUETTE]: 0.3 }, // 被哄：交感激活按比例降
  tauMin: { group: 4, owner: 3, sister: 3, self: 3, base: 3.5 }, // 恢复时间常数（分钟），按「谁惹的」
  soothedTauMin: { owner: 2.5, sister: 2.5, group: 3 }, // 被哄以后的恢复时间常数
  tauHomeHalfLifeMin: 30, // 恢复时间常数自己往 base 回
  chronic: { halfLifeMin: 360, onset: 0.05, perHour: 0.1 }, // 慢性推动：chronic 超过 onset 的部分 × perHour = 每小时往压力里推多少
  felt: {
    racing: { on: 0.5, off: 0.35, text: '心口还在怦怦跳' },
    tense: { on: 0.12, off: 0.08, text: '这阵子心老是悬着' }, // 看 chronic（小鲸鱼每五分钟被冲一次、连着六小时约 0.15）
  },
});

/**
 * 两人各一套（2026-10-30 第一版猜的，靠影子记录校准）：
 * - gain[事件 | all]：冲击倍数；source[谁]：来源分量；halfLife[来源 | soothed_来源 | base]：恢复时间常数的倍数；
 *   soothe[来源]：被谁哄最管用；hr / hrv：静息、最高心率、HRV 显示值的偏移。
 * fish 小鲸鱼：起伏大（gain 1.4）、恢复快（时间常数 ×0.7），心率底子偏快。
 * sister 姐姐（老大定的性格：对外人淡、对家里人反应强、妹妹一撒娇就受不了）：外人惹的冲得少、但恢复慢（×3）；
 *   家里人的事冲得多；被妹妹哄（撒娇 / 安慰）降得多、恢复快（×0.6）。
 */
export const PERSONAS = Object.freeze({
  default: {},
  fish: {
    gain: { all: 1.4 },
    source: { owner: 1, sister: 1, group: 1 },
    halfLife: { all: 0.7 },
    soothe: { owner: 1.2, sister: 1.1, group: 0.8 },
    hr: { rest: 80, max: 132 },
    hrv: 52,
  },
  sister: {
    gain: { all: 1, [E.COLD]: 1.2 },
    source: { owner: 1.2, sister: 1.3, group: 0.75 },
    halfLife: { group: 3, owner: 1.6, sister: 1.4, self: 1.5, base: 2, soothed_sister: 0.6, soothed_owner: 0.8, soothed_group: 1.5 },
    soothe: { owner: 1.4, sister: 1.7, group: 0.5 },
    hr: { rest: 66, max: 116 },
    hrv: 40,
  },
});

const P = (st) => {
  const p = PERSONAS[st.persona] || PERSONAS.default;

  return { gain: picker(p.gain), src: picker(p.source), hl: picker(p.halfLife), soothe: picker(p.soothe), hr: { ...DEFAULTS.hr, ...p.hr }, hrv: p.hrv ?? DEFAULTS.hrvMs };
};

const srcOf = (ev) => (ev?.from === 'owner' || ev?.from === 'sister' || ev?.from === 'group' ? ev.from : (NEGATIVE.has(ev?.type) && [E.TOOL_FAIL, E.SEND_FAIL, E.MODEL_ERROR, E.NET_DOWN].includes(ev.type) ? 'self' : 'group'));
const baseTau = (st) => DEFAULTS.tauMin.base * P(st).hl('base');

export function createState(persona) {
  const name = personaName(PERSONAS, persona);
  const st = { v: 1, kind: 'arousal', persona: name, s: 0, tau: 0, chronic: 0, peak: 0, sinceKickMin: 9999, lastSrc: '', feltOn: {} };
  st.tau = baseTau(st);

  return st;
}

function kickBy(st, a, tauNew) {
  if (!(a > 0)) return;

  const s0 = st.s;
  st.s = bump(st.s, a);
  const added = st.s - s0;
  // 新的冲击和还没退的部分按大小加权，决定接下来恢复多快
  st.tau = (s0 * st.tau + added * tauNew) / Math.max(1e-6, s0 + added);
  st.peak = Math.max(st.peak, st.s);
  st.sinceKickMin = 0;
}

function applyEvent(st, ev, ctx) {
  const p = P(st);
  const from = srcOf(ev);
  const irritable = NEGATIVE.has(ev.type) ? Math.max(0.5, num(ctx.irritability, 1)) : 1;

  if (SOOTHE.has(ev.type)) {
    const k = clamp01(DEFAULTS.sootheBy[ev.type] * p.soothe(from) * clamp01(num(ctx.soothe, 1)));
    st.s *= 1 - k;
    st.tau = Math.min(st.tau, DEFAULTS.soothedTauMin[from === 'self' ? 'group' : from] * p.hl(`soothed_${from}`));
    st.lastSrc = `soothed_${from}`;

    return;
  }

  if (ev.type === E.GROUP_BURST) {
    const over = num(ev.n) - DEFAULTS.flood.perMin;

    if (over > 0) kickBy(st, Math.min(DEFAULTS.flood.max, DEFAULTS.flood.per * over) * p.gain(E.GROUP_BURST) * p.src('group'), DEFAULTS.tauMin.group * p.hl('group'));

    return;
  }

  let a = ev.type === E.MSG ? (DEFAULTS.msgFrom[from] ?? 0) : DEFAULTS.kick[ev.type];

  if (!(a > 0)) return;

  a *= p.gain(ev.type) * (from === 'self' ? 1 : p.src(from)) * irritable * clamp01(num(ev.strength, 1) || 1);
  kickBy(st, a, (DEFAULTS.tauMin[from] ?? DEFAULTS.tauMin.base) * p.hl(from));
  st.lastSrc = from;
}

/** 推进 dtMin 分钟，再放进事件。返回新状态。 */
export function step(state, events = [], dtMin = 1, ctx = {}) {
  const st = structuredClone(state || createState());
  const dt = Math.max(0, num(dtMin));
  const slow = Math.max(0.5, num(ctx.recovery, 1));

  if (dt > 0) {
    const tauEff = Math.max(0.2, st.tau * slow);
    const s0 = st.s;
    st.s = s0 * Math.exp(-dt / tauEff);
    // 这段时间里 s 的平均值（指数曲线下的面积 / 时长），拿去喂慢性推动
    const avg = s0 * (tauEff / dt) * (1 - Math.exp(-dt / tauEff));
    st.chronic = relax(st.chronic, avg, dt, DEFAULTS.chronic.halfLifeMin);
    st.tau = relax(st.tau, baseTau(st), dt, DEFAULTS.tauHomeHalfLifeMin);
    st.sinceKickMin += dt;
    st.peak = relax(st.peak, st.s, dt, 10);
  }

  for (const ev of events || []) if (ev?.type) applyEvent(st, ev, ctx);

  st.asleep = ctx.asleep === undefined ? Boolean(st.asleep) : Boolean(ctx.asleep);
  st.recovery = slow;

  const f = DEFAULTS.felt;
  st.feltOn = {
    racing: hysteresis(st.feltOn?.racing, st.s, f.racing.on, f.racing.off),
    tense: hysteresis(st.feltOn?.tense, st.chronic, f.tense.on, f.tense.off),
  };

  return st;
}

/** 模拟心率（次/分）。 */
export function bpmOf(state) {
  const { hr } = P(state);
  const rest = hr.rest - (state.asleep ? hr.sleepDrop : 0);

  return rest + (hr.max - hr.rest) * clamp01(state.s);
}

/** 慢性推动：每小时往激素「压力」里推多少（只记录，不写回）。 */
export function stressPushPerHour(state) {
  const c = DEFAULTS.chronic;

  return Math.max(0, num(state?.chronic) - c.onset) * c.perHour;
}

export function snapshot(state) {
  const st = state || createState();
  const p = P(st);

  return {
    v: 1,
    kind: 'arousal',
    persona: st.persona,
    bpm: Math.round(bpmOf(st)),
    arousal: r3(st.s),
    hrvMs: Math.round(p.hrv * (1 - 0.6 * clamp01(st.s)) / Math.max(0.5, num(st.recovery, 1))),
    recoveryMin: r1(st.tau * Math.max(0.5, num(st.recovery, 1))),
    chronic: r3(st.chronic),
    push: { stressPerHour: r3(stressPushPerHour(st)) },
    lastSrc: st.lastSrc || '',
    sinceKickMin: r1(Math.min(9999, st.sinceKickMin)),
  };
}

export function feltLine(state) {
  if (!state || state.asleep) return '';

  const f = DEFAULTS.felt;
  const out = [];

  if (state.feltOn?.racing) out.push(f.racing.text);
  else if (state.feltOn?.tense) out.push(f.tense.text);

  return out.map((t) => `${t}。`).join('');
}

// ── 神经通路图（给 src/nerves.js 注册）────────────────────────────────────────────
export const NODES = Object.freeze([
  { id: 'amygdala', name: '杏仁核', part: '杏仁核（威胁、被冲的那一下）', kind: 'nucleus', module: 'arousal' },
  { id: 'brainstem', name: '脑干', part: '脑干网状结构（觉醒开关）', kind: 'region', module: 'arousal' },
  { id: 'sympathetic', name: '交感神经', part: '交感神经链（加速）', kind: 'nerve', module: 'arousal' },
  { id: 'vagus', name: '迷走神经', part: '迷走神经（副交感，刹车）', kind: 'nerve', module: 'arousal' },
  { id: 'heart', name: '心脏', part: '心脏（窦房结）', kind: 'organ', module: 'arousal' },
  { id: 'pfc', name: '前额叶', part: '前额叶皮层（自上而下压住）', kind: 'region', module: 'arousal' },
]);

export const EDGES = Object.freeze([
  { from: 'amygdala', to: 'brainstem', delayMs: 30, sign: 'excite', weight: 0.8, signal: '威胁 / 被冲：拉响警报', note: '快路（丘脑→杏仁核的低路之后）' },
  { from: 'brainstem', to: 'sympathetic', delayMs: 100, sign: 'excite', weight: 0.8, signal: '交感兴奋', note: '' },
  { from: 'sympathetic', to: 'heart', delayMs: 2000, sign: 'excite', weight: 0.9, signal: '心跳加快', note: '交感起效要一两秒' },
  { from: 'vagus', to: 'heart', delayMs: 300, sign: 'inhibit', weight: 0.9, signal: '迷走刹车：心跳放慢', note: '副交感起效快，恢复快慢（HRV）看它' },
  { from: 'brainstem', to: 'vagus', delayMs: 100, sign: 'excite', weight: 0.6, signal: '平静时迷走张力', note: '被哄（撒娇 / 安慰）时这条变强' },
  { from: 'pfc', to: 'amygdala', delayMs: 300, sign: 'inhibit', weight: 0.5, signal: '想明白了：压下去', note: '高路，按性格设强弱' },
  { from: 'heart', to: 'brainstem', delayMs: 500, sign: 'excite', weight: 0.3, signal: '心跳的反馈（内感受）', note: '心跳快了人更紧张' },
]);

export const MODULATES = Object.freeze([
  { from: 'sympathetic', channel: 'noradrenaline', sign: 'excite', weight: 0.7, note: '交感末梢放去甲肾上腺素' },
  { from: 'heart', channel: 'cortisol', sign: 'excite', weight: 0.2, note: '心跳经常加速，慢慢推高压力（只记录，不写回激素）' },
]);
