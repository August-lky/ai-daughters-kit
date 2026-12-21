// 老爹的常服立牌（2026-12-19 老大：「按照真实季节和天气为我选择合适的 Q 版立绘，回家的时候就在家里穿睡衣常服」）。
// 纯计算，node 能测（scripts/test-owner-outfit.mjs）。立牌图是 standee/owner-<季>-<home|out>-<front|side|back>.png，
// 从 共享/家/老爹/常服/Q版/ 的 Q 版三视图抠出来（scripts/home3d-cut-standees.py owner-outfits）。
// 在屋里（含露台、屋顶、灯室、外廊）穿居家那套；去岛上（菜地、码头、礁石滩、草地、松林、望海崖、沙滩、门廊）穿外出那套。
// 季节先看日历（天上那份 sky.season），再拿体感温度修：外面按体感走，屋里有空调地暖，只在日历跟体感差太远时才改。

export const SEASONS = Object.freeze(['spring', 'summer', 'autumn', 'winter']);
export const OUT_ROOMS = Object.freeze(new Set(['porch', 'garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach']));
const MONTH_SEASON = Object.freeze(['winter', 'winter', 'spring', 'spring', 'spring', 'summer', 'summer', 'summer', 'autumn', 'autumn', 'autumn', 'winter']);
const BJ = 8 * 3600e3;

/** 北京时间的日历季节：天上那份有就用它，没有按月份。 */
function calendarSeason(snap, realMs) {
  const key = snap?.sky?.season?.key || snap?.weather?.season?.key;

  return SEASONS.includes(key) ? key : MONTH_SEASON[new Date(realMs + BJ).getUTCMonth()];
}

/** 不冷不热的那几天：上半年穿春装，下半年穿秋装。 */
function mildSeason(realMs) {
  return new Date(realMs + BJ).getUTCMonth() < 6 ? 'spring' : 'autumn';
}

/** 体感温度：有 feelsC 用它，没有用气温；下雨下雪、风大（6 级以上）再冷 3 度。拿不到回 null。 */
export function feelsOf(weather = {}) {
  const t = numOf(weather.feelsC ?? weather.tempC);

  if (t === null) return null;

  const wet = Boolean(weather.rain) || /[雨雪]/.test(String(weather.text || ''));

  return t - (wet ? 3 : 0) - (Number(weather.windLevel) >= 6 ? 3 : 0);
}

/** 数字或 null（空、null、不是数都算没有）。 */
function numOf(v) {
  if (v === null || v === undefined || v === '') return null;

  const n = Number(v);

  return Number.isFinite(n) ? n : null;
}

/** 外面按体感挑：25 度以上夏装，8 度以下冬装，中间春秋装。 */
function outdoorSeason(feels, realMs) {
  if (feels >= 25) return 'summer';
  if (feels < 8) return 'winter';

  return mildSeason(realMs);
}

/** 屋里按日历，体感跟日历差太远才改（倒春寒、秋老虎、暖冬、凉夏）。 */
function indoorSeason(cal, feels, realMs) {
  if (cal === 'summer' && feels < 18) return mildSeason(realMs);
  if (cal === 'winter' && feels >= 18) return mildSeason(realMs);
  if (feels >= 28) return 'summer';
  if (feels <= 2) return 'winter';

  return cal;
}

/** 穿哪一季的：没天气照日历，有天气屋里屋外分开修。服务端（src/owner-wear.js）也用它挑合照穿的、给她们说今天穿什么。 */
export function seasonFor(snap, realMs, out) {
  const cal = calendarSeason(snap, realMs), feels = feelsOf(snap.weather || {});

  if (feels === null) return cal;

  return out ? outdoorSeason(feels, realMs) : indoorSeason(cal, feels, realMs);
}

/**
 * 老爹此刻穿哪套：'winter-home' 这种；他不在家（where.owner 没有屋）回 null。
 * @param {object} snap /api/daughters/home 的快照（where.owner、weather、sky.season）
 * @param {number} realMs 真实时间（毫秒）
 */
export function ownerOutfit(snap, realMs = Date.now()) {
  const room = snap?.where?.owner?.room;

  if (!room) return null;

  const out = OUT_ROOMS.has(room);

  return `${seasonFor(snap, realMs, out)}-${out ? 'out' : 'home'}`;
}

/** 全部 8 套的名字（预载、抠图、测试用）。 */
export const OUTFITS = Object.freeze(SEASONS.flatMap((s) => [`${s}-home`, `${s}-out`]));
