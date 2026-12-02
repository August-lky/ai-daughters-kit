// 2026-11-21 老大：「做饭都是说自己去做然后调用工具就这么做好了……发面发多久、烤多久，真实的时间」「上厕所、洗澡、洗漱这些也是，吃东西也是」。
// 做菜按步骤走真时间、做好才摆上桌、该回灶台的时候自己回去；吃、刷牙、洗脸、上厕所回的是「在做、大概几点完」，做完了家里那行会说。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { goTo, settleWhere, homeLine } from '../src/home.js';
import { addItems, cook, eat, kitchenLook, eatMinutes } from '../src/kitchen.js';
import { brush, toilet, face } from '../src/bathroom.js';
import { planCook, minutesIn, scheduleCook } from '../src/cook-steps.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const tmp = () => { const r = fs.mkdtempSync(path.join(os.tmpdir(), 'realtime-'));

  fs.mkdirSync(path.join(r, 'state'), { recursive: true });
  fs.writeFileSync(path.join(r, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: 0, at: Date.now() }));

  return r; };
const MIN = 60e3;

{ // 拆步骤
  assert.equal(minutesIn('发面一个半小时'), 90);
  assert.equal(minutesIn('烤 25 分钟'), 25);
  assert.equal(minutesIn('腌二十分钟'), 20);
  assert.equal(minutesIn('炸到金黄'), null);
  const bread = planCook({ dish: '牛奶吐司' });

  assert.equal(bread.source, 'guess');
  assert.ok(bread.steps.some((s) => /发酵/.test(s.do) && s.wait), '吐司要发酵');
  assert.ok(bread.total >= 150, `吐司一共 ${bread.total} 分钟`);
  const mine = planCook({ dish: '面包', how: '和面揉 15 分钟，发面一个半小时，烤 25 分钟' });

  assert.equal(mine.source, 'how');
  assert.equal(mine.steps.find((s) => /发/.test(s.do)).min, 90, '她说的发面时间盖掉估的');
  assert.equal(mine.steps.find((s) => /烤/.test(s.do)).min, 25);
  const rush = planCook({ dish: '馒头', how: '发面 5 分钟' });

  assert.equal(rush.floored.length, 1, '发面 5 分钟太短，按最短算');
  assert.ok(rush.steps.find((s) => /发面/.test(s.do)).min >= 40);
  assert.ok(planCook({ dish: '番茄炒蛋' }).total <= 30, '炒个菜二十来分钟');
  assert.ok(planCook({ dish: '咕噜肉' }).steps.some((s) => /腌/.test(s.do) && s.wait));
  const sch = scheduleCook(planCook({ dish: '包子' }), 0);

  assert.ok(sch.blocks.length >= 2, '包子：和面一段、发好了回来调馅包包子一段');
  ok('拆步骤：按菜估、how 里写的盖掉估的、太短按最短、守着的连成段');
}

{ // 做面包：做好之前桌上没有、吃不上；发好了自己回灶台；到点出炉，家里那行说
  const root = tmp(), t0 = Date.now();

  try {
    goTo(root, 'sister', 'kitchen', { why: '进厨房', now: t0 - 3600e3 });
    addItems(root, 'sister', [{ name: '高筋面粉', qty: 500, unit: '克' }, { name: '酵母', qty: 10, unit: '克' }], { now: t0 - 3000e3 });
    const r = cook(root, 'sister', { dish: '面包', uses: [{ name: '高筋面粉', qty: 300, unit: '克' }, { name: '酵母', qty: 3, unit: '克' }] }, { now: t0 });

    assert.doesNotMatch(r.text, /做好了，摆在长桌上/);
    assert.match(r.text, /步骤：.*发酵/);
    assert.match(r.text, /大概 \d\d:\d\d 做好/);
    assert.match(r.text, /到点要回灶台/);
    assert.match(kitchenLook(root, 'sister', t0 + MIN), /灶上在做的：你做的面包：在和面揉面/);
    const early = eat(root, 'sister', { name: '面包' }, { now: t0 + 30 * MIN });

    assert.equal(early.ate, null); assert.match(early.text, /还没摆上桌/);
    // 一次发酵的时候去客厅待着，发好了自己回灶台
    goTo(root, 'sister', 'living', { why: '去客厅看书', now: t0 + 25 * MIN });
    const w = settleWhere(root, 'sister', t0 + 82 * MIN);

    assert.equal(w.room, 'kitchen', '发好了回灶台'); assert.match(String(w.busy?.what || ''), /整形/);
    assert.match(homeLine(root, 'sister', t0 + 82 * MIN).text, /灶上：你做的面包/);
    const done = homeLine(root, 'sister', t0 + 200 * MIN).text;

    assert.match(done, /你做的面包 \d\d:\d\d 做好了，摆在长桌上/);
    const e = eat(root, 'sister', { name: '面包' }, { now: t0 + 200 * MIN });

    assert.equal(e.ate, '面包'); assert.match(e.text, /开始吃.*大概 \d\d:\d\d 吃完/);
    ok('面包：做好之前吃不上、发好了自己回灶台、到点出炉家里那行会说、吃要时间');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

{ // 刷牙、洗脸、上厕所：在做，不是「好了」；做完了家里那行会说
  const root = tmp(), t0 = Date.now();

  try {
    goTo(root, 'fish', 'wc', { why: '下楼', now: t0 - 3600e3 });
    const b = brush(root, 'fish', { now: t0 });

    if (b.ok) { assert.doesNotMatch(b.text, /刷好了/); assert.match(b.text, /大概 \d\d:\d\d 刷完/); }
    const tl = toilet(root, 'fish', { now: t0 + 10 * MIN });

    assert.doesNotMatch(tl.text, /^好了/); assert.match(tl.text, /上完/);
    const fc = face(root, 'fish', { skincare: true }, { now: t0 + 20 * MIN });

    assert.match(fc.text, /洗完/);
    assert.match(homeLine(root, 'fish', t0 + 21 * MIN).text, /手上在洗脸/);
    assert.match(homeLine(root, 'fish', t0 + 40 * MIN).text, /洗脸完事了/);
    ok('刷牙、上厕所、洗脸：回的是在做、大概几点完；做完了家里那行说一声');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

{ // 吃多久
  assert.ok(eatMinutes('巧克力') <= 5);
  assert.ok(eatMinutes('咕噜肉', { dish: true, together: true }) >= 20);
  assert.ok(eatMinutes('牛肉面') >= 12);
  ok('吃什么、吃多少、跟谁一起，花的时间不一样');
}

console.log(`\n${passed} 组通过`);
