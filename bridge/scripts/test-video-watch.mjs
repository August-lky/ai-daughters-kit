#!/usr/bin/env node
// 新眼睛 + 看视频（src/eyes.js、src/video-watch.js，2026-11-05）。用 ffmpeg 现做测试片，影子日志写临时目录，不碰 logs/、不碰 QQ。
// 用法：node scripts/test-video-watch.mjs
process.env.EYES_SHADOW = '1'; // 2026-11-27 影子默认不跑了，这里测影子本身要打开
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { DEFAULT_FFMPEG } from '../src/image-view.js';
import { watchFile, seeFile, shadowLook, loadSeeNow } from '../src/eyes.js';
import { videoWatch, videoContent, shadowVideo, hearWindows, qqVideoToFile } from '../src/video-watch.js';

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'test-video-watch-'));
const clip = path.join(dir, 'clip.mp4');
// 三段画面（测试图 / 彩条 / 纯色），各 4 秒，带一路正弦声
execFileSync(DEFAULT_FFMPEG, ['-hide_banner', '-v', 'error', '-y',
  '-f', 'lavfi', '-i', 'testsrc=size=640x360:rate=25:duration=4',
  '-f', 'lavfi', '-i', 'smptebars=size=640x360:rate=25:duration=4',
  '-f', 'lavfi', '-i', 'color=c=orange:size=640x360:rate=25:duration=4',
  '-f', 'lavfi', '-i', 'sine=frequency=440:duration=12',
  '-filter_complex', '[0][1][2]concat=n=3:v=1[v]', '-map', '[v]', '-map', '3:a', '-pix_fmt', 'yuv420p', '-shortest', clip]);

let pass = 0;
const ok = (name) => { pass += 1; console.log(`✅ ${name}`); };
try {
  const lib = await loadSeeNow();

  const w = await watchFile(clip, { lib });
  const cuts = w.sheets.flatMap((s) => s.frames);
  assert.ok(cuts.some((t) => t > 3.5 && t < 4.6) && cuts.some((t) => t > 7.5 && t < 8.6), `切点要在 4 秒和 8 秒附近：${cuts}`);
  assert.equal(w.sheets[0].w, 798);
  assert.equal(w.sheets[0].tokens, 222);
  ok('看视频：按画面换了的地方留帧，798 宽，约 222 token');

  const later = await watchFile(clip, { lib, from: 6 });
  assert.ok(later.sheets.flatMap((s) => s.frames).every((t) => t >= 6), 'from 之前的帧不留');
  ok('from：从第 6 秒开始看');

  const fakeHear = async (_f, { start, seconds }) => ({ speech: { text: `第${start}秒起${seconds}秒`, events: [] }, music: null });
  const r = await videoWatch(clip, { lib, hearImpl: fakeHear });
  assert.equal(r.heard.length, Math.min(6, r.sheets.length));
  assert.ok(r.heard[0].text.includes('第0秒起'));
  const hidden = videoContent(r, { label: '测试片' });
  assert.ok(hidden.some((c) => c.type === 'image'));
  assert.ok(!hidden.find((c) => c.type === 'text').text.includes('听到的'), '影子期：默认不给听到的');
  assert.ok(videoContent(r, { withHearing: true }).find((c) => c.type === 'text').text.includes('听到的'));
  ok('分段听：按每张图的时间段听；影子期默认不给她');

  const wins = hearWindows([{ from: 0, to: 3 }, { from: 5, to: 9 }], { from: 0, maxSec: 300 });
  assert.deepEqual(wins, [{ from: 0, to: 5 }, { from: 5, to: 12 }]);
  ok('分段：第一段从头听到下一张，最后一段多听 3 秒');

  const log = path.join(dir, 'shadow.jsonl');
  const rec = await shadowVideo(clip, { who: 'test', source: 'qq', old: { frames: 6, w: 1448, h: 556 }, log, lib, hearImpl: fakeHear });
  assert.equal(rec.old.tokens, lib.tokens.imageTokens(1448, 556));
  assert.ok(rec.new.frames >= 3 && rec.new.heard.length >= 1 && rec.new.heard[0].chars > 0);
  assert.ok(!fs.readFileSync(log, 'utf8').includes('第0秒起'), '影子只记字数，不记听到的原文');
  ok('影子（视频）：老路新路的帧数 / token / 耗时 / 听了几段几个字');

  const gif = path.join(dir, 'a.gif');
  execFileSync(DEFAULT_FFMPEG, ['-hide_banner', '-v', 'error', '-y', '-i', clip, '-t', '9', '-vf', 'fps=5,scale=160:-1', gif]);
  const g = await shadowLook(fs.readFileSync(gif), { who: 'test', old: { kind: 'sheet', frames: 6 }, log, lib });
  assert.ok(g.new.frames >= 2, `动图也按画面挑帧：${JSON.stringify(g.new)}`);
  ok('影子（动图）：新眼睛挑帧并记下来');

  fs.mkdirSync(path.join(dir, 'home'));
  fs.copyFileSync(clip, path.join(dir, 'home', 'v.mp4'));
  const seen = await seeFile('v.mp4', { roots: [path.join(dir, 'home')], lib });
  assert.ok(seen.some((c) => c.type === 'image'));
  assert.match((await seeFile('../clip.mp4', { roots: [path.join(dir, 'home')], lib }))[0].text, /没找到/);
  ok('eyes_look：家里的能看，家外的拒');

  const calls = [];
  const fakeCall = async (action, p) => { calls.push([action, p]); return { url: 'https://example.invalid/v.mp4' }; };
  const got = await qqVideoToFile({ file: 'abc.mp4' }, { call: fakeCall, fetchBuffer: async () => ({ buffer: fs.readFileSync(clip) }) });
  assert.equal(calls[0][0], 'get_file');
  assert.ok(fs.existsSync(got.file));
  got.cleanup();
  assert.ok(!fs.existsSync(got.file));
  await assert.rejects(qqVideoToFile({}, { call: fakeCall, fetchBuffer: async () => { throw new Error('x'); } }));
  ok('QQ 视频：get_file 拿地址、下载成临时文件、用完删');

  console.log(`\n全部通过：${pass} 组`);
} finally {
  fs.rmSync(dir, { recursive: true, force: true });
}
