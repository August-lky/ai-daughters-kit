// 身体层·影子记录（2026-10-30 老大批准；照 hormone-shadow.js 的样子）：脑电波 / 心率 / 长期负荷 / 精力 / 生病 五个器官，
// 每分钟一拍，只算、只记录，不改变她的任何行为，不调模型，不花钱，不写回激素。她看不到。
//
// 事件从哪来（不用在桥接 / 姐姐那边到处加调用，一行起起来就行）：
//   1. 激素影子日志 state/hormones-<who>.jsonl（hormone-feed 已经把收到消息、被 @、发出去、写了东西、睡 / 醒、
//      关键词认出来的被夸 / 被凶 / 被冷落 / 被安慰 / 撒娇……都记进去了，一分钟一行，只有类型和标签，没有原文）——
//      从上次读到的位置接着读新行，翻成身体层的事件；最后一行的 lv（困、专注、压力、委屈、被在乎……）当这一分钟的水平；
//   2. 工具 / 健康记录：
//      小鲸鱼 state/tool-calls.jsonl（用了工具、哪个出错、读谱）、state/token-usage.jsonl（想了一步、眼前对话多长）、
//              state/fish-health.json（模型报错 run、发不出去 send、QQ 断线 qq-down / 连上 qq-up）；
//      姐姐   sister/state/tool-errors.jsonl（出错的工具）、sister/state/usage.jsonl（一轮、对话多长）、
//              sister/state/sister.log（「叫 Claude 出错」「QQ 连接出错」）。
//   读的时候只认类型、时间、长度，不留任何原文、参数、号码、花费。超过 maxEventAgeMs（默认 10 分钟）的旧行跳过（重启后不把几小时的事一次压上来）。
//   第一次起：所有日志从文件末尾开始读（不回放历史）。
//   也可以直接 record(event) 喂身体层事件（见 body-common.js 的 BODY_EVENTS）。
//
// 写到哪：妹妹 state/body-fish.jsonl + body-fish.json；姐姐 sister/state/body-sister.jsonl + body-sister.json（stateDir 由调用方给）。
//   .json 是当前快照（含各器官的状态，重启接着算）；.jsonl 一分钟一行。
//   上限：当天的 .jsonl 换天时改名 body-<who>.<日期>.jsonl，单个超过 maxBytes（默认 4MB）另起一份，只留 keepDays（默认 30，2026-10-30 从 14 调大：校准日要回看完整两周）天。
//
// 时间：本机时钟比真实时间快约 3 小时；日志里 at 是本机 ISO，bj 是扣掉 skewMs() 的北京时间（跟激素日志一样）。

import fs from 'node:fs';
import path from 'node:path';
import * as arousal from './arousal.js';
import { BODY_EVENTS as E, num } from './body-common.js';
import * as brainwave from './brainwave.js';
import * as energy from './energy.js';
import { bjStamp } from './hormone-shadow.js';
import * as load from './load.js';
import * as sickness from './sickness.js';
import { skewMs as liveSkewMs } from './bj-time.js'; // 2026-11-06

const MIN = 60e3;

/** 两人的对话长度门槛（token 数，给生病反应的「对话太长」用；第一版猜的，靠记录校准）。 */
export const SESSION_LIMITS = Object.freeze({
  fish: { onset: 300e3, full: 700e3 }, // DSH 那边一段对话常在二三十万，到三十万以上才算重
  sister: { onset: 300e3, full: 700e3 }, // 11-26：姐姐换会话线抬到 30/32 万（跟妹妹一样），门槛跟着抬
  // 2026-12-16 初值，往后看她自己：白珑（Codex 会话），先照姐姐那档
  sanmei: { onset: 300e3, full: 700e3 },
});

// ── 事件翻译（纯函数，测试直接用）──────────────────────────────────────────────

const AP_TYPE = { praise: E.PRAISED, scold: E.SCOLDED, cold: E.COLD, comfort: E.COMFORTED, hush: E.HUSHED, interest: E.TOPIC, coquette: E.COQUETTE };
const WITH_FROM = new Set([E.PRAISED, E.SCOLDED, E.COLD, E.COMFORTED]);
const PASS = new Set([E.MENTIONED, E.NOVELTY, E.EXPLORED, E.CREATED, E.POSTED, E.SLEEP, E.WAKE, E.HUSHED, E.MISUNDERSTOOD, E.INTERRUPTED, E.PRAISED, E.SCOLDED, E.COLD, E.COMFORTED]);

/**
 * 激素日志的一行 → { events, levels, asleep, at }。
 * 群消息不逐条记，合成一条 group_burst { n }；ap 里的标签按这一分钟里谁来过消息定来源（妹妹 / 老大 / 群）。
 * tool_fail 不从这里拿（工具记录里有更细的）；send_fail 姐姐从这里拿（她没有别的来源），小鲸鱼从健康记录拿。
 */
export function eventsFromHormoneLine(row, { who = 'fish' } = {}) {
  if (!row || typeof row !== 'object') return { events: [], levels: null, asleep: undefined, at: 0 };

  const ev = Array.isArray(row.ev) ? row.ev : [];
  const from = ev.includes('msg_from_sister') ? 'sister' : ev.includes('msg_from_owner') ? 'owner' : 'group';
  const out = [];
  let group = 0;

  for (const t of ev) {
    switch (t) {
    case 'msg_from_owner': {
    out.push({ type: E.MSG, from: 'owner' });
    break;
    }

    case 'msg_from_sister': {
    out.push({ type: E.MSG, from: 'sister' });
    break;
    }

    case 'group_msg': {
    group += 1;
    break;
    }

    case 'sent_to_owner': {
    out.push({ type: E.SENT, to: 'owner' });
    break;
    }

    case 'sent_to_sister': {
    out.push({ type: E.SENT, to: 'sister' });
    break;
    }

    case 'sent_group': {
    out.push({ type: E.SENT, to: 'group' });
    break;
    }

    case 'send_fail': { if (who === 'sister') out.push({ type: E.SEND_FAIL });
 
    break;
    }

    default: { if (PASS.has(t)) out.push(WITH_FROM.has(t) ? { type: t, from } : { type: t });
    }
    }
  }

  if (group > 0) out.push({ type: E.GROUP_BURST, n: group });

  const have = new Set(out.map((e) => e.type));

  for (const k of Array.isArray(row.ap) ? row.ap : []) {
    const type = AP_TYPE[k];

    if (type && !have.has(type)) { out.push({ type, from }); have.add(type); }
  }

  const at = Date.parse(row.at) || 0;

  return { events: out, levels: row.lv && typeof row.lv === 'object' ? row.lv : null, asleep: typeof row.asleep === 'boolean' ? row.asleep : undefined, at };
}

const toolBase = (name) => String(name ?? '').split('__').pop();

/** 小鲸鱼 tool-calls.jsonl 的一行 → 事件（只看类型、工具名、成没成）。 */
export function eventsFromToolCall(row) {
  if (!row || typeof row !== 'object') return [];

  const name = toolBase(row.tool);

  if (row.type === 'call') {
    if (/^(music_score|douyin_score)$/.test(name)) return [{ type: E.SCORE_READ }];
    if (/^novel_section_done$/.test(name)) return [{ type: E.TOOL_CALL, n: 1 }, { type: E.CREATED, kind: 'novel' }];

    return [{ type: E.TOOL_CALL, n: 1 }];
  }

  if (row.type === 'result' && row.ok === false) return [{ type: E.TOOL_FAIL, n: 1 }];

  return [];
}

/** 小鲸鱼 token-usage.jsonl 的一行（k=turn）→ 想了一步 + 眼前对话多长。只用长度，不碰花费。 */
export function eventsFromFishTurn(row) {
  if (!row || row.k !== 'turn') return [];

  const tokens = num(row.b?.cacheHit) + num(row.b?.cacheMiss);

  return tokens > 0 ? [{ type: E.TURN, n: 1 }, { type: E.CONTEXT, tokens }] : [{ type: E.TURN, n: 1 }];
}

/** 小鲸鱼 fish-health.json 的一条 → 事件。 */
export function eventsFromFishHealth(item) {
  switch (item?.kind) {
    case 'run': { return [{ type: E.MODEL_ERROR }];
    }

    case 'send': { return [{ type: E.SEND_FAIL }];
    }

    case 'qq-down': { return [{ type: E.NET_DOWN }];
    }

    case 'qq-up': { return [{ type: E.NET_UP }];
    }

    default: { return [];
    }
  }
}

/** 姐姐 usage.jsonl 的一行 → 一轮 + 眼前对话多长。 */
export function eventsFromSisterUsage(row) {
  if (!row || typeof row !== 'object') return [];

  const tokens = num(row.ctxTokens);

  return tokens > 0 ? [{ type: E.TURN, n: 3 }, { type: E.CONTEXT, tokens }] : [{ type: E.TURN, n: 3 }]; // 姐姐一轮里通常想好几步，按 3 步算
}

/** 姐姐 tool-errors.jsonl 的一行 → 工具出错。 */
export function eventsFromToolError(row) {
  return row && typeof row === 'object' ? [{ type: E.TOOL_FAIL, n: 1 }] : [];
}

/** 姐姐 sister.log 的一行（「[ISO] 文字」）→ 事件和时间。只认两种。 */
export function eventsFromSisterLog(line) {
  const m = /^\[([^\]]+)\]\s*(.*)$/.exec(String(line ?? ''));

  if (!m) return { events: [], at: 0 };

  const at = Date.parse(m[1]) || 0;

  if (m[2].startsWith('叫 Claude 出错')) return { events: [{ type: E.MODEL_ERROR }], at };
  if (m[2].startsWith('QQ 连接出错')) return { events: [{ type: E.NET_GLITCH }], at };

  return { events: [], at };
}

// ── 读文件 ──────────────────────────────────────────────────────────────────

/**
 * 接着读一个只往后追加的文件。saved：上次的位置 { off }。第一次（没有位置）从末尾开始。
 * 文件变短（被轮转 / 瘦身）就从头读。一次最多读 maxRead 字节（落后太多就跳到末尾前 maxRead），只消费完整的行。
 */
export function readNewLines(file, saved, { maxRead = 512 * 1024 } = {}) {
  let size = 0;

  try { size = fs.statSync(file).size; } catch { return { lines: [], pos: saved || null }; }

  if (!saved || !Number.isFinite(saved.off)) return { lines: [], pos: { off: size } };

  let off = saved.off > size ? 0 : saved.off;

  if (size - off > maxRead) off = size - maxRead;
  if (size === off) return { lines: [], pos: { off } };

  const fd = fs.openSync(file, 'r');

  try {
    const buf = Buffer.alloc(size - off);
    fs.readSync(fd, buf, 0, buf.length, off);
    const last = buf.lastIndexOf(0x0a);

    if (last === -1) return { lines: [], pos: { off } };

    const text = buf.subarray(0, last + 1).toString('utf8');
    const lines = text.split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim());

    return { lines, pos: { off: off + last + 1 } };
  } finally { fs.closeSync(fd); }
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

function writeJsonAtomic(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

/** 两人各自的事件来源（文件路径 + 怎么翻）。stateDir：小鲸鱼 state/，姐姐 sister/state/。 */
export function defaultSources(who, stateDir) {
  const j = (f) => path.join(stateDir, f);
  // realTime：这一栏存的是真实时间（妹妹的 tool-calls.jsonl 是 realNow() 写的），换成本机钟再跟 nowHost 比（2026-11-06：原来差 3 小时，全被当成旧事扔了）
  const parseJson = (fn, timeKey, realTime = false) => (line) => {
    let row = null;

    try { row = JSON.parse(line); } catch { return { events: [], at: 0 }; }

    const t = row?.[timeKey];

    const at = typeof t === 'number' ? t : Date.parse(t) || 0;

    return { events: fn(row), at: at && realTime ? at + liveSkewMs() : at };
  };

  // 2026-12-16 白珑：她的程序不写这些日志（工具、用量、桥接健康），事件只从她的激素日志来（eventsFromHormoneLine），这里不给别的来源
  if (who === 'sanmei') return [];

  if (who === 'sister') {
    return [
      { key: 'toolErrors', file: j('tool-errors.jsonl'), parse: parseJson(eventsFromToolError, 'at') },
      { key: 'usage', file: j('usage.jsonl'), parse: parseJson(eventsFromSisterUsage, 't') },
      { key: 'log', file: j('sister.log'), parse: eventsFromSisterLog },
    ];
  }

  return [
    { key: 'toolCalls', file: j('tool-calls.jsonl'), parse: parseJson(eventsFromToolCall, 'time', true) },
    { key: 'turns', file: j('token-usage.jsonl'), parse: parseJson(eventsFromFishTurn, 't') },
    { key: 'health', file: j('fish-health.json'), snapshot: true, list: (o) => (Array.isArray(o?.events) ? o.events : []), parse: (item) => ({ events: eventsFromFishHealth(item), at: num(item?.at) }) },
  ];
}

// ── 记录器 ──────────────────────────────────────────────────────────────────

const ORGANS = { wave: brainwave, heart: arousal, load, energy, sick: sickness };

function freshOrgans(who, asleep) {
  return {
    wave: brainwave.createState(who, { asleep }),
    heart: arousal.createState(who),
    load: load.createState(who),
    energy: energy.createState(who),
    sick: sickness.createState(who),
  };
}

/**
 * 一拍：五个器官按顺序推进（纯函数，测试直接用）。
 * levels：激素水平（hormones 的 levels()，可以 null）；asleep：醒 / 睡；who：给对话长度门槛。返回新的 organs。
 * 顺序：先用上一拍的长期负荷算乘数 → 脑电波 → 心率（带乘数）→ 长期负荷（带心率的慢性推动、这一拍深睡了多久）→ 精力 → 生病。
 */
export function stepOrgans(organs, events, dtMin, { levels = null, asleep = false, who = 'fish' } = {}) {
  const L = levels || {};
  const m = load.multipliers(organs.load);
  const wave = brainwave.step(organs.wave, events, dtMin, { asleep, sleepy: L.sleepy, focus: L.focus, alert: L.alert });
  const heart = arousal.step(organs.heart, events, dtMin, { asleep, irritability: m.irritability, soothe: m.soothe, recovery: m.recovery });
  const loadSt = load.step(organs.load, events, dtMin, {
    stress: L.stress, grievance: L.grievance, security: L.security, satisfaction: L.satisfaction,
    arousalChronic: heart.chronic, asleep, deepMin: wave.lastTally?.delta ?? 0, irritability: m.irritability, soothe: m.soothe,
  });
  const en = energy.step(organs.energy, events, dtMin, { focus: L.focus, asleep, recovery: m.recovery, effort: 1 + (m.recovery - 1) * 0.5 });
  const sick = sickness.step(organs.sick, events, dtMin, { session: SESSION_LIMITS[who] });

  return { wave, heart, load: loadSt, energy: en, sick };
}

/** 给控制台 / 日志的快照（字段稳定）。 */
export function organsSnapshot(organs) {
  return Object.fromEntries(Object.entries(ORGANS).map(([k, mod]) => [k, mod.snapshot(organs[k])]));
}

/** 五句体感（各器官一句，没有就是空串）。 */
export function organsFelt(organs) {
  return Object.fromEntries(Object.entries(ORGANS).map(([k, mod]) => [k, mod.feltLine(organs[k])]));
}

/**
 * opts：
 * - who：'fish' | 'sister'；stateDir：state 目录（小鲸鱼 state/，姐姐 sister/state/）
 * - skewMs：() => 本机比真实时间快多少毫秒（只用来写 bj）
 * - getLevels：() => 激素水平（hormoneFeed.snapshot()?.levels）；不给 / 返回 null 就用激素日志最后一行的 lv
 * - isAsleep：() => 睡着没（不给就看激素日志的 asleep，再没有就当醒着）
 * - sources：事件来源（默认 defaultSources(who, stateDir)），hormoneLog：激素日志路径（默认 stateDir/hormones-<who>.jsonl）
 * - enabled：false 时 tick / record 都是空操作
 * - clock：() => 本机毫秒（测试注入）；minGapMs：两拍之间至少隔多久；maxEventAgeMs：更旧的行不算
 */
export function createBodyShadow({
  who, stateDir, skewMs = () => 0, getLevels = null, isAsleep = null, sources, hormoneLog, enabled = true,
  maxBytes = 4 * 1024 * 1024, keepDays = 30, minGapMs = 55e3, maxEventAgeMs = 10 * MIN, maxDtMin = 24 * 60,
  clock = () => Date.now(), onError = () => {},
} = {}) {
  if (who !== 'fish' && who !== 'sister' && who !== 'sanmei') throw new Error(`who 只能是 fish 或 sister（或 sanmei）：${who}`); // 2026-12-16 白珑也有身体

  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };

  const stateFile = path.join(stateDir, `body-${who}.json`);
  const logFile = path.join(stateDir, `body-${who}.jsonl`);
  const hLog = hormoneLog || path.join(stateDir, `hormones-${who}.jsonl`);
  const srcs = sources || defaultSources(who, stateDir);
  const saved = readJson(stateFile);
  let organs = saved?.organs && saved.v === 1 ? saved.organs : freshOrgans(who, false);
  const sh = {
    pos: saved?.pos || {}, // 各文件读到哪
    seenAt: saved?.seenAt || {}, // 快照类文件（fish-health.json）看到哪一条
    lastTickAt: num(saved?.lastTickAt),
    lastLevels: saved?.lastLevels || null,
    lastAsleep: typeof saved?.lastAsleep === 'boolean' ? saved.lastAsleep : undefined,
    logDay: saved?.logDay || '',
    recent: saved?.recent || { bpm: [], arousal: [], energy: [], discomfort: [], stage: [] }, // 最近两小时，给控制台画线
  };
  let on = enabled !== false;
  let queue = [];

  const save = (snap) => {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      writeJsonAtomic(stateFile, { v: 1, who, at: new Date(clock()).toISOString(), now: snap || organsSnapshot(organs), organs, ...sh });
    } catch (error) { onError(error); }
  };

  function rotateIfNeeded(day) {
    let size = 0;

    try { size = fs.statSync(logFile).size; } catch { return; }

    const dayChanged = sh.logDay && sh.logDay !== day;

    if (!dayChanged && size < maxBytes) return;

    const base = logFile.replace(/\.jsonl$/, '');
    const tag = dayChanged ? sh.logDay : day;
    let target = `${base}.${tag}.jsonl`;

    for (let n = 2; fs.existsSync(target); n += 1) target = `${base}.${tag}.${n}.jsonl`;

    fs.renameSync(logFile, target);
    const dir = path.dirname(logFile);
    const prefix = `${path.basename(base)}.`;
    const cutoff = new Date(Date.parse(`${day}T00:00:00Z`) - keepDays * 86_400e3).toISOString().slice(0, 10);

    for (const f of fs.readdirSync(dir)) {
      const m = f.startsWith(prefix) && f.match(/\.(\d{4}-\d{2}-\d{2})(?:\.\d+)?\.jsonl$/);

      if (m && m[1] < cutoff) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* 删不掉下次再删 */ } }
    }
  }

  /** 从各来源收这一拍的事件。 */
  function collect(nowHost) {
    const events = [];
    const fresh = (at) => !at || nowHost - at <= maxEventAgeMs;

    // 激素日志
    try {
      const r = readNewLines(hLog, sh.pos.hormones);
      sh.pos.hormones = r.pos;

      for (const line of r.lines) {
        let row = null;

        try { row = JSON.parse(line); } catch { continue; }

        const x = eventsFromHormoneLine(row, { who });

        if (x.levels) sh.lastLevels = x.levels;
        if (x.asleep !== undefined) sh.lastAsleep = x.asleep;
        if (fresh(x.at)) events.push(...x.events);
      }
    } catch (error) { onError(error); }

    for (const s of srcs) {
      try {
        if (s.snapshot) {
          const items = s.list(readJson(s.file));
          const seen = num(sh.seenAt[s.key], -1);
          let maxAt = seen;

          if (seen < 0) { sh.seenAt[s.key] = items.reduce((mx, it) => Math.max(mx, num(it?.at)), 0); continue; } // 第一次：只记位置

          for (const it of items) {
            const x = s.parse(it);

            if (x.at > seen) {
              maxAt = Math.max(maxAt, x.at);

              if (fresh(x.at)) events.push(...x.events);
            }
          }

          sh.seenAt[s.key] = maxAt;
        } else {
          const r = readNewLines(s.file, sh.pos[s.key]);
          sh.pos[s.key] = r.pos;

          for (const line of r.lines) {
            const x = s.parse(line);

            if (fresh(x.at)) events.push(...x.events);
          }
        }
      } catch (error) { onError(error); }
    }

    return events;
  }

  const pushRecent = (k, v) => { const a = sh.recent[k] || (sh.recent[k] = []); a.push(v);

 if (a.length > 120) a.splice(0, a.length - 120); };

  return {
    who,
    stateFile,
    logFile,
    get enabled() { return on; },
    setEnabled(v) { on = v !== false;

 return on; },
    /** 直接喂一个身体层事件（见 body-common.js 的 BODY_EVENTS）。绝不抛。 */
    record(event) {
      try { if (on && event?.type) queue.push({ ...event }); } catch (error) { onError(error); }
    },
    /** 每分钟调一次。返回这一分钟的记录（没到时间 / 关着返回 null）。绝不抛。 */
    tick(nowHost = clock()) {
      try {
        if (!on) return null;
        if (sh.lastTickAt && nowHost - sh.lastTickAt < minGapMs) return null;

        const dtMin = sh.lastTickAt ? Math.min(maxDtMin, Math.max(0, (nowHost - sh.lastTickAt) / MIN)) : 1;
        const events = [...collect(nowHost), ...queue];
        queue = [];
        let levels = null;

        try { levels = getLevels ? getLevels() : null; } catch { levels = null; }

        levels ||= sh.lastLevels;
        let asleep;

        try { asleep = isAsleep ? Boolean(isAsleep()) : undefined; } catch { asleep = undefined; }

        if (asleep === undefined) asleep = sh.lastAsleep ?? Boolean(organs.wave?.asleep);

        // 睡 / 醒变了但事件里没有（激素没开的时候）就补一条，心率、脑电波都要知道这一下
        const flip = asleep ? E.SLEEP : E.WAKE;

        if (asleep !== Boolean(organs.wave?.asleep) && !events.some((e) => e.type === flip)) events.push({ type: flip });

        organs = stepOrgans(organs, events, dtMin, { levels, asleep, who });
        const snap = organsSnapshot(organs);
        const felt = organsFelt(organs);
        const stamp = bjStamp(nowHost - skew());
        const counts = {};

        for (const e of events) counts[e.type] = (counts[e.type] || 0) + (Number.isFinite(+e.n) && +e.n > 0 ? +e.n : 1);

        pushRecent('bpm', snap.heart.bpm);
        pushRecent('arousal', snap.heart.arousal);
        pushRecent('energy', snap.energy.energy);
        pushRecent('discomfort', snap.sick.discomfort);
        pushRecent('stage', snap.wave.stage);

        const line = {
          at: new Date(nowHost).toISOString(),
          bj: `${stamp.day} ${stamp.hm}`,
          day: stamp.day,
          asleep,
          wave: { stage: snap.wave.stage, bands: snap.wave.bands, can: snap.wave.can },
          heart: { bpm: snap.heart.bpm, arousal: snap.heart.arousal, hrvMs: snap.heart.hrvMs, chronic: snap.heart.chronic, push: snap.heart.push.stressPerHour },
          load: { load: snap.load.load, bp: snap.load.bp, trend: snap.load.trend.label, perDay: snap.load.trend.perDay },
          energy: { energy: snap.energy.energy },
          sick: { discomfort: snap.sick.discomfort, phase: snap.sick.phase, causes: snap.sick.causes.map((c) => c.key) },
          felt,
          ev: counts,
        };

        try {
          fs.mkdirSync(stateDir, { recursive: true });
          rotateIfNeeded(stamp.day);
          fs.appendFileSync(logFile, `${JSON.stringify(line)}\n`);
        } catch (error) { onError(error); }

        sh.logDay = stamp.day;
        sh.lastTickAt = nowHost;
        save(snap);

        return line;
      } catch (error) { onError(error);

 return null; }
    },
    /** 现在的样子（给状态面板）：{ who, now: 各器官快照, felt, recent }。 */
    snapshot() {
      try { return { who, now: organsSnapshot(organs), felt: organsFelt(organs), recent: structuredClone(sh.recent) }; } catch (error) { onError(error);

 return null; }
    },
    /** 排班查询的捷径：can('replay' | 'dream' | 'wander' | 'focus' | 'interrupt')。 */
    can(what) {
      try { return brainwave.can(organs.wave, what); } catch { return false; }
    },
    /** 每分钟自己 tick；返回停止函数。定时器 unref，不拖住进程退出。 */
    start(intervalMs = 60e3) {
      const timer = setInterval(() => this.tick(), intervalMs);
      timer.unref?.();

      return () => clearInterval(timer);
    },
    save,
  };
}

/**
 * 一行起起来（给桥接 / sister.mjs 用）：建好、每分钟 tick，返回记录器（带 stop）。出任何错都吞掉，返回 null。
 */
export function startBodyShadow(opts = {}) {
  try {
    const shadow = createBodyShadow(opts);
    shadow.stop = shadow.start(opts.intervalMs || 60e3);

    return shadow;
  } catch (error) {
    try { opts.onError?.(error); } catch { /* 不管 */ }

    return null;
  }
}

/** 给 nerves.js 的全部节点 / 通路 / 广播（按 id 去重，同一个部位在几个器官里出现只留一个，module 记成列表）。 */
export function bodyGraph() {
  const nodes = new Map();
  const edges = [];
  const modulates = [];

  for (const [organ, mod] of Object.entries(ORGANS)) {
    for (const n of mod.NODES || []) {
      const had = nodes.get(n.id);

      if (had) { if (!had.modules.includes(n.module)) had.modules.push(n.module); } else nodes.set(n.id, { ...n, modules: [n.module] });
    }

    for (const e of mod.EDGES || []) edges.push({ ...e, organ });

    for (const x of mod.MODULATES || []) modulates.push({ ...x, organ });
  }

  return { NODES: [...nodes.values()], EDGES: edges, MODULATES: modulates };
}

