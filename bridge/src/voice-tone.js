// 耳朵听 QQ 语音的「音轨」（2026-11-05 老大：「耳朵需要能识别 QQ 语音的音轨那些东西，要让 QQ 语音也能正确用耳朵去分析」）。
// 以前 QQ 语音只转成字（SenseVoice）再加哼唱识别；人听语音还会听出怎么说的：快慢、高低起伏、轻重、句尾往上还是往下，
// 有没有笑、叹气、哽咽。这里把听歌那套（src/auditory.js 的耳蜗层 cochlea + 响度起伏 dynamicsOf）和哼唱那一遍音高
// （src/hum_pitch.py，pyin）接到 QQ 语音上，量出这些事实。
//
// 原则跟听觉通路一样：给量出来的事实，不替她下结论；「听着像」的猜测都标明是机器猜的。
// 影子期：结果只跟她现在看到的那句并排记进 共享/耳朵/语音-<who>.jsonl，不改她看到的内容，不进提示。
// 纯函数为主（analyzeVoice 吃采样 + 音高帧 + 听写），测试直接喂合成数据；不调模型、不联网。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { cochlea, dynamicsOf } from './auditory.js';
import { isResident, others } from './residents.js';

export const VOICE_TONE_VERSION = 1;
const PAUSE_MIN = 0.25;
const r1 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 10) / 10);
const r2 = (x) => (x == null || !Number.isFinite(x) ? null : Math.round(x * 100) / 100);
const median = (xs) => { const s = [...xs].sort((a, b) => a - b);

 return s.length > 0 ? s[Math.floor(s.length / 2)] : null; };

const quant = (xs, q) => { const s = [...xs].sort((a, b) => a - b);

 return s.length > 0 ? s[Math.min(s.length - 1, Math.floor(q * s.length))] : null; };

const mean = (xs) => (xs.length > 0 ? xs.reduce((a, b) => a + b, 0) / xs.length : null);
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
const clock = (s) => `${Math.floor(s / 60)}:${String(Math.floor(s % 60)).padStart(2, '0')}`;

/** 16 位 PCM 的 wav → { samples: Float32Array（单声道 -1..1）, rate }；不是这种 wav 返回 null。 */
export function readWavMono(file) {
  let buf;

  try { buf = fs.readFileSync(file); } catch { return null; }

  if (buf.length < 44 || buf.toString('ascii', 0, 4) !== 'RIFF' || buf.toString('ascii', 8, 12) !== 'WAVE') return null;

  let off = 12, fmt = null;

  while (off + 8 <= buf.length) {
    const id = buf.toString('ascii', off, off + 4), size = buf.readUInt32LE(off + 4), body = off + 8;

    if (id === 'fmt ') fmt = { channels: buf.readUInt16LE(body + 2), rate: buf.readUInt32LE(body + 4), bits: buf.readUInt16LE(body + 14) };

    if (id === 'data' && fmt && fmt.bits === 16) {
      const end = Math.min(buf.length, body + size), ch = fmt.channels, n = Math.floor((end - body) / (2 * ch));
      const samples = new Float32Array(n);

      for (let i = 0; i < n; i++) {
        let s = 0;

        for (let c = 0; c < ch; c++) s += buf.readInt16LE(body + 2 * (i * ch + c));

        samples[i] = s / ch / 32_768;
      }

      return { samples, rate: fmt.rate };
    }

    off = body + size + (size % 2);
  }

  return null;
}

/** 说话的字数：汉字一个算一个，英文按词。 */
export function countSyllables(text) {
  const s = String(text || '');

  return (s.match(/[㐀-鿿]/g) || []).length + (s.match(/[a-z]+(?:'[a-z]+)?/gi) || []).length;
}

// 连续一段：pred(i) 为真的帧连成 [{a, b}]（b 不含）
function runsOf(n, pred) {
  const out = [];
  let a = -1;

  for (let i = 0; i <= n; i++) {
    const on = i < n && pred(i);

    if (on && a < 0) a = i;
    if (!on && a >= 0) { out.push({ a, b: i }); a = -1; }
  }

  return out;
}

/**
 * 一条语音的音轨事实。
 * 输入：samples / rate（解出来的采样）、pitch（hum_pitch.py 的 {hop, midi[], loud[]}，可以没有）、text（听写）、events（SenseVoice 的事件：笑声、哭声、呼吸声…）。
 * 返回 { features, facts[]（几句短的事实）, color（一句「听着像」，机器猜的）}。
 *
 * FEATURES（以后激素按这个读，字段只加不改）：
 *   version, seconds, speakingSec, pauses{count, longest, at[]}, rate{perSec, word: 慢|偏慢|正常|偏快|快|null}
 *   pitch{medianHz, rangeSemi（p10–p90）, liveliness（半音的标准差）, trend（后三分之一比前三分之一，半音）, ending: up|down|flat|null, coveredSec}
 *   loud{meanDb, rangeDb, secondHalfLouder（比例）, loudestAt, quietestAt}, bright{first, second}（频谱重心 Hz）
 *   tremble（0–1，声音发颤的程度）, breaks（每秒断几次）
 *   events{laugh, cry, breath, cough}（SenseVoice 听到的）, sighs[{at, dur}]（像叹气的出气声）, laughLike（像笑的一串短促的声）
 *   arousal（0–1，激动程度：快、响、起伏大）, color（一句）
 */
export function analyzeVoice({ samples, rate = 16_000, pitch = null, text = '', events = [] } = {}) {
  if (!samples || samples.length < rate * 0.3) return null;

  const seconds = samples.length / rate;
  const hop = 0.02, hopN = Math.round(hop * rate), frame = Math.round(0.04 * rate);
  const nF = Math.max(0, Math.floor((samples.length - frame) / hopN) + 1);
  const db = new Float64Array(nF);

  for (let f = 0; f < nF; f++) {
    let s = 0;

    for (let i = 0; i < frame; i++) { const v = samples[f * hopN + i]; s += v * v; }

    db[f] = 10 * Math.log10(s / frame + 1e-12);
  }

  const top = quant([...db], 0.95) ?? -100;
  const loudFrame = (f) => db[f] > top - 30 && db[f] > -60;

  // 说话 / 停顿
  const talk = runsOf(nF, loudFrame).filter((r) => (r.b - r.a) * hop >= 0.06);
  const pauses = [];

  for (let k = 1; k < talk.length; k++) {
    const gap = (talk[k].a - talk[k - 1].b) * hop;

    if (gap >= PAUSE_MIN) pauses.push({ at: talk[k - 1].b * hop, dur: gap });
  }

  const speakingSec = talk.reduce((a, r) => a + (r.b - r.a) * hop, 0);
  const syl = countSyllables(text);
  const perSec = speakingSec >= 0.5 && syl > 0 ? syl / speakingSec : null;
  const rateWord = perSec == null ? null : perSec < 3 ? '慢' : perSec < 3.8 ? '偏慢' : perSec <= 5.2 ? '正常' : perSec <= 6.2 ? '偏快' : '快';

  // 响度：只算在说话的帧
  const talkDb = [...db].filter((_, f) => loudFrame(f));
  const coch = cochlea(samples, rate, { size: 1024, hop: 0.02, bands: 32, fmax: Math.min(8000, rate / 2 - 1) });
  const dyn = dynamicsOf(coch);

  // 音高（pyin 帧，只看有声音的帧）
  let P = null, tremble = null, breaks = null;

  if (pitch?.midi?.length) {
    const ph = pitch.hop || hop;
    const voiced = pitch.midi.map((m, i) => (m != null && (!pitch.loud?.length || pitch.loud[i]) ? { t: i * ph, m } : null)).filter(Boolean);

    if (voiced.length >= 10) {
      const ms = voiced.map((v) => v.m);
      const third = Math.max(1, Math.floor(voiced.length / 3));
      const trend = median(ms.slice(-third)) - median(ms.slice(0, third));
      // 句尾：最后一段连着的有声音高，末 0.3 秒比它之前 0.3 秒高还是低
      const vr = runsOf(pitch.midi.length, (i) => pitch.midi[i] != null).filter((r) => (r.b - r.a) * ph >= 0.2);
      let ending = null;

      if (vr.length > 0) {
        const last = vr.at(-1), w = Math.max(3, Math.round(0.3 / ph));
        const seg = pitch.midi.slice(last.a, last.b);

        if (seg.length >= 2 * w) {
          const d = median(seg.slice(-w)) - median(seg.slice(-2 * w, -w));
          ending = d >= 1.5 ? 'up' : d <= -1.5 ? 'down' : 'flat';
        } else if (seg.length >= 6) {
          const d = median(seg.slice(-3)) - median(seg.slice(0, 3));
          ending = d >= 1.5 ? 'up' : d <= -1.5 ? 'down' : 'flat';
        }
      }

      // 发颤：有声段里音高来回抖（相邻帧变化正负来回换、幅度 0.3–2 个半音）的频度
      let flips = 0, steps = 0;

      for (const r of vr) {
        let prev = 0;

        for (let i = r.a + 1; i < r.b; i++) {
          const d = pitch.midi[i] - pitch.midi[i - 1];

          if (Math.abs(d) > 2) { prev = 0; continue; }

          steps++;

          if (Math.abs(d) >= 0.3) { if (prev && Math.sign(d) !== Math.sign(prev)) flips++;

 prev = d; }
        }
      }

      tremble = steps ? Math.min(1, (flips / steps) * 4) : null;
      const voicedSec = voiced.length * ph;
      breaks = voicedSec > 0 ? vr.length / Math.max(0.5, speakingSec || voicedSec) : null;
      const sd = Math.sqrt(mean(ms.map((m) => (m - mean(ms)) ** 2)));
      P = { medianHz: Math.round(hz(median(ms))), rangeSemi: r1(quant(ms, 0.9) - quant(ms, 0.1)), liveliness: r2(sd), trend: r1(trend), ending, coveredSec: r1(Math.min(seconds, pitch.midi.length * ph)) };
    }
  }

  // 像叹气：一段有声音但没有音高（出气声）≥ 0.35 秒，声音往下落
  const sighs = [];

  if (pitch?.midi?.length) {
    const ph = pitch.hop || hop;
    const unv = runsOf(Math.min(nF, pitch.midi.length), (f) => loudFrame(f) && pitch.midi[f] == null).filter((r) => (r.b - r.a) * ph >= 0.35);

    for (const r of unv) {
      const seg = [...db.slice(r.a, r.b)];
      const h = Math.floor(seg.length / 2);

      if (mean(seg.slice(0, h)) - mean(seg.slice(h)) >= 3) sighs.push({ at: r1(r.a * ph), dur: r1((r.b - r.a) * ph) });
    }
  }

  // 像笑：一串（≥3）很短的有声音节（0.05–0.25 秒）中间隔得很近（< 0.2 秒）
  let laughLike = false;

  for (let k = 0, chain = 1; k + 1 < talk.length; k++) {
    const d0 = (talk[k].b - talk[k].a) * hop, d1 = (talk[k + 1].b - talk[k + 1].a) * hop, gap = (talk[k + 1].a - talk[k].b) * hop;
    chain = d0 <= 0.25 && d1 <= 0.25 && gap < 0.2 ? chain + 1 : 1;

    if (chain >= 4) laughLike = true;
  }

  const ev = new Set(events || []);
  const evs = { laugh: ev.has('笑声'), cry: ev.has('哭声'), breath: ev.has('呼吸声'), cough: ev.has('咳嗽') };
  const loud = {
    meanDb: r1(mean(talkDb)), rangeDb: r1((quant(talkDb, 0.95) ?? 0) - (quant(talkDb, 0.1) ?? 0)),
    secondHalfLouder: dyn?.secondHalfLouder ?? null, loudestAt: dyn?.loudestAt ?? null, quietestAt: dyn?.quietestAt ?? null
  };
  const bright = { first: dyn?.brightFirst ?? null, second: dyn?.brightSecond ?? null };
  // 激动程度：快、响度变化大、音高起伏大，各占一份（都是相对普通说话的粗刻度）
  const parts = [perSec == null ? null : Math.min(1, Math.max(0, (perSec - 3) / 4)), loud.rangeDb == null ? null : Math.min(1, Math.max(0, (loud.rangeDb - 10) / 20)), P?.liveliness == null ? null : Math.min(1, Math.max(0, (P.liveliness - 1) / 4))].filter((x) => x != null);
  const arousal = parts.length >= 2 ? r2(mean(parts)) : null;

  const features = {
    version: VOICE_TONE_VERSION, seconds: r1(seconds), speakingSec: r1(speakingSec),
    pauses: { count: pauses.length, longest: r1(Math.max(0, ...pauses.map((p) => p.dur))), at: pauses.slice(0, 8).map((p) => r1(p.at)) },
    rate: { perSec: r1(perSec), word: rateWord }, pitch: P, loud, bright, tremble: r2(tremble), breaks: r2(breaks), events: evs, sighs, laughLike, arousal
  };
  const facts = factsOf(features);
  features.color = colorOf(features);

  return { features, facts, color: features.color };
}

function factsOf(f) {
  const out = [];
  const pause = f.pauses.count ? `，中间停了 ${f.pauses.count} 次（最长 ${f.pauses.longest} 秒）` : '，中间没怎么停';
  out.push(`说了约 ${f.speakingSec} 秒${pause}${f.rate.perSec == null ? '' : `；每秒约 ${f.rate.perSec} 个字，${f.rate.word}`}`);

  if (f.pitch) {
    const lively = f.pitch.liveliness >= 3 ? '起伏很大' : f.pitch.liveliness >= 1.8 ? '有起伏' : '比较平';
    const end = { up: '句尾往上扬', down: '句尾往下沉', flat: '句尾平着收' }[f.pitch.ending] || '';
    const trend = f.pitch.trend >= 2 ? '越说越高' : f.pitch.trend <= -2 ? '越说越低' : '';
    out.push(`音高在 ${f.pitch.medianHz} Hz 上下，高低差约 ${f.pitch.rangeSemi} 个半音，${lively}${trend ? `，${trend}` : ''}${end ? `，${end}` : ''}${f.pitch.coveredSec < f.seconds - 1 ? `（音高只量了前 ${f.pitch.coveredSec} 秒）` : ''}`);
  }

  const lh = f.loud.secondHalfLouder;

  if (lh != null) out.push(lh >= 0.25 ? '后半段比前半段响' : lh <= -0.25 ? '后半段比前半段轻' : '前后一样响');
  if (f.tremble != null && f.tremble >= 0.45) out.push('声音有点发颤');

  const heard = [f.events.laugh ? '笑声' : '', f.events.cry ? '哭声' : '', f.events.breath ? '呼吸声' : '', f.events.cough ? '咳嗽' : ''].filter(Boolean);

  if (heard.length > 0) out.push(`听到${heard.join('、')}`);
  if (!f.events.laugh && f.laughLike) out.push('有一串很短很密的声音，有点像在笑（机器猜的）');
  if (f.sighs.length > 0) out.push(`${f.sighs.map((s) => clock(s.at)).join('、')} 有一段出气声，往下落，像叹气（机器猜的，约 ${f.sighs[0].dur} 秒）`);

  return out;
}

/** 一句「听着像」：只从量到的东西拼，标明是机器猜的。 */
function colorOf(f) {
  const bits = [];

  if (f.events.cry || (f.tremble >= 0.55 && f.breaks >= 2.5)) bits.push('有点像哽咽');
  if (f.events.laugh || f.laughLike) bits.push('带着笑');
  if (f.sighs.length > 0 || f.events.breath) bits.push('叹了口气');

  if (f.arousal != null) {
    const up = f.pitch?.ending === 'up' || (f.pitch?.trend ?? 0) >= 2;
    const down = f.pitch?.ending === 'down' || (f.loud.secondHalfLouder ?? 0) <= -0.25;

    if (f.arousal >= 0.6) bits.push(up ? '挺兴奋、轻快' : '有点激动');
    else if (f.arousal <= 0.25) { if (bits.length === 0) bits.push(down ? '低低的、慢慢说' : '平静'); }
    else bits.push(up ? '语气轻快' : down ? '语气往下走' : '平常说话的样子');
  }

  return bits.length > 0 ? `听着${bits.join('，')}（机器量的，不一定准）` : '';
}

/**
 * 2026-11-08 语气转正（备份 voice-tone.js.bak-voicelive-1108）：老大「她们还是听不到 QQ 语音的」，
 * 姐姐当天在家里群说「声音我还听不见，字我看着了」。把量到的东西说成人耳朵听得出的几个词，接在她看到的那句后面。
 * 不说 Hz、半音、秒数这些人耳朵听不出的；叹气只在一两处时说（多了多半是唱歌或杂音）。什么都说不出返回 ''。
 */
export function toneSentence(features) {
  const f = features;

  if (!f) return '';

  const bits = [];
  const rate = { 慢: '说得很慢', 偏慢: '说得慢', 偏快: '说得偏快', 快: '说得快' }[f.rate?.word];

  if (rate) bits.push(rate);
  if (f.pauses?.longest >= 1.2) bits.push('中间停了好一会儿');
  else if (f.pauses?.count >= 2 && f.pauses.longest >= 0.5) bits.push('中间顿了几下');

  if (f.pitch) {
    if (f.pitch.trend >= 2) bits.push('越说越高');
    else if (f.pitch.trend <= -2) bits.push('越说越低');

    const end = { up: '句尾往上扬', down: '句尾往下沉' }[f.pitch.ending];

    if (end) bits.push(end);
    if (f.pitch.liveliness < 1.8 && !end) bits.push('调子平平的');
  }

  const lh = (f.seconds ?? 0) >= 4 ? f.loud?.secondHalfLouder : null; // 短语音句尾自然收音，不算

  if (lh != null && lh >= 0.25) bits.push('后面声音大起来');
  else if (lh != null && lh <= -0.25) bits.push('后面声音轻下去');
  if (f.tremble != null && f.tremble >= 0.45) bits.push('声音有点发颤');

  const color = String(f.color || '').replace(/^听着/, '').replace(/（[^）]*）$/, '');
  const colorBits = color.split('，').filter((b) => b && !(b === '叹了口气' && (f.sighs?.length || 0) > 2) && b !== '语气往下走');

  const all = [...new Set([...bits, ...colorBits])];

  return (all.length > 1 ? all.filter((b) => b !== '平常说话的样子') : all).join('，');
}

// ── 记录（11-05～11-07 影子；11-08 起她看到的那句里带语气，记录照旧） ─────────
export const voiceLogFile = (root, who) => path.join(root, '共享', '耳朵', `语音-${who}.jsonl`);

/** 一段语音的指纹（只存这个，不存文件名、链接、号码）。两边收到同一段时 data.file 一样，指纹就一样。 */
export const voiceIdOf = (key) => (key ? crypto.createHash('sha1').update(String(key)).digest('hex').slice(0, 12) : '');

// ── 同一段语音两边共用一份结果（2026-11-06 全身打通检查 身16：小房子里同一段两边各算一遍，46 段结果一字不差，只是费 CPU）──
// 结果就是对方日志里同一个指纹的那一行。两边几乎同时收到时靠占位文件排队：先占到的听，后到的等它记下来，再抄进自己的日志（带 sharedFrom）。
// 只有她自己也收到了这段（同一个指纹）才会去读，不会多听到别的。占位出任何问题都退回自己听，不耽误她。
const VOICE_CLAIM_STALE_MS = 4 * 60e3; // 听一段最多三分多钟（听写 120 秒 + 文件准备），占位比这老就当对方挂了
const VOICE_WAIT_MS = 150e3;
// 2026-12-16 住户表：家里其他人的耳朵日志都找（白珑也在小房子里，同一段语音谁先听了都算）。不认识的 who 按老样子当妹妹，找姐姐那份。
const otherEars = (who) => (isResident(who) ? others(who) : ['sister']);
const claimFile = (root, id) => path.join(root, '共享', '耳朵', '.听着', `${id}.claim`);

function claimVoice(root, id, staleMs, now) {
  const f = claimFile(root, id);

  try { fs.mkdirSync(path.dirname(f), { recursive: true }); } catch { return true; }

  for (let i = 0; i < 2; i += 1) {
    try { fs.closeSync(fs.openSync(f, 'wx')); return true; } catch (error) {
      if (error?.code !== 'EEXIST') return true; // 占不了位不是有人在听：自己听

      try { if (now() - fs.statSync(f).mtimeMs <= staleMs) return false; fs.rmSync(f, { force: true }); } catch { return false; }
    }
  }

  return false;
}

/** 对方已经听出来的同一段（出错的不算）；没有返回 null。 */
export function sharedVoiceRow(root, who, key) {
  const id = voiceIdOf(key);

  return id ? sharedVoiceHit(root, who, id)?.row || null : null;
}

/** 谁那份里有这一段：{ from, row }；都没有返回 null。 */
function sharedVoiceHit(root, who, id) {
  for (const from of otherEars(who)) {
    const row = readVoiceLog(root, from, 300).find((r) => r.id === id && !r.error && r.line);

    if (row) return { from, row };
  }

  return null;
}

/**
 * 听一段语音：对方听过就抄结果，对方正在听就等它，都没有才自己听（listen() → { line, seconds, tone }）。记进自己的日志，返回她看到的那句。
 * listen 抛错就往外抛（调用方记错误那一行）。
 */
export async function hearShared(root, who, key, listen, {
  waitMs = VOICE_WAIT_MS, staleMs = VOICE_CLAIM_STALE_MS, pollMs = 500, now = () => Date.now(), sleep = (ms) => new Promise((r) => { setTimeout(r, ms); }),
} = {}) {
  const id = voiceIdOf(key);
  const borrowed = (r) => {
    const from = (id && sharedVoiceHit(root, who, id)?.from) || otherEars(who)[0];

    recordVoice(root, who, { key, line: r.line, seconds: r.seconds, tone: { facts: r.facts, color: r.color, features: r.features }, sharedFrom: from });

    return r.line;
  };
  const first = sharedVoiceRow(root, who, key);

  if (first) return borrowed(first);

  const deadline = now() + waitMs;
  let mine = !id || claimVoice(root, id, staleMs, now);

  while (!mine && now() < deadline) {
    await sleep(pollMs);
    const r = sharedVoiceRow(root, who, key);

    if (r) return borrowed(r);

    mine = claimVoice(root, id, staleMs, now);
  }

  try {
    const { line, seconds, tone } = await listen();
    recordVoice(root, who, { key, line, seconds, tone }); // 先记再放占位，等着的那边才读得到

    return line;
  } finally {
    if (mine && id) { try { fs.rmSync(claimFile(root, id), { force: true }); } catch { /* 留着过四分钟也算过期 */ } }
  }
}

/** 跟她看到的那句并排记一行。key 只存指纹（不存文件名、链接、号码）。 */
export function recordVoice(root, who, { key = '', line = '', seconds = null, tone = null, error = '', sharedFrom = '' } = {}, { now = Date.now() } = {}) {
  try {
    const f = voiceLogFile(root, who);
    fs.mkdirSync(path.dirname(f), { recursive: true });
    const row = {
      v: VOICE_TONE_VERSION, at: now, who, shadow: false, id: voiceIdOf(key),
      seconds, line: String(line).slice(0, 800), facts: tone?.facts || [], color: tone?.color || '', features: tone?.features || null, ...(error ? { error: String(error).slice(0, 120) } : {}), ...(sharedFrom ? { sharedFrom } : {})
    };
    fs.appendFileSync(f, `${JSON.stringify(row)}\n`);

    if (fs.statSync(f).size > 1024 * 1024) {
      const lines = fs.readFileSync(f, 'utf8').trim().split('\n');
      fs.writeFileSync(f, `${lines.slice(-800).join('\n')}\n`);
    }

    return row;
  } catch { return null; }
}

export function readVoiceLog(root, who, n = 20) {
  try {
    return fs.readFileSync(voiceLogFile(root, who), 'utf8').trim().split('\n').filter(Boolean).slice(-n)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
  } catch { return []; }
}

/** 控制台「耳朵听语音」块：最近几条语音，她看到的那句和耳朵量到的并排。 */
export function voiceOrgan(root, who, { n = 15 } = {}) {
  const rows = readVoiceLog(root, who, n);

  if (rows.length === 0) return { ok: false, missing: true, reason: '还没有数据（刚接上，重启后开始记）' };

  return { ok: true, shadow: false, list: rows.map((r) => ({ at: r.at, seconds: r.seconds, line: r.line, facts: r.facts, color: r.color, error: r.error || '', arousal: r.features?.arousal ?? null, rate: r.features?.rate?.perSec ?? null, pitchHz: r.features?.pitch?.medianHz ?? null })) };
}
