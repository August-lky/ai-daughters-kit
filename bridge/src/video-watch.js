// 看视频（2026-11-05 老大：B 站、QQ 视频走新眼睛；抖音重做那边直接复用这里）。两个女儿共用。
//
// 一条视频 = 画面（src/eyes.js：按「画面变了多少」挑帧，拼成 798×462 的图）+ 声音（src/ear.js：按每张图的时间段分段听，台词能对上画面）。
// 接口（抖音那边照这个用就行）：
//   videoWatch(文件, { quality, from, maxSec, listen })  → { sheets, allSheets, decoded, heard, ms, tokens }
//       sheets：[{ png, w, h, tokens, frames:[秒…], from, to }]；heard：[{ from, to, text }]（listen=false 时是 []）
//   videoContent(结果, { label, withHearing })            → MCP content 数组（图 + 一段文字：每帧第几秒、每段听到什么）
//   shadowVideo(文件, { who, source, old })                → 影子：新路背地里看一遍、听一遍，只往 logs/eyes-shadow.jsonl 记数字，不给她看
//   qqVideoToFile(段 data, { call, maxBytes })             → QQ 视频段下载成临时文件 { file, cleanup }（get_file 拿地址，走 safe-fetch）
// 2026-11-05 先影子一天：耳朵的结果只记不给（videoContent 默认 withHearing:false），B 站 bili_debrief 照旧给老的九宫格。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { watchFile, loadSeeNow, SHADOW_LOG } from './eyes.js';
import { hear, describeHearing, earAvailable } from './ear.js';
import { safeFetchBuffer } from './safe-fetch.js';

const MAX_HEAR_SEGMENTS = 6;      // 一条最多分 6 段听（一段起一次耳朵，几秒）
export const QQ_VIDEO_MAX_BYTES = 80 * 1024 * 1024;

/** 按每张拼图的时间段分段听：第 i 段从这张的第一帧听到下一张的第一帧（最后一张听到它的最后一帧后 3 秒）。 */
export function hearWindows(sheets, { from = 0, maxSec = 300 } = {}) {
  const wins = sheets.slice(0, MAX_HEAR_SEGMENTS).map((s, i, a) => {
    const start = i === 0 ? from : s.from;
    const end = i + 1 < a.length ? a[i + 1].from : Math.min(from + maxSec, s.to + 3);

    return { from: Number(start.toFixed(1)), to: Number(Math.max(start + 1, end).toFixed(1)) };
  });

  return wins;
}

/** 看一条视频（可选分段听）。listen=true 时耳朵不在也不报错，只是 heard 为空。 */
export async function videoWatch(file, { quality = 'low', from = 0, maxSec = 300, maxSheets, listen = true, lib = null, hearImpl = hear, perSheet } = {}) {
  const t0 = Date.now();
  const seen = await watchFile(file, { quality, from, maxSec, maxSheets, lib, ...(perSheet ? { perSheet } : {}) });
  const eyesMs = Date.now() - t0;
  const heard = [];

  if (listen && seen.sheets.length > 0 && (hearImpl !== hear || earAvailable())) {
    for (const w of hearWindows(seen.sheets, { from, maxSec })) {
      try {
        const h = await hearImpl(file, { start: w.from, seconds: w.to - w.from });
        heard.push({ ...w, text: describeHearing(h) });
      } catch (error) {
        heard.push({ ...w, text: '', error: String(error?.message ?? error).slice(0, 120) });
      }
    }
  }

  return {
    ...seen, heard,
    ms: { eyes: eyesMs, ear: Date.now() - t0 - eyesMs },
    tokens: seen.sheets.reduce((a, s) => a + s.tokens, 0),
  };
}

/** 结果 → 给她看的 content。withHearing=false（影子期）时只给画面。 */
export function videoContent(r, { label = '这段视频', withHearing = false } = {}) {
  if (!r?.sheets?.length) return [{ type: 'text', text: `${label}里没看到画面（可能是纯音频或者文件坏了）。` }];

  const lines = r.sheets.map((s, i) => `第 ${i + 1} 张：${s.frames.length} 帧，${s.frames.map((t, j) => `${j + 1}=${t.toFixed(1)}s`).join(' ')}`);
  const more = r.allSheets > r.sheets.length ? `（一共拼出 ${r.allSheets} 张，这里隔着挑了 ${r.sheets.length} 张）` : '';
  const ears = withHearing ? r.heard.filter((h) => h.text).map((h) => `${h.from}–${h.to}s 听到的：\n${h.text}`) : [];

  return [
    ...r.sheets.map((s) => ({ type: 'image', mimeType: 'image/png', data: s.png.toString('base64') })),
    { type: 'text', text: [`${label}${more}（每格左上角是帧号）：`, ...lines, ...ears].join('\n') },
  ];
}

/**
 * 影子：老路已经给她看了，新路背地里再看一遍、分段听一遍，只记数字（不存画面、不存听到的原文，只存字数）。
 * old：{ frames, bytes, tokens, ms, heardChars } 老路知道多少填多少。EYES_SHADOW=0 关。绝不抛错。
 */
export async function shadowVideo(file, { who = '', source = '', old = null, log = SHADOW_LOG, lib = null, hearImpl = hear, maxSec = 120 } = {}) {
  if (process.env.EYES_SHADOW !== '1' || !file || !fs.existsSync(file)) return null; // 2026-11-27 视频都走新眼睛了，影子默认不跑（EYES_SHADOW=1 才跑）

  const rec = { at: new Date().toISOString(), who, kind: 'video', source, bytes: fs.statSync(file).size, old };

  try {
    const L = lib || await loadSeeNow();

    if (old?.w && old?.h && (old.tokens === null || old.tokens === undefined)) rec.old = { ...old, tokens: L.tokens.imageTokens(old.w, old.h) };

    const r = await videoWatch(file, { maxSec, lib: L, hearImpl });
    rec.new = {
      sheets: r.allSheets, given: r.sheets.length, frames: r.sheets.reduce((a, s) => a + s.frames.length, 0),
      at: r.sheets.flatMap((s) => s.frames), tokens: r.tokens, decoded: r.decoded, ms: r.ms,
      heard: r.heard.map((h) => ({ from: h.from, to: h.to, chars: h.text.length, ...(h.error ? { error: h.error } : {}) })),
    };
  } catch (error) {
    rec.error = String(error?.message ?? error).slice(0, 200);
  }

  try { fs.mkdirSync(path.dirname(log), { recursive: true }); fs.appendFileSync(log, `${JSON.stringify(rec)}\n`); } catch { /* 记不下就算了 */ }

  return rec;
}

/** QQ 视频段 → 临时文件。call 是 OneBot 调用（get_file 拿真地址）；失败抛错，调用方说「没拿到」。 */
export async function qqVideoToFile(data, { call, fetchBuffer = safeFetchBuffer, maxBytes = QQ_VIDEO_MAX_BYTES } = {}) {
  const urls = [];
  const push = (u) => { const s = String(u ?? '').trim();

 if (/^https?:\/\//i.test(s) && !urls.includes(s)) urls.push(s); };

  push(data?.url);
  let local = '';

  if (data?.file && call) {
    try {
      const info = await call('get_file', { file: String(data.file) });
      push(info?.url);

      if (info?.file && !/^https?:/i.test(info.file) && fs.existsSync(info.file)) local = info.file;
    } catch { /* 拿不到就只用 url */ }
  }

  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-video-'));
  const cleanup = () => { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 留在临时目录 */ } };

  const file = path.join(dir, 'v.mp4');

  try {
    if (local) { fs.copyFileSync(local, file);

 return { file, cleanup }; }

    let lastErr = null;

    for (const u of urls) {
      try {
        // 2026-11-06：safeFetchBuffer 默认只收图片，视频要明说（原来 get_file 没给本地文件时，下下来也被当成「不是图片」拒掉）
        const got = await fetchBuffer(u, maxBytes, { requireImage: false, timeoutMs: 60_000 });

        if (got?.buffer?.length) { fs.writeFileSync(file, got.buffer);

 return { file, cleanup }; }
      } catch (error) { lastErr = error; }
    }

    throw lastErr || new Error('这条视频拿不到地址');
  } catch (error) { cleanup(); throw error; }
}
