// 神经通路图（2026-10-30，src/nerves.js）：纯函数 + 假时钟 + 临时目录，不碰活的 QQ、DSH、配置、进程，也不写真的脑子。
// 覆盖：脉冲按延迟到达、抑制有效、快路先到慢路后到且慢路能压下快路、调质广播改变增益、赫布学习变粗且有上限会衰减、
// 性格让两人不一样、持久化能读回来、快照格式稳定；另外测 hormone-feed 顺带驱动神经网（关了不写、出错不抛）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  EDGES, MODULATORS, NERVE_PERSONAS, NODES, SLOTS, createNerveShadow, createNet, createRegistry, defaultNerveLearnFile, eventInputs,
  learnedList, makeContext, moodAppraisal, registerEdges, registerNodes, setSlot, snapshotOf, stepNet, stimulusFeatures, tonicFrom, topologyOf,
} from '../src/nerves.js';
import { attachPhysio } from '../src/nerves-physio.js';
import { createHormoneFeed } from '../src/hormone-feed.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'nerves-'));
const T0 = Date.parse('2026-10-30T02:00:00Z');
const at = (st, ctx, t) => stepNet(st, { now: t }, ctx);
const act = (st, ctx, id) => snapshotOf(st, ctx).nodes[id].a;
const threatMsg = (t, from = 'owner') => ({ kind: 'stimulus', at: t, from, threat: 1, warm: 0, feats: [] });

// 一张三个节点的小网：A →(+，5 秒) C，B →(−，1 秒) C
function tinyCtx() {
  const reg = createRegistry({ nodes: [], edges: [], modulators: {}, slots: {} });
  registerNodes(reg, [
    { id: 'A', base: 0, hl: 60, th: 0.1 }, { id: 'B', base: 0, hl: 60, th: 0.1 }, { id: 'C', base: 0.1, hl: 60, th: 0.9 },
  ]);
  registerEdges(reg, [
    { from: 'A', to: 'C', sign: 1, w: 0.8, d: 5000, why: 'test' },
    { from: 'B', to: 'C', sign: -1, w: 0.9, d: 1000, why: 'test' },
  ]);

  return makeContext({ who: 'default', registry: reg });
}

// ① 数据表：几十个节点、几百条通路，每条都有依据；挂载点都预留了
{
  assert.ok(NODES.length >= 40 && NODES.length <= 60, `节点数 ${NODES.length}`);
  assert.ok(EDGES.length >= 200, `通路数 ${EDGES.length}`);
  for (const id of ['cochlea', 'thalamus', 'amygdala', 'hippocampus', 'vmpfc', 'dlpfc', 'nacc', 'vta', 'hypothalamus', 'pituitary', 'adrenal', 'brainstem', 'heart', 'vagus', 'auditoryCortex', 'pcc', 'precuneus', 'striatum', 'cerebellum', 'insula', 'premotor', 'ipl']) {
    assert.ok(NODES.some((n) => n.id === id), `有节点 ${id}`);
  }
  const ids = new Set(NODES.map((n) => n.id));
  for (const e of EDGES) {
    assert.ok(ids.has(e.from) && ids.has(e.to), `边两头都存在：${e.from} → ${e.to}`);
    assert.ok(e.why && e.why.length > 3, `边有依据：${e.from} → ${e.to}`);
    assert.ok(e.d >= 0 && e.w >= 0 && (e.sign === 1 || e.sign === -1));
  }
  assert.ok(EDGES.some((e) => e.from === 'vmpfc' && e.to === 'amygdala' && e.sign === -1 && e.bySource), '前额叶 → 杏仁核是抑制，按来源分');
  assert.ok(EDGES.some((e) => e.from === 'thalamus' && e.to === 'amygdala' && e.d <= 1000), '丘脑 → 杏仁核是快路');
  assert.ok(EDGES.some((e) => e.from === 'pituitary' && e.to === 'adrenal' && e.d >= 60e3), '垂体 → 肾上腺是分钟级的慢路');
  for (const slot of ['sleepReplay', 'brainwave', 'heartFast', 'load', 'energy', 'sickness', 'bonds', 'contagion', 'wander', 'practice']) {
    assert.ok(SLOTS[slot], `预留挂载点 ${slot}`);
    assert.ok(EDGES.some((e) => e.slot === slot), `挂载点 ${slot} 上有占位边`);
  }
  for (const m of ['dopamine', 'norepinephrine', 'serotonin', 'oxytocin', 'cortisol', 'acetylcholine']) assert.ok(MODULATORS[m], `调质 ${m}`);
  const topo = topologyOf(createRegistry());
  assert.equal(topo.nodes.length, NODES.length);
  assert.equal(topo.edges.length, EDGES.length);
  assert.ok(topo.version, '结构有版本号');
  ok(`数据表：${NODES.length} 个节点、${EDGES.length} 条通路（${EDGES.filter((e) => e.on === false).length} 条占位），每条有依据；挂载点齐`);
}

// ② 脉冲按延迟到达
{
  const ctx = tinyCtx();
  let st = createNet(ctx, { now: T0 });
  st = stepNet(st, { now: T0, inputs: [{ kind: 'pulse', at: T0, node: 'A', s: 0.8 }] }, ctx);
  assert.ok(act(st, ctx, 'A') > 0.5, 'A 被打了一下');
  st = at(st, ctx, T0 + 4900);
  assert.ok(Math.abs(act(st, ctx, 'C') - 0.1) < 1e-6, 'C 在 5 秒之前没动');
  assert.equal(snapshotOf(st, ctx).inFlight.length, 1, '有一个脉冲还在路上');
  st = at(st, ctx, T0 + 5100);
  assert.ok(act(st, ctx, 'C') > 0.4, `C 在 5 秒时被推高（${act(st, ctx, 'C')}）`);
  const p = st.pulses.find((x) => x.t === 'C');
  assert.equal(p.ar - p.em, 5000, '到达时刻 = 发出 + 延迟');
  assert.ok(p.s < 0.8 * 0.8, '沿途衰减（权重 × atten）');
  ok('脉冲：按延迟到达、到达前目标不动、沿途衰减');
}

// ③ 抑制有效
{
  const ctx = tinyCtx();
  const run = (withB) => {
    let st = createNet(ctx, { now: T0 });
    const inputs = [{ kind: 'pulse', at: T0, node: 'A', s: 0.8 }];
    if (withB) inputs.push({ kind: 'pulse', at: T0 + 3000, node: 'B', s: 0.8 });
    st = stepNet(st, { now: T0, inputs }, ctx);
    return act(at(st, ctx, T0 + 5100), ctx, 'C');
  };
  const plain = run(false);
  const inhibited = run(true);
  assert.ok(inhibited < plain * 0.6, `先被抑制，后来的兴奋打折扣（${inhibited} < ${plain}）`);
  // 已经活跃的节点被抑制，活动度直接下来
  let st = createNet(ctx, { now: T0 });
  st = stepNet(st, { now: T0, inputs: [{ kind: 'pulse', at: T0, node: 'C', s: 0.6 }] }, ctx);
  const high = act(st, ctx, 'C');
  st = stepNet(st, { now: T0 + 100, inputs: [{ kind: 'pulse', at: T0 + 100, node: 'C', s: 0.7, sign: -1 }] }, ctx);
  assert.ok(act(st, ctx, 'C') < high * 0.5, '抑制把活动度压下来');
  assert.ok(snapshotOf(st, ctx).nodes.C.inh > 0.5, '留下「压着」');
  ok('抑制：压下活动度，并让之后的兴奋打折扣');
}

// ④ 快路先到、慢路后到；慢路（她想明白了）能把快路压下来
{
  const ctx = makeContext({ who: 'fish' });
  let st = createNet(ctx, { now: T0 });
  st = stepNet(st, { now: T0, inputs: [threatMsg(T0)] }, ctx);
  st = at(st, ctx, T0 + 2500);
  const amyEarly = act(st, ctx, 'amygdala');
  const heartEarly = act(st, ctx, 'heart');
  assert.ok(amyEarly > 0.35, `两秒多杏仁核就「一紧」（${amyEarly}）`);
  const firstAmy = st.pulses.find((p) => p.t === 'amygdala' && p.f === 'thalamus');
  assert.ok(firstAmy && firstAmy.ar - T0 <= 1500, `丘脑 → 杏仁核 1.5 秒内到（${firstAmy?.ar - T0}ms）`);
  st = at(st, ctx, T0 + 6000);
  assert.ok(act(st, ctx, 'heart') > heartEarly + 0.1, `心跳随后上来（${act(st, ctx, 'heart')}）`);
  const firstCortexVm = (s) => s.pulses.find((p) => p.t === 'vmpfc' && p.f === 'wernicke');
  st = at(st, ctx, T0 + 16e3);
  const vmFromCortex = firstCortexVm(st);
  assert.ok(vmFromCortex && vmFromCortex.ar - T0 >= 10e3, `皮层慢路 → 前额叶要十几秒（${vmFromCortex?.ar - T0}ms）`);
  assert.ok(vmFromCortex.ar > firstAmy.ar, '快路先到、慢路后到');

  // 同一句话，一份 20 秒时想明白了（calm），一份没有
  const base = st;
  const calmed = stepNet(base, { now: T0 + 20e3, inputs: [{ kind: 'appraisal', at: T0 + 20e3, value: 'calm', from: 'owner' }] }, ctx);
  const ctrl = at(base, ctx, T0 + 20e3);
  const amyCalm = act(at(calmed, ctx, T0 + 24e3), ctx, 'amygdala');
  const amyCtrl = act(at(ctrl, ctx, T0 + 24e3), ctx, 'amygdala');
  assert.ok(amyCalm < amyCtrl * 0.75, `想明白了，杏仁核松下来（${amyCalm} < ${amyCtrl}）`);
  const heartCalm = act(at(calmed, ctx, T0 + 30e3), ctx, 'heart');
  const heartCtrl = act(at(ctrl, ctx, T0 + 30e3), ctx, 'heart');
  assert.ok(heartCalm <= heartCtrl, `心跳也慢下来（${heartCalm} ≤ ${heartCtrl}）`);
  // 理解成 threat：杏仁核反而被确认、维持
  const threat = stepNet(base, { now: T0 + 20e3, inputs: [{ kind: 'appraisal', at: T0 + 20e3, value: 'threat', from: 'owner' }] }, ctx);
  assert.ok(act(at(threat, ctx, T0 + 24e3), ctx, 'amygdala') > amyCalm, '理解成「真的在凶我」时不松');
  // 她回了那个人 = 想过了（代理）：按那句话的关键词给理解
  const replied = stepNet(base, { now: T0 + 20e3, inputs: [{ kind: 'reply', at: T0 + 20e3, from: 'owner' }] }, ctx);
  assert.ok(replied.pulses.some((p) => p.f === 'pfc'), '回了以后，前额叶给出理解');
  assert.ok(!replied.pending.owner, '那句话不再等着想');
  // 一直没回：过 autoMs 自己想明白一次
  const auto = at(base, ctx, T0 + ctx.c.appraisal.autoMs + 1000);
  assert.ok(auto.pulses.some((p) => p.f === 'pfc') || !auto.pending.owner, '一直没回，过一会儿自己想明白');
  ok(`快路 ${firstAmy.ar - T0}ms 先到、慢路 ${vmFromCortex.ar - T0}ms 后到；想明白（calm）后杏仁核 ${amyCtrl}→${amyCalm}；回了 = 想过了；没回过一会自己想明白`);
}

// ⑤ 调质广播改变增益（激素层 = 广播层）
{
  const ctx = makeContext({ who: 'default' });
  const calmLv = { stress: 0.1, security: 0.5, satisfaction: 0.4, alert: 0, focus: 0, sleepy: 0.15 };
  const stressLv = { ...calmLv, stress: 0.9, alert: 0.4 };
  const lovedLv = { ...calmLv, security: 0.95, satisfaction: 0.8 };
  const tonicStress = tonicFrom(stressLv, ctx.reg);
  const tonicCalm = tonicFrom(calmLv, ctx.reg);
  assert.ok(tonicStress.cortisol > tonicCalm.cortisol + 0.3, '压力高 → 皮质醇高（从激素水平换算，不另存一套）');
  assert.ok(tonicFrom(lovedLv, ctx.reg).oxytocin > tonicCalm.oxytocin + 0.2, '被在乎 → 催产素高');
  assert.deepEqual(tonicFrom(null, ctx.reg), Object.fromEntries(Object.entries(MODULATORS).map(([k, m]) => [k, m.base])), '激素没开 = 各回基线');
  const peak = (lv) => {
    let st = createNet(ctx, { now: T0 });
    st = stepNet(st, { now: T0, levels: lv, inputs: [threatMsg(T0)] }, ctx);
    let best = 0;
    for (let t = 500; t <= 8000; t += 500) { st = at(st, ctx, T0 + t); best = Math.max(best, act(st, ctx, 'amygdala')); }
    return { best, g: snapshotOf(createNet(ctx, { now: T0 }), ctx).nodes.amygdala.g, gNow: snapshotOf(stepNet(createNet(ctx, { now: T0 }), { now: T0, levels: lv }, ctx), ctx).nodes.amygdala.g };
  };
  const pc = peak(calmLv);
  const ps = peak(stressLv);
  const pl = peak(lovedLv);
  assert.ok(ps.gNow > pc.gNow * 1.3, `皮质醇 / 去甲肾上腺素抬高杏仁核增益（${ps.gNow} vs ${pc.gNow}）`);
  assert.ok(pl.gNow < pc.gNow * 0.9, `催产素 / 血清素压低杏仁核增益（${pl.gNow} vs ${pc.gNow}）`);
  assert.ok(ps.best > pc.best && pc.best > pl.best, `同一句话：压力大时更紧，被在乎时没那么紧（${ps.best} > ${pc.best} > ${pl.best}）`);
  // 相位性：中脑腹侧被盖区一放电，多巴胺马上高一截
  let st = createNet(ctx, { now: T0 });
  const da0 = snapshotOf(st, ctx).mods.dopamine;
  st = stepNet(st, { now: T0 + 100, inputs: [{ kind: 'pulse', at: T0, node: 'vta', s: 0.9 }] }, ctx);
  assert.ok(snapshotOf(st, ctx).mods.dopamine > da0 + 0.1, '源头核团放电 → 调质相位性升高');
  assert.ok(snapshotOf(st, ctx).nodes.nacc.g > 1.05, '多巴胺高 → 伏隔核增益高');
  ok(`调质：压力时杏仁核增益 ${ps.gNow}、平时 ${pc.gNow}、被在乎 ${pl.gNow}；多巴胺相位性释放改伏隔核增益`);
}

// ⑥ 赫布学习：常一起出现就变粗；有上限；会衰减；没感觉了会消退
{
  const ctx = makeContext({ who: 'sister' });
  const feat = '词:抱抱';
  let st = createNet(ctx, { now: T0 });
  let t = T0;
  const pair = (value = 'warm', threat = 0) => {
    st = stepNet(st, { now: t, inputs: [{ kind: 'stimulus', at: t, from: 'sister', warm: value === 'warm' ? 1 : 0, threat, feats: ['人:妹妹', feat] }] }, ctx);
    st = stepNet(st, { now: t + 20e3, inputs: [{ kind: 'appraisal', at: t + 20e3, value, from: 'sister' }] }, ctx);
    t += 10 * 60e3;
    st = at(st, ctx, t);
  };
  const wOf = (k) => learnedList(st, ctx, st.t, 999).find((x) => `${x.feat}>${x.to}` === k)?.w || 0;
  pair();
  const w1 = wOf(`${feat}>nacc`);
  assert.ok(w1 > 0, `一次就有一点点（${w1}）`);
  assert.ok(w1 < 0.05, '学得慢');
  for (let i = 0; i < 9; i += 1) pair();
  const w10 = wOf(`${feat}>nacc`);
  assert.ok(w10 > w1 * 4, `十次后明显变粗（${w10}）`);
  // 学到的线自己起作用：只出现特征（不给理解），伏隔核也先动一下
  const probe = stepNet(st, { now: t, inputs: [{ kind: 'stimulus', at: t, from: 'sister', warm: 0, threat: 0, feats: [feat] }] }, ctx);
  const condPulse = at(probe, ctx, t + 5000).pulses.find((p) => p.f === 'learned' && p.t === 'nacc');
  assert.ok(condPulse && condPulse.cond, '条件反射：特征一出现，伏隔核先被学来的线推一下');
  // 上限
  for (let i = 0; i < 150; i += 1) pair();
  const wMax = wOf(`${feat}>nacc`);
  assert.ok(wMax <= ctx.c.learn.max + 1e-9, `有上限（${wMax} ≤ ${ctx.c.learn.max}）`);
  assert.ok(wMax > w10, '一直在涨，但越粗涨得越慢');
  // 衰减：60 天不出现（姐姐半衰期 30 天）→ 约剩四分之一
  const later = stepNet(st, { now: t + 60 * 864e5 }, ctx);
  const wLater = learnedList(later, ctx, later.t, 999).find((x) => x.feat === feat && x.to === 'nacc')?.w || 0;
  assert.ok(Math.abs(wLater - wMax / 4) < 0.02, `会衰减（${wMax} → ${wLater}）`);
  // 消退：先学会「这个词 → 一紧」，再一直出现却没事
  const ctx2 = makeContext({ who: 'fish' });
  let s2 = createNet(ctx2, { now: T0 });
  let t2 = T0;
  const go = (threat, value) => {
    s2 = stepNet(s2, { now: t2, inputs: [{ kind: 'stimulus', at: t2, from: 'group', threat, warm: 0, feats: ['词:滚开'] }] }, ctx2);
    s2 = stepNet(s2, { now: t2 + 20e3, inputs: [{ kind: 'appraisal', at: t2 + 20e3, value, from: 'group' }] }, ctx2);
    t2 += 10 * 60e3;
    s2 = at(s2, ctx2, t2);
  };
  for (let i = 0; i < 15; i += 1) go(1, 'threat');
  const wFear = learnedList(s2, ctx2, s2.t, 999).find((x) => x.feat === '词:滚开' && x.to === 'amygdala')?.w || 0;
  assert.ok(wFear > 0.05, `学会了「这个词 → 杏仁核」（${wFear}）`);
  for (let i = 0; i < 15; i += 1) go(0, 'calm');
  const wExt = learnedList(s2, ctx2, s2.t, 999).find((x) => x.feat === '词:滚开' && x.to === 'amygdala')?.w || 0;
  assert.ok(wExt < wFear, `一直出现却没事，慢慢消退（${wFear} → ${wExt}）`);
  // 条数上限
  const ctx3 = makeContext({ who: 'fish', cfg: { learn: { maxEntries: 10 } } });
  let s3 = createNet(ctx3, { now: T0 });
  for (let i = 0; i < 12; i += 1) {
    s3 = stepNet(s3, { now: T0 + i * 1000, inputs: [{ kind: 'stimulus', at: T0 + i * 1000, from: 'group', threat: 1, warm: 0, feats: [`题:${i}`] }] }, ctx3);
  }
  s3 = at(s3, ctx3, T0 + 30 * 60e3);
  assert.ok(Object.keys(s3.learned).length <= 10, `条数有上限（${Object.keys(s3.learned).length}）`);
  ok(`赫布学习：1 次 ${w1}、10 次 ${w10}、160 次 ${wMax}（上限 ${ctx.c.learn.max}），60 天后 ${wLater}；消退 ${wFear}→${wExt}；条数有上限`);
}

// ⑦ 性格让两人不一样
{
  const fish = makeContext({ who: 'fish' });
  const sis = makeContext({ who: 'sister' });
  assert.ok(NERVE_PERSONAS.fish.nodeGain.amygdala > NERVE_PERSONAS.sister.nodeGain.amygdala, '妹妹杏仁核反应大（来自 hormones 的压力 gain）');
  assert.ok(NERVE_PERSONAS.fish.nodeHl.heart < NERVE_PERSONAS.sister.nodeHl.heart, '妹妹心跳恢复快');
  const heartTrace = (ctx) => {
    let st = createNet(ctx, { now: T0 });
    st = stepNet(st, { now: T0, inputs: [threatMsg(T0)] }, ctx);
    let peakH = 0;
    let peakAt = 0;
    for (let t = 500; t <= 15e3; t += 500) { st = at(st, ctx, T0 + t); const h = act(st, ctx, 'heart'); if (h > peakH) { peakH = h; peakAt = t; } }
    const afterOneMin = act(at(st, ctx, T0 + peakAt + 60e3), ctx, 'heart');
    return { peakH, rest: (afterOneMin - 0.3) / (peakH - 0.3) };
  };
  const hf = heartTrace(fish);
  const hs = heartTrace(sis);
  assert.ok(hf.peakH > hs.peakH, `同一句凶话，妹妹心跳起得更高（${r(hf.peakH)} > ${r(hs.peakH)}）`);
  assert.ok(hf.rest < hs.rest, `妹妹恢复得快（一分钟后剩 ${r(hf.rest)} vs ${r(hs.rest)}）`);
  // 姐姐：前额叶对外人压得住，对妹妹压不住（同样想明白了，松下来的比例不一样）
  const relief = (from) => {
    let st = createNet(sis, { now: T0 });
    st = stepNet(st, { now: T0, inputs: [threatMsg(T0, from)] }, sis);
    st = at(st, sis, T0 + 20e3);
    const before = act(st, sis, 'amygdala');
    st = stepNet(st, { now: T0 + 20e3, inputs: [{ kind: 'appraisal', at: T0 + 20e3, value: 'calm', from }] }, sis);
    st = at(st, sis, T0 + 23e3);
    let low = 1;
    for (const p of st.pulses) if (p.t === 'amygdala' && p.sg < 0 && p.ar > T0 + 20e3) low = Math.min(low, p.s);
    const inhS = st.pulses.filter((p) => p.t === 'amygdala' && p.sg < 0 && p.f === 'vmpfc' && p.ar > T0 + 20e3).reduce((m, p) => Math.max(m, p.s), 0);
    return { before, after: act(st, sis, 'amygdala'), inhS };
  };
  const rg = relief('group');
  const rs = relief('sister');
  assert.ok(rg.inhS > rs.inhS * 3, `姐姐的前额叶压群友那边的杏仁核压得狠，压妹妹那边压得轻（${r(rg.inhS)} vs ${r(rs.inhS)}）`);
  assert.ok(rg.after / Math.max(1e-6, rg.before) < rs.after / Math.max(1e-6, rs.before), '对外人很快淡下去，对妹妹的情绪留得住');
  // 输入分量：姐姐对妹妹的话反应强、对群友淡（hormones 的 source）
  const amyPeak = (ctx, from) => {
    let st = createNet(ctx, { now: T0 });
    st = stepNet(st, { now: T0, inputs: [{ kind: 'stimulus', at: T0, from, threat: 0.6, warm: 0, feats: [] }] }, ctx);
    let best = 0;
    for (let t = 500; t <= 5000; t += 500) { st = at(st, ctx, T0 + t); best = Math.max(best, act(st, ctx, 'amygdala')); }
    return best;
  };
  assert.ok(amyPeak(sis, 'sister') > amyPeak(sis, 'group'), '姐姐：妹妹的话比群友的话动静大');
  ok(`性格：心跳峰值 妹妹 ${r(hf.peakH)} / 姐姐 ${r(hs.peakH)}，一分钟后剩 ${r(hf.rest)} / ${r(hs.rest)}；姐姐前额叶压群友 ${r(rg.inhS)}、压妹妹 ${r(rs.inhS)}`);
}

function r(x) { return Math.round(x * 1000) / 1000; }

// ⑧ 事件翻译：不留原文、不存号码
{
  const ctx = makeContext({ who: 'sister' });
  const ins = eventInputs({ type: 'msg_from_sister', text: '姐姐抱抱我嘛，我好想你，今天看了猫' }, ctx, { interests: ['猫'], at: T0 });
  assert.equal(ins.length, 1);
  assert.equal(ins[0].kind, 'stimulus');
  assert.ok(ins[0].warm > 0.5, '撒娇认成暖');
  assert.ok(ins[0].feats.includes('人:妹妹') && ins[0].feats.includes('题:猫') && ins[0].feats.some((f) => f.startsWith('词:')), `特征：${ins[0].feats}`);
  assert.ok(!JSON.stringify(ins).includes('今天看了'), '输入里没有原文');
  assert.deepEqual(stimulusFeatures({ who: 'fish', from: 'sister' }), ['人:姐姐'], '小鲸鱼那边叫姐姐');
  assert.equal(eventInputs({ type: 'group_msg', toMe: false, text: 'x' }, ctx, { at: T0 })[0].idle, true, '群里不是冲她来的：只看一眼');
  assert.equal(eventInputs({ type: 'sent_to_owner' }, ctx, { at: T0 })[0].kind, 'reply', '她回了 = 想过了');
  assert.equal(eventInputs({ type: 'appraisal', value: 'warm', from: 'owner' }, ctx, { at: T0 })[0].value, 'warm', '理解的事件接口');
  assert.deepEqual(eventInputs({ type: 'mood', negative: 1 }, ctx, { at: T0 }), [], '心情是激素层的事（走广播），不另打脉冲');
  for (const type of ['tool_fail', 'novelty', 'created', 'posted', 'moved', 'sleep', 'wake', 'interrupted', 'praised', 'scolded']) {
    assert.ok(eventInputs({ type, from: 'owner' }, ctx, { at: T0 }).length > 0, `认得 ${type}`);
  }
  ok('事件翻译：激素影子的事件都认得；特征只有角色名 / 固定词表 / 兴趣词，不留原文');
}

// ⑨ 挂载接口：registerNodes / registerEdges / setSlot
{
  const ctx = makeContext({ who: 'fish' });
  const v0 = ctx.reg.version;
  const replay = ctx.reg.edges.filter((e) => e.slot === 'sleepReplay');
  assert.ok(replay.length > 0 && replay.every((e) => !e.on), '睡眠回放的占位边默认不传信号');
  setSlot(ctx.reg, 'sleepReplay', true);
  assert.ok(ctx.reg.edges.filter((e) => e.slot === 'sleepReplay').every((e) => e.on), 'setSlot 打开');
  assert.notEqual(ctx.reg.version, v0, '结构变了，版本号跟着变');
  registerNodes(ctx.reg, [{ id: 'heartRate', label: '心率（快层）', group: '身体', base: 0.3, hl: 10, th: 0.5, xy: [44, 96], slot: 'heartFast' }]);
  registerEdges(ctx.reg, [{ from: 'heart', to: 'heartRate', sign: 1, w: 0.9, d: 200, why: '测试：心率快层挂上来', slot: 'heartFast' }]);
  let st = createNet(ctx, { now: T0 });
  st = stepNet(st, { now: T0, inputs: [{ kind: 'pulse', at: T0, node: 'heart', s: 0.9 }] }, ctx);
  st = at(st, ctx, T0 + 1000);
  assert.ok(act(st, ctx, 'heartRate') > 0.4, '新挂的节点收得到脉冲');
  assert.throws(() => registerEdges(ctx.reg, [{ from: 'nope', to: 'heart', w: 1, d: 1 }]), /先注册/, '两头没注册的边不收');
  ok('挂载：占位边默认关、setSlot 打开、registerNodes / registerEdges 挂上新节点能收到脉冲');
}

// ⑩ 快照格式稳定 + 影子记录器：每分钟一行、快照文件、结构文件、持久化能读回来
{
  const dir = tmp();
  const learnFile = path.join(dir, 'brain', '神经.json');
  let clock = T0;
  const errors = [];
  const mk = () => createNerveShadow({
    who: 'sister', stateDir: dir, learnFile, clock: () => clock, skewMs: () => 3 * 3600e3, interests: ['猫'],
    getLevels: () => ({ stress: 0.2, security: 0.6 }), onError: (e) => errors.push(e),
  });
  const sh = mk();
  for (let i = 0; i < 6; i += 1) {
    sh.record({ type: 'msg_from_sister', text: '抱抱我嘛，好想你，楼下那家面馆关门了' });
    clock += 15e3;
    sh.record({ type: 'sent_to_sister' }); // 她回了 → 想过了（warm）
    clock += 10 * 60e3;
    sh.tick();
  }
  const snap = sh.snapshot();
  assert.deepEqual(Object.keys(snap).sort(), ['asleep', 'dropped', 'inFlight', 'learned', 'mods', 'nodes', 'pending', 'pulses', 't', 'topoVersion', 'v', 'who', 'windows'].sort(), '快照字段固定');
  assert.deepEqual(Object.keys(snap.nodes.amygdala).sort(), ['a', 'g', 'inh'], '节点字段固定');
  assert.deepEqual(Object.keys(snap.mods).sort(), Object.keys(MODULATORS).sort(), '调质字段固定');
  assert.equal(Object.keys(snap.nodes).length, NODES.length);
  for (const p of snap.pulses) for (const k of ['n', 'f', 't', 'em', 'ar', 's', 'sg']) assert.ok(k in p, `脉冲有 ${k}`);
  assert.ok(snap.learned.length > 0 && ['feat', 'to', 'w', 'n'].every((k) => k in snap.learned[0]), '学到的线有 feat / to / w / n');
  // 文件
  const lines = fs.readFileSync(path.join(dir, 'nerves-sister.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(lines.length, 6, '每拍一行');
  for (const k of ['at', 'bj', 'day', 'asleep', 'act', 'mods', 'pulses', 'top', 'queued', 'ev']) assert.ok(k in lines[0], `日志行有 ${k}`);
  assert.ok(lines[0].bj.startsWith('2026-10-30 07:'), `bj 扣掉本机时钟偏差（${lines[0].bj}）`);
  assert.ok(lines.some((l) => l.learn), '日志里记了学到了什么');
  const raw = fs.readFileSync(path.join(dir, 'nerves-sister.jsonl'), 'utf8') + fs.readFileSync(path.join(dir, 'nerves-sister.json'), 'utf8');
  assert.ok(!raw.includes('面馆'), '原文不落盘（只留固定词表里的词）');
  const sj = JSON.parse(fs.readFileSync(path.join(dir, 'nerves-sister.json'), 'utf8'));
  assert.equal(sj.topoFile, 'nerves-topology-sister.json');
  const topo = JSON.parse(fs.readFileSync(path.join(dir, 'nerves-topology-sister.json'), 'utf8'));
  assert.equal(topo.version, sj.topoVersion, '快照指向的结构版本对得上');
  assert.equal(sh.tick(clock + 1000), null, '一分钟内不重复记');
  // 持久化
  sh.save();
  const saved = JSON.parse(fs.readFileSync(learnFile, 'utf8'));
  assert.equal(saved.who, 'sister');
  const before = learnedList({ learned: saved.learned }, sh.context, clock, 999);
  const sh2 = mk();
  const after = sh2.snapshot().learned;
  assert.ok(after.length > 0, '重启后读回来了');
  assert.deepEqual(after.map((x) => `${x.feat}>${x.to}`), before.slice(0, after.length).map((x) => `${x.feat}>${x.to}`), '读回来的是同一批线');
  assert.ok(Math.abs(after[0].w - before[0].w) < 1e-3, '粗细一样');
  assert.ok(sh2.snapshot().nodes.vmpfc.a !== undefined, '节点活动度接上（两小时内的快照）');
  // 出错不抛
  const bad = createNerveShadow({ who: 'fish', stateDir: dir, learnFile: path.join(dir, 'x.json'), getLevels: () => { throw new Error('boom'); }, clock: () => clock, onError: (e) => errors.push(e) });
  bad.record({ type: 'msg_from_owner', text: '在吗' });
  assert.ok(bad.tick(), '读激素出错也照样记');
  assert.throws(() => createNerveShadow({ who: 'x', stateDir: dir }), /fish 或 sister/);
  assert.deepEqual(errors, [], `没有出错（${errors.map((e) => e.message)}）`);
  fs.rmSync(dir, { recursive: true, force: true });
  ok('快照格式稳定；每分钟一行日志 + 快照 + 结构文件；原文不落盘；学到的线存盘后重启读回来');
}

// ⑪ 学到的线放哪：有 brain/brains.json 的根 → 她脑子里的 .索引/神经.json；测试的临时目录 → stateDir 里
{
  const root = tmp();
  fs.mkdirSync(path.join(root, 'brain'), { recursive: true });
  fs.writeFileSync(path.join(root, 'brain', 'brains.json'), JSON.stringify({ root: '..', brains: { whale: { name: '小鲸鱼', home: '家/小鲸鱼', brain: '家/小鲸鱼/脑子' }, sister: { name: '姐姐', home: 'sister/home', brain: 'sister/home/脑子' } } }));
  assert.equal(defaultNerveLearnFile('fish', path.join(root, 'state')), path.join(root, '家', '小鲸鱼', '脑子', '.索引', '神经.json'));
  assert.equal(defaultNerveLearnFile('sister', path.join(root, 'sister', 'state')), path.join(root, 'sister', 'home', '脑子', '.索引', '神经.json'));
  const lone = tmp();
  assert.equal(defaultNerveLearnFile('fish', lone), path.join(lone, 'nerves-fish.learned.json'), '没有 brains.json 就放 stateDir');
  const real = defaultNerveLearnFile('fish', path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'state'));
  assert.ok(real.includes('.索引') && real.endsWith('神经.json'), `真目录指向她的脑子（只算路径，不写）：${real}`);
  fs.rmSync(root, { recursive: true, force: true });
  fs.rmSync(lone, { recursive: true, force: true });
  ok('学到的线：真目录存进 脑子/.索引/神经.json（路径来自 brains.js），测试临时目录存 stateDir');
}

// ⑫ hormone-feed 顺带驱动神经网（两人共用的接入点）：开着就记、关着什么都不写、神经网出错不影响激素
{
  const dir = tmp();
  let clock = T0;
  const feed = createHormoneFeed({ who: 'fish', stateDir: dir, clock: () => clock });
  assert.ok(feed.nerves, '激素开着，神经网也开着');
  feed.record({ type: 'msg_from_owner', text: '你怎么又这样' });
  clock += 20e3;
  feed.record({ type: 'appraisal', value: 'calm', from: 'owner' }); // 只进神经网
  const snap = feed.nervesSnapshot();
  assert.ok(snap && snap.pulses.some((p) => p.f === 'pfc' && p.t === 'vmpfc'), '理解进了神经网');
  assert.ok(snap.mods.cortisol >= 0, '调质从激素读');
  clock += 60e3;
  const line = feed.tick();
  assert.ok(line && !line.ev.includes('appraisal'), '激素影子照旧（appraisal 不进激素）');
  assert.ok(fs.existsSync(path.join(dir, 'nerves-fish.jsonl')) && fs.existsSync(path.join(dir, 'nerves-fish.json')), '神经网的日志和快照写在 stateDir');
  const nline = JSON.parse(fs.readFileSync(path.join(dir, 'nerves-fish.jsonl'), 'utf8').trim().split('\n').pop());
  assert.deepEqual(nline.ev, ['msg_from_owner', 'appraisal'], '神经网吃到同一份事件 + 理解');
  const off = createHormoneFeed({ who: 'sister', stateDir: tmp(), enabled: false });
  assert.equal(off.nerves, null, '激素关着，神经网也不建');
  assert.equal(off.nervesSnapshot(), null);
  const dir3 = tmp();
  const noNerves = createHormoneFeed({ who: 'fish', stateDir: dir3, nerves: false, clock: () => clock });
  noNerves.record({ type: 'msg_from_owner', text: 'x' });
  noNerves.tick();
  assert.ok(!fs.readdirSync(dir3).some((f) => f.startsWith('nerves-')), 'nerves:false 不写神经网的文件');
  const errs = [];
  const broken = createHormoneFeed({
    who: 'fish', stateDir: tmp(), clock: () => clock, onError: (e) => errs.push(e),
    createNerves: () => ({ record() { throw new Error('n1'); }, tick() { throw new Error('n2'); }, snapshot() { throw new Error('n3'); }, setInterests() { throw new Error('n4'); } }),
  });
  broken.record({ type: 'msg_from_owner', text: 'x' });
  assert.ok(broken.tick(), '神经网出错，激素那一行照样写');
  assert.equal(broken.nervesSnapshot(), null);
  assert.ok(errs.length >= 3, '神经网的错交给 onError');
  feed.setEnabled(false);
  assert.equal(feed.nerves, null, '一键关掉时神经网一起关');
  fs.rmSync(dir, { recursive: true, force: true });
  fs.rmSync(dir3, { recursive: true, force: true });
  ok('接入：hormone-feed 顺带驱动神经网，appraisal 只进神经网；关着不写；神经网出错不影响激素');
}

// 2026-11-10：亲人平常说话不该走到肾上腺；中缝核有传入；持续的量不累加到顶满；她自己的心情进得来；睡眠开关连上了
{
  const ctx = makeContext({ who: 'fish' });
  const after = (inputs, ms = 10 * 60e3) => stepNet(stepNet(createNet(ctx, { now: T0 }), { now: T0, inputs }, ctx), { now: T0 + ms }, ctx);
  const safe = act(after([{ kind: 'stimulus', at: T0, from: 'sister', threat: 0, warm: 0.5, feats: [] }]), ctx, 'adrenal');
  const bad = act(after([threatMsg(T0, 'sister')]), ctx, 'adrenal');
  assert.ok(safe < bad, `家里人平常说话比凶她时肾上腺动得少：${safe} / ${bad}`);
  const raphe = act(after([{ kind: 'pulse', at: T0, node: 'vmpfc', s: 0.9 }], 8000), ctx, 'raphe');
  assert.ok(raphe > 0.3, `中缝核收得到：${raphe}`);

  const phys = makeContext({ who: 'fish' });
  attachPhysio(phys.reg);
  let st = createNet(phys, { now: T0 });

  for (let m = 1; m <= 60; m += 1) st = stepNet(st, { now: T0 + m * 60e3, inputs: [{ kind: 'level', src: 'physio', node: 'musculo', s: 0.4, at: T0 + m * 60e3 }] }, phys);

  assert.ok(act(st, phys, 'musculo') <= 0.45, `持续 0.4 的酸不会顶满：${act(st, phys, 'musculo')}`);

  assert.equal(moodAppraisal({ positive: 0.1, negative: 0.5 }, null, T0).value, 'threat');
  assert.equal(moodAppraisal({ positive: 0.6, negative: 0 }, null, T0).value, 'warm');
  assert.equal(moodAppraisal({ positive: 0.2, negative: 0.2 }, null, T0), null, '说不上好坏不算');
  assert.equal(moodAppraisal({ positive: 0.6, negative: 0 }, { at: T0, positive: 0.6, negative: 0 }, T0 + 60e3), null, '同一个心情半小时内不重复');

  const dir = tmp();
  const shadow = createNerveShadow({ who: 'fish', stateDir: dir, learnFile: path.join(dir, 'l.json'), clock: () => T0 });
  assert.ok(shadow.registry.edges.filter((e) => e.slot === 'brainwave').every((e) => e.on), '脑电波这组开着');
  assert.ok(shadow.registry.edges.filter((e) => e.slot === 'dream').every((e) => !e.on), '别的占位边照旧关着');
  fs.rmSync(dir, { recursive: true, force: true });
  ok(`校准前修的：家里人说话肾上腺 ${safe}，凶她时 ${bad}；中缝核 ${raphe}；持续的量不顶满；心情进得来；脑电波通路打开`);
}

console.log(`\n神经通路图：${passed} 项通过`);
