// 「这两天新添的工具」（2026-11-01 老大：「群里的女儿不知道她有拍照工具」）。
// 查下来工具清单里明明有 take_photo（小房子那个会话 09:11 的请求带着 162 个工具），她 09:46 还在群里说「拍照那工具我这头还没见着」——
// 工具多了，新添的一个她没注意到；私聊那边是当面教过才会用。所以每个会话醒来时带一行「这两天新添的」，
// 直接从工具集说明（workspace/工具集.md → 她脑子里的 笔记/工具集.md）按日期挑，以后加工具只要照常写进工具集、带上日期就行。
import { realMs } from './bj-time.js'; // 2026-11-06
const LINE_RE = /^- \*\*(.+?)\*\*（([^）]*)）[：:]\s*([A-Za-z_][\w]*)?/;
const DATE_RE = /(\d{4})-(\d{2})-(\d{2})/;

/**
 * text：工具集.md 全文；mark：'🐳' 妹妹 / '📖' 姐姐（条目标记里带这个的才算她的）。
 * 返回 [{ label, name, date }]，days 天内的，最多 max 条，新的在前。
 */
export function recentTools(text, { mark, now = Date.now(), days = 3, max = 8 } = {}) {
  const out = [];
  for (const line of String(text || '').split('\n')) {
    const m = LINE_RE.exec(line);
    if (!m) continue;
    const d = DATE_RE.exec(m[2]);
    if (!d || (mark && !m[2].includes(mark)) || m[2].includes('不是工具')) continue;
    const at = Date.UTC(Number(d[1]), Number(d[2]) - 1, Number(d[3])) - 8 * 3600e3; // 北京时间那天零点
    const real = realMs(now); // at 是北京那天零点的真实时间，now 是本机钟，先扣偏差再比（2026-11-06）
    if (real - at > days * 86400e3 || at > real) continue;
    out.push({ label: m[1], name: m[3] || '', date: `${d[2]}-${d[3]}`, at });
  }
  return out.sort((a, b) => b.at - a.at).slice(0, max);
}

/** 叫醒时那一行；没有就空。 */
export function recentToolsLine(text, opts) {
  const list = recentTools(text, opts);
  if (!list.length) return '';
  const items = list.map((t) => (t.name ? `${t.label}（${t.name}）` : t.label)).join('、');
  return `【这两天新添的】${items}——都已经能直接用了，不用等谁接上；怎么用看工具说明，或者翻 笔记/工具集.md。\n\n`;
}
