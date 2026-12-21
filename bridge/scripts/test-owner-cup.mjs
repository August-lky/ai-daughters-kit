// 给老爹留的那杯茶（2026-12-06：她俩泡完才说「老爹那杯盖上罩子」，那壶没写他，他回家看不到）。
// 只用临时目录。用法：node scripts/test-owner-cup.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.BJ_TIME_SKEW_MS = '0';
const { tea, kitchenSnapshot, KITCHEN_TOOL } = await import('../src/kitchen.js');
const { ownerAct } = await import('../src/owner-home.js');

let n = 0;
const ok = (name) => { n += 1; console.log('✅', name); };
const T0 = Date.parse('2026-12-06T00:29:00Z');

function mk() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-cup-'));
  const dir = path.join(root, '共享', '家');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '厨房.json'), JSON.stringify({ seededAt: T0 - 864e5, teas: [], wants: {}, sink: [], cooking: [], dishwasher: null, dishes: [],
    items: [{ id: 'q', name: '祁门红茶', kind: '茶叶', qty: 200, unit: '克', place: 'teaCabinet', addedAt: T0 - 864e5, addedBy: 'owner', shelfLifeDays: 0, note: '' }] }));
  return root;
}
const k = (root) => JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '厨房.json'), 'utf8'));
const snapOf = (root, now) => (typeof kitchenSnapshot === 'function' ? kitchenSnapshot(root, now) : null);

{
  const root = mk();
  tea(root, 'fish', { tea: '祁门红茶', with: ['sister'], note: '起北风了' }, { now: T0 });
  assert.equal(k(root).teas.length, 1);
  const r = tea(root, 'sister', { with: ['owner'] }, { now: T0 + 3 * 60e3 });
  assert.match(r.text, /给老大倒了一杯/);
  assert.equal(k(root).teas.length, 1, '不另泡一壶');
  assert.equal(k(root).teas[0].ownerCup, 'left');
  const s = snapOf(root, T0 + 5 * 60e3);
  if (s) assert.ok(s.ownerTea, '控制台看得到留给他的那杯');
  ok('泡完再 tea 只写 with=owner：从那壶倒一杯留给老爹，不另泡');
}

{
  const root = mk();
  tea(root, 'fish', { tea: '祁门红茶', with: ['sister'] }, { now: T0 });
  tea(root, 'sister', { with: ['owner'] }, { now: T0 + 60e3 });
  const r = await ownerAct(root, { action: 'eat', what: '茶' }, { now: T0 + 30 * 60e3 });
  assert.match(String(r.text), /留给你的那杯/);
  assert.equal(k(root).teas[0].ownerCup, 'drunk');
  ok('老爹能把那杯喝掉');
}

{
  const root = mk();
  const r = tea(root, 'sister', { with: ['owner'] }, { now: T0 });
  assert.equal(k(root).teas.length, 1, '没有最近那壶就照常泡一回（请老大来喝）');
  assert.ok(r.tea);
  tea(root, 'fish', { tea: '祁门红茶', with: ['owner'] }, { now: T0 + 5 * 3600e3 });
  assert.equal(k(root).teas.length, 2, '写了 tea 就是另泡一壶');
  ok('不是「泡完留一杯」的照旧泡');
}

assert.match(KITCHEN_TOOL.description, /只写 with=owner/);
ok('工具说明写了怎么留一杯');
console.log(`全部通过（${n} 组）`);
