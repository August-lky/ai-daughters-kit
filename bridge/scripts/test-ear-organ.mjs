// 耳朵听周围（src/organs/ear-organ.js）。假数据、临时目录，不碰真的 共享/、不起定时器。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { THROUGH, ambientLogFile, createEar, outsideSounds, placeOf, soundsAround, soundsThen } from '../src/organs/ear-organ.js';
import { realOf } from '../src/home.js';
import { innateAmbient } from '../src/senses-appraisal.js';
import { stimFromAmbient } from '../src/senses-shadow.js';
import { createNerveShadow } from '../src/nerves.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };

const T0 = Date.parse('2026-11-10T02:00:00Z');
const MIN = 60e3;
const fair = { at: T0, rain: false, isDay: true, windLevel: 3, code: 2, precipMm: 0 };
const firstMinute = (kind, chance, want = true) => {
  for (let i = 0; i < 5000; i += 1) if (soundsThen(kind, Math.floor(T0 / MIN) + i, chance) === want) return T0 + i * MIN;

  throw new Error(`${kind} never`);
};

{
  assert.equal(placeOf('shore'), 'shore');
  assert.equal(placeOf('garden'), 'open');
  assert.equal(placeOf('fishroom'), 'under');
  assert.equal(placeOf('sisterRoom'), 'indoor');
  const out = soundsAround({ room: 'shore', weather: fair, now: T0 });
  const inside = soundsAround({ room: 'sisterRoom', weather: fair, now: T0 });
  assert.ok(out.海浪 > inside.海浪 * 3, '礁石滩比屋里响得多');
  assert.ok(inside.海浪 >= 0.3, '屋里也隐约听得见');
  ok('在哪听差很多');
}

{
  const calm = outsideSounds({ weather: { ...fair, windLevel: 1 }, tide: { level: -0.9 }, now: T0 }).海浪;
  const rough = outsideSounds({ weather: { ...fair, windLevel: 6 }, tide: { level: 0.9 }, now: T0 }).海浪;
  assert.ok(rough > calm + 4, '风大潮满更响');
  const stale = outsideSounds({ weather: { ...fair, rain: true, at: T0 - 4 * 3600e3 }, now: T0 });
  assert.ok(stale.海浪 > 0, '天气读不到海还在');
  assert.equal(stale.雨, undefined, '天气旧了不编雨');
  ok('海浪：跟风和潮走，一直在');
}

{
  const rainy = { ...fair, rain: true, precipMm: 4, code: 61 };
  assert.equal(outsideSounds({ weather: fair, now: T0 }).雨, 0, '不下雨没有雨声');
  assert.equal(outsideSounds({ weather: rainy, now: T0 }).雨, 5);
  assert.deepEqual(Object.keys(soundsAround({ room: 'fishroom', weather: rainy, now: T0 })).includes('雨'), false, '看鱼间听不见雨');
  const tNow = firstMinute('雷', 0.3);
  assert.equal(outsideSounds({ weather: { ...rainy, code: 95 }, now: tNow }).雷, 9, '雷阵雨才有雷');
  assert.equal(outsideSounds({ weather: rainy, now: tNow }).雷, 0, '普通下雨没有雷');
  ok('雨和雷：跟真实天气走');
}

{
  const stormy = { ...fair, rain: true };
  let heard = 0;

  for (let i = 0; i < 288; i += 1) if (outsideSounds({ weather: { ...fair, at: T0 + i * 5 * MIN }, now: T0 + i * 5 * MIN }).海鸥 > 0) heard += 1;

  assert.ok(heard > 40 && heard < 140, `海鸥一阵一阵：${heard}/288`);
  assert.equal(outsideSounds({ weather: stormy, now: T0 }).海鸥, 0, '下雨不叫');
  assert.equal(outsideSounds({ weather: { ...fair, isDay: false }, now: T0 }).海鸥, 0, '夜里不叫');
  assert.equal(outsideSounds({ weather: { ...fair, rain: true }, fed: true, now: T0 }).海鸥, 6, '刚喂过一直叫');
  ok('海鸥：白天一阵一阵，喂了就来');
}

{
  const count = (chance) => { let n = 0;

 for (let i = 0; i < 14_400; i += 1) if (soundsThen('汽笛', Math.floor(T0 / MIN) + i, chance)) n += 1;

 return n / 10; };

  assert.ok(count(1 / 360) >= 2 && count(1 / 360) <= 7, '平均一天四回左右');
  assert.equal(soundsThen('汽笛', 12_345, 0.5), soundsThen('汽笛', 12_345, 0.5), '同一分钟结果一样');
  const fogT = firstMinute('汽笛', 1 / 20);
  assert.equal(outsideSounds({ weather: { ...fair, code: 45 }, now: fogT }).汽笛, 5, '起雾拉得勤');
  assert.ok(THROUGH.indoor.汽笛 < THROUGH.open.汽笛);
  ok('汽笛：固定可查，起雾更勤');
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ear-organ-'));
  const room = { v: 'garden' };
  let asleep = false;
  let t = T0;
  const ear = createEar({ root, who: 'fish', isAsleep: () => asleep, now: () => t, readers: { where: () => ({ room: room.v }), weather: () => ({ ...fair, at: t, isDay: false }), tide: () => ({ level: 0 }), outdoorLog: () => [], real: (x) => x, events: () => [] } });
  const first = ear.tick();
  assert.ok(first.onset.includes('海浪'), '第一拍听到海浪');
  assert.equal(first.place, 'open');

  const f0 = first.sounds.find((s) => s.sound === '海浪').felt;
  let last = first;

  for (let i = 1; i <= 15; i += 1) { t += MIN; last = ear.tick() || last; }

  assert.ok(last.sounds.find((s) => s.sound === '海浪').felt < f0, '听久了淡');
  const lines = fs.readFileSync(ambientLogFile(root, 'fish'), 'utf8').trim().split('\n').length;
  assert.ok(lines <= 3, `没变化只有心跳：${lines} 行`);

  t += MIN;
  asleep = true;
  const sleeping = ear.tick();
  assert.equal(sleeping.asleep, true);
  assert.ok(sleeping.sounds.find((s) => s.sound === '海浪').felt <= f0 * 0.3 + 0.1, '睡着听得轻');
  assert.deepEqual(Object.keys(sleeping).sort(), ['asleep', 'at', 'gone', 'onset', 'place', 'room', 'sounds', 'v', 'who'], '只记这些事实');
  fs.rmSync(root, { recursive: true, force: true });
  ok('记账：变了才写，听久了淡，睡着听得轻');
}

{
  assert.deepEqual(innateAmbient({ felt: 1.5 }), {}, '不够响不算（2026-11-20 门槛 5→2）');
  assert.ok(innateAmbient({ felt: 3 }).arouse > 0, '下雨（约 3）新响起来算一次');
  assert.equal(innateAmbient({ felt: 9 }).arouse, 0.18);
  const stim = stimFromAmbient({ at: T0, sounds: [{ sound: '雷', felt: 9 }, { sound: '海浪', felt: 3 }], onset: ['雷'] });
  assert.equal(stim.src, 'ambient');
  assert.equal(stim.what, '雷');
  assert.equal(stimFromAmbient({ at: T0, sounds: [{ sound: '海浪', felt: 3 }], onset: ['海浪'] }), null, '平常的海浪不算刺激');
  ok('进五感影子：只认够响的新声');
}

{
  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  const sister = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  const feed = fs.readFileSync(path.join(ROOT, 'src', 'hormone-feed.js'), 'utf8');
  assert.ok(bridge.includes("startEarShadow({ who: 'fish'") && sister.includes("startEarShadow({ who: 'sister'"), '两边进程都起');
  assert.ok(feed.includes('`环境-'), '神经图取新行');
  assert.equal(typeof createNerveShadow, 'function');
  ok('姐妹俩都接上');
}

{
  assert.equal(placeOf('grove'), 'woods');
  const singing = firstMinute('鸟叫', 0.55);
  const t3 = Math.floor(singing / MIN / 3) * 3 * MIN;
  let tSing = t3;

  while (!soundsThen('鸟叫', Math.floor(tSing / MIN / 3), 0.55)) tSing += 3 * MIN;

  const w = { ...fair, at: tSing };
  assert.equal(outsideSounds({ weather: w, now: tSing }).鸟叫, 5, '白天有鸟叫');
  assert.equal(outsideSounds({ weather: { ...w, isDay: false }, now: tSing }).鸟叫, 0, '夜里不叫');
  assert.equal(outsideSounds({ weather: { ...w, rain: true }, now: tSing }).鸟叫, 0, '下雨不叫');
  assert.ok(soundsAround({ room: 'grove', weather: w, now: tSing }).鸟叫 > soundsAround({ room: 'sisterRoom', weather: w, now: tSing }).鸟叫 * 4, '林子里比屋里响');
  ok('鸟叫：白天、晴，林子里最响');
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'ear-fed-'));
  fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
  fs.writeFileSync(path.join(root, '共享', '家', '户外日志.jsonl'), `${JSON.stringify({ at: realOf(T0) - 5 * MIN, who: 'fish', kind: 'gulls' })}\n`);
  const ear = createEar({ root, who: 'fish', now: () => T0, readers: { where: () => ({ room: 'pier' }), weather: () => ({ ...fair, at: T0, isDay: false }), tide: () => ({ level: 0 }) } });
  assert.ok(ear.tick().sounds.some((s) => s.sound === '海鸥'), '户外日志是真实时间，刚喂过听得到');
  fs.rmSync(root, { recursive: true, force: true });
  ok('刚喂过海鸥：按真实时间认');
}

console.log(`\n耳朵听周围：${passed} 项通过`);
