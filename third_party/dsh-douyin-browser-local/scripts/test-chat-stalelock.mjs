// 私信锁心跳停了就当死锁（2026-10-31，stalechat）
// 只用临时目录和假浏览器（不连抖音专用 Edge，端口给 1），不碰真 state。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChatService } from '../chat-service.mjs';

const fakeBrowser = () => {
  const touched = [];
  const refuse = (name) => async () => { touched.push(name); throw new Error(`测试里不该碰浏览器：${name}`); };
  return { touched, port: 1, listContacts: refuse('listContacts'), readConversation: refuse('readConversation'), sendMessage: refuse('sendMessage') };
};
const fakeOutbound = { run: async () => { throw new Error('测试里不该发送'); } };

function makeService() {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-stalelock-'));
  const browser = fakeBrowser();
  const service = new ChatService({ browser, config: { apiKey: 'test-only' }, agent: {}, stateDir, outboundCoordinator: fakeOutbound });
  return { service, stateDir, browser };
}
const writeLock = (service, ageMs, extra = {}) => fs.writeFileSync(service.lockFile, JSON.stringify({ pid: process.pid, runId: 'old-run', heartbeatAt: new Date(Date.now() - ageMs).toISOString(), status: 'running', ...extra }));
const events = (service) => fs.existsSync(service.logFile) ? fs.readFileSync(service.logFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
const cleanup = ({ service, stateDir, browser }) => {
  clearInterval(service.heartbeat); service.heartbeat = null;
  assert.deepEqual(browser.touched, [], '没碰浏览器');
  fs.rmSync(stateDir, { recursive: true, force: true });
};

test('进程号活着、心跳 5 分钟没动：当死锁，worker 报 alive=false、stale=true', () => {
  const ctx = makeService();
  writeLock(ctx.service, 5 * 60_000);
  const worker = ctx.service.worker();
  assert.equal(worker.pidAlive, true);
  assert.equal(worker.alive, false);
  assert.equal(worker.stale, true);
  assert.equal(ctx.service.state().running, false, '状态页不再说在跑');
  cleanup(ctx);
});

test('死锁能被新入口接手，并记一笔 worker.stale_lock_cleared', () => {
  const ctx = makeService();
  writeLock(ctx.service, 5 * 60_000);
  ctx.service.acquire();
  const lock = JSON.parse(fs.readFileSync(ctx.service.lockFile, 'utf8'));
  assert.notEqual(lock.runId, 'old-run');
  assert.equal(lock.runId, ctx.service.runId);
  const cleared = events(ctx.service).find((event) => event.type === 'worker.stale_lock_cleared');
  assert.ok(cleared, '记了清死锁');
  assert.equal(cleared.runId, 'old-run');
  ctx.service.release();
  assert.equal(fs.existsSync(ctx.service.lockFile), false, '放锁后锁文件删掉');
  cleanup(ctx);
});

test('心跳新鲜（或才 30 秒）：照旧挡住，不抢正在跑的回复进程', () => {
  for (const age of [0, 30_000]) {
    const ctx = makeService();
    writeLock(ctx.service, age);
    assert.equal(ctx.service.worker().alive, true);
    assert.throws(() => ctx.service.acquire(), /另一个入口已经运行私信自动回复/);
    assert.equal(JSON.parse(fs.readFileSync(ctx.service.lockFile, 'utf8')).runId, 'old-run', '别人的锁没动');
    cleanup(ctx);
  }
});

test('进程号已经没了：跟原来一样直接接手', () => {
  const ctx = makeService();
  writeLock(ctx.service, 0, { pid: 2 ** 30 });
  assert.equal(ctx.service.worker().alive, false);
  ctx.service.acquire();
  assert.equal(JSON.parse(fs.readFileSync(ctx.service.lockFile, 'utf8')).runId, ctx.service.runId);
  ctx.service.release();
  cleanup(ctx);
});

test('heartbeatAt 读不出来时按锁文件修改时间算', () => {
  const ctx = makeService();
  writeLock(ctx.service, 0, { heartbeatAt: 'garbage' });
  assert.equal(ctx.service.worker().alive, true, '刚写的文件算新鲜');
  const old = new Date(Date.now() - 5 * 60_000);
  fs.utimesSync(ctx.service.lockFile, old, old);
  assert.equal(ctx.service.worker().stale, true);
  cleanup(ctx);
});

test('崩溃留下的 guard 超过 60 秒放掉；新鲜的 guard 照旧挡住', () => {
  const ctx = makeService();
  fs.writeFileSync(ctx.service.guardFile, JSON.stringify({ pid: process.pid, token: 'dead', createdAt: new Date().toISOString() }));
  assert.throws(() => ctx.service.control(() => 'ran'), (error) => error.code === 'CHAT_CONTROL_BUSY');
  const old = new Date(Date.now() - 2 * 60_000);
  fs.utimesSync(ctx.service.guardFile, old, old);
  assert.equal(ctx.service.control(() => 'ran'), 'ran');
  assert.equal(fs.existsSync(ctx.service.guardFile), false, '用完放掉');
  cleanup(ctx);
});

test('拿不到锁时记 service.start_failed（restart-dsh.sh 等的就是它）', async () => {
  const ctx = makeService();
  writeLock(ctx.service, 0);
  await assert.rejects(ctx.service.start({ schedule: false }), /另一个入口已经运行私信自动回复/);
  const failed = events(ctx.service).find((event) => event.type === 'service.start_failed');
  assert.ok(failed, '记了 start_failed');
  assert.match(failed.message, /另一个入口/);
  cleanup(ctx);
});

test('接线：自启动只对锁冲突再试，最多 4 次', () => {
  const src = fs.readFileSync(new URL('../dsh-plugin.mjs', import.meta.url), 'utf8');
  assert.match(src, /if \(attempt < 4 && \/另一个入口\/\.test\(message\)\) autostartChat\(attempt \+ 1\);/);
  assert.match(src, /if \(disposed \|\| !chatAutostart\.wanted\(\)\) return;/);
});
