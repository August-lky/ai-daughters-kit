// 每天清临时文件夹（scripts/clean-temp.mjs）：只在假的临时文件夹里跑，不碰真的 Temp。
// DSH 残留按启动时间删、正在用的（里面有文件开着）整个跳过不删一半、7 天内动过的不碰、删一半的下次接着删。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cleanTemp, pickTargets } from './clean-temp.mjs';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const DAY = 24 * 3600e3;
const now = Date.now();

const e = (name, o = {}) => ({ name, birth: now - DAY, newest: now - DAY, dir: true, ...o });
const picked = (list, opt) => pickTargets(list, { now, ...opt }).map((x) => x.name);
assert.deepEqual(picked([e('dsh-workspace-changes-a', { birth: now - 2 * DAY }), e('dsh-workspace-changes-b', { birth: now - 1000 })], { dshStart: now - DAY }), ['dsh-workspace-changes-a']);
assert.deepEqual(picked([e('dsh-subprocess-a', { birth: now - 1000 })], { dshStart: 0 }), ['dsh-subprocess-a'], 'DSH 没开：都是残留');
assert.deepEqual(picked([e('dsh-subprocess-a', { birth: now - 9 * DAY })], { dshStart: null }), [], '问不到 DSH 启动时间：这类不删');
assert.deepEqual(picked([e('old', { newest: now - 8 * DAY }), e('new', { newest: now - 6 * DAY }), e('x.clean-1', { newest: now })], { dshStart: null }), ['old', 'x.clean-1']);
ok('挑选：DSH 残留只删这次启动以前的；7 天没动的；上次删一半的');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'clean-temp-test-'));
const mk = (rel, ageDays) => {
  const p = path.join(dir, rel);
  fs.mkdirSync(path.dirname(p), { recursive: true });
  fs.writeFileSync(p, 'x');
  const t = new Date(now - ageDays * DAY);
  fs.utimesSync(p, t, t);
  return p;
};
mk('old-dir/a.txt', 10); fs.utimesSync(path.join(dir, 'old-dir'), new Date(now - 10 * DAY), new Date(now - 10 * DAY));
mk('mixed-dir/old.txt', 10); mk('mixed-dir/sub/new.txt', 1); fs.utimesSync(path.join(dir, 'mixed-dir'), new Date(now - 10 * DAY), new Date(now - 10 * DAY));
mk('old-file.log', 10);
mk('dsh-workspace-changes-x/objects/00/obj', 0);
const held = mk('busy-dir/locked.bin', 10);
mk('busy-dir/other.bin', 10); fs.utimesSync(path.join(dir, 'busy-dir'), new Date(now - 10 * DAY), new Date(now - 10 * DAY));
const fd = fs.openSync(held, 'r+'); // Windows 上开着的文件让整个文件夹改不了名
try {
  const dry = cleanTemp({ dir, dry: true, now, dshStart: 0 });
  assert.equal(fs.readdirSync(dir).length, 5, '--dry 什么都不动');
  assert.ok(dry.removed >= 4);
  const r = cleanTemp({ dir, now, dshStart: 0 });
  const left = fs.readdirSync(dir).sort();
  assert.ok(!left.includes('old-dir') && !left.includes('old-file.log'), '7 天没动的删了');
  assert.ok(!left.includes('dsh-workspace-changes-x'), 'DSH 没开时它的残留删了');
  assert.ok(left.includes('mixed-dir') && fs.existsSync(path.join(dir, 'mixed-dir', 'old.txt')), '里面有一个文件 7 天内动过：整个不碰，旧文件也不删');
  if (process.platform === 'win32') {
    assert.ok(left.includes('busy-dir'), '正在用的（里面有文件开着）整个跳过');
    assert.ok(fs.existsSync(path.join(dir, 'busy-dir', 'other.bin')), '不会删一半：没开着的文件也还在');
    assert.ok(r.inUse >= 1);
  }
} finally { fs.closeSync(fd); }
ok('真删：7 天没动的、DSH 残留删掉；7 天内动过的不碰；正在用的整个跳过、不删一半');

fs.mkdirSync(path.join(dir, 'half.clean-123')); fs.writeFileSync(path.join(dir, 'half.clean-123', 'f'), 'x');
cleanTemp({ dir, now, dshStart: null });
assert.ok(!fs.existsSync(path.join(dir, 'half.clean-123')), '上次删一半留下的接着删');
assert.ok(fs.existsSync(path.join(dir, 'mixed-dir')));
ok('上次删一半的接着删；问不到 DSH 时别的照常');

fs.rmSync(dir, { recursive: true, force: true });
const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
assert.ok(bridge.includes("path.join(ROOT, 'scripts', 'clean-temp.mjs')"), '桥接每天叫一次');
ok('接线：桥接每天凌晨叫一次');
console.log(`全部通过：${passed} 组`);
