// browser.json 的旧进程号被无关程序重用时，不能当成 browser-host（2026-11-05，dywatch）
// 只用假的 run（不真的跑 powershell、不碰专用 Edge）。
import test from 'node:test';
import assert from 'node:assert/strict';
import { isBrowserHostPid } from '../core.mjs';

test('命令行含 browser-host.mjs 才算', { skip: process.platform !== 'win32' }, () => {
  assert.equal(isBrowserHostPid(910001, () => '"C:\\node.exe" C:\\x\\dsh-douyin-browser-local\\browser-host.mjs C:\\p C:\\c 9227\r\n'), true);
  assert.equal(isBrowserHostPid(910002, () => '"C:\\node.exe" C:\\other\\server.js\r\n'), false);
});

test('查不到（出错 / 空输出）按原行为当作是', { skip: process.platform !== 'win32' }, () => {
  assert.equal(isBrowserHostPid(910003, () => { throw new Error('timeout'); }), true);
  assert.equal(isBrowserHostPid(910004, () => '   \r\n'), true);
});

test('判定「不是」会缓存，同一个 pid 不再查', { skip: process.platform !== 'win32' }, () => {
  let calls = 0;
  const run = () => { calls++; return 'node other.js'; };
  isBrowserHostPid(910005, run); isBrowserHostPid(910005, run);
  assert.equal(calls, 1);
});

test('接线：endpoint() 用它判定 owned，端口已应答时不查', async () => {
  const fs = await import('node:fs');
  const src = fs.readFileSync(new URL('../core.mjs', import.meta.url), 'utf8');
  assert.match(src, /const owned = ownedBase && isBrowserHostPid\(state\.pid\);/);
});
