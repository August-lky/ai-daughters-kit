// 白珑（三妹，who='sanmei'）的「脑子」：醒来时看到的那些块、心、当下整理、夜里的整理（2026-12-16 老大「全部都接上」）。
//
// 每一样都跟大姐 sister/sister.mjs 用同一个模块（不另写一套）；她这边只管：读哪个文件、什么时候叫、说过的记账。
//   醒来提示里的块（blocks，每回合 buildPrompt 在身上那几句后面拼）：
//     【当下】（src/now-facts.js，整份一次、之后只给变了的几行，src/section-delta.js 跟大姐同一个 sectionDelta）
//     【刚感觉到】（src/sense-now.js）、【心里的余温】（src/afterglow.js，换新会话带一次、姐姐们那边强的随时一句）
//     【心里】（src/heart.js 的 surfaceLine，没变不重发）、昨晚的梦（src/dream-note.js，一次）
//     【此刻的我】【灵魂内核】（src/self-now.js、soul-core.js：她写了才有，一个会话给一次、改了再给）、睡前那句提醒（一晚一次）
//     成长札记（src/growth-notes.js）、【心情】（src/mood.js）、【大姐此刻】【二姐此刻】（src/sibling-now.js）：没变不重发
//     【可能想起的】（src/brain-client.js 的 brainRecall，同一会话 3 小时内给过的不再给）+ 想起经历过的、判定门（大姐同款）
//     【棋盘上】（src/chess-game.js 写的 共享/棋局/.告诉-sanmei.json）
//     【碰到你的】（src/touch.js 的 touchLine，跟大姐同一句；回合跑成了才 markKnown，说过的不再说）
//     2026-12-16 补齐（wake-extras.mjs）：【家·灯塔】、老爹在不在家、天上、守灯、要换会话了、口头禅和回话样子、本本待办、月志、合写的书、真人短句、
//       我有什么、群里的说法、我想试试、照镜子、碎碎念、最近学会的梗、最近在玩什么、睡前整理、记错了、刚好看到的、后台逛完、歌词雷达；
//       换会话交接（handoff）、睡醒主动换（rotateWhy）、爱好进身体动静（noteActs）、后台逛、黑话学习、脑子保底快照。
//   被碰（跟大姐 sister.mjs 的触碰叫醒、老爹在家的动静一样）：睡着被推、被摇，按睡眠阶段判醒不醒（body.judgeTouch）、写回结果（碰的那边在等）；
//     醒着被老爹、大姐、二姐碰了，叫她一轮（20 秒内的攒成一回），那一轮的【碰到你的】里看得到。
//   说过的记账：state/brain-shown.json。这一回合跑成了（commit）才记，没跑成（discard）下回合照样给——跟大姐「这一轮跑成了才记」一样。
//   她一个 Codex 常驻会话（提示每回合都进会话历史），所以块都尽量短、能不重复就不重复；换新会话（newSession）整份重给一次。
//
// 心和当下整理要调模型：用 sanmei/codex-engine.mjs 的 askCodexOnce（不留会话、工具全关；额度是老大 Codex 账号的，跟她说话同一份）。
//   心：醒着时 6 小时想一次、一天最多 2 次、重的冲动一天最多叫醒 1 次（跟大姐同一组数）；心里话写进 脑子/日子/心里话/。
//   当下：老大、大姐、二姐、她自己说的话（state/chat.jsonl）+ 老爹在家真做的事，等这阵话说完再整理（shouldIntegrateNow，跟大姐同一条规则）。
//   config：heart.enabled=false 关心和当下整理；nowFacts.enabled=false 只关当下整理；helperModel / helperEffort 换这两样用的模型、力度（默认跟她说话一样）。
// 夜里（身体睡下 night / told）：聊天记录整理成 md（state/chatlog-md，记忆服务的 extraSources）、睡眠回放和梦（记忆服务 /sleep-replay、/dreams）、
//   scripts/experience-run.mjs --who sanmei --night（经历库 L1/L2、记忆整合、灵魂后几层、月志），写进她自己的脑子目录。
// 妈妈回信：state/mom-mailbox/letters.json 里 key=sanmei 的信状态变了，留一句进她的 留言.jsonl，再叫她醒一下（睡着不叫，醒了再说）。
// 出任何错只记一行日志，不影响她说话。号码只在内存里比，不进日志、不进提示。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { spawn } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { createNowFacts, renderNow, integratePrompt, parseOps, shouldIntegrateNow, placeScopeOf } from '../src/now-facts.js';
import { createSenseNow } from '../src/sense-now.js';
import { createAfterglow, afterglowMode, afterglowAsk, parseAfterglow } from '../src/afterglow.js';
import { HEART_DEFAULTS, heartPrompt, heartRecallQuery, parseHeart, appendThought, readHeartState, saveHeartState, heartDue, recordThought, surfaceLine, applyFeelings } from '../src/heart.js';
import { replayAndDream } from '../src/dream-note.js';
import { createSelfNow } from '../src/self-now.js';
import { createSoulCore } from '../src/soul-core.js';
import { readGrowthFile, pickGrowthRows, growthLines } from '../src/growth-notes.js';
import { createMoodStore, moodPushFile } from '../src/mood.js';
import { siblingNowLine, bodyFacts } from '../src/sibling-now.js';
import { brainRecall, brainHeartRecall, formatRecallBlock, recallQueryFromLines, postJson } from '../src/brain-client.js';
import { createExperienceRecall } from '../src/experience-recall.js';
import { createGateRemind } from '../src/gate-remind.js';
import { createImpressions } from '../src/impressions.js';
import { readOwnerEvents, ownerEventLine } from '../src/owner-home.js';
import { pendingNotes as chessPendingNotes, markNoted as chessMarkNoted } from '../src/chess-game.js';
import { freshRecall, sectionDelta } from '../src/section-delta.js';
import { appendSanmeiNote } from '../src/sanmei-ops.js';
import { touchLine, markKnown as markTouchKnown, knownTouchIds, pendingWakeTouches, noteWakeResult, wakeByOf } from '../src/touch.js';
import { HOME_DIR_NAME } from '../src/home.js';
import { skewMs as bjSkewMs, bjParts } from '../src/bj-time.js';
import { residentBrain, sanmeiChatLabelOf, writeChatLogMd } from '../sister/qq-mcp-who.mjs';
import { askCodexOnce, findCodexExe } from './codex-engine.mjs';
import { ownerNamesOf } from '../src/mind-shadow.js';
import { createSanmeiExtras, sanmeiPeopleBlock } from './wake-extras.mjs'; // 2026-12-16 补齐：家·灯塔、老爹在不在、天上、守灯、成长类小块、换会话交接、后台逛、保底（见 wake-extras.mjs 头注）

const WHO = 'sanmei';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const MIN = 60e3;
const HOUR = 60 * MIN;
const noop = () => {};

/** 心的节奏：跟大姐同一组（她的心也吃额度，先省着用）。 */
export const SANMEI_HEART = Object.freeze({ ...HEART_DEFAULTS, everyMs: 6 * HOUR, maxThinksPerDay: 2, maxImpulseWakesPerDay: 1 });

export const BRAIN_TICK = Object.freeze({
  nowEveryMs: MIN, // 多久看一次该不该整理当下
  nowGapMs: 5 * MIN, // 两次整理至少隔这么久
  sectionRefreshMs: 6 * HOUR, // 成长札记、心情这种：同一会话隔这么久再给一次（跟大姐 sectionOnce 一样）
  pageRefreshMs: 24 * HOUR, // 此刻的我、灵魂内核：一个会话给一次、改了再给，一天兜底再给一次
  siblingRefreshMs: 12 * HOUR,
  chatMdEveryMs: 30 * MIN, // 聊天记录整理成 md（给记忆服务收）
  momEveryMs: MIN,
  chessEveryMs: 30e3,
  chessWakeGapMs: 5 * MIN, // 棋盘上有事叫她，至少隔这么久（没跑成也不会一直叫）
  touchEveryMs: 2000, // 看有没有人碰她（睡着被碰要几秒内判醒不醒，碰的那边在等）
  touchWakeGapMs: 20e3, // 醒着被碰叫她一轮，至少隔这么久（连着碰的几下攒成一回）
  moodToGlowMs: 2 * MIN,
  nightTimeoutMs: 30 * MIN,
  recallTimeoutMs: 1500,
});

const NOW_SYSTEM = '你在帮白珑整理她心里的「当下」。只按要求的格式一行一个改动，不加别的话，不用 JSON。';
const HEART_TAIL = '\n\n（这会儿没人跟你说话，这是你自己心里。照下面要求的样子写字就行，不用 JSON，不用回谁。）';
const MOM_SAY = Object.freeze({ answered: '妈妈回你了', 'waiting-owner': '妈妈看过了，要先问问老大', done: '妈妈把你想要的弄好了', failed: '妈妈这回没弄成', declined: '老大这回先不改' });

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return d; } };

function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

/** 文件最后一段按行读 JSON（聊天记录越来越长，只读尾巴）。 */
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

const hash = (s) => crypto.createHash('sha1').update(String(s)).digest('hex').slice(0, 16);
const clip = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);

/** 人设卡里「我是谁」到「底线」那几段（心用：不要回话格式那段，免得她以为要交 JSON）。 */
export function personaBase(text, max = 2500) {
  const t = String(text || '');
  const cut = t.indexOf('【我怎么把话写出去】');

  return (cut > 0 ? t.slice(0, cut) : t).trim().slice(0, max);
}

/**
 * 起起来。opts：cfg（她的 config.json）、log、root、stateDir、ids（{ ownerId, sisterId, fishId, selfId, houseKey() }，只在内存里）、
 * body（sanmei/body-tick.mjs 起的那个：asleep / judgeTouch / wakeUp，被碰用）、asleep()（身体睡没睡，不给就问 body）、wake(why)（叫她自己醒一回）、ask(prompt, { system })（测试换假的；不给就用 Codex）、
 * clock、skewMs()、post（记忆服务，测试换假的）、spawnNight（夜里整理的子进程，测试换假的）、timers（false = 不起定时器，测试用）。
 * 返回 { blocks, commit, discard, onSleep, nowStep, heartStep, exportChat, pollMom, chessTick, stop }；起不来返回一个什么都不做的。
 */
export function startSanmeiBrain(opts = {}) {
  try { return createSanmeiBrain(opts); } catch (error) {
    try { opts.log?.('[脑子] 没起来（不影响她说话）：', error?.message ?? error); } catch { /* 不管 */ }

    const none = async () => [];

    return { blocks: none, commit: noop, discard: noop, onSleep: noop, nowStep: async () => null, heartStep: async () => null, exportChat: () => 0, pollMom: () => 0, chessTick: () => false, touchTick: () => false,
      noteActs: noop, rotateWhy: () => '', handoff: () => [], stop: noop };
  }
}

function defaultAsk(cfg, stateDir, log) {
  let exe = null;

  return async (prompt, { system = '' } = {}) => {
    exe = findCodexExe(cfg.codexExe) || exe; // 2026-12-18 商店版更新后旧路径没了，每次都过一遍（有缓存，不慢）

    if (!exe) return { ok: false, error: '找不到 Codex' };

    return askCodexOnce({ exe, prompt, system, workDir: path.join(stateDir, 'work-helper'), model: cfg.helperModel || cfg.model, effort: cfg.helperEffort || cfg.effort || 'medium', log });
  };
}

function defaultSpawnNight({ root, skew, cfg, log }) {
  const exe = findCodexExe(cfg.codexExe);
  const args = [path.join(root, 'scripts', 'experience-run.mjs'), '--root', root, '--who', WHO, '--night', '--skew-ms', String(skew), ...(exe ? ['--codex-exe', exe] : [])];
  const child = spawn(process.execPath, args, { cwd: root, windowsHide: true });
  let out = '';
  child.stdout.on('data', (d) => { out = `${out}${d}`.slice(-20_000); });
  child.stderr.on('data', (d) => { out = `${out}${d}`.slice(-20_000); });
  const timer = setTimeout(() => { try { child.kill(); } catch { /* 已经退了 */ } }, BRAIN_TICK.nightTimeoutMs);
  child.on('close', () => { clearTimeout(timer);

 for (const l of out.trim().split('\n').filter(Boolean).slice(-6)) log(`[夜里整理] ${l.trim()}`); });
  child.on('error', (e) => { clearTimeout(timer); log('[夜里整理] 没起来：', e?.message ?? e); });

  return child;
}

export function createSanmeiBrain({ cfg = {}, log = noop, root = ROOT, stateDir = path.join(root, 'sanmei', 'state'), ids = {}, body = null, asleep = () => Boolean(body?.asleep?.()), wake = noop,
  ask = null, clock = () => Date.now(), skewMs = () => { try { return Number(bjSkewMs()) || 0; } catch { return 0; } }, post = postJson, spawnNight = null, timers = true, extrasDeps = {} } = {}) {
  const B = residentBrain(root, WHO);
  const { ownerId = '', sisterId = '', fishId = '', selfId = '' } = ids;
  const houseKey = () => { try { return ids.houseKey?.() || ''; } catch { return ''; } };

  const askModel = ask || defaultAsk(cfg, stateDir, log);
  const errs = new Map();
  const onErr = (tag) => (e) => { const n = errs.get(tag) || 0;

    errs.set(tag, n + 1);

    if (n < 5) log(`[脑子] ${tag} 出错（不影响她说话）：`, e?.message ?? e); };

  const files = {
    shown: path.join(stateDir, 'brain-shown.json'), heart: path.join(stateDir, 'heart.json'), nowState: path.join(stateDir, 'now-integrate.json'),
    dream: path.join(stateDir, 'dream-note.json'), momTold: path.join(stateDir, 'mom-told.json'), chat: path.join(stateDir, 'chat.jsonl'),
    chatMd: path.join(stateDir, 'chatlog-md'), persona: path.join(root, 'sanmei', 'persona.md'), letters: path.join(root, 'state', 'mom-mailbox', 'letters.json'),
  };
  const nowFacts = createNowFacts(B.nowFacts);
  const senseNow = createSenseNow(root, WHO);
  const afterglow = createAfterglow({ root, who: WHO });
  const selfNow = createSelfNow({ file: B.selfNow, archiveDir: B.selfNowArchive });
  const soul = createSoulCore({ file: B.soulCore, archiveDir: B.soulCoreArchive, changeLog: B.soulChanges });
  const mood = createMoodStore({ file: B.mood, pushFile: moodPushFile(stateDir, WHO) });
  const expRecall = createExperienceRecall(B.dir, { root });
  const gateRemind = createGateRemind(B.dir, { root });
  const impressions = createImpressions(B.impressions, { exempt: [ownerId, fishId, sisterId].filter(Boolean) });
  const labelOf = sanmeiChatLabelOf({ ownerQQ: ownerId, sisterQQ: sisterId, fishQQ: fishId });
  const recallShown = { sid: null, at: new Map() }; // 想起的会话级去重（跟大姐一样只在内存里）
  const glowKeyOf = (where) => ({ key: String(where || ''), scope: /私聊|^和/.test(String(where || '').trim()) ? 'private' : 'public' });

  let ledger = { epoch: 0, sections: {}, now: null, heartShownText: '', sibling: null, nudgedFor: '', x: {}, xd: {}, ...readJson(files.shown, {}) };
  let pending = null; // 这一回合给了、还没跑成的：{ draft, dream, chess, touch }

  const roleName = (uid) => (uid === ownerId ? '老大' : uid === sisterId ? '大姐' : uid === fishId ? '二姐' : uid === selfId ? '你' : '');
  const extras = createSanmeiExtras({ root, stateDir, B, cfg, log, clock, skewMs, asleep, ids, placeOf: (k) => placeOf(k), wake, post, ask: askModel, body, timers, deps: extrasDeps });

  /** 这句话在哪说的（当下整理、心里用）：和老大 / 和大姐 / 和二姐 / 小房子 / 某个群 / 跟别人私聊。 */
  function placeOf(key) {
    const k = String(key || '');

    if (k === `private:${ownerId}`) return '和老大';
    if (k === `private:${sisterId}`) return '和大姐';
    if (k === `private:${fishId}`) return '和二姐';
    if (k && k === houseKey()) return '小房子';

    return k.startsWith('group:') ? '某个群' : '跟别人私聊';
  }

  const hmOf = (ms) => bjParts(ms, { skewMs: skewMs() }).hm;

  /** 聊天记录里 sinceAt 以后的句子：onlyFamily = 只要老大、大姐、二姐和她自己说的。 */
  function chatSince(sinceAt, { onlyFamily = false, max = 30, chars = 120 } = {}) {
    const rows = tailJsonl(files.chat).filter((r) => Number(r.at) > sinceAt && !r.silent && r.key);
    const picked = onlyFamily ? rows.filter((r) => roleName(String(r.uid))) : rows;

    return picked.slice(-max).map((r) => ({ at: Number(r.at), key: r.key, where: placeOf(r.key), owner: String(r.uid) === ownerId,
      line: `[${hmOf(Number(r.at))}] ${roleName(String(r.uid)) || clip(r.who, 16) || '某人'}：${clip(r.text, chars)}` }));
  }

  // ── 醒来提示里的块 ──────────────────────────────────────────────────────
  function syncBodyNow(t) {
    const b = bodyFacts(root, WHO, { now: t });
    nowFacts.setSlot('body:self', b.self, { now: t, source: '身体' });
    nowFacts.setSlot('home:sib', b.sib, { now: t, source: '家' });
  }

  async function recallBlocks({ key, isGroup, fresh, sid }) {
    if (cfg.brainRecall?.enabled === false) return [];

    const lines = fresh.filter((x) => String(x.uid) !== selfId && !x.silent).map((x) => `${x.who || '某人'}：${x.text}`);
    const q = recallQueryFromLines(lines);

    if (!q) return [];

    const isHouse = Boolean(key) && key === houseKey();
    const sibling = key === `private:${sisterId}` || key === `private:${fishId}`;
    const viewerLog = labelOf(key).replace(/^-/, '') || '(无会话段)';
    const viewer = key === `private:${ownerId}` ? { ownerPrivate: true, session: '老大' } : sibling ? { ownerPrivate: false, session: '' } : { ownerPrivate: false, session: viewerLog };
    const out = [];

    if (cfg.experienceRecall?.enabled !== false) { try { out.push(await expRecall.take({ query: q.query, viewer, seenKey: sid })); } catch { /* 想不起就不带 */ } }

    if (cfg.gateRemind?.enabled !== false) { try { out.push(gateRemind.take({ viewer, family: key === `private:${ownerId}` || sibling || isHouse })); } catch { /* 读不到就不递 */ } }

    try {
      const r = await brainRecall({ brain: WHO, query: q.query, prev: q.prev, mode: isGroup && !isHouse ? 'group' : 'private', viewerKey: key, viewerLog,
        timeoutMs: Number(cfg.brainRecall?.timeoutMs) || BRAIN_TICK.recallTimeoutMs, post });
      out.push(formatRecallBlock(freshRecall(r, recallShown, sid, clock())));
    } catch { /* 服务没起来就算了 */ }

    return out;
  }

  /**
   * 这一回合要拼进她提示的几段（每段一个字符串，调用方用空行接起来）。ctx：key、isGroup、isSelf、fresh（新来的 { uid, who, text }）、newSession。
   * 调了 blocks 以后，回合跑成了叫 commit()，没跑成叫 discard()。
   */
  async function blocks({ key = '', isGroup = false, isSelf = false, fresh = [], recent = [], newSession = false } = {}) {
    const t = clock();
    const draft = structuredClone(ledger);

    if (newSession) Object.assign(draft, { epoch: (Number(draft.epoch) || 0) + 1, sections: {}, now: null, heartShownText: '', sibling: null, x: {} }); // x：补齐那几块这个会话给过的（xd 按天按夜的不清）

    const sid = String(draft.epoch || 0);
    const out = [];
    const next = { draft, dream: '', chess: [], touch: [] };
    const add = (s) => { const v = String(s || '').trim();

      if (v) out.push(v); };

    const once = (name, text, refreshMs = BRAIN_TICK.sectionRefreshMs) => {
      if (!text) return '';

      const h = hash(text), prev = draft.sections[name];

      if (prev && prev.h === h && t - (Number(prev.at) || 0) < refreshMs) return '';

      draft.sections[name] = { h, at: t };

      return text;
    };

    const step = (tag, fn) => { try { fn(); } catch (error) { onErr(tag)(error); } };

    step('碰到你的', () => {
      if (asleep()) return;

      const tl = touchLine(root, WHO, t);
      add(tl.text);
      next.touch = tl.ids;
    });
    step('当下', () => {
      syncBodyNow(t);
      const cur = renderNow(nowFacts.valid(t), { viewer: 'mixed', now: t, skewMs: skewMs() });
      const d = sectionDelta(draft.now, cur, { now: t, title: '【当下 · 之后变了的】（整份上面给过）' });
      add(d.text);
      draft.now = d.next;
    });
    step('刚感觉到', () => { if (!asleep()) add(senseNow.take({ now: t, skewMs: skewMs() })); });
    step('余温', () => {
      const m = afterglowMode(cfg);

      if (m === 'off') return;

      const w = afterglow.wake('main', { now: t, viewer: 'owner', sid, mode: m, onlyNewSession: true });

      if (w.text && m === 'shadow') afterglow.log('wake', { place: 'main', ids: w.ids, sibling: w.sibling, text: w.text });
      if (m === 'on') add(w.text);
    });
    step('心', () => {
      if (cfg.heart?.enabled === false) return;

      const hs = readHeartState(files.heart);
      const r = surfaceLine(hs, { target: 'main', now: t, cfg: SANMEI_HEART });

      if (r.impulseShown) saveHeartState(files.heart, { ...hs, impulse: { ...hs.impulse, shown: true } });
      if (r.text && r.text !== draft.heartShownText) { add(r.text); draft.heartShownText = r.text; }
    });
    step('梦', () => {
      const d = readJson(files.dream);

      if (d?.text && !d.shown) { add(`[昨晚的梦：${String(d.text).replace(/^【昨晚的梦】/, '').trim()}]`); next.dream = d.sleepId || d.text; }
    });
    step('此刻的我', () => { add(once('selfNow', selfNow.promptBlock(), BRAIN_TICK.pageRefreshMs)); add(once('soul', soul.promptBlock(), BRAIN_TICK.pageRefreshMs)); });
    step('睡前', () => {
      const bp = bjParts(t, { skewMs: skewMs() });
      const night = bp.h >= 22 || bp.h < 4;
      const nightOf = bjParts(t - 5 * HOUR, { skewMs: skewMs() }).day;

      if (!night || draft.nudgedFor === nightOf || !(isSelf || key === `private:${ownerId}`)) return;

      const nudge = [selfNow.bedtimeNudge(t), soul.reflectionNudge()].filter(Boolean).join('\n');

      if (nudge) { add(`[${nudge}]`); draft.nudgedFor = nightOf; }
    });
    step('成长札记', () => {
      const rows = readGrowthFile(B.growth);
      const rel = path.relative(B.home, B.growth).split(path.sep).join('/');

      if (rows.length === 0) { add(once('growth', `[我的成长札记还是空的。读东西、过日子时有了新的理解，想记就用 qq_growth_note 记一句（会写进 ${rel}）；没有就不用记。]`));

 return; }

      const picked = pickGrowthRows(rows, { recent: 3, older: 2, seed: `${sid}|${bjParts(t, { skewMs: skewMs() }).day}` });
      const span = picked.older.length > 0 ? '最近 3 条，外加随手翻出的几条以前的' : '最近几条';
      add(once('growth', `[我的成长札记（${rel}，${span}）：\n${growthLines(picked, { width: 90 }).join('\n')}\n这些是我自己慢慢长出来的理解，自然带进说话里就好，不用念出来；有了新的感悟，想记就用 qq_growth_note 记一句。]`));
    });
    step('心情', () => add(once('mood', mood.line())));
    // 2026-12-16 【对这个人的印象】【亲近】（大姐私聊、群里都带）：私聊、小房子、外面的群都给；同一处没变的这个会话里不重复给（隔 sectionRefreshMs 再给一次）
    step('印象', () => {
      if (isSelf || !key) return;

      add(once(`people:${key}`, sanmeiPeopleBlock({ key, recent, ids: { ownerId, sisterId, fishId, selfId }, impressions, indexDir: B.indexDir, ownerNames: ownerNamesOf(root, WHO) })));
    });
    step('对方此刻', () => {
      const sn = siblingNowLine(root, WHO, { now: t });

      if (sn && (draft.sibling?.text !== sn || t - (Number(draft.sibling?.at) || 0) > BRAIN_TICK.siblingRefreshMs)) { add(sn); draft.sibling = { text: sn, at: t }; }
    });
    step('棋盘', () => {
      const notes = chessPendingNotes(root, WHO);

      if (notes.length > 0) { add(`【棋盘上】\n${notes.slice(-6).map((n) => `· ${n.text}`).join('\n')}`); next.chess = notes; }
    });
    // 2026-12-16 补齐：家·灯塔、老爹在不在、天上、守灯、成长类小块……（wake-extras.mjs；记账在 draft.x / draft.xd，跑成了才落盘）
    try { for (const b of await extras.take({ t, draft, once, isSelf, key, fresh, sid, next })) add(b); } catch (error) { onErr('补齐')(error); }

    if (!isSelf && fresh.length > 0) { try { for (const b of await recallBlocks({ key, isGroup, fresh, sid })) add(b); } catch (error) { onErr('想起')(error); } }

    pending = next;

    return out;
  }

  /** 这一回合跑成了：给过的记账。 */
  function commit() {
    const p = pending;
    pending = null;

    if (!p) return;

    ledger = p.draft;

    try { writeJson(files.shown, ledger); } catch (error) { onErr('记账')(error); }

    if (p.dream) {
      try { const d = readJson(files.dream);

        if (d && (d.sleepId || d.text) === p.dream) writeJson(files.dream, { ...d, shown: true, shownAt: clock() }); } catch (error) { onErr('梦')(error); }
    }

    if (p.chess.length > 0) try { chessMarkNoted(root, WHO, p.chess); } catch (error) { onErr('棋盘')(error); }

    if (p.touch.length > 0) try { markTouchKnown(root, WHO, p.touch); } catch (error) { onErr('碰到你的')(error); }

    try { extras.commit(p); } catch (error) { onErr('补齐')(error); }
  }

  /** 这一回合没跑成：什么都不记，下回合照样给。 */
  const discard = () => { pending = null; };

  // ── 当下整理（跟大姐 nowStep 同一套规则） ───────────────────────────────
  let nowBusy = false;

  async function nowStep() {
    if (nowBusy || cfg.heart?.enabled === false || cfg.nowFacts?.enabled === false || asleep()) return null;

    const ns = readHeartState(files.nowState);
    const now = clock();

    if (now - (Number(ns.ranAt) || 0) < BRAIN_TICK.nowGapMs) return null;

    const sinceAt = Number(ns.lastAt) || now - HOUR;
    const rows = chatSince(sinceAt, { onlyFamily: true, max: 30 });
    const homeEvs = readOwnerEvents(root, WHO, sinceAt);

    if (rows.length === 0 && homeEvs.length === 0) return null;

    const homeAts = homeEvs.map((e) => Number(e.at));
    const allAts = [...rows.map((r) => r.at), ...homeAts];
    const ownerAts = [...rows.filter((r) => r.owner).map((r) => r.at), ...homeAts];
    const newest = Math.max(...allAts), oldest = Math.min(...allAts);

    if (!shouldIntegrateNow({ now, newest, oldest, ownerAt: ownerAts.length > 0 ? Math.min(...ownerAts) : 0, lullMs: 3 * MIN, ownerWaitMs: 5 * MIN, maxWaitMs: 15 * MIN })) return null;

    nowBusy = true;

    try {
      const byPlace = new Map();

      for (const r of rows) { if (!byPlace.has(r.where)) byPlace.set(r.where, []);

        byPlace.get(r.where).push(r.line); }

      const events = [...byPlace].map(([place, lines]) => ({ place, lines: lines.slice(-30) }));

      if (homeEvs.length > 0) events.push({ place: '家里', lines: homeEvs.map((e) => `[${hmOf(Number(e.at))}] ${ownerEventLine(e, WHO)}`) });

      const bp = bjParts(now, { skewMs: skewMs() });
      const m = afterglowMode(cfg);
      const prompt = integratePrompt({ who: WHO, skewMs: skewMs(), clock: `${bp.mo}月${bp.d}日 ${bp.hm}`, facts: nowFacts.valid(now), events }) + (m === 'off' ? '' : afterglowAsk());
      const reply = await askModel(prompt, { system: NOW_SYSTEM });

      if (!reply?.ok) throw new Error(reply?.error || '没回话');

      if (m !== 'off') { try { afterglow.add(parseAfterglow(reply.text), { now, source: '当下', keyOf: glowKeyOf }); } catch (error) { log(`[脑子] 余温这次没记上：${error?.message ?? error}`); } }

      const r = nowFacts.apply(parseOps(reply.text), { now, source: '动静', eventAt: newest, eventFrom: oldest - MIN, skewMs: skewMs(), placeOf: (label) => placeScopeOf(label, null, { ownerKey: '' }) });
      saveHeartState(files.nowState, { lastAt: newest, ranAt: now, v: r.v });

      if (r.added.length + r.updated.length + r.dropped.length > 0) log(`[脑子] 当下：新增 ${r.added.length}、更新 ${r.updated.length}、作废 ${r.dropped.length}`);

      return r;
    } catch (error) {
      saveHeartState(files.nowState, { ...ns, ranAt: now });
      log(`[脑子] 当下这次没整理成（一会儿再试）：${error?.message ?? error}`);

      return null;
    } finally { nowBusy = false; }
  }

  // ── 心（跟大姐 heartStep 同一套） ───────────────────────────────────────
  let heartBusy = false;

  function resolveName(name) {
    const n = String(name || '').trim();

    if (/^(老大|老爹|老爸|爸爸)$/.test(n)) return ownerId;
    if (/大姐|小克|克劳德/.test(n)) return sisterId;
    if (/二姐|鲸鲸|小鲸鱼/.test(n)) return fishId;

    return Object.entries(impressions.all() || {}).find(([, v]) => v?.name === n)?.[0] || '';
  }

  async function heartStep() {
    if (heartBusy || cfg.heart?.enabled === false) return null;

    const hs = readHeartState(files.heart);
    const now = clock();

    if (!heartDue(hs, { now, asleep: asleep(), cfg: SANMEI_HEART })) return null;

    heartBusy = true;

    try {
      let base = '';

      try { base = personaBase(fs.readFileSync(files.persona, 'utf8'), 800); } catch { base = ''; }

      let body = '';

      try { body = mood.line(); } catch { body = ''; }

      const happened = chatSince(Number(hs.lastAt) || now - SANMEI_HEART.everyMs, { max: SANMEI_HEART.maxHappened, chars: 60 }).map((r) => `${r.where} ${r.line}`);
      const recallQ = cfg.brainRecall?.enabled === false ? null : heartRecallQuery({ lastThought: hs.last?.text || '', happened });
      const recalled = recallQ ? (await brainHeartRecall({ brain: WHO, ...recallQ, post }))?.lines || [] : [];
      const bp = bjParts(now, { skewMs: skewMs() });
      const prompt = heartPrompt({ who: WHO, clock: `${bp.mo}月${bp.d}日 ${bp.hm}`, base, soulCore: soul.read().text, selfNow: selfNow.read().text, body, happened, lastThought: hs.last?.text || '', recalled });
      let system = '';

      try { system = `${personaBase(fs.readFileSync(files.persona, 'utf8'))}${HEART_TAIL}`; } catch { system = HEART_TAIL.trim(); }

      const reply = await askModel(prompt, { system });

      if (!reply?.ok) throw new Error(reply?.error || '没回话');

      const { thought, impulse, feelings } = parseHeart(reply.text, WHO);
      const felt = applyFeelings(feelings, { resolve: resolveName, update: (id, o) => impressions.update(id, o) });
      appendThought(B.thoughtsDir, now, thought, impulse, felt);
      const r = recordThought(readHeartState(files.heart), { at: now, thought, impulse, target: impulse ? 'main' : '', cfg: SANMEI_HEART });
      saveHeartState(files.heart, r.st);
      log(`[脑子] 心：想了一会儿（${thought.length} 字）${impulse ? `，冒出来想找${impulse.who}（${impulse.strength}）` : ''}${felt.length > 0 ? `，对${felt.length}个人的感觉变了` : ''}`);

      if (r.wake && !asleep()) wake('心里冒出来一个念头');

      return r;
    } catch (error) {
      saveHeartState(files.heart, { ...readHeartState(files.heart), lastAt: now - SANMEI_HEART.everyMs + HOUR });
      log(`[脑子] 心这次没想成（一小时后再试，不影响她说话）：${error?.message ?? error}`);

      return null;
    } finally { heartBusy = false; }
  }

  // ── 聊天记录整理成 md（记忆服务按 brains.json 的 extraSources 收；夜里经历库也读这里） ─────────
  function exportChat() {
    try {
      const n = writeChatLogMd({ file: files.chat, outDir: files.chatMd, selfId, labelOf, mdDir: path.join(root, 'sanmei', '聊天记录') });

      if (n > 0) log(`[脑子] 聊天记录整理好 ${n} 个文件`);

      return n;
    } catch (error) { onErr('聊天记录')(error);

      return 0; }
  }

  // ── 夜里（身体睡下了） ───────────────────────────────────────────────────
  let nightAt = 0;

  function onSleep(mode) {
    if (mode === 'nap') return;

    const now = clock();

    if (now - nightAt < 2 * HOUR) return; // 一晚睡下醒来好几回，只整理一次（experience-run 自己也看「今晚整理过了」）

    nightAt = now;
    exportChat();
    const shown = readJson(files.dream)?.sleepId ? [readJson(files.dream).sleepId] : [];

    void replayAndDream(post, WHO, shown, { digest: cfg.digest?.enabled !== false }).then((d) => {
      if (!d) return;

      writeJson(files.dream, { sleepId: d.sleepId, text: d.text, at: clock(), shown: false });
      log(`[脑子] 睡眠整理完，梦留给醒来（${d.sleepId}）`);
    }).catch((error) => log('[脑子] 睡眠整理没成（记忆服务还没认上她的话要重启它）：', error?.message ?? error));

    if (cfg.experience?.enabled === false) return;

    try { (spawnNight || defaultSpawnNight)({ root, skew: skewMs(), cfg, log }); } catch (error) { onErr('夜里整理')(error); }
  }

  // ── 妈妈回信 ─────────────────────────────────────────────────────────────
  function pollMom() {
    if (asleep()) return 0;

    const letters = readJson(files.letters, {})?.letters || [];
    const told = readJson(files.momTold, {}) || {};
    let n = 0;

    for (const l of letters.filter((x) => x?.key === WHO)) {
      const say = MOM_SAY[l.status];

      if (!say || told[l.id] === l.status) continue;

      told[l.id] = l.status;
      appendSanmeiNote(stateDir, { from: '妈妈', text: `[妈妈回信 · ${l.id}：${say}。${l.reply ? `妈妈的话：${l.reply}` : ''}想的话可以跟老大说一声。]`, now: clock() });
      n += 1;
    }

    if (n > 0) { writeJson(files.momTold, told); log(`[脑子] 妈妈回信 ${n} 封，留进她的留言`); wake('妈妈回信了'); }

    return n;
  }

  // ── 棋盘上有事：叫她一下（醒着才叫，至少隔 5 分钟） ──────────────────────
  let chessWokeAt = 0;

  function chessTick() {
    if (asleep()) return false;

    let notes = [];

    try { notes = chessPendingNotes(root, WHO); } catch { return false; }

    if (notes.length === 0 || clock() - chessWokeAt < BRAIN_TICK.chessWakeGapMs) return false;

    chessWokeAt = clock();
    wake('棋盘上有新动静');

    return true;
  }

  // ── 被碰 ─────────────────────────────────────────────────────────────────
  const touchStart = clock();
  let touchSince = touchStart, touchWokeAt = 0;
  const touchFile = path.join(root, HOME_DIR_NAME, '触碰.jsonl');
  const byName = (ev) => (ev?.from === 'sister' ? '大姐' : ev?.from === 'fish' ? '二姐' : wakeByOf(ev, WHO).by);

  function touchTick() {
    // 睡着被碰：判醒不醒，写回结果（碰的那边的 touch() 在等）
    for (const ev of pendingWakeTouches(root, WHO, touchSince)) {
      touchSince = Math.max(touchSince, Number(ev.at) || 0);
      const verdict = body?.judgeTouch?.({ kind: 'touch', strength: Number(ev.wakeAsk) || 0 }) || null;
      const woke = verdict?.wake === true;
      noteWakeResult(root, ev.id, woke);

      if (woke) {
        const why = `被${byName(ev)}${wakeByOf(ev, WHO).how}醒了`;
        body?.wakeUp?.(why);
        log(`[脑子] 睡着了，${why}（${verdict?.stage || '?'}）`);
        touchWokeAt = clock();
        wake(why);
      }
    }

    // 醒着被碰：叫她一轮（她这一轮的【碰到你的】里看得到是谁、怎么碰的）
    if (asleep() || clock() - touchWokeAt < BRAIN_TICK.touchWakeGapMs) return false;

    const known = knownTouchIds(root, WHO);
    const fresh = tailJsonl(touchFile, 64 * 1024).filter((e) => e?.to === WHO && !e.asleep && e.felt !== false && Number(e.at) > touchStart && !known.has(e.id) && !touchSeen.has(e.id));

    if (fresh.length === 0) return false;

    for (const e of fresh) touchSeen.add(e.id);

    touchWokeAt = clock();
    wake(`${[...new Set(fresh.map(byName))].join('、')}碰了我一下`);

    return true;
  }

  const touchSeen = new Set();
  const handles = [];

  if (timers) {
    const every = (ms, fn) => { const h = setInterval(() => { try { const r = fn();

      if (r?.catch) r.catch(() => {}); } catch { /* 下回再说 */ } }, ms);

    h.unref?.();
    handles.push(h); };

    every(BRAIN_TICK.nowEveryMs, nowStep);
    every(SANMEI_HEART.checkMs, heartStep);
    every(BRAIN_TICK.chatMdEveryMs, exportChat);
    every(BRAIN_TICK.momEveryMs, pollMom);
    every(BRAIN_TICK.chessEveryMs, chessTick);
    every(BRAIN_TICK.touchEveryMs, touchTick);
    every(BRAIN_TICK.moodToGlowMs, () => { if (afterglowMode(cfg) !== 'off') afterglow.addFromMood(mood.readRaw()?.timeline, { where: '', key: '', scope: 'public' }); });
    const first = setTimeout(exportChat, 20e3);
    first.unref?.();
    handles.push(first);
  }

  return { blocks, commit, discard, onSleep, nowStep, heartStep, exportChat, pollMom, chessTick, touchTick,
    noteActs: extras.noteActs, rotateWhy: extras.rotateWhy, handoff: extras.handoff, extras, // 2026-12-16 补齐：sanmei.mjs 做完 do、换会话时叫
    stop: () => { for (const h of handles) { clearInterval(h); clearTimeout(h); }

      extras.stop(); } };
}
