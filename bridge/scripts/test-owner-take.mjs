// 老爹从门厅拿走给他备的东西（2026-12-04：保温杯、水煮蛋搁鞋柜上，他说「都拿上了」家里没记）。
// 只用临时目录，不碰活的 共享/家/、不起服务。用法：node scripts/test-owner-take.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

process.env.BJ_TIME_SKEW_MS = '0';
const { ownerTakeAway, ownerHallThings } = await import('../src/kitchen.js');
const { ownerAct, readOwnerEvents } = await import('../src/owner-home.js');
const { ownerTakeSaid, syncOwnerPresence } = await import('../src/owner-arrive.js');

let n = 0;
const ok = (name) => { n += 1; console.log('✅', name); };
const T0 = Date.parse('2026-12-04T00:10:00Z');

// 12-04 早上那一份：姐姐的保温杯、妹妹的两个蛋（都写明给他），再加一样不是给他的（门厅的雨伞架上的花）
function mk() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-take-'));
  const dir = path.join(root, '共享', '家');
  fs.mkdirSync(dir, { recursive: true });
  const k = {
    seededAt: T0 - 864e5, teas: [], wants: {}, sink: [], cooking: [], dishwasher: null,
    items: [
      { id: 'i1', name: '老爹的保温杯（直饮水机热水灌满）', kind: '其他', qty: 1, unit: '个', place: 'counter', addedAt: T0 - 18e5, addedBy: 'sister', shelfLifeDays: 1, note: '给老爹路上喝，盖拧紧', movedAt: T0 - 18e5, movedBy: 'sister', room: 'hall', spot: '门厅鞋柜上，挨着他的包' },
      { id: 'i2', name: '野花', kind: '其他', qty: 1, unit: '束', place: 'counter', addedAt: T0 - 18e5, addedBy: 'fish', shelfLifeDays: 3, note: '插着好看', room: 'hall', spot: '鞋柜上' },
      { id: 'i3', name: '鸡蛋', kind: '食材', qty: 20, unit: '个', place: 'fridge', addedAt: T0 - 864e5, addedBy: 'owner', shelfLifeDays: 21, note: '' },
    ],
    dishes: [
      { id: 'd1', name: '水煮蛋', by: 'fish', at: T0 - 9e5, how: '水开下锅，煮八分钟，给他带路上吃', with: [], place: 'table', portions: 2, uses: [], movedAt: T0 - 8e5, movedBy: 'fish', room: 'hall', spot: '门厅鞋柜上，挨着他的包' },
    ],
  };
  fs.writeFileSync(path.join(dir, '厨房.json'), JSON.stringify(k));

  return root;
}

const kitchenOf = (root) => JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '厨房.json'), 'utf8'));

{
  const yes = { '都拿上了': '', '吃过啦，保温杯拿走啦': '保温杯', '我拿走了': '', '蛋和保温杯都拿上了': '蛋和保温杯', '拿了保温杯': '保温杯', '带上了~': '' };

  for (const [s, what] of Object.entries(yes)) assert.deepEqual(ownerTakeSaid(s), { what }, s);

  for (const s of ['好~我等下出门拿走', '拿走了吗？', '拿了把伞走了', '你拿了吗', '到家了', '明天再拿走了', '「都拿上了」', '如果拿走了就说']) assert.equal(ownerTakeSaid(s), null, s);

  assert.equal(ownerTakeSaid('都拿上了', { hasReply: true }), null, '引用别人的不算');
  ok('认得出「都拿上了」「保温杯拿走啦」，「等下出门拿走」、问句、伞、假设的不算');
}

{
  const root = mk();
  assert.deepEqual(ownerHallThings(root, '', { now: T0 }).sort(), ['水煮蛋', '老爹的保温杯（直饮水机热水灌满）'].sort());
  assert.deepEqual(ownerHallThings(root, '保温杯', { now: T0 }), ['老爹的保温杯（直饮水机热水灌满）']);
  assert.deepEqual(ownerHallThings(root, '蛋', { now: T0 }), ['水煮蛋']);
  assert.deepEqual(ownerHallThings(root, '鸡蛋', { now: T0 }), ['水煮蛋'], '「鸡蛋」也认门厅的水煮蛋，不认冰箱里的鸡蛋');
  assert.deepEqual(ownerHallThings(root, '妹妹', { now: T0 }), [], '「妹妹拿走了」对不上东西');
  assert.deepEqual(ownerHallThings(root, '花', { now: T0 }), [], '不是给他的不算');
  ok('只挑门厅里写明给他的，说了名字只挑对得上的');
}

{
  const root = mk();
  const r = ownerTakeAway(root, { what: '保温杯' }, { now: T0 });
  assert.equal(r.taken.length, 1);
  let k = kitchenOf(root);
  assert.ok(!k.items.some((x) => x.id === 'i1'), '保温杯拿掉了');
  assert.ok(k.dishes.some((x) => x.id === 'd1'), '只说保温杯，蛋还在');
  ownerTakeAway(root, {}, { now: T0 });
  k = kitchenOf(root);
  assert.equal(k.dishes.length, 0, '都拿了，蛋也拿掉');
  assert.ok(k.items.some((x) => x.id === 'i2') && k.items.some((x) => x.id === 'i3'), '花和冰箱里的鸡蛋不动');
  const log = fs.readFileSync(path.join(root, '共享', '家', '厨房日志.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(log.every((e) => e.who === 'owner' && e.kind === 'take'));
  assert.match(log.at(-1).text, /妹妹做的水煮蛋 2 份/);
  assert.match(ownerTakeAway(root, {}, { now: T0 }).text, /没有给你备着的/);
  ok('拿走：从家里拿掉、记进厨房日志，别的不动；拿完了再说一次就说没有');
}

{
  const root = mk();
  const logs = [];
  await syncOwnerPresence(root, '都拿上了', { now: T0, log: (m) => logs.push(m) });
  assert.equal(kitchenOf(root).dishes.length, 0);
  assert.ok(!kitchenOf(root).items.some((x) => x.id === 'i1'));
  assert.ok(logs.some((m) => /同步成拿走/.test(m)), logs.join('\n'));
  const ev = readOwnerEvents(root, 'sister', 0).at(-1);
  assert.match(ev?.text || '', /拿走了/);
  assert.match(ev.text, /保温杯/);
  ok('QQ 说「都拿上了」走真 ownerAct：拿掉、她俩收到一条老爹的动静');

  const again = await syncOwnerPresence(root, '保温杯拿走啦', { now: T0 + 1000, log: () => {} });
  assert.equal(again, null, '门厅里已经没有了，不当回事');
  ok('东西已经拿走了，再说一遍不重复记');
}

{
  const root = mk();
  const calls = [];
  const act = async (r, body) => { calls.push(body); return { ok: true, text: '' }; };
  await syncOwnerPresence(root, '我拿走了', { now: T0, act, log: () => {} });
  await syncOwnerPresence(root, '我拿走了', { now: T0 + 1000, act, log: () => {} });
  assert.equal(calls.filter((b) => b.action === 'take').length, 1, '桥接和姐姐两边都收到同一句，只算一次');
  await syncOwnerPresence(root, '好~我等下出门拿走', { now: T0 + 5 * 60e3, act, log: () => {} });
  assert.equal(calls.filter((b) => b.action === 'take').length, 1, '「等下出门拿走」不算');
  ok('两个进程只算一次；说「等下拿」不动');
}

{
  const src = fs.readFileSync(new URL('../src/owner-arrive.js', import.meta.url), 'utf8');
  assert.match(src, /await syncOwnerTake\(root, text/);
  ok('接在 syncOwnerPresence 里（桥接、姐姐两边本来都调它）');
}

console.log(`全部通过（${n} 组）`);
