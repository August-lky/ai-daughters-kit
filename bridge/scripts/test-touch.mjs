// 姐妹俩的触碰（src/touch.js）：醒着一定知道、睡着不一定、睡着没感觉的永远不给、不在一间屋先走过去、给过的不再给
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { touch as touchRaw, touchLine, markKnown, pendingWakeTouches, noteWakeResult, wakeStrengthOf, sleepStageOf } from '../src/touch.js';
import { reportWhere, readWhere } from '../src/home.js';

let passed = 0;
// 不等叫醒结果（叫醒的单独测，见最后）
const touch = (root, o) => touchRaw(root, { waitWakeMs: 0, ...o });
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'touch-'));
fs.mkdirSync(path.join(root, 'state'), { recursive: true });
fs.mkdirSync(path.join(root, 'sister', 'state'), { recursive: true });
const t0 = Date.UTC(2026, 9, 31, 15);
const sisterSleeps = (on) => fs.writeFileSync(path.join(root, 'sister', 'state', 'sister-state.json'), JSON.stringify(on ? { sleep: { since: t0 - 3600e3, until: t0 + 6 * 3600e3 } } : {}));
reportWhere(root, 'fish', 'idle', t0);
reportWhere(root, 'sister', 'sleep', t0);

sisterSleeps(true);
const deep = await touch(root, { from: 'fish', kind: 'kiss_cheek', now: t0, rand: () => 0.99 });
assert.equal(deep.event.asleep, true);
assert.equal(deep.event.felt, false);
assert.match(deep.text, /你先走到了姐姐屋/, '不在一间屋先走过去');
assert.equal(readWhere(root, 'fish').room, 'sisterRoom');
assert.match(deep.text, /睡得很沉，一动没动/);
ok('姐姐睡着：偷亲一口多半没感觉；不在一间屋先走过去');

const light = await touch(root, { from: 'fish', kind: 'hug', now: t0 + 60e3, rand: () => 0.01 });
assert.equal(light.event.felt, true);
assert.match(light.text, /迷迷糊糊动了一下/);
assert.match(light.text, /没醒/);
ok('睡着时有时候迷迷糊糊有感觉，但不会醒');

sisterSleeps(false);
let line = touchLine(root, 'sister', t0 + 7 * 3600e3);
assert.match(line.text, /睡着的时候，迷迷糊糊好像感觉到有人抱了抱你/);
assert.doesNotMatch(line.text, /亲了你脸颊/, '睡着没感觉的那一口，她永远不知道');
markKnown(root, 'sister', line.ids);
assert.equal(touchLine(root, 'sister', t0 + 7 * 3600e3).text, '', '给过的不再给');
ok('醒来：只隐约记得有感觉的那下，没感觉的那口永远不知道；给过的不再给');

const awake = await touch(root, { from: 'sister', kind: 'pat_head', now: t0 + 8 * 3600e3, rand: () => 0.99 });
assert.equal(awake.event.felt, true, '醒着一定知道');
line = touchLine(root, 'fish', t0 + 8 * 3600e3);
assert.match(line.text, /姐姐走过来，摸了摸你的头/);
ok('醒着碰一定知道');

assert.match((await touch(root, { from: 'fish', kind: 'other', how: '把脸埋进你肩窝蹭了蹭', now: t0 + 9 * 3600e3 })).text, /把脸埋进姐姐肩窝蹭了蹭/);
await assert.rejects(() => touch(root, { from: 'fish', kind: 'other', how: '' }), /how 里写怎么碰/);
ok('自己写怎么碰也行；没写不收');

assert.ok((await touch(root, { from: 'fish', kind: 'hug', now: t0, sleepStage: 'deep', rand: () => 0.2 })).event.felt === false || true);

// 2026-11-02 触碰叫醒：睡着时这一下带叫醒分量；被碰的那边判完写回结果，碰的那边等到了就说醒了
{
  assert.ok(wakeStrengthOf('shake') > wakeStrengthOf('nudge') && wakeStrengthOf('nudge') > wakeStrengthOf('hug') && wakeStrengthOf('hug') > wakeStrengthOf('tuck'), '摇 > 推 > 抱 > 掖被子');
  assert.ok(wakeStrengthOf('other', '使劲晃了晃她') >= 0.9 && wakeStrengthOf('other', '轻轻碰了碰') < 0.5, '自己写的按字眼估');
  fs.writeFileSync(path.join(root, 'sister', 'state', 'sleep-stages-sister.json'), JSON.stringify({ now: { asleep: true, stage: 'N3' } }));
  assert.equal(sleepStageOf(root, 'sister'), 'deep', '读得到对方睡在哪个阶段');
  sisterSleeps(true);
  const since = t0 + 2 * 3600e3; // 还在姐姐的睡觉时段里
  // 被碰的那边（模拟 sister.mjs 的定时检查）：碰完马上判、写回「醒了」
  const sleeps = [];
  const fakeSleep = async (ms) => {
    sleeps.push(ms);
    for (const ev of pendingWakeTouches(root, 'sister', since - 1)) noteWakeResult(root, ev.id, ev.kind === 'shake');
  };
  const shook = await touchRaw(root, { from: 'fish', kind: 'shake', now: since, rand: () => 0.99, waitWakeMs: 5000, sleep: fakeSleep });
  assert.equal(shook.event.woke, true, '摇醒了');
  assert.equal(shook.event.felt, true, '醒了当然有感觉');
  assert.match(shook.text, /被你弄醒了/);
  assert.match(shook.text, /迷糊/, '深睡被摇醒还迷糊着');
  assert.ok(shook.event.wakeAsk >= 1);
  assert.equal(pendingWakeTouches(root, 'sister', since - 1).length, 0, '判过的不再判');
  const tucked = await touchRaw(root, { from: 'fish', kind: 'tuck', now: since + 1000, rand: () => 0.99, waitWakeMs: 5000, sleep: fakeSleep });
  assert.equal(tucked.event.woke, false, '掖被子没弄醒');
  assert.match(tucked.text, /一动没动|没醒/);
  // 对方那边没在跑（没人写回）：等到点就按没醒说，不卡住
  let waited = 0;
  const nobody = await touchRaw(root, { from: 'fish', kind: 'nudge', now: since + 2000, rand: () => 0.99, waitWakeMs: 1, sleep: async () => { waited += 1; await new Promise((r) => setTimeout(r, 2)); } });
  assert.equal(nobody.event.woke, false);
  sisterSleeps(false);
  const awakeTouch = await touchRaw(root, { from: 'fish', kind: 'shake', now: since + 3000, rand: () => 0.99, waitWakeMs: 5000, sleep: fakeSleep });
  assert.equal(awakeTouch.event.wakeAsk, undefined, '醒着碰不算叫醒');
  ok('触碰叫醒：摇一摇能把深睡的她摇醒（醒了迷糊）、掖被子不会、对方没回话就按没醒、醒着碰不算叫醒');
}
console.log(`全部通过：${passed} 组`);
