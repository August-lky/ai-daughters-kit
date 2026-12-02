// 歌词雷达（2026-10-30 老大批：「接梗的第一步」）。
//
// 群里或私聊里有人发了一句像歌词的话，桥接在本地顺手去网易云音乐的公开搜索接口查一下：
// 那句话真的出现在某首歌的歌词里（规整掉空格和标点后做子串匹配），才在那条消息旁边附一句
// 「（这句像是 南拳妈妈《下雨天》里的歌词）」。没把握就不附，什么都不会说。
// 小鲸鱼（bridge.js）和姐姐（sister.mjs）共用这一份，接法跟「表情本」一样：消息渲染成她看到的文字时顺手问一下。
//
// 用的接口（都是公开的，不用登录、不带 Cookie，也不做任何绕风控的事）：
//   搜索：https://music.163.com/api/search/get/web?s=<那句话>&type=1&limit=6   （搜得到歌词里带这句话的歌）
//   歌词：https://music.163.com/api/song/lyric?id=<歌曲 id>&lv=1&kv=1&tv=-1     （取 lrc 原文）
// 如果哪天它要登录或者开始拦（返回的不是 JSON / 状态码不对），这里就当没查到，静默过去；不重试、不换花样。
//
// 安全 / 克制：
//   · 请求走 src/safe-fetch.js（只许公网 https，限量读，有总时限）；
//   · 整次查询有超时（默认 4 秒），超了就当没查到；
//   · 查过的句子 24 小时内不重查（命中和没命中都记，出错的只记两分钟）；
//   · 每分钟最多查 5 句（超了的这一句直接放过，不排队）；
//   · 只有「像歌词」的才会去查：短（6~30 字）、单独一行、汉字为主、不是问句 / 命令 / 链接 / @人，
//     而且带「~」之类的记号，或者像诗句那样用空格分成几小段；平常聊天的话不会被送出去；
//   · 只发那一句话本身，不带发言人、群名、会话信息；日志里也不记原话；
//   · 同一句在同一个会话里只附一次；她自己说的不附；
//   · 任何失败都静默，不影响收消息。
import { safeFetch } from './safe-fetch.js';

const SEARCH_URL = 'https://music.163.com/api/search/get/web';
const LYRIC_URL = 'https://music.163.com/api/song/lyric';

export const LYRIC_DEFAULTS = Object.freeze({
  timeoutMs: 4000,
  perMinute: 5,
  ttlMs: 24 * 3600e3,
  errorTtlMs: 2 * 60e3,
  maxCache: 400,
  maxSongs: 4,
  minChars: 6,
  maxChars: 30
});

/** 规整：只留字母和数字（汉字也算），其余的空格、标点、符号全去掉，英文转小写。 */
export function normalizeLyric(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase().replace(/[^\p{L}\p{N}]+/gu, '');
}

/** LRC 原文 → 只剩歌词的一大段（去掉 [00:01.000] 时间标记和「作词 : xxx」这类署名行）。 */
export function lrcPlainText(lrc) {
  return String(lrc ?? '')
    .split(/\r?\n/)
    .map((l) => l.replace(/\[[^\]]*\]/g, '').trim())
    .filter((l) => l && !/^(作词|作曲|编曲|制作人|混音|母带|录音|监制|和声|吉他|贝斯|鼓|弦乐|演唱|词|曲)\s*[:：]/.test(l))
    .join('\n');
}

/** 歌词里有没有这句话（两边都规整以后做子串匹配）。 */
export function lyricContains(lrc, sentence) {
  const needle = normalizeLyric(sentence);
  if (needle.length < 5) return false;
  return normalizeLyric(lrcPlainText(lrc)).includes(needle);
}

const URL_RE = /https?:\/\/|www\.|\.com\b|\.cn\b/i;
const NON_PLAIN_RE = /\[(?:图片|表情|语音|视频|文件|聊天记录|卡片|引用|回复|动画表情)|\[CQ:|@|\[[^\]]{1,6}\]/;
const COMMAND_START_RE = /^[/#!！.。]/;
const COMMAND_WORD_RE = /^(请|麻烦|帮我|帮忙|给我|你去|你来|快点|快去|别|不要|记得|去|来)/;
const TILDE_RE = /[~～♪♫♬🎵🎶]/u;
const TILDE_ALL_RE = /[~～♪♫♬🎵🎶]/gu;

/**
 * 这句话像不像一句歌词（只看样子，不联网）。像就返回要拿去搜的那一句（去掉 ~ 之类的记号），不像返回 ''。
 * 规则：单独一行、没有链接 / @ / 图片表情等夹杂；6~30 个字（不算空白）；汉字为主；不是问句、不是命令；
 * 并且带「~」「♪」之类的记号，或者像诗句那样用空格分成 2~4 小段（每段至少 2 个字），或者以省略号收尾。
 */
export function lyricCandidate(text, { minChars = LYRIC_DEFAULTS.minChars, maxChars = LYRIC_DEFAULTS.maxChars } = {}) {
  const t = String(text ?? '').replace(/[​-‍﻿]/g, '').trim();
  if (!t || /[\r\n]/.test(t)) return '';
  if (URL_RE.test(t) || NON_PLAIN_RE.test(t) || COMMAND_START_RE.test(t) || COMMAND_WORD_RE.test(t)) return '';
  const compact = t.replace(/\s+/g, '');
  const len = [...compact].length;
  if (len < minChars || len > maxChars) return '';
  if (/[?？]\s*$/.test(t) || /吗[~～。.!！\s]*$/.test(t)) return '';
  const cjk = (compact.match(/[一-鿿]/g) || []).length;
  if (cjk / len < 0.6) return '';
  const marked = TILDE_RE.test(t);
  const parts = t.replace(TILDE_ALL_RE, ' ').split(/[\s　]+/).filter(Boolean);
  const poem = parts.length >= 2 && parts.length <= 4 && parts.every((p) => [...p].length >= 2) && !/[。.!！]\s*$/.test(t);
  const trailing = /(…|\.{3,}|。{2,})\s*$/.test(t);
  if (!marked && !poem && !trailing) return '';
  const query = t.replace(TILDE_ALL_RE, ' ').replace(/(…|\.{3,}|。{2,})\s*$/, '').replace(/\s+/g, ' ').trim();
  return [...query].length >= minChars - 1 ? query : '';
}

async function defaultFetchText(url) {
  const r = await safeFetch(url, 400000);
  if (r.statusCode !== 200) throw new Error(`HTTP ${r.statusCode}`);
  return r.body;
}

function parseJson(text) {
  try { return JSON.parse(text); } catch { return null; }
}

const artistsOf = (song) => (Array.isArray(song?.artists) ? song.artists : (Array.isArray(song?.ar) ? song.ar : []))
  .map((a) => String(a?.name ?? '').trim()).filter(Boolean).slice(0, 2).join('/');

/**
 * @param {object} [o]
 * @param {(url: string) => Promise<string>} [o.fetchText]  取网页文字（默认走 safe-fetch；测试里换成离线样本）
 * @param {() => number} [o.now]
 * @param {boolean} [o.enabled]
 * @param {(msg: string) => void} [o.log]
 */
export function createLyricRadar({ fetchText = defaultFetchText, now = () => Date.now(), enabled = true, log = () => {}, ...opts } = {}) {
  const cfg = { ...LYRIC_DEFAULTS, ...Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)) };
  const cache = new Map();      // 规整后的句子 → { at, ttl, hit: {title, artist} | null }
  const inflight = new Map();   // 规整后的句子 → Promise
  const seen = new Map();       // 会话 → Set(规整后的句子)：同一句同一会话只附一次
  let stamps = [];              // 最近一分钟查过的时间
  const stats = { lookups: 0, hits: 0, misses: 0, errors: 0, limited: 0, cached: 0 };

  const withTimeout = (p, ms) => new Promise((resolve) => {
    const timer = setTimeout(() => resolve({ timeout: true }), ms);
    p.then((v) => { clearTimeout(timer); resolve(v); }, (e) => { clearTimeout(timer); resolve({ error: e }); });
  });

  async function searchAndMatch(query, norm, deadline) {
    const searchBody = await fetchText(`${SEARCH_URL}?s=${encodeURIComponent(query)}&type=1&limit=6`);
    const songs = parseJson(searchBody)?.result?.songs;
    if (!Array.isArray(songs)) return null;
    let checked = 0;
    for (const song of songs) {
      if (checked >= cfg.maxSongs || now() > deadline) break;
      const id = Number(song?.id);
      if (!Number.isSafeInteger(id) || id <= 0) continue;
      if (/伴奏|instrumental|inst\.?\)?$/i.test(String(song?.name ?? ''))) continue;
      checked += 1;
      const lrc = parseJson(await fetchText(`${LYRIC_URL}?id=${id}&lv=1&kv=1&tv=-1`))?.lrc?.lyric;
      if (lrc && lyricContains(lrc, norm)) {
        const title = String(song?.name ?? '').replace(/\s+/g, ' ').trim();
        const artist = artistsOf(song);
        if (title) return { title, artist };
      }
    }
    return null;
  }

  /** 查一句（带缓存、限速、超时）。命中返回 { title, artist }，其余一律 null。 */
  async function lookup(query) {
    const norm = normalizeLyric(query);
    if (norm.length < 5) return null;
    const t = now();
    const c = cache.get(norm);
    if (c && t - c.at < c.ttl) { stats.cached += 1; return c.hit; }
    if (inflight.has(norm)) return inflight.get(norm);
    stamps = stamps.filter((x) => t - x < 60e3);
    if (stamps.length >= cfg.perMinute) { stats.limited += 1; return null; }
    stamps.push(t);
    stats.lookups += 1;
    const job = (async () => {
      const r = await withTimeout(searchAndMatch(query, norm, t + cfg.timeoutMs), cfg.timeoutMs);
      const failed = r && (r.timeout || r.error);
      const hit = failed ? null : r;
      if (failed) stats.errors += 1; else if (hit) stats.hits += 1; else stats.misses += 1;
      cache.set(norm, { at: now(), ttl: failed ? cfg.errorTtlMs : cfg.ttlMs, hit });
      if (cache.size > cfg.maxCache) cache.delete(cache.keys().next().value);
      if (hit) log(`[lyric-radar] 认出一句：${hit.artist ? `${hit.artist} ` : ''}《${hit.title}》`);
      return hit;
    })().finally(() => inflight.delete(norm));
    inflight.set(norm, job);
    return job;
  }

  /**
   * 这条消息旁边要不要附一句：返回 '（这句像是 X《Y》里的歌词）' 或 ''。永不抛错。
   * @param {string} text  这条消息的纯文字
   * @param {{sessionKey?: string, fromSelf?: boolean}} [ctx]
   */
  async function noteFor(text, { sessionKey = '', fromSelf = false } = {}) {
    try {
      if (!enabled || fromSelf) return '';
      const query = lyricCandidate(text, cfg);
      if (!query) return '';
      const norm = normalizeLyric(query);
      const shown = seen.get(sessionKey);
      if (shown?.has(norm)) return '';
      const hit = await lookup(query);
      if (!hit) return '';
      const set = shown || new Set();
      set.add(norm);
      seen.set(sessionKey, set);
      if (seen.size > 200) seen.delete(seen.keys().next().value);
      return `（这句像是 ${hit.artist ? `${hit.artist}` : ''}《${hit.title}》里的歌词）`;
    } catch { return ''; }
  }

  return { noteFor, lookup, stats: () => ({ ...stats, cacheSize: cache.size }), enabled };
}
