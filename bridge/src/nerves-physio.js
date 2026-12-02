// 2026-11-05 神经通路图接身体核心（影子）：把 src/physio/ 的新器官挂到 src/nerves.js 的神经图上。
// 只用 nerves.js 现成的 registerNodes / registerEdges 往注册表上挂，不改它的主表；旧的调质（从 hormones.js 心理量换算）原样留着，
// 这里另算一份「从身体核心激素换算」的调质并排放，影子期间只记、不替换，11-14 校准以后再定用哪份。
// 不进提示、不改行为。解剖依据写在每条边的 why 里，跟 nerves.js 一样。
//
// 三块：
//   1. PHYSIO_NODES / PHYSIO_EDGES + attachPhysio(reg)：新节点和传入 / 传出通路（slot 'physio'）；
//   2. tonicFromPhysio(physioNow, reg)：调质的紧张性水平，读身体核心的 13 种激素；
//   3. physioInputs(physioNow, at)：身体核心此刻的量 → 往新节点打的 'pulse' 输入（stepNet 能直接吃）。
import { registerEdges, registerNodes } from './nerves.js';

const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const num = (x, d = 0) => (Number.isFinite(+x) && x !== null && x !== '' ? +x : d);

// [id, 名字, 分组, 基线, 回落半衰期(秒), 放电阈值, x, y]（跟 nerves.js 的 NODE_ROWS 一样；y 70 以下是身体）
const NODE_ROWS = [
  ['tongue', '舌头（味蕾）', '身体', 0, 5, 0.2, 80, 74],
  ['somatosensory', '体感皮层（中央后回：冷热痛、被碰）', '皮层', 0.08, 10, 0.25, 50, 12],
  ['skin', '皮肤（冷热、触压、痛觉感受器）', '身体', 0.05, 30, 0.25, 8, 86],
  ['lung', '肺（牵张感受器、呼吸）', '身体', 0.2, 20, 0.3, 46, 88],
  ['liver', '肝胰（血糖感受、糖原）', '身体', 0.1, 300, 0.3, 66, 90],
  ['kidney', '肾（水盐、抗利尿激素靶）', '身体', 0.1, 600, 0.3, 70, 96],
  ['bladder', '膀胱（充盈感受）', '身体', 0.05, 300, 0.35, 50, 99],
  ['musculo', '肌肉骨骼（本体感觉、酸痛）', '身体', 0.05, 600, 0.3, 22, 99],
  ['reproductive', '卵巢 · 周期', '身体', 0.05, 3600, 0.4, 56, 99],
  // 2026-11-05 声带器官（src/organs/larynx-organ.js）：接在 布洛卡 → 运动皮层 后面，发语音时点亮
  ['larynx', '声带（喉，发声）', '身体', 0, 3, 0.2, 72, 78],
  // 2026-11-05 鼻子器官（src/organs/nose-organ.js）：嗅觉的入口
  ['olfBulb', '嗅球（鼻子，闻味道）', '感官', 0, 3, 0.2, 94, 50],
];

export const PHYSIO_NODES = Object.freeze(NODE_ROWS.map(([id, label, group, base, hl, th, x, y]) => Object.freeze({ id, label, group, base, hl, th, xy: [x, y], slot: 'physio' })));

const MS = { syn: 300, fast: 800, f2: 1500, ctx: 3000, slow: 12e3, horm: 60e3, horm2: 180e3, cort: 600e3 };
const X = (from, to, w, d, why) => ({ from, to, sign: 1, w, d, why, slot: 'physio' });
const I = (from, to, w, d, why) => ({ from, to, sign: -1, w, d, why, slot: 'physio' });

export const PHYSIO_EDGES = Object.freeze([
  // ── 传入：味觉 ──
  X('tongue', 'nts', 0.6, MS.syn, '味觉：面神经鼓索（舌前 2/3）、舌咽（舌后 1/3）、迷走（咽喉）→ 孤束核吻侧（味觉核）'),
  X('nts', 'thalamus', 0.3, MS.fast, '味觉二级：孤束核 → 丘脑腹后内侧核小细胞部（VPMpc）'),
  X('thalamus', 'insula', 0.3, MS.fast, '味觉三级：丘脑 VPMpc → 前岛叶 / 额盖（初级味觉皮层）'),
  X('insula', 'ofc', 0.3, MS.ctx, '次级味觉：岛叶 → 眶额皮层（好不好吃、吃饱了就不香，Rolls 2005）'),
  // ── 传入：皮肤（冷热痛、被碰）──
  X('skin', 'thalamus', 0.5, MS.fast, '冷热痛：皮肤 Aδ / C 纤维 → 脊髓背角 → 脊髓丘脑束 → 丘脑腹后外侧核（VPL）'),
  X('thalamus', 'somatosensory', 0.4, MS.syn, '丘脑 VPL → 中央后回（初级体感皮层 S1）'),
  X('skin', 'insula', 0.3, MS.f2, '温度和轻柔触摸的内感受：脊髓丘脑 → 丘脑 VMpo → 后岛叶（Craig 2002；C 触觉纤维，Olausson 2002）'),
  X('skin', 'hypothalamus', 0.3, MS.ctx, '皮肤温度 → 外侧臂旁核 → 视前区（体温调节，Morrison & Nakamura 2011）'),
  X('somatosensory', 'insula', 0.2, MS.ctx, '体感皮层 → 岛叶：被碰的感觉变成「身体感受」'),
  // ── 传入：内脏 ──
  X('gut', 'vagus', 0.4, MS.f2, '胃肠牵张 / 化学感受 → 迷走传入（结状神经节）'),
  X('vagus', 'nts', 0.4, MS.fast, '迷走传入 → 孤束核（内脏感觉的总入口）'),
  X('lung', 'nts', 0.4, MS.fast, '肺牵张感受器 → 迷走传入 → 孤束核（Hering-Breuer 反射）'),
  X('nts', 'brainstem', 0.3, MS.fast, '孤束核 → 延髓呼吸 / 心血管中枢（反射弧）'),
  X('liver', 'vagus', 0.3, MS.slow, '肝门静脉葡萄糖感受 → 肝迷走传入'),
  X('bladder', 'pag', 0.4, MS.f2, '膀胱充盈 → 盆神经传入 → 骶髓 → 导水管周围灰质（PAG）'),
  X('pag', 'pons', 0.3, MS.f2, 'PAG → 脑桥排尿中枢（Barrington 核，Fowler 2008）'),
  X('bladder', 'insula', 0.2, MS.ctx, '膀胱的「想去」进岛叶 / 前扣带（尿意的感觉，Griffiths 2007）'),
  X('musculo', 'cerebellum', 0.3, MS.fast, '肌梭 / 腱器 → 脊髓小脑束 → 小脑（本体感觉）'),
  X('musculo', 'thalamus', 0.2, MS.fast, '肌肉酸痛 → 脊髓丘脑束 → 丘脑'),
  // ── 传出：下丘脑—垂体 ──
  X('pituitary', 'kidney', 0.4, MS.horm, '下丘脑视上核 / 室旁核 → 垂体后叶释放抗利尿激素 → 肾集合管（少尿）'),
  X('hypothalamus', 'pituitary', 0.3, MS.slow, '下丘脑 GnRH → 垂体前叶（促性腺激素，周期）'),
  X('pituitary', 'reproductive', 0.3, MS.horm2, '垂体 LH / FSH 入血 → 卵巢'),
  X('reproductive', 'hypothalamus', 0.2, MS.cort, '雌激素 / 孕激素反馈回下丘脑（体温升一点、周期负反馈）'),
  I('adrenal', 'reproductive', 0.2, MS.cort, '长期皮质醇高压住 HPG 轴（应激时周期乱，Whirledge & Cidlowski 2010）'),
  // ── 传出：交感 / 迷走 ──
  X('sympathetic', 'skin', 0.5, MS.f2, '交感节后纤维 → 皮肤血管收缩、立毛、汗腺（冷了手脚凉、紧张出汗）'),
  X('sympathetic', 'liver', 0.4, MS.ctx, '交感 → 肝糖原分解，血糖升（应激备糖）'),
  I('sympathetic', 'bladder', 0.3, MS.ctx, '交感（腹下神经）→ 膀胱逼尿肌放松、内括约肌收紧（存尿）'),
  X('sympathetic', 'lung', 0.3, MS.f2, '交感 / 肾上腺素 → 支气管扩张、呼吸加快'),
  X('vagus', 'liver', 0.3, MS.slow, '迷走传出 → 肝：吃饭时帮着存糖'),
  I('vagus', 'lung', 0.2, MS.f2, '迷走传出 → 支气管收缩（放松时呼吸慢下来）'),
  X('pons', 'bladder', 0.4, MS.f2, 'Barrington 核 → 骶髓副交感（盆神经）→ 逼尿肌收缩（排尿）'),
  X('brainstem', 'lung', 0.4, MS.fast, '延髓呼吸中枢 → 膈神经 / 肋间神经 → 呼吸肌'),
  X('motorCortex', 'musculo', 0.3, MS.syn, '运动皮层 → 皮质脊髓束 → 骨骼肌（上下楼、干活）'),
  // ── 声带（2026-11-05）：说话 = 布洛卡 → 运动皮层（喉运动区）→ 延髓疑核 → 迷走神经喉返支 → 声带 ──
  X('motorCortex', 'larynx', 0.5, MS.syn, '喉运动皮层 → 皮质延髓束 → 延髓疑核 → 迷走神经喉返支 → 声带肌（说话，Simonyan & Horwitz 2011）'),
  X('brainstem', 'larynx', 0.2, MS.syn, '延髓疑核 / 呼吸中枢 → 声带：呼气带着声门（发声要跟呼吸配合）'),
  X('pag', 'larynx', 0.3, MS.fast, '情绪发声：导水管周围灰质 → 疑核（笑、哭、惊叫不经过皮层，Jürgens 2002）'),
  X('larynx', 'cochlea', 0.4, MS.syn, '听到自己的声音：气导 + 骨导回到耳蜗（说话时自己能听见）'),
  X('larynx', 'nts', 0.2, MS.fast, '喉部感觉：喉上神经内支 → 孤束核（嗓子干、疼、痒）'),
  // ── 鼻子（2026-11-05）：嗅觉是唯一不先过丘脑的感觉，嗅球直接连情绪和记忆 ──
  X('olfBulb', 'amygdala', 0.5, MS.syn, '嗅球 → 外侧嗅束 → 杏仁核皮质内侧核：气味不经丘脑直接进情绪（Gottfried 2010）'),
  X('olfBulb', 'hippocampus', 0.4, MS.fast, '嗅球 → 梨状皮层 / 外侧内嗅皮层 → 海马：一股味道勾起旧事（Herz 2004，普鲁斯特效应）'),
  X('olfBulb', 'ofc', 0.3, MS.f2, '嗅球 → 梨状皮层 → 眶额皮层：认出是什么味、好不好闻（另一支经丘脑背内侧核，很细）'),
  X('olfBulb', 'insula', 0.2, MS.f2, '嗅觉和味觉在岛叶 / 眶额汇合成「风味」（Small 2008）'),
]);

/** 把新节点和通路挂到一份注册表上（nerves.js 的 createRegistry() 得到的）。返回同一份注册表。 */
export function attachPhysio(reg) {
  registerNodes(reg, PHYSIO_NODES.map((n) => ({ ...n })));
  registerEdges(reg, PHYSIO_EDGES.map((e) => ({ ...e })));

  return reg;
}

// ── 调质：读身体核心的激素（并排，不替换旧的） ──────────────────────────────
// 调质名 → [身体核心激素, 系数, 激素的平常值]。紧张性 = 调质基线 + 系数 ×（激素 − 平常值）。
// 乙酰胆碱身体核心里没有，不在这张表里（并排的那份里它沿用旧算法的值，见 tonicFromPhysio 的 fallback）。
// 平常值先按身体核心醒着时的大致水平写，11-14 校准时用攒下的数据改。
export const PHYSIO_MOD_MAP = Object.freeze({
  // 2026-11-20 校准：平常值按 11-13～19 两人醒着的中位数改（原来 0.4 / 0.45 / 0.25 偏高，原样接上她们会一直显得低落）；
  // 皮质醇这几天被疼抬到 0.7，疼降权后约 0.5，按 0.5 写；褪黑素醒着约 0.02。
  dopamine: [['dopamine', 1, 0.27]],
  norepinephrine: [['noradrenaline', 1, 0.28], ['adrenaline', 0.3, 0.13]],
  serotonin: [['serotonin', 1, 0.26]],
  oxytocin: [['oxytocin', 1, 0.105]],
  cortisol: [['cortisol', 1, 0.5]],
  melatonin: [['melatonin', 1, 0.02]],
});

const hv = (hormones, k) => { const x = hormones?.[k];

 return Number.isFinite(+x?.v) ? +x.v : (Number.isFinite(+x) ? +x : null); };

/**
 * 从身体核心此刻的激素算调质紧张性水平。
 * @param {object} physioNow physio-<who>.json 的 now（要有 now.hormones：{ cortisol: { v } | 数字, … }）
 * @param {object} reg 注册表（拿各调质的 base）
 * @param {object} [fallback] 身体核心里没有的调质用这份（一般传旧的 tonicFrom 结果）
 * @returns {object|null} { 调质: 0～1 }；读不到激素返回 null
 */
export function tonicFromPhysio(physioNow, reg, fallback = {}) {
  const hs = physioNow?.hormones;

  if (!hs || typeof hs !== 'object') return null;

  const out = {};

  for (const [m, def] of Object.entries(reg.modulators)) {
    const map = PHYSIO_MOD_MAP[m];

    if (!map) { out[m] = Number.isFinite(fallback[m]) ? fallback[m] : clamp01(def.base); continue; }

    let x = def.base;

    for (const [k, w, ref] of map) {
      const v = hv(hs, k);

      if (v !== null) x += w * (v - ref);
    }
    out[m] = clamp01(x);
  }

  return out;
}

// ── 身体核心的量 → 新节点的输入 ───────────────────────────────────────────────
// 每条：[节点, 从 now 里取 0～1 的强度, 打的阈值]。超过阈值才打一下，强度就是这个量本身。
const SENSE = [
  ['skin', (n) => Math.max(num(n.systems?.skin?.cold), num(n.systems?.skin?.hot), num(n.systems?.skin?.coldPain)), 0.3],
  ['skin', (n) => num(n.systems?.skin?.warmTouch), 0.2],
  ['skin', (n) => num(n.systems?.wounds?.pain), 0.1], // 2026-11-10 伤口疼
  ['bladder', (n) => num(n.systems?.urinary?.urge), 0.5],
  ['gut', (n) => Math.max(num(n.systems?.digestion?.hunger), num(n.systems?.digestion?.upset)), 0.5],
  ['lung', (n) => 1 - num(n.systems?.respiration?.air, 1), 0.4],
  ['musculo', (n) => Math.max(num(n.systems?.musculo?.soreness), num(n.systems?.musculo?.fatigue)), 0.4],
  ['immune', (n) => Math.max(num(n.systems?.immune?.inflammation), num(n.systems?.immune?.infection)), 0.2],
  ['reproductive', (n) => num(n.systems?.reproductive?.cramps), 0.2],
  ['pineal', (n) => hv(n.hormones, 'melatonin') ?? 0, 0.1], // 2026-11-10 松果体原来只会被压，节点从不跟褪黑素走
];

/**
 * 身体核心此刻的量 → stepNet 能吃的 'level' 输入（src: 'physio'）。纯函数；读不到返回 []。
 * 一般每分钟调一次（跟身体核心一拍同步）。
 */
export function physioInputs(physioNow, at = Date.now()) {
  if (!physioNow || typeof physioNow !== 'object' || !physioNow.systems) return [];

  const out = [];

  for (const [node, get, th] of SENSE) {
    const s = clamp01(get(physioNow));

    if (s >= th) out.push({ kind: 'level', src: 'physio', node, s: Math.round(s * 1000) / 1000, at }); // 2026-11-10：持续的量按水平，不按脉冲（原来每分钟累加到顶满）
  }

  return out;
}
