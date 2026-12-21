// 在外面走的位置（public/home3d/walk.js outingPose）、绕岛散步、自行车、看鱼间朝海。只用临时目录，不碰活的 共享/家/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { NODES, OUTING_LAG, BIKE_SPEED, RING_LEN, STROLL_SPEED, outingPose } from '../public/home3d/walk.js';
import { PANORAMA } from '../public/home3d/plan.js';
import { onIsland, groundY } from '../public/home3d/terrain.js';
import { activityAction, ACTIVITY_TOOL } from '../src/activity.js';
import { physioFromMoment } from '../src/physio/shadow.js';

let passed = 0;
const ok = (n) => { passed += 1; console.log('✅', n); };

const T = 1_794_300_000_000, S = 1000;
const walkWhere = (room, why = '走走', spot = '') => ({ room, spot, text: why, override: { at: T, until: T + 1800 * S, why } });

{
  assert.equal(outingPose({ room: 'living', text: '看书' }, T), null, '屋里的不算');
  assert.equal(outingPose(walkWhere('meadow', '钓鱼'), T + 60 * S), null, '站着做事的不走');
  assert.deepEqual(outingPose(walkWhere('meadow'), T + 10 * S), { pending: true }, '数据还没到，画面先不动');
  ok('只有走路骑车才算；出门头几十秒画面还没轮到');
}

{
  const start = outingPose(walkWhere('meadow'), T + OUTING_LAG * S);
  assert.ok(Math.hypot(start.at[0] - NODES.po.at[0], start.at[2] - NODES.po.at[2]) < 0.01, '从大门口开始走');
  const a = outingPose(walkWhere('meadow'), T + (OUTING_LAG + 60) * S), b = outingPose(walkWhere('meadow'), T + (OUTING_LAG + 60) * S);
  assert.deepEqual(a, b, '同一时刻算出来一样');
  assert.ok(Math.abs(a.dist - 60 * STROLL_SPEED) < 0.001);
  assert.ok(Math.hypot(a.at[0] - start.at[0], a.at[2] - start.at[2]) > 20, '一分钟走出去了');
  ok('从大门口开始，按时间算走到哪，谁打开都一样');
}

{
  const ring = walkWhere('meadow', '绕岛散步', '环岛路'), xs = [], zs = [];

  for (let m = 0; m < 30; m += 0.5) { const p = outingPose(ring, T + (OUTING_LAG + m * 60) * S); xs.push(p.at[0]); zs.push(p.at[2]); assert.ok(p.at[1] >= groundY(p.at[0], p.at[2]), '脚不进地里'); assert.ok(onIsland(p.at[0], p.at[2]), `${p.at} 在岛上`); }

  assert.ok(Math.max(...xs) > 95 && Math.min(...zs) < -75 && Math.max(...zs) > 70, '真的绕了全岛');
  ok(`绕岛：一圈 ${RING_LEN} 米，全程在岛上、脚不进地里`);
}

{
  const bike = outingPose(walkWhere('meadow', '骑自行车', '自行车上'), T + (OUTING_LAG + 120) * S);
  assert.equal(bike.kind, 'bike');
  assert.ok(Math.abs(bike.dist - 120 * BIKE_SPEED) < 0.001);
  ok('骑车比走路快，走环岛路');
}

for (const room of ['meadow', 'grove', 'lookout', 'beach', 'shore', 'garden', 'porch', 'pier']) {
  const p = outingPose(walkWhere(room), T + (OUTING_LAG + 400) * S);
  assert.ok(p?.at, `${room} 有路线`);
}

ok('每个能走走的地方都有自己的路线');

{
  const src = fs.readFileSync(new URL('../src/activity-fun.js', import.meta.url), 'utf8');
  assert.equal(Number(/RING_METERS = (\d+)/.exec(src)[1]), RING_LEN, 'activity-fun 的一圈长度和路一样');
  ok('工具里说的圈数和路的真实长度对得上');
}

{
  const { az0, az1 } = PANORAMA;

  for (let az = 205; az <= 295; az += 5) { const a = (az * Math.PI) / 180, x = Math.sin(a) * 30, z = -Math.cos(a) * 30; assert.equal(onIsland(x, z), false, `方位 ${az} 三十米外应该是海`); }

  ok(`看鱼间全景窗 ${az0}～${az1} 度，主体 205～295 度朝海`);
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'outing-'));
  fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
  const T0 = Date.parse('2026-11-10T02:00:00Z'), nice = { rain: false, sunny: true, isDay: true, windLevel: 3, tempC: 14 };
  const O = (x = {}) => ({ now: T0, rnow: T0, weather: nice, tide: { level: -0.9, text: '干潮' }, ...x });
  const where = (w) => JSON.parse(fs.readFileSync(path.join(root, '共享', '家', `在哪-${w}.json`), 'utf8'));
  // 11-13 手上的事占着时间：这里一件件试功能，每件开始前当她闲着（排队在 test-pace 里测）
  const free = (w) => { const f = path.join(root, '共享', '家', `在哪-${w}.json`); try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); delete j.busy; delete j.queue; fs.writeFileSync(f, JSON.stringify(j)); } catch { /* 还没有 */ } };
  const act = (r, w, ...rest) => { free(w); return activityAction(r, w, ...rest); };
  const moments = (w) => fs.readFileSync(path.join(root, '共享', '家', `动静-${w}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

  assert.ok(ACTIVITY_TOOL.actions.includes('bike'));
  assert.match(act(root, 'fish', { action: 'bike', minutes: 20 }, O()), /蓝色那辆自行车.*环岛路.*圈/);
  assert.equal(where('fish').spot, '自行车上');
  const ev = physioFromMoment(moments('fish').at(-1));
  assert.equal(ev[0].type, 'exercise'); assert.equal(ev[0].kind, 'bike'); assert.equal(ev[0].level, 0.5);
  assert.match(act(root, 'sister', { action: 'bike', minutes: 20 }, O()), /橘色那辆自行车.*她也在路上骑着/);
  assert.match(act(root, 'sanmei', { action: 'bike', minutes: 20 }, O()), /白色那辆自行车/, '12-16 三妹骑自己那辆白的，不借姐妹的');
  assert.throws(() => act(root, 'fish', { action: 'bike' }, O({ weather: { ...nice, rain: true } })), /下着雨/);
  ok('自行车：一人一辆、记里程、下雨骑不了、接进身体');

  assert.match(act(root, 'fish', { action: 'walk', where: 'round', minutes: 30 }, O()), /环岛路/);
  assert.equal(where('fish').spot, '环岛路');
  ok('绕岛散步：位置写的是环岛路');
}

console.log(`\n全部通过：${passed} 组`);
