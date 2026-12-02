// 成长札记的读、写、挑（2026-10-30 老大批：成长札记别只带最近几条）。小鲸鱼和姐姐共用。
//
// 文件格式（小鲸鱼一直这么写的）：每行「- 2026-10-30｜一句话（出处）」，在各自脑子的 日子/成长札记/我的成长.md。
// 以前每次醒来只带最近 5 条，更早的永远不会出现在眼前；现在改成「最近 3 条 + 随手翻出的 2 条以前的」：
// 翻哪两条按「会话 + 当天」定种子，同一个会话同一天里翻到的是同样两条（唤醒里没变的段不重发，不会每条消息都换一遍），
// 换了会话或者隔天就换两条别的。只是给她一个想起旧感悟的机会，用不用她自己定。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

/** 读成长札记的文本：每行「- 日期｜一句话（出处）」。手改过也认，认不出的行跳过。 */
export function parseGrowth(text) {
  return String(text ?? '').split(/\r?\n/).map((l) => /^- (\d{4}-\d{2}-\d{2})｜(.+)$/.exec(l.trim())).filter(Boolean)
    .map((m) => ({ day: m[1], text: m[2].replace(/（(?:读《|来自)[^（）]*(?:（[^）]*）[^（）]*)*）\s*$/, '').trim(), raw: m[0] }));
}

export function readGrowthFile(file) {
  try { return parseGrowth(fs.readFileSync(file, 'utf8')); } catch { return []; }
}

/** 种子 → 0~1 的随机数序列（mulberry32；种子是字符串，取 sha1 的前 4 字节）。 */
export function seededRandom(seed) {
  let a = crypto.createHash('sha1').update(String(seed ?? '')).digest().readUInt32BE(0) >>> 0;
  return () => {
    a = (a + 0x6D2B79F5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return (((t ^ (t >>> 14)) >>> 0) / 4294967296);
  };
}

/**
 * 挑要带的几条：最近 recent 条 + 从更早的里随机 older 条（按种子，可复现）。
 * 返回 { recent: [...], older: [...] }；older 按日期从早到晚排；札记不够多就有多少给多少。
 */
export function pickGrowthRows(rows, { recent = 3, older = 2, seed = '' } = {}) {
  const list = Array.isArray(rows) ? rows : [];
  const tail = list.slice(Math.max(0, list.length - recent));
  const pool = list.slice(0, Math.max(0, list.length - recent));
  const rnd = seededRandom(seed);
  const idx = pool.map((_, i) => i);
  for (let i = idx.length - 1; i > 0; i -= 1) {
    const j = Math.floor(rnd() * (i + 1));
    [idx[i], idx[j]] = [idx[j], idx[i]];
  }
  const picked = idx.slice(0, older).sort((a, b) => a - b).map((i) => pool[i]);
  return { recent: tail, older: picked };
}

const clipText = (s, n) => { const v = String(s ?? '').replace(/\s+/g, ' ').trim(); const a = [...v]; return a.length > n ? `${a.slice(0, n).join('')}…` : v; };

/** 带进唤醒的几行：先是翻出来的旧的，再是最近的（每行「· 月-日：一句话」）。 */
export function growthLines(picked, { width = 90 } = {}) {
  const line = (g) => `  · ${g.day.slice(5)}：${clipText(g.text, width)}`;
  return [...(picked.older || []).map(line), ...(picked.recent || []).map(line)];
}

export const GROWTH_FILE_NAME = '我的成长.md';

export function growthHeader(name) {
  return `# 我的成长札记\n\n${name}读东西、过日子时有了感悟，就自己记一句在这里。这些是她自己的理解，会被新的经历修正；主人可以随时改、删。精读的完整手账在旁边的「手账」文件夹里。\n\n`;
}

/** 往成长札记追加一句（文件不在就先建，带上开头的说明）。返回写下的那一行。 */
export function appendGrowthLine(file, { day, sentence, from = '', name = '她' }) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  let text = '';
  try { text = fs.readFileSync(file, 'utf8'); } catch { text = growthHeader(name); }
  const lines = text.split(/\r?\n/);
  while (lines.length > 0 && lines.at(-1) === '') lines.pop();
  const tail = from ? `（${from}）` : '';
  const line = `- ${day}｜${sentence}${tail}`;
  lines.push(line, '');
  fs.writeFileSync(file, lines.join('\n'));
  return line;
}

/** 一句感悟的检查（两边的 qq_growth_note 一样）：通过返回整理好的句子，不通过抛错（说的是下一步怎么办）。 */
export function checkGrowthSentence(sentence, { extraBlocked = [] } = {}) {
  const s = String(sentence ?? '').replace(/\s+/g, ' ').trim();
  if ([...s].length < 4) throw new Error('这句太短了，写完整一点');
  if ([...s].length > 120) throw new Error('一句话就好（120 字以内）；想多写就去精读写手账');
  if (extraBlocked.some((t) => t && s.includes(t))) throw new Error('里面有会话令牌，不能记');
  return s;
}

/** 出处说明整理成短短一句。 */
export function cleanGrowthFrom(from) {
  return String(from ?? '').replace(/[\s（）()]+/g, ' ').trim().slice(0, 40);
}
