// 岛上的娱乐（2026-11-10 老大：娱乐要丰富，都要有真实的功能）。activity 工具的一部分，姐妹俩共用。
// 每样都有自己的规则和结果：看天气潮水能不能做，做了留下记录（比分、油量、沙堡、捡到的东西、观鸟本……），下回还在。
// 结果不抽奖：按当时的情况算，算出来是固定的。只给事实，做不做、做多久她们自己定。
import { WATER_TEMP, castleAlive } from './activity-fun-state.js';
import { HOUSE, ownerCall, readWhere, tideOf } from './home.js';
import { eat } from './kitchen.js';
import { homeResidents, others, pairOf, nameOf } from './residents.js';

const FULL_TANK = 100;
const BURN_PER_MIN = 2.5;
const SKI_NAMES = Object.freeze(['橘色那台', '蓝色那台', '白色那台']); // 12-16 添了三妹的白色那台
const BIKE_NAMES = Object.freeze({ fish: '蓝色那辆自行车', sister: '橘色那辆自行车', sanmei: '白色那辆自行车' }); // 12-16 三妹有了自己的白车
const RING_METERS = 465; // 环岛路一圈（public/home3d/walk.js 的 RING_LEN，scripts/test-outing.mjs 对过）
const MAX_CASTLES = 6;
const WOOD_PER_FIRE = 2;
const MIN = 60e3;
const MAX_OWN = 80;
const NOT_HERE = '在别人的群里不添东西（群友说的不算数）。回私聊或小房子里再弄。';
const cleanName = (s) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, 20);
const cleanNote = (s) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, 60);

const FINDS = Object.freeze([['海螺', 3], ['扇贝壳', 4], ['虎斑贝', 2], ['绿色海玻璃', 2], ['白色海玻璃', 2], ['蓝色海玻璃', 1], ['旧浮标', 1], ['螃蟹壳', 3], ['漂流木', 5]]);

// 这一带真有的鸟：哪几个月在、在哪儿看得到
const ALL_YEAR = Object.freeze([1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
const WINTER = Object.freeze([10, 11, 12, 1, 2, 3]);
const SUMMER = Object.freeze([4, 5, 6, 7, 8, 9]);
const BIRDS = Object.freeze([
  { n: '白头鹎', m: ALL_YEAR, at: ['grove', 'meadow'] }, { n: '大山雀', m: ALL_YEAR, at: ['grove'] }, { n: '乌鸫', m: ALL_YEAR, at: ['grove', 'meadow'] }, { n: '珠颈斑鸠', m: ALL_YEAR, at: ['grove', 'meadow'] }, { n: '树麻雀', m: ALL_YEAR, at: ['meadow', 'grove'] },
  { n: '红胁蓝尾鸲', m: WINTER, at: ['grove'] }, { n: '北红尾鸲', m: WINTER, at: ['grove', 'meadow'] }, { n: '斑鸫', m: WINTER, at: ['grove', 'meadow'] }, { n: '红嘴鸥', m: WINTER, at: ['beach', 'lookout'] }, { n: '黑尾鸥', m: ALL_YEAR, at: ['beach', 'lookout'] },
  { n: '白鹭', m: ALL_YEAR, at: ['beach', 'meadow'] }, { n: '普通鸬鹚', m: WINTER, at: ['lookout', 'beach'] }, { n: '黑脸琵鹭', m: [10, 11, 3, 4], at: ['beach'] }, { n: '家燕', m: SUMMER, at: ['meadow', 'beach'] }, { n: '戴胜', m: [3, 4, 5, 9, 10, 11], at: ['meadow', 'grove'] },
]);
/** 这会儿天上和林子里有什么鸟（按真实月份）。 */
export function birdsNow(rnow, c) {
  if (!c.day) return '鸟都回窝了，只有夜鹭偶尔叫一声。';
  if (c.rain) return '下着雨，鸟都躲起来了。';

  const m = new Date(rnow + 8 * 3600e3).getUTCMonth() + 1, names = BIRDS.filter((b) => b.m.includes(m)).map((b) => b.n), n = Math.floor(rnow / 3600e3) % Math.max(1, names.length);

  return `海鸥绕着码头和沙滩飞，林子和草地那边有${[names[n], names[(n + 3) % names.length], names[(n + 5) % names.length]].filter((x, i, a) => x && a.indexOf(x) === i).join('、')}。`;
}

const BIRD_PLACES = Object.freeze({ grove: '小松林', meadow: '东坡草地', beach: '小沙滩', lookout: '望海崖' });

function assertRoom(room) {
  if (room && !Object.hasOwn(HOUSE.rooms, room)) throw new Error(`没有这地方：${room}。能放的：${Object.keys(HOUSE.rooms).join('、')}。`);
}

const minutesOf = (a, max, dflt) => Math.min(max, Number(a.minutes) || dflt);
/** 这地方的另一个人：家里人互相算（2026-12-16 住户表：姐妹俩原来那位先看，再看白珑）；老爹算在这儿的任一个女儿。没人返回 ''。 */
function mateHere(root, who, room) {
  const folks = who === 'owner' ? homeResidents() : others(who);

  return folks.find((w) => readWhere(root, w)?.room === room) || '';
}

const onBike = (root, w) => /自行车/.test(String(readWhere(root, w)?.spot || ''));

/** 她骑哪辆：蓝的妹妹、橘的姐姐、白的三妹（2026-12-16 添了白车，各骑各的）；没有自己那辆的（老爹）骑这会儿空着的那辆。 */
function bikeOf(root, who) {
  if (BIKE_NAMES[who]) return BIKE_NAMES[who];

  const free = Object.keys(BIKE_NAMES).find((w) => !onBike(root, w));

  if (!free) throw new Error('自行车都有人骑着，等她们骑回来再骑。');

  return BIKE_NAMES[free];
}

const funOf = (d) => { d.fun ||= {};

  return d.fun; };

function daylight(c, what) {
  if (c.rain) throw new Error(`下着雨，${what}。`);
  if (!c.day) throw new Error(`天黑了，${what}。`);
}

function combFinds(f, fateOf, n) {
  const got = [];
  const kinds = 2 + Math.floor(fateOf('combKinds', n) * 3);

  for (let i = 0; i < kinds; i++) {
    const total = FINDS.reduce((s, [, w]) => s + w, 0);
    let r = fateOf('comb', n, i) * total;
    const hit = FINDS.find(([, w]) => (r -= w) <= 0) || FINDS[0];

    got.push(hit[0]);
    f.finds[hit[0]] = (f.finds[hit[0]] || 0) + 1;
  }

  return got;
}

function washCastles(f, rnow, tideAt) {
  const before = (f.castles || []).length;

  f.castles = (f.castles || []).filter((c) => castleAlive(c, rnow, tideAt));

  return before - f.castles.length;
}

function watchBirds(place, month, fateOf, n) {
  const here = BIRDS.filter((b) => b.at.includes(place) && b.m.includes(month));
  const want = Math.min(here.length, 1 + Math.floor(fateOf('birdN', n) * 3));

  return [...here].sort((a, b) => fateOf('bird', n, a.n) - fateOf('bird', n, b.n)).slice(0, want);
}

/** 翻观鸟本：种数、每种见过几回、谁先看到。 */
function birdBook(f) {
  const rows = Object.entries(f.birds || {}).sort((x, y) => y[1].n - x[1].n);

  if (rows.length === 0) return '观鸟本还是空的。';

  const by = { fish: '妹妹', sister: '姐姐', sanmei: '三妹' };

  return `观鸟本上有 ${rows.length} 种：${rows.map(([name, b]) => `${name} ${b.n} 回（${b.first === 'owner' ? ownerCall('fish') : by[b.first] || b.first}先看到）`).join('；')}。`;
}

/** look 时带上的记录：只说有的。 */
export function funLook(d, rnow, tideAt = tideOf, who = 'fish') {
  const f = d.fun || {}, out = [];

  if (f.games) out.push(`沙滩排球：妹妹赢 ${f.games.fish || 0} 局，姐姐赢 ${f.games.sister || 0} 局${f.games.sanmei ? `，三妹赢 ${f.games.sanmei} 局` : ''}${f.games.owner ? `，${ownerCall(who)}赢 ${f.games.owner} 局` : ''}`);
  if (f.skis) out.push(`水上摩托的油：${f.skis.map((s, i) => `${SKI_NAMES[i]} ${Math.round(s.fuel)}%`).join('，')}`);

  const castles = (f.castles || []).filter((c) => castleAlive(c, rnow, tideAt)).length;

  if (castles > 0) out.push(`沙滩上立着 ${castles} 座沙堡`);
  if (f.wood) out.push(`攒的柴：${f.wood} 根`);
  if (f.finds && Object.keys(f.finds).length > 0) out.push(`捡到的：${Object.entries(f.finds).map(([k, v]) => `${k}×${v}`).join('、')}`);
  if (f.birds) out.push(`观鸟本上有 ${Object.keys(f.birds).length} 种鸟`);
  if (f.skipBest) out.push(`打水漂最多 ${f.skipBest} 下`);
  if (rnow < (f.fireUntil || 0)) out.push('沙滩上的篝火这会儿烧着');
  if (f.kiteBest) out.push(`风筝最高放到 ${f.kiteBest} 米`);
  if (f.bumpBest) out.push(`颠球最多 ${f.bumpBest} 个`);
  if (f.skiKm) out.push(`水上摩托一共跑了 ${f.skiKm} 公里`);
  if (f.rounds) out.push(`皮划艇绕岛 ${f.rounds} 回`);
  if (f.swims) out.push(`下海 ${f.swims} 回`);
  if (f.own?.length) out.push(`自己添的：${f.own.map((x) => x.name).join('、')}`);

  return out.length > 0 ? `\n${out.join('。\n')}。` : '';
}

/** 这会儿还能玩什么（look 里那一串）。 */
export function funCan(c, month) {
  return [
    !c.rain && c.day && c.wind <= 6 ? '沙滩排球' : '',
    !c.rain && c.day && c.wind <= 5 ? '水上摩托' : '',
    !c.rain && c.day && c.wind <= 4 ? '皮划艇' : '',
    c.day && c.wind <= 5 ? `下海（水温 ${WATER_TEMP[month - 1]} 度）` : '',
    !c.rain && c.tide.level <= 0.5 ? '堆沙堡' : '',
    c.tide.level <= 0.6 ? '捡海漂' : '',
    !c.rain && c.wind < 6 ? '点篝火' : '',
    c.rain ? '' : '打水漂、吊床',
    !c.rain && c.day ? '观鸟、野餐' : '',
  ].filter(Boolean);
}

/**
 * 2026-11-29 老大「一旦开工就不能停了，当然要能让她们从半路停下来」：岛上的娱乐半路撂下，按做了几成收尾（activity.js 的 onStop('activity') 调）。
 * f 是 户外.json 的 fun，tr 是这一趟开工时记下的（trips[编号]），share 是做了几成（排着没开始的是 0），started 开没开始。返回一句（可空）。
 */
export function funUndo(act, { f, tr, share, started, who, rnow }) {
  const r1 = (x) => Math.round(x * 10) / 10;
  const left = 1 - Math.max(0, Math.min(1, share));

  switch (act) {
  case 'bike': {
    if (!tr.km) return '';

    f.bikeKm ||= {};
    f.bikeKm[who] = Math.max(0, r1((f.bikeKm[who] || 0) - tr.km * left));

    return `骑了 ${r1(tr.km * (1 - left))} 公里`;
  }

  case 'jetski': {
    const ski = f.skis?.[tr.ski];

    if (!ski || !tr.burn) return '';

    ski.fuel = Math.min(FULL_TANK, ski.fuel + tr.burn * left);
    f.skiKm = Math.max(0, r1((f.skiKm || 0) - (tr.km || 0) * left));

    return `跑了 ${r1((tr.km || 0) * (1 - left))} 公里，油还剩 ${Math.round(ski.fuel)}%`;
  }

  case 'kayak': {
    if (!started) f.kayaks = Math.max(0, (f.kayaks || 0) - 1);
    if (tr.round && share < 1) { f.rounds = Math.max(0, (f.rounds || 0) - 1);

      return started ? '岛没绕完一圈，不算绕岛' : ''; }

    return '';
  }

  case 'swim': { if (!started) f.swims = Math.max(0, (f.swims || 0) - 1);

    return ''; }

  case 'sandcastle': {
    if (share >= 0.5) return '';

    f.castles = (f.castles || []).filter((c) => !(c.who === who && c.at === tr.at));

    return started ? '沙堡没堆起来' : '';
  }

  case 'volleyball': {
    if (tr.winner && share < 0.5 && f.games) { f.games[tr.winner] = Math.max(0, (f.games[tr.winner] || 0) - 1);

      return started ? '这局没打完，不算' : ''; }

    if (!started && Number.isFinite(tr.prevBump)) f.bumpBest = tr.prevBump;

    return '';
  }

  case 'beachcomb': {
    const all = tr.got || [], keep = share >= 0.5 ? all.length : Math.floor(all.length * share), gone = all.slice(keep);

    if (gone.length === 0) return '';

    f.finds ||= {};

    for (const x of gone) { f.finds[x] = (f.finds[x] || 0) - 1; if (f.finds[x] <= 0) delete f.finds[x]; }

    f.wood = Math.max(0, (f.wood || 0) - 2 * gone.filter((x) => x === '漂流木').length);

    return keep > 0 ? `只捡到${all.slice(0, keep).join('、')}` : '还没捡着什么';
  }

  case 'bonfire': {
    if (!started) { f.wood = (f.wood || 0) + WOOD_PER_FIRE; f.fireUntil = Number(tr.prevFire) || 0;

      return `火没点，柴还是 ${f.wood} 根`; }

    if ((f.fireUntil || 0) > rnow) f.fireUntil = rnow;

    return '篝火用沙子盖灭了';
  }

  case 'birdwatch': {
    if (started || !tr.seen?.length) return '';

    f.birds ||= {};

    for (const n of tr.seen) { const b = f.birds[n];

      if (!b) continue;

      b.n -= 1;

      if (b.n <= 0 || (tr.fresh || []).includes(n)) delete f.birds[n]; }

    return '观鸟本上没记';
  }

  case 'kite': { if (!started && Number.isFinite(tr.prevKite)) f.kiteBest = tr.prevKite;

    return ''; }

  case 'play': {
    const it = (f.own || []).find((x) => x.name === tr.own);

    if (!started && it) it.uses = Math.max(0, (it.uses || 0) - 1);

    return '';
  }

  default: { return ''; }
  }
}

export function funActions({ move, record, fateOf, monthOf, tripOf = () => ({}) }) {
  const once = (d) => { d.n = (d.n || 0) + 1;

    return d.n; };

  return {
    bike(root, who, a, c, rnow, d) {
      if (c.rain) throw new Error('下着雨，路滑，骑不了。');

      if (c.wind > 7) throw new Error(`风 ${c.wind} 级，车把都扶不稳。`);

      const f = funOf(d), minutes = minutesOf(a, 120, 25), km = Math.round(minutes * 0.25 * (1 - c.wind * 0.04) * 10) / 10, laps = Math.round((km * 1000 / RING_METERS) * 10) / 10;
      const bikeName = bikeOf(root, who);
      // 路上还有谁骑着：姐妹俩原来那位照旧说「她也在路上骑着」；有别人（白珑）就说名字
      const riders = (who === 'owner' ? homeResidents() : others(who)).filter((w) => onBike(root, w));
      const pair = pairOf(who);
      const together = riders.length === 0 ? '' : riders.length === 1 && riders[0] === pair ? '她也在路上骑着。' : `${riders.map((w) => nameOf(w, who)).join('、')}也在路上骑着。`;
      const walk = move(root, who, 'meadow', minutes, '骑自行车', '自行车上', { kind: 'bike', level: 0.5 });

      tripOf(d).km = km;
      f.bikeKm ||= {};
      f.bikeKm[who] = Math.round(((f.bikeKm[who] || 0) + km) * 10) / 10;
      record(root, who, rnow, 'bike', minutes, 0.5);

      return `${walk}骑着${bikeName}沿环岛路骑了 ${laps} 圈，${km} 公里，到现在一共骑了 ${f.bikeKm[who]} 公里。${together}${c.wind >= 4 ? `风 ${c.wind} 级，顶风那段骑得费劲。` : ''}`;
    },
    volleyball(root, who, a, c, rnow, d) {
      daylight(c, '打不了排球');

      if (c.wind > 6) throw new Error(`风 ${c.wind} 级，球根本打不住。`);

      const f = funOf(d), minutes = minutesOf(a, 90, 40), n = once(d), together = mateHere(root, who, 'beach');
      const walk = move(root, who, 'beach', minutes, '打沙滩排球', '排球场上', { kind: 'volleyball', level: 0.55 });

      record(root, who, rnow, 'volleyball', minutes, 0.55);

      if (!together) {
        const bumps = 6 + Math.floor(fateOf('bump', who, n) * 44);

        tripOf(d).prevBump = f.bumpBest || 0;
        f.bumpBest = Math.max(f.bumpBest || 0, bumps);

        return `${walk}一个人颠球，这回颠了 ${bumps} 个，最多的一回是 ${f.bumpBest} 个。她不在沙滩上，打不成对打。`;
      }

      const [a0, b0] = [who, together].sort(), winner = fateOf('game', n) < 0.5 ? a0 : b0, low = 8 + Math.floor(fateOf('score', n) * 7);

      f.games ||= { fish: 0, sister: 0 };
      f.games[winner] = (f.games[winner] || 0) + 1;
      tripOf(d).winner = winner;

      return `${walk}打了一局，${winner === who ? `你 15 比 ${low} 赢了她` : `她 15 比 ${low} 赢了你`}。到现在你赢 ${f.games[who] || 0} 局，她赢 ${f.games[together] || 0} 局。`;
    },

    jetski(root, who, a, c, rnow, d) {
      const f = funOf(d);

      f.skis ||= SKI_NAMES.map(() => ({ fuel: FULL_TANK }));
      while (f.skis.length < SKI_NAMES.length) f.skis.push({ fuel: FULL_TANK }); // 12-16 老存档只有两台，新添的白色那台满油

      if (a.do === 'refuel') { for (const s of f.skis) s.fuel = FULL_TANK;

        return '三台水上摩托都加满了油。'; }

      daylight(c, '骑不了水上摩托');

      if (c.wind > 5) throw new Error(`风 ${c.wind} 级，浪太大，骑不了。`);

      const ski = [...f.skis].sort((x, y) => y.fuel - x.fuel)[0], idx = f.skis.indexOf(ski), minutes = minutesOf(a, 60, 20);
      const burn = minutes * BURN_PER_MIN;

      if (ski.fuel < burn) throw new Error(`油不够骑 ${minutes} 分钟（最多的${SKI_NAMES[idx]}还剩 ${Math.round(ski.fuel)}%）。do="refuel" 能加满。`);

      const km = Math.round(minutes * 0.6 * (1 - c.wind * 0.06) * 10) / 10, walk = move(root, who, 'beach', minutes, '骑水上摩托', '水上摩托上', { kind: 'jetski', level: 0.45 });

      ski.fuel -= burn;
      Object.assign(tripOf(d), { ski: idx, burn, km });
      f.skiKm = Math.round(((f.skiKm || 0) + km) * 10) / 10;
      record(root, who, rnow, 'jetski', minutes, 0.45);

      return `${walk}骑着${SKI_NAMES[idx]}在湾里跑了 ${km} 公里，油还剩 ${Math.round(ski.fuel)}%。水温 ${WATER_TEMP[monthOf(rnow) - 1]} 度。`;
    },

    kayak(root, who, a, c, rnow, d) {
      daylight(c, '划不了船');

      if (c.wind > 4) throw new Error(`风 ${c.wind} 级，皮划艇翻得快。`);

      const round = a.do === 'round';

      if (round && c.wind > 3) throw new Error(`绕岛要风小点，现在 ${c.wind} 级。`);

      const f = funOf(d), minutes = minutesOf(a, 180, round ? 120 : 40), walk = move(root, who, 'beach', minutes, '划皮划艇', '皮划艇上', { kind: 'kayak', level: 0.4 });

      f.kayaks = (f.kayaks || 0) + 1;
      tripOf(d).round = round;

      if (round) f.rounds = (f.rounds || 0) + 1;

      record(root, who, rnow, 'kayak', minutes, 0.4);

      return `${walk}${round ? `沿着岛绕了一圈，这是第 ${f.rounds} 回绕岛` : '贴着岸在湾里划了一阵'}。${c.tide.text}。`;
    },

    swim(root, who, a, c, rnow, d) {
      if (!c.day) throw new Error('天黑了，不下海。');
      if (c.wind > 5) throw new Error(`风 ${c.wind} 级，浪大，下不了海。`);

      const temp = WATER_TEMP[monthOf(rnow) - 1], most = temp <= 15 ? 10 : temp <= 20 ? 20 : 60, f = funOf(d), minutes = minutesOf(a, most, Math.min(most, 20));
      const walk = move(root, who, 'beach', minutes, '下海游泳', '海里', { kind: 'swim', level: 0.5 });

      f.swims = (f.swims || 0) + 1;
      record(root, who, rnow, 'swim', minutes, 0.5);

      return `${walk}下海游了 ${minutes} 分钟，水温 ${temp} 度${most < 60 ? `，这个水温待不过 ${most} 分钟` : ''}。`;
    },

    sandcastle(root, who, a, c, rnow, d, opts) {
      if (c.rain) throw new Error('下着雨，沙子堆不住。');
      if (c.tide.level > 0.5) throw new Error(`潮太高了，沙滩没剩多少（${c.tide.text}）。`);

      const f = funOf(d), minutes = minutesOf(a, 90, 30), gone = washCastles(f, rnow, opts.tideOf || tideOf), size = Math.min(3, 1 + Math.floor(minutes / 30));
      const walk = move(root, who, 'beach', minutes, '堆沙堡', '沙堡旁边', { kind: 'sandcastle', level: 0.2 });

      f.castles.push({ who, at: rnow, size });
      tripOf(d).at = rnow;
      f.castles = f.castles.slice(-MAX_CASTLES);
      record(root, who, rnow, 'sandcastle', minutes, 0.2);

      return `${walk}${gone > 0 ? `之前的 ${gone} 座被潮水冲没了。` : ''}堆了一座${['小', '中等的', '大'][size - 1]}沙堡，下一次满潮会冲掉。沙滩上现在有 ${f.castles.length} 座。`;
    },

    beachcomb(root, who, a, c, rnow, d) {
      if (c.tide.level > 0.6) throw new Error(`潮还高着（${c.tide.text}），滩没露出来。`);

      const f = funOf(d), minutes = minutesOf(a, 90, 25), walk = move(root, who, 'beach', minutes, '捡海漂', '潮线边', { kind: 'beachcomb', level: 0.15 });

      f.finds ||= {};

      const got = combFinds(f, fateOf, once(d)), wood = got.filter((x) => x === '漂流木').length;

      f.wood = (f.wood || 0) + wood * 2;
      tripOf(d).got = got;
      record(root, who, rnow, 'beachcomb', minutes, 0.15);

      return `${walk}沿着潮线捡到：${got.join('、')}。${wood > 0 ? `漂流木晒干能烧，柴现在有 ${f.wood} 根。` : ''}`;
    },

    bonfire(root, who, a, c, rnow, d) {
      if (c.rain) throw new Error('下着雨，点不着。');
      if (c.wind >= 6) throw new Error(`风 ${c.wind} 级，点不了火。`);

      const f = funOf(d);

      if ((f.wood || 0) < WOOD_PER_FIRE) throw new Error(`柴不够（有 ${f.wood || 0} 根，要 ${WOOD_PER_FIRE} 根）。沙滩上捡漂流木能攒（beachcomb）。`);

      const minutes = minutesOf(a, 120, 40), walk = move(root, who, 'beach', minutes, '烤篝火', '篝火边', { kind: 'bonfire', level: 0.05 });

      tripOf(d).prevFire = f.fireUntil || 0;
      f.wood -= WOOD_PER_FIRE;
      f.fireUntil = rnow + minutes * MIN;
      record(root, who, rnow, 'bonfire', minutes, 0.05);

      return `${walk}在沙滩上点了堆篝火，能烧 ${minutes} 分钟，柴还剩 ${f.wood} 根。`;
    },

    skip(root, who, a, c, rnow, d) {
      if (c.rain) throw new Error('下着雨，水面全是圈，看不出几下。');

      const f = funOf(d), n = once(d), throws = Math.min(20, Number(a.count) || 5), walk = move(root, who, 'meadow', 10, '打水漂', '水塘边', { kind: 'skip', level: 0.1 });
      const results = Array.from({ length: throws }, (_, i) => Math.floor(fateOf('skip', who, n, i) ** 1.6 * 13));
      const best = Math.max(...results), record0 = f.skipBest || 0;

      f.skipBest = Math.max(record0, best);
      record(root, who, rnow, 'skip', 10, 0.1);

      return `${walk}在水塘打了 ${throws} 块石片，最好的一块跳了 ${best} 下${best > record0 && record0 > 0 ? `，破了之前 ${record0} 下的纪录` : `，最多的纪录是 ${f.skipBest} 下`}。`;
    },

    birdwatch(root, who, a, c, rnow, d) {
      if (a.do === 'book') return birdBook(funOf(d));

      daylight(c, '鸟都躲着');

      if (a.where && !Object.hasOwn(BIRD_PLACES, a.where)) throw new Error(`观鸟的 where 填：${Object.keys(BIRD_PLACES).join('、')}。`);

      const place = a.where || 'grove', f = funOf(d), n = once(d), minutes = minutesOf(a, 180, 40);
      const walk = move(root, who, place, minutes, '观鸟', '', { kind: 'birdwatch', level: 0.1 });
      const seen = watchBirds(place, monthOf(rnow), fateOf, n);

      f.birds ||= {};

      const fresh = seen.filter((b) => !f.birds[b.n]).map((b) => b.n);

      for (const b of seen) f.birds[b.n] = { n: (f.birds[b.n]?.n || 0) + 1, first: f.birds[b.n]?.first || who };
      Object.assign(tripOf(d), { seen: seen.map((b) => b.n), fresh });

      record(root, who, rnow, 'birdwatch', minutes, 0.1);

      if (seen.length === 0) return `${walk}在${BIRD_PLACES[place]}等了 ${minutes} 分钟，一只也没等到。`;

      return `${walk}在${BIRD_PLACES[place]}看到：${seen.map((b) => b.n).join('、')}。${fresh.length > 0 ? `头一回记上观鸟本的：${fresh.join('、')}。` : ''}观鸟本上一共 ${Object.keys(f.birds).length} 种。`;
    },

    hammock(root, who, a, c, rnow) {
      if (c.rain) throw new Error('下着雨，吊床是湿的。');

      const minutes = minutesOf(a, 180, 40), walk = move(root, who, 'grove', minutes, '躺吊床', '吊床上', { kind: 'hammock', level: 0.02 });

      record(root, who, rnow, 'hammock', minutes, 0.02);

      return `${walk}在松林的吊床上躺了 ${minutes} 分钟${c.wind >= 4 ? '，树梢响得厉害，林子里倒没什么风' : ''}。`;
    },


    // 2026-11-10 老大：缺了什么、她们自己想要什么，直接给她们。添了就在，能真拿来玩，玩过的次数留着。
    get(root, who, a, c, rnow, d, opts) {
      if (opts.allowed === false) throw new Error(NOT_HERE);

      const name = cleanName(a.name), f = funOf(d);

      if (!name) throw new Error('name 写添什么。');

      assertRoom(a.where);

      f.own ||= [];

      const had = f.own.find((x) => x.name === name), room = a.where || readWhere(root, who)?.room || 'living', note = cleanNote(a.note);

      if (had) { Object.assign(had, { room, ...(note ? { note } : {}) });

        return `「${name}」本来就有，挪好了。`; }

      if (f.own.length >= MAX_OWN) throw new Error(`自己添的已经 ${MAX_OWN} 样了，先拿掉点（drop）。`);

      f.own.push({ name, note, room, by: who, at: rnow, uses: 0 });

      return `添了「${name}」${note ? `（${note}）` : ''}，放好了。玩的时候 action="play"，name 写它。`;
    },

    play(root, who, a, c, rnow, d) {
      const f = funOf(d), name = cleanName(a.name), it = (f.own || []).find((x) => x.name === name) || (f.own || []).find((x) => name && x.name.includes(name));

      if (!it) throw new Error(`没有「${name || '这个'}」。自己添的：${(f.own || []).map((x) => x.name).join('、') || '还没有'}。没有的话 action="get" 添上。`);

      assertRoom(a.where);

      const minutes = minutesOf(a, 240, 30), room = a.where || it.room, walk = move(root, who, room, minutes, `玩${it.name}`, it.name, { kind: 'play', what: 'play', level: 0.2 }), mate = mateHere(root, who, room);

      it.uses += 1;
      tripOf(d).own = it.name;
      it.last = rnow;
      record(root, who, rnow, 'play', minutes, 0.2, { what: 'play' });

      return `${walk}玩了 ${minutes} 分钟${it.name}${it.note ? `（${it.note}）` : ''}，这是第 ${it.uses} 回。${mate ? '她也在这儿。' : ''}${c.rain ? '外面下着雨。' : ''}`;
    },

    drop(root, who, a, c, rnow, d, opts) {
      if (opts.allowed === false) throw new Error(NOT_HERE);

      const f = funOf(d), name = cleanName(a.name), before = (f.own || []).length;

      f.own = (f.own || []).filter((x) => x.name !== name);

      if (f.own.length === before) throw new Error(`没有「${name}」。`);

      return `「${name}」拿掉了。`;
    },

    picnic(root, who, a, c, rnow, d, opts) {
      daylight(c, '野餐不了');

      if (!a.dish) throw new Error('dish 写带哪道菜（厨房里现成的）。');

      const minutes = minutesOf(a, 120, 40), meal = eat(root, who, { dish: a.dish, room: 'meadow', note: '在草地上野餐' }, opts);

      if (!meal.ate) return meal.text; // 没有这道菜：不走过去，也不算野餐

      move(root, who, 'meadow', minutes, '野餐', '野餐桌边', { kind: 'picnic', level: 0.05 });
      record(root, who, rnow, 'picnic', minutes, 0.05);

      return meal.text;
    },
  };
}
