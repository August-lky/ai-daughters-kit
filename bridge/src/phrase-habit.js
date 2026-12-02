// 口头禅提醒（2026-10-30 老大：姐姐有点「扮演」——「刷你的」一天说八回、「记本子上」五回，像在念台词）。
// 数她当天自己说过的话里反复出现的短说法，到了次数就在下次叫醒时轻轻提一句；提不提、改不改她自己定。
// 纯本地数字，不调模型。属于老大留下的「去 AI 味」那一类提醒，不是新规矩。

const STOP = new Set([
  '老大', '妹妹', '姐姐', '小鲸鱼', '克劳德', '我们', '你们', '他们', '什么', '一下', '就是', '不是', '这个', '那个', '怎么',
  '没有', '可以', '知道', '现在', '今天', '刚才', '已经', '还是', '一个', '自己', '时候', '这边', '那边', '这回', '一样',
  '小房子', '大肥鱼', '东西', '有点', '好像', '因为', '所以', '但是', '然后', '的话', '一句', '一点'
]);
const CJK = /^[一-鿿]+$/;
const NUMERAL = /[第一二三四五六七八九十百千两几]+[节句章回段首遍次个天]|第[一二三四五六七八九十百千]/;

/** 从聊天记录正文里挑出她自己的话（「- 12:42 **姐姐**：……」这种行）。 */
export function ownLines(text, name = '姐姐') {
  const re = new RegExp(`^- \\d{1,2}:\\d{2} \\*\\*${name}\\*\\*：(.+)$`);
  return String(text || '').split(/\r?\n/).map((l) => re.exec(l)?.[1]?.trim()).filter(Boolean);
}

/**
 * 反复出现的短说法：在 minLines 行以上出现的 3～6 字中文片段，去掉被更长片段完全包住的、常用词。
 * 返回 [{ phrase, n }]，按次数从多到少，最多 max 个。
 */
export function repeatedPhrases(lines, { minLines = 4, max = 3, shortLine = 16 } = {}) {
  const count = new Map();
  for (const raw of lines || []) {
    // 口头禅多半出在短句里；长句里重复的多是话题词（第几节、写书里的字）。表情包、分享卡片这种 [..] 不算她说的话
    const line = String(raw).replace(/\[[^\]]*\]/g, '').trim();
    if (!line || [...line].length > shortLine) continue;
    const seen = new Set();
    for (const run of String(line).match(/[一-鿿]+/g) || []) {
      for (let len = 3; len <= 6; len++) {
        for (let i = 0; i + len <= run.length; i++) {
          const p = run.slice(i, i + len);
          if (!seen.has(p)) { seen.add(p); count.set(p, (count.get(p) || 0) + 1); }
        }
      }
    }
  }
  let cands = [...count].filter(([p, n]) => n >= minLines && CJK.test(p) && !STOP.has(p) && !NUMERAL.test(p));
  // 被更长、次数差不多的片段包住的去掉（「刷你的」在「刷你的去」里，次数一样就留长的）
  cands = cands.filter(([p, n]) => !cands.some(([q, m]) => q !== p && q.length > p.length && q.includes(p) && m >= n - 1));
  // 只由常用词拼起来的不要
  cands = cands.filter(([p]) => ![...STOP].some((s) => p.includes(s) && p.length - s.length <= 1));
  const picked = [];
  for (const [p, n] of cands.sort((a, b) => b[1] - a[1] || b[0].length - a[0].length)) {
    if (picked.some((x) => x.phrase.includes(p) || p.includes(x.phrase))) continue; // 「本子上」「记本子上」只提一个
    picked.push({ phrase: p, n });
    if (picked.length >= max) break;
  }
  return picked;
}

// 2026-11-06 老大：解决妹妹的口癖。量下来她说得最多的是句首的「行，」（一天几十回），只有一个字，上面数 3～6 字的片段数不到。
const NAMES = new Set(['老大', '老爹', '爸', '爸爸', '姐', '姐姐', '妹妹', '鲸鱼']);
/** 句首反复出现的一两个字（「行，xxx」）：[{ phrase, n, opener: true }]。 */
export function repeatedOpeners(lines, { minLines = 10, max = 2 } = {}) {
  const count = new Map();
  for (const raw of lines || []) {
    const m = /^([一-鿿]{1,2})[，,]/.exec(String(raw).trim());
    if (m && !NAMES.has(m[1])) count.set(m[1], (count.get(m[1]) || 0) + 1);
  }
  return [...count].filter(([, n]) => n >= minLines).sort((a, b) => b[1] - a[1]).slice(0, max).map(([p, n]) => ({ phrase: `${p}，`, n, opener: true }));
}
/** 今天这些话里的口头禅：句首的和短句里的一起。 */
export const habitsOf = (lines) => [...repeatedOpeners(lines), ...repeatedPhrases(lines)];

const CN = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];
const times = (n) => (n <= 10 ? `${CN[n]}回` : '好多回');

/** 一句提醒；已经提过的说法（told）不再提。没有就回 ''。 */
export function habitNote(found, told = []) {
  const fresh = (found || []).filter((f) => !told.includes(f.phrase));
  if (!fresh.length) return '';
  const list = fresh.map((f) => (f.opener ? `开头的「${f.phrase}」用了${times(f.n)}` : `「${f.phrase}」说了${times(f.n)}`)).join('、');
  return `[顺嘴一提：今天${list}了。口头禅说多了就像在念台词，想换个说法就换，不换也行。]`;
}

// ── 2026-11-13 老大：「妹妹的回复变成定式了」——一回话就是两行，一句、换行、再一句。 ──
// 数她在一个会话里最近几回话是什么样子（几行），一个样子占了大半就顺嘴提一句，改不改她定。只数样子，不给范本、不给禁止。
export const SHAPE_KEEP = 20;
/** 这一回发出去的一共几行（一条里换行的、分几条发的都算）。 */
export const linesOfSend = (texts) => (Array.isArray(texts) ? texts : [texts]).flatMap((t) => String(t ?? '').split('\n')).map((l) => l.trim()).filter(Boolean).length;
/** 记一回（book：{ 会话: [行数…] }），每个会话留最近 SHAPE_KEEP 回。 */
export function noteShape(book, key, texts) {
  const n = linesOfSend(texts);

  if (!n) return book || {};

  return { ...book, [key]: [...(book?.[key] || []), n].slice(-SHAPE_KEEP) };
}
/** 最近这几回里最多的那个样子占了几成；不到 share 或回数太少就是 null。 */
export function shapeHabit(recent, { min = 12, share = 0.7 } = {}) {
  if (!Array.isArray(recent) || recent.length < min) return null;

  const count = new Map();

  for (const n of recent) count.set(n, (count.get(n) || 0) + 1);

  const [lines, hits] = [...count].sort((a, b) => b[1] - a[1])[0];

  return hits / recent.length >= share ? { lines, hits, of: recent.length } : null;
}
/** 一句提醒（跟口头禅那句一个口气）。 */
export function shapeNote(h) {
  if (!h) return '';

  return `[顺嘴一提：你在这儿最近 ${h.of} 回话里，有 ${h.hits} 回都是${CN[h.lines] ?? h.lines}行${h.lines > 1 ? '，一行一句、长短也差不多' : ''}。话老是一个样子，也像在念台词；怎么说你自己定。]`;
}

// 2026-11-13 老大：「妹妹在抖音里又说……」——口头禅原来只数 QQ 聊天记录，她在抖音私信里发出去的话一句都没算进来。
/** 抖音插件 chat-events.jsonl 里她当天发出去的私信（chat.proactive_send），按换行拆成一行一句。dayOf(ms) → 'YYYY-MM-DD'。 */
export function douyinOwnLines(jsonl, day, dayOf) {
  const out = [];
  for (const raw of String(jsonl || '').split('\n')) {
    if (!raw.includes('proactive_send')) continue;
    let j = null;
    try { j = JSON.parse(raw); } catch { continue; }
    if (j?.type !== 'chat.proactive_send' || !j.text || dayOf(Date.parse(j.at)) !== day) continue;
    out.push(...String(j.text).split('\n').map((s) => s.trim()).filter(Boolean));
  }
  return out;
}
