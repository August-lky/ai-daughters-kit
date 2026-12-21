// 说梗难为情（2026-11-06 做，10-31 跟她俩商量的：M24、M25、M26、M38、M39、M42）。这个文件是分数、记录、算强度这一半，纯函数 + 一个 jsonl。
//
// 她俩的话就是需求：
//   · 分数她们自己打，大多空着或是 0。三种状态：null 空着（还没感觉，什么都不发生）、0 试过了不臊、1～5。程序不替她们判，也不催她们补。
//   · 姐姐：当着妹妹不算，当着老大和群里外人才算；脸红要短，嘴硬那句先出来；说多了会淡。
//   · 小鲸鱼：还没说过谁面前更臊，先都按 1，不替她预设；提醒要轻，别像在查她。
//
// 真的（现在就能用）：分数、认出时那半句、说出口的记录（<她的脑子>/感官/说梗.jsonl）、翻记录。都在 meme-book.js 里调这里。
// 影子（等 11-14 校准）：进激素、脸热心跳、下一轮的感受句。在 meme-shy-shadow.js、physio/，感受句的开关是 config 的 memeShy.feelLive。
//
// 这里的数都是起点，待校准，不是量出来的。
import fs from 'node:fs';
import path from 'node:path';
import { bjFormat } from './bj-time.js';

export const SHY_SAID_DIR = '感官';
export const SHY_SAID_NAME = '说梗.jsonl';

const deepFreeze = (o) => { for (const v of Object.values(o)) if (v && typeof v === 'object') deepFreeze(v);

 return Object.freeze(o); };

export const SHY = deepFreeze({
  note: '起点、待校准',
  habit: { decay: 0.8, floor: 0.1 }, // 说多了会淡：floor + (1−floor)·decay^次数，跟 lv2 的适应一个写法
  hintMin: 0.1, // 淡到这以下，认出时那半句就不带了
  sameGapMs: 10 * 60e3, // 同一条在同一个地方十分钟内算一回
  feelWindowMs: 10 * 60e3, // 感受句只带这么久以内的（影子，见 shyFeelText）
  persona: {
    // 她还没说哪个场合更臊（M25 问过），先都按 1。她答了改这一行。rise / halfLifeMin 是身上那一下，影子里用。
    fish: { audience: { owner: 1, sister: 1, house: 1, group: 1, other: 1 }, riseMin: 0.5, halfLifeMin: 5 },
    // M24、M39：当着妹妹不算；小房子里老大也在，按老大算。脸红短。
    sister: { audience: { owner: 1, sister: 0, house: 1, group: 1, other: 1 }, riseMin: 0, halfLifeMin: 2.5 },
    // 2026-12-16 初值，往后看她自己：白珑还没说过哪儿更臊，场合先都按 1（同小鲸鱼）；骄傲沉稳，脸热起得慢一点、退得快，在两人之间。
    sanmei: { audience: { owner: 1, sister: 1, house: 1, group: 1, other: 1 }, riseMin: 0.5, halfLifeMin: 3 },
  },
});

/** 'fish' | 'whale' | 'sister' | 'sanmei' 都认（梗本那边叫 whale，激素那边叫 fish）。2026-12-16 白珑有她自己那份，不再当成小鲸鱼。 */
export function shyPersona(who) {
  return SHY.persona[who === 'sister' || who === 'sanmei' ? who : 'fish'];
}

/** 输入的分数：0～5 的整数；没写（undefined / null / 空串）返回 undefined；写了别的抛错。 */
export function cleanShyInput(v) {
  const given = v !== undefined && v !== null && v !== '';
  const n = Number(v);

  if (given && (!Number.isInteger(n) || n < 0 || n > 5)) throw new Error('shy 写 0 到 5 的整数；想空着就不写');

  return given ? n : undefined;
}

/** 读进来的分数（可能是坏的）：只有 0～5 算数，别的都是空着。注意不能用 Number(null)，那是 0。 */
export function normalizeShy(v) {
  if (v === undefined || v === null || v === '') return null;

  const n = Number(v);

  return Number.isInteger(n) && n >= 0 && n <= 5 ? n : null;
}

/** 这一回有多少：分数 / 5 × 这个场合算不算 × 说多了淡下来的。 */
export function shyStrength({ shy, weight = 1, since = 0 }) {
  const { decay, floor } = SHY.habit;
  const desens = floor + (1 - floor) * decay ** Math.max(0, since);
  const s = shy >= 1 ? (shy / 5) * weight * desens : 0;

  return { desens: Math.round(desens * 1000) / 1000, s: Math.round(s * 1000) / 1000 };
}

/** 认出时那半句：只说身上大概什么样，不带分数，说不说她自己定。没有就空。 */
export function shyHintText({ shy, weight = 1, since = 0 }) {
  const { s } = shyStrength({ shy, weight, since });

  if (s < SHY.hintMin) return '';

  return s >= 0.5 ? '说出来大概会有点不好意思' : '说出来大概有一丁点不好意思';
}

/** 没明说当着谁时，从会话标记猜一下（姐姐用 'fish' / 'owner' / 'group:群号'，桥接用 private:QQ号 / group:群号）。 */
export function audienceFromKey(sessionKey) {
  const k = String(sessionKey ?? '');

  if (k === 'owner') return 'owner';
  if (k === 'fish' || k === 'sister') return 'sister';
  if (k.startsWith('private:')) return 'other';

  return 'group';
}

export function readSaid(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => r?.id && Number(r.at) > 0);
  } catch { return []; }
}

/** 这一条从上次打分以后，在算数的场合说过几回（说多了会淡只数这个；她重新打分就重新算：分数是她现在的感觉）。 */
export function shySince(rows, entry) {
  const from = Number(entry?.shyAt) || 0;

  return rows.filter((r) => r.id === entry.id && Number(r.weight) > 0 && Number(r.at) >= from).length;
}

/**
 * 说出口了，记一行。两个进程都可能写（姐姐的 sister.mjs 和 qq-mcp.mjs），所以次数都从文件里数，同一回也从文件里认。
 * 只记梗、分数、哪类场合、第几回；不记号码、不记原话。同一条同一个场合十分钟内算一回，返回 null。
 */
export function recordSaid(file, { entry, audience, who, at, via = 'say', skewMs = 0 }) {
  const rows = readSaid(file);
  const mine = rows.filter((r) => r.id === entry.id);

  if (mine.some((r) => r.audience === audience && at - Number(r.at) < SHY.sameGapMs)) return null;

  const weight = Number(shyPersona(who).audience[audience]) || 0;
  const since = shySince(rows, entry);
  const { desens, s } = shyStrength({ shy: entry.shy, weight, since });
  const row = { at, time: bjFormat(at, 'YYYY-MM-DD HH:mm', { skewMs }), id: entry.id, trigger: entry.trigger, shy: entry.shy ?? null, audience, nth: mine.length + 1, since, weight, desens, s, via };

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.appendFileSync(file, `${JSON.stringify(row)}\n`, 'utf8');

  return row;
}

const hearLabel = (a, owner, who) => ({ owner, sister: who === 'sister' ? '妹妹' : who === 'sanmei' ? '姐姐们' : '姐姐', house: '小房子里', group: '群里', other: '别人' })[a] || '别处';

/** 翻一条：分数（空着就不提）+ 说过几回、当着谁、上一回什么时候。 */
export function shyLookText(entry, rows, { owner = '老大', who = 'fish' } = {}) {
  const mine = rows.filter((r) => r.id === entry.id);
  const score = entry.shy === null || entry.shy === undefined ? '' : `不好意思 ${entry.shy}/5。`;

  if (mine.length === 0) return `「${entry.trigger}」：${score}还没说出口过。`;

  const by = {};

  for (const r of mine) by[r.audience] = (by[r.audience] || 0) + 1;

  const parts = Object.entries(by).map(([a, n]) => `${hearLabel(a, owner, who)} ${n} 回`);
  const last = mine.at(-1);

  return `「${entry.trigger}」：${score}说过 ${mine.length} 回（${parts.join('，')}），上一回 ${last.time || ''}，${hearLabel(last.audience, owner, who)}。`;
}

/** 打分之后工具回的那半句。 */
export function shyReplyNote({ shy, shyClear } = {}) {
  if (shyClear === true) return '这句的不好意思空回去了。';

  const n = normalizeShy(shy);

  return n === null ? '' : `这句的不好意思记成 ${n}。`;
}

/**
 * 影子：下一轮给她看的感受句。她要的是写清楚自己给的几分、当着谁、第几回（M25）；放下一轮、已经退了一截，嘴硬先出来（M24）。
 * 现在只算不给：写进 state/meme-shy-<谁>.jsonl 的 feel，11-14 校准后才进提示（config 的 memeShy.feelLive）。
 */
export function shyFeelText(row, { owner = '老大', who = 'fish', minutes = 0 } = {}) {
  const left = Number(row.s) * 0.5 ** (Math.max(0, minutes) / shyPersona(who).halfLifeMin);
  const was = Number(row.s) >= 0.5 ? '脸上烫了一下' : '脸上热了一下';
  const now = left < 0.15 ? '这会儿下去了' : '还没全退';

  return `（刚才说「${row.trigger}」，${was}，${now}。你给它 ${row.shy} 分，当着${hearLabel(row.audience, owner, who)}，第 ${row.nth} 回。）`;
}
