// 抖音插件的本机补丁（2026-10-31，auto-continue.mjs）：她睡着时把专用页的视频暂停，别让合集 / 连播自己往下放。
// 全用假的控制器和临时目录：不连任何浏览器，不碰真的抖音 Edge（见记忆 tests-must-not-touch-live-edge）。
// 插件目录不在这个仓库里；插件更新覆盖补丁后，这个测试会失败，提醒重打（见 workspace/问题清单.md）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';

const PLUGIN_DIR = path.join(process.env.USERPROFILE || 'C:/Users/admin', '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local');
const file = path.join(PLUGIN_DIR, 'auto-continue.mjs');

if (!fs.existsSync(file)) { console.log('跳过：没找到抖音插件 auto-continue.mjs'); process.exit(0); }

const { AutoContinue } = await import(pathToFileURL(file).href);

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'sleeppause-'));
const stateDir = path.join(tmp, 'state'), bridgeDir = path.join(tmp, 'bridge');
fs.mkdirSync(stateDir); fs.mkdirSync(bridgeDir);
const sleepFile = path.join(bridgeDir, 'sleep-state.json');
const setSleep = (v) => fs.writeFileSync(sleepFile, JSON.stringify(v));

function make({ watch = null, pauseResult = { paused: 1, existingPage: true }, pauseThrows = false, leaveResult = { left: 2, existingPage: true } } = {}) {
  const calls = { pause: 0, cancel: 0, leave: 0 };
  const controller = { pauseForLimits: async () => { calls.pause += 1;

 if (pauseThrows) throw new Error('假的暂停失败');

 return pauseResult; },
  leaveForSleep: async () => { calls.leave += 1;

 return leaveResult; } };
  const logs = [];
  const ac = new AutoContinue({
    stateDir, bridgeStateDir: bridgeDir, log: (m) => logs.push(m),
    getController: async () => controller,
    getWatch: async () => { throw new Error('测试里不该开新一轮'); },
    peekWatch: async () => (watch ? { state: () => watch, cancel: () => { calls.cancel += 1; } } : null)
  });

  return { ac, calls, logs };
}

// 醒着：什么都不做
{
  setSleep({ sleeping: false });
  const { ac, calls } = make();
  assert.equal(await ac.checkAsleep(), false);
  assert.equal(calls.pause, 0, '醒着不暂停');
  ok('醒着不动专用页');
}

// 睡着、这会儿没有一轮在跑：暂停一次，同一次睡眠不重复
{
  setSleep({ sleeping: true, since: 111 });
  const { ac, calls, logs } = make();
  assert.equal(await ac.checkAsleep(), false);
  assert.equal(calls.pause, 1, '睡着了、没在跑 → 暂停专用页视频');
  assert.ok(logs.some((l) => l.includes('暂停了')));
  await ac.checkAsleep(); await ac.checkAsleep();
  assert.equal(calls.pause, 1, '同一次睡眠只停一次');
  // 醒了再睡（新的 since）→ 再停一次
  setSleep({ sleeping: false }); await ac.checkAsleep();
  setSleep({ sleeping: true, since: 222 }); await ac.checkAsleep();
  assert.equal(calls.pause, 2, '下一次睡眠再停');
  ok('睡着时暂停专用页视频，每次睡眠一次');
}

// 专用页还没开：下一分钟再试，不当成停过
{
  setSleep({ sleeping: true, since: 333 });
  const { ac, calls } = make({ pauseResult: { paused: 0, existingPage: false } });
  await ac.checkAsleep(); await ac.checkAsleep();
  assert.equal(calls.pause, 2, '页不在就继续试');
  ok('专用页不在时不算停过');
}

// 暂停本身失败：不抛、不算停过，下次再试
{
  setSleep({ sleeping: true, since: 444 });
  const { ac, calls, logs } = make({ pauseThrows: true });
  assert.equal(await ac.checkAsleep(), false);
  await ac.checkAsleep();
  assert.equal(calls.pause, 2);
  assert.ok(logs.some((l) => l.includes('没成')));
  ok('暂停失败不抛，下次再试');
}

// 睡着时一轮正在跑：停这一轮（那一轮结束时自己会暂停），这里不重复暂停
{
  setSleep({ sleeping: true, since: 555 });
  const { ac, calls } = make({ watch: { running: true, owned: true } });
  assert.equal(await ac.checkAsleep(), true);
  assert.equal(calls.cancel, 1);
  assert.equal(calls.pause, 0, '一轮结束的 finally 负责暂停，这里不抢');
  ok('在跑的一轮被叫停，由那一轮结束时暂停');
}

// 2026-10-31（sleep-offline）：睡着时停完视频，再把抖音页签换成空白页（抖音上不挂着在线）；睡着期间每分钟都看一眼（刚重启时私信服务会把页面重新打开），醒着不动
{
  setSleep({ sleeping: false });
  const awake = make();
  await awake.ac.checkAsleep();
  assert.equal(awake.calls.leave, 0, '醒着不换页');
  setSleep({ sleeping: true, since: 666 });
  const { ac, calls, logs } = make();
  await ac.checkAsleep();
  assert.equal(calls.leave, 1);
  assert.ok(logs.some((l) => l.includes('把刷视频页关了'))); // 11-05 晚 chatkeep：睡着关刷视频页（不留空白），私信页留着
  await ac.checkAsleep();
  assert.equal(calls.leave, 2, '每分钟都看一眼（已经是空白页的由控制器自己跳过）');
  const quiet = make({ leaveResult: { left: 0, existingPage: true } });
  await quiet.ac.checkAsleep();
  assert.ok(!quiet.logs.some((l) => l.includes('把刷视频页关了')), '没关页就不记');
  const running = make({ watch: { running: true, owned: true } });
  await running.ac.checkAsleep();
  assert.equal(running.calls.leave, 0, '一轮还在跑时先叫停，下一分钟再换页');
  ok('睡着时把刷视频页关掉：每分钟看一眼、醒着不动、一轮在跑先叫停');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
