// 梗本（2026-10-30 老大：「梗要学进她们自己身上，不要每次去查」）。小鲸鱼和姐姐共用这一份，各有各的一本。
//
// 老大的例子：他说「听雨的声音~」，她们应该知道这是咒术回战新宿决战的梗，自己接「一点点清晰~」。
// 做法：
//   · 每人一本梗本，放在各自脑子的 长期/梗本.json（条目）+ 长期/梗本.md（摘要，让记忆索引能想起来）。只收她「会了」的梗。
//   · 学会：她用 qq_learn_meme（两边同名同参数）用自己的话记一条；再记一次是修改；说「记错了」划掉（挪进回收站，不会真丢）。
//     老大在控制台手填、勾「教给她们」的，走 POST /api/memes/teach 直接进她们的梗本（见 createMemeConsole）。
//   · 认出来：别人消息里出现她梗本里的触发说法（去掉标点、波浪号、空格以后做包含匹配；也认变体；有拼音库时还认谐音），
//     就在那条消息旁边附一句「（你会这个：咒术回战新宿决战的梗，下一句是『一点点清晰~』）」。只认她自己学会的；接不接她自己定。
//     同一条梗在同一个会话里 30 分钟内不重复附。
//   · 记牢和淡忘：每条有个「强度」（跟 brain/sleep.py 的记忆强度同一个思路：遗忘曲线 + 间隔强化）。被认出、被她用上、
//     被她再记一次、睡眠回放复习都会加固；很久没碰的慢慢淡，低于阈值就不再自动附，但条目不删，翻 长期/梗本.md 还能想起来。
//   · 接龙：有 next（下一句）的是接龙梗，认出上句时直接把下一句给她；如果消息里本来就带着下一句，就不再提醒下一句了。
//   · 看场合（2026-10-31 老大：「她们会主动用上梗吗」）：每条可以写 when（什么场合用，大白话）和 cues（那种场合里常出现的说法，
//     比如「看不懂」「好抽象」）。别人消息里没有触发说法、但出现了 cue，就轻轻提一句「这种场合你会一个梗」，用不用她自己定。
//     场合提醒只是想起来，不算「被认出」、不加固；一条消息最多一句；同一条梗在同一个会话里 2 小时内只提一次；淡了的不提。
//   · 说梗难为情（2026-11-06，她俩 10-31 要的，说明在 workspace/妈妈/说梗难为情/说明.md）：每条多一个 shy（null 空着 / 0 不臊 / 1～5，她自己给）。
//     分数 ≥1 的，认出时那半句带一句身上大概什么样（不带分数）；说出口记一行 <她的脑子>/感官/说梗.jsonl（当着谁、第几回）；只写 trigger 就是翻这一条。
//     算强度的都在 src/meme-shy.js；身上那一下是影子（src/meme-shy-shadow.js），11-14 校准。
//
// 匹配放在 Node 这一边（桥接 / 姐姐的进程里）而不是记忆服务：每条消息都要过一遍，梗本又小（最多 500 条、几十个字一条），
// 内存里做字符串包含就是微秒级；放记忆服务要多一次进程间 HTTP，还要连着服务在线，没必要。
// 只有谐音要用 pypinyin（Python 库），所以起一个常驻的小 Python 助手（brain/meme_pinyin.py，一行进一行出），
// 只有「直接匹配没中、消息里有 4 个字以上的汉字、梗本里有 4 个字以上的触发说法」时才问它；
// 助手起不来 / pypinyin 导入不了，就永远跳过谐音这一步，其余照常（见 createPinyinProvider）。
//
// 两个进程会写同一份文件（比如姐姐：sister.mjs 记认出次数，qq-mcp.mjs 记她学的梗；桥接的控制台也会往姐姐的本子里教）。
// 约定：改内容（学、改、删、教）总是「先读盘、改、立刻整份写回」；认出 / 用上的计数攒一会儿，写之前再读盘，只把攒下的增量加到盘上的条目上，
// 所以不会互相盖掉，也不会把已经删掉的梗又写回来。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { SHY, SHY_SAID_DIR, SHY_SAID_NAME, audienceFromKey, cleanShyInput, normalizeShy, readSaid, recordSaid, shyFeelText, shyHintText, shyLookText, shyPersona, shySince } from './meme-shy.js';

export { shyReplyNote } from './meme-shy.js';

export const MEME_FILE_NAME = '梗本.json';
export const MEME_MD_NAME = '梗本.md';
/** 睡眠回放（brain/sleep.py）写在 .索引/ 里的「复习过」记录，梗本只读它。 */
export const MEME_REPLAY_FILE_NAME = '梗本复习.json';
export const MEME_MAX = 500;
// 2026-10-31 老大：「梗的一句话意思限字数有点少」——意思放宽到 400 字；有的梗是「触发器」，别人说了上句，要接的是一整段小作文
// （比如「我还想听那个！」接五条悟新宿决战那几段），所以加 texts：最多 5 版、每版 3000 字以内，preferred 是最常用的那版（从 1 数）。
export const MEME_LIMITS = Object.freeze({ trigger: 40, variant: 40, variants: 6, next: 120, meaning: 400, source: 30, firstMet: 40, text: 3000, texts: 5, when: 80, cue: 20, cues: 6 });
/** 场合提醒：同一条梗在同一个会话里多久内只提一次。 */
export const MEME_SCENE_COOLDOWN_MS = 2 * 3600e3;
const EVENTS_KEEP = 40;
const DAY = 86_400e3;

/** 记牢 / 淡忘的参数（思路同 brain/sleep.py：半衰期天数 S，保持率 R = 0.5^(天数/S)，每次加固 S ← S × (1 + 增益 × (1−R) + 底数)）。 */
export const MEME_STRENGTH = Object.freeze({
  halfDays: 21,
  gain: Object.freeze({ recall: 2, relearn: 2, use: 2.5, replay: 1 }),
  floor: Object.freeze({ recall: 0.15, relearn: 0.15, use: 0.2, replay: 0.05 }),
  massGapMs: 30 * 60e3,
  maxDays: 3650,
  hintMin: 0.25
});

/** 两边共用的工具名、说明、参数说明（小鲸鱼 src/mcp-snowluma-safe.js，姐姐 sister/qq-mcp.mjs）。 */
export const MEME_TOOL = Object.freeze({
  name: 'qq_learn_meme',
  description: '把一个梗记进你自己的梗本，下次有人说起它，那条消息旁边会自动提醒你这是什么梗、下一句是什么，不用再去查。trigger 是别人会说的那句（上句 / 关键词）；如果是歌词、台词、口号这种有下一句的，把下一句写在 next 里，认出上句时就能直接接上。meaning 用你自己的话写它是什么意思；source 写出处；firstMet 写你是在哪儿第一次碰到的；fun 是你觉得它多好玩（1 到 5）；variants 是别的说法或写法；when 写什么场合用得上它，cues 写那种场合里别人常说的话（比如「看不懂」「好抽象」）——别人没说触发的那句、但场合对上了，消息旁边会轻轻提一句「这种场合你会一个梗」，用不用你自己定。shy 是这句说出口你有多不好意思（0 到 5），你自己给，空着也可以，大多数梗都可以空着，什么时候想补再补。已经记过的梗再记一次就是修改（variants 会加进去，别的字段写了就换成新的），只写 trigger 和 shy 就是只改这一样；只写 trigger，别的都不写，就是翻这一条：说过几回、当着谁。记错了就把 wrong 设成 true，这条会划掉（挪进回收站，不会真丢）。不懂的梗先搜一下、弄明白了再记。你会哪些梗，翻 长期/梗本.md 就能看到。',
  triggerDescribe: '别人会说的那句（上句或关键词），40 字以内；改 / 划掉一条梗时，写它原来的触发说法就行',
  nextDescribe: '下一句（歌词、台词、口号这种接龙才写），120 字以内（一整段小作文那种接法不写在这里，跟老大说一声，让他教给你）',
  meaningDescribe: '用你自己的话写它是什么意思，400 字以内，可以写清楚出处、来龙去脉、怎么用；新记一条时要写',
  sourceDescribe: '出处，比如作品名、哪首歌、哪个主播，30 字以内',
  firstMetDescribe: '你是在哪儿第一次碰到的，比如「群D里老大发的」，40 字以内',
  funDescribe: '你觉得它多好玩，1 到 5，越大越好玩',
  variantsDescribe: '别的说法或写法，最多 6 个，每个 40 字以内',
  whenDescribe: '什么场合用得上它，大白话，80 字以内，比如「看到抽象过头、完全看不懂的东西」',
  cuesDescribe: '那种场合里别人常说的话，最多 6 个，每个 20 字以内，比如「看不懂」「好抽象」；出现这些、又没说触发的那句时，会提醒你这里能用这个梗',
  wrongDescribe: '这条记错了、想划掉就写 true',
  shyDescribe: '这句说出口你有多不好意思，0 到 5，0 是试过了不臊；你自己给，可以空着',
  shyClearDescribe: '给过分又想让它回到空着，写 true'
});

/** 只写了 trigger，别的都没写：是在翻这一条（说过几回、当着谁），不是要改。 */
export function memeOnlyTrigger(args) {
  return !['next', 'meaning', 'source', 'firstMet', 'fun', 'variants', 'when', 'cues', 'shy', 'shyClear', 'wrong', 'texts', 'preferred'].some((k) => {
    const v = args?.[k];

    return v !== undefined && v !== null && v !== '' && !(Array.isArray(v) && v.length === 0);
  });
}

/** 背小作文（两边同名同参数）：梗本里带 texts 的梗，认出来时提醒里会说「接法是一段小作文」，想接就用这个把整段原样发出去（一条消息，不拆）。 */
export const MEME_RECITE_TOOL = Object.freeze({
  name: 'qq_meme_recite',
  description: '有的梗是「触发器」：别人说了上句，接的是一整段固定的小作文（比如别人说「我坐好了」，接五条悟新宿决战那段）。你梗本里会背的小作文，用这个原样整段发出去（一条消息，不拆开，不用自己一个字一个字打）。trigger 写这个梗的触发说法（写一部分也行）；version 是第几版，不写就发最常用的那版。发不发、什么时候发你自己定；同一段别在一个地方反复刷。',
  triggerDescribe: '这个梗的触发说法（或别的说法），写一部分也行',
  versionDescribe: '第几版（从 1 数），不写就用最常用的那版'
});

// ── 文字整理 ────────────────────────────────────────────────────────────────

/** 规整：只留字母和数字（汉字也算），标点、波浪号、空格、符号全去掉，英文转小写。 */
export function normalizeMeme(s) {
  return String(s ?? '').normalize('NFKC').toLowerCase().replaceAll(/[^\p{L}\p{N}]+/gu, '');
}

const cpLen = (s) => [...String(s ?? '')].length;
const oneLineQ = (s) => [...String(s ?? '').replaceAll(/\s+/g, ' ')].slice(0, 30).join('');
const CJK_RE = /[㐀-鿿]/g;
const cjkCount = (s) => (String(s ?? '').match(CJK_RE) || []).length;
const isCjkChar = (ch) => /^[㐀-鿿]$/.test(ch);

/**
 * 规整过的文字里有没有这个说法（图里的字用，OCR 偶尔会认错字）：
 *   · 整个出现 → 'exact'；
 *   · 说法有 4 个字以上、且基本是汉字时，允许有 1 个汉字不一样（认错一个字）→ 'fuzzy'；3 个字及以下必须全对；
 *   · 都不是 → null。fuzzy:false 就只认 exact。
 * 两边都要先 normalizeMeme。
 */
export function fuzzyContains(text, pat, { fuzzy = true } = {}) {
  if (!text || !pat) return null;
  if (text.includes(pat)) return 'exact';

  const P = [...pat];
  const T = [...text];

  if (!fuzzy || P.length < 4 || T.length < P.length || P.filter(isCjkChar).length < 4) return null;

  for (let i = 0; i + P.length <= T.length; i += 1) {
    let bad = 0;

    for (let k = 0; k < P.length && bad < 2; k += 1) {
      if (T[i + k] !== P[k]) {
        if (!isCjkChar(P[k]) || !isCjkChar(T[i + k])) { bad = 2; break; } // 不一样的那个字两边都得是汉字

        bad += 1;
      }
    }

    if (bad === 1) return 'fuzzy';
  }

  return null;
}

/** 一个字段：压成一行、去控制字符、方括号换成圆括号（免得把消息里的「[图片]」之类提前收尾）、按字截断。返回 { text, cut }。 */
export function cleanMemeField(value, max) {
  const flat = String(value ?? '')
    .replaceAll(/\s+/g, ' ')
    .replaceAll(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\uFEFF]/g, '')
    .replaceAll(/[[【]/g, '（').replaceAll(/[\]】]/g, '）')
    .trim();
  const chars = [...flat];

  return { text: chars.slice(0, max).join('').trim(), cut: chars.length > max };
}

/** 小作文（接法的整段文字）：跟 cleanMemeField 一样去掉控制字符，但留着换行（段落要原样发出去）。 */
export function cleanMemeText(value, max = MEME_LIMITS.text) {
  const flat = String(value ?? '')
    .replaceAll(/\r\n?/g, '\n')
    .replaceAll(/[\u0000-\u0009\u000B-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\uFEFF]/g, '')
    .replaceAll(/[ \t]+\n/g, '\n')
    .replaceAll(/\n{3,}/g, '\n\n')
    .trim();
  const chars = [...flat];

  return { text: chars.slice(0, max).join('').trim(), cut: chars.length > max };
}

/** texts 输入：字符串数组（或 { text } 数组）→ 规整过的几版小作文。 */
function cleanMemeTexts(raw) {
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' && raw.trim() ? [raw] : []);
  const out = [];
  let cut = false;

  for (const x of list) {
    const c = cleanMemeText(typeof x === 'object' && x ? x.text : x);

    if (c.text) { out.push(c.text); cut ||= c.cut; }
  }

  return { texts: out.slice(0, MEME_LIMITS.texts), cut: cut || out.length > MEME_LIMITS.texts };
}

/** cues 输入（数组或逗号 / 顿号隔开的一串）→ 去重、去掉跟 skip 里重复的、至少两个字。 */
function cleanMemeCues(raw, skip = new Set()) {
  const list = Array.isArray(raw) ? raw : (typeof raw === 'string' ? raw.split(/[,，、;；\n]/) : []);
  const seen = new Set(skip);
  const out = [];

  for (const v of list) {
    const c = cleanMemeField(v, MEME_LIMITS.cue).text;
    const n = normalizeMeme(c);

    if (n.length < 2 || seen.has(n)) continue;

    seen.add(n);
    out.push(c);
  }

  return out.slice(0, MEME_LIMITS.cues);
}

/** 学一条梗的输入检查与整理；不合格抛错（说的是下一步怎么办）。返回整理好的字段。 */
export function cleanMemeInput(raw, { requireMeaning = true, isNew = true } = {}) {
  const r = raw && typeof raw === 'object' ? raw : {};
  const trigger = cleanMemeField(r.trigger, MEME_LIMITS.trigger);

  if (normalizeMeme(trigger.text).length < 2) throw new Error('触发的那句太短了，至少要两个字，不然容易乱认');

  const variantsRaw = Array.isArray(r.variants) ? r.variants : (typeof r.variants === 'string' ? r.variants.split(/[,，、;；\n]/) : []);
  const seen = new Set([normalizeMeme(trigger.text)]);
  const variants = [];

  for (const v of variantsRaw) {
    const c = cleanMemeField(v, MEME_LIMITS.variant).text;
    const n = normalizeMeme(c);

    if (n.length < 2 || seen.has(n)) continue;

    seen.add(n);
    variants.push(c);
  }

  const next = cleanMemeField(r.next, MEME_LIMITS.next);
  const meaning = cleanMemeField(r.meaning, MEME_LIMITS.meaning);
  const source = cleanMemeField(r.source, MEME_LIMITS.source);
  const firstMet = cleanMemeField(r.firstMet, MEME_LIMITS.firstMet);
  const funN = Math.round(Number(r.fun));
  const texts = cleanMemeTexts(r.texts);
  const pref = Math.round(Number(r.preferred));
  const when = cleanMemeField(r.when, MEME_LIMITS.when);
  const cues = cleanMemeCues(r.cues, seen);
  const shy = r.shyClear === true ? null : cleanShyInput(r.shy); // undefined 没提、null 空回去、0～5

  if (isNew && requireMeaning && !meaning.text) throw new Error('要用你自己的话写一句它是什么意思（meaning）');

  return {
    trigger: trigger.text,
    variants: variants.slice(0, MEME_LIMITS.variants),
    next: next.text,
    meaning: meaning.text,
    source: source.text,
    firstMet: firstMet.text,
    fun: funN >= 1 && funN <= 5 ? funN : 0,
    texts: texts.texts,
    preferred: pref >= 1 && pref <= texts.texts.length ? pref : 0,
    when: when.text,
    cues,
    shy,
    cut: trigger.cut || next.cut || meaning.cut || texts.cut || when.cut
  };
}

// ── 条目与强度（纯函数） ─────────────────────────────────────────────────────

function normEvents(list) {
  const out = [];

  for (const e of Array.isArray(list) ? list : []) {
    if (Array.isArray(e) && Number(e[0]) > 0 && typeof e[1] === 'string' && e[1] in MEME_STRENGTH.gain) out.push([Math.floor(Number(e[0])), e[1]]);
  }

  return out.sort((a, b) => a[0] - b[0]).slice(-EVENTS_KEEP);
}

/** 读进来的东西（可能是坏的、旧的）→ 规整的条目；认不出触发说法的返回 null。 */
export function normalizeMemeEntry(raw) {
  const e = raw && typeof raw === 'object' ? raw : {};
  const trigger = cleanMemeField(e.trigger, MEME_LIMITS.trigger).text;

  if (normalizeMeme(trigger).length < 2) return null;

  const learnedAt = Number(e.learnedAt) || 0;
  const variants = (Array.isArray(e.variants) ? e.variants : []).map((v) => cleanMemeField(v, MEME_LIMITS.variant).text).filter((v) => normalizeMeme(v).length >= 2).slice(0, MEME_LIMITS.variants);

  return {
    id: /^m[0-9a-f]{6,16}$/.test(String(e.id)) ? String(e.id) : `m${crypto.createHash('sha1').update(normalizeMeme(trigger)).digest('hex').slice(0, 8)}`,
    trigger,
    variants,
    next: cleanMemeField(e.next, MEME_LIMITS.next).text,
    meaning: cleanMemeField(e.meaning, MEME_LIMITS.meaning).text,
    source: cleanMemeField(e.source, MEME_LIMITS.source).text,
    firstMet: cleanMemeField(e.firstMet, MEME_LIMITS.firstMet).text,
    fun: Math.min(5, Math.max(0, Math.round(Number(e.fun)) || 0)),
    texts: cleanMemeTexts(e.texts).texts,
    preferred: Math.max(0, Math.round(Number(e.preferred)) || 0),
    when: cleanMemeField(e.when, MEME_LIMITS.when).text,
    cues: cleanMemeCues(e.cues, new Set([trigger, ...variants].map((x) => normalizeMeme(x)))),
    shy: normalizeShy(e.shy), // 2026-11-06 说梗难为情：null 空着，别的是她给的分
    shyAt: Number(e.shyAt) || 0,
    by: e.by === '老大' ? '老大' : 'self',
    learnedAt,
    updatedAt: Number(e.updatedAt) || learnedAt,
    recognized: Math.max(0, Math.floor(Number(e.recognized) || 0)),
    lastRecognizedAt: Number(e.lastRecognizedAt) || 0,
    used: Math.max(0, Math.floor(Number(e.used) || 0)),
    lastUsedAt: Number(e.lastUsedAt) || 0,
    events: normEvents(e.events)
  };
}

/** 此刻的强度（0~1）和稳定度（天）。replays 是睡眠回放写的 [[毫秒, 'replay', 睡眠号], …]。 */
export function memeStrength(entry, now, replays = []) {
  const P = MEME_STRENGTH;
  const fun = entry.fun || 3;
  const s0 = P.halfDays * (0.85 + 0.06 * fun);
  const born = entry.learnedAt || now;
  const events = [...(entry.events || []), ...normEvents(replays)].sort((a, b) => a[0] - b[0]);
  const lastOf = {};
  let s = s0;
  let tLast = born;

  for (const ev of events) {
    const t = Math.max(born, ev[0]);
    const type = ev[1];

    if (t > now || !(type in P.gain)) continue;
    if (lastOf[type] !== undefined && t - lastOf[type] < P.massGapMs) continue;

    lastOf[type] = t;
    const r = 0.5 ** (Math.max(0, t - tLast) / DAY / s);
    s = Math.min(P.maxDays, s * (1 + P.gain[type] * (1 - r) + P.floor[type]));
    tLast = t;
  }

  return { strength: 0.5 ** (Math.max(0, now - tLast) / DAY / s), stability: s };
}

const triggerNorms = (e) => [e.trigger, ...e.variants].map((x) => normalizeMeme(x)).filter((n) => n.length >= 2);

function bjDay(ms, skew = 0) {
  return new Date(ms - skew + 8 * 3600e3).toISOString().slice(0, 10);
}

/** 梗本.md：每条一行，让记忆索引能想起来。内容只跟条目内容有关（不带次数），所以认出时不会改它。 */
export function renderMemeMd(items, { name = '她', skewMs = 0 } = {}) {
  const head = `# 梗本\n\n这是${name}自己会的梗：别人说起它时，那条消息旁边会提醒一句；用 qq_learn_meme 记、改、划掉。直接改这个文件会被下次整理覆盖。\n\n`;
  const lines = [...items].sort((a, b) => a.learnedAt - b.learnedAt).map((e) => {
    const alt = e.variants.length > 0 ? `（也有这些说法：${e.variants.join('、')}）` : '';
    const nxt = e.next ? ` → 接「${e.next}」` : '';
    const bits = [];

    if (e.source) bits.push(`出处：${e.source}`);

    bits.push(`${bjDay(e.learnedAt || 0, skewMs)} ${e.by === '老大' ? '老大教的' : '学会'}`);

    if (e.firstMet && e.by !== '老大') bits.push(`第一次是在${e.firstMet}碰到`);

    if (e.fun) bits.push(`好玩 ${e.fun}/5`);
    if (e.shy !== null && e.shy !== undefined) bits.push(`不好意思 ${e.shy}/5`); // 空着就什么都不写
    if (e.texts?.length) bits.push(`会背 ${e.texts.length} 版小作文${e.preferred ? `（最常用第 ${e.preferred} 版）` : ''}，用 qq_meme_recite 发`);

    const scene = e.when || e.cues?.length ? `｜什么时候用：${e.when || '（没写）'}${e.cues?.length ? `（听到「${e.cues.join('」「')}」这类话时）` : ''}` : '';

    return `- ${e.trigger}${alt}${nxt}｜${e.meaning || '（没写意思）'}${scene}（${bits.join('；')}）`;
  });

  return `${head}${lines.join('\n')}${lines.length > 0 ? '\n' : ''}`;
}

// ── 文件读写 ────────────────────────────────────────────────────────────────

/** 一个人的梗本放在哪：脑子/长期/梗本.json + 梗本.md；睡眠回放的复习记录在 脑子/.索引/梗本复习.json。brain 来自 src/brains.js 的 brainOf。 */
export function memeBookFiles(brain) {
  return {
    json: path.join(brain.longterm, MEME_FILE_NAME),
    md: path.join(brain.longterm, MEME_MD_NAME),
    replay: path.join(brain.indexDir, MEME_REPLAY_FILE_NAME),
    said: path.join(brain.dir, SHY_SAID_DIR, SHY_SAID_NAME)
  };
}

function readJsonFile(file) {
  try {
    let text = fs.readFileSync(file, 'utf8');

    if (text.codePointAt(0) === 0xfe_ff) text = text.slice(1);

    return JSON.parse(text);
  } catch (error) {
    if (error?.code === 'ENOENT') return null;
    // 一时读不动（被别的程序占着）：报错，这次不写，免得拿空本子盖掉
    if (!(error instanceof SyntaxError)) throw error;

    // 内容坏了：不当空本子覆盖，先把坏文件挪开留着
    try { fs.renameSync(file, `${file}.bad-${Date.now()}`); } catch { /* 挪不动就算了 */ }

    return null;
  }
}

function writeFileAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.${crypto.randomBytes(6).toString('hex')}.tmp`;

  try {
    fs.writeFileSync(tmp, text, 'utf8');

    for (let i = 0; ; i += 1) {
      try { fs.renameSync(tmp, file); break; } catch (error) {
        // Windows 上目标正被别的进程打开时会 EPERM / EBUSY，退避重试几次
        if (i >= 3 || !['EPERM', 'EBUSY', 'EACCES'].includes(error?.code)) throw error;

        try { Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, 40 * (i + 1)); } catch { /* 等不了就直接重试 */ }
      }
    }
  } catch (error) {
    try { fs.unlinkSync(tmp); } catch { /* 没有就算了 */ }

    throw error;
  }
}

const mtimeOf = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

// ── 谐音：拼音助手 ──────────────────────────────────────────────────────────

/**
 * 拼音助手（常驻的小 Python 进程，brain/meme_pinyin.py）。一行 JSON 进、一行 JSON 出：
 *   进 {"id":1,"texts":["听雨","abc"]}   出 {"id":1,"out":[["ting","yu"],["a","b","c"]]}   （每个字一个音节，非汉字原样）
 * 启动时它会先说一行 {"ready":true} 或 {"ready":false}（导入不了 pypinyin）。
 * 起不来 / 导入不了 / 连续崩三次，就永远当没有（batch 返回 null），调用方跳过谐音这一步。超时同样返回 null。
 */
export function createPinyinProvider({ command = 'python', args = null, script = '', timeoutMs = 1500, startTimeoutMs = 6000, spawnImpl = spawn, log = () => {} } = {}) {
  let child = null;
  let phase = 'idle'; // idle | starting | ready | off
  let fails = 0;
  let buf = '';
  let seq = 0;
  let readyResolve = null;
  let readyPromise = null;
  const pending = new Map();

  const settleReady = (v) => { if (readyResolve) { const r = readyResolve; readyResolve = null; r(v); } };

  const failAll = () => { for (const fn of pending.values()) fn(null);

 pending.clear(); };

  function gone(c) {
    if (child !== c) return;

    child = null;
    buf = '';

    if (phase !== 'off') {
      fails += 1;
      phase = fails >= 3 ? 'off' : 'idle';
    }

    settleReady(false);
    failAll();
  }

  function onData(chunk) {
    buf += chunk;
    let at;

    while ((at = buf.indexOf('\n')) >= 0) {
      const line = buf.slice(0, at).trim();
      buf = buf.slice(at + 1);

      if (!line) continue;

      let msg;

      try { msg = JSON.parse(line); } catch { continue; }

      if (msg?.ready === false) {
        phase = 'off';
        log('[meme] 没有拼音库，谐音这一步跳过');
        settleReady(false);

        try { child?.kill(); } catch { /* 已经退了 */ }
      } else if (msg?.ready === true) {
        phase = 'ready';
        fails = 0;
        settleReady(true);
      } else if (msg && pending.has(msg.id)) {
        const fn = pending.get(msg.id);
        pending.delete(msg.id);
        fn(msg.error || !Array.isArray(msg.out) ? null : msg.out);
      }
    }
  }

  function start() {
    phase = 'starting';
    readyPromise = new Promise((resolve) => { readyResolve = resolve; });

    try {
      const c = spawnImpl(command, args || ['-X', 'utf8', script], { stdio: ['pipe', 'pipe', 'ignore'], windowsHide: true, env: { ...process.env, PYTHONIOENCODING: 'utf-8', PYTHONUTF8: '1' } });
      child = c;
      buf = '';
      c.stdout.setEncoding('utf8');
      c.stdout.on('data', onData);
      c.on('error', () => gone(c));
      c.on('exit', () => gone(c));
      c.stdin.on('error', () => {});
      c.unref?.();
      c.stdin.unref?.();
      c.stdout.unref?.();
    } catch {
      child = null;
      fails += 1;
      phase = fails >= 3 ? 'off' : 'idle';
      settleReady(false);
    }
  }

  async function ensureReady() {
    if (phase === 'off') return false;
    if (phase === 'ready' && child) return true;
    if (phase === 'idle') start();

    let timer;
    const timeout = new Promise((resolve) => { timer = setTimeout(() => resolve(false), startTimeoutMs); }); // 等的时候要占着事件循环（几秒就清掉）
    const ok = await Promise.race([readyPromise, timeout]);
    clearTimeout(timer);

    return ok === true && phase === 'ready' && Boolean(child);
  }

  /** 一次问好几段：返回和 texts 一一对应的音节数组（每段是 string[]）；拿不到返回 null。 */
  async function batch(texts) {
    if (!(await ensureReady())) return null;

    const id = (seq += 1);

    return new Promise((resolve) => {
      const timer = setTimeout(() => { pending.delete(id); resolve(null); }, timeoutMs);
      pending.set(id, (v) => { clearTimeout(timer); resolve(v); });

      try { child.stdin.write(`${JSON.stringify({ id, texts })}\n`); } catch { pending.delete(id); clearTimeout(timer); resolve(null); }
    });
  }

  function close() {
    phase = 'off';
    const c = child;
    child = null;
    settleReady(false);
    failAll();

    try { c?.kill(); } catch { /* 已经退了 */ }
  }

  return { batch, close, get state() { return phase; } };
}

// ── 一个人的梗本 ────────────────────────────────────────────────────────────

/**
 * @param {object} o
 * @param {object} [o.brain]   src/brains.js 的 brainOf(...)（用来推文件位置、名字）
 * @param {object} [o.files]   直接给 { json, md, replay }（测试用；有 brain 时可不给）
 * @param {string} [o.name]    她叫什么（写进 .md 的说明里）
 * @param {string} [o.who]     'whale' | 'sister' | 'sanmei'（回收站里记是谁的；白珑不在 brains.json 里，给 files 或拼好的 brain）
 * @param {{ put: Function }} [o.recycle] 回收站（src/memory-recycle.js 的 createMemoryRecycle）；没有就不能删
 * @param {{ batch: Function }|null} [o.pinyin] 拼音助手；没有就不认谐音
 * @param {number} [o.flushMs] 认出 / 用上的计数攒多久写一次盘（0 = 当场写）
 * @param {number} [o.cooldownMs] 同一条梗在同一个会话里多久内不重复附
 * @param {number} [o.checkMs] 盘上的文件有没有被别的进程改过，多久看一次
 */
export function createMemeBook({
  brain = null, files = null, name = '', who = '', recycle = null, pinyin = null, now = () => Date.now(), skewMs = () => 0,
  flushMs = 4000, cooldownMs = 30 * 60e3, sceneCooldownMs = MEME_SCENE_COOLDOWN_MS, checkMs = 1500, hintMin = MEME_STRENGTH.hintMin, max = MEME_MAX, log = () => {},
  ownerName = () => '老大'
} = {}) {
  const F0 = files || memeBookFiles(brain);
  const F = { ...F0, said: F0.said || path.join(path.dirname(path.dirname(F0.json)), SHY_SAID_DIR, SHY_SAID_NAME) };
  const herName = name || brain?.name || '她';
  const herId = who || brain?.id || '';
  const skew = () => { try { return Number(typeof skewMs === 'function' ? skewMs() : skewMs) || 0; } catch { return 0; } };
  const owner = () => { try { return String(typeof ownerName === 'function' ? ownerName() : ownerName) || '老大'; } catch { return '老大'; } };
  const shyWho = herId === 'sister' || herId === 'sanmei' ? herId : 'fish'; // 2026-12-16 白珑的难为情按她自己的

  let items = [];
  let replays = {};
  let sig = '';
  let lastCheck = 0;
  let index = [];
  const pending = new Map(); // id → { rec, use, lastRec, lastUse, events: [] }（还没写进盘的增量）
  let timer = null;
  const cooldown = new Map(); // `${会话}|${id}` → 上次附的时间
  const useGap = new Map(); // id → 上次算「用上」的时间
  const sceneCooldown = new Map(); // `${会话}|${id}` → 上次提「这种场合你会一个梗」的时间
  const pyCache = new Map(); // 规整后的文字 → 音节数组 | null
  const stats = { checked: 0, hints: 0, homophones: 0, skippedFaded: 0, scenes: 0 };

  const sigNow = () => `${mtimeOf(F.json)}|${mtimeOf(F.replay)}`;

  function buildIndex() {
    const list = [];

    for (const e of items) {
      for (const [i, t] of [e.trigger, ...e.variants].entries()) {
        const n = normalizeMeme(t);

        if (n.length >= 3) list.push({ id: e.id, n, mode: 'contains', role: i === 0 ? 'trigger' : 'variant' });
        else if (n.length === 2) list.push({ id: e.id, n, mode: 'exact', role: i === 0 ? 'trigger' : 'variant' });
      }

      const nn = normalizeMeme(e.next);

      if (nn.length >= 4) list.push({ id: e.id, n: nn, mode: 'contains', role: 'next' });

      for (const c of e.cues || []) {
        const n = normalizeMeme(c);

        if (n.length >= 2) list.push({ id: e.id, n, mode: 'contains', role: 'cue' });
      }
    }

    index = list.sort((a, b) => b.n.length - a.n.length);
  }

  function applyDelta(e, d) {
    e.recognized += d.rec || 0;
    e.used += d.use || 0;
    e.lastRecognizedAt = Math.max(e.lastRecognizedAt, d.lastRec || 0);
    e.lastUsedAt = Math.max(e.lastUsedAt, d.lastUse || 0);

    const have = new Set(e.events.map((x) => `${x[0]}|${x[1]}`));

    for (const ev of d.events || []) if (!have.has(`${ev[0]}|${ev[1]}`)) e.events.push(ev);

    e.events = normEvents(e.events);
  }

  function readItems() {
    const j = readJsonFile(F.json);
    const list = Array.isArray(j?.items) ? j.items : [];
    const out = [];
    const ids = new Set();

    for (const raw of list) {
      const e = normalizeMemeEntry(raw);

      if (e && !ids.has(e.id)) { ids.add(e.id); out.push(e); }
    }

    return out;
  }

  function readReplays() {
    const j = readJsonFile(F.replay);
    const out = {};

    for (const [id, evs] of Object.entries(j?.items && typeof j.items === 'object' ? j.items : {})) {
      const list = Array.isArray(evs) ? evs.map((x) => [Number(x?.[0]), 'replay']).filter((x) => x[0] > 0) : [];

      if (list.length > 0) out[id] = list;
    }

    return out;
  }

  function load(force = false) {
    const t = Date.now();

    if (!force && t - lastCheck < checkMs) return;

    lastCheck = t;
    const s = sigNow();

    if (!force && s === sig) return;

    try {
      items = readItems();
      replays = readReplays();
      sig = s;

      for (const [id, d] of pending) {
        const e = items.find((x) => x.id === id);

        if (e) applyDelta(e, d);
      }

      buildIndex();
    } catch (error) { log(`梗本没读上：${error?.message ?? error}`); }
  }

  /** 改内容：先读盘、改、立刻写回。fn(list) 里可以改 list（增删改），返回值原样带出；抛错就什么都不写。 */
  function mutate(fn, { content = true } = {}) {
    const list = readItems();
    const out = fn(list);
    const text = `${JSON.stringify({ version: 1, who: herId, items: list }, null, 1)}\n`;
    writeFileAtomic(F.json, text);

    if (content) {
      const md = renderMemeMd(list, { name: herName, skewMs: skew() });
      let cur = '';

      try { cur = fs.readFileSync(F.md, 'utf8'); } catch { /* 还没有 */ }

      if (cur !== md) writeFileAtomic(F.md, md);
    }

    items = list;
    sig = sigNow();
    lastCheck = Date.now();

    for (const [id] of pending) if (!list.some((x) => x.id === id)) pending.delete(id);

    buildIndex();

    return out;
  }

  function flush() {
    if (timer) { clearTimeout(timer); timer = null; }

    if (pending.size === 0) return;

    try {
      mutate((list) => {
        for (const [id, d] of pending) {
          const e = list.find((x) => x.id === id);

          if (e) applyDelta(e, d);
        }
      }, { content: false });
      pending.clear();
    } catch (error) { log(`梗本的次数没写下去：${error?.message ?? error}`); }
  }

  function scheduleFlush() {
    if (!Number.isFinite(flushMs) || flushMs <= 0) { flush();

 return; }

    if (timer) return;

    timer = setTimeout(() => { timer = null; flush(); }, flushMs);
    timer.unref?.();
  }

  /** 加固一次（认出 / 用上）：次数总是加；强度的事件 30 分钟内同一种只记一次，免得刷屏把它「练」得太牢。 */
  function touch(e, type, t) {
    const d = pending.get(e.id) || { rec: 0, use: 0, lastRec: 0, lastUse: 0, events: [] };

    if (type === 'recall') { d.rec += 1; d.lastRec = t; e.recognized += 1; e.lastRecognizedAt = t; }
    else { d.use += 1; d.lastUse = t; e.used += 1; e.lastUsedAt = t; }

    const lastSame = e.events.toReversed().find((x) => x[1] === type)?.[0] ?? 0;

    if (t - lastSame >= MEME_STRENGTH.massGapMs) {
      e.events.push([t, type]);
      e.events = normEvents(e.events);
      d.events.push([t, type]);
    }

    pending.set(e.id, d);
    scheduleFlush();
  }

  const strengthOf = (e, t) => memeStrength(e, t, replays[e.id]).strength;
  const byId = (id) => items.find((x) => x.id === id);

  // ── 认出 ────────────────────────────────────────────────────────────────

  function directHits(msgNorm) {
    const best = new Map(); // id → { role, n, complete }

    for (const ix of index) {
      if (ix.role === 'cue') continue;

      const hit = ix.mode === 'exact' ? msgNorm === ix.n : msgNorm.includes(ix.n);

      if (!hit) continue;

      const prev = best.get(ix.id);
      const rank = ix.role === 'next' ? 0 : 1;

      if (!prev || rank > prev.rank || (rank === prev.rank && ix.n.length > prev.n.length)) best.set(ix.id, { role: ix.role === 'next' ? 'next' : 'trigger', n: ix.n, rank, homophone: false });
    }

    return best;
  }

  async function homophoneHits(msgNorm, taken) {
    if (!pinyin || cjkCount(msgNorm) < 4 || cpLen(msgNorm) > 60) return new Map();

    const cands = index.filter((ix) => ix.mode === 'contains' && (ix.role === 'trigger' || ix.role === 'variant') && !taken.has(ix.id) && cjkCount(ix.n) >= 4);
    const out = new Map();

    if (cands.length === 0) return out;

    const need = [...new Set([msgNorm, ...cands.map((c) => c.n)])].filter((n) => !pyCache.has(n));

    if (need.length > 0) {
      const got = await pinyin.batch(need);

      if (!got || got.length !== need.length) return out;

      for (const [i, n] of need.entries()) {
        const syl = got[i];
        pyCache.set(n, Array.isArray(syl) && syl.length === cpLen(n) ? syl : null);
      }

      while (pyCache.size > 600) pyCache.delete(pyCache.keys().next().value);
    }

    const msgSyl = pyCache.get(msgNorm);

    if (!msgSyl) return out;

    for (const c of cands) {
      const tSyl = pyCache.get(c.n);

      if (!tSyl || tSyl.length < 4 || out.has(c.id)) continue;

      for (let i = 0; i + tSyl.length <= msgSyl.length; i += 1) {
        if (tSyl.every((s, k) => s === msgSyl[i + k])) { out.set(c.id, { role: 'trigger', n: c.n, rank: 1, homophone: true }); break; }
      }
    }

    return out;
  }

  /** 认出时带的半句：分数是她自己给的、这个场合算数、还没淡下去才有；不带分数。 */
  function shyNote(e, audience) {
    try {
      if (!(e.shy >= 1)) return '';

      const weight = Number(shyPersona(shyWho).audience[audience]) || 0;

      if (weight <= 0) return '';

      const text = shyHintText({ shy: e.shy, weight, since: shySince(readSaid(F.said), e) });

      return text ? `，${text}` : '';
    } catch { return ''; }
  }

  function hintOf(e, h, msgNorm, first = true, audience = 'group') {
    const meaning = [...(e.meaning || `「${e.trigger}」的梗`)].slice(0, 160).join('');
    const src = e.source && !e.meaning.includes(e.source) ? `，出自${e.source}` : '';
    let tail = '';

    if (h.role === 'next') tail = `，这是接在『${e.trigger}』后面的那句`;
    else if (e.next) {
      const nn = normalizeMeme(e.next);
      const sayAll = !h.homophone && nn.length >= 2 && msgNorm.includes(nn);

      if (!sayAll) tail = `，下一句是『${e.next}』`;
    }

    if (e.texts?.length && h.role !== 'next') {
      const p = e.preferred || 1;
      const head = [...e.texts[p - 1].split('\n')[0]].slice(0, 16).join('');

      tail += `，接法是一段小作文（${e.texts.length > 1 ? `会 ${e.texts.length} 版，${e.preferred ? `最常用第 ${p} 版，` : ''}` : ''}开头是「${head}…」），想接就用 qq_meme_recite 整段发出去`;
    }

    return `${first ? '你会这个' : '这里还有一个你会的'}${h.homophone ? '（他这句像是用了谐音）' : ''}：${meaning}${src}${tail}${shyNote(e, audience)}`;
  }

  /** 场合对上了的梗（只看 cues，触发说法没中的时候才用）：强度够、这个会话 2 小时内没提过的，挑说法最长的一条。 */
  function sceneHit(msgNorm, sessionKey, t) {
    let best = null;

    for (const ix of index) {
      if (ix.role !== 'cue' || !msgNorm.includes(ix.n)) continue;
      if (best && ix.n.length <= best.n.length) continue;

      const e = byId(ix.id);

      if (!e || strengthOf(e, t) < hintMin) continue;

      const last = sceneCooldown.get(`${sessionKey}|${ix.id}`);

      if (last !== undefined && t - last < sceneCooldownMs) continue;

      best = { e, n: ix.n };
    }

    return best?.e || null;
  }

  function sceneHintOf(e, audience = 'group') {
    let how = '';

    if (e.texts?.length) how = '，接法是一段小作文，想接就用 qq_meme_recite';
    else if (e.next) how = `，接「${e.next}」`;

    const when = e.when ? `——${e.when}` : '';

    return `这种场合你会一个梗：「${e.trigger}」${when}${how}${shyNote(e, audience)}。用不用你自己定`;
  }

  /**
   * 这条消息旁边要不要附一句：返回 '（你会这个：……，下一句是『……』）' 或 ''。永不抛错。
   * @param {string} text  这条消息的纯文字
   * @param {{sessionKey?: string, fromSelf?: boolean, audience?: string}} [ctx] audience：owner | sister | house | group | other（这个会话当着谁）
   */
  async function noteFor(text, { sessionKey = '', fromSelf = false, audience } = {}) {
    try {
      if (fromSelf) return '';

      const aud = audience || audienceFromKey(sessionKey);

      load();

      if (index.length === 0) return '';

      const msgNorm = normalizeMeme(text);

      if (msgNorm.length < 2 || msgNorm.length > 300) return '';

      stats.checked += 1;
      let hits = directHits(msgNorm);

      if (hits.size === 0) hits = await homophoneHits(msgNorm, hits);

      const t = now();

      if (hits.size === 0) {
        const e = sceneHit(msgNorm, sessionKey, t);

        if (!e) return '';

        sceneCooldown.set(`${sessionKey}|${e.id}`, t);

        while (sceneCooldown.size > 800) sceneCooldown.delete(sceneCooldown.keys().next().value);

        stats.scenes += 1;

        return `（${sceneHintOf(e, aud)}）`;
      }

      const ranked = [...hits.entries()].sort((a, b) => b[1].rank - a[1].rank || b[1].n.length - a[1].n.length);
      const parts = [];

      for (const [id, h] of ranked) {
        if (parts.length >= 2) break;

        const e = byId(id);

        if (!e) continue;
        if (strengthOf(e, t) < hintMin) { stats.skippedFaded += 1; continue; }

        const ck = `${sessionKey}|${id}`;
        const last = cooldown.get(ck);

        if (last !== undefined && t - last < cooldownMs) continue;

        cooldown.set(ck, t);
        parts.push(hintOf(e, h, msgNorm, parts.length === 0, aud));
        touch(e, 'recall', t);
        stats.hints += 1;

        if (h.homophone) stats.homophones += 1;
      }

      while (cooldown.size > 800) cooldown.delete(cooldown.keys().next().value);

      return parts.length > 0 ? `（${parts.join('；')}）` : '';
    } catch (error) {
      log(`梗本认梗出错：${error?.message ?? error}`);

      return '';
    }
  }

  /** 说出口了（记一行）。记不下就算了，不影响她说话。 */
  function noteSaid(e, audience, via, t) {
    try { recordSaid(F.said, { entry: e, audience, who: shyWho, at: t, via, skewMs: skew() }); } catch (error) { log(`说梗的记录没写下去：${error?.message ?? error}`); }
  }

  /**
   * 她自己说的话里用上了梗本里的梗（上句或下句都算）：加固。同一条 10 分钟内只算一次。返回用上了几条。
   * audience（owner | sister | house | group | other）给了才记「说出口」：不管有没有分都记（当着谁、第几回）；整段小作文原样发出去也算说出口（qq_meme_recite 自己已经加固过，这里不重复）。
   */
  function noteUse(text, { audience } = {}) {
    try {
      load();
      const msgNorm = normalizeMeme(text);

      if (msgNorm.length < 2 || index.length === 0) return 0;

      const t = now();
      let n = 0;
      const hits = directHits(msgNorm);

      for (const [id] of hits) {
        const e = byId(id);

        if (!e) continue;
        if (audience) noteSaid(e, audience, 'say', t);
        if (t - (useGap.get(id) ?? 0) < 10 * 60e3) continue;

        useGap.set(id, t);
        touch(e, 'use', t);
        n += 1;
      }

      if (audience) {
        for (const e of items) {
          if (!hits.has(e.id) && e.texts?.some((x) => { const nx = normalizeMeme(x); return nx.length >= 8 && msgNorm.includes(nx); })) noteSaid(e, audience, 'recite', t);
        }
      }

      return n;
    } catch { return 0; }
  }

  /** 翻一条（qq_learn_meme 只写 trigger）：分数、说过几回、当着谁。没这条返回 null。 */
  function lookText(which) {
    load(true);
    const n = normalizeMeme(which);
    const e = items.find((x) => triggerNorms(x).includes(n));

    return e ? shyLookText(e, readSaid(F.said), { owner: owner(), who: shyWho }) : null;
  }

  /**
   * 影子（11-14 校准后才接到提示，开关 config 的 memeShy.feelLive）：刚说出口、身上有反应的，下一轮带一句，写清她给的几分、当着谁、第几回。
   * 同一回在同一个会话只带一次；过了时间就没有了。永不抛错。
   */
  const feelShown = new Set();
  function shyFeelLine({ sessionKey = '' } = {}) {
    try {
      const t = now();
      const rows = readSaid(F.said).filter((r) => Number(r.s) > 0 && t - Number(r.at) >= 0 && t - Number(r.at) <= SHY.feelWindowMs && !feelShown.has(`${sessionKey}|${r.at}|${r.id}`));

      if (rows.length === 0) return '';

      for (const r of rows) feelShown.add(`${sessionKey}|${r.at}|${r.id}`);

      const last = rows.at(-1);

      return `${shyFeelText(last, { owner: owner(), who: shyWho, minutes: (t - Number(last.at)) / 60e3 })}\n\n`;
    } catch { return ''; }
  }

  /**
   * 只看一眼，不计数（图里的字用，见 src/image-text.js）：这段文字像不像梗本里的哪个梗。
   * 不加固、不记「认出」、不碰冷却，什么都不写；淡了的梗不返回。
   * 触发说法 / 变体 / 下一句都认；3 个字及以下必须全对，4 个字以上的允许认错 1 个汉字（fuzzyContains）；
   * 全对的优先于差一个字的，触发说法优先于下一句，再看说法长短。
   * 返回 null 或 { id, via: 'exact'|'fuzzy', role: 'trigger'|'next', trigger, next, meaning, source }。永不抛错。
   */
  function peek(text, { fuzzy = true } = {}) {
    try {
      load();

      if (index.length === 0) return null;

      const msgNorm = normalizeMeme(text);

      if (msgNorm.length < 2 || msgNorm.length > 600) return null;

      const t = now();
      let best = null;

      for (const ix of index) {
        if (ix.role === 'cue') continue;

        const via = ix.mode === 'exact' ? (msgNorm === ix.n ? 'exact' : null) : fuzzyContains(msgNorm, ix.n, { fuzzy });

        if (!via) continue;

        const e = byId(ix.id);

        if (!e || strengthOf(e, t) < hintMin) continue;

        const role = ix.role === 'next' ? 'next' : 'trigger';
        const rank = (via === 'exact' ? 2 : 0) + (role === 'trigger' ? 1 : 0);

        if (!best || rank > best.rank || (rank === best.rank && ix.n.length > best.len)) best = { rank, len: ix.n.length, via, role, e };
      }

      if (!best) return null;

      const { e } = best;

      return { id: e.id, via: best.via, role: best.role, trigger: e.trigger, next: e.next, meaning: e.meaning, source: e.source };
    } catch { return null; }
  }

  // ── 学、改、划掉、教 ─────────────────────────────────────────────────────

  /** 记一条（已经有的就是修改）。返回 { entry, created, cut }。 */
  function learn(raw, { by = 'self', requireMeaning = true, defaultFirstMet = '' } = {}) {
    const t = now();
    const c = cleanMemeInput(raw, { requireMeaning, isNew: false }); // 2026-11-06 改一条时不用重写意思（只补个分数）；新记一条要不要写意思，下面找不到时才看
    const keys = new Set([c.trigger, ...c.variants].map((x) => normalizeMeme(x)));
    const onlyShy = c.shy !== undefined && memeOnlyTrigger({ ...raw, shy: undefined, shyClear: undefined });

    return mutate((list) => {
      const hit = list.find((e) => triggerNorms(e).some((k) => keys.has(k)));

      if (!hit && requireMeaning && !c.meaning) {
        throw new Error(onlyShy ? `梗本里没有「${cleanMemeField(c.trigger, 20).text}」这条，可以翻 长期/梗本.md 看看它记成了什么；新记一条要写 meaning` : '要用你自己的话写一句它是什么意思（meaning）');
      }

      if (hit) {
        const own = new Set(triggerNorms(hit));

        for (const v of [c.trigger, ...c.variants]) {
          const n = normalizeMeme(v);

          if (!own.has(n) && n.length >= 2 && hit.variants.length < MEME_LIMITS.variants) { hit.variants.push(v); own.add(n); }
        }

        if (c.next) hit.next = c.next;
        if (c.meaning) hit.meaning = c.meaning;
        if (c.source) hit.source = c.source;
        if (c.firstMet) hit.firstMet = c.firstMet;
        if (c.fun) hit.fun = c.fun;
        if (c.texts.length > 0) { hit.texts = c.texts; hit.preferred = c.preferred; }
        else if (c.preferred && c.preferred <= (hit.texts?.length || 0)) hit.preferred = c.preferred;

        if (c.when) hit.when = c.when;
        if (c.cues.length > 0) hit.cues = cleanMemeCues([...(hit.cues || []), ...c.cues], new Set(triggerNorms(hit)));
        if (c.shy !== undefined) { hit.shy = c.shy; hit.shyAt = t; }

        hit.updatedAt = t;

        if (!onlyShy) { // 只补个分数不算又学了一遍
          hit.events.push([t, 'relearn']);
          hit.events = normEvents(hit.events);
        }

        return { entry: { ...hit }, created: false, cut: c.cut };
      }

      if (list.length >= max) throw new Error(`梗本已经记满 ${max} 条了，先划掉几个用不上的`);

      const e = normalizeMemeEntry({
        id: `m${crypto.randomBytes(4).toString('hex')}`, trigger: c.trigger, variants: c.variants, next: c.next, meaning: c.meaning, source: c.source,
        firstMet: c.firstMet || defaultFirstMet, fun: c.fun, texts: c.texts, preferred: c.preferred, when: c.when, cues: c.cues, shy: c.shy, shyAt: c.shy === undefined || c.shy === null ? 0 : t, by, learnedAt: t, updatedAt: t
      });
      list.push(e);

      return { entry: { ...e }, created: true, cut: c.cut };
    });
  }

  /** 老大教的（控制台手填、勾了「教给她们」）：意思可以不写；记「老大教的」。 */
  function teach(raw) {
    return learn(raw, { by: '老大', requireMeaning: false, defaultFirstMet: '老大教的' });
  }

  /** 划掉一条（「这个我记错了」）：按触发说法（或 id）找，原样挪进回收站再删。返回被划掉的那条。 */
  function forget(which) {
    if (!recycle) throw new Error('这里没有回收站，划不了');

    const t = now();
    const q = String(which ?? '').trim();
    const n = normalizeMeme(q);

    return mutate((list) => {
      const i = list.findIndex((e) => e.id === q || (n.length >= 2 && triggerNorms(e).includes(n)));

      if (i === -1) throw new Error(`梗本里没有「${cleanMemeField(q, 20).text}」这条，可以翻 长期/梗本.md 确认一下原来的说法`);

      const e = list[i];
      const put = recycle.put({ action: 'remove', key: `meme:${herId}`, category: '梗本', removed: { memes: [{ ...e, removedAt: t }] } });

      if (!put) throw new Error('回收站没存上，这条先不划');

      list.splice(i, 1);

      return { entry: e, recycled: put.file };
    });
  }

  /**
   * 2026-10-31 回收站还原：把划掉的一条原样放回本子（次数、强度、学会的时刻都保留）。
   * 原来的位置已经有同 id 或同说法的就不覆盖，抛出带 conflict:true 的错，调用方据此报给老大。
   */
  function restore(raw) {
    const e = normalizeMemeEntry(raw);

    if (!e) throw new Error('这一条的触发说法读不出来，放不回去');

    const mine = triggerNorms(e);

    return mutate((list) => {
      const hit = list.find((x) => x.id === e.id || triggerNorms(x).some((k) => mine.includes(k)));

      if (hit) { const err = new Error(`梗本里已经有「${hit.trigger}」了，没有覆盖`); err.conflict = true; throw err; }

      if (list.length >= max) throw new Error(`梗本已经记满 ${max} 条了，先划掉几个用不上的`);

      list.push(e);

      return { entry: { ...e } };
    });
  }

  // ── 查看 ────────────────────────────────────────────────────────────────

  /** 全部条目（带此刻的强度），新学的在前。控制台和测试用。 */
  /**
   * 背一段小作文（qq_meme_recite）：按触发说法、别的说法或 id 找（只写一部分也行）；version 从 1 数，不写就用最常用的那版（没标就第 1 版）。
   * 记一次「用上」。返回 { trigger, text, version, total }；找不到 / 这条没有小作文就抛错（说下一步怎么办）。
   */
  function recite(which, version = 0) {
    load(true);
    const q = String(which ?? '').trim();
    const n = normalizeMeme(q);
    const e = items.find((x) => x.id === q) || items.find((x) => triggerNorms(x).includes(n))
      || (n.length >= 2 ? items.find((x) => triggerNorms(x).some((k) => k.includes(n) || n.includes(k))) : null);

    if (!e) throw new Error(`梗本里没有「${oneLineQ(q)}」这条，先翻翻 长期/梗本.md 看看它记成了什么`);
    if (!e.texts?.length) throw new Error(`「${e.trigger}」这条没有小作文，${e.next ? `它的下一句是「${e.next}」，直接说就行` : '直接用自己的话接就行'}`);

    const v = Math.round(Number(version)) || e.preferred || 1;

    if (v < 1 || v > e.texts.length) throw new Error(`「${e.trigger}」只会 ${e.texts.length} 版，version 写 1 到 ${e.texts.length}`);

    touch(e, 'use', now());

    return { trigger: e.trigger, text: e.texts[v - 1], version: v, total: e.texts.length };
  }

  function list() {
    load(true);
    const t = now();

    return items.map((e) => {
      const s = memeStrength(e, t, replays[e.id]);

      return { ...e, events: undefined, strength: Math.round(s.strength * 1000) / 1000, stability: Math.round(s.stability * 10) / 10, faded: s.strength < hintMin };
    }).sort((a, b) => b.learnedAt - a.learnedAt);
  }

  /** 唤醒时带的「最近学会的几个梗」（只当信息）：最近 days 天内学的、还没淡的，最多 limit 条；没有就是 ''。 */
  function recentLine({ days = 14, limit = 4 } = {}) {
    try {
      load();

      const t = now();
      const rows = items.filter((e) => t - e.learnedAt <= days * DAY && strengthOf(e, t) >= hintMin).sort((a, b) => b.learnedAt - a.learnedAt).slice(0, limit);

      if (rows.length === 0) return '';

      const lines = rows.map((e) => `  · ${e.trigger}${e.next ? ` → ${e.next}` : ''}（${[...(e.meaning || e.source || '')].slice(0, 30).join('')}${e.when ? `；${[...e.when].slice(0, 30).join('')}时用` : ''}）`);

      return `【你最近学会的梗】下面几个是你自己记进梗本的，聊到了自然可以用，不用硬凑；别人说起它们时，消息旁边也会提醒你。\n${lines.join('\n')}\n\n`;
    } catch { return ''; }
  }

  return {
    noteFor, noteUse, peek, learn, teach, forget, restore, recite, list, recentLine, lookText, shyFeelLine, flush, reload: () => load(true),
    files: F, stats: () => ({ ...stats, size: items.length, pending: pending.size }),
    get size() { load();

 return items.length; }
  };
}

// ── 控制台接口（老大手填的梗「教给她们」）─────────────────────────────────────

export const isMemePath = (pathname) => String(pathname || '').startsWith('/api/memes/');

// 2026-12-16 白珑：给了她的梗本（books.sanmei）才认得；both / 两个 还是姐妹俩，all / 她们 是给了梗本的每个人
const WHO_ALIAS = Object.freeze({ fish: 'whale', whale: 'whale', 小鲸鱼: 'whale', 鲸鱼: 'whale', sister: 'sister', 姐姐: 'sister', sanmei: 'sanmei', 白珑: 'sanmei', 三妹: 'sanmei', both: 'both', 两个: 'both', all: 'all', 她们: 'all' });

/**
 * 控制台的梗本接口。令牌已经在桥接的总关卡验过；这里再挡一层：带 agent 令牌 / 标了 agent 调用的一律拒绝（她们自己不能走这条路）。
 *   POST /api/memes/teach   { who: 'fish'|'sister'|'both', trigger, next?, meaning?, source?, variants?, fun?, when?, cues?, confirm: true }
 *   GET  /api/memes/list?who=fish|sister   她的梗本里有哪些（带强度）
 * @param {{ books: { whale: object, sister: object, sanmei?: object } }} o
 */
export function createMemeConsole({ books }) {
  async function handle({ req, url, sendJson, readBody }) {
    const p = url.pathname;

    if (!isMemePath(p)) return false;

    if (req.headers['x-agent-token'] !== undefined || req.headers['x-agent-call'] !== undefined) { sendJson({ ok: false, error: '这条路只有老大能走' }, 403);

 return true; }

    if (p === '/api/memes/list') {
      if (req.method !== 'GET') { sendJson({ ok: false, error: '只支持 GET' }, 405);

 return true; }

      const id = WHO_ALIAS[String(url.searchParams.get('who') || '')];

      if (!id || id === 'both' || id === 'all' || !books[id]) { sendJson({ ok: false, error: 'who 要是 fish 或 sister' }, 400);

 return true; }

      sendJson({ ok: true, who: id, memes: books[id].list() });

      return true;
    }

    if (p === '/api/memes/teach') {
      if (req.method !== 'POST') { sendJson({ ok: false, error: '只支持 POST' }, 405);

 return true; }

      const body = await readBody();

      if (body.confirm !== true) { sendJson({ ok: false, error: '这个操作会往她们的梗本里写东西，需要确认（confirm:true）' }, 400);

 return true; }

      const who = WHO_ALIAS[String(body.who || '')];

      if (!who || (!['both', 'all'].includes(who) && !books[who])) { sendJson({ ok: false, error: `who 要是 fish、sister${books.sanmei ? '、sanmei' : ''} 或 both` }, 400);

 return true; }

      const ids = who === 'both' ? ['whale', 'sister'] : who === 'all' ? ['whale', 'sister', 'sanmei'].filter((k) => books[k]) : [who];
      const results = [];
      const errors = [];

      for (const id of ids) {
        try {
          const r = books[id].teach({ trigger: body.trigger, next: body.next, meaning: body.meaning, source: body.source, variants: body.variants, fun: body.fun, when: body.when, cues: body.cues });
          results.push({ who: id, created: r.created, id: r.entry.id, trigger: r.entry.trigger });
        } catch (error) { errors.push({ who: id, error: error?.message ?? String(error) }); }
      }

      sendJson({ ok: results.length > 0, results, ...(errors.length > 0 ? { errors } : {}) }, results.length > 0 ? 200 : 400);

      return true;
    }

    sendJson({ ok: false, error: 'not found' }, 404);

    return true;
  }

  return { handle };
}
