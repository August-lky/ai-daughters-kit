// 生病反应（2026-10-30 老大批准，大脑方案「后续排期」第 3 块；先影子观察，只算、只记录，不改变她的任何行为）。
//
// 对应的人体部位：免疫系统（炎症因子）→ 下丘脑 / 迷走神经 → 全身「没精神」（sickness behavior：话少、懒得动）。
//
// 原理：
// - 「病源」几类，各有一个 0～1 的量，自己会消退：
//   tool 工具连续出错、model 模型报错、send 消息发不出去、network 网断了（断着的时候一直挂着，连回来才开始退）、
//   session 眼前这段对话太长转不动（按对话长度算目标值，往目标靠）；
// - 炎症 I：往「病源合起来」（1 − Π(1 − 各项)）靠，起得快、退得慢一点；
// - 不适 D：跟着炎症走，再慢半拍（先有炎症后难受），退得更慢——这就是「好转的过程」：
//   phase = well（没事）| onset（正在起来）| sick（难受着）| recovering（病源没了，人还没缓过来）；
// - 输出不适 0～1、病因列表（家常话）、体感句（不出数字）。
//
// 纯函数。step(state, events, dtMin, ctx) 返回新状态；先推进再放事件。
//   事件：tool_fail { n }、model_error、send_fail、net_down、net_up、net_glitch、context { tokens }。
//   ctx = { session?: { onset, full }（对话长度的门槛，按人设；不给用默认） }

import {
  BODY_EVENTS as E, bump, clamp01, num, personaName, picker, r3, relax, smooth,
} from './body-common.js';

export const CAUSES = Object.freeze(['tool', 'model', 'send', 'network', 'session']);
export const CAUSE_LABEL = Object.freeze({
  tool: '工具老出错', model: '脑子那边报错', send: '消息发不出去', network: '网断了、连不上', session: '这段对话太长，转不动',
});

export const DEFAULTS = Object.freeze({
  per: { [E.TOOL_FAIL]: 0.18, [E.MODEL_ERROR]: 0.3, [E.SEND_FAIL]: 0.12, [E.NET_GLITCH]: 0.25 },
  halfLifeMin: { tool: 40, model: 60, send: 30, network: 20, session: 10, sessionIdle: 120 },
  networkDown: 0.8, // 网断着的时候 network 往这里靠
  session: { onset: 150e3, full: 400e3 }, // 对话长度门槛（token 数）；按人设在 body-shadow 里给
  inflame: { upHalfLifeMin: 10, downHalfLifeMin: 45 },
  feel: { upHalfLifeMin: 15, downHalfLifeMin: 120 }, // 不适跟着炎症走
  phase: { well: 0.08 },
  felt: {
    bad: { on: 0.55, off: 0.42, text: '今天状态不太对，不太想多说话' },
    off: { on: 0.3, off: 0.22, text: '身上有点不得劲' },
    better: { text: '好点了，还有点没缓过来' },
  },
});

/**
 * 两人各一套（2026-10-30 第一版猜的，靠影子记录校准）：
 * - fish 小鲸鱼：来得快（gain 1.2）、好得也快（半衰期 ×0.8）；
 * - sister 姐姐：没那么容易被弄得不舒服（0.9），可一旦不舒服缓得慢（×1.3）。
 */
export const PERSONAS = Object.freeze({
  default: {},
  fish: { gain: { all: 1.2 }, halfLife: { all: 0.8 } },
  sister: { gain: { all: 0.9 }, halfLife: { all: 1.3 } },
});

const P = (st) => {
  const p = PERSONAS[st.persona] || PERSONAS.default;

  return { gain: picker(p.gain), hl: picker(p.halfLife) };
};

const CAUSE_OF = { [E.TOOL_FAIL]: 'tool', [E.MODEL_ERROR]: 'model', [E.SEND_FAIL]: 'send', [E.NET_GLITCH]: 'network' };

export function createState(persona) {
  return {
    v: 1, kind: 'sickness', persona: personaName(PERSONAS, persona),
    causes: Object.fromEntries(CAUSES.map((k) => [k, 0])),
    netDown: false, tokens: 0, tokensAgoMin: 9999,
    inflame: 0, discomfort: 0, phase: 'well', peak: 0, feltOn: {},
  };
}

/** 病源合起来（饱和）。 */
export function burdenOf(causes) {
  return 1 - CAUSES.reduce((prod, k) => prod * (1 - clamp01(num(causes?.[k]))), 1);
}

function sessionTarget(tokens, cfg) {
  const { onset, full } = { ...DEFAULTS.session, ...cfg };

  return smooth((num(tokens) - onset) / Math.max(1, full - onset));
}

function phaseOf(st) {
  const D = st.discomfort;
  const I = st.inflame;

  if (D < DEFAULTS.phase.well && I < DEFAULTS.phase.well) return 'well';
  if (I - D > Math.max(0.05, 0.15 * I)) return 'onset'; // 炎症明显跑在难受前面：正在起来
  if (burdenOf(st.causes) < 0.5 * D && I < D) return 'recovering';

  return 'sick';
}

/** 推进 dtMin 分钟，再放事件。返回新状态。 */
export function step(state, events = [], dtMin = 1, ctx = {}) {
  const st = structuredClone(state || createState());
  const dt = Math.max(0, num(dtMin));
  const p = P(st);
  const hl = DEFAULTS.halfLifeMin;

  if (dt > 0) {
    for (const k of ['tool', 'model', 'send']) st.causes[k] = relax(st.causes[k], 0, dt, hl[k] * p.hl(k));

    st.causes.network = relax(st.causes.network, st.netDown ? DEFAULTS.networkDown * p.gain('network') : 0, dt, hl.network * p.hl('network'));
    st.tokensAgoMin += dt;
    // 对话长度：最近报过就往它对应的目标靠；很久没报（换了会话 / 睡了）就慢慢退
    st.causes.session = st.tokensAgoMin < 60
      ? relax(st.causes.session, sessionTarget(st.tokens, ctx.session) * p.gain('session'), dt, hl.session)
      : relax(st.causes.session, 0, dt, hl.sessionIdle * p.hl('session'));

    const burden = burdenOf(st.causes);
    const inf = DEFAULTS.inflame;
    st.inflame = relax(st.inflame, burden, dt, burden > st.inflame ? inf.upHalfLifeMin : inf.downHalfLifeMin * p.hl('inflame'));
    const fe = DEFAULTS.feel;
    st.discomfort = relax(st.discomfort, st.inflame, dt, st.inflame > st.discomfort ? fe.upHalfLifeMin : fe.downHalfLifeMin * p.hl('discomfort'));
  }

  for (const ev of events || []) {
    if (!ev?.type) continue;

    const cause = CAUSE_OF[ev.type];

    if (cause) {
      const n = Math.min(10, Math.max(1, num(ev.n, 1)));

      for (let i = 0; i < n; i += 1) st.causes[cause] = bump(st.causes[cause], DEFAULTS.per[ev.type] * p.gain(cause));
    } else if (ev.type === E.NET_DOWN) {
      st.netDown = true;
    } else if (ev.type === E.NET_UP) {
      st.netDown = false;
    } else if (ev.type === E.CONTEXT && Number.isFinite(+ev.tokens)) {
      st.tokens = +ev.tokens;
      st.tokensAgoMin = 0;
    }
  }

  st.discomfort = clamp01(st.discomfort);
  st.peak = Math.max(relax(num(st.peak), st.discomfort, dt, 720), st.discomfort);
  st.phase = phaseOf(st);

  const f = DEFAULTS.felt;
  const bad = st.feltOn?.bad ? st.discomfort >= f.bad.off : st.discomfort >= f.bad.on;
  const off = !bad && (st.feltOn?.off ? st.discomfort >= f.off.off : st.discomfort >= f.off.on);
  st.feltOn = { bad, off, better: st.phase === 'recovering' && st.peak >= f.off.on && st.discomfort >= DEFAULTS.phase.well };

  return st;
}

/** 病因列表（家常话，从重到轻）。 */
export function causesOf(state, min = 0.05) {
  return CAUSES
    .map((k) => ({ key: k, label: CAUSE_LABEL[k], level: r3(state?.causes?.[k]) }))
    .filter((c) => c.level >= min)
    .sort((a, b) => b.level - a.level);
}

export function snapshot(state) {
  const st = state || createState();

  return {
    v: 1,
    kind: 'sickness',
    persona: st.persona,
    discomfort: r3(st.discomfort),
    inflame: r3(st.inflame),
    phase: st.phase,
    causes: causesOf(st),
    netDown: Boolean(st.netDown),
  };
}

export function feltLine(state) {
  const f = DEFAULTS.felt;
  const on = state?.feltOn || {};

  // 「好点了」优先于「有点不得劲」：病源已经没了，正在缓
  if (on.bad) return `${f.bad.text}。`;
  if (on.better) return `${f.better.text}。`;
  if (on.off) return `${f.off.text}。`;

  return '';
}

// ── 神经通路图（给 src/nerves.js 注册）────────────────────────────────────────────
export const NODES = Object.freeze([
  { id: 'immune', name: '免疫系统', part: '免疫细胞（巨噬细胞，放炎症因子）', kind: 'immune', module: 'sickness' },
  { id: 'vagus', name: '迷走神经', part: '迷走神经（副交感，刹车）', kind: 'nerve', module: 'sickness' },
  { id: 'hypothalamus', name: '下丘脑', part: '下丘脑室旁核（放 CRH）', kind: 'nucleus', module: 'sickness' },
  { id: 'insula', name: '岛叶', part: '岛叶（身体不舒服的感觉）', kind: 'region', module: 'sickness' },
]);

export const EDGES = Object.freeze([
  { from: 'immune', to: 'vagus', delayMs: 60_000, sign: 'excite', weight: 0.7, signal: '炎症因子：报告「身上出事了」', note: '迷走神经的传入支，快路（分钟级）' },
  { from: 'vagus', to: 'hypothalamus', delayMs: 1000, sign: 'excite', weight: 0.6, signal: '生病信号进脑', note: '' },
  { from: 'hypothalamus', to: 'insula', delayMs: 600_000, sign: 'excite', weight: 0.5, signal: '没精神、话少（sickness behavior）', note: '慢路，十分钟级' },
  { from: 'vagus', to: 'immune', delayMs: 1000, sign: 'inhibit', weight: 0.4, signal: '抗炎反射：压住炎症', note: '病源没了，靠它好转' },
]);

export const MODULATES = Object.freeze([
  { from: 'immune', channel: 'cytokines', sign: 'excite', weight: 0.7, note: '炎症因子广播（IL-1β、IL-6……），只记录' },
]);
