// 旋律轮廓（2026-10-31 M21）：QQ 语音里有人哼，附一句「听起来在哼：……」；说话 / 噪声不附；超时 / 出错只给原来的听写。
// 音频全是这里现合成的（正弦波哼唱、谐波多的「真人样」哼唱、白噪声、说话样、一直在滑的音高），写进临时目录，
// 用本机抖音插件那套 Python（librosa pyin）跑；那套环境不在就只跑不需要模型的几组。不联网、不碰 QQ、不碰 Edge。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { analyzeHum, describeHum, humContour, humLineFromPitch, relDegree, noteName, HUM_TIMEOUT_MS } from '../src/hum-contour.js';
import { recordLine } from '../src/ear.js';

const PY = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'media', '.venv', 'Scripts', 'python.exe');
const HAVE_PY = fs.existsSync(PY);
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'hum-test-'));

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

// ── 合成音频 ──
const SR = 16000;
function writeWav(name, samples) {
  const b = Buffer.alloc(44 + samples.length * 2);
  b.write('RIFF', 0); b.writeUInt32LE(36 + samples.length * 2, 4); b.write('WAVE', 8); b.write('fmt ', 12);
  b.writeUInt32LE(16, 16); b.writeUInt16LE(1, 20); b.writeUInt16LE(1, 22); b.writeUInt32LE(SR, 24); b.writeUInt32LE(SR * 2, 28);
  b.writeUInt16LE(2, 32); b.writeUInt16LE(16, 34); b.write('data', 36); b.writeUInt32LE(samples.length * 2, 40);
  samples.forEach((s, i) => b.writeInt16LE(Math.max(-32767, Math.min(32767, Math.round(s * 32767))), 44 + i * 2));
  const file = path.join(tmp, name);
  fs.writeFileSync(file, b);
  return file;
}
const hz = (m) => 440 * 2 ** ((m - 69) / 12);
let seed = 7;
const rnd = () => ((seed = (seed * 1103515245 + 12345) % 2147483648) / 2147483648);
/** notes: [[midi 或 null（休止）, 秒], ...]；real=true 时声源谐波多、带颤音、开头从低半音滑上来、加底噪 */
function humSamples(notes, { real = false } = {}) {
  const out = [];
  let ph = 0;
  for (const [m0, sec] of notes) {
    const n = Math.round(sec * SR);
    for (let i = 0; i < n; i++) {
      const t = i / SR;
      let v = 0;
      if (m0 != null) {
        const m = real ? m0 + (t < 0.08 ? -1 + t / 0.08 : 0) + 0.3 * Math.sin(2 * Math.PI * 5.5 * t) : m0;
        ph += 2 * Math.PI * hz(m) / SR;
        if (real) for (let h = 1; h <= 12; h++) v += Math.sin(h * ph) / (h * h * 0.5 + 0.5);
        else v = Math.sin(ph) + 0.4 * Math.sin(2 * ph) + 0.2 * Math.sin(3 * ph);
        v *= (real ? 0.3 : 0.35) * Math.min(1, i / 500, (n - i) / 500);
      }
      out.push(v + (real ? (rnd() * 2 - 1) * 0.02 : 0));
    }
  }
  return out;
}

{
  // 不跑模型：直接喂「每帧音高」。C4 E4 G4（长）停一下 G4 E4（长）
  const hop = 0.02;
  const midi = [], loud = [];
  for (const [m, sec] of [[60, 0.4], [64, 0.4], [67, 0.9], [null, 0.3], [67, 0.4], [64, 1.2]]) {
    for (let i = 0; i < Math.round(sec / hop); i++) { midi.push(m == null ? null : m + 0.05 * Math.sin(i)); loud.push(m == null ? 0 : 1); }
  }
  const r = analyzeHum({ hop, midi, loud });
  assert.ok(r.isHum, '稳定的音占满了，应该算在哼');
  assert.deepEqual(r.notes.map((x) => x.midi), [60, 64, 67, 67, 64]);
  const line = describeHum(r.notes);
  assert.match(line, /^听起来在哼：大概 5 个音，从 C4 附近起，先往上走到 G4，停了一下，最后落到 E4/);
  assert.match(line, /前快后慢/);
  assert.match(line, /简谱约 1 3 5 - 5 3 -/);
  assert.ok(line.length <= 90, `一句话不要太长（${line.length} 字）`);
  assert.doesNotMatch(line, /控制台|花费|额度|token|Hz|\d+\.\d{2,}/i, '大白话，不出一长串数字和运维词');
  ok('切音 + 描述：方向、停顿、前快后慢、简谱');
}

{
  // 音高一直在滑（说话的抑扬顿挫）：有声音，但稳不住 → 不附
  const hop = 0.02, midi = [], loud = [];
  for (let i = 0; i < 200; i++) { const t = i * hop; midi.push(57 + 4 * Math.sin(2 * Math.PI * 1.7 * t) + 2 * Math.sin(2 * Math.PI * 3.1 * t)); loud.push(1); }
  const r = analyzeHum({ hop, midi, loud });
  assert.equal(r.isHum, false, `滑音不算哼（稳定占比 ${r.stableRatio.toFixed(2)}）`);
  assert.ok(r.stableRatio < 0.45, `离门槛有余量（${r.stableRatio.toFixed(2)}）`);
  // 有声音的地方大半没音高（说话的清辅音、停顿）→ 不附
  const sparse = { hop, midi: Array.from({ length: 200 }, (_, i) => (i % 5 === 0 ? 60 : null)), loud: Array(200).fill(1) };
  assert.equal(analyzeHum(sparse).isHum, false);
  // 太短（不到 1.2 秒）不附
  assert.equal(analyzeHum({ hop, midi: Array(40).fill(60), loud: Array(40).fill(1) }).isHum, false);
  assert.equal(humLineFromPitch({ hop, midi: [], loud: [] }), '');
  ok('说话样 / 稀疏 / 太短：不附');
}

{
  assert.equal(relDegree(0), '1'); assert.equal(relDegree(7), '5'); assert.equal(relDegree(12), "1'"); assert.equal(relDegree(-1), '7,'); assert.equal(relDegree(3), 'b3');
  assert.equal(noteName(60), 'C4'); assert.equal(noteName(70), 'Bb4'); assert.equal(noteName(47), 'B2');
  // 一个长音
  assert.match(describeHum([{ midi: 57, start: 0, dur: 2.1, gapAfter: 0 }]), /^听起来在哼：一个长音，在 A3 附近，拖了约 2\.1 秒$/);
  // 很多音、上上下下：不超过 90 字，简谱截断加省略号
  const many = Array.from({ length: 24 }, (_, i) => ({ midi: 60 + [0, 4, 7, 12, 7, 4][i % 6] + (i > 12 ? 2 : 0), start: i * 0.3, dur: 0.25, gapAfter: 0.05 }));
  const line = describeHum(many);
  assert.ok(line.length <= 90, `${line.length} 字：${line}`);
  assert.match(line, /中间上上下下，最后/);
  ok('简谱记号、音名、一个长音、长句截断');
}

{
  // 格式：没有 hum（说话 / 噪声 / 超时 / 出错）就跟原来一字不差；有 hum 接在后面
  const heard = { speech: { text: '啦啦啦', events: [] }, music: { isMusic: false } };
  assert.equal(recordLine(heard, 6), '[语音 6秒：「啦啦啦」]');
  assert.equal(recordLine({ ...heard, hum: '' }, 6), '[语音 6秒：「啦啦啦」]');
  assert.equal(recordLine({ speech: { text: '', events: [] }, music: null, hum: '' }, 3), '[语音 3秒：没听出说了什么]');
  assert.equal(recordLine({ speech: { text: '你好', events: ['笑声'] }, music: null }, null), '[语音：「你好」（还听到笑声）]');
  assert.equal(recordLine({ ...heard, hum: '听起来在哼：大概 3 个音' }, 6), '[语音 6秒：「啦啦啦」；听起来在哼：大概 3 个音]');
  assert.equal(recordLine({ speech: { text: '', events: [] }, music: null, hum: '听起来在哼：一个长音' }, 4), '[语音 4秒：听起来在哼：一个长音]');
  ok('语音那句话：有哼才接，没哼和原来一样');
}

if (!HAVE_PY) {
  console.log('⚠️ 本机抖音插件的 Python 环境不在，跳过真跑音频的几组');
} else {
  const hum = writeWav('hum.wav', humSamples([[60, 0.4], [64, 0.4], [67, 0.9], [null, 0.25], [67, 0.4], [64, 1.2]]));
  const down = writeWav('down.wav', humSamples([[72, 0.5], [71, 0.5], [69, 0.5], [67, 0.5], [65, 0.6], [64, 1.0]]));
  const real = writeWav('real.wav', humSamples([[60, 0.35], [62, 0.35], [64, 0.35], [67, 0.8], [null, 0.3], [69, 0.3], [67, 0.3], [64, 0.6], [62, 0.4], [60, 1.2]], { real: true }));
  const noise = writeWav('noise.wav', Array.from({ length: SR * 4 }, () => (rnd() * 2 - 1) * 0.3));
  // 说话样：声门脉冲串（谐波多），音高一直在滑，一秒 4~5 个音节，中间夹清音噪声和停顿
  const speechy = [];
  let ph = 0;
  for (let i = 0; i < SR * 5; i++) {
    const t = i / SR, syl = (t * 4.5) % 1, s = Math.floor(t * 4.5);
    ph += 2 * Math.PI * (150 + 45 * Math.sin(2 * Math.PI * 0.7 * t) + 30 * Math.sin(2 * Math.PI * 4.5 * t + s)) / SR;
    let v = 0;
    if (syl < 0.55 && s % 5 !== 4) { for (let h = 1; h <= 12; h++) v += Math.sin(h * ph) / h; v *= 0.25 * Math.sin(Math.PI * syl / 0.55); } else if (syl < 0.75) v = (rnd() * 2 - 1) * 0.05;
    speechy.push(v);
  }
  const speech = writeWav('speechy.wav', speechy);
  // 一直在滑的有声音（音高连续上下滑，几乎不停）
  const glide = [];
  ph = 0;
  for (let i = 0; i < SR * 4; i++) { const t = i / SR; ph += 2 * Math.PI * hz(57 + 4 * Math.sin(2 * Math.PI * 1.7 * t) + 2 * Math.sin(2 * Math.PI * 3.1 * t)) / SR; glide.push(0.3 * (Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph))); }
  const glideFile = writeWav('glide.wav', glide);

  const timed = async (file) => { const t = Date.now(); const line = await humContour(file); return { line, ms: Date.now() - t }; };
  {
    const a = await timed(hum);
    console.log(`   正弦哼唱 ${a.ms}ms：${a.line}`);
    assert.match(a.line, /^听起来在哼：大概 5 个音，从 C4 附近起，先往上走到 G4，停了一下，最后落到 E4/);
    assert.ok(a.ms < HUM_TIMEOUT_MS);
    const b = await timed(down);
    console.log(`   下行音阶 ${b.ms}ms：${b.line}`);
    assert.match(b.line, /从 C5 附近起，往下走到 E4/);
    assert.match(b.line, /简谱约 1 7, 6, 5, 4, 3,/);
    const c = await timed(real);
    console.log(`   真人样哼唱 ${c.ms}ms：${c.line}`);
    assert.match(c.line, /从 C4 附近起，先往上走到 A4，停了一下，最后落回 C4/);
    ok('真跑音频：哼唱出轮廓，方向对');
  }
  {
    for (const [name, file] of [['白噪声', noise], ['说话样', speech], ['一直在滑', glideFile]]) {
      const r = await timed(file);
      console.log(`   ${name} ${r.ms}ms：「${r.line}」`);
      assert.equal(r.line, '', `${name}不该附轮廓`);
    }
    ok('真跑音频：噪声 / 说话样 / 滑音都不附');
  }
  {
    // 超时：假脚本一直睡；出错：假脚本直接抛错；输出看不懂；python 不在；文件不在 → 都是 ''，而且不抛
    const sleepy = path.join(tmp, 'sleepy.py'); fs.writeFileSync(sleepy, 'import time\ntime.sleep(30)\n');
    const boom = path.join(tmp, 'boom.py'); fs.writeFileSync(boom, 'raise RuntimeError("boom")\n');
    const junk = path.join(tmp, 'junk.py'); fs.writeFileSync(junk, 'print("not json")\n');
    let t = Date.now();
    assert.equal(await humContour(hum, { script: sleepy, timeoutMs: 800 }), '');
    const waited = Date.now() - t;
    assert.ok(waited < 3000, `超时要按时放手（等了 ${waited}ms）`);
    t = Date.now();
    assert.equal(await humContour(hum, { script: boom }), '');
    assert.equal(await humContour(hum, { script: junk }), '');
    assert.equal(await humContour(hum, { python: path.join(tmp, 'no-python.exe') }), '');
    assert.equal(await humContour(path.join(tmp, 'missing.wav')), '');
    assert.equal(await humContour(''), '');
    ok(`超时 / 出错 / 看不懂 / 缺文件：只回 ''，不报错（超时那条 ${waited}ms 放手）`);
  }
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
