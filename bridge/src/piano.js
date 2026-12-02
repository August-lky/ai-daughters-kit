// 灯塔家圆客厅的立式钢琴（2026-11-08 老大：新添的东西要有实际功能）。写一段简谱，弹成真的声音，存进语音库，可以发 QQ 语音。
// 不联网、不调模型：纯计算合成一架钢琴（几根泛音，高音衰减快、低音长，加一点房间混响）。两人共用（工具在 src/mcp-snowluma-safe.js、sister/qq-mcp.mjs）。
//
// 谱子的写法（跟读谱工具 music_score 给她们看的简谱一个样）：
//   1～7 是音，0 是休止；#4、b7 升降半音；1' 高八度、1, 低八度（可以叠：1''）；
//   每个音默认一拍，后面加 _ 变半拍、__ 四分之一拍；- 把前一个音再拖一拍；. 附点（加一半）；
//   [1 3 5] 是和弦，一起按；| 小节线，只是好看，不算音。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SAMPLE_RATE = 24_000;
export const MAX_SECONDS = 90;
const MAX_TOKENS = 800;
const SCALE = { 1: 0, 2: 2, 3: 4, 4: 5, 5: 7, 6: 9, 7: 11 };
const TONIC = { C: 0, 'C#': 1, Db: 1, D: 2, 'D#': 3, Eb: 3, E: 4, F: 5, 'F#': 6, Gb: 6, G: 7, 'G#': 8, Ab: 8, A: 9, 'A#': 10, Bb: 10, B: 11 };

/** 调：C、G、Bb、1=G 都认，小写也认。认不出返回 null。 */
export function tonicOf(text = 'C') {
  const t = String(text || 'C').trim().replace(/^1\s*=\s*/, '');
  const k = t.charAt(0).toUpperCase() + t.slice(1);

  return Object.hasOwn(TONIC, k) ? TONIC[k] : null;
}

const NOTE = /^([#b]?)([1-7])(['’,，]*)$/;

/** 一个音 → MIDI 音高（中央 C 是 60）。认不出返回 null。 */
export function midiOf(text, tonic = 0) {
  const m = NOTE.exec(text);

  if (!m) return null;
  const marks = [...m[3]], up = marks.filter((c) => c === "'" || c === '’').length, down = marks.length - up;

  return 60 + tonic + SCALE[m[2]] + (m[1] === '#' ? 1 : m[1] === 'b' ? -1 : 0) + 12 * (up - down);
}

/** 把和弦里的空格藏起来，方便按空格切。 */
const tokensOf = (score) => String(score ?? '').replaceAll(/\[([^\]]*)\]/g, (x, inner) => `[${inner.trim().replaceAll(/[\s,，]+(?=[#b]?[1-7])/g, '+')}]`).split(/[\s|｜]+/).filter(Boolean);

/** 谱子 → [{ midis: [..], beats }]。写错的地方抛出能看懂的话。 */
export function parseScore(score, { tonic = 0 } = {}) {
  const tokens = tokensOf(score);

  if (!tokens.length) throw new Error('谱子是空的。写法：1 2 3 5 | 6 5 3 - ，1～7 是音，0 休止，- 拖一拍');
  if (tokens.length > MAX_TOKENS) throw new Error(`谱子太长了（${tokens.length} 个音），${MAX_TOKENS} 个以内`);

  const out = [];

  for (const raw of tokens) {
    if (/^[-—]+$/.test(raw)) {
      if (!out.length) throw new Error('开头不能是 -，它是把前一个音拖长');
      out.at(-1).beats += raw.length;
      continue;
    }
    const m = /^(.*?)([_＿]*)(\.?)$/.exec(raw), body = m[1];
    let beats = 1 / 2 ** m[2].length;

    if (m[3]) beats *= 1.5;

    let midis;

    if (body === '0') midis = [];
    else if (body.startsWith('[') && body.endsWith(']')) midis = body.slice(1, -1).split('+').filter(Boolean).map((n) => midiOf(n, tonic));
    else midis = [midiOf(body, tonic)];

    if (midis.includes(null) || (body.startsWith('[') && !midis.length)) throw new Error(`「${raw}」看不懂。音写 1～7，升降 #4 b7，高低八度 1' 1, ，半拍 1_ ，和弦 [1 3 5]`);
    out.push({ midis, beats });
  }

  return out;
}

/** 按一下琴键：几根泛音，音越高衰减越快。写进 buf。 */
function strike(buf, midi, start, seconds, velocity = 0.7) {
  const f = 440 * 2 ** ((midi - 69) / 12), sr = SAMPLE_RATE, B = 0.0004, ring = Math.max(0.25, 3.6 - (midi - 48) * 0.05);
  const n = Math.min(Math.floor((seconds + 0.28) * sr), buf.length - start);
  const partials = [1, 0.55, 0.32, 0.18, 0.1, 0.06, 0.03];
  const release = Math.floor(seconds * sr);

  for (let h = 0; h < partials.length; h++) {
    const k = h + 1, fk = f * k * Math.sqrt(1 + B * k * k);

    if (fk > sr / 2 - 200) break;
    const w = (2 * Math.PI * fk) / sr, tau = (ring / (1 + h * 0.55)) * sr, a = partials[h] * velocity;

    for (let i = 0; i < n; i++) {
      const on = Math.min(1, i / (0.002 * sr)), off = i > release ? Math.max(0, 1 - (i - release) / (0.28 * sr)) : 1;

      buf[start + i] += a * on * off * Math.exp(-i / tau) * Math.sin(w * i);
    }
  }
}

/** 房间混响：几路短延迟，圆客厅石头多，有一点回声。 */
function roomReverb(buf) {
  const out = Float32Array.from(buf);

  for (const [ms, g] of [[29, 0.22], [41, 0.17], [67, 0.12], [97, 0.08]]) {
    const d = Math.floor((ms / 1000) * SAMPLE_RATE);

    for (let i = d; i < buf.length; i++) out[i] += g * (buf[i - d] + 0.4 * out[i - d] * 0.5);
  }

  return out;
}

/** 合成：返回 { samples: Float32Array（-1～1）, seconds, count }。 */
export function renderPiano(score, { bpm = 88, tonic = 'C' } = {}) {
  const key = tonicOf(tonic);

  if (key == null) throw new Error(`调「${tonic}」看不懂，写 C、G、Bb 这样的`);
  const tempo = Math.max(30, Math.min(220, Number(bpm) || 88)), beat = 60 / tempo, notes = parseScore(score, { tonic: key });
  const total = notes.reduce((s, x) => s + x.beats, 0) * beat;

  if (total > MAX_SECONDS) throw new Error(`这段要弹 ${Math.round(total)} 秒，${MAX_SECONDS} 秒以内吧，分两段弹`);
  const buf = new Float32Array(Math.ceil((total + 2.2) * SAMPLE_RATE));
  let t = 0, count = 0;

  for (const x of notes) {
    const len = x.beats * beat, start = Math.floor(t * SAMPLE_RATE);

    x.midis.forEach((m, i) => { strike(buf, m, start + i * 18, len, 0.62 - 0.02 * x.midis.length); count += 1; }); // 和弦不是绝对同时按下去的
    t += len;
  }

  const wet = roomReverb(buf);
  let peak = 0.0001;

  for (const v of wet) peak = Math.max(peak, Math.abs(v));
  const gain = 0.85 / peak;

  for (let i = 0; i < wet.length; i++) wet[i] *= gain;

  return { samples: wet, seconds: Math.round((total + 2.2) * 10) / 10, count };
}

/** 16 位单声道 WAV。 */
export function wavBuffer(samples, rate = SAMPLE_RATE) {
  const b = Buffer.alloc(44 + samples.length * 2);

  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVEfmt ', 8); b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22);
  b.writeUInt32LE(rate, 24); b.writeUInt32LE(rate * 2, 28); b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((v, i) => b.writeInt16LE(Math.round(Math.max(-1, Math.min(1, v)) * 32767), 44 + i * 2));

  return b;
}

/** 弹一段，存进语音库（audio/piano/）。返回 { name（发语音用的名字）, file, seconds, text }。 */
export function playPiano(root, { notes, bpm, tonic, title = '' } = {}) {
  const r = renderPiano(notes, { bpm, tonic }), id = crypto.createHash('sha1').update(`${notes}|${bpm}|${tonic}`).digest('hex').slice(0, 14);
  const dir = path.join(root, 'audio', 'piano'), file = path.join(dir, `${id}.wav`);

  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(file, wavBuffer(r.samples));

  return { name: `piano/${id}.wav`, file, seconds: r.seconds, count: r.count, text: `弹完了${title ? `《${String(title).slice(0, 30)}》` : ''}：${r.count} 个音，${r.seconds} 秒。` };
}

export const PIANO_TOOL = Object.freeze({
  name: 'piano',
  description: '圆客厅北墙那架立式钢琴。写一段简谱弹成真的声音，会坐到琴凳上弹，弹完可以直接发成 QQ 语音。谱子：1～7 是音，0 休止，#4 b7 升降半音，1\' 高八度，1, 低八度，默认一拍，1_ 半拍，1__ 四分之一拍，1. 附点，- 把前一个音拖一拍，[1 3 5] 和弦，| 小节线随便写。比如「1 1 5 5 | 6 6 5 - | 4 4 3 3 | 2 2 1 -」。最多弹 90 秒。',
  notes: '简谱',
  bpm: '快慢（每分钟几拍），不写 88',
  tonic: '什么调：C、G、Bb……不写 C 调',
  title: '这段叫什么（可选）'
});
