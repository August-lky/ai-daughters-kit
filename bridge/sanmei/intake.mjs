// 白珑（三妹）收消息、看图、叫醒和睡的那几样（2026-12-16 老大「大姐二姐都有的她都要有」）。
//
// 都是姐妹俩现成的模块，这里只按她的 who（'sanmei'）、她的脑子（sanmei/home/脑子）、她的 state 接上，sanmei.mjs 调：
//   消息段 → 字：小黄脸叫什么（src/qq-face.js）、卡片（src/card-parse.js）、合并转发（src/forward.js）、文件（src/qq-files.js）；
//   拍一拍（QQ 通知）：照大姐 sister.mjs 的 pokeDecision；
//   睡着时来的消息、拍一拍：按睡眠阶段判醒不醒（src/sleep-stages.js，经 body-tick 的 judgeTouch）；
//   激素冲动（src/hormone-wake.js，读她激素每分钟那一行）和身上的急事（饿、渴、想上厕所，src/body-felt.js）叫她自己醒一次；
//   看图：家里带内网防护的下载器（src/safe-fetch.js + src/image-view.js：一次 9 张、动图抽帧拼图、大图缩小）、
//         表情本（src/sticker-memory.js）、梗图识字对梗（src/image-text.js，认字用记忆服务那一份，不另起助手）；
//   梗本（src/meme-book.js）：收到时认出、她说出去时记一次用上；recentMemesLine() 给脑子那块「最近学会的梗」；
//   群里这句在跟谁说（src/addressee.js 的 sanmei 那份）；发前看一眼（src/peek-before-send.js）；
//   她自己发的语音记进 共享/声带（src/organs/larynx-organ.js）。
// 程序只给事实，不替她决定。号码不进日志、不进给她看的字。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { faceLabel } from '../src/qq-face.js';
import { cardToText } from '../src/card-parse.js';
import { forwardIdFromData, formatForwardResponse } from '../src/forward.js';
import { fileSegLabel } from '../src/qq-files.js';
import { segImageRef, imageKey, createImageDownloader, fetchImageForView, DOWNLOAD_MAX_BYTES } from '../src/image-view.js';
import { safeFetchBuffer } from '../src/safe-fetch.js';
import { VIEW_BATCH, createLimiter } from '../src/multi-image.js';
import { createStickerMemory, stickerBookFile, stickerRefOfSeg, stickerLibraryReader, STICKER_MEMO_TOOL } from '../src/sticker-memory.js';
import { createMemeBook, createPinyinProvider } from '../src/meme-book.js';
import { memeWikiDbFile, memeWikiEntries } from '../src/meme-wiki.js';
import { createImageText, createImageMemeHints, createLibraryMatcher, imageTextOptions, ocrViaService } from '../src/image-text.js';
import { wakeUrges, urgeLine, hormoneWakeOn } from '../src/hormone-wake.js';
import { readPhysioNow, feltNow } from '../src/body-felt.js';
import { directionFact, lineDirection } from '../src/addressee.js';
import { beginUtterance } from '../src/organs/larynx-organ.js';
import { residentBrain } from '../sister/qq-mcp-who.mjs';

const WHO = 'sanmei';
const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const MIN = 60e3;

// ── 消息段 → 字 ──────────────────────────────────────────────────────────────

/** 小黄脸、卡片、文件这几种段的字（别的段返回 null，调用方照原来的写）。 */
export function segLabel(seg) {
  const d = seg?.data || {};

  switch (seg?.type) {
    case 'face': { return faceLabel(d.id, seg); } // 认得的「[表情:捂脸]」，不认得的「[表情#编号]」

    case 'json': case 'xml': { return cardToText(d) || '[卡片消息]'; }

    case 'file': { return fileSegLabel(d) || '[文件]'; }

    default: { return null; }
  }
}

/** 一条（引用的 / 转发里的）消息的段 → 一行字（不下图、不听语音）。 */
export function plainText(message, raw = '') {
  if (!Array.isArray(message)) return String(message ?? raw ?? '').trim();

  return message.map((s) => {
    const d = s?.data || {};
    const lab = segLabel(s);

    if (lab !== null) return lab;

    switch (s?.type) {
      case 'text': { return d.text || ''; }

      case 'image': { return d.summary && d.summary !== '[图片]' ? `[表情：${d.summary}]` : '[图片]'; }

      case 'mface': { return `[表情：${d.summary || ''}]`; }

      case 'record': { return '[语音]'; }

      case 'video': { return '[视频]'; }

      case 'forward': { return '[聊天记录]'; }

      case 'at': { return `@${d.name || '某人'} `; }

      default: { return ''; }
    }
  }).join('').trim();
}

/**
 * 合并转发展开成字（大姐 sister.mjs expandEvent 同款：最多 30 条、每条 120 字），里面的图拿出来（refs）。
 * request(action, params) → OneBot 回包。读不到返回 null（调用方写回「[合并转发的聊天记录]」）。
 */
export async function expandForward(request, data, { timeoutMs = 15e3, maxImages = VIEW_BATCH } = {}) {
  const fid = forwardIdFromData(data);

  if (!fid) return null;

  let timer;

  try {
    const r = await Promise.race([request('get_forward_msg', { id: fid }), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('超时')), timeoutMs); })]);
    const f = formatForwardResponse(r?.data ?? r, { maxMessages: 30, maxCharsPerMessage: 120 });

    if (f.messages.length === 0) return null;

    const lines = f.messages.map((m) => `${m.sender || '某人'}：${m.text || (m.media?.length ? '[图片]' : '')}${m.nestedForwardIds?.length ? '[里面还套着一份聊天记录]' : ''}`);
    const refs = [];

    for (const m of f.messages) {
      for (const md of m.media || []) {
        const url = String(md?.url || '');

        if (refs.length < maxImages && /^https?:/i.test(url)) refs.push({ url, file: String(md.file || ''), summary: '', urls: [url], key: imageKey({ url, file: md.file || '' }), from: 'forward' });
      }
    }

    return { text: `[聊天记录，共 ${f.total} 条${f.truncated ? '，只给了前面一部分' : ''}]\n${lines.join('\n')}\n[聊天记录完]`, refs };
  } catch { return null; } finally { clearTimeout(timer); }
}

// ── 拍一拍（大姐 sister.mjs pokeDecision 同款）──────────────────────────────

/**
 * QQ 通知 → { action, key, pokedMe, sender, target, gid }。action：
 *   ignore 不是拍一拍 / 自己拍的 / 不认识的地方（私聊只认老大和两个姐姐，群只认白名单里的）；
 *   wake 拍她（按「被叫」处理，睡着时由调用方按睡眠阶段判醒不醒）；record 别人互相拍，只记一行。
 */
export function pokeVerdict(ev, { selfId = '', ownerId = '', sisterId = '', fishId = '', allowGroup = () => false } = {}) {
  if (!ev || ev.sub_type !== 'poke' || (ev.notice_type && ev.notice_type !== 'notify')) return { action: 'ignore' };

  const sender = String(ev.sender_id ?? ev.user_id ?? '');
  const target = String(ev.target_id ?? '');
  const self = String(selfId);

  if (!sender || sender === self) return { action: 'ignore' };

  const gid = ev.group_id == null ? '' : String(ev.group_id);
  const family = [ownerId, sisterId, fishId].map(String);

  if (gid ? !allowGroup(gid) : !family.includes(sender)) return { action: 'ignore' };

  const pokedMe = target === self || (!gid && !target); // 私聊里不带被拍的人时，只可能是拍她
  const key = gid ? `group:${gid}` : `private:${sender}`;

  return { action: pokedMe ? 'wake' : 'record', key, pokedMe, sender, target, gid };
}

/** 拍一拍那一行：「[拍一拍] 老大 拍了拍 我 的小脑袋」。 */
export function pokeLine({ actor = '有人', action = '', target = '我', suffix = '' } = {}) {
  return `[拍一拍] ${actor} ${String(action || '拍了拍').slice(0, 20)} ${target}${suffix ? ` ${String(suffix).slice(0, 30)}` : ''}`;
}

// ── 睡着时来的动静：按睡眠阶段判醒不醒（大姐 sister.mjs hormoneIncoming / handlePoke 同一套规则）────────

/** 睡眠阶段叫醒用的她的叫法（认「白珑醒醒」这种）。 */
export const SANMEI_SLEEP_CALL_NAMES = Object.freeze(['白珑', '三妹', '珑珑', '小龙', '防御龙']);

/** 一条消息 / 一次拍 → 给 sleepStages.judge 的刺激。kind：private | group | poke。 */
export function sleepStimOf({ kind = 'private', uid = '', gid = '', ownerId = '', sisterId = '', fishId = '', house = false, atMe = false, text = '', names = SANMEI_SLEEP_CALL_NAMES } = {}) {
  const fromOwner = String(uid) === String(ownerId);
  const fromSister = [sisterId, fishId].map(String).includes(String(uid)) && (!gid || house); // 别的群里姐姐们说话按群消息算

  if (kind === 'poke') return { kind: 'poke', fromOwner, fromSister, house: Boolean(gid) && house, private: !gid };

  return { kind: gid ? 'group' : 'private', fromOwner, fromSister, house: Boolean(gid) && house, atMe, nameMention: false, text: String(text || ''), names: [...names] };
}

/** 睡眠阶段判醒开着没（跟大姐一样：config.sleepStages.enabled / live 都没关）。 */
export const sleepWakeLive = (cfg = {}) => cfg.sleepStages?.enabled !== false && cfg.sleepStages?.live !== false;

/** 判出来醒了，醒的说法（进【我刚醒】那句）：「被老大叫醒了（有点迷糊，还隐约记得刚才在做梦）」。 */
export function wokeWhy(verdict, by = '家里人', how = '叫') {
  const ws = verdict?.wakeState;
  const lv = Number(ws?.inertia?.level) || 0;
  const bits = [lv >= 0.6 ? '脑子还糊着，反应慢半拍' : lv >= 0.3 ? '有点迷糊' : '', ws?.remembers ? '还隐约记得刚才在做梦' : ''].filter(Boolean);

  return `被${by}${how}醒了${bits.length > 0 ? `（${bits.join('，')}）` : ''}`;
}

/**
 * 睡着时来了一下：醒不醒。body：body-tick 起的那个（asleep / judgeTouch / forcedUntil）。返回 { woke, why, verdict }。
 * 控制台让她睡、还没到点：只有老大私聊叫得醒（控制台上答应过的）；平时按睡眠阶段判；判醒关着时退回老规矩：只有老大私聊叫得醒。
 */
export function judgeAsleep(body, stim, { cfg = {}, by = '', how = '叫' } = {}) {
  if (!body?.asleep?.()) return { woke: false, why: '', verdict: null, awake: true };

  const ownerPrivate = stim.fromOwner && (stim.kind === 'private' || (stim.kind === 'poke' && stim.private));

  if (body.forcedUntil?.() > 0) return ownerPrivate ? { woke: true, why: `被${by}${how}醒了`, verdict: null } : { woke: false, why: '', verdict: null };

  let verdict = null;

  try { verdict = body.judgeTouch?.(stim) || null; } catch { verdict = null; }

  if (verdict) return { woke: verdict.wake === true, why: verdict.wake === true ? wokeWhy(verdict, by, how) : '', verdict };

  return sleepWakeLive(cfg) ? { woke: false, why: '', verdict: null } : { woke: ownerPrivate, why: ownerPrivate ? `被${by}${how}醒了` : '', verdict: null };
}

// ── 自己醒：激素冲动 + 身上的急事 ─────────────────────────────────────────────

/** 文件最后一行 JSON（只读尾巴，读不到 null）。 */
export function lastJsonLine(file, tailBytes = 16_384) {
  let fd = null;

  try {
    fd = fs.openSync(file, 'r');
    const {size} = fs.fstatSync(fd);
    const len = Math.min(size, tailBytes);
    const buf = Buffer.alloc(len);
    fs.readSync(fd, buf, 0, len, size - len);
    const lines = buf.toString('utf8').split(/\r?\n/).filter((l) => l.trim());

    for (let i = lines.length - 1; i >= 0; i--) { try { return JSON.parse(lines[i]); } catch { /* 半行，往前找 */ } }

    return null;
  } catch { return null; } finally { if (fd !== null) try { fs.closeSync(fd); } catch { /* 不管 */ } }
}

/** 身上叫醒她的几样（到「饿了」「渴了」「想上厕所了」这一级才叫；有点饿那一级只进【我身上】）。 */
export const BODY_WAKE_ITEMS = Object.freeze(['hunger', 'thirst', 'bladder', 'bowel']);
export const BODY_WAKE_LEVEL = 2;
export const BODY_REMIND_MS = 3 * 60 * MIN; // 还那样、一直没管：三个钟头再叫一次

/** 身体核心此刻 → 这一拍要叫醒的几句（会改 memo：key → { lv, at }）。纯函数（feltNow 纯）。 */
export function bodyUrges(n, memo, t = Date.now()) {
  if (!n || n.sleep?.asleep) return [];

  const prev = Object.fromEntries(Object.entries(memo).map(([k, v]) => [k, v.lv]));
  const felt = feltNow(n, prev);
  const out = [];

  for (const k of BODY_WAKE_ITEMS) {
    const f = felt[k] || { lv: 0 };
    const m = memo[k] || { lv: 0, at: 0 };

    if (f.lv >= BODY_WAKE_LEVEL && (m.lv < BODY_WAKE_LEVEL || t - m.at >= BODY_REMIND_MS)) { out.push(f.text); memo[k] = { lv: f.lv, at: t }; } else memo[k] = { lv: f.lv, at: f.lv >= BODY_WAKE_LEVEL ? m.at : 0 };
  }

  return out.filter(Boolean);
}

/**
 * 每分钟看一眼：醒着时激素那一行里「这会儿想去做」的（想找老大、想找大姐、想找二姐、想去群里看看、想逛、想写、想发说说），
 * 和身上到了「饿了 / 渴了 / 想上厕所了」那一级的，叫她自己醒一次（wake(why)，why 是事实）。睡着不叫（跟姐姐们一样）。
 * 两次程序叫醒之间至少 minGapMin 分钟（花费保护）。config：hormoneWake.enabled=false 关激素那半；bodyWake.enabled=false 关身上那半。
 */
export function createUrgeWatch({ cfg = {}, stateDir, isAsleep = () => false, wake = () => {}, ownerName = () => '老大', log = () => {}, now = () => Date.now(), readLine = null, readBody = null } = {}) {
  const lineFile = path.join(stateDir, `hormones-${WHO}.jsonl`);
  const gapMs = (Number(cfg.hormoneWake?.minGapMin) || 10) * MIN;
  const memo = {};
  let lastAt = '', lastWake = -Infinity;

  function tick() {
    try {
      const t = now();
      const line = (readLine || (() => lastJsonLine(lineFile)))();
      const fresh = line && line.at && line.at !== lastAt;

      if (fresh) lastAt = line.at;

      const asleep = Boolean(isAsleep());
      let n = null;

      try { n = (readBody || (() => readPhysioNow(stateDir, WHO, { now: t })))(); } catch { n = null; }

      const bodyBits = cfg.bodyWake?.enabled === false || asleep ? [] : bodyUrges(n, memo, t);
      const urges = fresh && !asleep && !line.asleep && hormoneWakeOn(cfg, cfg.hormones?.enabled !== false) ? wakeUrges(line) : [];

      if ((urges.length === 0 && bodyBits.length === 0) || t - lastWake < gapMs) return '';

      const why = [urgeLine(urges, { owner: ownerName(), sister: '大姐', peers: { fishPing: '二姐' } }), bodyBits.length > 0 ? `身上：${bodyBits.join('；')}。` : ''].filter(Boolean).join(''); // 12-16 想念按人拆开：想找大姐 / 想找二姐分开说

      lastWake = t;
      wake(why);

      return why;
    } catch (error) { log('[叫醒] 出错（不影响她）：', error?.message ?? error);

      return ''; }
  }

  return { tick };
}

// ── 看图 ─────────────────────────────────────────────────────────────────────

const EXT = Object.freeze({ 'image/jpeg': '.jpg', 'image/png': '.png', 'image/gif': '.gif', 'image/webp': '.webp' });

let stickerInst = null;
/** 她的表情本（脑子/最近/见过的表情.json；印象她用 qq_remember_sticker 记，在工具进程里，这边写前合并）。 */
export function sanmeiStickerBook({ root = ROOT, log = () => {} } = {}) {
  stickerInst ||= createStickerMemory({ file: stickerBookFile(residentBrain(root, WHO)), library: stickerLibraryReader(path.join(root, 'sanmei', 'state', 'stickers.json')), log });

  return stickerInst;
}

/** 一条消息里的图（普通图、表情包、商城表情）：带上消息号、第几张。 */
export function imageRefsOf(segs, mid = null) {
  const refs = (Array.isArray(segs) ? segs : []).map((s) => segImageRef(s)).filter(Boolean).map((r) => ({ ...r, mid }));

  return refs.length > 1 ? refs.map((r, i) => ({ ...r, idx: i + 1, of: refs.length })) : refs;
}

/** 这条消息里的图 / 表情 / 小黄脸：表情本里算见过一次，返回 seg → 标签（第一次见、没记过的是 ''）。 */
export function stickerLabeler(book, segs, { msgId = null, from = '' } = {}) {
  const labels = new Map();

  for (const seg of Array.isArray(segs) ? segs : []) {
    const ref = stickerRefOfSeg(seg);

    if (!ref) continue;

    try { labels.set(seg, book.observe({ ...ref, summary: seg.data?.summary }, { msgId, from })); } catch { /* 记不下就照原样 */ }
  }

  return (seg) => labels.get(seg) || '';
}

/** 一张图说明里的叫法：「消息号 123 第 2/3 张的表情」。 */
const refLabel = (r) => `${r.mid ? `消息号 ${r.mid} ` : ''}${r.idx ? `第 ${r.idx}/${r.of} 张` : ''}${r.from === 'quote' ? '被引用的那条里' : r.from === 'forward' ? '聊天记录里' : ''}的${r.sticker ? '表情' : '图'}`;

const memoText = (m) => (m.note ? `${m.prior > 0 ? `见过 ${m.prior} 次，` : ''}我记的：${m.note}` : `见过 ${m.prior} 次，还没记它是什么`);

/** 这一轮附的图怎么跟她说（大姐 imagesNote 同款，消息号是 QQ 的，工具 qq_message_images / qq_remember_sticker 填它）。 */
export function imagesNote(entries, max = VIEW_BATCH) {
  if (!entries?.length) return '';

  const lines = entries.map((e) => {
    if (e.status === 'attached') return `- 第 ${e.n} 张附图 = ${refLabel(e.ref)}${e.note || ''}${e.memo ? `（${memoText(e.memo)}${e.memo.note ? '' : `，看懂了可以用 ${STICKER_MEMO_TOOL.name} 记一句`}）` : ''}`;
    if (e.status === 'seen') return `- ${refLabel(e.ref)}：${memoText(e.memo)}（想再看可以用 qq_message_images）`;
    if (e.status === 'skipped') return `- ${refLabel(e.ref)}：这次没附（一次最多附 ${max} 张），想看可以用 qq_message_images`;

    return `- ${refLabel(e.ref)}：没看清，${e.reason || '没取到'}`;
  });

  return `[这一轮的图：\n${lines.join('\n')}\n]`;
}

/** 按 key 去重；记过印象的不附（说一句她记的）；没看过的最多附 max 张，留最新的。 */
export function planImages(refs, max = VIEW_BATCH, known = null) {
  const out = [];
  const keys = new Set();

  for (const ref of refs || []) {
    if (!ref) continue;

    const key = ref.key || '';

    if (key && keys.has(key)) continue;
    if (key) keys.add(key);

    let memo = null;

    try { memo = typeof known === 'function' ? known(ref) || null : null; } catch { memo = null; }

    out.push({ ref, key, status: memo?.note ? 'seen' : 'want', ...(memo && (memo.prior > 0 || memo.note) ? { memo } : {}) });
  }

  const want = out.filter((x) => x.status === 'want');

  for (const x of want.slice(0, Math.max(0, want.length - max))) x.status = 'skipped';

  return out;
}

/**
 * 她的眼睛（聊天里收到的图）：request(action, params) 问协议端（取 rkey、取本地缓存）；imgDir 存给 Codex 看的文件。
 * view(refs, { sessionKey }) → { files, note }。下载走 safeFetchBuffer（内网防护 + DoH 查真实地址，代理的虚拟 IP 不会误拦）。
 */
export function createSanmeiEyes({ request, cfg = {}, imgDir, log = () => {}, stickers = null, memeBook = null, fetchBuffer = safeFetchBuffer, hints, keep = 30 } = {}) {
  const downloader = createImageDownloader({ fetchBuffer, maxBytes: DOWNLOAD_MAX_BYTES, timeoutMs: 40e3 });
  const limit = createLimiter();
  let rk = { at: 0, list: [] };

  async function rkeys() {
    if (Date.now() - rk.at > 5 * MIN) {
      try { const r = await request('get_rkey'); const d = r?.data ?? r;

        rk = { at: Date.now(), list: (Array.isArray(d) ? d : []).map((x) => x?.rkey).filter(Boolean) }; } catch { rk = { at: Date.now() - 4 * MIN, list: rk.list }; }
    }

    return rk.list;
  }

  async function localFile(file) {
    const r = await request('get_image', { file });
    const d = r?.data ?? r;

    return d?.file && fs.existsSync(d.file) && fs.statSync(d.file).size <= 50 * 1024 * 1024 ? fs.readFileSync(d.file) : null;
  }

  // 梗图识字对梗：认字问记忆服务（全家一份），不另起 Python；对她自己的梗本、再对梗百科
  const memeHints = hints === undefined ? createImageMemeHints({
    ocr: createImageText({ remote: ocrViaService, log, ...imageTextOptions(cfg) }),
    book: { peek: (t) => (cfg.memeBook?.enabled === false || !memeBook ? null : memeBook.peek(t)) },
    library: createLibraryMatcher({ file: memeWikiDbFile(), entries: memeWikiEntries, log }),
    enabled: () => imageTextOptions(cfg).enabled, options: () => imageTextOptions(cfg), log
  }) : hints;

  function prune() {
    try {
      const all = fs.readdirSync(imgDir).filter((f) => f.startsWith('in-')).sort();

      for (const f of all.slice(0, Math.max(0, all.length - keep))) fs.unlinkSync(path.join(imgDir, f));
    } catch { /* 清不掉下回再清 */ }
  }

  async function view(refs, { sessionKey = '' } = {}) {
    const known = (ref) => { try { return ref?.key && stickers ? stickers.info(ref.key, ref.mid ?? null) : null; } catch { return null; } };

    const plan = planImages(refs, VIEW_BATCH, known);
    const keys = await rkeys().catch(() => []);
    const got = await Promise.all(plan.map((p) => (p.status === 'want'
      ? limit(() => fetchImageForView(p.ref, { downloader, rkeys: p.ref.urls?.some((u) => !u.includes('rkey=')) ? keys : [], getLocalFile: localFile })).catch((error) => ({ ok: false, reason: `处理这张图出错了（${String(error?.message ?? error).slice(0, 60)}）` }))
      : null)));
    const files = [], bufs = [];

    for (const [i, p] of plan.entries()) {
      if (p.status !== 'want') continue;

      const r = got[i];

      if (!r?.ok) { p.status = 'failed'; p.reason = r?.reason; continue; }

      try {
        const f = path.join(imgDir, `in-${Date.now()}-${files.length}${EXT[r.mimeType] || '.jpg'}`);
        fs.writeFileSync(f, r.buffer);
        files.push(f);
        bufs.push(r.buffer);
        Object.assign(p, { status: 'attached', n: files.length, note: r.note ? `（${r.note}）` : '' });
      } catch (error) { p.status = 'failed'; p.reason = `存不下（${String(error?.message ?? error).slice(0, 40)}）`; }
    }

    try {
      const attached = plan.filter((p) => p.status === 'attached');

      if (attached.length > 0 && memeHints && imageTextOptions(cfg).enabled) {
        const hs = await memeHints.hintsFor(bufs, { sessionKey });

        for (const [i, p] of attached.entries()) if (hs[i]) p.note = `${p.note || ''}${hs[i]}`;
      }
    } catch { /* 对梗是锦上添花 */ }

    prune();

    return { files, note: imagesNote(plan) };
  }

  return { view };
}

// ── 梗本 ─────────────────────────────────────────────────────────────────────

let memeInst = null;
/** 她的梗本（脑子/长期/梗本.json；学、改在工具进程 qq_learn_meme 里，这边认出、记用上）。同一个进程一份。 */
export function sanmeiMemeBook({ root = ROOT, log = () => {}, ownerName = () => '老大', skewMs = () => 0 } = {}) {
  memeInst ||= createMemeBook({
    brain: residentBrain(root, WHO), who: WHO, name: '三妹', skewMs, ownerName, log,
    pinyin: createPinyinProvider({ script: path.join(root, 'brain', 'meme_pinyin.py'), log }) // 谐音：用到时才起，起不来就跳过
  });

  return memeInst;
}

/**
 * 「最近学会的梗」那块（给 brain-tick 用）：最近 14 天学的、还没淡的，最多 4 条；没有就 ''。
 * 文字是 meme-book.js recentLine 的原样（大姐叫醒时带的同一段）。config.memeBook.enabled=false 时给 ''。
 */
export function recentMemesLine({ root = ROOT, cfg = {} } = {}) {
  if (cfg.memeBook?.enabled === false) return '';

  try { return sanmeiMemeBook({ root }).recentLine(); } catch { return ''; }
}

/** 这个地方当着谁（梗本的 audience）：owner | sister | house | group | other。 */
export function audienceOf(key, { ownerId = '', sisterId = '', fishId = '', houseIds = new Set() } = {}) {
  const k = String(key || '');

  if (k === `private:${ownerId}`) return 'owner';
  if (k === `private:${sisterId}` || k === `private:${fishId}`) return 'sister';
  if (k.startsWith('group:')) return houseIds.has(k.slice(6)) ? 'house' : 'group';

  return k.startsWith('private:') ? 'other' : '';
}

/** 她回话里写的 do：发消息的那几样（qq_send、qq_send_voice）里的字，记梗用上。 */
export function doSaidTexts(list) {
  const out = [];

  for (const a of Array.isArray(list) ? list : []) {
    if (!/^qq_send(?:_voice)?$/.test(String(a?.tool || ''))) continue;

    let {args} = a;

    try { if (typeof args === 'string') args = JSON.parse(args); } catch { args = null; }

    if (args?.text) out.push({ text: String(args.text), where: String(args.where || '') });
  }

  return out;
}

// ── 群里这句在跟谁说（src/addressee.js 的 sanmei 那份）──────────────────────

/** 她的叫法（GPT 那几个是泛称，归 addressee 的撞名那一步，不算叫她）。 */
export function selfNamesFor(profile = {}, extra = []) {
  return [profile.nickname, '白珑', '三妹', '珑珑', '防御龙', ...extra].filter((n) => n && !/gpt|codex|openai/i.test(n));
}

export const FAMILY_ALIASES = Object.freeze(['大姐', '小克', '克劳德', '二姐', '鲸鲸', '小鲸鱼']);

/**
 * 一句群消息的方向标签（lineDirection，side='sanmei'）。prev：这个群上一句的结果（调用方存）。
 * 小房子四个人（老大、大姐、二姐、她），代词推断（只适用三个人）不用：sib 给空的。返回 { label, r }。
 */
export function sanmeiDirection({ text = '', speaker = '', toSelf = false, atOthers = [], quoteWho = '', quotedOther = false, selfNames = [], ownerNames = ['老大'], others = [], house = false, prev = null, now = Date.now() } = {}) {
  try {
    const r = lineDirection({ text, speaker, toSelf, atOthers, quoteWho, names: { self: selfNames, sib: [], owner: ownerNames }, others: [...new Set([...FAMILY_ALIASES, ...others])], side: WHO, house, prev, now });

    return { label: !r.label && quotedOther && !quoteWho ? '在回别人的话' : r.label, r };
  } catch { return { label: '', r: { to: '', target: '', label: '' } }; }
}

/** 这批群消息的方向事实（大姐 runGroupWake 同款）：items 是 hist 里的 { toHer, toOther, quoted }。 */
export function batchDirectionFact(items) {
  const list = Array.isArray(items) ? items : [];

  return directionFact({ total: list.length, toHer: list.filter((x) => x.toHer).length, toOthers: list.filter((x) => !x.toHer && x.toOther).length, quoted: list.some((x) => x.quoted) });
}

// ── 声带：她自己发的语音记一笔（跟大姐 qq_send_voice 同一本 共享/声带/说-sanmei.jsonl）──

/** 开口时拿一个（larynx-organ 的 beginUtterance，认定是她的）。 */
export function sanmeiUtterance({ text = '', key = '', perHour = 6, root = ROOT } = {}) {
  return beginUtterance({ source: 'synth', text, key, limit: { perHour, perMinute: 0, scope: 'all' }, owner: { root, who: WHO } });
}
