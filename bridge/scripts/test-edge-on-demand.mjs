// 2026-12-07 老爹：抖音专用 Edge「刷了才开、闲了就关、窗口不上前台」。
// 只用假的浏览器 / 假的插件，不碰真 Edge（9227 / 9228）。
//   node scripts/test-edge-on-demand.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import test from 'node:test';
import { pathToFileURL } from 'node:url';
import { EDGE_IDLE_MS, OFFSCREEN, OFFSCREEN_ARGS, inUse, lastUseAt, lockFresh, markUse } from '../src/douyin/edge-use.js';
import { edgeArgs } from '../src/douyin/sister-edge.js';
import { wakeDouyinEdge } from '../src/video-tools.js';

const PLUGIN = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local');
const lifecycleMod = await import(pathToFileURL(path.join(PLUGIN, 'edge-lifecycle.mjs')).href);
const chatMod = await import(pathToFileURL(path.join(PLUGIN, 'chat-service.mjs')).href);
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'edge-on-demand-'));

test('桥接：记一笔用过、15 分钟内算在用', () => {
  const dir = tmp(); const file = path.join(dir, 'a', 'last-use.json');
  assert.equal(lastUseAt(file), 0);
  assert.equal(inUse(file), false);
  markUse(file, 'x', 1_000_000);
  assert.equal(lastUseAt(file), 1_000_000);
  assert.equal(inUse(file, { now: 1_000_000 + EDGE_IDLE_MS - 1 }), true);
  assert.equal(inUse(file, { now: 1_000_000 + EDGE_IDLE_MS + 1 }), false);
  assert.equal(lockFresh(path.join(dir, 'nope.lock')), false);
  fs.writeFileSync(path.join(dir, 'l.lock'), '1');
  assert.equal(lockFresh(path.join(dir, 'l.lock')), true);
});

test('姐姐的 Edge 开在屏幕外，只挪位置不改大小', () => {
  const args = edgeArgs({ profile: 'P', port: 1 });
  assert.ok(args.includes(`--window-position=${OFFSCREEN.left},${OFFSCREEN.top}`));
  assert.ok(!args.some((a) => a.startsWith('--window-size')));
  assert.ok(args.includes('--disable-backgrounding-occluded-windows'));
  assert.deepEqual(OFFSCREEN_ARGS, [`--window-position=${OFFSCREEN.left},${OFFSCREEN.top}`]);
});

test('妹妹的插件：browser-host 也开在屏幕外', () => {
  const host = fs.readFileSync(path.join(PLUGIN, 'browser-host.mjs'), 'utf8');
  assert.match(host, /--window-position=-32000,-32000/);
  assert.doesNotMatch(host, /--start-minimized/);
});

test('要用时叫 Edge：开着不动；姐姐自己起；妹妹请插件 /browser/open', async () => {
  let woke = 0;
  assert.deepEqual(await wakeDouyinEdge({ who: 'sister', port: 9, aliveImpl: async () => true, wakeSister: async () => { woke++; } }), { started: false });
  assert.equal(woke, 0);
  await wakeDouyinEdge({ who: 'sister', port: 9, aliveImpl: async () => false, wakeSister: async () => { woke++;

 return { started: true }; } });
  assert.equal(woke, 1);
  const calls = []; let up = false;
  const fetchImpl = async (url, opts = {}) => { calls.push([opts.method || 'GET', url, opts.headers?.['x-douyin-settings-token']]);

 if (url.endsWith('/browser/open')) up = true;

 return { ok: true, json: async () => ({ token: 'T' }) }; };

  const r = await wakeDouyinEdge({ who: 'fish', port: 9, settingsUrl: 'http://x/api', aliveImpl: async () => up, fetchImpl, waitMs: 3000 });
  assert.deepEqual(r, { started: true });
  assert.deepEqual(calls.map((c) => c.slice(0, 2)), [['GET', 'http://x/api/state'], ['POST', 'http://x/api/browser/open']]);
  assert.equal(calls[1][2], 'T');
  assert.deepEqual(await wakeDouyinEdge({ who: 'fish', port: undefined }), { started: false });
});

function fakePlugin({ running = false, busy = false } = {}) {
  const chat = { running, busy, starting: null };
  const events = [];

  return { chat, events, getController: async () => ({ getChatService: async () => chat }), startChat: async () => { events.push('start'); chat.running = true; }, close: async (p) => { events.push(`close:${p}`); } };
}

test('插件：启动后没在用、Edge 没开 → 只停放，不开 Edge、不开私信', async () => {
  const dir = tmp(); const f = fakePlugin();
  const life = lifecycleMod.createEdgeLifecycle({ stateDir: dir, getController: f.getController, startChat: f.startChat, port: () => 9, up: async () => false, close: f.close, watching: () => false, log: () => {} });
  assert.equal(await life.tick(), 'parked');
  assert.deepEqual(f.events, []);
  assert.equal(chatMod.parkedNow(dir), true);
});

test('插件：她用了抖音（工具记一笔）→ 撤停放；Edge 开着、私信没在跑就开私信', async () => {
  const dir = tmp(); const f = fakePlugin();
  lifecycleMod.setParked(dir, true);
  lifecycleMod.markDouyinUse(dir, 'douyin_next');
  assert.equal(chatMod.parkedNow(dir), false);
  const life = lifecycleMod.createEdgeLifecycle({ stateDir: dir, getController: f.getController, startChat: f.startChat, port: () => 9, up: async () => true, close: f.close, watching: () => false, log: () => {} });
  assert.equal(await life.tick(), 'chat-started');
  assert.deepEqual(f.events, ['start']);
  assert.equal(await life.tick(), 'in-use');
  assert.deepEqual(f.events, ['start']);
});

test('插件：私信主人明确停过（wanted=false）就不开', async () => {
  const dir = tmp(); const f = fakePlugin();
  lifecycleMod.markDouyinUse(dir, 'douyin_next');
  const life = lifecycleMod.createEdgeLifecycle({ stateDir: dir, getController: f.getController, startChat: f.startChat, wanted: () => false, up: async () => true, close: f.close, watching: () => false, log: () => {} });
  assert.equal(await life.tick(), 'in-use');
  assert.deepEqual(f.events, []);
});

test('插件：自主观看在跑也算在用', async () => {
  const dir = tmp(); const f = fakePlugin({ running: true });
  const life = lifecycleMod.createEdgeLifecycle({ stateDir: dir, getController: f.getController, startChat: f.startChat, up: async () => true, close: f.close, watching: () => true, log: () => {} });
  assert.equal(await life.tick(), 'in-use');
  assert.deepEqual(f.events, []);
});

test('插件：闲了 15 分钟 → 停放（私信服务不停）、等手上那条私信发完、把 Edge 关掉', async () => {
  const dir = tmp(); const f = fakePlugin({ running: true, busy: true });
  const t0 = 10_000_000;
  lifecycleMod.markDouyinUse(dir, 'douyin_next', t0);
  let slept = 0;
  const life = lifecycleMod.createEdgeLifecycle({ stateDir: dir, getController: f.getController, startChat: f.startChat, port: () => 9227, up: async () => true, close: f.close, watching: () => false,
    now: () => t0 + lifecycleMod.EDGE_IDLE_MS + 1, sleep: async () => { slept++;

 if (slept === 2) f.chat.busy = false; }, log: () => {} });
  assert.equal(await life.tick(), 'closed');
  assert.deepEqual(f.events, ['close:9227']);
  assert.equal(slept, 2);
  assert.equal(f.chat.running, true, '私信服务不停：不重建基线，闲着时来的私信不丢');
  assert.equal(chatMod.parkedNow(dir), true);
});

test('插件：私信服务停放时不碰浏览器（poll 里先看停放，再做别的）', () => {
  const src = fs.readFileSync(path.join(PLUGIN, 'chat-service.mjs'), 'utf8');
  const poll = src.slice(src.indexOf('  async poll() {'));
  const at = poll.indexOf('parkedNow(this.stateDir)');
  assert.ok(at > 0 && at < poll.indexOf('this.assertOwned();'));
});

test('插件：不再启动 30 秒就自启私信；工具和「打开浏览器」都记一笔', () => {
  const plugin = fs.readFileSync(path.join(PLUGIN, 'dsh-plugin.mjs'), 'utf8');
  assert.doesNotMatch(plugin, /const autostartChat = /);
  assert.match(plugin, /createEdgeLifecycle\(/);
  assert.match(plugin, /markDouyinUse\(resolveRuntimePaths\(\)\.stateDir, definition\.name\)/);
  assert.match(fs.readFileSync(path.join(PLUGIN, 'native-settings.mjs'), 'utf8'), /case '\/browser\/open': empty\(input\); markDouyinUse\(/);
});

test('插件里不再有写死的 E 盘路径（12-07 搬到 D 盘）', () => {
  for (const f of fs.readdirSync(PLUGIN).filter((n) => n.endsWith('.mjs'))) {
    const code = fs.readFileSync(path.join(PLUGIN, f), 'utf8').split('\n').filter((l) => !/^\s*\/\//.test(l)).join('\n');
    assert.doesNotMatch(code, /E:[\\/]{1,2}qq-bridge/, f);
  }
});
