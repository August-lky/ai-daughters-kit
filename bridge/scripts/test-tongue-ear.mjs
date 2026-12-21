// 舌头 + 耳朵听 QQ 语音的语气（2026-11-05，都在影子期）。
// 舌头：糖醋排骨酸甜、牛奶让火鸡面的辣降下来、生葱姜蒜下锅变甜、凉了的菜甜味发钝、kitchen 的 cook / eat / tea / heat 自动尝并记下来、
//       认不得的东西只联网查一次（搜索是假的，注入的）、个人口味只记不判。全部写进临时目录，不碰活的 共享/。
// 耳朵：合成的说话样 / 叹气样 / 笑声样数据喂 analyzeVoice；加 --real 再拿 audio/tts 里一段真人声编成 QQ 的 SILK，
//       整条走 hearQqRecord（本机 SenseVoice + pyin，CPU），看她看到的那句没变、旁边记下了音轨分析。不联网、不碰 QQ、不碰 Edge。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import * as T from '../src/tongue.js';
import { analyzeVoice, countSyllables, readVoiceLog, recordVoice } from '../src/voice-tone.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const REAL = process.argv.includes('--real');
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'tongue-ear-'));
let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };
const noMood = async () => ({ v: 72, top: '开心' });

// ── 舌头：混搭 ──
{
  const r = T.tasteDish(null, '糖醋排骨').taste;
  assert.ok(r.taste.sweet >= 4 && r.taste.sour >= 3, `糖醋排骨要酸甜：${JSON.stringify(r.taste)}`);
  assert.ok(r.notes.some((n) => n.includes('酸和甜')), '要说出酸甜相抵');
  ok(`糖醋排骨酸甜：甜 ${r.taste.sweet} 酸 ${r.taste.sour}｜${r.sentence}`);
}
{
  const plain = T.tasteDish(null, '火鸡面').taste;
  const milk = T.tasteDish(null, '牛奶火鸡面').taste;
  assert.ok(plain.taste.spicy >= 8, `火鸡面要很辣：${plain.taste.spicy}`);
  assert.ok(milk.taste.spicy <= plain.taste.spicy - 3, `加牛奶辣度要明显降：${plain.taste.spicy} → ${milk.taste.spicy}`);
  assert.ok(milk.milkCut && milk.notes[0].includes('奶把辣'), '要记下奶压辣');
  assert.ok(milk.aroma.notes.奶 > 0, '要有奶香');
  ok(`牛奶火鸡面辣度降低：${plain.taste.spicy} → ${milk.taste.spicy}`);
}
{
  const raw = T.tasteDish(null, '', { uses: [{ name: '大蒜', qty: 20 }, { name: '黄瓜', qty: 200 }], how: '凉拌' }).taste;
  const cooked = T.tasteDish(null, '', { uses: [{ name: '大蒜', qty: 20 }, { name: '黄瓜', qty: 200 }], how: '炒' }).taste;
  assert.ok(cooked.taste.spicy < raw.taste.spicy && cooked.taste.sweet > raw.taste.sweet, '蒜下锅冲劲退、变甜');
  assert.ok(cooked.aroma.notes.焦香 > 0 && !raw.aroma.notes.焦香, '炒出焦香，凉拌没有');
  ok('生蒜下锅：辣退、变甜、有焦香');
}
{
  const hot = T.tasteDish(null, '', { uses: [{ name: '红薯', qty: 200 }], tempC: 60 }).taste;
  const cold = T.tasteDish(null, '', { uses: [{ name: '红薯', qty: 200 }], tempC: 5 }).taste;
  assert.ok(cold.taste.sweet < hot.taste.sweet && cold.aroma.total < hot.aroma.total, '凉了甜味发钝、香气出不来');
  assert.equal(cold.tempWord, '冰的');
  ok(`温度：红薯 60 度甜 ${hot.taste.sweet}，5 度甜 ${cold.taste.sweet}`);
}
{
  const salt = T.tasteDish(null, '', { uses: [{ name: '五花肉', qty: 300 }, { name: '盐', qty: 3, unit: '克' }] }).taste;
  assert.ok(salt.taste.salty > 1.5 && salt.taste.salty < 6, `3 克盐进一盘肉是咸得正好，不是盐那么咸：${salt.taste.salty}`);
  ok(`浓度换算：3 克盐 + 300 克五花肉，咸 ${salt.taste.salty}`);
}
{
  const tea = T.tasteDish(null, '红茶', { how: '泡', drink: true }).taste;
  const after = T.afterTaste(tea, T.tasteDish(null, '柠檬蛋糕').taste);
  assert.ok(after.taste.bitter > tea.taste.bitter, '吃过甜点再喝茶，苦更显');
  const milkTea = T.tasteDish(null, '奶茶').taste;
  assert.ok(milkTea.taste.astringent < tea.taste.astringent, '奶让茶不那么涩');
  ok('茶：吃过甜点苦更显；加奶涩味退');
}
{
  const scone = T.tasteDish(null, '司康配凝脂奶油和果酱');
  assert.deepEqual(T.namesInside('司康配凝脂奶油和果酱'), ['司康', '凝脂奶油', '果酱']);
  assert.ok(scone.taste.taste.sweet >= 4 && scone.unknown.includes('司康配凝脂奶油和果酱'), `合起来的名字按认得的几样算：${scone.taste.sentence}`);
  const noodles = T.tasteDish(null, '牛奶火鸡面', { how: '牛奶火鸡面' }).taste;
  assert.ok(noodles.tempC >= 70, `没人记下做法，按菜谱的做法算温度：${noodles.tempC}`);
  ok(`合起来的名字：司康配凝脂奶油和果酱｜${scone.taste.sentence}`);
}
{
  const p = T.profileFromText('这道菜酸酸甜甜，不辣，微咸，外酥里嫩，有浓浓的奶香');
  assert.ok(p.t.sour && p.t.sweet && p.t.salty && !p.t.spicy, `网上的话抽数值：${JSON.stringify(p.t)}`);
  assert.ok(p.t.salty < p.t.sour, '「微咸」比「酸酸」低');
  assert.ok(p.a.奶 && p.x.酥 && p.x.嫩, '香和口感也抽到');
  ok('网上的话 → 数值：否定、微、浓都认');
}

// ── 舌头：跟着厨房走（临时目录） ──
{
  const root = path.join(tmp, 'home');
  fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
  let searches = 0;
  const search = async (q) => { searches++; return { results: [{ title: `${q}`, snippet: '口感软糯，甜甜的，带一点桂花香气，花香明显' }] }; };
  const t0 = Date.UTC(2026, 10, 5, 4, 0);
  const cook = await T.tasteKitchen(root, 'fish', { action: 'cook', dish: '糖醋排骨', uses: [{ name: '排骨', qty: 500, unit: '克' }, { name: '白糖', qty: 40, unit: '克' }, { name: '醋', qty: 40, unit: '毫升' }, { name: '酱油', qty: 15, unit: '毫升' }], how: '先炸再糖醋汁收汁' }, '你走到灶台边……', { now: t0, mood: noMood, search });
  assert.equal(cook.kind, 'cook-taste');
  assert.ok(cook.taste.sour >= 3 && cook.tempC >= 70);
  const eat = await T.tasteKitchen(root, 'fish', { action: 'eat', name: '糖醋排骨' }, '你在厨房的长桌边坐下来……', { now: t0 + 60 * 60e3, mood: noMood, search });
  assert.equal(eat.kind, 'eat');
  assert.ok(eat.tempC < cook.tempC - 20, `放了一小时凉了：${eat.tempC}`);
  await T.tasteKitchen(root, 'fish', { action: 'heat', name: '糖醋排骨' }, '', { now: t0 + 61 * 60e3 });
  const eat2 = await T.tasteKitchen(root, 'fish', { action: 'eat', name: '糖醋排骨' }, '你坐下来……', { now: t0 + 62 * 60e3, mood: noMood, search });
  assert.ok(eat2.tempC > eat.tempC + 20, `热过又热乎了：${eat2.tempC}`);
  const none = await T.tasteKitchen(root, 'fish', { action: 'eat', name: '火龙果' }, '长桌上没有「火龙果」，厨房里也没找到。', { now: t0, mood: noMood, search });
  assert.equal(none, null, '没吃成就不尝');
  assert.equal(await T.tasteKitchen(root, 'owner', { action: 'eat', name: '糖醋排骨' }, '你坐下来', { now: t0 }), null, '老大不长舌头');
  // 2026-12-11 姐姐信里：drink 喝茶喝汤也要尝到味道；白水不说（另一个目录，不搅下面的计数）
  const droot = path.join(tmp, 'home-drink');
  fs.mkdirSync(path.join(droot, '共享', '家'), { recursive: true });
  const sip = await T.tasteKitchen(droot, 'sister', { action: 'drink', name: '祁门红茶' }, '喝了一杯祁门红茶。', { now: t0, mood: noMood, search });
  assert.equal(sip.kind, 'drink');
  assert.match(T.tastedLine(sip), /^\s*嘴里尝到：.*涩/, '喝茶尝得出涩');
  assert.equal(await T.tasteKitchen(droot, 'sister', { action: 'drink', name: '温水' }, '从直饮水机接了一杯温水，喝了。', { now: t0, mood: noMood, search }), null, '白水不说味道');
  assert.equal(await T.tasteKitchen(droot, 'sister', { action: 'drink' }, '从直饮水机接了一杯温水，喝了。', { now: t0, mood: noMood, search }), null, '不写就是温水');
  await T.tasteKitchen(droot, 'fish', { action: 'cook', dish: '姜茶', uses: [{ name: '姜', qty: 10, unit: '克' }, { name: '红糖', qty: 15, unit: '克' }], how: '姜切片煮' }, '你走到灶台边……', { now: t0, mood: noMood, search });
  const ginger = await T.tasteKitchen(droot, 'sister', { action: 'drink', name: '姜茶' }, '喝了一杯姜茶。', { now: t0 + 5 * 60e3, mood: noMood, search });
  assert.ok(ginger.taste.spicy > 0 || ginger.taste.sweet > 0, '做过的姜茶按用料尝（辣、甜）');

  const tea = await T.tasteKitchen(root, 'sister', { action: 'tea', tea: '伯爵茶', treats: ['下层：黄瓜三明治', '上层：桂花糕'] }, '你在圆客厅……', { now: t0, mood: noMood, search });
  assert.equal(tea.sips.length, 4, '茶、两样点心、吃过点心再喝一口茶');
  assert.ok(tea.unknown.includes('桂花糕'), '认不得的排队查');
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(searches, 1, '查了一次');
  await T.tasteKitchen(root, 'sister', { action: 'eat', name: '桂花糕' }, '你坐下来……', { now: t0 + 5 * 60e3, mood: noMood, search });
  await new Promise((r) => setTimeout(r, 50));
  assert.equal(searches, 1, '同一样东西只查一次');
  const again = T.resolveFood(root, '桂花糕');
  assert.equal(again.source, 'web', '下次用查到的');
  assert.ok(again.prof.a.花 && again.prof.x.糯, '查到的花香、软糯进了档案');

  const rows = T.readTastings(root, 'fish');
  assert.equal(rows.length, 3);
  assert.ok(rows.every((r) => r.shadow === false /* 11-21 接上 */ && r.sentence && r.mood?.v === 72));
  const pal = T.readPalate(root, 'fish');
  assert.equal(pal.foods.糖醋排骨.times, 3);
  assert.ok(pal.dims.sweet.times === 3 && !('like' in pal.foods.糖醋排骨), '只记次数、心情、吃到的味，不写喜恶');
  const organ = T.tongueOrgan(root, 'sister');
  assert.ok(organ.ok && organ.recent[0].what === '桂花糕' && organ.looked === 1);
  assert.ok(!fs.existsSync(path.join(root, '共享', '家', '厨房.json')), '舌头不写厨房');
  ok(`厨房 cook / eat / heat / tea 自动尝：做好 ${cook.tempC} 度，一小时后 ${eat.tempC} 度，热过 ${eat2.tempC} 度；桂花糕只查了一次`);
}

// ── 耳朵：合成数据 ──
const SR = 16000;
function voice({ secs = 3, f0 = (t) => 220, amp = (t) => 0.3, voiced = () => true, noise = () => 0 } = {}) {
  const n = Math.round(secs * SR), s = new Float32Array(n);
  let ph = 0;

  for (let i = 0; i < n; i++) {
    const t = i / SR;
    ph += (2 * Math.PI * f0(t)) / SR;
    const tone = voiced(t) ? Math.sin(ph) + 0.5 * Math.sin(2 * ph) + 0.25 * Math.sin(3 * ph) : 0;
    s[i] = amp(t) * (tone / 1.75) + noise(t) * (Math.random() * 2 - 1);
  }

  return s;
}
function pitchOf(secs, f, on = () => true) {
  const hop = 0.02, midi = [], loud = [];

  for (let t = 0; t < secs; t += hop) { const v = on(t); midi.push(v ? 69 + 12 * Math.log2(f(t) / 440) : null); loud.push(1); }

  return { hop, midi, loud };
}
{
  assert.equal(countSyllables('你好呀，今天吃了 pizza'), 8);
  // 一句话：两段之间停 0.5 秒，句尾往上扬
  const on = (t) => t < 1.2 || (t > 1.7 && t < 3);
  const f = (t) => (t > 2.6 ? 220 * 2 ** ((t - 2.6) * 10 / 12) : 220 + 30 * Math.sin(t * 5));
  const s = voice({ secs: 3.2, f0: f, amp: (t) => (on(t) ? 0.3 : 0), voiced: on });
  const r = analyzeVoice({ samples: s, rate: SR, pitch: pitchOf(3.2, f, on), text: '今天下午我们一起去喝茶好不好呀', events: [] });
  assert.equal(r.features.pauses.count, 1);
  assert.equal(r.features.pitch.ending, 'up');
  assert.ok(r.features.rate.perSec > 5, `语速：${r.features.rate.perSec}`);
  assert.ok(r.facts[0].includes('停了 1 次') && r.facts.some((x) => x.includes('句尾往上扬')));
  ok(`说话样：${r.facts.join('；')}｜${r.color}`);
}
{
  // 叹气：先说 1 秒，再一段 0.8 秒没音高、越来越轻的出气声
  const on = (t) => t < 1;
  const s = voice({ secs: 2, amp: (t) => (on(t) ? 0.3 : 0), voiced: on, noise: (t) => (t >= 1.05 && t < 1.85 ? 0.2 * (1.85 - t) : 0) });
  const r = analyzeVoice({ samples: s, rate: SR, pitch: pitchOf(2, () => 200, on), text: '唉', events: [] });
  assert.ok(r.features.sighs.length === 1, `叹气：${JSON.stringify(r.features.sighs)}`);
  assert.ok(r.color.includes('叹了口气'));
  ok(`叹气样：${r.facts.at(-1)}`);
}
{
  // 笑：一串 0.1 秒的短促声，间隔 0.08 秒；SenseVoice 说听到笑声
  const on = (t) => t % 0.18 < 0.1 && t < 1.5;
  const s = voice({ secs: 1.8, f0: () => 300, amp: (t) => (on(t) ? 0.4 : 0), voiced: on });
  const r = analyzeVoice({ samples: s, rate: SR, pitch: pitchOf(1.8, () => 300, on), text: '', events: ['笑声'] });
  assert.ok(r.features.laughLike && r.features.events.laugh && r.color.includes('带着笑'));
  ok(`笑声样：${r.color}`);
}
{
  const root = path.join(tmp, 'ear');
  recordVoice(root, 'sister', { key: 'C:/qq/Ptt/abc123456789.amr', line: '[语音 3秒：「你好」]', seconds: 3, tone: { facts: ['a'], color: 'b', features: {} } });
  const row = readVoiceLog(root, 'sister')[0];
  assert.equal(row.line, '[语音 3秒：「你好」]');
  assert.ok(!JSON.stringify(row).includes('abc123456789'), '只存指纹，不存文件名');
  ok('语音影子记录：跟她看到的那句并排存，只存指纹');
}

// ── 2026-11-08 语气转正：她看到的那句接上「声音听着：……」──
{
  const { recordLine } = await import('../src/ear.js');
  const { toneSentence } = await import('../src/voice-tone.js');
  const feat = { seconds: 5, rate: { word: '偏快' }, pauses: { count: 0, longest: 0 }, pitch: { trend: -3, ending: 'down', liveliness: 3.2 }, loud: { secondHalfLouder: -0.4 }, tremble: 0.1, sighs: [], color: '听着有点激动（机器量的，不一定准）' };
  assert.equal(toneSentence(feat), '说得偏快，越说越低，句尾往下沉，后面声音轻下去，有点激动');
  assert.equal(toneSentence({ ...feat, seconds: 2 }), '说得偏快，越说越低，句尾往下沉，有点激动', '短语音句尾收音不算');
  assert.equal(toneSentence({ seconds: 2, rate: { word: '正常' }, pauses: { count: 0, longest: 0 }, pitch: null, loud: {}, sighs: [], color: '听着平常说话的样子（机器量的，不一定准）' }), '平常说话的样子');
  assert.equal(toneSentence({ ...feat, sighs: [1, 2, 3].map((at) => ({ at, dur: 0.6 })), color: '听着叹了口气，有点激动（机器量的，不一定准）' }).includes('叹'), false, '叹气一大串多半是杂音，不说');
  assert.equal(toneSentence(null), '');
  const said = { speech: { text: '你好呀', events: [] }, music: null, tone: { features: feat } };
  assert.equal(recordLine(said, 5), '[语音 5秒：「你好呀」；声音听着：说得偏快，越说越低，句尾往下沉，后面声音轻下去，有点激动]');
  assert.equal(recordLine({ ...said, music: { isMusic: true, description: 'C 大调' } }, 5), '[语音 5秒：「你好呀」（听着是音乐：C 大调）]', '音乐不接语气');
  assert.equal(recordLine({ ...said, hum: '听起来在哼：三个音' }, 5), '[语音 5秒：「你好呀」；听起来在哼：三个音]', '在哼不接语气');
  assert.equal(recordLine({ speech: { text: '', events: [] }, music: null, tone: { features: feat } }, 5), '[语音 5秒：没听出说了什么]', '没听出字不接语气');
  ok('语气转正：说话接「声音听着」，音乐、哼唱、没听出字都不接');
}

// ── 真的一条 QQ 语音（SILK）──
if (REAL) {
  const { encode } = await import('silk-wasm');
  const { hearQqRecord, earAvailable } = await import('../src/ear.js');
  assert.ok(earAvailable(), '本机耳朵要在');
  const FF = path.join(os.homedir(), 'AppData', 'Local', 'Microsoft', 'WinGet', 'Packages', 'Gyan.FFmpeg_Microsoft.Winget.Source_8wekyb3d8bbwe', 'ffmpeg-9.0.2-full_build', 'bin', 'ffmpeg.exe');
  const src = process.argv.find((a) => a.endsWith('.wav')) || path.join(ROOT, 'audio', 'tts', '1ad554c9bcc95fb9.wav');
  const w24 = path.join(tmp, 'v24.wav');
  execFileSync(fs.existsSync(FF) ? FF : 'ffmpeg', ['-v', 'error', '-y', '-i', src, '-ac', '1', '-ar', '24000', '-c:a', 'pcm_s16le', w24]);
  const silk = await encode(fs.readFileSync(w24), 24000);
  const silkFile = path.join(tmp, 'qq-voice.silk');
  fs.writeFileSync(silkFile, Buffer.from(silk.data));
  const root = path.join(tmp, 'real');
  const t = Date.now();
  const line = await hearQqRecord({ file: 'qq-voice.silk', url: silkFile }, { who: 'fish', root, timeoutMs: 120000 });
  const row = readVoiceLog(root, 'fish')[0];
  assert.ok(row && row.line === line && row.features, `记下来了：${JSON.stringify(row)?.slice(0, 200)}`);
  console.log(`   她看到的：${line}`);
  console.log(`   耳朵记下的：${row.facts.join('；')}｜${row.color}`);
  fs.writeFileSync(path.join(tmp, 'real-row.json'), JSON.stringify(row, null, 1));
  ok(`真 SILK 语音过耳朵（${Math.round((Date.now() - t) / 1000)} 秒），记录在 ${path.join(tmp, 'real-row.json')}`);
}

console.log(`\n全部通过：${passed} 项${REAL ? '' : '（加 --real 再跑一条真 SILK 语音）'}`);
