// 从聊天记录里抽「瞬间」（2026-11-05 老大：姐姐的瞬间只有 7 条，妹妹有一千多条；两个人都修一下）。
//
// 为什么从聊天记录抽：妹妹的瞬间大多是 episode-extract.js 从她的 DSH 会话记录里抽的（换会话时才抽），
// 姐姐跑的是 Claude 命令行，没有那份记录，她的瞬间只有自己手动留的几条。两个人都有一样格式的聊天记录
// （src/chatlog.js：<日期>-<会话>.md，每行「- HH:MM **谁**：话」，北京时间），所以这里从聊天记录抽，两个人同一套。
//   · 姐姐：这就是她的瞬间来源。
//   · 妹妹：补上 DSH 那边还没抽到的（正在用的会话要等换会话才抽；会话记录丢了的那几段）。已经有瞬间的那几分钟一律跳过，不会重复。
//
// 跟 episode-extract.js 同一套口径：
//   一次交流 = 她的一串连续发言（同一个会话、间隔 ≤2 分钟、中间没人插话）+ 发言前 10 分钟内别人的话（最多 6 句）。
//   什么算「有分量」（够一条就留）：
//     ① 前后 5 分钟内她记过东西（姐姐从她的 Claude 会话记录里认：记本子、碎碎念、成长札记、留瞬间这些工具；妹妹的 DSH 抽取本来就看这个）；
//     ② 心情时间线在 [前 5 分钟, 后 10 分钟] 里有 |delta| ≥ 3，或某种情绪一次变 ≥ 4——每次心情变动只算给离它最近的那一次交流
//        （姐姐的心情改得少、一次变得多，119 行里 109 行都过线；不这样一次变动会把群里前后十分钟的每句话都算成瞬间）；
//     ③ 老大私聊里，老大 3 分钟内连说 ≥2 句而她回了；
//     ④ 对话里带明显的情绪词（episode-extract.js 的 STRONG_RE）。
//   聊天记录里没有她当时心里的话（姐姐的会话记录里推理是加密的，读不到），inner 留空。
// 增量：瞬间/聊天记录抽过.json 记着每个文件的字节数，没变就不再看。
// 隐私：只取聊天原文和说话人的称呼；7 位以上的数字一律抹成「…」。
import fs from 'node:fs';
import path from 'node:path';
import { EPISODE_LIMITS, detectCall, moodSnapshot, normalizeEpisode } from './episodes.js';
import { rowsSwing } from './mood.js';
import { STRONG_RE } from './episode-extract.js';
import { parseChatLogLine, safeName } from './chatlog.js';
import { addMomentRefs } from './experience-moments.js'; // 2026-11-06 记#11：瞬间 ↔ 聊天记录的行

const WINDOW = Object.freeze({ themBeforeMs: 10 * 60e3, clusterGapMs: 2 * 60e3, anchorMs: 5 * 60e3, moodBeforeMs: 5 * 60e3, moodAfterMs: 10 * 60e3, moodNearMs: 15 * 60e3, ownerBurstMs: 3 * 60e3, existingMs: 3 * 60e3 });
const FILE_RE = /^(\d{4}-\d{2}-\d{2})(?:-(.+))?\.md$/;
export const OWNER_NAMES = ['老大', '老爹', '主人', '爸爸', '爸', '老爸', '父亲'];
const scrub = (s) => String(s ?? '').replace(/\d{7,}/g, '…');

/**
 * 聊天记录文件名 → 瞬间的会话 key（跟各自的瞬间文件、想起时的标签对得上）。认不出来返回 ''（不抽）。
 * ctx：{ who: 'whale'|'sister', ownerQQ, fishQQ, sisterQQ, groupIds: { 群名: 群号 }, peopleIds: { 昵称: QQ号 } }
 */
export function chatLogKey(fileName, ctx = {}) {
  const m = FILE_RE.exec(path.basename(fileName));
  if (!m) return '';
  const tail = m[2] || '';
  const num = (s) => (/^\d{5,12}$/.test(s) ? s : '');
  if (tail === '老大') return ctx.ownerQQ ? `private:${ctx.ownerQQ}` : '';
  if (tail.startsWith('群')) {
    const name = tail.slice(1);
    const gid = num(name) || ctx.groupIds?.[name] || ctx.groupIds?.[safeName(name)] || '';
    return gid ? `group:${gid}` : '';
  }
  if (ctx.who === 'sister') {
    if (tail === '') return ctx.fishQQ ? `private:${ctx.fishQQ}` : '';   // 姐姐跟小鲸鱼的私聊，文件名不带后缀
    return '';                                                            // 说说之类的不抽
  }
  if (tail === '姐姐') return ctx.sisterQQ ? `private:${ctx.sisterQQ}` : '';
  if (tail === '抖音老大') return 'douyin:dm';
  if (tail.startsWith('抖音')) return tail.length > 2 ? `douyin:friend:${tail.slice(2)}` : '';
  if (tail.startsWith('私聊')) { const n = tail.slice(2); const id = num(n) || ctx.peopleIds?.[n] || ''; return id ? `private:${id}` : ''; }
  return '';
}

/** 一个聊天记录文件 → [{ at（本机毫秒）, who, text, n（第几行，从 1 起）}]。day 是文件名里的北京日期，skewMs 是本机比真实时间快多少。 */
export function readChatLog(text, day, skewMs = 0) {
  const out = [];
  for (const [i, line] of String(text ?? '').split(/\r?\n/).entries()) {
    const p = parseChatLogLine(line);
    if (!p) continue;
    const real = Date.parse(`${day}T${p.hm}:00+08:00`);
    if (!Number.isFinite(real)) continue;
    out.push({ at: real + (Number(skewMs) || 0), who: p.who, text: p.text.trim(), n: i + 1 });
  }
  return out;
}

/**
 * 从一个会话一天的发言里抽瞬间。lines 来自 readChatLog。
 * opts：{ key, selfNames, ownerKey, moodTimeline, anchors（本机毫秒）, existing（这个 key 已有瞬间的 at 列表） }
 * 返回 normalizeEpisode 过的瞬间（source: 'extract'，tags 里带「聊天记录」）；另带 srcLines（这个瞬间用到的行号，不存进瞬间，extractChatLogDir 记进对照表）。
 */
export function extractChatLogEpisodes(lines, { key, selfNames = [], ownerKey = '', moodTimeline = [], anchors = [], existing = [] } = {}) {
  const self = new Set(selfNames);
  const isOwnerChat = key === ownerKey || key === 'douyin:dm';
  const isOwner = (who) => OWNER_NAMES.includes(who) || (isOwnerChat && !self.has(who));
  const timeline = (Array.isArray(moodTimeline) ? moodTimeline : []).filter((r) => r && Number.isFinite(Number(r.at))).sort((a, b) => a.at - b.at);
  const rows = [...lines].sort((a, b) => a.at - b.at);

  // 她的连续发言聚成一次交流，中间有人插话就断开
  const clusters = [];
  rows.forEach((r, i) => {
    if (!self.has(r.who)) return;
    const last = clusters[clusters.length - 1];
    if (last && last.endIdx === i - 1 && r.at - last.end <= WINDOW.clusterGapMs) { last.items.push(r); last.end = r.at; last.endIdx = i; }
    else clusters.push({ start: r.at, end: r.at, startIdx: i, endIdx: i, items: [r] });
  });

  // 每行过线的心情变动，只归给离它最近的那一次交流（在窗口里的）
  const moodHit = new Map();
  for (const r of timeline) {
    const sw = rowsSwing([r]);
    if (!(sw.d >= 3 || sw.dd >= 4)) continue;
    let best = null, bestD = Infinity;
    for (const c of clusters) {
      if (r.at < c.start - WINDOW.moodBeforeMs || r.at > c.end + WINDOW.moodAfterMs) continue;
      const d = r.at < c.start ? c.start - r.at : r.at > c.end ? r.at - c.end : 0;
      if (d < bestD) { best = c; bestD = d; }
    }
    if (best) { const h = moodHit.get(best) || { d: 0, dd: 0 }; moodHit.set(best, { d: Math.max(h.d, sw.d), dd: Math.max(h.dd, sw.dd) }); }
  }

  const consumed = new Set();
  const out = [];
  for (const c of clusters) {
    const them = [];
    for (let i = c.startIdx - 1; i >= 0; i -= 1) {
      const r = rows[i];
      if (c.start - r.at > WINDOW.themBeforeMs) break;
      if (self.has(r.who) || consumed.has(i)) continue;
      them.unshift({ i, r });
    }
    for (const t of them) consumed.add(t.i);
    const themRows = them.slice(-6).map((t) => t.r);
    const me = c.items.map((r) => r.text).filter(Boolean).slice(0, 6);
    if (!me.length) continue;
    // 这几分钟已经有瞬间（她自己留的、DSH 抽过的）就不再抽
    if (existing.some((at) => at >= c.start - WINDOW.existingMs && at <= c.end + WINDOW.existingMs)) continue;

    const anchored = anchors.some((t) => Math.abs(t - c.start) <= WINDOW.anchorMs || Math.abs(t - c.end) <= WINDOW.anchorMs);
    const { d: moodDelta, dd: dimDelta } = moodHit.get(c) || { d: 0, dd: 0 };
    const ownerLines = themRows.filter((r) => isOwner(r.who));
    const ownerBurst = key === ownerKey && ownerLines.length >= 2 && ownerLines[ownerLines.length - 1].at - ownerLines[0].at <= WINDOW.ownerBurstMs;
    const strong = STRONG_RE.test([...themRows.map((r) => r.text), ...me].join('\n'));
    if (!(anchored || moodDelta >= 3 || dimDelta >= 4 || ownerBurst || strong)) continue;

    let mood = null;
    const near = timeline.map((r) => ({ r, d: Math.abs(r.at - c.start) })).filter((x) => x.d <= WINDOW.moodNearMs).sort((a, b) => a.d - b.d)[0]?.r;
    if (near) {
      const snap = moodSnapshot({ mood: near.mood, dims: near.dims, updatedAt: near.at }, near.at);
      if (snap) mood = { ...snap, ...(moodDelta ? { d: moodDelta } : {}), ...(dimDelta ? { dd: dimDelta } : {}) };
    }
    const label = isOwnerChat ? '主人' : key.startsWith('douyin:friend:') ? key.slice(14) : key.startsWith('group:') ? '群友' : '对方';
    const srcLines = [...themRows, ...c.items].map((r) => r.n).filter(Boolean).sort((a, b) => a - b);
    out.push({ ...normalizeEpisode({
      at: c.start, key, sid: 'chatlog', who: label,
      them: themRows.map((r) => scrub(`${r.who}：${r.text}`)),
      me: me.map(scrub), inner: '', mood,
      call: isOwnerChat ? detectCall(me) : '', felt: '',
      tags: ['聊天记录', anchored ? '记过' : '', moodDelta >= 3 || dimDelta >= 4 ? '心情波动' : '', ownerBurst ? '主人连说' : '', strong ? '有情绪' : ''].filter(Boolean),
      source: 'extract'
    }), srcLines });
  }
  return out;
}

/** 写一条；文件正被别的进程读着（Windows 上改名会失败）就等一下再试，最多 5 次，还不行就算了。 */
function appendRetry(store, ep) {
  for (let i = 0; i < 5; i += 1) {
    try { return store.append(ep); } catch (e) {
      if (i === 4) return { ok: false, error: e?.message || String(e) };
      const until = Date.now() + 200 * (i + 1);
      while (Date.now() < until) { /* 短暂等一下 */ }
    }
  }
  return { ok: false };
}

/**
 * 抽一个人的聊天记录目录。返回 { files, skipped, unknown:[文件名], episodes, appended, deduped }。
 * env：{ who, chatLogsDir, store, indexFile, ctx（给 chatLogKey）, selfNames, ownerKey, moodTimeline, anchors, sinceDay, force, dry, refsFile, relOf }
 * refsFile 给了就把「瞬间 → 文件 + 行」记进对照表（src/experience-moments.js）；relOf(绝对路径) → 相对项目根。
 */
export function extractChatLogDir(env) {
  const { chatLogsDir, store, indexFile = '', ctx = {}, selfNames, ownerKey = '', moodTimeline = [], anchors = [], sinceDay = '', force = false, dry = false } = env;
  let index = { version: 1, files: {} };
  if (indexFile) { try { index = JSON.parse(fs.readFileSync(indexFile, 'utf8')); } catch { /* 第一次 */ } index.files = index.files && typeof index.files === 'object' ? index.files : {}; }
  const res = { files: 0, skipped: 0, unknown: [], episodes: 0, appended: 0, deduped: 0, perKey: {} };
  const newRefs = {};
  const relOf = env.relOf || ((p) => p);
  const names = fs.existsSync(chatLogsDir) ? fs.readdirSync(chatLogsDir).filter((f) => FILE_RE.test(f)).sort() : [];
  for (const name of names) {
    const day = FILE_RE.exec(name)[1];
    if (sinceDay && day < sinceDay) continue;
    const key = chatLogKey(name, ctx);
    if (!key) { res.unknown.push(name); continue; }
    const file = path.join(chatLogsDir, name);
    const bytes = fs.statSync(file).size;
    if (!force && index.files[name]?.bytes === bytes) { res.skipped += 1; continue; }
    res.files += 1;
    const lines = readChatLog(fs.readFileSync(file, 'utf8'), day, ctx.skewMs);
    const existing = store ? store.list(key).map((e) => e.at) : [];
    const eps = extractChatLogEpisodes(lines, { key, selfNames, ownerKey, moodTimeline, anchors, existing });
    res.episodes += eps.length;
    res.perKey[key] = (res.perKey[key] || 0) + eps.length;
    // 只往空位里加：这个会话的瞬间满了（每个 300 条）就不加，不挤掉已有的（妹妹 DSH 抽的带着当时心里的话，比这里抽的值钱）
    if (!dry && store) {
      let room = (env.perKey || EPISODE_LIMITS.perKey) - existing.length;
      for (const ep of [...eps].sort((a, b) => b.at - a.at)) {
        if (room <= 0) { res.full = (res.full || 0) + 1; continue; }
        const r = appendRetry(store, ep);
        if (!r.ok) { res.failed = (res.failed || 0) + 1; continue; }
        if (r.id && ep.srcLines?.length) newRefs[r.id] = { file: relOf(file), lines: ep.srcLines, by: 'chatlog' };
        if (r.deduped) res.deduped += 1; else { res.appended += 1; room -= 1; }
      }
    }
    index.files[name] = { bytes, episodes: eps.length };
  }
  if (indexFile && !dry) { fs.mkdirSync(path.dirname(indexFile), { recursive: true }); fs.writeFileSync(indexFile, JSON.stringify(index, null, 2)); }
  if (env.refsFile && !dry) addMomentRefs(env.refsFile, newRefs);
  return res;
}
