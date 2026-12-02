// 2026-11-30 老大：「给家里厨房升级一下现代化智能厨房，油烟机，洗碗机什么的那些都要用上」。
// 洗碗机（wash how=洗碗机/快洗）、厨余处理器（discard how=倒进处理器）、油烟机跟灶联动（快照 hood、身上油烟少）、冰箱屏幕（look）。
// 全在临时目录里跑，假的 now，不碰活的 共享/家/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { addItems, cook, eat, wash, discard, kitchenLook, kitchenSnapshot, kitchenAction, hoodOf, DISHWASHER_MIN, KITCHEN_TOOL } from '../src/kitchen.js';
import { HOOD_SMOKE } from '../src/physio/acts.js';
import { HOUSE } from '../src/home.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const bj = (s) => Date.parse(`${s}+08:00`);
const MIN = 60e3;
const T0 = bj('2026-11-30T12:00:00');
const O = (now) => ({ now, skewMs: 0 });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'smartk-'));
const kfile = path.join(root, '共享', '家', '厨房.json');
const readK = () => JSON.parse(fs.readFileSync(kfile, 'utf8'));
const trashFile = path.join(root, '共享', '家', '垃圾.json');
const trashCount = () => { try { const t = JSON.parse(fs.readFileSync(trashFile, 'utf8')); return JSON.stringify(t).length; } catch { return 0; } };

addItems(root, 'owner', [{ name: '青菜', qty: 1000, unit: '克' }, { name: '鸡蛋', qty: 10, unit: '个' }, { name: '排骨', qty: 500, unit: '克' }], O(T0 - 60 * MIN));

// ── 洗碗机 ──
{
  const k = readK();
  k.sink = Array.from({ length: 6 }, (_, i) => ({ what: `一副碗筷（第${i + 1}回）`, by: i % 2 ? 'fish' : 'sister', at: T0 - MIN }));
  fs.writeFileSync(kfile, JSON.stringify(k));
  const r = wash(root, 'fish', O(T0), '用洗碗机');
  assert.match(r.text, /码进洗碗机/);
  assert.match(r.text, /标准洗/);
  assert.equal(readK().sink.length, 0, '碗从水槽进了洗碗机');
  const dw = readK().dishwasher;
  assert.equal(dw.state, 'running');
  assert.ok(Math.abs(dw.until - dw.start - DISHWASHER_MIN.standard * MIN) < 1000);
  // 洗着的时候碗还用不了（6 副都在洗碗机里）
  cook(root, 'sister', { dish: '番茄蛋汤', uses: [{ name: '鸡蛋', qty: 2, unit: '个' }] }, { ...O(T0 + MIN), instant: true });
  const blocked = eat(root, 'sister', { name: '番茄蛋汤' }, O(T0 + 2 * MIN));
  assert.match(blocked.text, /碗/, `洗碗机里的碗还用不了：${blocked.text}`);
  assert.match(wash(root, 'sister', O(T0 + 3 * MIN), '洗碗机').text, /洗碗机还在洗/);
  assert.match(kitchenLook(root, 'fish', T0 + 5 * MIN, O(T0 + 5 * MIN)), /洗碗机在洗/);
  // 到点洗好，碗能用了
  const snapRun = kitchenSnapshot(root, T0 + 10 * MIN, O(T0 + 10 * MIN));
  assert.equal(snapRun.dishwasher.state, 'running');
  const later = T0 + 80 * MIN;
  const snapDone = kitchenSnapshot(root, later, O(later));
  assert.equal(snapDone.dishwasher.state, 'done');
  const ate = eat(root, 'sister', { name: '番茄蛋汤' }, O(later + MIN));
  assert.ok(!/碗柜里干净的碗都用完了/.test(ate.text), `洗好了碗能用：${ate.text}`);
  ok('洗碗机：码进去走开，标准洗一个钟头；洗着的时候碗用不了、不能再放一批；洗好了碗直接能用；快照里有 running / done');
}

// ── 快洗 + 手洗照旧 ──
{
  const t = T0 + 200 * MIN;
  const k = readK();
  k.sink = [{ what: '一副碗筷', by: 'fish', at: t - MIN }];
  fs.writeFileSync(kfile, JSON.stringify(k));
  wash(root, 'fish', O(t), '快洗');
  const dw = readK().dishwasher;
  assert.equal(dw.mode, 'quick');
  assert.ok(Math.abs(dw.until - dw.start - DISHWASHER_MIN.quick * MIN) < 1000);
  const k2 = readK();
  k2.sink = [{ what: '一副碗筷', by: 'sister', at: t }];
  fs.writeFileSync(kfile, JSON.stringify(k2));
  assert.match(kitchenAction(root, 'sister', { action: 'wash' }, O(t + MIN)), /开始洗碗/);
  ok('快洗半个多钟头；不写 how 还是手洗');
}

// ── 厨余处理器 ──
{
  const t = T0 + 400 * MIN;
  cook(root, 'fish', { dish: '番茄炒蛋', uses: [{ name: '鸡蛋', qty: 2, unit: '个' }] }, { ...O(t), instant: true });
  cook(root, 'fish', { dish: '红烧排骨', uses: [{ name: '排骨', qty: 300, unit: '克' }] }, { ...O(t), instant: true });
  const before = trashCount();
  const r = discard(root, 'fish', { name: '番茄炒蛋', how: '倒进处理器' }, O(t + MIN));
  assert.match(r.text, /厨余处理器|处理器/);
  assert.match(r.text, /不进垃圾桶/);
  assert.equal(trashCount(), before, '没进垃圾桶');
  const r2 = discard(root, 'fish', { name: '青菜', qty: 100, unit: '克', how: '倒进处理器' }, O(t + 2 * MIN));
  assert.match(r2.text, /冲走/);
  addItems(root, 'owner', [{ name: '蛋壳', qty: 2, unit: '个', kind: '其他' }], O(t + 3 * MIN));
  const r3 = discard(root, 'fish', { name: '蛋壳', how: '倒进处理器' }, O(t + 4 * MIN));
  assert.match(r3.text, /进了厨房的垃圾桶/);
  assert.ok(trashCount() > before, '壳照旧进垃圾桶');
  assert.match(discard(root, 'fish', { name: '红烧排骨', how: '倒进处理器' }, O(t + 4.5 * MIN)).text, /处理器打不了/, '带骨头的进桶');
  const r4 = discard(root, 'fish', { name: '鸡蛋', qty: 1, unit: '个' }, O(t + 5 * MIN));
  assert.match(r4.text, /进了厨房的垃圾桶/, '不写 how 照旧进桶');
  ok('厨余处理器：剩菜、菜叶冲走不进桶；壳、带骨头的进桶；不写 how 照旧进桶');
}

// ── 油烟机跟灶联动 ──
{
  const t = T0 + 600 * MIN;
  const k = readK();
  assert.equal(hoodOf(k, t).on, false, '没开火是收着的');
  cook(root, 'sister', { dish: '炒青菜', uses: [{ name: '青菜', qty: 200, unit: '克' }], how: '洗菜切段 3 分钟，下锅炒 5 分钟' }, O(t));
  const mid = t + 5 * MIN;
  assert.equal(kitchenSnapshot(root, mid, O(mid)).hood.on, true, '开着火升起来');
  assert.match(kitchenLook(root, 'fish', mid, O(mid)), /油烟机升着在抽/);
  const c = readK().cooking.at(-1);
  const after = Number(c.readyAt) + 3 * MIN;
  assert.equal(kitchenSnapshot(root, after, O(after)).hood.on, true, '做完再抽一会儿');
  const gone = Number(c.readyAt) + 10 * MIN;
  assert.equal(kitchenSnapshot(root, gone, O(gone)).hood.on, false, '过五分钟落回去');
  assert.ok(HOOD_SMOKE > 0 && HOOD_SMOKE < 0.5, '身上油烟少一大半');
  ok('油烟机：开火升起来抽，做完再抽五分钟落回去；身上沾的油烟只剩四分之一');
}

// ── 冰箱屏幕 + 说明 ──
{
  const t = T0 + 900 * MIN;
  const look = kitchenLook(root, 'fish', t, O(t));
  assert.match(look, /冰箱门上的屏幕：冰箱里 \d+ 样东西/);
  assert.match(KITCHEN_TOOL.description, /洗碗机/);
  assert.match(KITCHEN_TOOL.description, /倒进处理器/);
  assert.ok(HOUSE.rooms.kitchen.items.some((x) => /升降式油烟机/.test(x)));
  assert.ok(HOUSE.rooms.kitchen.items.some((x) => /洗碗机/.test(x)));
  ok('冰箱门上的屏幕在 look 里；工具说明和厨房描述写上了新家电');
}

console.log(`\n智能厨房 11-30：${passed} 组全过`);
