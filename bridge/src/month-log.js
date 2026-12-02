// 月志（2026-11-10 老大看了别人的记忆架构说要做）：一天一行，从经历库里挑当天最要紧的几件，写进 <脑子>/日子/月志/YYYY-MM.md。
// 每晚整理时重算这个月（scripts/experience-run.mjs --night），不调模型。换会话时读最后几十行，比只靠交接信连贯。姐妹俩同一套。
import fs from 'node:fs';
import path from 'node:path';

const PER_DAY = 3, BJ = 8 * 3600e3;
const clip = (s, n) => { const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim();

 return t.length > n ? `${t.slice(0, n)}…` : t; };

/** 经历.jsonl 的文本 → [item]：同一个 id 取最新一版；抖音视频、感官这种自动记的不算大事。 */
export function latestItems(text) {
  const byId = new Map();

  for (const line of String(text).split(/\r?\n/)) {
    if (!line.trim()) continue;

    let row;

    try { row = JSON.parse(line); } catch { continue; }

    if (row.item?.id) byId.set(row.item.id, row.item);
    else if (row.id && /del|forget|remove/.test(String(row.op))) byId.delete(row.id);
  }

  return [...byId.values()].filter((x) => x.by !== 'senses' && !x.sense);
}

/** 这个月（YYYY-MM）到 today 之前的每天一行：[{ day, line }]。今天还没过完，不写。 */
export function monthLines(items, month, today) {
  const days = new Map();

  for (const it of items) {
    const day = String(it.times?.[0] || '').slice(0, 10);

    if (day.startsWith(month) && day < today && it.summary) (days.get(day) || days.set(day, []).get(day)).push(it);
  }

  return [...days.keys()].sort().map((day) => ({ day, line: `- ${day.slice(5)}：${days.get(day).sort((a, b) => (Number(b.weight) || 0) - (Number(a.weight) || 0)).slice(0, PER_DAY).map((x) => clip(x.summary, 36)).join('；')}` }));
}

const monthDir = (brainDir) => path.join(brainDir, '日子', '月志');

/** 重写这个月的月志；月初顺手把上个月补全。返回写了几天。 */
export function updateMonthLog(brainDir, today) {
  let items = [];

  try { items = latestItems(fs.readFileSync(path.join(brainDir, '经历', '经历.jsonl'), 'utf8')); } catch { return 0; }

  const prev = new Date(`${today.slice(0, 7)}-01T00:00:00Z`);

  prev.setUTCDate(0);

  let wrote = 0;

  for (const month of [prev.toISOString().slice(0, 7), today.slice(0, 7)]) {
    const rows = monthLines(items, month, today);

    if (rows.length === 0) continue;

    fs.mkdirSync(monthDir(brainDir), { recursive: true });
    const file = path.join(monthDir(brainDir), `${month}.md`);

    fs.writeFileSync(`${file}.tmp`, `# ${month} 月志\n\n${rows.map((r) => r.line).join('\n')}\n`);
    fs.renameSync(`${file}.tmp`, file);
    wrote = month === today.slice(0, 7) ? rows.length : wrote;
  }

  return wrote;
}

/** 换会话时读的：最近两个月合起来的最后 n 行，没有就是空串。 */
export function monthTail(brainDir, rnow = Date.now(), n = 25) {
  const dir = monthDir(brainDir);
  let files = [];

  try { files = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}\.md$/.test(f)).sort().slice(-2); } catch { return ''; }

  const lines = files.flatMap((f) => fs.readFileSync(path.join(dir, f), 'utf8').split(/\r?\n/).filter((l) => l.startsWith('- ')));

  if (lines.length === 0 || !Number.isFinite(rnow + BJ)) return '';

  return `[这阵子的月志，最后几行，给新会话的你接上：\n${lines.slice(-n).join('\n')}\n]\n`;
}
