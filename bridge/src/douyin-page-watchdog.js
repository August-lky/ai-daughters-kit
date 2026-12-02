// 抖音页面看门（2026-10-25 主人同意）。
// 她刷视频、收私信共用抖音插件那个 Edge 里的「精选」页。这一页从来不刷新，刷一整天会攒出上千万个元素
// （10-25 实测 1200 万个、JS 堆 2.4GB、进程 12GB 内存）。页面卡死以后截图超时、私信会话列表等不出来，
// 联系人被插件自动暂停。这里每隔一阵通过 Edge 的调试端口看一眼每个抖音页面，元素或内存超线、
// 并且她这会儿没在刷视频、也没在跑回合，就把那一页重新加载一下（等于按 F5）。只读指标和重新加载，不点不填。

import { execFile } from 'node:child_process';
import { cdpHost } from './douyin/cdp.js'; // 2026-11-23 调试口可能在 [::1]
import fs from 'node:fs';
import path from 'node:path';

export const DEFAULT_DOUYIN_WATCHDOG = {
  enabled: true,
  port: 9227,
  everyMin: 30,
  settingsUrl: 'http://127.0.0.1:3080/api/douyin-browser/state',
  maxNodes: 1_000_000,
  maxHeapMB: 1500,
  // 专用 Edge 总内存到了这个数就整个重开（刷新不还内存）
  maxEdgeGB: 5,
  // 2026-10-26 主人：「到 5GB 就应该完全终止抖音专用 Edge 全部进程然后重启」。原来 30 分钟才看一次、她一忙就一直往后推，
  // 10-26 早上涨到 10.78GB 还在「先不动」。内存改成每 memEveryMin 分钟看一次；她在忙最多等 maxBusyDeferMin 分钟，过了照样重开。
  memEveryMin: 2,
  // 10-26 下午：等的这 3 分钟里截图就开始超时了（13:43，5.1GB），改成 1 分钟：只够手上那条私信发完
  maxBusyDeferMin: 1,
  // 插件的自主观看锁：在就说明她正在刷，不动
  chatAutostartFile: path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'state', 'chat-autostart.json'),
  watchLock: path.join(process.env.USERPROFILE || process.env.HOME || '', '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'state', 'watch-loop.lock')
};

/** 一页该不该刷新：返回原因字符串，或 null。 */
export function reloadReason({ nodes, heapMB }, { maxNodes, maxHeapMB }) {
  if (Number(nodes) > maxNodes) return `页面元素 ${Math.round(nodes / 1e4)} 万个`;
  if (Number(heapMB) > maxHeapMB) return `JS 内存 ${Math.round(heapMB)} MB`;
  return null;
}

function cdpSession(wsUrl, timeoutMs = 8000) {
  const ws = new WebSocket(wsUrl);
  let n = 0;
  const opened = new Promise((resolve, reject) => {
    ws.onopen = resolve;
    ws.onerror = () => reject(new Error('连不上页面调试口'));
    setTimeout(() => reject(new Error('连页面调试口超时')), timeoutMs);
  });
  const call = (method, params = {}) => new Promise((resolve, reject) => {
    const id = ++n;
    const timer = setTimeout(() => { ws.removeEventListener('message', on); reject(new Error(`${method} 超时`)); }, timeoutMs);
    function on(ev) {
      const m = JSON.parse(ev.data);
      if (m.id !== id) return;
      clearTimeout(timer);
      ws.removeEventListener('message', on);
      if (m.error) reject(new Error(m.error.message || method)); else resolve(m.result);
    }
    ws.addEventListener('message', on);
    ws.send(JSON.stringify({ id, method, params }));
  });
  return { opened, call, close: () => { try { ws.close(); } catch { /* 已经关了 */ } } };
}

/** 插件这会儿在生成 / 发私信回复（state.chat.busy）就别刷新。读不到当作不忙。 */
async function chatBusy(cfg, fetchImpl) {
  try {
    const j = await (await fetchImpl(cfg.settingsUrl, { signal: AbortSignal.timeout(5000) })).json();
    return Boolean(j?.chat?.busy || j?.chat?.starting);
  } catch { return false; }
}

/**
 * 私信开着就先停、做完 fn 再开（2026-10-26 18:49）：私信服务一直在这几页上轮询，直接刷新正好撞上它找会话，
 * 「没有找到抖音消息入口」「指定联系人已变化」，两个联系人都被插件暂停。停 / 开走插件设置页同样的接口，
 * 开的时候插件重新建基线，不会重发旧消息。读不到状态就当私信没开，照做 fn。
 */
export async function withChatPaused({ cfg = DEFAULT_DOUYIN_WATCHDOG, fetchImpl = fetch, wait = sleep } = {}, fn) {
  const base = cfg.settingsUrl.replace(/\/state$/, '');
  const state = async () => (await fetchImpl(`${base}/state`, { signal: AbortSignal.timeout(10000) })).json();
  let s0 = null;
  try { s0 = await state(); } catch { /* 插件没开 */ }
  if (!s0?.chat?.running) return fn();
  const post = async (p) => (await fetchImpl(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-douyin-settings-token': s0.token }, body: '{}', signal: AbortSignal.timeout(60000) })).ok;
  for (let i = 0; i < 30 && (await state()).chat?.busy; i++) await wait(2000);
  // 2026-11-05：/chat/stop 会把自启开关写成 wanted:false（同 recycleEdge），先记下原值，不管开回来成不成都写回
  const wantedFile = cfg.chatAutostartFile ?? DEFAULT_DOUYIN_WATCHDOG.chatAutostartFile;
  const wantedBefore = readChatWanted(wantedFile);
  try {
    await post('/chat/stop');
    try { return await fn(); } finally {
      await wait(5000); // 等页面重新加载出来
      for (let i = 0; i < 3; i++) {
        await post('/chat/start');
        if ((await state()).chat?.running) break;
        await wait(3000);
      }
    }
  } finally { restoreChatWanted(wantedFile, wantedBefore); }
}

/**
 * 看一轮。isBusy()：她这会儿在跑回合就返回 true（不打断她手上的抖音操作）。
 * 返回 [{ id, title, nodes, heapMB, reloaded, reason }]，调试口连不上返回 []。
 */
export async function checkDouyinPages({ cfg = DEFAULT_DOUYIN_WATCHDOG, isBusy = () => false, log = () => {}, fetchImpl = fetch } = {}) {
  let list;
  try {
    list = await (await fetchImpl(`http://${await cdpHost(cfg.port, { fetchImpl }) || '127.0.0.1'}:${cfg.port}/json/list`, { signal: AbortSignal.timeout(5000) })).json();
  } catch { return []; } // 抖音浏览器没开
  const out = [];
  for (const t of list.filter((x) => x.type === 'page' && /douyin\.com/.test(String(x.url)))) {
    const s = cdpSession(t.webSocketDebuggerUrl);
    try {
      await s.opened;
      await s.call('Performance.enable');
      const { metrics = [] } = await s.call('Performance.getMetrics');
      const get = (name) => Number(metrics.find((m) => m.name === name)?.value) || 0;
      const row = { id: t.id, title: String(t.title || '').slice(0, 30), nodes: get('Nodes'), heapMB: get('JSHeapUsedSize') / 2 ** 20, reloaded: false, reason: reloadReason({ nodes: get('Nodes'), heapMB: get('JSHeapUsedSize') / 2 ** 20 }, cfg) };
      if (row.reason) {
        if (fs.existsSync(cfg.watchLock)) row.skipped = '她正在刷视频';
        else if (await isBusy()) row.skipped = '她正在忙';
        else if (await chatBusy(cfg, fetchImpl)) row.skipped = '私信正在回';
        else { await withChatPaused({ cfg, fetchImpl }, () => s.call('Page.reload', {})); row.reloaded = true; }
        log(`[douyin-watchdog] 「${row.title}」${row.reason}，${row.reloaded ? '刷新了一下' : `先不动（${row.skipped}）`}`);
      }
      out.push(row);
    } catch (error) {
      log(`[douyin-watchdog] 看「${String(t.title || '').slice(0, 20)}」没看成：${error?.message ?? error}`);
    } finally { s.close(); }
  }
  return out;
}

// ── 整个重开（2026-10-25）：页面刷新不还内存——10-25 晚刷新后页面只剩 200MB，渲染进程还攥着 10GB，
// 截图超时、私信联系人被暂停又来了一遍。主人：「刷一会儿就自己关掉抖音再打开，接上那个自动刷抖音的流程」。
// 专用 Edge 总内存到了 maxEdgeGB（她在跑回合、私信在回就最多等 maxBusyDeferMin 分钟）：停自主观看 → 等手上那条私信发完再停私信 →
// 让 Edge 正常关掉 → 剩下的进程全部强制结束、核对一个不剩 → 开私信（插件会自己拉起 Edge）→ 原来在刷就重新开一轮。
// 停、开都走插件设置页同样的接口。

// 只认插件自己的资料目录（.dsh\douyin-browser\…），主人自己的 Edge、她电脑浏览器（playwright）那个都不碰
const DOUYIN_EDGE = "Get-CimInstance Win32_Process -Filter \"Name='msedge.exe'\" | ? { $_.CommandLine -like '*\\.dsh\\douyin-browser\\*' }";
function powershell(ps) {
  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 30000 }, (error, stdout) => resolve(error ? null : String(stdout).trim()));
  });
}

// 最近一次读内存的原样结果（2026-10-31 老大：「超过 2 个 G 了但是没重启」——读不到时一律当 0，看起来就像「没到线」，日志里一个字都没有）
let lastMemProbe = { at: 0, out: '', error: '' };
export const lastEdgeMemoryProbe = () => ({ ...lastMemProbe });

/** 专用抖音 Edge 一共占多少内存（GB，私有提交）。读不到返回 0（原因记在 lastEdgeMemoryProbe）。 */
export async function edgeMemoryGB() {
  const ps = `$s=0; ${DOUYIN_EDGE} | % { $p=Get-Process -Id $_.ProcessId -EA SilentlyContinue; if($p){ $s+=$p.PrivateMemorySize64 } }; [math]::Round($s/1GB,2)`;
  const r = await new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-Command', ps], { windowsHide: true, timeout: 30000 }, (error, stdout, stderr) => resolve({ error, out: String(stdout ?? '').trim(), err: String(stderr ?? '').trim() }));
  });
  // 最后一行才是数（前面万一夹了警告）；小数点是逗号的区域设置也认
  const last = r.out.split(/\r?\n/).pop() || '';
  const gb = Number(last.replace(',', '.'));
  lastMemProbe = { at: Date.now(), out: r.out.slice(0, 200), error: r.error ? `${r.error.code ?? ''} ${r.error.killed ? '超时被杀' : ''} ${r.err.slice(0, 200)}`.trim() : (Number.isFinite(gb) ? '' : `读出来的不是数：${last.slice(0, 60)}`) };
  return Number.isFinite(gb) ? gb : 0;
}

/**
 * 强制结束专用抖音 Edge 在 beforeMs 之前起的那些进程，返回还剩几个（读不到当作 -1）。
 * 只算之前的（10-26 13:45）：关的同时她正好自己开新一轮、插件拉起了新 Edge，旧写法把新的也当成「没关掉」，还去杀它，两边打架。
 */
export async function killDouyinEdge(beforeMs = Date.now()) {
  const old = `${DOUYIN_EDGE} | ? { $_.CreationDate.ToUniversalTime() -lt [DateTimeOffset]::FromUnixTimeMilliseconds(${Math.round(beforeMs)}).UtcDateTime }`;
  const out = await powershell(`${old} | % { Stop-Process -Id $_.ProcessId -Force -EA SilentlyContinue }; Start-Sleep -Milliseconds 800; @(${old}).Count`);
  return out === null ? -1 : Number(out);
}

const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

async function cdpAlive(port) {
  try { return (await fetch(`http://${await cdpHost(port) || '127.0.0.1'}:${port}/json/version`, { signal: AbortSignal.timeout(2000) })).ok; } catch { return false; }
}

// 2026-11-05 老大同意（dywatch）：插件的 /chat/stop 会把 state/chat-autostart.json 写成 wanted:false，
// 11-04 19:37 重开后 /chat/start 连着失败，开关就一直停在「关」，DSH 重启也不再自启私信、重启脚本干等 4 分钟。
// 重开前记下原来的值，重开结束（成不成、出不出错）都写回去。插件没有「不改 wanted 的停法」，所以只能事后写回。
export function readChatWanted(file) {
  try { const w = JSON.parse(fs.readFileSync(file, 'utf8')).wanted; return typeof w === 'boolean' ? w : null; } catch { return null; }
}
export function restoreChatWanted(file, wanted, log = () => {}) {
  if (typeof wanted !== 'boolean' || readChatWanted(file) === wanted) return false;
  try {
    fs.writeFileSync(file, JSON.stringify({ wanted, updatedAt: new Date().toISOString() }));
    log(`[douyin-watchdog] 私信自启开关被停私信改成了 ${!wanted}，写回 ${wanted}`);
    return true;
  } catch (error) { log(`[douyin-watchdog] 写回私信自启开关没成：${error?.message ?? error}`); return false; }
}

/** 重开专用 Edge 并接上原来的事。返回做没做。 */
export async function recycleEdge(opts = {}) {
  const file = opts.cfg?.chatAutostartFile ?? DEFAULT_DOUYIN_WATCHDOG.chatAutostartFile;
  const before = readChatWanted(file);
  try { return await recycleEdgeInner({ ...opts, chatWanted: before === true }); } finally { restoreChatWanted(file, before, opts.log); }
}

// 2026-11-05 晚老大：「私信窗口一直挂着，看门程序回收 Edge 后也要把聊天页恢复」。
// 重开前私信没在跑、但开关是想开（比如刚好卡住了），重开后也开私信，私信页跟着挂回来；
// 私信开关是关的、她也没在刷，就不再 /browser/open（那会开出刷视频页，醒来不自动开刷）。
async function recycleEdgeInner({ cfg = DEFAULT_DOUYIN_WATCHDOG, log = () => {}, fetchImpl = fetch, kill = killDouyinEdge, chatWanted = false } = {}) {
  const base = cfg.settingsUrl.replace(/\/state$/, '');
  const state = async () => (await fetchImpl(`${base}/state`, { signal: AbortSignal.timeout(10000) })).json();
  const s0 = await state();
  const post = async (p, body = {}) => {
    const r = await fetchImpl(`${base}${p}`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-douyin-settings-token': s0.token }, body: JSON.stringify(body), signal: AbortSignal.timeout(60000) });
    return r.ok;
  };
  const wasWatching = Boolean(s0.watch?.running), chatOn = Boolean(s0.chat?.running);
  if (wasWatching) {
    await post('/watch/stop');
    for (let i = 0; i < 30 && (await state()).watch?.running; i++) await sleep(2000);
  }
  // 正在发的那条私信等它发完再停（停在半路联系人会被标「发送未确认」暂停），最多一分钟
  if (chatOn) {
    for (let i = 0; i < 30 && (await state()).chat?.busy; i++) await sleep(2000);
    await post('/chat/stop');
  }
  // 让 Edge 自己正常关（插件的 browser-host 跟着退出），下次用到时插件会重新拉起
  const closingAt = Date.now();
  try {
    const ver = await (await fetchImpl(`http://${await cdpHost(cfg.port) || '127.0.0.1'}:${cfg.port}/json/version`)).json();
    const s = cdpSession(ver.webSocketDebuggerUrl);
    await s.opened;
    await s.call('Browser.close').catch(() => {}); // 关的同时连接就断了，不等回话
    s.close();
  } catch { /* 已经关了 */ }
  for (let i = 0; i < 15 && await cdpAlive(cfg.port); i++) await sleep(1000);
  // 正常关不一定关得干净（渲染、GPU 进程会挂着，内存照样攥着）：剩下的全部强制结束，再核对一遍一个不剩
  let left = await kill(closingAt);
  for (let i = 0; i < 2 && left > 0; i++) { await sleep(2000); left = await kill(closingAt); }
  if (left !== 0) log(`[douyin-watchdog] 专用 Edge 还剩 ${left < 0 ? '不知道几' : left} 个进程没关掉`);
  await sleep(3000);
  const chatAfter = chatOn || chatWanted;
  let chatBack = !chatAfter;
  if (chatAfter) {
    // 刚拉起来页面还没加载完时插件会报「联系人身份对不上」，隔一会儿再试
    for (let i = 0; i < 4 && !chatBack; i++) {
      await post('/chat/start');
      await sleep(15000);
      chatBack = Boolean((await state()).chat?.running);
    }
  }
  if (wasWatching) { await sleep(5000); await post('/watch/start'); }
  log(`[douyin-watchdog] 抖音窗口整个重开了一遍${chatAfter ? `，私信${chatBack ? '接上了' : '没接上（要人看一下）'}` : ''}${wasWatching ? '，自主刷视频重新开了一轮' : ''}`);
  return true;
}

/**
 * 2026-10-31 老大：「睡着的时候抖音就不启动吧，睡着了自动关闭抖音的 Edge 进程，醒了再自己开」。
 * 只关 Edge，不停私信服务：私信服务一停再开会把已有消息当基线跳过，睡着时来的私信就再也不回了；
 * 不停的话它在她睡着时本来就不碰浏览器（sleep-offline 补丁），未读记号也都在，醒来照常发现、照常转交。
 * 返回还剩几个进程（0 = 关干净了）。
 */
export async function closeDouyinEdge({ cfg = DEFAULT_DOUYIN_WATCHDOG, kill = killDouyinEdge, alive = cdpAlive, wait = sleep } = {}) {
  const closingAt = Date.now();
  try {
    const ver = await (await fetch(`http://${await cdpHost(cfg.port) || '127.0.0.1'}:${cfg.port}/json/version`, { signal: AbortSignal.timeout(3000) })).json();
    const s = cdpSession(ver.webSocketDebuggerUrl);
    await s.opened;
    await s.call('Browser.close').catch(() => {});
    s.close();
  } catch { /* 已经关了 */ }
  for (let i = 0; i < 15 && await alive(cfg.port); i++) await wait(1000);
  let left = await kill(closingAt);
  for (let i = 0; i < 2 && left > 0; i++) { await wait(2000); left = await kill(closingAt); }
  return left;
}

/** 醒了把专用 Edge 打开（私信服务接着用它）。 */
export async function openDouyinEdge({ cfg = DEFAULT_DOUYIN_WATCHDOG, fetchImpl = fetch } = {}) {
  const base = cfg.settingsUrl.replace(/\/state$/, '');
  const s0 = await (await fetchImpl(`${base}/state`, { signal: AbortSignal.timeout(10000) })).json();
  const r = await fetchImpl(`${base}/browser/open`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-douyin-settings-token': s0.token }, body: '{}', signal: AbortSignal.timeout(60000) });
  return r.ok;
}

/** 睡着 / 醒来时该不该动 Edge（纯函数，方便测试）。 */
export function sleepEdgeStep({ asleep, watching, edgeAlive, closedForSleep }) {
  if (asleep && !watching && edgeAlive && !closedForSleep) return 'close';
  if (!asleep && closedForSleep) return 'open';
  return '';
}
export { cdpAlive };

/**
 * 到线就重开。overSince：第一次看到到线的时间（跨轮记着，由调用方保存）；她在忙 / 私信在回最多等 maxBusyDeferMin 分钟。
 * 返回 { recycled, overSince }。
 */
export async function maybeRecycleEdge({ cfg = DEFAULT_DOUYIN_WATCHDOG, isBusy = () => false, log = () => {}, fetchImpl = fetch, memGB = edgeMemoryGB, kill = killDouyinEdge, overSince = 0, now = Date.now() } = {}) {
  const gb = await memGB();
  if (!(gb >= cfg.maxEdgeGB)) return { recycled: false, overSince: 0 };
  const since = overSince || now;
  const waitedMin = (now - since) / 60e3;
  let busy = '';
  if (await isBusy()) busy = '她在忙';
  else if (await chatBusy(cfg, fetchImpl)) busy = '私信在回';
  if (busy && waitedMin < Number(cfg.maxBusyDeferMin ?? 3)) {
    log(`[douyin-watchdog] 抖音窗口占了 ${gb}GB，${busy}，等她一下（最多 ${cfg.maxBusyDeferMin ?? 3} 分钟）`);
    return { recycled: false, overSince: since };
  }
  const still = busy.replace('在', '还在');
  log(`[douyin-watchdog] 抖音窗口占了 ${gb}GB，${busy ? `等了 ${Math.round(waitedMin)} 分钟${still}，照样` : ''}全部关掉重开`);
  try { return { recycled: await recycleEdge({ cfg, log, fetchImpl, kill }), overSince: 0 }; } catch (error) {
    log(`[douyin-watchdog] 重开没成：${error?.message ?? error}`);
    return { recycled: false, overSince: since };
  }
}

export function startDouyinPageWatchdog({ cfg: userCfg = {}, isBusy, log }) {
  const cfg = { ...DEFAULT_DOUYIN_WATCHDOG, ...userCfg };
  if (cfg.enabled === false) return () => {};
  let running = false, overSince = 0, lastPageCheck = 0, lastStatus = 0;
  // 内存每 memEveryMin 分钟看一次（到线就重开）；页面元素照旧每 everyMin 分钟看一次。
  // 2026-10-31：每 30 分钟记一笔「看了一眼、多少 GB、线在哪」，读不到时把原因写出来——看门的自己也要看得见活着没有。
  const tick = async () => {
    if (running) return;
    running = true;
    try {
      let memRead = 0;
      const r = await maybeRecycleEdge({ cfg, isBusy, log, overSince, memGB: async () => { memRead = await edgeMemoryGB(); return memRead; } });
      overSince = r.overSince;
      const probe = lastEdgeMemoryProbe();
      if (Date.now() - lastStatus >= 30 * 60e3 && !r.recycled && !overSince) {
        lastStatus = Date.now();
        log(`[douyin-watchdog] 看了一眼：抖音窗口 ${memRead}GB（到 ${cfg.maxEdgeGB}GB 重开）${probe.error ? `；读内存出了问题：${probe.error}` : ''}`);
      }
      if (!r.recycled && !overSince && Date.now() - lastPageCheck >= Math.max(5, Number(cfg.everyMin) || 30) * 60e3) {
        lastPageCheck = Date.now();
        await checkDouyinPages({ cfg, isBusy, log });
      }
    } catch (error) {
      log(`[douyin-watchdog] 这一轮出错了：${error?.message ?? error}`);
    } finally { running = false; }
  };
  const first = setTimeout(tick, 2 * 60e3);
  const timer = setInterval(tick, Math.max(1, Number(cfg.memEveryMin) || 2) * 60e3);
  first.unref?.(); timer.unref?.();
  return () => { clearTimeout(first); clearInterval(timer); };
}
