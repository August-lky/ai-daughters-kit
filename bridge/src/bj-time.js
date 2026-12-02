// 北京真实时间（2026-11-06 老大：所有「几点、几号、今天、夜里」统一按北京真实时间）。
// 这台机器的系统时钟比真实时间快约 3 小时，时区又是太平洋，改不了系统设置。桥接启动时量一次偏差写进
// state/clock-skew.json（{ skewMs }，本机 - 真实）；这里读它（带缓存），各进程、姐妹俩共用这一份写法。
//
// 约定：
// - 传进来的毫秒默认是「本机钟」（Date.now()、日志里存的 at），这里扣掉偏差再按 UTC+8 算；
//   已经是真实时间的毫秒传 { real: true }；想用指定的偏差传 { skewMs }（测试、别处量好的）。
// - 算时长、间隔、超时不用这里，本机钟就行。
// - 读不到偏差文件就按 0（本机钟）算，记一句日志（同一个原因只记一次）。
// - 环境变量 BJ_TIME_SKEW_MS 可以直接给偏差（测试用），BJ_TIME_SKEW_FILE 可以换文件。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const BJ_OFFSET_MS = 8 * 3600e3;
const WEEKDAY = ['日', '一', '二', '三', '四', '五', '六'];
const RECHECK_MS = 60e3; // 最多一分钟看一次文件变没变
const MAX_SANE_SKEW = 7 * 86_400e3; // 超过一周的偏差当成坏数据

const DEFAULT_FILE = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..', 'state', 'clock-skew.json');
const skewFile = () => process.env.BJ_TIME_SKEW_FILE || DEFAULT_FILE;

let override = null; // setSkewMs 给的（桥接量完直接塞进来，不等文件）
let cache = { checkedAt: -Infinity, mtimeMs: -1, file: '', value: 0 };
let lastWarn = '';
let logger = (m) => { try { process.stderr.write(`[bj-time] ${m}\n`); } catch { /* 写不了就算了 */ } };

/** 换日志去处（桥接里接到自己的 log）。 */
export function setBjTimeLogger(fn) { if (typeof fn === 'function') logger = fn; }

function warnOnce(msg) {
  if (msg === lastWarn) return;
  lastWarn = msg;
  try { logger(msg); } catch { /* 不能因为记日志出事 */ }
}

/** 桥接量完偏差后直接告诉这里（同进程不用等文件）；传 null 回到读文件。 */
export function setSkewMs(ms) {
  override = ms == null ? null : (Number.isFinite(Number(ms)) ? Number(ms) : null);
}

/** 现在用的偏差（本机比真实快多少毫秒）。读不到 = 0。 */
export function skewMs() {
  if (override != null) return override;
  const env = process.env.BJ_TIME_SKEW_MS;
  if (env != null && env !== '' && Number.isFinite(Number(env))) return Number(env);

  const file = skewFile();
  const t = Date.now();
  if (file === cache.file && t - cache.checkedAt < RECHECK_MS) return cache.value;

  let value = 0;
  try {
    const st = fs.statSync(file);
    if (file === cache.file && st.mtimeMs === cache.mtimeMs) { cache.checkedAt = t; return cache.value; }
    const v = Number(JSON.parse(fs.readFileSync(file, 'utf8'))?.skewMs);
    if (!Number.isFinite(v)) warnOnce(`${path.basename(file)} 里没有能用的 skewMs，按本机钟算`);
    else if (Math.abs(v) > MAX_SANE_SKEW) warnOnce(`${path.basename(file)} 的偏差 ${Math.round(v / 1000)} 秒不像真的，按本机钟算`);
    else { value = v; lastWarn = ''; }
    cache = { checkedAt: t, mtimeMs: st.mtimeMs, file, value };
  } catch (error) {
    warnOnce(`读不到时钟偏差（${error?.code || error?.message || error}），按本机钟算`);
    cache = { checkedAt: t, mtimeMs: -1, file, value: 0 };
  }
  return value;
}

/** 本机毫秒 → 真实毫秒。opts：{ real: true } 原样返回；{ skewMs } 用给的偏差。 */
export function realMs(ms = Date.now(), { real = false, skewMs: given } = {}) {
  const n = Number(ms);
  if (real) return n;
  const s = given == null ? skewMs() : (Number(typeof given === 'function' ? given() : given) || 0);
  return n - s;
}

/** 校正后的「现在」（Date）。 */
export function realNow() { return new Date(realMs(Date.now())); }

const pad = (n) => String(n).padStart(2, '0');

/**
 * 北京时间的各部分。ms 默认是本机钟的现在。
 * 返回 { y, mo, d, h, mi, s, wd（0=周日）, wdName（'日'…'六'）, day 'YYYY-MM-DD', md 'MM-DD', hm 'HH:MM', hms 'HH:MM:SS', realMs }
 */
export function bjParts(ms = Date.now(), opts = {}) {
  const r = realMs(ms, opts);
  const d = new Date(r + BJ_OFFSET_MS);
  const y = d.getUTCFullYear(), mo = d.getUTCMonth() + 1, dd = d.getUTCDate();
  const h = d.getUTCHours(), mi = d.getUTCMinutes(), s = d.getUTCSeconds();
  return {
    y, mo, d: dd, h, mi, s, wd: d.getUTCDay(), wdName: WEEKDAY[d.getUTCDay()],
    day: `${y}-${pad(mo)}-${pad(dd)}`, md: `${pad(mo)}-${pad(dd)}`, hm: `${pad(h)}:${pad(mi)}`, hms: `${pad(h)}:${pad(mi)}:${pad(s)}`,
    realMs: r,
  };
}

/** 北京日期 'YYYY-MM-DD'。 */
export const bjDay = (ms = Date.now(), opts = {}) => bjParts(ms, opts).day;
/** 北京钟点（0–23）。 */
export const bjHour = (ms = Date.now(), opts = {}) => bjParts(ms, opts).h;
/** 北京「今天」'YYYY-MM-DD'。 */
export const bjToday = (opts = {}) => bjParts(Date.now(), opts).day;

/**
 * 格式化。记号：YYYY MM DD HH mm ss W（周几的汉字）。默认 'YYYY-MM-DD HH:mm'。
 * 例：bjFormat(Date.now(), 'MM-DD HH:mm')、bjFormat(at, 'M月D日 周W HH:mm')（M / D 不补零）。
 */
export function bjFormat(ms = Date.now(), fmt = 'YYYY-MM-DD HH:mm', opts = {}) {
  const p = bjParts(ms, opts);
  return String(fmt).replace(/YYYY|MM|DD|HH|mm|ss|M|D|W/g, (t) => ({
    YYYY: p.y, MM: pad(p.mo), DD: pad(p.d), HH: pad(p.h), mm: pad(p.mi), ss: pad(p.s), M: p.mo, D: p.d, W: p.wdName,
  })[t]);
}

/** 带「+08:00」的 ISO 串（存给人看、或者以后统一按真实时间存时用）。 */
export function bjIso(ms = Date.now(), opts = {}) {
  const p = bjParts(ms, opts);
  const msPart = String(((p.realMs % 1000) + 1000) % 1000).padStart(3, '0');
  return `${p.day}T${p.hms}.${msPart}+08:00`;
}

/** 北京某天 00:00 的真实毫秒（day 'YYYY-MM-DD'）。要跟本机钟存的 at 比，用 bjDayStartHost。 */
export function bjDayStartReal(day) {
  const t = Date.parse(`${day}T00:00:00+08:00`);
  return Number.isFinite(t) ? t : NaN;
}

/** 北京某天 00:00 换算成本机钟毫秒（跟日志里本机钟的 at 比大小用）。 */
export function bjDayStartHost(day, opts = {}) {
  const r = bjDayStartReal(day);
  if (!Number.isFinite(r)) return NaN;
  const s = opts.skewMs == null ? skewMs() : (Number(typeof opts.skewMs === 'function' ? opts.skewMs() : opts.skewMs) || 0);
  return r + s;
}

/** 'YYYY-MM-DD' 往前/后挪几天。 */
export function bjShiftDay(day, n) {
  const t = bjDayStartReal(day);
  if (!Number.isFinite(t)) return day;
  return bjDay(t + n * 86_400e3 + 12 * 3600e3, { real: true });
}

/** 仅测试用：清掉缓存和覆盖值。 */
export function _resetBjTimeForTest() {
  override = null;
  cache = { checkedAt: -Infinity, mtimeMs: -1, file: '', value: 0 };
  lastWarn = '';
}
