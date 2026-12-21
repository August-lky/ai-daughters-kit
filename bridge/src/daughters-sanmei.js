// 「她们俩」页面里三妹那一栏的后端读法（2026-12-15 老大：控制台加第三个人「三妹」）。
//
// 三妹是 GPT 做的（程序在 sanmei/，用本机 Codex）。12-15 第一步只接了 QQ 聊天；12-16 起身体、工具、脑子都接上了（见下面 12-16 那两段）。
// 这里只读她自己存的几个文件，一个都不写：
//   sanmei/config.json          模型、思考强度（里面的 QQ 号绝不往页面上放）
//   sanmei/state/profile.json   { nickname, signature, mood, avatar? }（可能还没有，就用日志里「三妹起来了（…，昵称 X）」那句）
//   sanmei/state/本子.md         她自己记的事（每行「- 日期 内容」）
//   sanmei/state/sanmei.log     运行日志（每行 `[ISO时间] 内容`）
//   sanmei/state/sanmei-err.log 报错日志
//   sanmei/state/chat.jsonl     聊天记录 { key, n, mid, uid, who, text, at }
// 在不在线：先看本机有没有 node 进程在跑 sanmei.mjs（每分钟最多查一次，后台查，不拦请求），查不了就看日志里最后一次「QQ 已连接 / 断开」。
// 号码：页面上一律不出现 QQ 号、群号——会话只标「私聊 · 谁」「群 · 四位代号」（代号是群号的散列，倒推不出来），文字里五位以上的数字串都打码。
//
// 2026-12-16 白珑有身体了（sanmei/body-tick.mjs，跟姐姐同一套模块）：身体、激素、器官、睡眠这些块改成读她 sanmei/state/ 里的真文件
// （读法在 daughters-data.js / daughters-organs.js，按 who 找目录）；这里多两样：
//   - 此刻里加「醒着还是睡着」（sanmei/state/body-sleep-sanmei.json）和「在家里哪」（共享/家/在哪-sanmei.json，只读不结算）；
//   - organ(kind, 结果)：给别的模块读出来的结果整份打码（mask），她那块确实没有数据来源时换成 SANMEI_WHY 里具体的原因。
import crypto from 'node:crypto';
import { execFile } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { clip, readJson, mtimeOf, tailLines } from './daughters-data.js';
import { placeText } from './home.js';

const MEM_SVC = '记忆服务还没认上白珑（brain/brains.json 12-16 加了她，记忆服务重启后才给她建索引），所以还没有';

/**
 * 白珑那块空着时的原因（页面在她那一栏照这句显示）。2026-12-16 脑子这批以后大多数她都有来源了，空着多半是「还没用过 / 刚接上」，
 * 句子照实说是哪种；真没有来源的只剩鼻子、抖音、实时流。有了数据就照常显示（organ() 只在读出来是空的时候换成这句）。
 */
export const SANMEI_WHY = Object.freeze({
  mood: '白珑还没用 qq_mood 记过心情（她有这个工具，记了这里就有）',
  ear: '白珑还没用 music_score 听过歌（她有这个工具，听了这里就有）',
  voice: '白珑还没收到过 QQ 语音（她的耳朵 12-16 接上了，跟姐妹俩同一只，收到就记）',
  tongue: '白珑还没尝过东西（她的厨房 12-16 接上了舌头，吃喝了就记）',
  eyes: '白珑还没用 eyes_look 看过东西（12-16 起她工具进程的记录记在她自己名下；聊天里收到的图是直接递给她的，不走这只眼睛）',
  larynx: '白珑还没发过语音（12-16 起回话里的 send_voice 和 qq_send_voice 都记进 共享/声带/说-sanmei.jsonl，她的程序重启后开始记）',
  nose: '鼻子（闻味道）没给她起：她的身体程序（sanmei/body-tick.mjs）里五感还没有来源',
  hippocampus: `${MEM_SVC}海马体（记、想起、睡觉整理）的状态`,
  clinic: '白珑还没做过体检（她的 clinic 12-16 接上，只能体检，不做动作）',
  afterglow: '白珑还没有余温（12-16 接上：当下整理时顺手记，她的程序重启后开始）',
  bonds: '关系（亲近度、群里气氛、走神、熟能生巧）12-16 起给她起了心智层，她的程序重启后几分钟才有第一份 mind-sanmei.json',
  causes: '激素的原因记录还没有（她的激素程序算出第一份二代激素才有）',
  beliefs: '信念是经历库每周整理出来的：她的夜里整理 12-16 接上了（经历先攒着），攒够一周才有第一批',
  memsvc: `${MEM_SVC}记忆强度、睡眠整理和梦`,
  douyin: '白珑没有抖音号，也没有刷抖音的工具',
  explore: '白珑还没用 qq_explore 出去逛过（她有这个工具，逛了这里就有）',
  bili: '白珑还没用 B 站的工具看过视频（她有 bili_search / bili_video）',
  shots: '老大电脑的截图是家里共用的一份存档，这里还没有',
  recycle: '白珑没有删东西的工具：她的本子只能用 home_write / home_edit 改写（改写不进回收站），回收站里没有她的东西',
  live: '白珑没有实时流：她用本机 Codex，想的过程不采集'
});
/** 写操作一律拒绝时的说法（2026-12-16 白珑有身体后改成具体原因）。 */
export const SANMEI_NO_ACTION = '白珑这边从这里能留话、叫醒、让她睡、开关激素、改思考强度（后两样写进 sanmei/config.json，重启她才生效）；别的操作她的程序不接。';

const HOUR = 3600e3;
const LOG_RE = /^\[(\d{4}-\d{2}-\d{2}T[^\]]+)\]\s?(.*)$/;

/** 五位以上的数字串（QQ 号、群号、消息号）一律打码，一位都不留。 */
export const maskNums = (s) => String(s ?? '').replaceAll(/\d{5,}/g, '•••');

/** 本机有没有 node 进程在跑 sanmei.mjs：true / false；查不了（不是 Windows、PowerShell 出错、超时）回 null。 */
function defaultProcCheck() {
  if (process.platform !== 'win32') return Promise.resolve(null);

  return new Promise((resolve) => {
    execFile('powershell.exe', ['-NoProfile', '-NonInteractive', '-Command', "Get-CimInstance Win32_Process -Filter \"Name='node.exe'\" | ForEach-Object { $_.CommandLine }"],
      { timeout: 8000, windowsHide: true, maxBuffer: 4 * 1024 * 1024 }, (error, stdout) => {
        if (error) { resolve(null);

 return; }

        resolve(/sanmei\.mjs/i.test(String(stdout || '')));
      });
  });
}

/**
 * @param {object} o
 * @param {string} o.dir sanmei/ 的路径
 * @param {() => number} [o.now]
 * @param {() => Promise<boolean|null>} [o.procCheck] 查进程（测试可注入）；给 false 就不查，只看日志
 * @param {number} [o.procTtlMs] 进程结果缓存多久
 */
export function createSanmeiView({ dir, now = () => Date.now(), procCheck = defaultProcCheck, procTtlMs = 60e3 } = {}) {
  const stateDir = path.join(dir || '.', 'state');
  const F = {
    config: path.join(dir || '.', 'config.json'),
    profile: path.join(stateDir, 'profile.json'),
    notes: path.join(stateDir, '本子.md'),
    log: path.join(stateDir, 'sanmei.log'),
    err: path.join(stateDir, 'sanmei-err.log'),
    chat: path.join(stateDir, 'chat.jsonl'),
    sleep: path.join(stateDir, 'body-sleep-sanmei.json'), // 2026-12-16 body-tick.mjs 替她记的睡和醒
    voice: path.join(stateDir, 'voice-sends.json'), // 发语音的时间（本机毫秒的数组）
    where: path.join(path.resolve(dir || '.', '..'), '共享', '家', '在哪-sanmei.json') // 家里在哪（她的进程 reportWhere 写）
  };
  const exists = () => Boolean(dir) && fs.existsSync(dir);

  // ── 打码：字符串里五位以上的数字串一律打掉；数字型的值只要等于 config 里的号码也去掉（时间戳、计数不动）──────
  function familyIds() {
    const ids = new Set();
    const walk = (v) => {
      if (v === null || v === undefined) return;
      if (typeof v === 'object') { for (const x of Object.values(v)) walk(x);

 return; }

      for (const m of String(v).match(/\d{5,12}/g) || []) ids.add(m);
    };

    walk(readJson(F.config));

    return ids;
  }

  /** 整份结果打码（键名、字符串、等于号码的数字）。 */
  function mask(v, ids = familyIds()) {
    if (typeof v === 'string') return maskNums(v);
    if (typeof v === 'number') return ids.has(String(v)) ? null : v;
    if (Array.isArray(v)) return v.map((x) => mask(x, ids));
    if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [maskNums(k), mask(x, ids)]));

    return v;
  }

  function config() {
    const c = readJson(F.config) || {};

    return { c, family: { owner: String(c.ownerQQ || ''), sister: String(c.sisterQQ || ''), fish: String(c.fishQQ || ''), self: String(c.selfQQ || '') } };
  }

  // ── 进程（缓存，后台刷新）────────────────────────────────────────────────
  const proc = { value: null, at: 0, pending: null };
  function refreshProc() {
    if (typeof procCheck !== 'function') return Promise.resolve(null);
    if (proc.pending) return proc.pending;

    proc.pending = Promise.resolve().then(() => procCheck()).catch(() => null).then((v) => { proc.value = v === true || v === false ? v : null; proc.at = now(); proc.pending = null;

 return proc.value; });

    return proc.pending;
  }

  /** 拿缓存的进程结果；过期了就在后台查一次（这次先用旧的）。 */
  function procPeek() {
    if (typeof procCheck === 'function' && now() - proc.at > procTtlMs && !proc.pending) refreshProc();

    return { running: proc.value, checkedAt: proc.at || 0 };
  }

  // ── 日志 ────────────────────────────────────────────────────────────────
  function logRows(file = F.log, n = 1500) {
    const rows = [];

    for (const l of tailLines(file, n, 512 * 1024)) {
      const m = LOG_RE.exec(l);
      const at = m ? Date.parse(m[1]) : Number.NaN;

      rows.push({ at: Number.isFinite(at) ? at : 0, text: m ? m[2] : l });
    }

    return rows;
  }

  function logState(rows = logRows()) {
    let conn = null; let startedAt = 0; let startNick = ''; let lastAt = 0;

    for (const r of rows) {
      if (r.at > lastAt) lastAt = r.at;

      const t = r.text;

      if (t.startsWith('三妹起来了')) { startedAt = r.at; conn = { state: 'starting', at: r.at, text: '刚起来，还在连 QQ' }; startNick = (/昵称\s*([^）)\s][^）)]*)[）)]/.exec(t) || [])[1] || ''; }
      else if (t.startsWith('QQ 已连接')) conn = { state: 'connected', at: r.at, text: 'QQ 已连接' };
      else if (t.startsWith('QQ 断开')) conn = { state: 'disconnected', at: r.at, text: 'QQ 断开，等重连' };
      else if (t.startsWith('QQ 连接出错')) conn = { state: 'disconnected', at: r.at, text: 'QQ 连接出错' };
      else if (t.startsWith('收到退出信号') || t.startsWith('起不来') || t.startsWith('config.enabled = false')) conn = { state: 'stopped', at: r.at, text: clip(maskNums(t), 80) };
    }

    const since = now() - HOUR;
    const hour = { done: 0, failed: 0, skipped: 0 };

    for (const r of rows) {
      if (r.at < since) continue;
      if (r.text.startsWith('想好了（')) hour.done += 1;
      else if (r.text.startsWith('没想出来（')) hour.failed += 1;
      else if (r.text.startsWith('这一小时已经想了')) hour.skipped += 1;
    }

    return { conn, startedAt, startNick: maskNums(startNick.trim()), lastLogAt: lastAt, hour };
  }

  // ── 聊天 ────────────────────────────────────────────────────────────────
  function chatRows(n = 15) {
    const out = [];

    for (const l of tailLines(F.chat, n, 512 * 1024)) {
      try { const j = JSON.parse(l);

 if (j && typeof j === 'object') out.push(j); } catch { /* 半截的行跳过 */ }
    }

    return out;
  }

  /** 会话名：私聊标是谁（老爹 / 大姐 / 小鲸鱼 / 对方的显示名），群标「群 · 四位代号」；都不带号码。 */
  function placeOf(key, rows, family) {
    const [kind, id = ''] = String(key || '').split(':');

    if (kind === 'group') return { kind: 'group', label: `群 · ${crypto.createHash('sha1').update(`sanmei-group:${id}`).digest('hex').slice(0, 4)}` };
    if (kind === 'private') {
      const who = id && id === family.owner ? '老爹' : id && id === family.sister ? '大姐' : id && id === family.fish ? '小鲸鱼' : '';
      const other = rows.find((r) => r.who && r.who !== '我' && String(r.uid ?? '') !== family.self);

      return { kind: 'private', label: `私聊 · ${who || (other ? clip(maskNums(other.who), 20) : '别人')}` };
    }

    return { kind: 'other', label: '别处' };
  }

  function recentChats(n = 15) {
    const { family } = config();
    const rows = chatRows(n);
    const groups = new Map();

    for (const r of rows) {
      const k = String(r.key || '');

      if (!groups.has(k)) groups.set(k, []);

      groups.get(k).push(r);
    }

    const sessions = [...groups.entries()].map(([k, list]) => {
      const p = placeOf(k, list, family);

      return {
        kind: p.kind, label: p.label, lastAt: Math.max(0, ...list.map((r) => Number(r.at) || 0)),
        messages: list.map((r) => ({ at: Number(r.at) || 0, me: r.who === '我' || (family.self && String(r.uid ?? '') === family.self), who: r.who === '我' ? '三妹' : clip(maskNums(r.who || '—'), 24), text: clip(maskNums(r.text), 300), silent: Boolean(r.silent) }))
      };
    }).sort((a, b) => b.lastAt - a.lastAt);

    return { count: rows.length, sessions, lastAt: Math.max(0, ...rows.map((r) => Number(r.at) || 0)) };
  }

  // ── 对外 ────────────────────────────────────────────────────────────────
  function profile(ls) {
    const p = readJson(F.profile) || {};

    return {
      nickname: clip(maskNums(p.nickname || ls.startNick || ''), 40),
      signature: clip(maskNums(p.signature || ''), 120),
      mood: clip(maskNums(p.mood || ''), 120),
      avatar: clip(maskNums(p.avatar || ''), 40),
      source: fs.existsSync(F.profile) ? 'sanmei/state/profile.json' : '（她还没存过资料，昵称取自启动日志）'
    };
  }

  function modelInfo() {
    const { c } = config();

    return { model: clip(maskNums(c.model || ''), 60) || '—', effort: clip(maskNums(c.effort || ''), 20) || '—', maxCallsPerHour: Number(c.limits?.maxCallsPerHour) || null, enabled: c.enabled !== false, hormonesEnabled: c.hormones?.enabled !== false };
  }

  /** 在不在线：进程查得到就以进程为准，再看 QQ 连没连上；查不了就只看日志。 */
  function onlineOf(ls) {
    const { running, checkedAt } = procPeek();
    const c = ls.conn;

    if (running === false) return { ok: false, by: 'process', checkedAt, reason: '本机没有在跑 sanmei.mjs 的 node 进程' };
    if (running === true) {
      if (!c || c.state === 'connected') return { ok: true, by: 'process', checkedAt, reason: '' };

      return { ok: false, by: 'process', checkedAt, reason: `进程在跑，但 QQ 没连上（日志最后一条：${c.text}）` };
    }

    if (!c) return { ok: null, by: 'log', checkedAt, reason: '还没查到进程，日志里也没有连接记录' };
    if (c.state === 'connected') return { ok: true, by: 'log', checkedAt, reason: '按日志判断，还没查到进程' };

    return { ok: false, by: 'log', checkedAt, reason: `按日志判断：${c.text}` };
  }

  /** 醒着还是睡着（body-tick.mjs 记的）：{ known, awake, sleep: { since, mode, natural:true } | null, woke }。 */
  function sleepState() {
    const s = readJson(F.sleep);

    if (!s || typeof s !== 'object') return { known: false, awake: null, sleep: null, woke: null };

    const sleeping = Boolean(s.sleeping);
    const woke = s.woke && typeof s.woke === 'object' ? { from: Number(s.woke.from) || 0, at: Number(s.woke.at) || 0, why: clip(maskNums(s.woke.why), 40) } : null;

    return {
      known: true, awake: !sleeping,
      sleep: sleeping ? { since: Number(s.since) || 0, mode: s.mode === 'nap' ? 'nap' : 'night', natural: true, reason: s.mode === 'nap' ? '白天眯一会儿' : '夜里睡' } : null,
      woke, lastActive: Number(s.lastActive) || 0
    };
  }

  /** 家里在哪（只读文件，不结算排着的事——结算会写回，归她自己的进程做）。 */
  function homeState() {
    const w = readJson(F.where);

    if (!w || typeof w !== 'object' || !w.room) return { ok: false, reason: '还没报过在家里哪（她的进程起来后每分钟报一次）' };

    const t = now();
    const busy = w.busy && Number(w.busy.until) > t ? { what: clip(maskNums(w.busy.what), 30), until: Number(w.busy.until) || 0 } : null;
    let place = '';

    try { place = placeText(w); } catch { place = ''; }

    return { ok: true, room: String(w.room), place: clip(maskNums(place || w.room), 60), text: clip(maskNums(w.text || ''), 80), busy, at: Number(w.at) || mtimeOf(F.where), since: Number(w.since) || 0 };
  }

  function nowView() {
    if (!exists()) return { ok: false, who: 'sanmei', reason: '暂时读不到：没找到 sanmei/ 文件夹' };

    const ls = logState();
    const chats = recentChats(15);
    const sl = sleepState();

    return {
      ok: true, who: 'sanmei', at: now(), source: 'sanmei/state 里的日志、聊天记录、睡眠；共享/家/在哪-sanmei.json',
      online: onlineOf(ls),
      lastActiveAt: Math.max(ls.lastLogAt || 0, chats.lastAt || 0) || 0,
      startedAt: ls.startedAt || 0,
      ...(sl.known ? { awake: sl.awake, sleep: sl.sleep, woke: sl.woke } : {}), // 2026-12-16 跟姐妹俩一样有 awake / sleep（人体页汇总也认）
      home: homeState(),
      profile: profile(ls),
      ...modelInfo(),
      thinks: { hour: ls.hour },
      chats
    };
  }

  function memoryView() {
    if (!exists()) return { ok: false, who: 'sanmei', reason: '暂时读不到：没找到 sanmei/ 文件夹' };

    let text = '';

    try { text = fs.readFileSync(F.notes, 'utf8'); } catch { /* 还没有本子 */ }

    const lines = text.split(/\r?\n/).filter((l) => l.trim());
    const MAX = 400;

    return {
      ok: true, who: 'sanmei', source: 'sanmei/state/本子.md', mtime: mtimeOf(F.notes), at: now(),
      count: lines.length,
      newestFirst: lines.slice(-MAX).reverse().map((l) => clip(maskNums(l), 300)),
      truncated: lines.length > MAX,
      note: lines.length > 0 ? '' : '本子还是空的（她还没记过事）'
    };
  }

  function errorsView() {
    const pick = (file, re) => tailLines(file, 400, 256 * 1024).filter((l) => re.test(l)).slice(-15).map((l) => clip(maskNums(l), 260));
    const lines = [...pick(F.log, /出错|失败|起不来|没想出来|写不下/), ...pick(F.err, /\S/)].slice(-20).reverse();

    return { ok: true, source: 'sanmei.log、sanmei-err.log', mtime: Math.max(mtimeOf(F.log) || 0, mtimeOf(F.err) || 0) || 0, lines };
  }

  function opsView() {
    if (!exists()) return { ok: false, reason: '暂时读不到：没找到 sanmei/ 文件夹' };

    const ls = logState();

    return { ok: true, ...modelInfo(), thinks: { hour: ls.hour }, online: onlineOf(ls), startedAt: ls.startedAt || 0, lastLogAt: ls.lastLogAt || 0 };
  }

  function metaView() {
    if (!exists()) return { ok: false, reason: '暂时读不到：没找到 sanmei/ 文件夹' };

    return { ok: true, ...modelInfo(), thinks: { hour: logState().hour } };
  }

  /** 她没有的块：空结果 + 一句具体的为什么。 */
  const none = (kind, extra = '') => ({ ok: false, who: 'sanmei', none: true, kind: String(kind || ''), at: now(), reason: `${SANMEI_WHY[kind] || '白珑这块没有数据来源'}${extra}` });

  /** 声带补一句：最近一天发了几条语音（voice-sends.json 只有时间）。 */
  function voiceSentLine() {
    const list = readJson(F.voice);
    const t = now();
    const n = Array.isArray(list) ? list.filter((x) => Number(x) > t - 24 * HOUR).length : 0;

    return `（最近一天发了 ${n} 条）`;
  }

  /**
   * 别的模块读出来的一块（器官、身体……）：整份打码；确实没有来源（读不到 / 空的）时换成 SANMEI_WHY 的具体原因。
   * 有了数据（比如以后接上了）就照常显示，不会被这里拦住。
   */
  function organ(kind, r) {
    const empty = !r || r.ok === false
      || (kind === 'ear' && r.ok && !(Number(r.total) > 0))
      || (kind === 'clinic' && r.ok && !(Array.isArray(r.list) && r.list.length > 0));

    if (empty && SANMEI_WHY[kind]) return none(kind, kind === 'larynx' ? voiceSentLine() : '');

    return mask(r || { ok: false, reason: '暂时读不到' });
  }

  /** 身体和心情：心情她不记分数，换成具体原因 + 她资料里那句心情。 */
  function body(r) {
    const out = mask(r || {});

    if (out.mood && out.mood.ok === false) {
      const pm = clip(maskNums(readJson(F.profile)?.mood || ''), 120);

      out.mood = { ok: false, reason: `${SANMEI_WHY.mood}${pm ? `；QQ 资料里写的心情：「${pm}」` : ''}` };
    }

    return out;
  }

  /**
   * 在外面玩（2026-12-16 起读她自己那份）：r 是 data.outside('sanmei')——随便逛读她脑子里的 日子/逛过的.jsonl、B 站读 who=sanmei 的、
   * 老大电脑截图是家里共用的那份；抖音她没有。哪样空着就换成一句为什么。
   */
  function outside(r = null) {
    const o = mask(r || {});
    const has = (v) => v && v.ok !== false && Array.isArray(v.list) && v.list.length > 0;

    return {
      ok: true, who: 'sanmei', at: now(),
      douyin: { ok: false, reason: SANMEI_WHY.douyin },
      explore: has(o.explore) ? o.explore : { ok: false, reason: SANMEI_WHY.explore },
      bili: has(o.bili) ? o.bili : { ok: false, reason: SANMEI_WHY.bili },
      shots: has(o.shots) ? o.shots : { ok: true, list: [], note: SANMEI_WHY.shots }
    };
  }

  return { now: nowView, memory: memoryView, ops: opsView, meta: metaView, errors: errorsView, none, organ, body, outside, mask, refreshProc, procPeek };
}
