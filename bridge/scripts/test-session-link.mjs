// 会话互通（plugins/dsh-session-link + src/session-link.js）：只认本机 + 令牌；不活的 / 闲着的不投；同一条只投一次；
// 挑句子只挑别处的、这一轮以后的、她自己 / 老大 / 姐姐的、没看过没投过的；桥接连不上就当没投。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { createSessionLinkRoute, tokenReader, linkMessage, PREFIX } from '../plugins/dsh-session-link/lib/route.js';
import { createSessionLink, ensureLinkToken, pickLiveRows, liveSyncText, liveSyncId } from '../src/session-link.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'session-link-'));

// 假的 DSH 会话：记下 inject / steer 收到的消息
const fakeAgent = (status = 'running') => {
  const got = [];
  return { status, got, inbox: { nextTurn: [], nextStep: [] }, inject: (m) => got.push(['inject', m]), steer: (m) => got.push(['steer', m]) };
};

// 1. 令牌文件：新建 64 位十六进制、再调还是同一个；插件那头读得到
const token = ensureLinkToken(dir);
assert.match(token, /^[a-f0-9]{64}$/);
assert.equal(ensureLinkToken(dir), token);
const read = tokenReader(path.join(dir, 'session-link-token'));
assert.equal(read(), token);
assert.equal(tokenReader(path.join(dir, 'nope'))(), '', '没有令牌文件就是空令牌');
ok('令牌文件：新建一次、之后复用；插件读同一个文件，读不到就拒');

// 2. 插件 HTTP 口：真起一个本机服务，桥接那头的 createSessionLink 去调
const agents = new Map([['s-run', fakeAgent('running')], ['s-idle', fakeAgent('idle')]]);
const route = createSessionLinkRoute({ getAgent: (id) => agents.get(id), readToken: read });
assert.equal(route.kind, 'prefix'); assert.equal(route.path, PREFIX);
const server = http.createServer((req, res) => route.handler(req, res));
await new Promise((r) => server.listen(0, '127.0.0.1', r));
const base = `http://127.0.0.1:${server.address().port}${PREFIX}`;
try {
  const link = createSessionLink({ baseUrl: base, token });
  assert.equal((await link.state()).ok, true);
  const bad = createSessionLink({ baseUrl: base, token: 'f'.repeat(64) });
  assert.equal((await bad.deliver({ sessionId: 's-run', id: 'x1', text: 'hi' })).delivered, false, '令牌不对不投');
  assert.equal(agents.get('s-run').got.length, 0);
  // fetch 不让改 host 头，用 http.request（DNS 重绑定那种：连的是本机，host 写的是别的域名）
  const wrongHost = await new Promise((resolve, reject) => {
    const q = http.request(`${base}/state`, { headers: { host: 'evil.example', 'x-session-link-token': token } }, (res) => { res.resume(); resolve(res.statusCode); });
    q.on('error', reject); q.end();
  });
  assert.equal(wrongHost, 403, '不是本机来源不认');
  const fromPage = await fetch(`${base}/state`, { headers: { origin: 'http://127.0.0.1:3080', 'x-session-link-token': token } }).then((r) => r.status);
  assert.equal(fromPage, 403, '网页里发来的不认');
  ok('插件口：令牌不对、不是本机、网页发来的一律拒');

  let r = await link.deliver({ sessionId: 's-gone', id: 'a1', text: '别处的话' });
  assert.deepEqual([r.delivered, r.reason], [false, 'not-live'], '会话不活不投');
  r = await link.deliver({ sessionId: 's-idle', id: 'a2', text: '别处的话', onlyIfRunning: true });
  assert.deepEqual([r.delivered, r.reason], [false, 'idle'], '闲着的不投（醒来时看摘要）');
  assert.equal(agents.get('s-idle').got.length, 0);
  ok('不活的、闲着的都不投，留给醒来时的【你只有一个】');

  r = await link.deliver({ sessionId: 's-run', id: 'a3', text: '【别处的你 · 刚刚】\n▸ 小房子\n  [01:02] 你：晚安', summary: '别处刚有 1 句' });
  assert.equal(r.delivered, true);
  const [[mode, msg]] = agents.get('s-run').got;
  assert.equal(mode, 'inject', '默认 inject：不叫醒');
  assert.equal(msg.id, 'session-link:a3');
  assert.equal(msg.role, 'user');
  assert.deepEqual(msg.source, { kind: 'session-link', form: 'notice', summary: '别处刚有 1 句' });
  assert.ok(Object.isFrozen(msg) && Object.isFrozen(msg.content[0]), '消息冻结（DSH 要求不可变）');
  r = await link.deliver({ sessionId: 's-run', id: 'a3', text: '再来一次' });
  assert.equal(r.duplicate, true); assert.equal(agents.get('s-run').got.length, 1, '同一个 id 只投一次');
  r = await link.deliver({ sessionId: 's-run', id: 'urgent1', text: '急事', mode: 'steer' });
  assert.equal(agents.get('s-run').got[1][0], 'steer', '急事走 steer');
  ok('投进正在跑的会话：inject、消息冻结、同一条只投一次；急事 steer');

  const bodyBad = await fetch(`${base}/deliver`, { method: 'POST', headers: { 'x-session-link-token': token }, body: JSON.stringify({ sessionId: 's-run', id: 'has space', text: 'x' }) }).then((r) => r.status);
  assert.equal(bodyBad, 400);
  const tooLong = await fetch(`${base}/deliver`, { method: 'POST', headers: { 'x-session-link-token': token }, body: JSON.stringify({ sessionId: 's-run', id: 'long', text: 'x'.repeat(4001) }) }).then((r) => r.status);
  assert.equal(tooLong, 400);
  const nullBody = await fetch(`${base}/deliver`, { method: 'POST', headers: { 'x-session-link-token': token }, body: 'null' }).then((r) => r.status);
  assert.equal(nullBody, 400, 'body 是 null 回 400，不是 500');
  const wideToken = await fetch(`${base}/state`, { headers: { 'x-session-link-token': encodeURIComponent('令'.repeat(64)) } }).then((r) => r.status);
  assert.equal(wideToken, 403);
  // 投递抛错时 id 不作废：再投一次照样投（审查 10-31）
  let boom = true;
  agents.set('s-boom', { status: 'running', inbox: { nextTurn: [], nextStep: [] }, inject: () => { if (boom) { boom = false; throw new Error('销毁中'); } } });
  assert.equal((await link.deliver({ sessionId: 's-boom', id: 'retry1', text: 'x' })).delivered, false);
  const again = await link.deliver({ sessionId: 's-boom', id: 'retry1', text: 'x' });
  assert.equal(again.delivered, true); assert.equal(again.duplicate, undefined);
  ok('输入不对（id 带空格、内容超 4000 字、body 是 null）拒；投递抛错时 id 不作废');
} finally { server.close(); }

// 3. DSH 没起 / 插件没装：桥接当没投，不抛
const down = createSessionLink({ baseUrl: 'http://127.0.0.1:1/api/session-link', token, timeoutMs: 500 });
assert.deepEqual([(await down.deliver({ sessionId: 's', id: 'z', text: 't' })).delivered], [false]);
ok('DSH 连不上：当没投，不影响她说话');

// 4. 挑句子
const t0 = 1_800_000_000_000;
const row = (key, dt, extra) => ({ key, at: t0 + dt, sig: `${key}|${t0 + dt}`, line: `[x] ${extra.self ? '你' : '谁'}：${dt}`, self: false, owner: false, sister: false, ...extra });
const rows = [
  row('group:1', -60_000, { self: true }),             // 这一轮之前的
  row('group:1', 10_000, { self: true }),              // 她自己在别处说的 ✓
  row('group:1', 11_000, {}),                          // 群友说的 ✗
  row('group:house', 12_000, { sister: true }),        // 姐姐 ✓
  row('private:owner', 13_000, { owner: true }),       // 老大 ✓
  row('private:me', 14_000, { self: true }),           // 当前会话自己 ✗
  row('group:1', 15_000, { self: true })               // 醒来时已经看过 ✗
];
const picked = pickLiveRows(rows, { currentKey: 'private:me', since: t0, seenSigs: new Set([rows[6].sig]), sentSigs: new Set() });
assert.deepEqual(picked.map((r) => r.at - t0), [10_000, 12_000, 13_000]);
assert.deepEqual(pickLiveRows(rows, { currentKey: 'private:me', since: t0, seenSigs: null, sentSigs: new Set(picked.map((r) => r.sig)) }).map((r) => r.at - t0), [15_000], '这一轮投过的不再投');
const many = Array.from({ length: 10 }, (_, i) => row('group:1', 1000 + i, { self: true }));
assert.equal(pickLiveRows(many, { currentKey: 'x', since: t0 }).length, 6, '一次最多 6 句');
const text = liveSyncText(picked, (k) => `地方${k}`);
assert.match(text, /^【别处的你 · 刚刚】/);
assert.match(text, /▸ 地方group:1\n  \[x\] 你：10000/);
assert.match(text, /私聊里的事照旧是私事/);
assert.equal(liveSyncId('sid', picked), liveSyncId('sid', picked), '同一批句子 id 一样（重试不重复）');
assert.match(liveSyncId('sid', picked), /^live:sid:[a-f0-9]{16}$/);
ok('挑句子：别处的、这一轮以后的、她 / 老大 / 姐姐说的、没看过没投过的，一次最多 6 句');

// 5. 接线
const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const shared = bridge.slice(bridge.indexOf('function buildSharedMemoryV2'), bridge.indexOf('// ── 会话互通'));
assert.ok(shared.includes('sharedRowViewV2(b.key, m)'), '【你只有一个】和会话互通用同一个 sig');
const live = bridge.slice(bridge.indexOf('async function liveSyncStepV2'), bridge.indexOf('const liveSyncTimer'));
assert.ok(live.includes("mode: 'inject'") && live.includes('onlyIfRunning: true'), '只 inject、只投正在跑的');
assert.ok(live.includes('seenSigs?.add(p.sig)'), '投过的记进醒来时的已看过');
assert.ok(live.includes('collectors.has(sid)'), '只看正在一轮里的会话');
assert.ok(live.includes('boardLine(ROOT') && live.includes('since: turnAt') && live.includes('st.boardSeen = merged'), '小黑板只递这一轮以后新写的，递过的醒来不再带');
assert.ok(live.includes("currentMode !== 'reserved2'"), '只在二代模式跑（别的模式文字会自动发出去）');
assert.ok(linkMessage({ id: 'q', text: 'x'.repeat(300) }).source.summary.length <= 120, '一行摘要不超过 DSH 的 120 字');
ok('接线：同一个 sig、只 inject 正在跑的、投过的醒来不重复');

fs.rmSync(dir, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
