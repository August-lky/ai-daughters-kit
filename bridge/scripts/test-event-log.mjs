// src/event-log.js（事件日志客户端）的测试：假服务 + 临时 spool，不连真的记忆服务、不写 state/。
// 覆盖：参数不合格被丢且永不抛错、who 映射、文字截断、logEvent 不阻塞（服务挂着不回话也是）、
//       服务不在时写进 spool、服务回来后补发、eid 去重靠得住（补发不会变成两条）、退出时缓冲写进 spool。
// 单独跑：node scripts/test-event-log.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { logEvent, flushEventLog, configureEventLog, eventLogStats, MAX_TEXT_CHARS } from '../src/event-log.js';

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'event-log-test-'));
const spool = path.join(tmp, 'state', 'event-spool.jsonl');
let passed = 0;
const ok = (msg) => { passed += 1; console.log(`✅ ${msg}`); };
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const readSpool = () => (fs.existsSync(spool) ? fs.readFileSync(spool, 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

/** 假的记忆服务：记下收到的事件；mode 控制它怎么答。 */
function fakeServer() {
  const got = [];
  const state = { mode: 'ok', hits: 0 };
  const srv = http.createServer((req, res) => {
    const chunks = [];
    req.on('data', (c) => chunks.push(c));
    req.on('end', () => {
      state.hits += 1;
      if (state.mode === 'hang') return;                                  // 不回话
      if (state.mode === '503') { res.writeHead(503); res.end('{}'); return; }
      if (state.mode === '404') { res.writeHead(404); res.end('{}'); return; }
      const body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
      assert.equal(req.method, 'POST');
      assert.equal(req.url, '/events');
      for (const e of body.events) got.push(e);
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ ok: true, queued: body.events.length }));
    });
  });
  return new Promise((resolve) => srv.listen(0, '127.0.0.1', () => resolve({ srv, got, state, port: srv.address().port })));
}

const srv = await fakeServer();
configureEventLog({ host: '127.0.0.1', port: srv.port, spool, flushMs: 15, timeoutMs: 300, retryMs: 120, batch: 50 });

try {
  // ── 1. 参数不合格：丢掉、不抛错 ───────────────────────────────────────────
  for (const bad of [undefined, null, 42, 'x', {}, { who: 'fish' }, { kind: 'msg_in' }, { who: 'nobody', kind: 'msg_in' }, { who: 'fish', kind: 'bad kind' }]) {
    assert.doesNotThrow(() => logEvent(bad));
    assert.equal(logEvent(bad), false);
  }
  const circular = {}; circular.self = circular;
  assert.doesNotThrow(() => logEvent({ who: 'fish', kind: 'note', text: 'x', meta: circular, hormone: { n: 1n } }), '循环引用 / BigInt 也不抛错');
  await flushEventLog();
  const odd = srv.got.find((e) => e.text === 'x');
  assert.ok(odd && odd.meta === undefined && odd.hormone === undefined, '带不进去的 meta / hormone 只丢那一项，事件照记');
  ok('参数不合格返回 false、不抛错；循环引用 / BigInt 的 meta 只丢那一项');

  // ── 2. who 映射、at、截断 ───────────────────────────────────────────────
  srv.got.length = 0;
  logEvent({ who: 'fish', kind: 'msg_in', chat: 'group:1', at: 1700000000123, text: 'hi', meta: { a: 1 }, hormone: { stress: 0.2 } });
  logEvent({ who: 'sister', kind: 'msg_out', text: '长'.repeat(MAX_TEXT_CHARS * 3) });
  logEvent({ who: 'whale', kind: 'tool', at: 'bad', text: 'ok', meta: { big: 'y'.repeat(50_000) } });
  await flushEventLog();
  const [a, b, c] = srv.got;
  assert.deepEqual([a.owner, a.kind, a.chat, a.at, a.text, a.meta, a.hormone], ['whale', 'msg_in', 'group:1', 1700000000123, 'hi', { a: 1 }, { stress: 0.2 }]);
  assert.match(a.eid, /^[0-9a-f-]{36}$/);
  assert.equal(b.owner, 'sister');
  assert.equal(b.text.length, MAX_TEXT_CHARS, '单条文字截断');
  assert.equal(c.owner, 'whale');
  assert.ok(Math.abs(c.at - Date.now()) < 5000, 'at 不合理就用现在');
  assert.equal(c.meta.truncated, true, '过大的 meta 换成截断说明');
  assert.equal(new Set(srv.got.map((e) => e.eid)).size, 3, '每条一个 eid');
  ok('who: fish→whale / sister；at 缺省用现在；text 截断；过大的 meta 截断；每条自带 eid');

  // ── 3. 不阻塞：服务挂着不回话，logEvent 照样微秒级返回 ─────────────────────────
  srv.got.length = 0;
  srv.state.mode = 'hang';
  const t0 = process.hrtime.bigint();
  for (let i = 0; i < 200; i += 1) logEvent({ who: 'fish', kind: 'msg_in', chat: 'private:1', text: `hang-${i}` });
  const ms = Number(process.hrtime.bigint() - t0) / 1e6;
  assert.ok(ms < 100, `200 次 logEvent 用了 ${ms.toFixed(1)}ms，应该几乎不花时间`);
  await flushEventLog();                                                   // 超时后这批进 spool
  const afterHang = readSpool();
  assert.equal(afterHang.filter((e) => e.text.startsWith('hang-')).length, 200, '服务不回话：超时后整批写进 spool');
  ok(`不阻塞：服务不回话时 200 次 logEvent 共 ${ms.toFixed(1)}ms，超时的整批进了 spool`);

  // ── 4. 服务回来：新事件发送成功 → 顺手把 spool 补发出去 ────────────────────────
  srv.state.mode = 'ok';
  // 2026-12-02 跟上：原来固定等 250ms。机器忙时，前面挂住的请求晚到的超时会把「服务不在」再续一次 retryMs，
  // 这条就进了 spool 没发出去（三次里挂一次）。改成等到真的不算「不在」了再发，发完最多再等 3 秒收到。
  for (let i = 0; i < 100 && eventLogStats().down; i += 1) await sleep(50);
  await sleep(150);                                                        // 过了 retryMs
  logEvent({ who: 'sister', kind: 'msg_in', chat: 'private:2', text: 'after-recovery' });
  await flushEventLog();
  for (let i = 0; i < 30 && !srv.got.some((e) => e.text === 'after-recovery'); i += 1) { await sleep(100); await flushEventLog(); }
  const texts = srv.got.map((e) => e.text);
  assert.ok(texts.includes('after-recovery'), '服务回来以后新事件发得出去');
  const replayed = texts.filter((t) => t.startsWith('hang-'));
  assert.equal(new Set(replayed).size, 200, 'spool 里的 200 条全部补发到了');
  assert.equal(readSpool().length, 0, '补发完 spool 清空');
  assert.ok(!fs.existsSync(`${spool}.draining`));
  ok('服务回来后补发 spool：200 条全到，spool 清空');

  // ── 5. eid 去重靠得住：服务收到的同一个 eid 就是同一条（服务端按 eid 去重）；补发没丢也没变成新的 eid ─────────────
  const hangEids = srv.got.filter((e) => e.text.startsWith('hang-')).map((e) => e.eid);
  const spooledEids = afterHang.filter((e) => e.text.startsWith('hang-')).map((e) => e.eid);
  assert.deepEqual([...new Set(hangEids)].sort(), [...new Set(spooledEids)].sort(), '补发出去的 eid 和当初写进 spool 的一模一样');
  assert.equal(new Set(hangEids).size, 200);
  ok('补发的记录保留原来的 eid（服务端按 eid 去重，补发不会变成两条）');

  // ── 6. 服务是老版本（404）或忙（503）：当作暂时不通，进 spool，不丢 ─────────────────
  for (const mode of ['404', '503']) {
    srv.got.length = 0;
    srv.state.mode = mode;
    logEvent({ who: 'fish', kind: 'note', text: `mode-${mode}` });
    await flushEventLog();
    assert.ok(readSpool().some((e) => e.text === `mode-${mode}`), `${mode}：进 spool`);
    srv.state.mode = 'ok';
    await sleep(200);
    await flushEventLog();
    assert.ok(srv.got.some((e) => e.text === `mode-${mode}`), `${mode}：服务好了以后补发`);
    assert.equal(readSpool().length, 0);
  }
  ok('404（服务还是老版本）/ 503（忙）：进 spool，服务好了以后补发');

  // ── 7. 端口上根本没有服务（连接被拒）：快速失败进 spool，调用方无感 ──────────────────
  const dead = http.createServer(); await new Promise((r) => dead.listen(0, '127.0.0.1', r));
  const deadPort = dead.address().port; await new Promise((r) => dead.close(r));
  configureEventLog({ port: deadPort });
  const t1 = Date.now();
  logEvent({ who: 'fish', kind: 'msg_in', text: 'nobody-home' });
  await flushEventLog();
  assert.ok(Date.now() - t1 < 1500);
  assert.ok(readSpool().some((e) => e.text === 'nobody-home'));
  assert.ok(eventLogStats().failures >= 1);
  ok('连接被拒：快速失败，进 spool');

  // ── 8. 进程退出时缓冲里还没发出去的，同步写进 spool ───────────────────────────────
  fs.rmSync(spool, { force: true });
  const here = fileURLToPath(new URL('../src/event-log.js', import.meta.url));
  const child = spawnSync(process.execPath, ['--input-type=module', '-e', `
    import { logEvent, configureEventLog } from ${JSON.stringify(`file:///${here.replaceAll('\\', '/')}`)};
    configureEventLog({ port: ${deadPort}, spool: ${JSON.stringify(spool)}, flushMs: 60000 });
    logEvent({ who: 'sister', kind: 'note', text: 'exit-flush' });
  `], { encoding: 'utf8' });
  assert.equal(child.status, 0, child.stderr);
  assert.ok(readSpool().some((e) => e.text === 'exit-flush' && e.owner === 'sister'));
  ok('进程退出时缓冲里没发出的事件同步写进 spool');

  console.log(`\n全部通过：${passed} 项`);
} catch (error) {
  console.error(error);
  process.exitCode = 1;
} finally {
  srv.srv.close();
  fs.rmSync(tmp, { recursive: true, force: true });
  process.exit(process.exitCode ?? 0);
}
