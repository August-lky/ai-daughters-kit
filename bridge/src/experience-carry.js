// 换掉带记忆的方式（分层记忆第 3 步，2026-11-05 影子到 11-14；方案「3之五」的「怎么带进会话」）。
//
// 新办法（只算、不带）：
//   · 会话开头带一次：她自己写的那几页（灵魂内核、我自己、此刻的我）+ L2 场景目录。很少变，冻住，好吃缓存。
//   · 每轮只带：跟这一轮有关的 L1 经历几条（向量就近，加上场景命中），按会话记住带过的，不重复。
// 旧办法（照实读存档，不重算）：
//   · 妹妹：DSH 会话存档里每次「Current runtime context」快照中记忆插件那段【你记得的事】，加唤醒里桥接附的【可能想起的】；
//   · 姐姐：她 Claude 会话记录里每次唤醒带的【可能想起的】。
// 每轮比：两边各带了多少字、重合多少、她这轮发出去的话用上了旧办法带的哪段而新办法没带（漏了）。
// 「用上」照 11-05 遗忘曲线修理那套（brain/sleep.py UsageJudge）：她发出去的话里，按 4 个字一截，截要在那段记忆里、
//   不在这轮别人说的话 / 唤醒提示里（那是在接话），一截至少 3 个汉字；被盖住的字 ≥ 6 个才算。这里没做少见词那道筛，
//   所以「用上」会比 sleep.py 判得松一点 → 漏的只会多报、不会少报。
//
// 影子期：不改她们看到的、不改插件、不进提示。只读存档，写 <脑子>/经历/带记忆影子.jsonl 和 workspace/妈妈/经历库影子/带记忆-<日期>.md。
// 挂在 scripts/experience-run.mjs --night（她睡下那次），或 --carry --day 手动跑。不调模型，只算向量（brain/embed_cli.py）。
import fs from 'node:fs';
import path from 'node:path';
import { bigramSim, bjDay, cosine, createExperienceStore, maskDigits } from './experience.js';
import { centroid, createSceneStore, timeMs } from './experience-scenes.js';
import { policyFor, scopeOfItem } from './experience-scope.js'; // 2026-11-06 记#3
import { createFileCache } from './soul-feel.js';

export const CARRY = Object.freeze({
  topK: 3, // 每轮就近带几条
  vecMin: 0.6, litMin: 0.2, // 够「有关」：向量余弦 / 没向量时的字面相似
  sceneMin: 0.65, scenePick: 2, // 这轮跟哪个场景够近，就从场景里补最重的几条
  maxPerTurn: 5,
  coverVec: 0.72, coverLit: 0.35, // 旧办法的一行「新办法也带了」：跟带过的某条经历这么近
  gram: 4, useCover: 6 // 用上：4 字一截、盖住 ≥ 6 个字
});
/** 估 token 用（只为报告里给个数量级）：DeepSeek 中文约 0.6 token/字，Claude 约 1 token/字。 */
export const TOKENS_PER_CHAR = Object.freeze({ whale: 0.6, sister: 1 });

export function carryPaths(brainDir) {
  const dir = path.join(brainDir, '经历');

  return { dir, rows: path.join(dir, '带记忆影子.jsonl'), state: path.join(dir, '带记忆影子进度.json') };
}

// ── 从文字里认出两种旧的记忆块 ──
const PLUGIN_TITLE = '【你记得的事】';
const RECALL_TITLE = '【可能想起的';

/** 记忆插件那段（【你记得的事】下面的「- 」行，到下一个【…】段或结尾）。 */
export function pluginMemoryLines(text) {
  const s = String(text ?? '');
  const i = s.indexOf(PLUGIN_TITLE);

  if (i === -1) return [];

  const out = [];

  for (const line of s.slice(i + PLUGIN_TITLE.length).split('\n').slice(1)) {
    if (line.startsWith('【')) break;
    if (line.startsWith('- ')) out.push(line.slice(2).trim());
  }

  return out.filter(Boolean);
}

/** 【可能想起的…】块里的「· 」行（到空行为止）。 */
export function recallBlockLines(text) {
  const s = String(text ?? '');
  const i = s.indexOf(RECALL_TITLE);

  if (i === -1) return [];

  const out = [];

  for (const line of s.slice(i).split('\n').slice(1)) {
    if (!line.trim()) break;
    if (line.startsWith('· ')) out.push(line.slice(2).trim());
  }

  return out;
}

/** 去掉记忆块后的唤醒文字（判「用上」时当上下文：她照着提示说的话不算用上了记忆）。 */
export function stripMemoryBlocks(text) {
  const s = String(text ?? '');
  const lines = s.split('\n');
  const out = [];
  let skip = false;

  for (const line of lines) {
    if (line.startsWith(RECALL_TITLE)) { skip = 'recall'; continue; }

    if (skip === 'recall' && !line.trim()) { skip = false; continue; }

    if (skip) continue;

    out.push(line);
  }

  return out.join('\n');
}

/** 妹妹这一轮拿什么找：桥接给插件的【对方刚说】块；没有就唤醒文字最后 300 字。 */
export function whaleQuery(wake) {
  const s = String(wake ?? '');
  const m = /【对方刚说】\n([\s\S]*?)(?:\n\n|$)/.exec(s);

  return maskDigits((m ? m[1] : s.slice(-300)).trim());
}

/** 姐姐这一轮拿什么找：最后一个「[北京时间 …]」那行后面的消息（去掉 [#id]）；没有就最后 300 字。 */
export function sisterQuery(prompt) {
  const s = String(prompt ?? '');
  const i = s.lastIndexOf('[北京时间');
  const body = i === -1 ? s.slice(-300) : s.slice(s.indexOf('\n', i) + 1 || s.length);

  return maskDigits(body.replaceAll(/\[#-?\d+\]\s*/g, '').trim().slice(0, 400));
}

// ── 存档 → 回合 ──
const SEND_TOOL_RE = /(?:qq_send_message|qq_reply|douyin_chat_send|send_message|_say)$/;

function sentTexts(args) {
  let a = args;

  if (typeof a === 'string') try { a = JSON.parse(a); } catch { return []; }

  const out = [];

  for (const k of ['message', 'text', 'messages', 'content']) {
    const v = a?.[k];

    if (typeof v === 'string') out.push(v);
    else if (Array.isArray(v)) for (const x of v) if (typeof x === 'string') out.push(x);
  }

  return out;
}

/**
 * DSH 会话存档的事件（decodeZstdLines 解出来的、按顺序）→ 回合：
 * { sid, at, wake, query, old: [{text, src:'plugin'|'recall'}], outs: [她发出去的话] }。时间减掉 skewMs（本机钟快多少）。
 */
export function parseDshTurns(events, { sid = '', skewMs = 0 } = {}) {
  const turns = [];
  let cur = null;

  for (const raw of events) {
    let e = raw;

    if (typeof e === 'string') try { e = JSON.parse(e); } catch { continue; }

    const t = e?.type;

    if (t === 'turn/start') {
      cur = { sid, at: Number(e.time) - skewMs, wake: '', old: [], outs: [] };
      turns.push(cur);
      continue;
    }

    if (!cur) continue;

    if (t === 'user/message') {
      const text = (e.data?.content || []).map((c) => c?.text || '').join('');

      if (text.startsWith('Current runtime context')) {
        for (const l of pluginMemoryLines(text)) cur.old.push({ text: l, src: 'plugin' });
      } else if (!cur.wake) {
        cur.wake = text;

        for (const l of recallBlockLines(text)) cur.old.push({ text: l, src: 'recall' });
      }
    } else if (t === 'tool/call' && SEND_TOOL_RE.test(String(e.data?.name || ''))) cur.outs.push(...sentTexts(e.data?.arguments));
  }

  for (const x of turns) x.query = whaleQuery(x.wake);

  return turns.filter((x) => x.wake);
}

/** 姐姐的 Claude 会话记录（jsonl 解出来的行）→ 回合。她直接写的字就是发出去的话；「[不回]」不算。 */
export function parseClaudeTurns(rows, { skewMs = 0 } = {}) {
  const turns = [];
  let cur = null;

  for (const r of rows) {
    const c = r?.message?.content;

    if (r?.type === 'user') {
      const isPrompt = typeof c === 'string' || (Array.isArray(c) && c.length > 0 && c.every((b) => b?.type === 'text'));

      if (!isPrompt || r.isMeta) continue;

      const text = typeof c === 'string' ? c : c.map((b) => b.text || '').join('');

      cur = { sid: String(r.sessionId || ''), at: Date.parse(r.timestamp) - skewMs, wake: text, old: recallBlockLines(text).map((l) => ({ text: l, src: 'recall' })), outs: [] };
      turns.push(cur);
    } else if (r?.type === 'assistant' && cur && Array.isArray(c)) {
      for (const b of c) {
        if (b?.type === 'text' && b.text && !/^\s*\[不回\]\s*$/.test(b.text)) cur.outs.push(b.text);
        else if (b?.type === 'tool_use' && SEND_TOOL_RE.test(String(b.name || ''))) cur.outs.push(...sentTexts(b.input));
      }
    }
  }

  for (const x of turns) x.query = sisterQuery(x.wake);

  return turns.filter((x) => Number.isFinite(x.at));
}

// ── 用上没有（不调模型） ──
const USE_DROP_RE = /\[[^[\]]{0,80}\]|https?:\/\/\S+|@\S+/g;
const SEG_RE = /[一-鿿A-Z0-9]+/gi;
const CJK_RE = /[一-鿿]/g;
const useText = (t) => (maskDigits(String(t ?? '').replaceAll(USE_DROP_RE, ' ')).toLowerCase().match(SEG_RE) || []).join('\u0001');

/**
 * 她发出去的话里，有多少字是照着 mem 说的（4 字一截，见文件头）。alsoIn 给了的话，截还得同时出现在 alsoIn 里
 * （判「新办法带的东西里也有这句」）。返回被盖住的字数。
 */
export function usedChars(mem, outs, ctx = '', { gram = CARRY.gram, alsoIn = null } = {}) {
  const m = useText(mem);
  const cx = useText(ctx);
  const al = alsoIn === null ? null : useText(alsoIn);
  let cover = 0;

  if (!m) return 0;

  for (const o of outs || []) {
    const t = useText(o);
    const cov = new Set();

    for (let k = 0; k + gram <= t.length; k += 1) {
      const w = t.slice(k, k + gram);

      if (w.includes('\u0001') || (w.match(CJK_RE) || []).length < 3 || !m.includes(w) || cx.includes(w)) continue;
      if (al !== null && !al.includes(w)) continue;

      for (let j = k; j < k + gram; j += 1) cov.add(j);
    }

    cover += cov.size;
  }

  return cover;
}

// ── 新办法 ──
/** 会话开头冻住的那一块：她写的几页 + 场景目录（名字、一句概括）。 */
export function frozenBlock({ pages = [], scenes = [] }) {
  const parts = pages.filter((p) => String(p.text || '').trim()).map((p) => `【${p.label}】\n${String(p.text).trim()}`);

  if (scenes.length > 0) parts.push(`【这段日子】\n${scenes.map((s) => `- ${s.name}：${s.summary || ''}`).join('\n')}`);

  return parts.join('\n\n');
}

/** 一条经历带进去时的样子（只为数字数）。 */
export const entryLine = (it) => `- ${it.times?.[0] ? `${it.times[0]}：` : ''}${it.summary}`;

/** 这条经历在那一轮能不能用：night = 发生在更早的一天（每晚才抽，当天的还没进库）；none = 发生在这轮之前就算。 */
export function usableAt(it, atMs, lag = 'night') {
  const ts = (it.times || []).map(timeMs).filter(Number.isFinite);

  if (ts.length === 0) return false;

  const first = Math.min(...ts);

  return lag === 'none' ? first < atMs : bjDay(first) < bjDay(atMs);
}

/**
 * 把回合按会话、按时间走一遍，算新办法每轮带什么，跟旧办法比。只算不写。
 * entries：L1 当前条目；scenes：L2 当前场景；vecOf(item) / qVec(turn) / lineVec(text)：向量（没有就退回字面相似）。
 * emitFrom：早于这个时间的回合只用来「记住会话里带过什么」，不出行。
 */
export function compareTurns(turns, { entries, scenes = [], frozen = '', vecOf = () => null, qVec = () => null, lineVec = () => null, lag = 'night', emitFrom = -Infinity, emitTo = Infinity, cfg = CARRY, scopeOf = null } = {}) {
  const byId = new Map(entries.map((it) => [it.id, it]));
  const sceneVecs = scenes.map((s) => ({ s, c: centroid((s.members || []).map((id) => byId.get(id)).filter(Boolean), vecOf) }));
  const sessions = new Map();
  const rows = [];

  const simQ = (t, it) => {
    const a = qVec(t);
    const b = vecOf(it);

    return a && b ? { s: cosine(a, b), vec: true } : { s: bigramSim(t.query, it.summary), vec: false };
  };

  const covers = (line, it) => {
    const a = lineVec(line);
    const b = vecOf(it);

    return a && b ? cosine(a, b) >= cfg.coverVec : bigramSim(line, it.summary) >= cfg.coverLit;
  };

  for (const t of [...turns].sort((a, b) => a.at - b.at)) {
    let ss = sessions.get(t.sid);
    const first = !ss;

    if (!ss) { ss = { carried: new Set(), oldSeen: new Set() }; sessions.set(t.sid, ss); }

    // 就近
    // 2026-11-06 记#3：抖音朋友私下说的只在老大私聊里；回放的回合不知道是哪个会话，就当不是
    const allowed = (it) => !scopeOf || policyFor(scopeOf(it), t.viewer || {}).show;
    const pool = entries.filter((it) => usableAt(it, t.at, lag) && !ss.carried.has(it.id) && allowed(it));
    const scored = pool.map((it) => ({ it, ...simQ(t, it) })).filter((x) => x.s >= (x.vec ? cfg.vecMin : cfg.litMin)).sort((a, b) => b.s - a.s);
    const pick = scored.slice(0, cfg.topK).map((x) => x.it);
    // 场景命中：这轮跟哪个场景最近，够近就从里面补最重的几条
    const q = qVec(t);
    let scene = null;

    if (q) {
      const best = sceneVecs.filter((x) => x.c).map((x) => ({ sc: x.s, sim: cosine(q, x.c) })).sort((a, b) => b.sim - a.sim)[0];

      if (best && best.sim >= cfg.sceneMin) {
        scene = best.sc.name;
        const extra = (best.sc.members || []).map((id) => byId.get(id)).filter((it) => it && !pick.includes(it) && pool.includes(it))
          .sort((a, b) => (b.weight || 0) - (a.weight || 0)).slice(0, cfg.scenePick);
        pick.push(...extra);
      }
    }

    const picked = pick.slice(0, cfg.maxPerTurn);

    for (const it of picked) ss.carried.add(it.id);

    const carriedItems = [...ss.carried].map((id) => byId.get(id)).filter(Boolean);
    const carriedText = `${frozen}\n${carriedItems.map(entryLine).join('\n')}`;
    // 旧办法这轮带的，跟新办法比
    const ctx = stripMemoryBlocks(t.wake);
    let covered = 0, repeat = 0, usedOld = 0;
    const missed = [];
    const thisTurn = new Set();

    for (const o of t.old) {
      if (ss.oldSeen.has(o.text)) repeat += 1;

      ss.oldSeen.add(o.text);

      if (thisTurn.has(o.text)) continue; // 同一轮里几次快照都带了同一行：比一次就够

      thisTurn.add(o.text);
      const cov = carriedItems.some((it) => covers(o.text, it));

      if (cov) covered += 1;

      const u = usedChars(o.text, t.outs, ctx, cfg);

      if (u < cfg.useCover) continue;

      usedOld += 1;

      if (!cov && usedChars(o.text, t.outs, ctx, { ...cfg, alsoIn: carriedText }) < cfg.useCover) missed.push({ src: o.src, text: o.text });
    }

    const usedNew = picked.filter((it) => usedChars(it.summary, t.outs, ctx, cfg) >= cfg.useCover);

    if (t.at < emitFrom || t.at > emitTo) continue;

    const oldChars = t.old.reduce((n, o) => n + o.text.length + 3, 0);

    rows.push({
      at: t.at, day: bjDay(t.at), sid: t.sid, lag,
      old: { lines: t.old.length, chars: oldChars, plugin: t.old.filter((o) => o.src === 'plugin').length, recall: t.old.filter((o) => o.src === 'recall').length, uniq: thisTurn.size, repeat },
      new: { ids: picked.map((it) => it.id), chars: picked.reduce((n, it) => n + entryLine(it).length + 1, 0), frozen: first ? frozen.length : 0, scene, ...(scopeOf ? { labeled: picked.filter((it) => policyFor(scopeOf(it), t.viewer || {}).label).length } : {}) },
      overlap: covered, used: { old: usedOld, new: usedNew.map((it) => it.id) },
      missed: missed.map((m) => ({ src: m.src, text: clipSafe(m.text, 80) })),
      newUsed: usedNew.map((it) => clipSafe(it.summary, 60))
    });
  }

  return rows;
}

/** 报告和日志里的文字：遮长数字、去 [#id]、截短。 */
export function clipSafe(t, n) {
  const s = maskDigits(String(t ?? '').replaceAll(/\[#-?\d+\]/g, '')).replaceAll(/\s+/g, ' ').trim();

  return [...s].length > n ? `${[...s].slice(0, n).join('')}…` : s;
}

/** 一天的行 → 统计。tpc：每字约几 token（估算）。 */
export function summarize(rows, { tpc = 1 } = {}) {
  const n = rows.length;
  const sum = (f) => rows.reduce((a, r) => a + f(r), 0);
  const oldChars = sum((r) => r.old.chars);
  const newChars = sum((r) => r.new.chars);
  const frozen = sum((r) => r.new.frozen);
  const oldLines = sum((r) => r.old.lines);
  const sessions = new Set(rows.map((r) => r.sid)).size;
  const per = (x) => (n ? Math.round(x / n) : 0);

  return {
    turns: n, sessions,
    oldPerTurn: per(oldChars), newPerTurn: per(newChars), frozenPerSession: sessions ? Math.round(frozen / sessions) : 0,
    savedPerTurn: per(oldChars - newChars), savedPerTurnWithFrozen: per(oldChars - newChars - frozen),
    savedTokensPerTurn: Math.round(per(oldChars - newChars) * tpc),
    oldLines, oldUniq: sum((r) => r.old.uniq ?? r.old.lines), oldRepeat: sum((r) => r.old.repeat), overlap: sum((r) => r.overlap),
    newLines: sum((r) => r.new.ids.length), sceneHits: rows.filter((r) => r.new.scene).length,
    usedOld: sum((r) => r.used.old), usedNew: sum((r) => r.used.new.length),
    missed: sum((r) => r.missed.length), missedTurns: rows.filter((r) => r.missed.length > 0).length,
    examples: {
      missed: rows.flatMap((r) => r.missed.map((m) => ({ ...m, day: r.day }))).slice(0, 5),
      newUsed: rows.flatMap((r) => r.newUsed).slice(0, 3)
    }
  };
}

const pct = (a, b) => (b ? `${Math.round((a / b) * 100)}%` : '—');

export function renderCarryReport(day, byWho) {
  const out = [`# 带记忆（影子）${day}`, '', '只算、不带：她们看到的、记忆插件、提示一样没改。旧办法照实从会话存档里读，新办法是「开头冻住她写的几页 + 场景目录，每轮只带有关的几条经历、带过不重带」算出来的。', '开头冻住那块里她写的几页，现在的提示里有没有已经带着还没查清，所以「省多少」给两个数：不算这块、算上这块。', ''];

  for (const [w, s] of Object.entries(byWho)) {
    out.push(`## ${s.name || w}`, '');

    if (!s.turns) { out.push('这天没有回合。', ''); continue; }

    out.push(
      `- 回合 ${s.turns} 个，会话 ${s.sessions} 段${s.lag === 'none' ? '（按「经历随时进库」算的，偏乐观）' : '（经历每晚才进库：当天发生的当天带不上）'}`,
      `- 旧办法每轮平均带 ${s.oldPerTurn} 字，共 ${s.oldLines} 行，其中 ${pct(s.oldRepeat, s.oldLines)} 是这段会话前面已经带过的原样一行`,
      `- 新办法每轮平均带 ${s.newPerTurn} 字（共 ${s.newLines} 条，场景补的回合 ${s.sceneHits} 个）；会话开头冻住一次平均 ${s.frozenPerSession} 字（能吃缓存）`,
      `- 每轮省 ${s.savedPerTurn} 字（约 ${s.savedTokensPerTurn} token，估算）；把开头那块也摊进来算，每轮省 ${s.savedPerTurnWithFrozen} 字`,
      `- 重合：旧办法带的行里（同一轮重复的算一次）${pct(s.overlap, s.oldUniq)} 新办法也带了（意思相近的经历）`,
      `- 用上：旧办法带的她用上了 ${s.usedOld} 行；新办法带的她用上了 ${s.usedNew} 条`,
      `- 漏了：${s.missed} 次（${s.missedTurns} 个回合）——旧办法带过、她这轮真用上了、新办法没带`,
      ''
    );

    if (s.examples.missed.length > 0) out.push('漏了的例子：', ...s.examples.missed.map((m) => `- （${m.src === 'plugin' ? '记忆插件' : '想起'}）${m.text}`), '');
    if (s.examples.newUsed.length > 0) out.push('新办法带了、她也用上的：', ...s.examples.newUsed.map((t) => `- ${t}`), '');
  }

  return `${out.join('\n')}\n`;
}

// ── 读存档 ──
export function readJsonl(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

/** 某目录下 mtime ≥ since 的文件（递归一层：DSH 是 session-xxx/session.v4.jsonl.zstd）。 */
export function recentFiles(dir, since, match) {
  const out = [];
  let names = [];

  try { names = fs.readdirSync(dir); } catch { return out; }

  for (const n of names) {
    const p = path.join(dir, n);
    let st;

    try { st = fs.statSync(p); } catch { continue; }

    if (st.isDirectory()) {
      for (const m of fs.readdirSync(p)) {
        const q = path.join(p, m);

        if (match(m)) { try { if (fs.statSync(q).mtimeMs >= since) out.push({ file: q, sid: n }); } catch { /* 刚被挪走 */ } }
      }
    } else if (match(n) && st.mtimeMs >= since) out.push({ file: p, sid: n.replace(/\.[^.]+$/, '') });
  }

  return out;
}

/**
 * 跑一回：读窗口里有回合的会话（整段读，前面的回合用来记住带过什么），算每轮，追加进 带记忆影子.jsonl（同一回合不重复写），
 * 返回这回出的行。loadTurns(since) → 回合数组；embed(texts) → 向量（可为 null）。
 */
export async function runCarry({ brainDir, who, root = '', frozenPages = [], loadTurns, embed = null, from, to, lag = 'night', dry = false, now = () => Date.now(), log = () => {} }) {
  const turns = await loadTurns(from);
  const store = createExperienceStore(brainDir);
  const entries = store.current().filter((it) => it.summary);
  const scenes = createSceneStore(brainDir).current().filter((s) => !s.dissolved);
  const frozen = frozenBlock({ pages: frozenPages, scenes });
  const live = new Set(turns.filter((t) => t.at >= from && t.at <= to).map((t) => t.sid));
  const use = turns.filter((t) => live.has(t.sid) && t.at <= to);
  let qVec = () => null, lineVec = () => null;

  if (embed && use.length > 0) {
    try {
      const need = entries.filter((it) => !store.vectorOf(it));

      if (need.length > 0) {
        const vs = await embed(need.map((it) => it.summary));

        for (const [i, it] of need.entries()) store.setVector(it, vs[i]);

        if (!dry) store.saveVectors();
      }

      const qs = [...new Set(use.map((t) => t.query).filter(Boolean))];
      const ls = [...new Set(use.flatMap((t) => t.old.map((o) => o.text)))];
      const vs = await embed([...qs, ...ls]);
      const qm = new Map(qs.map((q, i) => [q, vs[i]]));
      const lm = new Map(ls.map((l, i) => [l, vs[qs.length + i]]));
      qVec = (t) => qm.get(t.query) || null;
      lineVec = (l) => lm.get(l) || null;
    } catch (error) {
      log(`向量没算成，退回字面相似：${error?.message ?? error}`);
    }
  }

  const read = root ? createFileCache(root) : null;
  const scopeOf = read ? (it) => scopeOfItem(it, read) : null;
  const rows = compareTurns(use, { entries, scenes, frozen, vecOf: (it) => store.vectorOf(it), qVec, lineVec, lag, emitFrom: from, emitTo: to, scopeOf });
  const P = carryPaths(brainDir);
  const have = new Set(readJsonl(P.rows).map((r) => `${r.sid}|${r.at}`));
  const fresh = rows.filter((r) => !have.has(`${r.sid}|${r.at}`));

  if (!dry) {
    fs.mkdirSync(P.dir, { recursive: true });

    if (fresh.length > 0) fs.appendFileSync(P.rows, `${fresh.map((r) => JSON.stringify({ ...r, who, runAt: now() })).join('\n')  }\n`);

    fs.writeFileSync(P.state, JSON.stringify({ lastTo: to, lastRunAt: now() }, null, 1));
  }

  log(`回合 ${rows.length} 个（${dry ? '试跑没写' : `新写 ${fresh.length}`}），经历 ${entries.length} 条，场景 ${scenes.length} 个`);

  return { rows, fresh: fresh.length };
}

/** 妹妹：DSH 会话存档（<dsh>/sessions/--E-qq-bridge-state-agents--/session-xxx/session.v4.jsonl.zstd）里 since 之后动过的会话。 */
export async function loadWhaleTurns(dir, since, { skewMs = 0 } = {}) {
  const { decodeZstdLines } = await import('./chatlog-backfill.js');
  const out = [];

  for (const f of recentFiles(dir, since, (n) => n === 'session.v4.jsonl.zstd')) {
    try { out.push(...parseDshTurns(decodeZstdLines(fs.readFileSync(f.file)), { sid: f.sid, skewMs })); } catch { /* 坏档跳过 */ }
  }

  return out;
}

/** 姐姐：她 Claude 会话记录（~/.claude/projects/<她家目录的写法>/ 下的 jsonl）里 since 之后动过的会话。 */
export async function loadSisterTurns(dir, since, { skewMs = 0 } = {}) {
  const out = [];

  for (const f of recentFiles(dir, since, (n) => n.endsWith('.jsonl'))) out.push(...parseClaudeTurns(readJsonl(f.file), { skewMs }));

  return out;
}

/** Claude 把工作目录写成 projects 下的文件夹名：非字母数字都换成「-」。 */
export const claudeProjectSlug = (cwd) => String(cwd).replaceAll(/[^A-Z0-9]/gi, '-');
