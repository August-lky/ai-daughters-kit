// 耳朵听周围（2026-11-10 老大：海浪、海鸥、雨、雷、汽笛这些环境的声音都加上）。
//
// 每分钟算一遍「她现在听得见什么」，做法跟鼻子一样（src/organs/nose-organ.js）：
//   海浪：一直有，风越大、潮越满越响。
//   雨、雷：跟 共享/家/天气.json 走，真下雨才有雨声，雷阵雨天气码才有雷。
//   海鸥：白天、不下雨、风不大时一阵一阵的；有人刚喂过（户外日志 kind=gulls）就一直在叫。
//   汽笛：平均一天四回，起雾时船拉得勤。这是唯一不来自天气的，船是假定的。
//   2026-11-10 算声音那份搬到 public/home3d/ambient.js，3D 页面放的声音也用它，同一分钟是同一声；海上的事（过船、大雁、浪拍礁石）两边也一样听得到。
// 一阵一阵的声音按分钟数算，算出来是固定的，姐妹俩同一分钟听到的是同一声。
// 在哪听差很多：礁石滩、码头最响，屋里隔一层，塔底看鱼间泡在海面下，只有闷闷的浪声。
// 一直响的（海浪、雨）听久了会淡，换地方又听得出来；睡着了听得轻。
//
// 影子期：只记进 共享/耳朵/环境-<who>.jsonl，不进提示。11-21 跟身体和耳朵接激素一起给（校准清单第七节）。
// 所有系数都是看着常识定的，校准时再调。
import fs from 'node:fs';
import path from 'node:path';
import { HOUSE, HOME_DIR_NAME, readWhere, realOf, recentEvents, tideOf } from '../home.js';
import { adaptStep } from './nose-organ.js';
import { FED_MS, FELT_MIN, SOUNDS, THROUGH, outsideSounds, placeOf, soundsAround, soundsThen } from '../../public/home3d/ambient.js';
import { activeEvents } from '../../public/home3d/logic.js';
import { appendRow, num, readRows } from './organ-log.js';

export const EAR_VERSION = 1;
export const ambientLogFile = (root, who) => path.join(root, '共享', '耳朵', `环境-${who}.jsonl`);
export { FELT_MIN, SOUNDS, THROUGH, outsideSounds, placeOf, soundsAround, soundsThen };

const CONTINUOUS = Object.freeze(['海浪', '雨', '风', '蝉', '船声']); // 一直响的才会听惯
const ASLEEP_FELT = 0.3;
const HEARTBEAT_MS = 10 * 60e3;
const MINUTE = 60e3;

const r1 = (x) => Math.round(x * 10) / 10;

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; }
}

function feltNow(heard, adapted, asleep) {
  return Object.entries(heard)
    .map(([sound, level]) => ({ sound, level: r1(level), felt: r1(level * (1 - num(adapted[sound])) * (asleep ? ASLEEP_FELT : 1)) }))
    .sort((a, b) => b.felt - a.felt);
}

function defaultReaders(root) {
  return {
    where: (w) => readWhere(root, w),
    weather: () => readJson(path.join(root, HOME_DIR_NAME, '天气.json')),
    tide: (t) => tideOf(realOf(t)), // tick 给的是本机钟（快约 3 小时），潮和户外日志都按真实时间
    outdoorLog: (since) => readRows(path.join(root, HOME_DIR_NAME, '户外日志.jsonl'), { since: realOf(since), max: 100 }),
    real: realOf,
    events: (real, weather) => { try { return activeEvents(recentEvents(real, weather, 12), real).map((e) => e.model); } catch { return []; } },
  };
}

/**
 * 一个人的耳朵（影子）。tick() 每分钟一次：听到的变了（或者十分钟一次）记一行。
 * isAsleep () => 睡着没。绝不抛（出错走 onError）。
 */
export function createEar({ root, who, isAsleep = () => false, now = () => Date.now(), onError = () => {}, readers = {} } = {}) {
  const read = { ...defaultReaders(root), ...readers };
  let adapt = {};
  let last = { at: 0, logged: 0, sig: '', felt: new Set() };

  const hearNow = (t) => {
    const me = read.where(who) || {};
    const room = HOUSE.rooms[me.room] ? me.room : 'living';
    const fed = read.outdoorLog(t - FED_MS).some((r) => r.kind === 'gulls');

    const weather = read.weather(), real = read.real(t);

    return { room, heard: soundsAround({ room, weather, tide: read.tide(t), fed, now: t, real, events: read.events(real, weather) }) };
  };

  function tick() {
    try {
      const t = now();
      const { room, heard } = hearNow(t);
      const asleep = Boolean(isAsleep());
      const sounds = feltNow(heard, adapt, asleep);
      const steady = Object.fromEntries(Object.entries(heard).filter(([s]) => CONTINUOUS.includes(s)));

      adapt = adaptStep(adapt, steady, last.at ? Math.min(HEARTBEAT_MS, t - last.at) : 0);

      const felt = new Set(sounds.filter((s) => s.felt >= FELT_MIN).map((s) => s.sound));
      const onset = [...felt].filter((s) => !last.felt.has(s));
      const gone = [...last.felt].filter((s) => !felt.has(s));
      const sig = `${room}|${asleep}|${[...felt].sort().join(',')}`;
      let row = null;

      if (sig !== last.sig || t - last.logged >= HEARTBEAT_MS) {
        row = appendRow(ambientLogFile(root, who), { v: EAR_VERSION, at: t, who, room, place: placeOf(room), asleep, sounds, onset, gone });
        last.logged = t;
      }

      last = { ...last, at: t, sig, felt };

      return row;
    } catch (error) {
      onError(error);

      return null;
    }
  }

  return { tick, get adapt() { return { ...adapt }; } };
}

/** 两边进程起的时候调：每分钟一拍（定时器不拖住进程退出）。enabled=false 不起。返回 { tick, stop } 或 null。 */
export function startEarShadow({ root, who, isAsleep, enabled = true, intervalMs = MINUTE, onError = () => {} } = {}) {
  if (enabled === false || !root || !who) return null;

  try {
    const ear = createEar({ root, who, isAsleep, onError });
    const timer = setInterval(() => ear.tick(), intervalMs);
    timer.unref?.();
    ear.tick();

    return { tick: ear.tick, stop: () => clearInterval(timer) };
  } catch (error) {
    onError(error);

    return null;
  }
}
