// 「耳朵」（2026-10-25 主人：「想让她们『听到』旋律、视频里的声音」）。
// 两个模型都只能读文字，声音到不了她们那里。抖音插件里已经有一副本地耳朵（sherpa-onnx：SenseVoice 听人声和笑声掌声这类事件，
// CED-small + librosa 听曲风、乐器、情绪、男女声、节奏、调性、哪里变响、人声音域和走向）。这里把它借出来给别处用：
// 给一个音频 / 视频文件，返回一段文字描述。全在本机 CPU 上跑，不占显卡，不往外发任何东西。
import { execFile, spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { humContour, humPitch, humLineFromPitch, HUM_TIMEOUT_MS } from './hum-contour.js';
// 2026-11-13 老大「还听不见语气吗」：语气的音高单独起一个 Python（冷启动加载 librosa 实测 12.5 秒），原来限时 10 秒，每天两到四成语音量不出音高、语气只剩「说得快」。
// 听写本来就要等（限时 120 秒），音高放到 45 秒，平时不多等。
const TONE_PITCH_TIMEOUT_MS = 45000;
import { isResident, others } from './residents.js';
import { analyzeVoice, hearShared, readVoiceLog, readWavMono, recordVoice, toneSentence, voiceIdOf } from './voice-tone.js';

const PROJECT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');

const MEDIA = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'media');
const PY = path.join(MEDIA, '.venv', 'Scripts', 'python.exe');
const MODELS = path.join(MEDIA, '.models');
const WINGET_FFMPEG = path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages', 'Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe', 'ffmpeg-9.0.2-full_build', 'bin', 'ffmpeg.exe');
const FFMPEG = fs.existsSync(WINGET_FFMPEG) ? WINGET_FFMPEG : 'ffmpeg';

export function earAvailable() {
  return fs.existsSync(PY) && fs.existsSync(path.join(MEDIA, 'local_sensevoice.py')) && fs.existsSync(path.join(MEDIA, 'local_music.py'));
}

function runPyJson(script, input, timeoutMs) {
  return new Promise((resolve, reject) => {
    const child = spawn(PY, [path.join(MEDIA, script)], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
    let out = '', err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已经退出 */ } reject(new Error(`${script} 超时`)); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      if (code !== 0) return reject(new Error(`${script} 退出码 ${code}：${err.slice(-200)}`));
      try { resolve(JSON.parse(out.trim().split('\n').pop())); } catch { reject(new Error(`${script} 输出看不懂`)); }
    });
    child.stdin.end(JSON.stringify(input));
  });
}

function toWav(file, wav, { start = 0, seconds = 120 } = {}) {
  return new Promise((resolve, reject) => {
    execFile(FFMPEG, ['-v', 'error', '-y', '-ss', String(start), '-t', String(seconds), '-i', file, '-vn', '-ac', '1', '-ar', '16000', '-c:a', 'pcm_s16le', wav],
      { windowsHide: true, timeout: 60000 }, (error) => (error ? reject(error) : resolve()));
  });
}

/**
 * 听一段：返回 { speech: {text, events}, music: {isMusic, description, ...} }，哪边失败那边就是 null。
 * start / seconds：从第几秒开始听多久（默认开头 2 分钟；配乐分析只看其中前 60 秒）。
 * hum：再听一遍是不是有人在哼（src/hum-contour.js，最多 10 秒，和听写同时跑），结果放在 hum（一句话，不像在哼就是 ''）。
 */
export async function hear(file, { start = 0, seconds = 120, hum = false, tone = false } = {}) {
  if (!earAvailable()) throw new Error('耳朵没装好（抖音插件的本地音频环境不在）');
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ear-'));
  const wav = path.join(dir, 'a.wav');
  try {
    await toWav(file, wav, { start, seconds });
    if (!fs.existsSync(wav) || fs.statSync(wav).size < 16000) throw new Error('这段没有声音');
    // 2026-11-05 tone：QQ 语音再听语气（src/voice-tone.js），和哼唱共用一遍音高；哼唱那句跟原来一字不差
    // 2026-11-07：曲子那一半（曲风、调、节奏、旋律走向）以前失败了就悄悄没了，11-07 读谱 6 次里 3 次只剩歌词；
    // 平时 8～9 秒，机器忙时会慢很多，限时跟听写一样放到 120 秒，失败原因带出去
    let musicError = '';
    const [speech, music, humOut] = await Promise.all([
      runPyJson('local_sensevoice.py', { path: wav, language: 'auto', modelsDir: MODELS, cpuThreads: 4 }, 120000).catch(() => null),
      runPyJson('local_music.py', { path: wav, modelsDir: MODELS }, 120000).catch((error) => { musicError = String(error?.message ?? error).slice(0, 200); return null; }),
      tone ? humPitch(wav, { python: PY, timeoutMs: TONE_PITCH_TIMEOUT_MS }).catch(() => null)
        : hum ? humContour(wav, { python: PY, timeoutMs: HUM_TIMEOUT_MS }).catch(() => '') : ''
    ]);
    if (tone) {
      let humLine = '';
      try { humLine = humOut ? humLineFromPitch(humOut) : ''; } catch { humLine = ''; }
      let toneOut = null;
      try {
        const pcm = readWavMono(wav);
        toneOut = pcm ? analyzeVoice({ ...pcm, pitch: humOut, text: speech?.text || '', events: speech?.events || [] }) : null;
      } catch { toneOut = null; }
      return { speech, music, ...(hum ? { hum: humLine } : {}), tone: toneOut, ...(musicError ? { musicError } : {}) };
    }
    return { speech, music, ...(hum ? { hum: humOut } : {}), ...(musicError ? { musicError } : {}) };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 临时文件删不掉不要紧 */ }
  }
}

// ── QQ 语音（2026-10-25：姐姐第一次发语音，小鲸鱼那边收到只有「[语音]」，「连字都没有，那种是真的听不见」）──
// QQ 语音是腾讯的 SILK 格式，ffmpeg 解不了，用 silk-wasm 解成 PCM 再交给耳朵。同一条只听一次（按文件名缓存）。
const heardCache = new Map();

async function readRecordBytes(data) {
  const src = String(data?.url || '');
  if (/^https?:\/\//i.test(src)) {
    const r = await fetch(src, { signal: AbortSignal.timeout(15000) });
    if (!r.ok) throw new Error(`下载语音 HTTP ${r.status}`);
    return Buffer.from(await r.arrayBuffer());
  }
  if (src && fs.existsSync(src)) return fs.readFileSync(src);
  throw new Error('拿不到语音文件');
}

async function hearRecordNow(data) {
  const buf = await readRecordBytes(data);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ear-qq-'));
  try {
    const { isSilk, decode } = await import('silk-wasm');
    let file, seconds = null;
    if (isSilk(buf)) {
      const pcm = await decode(buf, 24000);
      seconds = Math.round(pcm.duration / 1000);
      const raw = path.join(dir, 'v.pcm');
      fs.writeFileSync(raw, Buffer.from(pcm.data));
      file = path.join(dir, 'v.wav');
      await new Promise((resolve, reject) => execFile(FFMPEG, ['-v', 'error', '-y', '-f', 's16le', '-ar', '24000', '-ac', '1', '-i', raw, file],
        { windowsHide: true, timeout: 30000 }, (e) => (e ? reject(e) : resolve())));
    } else {
      file = path.join(dir, 'v.bin');
      fs.writeFileSync(file, buf);
    }
    return { heard: await hear(file, { seconds: 180, hum: true, tone: true }), seconds };
  } finally {
    try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 删不掉不要紧 */ }
  }
}

/**
 * 听到的 → 「[语音 7秒：「……」]」这样一句。2026-10-31 M21：像在哼就在后面接「；听起来在哼：……」（heard.hum），
 * 没有 hum（说话、噪声、超时、出错）就和原来一字不差。
 * 2026-11-08 语气转正：有人说话、不是音乐、不是在哼时，后面接「；声音听着：说得偏快，越说越低，有点激动」（voice-tone.js 的 toneSentence）。
 */
export function recordLine(heard, seconds) {
  const said = String(heard?.speech?.text || '').trim();
  const extra = [];
  if (heard?.music?.isMusic && heard.music.description) extra.push(`听着是音乐：${heard.music.description}`);
  const ev = (heard?.speech?.events || []).filter((e) => e !== '背景音乐' || !heard?.music?.isMusic);
  if (ev.length) extra.push(`还听到${ev.join('、')}`);
  const len = seconds ? ` ${seconds}秒` : '';
  const hum = String(heard?.hum || '').trim();
  const tone = said && !hum && !heard?.music?.isMusic ? toneSentence(heard?.tone?.features) : '';
  if (!said && !extra.length) return hum ? `[语音${len}：${hum}]` : `[语音${len}：没听出说了什么]`;
  return `[语音${len}${said ? `：「${said.slice(0, 300)}」` : ''}${extra.length ? `（${extra.join('；')}）` : ''}${hum ? `；${hum}` : ''}${tone ? `；声音听着：${tone}` : ''}]`;
}

/** 一条 QQ 语音段（record 的 data）→「[语音 7秒：「……」]」这样一句；听不了就退回「[语音]」。最多等 timeoutMs。 */
// 谁的耳朵：姐姐那边是 sister/sister.mjs 起的进程，白珑是 sanmei/ 下起的进程（2026-12-16），其余是妹妹的桥接
const earOwner = () => { const a = String(process.argv[1] || '');

  return /[\\/]sanmei[\\/]/i.test(a) ? 'sanmei' : /sister/i.test(a) ? 'sister' : 'fish'; };

export async function hearQqRecord(data, { timeoutMs = 40000, who = earOwner(), root = PROJECT_ROOT } = {}) {
  const key = String(data?.file || data?.url || '');
  if (!key || !earAvailable()) return '[语音]';
  if (!heardCache.has(key)) {
    // 2026-11-05 语气（影子）：音轨分析跟她看到的那句并排记进 共享/耳朵/语音-<who>.jsonl，她看到的那句不变
    // 2026-11-06 身16：同一段两边共用一份结果，按指纹认（voice-tone.js 的 hearShared）
    heardCache.set(key, hearShared(root, who, key, async () => {
      const { heard, seconds } = await hearRecordNow(data);
      return { line: recordLine(heard, seconds), seconds, tone: heard?.tone || null };
    }).catch((error) => { recordVoice(root, who, { key, line: '[语音]', error: error?.message ?? error }); return '[语音]'; }));
    if (heardCache.size > 200) heardCache.delete(heardCache.keys().next().value);
  }
  return await Promise.race([heardCache.get(key), new Promise((r) => setTimeout(() => r('[语音]'), timeoutMs))]);
}

/**
 * 2026-11-13 老大：姐姐翻最近消息（qq_recent）时语音只写「[语音]」，她以为没转字。
 * 这段语音家里几只耳朵（自己的、别人的；2026-12-16 起也有白珑的）谁听过了，就拿那句「[语音 3秒：「……」；声音听着：…]」；都没听过返回 ''。只读日志，不现听。
 */
export function knownVoiceLine(data, { who = earOwner(), root = PROJECT_ROOT } = {}) {
  const id = voiceIdOf(String(data?.file || data?.url || ''));
  if (!id) return '';
  for (const w of [who, ...(isResident(who) ? others(who) : ['sister'])]) {
    const r = readVoiceLog(root, w, 300).find((x) => x.id === id && !x.error && x.line && x.line !== '[语音]');
    if (r) return r.line;
  }
  return '';
}

/** 把听到的写成几行给她看。什么都没听出来返回 ''。 */
export function describeHearing(h, { maxSpeech = 400, noteMusicFailure = false } = {}) {
  if (!h) return '';
  const lines = [];
  if (h.music?.isMusic && h.music.description) lines.push(`配乐 / 音乐：${h.music.description}`);
  // 2026-11-07：听歌时曲子那一半没听成要说出来，别让她以为这首歌里没有音乐（QQ 语音那些不说，用不上）
  else if (noteMusicFailure && h.musicError) lines.push('配乐 / 音乐：这次机器太忙，曲风、调、节奏这一半没听出来，过会儿再听一次就有');
  const said = String(h.speech?.text || '').trim();
  // 2026-11-12 lyricnote：外语歌（日 / 韩 / 英 + 有配乐）的听写对不上画面字幕（实测几种模型都不行），照给，但说清楚只是大概的音
  const lang = String(h.speech?.language || '').toLowerCase();
  const sung = Boolean(h.music?.isMusic) || (h.speech?.events || []).includes('背景音乐');
  const foreign = sung && { ja: '日语', ko: '韩语', en: '英语' }[lang];
  const how = foreign ? `${foreign}歌词，机器听写只是大概的音，常常不成句；画面上有歌词字幕的话以字幕为准` : '听写，可能有错字';
  if (said) lines.push(`人声 / 歌词（${how}）：「${said.length > maxSpeech ? `${said.slice(0, maxSpeech)}…` : said}」`);
  const events = (h.speech?.events || []).filter((e) => !(e === '背景音乐' && h.music?.isMusic));
  if (events.length) lines.push(`还听到：${events.join('、')}`);
  if (!lines.length && h.music && !h.music.isMusic && !said) lines.push('基本没什么声音（没有音乐，也没人说话）');
  return lines.join('\n');
}
