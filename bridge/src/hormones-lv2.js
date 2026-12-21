// 激素 lv2：因果动力学（2026-10-31 Augusta：激素的涨落要「有迹可循、有原因有逻辑」；方案 v2 的 11.z、1.1、第二节因果大表、第十二节第 0 步）。
//
// 只进影子：hormone-shadow.js 把同一批事件同时喂老模型（hormones.js，照旧给活路径用）和这里；这里的结果只写
// state/hormones-lv2-<谁>.json(l)、hormone-causes-<谁>.jsonl，不影响她任何行为。11-13 前后拿两周数据和老曲线并排校准，Augusta 定开哪些。
//
// 跟老模型 kick() 的区别：老的是「事件来了直接加一笔 + 单次 0.5 / 每小时 0.8 上限 + 夹到 0～1」。这里换成
//   原因（事件）→ 通路（PATHWAYS，按老模型的事件表整理）→ 变化：
//   1. 通路增益受当时状态调节（每个调节因子都记进原因记录）：
//      · 饱和 sat：一阶结合的形状——往上最多涨到「离 1 还剩的那截」：(1−当前)·(1−e^(−x/(1−基线)))，往下最多降掉「现有的那截」：
//        当前·(1−e^(−x/参考量))，x = 原始量 × 其余调节因子。量小的时候约等于 ×(1−当前)/(1−基线)、×当前/参考量；
//        已经很高的再涨得慢，没有的也降不下去，叠多少件都碰不到 0 / 1 的边（受体占有率饱和，药理学通识）；
//      · 适应 habit：同一通路短时间反复来，反应渐近地变小（floor + (1−floor)·decay^n），久不发生按半衰期恢复（Rankin 等 2009 习惯化特征 1、2）；
//      · 睡眠债 sleepDebt：缺觉时负面的事更扎心 ×(1+0.6·d)（Yoo 等 2007：一夜不睡，杏仁核对负面图片的反应高约 60%），满足 ×(1+0.3·d)（Gujar 2011，凭记忆待核）；
//      · 缓冲 buffer：刚被亲近的人哄过 / 待过，或者心里踏实，社会性的压力冲击 ×(1−0.5·B)（Heinrichs 等 2003：有人支持时同样的社会压力皮质醇明显更低）；
//      · 压力压住好奇 stressDamp：好奇、创作冲动往上的通路 ×e^(−1.2·压力偏离基线)（沿用老模型的耦合矩阵，改成光滑的指数形式）；
//      · 性格 persona、来源 source、察觉敏感度 sense、事件强度 strength：照老模型 PERSONAS / appraisal（两人各自的参数）；
//   2. 变化不是一步到位：每一笔按这个变量自己的时间尺度（CHANNEL：一阶延迟 rise 分钟慢慢涨上去，halfLife 分钟回落）走。
//      压力 rise 10 → 约 30 分钟到峰（Dickerson & Kemeny 2004 元分析：心理压力后皮质醇峰值在开始后 21～40 分钟）；
//   3. 每个变量 = 基线 + Σ 起作用的原因的贡献。**没有原因就没有偏移**：状态里只有原因，水平是算出来的。
//      原因三种：pulse（一件事，一阶延迟上去、按半衰期回落）、tonic（时间本身：没联系、醒着、闲着，慢慢攒，结束后按半衰期退）、
//      shift（水平量：心情、天气、等不到回音，把落点挪一点）。每个原因都挂一条原因记录（records，限量滚动）。
//   上限 / 夹紧只当数值安全网：输出时才截到 0～1，截了的变量在 lv2Levels 的 clamped 里列出来（正常情况下饱和项让它碰不到边）。
//
// 底线（照 hormones.js 文件头，一条不削弱）：她自己发消息不让任何量涨（只记「在等回音」）；不加模型调用；钱 / 花费不进任何量、
// 原因文本里也没有；新东西不往「找老大 / 找姐妹」的发生率里加任何东西（lv2 不算发生率）。负面的事在原因文本里不点名「老大」。
//
// 没搬过来的（老模型有、这里先不做，写在这儿免得以为漏了）：buzz / routine / engage（不是激素）、安全感的慢变基线 secBase、
// 激素之间的漂移项（couple.drift，只搬了「压力压住好奇 / 创作」这一条增益）、创作冲动的自发缓升、日出日落。
// 全部参数集中在 LV2 里：**起点、待校准**，不是量出来的。
//
// 这个文件只有纯函数：不读写文件、不碰网络。时间约定同 hormones.js（传进来的是真实毫秒）。

import { circadian, DEFAULTS, EVENTS, PERSONAS, appraise, interestList, interestMatch, isHush, mergeCfg, weatherKind, peerSlotsOf, slotOfEvent, slotTpl } from './hormones.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;

const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const num = (x, d = 0) => (Number.isFinite(+x) && x !== null && x !== '' ? +x : d);
const r4 = (x) => Math.round(x * 1e4) / 1e4;
const relax = (h, b, dtMin, hl) => (hl > 0 && dtMin > 0 ? b + (h - b) * 2 ** (-dtMin / hl) : h);

function deepFreeze(o) {
  for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);

  return Object.freeze(o);
}

/** lv2 管的变量（跟老模型 h 里的同名）。2026-12-16 想念按人拆开：末尾加想二姐（白珑）、想三妹（大姐、二姐），每人只用自己那几格（varsOf）。 */
export const VARS = Object.freeze([
  'sleepPressure', 'longingOwner', 'longingSister', 'curiositySlow', 'curiosityImpulse', 'stress', 'satisfaction', 'alert',
  'boredom', 'createUrge', 'pride', 'grievance', 'security', 'longingFish', 'longingSanmei',
]);
const EXTRA_LONG = Object.freeze(['longingFish', 'longingSanmei']);
/** 她这套性格用到的变量：原来那十三样 + 她自己家里多出来的那格想念（不是她的那格不出现）。 */
export const varsOf = (persona) => {
  const mine = new Set(peerSlotsOf(persona).map((s) => s.longKey));

  return VARS.filter((v) => !EXTRA_LONG.includes(v) || mine.has(v));
};

const D = DEFAULTS;
const AP = D.appraisal.effects;

/**
 * 全部参数：起点、待校准（2026-10-31 第一版，按老模型的数和方案 v2 的建议值定，不是量出来的）。
 */
export const LV2 = deepFreeze({
  note: '起点、待校准：第一版建议值，11-13 前后拿两周影子数据和老曲线并排校准',
  substepMin: 10,
  maxSubsteps: 300,
  maxRecords: 400, // 状态里留最近多少条原因记录（滚动，老的挤掉；文件里另有一份按大小滚动）
  minAmp: 0.002, // 比这小的一笔不算变化：不生效、不记
  dropBelow: 0.002, // 一个原因的贡献回落到这以下（而且已经过了峰）就不再算「起作用」，记录还在
  base: {
    sleepPressure: D.sleepy.base, longingOwner: D.longing.base, longingSister: D.longing.base, curiositySlow: D.curiosity.base,
    curiosityImpulse: 0, stress: D.stress.base, satisfaction: D.satisfaction.base, alert: D.alert.base, boredom: D.boredom.base,
    createUrge: D.createUrge.base, pride: D.pride.base, grievance: D.grievance.base, security: D.security.home,
    longingFish: D.longing.base, longingSanmei: D.longing.base, // 2026-12-16 照原来那格
  },
  // 每个变量自己的时间尺度：rise = 一阶延迟的时间常数（分钟，0 = 立刻到），halfLife = 回落半衰期（分钟，沿用老模型）。
  // 峰值时间 ≈ ln(kr/kd)/(kr−kd)：压力约 30 分钟、委屈约 36 分钟、被在乎约 55 分钟、警觉约 2 分钟。
  channel: {
    stress: { rise: 10, halfLife: D.stress.halfLifeMin }, // Dickerson & Kemeny 2004：峰值 21～40 分钟
    grievance: { rise: 10, halfLife: D.grievance.halfLifeMin },
    security: { rise: 20, halfLife: D.security.halfLifeMin }, // 被在乎是慢慢踏实下来的
    satisfaction: { rise: 5, halfLife: D.satisfaction.halfLifeMin },
    pride: { rise: 3, halfLife: D.pride.halfLifeMin },
    alert: { rise: 0.5, halfLife: D.alert.halfLifeMin }, // 被叫到是一下子的事
    curiosityImpulse: { rise: 1, halfLife: D.curiosity.impulseHalfLifeMin },
    curiositySlow: { rise: 5, halfLife: 240 },
    createUrge: { rise: 10, halfLife: D.createUrge.halfLifeMin },
    boredom: { rise: 5, halfLife: 120 }, // 解闷是暂时的：刷到新东西松一阵，过两小时又闲回来
    longingOwner: { rise: 2, halfLife: 60 },
    longingSister: { rise: 2, halfLife: 60 },
    longingFish: { rise: 2, halfLife: 60 }, longingSanmei: { rise: 2, halfLife: 60 }, // 2026-12-16 照原来那格
    sleepPressure: { rise: 0, halfLife: D.sleepy.asleepHalfLifeMin },
  },
  // 时间本身也是原因（tonic）：没联系就想、醒着就困、闲着就无聊。perHour 沿用老模型的涨速；endHalfLife = 这段结束后（说上话了 / 睡着了）退得多快
  drive: {
    longingOwner: { perHour: D.longing.perHour, graceMin: D.longing.graceMin, endHalfLife: 15, rateKey: 'longing' },
    longingSister: { perHour: D.longing.perHour, graceMin: D.longing.graceMin, endHalfLife: 15, rateKey: 'longing' },
    longingFish: { perHour: D.longing.perHour, graceMin: D.longing.graceMin, endHalfLife: 15, rateKey: 'longing' }, // 2026-12-16 照原来那格
    longingSanmei: { perHour: D.longing.perHour, graceMin: D.longing.graceMin, endHalfLife: 15, rateKey: 'longing' },
    boredom: { perHour: D.boredom.perHour, awakeOnly: true, endHalfLife: D.boredom.asleepHalfLifeMin, rateKey: 'boredom' },
    curiositySlow: { perHour: D.curiosity.boredPerHour, awakeOnly: true, endHalfLife: 240, rateKey: 'curiosity' },
    sleepPressure: { perHour: D.sleepy.awakePerHour, awakeOnly: true, endHalfLife: D.sleepy.asleepHalfLifeMin },
  },
  boredomRamp: D.boredom.noveltyRamp, // 刚见过新东西闲得慢、12 小时没有闲得快（老模型的做法）
  // 饱和（一阶结合）：往上这一笔 = (1−当前)·(1−e^(−x/(1−基线)))；往下 = 当前·(1−e^(−x/max(基线, downRef)))；x = 原始量 × 其余因子
  sat: { downRef: 0.3 },
  // 适应（Rankin 等 2009）：倍数 = floor + (1−floor)·decay^最近次数，次数按 halfLifeMin 衰减（性格 halfLife.habit 再乘）
  habit: { decay: D.habit.decay, floor: D.habit.floor, halfLifeMin: D.habit.halfLifeMin },
  mod: {
    sleepDebtNeg: 0.6, // 负面冲击 ×(1+0.6·d)，d = 1 − e^(−欠的觉/6 小时)（方案 3.1；Yoo 2007）
    sleepDebtReward: 0.3, // 满足 ×(1+0.3·d)（方案 3.1；Gujar 2011，凭记忆）
    debtScaleH: 6,
    buffer: 0.5, // 社会性压力 ×(1−0.5·B)（方案第四节；Heinrichs 2003）
    warmthHalfLifeMin: 45, // 「余温」：被哄 / 被撒娇 / 说上话以后 45 分钟半衰期
    securityBuffer: 0.5, // 心里踏实（被在乎高于 0.5）也算一点缓冲：B = 1 − (1−余温)(1 − 0.5·踏实度)
    stressDamp: 1.2, // 好奇 / 创作往上 ×e^(−1.2·压力偏离基线)（老模型耦合矩阵）
    stressDampVars: ['curiosityImpulse', 'curiositySlow', 'createUrge'],
  },
  // 谁的事分量多大（老模型 appraisal.source），亲近度给「余温」用（bonds.js 以后能接，先用常数）
  source: D.appraisal.source,
  close: { owner: 1, sister: 0.8, group: 0.15 },
  sleep: {
    mainMinH: D.sleepy.mainSleepMinH, mainMaxH: D.sleepy.mainSleepMaxH, learnDays: D.sleepy.learnDays, minNights: 3,
    defaultNeedH: 8, // 没有足够作息记录时，当她需要 8 小时
    payback: 1 / 3, // 多睡的部分按 1/3 还债（Banks 2010，凭记忆；一晚补觉还不清）
    awakeHalfLifeDays: 5, // 醒着时债按 5 天半衰期淡（身体慢慢适应，不是还清）
    defaultOnsetH: 24.5, // 平时几点睡（没有记录时，0:30；> 24 表示过了午夜）
    lateByH: 1, // 比平时晚 1 小时以上算「睡得晚」
    shortByH: 0.75, // 比需要的少 45 分钟以上算「没睡够」
  },
  mood: { stress: D.stress.moodBaseGain, satisfaction: D.satisfaction.moodGain, createUrge: D.createUrge.moodGain },
  weather: D.weather,
  neglect: D.security.neglect, // 她发了等不到回音：等满 2 小时起，被在乎的落点往下沉，6 小时沉到 −0.25（老模型的数）
  utcOffsetMin: D.utcOffsetMin,
  // 两人在 PERSONAS（hormones.js）之外，lv2 自己多的性格参数
  persona: {
    // 姐姐本人（M22，10-31）：「别攒得太狠，我嘴硬，憋了也不一定说」→ 压力每一笔退得快一点（半衰期 ×0.75）、冲得低一点（×0.85），
    // 所以连着几件事叠起来没那么高。攒到偏高时控制台的原因记录里看得见，不通过她的嘴，也不加上限。
    sister: { gain: { stress: 0.85 }, halfLife: { stress: 0.75 }, close: { owner: 0.9, sister: 1, group: 0.1 } },
    fish: {},
    // 2026-12-16 初值，往后看她自己：白珑沉稳，压力一笔冲得低一点、退得快一点（比姐姐轻）；亲近先按姐姐那样对家里人近、对群里远。
    sanmei: { gain: { stress: 0.9 }, halfLife: { stress: 0.8 }, close: { owner: 0.9, sister: 0.9, group: 0.15 } },
    default: {},
  },
});

/**
 * 通路表：事件 → 哪几条通路 → 各自的原始量（直接取老模型的事件表，所以跟老曲线可比）。
 * cls：social- 社会性的负面（缺觉放大、被缓冲）、threat 非社会的出错（缺觉放大）、social+ / reward 好事；
 * sense：性格的察觉敏感度键；src：按「谁」乘来源分量；habitOn：只有这几项受适应（其余不适应）；habit:false 整条不适应；
 * warmth：这件事留下多少「余温」（缓冲后面的压力）；say / sayN：原因记录的人话（{who} 谁、{n} 几次）。
 */
export const PATHWAYS = deepFreeze({
  hush: { cls: 'social-', effects: { stress: D.stress.hushed, grievance: D.grievance.hush }, habitOn: ['stress'], say: '被说别吵', sayN: '被说了{n}次别吵' },
  fail: { cls: 'threat', effects: { stress: D.stress.fail }, say: '出了错', sayN: '接连出错{n}次' },
  scold: { cls: 'social-', src: true, sense: 'scold', effects: AP.scold, say: '被凶了', sayN: '被凶了{n}次' },
  cold: { cls: 'social-', src: true, sense: 'cold', effects: AP.cold, say: '被冷落', sayN: '被冷落了{n}次' },
  praise: { cls: 'social+', src: true, sense: 'praise', effects: AP.praise, warmth: 0.3, say: '被{who}夸', sayN: '被{who}夸了{n}次' },
  comfort: { cls: 'social+', src: true, sense: 'comfort', effects: AP.comfort, warmth: 1, say: '被{who}哄', sayN: '被{who}哄了{n}次' },
  coquette: { cls: 'social+', src: true, sense: 'coquette', effects: AP.coquette, warmth: 1, say: '{who}撒娇', sayN: '{who}撒娇了{n}次' },
  interest: { cls: 'reward', src: true, sense: 'interest', effects: AP.interest, say: '聊到喜欢的', sayN: '聊到喜欢的{n}次' },
  recognized: { cls: 'reward', src: true, effects: AP.recognized, say: '作品被认可', sayN: '作品被认可{n}次' },
  contactOwner: { cls: 'social+', habit: false, effects: { satisfaction: D.satisfaction.fromOwner, boredom: D.boredom.ownerChat }, warmth: 0.5, say: '跟老大说上话', sayN: '跟老大说上话{n}回' },
  contactSister: { cls: 'social+', habit: false, effects: { boredom: D.boredom.ownerChat }, warmth: 0.5, say: '跟{who}说上话', sayN: '跟{who}说上话{n}回' },
  replyFast: { cls: 'social+', habitOn: ['security'], effects: { security: D.security.fastReply, satisfaction: 0.03 }, say: '老大回得快', sayN: '老大回得快{n}次' },
  replyNormal: { cls: 'social+', habit: false, effects: { security: D.security.normalReply }, say: '等到了回音', sayN: '等到回音{n}次' },
  replySlow: { cls: 'social-', habit: false, effects: { security: D.security.slowReply }, say: '等了好久才等到回音', sayN: '{n}次等了好久才等到回音' },
  initiated: { cls: 'social+', habitOn: ['security'], effects: { security: D.security.initiated, satisfaction: 0.04 }, say: '老大主动来找', sayN: '老大主动来找了{n}次' },
  mention: { cls: 'reward', effects: { alert: D.alert.mentioned }, say: '被叫到', sayN: '被叫到{n}次' },
  novelty: {
    cls: 'reward', effects: { curiosityImpulse: D.curiosity.novelty, curiositySlow: D.curiosity.noveltyEasesBoredom, boredom: D.boredom.novelty, createUrge: D.createUrge.noveltyMatch },
    say: '刷到新东西', sayN: '刷到{n}次新东西',
  },
  explored: { cls: 'reward', habit: false, effects: { curiositySlow: D.curiosity.exploredSlow, curiosityImpulse: D.curiosity.exploredImpulse, boredom: D.boredom.explored }, say: '逛完一圈', sayN: '逛了{n}圈' },
  pleasant: { cls: 'reward', effects: { satisfaction: D.satisfaction.pleasant }, say: '聊得开心', sayN: '聊得开心{n}回' },
  interrupted: { cls: 'social-', habitOn: ['grievance'], effects: { grievance: D.grievance.interrupted, stress: 0.04 }, say: '话被打断', sayN: '话被打断{n}次' },
  misunderstood: { cls: 'social-', habitOn: ['grievance'], effects: { grievance: D.grievance.misunderstood, security: -0.04 }, say: '被误会', sayN: '被误会了{n}次' },
  'created-tidbit': { cls: 'reward', habitOn: ['pride'], effects: D.created.tidbit, say: '写了碎碎念', sayN: '写了{n}条碎碎念' },
  'created-diary': { cls: 'reward', habitOn: ['pride'], effects: D.created.diary, say: '写了日记', sayN: '写了{n}篇日记' },
  'created-novel': { cls: 'reward', habitOn: ['pride'], effects: D.created.novel, say: '写完一节小说', sayN: '写完{n}节小说' },
  'created-work': { cls: 'reward', habitOn: ['pride'], effects: D.created.work, say: '写完一篇作品', sayN: '写完{n}篇作品' },
  'created-book': { cls: 'reward', habitOn: ['pride'], effects: D.created.book, say: '读完一本书', sayN: '读完{n}本书' },
  reading: { cls: 'reward', effects: { boredom: D.reading.boredom }, say: '读了会儿书', sayN: '读了{n}段书' },
  tea: { cls: 'reward', effects: D.tea, say: '喝了下午茶', sayN: '喝了{n}回下午茶' },
  posted: { cls: 'reward', habitOn: ['pride'], effects: { pride: D.pride.posted, createUrge: -0.15 }, say: '发了说说', sayN: '发了{n}条说说' },
  peeked: { cls: 'reward', habit: false, effects: { longingOwner: D.longing.peekRelief, boredom: D.boredom.peeked }, say: '看了一眼老大在干嘛', sayN: '看了{n}眼老大在干嘛' },
  napped: { cls: 'reward', habit: false, effects: { sleepPressure: D.sleepy.napRelief, boredom: D.boredom.napped }, say: '打了个盹', sayN: '打了{n}个盹' },
  moved: { cls: 'reward', effects: { createUrge: D.createUrge.moved }, say: '被什么触动了', sayN: '被触动了{n}回' },
  readGood: { cls: 'reward', effects: { createUrge: D.createUrge.readGood }, say: '读到好东西', sayN: '读到{n}回好东西' },
  // 2026-11-06 五感（src/senses-appraisal.js，影子）：sense-<感受> 是她自己说的那层（正是负由她的话定），sense-0-<L0> 是先天的一小层
  // （只认物理性质：突然、响、浓、冷热、压、新旧，不认是什么东西），sense-L-<方向> 是她一次次评价练出来的偏向。负面的都不涨被在乎。
  // 熟了、喜好由 senses 那边算好、作为调节因子带进来（f.habit / f.liking / f.familiar），这里不再叠 lv2 自己的适应（habit:false）。
  'sense-warm': { cls: 'reward', habit: false, effects: { satisfaction: 0.12, security: 0.08, stress: -0.06 }, say: '看到 / 听到 / 碰到觉得暖的', sayN: '{n}回觉得暖' },
  'sense-fun': { cls: 'reward', habit: false, effects: { satisfaction: 0.12, boredom: -0.1 }, say: '觉得开心好笑的', sayN: '{n}回觉得好笑' },
  'sense-moved': { cls: 'reward', habit: false, effects: { satisfaction: 0.06, security: 0.04, createUrge: 0.1 }, say: '被触动了', sayN: '被触动了{n}回' },
  'sense-calm': { cls: 'reward', habit: false, effects: { stress: -0.08, satisfaction: 0.05 }, say: '觉得美、平静', sayN: '{n}回觉得平静' },
  'sense-hype': { cls: 'reward', habit: false, effects: { alert: 0.12, curiosityImpulse: 0.1, satisfaction: 0.06 }, say: '觉得带劲、好听', sayN: '{n}回觉得带劲' },
  'sense-tasty': { cls: 'reward', habit: false, effects: { satisfaction: 0.1 }, say: '觉得香、好吃', sayN: '{n}回觉得好吃' },
  'sense-curious': { cls: 'reward', habit: false, effects: { curiosityImpulse: 0.12 }, say: '觉得好奇', sayN: '{n}回觉得好奇' },
  'sense-scared': { cls: 'threat', habit: false, effects: { stress: 0.12, alert: 0.2 }, say: '害怕', sayN: '害怕了{n}回' },
  'sense-sad': { cls: 'threat', habit: false, effects: { stress: 0.08, satisfaction: -0.06 }, say: '看着 / 听着难过', sayN: '{n}回觉得难过' },
  'sense-yuck': { cls: 'threat', habit: false, effects: { stress: 0.08, satisfaction: -0.08 }, say: '觉得厌恶、受不了', sayN: '{n}回觉得厌恶' },
  'sense-annoyed': { cls: 'threat', habit: false, effects: { stress: 0.06, satisfaction: -0.06, alert: 0.04 }, say: '觉得烦', sayN: '{n}回觉得烦' },
  'sense-offended': { cls: 'threat', habit: false, effects: { grievance: 0.12, stress: 0.06, security: -0.03 }, say: '觉得被冒犯', sayN: '{n}回觉得被冒犯' },
  'sense-L-approach': { cls: 'reward', habit: false, effects: { satisfaction: 0.04, curiosityImpulse: 0.03 }, say: '喜欢惯了的东西，自己想凑近', sayN: '{n}回自己想凑近' },
  'sense-L-avoid': { cls: 'threat', habit: false, effects: { stress: 0.05 }, say: '嫌惯了的东西，自己想躲', sayN: '{n}回自己想躲' },
  'sense-0-avoid': { cls: 'threat', habit: false, effects: { stress: 0.04 }, say: '身体上躲（烫、冰、疼）', sayN: '{n}回身体上躲' },
  'sense-0-startle': { cls: 'threat', habit: false, effects: { alert: 0.15, stress: 0.03 }, say: '一惊', sayN: '惊了{n}下' },
  'sense-0-comfort': { cls: 'reward', habit: false, effects: { stress: -0.04 }, say: '身上暖和、压得舒服', sayN: '{n}回身上舒服' },
  'sense-0-familiar': { cls: 'reward', habit: false, effects: { stress: -0.02 }, say: '见惯了的', sayN: '{n}回见惯了' },
  'sense-0-curious': { cls: 'reward', habit: false, effects: { curiosityImpulse: 0.05 }, say: '新东西多看一眼', sayN: '{n}回多看一眼' },
  'sense-0-arouse': { cls: 'reward', habit: false, effects: { alert: 0.1 }, say: '快、响、浓，被带起来', sayN: '{n}回被带起来' },
  // 2026-11-06 说梗难为情（影子，src/meme-shy-shadow.js）：她自己给分的梗说出口，心跳快一下。分数、当着谁、说多了淡都算好了，作为 strength 带进来；时间尺度每人自己的（姐姐短），不走变量的半衰期。
  shy: { cls: 'social-', habit: false, effects: { alert: 0.3, stress: 0.08 }, say: '说了个有点不好意思的梗', sayN: '{n}回说了有点不好意思的梗' },
});

/** 合并覆盖参数（测试 / 校准用）。 */
export function lv2Cfg(over) {
  if (over && over.__lv2) return over;

  return Object.assign(mergeCfg(over || {}, LV2), { __lv2: true });
}

function personaOf(name, L) {
  const p = PERSONAS[name] || PERSONAS.default;
  const x = L.persona[name] || {};
  const pick = (tbl, k) => {
    if (Number.isFinite(tbl?.[k])) return tbl[k];

    return Number.isFinite(tbl?.all) ? tbl.all : 1;
  };

  return {
    gain: (k) => pick(p.gain, slotTpl(k)) * pick(x.gain, slotTpl(k)), // 2026-12-16 新加的想念格照原来那格
    hl: (k) => pick(p.halfLife, k) * pick(x.halfLife, k),
    rate: (k) => pick(p.rate, k),
    sense: (k) => (Number.isFinite(p.sense?.[k]) ? p.sense[k] : 1),
    src: (who) => (Number.isFinite(p.source?.[who]) ? p.source[who] : 1),
    misc: (k) => (Number.isFinite(p.misc?.[k]) ? p.misc[k] : 1),
    close: (who) => num(x.close?.[who], num(L.close[who], who === 'fish' || who === 'sanmei' ? num(x.close?.sister, num(L.close.sister, 0)) : 0)), // 家里新加的那格照姐妹那格
  };
}

// ── 一笔变化的形状：一阶延迟上去，按半衰期回落（峰值归一成 1）────────────
const kOf = (rise, hl) => {
  const kd = Math.LN2 / Math.max(1e-6, hl);

  if (!(rise > 0.01)) return { kd, kr: Infinity, tp: 0, norm: 1 };

  let kr = 1 / rise;

  if (Math.abs(kr - kd) < 1e-6) kr *= 1.001;

  const tp = Math.log(kr / kd) / (kr - kd);

  return { kd, kr, tp, norm: Math.exp(-kd * tp) - Math.exp(-kr * tp) };
};

/** 一笔变化 dtMin 分钟后到了峰值的几成（0～1）。 */
export function pulseShape(dtMin, rise, hl) {
  if (!(dtMin >= 0)) return 0;

  const k = kOf(rise, hl);

  if (k.kr === Infinity) return Math.exp(-k.kd * dtMin);

  return (Math.exp(-k.kd * dtMin) - Math.exp(-k.kr * dtMin)) / k.norm;
}

/** 几分钟到峰。 */
export const peakMinOf = (rise, hl) => kOf(rise, hl).tp;

/** 一个原因在 t 时刻的贡献。 */
export function contribution(c, t) {
  if (c.type === 'pulse') return c.amp * pulseShape((t - c.at) / MIN, c.rise, c.hl);

  return num(c.value);
}

/** 变量 v 在 t 时刻的原始水平（不截）：基线 + Σ 原因贡献。 */
function rawLevel(st, v, t, L) {
  let s = L.base[v];

  for (const c of st.causes) if (c.var === v) s += contribution(c, t);

  return s;
}

/** 还在路上的量（还没到峰的那部分）：饱和要把它算进去，不然连着几件事会冲过头。 */
function inflight(st, v, t) {
  let s = 0;

  for (const c of st.causes) {
    if (c.var !== v || c.type !== 'pulse') continue;

    const dt = (t - c.at) / MIN;

    if (dt < peakMinOf(c.rise, c.hl)) s += c.amp * (1 - pulseShape(dt, c.rise, c.hl));
  }

  return s;
}

// 2026-11-27：缺觉的分量按身体核心的（眼下欠的 + 一半长期缺的），半小时内同步过就用它；原来 lv2 自己另算一份，姐姐身上欠 13 小时这边只记 1.9，缺觉让人毛躁、易委屈一直按「没怎么缺」算
const debtHOf = (st) => { const b = st.sleep?.body; return b && st.t - num(b.at) < 30 * 60e3 ? num(b.debtH) + 0.5 * num(b.chronicH) : num(st.sleep?.debtH); };
const debtOf = (st, L) => 1 - Math.exp(-Math.max(0, debtHOf(st)) / L.mod.debtScaleH);

/** 负面的那一面：压力 / 委屈往上，被在乎 / 满足 / 成就感往下。 */
const isNegative = (v, raw) => ((v === 'stress' || v === 'grievance') && raw > 0) || ((v === 'security' || v === 'satisfaction' || v === 'pride') && raw < 0);

// ── 原因记录 ──────────────────────────────────────────────────────────────
function pushRecord(st, L, rec) {
  st.seq = num(st.seq) + 1;
  const r = { id: st.seq, ...rec };
  st.records.push(r);

  if (st.records.length > L.maxRecords) st.records.splice(0, st.records.length - L.maxRecords);

  st._new?.push(r);

  return r;
}

/** 一笔 pulse：算调节因子、写原因记录、挂上原因。返回记录（太小不算返回 null）。 */
function addPulse(st, L, P, { ev, path, v, raw, f0 = {}, who, shape }) { // shape：{ rise, halfLife }，这一笔自己的时间尺度（说梗难为情：脸红很短），没有就用变量自己的
  const p = PATHWAYS[path] || { cls: '' };
  const {t} = st;
  const base = L.base[v];
  const f = { ...f0, persona: P.gain(v) };
  const info = {};
  const neg = isNegative(v, raw);
  const d = debtOf(st, L);

  if (neg && (p.cls === 'social-' || p.cls === 'threat')) f.sleepDebt = 1 + L.mod.sleepDebtNeg * d;
  else if (!neg && raw > 0 && v === 'satisfaction') f.sleepDebt = 1 + L.mod.sleepDebtReward * d;

  if (f.sleepDebt !== undefined) info.debtH = r4(debtHOf(st));

  if (neg && p.cls === 'social-') {
    const sec = rawLevel(st, 'security', t, L);
    const secHigh = Math.max(0, sec - 0.5) / 0.5;
    const warm = clamp01(num(st.warmth?.level));
    const B = 1 - (1 - warm) * (1 - L.mod.securityBuffer * clamp01(secHigh));
    f.buffer = 1 - L.mod.buffer * B;
    info.warmth = r4(warm);
    info.warmFrom = st.warmth?.who || '';
    info.security = r4(sec);
  }

  if (raw > 0 && L.mod.stressDampVars.includes(v)) {
    f.stressDamp = Math.exp(-L.mod.stressDamp * Math.max(0, rawLevel(st, 'stress', t, L) - L.base.stress));
  }

  const before = rawLevel(st, v, t, L);
  const Leff = clamp01(before + inflight(st, v, t));
  let x = Math.abs(raw);

  for (const k of Object.values(f)) x *= k;

  const room = raw > 0 ? 1 - Leff : Leff; // 往上还能涨的 / 往下还能降的
  const scale = raw > 0 ? Math.max(1e-6, 1 - base) : Math.max(base, L.sat.downRef);
  f.sat = x > 1e-12 ? room * (1 - Math.exp(-x / scale)) / x : 0;
  const amp = Math.sign(raw) * x * f.sat;

  if (!(Math.abs(amp) >= L.minAmp)) return null;

  const ch = shape || L.channel[v];
  const hl = shape ? ch.halfLife : ch.halfLife * P.hl(v);
  const tp = peakMinOf(ch.rise, hl);
  const rec = pushRecord(st, L, {
    at: t, ev, path, var: v, kind: 'pulse', ...(who ? { who } : {}),
    raw: r4(raw), f: Object.fromEntries(Object.entries(f).map(([k, x]) => [k, r4(x)])), info,
    amp: r4(amp), before: r4(before), after: r4(before + amp),
    peakAt: Math.round(t + tp * MIN), backAt: Math.round(t + (tp + hl * Math.log2(10)) * MIN), // 回落到这一笔的一成
  });
  st.causes.push({ id: rec.id, rec: rec.id, type: 'pulse', var: v, path, at: t, amp, rise: ch.rise, hl, ...(who ? { who } : {}) });

  return rec;
}

/** 走一条通路：每个变量各一笔。strength 0 / 性格对这类不敏感（sense 0）时什么都不发生，也不记。 */
function fire(st, L, P, pathId, { strength = 1, who, mult = {}, ev = pathId } = {}) {
  const p = PATHWAYS[pathId];
  const s = clamp01(+strength);

  if (!p || !(s > 0)) return;

  const sense = p.sense ? P.sense(p.sense) : 1;

  if (!(sense > 0)) return;

  const src = p.src ? num(L.source[who], 1) * P.src(who) : 1;
  const n = num(st.hab[pathId]);
  const hf = p.habit === false ? 1 : L.habit.floor + (1 - L.habit.floor) * L.habit.decay ** n;
  let any = false;

  for (const [v, a] of Object.entries(p.effects)) {
    const m = mult[v] ?? 1;
    const raw = a * m;

    if (!raw || !L.channel[v]) continue;

    const useHab = p.habit !== false && (!p.habitOn || p.habitOn.includes(v));
    const f0 = { strength: s };

    if (p.src) f0.source = src;

    if (p.sense) f0.sense = sense;

    if (useHab) f0.habit = hf;

    if (addPulse(st, L, P, { ev, path: pathId, v, raw, f0, who })) any = true;
  }

  if (p.habit !== false && any) st.hab[pathId] = n + 1;

  if (p.warmth && who && who !== 'group') {
    const add = p.warmth * s * P.close(who);
    const w = clamp01(num(st.warmth?.level));
    st.warmth = { level: 1 - (1 - w) * (1 - add), who, at: st.t };
  }
}

// ── tonic：时间本身的原因 ─────────────────────────────────────────────────
function tonicOf(st, v) {
  return st.causes.find((c) => c.type === 'tonic' && c.var === v && !c.ended);
}

/** 开一段新的 tonic（从 from 起开始攒）。已有一段还没开始攒的，只把起点挪后，不另记。 */
function startTonic(st, L, P, v, from, ev, who) {
  const cur = tonicOf(st, v);

  if (cur && cur.value < L.minAmp) { cur.from = Math.max(cur.from, from);

 return; }

  if (cur) endTonic(st, L, P, v, ev);

  const rec = pushRecord(st, L, { at: st.t, ev, path: `${v}-drive`, var: v, kind: 'tonic', ...(who ? { who } : {}), from, before: r4(rawLevel(st, v, st.t, L)), after: r4(rawLevel(st, v, st.t, L)), amp: 0 });
  st.causes.push({ id: rec.id, rec: rec.id, type: 'tonic', var: v, path: `${v}-drive`, from, value: 0, ended: 0, ...(who ? { who } : {}) });
}

/** 这段攒的结束了（说上话 / 睡着了）：攒下的量按 endHalfLife 退，记一笔。 */
function endTonic(st, L, P, v, ev) {
  const cur = tonicOf(st, v);

  if (!cur) return;

  if (cur.value < L.minAmp) return; // 还没攒起来：不算结束，下一段 startTonic 只把起点挪后（聊天一来一回不刷原因记录）

  const endHl = L.drive[v].endHalfLife * P.hl(v);
  cur.ended = st.t;
  cur.endHl = endHl;
  const before = rawLevel(st, v, st.t, L);
  const rec = pushRecord(st, L, {
    at: st.t, ev, path: `${v}-drive`, var: v, kind: 'tonic-end', ofId: cur.id, from: cur.from, ...(cur.who ? { who: cur.who } : {}),
    amp: r4(-cur.value), before: r4(before), after: r4(before - cur.value), backAt: Math.round(st.t + endHl * Math.log2(10) * MIN),
  });
  cur.rec = rec.id;
}

// ── shift：水平量挪落点（心情、天气、等不到回音）────────────────────────
function setShift(st, L, P, src, v, target, ev) {
  const cur = st.causes.find((c) => c.type === 'shift' && c.var === v && c.path === src);
  const tgt = num(target);

  if (!cur) {
    if (Math.abs(tgt) < L.minAmp) return;

    const rec = pushRecord(st, L, { at: st.t, ev, path: src, var: v, kind: 'shift', target: r4(tgt), before: r4(rawLevel(st, v, st.t, L)), after: r4(rawLevel(st, v, st.t, L) + tgt) });
    st.causes.push({ id: rec.id, rec: rec.id, type: 'shift', var: v, path: src, target: tgt, value: 0, hl: L.channel[v].halfLife * P.hl(v) });

    return;
  }

  if (Math.abs(tgt - cur.target) < 0.01) { cur.target = tgt;

 return; }

  const rec = pushRecord(st, L, { at: st.t, ev, path: src, var: v, kind: 'shift', ofId: cur.id, target: r4(tgt), was: r4(cur.target), before: r4(rawLevel(st, v, st.t, L)), after: r4(rawLevel(st, v, st.t, L) - cur.value + tgt) });
  cur.target = tgt;
  cur.rec = rec.id;
}

// ── 睡眠债 ────────────────────────────────────────────────────────────────
const median = (xs) => {
  const s = [...xs].sort((a, b) => a - b);

  return s.length === 0 ? null : (s.length % 2 ? s[(s.length - 1) / 2] : (s[s.length / 2 - 1] + s[s.length / 2]) / 2);
};

/** 当地钟点（过了午夜的算 24+，方便比较「几点睡」）。 */
export function onsetHour(ms, utcOffsetMin = LV2.utcOffsetMin) {
  const h = ((((ms + utcOffsetMin * MIN) % DAY) + DAY) % DAY) / HOUR;

  return h < 12 ? h + 24 : h;
}

const isMain = (e, L) => {
  const h = (e.wake - e.sleep) / HOUR;

  return h >= L.sleep.mainMinH && h <= L.sleep.mainMaxH;
};

/** 需要睡多久：最近 learnDays 天主睡眠时长的中位数（不含 except）；不够 minNights 晚用默认。 */
export function sleepNeedH(log, now, L = LV2, except = null) {
  const xs = (log || []).filter((e) => e !== except && isMain(e, L) && now - e.wake <= L.sleep.learnDays * DAY).map((e) => (e.wake - e.sleep) / HOUR);

  return xs.length >= L.sleep.minNights ? median(xs) : L.sleep.defaultNeedH;
}

function wakeUp(st, L, ev) {
  const s = st.sleep;
  const {t} = st;

  if (!s.asleep) return;

  s.asleep = false;

  if (s.since && t > s.since) {
    const e = { sleep: s.since, wake: t };
    s.log = [...s.log, e].filter((x) => t - x.wake <= (L.sleep.learnDays + 1) * DAY).slice(-60);

    if (isMain(e, L)) {
      const need = sleepNeedH(s.log, t, L, e);
      const got = (t - s.since) / HOUR;
      const was = num(s.debtH);
      const delta = got < need ? need - got : -(got - need) * L.sleep.payback;
      s.debtH = Math.max(0, was + delta);
      pushRecord(st, L, {
        at: t, ev, path: 'sleepDebt', var: 'sleepDebt', kind: 'sleep', sleptH: r4(got), needH: r4(need), onset: r4(onsetHour(s.since, L.utcOffsetMin)),
        before: r4(was), after: r4(s.debtH), amp: r4(s.debtH - was),
      });
    }
  }

  s.since = 0;
}

// ── 推进 ──────────────────────────────────────────────────────────────────
function advanceOnce(st, to, L, P) {
  const dtMin = (to - st.t) / MIN;

  if (!(dtMin > 0)) return;

  const W = { boredomRate: 0, securityShift: 0, ...L.weather[st.weather] };

  // tonic：没结束的按涨速 × 饱和攒；结束了的按 endHalfLife 退
  for (const c of st.causes) {
    if (c.type !== 'tonic') continue;

    const dr = L.drive[c.var];

    if (c.ended) { c.value = relax(c.value, 0, dtMin, c.endHl); continue; }

    if (dr.awakeOnly && st.sleep.asleep) continue;

    const growMin = Math.max(0, to - Math.max(st.t, c.from)) / MIN;

    if (!(growMin > 0)) continue;

    let rate = dr.perHour * (dr.rateKey ? P.rate(dr.rateKey) : 1);

    if (c.var === 'boredom') {
      const ramp = L.boredomRamp;
      const since = clamp01((st.t - (st.lastNovelty || st.t)) / HOUR / ramp.hours);
      rate *= (ramp.minMult + (ramp.maxMult - ramp.minMult) * since) * Math.max(0, 1 + W.boredomRate);
    }

    if (L.mod.stressDampVars.includes(c.var)) rate *= Math.exp(-L.mod.stressDamp * Math.max(0, rawLevel(st, 'stress', st.t, L) - L.base.stress));

    const lv = clamp01(rawLevel(st, c.var, st.t, L));
    c.value += rate * (growMin / 60) * (1 - lv) / Math.max(1e-6, 1 - L.base[c.var]);
  }

  // shift：等不到回音的落点随等的时间往下沉（真开始沉了才挂上这条原因、记一笔），其余的落点由事件定
  const own = st.peers.owner;
  const nl = L.neglect;
  const sink = own.awaitSince && !st.sleep.asleep ? -nl.drop * clamp01((to - own.awaitSince - nl.graceMin * MIN) / (nl.rampH * HOUR)) : 0;

  if (sink <= -L.minAmp && !st.causes.some((c) => c.type === 'shift' && c.path === 'neglect')) {
    const lv = rawLevel(st, 'security', st.t, L);
    const rec = pushRecord(st, L, { at: Math.max(st.t, own.awaitSince + nl.graceMin * MIN), ev: 'waiting', path: 'neglect', var: 'security', kind: 'shift', target: r4(sink), since: own.awaitSince, before: r4(lv), after: r4(lv), note: `等得越久落点越往下，最多 ${nl.drop}` });
    st.causes.push({ id: rec.id, rec: rec.id, type: 'shift', var: 'security', path: 'neglect', target: sink, value: 0, hl: L.channel.security.halfLife * P.hl('security') });
  }

  for (const c of st.causes) {
    if (c.type !== 'shift') continue;

    if (c.path === 'neglect') c.target = sink;

    c.value = relax(c.value, c.target, dtMin, c.hl);
  }

  // 余温、适应次数、睡眠债（醒着慢慢淡）
  if (st.warmth?.level) st.warmth.level = relax(st.warmth.level, 0, dtMin, L.mod.warmthHalfLifeMin);

  for (const k of Object.keys(st.hab)) {
    st.hab[k] = relax(st.hab[k], 0, dtMin, L.habit.halfLifeMin * P.hl('habit'));

    if (st.hab[k] < 0.01) delete st.hab[k];
  }

  if (!st.sleep.asleep && st.sleep.debtH > 0) st.sleep.debtH = relax(st.sleep.debtH, 0, dtMin, L.sleep.awakeHalfLifeDays * 1440);

  st.t = to;

  // 退得差不多的原因不再算「起作用」（记录留着）
  st.causes = st.causes.filter((c) => {
    if (c.type === 'pulse') return (to - c.at) / MIN < peakMinOf(c.rise, c.hl) || Math.abs(contribution(c, to)) >= L.dropBelow;

    if (c.type === 'tonic') return !c.ended || Math.abs(c.value) >= L.dropBelow;

    return Math.abs(c.target) >= L.minAmp || Math.abs(c.value) >= L.dropBelow;
  });
}

function advance(st, to, L, P) {
  const total = to - st.t;

  if (!(total > 0)) return;

  const n = Math.min(L.maxSubsteps, Math.max(1, Math.ceil(total / (L.substepMin * MIN))));
  const seg = total / n;

  for (let i = 1; i <= n; i += 1) advanceOnce(st, i === n ? to : st.t + seg, L, P);
}

const freshPeer = () => ({ lastContact: 0, lastRelief: 0, lastSent: 0, awaitSince: 0 });

/**
 * 新的 lv2 状态。seed：{ 变量: 水平 }（接上影子时从老模型抄一份当起点；每个偏离基线的量记成一个名叫 seed 的原因，按自己的半衰期退）。
 * sleepLog：[{sleep, wake}] 真实毫秒（学「平时睡多久、几点睡」）。
 */
export function createLv2State({ now = Date.now(), persona = 'default', asleep = false, sleepLog = [], seed = null } = {}, cfg) {
  const L = lv2Cfg(cfg);
  const P = personaOf(persona, L);
  const st = {
    v: 1, persona: PERSONAS[persona] ? persona : 'default', t: now, seq: 0, causes: [], records: [], hab: {},
    warmth: { level: 0, who: '', at: 0 }, peers: { owner: freshPeer(), ...Object.fromEntries(peerSlotsOf(persona).map((s) => [s.slot, freshPeer()])) }, lastNovelty: now, weather: '',
    sleep: {
      asleep: Boolean(asleep), since: asleep ? now : 0, debtH: 0,
      log: (sleepLog || []).filter((e) => e && +e.wake > +e.sleep).map((e) => ({ sleep: +e.sleep, wake: +e.wake })).slice(-60),
    },
  };

  if (seed && typeof seed === 'object') {
    for (const v of varsOf(persona)) {
      const d = num(seed[v], L.base[v]) - L.base[v];

      if (Math.abs(d) < L.minAmp) continue;

      const hl = L.channel[v].halfLife * P.hl(v);
      const rec = pushRecord(st, L, { at: now, ev: 'seed', path: 'seed', var: v, kind: 'seed', amp: r4(d), before: r4(L.base[v]), after: r4(L.base[v] + d), backAt: Math.round(now + hl * Math.log2(10) * MIN) });
      st.causes.push({ id: rec.id, rec: rec.id, type: 'pulse', var: v, path: 'seed', at: now, amp: d, rise: 0, hl });
    }
  }

  startTonic(st, L, P, 'longingOwner', now + L.drive.longingOwner.graceMin * P.misc('longingGrace') * MIN, 'start', 'owner');
  for (const s of peerSlotsOf(persona)) startTonic(st, L, P, s.longKey, now + L.drive[s.longKey].graceMin * P.misc('longingGrace') * MIN, 'start', s.slot);

  if (!st.sleep.asleep) for (const v of ['sleepPressure', 'boredom', 'curiositySlow']) startTonic(st, L, P, v, now, 'start');

  return st;
}

/** 状态文件读回来时补齐（缺的字段用默认，已有的不动）。 */
export function upgradeLv2State(st, cfg) {
  if (!st || typeof st !== 'object' || st.v !== 1) return null;

  st.causes = Array.isArray(st.causes) ? st.causes : [];
  st.records = Array.isArray(st.records) ? st.records : [];
  st.hab = st.hab || {};
  st.warmth = st.warmth || { level: 0, who: '', at: 0 };
  st.peers = st.peers || {};

  for (const p of ['owner', 'sister']) st.peers[p] = { ...freshPeer(), ...st.peers[p] };

  st.sleep = { asleep: false, since: 0, debtH: 0, log: [], ...st.sleep };
  st.seq = num(st.seq, st.records.at(-1)?.id ?? 0);
  splitLv2Slots(st, cfg);

  return st;
}

/**
 * 2026-12-16 想念按人拆开：老状态里缺的那格补上（原来那格的原因一条都不动）。
 * 'copy'（白珑的想二姐）：原来那格「想姐姐们」现在起作用的每个原因各抄一份挂到新格上 → 两格从同一个值起步，往后各走各的；
 * 'half'（大姐、二姐的想三妹）：新开一段「没跟她说上话」的攒，起步攒下的量 = 原来那格离基线那截的一半（新来的人，保守些）。
 * 各记一条 kind:'split' 的原因记录。已经有了就什么都不做。
 */
function splitLv2Slots(st, cfg) {
  const slots = peerSlotsOf(st.persona);

  if (slots.every((s) => st.peers[s.slot] && (s.longKey === slots[0].longKey || st.causes.some((c) => c.var === s.longKey) || st.split?.[s.longKey]))) return;

  const L = lv2Cfg(cfg);
  const P = personaOf(st.persona, L);
  const first = slots[0];

  for (const s of slots) {
    if (s === first) continue;

    st.split = st.split || {};

    if (st.split[s.longKey] || st.causes.some((c) => c.var === s.longKey)) { if (!st.peers[s.slot]) st.peers[s.slot] = freshPeer(); continue; }

    const before = rawLevel(st, first.longKey, st.t, L);
    st.split[s.longKey] = st.t;

    if (s.seed === 'copy') {
      st.peers[s.slot] = { ...freshPeer(), ...st.peers[first.slot] };
      const rec = pushRecord(st, L, { at: st.t, ev: 'split', path: 'split', var: s.longKey, kind: 'split', from: first.longKey, amp: r4(before - L.base[s.longKey]), before: r4(L.base[s.longKey]), after: r4(before), note: '想念按人拆开：从原来那份起步' });

      for (const c of st.causes.filter((x) => x.var === first.longKey)) {
        st.causes.push({ ...structuredClone(c), id: `${rec.id}-${c.id}`, rec: rec.id, var: s.longKey, path: String(c.path).replace(first.longKey, s.longKey), ...(c.type === 'tonic' ? { who: s.slot } : {}) });
      }
    } else {
      st.peers[s.slot] = freshPeer();
      const half = Math.max(0, before - L.base[first.longKey]) / 2;
      const rec = pushRecord(st, L, { at: st.t, ev: 'split', path: `${s.longKey}-drive`, var: s.longKey, kind: 'split', from: st.t, amp: r4(half), before: r4(L.base[s.longKey]), after: r4(L.base[s.longKey] + half), note: '想念按人拆开：新加的这格从原来那份的一半起步' });
      st.causes.push({ id: rec.id, rec: rec.id, type: 'tonic', var: s.longKey, path: `${s.longKey}-drive`, from: st.t + L.drive[s.longKey].graceMin * P.misc('longingGrace') * MIN, value: half, ended: 0, who: s.slot });
    }
  }
}

// ── 事件 ──────────────────────────────────────────────────────────────────
function applyEvent(st, ev, L, P) {
  const E = EVENTS;
  const {type} = ev;
  const interests = ev.interests ? interestList(ev.interests) : [];
  const apOf = () => ev.appraisal || (ev.text ? appraise(ev.text, interests, DEFAULTS) : null);
  const strengthOf = (d = 1) => (Number.isFinite(+ev.strength) && ev.strength !== null ? clamp01(+ev.strength) : d);
  const whoOf = () => (['owner', 'sister', 'group'].includes(ev.from) ? ev.from : 'owner');
  const feelAll = (ap, who) => {
    if (!ap) return;

    // 2026-11-27 老大「委屈、压力不按关键词算，以她们自己的感受为准」：聊天里只认明显的凶（scold 满格）；冷落、轻的责备不再由关键词猜，走她自己记的心情（hormone-feed moodFeelEvents → E.COLD）
    for (const k of ['praise', 'scold', 'comfort', 'interest', 'coquette']) if (ap[k] > 0 && (k !== 'scold' || ap[k] >= 1)) fire(st, L, P, k, { strength: ap[k], who, ev: type });

    if (isHush(ev.text, DEFAULTS) || ap.hush) fire(st, L, P, 'hush', { who, ev: type });
  };

  const contact = (peerName, longKey, pathId) => {
    const peer = st.peers[peerName];
    const fresh = !peer.lastRelief || st.t - peer.lastRelief >= D.longing.contactDedupMin * MIN;

    if (fresh) {
      fire(st, L, P, pathId, { who: peerName, ev: type });
      peer.lastRelief = st.t;
    }

    endTonic(st, L, P, longKey, type);
    startTonic(st, L, P, longKey, st.t + L.drive[longKey].graceMin * P.misc('longingGrace') * MIN, type, peerName);
    peer.lastContact = st.t;
    peer.awaitSince = 0;

    return fresh;
  };

  const sentTo = (peer) => { // 防施压：她自己发的不让任何量涨，只记「从这一轮起在等回音」
    const replying = ev.reply === true || (peer.lastContact > 0 && peer.lastContact >= (peer.lastSent || 0));
    const sameBurst = peer.lastSent > 0 && st.t - peer.lastSent < D.longing.sendBurstMin * MIN;

    if (!replying && !sameBurst && !peer.awaitSince) peer.awaitSince = st.t;

    peer.lastSent = st.t;
  };

  switch (type) {
    case E.SLEEP: {
      if (!st.sleep.asleep) {
        st.sleep.asleep = true;
        st.sleep.since = st.t;

        for (const v of ['sleepPressure', 'boredom', 'curiositySlow']) endTonic(st, L, P, v, type);
      }

      break;
    }

    case E.WAKE: {
      if (st.sleep.asleep) {
        wakeUp(st, L, type);

        for (const v of ['sleepPressure', 'boredom', 'curiositySlow']) startTonic(st, L, P, v, st.t, type);
      }

      break;
    }

    case E.MSG_FROM_OWNER: {
      const peer = st.peers.owner;
      const prevSent = peer.lastSent;
      const prevContact = peer.lastContact;
      const delay = ev.replyDelayMs !== undefined && ev.replyDelayMs !== null && Number.isFinite(+ev.replyDelayMs) && +ev.replyDelayMs >= 0
        ? +ev.replyDelayMs
        : (prevSent > 0 && prevSent > prevContact ? Math.max(0, st.t - prevSent) : null);
      const initiated = typeof ev.initiated === 'boolean'
        ? ev.initiated
        : (delay === null && (!prevSent || st.t - prevSent >= D.security.initiatedAfterMin * MIN));
      const fresh = contact('owner', 'longingOwner', 'contactOwner');
      const sec = D.security;

      if (delay !== null) {
        if (delay <= sec.fastReplyMin * MIN) fire(st, L, P, 'replyFast', { who: 'owner', ev: type });
        else if (delay >= sec.slowReplyH * HOUR) fire(st, L, P, 'replySlow', { who: 'owner', ev: type });
        else fire(st, L, P, 'replyNormal', { who: 'owner', ev: type });
      } else if (initiated && fresh) fire(st, L, P, 'initiated', { who: 'owner', ev: type });

      feelAll(apOf(), 'owner');
      break;
    }

    case E.MSG_FROM_SISTER: { // 2026-12-16 ev.sib 是哪一位：只动她那一格（没写 = 原来那一格）
      const s = slotOfEvent(st.persona, ev);
      contact(s.slot, s.longKey, 'contactSister');
      feelAll(apOf(), 'sister');
      break;
    }

    case E.SENT_TO_OWNER: {
      sentTo(st.peers.owner); // 等不到回音的那条原因在推进时挂上（等满 graceMin 才开始往下沉）
      break;
    }

    case E.SENT_TO_SISTER: {
      sentTo(st.peers[slotOfEvent(st.persona, ev).slot]);
      break;
    }

    case E.GROUP_MSG: {
      if (ev.toMe) feelAll(apOf(), 'group');

      break;
    }

    case E.MENTIONED: { fire(st, L, P, 'mention', { ev: type }); break; }

    case E.NOVELTY: {
      const k = strengthOf();
      const m = Number.isFinite(+ev.interestMatch) && ev.interestMatch !== null
        ? clamp01(+ev.interestMatch)
        : (ev.text && interests.length > 0 ? interestMatch(ev.text, interests) : 0.5);
      const nw = D.curiosity.noveltyWeight;
      const w = nw.min + (nw.max - nw.min) * m;
      fire(st, L, P, 'novelty', { strength: k, ev: type, mult: { curiosityImpulse: w, boredom: w, createUrge: m > 0.5 ? (m - 0.5) * 2 : 0 } });

      if (k >= 0.2) st.lastNovelty = st.t;

      break;
    }

    case E.EXPLORED: { st.lastNovelty = st.t; fire(st, L, P, 'explored', { ev: type }); break; }

    case E.TOOL_FAIL:
    case E.SEND_FAIL: { fire(st, L, P, 'fail', { ev: type }); break; }

    case E.HUSHED: { fire(st, L, P, 'hush', { ev: type, who: ev.from ? whoOf() : undefined }); break; }

    case 'body_sleep': { st.sleep.body = { debtH: num(ev.debtH), chronicH: num(ev.chronicH), at: st.t }; break; } // 2026-11-27 身体核心的睡眠债同步过来

    case E.MOOD: {
      const neg = clamp01(+ev.negative || 0);
      const pos = clamp01(+ev.positive || 0);
      setShift(st, L, P, 'mood', 'stress', L.mood.stress * neg, type);
      setShift(st, L, P, 'mood', 'satisfaction', L.mood.satisfaction * pos, type);
      setShift(st, L, P, 'mood', 'createUrge', L.mood.createUrge * Math.max(neg, pos), type);
      break;
    }

    case E.PLEASANT: { fire(st, L, P, 'pleasant', { ev: type }); break; }

    case E.PRAISED: {
      fire(st, L, P, 'praise', { strength: strengthOf(), who: whoOf(), ev: type });

      if (ev.about === 'work') fire(st, L, P, 'recognized', { strength: strengthOf(), who: whoOf(), ev: type });

      break;
    }

    case E.SCOLDED: { fire(st, L, P, 'scold', { strength: strengthOf(), who: whoOf(), ev: type }); break; }

    case E.COMFORTED: { fire(st, L, P, 'comfort', { strength: strengthOf(), who: whoOf(), ev: type }); break; }

    case E.COLD: { fire(st, L, P, 'cold', { strength: strengthOf(), who: whoOf(), ev: type }); break; }

    case E.TOPIC: { fire(st, L, P, 'interest', { strength: Number.isFinite(+ev.match) ? +ev.match : strengthOf(), who: whoOf(), ev: type }); break; }

    case E.INTERRUPTED: { fire(st, L, P, 'interrupted', { strength: strengthOf(), ev: type }); break; }

    case E.MISUNDERSTOOD: { fire(st, L, P, 'misunderstood', { strength: strengthOf(), ev: type }); break; }

    case E.CREATED: {
      const kind = PATHWAYS[`created-${ev.kind}`] ? ev.kind : 'tidbit';
      fire(st, L, P, `created-${kind}`, { ev: type });
      break;
    }

    case E.READING: { fire(st, L, P, 'reading', { ev: type }); break; }

    case E.TEA: { fire(st, L, P, 'tea', { ev: type }); break; }

    case E.POSTED: { fire(st, L, P, 'posted', { ev: type }); break; }

    case E.PEEKED: { fire(st, L, P, 'peeked', { ev: type }); break; }

    case E.NAPPED: { fire(st, L, P, 'napped', { ev: type }); break; }

    case E.MOVED: { fire(st, L, P, 'moved', { strength: strengthOf(), ev: type }); break; }

    case E.READ_GOOD: { fire(st, L, P, 'readGood', { strength: strengthOf(), ev: type }); break; }

    case E.WEATHER: {
      let kind = weatherKind(ev.kind ?? ev.text ?? ev.condition);
      const tc = Number(ev.tempC);

      if ((!kind || kind === 'clear' || kind === 'gloom') && Number.isFinite(tc)) {
        if (tc <= L.weather.coldBelowC) kind = 'cold';
        else if (tc >= L.weather.hotAboveC) kind = 'hot';
      }

      st.weather = kind;
      setShift(st, L, P, 'weather', 'security', num(L.weather[kind]?.securityShift), type);
      break;
    }

    // 2026-11-06 五感（影子，src/senses-shadow.js）：{ items: [{ path, base, liking, habit, familiar }], note, sense }。
    // 每一项走一条 sense-* 通路；base 是这一层的原始强度，liking / habit / familiar 作为调节因子进原因记录；note 挂在这一笔的每条记录上。
    case 'sense': {
      const seq0 = num(st.seq);

      for (const it of Array.isArray(ev.items) ? ev.items : []) {
        const p = PATHWAYS[it?.path];
        const base = num(it?.base);

        if (!p || !(base > 0)) continue;

        const f0 = { strength: base };

        for (const k of ['liking', 'habit', 'familiar']) if (Number.isFinite(+it[k]) && Math.abs(it[k] - 1) >= 0.005) f0[k] = +it[k];

        for (const [v, a] of Object.entries(p.effects)) if (a && L.channel[v]) addPulse(st, L, P, { ev: type, path: it.path, v, raw: a, f0 });
      }

      for (const r of st.records) if (r.id > seq0) { r.note = String(ev.note || '').slice(0, 160); r.sense = ev.sense; }

      break;
    }

    // 2026-11-06 说梗难为情（影子，src/meme-shy-shadow.js）：{ s, rise, halfLife, note }。note 写她给的几分、当着谁、第几回、当时什么样，挂在这一笔的每条记录上。
    case 'shy': {
      const seq0 = num(st.seq);
      const base = clamp01(num(ev.s));

      if (!(base > 0)) break;

      const shape = { rise: Math.max(0, num(ev.rise)), halfLife: Math.max(0.5, num(ev.halfLife, 5)) };

      for (const [v, a] of Object.entries(PATHWAYS.shy.effects)) addPulse(st, L, P, { ev: type, path: 'shy', v, raw: a, f0: { strength: base }, shape });

      for (const r of st.records) if (r.id > seq0) r.note = String(ev.note || '').slice(0, 160);

      break;
    }

    default: { break;
    } // 贴纸、重复、日出日落、appraisal 等：lv2 先不管（见文件头「没搬过来的」）
  }
}

/**
 * 推进一步（同 hormones.js 的 step 口径）：events 按 at 排序依次放进去，最后推进到 now。不改传进来的 state。
 * 返回 { state, records }：records 是这一步新写的原因记录（也已经进了 state.records）。
 */
export function stepLv2(state, { now = Date.now(), events = [] } = {}, cfg) {
  const L = lv2Cfg(cfg);
  const st = structuredClone(state);
  const P = personaOf(st.persona, L);
  splitLv2Slots(st, L); // 老状态缺了家里哪一格就补上（有了什么都不做）
  const end = Math.max(st.t, num(now, st.t));
  const evs = (events || [])
    .filter((e) => e && e.type)
    .map((e, i) => ({ ...e, at: Math.min(end, Math.max(st.t, Number.isFinite(+e.at) ? +e.at : end)), i }))
    .sort((a, b) => a.at - b.at || a.i - b.i);
  const fresh = [];
  st._new = fresh;

  for (const ev of evs) {
    advance(st, ev.at, L, P);
    applyEvent(st, ev, L, P);
  }

  advance(st, end, L, P);
  delete st._new;

  return { state: st, records: fresh };
}

/**
 * 现在各变量的水平（只读）。原始值 = 基线 + Σ 原因贡献；输出截到 0～1 只是数值安全网，截了的列在 clamped。
 * 另给 sleepy（困 = 睡眠压力 + 老模型的昼夜项，方便跟老曲线比）、curiosity（缓升 + 冲击）、sleepDebtH（欠的觉，小时）。
 */
export function lv2Levels(state, cfg) {
  const L = lv2Cfg(cfg);
  const out = {};
  const clamped = [];

  for (const v of varsOf(state.persona)) {
    const raw = rawLevel(state, v, state.t, L);
    out[v] = clamp01(raw);

    if (raw < -1e-9 || raw > 1 + 1e-9) clamped.push(v);
  }

  out.curiosity = clamp01(out.curiositySlow + out.curiosityImpulse);
  out.sleepy = clamp01(out.sleepPressure + circadian(state.t, state.sleep?.log || [], DEFAULTS));
  out.sleepDebtH = num(state.sleep?.debtH);
  out.clamped = clamped;

  return out;
}

/** 变量 v 的原始水平和各原因的贡献（给 explainState 和测试用）。 */
export function lv2Breakdown(state, v, t = state.t, cfg) {
  const L = lv2Cfg(cfg);
  const parts = state.causes.filter((c) => c.var === v).map((c) => ({ cause: c, contrib: contribution(c, t) }));

  return { base: L.base[v], raw: L.base[v] + parts.reduce((s, x) => s + x.contrib, 0), parts };
}
