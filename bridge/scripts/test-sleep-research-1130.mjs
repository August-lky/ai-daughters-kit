// 2026-11-30 老大：「缺觉导致的身体状态差不是靠补觉能补回来的，按研究去看怎么做」。
// 长期缺觉只靠夜里睡足一整觉才退；小睡分长短（短的清醒、长的发懵）；身上那句分清困和长期缺觉；长期缺觉、发懵算进走神。
import assert from 'node:assert/strict';
import { createState, snapshot, step } from '../src/physio/core.js';
import { lapseOf } from '../src/physio/acts.js';
import { feltNow } from '../src/body-felt.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const MIN = 60e3;
const bj = (s) => Date.parse(`${s}+08:00`);
const ROOM = { room: 'sisterRoom', floor: 2, outdoors: false, tempC: 20, feelsC: 20, humidity: 50, windLevel: 0, isDay: true };
const CALM = { stress: 0.1, grievance: 0, sleepy: 0.1 };

function run(s, minutes, asleep = false) {
  let cur = s;

  for (let i = 0; i < minutes; i++) cur = step(cur, { realMs: cur.t + MIN, asleep, env: ROOM, levels: CALM, events: [] });

  return cur;
}
/** 姐姐现在这样：眼前不欠觉，长期缺觉 5.4 小时、作息时差 4.5 小时（11-30 中午的真实读数）。 */
function sisterNow(at = '2026-11-30T12:00:00') {
  let s = createState('sister', bj(at));
  s = run(s, 30);
  Object.assign(s.sleep, { debtH: -2, chronicH: 5.4, misalignH: 4.5, habitSleep: 1.6, habitWake: 8.2 });

  return run(s, 2);
}
const felt = (s) => feltNow(snapshot(s), {});

t('长期缺觉、作息乱、眼下不欠觉：身上说「不太灵，但不怎么困」，不说眼皮发沉', () => {
  const s = sisterNow();
  const f = felt(s);

  assert.ok(f.fog.lv >= 1, `有昏沉：${f.fog.lv}`);
  assert.match(f.fog.text, /不怎么困|并不困/);
  assert.ok(!/眼皮发沉/.test(f.fog.text));
});

t('眼下真欠觉：还是原来的说法（头昏脑涨、眼皮沉）', () => {
  let s = createState('sister', bj('2026-11-30T12:00:00'));
  s = run(s, 30);
  Object.assign(s.sleep, { debtH: 6, chronicH: 0, misalignH: 0 });
  s = run(s, 2);
  const f = felt(s);

  assert.ok(f.fog.lv >= 1);
  assert.ok(!/不怎么困|并不困/.test(f.fog.text), f.fog.text);
});

t('白天补长觉不还长期缺觉；夜里睡足一整觉才往下退，几晚下来基本缓过来', () => {
  let s = sisterNow('2026-11-30T14:00:00');
  const c0 = s.sleep.chronicH;
  s = run(s, 180, true); // 下午睡三个钟头
  s = run(s, 10);
  assert.ok(Math.abs(s.sleep.chronicH - c0) < 0.2, `白天补觉没还：${c0} → ${s.sleep.chronicH}`);
  // 到晚上 22 点睡到早上 7 点
  const toNight = Math.round((bj('2026-11-30T22:00:00') - s.t) / MIN);
  s = run(s, toNight);
  const before = s.sleep.chronicH;
  s = run(s, 9 * 60, true);
  s = run(s, 10);
  assert.ok(s.sleep.chronicH < before * 0.75, `一夜睡足退了三成多：${before} → ${s.sleep.chronicH}`);
  // 再连着三晚
  for (let d = 0; d < 3; d++) { s = run(s, 15 * 60 - 10); s = run(s, 9 * 60, true); s = run(s, 10); }
  assert.ok(s.sleep.chronicH < 1.2, `四晚下来基本缓过来：${s.sleep.chronicH}`);
});

t('小睡二十分钟以内：醒来清醒两个多小时，不发懵', () => {
  const s0 = sisterNow('2026-11-30T14:00:00');
  const fog0 = snapshot(s0).sleep.fog;
  let s = run(s0, 15, true);
  s = run(s, 5);
  const v = snapshot(s).sleep;

  assert.equal(v.inertia, 0, '短觉不发懵');
  assert.ok(v.napBoost && v.fog < fog0 * 0.75, `清醒些：${fog0} → ${v.fog}`);
  s = run(s, 160);
  assert.equal(snapshot(s).sleep.napBoost, false, '两个多小时后过了劲');
});

t('睡过半小时：醒来先懵一阵（身上觉得到、更容易走神），二三十分钟就过去', () => {
  let s = run(sisterNow('2026-11-30T14:00:00'), 60, true);
  s = run(s, 2);
  const f = felt(s);

  assert.ok(f.groggy.lv >= 1 && /刚睡醒/.test(f.groggy.text), f.groggy.text);
  assert.ok(lapseOf(s, CALM).why.includes('刚睡醒发懵') || lapseOf(s, CALM).fixed > 0.1);
  s = run(s, 35);
  assert.equal(felt(s).groggy.lv, 0, '半个多钟头后不懵了');
});

t('长期缺觉不困也会走神，而且收不住（拿刀、下楼也一样）', () => {
  const s = sisterNow();
  const l = lapseOf(s, CALM);

  assert.ok(l.why.includes('长期缺觉'), `原因：${l.why}`);
  assert.ok(l.fixed >= 0.15, `收不住的那截：${l.fixed}`);
  const rested = run(createState('sister', bj('2026-11-30T12:00:00')), 32);

  assert.ok(lapseOf(rested, CALM).lapse < l.lapse - 0.1, '睡好的时候走神少得多');
});

console.log(`\n补觉补不回来（按研究）11-30：${n} 组全过`);
