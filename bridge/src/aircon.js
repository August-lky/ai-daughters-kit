// 2026-11-19 老大：灯室加一台迷你空调，夏冷冬热。
// 灯室四面是玻璃：白天有太阳就晒得发烫，冬天夜里冷得快，比别的屋跟着外面走得多。空调开了，屋里慢慢往设的温度走；关了，慢慢回到玻璃屋本来的温度。
// 遥控器放在灯室的小圆几上，人在灯室才按得到。状态存 共享/家/空调.json，两个人共用一台。
// 只给事实（几度、开没开、在制冷还是制热），冷不冷、开不开她们自己定。
import fs from 'node:fs';
import path from 'node:path';

export const AIRCON = Object.freeze({
  room: 'lamp',
  minC: 16, maxC: 30,
  set: Object.freeze({ auto: 24, cool: 26, heat: 22, fan: 24, dry: 25 }), // 第一次切到这个模式时的温度
  coolMax: 10, heatMax: 12, // 迷你的：最多比玻璃屋本来的温度低 10 度、高 12 度
  tauOnMin: 6, tauOffMin: 15, // 开了大约 6 分钟走一大半，关了 15 分钟回去一大半
});

const MODE_NAME = Object.freeze({ auto: '自动', cool: '制冷', heat: '制热', fan: '送风', dry: '除湿' });
const RUN_NAME = Object.freeze({ cool: '在制冷', heat: '在制热', fan: '只在送风', dry: '在除湿', off: '' });

const file = (root) => path.join(root, '共享', '家', '空调.json');
const num = (v, d) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : d);
const r1 = (v) => Math.round(v * 10) / 10;

export function readAircon(root) {
  try {
    const j = JSON.parse(fs.readFileSync(file(root), 'utf8'));

    return j && typeof j === 'object' ? j : {};
  } catch { return {}; }
}

/**
 * 玻璃屋本来（不开空调）的温度：比别的屋跟外面跟得紧（别的屋 0.2，这里 0.45），白天有太阳再晒高几度。
 * weather：共享/家/天气.json 那份（tempC、isDay、cloudPct）。
 */
export function glassRoomC(weather) {
  const w = weather && typeof weather === 'object' ? weather : {};
  const out = num(w.tempC, 15), sun = w.isDay ? 3.5 * (1 - Math.min(100, Math.max(0, num(w.cloudPct, 0))) / 100) : 0;

  return Math.min(36, Math.max(6, 21 + 0.45 * (out - 15) + sun));
}

const setOf = (ac) => num(ac?.setC, AIRCON.set[ac?.mode] ?? 24);

function autoRun(base, set) {
  if (base > set + 1) return 'cool';
  if (base < set - 1) return 'heat';

  return 'fan';
}

/** 这会儿真正在干什么：自动按屋里比设的温度高还是低来定；制冷降不了温、制热升不了温的时候只送风。 */
const RUN_OF = Object.freeze({ auto: autoRun, cool: (b, s) => (b > s ? 'cool' : 'fan'), heat: (b, s) => (b < s ? 'heat' : 'fan'), dry: () => 'dry' });

function runOf(ac, base) {
  if (!ac?.on) return 'off';

  return RUN_OF[ac.mode]?.(base, setOf(ac)) ?? 'fan';
}

/** 开着的时候屋里往哪个温度走（迷你的有劲儿上限）。 */
function targetOf(run, set, base) {
  if (run === 'cool') return Math.max(set, base - AIRCON.coolMax);
  if (run === 'heat') return Math.min(set, base + AIRCON.heatMax);
  if (run === 'dry') return base - 1; // 除湿顺带凉一点

  return base;
}

/** 从 fromC（开 / 关 / 调的那一刻的屋温）往 goal 走了 dt 分钟。 */
const settle = (from, goal, dtMin, tau) => r1(goal + (from - goal) * Math.exp(-dtMin / tau));

/**
 * 灯室现在多少度：{ roomC, baseC, run, on, mode, setC }。
 * 开着：从开的那会儿的温度往目标走；关了：从关的那会儿的温度回到玻璃屋本来的温度。
 */
export function lampClimate(ac, weather, now = Date.now()) {
  const base = glassRoomC(weather), a = ac && typeof ac === 'object' ? ac : {}, run = runOf(a, base), set = setOf(a);
  const from = num(a.fromC, base), dt = Math.max(0, now - num(a.at, now)) / 60e3, common = { mode: a.mode || 'auto', setC: set, baseC: r1(base) };

  if (!a.on) return { ...common, on: false, run: 'off', roomC: settle(from, base, dt, AIRCON.tauOffMin) };

  return { ...common, on: true, run, roomC: settle(from, targetOf(run, set, base), dt, AIRCON.tauOnMin), fan: run === 'fan', dry: run === 'dry' };
}

/** 「自动 24 度」「送风」 */
function modeText(mode, setC) {
  const name = MODE_NAME[mode] || mode;

  return mode === 'fan' ? name : `${name} ${setC} 度`;
}

/** 一句事实：「迷你空调开着（自动 24 度，这会儿在制冷），灯室里大约 25 度，外面 9 度」。 */
export function airconLine(ac, weather, now = Date.now()) {
  const c = lampClimate(ac, weather, now), out = num(weather?.tempC, null);
  let state = '迷你空调关着';

  if (c.on) {
    const busy = c.mode === 'fan' || c.mode === 'dry' ? '' : RUN_NAME[c.run], busyText = busy ? ['，这会儿', busy].join('') : '';

    state = `迷你空调开着（${modeText(c.mode, c.setC)}${busyText}）`;
  }

  const outside = out === null ? '' : `，外面 ${Math.round(out)} 度`;

  return `${state}，灯室里大约 ${Math.round(c.roomC)} 度${outside}`;
}

const MODE_WORDS = [['cool', /制冷|冷风|凉|降温/], ['heat', /制热|暖风|热风|取暖|升温|暖和/], ['dry', /除湿|抽湿/], ['fan', /送风|吹风|通风|只吹/], ['auto', /自动/]];
const CN_NUM = Object.freeze({ 一: 1, 两: 2, 二: 2, 三: 3, 四: 4, 五: 5 });

/** 「调高两度」「低一度」→ +2 / -1；没说就 0。 */
function stepOf(q) {
  const m = /([高低升降])\s*([一二两三四五1-5]?)\s*度?/.exec(q);

  if (!m) return 0;

  const n = CN_NUM[m[2]] ?? (Number(m[2]) || 1);

  return /[高升]/.test(m[1]) ? n : -n;
}

/** 遥控器上按了什么 → 按完以后的样子（不写盘）。 */
function pressed(q, cur) {
  if (/[关停]/.test(q) && !q.includes('开')) return { ...cur, on: false };

  const next = { ...cur, on: true }, mode = MODE_WORDS.find(([, re]) => re.test(q))?.[0];

  if (mode && mode !== next.mode) Object.assign(next, { mode, setC: AIRCON.set[mode] });
  if (!next.mode) Object.assign(next, { mode: 'auto', setC: AIRCON.set.auto });

  const deg = /(\d{2})(?:\.\d)?/.exec(q);

  if (deg) next.setC = Number(deg[1]);
  else if (!mode) next.setC = setOf(next) + stepOf(q);

  next.setC = Math.min(AIRCON.maxC, Math.max(AIRCON.minC, Math.round(setOf(next))));

  return next;
}

/** 「打开了，自动 24 度」「调成制冷 26 度（原来自动 24 度）」「关掉了」 */
function didText(cur, next) {
  if (!next.on) return cur.on ? '关掉了' : '本来就关着';
  if (!cur.on) return `打开了，${modeText(next.mode, next.setC)}`;

  return `调成${modeText(next.mode, next.setC)}（原来${modeText(cur.mode, cur.setC)}）`;
}

/**
 * 按遥控器（home action="aircon"，text 写怎么按）：开 / 关 / 制冷 / 制热 / 自动 / 送风 / 除湿 / 26度 / 调高一度 / 调低两度。
 * 不写 text 就是看一眼。人要在灯室（遥控器在小圆几上）。
 * 返回 { changed, line, state }。
 */
export function airconAction(root, who, text, { weather = null, here = '', now = Date.now() } = {}) {
  const q = String(text || '').trim(), cur = readAircon(root);

  if (!q) return { changed: false, line: `${airconLine(cur, weather, now)}。`, state: cur };
  if (here !== AIRCON.room) return { changed: false, line: `遥控器在灯室的小圆几上，人在灯室才按得到。现在${airconLine(cur, weather, now)}。`, state: cur };

  // 从这一刻的屋温接着走（开着调温度也是），不会跳
  const next = { ...pressed(q, cur), fromC: lampClimate(cur, weather, now).roomC, at: now, by: who };

  try {
    fs.mkdirSync(path.dirname(file(root)), { recursive: true });
    fs.writeFileSync(file(root), JSON.stringify(next, null, 2));
  } catch (error) { throw new Error(`遥控器没按上：${error.message}`); }

  return { changed: true, line: `滴的一声，迷你空调${didText(cur, next)}。${airconLine(next, weather, now)}。`, state: next };
}

/** 给 3D 和控制台：{ on, mode, run, setC, roomC }。 */
export function airconSnap(root, weather, now = Date.now()) {
  const c = lampClimate(readAircon(root), weather, now);

  return { on: c.on, mode: c.mode, run: c.run, setC: c.setC, roomC: c.roomC };
}
