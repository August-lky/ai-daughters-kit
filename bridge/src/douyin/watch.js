// 抖音新层：看一条作品 = 把作品视频文件下下来，交给 src/video-watch.js（新眼睛挑帧 + 耳朵分段听）。
// 下载走 safe-fetch（防内网、限大小），取作品详情接口里的播放地址。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { safeFetchBuffer } from '../safe-fetch.js';
import { videoWatch } from '../video-watch.js';

export const DOUYIN_VIDEO_MAX_BYTES = 80 * 1024 * 1024;

export async function downloadVideo(detail, { fetchBuffer = safeFetchBuffer, maxBytes = DOUYIN_VIDEO_MAX_BYTES } = {}) {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dy-video-'));
  const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 留在临时目录 */ } };

  const file = path.join(dir, `${detail.id}.mp4`);
  let lastError = null;

  for (const url of detail.playUrls || []) {
    try {
      const got = await fetchBuffer(url, maxBytes, { requireImage: false, timeoutMs: 60_000 });

      if (got?.buffer?.length) { fs.writeFileSync(file, got.buffer);

 return { file, bytes: got.buffer.length, cleanup }; }
    } catch (error) { lastError = error; }
  }

  cleanup();
  throw new Error(`视频没下下来${lastError ? `（${String(lastError.message || lastError).slice(0, 80)}）` : '（没有播放地址）'}`);
}

/** 看一条，返回 videoWatch 的结果（调用方决定给她看什么）。临时文件看完就删。 */
export async function watchDetail(detail, { from = 0, maxSec = 300, listen = true, fetchBuffer, watchImpl = videoWatch } = {}) {
  const got = await downloadVideo(detail, { fetchBuffer });

  try { return { ...(await watchImpl(got.file, { from, maxSec, listen })), bytes: got.bytes }; }
  finally { got.cleanup(); }
}

/** 影子用：只要数字。 */
export async function watchNumbers(detail, options = {}) {
  const r = await watchDetail(detail, { maxSec: 120, ...options });

  return { bytes: r.bytes, sheets: r.sheets.length, frames: r.sheets.reduce((a, s) => a + s.frames.length, 0), tokens: r.tokens, heardChars: r.heard.reduce((a, h) => a + h.text.length, 0), eyesMs: r.ms.eyes, earMs: r.ms.ear };
}
