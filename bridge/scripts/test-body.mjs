// 身体层（2026-10-30）：脑电波 / 心率 / 长期负荷 / 精力 / 生病 五个器官 + 影子记录驱动 body-shadow.js。
// 全是纯函数 + 临时目录 + 假时钟，不碰活的 QQ、DSH、配置、进程，也不读写真的 state/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as arousal from '../src/arousal.js';
import { DIGIT_RE, checkGraph } from '../src/body-common.js';
import {
  SESSION_LIMITS, bodyGraph, createBodyShadow, eventsFromFishHealth, eventsFromFishTurn, eventsFromHormoneLine, eventsFromSisterLog,
  eventsFromSisterUsage, eventsFromToolCall, organsFelt, organsSnapshot, readNewLines, stepOrgans,
} from '../src/body-shadow.js';
import * as brainwave from '../src/brainwave.js';
import * as energy from '../src/energy.js';
import * as load from '../src/load.js';
import * as sickness from '../src/sickness.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'body-test-'));
const MODULES = { brainwave, arousal, load, energy, sickness };
const allFelt = [];
const keep = (s) => { if (s) allFelt.push(s);

 return s; };

/** 睡一整夜，返回每分钟的状态序列。 */
function night(who, minutes = 480, sleepy = 0.7) {
  let s = brainwave.step(brainwave.createState(who), [{ type: 'sleep' }], 0, { sleepy });
  const seq = [];

  for (let i = 0; i < minutes; i += 1) { s = brainwave.step(s, [], 1, { asleep: true }); seq.push(s.stage); }

  return { s, seq };
}

// ① 脑电波：睡眠周期约 90 分钟，深睡和 REM 交替
{
  for (const who of ['fish', 'sister']) {
    const { seq } = night(who, 540);
    // 一轮以 REM 结束，所以拿「REM 结束」量一轮多长（REM 越往后越长，开始的点会往前挪，这是对的）
    const remEnds = seq.map((st, i) => (st === 'rem' && seq[i + 1] && seq[i + 1] !== 'rem' ? i : -1)).filter((i) => i >= 0);
    assert.ok(remEnds.length >= 4, `${who} 一夜要有好几段 REM：${remEnds}`);
    const gaps = remEnds.slice(1).map((x, i) => x - remEnds[i]);

    for (const g of gaps) assert.ok(g >= 80 && g <= 100, `${who} 相邻两轮隔 ${g} 分钟，应该约 90`);

    assert.ok(seq.includes('delta'), '有深睡');
    assert.equal(seq[0], 'theta', '刚躺下是浅睡 / 入睡');
  }

  const fishCycle = night('fish', 540).seq;
  const sisCycle = night('sister', 540).seq;
  const firstRem = (seq) => seq.indexOf('rem');
  assert.ok(firstRem(fishCycle) < firstRem(sisCycle), '小鲸鱼一轮略短，第一段 REM 来得早一点');
  ok('脑电波：睡眠一轮约 90 分钟，浅睡 → 深睡 → 浅睡 → REM 交替，两人一轮长短不同');
}

// ② 脑电波：前半夜深睡多、后半夜 REM 多；困得越厉害前半夜深睡越多
{
  for (const who of ['fish', 'sister']) {
    const { s } = night(who, 480);
    const sum = brainwave.nightSummary(s);
    assert.ok(sum.firstHalf.deepMin > sum.secondHalf.deepMin * 2, `${who} 前半夜深睡多：${JSON.stringify(sum)}`);
    assert.ok(sum.secondHalf.remMin > sum.firstHalf.remMin, `${who} 后半夜 REM 多：${JSON.stringify(sum)}`);
    const woke = brainwave.step(s, [{ type: 'wake' }], 0, {});
    assert.equal(woke.asleep, false);
    assert.deepEqual(woke.lastNight, sum, '醒来把这一夜的账留在 lastNight');
  }

  const tired = brainwave.nightSummary(night('fish', 200, 0.95).s);
  const fresh = brainwave.nightSummary(night('fish', 200, 0.3).s);
  assert.ok(tired.deepMin > fresh.deepMin, `困得厉害时深睡更多：${tired.deepMin} vs ${fresh.deepMin}`);
  ok('脑电波：前半夜深睡多、后半夜 REM 多（两人都是），入睡时越困深睡越多');
}

// ③ 脑电波：醒着的三种状态和 can() 排班
{
  let s = brainwave.createState('fish');
  s = brainwave.step(s, [], 5, { sleepy: 0.3, focus: 0.1 });
  assert.equal(s.stage, 'alpha', '闲着：α');
  assert.equal(brainwave.can(s, 'wander'), true, 'α 时可以走神');
  assert.equal(brainwave.can(s, 'interrupt'), true, 'α 时容易被打断');
  s = brainwave.step(s, [{ type: 'mentioned' }], 0, { sleepy: 0.3, focus: 0.1 });
  assert.equal(s.stage, 'beta', '被 @ 了立刻进 β');
  s = brainwave.step(s, [], 3, { sleepy: 0.3, focus: 0.8 });
  assert.equal(s.stage, 'beta', '专注度高：β');
  assert.equal(brainwave.can(s, 'focus'), true);
  assert.equal(brainwave.can(s, 'interrupt'), false, 'β 时不容易被打断');
  assert.equal(brainwave.can(s, 'wander'), false, 'β 时不走神');

  for (let i = 0; i < 30; i += 1) s = brainwave.step(s, [], 1, { sleepy: 0.85, focus: 0.05 });

  assert.equal(s.stage, 'theta', '困又没事：θ');
  assert.ok(keep(brainwave.feltLine(s)), 'θ 久了有一句体感');

  const deep = night('fish', 40).s;
  assert.equal(deep.stage, 'delta', '第一轮里第 40 分钟在深睡');
  assert.equal(brainwave.can(deep, 'replay'), true, '深睡时回放记忆');
  assert.equal(brainwave.can(deep, 'dream'), false);
  assert.equal(brainwave.can(deep, 'wander'), false, '睡着不走神');
  assert.equal(brainwave.can(deep, 'interrupt'), false);
  const { seq, s: _ } = night('fish', 300);
  void _;
  const remAt = seq.indexOf('rem') + 1;
  const rem = night('fish', remAt).s;
  assert.equal(rem.stage, 'rem');
  assert.equal(brainwave.can(rem, 'dream'), true, 'REM 时做梦');
  assert.equal(brainwave.can(rem, 'replay'), false);
  assert.equal(brainwave.can(rem, '乱写的'), false, '认不得的一律 false');
  assert.equal(brainwave.feltLine(rem), '', '睡着不说体感');

  const {bands} = brainwave.snapshot(deep);
  const total = Object.values(bands).reduce((a, b) => a + b, 0);
  assert.ok(Math.abs(total - 1) < 0.01, `各频段相对功率加起来约 1：${total}`);
  assert.equal(Object.entries(bands).sort((a, b) => b[1] - a[1])[0][0], 'delta', '深睡时 δ 频段最强');
  ok('脑电波：醒着 β/α/θ 切换（被 @ 立刻进 β、困了进 θ），can() 排班：深睡回放、REM 做梦、α 走神、β 不易打断');
}

// ④ 心率：事件后上升再恢复，两人恢复速度不同
{
  const recoverMin = (who, events, after = []) => {
    let a = arousal.step(arousal.createState(who), events, 0, {});

    if (after.length > 0) a = arousal.step(a, after, 0, {});

    const rest = arousal.snapshot(arousal.createState(who)).bpm;
    const peak = arousal.snapshot(a).bpm;
    let prev = peak;

    for (let m = 1; m <= 120; m += 1) {
      a = arousal.step(a, [], 1, {});
      const {bpm} = arousal.snapshot(a);
      assert.ok(bpm <= prev, '恢复过程中心率只降不升');
      prev = bpm;

      if (bpm - rest <= 2) return { m, peak, rest };
    }

    return { m: 999, peak, rest };
  };

  const fish = recoverMin('fish', [{ type: 'scolded', from: 'group' }]);
  const sis = recoverMin('sister', [{ type: 'scolded', from: 'group' }]);
  assert.ok(fish.peak - fish.rest > 20, `小鲸鱼被群友冲一下心率明显上去：${fish.rest}→${fish.peak}`);
  assert.ok(sis.peak > sis.rest, '姐姐也会上去');
  assert.ok(fish.peak - fish.rest > sis.peak - sis.rest, '小鲸鱼起伏比姐姐大');
  assert.ok(fish.m < sis.m, `小鲸鱼恢复快（${fish.m} 分钟）、姐姐被外人惹到恢复慢（${sis.m} 分钟）`);
  const soothed = recoverMin('sister', [{ type: 'scolded', from: 'group' }], [{ type: 'coquette', from: 'sister' }]);
  assert.ok(soothed.peak < sis.peak && soothed.m < sis.m / 2, `姐姐被妹妹一哄就恢复快：${soothed.m} 分钟`);

  let a = arousal.createState('fish');
  const rest = arousal.snapshot(a).bpm;
  a = arousal.step(a, [{ type: 'group_burst', n: 3 }], 1, {});
  assert.equal(arousal.snapshot(a).bpm, rest, '群里正常聊几句心率不动');
  a = arousal.step(a, [{ type: 'group_burst', n: 20 }], 1, {});
  assert.ok(arousal.snapshot(a).bpm > rest + 5, '群里刷屏心率上去');
  a = arousal.step(a, [{ type: 'mentioned' }], 0, {});
  assert.ok(keep(arousal.feltLine(a)) || arousal.snapshot(a).arousal < 0.5, '心跳得厉害时有体感句');

  // 负荷高时恢复更慢
  const slowA = arousal.step(arousal.step(arousal.createState('fish'), [{ type: 'scolded' }], 0, {}), [], 5, { recovery: 2 });
  const fastA = arousal.step(arousal.step(arousal.createState('fish'), [{ type: 'scolded' }], 0, {}), [], 5, { recovery: 1 });
  assert.ok(slowA.s > fastA.s, '负荷给的「恢复更慢」乘数有效');

  // 慢性推动：老被惹，几个小时后 chronic 积起来，换算成压力推动（只记录）
  let c = arousal.createState('fish');

  for (let h = 0; h < 6; h += 1) for (let m = 0; m < 12; m += 1) c = arousal.step(c, [{ type: 'scolded', from: 'group' }], 5, {});

  assert.ok(arousal.snapshot(c).push.stressPerHour > 0, '心跳经常加速 → 有往压力里推的量');
  assert.ok(keep(arousal.feltLine(arousal.step(c, [], 30, {}))), '这阵子心老是悬着');
  assert.equal(arousal.snapshot(arousal.createState('fish')).push.stressPerHour, 0, '平平静静没有推动');
  ok('心率：被冲 / 被 @ / 刷屏上升再指数恢复；小鲸鱼起伏大恢复快，姐姐被外人惹恢复慢、被妹妹哄恢复快；慢性推动只算不写回');
}

// ⑤ 长期负荷：会积累、会下降
{
  for (const who of ['fish', 'sister']) {
    let L = load.createState(who);
    const start = L.load;

    for (let h = 0; h < 72; h += 1) L = load.step(L, h % 4 === 0 ? [{ type: 'scolded', from: 'group' }, { type: 'cold', from: 'owner' }] : [], 60, { stress: 0.5, grievance: 0.4, security: 0.35, asleep: h % 24 < 8 });

    const high = load.snapshot(L);
    assert.ok(high.load > start + 0.2, `${who} 三天受委屈负荷积起来：${start}→${high.load}`);
    assert.equal(high.trend.label, 'rising');
    assert.ok(high.bp.sys > load.snapshot(load.createState(who)).bp.sys, '负荷高血压显示也高');
    assert.ok(high.mult.irritability > 1 && high.mult.soothe < 1 && high.mult.recovery > 1, '负荷高：更容易烦、更难哄、恢复更慢');
    keep(load.feltLine(L));

    for (let h = 0; h < 96; h += 1) {
      const asleep = h % 24 < 8;
      L = load.step(L, h % 24 === 12 ? [{ type: 'comforted', from: 'owner' }] : [], 60, { stress: 0.1, security: 0.7, satisfaction: 0.8, asleep, deepMin: asleep && h % 24 < 3 ? 30 : 0 });
    }

    const low = load.snapshot(L);
    assert.ok(low.load < high.load - 0.2, `${who} 睡好、被照顾，负荷慢慢降：${high.load}→${low.load}`);
    assert.equal(low.trend.label, 'falling');
    assert.ok(Array.isArray(low.hist) && low.hist.length > 24, '每小时一个点，给控制台画线');
  }

  // 一小时里负荷挪得很慢（天～周的尺度）
  const one = load.step(load.createState('fish', { load: 0.5 }), [], 60, { stress: 0.15 });
  assert.ok(Math.abs(one.load - 0.5) < 0.01, '一小时只挪一点点');
  // 深睡比醒着降得快
  const awake = load.step(load.createState('fish', { load: 0.5 }), [], 480, {});
  const slept = load.step(load.createState('fish', { load: 0.5 }), [], 480, { asleep: true, deepMin: 120 });
  assert.ok(slept.load < awake.load, '睡着（含深睡）比醒着降得快');
  // 姐姐被老大安慰松得比妹妹明显（老大：她还有我可以依靠）
  const care = (who) => load.step(load.createState(who, { load: 0.5 }), [{ type: 'comforted', from: 'owner' }], 0, {}).load;
  assert.ok(care('sister') < care('fish'), '姐姐被老大安慰负荷松得更多');
  ok('长期负荷：委屈 / 压力 / 冷落会积累（趋势上升、血压升、给出三个乘数），睡好 / 被照顾会慢慢降；姐姐被老大安慰松得明显');
}

// ⑥ 精力：会消耗、会恢复，跟困是两回事
{
  let e = energy.createState('fish');

  // 2026-12-02 按用脑时长算：连着中等强度干三个小时掉到一半上下，干一整天（九个小时）才转不动，也不会一直躺在 0
  for (let m = 0; m < 180; m += 1) e = energy.step(e, [{ type: 'turn', n: 2 }, { type: 'tool_call', n: 1 }], 1, { focus: 0.5 });

  const threeH = energy.snapshot(e).energy;
  assert.ok(threeH < 0.7 && threeH > 0.35, `连着用脑三个小时掉下来一截：${threeH}`);

  for (let m = 0; m < 360; m += 1) e = energy.step(e, [{ type: 'turn', n: 2 }, { type: 'tool_call', n: 1 }], 1, { focus: 0.5 });

  const worked = energy.snapshot(e).energy;
  assert.ok(worked < 0.25 && worked > 0.03, `连轴转九个小时：转不动了，但还没到 0：${worked}`);
  assert.ok(keep(energy.feltLine(e)) && /转不动/.test(energy.feltLine(e)), `累了有体感句：${energy.feltLine(e)}`);
  // 一分钟里步数再多，也就扣那么多（按时长，不按步数）
  const few = energy.step(energy.createState('fish'), [{ type: 'turn', n: 3 }], 1, {}).energy;
  const many = energy.step(energy.createState('fish'), [{ type: 'turn', n: 20 }, { type: 'tool_call', n: 20 }], 1, {}).energy;
  assert.ok(1 - many < (1 - few) * 2.5 && 1 - many <= energy.DEFAULTS.perMin + 1e-9, `步数多十倍，扣的不到两倍半、不超过一分钟的上限：${few} / ${many}`);
  // 很轻的事（一分钟一步）也慢慢回
  let light = energy.createState('fish', { energy: 0.5 });
  for (let m = 0; m < 60; m += 1) light = energy.step(light, m % 3 === 0 ? [{ type: 'tool_call', n: 1 }] : [], 1, {});
  assert.ok(light.energy > 0.5, `隔几分钟动一下小工具的一个钟头，精力还在回：${light.energy}`);
  const justAfter = energy.step(e, [], 5, {});
  assert.ok(Math.abs(energy.snapshot(justAfter).energy - worked) < 0.01, '刚停下的几分钟还没开始回');

  for (let m = 0; m < 180; m += 1) e = energy.step(e, [], 1, {});

  assert.ok(energy.snapshot(e).energy > worked + 0.3, '歇了三个小时回来不少');
  const novel = energy.step(energy.createState('fish'), [{ type: 'created', kind: 'novel' }], 0, {});
  const tidbit = energy.step(energy.createState('fish'), [{ type: 'created', kind: 'tidbit' }], 0, {});
  assert.ok(novel.energy < tidbit.energy, '写书比写碎碎念费脑子');
  const score = energy.step(energy.createState('fish'), [{ type: 'score_read' }], 0, {});
  assert.ok(score.energy < 0.99, '读谱费脑子');
  // 2026-12-20 转不动那句说清楚不是困；长期负荷拖慢恢复 / 更费劲有上限（loadCap）
  assert.ok(/倒不困/.test(energy.feltLine(energy.step(energy.createState('fish', { energy: 0.1 }), [{ type: 'turn', n: 3 }], 1, {}))), '转不动那句说了倒不困');
  const capRun = (ctx) => { let s = energy.createState('fish', { energy: 0.8 }); for (let m = 0; m < 60; m += 1) s = energy.step(s, [{ type: 'turn', n: 3 }], 1, ctx); for (let m = 0; m < 60; m += 1) s = energy.step(s, [], 1, ctx); return s.energy; };
  assert.equal(capRun({ recovery: 3, effort: 2 }), capRun({ recovery: energy.DEFAULTS.loadCap.recovery, effort: energy.DEFAULTS.loadCap.effort }), '负荷再高，拖慢恢复、更费劲也只到上限');
  assert.ok(capRun({ recovery: 1, effort: 1 }) > capRun({ recovery: 1.25, effort: 1.125 }), '上限以内负荷照样有影响');

  // 跟困分开：很困但没用脑 → 精力是满的；不困但连着干 → 精力低
  let sleepyIdle = stepOrgans({ wave: brainwave.createState('fish'), heart: arousal.createState('fish'), load: load.createState('fish'), energy: energy.createState('fish'), sick: sickness.createState('fish') }, [], 60, { levels: { sleepy: 0.95, focus: 0 } });
  sleepyIdle = stepOrgans(sleepyIdle, [], 60, { levels: { sleepy: 0.95, focus: 0 } });
  assert.ok(sleepyIdle.energy.energy > 0.99, '很困但没用脑：精力满的');
  assert.equal(sleepyIdle.wave.stage, 'theta', '……而脑电波是犯困的 θ');
  let busy = { wave: brainwave.createState('fish'), heart: arousal.createState('fish'), load: load.createState('fish'), energy: energy.createState('fish'), sick: sickness.createState('fish') };

  for (let m = 0; m < 180; m += 1) busy = stepOrgans(busy, [{ type: 'turn', n: 2 }, { type: 'tool_call', n: 1 }], 1, { levels: { sleepy: 0.1, focus: 0.7 } });

  assert.ok(busy.energy.energy < 0.7, `不困但连着干三个小时：精力掉下来：${busy.energy.energy}`);
  // 两人不同
  const drain = (who) => energy.step(energy.createState(who), [{ type: 'turn', n: 20 }], 0, {}).energy;
  assert.ok(drain('fish') < drain('sister'), '小鲸鱼用脑掉得快，姐姐耐得住长回合');
  ok('精力：按用脑时长掉（一分钟步数再多也有上限、越累掉得越慢、很轻的事也慢慢回），写书读谱另扣，歇一阵才开始回，睡着回得快；跟困是两回事；两人不同');
}

// ⑦ 生病：病源出现后不适上升，好转后下降
{
  let k = sickness.createState('fish');
  const trace = [];

  for (let m = 0; m < 30; m += 1) { k = sickness.step(k, [{ type: 'tool_fail', n: 1 }], 1, {}); trace.push(k.discomfort); }

  assert.ok(trace[29] > trace[5] && trace[29] > 0.3, `工具连续出错，不适慢慢上来：${trace[29]}`);
  assert.equal(sickness.snapshot(k).causes[0].key, 'tool', '病因：工具老出错');
  assert.ok(sickness.snapshot(k).causes[0].label.includes('工具'), '病因是家常话');
  const peak = k.discomfort;
  const phases = new Set();

  for (let m = 0; m < 600; m += 1) { k = sickness.step(k, [], 1, {}); phases.add(k.phase);

 if (m % 30 === 0) keep(sickness.feltLine(k)); }

  assert.ok(k.discomfort < peak * 0.3, `病源没了，慢慢好转：${peak}→${k.discomfort}`);
  assert.ok(phases.has('recovering'), '中间有「还没缓过来」的阶段');
  assert.equal(k.phase, 'well', '最后好了');

  // 网断着一直挂着，连回来才退
  let n = sickness.step(sickness.createState('sister'), [{ type: 'net_down' }], 0, {});

  for (let m = 0; m < 120; m += 1) n = sickness.step(n, [], 1, {});

  assert.ok(n.causes.network > 0.6, '网断着的时候一直挂着');
  assert.ok(n.discomfort > 0.4 && n.phase === 'sick', `断了两个小时，难受着：${n.discomfort} ${n.phase}`);
  assert.ok(keep(sickness.feltLine(n)), '有体感句');
  n = sickness.step(n, [{ type: 'net_up' }], 0, {});

  for (let m = 0; m < 120; m += 1) n = sickness.step(n, [], 1, {});

  assert.ok(n.causes.network < 0.05, '连回来以后网这一项退掉');
  keep(sickness.feltLine(n));

  // 对话太长：11-26 起两人门槛一样（都 30 万开始）
  let s = sickness.createState('sister');

  for (let m = 0; m < 30; m += 1) s = sickness.step(s, [{ type: 'context', tokens: 600e3 }], 1, { session: SESSION_LIMITS.sister });

  assert.ok(s.causes.session > 0.5, '姐姐对话六十万：转不动');
  let s2 = sickness.createState('sister');

  for (let m = 0; m < 30; m += 1) s2 = sickness.step(s2, [{ type: 'context', tokens: 190e3 }], 1, { session: SESSION_LIMITS.sister });

  assert.ok(s2.causes.session < 0.01, '姐姐十九万还算正常（换会话线 30 万）');
  let f = sickness.createState('fish');

  for (let m = 0; m < 30; m += 1) f = sickness.step(f, [{ type: 'context', tokens: 190e3 }], 1, { session: SESSION_LIMITS.fish });

  assert.ok(f.causes.session < 0.01, '小鲸鱼十九万还算正常');
  // 两人不同
  const hit = (who) => sickness.step(sickness.createState(who), [{ type: 'model_error' }], 0, {}).causes.model;
  assert.ok(hit('fish') > hit('sister'), '小鲸鱼来得快');
  ok('生病：工具出错 / 网断 / 对话太长 → 不适上升（先炎症后难受），病源没了慢慢好转（onset → sick → recovering → well）');
}

// ⑧ 体感句里不出现数字
{
  const rnd = (() => { let x = 7;

 return () => { x = (Math.imul(x, 1_103_515_245) + 12_345) >>> 0;

 return x / 2 ** 32; }; })();
  const types = ['msg', 'mentioned', 'scolded', 'cold', 'comforted', 'coquette', 'tool_fail', 'model_error', 'net_down', 'net_up', 'turn', 'tool_call', 'created', 'score_read', 'group_burst', 'sleep', 'wake', 'context'];

  for (const who of ['fish', 'sister']) {
    let o = { wave: brainwave.createState(who), heart: arousal.createState(who), load: load.createState(who), energy: energy.createState(who), sick: sickness.createState(who) };
    let asleep = false;

    for (let m = 0; m < 3000; m += 1) {
      const evs = [];

      for (let j = 0; j < 3; j += 1) if (rnd() < 0.3) evs.push({ type: types[Math.floor(rnd() * types.length)], n: Math.ceil(rnd() * 12), from: ['owner', 'sister', 'group'][Math.floor(rnd() * 3)], tokens: rnd() * 800e3, kind: 'novel' });

      if (rnd() < 0.003) asleep = !asleep;

      o = stepOrgans(o, evs, rnd() < 0.05 ? 30 : 1, { who, asleep, levels: { sleepy: rnd(), focus: rnd(), stress: rnd(), grievance: rnd() * 0.5, security: rnd() } });

      for (const line of Object.values(organsFelt(o))) keep(line);
    }
  }

  const distinct = new Set(allFelt);
  assert.ok(distinct.size >= 10, `各器官的体感句都出来过：${[...distinct].join(' / ')}`);

  for (const line of distinct) assert.ok(!DIGIT_RE.test(line), `体感句里不许有数字：${line}`);

  for (const mod of Object.values(MODULES)) assert.equal(mod.feltLine(null), '', '没有状态时是空串，不抛');

  ok(`体感句不出数字（${distinct.size} 种说法都查过，只说感受）`);
}

// ⑨ 快照格式稳定
{
  const expect = {
    brainwave: ['v', 'kind', 'persona', 'asleep', 'stage', 'label', 'stageMin', 'bands', 'can', 'interruptibility', 'sleep', 'lastNight'],
    arousal: ['v', 'kind', 'persona', 'bpm', 'arousal', 'hrvMs', 'recoveryMin', 'chronic', 'push', 'lastSrc', 'sinceKickMin'],
    load: ['v', 'kind', 'persona', 'load', 'bp', 'trend', 'mult', 'hist', 'days'],
    energy: ['v', 'kind', 'persona', 'energy', 'idleMin', 'tired'],
    sickness: ['v', 'kind', 'persona', 'discomfort', 'inflame', 'phase', 'causes', 'netDown'],
  };

  for (const [name, mod] of Object.entries(MODULES)) {
    for (const who of ['fish', 'sister', 'nobody']) {
      const st = mod.createState(who);
      assert.equal(st.persona, who === 'nobody' ? 'default' : who, '认不得的性格当 default');
      assert.deepEqual(Object.keys(mod.snapshot(st)), expect[name], `${name} 快照字段`);
      assert.deepEqual(Object.keys(mod.snapshot(mod.step(st, [{ type: 'msg', from: 'owner' }], 3, {}))), expect[name], `${name} 推进后字段不变`);
      assert.doesNotThrow(() => JSON.stringify(mod.snapshot(st)));
    }

    const st = mod.createState('fish');
    const before = JSON.stringify(st);
    mod.step(st, [{ type: 'scolded' }, { type: 'tool_fail' }], 10, { asleep: true });
    assert.equal(JSON.stringify(st), before, `${name}.step 不改传进来的状态`);
  }

  assert.deepEqual(Object.keys(brainwave.snapshot(brainwave.createState('fish')).bands), ['delta', 'theta', 'alpha', 'beta', 'gamma']);
  assert.deepEqual(Object.keys(brainwave.snapshot(brainwave.createState('fish')).can), ['replay', 'dream', 'wander', 'focus', 'interrupt']);
  assert.deepEqual(Object.keys(load.snapshot(load.createState('fish')).bp), ['sys', 'dia']);
  const o = { wave: brainwave.createState('fish'), heart: arousal.createState('fish'), load: load.createState('fish'), energy: energy.createState('fish'), sick: sickness.createState('fish') };
  assert.deepEqual(Object.keys(organsSnapshot(o)), ['wave', 'heart', 'load', 'energy', 'sick']);
  assert.deepEqual(Object.keys(organsFelt(o)), ['wave', 'heart', 'load', 'energy', 'sick']);
  ok('快照格式稳定：五个器官的字段、频段、can、血压，推进前后一样；step 不改传进来的状态');
}

// ⑩ NODES / EDGES 格式
{
  const known = Object.values(MODULES).flatMap((m) => m.NODES.map((n) => n.id));

  for (const [name, mod] of Object.entries(MODULES)) {
    assert.ok(Array.isArray(mod.NODES) && mod.NODES.length > 0 && Array.isArray(mod.EDGES) && mod.EDGES.length > 0, `${name} 有 NODES / EDGES`);
    assert.deepEqual(checkGraph(mod, known), [], `${name} 的通路图格式`);

    for (const n of mod.NODES) assert.equal(n.module, name === 'sickness' ? 'sickness' : name, '节点记着是哪个器官的');
  }

  // 同一个部位在几个器官里出现，名字要一样（注册时按 id 去重）
  const byId = new Map();

  for (const mod of Object.values(MODULES)) {
    for (const n of mod.NODES) {
      if (byId.has(n.id)) assert.equal(byId.get(n.id).name, n.name, `${n.id} 在几个器官里名字一致`);
      else byId.set(n.id, n);
    }
  }

  const g = bodyGraph();
  assert.equal(g.NODES.length, byId.size, 'bodyGraph 按 id 去重');
  assert.ok(g.NODES.find((n) => n.id === 'amygdala').modules.length >= 2, '杏仁核同时挂在心率和负荷上');
  assert.deepEqual(checkGraph(g), [], '合起来的图格式也对');
  assert.ok(g.MODULATES.every((m) => typeof m.channel === 'string'), '广播层有 channel');
  assert.ok(checkGraph({ NODES: [{ id: 'X', name: 'a' }], EDGES: [{ from: 'a', to: 'b', sign: 'up', weight: 2 }] }).length >= 4, '坏格式能查出来');
  ok(`NODES / EDGES 格式（${g.NODES.length} 个部位、${g.EDGES.length} 条通路、${g.MODULATES.length} 条广播，id / 兴奋抑制 / 权重 / 延迟都查过）`);
}

// ⑪ 事件翻译
{
  const row = { at: '2026-10-30T06:00:00.000Z', asleep: false, lv: { sleepy: 0.3, focus: 0.5 }, ev: ['group_msg', 'group_msg', 'mentioned', 'msg_from_sister', 'tool_fail', 'send_fail', 'mood'], ap: ['coquette', 'scold'] };
  const fishX = eventsFromHormoneLine(row, { who: 'fish' });
  const types = fishX.events.map((e) => e.type);
  assert.deepEqual(types.sort(), ['coquette', 'group_burst', 'mentioned', 'msg', 'scolded'].sort(), '小鲸鱼：tool_fail / send_fail 不从激素日志拿');
  assert.equal(fishX.events.find((e) => e.type === 'group_burst').n, 2, '群消息合成一条，记条数');
  assert.equal(fishX.events.find((e) => e.type === 'coquette').from, 'sister', '这一分钟妹妹来过消息，标签算她的');
  assert.equal(fishX.levels.focus, 0.5);
  assert.ok(eventsFromHormoneLine(row, { who: 'sister' }).events.some((e) => e.type === 'send_fail'), '姐姐的发送失败从激素日志拿');
  assert.deepEqual(eventsFromHormoneLine(null).events, []);
  assert.deepEqual(eventsFromToolCall({ type: 'call', tool: 'mcp__snowluma__qq_send' }), [{ type: 'tool_call', n: 1 }]);
  assert.deepEqual(eventsFromToolCall({ type: 'call', tool: 'mcp__web__music_score' }), [{ type: 'score_read' }]);
  assert.deepEqual(eventsFromToolCall({ type: 'result', ok: false }), [{ type: 'tool_fail', n: 1 }]);
  assert.deepEqual(eventsFromToolCall({ type: 'result', ok: true }), []);
  assert.deepEqual(eventsFromFishTurn({ k: 'turn', b: { cacheHit: 200, cacheMiss: 50 } }), [{ type: 'turn', n: 1 }, { type: 'context', tokens: 250 }]);
  assert.deepEqual(eventsFromFishTurn({ k: 'evict' }), [], '只看 turn');
  assert.deepEqual(eventsFromFishHealth({ kind: 'qq-down' }), [{ type: 'net_down' }]);
  assert.deepEqual(eventsFromFishHealth({ kind: 'run' }), [{ type: 'model_error' }]);
  assert.deepEqual(eventsFromFishHealth({ kind: 'ok' }), []);
  assert.equal(eventsFromSisterUsage({ ctxTokens: 9e4 })[1].tokens, 9e4);
  assert.deepEqual(eventsFromSisterLog('[2026-10-30T06:00:00.000Z] 叫 Claude 出错： x').events, [{ type: 'model_error' }]);
  assert.deepEqual(eventsFromSisterLog('[2026-10-30T06:00:00.000Z] QQ 连接出错').events, [{ type: 'net_glitch' }]);
  assert.deepEqual(eventsFromSisterLog('[2026-10-30T06:00:00.000Z] 想了 7 秒').events, []);
  ok('事件翻译：激素日志（群消息合并、标签按来源、出错不重复算）、工具 / 想一步 / 健康记录、姐姐的用量和日志');
}

// ⑫ 接着读文件：第一次从末尾开始、只消费完整的行、文件变短从头读
{
  const dir = tmp();
  const f = path.join(dir, 'x.jsonl');
  fs.writeFileSync(f, 'old1\nold2\n');
  let r = readNewLines(f, null);
  assert.deepEqual(r.lines, [], '第一次不回放历史');
  fs.appendFileSync(f, 'new1\nhalf');
  r = readNewLines(f, r.pos);
  assert.deepEqual(r.lines, ['new1'], '半行先不读');
  fs.appendFileSync(f, 'line\r\n');
  r = readNewLines(f, r.pos);
  assert.deepEqual(r.lines, ['halfline'], String.raw`补齐了再读，去掉 \r`);
  fs.writeFileSync(f, 'a\n');
  r = readNewLines(f, r.pos);
  assert.deepEqual(r.lines, ['a'], '文件变短（轮转）从头读');
  assert.deepEqual(readNewLines(path.join(dir, 'none'), null).lines, [], '没有文件不抛');
  fs.rmSync(dir, { recursive: true, force: true });
  ok('接着读文件：不回放历史、半行等补齐、轮转后从头读、没有文件不抛');
}

// ⑬ 影子记录驱动：假时钟 + 临时目录，从文件里拿事件、写快照和日志、设上限、重启接着算
{
  const dir = tmp();
  let now = Date.parse('2026-10-30T02:00:00.000Z');
  const clock = () => now;
  const hLog = path.join(dir, 'hormones-fish.jsonl');
  const tLog = path.join(dir, 'tool-calls.jsonl');
  const uLog = path.join(dir, 'token-usage.jsonl');
  const health = path.join(dir, 'fish-health.json');
  fs.writeFileSync(hLog, `${JSON.stringify({ at: new Date(now - 3600e3).toISOString(), asleep: false, lv: { sleepy: 0.2 }, ev: ['scolded'] })}\n`);
  fs.writeFileSync(tLog, '');
  fs.writeFileSync(uLog, '');
  fs.writeFileSync(health, JSON.stringify({ events: [{ at: now - 1000, kind: 'run' }] }));
  const errors = [];
  const make = (extra = {}) => createBodyShadow({ who: 'fish', stateDir: dir, clock, skewMs: () => 3 * 3600e3, onError: (e) => errors.push(e), maxBytes: 4000, ...extra });
  let sh = make();
  const first = sh.tick();
  assert.ok(first, '第一拍有记录');
  assert.deepEqual(first.ev, {}, '第一次起：旧记录不回放（激素日志里的旧事、健康记录里的旧出错都不算）');
  assert.equal(first.bj, '2026-10-30 07:00', 'bj 扣掉了时钟偏差');
  assert.equal(sh.tick(), null, '不到一分钟不记');

  now += 60e3;
  fs.appendFileSync(hLog, `${JSON.stringify({ at: new Date(now - 5e3).toISOString(), asleep: false, lv: { sleepy: 0.3, focus: 0.6, stress: 0.4 }, ev: ['mentioned', 'group_msg', 'group_msg'], ap: ['scold'] })}\n`);
  fs.appendFileSync(tLog, `${[{ type: 'call', time: new Date(now - 4e3).toISOString(), tool: 'mcp__snowluma__qq_send', args: '{"token":"***"}' }, { type: 'result', time: new Date(now - 3e3).toISOString(), ok: false }].map((x) => JSON.stringify(x)).join('\n')}\n`);
  fs.appendFileSync(uLog, `${JSON.stringify({ k: 'turn', t: now - 2e3, b: { cacheHit: 1000, cacheMiss: 10 } })}\n`);
  fs.writeFileSync(health, JSON.stringify({ events: [{ at: now - 1000 - 60e3, kind: 'run' }, { at: now - 500, kind: 'qq-down' }] }));
  const line = sh.tick();
  assert.equal(line.ev.mentioned, 1);
  assert.equal(line.ev.group_burst, 2);
  assert.equal(line.ev.scolded, 1);
  assert.equal(line.ev.tool_call, 1);
  assert.equal(line.ev.tool_fail, 1);
  assert.equal(line.ev.turn, 1);
  assert.equal(line.ev.net_down, 1, '健康记录里新的那条才算');
  assert.equal(line.ev.model_error, undefined, '旧的 run 不重复算');
  assert.ok(line.heart.bpm > arousal.snapshot(arousal.createState('fish')).bpm, '被 @ + 被冲，心率上去');
  assert.equal(line.wave.stage, 'beta', '有事 + 专注：β');
  assert.ok(line.sick.causes.includes('network') || line.sick.causes.includes('tool'), '病因记下来');
  assert.deepEqual(Object.keys(line), ['at', 'bj', 'day', 'asleep', 'wave', 'heart', 'load', 'energy', 'sick', 'felt', 'ev'], '日志一行的字段稳定');
  const raw = fs.readFileSync(path.join(dir, 'body-fish.jsonl'), 'utf8');
  assert.ok(!raw.includes('token') && !raw.includes('qq_send') && !raw.includes('cost'), '日志里不留原文、参数、工具名、花费');
  const saved = JSON.parse(fs.readFileSync(path.join(dir, 'body-fish.json'), 'utf8'));
  assert.deepEqual(Object.keys(saved.now), ['wave', 'heart', 'load', 'energy', 'sick'], '当前快照在 body-fish.json 的 now 里');
  assert.equal(saved.recent.bpm.length, 2, '最近的心率给控制台画线');

  // 睡着：isAsleep 说睡了 → 脑电波进睡眠
  sh = make({ isAsleep: () => true });
  now += 60e3;
  const asleepLine = sh.tick();
  assert.equal(asleepLine.asleep, true);
  assert.equal(asleepLine.wave.stage, 'theta', '刚睡下：θ（重启后接着上次的状态算）');
  assert.ok(asleepLine.ev.sleep === 1, '睡下了补一条 sleep 事件');

  // 太旧的行不算（重启后不把几小时的事一次压上来）
  now += 3 * 3600e3;
  fs.appendFileSync(hLog, `${JSON.stringify({ at: new Date(now - 2 * 3600e3).toISOString(), ev: ['scolded'] })}\n`);
  const late = sh.tick();
  assert.equal(late.ev.scolded, undefined, '两小时前的事不算');
  assert.ok(late.wave.stage !== 'alpha' && late.wave.stage !== 'beta', '睡了三小时还在睡');

  // 上限：超过 maxBytes 另起一份；换天改名；只留 keepDays 天
  for (let i = 0; i < 12; i += 1) { now += 60e3; sh.tick(); }

  const files = fs.readdirSync(dir).filter((f) => f.startsWith('body-fish.') && f.endsWith('.jsonl'));
  assert.ok(files.length >= 2, `超过上限另起一份：${files}`);
  assert.ok(fs.statSync(path.join(dir, 'body-fish.jsonl')).size < 4000 + 2000, '当前文件不超过上限太多');
  fs.writeFileSync(path.join(dir, 'body-fish.2026-09-01.jsonl'), '{}\n');
  now += 24 * 3600e3;
  sh.tick();
  assert.ok(!fs.existsSync(path.join(dir, 'body-fish.2026-09-01.jsonl')), '超过 14 天的删掉');
  assert.ok(fs.readdirSync(dir).some((f) => /^body-fish\.2026-10-30/.test(f)), '换天改名成带日期的');

  // 关着：什么都不做
  const off = make({ enabled: false });
  now += 120e3;
  assert.equal(off.tick(), null);
  off.record({ type: 'scolded' });
  assert.equal(off.enabled, false);

  // 直接喂事件
  const direct = make();
  now += 120e3;
  direct.record({ type: 'coquette', from: 'sister' });
  direct.record({ type: 'score_read' });
  const d = direct.tick();
  assert.equal(d.ev.score_read, 1, 'record() 喂进去的也算');
  assert.equal(typeof direct.can('dream'), 'boolean');
  assert.ok(direct.snapshot().now.heart, 'snapshot() 给面板');
  assert.equal(errors.length, 0, `没有出错：${errors.map((e) => e.message)}`);

  // 坏文件不抛
  fs.writeFileSync(health, '{坏的');
  fs.appendFileSync(hLog, '不是 json\n');
  now += 120e3;
  assert.ok(direct.tick(), '来源文件坏了照样记');
  fs.rmSync(dir, { recursive: true, force: true });
  ok('影子驱动：从激素日志 / 工具 / 想一步 / 健康记录拿事件，写 body-fish.json(.jsonl)，不留原文；睡醒、旧行、上限、换天、关着、坏文件都对');
}

// ⑭ 姐姐的来源
{
  const dir = tmp();
  let now = Date.parse('2026-10-30T02:00:00.000Z');
  const sh = createBodyShadow({ who: 'sister', stateDir: dir, clock: () => now });
  fs.writeFileSync(path.join(dir, 'tool-errors.jsonl'), '');
  fs.writeFileSync(path.join(dir, 'usage.jsonl'), '');
  fs.writeFileSync(path.join(dir, 'sister.log'), '[2026-10-29T00:00:00.000Z] 叫 Claude 出错：旧的\n');
  fs.writeFileSync(path.join(dir, 'hormones-sister.jsonl'), '');
  sh.tick();
  now += 60e3;
  fs.appendFileSync(path.join(dir, 'tool-errors.jsonl'), `${JSON.stringify({ at: now - 1000, name: 'qq_send', why: 'x' })}\n`);
  fs.appendFileSync(path.join(dir, 'usage.jsonl'), `${JSON.stringify({ t: new Date(now - 2000).toISOString(), ctxTokens: 150e3 })}\n`);
  fs.appendFileSync(path.join(dir, 'sister.log'), `[${new Date(now - 3000).toISOString()}] 叫 Claude 出错：超时\n`);
  fs.appendFileSync(path.join(dir, 'hormones-sister.jsonl'), `${JSON.stringify({ at: new Date(now - 1000).toISOString(), ev: ['msg_from_sister', 'send_fail'], ap: ['coquette'] })}\n`);
  const line = sh.tick();
  assert.equal(line.ev.tool_fail, 1);
  assert.equal(line.ev.turn, 3);
  assert.equal(line.ev.context, 1);
  assert.equal(line.ev.model_error, 1, '只算新的那条');
  assert.equal(line.ev.send_fail, 1);
  assert.equal(line.ev.coquette, 1);
  assert.ok(fs.existsSync(path.join(dir, 'body-sister.json')) && fs.existsSync(path.join(dir, 'body-sister.jsonl')), '写 body-sister.json(.jsonl)');
  fs.rmSync(dir, { recursive: true, force: true });
  ok('姐姐的来源：tool-errors / usage / sister.log / 激素日志，写 body-sister.json(.jsonl)');
}

console.log(`\n身体层：${passed} 组全部通过`);
