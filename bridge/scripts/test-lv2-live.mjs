// 2026-11-26 激素二代替老模型（hormone-shadow.js applyLv2Live）：开着以后这 12 样跟着 lv2 走（加对齐数），
// 11-23 试换时掉的两条（被说别吵、被敷衍两次）在 lv2 的节奏下照样有反应，只是慢慢起来；关着跟原来一字不差。临时目录，不碰真状态。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHormoneFeed, incomingHormoneEvents, sentHormoneEvent } from '../src/hormone-feed.js';
import { LV2_LIVE_VARS } from '../src/hormone-shadow.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'lv2live-'));
const zero = Object.fromEntries(LV2_LIVE_VARS.map((k) => [k, 0]));
const mk = (lv2Live, dir = tmp()) => {
  let clock = Date.parse('2026-10-29T02:00:00Z');
  const feed = createHormoneFeed({ who: 'fish', stateDir: dir, clock: () => clock, nerves: false, senses: false, memeShy: false, brainReadout: false, ...(lv2Live ? { lv2Live } : {}) });
  return { feed, dir, step: (ms) => { clock += ms; }, rec: (evs) => { for (const e of evs) feed.record({ ...e, at: clock }); } };
};
const minutes = (h, k) => { let line = null; for (let i = 0; i < k; i += 1) { h.step(60e3); line = h.feed.tick() || line; } return line; };

t('开着：水平就是 lv2 的加对齐数', () => {
  const h = mk({ enabled: true, offsets: { ...zero, security: 0.2 } });
  const line = minutes(h, 3);
  const l2 = h.feed.lv2Snapshot().levels;
  assert.ok(Math.abs(line.lv.stress - l2.stress) < 0.02, `压力跟 lv2：${line.lv.stress} vs ${l2.stress}`);
  assert.ok(Math.abs(line.lv.security - Math.min(1, l2.security + 0.2)) < 0.03, '安全感加了对齐数');
});

t('被说别吵：压力照样起来，但是慢慢涨上去（lv2 的节奏），不是一下子跳', () => {
  const h = mk({ enabled: true, offsets: zero });
  const before = minutes(h, 2).lv.stress;
  h.rec(incomingHormoneEvents({ where: 'private', isOwner: true, text: '别吵，在开会' }));
  const at1 = minutes(h, 1).lv.stress;
  const at20 = minutes(h, 19).lv.stress;
  assert.ok(at20 > before + 0.05, `二十分钟后压力明显起来：${before} → ${at20}`);
  assert.ok(at1 < at20, '一分钟时还没到顶');
});

t('被敷衍两次：委屈起来、戒备起来', () => {
  const h = mk({ enabled: true, offsets: zero });
  h.rec([sentHormoneEvent('owner')]);
  minutes(h, 1);
  // 2026-11-27 起不按「嗯」「哦」猜，她自己心情里记下被晾着 → cold
  h.rec([{ type: 'cold', strength: 0.5, from: 'owner', via: 'self-mood' }]);
  h.rec([{ type: 'cold', strength: 0.5, from: 'owner', via: 'self-mood' }]);
  const base = mk({ enabled: true, offsets: zero });
  const g0 = minutes(base, 20).lv.guard;
  const line = minutes(h, 20);
  assert.ok(line.lv.grievance > 0.05, `委屈 ${line.lv.grievance}`);
  assert.ok(line.lv.guard > g0, `戒备比没被敷衍的高：${g0} → ${line.lv.guard}`);
});

t('关着（或没给）：跟老模型一样，不换', () => {
  const a = mk(null), b = mk({ enabled: false, offsets: { ...zero, security: 0.5 } });
  for (const h of [a, b]) h.rec(incomingHormoneEvents({ where: 'private', isOwner: true, text: '别吵' }));
  const la = minutes(a, 1), lb = minutes(b, 1);
  assert.equal(la.lv.stress, lb.lv.stress);
  assert.equal(la.lv.security, lb.lv.security);
});

console.log(`激素二代替老模型：${n} 组全过`);
