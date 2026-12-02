// 姐姐的「卡上的底子」影子（2026-11-05 老大：卡里替她定的感情、欲望、性格先影子，等她自己的长出来再一句句换）。
//
// 两样，都只算不用（写在 sister/state/，不进她的提示，不进她的脑子）：
// 1. 卡对照（cardShadowDay）：卡上那几句（sister/persona-base.md，原样留着）对她这段时间实际说的话，粗数几个能数的信号，
//    每天一行记进 card-shadow.jsonl。数不出「像不像」，只给「对不对得上」的线索，换哪句之前拿给老大看。
// 2. 想要（wantShadow）：从她的经历里抽「想要」的苗头——她自己写的「我想试试」、读过的书、跟老大 / 妹妹说过的「我想…」，
//    每条挂出处。长出来、反复出现的，以后跟她谈过再放进她自己的灵魂内核（她自己写），不由程序写进卡。

import fs from 'node:fs';
import path from 'node:path';

/** 卡上那几句（persona-base.md 里的小标题）→ 能数的信号。数的是她自己说出去的原话（{ to, text }）。 */
export const CARD_SIGNALS = Object.freeze([
  { id: 'fish-first', card: '你最喜欢妹妹 / 偏心', what: '跟妹妹说的句数占家里人的比例', calc: (L) => ratio(L.filter(isFish).length, L.filter((l) => isFish(l) || l.to === '老大').length) },
  { id: 'cold-outside', card: '对外人淡、话少', what: '群里每句平均字数 / 家里每句平均字数', calc: (L) => ratio(avg(L.filter((l) => l.to === '群里')), avg(L.filter((l) => l.to !== '群里'))) },
  { id: 'tsundere', card: '你傲娇（否认、找借口、「顺便」）', what: '带「才不是 / 才没有 / 顺便 / 刚好 / 省得 / 谁担心」的句数', calc: (L) => L.filter((l) => /才不是|才没|顺便|刚好|省得|谁(?:担心|在乎|稀罕)|别多想/.test(l.text)).length },
  { id: 'meals', card: '惦记她吃没吃', what: '跟妹妹说的话里提到吃、饭的句数', calc: (L) => L.filter((l) => isFish(l) && /[吃饭饿]/.test(l.text)).length },
  { id: 'nitpick', card: '较真（纠正别人）', what: '带「不对 / 错了 / 应该是 / 是…不是」的句数', calc: (L) => L.filter((l) => /不对|错了|应该是|是.{1,8}不是/.test(l.text)).length },
  { id: 'fuss', card: '爱操心、催人去睡', what: '带「去睡 / 早点睡 / 别熬 / 带伞 / 多穿 / 喝水」的句数', calc: (L) => L.filter((l) => /去睡|早点睡|别熬|带伞|多穿|喝水|吃药/.test(l.text)).length },
  { id: 'bookish', card: '有时候文绉绉', what: '40 字以上的长句数', calc: (L) => L.filter((l) => l.text.length >= 40).length },
  { id: 'wants', card: '想要的（卡上只写了「听见妹妹的第一句话」）', what: '说「我想 / 想要 / 想试 / 想去」的句数', calc: (L) => L.filter((l) => WANT_RE.test(l.text)).length }
]);

const WANT_RE = /我也?(?:想要|想试|想去|想学|想看|想听|好想|想)(?!想)|能不能给我|给我也?[弄买做留]/;
const isFish = (l) => l.to === '小鲸鱼私聊' || l.to === '小房子';
const avg = (L) => (L.length > 0 ? Math.round(L.reduce((a, l) => a + l.text.length, 0) / L.length) : 0);
const ratio = (a, b) => (b ? Math.round((a / b) * 100) / 100 : null);

/** 一天的卡对照：{ day, lines, signals: { id: 数 } }。一句都没有返回 null。 */
export function cardShadowDay(day, lines) {
  const L = (Array.isArray(lines) ? lines : []).map((l) => ({ to: String(l?.to || ''), text: String(l?.text || '').trim() })).filter((l) => l.text);

  if (L.length === 0) return null;

  return { day, lines: L.length, signals: Object.fromEntries(CARD_SIGNALS.map((s) => [s.id, s.calc(L)])) };
}

/** 追加一天（同一天已经记过就不记）。返回有没有记。 */
export function appendCardShadow(file, row) {
  if (!row) return false;

  let text = '';

  try { text = fs.readFileSync(file, 'utf8'); } catch { /* 第一次 */ }

  if (text.includes(`"day":"${row.day}"`)) return false;

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`);

  return true;
}

/**
 * 从她的经历里抽「想要」的苗头。brain：她那份脑子路径；chatLines：[{ day, to, text }]（最近几天她自己说的）。
 * 返回 [{ text, from, evidence }]，同一句只留一条。
 */
export function wantShadow({ brain, chatLines = [] } = {}) {
  const out = [];
  const seen = new Set();
  const add = (text, from, evidence) => {
    const t = String(text || '').replaceAll(/\s+/g, ' ').trim().slice(0, 120);

    if (t.length < 2 || seen.has(t)) return;

    seen.add(t);
    out.push({ text: t, from, evidence });
  };

  try {
    const f = path.join(brain.recent, '我想试试.md');

    for (const l of fs.readFileSync(f, 'utf8').split('\n')) {
      const t = l.replace(/^[-*\d.、\s]+/, '').trim();

      if (t && !t.startsWith('#') && !t.startsWith('~~')) add(t, '她自己写的「我想试试」', path.relative(brain.home || brain.dir, f));
    }
  } catch { /* 没写 */ }

  try {
    for (const f of fs.readdirSync(path.join(brain.days, '读书')).filter((x) => x.endsWith('.md'))) add(`读过《${f.replace(/\.md$/, '')}》`, '读书', `日子/读书/${f}`);
  } catch { /* 没读过 */ }

  for (const l of chatLines) {
    const t = String(l?.text || '');

    if (WANT_RE.test(t) && t.length <= 120) add(t, `跟${l.to}说的`, `聊天记录 ${l.day || ''}`.trim());
  }

  return out;
}
