// 抖音专用 Edge「用了才开、闲了就关、窗口不上前台」（2026-12-07 老爹：
// 「把姐妹俩的抖音专用 edge 改为最小化运行，不要让它总是显示在前台。专用 edge 进程改为姐妹俩刷抖音了才打开，
//   不要姐妹俩一启动就开个 chat 界面的 edge 专用进程」）。
//
// - 窗口放到屏幕外，不最小化：最小化以后页面不出画面（她看不见视频，插件还会把窗口拉回前台），
//   12-07 在新机器上实测屏幕外的普通窗口照样出画面（rAF 每秒约 200 帧）、截图正常、visibilityState 是 visible。
// - 最后一次用抖音的时间记在一个小文件里（姐姐：state/video-tools/last-use-sister.json；
//   妹妹：插件 state/last-use.json，插件自己的工具和桥接这边的新工具都往里写）。闲过 EDGE_IDLE_MS 就把 Edge 整个关掉。
// - 私信跟着 Edge 走：Edge 开着（她在刷）时私信照常收、照常回；关着时私信等她下次刷抖音再看。

import fs from 'node:fs';
import path from 'node:path';

export const OFFSCREEN = Object.freeze({ left: -32_000, top: -32_000 });
// 只挪位置、不改大小：12-07 试过把窗口压成 1280×800，评论框就点不着了（字没输进去）
export const OFFSCREEN_ARGS = Object.freeze([`--window-position=${OFFSCREEN.left},${OFFSCREEN.top}`]);
export const EDGE_IDLE_MS = 15 * 60_000;

/** 记一笔「刚用过抖音」。写不下就算了，最多早一点关窗口。 */
export function markUse(file, tool = '', now = Date.now()) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, JSON.stringify({ at: now, tool }));
  } catch { /* 记不下就算了 */ }
}

/** 最后一次用抖音的时间（毫秒），没记过是 0。 */
export function lastUseAt(file) {
  try { return Number(JSON.parse(fs.readFileSync(file, 'utf8')).at) || 0; } catch { return 0; }
}

/** 这会儿算不算「还在用」：idleMs 之内用过。 */
export function inUse(file, { now = Date.now(), idleMs = EDGE_IDLE_MS } = {}) {
  return now - lastUseAt(file) < idleMs;
}

/** 一把文件锁还新鲜（有人正拿着页面在做事），就别关 Edge。 */
export function lockFresh(file, { now = Date.now(), maxAgeMs = 5 * 60_000 } = {}) {
  try { return now - fs.statSync(file).mtimeMs < maxAgeMs; } catch { return false; }
}
