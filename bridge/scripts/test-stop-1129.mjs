// 2026-11-29 老大：「开了一口锅就不能关了」「一旦开工就不能停了，当然要能让她们从半路停下来」。
// 关火（kitchen stop）、撂下手上的事（home stop：清排队、手上的放下、洗碗下午茶按做了多少收尾）。
// 全在临时目录里跑，假的 now，不碰活的 共享/家/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cook, stopCooking, addItems, kitchenAction, wash, tea, KITCHEN_TOOL } from '../src/kitchen.js';
import { stopText, goTo, CUT_SHORT, HOME_TOOL } from '../src/home.js';
import { setHolding, holdingOf } from '../src/trash.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const bj = (s) => Date.parse(`${s}+08:00`);
const MIN = 60e3;
const T0 = bj('2026-11-29T07:00:00');
const O = (now) => ({ now, skewMs: 0 });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'stop-'));
const kfile = path.join(root, '共享', '家', '厨房.json');
const readK = () => JSON.parse(fs.readFileSync(kfile, 'utf8'));
const rawWhere = (who) => { try { return JSON.parse(fs.readFileSync(path.join(root, '共享', '家', `在哪-${who}.json`), 'utf8')); } catch { return {}; } }; // readWhere 按真钟点结算，假时间里直接读文件

const sum = (n) => readK().items.filter((it) => it.name === n).reduce((s, it) => s + it.qty, 0);

addItems(root, 'owner', [{ name: '面条', qty: 1000, unit: '克' }, { name: '青菜', qty: 2000, unit: '克' }, { name: '鸡蛋', qty: 10, unit: '个' }, { name: '盐', qty: 500, unit: '克' }], O(T0 - 60 * MIN));

// ── 两人各开一锅，关一锅：还在备料，料放回去，回灶台的定时撤掉，另一锅不动 ──
{
  cook(root, 'sister', { dish: '青菜卧蛋面', uses: [{ name: '面条', qty: 300, unit: '克' }, { name: '青菜', qty: 600, unit: '克' }, { name: '鸡蛋', qty: 3, unit: '个' }, { name: '盐', qty: 2, unit: '克' }], how: '洗菜切菜备料 15 分钟，煮 20 分钟' }, O(T0));
  cook(root, 'fish', { dish: '青菜面', uses: [{ name: '青菜', qty: 500, unit: '克' }, { name: '盐', qty: 3, unit: '克' }], how: '备料 10 分钟，煮汤 20 分钟，下青菜 8 分钟' }, O(T0 + 0.5 * MIN));
  assert.equal(readK().cooking.length, 2, '灶上两口锅');
  const timersBefore = (rawWhere('fish')?.timers || []).length;

  const r = stopCooking(root, 'fish', {}, O(T0 + 4 * MIN));
  assert.match(r.text, /关了火/);
  assert.match(r.text, /还没下锅，料放回去了/);
  assert.equal(readK().cooking.length, 1, '只关了自己那锅');
  assert.equal(readK().cooking[0].dish.name, '青菜卧蛋面');
  assert.ok(sum('切好的青菜') >= 500, '切过的青菜放回案台');
  assert.equal(readK().items.find((it) => it.name === '切好的青菜').place, 'counter');
  const w = rawWhere('fish');
  assert.ok((w.timers || []).length === 0 && timersBefore >= 0, '回灶台的定时撤了');
  assert.ok(!w.busy || Number(w.busy.until) <= T0 + 4 * MIN, '手上空了');
  ok('两口锅关自己那口：还在备料，切好的料放回案台，回灶台的定时撤了，姐姐那锅照旧');
}

// ── 关对方那锅：已经下锅，留一份「没做完的…」，接着做是几分钟回锅 ──
{
  const r = stopCooking(root, 'fish', { name: '青菜卧蛋面' }, O(T0 + 25 * MIN));
  assert.match(r.text, /姐姐的青菜卧蛋面关了火/);
  assert.match(r.text, /没做完的青菜卧蛋面放在案台上/);
  const half = readK().dishes.find((d) => d.name === '没做完的青菜卧蛋面');
  assert.ok(half && half.half && half.place === 'counter');
  assert.equal(readK().cooking.length, 0);
  assert.ok(readK().sink.some((s) => /锅和铲/.test(s.what)), '锅铲进水槽');
  const sw = rawWhere('sister');
  assert.ok(!sw.busy || Number(sw.busy.until) <= T0 + 25 * MIN, '姐姐手上也空了');
  // 接着做：几分钟回锅，名字回到原来那道
  const again = cook(root, 'sister', { dish: '接着做青菜卧蛋面', uses: [{ name: '没做完的青菜卧蛋面', qty: 1 }] }, O(T0 + 30 * MIN));
  const c = readK().cooking.at(-1);
  assert.equal(c.dish.name, '青菜卧蛋面');
  assert.ok((c.readyAt - c.startAt) <= 25 * MIN, `接着做不从头来（${Math.round((c.readyAt - c.startAt) / MIN)} 分钟）`);
  assert.ok(again.text);
  ok('关对方那锅：下了锅的留「没做完的…」在案台，锅铲进水槽，对方手上空了；接着做是回锅，几分钟');
  stopCooking(root, 'sister', {}, O(T0 + 31 * MIN));
}

// ── 灶上没锅、不止一口又没说关哪口 ──
{
  assert.match(stopCooking(root, 'fish', {}, O(T0 + 40 * MIN)).text, /灶上没有在做的/);
  cook(root, 'sister', { dish: '番茄蛋汤', uses: [{ name: '鸡蛋', qty: 2, unit: '个' }] }, O(T0 + 41 * MIN));
  cook(root, 'sister', { dish: '白灼青菜', uses: [{ name: '青菜', qty: 300, unit: '克' }] }, O(T0 + 41.5 * MIN));
  assert.match(stopCooking(root, 'fish', {}, O(T0 + 42 * MIN)).text, /不止一口锅/);
  assert.match(kitchenAction(root, 'sister', { action: 'stop', name: '番茄蛋汤' }, O(T0 + 43 * MIN)), /番茄蛋汤关了火/);
  stopCooking(root, 'sister', {}, O(T0 + 44 * MIN));
  assert.ok(KITCHEN_TOOL.description.includes('action="stop" 关火'));
  ok('没锅说没锅；两口锅又没说哪口就问；kitchen action=stop 接上了，说明里写了');
}

// ── home stop：撂下手上的事，手上拿的放下，排着的不做了 ──
{
  const t = T0 + 120 * MIN;
  goTo(root, 'fish', 'living', { why: '擦桌子', now: t, auto: true, busy: 20, busyWhat: '擦桌子' });
  goTo(root, 'fish', 'kitchen', { why: '去厨房吃饭', now: t + MIN, auto: true });
  setHolding(root, 'fish', { what: '抹布', kind: 'tool', until: t + 20 * MIN });
  assert.ok((rawWhere('fish').queue || []).length === 1, '吃饭排在后头');
  const txt = stopText(root, 'fish', { now: t + 5 * MIN });
  assert.match(txt, /撂下了擦桌子/);
  assert.match(txt, /排在后头的 1 件事也不做了/);
  const w = rawWhere('fish');
  assert.ok(!w.busy && !w.queue);
  assert.ok(!holdingOf(root, 'fish', t + 5 * MIN + 1000), '手上的抹布放下了');
  assert.match(stopText(root, 'fish', { now: t + 6 * MIN }), /手上没在做什么/);
  assert.ok(HOME_TOOL && CUT_SHORT.test('先不擦了') && CUT_SHORT.test('不钓了') && CUT_SHORT.test('不用扫了') && !CUT_SHORT.test('马上去厨房'));
  ok('home stop：撂下了、排着的不做了、手上的抹布放下；「不钓了」「不用扫了」认得，「马上去厨房」不算撂下');
}

// ── 洗碗洗到一半撂下：没洗的放回水槽 ──
{
  const t = T0 + 200 * MIN;
  const k = readK();
  k.sink = Array.from({ length: 10 }, (_, i) => ({ what: `第${i + 1}回的碗`, by: 'fish', at: t - MIN }));
  fs.writeFileSync(kfile, JSON.stringify(k));
  wash(root, 'sister', O(t));
  assert.equal(readK().sink.length, 0);
  const txt = stopText(root, 'sister', { now: t + 12 * MIN }); // 洗 24 分钟，洗了一半
  assert.match(txt, /撂下了洗碗/);
  const left = readK().sink.length;
  assert.ok(left >= 4 && left <= 6, `洗了一半剩一半（剩 ${left}）`);
  ok(`洗碗洗一半撂下：剩 ${left} 回的碗碟放回水槽`);
}

// ── 下午茶排着还没开始就撂下：不摆了，也不算喝过 ──
{
  const t = T0 + 300 * MIN;
  goTo(root, 'fish', 'living', { why: '擦桌子', now: t, auto: true, busy: 20, busyWhat: '擦桌子' });
  tea(root, 'fish', { tea: '大吉岭' }, O(t + MIN));
  const n0 = readK().teas.length;
  const txt = stopText(root, 'fish', { now: t + 2 * MIN });
  assert.match(txt, /下午茶还没摆就不摆了/);
  assert.equal(readK().teas.length, n0 - 1);
  const mfile = path.join(root, '共享', '家', '动静-fish.jsonl');
  const teaMoments = fs.existsSync(mfile) ? fs.readFileSync(mfile, 'utf8').split('\n').filter((l) => l.includes('"kind":"tea"')).length : 0;
  assert.equal(teaMoments, 0, '排着没开始的下午茶不记动静');
  ok('下午茶排着就撂下：不摆了，动静也不记');
}

console.log(`\n撂下 / 关火 11-29：${passed} 组全过`);
