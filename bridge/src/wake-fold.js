// 看过的未读折起来（2026-11-06 她的信 M29 / M38：「醒来还给我看几天前那几条，我一张一张重新读，读完发现全是老话。折起来只说一句就行」）。
// 给她看过、她还没标已读的，叫醒时不再整条放进快照，只说一句「这几条看过了」。没看过的照旧整条给。
// 换了会话（新的她没见过）会清掉记录，退回整条给；她想再看，qq_get_unread_messages 照样读得到。

/** 未读分成看过的和没看过的。shown：看过的 seq（Set / 数组）。 */
export function splitShown(unread, shown) {
  const seen = new Set(shown || []);
  const folded = [], fresh = [];
  for (const msg of unread || []) (Number.isSafeInteger(msg?.seq) && seen.has(msg.seq) ? folded : fresh).push(msg);
  return { folded, fresh };
}

/** 快照里那一句：{ count, fromSeq, toSeq, note }。没有折的返回 null。 */
export function foldNote(folded) {
  if (!folded?.length) return null;
  const seqs = folded.map((m) => m.seq);
  return { count: folded.length, fromSeq: Math.min(...seqs), toSeq: Math.max(...seqs), note: `这 ${folded.length} 条你之前看过了，只是还没标已读，这回不重复给。想再看用 qq_get_unread_messages。` };
}

/** 存盘前收一收：只留还在未读里的。 */
export const keepShown = (shown, unread) => { const live = new Set((unread || []).map((m) => m.seq)); return [...(shown || [])].filter((seq) => live.has(seq)); };
