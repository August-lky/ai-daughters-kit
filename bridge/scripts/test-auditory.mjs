// 听觉通路（2026-10-30 旋律第一期）：耳蜗、轮廓、最大跳跃、重复、意外点和落回、紧张度、切分、协和、出图、记录。
// 不跑模型、不碰活的东西：全部喂合成数据；图片和 jsonl 都写到临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  cochlea, melodyNotes, contourOf, leapsOf, repetitionOf, expectationOf, chordTension, tensionOf, rhythmOf, consonanceOf,
  dynamicsOf, analyzeAuditory, plotData, renderAuditoryImage, recordHeard, heardImagePath, auditorySection, intervalName, IMAGE_CAPTION
} from '../src/auditory.js';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

const hz = (m) => 440 * 2 ** ((m - 69) / 12);
/** [[midi|null, 秒], …] → crepe 那样每 20ms 一帧；音和音之间留 40ms 换气（不然同音会并成一个）。 */
function framesOf(seq, { gap = 0.04 } = {}) {
  const frames = [];
  let t = 0;

  for (const [m, d] of seq) {
    for (let x = t; x < t + d - gap - 1e-9; x += 0.02) if (m != null) frames.push({ time_ms: Math.round(x * 1000), f0_hz: hz(m), voiced_prob: 0.9 });

    t += d;
  }

  return frames;
}

const notesOf = (seq) => { let t = 0;

 return seq.map(([m, d]) => { const n = { t0: t, t1: t + d * 0.9, midi: m }; t += d;

 return n; }); };

const C_MAJOR = { tonic: 0, mode: 'major', doh: 0 };
const beatsOf = (n, len = 0.5, meter = 4) => Array.from({ length: n }, (_, i) => ({ time: i * len, downbeat: i % meter === 0 }));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'auditory-test-'));

{
  // 毛刺（一帧）和泛音（高一个八度）都要去掉 / 挪回
  const frames = framesOf([[60, 0.5], [62, 0.5], [64, 0.5], [65, 0.5], [67, 0.5]]);
  frames.splice(30, 1, { ...frames[30], f0_hz: hz(70) }); // 64 中间闪一帧 70

  for (const f of frames) if (f.time_ms >= 1500 && f.time_ms < 1960) f.f0_hz = hz(77); // 65 被听成高八度的 77

  const notes = melodyNotes(frames);
  assert.deepEqual(notes.map((n) => n.midi), [60, 62, 64, 65, 67]);
  assert.ok(Math.abs(notes[0].t0) < 0.01 && Math.abs(notes[2].t1 - 1.48) < 0.03, '时间对得上');
  ok('音符：毛刺去掉、泛音挪回、同音连起来');
}

{
  const up = contourOf(notesOf([[60, 0.5], [62, 0.5], [64, 0.5], [65, 0.5], [67, 0.5], [69, 0.5], [71, 0.5], [72, 0.5], [74, 0.5]]));
  assert.equal(up.direction, 'up');
  assert.equal(up.peak.midi, 74); assert.equal(up.peak.t0, 4); assert.equal(up.range, 14);
  assert.ok(up.slope > 20, '每 10 秒升二十几个半音');
  const arch = contourOf(notesOf([[60, 0.5], [62, 0.5], [60, 0.5], [67, 0.5], [69, 0.5], [67, 0.5], [62, 0.5], [60, 0.5], [59, 0.5]]));
  assert.equal(arch.direction, 'arch');
  assert.equal(arch.peak.t0, 2);
  assert.equal(contourOf(notesOf([[60, 1], [62, 1], [60, 1], [61, 1], [60, 1]])).direction, 'flat');
  ok('旋律轮廓：往上走 / 先上后下 / 打转，最高点和音域');
}

{
  const lp = leapsOf(notesOf([[60, 0.5], [62, 0.5], [64, 0.5], [72, 0.5], [71, 0.5], [67, 0.5]]));
  assert.equal(lp.max.semitones, 8); assert.equal(lp.max.at, 1.5);
  assert.equal(intervalName(8), '小六度'); assert.equal(intervalName(-7), '纯五度'); assert.equal(intervalName(14), '八度又大二度');
  // 中间停了很久的不算一跳
  const far = leapsOf([{ t0: 0, t1: 0.4, midi: 60 }, { t0: 2, t1: 2.4, midi: 72 }, { t0: 2.5, t1: 2.9, midi: 71 }]);
  assert.equal(far.max.semitones, -1);
  // 一闪而过的「八度」多半是 crepe 听错，不当最大跳跃
  const blip = leapsOf([{ t0: 0, t1: 0.4, midi: 64 }, { t0: 0.45, t1: 0.6, midi: 76 }, { t0: 0.65, t1: 1, midi: 67 }, { t0: 1.05, t1: 1.5, midi: 62 }]);
  assert.equal(blip.max.semitones, -5, JSON.stringify(blip.max));
  ok('最大跳跃：位置、方向、度数；隔着长停顿的不算');
}

{
  const hook = [[67, 0.5], [67, 0.25], [69, 0.25], [67, 0.5], [64, 0.5]];
  const seq = [...hook, [60, 0.5], [62, 0.5], ...hook, [65, 0.5], [64, 0.5], [62, 1], ...hook, [60, 1]];
  const rep = repetitionOf(notesOf(seq));
  // 67 67 并成一个 → 「5 6 5 3」这 4 个音（67 69 67 64）出现 3 次
  assert.deepEqual(rep.pattern, [67, 69, 67, 64]);
  assert.equal(rep.count, 3);
  assert.deepEqual(rep.occurrences.map((o) => o.t0), [0, 3, 7]);
  assert.equal(rep.hookCandidate, true);
  assert.equal(repetitionOf(notesOf([[60, 0.5], [62, 0.5], [64, 0.5], [65, 0.5], [67, 0.5], [69, 0.5], [71, 0.5], [72, 0.5]])), null, '一路上行没有重复');
  ok('重复：哪一串、几次、在哪（洗脑候选）');
}

{
  // C 大调里级进，0:06 从 2 突然跳到 #4（F#），之后落到 5（稳定音）；0:11 从 1 跳到 b7（Bb），之后经过 6 落到 5
  const seq = [60, 62, 64, 65, 64, 62, 60, 62, 64, 65, 64, 62, 66, 67, 65, 64, 62, 60, 62, 64, 62, 60, 70, 69, 67, 64].map((m) => [m, 0.5]);
  const notes = notesOf(seq);
  const e = expectationOf(notes, C_MAJOR);
  const fs4 = e.peaks.find((p) => p.midi === 66), bb = e.peaks.find((p) => p.midi === 70);
  assert.ok(fs4 && bb, JSON.stringify(e.peaks));
  assert.equal(fs4.t, 6); assert.equal(fs4.resolved.to, 'stable'); assert.equal(fs4.resolved.midi, 67); assert.equal(fs4.resolved.after, 0.5);
  assert.equal(bb.t, 11); assert.equal(bb.resolved.midi, 67, '70 之后 69 不稳、67 是稳定音 5'); assert.equal(bb.resolved.after, 1);
  assert.ok(fs4.surprisal > e.mean + 1 && bb.surprisal > e.mean + 1, '意外点明显高于平均');
  // 意外之后一直在不稳的音上 → 没落回
  const un = expectationOf(notesOf([60, 62, 64, 62, 60, 62, 64, 62, 66, 69, 71, 69, 62].map((m) => [m, 0.5])), C_MAJOR);
  const p66 = un.peaks.find((p) => p.midi === 66);
  assert.ok(p66, JSON.stringify(un.peaks));
  assert.equal(p66.resolved, null);
  // 落到主音
  const home = expectationOf(notesOf([60, 62, 64, 62, 60, 62, 64, 62, 60, 68, 72, 71, 72].map((m) => [m, 0.5])), C_MAJOR);
  assert.equal(home.peaks.find((p) => p.midi === 68)?.resolved?.to, 'tonic');
  ok('意外点：按前文预期算意外度，看之后有没有落回主音 / 稳定音');
}

{
  assert.equal(chordTension('C', C_MAJOR), 0);
  assert.equal(chordTension('A:min', C_MAJOR), 0.2);
  assert.equal(chordTension('G:7', C_MAJOR), 0.75);
  assert.ok(chordTension('F#:dim', C_MAJOR) > 0.8, '不在调里的减和弦很远');
  assert.equal(chordTension('A:min', { tonic: 9, mode: 'minor', doh: 0 }), 0, '小调的主和弦');
  assert.equal(chordTension('N', C_MAJOR), null);
  const ch = (a, b, c) => ({ start_ms: a * 1000, end_ms: b * 1000, chord: c });
  const t = tensionOf([ch(0, 2, 'C'), ch(2, 4, 'F'), ch(4, 6, 'G:7'), ch(6, 8, 'C'), ch(8, 10, 'A:min'), ch(10, 12, 'D:min'), ch(12, 14, 'G')], C_MAJOR);
  assert.equal(t.resolutions, 1); assert.equal(t.cadences, 1);
  assert.deepEqual([t.builds[0].from, t.builds[0].peakAt, t.builds[0].peakChord, t.builds[0].resolveAt], [0, 4, 'G7', 6]);
  assert.deepEqual(t.endsUnresolved, { at: 12, chord: 'G', v: 0.6 }, '结尾停在属和弦');
  assert.equal(t.curve.length, 7);
  // 前面不是主和弦：从这一路往上的最低处（F）算起，不从更早的 G 算
  const t2 = tensionOf([ch(0, 2, 'G'), ch(2, 4, 'F'), ch(4, 6, 'G:7'), ch(6, 8, 'C')], C_MAJOR);
  assert.deepEqual([t2.builds[0].from, t2.builds[0].fromChord, t2.builds[0].peakChord], [2, 'F', 'G7']);
  ok('紧张与解决：稳定度、攒起 → 最紧 → 落地、属到主、结尾没落地');
}

{
  const beats = beatsOf(17); // 8 秒、4 小节
  const onBeat = rhythmOf(notesOf(Array.from({ length: 16 }, () => [60, 0.5])), beats);
  assert.equal(onBeat.syncopationShare, 0); assert.equal(onBeat.offbeatShare, 0); assert.equal(onBeat.meter, 4);
  // 每拍后半拍起、拖过下一拍（典型切分）
  const synco = rhythmOf(Array.from({ length: 7 }, (_, i) => ({ t0: i * 1 + 0.25, t1: i * 1 + 0.95, midi: 60 })), beats);
  assert.equal(synco.offbeatShare, 1); assert.equal(synco.syncopationShare, 1);
  // 弱拍重音：假的耳蜗 flux，第 2、4 拍比强拍还重
  const hop = 0.02, flux = Array.from({length: 450}).fill(0);

  for (const [i, b] of beats.entries()) { flux[Math.round(b.time / hop)] = i % 2 === 1 ? 2 : 1; }

  const acc = rhythmOf(notesOf(Array.from({ length: 16 }, () => [60, 0.5])), beats, { coch: { hop, flux } });
  assert.equal(acc.weakAccentShare, 1);
  ok('节奏：拍点上 / 切分 / 弱拍重音');
}

{
  const chords = [{ start_ms: 0, end_ms: 4000, chord: 'C' }];
  const c = consonanceOf([{ t0: 0, t1: 1, midi: 60 }, { t0: 1, t1: 2, midi: 64 }, { t0: 2, t1: 3, midi: 65 }, { t0: 3, t1: 4, midi: 62 }], chords);
  assert.deepEqual(c, { chordToneShare: 0.5, clashShare: 0.25, otherShare: 0.25 }, 'C E 在和弦里、F 碰 E、D 是不碰的外音');
  ok('协和：和弦内音 / 差半音会碰 / 其余');
}

{
  // 耳蜗：前 2 秒 440Hz 轻，后 2 秒 2000Hz 响 → 后半段更亮更响，能量落在对应频段
  const rate = 22_050, n = rate * 4, s = new Float32Array(n);

  for (let i = 0; i < n; i++) s[i] = i < n / 2 ? 0.1 * Math.sin(2 * Math.PI * 440 * i / rate) : 0.5 * Math.sin(2 * Math.PI * 2000 * i / rate);

  const t0 = Date.now();
  const co = cochlea(s, rate, { fmax: 10_000 });
  assert.ok(Date.now() - t0 < 3000, '4 秒音频几秒内算完');
  assert.equal(co.bands, 40); assert.ok(Math.abs(co.hop - 0.02) < 0.001);
  const fA = co.energyDb[20], fB = co.energyDb.at(-20);
  const peakBand = (e) => co.centers[e.indexOf(Math.max(...e))];
  assert.ok(Math.abs(peakBand(fA) - 440) < 120, `440Hz 落在 ${peakBand(fA)}`);
  assert.ok(Math.abs(peakBand(fB) - 2000) < 400, `2000Hz 落在 ${peakBand(fB)}`);
  const dyn = dynamicsOf(co);
  assert.ok(dyn.secondHalfLouder > 0.5, '后半段明显更响');
  assert.ok(Math.abs(dyn.brightFirst - 440) < 100 && Math.abs(dyn.brightSecond - 2000) < 200, `亮度 ${dyn.brightFirst} → ${dyn.brightSecond}`);
  assert.ok(dyn.loudestAt >= 2, '最响在后半段');
  const jump = co.flux.indexOf(Math.max(...co.flux)) * co.hop;
  assert.ok(Math.abs(jump - 2) < 0.1, `起音强度最大在换音那里（${jump}）`);
  ok('耳蜗层：频段能量、响度、亮度、起音强度');
}

// 一整段：C 大调 120 BPM，带重复、跳跃、意外音、和弦进行
const hook = [[67, 0.5], [69, 0.5], [67, 0.5], [64, 0.5]];
const song = [...hook, [60, 0.5], [62, 0.5], [64, 1], ...hook, [65, 0.5], [66, 0.5], [67, 0.5], [65, 0.5], ...hook, [60, 0.5], [69, 0.5], [67, 0.5], [72, 1.5]];
const total = song.reduce((a, [, d]) => a + d, 0);
const frames = framesOf(song);
const beats = beatsOf(Math.round(total / 0.5) + 1);
const chords = [['C', 0, 2], ['A:min', 2, 4], ['F', 4, 6], ['G:7', 6, 8], ['C', 8, 10], ['F', 10, 12], ['G', 12, 14], ['C', 14, total]].map(([c, a, b]) => ({ chord: c, start_ms: a * 1000, end_ms: b * 1000, confidence: 0.9 }));
const rate = 22_050, samples = new Float32Array(Math.round(total * rate));

for (let i = 0; i < samples.length; i++) samples[i] = (0.1 + 0.3 * (i / samples.length)) * Math.sin(2 * Math.PI * 330 * i / rate);

const coch = cochlea(samples, rate);
const an = analyzeAuditory({ frames, beats, chords, tempo: 120, offset: 30, duration: total, coch });

{
  assert.equal(an.key.tonic, 0); assert.equal(an.key.mode, 'major');
  const text = an.facts.join('\n');
  assert.match(text, /^旋律轮廓：.*最高音 1' 在 0:41/m, text);
  assert.match(text, /^最大跳跃：0:4\d 从 .+ 往上跳到 .+，\d+ 个半音（.+度）/m);
  assert.match(text, /^重复：「5 6 5 3」这 4 个音出现了 3 次，在 0:30、0:34、0:38（洗脑段的候选）/m);
  assert.match(text, /^出乎意料的音（.*）：0:\d\d 的 \S+（意外度 [\d.]+）之后/m);
  assert.match(text, /^紧张与解决：.*G7 最紧.*落回主和弦 C/m);
  assert.match(text, /^节奏：约 120 BPM，每小节 4 拍/m);
  assert.match(text, /^协和：旋律音落在当时和弦里的占 \d+%/m);
  assert.match(text, /^响度和亮度：最响在 0:4\d.*后半段比前半段响/m);
  assert.doesNotMatch(text, /好听|难听|抓耳|动人|优美|悦耳|刺耳|你听到|听起来/, '只给结构事实，不下评价');
  assert.ok(an.facts.every((l) => l.length <= 160), '每条一行、短句');
  const f = an.features;

  for (const k of ['version', 'span', 'notes', 'key', 'contour', 'leap', 'repetition', 'expectation', 'tension', 'rhythm', 'consonance', 'dynamics']) assert.ok(k in f, `features 有 ${k}`);

  assert.equal(f.repetition.count, 3); assert.equal(f.rhythm.tempo, 120); assert.equal(f.span.start, 30);
  assert.ok(f.expectation.peaks.every((p) => 'surprisal' in p && 'resolved' in p));
  assert.ok(JSON.stringify(f).length < 6000, 'features 不大，能放进 jsonl');
  // 几乎没唱：只说一句，不硬编轮廓
  const empty = analyzeAuditory({ frames: [], beats, chords, tempo: 120, duration: total });
  assert.match(empty.facts[0], /不到 6 个/);
  assert.ok(!empty.facts.some((l) => /^旋律轮廓|^最大跳跃|^重复/.test(l)));
  ok('听觉皮层：整段的事实行（不下评价）+ features 字段齐');
}

{
  const sec = auditorySection(an.facts, '配乐 / 音乐：电钢琴');
  assert.match(sec, /^【听觉通路（机器量出来的，不是声音本身）】\n· 旋律轮廓/);
  assert.match(sec, /\n\n【本机耳朵的描述（机器把声音翻成的文字，不是声音本身）】\n配乐 \/ 音乐：电钢琴$/);
  assert.equal(auditorySection([], ''), '');
  assert.match(IMAGE_CAPTION, /上面是音高怎么走，中间是响度，下面是和弦的紧张和放松。好不好听你自己判断。$/);
  ok('卡片末尾两节、配图说明');
}

{
  const data = plotData(an, { title: '合成测试', offset: 30, duration: total, beats, chords, frames, coch });
  assert.ok(data.cochlea.grid.length <= 600 && data.cochlea.grid[0].length === 40);
  assert.ok(data.ticks.some((t) => t.tonic && t.label === '1'));
  assert.equal(data.repeats.length, 3);
  const out = heardImagePath({ who: 'fish', dir: tmp });
  assert.match(path.basename(out), /^\d{8}-\d{6}-fish-[a-z0-9]{1,4}\.png$/);
  const t0 = Date.now();
  const r = await renderAuditoryImage(data, out);
  const buf = fs.readFileSync(out);
  assert.equal(buf.subarray(1, 4).toString('ascii'), 'PNG');
  assert.equal(buf.readUInt32BE(16), 1200, '宽 1200');
  const h = buf.readUInt32BE(20);
  assert.ok(h >= 600 && h <= 1000, `高 ${h}`);
  assert.ok(r.bytes > 15_000 && r.bytes < 1_500_000, `大小 ${r.bytes}`);
  console.log(`   图 ${r.width}×${r.height}，${Math.round(r.bytes / 1024)} KB，画了 ${Date.now() - t0} ms：${out}`);
  // 一个音都没有也能画（只有和弦和耳蜗）
  const out2 = path.join(tmp, 'empty.png');
  await renderAuditoryImage(plotData(analyzeAuditory({ frames: [], beats, chords, duration: total }), { duration: total, beats, chords }), out2);
  assert.ok(fs.statSync(out2).size > 5000);
  ok('出图：PNG、宽 1200、大小合理；没唱的段也能画');
}

{
  const file = path.join(tmp, 'heard.jsonl'), imageDir = path.join(tmp, 'imgs');
  fs.mkdirSync(imageDir);

  for (let i = 0; i < 7; i++) fs.writeFileSync(path.join(imageDir, `2026103${i}-000000-fish-x.png`), 'x');
  for (let i = 0; i < 12; i++) recordHeard({ at: `t${i}`, who: 'fish', title: `歌${i}`, facts: ['a'], image: null, features: { version: 1 } }, { file, imageDir, maxRows: 5, maxImages: 3 });

  const rows = fs.readFileSync(file, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.deepEqual(rows.map((r) => r.title), ['歌7', '歌8', '歌9', '歌10', '歌11'], '只留最后 5 行');
  assert.deepEqual(fs.readdirSync(imageDir).sort(), ['20261034-000000-fish-x.png', '20261035-000000-fish-x.png', '20261036-000000-fish-x.png'], '图片只留最新 3 张');
  assert.ok(!fs.readdirSync(tmp).some((f) => f.includes('.tmp-')), '临时文件改名掉了');
  ok('记录：heard-music.jsonl 追加、有上限、图片有上限');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
