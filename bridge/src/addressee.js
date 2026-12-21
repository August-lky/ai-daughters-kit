// 群里这批话有多少是找她的（2026-11-06 老大：「她们有时候会接错话，误以为是对方在对自己说」）。
// 11-06 小房子：妹妹对老爹说「手放一会儿再走」，姐姐以为是对她；大群：别人喊「你」是在叫自家的鱼，妹妹接了。
// 程序只给事实：有没有 @、引用或叫她名字。接不接她自己定，所以不写「别接」。真在叫她但没带名字的（比如老爹说「你们」）程序分不出来，这句也只说「可能」。

/** total：这批新消息条数（不算她自己）；toHer：其中 @、引用或叫了她的；toOthers：明着 @ 或引用别人的；quoted：里面有没有 [引用 某人]。返回一句话，全都在找她时是空的。 */
export function directionFact({ total = 0, toHer = 0, toOthers = 0, quoted = false } = {}) {
  if (total <= 0 || toHer >= total) return '';

  const head = toHer > 0
    ? `这 ${total} 条里有 ${toHer} 条 @、引用或叫了你，别的不一定是对你说`
    : `这 ${total} 条没有 @、引用或叫你名字，里面的「你」可能在说别人，看前后是谁在跟谁聊`;
  const named = toOthers > 0 ? `${head}；${toOthers} 条明着 @ 或引用别人` : head; // 2026-11-10 老大：几个人聊起来分不清谁对谁说

  return quoted ? `${named}；[引用 某人] 是在回那个人` : named;
}

/** 这句有没有明着 @ 或引用谁（调用方先排除对她的）。 */
export const pointsElsewhere = (text) => /\[引用 |@\S/.test(String(text ?? ''));

/** 名字算不算在这句里（妹妹那边用，昵称和配置里的叫法）。太短的不算，免得误中。 */
export function namesIn(text, names = []) {
  const t = String(text ?? '').toLowerCase();

  return names.some((n) => { const s = String(n ?? '').trim().toLowerCase();

 return s.length >= 2 && t.includes(s); });
}

// ── 每句标方向（2026-11-11 回测：接错对象少见，主要是三人局抢答——老爹 @ 姐姐问的妹妹先答——和撞名：claude、大肥鱼、这条鱼）。
// 回测报告 workspace/妈妈/回测-接错话-2026-11-11.md。还是只给事实：这句在叫谁、提没提到她、哪个词可能是泛指；不写「别接」。

const PUNCT_AFTER = String.raw`[，,。.！!？?~～：:、\s]`;
const esc = (s) => String(s).replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);
const usable = (names) => [...new Set((names || []).map((n) => String(n ?? '').trim()).filter((n) => n.length >= 2))].sort((a, b) => b.length - a.length);
// 撞名的词：她的名字也是群里的泛称（妹妹：各家的「鱼」；姐姐：别处的 Claude；2026-12-16 白珑：别处的 GPT / ChatGPT）
export const GENERIC_WORDS = Object.freeze({
  fish: /大肥鱼|中肥鱼|小肥鱼|肥鱼|(?<!小)鲸鱼|[这那哪谁]条鱼|[你我他她]家的?鱼|的鱼|鱼鱼/,
  sister: /claude|克劳德/i,
  sanmei: /gpt|codex|openai/i,
});
const GENERIC_HINT = Object.freeze({ fish: '群里也常说别人家的鱼', sister: '群里也常说别处的 Claude', sanmei: '群里也常说别处的 GPT' });

/** 去掉 [引用 …] 和开头的 @ 名字，剩下她自己这句的话。 */
function bodyOf(text, atNames) {
  let t = String(text ?? '').replaceAll(/\[引用[^\]]*\]/g, '').trim();

  for (const n of usable(atNames)) t = t.replaceAll(`@${n}`, ' ');

  return t.replaceAll(/@\S+/g, ' ').trim();
}

/** 句首称呼：名字在开头，后面跟标点 / 空格 / 「你」，或整句就是名字。 */
function callsAtStart(body, names) {
  return usable(names).find((n) => new RegExp(`^${esc(n)}(?:$|${PUNCT_AFTER}|你)`, 'i').test(body)) || '';
}

/** 句中叫她：「……，小鲸鱼你看呢」「那小鲸鱼呢？」——名字后面紧跟「你 / 呢 / 吗 / ？」，或前后都是逗号。 */
function callsInside(body, names) {
  return usable(names).some((n) => new RegExp(String.raw`${esc(n)}[，,\s]*(?:你|呢|吗|？|\?)|[，,]\s*${esc(n)}\s*[，,？?！!]`, 'i').test(body));
}

const NONE = Object.freeze({ to: '', target: '', label: '' });
const YOU = Object.freeze({ to: 'you', target: '', label: '在叫你' });
const has = (body, names) => usable(names).some((n) => body.toLowerCase().includes(n.toLowerCase()));

/** 叫法统一：姐姐的几个别名都写「姐姐」，别的家里人（kin）各写各的第一个叫法，老爹的都写他那个叫法。 */
function canonOf(c, n) {
  for (const list of [c.sib, ...c.kin]) if (list.includes(n)) return list[0];

  return c.owner.includes(n) ? c.owner[0] : n;
}

/** 明着冲别人：@ 谁、引用谁、句首叫谁。大群里正文已经写着「@某人」的不再重复（省 token）；@ 成号码、或换成了叫法的照写；小房子里照写。 */
function towardOther(c) {
  const other = c.atOthers[0] || c.quoteWho || callsAtStart(c.body, [...c.sib, ...c.kin.flat(), ...c.owner, ...c.others.filter((n) => n !== c.speaker)]);

  if (!other) return null;

  const target = canonOf(c, other);
  const plain = !c.house && c.atOthers[0] === other && c.text.includes(`@${other}`);

  return { to: 'other', target, label: plain ? '' : `在跟${target}说` };
}

/** 撞名：她的名字也是群里的泛称（只在大群）。 */
function genericHit(c) {
  const m = c.house ? null : GENERIC_WORDS[c.side]?.exec(c.body);

  return m ? { to: 'generic', target: '', label: `「${m[0]}」${GENERIC_HINT[c.side]}，没 @ 没引用你，不一定是你` } : null;
}

/** 整理入参：缺的给空值，去掉引用和 @ 的正文。 */
const OPT_DEFAULTS = Object.freeze({ text: '', speaker: '', toSelf: false, atOthers: [], quoteWho: '', others: [], side: '', house: false, prev: null });
const NAME_DEFAULTS = Object.freeze({ self: [], sib: [], owner: [], kin: [] });

/** kin：sib 以外的家里人，每人一组叫法（[['三妹', '白珑'], …]）；也收一组平铺的（当成一个人）。空的组去掉。 */
function kinLists(kin) {
  const arr = Array.isArray(kin) ? kin : [];
  const lists = arr.some((x) => Array.isArray(x)) ? arr.map((x) => (Array.isArray(x) ? x : [x])) : [arr];

  return lists.map((l) => l.map((n) => String(n ?? '').trim()).filter(Boolean)).filter((l) => l.length > 0);
}

function contextOf(opts) {
  const given = Object.fromEntries(Object.entries(opts).filter(([, v]) => v !== undefined)); // 传了 undefined 的照样用默认
  const o = { ...OPT_DEFAULTS, now: Date.now(), ...given };
  const n = { ...NAME_DEFAULTS, ...o.names };

  return { ...o, text: String(o.text), ...n, kin: kinLists(n.kin), body: bodyOf(o.text, [...o.atOthers, ...n.self]) };
}

/**
 * 一句群消息在跟谁说。返回 { to, target, label }，to：you 叫她 / other 跟别人 / mention 提到她 / generic 撞名 /
 * follow 小房子里接别人的话 / cont 同一个人接着说 / '' 看不出。label 是给她看的一句，看不出或不用重复时是空的。
 * 入参：text 原文（可带 [引用 …]、@名字）；speaker 说话人；toSelf 真 @ 了她或引用了她；atOthers @ 到的别人（已换成叫法）；
 * quoteWho 引用的别人；names { self, sib, owner, kin } 各自的叫法（第一个是统一用的；kin 可选，sib 以外的家里人每人一组，
 * 传了就认他们的句首称呼、并且小房子不推代词）；others 最近说过话的人（认句首称呼用）；
 * side 'fish' | 'sister' | 'sanmei'；house 是不是小房子；prev 这个群上一句的结果 { speaker, to, target, at }；now。
 */
export function lineDirection(opts = {}) {
  const c = contextOf(opts);

  for (const step of STEPS) {
    const r = step(c);

    if (r) return r;
  }

  return NONE;
}

// 先看明着的（@、引用、称呼），再看撞名、提到她，最后才在小房子里推
const calledAtStart = (c) => (c.toSelf || callsAtStart(c.body, c.self) ? YOU : null);
const calledInside = (c) => (callsInside(c.body, c.self) ? YOU : null);
const mentioned = (c) => (has(c.body, c.self) ? { to: 'mention', target: '', label: '提到你，不一定是在跟你说' } : null);
const inHouse = (fn) => (c) => (c.house ? fn(c) : null);

/**
 * 小房子只有老爹和姐妹俩三个人时，没 @ 没叫名字还能推一推（都写「多半」）。
 * 代词：另一个女儿说的「她」多半是你 → 这句是跟老爹说的（回测：姐姐问老爹「蒜她递的，尝尝咸不咸」，妹妹抢答）；「他」多半是老爹 → 是跟你说的。
 * 2026-12-16 白珑入住：传了 kin（还有别的家里人，小房子四个人）就不推——「她」可能是你也可能是另一位，「他」是老爹但这句可能在跟另一位说（同 sanmei/intake.mjs）。
 */
function pronounGuess(c) {
  const owner = c.owner[0];

  if (!owner || !c.speaker || c.speaker !== c.sib[0] || c.kin.length > 0 || /你们/.test(c.body)) return null;

  const she = /她(?!们)/.test(c.body), he = /他(?!们)/.test(c.body);

  if (she === he) return null;

  return she
    ? { to: 'other', target: owner, label: `多半在跟${owner}说（这句里的「她」多半是你）` }
    : { to: 'you', target: '', label: `多半在跟你说（这句里的「他」多半是${owner}）` };
}

/**
 * 接话：上一句是别人冲这个说话人说的 → 多半在接那人的话。
 * 连着说：同一个人 3 分钟内接着说，对象没换 → 多半还在跟上一句那个人说（回测：姐姐一连几句盯老爹吃饭，妹妹以为说她）；
 * 句子里提到了那个人（「不会吧？姐姐用量到上限了？」）是在说她，不是在跟她说，不算。
 */
const agoOf = (c) => (c.prev ? c.now - Number(c.prev.at || 0) : Infinity);

function followGuess(c) {
  const p = c.prev;

  if (agoOf(c) > 10 * 60e3 || p.to !== 'other' || p.target !== c.speaker || p.speaker === c.speaker) return null;

  return { to: 'follow', target: p.speaker, label: `多半在接${p.speaker}的话` };
}

function contGuess(c) {
  const p = c.prev;

  if (agoOf(c) > 3 * 60e3 || p.speaker !== c.speaker) return null;
  if (['other', 'follow', 'cont'].includes(p.to) && p.target && !c.body.includes(p.target)) return { to: 'cont', target: p.target, label: `多半还在跟${p.target}说` };

  return p.to === 'you' ? { to: 'you', target: '', label: '多半还在跟你说' } : null;
}

const STEPS = Object.freeze([calledAtStart, towardOther, calledInside, genericHit, mentioned, inHouse(pronounGuess), inHouse(followGuess), inHouse(contGuess)]);

