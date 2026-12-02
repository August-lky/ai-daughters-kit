// 户外留下来的东西：能种什么、沙堡还在不在，给 3D 页面、控制台和「家」的文字看的那几样。
// home.js、activity.js、activity-fun.js 共用，不依赖别的模块（home.js 引它，它不能回头引 home.js）。

export const WATER_TEMP = Object.freeze([8, 7, 8, 11, 16, 21, 26, 28, 26, 22, 17, 12]); // 东海这一带每月的水温（度）
const HOUR = 3600e3;
const DAY = 86_400e3;
const FLOOD_LEVEL = 0.85; // 潮水到这么高，沙滩上的沙堡就没了
const WATERED_DAYS = 3;

export const CROPS = Object.freeze({
  小青菜: { days: 30, months: [2, 3, 4, 8, 9, 10, 11] }, 菠菜: { days: 35, months: [2, 3, 9, 10, 11] }, 萝卜: { days: 55, months: [8, 9, 10] },
  生菜: { days: 40, months: [3, 4, 9, 10, 11] }, 小葱: { days: 45, months: [3, 4, 5, 9, 10, 11] }, 番茄: { days: 80, months: [3, 4, 5, 6] }, 黄瓜: { days: 60, months: [4, 5, 6, 7] },
});
export const FLOWERS = Object.freeze({
  三色堇: { days: 60, months: [9, 10, 11, 2] }, 雏菊: { days: 70, months: [9, 10, 11] }, 水仙: { days: 60, months: [10, 11, 12] }, 向日葵: { days: 70, months: [4, 5, 6, 7] }, 月季: { days: 90, months: [3, 4, 10, 11] },
});

/** 沙堡还在吗：造好之后来过一次满潮就冲掉了。tideAt(t) 给 { level }。 */
export function castleAlive(castle, rnow, tideAt) {
  for (let t = castle.at + HOUR; t <= rnow; t += HOUR / 2) if (tideAt(t).level > FLOOD_LEVEL) return false;

  return true;
}

const aliveCastles = (f, rnow, tideAt) => (f.castles || []).filter((c) => castleAlive(c, rnow, tideAt));

/** 一格地这会儿长到几成（只算不改）。 */
function plotNow(p, rnow) {
  const days = Math.max(0, (rnow - p.lastCalc) / DAY), rate = rnow - p.wateredAt < WATERED_DAYS * DAY ? 1 : 0.3, need = (CROPS[p.crop] || FLOWERS[p.crop])?.days ?? 60, grown = p.grown + days * rate;

  return { crop: p.crop, flower: Boolean(FLOWERS[p.crop]), percent: Math.min(100, Math.round((grown / need) * 100)), ready: grown >= need, dry: rnow - p.wateredAt >= WATERED_DAYS * DAY, weedy: (p.weeds || 0) + days / 10 > 0.5 };
}

/** 给 3D 页面和控制台：json 是 户外.json 整份。 */
export function outdoorSnap(json, rnow, tideAt) {
  const f = json?.fun || {};

  return {
    castles: aliveCastles(f, rnow, tideAt).slice(-6).map((c) => ({ size: c.size })),
    fire: rnow < (f.fireUntil || 0),
    plots: (json?.plots || []).map((p) => plotNow(p, rnow)),
    games: f.games || null,
    skis: (f.skis || []).map((s) => Math.round(s.fuel)),
    wood: f.wood || 0,
    finds: f.finds || {},
    birds: Object.entries(f.birds || {}).map(([name, b]) => ({ name, n: b.n, first: b.first })),
    records: { skipBest: f.skipBest || 0, kiteBest: f.kiteBest || 0, bumpBest: f.bumpBest || 0, skiKm: f.skiKm || 0, rounds: f.rounds || 0, swims: f.swims || 0, kayaks: f.kayaks || 0 },
    own: (f.own || []).map((x) => ({ name: x.name, note: x.note, room: x.room, by: x.by, uses: x.uses })),
  };
}

function beachLines(f, rnow, tideAt) {
  const castles = aliveCastles(f, rnow, tideAt).length;

  return [castles > 0 ? `沙滩上立着 ${castles} 座沙堡` : '', rnow < (f.fireUntil || 0) ? '篝火烧着' : ''].filter(Boolean);
}

function gardenLines(json, rnow) {
  return (json?.plots || []).map((p) => { const x = plotNow(p, rnow);

    return `${x.crop}${x.ready ? '可以收了' : `长了 ${x.percent}%`}`; });
}

/** 这个地方现在多了什么（「家」的文字里用）：自己添的、沙堡、篝火、地里种的。 */
export function outdoorRoomStuff(json, room, rnow, tideAt) {
  const f = json?.fun || {}, own = (f.own || []).filter((x) => x.room === room).map((x) => x.name);

  return [
    ...(room === 'beach' ? beachLines(f, rnow, tideAt) : []),
    ...(room === 'garden' ? gardenLines(json, rnow) : []),
    ...(own.length > 0 ? [`你们自己添的：${own.join('、')}`] : []),
  ];
}
