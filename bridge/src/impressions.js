// 印象（2026-10-24 主人：小鲸鱼和克劳德姐姐都要有对群里某个人的「印象」，不同于好感度）。
//
// 跟着 QQ 号走，换个群也认得出是同一个人。
// 2026-11-01 老大：「这个评分是不是太短了点，只是到懒得理吗？不会有厌恶仇恨这种吗？」——从七档（-3～3）拉宽到十一档（-5～5）：
//   -5 恨 -4 厌恶 -3 讨厌 -2 不喜欢 -1 有点膈应 0 一般 1 有点好感 2 还不错 3 喜欢 4 很喜欢 5 很亲
// 「懒得理」不再是一档感情，是厌恶及以下（≤ -4）带出来的行为：他在群里 @ / 骚扰她都不叫醒她（道歉除外）。
// 旧记录（没有 v:2 的）按原意挪：-3 懒得理→-4 厌恶、-2 讨厌→-3、-1 不太喜欢→-2、1 还行→2、2 喜欢→3、3 很喜欢→4。
// 加减分、写一句为什么：2026-11-01 老大改成「潜意识里的感觉」为主——心（src/heart.js）每次想事时对谁近了远了，自动记一档（note 前缀「（心里）」）；
// 她也可以用工具有意识地改。这里只管记和读。
// 会慢慢恢复（主人：道歉了、过一阵印象也会随状态回来）：
//   - 坏印象没再记新的一笔就慢慢往回升，最多回到「一般」（好印象不会自己掉）：讨厌以内一周一档，厌恶、恨三周一档（深的淡得慢）；
//   - 被无视的人要是在道歉（apologizing），照样叫醒她，原不原谅、升几档她定。
// 老大、她俩互相这几个号永远不会被无视（exempt），印象照记。
// 小鲸鱼（桥接 state/impressions.json）和姐姐（sister/state/impressions.json）各记各的。
import fs from 'node:fs';
import path from 'node:path';

export const LEVELS = { '-5': '恨', '-4': '厌恶', '-3': '讨厌', '-2': '不喜欢', '-1': '有点膈应', '0': '一般', '1': '有点好感', '2': '还不错', '3': '喜欢', '4': '很喜欢', '5': '很亲' };
/** 工具说明里那一串（两边共用）。 */
export const LEVEL_TEXT = Object.entries(LEVELS).sort((a, b) => Number(a[0]) - Number(b[0])).map(([k, v]) => `${k} ${v}`).join('、');
export const IGNORE_AT = -4; // 厌恶及以下：叫她不叫醒她
const MIN = -5, MAX = 5;
const clamp = (n) => Math.max(MIN, Math.min(MAX, Math.round(Number(n) || 0)));
const WEEK = 7 * 86400e3;
const OLD_TO_NEW = { '-3': -4, '-2': -3, '-1': -2, '0': 0, '1': 2, '2': 3, '3': 4 };
/** 旧七档的记录挪到新十一档（就地改，标 v:2）；返回改没改。 */
export function migrateEntry(im) {
  if (!im || im.v === 2) return false;
  im.score = OLD_TO_NEW[String(Math.max(-3, Math.min(3, Math.round(Number(im.score) || 0))))] ?? 0;
  im.v = 2;
  return true;
}

/** 像是在道歉。 */
export function apologizing(text) {
  return /对不起|抱歉|我错了|错了错了|不好意思|道歉|sorry|别生气|原谅|是我不对|刚才过分/i.test(String(text || ''));
}

/** 现在算几档：坏印象按时间往回升，最多到 0——厌恶、恨（≤ -4）三周一档，讨厌以内一周一档。 */
export function effectiveScore(im, now = Date.now()) {
  if (!im) return 0;
  let sc = clamp(im.score);
  if (sc >= 0) return sc;
  let left = Math.max(0, now - (Number(im.updatedAt) || now));
  while (sc < 0) {
    const cost = sc <= IGNORE_AT ? 3 * WEEK : WEEK;
    if (left < cost) break;
    left -= cost;
    sc += 1;
  }
  return sc;
}

export function createImpressions(file, { exempt = [] } = {}) {
  const keep = new Set(exempt.map(String));
  let data = {};
  let mtime = -1;
  // 另一个进程（姐姐的工具服务）也会写这个文件：每次读之前看一眼改没改
  const load = () => {
    try {
      const m = fs.statSync(file).mtimeMs;
      if (m === mtime) return;
      data = JSON.parse(fs.readFileSync(file, 'utf8')) || {};
      mtime = m;
      // 2026-11-01 十一档：旧记录挪过来，挪过的写回去（标了 v:2，两个进程都读到也只挪一次）
      if (Object.values(data).map(migrateEntry).some(Boolean)) save();
    } catch { if (mtime === -1) data = {}; }
  };
  const save = () => {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const tmp = `${file}.tmp`;
    fs.writeFileSync(tmp, JSON.stringify(data, null, 2));
    fs.renameSync(tmp, file);
    try { mtime = fs.statSync(file).mtimeMs; } catch { /* ignore */ }
  };

  /** 记一笔：delta（加减几档，从现在的档位算）或 score（直接定档）；note 写一句为什么（留最近 5 句）。 */
  function update(id, { delta = null, score = null, note = '', name = '', now = Date.now() } = {}) {
    load();
    const key = String(id || '').trim();
    if (!/^\d{5,12}$/.test(key)) throw new Error('要给 QQ 号');
    const cur = data[key] || { score: 0, notes: [], v: 2 };
    const nowScore = effectiveScore(cur, now);
    if (score !== null && score !== undefined && score !== '') cur.score = clamp(score);
    else if (delta !== null && delta !== undefined && delta !== '') cur.score = clamp(nowScore + Number(delta));
    else cur.score = nowScore;
    if (name) cur.name = String(name).slice(0, 30);
    if (note) cur.notes = [...(cur.notes || []), { at: now, text: String(note).slice(0, 80) }].slice(-5);
    cur.updatedAt = now;
    data[key] = cur;
    save();
    return { id: key, ...cur, level: LEVELS[String(cur.score)] };
  }

  const get = (id) => { load(); return data[String(id)] || null; };
  const scoreOf = (id, now = Date.now()) => effectiveScore(get(id), now);
  /** 这个人现在被她无视吗（厌恶及以下、不在豁免名单）。道歉的话不算（由调用方用 apologizing 判断后放行）。 */
  const ignored = (id, now = Date.now()) => !keep.has(String(id)) && scoreOf(id, now) <= IGNORE_AT;

  /** 在场的这些人里有印象的，一人一行；没有就空串。 */
  function block(ids, { title = '【你对这些人的印象】', nameOf = null, now = Date.now() } = {}) {
    load();
    const rows = [];
    for (const id of [...new Set((ids || []).map(String))]) {
      const im = data[id];
      if (!im) continue;
      const sc = effectiveScore(im, now);
      if (sc === 0 && !(im.notes || []).length) continue;
      const last = (im.notes || []).slice(-2).map((n) => n.text).join('；');
      const eased = sc !== clamp(im.score) ? '（过了一阵，没那么气了）' : '';
      rows.push(`- ${(nameOf && nameOf(id)) || im.name || id}（${id}）：${LEVELS[String(sc)]}${eased}${last ? `，记着：${last}` : ''}${ignored(id, now) ? '（你已经不想搭理他了：他在群里叫你不会叫醒你，除非他像是在道歉）' : ''}`);
    }
    return rows.length ? `${title}\n${rows.join('\n')}\n` : '';
  }

  return { update, get, scoreOf, ignored, block, all: () => { load(); return data; } };
}
