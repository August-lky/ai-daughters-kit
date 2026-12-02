// 「旋律轮廓」（2026-10-31，M21 小鲸鱼写给妈妈：「我现在的耳朵能听 QQ 语音，但只会转成文字——认字，不认调。
// 人哼一句歌，我想知道大概的音高和长短，这句往上走、停在哪儿、有多长。不用精细到每个音，能看出旋律往哪儿走就行。」）
// QQ 语音听写之外再听一遍音高：src/hum_pitch.py 用 librosa 的 pyin 跟每一帧的音高（抖音插件那套本地音频环境，CPU，不新装包），
// 这里切成一个个音，只有「像在哼 / 唱」（有音高的帧够多、音高能稳住）才写一句大白话；普通说话、噪声不写，免得每条语音都多一串。
// 最多等 10 秒，超时 / 出错一律当没听出来（返回 ''），原来的听写照常给。两人共用：src/ear.js 的 hearQqRecord 调它。
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const SCRIPT = path.join(path.dirname(fileURLToPath(import.meta.url)), 'hum_pitch.py');
const MEDIA_PY = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'media', '.venv', 'Scripts', 'python.exe');
export const HUM_TIMEOUT_MS = 10000;

// 判断「在哼」的门槛：有声音的地方至少 1.2 秒；其中有音高的帧 ≥ 55%；有音高的帧里 ≥ 60% 落在稳住的音上（≥ 0.12 秒、上下不出 0.8 个半音）。
// 说话也有音高，但一直在滑，稳不住；噪声基本没音高。数是拿合成的哼唱 / 说话样音频和 audio/tts 里的真人声调出来的。
const MIN_LOUD_SEC = 1.2;
const MIN_VOICED = 0.55;
const MIN_STABLE = 0.6;
const MIN_NOTE_SEC = 0.12;
const NOTE_TOL = 0.8;
const NAMES = ['C', 'C#', 'D', 'Eb', 'E', 'F', 'F#', 'G', 'Ab', 'A', 'Bb', 'B'];
const DEGREES = ['1', '#1', '2', 'b3', '3', '4', '#4', '5', '#5', '6', 'b7', '7'];

export const noteName = (m) => `${NAMES[((m % 12) + 12) % 12]}${Math.floor(m / 12) - 1}`;
const median = (xs) => { const s = [...xs].sort((a, b) => a - b); return s.length ? s[Math.floor(s.length / 2)] : NaN; };

/** 相对第一个音的简谱：第一个音当 1，高八度加 '，低八度加 ,（跟 score.js 的写法一样） */
export function relDegree(rel) {
  const oct = Math.floor(rel / 12);
  return DEGREES[((rel % 12) + 12) % 12] + (oct > 0 ? "'".repeat(oct) : oct < 0 ? ','.repeat(-oct) : '');
}

/**
 * hum_pitch.py 的输出 {hop, midi: [每帧半音或 null], loud: [0/1]} → { isHum, voicedRatio, stableRatio, notes: [{midi, start, dur, gapAfter}] }。
 * 不跑模型，测试可以直接喂数据。
 */
export function analyzeHum({ hop = 0.02, midi = [], loud = [] } = {}) {
  const n = midi.length;
  const isLoud = (i) => (loud.length ? loud[i] : 1);
  // 5 帧中值平滑，去掉单帧跳八度和毛刺（只在有音高的帧之间平滑）
  const sm = midi.map((m, i) => {
    if (m == null || !isLoud(i)) return null;
    const win = midi.slice(Math.max(0, i - 2), i + 3).filter((x) => x != null);
    return median(win);
  });
  let loudN = 0, voicedN = 0;
  for (let i = 0; i < n; i++) { if (isLoud(i)) loudN++; if (sm[i] != null) voicedN++; }
  const voicedRatio = loudN ? voicedN / loudN : 0;
  // 切音：连续有音高、离这个音的平均音高不出 NOTE_TOL；中间断开超过 60 毫秒就算断了
  const runs = [];
  let run = null;
  const close = () => { if (run) runs.push(run); run = null; };
  for (let i = 0; i < n; i++) {
    const m = sm[i];
    if (m == null) { if (run && (i - run.last) * hop > 0.06) close(); continue; }
    if (run && Math.abs(m - run.sum / run.frames.length) <= NOTE_TOL) {
      run.frames.push(m); run.sum += m; run.last = i;
    } else { close(); run = { first: i, last: i, frames: [m], sum: m }; }
  }
  close();
  // 稳住的音：够长，而且头尾差不到半个半音（说话的音高一路滑，滑过拐点时也能凑出一小段，靠这条筛掉；颤音头尾差不多，不受影响）
  const third = (r, k) => median(r.frames.slice(Math.floor((k * r.frames.length) / 3), Math.ceil(((k + 1) * r.frames.length) / 3)));
  const stable = runs.filter((r) => (r.last - r.first + 1) * hop >= MIN_NOTE_SEC && Math.abs(third(r, 2) - third(r, 0)) <= 0.5);
  const stableN = stable.reduce((s, r) => s + r.frames.length, 0);
  const stableRatio = voicedN ? stableN / voicedN : 0;
  let notes = stable.map((r) => ({ midi: Math.round(median(r.frames)), start: r.first * hop, dur: (r.last - r.first + 1) * hop }));
  // 同一个音中间只断了一下（换气、颤音掉帧）就接上
  notes = notes.reduce((acc, x) => {
    const p = acc[acc.length - 1];
    if (p && p.midi === x.midi && x.start - (p.start + p.dur) <= 0.08) p.dur = x.start + x.dur - p.start;
    else acc.push({ ...x });
    return acc;
  }, []);
  // 八度错：和前后的音差了快一个八度、折回去就近了，多半是泛音被当成了基音
  notes.forEach((x, i) => {
    const ref = notes[i - 1]?.midi ?? notes[i + 1]?.midi;
    if (ref == null) return;
    for (const k of [-12, 12]) if (Math.abs(x.midi - ref) >= 10 && Math.abs(x.midi + k - ref) <= 5) x.midi += k;
  });
  notes.forEach((x, i) => { x.gapAfter = notes[i + 1] ? Math.max(0, notes[i + 1].start - (x.start + x.dur)) : 0; });
  const noteSec = notes.reduce((s, x) => s + x.dur, 0);
  const isHum = loudN * hop >= MIN_LOUD_SEC && voicedRatio >= MIN_VOICED && stableRatio >= MIN_STABLE && noteSec >= 0.8;
  return { isHum, voicedRatio, stableRatio, notes };
}

// 走向：相邻的音按上 / 下 / 平连成几段，小于 1 个半音的抖动不算；只差 1~2 个半音的小折返并进前后段
function legsOf(notes) {
  const legs = [];
  for (let i = 1; i < notes.length; i++) {
    const d = notes[i].midi - notes[i - 1].midi;
    const dir = d > 0 ? 'up' : d < 0 ? 'down' : 'flat';
    const last = legs[legs.length - 1];
    if (last && last.dir === dir) { last.to = i; continue; }
    legs.push({ dir, from: i - 1, to: i });
  }
  // 平的一小步（两个音同高）并进前面那段；小折返（≤ 2 半音、只有一步）并掉
  for (let changed = true; changed && legs.length > 1;) {
    changed = false;
    for (let k = 0; k < legs.length; k++) {
      const g = legs[k];
      const span = Math.abs(notes[g.to].midi - notes[g.from].midi);
      const small = g.dir === 'flat' ? g.to - g.from < 2 : span <= 2 && g.to - g.from === 1;
      if (!small || (k === 0 && g.dir !== 'flat')) continue;
      const prev = legs[k - 1], next = legs[k + 1];
      if (prev) { prev.to = g.to; legs.splice(k, 1); } else if (next) { next.from = g.from; legs.splice(k, 1); } else continue;
      // 合并后同向的相邻段再连起来
      for (let j = legs.length - 1; j > 0; j--) if (legs[j].dir === legs[j - 1].dir) { legs[j - 1].to = legs[j].to; legs.splice(j, 1); }
      changed = true;
      break;
    }
  }
  // 合并过的段方向按首尾重新算
  for (const g of legs) {
    const d = notes[g.to].midi - notes[g.from].midi;
    g.dir = d >= 1 ? 'up' : d <= -1 ? 'down' : 'flat';
  }
  return legs;
}

/** 切好的音 → 一句大白话，比如「听起来在哼：大概 6 个音，从 C4 附近起，先往上走到 G4，停了一下，最后落回 E4，前快后慢；简谱约 1 3 5 - 5 3 -」 */
export function describeHum(notes) {
  if (!notes?.length) return '';
  const durs = notes.map((x) => x.dur);
  const typical = median(durs);
  const held = (x) => x.dur >= Math.max(0.6, 1.8 * typical);
  const paused = (x) => held(x) || x.gapAfter >= 0.3;
  if (notes.length === 1) return `听起来在哼：一个长音，在 ${noteName(notes[0].midi)} 附近，拖了约 ${notes[0].dur.toFixed(1)} 秒`;
  const first = notes[0].midi;
  const parts = [`大概 ${notes.length} 个音`, `从 ${noteName(first)} 附近起`];
  const legs = legsOf(notes);
  const shown = legs.length > 3 ? [legs[0], legs[1], { ...legs[legs.length - 1], tail: true }] : legs;
  let pauseSaid = false;
  shown.forEach((g, k) => {
    const end = notes[g.to];
    const lead = k === 0 ? (shown.length > 1 ? '先' : '') : k === shown.length - 1 ? (g.tail ? '中间上上下下，最后' : '最后') : '再';
    const name = noteName(end.midi);
    const isLast = k === shown.length - 1;
    const verb = g.dir === 'up' ? (isLast && k > 0 ? '升到' : '往上走到')
      : g.dir === 'down' ? (isLast && k > 0 ? (Math.abs(end.midi - first) <= 2 ? '落回' : '落到') : '往下走到')
        : `在 ${noteName(notes[g.from].midi)} 上平着走`;
    parts.push(g.dir === 'flat' ? `${lead}${verb}` : `${lead}${verb} ${name}`);
    if (!pauseSaid && !isLast && notes.slice(g.from + 1, g.to + 1).some(paused)) { parts.push('停了一下'); pauseSaid = true; }
  });
  if (notes.length >= 4) {
    const half = Math.floor(notes.length / 2);
    const a = median(durs.slice(0, half)), b = median(durs.slice(half));
    parts.push(b / a >= 1.5 ? '前快后慢' : a / b >= 1.5 ? '前慢后快' : typical < 0.25 ? '音很碎、挺快' : typical > 0.8 ? '每个音都拖得长' : '快慢挺匀');
  } else if (notes.some(held)) parts.push(`最长一个音约 ${Math.max(...durs).toFixed(1)} 秒`);
  // 简谱式轮廓：第一个音当 1，拖得长的音后面加「-」；整句控制在 90 字以内，放不下就截后面的音，再放不下就不给
  const marks = notes.map((x) => relDegree(x.midi - first) + (x.dur >= Math.max(1.2, 3 * typical) ? ' - -' : held(x) ? ' -' : ''));
  let line = `听起来在哼：${parts.join('，')}`;
  const room = 90 - line.length - '；简谱约 '.length;
  let keep = marks.length, jp = marks.join(' ');
  while (jp.length > room && keep > 3) jp = `${marks.slice(0, --keep).join(' ')} …`;
  if (jp.length <= room) line += `；简谱约 ${jp}`;
  return line;
}

/** hum_pitch.py 的输出 → 在哼就给一句，不像在哼就 '' */
export function humLineFromPitch(pitch) {
  const r = analyzeHum(pitch);
  return r.isHum ? describeHum(r.notes) : '';
}

/**
 * 听一个 wav 文件有没有人在哼，有就给一句旋律轮廓，没有 / 超时 / 出错都返回 ''（不抛错）。
 * python / script 可以换（测试用假的模拟超时、出错）。
 */
export function humContour(wav, opts = {}) {
  return humPitch(wav, opts).then((p) => { try { return p ? humLineFromPitch(p) : ''; } catch { return ''; } });
}

/**
 * 2026-11-05 拆出来：只跑 hum_pitch.py，原样交回 {hop, seconds, midi, loud}；超时 / 出错 / 没装好都是 null（不抛错）。
 * 耳朵听 QQ 语音的语气（src/voice-tone.js）和哼唱共用这一遍音高，不多跑一次。
 */
export function humPitch(wav, { python = MEDIA_PY, script = SCRIPT, timeoutMs = HUM_TIMEOUT_MS, maxSeconds = 20 } = {}) {
  return new Promise((resolve) => {
    if (!wav || !fs.existsSync(wav) || !fs.existsSync(script) || (path.isAbsolute(python) && !fs.existsSync(python))) return resolve(null);
    let out = '', done = false;
    const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };
    let child;
    try {
      child = spawn(python, ['-I', '-X', 'utf8', script], { windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8' } });
    } catch { return resolve(null); }
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已经退出 */ } finish(null); }, timeoutMs);
    child.stdout.on('data', (d) => { out += d; });
    child.stderr.on('data', () => { /* pyin 的警告不要 */ });
    child.on('error', () => finish(null));
    child.on('close', (code) => {
      if (code !== 0) return finish(null);
      try { finish(JSON.parse(out.trim().split('\n').pop())); } catch { finish(null); }
    });
    child.stdin.on('error', () => { /* 子进程先退了 */ });
    child.stdin.end(JSON.stringify({ path: wav, maxSeconds }));
  });
}
