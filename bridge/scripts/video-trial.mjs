// 新眼睛试跑（2026-11-06）：logs/eyes-shadow.jsonl 里 source=bili / qq 的视频记录到现在是 0 条（她们这两天没看过这类视频），11-14 校准时没有数字可看，
// 所以拿本机已经有的视频文件走一遍 shadowVideo（新路：按画面变化挑帧 + 分段听），把帧、token、耗时写成报告。
// 只读：不联网、不下载、不碰 Edge、不碰活的 logs/eyes-shadow.jsonl（记录写到报告旁边）；不存画面、不存听到的原文，只有数字。
// 素材：~/.dsh/shots/video 里 bili_debrief 以前下下来的 mp4（旁边的 -3x3.jpg 就是老路给她的九宫格，拿来比 token），外加 ffmpeg 现做的一条测试片。
// 用法：node scripts/video-trial.mjs [--count 5] [--max-sec 120] [--dir 目录] [--no-ear] [--out 目录]
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { DEFAULT_FFMPEG, imageSize } from '../src/image-view.js';
import { loadSeeNow } from '../src/eyes.js';
import { earAvailable } from '../src/ear.js';
import { shadowVideo } from '../src/video-watch.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const argOf = (name, fallback) => { const i = process.argv.indexOf(`--${name}`);

  return i === -1 ? fallback : process.argv[i + 1]; };

const COUNT = Number(argOf('count', 5));
const MAX_SEC = Number(argOf('max-sec', 120));
const DIR = argOf('dir', path.join(os.homedir(), '.dsh', 'shots', 'video'));
const OUT = argOf('out', path.join(ROOT, 'workspace', '妈妈', '新眼睛影子'));
const noEar = process.argv.includes('--no-ear');
const MAX_BYTES = 150 * 1024 * 1024; // 太大的不挑，试跑不用把机器占满
const OLD_FRAMES = { '3x3': 9, '4x4': 16 };

/** 按大小排好，均匀挑几条（大的小的都有）。 */
function pickFiles() {
  let names = [];

  try { names = fs.readdirSync(DIR).filter((n) => n.endsWith('.mp4')); } catch { return []; }

  const all = names.map((n) => ({ file: path.join(DIR, n), bytes: fs.statSync(path.join(DIR, n)).size })).filter((r) => r.bytes > 0 && r.bytes <= MAX_BYTES).sort((a, b) => a.bytes - b.bytes);
  // 优先挑旁边有老路九宫格的，才有得比
  const withOld = all.filter((r) => oldSheet(r.file));
  const rows = withOld.length >= COUNT ? withOld : all;

  if (rows.length <= COUNT) return rows.map((r) => r.file);

  return Array.from({ length: COUNT }, (_, i) => rows[Math.round((i * (rows.length - 1)) / Math.max(1, COUNT - 1))].file);
}

/** 老路的九宫格：同名 -3x3.jpg / -4x4.jpg。 */
function oldSheet(file) {
  const base = file.replace(/\.mp4$/, '');

  for (const [grid, frames] of Object.entries(OLD_FRAMES)) {
    try {
      const dims = imageSize(fs.readFileSync(`${base}-${grid}.jpg`));

      if (dims) return { frames, w: dims.width, h: dims.height };
    } catch { /* 没有就看下一个 */ }
  }

  return null;
}

/** 这段里 ffmpeg 认出的换镜头（scene>0.3），用来看新路的帧落没落在换镜头上。 */
function sceneCuts(file, maxSec) {
  try {
    const out = execFileSync(DEFAULT_FFMPEG, ['-hide_banner', '-t', String(maxSec), '-i', file, '-vf', "select='gt(scene,0.3)',metadata=print:file=-", '-an', '-f', 'null', '-'], { encoding: 'utf8', stdio: ['ignore', 'pipe', 'ignore'], maxBuffer: 16 * 1024 * 1024, timeout: 300_000 });

    return [...out.matchAll(/pts_time:([0-9.]+)/g)].map((m) => Number(m[1]));
  } catch { return null; }
}

const noHear = async () => { throw new Error('试跑关了耳朵'); };

const bjDate = new Date(Date.now() + 8 * 3600e3).toISOString().slice(0, 10);
fs.mkdirSync(OUT, { recursive: true });
const logFile = path.join(OUT, `试跑-${bjDate}.jsonl`);
const reportFile = path.join(OUT, `试跑-${bjDate}.md`);
fs.rmSync(logFile, { force: true });
delete process.env.EYES_SHADOW;

const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'video-trial-'));
const clip = path.join(temp, 'test-clip.mp4');
execFileSync(DEFAULT_FFMPEG, ['-hide_banner', '-v', 'error', '-y',
  '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=5',
  '-f', 'lavfi', '-i', 'smptebars=size=640x360:rate=25:duration=5',
  '-f', 'lavfi', '-i', 'color=c=orange:size=640x360:rate=25:duration=5',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=15',
  '-filter_complex', '[0][1][2]concat=n=3:v=1[v]', '-map', '[v]', '-map', '3:a', '-pix_fmt', 'yuv420p', '-shortest', clip]);

const lib = await loadSeeNow();
const rows = [];

try {
  for (const file of [clip, ...pickFiles()]) {
    const name = file === clip ? '测试片（ffmpeg 现做，三段各 5 秒）' : path.basename(file).split('-')[0];
    const old = file === clip ? null : oldSheet(file);
    console.log(`看 ${name} ……`);
    const rec = await shadowVideo(file, { who: 'trial', source: 'trial', old, log: logFile, lib, maxSec: MAX_SEC, ...(noEar ? { hearImpl: noHear } : {}) });
    const cuts = sceneCuts(file, MAX_SEC);
    const at = rec?.new?.at || [];
    rows.push({ name, rec, cuts: cuts?.length ?? null, hit: cuts ? cuts.filter((t) => at.some((f) => Math.abs(f - t) <= 1)).length : null });
    console.log(rec?.error ? `  出错：${rec.error}` : `  ${rec.new.given}/${rec.new.sheets} 张，${rec.new.frames} 帧，${rec.new.tokens} token，看 ${rec.new.ms.eyes}ms，听 ${rec.new.ms.ear}ms`);
  }
} finally { fs.rmSync(temp, { recursive: true, force: true }); }

// ---------- 报告 ----------
const good = rows.filter((r) => r.rec?.new);
const real = good.filter((r) => r.rec.old);
const sum = (list, f) => list.reduce((a, r) => a + (f(r) || 0), 0);
const avg = (list, f) => (list.length > 0 ? Math.round(sum(list, f) / list.length) : 0);
const table = rows.map((r) => {
  if (!r.rec?.new) return `| ${r.name} | ${(r.rec?.bytes / 1_048_576 || 0).toFixed(1)} MB | — | 出错：${r.rec?.error || '没跑'} | | | | | | |`;

  const n = r.rec.new;
  const heard = n.heard.filter((h) => !h.error);

  return `| ${r.name} | ${(r.rec.bytes / 1_048_576).toFixed(1)} MB | ${r.rec.old ? `${r.rec.old.frames} 帧，${r.rec.old.tokens} token` : '—'} | ${(n.decoded / 12).toFixed(0)} 秒 | ${n.given}/${n.sheets} 张，${n.frames} 帧 | ${n.tokens} | ${n.ms.eyes} | ${n.ms.ear} | ${heard.length} 段 ${sum(heard, (h) => h.chars)} 字${n.heard.some((h) => h.error) ? `（${n.heard.filter((h) => h.error).length} 段没听成）` : ''} | ${r.cuts === null ? '—' : `${r.hit}/${r.cuts}`} |`;
});

const report = `# 新眼睛试跑（${bjDate}）

> 为什么有这份：\`logs/eyes-shadow.jsonl\` 里 source=bili / qq 的视频记录是 0 条（她们这两天没看过这类视频），11-14 校准没有数字可看。这份是 \`node scripts/video-trial.mjs${process.argv.slice(2).length > 0 ? ` ${process.argv.slice(2).join(' ')}` : ''}\` 跑出来的。
> 只读：素材是本机已有的文件（${DIR.replaceAll('\\', '/').replace(os.homedir().replaceAll('\\', '/'), '~')} 里 bili_debrief 以前下的，外加一条现做的测试片），没联网、没碰 Edge、没写活的影子日志。不存画面、不存听到的原文。
> 这是**同一批机器上单跑**的数字，不是她们真用时的；机器忙的时候会慢。耳朵${noEar ? '这次关了' : earAvailable() ? '是真听的（SenseVoice + 音乐）' : '不在（没装好），所以听是 0'}。

每条最多看前 ${MAX_SEC} 秒（跟 bili_debrief 的影子一样）。

| 哪条 | 大小 | 老路九宫格 | 看了多久 | 新路 给/拼出 | 新路 token | 看（毫秒） | 听（毫秒） | 听到 | 换镜头命中 |
|---|---|---|---|---|---|---|---|---|---|
${table.join('\n')}

- 「换镜头命中」：ffmpeg scene>0.3 认出的换镜头里，有几个 1 秒内有新路的帧。分母大的时候命中率低不一定是坏事：新路最多给 6 张拼图，长视频是隔着挑的（「给/拼出」）。
- 「老路九宫格」的 token 是那张 jpg 的尺寸按同一个算法（see-now 的 imageTokens，妹妹的网格口径）算的；姐姐的 Claude 口径另算。

**平均（有老路九宫格可比的 ${real.length} 条，不算测试片）**：新路 ${avg(real, (r) => r.rec.new.tokens)} token / 条，老路 ${avg(real, (r) => r.rec.old.tokens)} token / 条；新路看 ${avg(real, (r) => r.rec.new.ms.eyes)} 毫秒、听 ${avg(real, (r) => r.rec.new.ms.ear)} 毫秒。${good.length < rows.length ? `另有 ${rows.length - good.length} 条出错。` : ''}

没量的：老路同一条要花多久（下载 + 抽帧，这批文件是早就下好的，老路的耗时只有她们真用 bili_debrief 时才有）；抖音、QQ 的真视频（本机没有存下来的，要等真看）。
`;
fs.writeFileSync(reportFile, report);
console.log(`\n报告：${reportFile}`);
