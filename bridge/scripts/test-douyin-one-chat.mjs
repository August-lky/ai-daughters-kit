// 姐姐的抖音只留一个私信窗口（2026-11-06 老大：会误开两个）。假的调试口，不碰真的 Edge。
import assert from 'node:assert/strict';
import { Browser } from '../src/douyin/cdp.js';
import { ensureWindows, ensureEdge } from '../src/douyin/sister-edge.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const ORIGIN = 'https://test.invalid', CHAT = `${ORIGIN}/chat`;
const names = { watch: 'deepseek-douyin-test-watch', chat: 'deepseek-douyin-test-chat' };

/** 假浏览器：pages [{ id, url, name, hang }]，hang 的页面不回 window.name。 */
function fakeBrowser(pages) {
  const sessions = new Map();
  let seq = 0;
  const ws = {
    listeners: {},
    addEventListener(type, fn) { (this.listeners[type] ||= []).push(fn); },
    onmessage: null,
    close() {},
    send(raw) {
      const { id, method, params, sessionId } = JSON.parse(raw);
      const reply = (result) => setImmediate(() => ws.onmessage({ data: JSON.stringify({ id, result }) }));
      const page = pages.find((p) => p.id === sessions.get(sessionId));
      if (method === 'Target.getTargets') return reply({ targetInfos: pages.map((p) => ({ targetId: p.id, type: 'page', url: p.url })) });
      if (method === 'Target.attachToTarget') { const s = `s${++seq}`; sessions.set(s, params.targetId); return reply({ sessionId: s }); }
      if (method === 'Target.createTarget') { const p = { id: `new${++seq}`, url: params.url, name: '' }; pages.push(p); return reply({ targetId: p.id }); }
      if (method === 'Target.closeTarget') { pages.splice(pages.findIndex((p) => p.id === params.targetId), 1); return reply({ success: true }); }
      if (method === 'Page.navigate') { page.url = params.url; setImmediate(() => ws.onmessage({ data: JSON.stringify({ method: 'Page.loadEventFired', sessionId, params: {} }) })); return reply({}); }
      if (method === 'Runtime.evaluate') {
        if (page.hang) return undefined; // 不回话，等超时
        const e = params.expression;
        if (e === 'window.name') return reply({ result: { value: page.name } });
        if (e === 'location.href') return reply({ result: { value: page.url } });
        const m = /^window\.name = (.+)$/.exec(e);
        if (m) { page.name = JSON.parse(m[1]); return reply({ result: { value: page.name } }); }
        return reply({ result: { value: null } });
      }
      return reply({});
    }
  };
  return new Browser(ws, { host: '127.0.0.1', port: 1 });
}
const run = (pages) => ensureWindows({ port: 1, names: { chat: names.chat }, watchName: names.watch, origin: ORIGIN, connect: async () => fakeBrowser(pages) });
const chats = (pages) => pages.filter((p) => p.url === CHAT);

{
  const pages = [{ id: 'a', url: CHAT, name: names.chat }];
  const r = await run(pages);
  assert.equal(r.chat.created, false); assert.equal(pages.length, 1);
  ok('名字在：不开新的');
}
{
  const pages = [{ id: 'a', url: CHAT, name: '' }];
  const r = await run(pages);
  assert.equal(r.chat.adopted, true, '认回来'); assert.equal(pages.length, 1, '没多开'); assert.equal(pages[0].name, names.chat, '名字补上');
  ok('名字丢了但在消息页：认回来，不多开');
}
{
  const pages = [{ id: 'a', url: CHAT, name: names.chat }, { id: 'b', url: CHAT, name: '' }, { id: 'c', url: CHAT, name: names.chat }];
  const r = await run(pages);
  assert.equal(r.chat.closedExtra, 2); assert.deepEqual(pages.map((p) => p.id), ['a']);
  ok('已经多出来的：只留一个');
}
{
  const pages = [{ id: 'a', url: CHAT, name: names.chat }, { id: 'w', url: CHAT, name: names.watch }, { id: 'h', url: `${ORIGIN}/?recommend=1`, name: '' }];
  await run(pages);
  assert.deepEqual(pages.map((p) => p.id), ['a', 'w', 'h'], '刷视频窗口哪怕停在消息页也不关；别的页面不动');
  ok('不关刷视频窗口和别的页面');
}
{
  const pages = [{ id: 'h', url: CHAT, name: names.chat, hang: true }];
  await assert.rejects(run(pages), /没回话，这轮先不新开/);
  assert.equal(pages.length, 1, '卡住的页面在，这轮不新开');
  ok('页面卡住：这轮不开（原来这里会多开一个）');
}
{
  const pages = [{ id: 'x', url: 'about:blank', name: '' }];
  const r = await run(pages);
  assert.equal(r.chat.created, true, '真没有才开'); assert.equal(chats(pages).length, 1, '开出来去消息页');
  assert.equal(chats(pages)[0].name, names.chat);
  ok('真没有私信窗口：开一个，去消息页');
}
{
  let spawned = 0, asks = 0;
  const flaky = async () => { asks += 1; return asks === 2; }; // 第一次没回话，第二次回了
  const r = await ensureEdge({ port: 1, profile: 'x', aliveImpl: flaky, spawnImpl: () => { spawned += 1; return {}; } });
  assert.deepEqual([r.started, spawned], [false, 0], 'Edge 开着只是一时没回话：不再起一次');
  ok('Edge 一时没回话：不重复启动');
}

console.log(`全部通过：${passed} 组`);
