// 白珑（三妹，who='sanmei'）的身体、激素、睡眠（2026-12-16）。
//
// 老大：跟姐妹俩一样直接用上（不挂影子）。跟姐姐 sister/sister.mjs 用的是同一套模块：
//   激素（src/hormone-feed.js，含神经图）、身体五器官（src/body-shadow.js）、身体核心（src/physio/shadow.js）、
//   睡眠阶段（src/sleep-stages.js）、身上的感觉（src/body-felt.js）。参数按她自己那份（各模块里的 sanmei，2026-12-16 初值）。
// 状态都写在 sanmei/state/ 下（hormones-sanmei.*、body-sanmei.*、physio-sanmei.*、sleep-stages-sanmei.*、body-sleep-sanmei.json）。
//
// 进她提示的（blocks，每回合 buildPrompt 里拼在第一段后面）：
//   [我身上：……]   身上的感觉，变了才说（跟姐姐【身上】同一份，困也在这里面）；
//   [我刚醒：……]   睡醒后第一回合说一次：几点睡、几点醒、睡了多久、怎么醒的。睡在哪不说（她住哪间还没定）。
//
// 睡：2026-12-21 起她回话里写 sleep（「自然醒」「1小时」「到 15:30」，可带「回屋」「就在这儿」）就真睡下——跟大姐「去睡了：」
//   同一套解析和醒法（sister/sister.mjs sleepWhereOf / sleepUntilMs / naturalSleepRecord，睡前憋着先说一句 bedtimeBladderNote）。
//   兜底照旧：闲着（四十分钟没自己做事）又到了夜里或者身上困了，就算睡着。只算她自己说了话、做了事、自己醒来想事（noteActive）；
//   别人在说话、她看了没回，不算醒着（12-21 老大：她躺了两个多钟头，小房子隔几分钟一句，一直被当成醒着）。
//   身体睡够了（困意、褪黑素都下去了）、憋醒了、睡太久了就自己醒。
//
// 还没接进家里（住户表 movedIn:false、没有家里的工具）这段时间：三餐、喝水、上厕所、晚上冲澡她自己做不了，
//   身体会一直饿、渴、憋。先按点替她记一笔（auto:true 写进 共享/家/动静-sanmei.jsonl，只有她自己的身体读），
//   接进家以后自动停（isMovedIn）；config 的 body.autoCare=false 也能关。
// 2026-12-16 补齐（老大「大姐二姐都有的她都要有」）：心情推激素、激素推心情（state/mood-push-sanmei.json，qq_mood 读的那份）、
//   天气和兴趣进激素——跟大姐 sister.mjs 的 startHormoneTimers 同一组（见 createMoodLoop）。
// 出任何错只记一行日志，不影响她说话。号码不进日志。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createHormoneFeed, incomingHormoneEvents, sentHormoneEvent, createMoodPusher, moodHormoneEvent, createMoodFeel, weatherHormoneEvents, loadSisterInterests, HORMONE_REFRESH } from '../src/hormone-feed.js';
import { createMoodStore, moodPushFile } from '../src/mood.js'; // 2026-12-16 补齐：心情推激素、激素推心情（跟大姐 sister.mjs 那组定时一样）
import { residentBrain } from '../sister/qq-mcp-who.mjs';
import { startBodyShadow } from '../src/body-shadow.js';
import { startPhysioShadow } from '../src/physio/shadow.js';
import { startSleepStages } from '../src/sleep-stages.js';
import { startMindShadow } from '../src/mind-shadow.js'; // 2026-12-16 心智层（亲近、群里气氛、走神、熟能生巧），跟姐妹俩一样起一份，写 state/mind-sanmei.json
import { createBodyFelt, physioWake, readPhysioNow, sleepComfortOf, bodyMoodLevels, bedtimeBladderNote } from '../src/body-felt.js';
import { sleepWhereOf, isNaturalSleep, sleepUntilMs, naturalSleepRecord } from '../sister/sister.mjs'; // 2026-12-21 「去睡了」跟大姐同一套
import { fallAsleep } from '../src/home.js';
import { skewMs } from '../src/bj-time.js';
import { isMovedIn } from '../src/residents.js';

const WHO = 'sanmei';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const MIN = 60e3;
const HOUR = 60 * MIN;
const noop = () => {};

/** 睡和醒的门槛（2026-12-16 初值，往后看她自己）。 */
export const SANMEI_SLEEP = Object.freeze({
  idleMs: 40 * MIN, // 闲了这么久才可能睡着
  nightFrom: 23, nightTo: 6, // 北京时间：这段里闲着就睡
  dayFrom: 6, dayTo: 22, // 睡够了在这段里才自己醒（夜里睡够了接着睡到天亮）
  minSleepMs: 20 * MIN, // 刚睡下不算睡够
  napMaxMs: 90 * MIN, // 白天困了打个盹，最多这么久
  maxSleepMs: 11 * HOUR, // 睡再久也该醒了
  wokeToldMs: 3 * HOUR, // 醒了超过这么久才有回合，就不提「刚醒」了
  bladderAgainMs: 90 * MIN, // 2026-12-21 自己说睡的：憋醒一次后这么久不再按憋醒叫（跟大姐一样）
  restlessMinMs: 45 * MIN, restlessAgainMs: 2 * HOUR, // 睡得不舒服：睡满这么久才醒，醒过一次这么久不再按这个叫
});

/** 没接进家以前替她按点记的（北京时间，小时）。 */
export const SANMEI_AUTO_CARE = Object.freeze({
  meals: [{ id: 'b', at: 7.5, what: '白粥和鸡蛋' }, { id: 'l', at: 12, what: '米饭和家常菜' }, { id: 'd', at: 18, what: '米饭和家常菜' }],
  mealWindowH: 3, // 过了饭点这么久还没吃上（睡着）就不补了
  drinkEveryMs: 2 * HOUR,
  toiletMl: 300, // 膀胱到这么多就去一趟
  toiletGapMs: 30 * MIN,
  showerAt: 21.5, // 晚上冲澡
});

/** 她喜欢的（激素的兴趣词）：亮晶晶的东西、学问。 */
const INTERESTS = Object.freeze(['亮晶晶', '宝石', '水晶', '珍珠', '金子', '银饰', '首饰', '琉璃', '矿石', '星星', '月亮', '龙', '书', '历史', '天文', '博物馆']);

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

const bjOf = (hostMs, skew) => new Date(hostMs - skew + 8 * HOUR);

function bjHour(hostMs, skew) {
  const d = bjOf(hostMs, skew);

  return d.getUTCHours() + d.getUTCMinutes() / 60;
}

const bjDay = (hostMs, skew) => bjOf(hostMs, skew).toISOString().slice(0, 10);
const hm = (hostMs, skew) => bjOf(hostMs, skew).toISOString().slice(11, 16);
const inRange = (h, from, to) => (from <= to ? h >= from && h < to : h >= from || h < to);

function hoursText(ms) {
  const h = ms / HOUR;

  if (h < 0.75) return `${Math.max(1, Math.round(ms / MIN))} 分钟`;
  if (h < 1.25) return '一个来钟头';

  return `约 ${Math.round(h * 2) / 2} 小时`;
}

/**
 * 她的 key 里是谁：'owner' | 'sister'（大姐）| 'fish'（二姐）| 'group' | ''。roleOf(QQ) 由调用方给（号码不出这个函数）。
 * 2026-12-16 想念按人拆开：roleOf 分得出大姐 'sister'、二姐 'fish'；老的 roleOf 两位都给 'sister' 的照旧当大姐那格。
 */
const SIBS = new Set(['sister', 'fish']);
function targetOf(key, roleOf) {
  if (String(key).startsWith('group:')) return 'group';

  const m = /^private:(\d+)$/.exec(String(key));

  return m ? roleOf(m[1]) || '' : '';
}

/** 2026-12-16 回合里还要记的：到的时候已经记过激素的（标了 hx，见 incoming）不再记。拍一拍这类没走 incoming 的照旧在回合里记。 */
export const notYetRecorded = (fresh) => (Array.isArray(fresh) ? fresh : []).filter((m) => m && !m.hx);

/** 新来的消息 → 激素事件（她自己说的不算）。 */
export function incomingEvents(fresh, { isGroup = false, selfId = '', roleOf = () => '' } = {}) {
  const out = [];

  for (const m of fresh) {
    if (!m || String(m.uid) === String(selfId)) continue;

    const role = roleOf(String(m.uid)), text = String(m.text || '');

    out.push(...incomingHormoneEvents({ where: isGroup ? 'group' : 'private', isOwner: role === 'owner', isSister: SIBS.has(role), sib: SIBS.has(role) ? role : '', atMe: Boolean(m.toHer), nameMention: /白珑|三妹/.test(text), text })); // 12-16 大姐 / 二姐各进各的那格；@ / 回复她的算冲她来
  }

  return out;
}

/** 她在这里上一回之后说出去的 → 激素事件。seen：key → 记到的编号（第一次见只记位置，不翻旧账）。 */
export function sentEvents(seen, key, recent, { selfId = '', roleOf = () => '', house = false } = {}) {
  const mine = recent.filter((m) => m && String(m.uid) === String(selfId) && !m.silent && Number.isFinite(Number(m.n)));
  const lastN = mine.length > 0 ? Number(mine.at(-1).n) : 0;
  const had = seen.has(key), from = seen.get(key) || 0;
  const target = house ? 'house' : targetOf(key, roleOf);
  // 2026-12-16 老大：小房子算私聊——她在小房子说的话算跟家里人说（接的是她前面最近说话的那位；看不出就算大姐），一句只记一次
  const houseTarget = (m) => {
    const before = recent.filter((x) => x && Number(x.n) < Number(m.n) && String(x.uid) !== String(selfId) && !x.silent);
    const role = before.length > 0 ? roleOf(String(before.at(-1).uid)) : '';

    return role === 'owner' ? ['owner', ''] : ['sister', SIBS.has(role) ? role : 'sister'];
  };
  const eventOf = (m) => {
    const text = String(m.text || '');

    if (target === 'house') { const [t, sib] = houseTarget(m); return t === 'owner' ? sentHormoneEvent('owner', text) : sentHormoneEvent('sister', text, sib); }

    return SIBS.has(target) ? sentHormoneEvent('sister', text, target) : sentHormoneEvent(target, text);
  };

  seen.set(key, Math.max(from, lastN));

  return had ? mine.filter((m) => Number(m.n) > from).map(eventOf).filter(Boolean) : []; // 12-16 发给大姐 / 二姐只动那一位
}

/** 睡着时这一拍该不该醒：返回醒的说法，不醒是 ''。pw：physioWake 的结果。 */
export function wakeReason(sl, t, h, pw) {
  const S = SANMEI_SLEEP, slept = t - (Number(sl.since) || t);

  if (sl.mode === 'self') return selfWakeReason(sl, t, slept, pw); // 2026-12-21 她自己说睡的：跟大姐 sleepEndedNow 一样
  if (Number(sl.until) > 0) return t >= Number(sl.until) ? '睡够了，自己醒了' : ''; // 2026-12-16 控制台「让她睡」：睡到点就醒，没到不醒

  if (slept >= S.maxSleepMs) return '睡了很久，自己醒了';
  if (sl.mode === 'nap' && slept >= S.napMaxMs) return '眯了一会儿，自己醒了';
  if (slept < S.minSleepMs) return '';
  if (pw?.bladder) return '憋醒了';

  return pw?.rested && inRange(h, S.dayFrom, S.dayTo) ? '睡够了，自己醒了' : '';
}

const SLEEP_WHAT = { nap: '睡着了（白天眯一会儿', self: '睡着了（自己说要睡' };

/**
 * 2026-12-21 她自己说睡的那一觉什么时候醒（大姐 sister.mjs sleepEndedNow 同一个顺序）：憋醒（九十分钟内不重复）→ 睡得不舒服（睡满 45 分钟，两小时内不重复）
 * → 定了钟点 / 时长的到点醒 → 自然醒的：最短一小时、最长 maxUntil，中间看身体核心睡够了没（pw.rested）。会在 sl 上记憋醒、睡不安稳的时间。
 */
export function selfWakeReason(sl, t, slept, pw) {
  const S = SANMEI_SLEEP;

  if (pw?.bladder && t - (Number(sl.bladderWokeAt) || 0) > S.bladderAgainMs) { sl.bladderWokeAt = t; return '憋醒了'; }
  if (pw?.restless && slept >= S.restlessMinMs && t - (Number(sl.restlessWokeAt) || 0) > S.restlessAgainMs) { sl.restlessWokeAt = t; return '睡得不踏实，醒了'; }
  if (Number(sl.until) > 0) return t >= Number(sl.until) ? '到了自己定的时间，醒了' : '';
  if (t >= Number(sl.maxUntil || Infinity)) return '睡了很久，自己醒了';
  if (t < Number(sl.minUntil || 0)) return '';

  return pw?.rested ? '睡够了，自己醒了' : '';
}

/** 醒着时这一拍该不该睡：返回 'night' | 'nap' | ''。 */
export function sleepMode(idleMs, h, sleepy) {
  if (idleMs < SANMEI_SLEEP.idleMs) return '';
  if (inRange(h, SANMEI_SLEEP.nightFrom, SANMEI_SLEEP.nightTo)) return 'night';

  return sleepy ? 'nap' : '';
}

/** 这一拍按点该替她记的几笔（会改 care）：[[kind, extra]]。bladder：膀胱毫升（读不到给 0）。 */
export function careDue(care, { t, h, day, bladder = 0 }) {
  const C = SANMEI_AUTO_CARE, out = [];

  if (care.day !== day) Object.assign(care, { day, meals: [], shower: false });

  for (const m of C.meals.filter((x) => !care.meals.includes(x.id) && h >= x.at && h < x.at + C.mealWindowH)) {
    care.meals.push(m.id);
    out.push(['eat', { what: m.what }]);
  }

  if (t - (Number(care.drinkAt) || 0) >= C.drinkEveryMs) { care.drinkAt = t; out.push(['drink', { what: '水' }]); }

  if (bladder >= C.toiletMl && t - (Number(care.toiletAt) || 0) >= C.toiletGapMs) { care.toiletAt = t; out.push(['toilet', {}]); }

  if (!care.shower && h >= C.showerAt) { care.shower = true; out.push(['bath', { how: 'shower', minutes: 15, hair: Number(day.slice(-2)) % 2 === 1 }]); }

  return out;
}

/**
 * 起起来。opts：cfg（她的 config.json，读 hormones / body / physio / sleepStages / bodyFelt 的 enabled）、log、stateDir、root、clock（测试注入）。
 * 返回 { blocks(ctx), asleep(), tick(), stop() }；起不来也返回一个什么都不做的（blocks 给空数组）。
 */
export function startSanmeiBody(opts = {}) {
  try { return createSanmeiBody(opts); } catch (error) {
    try { opts.log?.('[身体] 没起来（不影响她）：', error?.message ?? error); } catch { /* 不管 */ }

    return { asleep: () => false, tick: noop, blocks: () => [], stop: noop, sleepFor: () => 0, wakeUp: () => false, forcedUntil: () => 0, judgeTouch: () => null, record: noop, incoming: () => false, lastWoke: () => null, moodTick: noop, noteActive: noop, sleepSelf: () => ({ slept: false }) };
  }
}

/** 家里存的天气（二姐的桥接每分钟写一次 共享/家/天气.json，weatherState 那个样子）；超过 2 小时的不算。 */
export function savedWeather(root, now = Date.now()) {
  const w = readJson(path.join(root, '共享', '家', '天气.json'), null);

  return w && typeof w === 'object' && now - (Number(w.at) || 0) < 2 * HOUR ? w : null;
}

/**
 * 2026-12-16 补齐（老大「大姐二姐都有的她都要有」）：心情和激素互相推（跟大姐 sister.mjs 的 startHormoneTimers 同一组）——
 *   心情推激素：她自己记的心情（脑子/最近/心情.json）→ moodHormoneEvent；心情时间线里新记的委屈 → createMoodFeel；
 *   激素推心情：createMoodPusher 每 5 分钟往 state/mood-push-sanmei.json 写一点推动量（qq_mood 那边读的就是这份，她自己写心情时并进去清零）；
 *   天气、日出日落进激素（读家里存的天气，不另外上网）；兴趣词：她的底子 + 自己写的 self.md、逛过的东西（一小时一次）。
 * 返回 { tick, interests }；feed 没开就什么都不做。
 */
function createMoodLoop({ root, stateDir, feed, asleep, onErr, now = () => Date.now() }) {
  if (!feed?.enabled) return { tick: noop, weather: noop, interests: noop };

  let B = null;

  try { B = residentBrain(root, WHO); } catch { B = null; }

  const mood = B ? createMoodStore({ file: B.mood, pushFile: moodPushFile(stateDir, WHO) }) : null;
  const feel = createMoodFeel({ persona: WHO });
  const pusher = createMoodPusher({ file: moodPushFile(stateDir, WHO), who: WHO, getLevels: () => feed.snapshot()?.levels ?? null,
    getBody: () => bodyMoodLevels(readPhysioNow(stateDir, WHO)), isAsleep: asleep, now, onError: onErr('心情推动') });
  const record = (ev) => { try { if (ev) feed.record(ev); } catch { /* 记不下就算了 */ } };

  return {
    tick() {
      try {
        const raw = mood?.readRaw();

        record(moodHormoneEvent(raw, now()));

        for (const e of feel.tick(raw)) record(e);
      } catch (error) { onErr('心情推动')(error); }

      pusher.tick();
    },
    weather() { for (const ev of weatherHormoneEvents(savedWeather(root, now()))) record(ev); },
    interests() {
      try {
        const own = B ? loadSisterInterests({ biliFile: '', selfFile: B.self, extraFiles: [path.join(B.days, '逛过的.jsonl')] }) : [];

        feed.setInterests([...new Set([...INTERESTS, ...own])]);
      } catch (error) { onErr('兴趣')(error); }
    },
  };
}

/** 激素、五器官、身体核心、睡眠阶段、身上的感觉，一样起一份（都是姐妹俩那套模块）。 */
function startOrgans({ cfg, stateDir, root, skew, asleep, sinceOf, onErr }) {
  // lv2 对齐数没写就先借姐姐那份（以姐姐为底），往后按她自己的回放再对。五感、说梗、读数层她还没有来源，不建。
  const lv2Live = cfg.hormones?.lv2Live || readJson(path.join(root, 'sister', 'config.json'), {})?.hormones?.lv2Live || null;
  let feed = null;

  try {
    feed = createHormoneFeed({ who: WHO, stateDir, skewMs: skew, asleep: asleep(), enabled: cfg.hormones?.enabled !== false, sisterName: '大姐', /* 12-16 想念按人拆开：原来那一格现在是大姐，二姐那格另叫 */
      interests: [...INTERESTS], senses: false, memeShy: false, brainReadout: false, lv2Live, onError: onErr('激素') });
  } catch (error) { onErr('激素')(error); }

  const snap = () => { try { return feed?.enabled ? feed.snapshot() : null; } catch { return null; } };

  const levels = () => snap()?.levels ?? null;
  const common = { who: WHO, stateDir, skewMs: skew, isAsleep: asleep };

  return {
    feed,
    felt: createBodyFelt(stateDir, WHO),
    parts: [
      startBodyShadow({ ...common, getLevels: levels, enabled: cfg.body?.enabled !== false, onError: onErr('五器官') }),
      startPhysioShadow({ ...common, root, getLevels: levels, enabled: cfg.physio?.enabled !== false, autoToilet: false, onError: onErr('身体核心') }),
      startSleepStages({ ...common, getComfort: () => sleepComfortOf(stateDir, WHO), getHormones: snap, sleepSince: sinceOf, enabled: cfg.sleepStages?.enabled !== false, onError: onErr('睡眠阶段') }),
      startMindShadow({ who: WHO, root, stateDir, skewMs: skew, enabled: cfg.mind?.enabled !== false, onError: onErr('心智层') }),
    ],
  };
}

export function createSanmeiBody({ cfg = {}, log = noop, stateDir = path.join(HERE, 'state'), root = ROOT, clock = () => Date.now(), intervalMs = 60e3, onSleep = noop } = {}) {
  const errs = new Map();
  const onErr = (tag) => (e) => { const n = errs.get(tag) || 0;

    errs.set(tag, n + 1);

    if (n < 5) log(`[身体] ${tag} 出错（不影响她）：`, e?.message ?? e); };

  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };

  const sleepFile = path.join(stateDir, `body-sleep-${WHO}.json`);
  const momentsFile = path.join(root, '共享', '家', `动静-${WHO}.jsonl`);
  const sl = { sleeping: false, since: 0, mode: '', woke: null, care: {}, ...readJson(sleepFile, {}) };
  sl.lastActive = Math.max(Number(sl.lastActive) || 0, clock()); // 刚起来不立刻睡
  const saveSleep = () => { try { writeJson(sleepFile, sl); } catch (error) { onErr('睡')(error); } };

  const asleep = () => Boolean(sl.sleeping);
  const { feed, felt, parts } = startOrgans({ cfg, stateDir, root, skew, asleep, sinceOf: () => sl.since || 0, onErr });
  const record = (ev) => { try { if (ev) feed?.record(ev); } catch { /* 记不下就算了 */ } };
  // 2026-12-16 补齐：心情 ⇄ 激素、天气和兴趣进激素（见 createMoodLoop）；跟大姐一样，激素开着才起
  const moodLoop = createMoodLoop({ root, stateDir, feed, asleep, onErr, now: clock });
  const loopTimers = [[() => moodLoop.tick(), HORMONE_REFRESH.moodMs], [() => moodLoop.weather(), HORMONE_REFRESH.weatherMs], [() => moodLoop.interests(), HORMONE_REFRESH.interestsMs]]
    .map(([fn, ms]) => { const h = setInterval(() => { try { fn(); } catch { /* 下回再说 */ } }, ms);

      h.unref?.();

      return h; });
  const loopFirst = setTimeout(() => { try { moodLoop.interests(); moodLoop.tick(); moodLoop.weather(); } catch { /* 下回再说 */ } }, 20e3);

  loopFirst.unref?.();

  function moment(kind, extra = {}) {
    try {
      fs.mkdirSync(path.dirname(momentsFile), { recursive: true });
      fs.appendFileSync(momentsFile, `${JSON.stringify({ at: clock(), kind, ...extra, auto: true })}\n`);
    } catch (error) { onErr('动静')(error); }
  }

  function setSleep(t, mode, why = '') {
    if (mode) Object.assign(sl, { sleeping: true, since: t, mode });
    else Object.assign(sl, { woke: { from: sl.since, at: t, why, told: false, mode: sl.mode }, sleeping: false, since: 0, mode: '', until: 0, minUntil: 0, maxUntil: 0, lastActive: t });

    record({ type: mode ? 'sleep' : 'wake' });
    const what = SLEEP_WHAT[mode] || '睡着了（夜里';

    log(`[身体] ${mode ? what : '醒了（' + why}，${hm(t, skew())}）`);
    saveSleep();

    if (mode) { try { onSleep(mode); } catch (error) { onErr('睡下')(error); } } // 2026-12-16 睡下了：夜里整理、做梦（sanmei/brain-tick.mjs）
  }

  /** 没接进家以前替她按点做的几样（见文件头）。 */
  function autoCare(t, s) {
    if (cfg.body?.autoCare === false || isMovedIn(WHO) || sl.sleeping) return;

    let bladder = 0;

    try { bladder = Number(readPhysioNow(stateDir, WHO)?.water?.bladder) || 0; } catch { bladder = 0; }

    sl.care ||= {};

    for (const [kind, extra] of careDue(sl.care, { t, h: bjHour(t, s), day: bjDay(t, s), bladder })) moment(kind, extra);

    saveSleep();
  }

  function tick() {
    try {
      const t = clock(), s = skew(), h = bjHour(t, s);

      if (sl.sleeping) { const why = wakeReason(sl, t, h, physioWake(stateDir, WHO));

        if (why) setSleep(t, '', why); } else {
        let sleepy = false;

        try { sleepy = felt.sleepy(); } catch { sleepy = false; }

        const mode = sleepMode(t - sl.lastActive, h, sleepy);

        if (mode) setSleep(t, mode);
      }

      autoCare(t, s);

      try { feed?.tick(); } catch (error) { onErr('激素')(error); }
    } catch (error) { onErr('一拍')(error); }
  }

  /** 有回合 = 醒着；睡醒后第一回合说一次怎么睡的。 */
  function wokeBlock(t, isSelf) {
    if (sl.sleeping) setSleep(t, '', isSelf ? '自己醒了' : '被消息叫醒了');

    const w = sl.woke, s = skew();
    let line = '';

    if (w && !w.told && t - w.at < SANMEI_SLEEP.wokeToldMs) { line = `[我刚醒：${hm(w.from, s)} 睡着的，${hm(w.at, s)} ${w.why}，睡了${hoursText(w.at - w.from)}]`; w.told = true; }

    saveSleep();

    return line;
  }

  const timer = setInterval(tick, intervalMs);
  timer.unref?.();
  setTimeout(tick, 15e3).unref?.();

  const sentSeen = new Map();
  let epoch = 0; // 换新会话 +1：身上的感觉在新会话里整份重说

  return {
    asleep,
    tick,
    /** 2026-12-16 补齐：别处（脑子：后台逛完了）记一笔激素事件。 */
    record,
    /**
     * 2026-12-16 消息一到就记激素（跟大姐 hormoneIncoming 一样：睡着时来的、没叫醒她的也算）。msg = { uid, text, toHer }；
     * isGroup：外面的群（小房子算私聊，给 false）。记上了返回 true——调用方在那条记录上标 hx，回合里 blocks 就不再记一遍。
     */
    incoming(msg, { isGroup = false, selfId = '', roleOf = () => '' } = {}) {
      if (!feed?.enabled || !msg) return false;

      try {
        const evs = incomingEvents([msg], { isGroup, selfId, roleOf });

        for (const ev of evs) record(ev);

        return evs.length > 0;
      } catch (error) { onErr('激素')(error);

        return false; }
    },
    /** 2026-12-16 补齐：最近一次醒（{ from, at, why, mode }，mode 是睡下时的 night / nap / told）；没睡过是 null。睡醒换会话用（brain-tick）。 */
    lastWoke: () => (sl.woke ? { ...sl.woke } : null),
    /** 测试用：心情 ⇄ 激素那组现在跑一遍。 */
    moodTick: () => { moodLoop.tick(); moodLoop.weather(); moodLoop.interests(); },
    /** 2026-12-16 控制台「让她睡」：睡 hours 小时（0.5～14），到点自己醒；有人找她照样醒（醒不醒由 sanmei.mjs 定）。 */
    sleepFor(hours) {
      const t = clock(), h = Math.min(14, Math.max(0.5, Number(hours) || 0));

      if (!sl.sleeping) setSleep(t, 'told');

      sl.until = t + h * HOUR;
      saveSleep();

      return sl.until;
    },
    /** 2026-12-21 她自己说了话、做了事、自己醒来想事：算醒着（别人说话她没回不算，调用方判）。 */
    noteActive(at = clock()) {
      if (sl.sleeping) return;

      sl.lastActive = Math.max(Number(sl.lastActive) || 0, at);
      saveSleep();
    },
    /**
     * 2026-12-21 她回话里写了 sleep：照大姐「去睡了：」那样真睡下。spec 跟大姐的写法一样（自然醒 / 1小时 / 90分钟 / 到 15:30，可带回屋 / 就在这儿 / 屋子名）。
     * 憋着先不睡，返回 { slept:false, note }（那句事实下一回合给她；十五分钟里再写一次就直接睡）。睡下返回 { slept:true, until, natural }。
     */
    sleepSelf(spec = '', { reason = '' } = {}) {
      const t = clock();

      if (sl.sleeping) return { slept: true, already: true };

      const note = cfg.bodyFelt?.enabled === false ? '' : bedtimeBladderNote(stateDir, WHO, { askedAt: sl.bedAskedAt, now: t });

      if (note) { sl.bedAskedAt = t; saveSleep(); log(`[身体] 睡前憋着，先跟她说一声，这回没睡下（${note}）`);

        return { slept: false, note }; }

      const sw = sleepWhereOf(String(spec || '').trim() || '自然醒');
      const until = isNaturalSleep(sw.spec) ? 0 : sleepUntilMs(sw.spec, t, skew());
      const rec = naturalSleepRecord(t, {});

      setSleep(t, 'self');
      Object.assign(sl, until ? { until, minUntil: 0, maxUntil: 0 } : { until: 0, minUntil: rec.minUntil, maxUntil: rec.until });
      saveSleep();
      const till = until ? '睡到 ' + hm(until, skew()) : '睡到自然醒（最短 1 小时，最长 14 小时）';

      log(`[身体] 去睡了，${till}`);

      try { fallAsleep(root, WHO, { where: sw.where, reason: `${spec}\n${reason}`.slice(0, 400), now: t }); } catch (error) { onErr('睡在哪')(error); }

      return { slept: true, until, natural: !until };
    },
    /** 2026-12-16 控制台「叫醒」：睡着就醒（返回本来睡没睡）。 */
    wakeUp(why = '被叫醒了') {
      const was = Boolean(sl.sleeping);

      if (was) setSleep(clock(), '', why);

      return was;
    },
    /**
     * 2026-12-16 睡着被碰（推、摇这些）：按睡眠阶段判醒不醒（跟大姐 sister.mjs 的触碰叫醒同一套：sleepStages.judge，再记一笔 stimulus）。
     * stim = { kind: 'touch', strength }。醒着、睡眠阶段关着返回 null（当没醒）；判醒了由调用方 wakeUp。
     */
    judgeTouch(stim = {}) {
      if (!sl.sleeping) return null;

      const ss = parts[2];
      const live = cfg.sleepStages?.enabled !== false && cfg.sleepStages?.live !== false;
      let verdict = null;

      try { verdict = live ? ss?.judge?.(stim) || null : null; } catch (error) { onErr('睡眠阶段')(error); }
      try { ss?.stimulus?.({ ...stim, actualWake: verdict?.wake === true }); } catch (error) { onErr('睡眠阶段')(error); }

      return verdict;
    },
    /** 控制台让她睡、还没到点：返回睡到几点（本机钟）；不是就 0。 */
    forcedUntil: () => (sl.sleeping && sl.mode !== 'self' && Number(sl.until) > clock() ? Number(sl.until) : 0), // 12-21 她自己说睡的不算（谁叫得醒照睡眠深浅判）
    /**
     * 这一回合要拼进她提示的几段（方括号、第一人称）。ctx：
     *   key、isGroup、isSelf、fresh（新来的消息：{ uid, text }）、recent（这里的记录：{ n, uid, text, silent }）、selfId、
     *   newSession、roleOf(QQ号) → 'owner' | 'sister'（大姐）| 'fish'（二姐）| ''（号码只在调用方和这里比，不落地）。
     */
    blocks({ key = '', isGroup = false, isSelf = false, fresh = [], recent = [], selfId = '', newSession = false, roleOf = () => '' } = {}) {
      const out = [];

      try {
        for (const ev of [...incomingEvents(notYetRecorded(fresh), { isGroup, selfId, roleOf }), ...sentEvents(sentSeen, key, recent, { selfId, roleOf, house: !isGroup && String(key).startsWith('group:') })]) record(ev); // 12-16 小房子算私聊

        out.push(wokeBlock(clock(), isSelf));

        if (newSession) epoch += 1;

        const body = String(felt.take({ key: 'main', sid: String(epoch), enabled: cfg.bodyFelt?.enabled !== false }) || '').replace(/^【身上】/, '').trim(); // 变了才说；困也在这里

        if (body) out.push(`[我身上：${body}]`);
      } catch (error) { onErr('提示')(error); }

      return out.filter(Boolean);
    },
    stop() {
      clearInterval(timer);
      clearTimeout(loopFirst);

      for (const h of loopTimers) clearInterval(h);

      for (const x of parts) { try { x?.stop?.(); } catch { /* 不管 */ } }
    },
  };
}
