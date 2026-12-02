// 从聊天记录抽「瞬间」（2026-11-05，逻辑在 src/episode-chatlog.js；两个人同一套）。
//
//   node scripts/moments-run.mjs --who sister [--all | --since 2026-10-19] [--dry]   手动跑（--all 从头抽一遍，--dry 只看不写）
//   node scripts/moments-run.mjs --who whale --night                                  每晚整理时跑（scripts/experience-run.mjs 里调）：只看昨天和今天
// 它只读聊天记录、心情时间线（姐姐还读她的 Claude 会话记录，只看她什么时候调过记东西的工具），只往她脑子的 瞬间/ 里加新的瞬间。
// 已经有瞬间的那几分钟跳过；抽过的文件记在 瞬间/聊天记录抽过.json，没变就不再看。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrains } from '../src/brains.js';
import { createEpisodeStore } from '../src/episodes.js';
import { extractChatLogDir } from '../src/episode-chatlog.js';
import { safeName } from '../src/chatlog.js';
import { momentRefsFile } from '../src/experience-moments.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^﻿/, '')); } catch { return null; } };
const ANCHOR_TOOL_RE = /(?:^|__)(?:qq_)?(?:remember|memory_append|rambling_append|growth_note|keep_moment)$/;

/** 群名 → 群号：两人配置里的叫法、桥接问到过的群名、姐姐状态里记的群名、改过名的旧名字。 */
function groupIdsOf(root, cfg, sis) {
  const out = {};
  const add = (gid, name) => { const g = String(gid); const n = String(name || '').trim(); if (!/^\d{5,12}$/.test(g) || !n) return; out[n] = g; out[safeName(n)] = g; };
  for (const [g, n] of Object.entries(cfg.houseGroups || {})) add(g, n);
  for (const [g, n] of Object.entries(sis.groupAliases || {})) add(g, n);
  for (const [g, n] of Object.entries(readJson(path.join(root, 'state', 'chatlog-groups.json')) || {})) add(g, n);
  for (const [g, st] of Object.entries(readJson(path.join(root, 'sister', 'state', 'sister-state.json'))?.groupState || {})) add(g, st?.name);
  for (const [n, g] of Object.entries(cfg.groupFormerNames || {})) if (!n.startsWith('_')) add(g, n);
  return out;
}

/** 姐姐什么时候调过记东西的工具（她的 Claude 会话记录，只看工具名和时间；本机时间，跟瞬间的 at 同一口径）。 */
function sisterAnchors(root, sinceMs) {
  const dir = path.join(os.homedir(), '.claude', 'projects', path.resolve(root, 'sister', 'home').replace(/[:\\/]/g, '-'));
  const out = [];
  let files = [];
  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl')).map((f) => path.join(dir, f)).filter((f) => fs.statSync(f).mtimeMs >= sinceMs); } catch { return out; }
  for (const f of files) {
    for (const line of fs.readFileSync(f, 'utf8').split('\n')) {
      if (!line.includes('tool_use')) continue;
      let j; try { j = JSON.parse(line); } catch { continue; }
      const at = Date.parse(j.timestamp);
      if (!Number.isFinite(at)) continue;
      for (const c of Array.isArray(j.message?.content) ? j.message.content : []) if (c?.type === 'tool_use' && ANCHOR_TOOL_RE.test(String(c.name || ''))) out.push(at);
    }
  }
  return out;
}

/** 一个人的抽取环境。 */
export function momentsEnv(root, who, { sinceDay = '' } = {}) {
  const B = createBrains(root);
  const brain = B.brainOf(who);
  const cfg = readJson(path.join(root, 'config.json')) || {};
  const sis = readJson(path.join(root, 'sister', 'config.json')) || {};
  const skewMs = Number(readJson(path.join(root, 'state', 'clock-skew.json'))?.skewMs) || 0;
  const isSister = who === 'sister';
  const ownerQQ = String((isSister ? sis.ownerQQ : cfg.ownerQQ) ?? '');
  const ownerKey = ownerQQ ? `private:${ownerQQ}` : '';
  const peopleIds = Object.fromEntries(Object.entries(cfg.knownPeople || {}).map(([qq, n]) => [String(n), String(qq)]));
  const moodFile = brain.mood; // 2026-11-27 两人都是自己记的心情（妹妹原来读心情插件）
  const sinceMs = sinceDay ? Date.parse(`${sinceDay}T00:00:00+08:00`) : 0;
  return {
    who, brain, chatLogsDir: brain.chatLogs, ownerKey,
    selfNames: isSister ? ['姐姐', '克劳德姐姐', '克劳德'] : ['小鲸鱼'],
    ctx: { who, ownerQQ, fishQQ: String(sis.fishQQ ?? ''), sisterQQ: String(sis.selfQQ ?? ''), groupIds: groupIdsOf(root, cfg, sis), peopleIds, skewMs },
    moodTimeline: readJson(moodFile)?.timeline || [],
    anchors: isSister ? sisterAnchors(root, sinceMs) : [],
    store: createEpisodeStore({ dir: brain.momentsDir, pressedFile: brain.pressed, skewMs, ownerKey }),
    indexFile: path.join(brain.momentsDir, '聊天记录抽过.json'),
    refsFile: momentRefsFile(brain.dir), relOf: (p) => path.relative(root, p).split(path.sep).join('/'), // 2026-11-06 记#11
    sinceDay,
  };
}

/** 北京日期 YYYY-MM-DD（本机钟快 skewMs）。 */
const bjDay = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);

export function runMoments(root, who, { all = false, since = '', night = false, dry = false, force = false } = {}) {
  const skewMs = Number(readJson(path.join(root, 'state', 'clock-skew.json'))?.skewMs) || 0;
  const real = Date.now() - skewMs;
  const sinceDay = all ? '' : since || (night ? bjDay(real - 86400e3) : bjDay(real - 2 * 86400e3));
  const env = momentsEnv(root, who, { sinceDay });
  const r = extractChatLogDir({ ...env, dry, force });
  return { who, sinceDay: sinceDay || '（全部）', ...r, unknown: r.unknown.length, unknownFiles: r.unknown.slice(0, 8) };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k) => { const i = argv.indexOf(k); return i >= 0 ? argv[i + 1] : ''; };
  const root = path.resolve(opt('--root') || path.join(HERE, '..'));
  const whos = opt('--who') === 'both' || !opt('--who') ? ['whale', 'sister'] : [opt('--who')];
  for (const who of whos) {
    if (!['whale', 'sister'].includes(who)) { console.error('--who 只认 whale / sister / both'); process.exit(2); }
    const r = runMoments(root, who, { all: argv.includes('--all'), since: opt('--since'), night: argv.includes('--night'), dry: argv.includes('--dry'), force: argv.includes('--force') });
    console.log(JSON.stringify(r, (k, v) => (typeof v === 'string' ? v.replace(/\d{7,}/g, '…') : v)));
  }
}
