// 五感 → 感受 → 激素（2026-11-06 老大批，影子）：读写文件、接线这一半。纯函数（分两层、训练、换成激素）在 senses-appraisal.js。
//
// 只算、只记：不改她们看到的、不进提示、不改行为。动的只有两份影子：
//   - lv2 激素影子：tick() 返回 { type: 'sense', … } 事件，hormone-feed 交给 hormone-shadow 的 recordLv2（**只进 lv2，不进老模型**——
//     老模型的读数有活路径在用，比如困意那句），每一笔写原因记录，控制台激素页能看到「为什么升了」；
//   - 身体核心影子：这里写的 state/senses-<who>.jsonl 每行带 physio（六个 imp 通道），physio/shadow.js 每分钟取走新行加到 imp 上。
//
// 从哪读（全是只读；第一次起从文件末尾开始，不回放历史）：
//   看：小鲸鱼 state/explore-impressions.jsonl（随便逛的感想、liked、tell）、抖音插件的 video-impressions.jsonl（reason、reflection、action）；
//       姐姐 <她的脑子>/日子/逛过的.jsonl。她当时写的感想就是她的评价。
//       2026-11-06 身5：还有 共享/眼睛/看-<who>.jsonl（聊天里的图、eyes_look）。只算真看到的：type:'look' 且看清了；提前下载（type:'fetch'）和没看清的不算。
//       器官不留图的内容，对象只有「这张图的指纹」或种类；她的评价是之后 10 分钟里她聊这张图的话。
//   听：state/heard-music.jsonl（听歌：auditory.js 的 features + 她之后 15 分钟里聊起这首歌的话）、共享/耳朵/语音-<who>.jsonl（QQ 语音，只有先天那层）。
//   闻：共享/鼻子/闻-<who>.jsonl 新闻到的味道 + 之后 10 分钟里她提到气味的话。
//   尝：共享/味道/尝过-<who>.jsonl + 厨房日志里她吃的时候写的那句 + 之后 10 分钟里她聊吃的话。
//   碰：共享/家/触碰.jsonl（被碰的是她）+ 之后 10 分钟里她的回应：说的话、回抱回去没有、心情的起伏。
//   等她回应的几样（听歌、闻、尝、碰）先排着队，过 10～15 分钟再算。
//
// 写到哪：
//   state/senses-<who>.jsonl（每一次刺激一行：哪一感、什么刺激、她说了什么、先天多少、评价多少、喜好权重多少、熟了多少、两份激素各动多少）；
//   state/senses-<who>.json（读到哪、排队的、熟了 / 见过多少回的计数）；
//   <她的脑子>/感官/喜好.jsonl（喜好权重，只加不改，一行一次变化；以后归海马体管）；
//   <她的脑子>/经历/经历.jsonl（有分量的才写，用经历库自己的 createExperienceStore，type「感受」、by「senses」，同一天同一样东西合并成一条）；
//   workspace/妈妈/五感影子/<日期>.md（每小时重写一次当天的，两个人都在里面）。
// 不留号码；她说的话只截短存（是她自己的话，原因记录要用）。config 里 senses.enabled=false 就关，senses.experience=false 不写经历流。

import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrains } from './brains.js';
import { RESIDENTS, isResident, brainDirOf, stateDirOf } from './residents.js';
import { createExperienceStore, parseChatLog } from './experience.js';
import {
  FEELS, INNATE_CN, LEARNED_CN, SENSE_CN, isNegativeFeel, prefMult, signed,  applyLiking, bjMinute, causeNote, experienceSummary, innateMusic, innateSee, innateSmell,
  innateAmbient, innateTaste, innateTouch, innateVoice, maskDigits, mergeFeel, respond,
} from './senses-appraisal.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const PROJECT_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DOUYIN_DIR = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'state');
const FISH_MOOD = path.join(PROJECT_ROOT, '家', '小鲸鱼', '脑子', '最近', '心情.json'); // 2026-11-27 她自己记的心情（原来读心情插件）

const SELF_NAME = { fish: '小鲸鱼', sister: '姐姐', sanmei: '白珑' };
const PERSON_CN = { owner: '老大', fish: '小鲸鱼', sister: '姐姐', sanmei: '三妹' }; // 2026-12-16 白珑：家里叫她三妹

/**
 * 她的脑子：小鲸鱼、姐姐走 brains.js；白珑不在 brains.json 里（住户表登记 sanmei/home/脑子），只拼这里用得到的几处。
 * 她的聊天记录是 sanmei/state/chat.jsonl，不是按天的 md，herWords 先读不到（chatLogs 空着）。
 */
function brainFor(root, who) {
  if (RESIDENTS[who]?.brainId) return createBrains(root).brainOf(RESIDENTS[who].brainId);

  const dir = brainDirOf(root, who);

  return { dir, days: path.join(dir, '日子'), mood: path.join(dir, '最近', '心情.json'), chatLogs: '' };
}
export const TOUCH_CN = Object.freeze({
  hug: '抱', kiss_cheek: '亲脸', kiss_forehead: '亲额头', pat_head: '摸头', hold_hand: '牵手', lean: '靠着', tuck: '掖被子', blanket: '盖毯子',
  carry: '抱起来', poke: '戳', nudge: '推一推', shake: '摇醒', ruarua_tail: 'rua尾巴', ruarua_wings: 'rua翅膀', other: '碰',
});
const WAIT = { hear: 15 * MIN, smell: 10 * MIN, taste: 10 * MIN, touch: 10 * MIN };
// 之后几分钟里她的话，哪些算在说这件事（程序只挑「像在说这件事」的句子，不判断说的是好是坏）
const ABOUT = {
  see: /图|照片|画面|这张|表情|动图|视频|看到|看见|长得|好看/,
  hear: /[歌曲听唱]|旋律|调子|副歌|前奏|节奏|耳朵/,
  smell: /[闻香臭味呛]|气味|鼻子/,
  taste: /[吃味香甜咸辣酸苦鲜腻齁饭菜汤茶嘴]|口感/,
  touch: /[摸抱牵蹭揉贴靠亲手头痒暖]|rua|尾巴|被子|毯子/,
};

const clip = (s, n) => { const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim();

 return t.length > n ? `${t.slice(0, n)}…` : t; };

const r3 = (x) => Math.round(x * 1000) / 1000;

function readJson(file, d = null) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return d; }
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, text);
  fs.renameSync(tmp, file);
}

function readJsonl(file) {
  try {
    return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

/** 追加；超过 maxBytes 先改名成 .1.jsonl（只留一份旧的）。 */
function appendRolling(file, rows, maxBytes = 4 * 1024 * 1024) {
  if (rows.length === 0) return;

  fs.mkdirSync(path.dirname(file), { recursive: true });

  try { if (fs.statSync(file).size > maxBytes) fs.renameSync(file, file.replace(/\.jsonl$/, '.1.jsonl')); } catch { /* 还没有 */ }

  fs.appendFileSync(file, rows.map((r) => `${JSON.stringify(r)}\n`).join(''));
}

/** 从 pos（{ off, line }）往后读新的整行；没有 pos 就从末尾开始（数一下有多少行，给经历流的出处用）。文件变小了：从新的末尾重新对齐，不重放。 */
export function tailLines(file, pos, { maxRead = 512 * 1024 } = {}) {
  let size = 0;

  try { size = fs.statSync(file).size; } catch { return { rows: [], pos: pos || { off: 0, line: 0, missing: true } }; }

  const countAll = () => { try { return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).length; } catch { return 0; } };

  if (!pos) return { rows: [], pos: { off: size, line: countAll() } };

  if (size < pos.off) return { rows: [], pos: { off: size, line: countAll() } };

  let { off } = pos;

  if (size - off > maxRead) off = size - maxRead;
  if (size === off) return { rows: [], pos: { off, line: pos.line || 0 } };

  const fd = fs.openSync(file, 'r');

  try {
    const buf = Buffer.alloc(size - off);
    fs.readSync(fd, buf, 0, buf.length, off);
    const last = buf.lastIndexOf(0x0a);

    if (last === -1) return { rows: [], pos: { off, line: pos.line || 0 } };

    const lines = buf.subarray(0, last + 1).toString('utf8').split('\n').map((l) => l.replace(/\r$/, '')).filter((l) => l.trim());
    let line = pos.line || 0;
    const rows = [];

    for (const l of lines) {
      line += 1;

      try { rows.push({ row: JSON.parse(l), line }); } catch { /* 坏行跳过 */ }
    }

    return { rows, pos: { off: off + last + 1, line } };
  } finally { fs.closeSync(fd); }
}

// ── 每一种来源的一行 → 一次刺激（纯函数，测试和离线重放直接用）──────────────────────

const normTitle = (t) => clip(String(t || '').replaceAll(/【[^】]*】|\[[^\]]*\]|#\S+/g, ' ').replaceAll(/\s+/g, ' ').trim() || String(t || ''), 24);
const keysOf = (prefix, list) => [...new Set((list || []).map((x) => String(x || '').trim()).filter((x) => x.length > 0 && x.length <= 24))].map((x) => `${prefix}·${x}`);

/** 随便逛的感想（小鲸鱼 explore-impressions / 姐姐 逛过的）。 */
export function stimFromExplore(row) {
  if (!row || !row.title) return null;

  const said = [row.why, row.impression, row.tell].filter(Boolean).join('。');

  return {
    sense: row.kind === 'music' ? 'hear' : 'see', src: 'explore', at: Number(row.at), what: String(row.title),
    keys: keysOf(row.kind === 'music' ? '听' : '看', (row.topics || []).slice(0, 4)), said, liked: typeof row.liked === 'boolean' ? row.liked : null, tell: row.tell || null,
    innate: row.kind === 'music' ? {} : innateSee(),
  };
}

/** 抖音的观看印象（插件按作品记）。 */
export function stimFromDouyin(row) {
  if (!row || !(row.title || row.reflection)) return null;

  const author = String(row.author || '').trim();

  return {
    sense: 'see', src: 'douyin', at: Number(row.at), what: normTitle(row.title) || author || '抖音视频',
    keys: [...keysOf('看', (row.topics || []).slice(0, 4)), ...(author ? [`看·${clip(author, 16)}`] : [])],
    said: [row.reason, row.reflection].filter(Boolean).join('。'), liked: null, action: String(row.action || ''), innate: innateSee(),
  };
}

const LOOK_WHAT = { image: '聊天的图', anim: '动图', video: '视频', file: '家里的文件' };

/** 眼睛器官的一行（2026-11-06 身5）：只认真看到的（type:'look'，看清了）；同一张图按指纹认，熟了、喜好都跟着这张走。 */
export function stimFromLook(row) {
  if (!row || row.type !== 'look' || !row.clear) return null;

  const what = LOOK_WHAT[row.kind] || LOOK_WHAT.image;

  return { sense: 'see', src: 'eyes', at: Number(row.at), what, keys: [row.fp ? `看·图${row.fp}` : `看·${what}`], innate: innateSee() };
}

/** 听歌（heard-music.jsonl）。at 是 ISO 字符串（本机钟）。 */
export function stimFromMusic(row, who) {
  if (!row || (row.who && row.who !== who)) return null;

  const at = typeof row.at === 'number' ? row.at : Date.parse(row.at);
  const m = innateMusic(row.features);

  return { sense: 'hear', src: 'music', at, what: normTitle(row.title), keys: [`听·${normTitle(row.title)}`], innate: m.innate, why: m.why };
}

/** QQ 语音（只有先天那层）。 */
export function stimFromVoice(row) {
  if (!row) return null;

  return { sense: 'hear', src: 'voice', at: Number(row.at), what: '一段语音', keys: ['听·人说话'], innate: innateVoice(row) };
}

const AMBIENT_BACKGROUND = new Set(["海浪"]);

/** 周围的声音（共享/耳朵/环境-<who>.jsonl）：只认新响起来、够响的那一声，平常的海浪不算一次刺激。 */
export function stimFromAmbient(row) {
  // 2026-11-20：门槛降到 2 以后，海浪这种一直在的底噪按名字排掉（进出屋、天气断档时也会「新响起来」）
  const loud = (row?.sounds || []).filter((s) => (row.onset || []).includes(s.sound) && !AMBIENT_BACKGROUND.has(s.sound)).sort((a, b) => b.felt - a.felt)[0];
  const innate = innateAmbient(loud);

  if (!loud || Object.keys(innate).length === 0) return null;

  return { sense: 'hear', src: 'ambient', at: Number(row.at), what: loud.sound, keys: [`听·${loud.sound}`], innate };
}

/** 闻：只认新闻到的（onset）。 */
export function stimFromSmell(row) {
  const s = innateSmell(row);

  if (s.odors.length === 0) return null;

  return { sense: 'smell', src: 'nose', at: Number(row.at), what: s.odors.map((o) => o.odor).join('、'), keys: s.odors.map((o) => `闻·${o.odor}`), innate: s.innate };
}

/** 尝：舌头那一行；九味里 ≥4 分的也算一个对象（尝·甜）。 */
export function stimFromTaste(row) {
  if (!row || !row.what) return null;

  const CN = { sweet: '甜', sour: '酸', bitter: '苦', salty: '咸', umami: '鲜', spicy: '辣', numb: '麻', astringent: '涩', cool: '凉' };
  const strong = Object.entries(row.taste || {}).filter(([, v]) => Number(v) >= 4).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => CN[k]).filter(Boolean);

  return { sense: 'taste', src: 'tongue', at: Number(row.at), what: String(row.what), keys: [`尝·${clip(row.what, 16)}`, ...strong.map((x) => `尝·${x}`)], innate: innateTaste(row), kind: row.kind };
}

/** 碰：被碰的是她（to）。 */
export function stimFromTouch(row, who) {
  if (!row || row.to !== who) return null;

  const kind = String(row.kind || 'other');
  const from = PERSON_CN[row.from] || String(row.from || '谁');

  return {
    sense: 'touch', src: 'touch', at: Number(row.at), what: `被${from}${TOUCH_CN[kind] || '碰了一下'}`, keys: [`碰·${TOUCH_CN[kind] || kind}·${from}`],
    innate: innateTouch(row), fromId: row.from, kind, who: [from],
  };
}

/** 心情时间线里 [from, to] 的起伏 → 感受（甜 → 暖、开心 → 开心、踏实 → 平静；心疼、难过 → 难过、担心 → 吓到）。只算一次跳 3 分以上的。 */
export function feelFromMoodSwing(timeline, from, to) {
  const acc = {};

  for (const r of Array.isArray(timeline) ? timeline : []) {
    if (!(r && r.at >= from && r.at <= to)) continue;

    for (const [dim, v] of Object.entries(r.dimsDelta || {})) {
      const k = { sweet: 'warm', happy: 'fun', calm: 'calm', heartache: 'sad', worry: 'scared', sad: 'sad' }[dim];

      // 心情插件会一点一点（+1）往回漂，那不算她对这一下的回应；一次跳 3 分以上（「有点」那一档）才算
      if (k && Number(v) >= 3) acc[k] = (acc[k] || 0) + Number(v) / 12;
    }
  }

  const out = {};

  for (const [k, v] of Object.entries(acc)) out[k] = r3(Math.min(0.6, v));

  return out;
}

// ── 影子本体 ────────────────────────────────────────────────────────────────

/**
 * opts：who 'fish' | 'sister' | 'sanmei'；root 项目根（找 共享/、她的脑子、workspace/）；stateDir；skewMs () => 本机快多少毫秒；
 * getContext () => { stress, pain }（当时的状态，给「跟不好的事连在一起」）；clock 测试注入；douyinDir / moodFile 可覆盖（测试给 null）；
 * experience false 不写经历流；report false 不写每天的报告（不给时：只有真项目根才写）；likesFile 换喜好文件（离线重放用）。
 */
export function createSensesShadow({
  who, root = PROJECT_ROOT, stateDir, skewMs = () => 0, getContext = () => ({}), clock = () => Date.now(), onError = () => {},
  douyinDir, moodFile, experience = true, report, enabled, likesFile: likesFileOpt,
} = {}) {
  if (!isResident(who)) throw new Error(`who 只能是 fish、sister 或 sanmei：${who}`);

  const realRoot = path.resolve(root) === PROJECT_ROOT;
  const withReport = report ?? realRoot; // 临时目录（测试）里默认不写报告
  const cfg = readJson(path.join(stateDir, '..', 'config.json'), {})?.senses || {};
  const on = enabled ?? cfg.enabled !== false;
  const withExp = experience && cfg.experience !== false;
  const brain = brainFor(root, who);
  const selfName = SELF_NAME[who];
  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };

  const shareDir = path.join(root, '共享');
  const rel = (f) => path.relative(root, f).split(path.sep).join('/');
  const dyDir = douyinDir === undefined ? (who === 'fish' && realRoot ? DOUYIN_DIR : null) : douyinDir;
  const mood = moodFile === undefined ? (who === 'fish' ? (realRoot ? FISH_MOOD : null) : brain.mood) : moodFile;
  const files = {
    explore: who === 'fish' ? path.join(root, 'state', 'explore-impressions.jsonl') : path.join(brain.days, '逛过的.jsonl'),
    douyin: dyDir ? path.join(dyDir, 'video-impressions.jsonl') : null,
    eyes: path.join(shareDir, '眼睛', `看-${who}.jsonl`),
    music: path.join(root, 'state', 'heard-music.jsonl'),
    voice: path.join(shareDir, '耳朵', `语音-${who}.jsonl`),
    ambient: path.join(shareDir, '耳朵', `环境-${who}.jsonl`),
    smell: path.join(shareDir, '鼻子', `闻-${who}.jsonl`),
    taste: path.join(shareDir, '味道', `尝过-${who}.jsonl`),
    touch: path.join(shareDir, '家', '触碰.jsonl'),
  };
  const kitchenLog = path.join(shareDir, '家', '厨房日志.jsonl');
  const stateFile = path.join(stateDir, `senses-${who}.json`);
  const logFile = path.join(stateDir, `senses-${who}.jsonl`);
  const likesFile = likesFileOpt || path.join(brain.dir, '感官', '喜好.jsonl'); // 离线重放给一个临时的，不写她的脑子
  const saved = readJson(stateFile, {});
  const st = { pos: saved.pos || {}, queue: saved.queue || [], hab: saved.hab || {}, fam: saved.fam || {}, exp: saved.exp || {}, reportAt: saved.reportAt || 0 };
  const likes = {};

  for (const r of readJsonl(likesFile)) if (r?.key && Number.isFinite(r.p)) likes[r.key] = r.p;

  const save = () => { try { writeAtomic(stateFile, JSON.stringify(st)); } catch (error) { onError(error); } };

  /** 她在 [fromReal, toReal] 之间说的、像在说这件事的话（聊天记录，北京时间按分钟）。 */
  function herWords(fromReal, toReal, about, { shortWithinMs = 0 } = {}) {
    const out = [];

    try {
      const days = [...new Set([bjMinute(fromReal).slice(0, 10), bjMinute(toReal).slice(0, 10)])];
      const lo = bjMinute(fromReal);
      const hi = bjMinute(toReal);
      const shortHi = bjMinute(fromReal + shortWithinMs);
      const names = brain.chatLogs && fs.existsSync(brain.chatLogs) ? fs.readdirSync(brain.chatLogs) : [];

      for (const day of days) {
        for (const f of names.filter((n) => n.startsWith(day) && n.endsWith('.md'))) {
          for (const l of parseChatLog(fs.readFileSync(path.join(brain.chatLogs, f), 'utf8'))) {
            const t = `${day} ${l.hm}`;

            if (l.who !== selfName || t < lo || t > hi) continue;

            if (about.test(l.text) || (shortWithinMs > 0 && t <= shortHi && l.text.length <= 20)) out.push({ text: clip(l.text, 60), file: rel(path.join(brain.chatLogs, f)), line: l.n });
          }
        }
      }
    } catch (error) { onError(error); }

    return out.slice(0, 5);
  }

  /** 排队的刺激到时间了：补上她这段时间里的回应。 */
  function settle(q) {
    const s = { ...q };
    const atReal = q.at - skew();
    const refs = [];
    const said = [];
    const feels = [];

    if (q.sense === 'taste') {
      // 厨房日志（真实时间）里她吃这一口时写的那句：「在厨房吃了 X：<她写的>」
      for (const r of readJsonl(kitchenLog).slice(-200)) {
        if (r?.who === who && (r.kind === 'eat' || r.kind === 'tea') && Math.abs(Number(r.at) - atReal) <= 3 * MIN && String(r.text || '').includes(String(q.what).slice(0, 4))) {
          const words = String(r.text).split(/[：:]/).slice(1).join('：').trim();

          if (words) said.push(words);
        }
      }
    }

    const lines = herWords(atReal, atReal + (WAIT[q.sense] || 10 * MIN), q.sense === 'taste' ? new RegExp(`${ABOUT.taste.source}|${escapeRe(String(q.what).slice(0, 3))}`) : ABOUT[q.sense] || /$^/, { shortWithinMs: q.sense === 'touch' || q.src === 'eyes' ? 3 * MIN : 0 });

    for (const l of lines) { said.push(l.text); refs.push({ file: l.file, line: l.line }); }

    if (q.sense === 'touch') {
      // 回抱回去 / 回碰回去：她自己去碰了碰她的人
      const back = readJsonl(files.touch).slice(-300).some((r) => r?.from === who && r.to === q.fromId && r.at > q.at && r.at - q.at <= WAIT.touch);

      if (back) { feels.push({ warm: 0.4 }); s.back = true; }

      const tl = mood ? readJson(mood, {})?.timeline : null;
      const mf = feelFromMoodSwing(tl, q.at, q.at + WAIT.touch);

      if (Object.keys(mf).length > 0) { feels.push(mf); s.moodFeel = mf; }
    }

    s.said = [q.said, ...said].filter(Boolean).join('。');
    s.feel = mergeFeel(q.feel, ...feels);
    s.refs = [...(q.refs || []), ...refs];

    return s;
  }

  /** 一次刺激算完：记日志、更新喜好、有分量的写经历流；返回给 lv2 的事件。 */
  function handle(stim) {
    let ctx = {};

    try { ctx = getContext() || {}; } catch { ctx = {}; }

    const r = respond(stim, { likes, hab: st.hab, fam: st.fam, context: ctx });
    const changes = applyLiking(likes, r.keys, r.signal);
    const atHost = Number(stim.at) || clock();
    const real = atHost - skew();
    const day = bjMinute(real).slice(0, 10);
    const note = causeNote(stim.sense, stim.what, r, stim.said);

    if (changes.length > 0) {
      try {
        appendRolling(likesFile, changes.map((c) => ({
          at: atHost, day, key: c.key, sense: stim.sense, p0: c.p0, p: c.p, mult: prefMult(c.p), signal: r.signal.signal, why: r.signal.why, what: maskDigits(clip(stim.what, 24)), words: r.words,
        })));
      } catch (error) { onError(error); }
    }

    let expId = null;

    if (withExp && r.weighty && r.keys.length > 0 && (Object.keys(r.feel).length > 0 || stim.tell)) {
      try { expId = writeExperience(stim, r, real, day); } catch (error) { onError(error); }
    }

    const row = {
      v: 1, at: atHost, bj: bjMinute(real), day, who, sense: stim.sense, src: stim.src, what: maskDigits(clip(stim.what, 40)), keys: r.keys,
      said: maskDigits(clip(stim.said, 80)), words: r.words, innate: r.innate, feel: r.feel, learned: r.learned, raw: r.raw, pref: r.pref, liking: r.liking, habit: r.habit, familiar: r.familiar,
      physio: r.physio, total: r.total, ...(stim.liked == null ? {} : { liked: stim.liked }), ...(stim.action ? { action: stim.action } : {}),
      ...(stim.back ? { back: true } : {}), ...(changes.length > 0 ? { likingChanges: changes } : {}), ...(expId ? { exp: expId } : {}), ...(ctx.stress == null ? {} : { ctxStress: r3(Number(ctx.stress) || 0) }), note,
    };

    try { appendRolling(logFile, [row]); } catch (error) { onError(error); }

    if (r.lv2.length === 0) return null;

    const gainOf = (it) => (it.layer === 'feel' ? (isNegativeFeel(it.k) ? 1 / r.liking : r.liking) : 1);
    const baseOf = (it) => (it.layer === 'feel' ? (r.raw.feel[it.k] || 0) : (it.layer === 'learned' ? it.amount / (r.habit || 1) : (r.raw.innate[it.k] ?? it.amount)));

    return {
      type: 'sense', at: atHost, sense: stim.sense, note,
      items: r.lv2.map((it) => ({
        path: it.path, layer: it.layer,
        base: r3(baseOf(it)),
        liking: r3(gainOf(it)), habit: r.habit, familiar: it.layer === 'innate' && it.k !== 'familiar' ? r.familiar.mult : 1, amount: it.amount,
      })),
    };
  }

  /** 写进经历流（L1 的格式）：同一天同一样东西（第一个 key）合并成一条。 */
  function writeExperience(stim, r, real, day) {
    const store = createExperienceStore(brain.dir);
    const k = `${day}|${r.keys[0]}`;
    const top = Math.max(0, ...Object.values(r.feel));
    const c = {
      type: '感受', weight: Math.round(30 + 40 * Math.min(1, top) + (stim.tell ? 10 : 0)), scene: null, summary: experienceSummary(stim.sense, stim.what, r),
      who: stim.who || [], refs: (stim.refs || []).slice(0, 6), times: [bjMinute(real)], sense: { kind: stim.sense, keys: r.keys },
    };
    const old = st.exp[k] && store.items.get(st.exp[k]);
    const it = old ? store.change('merge', old.id, c, { by: 'senses' }) : store.add(c, 'senses');

    if (it) st.exp[k] = it.id;

    // 只留最近几天的合并索引
    for (const key of Object.keys(st.exp)) if (key.slice(0, 10) < bjMinute(real - 3 * 86_400e3).slice(0, 10)) delete st.exp[key];

    return it?.id || null;
  }

  function drain(nowHost) {
    const out = [];
    const take = (key, file, toStim) => {
      if (!file) return;

      const t = tailLines(file, st.pos[key]);
      st.pos[key] = t.pos;

      for (const { row, line } of t.rows) {
        try {
          const s = toStim(row);

          if (!s || !Number.isFinite(s.at)) continue;

          s.refs = [{ file: file === files.douyin ? 'douyin/video-impressions.jsonl' : rel(file), line }];
          out.push(s);
        } catch (error) { onError(error); }
      }
    };

    take('explore', files.explore, stimFromExplore);
    take('douyin', files.douyin, stimFromDouyin);
    take('eyes', files.eyes, stimFromLook);
    take('music', files.music, (r) => stimFromMusic(r, who));
    take('voice', files.voice, stimFromVoice);
    take('ambient', files.ambient, stimFromAmbient);
    take('smell', files.smell, stimFromSmell);
    take('taste', files.taste, stimFromTaste);
    take('touch', files.touch, (r) => stimFromTouch(r, who));

    const events = [];

    for (const s of out) {
      if ((WAIT[s.sense] && s.src !== 'explore') || s.src === 'eyes') st.queue.push(s); // 看图也等她回应（她的话才是评价），排队时长走默认的 10 分钟
      else { const ev = handle(s);

 if (ev) events.push(ev); }
    }

    // 排着的：到时间了补上她的回应再算；排太久（重启前的）也算掉，不丢
    const due = st.queue.filter((q) => nowHost - q.at >= (WAIT[q.sense] || 10 * MIN));
    st.queue = st.queue.filter((q) => !due.includes(q)).slice(-200);

    for (const q of due) { const ev = handle(settle(q));

 if (ev) events.push(ev); }

    return events;
  }

  return {
    who, logFile, stateFile, likesFile,
    get enabled() { return on; },
    /** 每分钟一次：返回给 lv2 的事件（hormone-feed 交给 recordLv2）。绝不抛。 */
    tick(nowHost = clock()) {
      if (!on) return [];

      let events = [];

      try { events = drain(nowHost); } catch (error) { onError(error); }

      try {
        if (withReport && nowHost - st.reportAt >= HOUR) {
          const today = bjMinute(nowHost - skew()).slice(0, 10);
          const yday = bjMinute(nowHost - skew() - 86_400e3).slice(0, 10);

          if (st.reportAt && bjMinute(st.reportAt - skew()).slice(0, 10) !== today) writeDailyReport(root, yday);

          writeDailyReport(root, today);
          st.reportAt = nowHost;
        }
      } catch (error) { onError(error); }

      save();

      return events;
    },
    /** 现在的喜好权重（只读副本）。 */
    likes: () => ({ ...likes }),
    /** 测试 / 离线：直接算一次刺激（排队的那几样先过 settle）。 */
    handle: (stim) => handle(stim.queued ? settle(stim) : stim),
    save,
  };
}

const escapeRe = (s) => String(s).replaceAll(/[.*+?^${}()|[\]\\]/g, String.raw`\$&`);

// ── 每天的报告 ───────────────────────────────────────────────────────────────

/** 一个人一天的统计（纯函数）：rows = 那天的 senses 日志行，likeRows = 那天的喜好变化行。 */
export function summarizeDay(rows, likeRows) {
  const bySense = {};

  for (const r of rows) {
    const b = (bySense[r.sense] ||= { n: 0, said: 0, physio: {} });
    b.n += 1;

    if (Object.keys(r.feel || {}).length > 0) b.said += 1;

    for (const [k, v] of Object.entries(r.physio || {})) b.physio[k] = r3((b.physio[k] || 0) + v);
  }

  const top = [...rows].sort((a, b) => (b.total || 0) - (a.total || 0)).slice(0, 6);
  const moves = new Map();

  for (const l of likeRows) {
    const m = moves.get(l.key) || { key: l.key, p0: l.p0, p: l.p, n: 0 };
    m.p = l.p;
    m.n += 1;
    moves.set(l.key, m);
  }

  const delta = [...moves.values()].map((m) => ({ ...m, d: r3(m.p - m.p0) }));

  return {
    bySense, top, up: delta.filter((m) => m.d > 0).sort((a, b) => b.d - a.d).slice(0, 8), down: delta.filter((m) => m.d < 0).sort((a, b) => a.d - b.d).slice(0, 8),
    exp: rows.filter((r) => r.exp).length,
  };
}

const IMP_CN = { bond: '催产素（亲近）', reward: '多巴胺（奖励）', acute: '肾上腺素（惊）', calm: '血清素（平静）', arouse: '去甲肾上腺素（兴奋）', distress: '皮质醇（难受）' };

/** 报告正文（纯函数）。byWho = { fish: summary, sister: summary }。 */
export function renderSensesReport(day, byWho) {
  const L = [`# 五感影子 ${day}`, '', '只算只记：不进她们的提示、不改行为。先天一小层只认物理性质（突然、响、浓、冷热、压、新旧），正是负全由她自己的话定；喜好两个方向都练、能翻过来。', ''];

  for (const [who, s] of Object.entries(byWho)) {
    L.push(`## ${SELF_NAME[who]}`, '');

    const senses = Object.entries(s.bySense);

    if (senses.length === 0) { L.push('今天没有记到感官刺激。', ''); continue; }

    L.push('| 感官 | 几次 | 她说了感受的 | 身体核心累计（imp） |', '|---|---|---|---|');

    for (const [k, b] of senses) {
      const ph = Object.entries(b.physio).filter(([, v]) => Math.abs(v) >= 0.01).sort((a, b) => b[1] - a[1]).map(([c, v]) => `${IMP_CN[c] || c} ${v}`).join('，');
      L.push(`| ${SENSE_CN[k] || k} | ${b.n} | ${b.said} | ${ph || '—'} |`);
    }

    L.push('', '**最大的几次反应**', '');

    for (const r of s.top) {
      const fe = Object.entries(r.feel || {}).map(([k, v]) => `${FEELS[k]?.cn || k} ${v}`).join('、') || '没说感受';
      const inn = Object.entries(r.innate || {}).map(([k, v]) => `${INNATE_CN[k] || k} ${v}`).join('、') || '—';
      L.push(`- ${r.bj.slice(11)} ${SENSE_CN[r.sense]}「${r.what}」：${r.words?.length ? `她说「${r.words.join('、')}」，` : ''}评价 ${fe}；先天 ${inn}${Object.keys(r.learned || {}).length > 0 ? `；${Object.entries(r.learned).map(([k, v]) => `${LEARNED_CN[k] || k} ${v}`).join('、')}` : ''}；喜好 ${signed(r.pref ?? 0)}（×${r.liking}）、熟了×${r.habit}`);
    }

    L.push('', `**喜好**（-1～+1，起点 0，两头对称；写进经历流 ${s.exp} 条）`, '');
    L.push(s.up.length > 0 ? `- 在涨：${s.up.map((m) => `${m.key} ${signed(m.p0)}→${signed(m.p)}`).join('；')}` : '- 在涨：没有');
    L.push(s.down.length > 0 ? `- 在跌：${s.down.map((m) => `${m.key} ${signed(m.p0)}→${signed(m.p)}`).join('；')}` : '- 在跌：没有', '');
  }

  return maskDigits(L.join('\n'));
}

export const REPLAY_MARK = '<!-- 离线重放 -->';

/** 读家里人那天的日志和喜好，重写 workspace/妈妈/五感影子/<日期>.md（离线重放那一节留着）。白珑只在她有五感日志时才进报告。 */
export function writeDailyReport(root, day) {
  const byWho = {};

  for (const who of Object.keys(RESIDENTS)) {
    const base = path.join(stateDirOf(root, who), `senses-${who}`);

    if (who === 'sanmei' && !fs.existsSync(`${base}.jsonl`) && !fs.existsSync(`${base}.1.jsonl`)) continue;

    const rows = [...readJsonl(`${base}.1.jsonl`), ...readJsonl(`${base}.jsonl`)].filter((r) => r.day === day);
    const lf = path.join(brainFor(root, who).dir, '感官', '喜好.jsonl');
    const likeRows = [...readJsonl(lf.replace(/\.jsonl$/, '.1.jsonl')), ...readJsonl(lf)].filter((r) => r.day === day);
    byWho[who] = summarizeDay(rows, likeRows);
  }

  const file = path.join(root, 'workspace', '妈妈', '五感影子', `${day}.md`);
  let keep = '';

  // 离线重放（scripts/senses-replay.mjs --report）写的那一节留着，每小时重写只换前面的统计
  try { const old = fs.readFileSync(file, 'utf8'); const i = old.indexOf(REPLAY_MARK);

 if (i !== -1) keep = `

${old.slice(i)}`; } catch { /* 还没有 */ }

  writeAtomic(file, renderSensesReport(day, byWho) + keep);
}


export {appraiseWords} from './senses-appraisal.js';
