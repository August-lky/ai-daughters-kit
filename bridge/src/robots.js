// 扫地机器人（2026-11-28 老大「家里每一层都添加一个专属的扫地机器人」）：看鱼间、一楼、二楼、值班室、灯室各一台，各在自己那层的充电座上。
//
// · 每天按自己的钟点出去扫一遍（她们可以改钟点、关掉定时），也可以随时叫它扫、叫它回去（home action="robot"）。
// · 扫的时候一间屋一间屋按顺序扫，每间几分钟；电量一分钟掉一点，剩一成五就先回去充电。扫过的屋地上的灰去掉一大半（桌面、柜面它够不着，还得人擦）。
// · 不用定时器：每次读的时候按「这一趟什么时候出发、每间几分钟」算出它此刻在哪、在干什么（3D 家跟着画）；扫完那一刻才把灰记掉。
import fs from 'node:fs';
import path from 'node:path';
import { HOME_DIR_NAME, HOUSE, roomName, addHomeLineExtra, roomInText } from './home.js';

const FILE = '扫地机器人.json';
const MIN = 60e3, DAY = 86_400e3, BJ = 8 * 3600e3;
const OUTSIDE = new Set(['garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach', 'rooftop', 'terrace', 'porch', 'gallery']);
const FLOOR_NAME = { 0: '看鱼间', 1: '一楼', 2: '二楼', 3: '值班室', 4: '灯室' };
const DOCK = { 0: 'fishroom', 1: 'laundry', 2: 'reading', 3: 'watchRoom', 4: 'lamp' }; // 充电座在哪（跟 3D 家 plan-design 的「扫地机器人的充电座」同一处）
const DEFAULT_HM = { 0: '10:00', 1: '10:30', 2: '14:00', 3: '15:30', 4: '16:00' };
const RETURN_MIN = 2, DRAIN_PER_MIN = 0.006, CHARGE_PER_MIN = 0.01, KEEP = 0.15;
export const ROBOT_DUST_K = 0.6; // 扫一遍去掉多少灰（地面）

const fileOf = (root) => path.join(root, HOME_DIR_NAME, FILE);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

function writeJson(f, j) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(j, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

/** 这层要扫的屋（外头、露台、屋顶、外廊不扫）。 */
export function roomsOnFloor(floor) {
  return Object.entries(HOUSE.rooms).filter(([id, r]) => r.floor === floor && !OUTSIDE.has(id)).map(([id]) => id);
}

const minutesFor = (room) => Math.max(4, Math.min(14, Math.round((Number(HOUSE.rooms[room]?.area) || 20) / 4)));

function load(root) {
  const s = readJson(fileOf(root), null) || { robots: {} };

  for (const f of Object.keys(FLOOR_NAME)) s.robots[f] ||= { floor: Number(f), at: String(DEFAULT_HM[f]), auto: true, battery: 1, batteryAt: 0, run: null, lastDay: '' };

  return s;
}

const save = (root, s) => writeJson(fileOf(root), s);
const bjDay = (ms) => new Date(ms + BJ).toISOString().slice(0, 10);
const hmToday = (rnow, hm) => { const [h, m] = String(hm).split(':').map(Number); const d0 = Date.parse(`${bjDay(rnow)}T00:00:00Z`) - BJ;

 return d0 + (h * 60 + m) * MIN; };

/** 这一趟的安排：按顺序每间几分钟，电不够的话扫到哪算哪（剩一成五回去）。 */
function planRun(floor, startAt, battery) {
  const legs = [];
  let t = startAt, b = battery;

  for (const room of roomsOnFloor(floor)) {
    const m = minutesFor(room);

    if (b - m * DRAIN_PER_MIN < KEEP) break;

    legs.push({ room, from: t, to: t + m * MIN });
    t += m * MIN;
    b -= m * DRAIN_PER_MIN;
  }

  return { startAt, legs, backAt: t + RETURN_MIN * MIN, endBattery: Math.max(0, b - RETURN_MIN * DRAIN_PER_MIN), applied: [] };
}

/**
 * 读一台此刻的样子，顺手结账：到点的定时出发、扫完的屋把灰记掉（chores 的打扫记录往后挪）、回到座上开始充电。
 * 返回 { state, room, battery }（state：docked / cleaning / returning）。会改 r（调用方存盘）。
 */
function settle(root, r, rnow, applyDust) {
  // 定时：今天到点了、今天还没出去过、没在扫 → 按钟点出发（过了点很久才读到，从读到的时候算起，别一下子全扫完）
  if (r.auto && !r.run && r.lastDay !== bjDay(rnow)) {
    const due = hmToday(rnow, r.at);

    if (rnow >= due) { const t0 = Math.max(due, rnow - 30 * MIN), b0 = batteryAt(r, t0);

 r.battery = b0; r.batteryAt = t0; r.run = { ...planRun(r.floor, t0, b0), startBattery: b0 }; r.lastDay = bjDay(rnow); }
  }

  if (!r.run) return { state: 'docked', room: null, battery: batteryAt(r, rnow) };

  for (const leg of r.run.legs) {
    if (leg.to <= rnow && !r.run.applied.includes(leg.room)) { r.run.applied.push(leg.room); applyDust(leg.room, leg.to, leg.frac ?? 1); }
  }

  if (rnow >= r.run.backAt) { r.battery = r.run.endBattery; r.batteryAt = r.run.backAt; r.last = { at: r.run.backAt, rooms: r.run.applied.slice() }; r.run = null;

 return { state: 'docked', room: null, battery: batteryAt(r, rnow) }; }

  const leg = r.run.legs.find((l) => l.from <= rnow && rnow < l.to);
  const used = (rnow - r.run.startAt) / MIN * DRAIN_PER_MIN;
  const battery = Math.max(0, (r.run.startBattery ?? r.battery) - used);

  return leg ? { state: 'cleaning', room: leg.room, battery } : rnow < r.run.startAt ? { state: 'docked', room: null, battery: batteryAt(r, rnow) } : { state: 'returning', room: null, battery };
}

function batteryAt(r, rnow) {
  return Math.min(1, (Number(r.battery) || 0) + Math.max(0, rnow - (Number(r.batteryAt) || 0)) / MIN * CHARGE_PER_MIN);
}

/** 扫过一间屋：灰去掉一大半（跟 chores.js 同一份打扫记录）；frac 是这间扫了几成（半路叫回去的那间按扫了的时间折算）。 */
function dustApplier(root) {
  const f = path.join(root, HOME_DIR_NAME, '打扫.json');
  const s = readJson(f, null);

  if (!s?.rooms) return { apply: () => {}, flush: () => {} };

  let dirty = false;

  return {
    apply(room, at, frac = 1) {
      const r = s.rooms[room];

      if (!r) return;

      const period = (['kitchen', 'living', 'fishRoom', 'sisterRoom', 'sanmeiRoom', 'reading', 'lamp', 'watchRoom', 'hall', 'wc', 'bath'].includes(room) ? 7 : 20) * DAY;
      const d = Math.min(1, Math.max(0, at - Number(r.at)) / period);
      const k = ROBOT_DUST_K * Math.max(0, Math.min(1, Number(frac)));

      r.at = at - d * (1 - k) * period;
      r.robotAt = at;
      dirty = true;
    },
    flush() { if (dirty) writeJson(f, s); },
  };
}

/** 全部五台此刻的样子（3D 家、看家用），顺手结账并存盘。 */
export function robotsNow(root, rnow) {
  const s = load(root), d = dustApplier(root), out = [];

  for (const r of Object.values(s.robots)) {
    const v = settle(root, r, rnow, d.apply);

    out.push({ id: `r${r.floor}`, floor: r.floor, name: `${FLOOR_NAME[r.floor]}的扫地机器人`, state: v.state, room: v.room, battery: Math.round(v.battery * 100) / 100, dock: { room: DOCK[r.floor], spot: '扫地机器人的充电座' }, auto: r.auto, at: r.at, last: r.last || null });
  }

  d.flush();
  save(root, s);

  return out;
}

/** 认她说的是哪一台：说了楼层 / 屋名就那台，不说就是她在的这层。 */
function whichFloor(text, hereRoom) {
  const t = String(text || '');

  for (const [f, n] of Object.entries(FLOOR_NAME)) if (t.includes(n)) return Number(f);
  if (/一层/.test(t)) return 1;
  if (/二层/.test(t)) return 2;

  const named = roomInText(t);

  return HOUSE.rooms[named || hereRoom]?.floor ?? 1;
}

/**
 * home action="robot"（两边共用）：text 写哪台、干什么——「扫」「开始」让它现在出去扫，「回去」「停」叫它回座，「每天几点」改定时（HH:MM），
 * 「关定时」「开定时」，不写就是看看五台都在干什么。
 * 2026-11-29：「不扫了」「不用扫了」「别扫了」「先不扫」也是叫回去（它没在扫就说它本来就在座上，不会当成「出去扫」出发）。
 */
const STOP_RE = /回去|停|别扫|回座|回家|不扫|不用[^，。！？]{0,4}扫|不要[^，。！？]{0,2}扫|先不|叫回|收工|不用了/;

export function robotAction(root, who, text, { now = Date.now(), skewMs = 0, here = '' } = {}) {
  const rnow = now - skewMs, t = String(text || '').trim();
  const all = robotsNow(root, rnow);
  const show = (v) => `${v.name}：${v.state === 'cleaning' ? `在扫${roomName(v.room)}` : v.state === 'returning' ? '扫完了往充电座回' : '在充电座上'}，电量 ${Math.round(v.battery * 100)}%${v.auto ? `，每天 ${v.at} 自己出去扫` : '，定时关着'}`;

  if (!t || (/^看/.test(t) && !/^看鱼间/.test(t))) return all.map(show).join('\n'); // 2026-11-28 「看鱼间的扫一下」不是「看看」

  const floor = whichFloor(t, here), s = load(root), r = s.robots[floor];
  const hm = /(\d{1,2})[:：点](\d{2})?/.exec(t);

  if (/关.*定时|别自己|不用自己/.test(t)) { r.auto = false; save(root, s);

 return `${FLOOR_NAME[floor]}的扫地机器人定时关了，要它扫就叫它。`; }
  if (hm && /每天|定时|改到|改成/.test(t)) { r.at = `${String(Number(hm[1])).padStart(2, '0')}:${String(Number(hm[2] || 0)).padStart(2, '0')}`; r.auto = true; save(root, s);

 return `${FLOOR_NAME[floor]}的扫地机器人改成每天 ${r.at} 自己出去扫。`; }
  if (/开.*定时/.test(t)) { r.auto = true; save(root, s);

 return `${FLOOR_NAME[floor]}的扫地机器人定时开了，每天 ${r.at} 出去扫。`; }
  if (STOP_RE.test(t)) {
    const v = all.find((x) => x.floor === floor);

    if (!r.run || v?.state === 'docked') return `${FLOOR_NAME[floor]}的扫地机器人本来就在充电座上。`;
    if (v?.state === 'returning') return `${FLOOR_NAME[floor]}的扫地机器人已经扫完，在往充电座回了。`;

    const used = (rnow - r.run.startAt) / MIN * DRAIN_PER_MIN;
    // 正扫着的那间到这会儿为止：按扫了的时间折算去灰（frac），不当整间扫完
    r.run.legs = r.run.legs.filter((l) => l.from < rnow).map((l) => (l.to > rnow ? { ...l, to: rnow, frac: Math.round(((rnow - l.from) / Math.max(1, l.to - l.from)) * 1000) / 1000 } : l));
    r.run.backAt = rnow + RETURN_MIN * MIN;
    r.run.endBattery = Math.max(0, (r.run.startBattery ?? r.battery) - used - RETURN_MIN * DRAIN_PER_MIN);
    save(root, s);

    return `${FLOOR_NAME[floor]}的扫地机器人掉头回充电座了。`;
  }

  if (r.run) return `${FLOOR_NAME[floor]}的扫地机器人已经在扫了。`;

  const b = batteryAt(r, rnow);

  if (b < 0.3) return `${FLOOR_NAME[floor]}的扫地机器人电量只有 ${Math.round(b * 100)}%，在充电，过一阵再叫它。`;

  r.battery = b; r.batteryAt = rnow;
  r.run = { ...planRun(floor, rnow, b), startBattery: b };
  save(root, s);

  return `${FLOOR_NAME[floor]}的扫地机器人「嘀」一声从充电座上出发了，按顺序扫${r.run.legs.map((l) => roomName(l.room)).join('、')}，大概 ${Math.round((r.run.backAt - rnow) / MIN)} 分钟扫完回座。它只扫地，桌面柜面还得人擦。`;
}

// 看家时那一句：有在扫的才说
addHomeLineExtra((root, who, nowMs) => {
  try {
    const skew = Number(readJson(path.join(root, 'state', 'clock-skew.json'), {})?.skewMs) || 0;
    const busy = robotsNow(root, nowMs - skew).filter((v) => v.state === 'cleaning');
    const t = busy.length > 0 ? `${busy.map((v) => `${v.name}在扫${roomName(v.room)}`).join('；')}，嗡嗡的。` : '';

    return { text: t, sig: t };
  } catch { return { text: '', sig: '' }; }
});
