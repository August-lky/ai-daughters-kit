// 统一状态中心「此刻的我」（2026-10-30 老大提的「并发 + 统一状态中心」之一，妈妈建议的混合方案）。
//
// 问题：她每个聊天一个 DSH 会话，A 会话里刚说的 / 刚答应的 / 刚学到的，B 会话要等下一次被叫醒才可能看到，
// 长回合（比如她在老大私聊里一直 qq_wait_for_messages）中途更是什么都收不到。
// 这里在桥接进程里放一份「此刻的我」：最近在各处发生的要紧事，每条带版本号和时间，所有会话共享：
//   · 单写者：只有桥接进程写，同步串行（JS 单线程）+ 落盘时加锁文件、写临时文件再 rename（原子）；
//   · 读：叫醒拼提示前给「自上次这个会话看过之后的变化」；长回合中途有关键变化，借 midTurn 那条路递进去；
//     发消息之前再看一眼，别处刚有关键变化（比如老大在别处说了相反的话）提醒一句，发不发她定；
//   · 写：她发消息、调 remember / 便签 / 表情本 / 心情时桥接顺手记，她不用多做事。
// 隐私（2026-11-01 老大纠正：记忆是通的）：哪儿来的都给原话，私聊里来的在别处标「私聊里的，别往外讲」——只标注，不过滤。
//
// 纯逻辑 + 一个小文件；时间、文件、日志都可注入，方便测试。

import fs from 'node:fs';
import path from 'node:path';

export const STATE_CENTER_DEFAULTS = Object.freeze({
  enabled: true,
  maxEntries: 80,            // 状态里最多留多少条
  windowMin: 90,             // 叫醒时最多回看多久（分钟）
  midWindowMin: 20,          // 回合中途 / 发送前只看这么久以内的
  wakeMax: 8,                // 叫醒时最多带几行
  midMax: 3,                 // 回合中途一次最多几行
  midGapSec: 20,             // 回合中途两次递话至少隔这么久
  preSend: true,             // 发送前看一眼
  preSendGapSec: 90,         // 同一个会话两次发送前提醒至少隔这么久（提醒过一次就放行）
  clip: 40,                  // 带原话时每条多长
  clipBrief: 18,             // 只带短句时多长
  persistDelayMs: 600,       // 改了之后多久落盘（合并多次改动）
  maxAgeH: 12                // 落盘 / 读回时丢掉比这更老的
});

const clamp = (v, lo, hi, d) => { const n = Number(v);

 return Number.isFinite(n) ? Math.min(hi, Math.max(lo, n)) : d; };

const bool = (v, dflt) => (typeof v === 'boolean' ? v : dflt);

export function normalizeStateCenterConfig(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const d = STATE_CENTER_DEFAULTS;

  return {
    enabled: bool(r.enabled, d.enabled),
    maxEntries: Math.round(clamp(r.maxEntries, 10, 400, d.maxEntries)),
    windowMin: clamp(r.windowMin, 1, 24 * 60, d.windowMin),
    midWindowMin: clamp(r.midWindowMin, 1, 24 * 60, d.midWindowMin),
    wakeMax: Math.round(clamp(r.wakeMax, 1, 30, d.wakeMax)),
    midMax: Math.round(clamp(r.midMax, 1, 10, d.midMax)),
    midGapSec: clamp(r.midGapSec, 0, 3600, d.midGapSec),
    preSend: bool(r.preSend, d.preSend),
    preSendGapSec: clamp(r.preSendGapSec, 0, 3600, d.preSendGapSec),
    clip: Math.round(clamp(r.clip, 10, 200, d.clip)),
    clipBrief: Math.round(clamp(r.clipBrief, 6, 80, d.clipBrief)),
    persistDelayMs: Math.round(clamp(r.persistDelayMs, 0, 60_000, d.persistDelayMs)),
    maxAgeH: clamp(r.maxAgeH, 1, 24 * 7, d.maxAgeH)
  };
}

const clip = (s, n) => {
  const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim();

  return [...t].length > n ? `${[...t].slice(0, n - 1).join('')}…` : t;
};

/** 来源会话是哪一类：owner（老大私聊）/ sister / house（姐妹俩的群）/ group / friend（别人的私聊）。 */
export const SCOPES = Object.freeze(['owner', 'sister', 'house', 'group', 'friend']);

/**
 * 这条消息别的会话能看多少：full 原话 / brief 只带短句 / vague 只说「那边有动静」。
 * 看的人在老大私聊里：什么都能看（老大本人）；老大私聊里的话出不去；姐姐 / 小房子的话只给小房子和姐姐私聊；
 * 群里的话到别处只带短句；别人私聊里的话不带原话。
 */
export function visibility(sourceScope, viewScope) {
  // 2026-11-01 老大纠正：「每个会话的她记忆不都应该是通的吗？」——记忆统一不拆（10-29 定的私聊只标注不过滤）。
  // 所以哪儿来的都给原话；私聊（老大 / 别人）里来的，在别处由 render 标一句「私聊里的，别往外讲」。
  void sourceScope; void viewScope;
  return 'full';
}
/** 这条在这个会话里要不要标「私聊里的」：私聊来的、又不是在那个私聊里看。 */
export function privateMark(sourceScope, viewScope) {
  // 2026-11-06：姐妹私聊也是私聊，原来只标老大和朋友的，跟姐姐私聊里答应的、记下的到别处没标注（合并审查量出 18 行）
  return ['owner', 'friend', 'sister'].includes(sourceScope) && viewScope !== 'owner' && viewScope !== sourceScope ? '〔私聊里的，别往外讲〕' : '';
}

/** 她说的话里像是「答应了点什么」的。保守：宁可漏，不要把闲聊都当成承诺。 */
const COMMIT_RES = [
  /(?:我|咱)(?:一定|肯定|马上|等下|待会|待会儿|回头|晚点|明天|今晚|下次|之后|稍后|一会儿?|过会儿?|这就)[^。！？!?\n]{0,6}(?:[去来帮给发做写看找查画读听陪记说讲叫]|告诉|提醒)/,
  /(?:答应[你了过]|说好了?|一言为定|不骗你|保证)/,
  /(?:我会|我帮你|我给你|我替你|我来帮|我来给)[^。！？!?\n]{1,16}/,
  /(?:记着|记得|会记得|不会忘)[了的哈啊噢]?/
];
const NOT_COMMIT_RE = /不会|不去|不来|不帮|不给|不想|才不|别指望|想得美|没答应|没说好|开玩笑|逗你/;

export function detectCommitment(text) {
  const t = String(text ?? '').replaceAll(/\s+/g, ' ').trim();

  if (!t || t.length < 4 || /^（发了|^\[(?:图片|表情|语音)/.test(t)) return false;
  if (NOT_COMMIT_RE.test(t)) return false;

  return COMMIT_RES.some((re) => re.test(t));
}

/** 老大的话是不是值得在别处提一句：有点内容（不只是一个字 / 表情 / 图）。 */
export function isMeatyText(text) {
  const t = String(text ?? '').replaceAll(/[\s~～。！？!?，,.…、]/g, '');

  return !/^（发了|^\[(?:图片|表情|语音)/.test(String(text ?? '').trim()) && [...t].length >= 3;
}

const baseTool = (name) => String(name ?? '').split('__').pop();
const TEXT_FIELDS = ['text', 'content', 'note', 'sentence', 'entry', 'value', 'reason', 'feeling', 'message', 'impression', 'line', 'body'];
const pickText = (args) => {
  if (typeof args === 'string') return args;

  if (!args || typeof args !== 'object') return '';

  for (const f of TEXT_FIELDS) if (typeof args[f] === 'string' && args[f].trim()) return args[f];

  return '';
};

/**
 * 她调的工具里，哪些算「新记下 / 新学到的」，写成一句。不认得的工具返回 null。
 * 只看工具名和参数里的一小段文字，不进别的字段。
 */
export function learnedFromTool(toolName, args) {
  const n = baseTool(toolName);
  const text = clip(pickText(args), 48);

  switch (n) {
    case 'qq_note': { return text ? `便签上记了：${text}` : null;
    }

    case 'remember':
    case 'qq_memory_append':
    case 'memory_append': { return text ? `记进本子了：${text}` : null;
    }

    case 'qq_growth_note': { return text ? `成长札记里写了：${text}` : null;
    }

    case 'qq_remember_sticker': { return text ? `记下一张表情的印象：${text}` : '给一张表情记了印象';
    }

    case 'qq_impression': { return text ? `对一个人的印象改了：${text}` : '对一个人的印象改了';
    }

    case 'qq_keep_moment': { return text ? `留住了一个瞬间：${text}` : '留住了一个瞬间';
    }

    case 'qq_mood': { return text ? `心情记了一笔：${text}` : null;
    }

    case 'qq_self': { return text ? `自己那一页改了：${text}` : null;
    }

    default: { return null;
    }
  }
}

/** 工具名 + 参数的一句摘要（给事件日志用）：只留工具名和一小段文字，不带别的。 */
export function toolBrief(toolName, args) {
  const name = baseTool(toolName);
  let brief = clip(pickText(args), 60);

  if (!brief && args && typeof args === 'object') {
    const keys = Object.keys(args).filter((k) => !/token|key|secret|password/i.test(k)).slice(0, 4);

    brief = keys.length > 0 ? keys.join(',') : '';
  } else if (!brief && typeof args === 'string') brief = clip(args, 60);

  return { name, brief };
}

// ── 落盘：加锁 + 临时文件 + rename ─────────────────────────────────────────

const LOCK_STALE_MS = 10_000;

function tryLock(lockFile, nowMs) {
  for (let attempt = 0; attempt < 2; attempt += 1) {
    try {
      const fd = fs.openSync(lockFile, 'wx');

      try { fs.writeSync(fd, `${process.pid} ${nowMs}`); } catch { /* 只是备注 */ }

      return fd;
    } catch (error) {
      if (error?.code !== 'EEXIST') return null;

      try {
        const age = nowMs - fs.statSync(lockFile).mtimeMs;

        if (age > LOCK_STALE_MS) { fs.unlinkSync(lockFile); continue; } // 上次写到一半崩了留下的
      } catch { /* 刚好被释放了，再试一次 */ }

      return null;
    }
  }

  return null;
}

function writeAtomic(file, data) {
  const lockFile = `${file}.lock`;
  const fd = tryLock(lockFile, Date.now()); // 锁文件的新旧看真实时间（文件时间戳是真的），不看注入的假时钟

  if (fd === null) return false;

  const tmp = `${file}.${process.pid}.tmp`;

  try {
    fs.writeFileSync(tmp, data, 'utf8');
    fs.renameSync(tmp, file);

    return true;
  } catch {
    try { fs.unlinkSync(tmp); } catch { /* 没写出来 */ }

    return false;
  } finally {
    try { fs.closeSync(fd); } catch { /* 已关 */ }

    try { fs.unlinkSync(lockFile); } catch { /* 已删 */ }
  }
}

/**
 * @param {object} o
 * @param {string} [o.file] 落盘文件（不给就只在内存里）
 * @param {()=>object} [o.getConfig]
 * @param {()=>number} [o.now]
 * @param {(msg:string)=>void} [o.log]
 */
export function createStateCenter({ file = '', getConfig = () => ({}), now = () => Date.now(), log = () => {} } = {}) {
  let version = 0;
  let updatedAt = 0;
  /** @type {Array<{v:number,at:number,kind:string,key:string,scope:string,label:string,text:string,key2?:string,important:boolean}>} */
  let entries = [];
  const doing = new Map();   // key -> { text, at }
  let mood = { word: '', at: 0, score: null, wordScore: null };
  const seen = new Map();    // key -> 这个会话看过的最高版本（叫醒时递过的水位）
  const shown = new Map();   // key -> Set<版本号>：回合中途 / 发送前已经单条递过的
  const midAt = new Map();   // key -> 上次回合中途递话的时间
  const sendAt = new Map();  // key -> 上次发送前提醒的时间
  let timer = null;
  let dirty = false;
  let writeFails = 0;
  let lastWriteAt = 0;
  let closed = false;

  const cfgNow = () => normalizeStateCenterConfig(getConfig());

  function load() {
    if (!file) return;

    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));
      const cfg = cfgNow();
      const cutoff = now() - cfg.maxAgeH * 3600e3;

      if (j && typeof j === 'object') {
        version = Math.max(0, Math.floor(Number(j.version) || 0));
        entries = (Array.isArray(j.entries) ? j.entries : []).filter((e) => e && Number(e.at) > cutoff && Number.isFinite(Number(e.v))).slice(-cfg.maxEntries);
        // 版本只增不减：即使条目都过期被丢了，版本号也从文件里的接着往上走
        version = Math.max(version, ...entries.map((e) => Number(e.v)));
        updatedAt = Number(j.updatedAt) || 0;

        if (j.mood && typeof j.mood === 'object') {
          const num = (v) => (v !== null && v !== undefined && Number.isFinite(Number(v)) ? Number(v) : null);

          mood = { word: String(j.mood.word || ''), at: Number(j.mood.at) || 0, score: num(j.mood.score), wordScore: num(j.mood.wordScore) };
        }
      }
    } catch { /* 没有或读坏了就从空的开始；坏文件不会被读到的半截内容覆盖：下一次落盘是整份重写 */ }
  }

  function persistNow() {
    if (!file || closed) return false;

    const cfg = cfgNow();
    const cutoff = now() - cfg.maxAgeH * 3600e3;
    const payload = { version, updatedAt, mood, entries: entries.filter((e) => e.at > cutoff).slice(-cfg.maxEntries) };
    const ok = writeAtomic(file, JSON.stringify(payload));

    if (ok) { dirty = false; writeFails = 0; lastWriteAt = now(); } else {
      writeFails += 1;

      if (writeFails === 3) log('[state-center] 连着几次没写进文件（可能被占着或目录没了），先留在内存里');
    }

    return ok;
  }

  function schedulePersist() {
    dirty = true;

    if (!file || timer || closed) return;

    const delay = cfgNow().persistDelayMs;

    timer = setTimeout(() => {
      timer = null;

      if (dirty && !persistNow() && dirty && !closed) schedulePersist(); // 锁被占着，晚点再试
    }, delay);
    timer.unref?.();
  }

  function bump() {
    version += 1;
    updatedAt = now();
    schedulePersist();

    return version;
  }

  load();

  const sc = {
    get version() { return version; },
    get enabled() { return cfgNow().enabled; },

    /**
     * 记一条。kind：owner（老大说的）/ promise（她答应的）/ learned（新记下的）/ mood（心情变化）/ note（别的）。
     * important=true 的才会在回合中途、发送前递过去。同一处同一句 60 秒内不重复记。
     */
    append({ kind, key = '', scope = 'group', label = '', text = '', important = false, at = now() } = {}) {
      const cfg = cfgNow();
      const t = clip(text, 120);

      if (!cfg.enabled || !kind || !t) return null;

      const dup = entries.slice(-12).find((e) => e.kind === kind && e.key === key && e.text === t && at - e.at < 60e3);

      if (dup) return dup;

      const v = bump();
      const entry = { v, at, kind: String(kind), key: String(key), scope: SCOPES.includes(scope) ? scope : 'group', label: clip(label, 20), text: t, important: Boolean(important) };

      entries.push(entry);

      if (entries.length > cfg.maxEntries) entries.splice(0, entries.length - cfg.maxEntries);

      return entry;
    },

    /** 正在做的事（每个会话一句，不进「变化」列表，控制台看得到）。 */
    setDoing(key, text) {
      if (!cfgNow().enabled) return;

      const t = clip(text, 40);
      const cur = doing.get(key);

      if (!t) { if (cur) { doing.delete(key); bump(); }

 return; }

      if (cur && cur.text === t) return;

      doing.set(key, { text: t, at: now() });
      bump();
    },

    /** 心情词变了才记一条（word 是「开心」「难过」这种词；score 只留在状态里，不给她看）。 */
    setMood(word, { score = null, reason = '', delta = null } = {}) {
      if (!cfgNow().enabled || !word) return null;

      const prev = mood.word;
      const s = Number.isFinite(Number(score)) && score !== null ? Number(score) : null;

      if (prev === String(word)) { if (s !== null) mood.score = s;

 return null; }

      // 起伏多大：调用方给了 delta 就用，没给就拿「上次换词时的分」比（只留在状态里，不给她看数字）
      const swing = delta === null ? (s !== null && mood.wordScore !== null && mood.wordScore !== undefined ? s - mood.wordScore : 0) : Number(delta) || 0;

      mood = { word: String(word), at: now(), score: s, wordScore: s };

      if (!prev) { schedulePersist();

 return null; }

      return sc.append({ kind: 'mood', key: '*', scope: 'owner', label: '', text: `心情从「${prev}」变成了「${word}」${reason ? `（${clip(reason, 24)}）` : ''}`, important: Math.abs(swing) >= 15 });
    },

    /** key 这个会话已经看到哪个版本了 / 标记看到了 version。 */
    seenOf: (key) => seen.get(key) || 0,
    markSeen(key, v) { if (v > (seen.get(key) || 0)) seen.set(key, Math.floor(v)); },
    /** 回合中途 / 发送前单条递过去的：记下版本号，叫醒时不再重复带（按条记，不挪水位，没递过的照样等着叫醒时带）。 */
    markShown(key, list) {
      const set = shown.get(key) || new Set();

      for (const e of list || []) set.add(e.v);

      if (set.size > 300) for (const v of [...set].sort((a, b) => a - b).slice(0, set.size - 300)) set.delete(v);

      shown.set(key, set);
    },

    /**
     * 自上次 key 看过之后别处的变化。
     * mode：wake（叫醒时，回看 windowMin，全部）/ mid（回合中途，回看 midWindowMin，只要 important）/ send（发送前，同 mid，只要老大的话）
     * 返回 { entries, version }；叫醒用的在真的递出去之后 markSeen(key, version)，回合中途 / 发送前用的 markShown(key, 递过的那几条)。
     */
    deltaFor(key, { mode = 'wake', sinceV } = {}) {
      const cfg = cfgNow();

      if (!cfg.enabled) return { entries: [], version };

      const t = now();
      const since = sinceV === null || sinceV === undefined ? (seen.get(key) || 0) : sinceV;
      const horizon = (mode === 'wake' ? cfg.windowMin : cfg.midWindowMin) * 60e3;
      const done = shown.get(key);
      const list = entries.filter((e) => e.v > since && t - e.at <= horizon && e.key !== key && !(done && done.has(e.v))
        // 叫醒时：心情另有【心情】一行、老大的话另有【老大刚在别处说的】（owner-relay.js），这里不重复
        && (mode === 'wake' ? e.kind !== 'mood' && e.kind !== 'owner' : e.important && (mode === 'mid' ? true : e.kind === 'owner')));

      return { entries: list, version };
    },

    /** 回合中途能不能递（两次之间隔一会儿，别刷屏）；递了就调一下。 */
    midReady(key) { return now() - (midAt.get(key) || 0) >= cfgNow().midGapSec * 1000; },
    noteMid(key) { midAt.set(key, now()); },
    sendReady(key) { return now() - (sendAt.get(key) || 0) >= cfgNow().preSendGapSec * 1000; },
    noteSend(key) { sendAt.set(key, now()); },

    /**
     * 把变化写成给她看的几行（家常话，不带数字和版本号）。viewScope：看的人在哪一类会话里。
     * 同一处的同类事合成一行，老大私聊里的原话到别处只说「那边说过话」。
     * 返回字符串数组（最多 max 行）。
     */
    render(list, { viewScope = 'group', max = 8, clockOf = null } = {}) {
      const cfg = cfgNow();
      const lines = [];
      let vagueOwner = false;
      const vaguePlaces = new Set();

      for (const e of list) {
        const vis = visibility(e.scope, viewScope);
        const place = placeOf(e);

        if (e.kind === 'mood') {
          lines.push(e.text);
          continue;
        }

        if (vis === 'vague') {
          if (e.scope === 'owner') vagueOwner = true;
          else vaguePlaces.add(place);

          continue;
        }

        const body = clip(e.text, vis === 'full' ? cfg.clip : cfg.clipBrief) + privateMark(e.scope, viewScope);
        // 2026-11-11 根治 A：每行带几点（clockOf 由调用方给，按北京真实钟点；不给就照旧不带）
        const when = typeof clockOf === 'function' && e.at ? `${clockOf(e.at)} ` : '';

        switch (e.kind) {
        case 'owner': {
        lines.push(vis === 'full' ? `${when}在${place}，老大说：${body}` : `${when}老大在${place}说过：${body}`);
        break;
        }

        case 'promise': {
        lines.push(vis === 'full' ? `${when}你在${place}答应了：${body}` : `${when}你在${place}答应过一件事：${body}`);
        break;
        }

        case 'learned': {
        lines.push(vis === 'full' ? `${when}你在${place}时记下：${body}` : `${when}你在${place}那边记了点东西`);
        break;
        }

        default: { lines.push(`${when}${place}：${body}`);
        }
        }
      }

      if (vagueOwner) lines.push('老大在私聊那边也跟你说过话、你们聊了些事（那边说的留在那边）。');

      for (const p of vaguePlaces) lines.push(`${p}那边也有点动静（那边的事留在那边）。`);

      // 去重，留最近的
      const uniq = [...new Set(lines)];

      return uniq.slice(-max);
    },

    /** 控制台只读：当前内容和版本。 */
    snapshot() {
      const cfg = cfgNow();
      const t = now();

      return {
        enabled: cfg.enabled,
        version,
        updatedAt,
        updatedAgoSec: updatedAt ? Math.round((t - updatedAt) / 1000) : null,
        config: cfg,
        mood: mood.word ? { word: mood.word, sinceSec: Math.round((t - mood.at) / 1000) } : null,
        doing: [...doing].map(([k, d]) => ({ key: k, text: d.text, sinceSec: Math.round((t - d.at) / 1000) })),
        entries: entries.slice(-40).toReversed().map((e) => ({ v: e.v, kind: e.kind, key: e.key, scope: e.scope, label: e.label, text: e.text, important: e.important, agoSec: Math.round((t - e.at) / 1000) })),
        seen: Object.fromEntries(seen),
        file: file ? { path: file, lastWriteAgoSec: lastWriteAt ? Math.round((t - lastWriteAt) / 1000) : null, dirty, writeFails } : null
      };
    },

    /** 马上落盘（退出前 / 测试）。 */
    flush() { if (timer) { clearTimeout(timer); timer = null; }

 return persistNow(); },
    close() { if (timer) { clearTimeout(timer); timer = null; }

 closed = true; }
  };

  function placeOf(e) {
    if (e.scope === 'owner') return '老大私聊';
    if (e.scope === 'sister') return '姐姐私聊那边';
    if (e.scope === 'house') return e.label || '小房子';
    if (e.scope === 'friend') return e.label ? `${e.label}的私聊那边` : '别人的私聊那边';

    return e.label ? `「${clip(e.label, 14)}」群里` : '另一个群里';
  }

  return sc;
}

export const _internals = { writeAtomic, tryLock, COMMIT_RES };
// 兼容：外面想直接拼路径用
export const stateCenterFile = (stateDir) => path.join(stateDir, 'state-center.json');
