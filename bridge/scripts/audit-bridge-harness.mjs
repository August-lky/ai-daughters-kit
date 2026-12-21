// Execute the real bridge initialization/functions against temporary files and fake peers.
// No production config, QQ connection, DSH process, or persistent home is accessed.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import http from 'node:http';
import crypto from 'node:crypto';
import vm from 'node:vm';
import { execFileSync } from 'node:child_process';
import { fileURLToPath, pathToFileURL } from 'node:url';
import * as markdown from '../src/md-to-plain.js';
import * as sensitive from '../src/sensitive.js';
import * as wait from '../src/v2-wait.js';
import * as safeFetch from '../src/safe-fetch.js';
import * as forward from '../src/forward.js';
import * as slang from '../src/slang-learner.js';
import * as sticker from '../src/sticker-lib.js';
import * as modelPrices from '../src/model-prices.js';
import * as tokenLedger from '../src/token-ledger.js';
import * as voiceLib from '../src/send-voice-lib.js';
import * as presetPrompt from '../src/preset-prompt.js';
import * as stateAcl from '../src/state-acl.mjs';
// 2026-10-24：桥接 10-21 以后新引入的模块，这里一直没跟上（freedom.js 进来后整套 R 测试就在顶层 ReferenceError）。
// snowluma-conn 不注入：机器人连接由下面的 FakeBot 桩着。
import zlib from 'node:zlib';
import { promisify } from 'node:util';
import yaml from 'js-yaml';
import * as asleepLib from '../src/asleep-log.js';
import * as impressionsLib from '../src/impressions.js';
import * as fishLib from '../src/fish-stickers.js';
import * as freedomLib from '../src/freedom.js';
import * as episodesLib from '../src/episodes.js';
import * as momMailboxLib from '../src/mom-mailbox.js';
import * as cardParseLib from '../src/card-parse.js';
import * as roleCardLib from '../src/role-card.js';
import * as weatherLib from '../src/weather.mjs';
import * as exploreLib from '../src/whale-explore.mjs';
// 2026-10-29 大脑方案：桥接用 createBrains(ROOT) 造脑子路径，这里注入它（ROOT 是临时目录，脑子也在临时目录里，不碰真的）。
import { createBrains } from '../src/brains.js';
// 2026-10-29 第五批：桥接唤醒里带合写书进度一行，注入 novelWakeLine（根目录跟着 ROOT 走，是临时目录）
import { novelWakeLine } from '../src/novel-tools.js';
// 2026-10-29：桥接看图改用共用的 image-view.js（viewImage / createImageDownloader），这里跟着注入。
import * as imageViewLib from '../src/image-view.js';
// 2026-11-05 眼睛器官：桥接看视频、没下下来的图要报一声（测试进程认不出是谁，不会往 共享/ 写）
import * as eyesOrganLib from '../src/organs/eyes-organ.js';
import { createHippocampusDownWatch } from '../src/organs/hippocampus-organ.js';
import { asleepWakeBlocked as asleepWakeBlockedLib } from '../src/sleep-stages.js'; // 2026-11-11 根治 B 测试：睡着时叫不叫得醒（纯判断）
import * as multiImageLib from '../src/multi-image.js';
// 2026-10-29 第五批：激素影子记录的接线（hormone-feed.js）和聊天记录（chatlog.js）。桥接顶层 import 被去掉了，靠这里注入。
import * as hormoneFeedLib from '../src/hormone-feed.js';
// 2026-11-06 身12：老大在 QQ 说到家了同步进老爹在家（ROOT 是临时目录）。
import * as ownerArriveLib from '../src/owner-arrive.js';
// 2026-11-06 身8：图里的疑似指令（测试进程不起 OCR，image-view.js 只在正式进程里跑）。
import * as imageShieldLib from '../src/image-shield.js';
// 2026-11-06 接错话：群里这批有多少是找她的
import * as addresseeLib from '../src/addressee.js';
// 2026-10-29 老大：她们俩的页面（实时缓冲、只读数据、路由）。桥接顶层 import 被去掉了，靠这里注入。
import * as liveBufferLib from '../src/live-buffer.js';
import * as daughtersDataLib from '../src/daughters-data.js';
import * as daughtersConsoleLib from '../src/daughters-console.js';
import * as chatLogLib from '../src/chatlog.js';
// 心情（mood.js，纯函数 + 读文件）和按话题想起（brain-client.js）：桥接收到老大私聊时要用 isMemoryCorrection / readMoodFile 等。
// brain-client 里会连本机记忆服务的几个（brainRecall / brainDemote / brainTidy / brainRememberMoment）在这里换成不联网的桩，测试不连任何服务。
import * as moodLib from '../src/mood.js';
// 2026-10-29 施工单 C：桥接新引入「此刻在别处」（elsewhere.js）和「看看我自己」（self-view.js），靠这里注入。
import * as elsewhereLib from '../src/elsewhere.js';
// 2026-11-06「别处发生的事」第 0 步影子：真模块，日志跟着 ROOT 走（harness 的 ROOT 是临时目录）。
import * as elsewhereComposeLib from '../src/elsewhere-compose.js';
import * as selfViewLib from '../src/self-view.js';
import * as brainClientLib from '../src/brain-client.js';
// 2026-10-29 主人（表情本）：桥接新引入 sticker-memory.js（见过的表情），靠这里注入；本子跟着 ROOT 走，在临时目录里。
import * as stickerMemoryLib from '../src/sticker-memory.js';
// 2026-10-30 老大：桥接新引入 qq-face.js（黄豆表情编号 → 中文名，纯函数 + 一张 json 表），按别名注入真模块。
import * as qqFaceLib from '../src/qq-face.js';
// 2026-10-30 妈妈（会话之间同步老大的话）：桥接新引入 owner-relay.js（老大刚在别处说的），纯函数，直接注入真模块。
import * as ownerRelayLib from '../src/owner-relay.js';
// 2026-10-30 老大（并发 + 统一状态中心）：桥接新引入 speech-queue.js（说话用队列）和 state-center.js（此刻的我；落盘路径跟着 ROOT 走，在临时目录里），注入真模块；
// state-center 里 visibility 在桥接里改名 stateVisibility（避免重名），按别名注入。事件日志 logEvent（event-log.js 会连记忆服务）换成只记账的桩：见下面 context 里的 logEvent 和 calls.events。
import * as speechQueueLib from '../src/speech-queue.js';
import * as stateCenterLib from '../src/state-center.js';
import * as peekLib from '../src/peek-before-send.js'; // 2026-11-05 插话发前看一眼
import * as claimCheckLib from '../src/claim-check.js'; // 2026-11-11 发前对一下
// 2026-10-30 妈妈信箱 M18：桥接新引入 image-check.js（发 base64 图前验货，纯函数）和 memory-recycle.js
// （轻量记忆清掉前挪进回收站；目录跟着 ROOT 走，是临时目录），都直接注入真模块。
import * as imageCheckLib from '../src/image-check.js';
import * as memoryRecycleLib from '../src/memory-recycle.js';
// 2026-10-31 老大（回收站进控制台 / 备份 / 30 天自动清）：桥接新引入 recycle-bin.js（还原、清理、书架回收站的读法），注入真模块；
// 书架那边的清理 / 还原只在请求来时才起 python，这里不会触发（定时器被桩掉）。
import * as recycleBinLib from '../src/recycle-bin.js';
// 2026-10-30 成长修补：桥接新引入 growth-notes.js（成长札记最近 3 条 + 随机 2 条，纯函数，注入真模块）
// 和 lyric-radar.js（歌词雷达，会联网，所以这里只注入一个永远不附话的桩；要测附话的行为用 globals 覆盖 createLyricRadar）。
import * as growthNotesLib from '../src/growth-notes.js';
// 2026-10-30 老大（梗本）：桥接新引入 meme-book.js（梗本、认出来、老大教的接口），注入真模块；本子跟着 ROOT 走，在临时目录里。拼音助手会起 Python 子进程，所以换成永远拿不到的桩（谐音那步跳过）
import * as memeBookLib from '../src/meme-book.js';
// 2026-10-30 老大（图书馆）：桥接新引入 library-console.js（控制台图书馆页的代理，只在请求来时才读图书馆数据目录 / 问 127.0.0.1:3212），注入真模块
import * as libraryConsoleLib from '../src/library-console.js';
// 2026-11-08 小房子里谁在想（house-turns.js）：真模块，文件跟着 ROOT 走（临时目录）
import * as houseTurnsLib from '../src/house-turns.js';
import * as snapLinesLib from '../src/wake-snapshot-lines.js';
// 2026-10-31 会话互通：真模块照用，投递和令牌换成假的（测试不连 DSH、不往 state 写令牌）
import * as sessionLinkLib from '../src/session-link.js';
// 2026-10-31 小黑板 / 睡前小会：真模块（读写的是 ROOT/state/mind-board.json，harness 的 ROOT 是临时目录）
import * as mindBoardLib from '../src/mind-board.js';
import * as soulCoreLib from '../src/soul-core.js'; // 2026-10-31 灵魂内核
import * as heartLib from '../src/heart.js'; // 2026-10-31 心
import * as newToolsLib from '../src/new-tools.js'; // 2026-11-01 这两天新添的工具
import * as pastLifeLib from '../src/past-life.js'; // 2026-11-01 轮回
import * as nowFactsLib from '../src/now-facts.js'; // 2026-11-01 当下
import * as senseNowLib from '../src/sense-now.js'; // 2026-11-20 刚感觉到
import * as bodyFeltLib from '../src/body-felt.js'; // 2026-11-21 身上
import * as hormoneWakeLib from '../src/hormone-wake.js'; // 2026-11-21 激素叫醒
import * as experienceRecallLib from '../src/experience-recall.js'; // 2026-11-26 想起经历过的
import * as gateRemindLib from '../src/gate-remind.js'; // 2026-11-26 判定门真提醒
import * as mindFeltLib from '../src/mind-felt.js'; // 2026-11-26 这阵子 / 亲近
import * as careLineLib from '../src/care-line.js'; // 2026-11-26 看护线
import * as hobbyLib from '../src/hobby-moments.js'; // 2026-11-21 爱好记进动静
import { decodeZstdLines, extractSessionChat } from '../src/chatlog-backfill.js'; // 2026-11-01 轮回读旧会话
import { createCatchup, catchupNote } from '../src/chat-catchup.js'; // 2026-12-17 桥接停着时漏掉的话
import { createHouseGlance, createHouseFollow } from '../src/house-wake.js'; // 2026-12-17 小房子保底看一眼
import * as soulViewLib from '../src/soul-view.js'; // 2026-10-31 灵魂页
import * as bjTimeLib from '../src/bj-time.js'; // 2026-11-06 北京真实时间统一写法
import { ownLines, habitsOf, habitNote, noteShape, shapeHabit, shapeNote, douyinOwnLines } from '../src/phrase-habit.js';
import { splitShown, foldNote, keepShown } from '../src/wake-fold.js';
import * as meetingLib from '../src/meeting.js'; // 2026-11-06 开会（真模块；桥接里用了别名，见下面）
import { loadFacts as honestyFactsLib } from '../src/daily-honesty.js';
import * as afterglowLib from '../src/afterglow.js'; // 2026-11-05 心里的余温（真模块，读写 harness 临时目录）
import * as selfNowLib from '../src/self-now.js'; // 2026-10-31 此刻的我（真模块，读写 harness 临时目录里的脑子）
const sessionLinkStubs = { createSessionLink: () => ({ state: async () => ({ ok: false }), deliver: async () => ({ delivered: false, reason: 'test' }) }), ensureLinkToken: () => 'test-token' };
// 2026-10-31 老大（梗图自动对梗）：桥接新引入 image-text.js（图里的字本地认出来再对梗本 / 图书馆），注入真模块；
// 识别助手是 Python 子进程，测试里不许真起：createImageText 换成「起不来」的版本（识别永远拿不到，对梗这一步静默跳过）
// 2026-10-31 老大（群里的文件能下载、能读）：桥接新引入 qq-files.js，只注入桥接用到的三个（下载只在她调工具时才发生）
import { createQqFiles, inboxDirOf, fileSegLabel } from '../src/qq-files.js';
import * as imageTextLib from '../src/image-text.js';
const imageTextStubs = {
  createImageText: (o) => imageTextLib.createImageText({ ...o, remote: null, spawnImpl: () => { throw new Error('audit: 测试里不起识别助手'); } }),
  ocrViaService: async () => null, // 2026-11-06 测试不碰活的记忆服务
  createImageMemeHints: imageTextLib.createImageMemeHints,
  createLibraryMatcher: imageTextLib.createLibraryMatcher,
  memeWikiDbFile: () => 'nope.db',
  memeWikiEntries: () => [],
  libraryEntriesFile: imageTextLib.libraryEntriesFile,
  imageTextOptions: imageTextLib.imageTextOptions
};
const brainClientStubs = {
  brainRecall: async () => null,
  brainHeartRecall: async () => null,
  brainDemote: async () => null,
  brainTidy: async () => null,
  brainRememberMoment: () => async () => null,
  // 2026-10-30 睡眠回放 + 做梦（dream-note.js）：桥接 import { postJson as brainPostJson } 和 replayAndDream；测试里不连服务
  brainPostJson: async () => null,
  replayAndDream: async () => null,
  // 2026-10-30 身体层 / 关系心智的影子驱动：测试里不起定时器、不写文件
  startBodyShadow: () => ({ stop() {} }),
  startMindShadow: () => ({ stop() {} }),
  startPhysioShadow: () => ({ stop() {} }), // 2026-11-05 身体核心（生理层）影子：测试里不起定时器、不写文件
  startNoseShadow: () => null, // 2026-11-05 鼻子影子：测试里不起定时器、不写文件
  startEarShadow: () => null, // 2026-11-10 周围的声音影子：测试里不起定时器、不写文件
  ...multiImageLib, // 2026-11-10 一条消息很多张图
  // 2026-10-31 睡眠阶段与叫醒阈值（sleep-stages.js）：测试里不起定时器、不写文件，stimulus 什么都不做
  startSleepStages: () => ({ stop() {}, stimulus() { return null; }, judge() { return { wake: false, stage: "audit" }; } }), // 11-02 转真后桥接会先问 judge
  asleepWakeBlocked: asleepWakeBlockedLib,
  // 2026-11-03 家里看钟点按真实时间（home.js useRealClock）：测试里不读 state/clock-skew.json
  useRealClock: () => {},
  // 2026-11-05 她自己定叫老大什么（home.js ownerCall）：测试里不读 共享/家/称呼-*.json，用没定过时的叫法
  ownerCall: (who) => (who === 'fish' ? '老爹' : '老大'),
  ownerPresenceLine: () => '', // 2026-11-06 老爹在不在家那句：测试里不读 共享/家/
  ownLines, habitsOf, habitNote, noteShape, shapeHabit, shapeNote, douyinOwnLines, splitShown, foldNote, keepShown,
  kitchenSnapshot: () => null,
  bathroomSnapshot: () => null,
  chessBoardView: () => null,
  readOwnerEvents: () => [],
  ownerEventLine: () => '',
  // 2026-11-13 老爹连着做的几下攒成一段（owner-home.js）：测试里不起定时器
  ownerEventBatcher: () => ({ poke() {}, pending: false }),
  notYetKnown: (evs) => evs,
  mergeOwnerEvents: (evs) => evs,
  skyAt: () => null,
  skyLineOf: () => ({ text: '', sig: '' }),
  // 2026-10-30 保底（brain-guard.js）：测试里不起定时器、不做快照、不碰真脑子
  startBrainGuard: () => ({ stop() {} }),
  // 2026-11-05 看病（clinic-host.js）：测试里不探进程、不问本机服务、不动任何东西
  createHostClinic: () => ({ clinic: {}, sisterRequest: async () => ({ ok: false, text: 'audit' }), fishUnwell: async () => ({ ok: false, text: 'audit' }) }),
  brainGuardSources: () => [],
  // 2026-10-30 歌词雷达：测试里不联网，永远不附话
  createLyricRadar: () => ({ noteFor: async () => '', lookup: async () => null, stats: () => ({}), enabled: false }),
  // 2026-10-30 梗本的拼音助手：测试里不起 Python 子进程，永远拿不到（谐音那步跳过）
  createPinyinProvider: () => ({ batch: async () => null, close() {}, state: 'off' }),
};
import { unwrap, createTurnCollector } from '../src/dsh-client.js';

const root = fileURLToPath(new URL('..', import.meta.url));
export async function bridgeHarness({ config = {}, savedState, files = {}, globals = {} } = {}) {
  const temp = fs.mkdtempSync(path.join(os.tmpdir(), 'qq-audit-bridge-'));
  fs.mkdirSync(path.join(temp, 'src'));
  fs.mkdirSync(path.join(temp, 'state'));
  fs.writeFileSync(path.join(temp, 'config.json'), JSON.stringify({
    dsh: { authToken: 'fixture-only' }, ownerQQ: 123,
    allow: { private: ['123'], groups: ['456'] }, consolePort: 0,
    consoleToken: 'fixture-console-token', slang: { enabled: false }, ...config,
  }));
  if (savedState) fs.writeFileSync(path.join(temp, 'state/sessions.json'), JSON.stringify(savedState));
  // 额外状态文件（用于测试"启动时读到损坏/旧版文件"这类路径）。
  for (const [rel, content] of Object.entries(files)) {
    const target = path.join(temp, rel);
    fs.mkdirSync(path.dirname(target), { recursive: true });
    fs.writeFileSync(target, typeof content === 'string' ? content : JSON.stringify(content));
  }
  const calls = { created: [], archived: [], sent: [], prompts: [], follows: [], cancelled: [], images: [], faces: [], http: [], events: [] };
  // 语音发送在桥接里是**直接 fetch 网关**（与文本/表情共用 sendChain，但要自己带 record 段），
  // 所以这里给 VM 注入一个记录型 fetch：既不让测试真的发 QQ 消息，又能断言发出的段内容。
  const fakeFetch = async (url, init = {}) => {
    const body = (() => { try { return JSON.parse(init.body ?? '{}'); } catch { return init.body; } })();
    calls.http.push({ url: String(url), body });
    const action = String(url).split('/').pop();
    if (action === 'fetch_ptt_text') {
      return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { text: 'fixture-transcript' } }) };
    }
    // get_msg：语音落地校验用 —— 回一个带 record 段的消息，模拟真实网关
    if (action === 'get_msg') {
      return {
        ok: true,
        status: 200,
        json: async () => ({
          status: 'ok',
          retcode: 0,
          data: { message_id: 9001, message: [{ type: 'record', data: { file: 'fixture-record.amr', duration: 3 } }] }
        })
      };
    }
    return { ok: true, status: 200, json: async () => ({ status: 'ok', retcode: 0, data: { message_id: 9001 } }) };
  };
  const success = (value) => ({ result: { ok: true, value } });
  const api = {
    events: { follow: (id) => calls.follows.push(id) },
    // settings.describe 的默认桩：没有 qq-mode 命名空间 ⇒ refreshMode() 回退到本地 mode.json。
    // 测试可覆盖它来验证「DSH 设置里的空 ownerQQ 不得覆盖 config.json」等契约。
    settings: {
      describe: async () => success({ namespaces: [] }),
      update: async () => success({ updated: true })
    },
    workspace: {
      create: async () => success({ created: false, workspace: { workspaceId: 'fixture-workspace' } }),
      archiveSession: async ({ sessionId }) => { calls.archived.push(sessionId); return success({}); },
    },
    sessions: {
      create: async (params) => { calls.created.push(params); return success({ sessionId: `fixture-${calls.created.length}` }); },
      selectModel: async () => success({ selected: { provider: 'fixture', model: 'fixture' } }),
      prompt: async (params) => { calls.prompts.push(params); return success({}); },
    },
    respond: async () => success({}),
    stopSessionWork: async (sessionId) => { calls.cancelled.push(sessionId); return { removed: 0 }; },
    callUnary: async (method, params) => { calls.cancelled.push({ method, params }); return success({ accepted: true }); },
  };
  class FakeBot {
    async sendPrivateMessage(id, text) { calls.sent.push({ kind: 'private', id, text }); }
    async sendGroupMessage(id, text) { calls.sent.push({ kind: 'group', id, text }); }
    async getImage({ file }) {
      calls.images.push(file);
      // Valid 1 × 1 PNG, supplied entirely in memory by the fixture gateway.
      return { base64: 'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+k3ioAAAAASUVORK5CYII=' };
    }
    async fetchFaceEntity(id) { calls.faces.push(id); return null; }
    async request() { return { status: 'ok', retcode: 0, data: [{ emoji_id: 'fixture-sticker', url: 'https://public.invalid/sticker' }] }; }
  }
  let source = fs.readFileSync(path.join(root, 'src/bridge.js'), 'utf8');
  // 去掉顶层 import（VM 里靠 context 注入提供这些绑定）。
  // 必须按行处理：这些 import 有**多行**写法，用单行正则（/^import[\s\S]*?;/gm）会在
  // 第一个分号处停下，把紧跟其后的正常代码一起删掉（曾把 `cfg.socialV2.voice = {…}`
  // 整段吞掉，导致语音相关断言在虚拟环境里悄悄失真）。
  source = source.split(/\r?\n/).reduce((acc, line) => {
    if (acc.droppingImport) {
      if (/;\s*$/.test(line)) acc.droppingImport = false;
      return acc;
    }
    if (/^import[\s{*]/.test(line) || /^import\s+['"]/.test(line)) {
      if (!/;\s*$/.test(line)) acc.droppingImport = true;
      return acc;
    }
    acc.out.push(line);
    return acc;
  }, { out: [], droppingImport: false }).out.join('\n');
  source = source.replaceAll('import.meta.url', JSON.stringify(pathToFileURL(path.join(temp, 'src/bridge.js')).href));
  source = source.slice(0, source.indexOf("process.on('SIGINT'"));
  source = source.replace('  bot.onPrivateMessage(async (event) => {', `
  return {
    ensureSession, ensureSlangLearnerSession, resolvePresetName, deliverPrompt, drainPromptQueue,
    sendToQQ, sendStickerV2, handleIncoming, startConsoleServer, cfg, state, api, promptQueues,
    getSocialV2State, appendSocialV2Message, recordSentMessagesV2,
    buildWakePromptV2, noteModelMessagesV2, buildWakeSnapshotV2, sendWakePromptV2, socialV2,
    refreshMode, modeAllowed, trackTurnEvent, replayPendingWakeReasonsV2,
    collectors, setupSleepTimerV2, handlePokeNotice,
    getInitialPrompt, setInitialPrompt, loadInitialPrompts, formatInitialPromptV2,
    initialPrompts, initialPromptMaxChars,
    extractMediaFromSegments, segmentsToText, fetchOneBotImage, fetchMediaData, resolveMediaList,
    emojiCdnCandidates, getImageDimensions, acceptImageBuffer, MAX_MEDIA_BYTES, bot,
    isConversationBusyV2, v2TurnStartAt, turnLeaseNoted, TURN_BUSY_LEASE_MS,
    settingFromDshNamespace, selfIdentityTextV2, buildWakeReminderPromptV2,
    getMode() { return currentMode; },
    setSelfIdentity(display, id) {
      selfDisplayName = String(display ?? '');
      selfUserId = String(id ?? '');
      selfNickname = selfDisplayName.toLowerCase() || 'deepseek';
    },
    flushQueue, retireSession,
    voiceCfg, voiceLibrary, resolveVoicePathForV2, resolveVoicePathForOperator,
    voiceBudgetCheck, sendVoiceV2, sendVoiceForV2, assertOutboundAuditOk,
    setMode(value) { currentMode = value; },
    setReady(value) { dshReady = value; },
    setPresets(value) { dshPresetIds = value; dshDefaultPreset = 'standard'; },
    resetEpoch() { sessionEpoch++; },
    // 2026-10-29 第五批：激素影子记录 + 聊天记录的接线点（测试里直接调，看「事件进来 → 影子文件 / 聊天记录里有东西」）
    getHormoneFeed() { return hormoneFeed; },
    hormoneRecord, noteIncomingV2, noteSentV2, noteDouyinDmV2, chatLogIdle, fishChatLog, chatLogGroupName,
    feedHormoneMood, feedHormoneWeather, refreshHormoneInterests, enterSleep, exitSleep, collectDouyinDmsV2,
    // 2026-10-29 施工单 C：心情叠上激素推动量、此刻在别处、看看我自己
    readFishMoodV2, moodPusher, buildElsewhereLineV2, buildOwnerRelayLineV2, selfViewV2, liveFish,
    // 2026-10-29 刷屏提速：只给叫她的那条消息预取图 + 取图先查缓存
    prefetchDirectedImagesV2, loadMessageImagesV2, imagePrefetch, imagePrefetchStats, findMessageMedia,
    // 2026-10-29 表情本：收消息时记见过、给她看的文字带印象、记印象
    stickerTextForHerV2, rememberStickerV2, fishStickerBook,
    // 2026-10-30 成长修补：成长札记（最近 3 条 + 随机 2 条）和歌词雷达
    buildGrowthLineV2, lyricRadar,
    // 2026-10-30 梗本：小鲸鱼的本子、姐姐的本子（老大教的时候写）、老大教的接口
    fishMemeBook, sisterMemeBook, memeConsole, learnMemeV2, libraryConsole, recycleBin, annotateImagesWithMemeV2, imageMemeHints, imageTextWorker,
    // 2026-10-30 并发 + 统一状态中心：说话用队列、状态中心、回合中途递话 / 叫醒时的一段 / 发送前看一眼
    speechQueue, stateCenter, midTurnExtrasV2, elsewhereNotesV2, buildStateCenterLineV2, stateCenterPreSendV2, preSendHoldV2, nudgeSpeakersV2, releaseSpeechV2,
    stateNoteIncomingV2, stateNoteSentV2, stateNoteToolV2, watchMoodForStateV2, startQueuedWakeV2,
    armPendingWakeLease, disarmPendingWakeLease, pendingWakeKeys,
    // 2026-11-06「别处发生的事」第 0 步影子
    elsewhereShadow, sessionLink,
    // 2026-11-11 根治 B / C：家里几处合成一个会话
    familySatellitesV2, familyFreshV2, familyHidesV2, sessionKeyOfV2, buildSharedMemoryV2, houseTurnStateV2, ownerSaidRowsV2, ownerIdleFactsV2,
    lastContextTokensV2, // 2026-11-11 朋友私聊不换会话的修
    preSendHoldV2, claimHoldV2, goingNoteV2, // 2026-11-11 发前对一下、说了要去却没动
  };
  bot.onPrivateMessage(async (event) => {`);
  const timers = new Set();
  const context = vm.createContext({
    fs, os, path, http, crypto, fileURLToPath, URL, Buffer, AbortSignal, console: { log() {}, error() {} },
    // 2026-10-24：桥接后来又引入的内置模块；execFile 桩掉（测试不该真起子进程）
    zlib, promisify, yaml, execFile: (...args) => { const cb = args.find((a) => typeof a === 'function'); if (cb) cb(new Error('execFile stub')); },
    fetch: fakeFetch,
    // 锁文件探测用（bridge.js 顶层的 consolePortInUse）；
    // 固定桩掉：测试不应该真去 netstat 宿主机。
    execFileSync: () => '',
    // process 桩要带 env：voice-core / bridge 会读 process.env.FFMPEG_PATH、FFPROBE_PATH 等。
    // 之前只给 pid/platform/kill/exit，导致 `process.env.FFMPEG_PATH` 直接抛 TypeError。
    process: { pid: process.pid, platform: process.platform, kill: process.kill, env: {}, exit: (code) => { throw new Error('unexpected exit ' + code); } },
    setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timers.add(timer); return timer; },
    clearTimeout, setInterval: () => ({ unref() {} }), clearInterval: () => {},
    NodeApiClient: class { constructor() { return api; } },
    SnowLumaWebSocketClient: FakeBot, text: (s) => s,
    discoverDshLaunchToken: () => '', unwrap, createTurnCollector,
    ...markdown, ...sensitive, ...wait, ...safeFetch, ...forward, ...slang, ...sticker,
    ...modelPrices, ...tokenLedger, ...voiceLib, ...stateAcl, ...presetPrompt, ...asleepLib, ...impressionsLib, ...fishLib,
    createBrains, novelWakeLine, ...freedomLib, ...episodesLib, ...momMailboxLib, ...cardParseLib, ...roleCardLib, ...weatherLib, ...exploreLib, ...imageViewLib, ...eyesOrganLib, createHippocampusDownWatch, ...hormoneFeedLib, ...ownerArriveLib, ...imageShieldLib, ...addresseeLib, ...liveBufferLib, ...daughtersDataLib, ...daughtersConsoleLib, ...chatLogLib, ...moodLib, ...elsewhereLib, ...elsewhereComposeLib, ...selfViewLib, ...stickerMemoryLib, qqFaceName: qqFaceLib.faceName, qqFaceLabel: qqFaceLib.faceLabel, ...ownerRelayLib, ...speechQueueLib, ...stateCenterLib, ...peekLib, claimGate: claimCheckLib.claimGate, claimHoldText: claimCheckLib.claimHoldText, goingLine: claimCheckLib.goingLine, stateVisibility: stateCenterLib.visibility, logEvent: (e) => { calls.events.push(e); }, ...imageCheckLib, ...memoryRecycleLib, ...recycleBinLib, ...growthNotesLib, ...memeBookLib, ...libraryConsoleLib, ...mindBoardLib, ...afterglowLib, ...selfNowLib, ...soulCoreLib, ...heartLib, ...newToolsLib, ...pastLifeLib, ...nowFactsLib, ...senseNowLib, ...bodyFeltLib, ...hormoneWakeLib, ...experienceRecallLib, ...gateRemindLib, ...mindFeltLib, ...careLineLib, ...hobbyLib, decodeZstdLines, extractSessionChat, createCatchup, catchupNote, createHouseGlance, createHouseFollow, ...soulViewLib, ...sessionLinkLib, ...sessionLinkStubs, ...houseTurnsLib, ...snapLinesLib, ...imageTextStubs, createQqFiles, inboxDirOf, fileSegLabel, ...brainClientLib, ...brainClientStubs,
    // ACL 收紧会 spawn icacls 去改**真实**文件系统；测试不该做这件事（同理见下面的
    // cleanupTemp / processAudioVolume 桩）。桩成成功，让 hardenStateDirAcl 走正常分支。
    // 2026-11-06 开会：桥接里有别名（跟睡前小会的 MEETING_DEFAULTS / meetingPrompt 同名），不能整包展开
    meetingCfg: meetingLib.meetingCfg, segmentOf: meetingLib.segmentOf, segmentWorth: meetingLib.segmentWorth, buildMinute: meetingLib.buildMinute, pushPending: meetingLib.pushPending, meetingDue: meetingLib.meetingDue, takeMinutes: meetingLib.takeMinutes, placeCode: meetingLib.placeCode, meetingHeader: meetingLib.meetingHeader, recentMeetingsText: meetingLib.recentMeetingsText, meetingTurnsBlock: meetingLib.meetingTurnsBlock, parseMeeting: meetingLib.parseMeeting, checkMeeting: meetingLib.checkMeeting, planWriteBack: meetingLib.planWriteBack, runWriteBack: meetingLib.runWriteBack, readMeetingState: meetingLib.readMeetingState, saveMeetingState: meetingLib.saveMeetingState, appendMeeting: meetingLib.appendMeeting, readMeetings: meetingLib.readMeetings, writeDayReport: meetingLib.writeDayReport, sumTurnTokens: meetingLib.sumTurnTokens, SELF_MEETING_DEFAULTS: meetingLib.MEETING_DEFAULTS, selfMeetingPrompt: meetingLib.meetingPrompt, meetingDayOf: meetingLib.dayOf, honestyFacts: honestyFactsLib,
    // 2026-11-06 北京真实时间：格式化用真的；量偏差那几个在测试里不动全局（不读活的偏差文件、不改同进程的覆盖值）
    bjIso: bjTimeLib.bjIso, bjFormat: bjTimeLib.bjFormat, fileSkewMs: () => 0, setBjSkew: () => {}, setBjTimeLogger: () => {},
    hardenDir: () => ({ ok: true, detail: 'stub' }),
    // 音量靠 ffmpeg；测试环境不该真跑 ffmpeg（也不该在沙箱里 spawn）。
    // 默认桩成"按倍数记账但不转码"，调用方可用 globals 覆盖来断言真实行为。
    processAudioVolume: async (file, { volume = 1, normalize = false, loudness = 'normal' } = {}) => {
      const v = Number(volume);
      const changed = normalize === true || Math.abs(v - 1) > 1e-9;
      return {
        path: changed ? `${file}.vol` : file,
        converted: changed,
        applied: changed,
        volume: normalize ? 1 : v,
        loudness: normalize ? -16 : null,
        mode: normalize ? 'loudnorm' : (changed ? 'volume' : 'original'),
        detail: normalize ? `智能音量（响度归一 ${loudness === 'loud' ? -13 : loudness === 'quiet' ? -20 : -16} LUFS）`
          : (changed ? `音量 ${Math.round(v * 100)}%` : '原始音量')
      };
    },
    cleanupTemp: () => {},
    ...globals,
  });
  // Execute the pure model view in the bridge realm. Its plain-object checks
  // should see the same prototypes as real bridge messages, just as in Node.
  const modelViewSource = fs.readFileSync(path.join(root, 'src/qq-model-view.js'), 'utf8').replace(/^export /gm, '');
  vm.runInContext(`Object.assign(globalThis, (() => { ${modelViewSource}\nreturn { compactModelMessage, compactModelData, serializeModelData }; })());`, context);
  vm.runInContext(source + '\nglobalThis.auditReady = main();', context);
  const bridge = await context.auditReady;
  bridge.setPresets(['standard', 'qq-chat', 'qq-chat-v2']);
  bridge.setReady(true);
  return { ...bridge, calls, temp, async close() {
    for (const timer of timers) clearTimeout(timer);
    fs.rmSync(temp, { recursive: true, force: true });
  } };
}
