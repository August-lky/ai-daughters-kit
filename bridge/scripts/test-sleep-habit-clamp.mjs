// 2026-12-16 妹妹总在半夜、凌晨醒的修复：
//   1. 学来的作息不许离本来作息超过 habitMaxDriftH（已经学偏的也当场拉回）
//   2. 习惯的夜里不算「睡够了自然醒」（憋醒、睡不舒服不受影响）
// 只用临时目录，不碰 state/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createState, step, snapshot } from '../src/physio/core.js';
import { PEOPLE, COMMON as C } from '../src/physio/params.js';
import { physioWake } from '../src/body-felt.js';

const bjMs = (s) => Date.parse(`${s}+08:00`);

// 1. 学偏的作息被拉回
for (const who of ['fish', 'sister']) {
  const P = PEOPLE[who];
  let s = createState(who, bjMs('2026-12-16T12:00:00'));
  s.sleep.habitWake = 4.1;
  s.sleep.habitSleep = 1.07;
  s = step(s, { realMs: bjMs('2026-12-16T12:01:00') });
  const dW = Math.abs(((s.sleep.habitWake - P.habitWake + 36) % 24) - 12);
  const dS = Math.abs(((s.sleep.habitSleep - P.habitSleep + 36) % 24) - 12);
  assert.ok(dW <= C.habitMaxDriftH + 1e-6, `${who} 醒的作息拉回 ${s.sleep.habitWake}（本来 ${P.habitWake}）`);
  assert.ok(dS <= C.habitMaxDriftH + 1e-6, `${who} 睡的作息拉回 ${s.sleep.habitSleep}（本来 ${P.habitSleep}）`);
}
console.log('✅ 学偏的作息拉回本来作息前后', C.habitMaxDriftH, '小时以内');

// 2. 习惯的夜里不算睡够
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sleepfix-'));
const stateDir = path.join(dir, 'state');
fs.mkdirSync(stateDir, { recursive: true });
function wakeAt(bj, { sleepy = 0, melatonin = 0.05, bladder = 0 } = {}) {
  let s = createState('fish', bjMs(bj) - 60e3);
  s = step(s, { realMs: bjMs(bj), asleep: true });
  const n = snapshot(s);
  n.systems.endocrine.pineal.sleepy = sleepy;
  n.hormones.melatonin = melatonin;
  n.water.bladder = bladder;
  const file = path.join(stateDir, 'physio-fish.json');
  fs.writeFileSync(file, JSON.stringify({ v: 1, who: 'fish', at: bjMs(bj), now: n, lastTickAt: bjMs(bj) }));
  fs.utimesSync(file, bjMs(bj) / 1000, bjMs(bj) / 1000); // 读的时候按修改时间判断新不新鲜
  const realNow = Date.now;
  Date.now = () => bjMs(bj);
  try { return physioWake(stateDir, 'fish'); } finally { Date.now = realNow; }
}
for (const t of ['2026-12-16T23:14:00', '2026-12-17T00:15:00', '2026-12-17T04:10:00', '2026-12-17T05:11:00']) {
  const w = wakeAt(t);
  assert.ok(w, `${t} 读到了临时身体文件`);
  assert.equal(w.rested, false, `${t} 在习惯的夜里，不该算睡够`);
}
const morning = wakeAt('2026-12-17T08:40:00');
assert.ok(morning, '早上读到了');
assert.equal(morning.rested, true, '早上 8:40 困劲退了，该算睡够');
const pee = wakeAt('2026-12-17T03:00:00', { bladder: 900 });
assert.ok(pee, '憋醒那组读到了');
assert.equal(pee.bladder, true, '夜里憋了照样憋醒');
console.log('✅ 夜里不算睡够、早上算、憋醒照旧');
fs.rmSync(dir, { recursive: true, force: true });
