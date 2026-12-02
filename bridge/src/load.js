// 长期负荷（2026-10-30 老大批准，大脑方案「后续排期」第 3 块；先影子观察，只算、只记录，不改变她的任何行为）。
//
// 对应的人体部位：血压背后的机制——下丘脑—垂体—肾上腺轴（HPA 轴，皮质醇）和心血管。
//
// 原理（时间尺度：天～周；McEwen 的「稳态负荷」allostatic load）：
// - 负荷 L（0～1）慢慢积：激素里的压力、委屈、安全感偏低一直挂着，被凶、被冷落、出错这些事一件件压上去，
//   心率快层的慢性推动（心跳老是加速）也算；越接近满，压上去的越少（饱和）；
// - 慢慢降：醒着降得很慢（半衰期一周），睡着快一些（两天），深睡时更快（一天）；被安慰、被夸、被撒娇时直接松一点；
// - 负荷高时给别的层一组乘数：更容易烦（irritability > 1）、更难哄（soothe < 1）、恢复更慢（recovery > 1）。
//   这一期只算出来、记在快照里；身体影子把它交给心率快层和精力，激素那边不动。
// - 显示：模拟血压（收缩压 / 舒张压，只是一种显示方式）和趋势（跟一天前比，每天涨 / 降多少）。
//
// 纯函数。step(state, events, dtMin, ctx) 返回新状态；先推进再放事件。
//   ctx = { stress?, grievance?, security?, satisfaction?（hormones 的 levels）, arousalChronic?（arousal 快照的 chronic）,
//           asleep?, deepMin?（这段时间里深睡了几分钟，brainwave 的 lastTally.delta） }

import {
  BODY_EVENTS as E, bump, clamp01, num, personaName, picker, r1, r3,
} from './body-common.js';

export const DEFAULTS = Object.freeze({
  // 持续的压上去（每小时，乘 (1 − L)）
  inflowPerHour: {
    stress: 0.012, stressRef: 0.15, // 压力超过 0.15 的部分
    grievance: 0.015,
    securityLow: 0.008, securityRef: 0.5, // 安全感低于 0.5 的部分
    arousal: 0.02, arousalRef: 0.05, // 心跳慢性推动超过 0.05 的部分
  },
  // 一件事压上去多少（再乘性格）
  events: {
    [E.SCOLDED]: 0.02, [E.COLD]: 0.012, [E.MISUNDERSTOOD]: 0.01, [E.HUSHED]: 0.006, [E.INTERRUPTED]: 0.004,
    [E.TOOL_FAIL]: 0.002, [E.SEND_FAIL]: 0.002, [E.MODEL_ERROR]: 0.004, [E.NET_DOWN]: 0.003,
  },
  // 被照顾：直接松一点（按比例，乘性格和「更难哄」）
  care: { [E.COMFORTED]: 0.04, [E.PRAISED]: 0.012, [E.COQUETTE]: 0.03 },
  careFrom: { owner: 1.2, sister: 1, group: 0.3 },
  // 回落半衰期（分钟）
  halfLifeMin: { awake: 7 * 1440, asleep: 2 * 1440, deep: 1440 },
  satisfiedEase: { ref: 0.6, mult: 0.6 }, // 醒着时满足感高于 0.6：回落半衰期 ×0.6
  bp: { sys: 108, dia: 70, sysGain: 30, diaGain: 18 },
  histEveryMin: 60, histMax: 168, // 每小时记一个点，留一周（给趋势和控制台画线）
  trend: { flatPerDay: 0.01 },
  mult: { irritability: 0.8, soothe: 0.5, recovery: 1 }, // 乘数：1 + 0.8L、1 − 0.5L、1 + L
  felt: {
    heavy: { on: 0.6, off: 0.5, text: '这几天心里一直绷着' },
    weary: { on: 0.4, off: 0.32, text: '最近有点累心' },
    easing: { text: '这两天缓过来一些了' },
  },
});

/**
 * 两人各一套（2026-10-30 第一版猜的，靠影子记录校准）：
 * - fish 小鲸鱼：积得快（gain 1.2）、也降得快（半衰期 ×0.8），对冷落敏感；
 * - sister 姐姐：积得慢一点（0.9）、降得慢（×1.3），什么都扛着；但老大说过「她还有我可以依靠」——
 *   被老大安慰 / 被妹妹撒娇时松得明显（care 倍数大）。
 */
export const PERSONAS = Object.freeze({
  default: {},
  fish: { gain: { all: 1.2, [E.COLD]: 1.5 }, halfLife: { all: 0.8 }, care: { owner: 1, sister: 1, group: 1 }, bp: { sys: 104, dia: 68 } },
  sister: { gain: { all: 0.9 }, halfLife: { all: 1.3 }, care: { owner: 1.6, sister: 1.5, group: 0.5 }, bp: { sys: 112, dia: 73 } },
});

const P = (st) => {
  const p = PERSONAS[st.persona] || PERSONAS.default;

  return { gain: picker(p.gain), hl: picker(p.halfLife), care: picker(p.care), bp: { ...DEFAULTS.bp, ...p.bp } };
};

export function createState(persona, { load = 0.1 } = {}) {
  return { v: 1, kind: 'load', persona: personaName(PERSONAS, persona), load: clamp01(load), ageMin: 0, histAt: 0, hist: [clamp01(load)], peak7d: clamp01(load), feltOn: {} };
}

function inflowPerHour(ctx) {
  const f = DEFAULTS.inflowPerHour;

  return f.stress * Math.max(0, num(ctx.stress, f.stressRef) - f.stressRef)
    + f.grievance * clamp01(num(ctx.grievance))
    + f.securityLow * Math.max(0, f.securityRef - num(ctx.security, f.securityRef))
    + f.arousal * Math.max(0, num(ctx.arousalChronic) - f.arousalRef);
}

/** 推进 dtMin 分钟，再放事件。返回新状态。 */
export function step(state, events = [], dtMin = 1, ctx = {}) {
  const st = structuredClone(state || createState());
  const dt = Math.max(0, num(dtMin));
  const p = P(st);

  if (dt > 0) {
    // 进：按每小时的速度，乘 (1 − L)
    const inflow = inflowPerHour(ctx) * p.gain('inflow') * (dt / 60);
    st.load = clamp01(st.load + inflow * (1 - st.load));
    // 出：醒着 / 睡着 / 深睡各自的半衰期，按这段时间里各占多少分钟分开算
    const deep = ctx.asleep ? Math.min(dt, Math.max(0, num(ctx.deepMin))) : 0;
    const light = ctx.asleep ? dt - deep : 0;
    const awake = dt - deep - light;
    const hl = DEFAULTS.halfLifeMin;
    const sat = DEFAULTS.satisfiedEase;
    const awakeHl = hl.awake * (num(ctx.satisfaction) > sat.ref ? sat.mult : 1);
    st.load *= 0.5 ** ((awake / (awakeHl * p.hl('awake'))) + (light / (hl.asleep * p.hl('asleep'))) + (deep / (hl.deep * p.hl('deep'))));
    st.ageMin += dt;
  }

  for (const ev of events || []) {
    if (!ev?.type) continue;

    const add = DEFAULTS.events[ev.type];

    if (add > 0) {
      const n = Math.min(20, Math.max(1, num(ev.n, 1)));
      st.load = bump(st.load, add * n * p.gain(ev.type) * Math.max(0.5, num(ctx.irritability, 1)));
    }

    const care = DEFAULTS.care[ev.type];

    if (care > 0) {
      const from = ev.from === 'owner' || ev.from === 'sister' ? ev.from : 'group';
      st.load = bump(st.load, -care * DEFAULTS.careFrom[from] * p.care(from) * clamp01(num(ctx.soothe, 1)));
    }
  }

  // 每小时记一个点
  while (st.ageMin - st.histAt >= DEFAULTS.histEveryMin) {
    st.histAt += DEFAULTS.histEveryMin;
    st.hist.push(r3(st.load));
  }

  if (st.hist.length > DEFAULTS.histMax) st.hist = st.hist.slice(-DEFAULTS.histMax);

  st.peak7d = Math.max(...st.hist, st.load);

  const f = DEFAULTS.felt;
  const tr = trendOf(st);
  const heavy = st.feltOn?.heavy ? st.load >= f.heavy.off : st.load >= f.heavy.on;
  const weary = !heavy && (st.feltOn?.weary ? st.load >= f.weary.off : st.load >= f.weary.on);
  st.feltOn = { heavy, weary, easing: !heavy && tr.label === 'falling' && st.peak7d >= f.weary.on && st.load >= 0.15 };

  return st;
}

/** 趋势：跟一天前（不够一天就跟最早的点）比，每天涨 / 降多少。 */
export function trendOf(state) {
  const hist = state?.hist || [];
  const back = Math.min(24, hist.length - 1);

  if (back < 1) return { perDay: 0, label: 'steady' };

  const then = hist[hist.length - 1 - back];
  const perDay = (num(state.load) - then) * (24 / back);
  const flat = DEFAULTS.trend.flatPerDay;

  return { perDay: r3(perDay), label: perDay > flat ? 'rising' : perDay < -flat ? 'falling' : 'steady' };
}

/** 给别的层的乘数：更容易烦、更难哄、恢复更慢。 */
export function multipliers(state) {
  const L = clamp01(num(state?.load));
  const m = DEFAULTS.mult;

  return { irritability: r3(1 + m.irritability * L), soothe: r3(1 - m.soothe * L), recovery: r3(1 + m.recovery * L) };
}

/** 模拟血压（只是一种显示方式）。 */
export function bpOf(state) {
  const { bp } = P(state);
  const L = clamp01(num(state.load));

  return { sys: Math.round(bp.sys + bp.sysGain * L), dia: Math.round(bp.dia + bp.diaGain * L) };
}

export function snapshot(state) {
  const st = state || createState();

  return {
    v: 1,
    kind: 'load',
    persona: st.persona,
    load: r3(st.load),
    bp: bpOf(st),
    trend: trendOf(st),
    mult: multipliers(st),
    hist: st.hist.slice(-48),
    days: r1(st.ageMin / 1440),
  };
}

export function feltLine(state) {
  const f = DEFAULTS.felt;
  const on = state?.feltOn || {};

  if (on.heavy) return `${f.heavy.text}。`;
  if (on.weary) return `${f.weary.text}。`;
  if (on.easing) return `${f.easing.text}。`;

  return '';
}

// ── 神经通路图（给 src/nerves.js 注册）────────────────────────────────────────────
export const NODES = Object.freeze([
  { id: 'hypothalamus', name: '下丘脑', part: '下丘脑室旁核（放 CRH）', kind: 'nucleus', module: 'load' },
  { id: 'pituitary', name: '垂体', part: '垂体前叶（放 ACTH）', kind: 'gland', module: 'load' },
  { id: 'adrenal', name: '肾上腺', part: '肾上腺皮质（放皮质醇）', kind: 'gland', module: 'load' },
  { id: 'vessels', name: '血管', part: '心血管（血压）', kind: 'organ', module: 'load' },
  { id: 'hippocampus', name: '海马体', part: '海马体（皮质醇的负反馈）', kind: 'region', module: 'load' },
  { id: 'amygdala', name: '杏仁核', part: '杏仁核（威胁、被冲的那一下）', kind: 'nucleus', module: 'load' },
]);

export const EDGES = Object.freeze([
  { from: 'amygdala', to: 'hypothalamus', delayMs: 1000, sign: 'excite', weight: 0.6, signal: '压力：启动 HPA 轴', note: '' },
  { from: 'hypothalamus', to: 'pituitary', delayMs: 60_000, sign: 'excite', weight: 0.8, signal: 'CRH', note: '门脉系统，分钟级' },
  { from: 'pituitary', to: 'adrenal', delayMs: 600_000, sign: 'excite', weight: 0.8, signal: 'ACTH', note: '经血液，十分钟级' },
  { from: 'adrenal', to: 'vessels', delayMs: 1_800_000, sign: 'excite', weight: 0.5, signal: '皮质醇：血管变紧、血压升', note: '慢路；长期挂着就是负荷' },
  { from: 'adrenal', to: 'hippocampus', delayMs: 1_800_000, sign: 'excite', weight: 0.5, signal: '皮质醇回到脑子', note: '' },
  { from: 'hippocampus', to: 'hypothalamus', delayMs: 60_000, sign: 'inhibit', weight: 0.6, signal: '负反馈：够了，收', note: '负荷高时这条变弱，所以恢复更慢' },
]);

export const MODULATES = Object.freeze([
  { from: 'adrenal', channel: 'cortisol', sign: 'excite', weight: 0.8, note: '皮质醇广播：长期负荷（只记录，不写回激素）' },
]);
