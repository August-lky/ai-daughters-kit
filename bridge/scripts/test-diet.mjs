// 2026-11-27 吃得怎么样：纤维少好几天 → 肚子胀；蔬果蛋白跟不上 → 乏、免疫底子往下；饭点乱饿过头 → 胃不舒服；吃好几天慢慢回来。
// 另外：缺觉让心里那几样更毛躁，按身体核心的睡眠债（含长期缺觉）算。
import assert from 'node:assert/strict';
import { createState, step, snapshot } from '../src/physio/core.js';
import { dishKind, perDay } from '../src/physio/diet.js';
import { feltNow } from '../src/body-felt.js';
import { createLv2State, stepLv2 } from '../src/hormones-lv2.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const MIN = 60e3;
const day0 = Date.parse('2026-11-20T07:00:00+08:00');

function run(s, minutes, plan = () => ({}), every = 5) {
  let cur = s;
  for (let i = 0; i < minutes; i += every) {
    const p = plan(cur.t, i) || {};
    cur = step(cur, { realMs: cur.t + every * MIN, asleep: Boolean(p.asleep), env: p.env || {}, events: p.events || [], levels: p.levels });
  }
  return cur;
}
// 一天三顿，按点吃，夜里 23 点到 7 点睡
const days = (s, nDays, menu) => run(s, nDays * 1440, (t, i) => {
  const m = i % 1440;
  const asleep = m >= 16 * 60;
  const meal = [60, 330, 660].indexOf(m);
  return { asleep, events: meal >= 0 ? [{ type: 'eat', what: menu[meal % menu.length] }] : [] };
}, 5);

t('认菜：青菜、番茄是蔬菜，菠萝是水果，草莓酱夹心蛋糕是甜点不是水果', () => {
  assert.deepEqual(dishKind('清炒青菜'), { produce: 1, sweet: 0 });
  assert.deepEqual(dishKind('番茄炒蛋'), { produce: 1, sweet: 0 });
  assert.deepEqual(dishKind('切好的菠萝块'), { produce: 1, sweet: 0 });
  assert.deepEqual(dishKind('草莓酱夹心小蛋糕'), { produce: 0, sweet: 1 });
});

t('这一周那样吃（蛋、白饭、面、蛋糕）：五天后营养跟不上、人发乏、免疫底子比吃得好的低；纤维少好几天没上大号肚子胀', () => {
  const poor = days(createState('fish', day0), 6, ['白粥配水煮蛋', '白米饭', '草莓酱夹心小蛋糕']);
  const good = days(createState('fish', day0), 6, ['燕麦粥配苹果', '青菜炒肉配米饭', '番茄炖牛腩配西兰花']);
  const P = snapshot(poor).systems.diet, G = snapshot(good).systems.diet;
  assert.ok(P.nutri > 0.6 && G.nutri < 0.3, `营养：差 ${P.nutri}，好 ${G.nutri}`);
  assert.ok(poor.imm.reserve < good.imm.reserve, `免疫底子：差 ${poor.imm.reserve}，好 ${good.imm.reserve}`);
  assert.ok(P.perDay.produce < 1 && G.perDay.produce > 2, JSON.stringify([P.perDay, G.perDay]));
  const awake = run(poor, 60, () => ({}), 5);
  const f = feltNow(snapshot(awake), {});
  assert.ok(f.malaise.lv >= 1, `发乏：${snapshot(awake).systems.diet.malaise}`);
  if (P.sinceBowelH > 30) assert.ok(P.constipation > 0, '纤维少又好几天没上大号：肚子胀');
});

t('饭点乱：好几天醒着饿过头，再饿着时胃里不舒服；按时吃的不会', () => {
  const skip = run(createState('fish', day0), 4 * 1440, (t, i) => {
    const m = i % 1440;
    return { asleep: m >= 16 * 60, events: m === 600 ? [{ type: 'eat', what: '炒饭' }] : [] }; // 一天就一顿
  }, 5);
  const hungry = run(skip, 8 * 60, () => ({}), 5);
  assert.ok(snapshot(hungry).systems.diet.gastric > 0.4, `胃：${snapshot(hungry).systems.diet.gastric}`);
  const regular = days(createState('fish', day0), 4, ['炒饭', '青菜面', '米饭配番茄炒蛋']);
  assert.equal(snapshot(regular).systems.diet.gastric, 0);
});

t('吃好几天慢慢回来，不是一顿就好', () => {
  const poor = days(createState('fish', day0), 5, ['白粥配水煮蛋', '白米饭', '清汤挂面']);
  const oneGood = days(poor, 1, ['青菜炒肉配米饭', '番茄炖牛腩配西兰花', '苹果']);
  const fourGood = days(oneGood, 4, ['青菜炒肉配米饭', '番茄炖牛腩配西兰花', '苹果']);
  const a = snapshot(poor).systems.diet.nutri, b = snapshot(oneGood).systems.diet.nutri, c = snapshot(fourGood).systems.diet.nutri;
  assert.ok(b < a && b > c && c < 0.35, `${a} → ${b} → ${c}`);
});

t('心里那几样：缺觉的分量跟身体核心同步（身体欠 13 小时，lv2 自己那份只有 2 小时时按身体的算）', () => {
  const now = Date.now();
  let st = createLv2State({ now, persona: 'sister' });
  st.sleep.debtH = 2;
  const before = stepLv2(st, { now: now + 1000, events: [{ type: 'cold', strength: 0.8, from: 'owner', at: now + 1000 }] }).state;
  st = stepLv2(st, { now: now + 500, events: [{ type: 'body_sleep', debtH: 13, chronicH: 6, at: now + 500 }] }).state;
  assert.equal(st.sleep.body.debtH, 13);
  const after = stepLv2(st, { now: now + 1000, events: [{ type: 'cold', strength: 0.8, from: 'owner', at: now + 1000 }] }).state;
  const amp = (s) => Math.max(...s.records.filter((r) => r.var === 'grievance').map((r) => Math.abs(r.amp || 0)), 0);
  assert.ok(amp(after) > amp(before), `同样被冷落，缺觉多的委屈更重：${amp(before)} → ${amp(after)}`);
});

console.log(`吃得怎么样、缺觉同步：${n} 组全过`);
