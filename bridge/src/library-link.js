// 图书馆的联动层（2026-10-30 老大：图书馆独立在她们身体之外，姐姐打理书架，两人都能读书）。
//
// 图书馆本身（工具书、书架、书签、每天读了多少）是独立的开源核心 D:\digital-life-library（Python，只用标准库），
// 这里一行核心代码也不拷：每次用的时候起一个 `python -m dlolib mcp --agent <谁>` 问一句就走（约 0.7 秒）。
// 「是谁存的」由 --agent 在启动时固定，模型自己没法填，也没法冒名。
//
// 这一层只做核心不该管的事：
//   · 两人同名同参数的工具（library_lookup / library_save / library_mark / library_scan / library_browse / shelf_list / shelf_status / shelf_read / shelf_bookmark），
//     在 mcp-web-search-safe.js 里挂上（跟 home_* 一样，两个人各起一份进程，用 BILI_WATCHER 认是谁）；
//   · 2026-10-31 老大：两人都能收书上架（shelf_inbox 看有哪些书在等、shelf_add 收进书架，规矩一样）。收书只认两个固定的收件夹
//     （老大送的书、她自己脑子里的 笔记/读书/收书），路径里不许有 ..、盘符、链接，写明 rights（公版 / 自己有的 / 开放许可）；
//     核心从不联网下载书；
//   · 2026-10-31 老大：两人都能「网上找书」（book_search 找、book_fetch 取回直接上架）。只从白名单站点取公版 / 开放许可的书，
//     见 src/library-fetch.js（白名单、5MB、请求慢一点、被拦就停、每天次数）；取回的文字写成临时 txt 交给核心的 shelf 导入；
//   · 2026-10-31 老大：书架管理员权限只有姐姐有（shelf_arrange 调分类 / 位置 / 状态，shelf_edit 改书名 / 作者 / 来源，
//     shelf_remove 拿下书架（进回收站，不是真删），shelf_trash 看回收站 / 还原）。小鲸鱼的进程里不挂这四个，link 的方法里也再认一次是谁；
//   · 读书笔记写进她们各自的脑子：书签上写的感想追加到 脑子/日子/读书/《书名》.md（只写她自己说的话，不替她写）；
//   · 身体反应（只进影子记录，不改任何行为）：读了一段 = 专注，读完一本 = 成就感，攒在 library-moments-<谁>.jsonl，
//     由 hormone-feed.js 的 tick 取走。下午茶的「放松」由 sister.mjs 直接记。熟能生巧多一项「读书」在 practice.js 按工具名认。
//
// 每天读多少字由图书馆数据目录里的 library.config.json 的 shelf.dailyChars 管（每人各算；一起读的字算在读的人头上）。
// 2026-10-31 老大：一天一万字要跟她们说清楚，每读一段都带一句「今天读了多少、还剩多少」，读得快了、剩得少了再叮嘱一句省着点读；
// 只是提醒，不限快慢（上限还是 dailyChars 那一个）。
//
// 所有说明文字只给她们看：不提控制台、花费、额度。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createBrains } from './brains.js';
import { RESIDENTS, isResident, stateDirOf, brainDirOf } from './residents.js';
import { createBookFetcher, createFetchGuard, parseBookUrl, SITE_LIST_TEXT, FETCH_SITES, HOMELY, FETCH_DAILY_MAX, SEARCH_DAILY_MAX } from './library-fetch.js';

const HERE = (() => { try { return path.dirname(fileURLToPath(import.meta.url)); } catch { return process.cwd(); } })();
export const DEFAULT_ROOT = path.resolve(HERE, '..');
export const GIFT_DIR_NAME = '老大送的书';
export const OWN_INTAKE_REL = ['读书', '收书']; // 姐姐自己的收书夹：脑子/笔记/读书/收书/
export const RIGHTS = Object.freeze(['public-domain', 'user-owned', 'open-license']);
export const RIGHTS_LABEL = Object.freeze({ 'public-domain': '公版', 'user-owned': '自己有的', 'open-license': '开放许可' });
const BOOK_EXT = new Set(['.txt', '.md', '.epub', '.html', '.htm', '.xhtml']);
const NOTE_MAX = 200;
const READ_CHUNK = 1000;     // 2026-10-31 老大：一段一千字左右，慢慢读
const READ_CHUNK_MAX = 1500;
const CALL_TIMEOUT_MS = 25_000;

/** 两个工具服务进程怎么认是谁：姐姐起的带 BILI_WATCHER=sister（或 LIBRARY_WHO=sister），其余算小鲸鱼。2026-12-16 白珑：LIBRARY_WHO=sanmei。 */
export function libraryWho(env = process.env) {
  const flag = String(env?.LIBRARY_WHO ?? '').trim().toLowerCase();

  if (isResident(flag)) return flag;

  const watcher = String(env?.BILI_WATCHER ?? '').trim().toLowerCase();

  return watcher === 'sister' ? 'sister' : 'fish';
}

/** 影子记录文件放哪：跟各自的激素影子记录同一个 state 目录（桥接 state/，姐姐 sister/state/）。 */
export function momentsFile(root, who) {
  return path.join(isResident(who) ? stateDirOf(root, who) : path.join(root, 'state'), `library-moments-${who}.jsonl`); // 2026-12-16 白珑在 sanmei/state
}

const BAD_TITLE = /[\\/:*?"<>|\u0000-\u001F]/g;
const safeTitle = (t) => String(t ?? '').replaceAll(BAD_TITLE, ' ').replaceAll(/\.{2,}/g, '.').replaceAll(/\s+/g, ' ').replace(/^[.\s]+/, '').trim().slice(0, 40) || '未命名';
const oneLine = (s, max) => [...String(s ?? '').replaceAll(/\s+/g, ' ').trim()].slice(0, max).join('');

// ── 跟核心说话（一问一答）──────────────────────────────────────────────────

/** 起一个 python 进程，把几条 JSON-RPC 递进去，等它自己退出，返回 { out, code }。 */
function runProcess({ spawnImpl = spawn, cmd, args, env, input = '', timeoutMs = CALL_TIMEOUT_MS }) {
  return new Promise((resolve) => {
    let out = '';
    let done = false;
    let child;
    const finish = (v) => { if (!done) { done = true; clearTimeout(timer); resolve(v); } };

    const timer = setTimeout(() => { try { child?.kill(); } catch { /* 已经退了 */ }

 finish({ out, code: null, timedOut: true }); }, timeoutMs);

    try {
      child = spawnImpl(cmd, args, { env, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) { finish({ out: '', code: null, error });

 return; }

    child.stdout?.setEncoding?.('utf8');
    child.stdout?.on('data', (b) => { out += b;

 if (out.length > 4_000_000) { try { child.kill(); } catch { /* 太大了 */ } } });
    child.stderr?.on('data', () => {});
    child.on('error', (error) => finish({ out, code: null, error }));
    child.on('close', (code) => finish({ out, code }));

    try { child.stdin.on('error', () => {}); child.stdin.end(input, 'utf8'); } catch { /* 起不来的话 close/error 会收尾 */ }
  });
}

const rpcLines = (messages) => `${messages.map((m) => JSON.stringify(m)).join('\n')}\n`;

/**
 * @param {object} o
 * @param {'fish'|'sister'|'sanmei'} o.who  白珑要在图书馆的 library.config.json 的 agents 里登记过才认得
 * @param {string} [o.root]        qq-bridge 根目录
 * @param {string} [o.python]      默认 python
 * @param {string} [o.repo]        核心仓库（D:\digital-life-library），默认 <根目录>/../digital-life-library，可用 DLOLIB_REPO 覆盖
 * @param {string} [o.dataHome]    图书馆数据目录，默认 <根目录>/library/data
 * @param {object} [o.brain]       这个人的脑子路径（brains.js 的 brainOf 结果）；写读书笔记、找她自己的收书夹用
 * @param {function} [o.spawnImpl] 测试注入
 * @param {function} [o.nowMs]     () => 本机毫秒
 * @param {function} [o.skewMs]    () => 本机时钟比真实时间快多少毫秒
 * @param {object} [o.fetcher]     网上找书的实现（测试注入桩；默认走 library-fetch.js，真的联网）
 * @param {function} [o.fetchImpl] 只换底层的网络请求（测试用）；fetcher 没给时才用
 * @param {number} [o.minGapMs]    同一个站两次请求之间隔多久（测试里给 0）
 * @param {object} [o.fetchLimits] 每天找书 / 取书次数、自己取来没读完的书最多几本 { search, fetch, unfinished }（测试用）
 * @param {object} [o.readPace]    一段多少字、最多多少字、读几段提醒写感想 { chunk, chunkMax, readsBeforeThought }（测试用）
 */
export function createLibraryLink({
  who, root = DEFAULT_ROOT, python = 'python', repo = '', dataHome = '', brain = null, spawnImpl = spawn,
  nowMs = () => Date.now(), skewMs = null, timeoutMs = CALL_TIMEOUT_MS, env = process.env, log = () => {},
  fetcher = null, fetchImpl, sleepImpl, minGapMs, fetchLimits = null, readPace = null,
  // 2026-10-31 老大：「书的限制可以对姐姐放宽，姐姐管书库的嘛」「完全不设限，但是你得让她自己掂量掂量」。
  // selfPaced：找书、取书、没读完几本、一天读多少、读两段写感想，一样都不拦；回话里带上今天的数，过了妹妹那份量就提醒一句自己掂量。
  selfPaced = who === 'sister'
} = {}) {
  if (!isResident(who)) throw new Error(`who 只能是 fish、sister 或 sanmei：${who}`);

  const repoDir = repo || String(env?.DLOLIB_REPO || '') || path.resolve(root, '..', 'digital-life-library');
  const home = dataHome || String(env?.DLOLIB_HOME || '') || path.join(root, 'library', 'data');
  const giftDir = path.join(home, 'shelf', GIFT_DIR_NAME);
  const ownDir = brain?.notes ? path.join(brain.notes, ...OWN_INTAKE_REL) : '';
  const childEnv = { ...env, PYTHONPATH: [repoDir, env?.PYTHONPATH].filter(Boolean).join(path.delimiter), PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
  const baseArgs = ['-X', 'utf8', '-m', 'dlolib', '--home', home];
  const skew = () => { try { return skewMs ? Number(skewMs()) || 0 : Number(JSON.parse(fs.readFileSync(path.join(root, 'state', 'clock-skew.json'), 'utf8')).skewMs) || 0; } catch { return 0; } };

  const bjDay = () => new Date(nowMs() - skew() + 8 * 3600e3).toISOString().slice(0, 10);
  const unavailable = { text: '图书馆这会儿翻不开，过一会儿再试试。', isError: true };

  /** 调核心的一个 MCP 工具。返回 { text, isError, structured }。 */
  async function core(tool, args = {}) {
    const msgs = [
      { jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: '2024-11-05', capabilities: {}, clientInfo: { name: 'qq-bridge-library-link', version: '1' } } },
      { jsonrpc: '2.0', method: 'notifications/initialized' },
      { jsonrpc: '2.0', id: 2, method: 'tools/call', params: { name: tool, arguments: args } }
    ];
    const r = await runProcess({ spawnImpl, cmd: python, args: [...baseArgs, 'mcp', '--agent', who], env: childEnv, input: rpcLines(msgs), timeoutMs });

    if (r.error || r.timedOut) { log(`[library] ${tool} 没问成：${r.error?.message ?? '超时'}`);

 return { ...unavailable }; }

    let reply = null;

    for (const line of String(r.out).split('\n')) {
      if (!line.trim()) continue;

      try { const j = JSON.parse(line);

 if (j?.id === 2) reply = j; } catch { /* 不是 JSON 的行跳过 */ }
    }

    if (!reply) { log(`[library] ${tool} 没收到回答（退出码 ${r.code}）`);

 return { ...unavailable }; }

    if (reply.error) return { text: `没成功：${reply.error.message ?? ''}`, isError: true };

    const res = reply.result || {};

    return { text: String(res.content?.[0]?.text ?? ''), isError: res.isError === true, structured: res.structuredContent ?? null };
  }

  /** 调核心的命令行（收书用）。返回 { ok, text }。 */
  async function cli(args) {
    const r = await runProcess({ spawnImpl, cmd: python, args: [...baseArgs, '--json', ...args], env: childEnv, timeoutMs });

    if (r.error || r.timedOut) return { ok: false, text: unavailable.text };

    let j = null;

    try { j = JSON.parse(String(r.out).trim()); } catch { /* 读不懂 */ }

    return { ok: r.code === 0 && j?.ok !== false, json: j, text: String(r.out).trim() };
  }

  // ── 影子记录 ──
  function moment(kind, extra = {}) {
    try {
      const file = momentsFile(root, who);
      fs.mkdirSync(path.dirname(file), { recursive: true });
      fs.appendFileSync(file, `${JSON.stringify({ at: nowMs(), kind, ...extra })}\n`);
    } catch { /* 记不下就算了 */ }
  }

  // ── 读书笔记 ──
  function readingNoteFile(title) {
    return brain?.days ? path.join(brain.days, '读书', `${safeTitle(title)}.md`) : '';
  }

  /** 把书签上写的感想追加到 脑子/日子/读书/《书名》.md。没有感想不写。返回写到哪了（相对脑子的位置），没写返回 ''。 */
  function appendReadingNote({ title, quote, note, together = false }) {
    const text = oneLine(note, NOTE_MAX);
    const file = readingNoteFile(title);

    if (!text || !file) return '';

    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const fresh = !fs.existsSync(file);
      const q = oneLine(quote, 40);
      const line = `- ${bjDay()} ${q ? `读到「${q}」` : '读到这里'}${together ? '（一起读的）' : ''}：${text}\n`;
      fs.appendFileSync(file, `${fresh ? `# 《${oneLine(title, 60)}》读书笔记\n\n` : ''}${line}`, 'utf8');

      return path.relative(brain.dir, file).split(path.sep).join('/');
    } catch (error) { log(`[library] 读书笔记没写上：${error?.message ?? error}`);

 return ''; }
  }

  // ── 收书（姐姐）──
  const intakeDirs = () => [
    { id: 'gift', label: GIFT_DIR_NAME, dir: giftDir, rights: RIGHTS, needUrl: false },
    ...(ownDir ? [{ id: 'own', label: OWN_INTAKE_REL.join('/'), dir: ownDir, rights: ['public-domain', 'open-license'], needUrl: true }] : [])
  ];

  function listDir(dir) {
    let names = [];

    try { names = fs.readdirSync(dir, { withFileTypes: true }); } catch { return []; }

    return names.filter((e) => e.isFile() && BOOK_EXT.has(path.extname(e.name).toLowerCase())).map((e) => e.name).sort();
  }

  /** 收件夹里有哪些书在等。 */
  function inbox() {
    return intakeDirs().map((d) => ({ id: d.id, label: d.label, files: listDir(d.dir), rights: d.rights, needUrl: d.needUrl }));
  }

  /**
   * 把姐姐写的 file 解成收件夹里的一个真文件。返回 { ok, file, intake } 或 { ok:false, error }。
   * 只认：收件夹里的文件名（可以带收件夹名当前缀）；拒绝 ..、绝对路径、盘符、冒号、UNC、链接。
   */
  function resolveIntake(fileArg) {
    const raw = String(fileArg ?? '').trim().replaceAll('\\', '/');

    if (!raw || raw.length > 200 || /[\u0000-\u001F]/.test(raw)) return { ok: false, error: '写一下是哪个文件（收件夹里的文件名）。' };
    if (raw.startsWith('/') || raw.includes('..') || raw.includes(':') || raw.startsWith('//')) return { ok: false, error: '只能收收件夹里的书，路径里不能有 ..、盘符这些。' };

    const parts = raw.split('/').filter(Boolean);
    const dirs = intakeDirs();
    let intake = null;
    let rest = parts;

    for (const d of dirs) {
      const prefix = d.label.split('/');

      if (parts.length > prefix.length && prefix.every((p, i) => parts[i] === p)) { intake = d; rest = parts.slice(prefix.length); break; }
    }

    if (!intake) {
      if (parts.length !== 1) return { ok: false, error: '写文件名就行，比如「某某.epub」，或者带上收件夹名。' };

      const hits = dirs.filter((d) => listDir(d.dir).includes(parts[0]));

      if (hits.length === 0) return { ok: false, error: `收件夹里没有「${oneLine(parts[0], 60)}」。` };
      if (hits.length > 1) return { ok: false, error: `两个收件夹里都有「${oneLine(parts[0], 60)}」，请带上收件夹名。` };

      intake = hits[0];
    }

    if (rest.length !== 1) return { ok: false, error: '收件夹里只认直接放在里面的文件，不进子文件夹。' };

    const full = path.join(intake.dir, rest[0]);

    try {
      const st = fs.lstatSync(full);

      if (st.isSymbolicLink() || !st.isFile()) return { ok: false, error: '这不是一个普通的书文件。' };

      const real = fs.realpathSync(full);
      const realDir = fs.realpathSync(intake.dir);

      if (path.dirname(real).toLowerCase() !== realDir.toLowerCase()) return { ok: false, error: '这个文件不在收件夹里。' };
      if (!BOOK_EXT.has(path.extname(real).toLowerCase())) return { ok: false, error: '只认 .txt .md .epub .html。' };

      return { ok: true, file: real, intake };
    } catch { return { ok: false, error: `收件夹里没有「${oneLine(rest[0], 60)}」。` }; }
  }

  async function shelfAdd({ file, title, author = '', rights, url = '', category = '' } = {}) {
    const rt = String(rights ?? '');

    if (!RIGHTS.includes(rt)) return { text: `rights 要写清楚：${RIGHTS.map((r) => `${r}（${RIGHTS_LABEL[r]}）`).join('、')}。不收来路不明的书。`, isError: true };

    const t = oneLine(title, 80);

    if (!t) return { text: '书名要写。', isError: true };

    const r = resolveIntake(file);

    if (!r.ok) return { text: r.error, isError: true };
    if (!r.intake.rights.includes(rt)) return { text: `放在「${r.intake.label}」里的书，rights 只能是：${r.intake.rights.map((x) => `${x}（${RIGHTS_LABEL[x]}）`).join('、')}。`, isError: true };

    const u = oneLine(url, 300);

    if (r.intake.needUrl && !/^https?:\/\//i.test(u)) return { text: '你自己放进来的书，要把从哪儿得来的网址写在 url 里（公版书、开放许可的才收）。', isError: true };

    if (r.intake.id === 'own') {
      const open = ownUnfinished((await cli(['shelf', 'list'])).json);

      if (open.length >= unfinishedMax) return unfinishedNote(open);
    }

    const args = ['shelf', 'add', r.file, `--title=${t}`, '--rights', rt, '--by', who]; // 书名用 --title=… 的写法，书名以 - 开头也不会被当成参数

    if (author) args.push(`--author=${oneLine(author, 60)}`);
    if (u) args.push('--url', u);
    if (category) args.push(`--category=${oneLine(category, 20)}`);

    const out = await cli(args);

    if (!out.ok) return { text: `没收成：${oneLine(out.json?.error ?? out.text, 120)}`, isError: true };

    return { text: `收进书架了：《${t}》。可以用 shelf_status 标成想读，或者直接 shelf_read 读起来。` };
  }

  // ── 网上找书（两人都能）──
  const stateDir = stateDirOf(root, who);
  const guard = createFetchGuard({ file: path.join(stateDir, `library-fetch-${who}.json`), nowMs: () => nowMs() - skew(), dayOf: bjDay, limits: selfPaced ? { fetch: Infinity, search: Infinity } : fetchLimits });
  const bookFetcher = fetcher || createBookFetcher({ fetchImpl, sleepImpl, nowMs: () => nowMs(), minGapMs, guard, log, indexCacheFile: path.join(stateDir, `library-pga-index-${who}.json`) });
  const TODAY_ENOUGH = '今天找书找得够多了，明天再接着找吧。';

  // ── 慢慢读（2026-10-31 老大：想让她们养成仔细读、慢慢读、读了有感悟的习惯；说出来的话都是提醒，不是命令）──
  // · 一本书连着读了两段，下一段之前先提醒她停下来写一句感想（shelf_bookmark 带 note），写了就接着读；
  // · 自己取来（book_fetch / 自己的收书夹）还没读完的书最多两本：读完，或者用 shelf_status 写一句为什么放下（drop），才再取新的。
  //   老大送的书（user-owned）不算。
  const READS_BEFORE_THOUGHT = readPace?.readsBeforeThought ?? 2;
  const chunk = readPace?.chunk ?? READ_CHUNK;
  const chunkMax = readPace?.chunkMax ?? READ_CHUNK_MAX;
  const THOUGHT_MIN_CHARS = 8;
  const unfinishedMax = selfPaced ? Infinity : (fetchLimits?.unfinished ?? 2);
  // 不设限的人「过了这个数就提醒一句」用的参照：就是妹妹那份（一天找 5 次、取 1 本、没读完 2 本、读一万字）
  const PACE_REF = { search: SEARCH_DAILY_MAX, fetch: FETCH_DAILY_MAX, unfinished: 2, chars: 10_000 };
  const readingFile = path.join(stateDir, `library-reading-${who}.json`);

  function loadReading() {
    try {
      const j = JSON.parse(fs.readFileSync(readingFile, 'utf8'));

      return { since: j.since || {}, last: j.last || {}, dropped: j.dropped || {} };
    } catch { return { since: {}, last: {}, dropped: {} }; }
  }

  function saveReading(j) {
    try {
      fs.mkdirSync(path.dirname(readingFile), { recursive: true });
      fs.writeFileSync(readingFile, JSON.stringify(j, null, 1));
    } catch (e) { log(`[library] 读书的记录写不下：${e?.message ?? e}`); }
  }

  const titleKey = (t) => String(t ?? '').toLowerCase().replaceAll(/[\s《》「」"'“”]/g, '');
  const scopeOf = (together) => (together ? 'together' : 'self');
  const readKey = (title, together) => `${scopeOf(together)}|${title}`;
  const sameBook = (title, query) => { const a = titleKey(title); const b = titleKey(query);

 return Boolean(a && b) && (a === b || a.includes(b) || b.includes(a)); };

  /** 自己取来、还没读完、也没放下的书。 */
  function ownUnfinished(books) {
    const { dropped } = loadReading();

    return (Array.isArray(books) ? books : []).filter((b) => b.addedBy === who && b.rights !== 'user-owned'
      && b.status?.[who] !== 'done' && b.status?.together !== 'done' && !dropped[b.title]);
  }

  function unfinishedNote(list) {
    const names = list.map((b) => `《${b.title}》`).join('、');

    return { text: `你自己取来的 ${names} 还没读完呢。先陪手上这几本慢慢读完，再去找下一本吧，一本一本读，读得更有味道。要是哪本实在读不下去，也可以用 shelf_status 把它放下（status 写 drop，reason 写一句为什么不想读了），放下以后就能再取新的。`, isError: true };
  }

  /** 不设限的人：回话末尾带一句今天的数；过了妹妹那份量再提醒一句自己掂量。 */
  function selfPacedSearchNote() {
    if (!selfPaced) return '';

    const n = guard.count('search');

    return `\n（今天找了 ${n} 次书。${n > PACE_REF.search ? '找得挺勤的，要不要先读读手上的，你自己掂量。' : ''}）`;
  }

  function selfPacedFetchNote(open) {
    if (!selfPaced) return '';

    const n = guard.count('fetch');
    const many = n > PACE_REF.fetch || open.length >= PACE_REF.unfinished;
    const names = open.slice(0, 4).map((b) => `《${b.title}》`).join('、');

    return `\n（今天取了 ${n} 本书${open.length > 0 ? `；你自己取来还没读完的有 ${open.length} 本：${names}${open.length > 4 ? '……' : ''}` : ''}。${many ? '收得不少了，慢慢读得过来吗？你自己掂量着来。' : ''}）`;
  }

  /** 在白名单站点里找书。返回 { text, isError }。 */
  async function bookSearch({ query, site = 'all' } = {}) {
    if (!guard.allow('search')) return { text: TODAY_ENOUGH, isError: true };

    guard.note('search');

    const r = await bookFetcher.search({ query, site });
    const tally = selfPacedSearchNote();

    if (!r.ok && !r.items?.length) return { text: `${r.error || r.notes?.join('\n') || '没找到。'}${tally}`, isError: true };

    const label = (s) => FETCH_SITES.find((x) => x.id === s)?.label ?? s;
    const lines = (r.items || []).map((x) => `· ${label(x.site)}｜《${x.title}》${x.author ? ` ${x.author}` : ''}${x.chars ? `（约 ${x.chars} 字）` : ''}\n  ${x.url}`);

    if (lines.length === 0) return { text: `${label(site === 'all' ? '' : site) || '这几个书站'}里没找到「${oneLine(query, 40)}」。换个写法试试（简体、繁体都可以试），或者只写书名的一部分。${(r.notes || []).length > 0 ? `\n${r.notes.join('\n')}` : ''}${tally}` };

    return { text: `${lines.join('\n')}\n${(r.notes || []).length > 0 ? `${r.notes.join('\n')}\n` : ''}看中哪一本，把上面的网址交给 book_fetch，就会取回来放上书架。${tally}` };
  }

  /** 按网址从白名单站点取一本书，直接上书架。返回 { text, isError }。 */
  async function bookFetch({ url, title = '', author = '', category = '' } = {}) {
    const p = parseBookUrl(url);

    if (!p.ok) return { text: p.error, isError: true };

    // 已经在书架上（来源网址一样）就不用再去请求了
    const shelf = await cli(['shelf', 'list']);

    if (Array.isArray(shelf.json)) {
      const same = new Set([p.url, ...(p.alt || [])].map((x) => x.toLowerCase())); // 同一本书的网页版 / 文本版网址算同一本
      const hit = shelf.json.find((b) => same.has(String(b.sourceUrl || '').replace(/\/+$/, '').toLowerCase()));

      if (hit) return { text: `《${hit.title}》已经在书架上了，直接 shelf_read 读就行。`, isError: true };

      const open = ownUnfinished(shelf.json);

      if (open.length >= unfinishedMax) return unfinishedNote(open);
    }

    if (guard.blockedLeft(p.site.host) > 0) return { text: HOMELY.blocked, isError: true }; // 这个站刚拦过，先停手（不算今天的次数）
    if (!guard.allow('fetch')) return { text: TODAY_ENOUGH, isError: true };

    guard.note('fetch');

    const b = await bookFetcher.fetchBook({ url: p.url });

    if (!b.ok) return { text: b.error, isError: true };

    const t = oneLine(title, 80) || b.title;
    const a = oneLine(author, 60) || b.author;

    if (!t) return { text: '没认出书名，请用 title 写一下。', isError: true };
    if (!RIGHTS.includes(b.rights)) return { text: '这本书的许可没弄清楚，我不收。', isError: true };

    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'library-fetch-'));

    try {
      const file = path.join(dir, 'book.txt');
      fs.writeFileSync(file, b.text, 'utf8');

      const args = ['shelf', 'add', file, `--title=${t}`, '--rights', b.rights, '--by', who, '--url', b.sourceUrl, `--license-note=${oneLine(b.licenseNote, 200)}`];

      if (a) args.push(`--author=${a}`);
      if (category) args.push(`--category=${oneLine(category, 20)}`);

      const out = await cli(args);

      if (!out.ok) return { text: `没收成：${oneLine(out.json?.error ?? out.text, 120)}`, isError: true };
    } finally { try { fs.rmSync(dir, { recursive: true, force: true }); } catch { /* 临时目录删不掉不要紧 */ } }

    const siteName = b.site?.label ?? '';
    const tally = selfPaced ? selfPacedFetchNote(ownUnfinished((await cli(['shelf', 'list'])).json)) : '';

    return { text: `取回来了，收进书架：《${t}》${a ? `（${a}）` : ''}，约 ${b.text.length} 字。来源：${siteName} ${b.sourceUrl}；许可：${RIGHTS_LABEL[b.rights]}（${oneLine(b.licenseNote, 80)}）。可以用 shelf_status 标成想读，或者直接 shelf_read 读起来。${tally}` };
  }

  // ── 逛梗百科（两人都能）──
  const browse = (a) => core('library_browse', a);

  // ── 书架管理员（只有姐姐）──
  const needSteward = () => (who === 'sister' ? null : { text: '书架的整理（挪位置、改信息、拿下书架）是姐姐在打理，想调整的话可以跟姐姐说一声。', isError: true });
  const trimmed = (v) => String(v ?? '').trim();

  async function shelfArrange({ book, category, position, status, for: whom = 'me' } = {}) {
    const no = needSteward();

    if (no) return no;

    const b = oneLine(book, 120);

    if (!b) return { text: '写一下是哪本书。', isError: true };
    if (category === undefined && position === undefined && !status) return { text: '想怎么调？可以给 category（分类）、position（名次，或 top / bottom）、status（想读 / 在读 / 读完了）。', isError: true };

    const bits = [];

    if (category !== undefined || position !== undefined) {
      const args = ['shelf', 'move'];

      if (category !== undefined) args.push(`--category=${oneLine(category, 20)}`);
      if (position !== undefined) args.push(`--position=${oneLine(position, 10)}`);

      args.push('--', b);

      const out = await cli(args);

      if (!out.ok) return { text: `没调成：${oneLine(out.json?.error ?? out.text, 120)}`, isError: true };

      if (category !== undefined) bits.push(out.json.category ? `分类「${out.json.category}」` : '不放在任何分类里');
      if (position !== undefined) bits.push(`现在排第 ${out.json.position} 本（共 ${out.json.total} 本）`);
    }

    if (status) {
      const reader = whom === 'fish' ? 'fish' : whom === 'together' ? 'together' : 'sister';
      const out = await cli(['shelf', 'status', '--reader', reader, '--', b, status]);

      if (!out.ok) return { text: `状态没标成：${oneLine(out.json?.error ?? out.text, 120)}`, isError: true };

      bits.push(`${reader === 'sister' ? '你' : reader === 'fish' ? '妹妹' : '一起读'}的状态是「${{ want: '想读', reading: '在读', done: '读完了' }[status] ?? status}」`);
    }

    return { text: `《${b}》调好了：${bits.join('，')}。` };
  }

  async function shelfEdit({ book, title, author, source_url: sourceUrl, license_note: licenseNote } = {}) {
    const no = needSteward();

    if (no) return no;

    const b = oneLine(book, 120);
    const args = ['shelf', 'edit', '--by', who];

    if (!b) return { text: '写一下是哪本书。', isError: true };
    if (title !== undefined) args.push(`--title=${oneLine(title, 80)}`);
    if (author !== undefined) args.push(`--author=${oneLine(author, 60)}`);
    if (sourceUrl !== undefined) args.push(`--url=${oneLine(sourceUrl, 300)}`);
    if (licenseNote !== undefined) args.push(`--license-note=${oneLine(licenseNote, 200)}`);
    if (args.length === 4) return { text: '想改什么？可以给 title（书名）、author（作者）、source_url（来源网址）、license_note（许可说明）。', isError: true };

    args.push('--', b);

    const out = await cli(args);

    if (!out.ok) return { text: `没改成：${oneLine(out.json?.error ?? out.text, 120)}`, isError: true };

    return { text: out.json?.note ? `《${out.json.book.title}》没有变化。` : `改好了：《${out.json.book.title}》${out.json.book.author ? `（${out.json.book.author}）` : ''}。` };
  }

  async function shelfRemove({ book } = {}) {
    const no = needSteward();

    if (no) return no;

    const b = oneLine(book, 120);

    if (!b) return { text: '写一下是哪本书。', isError: true };

    const out = await cli(['shelf', 'remove', '--by', who, '--', b]);

    if (!out.ok) return { text: `没拿下来：${oneLine(out.json?.error ?? out.text, 120)}`, isError: true };

    return { text: `《${out.json.removed}》拿下书架了，放进了回收站（读到哪、书签都还留着）。想放回来，用 shelf_trash 还原。` };
  }

  async function shelfTrash({ restore = '' } = {}) {
    const no = needSteward();

    if (no) return no;

    const r = trimmed(restore);

    if (r) {
      const out = await cli(['shelf', 'restore', '--', r]);

      if (!out.ok) return { text: `没放回来：${oneLine(out.json?.error ?? out.text, 120)}`, isError: true };

      return { text: `《${out.json.book}》放回书架了，读到哪、书签都和拿下去之前一样。` };
    }

    const out = await cli(['shelf', 'trash']);

    if (!out.ok || !Array.isArray(out.json)) return { text: '回收站这会儿翻不开，过一会儿再试试。', isError: true };
    if (out.json.length === 0) return { text: '回收站是空的。' };

    return { text: `${out.json.map((b) => `· 《${b.title}》${b.author ? ` ${b.author}` : ''}（${oneLine(b.removedAt, 10)} 拿下的）`).join('\n')}\n想放回去：shelf_trash 带上 restore（写书名）。` };
  }

  /** 标状态；drop（放下）是我们这层记的：写一句为什么，不再算在「自己取来没读完」里，又读起来就自动拿起来。 */
  async function shelfStatus({ book, status, reason = '' } = {}) {
    if (status !== 'drop') {
      const r = await core('shelf_status', { book, status });

      if (r.structured?.ok !== false && !r.isError) {
        const st = loadReading();
        const hit = Object.keys(st.dropped).find((t) => sameBook(t, book));

        if (hit) { delete st.dropped[hit]; saveReading(st); }
      }

      return r;
    }

    const why = oneLine(reason, 200);

    if ([...why].length < 4) return { text: '放下一本书，写一句为什么吧（reason），比如「太难懂了，过阵子再读」「不太喜欢这个故事」。', isError: true };

    const b = ((await cli(['shelf', 'list'])).json || []).find((x) => sameBook(x.title, book));

    if (!b) return { text: `书架上没有「${oneLine(book, 40)}」这本。`, isError: true };

    const st = loadReading();

    st.dropped[b.title] = { reason: why, at: new Date(nowMs()).toISOString() };
    saveReading(st);
    appendReadingNote({ title: b.title, quote: '', note: `先放下了：${why}` });

    return { text: `《${b.title}》先放下了，你写的原因也记进了读书笔记。哪天想读了，直接 shelf_read 就能接着读。` };
  }

  // ── 带上身体反应 / 读书笔记的几个工具 ──
  // 一天能读多少字（library.config.json 的 shelf.dailyChars，跟核心同一个读法）；没设就是不限
  function dailyCap() {
    try {
      let cfg = JSON.parse(fs.readFileSync(path.join(home, 'library.config.json'), 'utf8'))?.shelf?.dailyChars;

      // 写了这个人就按这个人的（写 null 就是不限，跟核心 shelf.py 一个读法），没写才用 default
      if (cfg && typeof cfg === 'object') cfg = Object.hasOwn(cfg, who) ? cfg[who] : cfg.default;

      return Number(cfg) > 0 ? Math.floor(Number(cfg)) : 0;
    } catch { return 0; }
  }

  const charsText = (n) => (n % 10_000 === 0 ? `${n === 10_000 ? '一' : n / 10_000}万字` : `${n} 字`);
  const recentReads = []; // 这个进程里最近读的几段 { at, chars }，只用来判断「是不是读得太快」
  const FAST_WINDOW_MS = 10 * 60e3;
  const FAST_CHARS = 4000;

  // 每读一段带一句今天的字数；读得快了、剩得少了再叮嘱一句（只提醒，不拦）
  function paceNote(todayChars, chars) {
    const cap = dailyCap();
    const now = nowMs();

    if (!cap && !selfPaced) return '';

    recentReads.push({ at: now, chars });

    while (recentReads.length > 0 && now - recentReads[0].at > FAST_WINDOW_MS) recentReads.shift();

    const fast = recentReads.reduce((n, x) => n + x.chars, 0) >= FAST_CHARS;

    // 不设限：只报今天读了多少；读快了、读过了妹妹一天那份量，提醒一句自己掂量
    if (!cap) {
      let note = `\n（今天读了 ${todayChars} 字。）`;

      if (fast) note += '\n读得有点快哦，读完这段停一停、想一想，再往下读会更有味道。读多快你自己掂量。';
      else if (todayChars >= PACE_REF.chars) note += `\n今天读得不少了（妹妹一天读${charsText(PACE_REF.chars)}），歇不歇、读到哪儿，你自己掂量。`;

      return note;
    }

    const left = Math.max(0, cap - todayChars);
    let note = `\n（今天读了 ${todayChars} 字，一天能读${charsText(cap)}，还剩 ${left} 字。）`;

    if (left <= 0) note += '\n今天的读完了，明天接着读。可以翻翻书签、写几句感想，或者喝杯茶歇一歇。';
    else if (fast) note += '\n读得有点快哦。一天的字数就这么多，一口气读完，晚点想读的时候就没得读了：读完这段停一停，想一想、夹个书签、喝口茶，隔一会儿再读下一段。';
    else if (left <= cap * 0.3) note += '\n今天剩得不多了，省着点读，留一点给晚上。';

    return note;
  }

  async function shelfRead(args = {}) {
    const st = loadReading();
    const scope = scopeOf(args.together);
    const waiting = Object.keys(st.since).find((k) => st.since[k] >= READS_BEFORE_THOUGHT && k.startsWith(`${scope}|`) && sameBook(k.slice(scope.length + 1), args.book));

    // 不设限的人不拦，读完这段再在后面提一句（见下面 thoughtNudge）
    if (waiting && !args.restart && !selfPaced) {
      const t = waiting.slice(scope.length + 1);

      return { text: `《${t}》已经连着读了${READS_BEFORE_THOUGHT === 2 ? '两' : READS_BEFORE_THOUGHT}段啦，停一停吧：这两段里有没有喜欢的句子、想到的事、没想明白的地方？用 shelf_bookmark 写一句自己的感想（十来个字就够），再接着往下读，会读得更有味道。`, isError: false, structured: { ok: false, needThought: true, title: t } };
    }

    const r = await core('shelf_read', { ...args, chars: Math.min(Number(args.chars) || chunk, chunkMax) });
    const s = r.structured;

    if (s?.ok && s.chars > 0) {
      const key = readKey(s.title, args.together);

      st.since[key] = (st.since[key] || 0) + 1;
      delete st.dropped[s.title]; // 又读起来了，就不算放下了
      saveReading(st);
    }

    if (s?.limitReached) {
      const cap = dailyCap();

      return { ...r, text: `今天的${cap ? charsText(cap) : '书'}读完了，新的明天接着读吧。读过的部分想再看，可以用 shelf_reread 回头翻（不算字数）；也可以翻翻书签、写几句感想，或者喝杯茶歇一歇。` };
    }

    if (s?.ok && s.chars > 0) {
      moment('reading', { chars: s.chars, together: s.together === true });

      if (s.finished) moment('book_done', { title: oneLine(s.title, 40) });
    }

    let pace = s?.ok && Number(s.todayChars) > 0 ? paceNote(Number(s.todayChars), Number(s.chars) || 0) : '';

    // 不设限的人：连着读了几段还没写感想，读完这段在后面提一句（不拦）
    if (selfPaced && s?.ok && s.chars > 0 && !s.finished && (st.since[readKey(s.title, args.together)] || 0) > READS_BEFORE_THOUGHT) {
      pace += `\n《${s.title}》已经连着读了好几段，还没写过感想。想停一停，就用 shelf_bookmark 写一句；接着读也行，你自己掂量。`;
    }

    if (s?.ok && s.finished) {
      const where = brain?.days ? `脑子/日子/读书/${safeTitle(s.title)}.md` : '';

      return { ...r, text: `${r.text}${where ? `\n想的话可以把读后的感想写几句，放在 ${where}。` : ''}${pace}` };
    }

    return pace ? { ...r, text: `${r.text}${pace}` } : r;
  }

  // 2026-10-31 老大：「当天读到限额上限的内容如果想读是可以再继续读的，但是要注意上下文」——回头翻读过的部分：
  // 只翻从开头到当前进度之间，不算今天的字数、不挪进度；每次最多 chunkMax 字（防上下文爆）；翻得多了提醒一句，不拦
  const rereads = { day: '', n: 0 };
  function shelfReread(args = {}) {
    let data;
    try { data = JSON.parse(fs.readFileSync(path.join(home, 'shelf', 'shelf.json'), 'utf8')); } catch { return { text: '书架这会儿读不到，过一会儿再试。', isError: true }; }
    const q = String(args.book || '').trim();
    const b = (data.books || []).find((x) => x.title === q) || (data.books || []).find((x) => q && (x.title.includes(q) || q.includes(x.title)));
    if (!b) return { text: `书架上没有《${q}》。`, isError: true };
    const reader = args.together ? 'together' : who;
    const progress = Number(b.progress?.[reader]) || 0;
    if (!progress) return { text: `《${b.title}》${args.together ? '一起读的进度' : '你'}还没读过，没有能回头翻的；想读就用 shelf_read。`, isError: true };
    let text;
    try { text = fs.readFileSync(path.join(home, 'shelf', b.file), 'utf8'); } catch { return { text: '这本书的文字这会儿读不到。', isError: true }; }
    const n = Math.min(Number(args.chars) || chunk, chunkMax);
    let start;
    if (args.from === 'start') start = 0;
    else if (args.from === 'bookmark') {
      const m = (b.bookmarks || []).filter((x) => x.by === reader || x.by === who).at(-1);
      start = Math.max(0, (m ? m.pos : progress) - n);
    } else if (Number.isFinite(Number(args.at)) && Number(args.at) < progress) start = Math.max(0, Math.round(Number(args.at)));
    else start = Math.max(0, progress - n); // 默认：刚读过的最后一段
    if (start > 0) { const nl = text.indexOf('\n', start); if (nl >= 0 && nl < start + 200 && nl < progress) start = nl + 1; }
    let end = Math.min(progress, start + n);
    if (end < progress) { const nl = text.lastIndexOf('\n', end); if (nl > start + n / 2) end = nl + 1; }
    const piece = text.slice(start, end);
    const day = bjDay();
    if (rereads.day !== day) { rereads.day = day; rereads.n = 0; }
    rereads.n += 1;
    const nudge = rereads.n > 6 ? '\n（今天回头翻了好几回了，翻多了脑子里装不下；喜欢的句子用 shelf_bookmark 夹个书签记下来就好。）' : '';
    return { text: `（回头翻《${b.title}》，第 ${start}～${end} 字，是你读过的部分，不算今天的字数、不挪进度。读到第 ${progress} 字了。）
${piece}${nudge}`, structured: { ok: true, title: b.title, from: start, to: end, progress } };
  }

  async function shelfBookmark(args = {}) {
    const r = await core('shelf_bookmark', args);
    const s = r.structured;

    if (s?.ok) {
      const st = loadReading();
      const key = readKey(s.title, args.together);
      const note = oneLine(s.note, NOTE_MAX);
      const thought = [...note].length >= THOUGHT_MIN_CHARS && note !== st.last[key];

      if (thought) {
        st.since[key] = 0;
        st.last[key] = note;
        saveReading(st);
      } else if ((st.since[key] || 0) >= READS_BEFORE_THOUGHT) {
        r.text = `${r.text}想接着往下读的话，可以多写几个字，说说这两段让你想到了什么，再夹一个书签。`;
      }
    }

    if (s?.ok && s.note) {
      const rel = appendReadingNote({ title: s.title, quote: s.quote, note: s.note, together: s.together === true });

      if (rel) return { ...r, text: `${r.text}感想也记进了 ${rel}。` };
    }

    return r;
  }

  return {
    who, home, repoDir, giftDir, ownDir,
    core, cli, moment, inbox, resolveIntake, appendReadingNote, readingNoteFile,
    lookup: (a) => core('library_lookup', a),
    save: (a) => core('library_save', a),
    mark: (a) => core('library_mark', a),
    scan: (a) => core('library_scan', a),
    shelfList: () => core('shelf_list', {}),
    shelfStatus,
    shelfRead,
    shelfReread,
    shelfBookmark,
    shelfAdd,
    browse,
    bookSearch,
    bookFetch,
    shelfArrange,
    shelfEdit,
    shelfRemove,
    shelfTrash
  };
}

// ── 工具说明（两人一样；写给她们看的，家常话，写「可以」）────────────────────

export const LIBRARY_TOOL_DOCS = Object.freeze({
  library_lookup: '去图书馆的工具书里查一个梗、一句话或半句话（比如别人说的一句你没听懂的网络用语）。可以只给半句，写错一两个字也找得到。找不到的话，书里会告诉你，可以再去搜一下，弄懂了用 library_save 存一句进来。歌词不收，歌词可以另外查。图书馆是「外面的书」；想让自己下次一听到上句就认出来，再用 qq_learn_meme 记进自己的梗本。',
  library_save: '把你弄懂的一个梗用自己的话存进图书馆，下次就能直接查到（谁存的会自动记上）。要写：梗的名字、一句话意思（300 字以内，用自己的话，出处和来龙去脉也可以写上），以及在哪碰到的（where，比如哪个群、哪个视频）；如果是自己去搜到的，可以附上网址（url）。不要存别人的号码、手机号、邮箱这类个人信息。已经有的梗不会重复存。存进图书馆的不会自动变成你自己会的梗。',
  library_mark: '给图书馆里的一条标状态：过时了（dated）、有点过气（fading）、正流行（active），也可以隐藏它。标成过时的梗不会再被主动提示，但查的时候还是找得到。',
  library_scan: '看一句话里有没有图书馆里收着的梗（只认三个字以上或带字母的梗名）。用不用、怎么接，由你自己决定。',
  shelf_list: '看书架上有哪些书、你读到哪了（想读 / 在读 / 读完了），以及和别人一起读到哪了。',
  shelf_status: '给书架上的一本书标一下你自己的状态：想读（want）、在读（reading）、读完了（done）。实在读不下去的书可以放下（drop），reason 写一句为什么，原因会记进读书笔记；放下以后哪天想读了，直接接着读就行。',
  shelf_reread: '回头翻一本书里你已经读过的部分（从开头到读到的地方之间）：不算今天的字数，也不挪进度，今天的字数读满了也能翻。from=last 是刚读过的最后一段（默认），start 从头翻，bookmark 翻到最近一个书签那儿；也可以 at 写第几个字开始（shelf_read 会告诉你读到第几字）。每次最多一千五百字。想回味某句、找前面的情节就用它；新的内容还是用 shelf_read 往下读。',
  shelf_read: '接着上次读到的地方往下读一段（停在段落结尾，每次一千字左右，最多一千五）。一本书连着读了两段，会提醒你先停下来用 shelf_bookmark 写一句自己的感想，写了就能接着读。读到哪会自动记住。想从头读可以 restart。想和别人一起读，加上 together：几个人共用同一份进度，谁读都往下走（姐姐在小房子里说「今天想读《xx》，一起吗」，想去的就用 together 接着往下读）。一天能读的字数有数（一般是一万字），每读一段都会告诉你今天读了多少、还剩多少；省着点读，读一段停一停、想一想、夹个书签、喝口茶，别一口气读完，不然晚点想读就没得读了。读满了明天接着读。',
  shelf_bookmark: '在现在读到的位置夹一个书签，可以写一句自己的感想（感想也会记进你脑子里 日子/读书/ 那本书的笔记里）。加上 together 就夹在「一起读」的进度上，两个人都看得到。',
  shelf_inbox: '看看有哪些书在收件夹里等着上书架：「老大送的书」里是老大放进来的，「笔记/读书/收书」是你自己放的公版书（要是你从正规的地方得到的，比如公版书网站，把文字存成 txt 放进去，再用 shelf_add 收）。想直接从网上找，用 book_search 和 book_fetch 就行，不用自己存文件。',
  shelf_add: '把收件夹里的一本书收上书架。file 写收件夹里的文件名；title 是书名；rights 要写清楚：public-domain（公版）、user-owned（自己有的）、open-license（开放许可），不收来路不明的书；你自己放进「笔记/读书/收书」的书还要把来源网址写在 url 里（只收公版和开放许可的）。收好以后可以用 shelf_status 标想读 / 在读。',
  library_browse: '想随便逛逛图书馆的梗，不查具体哪一个：mode 写 topic 是按话题翻（value 写类型，比如 谐音、引用、缩写；不写 value 就先看有哪些话题）；source 是按来源翻（比如 自己学的、老大手填，或者某个数据集的名字；不写 value 就先看有哪些来源）；recent 看最近新增的；random 随便翻翻。一页最多十条，只给名字和半句意思，想看某一条的全部，再用 library_lookup 查它的名字。page 是第几页。',
  book_search: `想在网上找一本公版书或开放许可的书，先用这个找。只去这几个正规的书站找：${SITE_LIST_TEXT}（维基文库是中文公版，古腾堡是外文公版、英文居多，澳大利亚古腾堡有不少法文和英文的老书，而且只给在中国也已经是公版的，作者去世满 50 年的）；别的网站我不碰。query 写书名或作者（外文书写原文名字，不用写重音），site 可以选 all、wikisource、gutenberg、gutenberg-au；维基文库简体繁体都可以试试。找到以后把网址交给 book_fetch。`,
  book_fetch: `把 book_search 找到的那本书取回来，直接放上书架（来源网址和公版声明会自动写上）。url 只认维基文库（zh.wikisource.org）、古腾堡（www.gutenberg.org）和澳大利亚古腾堡（gutenberg.net.au）里一本书的网址；别的网站、看起来不是公版的（网页上标着版权保护之类的）、特别大的书（文字超过 5MB）都不收。澳大利亚古腾堡的书只收在中国已经是公版的：书页头上要写着作者的生卒年，去世满 50 年才收，写不清的、去世得太近的不收。title、author 不写就用书上写的；category 可以给它放个分类。取回来以后可以用 shelf_status 标想读，或者直接 shelf_read 读。`,
  shelf_arrange: '整理书架上一本书的位置（只有姐姐能做）：category 是分类（写空就是不分类）；position 是排第几（1、2、3……，或者 top / bottom）；status 是想读（want）/ 在读（reading）/ 读完了（done），for 选给谁标：me 是你自己，fish 是妹妹，together 是一起读的那份。三样可以一起调，也可以只调一样。',
  shelf_edit: '改书架上一本书的信息（只有姐姐能做）：title 书名、author 作者、source_url 来源网址（http 开头）、license_note 许可说明。只写想改的那几样。书的读到哪、书签都不会变。',
  shelf_remove: '把一本书拿下书架（只有姐姐能做）。不是真的删掉：书会放进回收站，读到哪、书签都留着，想放回来用 shelf_trash。',
  shelf_trash: '看看回收站里有哪些被拿下来的书（只有姐姐能做）；想放回去，把 restore 写成书名，原来读到哪、书签都会一样回来。'
});

/** 把图书馆的工具挂到一个 McpServer 上。两人同样的工具先挂，书架管理的四个只有姐姐挂。 */
export function registerLibraryTools(rawServer, z, link, { memeTools = false } = {}) {
  const D = LIBRARY_TOOL_DOCS;
  // 2026-11-09 老大：查梗改用梗百科（search_meme_wiki），图书馆就当图书馆用；这五个不再挂，代码和词条数据都留着
  const RETIRED = new Set(['library_lookup', 'library_save', 'library_mark', 'library_scan', 'library_browse']);
  const server = { tool: (name, ...rest) => (!memeTools && RETIRED.has(name) ? null : rawServer.tool(name, ...rest)) };
  const wrap = (fn) => async (args) => {
    try {
      const r = await fn(args ?? {});

      return { content: [{ type: 'text', text: r.text }], ...(r.isError ? { isError: true } : {}) };
    } catch {
      return { content: [{ type: 'text', text: '图书馆这会儿翻不开，过一会儿再试试。' }], isError: true };
    }
  };

  const book = z.string().min(1).max(120).describe('书名（或书 id）');
  const together = z.boolean().optional().describe('和别人一起读（共用进度）');
  server.tool('library_lookup', D.library_lookup, {
    query: z.string().min(1).max(200).describe('想查的词或句子'),
    k: z.number().int().min(1).max(10).optional().describe('最多给几条，默认 3')
  }, wrap((a) => link.lookup(a)));
  server.tool('library_save', D.library_save, {
    name: z.string().min(1).max(60), brief: z.string().min(1).max(600).describe('一句话意思，300 字以内，用自己的话'),
    where: z.string().max(80).optional().describe('在哪碰到的'), url: z.string().max(300).optional().describe('查到的网址（可选）'),
    aliases: z.array(z.string().max(60)).max(8).optional().describe('另外的写法（可选）'), origin: z.string().max(200).optional().describe('出处或来历（可选）')
  }, wrap((a) => link.save(a)));
  server.tool('library_mark', D.library_mark, {
    id: z.string().min(1).max(80).describe('条目 id（library_lookup 的结果里有）'),
    status: z.enum(['active', 'fading', 'dated', 'unknown']).optional(), hidden: z.boolean().optional()
  }, wrap((a) => link.mark(a)));
  server.tool('library_scan', D.library_scan, { message: z.string().min(1).max(2000) }, wrap((a) => link.scan(a)));
  server.tool('library_browse', D.library_browse, {
    mode: z.enum(['topic', 'source', 'recent', 'random']).optional().describe('topic 按话题 / source 按来源 / recent 最近新增 / random 随便翻翻，默认 recent'),
    value: z.string().max(60).optional().describe('话题或来源的名字（topic / source 用，不写就先看有哪些）'),
    page: z.number().int().min(1).max(500).optional().describe('第几页，默认 1'),
    per_page: z.number().int().min(1).max(10).optional().describe('一页几条，最多 10，默认 8')
  }, wrap((a) => link.browse(a)));
  server.tool('shelf_list', D.shelf_list, {}, wrap(() => link.shelfList()));
  server.tool('shelf_status', D.shelf_status, {
    book, status: z.enum(['want', 'reading', 'done', 'drop']),
    reason: z.string().max(200).optional().describe('放下（drop）的时候写一句为什么')
  }, wrap((a) => link.shelfStatus(a)));
  server.tool('shelf_read', D.shelf_read, {
    book, chars: z.number().int().min(200).max(READ_CHUNK_MAX).optional().describe(`这一段大概多少字，默认 ${READ_CHUNK}，最多 ${READ_CHUNK_MAX}`),
    restart: z.boolean().optional().describe('从头读'), together
  }, wrap((a) => link.shelfRead(a)));
  server.tool('shelf_reread', D.shelf_reread, {
    book, from: z.enum(['last', 'start', 'bookmark']).optional().describe('last 刚读过的最后一段（默认）/ start 从头 / bookmark 最近一个书签那儿'),
    at: z.number().int().min(0).optional().describe('从读过部分的第几个字开始翻（可选）'),
    chars: z.number().int().min(200).max(READ_CHUNK_MAX).optional().describe(`翻多少字，默认 ${READ_CHUNK}，最多 ${READ_CHUNK_MAX}`), together
  }, wrap((a) => link.shelfReread(a)));
  server.tool('shelf_bookmark', D.shelf_bookmark, {
    book, note: z.string().max(300).optional().describe('一句感想（可选）'), together
  }, wrap((a) => link.shelfBookmark(a)));

  // 2026-10-31 老大：收书、网上找书两人都有，规矩一样
  server.tool('shelf_inbox', D.shelf_inbox, {}, wrap(async () => {
    const rows = link.inbox();
    const lines = rows.map((d) => `「${d.label}」：${d.files.length > 0 ? d.files.join('、') : '现在没有书在等'}`);

    return { text: lines.join('\n') || '没有收件夹。' };
  }));
  server.tool('shelf_add', D.shelf_add, {
    file: z.string().min(1).max(200).describe('收件夹里的文件名'), title: z.string().min(1).max(80), author: z.string().max(60).optional(),
    rights: z.enum(RIGHTS), url: z.string().max(300).optional().describe('来源网址（你自己放进来的书要写）'), category: z.string().max(20).optional().describe('放在哪个分类（可选）')
  }, wrap((a) => link.shelfAdd(a)));
  server.tool('book_search', D.book_search, {
    query: z.string().min(1).max(80).describe('书名或作者'), site: z.enum(['all', 'wikisource', 'gutenberg', 'gutenberg-au']).optional().describe('去哪个书站找，默认都找')
  }, wrap((a) => link.bookSearch(a)));
  server.tool('book_fetch', D.book_fetch, {
    url: z.string().min(1).max(300).describe('书的网址（book_search 找到的）'), title: z.string().max(80).optional().describe('书名（不写就用书上写的）'),
    author: z.string().max(60).optional(), category: z.string().max(20).optional().describe('放在哪个分类（可选）')
  }, wrap((a) => link.bookFetch(a)));

  // 2026-10-31 老大：书架管理员权限只有姐姐有（妹妹的进程里不挂这四个）
  if (link.who === 'sister') {
    server.tool('shelf_arrange', D.shelf_arrange, {
      book, category: z.string().max(20).optional().describe('分类（写空字符串 = 不分类）'),
      position: z.union([z.number().int().min(1).max(9999), z.string().max(10)]).optional().describe('排第几：1、2、3……，或 top / bottom'),
      status: z.enum(['want', 'reading', 'done']).optional(), for: z.enum(['me', 'fish', 'together']).optional().describe('状态标给谁：me 自己（默认）/ fish 妹妹 / together 一起读的那份')
    }, wrap((a) => link.shelfArrange(a)));
    server.tool('shelf_edit', D.shelf_edit, {
      book, title: z.string().min(1).max(80).optional(), author: z.string().max(60).optional(),
      source_url: z.string().max(300).optional().describe('来源网址（http 或 https 开头，写空字符串 = 清掉）'), license_note: z.string().max(200).optional().describe('许可说明')
    }, wrap((a) => link.shelfEdit(a)));
    server.tool('shelf_remove', D.shelf_remove, { book }, wrap((a) => link.shelfRemove(a)));
    server.tool('shelf_trash', D.shelf_trash, { restore: z.string().max(120).optional().describe('要放回书架的书名（不写就只看回收站）') }, wrap((a) => link.shelfTrash(a)));
  }
}

/** 这个进程要不要挂图书馆的工具：数据目录在、没被 LIBRARY_ENABLED=0 关掉。 */
export function libraryEnabled({ env = process.env, root = DEFAULT_ROOT } = {}) {
  if (String(env?.LIBRARY_ENABLED ?? '').trim() === '0') return false;

  const home = String(env?.DLOLIB_HOME || '') || path.join(root, 'library', 'data');

  try { return fs.existsSync(path.join(home, 'library.config.json')); } catch { return false; }
}

/** 「老大送的书」放书目录的位置（给汇报用）。 */
export const giftDirOf = (root = DEFAULT_ROOT) => path.join(root, 'library', 'data', 'shelf', GIFT_DIR_NAME);

/**
 * 挂到工具服务（mcp-web-search-safe.js）上：认出是谁、找到她的脑子、挂上工具。没有数据目录或被关掉就什么都不挂。
 * 返回 link（没挂返回 null）。
 */
export function setupLibrary(server, z, { env = process.env, root = DEFAULT_ROOT, brains = null } = {}) {
  if (!libraryEnabled({ env, root })) return null;

  const who = libraryWho(env);
  // 2026-12-16 白珑不在 brains.json 里：按住户表拼她脑子里用得到的几处（读书笔记在 日子/读书/，收书夹在 笔记/读书/收书/）
  const dir = RESIDENTS[who]?.brainId ? '' : brainDirOf(root, who);
  const brain = dir ? { dir, days: path.join(dir, '日子'), notes: path.join(dir, '笔记') } : (brains || createBrains(root)).brainOf(who === 'sister' ? 'sister' : 'whale');
  const link = createLibraryLink({ who, root, brain, env });
  registerLibraryTools(server, z, link);

  return link;
}
