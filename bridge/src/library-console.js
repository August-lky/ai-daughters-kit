// 图书馆在控制台里的后端（2026-10-30 老大：控制台单独一页图书馆，从人体总览进；梗按四种来源可筛，老大能手填、标过时、勾「教给她们」）。
// 这一页只给老大看（她们不知道有控制台）。页面是 public/library.html，路由归 src/daughters-console.js 的页面白名单管（没令牌回 403），
// 数据来自图书馆自己的小服务（开源核心 digital-life-library 的 `serve`，只听 127.0.0.1:3212），这里只做代理：
//
//   GET  /api/library/status                           图书馆服务在不在跑、放书目录在哪、等着收的书、每人每天读多少字（只在这里看得到）
//   GET  /api/library/{books,list,entry,stats,search}  原样代理（只放行固定的几个查询参数）
//   GET  /api/shelf/list                               书架（只读）：每本书、谁读到哪、每天读了多少
//   POST /api/library/action                           { action: add|update|mark|remove|teach, confirm:true, ... }
//        add 可以带 teach: ['fish','sister']  —— 存进图书馆的同时，教给她们（写进各自脑子的梗本，来源写「老大手填」、第一次碰到写「老大教的」）；
//        teach 动作是对图书馆里已有的一条补教：{ action:'teach', id, teach:[...] }。
//
// 2026-11-11 老大：页面上的梗标签换成梗百科（跟妹妹的梗百科插件、姐姐的 search_meme_wiki 读同一份 memes.db），只读，不经图书馆服务：
//   GET  /api/memewiki/info                            词库多少条、什么时候建的
//   GET  /api/memewiki/search?q=&offset=&limit=        搜梗（名字、别名、标签、半句）
//   GET  /api/memewiki/entry?title=                    一整条
//   POST /api/memewiki/teach                           { title, teach:[...], meaning?, when?, cues?, texts?, preferred?, confirm:true }
//        教给她们：写进各自脑子的梗本，来源写「梗百科」、第一次碰到写「老大教的」；梗百科本身一个字不改。
//   老的手搓热梗书（/api/library/books|list|entry|stats|action）接口和数据都留着，页面不再用。
//
// 图书馆服务自己的令牌（<数据目录>/server.token）只在这里读、只往 127.0.0.1:3212 发，不返回给浏览器、不写日志。
// 带 agent 头的请求（她们自己的工具）一律拒绝。图书馆服务没在跑时回 503 + 一句话，不影响别的任何东西（她们读书走自己的通道，不走这里）。
import fs from 'node:fs';
import path from 'node:path';
import { localRequest } from './daughters-console.js';
import { memeEntry, memePayloadOfWiki, memeWikiDbFile, memeWikiInfo, searchMemes } from './meme-wiki.js';

export const GIFT_DIR_NAME = '老大送的书';
const GET_ROUTES = new Set(['/api/library/books', '/api/library/list', '/api/library/entry', '/api/library/stats', '/api/library/search', '/api/shelf/list']);
const QUERY_KEYS = ['book', 'source', 'by', 'status', 'q', 'offset', 'limit', 'id', 'k', 'semantic'];
const ACTION_KEYS = ['action', 'book', 'id', 'name', 'brief', 'aliases', 'origin', 'examples', 'era', 'refs', 'flags', 'meaning', 'type', 'fields', 'status', 'hidden'];
// 2026-12-16 白珑也教得到（sanmei / 白珑 / 三妹）；'both' 还是姐妹俩两个，true / 'all' 是三个人
const WHO_ALIAS = Object.freeze({ fish: 'fish', whale: 'fish', 小鲸鱼: 'fish', 鲸鱼: 'fish', sister: 'sister', 姐姐: 'sister', 克劳德姐姐: 'sister', sanmei: 'sanmei', 白珑: 'sanmei', 三妹: 'sanmei' });
const ALL_LEARNERS = Object.freeze(['fish', 'sister', 'sanmei']);
const BOOK_EXT = /\.(txt|md|epub|html?|xhtml)$/i;

export const isLibraryPath = (p) => ['/api/library/', '/api/shelf/', '/api/memewiki/'].some((x) => String(p || '').startsWith(x));

const okOr503 = (r) => [r.ok ? 200 : 503, r];

/** 梗百科的只读接口：(词库文件, 取查询参数) => [状态码, 回给页面的]。 */
const WIKI_GET = Object.freeze({
  '/api/memewiki/info': (file) => okOr503(memeWikiInfo({ file })),
  '/api/memewiki/search': (file, qp) => okOr503(searchMemes(qp('q'), { file, offset: qp('offset'), limit: qp('limit') })),
  '/api/memewiki/entry': (file, qp) => {
    const info = memeWikiInfo({ file });

    if (!info.ok) return [503, info];

    const row = memeEntry(qp('title'), { file });

    return row ? [200, { ok: true, entry: row }] : [404, { ok: false, error: '梗百科里没有这一条' }];
  }
});

/** teach 字段 → ['fish','sister','sanmei'] 的子集（'both' 是姐妹俩，true / 'all' 是三个人）。认不出的丢掉。 */
export function teachTargets(v) {
  if (v === 'both') return ['fish', 'sister'];
  if (v === true || v === 'all') return [...ALL_LEARNERS];

  const list = Array.isArray(v) ? v : (typeof v === 'string' && v ? [v] : []);
  const out = [];

  for (const x of list) {
    if (x === 'both') return ['fish', 'sister'];
    if (x === 'all') return [...ALL_LEARNERS];

    const id = WHO_ALIAS[String(x)];

    if (id && !out.includes(id)) out.push(id);
  }

  return out;
}

/** 图书馆里的一条 → 梗本要的样子。 */
export function memePayloadOf(entry) {
  const e = entry || {};

  return {
    trigger: String(e.name ?? ''),
    meaning: String(e.brief ?? ''),
    source: e.source?.kind === 'owner' ? '老大手填' : '图书馆',
    // 2026-10-30：接龙梗 / 歌词梗带上下一句，梗本才会提醒「下一句是『…』」；下一句本身不当变体（单说下一句时梗本另有认法）
    next: String(e.next ?? ''),
    variants: (Array.isArray(e.aliases) ? e.aliases : []).map(String).filter((a) => a !== String(e.next ?? '')).slice(0, 6)
  };
}

/**
 * @param {object} o
 * @param {string} o.dataHome 图书馆数据目录（library/data）
 * @param {number} [o.port]   图书馆服务的端口
 * @param {{fish?: Function, sister?: Function}} [o.teach] 教给她们：(payload) => { created, entry }（桥接里接 fishMemeBook.teach / sisterMemeBook.teach）
 * @param {string} [o.ownDir] 姐姐自己的收书夹（脑子/笔记/读书/收书），只列文件名
 * @param {Function} [o.request] 测试注入，默认 localRequest
 * @param {string} [o.memeWikiFile] 梗百科词库（memes.db），默认妹妹梗百科插件里那份；测试注入临时库
 */
export function createLibraryConsole({ dataHome, port = 3212, teach = {}, ownDir = '', request = localRequest, memeWikiFile = '' } = {}) {
  const wikiFile = () => memeWikiFile || memeWikiDbFile();
  const giftDir = path.join(dataHome, 'shelf', GIFT_DIR_NAME);
  const tokenFile = path.join(dataHome, 'server.token');

  const readToken = () => { try { const t = fs.readFileSync(tokenFile, 'utf8').trim();

 return t.length >= 24 ? t : ''; } catch { return ''; } };

  const listBooks = (dir) => { try { return fs.readdirSync(dir, { withFileTypes: true }).filter((e) => e.isFile() && BOOK_EXT.test(e.name)).map((e) => e.name).sort(); } catch { return []; } };

  const readCfg = () => { try { return JSON.parse(fs.readFileSync(path.join(dataHome, 'library.config.json'), 'utf8')); } catch { return {}; } };

  /** 问图书馆服务一句。返回 { status, json } 或 { down:true }。令牌不出这个函数。 */
  async function upstream(pathname, { method = 'GET', body = null, auth = true, timeoutMs = 6000 } = {}) {
    const token = auth ? readToken() : '';

    if (auth && !token) return { down: true };

    const r = await request({ port, pathname, method, body, timeoutMs, headers: token ? { 'x-library-token': token } : {} });

    if (!r) return { down: true };

    let json = null;

    try { json = JSON.parse(r.buf.toString('utf8')); } catch { /* 不是 JSON */ }

    return { status: r.status, json };
  }

  const DOWN = { ok: false, running: false, error: '图书馆服务没在跑（她们读书、查梗不受影响，只是这一页暂时看不了）' };
  const unauthorized = { ok: false, running: true, error: '图书馆服务认不出这里的令牌，重启一下图书馆服务就好' };

  async function status() {
    const health = await upstream('/api/library/health', { auth: false, timeoutMs: 1500 });
    const cfg = readCfg();

    return {
      ok: true, running: !health.down && health.status === 200, port,
      giftDir, giftFiles: listBooks(giftDir),
      ownIntake: ownDir ? { dir: ownDir, files: listBooks(ownDir) } : null,
      dailyChars: cfg.shelf?.dailyChars ?? null, owner: cfg.ownerName || '老大'
    };
  }

  function cleanQuery(url) {
    const qs = new URLSearchParams();

    for (const k of QUERY_KEYS) {
      const v = url.searchParams.get(k);

      if (v !== null && v.length <= 300) qs.set(k, v);
    }

    const s = qs.toString();

    return s ? `?${s}` : '';
  }

  // 2026-10-31 老大：小作文梗（别人说「我坐好了」，接一整段）——小作文只进她们的梗本，不进图书馆的条目；texts 是几版，preferred 是最常用的那版（从 1 数）
  // 2026-10-31 老大：梗本会看场合——when（什么场合用）、cues（那种场合里常说的话）也只进梗本
  const recitePart = (body) => ({
    ...(Array.isArray(body?.texts) && body.texts.length > 0 ? { texts: body.texts.map(String), preferred: Number(body.preferred) || 0 } : {}),
    ...(typeof body?.when === 'string' && body.when.trim() ? { when: body.when } : {}),
    ...(Array.isArray(body?.cues) && body.cues.length > 0 ? { cues: body.cues.map(String) } : {})
  });

  async function runTeach(ids, entry, extra = {}, payload = memePayloadOf(entry)) {
    const taught = [];
    const errors = [];

    for (const id of ids) {
      try {
        if (typeof teach[id] !== 'function') throw new Error('这个人的梗本没接上');

        const r = teach[id]({ ...payload, ...extra });
        taught.push({ who: id, created: Boolean(r?.created), trigger: r?.entry?.trigger ?? payload.trigger });
      } catch (error) { errors.push({ who: id, error: String(error?.message ?? error).slice(0, 200) }); }
    }

    return { taught, ...(errors.length > 0 ? { teachErrors: errors } : {}) };
  }

  async function act(body) {
    const action = String(body.action ?? '');
    const ids = teachTargets(body.teach);

    if (body.teach !== undefined && body.teach !== false && ids.length === 0 && !(Array.isArray(body.teach) && body.teach.length === 0)) return [400, { ok: false, error: 'teach 要写 fish / sister / sanmei（或 both / all）' }];
    if (action === 'teach') {
      if (ids.length === 0) return [400, { ok: false, error: '要选教给谁（小鲸鱼 / 姐姐）' }];

      const id = String(body.id ?? '');

      if (!id) return [400, { ok: false, error: '缺 id' }];

      const q = new URLSearchParams({ id });

      if (body.book) q.set('book', String(body.book));

      const got = await upstream(`/api/library/entry?${q}`);

      if (got.down) return [503, DOWN];
      if (got.status === 401) return [502, unauthorized];
      if (!got.json?.entry) return [got.status || 404, got.json || { ok: false, error: '没有这一条' }];

      return [200, { ok: true, entry: got.json.entry, ...(await runTeach(ids, got.json.entry, recitePart(body))) }];
    }

    const forward = {};

    for (const k of ACTION_KEYS) if (body[k] !== undefined) forward[k] = body[k];

    forward.confirm = true;
    const r = await upstream('/api/library/action', { method: 'POST', body: forward, timeoutMs: 10_000 });

    if (r.down) return [503, DOWN];
    if (r.status === 401) return [502, unauthorized];

    const out = r.json && typeof r.json === 'object' ? r.json : { ok: false, error: `图书馆那边回了 ${r.status}` };

    if (r.status === 200 && out.ok !== false && ids.length > 0 && (action === 'add' || action === 'update') && out.entry) Object.assign(out, await runTeach(ids, out.entry, recitePart(body)));

    return [r.status || 502, out];
  }

  /** 梗百科教给她们：{ title, teach, meaning?, when?, cues?, texts?, preferred? }。梗百科只读，这里只往她们的梗本写。 */
  async function teachFromWiki(body) {
    const ids = teachTargets(body.teach);

    if (ids.length === 0) return [400, { ok: false, error: '要选教给谁（小鲸鱼 / 姐姐）' }];

    const title = String(body.title ?? '').trim();

    if (!title) return [400, { ok: false, error: '缺梗的名字（title）' }];

    const row = memeEntry(title, { file: wikiFile() });

    if (!row) return [404, { ok: false, error: `梗百科里没有「${title.slice(0, 40)}」` }];

    const payload = memePayloadOfWiki(row, { meaning: typeof body.meaning === 'string' ? body.meaning : '' });

    return [200, { ok: true, title: row.title, ...(await runTeach(ids, null, recitePart(body), payload)) }];
  }

  /** /api/memewiki/*：读梗百科（只读），教给她们（只写梗本）。 */
  async function handleWiki({ req, url, p, sendJson, readBody }) {
    if (p === '/api/memewiki/teach') {
      if (req.method !== 'POST') return sendJson({ ok: false, error: '只支持 POST' }, 405);

      const body = await readBody();

      if (body.confirm !== true) return sendJson({ ok: false, error: '这个操作会往她们的梗本里写东西，需要确认（confirm:true）' }, 400);

      const [code, out] = await teachFromWiki(body);

      return sendJson(out, code);
    }

    const route = WIKI_GET[p];

    if (!route) return sendJson({ ok: false, error: 'not found' }, 404);
    if (req.method !== 'GET') return sendJson({ ok: false, error: '只支持 GET' }, 405);

    const [code, out] = route(wikiFile(), (k) => String(url.searchParams.get(k) ?? '').slice(0, 300));

    return sendJson(out, code);
  }

  /** 桥接每个请求都问一遍；是图书馆的路径就接手并返回 true。 */
  async function handle({ req, url, sendJson, readBody }) {
    const p = url.pathname;

    if (!isLibraryPath(p)) return false;
    if (req.headers['x-agent-token'] !== undefined || req.headers['x-agent-call'] !== undefined) { sendJson({ ok: false, error: '这条路只有老大能走' }, 403);

 return true; }

    try {
      if (p.startsWith('/api/memewiki/')) { await handleWiki({ req, url, p, sendJson, readBody });

 return true; }

      if (p === '/api/library/status') {
        if (req.method !== 'GET') { sendJson({ ok: false, error: '只支持 GET' }, 405);

 return true; }

        sendJson(await status());

        return true;
      }

      if (GET_ROUTES.has(p)) {
        if (req.method !== 'GET') { sendJson({ ok: false, error: '只支持 GET' }, 405);

 return true; }

        const r = await upstream(`${p}${cleanQuery(url)}`);

        if (r.down) { sendJson(DOWN, 503);

 return true; }

        if (r.status === 401) { sendJson(unauthorized, 502);

 return true; }

        sendJson(r.json ?? { ok: false, error: `图书馆那边回了 ${r.status}` }, r.status || 502);

        return true;
      }

      if (p === '/api/library/action') {
        if (req.method !== 'POST') { sendJson({ ok: false, error: '只支持 POST' }, 405);

 return true; }

        const body = await readBody();

        if (body.confirm !== true) { sendJson({ ok: false, error: '这个操作会改图书馆（或往她们的梗本里写东西），需要确认（confirm:true）' }, 400);

 return true; }

        const [status2, out] = await act(body);
        sendJson(out, status2);

        return true;
      }

      sendJson({ ok: false, error: 'not found' }, 404);
    } catch (error) {
      sendJson({ ok: false, error: `暂时读不到：${String(error?.message ?? error).slice(0, 120)}` }, 500);
    }

    return true;
  }

  return { handle, status, act, teachFromWiki, giftDir };
}
