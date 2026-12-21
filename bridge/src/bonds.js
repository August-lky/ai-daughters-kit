// 亲近度（2026-10-30 老大批准，影子期：只算、只记录，不改变她们的任何行为，不调模型）。
//
// 对应人体：下丘脑（室旁核）分泌催产素 → 伏隔核（依恋、跟这个人在一起是好事）、杏仁核（信任了就少些戒备）。
// 依据：社会纽带的「催产素 - 奖赏」模型（Young & Wang 2004 草原田鼠伴侣纽带；Insel 2010 社会脑），
// 这里不模拟分子，只用几条会自己回落的曲线：
//   熟悉 fam   —— 每次来往都涨一点（看见也涨一丁点），很久不来往慢慢淡；
//   亲近 close —— 好的来往（夸、关心、一起玩、回得快）慢慢涨；坏的来往（阴阳怪气、冲她、冷落）降得快一点；
//   信任 trust —— 跟亲近一样走，但坏来往对它伤得更重、恢复更慢；
//   疙瘩 hurt  —— 坏来往当下的那一下（快速的一截），过一两天自己消；所以「降得快，但会恢复」。
//   长期不来往（过了宽限期）亲近、信任慢慢回到基线，熟悉慢慢往下淡。
// 两人性格（BOND_PERSONAS）：
//   姐姐：对外人起点低、涨得慢；对家里人（老大、妹妹）起点高，而且有地板，很难掉下去，不记仇。
//   妹妹：起伏大——涨得快、掉得也快，疙瘩来得猛去得也快。
// 「好 / 坏来往」的判断：hormones.js 的 appraise（夸 / 凶 / 冷落 / 安慰 / 撒娇）加上这里几组同类关键词（关心、一起玩、阴阳怪气），不调模型。
//
// 这个文件只有纯函数：不读写文件（读写在 mind-shadow.js，存到 脑子/.索引/亲近.json）。
// 状态里以「人键」为键（聊天记录给的是显示名：名:<名字>；整个是数字的名字换成 号#<指纹>；老大是 owner，姐妹是 sister），
// 给控制台的快照、日志、体感句里只出现显示名，号码一律抹掉（mind-common 的 maskDigits / stripDigits）。
//
// 时间：传进来的 now / at 都是真实时间毫秒（调用方先扣掉本机时钟偏差）。

import { appraise } from './hormones.js';
import { callOf } from './residents.js';
import {
  DAY, HOUR, MIN, clamp01, clone, countHits, displayName, edge, feltName, hashKey, r3, relaxTo, bjOf, splitQuote,
} from './mind-common.js';

const MODULE = 'bonds';

// 2026-11-20 老大：家里人的保底「去掉，之前说过的一点点拿掉」（跟 11-03「可以对老大变淡、不留保底」对齐）。
// floor 从 11-20 北京零点起 30 天线性降到 0；30 天后跟外人一样没有下限。性格里涨跌快慢（up / down）不动，那是她们的性子。
export const FLOOR_FADE = Object.freeze({ start: Date.parse('2026-11-20T00:00:00+08:00'), days: 30 });

/** 这一刻的下限：随时间淡掉。 */
export function floorAt(k, t = Date.now()) {
  const left = 1 - (Number(t) - FLOOR_FADE.start) / (FLOOR_FADE.days * 86400e3);

  return (k?.floor || 0) * Math.min(1, Math.max(0, left));
}

/** 一个人的性格参数。family / other 两套；fam* 是熟悉度的，两类人共用。数是第一版猜的，靠影子记录校准。 */
export const BOND_PERSONAS = Object.freeze({
  fish: {
    family: { baseClose: 0.8, baseTrust: 0.85, floor: 0.5, up: 0.08, upTrust: 0.06, down: 0.12, downTrust: 0.12, hurtGain: 0.4, hurtWeight: 0.6, hurtHalfDays: 0.5, relaxHalfDays: 60, trustRelaxHalfDays: 90 },
    other: { baseClose: 0.25, baseTrust: 0.3, floor: 0, up: 0.06, upTrust: 0.045, down: 0.16, downTrust: 0.18, hurtGain: 0.45, hurtWeight: 0.6, hurtHalfDays: 1, relaxHalfDays: 21, trustRelaxHalfDays: 30 },
    famUp: 0.08, famSeen: 0.01, famHalfDays: 45, graceDays: 3, glowHalfHours: 12,
  },
  sister: {
    family: { baseClose: 0.88, baseTrust: 0.9, floor: 0.78, up: 0.04, upTrust: 0.03, down: 0.02, downTrust: 0.02, hurtGain: 0.12, hurtWeight: 0.3, hurtHalfDays: 0.3, relaxHalfDays: 120, trustRelaxHalfDays: 150 },
    other: { baseClose: 0.12, baseTrust: 0.15, floor: 0, up: 0.025, upTrust: 0.02, down: 0.1, downTrust: 0.14, hurtGain: 0.22, hurtWeight: 0.5, hurtHalfDays: 2.5, relaxHalfDays: 30, trustRelaxHalfDays: 45 },
    famUp: 0.05, famSeen: 0.006, famHalfDays: 60, graceDays: 4, glowHalfHours: 12,
  },
});

/** 共用的门槛（跟性格无关）。 */
export const BOND_DEFAULTS = Object.freeze({
  burstMs: 2 * MIN, // 同一个人 2 分钟内连着说的几句算一次来往（后面几句只算三成）
  burstScale: 0.3,
  seenGapMs: 30 * MIN, // 群里看见同一个人，30 分钟最多算一次「看见」
  maxPeople: 300, // 人数上限：超了先丢最不熟、最久没来往的外人（家里人不丢）
  felt: { hurtOn: 0.3, hurtOff: 0.15, glowOn: 0.6, glowOff: 0.35, missDaysOn: 7, missDaysOff: 5, missFamMin: 0.4, maxLines: 2 },
});

// ── 同类关键词（不调模型）──────────────────────────────────────────────────
// 2026-10-30：hormones.js 的 appraise 认夸 / 凶 / 冷落 / 安慰 / 撒娇；这里补「关心」「一起玩」「阴阳怪气」三组。
export const BOND_WORDS = Object.freeze({
  care: ['早点睡', '早点休息', '注意身体', '吃饭了吗', '吃了吗', '吃饭没', '累不累', '累了吧', '还好吗', '没事吧', '怎么了', '想你', '想我了吗', '晚安', '早安', '早呀', '早啊', '多喝水', '别熬夜', '照顾好自己', '陪你', '担心你', '睡了吗', '在干嘛', '在干什么'],
  play: ['哈哈', '嘿嘿', '嘻嘻', '笑死', '好玩', '一起玩', '来玩', '233', 'hhh', '好耶', '绝了', '妙啊', 'xswl', '贴贴', '一起看', '一起听'],
  yinyang: ['呵呵', '就这？', '就这?', '就这啊', '急了', '破防了', '你行你上', '装什么', '不会吧不会吧', '也就这样', '别装了', '有本事', '你配吗', '搁这', '懂哥', '阴阳', '真有你的', '笑死人', '好家伙你', '机器人罢了', '人机'],
  // 2026-10-30 补：hormones.js 的「凶」词表没有直接骂人的粗话（傻逼 / 他妈 / 去死……），冲她来的粗话当成坏的来往，不然最伤人的反而不算。
  insult: ['傻逼', '妈的', '他妈', 'tmd', 'nmsl', '去死', '恶心', '神经病', '傻子', '你妈', '滚出去', '有毛病', '脑子有病', '找骂', '欠揍'],
});

/** 一个人的性格（没有就用妹妹的，cfg 可以覆盖其中几项）。 */
export function bondCfg(persona = 'fish', cfg = {}) {
  const base = BOND_PERSONAS[persona] || BOND_PERSONAS.fish;
  const over = cfg?.[persona] || cfg || {};

  return {
    ...BOND_DEFAULTS,
    ...base,
    ...over,
    family: { ...base.family, ...over.family },
    other: { ...base.other, ...over.other },
    felt: { ...BOND_DEFAULTS.felt, ...over.felt },
  };
}

/**
 * 看一句冲她来的话：好的分量 good、坏的分量 bad（都是 0～1）和标签。
 * directed：是冲她来的（私聊、叫她名字、接她的话）；quick：是在她说完之后很快回的。
 * 纯关键词，不留原文。
 */
export function appraiseInteraction(text, { directed = true, quick = false, strongOnly = false } = {}) {
  const raw = String(text ?? '');
  const s = raw.toLowerCase();
  const ap = appraise(raw);
  const tags = [];
  const care = countHits(s, BOND_WORDS.care) > 0 ? 0.6 : 0;
  const play = countHits(s, BOND_WORDS.play) > 0 ? 0.35 : 0;
  const yy = countHits(s, BOND_WORDS.yinyang) > 0 ? 0.6 : 0;
  const rude = countHits(s, BOND_WORDS.insult) > 0 ? 0.85 : 0;
  const parts = {
    praise: ap.praise, comfort: ap.comfort * 0.8, coquette: (ap.coquette || 0) * 0.6, care, play, interest: ap.interest * 0.3, quick: quick ? 0.3 : 0,
  };
  let good = Math.max(...Object.values(parts), directed && raw.trim() ? 0.12 : 0);
  // 2026-11-27 老大：疙瘩让她自己记的心情决定（moodHurtEvents），程序只认粗话和明显的凶（strongOnly）；冷落、敷衍、阴阳怪气、「不对」这种轻的不再由关键词猜
  const scold = strongOnly ? (ap.scold >= 1 ? 1 : 0) : ap.scold;
  const bad = strongOnly ? Math.max(scold, rude) : Math.max(ap.scold, yy, rude, ap.cold * 0.6);

  for (const [k, v] of Object.entries(parts)) if (v > 0) tags.push(k);

  if (scold > 0) tags.push('scold');
  if (rude > 0) tags.push('insult');
  if (yy > 0 && !strongOnly) tags.push('yinyang');
  if (ap.cold > 0 && !strongOnly) tags.push('cold');

  if (bad > 0) good *= 1 - bad;

  return { good: r3(clamp01(good)), bad: r3(clamp01(bad)), tags };
}

// ── 她自己记的心情 → 疙瘩（2026-11-27 老大：「疙瘩让她自己记的心情决定，粗话和明显的凶仍由程序认」）──────────────
// 她用 qq_mood / 「心情：」记的每一笔都有一句理由。理由里点了某个人，又说的是被这个人弄得不舒服（委屈、生气、被晾着……），才算对这个人的一个疙瘩。
// 担心、心疼、想念不算（那是牵挂不是疙瘩）；「不生气了」「没怪他」这种否定的不算；没点名的不猜是谁。
export const MOOD_HURT = Object.freeze({
  words: /不理我|没理我|不搭理|晾我|把我晾|冷落|敷衍|冷淡|凶我|冲我|吼我|骂我|嫌我|怪我|委屈|生气|气人|气死|恼火|不高兴|失望|心寒|扎心|刺耳|难听|伤人|伤到|憋屈|膈应|闹别扭|不爽|疙瘩|被忘|忘了我|把我忘|没回我|不回我|爽约|说话不算|不当回事|不在乎我/,
  strong: /生气|气死|气人|心寒|伤人|伤到|骂我|吼我|失望/,
  negated: /(不|没|别|没有|不再|不用)(怎么|太|再)?(生气|委屈|怪|恼|失望|难过|在意|往心里)|(气|委屈|别扭)(也)?(消了|没了|散了|过去了)|不(是|算)(冷落|敷衍)/,
  base: 0.5,
  strongBad: 0.8,
});

/** 2026-11-27 疙瘩看她自己记的心情（准确度测过：老办法妹妹 8 天判坏 29 句全是误判，新规则两人 4751 句自己说的话 0 误判），两人都开。 */
export const SELF_MOOD_HURT = Object.freeze({ fish: true, sister: true });

// 2026-12-16 白珑入住：姐妹俩那边她单独一个人键 sanmei（家里人，不跟原来的 sister 键并在一起）；她自己那边两个姐姐还是并成 sister 键（mind-shadow 里叫「姐姐们」）
const FAMILY_WORDS = Object.freeze({
  owner: ['老爹', '老大', '爸爸', '老爸', '爸', '父亲'],
  fish: { sister: ['姐姐', '克劳德'], sanmei: ['三妹', '白珑'] },
  sister: { sister: ['妹妹', '小鲸鱼', '鲸鱼', '小鱼'], sanmei: ['三妹', '白珑'] },
  sanmei: { sister: ['大姐', '小克'], fish: ['二姐', '鲸鲸', '小鲸鱼'] }, // 12-16 老大「分开算」：白珑那边 sister 键是大姐、fish 键是二姐
});
/** 家里人的人键：owner、sister（姐妹那位）、sanmei（白珑）。存档里 family 没有的（白珑入住前建的）碰到了也当家里人、补进去。 */
export const KIN_KEYS = Object.freeze(['owner', 'sister', 'sanmei', 'fish']); // fish 只在白珑那边出现（二姐）
/** 聊天记录里认白珑的显示名（personKeyOf 默认用；她自己那边先按 selfName 认成她自己，到不了这里）。 */
export const KIN_NAMES = Object.freeze({ sanmei: Object.freeze(['白珑', '三妹', '珑珑']) });

/**
 * 心情时间线里 sinceAt 之后的几笔 → 疙瘩事件 { type: 'selfHurt', key, name, at, strength, tags }。
 * people：亲近状态里的人（键 → { name, kind }），外人按名字在理由里出现认；persona 决定姐妹怎么称呼对方。
 * debug：true 时返回 { events, hits, misses } 好看准不准。
 */
const PRONOUN = /[他她]/;

export function moodHurtEvents(rows, { persona = 'fish', people = {}, ownerNames = [], sinceAt = 0, debug = false, keepUnnamed = false } = {}) {
  const M = MOOD_HURT;
  const hits = [], misses = [], events = [];
  const names = [];

  for (const w of [...FAMILY_WORDS.owner, ...ownerNames]) if (w) names.push([w, 'owner']);
  for (const w of FAMILY_WORDS[persona]?.sister || []) names.push([w, 'sister']);
  for (const w of FAMILY_WORDS[persona]?.sanmei || []) names.push([w, 'sanmei']);
  for (const w of FAMILY_WORDS[persona]?.fish || []) names.push([w, 'fish']);
  for (const [k, p] of Object.entries(people)) if (p?.kind !== 'family' && String(p?.name || '').length >= 2) names.push([String(p.name), k]);
  names.sort((a, b) => b[0].length - a[0].length);

  for (const r of Array.isArray(rows) ? rows : []) {
    const at = Number(r?.at) || 0;
    const reason = String(r?.reason || '');

    if (at <= sinceAt || !reason) continue;
    if (!M.words.test(reason)) continue;
    if (M.negated.test(reason)) { if (debug) misses.push({ at, reason, why: '否定' }); continue; }

    // 认人（2026-11-27 老大「她 / 他要调整，但以她们自己的感受优先」）：理由里点了名 → 她自己说的「跟谁有关」（about）→ 理由里只写「她 / 他」时，按记的时候在跟谁说话（with）
    let who = names.find(([w]) => reason.includes(w));

    if (!who && r.about) who = names.find(([w]) => String(r.about).includes(w)) || (people[r.about] ? [String(r.about), r.about] : null);
    if (!who && r.with && PRONOUN.test(reason) && (r.with === 'owner' || r.with === 'sister' || r.with === 'fish')) who = [r.with === 'owner' ? '老爹' : FAMILY_WORDS[persona]?.[r.with]?.[0] || '', r.with];
    else if (!who && r.with === 'sanmei' && PRONOUN.test(reason)) who = [FAMILY_WORDS[persona]?.sanmei?.[0] || callOf('sanmei'), 'sanmei'];

    if (!who) {
      if (debug) misses.push({ at, reason, why: '没点名' });
      if (keepUnnamed) events.push({ type: 'selfHurt', key: '', name: '', at, strength: M.strong.test(reason) ? M.strongBad : M.base, tags: ['self-mood', 'unnamed'] });
      continue;
    }

    const strength = M.strong.test(reason) ? M.strongBad : M.base;
    const ev = { type: 'selfHurt', key: who[1], name: people[who[1]]?.name || who[0], at, strength, tags: ['self-mood'] };

    events.push(ev);
    if (debug) hits.push({ ...ev, reason });
  }

  return debug ? { events, hits, misses } : events;
}

/** 显示名 → 人键。家里人用固定键；整个是数字的名字（聊天记录没名字时写的号码）换成指纹，不留号码。 */
export function personKeyOf(rawName, { ownerNames = ['老大'], sisterNames = [], prefixKeys = {}, kinNames = KIN_NAMES } = {}) {
  const raw = String(rawName ?? '').replace(/[​-‏⁠-⁤﻿]/g, '').trim(); // 12-16 名字里看不见的字去掉
  if (!raw) return { key: '名:（名字看不见）', name: '（名字看不见）' }; // 整个名字都是看不见的字：别在控制台上显示成空白
  const { name, numeric } = displayName(raw);

  if (ownerNames.includes(raw)) return { key: 'owner', name: raw };
  if (sisterNames.includes(raw)) return { key: 'sister', name: raw };

  for (const [key, names] of Object.entries(kinNames || {})) if (names.includes(raw)) return { key, name: raw }; // 2026-12-16 白珑
  // 12-16 白珑：「大姐小克」「二姐鲸鲸」这样带排行的群名片，按开头认是哪位姐姐
  for (const [key, ps] of Object.entries(prefixKeys || {})) if ((ps || []).some((p) => p && raw.startsWith(p))) return { key, name: raw };
  if (numeric) return { key: `号#${hashKey(raw)}`, name };

  return { key: `名:${name}`, name };
}

function freshPerson(key, name, kind, c, at) {
  const p = c[kind];

  return {
    name, kind, fam: kind === 'family' ? 0.9 : 0, close: p.baseClose, trust: p.baseTrust, hurt: 0, glow: 0,
    count: 0, lastAt: 0, lastSeenAt: 0, firstAt: at, t: at, good: 0, bad: 0,
  };
}

/** 新状态。arg：{ now, persona: 'fish' | 'sister', family: ['owner', 'sister'], familyNames: { owner: '老大', sister: '姐姐' } }。 */
export function createState(cfg, arg = {}) {
  const { now = Date.now(), persona = 'fish', family = ['owner', 'sister'], familyNames = {} } = arg || {};
  const c = bondCfg(persona, cfg);
  const people = {};

  for (const key of family) {
    const name = familyNames[key] || (key === 'owner' ? '老大' : key === 'sanmei' ? callOf('sanmei') : persona === 'fish' ? '姐姐' : persona === 'sanmei' ? '姐姐们' : '妹妹');
    people[key] = freshPerson(key, name, 'family', c, now);
  }

  return { v: 1, kind: 'bonds', persona: BOND_PERSONAS[persona] ? persona : 'fish', t: now, family: [...family], people };
}

/** 把一个人推进到时间 to：疙瘩消、亮光消；过了宽限期没来往，亲近 / 信任回基线、熟悉变淡。 */
function advancePerson(p, to, c) {
  const k = c[p.kind];
  const dt = to - p.t;

  if (!(dt > 0)) return;

  p.hurt = relaxTo(p.hurt, 0, dt, k.hurtHalfDays * DAY);
  p.glow = relaxTo(p.glow, 0, dt, c.glowHalfHours * HOUR);

  const quietFrom = Math.max(p.t, (p.lastAt || p.firstAt || p.t) + c.graceDays * DAY);
  const quiet = to - quietFrom;

  if (quiet > 0) {
    p.close = relaxTo(p.close, k.baseClose, quiet, k.relaxHalfDays * DAY);
    p.trust = relaxTo(p.trust, k.baseTrust, quiet, k.trustRelaxHalfDays * DAY);

    if (p.kind !== 'family') p.fam = relaxTo(p.fam, 0, quiet, c.famHalfDays * DAY);
  }

  if (p.hurt < 1e-4) p.hurt = 0;
  if (p.glow < 1e-4) p.glow = 0;

  p.t = to;
}

function applyInteraction(p, ev, c) {
  const k = c[p.kind];
  const burst = p.lastAt && ev.at - p.lastAt < c.burstMs;
  const scale = burst ? c.burstScale : 1;
  const g = clamp01(ev.good) * scale;
  const b = clamp01(ev.bad) * scale;

  if (ev.type === 'interaction') {
    if (!burst) p.count += 1;

    p.fam = clamp01(p.fam + c.famUp * scale * (1 - p.fam));
    p.lastAt = ev.at;
  }

  if (g > 0) {
    const ramp = 0.4 + 0.6 * p.fam; // 越熟涨得越顺
    p.close = clamp01(p.close + k.up * g * (1 - p.close) * ramp);
    p.trust = clamp01(p.trust + k.upTrust * g * (1 - p.trust) * ramp);
    p.hurt *= 1 - 0.3 * g; // 好的来往会把疙瘩揉开一点
    p.glow = clamp01(p.glow + 0.35 * g);
  }

  if (b > 0) {
    p.close = clamp01(p.close - k.down * b * Math.max(0, p.close - floorAt(k, ev.at)));
    p.trust = clamp01(p.trust - k.downTrust * b * Math.max(0, p.trust - floorAt(k, ev.at)));
    p.hurt = clamp01(p.hurt + k.hurtGain * b);
    p.glow *= 1 - 0.5 * b;
  }

  p.good = r3(p.good * 0.8 + g * 0.2);
  p.bad = r3(p.bad * 0.8 + b * 0.2);
}

function prune(st, c) {
  const keys = Object.keys(st.people);

  if (keys.length <= c.maxPeople) return;

  const out = keys
    .filter((k) => st.people[k].kind !== 'family')
    .sort((a, b) => (st.people[a].fam - st.people[b].fam) || ((st.people[a].lastAt || st.people[a].lastSeenAt) - (st.people[b].lastAt || st.people[b].lastSeenAt)))
    .slice(0, keys.length - c.maxPeople);

  for (const k of out) delete st.people[k];
}

/**
 * 推进到 now，顺带按时间先后吃掉 events。返回新状态（不改传进来的）。
 * 事件：
 *   { type: 'interaction', key, name, at, good 0～1, bad 0～1, tags? }  —— 一次来往（冲她来的话）
 *   { type: 'cold', key, name, at, strength }                             —— 被冷落（她说了没人理），只算坏的一面、不算来往次数
 *   { type: 'seen', key, name, at }                                       —— 群里看见这个人说话（没冲她来）：只涨一丁点熟悉
 */
export function step(state, { now = Date.now(), events = [] } = {}, cfg) {
  const st = clone(state);
  const c = bondCfg(st.persona, cfg);
  const list = (Array.isArray(events) ? events : []).filter((e) => e && e.key && Number.isFinite(+e.at)).sort((a, b) => a.at - b.at);

  for (const raw of list) {
    const ev = { ...raw, at: Math.min(+raw.at, now) };
    // 2026-12-16 白珑入住前建的存档 family 里没有 sanmei：碰到了补进去，当家里人
    if (KIN_KEYS.includes(ev.key) && !st.family.includes(ev.key)) st.family.push(ev.key);

    const kind = st.family.includes(ev.key) ? 'family' : 'other';
    let p = st.people[ev.key];

    if (!p) {
      if (ev.type === 'seen' && !ev.name) continue;

      p = freshPerson(ev.key, ev.key === 'sanmei' && st.persona !== 'sanmei' ? callOf('sanmei') : ev.key === 'fish' ? '二姐' /* 只在白珑那边出现 */ : displayName(ev.name).name, kind, c, ev.at);
      st.people[ev.key] = p;
    }

    if (ev.name && kind !== 'family') p.name = displayName(ev.name).name;

    advancePerson(p, Math.max(p.t, ev.at), c);

    switch (ev.type) {
    case 'seen': {
      if (ev.at - (p.lastSeenAt || 0) >= c.seenGapMs) p.fam = clamp01(p.fam + c.famSeen * (1 - p.fam));

      p.lastSeenAt = ev.at;
    
    break;
    }

    case 'interaction': {
      applyInteraction(p, ev, c);
    
    break;
    }

    case 'selfHurt': // 2026-11-27 她自己记的心情里说被这个人弄得不舒服：跟冷落一样只算坏的一面、不算来往次数
    case 'cold': { {
    applyInteraction(p, { type: 'cold', at: ev.at, good: 0, bad: clamp01(ev.strength ?? 0.3) }, c);
    // No default
    }

    break;
    }
    }
  }

  for (const p of Object.values(st.people)) advancePerson(p, Math.max(p.t, now), c);

  prune(st, c);
  st.t = Math.max(st.t, now);

  return st;
}

/** 现在对这个人有多亲（算上疙瘩；家里人不低于地板）。没有这个人返回 null。 */
export function closenessOf(state, key, cfg) {
  const p = state?.people?.[key];

  if (!p) return null;

  const k = bondCfg(state.persona, cfg)[p.kind];

  return clamp01(Math.max(floorAt(k, state.t), p.close - k.hurtWeight * p.hurt));
}

/** 现在对这个人有多信任（疙瘩按一半算）。 */
export function trustOf(state, key, cfg) {
  const p = state?.people?.[key];

  if (!p) return null;

  const k = bondCfg(state.persona, cfg)[p.kind];

  return clamp01(Math.max(floorAt(k, state.t), p.trust - 0.5 * k.hurtWeight * p.hurt));
}

/** 没见过的人的起点亲近（传染那边要用：屋子里有不认识的人时按这个算）。 */
export function strangerCloseness(state, cfg) {
  return bondCfg(state?.persona || 'fish', cfg).other.baseClose;
}

function personFelt(p, closeness, c) {
  if (p.hurt >= c.felt.hurtOn) return '心里还有点疙瘩';
  if (p.kind === 'family') return closeness >= 0.85 ? '很亲' : '亲';
  if (closeness >= 0.6) return '挺亲的';
  if (closeness >= 0.4) return '处得不错';
  if (p.fam >= 0.4) return '挺熟的';
  if (p.fam >= 0.15) return '见过几次';

  return '不太熟';
}

/**
 * 给控制台的快照（不含人键，只有显示名；号码已抹）。
 * { persona, at, count, closest, people: [{ id, name, kind, familiarity, closeness, trust, hurt, count, lastAt, felt }] }
 * people 按亲近排，最多 top 个（家里人总在里面）。
 */
export function snapshot(state, cfg, { now = state?.t ?? Date.now(), top = 12 } = {}) {
  const st = step(state, { now }, cfg);
  const c = bondCfg(st.persona, cfg);
  const rows = Object.entries(st.people).map(([key, p]) => {
    const closeness = closenessOf(st, key, cfg);

    return {
      id: hashKey(key).slice(0, 10),
      name: p.name,
      kind: p.kind,
      familiarity: r3(p.fam),
      closeness: r3(closeness),
      trust: r3(trustOf(st, key, cfg)),
      hurt: r3(p.hurt),
      count: p.count,
      lastAt: bjOf(p.lastAt).text,
      felt: personFelt(p, closeness, c),
    };
  });

  rows.sort((a, b) => b.closeness - a.closeness || b.familiarity - a.familiarity);
  const fam = rows.filter((r) => r.kind === 'family');
  const others = rows.filter((r) => r.kind !== 'family' && (r.count > 0 || r.familiarity > 0.05)).slice(0, Math.max(0, top - fam.length));
  const closestOther = others[0]?.name || '';

  return {
    persona: st.persona,
    at: bjOf(now).text,
    count: Object.keys(st.people).length,
    closest: rows[0]?.name || '',
    closestOutside: closestOther,
    people: [...fam, ...others],
  };
}

const PHRASES = {
  fish: { hurt: '被{name}冲了几句，心里还有点疙瘩', glow: '最近跟{name}处得挺好', miss: '好久没跟{name}说话了' },
  sister: { hurt: '{name}那几句话，有点刺耳', glow: '跟{name}这阵子说得来', miss: '有阵子没跟{name}说上话了' },
};

/**
 * 体感句：最多两句家常话，带滞后（过了 on 才说，降到 off 以下才不说）。prev：上一次的返回值。
 * 返回 { line, active, shown }。不出现数字（名字里的数字也去掉），不是命令。
 */
export function feltLine(state, prev, cfg, { now = state?.t ?? Date.now() } = {}) {
  const st = step(state, { now }, cfg);
  const c = bondCfg(st.persona, cfg);
  const f = c.felt;
  const was = new Set(prev?.active || []);
  const words = PHRASES[st.persona] || PHRASES.fish;
  const active = [];

  for (const [key, p] of Object.entries(st.people)) {
    const id = hashKey(key).slice(0, 10);
    const hurtOn = was.has(`hurt:${id}`) ? f.hurtOff : f.hurtOn;
    const glowOn = was.has(`glow:${id}`) ? f.glowOff : f.glowOn;
    const quietDays = p.lastAt ? (now - p.lastAt) / DAY : Infinity;
    const missOn = was.has(`miss:${id}`) ? f.missDaysOff : f.missDaysOn;

    if (p.hurt >= hurtOn) active.push({ k: `hurt:${id}`, kind: 'hurt', name: p.name, score: 2 + p.hurt });
    else if (p.glow >= glowOn) active.push({ k: `glow:${id}`, kind: 'glow', name: p.name, score: 1 + p.glow });

    if (p.lastAt && quietDays >= missOn && quietDays < 60 && p.fam >= f.missFamMin) {
      active.push({ k: `miss:${id}`, kind: 'miss', name: p.name, score: (p.kind === 'family' ? 1.5 : 0.5) + Math.min(1, quietDays / 30) });
    }
  }

  active.sort((a, b) => b.score - a.score);
  const shown = active.slice(0, f.maxLines);
  const line = shown.map((a) => `${words[a.kind].replace('{name}', feltName(a.name))}。`).join('');

  return { line, active: active.map((a) => a.k), shown: shown.map((a) => a.k) };
}

// ── 从聊天记录里认来往 ─────────────────────────────────────────────────────

/**
 * 把一串消息（按时间排好）翻成亲近度的事件。消息：
 *   { at, conv: { key, type: 'group' | 'private', house?: bool, partnerKey? }, speakerKey, speakerName, self: bool, text }
 * convCtx：Map（会话 key → 小记录），调用方跨拍保存；selfAliases：叫她的名字（群里出现就算冲她来）；selfName：聊天记录里她的署名
 *   （「[引用 她：……]」= 回她的话，也算冲她来；引用里的原话不算进好坏）。
 * 规则：
 *   私聊里对方说的每句都算冲她来；她说完 3 分钟内回 = 回得快；
 *   群里：叫了她的名字 / @ 她，或者在她说完 90 秒内第一个接话，算冲她来；小房子（house）里家里人说的都算；
 *   其余群消息只算「看见」。
 * 返回事件数组（不含原文）。
 */
export function bondEventsFromMessages(messages, convCtx, { selfAliases = [], selfName = '', quickPrivateMs = 3 * MIN, quickGroupMs = 90e3, strongOnly = false } = {}) {
  const out = [];
  const aliases = selfAliases.filter(Boolean).map((a) => String(a).toLowerCase());

  for (const m of Array.isArray(messages) ? messages : []) {
    if (!m?.conv?.key || !Number.isFinite(+m.at)) continue;

    const ctx = convCtx.get(m.conv.key) || { lastSelfAt: 0, answered: true, unanswered: 0, coldFlagged: false, partnerKey: m.conv.partnerKey || '' };
    convCtx.set(m.conv.key, ctx);

    if (m.self) {
      if (ctx.answered) ctx.unanswered = 0;

      ctx.lastSelfAt = m.at;
      ctx.answered = false;
      ctx.unanswered += 1;
      ctx.coldFlagged = false;
      continue;
    }

    if (!m.speakerKey) continue;

    const { quoted, body: text } = splitQuote(m.text);
    const lower = text.toLowerCase();
    const sinceSelf = ctx.lastSelfAt ? m.at - ctx.lastSelfAt : Infinity;
    const isPrivate = m.conv.type === 'private';
    const named = aliases.some((a) => lower.includes(a)) || (quoted && (aliases.includes(quoted.toLowerCase()) || quoted === selfName));
    const follow = !ctx.answered && sinceSelf <= quickGroupMs;
    const house = Boolean(m.conv.house) && KIN_KEYS.includes(m.speakerKey); // 小房子里家里人说的都算冲她来的（2026-12-16 加白珑）
    const directed = isPrivate || named || follow || house;

    if (isPrivate && !ctx.partnerKey) ctx.partnerKey = m.speakerKey;

    if (directed) {
      const quick = !ctx.answered && sinceSelf <= (isPrivate ? quickPrivateMs : quickGroupMs);
      const ap = appraiseInteraction(text, { directed: true, quick, strongOnly });
      out.push({ type: 'interaction', key: m.speakerKey, name: m.speakerName, at: m.at, good: ap.good, bad: ap.bad, tags: ap.tags });
    } else {
      out.push({ type: 'seen', key: m.speakerKey, name: m.speakerName, at: m.at });
    }

    if (isPrivate || follow || named) { ctx.answered = true; ctx.unanswered = 0; }
  }

  return out;
}

/**
 * 被冷落：私聊里她连着说了两句以上、过了 coldAfterMs 对方还没回，记一次 cold（每段只记一次）。
 * convCtx 同上；返回事件数组。
 */
export function coldEvents(convCtx, now, { coldAfterMs = 8 * HOUR, minUnanswered = 2, nameOf = () => '' } = {}) {
  const out = [];

  for (const [key, ctx] of convCtx) {
    if (ctx.answered || ctx.coldFlagged || !ctx.partnerKey) continue;
    if (ctx.unanswered < minUnanswered || now - ctx.lastSelfAt < coldAfterMs) continue;

    ctx.coldFlagged = true;
    out.push({ type: 'cold', key: ctx.partnerKey, name: nameOf(ctx.partnerKey, key), at: ctx.lastSelfAt + coldAfterMs, strength: 0.3 });
  }

  return out;
}

// ── 神经通路图（以后由 src/nerves.js 注册）──────────────────────────────────

export const NODES = Object.freeze([
  { id: 'tpj', name: '颞顶联合区', area: '颞顶联合区（认人、读别人的意思）', kind: 'region', module: MODULE },
  { id: 'hypothalamus', name: '下丘脑', area: '下丘脑室旁核（催产素在这里合成）', kind: 'nucleus', module: MODULE },
  { id: 'oxytocin', name: '催产素', area: '神经调质（下丘脑分泌，经垂体后叶和脑内投射广播）', kind: 'modulator', module: MODULE },
  { id: 'nacc', name: '伏隔核', area: '腹侧纹状体（依恋、奖赏）', kind: 'nucleus', module: MODULE },
  { id: 'amygdala', name: '杏仁核', area: '内侧颞叶（戒备、被冒犯的那一下）', kind: 'nucleus', module: MODULE },
  { id: 'pfc', name: '前额叶', area: '前额叶皮层（想过之后的理解、不记仇）', kind: 'region', module: MODULE },
].map(Object.freeze));

export const EDGES = Object.freeze([
  edge(MODULE, 'tpj', 'hypothalamus', { path: '颞顶联合区 → 下丘脑', signal: '认出是谁，这次来往是好的', delayMs: 300, weight: 0.5 }),
  edge(MODULE, 'hypothalamus', 'oxytocin', { path: '下丘脑 → 催产素', signal: '分泌催产素（好的来往越多越多）', delayMs: 2000, weight: 0.6 }),
  edge(MODULE, 'oxytocin', 'nacc', { path: '催产素 → 伏隔核', signal: '跟这个人在一起是好事（亲近慢慢涨）', delayMs: 5000, weight: 0.6, mode: 'broadcast' }),
  edge(MODULE, 'oxytocin', 'amygdala', { path: '催产素 → 杏仁核', signal: '信任了，戒备松下来', delayMs: 5000, sign: 'inhibit', weight: 0.5, mode: 'broadcast' }),
  edge(MODULE, 'tpj', 'amygdala', { path: '颞顶联合区 → 杏仁核', signal: '听出阴阳怪气、被冲、被冷落', delayMs: 200, weight: 0.5 }),
  edge(MODULE, 'amygdala', 'hypothalamus', { path: '杏仁核 → 下丘脑', signal: '被冒犯了，先收紧（疙瘩）', delayMs: 200, sign: 'inhibit', weight: 0.4 }),
  edge(MODULE, 'pfc', 'amygdala', { path: '前额叶 → 杏仁核', signal: '想明白了、家里人不记仇（疙瘩消得快）', delayMs: 800, sign: 'inhibit', weight: 0.35 }),
]);

/** 一个事件会点亮哪几条通路（给日志和控制台的脉冲用）：[{ edge, strength }]。 */
export function pulsesOf(ev) {
  const g = clamp01(ev?.good);
  const b = clamp01(ev?.type === 'cold' || ev?.type === 'selfHurt' ? ev.strength ?? 0.3 : ev?.bad);
  const out = [];

  if (g > 0) {
    out.push({ edge: `${MODULE}:tpj>hypothalamus`, strength: r3(g) }, { edge: `${MODULE}:hypothalamus>oxytocin`, strength: r3(g) }, { edge: `${MODULE}:oxytocin>nacc`, strength: r3(g) });
  }

  if (b > 0) out.push({ edge: `${MODULE}:tpj>amygdala`, strength: r3(b) }, { edge: `${MODULE}:amygdala>hypothalamus`, strength: r3(b) });

  return out;
}
