// 2026-12-21 三妹白天睡不着（老大转来她的原话：「躺了两个多钟头，家里还一直记着我醒着，群消息也隔几分钟就来」）：
// ① 她回话里写 sleep 就真睡下（跟大姐「去睡了：」同一套解析、醒法、睡前憋着先说一句）；
// ② 别人在说话、她看了没回不算醒着（blocks 不再刷新 lastActive，只有 noteActive 算）；23 点后闲着照样睡；
// ③ 醒：憋醒、睡不安稳、到点、自然醒（最短 1 小时、看身体核心睡够了没）、最长 14 小时。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const { createSanmeiBody, selfWakeReason, SANMEI_SLEEP } = await import('../sanmei/body-tick.mjs');
const { readWhere } = await import('../src/home.js');

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const MIN = 60e3, HOUR = 60 * MIN;
const cleanups = [];

process.on('exit', () => { for (const d of cleanups) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 下回清 */ } } });

const tmp = (p) => { const d = fs.mkdtempSync(path.join(os.tmpdir(), p)); cleanups.push(d); return d; };
const OFF = { hormones: { enabled: false }, body: { enabled: false, autoCare: false }, physio: { enabled: false }, sleepStages: { enabled: false }, mind: { enabled: false } };
const bj = (s) => Date.parse(`${s}+08:00`); // 北京时间（测试按钟差 0）

function makeBody({ t0, cfg = OFF, stateDir = tmp('sanmei-sleep-st-'), root = tmp('sanmei-sleep-root-') } = {}) {
  const c = { t: t0 };
  const body = createSanmeiBody({ cfg, stateDir, root, clock: () => c.t, intervalMs: 3600e3 });

  return { body, c, stateDir, root };
}

// ① 醒法：跟大姐 sleepEndedNow 一个顺序
{
  const t = bj('2026-12-21T14:00:00');
  const nat = () => ({ mode: 'self', since: t, until: 0, minUntil: t + HOUR, maxUntil: t + 14 * HOUR });

  assert.equal(selfWakeReason(nat(), t + 30 * MIN, 30 * MIN, { rested: true }), '', '不到一小时，睡够了也不醒');
  assert.equal(selfWakeReason(nat(), t + 61 * MIN, 61 * MIN, { rested: true }), '睡够了，自己醒了', '满一小时、身体睡够了：醒');
  assert.equal(selfWakeReason(nat(), t + 3 * HOUR, 3 * HOUR, { rested: false }), '', '还没睡够：接着睡');
  assert.equal(selfWakeReason(nat(), t + 14 * HOUR, 14 * HOUR, null), '睡了很久，自己醒了', '最长 14 小时');
  const sl = nat();

  assert.equal(selfWakeReason(sl, t + 10 * MIN, 10 * MIN, { bladder: true }), '憋醒了', '憋醒不等一小时');
  assert.equal(selfWakeReason(sl, t + 20 * MIN, 20 * MIN, { bladder: true }), '', '憋醒一次后九十分钟内不再按憋醒叫');
  assert.equal(selfWakeReason(nat(), t + 30 * MIN, 30 * MIN, { restless: true }), '', '睡不安稳：不到 45 分钟不醒');
  assert.equal(selfWakeReason(nat(), t + 50 * MIN, 50 * MIN, { restless: true }), '睡得不踏实，醒了');
  const fixed = { mode: 'self', since: t, until: t + 90 * MIN };

  assert.equal(selfWakeReason(fixed, t + 80 * MIN, 80 * MIN, { rested: true }), '', '定了时长的：没到点不因为睡够了醒');
  assert.equal(selfWakeReason(fixed, t + 90 * MIN, 90 * MIN, null), '到了自己定的时间，醒了');
  ok('醒法：憋醒（九十分钟不重复）→ 睡不安稳（满 45 分钟）→ 到点 → 自然醒最短 1 小时看身体、最长 14 小时');
}

// ② 写了 sleep 就真睡下：自然醒 / 时长 / 回屋；她自己说的不算「控制台让睡」（谁叫得醒照睡眠深浅判）
{
  const { body, c, root } = makeBody({ t0: bj('2026-12-21T14:00:00') });

  assert.equal(body.asleep(), false);
  const r = body.sleepSelf('回屋 自然醒', { reason: '头昏，想补个觉' });

  assert.ok(r.slept && r.natural && body.asleep(), '自然醒：睡下了');
  assert.equal(body.forcedUntil(), 0, '她自己说睡的不当成控制台让睡');
  assert.equal(readWhere(root, 'sanmei')?.room, 'sanmeiRoom', '说了回屋：睡在自己屋');
  c.t += 30 * MIN;
  body.tick();
  assert.equal(body.asleep(), true, '身体读不到时：不到最长不醒');
  assert.equal(body.wakeUp('被大姐叫醒了'), true);
  assert.equal(body.lastWoke().mode, 'self');
  body.stop();

  const b2 = makeBody({ t0: bj('2026-12-21T14:00:00') });
  const r2 = b2.body.sleepSelf('1小时');

  assert.ok(r2.slept && r2.until === b2.c.t + HOUR, '写了 1小时：一小时后醒');
  b2.c.t += HOUR;
  b2.body.tick();
  assert.equal(b2.body.asleep(), false, '到点醒了');
  assert.match(b2.body.lastWoke().why, /自己定的时间/);
  b2.body.stop();
  ok('写了 sleep：自然醒 / 1小时都真睡下，说了回屋就回自己床，到点醒；不当控制台让睡');
}

// ③ 睡前憋着：先说一句，不睡；十五分钟里再写一次就睡
{
  const stateDir = tmp('sanmei-sleep-bladder-');

  fs.writeFileSync(path.join(stateDir, 'physio-sanmei.json'), JSON.stringify({ now: { water: { bladder: 320 }, systems: {} } }));
  const { body, c } = makeBody({ t0: Date.now(), stateDir, cfg: { ...OFF } });
  const first = body.sleepSelf('自然醒');

  assert.ok(!first.slept && /想上厕所/.test(first.note) && !body.asleep(), '憋着：先说一句，这回没睡');
  c.t += 2 * MIN;
  const second = body.sleepSelf('自然醒');

  assert.ok(second.slept && body.asleep(), '再写一次：直接睡下');
  body.stop();
  ok('睡前憋着先说一句事实，再写一次就睡（跟大姐、二姐一样）');
}

// ④ 别人在说、她看了没回不算醒着；23 点后闲满 40 分钟就睡；她自己说话、做事才算醒着
{
  const { body, c } = makeBody({ t0: bj('2026-12-21T23:05:00') });

  for (let i = 0; i < 5; i += 1) { c.t += 10 * MIN; if (!body.asleep()) body.blocks({ key: 'group:1', isGroup: false, fresh: [{ uid: '2', text: '小房子里有人说话' }] }); body.tick(); } // 每十分钟一回合，她都没回

  assert.equal(body.asleep(), true, '小房子隔几分钟一句、她没回：闲满 40 分钟照样睡着');
  body.stop();

  const b2 = makeBody({ t0: bj('2026-12-21T23:05:00') });

  for (let i = 0; i < 5; i += 1) { b2.c.t += 10 * MIN; b2.body.noteActive(); b2.body.tick(); } // 她自己在说话

  assert.equal(b2.body.asleep(), false, '她自己一直在说话：不睡');
  b2.body.stop();
  ok('只有她自己说话、做事算醒着；别人在说她没回不算，夜里闲满 40 分钟照样睡');
}

// ⑤ 接线：回话栏目有 sleep、人设卡说了怎么写、sanmei.mjs 里调 sleepSelf / noteActive，睡着时排着的别处先不回
{
  const schema = JSON.parse(fs.readFileSync(path.join(ROOT, 'sanmei', 'reply-schema.json'), 'utf8'));

  assert.ok(schema.required.includes('sleep') && schema.properties.sleep, '回话栏目有 sleep（必填，可空）');
  assert.match(fs.readFileSync(path.join(ROOT, 'sanmei', 'persona.md'), 'utf8'), /- sleep：想睡了/);
  const src = fs.readFileSync(path.join(ROOT, 'sanmei', 'sanmei.mjs'), 'utf8');

  assert.match(src, /body\.sleepSelf\?\.\(/);
  assert.match(src, /body\.noteActive\?\.\(\)/);
  assert.match(src, /if \(!isSelf && body\.asleep\(\)\)/);
  const bt = fs.readFileSync(path.join(ROOT, 'sanmei', 'body-tick.mjs'), 'utf8');

  assert.ok(!/^\s*sl\.lastActive = t;\s*$/m.test(bt), 'wokeBlock 不再每回合刷新 lastActive');
  assert.equal(SANMEI_SLEEP.idleMs, 40 * MIN, '兜底门槛没动');
  ok('接线：回话栏目 sleep、人设卡、sanmei.mjs 调用、睡着时排着的别处先不回');
}

console.log(`\n三妹睡觉 12-21：${passed} 组全部通过`);
