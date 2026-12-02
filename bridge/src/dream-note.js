// 梦（2026-10-30 老大批：「梦现在就可以给她们看」）。
// brain/sleep.py 睡着时整理一次（只列不改记忆），快速眼动那段把几段真实记忆拼成梦的素材（元素 + 情绪）。
// 这里把它变成醒来时附的一句：只说像是梦到了什么、心里什么感觉，提不提她自己定。每个梦（sleepId）只说一次。
// 小鲸鱼和姐姐共用：桥接写进老大私聊的附言，姐姐写进她下次叫醒的提示。

const KIND_ORDER = { 人: 0, 话题: 1 };
const TONE_FEEL = [
  [0.4, '醒来心里暖暖的'],
  [-0.4, '醒来心里说不上什么滋味'],
  [-Infinity, '醒来心里有点沉']
];

/** 梦的素材 → 一句话；没有可说的就回 ''。maxWords：最多带几个元素。 */
export function dreamNoteText(dream, { maxWords = 4 } = {}) {
  if (!dream || typeof dream !== 'object') return '';
  const seen = new Set();
  const words = (Array.isArray(dream.elements) ? dream.elements : [])
    .filter((e) => e && typeof e.word === 'string' && e.word.trim().length >= 2 && !seen.has(e.word) && seen.add(e.word))
    .sort((a, b) => (KIND_ORDER[a.kind] ?? 9) - (KIND_ORDER[b.kind] ?? 9))
    .slice(0, maxWords)
    .map((e) => e.word.trim());
  if (!words.length) return '';
  const tone = Number(dream.tone);
  const feel = (TONE_FEEL.find(([min]) => (Number.isFinite(tone) ? tone : 0) >= min) || TONE_FEEL[1])[1];
  return `【昨晚的梦】你睡着的时候好像梦到了：${words.join('、')}……零零碎碎的，${feel}。只是个梦，想说就说，不想提也行。`;
}

/**
 * 睡着时调一次：整理（dryRun，只写影子文件）→ 整理见闻（真写一份 .md，见下）→ 取最新的梦 → 没说过就回 { sleepId, text }，否则 null。
 * postJson 是 brain-client 的（永不 reject，失败回 null）；shownIds 是已经说过的 sleepId。
 *
 * 2026-10-30 见闻整理（老大：感悟要能学进去）：睡眠回放是影子，只写 .索引/；这一步不一样，会把当天随便逛 / 刷抖音 / 读谱里
 * 「有话说」的印象，用她当时自己写的原话整理成 脑子/日子/见闻/<日期>.md，让它们进索引、之后能被想起来（brain/digest.py，POST /digest-day）。
 * 默认开；opts.digest === false 就不做。它出什么错都不影响取梦。
 */
export async function replayAndDream(postJson, brain, shownIds = [], opts = {}) {
  await postJson('/sleep-replay', { brain, dryRun: true }, { timeoutMs: 60000 });
  if (opts?.digest !== false) {
    try { await postJson('/digest-day', { brain }, { timeoutMs: 15000 }); } catch { /* 见闻整理不成也不影响做梦 */ }
  }
  const r = await postJson('/dreams', { brain, n: 1 }, { timeoutMs: 5000 });
  const d = Array.isArray(r?.dreams) ? r.dreams[0] : null;
  if (!d?.sleepId || shownIds.includes(d.sleepId)) return null;
  const text = dreamNoteText(d);
  return text ? { sleepId: d.sleepId, text } : null;
}
