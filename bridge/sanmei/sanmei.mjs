// 三妹（GPT，2026-12-15 住进来）：QQ ↔ 本机 Codex。
// 老大 12-15 定：姐妹俩啥样她就啥样（回谁、群里怎么说话跟着姐姐们走）；小克大姐、鲸鲸二姐、GPT 三妹；
// 名字、个性签名她自己取自己改；跟老大算什么她自己定；用老大 Codex 账号的额度，gpt-6.3-astra · medium。
// 第一步只接 QQ 聊天（不接家、身体、激素这些，那是后话）。12-15 晚改成跟大姐一样一个会话（所有私聊和群接着同一个 Codex 会话），能自己醒、能顺手给别处发话。脑子在 codex-engine.mjs（关掉了所有能碰电脑的工具）。

import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { askCodex, findCodexExe } from './codex-engine.mjs';
import { askCodexResident } from './codex-appserver.mjs'; // 12-16 常驻 Codex，cfg.engine='appserver' 时用，坏了自己退回 exec
import { runHomeActs, actsBlock } from './home-acts.mjs'; // 2026-12-16 入住：在家里做事（她写 do，程序做）
import { reportWhere } from '../src/home.js';
import { startSanmeiBody } from './body-tick.mjs'; // 2026-12-16 身体、激素、睡眠（跟姐姐同一套，直接用上）
import { startSanmeiBrain } from './brain-tick.mjs'; // 2026-12-16 脑子：当下、心、余温、想起的、梦、碰到你的、夜里整理（跟大姐同一套模块）
import { takeSanmeiOps, finishSanmeiOp } from '../src/sanmei-ops.js'; // 2026-12-16 控制台叫醒 / 让她睡
import { createToolHub } from './tool-hub.mjs'; // 2026-12-16 老大「全部都接上」：大姐那一整套工具（她写 do，程序替她调）
import crypto from 'node:crypto';
// 2026-12-16 补齐（收消息、看图、叫醒和睡）：卡片 / 转发 / 文件 / 小黄脸、拍一拍、按睡眠深浅醒、激素和身上的急事叫醒、
// 带内网防护的看图（9 张、动图拼图、缩图）、表情本、梗图对梗、梗本收发、群里这句对谁说、发前看一眼、语音记进声带——都是姐姐们那套模块，见 intake.mjs
import { segLabel, plainText, expandForward, pokeVerdict, pokeLine, sleepStimOf, judgeAsleep, createUrgeWatch, sanmeiStickerBook, imageRefsOf, stickerLabeler,
  createSanmeiEyes, sanmeiMemeBook, audienceOf, doSaidTexts, selfNamesFor, sanmeiDirection, batchDirectionFact, sanmeiUtterance } from './intake.mjs';
import { peekBeforeSend } from '../src/peek-before-send.js';
import { VIEW_BATCH } from '../src/multi-image.js';
import { startEarShadow } from '../src/organs/ear-organ.js';
import { isMovedIn } from '../src/residents.js';
import { ownerCall } from '../src/home.js';
import { createHouseSeat } from '../src/house-turns.js';
import { readHouseWords, houseWakeFile, houseCalled, createHouseGlance, createHouseFollow, mentionSegments, familyRoster } from '../src/house-wake.js'; // 2026-12-17 小房子按唤醒词 / @ 叫她，老爹照叫，15 分钟保底；写「@名字」发出去是真的 @ // 2026-12-16 小房子三个人轮流说话：写自己的 sanmei/state/house-turn-sanmei.json、看姐姐们的

const HERE = path.dirname(fileURLToPath(import.meta.url));
const STATE_DIR = path.join(HERE, 'state');
const ROOT = path.join(HERE, '..'); // 项目根（家里的数据在 共享/家）
const HIST_DIR = path.join(STATE_DIR, 'history');
const IMG_DIR = path.join(STATE_DIR, 'img');
const NOTES_FILE = path.join(STATE_DIR, '本子.md');
const PROFILE_FILE = path.join(STATE_DIR, 'profile.json');
const LOG_FILE = path.join(STATE_DIR, 'sanmei.log');
const PERSONA_FILE = path.join(HERE, 'persona.md');
const RUN_PERSONA_FILE = path.join(STATE_DIR, 'persona-run.md'); // 2026-12-16 人设卡 + 工具目录，给 Codex 的就是这份（程序起来时拼）
const TOOL_ERRORS_FILE = path.join(STATE_DIR, 'tool-errors.jsonl'); // 工具报错记一笔（self_view 里她自己看得到，跟大姐的一样）

// ── 工具箱（2026-12-16 老大：大姐的全部接上）────────────────────────────────────
// 跟大姐同一份代码：sister/qq-mcp.mjs 按 QQ_MCP_WHO=sanmei 起（她的号、她的脑子、她的 state）；网页那份只放大姐放行的
// （sister.mjs 的 FUN_TOOLS；书架管理员那四样只有大姐有，library-link 认出是她就不挂）。候潮岛 12-16 接上（城主发了她的居民钥匙，
// 跟妹妹、姐姐同一家；钥匙文件 D:\houchao-city\data\island-key-sanmei.txt）。
// 2026-12-16 补上漏的 search_meme_wiki（梗百科，大姐 FUN_TOOLS 里有）
const WEB_ALLOW = ['bili_search', 'bili_video', 'bili_debrief', 'music_score', 'web_fetch_image', 'web_resources', 'web_search', 'web_fetch', 'hot_last30days',
  'pc_activity', 'pc_screenshot', 'search_meme_wiki', 'shelf_list', 'shelf_status', 'shelf_read', 'shelf_reread', 'shelf_bookmark', 'shelf_inbox', 'shelf_add', 'book_search', 'book_fetch'];
const TOOL_SERVERS = [
  { name: 'qq', title: 'QQ、家里、我自己的脑子和本子（跟大姐同一套）', command: process.execPath, args: [path.join(ROOT, 'sister', 'qq-mcp.mjs')], env: { QQ_MCP_WHO: 'sanmei' }, cwd: ROOT },
  { name: 'web', title: '上网、B 站、听歌认谱、看老大的电脑、图书馆', command: process.execPath, args: [path.join(ROOT, 'src', 'mcp-web-search-safe.js')],
    env: { BILI_WATCHER: 'sanmei', HOME_FILES_WHO: 'sanmei', LIBRARY_WHO: 'sanmei' }, cwd: ROOT, allow: WEB_ALLOW },
  // 12-16 白珑上岛：城主发了她的居民钥匙（跟妹妹、姐姐同一家），city_ 工具跟姐姐们同一份（src/mcp-houchao.mjs 读她的钥匙）
  { name: 'houchao', title: '候潮岛（岛上的城，跟大姐二姐同一座）', command: process.execPath, args: [path.join(ROOT, 'src', 'mcp-houchao.mjs'), '--who', 'sanmei'], cwd: ROOT }
];
const toolsHashOf = (catalog) => crypto.createHash('sha1').update(String(catalog)).digest('hex').slice(0, 12);
const HELP_LINE = '怎么用写 {"tool":"help","args":"{\\"name\\":\\"工具名\\"}"} 看完整说明和参数';

/** 人设卡 + 工具目录 → state/persona-run.md（内容没变就不写）。写不了就用原卡。返回给 Codex 的那份路径。 */
function writeRunPersona(catalog) {
  try {
    const base = fs.readFileSync(PERSONA_FILE, 'utf8').trimEnd();
    const text = catalog ? `${base}\n\n【我能用的工具】（do 里 tool 写名字，args 写参数；${HELP_LINE}）\n${catalog}\n` : `${base}\n`;
    let old = '';

    try { old = fs.readFileSync(RUN_PERSONA_FILE, 'utf8'); } catch { /* 第一次 */ }

    if (old !== text) fs.writeFileSync(RUN_PERSONA_FILE, text);

    return RUN_PERSONA_FILE;
  } catch { return PERSONA_FILE; }
}

function noteToolError({ name, why }) {
  try { fs.appendFileSync(TOOL_ERRORS_FILE, `${JSON.stringify({ at: Date.now(), name, why: String(why || '').replaceAll(/\s+/g, ' ').slice(0, 160) })}\n`); } catch { /* 记不下就算了 */ }
}
const CHAT_LOG = path.join(STATE_DIR, 'chat.jsonl');

for (const d of [STATE_DIR, HIST_DIR, IMG_DIR]) fs.mkdirSync(d, { recursive: true });

const IMAGES = {
  portrait: 'small-portrait.jpg', portrait2: 'small-portrait-video.jpg', girl: 'small-girl.jpg', chibi: 'small-chibi.jpg', three_view: 'small-three-view.jpg'
};

function log(...a) {
  const line = `[${new Date().toISOString()}] ${a.map((x) => (typeof x === 'string' ? x : JSON.stringify(x))).join(' ')}`;
  console.log(line);

  try { fs.appendFileSync(LOG_FILE, `${line  }\n`); } catch { /* 记不下就算了 */ }
}

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

const writeJson = (f, v) => { const t = `${f  }.tmp`; fs.writeFileSync(t, JSON.stringify(v, null, 2)); fs.renameSync(t, f); };

/** 北京时间（本机是太平洋时区，钟差 12-07 搬家后为 0）。 */
function bjNow(ms = Date.now()) {
  const f = new Intl.DateTimeFormat('zh-CN', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit', weekday: 'short', hour12: false });
  const p = Object.fromEntries(f.formatToParts(new Date(ms)).map((x) => [x.type, x.value]));

  return { text: `${p.year}-${p.month}-${p.day} ${p.hour}:${p.minute}（${p.weekday}）`, hm: `${p.hour}:${p.minute}`, day: `${p.year}-${p.month}-${p.day}` };
}

function onebotConn(cfg) {
  const j = readJson(path.join(cfg.snowlumaConfigDir, `onebot_${cfg.selfQQ}.json`), null);
  const ws = j?.networks?.wsServers?.[0];

  if (!ws) throw new Error(`onebot_${cfg.selfQQ}.json 里没有 wsServers`);

  return { url: `ws://${ws.host || '127.0.0.1'}:${ws.port}${ws.path || '/'}`, accessToken: ws.accessToken || undefined };
}

// ── 聊天记录：每个会话一份，只留最近的 ───────────────────────────────────────
const HIST_KEEP = 60;
const histCache = new Map();
const histFile = (key) => path.join(HIST_DIR, `${key.replaceAll(/[^\w-]/g, '_')  }.json`);
function hist(key) {
  if (!histCache.has(key)) histCache.set(key, readJson(histFile(key), []));

  return histCache.get(key);
}

function pushHist(key, item) {
  const h = hist(key);
  h.push(item);

  if (h.length > HIST_KEEP) h.splice(0, h.length - HIST_KEEP);

  try { writeJson(histFile(key), h); } catch (error) { log('聊天记录写不下：', error?.message ?? error); }

  try { fs.appendFileSync(CHAT_LOG, `${JSON.stringify({ key, ...item })  }\n`); } catch {}
}

// ── 本子：她自己记的事，每回合都给她看 ──────────────────────────────────────
function notesText(maxChars = 4000) {
  let t = '';

  try { t = fs.readFileSync(NOTES_FILE, 'utf8'); } catch { return '（还是空的）'; }

  return t.length > maxChars ? `……（前面的省略）\n${  t.slice(-maxChars)}` : t.trim() || '（还是空的）';
}

// ── 家里人留言（2026-12-16）：state/留言.jsonl 一行一条 {at, from, text}；下回合给她看，看过记 read ─────
const INBOX_FILE = path.join(STATE_DIR, '留言.jsonl');
function readInbox() {
  try { return fs.readFileSync(INBOX_FILE, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; }
}

const hasUnreadNotes = () => readInbox().some((x) => !x.read);
function takeNotes() {
  const all = readInbox();
  const unread = all.filter((x) => !x.read);

  if (unread.length === 0) return '';

  for (const x of unread) x.read = Date.now();

  try { fs.writeFileSync(INBOX_FILE, `${all.map((x) => JSON.stringify(x)).join('\n')}\n`); } catch { /* 下回再给她看一遍也不要紧 */ }

  return `[家里人给我留的话]\n${unread.map((x) => `- ${x.from || '家里人'}：${String(x.text).slice(0, 600)}`).join('\n')}`;
}

function remember(lines) {
  const {day} = bjNow();
  const add = lines.map((s) => String(s).replaceAll(/\s+/g, ' ').trim()).filter(Boolean).map((s) => `- ${day} ${s.slice(0, 200)}`);

  if (add.length > 0) fs.appendFileSync(NOTES_FILE, `${add.join('\n')  }\n`);

  return add.length;
}

// ── 消息段 → 文字 ────────────────────────────────────────────────────────────
function segsOf(ev) {
  const m = ev?.message;

  if (Array.isArray(m)) return m;
  if (typeof m === 'string') return [{ type: 'text', data: { text: m } }];

  return [];
}

async function main() {
  const cfg = readJson(path.join(HERE, 'config.json'), null);

  if (!cfg?.enabled) { log('config.enabled = false，不启动');

 return; }

  const L = { maxCallsPerHour: 60, maxRepliesPerTurn: 3, siblingMaxRounds: 6, siblingRoundWindowMin: 10, debounceMs: 2000, debounceMaxMs: 5000, ...cfg.limits };
  const exe = findCodexExe(cfg.codexExe); // 2026-12-18 只用来开机查一下有没有；商店版 Codex 自己更新后旧目录会删，每回合用的时候再找一次（找过会缓存，目录没了才重找）

  if (!exe) throw new Error('找不到 Codex（商店版 OpenAI.Codex 没装或装坏了）');

  const ownerId = String(cfg.ownerQQ), sisterId = String(cfg.sisterQQ), fishId = String(cfg.fishQQ), selfId = String(cfg.selfQQ);
  const family = new Map([[ownerId, '老大'], [sisterId, '大姐小克'], [fishId, '二姐鲸鲸']]);
  const profile = readJson(PROFILE_FILE, { nickname: '防御龙', signature: '', mood: '' });
  let brain = null; // 2026-12-16 脑子（brain-tick.mjs），下面收消息之前起；身体睡下时叫它夜里整理
  const body = startSanmeiBody({ cfg, log, stateDir: STATE_DIR, onSleep: (mode) => brain?.onSleep(mode) }); // 2026-12-16 身体（见 body-tick.mjs）

  // 2026-12-16 工具箱：先起（最多等 40 秒），起不来不耽误说话——家里那七样退回 home-acts.mjs 手写的，别的工具等它自己重起
  const hub = createToolHub({ servers: TOOL_SERVERS, imgDir: path.join(STATE_DIR, 'work', 'tool-img'), log, onToolError: noteToolError });
  const hubUp = await Promise.race([hub.start(), new Promise((res) => { setTimeout(() => res(null), 40e3).unref?.(); })]).catch(() => null);
  log(`工具箱：${hubUp ? `起来了 ${hubUp.up.join('、') || '（一个都没有）'}${hubUp.down.length > 0 ? `，没起来 ${hubUp.down.join('、')}` : ''}` : '等了 40 秒还没好，后台接着起'}，能用 ${hub.names().length} 个工具`);
  const personaCatalog = hub.catalog();
  const personaHash = toolsHashOf(personaCatalog);
  const personaFile = writeRunPersona(personaCatalog);

  const { SnowLumaWebSocketClient, text } = await import('@snowluma/sdk');
  const { url, accessToken } = onebotConn(cfg);
  const bot = new SnowLumaWebSocketClient({ url, accessToken, reconnect: true });
  bot.on('open', () => log('QQ 已连接'));
  bot.on('close', () => log('QQ 断开，等重连'));
  bot.on('error', (e) => log('QQ 连接出错：', e?.message ?? ''));

  const groupNames = new Map();
  async function groupName(gid) {
    if (groupNames.has(gid)) return groupNames.get(gid);

    try { const r = await bot.request('get_group_info', { group_id: Number(gid) }); const n = r?.data?.group_name;

 if (n) groupNames.set(gid, n);

 return n || gid; } catch { return gid; }
  }

  /** 她现在叫什么：昵称 + 「三妹」等。群里有人叫到就算叫她。 */
  const callNames = () => [profile.nickname, '三妹', '防御龙', 'GPT', 'gpt', 'Gpt', ...(cfg.callNames || [])].filter(Boolean);

  // 2026-12-16 表情本、梗本、眼睛（intake.mjs；跟姐姐们同一套，按她的脑子 sanmei/home/脑子）
  const request = (action, params) => bot.request(action, params);
  const stickers = sanmeiStickerBook({ log });
  const memeBook = sanmeiMemeBook({ log, ownerName: () => ownerCall('sanmei', ROOT) });
  const eyes = createSanmeiEyes({ request, cfg, imgDir: IMG_DIR, log, stickers, memeBook });
  const memeOn = () => cfg.memeBook?.enabled !== false;
  const memeAudience = (k) => audienceOf(k, { ownerId, sisterId, fishId, houseIds: policy.houseIds(cfg) });
  /** 她说出去的话里用上了梗本里的梗：记一次（加固，梗本 noteUse）。 */
  const noteMemeUse = (k, said) => { try { if (memeOn() && said) memeBook.noteUse(String(said), { audience: memeAudience(k) }); } catch { /* 记不下就算了 */ } };
  process.on('exit', () => { try { stickers.flush(); memeBook.flush(); } catch { /* 退出时写不下就算了 */ } });

  const myMsgIds = new Set();
  /**
   * 一条消息 → { text 给她看的整句（含引用）、body 她这句本身、images 图的 ref、atMe、atOthers、quoteWho、quoteSelf、quoted }。
   * 2026-12-16：小黄脸写名字、卡片 / 文件解析成字、合并转发展开（里面的图也拿出来）、表情本（见过的表情带次数和她记的）、带字的表情包也下图、
   * 引用的不在这里的记录里就问 QQ 要原话（跟大姐 expandEvent 一样）。
   */
  async function segText(ev, key, fromName = '') {
    const out = [];
    const segs = segsOf(ev);
    const mid = ev?.message_id == null ? null : String(ev.message_id);
    const images = imageRefsOf(segs, mid);
    const label = stickerLabeler(stickers, segs, { msgId: mid, from: fromName });
    const atOthers = [];
    let replyTo = null, atMe = false, quoteWho = '', quoteSelf = false;

    for (const s of segs) {
      const d = s.data || {};
      const lab = ['image', 'mface', 'face'].includes(s.type) ? label(s) : '';

      if (lab) { out.push(lab); continue; }

      const sl = segLabel(s); // 小黄脸、卡片、文件

      if (sl !== null) { out.push(s.type === 'file' && mid ? sl.replace(/\]$/, `，消息号 ${mid}]`) : sl); continue; } // 文件：qq_read_file 填这个消息号

      switch (s.type) {
        case 'text': { out.push(d.text || ''); break;
        }

        case 'at': {
          const q = String(d.qq ?? '');

          if (q === selfId) { atMe = true; out.push(`@${profile.nickname || '我'}`); } else if (q === 'all') out.push('@全体成员');
          else { const nm = family.get(q) || d.name || `${q.slice(0, 3)}…`;

            atOthers.push(nm);
            out.push(`@${nm}`); }

          break;
        }

        case 'reply': { replyTo = String(d.id ?? ''); break;
        }

        case 'image': {
          const sum = d.summary && d.summary !== '[图片]' ? d.summary : '';
          out.push(sum ? `[表情：${sum}]` : '[图片]'); // 带字的表情包也下图（images 已经按段取了）

          break;
        }

        case 'mface': { out.push(`[表情：${d.summary || ''}]`); break;
        }

        case 'record': { // 2026-12-16 耳朵：跟姐姐们同一只（src/ear.js，听写 + 语气记进 共享/耳朵/语音-sanmei.jsonl），听不了退回「[语音]」
          try { const { hearQqRecord } = await import('../src/ear.js');

            out.push(await hearQqRecord(d, { who: 'sanmei' })); } catch { out.push('[语音]'); }

          break;
        }

        case 'video': { out.push('[视频（我看不了）]'); break;
        }

        case 'forward': { // 2026-12-16 合并转发展开（大姐同款：最多 30 条，每条 120 字），里面的图也拿出来
          const f = await expandForward(request, d);

          if (f) { out.push(`\n${f.text}\n`); images.push(...f.refs.map((r) => ({ ...r, mid }))); } else out.push('[合并转发的聊天记录]');

          break;
        }

        case 'poke': { out.push('[戳一戳]'); break;
        }

        default: { out.push(`[${s.type}]`);
        }
      }
    }

    let quoted = '';

    if (replyTo) {
      const h = hist(key).find((x) => String(x.mid) === replyTo);

      quoteSelf = myMsgIds.has(replyTo) || Boolean(h && h.uid === selfId);

      if (h) { quoted = `（回复 [#${h.n}] ${h.who}「${String(h.text).slice(0, 30)}」）`; quoteWho = h.uid === selfId ? '' : h.who; } else {
        // 不在这里的记录里：问 QQ 要原话（引用里的图也拿出来）
        try {
          let timer;
          const r = await Promise.race([request('get_msg', { message_id: Number(replyTo) || replyTo }), new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('超时')), 8000); })]).finally(() => clearTimeout(timer));
          const m = r?.data ?? r;
          const u = String(m?.sender?.user_id ?? '');
          const who = u === selfId ? '我' : family.get(u) || m?.sender?.card || m?.sender?.nickname || '某人';

          quoteSelf ||= u === selfId;
          quoteWho = u === selfId ? '' : who;
          const said = plainText(m?.message, m?.raw_message).replaceAll(/\s+/g, ' ').slice(0, 30);
          quoted = said ? `（回复 ${who}「${said}」）` : '（回复了一条更早的消息）';
          images.unshift(...imageRefsOf(m?.message, replyTo).map((x) => ({ ...x, from: 'quote' })));
        } catch { quoted = '（回复了一条更早的消息）'; }
      }

      if (quoteSelf) atMe = true;
    }

    const body = out.join('').trim();

    return { text: (quoted + body).trim(), body, images, atMe, atOthers, quoteWho, quoteSelf, quoted: Boolean(replyTo) };
  }

  // 每个会话的消息号从 1 往上数（[#n]），她引用时填这个号
  const counters = readJson(path.join(STATE_DIR, 'counters.json'), {});
  const nextN = (key) => { counters[key] = (counters[key] || 0) + 1;

 try { writeJson(path.join(STATE_DIR, 'counters.json'), counters); } catch {}

 return counters[key]; };

  // ── 跟姐姐们的来回上限：两个程序互回停不下来的保险丝 ───────────────────────
  const siblingRounds = new Map(); // key → [时间...]（她回姐姐们的次数，没人类插话时累计）
  // 2026-12-16 老大：小房子跟私聊一样，姐妹俩也没有来回上限（10-24 就取消了），siblingMaxRounds=0 就是不限；花费保护靠每小时次数
  const siblingOk = (key) => {
    if (!(Number(L.siblingMaxRounds) > 0)) return true;

    const now = Date.now(), win = L.siblingRoundWindowMin * 60e3;
    const arr = (siblingRounds.get(key) || []).filter((t) => now - t < win);
    siblingRounds.set(key, arr);

    return arr.length < L.siblingMaxRounds;
  };

  const noteSiblingRound = (key) => siblingRounds.set(key, [...(siblingRounds.get(key) || []), Date.now()]);
  const humanSpoke = (key) => siblingRounds.delete(key);

  // ── 用量保险丝 ─────────────────────────────────────────────────────────────
  const calls = [];
  const callBudgetOk = () => { const now = Date.now();

 while (calls.length > 0 && now - calls[0] > 3600e3) calls.shift();

 return calls.length < L.maxCallsPerHour; };

  // ── 排队：一个会话攒几秒再回；全家一次只想一件事 ─────────────────────────
  const pending = new Map(); // key → { timer, reason, images:[] }
  const queue = [];
  let busy = false;
  // 2026-12-16 小房子三个人（src/house-turns.js）：到点先看一眼，姐姐们正往外发、或比你先排上才让一下（一样早二姐、大姐先），
  // 最多让 houseTiming.sanmeiYieldMaxSec（默认 40 秒，跟二姐一样），让完留 sanmeiAfterOtherSec（默认 2 秒）等她最后一句到
  const seat = createHouseSeat({ root: ROOT, who: 'sanmei' });
  seat.init();
  const HT = { yieldMs: (Number(cfg.houseTiming?.sanmeiYieldMaxSec) || 40) * 1e3, afterMs: (Number(cfg.houseTiming?.sanmeiAfterOtherSec) || 2) * 1e3 };
  // 2026-12-17 小房子保底（src/house-wake.js）：姐姐们说的没叫到你，15 分钟里也没被叫过、自己没说过话，就叫你一次看一眼（睡着不叫）
  const houseFollow = createHouseFollow(); // 12-17 接话（src/house-wake.js）
  const houseGlance = createHouseGlance({
    onGlance: () => {
      const hk = houseKey();
      if (!hk || body.asleep()) return;
      log('小房子有一阵没人叫你的话了，叫她看一眼');
      schedule(hk, '小房子里有一阵没人叫你的话了，你来看一眼。', []);
    }
  });

  function schedule(key, reason, images = []) {
    const p = pending.get(key) || { reason, images: [], first: Date.now() };
    p.reason = reason || p.reason;
    p.images.push(...images);
    clearTimeout(p.timer);
    if (key === houseKey() && seat.get().state === 'idle') seat.set('pending');
    // 2026-12-16 攒消息：静 debounceMs 就开想，但从第一句起最多等 debounceMaxMs（别人一直说也不再一直往后拖）
    const wait = Math.max(0, Math.min(L.debounceMs, p.first + L.debounceMaxMs - Date.now()));
    p.timer = setTimeout(function fire() { if (key === houseKey()) { const y = Date.now() - p.first < HT.yieldMs ? seat.yieldTo(p.first) : null;

 if (y || p.yielding) { if (!p.yielding) log(`小房子：${y.who === 'sister' ? '大姐' : '二姐'}${y.sending ? '正往外发' : '先排上了'}，等一下再开口`); p.yielding = Boolean(y); p.timer = setTimeout(fire, y ? 1000 : HT.afterMs);

 return; } }

 pending.delete(key);

 const queued = queue.find((q) => q.key === key); // 2026-12-16 图跟姐姐们一样一次最多看 9 张（多给几个，没附的也说一声）；已经在排队的并进那一次

 if (queued) queued.images = [...(queued.images || []), ...p.images].slice(-(VIEW_BATCH + 6)); else queue.push({ key, reason: p.reason, images: p.images.slice(-(VIEW_BATCH + 6)) });

 pump(); }, wait);
    pending.set(key, p);
  }

  async function pump() {
    if (busy) return;

    const job = queue.shift();

    if (!job) return;

    busy = true;

    const hk = houseKey();

    if (job.key === hk) seat.set('thinking'); // 小房子这一轮：从开始想到最后一句发完都算 thinking

    try { await turn(job); } catch (error) { log('这一轮出错：', error?.stack || error?.message || error); }

    if (job.key === hk) seat.set(pending.has(hk) || queue.some((q) => q.key === hk) ? 'pending' : 'idle');

    busy = false;
    pump();
  }

  /**
   * 2026-12-16 看图跟姐姐们一样（intake.mjs createSanmeiEyes）：家里带内网防护的下载器（DoH 查真实地址）、一次 9 张、动图抽帧拼图、大图缩小、
   * 太大 / 没取到的说一声；记过印象的表情不再附；图里的字对梗本和梗百科。返回 { files, note }，只留最近 30 张。
   */
  async function fetchImages(refs, key = '') {
    try { return await eyes.view(refs, { sessionKey: key }); } catch (error) { log('看图出错：', error?.message ?? error);

      return { files: [], note: '' }; }
  }

  function placeLabel(key, gname) {
    if (key === houseKey()) return `我们家的小房子（群「${gname}」，老大、大姐、二姐和我，跟私聊一样）`; // 12-16 小房子算私聊
    if (key.startsWith('group:')) return `群「${gname}」`;

    const uid = key.slice(8);

    return family.has(uid) ? `${family.get(uid)}的私聊` : '一个人的私聊';
  }

  // ── 一个会话（12-15 老大：能跟小克一样就一样）─────────────────────────────
  // 所有私聊、群都接着同一个 Codex 会话说；会话太长（上回合输入超过 rolloverTokens）就换新会话，
  // 新会话开头交接：QQ 资料、本子、各处最近聊的。shown[key] = 这个会话里她已经看过的最后一句的号。
  const SESSION_FILE = path.join(STATE_DIR, 'session.json');
  const session = { threadId: null, startedAt: 0, turns: 0, lastInput: 0, fails: 0, shown: {}, past: [], nextWakeAt: 0, ...readJson(SESSION_FILE, {}) };
  const saveSession = () => { try { writeJson(SESSION_FILE, session); } catch (error) { log('会话记录写不下：', error?.message ?? error); } };

  const ROLL_AT = Number(cfg.rolloverTokens) || 250_000;
  const houseKey = () => { const g = [...policy.houseIds(cfg)][0]; // houseIds 是 Set（12-16 修：原来取 [0] 永远是空的）

 return g ? `group:${g}` : null; };

  const keyOfFile = (f) => f.replace(/\.json$/, '').replace(/^(private|group)_/, '$1:');
  const spoken = (x) => !x.silent;
  // 2026-12-16 梗本认出的（note，跟大姐一样附在那句后面，聊天记录里照原话）、群里这句对谁说（dir，大姐的 〔…〕）
  const line = (x) => `[#${x.n}] ${x.uid === selfId ? '我' : x.who}：${x.text}${x.note ? ` ${x.note}` : ''}${x.dir ? ` 〔${x.dir}〕` : ''}`;

  function allKeys() {
    try { return fs.readdirSync(HIST_DIR).filter((f) => /^(private|group)_\d+\.json$/.test(f)).map(keyOfFile); } catch { return []; }
  }

  /** 这处还没给她看过的句子（她自己说的不算）。 */
  function unseen(key) {
    const h = hist(key);
    const seenUpTo = h.findLastIndex((x) => x.uid === selfId);
    const shownN = session.shown[key] || 0;

    return h.slice(seenUpTo + 1).filter((x) => x.n > shownN);
  }

  const markShown = (key) => { const h = hist(key);

 if (h.length > 0) session.shown[key] = h.at(-1).n; };

  /** 新会话开头：别处最近聊的（最近三天里最活跃的四处，每处最后 12 句）。 */
  async function otherPlaces(curKey) {
    const since = Date.now() - 3 * 86_400e3;
    const keys = allKeys().filter((k) => k !== curKey)
      .map((k) => ({ k, at: hist(k).at(-1)?.at || 0 })).filter((x) => x.at > since)
      .sort((a, b) => b.at - a.at).slice(0, 4);
    const out = [];

    for (const { k } of keys) {
      const lines = hist(k).filter(spoken).slice(-12);
      const g = k.startsWith('group:') ? await groupName(k.slice(6)) : '';
      out.push(`[${placeLabel(k, g)}最近聊的（旧→新）]\n${lines.map(line).join('\n')}`);
      markShown(k);
    }

    return out;
  }

  /** 自己醒的时候：各处有她还没看过的，每处最多给 10 句。 */
  async function unseenElsewhere() {
    const out = [];

    for (const k of allKeys()) {
      const u = unseen(k).filter(spoken);

      if (u.length === 0) continue;

      const g = k.startsWith('group:') ? await groupName(k.slice(6)) : '';
      out.push(`[${placeLabel(k, g)}，我还没看的${u.length > 10 ? `（共 ${u.length} 句，给最后 10 句）` : ''}]\n${u.slice(-10).map(line).join('\n')}`);
      markShown(k);
    }

    return out;
  }

  async function buildPrompt({ key, reason, isSelf, isGroup, isHouse = false, gname, fresh, images, newSession, toolsNote = '', imagesNote = '', peekDraft = null }) {
    const now = bjNow();
    const parts = [isSelf ? `[现在是北京时间 ${now.text}。没人找我，我自己醒了一下${reason ? `（${reason}）` : ''}。这回 replies 发不出去；想找谁说话用 also_send，没事就都给空的。]`
      : `[现在是北京时间 ${now.text}。这里是${placeLabel(key, gname)}。${reason}]`];
    parts.push(...body.blocks({ key, isGroup, isSelf, fresh, recent: hist(key), selfId, newSession, roleOf: (u) => (u === ownerId ? 'owner' : u === sisterId ? 'sister' : u === fishId ? 'fish' : '') })); // 12-16 想念按人拆开：大姐、二姐分开认 // 2026-12-16 身上、刚醒
    // 2026-12-16 脑子那几块（当下、碰到你的、余温、心、梦、此刻的我……可能想起的）：说过的记账，这一回合跑成了才记（turn 里 commit / discard）
    try { parts.push(...await (brain?.blocks({ key: isSelf ? '' : key, isGroup, isSelf, fresh, recent: isSelf ? [] : hist(key), newSession: newSession || brainFull }) ?? [])); } catch (error) { log('[脑子] 这回合的块没拼成：', error?.message ?? error); }
    const inbox = takeNotes();

    if (inbox) parts.push(inbox);

    if (newSession) {
      parts.push(`[这是新会话的开头（${session.rotateNote || '前一个会话太长了，换了一个'}）。下面是交接：我的 QQ 资料、本子、各处最近聊的。]`, // 12-16 睡醒换的写睡醒，别的照旧
        `[我现在的 QQ 昵称：${profile.nickname || '（没设）'}；个性签名：${profile.signature || '（空的）'}；上回的心情：${profile.mood || '（没记）'}]`,
        `[我的本子（我自己记的）]\n${notesText()}`, ...await otherPlaces(key));
      try { parts.push(...(brain?.handoff?.({ old: session.past.at(-1) }) ?? [])); } catch (error) { log('[脑子] 交接没拼成：', error?.message ?? error); } // 2026-12-16 补齐：心情、瞬间、交接.md、碎碎念、轮回

      if (!isSelf) {
        const h = hist(key);
        const older = h.slice(0, h.length - fresh.length).filter(spoken).slice(-30);
        parts.push(older.length > 0 ? `[这里前面聊过的（旧→新）]\n${older.map(line).join('\n')}` : '[这里前面没聊过]');
      }
    }

    if (toolsNote) parts.push(toolsNote);

    const acted = pendingActs.get(key);

    if (acted) { parts.push(actsBlock(acted), isSelf ? '[想接着做别的就再写 do；没事了 do 给空的。]' : '[这是刚才那几件事的结果。要接着跟这里说就写 replies；想接着做就再写 do；都没有就都给空的。]'); pendingActs.delete(key); }

    if (isSelf) parts.push(...await unseenElsewhere());
    else if (fresh.length > 0) parts.push(`[新来的消息]\n${fresh.map(line).join('\n')}`);

    // 2026-12-16 群里这批有几条是冲我来的（src/addressee.js，大姐同款；只给事实）。小房子算私聊，但三个人一块儿说话，这句照给（大姐在小房子也有）
    const dirFact = (isGroup || isHouse) && fresh.length > 0 ? batchDirectionFact(fresh.filter((x) => x.uid !== selfId)) : '';

    if (dirFact) parts.push(`[${dirFact}]`);
    // 2026-12-16 发前看一眼（src/peek-before-send.js，姐姐们同一套）：上回合想好的话压住了没发，这回合给她看后来那几条
    if (peekDraft?.length) parts.push(`[我刚才想好要说 ${peekDraft.map((l) => `「${l}」`).join('')}，还没发；我开始想之后这里又来了新的（就是上面新来的消息）。照发就原样再写一遍，想改就改，不发就 replies 给空的，我自己定。]`);

    if (imagesNote) parts.push(imagesNote);
    else if (images.length > 0) parts.push(`[新消息里的图片附在后面了，共 ${images.length} 张]`);

    // 2026-12-16 老大：白珑接不上大姐二姐说话——这句让她在小房子一半回合都不开口；小房子算私聊（isGroup 已是 false），只有外面的群给
    if (isGroup) parts.push('[群里不是每句都要接；没叫我、跟我无关就 replies 给空的。]');

    return parts.filter(Boolean).join('\n\n');
  }

  // ── 往外发 ────────────────────────────────────────────────────────────────
  const sendTo = async (key, segs) => (key.startsWith('group:') ? bot.sendGroupMessage(Number(key.slice(6)), segs) : bot.sendPrivateMessage(Number(key.slice(8)), segs));
  const cleanLines = (arr) => (Array.isArray(arr) ? arr : []).map((s) => String(s).trim()).filter(Boolean).slice(0, L.maxRepliesPerTurn);
  const pause = (next) => new Promise((res) => setTimeout(res, 900 + Math.min(2500, next.length * 120)));

  function rememberMine(key, mid, txt) {
    if (mid != null) {
      myMsgIds.add(String(mid));

      if (myMsgIds.size > 300) myMsgIds.delete(myMsgIds.values().next().value);
    }

    pushHist(key, { n: nextN(key), mid: mid == null ? null : String(mid), uid: selfId, who: '我', text: txt, at: Date.now() });
    noteMemeUse(key, txt); // 2026-12-16 梗本：她说出去的话里用上了梗就记一次（大姐 logChatEvent 同款）
  }

  // 2026-12-17 群里写「@名字」（家里人：老爹、大姐、二姐）发出去就是真的 @
  const lineSegs = (key, line) => (key.startsWith('group:') ? mentionSegments(line, familyRoster({ owner: ownerId, fish: fishId, sister: sisterId }, selfId), text) : text(line));

  /** 一条条发出去；第一条可以带引用（引用失败就不带再发一次）。返回发出去几条。 */
  async function sendLines(key, lines, quote = null) {
    let n = 0;

    for (let i = 0; i < lines.length; i++) {
      const segs = i === 0 && quote ? [{ type: 'reply', data: { id: String(quote.mid) } }, ...lineSegs(key, lines[i])] : lineSegs(key, lines[i]);

      try {
        const res = await sendTo(key, segs).catch((error) => (i === 0 && quote ? sendTo(key, lineSegs(key, lines[i])) : Promise.reject(error)));
        rememberMine(key, res?.message_id ?? res?.data?.message_id, lines[i]);
        if (key === houseKey()) { seat.noteSent(lines[i]); houseGlance.woke(); houseFollow.spoke(); } // 小房子：姐姐们看这个知道你正往外发；12-17 自己说过话，保底重新算
        n++;
      } catch (error) { log('发送失败：', error?.message ?? error); }

      if (i < lines.length - 1) await pause(lines[i + 1]);
    }

    return n;
  }

  async function applyProfile(d) {
    if (Array.isArray(d.remember) && d.remember.length > 0) log(`记进本子 ${remember(d.remember)} 条`);
    if (d.mood) { profile.mood = String(d.mood).slice(0, 80); writeJson(PROFILE_FILE, profile); }

    if (d.set_nickname && d.set_nickname.trim() && d.set_nickname.trim() !== profile.nickname) {
      const nn = d.set_nickname.trim().slice(0, 24);

      try { await bot.request('set_qq_profile', { nickname: nn }); log(`改了昵称：${profile.nickname} → ${nn}`); profile.nickname = nn; writeJson(PROFILE_FILE, profile); } catch (error) { log('改昵称失败：', error?.message ?? error); }
    }

    if (typeof d.set_signature === 'string' && d.set_signature.trim() && d.set_signature.trim() !== profile.signature) {
      const sg = d.set_signature.trim().slice(0, 80);

      try { await bot.request('set_self_longnick', { longNick: sg }); log(`改了签名：${sg}`); profile.signature = sg; writeJson(PROFILE_FILE, profile); } catch (error) { log('改签名失败：', error?.message ?? error); }
    }

    if (d.set_avatar && IMAGES[d.set_avatar]) {
      try { await bot.request('set_qq_avatar', { file: `base64://${fs.readFileSync(path.join(HERE, 'assets', IMAGES[d.set_avatar])).toString('base64')}` }); log(`换了头像：${d.set_avatar}`); profile.avatar = d.set_avatar; writeJson(PROFILE_FILE, profile); } catch (error) { log('换头像失败：', error?.message ?? error); }
    }
  }

  /** also_send：顺手给别处发话（老大、大姐、二姐私聊，小房子群）。跟姐姐们的也算来回轮数。 */
  async function alsoSend(list, curKey) {
    const targets = { 老大: `private:${ownerId}`, 大姐: `private:${sisterId}`, 二姐: `private:${fishId}`, 小房子: houseKey() };

    for (const a of (Array.isArray(list) ? list : []).slice(0, 2)) {
      const k = targets[a?.to];
      const lines = cleanLines(a?.lines);

      if (!k || k === curKey || lines.length === 0) continue;

      const toSibling = a.to !== '老大';

      if (toSibling && !siblingOk(k)) { log(`想给${a.to}发，但跟姐姐们来回太多了，这阵先不发`); continue; }

      const n = await sendLines(k, lines);
      markShown(k);

      if (n > 0) { log(`顺手给${a.to}发了 ${n} 条`);

 if (toSibling) noteSiblingRound(k); }
    }
  }

  // ── 用自己的声音说一句（2026-12-16，声音她自己挑的，配方在 D:\voice-feiyu\voices.json 的 cfg.voice.name）──
  // 跟大姐一样一小时最多 voice.perHour 条；新电脑没 N 卡，合成走处理器，一句要几十秒到两分钟。
  const VOICE_CFG = { name: 'sanmei', perHour: 6, timeoutMs: 360_000, ...cfg.voice };
  const VOICE_LOG = path.join(STATE_DIR, 'voice-sends.json');

  async function sendVoice(key, said) {
    const t = String(said ?? '').trim().slice(0, 120);

    if (!t || VOICE_CFG.enabled === false) return false;

    const sent = readJson(VOICE_LOG, []).filter((x) => Date.now() - x < 3600e3);
    // 2026-12-16 声带：跟大姐 qq_send_voice 一样记进 共享/声带/说-sanmei.jsonl（不记原话和号码；控制台声带块读这本）
    const throat = sanmeiUtterance({ text: t, key, perHour: VOICE_CFG.perHour, root: ROOT });

    if (sent.length >= VOICE_CFG.perHour) { log(`这一小时已经发了 ${sent.length} 条语音，这句不发：${t}`); throat.finish({ blocked: 'hour' });

 return false; }

    try {
      const { speakVia, VOICE_URL } = await import('../src/voice-service.js');
      const { voiceServiceUp } = await import('../src/organs/larynx-organ.js');
      throat.warm(await voiceServiceUp(VOICE_URL).catch(() => null));
      const t0 = Date.now();
      const wav = await speakVia({ text: t, voice: VOICE_CFG.name, timeoutMs: VOICE_CFG.timeoutMs });
      throat.synthesized({ how: 'synth', file: wav, ms: Date.now() - t0 });
      const res = await sendTo(key, [{ type: 'record', data: { file: wav } }]);
      writeJson(VOICE_LOG, [...sent, Date.now()]);
      throat.finish({ sent: true, verified: null });
      rememberMine(key, res?.message_id ?? res?.data?.message_id, `（发了条语音）${t}`);
      log(`发了条语音（合成 ${Math.round((Date.now() - t0) / 1000)} 秒）`);

      return true;
    } catch (error) {
      throat.finish({ sent: false, error });
      log('语音没发出去：', error?.message ?? error);

      return false;
    }
  }

  // ── 自己醒（跟大姐的「下次自己醒」一样）──────────────────────────────────
  let wakeTimer = null;
  // 2026-12-16 跟大姐一样（HORMONE_FALLBACK_MIN）：激素叫醒开着时，想找人、想去看看她自己会醒（下面 urgeWatch），程序定的只留六个钟头兜底
  const HORMONE_WAKE_ON = cfg.hormoneWake?.enabled !== false && cfg.hormones?.enabled !== false;
  const DEFAULT_WAKE_MIN = HORMONE_WAKE_ON ? Number(cfg.hormoneWake?.fallbackMin) || 360 : Number(cfg.defaultWakeMin) || 240;

  function planWake(minutes, why = '') {
    const m = Math.min(720, Math.max(20, Number(minutes) || DEFAULT_WAKE_MIN));
    let at = Date.now() + m * 60e3;
    const h = Number(bjNow(at).hm.slice(0, 2));

    // 程序替她定的（她没说几点醒）不在北京时间半夜一点到七点叫她
    if (!minutes && h >= 1 && h < 7) at += ((7 - h) * 60 + 30) * 60e3;

    scheduleWakeAt(at);
    log(`下次自己醒：${bjNow(at).text}${why}`);
  }

  function scheduleWakeAt(at) {
    clearTimeout(wakeTimer);
    session.nextWakeAt = at;
    saveSession();
    wakeTimer = setTimeout(() => {
      if (!queue.some((q) => q.key === 'self')) queue.push({ key: 'self', reason: '', images: [] });

      pump();
    }, Math.max(5000, at - Date.now()));
  }

  // ── 一回合 ────────────────────────────────────────────────────────────────
  // 在家里做的事的结果（等下一回合递给她）、连着做了几回、最近在哪说话（报「在干嘛」用）
  const pendingActs = new Map(), actChain = new Map();
  let lastTalk = { key: '', at: 0 };

  /** 她这会儿在干嘛（家里每分钟报一次位置用，跟大姐的 sisterDoing 一个意思）。 */
  function sanmeiDoing() {
    if (body.asleep()) return 'sleep';
    if (Date.now() - lastTalk.at > 10 * 60e3) return 'idle';

    const k = lastTalk.key;

    if (k === houseKey()) return 'house';
    if (k === `private:${ownerId}`) return 'owner';
    if (k === `private:${sisterId}` || k === `private:${fishId}`) return 'sanmeiTalk'; // 12-16 跟姐姐们私聊：在自己屋门口

    return k.startsWith('group:') ? 'group' : 'idle';
  }

  let brainFull = false; // 新会话第一回合没跑成、会话号却已经记下了：脑子那几块下回合当新会话整份再给

  // 2026-12-16 睡着时攒下的「为什么醒」（程序的钟、心里冒的念头、妈妈回信……），醒了那一回合一起带上
  let deferredWhy = '';
  const joinWhy = (a, b) => [...new Set([a, b].flatMap((x) => String(x || '').split('；')).map((x) => x.trim()).filter(Boolean))].join('；').slice(0, 300);

  /**
   * 2026-12-16 发前看一眼（src/peek-before-send.js，姐姐们同一套）：往群里（含小房子）发之前，她开始想（t0）之后这里又来了别人的话、且明显有关 →
   * 这回合这里的话先不发，马上再叫她一回合看那几条（照发 / 改 / 不发她定）。那一回合不再看；同一处 2 分钟内也不再压：最多多一轮。
   * 压住了返回 true。config.peekBeforeSend.enabled=false 关。
   */
  const peekHeldAt = new Map();
  function peekHold({ key, isGroup, peeked, t0, d }) {
    try {
      const draft = [...cleanLines(d.replies), ...(String(d.send_voice || '').trim() ? [String(d.send_voice).trim()] : [])];

      if (!isGroup || peeked || draft.length === 0 || cfg.peekBeforeSend?.enabled === false || Date.now() - (peekHeldAt.get(key) || 0) < 120e3) return false;

      const later = hist(key).filter((x) => x.at > t0 && x.uid !== selfId && !x.silent);
      const pr = later.length > 0 ? peekBeforeSend(later.map((x) => ({ text: x.text, toMe: Boolean(x.toHer) })), draft) : null;

      if (!pr) return false;

      peekHeldAt.set(key, Date.now());
      log(`[发前看一眼] ${key.startsWith('group:') ? '群里' : ''}又来了 ${later.length} 条（${pr.reasons.join('；') || '话多'}），这回合的先不发，再叫她看一眼`);
      const q = queue.find((x) => x.key === key);

      if (q) Object.assign(q, { peekDraft: draft, peeked: true }); else queue.push({ key, reason: '（我刚才想好的话还没发，这里又来了新的）', images: [], peekDraft: draft, peeked: true });

      setTimeout(pump, 0);

      return true;
    } catch (error) { log('[发前看一眼] 出错（照发）：', error?.message ?? error);

      return false; }
  }

  async function turn({ key, reason, images, peekDraft = null, peeked = false }) {
    const isSelf = key === 'self';

    // 2026-12-16 控制台让她睡、还没到点：只有老爹私聊叫得醒她，别处的等她醒了再看（醒来那一轮各处没看的照样给她）
    if (body.forcedUntil() > 0 && key !== `private:${ownerId}`) { log(`睡着呢（控制台让睡的），先不${isSelf ? '醒' : '回'}（${key}）`);

      if (isSelf && reason) deferredWhy = joinWhy(deferredWhy, reason);

      return; }

    // 2026-12-21 睡着了还排着的别处（睡下前就排上的、做事的结果）：先不回，醒了再看（来消息叫不叫得醒在收消息那里按睡眠深浅判过了）
    if (!isSelf && body.asleep()) { log(`睡着呢，${key} 先不回，醒了再看`);

      return; }

    // 2026-12-16 睡着了（身体自己睡下的）：程序定的钟、心里冒的念头这些不把她叫起来，攒着等她醒（醒了那一回合带上，见下面 watchWake）；
    // 来消息、被拍醒不醒在收消息那里按睡眠深浅判过了（跟姐姐们一样）
    if (isSelf && body.asleep()) { if (reason) deferredWhy = joinWhy(deferredWhy, reason);

      log(`睡着呢，先不醒${reason ? `（${reason}，醒了再说）` : ''}`);

      return; }
    const hadActs = pendingActs.has(key);

    // 2026-12-16 老大：跟二姐一样（10-31 定的），小房子当私聊看、老爹私聊，都不受每小时次数限；别的群照旧
    const unlimited = key === houseKey() || key === `private:${ownerId}`;

    if (!unlimited && !callBudgetOk()) {
      log(`这一小时已经想了 ${calls.length} 回，先不${isSelf ? '醒' : '回'}（${key}）`);

      if (isSelf) planWake(60, '（这小时想太多了，过会儿再醒）');

      return;
    }

    // 2026-12-16 老大：小房子算私聊（姐姐们那边也是）——提示、方向、激素都按私聊；轮流开口、发前看一眼照旧（那是三个人一块儿说话才要的）
    const isHouse = key === houseKey();
    const isGroup = key.startsWith('group:') && !isHouse;
    const gname = key.startsWith('group:') ? await groupName(key.slice(6)) : '';
    const fresh = isSelf ? [] : unseen(key).slice(-40);

    if (!isSelf && fresh.length === 0 && !pendingActs.has(key)) return;

    if (session.threadId && session.lastInput >= ROLL_AT) {
      log(`会话满了（上回合约 ${Math.round(session.lastInput / 1000)}k），换新会话`);
      session.past = [...session.past, { threadId: session.threadId, startedAt: session.startedAt, endedAt: Date.now(), turns: session.turns }].slice(-30);
      session.threadId = null;
    }

    const rotWhy = session.threadId ? brain?.rotateWhy?.({ startedAt: session.startedAt, lastInput: session.lastInput, roll: ROLL_AT }) : ''; // 2026-12-16 补齐：睡醒主动换会话（brain-tick / wake-extras.mjs）

    if (rotWhy) { log(`${rotWhy}，换新会话`); session.rotateNote = '睡了一觉醒来，换了一个新会话'; session.past = [...session.past, { threadId: session.threadId, startedAt: session.startedAt, endedAt: Date.now(), turns: session.turns }].slice(-30); session.threadId = null; }

    const newSession = !session.threadId;

    if (newSession) session.shown = {};

    // 2026-12-16 工具：她这回合在哪（qq-mcp 的工具不填 where 就发到这儿，衣柜那些按这儿认是不是别人的群；自己醒是空的）
    try { writeJson(path.join(STATE_DIR, 'current-peer.json'), { key: isSelf ? '' : key, at: Date.now() }); } catch { /* 写不下工具就按老大私聊算 */ }
    // 上一回合工具返回的图（存在 state/work/tool-img/），这回合附给她
    const actImgs = (pendingActs.get(key) || []).flatMap((x) => x.images || []).filter((f) => fs.existsSync(f)).slice(-4);
    // 工具目录：新会话的人设卡里已经带着就不重复；旧会话（卡上还没有）或目录变了，就在这回合递一次
    const catalog = hub.catalog();
    const hash = catalog ? toolsHashOf(catalog) : '';
    let toolsNote = '';

    if (hash && session.toolsHash !== hash) {
      if (!(newSession && hash === personaHash)) toolsNote = `[我现在能用的工具（跟大姐一样的一整套；do 里 tool 写名字，args 写参数；${HELP_LINE}。QQ 收发平时还是 replies / also_send，工具里发消息的那些是发到别处、发图、发语音、引用、@人用的）]\n${catalog}`;

      session.toolsHash = hash;
    }

    const seenImgs = images?.length > 0 ? await fetchImages(images, key) : { files: [], note: '' }; // 2026-12-16 先取图，附了哪几张、没看清的写进提示
    const prompt = await buildPrompt({ key, reason, isSelf, isGroup, isHouse, gname, fresh, images: images || [], newSession, toolsNote, imagesNote: seenImgs.note, peekDraft });

    if (!isSelf) markShown(key);

    const t0 = Date.now(); // 发前看一眼：她开始想之后这里又来的话
    const imgFiles = [...seenImgs.files, ...actImgs];
    calls.push(Date.now());
    const r = await (cfg.engine === 'appserver' ? askCodexResident : askCodex)({ exe: findCodexExe(cfg.codexExe) || exe, prompt, threadId: session.threadId, schemaFile: path.join(HERE, 'reply-schema.json'), personaFile,
      workDir: path.join(STATE_DIR, 'work'), model: cfg.model, effort: cfg.effort, images: imgFiles, log });

    if (r.threadId && newSession) { session.threadId = r.threadId; session.startedAt = Date.now(); session.turns = 0; session.cumInput = 0; session.rotateNote = ''; log(`开了新会话 ${r.threadId.slice(0, 8)}…`); }

    if (!r.ok) {
      brain?.discard();

      if (newSession && session.threadId) brainFull = true;

      session.fails = (session.fails || 0) + 1;
      if (toolsNote) session.toolsHash = ''; // 工具目录这回没递到，下回再递

      // 接不上旧会话（存档没了、坏了）连着两回，就换新会话
      // 2026-12-18 商店版 Codex 自己更新、旧目录删了，那一阵全是 spawn ENOENT，被当成会话坏了，早上那个会话白扔了：程序起不来不算会话的错
      const notSession = /ENOENT|spawn |找不到 Codex/.test(String(r.error ?? ''));

      if (!newSession && !notSession && session.fails >= 2) { log('旧会话连着两回接不上，下回换新会话'); session.threadId = null; session.fails = 0; }

      saveSession();
      log(`没想出来（${key}，${r.ms}ms）：${r.error}`);

      if (isSelf) planWake(60, '（这回没想出来）');

      return;
    }

    session.fails = 0;
    session.turns++;
    brain?.commit();
    brainFull = false;
    // 2026-12-16 接续会话时 Codex 报的输入是整个会话累计的：这回合多大 = 这次累计 − 上次累计
    const cum = r.usage?.input_tokens || 0;
    const prevCum = session.cumInput || 0;
    session.cumInput = cum;
    session.lastInput = r.lastInput || (cum > prevCum ? cum - prevCum : cum) || session.lastInput;
    saveSession();

    const d = r.data || {};
    log(`想好了（${key}，${r.ms}ms，会话第 ${session.turns} 回，约 ${Math.round(session.lastInput / 1000)}k）：回 ${d.replies?.length || 0} 条${d.also_send?.length ? `，另发 ${d.also_send.length} 处` : ''}${d.mood ? `，心情：${d.mood}` : ''}`);

    await applyProfile(d);

    let sentHere = 0;

    if (isSelf) {
      if (cleanLines(d.replies).length > 0) log('自己醒的时候写了 replies（没有「这里」，没发）');
    } else if (peekHold({ key, isGroup: isGroup || isHouse, peeked, t0, d })) {
      // 2026-12-16 发前看一眼：压住了，这回合这里的话（字、图、语音）先不发，马上再叫她一回合看后来那几条
    } else {
      const h = hist(key);
      const quote = d.quote == null ? null : h.find((x) => x.n === d.quote && x.mid);
      sentHere = await sendLines(key, cleanLines(d.replies), quote);

      if (d.send_image && IMAGES[d.send_image]) {
        try {
          await sendTo(key, [{ type: 'image', data: { file: `base64://${fs.readFileSync(path.join(HERE, 'assets', IMAGES[d.send_image])).toString('base64')}` } }]);
          rememberMine(key, null, `[发了自己的图：${d.send_image}]`);
          sentHere++;
        } catch (error) { log('发图失败：', error?.message ?? error); }
      }

      if (await sendVoice(key, d.send_voice)) sentHere++;

      if (sentHere === 0 && fresh.length > 0) pushHist(key, { n: nextN(key), mid: null, uid: selfId, who: '我', text: '（看到了，没回）', at: Date.now(), silent: true });
      if (sentHere > 0 && fresh.some((x) => x.uid === sisterId || x.uid === fishId) && !fresh.some((x) => x.uid === ownerId || !family.has(x.uid))) noteSiblingRound(key);

      markShown(key);
    }

    await alsoSend(d.also_send, isSelf ? null : key);
    saveSession();
    lastTalk = { key, at: Date.now() };

    // 2026-12-16 在家里做事、用工具：做完把结果递回给她（同一个地方再来一回合，最多连着 4 回——查资料要「搜→读→再读」——免得自己转圈）
    if (fresh.length > 0 || (isSelf && !hadActs)) actChain.set(key, 0);

    if (Array.isArray(d.do) && d.do.length > 0) {
      for (const x of doSaidTexts(d.do)) noteMemeUse(/^(?:group|private):/.test(x.where) ? x.where : key, x.text); // 2026-12-16 用工具发出去的话也算说出口（大姐同款）
      const results = await runHomeActs(d.do, { root: ROOT, place: isSelf ? '' : key, houseIds: [...policy.houseIds(cfg)], log, hub,
        sendImage: (k, buf) => sendTo(k, [{ type: 'image', data: { file: `base64://${buf.toString('base64')}` } }]) }); // 12-16 她拍的照片发到这里
      brain?.noteActs?.(results); // 2026-12-16 补齐：弹琴、读书这些记进身体动静；做过的事给换会话交接用
      const n = (actChain.get(key) || 0) + 1;
      actChain.set(key, n);

      if (n <= 4) {
        pendingActs.set(key, results);

        if (!queue.some((q) => q.key === key)) queue.push({ key, reason: '（刚才做的事有结果了）', images: [] });

        setTimeout(pump, 0);
      } else log('连着做了好几回事，这回结果不再递回去');
    }

    // 2026-12-21 只有她自己说了话、做了事、自己醒来想事才算醒着；别人在说、她看了没回不算（老大：躺了两个多钟头一直被当成醒着）
    if (isSelf || cleanLines(d.replies).length > 0 || String(d.send_voice || '').trim() || (d.also_send?.length || 0) > 0 || (Array.isArray(d.do) && d.do.length > 0)) body.noteActive?.();

    // 2026-12-21 她写了 sleep：跟大姐「去睡了：」一样真睡下；憋着先说一句，半分钟后叫她一声（去不去她定，十五分钟里再写一次就睡）
    if (String(d.sleep || '').trim()) {
      const sr = body.sleepSelf?.(String(d.sleep).trim(), { reason: d.mood || '' }) || {};

      if (sr.note) setTimeout(() => wakeSelf(`${sr.note}要去就先 bathroom toilet 去一趟，回来再写 sleep；不去也行，再写一次 sleep 就睡下。`), 30e3).unref?.();
    }

    if (d.wake_in_minutes) planWake(d.wake_in_minutes, '（她自己定的）');
    else if (isSelf) planWake(null);
  }

  // 2026-12-16 入住：每分钟跟家里报一次在干嘛（睡着回床、在小房子聊、闲着待在自己屋），跟大姐一样
  const reportHome = () => { try { reportWhere(ROOT, 'sanmei', sanmeiDoing()); } catch (error) { log('[家] 报位置出错：', error?.message ?? error); } };
  setInterval(reportHome, 60e3).unref?.();
  setTimeout(reportHome, 5e3);

  // ── 收消息 ─────────────────────────────────────────────────────────────────
  const whoOf = (uid, ev) => family.get(uid) || ev?.sender?.card || ev?.sender?.nickname || `QQ用户${uid.slice(0, 3)}…`;
  const roleOfUid = (u) => (u === ownerId ? 'owner' : u === sisterId ? 'sister' : u === fishId ? 'fish' : '');
  /** 2026-12-16 消息一到就记激素（大姐 hormoneIncoming 同款：睡着、没叫醒她的也算）；记上了这条标 hx，回合里不再记一遍。 */
  const hormoneIn = (msg, isGroup) => (body.incoming?.(msg, { isGroup, selfId, roleOf: roleOfUid }) ? { hx: true } : {});

  bot.onPrivateMessage(async (ev) => {
    const uid = String(ev?.user_id ?? '');

    if (!uid || uid === selfId) return;

    const key = `private:${uid}`;

    if (!privateAllowed(uid)) { log(`不认识的私聊，不回（${uid.slice(0, 3)}…）`);

 return; }

    const who = whoOf(uid, ev);
    const seg = await segText(ev, key, who);
    const { text: t, images } = seg;

    if (!t) return;

    const note = await memeNoteFor(seg.body, key); // 2026-12-16 梗本认出的附在那句后面（聊天记录里照原话）
    pushHist(key, { n: nextN(key), mid: String(ev.message_id ?? ''), uid, who, text: t, ...(note ? { note } : {}), ...hormoneIn({ uid, text: t }, false), at: Date.now() });

    if (uid === sisterId || uid === fishId) {
      if (!siblingOk(key)) { log(`跟${family.get(uid)}来回太多了，这阵先不接（${key}）`);

 return; }
    } else humanSpoke(key);

    if (!awakeFor({ kind: 'private', uid, text: t, by: who })) return; // 2026-12-16 睡着了：按睡眠深浅判醒不醒，没醒就等她醒了再看

    schedule(key, `${who}在私聊里找你。`, images);
  });

  bot.onGroupMessage(async (ev) => {
    const gid = String(ev?.group_id ?? '');
    const uid = String(ev?.user_id ?? ev?.sender?.user_id ?? '');

    if (!gid || !uid || uid === selfId) return;
    if (!groupAllowed(gid)) return;

    const key = `group:${gid}`;
    const who = whoOf(uid, ev);
    const seg = await segText(ev, key, who);
    const { text: t, images, atMe } = seg;

    if (!t) return;

    const crossNote = key === houseKey() && (uid === sisterId || uid === fishId) ? seat.crossNoteFor(uid === sisterId ? 'sister' : 'fish') : ''; // 12-16 交错：她开始想之后你又说过话
    const isHouse = policy.houseIds(cfg).has(gid);
    const houseSib = isHouse && (uid === sisterId || uid === fishId);
    // 2026-12-17 老大：小房子不再每句都叫你。姐姐们喊到你的唤醒词、@ 你、回复你才叫（老爹照叫，见 policy.mjs）；没叫到的 15 分钟保底看一眼
    const houseWord = houseSib ? Boolean(houseCalled({ text: seg.body ?? t, words: readHouseWords(houseWakeFile(STATE_DIR), 'sanmei'), atMe: atMe || seg.quoteSelf })) : false;
    const follow = houseSib && !houseWord && houseFollow.take(); // 12-17 接话：她刚在小房子说过话，姐姐们接着说的第一句也叫她
    const called = houseSib ? houseWord || follow : atMe || callNames().some((n) => n && t.includes(n));
    // 2026-12-16 这句在跟谁说（src/addressee.js 的 sanmei 那份）、梗本认出的：都只是事实，附在那句后面
    const dir = groupDir(gid, { seg, uid, who, house: isHouse });
    const note = await memeNoteFor(seg.body, key);
    const toHer = (called && !follow) || seg.quoteSelf; // 接话那句不一定是对她说的，不标
    pushHist(key, { n: nextN(key), mid: String(ev.message_id ?? ''), uid, who, text: crossNote ? `${t} ${crossNote}` : t, ...(note ? { note } : {}), ...(dir ? { dir } : {}),
      ...(toHer ? { toHer: true } : {}), ...(!toHer && (seg.atOthers.length > 0 || seg.quoteWho) ? { toOther: true } : {}), ...(seg.quoted ? { quoted: true } : {}),
      ...hormoneIn({ uid, text: t, toHer }, !isHouse), at: Date.now() }); // 小房子算私聊
    const isSibling = uid === sisterId || uid === fishId;

    if (!isSibling) humanSpoke(key);

    // 2026-12-16 睡着了：家里人叫、群里 @ 按睡眠深浅判，群友闲聊不醒。atMe 只算真 @ / 回复她（跟大姐一样）；叫名字交给 sleep-stages 按「叫」的用法认（names），
    // 小房子里聊到「三妹」不算叫
    if (!awakeFor({ kind: 'group', uid, gid, atMe, text: t, by: who })) return;

    const why = groupShouldWake({ gid, uid, text: t, called, follow, isSibling });

    if (houseSib) { if (why) houseGlance.woke(); else houseGlance.heard(); } // 2026-12-17 小房子保底
    if (!why) return;
    if (isSibling && !siblingOk(key)) { log(`群里跟姐姐们来回太多了，这阵先不接（${key}）`);

 return; }

    // 图：叫她的那条带上；小房子里家里人（老大、大姐、二姐）发的也带上（跟大姐 wantsHer 一样）。一回合最多看几张照旧（VIEW_BATCH，见 schedule / eyes.view）
    schedule(key, why, called || (isHouse && family.has(uid)) ? images : []);
  });

  // ── 回谁：跟姐姐们一样（规则见 policy.mjs） ─────────────────────────────────
  const policy = await import('./policy.mjs');
  const privateAllowed = (uid) => policy.privateAllowed({ cfg, uid });
  const groupAllowed = (gid) => policy.groupAllowed({ cfg, gid });
  const groupShouldWake = (x) => policy.groupShouldWake({ cfg, ...x, family, hist: hist(`group:${x.gid}`), selfId });

  // ── 2026-12-16 收消息的几样补齐（intake.mjs）──────────────────────────────────
  /** 梗本：别人说的是她梗本里的梗，那句后面附一句（大姐 memeBook.noteFor 同款）。 */
  async function memeNoteFor(text, key) {
    if (!memeOn() || !String(text || '').trim()) return '';

    try { return (await memeBook.noteFor(String(text), { sessionKey: key, audience: memeAudience(key) })) || ''; } catch { return ''; }
  }

  /** 群里这句在跟谁说（大姐 groupDirection 同款，side='sanmei'）。她自己在这之后说过话，上一句就接不上了。 */
  const lastDir = new Map();
  function groupDir(gid, { seg, uid, who, house }) {
    const h = hist(`group:${gid}`);
    const speaker = family.get(uid) || who;
    const others = [...new Set(h.slice(-15).filter((x) => x.uid !== selfId).map((x) => String(x.who)))];
    const p = lastDir.get(gid);
    const mine = h.findLast((x) => x.uid === selfId && !x.silent);
    const prev = p && !(mine && mine.at > p.at) ? p : null;
    const { label, r } = sanmeiDirection({ text: seg.body, speaker, toSelf: seg.atMe, atOthers: seg.atOthers, quoteWho: seg.quoteWho, quotedOther: seg.quoted && !seg.quoteSelf,
      selfNames: selfNamesFor(profile, cfg.callNames || []), ownerNames: [...new Set(['老大', ownerCall('sanmei', ROOT), '老爹', '爸爸', '老爸'])], others, house, prev });
    lastDir.set(gid, { speaker, to: r.to, target: r.target, at: Date.now() });

    return label;
  }

  /**
   * 睡着时来了一下（消息、拍一拍）：按睡眠深浅判醒不醒（跟姐姐们同一套 src/sleep-stages.js：老大哪儿都算、姐姐们私聊和小房子算、
   * 群里 @ 弱、群友闲聊不算；深睡光叫不醒，得拍）。醒着返回 true；判醒了真起来（下回合【我刚醒】里写被谁叫醒的）返回 true；没醒 false。
   */
  let wokeByCallAt = 0;
  function awakeFor({ kind = 'private', uid = '', gid = '', atMe = false, text = '', by = '', how = '叫' }) {
    if (!body.asleep()) return true;

    const stim = sleepStimOf({ kind, uid, gid, ownerId, sisterId, fishId, house: Boolean(gid) && policy.houseIds(cfg).has(gid), atMe, text });
    const v = judgeAsleep(body, stim, { cfg, by: by || '家里人', how });

    if (!v.woke) { log(`睡着呢，${by || '有人'}这一${kind === 'poke' ? '下' : '句'}没${how}醒她（${v.verdict ? `${v.verdict.stage || '?'}，${v.verdict.why || ''}` : '没判'}）`);

      return false; }

    wokeByCallAt = Date.now();
    body.wakeUp(v.why);
    log(`睡着了，${v.why}${v.verdict?.stage ? `（${v.verdict.stage}）` : ''}`);

    return true;
  }

  // 拍一拍（QQ 通知；大姐 handlePoke 同款）：拍她 = 被叫；睡着按睡眠深浅判（拍算肢体接触，深睡也可能拍醒）；别人互相拍只记一行
  async function pokeName(gid, id) {
    if (id === selfId) return '我';
    if (family.has(id)) return family.get(id);
    if (!gid) return '有人';

    try { const r = await request('get_group_member_info', { group_id: Number(gid), user_id: Number(id) }); const m = r?.data ?? r; const n = m?.card || m?.nickname;

      if (n) return n; } catch { /* 查不到 */ }

    return '有人';
  }

  bot.onNotice?.('notify', async (ev) => {
    try {
      const v = pokeVerdict(ev, { selfId, ownerId, sisterId, fishId, allowGroup: (g) => groupAllowed(g) });

      if (v.action === 'ignore') return;

      const actor = await pokeName(v.gid, v.sender);
      const target = v.pokedMe ? '我' : await pokeName(v.gid, v.target);
      const t = pokeLine({ actor, action: ev.action, target, suffix: ev.suffix });
      pushHist(v.key, { n: nextN(v.key), mid: null, uid: v.sender, who: actor, text: t, ...(v.pokedMe ? { toHer: true } : {}), at: Date.now() });

      if (v.action === 'record') { log(`${t}（别人互相拍，只记下）`);

        return; }

      const isSibling = v.sender === sisterId || v.sender === fishId;

      if (!isSibling) humanSpoke(v.key);
      if (!awakeFor({ kind: 'poke', uid: v.sender, gid: v.gid, by: actor, how: '拍' })) return;
      if (isSibling && !siblingOk(v.key)) return;

      log(t);
      schedule(v.key, `${actor}拍了拍你。`, []);
    } catch (error) { log('处理拍一拍出错：', error?.message ?? error); }
  });

  // 2026-12-16 脑子：起在收消息之前（她的号只在内存里给它）。wake = 叫她自己醒一回（心里冒出念头、妈妈回信、棋盘上有动静、被碰了）
  function wakeSelf(why = '') {
    if (why) log(`叫她醒一下：${why}`);

    const q = queue.find((x) => x.key === 'self');

    if (q) q.reason ||= why; else queue.push({ key: 'self', reason: why, images: [] });

    pump();
  }

  brain = startSanmeiBrain({ cfg, log, root: ROOT, stateDir: STATE_DIR, body, wake: wakeSelf, ids: { ownerId, sisterId, fishId, selfId, houseKey } });

  // 2026-12-16 自己醒（跟姐姐们同一套来源）：醒着时激素「这会儿想去做」的（想找老大、想找姐姐们、想去群里看看、想逛、想写、想发说说，src/hormone-wake.js）
  // 和身上到了「饿了 / 渴了 / 想上厕所了」那一级的，叫她自己醒一次，原因写成事实（做不做她定）；睡着不叫。
  // 身体自己醒过来（睡够了、憋醒了）就叫她一回合，睡着时攒下的原因一起带上；被人叫醒 / 拍醒 / 控制台叫醒的那一回合已经有了，不另叫。
  const urgeWatch = createUrgeWatch({ cfg, stateDir: STATE_DIR, isAsleep: () => body.asleep(), wake: (why) => wakeSelf(why), ownerName: () => ownerCall('sanmei', ROOT), log });
  let wasAsleep = body.asleep();
  const watchWake = () => {
    const a = body.asleep();

    if (wasAsleep && !a) {
      const w = String(readJson(path.join(STATE_DIR, 'body-sleep-sanmei.json'), {})?.woke?.why || '');
      const natural = Date.now() - wokeByCallAt > 2 * 60e3 && !/^被|叫醒的$/.test(w);
      const why = joinWhy(natural ? w || '醒了' : '', deferredWhy);
      deferredWhy = '';

      if (why) wakeSelf(why);
    }

    wasAsleep = a;
    urgeWatch.tick();
  };
  setInterval(() => { try { watchWake(); } catch (error) { log('[叫醒] 出错（不影响她）：', error?.message ?? error); } }, 30e3).unref?.();

  // 2026-12-16 耳朵听周围（海浪、海鸥、雨、雷、汽笛；大姐 sister.mjs 的 startEarShadow 同一只）：住进家里了才听，
  // 记 共享/耳朵/环境-sanmei.jsonl，脑子那块【刚感觉到】（src/sense-now.js）读它。config.ambientEar.enabled=false 关
  // 12-16 候潮岛的经历接回家里（跟大姐 sister.mjs 同一个 src/houchao-link.js）：每分钟只读她自己的事实接口
  import('../src/houchao-link.js').then(({ createHouchaoLink }) => {
    const link = createHouchaoLink({ root: ROOT, who: 'sanmei', stateDir: STATE_DIR, log: (...a) => log(...a) });
    const tick = () => { link.tick().catch((e) => log('[houchao] 没读成（不影响她）：', e?.message ?? e)); };
    setTimeout(tick, 20_000).unref?.();
    setInterval(tick, 60_000).unref?.();
  }).catch((e) => log('[houchao] 没接上：', e?.message ?? e));
  if (isMovedIn('sanmei')) startEarShadow({ who: 'sanmei', root: ROOT, isAsleep: () => body.asleep(), enabled: cfg.ambientEar?.enabled !== false, onError: (error) => log('[耳朵] 出错（不影响她）：', error?.message ?? error) });

  // 2026-12-16 控制台的叫醒 / 让她睡（src/sanmei-ops.js：控制台写一行指令，这里五秒看一次，做完写回结果，控制台在等）
  const pollOps = () => {
    for (const op of takeSanmeiOps(STATE_DIR)) {
      try {
        if (op.action === 'wake') {
          const was = body.wakeUp('老爹叫醒的');
          wakeSelf('老爹在控制台叫了我一声');
          finishSanmeiOp(STATE_DIR, op.id, { ok: true, message: was ? '叫醒了，她这就起来看看' : '她本来就醒着，叫她过来看一眼了' });
        } else if (op.action === 'sleep') {
          const until = body.sleepFor(op.hours);
          scheduleWakeAt(until);
          finishSanmeiOp(STATE_DIR, op.id, { ok: true, message: `让她睡下了，${bjNow(until).text} 自己醒（老爹私聊照样叫得醒）` });
        } else finishSanmeiOp(STATE_DIR, op.id, { ok: false, message: `不认识的指令：${op.action}` });
      } catch (error) { finishSanmeiOp(STATE_DIR, op.id, { ok: false, message: `没做成：${error?.message ?? error}` }); }
    }
  };
  setInterval(() => { try { pollOps(); } catch (error) { log('控制台指令没看成：', error?.message ?? error); } }, 5000).unref?.();

  if (hasUnreadNotes()) scheduleWakeAt(Date.now() + 60e3); // 有没看的留言：一分钟后醒来看
  else if (session.nextWakeAt > Date.now()) scheduleWakeAt(session.nextWakeAt); else planWake(null);

  bot.connect().catch((error) => log('第一次没连上，后台重连：', error?.message ?? error));
  log(`三妹起来了（模型 ${cfg.model} · ${cfg.effort}，昵称 ${profile.nickname}，${session.threadId ? `接着会话 ${session.threadId.slice(0, 8)}…（第 ${session.turns} 回）` : "下回开新会话"}）`);

  for (const sig of ['SIGINT', 'SIGTERM']) process.on(sig, () => { log('收到退出信号'); brain?.stop(); setTimeout(() => process.exit(0), 3000).unref?.(); hub.close().finally(() => process.exit(0)); }); // 先关掉工具服务子进程
}

main().catch((error) => { log('起不来：', error?.stack || error?.message || error); process.exit(1); });
