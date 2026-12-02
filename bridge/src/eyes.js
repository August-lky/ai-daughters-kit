// 新眼睛（2026-11-05 老大：「把新的眼睛也处理好」）：两个女儿共用的一套，核心是 dsh-see-now（Apache-2.0，0.1.1）。
//
// 它跟旧的看图（image-view.js）差在哪：
//   - 旧的：动图 / 视频按时间均匀抽 6 帧拼 3×2，不管画面变没变；
//   - 新的：每帧先打「变了多少」的分，只留换了画面、或一直在动攒够了量的那几帧，拼进按 token 对齐的画布（low 档 798×462 ≈ 222 token）。
// 用法两种：
//   seeFile(路径)            → 她自己的工具 eyes_look：看家里的图片 / 视频文件（不看屏幕，看屏幕的事写在 workspace/妈妈/方案-新眼睛与刷视频-2026-11-05.md）；
//   shadowLook(字节, 旧结果)  → 影子：老路照常给她看，新眼睛背地里也看一遍，只往 logs/eyes-shadow.jsonl 记两边的差别和花费，不给她看。
// see-now 装在妹妹的 DSH profile 里（C:\Users\admin\.dsh\profiles\tauri\node_modules\dsh-see-now），这里按路径引用，不另装一份；
// 换位置用环境变量 SEE_NOW_DIR。找不到就说一声看不了，不抛错、不拖垮工具进程。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFile } from 'node:child_process';
import { pathToFileURL, fileURLToPath } from 'node:url';
import { DEFAULT_FFMPEG, sniffMime, imageSize, maybeAnimated } from './image-view.js';
import { noteLook, whyOf } from './organs/eyes-organ.js'; // 2026-11-05 眼睛器官：eyes_look 看完报一声

export const SEE_NOW_DIR = process.env.SEE_NOW_DIR || path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-see-now');
const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
export const SHADOW_LOG = path.join(ROOT, 'logs', 'eyes-shadow.jsonl');
const SIZES = { low: [798, 450], standard: [1050, 600] };
const VIDEO_EXT = /\.(?:mp4|webm|mov|mkv|avi|flv|m4v|gif)$/i;
const IMAGE_EXT = /\.(?:png|jpe?g|webp|bmp|gif)$/i;
const MAX_VIDEO_SEC = 300;   // 一次最多看 5 分钟，再长的分段看
const MAX_SHEETS = 6;        // 一次最多交 6 张拼图（low 档约 1300 token）

export const EYES_TOOL = {
  name: 'eyes_look',
  description: '用眼睛看一个图片或视频文件（你自己家里的，相对路径；QQ 收到的文件存好后也在里面）。视频会从头看到尾，只留画面换了、或者一直在动的那几帧，拼成几张图给你，每格左上角是帧号，文字里写着每帧在第几秒。' +
    'quality 默认 low（看场景、表情、动作够了）；字太小看不清就用 standard。from 是从第几秒开始看，长视频可以分段。',
};

let libPromise = null;
/** 懒加载 see-now 的几块（第一次用到才 import，工具进程起的时候不碰它）。 */
export function loadSeeNow(dir = SEE_NOW_DIR) {
  if (!libPromise || dir !== SEE_NOW_DIR) {
    const get = (f) => import(pathToFileURL(path.join(dir, 'src', f)).href);
    const p = Promise.all([get('capture.js'), get('pipeline.js'), get('tokens.js')])
      .then(([capture, pipeline, tokens]) => ({ capture, pipeline, tokens }));

    if (dir !== SEE_NOW_DIR) return p;

    libPromise = p.catch((error) => { libPromise = null; throw error; });
  }

  return libPromise;
}

/** 文件画面的宽高（ffprobe；量不到回 null）。 */
export function probeDims(file, ffmpeg = DEFAULT_FFMPEG) {
  const ffprobe = String(ffmpeg).replace(/ffmpeg(\.exe)?$/i, 'ffprobe$1');

  return new Promise((resolve) => {
    execFile(ffprobe, ['-v', 'error', '-select_streams', 'v:0', '-show_entries', 'stream=width,height:stream_side_data=rotation', '-of', 'json', file], { windowsHide: true, timeout: 15000 }, (error, stdout) => {
      if (error) { resolve(null); return; }

      try {
        const st = JSON.parse(stdout).streams?.[0];
        const rot = Math.abs(Number(st?.side_data_list?.find((d) => d.rotation !== undefined)?.rotation) || 0);
        const w = Number(st?.width), h = Number(st?.height);
        resolve(w > 0 && h > 0 ? (rot === 90 || rot === 270 ? { width: h, height: w } : { width: w, height: h }) : null);
      } catch { resolve(null); }
    });
  });
}

/**
 * 2026-11-27：一格多大。原来不管原片什么比例都硬缩成档位的 798×450（see-now 对文件是 scale=宽:高，不保比例），
 * 方的表情、竖着拍的手机视频都被压扁了。现在按原片比例，面积跟档位一样（token 差不多），宽高取双数。量不到比例照旧用档位尺寸。
 */
export function cellSize(dims, quality = 'low') {
  const [W, H] = SIZES[quality] || SIZES.low;

  if (!dims?.width || !dims?.height) return [W, H];

  const ar = dims.width / dims.height;
  const area = W * H;
  const even = (v) => Math.max(64, 2 * Math.round(v / 2));

  return [even(Math.min(Math.sqrt(area * ar), dims.width < 64 ? 64 : 4096)), even(Math.sqrt(area / ar))];
}

/** 视频（或动图）文件 → 按画面变化挑帧拼成的几张图。返回 { sheets:[{png,w,h,tokens,frames}], frames, ms } 或抛错。 */
export async function watchFile(file, { quality = 'low', from = 0, maxSec = MAX_VIDEO_SEC, maxSheets = MAX_SHEETS, ffmpeg = DEFAULT_FFMPEG, lib = null, dims = undefined, integralSeconds = undefined, longEdge = undefined, perSheet = 2, maxFrames = 4 } = {}) {
  const { capture, pipeline, tokens } = lib || await loadSeeNow();
  const d = dims === undefined ? await probeDims(file, ffmpeg) : dims;
  // 2026-11-27：see-now 的拼图（pack.js）是按 16:9 画布排的，方的、竖的画面排进去会留一大片空白。
  // 不是 16:9 的就用它给竖屏窗口做的那套（region 几何：每格按原片比例、长边固定，2 帧并排 / 4 帧 2×2，整张接近方的，不拉伸不留白）。
  const ar = d?.width && d?.height ? d.width / d.height : 16 / 9;
  const useRegion = Math.abs(Math.log(ar / (16 / 9))) > 0.15;
  const edge = longEdge || (quality === 'standard' ? 1066 : 800);
  const [width, height] = useRegion
    ? (ar >= 1 ? [edge, Math.round(edge / ar)] : [Math.round(edge * ar), edge]).map((v) => Math.max(16, 2 * Math.round(v / 2)))
    : cellSize(d, quality);
  const regionOpts = useRegion ? { region: { x: 0, y: 0, w: d.width, h: d.height }, maxFrames: Math.min(6, Math.max(1, maxFrames)), preferFrames: Math.min(Math.min(6, Math.max(1, maxFrames)), Math.max(1, perSheet)), audioStrip: false } : {}; // perSheet：一张想拼几帧（视频 2，动图 4，一张看完）
  const fps = 12;
  // 看视频用 see-now 自己给文件回放定的门槛（cutAbs 7：短视频快切多，12 会漏掉一半镜头）
  // integralSeconds：攒够多少秒「中等动静」才多留一帧（see-now 默认 3）；一两秒一圈的动图要调低，不然晃来晃去也只剩一帧
  const p = pipeline.createPipeline({ width, height, fps, queueDepth: 0, cutAbs: 7, ...regionOpts, ...(integralSeconds ? { integralSeconds } : {}) });
  const t0 = Date.now();
  const src = { kind: 'file', path: file };
  let run = null;
  let n = 0;
  const startAt = Math.max(0, Number(from) || 0);
  run = capture.spawnFrames({
    source: src, width, height, fps, ffmpegPath: ffmpeg,
    onFrame: ({ t, buf }) => {
      n += 1;

      if (t < startAt) return;                           // 跳到 from 之前的帧（解码要走，但不打分）
      if (t - startAt > maxSec) { run?.stop();

 return; }

      p.push({ t, buf: Buffer.from(buf) });
    },
  });
  const done = await run.done.catch((error) => { if (!n) throw error;

 return { frames: n }; });
  const { sheets } = p.finish();
  const pick = sheets.length <= maxSheets ? sheets : sheets.filter((_, i) => i % Math.ceil(sheets.length / maxSheets) === 0).slice(0, maxSheets);

  return {
    sheets: pick.map((s) => ({ png: s.png, w: s.w, h: s.h, tokens: tokens.imageTokens(s.w, s.h), frames: s.frames.map((f) => f.t), from: s.from, to: s.to })),
    allSheets: sheets.length, decoded: done?.frames ?? n, ms: Date.now() - t0,
  };
}

/** 一张静态图在新眼睛里的样子：缩进档位画布，算 token（不重新编码，影子只要数字）。 */
export async function stillCost(dims, { quality = 'low', lib = null } = {}) {
  const { tokens } = lib || await loadSeeNow();
  const [W, H] = SIZES[quality] || SIZES.low;

  if (!dims) return { w: W, h: H, tokens: tokens.imageTokens(W, H) };

  const k = Math.min(1, W / dims.width, H / dims.height);
  const w = Math.max(1, Math.round(dims.width * k)), h = Math.max(1, Math.round(dims.height * k));

  return { w, h, tokens: tokens.imageTokens(w, h) };
}

/** 她的工具：看一个文件。roots 是允许看的目录（她自己的家）。返回 MCP content 数组。 */
export async function seeFile(rel, options = {}) {
  // 2026-11-05 眼睛器官：看家里的文件也记一笔（看清没有、几张图、多慢；不记文件名）
  const t0 = Date.now();
  const content = await seeFileNow(rel, options);
  const shown = content.filter((c) => c.type === 'image').length;
  noteLook({ kind: 'file', from: 'home', clear: shown > 0, why: shown > 0 ? '' : whyOf(content.find((c) => c.type === 'text')?.text), how: 'see-now', frames: shown || null, ms: Date.now() - t0 }).catch(() => {});

  return content;
}

async function seeFileNow(rel, { roots = [], quality = 'low', from = 0, lib = null } = {}) {
  const raw = String(rel || '').trim();

  if (!raw) return [{ type: 'text', text: '要看哪个文件？给一个你家里的相对路径。' }];

  const abs = roots.map((r) => path.resolve(r, raw.replace(/^[\\/]+/, ''))).find((p) => fs.existsSync(p));
  const inside = abs && roots.some((r) => { const d = path.relative(r, abs);

 return d && !d.startsWith('..') && !path.isAbsolute(d); });

  if (!abs || !inside) return [{ type: 'text', text: `没找到「${raw}」（只看你自己家里的文件）。` }];

  const buf = IMAGE_EXT.test(abs) && !/\.gif$/i.test(abs) ? fs.readFileSync(abs) : null;

  if (buf && sniffMime(buf)) {
    const c = await stillCost(imageSize(buf), { quality, lib });

    return [{ type: 'image', mimeType: sniffMime(buf), data: buf.toString('base64') }, { type: 'text', text: `「${raw}」（${c.w}×${c.h} 看的）` }];
  }

  if (!VIDEO_EXT.test(abs)) return [{ type: 'text', text: `「${raw}」不是图片也不是视频。` }];

  try {
    const r = await watchFile(abs, { quality, from, lib });

    if (r.sheets.length === 0) return [{ type: 'text', text: `「${raw}」里没看到画面（可能是纯音频或者文件坏了）。` }];

    const lines = r.sheets.map((s, i) => `第 ${i + 1} 张：${s.frames.length} 帧，${s.frames.map((t, j) => `${j + 1}=${(t).toFixed(1)}s`).join(' ')}`);
    const more = r.allSheets > r.sheets.length ? `（一共拼出 ${r.allSheets} 张，这里隔着挑了 ${r.sheets.length} 张；想细看哪段就用 from 从那儿开始）` : '';

    return [
      ...r.sheets.map((s) => ({ type: 'image', mimeType: 'image/png', data: s.png.toString('base64') })),
      { type: 'text', text: `「${raw}」${from ? `从第 ${from} 秒起` : ''}看完了${more}：\n${lines.join('\n')}` },
    ];
  } catch (error) {
    return [{ type: 'text', text: `「${raw}」没看成：${String(error?.message ?? error).slice(0, 200)}` }];
  }
}

/**
 * 影子：老路已经给她看了（old = viewImage 的结果，或视频拼图的字节），新眼睛背地里再看一遍，只记数字。
 * who: 'fish' | 'sister'；kind: 'image' | 'video'。不 await 也行，绝不抛错；EYES_SHADOW=0 关掉。
 */
export async function shadowLook(buf, { who = '', kind = 'image', old = null, log = SHADOW_LOG, lib = null, ffmpeg = DEFAULT_FFMPEG } = {}) {
  if (process.env.EYES_SHADOW !== '1' || !buf?.length) return null; // 2026-11-27 默认不跑了

  const t0 = Date.now();
  const rec = { at: new Date().toISOString(), who, kind, bytes: buf.length };
  let dir = null;

  try {
    const L = lib || await loadSeeNow();
    const oldDims = old?.buffer ? imageSize(old.buffer) : null;
    rec.old = old ? { kind: old.kind || kind, frames: old.frames || 1, bytes: old.buffer?.length || 0, w: oldDims?.width, h: oldDims?.height, tokens: oldDims ? L.tokens.imageTokens(oldDims.width, oldDims.height) : null } : null;

    if (kind === 'video' || maybeAnimated(buf)) {
      dir = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-eyes-'));
      const f = path.join(dir, kind === 'video' ? 'src.mp4' : `src.${(sniffMime(buf) || 'image/gif').split('/')[1]}`);
      fs.writeFileSync(f, buf);
      const r = await watchFile(f, { lib: L, ffmpeg, maxSec: kind === 'video' ? 30 : MAX_VIDEO_SEC }); // 视频跟老路一样只看前 30 秒，好比
      rec.new = { sheets: r.allSheets, frames: r.sheets.reduce((a, s) => a + s.frames.length, 0), tokens: r.sheets.reduce((a, s) => a + s.tokens, 0), at: r.sheets.flatMap((s) => s.frames), decoded: r.decoded, ms: r.ms };
    } else {
      const c = await stillCost(imageSize(buf), { lib: L });
      rec.new = { sheets: 1, frames: 1, w: c.w, h: c.h, tokens: c.tokens, ms: Date.now() - t0 };
    }
  } catch (error) {
    rec.error = String(error?.message ?? error).slice(0, 200);
  } finally {
    if (dir) { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 留在临时目录 */ } }
  }

  try { fs.mkdirSync(path.dirname(log), { recursive: true }); fs.appendFileSync(log, `${JSON.stringify(rec)}\n`); } catch { /* 记不下就算了 */ }

  return rec;
}
