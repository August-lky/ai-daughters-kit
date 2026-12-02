// 岛上周围的声音（2026-11-10 老大：3D 页面的声音和她们耳朵听到的做同一套）。
// 这一份算「此刻外面有什么声、多响、传到哪儿还剩几成」，纯计算，不读文件。
// 用它的：src/organs/ear-organ.js（她们的耳朵）、logic.js 的 soundscape（3D 页面放的声音）。两边同一分钟算出来是同一声。
//   now：跟天气时间戳同一个钟（看天气新不新），real：真实时间（一阵一阵的声音按它算，两边才对得上；月份也按它）。
// 所有系数都是看着常识定的，校准时再调。

export const SOUNDS = Object.freeze(['海浪', '海鸥', '雨', '雷', '汽笛', '鸟叫', '蝉', '风', '船声']);
export const FELT_MIN = 0.3; // 低于这个算听不出来
export const FED_MS = 15 * 60e3; // 喂海鸥之后这么久还一直在叫

const WEATHER_FRESH_MS = 3 * 3600e3;
const MINUTE = 60e3;
const GULL_BLOCK_MIN = 5;
const BIRD_BLOCK_MIN = 3;
const THUNDER_CHANCE = 0.3;
const GULL_CHANCE = 0.3;
const BIRD_CHANCE = 0.55;
const HORN_CHANCE = 1 / 360; // 一天约四回
const HORN_FOG_CHANCE = 1 / 20; // 起雾时二十分钟一回
const GULL_WIND_MAX = 6;
const BIRD_WIND_MAX = 7;
const WIND_MIN = 3; // 风到这么大才听得出来
const FOG_CODES = Object.freeze([45, 48]);
const THUNDER_CODE = 95;
const SUMMER = Object.freeze([6, 7, 8, 9]);
const BJ = 8 * 3600e3;

const num = (x, d = 0) => (Number.isFinite(Number(x)) && x !== null && x !== '' ? Number(x) : d);

// 海上的事（home.js 每小时抽的那一批，3D 里看得见的）带来的声音：有船鸣笛、海鸥跟船、大雁过境、浪拍礁石
const EVENT_SOUND = Object.freeze({
  container: '汽笛', bigShipNight: '汽笛', tanker: '汽笛', ferry: '汽笛', pilot: '汽笛', foghorn: '汽笛',
  gullOnRail: '海鸥', fishingBoats: '海鸥', geese: '鸟叫', lostBird: '鸟叫',
});
const ENGINE_MODELS = Object.freeze(['supplyBoat', 'fishingBoats', 'pilot']);

const PLACE_OF = Object.freeze({ shore: 'shore', pier: 'shore', beach: 'shore', meadow: 'open', grove: 'woods', lookout: 'open', garden: 'open', porch: 'open', terrace: 'open', gallery: 'open', fishroom: 'under', lamp: 'top', watchRoom: 'top' });

// 外面的响度传到这儿还剩几成
export const THROUGH = Object.freeze({
  shore: { 海浪: 1.3, 海鸥: 1, 雨: 1, 雷: 1, 汽笛: 1, 鸟叫: 0.2, 蝉: 0.5, 风: 1, 船声: 1 },
  woods: { 海浪: 0.4, 海鸥: 0.5, 雨: 0.8, 雷: 1, 汽笛: 0.7, 鸟叫: 1, 蝉: 1, 风: 0.5, 船声: 0.3 }, // 松林里：鸟就在头顶，海远了
  open: { 海浪: 0.9, 海鸥: 1, 雨: 1, 雷: 1, 汽笛: 1, 鸟叫: 0.5, 蝉: 0.8, 风: 1, 船声: 0.8 },
  top: { 海浪: 0.3, 海鸥: 0.35, 雨: 0.7, 雷: 0.8, 汽笛: 0.5, 鸟叫: 0.1, 蝉: 0.3, 风: 0.7, 船声: 0.4 }, // 塔顶玻璃多，雨打得响
  indoor: { 海浪: 0.2, 海鸥: 0.15, 雨: 0.35, 雷: 0.7, 汽笛: 0.35, 鸟叫: 0.1, 蝉: 0.2, 风: 0.08, 船声: 0.1 },
  under: { 海浪: 0.4, 海鸥: 0, 雨: 0, 雷: 0.2, 汽笛: 0.1, 鸟叫: 0, 蝉: 0, 风: 0, 船声: 0.3 }, // 隔着水
});

export const placeOf = (room) => PLACE_OF[room] || 'indoor';

/** 一样东西在第几分钟响不响：同样的情况结果一样，不抽奖。 */
export function soundsThen(kind, slot, chance) {
  let h = 0x81_1c_9d_c5;

  for (const c of `${kind}:${slot}`) h = Math.imul(h ^ c.codePointAt(0), 0x01_00_01_93);

  // 挨着的分钟字符串只差一两位，再搅一遍
  h = Math.imul(h ^ (h >>> 16), 0x85_eb_ca_6b);
  h = Math.imul(h ^ (h >>> 13), 0xc2_b2_ae_35);

  return ((h ^ (h >>> 16)) >>> 0) / 2 ** 32 < chance;
}

function gullsNow(w, minute, fed) {
  if (fed) return 6;

  const canFly = w.isDay && !w.rain && num(w.windLevel) < GULL_WIND_MAX;

  return canFly && soundsThen('海鸥', Math.floor(minute / GULL_BLOCK_MIN), GULL_CHANCE) ? 4 : 0;
}

function wavesNow(w, tide) {
  return 2 + num(w?.windLevel, 2) + Math.max(0, num(tide?.level));
}

function hornNow(w, minute) {
  const chance = FOG_CODES.includes(num(w?.code, -1)) ? HORN_FOG_CHANCE : HORN_CHANCE;

  return soundsThen('汽笛', minute, chance) ? 5 : 0;
}

function birdsNow(w, minute) {
  const canSing = w.isDay && !w.rain && num(w.windLevel) < BIRD_WIND_MAX;

  return canSing && soundsThen('鸟叫', Math.floor(minute / BIRD_BLOCK_MIN), BIRD_CHANCE) ? 5 : 0;
}

function cicadaNow(w, real) {
  const month = new Date(real + BJ).getUTCMonth() + 1;

  return w.isDay && !w.rain && SUMMER.includes(month) ? 3.5 : 0;
}

function weatherSounds(w, minute, fed, real) {
  const thunder = num(w.code, -1) >= THUNDER_CODE && soundsThen('雷', minute, THUNDER_CHANCE);
  const wind = num(w.windLevel);

  return { 海鸥: gullsNow(w, minute, fed), 雨: w.rain ? 3 + 0.5 * Math.min(10, num(w.precipMm)) : 0, 雷: thunder ? 9 : 0, 鸟叫: birdsNow(w, minute), 蝉: cicadaNow(w, real), 风: wind >= WIND_MIN ? wind : 0 };
}

/** 海上的事叠上去：events 是此刻场景里的事的 model 列表（activeEvents 的结果）。 */
// 2026-11-20 校准：有船时汽笛原来船在多久响多久（一段 30～600 多分钟），真船只是偶尔鸣一声——每分钟 8% 响
const EVENT_HORN_CHANCE = 0.08;
function withEvents(out, events, minute = 0) {
  const r = { ...out };

  for (const m of events) {
    const s = EVENT_SOUND[m];

    if (s === '汽笛' && !soundsThen(`汽笛:${m}`, minute, EVENT_HORN_CHANCE)) continue;
    if (s) r[s] = Math.max(r[s] || 0, s === '汽笛' || s === '鸟叫' ? 5 : 4);
    if (m === 'surf') r.海浪 += 1.5;
    if (m === 'chairsIn') r.风 = Math.max(r.风 || 0, 6);
  }

  if (events.some((m) => ENGINE_MODELS.includes(m))) r.船声 = 2.5;

  return r;
}

/** 外面此刻有什么声音、多响（0–10）。weather：天气.json 那份，三个小时没更新就只有海浪和汽笛。 */
export function outsideSounds({ weather = null, tide = null, fed = false, now = Date.now(), real = now, events = [] } = {}) {
  const w = weather && now - num(weather.at, now) < WEATHER_FRESH_MS ? weather : null;
  const minute = Math.floor(real / MINUTE);
  const out = { 海浪: wavesNow(w, tide), 汽笛: hornNow(w, minute), ...(w ? weatherSounds(w, minute, fed, real) : {}) };

  return withEvents(out, events, minute);
}

/** 外面的声音传到这种地方还有多响。place：THROUGH 的键。返回 { 声音: 响度 }，听不见的不列。 */
export function soundsAt(place, outside) {
  const through = THROUGH[place] || THROUGH.indoor;
  const out = {};

  for (const [sound, level] of Object.entries(outside)) {
    const here = Math.min(10, level * (through[sound] ?? 0));

    if (here >= FELT_MIN) out[sound] = here;
  }

  return out;
}

/** 纯函数：外面的声音传到这间屋还有多响。 */
export function soundsAround({ room, weather = null, tide = null, fed = false, now = Date.now(), real = now, events = [] }) {
  return soundsAt(placeOf(room), outsideSounds({ weather, tide, fed, now, real, events }));
}
