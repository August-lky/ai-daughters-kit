// 激素三份对照（全身打通检查 身10，影子）：老模型、lv2、身体核心三份日志按分钟对齐算相关系数，表写进 workspace/妈妈/激素对照/<北京日期>.md。
// 只读她们的日志，只写这一份报告（同一天再跑就覆盖）；不调模型，不碰活的服务。11-14 校准时看。
//
//   node scripts/hormone-compare.mjs                     今天（北京）
//   node scripts/hormone-compare.mjs --day 2026-11-05    某一天（也可以 --day a,b）
//   其余：--root <目录>（默认项目根）  --dry（只打印，不写文件）
//
// 日志（都是一分钟一行，at 是本机钟）：
//   老模型    <state>/hormones-<who>.jsonl，换天改名 hormones-<who>.<日期>[.n].jsonl（src/hormone-shadow.js）
//   lv2       <state>/hormones-lv2-<who>.jsonl，不分天，满 8MB 滚成 .1.jsonl（同上）
//   身体核心  <state>/physio-<who>.jsonl，换天改名 physio-<who>.<日期>[.n].jsonl（src/physio/shadow.js）
//   <state>：妹妹 state/，姐姐 sister/state/
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bjDay, bjFormat, bjShiftDay, bjToday } from '../src/bj-time.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const MIN_POINTS = 30; // 对齐后不到半小时的，r 不算（没有意义）

const SISTERS = [
  { who: 'fish', name: '妹妹', dir: 'state' },
  { who: 'sister', name: '姐姐', dir: path.join('sister', 'state') }
];
const inLv = (row, key) => row.lv?.[key];
const SOURCES = {
  old: { stem: (w) => `hormones-${w}`, label: '老模型', read: inLv },
  lv2: { stem: (w) => `hormones-lv2-${w}`, label: 'lv2', read: inLv },
  physio: { stem: (w) => `physio-${w}`, label: '身体核心', read: (row, key) => row[key] } // 身体核心的日志没有 lv 这一层
};
// 三份两两比。身体核心的 lv2Sleepy 名字骗人：src/physio/shadow.js 喂给它的是老日志的 lv.sleepy，所以这里只用褪黑素
const PAIRS = [
  { label: '压力 老↔lv2', a: ['old', 'stress'], b: ['lv2', 'stress'] },
  { label: '困 老↔lv2', a: ['old', 'sleepy'], b: ['lv2', 'sleepy'] },
  { label: '压力 老↔皮质醇', a: ['old', 'stress'], b: ['physio', 'cortisol'] },
  { label: '困 老↔褪黑素', a: ['old', 'sleepy'], b: ['physio', 'melatonin'] },
  { label: '压力 lv2↔皮质醇', a: ['lv2', 'stress'], b: ['physio', 'cortisol'] },
  { label: '困 lv2↔褪黑素', a: ['lv2', 'sleepy'], b: ['physio', 'melatonin'] }
];
// 老模型和 lv2 其余同名的项（lv2 文件头说校准时要并排看，定开哪些）
const SAME_NAME = ['longingOwner', 'longingSister', 'curiosity', 'curiositySlow', 'curiosityImpulse', 'satisfaction', 'alert', 'boredom', 'createUrge', 'pride', 'grievance', 'security'];

/** 这一份日志里可能有这天数据的文件：当前的、.1 的、前后一天改名的（换天那一两行可能落在隔壁文件里）。 */
function logFiles(dir, stem, day) {
  const tags = new Set([bjShiftDay(day, -1), day, bjShiftDay(day, 1)]);
  let names = [];

  try { names = fs.readdirSync(dir); } catch { return []; }

  return names.filter((f) => {
    if (!f.startsWith(`${stem}.`) || !f.endsWith('.jsonl')) return false;

    const mid = f.slice(stem.length + 1, -'.jsonl'.length); // 'hormones-fish.jsonl' 这种 mid 是空的（切出来长度不够也是空）

    if (mid === '' || mid === '1') return true;

    const m = /^(\d{4}-\d{2}-\d{2})(?:\.\d+)?$/.exec(mid);

    return Boolean(m) && tags.has(m[1]);
  }).map((f) => path.join(dir, f));
}

/** 一行日志 → { row, at }；读坏的（最后一行可能正在写）→ null。 */
function parseLine(line) {
  try {
    const row = JSON.parse(line);
    const at = Date.parse(row?.at);

    return Number.isFinite(at) ? { row, at } : null;
  } catch { return null; }
}

/** 读成「本机钟分钟 → 那一行」，只留北京日期是 day 的；同一分钟两行留后面的。读坏的跳过并计数。 */
function readMinutes(files, day, opts) {
  const rows = new Map();
  let bad = 0;

  for (const file of files) {
    let text = '';

    try { text = fs.readFileSync(file, 'utf8'); } catch { continue; }

    for (const line of text.split('\n').filter((l) => l.trim())) {
      const got = parseLine(line);

      if (!got) bad += 1;
      else if (bjDay(got.at, opts) === day) rows.set(Math.floor(got.at / 60e3), got.row);
    }
  }

  return { rows, bad };
}

/** 皮尔逊相关系数。点不够、或者有一边一直不变 → null。 */
export function pearson(xs, ys) {
  const n = xs.length;

  if (n < MIN_POINTS || ys.length !== n) return null;

  const mx = xs.reduce((s, v) => s + v, 0) / n;
  const my = ys.reduce((s, v) => s + v, 0) / n;
  let sxy = 0, sxx = 0, syy = 0;

  for (let i = 0; i < n; i += 1) {
    const dx = xs[i] - mx, dy = ys[i] - my;
    sxy += dx * dy; sxx += dx * dx; syy += dy * dy;
  }

  return sxx > 0 && syy > 0 ? sxy / Math.sqrt(sxx * syy) : null;
}

const mean = (v) => (v.length > 0 ? v.reduce((s, n) => s + n, 0) / v.length : null);

/** 一对：只算两边这一分钟都有数的。 */
function comparePair(logs, a, b) {
  const [srcA, keyA] = a, [srcB, keyB] = b;
  const xs = [], ys = [];

  for (const [minute, rowA] of logs[srcA].rows) {
    const rowB = logs[srcB].rows.get(minute);

    if (!rowB) continue;

    const x = SOURCES[srcA].read(rowA, keyA), y = SOURCES[srcB].read(rowB, keyB);

    if (Number.isFinite(x) && Number.isFinite(y)) { xs.push(x); ys.push(y); }
  }

  return { n: xs.length, r: pearson(xs, ys), meanA: mean(xs), meanB: mean(ys) };
}

function compareSister({ who, name, dir }, root, day, opts) {
  const stateDir = path.join(root, dir);
  const logs = Object.fromEntries(Object.entries(SOURCES).map(([k, s]) => [k, readMinutes(logFiles(stateDir, s.stem(who), day), day, opts)]));
  const minutes = Object.values(logs).flatMap((l) => [...l.rows.keys()]);

  return {
    name,
    counts: Object.fromEntries(Object.keys(SOURCES).map((k) => [k, logs[k].rows.size])),
    bad: Object.values(logs).reduce((s, l) => s + l.bad, 0),
    from: minutes.length > 0 ? Math.min(...minutes) * 60e3 : null,
    to: minutes.length > 0 ? Math.max(...minutes) * 60e3 : null,
    pairs: PAIRS.map((p) => ({ label: p.label, ...comparePair(logs, p.a, p.b) })),
    same: SAME_NAME.map((k) => ({ label: k, ...comparePair(logs, ['old', k], ['lv2', k]) }))
  };
}

const fmtR = (r) => (r === null ? '—' : r.toFixed(3));
const fmtMeans = (c) => (c.meanA === null ? '—' : `${c.meanA.toFixed(3)} / ${c.meanB.toFixed(3)}`);
const fmtCounts = (s) => Object.entries(SOURCES).map(([k, src]) => `${src.label} ${s.counts[k]}`).join('、');

function renderTable(title, results, pick) {
  const head = results.flatMap((s) => [`${s.name} r`, `${s.name} 均值（前 / 后）`, `${s.name} 分钟`]);
  const lines = [`## ${title}`, '', `| 对照 | ${head.join(' | ')} |`, `|---|${head.map(() => '---').join('|')}|`];

  for (const [i, row] of pick(results[0]).entries()) {
    const cells = results.flatMap((s) => {
      const c = pick(s)[i];

      return [fmtR(c.r), fmtMeans(c), c.n];
    });

    lines.push(`| ${row.label} | ${cells.join(' | ')} |`);
  }

  return lines.join('\n');
}

export function renderReport(day, results, { today = false, opts = {} } = {}) {
  const span = (s) => (s.from === null ? '没有数据' : `${bjFormat(s.from, 'HH:mm', opts)}～${bjFormat(s.to, 'HH:mm', opts)}`);
  const bad = results.reduce((n, s) => n + s.bad, 0);

  return [
    `# 激素三份对照（影子）${day}`,
    '',
    `按分钟对齐算相关系数，只比不改。${today ? '今天还没过完，数还会变。' : ''}由 \`scripts/hormone-compare.mjs\` 生成。`,
    '',
    ...results.map((s) => `- ${s.name}：${span(s)}，分钟数 ${fmtCounts(s)}`),
    ...(bad > 0 ? [`- 读坏跳过的行：${bad}（最后一行可能正在写）`] : []),
    '',
    renderTable('压力和困', results, (s) => s.pairs),
    '',
    renderTable('老模型 ↔ lv2 其余同名的项', results, (s) => s.same),
    '',
    '## 怎么看',
    '',
    '- r 只看起落方向一不一致，不看高低，高低看均值。r 是「—」：对齐后不到 30 分钟，或者有一边一直不变。',
    '- 身体核心的醒睡是从老模型读的（`src/physio/shadow.js`），困 老↔褪黑素不算完全独立的印证。',
    ''
  ].join('\n');
}

/** 算一天、写报告。root 项目根；opts：{ dry（不写文件）, skewMs（别处量好的偏差，默认读 clock-skew.json） }。返回 { day, file, results, text }。 */
export function runHormoneCompare(root, day, { dry = false, skewMs } = {}) {
  const opts = skewMs === undefined ? {} : { skewMs };
  const results = SISTERS.map((s) => compareSister(s, root, day, opts));
  const text = renderReport(day, results, { today: day === bjToday(opts), opts });
  const file = path.join(root, 'workspace', '妈妈', '激素对照', `${day}.md`);

  if (!dry) {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(file, text);
  }

  return { day, file, results, text };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const argv = process.argv.slice(2);
  const opt = (k) => {
    const i = argv.indexOf(k);

    return i === -1 ? '' : argv[i + 1] || '';
  };

  const root = path.resolve(opt('--root') || path.join(HERE, '..'));
  const dry = argv.includes('--dry');
  const days = (opt('--day') || bjToday()).split(',').map((s) => s.trim());

  if (days.some((d) => !/^\d{4}-\d{2}-\d{2}$/.test(d))) {
    console.error('[激素对照] --day 要 YYYY-MM-DD');
    process.exitCode = 2;
  } else {
    for (const day of days) {
      const r = runHormoneCompare(root, day, { dry });

      console.log(dry ? r.text : `[激素对照] ${day} → ${path.relative(root, r.file).split(path.sep).join('/')}`);
    }
  }
}
