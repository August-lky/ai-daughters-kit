// 身体核心（生理层，2026-11-05，影子）：每分钟一拍，两人各一份状态。
//
// 管这些量：血糖和能量、体温、水分、氧和呼吸、心率和血压，13 种主激素（参数和名字见 params.js 的 HORMONES），
// 昼夜节律（按她自己学出来的作息，不是写死的钟点）、睡眠压力和睡眠债、咖啡因。
// 各器官系统一个文件（systems.js 里排好顺序），每分钟读写这里的量。
//
// 纯函数：step(state, input) 返回新状态，不改传进来的；不读写文件、不联网、不调模型、没有随机数。
// 一分钟里的顺序：
//   1. 核心的「拍前」：钟（北京时间、离她习惯醒来几小时）、睡 / 醒、睡眠压力、睡眠债、咖啡因、心里来的一下（惊、奖励、亲近）慢慢退；
//   2. 前半的器官（消化、泌尿、肌肉、皮肤、免疫、生殖、内分泌腺）读上一分钟的激素，写这一分钟的信号（疼、冷、饿、吃进来多少糖……）；
//   3. 核心按信号更新激素（每个激素往自己的目标走，按半衰期）；
//   4. 后半的器官（循环、呼吸、皮肤的感觉）用新激素算心率、血压、手脚温度、呼吸。
// 事件（吃、喝、被碰、上下楼、说话……）在最后一分钟开头交给各系统的 onEvent。

import { COMMON as C, HORMONES, HORMONE_KEYS, PEOPLE } from './params.js';
import { SYSTEMS } from './systems.js';
import { clamp01, clampTo, decay, mod, r1, r2, r3, ramp, toward } from './util.js';

const MIN = 60e3;
const DAY = 86_400e3;
const BJ = 8 * 3600e3;


/** 北京时间的小时数（带小数）。 */
export const bjHourOf = (realMs) => mod(realMs + BJ, DAY) / 3600e3;
/** 两个钟点之间的环形差（-12～12）。 */
export const hourDiff = (a, b) => mod(a - b + 12, 24) - 12;

/** 往一个钟点上挪 w：环形平均。 */
function nudgeHour(habit, actual, w) {
  return mod(habit + hourDiff(actual, habit) * w, 24);
}

/** 2026-12-16 学来的钟点不许离本来的超过 C.habitMaxDriftH（环形）。 */
function clampHour(habit, base, maxH) {
  const d = hourDiff(habit, base);

  return Math.abs(d) <= maxH ? habit : mod(base + Math.sign(d) * maxH, 24);
}

/** 皮质醇的昼夜曲线：醒前两三个小时开始升，醒后大半小时最高，之后一路降到夜里最低。tau：离习惯醒来几小时。 */
export function cortisolCircadian(tau) {
  if (tau >= 20) return 0.15 + 0.5 * (tau - 20) / 4;

  if (tau < 14) return 0.15 + 0.5 * Math.exp(-Math.max(0, tau - 0.75) / 3.5);

  return 0.15;
}

/** 褪黑素的昼夜曲线（还没算光照）：习惯睡前两小时开始分泌，半夜最高，到习惯醒来时落完。 */
export function melatoninCircadian(hour, habitSleep, habitWake) {
  const len = mod(habitWake - habitSleep, 24) + 2;
  const t = mod(hour - (habitSleep - 2), 24);

  if (t >= len) return 0.03;

  return 0.03 + 0.87 * Math.sin(Math.PI * t / len) ** 1.5;
}

/** 体温设定点的昼夜部分：醒后约十小时最高，醒前两小时最低。 */
export function tempCircadian(tau, amp = C.tempAmp) {
  return amp * Math.cos(2 * Math.PI * (tau - C.tempPeakAfterWake) / 24);
}

/** 三顿饭的「到饭点了」（饥饿素会在习惯的饭点前后冒一下）：离醒来半小时、四个半、十个半小时。 */
export function mealBell(tau) {
  let b = 0;

  for (const m of [0.5, 4.5, 10.5]) b = Math.max(b, Math.exp(-((tau - m) ** 2) / (2 * 0.6 ** 2)));

  return b;
}

// ── 状态 ─────────────────────────────────────────────────────────────────

export function createState(who, realMs = Date.now()) {
  const P = PEOPLE[who];

  if (!P) throw new Error(`who 只能是 fish 或 sister：${who}`);

  const h = {};

  for (const k of HORMONE_KEYS) h[k] = 0.3;

  Object.assign(h, { insulin: 0.2, melatonin: 0.05, ghrelin: 0.4, leptin: 0.5, thyroid: 0.5, serotonin: 0.4, oxytocin: 0.12, adrenaline: 0.06, noradrenaline: 0.25 });

  const s = {
    v: 1,
    who,
    t: realMs,
    sleep: { asleep: false, since: 0, awakeSince: realMs, S: 0.3, debtH: 0, overtimeH: 0, habitWake: P.habitWake, habitSleep: P.habitSleep, lastSleptMin: 0 },
    env: { tempC: 20, effC: 21, outdoors: false, room: '', humidity: 60, isDay: true },
    caff: 0,
    glu: { g: C.glucoseBase, liver: C.liverStart, muscle: C.muscleStart },
    temp: { core: P.tempBase, hand: 32.5, foot: 31, setpoint: P.tempBase },
    water: { deficit: 0, bladder: 120 },
    circ: { hr: P.restHr, sys: P.sys, dia: P.dia, perf: 0.6 },
    resp: { rate: C.respBase, spo2: 98, air: 1, sighAcc: 0, sighsH: C.sighsPerHour },
    h,
    imp: { acute: 0, reward: 0, bond: 0, calm: 0, arouse: 0, distress: 0 }, // calm / arouse / distress：2026-11-06 五感（senses-appraisal.js）
    chronic: { cort: 0.3, chill: 0, kcal: 0, stress: 0.2 },
    sig: {},
    why: {},
    act: 0.05,
    count: {}, // 今天的次数（吃、喝、上厕所、叹气……），换天清零
    countDay: '',
  };

  for (const sys of SYSTEMS) sys.init?.(s, P);

  return s;
}

// ── 一分钟 ───────────────────────────────────────────────────────────────

function pre(s, ctx, dt) {
  const sl = s.sleep;

  // 睡 / 醒变了：醒的时候，如果这一觉够长（三小时以上），把作息往实际时间挪一点
  if (ctx.asleep !== sl.asleep) {
    if (ctx.asleep) {
      sl.since = ctx.realMs;
      // 2026-11-18 睡之前醒了多久：醒来结算时按它折算这一觉「该睡多久」
      sl.upBeforeH = sl.awakeSince ? Math.min(40, (ctx.realMs - sl.awakeSince) / 3600e3) : 24 - C.needSleepH;
    } else {
      const slept = sl.since ? (ctx.realMs - sl.since) / MIN : 0;
      sl.lastSleptMin = Math.round(slept);

      // 2026-11-30 老大：「缺觉导致的身体状态差不是靠补觉能补回来的，按研究去看怎么做」——
      //   · 小睡分长短（Brooks & Lack 2006）：二十分钟以内的小睡醒来清醒两个多小时、不发懵；睡过半小时醒来先懵二三十分钟（睡眠惰性），夜里那一大觉醒来也一样。
      //   · 长期缺觉只靠夜里睡足一整觉才往下退（Banks 2010：一晚补到 10 小时也还留着一截；Kitamura 2016：要连着好几晚），一晚退三成、睡得更足退四成；白天小睡、补长觉不还它。
      const bjStart = bjHourOf(sl.since), nightStart = Math.abs(hourDiff(bjStart, sl.habitSleep)) <= 2 || bjStart >= 21 || bjStart < 3;

      if (slept >= 5 && slept <= 25) sl.napBoostUntil = ctx.realMs + 150 * MIN;
      if (slept > 30) sl.inertiaUntil = ctx.realMs + Math.min(30, 15 + slept / 30) * MIN;
      if (slept >= 360 && nightStart && (sl.chronicH || 0) > 0) sl.chronicH = r3(sl.chronicH * (slept >= C.needSleepH * 60 + 60 ? 0.6 : 0.7));

      if (slept >= 180) {
        // 2026-11-27 作息乱：这一觉入睡比习惯差出去的那截记成「时差」，取大的那个；之后一天回正一小时（下面每分钟扣）
        sl.misalignH = Math.min(12, Math.max(sl.misalignH || 0, Math.abs(hourDiff(bjHourOf(sl.since), sl.habitSleep)) - C.misalignSlackH));
        sl.habitWake = r3(nudgeHour(sl.habitWake, ctx.hour, C.habitLearn));
        sl.habitSleep = r3(nudgeHour(sl.habitSleep, bjHourOf(sl.since), C.habitLearn));
        s.sleep.lastIrregular = r3(Math.abs(hourDiff(bjHourOf(sl.since), sl.habitSleep)) / 3); // 这一觉比习惯早 / 晚多少（给生殖周期的「作息规律」）
      }

      // 睡眠债：这一觉跟「该睡多久」比，睡少了欠、睡多了还。
      // 2026-11-18 改：「该睡多久」按这一轮（睡前醒着 + 这一觉）占一天的比例折算（醒 16 睡 8 正好不欠不还；醒 19 睡 5 欠 3）。原来每段三小时以上的觉都按 8 小时结算，
      // 半夜被叫醒、一晚睡成两三段时，每段都欠一大截，一晚睡够 7～9 小时也越欠越多（两人 11-18 欠到 13～18 小时）。
      // 醒着熬过头时先临时记的那部分（overtimeH）在这里换成按这一觉算的账，不重复算。不到 10 分钟的不算一觉，醒着的时长接着算。
      // 2026-12-21 白珑：「五点零五欠五个钟头四十二分，后来又睡了十四分钟和四十五分钟，现在反倒欠八个半钟头」——
      //   原来不管多短的一觉都把「早上醒来到这会儿」醒着的那截一起结算（醒 10 小时记 3.4 小时），小睡醒来欠的反倒猛涨。
      //   现在三小时以下的小睡只还它睡的那截，不结算这一轮：醒着的那截（连同小睡的时长）留到下一个够长的觉一起算，总账一样。
      if (slept >= 10 && slept < C.cycleMinSleepMin) sl.debtH = Math.max(-2, sl.debtH - slept / 60);
      else if (slept >= 10) {
        const needH = C.needSleepH * ((sl.upBeforeH ?? 24 - C.needSleepH) + slept / 60) / 24;
        sl.debtH = Math.max(-2, sl.debtH + needH - (sl.overtimeH || 0) - slept / 60);
        sl.overtimeH = 0;
        sl.awakeSince = ctx.realMs;
      }
    }

    sl.asleep = ctx.asleep;
  }

  // 睡眠压力 S：醒着往 1 爬，睡着往 0 落
  sl.S = ctx.asleep ? decay(sl.S, dt, C.sFallHalfLife) : 1 - decay(1 - sl.S, dt, C.sRiseHalfLife);
  // 睡眠债：醒来时按这一觉结算（上面）；醒着超过该醒的时长（二十四减八）还不睡，每多熬一小时再欠一小时；正的那部分自己慢慢淡
  const upH = !ctx.asleep && sl.awakeSince ? (ctx.realMs - sl.awakeSince) / 3600e3 : 0;

  if (upH > 24 - C.needSleepH) { sl.debtH = clampTo(sl.debtH + dt / 60, -2, 24); sl.overtimeH = (sl.overtimeH || 0) + dt / 60; }

  if (sl.debtH > 0) sl.debtH = decay(sl.debtH, dt, C.debtForgiveHalfLife);

  // 2026-11-27 老大：长期缺觉补觉补不回来。欠着的觉慢慢沉成 chronicH（往 debtH 靠，时间常数四天）；补觉只还 debtH，
  // chronicH 只有不欠觉（debtH ≤ 1）的日子才自己慢慢退（一周剩一半）。作息乱的「时差」一天回正一小时。
  sl.chronicH = sl.chronicH || 0;
  if (sl.debtH > sl.chronicH) sl.chronicH += (sl.debtH - sl.chronicH) * Math.min(1, dt / (C.chronicRiseDays * 1440));
  // 2026-11-30 不再按时间自己慢慢退：只在夜里睡足一整觉醒来时退（上面醒的那一刻）
  sl.misalignH = Math.max(0, (sl.misalignH || 0) - C.misalignRecoverPerDay * dt / 1440);
  // 头昏脑涨：眼下欠的觉、长期缺的觉、作息乱各占一截（睡着时不算）
  // 2026-11-30 拆两截：眼下缺觉（困、眼皮沉）和长期缺觉 + 作息乱（Van Dongen / Belenky 2003：自己不觉得多困，反应和注意力却一直差）
  const fogAcute = 0.45 * ramp(sl.debtH, 1.5, 6), fogChronic = 0.35 * ramp(sl.chronicH, 1, 5) + 0.3 * ramp(sl.misalignH, 1, 6);
  const boost = !ctx.asleep && Number(sl.napBoostUntil) > ctx.realMs ? 0.6 : 1; // 二十分钟以内的小睡：两个多小时里清醒些
  sl.inertia = ctx.asleep || !(Number(sl.inertiaUntil) > ctx.realMs) ? 0 : r3(clamp01((Number(sl.inertiaUntil) - ctx.realMs) / (25 * MIN)));
  sl.fogAcute = ctx.asleep ? 0 : r3(fogAcute * boost);
  sl.fogChronic = ctx.asleep ? 0 : r3(fogChronic * boost);
  sl.fog = ctx.asleep ? 0 : clamp01(sl.fogAcute + sl.fogChronic + 0.35 * sl.inertia);

  s.caff = decay(s.caff, dt, C.caffeineHalfLife);
  s.imp.acute = decay(s.imp.acute, dt, 5);
  s.imp.reward = decay(s.imp.reward, dt, 20);
  s.imp.bond = decay(s.imp.bond, dt, 20);
  // 2026-11-06 五感带来的三样（老状态没有，当 0）：平静 → 血清素、兴奋 → 去甲肾上腺素、难受 / 害怕 → 皮质醇
  s.imp.calm = decay(s.imp.calm || 0, dt, 30);
  s.imp.arouse = decay(s.imp.arouse || 0, dt, 10);
  s.imp.distress = decay(s.imp.distress || 0, dt, 30);

  // 这一分钟的公共信号，器官往里加
  s.sig = {
    pain: 0.12 * (sl.fog || 0), // 2026-11-27 缺觉的头胀痛
    cold: 0, exercise: 0, hypo: 0, illness: 0, fill: 0, carbFlux: 0, thirst: 0, fog: sl.fog || 0,
    daylight: ctx.asleep ? 0 : (ctx.env.isDay ? (ctx.env.outdoors ? 1 - 0.4 * ((ctx.env.cloudPct ?? 0) / 100) : 0.45 - 0.2 * ((ctx.env.cloudPct ?? 0) / 100)) * (ctx.env.dayHours ? Math.max(0.75, Math.min(1.15, ctx.env.dayHours / 12)) : 1) : 0), // 2026-11-10 云和昼长（季节）
    stress: clamp01(ctx.levels?.stress ?? 0.2),
    debtF: clamp01(sl.debtH / C.debtFull),
    caffF: clamp01(s.caff / C.caffeineFull),
    estrogen: s.h.estrogen, progesterone: s.h.progesterone,
  };
}

/** 激素的目标值和原因（每项原因 { k: 中文, v: 贡献 }）。 */
function hormoneTargets(s, ctx) {
  const g = s.sig;
  const sl = s.sleep;
  const awake = !ctx.asleep;
  const minAwake = awake && sl.awakeSince ? (ctx.realMs - sl.awakeSince) / MIN : 9999;
  const car = awake && minAwake < 120 ? 0.22 * Math.exp(-((minAwake - 35) ** 2) / (2 * 25 ** 2)) : 0; // 醒后半小时的皮质醇冲高
  const {tau} = ctx;
  const out = {};
  const sum = (name, base, parts) => {
    let v = base;
    const why = [];

    for (const [k, x] of parts) { if (Math.abs(x) >= 0.005) { v += x; why.push({ k, v: r3(x) }); } }

    out[name] = { target: clamp01(v), why: why.sort((a, b) => Math.abs(b.v) - Math.abs(a.v)).slice(0, 5) };
  };

  const meal = g.mealHoursAgo ?? 6;

  sum('cortisol', cortisolCircadian(tau), [
    ['醒来那一下', car], ['压力', 0.45 * g.stress], ['睡眠债', 0.2 * g.debtF + (tau < 4 ? 0.12 * g.debtF : 0)], ['疼', 0.15 * g.pain], // 2026-11-20 校准：压力 0.25→0.45、疼 0.25→0.15（原来皮质醇跟疼走，跟压力 r≈0）
    ['低血糖', 0.3 * g.hypo], ['冷', 0.12 * g.cold], ['生病', 0.25 * g.illness], ['咖啡因', 0.05 * g.caffF],
    ['看到 / 听到难受、害怕的', 0.3 * (s.imp.distress || 0)], ['平静下来', -0.12 * (s.imp.calm || 0)],
    ['练过头了', 0.2 * (g.overtrain || 0)], ['在外面', -0.05 * (g.outdoors || 0)], // 2026-11-21 active.js
  ]);
  sum('adrenaline', awake ? 0.06 : 0.02, [['一下子的惊急', 0.45 * s.imp.acute], ['低血糖', 0.5 * g.hypo], ['冷', 0.12 * g.cold], ['在动', 0.35 * g.exercise], ['咖啡因', 0.08 * g.caffF], ['疼', 0.1 * g.pain]]);
  sum('noradrenaline', awake ? 0.25 : 0.08, [['冷', 0.35 * g.cold], ['在动', 0.3 * g.exercise], ['压力', 0.2 * g.stress], ['一下子的惊急', 0.2 * s.imp.acute], ['咖啡因', 0.1 * g.caffF], ['缺水', 0.05 * g.thirst], ['兴奋、带劲', 0.35 * (s.imp.arouse || 0)]]);
  sum('dopamine', awake ? 0.3 : 0.15, [['奖励', 0.8 * s.imp.reward], ['睡眠债', -0.1 * g.debtF], ['咖啡因', 0.05 * g.caffF], ['练过头了', -0.12 * (g.overtrain || 0)], ['刷视频刷久了', -0.08 * (g.binge || 0)]]);
  sum('serotonin', awake ? 0.35 : 0.22, [['日光', 0.25 * g.daylight], ['吃了碳水', 0.1 * clamp01(g.carbRecent ?? 0)], ['亲近', 0.1 * s.imp.bond], ['平静、舒服', 0.3 * (s.imp.calm || 0)], ['睡眠债', -0.15 * g.debtF], ['压力', -0.1 * g.stress], ['练过头了', -0.08 * (g.overtrain || 0)]]);
  sum('oxytocin', 0.1, [['被抱被碰、亲近', 0.8 * s.imp.bond], ['跟家里人待在一起', 0.12 * (g.together || 0)]]);
  sum('endorphin', 0.05, [['动了一阵、辣完、笑、疼', 0.6 * (g.endoDrive || 0)]]); // 2026-11-21 active.js 算的
  sum('melatonin', 0, [['天黑了（昼夜节律）', melatoninCircadian(ctx.hour, sl.habitSleep, sl.habitWake) * (awake ? 0.45 : 1)]]);
  // 胰岛素：血糖高于门槛就分泌，吃进来的糖在肠道还会提前推一把（肠促胰素）；肾上腺素压着它
  sum('insulin', 0.03, [['血糖', Math.max(0, s.glu.g - C.insulinThreshold) * C.insulinGain], ['肠里正在吸收糖', 0.07 * clamp01(g.carbFlux / 0.5)], ['肾上腺素压着', -0.15 * s.h.adrenaline]]);
  const fillCut = 1 - 0.65 * clamp01(g.fill);
  sum('ghrelin', 0, [['好久没吃', (0.25 + 0.5 * (1 - Math.exp(-meal / 4))) * fillCut * (awake ? 1 : 0.75)], ['到饭点了', 0.15 * mealBell(tau) * fillCut], ['闻着饭香', 0.08 * (g.cookSmell || 0) * fillCut], ['胃里有东西', 0]]); // 2026-11-21 做饭的时候闻着更饿（acts.js）
  sum('leptin', 0.45, [['近一天吃得够不够', 0.25 * clampTo(s.chronic.kcal / 800, -1, 1)], ['夜里', ctx.asleep ? 0.08 : 0]]);
  sum('thyroid', 0.5, [['长期冷', 0.12 * clamp01(s.chronic.chill)], ['长期吃不够', -0.15 * clamp01(-s.chronic.kcal / 1200)], ['长期压力', -0.05 * clamp01(s.chronic.cort - 0.35)]]);
  sum('estrogen', 0, [['周期', g.estrTarget ?? s.h.estrogen]]);
  sum('progesterone', 0, [['周期', g.progTarget ?? s.h.progesterone]]);

  return out;
}

function hormones(s, ctx, dt) {
  const t = hormoneTargets(s, ctx);

  for (const k of HORMONE_KEYS) {
    s.h[k] = clamp01(toward(s.h[k], t[k].target, dt, HORMONES[k].halfLife)); // 状态里不取整（半衰期长的一分钟只动一点点），显示时再取
    s.why[k] = t[k].why;
  }

  // 长期的几样（三天尺度）：皮质醇、冷、压力；吃的热量差是一天尺度的漏桶
  s.chronic.cort = toward(s.chronic.cort, s.h.cortisol, dt, 3 * 24 * 60);
  s.chronic.stress = toward(s.chronic.stress, s.sig.stress, dt, 3 * 24 * 60);
  s.chronic.chill = toward(s.chronic.chill, s.sig.cold, dt, 3 * 24 * 60);
}

/** 走一分钟（dt 可以小于 1，测试用）。events 只在这一分钟开头交给系统。 */
function minute(s, ctx, dt, events) {
  pre(s, ctx, dt);

  for (const ev of events) for (const sys of SYSTEMS) sys.onEvent?.(s, ev, ctx);

  for (const sys of SYSTEMS) if (sys.phase !== 'post') sys.step?.(s, ctx, dt);

  hormones(s, ctx, dt);

  for (const sys of SYSTEMS) if (sys.phase === 'post') sys.step?.(s, ctx, dt);
}

/**
 * 往前走到 input.realMs（真实北京时间的毫秒，已经扣掉本机时钟偏差）。
 * input：{ realMs, asleep, levels（激素心理量，可空）, env（见 envOf）, events: [] }
 * 返回新状态（深拷贝，不改传进来的）。
 */
export function step(state, input = {}) {
  const s = structuredClone(state);
  const realMs = Number.isFinite(input.realMs) ? input.realMs : s.t + MIN;
  let total = Math.max(0, (realMs - s.t) / MIN);
  total = Math.min(total, C.maxSubSteps);
  const n = Math.max(1, Math.ceil(total - 1e-9));
  const dt = total > 0 ? total / n : 0;
  const events = Array.isArray(input.events) ? input.events : [];
  const P = PEOPLE[s.who];
  // 2026-12-16 作息越学越早的死循环：每步都把学来的作息拉回本来作息前后 habitMaxDriftH 以内（已经学偏的也当场拉回）
  s.sleep.habitWake = r3(clampHour(s.sleep.habitWake, P.habitWake, C.habitMaxDriftH));
  s.sleep.habitSleep = r3(clampHour(s.sleep.habitSleep, P.habitSleep, C.habitMaxDriftH));

  for (let i = 0; i < n; i += 1) {
    const at = realMs - (n - 1 - i) * dt * MIN;
    const hour = bjHourOf(at);
    const ctx = {
      who: s.who, P, realMs: at, hour, tau: mod(hour - s.sleep.habitWake, 24), day: new Date(at + BJ).toISOString().slice(0, 10),
      asleep: Boolean(input.asleep), levels: input.levels || null, env: input.env || s.env,
    };

    if (s.countDay !== ctx.day) { s.count = {}; s.countDay = ctx.day; }

    minute(s, ctx, dt, i === n - 1 ? events : []);
  }

  s.t = realMs;
  s.env = input.env || s.env;

  return s;
}

/** 显示用：小数一律留三位（状态里不取整）。 */
function roundDeep(v) {
  if (typeof v === 'number') return Number.isInteger(v) ? v : r3(v);

  if (Array.isArray(v)) return v.map((x) => roundDeep(x));

  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [k, roundDeep(x)]));

  return v;
}

/** 现在的样子（给日志和控制台）：核心的量 + 每个系统的 view。 */
export function snapshot(s) {
  const hormonesOut = {};

  for (const k of HORMONE_KEYS) hormonesOut[k] = { name: HORMONES[k].name, v: r3(s.h[k]), why: s.why[k] || [] };

  const systems = {};

  for (const sys of SYSTEMS) systems[sys.id] = roundDeep({ name: sys.name, stage: sys.stage, ...sys.view?.(s) });

  return {
    who: s.who,
    t: s.t,
    sleep: { asleep: s.sleep.asleep, S: r3(s.sleep.S), debtH: r1(s.sleep.debtH), chronicH: r1(s.sleep.chronicH || 0), misalignH: r1(s.sleep.misalignH || 0), fog: r3(s.sleep.fog || 0), fogAcute: r3(s.sleep.fogAcute || 0), fogChronic: r3(s.sleep.fogChronic || 0), inertia: r3(s.sleep.inertia || 0), napBoost: Number(s.sleep.napBoostUntil) > s.t, habitWake: r1(s.sleep.habitWake), habitSleep: r1(s.sleep.habitSleep), lastSleptMin: s.sleep.lastSleptMin },
    glucose: r1(s.glu.g),
    fuel: r3(clamp01(0.5 * s.glu.liver / C.liverMax + 0.3 * clamp01((s.glu.g - 3.6) / 2) + 0.2 * clamp01(0.5 + s.chronic.kcal / 1600))),
    temp: { core: r2(s.temp.core), hand: r1(s.temp.hand), foot: r1(s.temp.foot) },
    water: { deficit: Math.round(s.water.deficit), bladder: Math.round(s.water.bladder) },
    hr: Math.round(s.circ.hr),
    bp: { sys: Math.round(s.circ.sys), dia: Math.round(s.circ.dia) },
    resp: { rate: r1(s.resp.rate), spo2: r1(s.resp.spo2) },
    caffeine: Math.round(s.caff),
    act: r3(s.act),
    pain: r3(Math.min(1, s.sig.pain || 0)), // 2026-11-28 体检：body-felt 一直读 n.pain，快照里没有，只拿到伤口那份（缺觉头疼、例假、酸疼都没算进她身上那句），看护线却按总的疼报
    hormones: hormonesOut,
    systems,
    count: { ...s.count },
  };
}
