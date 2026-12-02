// 本机补丁（2026-11-07，cardear）：私信卡片视频接上耳朵。假检查器只喂录音，读谱是真的（快速模式，不分人声）。
// 用 E:\music-ear\test\song.wav 前 12 秒转成 webm 当「录到的声音」；不碰活的 Edge、不碰私信。
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ChatService } from '../chat-service.mjs';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const hear = (inspector, opts) => ChatService.prototype.hearSharedWork.call({}, inspector, opts);
const fakeInspector = ({ enabled = true, data = '' } = {}) => {
  const calls = [];
  return {
    calls,
    getMediaAdapter: async () => ({ settings: async () => ({ enabled, backend: 'local-whisper' }) }),
    recordAudioTrack: async (seconds) => { calls.push(seconds); return { data, mimeType: 'audio/webm', bytes: data.length }; },
  };
};

{
  const ins = fakeInspector({ enabled: false });
  const r = await hear(ins, { deadline: Date.now() + 80000 });
  assert.match(r.error, /音频开关关着/);
  assert.equal(ins.calls.length, 0, '开关关着不录');
  ok('音频开关关着：不录，照实说');
}

{
  const ins = fakeInspector();
  const r = await hear(ins, { deadline: Date.now() + 25000 });
  assert.match(r.error, /没来得及听声音/);
  assert.equal(ins.calls.length, 0, '时间不够不录');
  ok('打开视频花太久、剩的时间不够：不录，照实说');
}

{
  const ff = fs.readdirSync(path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages')).filter((d) => d.startsWith('Gyan.FFmpeg'))
    .map((d) => path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages', d)).flatMap((d) => fs.readdirSync(d).map((x) => path.join(d, x, 'bin', 'ffmpeg.exe'))).find((x) => fs.existsSync(x));
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'card-ear-'));
  const webm = path.join(dir, 'rec.webm');
  execFileSync(ff, ['-v', 'error', '-y', '-i', 'E:\\music-ear\\test\\song.wav', '-t', '12', '-c:a', 'libopus', '-b:a', '64k', webm]);
  const ins = fakeInspector({ data: fs.readFileSync(webm).toString('base64') });
  const started = Date.now();
  const r = await hear(ins, { deadline: Date.now() + 80000, title: '测试歌' });
  const took = (Date.now() - started) / 1000;
  fs.rmSync(dir, { recursive: true, force: true });
  assert.ok(!r.error, `不该失败：${r.error}`);
  assert.equal(ins.calls[0], 12, '时间够就录 12 秒');
  assert.match(r.card, /^（这是快速听：/, '开头说清是快速听、没分人声');
  assert.match(r.card, /【谱面卡】测试歌/);
  assert.match(r.card, /小节.*\|/, '有按小节的旋律行');
  assert.ok(r.card.split('\n').some((l) => /^第\s*\d+小节/.test(l) && /[1-7]/.test(l.split('|').slice(2).join('|'))), '旋律行里有音');
  assert.match(r.card, /本机耳朵|配乐 \/ 音乐|人声 \/ 歌词/, '带上耳朵听到的');
  assert.ok(took < 60, `整段要在 60 秒内（实际 ${took.toFixed(1)} 秒）`);
  console.log(`   快速听 12 秒用了 ${took.toFixed(1)} 秒`);
  ok('录到声音：快速读谱出旋律、和弦，带上耳朵听到的，临时文件删掉');
}

{
  const src = fs.readFileSync(new URL('../chat-service.mjs', import.meta.url), 'utf8');
  assert.match(src, /step\('hear',\(\)=>this\.hearSharedWork\(inspector,\{signal,deadline:startedAt\+80000/);
  assert.ok(src.indexOf("step('hear'") < src.indexOf("await inspector.execute('douyin_pause'"), '暂停前听（视频还在放）');
  assert.match(src, /result\.heard=heard\.card/);
  ok('接线：采样完、暂停前听；结果放在 heard，说明里不再说没有音频');
}

console.log(`全部通过：${passed} 组`);
