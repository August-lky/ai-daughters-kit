// 抖音页面看门：超线才刷新；她在刷视频 / 在忙 / 私信在回都不动；调试口连不上就什么都不做。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { recycleEdge, readChatWanted, reloadReason, checkDouyinPages, maybeRecycleEdge, withChatPaused, DEFAULT_DOUYIN_WATCHDOG, sleepEdgeStep, closeDouyinEdge, openDouyinEdge } from '../src/douyin-page-watchdog.js';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

{
  const c = DEFAULT_DOUYIN_WATCHDOG;
  assert.equal(reloadReason({ nodes: 14420, heapMB: 366 }, c), null);
  assert.match(reloadReason({ nodes: 12_005_759, heapMB: 2395 }, c), /元素 1201 万/);
  assert.match(reloadReason({ nodes: 5000, heapMB: 2000 }, c), /JS 内存/);
  ok('超线才算：1200 万元素 / 2GB 内存要刷，1.4 万元素不刷');
}

{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dyw-'));
  const cfg = { ...DEFAULT_DOUYIN_WATCHDOG, watchLock: path.join(dir, 'watch-loop.lock') };
  // 调试口连不上
  const none = await checkDouyinPages({ cfg, fetchImpl: async () => { throw new Error('ECONNREFUSED'); } });
  assert.deepEqual(none, []);
  // 没有抖音页面（只有新标签页）就不连 WebSocket
  const noDy = await checkDouyinPages({ cfg, fetchImpl: async () => ({ json: async () => [{ type: 'page', url: 'edge://newtab/' }] }) });
  assert.deepEqual(noDy, []);
  ok('浏览器没开 / 没有抖音页：什么都不做');
}

{
  // port:1 + 假的 kill：万一走进重开流程，也碰不到真的抖音 Edge（10-26 这里漏了一次，测试把真 Edge 杀了）
  const cfg = { ...DEFAULT_DOUYIN_WATCHDOG, port: 1 };
  const kill = async () => { throw new Error('这组用例不该走到重开'); };
  const logs = [];
  const log = (l) => logs.push(l);
  const notBusyChat = async () => ({ json: async () => ({ chat: { busy: false } }) });
  const busyChat = async () => ({ json: async () => ({ chat: { busy: true } }) });
  const t0 = 1_800_000_000_000;
  const r1 = await maybeRecycleEdge({ cfg, kill, memGB: async () => 1.7, fetchImpl: notBusyChat, log, now: t0 });
  assert.deepEqual(r1, { recycled: false, overSince: 0 }, '没到线不动');
  const r2 = await maybeRecycleEdge({ cfg, kill, memGB: async () => 12, isBusy: () => true, fetchImpl: notBusyChat, log, now: t0 });
  assert.deepEqual(r2, { recycled: false, overSince: t0 }, '她在忙先等，记下第一次到线的时间');
  const r3 = await maybeRecycleEdge({ cfg, kill, memGB: async () => 12, fetchImpl: busyChat, log, overSince: t0, now: t0 + 30e3 });
  assert.deepEqual(r3, { recycled: false, overSince: t0 }, '私信在回、还没等满 1 分钟，接着等');
  const r4 = await maybeRecycleEdge({ cfg, kill, memGB: async () => 0, fetchImpl: notBusyChat, log, now: t0 });
  assert.deepEqual(r4, { recycled: false, overSince: 0 }, '读不到内存不动');
  assert.equal(logs.length, 2, '等她的两次都记了一笔');
  ok('整个重开：没到线、读不到内存不动；她在忙、私信在回最多等 1 分钟');
}

{
  // 到线（正好 5GB 也算）就重开：等满 3 分钟她还在忙也照样重开；正常关完剩下的进程强制结束，核对到一个不剩
  const cfg = { ...DEFAULT_DOUYIN_WATCHDOG, port: 1, chatAutostartFile: path.join(os.tmpdir(), 'dyw-none-autostart.json') };
  const posts = [];
  const fakeFetch = async (url, opts = {}) => {
    if (opts.method === 'POST') { posts.push(url.replace(/^.*douyin-browser/, '')); return { ok: true, json: async () => ({}) }; }
    if (/\/state$/.test(url)) return { ok: true, json: async () => ({ token: 't', chat: { running: true, busy: true }, watch: { running: false } }) };
    throw new Error('没有 Edge');
  };
  const logs = [];
  let kills = 0;
  const kill = async () => (++kills === 1 ? 3 : 0); // 第一次还剩 3 个，第二次清干净
  const realSetTimeout = globalThis.setTimeout;
  globalThis.setTimeout = (fn) => realSetTimeout(fn, 0); // 跳过等待
  try {
    const t0 = 1_800_000_000_000;
    const r = await maybeRecycleEdge({ cfg, memGB: async () => 5, isBusy: () => true, fetchImpl: fakeFetch, kill, log: (l) => logs.push(l), overSince: t0, now: t0 + 60e3 });
    assert.deepEqual(r, { recycled: true, overSince: 0 });
  } finally { globalThis.setTimeout = realSetTimeout; }
  assert.equal(kills, 2, '剩下的进程强制结束，没清干净再来一次');
  assert.deepEqual(posts, ['/chat/stop', '/chat/start'], '先停私信，重开后接上');
  assert.match(logs[0], /5GB.*等了 1 分钟她还在忙，照样全部关掉重开/);
  assert.ok(!logs.some((l) => /还剩/.test(l)), '清干净了就不报');
  ok('到 5GB：等满 1 分钟照样重开，进程强制清干净，私信接上');
}

{
  // 刷新页面前后：私信开着先停、刷完再开；没开就直接刷，不碰私信
  const cfg = { ...DEFAULT_DOUYIN_WATCHDOG, settingsUrl: 'http://127.0.0.1:1/api/douyin-browser/state', chatAutostartFile: path.join(fs.mkdtempSync(path.join(os.tmpdir(), 'dyw-pause-')), 'chat-autostart.json') };
  const make = (running) => {
    const calls = [];
    let on = running;
    const fetchImpl = async (url, init) => {
      const p = new URL(url).pathname.replace('/api/douyin-browser', '');
      if (init?.method === 'POST') { calls.push(p); if (p === '/chat/stop') on = false; if (p === '/chat/start') on = true; return { ok: true }; }
      return { json: async () => ({ token: 't', chat: { running: on, busy: false } }) };
    };
    return { calls, fetchImpl };
  };
  const a = make(true);
  const order = [];
  await withChatPaused({ cfg, fetchImpl: a.fetchImpl, wait: async () => {} }, async () => { order.push([...a.calls]); });
  assert.deepEqual(order[0], ['/chat/stop'], '刷新时私信已经停了');
  assert.deepEqual(a.calls, ['/chat/stop', '/chat/start'], '刷完接上私信');
  const b = make(false);
  let ran = false;
  await withChatPaused({ cfg, fetchImpl: b.fetchImpl, wait: async () => {} }, async () => { ran = true; });
  assert.ok(ran && b.calls.length === 0, '私信没开就不碰');
  const c = make(true);
  await assert.rejects(withChatPaused({ cfg, fetchImpl: c.fetchImpl, wait: async () => {} }, async () => { throw new Error('reload 超时'); }));
  assert.deepEqual(c.calls, ['/chat/stop', '/chat/start'], '刷新失败也把私信开回来');
  ok('刷新页面：私信开着先停再开（10-26 18:49 直接刷新把两个联系人弄暂停了），失败也接上');
}

// 2026-11-05（dywatch）：重开时 /chat/stop 把自启开关写成 false，重开失败也要写回原值。全程假 fetch / 假 kill / port:1 / 临时开关文件。
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dyw-auto-'));
  const file = path.join(dir, 'chat-autostart.json');
  const run = async (before, { startOk, throwAtKill = false }) => {
    fs.writeFileSync(file, JSON.stringify({ wanted: before }));
    const cfg = { ...DEFAULT_DOUYIN_WATCHDOG, port: 1, chatAutostartFile: file };
    const fakeFetch = async (url, opts = {}) => {
      if (opts.method === 'POST') {
        if (/chat\/stop$/.test(url)) fs.writeFileSync(file, JSON.stringify({ wanted: false })); // 插件的 stopChat 会这样写
        if (/chat\/start$/.test(url) && startOk) fs.writeFileSync(file, JSON.stringify({ wanted: true }));
        return { ok: true, json: async () => ({}) };
      }
      if (/\/state$/.test(url)) return { ok: true, json: async () => ({ token: 't', chat: { running: true, busy: false }, watch: { running: false } }) };
      throw new Error('没有 Edge');
    };
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);
    try { await recycleEdge({ cfg, fetchImpl: fakeFetch, kill: async () => { if (throwAtKill) throw new Error('boom'); return 0; } }); } catch { /* 期望的 */ } finally { globalThis.setTimeout = realSetTimeout; }
    return JSON.parse(fs.readFileSync(file, 'utf8')).wanted;
  };
  assert.equal(await run(true, { startOk: false }), true, '重开后 /chat/start 一直不成功：开关写回 true');
  assert.equal(await run(true, { startOk: false, throwAtKill: true }), true, '重开中途出错：也写回');
  assert.equal(await run(false, { startOk: false }), false, '原来就是 false 不乱改');
  assert.equal(readChatWanted(path.join(dir, '没有这个文件')), null);
  passed += 1;
  console.log('✅ 重开失败 / 出错：私信自启开关恢复成重开前的值');
}

// 2026-11-05 晚（chatkeep）：重开后按私信开关把私信页挂回来；不再 /browser/open 开出刷视频页。假 fetch / 假 kill / port:1 / 临时开关文件。
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dyw-keep-'));
  const file = path.join(dir, 'chat-autostart.json');
  const run = async (wanted) => {
    fs.writeFileSync(file, JSON.stringify({ wanted }));
    const posts = [];
    let on = false;
    const fakeFetch = async (url, opts = {}) => {
      if (opts.method === 'POST') { posts.push(url.replace(/^.*douyin-browser/, '')); if (/chat\/start$/.test(url)) on = true; return { ok: true, json: async () => ({}) }; }
      if (/\/state$/.test(url)) return { ok: true, json: async () => ({ token: 't', chat: { running: on, busy: false }, watch: { running: false } }) };
      throw new Error('没有 Edge');
    };
    const realSetTimeout = globalThis.setTimeout;
    globalThis.setTimeout = (fn) => realSetTimeout(fn, 0);
    try { await recycleEdge({ cfg: { ...DEFAULT_DOUYIN_WATCHDOG, port: 1, chatAutostartFile: file }, fetchImpl: fakeFetch, kill: async () => 0 }); } finally { globalThis.setTimeout = realSetTimeout; }
    return posts;
  };
  assert.deepEqual(await run(true), ['/chat/start'], '私信卡着没在跑、开关是开：重开后也开私信');
  assert.deepEqual(await run(false), [], '私信开关是关、没在刷：什么都不开，不开出刷视频页');
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  assert.ok(bridge.includes('cfg.douyinWatchdog?.closeWhenAsleep !== true) return;'), '睡着默认不关 Edge');
  passed += 1;
  console.log('✅ 重开后私信页挂回来；睡着默认不关 Edge');
}

// 2026-11-05：刷新页面那条路（withChatPaused）的 /chat/stop 也会把自启开关写成 false，要写回。假 fetch / 临时开关文件。
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dyw-pause2-'));
  const file = path.join(dir, 'chat-autostart.json');
  const run = async (before, { startOk, throws = false }) => {
    fs.writeFileSync(file, JSON.stringify({ wanted: before }));
    const cfg = { ...DEFAULT_DOUYIN_WATCHDOG, settingsUrl: 'http://127.0.0.1:1/api/douyin-browser/state', chatAutostartFile: file };
    let on = true;
    const fetchImpl = async (url, init) => {
      if (init?.method === 'POST') {
        if (/chat\/stop$/.test(url)) { on = false; fs.writeFileSync(file, JSON.stringify({ wanted: false })); }
        if (/chat\/start$/.test(url) && startOk) { on = true; fs.writeFileSync(file, JSON.stringify({ wanted: true })); }
        return { ok: true };
      }
      return { json: async () => ({ token: 't', chat: { running: on, busy: false } }) };
    };
    try { await withChatPaused({ cfg, fetchImpl, wait: async () => {} }, async () => { if (throws) throw new Error('reload 超时'); }); } catch { /* 期望的 */ }
    return JSON.parse(fs.readFileSync(file, 'utf8')).wanted;
  };
  assert.equal(await run(true, { startOk: true }), true);
  assert.equal(await run(true, { startOk: false }), true, '开回来一直不成：开关写回 true');
  assert.equal(await run(true, { startOk: false, throws: true }), true, '刷新出错：也写回');
  assert.equal(await run(false, { startOk: false }), false, '原来就是 false 不乱改');
  passed += 1;
  console.log('✅ 刷新页面停私信：自启开关恢复成刷新前的值');
}

// 2026-10-31：桥接的 loadConfig 只抄名单里的键，douyinWatchdog 漏了，老大设的 2GB 一直没生效
{
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  assert.match(bridge, /douyinWatchdog: \{ \.\.\.\(file\.douyinWatchdog \?\? \{\}\) \}/, 'loadConfig 要把 config.json 的 douyinWatchdog 带上');
  assert.match(bridge, /cfg: cfg\.douyinWatchdog \?\? \{\}/, '看门用的是 cfg.douyinWatchdog');
  passed += 1;
  console.log('✅ 接线：config.json 的 douyinWatchdog（比如 maxEdgeGB）真的传到看门那里');
}

// 2026-10-31 老大：睡着关抖音 Edge、醒了再开（只关 Edge，私信服务不停）
{
  assert.equal(sleepEdgeStep({ asleep: true, watching: false, edgeAlive: true, closedForSleep: false }), 'close');
  assert.equal(sleepEdgeStep({ asleep: true, watching: true, edgeAlive: true, closedForSleep: false }), '', '在刷视频不关');
  assert.equal(sleepEdgeStep({ asleep: true, watching: false, edgeAlive: true, closedForSleep: true }), '', '关过了不重复关');
  assert.equal(sleepEdgeStep({ asleep: false, watching: false, edgeAlive: false, closedForSleep: true }), 'open', '醒了打开');
  assert.equal(sleepEdgeStep({ asleep: false, watching: false, edgeAlive: true, closedForSleep: false }), '', '醒着没关过就不动');
  // port:1 + 假的 kill / alive：碰不到真的抖音 Edge
  let kills = 0;
  const left = await closeDouyinEdge({ cfg: { ...DEFAULT_DOUYIN_WATCHDOG, port: 1 }, kill: async () => (++kills === 1 ? 2 : 0), alive: async () => false, wait: async () => {} });
  assert.equal(left, 0); assert.equal(kills, 2, '没清干净再来一次');
  const posts = [];
  const ok2 = await openDouyinEdge({ cfg: { settingsUrl: 'http://127.0.0.1:1/api/douyin-browser/state' }, fetchImpl: async (url, init) => { if (init?.method === 'POST') { posts.push(url.replace(/^.*douyin-browser/, '')); return { ok: true }; } return { json: async () => ({ token: 't' }) }; } });
  assert.ok(ok2); assert.deepEqual(posts, ['/browser/open']);
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  assert.ok(bridge.includes('closeDouyinEdge({ cfg: { port } })'), '桥接里接上了');
  assert.ok(!bridge.slice(bridge.indexOf('douyinSleepTimer'), bridge.indexOf('douyinSleepTimer.unref')).includes('chat/stop'), '睡着只关 Edge，不停私信服务');
  passed += 1;
  console.log('✅ 睡着关抖音 Edge（在刷视频不关、关过不重复）、醒了打开；不停私信服务');
}

console.log(`全部通过：${passed} 组`);
