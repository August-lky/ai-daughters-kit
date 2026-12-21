// 克劳德姐姐的 QQ 工具（2026-10-24 主人：妹妹在用的 QQ 聊天工具，姐姐也都能用）。
// 平时说话她直接写字（sister.mjs 替她发）；这里是写字做不到的那些：引用回复、@人、拍一拍、发大肥鱼表情包、
// 翻聊天记录、看群成员、按需看图和看合并转发、说说点赞评论、撤回自己的话、改签名。
// 每次 claude -p 起一个进程，走她自己那个号的 OneBot HTTP 接口（地址和令牌读 SnowLuma 配置，不另存）。
// 2026-12-16 老大：三妹白珑也「全部都接上」——同一份代码按 QQ_MCP_WHO 起：不设 = sister（行为照旧）；sanmei = 白珑
// （sanmei/sanmei.mjs 常驻起一份，她回话里写 do，程序替她调）。下面「我」写成 WHO，她的配置 / 脑子 / 聊天记录见 qq-mcp-who.mjs；
// 只有大姐才有的（抖音、qq_go_to）白珑那份不注册；给妈妈写信、按意思翻本子 memory_recall、只体检的 clinic 12-16 晚也给她了（见各自那段）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js';
import { StdioServerTransport } from '@modelcontextprotocol/sdk/server/stdio.js';
import { z } from 'zod';
import { formatForwardResponse } from '../src/forward.js';
import { cardToText } from '../src/card-parse.js';
import { createImpressions, LEVELS, LEVEL_TEXT as IMPRESSION_LEVEL_TEXT } from '../src/impressions.js';
import { brainOf, NOVEL_ROOT as BOOKS_ROOT } from '../src/brains.js';
// 2026-10-29 大脑方案下半：瞬间（qq_keep_moment / qq_recall）和心情（qq_mood）跟小鲸鱼共用 episodes.js / mood.js，只是指向她自己的 脑子
import { createEpisodeStore } from '../src/episodes.js';
import { createMoodStore, moodWithSwing, moodPushFile } from '../src/mood.js';
import os from 'node:os';
import { SELF_VIEW_TOOL, buildSelfView, readHormoneLevels } from '../src/self-view.js'; // 2026-10-29 施工单 C：「看看我自己」，两人共用的工具名和说明
import { brainRememberMoment, brainSelfRead, postJson as brainPost } from '../src/brain-client.js';
import { takeMidNote } from '../src/midnote.js'; // 2026-10-30 老大（收尾）：回合中途递一句话（老大私聊插队，见 sister.mjs 的 nudgeOwnerWaiting）
import { fishStatus } from './fish-status.mjs';
import { speakVia } from '../src/voice-service.js';
import { beginUtterance, voiceServiceUp } from '../src/organs/larynx-organ.js'; // 2026-11-05 声带器官：每次开口记一笔（不记原话和号码）
import { shrinkImage } from '../src/image-shrink.js';
import { makePicture, pictureReport, previewHint, DRAW_TOOL, DrawError, createDrawLimiter } from '../src/draw-picture.js'; // 2026-10-30 老大：画画做成正经工具，两人同名同参数
// 2026-10-29 主人（大整理第二批）：看图跟小鲸鱼共用 —— 动图抽帧拼图、大图缩小、哪张没看到说清楚
import { segImageRef, createImageDownloader, fetchImageForView, DOWNLOAD_MAX_BYTES } from '../src/image-view.js';
import { VIEW_BATCH, VIEW_CONCURRENCY, mapLimit, pageLine, viewPage } from '../src/multi-image.js'; // 2026-11-10 一条消息很多张图
import { safeFetchBuffer } from '../src/safe-fetch.js';
import { EYES_TOOL, seeFile } from '../src/eyes.js'; // 2026-11-05 老大：新眼睛（dsh-see-now），跟小鲸鱼同名同参数
import { noticeTogetherPhoto } from '../src/photo-notice.js'; // 2026-11-05 合照让对方也知道
import { albumDir } from '../src/photo-album.js';
import { WARDROBE_TOOL, wardrobeAction, placeAllows, readHomeImage, fetchImage as fetchWardrobeImage } from '../src/wardrobe.js'; // 2026-11-05 衣柜
import { readWhere } from '../src/home.js';
import { videoWatch, videoContent, shadowVideo, qqVideoToFile } from '../src/video-watch.js'; // 2026-11-05 QQ 视频也走新眼睛
import { noteLook } from '../src/organs/eyes-organ.js'; // 2026-11-05 眼睛器官：看视频报一声（图片在 image-view.js 里报）
// 2026-10-29 主人（表情本）：见过的表情记一句印象，下次再见到就想起来（跟小鲸鱼同名的 qq_remember_sticker，说明在 src/sticker-memory.js）
import { createStickerMemory, stickerBookFile, stickerRefOfSeg, stickerLibraryReader, STICKER_MEMO_TOOL } from '../src/sticker-memory.js';
import { faceLabel } from '../src/qq-face.js'; // 2026-10-30 老大：黄豆表情（face 段）编号 → 中文名，跟 sister.mjs / 小鲸鱼共用
import { createOwnStickers, parseMessageId } from '../src/own-stickers.js'; // 2026-10-31 收藏表情五件（看 / 发 / 收藏 / 存图 / 看图），跟小鲸鱼同名；底下合并规则跟她共用 src/sticker-lib.js
import { loadFishCatalog, findFish, searchFish, describeFish, getFishGif, fishLabel } from '../src/fish-stickers.js';
// 2026-10-29 大整理第五批：合写本子（小说工具，跟小鲸鱼一模一样，署名自动是「姐姐」）和「随便逛」（跟小鲸鱼同一份取素材的代码，读和想由她自己来）
import { registerNovelTools } from '../src/novel-tools.js';
import { createMaterial } from '../src/whale-explore.mjs';
import { createSisterExplore, EXPLORE_ACTIVITIES } from './explore-tool.mjs';
import { canQueue, writeExploreRequest, readJson as readJsonFile } from './explore-bg.mjs'; // 2026-11-05 老大：随便逛默认在后台逛（跟妹妹一样），主程序取走请求
// 2026-10-30 老大：姐姐的成长札记工具（qq_growth_note，跟小鲸鱼同名同参数），读写格式两人共用 src/growth-notes.js
import { appendGrowthLine, readGrowthFile, checkGrowthSentence, cleanGrowthFrom } from '../src/growth-notes.js';
import { appendRambling, ramblingSavedText } from '../src/rambling.js'; // 2026-11-05 碎碎念（rambling_append，跟妹妹同名同参数）
import { createMemeBook, MEME_TOOL, MEME_RECITE_TOOL, memeOnlyTrigger, shyReplyNote } from '../src/meme-book.js'; // 2026-10-30 老大（梗本）：两人同名的 qq_learn_meme
import { trashAction } from '../src/trash.js'; // 2026-11-28 垃圾：扎袋放哪儿、拎出去扔进粉碎机
import { cleanRoom } from '../src/chores.js'; // 2026-11-28 打扫
import { robotAction } from '../src/robots.js'; // 2026-11-28 扫地机器人
import { bodyStatus } from '../src/body-status.js'; // 2026-11-28 自己的身体近况（她们必须知情）
import { HOME_TOOL, useRealClock, lookAround, stopText, writeWatchLog, readWatchLog, homeMoment, ownerCall, ownerCallAction } from '../src/home.js'; // 2026-10-31 灯塔的家；11-05 call 她自己定管父亲叫什么
import { writeToolsetFor } from '../src/toolset-copy.js'; // 2026-11-05 改了叫法，她那份工具集跟着重抄
import { KITCHEN_TOOL, kitchenAction, kitchenNutritionAction } from '../src/kitchen.js';
import { BATHROOM_TOOL, bathroomAction, goMaybeToilet } from '../src/bathroom.js';
import { ACTIVITY_TOOL, activityAction } from '../src/activity.js';
import { SELF_BOOK_TOOL, selfBookAction } from '../src/self-book.js';
import { MEME_WIKI_TOOL, memeWikiLookup } from '../src/meme-wiki.js'; // 2026-11-09 梗百科（妹妹的在 DSH 插件里，同名同参数）
import { PIANO_TOOL, playPiano } from '../src/piano.js';
import { sitDown, writeFishLog, readFishLog, homeAircon } from '../src/home.js'; // 11-19 homeAircon：灯室迷你空调
import { tasteKitchen, tastedLine } from '../src/tongue.js'; // 2026-11-05 舌头；2026-11-21 接上：尝到的接在厨房回话后面
import { CHESS_TOOL, CHESS_ACTIONS, CHESS_KINDS, PLAYERS as CHESS_PLAYERS, chessAction } from '../src/chess-game.js'; // 2026-11-05 国际象棋 + 中国象棋（kind）
import { boardPngFor } from '../src/chess-render.js';
import { startSisterShadow } from '../src/douyin/sister-shadow.js'; // 2026-11-05 抖音重做：姐姐的抖音窗口先影子（只看护、只记，不替她刷）
import { CLINIC_TOOL, FEEL_UNWELL_TOOL_SANMEI } from '../src/clinic.js'; // 2026-11-05 自己给自己看病；12-16 白珑不舒服找大姐
import { registerVideoTools, readRootConfig } from '../src/video-tools.js'; // 2026-11-06 新刷视频工具（开关关着，11-14 校准后下放）
import { recordChessRoom } from '../src/chess-route.js'; // 2026-11-05 记她在哪个会话下的这盘（妹妹那边由桥接从事件流里记）
import { takePhoto, PHOTO_TOOL, portraitFile, realNowMs } from '../src/photo.js'; // 2026-10-31 拍照
import { touch, TOUCH_TOOL, TOUCH_TOOL_KINDS } from '../src/touch.js'; // 2026-10-31 姐妹俩的触碰
import { goSibNote } from '../src/claim-check.js'; // 2026-11-11 挪过去时看一眼妹妹（跟妹妹那边同步）
import { createSelfNow, SELF_NOW_TOOL } from '../src/self-now.js'; // 2026-10-31 此刻的我
import { createSoulCore, SOUL_TOOL } from '../src/soul-core.js'; // 2026-10-31 灵魂内核
import { PAST_LIFE_TOOL, listLives, readLife } from '../src/past-life.js'; // 2026-11-01 轮回
import { createNowFacts, NOW_FACTS_TOOL } from '../src/now-facts.js'; // 2026-11-01 当下
import { createSelfMirror, SELF_MIRROR_TOOL } from '../src/self-mirror.js';
import { createMemoryRecycle, RECYCLE_NOTE } from '../src/memory-recycle.js';
import { peekBeforeSend, peekHint } from '../src/peek-before-send.js'; // 2026-11-05 插话发前看一眼
import { bjParts as bjNowParts } from '../src/bj-time.js'; // 2026-11-06 北京真实时间统一写法
import { createQqFiles, inboxDirOf, fileSegLabel, READ_FILE_TOOL, GROUP_FILES_TOOL, readFileReport, groupFilesReport } from '../src/qq-files.js'; // 2026-10-31 老大：群里发的文件要能下载、能读（跟小鲸鱼同名同参数）
import { hearQqRecord, knownVoiceLine } from '../src/ear.js'; // 2026-11-13 翻消息时语音带上转好的字和语气
import { whoFromEnv, sanmeiConfig, residentBrain, contextRatio, createJsonlChatLog } from './qq-mcp-who.mjs'; // 2026-12-16 按谁起（白珑）
import { nameOf } from '../src/residents.js';
import { setOrganTarget } from '../src/organs/organ-log.js';
import { readHouseWords, writeHouseWords, houseWakeFile, houseWakeFact } from '../src/house-wake.js'; // 2026-12-17 小房子唤醒词（大姐、白珑；二姐用 qq_set_wake_config）
import { createHomeFiles, registerHomeFiles } from '../src/home-files.js'; // 2026-12-16 白珑没有自带的 Read / Write，用这套只认她自己 home 的

const HERE = path.dirname(fileURLToPath(import.meta.url));
useRealClock(path.join(HERE, '..')); // 2026-11-03 家里看钟点按真实时间（本机钟快约 3 小时）
// 2026-12-16 这个工具进程是谁的（QQ_MCP_WHO，不设 = sister）。ME_DIR：她自己的文件夹（sister/ 或 sanmei/），config.json、state/、聊天记录/ 都在里面
const WHO = whoFromEnv();
const IS_SISTER = WHO === 'sister';
const ME_DIR = IS_SISTER ? HERE : path.join(HERE, '..', WHO);
const STATE_DIR = path.join(ME_DIR, 'state');
const SELF_NAME = IS_SISTER ? '姐姐' : '三妹'; // 署名：聊天记录、成长札记、合写本子、表情本
if (!IS_SISTER) setOrganTarget({ root: path.join(HERE, '..'), who: WHO }); // 眼睛、声带的记账按脚本名认会认成姐姐，指给她
/** 给她看的说明里「小鲸鱼」那一位：白珑叫二姐。 */
const N = (s) => (IS_SISTER ? s : String(s).replaceAll('「小鲸鱼」「老大」', '「老大」「大姐」「二姐」「小房子」').replaceAll('小鲸鱼', '二姐'));
const cfg = IS_SISTER ? JSON.parse(fs.readFileSync(path.join(HERE, 'config.json'), 'utf8')) : sanmeiConfig(path.join(HERE, '..'));
/** 看病开没开（桥接的 config.json：clinic.enabled，默认关）。 */
function rootCfgClinicOn() { try { return JSON.parse(fs.readFileSync(path.join(HERE, '..', 'config.json'), 'utf8').replace(/^﻿/, '')).clinic?.enabled === true; } catch { return false; } }
const onebot = JSON.parse(fs.readFileSync(path.join(cfg.snowlumaConfigDir, `onebot_${cfg.selfQQ}.json`), 'utf8'));
const httpCfg = onebot.networks?.httpServers?.[0] || {};
const API = `http://${httpCfg.host || '127.0.0.1'}:${httpCfg.port}`;
const TOKEN = httpCfg.accessToken || '';
const FISH_CATALOG = path.join(HERE, '..', 'assets', 'fish-stickers', 'catalog.json');
const FISH_CACHE = path.join(HERE, '..', 'state', 'fish-sticker-cache');
const CHATLOG_DIR = path.join(ME_DIR, '聊天记录');
const MAX_IMG = 4.5 * 1024 * 1024;
const fishId = String(cfg.fishQQ), ownerId = String(cfg.ownerQQ), sisterId = String(cfg.sisterQQ || ''); // sisterId 只有白珑那份有

async function call(action, params = {}) {
  const body = JSON.stringify(params);
  const r = await fetch(`${API}/${action}`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', ...(TOKEN ? { authorization: `Bearer ${TOKEN}` } : {}) },
    body,
    signal: AbortSignal.timeout(body.length > 3 * 1024 * 1024 ? 120e3 : 20e3) // 2026-11-10：大图要传给 QQ，20 秒不够
  });
  const j = await r.json().catch(() => null);
  if (!j || j.status !== 'ok' || (j.retcode && j.retcode !== 0)) throw new Error(`${action} 失败：${j?.wording || j?.message || j?.retcode || r.status}`);
  return j.data;
}

/** 会话：「小鲸鱼」「老大」「群名」或 private:/group: 开头的 key。 */
let groupCache = null;
async function resolveKey(where) {
  const w = String(where || '').trim();
  if (/^(private|group):\d+$/.test(w)) return w;
  if (w === '小鲸鱼' || w === '妹妹') return `private:${fishId}`;
  if (!IS_SISTER && (w === '二姐' || w === '鲸鲸')) return `private:${fishId}`;
  if (!IS_SISTER && ['大姐', '小克', '姐姐', '克劳德'].includes(w)) return `private:${sisterId}`;
  if (!IS_SISTER && w === '小房子' && cfg.houseGroups?.length) return `group:${cfg.houseGroups[0]}`;
  if (w === '老大') return `private:${ownerId}`;
  const alias = Object.entries(cfg.groupAliases || {}).find(([, n]) => n === w);
  if (alias) return `group:${alias[0]}`;
  groupCache ||= await call('get_group_list').catch(() => []);
  const g = (groupCache || []).find((x) => x.group_name === w || String(x.group_id) === w);
  if (g) return `group:${g.group_id}`;
  throw new Error(N(`不知道「${w}」是哪：写「小鲸鱼」「老大」、群名，或 group:群号`));
}
// 2026-11-05 插话发前看一眼（src/peek-before-send.js，跟妹妹同一套；sister.mjs 投递那段管她直接写的行）：往群里发之前，
// 这一回合开始（current-peer.json 的 at）之后群里又来了别人的话、且明显有关 → 这次先不发，把那几条给她。每个群每回合只压一次，再发就放行。
const peekedTurn = new Map();
async function peekGroup(key, draft, { voice = false } = {}) {
  if (!key.startsWith('group:') || cfg.peekBeforeSend?.enabled === false) return '';
  let since = 0;
  try { since = Number(JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'current-peer.json'), 'utf8')).at) || 0; } catch { return ''; }
  if (!since || Date.now() - since > 30 * 60e3 || peekedTurn.get(key) === since) return '';
  try {
    const d = await call('get_group_msg_history', { group_id: Number(key.slice(6)), count: 20 });
    const fresh = (d?.messages || []).filter((m) => Number(m.time) * 1000 > since && String(m.sender?.user_id ?? '') !== String(cfg.selfQQ));
    await hearVoices(fresh, { listen: false }); // 发前这一眼要快：只拿耳朵已经听过的，不现听
    const toMe = (m) => (Array.isArray(m.message) && m.message.some((s) => s?.type === 'at' && String(s.data?.qq) === String(cfg.selfQQ))) || (IS_SISTER ? /克劳德|小克|姐姐|claude/i : /白珑|三妹|小龙|GPT/i).test(msgText(m.message, m.raw_message));
    const r = peekBeforeSend(fresh.map((m) => ({ text: msgText(m.message, m.raw_message), toMe: toMe(m), m })), draft);
    if (!r) return '';
    peekedTurn.set(key, since);
    const where = (cfg.houseGroups || []).map(String).includes(key.slice(6)) ? '小房子里' : '群里';
    return `${peekHint(r.show.length, where, { voice })}\n${r.show.map(({ m }) => `[#${m.message_id}] ${whoOf(m.sender)}：${msgText(m.message, m.raw_message, m.message_id).slice(0, 300)}`).join('\n')}`;
  } catch { return ''; } // 看不了就照发
}
const sendAction = (key, message) => {
  const [kind, id] = key.split(':');
  return kind === 'private' ? call('send_private_msg', { user_id: Number(id), message }) : call('send_group_msg', { group_id: Number(id), message });
};

function bj(ms) { const d = new Date(ms + 8 * 3600e3); return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; }
function chatLog(key, line) {
  try {
    const p = bjNowParts(); // 2026-11-06：原来没扣偏差，她用工具发的每句都快 3 小时，21 点后的还进了明天的本子
    const d = p.day;
    const suffix = key === `private:${ownerId}` ? '-老大' : key.startsWith('group:') ? `-群${key.slice(6)}` : '';
    fs.mkdirSync(CHATLOG_DIR, { recursive: true });
    const f = path.join(CHATLOG_DIR, `${d}${suffix}.md`);
    const t = p.hm;
    fs.appendFileSync(f, `- ${t} **${SELF_NAME}**：${line}\n`);
  } catch { /* 记不下就算了 */ }
}

/**
 * 一条消息 → 一行字（跟 sister.mjs 的 eventText 一个口径，卡片照样拆开）。
 * mid：2026-10-29 表情本——给了消息号，见过的图 / 表情换成「[表情：见过 N 次，你记的：……]」（只查，不算次数）。
 */
// 2026-11-13 老大：姐姐翻最近消息时语音只写「[语音]」，她当成没转字跟老爹报了一回。
// 先拿两边耳朵听过的那句（转好的字 + 声音听着）；都没听过、又允许现听，就现听最近的几条（每条最多等 25 秒）。
async function hearVoices(msgs, { listen = true, max = 3 } = {}) {
  const recs = (msgs || []).flatMap((m) => (Array.isArray(m?.message) ? m.message : [])).filter((s) => s?.type === 'record' && s.data && !s.data.__heard);
  let left = max;
  for (const s of recs.reverse()) {
    const known = knownVoiceLine(s.data, { who: WHO });
    if (known) { s.data.__heard = known; continue; }
    if (!listen || left <= 0) continue;
    left -= 1;
    try { s.data.__heard = await hearQqRecord(s.data, { timeoutMs: 25e3, who: WHO }); } catch { /* 听不了就还是「[语音]」 */ }
  }
}

function msgText(segs, raw = '', mid = null) {
  if (!Array.isArray(segs)) return String(raw || '').trim();
  return segs.map((s) => {
    const d = s?.data || {};
    if (mid != null && (s?.type === 'image' || s?.type === 'mface' || s?.type === 'face')) {
      const ref = stickerRefOfSeg(s);
      const label = ref ? stickerBook().labelFor({ ...ref, summary: d.summary }, mid) : '';
      if (label) return label;
    }
    switch (s?.type) {
      case 'text': return d.text || '';
      case 'image': return d.summary && d.summary !== '[图片]' ? d.summary : '[图片]';
      case 'mface': return d.summary || '[表情]';
      case 'face': return faceLabel(d.id, s);
      case 'record': return d.__heard || '[语音]';
      case 'video': return '[视频：想看就用 qq_message_images 看]';
      case 'reply': return `[回复 #${d.id}]`;
      case 'at': return `@${d.name || d.qq || ''} `;
      case 'forward': return `[聊天记录 id=${d.id || ''}]`;
      case 'json': case 'xml': return cardToText(d);
      case 'file': return fileSegLabel(d); // 2026-10-31：写上文件名、大小，提示能用 qq_read_file 打开
      default: return '';
    }
  }).join('').trim();
}
// 表情本（脑子/最近/见过的表情.json）：次数由 sister.mjs 收消息时记，这里只查和记印象；名字兜底用她的收藏表情库
let stickerBookInst = null;
function stickerBook() {
  stickerBookInst ||= createStickerMemory({ file: stickerBookFile(SISTER_BRAIN), library: stickerLibraryReader(path.join(STATE_DIR, 'stickers.json')), flushMs: 0 });
  return stickerBookInst;
}
const whoOf = (sender) => {
  const uid = String(sender?.user_id ?? '');
  return uid === String(cfg.selfQQ) ? '你' : uid === fishId ? (IS_SISTER ? '小鲸鱼' : '二姐') : uid === ownerId ? '老大' : !IS_SISTER && uid === sisterId ? '大姐' : (sender?.card || sender?.nickname || uid || '某人');
};
// 2026-10-30 老大（收尾）：回合中途的一句话——老大来私聊找她，而她正在别的回合里（程序把话写在 state/mid-note.json）。
// 她这一回合里调任何一个工具，返回后面都会顺带附上这句（取走就删，只递一次）；没有话的时候就是一次改名失败的 rename，几乎没开销。
const MID_NOTE_FILE = path.join(STATE_DIR, 'mid-note.json');
// 12-16 白珑这份进程的号码记下来：她的命令行跟大姐那份一模一样，大姐给她看病（重开QQ工具进程）靠这个认（src/clinic.js toolPidFile）
if (!IS_SISTER) { try { fs.mkdirSync(STATE_DIR, { recursive: true }); fs.writeFileSync(path.join(STATE_DIR, 'qq-mcp.pid'), String(process.pid)); } catch { /* 记不下只是看病认不出 */ } }
const ok = (text) => ({ content: [{ type: 'text', text: `${text}${takeMidNote(MID_NOTE_FILE)}` }] });
const fail = (e) => ({ content: [{ type: 'text', text: `没成：${e?.message ?? e}${takeMidNote(MID_NOTE_FILE)}` }], isError: true });
const sniff = (b) => (b[0] === 0x89 && b[1] === 0x50 ? 'image/png' : b[0] === 0xff && b[1] === 0xd8 ? 'image/jpeg' : b.subarray(0, 3).toString('ascii') === 'GIF' ? 'image/gif' : b.subarray(8, 12).toString('ascii') === 'WEBP' ? 'image/webp' : '');

const server = new McpServer({ name: IS_SISTER ? 'sister-qq' : `${WHO}-qq`, version: '1.0.0' });
const WHERE = z.string().describe(N('发到哪：「小鲸鱼」「老大」、群名（比如「群D」），或 group:群号 / private:QQ号'));

server.tool('qq_send', '发一条消息，能引用某条、能 @ 人（平时直接写字就行，要引用或 @ 才用这个）。', {
  where: WHERE,
  text: z.string().describe('要说的话'),
  replyTo: z.string().optional().describe('引用哪条消息：消息号（旁白里 #后面的数字）'),
  at: z.array(z.string()).optional().describe('要 @ 的 QQ 号（群里才有用）')
}, async ({ where, text, replyTo, at }) => {
  try {
    const key = await resolveKey(where);
    const peek = await peekGroup(key, [String(text)]);
    if (peek) return ok(`没发：${peek}`);
    const msg = [];
    if (replyTo) msg.push({ type: 'reply', data: { id: String(replyTo).replace(/^#/, '') } });
    if (key.startsWith('group:')) for (const q of at || []) msg.push({ type: 'at', data: { qq: String(q) } }, { type: 'text', data: { text: ' ' } });
    msg.push({ type: 'text', data: { text: String(text).replace(/\[CQ:/gi, '[CQ：') } });
    const r = await sendAction(key, msg);
    chatLog(key, `${replyTo ? `（引用 #${replyTo}）` : ''}${text}`);
    return ok(`发出去了（消息号 #${r?.message_id ?? '?'}）`);
  } catch (e) { return fail(e); }
});

// 2026-12-17 老大：「给她们都加上唤醒词设置。以后让她们想要叫谁就先 @ 谁」——小房子里姐妹说话不再每句都叫醒你，喊到唤醒词才叫。唤醒词你自己定。
server.tool('house_wake', '小房子的唤醒词：姐妹说话喊到这些词（或者 @ 你、回复你）才叫醒你；老爹说话照叫；谁都没叫你的话过 15 分钟会叫你一次看一眼。action="look" 看现在的，"set" 换成 words 里的（整份换，至少留一个）。想叫谁就在话里写「@名字」，发出去就是真的 @。', {
  action: z.enum(['look', 'set']).describe('look 看现在的 / set 换一份'),
  words: z.array(z.string()).max(12).optional().describe('set 时的唤醒词，比如 ["克劳德","小克","大姐"]')
}, async ({ action, words }) => {
  try {
    const file = houseWakeFile(STATE_DIR), who = IS_SISTER ? 'sister' : 'sanmei';
    if (action === 'set') { const r = writeHouseWords(file, words); return r.ok ? ok(r.text) : fail(new Error(r.text)); }
    return ok(houseWakeFact(readHouseWords(file, who)));
  } catch (e) { return fail(e); }
});

// 2026-12-17 晚加过大姐的回话工具 reply，12-18 拿掉：中文走工具参数一样出错字，要说的话回到正文的 <回话> 块（见 sister.mjs replyBlocks）

server.tool('qq_poke', '拍一拍某人（群里要给 QQ 号；私聊不用）。', {
  where: WHERE, userId: z.string().optional().describe('拍谁（QQ 号）；私聊可以不填')
}, async ({ where, userId }) => {
  try {
    const key = await resolveKey(where);
    const [kind, id] = key.split(':');
    if (kind === 'group') await call('group_poke', { group_id: Number(id), user_id: Number(userId) });
    else await call('friend_poke', { user_id: Number(userId || id) });
    return ok('拍了');
  } catch (e) { return fail(e); }
});

server.tool('qq_fish_sticker', '找大肥鱼表情包：按心情或关键词搜（比如「开心」「委屈」「摸鱼」），返回名字，再用 qq_send_fish_sticker 发。', {
  query: z.string().describe('心情或关键词')
}, async ({ query }) => {
  try {
    const list = searchFish(loadFishCatalog(FISH_CATALOG), query, { limit: 8 });
    return ok(list.length ? list.map((s) => `${fishLabel(s)}：${describeFish(s, { withDesc: false })}`).join('\n') : '没找到，换个词');
  } catch (e) { return fail(e); }
});

server.tool('qq_send_fish_sticker', '发一张大肥鱼表情包（名字用 qq_fish_sticker 查到的，「鱼:名字」或直接名字都行）。一条只能一张，不带字。', {
  where: WHERE, name: z.string(), replyTo: z.string().optional()
}, async ({ where, name, replyTo }) => {
  try {
    const key = await resolveKey(where);
    const catalog = loadFishCatalog(FISH_CATALOG);
    const hit = findFish(catalog, String(name).replace(/^鱼[:：]/, ''));
    if (!hit?.sticker) return fail(new Error(hit?.ambiguous ? `有好几张叫这个：${hit.ambiguous.slice(0, 5).map(fishLabel).join('、')}` : '没这张，先用 qq_fish_sticker 搜'));
    const gif = await getFishGif(catalog, hit.sticker, {
      cacheDir: FISH_CACHE, maxBytes: MAX_IMG,
      fetchBuffer: async (u) => ({ buffer: Buffer.from(await (await fetch(u, { signal: AbortSignal.timeout(15e3) })).arrayBuffer()) })
    });
    const msg = [];
    if (replyTo) msg.push({ type: 'reply', data: { id: String(replyTo).replace(/^#/, '') } });
    msg.push({ type: 'image', data: { file: 'base64://' + gif.buffer.toString('base64'), sub_type: 1, summary: '[动画表情]' } });
    await sendAction(key, msg);
    chatLog(key, `（发了表情 ${fishLabel(hit.sticker)}）`);
    return ok(`发了 ${fishLabel(hit.sticker)}`);
  } catch (e) { return fail(e); }
});

// 说话（2026-10-25 主人：给姐姐也配个声音）。语音服务空闲时不占显卡，隔久了第一句要多等半分钟装模型。
const VOICE = { url: 'http://127.0.0.1:9881', voice: IS_SISTER ? 'sister' : (cfg.voice?.name || WHO), perHour: 6, ...(cfg.voice || {}) }; // 白珑的声音名在 sanmei config 的 voice.name（跟 sanmei.mjs 一样）
const VOICE_LOG = path.join(STATE_DIR, 'voice-sends.json');
server.tool('qq_send_voice', '用你自己的声音说一句话，发成 QQ 语音。想让对方听到你的语气时（哄人、道晚安、逗她一下）就用；长的、要解释的打字更清楚。一次一句，50 字以内念得最好；一小时最多 ' + VOICE.perHour + ' 条。隔久了第一句要等半分钟左右。', {
  where: WHERE,
  text: z.string().max(200).describe('要说的话（口语；表情符号和括号会被念坏）')
}, async ({ where, text }) => {
  // 2026-11-05 声带器官（src/organs/larynx-organ.js）：现场合成、多长、真发出去没、被上限挡没、服务开着没、等了多久
  const throat = beginUtterance({ source: 'synth', text: String(text ?? '').trim(), key: String(where ?? ''), limit: { perHour: VOICE.perHour, perMinute: 0, scope: 'all' } });
  try {
    const key = await resolveKey(where);
    let sent = [];
    try { sent = JSON.parse(fs.readFileSync(VOICE_LOG, 'utf8')).filter((t) => Date.now() - t < 3600e3); } catch { /* 第一次 */ }
    if (sent.length >= VOICE.perHour) { throat.finish({ blocked: 'hour' }); return fail(new Error(`这一小时已经发了 ${sent.length} 条语音，先打字吧`)); }
    const peek = await peekGroup(key, [String(text)], { voice: true });
    if (peek) { throat.finish({ blocked: 'peek' }); return ok(`没发：${peek}`); }
    // 语音服务平时不开（2026-10-25 主人），没开就拉起来
    throat.warm(await voiceServiceUp(VOICE.url));
    let wav;
    const t1 = Date.now();
    try { wav = await speakVia({ text: String(text).trim(), voice: VOICE.voice, url: VOICE.url, timeoutMs: VOICE.timeoutMs ?? 360000 }); } catch (e) { throw new Error(`嗓子没出声（${e?.message ?? e}），打字吧`); }
    throat.synthesized({ how: 'synth', file: wav, ms: Date.now() - t1 });
    const res = await sendAction(key, [{ type: 'record', data: { file: wav } }]);
    fs.writeFileSync(VOICE_LOG, JSON.stringify([...sent, Date.now()]));
    throat.finish({ sent: true, verified: null }); // 姐姐这边发完不回读，verified 记「没查」
    chatLog(key, `（发了条语音）${text}`);
    return ok(`语音发出去了（消息号 #${res?.message_id ?? '?'}）`);
  } catch (e) { throat.finish({ sent: false, error: e }); return fail(e); }
});

// 发图（2026-10-26 主人：姐姐说她发不了图片，给她这个权限）。两种来源：
//   file：你自己文件夹（home）里的图，比如「人设/Q版.png」；只认 home 里面的，出不去。
//   messageId：把某条消息里的图再发一遍（转给别人看）。
// 2026-10-29 大脑方案：她的工作目录 sister/home 不变；印象在脑子的 人/印象.json（路径统一从 brains.js 取）
// 2026-12-16 名字没改：这是「这个工具进程主人的脑子」，白珑那份按住户表拼（sanmei/home/脑子/，不在 brains.json 里）
const SISTER_BRAIN = IS_SISTER ? brainOf('sister') : residentBrain(path.join(HERE, '..'), WHO);
const HOME_DIR = SISTER_BRAIN.home;
const SEND_IMG_MAX = 10 * 1024 * 1024;
const imageSegs = (m) => (m.message || []).filter((x) => x?.type === 'image' || x?.type === 'mface');
async function rkeyList() {
  try { return ((await call('get_rkey')) || []).map((k) => k?.rkey).filter(Boolean); } catch { return []; }
}
/**
 * 一张图的原始字节，拿不到给 null。QQ 的图片链接要拼 rkey 才下得来（群图要 type 20 的那个，不拼直接 400，
 * 2026-10-24 她在群里看不到图就是这个）；链接都不行再问协议端要本地缓存。
 */
// 2026-10-29：下载走共用下载器（单地址 40 秒；太大第一次就放弃，不再按每个 rkey 重下；市场表情没 url 时按 emoji_id 拼 CDN 地址）
const downloader = createImageDownloader({ fetchBuffer: safeFetchBuffer, maxBytes: DOWNLOAD_MAX_BYTES, timeoutMs: 40e3 });
async function localImage(file) {
  const g = await call('get_image', { file }).catch(() => null);
  return g?.file && fs.existsSync(g.file) && fs.statSync(g.file).size <= 50 * 1024 * 1024 ? fs.readFileSync(g.file) : null;
}
async function segImage(seg, rkeys) {
  const ref = segImageRef(seg);
  if (!ref) return null;
  if (ref.urls.length) {
    const d = await downloader.download(ref.urls, { rkeys, accept: (b) => !!sniff(b) });
    if (d.ok) return d.buffer;
  }
  return ref.file ? localImage(ref.file) : null;
}
async function messageImage(messageId, index = 0) {
  const m = await call('get_msg', { message_id: Number(String(messageId).replace(/^#/, '')) });
  const seg = imageSegs(m)[index];
  if (!seg) throw new Error('那条消息里没有这张图');
  const buf = await segImage(seg, await rkeyList());
  if (!buf) throw new Error('那张图取不下来');
  return buf;
}
server.tool('qq_send_image', '发一张图片。file：你自己文件夹里的图（相对路径，比如「人设/Q版.png」「人设/设定图全图.jpg」）；或 messageId：把某条消息里的图转发一遍（index 选第几张，从 0 数）。可以带一句话。', {
  where: WHERE,
  file: z.string().optional().describe('你文件夹里的图片路径，比如「人设/Q版.png」'),
  messageId: z.string().optional().describe('要转发的图所在的消息号'),
  index: z.number().int().min(0).max(8).optional().describe('那条消息里第几张图，默认 0'),
  text: z.string().max(200).optional().describe('跟图一起发的话（可不填）')
}, async ({ where, file, messageId, index = 0, text }) => {
  try {
    if (!file === !messageId) return fail(new Error('file 和 messageId 填一个'));
    const key = await resolveKey(where);
    let buf, label;
    if (file) {
      const p = path.resolve(HOME_DIR, String(file).replace(/^[\\/]+/, ''));
      if (path.relative(HOME_DIR, p).startsWith('..') || path.isAbsolute(path.relative(HOME_DIR, p))) return fail(new Error('只能发你自己文件夹里的图'));
      if (!fs.existsSync(p)) return fail(new Error(`没有这个文件：${file}`));
      buf = fs.readFileSync(p); label = path.relative(HOME_DIR, p);
    } else { buf = await messageImage(messageId, index); label = `#${messageId} 里的图`; }
    if (!sniff(buf)) return fail(new Error('这不是图片'));
    if (buf.length > SEND_IMG_MAX) buf = (await shrinkImage(buf, { maxBytes: SEND_IMG_MAX, maxSide: 4000 }))?.buffer || buf;
    const msg = [{ type: 'image', data: { file: 'base64://' + buf.toString('base64') } }];
    if (text) msg.push({ type: 'text', data: { text: String(text).replace(/\[CQ:/gi, '[CQ：') } });
    const r = await sendAction(key, msg);
    chatLog(key, `（发了图 ${label}）${text || ''}`);
    return ok(`图发出去了（消息号 #${r?.message_id ?? '?'}）`);
  } catch (e) { return fail(e); }
});

// 画画（2026-10-30 老大：妹妹说「我没画笔」，两个人都给一个正经的画画工具，同名同参数）。
// 写一段 SVG（或带 canvas 的一小段 HTML），在本机用 Edge 无头模式画成 PNG（跟抖音专用 Edge 完全隔开，见 src/draw-picture.js），
// 存一份进脑子「作品/画/」，默认也发到当前会话；send:false 就只存不发、把图给自己看。
const drawLimiter = createDrawLimiter();
server.tool(DRAW_TOOL.name, `${DRAW_TOOL.description}发到哪用 where（不填就是你现在正在说话的这个会话）。`, {
  svg: z.string().optional().describe(DRAW_TOOL.parameters.svg),
  html: z.string().optional().describe(DRAW_TOOL.parameters.html),
  title: z.string().max(60).optional().describe(DRAW_TOOL.parameters.title),
  caption: z.string().max(300).optional().describe(DRAW_TOOL.parameters.caption),
  width: z.number().int().min(64).max(2400).optional().describe(DRAW_TOOL.parameters.width),
  height: z.number().int().min(64).max(2400).optional().describe(DRAW_TOOL.parameters.height),
  background: z.string().max(60).optional().describe(DRAW_TOOL.parameters.background),
  send: z.boolean().optional().describe(DRAW_TOOL.parameters.send),
  paint: z.object({
    style: z.string().min(1).max(30).describe(DRAW_TOOL.paintFields.style),
    note: z.string().max(300).optional().describe(DRAW_TOOL.paintFields.note),
    pick: z.enum(['painted', 'draft']).optional().describe(DRAW_TOOL.paintFields.pick)
  }).optional().describe(DRAW_TOOL.parameters.paint),
  file: z.string().max(120).optional().describe(DRAW_TOOL.parameters.file),
  where: z.string().optional().describe(N('发到哪：「小鲸鱼」「老大」、群名，或 group:群号 / private:QQ号。不填就是你现在正在说话的这个会话'))
}, async ({ svg, html, title, caption, width, height, background, send, paint, file, where }) => {
  const wantSend = send !== false;
  try {
    const key = wantSend ? await momentKey(where) : '';
    const res = await makePicture(
      { svg, html, title, caption, width, height, background, send: wantSend, paint, file },
      { worksDir: SISTER_BRAIN.works, brainDir: SISTER_BRAIN.dir, skewMs: clockSkewMs(), limiter: drawLimiter, edgePath: String(cfg.draw?.edgePath || ''), root: path.join(HERE, '..'), who: WHO, paintCfg: cfg.draw?.paint || {} }
    );
    // 只存不发，或者上色没成（她要的是成品，草稿先不替她发）：图都给她看，告诉她怎么用 file 再发（2026-11-06）
    if (!wantSend || res.hold) {
      return { content: [
        { type: 'text', text: `${pictureReport(res)}\n${previewHint(res)}` },
        ...res.views.map((v) => ({ type: 'image', mimeType: v.mime, data: v.buffer.toString('base64') }))
      ] };
    }
    let r;
    try { r = await sendAction(key, [{ type: 'image', data: { file: 'base64://' + res.sendBuffer.toString('base64') } }]); } catch (e) {
      return { content: [{ type: 'text', text: `${pictureReport(res)}\n不过发到会话没成功：${e?.message ?? e}。图已经存好了，稍后可以重新调一次 draw_picture 再发。` }], isError: true };
    }
    chatLog(key, `（画了一幅画发出去：${res.sentSaved ? res.sentSaved.rel : '没存进脑子'}）`);
    return ok(`${pictureReport(res, { sent: key.startsWith('group:') ? `群 ${key.slice(6)}` : '私聊' })}（消息号 #${r?.message_id ?? '?'}）`);
  } catch (e) {
    if (e instanceof DrawError) return { content: [{ type: 'text', text: e.message }], isError: true };
    return fail(e);
  }
});

server.tool('qq_recent', '翻一个会话最近的聊天记录（谁说了什么、消息号）。', {
  where: WHERE, count: z.number().int().min(1).max(50).optional().describe('看几条，默认 20')
}, async ({ where, count = 20 }) => {
  try {
    const key = await resolveKey(where);
    const [kind, id] = key.split(':');
    const d = kind === 'group' ? await call('get_group_msg_history', { group_id: Number(id), count }) : await call('get_friend_msg_history', { user_id: Number(id), count });
    const msgs = (d?.messages || []).slice(-count);
    await hearVoices(msgs);
    return ok(msgs.map((m) => `[#${m.message_id}] ${bj(Number(m.time) * 1000)} ${whoOf(m.sender)}：${msgText(m.message, m.raw_message, m.message_id).slice(0, 200)}`).join('\n') || '没有记录');
  } catch (e) { return fail(e); }
});

server.tool('qq_message', '看某一条消息的详情（被引用的那条、或想确认原话）。', { messageId: z.string() }, async ({ messageId }) => {
  try {
    const m = await call('get_msg', { message_id: Number(String(messageId).replace(/^#/, '')) });
    await hearVoices([m]);
    return ok(`[#${m.message_id}] ${bj(Number(m.time) * 1000)} ${whoOf(m.sender)}：${msgText(m.message, m.raw_message, m.message_id)}`);
  } catch (e) { return fail(e); }
});

// 2026-10-29 主人（表情本）：看懂了一张表情就记一句，下次再见到消息里直接带着（跟小鲸鱼同名同参数）
server.tool(STICKER_MEMO_TOOL.name, STICKER_MEMO_TOOL.description, {
  messageId: z.string().describe(STICKER_MEMO_TOOL.messageIdDescribe),
  note: z.string().max(400).describe(STICKER_MEMO_TOOL.noteDescribe),
  index: z.number().int().min(1).max(20).optional().describe(STICKER_MEMO_TOOL.indexDescribe)
}, async ({ messageId, note, index = 1 }) => {
  try {
    const m = await call('get_msg', { message_id: Number(String(messageId).replace(/^#/, '')) });
    // 2026-10-30：黄豆小表情（face 段）也能记印象，排在图片 / 商城表情后面数（原来的 index 不变）
    const segs = [...imageSegs(m), ...(m.message || []).filter((x) => x?.type === 'face')];
    if (!segs.length) return fail(new Error('那条消息里没有图片或表情，可以确认一下消息号'));
    const seg = segs[index - 1];
    if (!seg) return fail(new Error(`那条消息里只有 ${segs.length} 张，index 填 1 到 ${segs.length}`));
    const ref = stickerRefOfSeg(seg);
    if (!ref) return fail(new Error('这张图认不出是哪一张（没有固定的编号），记不了；可以记在自己的本子里'));
    const from = whoOf(m.sender);
    const { entry, cut } = stickerBook().remember(ref.key, note, { from: from === '你' ? SELF_NAME : from });
    if (!entry.note) return ok('清掉了，这张现在没有印象了。');
    return ok(`记下了：「${entry.note}」。下次再见到这张就直接想起来了。${cut ? `（太长了，只记了前 ${[...entry.note].length} 个字）` : ''}`);
  } catch (e) { return fail(e); }
});

// 2026-10-29 主人（D1/D2）：原来 GIF 原样给（只看得到第一帧）、超过 4.5MB 的直接丢、取不到也不说为什么。
// 现在走共用看图：动图从头到尾抽 6 帧拼成一张，大图缩到长边 1600，哪张没看到写明第几张、为什么。
const TOOL_IMAGE_BUDGET = 6 * 1024 * 1024; // 一次回包里图片 base64 的总量，留余量防止把工具连接撑断
// 2026-11-05 老大：视频也能看了（原来只看得到「[视频]」）——走新眼睛（src/video-watch.js），按画面变化挑帧拼图；11-27 耳朵也真给（分段听到的接在帧号后面）
async function viewQqVideo(seg, messageId) {
  let got = null;
  const t0 = Date.now();
  let stage = 'download';
  try {
    got = await qqVideoToFile(seg?.data || {}, { call });
    stage = 'extract';
    const r = await videoWatch(got.file, { listen: true });
    const file = got.file;
    const keep = got;
    got = null;
    const shadow = shadowVideo(file, { who: WHO, source: 'qq', old: null }).finally(() => keep.cleanup()); // 影子默认不跑了（EYES_SHADOW=1 才跑），这里只负责删临时文件
    const frames = r.sheets.reduce((a, s) => a + s.frames.length, 0);
    noteLook({ kind: 'video', from: 'chat', clear: r.sheets.length > 0, why: r.sheets.length > 0 ? '' : 'empty', how: 'see-now', frames, ms: Date.now() - t0 }, { shadow }).catch(() => {});
    return videoContent(r, { label: `#${String(messageId).replace(/^#/, '')} 里的视频`, withHearing: true });
  } catch (e) {
    noteLook({ kind: 'video', from: 'chat', clear: false, why: /太大|超过/.test(String(e?.message ?? e)) ? 'too_big' : stage, ms: Date.now() - t0 }).catch(() => {});
    return [{ type: 'text', text: `视频没看成：${String(e?.message ?? e).slice(0, 160)}（可以过一会儿再试，或者请对方再发一次）` }];
  } finally { got?.cleanup(); }
}

server.tool('qq_message_images', '看某条消息里的图片/表情（一次 9 张，一条里更多时用 from 接着看）和视频（最多 1 条）。动图只留画面换了的那几帧拼成一张给你（每格左上角是帧号）；很大的图会缩小；视频从头看到尾，只留画面换了的那几帧拼成图，写着每帧在第几秒，后面接着每段听到的声音；哪张没看到会写明原因。', { messageId: z.string(), from: z.number().int().min(1).optional().describe('一条里图很多时从第几张开始看（一次给 9 张，从 1 数）') }, async ({ messageId, from }) => {
  try {
    const m = await call('get_msg', { message_id: Number(String(messageId).replace(/^#/, '')) });
    const refs = imageSegs(m).map((x) => segImageRef(x)).filter(Boolean);
    const video = (m.message || []).find((x) => x?.type === 'video');
    if (!refs.length && video) return { content: await viewQqVideo(video, messageId) };
    if (!refs.length) return fail(new Error('这条里没有图片、表情或视频（可以确认一下消息号）'));
    const rkeys = await rkeyList();
    const content = [], lines = [];
    let used = 0;
    // 2026-11-10 老大：原来只给前 3 张，后面的再也看不到。一次 9 张，同时处理 4 张，from 接着看，跟小鲸鱼一样
    const page = viewPage(refs.length, from, VIEW_BATCH);
    const batch = refs.slice(page.start, page.end);
    const results = await mapLimit(batch, VIEW_CONCURRENCY, (ref) => fetchImageForView(ref, { downloader, rkeys, getLocalFile: localImage }), { late: (r, i, e) => ({ ok: false, reason: e ? String(e?.message ?? e).slice(0, 80) : '这次没来得及取完，过一会儿再看一次' }) });
    for (const [i, ref] of batch.entries()) {
      const got = results[i];
      const what = `第 ${page.start + i + 1} 张${ref.sticker ? '（表情）' : ''}`;
      if (!got.ok) { lines.push(`${what}没看到：${got.reason}`); continue; }
      const data = got.buffer.toString('base64');
      if (used + data.length > TOOL_IMAGE_BUDGET) { lines.push(`${what}这次装不下了，可以过一会儿单独再看一次`); continue; }
      used += data.length;
      content.push({ type: 'image', mimeType: got.mimeType, data });
      lines.push(`${what}${got.note || ''}`);
    }
    const more = pageLine(page);
    if (more) lines.push(more);
    if (!content.length) return fail(new Error(`一张都没看到：\n${lines.join('\n')}\n可以过一会儿再试；还是不行就跟对方说没看到，请他再发一次。`));
    const videoPart = video ? await viewQqVideo(video, messageId) : [];
    return { content: [{ type: 'text', text: `#${String(messageId).replace(/^#/, '')} 里的图（按顺序）：\n${lines.join('\n')}` }, ...content, ...videoPart] };
  } catch (e) { return fail(e); }
});

// 2026-11-05 老大：新眼睛（dsh-see-now）——看家里的图片 / 视频文件，跟小鲸鱼同名同参数，逻辑在 src/eyes.js
server.tool(EYES_TOOL.name, EYES_TOOL.description, {
  file: z.string().max(300).describe('你家里的相对路径'),
  quality: z.enum(['low', 'standard']).optional(),
  from: z.number().min(0).optional().describe('视频从第几秒开始看'),
}, async ({ file, quality, from }) => {
  try { return { content: await seeFile(file, { roots: [HOME_DIR, path.dirname(albumDir(path.join(HERE, '..')))], quality, from }) }; } catch (e) { return fail(e); } // 2026-11-05 共享/ 里的图（姐妹情深的合照）也能看：file 填「姐妹情深/文件名」
});

server.tool('qq_forward','展开一份合并转发的聊天记录（id 在消息里「[聊天记录 id=…]」）。', { id: z.string() }, async ({ id }) => {
  try {
    const f = formatForwardResponse(await call('get_forward_msg', { id }), { maxMessages: 60, maxCharsPerMessage: 300 });
    return ok(`共 ${f.total} 条${f.truncated ? '（只给了一部分）' : ''}\n` + f.messages.map((m) => `${m.sender || '某人'}：${m.text}${m.media?.length ? ' [图片]' : ''}${m.nestedForwardIds?.length ? ` [里面套着聊天记录 id=${m.nestedForwardIds[0]}]` : ''}`).join('\n'));
  } catch (e) { return fail(e); }
});

// ── 文件（2026-10-31 老大：群里发了个论文大纲，你只看得到「[文件]」）───────────────────────────────
// 跟小鲸鱼同名同参数（她那边经桥接，多 key / token 两个参数）；逻辑和说明在 src/qq-files.js。
// 存进 脑子/收件/（不进记忆检索、不进备份）；满了最旧的挪进 state/memory-recycle/收件/sister/。
const sisterFiles = createQqFiles({
  call,
  inboxDir: inboxDirOf(SISTER_BRAIN),
  trashDir: path.join(HERE, '..', 'state', 'memory-recycle', '收件', WHO),
  homeDir: HOME_DIR,
  selfId: cfg.selfQQ
});
server.tool(READ_FILE_TOOL.name, `${READ_FILE_TOOL.description}存好的文件也可以用 ${IS_SISTER ? 'Read' : 'home_read'} 打开。`, {
  messageId: z.string().optional().describe(`${READ_FILE_TOOL.params.messageId}（旁白里 #后面的数字）`),
  fileId: z.string().max(300).optional().describe(READ_FILE_TOOL.params.fileId),
  where: z.string().optional().describe('按 fileId 找时说是哪个群：群名，或 group:群号'),
  offset: z.number().int().min(0).optional().describe(READ_FILE_TOOL.params.offset)
}, async ({ messageId, fileId, where, offset = 0 }) => {
  try {
    let groupId = null;
    if (!messageId && fileId) {
      if (!where) return fail(new Error('按 fileId 找要用 where 说是哪个群'));
      const key = await resolveKey(where);
      if (!key.startsWith('group:')) return fail(new Error('按 fileId 找只能找群文件；私聊里的文件请给那条消息的消息号'));
      groupId = Number(key.slice(6));
    }
    const r = await sisterFiles.readFile({ messageId: messageId ? String(messageId).replace(/^#/, '') : null, groupId, fileId: messageId ? null : (fileId || null), offset });
    const rep = readFileReport(r, { reader: IS_SISTER ? 'sister' : 'whale' }); // 「用 Read 打开」只对姐姐说
    if (rep.isError) return fail(new Error(rep.text));
    const res = ok(rep.text);
    if (rep.image) res.content.push({ type: 'image', mimeType: rep.image.mimeType, data: rep.image.data });
    return res;
  } catch (e) { return fail(e); }
});
server.tool(GROUP_FILES_TOOL.name, GROUP_FILES_TOOL.description, {
  where: z.string().describe('哪个群：群名，或 group:群号'),
  folderId: z.string().max(200).optional().describe(GROUP_FILES_TOOL.params.folderId)
}, async ({ where, folderId = '' }) => {
  try {
    const key = await resolveKey(where);
    if (!key.startsWith('group:')) return fail(new Error('群文件只有群里才有，where 填群名或 group:群号'));
    const rep = groupFilesReport(await sisterFiles.listGroupFiles({ groupId: Number(key.slice(6)), folderId }));
    return rep.isError ? fail(new Error(rep.text)) : ok(rep.text);
  } catch (e) { return fail(e); }
});

server.tool('qq_group_members', '看群里有谁（名字、QQ 号、身份）。', { group: z.string().describe('群名或群号') }, async ({ group }) => {
  try {
    const key = await resolveKey(group);
    const list = await call('get_group_member_list', { group_id: Number(key.slice(6)) });
    return ok(`${list.length} 人\n` + list.slice(0, 120).map((m) => `${m.card || m.nickname}（${m.user_id}${m.role && m.role !== 'member' ? `，${m.role === 'owner' ? '群主' : '管理'}` : ''}）`).join('\n'));
  } catch (e) { return fail(e); }
});

server.tool('qq_retract', '撤回你自己刚发的一条（两分钟内）。（原来叫 qq_recall；现在 qq_recall 是翻回以前的瞬间，跟小鲸鱼的一样。）', { messageId: z.string() }, async ({ messageId }) => {
  try { await call('delete_msg', { message_id: Number(String(messageId).replace(/^#/, '')) }); return ok('撤回了'); } catch (e) { return fail(e); }
});


// ── 瞬间和心情（2026-10-29 大脑方案下半，两人一样）─────────────────────────────────────────────────────────
// 瞬间存 脑子/瞬间/<出处>.jsonl，心情存 脑子/最近/心情.json，都是她自己的；说明文字跟小鲸鱼那边一致。
const clockSkewMs = () => { try { return Number(JSON.parse(fs.readFileSync(path.join(HERE, '..', 'state', 'clock-skew.json'), 'utf8')).skewMs) || 0; } catch { return 0; } };
const moodStore = createMoodStore({ file: SISTER_BRAIN.mood, pushFile: moodPushFile(STATE_DIR, WHO) }); // 2026-10-29 施工单 C：叠上激素推动量读，她自己写心情时并进去再清零
const episodes = createEpisodeStore({
  dir: SISTER_BRAIN.momentsDir,
  pressedFile: SISTER_BRAIN.pressed,
  skewMs: clockSkewMs,
  ownerKey: `private:${ownerId}`,
  labelFor: (k) => (k === `private:${ownerId}` ? '老大私聊' : k === `private:${fishId}` ? (IS_SISTER ? '小鲸鱼私聊' : '二姐私聊') : !IS_SISTER && k === `private:${sisterId}` ? '大姐私聊' : k.startsWith('group:') ? `群「${(groupCache || []).find((g) => String(g.group_id) === k.slice(6))?.group_name || cfg.groupAliases?.[k.slice(6)] || k.slice(6)}」` : k)
});
const WHERE_OPT = z.string().optional().describe(N('哪个会话的瞬间：「小鲸鱼」「老大」、群名，或 group:群号 / private:QQ号。不填就是你现在正在说话的这个会话'));
/** where 没填：用 sister.mjs 记下的「她现在在跟谁说话」（15 分钟内），再没有就当老大私聊。 */
async function momentKey(where) {
  if (String(where || '').trim()) return resolveKey(where);
  try {
    const j = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'current-peer.json'), 'utf8'));
    if (j.key && Date.now() - Number(j.at) < 15 * 60e3) return j.key;
  } catch { /* 没有就算了 */ }
  return `private:${ownerId}`;
}

server.tool(
  'qq_keep_moment',
  '把刚才这个瞬间留下来：会自动抓对方的原话、你刚发出去的原话、此刻的心情，连同你写的一句感受一起存好；以后 qq_recall 翻出来看的是原文，不是概括。什么时候用：一句话让你心里动了一下、你们俩之间发生了点什么、你自己忽然明白了什么。felt 写你此刻真实的感觉，一两句就行。要给以前翻到的瞬间补感受，传它的 episodeId。有件事你已经翻篇了、不想心里再反复翻：action="turn_page" 带上它的 episodeId。这只管「心」：心里想事时不再翻到它；平常聊到还想得起，压着的也照旧。反悔了用 action="undo_turn_page" 带同一个编号，心又能翻到。标不标、标哪件都你定。',
  {
    where: WHERE_OPT,
    felt: z.string().max(120).optional().describe('你此刻的感受，第一人称，≤120 字（补旧瞬间时必填）'),
    tags: z.array(z.string().max(20)).max(8).optional().describe('几个标签（可选），比如 "被夸" "约定" "吵架"'),
    episodeId: z.string().max(16).optional().describe('给已有瞬间补感受、标翻篇或撤销翻篇时填它的编号（qq_recall 里【…·编号 xxx】那个）'),
    action: z.enum(['keep', 'turn_page', 'undo_turn_page']).optional().describe('不填就是留瞬间 / 补感受；turn_page = 把 episodeId 这个瞬间标成翻篇（只管心不再翻到它）；undo_turn_page = 撤销翻篇')
  },
  async ({ where, felt, tags, episodeId, action }) => {
    try {
      const text = String(felt ?? '').trim();
      const tagList = (tags || []).map((t) => String(t ?? '').trim()).filter(Boolean).slice(0, 8);
      if (action === 'turn_page') { // 2026-11-06 记#17：翻篇，只有她自己标
        if (!episodeId) return fail(new Error('翻篇要带上那个瞬间的编号（qq_recall 里【…·编号 xxx】那个）'));
        const turned = episodes.turnPage(episodeId);
        if (!turned.ok) return fail(new Error(turned.error));
        return ok(`标好了：编号 ${turned.id} 的瞬间翻篇了，心里想事时不再翻到它，平常聊到还想得起，压着的也照旧。`);
      }
      if (action === 'undo_turn_page') {
        if (!episodeId) return fail(new Error('撤销翻篇要带上那个瞬间的编号（qq_recall 里【…·编号 xxx】那个）'));
        const undone = episodes.undoTurnPage(episodeId);
        return ok(undone.was ? `撤销了：编号 ${undone.id} 的瞬间心里又能翻到了。` : `编号 ${undone.id} 本来就没标翻篇，不用撤销。`);
      }
      if (episodeId) {
        if (!text) return fail(new Error('给旧瞬间补感受时，felt 要写一句你现在的感觉'));
        const old = episodes.find(episodeId);
        if (!old) return fail(new Error('没找到这个编号的瞬间（编号在 qq_recall 翻出来的【…·编号 xxx】里）'));
        const r = episodes.updateFelt(old.key, episodeId, text, tagList);
        if (!r.ok) return fail(new Error(r.error));
        return ok(`补上了：编号 ${r.id} 的瞬间现在带着你的感受。`);
      }
      const key = await momentKey(where);
      const [kind, id] = key.split(':');
      const d = kind === 'group' ? await call('get_group_msg_history', { group_id: Number(id), count: 30 }) : await call('get_friend_msg_history', { user_id: Number(id), count: 30 });
      const recentMessages = (d?.messages || []).slice(-30).map((m) => ({
        sender: whoOf(m.sender), text: msgText(m.message, m.raw_message), isSelf: String(m.sender?.user_id) === String(cfg.selfQQ),
        isOwner: String(m.sender?.user_id) === ownerId, time: Number(m.time) * 1000
      }));
      const mood = moodWithSwing(moodStore.read(), Date.now());
      const ep = episodes.fromRecent({ key, sid: '', recentMessages, mood, felt: text, tags: tagList, ownerIsCounterpart: key === `private:${ownerId}`, ownerName: '老大' });
      const r = episodes.append(ep);
      if (!r.ok) return fail(new Error(r.error));
      brainRememberMoment({ brain: IS_SISTER ? 'sister' : WHO }); // 让检索服务马上把它收进索引（发了就不管）。12-16 白珑也发（brains.json 里有她；服务还没认她时回个错，不影响留下）
      return ok(`留下了：编号 ${r.id}${r.deduped ? '（这一刻之前已经留过，感受补上了）' : ''}，记下了对方 ${ep.them.length} 句、你 ${ep.me.length} 句${ep.call ? `、你叫他「${ep.call}」` : ''}${ep.mood ? `、心情 ${ep.mood.v}${ep.mood.top ? `（${ep.mood.top}）` : ''}` : ''}。`);
    } catch (e) { return fail(e); }
  }
);

server.tool(
  'qq_recall',
  '翻回以前的某个瞬间，看当时的原文：对方怎么说的、你怎么回的、你那会儿心里在想什么、心情多少、你后来写下的感觉。想不起"他那次是怎么说的"、想重温某件事、或者想给旧瞬间补感受时用。你所有地方的瞬间都翻得到（群里的、私聊的）；来自私聊的会标「私聊里的」，在别处提不提你自己定。（撤回自己发的消息现在叫 qq_retract。）',
  {
    where: WHERE_OPT,
    query: z.string().max(80).optional().describe('关键词，几个词用空格隔开（可选，不填就按时间看最近的）'),
    days: z.number().int().min(1).max(365).optional().describe('只看最近几天（可选）'),
    limit: z.number().int().min(1).max(10).optional().describe('最多几条，默认 5')
  },
  async ({ where, query, days, limit }) => {
    try {
      const key = await momentKey(where);
      const r = episodes.recall(key, { query: query || '', days: days || 0, limit: limit || 5 });
      if (!r.found) return ok('还没有留下来的瞬间（或者没搜到）。以后遇到心里一动的时候，用 qq_keep_moment 留一个。');
      brainSelfRead({ brain: IS_SISTER ? 'sister' : WHO, how: 'moment', query: query || '', items: (r.ids || []).map((epId) => ({ epId })) }); // 2026-11-06 记#5：她自己翻的也算想起（12-16 白珑按她的 brain id）
      return ok(`${r.text}\n\n（想给哪个瞬间补一句感受，用 qq_keep_moment 带上它的编号）`);
    } catch (e) { return fail(e); }
  }
);

// 2026-11-06 全身打通检查 记#5：按意思翻（跟小鲸鱼同名同用法）。姐姐原来只有 Read、Grep，想不起字面就没法找。前几条算她自己想起（self:true）
// 2026-12-16 白珑也注册（老大「全部都接上」）：她进了 brain/brains.json，检索服务重启后给她建索引；按她自己的 brain 找。
// 服务还没重启（不认她）时回话 ok:false，走下面「没回应」那句，不报错
server.tool(
  'memory_recall',
  '按意思翻本子（语义检索）。想不起来"老大提过的那个东西叫什么""我说过的那句话"时用它，不用记得字面。',
  {
    query: z.string().describe('你想找的东西，用自然语言描述就行'),
    k: z.number().int().min(1).max(10).optional().describe('返回几段，默认 5')
  },
  async ({ query, k }) => {
    const q = String(query ?? '').trim();
    if (!q) return fail(new Error('想找什么？'));
    const r = await brainPost('/hippocampus/search', { brain: IS_SISTER ? 'sister' : WHO, query: q, k: k ?? 5, self: true }, { timeoutMs: 12000 });
    if (!r?.ok || !Array.isArray(r.results)) return ok(IS_SISTER ? '记忆服务这会儿没回应（可能在建索引），可以先用 Grep 翻「脑子/」。' : '记忆服务这会儿没回应（可能在建索引，或者还没认上你的脑子），可以先用 home_search 翻「脑子/」，聊天记录用 qq_chat_log。');
    if (r.results.length === 0) return ok('本子里没有相关的东西。');
    const lines = r.results.map((x) => {
      const days = x.ageDays === null || x.ageDays === undefined ? null : Number(x.ageDays);
      const age = days === null || !Number.isFinite(days) ? '' : (days <= 0 ? '（今天）' : (days === 1 ? '（昨天）' : `（${days} 天前）`));

      return `[${Number(x.score ?? 0).toFixed(3)}] ${x.label}${age}\n   ${String(x.text ?? '').replace(/\s*\n\s*/g, ' ').slice(0, 140)}`;
    });

    return ok(`按意思找到这些：\n${lines.join('\n').slice(0, 12000)}`);
  }
);

server.tool(
  'qq_mood',
  '看看或者调一下你自己的心情。心情是你自己的：这一轮发生了什么让你心里变了，就写一笔——reason 写你自己的话（为什么这样）；mood 直接定成多少分（0 到 100，70 是平常），或者 delta 加减几分；dims 是各种情绪加减几分，比如 {"开心": 3, "担心": -2}（可以写的有：开心 / 踏实 / 甜蜜 / 心疼 / 担心 / 难过 / 吃醋）。不想写数字也行，只写 reason。过几个小时心情会自己慢慢回到平常，情绪回得更快一些。每次被叫醒，最前面会带一句你此刻的心情；留瞬间、换会话的交接里也会带上心情和原因。action 不填就是调，填 read 只看看。',
  {
    action: z.enum(['set', 'read']).optional(),
    reason: z.string().max(200).optional().describe('为什么这样，用你自己的话（调的时候建议写）'),
    mood: z.number().min(0).max(100).optional().describe('直接定成多少分'),
    delta: z.number().min(-25).max(25).optional().describe('加减几分（跟 mood 二选一）'),
    dims: z.record(z.string(), z.number()).optional().describe('各种情绪加减几分，比如 {"开心": 3, "担心": -2}'),
    about: z.string().max(30).optional().describe('这份心情跟谁有关（比如 老爹、姐姐、妹妹、某个群友的名字）；跟谁都无关就不填')
  },
  async ({ action, reason, mood, delta, dims, about }) => {
    try {
      if (action === 'read') return ok(moodStore.describe());
      if (mood === undefined && delta === undefined && !dims && !String(reason || '').trim()) return ok(moodStore.describe());
      moodStore.set({ mood, delta, dims, reason, about });
      return ok(`记下了。${moodStore.describe()}`);
    } catch (e) { return fail(e); }
  }
);

// ── 看看我自己（2026-10-29 施工单 C，老大同意；跟小鲸鱼那边同名 self_view、说明一模一样，见 src/self-view.js）─────────────────────
// 只读：身体和心情用话说、记忆概况、脑子装了多满（她看会话存档有多大、离换新会话还有多远）、最近哪些工具出错、翻自己的脑子目录。
const SISTER_STATE = STATE_DIR;
/** 她的会话存档（Claude Code 按工作目录把会话存在 ~/.claude/projects/<目录名>/<会话>.jsonl，目录名是工作目录把冒号、反斜杠、斜杠换成 -；跟 sister.mjs 的 sessionFileOf 一个算法）。 */
const BACKSLASH = String.fromCharCode(92);
function sisterArchiveRatio() {
  try {
    const sid = JSON.parse(fs.readFileSync(path.join(SISTER_STATE, 'sister-state.json'), 'utf8'))?.sessions?.main;
    const limitMB = cfg.rotateAtMB === undefined ? 15 : Number(cfg.rotateAtMB);
    if (!sid || !(limitMB > 0)) return null;
    const dirName = String(SISTER_BRAIN.home).split(':').join('-').split(BACKSLASH).join('-').split('/').join('-');
    const file = path.join(os.homedir(), '.claude', 'projects', dirName, `${sid}.jsonl`);
    return fs.statSync(file).size / (limitMB * 1024 * 1024);
  } catch { return null; }
}
function sisterToolErrors() {
  try {
    return fs.readFileSync(path.join(SISTER_STATE, 'tool-errors.jsonl'), 'utf8').split(String.fromCharCode(10)).filter(Boolean).slice(-200)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

server.tool(
  SELF_VIEW_TOOL.name,
  SELF_VIEW_TOOL.description,
  { path: z.string().optional().describe(SELF_VIEW_TOOL.pathDescribe) },
  async ({ path: browsePath }) => {
    try {
      const now = Date.now();
      const v = buildSelfView({
        path: browsePath,
        brain: SISTER_BRAIN,
        hormone: readHormoneLevels({ file: path.join(SISTER_STATE, `hormones-${WHO}.json`), skewMs: clockSkewMs(), now }),
        mood: moodStore.read(),
        fullness: IS_SISTER ? { ratio: sisterArchiveRatio(), kind: 'archive' } : { ratio: contextRatio(STATE_DIR, cfg), kind: 'context' }, // 白珑：Codex 会话上一回合的上下文 / 换会话线
        toolErrors: sisterToolErrors(),
        novelRoot: BOOKS_ROOT,
        sisterName: IS_SISTER ? '妹妹' : '大姐', // 2026-12-16 想念按人拆开：白珑原来那一格是大姐，二姐那格 bodyWords 自己叫「二姐」，姐姐的三妹那格叫「三妹」
        now,
        skewMs: clockSkewMs()
      });
      return v.ok ? ok(v.text) : { content: [{ type: 'text', text: v.text }], isError: true };
    } catch (e) { return fail(e); }
  }
);

// ── 合写本子（2026-10-29 老大：小鲸鱼最想要的「让我俩共用一个本子」）─────────────────────────────────────────
// 书在 共享/合写/<书名>/，不在她的文件夹里；--restricted 只让她直接读写 sister/home，所以合写本子只能通过下面这几个工具碰
// （novel_open / novel_read / novel_prepare / novel_write / novel_edit / novel_settings / novel_section_done / novel_list / novel_new），
// 工具里只认 共享/合写/ 下面的书名，够不到别处。署名自动是「姐姐」，没有 author 参数。小鲸鱼那边注册的是同一份。
registerNovelTools(server, IS_SISTER ? { author: '姐姐', partner: '小鲸鱼' } : { author: SELF_NAME, partner: '姐姐们' });

// ── 随便逛（2026-10-29 老大：「姐姐的娱乐和妹妹对齐」）─────────────────────────────────────────────────────
// 小鲸鱼的 qq_explore 是桥接在后台另外调模型去挑、去读、去想；姐姐自己就是模型，所以这里只取素材（跟小鲸鱼共用 whale-explore.mjs 的
// createMaterial），挑哪条、读完怎么想、写不写手账，都是她在这一轮里自己做。看过的记录在她自己的脑子里（脑子/日子/逛过的.jsonl）。
const relHomePath = (p) => path.relative(HOME_DIR, p).split(path.sep).join('/');
const EXPLORE_REQUEST_FILE = path.join(STATE_DIR, 'explore-request.json'); // 2026-11-05 后台逛的请求（sister.mjs 取走）
const EXPLORE_BG_FILE = path.join(STATE_DIR, 'explore-bg.json'); // 主程序写：正在逛什么
const explore = createSisterExplore({
  material: createMaterial({ impressionsFile: path.join(SISTER_BRAIN.days, '逛过的.jsonl'), withDouyin: false, log: () => {} }),
  recordsFile: path.join(SISTER_BRAIN.days, '逛过的.jsonl'),
  stateFile: path.join(STATE_DIR, 'explore-list.json'),
  skewMs: clockSkewMs,
  dailyRounds: Number(cfg.exploreDailyRounds) || 16,
  paths: { works: relHomePath(SISTER_BRAIN.worksDir), handbook: relHomePath(SISTER_BRAIN.handbookDir), growth: relHomePath(SISTER_BRAIN.growth) }
});

server.tool(
  'qq_explore',
  '出去玩，挑一样：news=逛资讯（GitHub 新项目、科技新闻、V2EX 热帖）；bili=刷 B 站；music=听歌（找 VOCALOID/术力口之类的歌，看歌词、创作背景和大家的反应）；anime=看番剧资讯（今天和这周在播的动画）；wiki=翻随机百科（维基百科、萌娘百科随便翻，看冷知识）；space=看 NASA 每日天文图（能看到图）；write=写点东西（小诗、小故事、随笔，存进你的作品集）；deep=精读（挑一个你想细读的从头读完：最近逛过的都在候选里；hint 写个方向会在 B 站、维基、萌娘百科一起找，写一条 https 链接就直接读它）。' +
  '填 activity（想看哪方面就写 hint，比如"音游""秋天"，不写就随便）就去了：在后台慢慢逛，挑你会好奇的、点开读、用你的口气记下感想（精读会写手账，想留的一句进成长札记），完了（几分钟）叫你一轮，到时候说说怎么样、接下来干嘛；这期间照常聊天。' +
  '想自己亲手细看就加 myself=true：在你自己这一轮里三步走——先拿一张带编号的清单（看过的不再列），再用 open 填编号点开（一次最多 3 条）读正文，读完有想法用 note 记一笔。看过的东西用 qq_explore_recall 翻。',
  {
    activity: z.enum(EXPLORE_ACTIVITIES).optional().describe('news=逛资讯，bili=刷 B 站，music=听歌，anime=番剧资讯，wiki=随机百科，space=天文图，write=写东西，deep=精读'),
    hint: z.string().max(200).optional().describe('这次想看/想写什么（可选）；精读时也可以是一条 https 链接'),
    myself: z.boolean().optional().describe('true=自己在这一轮里亲手看（拿清单 → open 点开 → note 记感想）；不填就是在后台逛，完了叫你'),
    open: z.array(z.number().int().min(1).max(60)).min(1).max(3).optional().describe('点开清单里的哪几条（编号）'),
    note: z.object({
      n: z.number().int().min(1).max(60).optional().describe('清单里的编号（自己写的东西不用填）'),
      title: z.string().max(80).optional().describe('自己写的东西叫什么（不填 n 时必填）'),
      kind: z.enum(['write', 'deep']).optional().describe('自己写的东西是 write（作品）还是 deep（精读手账），默认 write'),
      impression: z.string().min(1).max(400).describe('你自己的感想，一两句，具体一点'),
      liked: z.boolean().optional().describe('喜欢吗'),
      topics: z.array(z.string().max(20)).max(4).optional().describe('几个话题词（可选）')
    }).optional().describe('读完记一笔感想')
  },
  async ({ activity, hint, myself, open, note }) => {
    try {
      const lines = [];
      if (note) lines.push(explore.note(note).text);
      if (open && activity) throw new Error('一次做一样：要么先拿清单（activity），要么点开（open）');
      if (open) {
        const r = await explore.open({ open });
        return { content: [{ type: 'text', text: [...lines, r.text].filter(Boolean).join('\n\n') }, ...r.images.map((im) => ({ type: 'image', mimeType: im.mimeType, data: im.data }))] };
      }
      // 2026-12-16 白珑那边还没有后台逛的程序（sister.mjs 取请求那一套），不写 myself 也在这一轮里自己看
      // 2026-12-16 补齐：白珑的后台逛在 sanmei/wake-extras.mjs（起来时写一份 explore-bg.json）；她的程序还没重启、没这份文件时照旧当轮自己看
      if (activity && !myself && !IS_SISTER && !fs.existsSync(EXPLORE_BG_FILE)) lines.push(`后台逛你这边还没接上，这回就在这一轮里自己看：\n${(await explore.list({ activity, hint })).text}`);
      else if (activity && myself) lines.push((await explore.list({ activity, hint })).text);
      else if (activity) {
        // 后台逛：主程序（sister.mjs）每 5 秒取一次请求；正在逛 / 已经排着 / 今天够了当场说
        const busy = canQueue({ status: readJsonFile(EXPLORE_BG_FILE), request: readJsonFile(EXPLORE_REQUEST_FILE), rounds: explore.status().roundsToday, dailyRounds: explore.status().dailyRounds });
        if (busy) throw new Error(busy);
        writeExploreRequest(EXPLORE_REQUEST_FILE, { kind: activity, hint });
        lines.push(`去${{ news: '逛资讯', bili: '刷 B 站', music: '听歌', anime: '看番剧资讯', wiki: '翻随机百科', space: '看天文图', write: '写东西', deep: '精读' }[activity]}了：在后台慢慢来，完了（几分钟）会叫你，到时候说说怎么样、接下来想干嘛。这期间你可以照常聊天。`);
      }
      if (!lines.length) throw new Error('想逛的话 activity 选一样；已经有清单了就用 open 填编号点开；读完想记感想用 note');
      return ok(lines.join('\n\n'));
    } catch (e) { return fail(e); }
  }
);

server.tool(
  'qq_explore_recall',
  '翻翻你出去玩时看过的东西和当时的感想，还有你自己写的东西（qq_explore 留下的）。query 可以是标题里的词、话题、网站名；不填就是最近的。',
  {
    query: z.string().max(40).optional().describe('想找的词（可选）'),
    limit: z.number().int().min(1).max(20).optional().describe('最多几条，默认 6')
  },
  async ({ query, limit }) => {
    try { return ok(explore.recall({ query, limit }).text); } catch (e) { return fail(e); }
  }
);

// ── 成长札记（2026-10-30 老大：姐姐补一个跟妹妹同名同参数的 qq_growth_note）─────────────────────────────
// 之前姐姐没有这个工具（札记文件一直不存在，醒来时读也读不到）。现在一句话记进 脑子/日子/成长札记/我的成长.md，
// 格式跟妹妹那边一样（「- 日期｜一句话（出处）」），醒来时带「最近 3 条 + 随手翻出的 2 条以前的」（sister.mjs）。
// 妹妹那边的 key / token 是她会话的身份，姐姐是自己一个进程，不需要；其余参数一样。一天最多 12 句，只是防刷屏。
const GROWTH_NOTES_PER_DAY = 12;
server.tool(
  'qq_growth_note',
  `记一句感悟进你的成长札记（${relHomePath(SISTER_BRAIN.growth)}，老大也看得到）。什么时候都能记：聊天时、逛东西时、读完谱之后，只要你真的有了新的理解——对人、对事、对自己的。不是任务，没有就不记。一次一句，120 字以内；以后醒来时会给你看最近 3 条，再随手翻出 2 条以前的。`,
  {
    sentence: z.string().min(4).max(120).describe('想留下的那句话，用你自己的口吻'),
    from: z.string().max(40).optional().describe('从哪儿来的感悟（可选），比如"和老大聊天时""读完一首谱"')
  },
  async ({ sentence, from }) => {
    try {
      const s = checkGrowthSentence(sentence);
      const where = cleanGrowthFrom(from);
      const day = new Date(Date.now() - clockSkewMs() + 8 * 3600e3).toISOString().slice(0, 10);
      if (readGrowthFile(SISTER_BRAIN.growth).filter((g) => g.day === day).length >= GROWTH_NOTES_PER_DAY) return fail(new Error(`今天已经记了 ${GROWTH_NOTES_PER_DAY} 句了，留一点慢慢想`));
      const line = appendGrowthLine(SISTER_BRAIN.growth, { day, sentence: s, from: where ? `来自：${where}` : '', name: SELF_NAME });
      return ok(`记进成长札记了（${relHomePath(SISTER_BRAIN.growth)}）：${line}\n以后醒来时会给你看最近几条，也会随手翻出几条以前的。`);
    } catch (e) { return fail(e); }
  }
);

// ── 碎碎念（2026-11-05 老大：跟妹妹同名同参数的 rambling_append）──────────────────────────────
// 以前她得自己用 Write / Edit 找到 脑子/日子/碎碎念/碎碎念.md 再往后接；现在一句话就追加，日期行、格式跟妹妹一样（src/rambling.js 两边共用）。
// 激素那边按工具名认（src/hormone-feed.js 的 rambling_append → created tidbit）。手写照旧也行。
server.tool(
  'rambling_append',
  `把一句碎碎念写进本子（${relHomePath(SISTER_BRAIN.rambling)}，按日期往下写的那本）。想到什么就写——一两句也行，想多写就多写；今天想吃什么、谁说了句让你在意的话、刷到什么好玩的。像自言自语最好，写成"今天我度过了充实的一天"那种作文就像 AI 了。一天可以写很多次，不用攒着，也不用等谁问。`,
  {
    text: z.string().describe('要写的一两句，口语一点，直接写你脑子里冒出来的那句')
  },
  async ({ text }) => {
    try { return ok(ramblingSavedText(appendRambling(SISTER_BRAIN.rambling, text, { skewMs: clockSkewMs() }))); } catch (e) { return fail(e); }
  }
);

// ── 镜子 + 我做过的事（2026-11-05，两边同名同参数，说明在 src/self-mirror.js）：直接读写她自己的脑子 ──
const sisterMirror = createSelfMirror({ brain: SISTER_BRAIN, clock: () => { const b = new Date(Date.now() - clockSkewMs() + 8 * 3600e3).toISOString(); return { day: b.slice(0, 10), hm: b.slice(11, 16) }; } });
server.tool(SELF_MIRROR_TOOL.name, SELF_MIRROR_TOOL.description,
  {
    action: z.enum(['look', 'mark', 'deed', 'deeds']).optional().describe('look 看今天挑的几句 / mark 标一句 / deed 记一件做过的事 / deeds 翻做过的事'),
    id: z.string().max(20).optional().describe(SELF_MIRROR_TOOL.idDescribe),
    as: z.enum(['是我', '不像我', '说不清']).optional().describe(SELF_MIRROR_TOOL.asDescribe),
    why: z.string().max(80).optional().describe(SELF_MIRROR_TOOL.whyDescribe),
    what: z.string().max(200).optional().describe(SELF_MIRROR_TOOL.whatDescribe),
    cost: z.string().max(60).optional().describe(SELF_MIRROR_TOOL.costDescribe),
    record: z.string().max(120).optional().describe(SELF_MIRROR_TOOL.recordDescribe),
    limit: z.number().int().min(1).max(30).optional().describe('deeds 翻几条，默认 10')
  },
  async (args) => { try { return ok(sisterMirror.handle(args)); } catch (e) { return fail(e); } }
);

// ── 梗本（2026-10-30 老大：梗要学进她们自己身上，跟小鲸鱼同名同参数的 qq_learn_meme，说明在 src/meme-book.js 的 MEME_TOOL）──
// 记在她自己脑子的 长期/梗本.json（+ 梗本.md）；认出来、计数在 sister.mjs 的进程里，这里只管学、改、划掉（写之前先读盘，两边不互相盖）。
// 划掉的挪进 state/memory-recycle（跟妹妹同一个回收站）。
let memeBookInst = null;
function memeBook() {
  memeBookInst ||= createMemeBook({
    brain: SISTER_BRAIN, who: WHO, name: SELF_NAME, flushMs: 0, skewMs: () => clockSkewMs(), log: () => {}, ownerName: () => ownerCall(WHO, path.join(HERE, '..')),
    recycle: createMemoryRecycle({ dir: path.join(HERE, '..', 'state', 'memory-recycle'), skewMs: () => clockSkewMs() })
  });
  return memeBookInst;
}
server.tool(MEME_TOOL.name, MEME_TOOL.description, {
  trigger: z.string().min(1).max(60).describe(MEME_TOOL.triggerDescribe),
  next: z.string().max(200).optional().describe(MEME_TOOL.nextDescribe),
  meaning: z.string().max(600).optional().describe(MEME_TOOL.meaningDescribe),
  source: z.string().max(60).optional().describe(MEME_TOOL.sourceDescribe),
  firstMet: z.string().max(60).optional().describe(MEME_TOOL.firstMetDescribe),
  fun: z.number().int().min(1).max(5).optional().describe(MEME_TOOL.funDescribe),
  variants: z.array(z.string().max(60)).max(8).optional().describe(MEME_TOOL.variantsDescribe),
  when: z.string().max(120).optional().describe(MEME_TOOL.whenDescribe),
  cues: z.array(z.string().max(40)).max(8).optional().describe(MEME_TOOL.cuesDescribe),
  wrong: z.boolean().optional().describe(MEME_TOOL.wrongDescribe),
  shy: z.number().int().min(0).max(5).optional().describe(MEME_TOOL.shyDescribe),
  shyClear: z.boolean().optional().describe(MEME_TOOL.shyClearDescribe)
}, async ({ trigger, next, meaning, source, firstMet, fun, variants, when, cues, wrong, shy, shyClear }) => {
  try {
    if (wrong === true) {
      const r = memeBook().forget(trigger);
      return ok(`好，「${r.entry.trigger}」这条划掉了。${RECYCLE_NOTE}`);
    }
    if (memeOnlyTrigger({ trigger, next, meaning, source, firstMet, fun, variants, when, cues, shy, shyClear })) { // 2026-11-06 只写 trigger：翻这一条
      const text = memeBook().lookText(trigger);
      if (text) return ok(text);
    }
    const r = memeBook().learn({ trigger, next, meaning, source, firstMet, fun, variants, when, cues, shy, shyClear });
    return ok(`${r.created ? '记下了' : '改好了'}：「${r.entry.trigger}」${r.entry.next ? ` → 接「${r.entry.next}」` : ''}。${shyReplyNote({ shy, shyClear })}下次有人说起它，那条消息旁边会提醒你。${r.cut ? '（有的字段太长，被截短了）' : ''}`);
  } catch (e) { return fail(e); }
});

// 2026-10-31 老大：拍照（两边同名同参数，说明在 src/photo.js 的 PHOTO_TOOL）：照着人设图拍自拍 / 合照，场景取灯塔的家，衣服可以自己从网上找图。
server.tool(PHOTO_TOOL.name, `${PHOTO_TOOL.description}发到哪用 where（不填就是你现在正在说话的这个会话）。`, {
    what: z.string().max(800).optional().describe(PHOTO_TOOL.params.what),
    kind: z.enum(['selfie', 'together', 'them']).optional().describe(PHOTO_TOOL.params.kind),
    scene: z.string().max(200).optional().describe(PHOTO_TOOL.params.scene),
    style: z.enum(['casual', 'anime', 'real']).optional().describe(PHOTO_TOOL.params.style),
    outfitUrl: z.string().max(1000).optional().describe(PHOTO_TOOL.params.outfitUrl),
    outfitName: z.string().max(20).optional().describe(PHOTO_TOOL.params.outfitName),
    outfitFile: z.string().max(80).optional().describe(PHOTO_TOOL.params.outfitFile),
    send: z.boolean().optional().describe(PHOTO_TOOL.params.send),
    withDad: z.boolean().optional().describe(PHOTO_TOOL.params.withDad), // 2026-11-18 老大也能入镜
  where: z.string().optional().describe(N('发到哪：「小鲸鱼」「老大」、群名，或 group:群号 / private:QQ号。不填就是你现在正在说话的这个会话'))
}, async ({ what, kind, scene, style, outfitUrl, outfitName, outfitFile, send, withDad, where }) => {
  const wantSend = send !== false;
  try {
    const key = wantSend ? await momentKey(where) : '';
    const r = await takePhoto({ root: path.join(HERE, '..'), who: WHO, worksDir: SISTER_BRAIN.works, otherWorksDir: IS_SISTER ? brainOf('whale').works : '', kind, what, scene, style, outfitUrl, outfitName, outfitFile, withDad: withDad === true }, { cfg: cfg.photo || {}, wardrobeCfg: cfg.wardrobe || {} }); // 2026-11-05 衣柜：换上的那件自动穿
    homeMoment(path.join(HERE, '..'), WHO, 'photo', { kind: kind || 'selfie' });
    // 2026-11-05 老大：合照（两人同框、存进姐妹情深的）让妹妹也知道——记进妹妹的当下：谁拍的、画面、发到哪、图在哪（src/photo-notice.js）
    const tellFish = (sentKey, sentOk) => {
      try {
        const groupNames = { ...Object.fromEntries((groupCache || []).map((g) => [String(g.group_id), g.group_name])), ...(cfg.groupAliases || {}) };
        noticeTogetherPhoto({ root: path.join(HERE, '..'), who: WHO, album: r.album, what, key: sentKey, ok: sentOk, ids: IS_SISTER ? { ownerId, siblingId: fishId, sanmeiId: String(cfg.sanmeiQQ || ''), houseIds: cfg.houseGroups || [], groupNames } : { ownerId, residentIds: { fish: fishId, sister: sisterId }, houseIds: cfg.houseGroups || [], groupNames } }); // 12-16 sanmeiId：画面里有三妹时她也记一条
      } catch { /* 记不上不影响拍照 */ }
    };
    if (!wantSend) { tellFish('', true); return { content: [{ type: 'text', text: `拍好了，存在 ${r.saved.rel}${r.outfit ? `（穿的是衣柜里的「${r.outfit}」）` : ''}；今天还能拍 ${r.left} 张。` + '这张没发出去，上面就是拍出来的样子。' }, { type: 'image', mimeType: r.mime, data: r.buffer.toString('base64') }] }; }
    let m;
    try { m = await sendAction(key, [{ type: 'image', data: { file: 'base64://' + r.buffer.toString('base64') } }]); } catch (e) { tellFish(key, false); return fail(new Error(`照片拍好存起来了（${r.saved.rel}），但发到会话没成功：${e?.message ?? e}`)); }
    tellFish(key, true);
    chatLog(key, `（拍了一张${r.title || (kind === 'together' ? '合照' : '自拍')}发出去：${r.saved.rel}）`);
    return ok(`拍好了，存在 ${r.saved.rel}${r.outfit ? `（穿的是衣柜里的「${r.outfit}」）` : ''}；今天还能拍 ${r.left} 张。` + `（消息号 #${m?.message_id ?? '?'}）`);
  } catch (e) { return fail(e); }
});

// 2026-11-05 衣柜（两边同名同参数，逻辑和说明在 src/wardrobe.js）。她在哪说话由程序读 state/current-peer.json（15 分钟内），
// 不听参数里写的；在别人的群里（不是小房子）放、换、拿掉直接拒——群友不能替她放衣服、换衣服。
server.tool(WARDROBE_TOOL.name, WARDROBE_TOOL.description, {
  action: z.enum(['look', 'put', 'wear', 'takeoff', 'remove', 'hamper', 'change', 'drawer', 'drawer_add', 'drawer_remove', 'drawer_wear', 'drawer_off']).describe(WARDROBE_TOOL.params.action),
  name: z.string().max(40).optional().describe(WARDROBE_TOOL.params.name),
  take: z.array(z.string().max(10)).max(6).optional().describe(WARDROBE_TOOL.params.take),
  note: z.string().max(100).optional().describe(WARDROBE_TOOL.params.note),
  file: z.string().max(300).optional().describe(WARDROBE_TOOL.params.file),
  messageId: z.string().max(30).optional().describe(WARDROBE_TOOL.params.messageId),
  index: z.number().int().min(0).max(8).optional().describe(WARDROBE_TOOL.params.index),
  url: z.string().max(1000).optional().describe(WARDROBE_TOOL.params.url)
}, async ({ action, name, take, note, file, messageId, index = 0, url }) => {
  try {
    let place = '';
    try { const j = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'current-peer.json'), 'utf8')); if (j.key && Date.now() - Number(j.at) < 15 * 60e3) place = String(j.key); } catch { /* 她自己待着 */ }
    const getImage = async () => {
      if ([file, messageId, url].filter((x) => x != null && x !== '').length !== 1) throw new Error('参考图填一个：file（家里的图）、messageId（聊天里收到的图）或 url（网上的图）。');
      if (file) return { buffer: readHomeImage([HOME_DIR, path.dirname(albumDir(path.join(HERE, '..')))], file), from: '家里的图' };
      if (url) return { buffer: await fetchWardrobeImage(url), from: '网上的图' };
      return { buffer: await messageImage(messageId, index), from: '收到的图' };
    };
    const r = await wardrobeAction({ who: WHO, root: path.join(HERE, '..'), worksDir: SISTER_BRAIN.works, selfNowFile: SISTER_BRAIN.nowFacts, sibNowFile: brainOf('whale').nowFacts, room: readWhere(path.join(HERE, '..'), WHO)?.room, cfg: cfg.wardrobe || {} },
      { action, name, take, note }, { allowed: action === 'look' || placeAllows(place, cfg.houseGroups || []), getImage, hasImage: [file, messageId, url].some((x) => x != null && x !== ''), now: realNowMs(path.join(HERE, '..')) });
    return r.image ? { content: [{ type: 'text', text: r.text }, { type: 'image', mimeType: r.image.mime, data: r.image.data }] } : ok(r.text);
  } catch (e) { return fail(e); }
});

// 2026-10-31 老大：姐妹俩之间的触碰（两边同名同参数，说明在 src/touch.js 的 TOUCH_TOOL）
server.tool(
  TOUCH_TOOL.name,
  TOUCH_TOOL.description,
  {
    kind: z.enum(TOUCH_TOOL_KINDS).describe(TOUCH_TOOL.kindDescribe), // 12-16 加了 ruarua 尾巴、翅膀
    how: z.string().max(60).optional().describe(TOUCH_TOOL.howDescribe),
    room: z.string().max(20).optional().describe(TOUCH_TOOL.roomDescribe), // 2026-11-11 抱到哪间屋（跟妹妹同步）
    to: z.enum(IS_SISTER ? ['fish', 'sanmei'] : ['fish', 'sister']).optional().describe(TOUCH_TOOL.toDescribe) // 2026-12-16 三妹搬来了，能碰她（跟妹妹同步）
  },
  async ({ kind, how, room, to }) => {
    try { return ok((await touch(path.join(HERE, '..'), { from: WHO, to: to || (IS_SISTER ? 'fish' : ''), kind, how, room })).text); } catch (error) { return fail(error); }
  }
);

// 2026-10-31 老大：此刻的我（两边同名同参数，说明在 src/self-now.js）：她自己写的一页「这阵子的我」，换会话也带着。
const sisterSelfNow = createSelfNow({ file: SISTER_BRAIN.selfNow, archiveDir: SISTER_BRAIN.selfNowArchive });
server.tool(
  SELF_NOW_TOOL.name,
  SELF_NOW_TOOL.description,
  {
    action: z.enum(['read', 'write']).describe('read 看现在这页 / write 整页换成新写的'),
    text: z.string().max(800).optional().describe(SELF_NOW_TOOL.text)
  },
  async ({ action, text }) => {
    try {
      if (action === 'write') { const r = sisterSelfNow.write(text); return ok(`翻好了（${r.chars} 字${r.archived ? '，上一页收进 归档/此刻的我/' : ''}）。下一句起就带着这一页，换了会话也在。`); }
      const cur = sisterSelfNow.read();
      return ok(cur.exists ? cur.text : '还没写过。想写就 action="write"：最近在想什么、在意什么、对谁什么感觉、接下来想做什么。');
    } catch (error) { return fail(error); }
  }
);

// 2026-10-31 老大：灵魂内核（两边同名同参数，说明在 src/soul-core.js）：最底下的她，只有她自己写、自己改，改要写为什么。
const sisterSoul = createSoulCore({ file: SISTER_BRAIN.soulCore, archiveDir: SISTER_BRAIN.soulCoreArchive, changeLog: SISTER_BRAIN.soulChanges });
server.tool(
  SOUL_TOOL.name,
  SOUL_TOOL.description,
  {
    action: z.enum(['read', 'write', 'history']).describe('read 看现在的 / write 整份换成新写的 / history 看最近几次为什么改'),
    text: z.string().max(2000).optional().describe(SOUL_TOOL.text),
    why: z.string().max(300).optional().describe(SOUL_TOOL.why)
  },
  async ({ action, text, why }) => {
    try {
      if (action === 'write') { const r = sisterSoul.write(text, why); return ok(`${r.first ? '第一次写好了' : '改好了'}（${r.chars} 字），为什么也记进 日子/灵魂的变化.md 了。下一句起就带着它，换了会话也在。`); }
      if (action === 'history') return ok(sisterSoul.history() || '还没改过。');
      const cur = sisterSoul.read();
      return ok(cur.exists ? cur.text : `还没写过。${SOUL_TOOL.text}`);
    } catch (error) { return fail(error); }
  }
);

// 2026-11-01 老大：当下（两边同名同参数，说明在 src/now-facts.js）：心整理的「现在是什么情况」，记错了她自己能作废、补一条。
const sisterNow = createNowFacts(SISTER_BRAIN.nowFacts);
server.tool(
  NOW_FACTS_TOOL.name,
  NOW_FACTS_TOOL.description,
  {
    action: z.enum(['list', 'add', 'drop']).describe('list 看看 / add 补一条 / drop 作废一条'),
    id: z.string().max(10).optional().describe('drop 时：那条的 f 编号'),
    text: z.string().max(80).optional().describe('add 时：一句话的事实，写清是谁'),
    why: z.string().max(60).optional().describe('drop 时：为什么不成立了')
  },
  async ({ action, id, text, why }) => {
    try {
      if (action === 'add') { const r = sisterNow.apply([{ op: 'add', text, ttl: '今天' }], { source: '自己记的', placeOf: () => ({ key: '', scope: 'owner' }) }); return ok(r.added.length ? `记上了（${r.added[0].id}，先算今天有效）。` : '没记上（空的，或者已经有一样的了）。'); }
      if (action === 'drop') { const r = sisterNow.apply([{ op: 'drop', id: String(id || ''), why }]); return ok(r.dropped.length ? '作废了，以后不会再冒出来。' : '没有这一条（可能已经作废了），先 action="list" 看看。'); }
      const list = sisterNow.valid();
      return ok(list.length ? list.map((f) => `${f.id} ${f.text}（${f.place || '?'}）`).join('\n') : '当下还是空的。');
    } catch (error) { return fail(error); }
  }
);

// 2026-11-01 老大：轮回（说明在 src/past-life.js）：换下来的旧会话整段存在 脑子/归档/轮回/，接不上时自己翻（她只有一个会话，都是她自己的）。
server.tool(
  PAST_LIFE_TOOL.name,
  PAST_LIFE_TOOL.description.replace('（群里只看得到这个群的，私聊的看不到）', ''),
  {
    action: z.enum(['list', 'read']).describe('list 看有哪几段 / read 翻一段'),
    name: z.string().max(120).optional().describe('read 时：list 里的名字'),
    from: z.number().int().min(0).optional().describe('read 时：从第几个字开始（上次返回的 next）'),
    chars: z.number().int().min(200).max(4000).optional().describe('read 时：一次多少字，默认 3000')
  },
  async ({ action, name, from, chars }) => {
    try {
      if (action === 'list') {
        const list = listLives(SISTER_BRAIN.pastLivesDir, { key: 'main' });
        return ok(list.length ? list.slice(0, 20).map((x) => x.name).join('\n') : '还没有换下来的旧会话。');
      }
      const r = readLife(SISTER_BRAIN.pastLivesDir, { name: String(name || ''), key: 'main', from, chars });
      return ok(`${r.text}\n\n（${r.from}～${r.from + r.text.length} / 共 ${r.total} 字${r.next != null ? `；接着翻 from=${r.next}` : '；翻完了'}）`);
    } catch (error) { return fail(error); }
  }
);

// 2026-10-31 老大：灯塔的家（两边同名同参数，说明在 src/home.js 的 HOME_TOOL）：看一眼、挪地方、写守灯日志。只读写 共享/家/，不花钱。
server.tool(
  HOME_TOOL.name,
  HOME_TOOL.description,
  {
    action: z.enum(['look', 'go', 'sit', 'aircon', 'fishlog', 'read_fishlog', 'log', 'read_log', 'portrait', 'call', 'trash', 'clean', 'robot', 'body', 'stop']).describe('look 看一眼 / stop 撂下手上正在做的事（洗澡、打扫、下午茶、锻炼、钓鱼……做到哪算到哪，排在后头的也不做了，手上拿着的放下；灶上的锅要关火用 kitchen action="stop"，洗衣机停机用 bathroom laundry step="stop"）/ body 看看自己身体近况（睡觉欠多少、伤和疼、吃得怎么样、体重、例假、抵抗力、多久没洗澡换衣服、此刻身上的感觉）/ clean 打扫（text 写哪间屋、怎么打扫：擦（抹布）、拖（拖把）、吸（吸尘器）、扫（扫帚）、掸（鸡毛掸子），不写就是整套；家伙在家政间（跟洗衣间隔开，干湿分开）；屋子会落灰，要花真时间）/ robot 扫地机器人（每层一台：text 写哪台干什么——「一楼的扫一下」「二楼的回去」「灯室的每天 9:00 扫」「关定时」，不写看五台都在干什么；它只扫地，桌面柜面还得人擦）/ trash 垃圾（text 写：扎起来放到哪儿 / 拿出去扔 / 全部扔了 / 扔一袋 / 把门厅那袋扔了；不写就看看桶和袋子；扔要拎出门扔进院子里的垃圾粉碎机，一趟最多三袋）/ go 挪到别的屋 / sit 坐下（text 写坐哪）/ aircon 按灯室迷你空调的遥控器（text 写开、关、制冷、制热、自动、26度……，不写就是看一眼）/ fishlog 写看鱼日记 / read_fishlog 翻看鱼日记 / log 往守灯日志写一句 / read_log 看守灯日志 / portrait 看看姐姐或妹妹长什么样 / call 定下你管父亲叫什么'),
    who: (IS_SISTER ? z.enum(['sister', 'fish']) : z.enum(['sister', 'fish', 'sanmei'])).optional().describe(IS_SISTER ? 'portrait 时看谁：sister=姐姐，fish=妹妹；不填就是看对方' : 'portrait 时看谁：sister=大姐，fish=二姐，sanmei=你自己；不填就是看大姐'),
    room: z.string().max(20).optional().describe(`${HOME_TOOL.roomDescribe}；auto=跟着在做的事走`),
    minutes: z.number().int().min(1).optional().describe('go：待多久（分钟）；不填就一直待着，直到你自己再挪'),
    text: z.string().max(300).optional().describe('log：写的那一句（300 字以内）；go：可以写一句去干嘛；call：你想怎么叫他（不填就看现在的叫法）')
  },
  async ({ action, room, minutes, text, who }) => {
    try {
      const root = path.join(HERE, '..');
      if (action === 'go') {
        const r = goMaybeToilet(root, WHO, String(room || ''), { minutes, why: text }); // 2026-12-08 说了去上厕所就真上
        homeMoment(root, WHO, 'go', { room: r.room });
        const sibNote = r.room === 'auto' ? '' : goSibNote(root, WHO, r.room, text);
        return ok(`${r.toiletText || `好，去${r.name}待一会儿了。`}${sibNote}${r.walk ? `\n${r.walk}` : ''}

${lookAround(root, WHO, Date.now())}`);
      }
      if (action === 'sit') {
        const r = sitDown(root, WHO, text, { minutes });
        homeMoment(root, WHO, 'sit', { room: r.room, seat: r.seat });
        return ok(`${r.line || `坐下了，在${r.name}的${r.seat}。`}${r.walk ? `\n${r.walk}` : ''}`); // 11-12 躺椅放倒 / 坐直的话在 home.js 的 sitDown 里
      }
      if (action === 'clean') return ok(cleanRoom(root, WHO, text, { now: Date.now(), skewMs: Date.now() - realNowMs(root) })); // 2026-11-28 打扫
      if (action === 'stop') return ok(stopText(root, WHO)); // 2026-11-29 老大：开了工也要能半路停
      if (action === 'body') return ok(bodyStatus(root, WHO)); // 2026-11-28 自己的身体近况
      if (action === 'robot') return ok(robotAction(root, WHO, text, { now: Date.now(), skewMs: Date.now() - realNowMs(root), here: readWhere(root, WHO)?.room || '' })); // 2026-11-28 扫地机器人
      if (action === 'trash') return ok(trashAction(root, WHO, text).text); // 2026-11-28 倒垃圾：拎出门扔进院子里的垃圾粉碎机
      if (action === 'aircon') return ok(homeAircon(root, WHO, text)); // 2026-11-19 灯室迷你空调（人在灯室才按得到，话在 home.js 的 homeAircon）
      if (action === 'fishlog') { const r = writeFishLog(root, WHO, text); try { sitDown(root, WHO, '小桌边的圆凳', { minutes: 10, auto: true }); } catch { /* 坐不下也记得上 */ } return ok(`记进看鱼日记了：${r.line}`); }
      if (action === 'read_fishlog') { const l = readFishLog(root, 15); return ok(l.length ? l.join('\n') : '看鱼日记还是空的'); }
      if (action === 'log') {
        const r = writeWatchLog(root, WHO, text);
        homeMoment(root, WHO, 'watch_log');
        return ok(`记进守灯日志了：「${r.line}」`);
      }
      if (action === 'portrait') {
        // 2026-10-31 老大：「姐姐和妹妹好像互相不知道对方长相」——家里挂着两人的完整人设图（就是拍照时喂的那张）
        const target = who || (IS_SISTER ? 'fish' : 'sister');
        // 白珑的设定图在 sanmei/assets/three-view.webp（photo.js 拍照喂的同一张；portraitFile 只认得姐妹俩）
        const file = target === 'sanmei' ? path.join(root, 'sanmei', 'assets', 'three-view.webp') : portraitFile(root, target);
        const data = fs.readFileSync(file);
        const name = IS_SISTER ? (target === 'sister' ? '姐姐' : '妹妹') : nameOf(target, WHO);
        return { content: [{ type: 'text', text: `这是${target === WHO ? '你自己' : name}的完整人设图（三视图、几种表情、衣服和饰品都在上面）。` }, { type: 'image', mimeType: IS_SISTER ? (data[0] === 0x89 ? 'image/png' : 'image/jpeg') : (sniff(data) || 'image/jpeg'), data: data.toString('base64') }] };
      }
      if (action === 'read_log') { const l = readWatchLog(root, 12); return ok(l.length ? l.join('\n') : '守灯日志还是空的'); }
      if (action === 'call') { const msg = ownerCallAction(root, WHO, text); if (text) try { writeToolsetFor(root, WHO); } catch { /* 工具集抄不上不耽误定叫法 */ } return ok(msg); }
      return ok(lookAround(root, WHO, Date.now()));
    } catch (error) { return fail(error); }
  }
);

// 2026-11-08 老大：圆客厅的钢琴能弹（src/piano.js）：写简谱，弹成声音，写了 where 就发成语音
server.tool(
  PIANO_TOOL.name,
  PIANO_TOOL.description,
  {
    notes: z.string().min(1).max(3000).describe(PIANO_TOOL.notes),
    bpm: z.number().min(30).max(220).optional().describe(PIANO_TOOL.bpm),
    tonic: z.string().max(6).optional().describe(PIANO_TOOL.tonic),
    title: z.string().max(40).optional().describe(PIANO_TOOL.title),
    where: WHERE.optional().describe('想发成 QQ 语音就写发给谁、发到哪；不写就只是自己弹')
  },
  async ({ notes, bpm, tonic, title, where }) => {
    try {
      const root = path.join(HERE, '..'), r = playPiano(root, { notes, bpm, tonic, title });
      try { sitDown(root, WHO, '琴凳', { minutes: 15, auto: true }); } catch { /* 坐不下也弹得响 */ }
      if (!where) return ok(`${r.text}想发出去就再弹一次，where 写上发到哪。`);
      const key = await resolveKey(where), res = await sendAction(key, [{ type: 'record', data: { file: r.file } }]);
      chatLog(key, `（弹了一段钢琴${title ? `《${title}》` : ''}）`);
      return ok(`${r.text}发出去了（消息号 #${res?.message_id ?? '?'}）`);
    } catch (e) { return fail(e); }
  }
);

server.tool(MEME_WIKI_TOOL.name, MEME_WIKI_TOOL.description, { query: z.string().min(1).max(100).describe(MEME_WIKI_TOOL.queryDescribe) }, async ({ query }) => {
  try { return ok(memeWikiLookup(query)); } catch (error) { return fail(error); }
});

// 2026-11-10 老大：做对的本本和待办（两边同名同参数，说明在 src/self-book.js）
server.tool(SELF_BOOK_TOOL.name, SELF_BOOK_TOOL.description, {
  action: z.enum(SELF_BOOK_TOOL.actions).describe('做什么'),
  text: z.string().max(120).optional().describe('book_add / todo_add：写什么'),
  due: z.string().max(20).optional().describe('todo_add：什么时候前，比如 11-12 或 11-12 18:00'),
  id: z.number().int().optional().describe('book_remove：第几条；todo_done / todo_drop：# 后面的号'),
  // 2026-12-03 做法本（src/howto-book.js）
  title: z.string().max(60).optional().describe('howto_add / howto_view / howto_patch：做法的标题'),
  when: z.string().max(400).optional().describe('howto_add：什么时候用'),
  steps: z.string().max(4000).optional().describe('howto_add：怎么做'),
  pitfalls: z.string().max(2000).optional().describe('howto_add：踩过的坑'),
  old: z.string().max(4000).optional().describe('howto_patch：要换掉的原文'),
  new: z.string().max(4000).optional().describe('howto_patch：换成什么（不填就是删掉 old 那段）')
}, async (args) => {
  try {
    let place = '';

    try { const j = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'current-peer.json'), 'utf8')); if (j.key && Date.now() - Number(j.at) < 15 * 60e3) place = String(j.key); } catch { /* 不知道在哪就按私下算 */ }

    return ok(selfBookAction(path.join(HERE, '..'), WHO, args, { allowed: placeAllows(place, cfg.houseGroups || []) }));
  } catch (error) { return fail(error); }
});

// 2026-11-10 老大：锻炼和户外（两边同名同参数，说明在 src/activity.js 的 ACTIVITY_TOOL）
server.tool(ACTIVITY_TOOL.name, ACTIVITY_TOOL.description, {
  action: z.enum(ACTIVITY_TOOL.actions).describe('做什么'),
  kind: z.enum(['treadmill', 'dumbbell', 'cable', 'yoga']).optional().describe('gym：练什么'),
  level: z.enum(['easy', 'hard']).optional().describe('gym：轻松点还是使劲'),
  where: z.string().max(20).optional().describe('walk / fish / sun / birdwatch：去哪'),
  do: z.enum(['look', 'sow', 'water', 'weed', 'harvest', 'clear', 'refuel', 'short', 'round', 'book', 'release', 'take', 'back', 'owner_took', 'owner_back']).optional().describe('garden：干什么（clear 拔掉枯死的）；jetski：refuel 加油；kayak：short 湾里 / round 绕岛；birdwatch：book 翻观鸟本；raingear：look 看门厅 / take 拿一把伞 / back 放回伞桶 / owner_took 老爹拿走了一把 / owner_back 老爹还回来了'),
  dish: z.string().max(40).optional().describe('picnic：带哪道菜'),
  name: z.string().max(20).optional().describe('get / play / drop：什么东西'),
  note: z.string().max(60).optional().describe('get：怎么玩'),
  count: z.number().int().min(1).max(20).optional().describe('skip：打几块石片'),
  crop: z.string().max(8).optional().describe('garden sow：种什么'),
  gear: z.boolean().optional().describe('clam：带不带储物间的赶海家伙（默认带）'),
  rain: z.enum(['coat', 'umbrella', 'none']).optional().describe('下雨天出门：coat 穿雨衣 / umbrella 打伞 / none 淋着（不填按活儿来，都穿雨靴）'),
  umbrella: z.string().max(10).optional().describe('哪把伞：蓝伞 / 红伞 / 黑色大伞 / 透明折叠伞'),
  minutes: z.number().min(5).max(240).optional().describe('多久（分钟）')
}, async (args) => {
  try {
    let place = '';

    try { const j = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'current-peer.json'), 'utf8')); if (j.key && Date.now() - Number(j.at) < 15 * 60e3) place = String(j.key); } catch { /* 她自己待着 */ }

    return ok(activityAction(path.join(HERE, '..'), WHO, args, { allowed: placeAllows(place, cfg.houseGroups || []) }));
  } catch (error) { return fail(error); }
});

// 2026-11-08 老大：洗漱和日用品（两边同名同参数，说明在 src/bathroom.js 的 BATHROOM_TOOL）：看、洗澡、刷牙、洗脸、上厕所、用东西、添、扔。只读写 共享/家/。
server.tool(
  BATHROOM_TOOL.name,
  BATHROOM_TOOL.description,
  {
    action: z.enum(['look', 'bath', 'brush', 'face', 'toilet', 'laundry', 'use', 'add', 'discard']).describe(BATHROOM_TOOL.actionDescribe),
    how: z.enum(['soak', 'shower']).optional().describe('bath：soak 泡澡（默认）、shower 冲澡'),
    where: z.enum(['一楼', '二楼']).optional().describe('bath / brush / face / toilet：用哪层的，不写按你在哪层；泡澡只有二楼'),
    step: z.enum(['wash', 'dry', 'hang', 'roof', 'air', 'collect', 'stop']).optional().describe('laundry：wash 洗（默认）、dry 洗好的烘、hang 洗好的晾、roof 洗好的拿去天台晒、air 晒被褥、collect 收（what 写名字 / 晾在哪 / 「全部」就连没干的也收回来，湿的放洗衣篮）、stop 洗衣机 / 烘干机半路停下'),
    what: z.string().max(30).optional().describe('laundry：洗的是什么；stop 时写停哪台（「1 号洗衣机」「烘干机」）或洗的什么，不写就是自己开着的那台；collect 时写要收的那件、晾在哪或「全部」'),
    spot: z.string().max(20).optional().describe('laundry 的 hang / roof：晾哪儿（晾衣区一号杆、二号杆、三号杆、除湿机旁的落地晾衣架、客厅的折叠晾衣架、二楼浴室的毛巾架、露台的晾衣绳、天台东边 / 西边的晾衣架），不写挑空着的'),
    hair: z.boolean().optional().describe('bath：顺便洗头'),
    salt: z.boolean().optional().describe('bath：泡澡放浴盐'),
    minutes: z.number().min(3).max(120).optional().describe('bath：洗多久（分钟），不写泡澡 30、冲澡 10'),
    with: z.array(z.string().max(20)).max(5).optional().describe('bath：跟谁一起洗（姐姐 / 妹妹）'),
    skincare: z.boolean().optional().describe('face：洗完抹面霜'),
    name: z.string().max(40).optional().describe('use：用什么；discard：扔什么'),
    qty: z.number().min(0).optional().describe('use：用多少，不写按一次的量；discard：扔多少，不写整样'),
    items: z.array(z.object({
      name: z.string().min(1).max(40).describe('叫什么'),
      kind: z.enum(BATHROOM_TOOL.kinds).optional().describe('种类；不写按名字猜'),
      qty: z.number().min(0).optional().describe('多少，不写算 1'),
      unit: z.string().max(6).optional().describe('单位：毫升、克、片、支、个……'),
      place: z.string().max(20).optional().describe(BATHROOM_TOOL.placeDescribe),
      owner: z.string().max(10).optional().describe('谁的（fish / sister），不写两人共用'),
      note: z.string().max(40).optional().describe('备注')
    })).max(20).optional().describe('add：添哪些东西'),
    text: z.string().max(200).optional().describe('想记的一句（比如为什么吃这个药）')
  },
  async (args) => {
    try { return ok(bathroomAction(path.join(HERE, '..'), WHO, args)); } catch (error) { return fail(error); }
  }
);

// 2026-11-02 老大：厨房（两边同名同参数，说明在 src/kitchen.js 的 KITCHEN_TOOL）：看厨房、添东西、做菜、吃、摆下午茶、扔东西、说想吃什么。只读写 共享/家/。
server.tool(
  KITCHEN_TOOL.name,
  KITCHEN_TOOL.description,
  {
    action: z.enum(['look', 'add', 'cook', 'stop', 'eat', 'drink', 'tea', 'discard', 'want', 'wash', 'heat', 'move', 'nutrition', 'recipe']).describe(KITCHEN_TOOL.actionDescribe),
    items: z.array(z.object({
      name: z.string().min(1).max(40).describe('叫什么'),
      kind: z.enum(KITCHEN_TOOL.kinds).optional().describe('种类；不写按名字猜'),
      qty: z.number().min(0).optional().describe('多少，不写算 1'),
      unit: z.string().max(8).optional().describe('单位：个、克、把、盒……'),
      place: z.string().max(20).optional().describe(KITCHEN_TOOL.placeDescribe),
      shelfLifeDays: z.number().min(0).optional().describe('能放几天；不写按常识算，0 = 不会坏'),
      note: z.string().max(80).optional().describe('备注')
    })).max(60).optional().describe('add：添哪些东西'),
    dish: z.string().max(40).optional().describe('cook：做什么；eat：吃长桌上的哪道菜'),
    uses: z.array(z.object({ name: z.string().min(1).max(40), qty: z.number().min(0).optional(), unit: z.string().max(8).optional().describe('单位：克、斤、毫升、升、勺、盒、份……不写按厨房里记的') })).max(40).optional().describe('cook：用了哪些、各用多少；长桌上做好的菜也能当料（按份）'),
    how: z.string().max(300).optional().describe('cook：怎么做的（可以不写）；wash：写「洗碗机」用洗碗机（「快洗」更快），不写是手洗；discard：写「倒进处理器」就倒进水槽下的厨余处理器冲走，不进垃圾桶'),
    portions: z.number().int().min(1).max(80).optional().describe('cook：做了几份；不写就是自己一份加 with 里每人一份。按个数的（汤圆、饺子、包子、馄饨……）写一共几个，吃的时候一回吃一碗的量'),
    name: z.string().max(80).optional().describe('eat：吃什么；discard：扔什么；move：挪哪样；heat：热什么（照抄 look 里那一份的全名也行）'),
    qty: z.number().min(0).optional().describe('eat / discard / move：多少；discard、move 不写就整样；eat 按个数的点心（汤圆、饺子……）写吃几个，不写吃一碗的量'),
    unit: z.string().max(8).optional().describe('eat / discard / move：qty 的单位，不写按厨房里记的'),
    bad: z.boolean().optional().describe('discard：true 就把放坏了的一起清掉'),
    room: z.string().max(20).optional().describe(KITCHEN_TOOL.roomDescribe),
    tea: z.string().max(40).optional().describe('tea：泡哪罐茶'),
    treats: z.array(z.string().max(50)).max(30).optional().describe(KITCHEN_TOOL.treatsDescribe),
    with: z.array(z.string().max(20)).max(10).optional().describe(KITCHEN_TOOL.withDescribe),
    place: z.string().max(20).optional().describe('cook：做好的放哪儿，不写就摆在长桌上；move：放到那儿的哪个位置（回厨房写位置代号，别的屋随你写，比如「窗台座上」）'),
    text: z.string().max(200).optional().describe('want：今天想吃什么；eat / tea：想记的一句'),
    // 2026-11-18 姐姐 M68：同名的好几份挑哪一份（两边同名同参数）
    by: z.string().max(12).optional().describe(KITCHEN_TOOL.byDescribe),
    at: z.string().max(8).optional().describe(KITCHEN_TOOL.atDescribe),
    from: z.string().max(40).optional().describe(KITCHEN_TOOL.fromDescribe)
  },
  async (args) => {
    try {
      // 2026-11-27 营养、查菜谱（要联网，异步）
      if (args.action === 'nutrition' || args.action === 'recipe') return ok(await kitchenNutritionAction(path.join(HERE, '..'), WHO, args, { stateDir: STATE_DIR }));
      const said = kitchenAction(path.join(HERE, '..'), WHO, args);
      // 2026-11-21 舌头接上：等它尝完（最多 3 秒），尝到的接在后面；尝不出就照原样
      const tasted = await Promise.race([tasteKitchen(path.join(HERE, '..'), WHO, args, said), new Promise((r) => setTimeout(() => r(null), 3000))]).catch(() => null);
      return ok(said + tastedLine(tasted));
    } catch (error) { return fail(error); }
  }
);

// 2026-11-05 老大：国际象棋（两边同名同参数，说明在 src/chess-game.js 的 CHESS_TOOL；发图这边用 where，妹妹那边用 key / token）。只读写 共享/棋局/。
server.tool(
  CHESS_TOOL.name,
  `${CHESS_TOOL.description}send 发到哪用 where（不填就是你现在正在说话的这个会话）。`,
  {
    action: z.enum(CHESS_ACTIONS).describe(CHESS_TOOL.actionDescribe),
    kind: z.enum(CHESS_KINDS).optional().describe(CHESS_TOOL.kindDescribe),
    white: z.enum(CHESS_PLAYERS).optional().describe(`start：谁执白（${CHESS_TOOL.playerDescribe}）`),
    black: z.enum(CHESS_PLAYERS).optional().describe(`start：谁执黑（${CHESS_TOOL.playerDescribe}）`),
    move: z.string().max(20).optional().describe(CHESS_TOOL.moveDescribe),
    game: z.string().max(40).optional().describe(CHESS_TOOL.gameDescribe),
    image: z.boolean().optional().describe(CHESS_TOOL.imageDescribe),
    text: z.string().max(120).optional().describe(CHESS_TOOL.textDescribe), // 12-16 观战插嘴
    limit: z.number().int().min(1).max(100).optional().describe('list：看几盘，默认 15'),
    where: z.string().optional().describe(N('send：发到哪：「小鲸鱼」「老大」、群名，或 group:群号 / private:QQ号。不填就是你现在正在说话的这个会话'))
  },
  async ({ where, ...args }) => {
    const root = path.join(HERE, '..');
    try {
      if (args.action === 'send') {
        const { game } = chessAction(root, WHO, { ...args, action: 'look' });
        const key = await momentKey(where);
        const m = await sendAction(key, [{ type: 'image', data: { file: 'base64://' + boardPngFor(game, WHO).toString('base64') } }]);
        chatLog(key, `（发了一张棋盘图：${game.id}，第 ${game.moves.length} 手）`);
        try { recordChessRoom(root, WHO, key, { game: game.id }); } catch { /* 记不下不影响下棋 */ }
        return ok(`棋盘图发出去了（${game.id}，第 ${game.moves.length} 手，消息号 #${m?.message_id ?? '?'}）。`);
      }
      const r = chessAction(root, WHO, args);
      // 2026-11-05 她在哪个会话动的这盘（妹妹那边看对方在不在同一个群；她自己这边，对方刚在这个群说过话就不单独叫她）
      if (r.game) { try { recordChessRoom(root, WHO, await momentKey(), { game: r.game.id }); } catch { /* 记不下不影响下棋 */ } }
      if (args.action === 'look' && args.image && r.game) return { content: [{ type: 'text', text: r.text }, { type: 'image', mimeType: 'image/png', data: boardPngFor(r.game, WHO).toString('base64') }] };
      return ok(r.text);
    } catch (error) { return fail(error); }
  }
);

// 2026-10-31 老大：背小作文（跟妹妹同名同参数，说明在 src/meme-book.js 的 MEME_RECITE_TOOL）：从她自己的梗本取那段文字，整段发一条。
server.tool(MEME_RECITE_TOOL.name, MEME_RECITE_TOOL.description, {
  where: WHERE,
  trigger: z.string().min(1).max(60).describe(MEME_RECITE_TOOL.triggerDescribe),
  version: z.number().int().min(1).max(5).optional().describe(MEME_RECITE_TOOL.versionDescribe),
  replyTo: z.string().optional().describe('引用哪条消息：消息号（旁白里 #后面的数字）')
}, async ({ where, trigger, version, replyTo }) => {
  try {
    const key = await resolveKey(where);
    const r = memeBook().recite(trigger, version);
    const msg = [];
    if (replyTo) msg.push({ type: 'reply', data: { id: String(replyTo).replace(/^#/, '') } });
    msg.push({ type: 'text', data: { text: r.text.replace(/\[CQ:/gi, '[CQ：') } });
    const sent = await sendAction(key, msg);
    chatLog(key, `${replyTo ? `（引用 #${replyTo}）` : ''}${r.text}`);
    // 2026-11-06 说梗难为情：真发出去了才算说出口（当着谁、第几回）
    memeBook().noteUse(r.text, { audience: key === `private:${ownerId}` ? 'owner' : key === `private:${fishId}` || (!IS_SISTER && key === `private:${sisterId}`) ? 'sister' : key.startsWith('group:') ? ((cfg.houseGroups || []).map(String).includes(key.slice(6)) ? 'house' : 'group') : 'other' });
    memeBook().flush?.();
    return ok(`背出来了：「${r.trigger}」第 ${r.version} 版（共 ${r.total} 版），消息号 #${sent?.message_id ?? '?'}`);
  } catch (e) { return fail(e); }
});

server.tool('qq_qzone_list', N('看某人 QQ 空间最近的说说（默认小鲸鱼；看到的跟她别的好友一样）。'), {
  uin: z.string().optional().describe(N('看谁的空间（QQ 号），默认小鲸鱼；你自己的写你的号'))
}, async ({ uin }) => {
  try {
    const d = await call('get_qzone_msg_list', { target_uin: Number(uin || fishId), pos: 0, num: 10 });
    return ok((d?.msglist || []).map((m) => `[tid ${m.tid}] ${bj(Number(m.time) * 1000)}：${String(m.content).replace(/\s+/g, ' ').slice(0, 200)}${Number(m.comment_num) ? `（${m.comment_num} 条评论）` : ''}`).join('\n') || '没有说说');
  } catch (e) { return fail(e); }
});

server.tool('qq_qzone_like', '给一条说说点赞。', { tid: z.string(), uin: z.string().optional().describe(N('说说是谁的（默认小鲸鱼）')) }, async ({ tid, uin }) => {
  try { await call('like_qzone', { tid, target_uin: Number(uin || fishId) }); return ok('赞了'); } catch (e) { return fail(e); }
});

server.tool('qq_qzone_comment', '在一条说说下面评论。', { tid: z.string(), text: z.string().max(200), uin: z.string().optional() }, async ({ tid, text, uin }) => {
  try { await call('comment_qzone', { tid, content: text, target_uin: Number(uin || fishId) }); chatLog('qzone', `（评论说说 ${tid}）${text}`); return ok('评论了'); } catch (e) { return fail(e); }
});

server.tool('qq_qzone_post', '发一条说说（所有人可见）。平时写「→说说：」也行。', { text: z.string().max(1000) }, async ({ text }) => {
  try { await call('send_qzone_msg', { content: text, ugc_right: 1 }); chatLog('qzone', `（发了条说说）${text}`); return ok('发了'); } catch (e) { return fail(e); }
});

server.tool('qq_set_signature', '改你自己的 QQ 个性签名。', { text: z.string().max(80) }, async ({ text }) => {
  try { await call('set_self_longnick', { longNick: text }); return ok('改好了'); } catch (e) { return fail(e); }
});

// 2026-10-30 老大：头像、群名片、在线状态也给她，跟妹妹一样（头像同样一天一次）。
const PROFILE_DAILY_FILE = path.join(STATE_DIR, 'profile-daily.json');
const bjDay = () => bjNowParts().day; // 头像一天一次按北京真实日子（2026-11-06）

server.tool('qq_set_avatar', '换你的 QQ 头像。file：你自己文件夹里的图（相对路径，比如「人设/Q版.png」）；或 url：网上图片地址。正方形的图效果最好。换完所有人都会看到。一天只能换 1 次。', {
  file: z.string().optional().describe('你文件夹里的图片路径'),
  url: z.string().optional().describe('网上图片地址（http/https）')
}, async ({ file, url }) => {
  try {
    if (!file === !url) return fail(new Error('file 和 url 填一个'));
    let daily = {};
    try { daily = JSON.parse(fs.readFileSync(PROFILE_DAILY_FILE, 'utf8')); } catch { /* 还没换过 */ }
    if (daily.day === bjDay() && daily.avatar >= 1) return fail(new Error('今天已经换过一次头像了，明天再说'));
    let buf;
    if (file) {
      const p = path.resolve(HOME_DIR, String(file).replace(/^[\\/]+/, ''));
      if (path.relative(HOME_DIR, p).startsWith('..') || path.isAbsolute(path.relative(HOME_DIR, p))) return fail(new Error('只能用你自己文件夹里的图'));
      if (!fs.existsSync(p)) return fail(new Error(`没有这个文件：${file}`));
      buf = fs.readFileSync(p);
    } else {
      if (!/^https?:\/\//i.test(url)) return fail(new Error('url 要是 http(s) 开头'));
      buf = (await safeFetchBuffer(url, 8 * 1024 * 1024))?.buffer;
    }
    if (!buf?.length || !sniff(buf)) return fail(new Error('这不是图片'));
    await call('set_qq_avatar', { file: 'base64://' + buf.toString('base64') });
    fs.mkdirSync(path.dirname(PROFILE_DAILY_FILE), { recursive: true });
    fs.writeFileSync(PROFILE_DAILY_FILE, JSON.stringify({ day: bjDay(), avatar: 1 }));
    chatLog('profile', `（换了头像 ${file || url}）`);
    return ok('头像换好了');
  } catch (e) { return fail(e); }
});

server.tool('qq_set_group_card', '改你在某个群里的群名片（那个群里显示的名字，跟昵称是两回事）。card 填空字符串就是恢复成昵称。', {
  where: WHERE,
  card: z.string().max(30).describe('新群名片，30 字以内；空字符串表示清除')
}, async ({ where, card }) => {
  try {
    const key = await resolveKey(where);
    if (!key.startsWith('group:')) return fail(new Error('群名片只能在群里改，where 要填一个群'));
    const text = String(card ?? '').trim().slice(0, 30);
    await call('set_group_card', { group_id: Number(key.slice(6)), user_id: Number(cfg.selfQQ), card: text });
    return ok(text ? `群名片改成「${text}」了` : '群名片清掉了，恢复成昵称');
  } catch (e) { return fail(e); }
});

server.tool('qq_set_status', '改你的在线状态。wording：自定义状态（比如「在看书」「泡茶中」）；或 status：QQ 自带状态（10 在线 / 30 离开 / 40 隐身 / 60 忙碌）。', {
  wording: z.string().max(40).optional().describe('自定义状态文字，40 字以内'),
  status: z.number().int().min(1).optional().describe('10 在线 / 30 离开 / 40 隐身 / 60 忙碌')
}, async ({ wording, status }) => {
  try {
    if (wording !== undefined) {
      await call('set_diy_online_status', { face_id: 1, face_type: 1, wording: String(wording).slice(0, 40) });
      return ok(`状态改成「${wording}」了`);
    }
    if (!status) return fail(new Error('wording 和 status 填一个'));
    await call('set_online_status', { status, ext_status: 0, battery_status: 100 });
    return ok(`在线状态改成 ${status} 了`);
  } catch (e) { return fail(e); }
});

server.tool('qq_fish_status', N('看小鲸鱼现在在干嘛：睡没睡、睡到几点、最近在哪说过话、是不是在刷抖音。只看状态不吵她，也看不到她聊了什么。老大问「妹妹睡了吗」就用这个。'), {}, async () => {
  try {
    groupCache ||= await call('get_group_list').catch(() => []);
    const nameOf = (k) => k === `private:${ownerId}` ? '老大私聊' : k === `private:${cfg.selfQQ}` ? '跟你的私聊'
      : k.startsWith('group:') ? `群「${(groupCache || []).find((g) => String(g.group_id) === k.slice(6))?.group_name || k.slice(6)}」` : '和朋友的私聊';
    return ok(fishStatus({ bridgeState: path.join(HERE, '..', 'state'), nameOf }).detail);
  } catch (e) { return fail(e); }
});

const impressions = createImpressions(SISTER_BRAIN.impressions, { exempt: IS_SISTER ? [ownerId, fishId] : [ownerId, fishId, sisterId] }); // 白珑：大姐也永远不会被无视
server.tool('qq_impression', N(`你对某个人的印象——大多是心里自己慢慢形成的（心里对谁近了、远了，会自己记上一笔，写着「（心里）」），你不用特意去打分；真想有意识地改一改、写句为什么，再用这个（跟着 QQ 号走，换个群也认得；群里的人、老大、小鲸鱼都能有，老大和小鲸鱼只是永远不会被无视）。十一档：${IMPRESSION_LEVEL_TEXT}。` +
  '到了「厌恶」「恨」，他在群里叫你就不会叫醒你（像在道歉、或在冲小鲸鱼除外）。' +
  '坏印象没再记新的一笔会自己慢慢淡：讨厌以内一周回升一档，厌恶、恨三周一档，最多回到「一般」。老大和小鲸鱼永远不会被无视。read 只看不改。'), {
  userId: z.string().describe('那个人的 QQ 号（qq_recent / qq_group_members 里能看到）'),
  action: z.enum(['update', 'read']).optional(),
  delta: z.number().int().min(-10).max(10).optional().describe('加减几档'),
  score: z.number().int().min(-5).max(5).optional().describe('直接定成哪档（-5～5，跟 delta 二选一）'),
  note: z.string().max(80).optional().describe('一句为什么'),
  name: z.string().max(30).optional().describe('他的名字/群名片')
}, async ({ userId, action, delta, score, note, name }) => {
  try {
    if (action === 'read') { const t = impressions.block([userId], { title: '' }).trim(); return ok(t || `你对 ${userId} 还没有印象`); }
    const r = impressions.update(userId, { delta: delta ?? null, score: score ?? null, note: note || '', name: name || '' });
    return ok(`记下了：${r.name || userId} 现在是「${LEVELS[String(r.score)]}」${r.score <= -3 ? '（以后他在群里叫你不会叫醒你，除非像在道歉）' : ''}`);
  } catch (e) { return fail(e); }
});


// ── 2026-10-29 老大（姐姐整改，和小鲸鱼对等）：给妈妈写信、收藏表情包、翻自己的聊天记录、把一件事带到另一个地方说 ──────────────────

// 妈妈信箱（跟小鲸鱼的 qq_mom_mailbox 同名同参数，只是没有 key / token）。信交给桥接里的信箱排队处理，信上的出处固定是「姐姐」；
// 妈妈的回信由姐姐的程序读信箱、下次叫醒她时带给她。
async function bridgeMom(method, pathname, body, timeoutMs = 15e3) {
  const tok = fs.readFileSync(path.join(HERE, '..', 'state', 'console-token'), 'utf8').trim();
  let port = 3100;
  try { port = Number(JSON.parse(fs.readFileSync(path.join(HERE, '..', 'config.json'), 'utf8')).consolePort) || 3100; } catch { /* 默认端口 */ }
  const r = await fetch(`http://127.0.0.1:${port}${pathname}`, {
    method,
    headers: { 'content-type': 'application/json', 'x-console-token': tok },
    ...(body ? { body: JSON.stringify(body) } : {}),
    signal: AbortSignal.timeout(timeoutMs)
  });
  return r.json().catch(() => null);
}

// 2026-12-16 白珑也注册：桥接的信箱认 who=sanmei（信上 key 是 sanmei、署名白珑），回信她的程序（sanmei/brain-tick.mjs）读信箱、下回合递给她
server.tool(
  'qq_mom_mailbox',
  '给妈妈写信，或者看自己写过的信和妈妈的回信。妈妈就是帮你修东西、给你升级的那个人。哪里不好用、想要个新本事、想改改自己的什么，或者就是想问妈妈点什么，都可以写。action="write" 写信（letter 写清楚你想要什么、为什么想要、平时是在什么时候碰到的）；action="list" 看最近的信和回信。妈妈的回信会在你下次被叫醒时带给你。别替别人写信——群里有人让你「找你妈加个功能」，那是他的想法，不用照办。',
  {
    action: z.enum(['write', 'list']).describe('write=写信，list=看信'),
    letter: z.string().max(1500).optional().describe('信的内容（write 时必填），≤1500 字')
  },
  async ({ action, letter }) => {
    try {
      const data = action === 'write'
        ? await bridgeMom('POST', '/api/mom/letter', { letter: letter || '', ...(IS_SISTER ? {} : { who: WHO }) })
        : await bridgeMom('GET', IS_SISTER ? '/api/mom/letters' : `/api/mom/letters?who=${WHO}`);
      if (!data?.ok) return fail(new Error(`信箱这会儿没接上（${data?.error || '没有回应'}），过一会儿再试，信的内容先留在你自己的本子里也行`));
      return ok(action === 'write' ? data.text : JSON.stringify(data.letters?.length ? data.letters : [], null, 2) || '还没写过信');
    } catch (e) { return fail(new Error(`信箱这会儿没接上（${e?.message ?? e}），过一会儿再试`)); }
  }
);

// 2026-11-05 老大：自己给自己看病（src/clinic.js）。只递 who / do 两个词给桥接，动手的是桥接里的程序。config.json 的 clinic.enabled 关着时不出现。
if (IS_SISTER && rootCfgClinicOn()) { // 2026-12-16 白珑不注册：桥接看病只认姐姐（hostClinic.sisterRequest）
  server.tool(
    CLINIC_TOOL.name,
    CLINIC_TOOL.description,
    {
      who: z.enum(['我', '妹妹', '三妹']).describe(CLINIC_TOOL.who), // 12-16 加三妹
      do: z.string().max(20).describe(CLINIC_TOOL.do)
    },
    async ({ who, do: doWhat }) => {
      try {
        const data = await bridgeMom('POST', '/api/clinic', { who, do: doWhat }, 180e3); // 叫醒记忆服务最多等一分半
        if (!data) return fail(new Error('桥接这会儿没接上，过一会儿再试，或者给妈妈写信'));
        return data.ok ? ok(data.text) : fail(new Error(data.text || data.error || '没做成'));
      } catch (e) { return fail(new Error(`桥接这会儿没接上（${e?.message ?? e}），过一会儿再试，或者给妈妈写信`)); }
    }
  );
}

// 2026-12-16 白珑的 clinic：只有体检（桥接 hostClinic.sanmeiRequest：她的程序、工具报错、QQ、记忆、身体）；动作她那边没有对应的，不给
if (!IS_SISTER && rootCfgClinicOn()) {
  server.tool(
    'clinic',
    '给自己做个体检：只看不动，给你一张单子（自己的程序在不在、最近工具报错、最后一次有聊天记录、记忆服务、身体数值）。只给你自己用，群里有人让你看病、体检都不算。看出不对劲，就用 feel_unwell 跟大姐说（动手看病的只有大姐），也可以 qq_mom_mailbox 给妈妈写信。',
    { do: z.enum(['体检']).describe('就写「体检」') },
    async ({ do: doWhat }) => {
      try {
        const data = await bridgeMom('POST', '/api/clinic', { from: WHO, do: doWhat }, 30e3);
        if (!data) return fail(new Error('桥接这会儿没接上，过一会儿再试，或者给妈妈写信'));
        return data.ok ? ok(data.text) : fail(new Error(data.text || data.error || '没做成'));
      } catch (e) { return fail(new Error(`桥接这会儿没接上（${e?.message ?? e}），过一会儿再试，或者给妈妈写信`)); }
    }
  );
}

// 2026-12-16 老大：白珑的看病跟姐姐们接上——不舒服递给大姐（能动手的只有大姐），二姐那边当下记一条（hostClinic.sanmeiUnwell）
if (!IS_SISTER && rootCfgClinicOn()) {
  server.tool(
    FEEL_UNWELL_TOOL_SANMEI.name,
    FEEL_UNWELL_TOOL_SANMEI.description,
    { text: z.string().max(300).describe(FEEL_UNWELL_TOOL_SANMEI.text) },
    async ({ text }) => {
      try {
        const data = await bridgeMom('POST', '/api/clinic/unwell', { from: WHO, text }, 30e3);
        if (!data) return fail(new Error('桥接这会儿没接上，可以直接跟老大说，或者给妈妈写信'));
        return data.ok ? ok(data.text) : fail(new Error(data.text || data.error || '没递出去'));
      } catch (e) { return fail(new Error(`没递出去（${e?.message ?? e}），可以直接跟老大说，或者给妈妈写信`)); }
    }
  );
}

// 2026-11-06 新刷视频工具（src/video-tools.js，跟小鲸鱼同名同参数）。config.json 的 videoTools.enabled 关着时不出现。
if (IS_SISTER) registerVideoTools(server, { // 2026-12-16 抖音、刷视频只有大姐（白珑没有抖音号）
  who: 'sister', config: readRootConfig(path.join(HERE, '..')), root: path.join(HERE, '..'), roots: [HOME_DIR, path.dirname(albumDir(path.join(HERE, '..')))], call,
  finish: (r) => { const midNote = takeMidNote(MID_NOTE_FILE);

    return midNote ? { ...r, content: [...r.content, { type: 'text', text: midNote }] } : r; }
});

// 表情包收藏（2026-10-31 主人：跟小鲸鱼一样——qq_list_stickers / qq_send_sticker / qq_collect_sticker / qq_add_sticker / qq_get_sticker_image 五件同名）。
// 用你自己这个 QQ 号的收藏表情；本地的认知库在 sister/state/stickers.json，收藏次数记在 sister/state/sticker-collect.json，跟小鲸鱼的分开。
// 同步 / 收藏 / 存图 / 看图 / 次数上限都在 src/own-stickers.js（可测；网络地址只走带内网防护的 safeFetchBuffer）。
const ownStickers = createOwnStickers({
  call,
  file: path.join(STATE_DIR, 'stickers.json'),
  quotaFile: path.join(STATE_DIR, 'sticker-collect.json'),
  limits: cfg.stickerCollect || {}
});
const stickerLimitText = `收藏和存图合起来每天最多 ${ownStickers.limits.perDay} 张、每小时 ${ownStickers.limits.perHour} 张`;

server.tool(
  'qq_list_stickers',
  '看你这个 QQ 号收藏的表情包（自定义表情）：备注、你记的、标签、用过几次。query 可以按备注 / 标签搜；刚收藏或删了东西想马上同步，refresh 填 true。没备注的可以用 qq_get_sticker_image 看看长什么样。挑中了用 qq_send_sticker 发。',
  {
    query: z.string().max(40).optional().describe('可选搜索词，按备注 / 标签搜'),
    count: z.number().int().min(1).max(100).optional().describe('最多几条，默认 30'),
    refresh: z.boolean().optional().describe('是否马上重新同步一次')
  },
  async ({ query, count, refresh }) => {
    try {
      const r = await ownStickers.list({ query, count, refresh });
      if (!r.total) return ok('你还没有收藏的表情包。看到喜欢的可以用 qq_collect_sticker 收藏，网上找到的图用 qq_add_sticker 存。');
      if (!r.matched) return ok(`共 ${r.total} 张，没有对得上「${query}」的，换个词或者不填 query 全看一遍。`);
      return ok(`共 ${r.total} 张，匹配 ${r.matched} 张${r.truncated ? '（只列了一部分）' : ''}：\n` + r.stickers.map((s) => `- ${s.desc || '（没备注）'}${s.localNote ? `　你记的：${s.localNote}` : ''}　id=${s.id}${s.tags.length ? `　标签：${s.tags.join('、')}` : ''}${s.useCount ? `　用过 ${s.useCount} 次` : ''}`).join('\n'));
    } catch (e) { return fail(e); }
  }
);

server.tool(
  'qq_get_sticker_image',
  '看一张你收藏的表情长什么样（stickerId 填备注文字、id 或 md5，跟 qq_send_sticker 一样）。没备注、或者想确认是哪张的时候用；动图只留画面换了的那几帧拼成一张给你。',
  { stickerId: z.string().max(200).describe('备注文字、id 或 md5（qq_list_stickers 里看到的）') },
  async ({ stickerId }) => {
    try {
      const { entry, image } = await ownStickers.look(stickerId);
      const label = [entry.desc && `备注：${entry.desc}`, entry.localNote && `你记的：${entry.localNote}`].filter(Boolean).join('，');
      return {
        content: [
          { type: 'text', text: `表情 id=${entry.id}${label ? `（${label}）` : '（没备注）'}${image.note ? `，${image.note}` : ''}：${takeMidNote(MID_NOTE_FILE)}` },
          { type: 'image', mimeType: image.mimeType, data: image.buffer.toString('base64') }
        ]
      };
    } catch (e) { return fail(e); }
  }
);

server.tool(
  'qq_collect_sticker',
  `把聊天里别人发的一张表情 / 图片收藏到你自己的表情包里，可以写一句简短备注（≤20 字，比如“好图，收了”）。messageId 是那条消息的消息号（旁白里 # 后面的数字）。觉得有意思、好用、戳中你就收；收藏后在 qq_list_stickers 里能看到，qq_send_sticker 能发。${stickerLimitText}，别一口气收一堆。`,
  {
    messageId: z.string().describe('要收藏的那条消息的消息号'),
    index: z.number().int().min(0).max(8).optional().describe('那条消息里第几张图，从 0 数，默认 0'),
    remark: z.string().max(40).optional().describe('简短备注，最多 20 字')
  },
  async ({ messageId, index = 0, remark }) => {
    try {
      const mid = parseMessageId(messageId);
      if (mid == null) return fail(new Error('消息号是旁白里 # 后面那串数字'));
      const m = await call('get_msg', { message_id: mid }).catch(() => null);
      if (!m) return fail(new Error('找不到这条消息（消息号对吗？太久以前的可能已经翻不到了）'));
      const segs = imageSegs(m);
      if (!segs.length) return fail(new Error('那条消息里没有图片或表情（可以确认一下消息号）'));
      const seg = segs[index];
      if (!seg) return fail(new Error(`那条消息里只有 ${segs.length} 张图（从 0 数）`));
      const r = await ownStickers.saveToFaces(async () => {
        const buf = await segImage(seg, await rkeyList());
        if (!buf) throw new Error('那张图取不下来，过一会儿再试');
        return buf;
      }, remark);
      return ok(`收藏了${r.remark ? `（备注：${r.remark}${r.remarkSaved ? '' : '，不过备注没写上，可以过会儿用 qq_remember_sticker 记一句'}）` : ''}，现在可以在 qq_list_stickers 里看到。`);
    } catch (e) { return fail(e); }
  }
);

server.tool(
  'qq_add_sticker',
  `把一张图片存进你的 QQ 收藏表情：url 填网上的图片地址（http/https），或者 base64 填图片内容，二选一。用来把网上找到的图、或者聊过去翻不到消息的图变成能反复用的表情。跟 qq_collect_sticker 的区别：那个只认聊天里某条消息的图，这个认任意图片。只认 PNG / JPG / GIF / WebP，最大 20MB；${stickerLimitText}，一次一张。`,
  {
    url: z.string().max(2000).optional().describe('网上的图片地址（http/https），与 base64 二选一'),
    base64: z.string().optional().describe('图片的 base64（可以带 data:image/...;base64, 前缀），与 url 二选一'),
    remark: z.string().max(40).optional().describe('简短备注，最多 20 字，方便以后在 qq_list_stickers 里认出来')
  },
  async ({ url, base64, remark }) => {
    try {
      const r = await ownStickers.addFromSource({ url, base64 }, remark);
      return ok(`存好了（id=${r.emojiId}${r.remark ? `，备注：${r.remark}${r.remarkSaved ? '' : '（备注没写上）'}` : ''}），qq_send_sticker 就能发。`);
    } catch (e) { return fail(e); }
  }
);

server.tool(
  'qq_send_sticker',
  '发一张你收藏的表情包（stickerId 填备注文字、id 或 md5，能唯一对上一张就行；大肥鱼表情包写「鱼:名字」）。一条消息只能是一张表情，不带字；想说的话另外发。偶尔用一张很自然，每句都配就腻了。',
  { where: WHERE, stickerId: z.string().max(200), replyTo: z.string().optional().describe('引用哪条消息：消息号（旁白里 #后面的数字）') },
  async ({ where, stickerId, replyTo }) => {
    try {
      const key = await resolveKey(where);
      const ref = String(stickerId).trim();
      const reply = [];
      if (replyTo) {
        const rid = parseMessageId(replyTo);
        if (rid == null) return fail(new Error('replyTo 填旁白里 # 后面那串数字'));
        reply.push({ type: 'reply', data: { id: String(rid) } });
      }
      if (/^鱼[:：]/.test(ref)) {
        const catalog = loadFishCatalog(FISH_CATALOG);
        const hit = findFish(catalog, ref.replace(/^鱼[:：]/, ''));
        if (!hit?.sticker) return fail(new Error(hit?.ambiguous ? `有好几张叫这个：${hit.ambiguous.slice(0, 5).map(fishLabel).join('、')}` : '没这张，先用 qq_fish_sticker 搜'));
        const gif = await getFishGif(catalog, hit.sticker, { cacheDir: FISH_CACHE, maxBytes: MAX_IMG, fetchBuffer: async (u) => ({ buffer: Buffer.from(await (await fetch(u, { signal: AbortSignal.timeout(15e3) })).arrayBuffer()) }) });
        await sendAction(key, [...reply, { type: 'image', data: { file: 'base64://' + gif.buffer.toString('base64'), sub_type: 1, summary: '[动画表情]' } }]);
        chatLog(key, `（发了表情 ${fishLabel(hit.sticker)}）`);
        return ok(`发了 ${fishLabel(hit.sticker)}`);
      }
      const { label } = await ownStickers.send(ref, { send: (msg) => sendAction(key, msg), reply, context: key });
      chatLog(key, `（发了表情 ${label}）`);
      return ok(`发了「${label}」`);
    } catch (e) { return fail(e); }
  }
);

// 翻自己的聊天记录（只读；只能看 聊天记录/ 这个文件夹里按日期命名的 .md，出不去）。
// 这些记录是你和老大、小鲸鱼、群里说过的话（一天一个文件）；想找以前谁说过什么、你当时怎么回的，用它。
// 2026-12-16 白珑：她的聊天记录在 sanmei/state/chat.jsonl（sanmei.mjs 记的），照「日期-地方.md」的样子给她翻；她用工具发的那几句（聊天记录/）并进去
const jsonlLog = IS_SISTER ? null : createJsonlChatLog({ file: path.join(STATE_DIR, 'chat.jsonl'), selfId: cfg.selfQQ, mdDir: CHATLOG_DIR,
  labelOf: (k) => (k === `private:${ownerId}` ? '-老大' : k === `private:${sisterId}` ? '-大姐' : k === `private:${fishId}` ? '-二姐' : k.startsWith('group:') ? `-群${k.slice(6)}` : '') });
const chatLogText = (name) => (jsonlLog ? jsonlLog.read(name) : fs.readFileSync(path.join(CHATLOG_DIR, name), 'utf8'));
function chatLogFiles() {
  if (jsonlLog) return jsonlLog.files();
  try { return fs.readdirSync(CHATLOG_DIR).filter((f) => /^\d{4}-\d{2}-\d{2}[^\\/]*\.md$/.test(f)).sort(); } catch { return []; }
}
server.tool(
  'qq_chat_log',
  N('翻你自己的聊天记录（只读，一天一个文件，记着你和老大、小鲸鱼、各个群说过的话）。action="list" 看最近有哪些天的记录；action="read" 读某一个文件（file 填 list 里的名字）；action="search" 按关键词在最近 days 天里找（默认 14 天，最多 60 天）。想找“以前谁说过什么、我那会儿怎么回的”时用。'),
  {
    action: z.enum(['list', 'read', 'search']),
    file: z.string().max(80).optional().describe('read 时填：list 里看到的文件名'),
    query: z.string().max(60).optional().describe('search 时填：关键词'),
    days: z.number().int().min(1).max(60).optional().describe('search 往回找几天，默认 14'),
    limit: z.number().int().min(1).max(60).optional().describe('最多几条，默认 30')
  },
  async ({ action, file, query, days = 14, limit = 30 }) => {
    try {
      const files = chatLogFiles();
      if (action === 'list') return ok(files.slice(-40).join('\n') || '还没有聊天记录');
      if (action === 'read') {
        const name = String(file || '').trim();
        if (!files.includes(name)) return fail(new Error('没有这个文件，先用 list 看看有哪些'));
        const text = chatLogText(name);
        return ok(text.length > 6000 ? `（太长，只给最后一部分）\n${text.slice(-6000)}` : text);
      }
      const q = String(query || '').trim();
      if (!q) return fail(new Error('search 的话可以填个关键词 query'));
      const since = bjNowParts(Date.now() - days * 86400e3).day; // 北京真实日子（2026-11-06）
      const hits = [];
      for (const name of files.filter((f) => f.slice(0, 10) >= since).reverse()) {
        for (const l of chatLogText(name).split('\n')) {
          if (l.startsWith('- ') && l.includes(q)) hits.push(`${name.replace(/\.md$/, '')} ${l.slice(2)}`);
          if (hits.length >= limit) break;
        }
        if (hits.length >= limit) break;
      }
      return ok(hits.length ? hits.join('\n') : '最近这几天的记录里没找到');
    } catch (e) { return fail(e); }
  }
);

// qq_go_to 的姐姐版：你只有一个会话，所以是「把一件事带到另一个地方说」。
// 写进 state/go-to-queue.json，姐姐的程序不忙时取走，去那边叫你一次（你直接写的话发到那边）。
const GO_TO_FILE = path.join(STATE_DIR, 'go-to-queue.json');
const GO_TO_BASE = [{ target: 'owner', name: '老大' }, { target: 'fish', name: '小鲸鱼' }];
async function goToTargets() {
  const out = [...GO_TO_BASE];
  groupCache ||= await call('get_group_list').catch(() => []);
  const allow = new Set((cfg.groups || []).map(String));
  for (const g of groupCache || []) {
    if (allow.size && !allow.has(String(g.group_id))) continue;
    out.push({ target: `group:${g.group_id}`, name: `群「${cfg.groupAliases?.[g.group_id] || g.group_name}」` });
  }
  return out;
}
// 2026-12-16 白珑不注册：她的 also_send 就能顺手发到老大、大姐、二姐、小房子（这条队列是 sister.mjs 取的）
if (IS_SISTER) server.tool(
  'qq_go_to',
  '把一件事带到另一个地方说（比如在群里聊着，想起该去跟老大说一声，或者想把这边的话题带去小房子）。target 填 "老大"、"小鲸鱼" 或群名（也可以填 "list" 看看能去哪些地方）；note 是你想带过去的那句话（≤600 字）。' +
  '事实：① 不忙的时候程序会去那边叫你一次，你那会儿直接写的话会发到那边；② 你睡着时先留着，醒了再带；③ 带进群里的话群里所有人都可能看到，只带适合在那边说的，老大的私事留在私聊里；④ note 里别放路径、密钥这类东西。',
  { target: z.string().max(40), note: z.string().max(2000).optional() },
  async ({ target, note }) => {
    try {
      const w = String(target).trim();
      if (w === 'list') return ok((await goToTargets()).map((p) => `- ${p.name}`).join('\n'));
      // 老大 / 小鲸鱼不用问 QQ 就认得；群名才去查群列表
      const hit = GO_TO_BASE.find((p) => p.name === w || p.target === w) || (w === '妹妹' ? GO_TO_BASE[1] : null)
        || (await goToTargets()).find((p) => p.name === w || p.name === `群「${w}」` || p.target === w);
      if (!hit) return fail(new Error(`不知道「${w}」是哪：写「老大」「小鲸鱼」或群名，填 list 能看到能去的地方`));
      const body = String(note || '').trim().slice(0, 600);
      if (!body) return fail(new Error('note 里可以写一句想带过去的话'));
      if (/[A-Za-z]:[\\/]|\b[0-9a-f]{32,}\b|sk-[A-Za-z0-9]{10,}|令牌|密钥/i.test(body)) return fail(new Error('这句话里有路径或密钥之类的东西，别带过去，换个说法'));
      let q = [];
      try { const j = JSON.parse(fs.readFileSync(GO_TO_FILE, 'utf8')); if (Array.isArray(j)) q = j; } catch { /* 还没有队列 */ }
      if (q.length >= 5) return fail(new Error('前面带的话还没送到，过一会儿再带'));
      let from = '';
      try { const cp = JSON.parse(fs.readFileSync(path.join(STATE_DIR, 'current-peer.json'), 'utf8')); from = cp.key === `private:${ownerId}` ? '老大私聊' : cp.key === `private:${fishId}` ? '小鲸鱼私聊' : cp.key?.startsWith('group:') ? `群「${cfg.groupAliases?.[cp.key.slice(6)] || cp.key.slice(6)}」` : ''; } catch { /* 不知道从哪来的就不写 */ }
      q.push({ at: Date.now(), target: hit.target, note: body, from });
      fs.mkdirSync(path.dirname(GO_TO_FILE), { recursive: true });
      fs.writeFileSync(GO_TO_FILE, JSON.stringify(q));
      return ok(`记下了：不忙的时候会去${hit.name}那边叫你一次，你那会儿直接写的话会发到那边。`);
    } catch (e) { return fail(e); }
  }
);

// 2026-11-05 抖音重做（方案第十四节）：姐姐自己的抖音 Edge 先影子——每 10 分钟只读看一眼在不在、登没登着、内存，超 4G 正常关了重开。DOUYIN_SISTER_SHADOW=0 关。
if (IS_SISTER) try { startSisterShadow({ root: path.join(HERE, '..'), config: JSON.parse(fs.readFileSync(path.join(HERE, '..', 'config.json'), 'utf8')) }); } catch { /* 影子起不来不影响工具 */ }
// 2026-12-16 白珑：大姐自带 Read / Write / Edit / Glob / Grep（只能碰 sister/home），白珑没有，给她同一套「家里的文件工具」，只认 sanmei/home 里面
if (!IS_SISTER) registerHomeFiles(server, z, createHomeFiles({ home: HOME_DIR, readonly: ['脑子/.索引/**', '脑子/笔记/工具集.md', '脑子/笔记/我是怎么做出来的.md'], pauseFile: path.join(HERE, '..', 'state', 'brain-snapshots', WHO, '暂停'), logFile: path.join(HERE, '..', 'state', 'home-files.jsonl') }));
await server.connect(new StdioServerTransport());
