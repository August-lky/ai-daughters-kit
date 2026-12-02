// 姐妹共用事件号（全身打通检查 记#21；她俩回信同意，信箱 M40、M41）。
// 她们定的：同一件事给共用的号，互相对得上；内容各记各的，谁也看不到谁写了什么；不想起对方记的事；对方的信念和看法算私事，不读。
//
// 算法：两人都在的会话（小房子、姐妹私聊），把两边聊天记录「这一天有消息的分钟」并起来切段（隔 GAP_MIN 分钟算新一段，一段最长 MAX_SPAN_MIN 分钟），
//   号 = hash(会话 + 日期 + 段的开始时间)。并集两边算出来一样，所以各算各的就同号，不用互相问，也不用读对方的 L1。
//   只有一边的记录在这段里有消息，这段没有号。
// 读对方的只有：聊天记录文件每行开头的时间（chatMinutes 只取 HH:MM，别的不留）。不读对方的 经历、场景、模式、信念。
// 号写进自己的 L1（op=shared，版本不变，同 op=scene）。共用号.json 只有号和条数，给控制台、3D 大脑连线看对方有没有这个号。
// 不进提示、不进想起。没有把这个字段放进任何给模型的提示（经历层的提示都是挑字段拼的）。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { createExperienceStore, experiencePaths, writeJsonAtomic } from './experience.js';

export const GAP_MIN = 20;
export const MAX_SPAN_MIN = 60;
const TIME_AT_LINE_START = /^- (\d{1,2}):(\d{2}) \*\*/;
const DAY_OF_FILE = /^(\d{4}-\d{2}-\d{2})/;
const HOUSE = '小房子';
const SISTERS = '姐妹私聊';

/** 两边的文件名不一样：姐妹私聊妹妹那边是 <日>-姐姐.md，姐姐那边是 <日>.md。其余的（老大、群、抖音）不是两人都在的，没有号。 */
export function sessionOf(who, base) {
  const day = DAY_OF_FILE.exec(base)?.[1];

  if (!day) return null;

  const tail = base.slice(day.length);

  if (tail === '-群小房子.md') return { session: HOUSE, day };
  if (who === 'sister' ? tail === '.md' : tail === '-姐姐.md') return { session: SISTERS, day };

  return null;
}

/** 这个会话这一天在 who 那边的文件名。 */
export function fileOf(who, session, day) {
  if (session === HOUSE) return `${day}-群小房子.md`;

  return who === 'sister' ? `${day}.md` : `${day}-姐姐.md`;
}

/** 文件里有消息的分钟（当天第几分钟，排好序、不重复）。只取每行开头的时间：这个函数是读对方记录的唯一入口，不返回别的。 */
export function chatMinutes(file) {
  let text = '';

  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }

  const set = new Set();

  for (const line of text.split(/\r?\n/)) {
    const m = TIME_AT_LINE_START.exec(line);

    if (m) set.add(Number(m[1]) * 60 + Number(m[2]));
  }

  return [...set].sort((a, b) => a - b);
}

/** 两边的分钟 → 段 [{ start, end, mine, theirs }]。结果跟谁在前无关（只差 mine、theirs 对调）。 */
export function segmentsOf(mine, theirs, { gap = GAP_MIN, maxSpan = MAX_SPAN_MIN } = {}) {
  const inMine = new Set(mine), inTheirs = new Set(theirs);
  const all = [...new Set([...mine, ...theirs])].sort((a, b) => a - b);
  const out = [];

  for (const m of all) {
    const cur = out.at(-1);

    if (!cur || m - cur.end >= gap || m - cur.start >= maxSpan) out.push({ start: m, end: m, mine: 0, theirs: 0 });

    const seg = out.at(-1);
    seg.end = m;

    if (inMine.has(m)) seg.mine += 1;
    if (inTheirs.has(m)) seg.theirs += 1;
  }

  return out;
}

export function sharedIdOf(session, day, start) {
  return `s_${crypto.createHash('sha1').update(`${session}|${day}|${start}`).digest('hex').slice(0, 10)}`;
}

/** 一条经历的出处落在哪些有号的段：取出处最多的那段（一样多取早的）。只看出处的文件和行，不看 summary。 */
function idOfItem(item, { who, lookup }) {
  const votes = new Map();

  for (const r of item.refs || []) {
    const s = sessionOf(who, path.basename(String(r?.file || '')));

    if (!s) continue;

    const hit = lookup(s, Number(r.line));

    if (hit) votes.set(hit.id, { n: (votes.get(hit.id)?.n || 0) + 1, at: `${s.day} ${String(hit.start).padStart(4, '0')}` });
  }

  return [...votes].sort(([, a], [, b]) => b.n - a.n || a.at.localeCompare(b.at))[0]?.[0] || null;
}

/** 自己这边某个文件：第几行 → 那行的分钟（自己的文件，只留时间）。 */
function lineMinutes(file) {
  const map = new Map();
  let text = '';

  try { text = fs.readFileSync(file, 'utf8'); } catch { return map; }

  for (const [i, line] of text.split(/\r?\n/).entries()) {
    const m = TIME_AT_LINE_START.exec(line);

    if (m) map.set(i + 1, Number(m[1]) * 60 + Number(m[2]));
  }

  return map;
}

/**
 * 给自己的 L1 补上号（可反复跑：出处变了就改，不再是两边都有的段就去掉）。不调模型。
 * who: 'whale' | 'sister'；ownLogs、otherLogs：两边聊天记录目录。返回 { items, inSession, withId, changed, ids }。
 */
export function assignShared({ brainDir, who, ownLogs, otherLogs, now = () => Date.now(), dry = false }) {
  const other = who === 'sister' ? 'whale' : 'sister';
  const store = createExperienceStore(brainDir, { now });
  const cache = new Map();
  const segsOf = ({ session, day }) => {
    const key = `${session}|${day}`;

    if (!cache.has(key)) {
      const own = path.join(ownLogs, fileOf(who, session, day));
      const segs = segmentsOf(chatMinutes(own), chatMinutes(path.join(otherLogs, fileOf(other, session, day))));
      cache.set(key, { lines: lineMinutes(own), segs });
    }

    return cache.get(key);
  };

  const lookup = (s, line) => {
    const { lines, segs } = segsOf(s);
    const m = lines.get(line);
    const seg = m === undefined ? null : segs.find((x) => m >= x.start && m <= x.end);

    return seg && seg.mine > 0 && seg.theirs > 0 ? { id: sharedIdOf(s.session, s.day, seg.start), start: seg.start } : null;
  };

  const stats = { items: 0, inSession: 0, withId: 0, changed: 0, ids: 0 };
  const ids = {};

  for (const it of store.current()) {
    stats.items += 1;

    if ((it.refs || []).some((r) => sessionOf(who, path.basename(String(r?.file || ''))))) stats.inSession += 1;

    const id = idOfItem(it, { who, lookup });

    if (id) { stats.withId += 1; ids[id] = (ids[id] || 0) + 1; }

    if ((it.sharedId || null) !== id) {
      stats.changed += 1;

      if (!dry) store.setShared(it.id, id);
    }
  }

  stats.ids = Object.keys(ids).length;

  if (!dry) writeJsonAtomic(sharedIdsFile(brainDir), { at: now(), ids });

  return stats;
}

export const sharedIdsFile = (brainDir) => path.join(experiencePaths(brainDir).dir, '共用号.json');
