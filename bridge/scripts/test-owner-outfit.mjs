// 老爹常服怎么挑（public/home3d/owner-outfit.js，2026-12-19）。用法：node scripts/test-owner-outfit.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { fileURLToPath } from 'node:url';
import { ownerOutfit, feelsOf, OUTFITS, OUT_ROOMS } from '../public/home3d/owner-outfit.js';
import { ownerWearOf, ownerWearRef, OWNER_WEAR } from '../src/owner-wear.js';
import { buildPrompt, buildCastPrompt, buildSanmeiPrompt } from '../src/photo.js';

const ROOT = new URL('..', import.meta.url);
const DEC = Date.UTC(2026, 11, 19, 4), APR = Date.UTC(2026, 3, 10, 4), OCT = Date.UTC(2026, 9, 10, 4), JUL = Date.UTC(2026, 6, 10, 4);
const snap = (room, season, weather) => ({ where: { owner: room ? { room } : null }, sky: { season: { key: season } }, weather });
let groups = 0;
const group = (name, fn) => { fn(); groups++; console.log('ok', name); };

group('不在家不挑', () => {
  assert.equal(ownerOutfit(snap(null, 'winter', { feelsC: 1 }), DEC), null);
  assert.equal(ownerOutfit({}, DEC), null);
});

group('屋里穿居家、岛上穿外出', () => {
  assert.equal(ownerOutfit(snap('living', 'winter', { feelsC: 1.5, rain: true }), DEC), 'winter-home');
  assert.equal(ownerOutfit(snap('owner', 'winter', { feelsC: 1.5 }), DEC), 'winter-home');
  assert.equal(ownerOutfit(snap('rooftop', 'winter', { feelsC: 1.5 }), DEC), 'winter-home');
  assert.equal(ownerOutfit(snap('beach', 'winter', { feelsC: 1.5 }), DEC), 'winter-out');

  for (const r of OUT_ROOMS) assert.match(ownerOutfit(snap(r, 'summer', { feelsC: 30 }), JUL), /-out$/);
});

group('外面按体感温度', () => {
  assert.equal(ownerOutfit(snap('pier', 'spring', { feelsC: 27 }), APR), 'summer-out');
  assert.equal(ownerOutfit(snap('pier', 'spring', { feelsC: 15 }), APR), 'spring-out');
  assert.equal(ownerOutfit(snap('pier', 'autumn', { feelsC: 15 }), OCT), 'autumn-out');
  assert.equal(ownerOutfit(snap('pier', 'autumn', { feelsC: 5 }), OCT), 'winter-out');
  assert.equal(ownerOutfit(snap('pier', 'winter', { feelsC: 12 }), DEC), 'autumn-out'); // 暖冬穿秋装
  // 下雨、大风再冷 3 度：10 度下雨 → 7 度 → 冬装
  assert.equal(ownerOutfit(snap('garden', 'autumn', { feelsC: 10, rain: true }), OCT), 'winter-out');
  assert.equal(ownerOutfit(snap('garden', 'autumn', { feelsC: 10 }), OCT), 'autumn-out');
  assert.equal(feelsOf({ tempC: 20, windLevel: 7, text: '小雨' }), 14);
  assert.equal(feelsOf({}), null);
});

group('屋里按日历，差太远才改', () => {
  assert.equal(ownerOutfit(snap('living', 'spring', { feelsC: 15 }), APR), 'spring-home');
  assert.equal(ownerOutfit(snap('living', 'spring', { feelsC: 29 }), APR), 'summer-home');
  assert.equal(ownerOutfit(snap('living', 'autumn', { feelsC: 0 }), OCT), 'winter-home');
  assert.equal(ownerOutfit(snap('living', 'summer', { feelsC: 16 }), JUL), 'autumn-home');
  assert.equal(ownerOutfit(snap('living', 'winter', { feelsC: 20 }), DEC), 'autumn-home');
  assert.equal(ownerOutfit(snap('living', 'winter', {}), DEC), 'winter-home'); // 没天气照日历
  assert.equal(ownerOutfit({ where: { owner: { room: 'living' } } }, JUL), 'summer-home'); // 没季节照月份
});

group('文件名、清单', () => {
  assert.equal(OUTFITS.length, 8);

  for (const o of OUTFITS) assert.match(`owner-${o}-front`, /^[a-z0-9-]{1,40}$/); // 控制台只给这种名字的立牌图

  const html = fs.readFileSync(new URL('public/home3d.html', ROOT), 'utf8');
  assert.match(html, /'owner-outfit\.js'/);
  const missing = OUTFITS.filter((o) => !['front', 'side', 'back'].every((v) => fs.existsSync(new URL(`public/home3d/standee/owner-${o}-${v}.png`, ROOT))));
  console.log(missing.length > 0 ? `  （还没抠好的：${missing.join('、')}——页面上接着穿原来那身）` : '  八套立牌图都在');
});

group('今天穿什么（合照、她们看到的）', () => {
  const cold = { feelsC: 1, season: { key: 'winter' } }, SAT_NOON = Date.UTC(2026, 11, 19, 4), SAT_NIGHT = Date.UTC(2026, 11, 19, 15), SUN_NOON = Date.UTC(2026, 11, 20, 4);
  assert.equal(ownerWearOf({ home: true, weather: cold, workday: true, realMs: SAT_NOON }).key, 'winter-home'); // 在家就穿居家，哪怕是上班日
  assert.equal(ownerWearOf({ out: 'work', weather: cold, realMs: SAT_NIGHT }).key, 'work');
  assert.equal(ownerWearOf({ out: 'offwork', weather: cold, realMs: SAT_NIGHT }).key, 'work'); // 下班路上还是西装
  assert.equal(ownerWearOf({ weather: cold, workday: true, realMs: SAT_NOON }).key, 'work'); // 没记，上班日上班钟点
  assert.equal(ownerWearOf({ weather: cold, workday: true, realMs: SAT_NIGHT }).key, 'winter-out'); // 夜里十一点不在家：不算上班
  assert.equal(ownerWearOf({ weather: cold, workday: false, realMs: SUN_NOON }).key, 'winter-out');
  assert.equal(ownerWearOf({ weather: { feelsC: 30, season: { key: 'summer' } }, realMs: JUL }).key, 'summer-out');
  for (const k of Object.keys(OWNER_WEAR)) {
    assert.ok(OWNER_WEAR[k].length > 4, k);
    assert.ok(fs.existsSync(ownerWearRef(fileURLToPath(new URL('共享/家', ROOT)), k)), `合照参考图在：${k}`);
  }
});

group('合照提示词按今天这身', () => {
  const wear = { key: 'summer-out', text: OWNER_WEAR['summer-out'] };
  for (const p of [buildPrompt({ who: 'fish', kind: 'together', withDad: true, dadWear: wear }), buildCastPrompt({ who: 'fish', kind: 'together', cast: ['fish', 'sanmei'], withDad: true, dadWear: wear }), buildSanmeiPrompt({ kind: 'together', cast: ['sanmei'], withDad: true, dadWear: wear })]) {
    assert.match(p, /今天穿浅蓝云朵图案T恤/);
    assert.match(p, /衣服照右边全身那身/);
    assert.match(p, /不要换成西装领带/);
    assert.doesNotMatch(p, /设定图里穿灰色西装/);
  }
  const work = buildPrompt({ who: 'fish', kind: 'together', withDad: true, dadWear: { key: 'work', text: OWNER_WEAR.work } });
  assert.match(work, /他今天穿上班那身/);
  assert.match(buildPrompt({ who: 'fish', kind: 'together', withDad: true }), /没写就穿他设定图里那身/); // 没给今天这身：跟以前一样
});

console.log(`全部通过：${groups} 组`);
