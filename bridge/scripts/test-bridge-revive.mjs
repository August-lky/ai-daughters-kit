// 2026-11-13 老大「出大问题了」：电脑虚拟内存被吃光，妹妹的桥接进程被挤掉，姐姐报给妈妈、写信都经过桥接，一起断了。
// 现在姐姐的程序在「桥接几分钟没动静、进程也确实没了、不在维护中」时自己把桥接拉起来，十分钟最多一次。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bridgeProcessAlive, shouldReviveBridge, fishHealthIssues } from '../sister/fish-status.mjs';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'bridge-revive-'));
const now = Date.now();
const write = (f, o) => fs.writeFileSync(path.join(dir, f), typeof o === 'string' ? o : JSON.stringify(o));

try {
  { // 锁文件里的 PID：活着 / 死了 / 没有锁
    write('bridge.lock', '73828');
    assert.equal(bridgeProcessAlive(dir, () => true), true);
    assert.equal(bridgeProcessAlive(dir, () => false), false, '锁还在但进程没了（被挤掉时就是这样）');
    write('bridge.lock', '');
    assert.equal(bridgeProcessAlive(dir, () => true), false, '空锁');
    fs.rmSync(path.join(dir, 'bridge.lock'));
    assert.equal(bridgeProcessAlive(dir, () => true), false, '没有锁');
    write('bridge.lock', String(process.pid));
    assert.equal(bridgeProcessAlive(dir), true, '默认探针认得出活着的进程');
    ok('桥接进程在不在：看锁里的 PID');
  }

  { // 桥接 6 分钟没心跳、进程没了 → 拉；进程还在（卡住）不拉；十分钟内不重复；维护中不拉
    write('fish-health.json', { heartbeatAt: now - 6 * 60e3, events: [] });
    const issues = fishHealthIssues({ bridgeState: dir, now });
    assert.equal(issues[0]?.sig, 'bridge');
    assert.equal(shouldReviveBridge({ issues, alive: false, lastAt: 0, now }), true, '进程没了：拉');
    assert.equal(shouldReviveBridge({ issues, alive: true, lastAt: 0, now }), false, '进程还在只是卡住：不动');
    assert.equal(shouldReviveBridge({ issues, alive: false, lastAt: now - 3 * 60e3, now }), false, '三分钟前刚拉过：等等');
    assert.equal(shouldReviveBridge({ issues, alive: false, lastAt: now - 11 * 60e3, now }), true, '十分钟后还没好：再拉一次');
    write('maintenance.json', { until: now + 10 * 60e3 });
    const during = fishHealthIssues({ bridgeState: dir, now });
    assert.equal(shouldReviveBridge({ issues: during, alive: false, now }), false, '妈妈在维护重启：不拉');
    fs.rmSync(path.join(dir, 'maintenance.json'));
    write('fish-health.json', { heartbeatAt: now - 30e3, events: [{ at: now - 60e3, kind: 'send', key: 'x' }, { at: now - 30e3, kind: 'send', key: 'x' }] });
    const other = fishHealthIssues({ bridgeState: dir, now });
    assert.ok(other.length && !other.some((i) => i.sig === 'bridge'));
    assert.equal(shouldReviveBridge({ issues: other, alive: false, now }), false, '别的毛病（发不出去）不拉桥接');
    ok('只在桥接没动静且进程没了时拉；卡住、刚拉过、维护中、别的毛病都不拉');
  }

  { // sister.mjs 里真接上了：拉起用的是桥接自己的隐藏启动脚本；没报成的会补报
    const src = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
    assert.match(src, /shouldReviveBridge\(\{ issues, alive: bridgeProcessAlive\(BRIDGE_STATE\), lastAt: st\.bridgeReviveAt \}\)/);
    assert.match(src, /start-bridge-hidden\.vbs/);
    assert.ok(fs.existsSync(new URL('../start-bridge-hidden.vbs', import.meta.url)), '启动脚本在');
    assert.match(src, /已经好了，补报/);
    assert.match(src, /notice: true/);
    ok('姐姐的程序接上了拉起和补报');
  }
} finally { fs.rmSync(dir, { recursive: true, force: true }); }

console.log(`\n全部通过：${passed} 组`);
