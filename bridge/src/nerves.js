// 神经通路图（2026-10-30 老大批准：后面所有生物机制的地基；见 workspace/大脑方案-2026-10-29.md「插入：神经通路图」）。
//
// 诚实说明：这不是神经元级的模拟。一个节点 = 一个脑区 / 器官，只有一个 0～1 的「活动度」，会按半衰期回落到基线；
// 一条通路 = 有方向、有延迟（快路秒级、慢路分钟级）、有符号（兴奋 / 抑制）、有权重的一根线。
// 解剖的大方向照教科书和综述来（每条通路的 why 写了依据），数值（延迟、权重、半衰期）是第一版猜的，靠影子记录校准。
//
// 两种传递：
// - 点对点脉冲：节点被推过阈值就「放一次电」，沿出边各发一个脉冲，按延迟到达、按权重和 atten 衰减；
//   到达兴奋性的边抬高目标的活动度，抑制性的边压低活动度并留下一段会消退的「抑制」（分流抑制：之后进来的兴奋打折扣）。
// - 神经调质广播：多巴胺、去甲肾上腺素、血清素、催产素、皮质醇、乙酰胆碱、褪黑素。不另起一套激素——
//   调质水平 = 从 hormones.js 的 levels() 换算出来的「紧张性」部分（激素层就是广播层）+ 源头核团此刻活动度带来的「相位性」部分；
//   调质改的是一片节点的增益（同样的输入，反应大还是小）。
//
// 快路和慢路（LeDoux 1996 低路 / 高路）：
// - 消息进来：视网膜（读字）/ 耳蜗（听声）→ 丘脑 → 杏仁核 → 脑干 / 下丘脑 → 交感 → 心脏，一两秒内「心里一紧」；
//   低路只认粗特征（这次的「显著度」sal：被凶、别吵、被 @ 这类），所以 thalamus→amygdala 这根线按 sal 打折扣；
// - 慢路：丘脑 → 视觉 / 听觉皮层 → 语言理解区 → 前额叶，十几秒；
// - 她自己（模型）想过之后的理解，用 appraisal 事件接进来（calm / threat / warm）。现在桥接和 sister.mjs 不改，
//   所以先用代理：她回了那个人（sent_to_owner / sent_to_sister / sent_group）= 想过了，用那句话的关键词判断给值；
//   一直没回的，过 autoMs 自己「想明白」一次（力度小一点）。以后妈妈接上真的理解，直接喂 { type: 'appraisal', value, from }。
// - 前额叶 → 杏仁核是抑制通路（Milad & Quirk 2002：腹内侧前额叶经闰细胞压中央核），压下快路：
//   「先心里一紧，想明白了又松下来」。压多压少看性格（persona.pfcInhibit 按来源分：姐姐对外人压得住，对妹妹压不住）。
//
// 赫布学习（她自己的条件反射）：一次刺激带几个「特征」（谁说的、命中的口头禅 / 词表词、命中的兴趣话题，全是固定词表或角色名，
// 不存原文、不存号码）。刺激后 windowMs 内，杏仁核 / 伏隔核 / 岛叶 / 前扣带 / 下丘脑这几个「感受节点」被真实输入推起来多高，
// 「特征 → 感受」这根学来的线就按 Δw = η·(峰值 − θ)·(1 − w/上限) 变粗；没推起来就按更小的步子变细（消退）；
// 不用时按半衰期（天）慢慢淡；条数有上限。学来的线自己引起的反应不算进学习（防自己喂自己）。
// η 受多巴胺、乙酰胆碱、去甲肾上腺素调（三因子学习：Frémaux & Gerstner 2016）。持久化在她脑子里：脑子/.索引/神经.json。
//
// 只做影子：不改变她们的任何行为、不调模型、不联网、不花钱。纯本地计算，事件驱动 + 每分钟一拍（离散事件队列：
// 两拍之间的脉冲按到达时间依次结算，节点回落按解析式算，不用每秒跑）。
//
// 时间：这里全用本机毫秒（clock() / Date.now()），只有日志里的 bj 扣掉本机时钟偏差换成北京时间（同 hormone-shadow）。
//
// 结构：上半是纯函数（数据表、registerNodes / registerEdges、createNet / stepNet / snapshotOf / eventInputs），
// 下半是带文件的影子记录器 createNerveShadow（hormone-feed.js 的 createHormoneFeed 里顺带建一个，两人共用同一套口径）。

import fs from 'node:fs';
import path from 'node:path';
import { createBrains } from './brains.js';
import { brainDirOf, rootFromStateDir } from './residents.js'; // 2026-12-16 住户表
import { bjStamp } from './hormone-shadow.js';
import { DEFAULTS as HORMONE_DEFAULTS, PERSONAS as HORMONE_PERSONAS, WORDS, appraise, interestList, mergeCfg, slotOfEvent } from './hormones.js';

const SEC = 1e3;
const MIN = 60e3;
const DAY = 864e5;
const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const clampTo = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const num = (x, d = 0) => (Number.isFinite(+x) && x !== null && x !== '' ? +x : d);
const r3 = (x) => Math.round(x * 1000) / 1000;

// ── 节点（脑区 / 器官）────────────────────────────────────────────────────────
// [id, 名字, 分组, 基线, 回落半衰期(秒), 放电阈值, x, y]
// 分组给控制台大脑页摆位置用；x / y 是一张矢状面示意图上的大概位置（0～100，左边是后脑、右边是额头；y 70 以下是身体）。
// 名字里括号写对应的人体部位（老大 10-30：要写进说明，大脑页也按这个摆）。
const NODE_ROWS = [
  // 感官
  ['retina', '视网膜（眼睛，读字、看图）', '感官', 0, 2, 0.15, 4, 44],
  ['cochlea', '耳蜗（分频）', '感官', 0, 2, 0.15, 40, 60],
  ['auditoryNerve', '听神经', '感官', 0, 2, 0.15, 44, 64],
  // 丘脑：感觉中继，也是快路的岔口
  ['thalamus', '丘脑（感觉中继，低路岔口）', '丘脑', 0.1, 4, 0.25, 50, 38],
  // 皮层
  ['visualCortex', '视觉皮层（枕叶）', '皮层', 0.08, 8, 0.25, 6, 32],
  ['auditoryCortex', '听觉皮层（颞叶）', '皮层', 0.08, 8, 0.25, 46, 48],
  ['wernicke', '语言理解区（颞上回后部）', '皮层', 0.08, 15, 0.25, 32, 44],
  ['broca', '布洛卡区（组织说话）', '皮层', 0.05, 10, 0.3, 76, 40],
  ['motorCortex', '运动皮层（打字、发声）', '皮层', 0.05, 6, 0.3, 58, 10],
  ['dlpfc', '背外侧前额叶（想、工作记忆、调控）', '皮层', 0.15, 60, 0.3, 88, 22],
  ['vmpfc', '腹内侧前额叶（安全感、压住杏仁核）', '皮层', 0.15, 90, 0.3, 92, 44],
  ['ofc', '眶额皮层（值不值、好不好）', '皮层', 0.1, 60, 0.3, 86, 52],
  ['acc', '前扣带回（冲突、被冷落的疼）', '皮层', 0.1, 45, 0.3, 72, 26],
  ['insula', '岛叶（身体感受、共情）', '皮层', 0.1, 60, 0.3, 62, 40],
  ['basalForebrain', '基底前脑（乙酰胆碱，注意力）', '皮层', 0.1, 30, 0.3, 72, 50],
  // 默认模式网络（走神、想自己的事）
  ['dmpfc', '背内侧前额叶（默认模式网络，揣摩别人）', '默认模式网络', 0.15, 120, 0.35, 84, 14],
  ['pcc', '后扣带回（默认模式网络）', '默认模式网络', 0.2, 120, 0.35, 40, 20],
  ['precuneus', '楔前叶（默认模式网络，回想画面）', '默认模式网络', 0.2, 120, 0.35, 26, 14],
  ['angular', '角回（默认模式网络外侧）', '默认模式网络', 0.15, 120, 0.35, 20, 28],
  // 镜像神经元区（情绪传染）
  ['premotor', '前运动皮层（镜像神经元）', '镜像神经元', 0.05, 20, 0.3, 68, 12],
  ['ipl', '顶下小叶（镜像神经元）', '镜像神经元', 0.05, 20, 0.3, 30, 24],
  // 边缘系统
  ['amygdala', '杏仁核（一紧、警觉）', '边缘系统', 0.08, 30, 0.25, 58, 54],
  ['bnst', '终纹床核（放不下的不安）', '边缘系统', 0.05, 600, 0.3, 62, 48],
  ['hippocampus', '海马体（记事、情境）', '边缘系统', 0.12, 60, 0.3, 46, 54],
  // 奖赏与基底节
  ['vta', '中脑腹侧被盖区（多巴胺）', '奖赏与基底节', 0.1, 10, 0.25, 52, 60],
  ['nacc', '伏隔核（高兴、盼头）', '奖赏与基底节', 0.1, 30, 0.3, 74, 52],
  ['striatum', '背侧纹状体（基底节，习惯）', '奖赏与基底节', 0.08, 30, 0.3, 64, 34],
  ['caudate', '尾状核（基底节，期待）', '奖赏与基底节', 0.08, 30, 0.3, 66, 30],
  ['cerebellum', '小脑（熟练动作）', '奖赏与基底节', 0.1, 20, 0.3, 18, 58],
  // 下丘脑与内分泌
  ['hypothalamus', '下丘脑（室旁核：催产素、促肾上腺皮质激素释放激素）', '下丘脑与内分泌', 0.1, 120, 0.25, 64, 58],
  ['scn', '视交叉上核（生物钟）', '下丘脑与内分泌', 0.3, 600, 0.35, 70, 61],
  ['vlpo', '腹外侧视前区（睡眠开关）', '下丘脑与内分泌', 0.05, 600, 0.35, 72, 57],
  ['pineal', '松果体（褪黑素）', '下丘脑与内分泌', 0.05, 1800, 0.4, 36, 36],
  ['pituitary', '垂体', '下丘脑与内分泌', 0.05, 300, 0.25, 68, 66],
  // 脑干
  ['pag', '导水管周围灰质（僵住、防御）', '脑干', 0.05, 15, 0.3, 46, 60],
  ['lc', '蓝斑（去甲肾上腺素）', '脑干', 0.1, 15, 0.25, 42, 64],
  ['raphe', '中缝核（血清素）', '脑干', 0.3, 300, 0.4, 46, 67],
  ['pons', '脑桥（做梦开关）', '脑干', 0.05, 60, 0.4, 40, 62],
  ['brainstem', '延髓（心跳、血压、呼吸中枢）', '脑干', 0.15, 10, 0.25, 40, 70],
  ['nts', '孤束核（内脏感觉的入口）', '脑干', 0.1, 10, 0.25, 36, 72],
  // 身体
  ['sympathetic', '交感神经', '身体', 0.1, 20, 0.25, 52, 82],
  ['vagus', '迷走神经（副交感）', '身体', 0.3, 30, 0.3, 34, 82],
  ['heart', '心脏（心跳快慢）', '身体', 0.3, 40, 0.45, 42, 92],
  ['adrenal', '肾上腺（皮质醇、肾上腺素）', '身体', 0.1, 1200, 0.3, 60, 95],
  ['gut', '肠胃（「心里发堵」）', '身体', 0.1, 120, 0.35, 28, 95],
  ['immune', '免疫系统（生病时）', '身体', 0.05, 3600, 0.4, 16, 92],
];

export const NODES = Object.freeze(NODE_ROWS.map(([id, label, group, base, hl, th, x, y]) => Object.freeze({ id, label, group, base, hl, th, xy: [x, y] })));

// ── 预留的挂载点（以后的模块往这张网上挂节点和边）──────────────────────────────
// on=false 的占位边现在不传信号；模块做好了调 setSlot(reg, '<名字>', true)，或者用 registerEdges 换成自己的数。
export const SLOTS = Object.freeze({
  sleepReplay: { label: '睡眠回放', module: 'src/sleep-replay.js', organ: '海马体 → 新皮层（记忆转存）' },
  dream: { label: '做梦', module: 'src/sleep-replay.js', organ: '脑桥（PGO 波）→ 丘脑 / 视觉皮层，海马体' },
  brainwave: { label: '脑电波状态机', module: 'src/brainwave.js', organ: '丘脑—皮层回路；视交叉上核；腹外侧视前区 ↔ 蓝斑 / 中缝核（睡醒翻转开关）' },
  heartFast: { label: '心率快层', module: 'src/arousal.js', organ: '心脏 + 交感 / 迷走，压力感受器反射' },
  load: { label: '长期负荷', module: 'load', organ: '下丘脑—垂体—肾上腺轴（皮质醇负反馈）' },
  energy: { label: '精力', module: 'energy', organ: '前额叶（认知疲劳）' },
  sickness: { label: '生病反应', module: 'src/sickness.js', organ: '免疫 → 迷走传入 / 下丘脑 → 全身没精神' },
  bonds: { label: '亲近度', module: 'src/bonds.js', organ: '下丘脑催产素 → 伏隔核、杏仁核' },
  contagion: { label: '情绪传染', module: 'contagion', organ: '镜像神经元（前运动皮层、顶下小叶）→ 岛叶' },
  wander: { label: '走神', module: 'src/wander.js', organ: '默认模式网络（内侧前额叶、后扣带回、楔前叶、海马体）' },
  practice: { label: '熟能生巧', module: 'src/practice.js', organ: '基底节（纹状体）+ 小脑' },
  melody: { label: '旋律接激素', module: 'src/auditory.js', organ: '听觉皮层 → 伏隔核 / 尾状核（音乐快感）' },
  expect: { label: '多巴胺期待', module: 'expect', organ: '眶额 / 纹状体 → 中脑腹侧被盖区（预测与落差）' },
});

// ── 通路（边）─────────────────────────────────────────────────────────────────
// 延迟（毫秒）：快路秒级，慢路十几秒到几分钟，激素轴（血液里走）几分钟到十几分钟。
const T = Object.freeze({ syn: 300, fast: 800, f2: 1500, ctx: 3000, ctx2: 6000, slow: 12e3, horm: 60e3, horm2: 180e3, cort: 600e3 });
const X = (from, to, w, d, why, o = {}) => ({ from, to, sign: 1, w, d, why, ...o });
const I = (from, to, w, d, why, o = {}) => ({ from, to, sign: -1, w, d, why, ...o });

const EDGE_ROWS = [
  // ① 感觉输入
  X('retina', 'thalamus', 0.9, T.syn, '视神经 → 外侧膝状体'),
  X('retina', 'scn', 0.4, T.syn, '视网膜下丘脑束：光照校准生物钟（Hattar 2002）'),
  X('cochlea', 'auditoryNerve', 0.95, 200, '毛细胞 → 螺旋神经节'),
  X('auditoryNerve', 'thalamus', 0.85, 600, '经耳蜗核、下丘 → 内侧膝状体'),
  X('auditoryNerve', 'lc', 0.3, 500, '突然的声音经脑干 → 蓝斑，惊一下（惊跳反射通路）'),

  // ② 丘脑：快路（低路）和往皮层的中继
  X('thalamus', 'amygdala', 0.7, 500, 'LeDoux 低路：内侧膝状体 / 后丘脑 → 外侧杏仁核，只带粗特征', { scale: 'sal' }),
  X('thalamus', 'visualCortex', 0.8, 1000, '外侧膝状体 → 初级视觉皮层'),
  X('thalamus', 'auditoryCortex', 0.8, 1000, '内侧膝状体 → 初级听觉皮层'),
  X('thalamus', 'striatum', 0.3, T.f2, '中央中核 / 束旁核 → 纹状体（Smith 2004）'),
  X('thalamus', 'acc', 0.3, 2000, '背内侧核 → 前扣带回'),
  X('thalamus', 'dlpfc', 0.25, T.ctx, '背内侧核 → 前额叶'),
  X('thalamus', 'insula', 0.3, 2000, '腹内侧后核 → 岛叶（内感受，Craig 2002）'),
  X('thalamus', 'motorCortex', 0.3, T.f2, '腹外侧核 → 运动皮层（小脑 / 基底节回路的出口）'),
  X('thalamus', 'pcc', 0.2, 2000, '占位：丘脑—皮层节律（纺锤波、慢波）由脑电波模块接管（Steriade 1993）', { slot: 'brainwave', on: false }),
  X('thalamus', 'dmpfc', 0.2, 2000, '占位：丘脑—皮层节律（纺锤波、慢波）由脑电波模块接管', { slot: 'brainwave', on: false }),

  // ③ 感觉皮层 → 理解（慢路的前半）
  X('visualCortex', 'wernicke', 0.7, 2000, '腹侧通路：枕叶 → 梭状回字形区 → 语言区（读字）'),
  X('visualCortex', 'ipl', 0.3, 2000, '背侧通路：枕叶 → 顶叶'),
  X('visualCortex', 'amygdala', 0.3, T.ctx, 'LeDoux 高路：视觉联合皮层 → 杏仁核', { scale: 'sal' }),
  X('visualCortex', 'hippocampus', 0.2, 4000, '腹侧通路 → 内嗅皮层 → 海马'),
  X('auditoryCortex', 'wernicke', 0.7, T.f2, '颞横回 → 颞上回后部'),
  X('auditoryCortex', 'amygdala', 0.35, 2500, 'LeDoux 高路：听觉联合皮层 → 杏仁核', { scale: 'sal' }),
  X('auditoryCortex', 'hippocampus', 0.2, 4000, '颞叶 → 内嗅皮层 → 海马'),
  X('auditoryCortex', 'nacc', 0.3, T.ctx, '音乐快感：听觉皮层 → 伏隔核（Salimpoor 2013）', { slot: 'melody', on: false }),
  X('auditoryCortex', 'caudate', 0.3, T.ctx, '音乐的期待段：尾状核先动（Salimpoor 2011）', { slot: 'melody', on: false }),
  X('wernicke', 'broca', 0.5, T.ctx, '弓状束：理解 → 组织说话'),
  X('wernicke', 'dlpfc', 0.5, 8000, '慢路：懂了的内容进工作记忆'),
  X('wernicke', 'vmpfc', 0.45, T.slow, '慢路：懂了的内容进评估（安全不安全）'),
  X('wernicke', 'acc', 0.3, T.ctx2, '理解 → 前扣带（语义冲突）'),
  X('wernicke', 'hippocampus', 0.35, 5000, '语义 → 海马（想起相关的事）'),
  X('wernicke', 'angular', 0.35, 4000, '语义枢纽：颞上回 → 角回'),
  X('wernicke', 'amygdala', 0.35, T.ctx2, '高路：读懂了是在凶她 → 杏仁核（按内容的威胁程度）', { scale: 'threat' }),
  X('wernicke', 'ofc', 0.4, T.ctx2, '读懂了是好话 → 眶额（值得高兴）', { scale: 'warm' }),
  X('wernicke', 'dmpfc', 0.3, 8000, '揣摩说话人的意思（心理理论，Frith 2006）'),
  X('wernicke', 'ipl', 0.2, 4000, '颞顶联合：语言 ↔ 顶下小叶'),

  // ④ 前额叶：调控（慢路的后半）
  I('vmpfc', 'amygdala', 0.7, 2000, '腹内侧前额叶 → 闰细胞 → 压中央核（Milad & Quirk 2002；消退、再评估）', { bySource: true }),
  I('vmpfc', 'hypothalamus', 0.3, 5000, '内侧前额叶下调下丘脑—垂体—肾上腺轴（Radley 2006）', { bySource: true }),
  I('vmpfc', 'pag', 0.3, T.ctx, '腹内侧前额叶 → 导水管周围灰质，下调防御（Maier & Watkins 2010）'),
  I('vmpfc', 'bnst', 0.3, 5000, '内侧前额叶 → 终纹床核'),
  X('vmpfc', 'vagus', 0.4, T.ctx, '神经内脏整合：前额叶 → 副交感，心跳慢下来（Thayer & Lane 2009）'),
  X('vmpfc', 'nacc', 0.15, T.ctx, '腹内侧前额叶 → 伏隔核（价值；弱一点，免得每次「想明白了没事」都被学成高兴）'),
  X('vmpfc', 'dmpfc', 0.2, 4000, '默认模式网络内部：内侧前额叶前后部'),
  X('vmpfc', 'pcc', 0.25, 4000, '默认模式网络：内侧前额叶 ↔ 后扣带'),
  X('vmpfc', 'hippocampus', 0.2, 4000, '内侧前额叶 → 海马（记住「这样是安全的」）'),
  X('dlpfc', 'vmpfc', 0.4, 4000, '再评估：背外侧 → 腹内侧 → 杏仁核（Ochsner & Gross 2005）'),
  X('dlpfc', 'acc', 0.3, T.ctx, '背外侧前额叶 ↔ 前扣带（控制）'),
  X('dlpfc', 'striatum', 0.3, T.ctx, '皮层—纹状体投射'),
  X('dlpfc', 'caudate', 0.4, T.ctx, '背外侧前额叶 → 尾状核（Alexander 1986 的认知回路）'),
  I('dlpfc', 'pcc', 0.3, 5000, '做事的时候默认模式网络下去（Fox 2005 反相关）'),
  I('dlpfc', 'precuneus', 0.2, 5000, '同上：任务正网络压默认模式网络'),
  X('dlpfc', 'premotor', 0.3, T.ctx, '计划 → 前运动'),
  X('dlpfc', 'broca', 0.3, T.ctx, '想好了说什么 → 布洛卡'),
  X('dlpfc', 'hippocampus', 0.2, 5000, '前额叶 → 海马（主动记住）'),
  X('dlpfc', 'lc', 0.2, T.ctx, '前额叶 → 蓝斑（自上而下的唤醒）'),
  X('dlpfc', 'acc', 0.2, T.ctx, '占位：用脑久了的疲劳信号（努力的代价在前扣带，Boksem & Tops 2008）', { slot: 'energy', on: false }),
  I('basalForebrain', 'dlpfc', 0.2, T.ctx, '占位：醒得太久腺苷堆积，基底前脑 → 前额叶转不动（Porkka-Heiskanen 1997）', { slot: 'energy', on: false }),
  X('ofc', 'nacc', 0.5, T.ctx, '眶额 → 伏隔核（好事 → 高兴）'),
  I('ofc', 'amygdala', 0.25, T.ctx, '眶额 ↔ 杏仁核：价值更新、压住', { bySource: true }),
  X('ofc', 'hypothalamus', 0.3, 5000, '眶额 → 下丘脑（亲近、进食这类驱力）'),
  X('ofc', 'striatum', 0.3, T.ctx, '眶额 → 腹侧纹状体'),
  X('ofc', 'vta', 0.3, T.ctx, '预测：眶额 → 中脑腹侧被盖区，算「比想的好还是差」（Takahashi 2011）', { slot: 'expect', on: false }),
  X('acc', 'amygdala', 0.35, 2000, '背侧前扣带维持恐惧表达（Milad 2007）'),
  X('acc', 'pag', 0.3, 2000, '前扣带 → 导水管周围灰质'),
  X('acc', 'dlpfc', 0.4, T.ctx, '冲突监测 → 叫控制上来（Botvinick 2001）'),
  X('acc', 'insula', 0.35, 2000, '突显网络：前扣带 ↔ 前岛叶（Seeley 2007）'),
  X('acc', 'lc', 0.3, 2000, '前扣带 → 蓝斑（Aston-Jones & Cohen 2005）'),
  X('acc', 'hypothalamus', 0.25, 4000, '前扣带 → 下丘脑（自主反应）'),
  X('acc', 'brainstem', 0.3, 2000, '前扣带 → 延髓（心跳血压，Critchley 2003）'),
  X('insula', 'amygdala', 0.35, 2000, '岛叶 → 杏仁核'),
  X('insula', 'acc', 0.4, 2000, '突显网络：前岛叶 → 前扣带'),
  X('insula', 'ofc', 0.3, T.ctx, '岛叶 → 眶额（身体感受进价值判断）'),
  I('insula', 'dlpfc', 0.2, T.ctx, '占位：身体很累时前额叶转不动', { slot: 'energy', on: false }),
  X('basalForebrain', 'visualCortex', 0.3, T.f2, '基底前脑胆碱能 → 皮层（注意力，Sarter 2005）'),
  X('basalForebrain', 'auditoryCortex', 0.3, T.f2, '基底前脑胆碱能 → 听觉皮层（注意力）'),
  X('basalForebrain', 'hippocampus', 0.35, T.f2, '内侧隔核 → 海马（记事的门）'),
  X('basalForebrain', 'dlpfc', 0.25, T.f2, '胆碱能 → 前额叶'),
  X('basalForebrain', 'amygdala', 0.2, T.f2, '胆碱能 → 基底外侧杏仁核'),

  // ⑤ 边缘系统
  X('amygdala', 'hypothalamus', 0.6, 1000, '中央核 → 室旁核 / 外侧下丘脑', { safeDamp: 0.7 }), // safeDamp：2026-11-10 安全的刺激（见 stimulus 的 tag.safe）走这条线要打折
  X('amygdala', 'pag', 0.6, T.fast, '中央核 → 腹外侧导水管周围灰质（僵住）'),
  X('amygdala', 'lc', 0.6, T.fast, '中央核 → 蓝斑（警觉）'),
  X('amygdala', 'brainstem', 0.6, T.fast, '中央核 → 延髓头端腹外侧（心跳、血压上去）'),
  I('amygdala', 'vagus', 0.4, 1000, '中央核 → 迷走背核：副交感撤退'),
  X('amygdala', 'bnst', 0.5, 2000, '杏仁核 → 终纹床核：一下的怕变成放不下的不安（Davis 2010）'),
  X('amygdala', 'vmpfc', 0.3, 2000, '基底外侧核 → 内侧前额叶'),
  X('amygdala', 'acc', 0.3, 2000, '杏仁核 → 前扣带'),
  X('amygdala', 'hippocampus', 0.4, 2000, '基底外侧核 → 海马：有情绪的事记得牢（McGaugh 2004）'),
  X('amygdala', 'nacc', 0.3, 2000, '基底外侧核 → 伏隔核（信号显著）'),
  X('amygdala', 'visualCortex', 0.25, 2000, '杏仁核 → 视觉皮层：吓人的东西更显眼（Vuilleumier 2004）'),
  X('amygdala', 'ofc', 0.3, 2000, '杏仁核 → 眶额'),
  X('amygdala', 'insula', 0.3, 2000, '杏仁核 → 岛叶'),
  X('amygdala', 'vta', 0.3, 2000, '中央核 → 中脑腹侧被盖区（显著性）'),
  X('amygdala', 'basalForebrain', 0.4, 1000, '杏仁核 → 基底核（注意力转过来）'),
  X('bnst', 'hypothalamus', 0.5, 5000, '终纹床核 → 室旁核（持续的应激）'),
  X('bnst', 'lc', 0.3, T.ctx, '终纹床核 → 蓝斑'),
  X('bnst', 'pag', 0.2, T.ctx, '终纹床核 → 导水管周围灰质'),
  X('bnst', 'brainstem', 0.3, T.ctx, '终纹床核 → 延髓'),
  X('bnst', 'amygdala', 0.2, T.ctx, '终纹床核 ↔ 杏仁核'),
  X('hippocampus', 'vmpfc', 0.4, T.ctx, '腹侧海马 → 边缘下皮层：情境说「这里安全」'),
  X('hippocampus', 'amygdala', 0.3, 2000, '海马 → 基底外侧核（情境）'),
  I('hippocampus', 'hypothalamus', 0.4, 10e3, '海马经终纹床核抑制下丘脑—垂体—肾上腺轴（Herman 2005）'),
  X('hippocampus', 'nacc', 0.3, T.ctx, '腹侧海马 → 伏隔核'),
  X('hippocampus', 'vta', 0.3, T.ctx, '新奇回路：海马 → 下托 → 伏隔核 → 腹侧苍白球 → 中脑腹侧被盖区（Lisman & Grace 2005）'),
  X('hippocampus', 'pcc', 0.3, 5000, '默认模式网络：海马 ↔ 后扣带'),
  X('hippocampus', 'precuneus', 0.25, 5000, '海马 → 楔前叶（回想画面）'),
  X('hippocampus', 'angular', 0.2, 5000, '海马 → 角回'),
  X('hippocampus', 'wernicke', 0.2, 5000, '想起来的事 → 语言区'),
  X('hippocampus', 'precuneus', 0.4, T.ctx, '占位：睡觉时海马把白天的事回放给新皮层（Buzsáki 2015）', { slot: 'sleepReplay', on: false, id: 'hippocampus>precuneus@sleepReplay' }),
  X('hippocampus', 'pcc', 0.4, T.ctx, '占位：睡觉时海马回放 → 后扣带（记忆转存）', { slot: 'sleepReplay', on: false, id: 'hippocampus>pcc@sleepReplay' }),
  X('hippocampus', 'dmpfc', 0.4, T.ctx, '占位：同上（转存到内侧前额叶）', { slot: 'sleepReplay', on: false }),
  X('hippocampus', 'angular', 0.4, T.ctx, '占位：睡觉时海马回放 → 角回（记忆转存）', { slot: 'sleepReplay', on: false, id: 'hippocampus>angular@sleepReplay' }),
  X('hippocampus', 'visualCortex', 0.3, T.ctx, '占位：同上（画面回放）', { slot: 'sleepReplay', on: false }),
  X('hippocampus', 'dlpfc', 0.3, T.ctx, '占位：睡觉时海马回放 → 背外侧前额叶（记忆转存）', { slot: 'sleepReplay', on: false, id: 'hippocampus>dlpfc@sleepReplay' }),

  // ⑥ 奖赏与基底节
  X('vta', 'nacc', 0.7, T.fast, '中脑边缘通路（多巴胺）'),
  X('vta', 'vmpfc', 0.3, T.f2, '中脑皮层通路'),
  X('vta', 'dlpfc', 0.25, T.f2, '中脑皮层通路'),
  X('vta', 'ofc', 0.3, T.f2, '中脑皮层通路'),
  X('vta', 'amygdala', 0.2, T.f2, '中脑腹侧被盖区 → 杏仁核'),
  X('vta', 'hippocampus', 0.25, T.f2, '新奇的多巴胺帮海马记住（Lisman & Grace 2005）'),
  X('vta', 'striatum', 0.3, T.f2, '黑质致密部（并在这个节点里）→ 背侧纹状体'),
  X('vta', 'caudate', 0.3, T.f2, '黑质纹状体通路'),
  I('nacc', 'vta', 0.3, 2000, '伏隔核中型棘神经元 → 中脑腹侧被盖区的回馈抑制'),
  I('nacc', 'hypothalamus', 0.2, T.ctx, '伏隔核壳部 → 外侧下丘脑'),
  X('nacc', 'striatum', 0.2, T.ctx, '纹状体螺旋：腹侧 → 背侧（Haber 2000）'),
  I('striatum', 'vta', 0.2, 2000, '占位：纹状体 → 多巴胺神经元，算预测误差', { slot: 'expect', on: false }),
  X('striatum', 'thalamus', 0.3, 2000, '基底节直接通路：纹状体 → 苍白球内侧 → 丘脑（净效应去抑制）'),
  X('caudate', 'thalamus', 0.3, 2000, '尾状核 → 丘脑（认知回路）'),
  X('cerebellum', 'thalamus', 0.4, T.fast, '齿状核 → 丘脑腹外侧核'),
  X('motorCortex', 'cerebellum', 0.3, T.fast, '皮层—脑桥—小脑通路'),
  X('motorCortex', 'striatum', 0.3, 1000, '运动皮层 → 壳核'),
  X('premotor', 'motorCortex', 0.4, 1000, '前运动 → 初级运动'),
  X('broca', 'motorCortex', 0.5, T.f2, '布洛卡 → 运动皮层（说出口、打出来）'),
  X('broca', 'premotor', 0.3, T.f2, '布洛卡 ↔ 前运动'),
  X('striatum', 'motorCortex', 0.3, 1000, '占位：练熟了的动作走基底节捷径', { slot: 'practice', on: false }),
  X('cerebellum', 'premotor', 0.3, 1000, '占位：小脑 → 前运动（熟练）', { slot: 'practice', on: false }),
  X('cerebellum', 'striatum', 0.2, 1000, '占位：小脑 ↔ 基底节双向连接（Bostan & Strick 2010）', { slot: 'practice', on: false }),
  X('striatum', 'cerebellum', 0.2, 1000, '占位：基底节 → 小脑（Bostan & Strick 2010）', { slot: 'practice', on: false }),

  // ⑦ 默认模式网络（走神）
  X('pcc', 'vmpfc', 0.25, 4000, '默认模式网络：后扣带 ↔ 内侧前额叶（Raichle 2001）'),
  X('pcc', 'precuneus', 0.35, T.ctx, '后扣带 ↔ 楔前叶'),
  X('precuneus', 'pcc', 0.35, T.ctx, '楔前叶 ↔ 后扣带'),
  X('pcc', 'hippocampus', 0.25, 5000, '后扣带 → 海马'),
  X('pcc', 'angular', 0.3, 4000, '后扣带 ↔ 角回'),
  X('angular', 'pcc', 0.3, 4000, '角回 ↔ 后扣带'),
  X('dmpfc', 'pcc', 0.25, 4000, '背内侧前额叶 ↔ 后扣带'),
  X('pcc', 'dmpfc', 0.25, 4000, '后扣带 ↔ 背内侧前额叶'),
  X('precuneus', 'angular', 0.2, 4000, '楔前叶 → 角回'),
  X('dmpfc', 'vmpfc', 0.2, 4000, '内侧前额叶前后部'),
  I('pcc', 'dlpfc', 0.2, 5000, '走神的时候做事的网络下去（反相关）'),
  X('pcc', 'hippocampus', 0.3, 5000, '占位：走神时在记忆里随便逛（随机游走从这里起）', { slot: 'wander', on: false, id: 'pcc>hippocampus@wander' }),
  X('precuneus', 'visualCortex', 0.2, 4000, '占位：走神时脑子里浮出画面', { slot: 'wander', on: false }),
  X('angular', 'wernicke', 0.2, 4000, '占位：走神时心里自言自语', { slot: 'wander', on: false }),

  // ⑧ 镜像神经元 / 情绪传染
  X('ipl', 'premotor', 0.4, 2000, '顶—额镜像回路（Rizzolatti & Craighero 2004）'),
  X('premotor', 'ipl', 0.2, 2000, '同上，反向'),
  X('ipl', 'insula', 0.3, T.ctx, '占位：看到别人的情绪 → 岛叶 → 自己也有点那样（Carr 2003）', { slot: 'contagion', on: false }),
  X('premotor', 'insula', 0.3, T.ctx, '占位：前运动镜像区 → 岛叶，跟着别人的情绪走（Carr 2003）', { slot: 'contagion', on: false }),

  // ⑨ 下丘脑与内分泌
  X('hypothalamus', 'pituitary', 0.7, T.horm, '室旁核分泌促肾上腺皮质激素释放激素，经门脉 → 垂体（约一分钟）', { safeDamp: 0.7 }),
  X('pituitary', 'adrenal', 0.7, T.horm2, '促肾上腺皮质激素入血 → 肾上腺皮质（约三分钟）'),
  X('hypothalamus', 'sympathetic', 0.5, 1000, '室旁核 → 脊髓中间外侧柱（交感节前）'),
  X('hypothalamus', 'brainstem', 0.4, 1000, '室旁核 → 延髓头端腹外侧'),
  X('hypothalamus', 'nacc', 0.3, T.ctx, '催产素：室旁核 → 伏隔核（Ross & Young 2009）', { slot: 'bonds' }),
  I('hypothalamus', 'amygdala', 0.3, T.ctx, '催产素压中央核（Huber 2005；Knobloch 2012）', { slot: 'bonds' }),
  X('hypothalamus', 'vta', 0.25, T.ctx, '催产素 → 中脑腹侧被盖区，社交带来的奖赏（Hung 2017）', { slot: 'bonds' }),
  X('hypothalamus', 'vagus', 0.2, 2000, '室旁核 → 迷走背核'),
  X('hypothalamus', 'lc', 0.2, 2000, '外侧下丘脑食欲素 → 蓝斑（醒着）'),
  I('scn', 'pineal', 0.5, T.horm, '白天视交叉上核经室旁核—颈上神经节压住松果体（Moore 1995）'),
  X('scn', 'hypothalamus', 0.3, T.horm, '占位：生物钟给室旁核的昼夜节律（清晨的皮质醇高峰）', { slot: 'brainwave', on: false }),
  X('scn', 'vlpo', 0.3, T.horm, '占位：生物钟 → 睡眠开关', { slot: 'brainwave', on: false }),
  I('vlpo', 'lc', 0.6, 2000, '占位：睡眠开关压蓝斑（Saper 2005 翻转开关）', { slot: 'brainwave', on: false }),
  I('vlpo', 'raphe', 0.4, 2000, '占位：睡眠开关压中缝核', { slot: 'brainwave', on: false }),
  I('vlpo', 'hypothalamus', 0.5, 2000, '占位：睡眠开关压食欲素', { slot: 'brainwave', on: false }),
  I('vlpo', 'thalamus', 0.3, 2000, '占位：睡着时丘脑闸门关上', { slot: 'brainwave', on: false }),
  I('lc', 'vlpo', 0.4, 2000, '占位：醒着的系统反过来压睡眠开关（翻转开关的另一半）', { slot: 'brainwave', on: false }),
  I('pineal', 'scn', 0.2, T.horm, '占位：褪黑素回馈生物钟（MT1 受体）', { slot: 'brainwave', on: false }),
  X('pons', 'thalamus', 0.4, 1000, '占位：快速眼动期脑桥 PGO 波 → 丘脑（Hobson 2009）', { slot: 'dream', on: false }),
  X('pons', 'visualCortex', 0.4, 1000, '占位：PGO 波 → 视觉皮层（梦里的画面）', { slot: 'dream', on: false }),
  X('pons', 'amygdala', 0.2, 1000, '占位：快速眼动期杏仁核活跃（梦里的情绪）', { slot: 'dream', on: false }),
  X('pons', 'hippocampus', 0.3, 1000, '占位：快速眼动期海马 θ 节律', { slot: 'dream', on: false }),
  I('pons', 'motorCortex', 0.6, 1000, '占位：做梦时身体不动（快速眼动期肌张力消失）', { slot: 'dream', on: false }),

  // ⑩ 脑干
  X('lc', 'thalamus', 0.3, 1000, '蓝斑 → 丘脑（去甲肾上腺素提神）'),
  X('lc', 'visualCortex', 0.2, 1000, '蓝斑 → 皮层'),
  X('lc', 'auditoryCortex', 0.2, 1000, '蓝斑 → 皮层'),
  X('lc', 'amygdala', 0.3, 1000, '蓝斑 → 杏仁核'),
  X('lc', 'dlpfc', 0.25, 1000, '蓝斑 → 前额叶'),
  X('lc', 'hippocampus', 0.2, 1000, '蓝斑 → 海马'),
  X('lc', 'sympathetic', 0.4, T.fast, '蓝斑 → 交感（脊髓）'),
  X('lc', 'hypothalamus', 0.3, 1000, '蓝斑 → 室旁核'),
  X('lc', 'basalForebrain', 0.2, 1000, '蓝斑 → 基底前脑'),
  // 2026-11-10：中缝核原来一条开着的传入都没有，从来不放电
  X('vmpfc', 'raphe', 0.3, T.ctx, '腹内侧前额叶 → 中缝背核（觉得事情可控时，Amat 2005）'),
  X('scn', 'raphe', 0.2, T.horm, '生物钟 → 中缝核：醒着的时段放电多'),
  I('raphe', 'amygdala', 0.3, 2000, '中缝核血清素让杏仁核稳一点'),
  X('raphe', 'vmpfc', 0.2, 2000, '中缝核 → 内侧前额叶'),
  X('raphe', 'hippocampus', 0.2, 2000, '中缝核 → 海马'),
  I('raphe', 'pag', 0.2, 2000, '中缝核 → 导水管周围灰质'),
  I('raphe', 'lc', 0.2, 2000, '中缝核 ↔ 蓝斑互相压'),
  X('pag', 'brainstem', 0.4, 600, '导水管周围灰质 → 延髓（防御时的心跳血压）'),
  X('pag', 'vagus', 0.2, T.fast, '腹外侧导水管周围灰质：僵住时迷走上来'),
  X('pag', 'lc', 0.3, 600, '导水管周围灰质 → 蓝斑'),
  X('brainstem', 'sympathetic', 0.7, 500, '延髓头端腹外侧 → 脊髓交感'),
  I('brainstem', 'vagus', 0.3, 500, '交感上来时迷走撤退（心血管中枢的交互抑制）'),
  I('nts', 'brainstem', 0.4, 500, '压力感受器反射：孤束核 → 延髓尾端腹外侧 ⊣ 头端腹外侧', { slot: 'heartFast' }),
  X('nts', 'vagus', 0.4, 500, '压力感受器反射：孤束核 → 疑核 / 迷走背核', { slot: 'heartFast' }),
  X('nts', 'hypothalamus', 0.3, 1000, '内脏感觉 → 室旁核'),
  X('nts', 'amygdala', 0.2, 1000, '内脏感觉 → 臂旁核 → 杏仁核'),
  X('nts', 'insula', 0.4, T.f2, '内感受：孤束核 → 臂旁核 → 丘脑 → 岛叶（Craig 2002）'),
  X('nts', 'lc', 0.3, T.fast, '孤束核 → 蓝斑（迷走传入提神）'),

  // ⑪ 身体
  X('sympathetic', 'heart', 0.8, T.f2, '心交感神经：心跳快（比迷走慢一点起效）'),
  X('sympathetic', 'adrenal', 0.5, 2000, '内脏大神经 → 肾上腺髓质（肾上腺素）', { safeDamp: 0.7 }),
  I('sympathetic', 'gut', 0.3, T.ctx, '交感压胃肠：紧张时吃不下'),
  I('vagus', 'heart', 0.7, 600, '迷走 → 窦房结：心跳慢下来（迷走起效快，Levy 1990）'),
  X('vagus', 'gut', 0.4, 2000, '迷走 → 胃肠'),
  X('vagus', 'nts', 0.2, 500, '迷走里八成是传入纤维 → 孤束核'),
  X('heart', 'nts', 0.5, 1000, '压力感受器 → 舌咽 / 迷走传入 → 孤束核（心跳的感觉回到脑子）', { slot: 'heartFast' }),
  X('gut', 'nts', 0.4, 2000, '肠胃的感觉经迷走传入 → 孤束核'),
  X('adrenal', 'heart', 0.3, 20e3, '肾上腺素入血 → 心跳'),
  I('adrenal', 'hypothalamus', 0.4, T.cort, '皮质醇负反馈 → 下丘脑（十分钟级）', { slot: 'load' }),
  I('adrenal', 'pituitary', 0.3, T.cort, '皮质醇负反馈 → 垂体', { slot: 'load' }),
  I('adrenal', 'hippocampus', 0.2, 900e3, '皮质醇 → 海马糖皮质激素受体（长期负荷时海马吃亏，McEwen 1998）', { slot: 'load' }),
  X('adrenal', 'amygdala', 0.2, 900e3, '皮质醇让杏仁核更敏感（Roozendaal 2009）', { slot: 'load' }),
  X('immune', 'nts', 0.4, T.horm, '占位：炎症因子 → 迷走传入 → 孤束核（Dantzer 2008 生病行为）', { slot: 'sickness', on: false }),
  X('immune', 'hypothalamus', 0.4, T.horm, '占位：炎症因子 → 前列腺素 → 下丘脑（没精神、想睡）', { slot: 'sickness', on: false }),
  I('adrenal', 'immune', 0.3, T.cort, '占位：皮质醇压免疫', { slot: 'sickness', on: false }),
  X('immune', 'insula', 0.3, T.horm, '占位：生病时身体的不舒服进岛叶（Harrison 2009）', { slot: 'sickness', on: false }),
];

// 皮层之间、丘脑和皮层之间大多是双向的（Felleman & Van Essen 1991；皮层第 6 层回投丘脑）。
// 这里按 [源, 目标, 延迟] 补一批较弱（0.15）的反向投射；已经写过的同向边不重复。
const REVERSE_ROWS = [
  ['visualCortex', 'thalamus', 1000], ['auditoryCortex', 'thalamus', 1000], ['dlpfc', 'thalamus', 2000], ['acc', 'thalamus', 2000],
  ['insula', 'thalamus', 2000], ['motorCortex', 'thalamus', 1000], ['wernicke', 'visualCortex', 2000], ['wernicke', 'auditoryCortex', 2000],
  ['broca', 'wernicke', T.ctx], ['dlpfc', 'wernicke', T.ctx], ['vmpfc', 'wernicke', T.ctx], ['acc', 'wernicke', T.ctx],
  ['angular', 'wernicke', T.ctx], ['dmpfc', 'wernicke', T.ctx], ['ipl', 'visualCortex', 2000], ['ipl', 'wernicke', T.ctx],
  ['vmpfc', 'dlpfc', T.ctx], ['acc', 'dlpfc', T.ctx], ['ofc', 'vmpfc', T.ctx], ['vmpfc', 'ofc', T.ctx], ['insula', 'acc', 2000],
  ['ofc', 'insula', T.ctx], ['dmpfc', 'dlpfc', T.ctx], ['premotor', 'dlpfc', T.ctx], ['broca', 'dlpfc', T.ctx], ['motorCortex', 'premotor', 1000],
  ['motorCortex', 'broca', T.f2], ['precuneus', 'hippocampus', 5000], ['angular', 'hippocampus', 5000], ['dmpfc', 'hippocampus', 5000],
  ['vmpfc', 'acc', T.ctx], ['ofc', 'acc', T.ctx], ['acc', 'vmpfc', T.ctx], ['insula', 'vmpfc', T.ctx], ['dlpfc', 'ofc', T.ctx],
  ['angular', 'precuneus', 4000], ['dmpfc', 'precuneus', 4000], ['precuneus', 'dmpfc', 4000], ['angular', 'dmpfc', 4000], ['dmpfc', 'angular', 4000],
  ['ipl', 'angular', 2000], ['angular', 'ipl', 2000], ['caudate', 'striatum', 2000], ['striatum', 'caudate', 2000], ['hippocampus', 'basalForebrain', 2000],
  ['vmpfc', 'basalForebrain', T.ctx], ['insula', 'amygdala', 2000],
];

function buildEdgeRows() {
  const out = [...EDGE_ROWS];
  const seen = new Set(EDGE_ROWS.filter((e) => !e.slot || e.on !== false).map((e) => `${e.from}>${e.to}`));

  for (const [from, to, d] of REVERSE_ROWS) {
    if (seen.has(`${from}>${to}`)) continue;

    seen.add(`${from}>${to}`);
    out.push(X(from, to, 0.15, d, '反向投射（皮层间 / 皮层—丘脑连接大多双向，Felleman & Van Essen 1991）', { feedback: true }));
  }

  return out;
}

export const EDGES = Object.freeze(buildEdgeRows().map((e) => Object.freeze({ ...e })));

// ── 神经调质（广播层 = 激素层）────────────────────────────────────────────────
// from：从 hormones.js levels() 换算紧张性水平：base + Σ 系数 × (激素水平 − 激素自己的基线)。基线取自 hormones.js 的 DEFAULTS（互相引用，不另写一套）。
// source：产生它的核团，此刻活动度高出基线的部分 × phasic 加上去（相位性释放）。
// gain：对哪些节点的增益（每高出调质基线 1 个单位，增益 × (1 + 系数)）。
const HD = HORMONE_DEFAULTS;

/** 激素各项的「基线」（偏离它才算数）。 */
export const HORMONE_REF = Object.freeze({
  stress: HD.stress.base, satisfaction: HD.satisfaction.base, alert: HD.alert.base, boredom: HD.boredom.base, createUrge: HD.createUrge.base,
  pride: HD.pride.base, grievance: HD.grievance.base, security: HD.security.home, curiosity: HD.curiosity.base, curiosityImpulse: 0,
  longingOwner: HD.longing.base, longingSister: HD.longing.base, sleepy: HD.sleepy.base, guard: 0, focus: 0,
  longingFish: HD.longing.base, longingSanmei: HD.longing.base, // 2026-12-16 想念按人拆开（新加那格，基线同原来那格）
});

export const MODULATORS = Object.freeze({
  dopamine: {
    label: '多巴胺', source: 'vta', base: 0.3, phasic: 0.5,
    from: { curiosityImpulse: 0.5, pride: 0.3, satisfaction: 0.25, boredom: -0.2 }, // 新奇、成就、满足（Schultz 1998；无聊压低）
    gain: { nacc: 0.8, striatum: 0.6, caudate: 0.5, vmpfc: 0.3, dlpfc: 0.3, ofc: 0.4, hippocampus: 0.3, amygdala: 0.2 },
  },
  norepinephrine: {
    label: '去甲肾上腺素', source: 'lc', base: 0.3, phasic: 0.5,
    from: { alert: 0.6, stress: 0.4, focus: 0.3, sleepy: -0.4 }, // 警觉 / 专注（Aston-Jones & Cohen 2005），困了下去
    gain: { amygdala: 0.6, thalamus: 0.4, auditoryCortex: 0.3, visualCortex: 0.3, dlpfc: 0.2, heart: 0.5, sympathetic: 0.3, hippocampus: 0.2 },
  },
  serotonin: {
    label: '血清素', source: 'raphe', base: 0.5, phasic: 0.3,
    from: { satisfaction: 0.4, security: 0.4, grievance: -0.5, stress: -0.3 }, // 心里稳不稳
    gain: { amygdala: -0.5, acc: -0.3, pag: -0.4, insula: -0.2, bnst: -0.3 },
  },
  oxytocin: {
    label: '催产素', source: 'hypothalamus', base: 0.3, phasic: 0.4,
    from: { security: 0.6, satisfaction: 0.3, grievance: -0.2 }, // 被在乎、踏实
    gain: { amygdala: -0.6, nacc: 0.5, insula: 0.3, ipl: 0.3, premotor: 0.2, dmpfc: 0.2, vagus: 0.3, bnst: -0.3 }, // Kirsch 2005：催产素降杏仁核反应
  },
  cortisol: {
    label: '皮质醇', source: 'adrenal', base: 0.2, phasic: 0.6,
    from: { stress: 0.8, guard: 0.3, grievance: 0.2 },
    gain: { amygdala: 0.5, bnst: 0.6, hippocampus: -0.4, vmpfc: -0.4, dlpfc: -0.5, hypothalamus: -0.5, pituitary: -0.5, immune: -0.3 }, // Arnsten 2009：应激下前额叶掉线
  },
  acetylcholine: {
    label: '乙酰胆碱', source: 'basalForebrain', base: 0.3, phasic: 0.5,
    from: { focus: 0.5, curiosity: 0.3, sleepy: -0.3 },
    gain: { visualCortex: 0.4, auditoryCortex: 0.4, hippocampus: 0.4, dlpfc: 0.2, wernicke: 0.2 }, // Hasselmo 2006
  },
  melatonin: {
    label: '褪黑素', source: 'pineal', base: 0.1, phasic: 0.3, asleep: 0.3,
    from: { sleepy: 0.8 },
    gain: { thalamus: -0.3, lc: -0.4, dlpfc: -0.2, visualCortex: -0.2, auditoryCortex: -0.2, scn: -0.2 },
  },
});

// ── 性格（跟 hormones.js 的 PERSONAS 互相引用）────────────────────────────────
// nodeGain：节点的反应倍数；nodeHl：回落半衰期倍数（<1 恢复快）；source：对 owner / sister / group 的输入分量（直接用 hormones 的 source）；
// pfcInhibit：前额叶压杏仁核 / 下丘脑那几根抑制线按来源再乘一道；hebb：学得快慢、忘得快慢。
function derivePersona(who, extra) {
  const H = HORMONE_PERSONAS[who] || HORMONE_PERSONAS.default || {};
  const g = (k) => (Number.isFinite(H.gain?.[k]) ? H.gain[k] : 1);
  const h = (k) => (Number.isFinite(H.halfLife?.[k]) ? H.halfLife[k] : 1);

  return {
    nodeGain: { amygdala: g('stress'), bnst: g('grievance'), nacc: g('satisfaction'), hypothalamus: g('security'), insula: g('grievance'), vta: g('curiosityImpulse'), ...extra.nodeGain },
    nodeHl: { amygdala: h('stress'), heart: h('stress'), bnst: h('grievance'), sympathetic: h('stress'), nacc: h('satisfaction'), ...extra.nodeHl },
    source: { owner: 1, sister: 1, group: 1, ...H.source, ...extra.source },
    pfcInhibit: { owner: 1, sister: 1, group: 1, ...extra.pfcInhibit },
    hebb: { rate: 1, halfLifeDays: 21, ...extra.hebb },
  };
}

export const NERVE_PERSONAS = Object.freeze({
  default: derivePersona('default', {}),
  // 2026-10-30 老大：妹妹起伏大、恢复快——杏仁核 / 心跳的倍数、恢复快慢直接用 hormones 里她的压力参数（gain 1.4、半衰期 ×0.6）；
  // 心跳再大一点（×1.3）；前额叶对谁都只压八成（起伏看得出来）；学得快一点、忘得也快一点。
  fish: derivePersona('fish', {
    nodeGain: { heart: 1.3, sympathetic: 1.2 },
    pfcInhibit: { owner: 0.8, sister: 0.8, group: 0.85 },
    hebb: { rate: 1.2, halfLifeDays: 14 },
  }),
  // 2026-10-30 老大定的姐姐：对外人平淡疏离（前额叶压得住：group ×1.6）；对老大一般（×0.7）；妹妹一撒娇就受不了（×0.35，压不住）。
  // 输入分量用 hormones 的 source（群友 0.45、妹妹 1.7、老大 1.25）。学得慢一点、记得久一点。
  sister: derivePersona('sister', {
    nodeGain: { heart: 1 },
    pfcInhibit: { owner: 0.7, sister: 0.35, group: 1.6 },
    hebb: { rate: 0.8, halfLifeDays: 30 },
  }),
  // 2026-12-16 初值，往后看她自己：白珑（三妹）。沉稳少急躁：心跳起伏小一点，前额叶压得住（对群里 ×1.3），对老大、姐姐们也压得住大半；
  // 博学：学得快一点、记得也久（rate 1.1、28 天）。输入分量用 hormones 里她的 source。
  sanmei: derivePersona('sanmei', {
    nodeGain: { heart: 0.9 },
    pfcInhibit: { owner: 0.9, sister: 0.8, group: 1.3 },
    hebb: { rate: 1.1, halfLifeDays: 28 },
  }),
});

// ── 默认参数 ─────────────────────────────────────────────────────────────────
export const NERVE_DEFAULTS = Object.freeze({
  atten: 0.85, // 每跳一次再打的折扣
  minPulse: 0.03, // 小于这个的脉冲不发
  refractoryMs: 3000, // 一个节点放电后这么久不再放（防回路来回打）
  fireRise: 0.2, // 一次被推高这么多以上，才按满活动度放电（见 fire）
  slowRefractoryMs: 60e3, // 半衰期 ≥ slowAfterSec 的慢节点（下丘脑、垂体、肾上腺……）的不应期
  slowAfterSec: 100,
  maxQueue: 600,
  maxPerStep: 4000,
  pulseLog: 300,
  inhHalfLifeSec: 60, // 抑制留下的「压着」多久消退
  inhShunt: 0.8, // 压着的时候，新来的兴奋打多少折扣
  gainMin: 0.3,
  gainMax: 2.5,
  scaleDefault: 0.3, // 按 sal / threat / warm 打折的边，脉冲没带这个值时用它
  asleepThalamus: 0.35, // 睡着时丘脑闸门（感觉进不太来）
  stimulus: { base: 0.3, perSource: 0.5, salFloor: 0.15, mention: 0.6, idle: 0.15, interestVta: 0.4, interestDelayMs: T.ctx },
  appraisal: {
    autoMs: 150e3, // 一直没回、也没人告诉她怎么理解，过这么久自己想明白一次
    autoStrength: 0.5,
    replyStrength: 0.8,
    // 每种理解往哪几个节点打（负数 = 抑制）。calm：腹内侧前额叶上来压杏仁核；threat：前扣带、杏仁核确认、腹内侧被压；warm：眶额、催产素、伏隔核。
    inject: {
      calm: { vmpfc: 0.85, dlpfc: 0.3 },
      threat: { acc: 0.6, amygdala: 0.4, dlpfc: 0.3, bnst: 0.3, vmpfc: -0.4 },
      warm: { vmpfc: 0.6, ofc: 0.6, hypothalamus: 0.5, nacc: 0.4 },
    },
  },
  learn: {
    rate: 0.05, max: 0.6, theta: 0.1, extinct: 1.5, windowMs: 240e3, halfLifeDays: 21, maxEntries: 400, minKeep: 0.005,
    maxFeats: 8, maxWindows: 20, maxLog: 40,
    targets: { amygdala: { d: 1500 }, nacc: { d: 2500 }, insula: { d: T.ctx }, acc: { d: T.ctx }, hypothalamus: { d: 2000 } },
    mod: { dopamine: 1.5, acetylcholine: 1, norepinephrine: 0.5 }, // 三因子学习：调质高于基线时学得快
  },
});

// ── 注册表：节点和边都用数据表注册，以后的模块往上挂 ───────────────────────────
const hashStr = (s) => {
  let h = 5381;

  for (let i = 0; i < s.length; i += 1) h = (Math.imul(h, 33) + s.charCodeAt(i)) >>> 0;

  return h.toString(36);
};

const edgeIdOf = (e) => e.id || (e.slot && e.on === false ? `${e.from}>${e.to}@${e.slot}` : `${e.from}>${e.to}`);

function reindex(reg) {
  reg.out = {};

  for (const e of reg.edges) (reg.out[e.from] || (reg.out[e.from] = [])).push(e);

  reg.modTargets = {};

  for (const [m, def] of Object.entries(reg.modulators)) {
    for (const [nodeId, k] of Object.entries(def.gain || {})) (reg.modTargets[nodeId] || (reg.modTargets[nodeId] = [])).push([m, k]);
  }

  reg.version = hashStr(JSON.stringify([Object.keys(reg.nodes), reg.edges.map((e) => [e.id, e.sign, e.w, e.d, e.on]), Object.keys(reg.modulators)]));

  return reg;
}

/** 注册（或覆盖）节点：{ id, label, group, base, hl（秒）, th, xy, slot? }。 */
export function registerNodes(reg, list = []) {
  for (const raw of list) {
    if (!raw?.id) throw new Error('节点要有 id');

    const old = reg.nodes[raw.id] || {};
    reg.nodes[raw.id] = {
      label: raw.id, group: '其他', base: 0.05, hl: 30, th: 0.3, xy: [50, 50], ...old, ...raw,
    };
  }

  return reindex(reg);
}

/** 注册（或覆盖同 id 的）边：{ from, to, sign: 1|-1, w, d（毫秒）, why, scale?, bySource?, slot?, on? }。两头的节点必须先注册。 */
export function registerEdges(reg, list = []) {
  for (const raw of list) {
    if (!reg.nodes[raw?.from] || !reg.nodes[raw?.to]) throw new Error(`边的两头要先注册成节点：${raw?.from} → ${raw?.to}`);

    const e = {
      ...raw, id: edgeIdOf(raw), sign: raw.sign < 0 ? -1 : 1, w: Math.max(0, num(raw.w)), d: Math.max(0, num(raw.d)), on: raw.on !== false,
    };
    const i = reg.edges.findIndex((x) => x.id === e.id);

    if (i === -1) {reg.edges.push(e);}
    else {reg.edges[i] = e;}
  }

  return reindex(reg);
}

/** 注册（或合并）神经调质：{ 名字: { label, source, base, phasic, from, gain } }。 */
export function registerModulators(reg, map = {}) {
  for (const [k, def] of Object.entries(map)) reg.modulators[k] = { ...reg.modulators[k], ...def };

  return reindex(reg);
}

/** 打开 / 关掉某个挂载点上的所有占位边（模块做好了再开）。 */
export function setSlot(reg, slot, on = true) {
  for (const e of reg.edges) if (e.slot === slot && e.w > 0) e.on = Boolean(on);

  return reindex(reg);
}

/** 一份新的默认注册表（每个人一份，互不影响）。 */
export function createRegistry({ nodes = NODES, edges = EDGES, modulators = MODULATORS, slots = SLOTS } = {}) {
  const reg = { nodes: {}, edges: [], modulators: {}, slots: { ...slots }, out: {}, modTargets: {}, version: '' };
  registerNodes(reg, nodes.map((n) => ({ ...n })));
  registerModulators(reg, structuredClone(modulators));
  registerEdges(reg, edges.map((e) => ({ ...e })));

  return reg;
}

/** 给控制台的静态结构（节点位置、边、调质、挂载点）。 */
export function topologyOf(reg) {
  return {
    version: reg.version,
    nodes: Object.entries(reg.nodes).map(([id, n]) => ({ id, label: n.label, group: n.group, base: n.base, xy: n.xy, ...(n.slot ? { slot: n.slot } : {}) })),
    edges: reg.edges.map((e) => ({
      id: e.id, from: e.from, to: e.to, sign: e.sign, w: e.w, d: e.d, on: e.on, why: e.why || '',
      ...(e.slot ? { slot: e.slot } : {}), ...(e.scale ? { scale: e.scale } : {}), ...(e.bySource ? { bySource: true } : {}), ...(e.feedback ? { feedback: true } : {}),
    })),
    modulators: Object.entries(reg.modulators).map(([id, m]) => ({ id, label: m.label, source: m.source, gain: m.gain })),
    slots: reg.slots,
  };
}

// ── 上下文：注册表 + 参数 + 性格 ──────────────────────────────────────────────
/** who：'fish' | 'sister' | 'default'；cfg 覆盖 NERVE_DEFAULTS；persona 可以整个换（测试用）。 */
export function makeContext({ who = 'default', registry, cfg = {}, persona } = {}) {
  const c = mergeCfg(cfg, NERVE_DEFAULTS);
  const P = persona || NERVE_PERSONAS[who] || NERVE_PERSONAS.default;

  return { who, reg: registry || createRegistry(), c, P };
}

const nodeHl = (ctx, id) => {
  const n = ctx.reg.nodes[id];
  const m = Number.isFinite(ctx.P.nodeHl?.[id]) ? ctx.P.nodeHl[id] : (Number.isFinite(ctx.P.nodeHl?.all) ? ctx.P.nodeHl.all : 1);

  return Math.max(0.1, (n?.hl ?? 30) * m);
};

const decay = (x, base, dtMs, hlSec) => (dtMs > 0 ? base + (x - base) * 2 ** (-dtMs / (hlSec * SEC)) : x);

/** 一个节点在 t 时刻的活动度（只读，不改状态）。 */
function actAt(st, ctx, id, t) {
  const nd = st.nodes[id];
  const n = ctx.reg.nodes[id];

  if (!nd || !n) return 0;

  return decay(nd.a, n.base, t - nd.t, nodeHl(ctx, id));
}

/** 把节点推进到 t（回落、压着的消退）。 */
function touch(st, ctx, id, t) {
  const n = ctx.reg.nodes[id];
  let nd = st.nodes[id];

  if (!nd) nd = st.nodes[id] = { a: n.base, t, inh: 0, last: 0 };

  if (t > nd.t) {
    nd.a = decay(nd.a, n.base, t - nd.t, nodeHl(ctx, id));
    nd.inh = decay(nd.inh, 0, t - nd.t, ctx.c.inhHalfLifeSec);
    nd.ca = decay(nd.ca || 0, 0, t - nd.t, nodeHl(ctx, id));
    nd.t = t;
  }

  return nd;
}

/** 紧张性调质水平：从激素水平换算（levels 为 null 时 = 各自基线）。 */
export function tonicFrom(levels, reg = createRegistry(), { asleep = false } = {}) {
  const out = {};

  for (const [m, def] of Object.entries(reg.modulators)) {
    let x = def.base;

    if (levels && typeof levels === 'object') {
      for (const [h, k] of Object.entries(def.from || {})) {
        if (Number.isFinite(levels[h])) x += k * (levels[h] - (HORMONE_REF[h] ?? 0));
      }
    }

    if (asleep && def.asleep) x += def.asleep;

    out[m] = clamp01(x);
  }

  return out;
}

/** 调质在 t 时刻的水平 = 紧张性 + 源头核团的相位性释放。 */
function modAt(st, ctx, m, t) {
  const def = ctx.reg.modulators[m];
  const tonic = Number.isFinite(st.tonic?.[m]) ? st.tonic[m] : def.base;
  const src = def.source && ctx.reg.nodes[def.source];
  const phasic = src ? (def.phasic || 0) * Math.max(0, actAt(st, ctx, def.source, t) - src.base) : 0;

  return clamp01(tonic + phasic);
}

/** 节点在 t 时刻的增益 = 性格 × 调质 ×（睡着时丘脑闸门）。 */
function gainAt(st, ctx, id, t) {
  let mod = 1;

  for (const [m, k] of ctx.reg.modTargets[id] || []) mod += k * (modAt(st, ctx, m, t) - ctx.reg.modulators[m].base);

  const pg = Number.isFinite(ctx.P.nodeGain?.[id]) ? ctx.P.nodeGain[id] : 1;
  const gate = st.asleep && id === 'thalamus' ? ctx.c.asleepThalamus : 1;

  return clampTo(mod, ctx.c.gainMin, ctx.c.gainMax) * pg * gate;
}

// ── 状态 ─────────────────────────────────────────────────────────────────────
/** 新的一张网。learned：从 神经.json 读回来的学到的线。 */
export function createNet(ctx, { now = Date.now(), learned = {}, asleep = false, nodes = null } = {}) {
  const st = {
    v: 1, who: ctx.who, t: now, asleep: Boolean(asleep), seq: 0, pulseSeq: 0,
    nodes: {}, tonic: tonicFrom(null, ctx.reg), queue: [], pulses: [], windows: {}, pending: {}, learned: {}, learnLog: [], dropped: 0,
  };

  for (const [id, n] of Object.entries(ctx.reg.nodes)) {
    const old = nodes?.[id];
    st.nodes[id] = { a: Number.isFinite(old?.a) ? clamp01(old.a) : n.base, t: now, inh: Number.isFinite(old?.inh) ? clamp01(old.inh) : 0, last: 0 };
  }

  for (const [k, e] of Object.entries(learned || {})) {
    if (Number.isFinite(e?.w) && e.w > 0) st.learned[k] = { w: Math.min(ctx.c.learn.max, e.w), t: num(e.t, now), n: num(e.n, 1) };
  }

  return st;
}

function enqueue(st, ctx, item) {
  const q = st.queue;
  let lo = 0;
  let hi = q.length;

  while (lo < hi) {
    const mid = (lo + hi) >> 1;

    if (q[mid].at <= item.at) lo = mid + 1;
    else hi = mid;
  }

  q.splice(lo, 0, item);

  if (q.length > ctx.c.maxQueue) { // 太多了丢最弱的那个脉冲
    let k = -1;

    for (let i = 0; i < q.length; i += 1) if (q[i].kind === 'p' && (k < 0 || q[i].s < q[k].s)) k = i;

    if (k >= 0) { q.splice(k, 1); st.dropped += 1; }
  }
}

const pulse = (st, ctx, at, from, to, s, sg, tag, em = at) => {
  if (!(s >= ctx.c.minPulse) || !ctx.reg.nodes[to]) return;

  enqueue(st, ctx, { kind: 'p', at, f: from, to, s, sg, tag, em });
};

function logPulse(st, ctx, p) {
  st.pulseSeq += 1;
  st.pulses.push({
    n: st.pulseSeq, f: p.f, t: p.to, em: p.em, ar: p.at, s: r3(p.s), sg: p.sg, ...(p.tag?.from ? { src: p.tag.from } : {}), ...(p.tag?.pn ? { pn: p.tag.pn } : {}), ...(p.tag?.cond ? { cond: true } : {}),
  });

  if (st.pulses.length > ctx.c.pulseLog) st.pulses.splice(0, st.pulses.length - ctx.c.pulseLog);
}

// 放电强度 = 活动度 × min(1, 这次被推高了多少 / fireRise)：已经很活跃的节点被轻轻碰一下，只放一点点（不然回路会越打越响）。
function fire(st, ctx, id, t, tag, rise) {
  const nd = st.nodes[id];
  const n = ctx.reg.nodes[id];
  const refr = n.hl >= ctx.c.slowAfterSec ? ctx.c.slowRefractoryMs : ctx.c.refractoryMs;

  if (nd.last && t - nd.last < refr) return;

  nd.last = t;
  const e = nd.a * Math.min(1, rise / ctx.c.fireRise);

  for (const edge of ctx.reg.out[id] || []) {
    if (!edge.on || !(edge.w > 0)) continue;

    let s = e * edge.w * ctx.c.atten;

    if (edge.scale) s *= clampTo(num(tag?.[edge.scale], ctx.c.scaleDefault), 0, 1.5);

    if (edge.bySource && tag?.from) s *= num(ctx.P.pfcInhibit?.[tag.from], 1);

    if (edge.safeDamp && tag?.safe) s *= 1 - edge.safeDamp * clamp01(tag.safe);

    pulse(st, ctx, t + edge.d, id, edge.to, s, edge.sign, tag, t);
  }
}

const FEEL = (ctx) => ctx.c.learn.targets;

function arrive(st, ctx, p) {
  const { at: t, to } = p;
  const n = ctx.reg.nodes[to];

  if (!n) return;

  const nd = touch(st, ctx, to, t);
  const g = gainAt(st, ctx, to, t);

  if (p.sg > 0) {
    const eff = Math.max(0, p.s * g * (1 - ctx.c.inhShunt * nd.inh));
    const before = nd.a;
    nd.a = clamp01(nd.a + eff * (1 - nd.a));

    // 学习只看真实输入推起来的：学来的线自己引起的那一截（ca）单独记着、扣掉，防自己喂自己，也让消退能发生
    if (p.tag?.cond) nd.ca = clamp01((nd.ca || 0) + (nd.a - before));
    else if (FEEL(ctx)[to]) {
      const rise = nd.a - (nd.ca || 0) - n.base;

      for (const w of Object.values(st.windows)) if (t >= w.at && t <= w.until && rise > (w.peaks[to] || 0)) w.peaks[to] = rise;
    }

    logPulse(st, ctx, p);

    if (nd.a >= n.th && nd.a - before >= ctx.c.minPulse) fire(st, ctx, to, t, p.tag, nd.a - before);
  } else {
    const k = clamp01(p.s * g);
    nd.a = clamp01(nd.a - k * nd.a);
    nd.ca = clamp01((nd.ca || 0) * (1 - k));
    nd.inh = clamp01(nd.inh + k);
    logPulse(st, ctx, p);
  }
}

// ── 学习 ─────────────────────────────────────────────────────────────────────
const learnedAt = (ctx, e, t) => (e ? e.w * 2 ** (-(Math.max(0, t - e.t)) / (ctx.P.hebb.halfLifeDays * DAY)) : 0);

function learnRate(st, ctx, t) {
  let f = 1;

  for (const [m, k] of Object.entries(ctx.c.learn.mod)) if (ctx.reg.modulators[m]) f += k * (modAt(st, ctx, m, t) - ctx.reg.modulators[m].base);

  return ctx.c.learn.rate * ctx.P.hebb.rate * Math.max(0.2, f);
}

function closeWindow(st, ctx, sid, t) {
  const w = st.windows[sid];

  if (!w) return;

  delete st.windows[sid];
  const L = ctx.c.learn;
  const eta = learnRate(st, ctx, t);

  for (const target of Object.keys(L.targets)) {
    const post = w.peaks[target] || 0;

    for (const f of w.feats) {
      const key = `${f}>${target}`;
      const cur = learnedAt(ctx, st.learned[key], t);
      let dw = 0;

      if (post > L.theta) dw = eta * (post - L.theta) * (1 - cur / L.max); // 软上限：越粗长得越慢
      else if (cur > 0) dw = -eta * L.extinct * (L.theta - post); // 消退：一起出现却没感觉，慢慢变细
      else continue;

      const next = clampTo(cur + dw, 0, L.max);

      if (next < L.minKeep) delete st.learned[key];
      else st.learned[key] = { w: next, t, n: (st.learned[key]?.n || 0) + 1 };

      st.learnLog.push({ k: key, dw: r3(dw), w: r3(next), at: t });
    }
  }

  if (st.learnLog.length > L.maxLog) st.learnLog.splice(0, st.learnLog.length - L.maxLog);

  pruneLearned(st, ctx, t);
}

/** 学到的线按半衰期淡掉；太细的删；超过条数上限删最细的。 */
export function pruneLearned(st, ctx, t = st.t) {
  const L = ctx.c.learn;
  const live = [];

  for (const [k, e] of Object.entries(st.learned)) {
    const w = learnedAt(ctx, e, t);

    if (w < L.minKeep) delete st.learned[k];
    else live.push([k, w]);
  }

  if (live.length > L.maxEntries) {
    live.sort((a, b) => a[1] - b[1]);

    for (const [k] of live.slice(0, live.length - L.maxEntries)) delete st.learned[k];
  }

  return st;
}

// ── 理解（慢路的结论）────────────────────────────────────────────────────────
const valueOf = (x) => {
  if (!x) return 'calm';

  if (x.threat >= 0.5 && x.threat >= x.warm) return 'threat';
  if (x.warm >= 0.3) return 'warm';

  return 'calm';
};

function applyAppraisal(st, ctx, { at, value, s = 1, from = '', sid, auto = false }) {
  const v = ['calm', 'threat', 'warm'].includes(value) ? value : 'calm';
  const id = sid ?? st.pending[from]?.sid;
  const w = id === undefined ? null : st.windows[id];

  if (w) w.appraised = true;

  if (from && st.pending[from] && st.pending[from].sid === id) delete st.pending[from];

  const tag = { from: from || w?.from || '', sid: id, value: v, cortical: true, ...(auto ? { auto: true } : {}) };

  for (const [node, k] of Object.entries(ctx.c.appraisal.inject[v] || {})) pulse(st, ctx, at, 'pfc', node, Math.abs(k) * clamp01(s), k < 0 ? -1 : 1, tag, at);
}

// ── 输入 ─────────────────────────────────────────────────────────────────────
function applyInput(st, ctx, inp) {
  const { c } = ctx;
  const {at} = inp;

  switch (inp.kind) {
    case 'stimulus': {
      const from = ['owner', 'sister', 'group'].includes(inp.from) ? inp.from : 'group';
      const srcW = (HD.appraisal.source[from] ?? 0.35) * num(ctx.P.source?.[from], 1);
      const entry = inp.via === 'voice' ? 'cochlea' : 'retina';
      // 2026-12-16 脉冲上记是谁（特征里的「人:三妹」这类），控制台按人显示；不影响算
      const pn = String((inp.feats || []).find((f) => String(f).startsWith('人:')) || '').slice(2);
      const pnTag = pn ? { pn } : {};

      if (inp.idle) { // 群里不是冲她来的：看一眼，不进学习
        pulse(st, ctx, at, 'world', entry, c.stimulus.idle, 1, { from, safe: 0.8, ...pnTag }, at);
        break;
      }

      st.seq += 1;
      const sid = st.seq;
      const threat = clamp01(num(inp.threat));
      const warm = clamp01(num(inp.warm));
      const sal = Math.max(c.stimulus.salFloor, threat, 0.5 * warm, inp.mention ? c.stimulus.mention : 0);
      const s = clampTo(c.stimulus.base + c.stimulus.perSource * srcW, 0.1, 1);
      const feats = [...new Set((inp.feats || []).map(String))].slice(0, c.learn.maxFeats);
      // 2026-11-10：家里人平常说话是安全的，心里动一下可以，不该一路走到肾上腺（原来和亲人聊天时皮质醇反而最高）；带刺的话照走
      const safe = from === 'group' ? 0 : clamp01(0.7 + 0.3 * warm) * (1 - clamp01(threat));
      const tag = { sid, from, sal, threat, warm, safe, ...pnTag };
      pulse(st, ctx, at, 'world', entry, s, 1, tag, at);

      if (num(inp.interest) > 0) pulse(st, ctx, at + c.stimulus.interestDelayMs, 'world', 'vta', c.stimulus.interestVta * clamp01(num(inp.interest)), 1, tag, at);

      // 学来的线：特征一出现，对应的感受节点先动（条件反射），按低路 / 皮层的延迟到
      for (const [target, def] of Object.entries(c.learn.targets)) {
        let keep = 1;

        for (const f of feats) keep *= 1 - learnedAt(ctx, st.learned[`${f}>${target}`], at);

        const ws = Math.min(0.8, 1 - keep);

        if (ws >= c.minPulse) pulse(st, ctx, at + def.d, 'learned', target, ws * Math.min(1, s / 0.8), 1, { ...tag, cond: true }, at);
      }

      if (feats.length > 0) {
        const open = Object.keys(st.windows).map(Number).sort((a, b) => a - b);

        while (open.length >= c.learn.maxWindows) closeWindow(st, ctx, open.shift(), at);

        st.windows[sid] = { at, until: at + c.learn.windowMs, from, feats, peaks: {}, appraised: false };
        enqueue(st, ctx, { kind: 'learn', at: at + c.learn.windowMs, sid });
      }

      st.pending[from] = { sid, threat, warm, at };
      enqueue(st, ctx, { kind: 'auto', at: at + c.appraisal.autoMs, sid, from, threat, warm });
      break;
    }

    case 'appraisal': {
      applyAppraisal(st, ctx, { at, value: inp.value, s: num(inp.s, 1), from: inp.from || '', sid: inp.sid });
      break;
    }

    case 'reply': { // 她回了：说话的通路动一下；那个人的上一句算「想过了」
      pulse(st, ctx, at, 'self', 'broca', 0.5, 1, { from: inp.from || '' }, at);
      const p = st.pending[inp.from];

      if (p) applyAppraisal(st, ctx, { at, value: valueOf(p), s: c.appraisal.replyStrength, from: inp.from, sid: p.sid });

      break;
    }

    case 'pulse': { // 以后的模块直接往某个节点打一下
      pulse(st, ctx, at, inp.src || 'input', inp.node, clamp01(num(inp.s, 0.5)), inp.sign < 0 ? -1 : 1, inp.from ? { from: inp.from } : null, at);
      break;
    }

    // 2026-11-10 持续的量（憋尿、酸痛、褪黑素）：活动度对应强度。按脉冲每分钟打一次会累加到顶满，不管其实多轻
    case 'level': {
      if (!ctx.reg.nodes[inp.node]) break;

      const nd = touch(st, ctx, inp.node, at);
      const need = (clamp01(num(inp.s)) - nd.a) / Math.max(1e-6, 1 - nd.a);

      if (need > 0) pulse(st, ctx, at, inp.src || 'input', inp.node, clamp01(need / Math.max(gainAt(st, ctx, inp.node, at), 0.3)), 1, null, at);

      break;
    }

    case 'sleep': {
      st.asleep = true;
      pulse(st, ctx, at, 'input', 'vlpo', 0.5, 1, null, at);
      break;
    }

    case 'wake': {
      st.asleep = false;
      pulse(st, ctx, at, 'input', 'lc', 0.5, 1, null, at);
      pulse(st, ctx, at, 'input', 'thalamus', 0.3, 1, null, at);
      break;
    }

    default: { break;
    }
  }
}

function handle(st, ctx, item) {
  switch (item.kind) {
  case 'p': {
  arrive(st, ctx, item);
  break;
  }

  case 'learn': {
  closeWindow(st, ctx, item.sid, item.at);
  break;
  }

  case 'auto': {
    const w = st.windows[item.sid];
    const stillPending = st.pending[item.from]?.sid === item.sid;

    if ((w && !w.appraised) || (!w && stillPending)) {
      applyAppraisal(st, ctx, { at: item.at, value: valueOf(item), s: ctx.c.appraisal.autoStrength, from: item.from, sid: item.sid, auto: true });
    }
  
  break;
  }
  // No default
  }
}

function runUntil(st, ctx, to) {
  let n = 0;

  while (st.queue.length > 0 && st.queue[0].at <= to) {
    if (n >= ctx.c.maxPerStep) { // 一拍里算不完的丢掉（理论上到不了，防万一）
      const drop = st.queue.findIndex((x) => x.at > to);
      const k = drop === -1 ? st.queue.length : drop;
      st.dropped += st.queue.slice(0, k).filter((x) => x.kind === 'p').length;
      st.queue.splice(0, k);
      break;
    }

    const item = st.queue.shift();
    st.t = Math.max(st.t, item.at);
    handle(st, ctx, item);
    n += 1;
  }

  st.t = Math.max(st.t, to);
}

/**
 * 推进一步（纯函数，返回新状态）：inputs 按 at 排序依次放进去，中间到期的脉冲按时间结算，最后推进到 now。
 * levels：hormones.js 的 levels()（给了就换算紧张性调质，null = 各回基线；不传 = 不变）。asleep：睡没睡（不传 = 不变）。
 */
export function stepNet(state, { now = Date.now(), inputs = [], levels, asleep } = {}, ctx) {
  const st = structuredClone(state);

  if (typeof asleep === 'boolean') st.asleep = asleep;

  if (levels !== undefined) st.tonic = tonicFrom(levels, ctx.reg, { asleep: st.asleep });

  const end = Math.max(st.t, num(now, st.t));
  const list = (inputs || []).filter((x) => x && x.kind)
    .map((x, i) => ({ ...x, at: Math.min(end, Math.max(st.t, num(x.at, end))), i }))
    .sort((a, b) => a.at - b.at || a.i - b.i);

  for (const inp of list) {
    runUntil(st, ctx, inp.at);
    applyInput(st, ctx, inp);
  }

  runUntil(st, ctx, end);

  return st;
}

/** 所有调质此刻的水平。 */
export function modLevels(st, ctx, t = st.t) {
  return Object.fromEntries(Object.keys(ctx.reg.modulators).map((m) => [m, r3(modAt(st, ctx, m, t))]));
}

/** 学到的线，从粗到细。 */
export function learnedList(st, ctx, t = st.t, max = 20) {
  return Object.entries(st.learned)
    .map(([k, e]) => { const i = k.lastIndexOf('>');

 return { feat: k.slice(0, i), to: k.slice(i + 1), w: r3(learnedAt(ctx, e, t)), n: e.n }; })
    .filter((x) => x.w > 0)
    .sort((a, b) => b.w - a.w)
    .slice(0, max);
}

/**
 * 快照（给控制台）。字段固定：
 *   v, who, t（本机毫秒）, asleep,
 *   nodes：{ id: { a 活动度, g 增益, inh 压着的程度 } },
 *   mods：{ dopamine, norepinephrine, serotonin, oxytocin, cortisol, acetylcholine, melatonin },
 *   pulses：最近的脉冲 [{ n 序号, f 从, t 到, em 发出时刻, ar 到达时刻, s 强度, sg 1 兴奋 / -1 抑制, src? 来源, cond? 学来的线 }],
 *   inFlight：还在路上的 [{ f, t, em, ar, s, sg }],
 *   learned：[{ feat, to, w, n }],
 *   windows：还在看「之后有什么感觉」的刺激数, pending：等她想明白的来源, dropped：丢掉的脉冲数, topoVersion。
 */
export function snapshotOf(st, ctx, { pulses = 60, inFlight = 30, learned = 20 } = {}) {
  const {t} = st;
  const nodes = {};

  for (const id of Object.keys(ctx.reg.nodes)) {
    const nd = st.nodes[id];
    nodes[id] = { a: r3(actAt(st, ctx, id, t)), g: r3(gainAt(st, ctx, id, t)), inh: r3(nd ? decay(nd.inh, 0, t - nd.t, ctx.c.inhHalfLifeSec) : 0) };
  }

  return {
    v: 1,
    who: st.who,
    t,
    asleep: st.asleep,
    nodes,
    mods: modLevels(st, ctx, t),
    pulses: st.pulses.slice(-pulses),
    inFlight: st.queue.filter((x) => x.kind === 'p').slice(0, inFlight).map((x) => ({ f: x.f, t: x.to, em: x.em, ar: x.at, s: r3(x.s), sg: x.sg })),
    learned: learnedList(st, ctx, t, learned),
    windows: Object.keys(st.windows).length,
    pending: Object.keys(st.pending),
    dropped: st.dropped,
    topoVersion: ctx.reg.version,
  };
}

// ── 事件翻译：hormone-feed / hormone-shadow 已有的事件 → 神经网的输入 ─────────────
const ALL_WORDS = [...new Set(Object.values(WORDS).flat())].sort((a, b) => b.length - a.length);
// 2026-12-16 想念按人拆开：键是 hormones.js 的格名（sister 原来那一格；白珑的 fish 是二姐，姐姐们的 sanmei 是三妹）
const PEOPLE = {
  fish: { owner: '老大', sister: '姐姐', sanmei: '三妹', group: '群友' }, sister: { owner: '老大', sister: '妹妹', sanmei: '三妹', group: '群友' },
  sanmei: { owner: '老大', sister: '大姐', fish: '二姐', group: '群友' }, default: { owner: '老大', sister: '姐妹', group: '群友' },
};

/**
 * 刺激特征（学习用）：谁说的（角色名，不存号码）、命中的口头禅（只取 hormones.js 固定词表里的词）、命中的兴趣话题（她自己的兴趣词表）。
 * 不留原文。返回 ['人:老大', '词:抱抱', '题:猫', …]。sib：姐妹里是哪一位（2026-12-16，按她那一格叫；不给 = 原来那一格）。
 */
export function stimulusFeatures({ who = 'default', from = 'group', sib = '', text = '', interests = [] } = {}) {
  const key = from === 'sister' ? slotOfEvent(who, { sib }).slot : from;
  const feats = [`人:${(PEOPLE[who] || PEOPLE.default)[key] || '群友'}`];
  const s = String(text ?? '').toLowerCase();

  if (s) {
    const hit = [];

    for (const w of ALL_WORDS) {
      if (hit.length >= 3) break;

      if (s.includes(w) && !hit.some((h) => h.includes(w))) hit.push(w);
    }

    for (const w of hit) feats.push(`词:${w}`);

    const topics = interestList(interests).filter((it) => s.includes(it.word)).sort((a, b) => b.weight - a.weight).slice(0, 3);

    for (const it of topics) feats.push(`题:${it.word}`);
  }

  return feats;
}

const whoOf = (ev) => (['owner', 'sister', 'group'].includes(ev.from) ? ev.from : 'owner');

/**
 * 一个事件（hormone-feed 喂给激素影子的那些，外加 { type: 'appraisal', value: 'calm'|'threat'|'warm', from, strength }）→ 神经网的输入列表。
 * 纯函数。消息原文只在这里过一遍关键词（appraise / 词表），输入里只留强度和特征标签。
 */
export function eventInputs(ev, ctx, { interests = [], at } = {}) {
  if (!ev?.type) return [];

  const t = num(at ?? ev.at, Date.now());
  const who = ctx?.who || 'default';
  const P = (node, s, extra = {}) => ({ kind: 'pulse', at: t, node, s, ...extra });
  const stim = (from, extra = {}) => {
    const ap = ev.appraisal || (ev.text ? appraise(ev.text, interests) : null) || {};
    const threat = Math.max(num(ap.scold), 0.8 * num(ap.hush), 0.6 * num(ap.cold));
    const warm = Math.max(num(ap.praise), 0.9 * num(ap.comfort), num(ap.coquette));

    return {
      kind: 'stimulus', at: t, from, via: ev.via === 'voice' ? 'voice' : 'text', threat, warm, interest: num(ap.interest),
      feats: stimulusFeatures({ who, from, sib: ev.sib, text: ev.text, interests }), ...extra,
    };
  };

  const strength = Number.isFinite(+ev.strength) ? clamp01(+ev.strength) : 1;

  switch (ev.type) {
    case 'msg_from_owner': { return [stim('owner')];
    }

    case 'msg_from_sister': { return [stim('sister')];
    }

    case 'group_msg': { return ev.toMe ? [stim('group')] : [{ kind: 'stimulus', at: t, from: 'group', idle: true, via: ev.via === 'voice' ? 'voice' : 'text' }];
    }

    case 'mentioned': { return [P('lc', 0.4, { from: 'group' }), P('thalamus', 0.3, { from: 'group' })];
    } // 被叫到：朝那边一转（定向反射）

    case 'sent_to_owner': { return [{ kind: 'reply', at: t, from: 'owner' }];
    }

    case 'sent_to_sister': { return [{ kind: 'reply', at: t, from: 'sister' }];
    }

    case 'sent_group': { return [{ kind: 'reply', at: t, from: 'group' }];
    }

    case 'tool_fail':
    case 'send_fail': { return [P('acc', 0.5), P('insula', 0.2)];
    } // 出错：前扣带的错误相关负波（Gehring 1993）

    case 'hushed': { return [{ ...stim(whoOf(ev)), threat: 0.8 }];
    }

    case 'praised': { return [{ ...stim(whoOf(ev)), warm: strength }];
    }

    case 'comforted': { return [{ ...stim(whoOf(ev)), warm: 0.9 * strength }];
    }

    case 'scolded': { return [{ ...stim(whoOf(ev)), threat: strength }];
    }

    case 'cold': { return [{ ...stim(whoOf(ev)), threat: 0.6 * strength }];
    }

    case 'interrupted':
    case 'misunderstood': { return [P('acc', 0.5 * strength), P('insula', 0.3 * strength), P('amygdala', 0.2 * strength)];
    } // 被冷落 / 被误会的疼在背侧前扣带（Eisenberger 2003）

    case 'novelty': { return [P('vta', 0.4 * strength), P('hippocampus', 0.3 * strength), P('visualCortex', 0.3 * strength)];
    } // 新奇 → 多巴胺（Lisman & Grace 2005）

    case 'explored': { return [P('dlpfc', 0.3), P('hippocampus', 0.3)];
    }

    case 'created': {
      if (ev.kind === 'book') return [P('wernicke', 0.2), P('vta', 0.5), P('nacc', 0.3)]; // 2026-10-30 图书馆：读完一本书，成就感，不是在写东西
      const big = ev.kind === 'novel' || ev.kind === 'work';

      return [P('dmpfc', 0.3), P('precuneus', 0.2), P('broca', 0.3), P('motorCortex', 0.3), P('vta', big ? 0.5 : 0.3)];
    }

    case 'posted': { return [P('vta', 0.4), P('nacc', 0.3)];
    }

    case 'sticker_sent': { return [P('premotor', 0.3), P('motorCortex', 0.3)];
    }

    // 2026-11-05 舌头尝到东西（src/tongue.js 每次尝的结果，影子期也有）：舌头节点打一下，沿 舌头 → 孤束核 → 丘脑 → 岛叶 传上去。
    // 舌头节点是 nerves-physio.js 挂的，没挂（nervesPhysio:false）就什么都不打。强度 = 整体浓淡。
    case 'taste': { return ctx?.reg?.nodes?.tongue ? [P('tongue', clamp01(0.35 + 0.65 * num(ev.intensity, 0.5)))] : [];
    }

    case 'peeked': { return [P('visualCortex', 0.3), P('nacc', 0.15)];
    }

    // 2026-11-05 眼睛器官（src/organs/eyes-organ.js）：真看了一张图 / 一段视频。看清了视网膜打得实（→ 丘脑 → 视皮层），没看清只晃一下；
    // 认出字再到语言区（梭状回字形区 → 韦尼克，读字）。
    case 'saw': { return [P('retina', ev.clear ? 0.6 : 0.2)];
    }

    case 'read_text': { return [P('wernicke', 0.3)];
    }

    // 2026-11-06 耳朵（全身打通检查 身3）：听歌从耳蜗进（耳蜗 → 听神经 → 丘脑 → 听觉皮层）。
    // QQ 语音的「声音到了」已经走消息的 via:'voice' 进了耳蜗，这里不再敲一遍；音轨分析出来是听语气，打听觉皮层，激动一点打重一点（只认量到的响和快，不认好坏）。
    case 'heard': {
      // 2026-11-10 周围的声音（src/organs/ear-organ.js）：新响起来才打耳蜗，越响越强；雷经听神经到蓝斑惊一下是接线自己的事
      if (ev.src === 'ambient') return [P('cochlea', clamp01(num(ev.s, 0.3)))];

      return ev.src === 'music' ? [P('cochlea', 0.6)] : [P('auditoryCortex', clamp01(0.25 + 0.35 * num(ev.arousal, 0.3)))];
    }

    // 2026-11-05 鼻子器官（src/organs/nose-organ.js）：新闻到一股味道（闻久了淡了的不算）。嗅球是 nerves-physio.js 挂的，没挂就不打。
    case 'smelled': { return ctx?.reg?.nodes?.olfBulb ? [P('olfBulb', clamp01(num(ev.s, 0.5)))] : [];
    }

    // 2026-11-05 声带器官（src/organs/larynx-organ.js）：真发出一条语音。说话的通路（布洛卡、运动皮层）动一下，声带节点按说了多久打；
    // 声带节点是 nerves-physio.js 挂的，没挂就只动皮层那两个。
    case 'spoke': {
      const talk = [P('broca', 0.3), P('motorCortex', 0.3)];

      return ctx?.reg?.nodes?.larynx ? [...talk, P('larynx', clamp01(0.45 + 0.05 * num(ev.seconds, 3)))] : talk;
    }

    // 2026-11-06 海马体器官（src/organs/hippocampus-organ.js）：记下新的（瞬间、经历库）、想起了（叫醒时递过去的 / 她自己搜的）。
    // 一分钟里同一种只来一个事件，n 是条数，多了打得重一点但封顶。她自己去搜是主动回想：海马再带楔前叶（回想画面，Cabeza & St Jacques 2007）。
    case 'remembered': { return [P('hippocampus', clamp01((ev.what === 'experience' ? 0.3 : 0.35) + 0.05 * Math.min(6, num(ev.n, 1))))];
    }

    case 'recalled': {
      return ev.how === 'self'
        ? [P('hippocampus', clamp01(0.5 + 0.05 * Math.min(4, num(ev.n, 1)))), P('precuneus', 0.25)]
        : [P('hippocampus', clamp01(0.25 + 0.03 * Math.min(5, num(ev.n, 1))))];
    }

    case 'moved': { return [P('insula', 0.4 * strength), P('vmpfc', 0.3 * strength), P('vta', 0.2 * strength)];
    } // 被打动：岛叶、腹内侧前额叶（Immordino-Yang 2009）

    case 'reading': { return [P('wernicke', 0.3), P('dlpfc', 0.3), P('hippocampus', 0.15)];
    } // 2026-10-30 图书馆：读书（理解语言、集中注意、记）

    case 'tea': { return [P('hypothalamus', 0.2), P('nacc', 0.2)];
    } // 2026-10-30 图书馆：下午茶（放松）

    case 'read_good': { return [P('wernicke', 0.4 * strength), P('vta', 0.3 * strength)];
    }

    case 'repeated': { return [P('striatum', 0.2 * strength)];
    }

    case 'pleasant': { return [P('nacc', 0.3), P('hypothalamus', 0.2)];
    }

    case 'sun': { return [P('scn', 0.3)];
    }

    case 'sleep': { return [{ kind: 'sleep', at: t }];
    }

    case 'wake': { return [{ kind: 'wake', at: t }];
    }

    case 'appraisal': { return [{ kind: 'appraisal', at: t, value: ev.value, s: Number.isFinite(+ev.strength) ? clamp01(+ev.strength) : 1, from: ev.from || '' }];
    }

    default: { return [];
    }
  }
}

// ── 带文件的影子记录器 ──────────────────────────────────────────────────────────
function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

/**
 * 学到的线存哪：她脑子里的 .索引/神经.json（路径从 brains.js 取）。
 * 项目根按 stateDir 推（小鲸鱼 <根>/state，姐姐 <根>/sister/state）；那个根下面没有 brain/brains.json（测试的临时目录）就存在 stateDir 里，
 * 这样测试不会写进真的脑子。
 */
/**
 * 心情事件（{ positive, negative } 0～1）→ 一次「想过之后的理解」，没必要时返回 null（2026-11-10）。
 * 心情是定时读的水平量，变化不大时半小时最多算一次，免得同一个心情反复打。last：上次算过的 { at, positive, negative }。
 */
export function moodAppraisal(ev, last, at, { minGapMs = 30 * MIN, minDelta = 0.08 } = {}) {
  const pos = clamp01(num(ev?.positive));
  const neg = clamp01(num(ev?.negative));

  if (Math.abs(pos - neg) < 0.05) return null;

  if (last && at - last.at < minGapMs && Math.abs(pos - last.positive) + Math.abs(neg - last.negative) < minDelta) return null;

  return { value: neg > pos ? 'threat' : pos >= 0.5 ? 'warm' : 'calm', strength: Math.min(0.7, 0.3 + Math.max(pos, neg)) };
}

export function defaultNerveLearnFile(who, stateDir) {
  const root = rootFromStateDir(stateDir, who); // 2026-12-16 姐姐、白珑的 state 都在两层下

  // 2026-12-16 白珑的脑子还没进 brains.json：放她自己脑子目录的 .索引/ 下（目录不在就放 stateDir）
  if (who === 'sanmei') { const idx = path.join(brainDirOf(root, who), '.索引');

 return fs.existsSync(idx) ? path.join(idx, '神经.json') : path.join(stateDir, `nerves-${who}.learned.json`); }

  if (fs.existsSync(path.join(root, 'brain', 'brains.json'))) {
    try { return path.join(createBrains(root).brainOf(who === 'fish' ? 'whale' : 'sister').indexDir, '神经.json'); } catch { /* 读不到就放 stateDir */ }
  }

  return path.join(stateDir, `nerves-${who}.learned.json`);
}

/**
 * 一个女儿的神经通路图影子（hormone-feed.js 的 createHormoneFeed 里顺带建）。
 * - record(event)：跟激素影子同一份事件（外加 appraisal），绝不抛；
 * - tick(now)：每分钟一拍：推进到现在、读激素水平当调质、写一行 state/nerves-<who>.jsonl、存快照 state/nerves-<who>.json；
 * - snapshot()：当前快照（见 snapshotOf）；topology()：静态结构；
 * - registerNodes / registerEdges / setSlot：以后的模块往网上挂东西。
 * opts：who、stateDir、learnFile（默认 defaultNerveLearnFile）、cfg、skewMs、clock、interests、getLevels、isAsleep、maxBytes、keepDays、minGapMs、onError。
 */
export function createNerveShadow({
  who, stateDir, learnFile, cfg = {}, skewMs = () => 0, clock = () => Date.now(), interests: interests0 = [], getLevels = () => {},
  isAsleep = () => {}, maxBytes = 5 * 1024 * 1024, keepDays = 30, minGapMs = 55e3, learnSaveMs = 10 * MIN, logPulses = 12, onError = () => {},
  physio = null, // 2026-11-05 接身体核心（src/nerves-physio.js 注入，避免互相 import）：{ attach(reg), read() → now, inputs(now, at), tonic(now, reg, 旧调质) }
} = {}) {
  if (who !== 'fish' && who !== 'sister' && who !== 'sanmei') throw new Error(`who 只能是 fish 或 sister（或 sanmei）：${who}`); // 2026-12-16 白珑

  const ctx = makeContext({ who, cfg });

  if (physio?.attach) physio.attach(ctx.reg);

  // 2026-11-10：睡眠开关放电了也连不到任何地方，先开脑电波这一组（睡醒翻转、丘脑闸门）；别的占位边等要用时再开
  for (const slot of cfg.slotsOn ?? ['brainwave']) setSlot(ctx.reg, slot, true);

  const stateFile = path.join(stateDir, `nerves-${who}.json`);
  const logFile = path.join(stateDir, `nerves-${who}.jsonl`);
  const topoFile = path.join(stateDir, `nerves-topology-${who}.json`);
  const lfile = learnFile || defaultNerveLearnFile(who, stateDir);
  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };

  const safe = (fn, d) => { try { const v = fn();

 return v === undefined ? d : v; } catch { return d; } };

  const now0 = clock();
  const savedLearn = readJson(lfile);
  const savedSnap = readJson(stateFile);
  // 重启接着算：两小时内的快照把各节点活动度接上（学到的线另外从 神经.json 读）
  const fresh = savedSnap && savedSnap.v === 1 && now0 - num(savedSnap.t) < 2 * 3600e3 ? savedSnap.nodes : null;
  let st = createNet(ctx, { now: now0, learned: savedLearn?.learned || {}, asleep: Boolean(safe(isAsleep, false)), nodes: fresh });
  let interests = interestList(interests0);
  let pendingTypes = [];
  let lastLineAt = 0;
  let physioTonic = null; // 2026-11-23 上一拍身体核心换算的调质
  let lastPulseLogged = 0;
  let logDay = '';
  let learnDirty = false;
  let lastLearnSave = now0;
  let topoWritten = '';
  let lastMood = null;

  const levelsNow = () => safe(getLevels);
  const asleepNow = () => { const a = safe(isAsleep);

 return typeof a === 'boolean' ? a : undefined; };

  const saveLearned = () => {
    try {
      writeJsonAtomic(lfile, {
        v: 1, who, updated: new Date(clock()).toISOString(), note: '神经通路图学到的线（特征 → 感受节点），见 src/nerves.js', learned: st.learned,
      });
      learnDirty = false;
      lastLearnSave = clock();
    } catch (error) { onError(error); }
  };

  const writeTopo = () => {
    if (topoWritten === ctx.reg.version) return;

    try { writeJsonAtomic(topoFile, topologyOf(ctx.reg)); topoWritten = ctx.reg.version; } catch (error) { onError(error); }
  };

  function rotateIfNeeded(day) {
    const base = logFile.replace(/\.jsonl$/, '');
    let size = 0;

    try { size = fs.statSync(logFile).size; } catch { return; }

    const dayChanged = logDay && logDay !== day;

    if (!dayChanged && size < maxBytes) return;

    const tag = dayChanged ? logDay : day;
    let target = `${base}.${tag}.jsonl`;

    for (let n = 2; fs.existsSync(target); n += 1) target = `${base}.${tag}.${n}.jsonl`;

    fs.renameSync(logFile, target);
    const prefix = `${path.basename(base)}.`;
    const cutoff = new Date(Date.parse(`${day}T00:00:00Z`) - keepDays * DAY).toISOString().slice(0, 10);

    for (const f of fs.readdirSync(stateDir)) {
      const m = f.startsWith(prefix) && f.match(/\.(\d{4}-\d{2}-\d{2})(?:\.\d+)?\.jsonl$/);

      if (m && m[1] < cutoff) { try { fs.unlinkSync(path.join(stateDir, f)); } catch { /* 下次再删 */ } }
    }
  }

  const lastLearnAt = () => (st.learnLog.length > 0 ? st.learnLog.at(-1).at : 0);

  return {
    who,
    stateFile,
    logFile,
    topoFile,
    learnFile: lfile,
    get registry() { return ctx.reg; },
    get context() { return ctx; },
    setInterests(list) { interests = interestList(list); },
    /** 喂一个事件（跟激素影子同一份；另外认 { type: 'appraisal', value, from, strength }）。绝不抛。 */
    record(event) {
      try {
        if (!event?.type) return;

        const at = Number.isFinite(+event.at) ? +event.at : clock();

        // 2026-11-10：她自己的心情（她写的心情行 / 心情插件）当成「想过之后的理解」，代替只靠回话关键词
        if (event.type === 'mood') {
          const m = moodAppraisal(event, lastMood, at);

          if (!m) return;

          lastMood = { at, positive: num(event.positive), negative: num(event.negative) };
          st = stepNet(st, { now: Math.max(st.t, at), inputs: [{ kind: 'appraisal', at, value: m.value, s: m.strength, from: '' }], levels: levelsNow(), asleep: asleepNow() }, ctx);
          pendingTypes.push(`mood_${m.value}`);

          return;
        }

        const inputs = eventInputs(event, ctx, { interests, at });

        if (inputs.length === 0) return;

        const before = lastLearnAt();
        st = stepNet(st, { now: Math.max(st.t, at), inputs, levels: levelsNow(), asleep: asleepNow() }, ctx);
        if (physioTonic) st.tonic = { ...st.tonic, ...physioTonic }; // 2026-11-23 调质用身体核心那份（stepNet 按老激素重算过，盖回来）
        pendingTypes.push(event.type);

        if (lastLearnAt() !== before) learnDirty = true;
      } catch (error) { onError(error); }
    },
    /** 她（模型）想过之后的理解：value = 'calm' | 'threat' | 'warm'，from = 'owner' | 'sister' | 'group'。 */
    appraise(value, { from = '', strength = 1, at } = {}) {
      this.record({ type: 'appraisal', value, from, strength, ...(at === undefined ? {} : { at }) });
    },
    /** 每分钟一拍。返回写下的那一行（没到一分钟返回 null）。 */
    tick(nowHost = clock()) {
      try {
        const before = lastLearnAt();
        // 身体核心每分钟的量往新器官节点打一下（冷、憋尿、饿……）；调质 11-23 起用身体核心那份（读不到才回旧的）
        const pn = physio ? safe(physio.read) : undefined;
        const pIn = pn ? safe(() => physio.inputs(pn, nowHost), []) : [];
        st = stepNet(st, { now: nowHost, inputs: pIn, levels: levelsNow(), asleep: asleepNow() }, ctx);
        // 2026-11-23 老大「影子全部落地」：调质的紧张性水平改用身体核心 13 种激素换算的那份（11-20 参考点按实测中位调过）；身体核心读不到就照旧用老的
        { const tp = pn && physio?.tonic ? safe(() => physio.tonic(pn, ctx.reg, st.tonic), null) : null; physioTonic = tp; if (tp) st.tonic = { ...st.tonic, ...tp }; }
        pruneLearned(st, ctx, st.t);

        if (lastLearnAt() !== before) learnDirty = true;

        if (lastLineAt && nowHost - lastLineAt < minGapMs) return null;

        const stamp = bjStamp(nowHost - skew());
        const snap = snapshotOf(st, ctx);
        const fresh = st.pulses.filter((p) => p.n > lastPulseLogged);
        const changed = st.learnLog.filter((x) => x.at > (lastLineAt || 0));
        const act = {};

        for (const [id, x] of Object.entries(snap.nodes)) if (Math.abs(x.a - ctx.reg.nodes[id].base) >= 0.02) act[id] = x.a;

        // 2026-11-06 身14：回落半衰期几秒的感官节点（听神经、舌头……），一分钟一格的 act 看不到它们亮过，这里记这一分钟里到过的最大一下
        const hit = {};

        for (const p of fresh) if (p.sg > 0 && ctx.reg.nodes[p.t]?.hl <= 3) hit[p.t] = Math.max(hit[p.t] || 0, p.s);

        const line = {
          at: new Date(nowHost).toISOString(),
          bj: `${stamp.day} ${stamp.hm}`,
          day: stamp.day,
          asleep: st.asleep,
          act,
          mods: snap.mods,
          pulses: fresh.length,
          top: [...fresh].sort((a, b) => b.s - a.s).slice(0, logPulses).map((p) => ({ f: p.f, t: p.t, ar: p.ar, s: p.s, sg: p.sg })),
          queued: snap.inFlight.length,
          ev: pendingTypes,
        };

        if (Object.keys(hit).length > 0) line.hit = hit;

        if (changed.length > 0) line.learn = changed.slice(-10).map((x) => ({ k: x.k, dw: x.dw, w: x.w }));

        if (pn) { // 并排：读身体核心激素算的调质（影子对照，不替换 mods）
          const tp = safe(() => physio.tonic(pn, ctx.reg, st.tonic), null);

          if (tp) line.modsPhysio = Object.fromEntries(Object.entries(tp).map(([k, v]) => [k, r3(v)]));
          line.physioIn = pIn.map((x) => x.node);
        }

        pendingTypes = [];
        lastPulseLogged = st.pulseSeq;

        try {
          fs.mkdirSync(stateDir, { recursive: true });
          rotateIfNeeded(stamp.day);
          fs.appendFileSync(logFile, `${JSON.stringify(line)}\n`);
          writeJsonAtomic(stateFile, { ...snap, at: line.at, bj: line.bj, topoFile: path.basename(topoFile), ...(line.modsPhysio ? { modsPhysio: line.modsPhysio } : {}) }); // modsPhysio：控制台对照列用（11-05，影子）
          writeTopo();
        } catch (error) { onError(error); }

        logDay = stamp.day;
        lastLineAt = nowHost;

        if (learnDirty && nowHost - lastLearnSave >= learnSaveMs) saveLearned();

        return line;
      } catch (error) { onError(error);

 return null; }
    },
    /** 当前快照（推进到现在；不写盘）。 */
    snapshot(nowHost = clock()) {
      try {
        st = stepNet(st, { now: nowHost }, ctx);

        return snapshotOf(st, ctx);
      } catch (error) { onError(error);

 return null; }
    },
    topology() { return topologyOf(ctx.reg); },
    registerNodes(list) { registerNodes(ctx.reg, list);

 for (const n of list) if (!st.nodes[n.id]) st.nodes[n.id] = { a: ctx.reg.nodes[n.id].base, t: st.t, inh: 0, last: 0 }; },
    registerEdges(list) { registerEdges(ctx.reg, list); },
    setSlot(slot, on = true) { setSlot(ctx.reg, slot, on); },
    /** 立刻把学到的线存盘（平时每 learnSaveMs 存一次）。 */
    save() { saveLearned(); },
  };
}
