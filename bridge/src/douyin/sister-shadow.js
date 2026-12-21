// 姐姐的抖音影子（方案第十四节；老大 11-05 给她登好号以后）。
// 她还没有抖音工具，这一步只做「看护 + 记录」：每 10 分钟只读看一次她的 Edge 在不在、登没登着、占多少内存，
// 超了门槛（config 的 douyinWatchdog.maxEdgeGB，4G）就正常关掉再开（只管她那一个 Edge）。
// 不替她刷、不点任何东西、不碰妹妹的窗口。记在 logs/douyin-shadow-sister.jsonl。
// 她的工具进程每个会话各起一份，所以拿一把锁：同一时刻只有一份在看护。DOUYIN_SISTER_SHADOW=0 关。

import fs from 'node:fs';
import path from 'node:path';
import { SISTER, alive, closeEdge, closeWatch, edgeMemoryGB, ensureChat, guardOnce } from './sister-edge.js';
import { inUse, lockFresh } from './edge-use.js'; // 2026-12-07 用了才开、闲了就关
import { SISTER_CHAT_SHADOW_ON, chatShadowOnce } from './sister-chat-shadow.js';
import { inboxOn, peekInbox } from './inbox-watch.js'; // 2026-11-11 互动消息：醒着时顺手只读看一眼有没有新的
import { Browser } from './cdp.js';
import * as L from './locators.js';

const pidAlive = pid => { try { process.kill(pid, 0);

 return true; } catch (error) { return error.code === 'EPERM'; } };

export function takeLock(file, pid = process.pid) {
  try { const held = JSON.parse(fs.readFileSync(file, 'utf8'));

 if (held.pid !== pid && pidAlive(held.pid)) return false; } catch { /* 没有锁 */ }

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ pid, at: new Date().toISOString() }));

  return true;
}

/** 只读看一眼：窗口在不在、登没登着（看她那个刷视频窗口，没有就看第一页；不开新页）。 */
export async function lookOnce({ port = SISTER.port, connect = Browser.connect } = {}) {
  if (!await alive(port)) return { open: false };

  const browser = await connect(port);

  try {
    const pages = await browser.pages();
    const result = { open: true, pages: pages.length };
    const target = pages.find(item => item.url.startsWith(L.ORIGIN)) || pages[0];

    if (target) {
      const { sessionId } = await browser.send('Target.attachToTarget', { targetId: target.targetId, flatten: true }, undefined, { timeoutMs: 5000 });
      const value = await browser.send('Runtime.evaluate', { expression: `(${L.pageFlags})(${JSON.stringify(L.ORIGIN)})`, returnByValue: true }, sessionId, { timeoutMs: 5000 }).then(r => r.result?.value).catch(() => null);
      await browser.send('Target.detachFromTarget', { sessionId }).catch(() => {});

      if (value) Object.assign(result, { onDouyin: value.onDouyin, loggedIn: value.loggedIn, verify: value.verify });
    }

    return result;
  } finally { browser.close(); }
}

/** 姐姐睡着没有（她自己的 sister/state/sister-state.json 里的 sleep）。读不到当醒着。 */
export function sisterAsleep(root, now = Date.now()) {
  try { const {sleep} = JSON.parse(fs.readFileSync(path.join(root, 'sister', 'state', 'sister-state.json'), 'utf8'));

 return Boolean(sleep && now < sleep.until); } catch { return false; }
}

// 11-05 晚老大：私信窗口一直挂着收消息（Edge 不在就起来、私信窗口回消息页），睡着把刷视频那页关掉；醒来不自动开刷。
// 2026-12-07 老爹改了：「刷抖音了才打开，不要一启动就开个 chat 界面的 Edge」。
// 现在 Edge 没开就不管（不替她拉起）；开着但她闲了 15 分钟、或者睡着了，就整个关掉（她手上正拿着页面时不关）；
// 她在用的时候照旧把私信窗口挂在消息页、收私信。要用时由看视频 / 私信工具自己叫起来（sister-edge.js wakeEdge）。
export function startSisterShadow({ root, config = {}, everyMs = 10 * 60_000, guard = guardOnce, look = lookOnce, memory = edgeMemoryGB, chat = ensureChat, close = closeWatch, asleep = () => sisterAsleep(root), chatShadow = chatShadowOnce, inbox = peekInbox,
  isUp = alive, shut = closeEdge, used = file => inUse(file), toolBusy = file => lockFresh(file) } = {}) {
  if (process.env.DOUYIN_SISTER_SHADOW === '0') return null;

  const lock = path.join(root, 'state', 'douyin-sister-shadow.lock');
  const log = path.join(root, 'logs', 'douyin-shadow-sister.jsonl');
  const port = Number(config?.douyin?.sisterPort) || SISTER.port;
  const maxGB = Number(config?.douyinWatchdog?.maxEdgeGB) || 4;
  const useFile = path.join(root, 'state', 'video-tools', 'last-use-sister.json');
  const toolLock = path.join(root, 'state', 'video-tools', 'douyin-sister.lock');
  const write = value => { try { fs.mkdirSync(path.dirname(log), { recursive: true }); fs.appendFileSync(log, `${JSON.stringify({ at: new Date().toISOString(), ...value })}\n`); } catch { /* 记不下就算了 */ } };

  let running = false;
  const tick = async () => {
    if (running || !takeLock(lock)) return;

    running = true;

    try {
      if (!await isUp(port)) return; // 没开着：她没在刷，不替她开

      const sleepingNow = asleep();

      if ((sleepingNow || !used(useFile)) && !toolBusy(toolLock)) {
        const ok = await shut({ port });
        write({ type: 'sister.edge_closed', why: sleepingNow ? 'asleep' : 'idle', ok });

        return;
      }

      const kept = await chat({ port }).then(r => ({ chatKept: true, ...(r.started ? { edgeStarted: true } : {}), ...(r.chat?.created ? { chatCreated: true } : {}), ...(r.chat?.adopted ? { chatAdopted: true } : {}), ...(r.chat?.closedExtra ? { closedExtra: r.chat.closedExtra } : {}) }), error => ({ chatKept: false, chatError: String(error?.message ?? error).slice(0, 120) }));
      const sleeping = asleep();
      const closedWatch = await close({ port, onlyBlank: !sleeping }).catch(() => false); // 睡着关刷视频窗口；醒着只关留下的空白窗口
      write({ type: 'sister.chat', ...kept, asleep: sleeping, ...(closedWatch ? { watchClosed: true } : {}) });
      // 11-05 晚：私信影子（只读、只记她会回什么，不发；见 sister-chat-shadow.js）。睡着不看，出错只记一笔
      if (SISTER_CHAT_SHADOW_ON() && !sleeping && kept.chatKept) await chatShadow({ root, config, port }).catch(error => write({ type: 'sister.chat_shadow_error', message: String(error?.message ?? error).slice(0, 160) }));
      if (inboxOn(config) && !sleeping && kept.chatKept) await inbox({ root, who: 'sister', port }).then(r => { if (r?.n) write({ type: 'sister.inbox', n: r.n }); }, error => write({ type: 'sister.inbox_error', message: String(error?.message ?? error).slice(0, 120) }));
      const seen = await look({ port });
      const gb = seen.open ? await memory({}) : null;
      const guarded = seen.open && gb !== null && gb >= maxGB ? await guard({ maxGB, port, memory: async () => gb, log: line => write({ type: 'sister.guard', line }) }) : null;
      write({ type: 'sister.look', ...seen, gb, ...(guarded ? { recycled: guarded.recycled } : {}) });
    } catch (error) { write({ type: 'sister.error', message: String(error?.message ?? error).slice(0, 160) }); }
    finally { running = false; }
  };

  const first = setTimeout(tick, 60_000);
  const timer = setInterval(tick, everyMs);
  first.unref?.(); timer.unref?.();

  return { stop: () => { clearTimeout(first); clearInterval(timer); }, tick };
}
