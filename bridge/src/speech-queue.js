// 说话用队列（2026-10-30 老大提的「并发 + 统一状态中心」之一，妈妈建议的混合方案）。
//
// 她是一个人，却在好几扇门里同时被叫醒：群里一回合、老大私聊一回合、别的群又一回合……每个会话一条 DSH 会话，互相不知道对方说到哪。
// 这里只管「同一时间有几张嘴在说话」：
//   · 同时说话的路数有上限（默认 2：老大私聊一路 + 其他一路）；多出来的叫醒先排着，轮到时再叫（排队期间来的消息攒在未读里，轮到时一起看）；
//   · 老大私聊优先：排队时排最前，且默认留一路给它（ownerReserve），别的会话占不满；
//   · 她在一个回合里长时间 qq_wait_for_messages 的时候没在说话，这一路暂时让出来（waitReleasesSlot），等完回来再占（可能短暂多出一路，不卡人）；
//   · 老大私聊来了而她正在别处说到一半：回合中途递一句家常话（nudge），先收尾还是先过去她自己定。
// 不说话的事（刷抖音、读书、逛、睡眠整理）不进这里。
//
// 纯逻辑，不碰文件、不碰网络：时间、日志、「叫醒」的动作都由调用方给；测试用假时钟。
// 用法见 bridge.js：sendWakePromptV2 里 request()，回合结束（disarmPendingWakeLease）release()，等待消息的 handler 里 setIdle()。

export const SPEECH_DEFAULTS = Object.freeze({
  enabled: true,          // 总开关；关掉就是老样子，谁来都直接叫醒
  maxConcurrent: 2,       // 同时说话的路数（1~8）
  ownerReserve: 1,        // 留给老大私聊的路数（只在 maxConcurrent >= 2 时生效；其他会话最多占 maxConcurrent - ownerReserve 路）
  ownerFirst: true,       // 排队时老大私聊排最前
  waitReleasesSlot: true, // 她在 qq_wait_for_messages 里干等（没在说话）时把这一路让出来
  waitIdleMinSec: 20,     // 等待至少这么久才算「干等」（回复前几秒的短静默不让）
  maxHoldSec: 900,        // 一路被占超过这么久没动静就当漏了，收回（回合其实还活着也只是不再占名额）
  maxIdleSec: 1800,       // 让出的路（干等中）超过这么久还没回来，也收回
  staleWakeSec: 120,      // 排队里的「回复检查」「主动机会」超过这么久就不叫了（已经过时）
  maxQueue: 60,           // 排队的上限，超了丢最老的低优先级
  nudge: true,            // 老大私聊来了，在别处说话的回合中途递一句
  nudgeGapSec: 90         // 同一个会话两次递话至少隔这么久
});

const clampInt = (v, lo, hi, dflt) => {
  const n = Number(v);

  return Number.isFinite(n) ? Math.min(hi, Math.max(lo, Math.round(n))) : dflt;
};

const bool = (v, dflt) => (typeof v === 'boolean' ? v : dflt);

/** 把 config.json 里的 speechQueue 收敛成合法配置（缺项用默认，乱写的值收回区间）。 */
export function normalizeSpeechConfig(raw) {
  const r = raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {};
  const d = SPEECH_DEFAULTS;
  const maxConcurrent = clampInt(r.maxConcurrent, 1, 8, d.maxConcurrent);

  return {
    enabled: bool(r.enabled, d.enabled),
    maxConcurrent,
    ownerReserve: maxConcurrent >= 2 ? clampInt(r.ownerReserve, 0, maxConcurrent - 1, d.ownerReserve) : 0,
    ownerFirst: bool(r.ownerFirst, d.ownerFirst),
    waitReleasesSlot: bool(r.waitReleasesSlot, d.waitReleasesSlot),
    waitIdleMinSec: clampInt(r.waitIdleMinSec, 0, 600, d.waitIdleMinSec),
    maxHoldSec: clampInt(r.maxHoldSec, 60, 6 * 3600, d.maxHoldSec),
    maxIdleSec: clampInt(r.maxIdleSec, 60, 6 * 3600, d.maxIdleSec),
    staleWakeSec: clampInt(r.staleWakeSec, 10, 3600, d.staleWakeSec),
    maxQueue: clampInt(r.maxQueue, 4, 500, d.maxQueue),
    nudge: bool(r.nudge, d.nudge),
    nudgeGapSec: clampInt(r.nudgeGapSec, 0, 3600, d.nudgeGapSec)
  };
}

/** 叫醒原因的基名（keyword:小鲸鱼 → keyword）。 */
const baseReason = (reason) => String(reason ?? '').split(':')[0];
/** 过期就不用叫的原因：回复检查、主动机会（排太久，当时的情形早变了）。 */
const PERISHABLE = new Set(['replyCheck', 'proactiveCheck']);

/**
 * @param {object} o
 * @param {()=>object} [o.getConfig] 每次用到都取一遍（config.json 可能热改）
 * @param {()=>number} [o.now]
 * @param {(key:string)=>boolean} [o.isOwnerKey]
 * @param {(reason:string)=>number} [o.priorityOf] 叫醒原因的优先级（越大越急）
 * @param {(entry:{key:string,reason:string,waitedMs:number,queuedAt:number})=>void} [o.onReady] 轮到了：调用方现在去叫醒（同步调用 request()）
 * @param {(msg:string)=>void} [o.log]
 */
export function createSpeechQueue({ getConfig = () => ({}), now = () => Date.now(), isOwnerKey = () => false, priorityOf = () => 0, onReady = () => {}, log = () => {} } = {}) {
  /** key -> { key, reason, owner, since, lastActiveAt, idle, idleSince } */
  const holders = new Map();
  /** key -> { key, reason, owner, queuedAt, prio, count } */
  const queue = new Map();
  /** key -> { texts: [], lastAt } 回合中途要递的话（家常话，不是聊天消息） */
  const nudges = new Map();
  const lastNudgeAt = new Map();
  const stats = { granted: 0, queued: 0, directGranted: 0, dropped: 0, reclaimed: 0, waits: [], maxWaitMs: 0, lastGrantAt: 0 };
  let pumping = false;

  const cfgNow = () => normalizeSpeechConfig(getConfig());

  const activeHolders = () => [...holders.values()].filter((h) => !h.idle);

  /** 这个 key 现在能不能立刻开口 */
  function canGrant(owner, cfg) {
    const active = activeHolders();

    if (owner) return active.length < cfg.maxConcurrent;

    const nonOwnerActive = active.filter((h) => !h.owner).length;

    return nonOwnerActive < cfg.maxConcurrent - cfg.ownerReserve && active.length < cfg.maxConcurrent;
  }

  function reclaimStale(cfg) {
    const t = now();

    for (const [key, h] of holders) {
      const heldMs = h.idle ? t - h.idleSince : t - h.lastActiveAt;
      const limit = (h.idle ? cfg.maxIdleSec : cfg.maxHoldSec) * 1000;

      if (heldMs > limit) {
        holders.delete(key);
        stats.reclaimed += 1;
        log(`[speech] ${key} 占着说话的名额太久没动静（${Math.round(heldMs / 60e3)} 分钟），收回`);
      }
    }
  }

  function dropStaleQueued(cfg) {
    const t = now();

    for (const [key, e] of queue) {
      if (PERISHABLE.has(baseReason(e.reason)) && t - e.queuedAt > cfg.staleWakeSec * 1000) {
        queue.delete(key);
        stats.dropped += 1;
        log(`[speech] ${key} 排队等太久，这次「${e.reason}」已经过时，不叫了`);
      }
    }
  }

  /** 排队分数：老大私聊最前，其次看叫醒原因，再看等了多久（等得久的往前挪一点，免得被一直插队） */
  function scoreOf(e, cfg) {
    const waitedSec = (now() - e.queuedAt) / 1000;

    return (cfg.ownerFirst && e.owner ? 1000 : 0) + e.prio + Math.min(30, Math.floor(waitedSec / 10));
  }

  function noteWait(ms) {
    stats.waits.push(ms);

    if (stats.waits.length > 50) stats.waits.shift();
    if (ms > stats.maxWaitMs) stats.maxWaitMs = ms;
  }

  /** 空出来了：把排队里能开口的依次叫起来。 */
  function pump() {
    if (pumping) return;

    pumping = true;

    try {
      const cfg = cfgNow();

      reclaimStale(cfg);
      dropStaleQueued(cfg);

      for (let guard = 0; guard < queue.size + 8 && queue.size > 0; guard += 1) {
        const ready = [...queue.values()].filter((e) => canGrant(e.owner, cfg)).sort((a, b) => scoreOf(b, cfg) - scoreOf(a, cfg) || a.queuedAt - b.queuedAt);
        const next = ready[0];

        if (!next) break;

        queue.delete(next.key);

        const waitedMs = now() - next.queuedAt;

        noteWait(waitedMs);
        log(`[speech] 轮到 ${next.key}（${next.reason}），等了 ${Math.round(waitedMs / 1000)} 秒`);

        try { onReady({ key: next.key, reason: next.reason, waitedMs, queuedAt: next.queuedAt }); } catch (error) { log(`[speech] 叫醒 ${next.key} 出错：${error?.message ?? error}`); }
      }
    } finally {
      pumping = false;
    }
  }

  return {
    /**
     * 想开口。返回 { granted:true } 就是占到了一路（回合结束要 release）；{ granted:false, queued:true } 是排上了，轮到时 onReady 会叫。
     * 关了开关一律放行且不记账。
     */
    request(key, reason = '') {
      const cfg = cfgNow();

      if (!cfg.enabled) return { granted: true, tracked: false };

      const owner = Boolean(isOwnerKey(key));
      const t = now();

      reclaimStale(cfg);

      const held = holders.get(key);

      if (held) {
        held.lastActiveAt = t;
        held.idle = false;
        held.reason = reason || held.reason;

        return { granted: true, tracked: true, again: true };
      }

      // 有空位就直接开口（有空位时排队里不会有人在等：每次空出来 pump 都会先把排队的叫起来）
      if (canGrant(owner, cfg)) {
        queue.delete(key); // 自己在排队时被叫醒了（比如排队期间又来了消息）：不用再排
        holders.set(key, { key, reason, owner, since: t, lastActiveAt: t, idle: false, idleSince: 0 });
        stats.granted += 1;
        stats.directGranted += 1;
        stats.lastGrantAt = t;

        return { granted: true, tracked: true, position: 0 };
      }

      const prev = queue.get(key);
      const prio = priorityOf(reason);

      if (prev) {
        // 排队期间又来了叫醒：合成一次，原因取更急的，排队时间还是从头算
        if (prio >= prev.prio) { prev.reason = reason; prev.prio = prio; }

        prev.count += 1;
      } else {
        queue.set(key, { key, reason, owner, queuedAt: t, prio, count: 1 });
        stats.queued += 1;

        if (queue.size > cfg.maxQueue) {
          const victim = [...queue.values()].filter((e) => !e.owner).sort((a, b) => a.prio - b.prio || a.queuedAt - b.queuedAt)[0];

          if (victim) { queue.delete(victim.key); stats.dropped += 1; }
        }
      }

      const position = [...queue.values()].sort((a, b) => scoreOf(b, cfg) - scoreOf(a, cfg) || a.queuedAt - b.queuedAt).findIndex((e) => e.key === key) + 1;

      return { granted: false, queued: true, position };
    },

    /** 回合结束 / 叫醒没成：还回这一路，并把排队里的叫起来。没占着也可以调（什么都不做）。 */
    release(key) {
      const had = holders.delete(key);

      if (had || queue.size > 0) pump();

      return had;
    },

    /** 她在等消息（没在说话）：idle=true 让出这一路；等完回来 idle=false 再占（不检查名额，可能短暂多出一路）。 */
    setIdle(key, idle) {
      const cfg = cfgNow();

      if (!cfg.enabled || !cfg.waitReleasesSlot) return false;

      const h = holders.get(key);

      if (!h) return false;

      const t = now();

      if (idle && !h.idle) { h.idle = true; h.idleSince = t; pump(); } else if (!idle && h.idle) { h.idle = false; h.lastActiveAt = t; }

      return true;
    },

    /** 不再排了（会话被重置 / 搬家 / 关掉）。 */
    drop(key) {
      return queue.delete(key);
    },

    /** 全部清空（整体重置 / 模式切换）：不叫醒任何人。 */
    clear() {
      holders.clear();
      queue.clear();
      nudges.clear();
    },

    /** 等多久以上才算「干等」（毫秒）。 */
    waitIdleMinMs: () => cfgNow().waitIdleMinSec * 1000,

    holds: (key) => holders.has(key),
    isQueued: (key) => queue.has(key),
    holderKeys: (opts = {}) => [...holders.values()].filter((h) => (opts.includeIdle ? true : !h.idle)).map((h) => h.key),
    queuedKeys: () => [...queue.keys()],

    /** 定时器兜底：收回漏掉的、丢掉过时的、把能叫的叫起来。 */
    tick() { pump(); },

    // ── 回合中途递话 ───────────────────────────────────
    /** 记一句要在回合中途递给 key 的话；两次之间不到 nudgeGapSec 就不重复（返回是否记上）。 */
    addNudge(key, text, { force = false } = {}) {
      const cfg = cfgNow();

      if (!cfg.enabled || !cfg.nudge || !text) return false;

      const t = now();

      if (!force && t - (lastNudgeAt.get(key) || 0) < cfg.nudgeGapSec * 1000) return false;

      lastNudgeAt.set(key, t);

      const cur = nudges.get(key) || { texts: [], lastAt: 0 };

      if (!cur.texts.includes(text)) cur.texts.push(text);

      cur.lastAt = t;
      nudges.set(key, cur);

      return true;
    },
    /** 取走要递的话（取走就清掉）。 */
    takeNudges(key) {
      const cur = nudges.get(key);

      if (!cur) return [];

      nudges.delete(key);

      return cur.texts;
    },
    hasNudges: (key) => nudges.has(key),

    /** 控制台只读：谁在说、谁在排队、等了多久、最近的等待数据。 */
    snapshot() {
      const cfg = cfgNow();
      const t = now();
      const {waits} = stats;
      const avg = waits.length > 0 ? Math.round(waits.reduce((a, b) => a + b, 0) / waits.length) : 0;
      const sorted = [...waits].sort((a, b) => a - b);

      return {
        enabled: cfg.enabled,
        config: cfg,
        slots: { max: cfg.maxConcurrent, ownerReserve: cfg.ownerReserve, used: activeHolders().length, idle: [...holders.values()].filter((h) => h.idle).length },
        holders: [...holders.values()].map((h) => ({ key: h.key, reason: h.reason, owner: h.owner, heldSec: Math.round((t - h.since) / 1000), idle: h.idle })),
        queue: [...queue.values()].sort((a, b) => scoreOf(b, cfg) - scoreOf(a, cfg) || a.queuedAt - b.queuedAt).map((e) => ({ key: e.key, reason: e.reason, owner: e.owner, waitedSec: Math.round((t - e.queuedAt) / 1000), merged: e.count })),
        queued: queue.size,
        longestWaitSec: queue.size > 0 ? Math.round(Math.max(...[...queue.values()].map((e) => t - e.queuedAt)) / 1000) : 0,
        stats: {
          granted: stats.granted,
          directGranted: stats.directGranted,
          queued: stats.queued,
          dropped: stats.dropped,
          reclaimed: stats.reclaimed,
          recentWaits: waits.length,
          avgWaitSec: Math.round(avg / 1000),
          p90WaitSec: sorted.length > 0 ? Math.round(sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.9))] / 1000) : 0,
          maxWaitSec: Math.round(stats.maxWaitMs / 1000)
        }
      };
    }
  };
}
