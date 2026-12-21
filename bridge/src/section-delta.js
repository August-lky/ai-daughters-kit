// 「说过就记账、没变不重复」的两个小函数（2026-11-05 七之七 / 会话瘦身，原来写在 sister/sister.mjs 里）。
// 2026-12-16 白珑（sanmei/brain-tick.mjs）也要用同一套，挪到这里；sister.mjs 照旧从这里 import 并原样 export，行为一字不变。

/**
 * 按话题想起的，同一个会话里 3 小时内给过的不再给（附过的还在会话里，她看得到）。
 * shown 是 { sid, at: Map(那一行 -> 上次给的时间) }，换了会话就清空。返回去掉重复行之后的 result（一行不剩就是 null）。
 */
export function freshRecall(result, shown, sid, now = Date.now(), ttlMs = 3 * 3600e3) {
  if (!result?.lines?.length || !shown) return result;
  if (shown.sid !== sid || !(shown.at instanceof Map)) { shown.sid = sid; shown.at = new Map(); }

  const lines = result.lines.filter((l) => { const t = shown.at.get(l);

 return t === undefined || now - t >= ttlMs; });

  for (const l of lines) shown.at.set(l, now);

  return lines.length > 0 ? { ...result, lines } : null;
}

/**
 * 一段「变了才带」的东西，变了只给改了的几行（跟妹妹 freshDiffV2 同一个办法）。
 * prev = 上次给她的 { text, at }（换新会话清成 null）。整份：第一次、隔 refreshMs、改了超过六成；没变给 ''。
 * 返回 { text: 这一轮带的, next: 记下来的 }。
 */
export function sectionDelta(prev, cur, { now = Date.now(), refreshMs = 12 * 3600e3, title = '' } = {}) {
  if (!cur) return { text: '', next: prev || null };
  if (!prev || typeof prev.text !== 'string' || now - (Number(prev.at) || 0) >= refreshMs) return { text: cur, next: { text: cur, at: now } };
  if (prev.text === cur) return { text: '', next: prev };

  const rows = (s) => String(s).split('\n').map((l) => l.trim()).filter(Boolean);
  const a = rows(prev.text), b = rows(cur);
  const had = new Set(a), has = new Set(b);
  const added = b.filter((l) => !had.has(l)), removed = a.filter((l) => !has.has(l));

  if (added.length === 0 && removed.length === 0) return { text: '', next: { text: cur, at: prev.at } };
  if ([...added, ...removed].join('').length > cur.length * 0.6) return { text: cur, next: { text: cur, at: now } };

  const out = `${title}\n${[...added.map((l) => `${l.startsWith('·') ? '' : '· '}${l}`), ...removed.map((l) => `· 不再是这样了：${l.replace(/^·\s*/, '')}`)].join('\n')}\n\n`;

  return { text: out, next: { text: cur, at: prev.at } };
}
