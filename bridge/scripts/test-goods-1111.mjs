// 2026-11-11 生活用品收尾：真喝的水抵掉影子里「随手喝」的那份（不重复算）；控制台家页老爹给洗漱补货。
// 只用临时目录，不碰正式数据。跑：node scripts/test-goods-1111.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createState, step } from '../src/physio/core.js';
import { COMMON as C } from '../src/physio/params.js';
import { drinkOf } from '../src/physio/digestion.js';
import { bathroomSnapshot, loadBathroom, useItem } from '../src/bathroom.js';
import { ownerAct } from '../src/owner-home.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const MIN = 60e3;
const HOUR = 3600e3;
const bj = (day, h = 0) => Date.parse(`${day}T00:00:00+08:00`) + h * HOUR;
const INDOOR = { room: 'living', floor: 1, outdoors: false, tempC: 20, feelsC: 20, humidity: 60, windLevel: 1, isDay: true };

function run(s, minutes, plan = () => ({})) {
  let cur = s;

  for (let i = 0; i < minutes; i += 1) {
    const p = plan(i) || {};
    cur = step(cur, { realMs: cur.t + MIN, asleep: Boolean(p.asleep), env: INDOOR, events: p.events || [] });
  }

  return cur;
}

const W = drinkOf('温水').water;
const cup = (n = 1) => (i) => ({ events: i === 0 ? Array.from({ length: n }, () => ({ type: 'drink', what: '温水' })) : [] });

// ① 喝一杯：先抵掉随手喝的，两小时后差不多抵完；不喝的没有抵扣
{
  const s0 = run(createState('fish', bj('2026-11-05', 9)), 30);
  const one = run(s0, 1, cup(1));
  assert.ok(one.gut.sipCredit > W - 5 && one.gut.sipCredit <= W, `喝一杯攒下 ${one.gut.sipCredit}`);
  const later = run(s0, 120, cup(1));
  const expectLeft = W - C.habitualSipMlPerH * 2;
  assert.ok(Math.abs(later.gut.sipCredit - Math.max(0, expectLeft)) < 3, `两小时后还剩 ${later.gut.sipCredit.toFixed(1)}（应约 ${expectLeft}）`);
  const none = run(s0, 120);
  assert.equal(none.gut.sipCredit || 0, 0);
  ok(`喝一杯先抵随手喝：攒 ${one.gut.sipCredit.toFixed(0)}，两小时后剩 ${later.gut.sipCredit.toFixed(0)}`);
}

// ② 喝一杯不再算两杯：三小时后喝了的和没喝的缺水差不多（差不到一杯）；一下喝五杯照算多喝，抵扣封顶
{
  const s0 = run(createState('sister', bj('2026-11-05', 10)), 30);
  const none = run(s0, 180);
  const one = run(s0, 180, cup(1));
  const five = run(s0, 180, cup(5));
  const d1 = none.water.deficit - one.water.deficit;
  const d5 = none.water.deficit - five.water.deficit;
  assert.ok(Math.abs(d1) < W / 2, `喝一杯三小时后跟不喝的缺水只差 ${d1.toFixed(0)} 毫升（原来要差一整杯 ${W}）`);
  assert.ok(d5 > d1 + 150 && (five.count.pee || 0) * C.bladderVoid + five.water.bladder > (none.count.pee || 0) * C.bladderVoid + none.water.bladder, `一下喝五杯照算多喝：少缺 ${d5.toFixed(0)}`);
  const capped = run(s0, 1, cup(5));
  assert.ok(capped.gut.sipCredit <= C.sipCreditMaxMl, `抵扣封顶 ${capped.gut.sipCredit}`);
  ok(`不重复算：一杯差 ${d1.toFixed(0)}，五杯差 ${d5.toFixed(0)}，封顶 ${C.sipCreditMaxMl}`);
}

// ③ 睡着不随手喝，抵扣也不动
{
  const s0 = run(createState('fish', bj('2026-11-05', 22)), 10);
  const drank = run(s0, 1, cup(1));
  const slept = run(drank, 120, () => ({ asleep: true }));
  assert.ok(Math.abs(slept.gut.sipCredit - drank.gut.sipCredit) < 1e-9, '睡着时抵扣不减');
  ok('睡着不随手喝，抵扣留到醒');
}

// ④ 老爹补货：快照带 full；一键补满放回原处、不多出一样；随手添一样能指定位置
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'goods-1111-'));
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  fs.writeFileSync(path.join(root, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: 0 }));
  const now = bj('2026-11-11', 20);

  try {
    loadBathroom(root, { now });

    for (let i = 0; i < 9; i += 1) useItem(root, 'fish', { name: '布洛芬' }, { now }); // 20 片吃掉 9 片，还不算快没了

    for (let i = 0; i < 9; i += 1) useItem(root, 'sister', { name: '布洛芬' }, { now }); // 再 9 片，剩 2 片

    const snap = bathroomSnapshot(root, now, { now });
    const med = snap.places.find((p) => p.id === 'medBox').items.find((it) => it.name === '布洛芬');
    assert.equal(med.full, 20);
    assert.equal(med.qty, 2);
    assert.ok(med.low, '剩 2 片算快用完');
    const count0 = snap.places.flatMap((p) => p.items).length;

    // 家页「补 18 片」按钮发的就是这个
    const r = await ownerAct(root, { action: 'bathroom', bathroom: { action: 'add', items: [{ name: med.name, qty: med.full - med.qty, unit: med.unit, kind: med.kind, place: 'medBox', owner: med.owner || '' }] } }, { now });
    assert.ok(r.ok, r.text);
    const snap2 = bathroomSnapshot(root, now, { now });
    const med2 = snap2.places.find((p) => p.id === 'medBox').items.filter((it) => it.name === '布洛芬');
    assert.equal(med2.length, 1, '补回原来那一样，不另起一样');
    assert.equal(med2[0].qty, 20);
    assert.ok(!med2[0].low);
    assert.equal(snap2.places.flatMap((p) => p.items).length, count0);

    const r2 = await ownerAct(root, { action: 'bathroom', bathroom: { action: 'add', items: [{ name: '薄荷漱口水', qty: 500, unit: '毫升', place: 'bathBasin' }] } }, { now });
    assert.ok(r2.ok, r2.text);
    const basin = bathroomSnapshot(root, now, { now }).places.find((p) => p.id === 'bathBasin').items;
    assert.ok(basin.some((it) => it.name === '薄荷漱口水' && it.qty === 500), '随手添的放在指定的洗手台');

    const bad = await ownerAct(root, { action: 'bathroom', bathroom: { action: 'use', name: '布洛芬' } }, { now });
    assert.equal(bad.ok, false, '老爹这边仍然只能添');
    ok('老爹补货：补满放回原处、随手添指定位置、只能添');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

// ⑤ 家页确实有补货这一块（静态检查，按钮发的 body 跟上面一样）
{
  const html = fs.readFileSync(new URL('../public/home.html', import.meta.url), 'utf8');
  assert.ok(html.includes("sec('洗漱和日用品补货')"));
  assert.ok(/action: 'bathroom', bathroom: \{ action: 'add', items: \[\{ name: it\.name, qty: need/.test(html));
  assert.ok(html.includes("btn('添进洗漱'"));
  ok('家页「老爹在家」有洗漱补货');
}

console.log(`\n${passed} 组全过`);
