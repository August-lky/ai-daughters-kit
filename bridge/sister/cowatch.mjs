// 陪看（2026-10-24 主人：姐姐别只收到妹妹看完的感想，要跟她一起看——妹妹在看什么、在干什么、回谁的消息都看得到，
// 自己有自己的感受，不一定跟妹妹一样。妹妹同意了「她想来就来」）。
//
// 只看不碰：通过抖音专用 Edge 的调试端口（127.0.0.1:9227）给妹妹正在看的那页截一张图，不点、不滚、不切页面。
// 妹妹在抖音上做了什么（点赞收藏、转给谁、私信回了谁）从插件的账本里读。
// QQ 那边妹妹跟谁聊了什么不在这里：妹妹答应的是一起刷抖音。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const PLUGIN_STATE = path.join(process.env.USERPROFILE || 'C:/Users/admin', '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'state');
const BRIDGE_STATE = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', 'state');

// 2026-10-31 姐姐冤枉了妹妹（老大：姐姐说小鲸鱼偷偷刷抖音，其实妹妹在睡）。
// 查下来的原因（姐姐的日志 sister.log）：这不是抖音连播自己往下放——12:30、13:08、13:50、15:15 姐姐每重启一次，
// 重启后一分钟的第一次 tick 就把「页面上当前那条视频」（妹妹 12:35 看完留在那儿的第47集，一直没动过）当成「视频号变了」，
// 截图推给姐姐，还把 lastChangeAt 设成现在，陪看就认定「她在刷」。原来的判断只看「页面视频号变没变」，
// 不看妹妹到底在不在看。改成：先问妹妹是不是真的在看（没睡着 + 插件的自主观看正在跑 / 刚有她的观看记录），
// 不在看时页面上的变化（旧页面、连播、姐姐刚重启的第一眼）只悄悄记住，不截图、不算她在刷、不叫姐姐。
const LOCK_FRESH_MS = 60e3; // 自主观看锁的心跳（插件每 0.5 秒写一次）超过这么久没更新就不算在跑
const RECENT_MS = 5 * 60e3; // 最近这么久内有她的观看记录，算还在看（两次决策之间隔 1～2 分钟）
const STALE_MS = 30 * 60e3; // 攒着没给姐姐看的，超过这么久就作废，免得她醒了/姐姐空了以后拿旧画面说「她刚刷到」

/** 小鲸鱼睡着了吗：桥接的 state/sleep-state.json（和姐姐 sister.mjs 的 fishAsleep 同一个判断）。读不到当作醒着。 */
export function whaleAsleep({ bridgeStateDir = BRIDGE_STATE, now = Date.now } = {}) {
  try {
    const s = JSON.parse(fs.readFileSync(path.join(bridgeStateDir, 'sleep-state.json'), 'utf8'));

    return Boolean(s.sleeping) && (!s.until || s.until > now());
  } catch { return false; }
}

/** 文件最后一行有效 JSON（只读末尾一小段，观看记录有好几 MB）。 */
function lastJsonRow(file, bytes = 65_536) {
  let fd;

  try {
    fd = fs.openSync(file, 'r');
    const {size} = fs.fstatSync(fd);
    const len = Math.min(size, bytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split('\n');

    for (let i = lines.length - 1; i >= 0; i--) { try { const j = JSON.parse(lines[i]);

 if (j && typeof j === 'object') return j; } catch { /* 末尾可能截断，往前找 */ } }
  } catch { /* 没有就是没有 */ } finally { if (fd !== undefined) try { fs.closeSync(fd); } catch { /* ignore */ } }

  return null;
}

function pidAlive(pid) {
  try { process.kill(pid, 0);

 return true; } catch (error) { return error?.code === 'EPERM'; }
}

/**
 * 妹妹这会儿真的在看抖音吗？返回 { watching, why }：
 *   asleep 睡着了（不管页面上在放什么，都不算她在刷）/ running 插件的自主观看锁在、心跳新鲜、进程活着 /
 *   recent 最近 RECENT_MS 内有她的观看记录 / idle 都没有。
 * 页面上视频号变了不是证据——抖音合集会自己连播，姐姐重启后看到的也可能是上回留下的旧页面。
 */
export function whaleWatching({ stateDir = PLUGIN_STATE, bridgeStateDir = BRIDGE_STATE, now = Date.now, aliveImpl = pidAlive, lockFreshMs = LOCK_FRESH_MS, recentMs = RECENT_MS } = {}) {
  if (whaleAsleep({ bridgeStateDir, now })) return { watching: false, why: 'asleep' };

  try {
    const lockFile = path.join(stateDir, 'watch-loop.lock');
    const lock = JSON.parse(fs.readFileSync(lockFile, 'utf8'));
    const beat = Number(lock?.heartbeatAt) || fs.statSync(lockFile).mtimeMs;

    if (Number.isSafeInteger(lock?.pid) && aliveImpl(lock.pid) && now() - beat < lockFreshMs) return { watching: true, why: 'running' };
  } catch { /* 没有锁 = 没在跑一轮 */ }

  const last = lastJsonRow(path.join(stateDir, 'video-impressions.jsonl'));

  if (last && Number(last.at) > 0 && now() - Number(last.at) < recentMs) return { watching: true, why: 'recent' };

  return { watching: false, why: 'idle' };
}

/** 页面地址里的视频号：modal_id=… 或 /video/…。 */
export function videoIdOf(url) {
  const s = String(url || '');

  return /[?&]modal_id=(\d{8,})/.exec(s)?.[1] || /\/video\/(\d{8,})/.exec(s)?.[1] || '';
}

/** 从 CDP 页面列表里挑妹妹正在看视频的那页（带视频号的抖音页）。 */
export function pickWatchPage(targets) {
  const pages = (targets || []).filter((t) => t?.type === 'page' && /douyin\.com/.test(t.url || '') && t.webSocketDebuggerUrl);

  return pages.find((t) => videoIdOf(t.url)) || null;
}

// 2026-10-30 截图一片黑（老大：姐姐陪看收到的图，视频整块是黑的，中间一个播放三角，标题点赞都正常）。
// 查下来的原因：以前一发现视频号变了就立刻截——可抖音换条时网址先变，视频要再过几秒才解出第一帧，
// 这几秒里播放器就是「黑底 + 播放三角」，截图把它原样截下来了；那张黑图还被存到几分钟后才给姐姐看。
// 妹妹自己「采帧」是好的，因为她的自主观看是先确认在播、隔几秒再采几张（见抖音插件 core.mjs 的 capture）。
// 改法：不再抢着截。先只读地问页面「视频有没有画面了」（readyState、videoWidth），没有就等一等（最多 waitMs）；
// 有了就直接从 <video> 里把当前这一帧画到离屏画布取出来（不靠屏幕合成，窗口被压在后面也能取；
// 也天然不带页面上的私信面板之类）。一直没画面就不给黑图，只在文字里说一声，下一分钟再试（最多 3 回）。
// 全程只读：不点、不滚、不切页面、不播放不暂停。
const BLACK_LUM = 3; // 平均亮度低于这个数算「黑」

/** 页面里要跑的脚本：找最大的 <video>，报告有没有画面；wantJpeg 时顺带把当前帧画成 jpeg（base64）。 */
export function frameProbeJs({ wantJpeg = false, maxW = 960, quality = 0.72 } = {}) {
  return `(() => { let best = null; for (const v of document.querySelectorAll('video')) { const r = v.getBoundingClientRect(); const a = Math.max(0, Math.min(r.right, innerWidth) - Math.max(r.left, 0)) * Math.max(0, Math.min(r.bottom, innerHeight) - Math.max(r.top, 0)); if (a > 40000 && (!best || a > best.a)) best = { a, v, r }; }
  if (!best) return JSON.stringify({ found: false });
  const v = best.v, r = best.r;
  const out = { found: true, rs: v.readyState, paused: v.paused, t: v.currentTime, vw: v.videoWidth, vh: v.videoHeight, hidden: document.visibilityState !== 'visible', rect: { x: Math.max(r.left, 0), y: Math.max(r.top, 0), w: Math.min(r.right, innerWidth) - Math.max(r.left, 0), h: Math.min(r.bottom, innerHeight) - Math.max(r.top, 0) } };
  out.hasFrame = v.readyState >= 2 && v.videoWidth > 0;
  if (!out.hasFrame) return JSON.stringify(out);
  try {
    const c = document.createElement('canvas'); c.width = 16; c.height = 9;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(v, 0, 0, 16, 9);
    const d = g.getImageData(0, 0, 16, 9).data; let s = 0; for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    out.lum = Math.round(s / (d.length / 4) * 10) / 10;
    if (${wantJpeg ? 'true' : 'false'}) { const W = Math.min(${Number(maxW) | 0}, v.videoWidth), H = Math.max(1, Math.round(W * v.videoHeight / v.videoWidth)); const c2 = document.createElement('canvas'); c2.width = W; c2.height = H; c2.getContext('2d').drawImage(v, 0, 0, W, H); out.jpeg = c2.toDataURL('image/jpeg', ${Number(quality)}).split(',')[1]; }
  } catch (e) { out.err = String((e && e.name) || e); }
  return JSON.stringify(out);
})()`;
}

/**
 * 看一眼页面报告：'ok' 有画面可取；'loading' 视频还没出画面（刚换条、还在加载）；'black' 有画面但是黑的；
 * 'blocked' 读不了视频像素（退回屏幕截图）；'none' 页面上没有视频。
 */
export function judgeFrame(p) {
  if (!p || !p.found) return 'none';
  if (!p.hasFrame) return 'loading';
  if (p.err) return 'blocked';
  if (typeof p.lum === 'number' && p.lum < BLACK_LUM) return 'black';

  return 'ok';
}

/** 一路 CDP 连接，按 id 对应回包，每条请求自己带超时。 */
function openCdp(wsUrl) {
  const ws = new WebSocket(wsUrl);
  const waiting = new Map();
  let nextId = 0;
  let dead = null;
  const failAll = (err) => { dead = err;

 for (const [, w] of waiting) { clearTimeout(w.timer); w.reject(err); }

 waiting.clear(); };

  const ready = new Promise((resolve, reject) => { ws.addEventListener('open', () => resolve()); ws.onerror = () => { const e = new Error('连不上抖音窗口'); failAll(e); reject(e); }; });
  ws.addEventListener('close', () => failAll(dead || new Error('抖音窗口连接断了')));
  ws.onmessage = (ev) => {
    let msg;

 try { msg = JSON.parse(String(ev.data)); } catch { return; }

    const w = waiting.get(msg.id);

 if (!w) return;

    waiting.delete(msg.id); clearTimeout(w.timer);

    if (msg.error) w.reject(new Error(msg.error.message || 'CDP 出错')); else w.resolve(msg.result);
  };

  return {
    ready,
    send(method, params, ms = 5000) {
      if (dead) return Promise.reject(dead);

      return new Promise((resolve, reject) => {
        const id = ++nextId;
        const timer = setTimeout(() => { waiting.delete(id); reject(new Error('截图超时')); }, ms);
        waiting.set(id, { resolve, reject, timer });

        try { ws.send(JSON.stringify({ id, method, params })); } catch (error) { waiting.delete(id); clearTimeout(timer); reject(error); }
      });
    },
    close() { try { ws.close(); } catch { /* ignore */ } }
  };
}

/**
 * 给妹妹正在看的视频取一帧 jpeg（只读）。返回 { jpeg: Buffer|null, why, how }：
 *   jpeg 有 → how 是 'video'（从 <video> 里取的当前帧）或 'screenshot'（读不了像素时退回的屏幕截图）；
 *   jpeg 没有 → why 说明：'loading'（等了 waitMs 还没出画面）/ 'black'（一直是黑的）/ 'none'（页面上没有视频）。
 * 真的黑场（正在播、已经播过 1 秒以上，画面就是黑的）算有画面，照给，why 写 'dark'。
 */
export async function captureVideoFrame(wsUrl, { waitMs = 6000, stepMs = 500, timeoutMs = 15_000, maxW = 960, quality = 0.72, openImpl = openCdp } = {}) {
  const cdp = openImpl(wsUrl);
  const deadline = Date.now() + timeoutMs;
  const evalJs = async (expression) => {
    const left = Math.max(1500, deadline - Date.now());
    const r = await cdp.send('Runtime.evaluate', { expression, returnByValue: true }, left);

    try { return JSON.parse(r?.result?.value || 'null'); } catch { return null; }
  };

  try {
    await Promise.race([cdp.ready, new Promise((_, rej) => setTimeout(() => rej(new Error('连不上抖音窗口')), 4000))]);
    const until = Date.now() + waitMs;
    let p = null, verdict = 'none';

    for (;;) {
      p = await evalJs(frameProbeJs());
      verdict = judgeFrame(p);

      if (verdict === 'ok' || verdict === 'blocked' || verdict === 'none') break;
      if (Date.now() + stepMs > until || Date.now() > deadline - 3000) break;

      await new Promise((r) => setTimeout(r, stepMs));
    }

    if (verdict === 'black' && p.t > 1 && !p.paused) verdict = 'dark'; // 真的黑场，照给
    if (verdict === 'ok' || verdict === 'dark') {
      const q = await evalJs(frameProbeJs({ wantJpeg: true, maxW, quality }));

      if (q?.jpeg) return { jpeg: Buffer.from(q.jpeg, 'base64'), why: verdict === 'dark' ? 'dark' : 'ok', how: 'video' };
      if (!q?.err) return { jpeg: null, why: 'loading', how: '' };

      verdict = 'blocked';
    }

    if (verdict === 'blocked' && p?.rect?.w > 2 && p?.rect?.h > 2) {
      const s = await cdp.send('Page.captureScreenshot', { format: 'jpeg', quality: 60, clip: { x: p.rect.x, y: p.rect.y, width: p.rect.w, height: p.rect.h, scale: 1 } }, Math.max(1500, deadline - Date.now()));

      if (s?.data) return { jpeg: Buffer.from(s.data, 'base64'), why: 'ok', how: 'screenshot' };
    }

    return { jpeg: null, why: verdict === 'blocked' ? 'loading' : verdict, how: '' };
  } finally { cdp.close(); }
}

/** 老接口：给妹妹正在看的视频取一张 jpeg，取不到就抛错（现在走 captureVideoFrame）。 */
export async function captureJpeg(wsUrl, opts = {}) {
  const r = await captureVideoFrame(wsUrl, opts);

  if (r.jpeg) return r.jpeg;

  throw new Error(r.why === 'none' ? '页面上没找到视频' : '视频还没出画面');
}

function readJsonl(file, tail = 300) {
  try { return fs.readFileSync(file, 'utf8').split('\n').slice(-tail).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
}

function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }

/** 妹妹对某条视频的记录（标题、作者、她自己的感想），按视频号找最后一次。 */
export function impressionOf(videoId, rows) {
  let hit = null;

  for (const j of rows) if (j?.videoId === videoId) hit = j;

  return hit;
}

/** 妹妹在抖音上做的事（since 之后）：私信回了谁、转给了谁。点赞收藏按视频号查。 */
export function douyinActions(sinceMs, { inbox, share }) {
  const out = [];

  for (const e of inbox) {
    if (e?.direction !== 'outgoing' || !(Number(e.at) > sinceMs)) continue;

    const what = e.text ? `「${String(e.text).replaceAll(/\s+/g, ' ').slice(0, 80)}」` : e.media?.type === 'shared-work' ? `一条视频${e.media.author ? `（@${e.media.author}）` : ''}` : '一条消息';
    out.push({ at: Number(e.at), line: `私信给 ${e.name || '朋友'}：${what}` });
  }

  for (const op of share?.operations || []) {
    const at = Date.parse(op?.completedAt || op?.startedAt || '');

    if (!(at > sinceMs) || op?.status !== 'confirmed') continue;

    const to = op.recipientName || op.recipient?.name || op.targetName || op.toName || '';
    out.push({ at, line: `把一条视频转给了${to || '朋友'}` });
  }

  return out.sort((a, b) => a.at - b.at).slice(-8).map((x) => x.line);
}

/**
 * 陪看的状态机：每分钟 tick 一次。
 *   - 妹妹真的在看（isWatching）、并且页面上的视频号变了 → 截一张图，记进 seen（最多留 6 条）；
 *     她没在看时页面上的变化只记住不推（2026-10-31）；
 *   - 到了该叫姐姐看的时候（有没给她看过的、离上次至少 everyMin 分钟）→ 返回要给她的东西。
 */
export function createCowatch({ log = () => {}, everyMin = 6, fetchImpl = fetch, captureImpl = captureVideoFrame, waitMs = 6000, isWatching = () => true } = {}) {
  // isWatching：妹妹这会儿真的在看吗（返回布尔，或 { watching, why }）。默认永远是，sister.mjs 接线时传 whaleWatching。
  // 判断本身出错就按「不在看」处理：宁可漏推一回，也不再冤枉她。
  const whoWatching = () => {
    try {
      const r = isWatching();

      return r && typeof r === 'object' ? { watching: r.watching === true, why: String(r.why || '') } : { watching: r === true, why: '' };
    } catch (error) { log('陪看：判断妹妹在不在看出错，当她没在看：', error?.message ?? error);

 return { watching: false, why: 'error' }; }
  };

  let lastVideo = '';
  let lastChangeAt = 0;
  let lastWakeAt = 0;
  let lastActionsAt = Date.now();
  const seen = [];

  /** 取一帧存进这条记录；取不到只记原因，不给黑图（2026-10-30）。 */
  async function grab(page, entry) {
    entry.tries += 1;

    try {
      const r = await captureImpl(page.webSocketDebuggerUrl, { waitMs });

      if (r?.jpeg) { entry.shot = r.jpeg; entry.why = ''; } else entry.why = r?.why || 'loading';
    } catch (error) { entry.why = 'error'; log('陪看截图失败：', error.message); }
  }

  async function tick() {
    let targets;

    try { targets = await (await fetchImpl('http://127.0.0.1:9227/json/list', { signal: AbortSignal.timeout(4000) })).json(); } catch { return; }

    const page = pickWatchPage(targets);
    const vid = page ? videoIdOf(page.url) : '';

    if (!vid) return;

    const who = whoWatching();

    if (!who.watching) {
      // 妹妹没在看（睡着了 / 没在跑自主观看）：页面上的视频是上回留下的旧页面，或者抖音合集自己连播的。
      // 只悄悄记住现在是哪条，不截图、不记进 seen、不动 lastChangeAt —— 不算她在刷，也别让姐姐去说她。
      if (vid !== lastVideo) { lastVideo = vid; log(`陪看：页面上的视频换成了 ${vid}，但小鲸鱼没在看（${who.why || '没在看'}），不算她在刷，不叫姐姐`); }

      return;
    }

    if (vid === lastVideo) {
      // 同一条：上回没取到画面的（刚换条还在加载等），这回再试，最多 3 回
      const last = seen.at(-1);

      if (last && last.videoId === vid && !last.shot && !last.shown && last.tries < 3 && last.why !== 'none') await grab(page, last);

      return;
    }

    lastVideo = vid;
    lastChangeAt = Date.now();
    const entry = { videoId: vid, at: Date.now(), shot: null, shown: false, tries: 0, why: '' };
    seen.push(entry);

    if (seen.length > 6) seen.shift();

    await grab(page, entry);
  }

  /** 妹妹还在刷（3 分钟内换过视频，而且她这会儿真的在看）。 */
  const watching = () => Date.now() - lastChangeAt < 3 * 60e3 && whoWatching().watching;

  /** 该叫姐姐了吗（everyOverride：她自己定的间隔，分钟）；是的话返回 { text, images, commit }。 */
  function due(everyOverride = null) {
    // 攒了很久没给姐姐看的作废（妹妹后来睡了 / 姐姐一直忙），不再拿旧画面说「她刚刷到」
    const fresh = seen.filter((x) => !x.shown && Date.now() - x.at < STALE_MS);
    const gap = Number(everyOverride) > 0 ? Number(everyOverride) : everyMin;

    if (fresh.length === 0 || Date.now() - lastWakeAt < gap * 60e3) return null;
    if (!whoWatching().watching) return null;

    const rows = readJsonl(path.join(PLUGIN_STATE, 'video-impressions.jsonl'));
    const react = readJson(path.join(PLUGIN_STATE, 'react-ledger.json'))?.videos || {};
    const items = fresh.slice(-3);
    const lines = items.map((x, i) => {
      const imp = impressionOf(x.videoId, rows);
      const r = react[x.videoId] || {};
      const did = [r.like ? '点了赞' : '', r.collect ? '收藏了' : ''].filter(Boolean).join('、');
      const title = imp?.title ? `《${String(imp.title).replaceAll(/\s+/g, ' ').slice(0, 70)}》${imp.author ? ` @${imp.author}` : ''}` : '（标题还没读出来）';
      const her = imp?.reflection ? `\n   她当时的反应：${String(imp.reflection).replaceAll(/\s+/g, ' ').slice(0, 120)}` : '';

      return `${i + 1}. ${title}${x.shot ? '（附了截图）' : '（这条没截到画面，那会儿视频还没出来）'}${did ? `，她${did}` : ''}${her}`;
    });
    const actions = douyinActions(lastActionsAt, {
      inbox: readJsonl(path.join(PLUGIN_STATE, 'chat-inbox.jsonl')),
      share: readJson(path.join(PLUGIN_STATE, 'share-ledger.json'))
    });
    const text = `${lines.join('\n')}${actions.length > 0 ? `\n[她在抖音上还做了这些]\n${actions.join('\n')}` : ''}`;
    const images = items.filter((x) => x.shot).map((x) => ({ data: x.shot, mime: 'image/jpeg' }));

    return {
      text,
      images,
      commit() { for (const x of items) x.shown = true;

 lastWakeAt = Date.now(); lastActionsAt = Date.now(); }
    };
  }

  return { tick, watching, due, _seen: seen };
}
