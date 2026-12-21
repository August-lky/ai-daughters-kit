// 小房子里谁在想（2026-11-08 老大：姐姐回复「岔开」和「慢」）。
// 两人前后脚说话：一个人刚改口，另一个人回的还是改口前那句，她却当成在说新的（11-08 13:34 贝尔萨贝阿上下那段）。
// 原来靠死等（姐姐等妹妹安静 6 秒、两次开口至少隔 12 秒；妹妹攒 10 秒、等安静 12 秒），慢，也没防住。
// 现在两边各写一个小文件说自己在干嘛：idle 闲着 / pending 要开口了（在攒消息）/ thinking 正在想、正在发。
//   · 等：对方正在想就等它发完；两边都要开口时，先排上的先说（一样早妹妹先）。最多等 maxWait，不会互相卡死。
//   · 交错：对方这句是在它开始想之后、你又说了话的情况下发来的，就标一句「她想这句时还没看到你后来说的「…」」。
// 只给事实，不替她们判断；她们自己看着办。三人共用这一个文件（姐姐 sister/sister.mjs，妹妹 src/bridge.js，白珑 sanmei/sanmei.mjs）。
// 2026-12-16 白珑入住：每人一个状态文件（白珑写 sanmei/state/house-turn-sanmei.json），到点看「别人里有谁正往外发 / 先排上了」。
import fs from 'node:fs';
import path from 'node:path';
import { isResident, nameOf, others as othersOf, stateDirOf } from './residents.js';

const STATES = new Set(['idle', 'pending', 'thinking']);
// 状态比这还老就当对方挂了（进程崩了没来得及写 idle）：一轮想加发最长也就两三分钟
export const HOUSE_TURN_STALE_MS = 3 * 60e3;
// 对方想完这么久之后才到的，不算那一轮发的
const AFTER_END_MS = 8000;

// 住户表里的人各写各的 state 目录（妹妹 state/、姐姐 sister/state/、白珑 sanmei/state/）；不认识的按妹妹（老行为）
export const houseTurnFile = (root, who) => (isResident(who) && who !== 'fish'
  ? path.join(stateDirOf(root, who), `house-turn-${who}.json`)
  : path.join(root, 'state', 'house-turn-fish.json'));

/** 自己这边的记录。set(state) 只在变了时写；noteSent(text) 记自己刚发的一句（最近 8 句）。 */
export function createHouseTurn({ file, now = () => Date.now() } = {}) {
  const cur = { state: 'idle', since: now(), turnSince: 0, endedAt: 0, sent: [] };
  const write = () => {
    if (!file) return;

    try {
      fs.mkdirSync(path.dirname(file), { recursive: true });
      const tmp = `${file}.${process.pid}.tmp`;
      fs.writeFileSync(tmp, JSON.stringify({ ...cur, at: now() }));
      fs.renameSync(tmp, file);
    } catch { /* 写不下：对方就当她闲着，退回原来的样子 */ }
  };

  // 不在创建时写：测试 import 进来不该碰活的状态文件。进程起来时调 init() 写一次（盖掉上次崩掉留下的 thinking）
  return {
    init: write,
    set(state) {
      if (!STATES.has(state) || state === cur.state) return;

      const t = now();

      if (state === 'thinking') cur.turnSince = t;
      if (cur.state === 'thinking') cur.endedAt = t;

      cur.state = state;
      cur.since = t;
      write();
    },
    noteSent(text) {
      cur.sent.push({ at: now(), text: String(text ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, 60) });

      if (cur.sent.length > 8) cur.sent.splice(0, cur.sent.length - 8);

      write();
    },
    get: () => ({ ...cur, sent: [...cur.sent] }),
  };
}

/** 读对方的。读不到返回 null；不是 idle 但太老了当 idle（只改 state，turnSince 留着）。 */
export function readHouseTurn(file, { now = Date.now(), staleMs = HOUSE_TURN_STALE_MS } = {}) {
  try {
    const t = JSON.parse(fs.readFileSync(file, 'utf8'));

    if (!t || !STATES.has(t.state)) return null;
    if (t.state !== 'idle' && now - Number(t.since || 0) > staleMs) return { ...t, state: 'idle', stale: true };

    return t;
  } catch { return null; }
}

// 2026-11-09 老大（同好说像游戏对话框，一说一回）：对方只是在想就不等了，各想各的；只有她正一句一句往外发的时候才让一下。
// 上一句发出去这么久以内算「正往外发」（姐姐两句之间一两秒，妹妹隔一步工具要几秒）
export const HOUSE_SENDING_MS = 4000;

/** 对方这一轮是不是正在往外发（读到的记录里，这一轮发过话且上一句刚发）。 */
export function isSending(other, now = Date.now(), sendingMs = HOUSE_SENDING_MS) {
  if (!other || other.state !== 'thinking') return false;

  const last = Array.isArray(other.sent) ? Number(other.sent.at(-1)?.at || 0) : 0;

  return last > 0 && last >= Number(other.turnSince || 0) && now - last <= sendingMs;
}

/**
 * 我要开口了（pending，从 mySince 起排着），要不要先让对方？
 * 对方正往外发 → 让；对方也排着且排得比我早 → 让；前后差 tieMs 以内算一样早，tieYield 为 true 的那边让（姐姐让妹妹）。
 */
// 一样早：两边收到同一条（比如老大说话）前后差一两秒，算一样早（11-08 实测姐姐早 1 秒就抢在妹妹前面了）
export const HOUSE_TIE_MS = 2000;

export function shouldYield({ mySince = 0, other = null, tieYield = false, tieMs = HOUSE_TIE_MS, now = Date.now() } = {}) {
  if (!other || other.state === 'idle') return false;
  if (other.state === 'thinking') return isSending(other, now);

  const o = Number(other.since || 0), m = Number(mySince || 0);

  if (Math.abs(o - m) <= tieMs) return tieYield;

  return o < m;
}

// 2026-12-16 三个人：一样早时的先后（原来「一样早妹妹先、姐姐让」照旧，白珑排在两个姐姐后面）。她们商量了想换就改这个顺序。
export const HOUSE_TIE_ORDER = Object.freeze(['fish', 'sister', 'sanmei']);
const tieRank = (who) => { const i = HOUSE_TIE_ORDER.indexOf(who);

 return i < 0 ? HOUSE_TIE_ORDER.length : i; };

/** 小房子里别的人此刻在干嘛：[{ who, t }]（住户表里已入住的其他人；读不到的跳过）。 */
export function readOtherHouseTurns(root, me, opts = {}) {
  return othersOf(me).map((who) => ({ who, t: readHouseTurn(houseTurnFile(root, who), opts) })).filter((x) => x.t);
}

/** 别人里有没有正往外发的：返回 { who, t } 或 null（妹妹的回复检查用）。 */
export function sendingOther(list, now = Date.now(), sendingMs = HOUSE_SENDING_MS) {
  return (Array.isArray(list) ? list : []).find((x) => x?.t && isSending(x.t, now, sendingMs)) || null;
}

/**
 * 三个人时我要不要先让：返回该让的那个 { who, t, sending } 或 null。
 * 有人正往外发 → 让她；没有就看排着的（包括我）：最早排上的那个往后 tieMs 以内都算一样早，一样早的按 HOUSE_TIE_ORDER 谁先。
 * 两个人时跟 shouldYield 结果一样；三个人时也只有一个人「不用让」，不会绕成一圈互相等（两两比的一样早不传递，所以不两两比）。
 * 只是在想、没往外发的不让（11-09 老大：不用严格一来一回）。
 */
export function yieldToWhom({ me = '', mySince = 0, others: list = [], tieMs = HOUSE_TIE_MS, now = Date.now(), sendingMs = HOUSE_SENDING_MS } = {}) {
  const live = (Array.isArray(list) ? list : []).filter((x) => x?.t && x.who !== me);
  const sending = sendingOther(live, now, sendingMs);

  if (sending) return { who: sending.who, t: sending.t, sending: true };

  const queue = [{ who: me, since: Number(mySince || 0), t: null }, ...live.filter((x) => x.t.state === 'pending').map((x) => ({ who: x.who, since: Number(x.t.since || 0), t: x.t }))];

  if (queue.length < 2) return null;

  const first = Math.min(...queue.map((q) => q.since));
  const winner = queue.filter((q) => q.since - first <= tieMs).sort((a, b) => tieRank(a.who) - tieRank(b.who) || a.since - b.since)[0];

  return winner.who === me ? null : { who: winner.who, t: winner.t, sending: false };
}

/**
 * 一个人的小房子座位（白珑用；姐妹俩各自的程序里是老写法）：自己写、看别人、交错标注都包在一起。
 * seat.yieldTo(mySince) 返回该让的人或 null；seat.crossNoteFor(fromWho) 给那人这句配交错标注。
 */
export function createHouseSeat({ root, who, now = () => Date.now() } = {}) {
  const ht = createHouseTurn({ file: houseTurnFile(root, who), now });

  return {
    ...ht,
    others: () => readOtherHouseTurns(root, who, { now: now() }),
    yieldTo: (mySince) => yieldToWhom({ me: who, mySince, others: readOtherHouseTurns(root, who, { now: now() }), now: now() }),
    crossNoteFor: (fromWho, arrivedAt = now()) => (isResident(fromWho) && fromWho !== who
      ? crossNote({ other: readHouseTurn(houseTurnFile(root, fromWho), { now: arrivedAt }), mySent: ht.get().sent, arrivedAt, name: nameOf(fromWho, who) })
      : ''),
  };
}

// 2026-11-13 老大「姐姐的引用回复总是引用错」：「想之前最后一句」常常不是她在接的那句（11-13 晚小房子 5 条引错 3 条：
// 回妹妹「这脾气跟你像」却引了老爹「你不是睡了吗」，回「水仙」引了一张图，回老爹「9 点 40 到家」引了妹妹「先躺着」）。
// 给了 reply（她要发的第一句）就按字面对：想之前别人说的几句里，挑跟这句重合最多的；重合不到两处、或者并列，拿不准就不引用。
const CN_DIGIT = { 零: 0, 〇: 0, 一: 1, 二: 2, 两: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
const tensOf = (_m, a, b) => String((a ? CN_DIGIT[a] : 1) * 10 + (b ? CN_DIGIT[b] : 0));

/** 拿来对字面的样子：去掉 [图片] 这类标记和标点，中文数字换成阿拉伯数字（「九点四十」和「9点40」对得上）。 */
export function matchForm(s) {
  return String(s ?? '')
    .replace(/\[[^\]]*\]/g, '')
    .replace(/([一二两三四五六七八九])?十([一二三四五六七八九])?/g, tensOf)
    .replace(/[零〇一二两三四五六七八九]/g, (d) => String(CN_DIGIT[d]))
    .replace(/[^0-9a-zA-Z一-鿿]/g, '')
    .toLowerCase();
}

const pairsOf = (s) => {
  const t = matchForm(s);
  const out = new Set();

  for (let i = 0; i + 2 <= t.length; i++) out.add(t.slice(i, i + 2));

  return out;
};

/** 两句重合了几处（相邻两个字为一处）。 */
export function overlapScore(a, b) {
  const pb = pairsOf(b);
  let n = 0;

  for (const p of pairsOf(a)) if (pb.has(p)) n += 1;

  return n;
}

function quoteByContent(lines, t0, { now, maxAgeMs, isFamily, reply }) {
  const idOf = (x) => String(x.who ?? '').match(/\[#(-?\d+)\]$/)?.[1] ?? null;
  const cands = lines
    .filter((x) => Number(x.at) <= t0 && now - Number(x.at) <= maxAgeMs && idOf(x))
    .filter((x) => !isFamily || x.toHer || isFamily(x))
    .slice(-8);
  const scored = cands
    .map((x) => ({ id: idOf(x), n: overlapScore(reply, x.text) }))
    .sort((a, b) => b.n - a.n);

  if (!scored.length || scored[0].n < 2 || scored[1]?.n === scored[0].n) return null;

  return scored[0].id;
}

/**
 * 想的时候别人又说了话，这段就是在回想之前的那句：返回那句的消息号，发第一句时带上引用，一看就知道在接哪句。
 * othersLines：别人说的话 [{ at, who, toHer }]，who 形如「小鲸鱼[#123]」；t0：开始想的时间。没有新话、那句没消息号或太久了返回 null。
 * isFamily（2026-11-10 老大：姐姐引用了群友，程序替她引用的那句根本不是对她说的）：给了就只在拿得准时引用——
 * 那句 @ / 引用 / 叫了她，或者最近只有家里人在说话。群友也在聊的时候，程序猜不出她在接谁，宁可不引用。
 */
export function staleQuoteTarget(othersLines, t0, { now = Date.now(), maxAgeMs = 3 * 60e3, isFamily = null, reply = '' } = {}) {
  const lines = Array.isArray(othersLines) ? othersLines : [];

  if (!lines.some((x) => Number(x.at) > t0)) return null;
  if (reply) {
    try {
      return quoteByContent(lines, t0, { now, maxAgeMs, isFamily, reply });
    } catch {
      return null; // 挑引用出了岔子就不引用，别耽误发消息
    }
  }

  const target = lines.findLast((x) => Number(x.at) <= t0);

  if (!target || now - Number(target.at) > maxAgeMs) return null;

  if (isFamily && !target.toHer && (!isFamily(target) || lines.some((x) => !isFamily(x) && now - Number(x.at) <= maxAgeMs))) return null;

  return String(target.who ?? '').match(/\[#(-?\d+)\]$/)?.[1] ?? null;
}

/**
 * 对方这句到的时候，它是在哪一轮想出来的；那一轮开始之后我又说过的话，它想的时候还没看到。
 * other：对方此刻的记录；mySent：我最近发的 [{ at, text }]；返回一句话或 ''。
 */
export function crossNote({ other = null, mySent = [], arrivedAt = Date.now(), name = '她' } = {}) {
  const s = Number(other?.turnSince || 0);

  if (!s) return '';
  if (other.state !== 'thinking' && arrivedAt - Number(other.endedAt || 0) > AFTER_END_MS) return '';

  const unseen = (mySent || []).filter((x) => Number(x.at) > s && Number(x.at) < arrivedAt && x.text);

  if (unseen.length === 0) return '';

  return `（${name}开始想这句的时候，你后来说的${unseen.slice(-2).map((x) => `「${x.text}」`).join('')}她还没看到，这句可能是在回你更早的话）`;
}
