// 读数层（src/brain-readout.js）：纯函数 + 假时钟 + 临时目录，不碰活的进程、配置和她们的数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBrainReadout, nextBand, rawOf, stepExpect, wireLurkScale, wirePressedProb, wireWakeScale } from '../src/brain-readout.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const T0 = Date.parse('2026-11-10T02:00:00Z');
const MIN = 60e3;

{
  assert.equal(wirePressedProb(null), 0.35, '样本不够时不动');
  assert.equal(wirePressedProb(0.5), 0.35);
  assert.equal(wirePressedProb(1), 0.5, '最不安也有上限');
  assert.equal(wirePressedProb(0), 0.25, '最安稳也有下限');
  assert.equal(wireWakeScale(null), 1);
  assert.equal(wireWakeScale(1), 0.85);
  assert.equal(wireWakeScale(0), 1.15);
  assert.equal(wireLurkScale(1), 1.3);
  assert.equal(wireLurkScale(0), 0.7);
  ok('接线的换算有上下限，读不到就不动');
}

{
  const r = rawOf({});
  assert.ok(Object.values(r).every(Number.isFinite), '什么都读不到也出得了数');
  const calm = rawOf({ act: { bnst: 0.05 }, mods: { cortisol: 0.2 } });
  const bad = rawOf({ act: { bnst: 0.8 }, mods: { cortisol: 0.9 } });
  assert.ok(bad.anxiety > calm.anxiety && bad.mood < calm.mood);
  assert.ok(rawOf({ physio: { sleep: { S: 0.9, debtH: 6 } } }).fatigue > rawOf({ physio: { sleep: { S: 0.1, debtH: 0 } } }).fatigue);

  let b = nextBand(null, 0.9, T0);
  assert.equal(b.high, true);
  b = nextBand(b, 0.5, T0 + 5 * MIN);
  assert.equal(b.high, true, '没到最短保持时间不退出');
  b = nextBand(b, 0.5, T0 + 11 * MIN);
  assert.equal(b.high, false);
  b = nextBand(b, 0.8, T0 + 12 * MIN);
  assert.equal(b.high, false, '进入门槛比退出高');
  ok('原始读数、进出门槛');
}

{
  const expect = {};
  const pending = {};
  assert.deepEqual(stepExpect(['sent_to_owner'], T0, expect, pending), []);
  const hit = stepExpect(['msg_from_owner'], T0 + 3 * MIN, expect, pending);
  assert.equal(hit[0].hit, true);
  assert.ok(hit[0].rpe > 0 && expect.owner > 0.6, '有人接：比预想的好');
  stepExpect(['sent_group'], T0, expect, pending);
  const miss = stepExpect([], T0 + 16 * MIN, expect, pending);
  assert.equal(miss[0].hit, false);
  assert.ok(miss[0].rpe < 0, '没人接：落差');
  assert.deepEqual(pending, {});
  ok('期待落差：有人接、没人接');
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'readout-'));
  let now = T0;
  let cort = 0.3;
  const make = () => createBrainReadout({
    who: 'fish', stateDir: dir, clock: () => now,
    getNerves: () => ({ asleep: false, nodes: { bnst: { a: 0.1 } }, mods: { cortisol: cort, serotonin: 0.6, dopamine: 0.4, norepinephrine: 0.3 } }),
    getHormones: () => ({ levels: { satisfaction: 0.5, grievance: 0, curiosity: 0.3 } }),
    getPhysio: () => ({ sleep: { S: 0.3, debtH: 0 } }),
  });
  const r = make();
  let line = r.tick({ ev: ['sent_to_owner'] });
  assert.equal(line.pct.anxiety, null, '没攒够样本时没有百分位');
  assert.equal(line.wires.pressedProb, 0.35);
  assert.equal(r.tick(), null, '一分钟内不重复');

  for (let i = 1; i <= 1500; i += 1) { now = T0 + i * 10 * MIN; r.tick(); }

  line = JSON.parse(fs.readFileSync(r.curFile, 'utf8'));
  assert.ok(line.pct.anxiety !== null, '攒够一天有百分位');
  cort = 0.95;

  for (let i = 1; i <= 80; i += 1) { now += 5 * MIN; line = r.tick(); }

  assert.ok(line.pct.anxiety > 0.9 && line.high.anxiety, `皮质醇一直高，慢不安到高位：${line.pct.anxiety}`);
  assert.ok(line.wires.pressedProb > 0.45);
  assert.ok(fs.readdirSync(dir).some((f) => /^brain-readout-fish\.\d{4}-\d{2}-\d{2}\.jsonl$/.test(f)), '换天轮转');
  r.save();
  const again = make();
  now += 5 * MIN;
  assert.ok(again.tick().pct.anxiety !== null, '重启接着算');
  const raw = fs.readFileSync(r.logFile, 'utf8');
  assert.ok(!/\d{7,}/.test(raw.replaceAll(/"at":"[^"]+"/g, '')), '日志里没有长串号码');
  const bad = createBrainReadout({ who: 'sister', stateDir: dir, clock: () => now, getNerves: () => { throw new Error('x'); } });
  assert.ok(bad.tick(), '读不到神经图也不抛');
  fs.rmSync(dir, { recursive: true, force: true });
  ok('影子记录：百分位、高位、换天轮转、重启接着算、读不到不抛');
}

console.log(`\n读数层：${passed} 项通过`);
