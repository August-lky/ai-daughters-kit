// 她们俩的网页（public/daughters.html）的后端路由。2026-10-29 老大：想在网页里看到她们此刻在干什么、身体和心情、
// 记忆和成长、在外面玩的、运行情况，还要能给她留话、叫醒、让她睡、开关激素影子、切思考强度。
//
// 这个模块不碰桥接的内部变量：桥接把「小鲸鱼这边能查什么、能做什么」用 fish 对象递进来（见 bridge.js startConsoleServer），
// 姐姐那边走她自己进程里的本地小服务（sister/live-server.mjs，127.0.0.1:3101），这里只做代理。测试里全部可以注入假的。
//
// 所有路径都要令牌（跟控制台同一个 consoleToken，头 x-console-token 或 ?token=）；没带或不对一律 403。
// 写操作（POST /api/daughters/action）还必须带 confirm:true（页面里点了「确定」才会带）。
//
// 路由：
//   GET  /daughters.html /brain.html /body.html /library.html（图书馆，后端在 src/library-console.js） /vendor/<文件> /body/<文件>.png   静态页面（vendor 只放 3d-force-graph 这类前端库；body 放人体总览页的剪影图）
//   GET  /api/daughters/meta | now | body | memory | outside | ops
//   GET  /api/daughters/summary?who=                       人体总览页的小窗口：心情、压力、心率、脑电波、精力、不适、长期负荷、醒着还是睡着、此刻在干什么，加每个器官点的颜色（2026-10-30）
//   GET  /api/daughters/<器官>?who=                        器官块（data.organs 里登记的：ear 耳朵、vitals 身体、nerves 神经、bonds 关系、sleep 睡眠和梦；以后的照样加一行）
//   GET  /api/daughters/ear-image?name=<文件名>.png         耳朵那张旋律图（只读 state/heard-music/ 里的 png，文件名不许带路径）
//   GET  /api/daughters/album?album=sisters|fish|sister     相册（2026-11-02，「家」页）：姐妹情深（共享/姐妹情深/）或两人各自的照片，每张带时间、地点、谁拍谁、画面文字；只读
//   GET  /api/daughters/album-image?album=&name=            相册里的一张图（只认这三个文件夹里的 jpg / png，文件名不许带路径）
//   POST /api/daughters/action                              { who, action: note|wake|sleep|hormones|effort, confirm:true, ... }
//   GET  /api/daughters/recycle?who=                        回收站（两人各一份；姐姐这边带图书馆书架的回收站）：删了什么、什么时候、怎么删的、还剩几天自动清（30 天，见 src/recycle-bin.js）
//   POST /api/daughters/recycle-restore                     { who, id, confirm:true } 还原一份；原位置已有同名内容不覆盖，报出来
//   POST /api/daughters/home-act                            { action: kitchen|heat|eat|wash|go|leave|note|watchlog|touch, …, confirm:true } 老爹在家（2026-11-03，家页）
//   GET  /api/daughters/chess | chess-game?id=             国际象棋（2026-11-05，chess.html）：正在下的整盘 + 历史列表；一盘的全部着法
//   POST /api/daughters/chess-act                           { action: start|move|resign|draw, kind?(chess|xiangqi), white?, black?, move?, game?, confirm:true } 老大自己走（跟她们同一套规则；中国象棋 kind:xiangqi）
//   GET  /api/live/fish | /api/live/sister                  SSE：此刻的思考、工具调用、刚发出的话（只在内存里，不落盘）
//   GET  /api/brain/graph | /api/brain/graph/node           只读代理到记忆服务 127.0.0.1:3210 的 /graph、/graph/node
//   GET  /brain3d/index.html /brain3d/<名>.js|css            3D 大脑页（2026-11-05，public/brain3d/）；/vendor/three/… 是它和 3D 家共用的 Three.js
//   GET  /home3d.html /home3d/<名>.js /home3d/standee/<名>.png   3D 的家（2026-11-05，public/home3d/；立牌是从 Q版三视图抠的透明底图）；数据还是 /api/daughters/home（多带一份原始天气 weather）
//   GET  /api/daughters/persona-image?who=fish|sister|sanmei&kind=sheet|q   3D 的家点她弹出的人设图（完整设定图 / Q 版三视图，只认这六张；12-16 加三妹）
//   GET  /organ.html?who=&organ=<器官>                   器官详情页（2026-11-11，人体页「完整页 →」点进来；数据还是各块的 /api/daughters/<块>）
//   GET  /meeting.html  /api/daughters/meeting?day=          开会（2026-11-06，妹妹的主会话「她自己」）：那天每次开会的纪要、想了什么、出处、核对结果；只读 共享/开会/妹妹.jsonl
//   GET  /brain3d/cortex/<文件>                              皮层网格（third_party/dafeiyu-3d-brain/cortex/，CC BY-SA 3.0，不进公开仓库；没有就 404 说请自行下载）
//
//   2026-12-15 三妹（who=sanmei，GPT 做的，程序在 sanmei/）：now / memory 读她自己存的文件（src/daughters-sanmei.js，只读、不带号码），
//   meta / ops 里多一份 sanmei（模型、思考强度、最近一小时想了几回）；身体、激素、器官、在外面玩这些她没有，回空结果 + 一句「三妹还没接身体」；
//   写操作（action、回收站还原）对她一律拒绝；/api/live/sanmei 回一条 offline 事件（她没有实时流）。
//   2026-12-16 白珑有身体了（sanmei/body-tick.mjs）：身体和心情、汇总、各器官、睡眠改成跟姐妹俩同一套读法（data.* 按 who 找 sanmei/state/），
//   结果过 sanmei.organ / sanmei.body 打码；她确实没有来源的块（抖音、余温、看病、舌头……）回一句具体原因（daughters-sanmei.js 的 SANMEI_WHY）。
//   衣柜读她 sanmei/home/脑子/作品/衣柜；相册多一本 album=sanmei。写操作照旧一律拒绝（她的程序没有接操作的口子）。
//
// 注意：这里的所有说明文字只给老大看。「控制台 / 实时思考 / 花费」这些字眼不许出现在发给她们的提示、工具说明里（测试有源码断言）。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { latestSummary } from './daily-honesty.js';
import { clip,  readJson, mtimeOf } from './daughters-data.js';
import { buildSummary } from './daughters-organs.js';
import { allGames, loadGame, gameView, chessAction } from './chess-game.js'; // 2026-11-05 国际象棋（chess.html）
import { readMeetings, meetingDays } from './meeting.js'; // 2026-11-06 开会（meeting.html）
import { createSanmeiView, SANMEI_NO_ACTION, SANMEI_WHY } from './daughters-sanmei.js'; // 2026-12-15 三妹（只读她自己的文件）
import { appendSanmeiNote, postSanmeiOp, waitSanmeiOp } from './sanmei-ops.js'; // 2026-12-16 白珑的留话、叫醒、让她睡

const STATIC_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.txt': 'text/plain; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.woff2': 'font/woff2'
};

/** 这些路径归「她们俩的网页」管：没令牌回 403（不是 401）。桥接的令牌闸门也用它。 */
export function isDaughtersPath(pathname) {
  const p = String(pathname || '');

  return p === '/daughters.html' || p === '/brain.html' || p === '/body.html' || p === '/library.html' || p === '/home.html' || p === '/soul.html' || p === '/chess.html' || p === '/meeting.html' || p === '/organ.html' || p.startsWith('/vendor/') || p.startsWith('/body/')
    || p.startsWith('/brain3d/') || p === '/home3d.html' || p.startsWith('/home3d/')
    || p.startsWith('/api/daughters/') || p.startsWith('/api/live/') || p.startsWith('/api/brain/');
}

/** 是不是页面（浏览器直接打开的），页面没令牌时给一张能输令牌的小页，而不是一串 JSON。 */
export const isDaughtersPage = (pathname) => pathname === '/daughters.html' || pathname === '/brain.html' || pathname === '/body.html' || pathname === '/library.html' || pathname === '/home.html' || pathname === '/soul.html' || pathname === '/chess.html' || pathname === '/meeting.html' || pathname === '/organ.html' || pathname === '/brain3d/' || pathname === '/brain3d/index.html' || pathname === '/home3d.html';

export const PEOPLE = Object.freeze([
  { who: 'fish', name: '小鲸鱼', emoji: '🐳' },
  { who: 'sister', name: '克劳德姐姐', emoji: '📖' }
]);
const WHO = new Set(['fish', 'sister']); // 有身体、能操作的两位；三妹（sanmei）单独处理，见下面 isSanmei
const isSanmei = (who) => who === 'sanmei'; // 2026-12-15
const SANMEI_ACTS = new Set(['note', 'wake', 'sleep', 'hormones', 'effort']); // 2026-12-16 白珑能从控制台做的（src/sanmei-ops.js；激素、思考强度改她的 config.json，重启她才生效）
// 白珑的思考强度是 Codex 的 model_reasoning_effort（sanmei/config.json 的 effort）；最低 medium（11-09 老大），Codex 没有 max 这档
export const SANMEI_EFFORTS = Object.freeze(['medium', 'high', 'xhigh']);
const ACTIONS = new Set(['note', 'wake', 'sleep', 'hormones', 'effort']);
const EFFORTS = new Set(['medium', 'high', 'xhigh', 'max']); // 2026-11-09 老大：最低 medium，没有 low 这档了

/** 打到本机某个端口的一次 HTTP 请求（只回环）。返回 { status, buf, headers } 或 null（连不上 / 超时）。 */
export function localRequest({ port, pathname, method = 'GET', headers = {}, body = null, timeoutMs = 1500 }) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };

    try {
      const payload = body === null ? null : Buffer.from(JSON.stringify(body));
      const req = http.request({
        host: '127.0.0.1', port, path: pathname, method, timeout: timeoutMs,
        headers: { ...headers, ...(payload ? { 'content-type': 'application/json', 'content-length': payload.length } : {}) }
      }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => done({ status: res.statusCode, buf: Buffer.concat(chunks), headers: res.headers }));
        res.on('error', () => done(null));
      });
      req.on('timeout', () => { req.destroy(); done(null); });
      req.on('error', () => done(null));

      if (payload) req.write(payload);

      req.end();
    } catch { done(null); }
  });
}

const parseJson = (r) => { try { return JSON.parse(r.buf.toString('utf8')); } catch { return null; } };

/**
 * @param {object} deps
 * @param {object} deps.data createDaughtersData(...) 的结果
 * @param {object} deps.live 小鲸鱼的实时缓冲（createLiveBuffer）
 * @param {string} deps.publicDir public/ 的路径
 * @param {(req, url) => boolean} deps.isAuthed 令牌对不对
 * @param {object} deps.fish 小鲸鱼这边：{ now(), online(), context(), hormonesEnabled(), effort(), act(action, body) }
 * @param {object} [deps.sister] { port, token: () => string, stateDir, configFile }
 * @param {number} [deps.memoryPort]
 * @param {object} [deps.recycle] createRecycleBin(...) 的结果：{ list(who), restore({ who, id }) }（没有就回收站两个接口回 503）
 * @param {() => number} [deps.now]
 * @param {string} [deps.sanmeiDir] 三妹的程序目录（默认 <项目>/sanmei）
 * @param {() => Promise<boolean|null>} [deps.sanmeiProcCheck] 查三妹进程在不在（测试可注入；默认 PowerShell 查 node 进程命令行）
 */
export function createDaughtersConsole({ data, live, publicDir, isAuthed, fish, sister = {}, memoryPort = 3210, recycle = null, chessDir = '', honestyDir = publicDir ? path.join(publicDir, '..', 'workspace', '妈妈', '每日核对') : '', meetingRoot = publicDir ? path.join(publicDir, '..') : '', sanmeiDir = publicDir ? path.resolve(publicDir, '..', 'sanmei') : '', sanmeiProcCheck, now = () => Date.now() } = {}) {
  // 2026-12-15 三妹那一栏：只读 sanmei/ 下她自己的文件
  const sanmei = createSanmeiView({ dir: sanmeiDir, now, ...(sanmeiProcCheck === undefined ? {} : { procCheck: sanmeiProcCheck }) });
  // 姐姐本地小服务的端口：sister/config.json 的 liveServer.port，没配就 3101
  const chessRoot = chessDir || path.resolve(publicDir || '.', '..'); // 棋局在 <项目>/共享/棋局/
  const sisterPortNow = () => (typeof sister.port === 'function' ? Number(sister.port()) : Number(sister.port)) || Number(readJson(sister.configFile || '')?.liveServer?.port) || 3101;
  const sisterHeaders = () => { const t = typeof sister.token === 'function' ? sister.token() : '';

 return t ? { 'x-console-token': t } : {}; };

  const sisterCall = (pathname, opts = {}) => localRequest({ port: sisterPortNow(), pathname, headers: sisterHeaders(), ...opts });

  // ── 姐姐：进程里的实时状态（连得上就用它），连不上就读她存的文件 ───────────
  async function sisterNow() {
    const r = await sisterCall('/now', { timeoutMs: 1200 });
    const j = r && r.status === 200 ? parseJson(r) : null;

    if (j && j.ok) return { ...j, live: true };

    const file = sister.stateDir ? path.join(sister.stateDir, 'sister-state.json') : '';
    const st = file ? readJson(file) : null;
    const t = now();

    if (!st) return { ok: false, live: false, reason: '暂时读不到：姐姐的进程没有回应，也没找到她存的状态' };

    const sleeping = Boolean(st.sleep) && Number(st.sleep.until) > t;

    return {
      ok: true, live: false, source: '她存的状态文件（她的进程没有回应）', at: mtimeOf(file),
      awake: !sleeping, busy: false,
      sleep: sleeping ? { since: st.sleep.since, until: st.sleep.until } : null,
      nextHeartbeatAt: Number(st.nextHeartbeatAt) || 0,
      current: null, queued: { note: clip(st.momNote, 200), held: st.heldLines || null }
    };
  }

  function sisterConfig() {
    return sister.configFile ? (readJson(sister.configFile) || {}) : {};
  }

  // ── 各块 ──────────────────────────────────────────────────────────────────
  async function meta() {
    const sc = sisterConfig();
    const sn = await sisterNow();

    return {
      ok: true,
      now: now(), skewMs: data.skew(), bjDay: data.bjDay(now()),
      people: PEOPLE,
      links: { brain: '/brain.html', brain3d: '/brain3d/index.html', body: '/body.html', library: '/library.html', home: '/home.html', home3d: '/home3d.html', soul: '/soul.html', chess: '/chess.html', meeting: '/meeting.html', all: '/daughters.html', old: '/' },
      hormones: { fish: Boolean(fish.hormonesEnabled?.()), sister: sn.hormonesEnabled ?? (sc.hormones?.enabled !== false), sanmei: sanmei.meta().hormonesEnabled ?? null },
      effort: {
        fish: fish.effort?.() ?? null,
        sister: { effort: sn.effort ?? sc.effort ?? 'medium', replyEffort: sn.replyEffort ?? sc.replyEffort ?? 'medium', options: [...EFFORTS] },
        sanmei: sanmeiEffortMeta() // 2026-12-16 白珑：config 里的 effort，改了重启她才生效
      },
      sisterLive: Boolean(sn.live),
      sanmei: sanmei.meta(), // 2026-12-15 三妹：模型、思考强度、最近一小时想了几回（只读）
      organs: Object.entries(data.organs || {}).map(([key, o]) => ({ key, title: o.title }))
    };
  }

  async function nowOf(who) {
    if (isSanmei(who)) return sanmei.now(); // 2026-12-15

    if (who === 'fish') {
      const base = fish.now?.() || {};

      return { ok: true, who, live: true, at: now(), ...base, liveStats: live?.stats?.() };
    }

    const sn = await sisterNow();

    return { who, at: now(), ...sn };
  }

  async function bodyOf(who) {
    if (isSanmei(who)) return sanmei.body({ ok: true, who, at: now(), mood: data.mood(who), hormones: data.hormones(who, { enabled: null }) }); // 2026-12-16 白珑有身体了：激素读她的，心情她不记分数（换具体原因）

    const enabled = who === 'fish' ? Boolean(fish.hormonesEnabled?.()) : (await sisterNow()).hormonesEnabled ?? null;

    return { ok: true, who, at: now(), mood: data.mood(who), hormones: data.hormones(who, { enabled }) };
  }

  /** 人体总览页的小窗口：只用现成的读法拼起来（此刻、心情、激素、身体、神经、关系、耳朵），哪块读不到那一项就是「还没有数据」，不抛错。 */
  async function summaryOf(who) {
    if (isSanmei(who)) { const r = sanmei.mask(await summaryCore(who)); // 2026-12-16 白珑有身体了，汇总照样拼（读不到的那项就是「还没有数据」）

      if (r.mood && r.mood.ok === false) r.mood = { ...r.mood, reason: SANMEI_WHY.mood };

      return r; }

    return summaryCore(who);
  }

  async function summaryCore(who) {

    const safe = async (fn) => { try { return await fn(); } catch (error) { return { ok: false, reason: `暂时读不到：${clip(error?.message ?? error, 80)}` }; } };

    const [nowR, moodR, hormR, vitals, nerves, bonds, ear, core, tongue, voice, eyes, larynx, nose, hippocampus] = await Promise.all([
      safe(() => nowOf(who)),
      safe(() => data.mood(who)),
      safe(async () => data.hormones(who, { enabled: who === 'fish' ? Boolean(fish.hormonesEnabled?.()) : null })),
      safe(async () => data.organs.vitals.read(who)),
      safe(async () => data.organs.nerves.read(who)),
      safe(async () => data.organs.bonds.read(who)),
      safe(async () => data.organs.ear.read(who, { limit: 1 })),
      safe(async () => (data.organs.core ? data.organs.core.read(who) : { ok: false, reason: '还没有数据' })), // 2026-11-05 身体核心、舌头、听语音也算进汇总
      safe(async () => (data.organs.tongue ? data.organs.tongue.read(who) : { ok: false, reason: '还没有数据' })),
      safe(async () => (data.organs.voice ? data.organs.voice.read(who) : { ok: false, reason: '还没有数据' })),
      safe(async () => (data.organs.eyes ? data.organs.eyes.read(who) : { ok: false, reason: '还没有数据' })), // 2026-11-05 眼睛、声带器官
      safe(async () => (data.organs.larynx ? data.organs.larynx.read(who) : { ok: false, reason: '还没有数据' })),
      safe(async () => (data.organs.nose ? data.organs.nose.read(who) : { ok: false, reason: '还没有数据' })),
      safe(async () => (data.organs.hippocampus ? data.organs.hippocampus.read(who) : { ok: false, reason: '还没有数据' })) // 2026-11-06 海马体
    ]);

    return buildSummary({ who, at: now(), now: nowR, mood: moodR, hormones: hormR, vitals, nerves, bonds, ear, core, tongue, voice, eyes, larynx, nose, hippocampus });
  }

  async function ops() {
    const [mem, dy, sn] = await Promise.all([data.pingMemory(), data.pingDouyin(), sisterNow()]);
    const f = fish.online?.() || {};
    const sm = sanmei.ops();

    return {
      ok: true, at: now(),
      online: {
        qq: f.qq ? { ok: Boolean(f.qq.connected) && f.qq.accountOnline !== false && !f.qq.degraded, detail: f.qq } : { ok: false, reason: '暂时读不到' },
        dsh: { ok: Boolean(f.dshReady), mode: f.mode || '', paused: Boolean(f.paused) },
        memory: mem,
        douyin: dy,
        sister: { ok: Boolean(sn.live), reason: sn.live ? '' : '姐姐的进程没有回应' },
        sanmei: sm.ok ? sm.online : { ok: null, reason: sm.reason } // 2026-12-15 三妹
      },
      context: { fish: fish.context?.() || [], sister: sn.context || null },
      errors: { fish: data.errors('fish'), sister: data.errors('sister'), sanmei: sanmei.errors() },
      mailbox: data.mailbox(),
      cost: { fish: data.cost('fish'), sister: data.cost('sister'), sanmei: { ok: false, reason: '三妹用本机 Codex，这里不记花费' } },
      sanmei: sm, // 2026-12-15 三妹：模型、思考强度、最近一小时想了几回、在不在线
      honesty: honestyDir ? latestSummary(honestyDir) : null // 2026-11-05 每日核对（scripts/daily-honesty-check.mjs 写的最新一份摘要，只读）
    };
  }

  /** 白珑那一栏的各块（只读）；不归这里的（meta、ops……）回 null，交给下面照常走。 */
  async function sanmeiBlock(key) {
    try {
      if (key === 'now') return sanmei.now();
      if (key === 'memory') return sanmei.memory();
      if (key === 'body') return await bodyOf('sanmei');
      if (key === 'summary') return await summaryOf('sanmei');
      if (key === 'outside') return sanmei.outside(data.outside ? data.outside('sanmei') : null); // 12-16 读她自己的随便逛、B 站
      if (key === 'beliefs') return sanmei.organ('beliefs', data.beliefs ? await data.beliefs('sanmei') : null); // 12-16 她的经历库夜里整理接上了
      if (key === 'wardrobe') return data.wardrobe ? sanmei.mask(data.wardrobe.list('sanmei')) : { ok: false, reason: '衣柜还没接上' };
      if (/^[a-z][a-z0-9-]{0,20}$/.test(key) && Object.hasOwn(data.organs || {}, key)) return sanmei.organ(key, await data.organs[key].read('sanmei'));
    } catch (error) { return { ok: false, who: 'sanmei', reason: `暂时读不到：${clip(error?.message ?? error, 120)}` }; }

    return null;
  }

  // ── 操作 ──────────────────────────────────────────────────────────────────
  function cleanAction(body) {
    const a = { action: String(body.action || '') };

    if (body.key !== undefined) a.key = String(body.key).slice(0, 60);
    if (body.text !== undefined) a.text = String(body.text).replaceAll('\u0000', '').trim().slice(0, 500);
    if (body.hours !== undefined) a.hours = Math.min(14, Math.max(0.5, Number(body.hours) || 0));
    if (body.enabled !== undefined) a.enabled = body.enabled === true;
    if (body.effort !== undefined) a.effort = String(body.effort);
    if (body.replyEffort !== undefined) a.replyEffort = String(body.replyEffort);

    return a;
  }

  // 2026-12-16 白珑的 config.json（激素开关、思考强度）。她的程序起的时候读一次，所以改了要重启她。
  const sanmeiConfigFile = () => (sanmeiDir ? path.join(sanmeiDir, 'config.json') : '');
  function sanmeiEffortMeta() {
    const c = readJson(sanmeiConfigFile()) || {};

    return { effort: typeof c.effort === 'string' ? clip(c.effort, 20) : null, options: [...SANMEI_EFFORTS], restartNeeded: true };
  }

  /** 改她 config.json 里的一项（读出来整份改一处再写回，先写临时文件再换名，别的字段原样留着）。 */
  function setSanmeiConfig(action, body, a) {
    if (action === 'hormones' && body.enabled !== true && body.enabled !== false) return [400, { ok: false, error: 'enabled 要是 true 或 false' }];
    if (action === 'effort' && !SANMEI_EFFORTS.includes(a.effort)) return [400, { ok: false, error: `白珑的思考强度要是 ${SANMEI_EFFORTS.join(' / ')} 之一（Codex 的 reasoning effort）` }];

    const file = sanmeiConfigFile();
    const c = readJson(file);

    if (!c || typeof c !== 'object') return [500, { ok: false, error: '读不到白珑的 config.json，这次没有改' }];

    let what;

    if (action === 'hormones') {
      c.hormones = { ...(c.hormones && typeof c.hormones === 'object' ? c.hormones : {}), enabled: body.enabled };
      what = `激素${body.enabled ? '打开' : '关掉'}了`;
    } else {
      c.effort = a.effort;
      what = `思考强度改成 ${a.effort} 了`;
    }

    try {
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(c, null, 2)}\n`);
      fs.renameSync(tmp, file);
    } catch (error) { return [500, { ok: false, error: `没写进去：${clip(error?.message ?? error, 120)}` }]; }

    return [200, { ok: true, restartNeeded: true, message: `${what}（写进了 sanmei/config.json）。她的程序起的时候才读，要重启她才生效。` }];
  }

  /**
   * 2026-12-16 白珑的写操作：她的程序（sanmei/sanmei.mjs）没有本地服务，走文件（src/sanmei-ops.js）——
   * 留话直接写进她的 留言.jsonl（下一回合看到）；叫醒、让她睡写一行指令，她的程序五秒看一次、做完写回结果，这里最多等 12 秒。
   */
  async function actSanmei(body) {
    const action = String(body.action || '');

    if (!SANMEI_ACTS.has(action)) return [400, { ok: false, error: SANMEI_NO_ACTION }];
    if (!sanmeiDir) return [500, { ok: false, error: '不知道白珑的程序在哪（sanmeiDir 没给）' }];

    const a = cleanAction(body);
    const stateDir = path.join(sanmeiDir, 'state');

    if (action === 'hormones' || action === 'effort') return setSanmeiConfig(action, body, a);

    if (action === 'note') {
      if (!a.text) return [400, { ok: false, error: '留话不能是空的' }];

      try { appendSanmeiNote(stateDir, { from: '老大', text: a.text, now: now() }); } catch (error) { return [500, { ok: false, error: `留话没写进去：${clip(error?.message ?? error, 120)}` }]; }

      return [200, { ok: true, message: '留话放进她的留言了，她下一回合看得到（睡着的话醒来看）' }];
    }

    if (action === 'sleep' && !(a.hours > 0)) return [400, { ok: false, error: '要睡几个小时（0.5 到 14）' }];

    const { id } = postSanmeiOp(stateDir, { action, hours: a.hours, now: now() });
    const r = await waitSanmeiOp(stateDir, id);

    if (!r) return [502, { ok: false, error: '白珑的程序没有回应（可能没开，或正在重启）；十分钟内她起来了还会照做' }];

    return [r.ok ? 200 : 400, { ok: r.ok, message: r.message, ...(r.ok ? {} : { error: r.message }) }];
  }

  async function act(body) {
    const who = String(body.who || '');

    if (isSanmei(who)) return actSanmei(body); // 2026-12-16 白珑：留话、叫醒、让她睡、激素开关、思考强度（后两样改 config，重启她才生效）
    if (!WHO.has(who)) return [400, { ok: false, error: 'who 要是 fish 或 sister' }];

    const action = String(body.action || '');

    if (!ACTIONS.has(action)) return [400, { ok: false, error: `不认识的操作「${action}」` }];

    const a = cleanAction(body);

    if (action === 'note' && !a.text) return [400, { ok: false, error: '留话不能是空的' }];
    if (action === 'sleep' && !(a.hours > 0)) return [400, { ok: false, error: '要睡几个小时（0.5 到 14）' }];
    if (action === 'hormones' && body.enabled !== true && body.enabled !== false) return [400, { ok: false, error: 'enabled 要是 true 或 false' }];
    if (action === 'effort') {
      for (const k of ['effort', 'replyEffort']) if (a[k] !== undefined && !EFFORTS.has(a[k])) return [400, { ok: false, error: `${k} 要是 ${[...EFFORTS].join(' / ')} 之一` }];

      if (a.effort === undefined && a.replyEffort === undefined) return [400, { ok: false, error: '要给 effort（或姐姐的 replyEffort）' }];
    }

    if (who === 'fish') {
      try {
        const r = await fish.act(action, a);

        return [r?.ok === false ? (r.status || 400) : 200, r];
      } catch (error) { return [500, { ok: false, error: clip(error?.message ?? error, 200) }]; }
    }

    const r = await sisterCall('/action', { method: 'POST', body: a, timeoutMs: 8000 });

    if (!r) return [502, { ok: false, error: '姐姐的进程没有回应（可能没开，或正在重启），这次没有生效' }];

    return [r.status === 200 ? 200 : (r.status || 502), parseJson(r) || { ok: false, error: `姐姐那边回了 ${r.status}` }];
  }

  // ── 流和代理 ──────────────────────────────────────────────────────────────
  function proxySisterStream(req, res, headers) {
    const out = http.request({ host: '127.0.0.1', port: sisterPortNow(), path: '/live', method: 'GET', headers: { ...sisterHeaders(), accept: 'text/event-stream' } }, (up) => {
      if (up.statusCode !== 200) { offline(`姐姐那边回了 ${up.statusCode}`); up.resume();

 return; }

      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store, no-transform', Connection: 'keep-alive', 'X-Accel-Buffering': 'no', 'X-Content-Type-Options': 'nosniff' });
      up.pipe(res);
      up.on('end', () => { try { res.end(); } catch { /* 页面已经走了 */ } });
    });
    let answered = false;
    function offline(why) {
      if (answered) return;

      answered = true;

      // 200 + 一条 offline 事件，不回错误码：EventSource 收到错误码会直接放弃，不再自动重连
      try {
        res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
        res.write(`retry: 8000\n\nevent: offline\ndata: ${JSON.stringify({ reason: `姐姐的进程没有回应（${why}），稍后自动重试` })}\n\n`);
        res.end();
      } catch { /* 断了 */ }
    }

    out.on('error', (e) => offline(e?.code || '连不上'));
    out.setTimeout(3000, () => { out.destroy(); offline('超时'); });
    req.on('close', () => out.destroy());
    out.end();
  }

  const BRAINS = new Set(['whale', 'sister', 'sanmei']); // 2026-12-16 白珑的大脑页（只读；记忆服务还没认她时回服务自己的话）
  async function brainProxy(url, sendJson, res, node) {
    const brain = String(url.searchParams.get('brain') || '');

    if (!BRAINS.has(brain)) { sendJson({ ok: false, error: 'brain 要是 whale、sister 或 sanmei' }, 400);

 return; }

    const qs = new URLSearchParams({ brain });

    if (node) {
      const id = String(url.searchParams.get('id') || '');

      if (!id || id.length > 300) { sendJson({ ok: false, error: '缺 id' }, 400);

 return; }

      qs.set('id', id);
    } else {
      for (const k of ['limit', 'recent', 'edgeK']) {
        const v = url.searchParams.get(k);

        if (v !== null && /^\d{1,6}(\.\d{1,3})?$/.test(v)) qs.set(k, v);
      }

      if (url.searchParams.get('recentOnly') === '1') qs.set('recentOnly', '1');
      if (url.searchParams.get('compact') === '1') qs.set('compact', '1');
    }

    const r = await localRequest({ port: memoryPort, pathname: `${node ? '/graph/node' : '/graph'}?${qs}`, timeoutMs: 90_000 }); // 2026-11-10：原来 20 秒，记忆多了重算要 17～30 秒，页面就报「没有回应」

    if (!r) { sendJson({ ok: false, error: `记忆服务（127.0.0.1:${memoryPort}）没有回应：它可能还没开，或正在重建索引。过一会儿刷新再看。` }, 502);

 return; }

    if (r.status === 404 && parseJson(r)?.error === 'not found') { sendJson({ ok: false, error: '记忆服务还是旧版本，没有大脑图谱的接口；重启一下记忆服务才有。' }, 502);

 return; }

    res.writeHead(r.status, { 'content-type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff' });
    res.end(r.buf);
  }

  /** 耳朵的旋律图：只认 state/heard-music/ 里的 png（路径检查在 data.earImagePath）。 */
  function serveEarImage(url, res, sendJson, headers) {
    const file = data.earImagePath?.(url.searchParams.get('name'));
    let st;

    try { st = file ? fs.statSync(file) : null; } catch { st = null; }

    if (!file || !st || !st.isFile()) { sendJson({ ok: false, error: '图已清理或不存在' }, 404);

 return; }

    res.writeHead(200, { ...headers, 'content-type': 'image/png', 'content-length': st.size });
    fs.createReadStream(file).on('error', () => { try { res.destroy(); } catch { /* 读到一半没了 */ } }).pipe(res);
  }

  /** 相册里的一张图：只认 photo-album 的 imagePath（三个相册文件夹里的 jpg / png，不许带路径）。 */
  function serveAlbumImage(url, res, sendJson, headers) {
    const file = data.album?.imagePath(String(url.searchParams.get('album') || ''), url.searchParams.get('name'));
    let st;

    try { st = file ? fs.statSync(file) : null; } catch { st = null; }

    if (!file || !st || !st.isFile()) { sendJson({ ok: false, error: '照片不存在' }, 404);

 return; }

    res.writeHead(200, { ...headers, 'content-type': /\.png$/i.test(file) ? 'image/png' : 'image/jpeg', 'content-length': st.size });
    fs.createReadStream(file).on('error', () => { try { res.destroy(); } catch { /* 读到一半没了 */ } }).pipe(res);
  }

  /** 衣柜里的一张图（2026-11-05）：只认她衣柜文件夹里登记过的那几张，文件名不许带路径。 */
  function serveWardrobeImage(url, res, sendJson, headers) {
    const who = String(url.searchParams.get('who') || '');
    const file = WHO.has(who) || isSanmei(who) ? data.wardrobe?.imagePath(who, url.searchParams.get('name')) : ''; // 2026-12-16 白珑的衣柜也认
    let st;

    try { st = file ? fs.statSync(file) : null; } catch { st = null; }

    if (!file || !st || !st.isFile()) { sendJson({ ok: false, error: '图不存在' }, 404);

 return; }

    const type = { '.png': 'image/png', '.webp': 'image/webp', '.gif': 'image/gif' }[path.extname(file).toLowerCase()] || 'image/jpeg';
    res.writeHead(200, { ...headers, 'content-type': type, 'content-length': st.size });
    fs.createReadStream(file).on('error', () => { try { res.destroy(); } catch { /* 读到一半没了 */ } }).pipe(res);
  }

  /** 3D 的家点她弹出的人设图：只认这几张固定的（完整设定图、Q 版三视图），别的一律不给。 */
  const PERSONA_FILES = Object.freeze({
    fish: { sheet: ['家', '小鲸鱼', '形象图', 'sheet.png'], q: ['家', '小鲸鱼', '形象图', 'Q版三视图.png'] },
    sister: { sheet: ['sister', 'home', '人设', '设定图全图.jpg'], q: ['sister', 'home', '人设', 'Q版三视图.png'] },
    sanmei: { sheet: ['sanmei', 'assets', 'small-three-view.jpg'], q: ['sanmei', 'assets', 'small-chibi.jpg'] } // 2026-12-16 三妹白珑：三视图、Q 版图（她还没有 Q 版三视图）
  });
  function servePersonaImage(url, res, sendJson, headers) {
    const who = String(url.searchParams.get('who') || ''), kind = String(url.searchParams.get('kind') || 'sheet');
    const rel = Object.hasOwn(PERSONA_FILES, who) && Object.hasOwn(PERSONA_FILES[who], kind) ? PERSONA_FILES[who][kind] : null;
    const file = rel && publicDir ? path.resolve(publicDir, '..', ...rel) : '';
    let st;

    try { st = file ? fs.statSync(file) : null; } catch { st = null; }

    if (!file || !st || !st.isFile()) { sendJson({ ok: false, error: '图不存在' }, 404);

 return; }

    res.writeHead(200, { ...headers, 'content-type': file.endsWith('.png') ? 'image/png' : 'image/jpeg', 'content-length': st.size });
    fs.createReadStream(file).on('error', () => { try { res.destroy(); } catch { /* 读到一半没了 */ } }).pipe(res);
  }

  /** 家的快照多带一份原始天气（共享/家/天气.json：天气代码、雨、云量、风级），3D 的家拿它画雾、雨、浪。读不到就不带。 */
  function withWeather(snap) {
    if (!snap || typeof snap !== 'object' || snap.weather || !publicDir) return snap;

    const w = readJson(path.resolve(publicDir, '..', '共享', '家', '天气.json'));

    return w ? { ...snap, weather: w } : snap;
  }

  /** 皮层网格（3D 大脑页）：third_party/dafeiyu-3d-brain/cortex/ 里的这几个文件，别的名字一律不给。 */
  const CORTEX_FILES = /^(lh|rh)(\.hologram|\.fibers)?\.bin$|^(hologram-)?metadata\.json$|^LICENSE-ATTRIBUTION\.md$/;
  function serveCortex(name, res, sendJson, headers) {
    const file = CORTEX_FILES.test(name) ? path.resolve(publicDir || '.', '..', 'third_party', 'dafeiyu-3d-brain', 'cortex', name) : '';
    let st;

    try { st = file ? fs.statSync(file) : null; } catch { st = null; }

    if (!file || !st || !st.isFile()) { sendJson({ ok: false, error: '皮层网格不在本机：请自行下载 memory-brain 仓库 dsh/dafeiyu-3d-brain/cortex/（CC BY-SA 3.0），放到 third_party/dafeiyu-3d-brain/cortex/' }, 404);

 return; }

    const type = name.endsWith('.bin') ? 'application/octet-stream' : STATIC_TYPES[path.extname(name)] || 'text/plain; charset=utf-8';
    // 15MB 的网格不常变：浏览器缓存一天（只在本机用）
    res.writeHead(200, { ...headers, 'content-type': type, 'content-length': st.size, 'Cache-Control': 'private, max-age=86400' });
    fs.createReadStream(file).on('error', () => { try { res.destroy(); } catch { /* 读到一半没了 */ } }).pipe(res);
  }

  function serveStatic(res, rel, headers) {
    const root = path.resolve(publicDir);
    const file = path.resolve(root, rel);

    if (!file.startsWith(root + path.sep)) return false;

    let st;

    try { st = fs.statSync(file); } catch { return false; }

    if (!st.isFile()) return false;

    const type = STATIC_TYPES[path.extname(file).toLowerCase()] || 'text/plain; charset=utf-8';
    res.writeHead(200, { ...headers, 'content-type': type, 'content-length': st.size });
    fs.createReadStream(file).on('error', () => { try { res.destroy(); } catch { /* 读到一半没了 */ } }).pipe(res);

    return true;
  }

  /**
   * 桥接每个请求都先问一遍；是这里的路径就接手并返回 true。
   * @param {{ req, res, url, sendJson: (obj, status?) => void, readBody: () => Promise<object>, headers?: object }} c
   */
  async function handle({ req, res, url, sendJson, readBody, headers = {} }) {
    const p = url.pathname;

    if (!isDaughtersPath(p)) return false;
    if (!isAuthed(req, url)) { sendJson({ ok: false, error: '未授权：需要令牌' }, 403);

 return true; }

    const {method} = req;

    // 2026-11-05 3D 大脑：皮层网格从 third_party/ 取（不放 public/，公开仓库不带），只认这几个文件名
    if (p.startsWith('/brain3d/cortex/')) {
      if (method !== 'GET') { sendJson({ ok: false, error: '只支持 GET' }, 405);

 return true; }

      serveCortex(p.slice('/brain3d/cortex/'.length), res, sendJson, headers);

      return true;
    }

    if (isDaughtersPage(p) || p.startsWith('/vendor/') || p.startsWith('/body/') || p.startsWith('/brain3d/') || p.startsWith('/home3d/')) {
      if (method !== 'GET') { sendJson({ ok: false, error: '只支持 GET' }, 405);

 return true; }

      let rel = p === '/brain3d/' ? 'brain3d/index.html' : p.slice(1);

      // vendor：一层文件名；或 Three.js 那一份（vendor/three/ 下一层，或 addons/<类>/ 下一层）
      if (p.startsWith('/vendor/') && !/^vendor\/(three\/(addons\/[a-z]{1,20}\/)?)?[\w.-]{1,80}$/.test(rel)) rel = '';
      // 3D 大脑页：public/brain3d/ 下一层的 html / js / css
      if (p.startsWith('/brain3d/') && !/^brain3d\/[a-z0-9-]{1,40}\.(html|js|css)$/.test(rel)) rel = '';
      // 2026-11-05 3D 的家：页面是 /home3d.html，模块在 public/home3d/ 下一层的 js（lineup.html 是 Q 版样图页）；立牌图在 home3d/standee/ 下一层的 png
      if (p.startsWith('/home3d/') && !/^home3d\/([a-z0-9-]{1,40}\.(html|js)|standee\/[a-z0-9-]{1,40}\.png)$/.test(rel)) rel = '';
      // 2026-10-30 人体总览页：/body/ 下只放剪影 png（别的后缀、子目录、点开头的一律不给）
      if (p.startsWith('/body/') && !/^body\/[\w-][\w.-]{0,78}\.png$/.test(rel)) rel = '';

      // 2026-10-30 耳朵：旋律图要带令牌头去取，再用 blob 地址显示，所以这一页的内容安全策略多放行 img-src 'self' blob:（只放图片，脚本照旧）
      // 人体总览页（body.html）同理：剪影图也是带令牌头取来的，用 blob 地址当「形状」
      // 2026-11-02 家页（home.html）的相册也一样：照片带令牌头取来，用 blob 地址显示
      // 3D 的家（home3d.html）：点她弹出的人设图也是带令牌头取来、用 blob 地址显示
      const pageHeaders = (rel === 'daughters.html' || rel === 'organ.html' || rel === 'body.html' || rel === 'home.html' || rel === 'home3d.html') && headers['Content-Security-Policy'] && !/img-src/.test(headers['Content-Security-Policy'])
        ? { ...headers, 'Content-Security-Policy': `${headers['Content-Security-Policy']}; img-src 'self' blob:` } : headers;

      if (rel.includes('..') || !rel || !serveStatic(res, rel, pageHeaders)) sendJson({ ok: false, error: `没有这个文件：${clip(p, 80)}` }, 404);

      return true;
    }

    if (p === '/api/live/fish' && method === 'GET') { live.serve(req, res);

 return true; }

    if (p === '/api/live/sister' && method === 'GET') { proxySisterStream(req, res, headers);

 return true; }

    // 2026-12-15 三妹没有实时流：回一条 offline 事件（200，不回错误码，免得 EventSource 一直报错），retry 拉长到一分钟
    if (p === '/api/live/sanmei' && method === 'GET') {
      res.writeHead(200, { 'content-type': 'text/event-stream; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', ...headers });
      res.end(`retry: 60000\n\nevent: offline\ndata: ${JSON.stringify({ reason: SANMEI_WHY.live })}\n\n`);

      return true;
    }

    if ((p === '/api/brain/graph' || p === '/api/brain/graph/node') && method === 'GET') { await brainProxy(url, sendJson, res, p.endsWith('/node'));

 return true; }

    if (p === '/api/daughters/action') {
      if (method !== 'POST') { sendJson({ ok: false, error: '只支持 POST' }, 405);

 return true; }

      const body = await readBody();

      if (body.confirm !== true) { sendJson({ ok: false, error: '这个操作会改变她的状态，需要确认（confirm:true）' }, 400);

 return true; }

      const [status, out] = await act(body);
      sendJson(out, status);

      return true;
    }

    // 2026-11-03 老大在家（家页）：热一热、吃掉喝掉、洗碗、掖被子……令牌（上面已验）+ confirm:true（页面上点了才带）
    if (p === '/api/daughters/home-act') {
      if (method !== 'POST') { sendJson({ ok: false, error: '只支持 POST' }, 405);

 return true; }

      const body = await readBody();

      if (body.confirm !== true) { sendJson({ ok: false, error: '需要确认（confirm:true）' }, 400);

 return true; }

      if (!fish.homeAct) { sendJson({ ok: false, error: '家还没接上' }, 503);

 return true; }

      const str = (v) => String(v ?? '').slice(0, 400);
      const kitchen = body.kitchen && typeof body.kitchen === 'object' && !Array.isArray(body.kitchen) ? body.kitchen : undefined;
      sendJson(await fish.homeAct({ action: str(body.action), what: str(body.what), to: str(body.to), kind: str(body.kind), room: str(body.room), text: str(body.text), why: str(body.why), kitchen, activity: body.activity && typeof body.activity === 'object' && !Array.isArray(body.activity) ? body.activity : undefined, bathroom: body.bathroom && typeof body.bathroom === 'object' && !Array.isArray(body.bathroom) ? body.bathroom : undefined })); // 2026-11-12 洗漱补货 / 3D「放进这儿」原来 bathroom 没递过去

      return true;
    }

    // 2026-11-05 国际象棋：老大在 chess.html 上开局、走子、认输、提和（令牌上面已验 + confirm:true），走的是跟她们同一个 chessAction
    if (p === '/api/daughters/chess-act') {
      if (method !== 'POST') { sendJson({ ok: false, error: '只支持 POST' }, 405);

 return true; }

      const body = await readBody();

      if (body.confirm !== true) { sendJson({ ok: false, error: '需要确认（confirm:true）' }, 400);

 return true; }

      const action = String(body.action || '');

      if (!['start', 'move', 'resign', 'draw'].includes(action)) { sendJson({ ok: false, error: 'action 只认 start / move / resign / draw' }, 400);

 return true; }

      const str = (v) => (v == null ? undefined : String(v).slice(0, 40));

      try {
        const r = chessAction(chessRoot, 'owner', { action, kind: str(body.kind), white: str(body.white), black: str(body.black), move: str(body.move), game: str(body.game) });
        sendJson({ ok: true, text: r.text, game: r.game ? gameView(r.game) : null });
      } catch (error) { sendJson({ ok: false, error: clip(error?.message ?? error, 600) }); }

      return true;
    }

    // 回收站还原：令牌（上面已验）+ confirm:true；原位置已有同名内容不覆盖（recycle.restore 里做）
    if (p === '/api/daughters/recycle-restore') {
      if (method !== 'POST') { sendJson({ ok: false, error: '只支持 POST' }, 405);

 return true; }

      const body = await readBody();

      if (body.confirm !== true) { sendJson({ ok: false, error: '还原会改她的记忆 / 书架，需要确认（confirm:true）' }, 400);

 return true; }

      if (isSanmei(String(body.who || ''))) { sendJson({ ok: false, error: `${SANMEI_WHY.recycle}，没有能还原的` }, 400);

 return true; }

      if (!recycle) { sendJson({ ok: false, error: '回收站这会儿接不上' }, 503);

 return true; }

      try {
        const [status, out] = await recycle.restore({ who: String(body.who || ''), id: String(body.id || '') });
        sendJson(out, status);
      } catch (error) { sendJson({ ok: false, error: `没还原成：${clip(error?.message ?? error, 120)}` }, 500); }

      return true;
    }

    if (method !== 'GET') { sendJson({ ok: false, error: '只支持 GET' }, 405);

 return true; }

    if (p === '/api/daughters/ear-image') { serveEarImage(url, res, sendJson, headers);

 return true; }

    if (p === '/api/daughters/album-image') { serveAlbumImage(url, res, sendJson, headers);

 return true; }

    if (p === '/api/daughters/wardrobe-image') { serveWardrobeImage(url, res, sendJson, headers);

 return true; }

    if (p === '/api/daughters/persona-image') { servePersonaImage(url, res, sendJson, headers);

 return true; }

    if (p === '/api/daughters/chess') {
      try {
        const games = allGames(chessRoot);
        sendJson({ ok: true, playing: games.filter((g) => g.status === 'playing').map(gameView), history: games.slice(0, 60).map((g) => { const v = gameView(g);

 return { id: v.id, kind: v.kind, whiteName: v.whiteName, blackName: v.blackName, status: v.status, resultText: v.resultText, startedBj: v.startedBj, plies: v.moves.length }; }) });
      } catch (error) { sendJson({ ok: false, reason: `暂时读不到：${clip(error?.message ?? error, 120)}` }); }

      return true;
    }

    if (p === '/api/daughters/chess-game') {
      const g = loadGame(chessRoot, String(url.searchParams.get('id') || ''));
      sendJson(g ? { ok: true, game: gameView(g) } : { ok: false, error: '没有这一局' }, g ? 200 : 404);

      return true;
    }

    // 2026-11-06 开会：只读 共享/开会/妹妹.jsonl（纪要里本来就不写号码）；day 不给就是最近有会的那天
    if (p === '/api/daughters/meeting') {
      if (!meetingRoot) { sendJson({ ok: false, reason: '暂时读不到：开会没接上' });

 return true; }

      try {
        const skewMs = Number(readJson(path.join(meetingRoot, 'state', 'clock-skew.json'))?.skewMs) || 0;
        const days = meetingDays(meetingRoot, { skewMs });
        const asked = String(url.searchParams.get('day') || '');
        const day = /^\d{4}-\d{2}-\d{2}$/.test(asked) ? asked : days[0] || '';
        const rows = day ? readMeetings(meetingRoot, { day, skewMs }) : [];
        sendJson({ ok: true, day, days: days.slice(0, 60), skewMs, rows });
      } catch (error) { sendJson({ ok: false, reason: `暂时读不到：${clip(error?.message ?? error, 120)}` }); }

      return true;
    }

    if (p === '/api/daughters/recycle') {
      const w = String(url.searchParams.get('who') || '');

      if (isSanmei(w)) { sendJson(sanmei.none('recycle'));

 return true; }

      if (!WHO.has(w)) { sendJson({ ok: false, error: 'who 要是 fish 或 sister' }, 400);

 return true; }

      if (!recycle) { sendJson({ ok: false, reason: '暂时读不到：回收站没接上' });

 return true; }

      try { sendJson(recycle.list(w)); } catch (error) { sendJson({ ok: false, reason: `暂时读不到：${clip(error?.message ?? error, 120)}` }); }

      return true;
    }

    const who = String(url.searchParams.get('who') || '');
    const organKey = p.slice('/api/daughters/'.length);
    // 2026-12-15 三妹：要 who 的块里，此刻、记忆读她自己的文件。
    // 2026-12-16 白珑有身体了：身体、汇总、器官跟姐妹俩同一套读法（结果打码）；在外面玩、信念她没有来源，回具体原因
    if (isSanmei(who)) {
      const sm = await sanmeiBlock(organKey);

      if (sm) { sendJson(sm);

 return true; }
    }

    const needWho = () => { if (!WHO.has(who)) { sendJson({ ok: false, error: 'who 要是 fish 或 sister' }, 400);

 return false; }

 return true; };

    try {
      switch (p) {
      case '/api/daughters/meta': {
      sendJson(await meta());
      break;
      }

      case '/api/daughters/soul': {
      sendJson(fish.soul ? fish.soul() : { ok: false, reason: '灵魂页还没接上' });
      break;
      }

      case '/api/daughters/home': {
      sendJson(fish.home ? withWeather(fish.home()) : { ok: false, reason: '家还没接上' });
      break;
      }

      case '/api/daughters/album': {
        const r = data.album ? data.album.list(String(url.searchParams.get('album') || 'sisters'), { limit: Number(url.searchParams.get('limit')) || 300 }) : { ok: false, reason: '相册还没接上' };
        sendJson(r, r.ok === false && r.error ? 400 : 200);
      
      break;
      }

      case '/api/daughters/wardrobe': { if (isSanmei(who) || needWho()) /* 12-16 白珑的衣柜也给看 */ sendJson(data.wardrobe ? data.wardrobe.list(who) : { ok: false, reason: '衣柜还没接上' });
 
      break;
      }

      case '/api/daughters/beliefs': { if (needWho()) sendJson(data.beliefs ? data.beliefs(who) : { ok: false, reason: '信念还没接上' });
 
      break;
      }

      case '/api/daughters/ops': {
      sendJson(await ops());
      break;
      }

      case '/api/daughters/now': { if (needWho()) sendJson(await nowOf(who));
 
      break;
      }

      case '/api/daughters/summary': { if (needWho()) sendJson(await summaryOf(who));
 
      break;
      }

      case '/api/daughters/body': { if (needWho()) sendJson(await bodyOf(who));
 
      break;
      }

      case '/api/daughters/memory': { if (needWho()) sendJson(data.memory(who));
 
      break;
      }

      case '/api/daughters/outside': { if (needWho()) sendJson(data.outside(who));
 
      break;
      }

      default: { if (/^[a-z][a-z0-9-]{0,20}$/.test(organKey) && Object.hasOwn(data.organs || {}, organKey)) { if (needWho()) sendJson(await data.organs[organKey].read(who)); } // 睡眠和梦要问记忆服务，是异步的
      else sendJson({ ok: false, error: 'not found' }, 404);
      }
      }
    } catch (error) {
      sendJson({ ok: false, error: `暂时读不到：${clip(error?.message ?? error, 120)}` }, 500);
    }

    return true;
  }

  return { handle, meta, nowOf, bodyOf, summaryOf, ops, act, sisterNow, sanmei };
}

/** 小鲸鱼 / 姐姐的 sister.log 之类日志的最后几行（给测试和别处用）。 */

export {tailLines} from './daughters-data.js';
