// 灯塔的家的天上：月亮、星星、行星、银河、流星雨（2026-11-02）。
//
// 她们住在东海花鸟岛一带的灯塔里（北纬 30.85°、东经 122.67°），夜里站在外廊上抬头就是天——
// 这里照着真实的天象算：此刻月亮在哪、什么相、几点升几点落；哪些亮星在地平线上、认得出哪些星座；
// 金木火土在哪；银河亮不亮；有没有流星雨。给她们看的话都是家常说法（东边海上、头顶、西边低处），
// 数字（高度角、方位角）只放在结构化结果里，给控制台画图用。
//
// 全部用本地天文公式，不联网、不读写文件、不依赖别的模块：
//   · 太阳、月亮：《天文年历》的低精度公式（月亮位置差零点几度，月出月落差几分钟）；
//   · 行星：轨道根数法（Schlyter 版，带木星土星的主要摄动），误差一两度以内，够认出它在哪；
//   · 恒星：亮星表（J2000）+ 简单岁差。
// nowRealMs 一律是真实的 UTC 毫秒（本机时钟偏了，调用方先扣掉再传）。weather 是 weather.mjs 的 weatherState。

const RAD = Math.PI / 180;
const DEG = 180 / Math.PI;
const sin = (x) => Math.sin(x * RAD);
const cos = (x) => Math.cos(x * RAD);
const tan = (x) => Math.tan(x * RAD);
const asin = (x) => Math.asin(Math.max(-1, Math.min(1, x))) * DEG;
const acos = (x) => Math.acos(Math.max(-1, Math.min(1, x))) * DEG;
const atan2 = (y, x) => Math.atan2(y, x) * DEG;
const norm360 = (x) => ((x % 360) + 360) % 360;
const wrap180 = (x) => norm360(x + 180) - 180;

export const SKY_LAT = 30.85;
export const SKY_LON = 122.67;
const BJ = 8 * 3600e3;
const HOUR = 3600e3;
const DAY = 86_400e3;
const HALF = 1800e3;
const AU_KM = 149_597_870.7;
const jdOf = (ms) => ms / DAY + 2_440_587.5;
const bjHm = (ms) => new Date(ms + BJ).toISOString().slice(11, 16);
const round1 = (x) => Math.round(x * 10) / 10;

// ── 1. 基础：赤道坐标 → 此地的高度角 / 方位角（方位从正北顺时针量） ──────────
function toHorizon(raDeg, decDeg, ms) {
  const d = jdOf(ms) - 2_451_545;
  const lst = 280.460_618_37 + 360.985_647_366_29 * d + SKY_LON;
  const hourAngle = lst - raDeg;
  const alt = asin(sin(SKY_LAT) * sin(decDeg) + cos(SKY_LAT) * cos(decDeg) * cos(hourAngle));
  const az = norm360(atan2(sin(hourAngle), cos(hourAngle) * sin(SKY_LAT) - tan(decDeg) * cos(SKY_LAT)) + 180);

  return { alt, az };
}

const DIRS = ['北', '东北', '东', '东南', '南', '西南', '西', '西北'];
const dirName = (az) => DIRS[Math.round(norm360(az) / 45) % 8];
const seaSide = (az) => az >= 30 && az <= 190; // 东、南一带是海，西边是陆地

/** 一个位置说成家常话：头顶 / 东边海面上 / 西边低处 / 南边半空…… */
function posText(alt, az) {
  if (alt >= 82) return '头顶';

  const d = dirName(az);

  if (alt < 8) return `${d}边${seaSide(az) ? '海面上' : '天边'}`;
  if (alt < 45) return `${d}边低处`;
  if (alt < 70) return `${d}边半空`;

  return `${d}边高处`;
}

// 升起落下的方向：东北边海面上 / 西边天边
const edgeText = (az) => `${dirName(az)}边${seaSide(az) ? '海面' : '天边'}`;

/** 几个位置取平均（方位按向量平均，别被 359° 和 1° 骗了） */
function meanPos(list) {
  const alt = list.reduce((s, p) => s + p.alt, 0) / list.length;
  const x = list.reduce((s, p) => s + sin(p.az), 0);
  const y = list.reduce((s, p) => s + cos(p.az), 0);

  return { alt, az: norm360(atan2(x, y)) };
}

function angSep(ra1, dec1, ra2, dec2) {
  return acos(sin(dec1) * sin(dec2) + cos(dec1) * cos(dec2) * cos(ra1 - ra2));
}

// ── 2. 太阳（低精度） ───────────────────────────────────────────────────────
function sunPos(jd) {
  const d = jd - 2_451_545;
  const L = 280.46 + 0.985_647_4 * d;
  const g = 357.528 + 0.985_600_3 * d;
  const lon = norm360(L + 1.915 * sin(g) + 0.02 * sin(2 * g));
  const eps = 23.439 - 4e-7 * d;
  const ra = norm360(atan2(cos(eps) * sin(lon), cos(lon)));
  const dec = asin(sin(eps) * sin(lon));
  const dist = 1.000_14 - 0.016_71 * cos(g) - 0.000_14 * cos(2 * g); // 日地距离（天文单位）

  return { lon, ra, dec, dist };
}

// ── 3. 月亮（《天文年历》低精度公式） ───────────────────────────────────────
function moonPos(jd) {
  const T = (jd - 2_451_545) / 36_525;
  const lon = norm360(218.32 + 481_267.881 * T + 6.29 * sin(135 + 477_198.87 * T) - 1.27 * sin(259.3 - 413_335.36 * T) + 0.66 * sin(235.7 + 890_534.22 * T) + 0.21 * sin(269.9 + 954_397.74 * T) - 0.19 * sin(357.5 + 35_999.05 * T) - 0.11 * sin(186.5 + 966_404.03 * T));
  const lat = 5.13 * sin(93.3 + 483_202.02 * T) + 0.28 * sin(228.2 + 960_400.89 * T) - 0.28 * sin(318.3 + 6003.15 * T) - 0.17 * sin(217.6 - 407_332.21 * T);
  const par = 0.9508 + 0.0518 * cos(135 + 477_198.87 * T) + 0.0095 * cos(259.3 - 413_335.36 * T) + 0.0078 * cos(235.7 + 890_534.22 * T) + 0.0028 * cos(269.9 + 954_397.74 * T);
  const eps = 23.439 - 3.56e-7 * (jd - 2_451_545);
  const ra = norm360(atan2(sin(lon) * cos(eps) - tan(lat) * sin(eps), cos(lon)));
  const dec = asin(sin(lat) * cos(eps) + cos(lat) * sin(eps) * sin(lon));

  return { lon, lat, ra, dec, par, distKm: 6378.14 / sin(par) };
}

/** 月亮此刻在本地天空的位置（算了视差：月亮离得近，差将近一度） */
function moonHorizon(ms) {
  const p = moonPos(jdOf(ms));
  const h = toHorizon(p.ra, p.dec, ms);

  return { alt: h.alt - p.par * cos(h.alt), az: h.az, p };
}

const MOON_H0 = -0.83; // 月亮中心的视高度低于这个，就算在地平线下面（含大气折射和月面半径）
const moonAlt = (ms) => moonHorizon(ms).alt;

/** 被照亮的比例和离太阳的角距离 */
function moonIllum(sunP, moonP) {
  const psi = angSep(moonP.ra, moonP.dec, sunP.ra, sunP.dec);
  const R = sunP.dist * AU_KM;
  const inc = atan2(R * sin(psi), moonP.distKm - R * cos(psi));

  return { k: (1 + cos(inc)) / 2, psi };
}

const elongAt = (ms) => { const jd = jdOf(ms);

 return norm360(moonPos(jd).lon - sunPos(jd).lon); }; // 月日黄经差：0 新月、180 满月

const MEAN_RATE = 12.19; // 月亮相对太阳平均每天走的度数

/** 离 ms 最近的某个月相时刻（target：0 新月、90 上弦、180 满月、270 下弦） */
function phaseTimeNear(target, ms) {
  let t = ms;

  for (let i = 0; i < 8; i++) t += (wrap180(target - elongAt(t)) / MEAN_RATE) * DAY;

  return t;
}

/** 上一个新月（月龄就是从这儿数的） */
function lastNewMoon(ms) {
  let t = ms - (elongAt(ms) / MEAN_RATE) * DAY;

  for (let i = 0; i < 8; i++) t += (wrap180(0 - elongAt(t)) / MEAN_RATE) * DAY;

  return t;
}

const PHASES = [
  { to: 12, name: '新月', text: '新月，夜里没有月亮，星星最多' },
  { to: 45, name: '蛾眉月', text: '蛾眉月，细细一钩' },
  { to: 80, name: '蛾眉月', text: '蛾眉月，弯弯的，亮着不到一半' },
  { to: 100, name: '上弦月', text: '上弦月，亮着半边' },
  { to: 140, name: '盈凸月', text: '盈凸月，比半边鼓一些' },
  { to: 168, name: '盈凸月', text: '盈凸月，鼓鼓的快圆了' },
  { to: 192, name: '满月', text: '满月，圆圆的，海面上铺着一条亮带' },
  { to: 220, name: '亏凸月', text: '亏凸月，缺了一小边' },
  { to: 260, name: '亏凸月', text: '亏凸月，缺了一块，比半边鼓一些' },
  { to: 280, name: '下弦月', text: '下弦月，亮着半边' },
  { to: 315, name: '残月', text: '残月，弯弯的，亮着不到一半' },
  { to: 348, name: '残月', text: '残月，细细一钩' },
  { to: 361, name: '新月', text: '新月，夜里没有月亮，星星最多' }
];
const phaseOf = (elong) => PHASES.find((p) => elong < p.to);

/** 满月、新月就在这几天时的一句 */
function nearPhaseText(fullAt, newAt, now) {
  const df = (fullAt - now) / DAY;
  const dn = (newAt - now) / DAY;

  if (Math.abs(df) < 0.75) return '今天前后就是满月';
  if (df >= 0.75 && df <= 3.5) return `再过 ${Math.round(df)} 天就是满月`;
  if (df < -0.75 && df >= -3.5) return `满月才过 ${Math.round(-df)} 天`;
  if (Math.abs(dn) < 0.75) return '今天前后是新月，夜里黑得很';
  if (dn >= 0.75 && dn <= 3.5) return `再过 ${Math.round(dn)} 天就是新月，夜里要黑下来了`;
  if (dn < -0.75 && dn >= -3.5) return `新月才过 ${Math.round(-dn)} 天，月亮刚刚长出一道细边`;

  return '';
}

/** 一段时间里月亮（或任何东西）穿过某个高度的时刻：步长 10 分钟扫，再二分到一分钟以内 */
function crossings(fn, thr, from, to, step = 10 * 60e3) {
  const out = [];
  let t0 = from;
  let f0 = fn(t0) - thr;

  for (let t1 = from + step; t1 <= to; t1 += step) {
    const f1 = fn(t1) - thr;

    if ((f0 < 0) !== (f1 < 0)) {
      let a = t0;
      let b = t1;
      const fa = f0 < 0;

      for (let i = 0; i < 12; i++) {
        const m = (a + b) / 2;

        if ((fn(m) - thr < 0) === fa) a = m; else b = m;
      }

      out.push({ at: Math.round((a + b) / 2), kind: f1 > f0 ? 'rise' : 'set' });
    }

    t0 = t1;
    f0 = f1;
  }

  return out;
}

/** 北京时间"今天"这一天的月出月落，加上从现在往后的下一次升、落。月亮每天晚五十分钟，所以总有一天没有月出（或月落）。 */
function moonEvents(now) {
  const day0 = Math.floor((now + BJ) / DAY) * DAY - BJ;
  const ev = crossings(moonAlt, MOON_H0, day0, day0 + 2.3 * DAY);
  const today = ev.filter((e) => e.at >= day0 && e.at < day0 + DAY);
  const withAz = (e) => (e ? { at: e.at, az: moonHorizon(e.at).az } : null);

  return {
    rise: withAz(today.find((e) => e.kind === 'rise')),
    set: withAz(today.find((e) => e.kind === 'set')),
    nextRise: withAz(ev.find((e) => e.kind === 'rise' && e.at > now)),
    nextSet: withAz(ev.find((e) => e.kind === 'set' && e.at > now))
  };
}

/** 今天 / 明天 + 钟点："明天凌晨 03:12" */
function clockWord(ms, now) {
  const dayDiff = Math.floor((ms + BJ) / DAY) - Math.floor((now + BJ) / DAY);
  const h = ((ms + BJ) % DAY) / HOUR;
  const period = h < 5 ? '凌晨' : h < 8 ? '清晨' : h < 11 ? '上午' : h < 13 ? '中午' : h < 17.5 ? '下午' : h < 19 ? '傍晚' : '晚上';
  const day = dayDiff === 0 ? '今天' : dayDiff === 1 ? '明天' : dayDiff === -1 ? '昨天' : '';

  const lead = period === '晚上' && dayDiff === 0 ? '今晚' : period === '晚上' && dayDiff === 1 ? '明晚' : `${day}${period}`;

  return `${lead} ${bjHm(ms)}`;
}

// ── 4. 行星（轨道根数法，Schlyter 版；d 从 1999-12-31 0 点起算） ─────────────
const ELEMENTS = {
  水星: { N: [48.3313, 3.245_87e-5], i: [7.0047, 5e-8], w: [29.1241, 1.014_44e-5], a: 0.387_098, e: [0.205_635, 5.59e-10], M: [168.6562, 4.092_334_436_8] },
  金星: { N: [76.6799, 2.4659e-5], i: [3.3946, 2.75e-8], w: [54.891, 1.383_74e-5], a: 0.723_33, e: [0.006_773, -1.302e-9], M: [48.0052, 1.602_130_224_4] },
  火星: { N: [49.5574, 2.110_81e-5], i: [1.8497, -1.78e-8], w: [286.5016, 2.929_61e-5], a: 1.523_688, e: [0.093_405, 2.516e-9], M: [18.6021, 0.524_020_776_6] },
  木星: { N: [100.4542, 2.768_54e-5], i: [1.303, -1.557e-7], w: [273.8777, 1.645_05e-5], a: 5.202_56, e: [0.048_498, 4.469e-9], M: [19.895, 0.083_085_300_1] },
  土星: { N: [113.6634, 2.3898e-5], i: [2.4886, -1.081e-7], w: [339.3939, 2.976_61e-5], a: 9.554_75, e: [0.055_546, -9.499e-9], M: [316.967, 0.033_444_228_2] }
};
const PLANET_NAMES = Object.keys(ELEMENTS);
const lin = (pair, d) => pair[0] + pair[1] * d;

function kepler(M, e) {
  let E = M + e * DEG * sin(M) * (1 + e * cos(M));

  for (let i = 0; i < 10; i++) {
    const dE = (E - e * DEG * sin(E) - M) / (1 - e * cos(E));

    E -= dE;

    if (Math.abs(dE) < 1e-6) break;
  }

  return E;
}

function helioXYZ(name, d) {
  const el = ELEMENTS[name];
  const N = lin(el.N, d), inc = lin(el.i, d), w = lin(el.w, d), e = lin(el.e, d), M = norm360(lin(el.M, d));
  const E = kepler(M, e);
  const xv = el.a * (cos(E) - e);
  const yv = el.a * Math.sqrt(1 - e * e) * sin(E);
  const r = Math.hypot(xv, yv);
  const vw = atan2(yv, xv) + w;
  let x = r * (cos(N) * cos(vw) - sin(N) * sin(vw) * cos(inc));
  let y = r * (sin(N) * cos(vw) + cos(N) * sin(vw) * cos(inc));
  let z = r * sin(vw) * sin(inc);

  // 木星、土星互相拉扯，黄经差到一度左右，加上主要的几项
  if (name === '木星' || name === '土星') {
    const Mj = norm360(lin(ELEMENTS.木星.M, d)), Ms = norm360(lin(ELEMENTS.土星.M, d));
    let dLon = 0, dLat = 0;

    if (name === '木星') {
      dLon = -0.332 * sin(2 * Mj - 5 * Ms - 67.6) - 0.056 * sin(2 * Mj - 2 * Ms + 21) + 0.042 * sin(3 * Mj - 5 * Ms + 21) - 0.036 * sin(Mj - 2 * Ms) + 0.022 * cos(Mj - Ms) + 0.023 * sin(2 * Mj - 3 * Ms + 52) - 0.016 * sin(Mj - 5 * Ms - 69);
    } else {
      dLon = 0.812 * sin(2 * Mj - 5 * Ms - 67.6) - 0.229 * cos(2 * Mj - 4 * Ms - 2) + 0.119 * sin(Mj - 2 * Ms - 3) + 0.046 * sin(2 * Mj - 6 * Ms - 69) + 0.014 * sin(Mj - 3 * Ms + 32);
      dLat = -0.02 * cos(2 * Mj - 4 * Ms - 2) + 0.018 * sin(2 * Mj - 6 * Ms - 49);
    }

    const lon = atan2(y, x) + dLon;
    const lat = atan2(z, Math.hypot(x, y)) + dLat;
    const rr = Math.hypot(x, y, z);

    x = rr * cos(lat) * cos(lon);
    y = rr * cos(lat) * sin(lon);
    z = rr * sin(lat);
  }

  return { x, y, z, r: Math.hypot(x, y, z) };
}

// 星等（Schlyter 的经验式；土星的环不计，只用来排亮暗）
const MAG_BASE = {
  水星: (rs, fv) => -0.36 + 5 * Math.log10(rs) + 0.027 * fv + 2.2e-13 * fv ** 6,
  金星: (rs, fv) => -4.34 + 5 * Math.log10(rs) + 0.013 * fv + 4.2e-7 * fv ** 3,
  火星: (rs, fv) => -1.51 + 5 * Math.log10(rs) + 0.016 * fv,
  木星: (rs, fv) => -9.25 + 5 * Math.log10(rs) + 0.014 * fv,
  土星: (rs, fv) => -9 + 5 * Math.log10(rs) + 0.044 * fv
};

function planetPos(name, jd, sunP) {
  const d = jd - 2_451_543.5;
  const h = helioXYZ(name, d);
  const xs = sunP.dist * cos(sunP.lon), ys = sunP.dist * sin(sunP.lon);
  const xg = h.x + xs, yg = h.y + ys, zg = h.z;
  const eps = 23.4393 - 3.563e-7 * d;
  const ye = yg * cos(eps) - zg * sin(eps), ze = yg * sin(eps) + zg * cos(eps);
  const delta = Math.hypot(xg, yg, zg);
  const R = sunP.dist;
  const fv = acos((h.r * h.r + delta * delta - R * R) / (2 * h.r * delta)); // 相角
  const elong = acos((delta * delta + R * R - h.r * h.r) / (2 * delta * R)); // 离太阳的角距离
  const lonG = norm360(atan2(yg, xg));

  return { ra: norm360(atan2(ye, xg)), dec: atan2(ze, Math.hypot(xg, ye)), mag: MAG_BASE[name](h.r * delta, fv), elong, east: wrap180(lonG - sunP.lon) > 0 };
}

const PLANET_LOOK = {
  水星: '小小一点，只在日出前、日落后贴着地平线露一会儿',
  金星: '白亮白亮的，比所有星星都亮，一动不动',
  火星: '橘红色的亮点',
  木星: '很亮，淡黄白色，不眨眼',
  土星: '淡黄色，亮度平平，也不怎么眨眼'
};

// ── 5. 亮星表（J2000；名称、星座、赤经（时）、赤纬（度）、星等） ───────────
const STAR_ROWS = [
  ['天狼星', '大犬座', 6.7525, -16.716, -1.46], ['大角星', '牧夫座', 14.261, 19.182, -0.05], ['织女星', '天琴座', 18.6156, 38.784, 0.03],
  ['五车二', '御夫座', 5.2782, 45.998, 0.08], ['参宿七', '猎户座', 5.2423, -8.202, 0.13], ['南河三', '小犬座', 7.655, 5.225, 0.34],
  ['参宿四', '猎户座', 5.9195, 7.407, 0.5], ['牛郎星', '天鹰座', 19.8464, 8.868, 0.77], ['毕宿五', '金牛座', 4.5987, 16.509, 0.85],
  ['心宿二', '天蝎座', 16.4901, -26.432, 0.96], ['角宿一', '室女座', 13.4199, -11.161, 0.97], ['北河三', '双子座', 7.7553, 28.026, 1.14],
  ['北落师门', '南鱼座', 22.9608, -29.622, 1.16], ['天津四', '天鹅座', 20.6905, 45.28, 1.25], ['轩辕十四', '狮子座', 10.1395, 11.967, 1.35],
  ['弧矢七', '大犬座', 6.9771, -28.972, 1.5], ['昴星团', '金牛座', 3.7833, 24.1, 1.6], ['北河二', '双子座', 7.5767, 31.888, 1.58],
  ['参宿五', '猎户座', 5.4189, 6.35, 1.64], ['五车五', '金牛座', 5.4382, 28.608, 1.65], ['尾宿八', '天蝎座', 17.5601, -37.104, 1.62],
  ['参宿二', '猎户座', 5.6036, -1.202, 1.69], ['参宿一', '猎户座', 5.6793, -1.943, 1.77], ['天枢', '大熊座', 11.0621, 61.751, 1.79],
  ['玉衡', '大熊座', 12.9005, 55.96, 1.77], ['天船三', '英仙座', 3.4054, 49.861, 1.79], ['摇光', '大熊座', 13.7923, 49.313, 1.86],
  ['箕宿三', '人马座', 18.4029, -34.385, 1.85], ['尾宿五', '天蝎座', 17.6219, -42.998, 1.87], ['五车三', '御夫座', 5.9921, 44.948, 1.9],
  ['井宿三', '双子座', 6.6285, 16.399, 1.93], ['北极星', '小熊座', 2.5303, 89.264, 1.98], ['娄宿三', '白羊座', 2.1196, 23.463, 2],
  ['土司空', '鲸鱼座', 0.7265, -17.987, 2.04], ['候', '蛇夫座', 17.5822, 12.56, 2.08], ['帝', '小熊座', 14.8451, 74.156, 2.08],
  ['斗宿四', '人马座', 18.9211, -26.297, 2.05], ['五帝座一', '狮子座', 11.8177, 14.572, 2.14], ['参宿六', '猎户座', 5.7959, -9.67, 2.06],
  ['壁宿二', '仙女座', 0.1398, 29.091, 2.06], ['大陵五', '英仙座', 3.1361, 40.956, 2.1], ['天津一', '天鹅座', 20.3705, 40.257, 2.23],
  ['贯索四', '北冕座', 15.5781, 26.715, 2.23], ['王良四', '仙后座', 0.6751, 56.537, 2.24], ['天璇', '大熊座', 11.0307, 56.382, 2.37],
  ['开阳', '大熊座', 13.3987, 54.925, 2.27], ['轩辕十二', '狮子座', 10.3328, 19.842, 2.28], ['房宿三', '天蝎座', 16.0056, -22.622, 2.32],
  ['室宿二', '飞马座', 23.0629, 28.083, 2.42], ['室宿一', '飞马座', 23.0794, 15.205, 2.49], ['王良一', '仙后座', 0.153, 59.15, 2.27],
  ['策', '仙后座', 0.9451, 60.717, 2.47], ['壁宿一', '飞马座', 0.2206, 15.184, 2.83], ['参宿三', '猎户座', 5.5334, -0.299, 2.23],
  ['天玑', '大熊座', 11.8972, 53.695, 2.44], ['天权', '大熊座', 12.2571, 57.033, 3.31]
];
export const STARS = Object.freeze(STAR_ROWS.map(([name, cons, ra, dec, mag]) => Object.freeze({ name, cons, ra, dec, mag })));

/** 简单岁差：J2000 → 此刻（二十来年差零点几度，认星够了） */
function starNow(st, jd) {
  const years = (jd - 2_451_545) / 365.25;
  const ra0 = st.ra * 15;
  const ra = ra0 + ((3.075 + 1.336 * sin(ra0) * tan(st.dec)) * 15 / 3600) * years;
  const dec = st.dec + ((20.04 * cos(ra0)) / 3600) * years;

  return { ra, dec };
}

// 认得出的星座 / 星群：stars 是成员，need 是至少几颗在地平线上 10° 以上才算"认得出"，prio 是显眼程度
const CONS = [
  { name: '夏季大三角', stars: ['织女星', '牛郎星', '天津四'], need: 3, prio: 6, hint: '织女、牛郎、天津四三颗亮星连成一个大三角，夏天夜里最显眼' },
  { name: '猎户座', stars: ['参宿四', '参宿七', '参宿五', '参宿六', '参宿一', '参宿二', '参宿三'], need: 4, prio: 6, hint: '三颗星排成一线的「腰带」，上头一颗发红的参宿四，下头一颗蓝白的参宿七' },
  { name: '天蝎座', stars: ['心宿二', '尾宿八', '房宿三', '尾宿五'], need: 2, prio: 6, hint: '一颗红彤彤的心宿二，后面拖着弯弯的蝎子尾巴' },
  { name: '冬季大三角', stars: ['参宿四', '天狼星', '南河三'], need: 3, prio: 5, hint: '参宿四、天狼星、南河三连成的大三角' },
  { name: '北斗七星', stars: ['天枢', '天璇', '天玑', '天权', '玉衡', '开阳', '摇光'], need: 5, prio: 4, hint: '七颗星连成一把大勺子' },
  { name: '金牛座', stars: ['毕宿五', '昴星团', '五车五'], need: 2, prio: 4, hint: '橘红色的毕宿五，旁边挤成一小团的是昴星团' },
  { name: '狮子座', stars: ['轩辕十四', '轩辕十二', '五帝座一'], need: 2, prio: 4, hint: '像一把反过来的镰刀，刀尖是轩辕十四' },
  { name: '飞马座四边形', stars: ['室宿一', '室宿二', '壁宿二', '壁宿一'], need: 4, prio: 4, hint: '秋天夜里一个大大的方框' },
  { name: '双子座', stars: ['北河二', '北河三', '井宿三'], need: 2, prio: 3, hint: '两颗亮星并排，像一对双胞胎' },
  { name: '仙后座', stars: ['王良四', '王良一', '策'], need: 3, prio: 3, hint: '一个歪歪的「W」' },
  { name: '天鹅座', stars: ['天津四', '天津一'], need: 2, prio: 3, hint: '一个大十字，天津四是十字的尾巴' },
  { name: '御夫座', stars: ['五车二', '五车三'], need: 2, prio: 3, hint: '五车二是一颗亮得发黄的星' },
  { name: '大犬座', stars: ['天狼星', '弧矢七'], need: 2, prio: 3, hint: '天狼星是全天最亮的星' },
  { name: '春季大曲线', stars: ['摇光', '大角星', '角宿一'], need: 3, prio: 3, hint: '顺着北斗的勺柄划出一道弧线，先到大角星，再到角宿一' },
  { name: '英仙座', stars: ['天船三', '大陵五'], need: 2, prio: 2, hint: '天船三一带星星密密的' }
];

// ── 6. 银河：沿银道每隔 30° 取一点，看哪一段在天上最高 ─────────────────────
const GAL_POINTS = [[0, '人马座'], [30, '天鹰座'], [60, '天鹅座'], [90, '天鹅座'], [120, '仙后座'], [150, '英仙座'], [180, '御夫座'], [210, '双子座'], [240, '大犬座'], [270, '船尾座'], [300, '南十字座'], [330, '天蝎座']];

function galacticToEq(l) {
  const aG = 192.859_48, dG = 27.128_25, theta = 122.931_92;
  const dec = asin(cos(dG) * cos(theta - l));
  const ra = norm360(aG + atan2(sin(theta - l), -sin(dG) * cos(theta - l)));

  return { ra, dec };
}

// 各月银河的明暗（1~12 月）：夏天朝着银河中心，最亮；冬天朝外，淡
const MW_MONTH = [0, 0.25, 0.3, 0.3, 0.4, 0.6, 0.9, 1, 1, 0.8, 0.5, 0.4, 0.3];

// ── 7. 流星雨：极大日（月、日）、前后几天算"这几天"、每小时大概几颗 ─────────
const SHOWERS = [
  { name: '象限仪座流星雨', m: 1, d: 4, span: 2, zhr: 80, ra: 230, dec: 49, best: '后半夜到天亮前', hint: '来得急去得快，最盛的那几个钟头最多' },
  { name: '天琴座流星雨', m: 4, d: 22, span: 2, zhr: 18, ra: 271, dec: 34, best: '后半夜', hint: '不多，偶尔拖一道长尾巴' },
  { name: '宝瓶座η流星雨', m: 5, d: 6, span: 2, zhr: 30, ra: 338, dec: -1, best: '天亮前的一两个钟头', hint: '要等到快天亮才升得起来' },
  { name: '英仙座流星雨', m: 8, d: 12, span: 3, zhr: 100, ra: 48, dec: 58, best: '后半夜', hint: '夏天最热闹的一场，亮的多、拖尾长' },
  { name: '猎户座流星雨', m: 10, d: 21, span: 3, zhr: 20, ra: 95, dec: 16, best: '后半夜', hint: '流得快、不算多' },
  { name: '南金牛座流星雨', m: 11, d: 5, span: 3, zhr: 5, ra: 52, dec: 13, best: '半夜前后', hint: '偶尔有一颗特别亮的火流星' },
  { name: '狮子座流星雨', m: 11, d: 17, span: 2, zhr: 15, ra: 153, dec: 22, best: '后半夜', hint: '流得很快，不多，偶尔有亮的' },
  { name: '双子座流星雨', m: 12, d: 14, span: 3, zhr: 120, ra: 112, dec: 33, best: '半夜前后', hint: '一年里最热闹的一场，从傍晚就有，慢悠悠的亮流星' },
  { name: '小熊座流星雨', m: 12, d: 22, span: 1, zhr: 10, ra: 217, dec: 76, best: '后半夜', hint: '很稀，朝着北边看' }
];

/** 北京时间今天离某场流星雨极大差几天（负：还没到；正：已经过了）；不在前后 span 天内返回 null */
function meteorOf(now) {
  const bj = new Date(now + BJ);
  const today = Date.UTC(bj.getUTCFullYear(), bj.getUTCMonth(), bj.getUTCDate());
  let best = null;

  for (const sh of SHOWERS) {
    for (const y of [bj.getUTCFullYear() - 1, bj.getUTCFullYear(), bj.getUTCFullYear() + 1]) {
      const delta = Math.round((today - Date.UTC(y, sh.m - 1, sh.d)) / DAY);

      if (Math.abs(delta) <= sh.span && (!best || Math.abs(delta) < Math.abs(best.delta))) best = { sh, delta };
    }
  }

  return best;
}

// ── 8. 天光、云 ─────────────────────────────────────────────────────────────
// ── 2.5 真实季节（2026-11-10 老大）：太阳黄经算二十四节气，四季按立春立夏立秋立冬分，昼长按这儿的纬度算 ─────
const TERMS = Object.freeze(['春分', '清明', '谷雨', '立夏', '小满', '芒种', '夏至', '小暑', '大暑', '立秋', '处暑', '白露', '秋分', '寒露', '霜降', '立冬', '小雪', '大雪', '冬至', '小寒', '大寒', '立春', '雨水', '惊蛰']);
const PHENOLOGY = Object.freeze({
  春分: '海风还凉，岛上的草绿起来了', 清明: '常有雾，岛上开始开花', 谷雨: '春雨多，黄鱼快到汛期了', 立夏: '海水暖起来，开始有蝉试声', 小满: '湿气重了，紫菜收完了', 芒种: '梅雨快来了，闷',
  夏至: '白天最长，天亮得很早', 小暑: '出梅了，开始热', 大暑: '一年最热，海水也暖', 立秋: '早晚有一点点凉，白天还热', 处暑: '台风多的时候，开渔快了', 白露: '夜里凉了，开渔了',
  秋分: '昼夜一样长，天高云淡', 寒露: '候鸟开始往南过境', 霜降: '树叶开始黄，带鱼汛来了', 立冬: '北风起来，树叶一天比一天黄，带鱼正肥', 小雪: '海上风大，草都枯黄了', 大雪: '冷空气一波接一波，海鸥多了',
  冬至: '白天最短，太阳低低的', 小寒: '开始最冷的日子', 大寒: '一年最冷，早上地上有霜', 立春: '风还冷，太阳有点力气了', 雨水: '开始下毛毛雨', 惊蛰: '打春雷的时候，草冒芽了'
});
const SEASON_NAME = Object.freeze({ spring: '春', summer: '夏', autumn: '秋', winter: '冬' });

/** 此刻的季节：{ key, name, term, dayOfTerm, nextTerm, daysToNext, dayHours, phenology, text }。 */
export function seasonAt(nowRealMs = Date.now()) {
  const jd = jdOf(nowRealMs), { lon, dec } = sunPos(jd), i = Math.floor(lon / 15) % 24, perDay = 0.9856;
  const key = lon >= 315 || lon < 45 ? 'spring' : lon < 135 ? 'summer' : lon < 225 ? 'autumn' : 'winter';
  const cosH = (sin(-0.83) - sin(SKY_LAT) * sin(dec)) / (cos(SKY_LAT) * cos(dec)), dayHours = Math.round((2 * acos(cosH) / 15) * 10) / 10;
  const dayOfTerm = Math.floor((lon - i * 15) / perDay) + 1, daysToNext = Math.max(1, Math.ceil(((i + 1) * 15 - lon) / perDay)), term = TERMS[i], nextTerm = TERMS[(i + 1) % 24];
  const hm = `${Math.floor(dayHours)} 小时 ${Math.round((dayHours % 1) * 60)} 分`;

  return { key, name: SEASON_NAME[key], term, dayOfTerm, nextTerm, daysToNext, dayHours, phenology: PHENOLOGY[term], text: `${SEASON_NAME[key]}天，${term}第 ${dayOfTerm} 天，再过 ${daysToNext} 天${nextTerm}；白天 ${hm}；${PHENOLOGY[term]}` };
}

/** 云的样子：只说实际有的。 */
function cloudLook(w) {
  const p = Number(w?.cloudPct), code = Number(w?.code), from = w?.windDir ? `，从${w.windDir}边慢慢飘过来` : '';

  if (code === 45 || code === 48) return '雾把天都糊住了';
  if (w?.rain) return '低低的雨云压着';
  if (w?.cloudPct == null || !Number.isFinite(p)) return '';
  if (p < 10) return '天上干干净净，一丝云也没有';
  if (p < 30) return `几缕淡淡的卷云${from}`;
  if (p < 60) return `一团团白云${from}`;
  if (p < 85) return `云连成大片，中间漏着蓝天${from}`;

  return '满天都是云，灰白的一层';
}

const lightOf = (sunAlt) => (sunAlt > -6 ? 'day' : sunAlt > -12 ? 'twilight' : sunAlt > -18 ? 'dim' : 'dark');
const MAG_LIMIT = { day: -99, twilight: 0.7, dim: 2.1, dark: 3.5 }; // 各种天光下，看得见的最暗星等

function sunText(alt, dawn) {
  if (alt > 6) return '太阳高高挂着';
  if (alt > -0.83) return dawn ? '太阳刚出来不久' : '太阳快落山了';
  if (alt > -6) return dawn ? '天刚蒙蒙亮' : '太阳刚落下去，天边还亮着';
  if (alt > -12) return dawn ? '天快亮了，天边发青，只剩最亮的几颗星' : '黄昏，天还没黑透，最亮的几颗星刚冒出来';
  if (alt > -18) return dawn ? '天快亮了，星星开始变淡' : '天刚黑下来，星星一颗颗多起来';

  return '天黑透了';
}

function cloudOf(w) {
  const code = Number(w?.code);

  if (code === 45 || code === 48) return { kind: 'fog', blocked: true, say: '起雾了，云盖着', text: '起雾了，云盖着，看不见' };
  if (code >= 51 || w?.rain) return { kind: 'rain', blocked: true, say: '下着雨，云盖着', text: '下着雨，云盖着，看不见' };
  if (code === 3) return { kind: 'overcast', blocked: true, say: '阴天，云盖着', text: '阴天，云盖着，看不见' };
  if (code === 2) return { kind: 'partly', blocked: false, say: '有些云', text: '有些云，星月时隐时现' };

  return { kind: 'clear', blocked: false, say: '', text: '' };
}

// 2026-11-05 老大：「天上」卡加主人所在城市的天气（天气、气温、云、风、日出日落），跟月亮星星放一块。只整理 weatherState 给的，没有的项就不说。
const fmtNum = (v) => (v == null || v === '' || !Number.isFinite(Number(v)) ? null : Math.round(Number(v)));
const hourHm = (h) => { if (h == null || !Number.isFinite(Number(h))) return ''; const m = Math.round(Number(h) * 60); return `${String(Math.floor(m / 60)).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };
/** weatherState → { text, temp, wind, cloud, sun, line }；没有天气给 null。 */
export function weatherOf(w) {
  if (!w || typeof w !== 'object' || (!w.text && fmtNum(w.tempC) == null)) return null;

  const t = fmtNum(w.tempC), feels = fmtNum(w.feelsC), lo = fmtNum(w.tempMin), hi = fmtNum(w.tempMax), prob = fmtNum(w.rainProb);
  const temp = [t == null ? '' : `${t}℃${feels != null && feels !== t ? `（体感 ${feels}℃）` : ''}`, lo != null && hi != null ? `今天 ${lo}~${hi}℃` : '', prob != null ? `降水概率 ${prob}%` : ''].filter(Boolean).join('，');
  const wind = w.windDir && w.windLevel != null ? `${w.windDir}风 ${w.windLevel} 级` : '';
  const cloud = fmtNum(w.cloudPct) == null ? '' : `云量 ${fmtNum(w.cloudPct)}%`;
  const sr = w.sunriseHm || hourHm(w.sunrise), ss = w.sunsetHm || hourHm(w.sunset);
  const sun = sr && ss ? `日出 ${sr}，日落 ${ss}` : '';
  const now = `${w.text || ''}${w.rain && Number(w.precipMm) > 0 ? `，正在下（${w.precipMm} 毫米）` : ''}`;
  const humid = fmtNum(w.humidity) == null ? '' : `湿度 ${fmtNum(w.humidity)}%`;

  return { text: now, temp, wind, cloud, humid, sun, line: [now, temp, cloud, wind, humid, sun].filter(Boolean).join('；') };
}

// ── 9. 总装：此刻的天 ───────────────────────────────────────────────────────
const placed = (alt, az) => ({ alt: round1(alt), az: Math.round(az), dir: dirName(az), pos: posText(alt, az) });
const joinNames = (arr, sep = '、') => arr.join(sep);

/** 此刻的天上（结构化）。nowRealMs：真实的 UTC 毫秒；weather：weatherState 的结果（没有就当晴天）。 */
export function skyAt(nowRealMs = Date.now(), weather = null) {
  const now = Number.isFinite(Number(nowRealMs)) ? Number(nowRealMs) : Date.now();
  const jd = jdOf(now);
  const cloud = cloudOf(weather);

  // 太阳
  const sunP = sunPos(jd);
  const sunH = toHorizon(sunP.ra, sunP.dec, now);
  const light = lightOf(sunH.alt);
  const dawn = sunH.az < 180;
  const sun = { ...placed(sunH.alt, sunH.az), light, dawn, text: sunText(sunH.alt, dawn) };

  // 月亮
  const mh = moonHorizon(now);
  const { k: illum, psi } = moonIllum(sunP, mh.p);
  const elong = elongAt(now);
  const phase = phaseOf(elong);
  const age = (now - lastNewMoon(now)) / DAY;
  const fullAt = phaseTimeNear(180, now);
  const newAt = phaseTimeNear(0, now);
  const ev = moonEvents(now);
  const up = mh.alt > MOON_H0;
  const moonVisible = !cloud.blocked && up && (light === 'day' ? mh.alt >= 3 && illum > 0.04 && psi > 15 : mh.alt > 0);
  const glare = up && mh.alt > 5 ? illum : 0; // 月光亮不亮，会洗掉暗星

  // 能看到的星星
  let limit = MAG_LIMIT[light];

  if (glare > 0.8) limit = Math.min(limit, 1.2);
  else if (glare > 0.45) limit = Math.min(limit, 1.9);

  const starPos = new Map();
  const seen = [];

  for (const st of STARS) {
    const eq = starNow(st, jd);
    const h = toHorizon(eq.ra, eq.dec, now);

    starPos.set(st.name, { ...eq, ...h });

    if (h.alt >= 10 && st.mag <= limit) seen.push({ name: st.name, cons: st.cons, mag: st.mag, ...placed(h.alt, h.az), _ra: eq.ra, _dec: eq.dec });
  }

  seen.sort((a, b) => a.mag - b.mag);
  const seenNames = new Set(seen.map((s) => s.name));

  // 认得出的星座
  const constellations = [];

  for (const c of CONS) {
    const mem = c.stars.filter((n) => seenNames.has(n)).map((n) => starPos.get(n));

    if (mem.length >= c.need) {
      const mp = meanPos(mem);

      constellations.push({ name: c.name, hint: c.hint, count: mem.length, prio: c.prio, ...placed(mp.alt, mp.az) });
    }
  }

  constellations.sort((a, b) => b.prio - a.prio || b.alt - a.alt);

  // 行星
  const planets = PLANET_NAMES.map((name) => {
    const p = planetPos(name, jd, sunP);
    const h = toHorizon(p.ra, p.dec, now);
    const tooNear = p.elong < 12;
    const visible = light !== 'day' && h.alt >= 8 && !tooNear && p.mag <= limit + (name === '金星' || name === '木星' ? 1 : 0);
    const kind = name === '金星' || name === '水星' ? (p.east ? 'evening' : 'morning') : '';
    const tag = kind === 'evening' ? '（昏星）' : kind === 'morning' ? '（晨星）' : '';

    return { name, mag: round1(p.mag), up: h.alt > 0, visible, elong: Math.round(p.elong), kind, tag, look: PLANET_LOOK[name], ...placed(h.alt, h.az), _ra: p.ra, _dec: p.dec };
  }).sort((a, b) => Number(b.visible) - Number(a.visible) || a.mag - b.mag);

  // 月亮身边挨着谁（6° 以内的亮星或看得见的行星）
  const nearby = [...seen.filter((s) => s.mag < 1.7).map((s) => ({ name: s.name, ra: s._ra, dec: s._dec })), ...planets.filter((p) => p.visible).map((p) => ({ name: p.name, ra: p._ra, dec: p._dec }))]
    .map((o) => ({ name: o.name, sep: angSep(mh.p.ra, mh.p.dec, o.ra, o.dec) }))
    .filter((o) => o.sep < 6)
    .sort((a, b) => a.sep - b.sep)[0];

  const moon = {
    phaseName: phase.name, phaseText: phase.text, illum: Math.round(illum * 1000) / 1000, ageDays: round1(age),
    ...placed(mh.alt, mh.az), up, visible: moonVisible,
    rise: ev.rise?.at ?? null, set: ev.set?.at ?? null, riseHm: ev.rise ? bjHm(ev.rise.at) : '', setHm: ev.set ? bjHm(ev.set.at) : '',
    nextRise: ev.nextRise?.at ?? null, nextSet: ev.nextSet?.at ?? null,
    nextRiseAz: ev.nextRise ? Math.round(ev.nextRise.az) : null, nextSetAz: ev.nextSet ? Math.round(ev.nextSet.az) : null,
    fullAt: Math.round(fullAt), newAt: Math.round(newAt), nearText: nearPhaseText(fullAt, newAt, now), near: nearby?.name || ''
  };

  // 银河
  const bjMonth = new Date(now + BJ).getUTCMonth() + 1;
  let milkyWay = null;

  if (light === 'dark' && !cloud.blocked && glare < 0.3) {
    const pts = GAL_POINTS.map(([l, cons]) => { const eq = galacticToEq(l); const h = toHorizon(eq.ra, eq.dec, now);

 return { cons, ...h }; }).sort((a, b) => b.alt - a.alt);
    const top = pts[0];
    const level = MW_MONTH[bjMonth];
    const word = level >= 0.85 ? '银河最亮的季节，一条乳白色的光带从天上横过' : level >= 0.5 ? '银河淡淡的一条光带，看得出来' : '银河很淡，要眼睛适应了才勉强认得出';

    milkyWay = { level, ...placed(top.alt, top.az), cons: top.cons, text: top.alt >= 20 ? `${word}，最高的一段在${posText(top.alt, top.az)}，${top.cons}那一带` : `${word}，不过这会儿还贴得低` };
  }

  // 流星雨
  let meteor = null;
  const mt = meteorOf(now);

  if (mt) {
    const { sh, delta } = mt;
    const rh = toHorizon(sh.ra, sh.dec, now);
    const peak = `${String(sh.m).padStart(2, '0')}-${String(sh.d).padStart(2, '0')}`;
    const head = delta === 0 ? `今天是${sh.name}极大` : delta < 0 ? `${sh.name}再过 ${-delta} 天到极大` : `${sh.name}刚过极大 ${delta} 天`;
    const rate = sh.zhr >= 80 ? '好的时候一小时能数到二三十颗' : sh.zhr >= 15 ? '一小时也就几颗到十来颗' : '稀稀拉拉的';
    const rad = rh.alt > 5 ? `流星像是从${posText(rh.alt, rh.az)}散出来的` : '流星从地平线下面散出来，要等它升起来才多';
    const moonNote = glare > 0.45 ? '，不过月光太亮，只看得到最亮的几颗' : '';
    const good = light !== 'day' && !cloud.blocked && rh.alt > 5;

    meteor = { name: sh.name, peak, daysFromPeak: delta, zhr: sh.zhr, radiantUp: rh.alt > 5, good, brief: delta === 0 ? `今晚是${sh.name}极大` : `这几天有${sh.name}`, text: `${head}，${sh.best}最多，${rate}；${sh.hint}；${rad}${moonNote}` };
  }

  const sky = {
    at: now, lat: SKY_LAT, lon: SKY_LON,
    sun, moon, season: seasonAt(now), clouds: cloudLook(weather),
    stars: seen.slice(0, 24).map(({ _ra, _dec, ...s }) => s),
    constellations,
    planets: planets.map(({ _ra, _dec, ...p }) => p),
    milkyWay, meteor, cloud,
    weather: weatherOf(weather),
    blocked: cloud.blocked,
    light,
    visible: !cloud.blocked && light !== 'day'
  };

  sky.text = lookText(sky, now);

  return sky;
}

// ── 10. 说给她们听的话 ──────────────────────────────────────────────────────
/** 月亮这一句：什么相、此刻在哪、几点落（或几点升）、满月新月快到了没有 */
function moonSentence(sk, now) {
  const m = sk.moon;
  const head = `${m.phaseText}（亮着 ${Math.round(m.illum * 100)}%，月龄 ${m.ageDays.toFixed(1)} 天）`;
  let where = '';

  if (m.up) {
    where = `${sk.blocked ? '按理' : ''}这会儿挂在${m.pos}`;

    if (sk.sun.light === 'day' && !sk.blocked) where += m.visible ? '，白天也看得见，淡淡的一片白' : '，离太阳太近，白天看不见';
    if (m.near) where += `，身边挨着${m.near}`;
    if (m.nextSet) where += `；${clockWord(m.nextSet, now)} 从${edgeText(m.nextSetAz)}落下去`;
  } else {
    where = '这会儿还在地平线下面';

    if (m.nextRise) where += `，${clockWord(m.nextRise, now)} 从${edgeText(m.nextRiseAz)}升起来`;
  }

  return `${head}，${where}${m.nearText ? `；${m.nearText}` : ''}。`;
}

function lookText(sk, now) {
  const parts = [];
  const night = sk.light !== 'day';

  if (sk.blocked) {
    parts.push(`${sk.cloud.text}。`);
    parts.push(moonSentence(sk, now));

    if (sk.meteor && night) parts.push(`${sk.meteor.name}的日子（${sk.meteor.peak} 前后），可惜云盖着。`);

    return parts.join('');
  }

  if (!night) {
    parts.push(`${sk.blocked ? `${sk.cloud.say}，太阳在云后面（${sk.sun.pos}）` : `${sk.sun.text}，在${sk.sun.pos}`}${sk.clouds ? `；${sk.clouds}` : ''}。星星都藏在亮光后面了。`);
    parts.push(moonSentence(sk, now));

    if (sk.meteor) parts.push(`${sk.meteor.brief}，天黑了可以出去看。`);

    return parts.join('');
  }

  if (sk.cloud.kind === 'partly') parts.push('有些云，星月时隐时现。');

  parts.push(moonSentence(sk, now));

  const starBits = [];

  if (sk.stars.length > 0) {
    const s0 = sk.stars[0];
    const rest = sk.stars.slice(1, 4).map((s) => s.name);

    starBits.push(`亮星里${s0.name}（${s0.cons}）最显眼，在${s0.pos}${rest.length > 0 ? `，还有${joinNames(rest)}` : ''}`);
  }

  if (sk.constellations.length > 0) {
    const cs = sk.constellations.slice(0, 3);

    starBits.push(`认得出${joinNames(cs.map((c) => `${c.name}（在${c.pos}）`))}`, `${cs[0].name}：${cs[0].hint}`);
  }

  if (starBits.length > 0) parts.push(`${sk.light === 'twilight' ? '天还没全黑，' : ''}${starBits.join('；')}。`);
  else if (sk.light === 'twilight') parts.push('天还没黑透，星星还没冒出来。');

  const vp = sk.planets.filter((p) => p.visible);

  if (vp.length > 0) parts.push(`行星：${joinNames(vp.map((p) => `${p.name}${p.tag}在${p.pos}，${p.look}`), '；')}。`);

  const tail = [];

  if (sk.milkyWay) tail.push(sk.milkyWay.text);
  if (sk.meteor) tail.push(sk.meteor.text);

  if (tail.length > 0) parts.push(`${tail.join('；')}。`);

  return parts.join('');
}

/** 给 home 工具「看一眼」用的稍长一段（2~4 句：月亮、亮星和星座、行星、银河或流星雨）。 */
export function skyLook(nowRealMs = Date.now(), weather = null) {
  return skyAt(nowRealMs, weather).text;
}

function lineText(sk, now) {
  const m = sk.moon;

  if (sk.light === 'day') return `天上：${sk.blocked ? sk.cloud.say : `太阳在${sk.sun.pos}`}${sk.clouds ? `，${sk.clouds}` : ''}${m.visible ? `；白天的${m.phaseName}挂在${m.pos}，淡淡的一片白` : ''}。`;
  if (sk.blocked) return `天上：${sk.cloud.say}，月亮星星都看不见${m.up ? `（月亮其实在${m.pos}）` : ''}。`;

  const pieces = [];

  if (m.illum < 0.04) pieces.push('今晚没有月亮，星星多');
  else if (m.up) pieces.push(`${m.phaseName}挂在${m.pos}${m.near ? `，挨着${m.near}` : ''}`);
  else if (m.nextRise && m.nextRise - now < 10 * HOUR) pieces.push(`月亮${clockWord(m.nextRise, now)} 才升起`);

  const bright = sk.planets.find((p) => p.visible && p.mag < -1.2);

  if (sk.meteor?.good) pieces.push(sk.meteor.brief);
  else if (bright) pieces.push(`${bright.name}${bright.tag}在${bright.pos}，很亮`);

  if (sk.constellations.length > 0) pieces.push(`${sk.constellations[0].name}在${sk.constellations[0].pos}`);
  else if (sk.stars.length > 0) pieces.push(`${sk.stars[0].name}在${sk.stars[0].pos}，最亮`);

  let out = '天上：';

  for (const p of pieces) {
    const next = out === '天上：' ? `${out}${p}` : `${out}；${p}`;

    if (next.length > 76 && out !== '天上：') break;

    out = next;
  }

  return out === '天上：' ? '' : `${out}。`;
}

function hashStr(s) {
  let h = 5381;

  for (const ch of s) h = ((h * 33) ^ ch.codePointAt(0)) >>> 0;

  return h.toString(36);
}

/** 叫醒提示里那一句（不超过 80 字左右）：夜里说月亮和最显眼的一两样；白天看得见月亮才说，否则空。
 *  按半小时取整来算，所以同一个半小时里文字和 sig 都不变；sig 变了才是"天上变样了"。 */
export function skyLine(nowRealMs = Date.now(), weather = null) {
  const snap = Math.floor(Number(nowRealMs) / HALF) * HALF;
  const text = lineText(skyAt(snap, weather), snap);

  return { text, sig: text ? hashStr(text) : '' };
}
