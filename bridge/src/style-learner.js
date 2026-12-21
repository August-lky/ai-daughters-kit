// 边聊边学「什么情况下，群友会怎么说」（2026-12-06 老爹：「我们家的学的太慢了，说话也没别人的有意思」，要 MaiBot 那种学表达）。
// 思路借 MaiBot（GPL-3.0）的表达学习，代码和提示词自己写的。离线试验：workspace/妈妈/表达学习试验-2026-12-06.md。
//
// 学：scripts/style-learn.mjs（姐姐进程每小时跑一次）读外面群聊的新消息，30 句一批让 DeepSeek 总结，存 state/style-learned.json（两人共用）。
//   只学真人群友：她俩、老爹、别家的 bot 只当上下文；粗口、大人话题、鱼八股词、水话、机器人指令学到了也不要。
//   梗的解释不存、不给她们（模型会猜错意思）——给的是「什么情况下这么说」，这是从真用法里来的。
// 用：src/voice-examples.js 有人跟她说话时，跟范例句同一行后面带三条，一条尽量跟眼下话题沾边，其余按次数轮换。
//   不整表塞（DeepSeek 会照着念，见 workspace/妈妈/口癖/说明.md）。state/style-learned.off 存在就不给。
import fs from 'node:fs';
import path from 'node:path';

export const STYLE_FILE = (root) => path.join(root, 'state', 'style-learned.json');
export const STYLE_OFF = (root) => path.join(root, 'state', 'style-learned.off');
export const LINE = /^- \d\d:\d\d \*\*(.+?)\*\*：(.*)$/;
const SELF = /^(?:小鲸鱼|姐姐|克劳德|克劳德姐姐|妈妈|小克|老爹|老大|爸爸?|爹|主人)$/;
const BOT_NAME = /家的|的鱼|\[ai\]|bot|鱼/i;
// 2026-12-06 老爹「不用这么严格过头」「网络上的这些都没关系，往最大程度解除限制」：粗口、吐槽、大人话题、ghs/涩图/处男这类网络梗都放行；
// 只拦直接要裸照、约炮那种露骨的，和鱼八股腔（去 AI 味）
const CRUDE = /kkp|kkt|约炮|做爱|我认|认我/i;
// 模型自己在「情况」里说了是露骨的，也不要
export const BAD_SITUATION = /露骨|色情/;
const TRIVIAL = /^(?:对的?|是的?|不知道|好的?|行|嗯+|哦+|啊+|草|h+|笑死|[?？!！.。…~～、，,\s]+)$/i;
const META = /引用|复制|原话|照抄|直接(?:回|甩|发|点)|表情|图片|指令/;
export const BATCH = 30;
export const MIN_OTHERS = 10;
export const MAX_ITEMS = 1500;

/** 说话人统计：一天天的群聊文件 → Map(名字 → { n, len, end })。 */
export function speakerStats(texts) {
  const stats = new Map();

  for (const text of texts) {
    for (const raw of text.split(/\r?\n/)) {
      const m = LINE.exec(raw);

      if (!m) continue;

      const s = stats.get(m[1]) || { n: 0, len: 0, end: 0 }, t = m[2].trim();
      s.n += 1; s.len += t.length;

      if (/[。！？]$/.test(t)) s.end += 1;

      stats.set(m[1], s);
    }
  }

  return stats;
}

/** 真人群友：不是自家人、名字不像 bot、说过 20 句以上、句子不长、不总打句号（长句加句号的多半是别家 bot）。 */
export function isPerson(stats, who, notPeople = /$^/) {
  const s = stats.get(who);

  return Boolean(s) && !SELF.test(who) && !notPeople.test(who) && !BOT_NAME.test(who) && s.n >= 20 && s.len / s.n <= 18 && s.end / s.n <= 0.25;
}

/** 一个文件从第 from 行起的消息切成批；返回 { batches: [{ chat, upto }], } upto 是这批用到的行号（下次从这接着）。不够一批的留着下次。 */
export function batchesFrom(text, from, person) {
  const rows = [];

  text.split(/\r?\n/).forEach((raw, i) => {
    if (i < from) return;

    const m = LINE.exec(raw);

    if (m && m[2].trim()) rows.push({ who: m[1], text: m[2].trim().slice(0, 120), line: i });
  });

  const out = [];

  for (let i = 0; i + BATCH <= rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH), names = new Map();
    const lines = part.map((r, j) => {
      if (!person(r.who)) return `[id:${j}] 自己人：${r.text}`;

      if (!names.has(r.who)) names.set(r.who, `群友${String.fromCodePoint(65 + names.size)}`);

      return `[id:${j}] ${names.get(r.who)}：${r.text}`;
    });
    const upto = part.at(-1).line + 1;

    out.push({ chat: part.filter((r) => person(r.who)).length >= MIN_OTHERS ? lines.join('\n') : '', upto });
  }

  return out;
}

export const LEARN_PROMPT = (chat) => `下面是一段 QQ 群聊（群友A、群友B……是不同的人；「自己人」是我们自己和别家的机器人，只当上下文，不要学）：

${chat}

从群友的话里总结他们说话的方式：什么情况下，他们会怎么说。
1. 只看文字，不管表情和图片
2. 不要学「自己人」说的话
3. 不写具体人名、群名、具体东西的名字，要的是能换个场合也用得上的说法
4. 有梗、黑话、抽象话的，一定写进去
5. 只按这段聊天里真出现的总结，别自己编；「对的」「好的」「？」这种谁都会说的不用写

每条写成：情况（不超过 20 字）→ 说法（不超过 20 字，尽量保留原来的句式或词）。一般 3～5 条，最多 8 条；这段聊天要是没什么有意思的说法，可以少写或不写。

只输出 JSON 数组，不要别的：
[{"situation":"…","style":"…","id":"出处那句的 id 数字"}]`;

/** 模型回的一批 → 留得住的 [{ situation, style }]：出处得是群友那句；粗口、大人话题、鱼八股、水话、机器人指令、讲做法的不要。 */
export function keepLearned(items, chat, filters = []) {
  const lines = String(chat).split('\n');

  return (Array.isArray(items) ? items : []).flatMap((it) => {
    const situation = String(it?.situation || '').trim().slice(0, 24), style = String(it?.style || '').trim().slice(0, 24);
    const src = lines.find((l) => l.startsWith(`[id:${String(it?.id ?? '').replace(/\D/g, '')}]`)) || '';
    const bare = style.replace(/[「」"“”]/g, '');

    if (!situation || !bare || !src || /^\[id:\d+\] 自己人/.test(src) || badStyle(situation, bare, src, filters)) return [];

    return [{ situation, style: bare }];
  });
}

/** 水话、机器人指令、讲做法的、粗口、大人话题、鱼八股：不要。过滤看给她的那句说法（原句里有别的话不要紧）；「笑死」是常用的笑，不算大人话题。 */
function badStyle(situation, bare, src, filters) {
  if (TRIVIAL.test(bare) || bare.startsWith('/') || META.test(bare)) return true;

  const checked = bare.replace(/笑死/g, '');

  return BAD_SITUATION.test(situation) || [CRUDE, ...filters].some((re) => re.test(checked));
}

// 第二道：学到的新条目再让模型挑一遍（跟 MaiBot 写入前审一遍一个意思），挑中的（ok=true）才给她们
export const REVIEW_PROMPT = (list) => `下面是从 QQ 群聊里学来的「什么情况 → 怎么说」，要给两个在 QQ 群里聊天、爱玩梗的女孩子参考。挑出值得学的。

值得学：像真人随口说的、有点味道或有网感（梗、抽象话、俏皮或冲一点的句式、口头禅、吐槽、粗口感叹也行），换个场合也能用。宽着挑，有点意思就留。
不要：
- 只有某个游戏、某件事里才用得上的；一点味道都没有的大白话（「为啥」「好的」）
- 像 AI 机器人说的：爱打比方讲道理、文绉绉、一本正经、「我这人……」「……两码事」「……我认」这种腔调
- 露骨的性内容（直接要裸照、约炮那种；网上常见的 ghs、涩图、开车这类玩笑梗不算，可以留）
- 带 @ 某人、引用格式的

${list.map((x, i) => `${i}. ${x.situation} → ${x.style}`).join('\n')}

只输出值得学的编号，JSON 数组，比如 [0,3,7]；一个都不值得就输出 []。`;

/** 还没挑过的条目（最多 max 条，次数多的先挑）。 */
export const unreviewed = (db, max = 40) => (db.items || []).filter((x) => x.ok === undefined).sort((a, b) => b.n - a.n).slice(0, max);

/** 把挑的结果记回去：编号在 keep 里的 ok=true，其余 ok=false。 */
export function applyReview(list, keep) {
  const set = new Set((Array.isArray(keep) ? keep : []).map(Number));

  list.forEach((x, i) => { x.ok = set.has(i); });
}

const keyOf = (style) => style.replace(/[\s，,。.!！?？~～…、（）()]/g, '');

/** 学到的并进库：同一个说法加次数、情况换成最新的；超了上限先丢只见过一次的旧的。 */
export function mergeLearned(db, learned, now) {
  const items = Array.isArray(db?.items) ? db.items : [];
  const byKey = new Map(items.map((x) => [keyOf(x.style), x]));

  for (const l of learned) {
    const k = keyOf(l.style);

    if (!k) continue;

    const old = byKey.get(k);

    if (old) Object.assign(old, { n: (old.n || 1) + 1, last: now, situation: l.situation });
    else { const x = { situation: l.situation, style: l.style, n: 1, first: now, last: now }; items.push(x); byKey.set(k, x); }
  }

  const fresh = items.filter((x) => x.n > 1 || now - x.last < 21 * 864e5);
  fresh.sort((a, b) => (b.n - a.n) || (b.last - a.last));

  return { ...db, items: fresh.slice(0, MAX_ITEMS) };
}

const bigrams = (t) => {
  const c = String(t).match(/[一-鿿]/g) || [], s = new Set();

  for (let i = 0; i + 1 < c.length; i++) s.add(c[i] + c[i + 1]);

  return s;
};

function hash(s) {
  let h = 5381;

  for (const c of String(s)) h = (Math.imul(h, 33) + c.codePointAt(0)) >>> 0;

  return h;
}

/** 跟眼下话题最沾边的一条（情况和说法里的两字词对上最多的）；一条都不沾就是 null。 */
function topicBest(pool, want) {
  let best = null, bestScore = 0;

  if (want.size === 0) return null;

  for (const x of pool) {
    const score = [...bigrams(x.situation + x.style)].filter((b) => want.has(b)).length;

    if (score > bestScore) { best = x; bestScore = score; }
  }

  return best;
}

/** 挑 n 条：一条跟眼下话题沾边（看情况和说法），其余从最近两周学到的里按次数加权轮换。同样的输入结果一样。 */
export function pickStyles(items, topic, seed, n = 3, now = Date.now()) {
  const pool = (Array.isArray(items) ? items : []).filter((x) => x.ok === true && now - (x.last || 0) < 14 * 864e5);

  if (pool.length === 0) return [];

  const best = topicBest(pool, bigrams(topic)), picked = best ? [best] : [];

  // 加权轮换：每条按次数开根号占几格，种子定起点，隔一段取一条
  const slots = pool.flatMap((x) => Array.from({ length: Math.min(5, Math.ceil(Math.sqrt(x.n || 1))) }, () => x));
  const start = hash(seed) % slots.length, step = Math.max(1, Math.floor(slots.length / 7) | 1);

  for (let i = 0; picked.length < n && i < slots.length; i++) {
    const x = slots[(start + i * step) % slots.length];

    if (!picked.includes(x)) picked.push(x);
  }

  return picked.slice(0, n);
}

let cached = { mtime: 0, file: '', items: [] };

/** 读库（有缓存）；关掉了或没有就是 []。 */
export function loadStyles(root) {
  try {
    if (fs.existsSync(STYLE_OFF(root))) return [];

    const file = STYLE_FILE(root), mtime = fs.statSync(file).mtimeMs;

    if (cached.file !== file || cached.mtime !== mtime) cached = { file, mtime, items: JSON.parse(fs.readFileSync(file, 'utf8')).items || [] };

    return cached.items;
  } catch { return []; }
}

/** 给她看的那半行；没有就是空串。 */
export function styleHint(root, { topic = '', seed = '', now = Date.now(), n = 3 } = {}) {
  const got = pickStyles(loadStyles(root), topic, seed, n, now);

  const list = got.map((x) => x.situation + '→' + x.style).join(' ／ ');

  return list ? `群里人这阵子的说法（合适就顺手用，不合适别硬套，一次别用好几个）：${list}` : '';
}
