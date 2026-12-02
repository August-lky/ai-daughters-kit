// 瞬间 ↔ 聊天记录的行（全身打通检查 记#11，2026-11-06）。同一件事在瞬间、聊天记录、L1 三处都有，以前只能靠文字猜。
// 共用键是「文件 + 行」（L1 的 refs 本来就是）。瞬间的编号 epId 不变，所以对照表按 epId 记，不依赖瞬间的指纹（th 还在改）。
//
// 单放一张表 <脑子>/经历/瞬间出处.json：{ version, items: { epId: { file, lines: [行号], by: 'chatlog' | 'text', hits, of } } }。
// **不动她们的瞬间文件**：瞬间的字段有白名单（episodes.js 的 normalizeEpisode），瞬间文件改了字还会让索引重算。
//   · 从聊天记录抽的（episode-chatlog.js）：抽的时候就知道是哪几行，by: chatlog；
//   · 老的、DSH 抽的、她自己留的：每晚按文字回填，by: text。文字对不上就不记，不猜。
// 这个目录不进回忆索引。只读她们的数据，不进提示。
import fs from 'node:fs';
import path from 'node:path';
import { experiencePaths, parseChatLog, writeJsonAtomic } from './experience.js';
import { bjFormat, bjShiftDay } from './bj-time.js';

const scrub = (s) => String(s ?? '').replaceAll(/\s+/g, ' ').replaceAll(/\d{7,}/g, '…').trim();
const MATCH_WINDOW_MIN = 180; // 瞬间的 at 和原话差这么久以内才算同一处（DSH 抽的 at 跟聊天记录的分钟对不太齐）

export const momentRefsFile = (brainDir) => path.join(experiencePaths(brainDir).dir, '瞬间出处.json');

export function loadMomentRefs(brainDir) {
  try { return JSON.parse(fs.readFileSync(momentRefsFile(brainDir), 'utf8')).items || {}; } catch { return {}; }
}

/** 往表里加几条（抽瞬间时调）。已有的不盖：by chatlog 的最准，老的也不变。 */
export function addMomentRefs(file, entries) {
  if (Object.keys(entries).length === 0) return;

  let cur = {};

  try { cur = JSON.parse(fs.readFileSync(file, 'utf8')).items || {}; } catch { /* 第一次 */ }

  writeJsonAtomic(file, { version: 1, items: { ...entries, ...cur } });
}

/** 倒过来查：{ '文件#行': [epId…] }。 */
export function momentsByLine(refs) {
  const out = new Map();

  for (const [id, r] of Object.entries(refs)) {
    for (const n of r.lines || []) {
      const k = `${r.file}#${n}`;

      if (!out.has(k)) out.set(k, []);

      out.get(k).push(id);
    }
  }

  return out;
}

/** 一条 L1 经历指到哪几个瞬间（按文件 + 行）。 */
export function momentsOfItem(item, byLine) {
  const out = new Set();

  for (const r of item?.refs || []) for (const id of byLine.get(`${r.file}#${r.line}`) || []) out.add(id);

  return [...out];
}

/** 瞬间里的一行（me 是她的话；them 是「谁：话」）→ 可以拿去比的文字。太长被截过的（结尾 …）只比前面。 */
const sayOf = (line) => { const t = scrub(line);
  const i = t.indexOf('：');

  return i > 0 && i < 30 ? t.slice(i + 1).trim() : t; };

function dayIndex(chatDir, day, relOf, cache) {
  const k = `${chatDir}|${day}`;

  if (cache.has(k)) return cache.get(k);

  const rows = [];

  let names = [];

  try { names = fs.readdirSync(chatDir).filter((f) => f.startsWith(day) && f.endsWith('.md')); } catch { names = []; }

  for (const f of names) {
    let text = '';

    try { text = fs.readFileSync(path.join(chatDir, f), 'utf8'); } catch { continue; }

    for (const r of parseChatLog(text)) rows.push({ file: relOf(path.join(chatDir, f)), line: r.n, say: scrub(r.text), at: Date.parse(`${day}T${r.hm}:00+08:00`) });
  }

  cache.set(k, rows);

  return rows;
}

/**
 * 一个瞬间在聊天记录里是哪一处（纯逻辑）：时间近 + 文字一样。哪个文件对上的句子多算哪个。她说的一句都没对上不算（别人的话群里常重复）。
 * ep：瞬间那一行；real：瞬间的真实毫秒；rows：那几天的聊天行。没有就 null。
 */
export function locateMoment(ep, real, rows) {
  const me = (ep.me || []).map(sayOf).filter((s) => s.length >= 2);
  const them = (ep.them || []).map(sayOf).filter((s) => s.length >= 2);

  if (me.length === 0) return null;

  const same = (s, r) => (s.endsWith('…') ? r.say.startsWith(s.slice(0, -1)) : r.say === s);
  const near = rows.filter((r) => Math.abs(r.at - real) <= MATCH_WINDOW_MIN * 60e3);
  const byFile = new Map();

  for (const [list, isMe] of [[me, true], [them, false]]) {
    for (const s of list) {
      for (const r of near.filter((x) => same(s, x))) {
        const f = byFile.get(r.file) || byFile.set(r.file, { me: new Set(), them: new Set(), lines: new Set() }).get(r.file);
        (isMe ? f.me : f.them).add(s);
        f.lines.add(r.line);
      }
    }
  }

  const best = [...byFile].filter(([, f]) => f.me.size > 0).sort((a, b) => (b[1].me.size + b[1].them.size) - (a[1].me.size + a[1].them.size) || a[0].localeCompare(b[0]))[0];

  if (!best) return null;

  const [file, f] = best;

  return { file, lines: [...f.lines].sort((a, b) => a - b), hits: f.me.size + f.them.size, of: me.length + them.length };
}

/**
 * 每晚（老的第一次全回填）：瞬间文件里还没对过的，按文字找出处，写进对照表。不动瞬间文件。
 * momentsDir、chatDir 绝对路径；relOf(绝对路径) → 相对项目根（跟 L1 的 refs 同一个写法）。skewMs：瞬间的 at 是本机钟。
 * 返回 { total, known, linked, unmatched }。
 */
export function linkMoments({ brainDir, momentsDir, chatDir, relOf, skewMs = 0, dry = false }) {
  const refs = loadMomentRefs(brainDir);
  const add = {};
  const stats = { total: 0, known: 0, linked: 0, unmatched: 0 };
  const cache = new Map();
  let names = [];

  try { names = fs.readdirSync(momentsDir).filter((f) => f.endsWith('.jsonl')); } catch { names = []; }

  for (const f of names) {
    let lines = [];

    try { lines = fs.readFileSync(path.join(momentsDir, f), 'utf8').split('\n'); } catch { continue; }

    for (const l of lines) {
      if (!l.trim()) continue;

      let ep = null;

      try { ep = JSON.parse(l); } catch { continue; }

      if (!ep?.id) continue;

      stats.total += 1;

      if (refs[ep.id]) { stats.known += 1; continue; }

      const day = bjFormat(Number(ep.at), 'YYYY-MM-DD', { skewMs });
      const real = Number(ep.at) - skewMs;
      const rows = [bjShiftDay(day, -1), day, bjShiftDay(day, 1)].flatMap((d) => dayIndex(chatDir, d, relOf, cache));
      const hit = locateMoment(ep, real, rows);

      if (hit) { add[ep.id] = { ...hit, by: 'text' }; stats.linked += 1; } else stats.unmatched += 1;
    }
  }

  if (!dry) addMomentRefs(momentRefsFile(brainDir), add);

  return stats;
}
