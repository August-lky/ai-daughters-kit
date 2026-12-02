// 碎碎念本子（2026-11-05 老大：姐姐也要有 rambling_append，跟妹妹同名同参数）。
// 两人的本子都是一个按日期往下写的 md：「——10月24日 周六——」一行日期，下面一句一行。
// 写法原来只在妹妹的 src/mcp-snowluma-safe.js 里，现在抽到这里两边共用；还有几句事实（今天写没写、最近一条是几号）也从这里算。
import fs from 'node:fs';
import path from 'node:path';

export const RAMBLING_WEEKDAYS = ['日', '一', '二', '三', '四', '五', '六'];
export const RAMBLING_MAX_CHARS = 2000;

/** 北京时间的今天：Date.now() 是系统时钟（本机快 3h），减掉偏差得真实 UTC，再加 8h 用 getUTC* 读 = 北京时间钟面。 */
export function ramblingToday(nowMs = Date.now(), skewMs = 0) {
  const d = new Date(nowMs - (Number.isFinite(skewMs) ? skewMs : 0) + 8 * 3600e3);
  const month = d.getUTCMonth() + 1, day = d.getUTCDate();
  return { year: d.getUTCFullYear(), month, day, weekday: RAMBLING_WEEKDAYS[d.getUTCDay()], marker: `${month}月${day}日`, iso: d.toISOString().slice(0, 10) };
}

/** 追加一句：今天这页还没开就先写日期行。返回 { header, marker }；空的、太长的抛错（错误原话就是给她看的）。 */
export function appendRambling(file, text, { nowMs = Date.now(), skewMs = 0 } = {}) {
  const body = String(text ?? '').trim();
  if (!body) throw new Error('写点什么再记');
  if (body.length > RAMBLING_MAX_CHARS) throw new Error(`一句太长了（上限 ${RAMBLING_MAX_CHARS} 字），写短一点`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const today = ramblingToday(nowMs, skewMs);
  let header = true;
  if (fs.existsSync(file)) {
    // 只看末尾一段就够：文件会越来越长，没必要整篇读进来。
    const raw = fs.readFileSync(file, 'utf8');
    header = !raw.slice(-1200).includes(`——${today.marker}`);
  }
  fs.appendFileSync(file, (header ? `\n——${today.marker} 周${today.weekday}——\n` : '') + `${body}\n`, 'utf8');
  return { header, marker: today.marker };
}

/** 工具回给她的那句（两边一样）。 */
export function ramblingSavedText({ header, marker }) {
  return header ? `写进去了（换了 ${marker} 那一页）。` : '写进去了。';
}

/**
 * 本子里最后一页（下面真有字的）是哪天：{ marker: '10月31日', iso: '2026-10-31' }，没写过返回 null。
 * 日期行不带年份：比今天还晚的算去年。
 */
export function lastRamblingDay(text, { nowMs = Date.now(), skewMs = 0 } = {}) {
  const rows = String(text ?? '').split(/\r?\n/);
  let last = null, cur = null;
  for (const l of rows) {
    const h = /^——(\d{1,2})月(\d{1,2})日/.exec(l.trim());
    if (h) { cur = { m: Number(h[1]), d: Number(h[2]) }; continue; }
    if (cur && l.trim() && !/^#/.test(l.trim())) last = cur;
  }
  if (!last) return null;
  const t = ramblingToday(nowMs, skewMs);
  const year = last.m * 100 + last.d > t.month * 100 + t.day ? t.year - 1 : t.year;
  return { marker: `${last.m}月${last.d}日`, iso: `${year}-${String(last.m).padStart(2, '0')}-${String(last.d).padStart(2, '0')}` };
}

/** 「2026-10-31」→「10月31日」 */
export function isoToMarker(iso) {
  const m = /^\d{4}-(\d{2})-(\d{2})/.exec(String(iso ?? ''));
  return m ? `${Number(m[1])}月${Number(m[2])}日` : '';
}

/**
 * 写没写的事实（姐姐说说那次带，2026-11-05）：只说事实，不催。
 * growthRows：readGrowthFile 读出来的（{ day: 'YYYY-MM-DD', ... }）。
 */
export function penFactsLine({ ramblingText = '', growthRows = [], nowMs = Date.now(), skewMs = 0 } = {}) {
  const t = ramblingToday(nowMs, skewMs);
  const last = lastRamblingDay(ramblingText, { nowMs, skewMs });
  const rambling = !last ? '碎碎念还没写过' : last.iso === t.iso ? '碎碎念今天写过了' : `碎碎念今天还没写，最近一条是 ${last.marker}`;
  const g = Array.isArray(growthRows) && growthRows.length ? growthRows[growthRows.length - 1].day : '';
  const growth = g ? `成长札记最近一条是 ${isoToMarker(g)}` : '成长札记还是空的';
  return `[${rambling}；${growth}。]`;
}

/** 上一次自己动笔是哪天（碎碎念、成长札记、程序记下的 lastPenAt 里最晚的那个），返回「10月31日」，一次都没有返回 ''。 */
export function lastPenMarker({ ramblingText = '', growthRows = [], lastPenAt = 0, nowMs = Date.now(), skewMs = 0 } = {}) {
  const days = [];
  const r = lastRamblingDay(ramblingText, { nowMs, skewMs });
  if (r) days.push(r.iso);
  if (Array.isArray(growthRows) && growthRows.length) days.push(String(growthRows[growthRows.length - 1].day || '').slice(0, 10));
  if (Number(lastPenAt) > 0) days.push(ramblingToday(Number(lastPenAt), skewMs).iso);
  const best = days.filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d)).sort().pop();
  return best ? isoToMarker(best) : '';
}
