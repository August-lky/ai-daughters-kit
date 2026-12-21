// 2026-12-19 直通电梯：井道不碰翼房、不压塔身；隔两层以上坐电梯、隔一层走旋梯；她们听到的话、身体算的爬楼对得上。
import assert from 'node:assert/strict';
import { LIFT, WING, FLOOR_R, WALL, RING } from '../public/home3d/plan-design.js';
import { liftFrame, liftParts, liftSpan, liftPlan, createLiftCtl } from '../public/home3d/lift.js';
import { floorParts } from '../public/home3d/interior.js';
import { NODES, walkRoute } from '../public/home3d/walk.js';
import { LAYOUT, towerRadius } from '../public/home3d/logic.js';
import { walkText, walkSeconds, floorsBy, relationText } from '../src/home-space.js';

let pass = 0;
const t = (name, fn) => { fn(); pass += 1; console.log('✅', name); };

t('井道四个角都在翼房南墙南边、塔脚外皮外面', () => {
  const { at } = liftFrame();

  for (const [sx, sz] of [[-1, -1], [-1, 1], [1, -1], [1, 1]]) {
    const [x, z] = at((sx * LIFT.w) / 2, (sz * LIFT.d) / 2);

    assert.ok(z > WING.z1, `角 ${x},${z} 碰到翼房`);
    assert.ok(Math.hypot(x, z) > towerRadius(LAYOUT.floors[1], LAYOUT) + 0.02, `角 ${x},${z} 压到塔身`);
  }
});

t('看鱼间到值班室每层圆墙都开了电梯门', () => {
  for (const f of [0, 1, 2, 3]) assert.ok(RING[f].gaps.some((g) => g.tag === 'liftDoor' && g.az === LIFT.az), `第 ${f} 层`);
  for (const f of [0, 1, 2, 3]) assert.ok(Math.abs(Math.hypot(NODES[`eD${f}`].at[0], NODES[`eD${f}`].at[2]) - (FLOOR_R[f] + WALL / 2)) < 0.02);
});

t('隔两层以上、看鱼间上下坐电梯；隔一层走旋梯', () => {
  const lifted = (a, an, b, bn) => walkRoute(a, NODES[an].at, b, NODES[bn].at).pts.some((p) => p.lift);

  assert.ok(lifted('living', 'lW', 'watchRoom', 'w1'));
  assert.ok(lifted('kitchen', 'kI', 'gallery', 'gal'));
  assert.ok(lifted('fishroom', 'fr', 'living', 'lW'));
  assert.ok(lifted('sisterRoom', 'sI', 'fishroom', 'fr'));
  assert.ok(!lifted('living', 'lW', 'reading', 'rW'), '客厅到读书层走旋梯');
  assert.ok(!lifted('living', 'lW', 'kitchen', 'kI'), '同一层不进电梯');
});

t('她们听到的：坐电梯几层、要多久；走楼梯的照旧说台阶', () => {
  assert.match(walkText('sisterRoom', null, 'fishroom'), /坐电梯下了 2 层/);
  assert.match(walkText('kitchen', null, 'gallery'), /坐电梯上了 3 层/);
  assert.doesNotMatch(walkText('kitchen', null, 'gallery'), /级台阶/);
  assert.match(walkText('living', null, 'reading'), /上了 \d+ 级台阶/);
  assert.ok(walkSeconds('kitchen', null, 'gallery') < 90, '坐电梯上外廊一分来钟');
  assert.match(relationText('fishroom', null, 'watchRoom', null, '妹妹'), /坐电梯 3 层/);
});

t('身体算爬楼：坐电梯的层不算，隔一层走楼梯算一层', () => {
  assert.deepEqual(floorsBy('lamp', 'kitchen'), { lift: 3, stairs: 0 });
  assert.deepEqual(floorsBy('living', 'reading'), { lift: 0, stairs: 1 });
  assert.equal(floorsBy('living', 'living'), null);
  assert.equal(floorsBy('nowhere', 'living'), null);
});

t('3D 零件：立柱、横框、红顶、廊桥、轿厢都有，井道底在塔基上', () => {
  const P = liftParts();
  const tags = new Set(P.map((p) => p.tag));

  for (const k of ['liftFrame', 'liftRoof', 'liftBridge', 'liftCar', 'liftDoor', 'liftBase']) assert.ok(tags.has(k), k);

  assert.ok(P.every((p) => p.at.every(Number.isFinite) && p.w > 0 && p.h > 0 && p.d > 0), '尺寸都是正数');
  const { y0, y1 } = liftSpan();

  assert.ok(y0 >= 2 && y1 > LAYOUT.floors[4] + 2, `${y0}～${y1}`);
});

t('看鱼间那站：井道打到看鱼间地面下面，那站有门、有通道；每站门都是两扇会滑的', () => {
  const P = liftParts(), { yb } = liftSpan();

  assert.ok(yb < LAYOUT.floors[0], '井底在看鱼间地面下面');
  for (const f of LIFT.stops) assert.ok(P.filter((p) => p.move === 'door' && p.stop === f).length >= 2, `第 ${f} 站的门`);
  assert.ok(P.some((p) => p.tag === 'liftPit') && P.some((p) => p.tag === 'liftBridge' && Math.abs(p.at[1] - LAYOUT.floors[0]) < 1.5), '看鱼间的井和通道');
  for (const f of [0, 1, 2, 3]) assert.equal(floorParts(f).filter((p) => p.tag === 'liftDoor' && p.move === 'door' && p.stop === f).length, 2, `屋里第 ${f} 层两扇门`);
});

/** 照 people.js 的样子走：每帧想往前走一步，问 gate 能走到哪，再 tick。记下每一步她在哪段、轿厢在哪、门开了几成。 */
function simulate(ctl, k, speed = 1.4, dt = 1 / 30, maxT = 120) {
  const log = [], pl = liftPlan(k.route);

  for (let t = 0; t < maxT && k.dist < k.route.len; t += dt) {
    k.dist = ctl.gate('fish', k, k.dist + speed * dt);
    ctl.tick(dt);
    log.push({ t, d: k.dist, y: ctl.car.y, open: ctl.car.open, pl });
  }

  return log;
}

t('坐电梯的样子：门口等轿厢和开门，进去先关门，轿厢带着她走，到了开门再出来', () => {
  const route = walkRoute('fishroom', NODES.eI0?.at ?? NODES.eD0.at, 'reading', NODES.eI2.at), pl = liftPlan(route);

  assert.ok(pl, '看鱼间到读书层这条路坐电梯');
  const ctl = createLiftCtl(), k = { route, dist: 0 }, log = simulate(ctl, k);
  const at = (pred) => log.find(pred);

  assert.ok(k.dist >= route.len, '走到了');
  const boarded = at((s) => s.d > pl.door + 0.05);
  assert.ok(boarded && Math.abs(boarded.y - pl.yIn) < 0.03 && boarded.open > 0.97, '进门那会儿轿厢在这层、门开足了');
  const moving = at((s) => s.d > pl.in + 0.05);
  assert.ok(moving && moving.open === 0, '轿厢动之前门关上了');
  assert.ok(log.filter((s) => s.d > pl.in + 0.05 && s.d < pl.top - 0.05).every((s) => s.open === 0), '上下的时候门一直关着');
  const out = at((s) => s.d > pl.top + 0.05);
  assert.ok(out && Math.abs(out.y - pl.yOut) < 0.03 && out.open > 0.97, '出门那会儿到了这层、门开足了');
  assert.ok(log.at(-1).open < 1, '走开以后门在关');
});

t('轿厢不在这层：先跑过来；别人在坐就在门口排着', () => {
  const ctl = createLiftCtl(), route = walkRoute('fishroom', NODES.eD0.at, 'reading', NODES.eI2.at), pl = liftPlan(route);
  const k = { route, dist: pl.door - 0.5 };

  assert.equal(ctl.car.y, LAYOUT.floors[1], '平时停在一楼');
  for (let i = 0; i < 30; i++) { k.dist = ctl.gate('fish', k, k.dist + 0.05); ctl.tick(1 / 30); }
  assert.ok(k.dist <= pl.door + 1e-9, '轿厢没到不进门');
  assert.ok(ctl.car.y < LAYOUT.floors[1], '轿厢往下来接她');
  const other = { route: walkRoute('living', NODES.eI1.at, 'watchRoom', NODES.eJ3.at), dist: 0 }, op = liftPlan(other.route);

  other.dist = op.door - 0.6;
  assert.ok(ctl.gate('sister', other, other.dist + 1) <= op.door - 0.4 + 1e-9, '姐姐在门口等着');
});

console.log(`全部通过 ${pass} 组`);
