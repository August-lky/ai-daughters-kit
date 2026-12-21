// 本机补丁（2026-12-07，ondemand）：抖音专用 Edge「刷了才开、闲了就关」。
// 老爹：「这个专用 edge 进程改为姐妹俩刷抖音了才打开。不要姐妹俩一启动就开个 chat 界面的 edge 专用进程」。
//
// - 她用抖音（插件的 douyin_* 工具、桥接新层的抖音工具、设置页「打开浏览器」）就记一笔 state/last-use.json，并撤掉「停放」标记；
//   自主观看在跑（watch-loop.lock 的进程活着）也算在用。
// - 每分钟看一次：在用 → Edge 开着、私信想开却没在跑就开私信；
//   闲了 15 分钟 → 写 state/edge-parked.json（私信服务照常算在跑、不碰浏览器，见 chat-service.mjs parkedNow，
//   这样不停服务、不重建基线，闲着时来的私信下次她刷抖音时照常发现、照常回），手上那条私信发完就把 Edge 整个正常关掉。
// - 原来插件启动 30 秒后就自启私信（会把 Edge 的私信页开起来），这一下去掉了。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const EDGE_IDLE_MS = 15 * 60_000;
const lastUseFile = stateDir => path.join(stateDir, 'last-use.json');
export const parkFile = stateDir => path.join(stateDir, 'edge-parked.json');

const readJson = file => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };
const pidAlive = pid => { try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };

export function setParked(stateDir, parked, now = Date.now()) {
  const file = parkFile(stateDir);
  try {
    if (parked) { if (readJson(file)?.parked !== true) fs.writeFileSync(file, JSON.stringify({ parked: true, at: new Date(now).toISOString() })); }
    else if (fs.existsSync(file)) fs.unlinkSync(file);
  } catch { /* 写不下就算了：最坏是私信多碰一次浏览器 */ }
}

/** 记一笔「刚用过抖音」，顺手撤掉停放标记（私信马上接着看）。 */
export function markDouyinUse(stateDir, tool = '', now = Date.now()) {
  try { fs.writeFileSync(lastUseFile(stateDir), JSON.stringify({ at: now, tool })); } catch { /* 记不下就算了 */ }
  setParked(stateDir, false, now);
}

export function lastDouyinUse(stateDir) { return Number(readJson(lastUseFile(stateDir))?.at) || 0; }

/** 自主观看在不在跑：锁文件里的进程还活着。 */
export function watchRunning(stateDir, alive = pidAlive) {
  const worker = readJson(path.join(stateDir, 'watch-loop.lock'));
  return Number.isSafeInteger(worker?.pid) && worker.pid > 0 && alive(worker.pid);
}

/** 专用 Edge 的调试端口（browser-host 写的 control/browser.json），读不到用 9227。 */
export function browserPort(home = os.homedir()) {
  const port = Number(readJson(path.join(home, '.dsh', 'douyin-browser', 'control', 'browser.json'))?.port);
  return Number.isInteger(port) && port > 0 ? port : 9227;
}

async function versionOf(port, fetchImpl) {
  for (const host of ['127.0.0.1', '[::1]']) {
    try { const response = await fetchImpl(`http://${host}:${port}/json/version`, { signal: AbortSignal.timeout(2000) }); if (response.ok) return response.json(); } catch { /* 换个地址再问 */ }
  }
  return null;
}

export async function edgeUp(port, fetchImpl = fetch) { return Boolean(await versionOf(port, fetchImpl)); }

/** 让 Edge 自己正常关（browser-host 跟着退出）。 */
export async function closeEdge(port, fetchImpl = fetch) {
  const version = await versionOf(port, fetchImpl);
  if (!version?.webSocketDebuggerUrl) return false;
  await new Promise(resolve => {
    const ws = new WebSocket(version.webSocketDebuggerUrl);
    const done = () => { try { ws.close(); } catch { /* 已经断了 */ } resolve(); };
    const timer = setTimeout(done, 5000);
    ws.addEventListener('open', () => ws.send(JSON.stringify({ id: 1, method: 'Browser.close' })));
    ws.addEventListener('close', () => { clearTimeout(timer); done(); });
    ws.addEventListener('error', () => { clearTimeout(timer); done(); });
  });
  return true;
}

const defaultSleep = ms => new Promise(resolve => { setTimeout(resolve, ms); });
const errorText = error => String(error?.message ?? error);

export function createEdgeLifecycle({ stateDir, getController, startChat, wanted = () => true, disposed = () => false, port = () => browserPort(),
  up = edgeUp, close = closeEdge, watching = () => watchRunning(stateDir), now = Date.now, idleMs = EDGE_IDLE_MS,
  sleep = defaultSleep, log = (...args) => console.error(...args) } = {}) {
  let busy = false;
  const chatService = async () => { const controller = await getController(); return controller.getChatService(); };

  // 在用：撤停放；Edge 开着、私信想开却没在跑就开私信
  const whileUsed = async isUp => {
    setParked(stateDir, false);
    if (!isUp || !wanted()) return 'in-use';
    const chat = await chatService();
    if (chat.running || chat.starting) return 'in-use';
    await startChat().catch(error => log('[chat-autostart]', errorText(error)));
    return 'chat-started';
  };

  // 闲了：停放（私信服务照常在跑、不碰浏览器），手上那条私信发完（最多等一分钟）就关 Edge
  const whileIdle = async (isUp, p) => {
    setParked(stateDir, true);
    if (!isUp) return 'parked';
    const chat = await chatService().catch(() => null);
    for (let i = 0; i < 30 && chat?.busy; i++) await sleep(2000);
    await close(p);
    log('[douyin-edge] 15 分钟没刷抖音，专用 Edge 关了（私信服务停放着，不丢消息）；下次刷抖音再开');
    return 'closed';
  };

  const tick = async () => {
    if (busy || disposed()) return 'skip';
    busy = true;
    try {
      const inUse = watching() || now() - lastDouyinUse(stateDir) < idleMs;
      const p = port();
      const isUp = await up(p);
      return inUse ? await whileUsed(isUp) : await whileIdle(isUp, p);
    } catch (error) { log('[douyin-edge]', errorText(error)); return 'error'; }
    finally { busy = false; }
  };

  return { tick };
}
