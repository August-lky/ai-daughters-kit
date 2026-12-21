// scripts/douyin-chat.mjs ensure：重启后私信自动回复的兜底核对（2026-10-31，stalechat）
// 只连本机假服务（随机端口），不碰 DSH 3080、不碰抖音专用 Edge、不碰真 chat-autostart.json。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'douyin-chat.mjs');
const ago = (ms) => new Date(Date.now() - ms).toISOString();

async function fakeDsh(chatState, onStart = () => ({ status: 200, body: {} })) {
  const calls = [];
  const reply = (req) => {
    if (req.method === 'GET' && req.url.endsWith('/state')) return { status: 200, body: { token: 'test-token', chat: chatState() } };
    if (req.method === 'POST' && req.url.endsWith('/chat/start')) return onStart();
    return { status: 404, body: {} };
  };
  const server = http.createServer((req, res) => {
    req.resume();
    req.on('end', () => {
      calls.push({ method: req.method, url: req.url, token: req.headers['x-douyin-settings-token'] });
      const { status, body } = reply(req);
      res.writeHead(status, { 'content-type': 'application/json' });
      res.end(JSON.stringify(body));
    });
  });
  await new Promise((resolve) => { server.listen(0, '127.0.0.1', resolve); });
  return { calls, base: `http://127.0.0.1:${server.address().port}/api/douyin-browser`, close: () => new Promise((resolve) => { server.close(resolve); }) };
}

function run(base, { wanted = true, timeoutMs = 1500, edgePort = 'skip' } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'douyin-chat-ensure-'));
  const autostart = path.join(dir, 'chat-autostart.json');
  if (wanted !== undefined) fs.writeFileSync(autostart, JSON.stringify({ wanted }));
  return new Promise((resolve) => {
    const child = spawn(process.execPath, [SCRIPT, 'ensure'], { env: { ...process.env, DOUYIN_BASE: base, DOUYIN_CHAT_AUTOSTART: autostart, DOUYIN_CHAT_TIMEOUT_MS: String(timeoutMs), DOUYIN_CHAT_POLL_MS: '50', DOUYIN_EDGE_PORT: edgePort } });
    let out = '';
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { out += d; });
    child.on('close', (code) => { fs.rmSync(dir, { recursive: true, force: true }); resolve({ code, out }); });
  });
}

test('主人停过（wanted:false）：不查、不开', async () => {
  const dsh = await fakeDsh(() => null);
  const { code, out } = await run(dsh.base, { wanted: false });
  await dsh.close();
  assert.equal(code, 0);
  assert.match(out, /主人停过/);
  assert.equal(dsh.calls.length, 0);
});

test('在跑、心跳新鲜：只看一眼，不发 /chat/start', async () => {
  const dsh = await fakeDsh(() => ({ running: true, worker: { alive: true, heartbeatFresh: true, heartbeatAt: ago(500), status: 'running' } }));
  const { code, out } = await run(dsh.base);
  await dsh.close();
  assert.equal(code, 0);
  assert.match(out, /在跑，心跳新鲜/);
  assert.ok(dsh.calls.every((c) => c.method === 'GET'));
});

test('旧锁心跳停了 5 分钟：带令牌发 /chat/start，接上后退出', async () => {
  let started = false;
  const dsh = await fakeDsh(
    () => started ? { running: true, worker: { alive: true, heartbeatFresh: true, heartbeatAt: ago(100), status: 'running' } } : { running: false, worker: { alive: false, pidAlive: true, stale: true, heartbeatFresh: false, heartbeatAt: ago(5 * 60_000), status: 'running' } },
    () => { started = true; return { status: 200, body: {} }; },
  );
  const { code, out } = await run(dsh.base);
  await dsh.close();
  assert.equal(code, 0, out);
  const posts = dsh.calls.filter((c) => c.method === 'POST');
  assert.equal(posts.length, 1);
  assert.equal(posts[0].token, 'test-token');
  assert.match(out, /旧锁心跳停了 300 秒/);
  assert.match(out, /在跑，心跳新鲜/);
});

test('锁的持有者活着、心跳才 20 秒：先等，不抢', async () => {
  const dsh = await fakeDsh(() => ({ running: false, starting: true, worker: { alive: true, heartbeatFresh: false, heartbeatAt: ago(20_000), status: 'starting' } }));
  const { code, out } = await run(dsh.base, { timeoutMs: 400 });
  await dsh.close();
  assert.equal(code, 1);
  assert.match(out, /等着/);
  assert.equal(dsh.calls.filter((c) => c.method === 'POST').length, 0);
});

test('没有回复进程、开始一直失败：只戳一次（45 秒内不重戳），超时报没接上和原因', async () => {
  const dsh = await fakeDsh(() => ({ running: false, worker: null }), () => ({ status: 500, body: { error: '请先保存核对后的白名单。' } }));
  const { code, out } = await run(dsh.base, { timeoutMs: 600 });
  await dsh.close();
  assert.equal(code, 1);
  assert.equal(dsh.calls.filter((c) => c.method === 'POST').length, 1);
  assert.match(out, /没接上（\/chat\/start 500：请先保存核对后的白名单。）/);
});

test('DSH 没起来：超时报没接上，不崩', async () => {
  const { code, out } = await run('http://127.0.0.1:1/api/douyin-browser', { timeoutMs: 300 });
  assert.equal(code, 1);
  assert.match(out, /没接上（DSH 还没应答/);
});

test('12-07 抖音 Edge 没开着（她没在刷）：不替她开私信，也不戳 /chat/start', async () => {
  const fake = await fakeDsh(() => ({ running: false }));
  try {
    const { code, out } = await run(fake.base, { edgePort: '1' });
    assert.equal(code, 0);
    assert.match(out, /Edge 没开着/);
    assert.equal(fake.calls.filter((c) => String(c.url).includes('/chat/start')).length, 0);
  } finally { await fake.close(); }
});

test('接线：restart-dsh.sh 在撤维护标记前跑 ensure', () => {
  const sh = fs.readFileSync(path.join(path.dirname(SCRIPT), 'restart-dsh.sh'), 'utf8');
  const ensureAt = sh.indexOf('node $ROOT/scripts/douyin-chat.mjs ensure');
  assert.ok(ensureAt > 0);
  assert.ok(ensureAt < sh.lastIndexOf('node $ROOT/scripts/maintenance.mjs off'));
  assert.ok(ensureAt > sh.indexOf('douyin-watch.mjs start'));
});
