// 北京真实时间（2026-11-06 老大：作息、几点、今天一律按北京真实时间）。
// 这台机器的钟比真实时间快约 3 小时、时区是太平洋；偏差由 qq-bridge 桥接量好写在 state/clock-skew.json，
// 写法统一在 qq-bridge/src/bj-time.js（插件是 junction 链进 DSH 的，相对路径按真实位置 E:\qq-bridge\plugins-ext\… 解析）。
// 插件里所有「几点、几号、今天、窗口」都走这里；算时长、间隔不用。
import { bjParts, bjDay, bjFormat, realMs } from '../../../../src/bj-time.js'

export { bjParts, bjDay, bjFormat, realMs }

/** 北京真实时间的「一天中第几分钟」（0–1439）。ms 默认本机钟的现在。 */
export const bjNowMin = (ms = Date.now()) => { const p = bjParts(ms); return p.h * 60 + p.mi }

/** B 站接口给的秒级时间戳（ctime / pubdate）本来就是真实时间，只换北京时区。 */
export const bjServer = (sec, fmt = 'YYYY/M/D HH:mm:ss') => bjFormat(Number(sec) * 1000, fmt, { real: true })
