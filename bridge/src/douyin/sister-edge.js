// 姐姐自己的抖音 Edge（老大 11-05：「两窗口一个 Edge 进程」，姐妹一样）。
// 一个进程：资料目录 ~/.dsh/douyin-browser-sister/profile，CDP 端口 9228（只听 127.0.0.1）。
// 两个窗口：刷视频 deepseek-douyin-sister、私信 deepseek-douyin-sister-chat，各干各的，互不滑走。
// 插件只管妹妹那一个号，所以姐姐这边由新层自己起、自己看内存（按这一个进程算，门槛跟妹妹一样读 config 的 douyinWatchdog.maxEdgeGB）。
// 只关 / 杀命令行里带姐姐资料目录的 Edge，不碰妹妹的、不碰老大的。

import { spawn, execFile } from 'node:child_process';
import os from 'node:os';
import path from 'node:path';
import { Browser, cdpHost } from './cdp.js';
import * as L from './locators.js';
import { OFFSCREEN_ARGS } from './edge-use.js';

export const SISTER = {
  profile: path.join(os.homedir(), '.dsh', 'douyin-browser-sister', 'profile'),
  port: 9228,
  windows: { watch: 'deepseek-douyin-sister', chat: 'deepseek-douyin-sister-chat' },
};
export const EDGE_EXE = 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe';

export function edgeArgs({ profile, port, url = 'about:blank', extraArgs = [] }) {
  // 2026-12-07 老爹：窗口开在屏幕外，不上前台（不最小化，最小化就不出画面了，见 edge-use.js）
  return [...extraArgs, `--user-data-dir=${profile}`, `--remote-debugging-port=${port}`, '--remote-debugging-address=127.0.0.1', '--no-first-run', '--no-default-browser-check',
    '--autoplay-policy=no-user-gesture-required', '--disable-backgrounding-occluded-windows', '--disable-renderer-backgrounding', ...OFFSCREEN_ARGS, url];
}

/** 姐姐闲着就把她的 Edge 整个正常关掉（2026-12-07 老爹：刷抖音了才开）。已经关了也算成。 */
export async function closeEdge({ port = SISTER.port, connect = Browser.connect, aliveImpl = alive, sleep = ms => new Promise(r => setTimeout(r, ms)) } = {}) {
  try { const browser = await connect(port); await browser.send('Browser.close', {}, undefined, { timeoutMs: 5000 }).catch(() => {}); browser.close(); } catch { /* 已经关了 */ }

  for (let i = 0; i < 15; i++) { if (!await aliveImpl(port)) return true; await sleep(1000); }

  return false;
}

/** 要用的时候把 Edge 叫起来：没开就起一个，私信窗口和刷视频窗口都挂上（openWatch）。开着就什么都不做。 */
export async function wakeEdge({ profile = SISTER.profile, port = SISTER.port, extraArgs = [], aliveImpl = alive, keepChat = ensureChat, windows = ensureWindows, connect = Browser.connect, openWatch = true } = {}) {
  if (await aliveImpl(port)) return { started: false };

  // 起 Edge，第一个窗口当私信窗口（不多留一个空白页），再把刷视频窗口挂上
  const out = await keepChat({ profile, port, extraArgs, connect });
  // 刚起来调试口偶尔还连不上：隔 2 秒再试一次
  await windows({ port, connect, openWatch }).catch(async () => { await new Promise(r => setTimeout(r, 2000)); return windows({ port, connect, openWatch }); });

  return { started: Boolean(out?.started) };
}

export async function alive(port, fetchImpl = fetch) {
  return Boolean(await cdpHost(port, { fetchImpl })); // 2026-11-23：127.0.0.1 和 [::1] 都问（见 cdp.js cdpHost）
}

/** 没开就起一个（不等登录）。spawnImpl / aliveImpl 给测试注入。 */
export async function ensureEdge({ profile = SISTER.profile, port = SISTER.port, url, extraArgs = [], spawnImpl = spawn, aliveImpl = alive, waitMs = 20_000 } = {}) {
  // 机器忙时 2 秒可能等不到回话：再问一次。Edge 其实开着还去起一次，同一个资料目录会再弹一个窗口
  if (await aliveImpl(port) || await aliveImpl(port)) return { started: false };

  const child = spawnImpl(EDGE_EXE, edgeArgs({ profile, port, url, extraArgs }), { detached: true, stdio: 'ignore' });
  child.unref?.();

  for (let waited = 0; waited < waitMs; waited += 500) { if (await aliveImpl(port)) return { started: true };

 await new Promise(resolve => setTimeout(resolve, 500)); }

  throw new Error('姐姐的抖音窗口没起来。');
}

/** 确保两个窗口都在：没有就各开一个独立窗口。返回两个窗口的 targetId。 */
/**
 * 确保两个窗口都在、都在该在的页面：刷视频去推荐流，私信去消息页。没有就各开一个独立窗口。
 * 11-05 老大看到「新开的抖音窗口还是 about:blank」：原来私信窗口开的是空白页，现在开出来就去消息页；已经在的空白窗口也导航过去。
 * origin 只有测试会换。
 */
// 11-05 晚老大又定：醒来不自动开刷、刷不刷她自己开；睡着把刷视频那页关掉，不留空白。
// 所以默认只管私信窗口（一直去消息页挂着），刷视频窗口不开；openWatch: true（老大登号、她自己要刷时）才开刷视频窗口、去推荐流。
export async function ensureWindows({ port = SISTER.port, names = SISTER.windows, connect = Browser.connect, origin = L.ORIGIN, openWatch = false, watchName = names.watch ?? SISTER.windows.watch } = {}) {
  const browser = await connect(port);
  const urls = { watch: L.homeUrl(origin), chat: L.chatUrl(origin) };

  try {
    const out = {};

    for (const [role, name] of Object.entries(names)) {
      if (role === 'watch' && !openWatch) continue;
      const url = urls[role] || urls.watch;
      // 私信窗口名字丢了但人还在消息页：认回来，不再开一个（2026-11-06）
      const adopt = role === 'chat' ? info => isChatUrl(info.url, urls.chat) : null;
      const tab = await browser.ownTab(name, { newWindow: true, adopt }); // 先空白开、再导航、再起名字（跨站导航会清掉 window.name）
      const href = await tab.evaluate('location.href').catch(() => '');

      if (!String(href).startsWith(origin)) { await tab.goto(url); await tab.evaluate(`window.name = ${JSON.stringify(name)}`).catch(() => {}); }

      out[role] = { targetId: tab.targetId, created: Boolean(tab.created), ...(tab.adopted ? { adopted: true } : {}) };
      await tab.detach();
      if (role === 'chat') { const closed = await closeExtraChats(browser, tab.targetId, urls.chat, watchName); if (closed) out[role].closedExtra = closed; }
    }

    return out;
  } finally { browser.close(); }
}

const isChatUrl = (url, chatUrl) => { const u = String(url || ''); return u === chatUrl || u.startsWith(`${chatUrl}/`) || u.startsWith(`${chatUrl}?`); };

/** 多出来的私信窗口关掉，只留 keepId 那一个。刷视频窗口哪怕停在消息页也不动；没回话的不动（看不清就不关）。 */
async function closeExtraChats(browser, keepId, chatUrl, watchName) {
  let closed = 0;

  for (const info of await browser.pages()) {
    if (info.targetId === keepId || !isChatUrl(info.url, chatUrl)) continue;

    const { sessionId } = await browser.send('Target.attachToTarget', { targetId: info.targetId, flatten: true }, undefined, { timeoutMs: 5000 }).catch(() => ({}));

    if (!sessionId) continue;

    const current = await browser.send('Runtime.evaluate', { expression: 'window.name', returnByValue: true }, sessionId, { timeoutMs: 5000 }).then(r => r.result?.value ?? '').catch(() => null);
    await browser.send('Target.detachFromTarget', { sessionId }, undefined, { timeoutMs: 5000 }).catch(() => {});

    if (current === null || current === watchName) continue;

    await browser.send('Target.closeTarget', { targetId: info.targetId }, undefined, { timeoutMs: 5000 }).then(() => { closed += 1; }, () => {});
  }

  return closed;
}

/**
 * 私信窗口一直挂着（11-05 晚老大）：Edge 没开就起一个（第一个窗口就当私信窗口），再确保私信窗口在消息页。
 * 只管私信这一个窗口，不开刷视频窗口。
 */
export async function ensureChat({ profile = SISTER.profile, port = SISTER.port, names = SISTER.windows, extraArgs = [], connect = Browser.connect, ensure = ensureEdge, windows = ensureWindows, origin = L.ORIGIN } = {}) {
  const { started } = await ensure({ profile, port, extraArgs });

  if (started) {
    const browser = await connect(port);

    try {
      const [first] = await browser.pages();

      if (first) { const { sessionId } = await browser.send('Target.attachToTarget', { targetId: first.targetId, flatten: true }); await browser.send('Runtime.evaluate', { expression: `window.name = ${JSON.stringify(names.chat)}` }, sessionId); await browser.send('Target.detachFromTarget', { sessionId }).catch(() => {}); }
    } finally { browser.close(); }
  }

  return { started, ...(await windows({ port, names: { chat: names.chat }, connect, origin, watchName: names.watch })) };
}

/** 睡着把刷视频那页关掉（11-05 晚老大：「关掉就行了，醒了想刷视频再自己打开」，不留空白）。私信窗口不动。 */
export async function closeWatch({ port = SISTER.port, name = SISTER.windows.watch, connect = Browser.connect, origin = L.ORIGIN, onlyBlank = false } = {}) {
  const browser = await connect(port);

  try {
    for (const info of await browser.pages()) {
      if (info.url !== 'about:blank' && (onlyBlank || !String(info.url).startsWith(origin))) continue; // onlyBlank：醒着只关留下的空白页

      const { sessionId } = await browser.send('Target.attachToTarget', { targetId: info.targetId, flatten: true }, undefined, { timeoutMs: 5000 });
      const current = await browser.send('Runtime.evaluate', { expression: 'window.name', returnByValue: true }, sessionId, { timeoutMs: 5000 }).then(r => r.result?.value).catch(() => '');

      if (current === name) {
        await browser.send('Target.detachFromTarget', { sessionId }).catch(() => {});
        await browser.send('Target.closeTarget', { targetId: info.targetId }, undefined, { timeoutMs: 5000 }).catch(() => {});

        return true;
      }

      await browser.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    }

    return false;
  } finally { browser.close(); }
}

/** 姐姐这个 Edge 一共占多少内存（GB）。只算命令行里带她资料目录的进程。 */
export function edgeMemoryGB({ profile = SISTER.profile, run = execFile } = {}) {
  const needle = profile.replaceAll('\'', "''");
  const ps = `$p = Get-CimInstance Win32_Process -Filter "Name='msedge.exe'" | ? { $_.CommandLine -like '*${needle}*' }; ($p | % { (Get-Process -Id $_.ProcessId -EA SilentlyContinue).WorkingSet64 } | measure -Sum).Sum / 1GB`;

  return new Promise(resolve => run('powershell', ['-NoProfile', '-Command', ps], { timeout: 20_000 }, (error, stdout) => resolve(error ? null : Number(String(stdout).trim()) || 0)));
}

/**
 * 看护一次：超过门槛就正常关（CDP Browser.close），再起、把私信窗口挂回来。
 * 跟妹妹那边的看门程序一样：她正在用（busy() 为真）就最多等 2 分钟。
 */
export async function guardOnce({ maxGB = 4, profile = SISTER.profile, port = SISTER.port, extraArgs = [], busy = () => false, memory = edgeMemoryGB, connect = Browser.connect, ensure = ensureEdge, keep = ensureChat, log = () => {}, sleep = ms => new Promise(resolve => setTimeout(resolve, ms)) } = {}) {
  const gb = await memory({ profile });

  if (gb === null || gb < maxGB) return { recycled: false, gb };

  for (let i = 0; i < 12 && busy(); i++) await sleep(10_000);

  log(`[sister-edge] 姐姐的抖音窗口占了 ${gb.toFixed(2)}GB，关掉重开`);

  try { const browser = await connect(port); await browser.send('Browser.close').catch(() => {}); browser.close(); } catch { /* 已经关了 */ }

  for (let i = 0; i < 15 && await alive(port); i++) await sleep(1000);

  await sleep(3000); // 刚关就开会撞上资料目录还没放开（imentry2 实测约 2 秒）
  // 重开后只把私信窗口挂回消息页（刷视频窗口她要刷时自己开）。刚起来时 /json/version 已经通了、调试口偶尔还连不上：隔 2 秒再试一次
  const again = () => keep({ profile, port, extraArgs, ensure, connect });
  await again().catch(async () => { await sleep(2000); return again(); });

  return { recycled: true, gb };
}
