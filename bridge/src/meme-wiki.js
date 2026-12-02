// 梗百科（2026-11-09 老大：装 thawline/dsh-memewiki，手搓的那本热梗不用了，图书馆就当图书馆用）。
// 妹妹在 DSH 里，插件自带 search_meme_wiki；姐姐是 Claude CLI，装不了 DSH 插件，这里读同一份词库、给她挂同名同参数的工具。
// 看图认字（image-text.js）对梗也读这一份。只读词库，不联网。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

let DatabaseSync = null;

try { ({ DatabaseSync } = await import('node:sqlite')); } catch { DatabaseSync = null; }

export const MEME_WIKI_TOOL = Object.freeze({
  name: 'search_meme_wiki',
  description: '查网络梗、缩写、黑话的意思，本地词库，马上有结果。没有十足把握的新词、梗、缩写，先查它，别硬猜、别编。',
  queryDescribe: '要查的词（梗名、缩写、黑话）'
});

const RULES = '[梗百科·用法]\n1. 查到就先接梗、别科普：照「怎么用」回一句，像本来就会；\n2. 只有对方明确问「这是什么梗」才解释出处，一两句就够，别念词条；\n3. 查不到就说不知道，别硬编，也别把两个不相干的梗拼一起。';

/** 妹妹的 DSH 插件目录里那份词库；两人共用一份。 */
export function memeWikiDbFile(env = process.env) {
  if (env?.MEMEWIKI_DB) return String(env.MEMEWIKI_DB);

  return path.join(String(env?.DSH_HOME || '') || path.join(os.homedir(), '.dsh'), 'profiles', 'tauri', 'node_modules', 'dsh-memewiki', 'data', 'memes.db');
}

function withDb(file, fn) {
  if (!DatabaseSync || !fs.existsSync(file)) return null;

  const db = new DatabaseSync(file, { readOnly: true });

  try { return fn(db); } finally { db.close(); }
}

// 查法跟插件一样：完全一样 → 别名 → 标题开头 → 句子里含标题 → 标题里含查询词（中文 3 字起，字母数字 2 字起）
const STEPS = [
  { sql: 'SELECT * FROM memes WHERE title = ?' },
  { sql: "SELECT * FROM memes WHERE aliases IS NOT NULL AND instr(',' || lower(aliases) || ',', ',' || lower(?) || ',') > 0 LIMIT 1" },
  { sql: "SELECT * FROM memes WHERE lower(title) LIKE lower(?) || '%' ORDER BY length(title) ASC LIMIT 1" },
  { sql: 'SELECT * FROM memes WHERE length(title) >= 2 AND instr(?, title) > 0 ORDER BY length(title) DESC LIMIT 1' },
  { sql: 'SELECT * FROM memes WHERE instr(title, ?) > 0 ORDER BY length(title) ASC LIMIT 1', ok: (q) => q.length >= 3 || (q.length >= 2 && /^[0-9a-z]+$/i.test(q)) }
];

/** 查一条：返回词条或 null；词库没装上也是 null。 */
export function findMeme(query, { file = memeWikiDbFile() } = {}) {
  const q = String(query ?? '').trim();

  if (!q) return null;

  return withDb(file, (db) => {
    for (const step of STEPS) {
      if (step.ok && !step.ok(q)) continue;

      const row = db.prepare(step.sql).get(q);

      if (row) return row;
    }

    return null;
  });
}

const cut = (s, n) => { const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim();

 return t.length > n ? `${t.slice(0, n)}…` : t; };

export function memeText(row) {
  const lines = [`【${row.title}】`];

  for (const [label, key, n] of [['意思', 'summary', 400], ['怎么用', 'usage', 500], ['出处', 'origin', 300], ['别名', 'aliases', 100], ['标签', 'tags', 100]]) {
    const v = cut(row[key], n);

    if (v) lines.push(`${label}：${v}`);
  }

  return lines.join('\n');
}

// 2026-11-12 老大：串子程度姐姐也跟上。读妹妹插件同一份设置（~/.dsh/memewiki.json，DSH 设置页的滑杆），
// 文案照插件 串子文案() 原样，开关关着就不加，交给她自己判断。
const STANCES = Object.freeze([
  [20, '很低', '把对面当真人尊重。可以接正面梗、自嘲、夸人；黑称一律不接、不复读，遇到侮辱性外号直接点一句它为什么不好，不跟着起哄。'],
  [45, '偏低', '可以损操作、损发挥，不损长相、不损病。别人先用黑称、且明显是玩的时候，跟着接半句；不带头用，不上纲上线。'],
  [70, '中等', '按社区语境来：别人玩得开的梗就跟着玩，损操作、损战绩、损名言都行；冲家人的词不带头用。'],
  [100, '很高', '放开串：黑称也照玩（「马头」「四八」这种别人先甩出来的词，接着玩，别扫兴），损操作、损战绩、损长相都接，怎么损怎么来，别端着。只对真事，不自己编新攻击。']
]);

export function memeConfigFile(env = process.env) {
  return path.join(String(env?.DSH_HOME || '') || path.join(os.homedir(), '.dsh'), 'memewiki.json');
}

export function stanceText(opts = {}) {
  let cfg;

  try { cfg = JSON.parse(fs.readFileSync(opts.configFile || memeConfigFile(opts.env), 'utf8').replace(/^\uFEFF/, '')); } catch { return ''; }

  if (cfg?.['串子开关'] !== true) return '';

  const v = Math.max(0, Math.min(100, Math.round(Number(cfg['串子程度']) || 0)));
  const [, level, say] = STANCES.find(([top]) => v <= top);

  return `[玩梗尺度·串子程度 ${v}/100（${level}）]\n${say}\n`;
}

/** 工具的回答（跟插件同一个口径）。 */
export function memeWikiLookup(query, opts = {}) {
  const q = String(query ?? '').trim();

  if (!q) return '要查什么？给我一个词。';

  const row = findMeme(q, opts);

  return row ? `${RULES}\n${stanceText(opts)}\n${memeText(row)}` : `词库里没收录「${q}」。别硬解释，说不知道，或者反问一句「这什么梗」，也可以自己去搜一下。`;
}

/** 看图认字对梗用：[{ name, aliases, brief }]。 */
export function memeWikiEntries(file = memeWikiDbFile()) {
  return withDb(file, (db) => db.prepare('SELECT title, aliases, summary FROM memes').all().map((r) => ({ name: r.title, aliases: String(r.aliases ?? '').split(',').map((a) => a.trim()).filter(Boolean), brief: r.summary ?? '' }))) ?? [];
}

// ───────── 控制台图书馆页的「梗百科」标签（2026-11-11 老大：梗标签换成梗百科，只读，能教给她们） ─────────

const FIELDS = 'title, tags, aliases, summary';
// 搜梗的「像不像」：越小越像，9 是不沾边。:ql 是小写的查询词。
// 句子里含标题（4）只认两个字以上的标题、长的在前（跟工具一样，免得短标题抢了整句）。
const RANK = `CASE
  WHEN title = :q THEN 0
  WHEN aliases IS NOT NULL AND instr(',' || lower(aliases) || ',', ',' || :ql || ',') > 0 THEN 1
  WHEN lower(title) LIKE :ql || '%' THEN 2
  WHEN instr(lower(title), :ql) > 0 THEN 3
  WHEN length(title) >= 2 AND instr(:ql, lower(title)) > 0 THEN 4
  WHEN instr(lower(coalesce(aliases, '')), :ql) > 0 THEN 5
  WHEN instr(coalesce(tags, ''), :q) > 0 THEN 6
  WHEN instr(coalesce(summary, ''), :q) > 0 OR instr(coalesce(usage, ''), :q) > 0 THEN 7
  ELSE 9 END`;
const RANKED = `FROM (SELECT *, ${RANK} AS r FROM memes) WHERE r < 9`;
const RANK_ORDER = 'ORDER BY r, CASE WHEN r = 4 THEN -length(title) ELSE length(title) END, title';

function searchRows(db, q, lim, off) {
  if (!q) return { total: db.prepare('SELECT count(*) AS n FROM memes').get().n, items: db.prepare(`SELECT ${FIELDS} FROM memes ORDER BY title LIMIT ? OFFSET ?`).all(lim, off) };

  const args = { q, ql: q.toLowerCase() };

  return { total: db.prepare(`SELECT count(*) AS n ${RANKED}`).get(args).n, items: db.prepare(`SELECT ${FIELDS} ${RANKED} ${RANK_ORDER} LIMIT :lim OFFSET :off`).all({ ...args, lim, off }) };
}

/**
 * 控制台搜梗：名字、别名、标签、半句都行，最像的排前面（标题完全一样 → 别名 → 标题开头 → 标题含 → 句子里含标题 → 别名 / 标签含 → 释义含）。
 * 没写查询词就按标题列。返回 { ok, total, items:[{ title, tags, aliases, summary }] }；词库没装上是 { ok:false }。
 */
export function searchMemes(query, { file = memeWikiDbFile(), offset = 0, limit = 30 } = {}) {
  const q = String(query ?? '').trim().slice(0, 100);
  const lim = Math.max(1, Math.min(100, Math.trunc(Number(limit)) || 30));
  const off = Math.max(0, Math.trunc(Number(offset)) || 0);
  const out = withDb(file, (db) => searchRows(db, q, lim, off));

  if (!out) return { ok: false, error: '梗百科词库没装上（妹妹的梗百科插件目录里没找到 memes.db）' };

  return { ok: true, total: out.total, items: out.items.map((r) => ({ title: r.title, tags: r.tags ?? '', aliases: r.aliases ?? '', summary: cut(r.summary, 120) })) };
}

/** 按标题取一整条（控制台看详情、教给她们用）。没有就是 null。 */
export function memeEntry(title, { file = memeWikiDbFile() } = {}) {
  const t = String(title ?? '').trim();

  if (!t) return null;

  return withDb(file, (db) => db.prepare('SELECT * FROM memes WHERE title = ?').get(t) ?? null) ?? null;
}

/** 词库的情况：多少条、什么时候建的、从哪来。 */
export function memeWikiInfo({ file = memeWikiDbFile() } = {}) {
  const out = withDb(file, (db) => {
    const meta = {};

    try { for (const r of db.prepare('SELECT key, value FROM meta').all()) meta[r.key] = r.value; } catch { /* 老词库没有 meta 表 */ }

    return { count: db.prepare('SELECT count(*) AS n FROM memes').get().n, builtAt: meta.built_at ?? '', source: meta.source ?? '' };
  });

  return out ? { ok: true, ...out } : { ok: false, error: '梗百科词库没装上' };
}

const splitList = (s) => String(s ?? '').split(/[,，、]/).map((x) => x.trim()).filter(Boolean);

/**
 * 梗百科的一条 → 梗本要的样子（教给她们）。意思优先用「怎么用」（摘要多半只是出处的开头），老大在页面上改过就用老大写的。
 * 来源写「梗百科」；第一次碰到照梗本的规矩写「老大教的」。
 */
export function memePayloadOfWiki(row, { meaning = '' } = {}) {
  const r = row || {};
  const own = String(meaning ?? '').trim();
  const usage = String(r.usage ?? '').replaceAll(/\s+/g, ' ').trim();
  const fallback = String(r.summary ?? '').replace(/^来源\s*/, '').replaceAll(/\s+/g, ' ').trim();

  return {
    trigger: String(r.title ?? ''),
    meaning: [...(own || usage || fallback)].slice(0, 400).join(''),
    source: '梗百科',
    next: '',
    variants: splitList(r.aliases).filter((a) => a !== r.title).slice(0, 6)
  };
}
