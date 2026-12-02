// 脑子里的小黑板（2026-10-31 老大：「妹妹不是好几个会话嘛，就像一个小脑袋里面有好几个她在一起商量一个事情」；她回信 M26 都要）。
//
// 她在私聊、几个群、小房子里各醒各的，以前只能靠「别处的你说过……」递纸条。小黑板是几个她一起用的一块板：
//   · 哪个她遇到拿不定的事，写一句「问问另外几个我」（ask）；别处的她醒来看到，想说就回一句，问的那个最后自己拍板；
//   · 也可以只是留一句（note）：「我在小房子里跟老大说过 QQ 堵了的事了」，别的她就不会再从头讲一遍。
// 她自己定的规矩（M26）：只写能摆出来的事——老大和别人私下说的话不上黑板；按地方叫（「小房子里的我」「跟他说话的我」），不起小名；
// 醒来别塞一大段，几句就够。所以：叫醒时最多带 3 条、看过的不再带；带号码的不收（防手滑把私事写上去）。
// 只有妹妹用（姐姐只有一个会话）。存 state/mind-board.json，最多留 40 条，7 天前的自动收起来。
import fs from 'node:fs';
import path from 'node:path';
import { bjParts } from './bj-time.js';

const MAX_KEEP = 40;
const KEEP_MS = 7 * 86400e3;
const fileOf = (root) => path.join(root, 'state', 'mind-board.json');
const BJ = 8 * 3600e3;
const hm = (ms) => bjParts(ms).hm; // e.at 是本机钟，按北京真实钟点显示（2026-11-06：原来快 3 小时）
/** 2026-11-11 根治 A：叫醒时那几句带上是几点写的（昨晚写的「四点上去换她」第二天上午还挂着，看不出是旧的）。今天只写钟点，昨天写「昨天」，更早写几月几号。 */
const sameDay = (a, b) => a.y === b.y && a.mo === b.mo && a.d === b.d;
export function boardWhen(ms, now = Date.now()) {
  const p = bjParts(ms);

  if (sameDay(p, bjParts(now))) return p.hm;

  return sameDay(p, bjParts(now - 86400e3)) ? `昨天 ${p.hm}` : `${p.mo}月${p.d}日 ${p.hm}`;
}

function load(root, now) {
  let j = null;
  try { j = JSON.parse(fs.readFileSync(fileOf(root), 'utf8')); } catch { /* 第一次 */ }
  const items = Array.isArray(j?.items) ? j.items.filter((e) => now - (e.lastAt || e.at) < KEEP_MS) : [];
  return { seq: Number(j?.seq) || 0, items };
}
function save(root, data) {
  data.items = data.items.slice(-MAX_KEEP);
  fs.mkdirSync(path.dirname(fileOf(root)), { recursive: true });
  fs.writeFileSync(`${fileOf(root)}.tmp`, JSON.stringify(data, null, 2));
  fs.renameSync(`${fileOf(root)}.tmp`, fileOf(root));
}

/** 这个会话是「哪个我」：按地方叫（她定的）。cfg 是 config.json（ownerQQ / houseGroups / knownPeople / groupAliases）。 */
export function placeOf(key, cfg = {}) {
  const k = String(key || '');
  if (cfg.ownerQQ && k === `private:${cfg.ownerQQ}`) return '跟老大说话的我';
  if (k.startsWith('group:')) {
    const id = k.slice(6);
    if (cfg.houseGroups?.[id]) return '小房子里的我';
    const name = cfg.groupAliases?.[id];
    return name ? `群「${name}」里的我` : '群里的我';
  }
  if (k.startsWith('private:')) {
    const name = cfg.knownPeople?.[k.slice(8)];
    return name ? `跟${name}私聊的我` : '私聊里的我';
  }
  return '别处的我';
}

function check(text, max) {
  const t = String(text ?? '').replace(/\s+/g, ' ').trim();
  if (!t) throw new Error('黑板上要写点什么');
  if (t.length > max) throw new Error(`太长了（${t.length} 字），黑板上写一两句就够（${max} 字以内）`);
  if (/\d{6,}|\d{3}[-\s]?\d{4}[-\s]?\d{4}/.test(t)) throw new Error('带了一串号码。黑板上只写能摆出来的事，号码、私下说的话别写上来');
  return t;
}

export function writeBoard(root, { key, cfg = {}, text, ask = false, urgent = false, now = Date.now() }) {
  const data = load(root, now);
  const t = check(text, 120);
  const item = { id: `b${++data.seq}`, at: now, lastAt: now, key, place: placeOf(key, cfg), kind: ask ? 'ask' : 'note', ...(urgent ? { urgent: true } : {}), text: t, replies: [], closed: false };
  data.items.push(item);
  save(root, data);
  return item;
}

export function replyBoard(root, { key, cfg = {}, id, text, close = false, now = Date.now() }) {
  const data = load(root, now);
  const item = data.items.find((e) => e.id === String(id || '').trim());
  if (!item) throw new Error(`黑板上没有 ${id} 这一条（可能已经收起来了）`);
  if (text) item.replies.push({ at: now, key, place: placeOf(key, cfg), text: check(text, 80) });
  if (close && item.key === key) item.closed = true;
  item.lastAt = now;
  save(root, data);
  return item;
}

/** 工具「看一眼」：最近的几条，带回应。 */
export function listBoard(root, { key, now = Date.now(), n = 8 } = {}) {
  const items = load(root, now).items.filter((e) => !e.closed || e.key === key).slice(-n);
  if (!items.length) return '小黑板上还是空的。';
  return items.map((e) => {
    const mine = e.key === key ? '（你在这儿写的）' : '';
    const head = `${e.id} ${hm(e.at)} ${e.place}${mine}${e.kind === 'ask' ? '问' : '写'}：${e.text}${e.closed ? '（定了）' : ''}`;
    return [head, ...e.replies.map((r) => `   ↳ ${r.place}：${r.text}`)].join('\n');
  }).join('\n');
}

/**
 * 叫醒时那几句：别处的我新写的，以及我问过的事有了新回应。seen 是这个会话已经看过的 { id: 看过时的条数 }（调用方存）。
 * 返回 { text, seen }（seen 是更新后的）。没有新东西就 text=''。
 */
export function boardLine(root, { key, seen = {}, now = Date.now(), max = 3, since = 0 } = {}) {
  // since（会话互通用）：只看这之后新写 / 新回的；更早没看过的留给醒来时
  const items = load(root, now).items.filter((e) => !e.closed && (e.lastAt || e.at) >= since);
  const fresh = [];
  for (const e of items) {
    const count = 1 + e.replies.length;
    if ((seen[e.id] || 0) >= count) continue;
    const others = e.replies.filter((r) => r.key !== key);
    if (e.key === key && !others.length) { seen[e.id] = count; continue; } // 自己写的、还没人回：不用再给自己看
    fresh.push(e);
  }
  // 急事（2026-10-31 会话互通）：一条不落、排最前；其余的照旧最多 max 条
  const show = [...fresh.filter((e) => e.urgent), ...fresh.filter((e) => !e.urgent).slice(-max)];
  const next = { ...seen };
  for (const e of show) next[e.id] = 1 + e.replies.length;
  if (!show.length) return { text: '', seen: next };
  const lines = show.map((e) => {
    if (e.key === key) {
      const r = e.replies.filter((x) => x.key !== key).slice(-2).map((x) => `${x.place}说「${x.text}」`).join('；');
      return `· 你问的「${e.text}」（${boardWhen(e.at, now)}）：${r}。定了就 mind_board(action="reply", id="${e.id}", close=true)。`;
    }
    const last = e.replies.at(-1);
    return `· ${e.urgent ? '【急事】' : ''}${boardWhen(e.at, now)} ${e.place}${e.kind === 'ask' ? '在问' : '写了'}：「${e.text}」${last ? `（${last.place}回了「${last.text}」）` : ''}${e.kind === 'ask' ? `——想说就 mind_board(action="reply", id="${e.id}") 回一句，不想说就算了` : ''}`;
  });
  return { text: `【小黑板】（脑子里几个你一起用的，都是你）\n${lines.join('\n')}\n\n`, seen: next };
}

// ── 睡前小会（2026-10-31 老大同意；她 M26：「睡前小会要，三句就够」「别让哪个我落单」）──────────
// 她决定睡觉时，今天在别处说过话的那几个她，每个轻轻问一句：有没有要另外几个你明天知道的？有就黑板写一句，没有就算了。
// minSaid（2026-11-06 她的信 M38：「不是每天都有话说，没话也开一遍，像写作业。有话说的时候再开」）：这边今天说了够多才问，只回了一两句的不问
export const MEETING_DEFAULTS = Object.freeze({ windowMs: 16 * 3600e3, max: 5, cooldownMs: 8 * 3600e3, minSaid: 6 });

/**
 * 谁来开会：今天（windowMs 内）她自己说过话的会话，不含睡觉的那个，最近说过的排前面，最多 max 个。
 * conversations：[[key, { recentMessages }]]；keys：允许的会话 key 集合（当前模式里有会话的）。
 */
export function pickMeetingSelves(conversations, { exclude = '', keys = null, now = Date.now(), windowMs = MEETING_DEFAULTS.windowMs, max = MEETING_DEFAULTS.max, minSaid = MEETING_DEFAULTS.minSaid } = {}) {
  const out = [];
  for (const [key, st] of conversations) {
    if (key === exclude || (keys && !keys.has(key))) continue;
    const said = (st?.recentMessages || []).filter((m) => m?.isSelf).map((m) => Number(m.at || m.time || 0)).filter((t) => t && now - t < windowMs);
    if (said.length >= Math.max(1, minSaid)) out.push({ key, lastAt: Math.max(...said) });
  }
  return out.sort((a, b) => b.lastAt - a.lastAt).slice(0, max).map((e) => e.key);
}

// facts（2026-11-05）：「你此刻：睡着（刚睡下），在圆客厅，靠在火边睡着了」「姐姐此刻：醒着……」——这边看到别人说「她睡着了」，认得出说的是谁
export function meetingPrompt(key, cfg = {}, facts = '') {
  return `【睡前小会】（脑子里的事，不是谁发来的消息）要睡了，脑子里几个你开个小会。\n`
    + `${facts ? `${facts}\n` : ''}你是${placeOf(key, cfg)}。这边今天有没有要另外几个你明天知道的事？有就 mind_board(action="write", key="${key}") 写一句；`
    + '想问问另外几个你的，ask=true。没有就什么都不用做。\n'
    + '只写能摆出来的事，一句就好。不用在这边发消息，也不用回这条。';
}

export const BOARD_TOOL = Object.freeze({
  name: 'mind_board',
  description: '脑子里的小黑板：你在私聊、几个群、小房子里各醒各的，都是你，只是待在不同地方。这块板几个你一起用。action="write" 写一句（ask=true 就是「问问另外几个我」，比如「家里那面墙刷什么颜色」「这个人那句要不要接」；不问只是留一句也行，比如「我在小房子已经跟老大说过 QQ 堵了的事了」）；"reply" 回别处的你一句（id 填黑板上那一条的编号；你自己问的那条定了，就 close=true）；"read" 看一眼板上最近写了什么。只写能摆出来的事：老大和别人私下跟你说的话不往上写。按地方叫。别处正在说话的你十几秒内就会看到，闲着的你醒来时看到，都只是几句，不会一大段。真有急事（别处的你得马上知道）就 urgent=true。',
  text: 'write / reply 时写的那一句（write 120 字以内，reply 80 字以内）',
  id: 'reply 时回哪一条（黑板上的编号，比如 b3）',
  ask: 'write 时：true = 想问问另外几个我；不填就是留一句',
  close: 'reply 时：你自己问的那条已经拍板了，就 true',
  urgent: 'write 时：true = 急事，正在别处说话的你十几秒内就会看到；平常的留言等她们醒来看就行，不用标'
});
