// 本机补丁（2026-10-30，blackshot）：抖音截图一片黑——只读地查「视频有没有画面」，没有就等；截图是黑的就改用视频本身的当前帧。
//
// 原因：换条后抖音网址先变，<video> 要再过几秒才解出第一帧，这几秒播放器就是「黑底 + 播放三角」；
// douyin_screenshot 只截一下（seconds=0），正好截在这几秒里就是一整块黑。douyin_observe 会隔几秒连采几张，
// 后面几张是好的，所以「采帧」看着是通的。这里让截图（和采帧的每一张）先确认视频有画面再截。
// 本文件只放页面里的只读探测，不点、不滚；唯一会碰播放状态的地方在 core.mjs 的 capture（暂停着又没画面时才播一下，截完停回去）。
// ⚠ 第三方插件的本机补丁：插件更新 / 重装会连 core.mjs 里的补丁一起覆盖，更新后要检查 frame-grab.mjs 还在、capture 里还在用它。

const BLACK_LUM = 3; // 平均亮度低于这个数算「黑」

/** 页面里：找最大的 <video>，报告有没有画面和平均亮度（只读，画到 16x9 的离屏画布上量）。 */
function probeInPage() {
  let best = null;
  for (const v of document.querySelectorAll('video')) {
    const r = v.getBoundingClientRect();
    const a = Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left)) * Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top));
    if (a > 0 && (!best || a > best.a)) best = { a, v, r };
  }
  if (!best) return { found: false };
  const v = best.v, r = best.r;
  const out = {
    found: true, rs: v.readyState, paused: v.paused, t: v.currentTime, vw: v.videoWidth, vh: v.videoHeight,
    hidden: document.visibilityState !== 'visible',
    rect: { x: Math.max(0, r.left), y: Math.max(0, r.top), w: Math.min(innerWidth, r.right) - Math.max(0, r.left), h: Math.min(innerHeight, r.bottom) - Math.max(0, r.top) },
  };
  out.hasFrame = v.readyState >= 2 && v.videoWidth > 0;
  if (!out.hasFrame) return out;
  try {
    const c = document.createElement('canvas'); c.width = 16; c.height = 9;
    const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(v, 0, 0, 16, 9);
    const d = g.getImageData(0, 0, 16, 9).data; let s = 0;
    for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
    out.lum = Math.round(s / (d.length / 4) * 10) / 10;
  } catch (e) { out.err = String((e && e.name) || e); }
  return out;
}

/** 页面里：把视频当前帧画成 jpeg（base64，不带 data: 前缀）。 */
function frameInPage({ maxW, quality }) {
  let best = null;
  for (const v of document.querySelectorAll('video')) {
    const r = v.getBoundingClientRect();
    const a = Math.max(0, Math.min(innerWidth, r.right) - Math.max(0, r.left)) * Math.max(0, Math.min(innerHeight, r.bottom) - Math.max(0, r.top));
    if (a > 0 && (!best || a > best.a)) best = { a, v };
  }
  const v = best?.v;
  if (!v || v.readyState < 2 || !v.videoWidth) return null;
  const W = Math.min(maxW, v.videoWidth), H = Math.max(1, Math.round(W * v.videoHeight / v.videoWidth));
  const c = document.createElement('canvas'); c.width = W; c.height = H;
  c.getContext('2d').drawImage(v, 0, 0, W, H);
  return c.toDataURL('image/jpeg', quality).split(',')[1];
}

/** 页面里：解一张 jpeg（base64），量平均亮度；不走网络，不受页面的内容安全策略影响。 */
async function lumaInPage(b64) {
  const bin = atob(b64); const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) bytes[i] = bin.charCodeAt(i);
  const bmp = await createImageBitmap(new Blob([bytes], { type: 'image/jpeg' }));
  const c = document.createElement('canvas'); c.width = 24; c.height = 24;
  const g = c.getContext('2d', { willReadFrequently: true }); g.drawImage(bmp, 0, 0, 24, 24);
  const d = g.getImageData(0, 0, 24, 24).data; let s = 0;
  for (let i = 0; i < d.length; i += 4) s += 0.299 * d[i] + 0.587 * d[i + 1] + 0.114 * d[i + 2];
  return s / (d.length / 4);
}

/**
 * 看一眼探测结果：'ok' 有画面；'loading' 视频还没出画面（刚换条在加载，或一直没开始播）；
 * 'black' 有画面但整个是黑的；'blocked' 读不了视频像素；'none' 页面上没有视频。
 */
export function judgeFrame(p) {
  if (!p || !p.found) return 'none';
  if (!p.hasFrame) return 'loading';
  if (p.err) return 'blocked';
  if (typeof p.lum === 'number' && p.lum < BLACK_LUM) return 'black';
  return 'ok';
}

/** 截图是不是被截成了黑的：视频自己有画面（videoLum 够亮），截图的平均亮度却不到它的三成。 */
export function shotLooksBlack(videoLum, shotLuma) {
  return typeof videoLum === 'number' && typeof shotLuma === 'number' && videoLum >= 12 && shotLuma < videoLum * 0.3;
}

// 页面被风控 / 验证码占住时 evaluate 可能永远不回（见 core.mjs 开头 quickPageName 的说明），每次都给个上限。
function capped(promise, ms = 4000) {
  let timer;
  return Promise.race([promise, new Promise((_, reject) => { timer = setTimeout(() => reject(new Error('页面没有回应')), ms); })]).finally(() => clearTimeout(timer));
}

export async function probeFrame(page) {
  return await capped(page.evaluate(probeInPage));
}

/** 等视频出画面：每 stepMs 问一次，最多 maxMs；返回最后一次的探测结果（judgeFrame 判断）。 */
export async function waitForFrame(page, { maxMs = 6000, stepMs = 400, signal } = {}) {
  const until = Date.now() + maxMs;
  let p = null;
  for (;;) {
    signal?.throwIfAborted();
    p = await probeFrame(page);
    const verdict = judgeFrame(p);
    if (verdict === 'ok' || verdict === 'blocked' || verdict === 'none') return p;
    if (Date.now() + stepMs > until) return p;
    await new Promise((resolve) => setTimeout(resolve, stepMs));
  }
}

export async function videoFrameJpeg(page, { maxW = 1280, quality = 0.75 } = {}) {
  return await capped(page.evaluate(frameInPage, { maxW, quality }));
}

export async function imageMeanLuma(page, b64) {
  return await capped(page.evaluate(lumaInPage, b64));
}
