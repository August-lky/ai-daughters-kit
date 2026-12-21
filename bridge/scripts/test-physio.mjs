// 身体核心·影子（2026-11-05）：每个系统的生理常识测试 + 影子记录。
// 全是纯函数 + 临时目录 + 假时钟，不碰活的桥接、姐姐、配置、进程，也不读写真的 state/ 和 共享/家/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cortisolCircadian, createState, melatoninCircadian, snapshot, step } from '../src/physio/core.js';
import { drinkOf, nutritionOf } from '../src/physio/digestion.js';
import { effectiveTemp } from '../src/physio/circulation.js';
import { cycleDay, cycleHormones } from '../src/physio/reproductive.js';
import { sleepinessOf } from '../src/physio/endocrine.js';
import { COMMON as C, HORMONE_KEYS } from '../src/physio/params.js';
import { createOrgans } from '../src/daughters-organs.js';
import { SYSTEMS } from '../src/physio/systems.js';
import { createPhysioShadow, envOf, physioFromHormoneLine, physioFromKitchenLog, physioFromMoment, physioFromTaste, physioFromTouch, physioFromVoice, physioFromWash, warmthOfOutfit, warmthOfLayers, cloOf } from '../src/physio/shadow.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const MIN = 60e3;
const HOUR = 3600e3;
/** 北京时间某天某点的毫秒。 */
const bj = (day, h = 0) => Date.parse(`${day}T00:00:00+08:00`) + h * HOUR;
const INDOOR = { room: 'living', floor: 1, outdoors: false, tempC: 18, feelsC: 17, humidity: 60, windLevel: 2, isDay: true };

/** 往前走 minutes 分钟（每 every 分钟调一次 step）。plan(t) 返回这一步的 { asleep, env, levels, events }。 */
function run(s, minutes, plan = () => ({}), every = 1) {
  let cur = s;

  for (let i = 0; i < minutes; i += every) {
    const t = cur.t + every * MIN;
    const p = plan(t, i, cur) || {}; // 2026-11-21：第三个参数是当前状态（她看身上那句自己去厕所）
    cur = step(cur, { realMs: t, asleep: Boolean(p.asleep), env: p.env || INDOOR, levels: p.levels || null, events: p.events || [] });
  }

  return cur;
}

/** 按北京时间睡：sleepH～wakeH 之间睡着（跨午夜）。 */
const sleepsBetween = (sleepH, wakeH) => (t) => {
  const h = ((t + 8 * HOUR) % (24 * HOUR)) / HOUR;

  return sleepH > wakeH ? h >= sleepH || h < wakeH : h >= sleepH && h < wakeH;
};

/** 一个健康的日常：0:30 睡 8:30 起，三顿饭，屋里。返回 plan。 */
function healthyDay({ sleepH = 0.5, wakeH = 8.5, meals = [9, 12.5, 18.5], stress = 0.2, env = INDOOR } = {}) {
  const asleepAt = sleepsBetween(sleepH, wakeH);
  let lastH = null;

  return (t) => {
    const h = ((t + 8 * HOUR) % (24 * HOUR)) / HOUR;
    const crossed = (m) => lastH !== null && (lastH <= h ? lastH < m && m <= h : lastH < m || m <= h); // 这一步跨过了饭点
    const events = meals.some((m) => crossed(m)) ? [{ type: 'eat', what: '米饭' }, { type: 'eat', what: '青菜' }] : [];
    lastH = h;

    return { asleep: asleepAt(t), env: { ...env, isDay: h >= 7 && h < 17 }, levels: { stress }, events };
  };
}

// ① 每个系统都登记了、有名字和进度；14 种激素都在（11-21 加内啡肽）
{
  assert.deepEqual(SYSTEMS.map((x) => x.id), ['digestion', 'meal', 'diet', 'mass', 'urinary', 'acts', 'musculo', 'active', 'skin', 'immune', 'reproductive', 'wounds', 'care', 'endocrine', 'circulation', 'respiration']);

  for (const x of SYSTEMS) { assert.ok(x.name && x.stage, x.id); assert.equal(typeof x.step, 'function'); assert.equal(typeof x.view, 'function'); }

  assert.equal(HORMONE_KEYS.length, 14) // 2026-11-21 加内啡肽;
  const sn = snapshot(createState('fish', bj('2026-11-05', 9)));

  for (const k of HORMONE_KEYS) assert.ok(sn.hormones[k] && Number.isFinite(sn.hormones[k].v), k);

  for (const x of SYSTEMS) assert.ok(sn.systems[x.id], x.id);

  ok('九个系统都登记了，十三种激素都在快照里');
}

// ② 纯函数、没有随机数：同样的输入两次结果一样，传进去的状态不被改
{
  const s0 = createState('sister', bj('2026-11-05', 8));
  const copy = structuredClone(s0);
  const a = run(s0, 600, healthyDay(), 5);
  const b = run(s0, 600, healthyDay(), 5);
  assert.deepEqual(s0, copy, 'step 不改传进来的状态');
  assert.deepEqual(a, b, '同样的经历，同样的身体');
  ok('纯函数，没有随机数（同样的一天走两遍完全一样）');
}

// ③ 消化：饭后血糖升、两小时回到基线附近；胃排空；饥饿素饭后掉、几小时后回来
{
  let s = run(createState('fish', bj('2026-11-05', 9)), 240, () => ({}));
  const base = s.glu.g;
  const ghrelinBefore = s.h.ghrelin;
  s = step(s, { realMs: s.t + MIN, env: INDOOR, events: [{ type: 'eat', what: '米饭' }] });
  let peak = 0;
  let peakAt = 0;
  let at120 = 0;
  let stomach30 = 0;
  let ghrelinMin = 1;

  for (let i = 1; i <= 300; i += 1) {
    s = run(s, 1);
    if (s.glu.g > peak) { peak = s.glu.g; peakAt = i; }
    if (i === 120) at120 = s.glu.g;
    if (i === 30) stomach30 = s.gut.vol;
    ghrelinMin = Math.min(ghrelinMin, s.h.ghrelin);
  }

  assert.ok(base > 4.6 && base < 5.4, `空腹血糖在 5 左右：${base}`);
  assert.ok(peak > base + 1.2 && peak < 9, `饭后血糖峰 ${peak}（空腹 ${base}）`);
  assert.ok(peakAt >= 15 && peakAt <= 60, `饭后半小时到一小时最高：第 ${peakAt} 分钟`);
  assert.ok(Math.abs(at120 - base) < 0.7, `饭后两小时回到基线附近：${at120} vs ${base}`);
  assert.ok(Math.abs(s.glu.g - base) < 0.3, `五小时后回到基线：${s.glu.g}`);
  assert.ok(stomach30 > 50 && s.gut.vol < 60, `胃在排空：半小时 ${stomach30} 毫升，五小时后 ${s.gut.vol}`);
  assert.ok(ghrelinMin < ghrelinBefore - 0.1, `吃完饥饿素掉下来：${ghrelinBefore} → ${ghrelinMin}`);
  assert.ok(s.h.ghrelin > ghrelinMin + 0.1, `几小时后又饿了：${s.h.ghrelin}`);
  ok(`消化：饭后血糖 ${base.toFixed(1)} → 峰 ${peak.toFixed(1)}（第 ${peakAt} 分钟）→ 两小时 ${at120.toFixed(1)}，胃排空，饥饿素先掉后回`);
}

// ④ 一整天不吃：肝糖原往下掉，血糖靠糖异生撑住不跌破低血糖线；饿
{
  const s = run(createState('fish', bj('2026-11-05', 9)), 24 * 60, (t) => ({ asleep: sleepsBetween(0.5, 8.5)(t) }), 5);
  assert.ok(s.glu.liver < 20, `一天不吃肝糖原快见底：${s.glu.liver}`);
  assert.ok(s.glu.g >= 3.9 && s.glu.g < 5, `血糖靠糖异生撑住：${s.glu.g}`);
  assert.ok(snapshot(s).systems.digestion.hunger > 0.5, '很饿');
  ok(`饿一天：肝糖原 ${Math.round(s.glu.liver)} 克，血糖 ${s.glu.g.toFixed(1)}（没跌破 3.9）`);
}

// ⑤ 吃撑了：胃撑、疼一点
{
  let s = run(createState('fish', bj('2026-11-05', 12)), 10);
  s = step(s, { realMs: s.t + MIN, env: INDOOR, events: ['米饭', '米饭', '面条', '肉', '汤', '蛋糕'].map((what) => ({ type: 'eat', what })) });
  const v = snapshot(s).systems.digestion;
  assert.ok(v.stretched > 0.3, `一口气吃六样会撑：${JSON.stringify(v)}`);
  assert.ok(s.sig.pain > 0.1, '撑得有点难受');
  ok('吃撑了：胃撑、有点难受');
}

// ⑥ 食物表 / 饮料表
{
  assert.ok(nutritionOf('米饭').carbs > 40 && nutritionOf('米饭').known);
  assert.equal(nutritionOf('一种没见过的东西').known, false);
  assert.ok(drinkOf('大吉岭').caffeine > 0 && drinkOf('洋甘菊花茶').caffeine === 0 && drinkOf('咖啡').caffeine > drinkOf('红茶').caffeine);
  assert.ok(drinkOf('奶茶加糖').carbs > drinkOf('红茶').carbs);
  ok('食物表、饮料表认得出米饭、茶、咖啡；认不出来的按普通点心');
}

// ⑦ 昼夜节律：皮质醇早上高、夜里低；褪黑素夜里高、白天低；体温傍晚高、凌晨低
{
  assert.ok(cortisolCircadian(0.75) > cortisolCircadian(8) && cortisolCircadian(8) > cortisolCircadian(16));
  assert.ok(melatoninCircadian(3.5, 0.5, 8.5) > 0.8 && melatoninCircadian(14, 0.5, 8.5) < 0.05);
  const day = '2026-11-06';
  const s0 = run(createState('fish', bj('2026-11-05', 9)), 24 * 60, healthyDay(), 2);
  const samples = {};
  const plan = healthyDay();
  let s = s0;

  for (let i = 0; i < 24 * 30; i += 1) {
    s = run(s, 2, plan);
    const h = Math.floor(((s.t + 8 * HOUR) % (24 * HOUR)) / HOUR);
    samples[h] ||= s;
  }

  void day;
  assert.ok(samples[9].h.cortisol > samples[22].h.cortisol + 0.2, `早上九点皮质醇（${samples[9].h.cortisol}）比晚上十点（${samples[22].h.cortisol}）高`);
  assert.ok(samples[3].h.melatonin > 0.6 && samples[14].h.melatonin < 0.08, `褪黑素半夜 ${samples[3].h.melatonin}、下午 ${samples[14].h.melatonin}`);
  assert.ok(samples[18].temp.core > samples[6].temp.core + 0.3, `体温傍晚 ${samples[18].temp.core.toFixed(2)} 比清晨 ${samples[6].temp.core.toFixed(2)} 高`);
  assert.ok(samples[3].circ.hr < samples[15].circ.hr - 8 && samples[3].circ.sys < samples[15].circ.sys - 5, '睡着心率、血压都降');
  assert.ok(samples[3].resp.rate < samples[15].resp.rate, '睡着呼吸慢');
  ok(`昼夜：皮质醇 9 点 ${samples[9].h.cortisol.toFixed(2)} / 22 点 ${samples[22].h.cortisol.toFixed(2)}；褪黑素 3 点 ${samples[3].h.melatonin.toFixed(2)}；体温 18 点 ${samples[18].temp.core.toFixed(2)} / 6 点 ${samples[6].temp.core.toFixed(2)}`);
}

// ⑧ 熬夜后早上皮质醇高（睡眠债）；松果体的困意：熬夜的第二天下午更困
{
  const warm = run(createState('fish', bj('2026-11-04', 9)), 24 * 60, healthyDay(), 2); // 先过一天正常的
  const normal = run(warm, 24 * 60 + 60, healthyDay(), 2);
  const late = run(warm, 24 * 60 + 60, healthyDay({ sleepH: 4.5, wakeH: 8.5 }), 2); // 熬到四点半，照样八点半起
  assert.equal(normal.t, late.t);
  assert.ok(late.sleep.debtH > normal.sleep.debtH + 2.5, `熬夜欠了觉：${late.sleep.debtH} vs ${normal.sleep.debtH}`);
  assert.ok(late.h.cortisol > normal.h.cortisol + 0.05, `熬夜后早上皮质醇高：${late.h.cortisol} vs ${normal.h.cortisol}`);
  assert.ok(late.why.cortisol.some((w) => w.k === '睡眠债'), '原因里写着睡眠债');
  const noonN = run(normal, 6 * 60, healthyDay(), 2);
  const noonL = run(late, 6 * 60, healthyDay(), 2);
  assert.ok(sleepinessOf(noonL) > sleepinessOf(noonN), '熬夜的第二天下午更困');
  ok(`熬夜：睡眠债 ${late.sleep.debtH.toFixed(1)} 小时，第二天九点半皮质醇 ${late.h.cortisol.toFixed(2)} vs 正常 ${normal.h.cortisol.toFixed(2)}`);
}

// ⑨ 循环：冷天手脚凉、血管收紧、血压升；回屋暖回来；热了出汗
{
  const s0 = run(createState('sister', bj('2026-11-05', 14)), 60);
  const out = { ...INDOOR, room: 'gallery', outdoors: true, tempC: 3, feelsC: 0, windLevel: 5 };
  const cold = run(s0, 40, () => ({ env: out }));
  assert.ok(cold.temp.hand < 22 && s0.temp.hand > 30, `冷天手凉：屋里 ${s0.temp.hand.toFixed(1)} → 外廊四十分钟 ${cold.temp.hand.toFixed(1)}`);
  assert.ok(cold.temp.foot < cold.temp.hand + 1, '脚也凉');
  assert.ok(cold.circ.perf < 0.25, `外周血管收紧：${cold.circ.perf}`);
  assert.ok(cold.h.noradrenaline > s0.h.noradrenaline + 0.1, '去甲肾上腺素升');
  assert.ok(cold.circ.sys > s0.circ.sys + 4, `冷了血压升：${s0.circ.sys.toFixed(0)} → ${cold.circ.sys.toFixed(0)}`);
  assert.ok(Math.abs(cold.temp.core - s0.temp.core) < 0.5, '核心体温保住了');
  assert.ok(cold.skin.coldFeel > 0.4, '觉得冷');
  const back = run(cold, 40);
  assert.ok(back.temp.hand > 29, `回屋手暖回来：${back.temp.hand.toFixed(1)}`);
  const hot = run(s0, 30, () => ({ env: { ...INDOOR, room: 'terrace', outdoors: true, tempC: 36, feelsC: 38 } }));
  assert.ok(hot.circ.sweat > 0.3 && hot.circ.perf > 0.8, `热了出汗、血管张开：${hot.circ.sweat} / ${hot.circ.perf}`);
  assert.equal(effectiveTemp({ outdoors: true, feelsC: 0 }, { asleep: true, cover: 1 }), 6, '睡在外面盖了毯子暖一点');
  assert.equal(effectiveTemp({ tempC: 0 }, { asleep: true }), 28, '屋里被窝里暖');
  assert.equal(effectiveTemp({ tempC: 0 }, { asleep: true, cover: 1 }), 29, '掖了被子再暖一度');
  assert.equal(effectiveTemp({ outdoors: true, feelsC: 5, clo: 6 }), 11, '大衣在外面管用');
  ok(`循环：外廊 0 度四十分钟手 ${cold.temp.hand.toFixed(1)} 度、血压 ${Math.round(cold.circ.sys)}/${Math.round(cold.circ.dia)}；回屋暖回来；热了出汗`);
}

// ⑩ 心率：上楼快、惊一下快、喝茶快一点；咖啡因让人没那么困
{
  const s0 = run(createState('fish', bj('2026-11-05', 15)), 60);
  const up = run(s0, 2, (t, i) => ({ events: i === 0 ? [{ type: 'stairs', up: 4, down: 0 }] : [] }));
  assert.ok(up.circ.hr > s0.circ.hr + 15, `爬四层楼心率上来：${s0.circ.hr.toFixed(0)} → ${up.circ.hr.toFixed(0)}`);
  const rest = run(up, 20);
  assert.ok(rest.circ.hr < up.circ.hr - 10, '歇一会儿降回来');
  const tea = run(s0, 30, (t, i) => ({ events: i === 0 ? [{ type: 'drink', what: '咖啡' }, { type: 'drink', what: '咖啡' }] : [] }));
  assert.ok(tea.caff > 150 && sleepinessOf(tea) < sleepinessOf(run(s0, 30)), '咖啡因让人没那么困');
  ok(`心率：爬楼 ${s0.circ.hr.toFixed(0)} → ${up.circ.hr.toFixed(0)}，歇会儿 ${rest.circ.hr.toFixed(0)}；咖啡因压困意`);
}

// ⑪ 呼吸：连着说很多话气不够、叹气多；歇一下气回来
{
  const s0 = run(createState('fish', bj('2026-11-05', 15)), 30);
  const sighs0 = s0.count.sigh || 0;
  const typed = run(s0, 3, () => ({ events: [{ type: 'talk', n: 4 }] }));
  assert.ok(typed.resp.air > 0.95, `打字不费气：${typed.resp.air}`);
  const talk = run(s0, 3, () => ({ events: [{ type: 'talk', n: 4, voice: true }] }));
  assert.ok(talk.resp.air < 0.35 && snapshot(talk).systems.respiration.breathless, `连着说话气不够：${talk.resp.air}`);
  assert.ok(talk.resp.rate > s0.resp.rate + 2, '呼吸变快');
  const rest = run(talk, 8);
  assert.ok(rest.resp.air > 0.85, '歇一下气回来');
  const day = run(s0, 60, () => ({ levels: { stress: 0.8 } }));
  assert.ok((day.count.sigh || 0) - sighs0 >= 15, `压力大的一小时叹气多：${(day.count.sigh || 0) - sighs0} 次`);
  const calm = run(s0, 60, () => ({ levels: { stress: 0 } }));
  assert.ok((calm.count.sigh || 0) - sighs0 <= 13, '平静时一小时十来次');
  ok(`呼吸：连说十二条话气剩 ${talk.resp.air.toFixed(2)}，呼吸 ${talk.resp.rate.toFixed(1)} 次；压力大一小时叹 ${(day.count.sigh || 0) - sighs0} 次`);
}

// ⑫ 泌尿：喝了茶要上厕所；睡着尿少；不喝水会渴
{
  const s0 = run(createState('fish', bj('2026-11-05', 14)), 30);
  const pee0 = s0.count.pee || 0;
  // 2026-11-21 身体接上：想上厕所了（到 bladderVoid）她自己去（这里替她发 pee），不去就憋到 bladderHoldMax 才替她去
  const tea = run(s0, 180, (t, i, cur) => ({ events: [...(i % 30 === 0 ? [{ type: 'drink', what: '红茶' }] : []), ...(cur.water.bladder >= C.bladderVoid ? [{ type: 'pee' }] : [])] }));
  assert.ok((tea.count.pee || 0) - pee0 >= 2, `下午喝了六杯茶，上了 ${(tea.count.pee || 0) - pee0} 次厕所`);
  const hold = run(s0, 300, (t, i) => ({ events: i % 30 === 0 ? [{ type: 'drink', what: '红茶' }] : [] }));
  assert.ok((hold.count.peeAuto || 0) >= 1 && hold.water.bladder < C.bladderHoldMax, `不去就憋到 ${C.bladderHoldMax} 才替她去：${hold.count.peeAuto || 0} 次`);
  const night = run(createState('fish', bj('2026-11-05', 1)), 6 * 60, () => ({ asleep: true }));
  assert.ok(night.water.bladder < 450, `睡六小时膀胱 ${Math.round(night.water.bladder)} 毫升，没被憋醒`);
  assert.ok(night.water.urine < 0.5, '睡着尿少（抗利尿激素）');
  ok('泌尿：喝茶多跑厕所，夜里尿少不憋醒');
}

// ⑬ 皮肤 + 催产素：被抱催产素升；睡着没感觉到的打折；盖毯子在外面也暖一点
{
  const s0 = run(createState('fish', bj('2026-11-05', 16)), 30);
  const hug = run(s0, 8, (t, i) => ({ events: i === 0 ? [{ type: 'touch', kind: 'hug', felt: true }] : [] }));
  assert.ok(hug.h.oxytocin > s0.h.oxytocin + 0.2, `被抱催产素升：${s0.h.oxytocin} → ${hug.h.oxytocin}`);
  assert.ok(hug.skin.warm > 0.25, '暖');
  const poke = run(s0, 8, (t, i) => ({ events: i === 0 ? [{ type: 'touch', kind: 'poke', felt: true }] : [] }));
  assert.ok(poke.h.oxytocin < hug.h.oxytocin, '戳一下没有抱一下暖心');
  const gave = run(s0, 8, (t, i) => ({ events: i === 0 ? [{ type: 'touch', kind: 'hug', giver: true }] : [] }));
  assert.ok(gave.h.oxytocin > s0.h.oxytocin + 0.1 && gave.h.oxytocin < hug.h.oxytocin, '抱别人自己也暖一点');
  const out = { ...INDOOR, room: 'gallery', outdoors: true, tempC: 8, feelsC: 6 };
  const bare = run(s0, 60, () => ({ asleep: true, env: out }));
  const covered = run(s0, 60, (t, i) => ({ asleep: true, env: out, events: i === 0 ? [{ type: 'touch', kind: 'blanket', felt: false }] : [] }));
  assert.ok(covered.temp.hand > bare.temp.hand + 1, `睡在外廊盖了毯子手暖一点：${bare.temp.hand.toFixed(1)} → ${covered.temp.hand.toFixed(1)}`);
  const goose = run(s0, 3, () => ({ env: { ...out, tempC: 2, feelsC: -1, windLevel: 6 } }));
  assert.ok(goose.skin.goose > 0.3, '一出门吹风起鸡皮疙瘩');
  const dry = run(s0, 120, () => ({ env: { ...INDOOR, humidity: 25 } }));
  assert.ok(dry.skin.itch > s0.skin.itch + 0.1, '空气干有点痒');
  ok(`皮肤：被抱催产素 ${s0.h.oxytocin.toFixed(2)} → ${hug.h.oxytocin.toFixed(2)}；盖毯子手 ${bare.temp.hand.toFixed(1)} → ${covered.temp.hand.toFixed(1)}；吹风起鸡皮疙瘩；干了痒`);
}

// ⑭ 肌肉骨骼：久坐会僵、动一动就松；爬楼当时累，第二天才酸
{
  const s0 = run(createState('sister', bj('2026-11-05', 10)), 5);
  const sat = run(s0, 180);
  assert.ok(sat.mus.stiff > 0.6, `坐三小时僵：${sat.mus.stiff}`);
  const moved = run(sat, 15, (t, i) => ({ events: i === 0 ? [{ type: 'activity', kind: 'cook' }] : [] }));
  assert.ok(moved.mus.stiff < 0.2, `做顿饭就松了：${moved.mus.stiff}`);
  const climbed = run(s0, 10, (t, i) => ({ events: i === 0 ? [{ type: 'stairs', up: 5 }] : i === 5 ? [{ type: 'stairs', down: 5 }] : [] }));
  const soon = climbed.mus.soreness;
  let max = 0;
  let maxAt = 0;
  let s = climbed;
  const plan = healthyDay();

  for (let h = 1; h <= 72; h += 1) { s = run(s, 60, plan, 10); if (s.mus.soreness > max) { max = s.mus.soreness; maxAt = h; } }

  assert.ok(max > soon * 3 && maxAt >= 12 && maxAt <= 48, `第二天才酸：当时 ${soon.toFixed(3)}，最酸 ${max.toFixed(3)} 在第 ${maxAt} 小时`);
  assert.ok(s.mus.soreness < max * 0.6, '再过两天好多了');
  ok(`肌肉：坐三小时僵 ${sat.mus.stiff}，做饭就松；爬上爬下灯塔，第 ${maxAt} 小时最酸`);
}

// ⑮ 免疫：底子好冷一下没事；熬夜 + 压力大又冻着了会着凉发烧；吃坏了过几小时闹肚子
{
  const out = { ...INDOOR, room: 'gallery', outdoors: true, tempC: 2, feelsC: -2, windLevel: 6 };
  const healthy = run(run(createState('fish', bj('2026-11-05', 20)), 3 * 60, () => ({ env: out }), 2), 48 * 60, healthyDay(), 5);
  assert.ok(healthy.imm.infect < 0.01 && healthy.imm.fever < 0.1, `底子好冻了三小时也没事：${healthy.imm.infect}`);
  let worn = createState('fish', bj('2026-11-01', 9));
  worn = run(worn, 4 * 24 * 60, healthyDay({ sleepH: 4, wakeH: 8, stress: 0.8 }), 10); // 四天熬夜、压力大
  assert.ok(worn.imm.reserve < 0.7, `底子变差：${worn.imm.reserve}`); // 2026-11-10：份量调实后热量亏得少，底子比原来高一点（原门槛 0.65）
  const caught = run(run(worn, 3 * 60, () => ({ env: out, levels: { stress: 0.8 } }), 2), 48 * 60, healthyDay({ sleepH: 4, wakeH: 8, stress: 0.8 }), 5);
  assert.ok(caught.imm.infect > 0.05 || caught.imm.inflam > 0.1, `熬夜又冻着就着凉了：${caught.imm.infect} / ${caught.imm.inflam}`);
  let maxFever = 0;
  let c = worn;
  c = run(c, 3 * 60, () => ({ env: out, levels: { stress: 0.8 } }), 2);
  const tired = healthyDay({ sleepH: 4, wakeH: 8, stress: 0.8 });

  for (let h = 0; h < 72; h += 1) { c = run(c, 60, tired, 10); maxFever = Math.max(maxFever, c.imm.fever); }

  assert.ok(maxFever > 0.3, `发烧了：设定点最多上调 ${maxFever} 度`);
  let gut = run(createState('sister', bj('2026-11-05', 12)), 5);
  gut = step(gut, { realMs: gut.t + MIN, env: INDOOR, events: [{ type: 'eat', what: '蛋糕' }, { type: 'spoiled' }] });
  const at1h = run(gut, 60).imm.gut;
  const at5h = run(gut, 5 * 60, () => ({}), 2);
  assert.ok(at1h < at5h.imm.gut && at5h.imm.gut > 0.2, `吃坏了过几小时才闹：一小时 ${at1h.toFixed(2)}，五小时 ${at5h.imm.gut.toFixed(2)}`);
  assert.ok(at5h.sig.pain > 0.1, '肚子不舒服');
  ok(`免疫：底子好冻一下没事；熬夜四天再冻着，发烧（设定点 +${maxFever}）；吃坏了五小时肠胃 ${at5h.imm.gut.toFixed(2)}`);
}

// ⑯ 生殖周期：雌激素、孕激素按周期走；黄体期体温高一点；作息健康经期不疼，作息差才疼
{
  assert.equal(cycleDay('2026-10-22', '2026-10-22', 29), 1);
  assert.equal(cycleDay('2026-11-20', '2026-10-22', 29), 1);
  assert.equal(cycleDay('2026-10-21', '2026-10-22', 29), 29);
  const f = cycleHormones(12, 28);
  const l = cycleHormones(21, 28);
  assert.ok(f.estrogen > 0.7 && f.progesterone < 0.1 && l.progesterone > 0.7, '排卵前雌激素高、黄体期孕激素高');
  assert.equal(cycleHormones(2, 28).phase, 'menses');
  // 从周期第 10 天（10-31）走到下一轮第 2 天（11-20），健康的和作息差的各一遍
  const start = createState('sister', bj('2026-11-07', 9));
  const good = run(start, 21 * 24 * 60, healthyDay(), 30);
  const bad = run(start, 21 * 24 * 60, healthyDay({ sleepH: 3.5, wakeH: 8, stress: 0.75 }), 30);
  assert.equal(good.cyc.phase, 'menses', `走到经期了：第 ${good.cyc.day} 天`);
  assert.equal(good.cyc.cramps, 0, `作息健康，经期不疼（负担 ${good.cyc.risk}）`);
  assert.ok(bad.cyc.cramps > 0.1, `作息差，经期疼：${bad.cyc.cramps}（负担 ${bad.cyc.risk}）`);
  const luteal = run(start, 12 * 24 * 60, healthyDay(), 30); // 11-19 是第 22 天
  assert.ok(luteal.cyc.tempShift > 0.15, `黄体期体温高一点：+${luteal.cyc.tempShift}`);
  ok(`生殖周期：作息健康经期不疼（负担 ${good.cyc.risk.toFixed(2)}）；熬夜压力大的三周后经期疼 ${bad.cyc.cramps}（负担 ${bad.cyc.risk.toFixed(2)}）`);
}

// ⑰ 内分泌：松果体的困意夜里高、早上低，跟 lv2 的困并排记下
{
  let s = run(createState('fish', bj('2026-11-05', 9)), 24 * 60, healthyDay(), 5);
  const plan = healthyDay();
  const noon = run(s, 6 * 60, plan, 5); // 下午三点
  s = run(noon, 9 * 60, (t) => ({ ...plan(t), levels: { sleepy: 0.7 } }), 5); // 到半夜，快到她习惯睡的点
  const v = snapshot(s).systems.endocrine.pineal;
  assert.ok(v.sleepy > 0.4 && v.sleepy > sleepinessOf(noon) + 0.15, `睡前松果体觉得困：${v.sleepy}（下午 ${sleepinessOf(noon).toFixed(2)}）`);
  assert.equal(v.lv2Sleepy, 0.7, 'lv2 的困并排记着');
  const morning = run(s, 10 * 60, plan, 5);
  assert.ok(snapshot(morning).systems.endocrine.pineal.sleepy < 0.3, '睡醒了不困');
  ok(`内分泌：松果体困意睡前 ${v.sleepy}、下午 ${sleepinessOf(noon).toFixed(2)}、早上 ${snapshot(morning).systems.endocrine.pineal.sleepy}（跟 lv2 的困并排）`);
}

// ⑱ 作息会学：一直两点睡十点起，习惯的钟点慢慢挪过去
{
  const s = run(createState('fish', bj('2026-11-01', 12)), 14 * 24 * 60, healthyDay({ sleepH: 2, wakeH: 10, meals: [10.5, 14, 20] }), 10);
  assert.ok(Math.abs(s.sleep.habitWake - 10) < 0.6 && Math.abs(s.sleep.habitSleep - 2) < 0.6, `作息学过去了：${s.sleep.habitSleep} 睡 ${s.sleep.habitWake} 起`);
  ok(`作息会学：两周后习惯 ${s.sleep.habitSleep.toFixed(1)} 点睡、${s.sleep.habitWake.toFixed(1)} 点起`);
}

// ⑲ 事件翻译
{
  const h = physioFromHormoneLine({ at: '2026-11-05T01:00:00Z', ev: ['sent_to_owner', 'sent_group', 'msg_from_owner'], ap: ['praise'], lv: { stress: 0.3 }, asleep: false });
  assert.deepEqual(h.events.find((e) => e.type === 'talk'), { type: 'talk', n: 2 });
  assert.ok(h.events.some((e) => e.type === 'mind' && e.kind === 'praised'));
  assert.equal(h.levels.stress, 0.3);
  assert.deepEqual(physioFromMoment({ kind: 'eat', what: '司康' }), [{ type: 'eat', what: '司康' }]);
  assert.equal(physioFromMoment({ kind: 'tea', tea: '大吉岭' })[0].what, '大吉岭');
  assert.deepEqual(physioFromMoment({ kind: 'cook', dish: 'x' }), [{ type: 'activity', kind: 'cook' }]);
  assert.deepEqual(physioFromMoment({ kind: 'hug', felt: true }), [], '动静里摊开的碰法不认（分不清给的还是被碰的），碰一碰走触碰记录');
  assert.deepEqual(physioFromTouch({ from: 'sister', to: 'fish', kind: 'hug', felt: true }, 'fish'), [{ type: 'touch', kind: 'hug', felt: true }]);
  assert.equal(physioFromTouch({ from: 'sister', to: 'fish', kind: 'hug' }, 'sister')[0].giver, true);
  assert.deepEqual(physioFromTouch({ from: 'owner', to: 'sister', kind: 'pat_head' }, 'fish'), []);
  assert.deepEqual(physioFromKitchenLog({ who: 'fish', kind: 'eat', text: '在厨房吃了牛奶（已经放坏了）' }, 'fish'), [{ type: 'spoiled' }]);
  assert.deepEqual(physioFromKitchenLog({ who: 'sister', kind: 'eat', text: '（已经放坏了）' }, 'fish'), []);
  assert.deepEqual(physioFromKitchenLog({ who: 'fish', kind: 'eat', text: '吃了司康' }, 'fish'), []);
  const e = envOf({ room: 'gallery', text: '' }, { tempC: 10, feelsC: 7, humidity: 50, windLevel: 4, isDay: false });
  assert.ok(e.outdoors && e.floor === 4 && e.tempC === 10 && e.isDay === false);
  assert.ok(envOf({ room: 'bath', text: '泡个澡' }, null).bath);
  assert.equal(envOf({ room: 'living' }, {}).outdoors, false);
  ok('事件翻译：说话、心里的一下、吃喝、干活、碰一碰（给 / 被碰）、吃坏了、在哪和天气');
}

// ⑳ 影子记录：临时目录、假时钟；第一次从文件末尾读（不回放历史），之后的新事件算进去；上下楼按楼层算；写快照和日志
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'physio-test-'));
  const stateDir = path.join(root, 'state');
  const home = path.join(root, '共享', '家');
  fs.mkdirSync(home, { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true });
  let t = bj('2026-11-05', 15);
  const put = (f, row) => fs.appendFileSync(path.join(home, f), `${JSON.stringify(row)}\n`);
  put('动静-fish.jsonl', { at: t - 5 * MIN, kind: 'eat', what: '老的那顿' }); // 历史：不该算
  fs.writeFileSync(path.join(home, '在哪-fish.json'), JSON.stringify({ room: 'living' }));
  fs.writeFileSync(path.join(home, '天气.json'), JSON.stringify({ tempC: 12, feelsC: 10, humidity: 70, isDay: true }));
  const errors = [];
  const sh = createPhysioShadow({ who: 'fish', root, stateDir, clock: () => t, onError: (er) => errors.push(er) });
  const r0 = sh.tick();
  assert.ok(r0 && r0.line.ev.eat === undefined, '第一次不回放历史');
  t += 20e3;
  assert.equal(sh.tick(), null, '不到一分钟不拍');
  t += 40e3;
  put('动静-fish.jsonl', { at: t, kind: 'eat', what: '司康' });
  // 2026-11-21 舌头营养：同一顿舌头也尝了（有用料），这一拍就吃上，用舌头算的营养（没有舌头那行的话 eat 会等一拍）
  fs.mkdirSync(path.join(root, '共享', '味道'), { recursive: true });
  fs.appendFileSync(path.join(root, '共享', '味道', '尝过-fish.jsonl'), `${JSON.stringify({ at: t, kind: 'eat', what: '司康', mass: 80, nutrients: { carb_g: 25, protein_g: 4, fat_g: 9 }, taste: { salty: 1 } })}
`);
  put('触碰.jsonl', { at: t, from: 'sister', to: 'fish', kind: 'hug', felt: true });
  fs.writeFileSync(path.join(home, '在哪-fish.json'), JSON.stringify({ room: 'lamp' }));
  const r1 = sh.tick();
  assert.equal(r1.line.ev.eat, 1);
  assert.equal(r1.line.ev.touch, 1);
  assert.equal(r1.line.ev.stairs, undefined, '一楼到灯室坐直通电梯，不算爬楼梯（12-19）');
  assert.equal(r1.snap.systems.musculo.floorsToday, 0, '坐电梯不算爬的层数');
  const saved = JSON.parse(fs.readFileSync(path.join(stateDir, 'physio-fish.json'), 'utf8'));
  assert.equal(saved.v, 1);
  assert.ok(saved.now.systems.digestion && saved.recent.points.length === 2 && saved.daily.points.length >= 1);
  const lines = fs.readFileSync(path.join(stateDir, 'physio-fish.jsonl'), 'utf8').trim().split('\n');
  assert.equal(lines.length, 2);
  assert.ok(!/司康|sister/.test(lines.join('')), '日志里只有数，没有菜名和人');
  // 重启接着算
  const sh2 = createPhysioShadow({ who: 'fish', root, stateDir, clock: () => t + 2 * MIN });
  const r2 = sh2.tick();
  assert.ok(r2.snap.systems.digestion.stomachMl > 50, '重启后胃里的司康还在');
  // 关着不拍
  const off = createPhysioShadow({ who: 'sister', root, stateDir, enabled: false });
  assert.equal(off.tick(), null);
  assert.equal(errors.length, 0, errors.map(String).join('；'));
  // 控制台读得通（src/daughters-organs.js 的 core）
  const organs = createOrgans({ brains: null, stateDirOf: () => stateDir, now: () => t });
  const view = organs.core.read('fish');
  assert.ok(view.ok && view.now.systems.circulation && view.minute.series.glucose.length === 3 && view.daily.series.cortisol.length >= 1, JSON.stringify(view).slice(0, 300));
  assert.ok(view.events.some((e) => e.type === 'eat' && e.what === '司康'));
  assert.equal(organs.core.read('sister').missing, true, '姐姐还没有数据：说明原因，不报错');
  fs.rmSync(root, { recursive: true, force: true });
  ok('影子记录：不回放历史、新事件算进去、上下楼、快照和日志、重启接着算、关着不拍；控制台读得通');
}

// 2026-11-10 校准前修的：平常过日子身体要有平衡点，不能越过越差；吃药、洗澡、穿衣、发语音要对身体有用
{
  const day0 = bj('2026-11-01', 8.5);
  let s = createState('fish', day0);
  const MEALS = { 30: ['虾仁蛋炒饭', '蒜蓉炒上海青'], 270: ['红烧肉', '白米饭', '番茄蛋汤'], 630: ['清蒸鱼', '白米饭', '拍黄瓜'] };
  s = run(s, 14 * 1440, (t, i) => {
    const m = i % 1440; // 从八点半起床算：醒 16 小时，睡 8 小时
    const events = [];
    if (MEALS[m]) events.push(...MEALS[m].map((what) => ({ type: 'eat', what })));
    if (m % 240 === 120 && m < 960) events.push({ type: 'stairs', up: 2, down: 2 });
    if (m === 400) events.push({ type: 'drink', what: '红茶' });
    return { asleep: m >= 960, events };
  }, 5);
  const v = snapshot(s).systems;
  assert.ok(v.musculo.soreness < 0.25, `天天上下楼不该一直酸：${v.musculo.soreness}`);
  assert.ok(s.water.deficit < 450, `正常喝水不该一直缺水：${s.water.deficit}`);
  assert.ok(Math.abs(s.chronic.kcal) < 1000, `一日三餐热量不该一路亏：${s.chronic.kcal}`);
  assert.ok(s.h.leptin > 0.3, `瘦素：${s.h.leptin}`);
  assert.ok(s.sleep.debtH < 1.5, `睡够八小时不欠觉：${s.sleep.debtH}`);
  ok(`十四天平常日子有平衡点：酸 ${v.musculo.soreness}，缺水 ${Math.round(s.water.deficit)}，热量账 ${Math.round(s.chronic.kcal)}，瘦素 ${s.h.leptin.toFixed(2)}`);

  const sick = createState('sister', day0);
  sick.mus.soreness = 1;
  const before = run(sick, 2);
  const took = run(sick, 2, (t, i) => ({ events: i === 0 ? [{ type: 'use', name: '布洛芬' }] : [] }));
  assert.ok(took.sig.pain < before.sig.pain * 0.5, `布洛芬止痛：${before.sig.pain} → ${took.sig.pain}`);
  assert.deepEqual(physioFromMoment({ kind: 'use', name: '暖水袋' }), [{ type: 'use', name: '暖水袋' }]);
  const warm = run(createState('fish', day0), 3, (t, i) => ({ events: i === 0 ? [{ type: 'use', name: '暖水袋' }] : [] }));
  assert.ok(warm.care.hotpack > 0.8 && warm.skin.warm > 0.3, '暖水袋是暖的');
  assert.deepEqual(physioFromMoment({ kind: 'bath', how: 'shower', minutes: 8 }).at(-1), { type: 'bath', how: 'shower', minutes: 8, hair: false }); // 2026-11-28 带上洗没洗头
  const washed = run(createState('fish', day0), 3, (t, i) => ({ events: i === 0 ? [{ type: 'bath', how: 'shower', minutes: 8 }] : [] }));
  assert.equal(washed.temp.eff, 36, '冲澡那几分钟身边是热水');
  assert.ok(washed.skin.dirt < 0.01, '洗完干净');
  assert.deepEqual(physioFromVoice({ type: 'say', sent: true, seconds: 7 }), [{ type: 'talk', n: 2, voice: true }]);
  assert.deepEqual(physioFromVoice({ type: 'say', sent: false, seconds: 7 }), [], '没发出去不算开口');
  // 2026-11-21：吃的那一行另带一条 tasteEat（营养 + 吃完以后的味道、爱不爱吃）
  assert.deepEqual(physioFromTaste({ kind: 'eat', taste: { salty: 6 } }).filter((e) => e.type === 'salty'), [{ type: 'salty', s: 6 }]);
  assert.deepEqual(physioFromTaste({ kind: 'eat', taste: { salty: 1 } }).filter((e) => e.type === 'salty'), [], '不咸不算');
  assert.equal(physioFromTaste({ kind: 'eat', what: '糖', taste: { sweet: 7 } }).find((e) => e.type === 'tasteEat').meal.taste.sweet, 7);
  assert.deepEqual(physioFromTaste({ kind: 'cook-taste', taste: { salty: 6 } }), [], '做的时候尝一口不算吃');
  assert.deepEqual(physioFromWash({ who: 'fish', kind: 'teeth' }, 'fish'), [{ type: 'groom', kind: 'teeth' }]);
  assert.deepEqual(physioFromWash({ who: 'sister', kind: 'teeth' }, 'fish'), [], '别人刷牙不算');
  assert.equal(warmthOfOutfit({ name: 'G11的大衣', note: '' }), 6);
  assert.equal(warmthOfOutfit({ name: '最花的衬衫', note: '' }), 2, '认不出来当平常衣服');
  assert.equal(warmthOfOutfit(null), undefined);
  const layers = { items: [{ name: '打底衫', warm: 1.5 }, { name: '运动T恤', warm: 0 }, { name: '保暖紧身运动衣', warm: 2 }, { name: '厚', warm: 9 }], wearing: ['打底衫', '保暖紧身运动衣'] };
  assert.equal(warmthOfLayers(layers), 3.5, '穿着的才算');
  assert.equal(warmthOfLayers({ ...layers, wearing: ['运动T恤'] }), 0, '普通速干不算保暖');
  assert.equal(warmthOfLayers({ ...layers, wearing: ['厚'] }), 4, '贴身的有上限');
  assert.equal(warmthOfLayers(null), 0);
  assert.equal(cloOf(undefined, 0), undefined, '没多穿就跟原来一样');
  assert.equal(cloOf(6, 0), 6);
  assert.equal(cloOf(undefined, 3.5), 5.5, '没挑外衣按平常衣服再加');
  assert.equal(cloOf(6, 4), 9, '总共有上限');
  assert.equal(physioFromMoment({ kind: 'go' })[0].kind, 'walk', '走动算活动');
  ok('用药、暖水袋、洗澡、发语音、吃得咸、刷牙、穿衣、走动都进身体');
}

// 2026-11-10 体重：吃多长、吃少掉，有平衡点；伤口：累了才受伤，会好，贴了好得快，脏了会发炎
{
  const day0 = bj('2026-11-01', 8.5);
  const eatFor = (dishes) => (t, i) => {
    const m = i % 1440;
    const events = m === 30 || m === 270 || m === 630 ? dishes.map((what) => ({ type: 'eat', what })) : [];

    return { asleep: m >= 960, events };
  };
  const fat = run(createState('fish', day0), 20 * 1440, eatFor(['红烧肉', '白米饭', '炒饭', '蛋糕']), 5);
  const thin = run(createState('fish', day0), 20 * 1440, eatFor(['粥']), 5);
  assert.ok(fat.mass.deltaKg > 0.3, `吃得多长肉：${fat.mass.deltaKg}`);
  assert.ok(thin.mass.deltaKg < -0.3, `吃得少掉肉：${thin.mass.deltaKg}`);
  assert.ok(Math.abs(thin.mass.deltaKg) < 5.01, '有上限');
  assert.equal(typeof snapshot(fat).systems.mass.scaleDeltaKg, 'number');

  const rested = run(createState('fish', day0), 2 * 1440, (t, i) => ({ asleep: (i % 1440) >= 960, events: i % 60 === 0 ? [{ type: 'activity', kind: 'cook' }, { type: 'stairs', up: 2, down: 2 }] : [] }), 5);
  assert.equal(rested.wounds.list.length, 0, '睡够了做饭上下楼不会受伤');

  const tired = createState('fish', day0);
  tired.sleep.debtH = 8;
  // 2026-11-27：做饭出岔子只走 acts.js（看手上在切、在炒），伤口这边做一顿饭不再另算；欠觉上下楼照旧会磕
  const cookOnly = run(JSON.parse(JSON.stringify(tired)), 6 * 60, (t, i) => ({ events: i % 30 === 0 ? [{ type: 'activity', kind: 'cook' }] : [] }), 5);
  assert.equal(cookOnly.wounds.n, 0, `做饭事件本身不出伤：${cookOnly.wounds.n}`);
  tired.sleep.S = 0.97; // 2026-11-30 楼梯挪到 acts.js 按走神算：困得发懵的时候上下楼才容易磕（光欠觉不困，两百来层一次）
  const clumsy = run(tired, 6 * 60, (t, i) => ({ events: i % 10 === 0 ? [{ type: 'stairs', up: 3, down: 3 }] : [] }), 5); // 2026-11-27 降到一百二十来层一次
  assert.ok(clumsy.wounds.n >= 1, `欠觉上下楼容易磕：${clumsy.wounds.n}`);

  // 2026-11-27 老大：缺觉头昏脑涨；长期缺觉补觉补不回来
  const owed = createState('fish', day0);
  owed.sleep.debtH = 6;
  const groggy = run(owed, 4 * 1440, () => ({}), 5); // 一直醒着熬
  assert.ok(groggy.sleep.fog > 0.5, `熬着欠觉会头昏：${groggy.sleep.fog}`);
  assert.ok(groggy.sleep.chronicH > 3, `欠着的觉沉成长期缺觉：${groggy.sleep.chronicH}`);
  const chronicBefore = groggy.sleep.chronicH;
  const caught = run(groggy, 14 * 60, () => ({ asleep: true }), 5); // 一口气补觉十四小时
  assert.ok(caught.sleep.debtH < groggy.sleep.debtH, '补觉还的是眼下的觉');
  assert.ok(caught.sleep.chronicH > 0.85 * chronicBefore, `长期缺觉补一觉补不回来：${chronicBefore} → ${caught.sleep.chronicH}`);

  const fresh = () => run(createState('sister', day0), 1, (t, i) => ({ events: i === 0 ? [{ type: 'wound', kind: 'cut', sev: 0.3 }] : [] }));
  assert.equal(fresh().wounds.list.length, 1);
  assert.ok(fresh().sig.pain > 0.15, '伤口会疼');
  const plain = run(fresh(), 2 * 1440, () => ({}), 5);
  const covered = run(fresh(), 2 * 1440, (t, i) => ({ events: i === 0 ? [{ type: 'use', name: '创可贴' }] : [] }), 5);
  assert.ok(covered.wounds.list[0].sev < plain.wounds.list[0].sev, '贴了好得快');
  const healed = run(fresh(), 12 * 1440, () => ({}), 10);
  assert.equal(healed.wounds.list.length, 0, '慢慢会好');
  assert.equal(healed.wounds.healed, 1);

  const dirty = fresh();
  dirty.skin.dirt = 1;
  const inf = run(dirty, 2.5 * 1440, () => ({}), 5);
  assert.ok(inf.wounds.list[0].inf > 0.5, '不贴又脏会发炎');
  const iodine = run(inf, 1, (t, i) => ({ events: i === 0 ? [{ type: 'use', name: '碘伏棉签' }] : [] }));
  assert.ok(iodine.wounds.list[0].inf < inf.wounds.list[0].inf - 0.4, '碘伏清一下退一大截');
  const selfSaid = run(createState('fish', day0), 1, (t, i) => ({ events: i === 0 ? [{ type: 'use', name: '创可贴' }] : [] }));
  assert.equal(selfSaid.wounds.list.length, 1, '她自己贴创可贴，就是有个小口子');
  assert.equal(snapshot(selfSaid).systems.wounds.list[0].covered, true);
  ok(`体重：吃得多 ${fat.mass.deltaKg.toFixed(2)}、吃得少 ${thin.mass.deltaKg.toFixed(2)} 公斤；伤口：欠觉才出事、会好、贴了快、脏了发炎、碘伏有用`);
}

// 2026-11-18 越算越病：① 半夜被叫醒、一晚睡成两段（共约 7.75 小时）不该越欠越多；每晚只睡五小时还是要欠。
// ② 底子差的时候着凉，感冒也要在一周内好（后天那一层），不能一直烧着（两人 11-10 到 11-18 一直 38 度多）。
{
  const at = (a, b) => (t) => { const h = ((t + 8 * HOUR) % (24 * HOUR)) / HOUR; return (h >= a && h < b); };
  const nightOf = (asleep) => { const base = healthyDay(); return (t) => ({ ...base(t), asleep: asleep(t) }); };
  const split = run(createState('sister', bj('2026-11-05', 9)), 7 * 24 * 60, nightOf((t) => at(0.5, 4.5)(t) || at(4.75, 8.5)(t)), 5);
  assert.ok(split.sleep.debtH < 2, `睡成两段七天：欠 ${split.sleep.debtH.toFixed(2)} 小时`);
  const short = run(createState('sister', bj('2026-11-05', 9)), 7 * 24 * 60, nightOf(at(2, 7)), 5);
  assert.ok(short.sleep.debtH > 6, `每晚五小时七天：欠 ${short.sleep.debtH.toFixed(2)} 小时`);
  const out = { ...INDOOR, room: 'gallery', outdoors: true, tempC: 2, feelsC: -2, windLevel: 6 };
  const tired = healthyDay({ sleepH: 4, wakeH: 8, stress: 0.8 });
  let c = run(createState('fish', bj('2026-11-01', 9)), 4 * 24 * 60, tired, 10);
  c = run(c, 3 * 60, () => ({ env: out, levels: { stress: 0.8 } }), 2);
  let peak = 0;
  for (let h = 0; h < 7 * 24; h += 1) { c = run(c, 60, tired, 10); peak = Math.max(peak, c.imm.fever); }
  assert.ok(peak > 0.3, `照样会发起来：最高 +${peak}`);
  assert.ok(c.imm.infect < 0.01 && c.imm.fever < 0.05, `一周内好了：感染 ${c.imm.infect.toFixed(3)}，发烧 +${c.imm.fever}`);
  ok(`睡成两段七天欠 ${split.sleep.debtH.toFixed(1)} 小时、每晚五小时欠 ${short.sleep.debtH.toFixed(1)}；底子差着凉最高 +${peak} 度，一周内好了`);
}

// 2026-12-21 白珑：「五点零五欠五个钟头四十二分，后来又睡了十四分钟和四十五分钟，现在反倒欠八个半钟头」——小睡醒来欠的觉不该猛涨；
// 小睡只还睡的那截，醒着的那截留到夜里那一大觉一起算（跟不睡小睡比，第二天早上只差睡了的那截）
{
  const at = (a, b) => (t) => { const h = ((t + 8 * HOUR) % (24 * HOUR)) / HOUR; return h >= a && h < b; };
  const day = (naps) => (t) => ({ asleep: at(0, 6.75)(t) || naps.some(([a, b]) => at(a, b)(t)) || at(23.5, 24)(t) });
  const start = () => { const s = createState('sanmei', bj('2026-12-21', 6.75)); s.sleep.debtH = 5.7; return s; };
  const NAPS = [[16.75, 17.08], [17.12, 17.35], [17.6, 18.33]];
  const beforeNap = run(start(), 10.25 * 60, day(NAPS), 1);
  const afterNaps = run(JSON.parse(JSON.stringify(beforeNap)), 1.6 * 60, day(NAPS), 1);
  assert.ok(afterNaps.sleep.debtH < beforeNap.sleep.debtH, `小睡醒来欠的少了：${beforeNap.sleep.debtH.toFixed(2)} → ${afterNaps.sleep.debtH.toFixed(2)}`);
  assert.ok(Math.abs(afterNaps.sleep.lastSleptMin - 44) <= 1, `上一觉记的是最后那一觉的分钟数：${afterNaps.sleep.lastSleptMin}`);
  const withNaps = run(start(), 24 * 60, day(NAPS), 1);
  const noNaps = run(start(), 24 * 60, day([]), 1);
  const gap = noNaps.sleep.debtH - withNaps.sleep.debtH;
  assert.ok(gap > 0.6 && gap < 1.5, `第二天早上：小睡那截照样算还了：没小睡 ${noNaps.sleep.debtH.toFixed(2)} vs 有小睡 ${withNaps.sleep.debtH.toFixed(2)}`);
  ok(`小睡醒来欠觉 ${beforeNap.sleep.debtH.toFixed(1)} → ${afterNaps.sleep.debtH.toFixed(1)}（原来会跳到 8.8）；第二天早上有小睡 ${withNaps.sleep.debtH.toFixed(1)}、没小睡 ${noNaps.sleep.debtH.toFixed(1)}`);
}

console.log(`\n全部通过：${passed} 项`);
