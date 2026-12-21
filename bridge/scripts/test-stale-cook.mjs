// 2026-12-17 白珑：姜茶早好了、喝了，她还「在煮」到 19:33，后头吃饭洗碗排了一串。
// 排着的做菜那一步轮到时已经过点就不做、过了一半只占剩下的；排进去那件的开始时间要算上前头排着的。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { goTo, settleWhere, addWhereTimer, staleCookStep } from '../src/home.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const M = 60e3;
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'stale-cook-'));
const whereOf = (root, who) => JSON.parse(fs.readFileSync(path.join(root, '共享', '家', `在哪-${who}.json`), 'utf8'));

{ // 判断本身
  const cook = (at, busy, extra = {}) => ({ room: 'kitchen', at, opts: { busy, cookId: 'c1', tag: { kind: 'cook', cookId: 'c1' } }, ...extra });

  assert.equal(staleCookStep(cook(0, 43), 0), null, '准点不动');
  assert.equal(staleCookStep(cook(0, 43), 50 * M), 'skip', '该完的点过了');
  assert.equal(staleCookStep(cook(0, 43), 42 * M + 30e3), 'skip', '剩不到一分钟也不做');
  assert.equal(staleCookStep(cook(0, 43), 13 * M), 30, '过了 13 分钟只占剩下的 30');
  assert.equal(staleCookStep(cook(0, 43, { startAt: 20 * M }), 30 * M), 33, '有排定的开始点按它算');
  assert.equal(staleCookStep({ room: 'kitchen', at: 0, opts: { busy: 20, busyWhat: '吃饭' } }, 90 * M), null, '吃饭不管');
  ok('做菜那一步：过点不做、过半只算剩下的；别的事不管');
}

for (const who of ['sanmei', 'sister']) { // 照白珑那回：手上的事拖着，回灶台熬姜茶那一步排在后头，轮到时姜茶早好了
  const root = tmp(), t0 = Date.parse('2026-12-17T09:30:00Z');

  try {
    goTo(root, who, 'kitchen', { why: '在灶台边做土豆', now: t0 - 5 * M });
    goTo(root, who, 'here', { why: '切土豆丝', busy: 80, busyWhat: '备料', now: t0 }); // 手上一件到 10:50
    addWhereTimer(root, who, { at: t0 + 5 * M, room: 'kitchen', opts: { minutes: 48, why: '回灶台边熬姜茶', busy: 43, busyWhat: '煮沸后转小火慢', cookId: 'tea', tag: { kind: 'cook', cookId: 'tea', dish: '刮皮姜茶' } } });
    goTo(root, who, 'kitchen', { why: '在长桌边吃土豆丝', busy: 20, busyWhat: '吃饭', auto: true, now: t0 + 29 * M });

    const w = settleWhere(root, who, t0 + 81 * M); // 10:51：备料完了

    assert.equal(w.busy?.busyWhat ?? w.busy?.what, '吃饭', `轮到的是吃饭，不是早过点的熬姜茶：${JSON.stringify(w.busy)}`);
    assert.ok(!(w.queue || []).some((s) => s.opts?.cookId === 'tea'), '熬姜茶那步不再排着');
    ok(`${who}：熬姜茶那一步轮到时早过点了，直接跳过，接着吃饭`);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

{ // 排进去那件真正开始的点：算上前头排着的
  const root = tmp(), t0 = Date.parse('2026-12-17T09:30:00Z');

  try {
    goTo(root, 'sanmei', 'kitchen', { why: '进厨房', now: t0 - 5 * M });
    goTo(root, 'sanmei', 'here', { why: '洗菜', busy: 10, busyWhat: '洗菜', now: t0 });
    const a = goTo(root, 'sanmei', 'kitchen', { why: '吃饼', busy: 20, busyWhat: '吃饭', auto: true, now: t0 + M });
    const b = goTo(root, 'sanmei', 'kitchen', { why: '洗碗', busy: 15, busyWhat: '洗碗', auto: true, now: t0 + 2 * M });

    assert.ok(a.queued && b.queued);
    assert.equal(a.startAt, t0 + 10 * M, '第一件排在洗菜完');
    assert.equal(b.startAt, t0 + 30 * M, '第二件排在洗菜 + 吃饼以后');
    assert.equal(whereOf(root, 'sanmei').queue[1].startAt, t0 + 30 * M);
    ok('排进去的开始时间算上前头排着的');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

console.log(`做菜那一步过点：${passed} 组全过`);
