// 提前三天预测（影子，2026-11-10 老大看了别人的记忆架构说要做，11-14 校准时看值不值得接）。
// 每晚按老大过去四周同一个星期几常聊的词和常出现的时段，猜未来三天可能碰到什么；第二天对答案，跟「不分星期的常聊词」比，看星期几的规律到底有没有用。
// 只算只记，写 workspace/妈妈/预测影子/<who>.jsonl，不进她们的提示词。不调模型。
import fs from 'node:fs';
import path from 'node:path';

const DAY = 86_400e3, BJ = 8 * 3600e3, WEEKS = 4, TOP = 8;
const OWNER = /^(老爹|老大|爸爸?|爹|主人)$/;
const LINE = /^- (\d{1,2}):\d{2} \*\*(.+?)\*\*：(.*)$/;
const STOP = /[的了是我你他她它在有不这那就都也吗呢吧啊哦嗯么个们和与及很还要会能可把被给对说看想去来好一二三四五六七八九十]/;
const dayStr = (ms) => new Date(ms + BJ).toISOString().slice(0, 10);
const weekdayOf = (day) => new Date(`${day}T00:00:00Z`).getUTCDay();

function bigrams(text, into) {
  const c = String(text).match(/[一-鿿]/g) || [];

  for (let i = 0; i + 1 < c.length; i++) { const b = c[i] + c[i + 1];

 if (!STOP.test(b)) into.add(b); }
}

/** 这一天老大说的话：{ words:Set, hours:Map }；那天没聊返回 null。 */
function ownerDay(chatDir, day) {
  const words = new Set(), hours = new Map();
  let names = [];

  try { names = fs.readdirSync(chatDir).filter((n) => n.startsWith(day) && n.endsWith('.md') && /老大|小房子/.test(n)); } catch { return null; }

  let any = false;

  for (const name of names) for (const raw of fs.readFileSync(path.join(chatDir, name), 'utf8').split(/\r?\n/)) {
    const m = LINE.exec(raw);

    if (!m || !OWNER.test(m[2])) continue;

    any = true;
    bigrams(m[3], words);
    hours.set(Number(m[1]), (hours.get(Number(m[1])) || 0) + 1);
  }

  return any ? { words, hours } : null;
}

const topOf = (counts, n) => [...counts.entries()].sort((a, b) => b[1] - a[1] || String(a[0]).localeCompare(String(b[0]))).slice(0, n).map(([k]) => k);
const bump = (m, k, by = 1) => m.set(k, (m.get(k) || 0) + by);

/** 给定历史（day → ownerDay 结果）猜 target 这一天：同星期几的词、全部的词（当对照）、常出现的时段。 */
export function predictDay(history, target) {
  const wd = weekdayOf(target), same = new Map(), all = new Map(), hours = new Map();
  let sameDays = 0;

  for (const [day, d] of history) {
    for (const w of d.words) bump(all, w);

    if (weekdayOf(day) === wd) { sameDays += 1;

 for (const w of d.words) bump(same, w); for (const [h, n] of d.hours) bump(hours, h, n); }
  }

  return { day: target, weekday: wd, sameDays, keywords: topOf(same, TOP), baseline: topOf(all, TOP), hours: topOf(hours, 3).map(Number).sort((a, b) => a - b) };
}

export const hitRate = (words, actual) => (words.length > 0 ? Math.round((words.filter((w) => actual.has(w)).length / words.length) * 100) / 100 : null);

const pathsOf = (root, who) => ({ chat: path.join(root, ...(who === 'sister' ? ['sister', '聊天记录'] : ['家', '小鲸鱼', '聊天记录'])), out: path.join(root, 'workspace', '妈妈', '预测影子', `${who}.jsonl`) });

/** 每晚一次：先给到期的预测对答案，再记未来三天的预测。who：fish / sister；rnow 真实毫秒。同一天重复跑不会重复记。 */
export function runForesee(root, who, rnow = Date.now()) {
  const { chat, out } = pathsOf(root, who), today = dayStr(rnow), yesterday = dayStr(rnow - DAY);
  let rows = [];

  try { rows = fs.readFileSync(out, 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { /* 第一次 */ }

  if (rows.some((r) => r.kind === 'made' && r.madeOn === today)) return { skipped: true };

  const add = [], actual = ownerDay(chat, yesterday);

  for (const r of rows) {
    if (r.kind === 'made' && r.target.day === yesterday && !rows.some((x) => x.kind === 'score' && x.day === yesterday && x.lead === r.lead)) add.push({ kind: 'score', day: yesterday, lead: r.lead, talked: Boolean(actual), keywordHit: actual ? hitRate(r.target.keywords, actual.words) : null, baselineHit: actual ? hitRate(r.target.baseline, actual.words) : null });
  }

  const history = new Map();

  for (let i = 1; i <= WEEKS * 7; i++) { const day = dayStr(rnow - i * DAY), d = ownerDay(chat, day);

 if (d) history.set(day, d); }

  for (let lead = 1; lead <= 3; lead++) add.push({ kind: 'made', madeOn: today, lead, target: predictDay(history, dayStr(rnow + lead * DAY)) });

  fs.mkdirSync(path.dirname(out), { recursive: true });
  fs.appendFileSync(out, `${add.map((r) => JSON.stringify(r)).join('\n')}\n`);

  return { made: 3, scored: add.filter((r) => r.kind === 'score').length, historyDays: history.size };
}
