// 白珑（三妹，who='sanmei'）醒来提示里补齐的那些块 + 成长类（2026-12-16 老大「白珑要全部补齐：大姐二姐都有的她都要有」）。
//
// 每一样都照大姐 sister/sister.mjs（二姐 src/bridge.js）用同一个共用模块，这里只管：读她自己的文件、什么时候给、说过的记账、每块的长度上限。
// brain-tick.mjs 的 blocks() 每回合叫 take(ctx)：ctx.draft 是这一回合的账（跑成了 commit 才落盘），
//   draft.x：这个会话里给过什么（换新会话清空 → 整份再给）；draft.xd：按天、按夜记的（换会话不清，跟大姐一样一天一次的还是一天一次）。
//   ctx.once(name, text, refreshMs)：brain-tick 现成的「内容没变、同一会话、没过 refreshMs 就不重给」。
// 块（都是事实口吻、她自己的视角「我」，提到两个姐姐按 nameOf(x,'sanmei') 叫大姐、二姐）：
//   【家·灯塔】（home.js homeLine：在哪间屋、两个姐姐在哪、外面的海、守灯；变了才给，没变一小时一次）；轮到她守灯的那一夜多一句（watchState 读第三位帮手改的三人轮）
//   【老爹】在不在家（ownerPresenceLine，按她聊天记录里老大说过话的地方和钟点）；天气、太阳、月亮星星（weather.mjs + sky.js）
//   要换会话前打个招呼（会话装到八成五）；口头禅、回话样子（phrase-habit.js，一天每个说法 / 每处一次）；本本和待办（self-book.js）；
//   月志尾巴（新会话一次）；合写的书（novel-tools.js）；真人短句（voice-examples.js，有人找她时，一小时一次）；我有什么（what-i-have.js）；
//   群里的说法 + 网上这几天在玩的（slang-loop.js，她自己一份 state/slang.json，姐姐们那两份只读）；「我想试试」清单、偶尔问一句想去看看什么、
//   睡前那句 self.md；照镜子（mirror.js + self-mirror.js，一天一次）；碎碎念尾巴；最近学会的梗（meme-book.js 只读）；最近在玩什么（recent-play.js）；
//   睡前整理建议（brainTidy，夜里自己醒一次）；老大说「记错了」→ 降权 + 提醒（brainDemote）；刚好看到的（glimpse，自己醒时）；后台逛完回来（explore）；
//   新消息里像歌词的（lyric-radar.js）。
// 后台（timers=true 才起）：天气、后台随便逛（取 state/explore-request.json，Codex 不留会话那种问法逛，记进 脑子/日子/逛过的.jsonl）、
//   群里黑话学习（读 state/chat.jsonl 里的群消息喂 slang-loop）、脑子保底快照（brain-guard.js，连 state/本子.md 一起）。
// 换会话（handoff / rotateWhy）：心情、感受最深的瞬间、交接.md、碎碎念、轮回（这段会话的话和做过的事存进 脑子/归档/轮回/，交接里带【刚才在干嘛】）；
//   睡醒（夜里睡够三小时、会话装过两成）主动换一次。
// 出任何错只记一行日志、那一块不给，不影响她说话。号码只在内存里比，不进日志、不进提示。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import '../src/bathroom.js'; // 【家·灯塔】后面「几天没洗澡」那句（引入时接上，跟大姐一样）
import { homeLine as homeLineOf, ownerPresenceLine, watchState, homeMoment, ownerCall } from '../src/home.js';
import { skyLine as skyLineOf } from '../src/sky.js';
import { createWeather } from '../src/weather.mjs';
import { habitsOf, habitNote, shapeHabit, shapeNote, linesOfSend, SHAPE_KEEP } from '../src/phrase-habit.js';
import { selfBookWakeLine } from '../src/self-book.js';
import { monthTail } from '../src/month-log.js';
import { novelWakeLine } from '../src/novel-tools.js';
import { NOVEL_ROOT } from '../src/brains.js';
import { voiceExamplesLine } from '../src/voice-examples.js';
import { whatIHave, changeBlock as haveChangeBlock } from '../src/what-i-have.js';
import { createSlangLoop } from '../src/slang-loop.js';
import { mirrorText } from '../src/mirror.js';
import { createSelfMirror } from '../src/self-mirror.js';
import { ramblingTail } from '../src/freedom.js';
import { createMemeBook } from '../src/meme-book.js';
import { sisterRecentPlay } from '../src/recent-play.js';
import { brainTidy, brainDemote, isMemoryCorrection } from '../src/brain-client.js';
import { createGlimpse } from '../sister/glimpse.mjs';
import { createMaterial, createExplorer, ACTIVITY_LABEL } from '../src/whale-explore.mjs';
import { takeExploreRequest, writeBgStatus, extractJson } from '../sister/explore-bg.mjs';
import { readGrowthFile, appendGrowthLine } from '../src/growth-notes.js';
import { createLyricRadar } from '../src/lyric-radar.js';
import { createMoodStore } from '../src/mood.js';
import { createEpisodeStore } from '../src/episodes.js';
import { trailBlock, writeLife } from '../src/past-life.js';
import { noteHobby } from '../src/hobby-moments.js';
import { startBrainGuard, defaultSources } from '../src/brain-guard.js';
import { appendSanmeiNote } from '../src/sanmei-ops.js';
import { bjParts } from '../src/bj-time.js';
import { contextRatio } from '../sister/qq-mcp-who.mjs';
import { personKeyOf, KIN_NAMES } from '../src/bonds.js'; // 2026-12-16 【亲近】按她的口径认人
import { bondWords, MIND_FELT } from '../src/mind-felt.js';
import { stripDigits } from '../src/mind-common.js';

const WHO = 'sanmei';
const MIN = 60e3;
const HOUR = 60 * MIN;
const noop = () => {};

/** 每块的长度上限（字），跟姐姐们差不多；超了截短。 */
export const EXTRA_LIMITS = Object.freeze({
  home: 700, presence: 500, sky: 700, rotatePrep: 300, habit: 400, book: 900, month: 1800, novel: 400, voice: 700, have: 1200, slang: 2600,
  wish: 800, look: 80, selfHint: 200, mirror: 1800, rambling: 1400, memes: 700, play: 900, tidy: 1500, correction: 500, glimpse: 400,
  played: 2600, lyric: 500, handoff: 9000, handoffFile: 3000, handoffRambling: 1500, trail: 2500,
});

/** 多久重给一次（同一会话里内容没变的）。 */
export const EXTRA_TIMING = Object.freeze({ homeMs: HOUR, presenceMs: HOUR, skyMs: HOUR, voiceMs: HOUR, haveWholeMs: 12 * HOUR, novelMs: 6 * HOUR, glimpseGapMs: HOUR, rotatePrepAt: 0.85, rotateWakeMinRatio: 0.2, rotateWakeSleptMs: 3 * HOUR, rotateWakeFreshMs: 6 * HOUR });

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return d; } };

function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 16);
const oneLine = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);

/** 保底快照看哪些：她的脑子目录（跟姐姐们一样那几个子目录）+ state/本子.md。 */
export const guardSources = (B, stateDir) => [...defaultSources({ brainDir: B.dir }), { id: 'notes', dir: stateDir, depth: 0, match: /^本子\.md$/ }];

// ── 2026-12-16 【对这个人的印象】【亲近】（大姐 sister.mjs 私聊 peerIm、群里 groupImpressions 同款，第一人称）──────────
/** 她认人的口径（跟 src/mind-shadow.js 的 sanmei 那份一样）：大姐 sister 键、二姐 fish 键。 */
const SANMEI_KIN = Object.freeze({ sisterNames: ['大姐', '小克'], prefixKeys: { sister: ['大姐'], fish: ['二姐'] }, kinNames: { ...KIN_NAMES, fish: ['二姐', '鲸鲸', '小鲸鱼'] } });

/**
 * 亲近那半句（src/mind-felt.js peerBondLine 同款，只是按她的口径认人）：peers = [{ key } | { name }]。返回「（跟X…；跟Y…）」或 ''。
 * 读她脑子 .索引/亲近.json；家里人只说疙瘩 / 热乎，没有就不说。
 */
export function sanmeiBondLine(indexDir, peers, { ownerNames = ['老大', '老爹', '主人'], max = MIND_FELT.peerMax } = {}) {
  const state = readJson(path.join(indexDir, '亲近.json'))?.state;

  if (!state?.people) return '';

  const out = [], seen = new Set();

  for (const peer of peers || []) {
    if (out.length >= max) break;

    const raw = String(peer?.name || '').trim();
    const key = peer?.key || (raw ? personKeyOf(raw, { ownerNames, ...SANMEI_KIN }).key : '');

    if (!key || seen.has(key)) continue;

    seen.add(key);
    const p = state.people[key];
    const words = bondWords(p);
    const name = stripDigits(String(p?.name || raw)).trim();

    if (words && name) out.push(`跟${name}${words}`);
  }

  return out.length > 0 ? `（${out.join('；')}）` : '';
}

/**
 * 这一回合「对面的人」那块：私聊 = 我对他的印象 + 亲近；群（小房子、外面的群）= 最近 15 句里说话的人有印象的 + 亲近（大姐群里也是这样）。
 * impressions：src/impressions.js 的（她的 人/印象.json）；ids：{ ownerId, sisterId, fishId, selfId }；recent：这里的记录（{ uid, who, silent }）。没有就 ''。
 */
export function sanmeiPeopleBlock({ key = '', recent = [], ids = {}, impressions = null, indexDir = '', ownerNames } = {}) {
  const { ownerId = '', sisterId = '', fishId = '', selfId = '' } = ids;
  const famKey = (u) => (!u ? '' : u === ownerId ? 'owner' : u === sisterId ? 'sister' : u === fishId ? 'fish' : '');
  const famName = { owner: '老大', sister: '大姐', fish: '二姐' };
  const lastWho = (u) => String((recent || []).findLast((x) => String(x?.uid) === u)?.who || '').trim();
  const nameOf = (u) => famName[famKey(u)] || lastWho(u);
  const peerOf = (u) => (famKey(u) ? { key: famKey(u) } : { name: lastWho(u) });
  const imBlock = (list, title) => { try { return impressions?.block(list, { title, nameOf }) || ''; } catch { return ''; } };
  const k = String(key);

  if (k.startsWith('private:')) {
    const uid = k.slice(8);
    const im = imBlock([uid], '[我对他的印象]');
    const bond = sanmeiBondLine(indexDir, [peerOf(uid)], { ownerNames });

    return bond ? (im ? im.replace(/\n*$/, `${bond}\n`) : `[对面这个人]${bond}`) : im;
  }

  if (!k.startsWith('group:')) return '';

  const rows = (recent || []).slice(-15).filter((x) => x?.uid && String(x.uid) !== String(selfId) && !x.silent);
  const uids = [...new Set(rows.map((x) => String(x.uid)))];
  const im = imBlock(uids, '[我对这些人的印象]');
  const bond = sanmeiBondLine(indexDir, [...new Set(rows.map((x) => String(x.uid)).reverse())].map(peerOf), { ownerNames }); // 最近说话的在前

  if (!im && !bond) return '';

  return im ? `${im}${bond}` : `[这些人]${bond}`;
}

/** 截到 n 字（按字算），超了尾巴写「…」。 */
export function cap(s, n) {
  const chars = [...String(s ?? '').trim()];

  return chars.length > n ? `${chars.slice(0, n - 1).join('')}…` : chars.join('');
}

/** 共用模块写给姐姐们的「你」换成她自己的「我」——只换引号、书名号外面的（里面是原话、标题，不动）。 */
export function toMe(s) {
  let depth = 0, out = '';

  for (const ch of String(s ?? '')) {
    if ('「《“『'.includes(ch)) depth += 1;
    else if ('」》”』'.includes(ch)) depth = Math.max(0, depth - 1);

    out += depth === 0 && ch === '你' ? '我' : ch;
  }

  return out;
}

/** 只换方括号、【】开头的那几行（说明行）；条目行（- · 空格开头的）原样。 */
export const headToMe = (s) => String(s ?? '').split('\n').map((l) => (/^\s*[[【]/.test(l) ? toMe(l) : l)).join('\n');

/** 文件最后一段按行读 JSON。 */
function tailJsonl(file, bytes = 400 * 1024) {
  try {
    const fd = fs.openSync(file, 'r');

    try {
      const { size } = fs.fstatSync(fd);
      const start = Math.max(0, size - bytes);
      const buf = Buffer.alloc(size - start);
      fs.readSync(fd, buf, 0, buf.length, start);
      const lines = buf.toString('utf8').split(/\r?\n/);

      if (start > 0) lines.shift();

      return lines.filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
    } finally { fs.closeSync(fd); }
  } catch { return []; }
}

/** 碎碎念本子 → 最近两天的原话（跟大姐 sister.mjs recentRambling 一个切法）。 */
export function recentRambling(raw, maxChars = 700) {
  const parts = String(raw ?? '').slice(-6000).split(/\n?——(\d{1,2}月\d{1,2}日)[^—\n]*——\n/);
  const days = [];

  for (let i = 1; i + 1 < parts.length; i += 2) days.push({ day: parts[i], text: parts[i + 1].trim() });

  let budget = maxChars;
  const blocks = [];

  for (const d of days.filter((x) => x.text).slice(-2).reverse()) {
    if (budget <= 0) break;

    const text = d.text.length > budget ? `……${d.text.slice(-budget)}` : d.text;
    budget -= text.length;
    blocks.unshift(`——${d.day}——\n${text}`);
  }

  return blocks.join('\n');
}

/** 她一回回的话（同一处、隔不到一分钟连着发的算一回），每处最近 SHAPE_KEEP 回的行数。 */
export function replyShapes(rows, selfId) {
  const book = {};
  let cur = null;

  for (const r of [...rows].sort((a, b) => Number(a.at) - Number(b.at))) {
    if (String(r.uid) !== String(selfId) || r.silent) {
      if (cur && cur.key === r.key) { (book[cur.key] ||= []).push(linesOfSend(cur.texts)); cur = null; } // 这处有人插话：她这一回到这儿为止

      continue;
    }

    if (cur && cur.key === r.key && Number(r.at) - cur.at < MIN) { cur.texts.push(r.text); cur.at = Number(r.at); continue; }

    if (cur) (book[cur.key] ||= []).push(linesOfSend(cur.texts));

    cur = { key: r.key, at: Number(r.at), texts: [r.text] };
  }

  if (cur) (book[cur.key] ||= []).push(linesOfSend(cur.texts));

  for (const k of Object.keys(book)) book[k] = book[k].filter(Boolean).slice(-SHAPE_KEEP);

  return book;
}

/** 后台逛完回来那一块（她自己的口吻；姐姐那份 playedPrompt 写的是「你」和「→小鲸鱼：」，她回话走 also_send）。 */
export function playedBlock(p, { clock = '', ownerName = '老大', worksRel = '', growthRel = '' } = {}) {
  const what = ACTIVITY_LABEL[p?.kind] || '出去玩';
  const list = Array.isArray(p?.items) ? p.items : [];
  const urlOf = (i) => (i.url && i.kind !== 'write' ? ` ${i.url}` : '');
  let items = '';

  if (p?.kind === 'write') items = list.map((i) => `《${i.title}》（${i.source}，存进了作品集 ${worksRel}/）\n${cap(i.text || '', 700)}\n写完的感觉：${i.impression || '（没写）'}`).join('\n');
  else if (p?.kind === 'deep') items = list.map((i) => `《${i.title}》（${i.source}${urlOf(i)}）\n${cap(i.text || '', 700)}`).join('\n');
  else items = list.map((i, n) => `${n + 1}. [${i.source}] ${i.title}${urlOf(i)}\n   我看完的感觉：${i.impression || '（没写）'}${i.tell ? `\n   当时想跟${ownerName}说：${i.tell}` : ''}`).join('\n');

  const wrap = items ? p.kind === 'write' ? `我写了：\n${items}`
      : p.kind === 'deep' ? `我精读了：\n${items}\n手账和成长札记在 ${growthRel}/ 里。`
        : `我点开看了这些（感想是在后台读的时候写的，想再找回来用 qq_explore_recall）：\n${items}`
    : '这一轮没有点开什么。';

  return cap(`[${clock ? `${clock}，` : ''}我刚才在后台${what}，回来了${p?.hint ? `（这次想看：${oneLine(p.hint, 40)}）` : ''}。${p?.error && !items ? `这一轮没逛成：${oneLine(p.error, 120)}。` : ''}${p?.mood ? `扫了一圈的感觉：${oneLine(p.mood, 120)}` : ''}\n${wrap}\n怎么样、接下来干嘛、说不说给谁听（also_send），我自己定。]`, EXTRA_LIMITS.played);
}

/** 老大说「记错了」那句（她的口吻）。 */
export function correctionLine(demoted, owner = '老大') {
  const list = (Array.isArray(demoted) ? demoted : []).filter((d) => d && (d.preview || d.label));

  if (list.length === 0) return '';

  return cap(`【${owner}说我刚才记错了】下面这几条先标成了「少想起」（我改过本子，它们就恢复）；要不要去改本子我自己定：\n${list.slice(0, 3).map((d) => `· ${oneLine(d.preview || '', 70)}（${d.label || '某处'}）`).join('\n')}`, EXTRA_LIMITS.correction);
}

/**
 * opts：root、stateDir、B（residentBrain 拼的她的脑子）、cfg、log、clock、skewMs()、asleep()、ids（{ ownerId, sisterId, fishId, selfId, houseKey() }，只在内存里）、
 *   placeOf(key)（和老大 / 和大姐 / 和二姐 / 小房子 / 某个群 / 跟别人私聊）、wake(why)、post（记忆服务）、ask(prompt, { system })（不留会话问一次模型）、
 *   body（body-tick：lastWoke / record）、timers（false = 不起后台、不上网，测试用）、deps（测试换假的：weather、glimpse、lyric、exploreChat、novelRoot）。
 */
export function createSanmeiExtras({ root, stateDir, B, cfg = {}, log = noop, clock = () => Date.now(), skewMs = () => 0, asleep = () => false, ids = {}, placeOf = () => '',
  wake = noop, post, ask = null, body = null, timers = true, deps = {} } = {}) {
  const { ownerId = '', sisterId = '', fishId = '', selfId = '' } = ids;
  const houseKey = () => { try { return ids.houseKey?.() || ''; } catch { return ''; } };

  const errs = new Map();
  const onErr = (tag) => (e) => { const n = errs.get(tag) || 0;

    errs.set(tag, n + 1);

    if (n < 5) log(`[脑子·补齐] ${tag} 出错（不影响她说话）：`, e?.message ?? e); };

  const OWN = () => { try { return ownerCall(WHO, root) || '老大'; } catch { return '老大'; } };

  const relHome = (p) => path.relative(B.home, p).split(path.sep).join('/');
  const real = (t) => t - (Number(skewMs()) || 0);
  const bp = (t) => bjParts(t, { skewMs: skewMs() });
  const nightOf = (t) => bjParts(t - 5 * HOUR, { skewMs: skewMs() }).day; // 半夜十二点到四点还算前一晚
  const files = {
    chat: path.join(stateDir, 'chat.jsonl'), acts: path.join(stateDir, 'acts.jsonl'), rotateWake: path.join(stateDir, 'rotate-wake.json'), lives: path.join(stateDir, 'lives-saved.json'),
    glimpsed: path.join(stateDir, 'glimpsed.json'), exploreReq: path.join(stateDir, 'explore-request.json'), exploreBg: path.join(stateDir, 'explore-bg.json'),
    exploreList: path.join(stateDir, 'explore-list.json'), slang: path.join(stateDir, 'slang.json'), slangFed: path.join(stateDir, 'slang-fed.json'),
    explored: path.join(B.days, '逛过的.jsonl'), wish: path.join(B.recent, '我想试试.md'), heard: path.join(root, 'state', 'heard-music.jsonl'),
    toolset: path.join(root, 'workspace', '工具集.md'), persona: path.join(root, 'sanmei', 'persona.md'),
  };
  const roleName = (uid) => (uid === ownerId ? '老大' : uid === sisterId ? '大姐' : uid === fishId ? '二姐' : uid === selfId ? '我' : '');
  const net = timers !== false;

  // ── 用到的共用模块，各起一份（都只认她自己的文件） ────────────────────────
  const weather = deps.weather ?? (net ? createWeather({ log: (...a) => log(...a), owner: { toString: OWN }, ownWish: false }) : null);
  const mood = createMoodStore({ file: B.mood });
  const episodes = createEpisodeStore({ dir: B.momentsDir, pressedFile: B.pressed, skewMs: () => skewMs(), ownerKey: `private:${ownerId}`,
    labelFor: (k) => (k === `private:${ownerId}` ? `${OWN()}私聊` : k === `private:${sisterId}` ? '大姐私聊' : k === `private:${fishId}` ? '二姐私聊' : k === houseKey() ? '小房子' : k.startsWith('group:') ? '群里' : k) });
  const memeBook = createMemeBook({ brain: B, who: WHO, name: '白珑', skewMs: () => skewMs(), ownerName: OWN, log: noop });
  const selfMirror = createSelfMirror({ brain: B, clock: () => { const q = bp(clock());

    return { day: q.day, hm: q.hm }; } });
  const askText = async (p, system = '') => { if (!ask) return '';

    const r = await ask(p, { system });

    if (!r?.ok) throw new Error(r?.error || '没回话');

    return r.text; };

  const slang = createSlangLoop({ file: files.slang, also: [path.join(root, 'state', 'slang.json'), path.join(root, 'sister', 'state', 'slang.json')], surfFile: path.join(root, 'state', 'meme-surf.json'),
    cfg: cfg.slang || {}, log: (m) => log(`[黑话] ${m}`), ask: (p) => askText(p), research: (p) => askText(p) });
  const material = deps.material ?? (net ? createMaterial({ impressionsFile: files.explored, withDouyin: false, log: noop }) : null);
  const glimpse = deps.glimpse ?? (material && cfg.glimpse?.enabled !== false ? createGlimpse({
    gather: (kind) => material.gather(kind, '', { quick: true }),
    getRecent: () => readJson(files.glimpsed, {})?.keys || [], setRecent: (keys) => { try { writeJson(files.glimpsed, { keys }); } catch { /* 记不下顶多重复一次 */ } },
    isSeen: (c) => !/astropix\.html$/.test(c.url) && material.readImpressions(800).some((r) => r.url === c.url), timeoutMs: 5000, log: (m) => log(`[脑子·补齐] ${m}`),
  }) : null);
  const lyric = deps.lyric ?? (net ? createLyricRadar({ enabled: cfg.lyricRadar?.enabled !== false, log }) : null);
  const novelRoot = deps.novelRoot || NOVEL_ROOT;
  let played = null; // 后台逛完、还没给她看的那一份

  const chatRows = (bytes) => tailJsonl(files.chat, bytes);

  // ── 每回合的块 ──────────────────────────────────────────────────────────
  /**
   * ctx：t、draft、once、isSelf、key、fresh、newSession、sid、next（这一回合的待办，commit 时用）。返回要拼进提示的几段。
   */
  async function take({ t = clock(), draft, once, isSelf = false, key = '', fresh = [], sid = '0', next = {} } = {}) {
    draft.x ||= {};
    draft.xd ||= {};
    const {x} = draft, {xd} = draft, out = [];
    const add = (s, n) => { const v = String(s || '').trim();

      if (v) out.push(cap(v, n)); };

    const step = async (tag, fn) => { try { await fn(); } catch (error) { onErr(tag)(error); } };

    const awake = !asleep();
    const hw = (() => { try { return weather?.state?.() || undefined; } catch { return undefined; } })();

    await step('家·灯塔', () => {
      const { text, sig } = homeLineOf(root, WHO, t, hw);
      const w = watchState(t, hw || {}, root);
      let extra = '';

      if (w.who === WHO && awake && xd.watchNight !== nightOf(t)) {
        xd.watchNight = nightOf(t);
        extra = `${w.part || '今晚'}归我守灯（我们自己分的）。守着的时候想写一句，用 home 工具 action="log" 写进守灯日志；困了就让灯自己转。`;
        next.watchStart = true;
      }

      if (extra || x.homeSig !== sig || t - (Number(x.homeAt) || 0) > EXTRA_TIMING.homeMs) { add(`${toMe(text)}${extra}`, EXTRA_LIMITS.home); x.homeSig = sig; x.homeAt = t; }
    });
    await step('老爹在不在家', () => {
      const said = chatRows(300 * 1024).filter((r) => String(r.uid) === ownerId && !r.silent).slice(-200).map((r) => ({ at: Number(r.at), place: placeOf(r.key) }));
      const text = toMe(ownerPresenceLine(root, WHO, t, { said }));
      const h = hash(text);

      if (x.presence?.h !== h || t - (Number(x.presence?.at) || 0) > EXTRA_TIMING.presenceMs) { add(text, EXTRA_LIMITS.presence); x.presence = { h, at: t }; }
    });
    await step('天上', () => {
      const sky = [weather?.text?.(), weather?.sunText?.(t), skyLineOf(real(t), hw || null).text].filter(Boolean).map(toMe);
      const k = sky.map((s) => s.split('。')[0]).join('|');

      if (sky.length > 0 && (x.skyKey !== k || t - (Number(x.skyAt) || 0) > EXTRA_TIMING.skyMs)) { add(sky.join('\n'), EXTRA_LIMITS.sky); x.skyKey = k; x.skyAt = t; }
    });
    await step('要换会话了', () => {
      const r = contextRatio(stateDir, cfg);

      if (r != null && r >= EXTRA_TIMING.rotatePrepAt && !x.rotatePrep) {
        add(`[这一段会话快装满了，过一阵会换一段新的（不是出了问题，我还是我）。跟着走的有：心情、感受最深的几个瞬间、各处最近聊的、碎碎念、本子，还有 ${relHome(B.handoff)} 里我写的交接。换之前想改改交接、记点什么，或者什么都不动，都由我定。]`, EXTRA_LIMITS.rotatePrep);
        x.rotatePrep = true;
      }
    });
    await step('口头禅', () => {
      const today = bp(t).day;
      const rows = chatRows(1024 * 1024);
      const told = xd.habitTold?.day === today ? xd.habitTold.phrases || [] : [];
      const mine = rows.filter((r) => String(r.uid) === selfId && !r.silent && bp(Number(r.at)).day === today).flatMap((r) => String(r.text || '').split('\n')).map((l) => l.trim()).filter(Boolean);
      const found = habitsOf(mine).filter((h) => !told.includes(h.phrase));
      const note = habitNote(found, told);

      if (note) { add(toMe(note), EXTRA_LIMITS.habit); xd.habitTold = { day: today, phrases: [...told, ...found.map((h) => h.phrase)] }; }

      if (isSelf || !key) return;

      const peers = xd.shapeTold?.day === today ? xd.shapeTold.peers || [] : [];

      if (peers.includes(key)) return;

      const sn = shapeNote(shapeHabit(replyShapes(rows, selfId)[key]));

      if (sn) { add(toMe(sn), EXTRA_LIMITS.habit); xd.shapeTold = { day: today, peers: [...peers, key] }; }
    });
    await step('本本和待办', () => add(headToMe(selfBookWakeLine(root, WHO, `main-${sid}`, real(t))), EXTRA_LIMITS.book));
    await step('月志', () => {
      if (x.month) return;

      x.month = true;
      add(headToMe(monthTail(B.dir, real(t))), EXTRA_LIMITS.month);
    });
    await step('合写的书', () => add(once('novel', toMe(novelWakeLine({ root: novelRoot, now: t })), EXTRA_TIMING.novelMs), EXTRA_LIMITS.novel));
    await step('真人短句', () => {
      if (isSelf || !key || t - (Number(x.voiceAt) || 0) < EXTRA_TIMING.voiceMs) return;

      const v = voiceExamplesLine(root, { topic: fresh.map((m) => m.text).join('\n'), key, now: real(t) });

      if (v) { add(v, EXTRA_LIMITS.voice); x.voiceAt = t; }
    });
    await step('我有什么', () => {
      if (!awake) return;

      const toolsetText = readText(B.toolset) || readText(files.toolset);
      const have = whatIHave(root, WHO, { now: t, toolsetText, readingDir: path.join(B.days, '读书'), worksDir: B.worksDir });
      const whole = !x.have || t - (Number(x.have.at) || 0) > EXTRA_TIMING.haveWholeMs;
      const block = haveChangeBlock(whole ? null : x.have.lines, have);

      if (block) { add(headToMe(block), EXTRA_LIMITS.have); x.have = { lines: have.lines, at: whole || block === have.text ? t : x.have.at }; }
    });
    await step('群里的说法', () => {
      if (cfg.slang?.enabled === false) return;

      const sb = slang.block(undefined, { nowMs: real(t) });
      const h = sb ? hash(sb) : '';

      if (sb && h !== x.slang) { add(headToMe(sb), EXTRA_LIMITS.slang); x.slang = h; }
    });
    await step('我想试试', () => {
      if (!isSelf || !awake) return;

      const w = readText(files.wish).split('\n').map((l) => l.trim()).filter((l) => l && !/^[#>]/.test(l)).join('\n').slice(0, 600);

      if (w) add(once('wish', `[我的「我想试试」清单（${relHome(files.wish)}，我自己写的）：\n${w}\n想做哪件、什么时候做我定，做完了可以划掉。]`), EXTRA_LIMITS.wish);
      else if (!x.wishHint) { add(`[想试试的事可以记在 ${relHome(files.wish)}，一行一件，自己醒来时会看到；做不做我定。]`, EXTRA_LIMITS.wish); x.wishHint = true; }

      const {day} = bp(t);
      const chance = Number(cfg.lookChance) >= 0 ? Number(cfg.lookChance) : 0.3;

      if (xd.lookDay !== day && (deps.random || Math.random)() < chance) { add('[顺便问问自己：最近有什么想去看看的？有就去看看，没有就算了。]', EXTRA_LIMITS.look); xd.lookDay = day; }
    });
    await step('睡前那句', () => {
      if (!awake || !(isSelf || key === `private:${ownerId}`)) return;

      const {h} = bp(t);

      if (!(h >= 21 || h < 4) || xd.selfHintNight === nightOf(t)) return;

      add(`[睡前如果想，可以在「${relHome(B.self)}」里写一句「今天我是什么样的」；写不写都行。睡下以后，今天的碎碎念会跟着我到明天，换了会话也在。]`, EXTRA_LIMITS.selfHint);
      xd.selfHintNight = nightOf(t);
    });
    await step('照镜子', () => {
      const p = bp(t);

      if (!awake || cfg.mirror?.enabled === false || p.h < 8 || xd.mirrorDay === p.day) return;

      const yday = bp(t - 86_400e3).day;
      const toOf = (k) => { const w = placeOf(k);

        return w === '和老大' ? '老大' : w === '和大姐' ? '大姐私聊' : w === '和二姐' ? '二姐私聊' : w === '小房子' ? '小房子' : w === '某个群' ? '群里' : '别人私聊'; };

      const lines = chatRows(3 * 1024 * 1024).filter((r) => String(r.uid) === selfId && !r.silent && bp(Number(r.at)).day === yday && !/^[（(]/.test(String(r.text || '')))
        .map((r) => ({ to: toOf(r.key), text: oneLine(r.text, 200) }));
      const text = mirrorText(lines, { label: '昨天', selfPage: `「${relHome(B.self)}」`, ask: true });
      const picks = lines.length > 0 ? selfMirror.pick(yday, lines) : [];
      const pickText = picks.length > 0 ? `[镜子：昨天我自己说出去的几句原话——\n${picks.map((q) => `${q.id}　${q.text}（${q.to}）`).join('\n')}\n哪句是我、哪句不像我、哪句说不清，想标就用 self_mirror（action="mark"）；不标也行。]` : '';

      xd.mirrorDay = p.day;
      add([headToMe(text), pickText].filter(Boolean).join('\n'), EXTRA_LIMITS.mirror);
    });
    await step('碎碎念', () => {
      if (!isSelf || !awake) return;

      const tail = ramblingTail(readText(B.rambling), 4);

      if (tail) add(once('myRambling', `[我最近写的碎碎念（${relHome(B.rambling)}，最后几段）：\n${cap(tail, EXTRA_LIMITS.rambling - 60)}]`), EXTRA_LIMITS.rambling);
    });
    await step('最近学会的梗', () => {
      if (!awake || cfg.memeBook?.enabled === false) return;

      add(once('memes', headToMe(memeBook.recentLine())), EXTRA_LIMITS.memes);
    });
    await step('最近在玩什么', () => {
      if (!awake) return;

      const heardRows = tailJsonl(files.heard, 64 * 1024).filter((r) => r?.who === WHO).map((r) => ({ ...r, who: 'sister' })); // recent-play 只认 who='sister' 那份，换成她的
      const text = sisterRecentPlay({ exploreRows: tailJsonl(files.explored, 300 * 1024).slice(-300), heardRows, now: t, skewMs: Number(skewMs()) || 0 });

      add(once('play', headToMe(text)), EXTRA_LIMITS.play);
    });
    await step('睡前整理', async () => {
      if (!isSelf || !awake || !post) return;

      const {h} = bp(t);

      if (!(h >= 22 || h < 4) || xd.tidyNight === nightOf(t)) return;

      xd.tidyNight = nightOf(t);
      const r = await brainTidy({ brain: WHO, timeoutMs: 4000, post });

      if (r?.text) add(headToMe(r.text), EXTRA_LIMITS.tidy);
    });
    await step('记错了', async () => {
      if (isSelf || key !== `private:${ownerId}` || !post) return;

      if (!fresh.some((m) => String(m.uid) === ownerId && isMemoryCorrection(String(m.text || '').replace(/^\[#\d+\]\s*/, '')))) return;

      const r = await brainDemote({ brain: WHO, post });
      const line = correctionLine(r.demoted, OWN());

      if (line) { add(line, EXTRA_LIMITS.correction); log('[脑子·补齐] 老大说记错了：最近想起的几条已降权，提醒她去改本子'); }
    });
    await step('后台逛完', () => {
      if (!played) return;

      add(played.text, EXTRA_LIMITS.played);
      next.played = played.id;
    });
    await step('刚好看到的', async () => {
      if (!isSelf || !awake || !glimpse || t - (Number(xd.glimpseAt) || 0) < EXTRA_TIMING.glimpseGapMs) return;

      const seen = await glimpse.pick().catch(() => null);

      if (seen?.line) { add(String(seen.line).replace('只是给你看一眼', '随手看一眼'), EXTRA_LIMITS.glimpse); xd.glimpseAt = t; }
    });
    await step('歌词雷达', async () => {
      if (isSelf || !lyric || fresh.length === 0) return;

      const cands = fresh.filter((m) => String(m.uid) !== selfId).slice(-6);
      const notes = await Promise.race([Promise.all(cands.map((m) => lyric.noteFor(String(m.text || ''), { sessionKey: key }).then((n) => (n ? `「${oneLine(m.text, 40)}」${n}` : '')))),
        new Promise((res) => { setTimeout(() => res([]), 4000).unref?.(); })]);
      const hits = (notes || []).filter(Boolean);

      if (hits.length > 0) add(`[新消息里像歌词的：${hits.join('；')}]`, EXTRA_LIMITS.lyric);
    });

    return out;
  }

  /** 这一回合跑成了：给过的那几样的后续（守灯开始记一笔动静、后台逛完那份已经给过了）。 */
  function commit(next = {}) {
    if (next.watchStart) try { homeMoment(root, WHO, 'watch_start'); } catch (error) { onErr('守灯')(error); }

    if (next.played && played?.id === next.played) played = null;
  }

  // ── 她在家里做的事、用的工具（sanmei.mjs 做完 do 叫一次） ────────────────
  /** results：runHomeActs 的结果 [{ tool, args, ok }]。爱好记进身体动静（弹琴、读书……）；做过的事记一行，换会话交接里的【刚才在干嘛】用。 */
  function noteActs(results) {
    const list = Array.isArray(results) ? results : [];

    for (const r of list) {
      try { noteHobby(root, WHO, String(r?.tool || ''), { ok: r?.ok !== false }); } catch (error) { onErr('爱好')(error); }
    }

    try {
      const rows = list.filter((r) => r?.tool && r.tool !== 'help').map((r) => JSON.stringify({ at: clock(), tool: String(r.tool).slice(0, 40), action: oneLine(r.args?.action || '', 30), ok: r.ok !== false }));

      if (rows.length > 0) {
        fs.mkdirSync(path.dirname(files.acts), { recursive: true });
        fs.appendFileSync(files.acts, `${rows.join('\n')}\n`);

        if (fs.statSync(files.acts).size > 512 * 1024) fs.writeFileSync(files.acts, `${tailJsonl(files.acts, 200 * 1024).map((x) => JSON.stringify(x)).join('\n')}\n`);
      }
    } catch (error) { onErr('做过的事')(error); }
  }

  // ── 换会话 ──────────────────────────────────────────────────────────────
  let rotateReason = { why: '', at: 0 };

  /**
   * 睡醒时主动换（跟大姐「睡醒换新会话」一样）：夜里睡下、睡够三小时、醒了六小时内、这段会话开始以后醒的、会话装过两成，就换一次（一次醒只换一回）。
   * 返回换的说法（'睡了一觉'）或 ''。config 的 rotateOnWake=false 就不换。
   */
  function rotateWhy({ startedAt = 0, lastInput = 0, roll = 250_000 } = {}) {
    if (cfg.rotateOnWake === false) return '';

    const w = body?.lastWoke?.();
    const now = clock();

    if (!w || w.mode === 'nap' || !(Number(w.at) > Number(startedAt))) return '';
    if (Number(w.at) - Number(w.from) < EXTRA_TIMING.rotateWakeSleptMs || now - Number(w.at) > EXTRA_TIMING.rotateWakeFreshMs) return '';
    if (!(Number(lastInput) / (Number(roll) || 250_000) >= (Number(cfg.rotateOnWakeMinRatio) || EXTRA_TIMING.rotateWakeMinRatio))) return '';
    if (readJson(files.rotateWake, {})?.wokeAt === w.at) return '';

    try { writeJson(files.rotateWake, { wokeAt: w.at, at: now }); } catch (error) { onErr('睡醒换会话')(error);

 return ''; }

    rotateReason = { why: 'wake', at: now };

    return '睡了一觉';
  }

  /** 这段会话里的「一辈子」：别人说的、她说的（聊天记录），做过的事（acts.jsonl）。 */
  function lifeOf(old) {
    const from = Number(old?.startedAt) || 0, to = Number(old?.endedAt) || clock();
    const inRange = (r) => Number(r.at) >= from && Number(r.at) <= to;
    const chat = tailJsonl(files.chat, 3 * 1024 * 1024).filter(inRange).filter((r) => !r.silent).map((r) => (String(r.uid) === selfId
      ? { at: Number(r.at), kind: 'said', text: oneLine(r.text, 300) }
      : { at: Number(r.at), kind: 'heard', text: `${roleName(String(r.uid)) || oneLine(r.who, 16) || '某人'}（${placeOf(r.key)}）：${oneLine(r.text, 300)}` }));
    const acts = tailJsonl(files.acts, 256 * 1024).filter(inRange).map((r) => ({ at: Number(r.at), kind: 'tool', name: String(r.tool), text: `${r.action || ''}${r.ok === false ? '（没做成）' : ''}`.trim() }));

    return [...chat, ...acts].sort((a, b) => a.at - b.at);
  }

  /**
   * 新会话开头的交接（sanmei.mjs 在「这是新会话的开头」那段后面拼）：心情、感受最深的瞬间、交接.md、碎碎念、【刚才在干嘛】。
   * old：刚结束的那段会话（session.past 最后一条：threadId、startedAt、endedAt）。旧会话整段存进 脑子/归档/轮回/（同一段只存一次）。
   */
  function handoff({ old = null } = {}) {
    const now = clock();
    const why = rotateReason.why === 'wake' && now - rotateReason.at < 10 * MIN ? 'wake' : 'size';
    const parts = [];
    const push = (s) => { const v = String(s || '').trim();

      if (v) parts.push(v); };

    try { const m = String(mood.handoff() || '').trim();

      push(m ? `[那会儿的心情和原因]\n${cap(m, 800)}` : ''); } catch (error) { onErr('交接·心情')(error); }

    try { push(episodes.handoffBlock('', { hours: 72, max: 3, title: '[感受最深的几个瞬间（我自己留下的）]\n' })); } catch (error) { onErr('交接·瞬间')(error); }

    try {
      const st = fs.statSync(B.handoff);
      const text = readText(B.handoff).trim();
      const fresh = why === 'wake' || now - st.mtimeMs < 24 * HOUR; // 太长换的只带一天内写过的（太旧的会误导），跟大姐一样

      if (text && fresh) { const p = bp(st.mtimeMs);

        push(`[我给自己写的交接（${relHome(B.handoff)}，${p.mo}月${p.d}日 ${p.hm} 写的）]\n${cap(text, EXTRA_LIMITS.handoffFile)}`); }
    } catch { /* 没写 */ }

    try { const r = recentRambling(readText(B.rambling), EXTRA_LIMITS.handoffRambling);

      push(r ? `[我最近的碎碎念]\n${r}` : ''); } catch (error) { onErr('交接·碎碎念')(error); }

    try {
      const life = old ? lifeOf(old) : [];
      const saved = readJson(files.lives, {}) || {};

      if (life.length > 0 && old?.threadId && !saved[old.threadId]) {
        const name = writeLife(B.pastLivesDir, { key: 'main', label: '白珑', sid: String(old.threadId).slice(0, 12), life, skewMs: Number(skewMs()) || 0 });

        if (name) { saved[old.threadId] = Date.now(); writeJson(files.lives, Object.fromEntries(Object.entries(saved).slice(-60))); log(`[脑子·补齐] 轮回存好了：${name}（${life.length} 条）`); }
      }

      push(cap(trailBlock(life, { skewMs: Number(skewMs()) || 0 }), EXTRA_LIMITS.trail));
    } catch (error) { onErr('交接·轮回')(error); }

    if (parts.length === 0) return [];

    const head = `[这是新的一段会话（${why === 'wake' ? '睡了一觉换的' : '上一段聊得太长了，换了一段新的'}）：下面是我自己留下来的——心情、交接，还有最近的事，翻翻就能接上，不用跟谁提换会话的事。]`;

    return [cap(`${head}\n${parts.join('\n\n')}`, EXTRA_LIMITS.handoff)];
  }

  // ── 后台 ────────────────────────────────────────────────────────────────
  const handles = [];
  const every = (ms, fn, firstMs = 0) => {
    const run = () => { try { const r = fn();

      if (r?.catch) r.catch(onErr('后台')); } catch (error) { onErr('后台')(error); } };

    const h = setInterval(run, ms);

    h.unref?.();
    handles.push(h);

    if (firstMs) { const f = setTimeout(run, firstMs);

      f.unref?.();
      handles.push(f); }
  };

  // 后台随便逛：qq_explore（不填 myself）写请求，这里取走，用二姐那份 createExplorer 在后台逛（问模型用她自己的 Codex 不留会话那种）
  const exploreChat = deps.exploreChat || (async (system, user) => {
    if (!ask) throw new Error('没有模型');

    const r = await ask(user, { system });

    if (!r?.ok) throw new Error(r?.error || '没回话');

    return { data: extractJson(r.text), usage: { prompt: Number(r.usage?.input_tokens) || 0, completion: Number(r.usage?.output_tokens) || 0 } };
  });
  const explorer = (net || deps.exploreChat) && cfg.explore?.enabled !== false ? createExplorer({
    rootDir: root, stateDir, impressionsFile: files.explored, stateFile: files.exploreList, withDouyin: false, chat: exploreChat,
    persona: () => { const t = readText(files.persona); const cut = t.indexOf('【我怎么把话写出去】');

      return `${(cut > 0 ? t.slice(0, cut) : t).trim().slice(0, 900)}\n\n（这会儿是我自己的空闲时间，在后台随便逛；只按要求的格式回。）`; },
    ownerName: OWN, growth: { read: () => readGrowthFile(B.growth), append: (o) => appendGrowthLine(B.growth, { ...o, name: '白珑' }) },
    dirs: { works: B.worksDir, handbook: B.handbookDir }, relOf: relHome, log: (m) => log(String(m).replace('[explore]', '[随便逛]')),
    isAsleep: () => asleep(), realNow: () => new Date(real(clock())), dailyRounds: Number(cfg.exploreDailyRounds) || 16,
    onFinished: (summary) => {
      writeBgStatus(files.exploreBg, null);

      try { body?.record?.({ type: 'explored' }); } catch { /* 记不下就算了 */ }

      if (summary?.kind === 'write' && summary.items?.length) { try { body?.record?.({ type: 'created', kind: 'work' }); } catch { /* 同上 */ } }

      const p = bp(clock());
      played = { id: `${clock()}`, text: playedBlock(summary, { clock: `${p.mo}月${p.d}日 ${p.hm}`, ownerName: OWN(), worksRel: relHome(B.worksDir), growthRel: relHome(B.growthDir) }) };

      if (asleep()) { log('[随便逛] 逛完了，她睡着了，不叫（醒来那一轮看得到）');

 return; }

      wake('后台逛完回来了');
    },
  }) : null;

  /** 取一次请求（测试也直接叫）：有就开逛，返回去逛什么；没有返回 ''。 */
  function exploreTick() {
    if (!explorer) return '';

    let req = null;

    try { if (fs.existsSync(files.exploreReq)) req = takeExploreRequest(files.exploreReq); } catch { req = null; }

    if (!req) return '';

    try {
      explorer.start(req);
      writeBgStatus(files.exploreBg, { kind: req.kind, startedAt: clock() });
      log(`[随便逛] 去${ACTIVITY_LABEL[req.kind] || req.kind}了，在后台`);

      return req.kind;
    } catch (error) {
      log(`[随便逛] 没去成：${error?.message ?? error}`);
      played = { id: `${clock()}`, text: `[刚才说去随便逛，没去成：${oneLine(error?.message ?? error, 120)}]` };

      if (!asleep()) wake('随便逛没去成');

      return '';
    }
  }

  /** 群里的话喂给黑话学习（她自己没醒的那些群消息也算，从 chat.jsonl 读）。返回喂了几句。 */
  function slangTick() {
    if (cfg.slang?.enabled === false) return 0;

    const since = Number(readJson(files.slangFed, {})?.at) || clock() - 10 * MIN;
    const rows = chatRows(400 * 1024).filter((r) => Number(r.at) > since && String(r.key || '').startsWith('group:') && String(r.uid) !== selfId && !r.silent);
    for (const r of rows) slang.feed(String(r.key), oneLine(r.who, 16) || '某人', String(r.text || ''));

    if (rows.length > 0) { try { writeJson(files.slangFed, { at: Math.max(...rows.map((r) => Number(r.at))) }); } catch { /* 下回多喂几句也不要紧 */ } }

    return rows.length;
  }

  let guard = null;

  if (net) {
    try { weather?.start?.(); } catch (error) { onErr('天气')(error); }

    if (explorer) { writeBgStatus(files.exploreBg, null); every(5000, exploreTick); } // 程序刚起：没有在逛的（工具那边看到这个文件才知道后台逛接上了）

    every(MIN, slangTick, 30e3);

    // 保底（跟姐姐们一样，brain-guard.js）：每 30 分钟给她的脑子和本子做快照，被删、被清空、缩到两成以下就放回，报妈妈信箱，再给她留一句话
    guard = startBrainGuard({ who: WHO, name: '白珑',
      sources: guardSources(B, stateDir),
      snapRoot: path.join(root, 'state', 'brain-snapshots', WHO), skewMs: () => skewMs(), enabled: cfg.brainGuard?.enabled !== false,
      log: (m) => log('[保底]', m), onError: onErr('保底'),
      reportIncident: async (text) => {
        const tok = fs.readFileSync(path.join(root, 'state', 'console-token'), 'utf8').trim();
        const port = Number(readJson(path.join(root, 'config.json'), {})?.consolePort) || 3100;
        const r = await (await fetch(`http://127.0.0.1:${port}/api/mom/incident`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-console-token': tok },
          body: JSON.stringify({ text, from: '保底（白珑）', notice: true }), signal: AbortSignal.timeout(10e3) })).json();

        if (!r?.ok) throw new Error(r?.error || '桥接没回应');

        return r.id;
      },
      leaveNote: (text) => { appendSanmeiNote(stateDir, { from: '妈妈', text, now: clock() }); } });
  }

  return {
    take, commit, noteActs, rotateWhy, handoff, exploreTick, slangTick, slang,
    stop: () => { for (const h of handles) { clearInterval(h); clearTimeout(h); }

      try { weather?.stop?.(); } catch { /* 不管 */ }

      try { guard?.stop?.(); } catch { /* 不管 */ } },
  };
}
