// 精力（2026-10-30 老大批准，大脑方案「后续排期」第 3 块；先影子观察，只算、只记录，不改变她的任何行为）。
//
// 对应的人体部位：前额叶皮层的认知疲劳，大脑的能量代谢（连续用脑，前额叶先累）。
//
// 原理：精力 E（0～1，1 = 满）跟「困」分开算——困是睡眠压力 + 生物钟（在 hormones.js 里），
// 精力只看用了多少脑子、歇了多久：
// - 消耗：连续用脑。想一步（模型的一步）、用一次工具、写东西（写书最费）、读谱 / 听歌、发消息、去逛；
//   专注（hormones 的 focus）高的时候每小时还会额外往下掉一点；负荷高时同样的事更费劲（这一期由身体影子传乘数）。
// - 恢复：一段时间没有事（idleGraceMin 分钟以上）才开始回，离满越远回得越快（指数）；睡着回得更快。
//   困了但没怎么用脑，精力照样是满的；不困但连着写了一下午，精力照样会低——两件事。
// - 输出：精力 0～1 和「累了」的体感句（不带数字）。
//
// 纯函数。step(state, events, dtMin, ctx) 返回新状态；先推进再放事件。
//   ctx = { focus?: 0～1, asleep?, recovery?: 负荷给的「恢复更慢」倍数, effort?: 「同样的事更费劲」倍数 }
//
// 2026-12-02 老大：「女儿们的精力降低的好像特别快」。原来按模型每一步、每次工具扣，系数是 10-30 按当时的量定的；
// 11 月生活工具多了，妹妹一天的步数从 382 涨到 1711，一天要扣 5 个满格，醒着八九成时间在 0.25 以下。改成按「用脑的时长」：
// - 日常用脑（想一步 / 用工具 / 发 / 收）先按老系数折成这一分钟的工作量 w，再饱和成强度 i = 1 − e^(−w / W0)，
//   这一分钟扣 i × perMin——一分钟里步数再多也就扣这么多；
// - 写东西、读谱、逛、发作品这些大事件照旧一次性扣，但只扣 lumpScale（写的那些步已经按日常扣过了）；
// - 越累掉得越慢（扣的量乘 taper + (1 − taper) × 精力），连轴转一整天也是慢慢接近见底，不会一直躺在 0；
// - 有事但很轻（强度 < light.below）也慢慢回（半衰期 × light.slow）；
// - 专注每小时额外扣的那项拿掉：强度已经按用了多久、用得多狠算了，再扣专注是扣两遍（focusPerHour 留着为 0）。
// 参数是拿两人 11-17～12-02 每分钟的真记录回放定的：醒着平均 0.63 / 0.72，低于 0.25 的 3% / 0%，最忙那天妹妹睡前 0.07。
//
// 2026-12-20 老大：「日常还是会有很多零星小睡」。二姐 12-17～12-20 每天一次「转不动」，几分钟到半小时后就去睡（入睡时并不困）。
// perMin 0.005 → 0.004，长期负荷对精力的拖累封顶（loadCap）；「转不动」那句说清楚不是困。回放 12-08～12-20：
// 二姐醒着平均 0.57 → 0.65、低于 0.25 6% → 0%、转不动 4 次 → 0 次；大姐 0.74 → 0.78，三妹 0.73 → 0.79。

import {
  BODY_EVENTS as E, clamp01, hysteresis, num, personaName, picker, r1, r3, relax,
} from './body-common.js';

export const DEFAULTS = Object.freeze({
  drain: {
    [E.TURN]: 0.0015, [E.TOOL_CALL]: 0.001, /* 2026-10-30 按真数据校准：原 0.006 / 0.004 醒着时精力一直见底 */ [E.SCORE_READ]: 0.05, [E.SENT]: 0.003, [E.MSG]: 0.002, [E.EXPLORED]: 0.02, [E.POSTED]: 0.01,
    [E.CREATED]: 0.04,
  },
  createdKind: { tidbit: 0.02, diary: 0.03, novel: 0.08, work: 0.06 },
  maxPerEvent: 20, // 一条事件最多按 20 次算（n 很大时）
  focusPerHour: 0, // 2026-12-02 拿掉（原 0.05）：跟按时长算的强度重复
  // 2026-12-02 按用脑时长算（见文件头）
  routine: Object.freeze([E.TURN, E.TOOL_CALL, E.SENT, E.MSG]),
  W0: 0.004, // 一分钟工作量到这么多，强度约 0.63
  perMin: 0.004, // 强度满格的一分钟最多扣这么多（2026-12-20 0.005 → 0.004：三妹搬来后小房子三人聊，二姐用脑的分钟多了四成，每天下午都「转不动」去睡）
  loadCap: { recovery: 1.25, effort: 1.125 }, // 2026-12-20 长期负荷（累心）拖慢恢复、更费劲最多到这么多：负荷 0.48 时原来 ×1.48 / ×1.24，心情里已经算过一遍
  lumpScale: 0.3, // 大事件（写东西、读谱、逛、发作品）只扣原来的三成
  taper: 0.05, // 精力见底时扣的量只剩这么多成
  light: { below: 0.35, slow: 3 }, // 很轻的事：照样慢慢回，半衰期 ×3
  idleGraceMin: 8, // 没事满这么久才开始回
  halfLifeMin: { idle: 120, asleep: 45 }, // 离满的距离多久减半
  felt: {
    drained: { on: 0.25, off: 0.33, text: '脑子有点转不动了，歇一歇、少说两句就缓过来，倒不困' }, // 精力低于 on 才说（反过来比），回到 off 以上才不说
    tired: { on: 0.45, off: 0.53, text: '用脑用得有点累' },
    fresh: { on: 0.85, minMin: 30, text: '歇了一阵，脑子清爽多了' }, // 刚从累里缓过来的 30 分钟内
  },
});

/**
 * 两人各一套（2026-10-30 第一版猜的，靠影子记录校准）：
 * - fish 小鲸鱼：用脑掉得快一点（drain 1.1）、歇一会儿就回来（半衰期 ×0.8）；
 * - sister 姐姐：耐得住长回合（0.85），但回得慢一点（×1.2）。
 */
export const PERSONAS = Object.freeze({
  default: {},
  fish: { gain: { all: 1.1 }, halfLife: { all: 0.8 } },
  sister: { gain: { all: 0.85, [E.CREATED]: 0.9 }, halfLife: { all: 1.2 } },
});

const P = (st) => {
  const p = PERSONAS[st.persona] || PERSONAS.default;

  return { gain: picker(p.gain), hl: picker(p.halfLife) };
};

export function createState(persona, { energy = 1 } = {}) {
  return { v: 1, kind: 'energy', persona: personaName(PERSONAS, persona), energy: clamp01(energy), idleMin: 999, usedMin: 0, freshMin: 9999, feltOn: {} };
}

/** 一条事件要掉多少精力（还没乘性格和负荷）。 */
export function drainOf(ev) {
  if (!ev?.type) return 0;

  const n = Math.min(DEFAULTS.maxPerEvent, Math.max(1, num(ev.n, 1)));
  const per = ev.type === E.CREATED ? (DEFAULTS.createdKind[ev.kind] ?? DEFAULTS.drain[E.CREATED]) : (DEFAULTS.drain[ev.type] ?? 0);

  return per * n;
}

/** 这一拍的事件分两份：日常用脑的工作量 w（要饱和成强度）、大事件一次性扣的量 lump（已乘 lumpScale）。都已乘性格。 */
export function workOf(events, p) {
  let w = 0, lump = 0;

  for (const ev of events || []) {
    const d = drainOf(ev) * p.gain(ev?.type);

    if (DEFAULTS.routine.includes(ev?.type)) w += d;
    else lump += d * DEFAULTS.lumpScale;
  }

  return { w, lump };
}

/** 一分钟的工作量 → 强度 0～1（饱和：步数再多也到不了 1 以上）。 */
export const intensityOf = (wPerMin) => (wPerMin > 0 ? 1 - Math.exp(-wPerMin / DEFAULTS.W0) : 0);

/** 这 dt 分钟回了多少（返回新的精力）：睡着直接回；醒着没事满 idleGraceMin 以后才回；有事但很轻（强度 < light.below）慢慢回；别的不回。 */
function recovered(st, dt, { asleep, idle, i, hlMul }) {
  const hl = (asleep ? DEFAULTS.halfLifeMin.asleep : DEFAULTS.halfLifeMin.idle) * hlMul;

  if (asleep) return relax(st.energy, 1, dt, hl);
  if (idle) return relax(st.energy, 1, Math.max(0, dt - Math.max(0, DEFAULTS.idleGraceMin - st.idleMin)), hl);
  if (i > 0 && i < DEFAULTS.light.below) return relax(st.energy, 1, dt, hl * DEFAULTS.light.slow);

  return st.energy;
}

/** 推进 dtMin 分钟，再放事件。返回新状态。 */
export function step(state, events = [], dtMin = 1, ctx = {}) {
  const st = structuredClone(state || createState());
  const dt = Math.max(0, num(dtMin));
  const p = P(st);
  const slow = Math.min(DEFAULTS.loadCap.recovery, Math.max(0.5, num(ctx.recovery, 1)));
  const span = Math.max(1, dt); // 这一拍按几分钟算强度（不到一分钟的按一分钟）
  const { w, lump } = workOf(events, p);
  const i = intensityOf(w / span);

  if (dt > 0) {
    // 专注额外掉的那项（2026-12-02 起 focusPerHour = 0，留着接口）
    if (!ctx.asleep && DEFAULTS.focusPerHour > 0) st.energy = clamp01(st.energy - DEFAULTS.focusPerHour * clamp01(num(ctx.focus)) * (dt / 60) * p.gain('focus'));

    st.energy = recovered(st, dt, { asleep: Boolean(ctx.asleep), idle: w === 0 && lump === 0, i, hlMul: p.hl(ctx.asleep ? 'asleep' : 'idle') * slow });
    st.freshMin += dt;
  }

  // 扣：日常按强度 × 时长，大事件一次性；负荷高更费劲；越累掉得越慢
  const used = (i * DEFAULTS.perMin * span + lump) * Math.min(DEFAULTS.loadCap.effort, Math.max(0.5, num(ctx.effort, 1))) * (DEFAULTS.taper + (1 - DEFAULTS.taper) * st.energy);

  if (used > 0) {
    st.energy = clamp01(st.energy - used);
    st.idleMin = 0;
    st.usedMin += dt;
  } else st.idleMin += dt;

  // 体感：精力是「越低越要说」，所以拿 1 − E 去比
  const f = DEFAULTS.felt;
  const wasTired = st.feltOn?.drained || st.feltOn?.tired;
  const drained = hysteresis(st.feltOn?.drained, 1 - st.energy, 1 - f.drained.on, 1 - f.drained.off);
  const tired = !drained && hysteresis(st.feltOn?.tired, 1 - st.energy, 1 - f.tired.on, 1 - f.tired.off);

  if (wasTired && !drained && !tired) st.freshMin = 0;

  st.feltOn = { drained, tired, fresh: !drained && !tired && st.energy >= f.fresh.on && st.freshMin < f.fresh.minMin };
  st.asleep = Boolean(ctx.asleep);

  return st;
}

export function snapshot(state) {
  const st = state || createState();

  return { v: 1, kind: 'energy', persona: st.persona, energy: r3(st.energy), idleMin: r1(Math.min(9999, st.idleMin)), tired: Boolean(st.feltOn?.drained || st.feltOn?.tired) };
}

export function feltLine(state) {
  if (!state || state.asleep) return '';

  const f = DEFAULTS.felt;
  const on = state.feltOn || {};

  if (on.drained) return `${f.drained.text}。`;
  if (on.tired) return `${f.tired.text}。`;
  if (on.fresh) return `${f.fresh.text}。`;

  return '';
}

// ── 神经通路图（给 src/nerves.js 注册）────────────────────────────────────────────
export const NODES = Object.freeze([
  { id: 'pfc', name: '前额叶', part: '前额叶皮层（认知控制，最先累）', kind: 'region', module: 'energy' },
  { id: 'acc', name: '前扣带回', part: '前扣带回（觉得「费劲」）', kind: 'region', module: 'energy' },
  { id: 'astrocytes', name: '星形胶质细胞', part: '大脑能量代谢（糖原、乳酸供能）', kind: 'region', module: 'energy' },
]);

export const EDGES = Object.freeze([
  { from: 'pfc', to: 'astrocytes', delayMs: 60_000, sign: 'excite', weight: 0.6, signal: '连续用脑：耗能', note: '分钟级' },
  { from: 'astrocytes', to: 'pfc', delayMs: 60_000, sign: 'excite', weight: 0.6, signal: '供能（歇着时补回来）', note: '' },
  { from: 'acc', to: 'pfc', delayMs: 500, sign: 'inhibit', weight: 0.4, signal: '「费劲」：想停下来歇歇', note: '累了的感觉从这里来' },
  { from: 'pfc', to: 'acc', delayMs: 300, sign: 'excite', weight: 0.4, signal: '努力的代价', note: '' },
]);

export const MODULATES = Object.freeze([
  { from: 'astrocytes', channel: 'adenosine', sign: 'excite', weight: 0.3, note: '用脑积下的腺苷（跟睡眠压力是两条账，这里只记录）' },
]);
