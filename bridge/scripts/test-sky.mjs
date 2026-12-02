// 灯塔的家的天上（src/sky.js）：月相、月出月落、亮星和星座、行星、银河、流星雨、云、叫醒那一句
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { skyAt, skyLine, skyLook, STARS, weatherOf } from '../src/sky.js';
import { weatherState } from '../src/weather.mjs';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const bj = (s) => Date.parse(`${s}+08:00`);
const utc = (s) => Date.parse(`${s}Z`);
const clear = { code: 0, rain: false, isDay: true };

// ── 月相：对着真实的朔望时刻（2026 年）核对 ──
const fulls = ['2026-01-03T10:03:00', '2026-03-03T11:38:00', '2026-08-28T04:18:00'];
const news = ['2026-01-18T19:52:00', '2026-02-17T12:01:00'];

for (const f of fulls) {
  const t = utc(f), m = skyAt(t, clear).moon;
  assert.ok(m.illum > 0.95, `${f} 满月被照亮 ${m.illum}`);
  assert.equal(m.phaseName, '满月');
  assert.ok(Math.abs(m.fullAt - t) < 0.5 * 86_400e3, `${f} 满月时刻偏了 ${(m.fullAt - t) / 3600e3} 小时`);
  assert.ok(m.ageDays > 13.5 && m.ageDays < 16, `满月月龄 ${m.ageDays}`);
}

for (const n of news) {
  const t = utc(n), m = skyAt(t, clear).moon;
  assert.ok(m.illum < 0.05, `${n} 新月被照亮 ${m.illum}`);
  assert.equal(m.phaseName, '新月');
  assert.ok(Math.abs(m.newAt - t) < 0.5 * 86_400e3, `${n} 新月时刻偏了`);
  assert.ok(m.ageDays < 1 || m.ageDays > 28.5, `新月月龄 ${m.ageDays}`);
}

const q = skyAt(utc('2026-01-26T04:47:00'), clear).moon; // 上弦
assert.ok(q.illum > 0.4 && q.illum < 0.6 && q.phaseName === '上弦月', `上弦 ${q.illum} ${q.phaseName}`);
assert.match(skyAt(utc('2026-01-02T10:00:00'), clear).moon.nearText, /满月/, '满月前一天要说快满月了');
ok('月相：满月新月上弦的时刻和被照亮比例对得上');

// ── 太阳、恒星坐标自检：夏至 / 冬至正午高度、北极星高度 ──
const maxSunAlt = (day) => { let best = -90;

 for (let h = 11; h <= 12.7; h += 0.05) best = Math.max(best, skyAt(bj(`${day}T00:00:00`) + h * 3600e3, clear).sun.alt);

 return best; };

assert.ok(Math.abs(maxSunAlt('2026-06-21') - (90 - 30.85 + 23.44)) < 0.7, `夏至正午太阳 ${maxSunAlt('2026-06-21')}`);
assert.ok(Math.abs(maxSunAlt('2026-12-22') - (90 - 30.85 - 23.44)) < 0.7, `冬至正午太阳 ${maxSunAlt('2026-12-22')}`);
const pol = skyAt(bj('2026-01-15T21:00:00'), clear).stars.find((s) => s.name === '北极星');
assert.ok(pol && pol.alt > 30 && pol.alt < 32.5 && (pol.az < 5 || pol.az > 355), `北极星 ${JSON.stringify(pol)}`);
ok('太阳正午高度、北极星高度跟纬度对得上');

// ── 冬夜 / 夏夜 ──
const winter = skyAt(bj('2026-01-15T21:00:00'), clear);
assert.ok(winter.constellations.some((c) => c.name === '猎户座'), '冬夜猎户座在天上');
const betel = winter.stars.find((s) => s.name === '参宿四');
assert.ok(betel && betel.alt > 20, `参宿四高度 ${betel?.alt}`);
assert.equal(winter.visible, true);
const summer = skyAt(bj('2026-07-15T21:00:00'), clear);
const vega = summer.stars.find((s) => s.name === '织女星');
assert.ok(vega && vega.alt > 45, `织女星高度 ${vega?.alt}`);
const sco = summer.constellations.find((c) => c.name === '天蝎座');
assert.ok(sco && sco.dir.includes('南') && sco.alt < 45 && sco.alt > 10, `天蝎座 ${JSON.stringify(sco)}`);
assert.ok(summer.constellations.some((c) => c.name === '夏季大三角'));
assert.ok(summer.stars.every((s) => s.alt >= 10), '星星都在 10° 以上');
assert.ok(summer.stars.length >= 6 && STARS.length >= 40);
ok('冬夜猎户座、夏夜织女星和天蝎座都在该在的地方');

// ── 白天看不见星星 ──
const noon = skyAt(bj('2026-01-15T12:00:00'), clear);
assert.equal(noon.visible, false);
assert.equal(noon.stars.length, 0);
assert.equal(noon.constellations.length, 0);
assert.equal(noon.milkyWay, null);
assert.ok(noon.sun.alt > 20);
const dusk = skyAt(bj('2026-01-15T17:45:00'), clear); // 日落后一阵：天还没黑透，只剩最亮的
assert.ok(dusk.sun.alt < -2, `傍晚太阳 ${dusk.sun.alt}`);
assert.ok(dusk.stars.every((s) => s.mag <= 0.7), '黄昏只看得见最亮的星');
ok('白天没有星星，黄昏只剩最亮的');

// ── 月出月落：一个月里每天都核对；升落时月亮高度正好在地平线上 ──
let riseFirst = 0, setFirst = 0, noRise = 0, noSet = 0;

for (let i = 0; i < 31; i++) {
  const t = bj('2026-03-01T12:00:00') + i * 86_400e3;
  const m = skyAt(t, clear).moon;
  const day0 = Math.floor((t + 8 * 3600e3) / 86_400e3) * 86_400e3 - 8 * 3600e3;

  if (m.rise === null) noRise++;
  else {
    assert.ok(m.rise >= day0 && m.rise < day0 + 86_400e3, '月出在今天（北京时间）里');
    assert.match(m.riseHm, /^\d\d:\d\d$/);
    assert.ok(Math.abs(skyAt(m.rise, clear).moon.alt - -0.83) < 0.3, `月出时高度 ${skyAt(m.rise, clear).moon.alt}`);
    assert.ok(skyAt(m.rise + 1800e3, clear).moon.alt > skyAt(m.rise - 1800e3, clear).moon.alt, '月出后在升高');
  }

  if (m.set === null) noSet++;
  else {
    assert.ok(m.set >= day0 && m.set < day0 + 86_400e3, '月落在今天里');
    assert.ok(Math.abs(skyAt(m.set, clear).moon.alt - -0.83) < 0.3, '月落时高度在地平线');
    assert.ok(skyAt(m.set + 1800e3, clear).moon.alt < skyAt(m.set - 1800e3, clear).moon.alt, '月落后在降低');
  }

  if (m.rise !== null && m.set !== null) { if (m.rise < m.set) riseFirst++; else setFirst++; }

  // 有月出的那天，从月出到"下一次月落"之间月亮一直在天上
  if (m.nextSet) assert.ok(m.nextSet > t && m.nextSet - t < 26 * 3600e3);
}

assert.ok(riseFirst > 3 && setFirst > 3, `先升后落 ${riseFirst} 天、先落后升 ${setFirst} 天，两种都该有`);
assert.ok(noRise + noSet >= 1, '一个月里总有一天没有月出或没有月落');
ok(`月出月落：先升后落 ${riseFirst} 天、先落后升 ${setFirst} 天、缺月出 ${noRise} 天、缺月落 ${noSet} 天，升落时高度对`);

// ── 行星：对着真实的冲日 / 合日核对 ──
const pl = (iso, name) => skyAt(utc(iso), clear).planets.find((p) => p.name === name);
assert.ok(pl('2026-01-10T00:00:00', '木星').elong >= 170, '木星 2026-01-10 冲日');
assert.ok(pl('2026-10-04T00:00:00', '土星').elong >= 168, '土星 2026-10-04 冲日');
assert.ok(pl('2026-01-09T00:00:00', '火星').elong <= 6, '火星 2026-01 合日');
assert.ok(pl('2026-10-24T00:00:00', '金星').elong <= 12, '金星 2026-10 下合');
assert.equal(pl('2026-11-05T00:00:00', '金星').kind, 'morning', '下合过了，是晨星');
assert.equal(pl('2026-10-10T00:00:00', '金星').kind, 'evening', '下合之前，是昏星');
assert.ok(pl('2026-08-15T12:00:00', '金星').elong > 40 && pl('2026-08-15T12:00:00', '金星').kind === 'evening', '金星 8 月是昏星，离太阳最远');
const jup = skyAt(bj('2026-01-15T21:00:00'), clear).planets.find((p) => p.name === '木星');
assert.ok(jup.visible && jup.alt > 30 && jup.mag < -2, `木星冲日后几天，夜里应该又高又亮 ${JSON.stringify(jup)}`);
ok('行星：木星土星冲日、火星合日、金星晨昏星都对');

// ── 云：阴天看不见，但月亮在哪还是有数 ──
const night = bj('2026-01-05T22:00:00');
const sunny = skyAt(night, clear), cloudy = skyAt(night, { code: 3, rain: false, isDay: false });
assert.equal(cloudy.visible, false);
assert.equal(cloudy.blocked, true);
assert.equal(typeof cloudy.moon.alt, 'number');
assert.equal(cloudy.moon.alt, sunny.moon.alt, '云不改变月亮在哪');
assert.match(cloudy.text, /云盖着/);
assert.ok(cloudy.stars.length > 0, '按理该有的星还给控制台');

for (const w of [{ code: 45 }, { code: 61, rain: true }, { code: 95 }, { code: 1, rain: true }]) assert.equal(skyAt(night, w).visible, false, JSON.stringify(w));

assert.equal(skyAt(night, { code: 2 }).visible, true, '多云但没盖严，还看得见');
assert.match(skyLine(night, { code: 3 }).text, /云盖着/);
ok('阴天 / 雨 / 雾：visible=false，月亮位置照样给');

// ── 流星雨 ──
for (const d of ['2026-12-12', '2026-12-13', '2026-12-14', '2026-12-15']) {
  const mt = skyAt(bj(`${d}T23:00:00`), clear).meteor;
  assert.ok(mt && /双子座/.test(mt.name) && mt.text.length > 10, d);
}

assert.equal(skyAt(bj('2026-03-10T23:00:00'), clear).meteor, null, '3 月没有流星雨');
assert.match(skyAt(bj('2026-08-12T23:00:00'), clear).meteor.name, /英仙/);
assert.match(skyAt(bj('2026-01-04T23:00:00'), clear).meteor.name, /象限仪/);
assert.match(skyAt(bj('2026-11-17T23:00:00'), clear).meteor.name, /狮子/);
assert.match(skyAt(bj('2026-10-21T23:00:00'), clear).meteor.name, /猎户/);
assert.equal(skyAt(bj('2026-12-31T23:00:00'), clear).meteor, null, '跨年那天不在任何一场附近');
ok('流星雨：双子 12-14 前后有，3 月没有，英仙 / 象限仪 / 狮子 / 猎户日期对');

// ── 银河 ──
const mwSummer = skyAt(bj('2026-07-14T23:30:00'), clear).milkyWay; // 新月前后，夏夜
const mwWinter = skyAt(bj('2026-01-15T23:30:00'), clear).milkyWay;
assert.ok(mwSummer && mwWinter);
assert.ok(mwSummer.level > mwWinter.level && /最亮/.test(mwSummer.text) && /淡/.test(mwWinter.text), '夏夜银河最亮，冬夜淡');
assert.equal(skyAt(bj('2026-03-03T22:00:00'), clear).milkyWay, null, '满月的夜里银河被洗掉了');
ok('银河：夏亮冬淡，满月夜看不见');

// ── 叫醒那一句 ──
const midday = bj('2026-01-18T12:00:00'); // 新月当天：月亮和太阳一起，白天看不见
assert.match(skyLine(midday, clear).text, /^天上：太阳在/, '白天说太阳在哪');
const dayMoon = skyLine(bj('2026-01-15T12:00:00'), clear); // 白天看得见月亮才说
assert.match(dayMoon.text, /白天的/);
assert.ok(dayMoon.sig);
const t0 = bj('2026-01-15T21:00:00');
const a = skyLine(t0, clear), b = skyLine(t0 + 10 * 60e3, clear), c = skyLine(t0 + 29 * 60e3, clear);
assert.ok(a.text.length > 8 && a.text.length <= 84, `夜里那句要短（${a.text.length}）：${a.text}`);
assert.equal(a.sig, b.sig);
assert.equal(a.sig, c.sig);
assert.equal(a.text, c.text, '同一个半小时里文字也不变');
let changes = 0, prev = '';

for (let i = 0; i < 48; i++) { const sg = skyLine(bj('2026-01-15T18:00:00') + i * 1800e3, clear).sig;

 if (sg !== prev) changes++;

 prev = sg; }

assert.ok(changes > 1 && changes < 40, `一晚上 sig 变了 ${changes} 次，不该每半小时都变也不该一直不变`);
assert.notEqual(skyLine(t0, clear).sig, skyLine(t0, { code: 3 }).sig, '天气变了 sig 要变');

for (const t of [t0, bj('2026-07-15T21:00:00'), bj('2026-11-02T20:00:00')]) assert.ok(skyLine(t, clear).text.length <= 84);

assert.match(skyLook(t0, clear), /。/);
ok('skyLine：白天月亮不在就空、同半小时 sig 不变、夜里够短');

// ── 说给她们的话里不报赤经赤纬 ──
const bad = /赤经|赤纬|\bRA\b|\bDec\b|赤道坐标/;
let n = 0;

for (let i = 0; i < 400; i++) {
  const t = bj('2026-01-01T00:00:00') + i * 17 * 3600e3 + i * 777_000; // 一年里散着取

  for (const w of [clear, { code: 3 }, { code: 2 }]) {
    const sk = skyAt(t, w);

    for (const txt of [sk.text, skyLine(t, w).text, skyLook(t, w), sk.meteor?.text || '', sk.milkyWay?.text || '', sk.moon.nearText]) { assert.ok(!bad.test(txt), txt); n++; }

    assert.ok(!JSON.stringify(sk).includes('NaN') && !JSON.stringify(sk).includes('null,null,null'), '结构里别有 NaN');
    assert.ok(Number.isFinite(sk.moon.alt) && Number.isFinite(sk.sun.alt) && Number.isFinite(sk.moon.illum));
  }
}

ok(`文字里没有赤经赤纬（查了 ${n} 段）`);

// ── 页面 ──
const html = fs.readFileSync(new URL('../public/home.html', import.meta.url), 'utf8');
assert.match(html, /id="skyCard"/);
assert.match(html, /<h2>天上<\/h2>/);
assert.match(html, /drawSky\(\)/);
assert.match(html, /天上还没接上/);
assert.ok(!html.includes('innerHTML'), 'home.html 不用 innerHTML 拼页面');
const src = fs.readFileSync(new URL('../src/sky.js', import.meta.url), 'utf8');
assert.ok(!/^import\s/m.test(src) && !/node:fs|fetch\(/.test(src), 'sky.js 是纯函数：不读写文件、不联网');
ok('控制台页面有「天上」一块、没用 innerHTML；sky.js 纯函数');

// ── 2026-11-05「天上」卡加主人所在城市的天气：weather.mjs 的 weatherState（Open-Meteo 原样结构）→ sky.weather ──
{
  const raw = {
    current: { temperature_2m: 16.4, apparent_temperature: 14.2, relative_humidity_2m: 72, weather_code: 2, wind_speed_10m: 15, wind_direction_10m: 45, precipitation: 0, is_day: 1, cloud_cover: 63 },
    daily: { time: ['2026-11-05', '2026-11-06'], weather_code: [2, 61], temperature_2m_max: [19.2, 17], temperature_2m_min: [12.6, 11], precipitation_probability_max: [10, 70], sunrise: ['2026-11-05T06:16', '2026-11-06T06:17'], sunset: ['2026-11-05T17:05', '2026-11-06T17:04'] }
  };
  const ws = weatherState(raw, 123);
  assert.deepEqual([ws.feelsC, ws.humidity, ws.cloudPct, ws.windDir, ws.windLevel, ws.tempMin, ws.tempMax, ws.rainProb, ws.sunriseHm, ws.sunsetHm], [14.2, 72, 63, '东北', 3, 12.6, 19.2, 10, '06:16', '17:05']);
  assert.deepEqual([ws.rain, ws.tempC, ws.sunrise, ws.text, ws.at], [false, 16.4, 6.27, '多云', 123], '原来的字段不变');
  const w = weatherOf(ws);
  assert.equal(w.text, '多云');
  assert.equal(w.temp, '16℃（体感 14℃），今天 13~19℃，降水概率 10%');
  assert.equal(w.cloud, '云量 63%');
  assert.equal(w.wind, '东北风 3 级');
  assert.equal(w.sun, '日出 06:16，日落 17:05');
  assert.match(w.line, /^多云；16℃（体感 14℃）[^；]*；云量 63%；东北风 3 级；湿度 72%；日出 06:16，日落 17:05$/);
  assert.deepEqual(skyAt(bj('2026-11-05T21:00:00'), ws).weather, w, 'skyAt 带上 weather');
  assert.equal(skyAt(bj('2026-11-05T21:00:00'), null).weather, null, '没天气就是 null（页面写「没拉到」）');
  // 旧的 天气.json 只有老字段：有什么说什么；日出日落从小时数换
  const old = weatherOf({ rain: true, tempC: 12, sunrise: 6.2, sunset: 17.13, text: '小雨', code: 61 });
  assert.deepEqual([old.temp, old.wind, old.cloud, old.sun], ['12℃', '', '', '日出 06:12，日落 17:08']);
  assert.equal(weatherOf({}), null);
  const html = fs.readFileSync(new URL('../public/home.html', import.meta.url), 'utf8');
  assert.ok(html.includes("skyRow(box, '天气'") && html.includes("skyRow(box, '云和风'") && html.includes("skyRow(box, '日出日落', w.sun)"), '「天上」卡有天气、云和风、日出日落');
  assert.ok(html.includes('主人所在城市的天气这会儿没拉到'));
  ok('「天上」卡：主人所在城市的天气、气温、云、风、日出日落（weatherState → weatherOf → 页面）');
}

console.log(`全部通过：${passed} 组`);
