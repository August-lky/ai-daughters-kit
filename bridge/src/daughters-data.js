// 「她们俩的网页」要读的东西（2026-10-29 控制台施工单 A）。全部只读：读不到的地方给 { ok: false, reason: '暂时读不到：…' }，不抛错。
//
// 两个人（who：'fish' 小鲸鱼 / 'sister' 姐姐）各自的东西从哪来：
//   心情      两人都是 脑子/最近/心情.json，自己用 qq_mood 记（妹妹 11-27 前读心情插件 ~/.dsh/feiyu-mood/state.json；格式一样，见 mood.js）
//   激素      小鲸鱼 state/hormones-fish.jsonl；姐姐 sister/state/hormones-sister.jsonl（hormone-shadow.js 写的，每分钟一行）
//   记忆      路径都从 brains.js 的 createBrains 取（想起的 recall-log、瞬间、便签、self、碎碎念、日记、印象、交接）
//   在外面玩  抖音插件 state/、explore-impressions.jsonl、bili-watch.jsonl、姐姐的 日子/逛过的.jsonl
//   运行情况  bridge.log / sister.log 的错误行、妈妈信箱、花费（只在网页里给老大看，绝不进她们的提示）
// 这个文件**不写任何文件**。时间一律返回本机毫秒（at），网页按 /api/daughters/meta 给的 skewMs 校成北京时间。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { MOOD_BASE, MOOD_DIMS, decayMood, moodWord, overlayMood, readMoodFile, readPush } from './mood.js';
import { peerNamesOf, summarize } from './hormone-shadow.js';
import { peerSlotsOf } from './hormones.js';
import { createNovel } from './novel.js';
import { createEarOrgan, maskNumbers } from './daughters-ear.js';
import { createOrgans } from './daughters-organs.js';
import { normalizeUsage, priceUsage, totalTokensOf, ZERO_BUCKETS, addBuckets } from './model-prices.js';
import { listRecycle, RECYCLE_KEEP } from './memory-recycle.js';
import { createPhotoAlbum } from './photo-album.js';
import { HORMONES as BODY_HORMONES } from './physio/params.js';
import { tongueOrgan } from './tongue.js'; // 2026-11-05 舌头（影子）
import { clinicOrgan } from './clinic.js'; // 2026-11-05 看病记录
import { afterglowOrgan } from './afterglow.js'; // 2026-11-05 心里的余温（影子）
import { voiceOrgan } from './voice-tone.js'; // 2026-11-05 耳朵听 QQ 语音的语气（影子）
import { eyesOrgan } from './organs/eyes-organ.js'; // 2026-11-05 眼睛器官（看图、新眼睛、认字、eyes_look 的门面）
import { larynxOrgan } from './organs/larynx-organ.js'; // 2026-11-05 声带器官（qq_send_voice 的门面）
import { noseOrgan } from './organs/nose-organ.js'; // 2026-11-05 鼻子器官（嗅觉，影子）
import { hippocampusOrgan } from './organs/hippocampus-organ.js'; // 2026-11-06 海马体器官（记、存、想起、睡觉整理的状态，问记忆服务）
import { maskDeep } from './daughters-organs.js';
import { beliefsPanel } from './soul-report.js';
import { consoleView as wardrobeView, consoleImagePath as wardrobeImagePath } from './wardrobe.js'; // 2026-11-05 衣柜（「家」页，只读）
import { brainDirOf, stateDirOf as residentStateDirOf } from './residents.js'; // 2026-12-16 白珑（who='sanmei'）的 state、脑子目录
import { SUBDIRS, residentBrainDirOf } from './brains.js';

const HOUR = 3600e3;
const DAY = 24 * HOUR;

export const clip = (s, n) => {
  const t = String(s ?? '');
  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};
const oneLine = (s, n) => clip(String(s ?? '').replace(/\s+/g, ' ').trim(), n);
const unavailable = (what, err) => ({ ok: false, reason: `暂时读不到：${what}${err ? `（${clip(err?.message ?? err, 80)}）` : ''}` });

// ── 读文件的小工具 ──────────────────────────────────────────────────────────

export function readText(file, max = 20000) {
  try {
    const t = fs.readFileSync(file, 'utf8').replace(/^﻿/, '');
    return t.length > max ? `${t.slice(0, max)}\n……（后面还有，这里只给前 ${max} 字）` : t;
  } catch { return null; }
}
export function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^﻿/, '')); } catch { return null; }
}
export function mtimeOf(file) {
  try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}
/** 文件末尾的几行（大文件只读最后一段）。 */
export function tailLines(file, n = 50, maxBytes = 512 * 1024) {
  try {
    const fd = fs.openSync(file, 'r');
    try {
      const size = fs.fstatSync(fd).size;
      const len = Math.min(size, maxBytes);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      let lines = buf.toString('utf8').split('\n');
      if (size > len) lines = lines.slice(1); // 第一行可能是半截
      return lines.filter((l) => l.trim()).slice(-n);
    } finally { fs.closeSync(fd); }
  } catch { return []; }
}
export function tailJsonl(file, n = 50, maxBytes = 512 * 1024) {
  const out = [];
  for (const l of tailLines(file, n, maxBytes)) { try { out.push(JSON.parse(l)); } catch { /* 坏行跳过 */ } }
  return out;
}

// ── 行级 diff（self 页改了什么）────────────────────────────────────────────

/** 最小的行级 diff（LCS）。返回 [{ t: ' ' | '+' | '-', s }]；太长就只给个说明。 */
export function lineDiff(oldText, newText, maxLines = 600) {
  const a = String(oldText ?? '').split('\n');
  const b = String(newText ?? '').split('\n');
  if (a.length > maxLines || b.length > maxLines) return [{ t: ' ', s: `（太长了，没做对比：旧 ${a.length} 行，新 ${b.length} 行）` }];
  const n = a.length;
  const m = b.length;
  const dp = Array.from({ length: n + 1 }, () => new Uint16Array(m + 1));
  for (let i = n - 1; i >= 0; i -= 1) for (let j = m - 1; j >= 0; j -= 1) dp[i][j] = a[i] === b[j] ? dp[i + 1][j + 1] + 1 : Math.max(dp[i + 1][j], dp[i][j + 1]);
  const out = [];
  let i = 0;
  let j = 0;
  while (i < n && j < m) {
    if (a[i] === b[j]) { out.push({ t: ' ', s: a[i] }); i += 1; j += 1; } else if (dp[i + 1][j] >= dp[i][j + 1]) { out.push({ t: '-', s: a[i] }); i += 1; } else { out.push({ t: '+', s: b[j] }); j += 1; }
  }
  while (i < n) { out.push({ t: '-', s: a[i] }); i += 1; }
  while (j < m) { out.push({ t: '+', s: b[j] }); j += 1; }
  return out;
}

const LV_LABEL = {
  sleepy: '困', longingOwner: '想老大', longingSister: '想姐妹', curiosity: '好奇', stress: '压力', satisfaction: '满足', alert: '警觉',
  boredom: '无聊', security: '被在乎', createUrge: '想写东西', pride: '成就感', grievance: '委屈', guard: '拉不下脸', focus: '专注',
  longingFish: '想二姐', longingSanmei: '想三妹' // 2026-12-16 想念按人拆开（真显示时按她是谁换叫法，见 hormoneLabelsOf）
};
const BEHAVIOR_LABEL = {
  ownerPing: '找老大', sisterPing: '找姐妹', groupChat: '水群', explore: '去逛', journal: '写碎碎念/日记', novel: '写小说',
  post: '发说说', sticker: '发表情', peekOwner: '看老大电脑', nap: '打盹', fishPing: '找二姐', sanmeiPing: '找三妹'
};
export const HORMONE_LABELS = Object.freeze({ levels: LV_LABEL, behaviors: BEHAVIOR_LABEL });
/**
 * 2026-12-16 想念按人拆开：她的激素页上每一格叫那一位（小鲸鱼：想姐姐 / 想三妹；姐姐：想妹妹 / 想三妹；白珑：想大姐 / 想二姐）。
 * 返回 { levels, behaviors, what }，跟 HORMONE_LABELS 同样的键。
 */
export function hormoneLabelsOf(who) {
  const n = peerNamesOf(who);
  const levels = { ...LV_LABEL };
  const behaviors = { ...BEHAVIOR_LABEL };
  const what = { ...LV_WHAT };

  for (const s of peerSlotsOf(who)) {
    levels[s.longKey] = `想${n[s.slot]}`;
    behaviors[s.ping] = `找${n[s.slot]}`;
    what[s.longKey] = `跟${n[s.slot]}没说上话越久越涨，跟她聊了就落（别人来消息不动这一格）；高了会想去找她`;
  }

  return { levels, behaviors, what };
}
// 2026-11-27 老大：激素页要有每样是什么的说明。上面这些是「心里的量」（src/hormones.js 算，11-26 起水平按 lv2 加对齐数），不是真激素；
// 真激素（催产素、皮质醇……）是身体核心算的（src/physio/params.js HORMONES，说明在那张表的 what），这里一起递给激素页。
const LV_WHAT = {
  sleepy: '醒得越久越高，睡一觉落回去；高了想打盹、早点睡',
  longingOwner: '跟老爹没说上话越久越涨，聊了就落；委屈时也涨；高了会想去找他',
  longingSister: '跟姐妹没说上话越久越涨，聊了就落；高了会去小房子找她',
  longingFish: '跟二姐没说上话越久越涨，跟她聊了就落；高了会想去找她',
  longingSanmei: '跟三妹没说上话越久越涨，跟她聊了就落；高了会想去找她',
  curiosity: '碰到新鲜事一下涨，无聊久了也慢慢涨；压力压着它；高了想去逛、去看',
  stress: '被凶、事没办成、疼、累时涨，慢慢退；压着好奇和想写东西',
  satisfaction: '被夸、被撒娇、聊得舒服、喝下午茶、读完书时涨，退得慢；高了想念涨得慢些',
  alert: '被叫到、被提到名字时一下拉高，十来分钟就退',
  boredom: '没事干、没人说话时慢慢涨；久了会冒出好奇、想写点什么',
  security: '被关心、被回应、被抱时涨；高了不容易委屈、压力也小些',
  createUrge: '无聊、有感触时涨，写完就落；高了想写碎碎念、日记、小说',
  pride: '写完东西、读完一本书、事情办成时涨',
  grievance: '被冷落、被误会、被凶时涨；高了更想被在乎，也更拉不下脸先开口',
  guard: '从委屈、不踏实、压力推出来的面子；高了压住主动找人',
  focus: '聊得有来有回、刚写完东西、警觉时高；高了别的冲动被压下去'
};

/** 本机毫秒 → 北京日期 'YYYY-MM-DD'（skew 是本机比真实时间快的毫秒数）。 */
export function bjDay(hostMs, skew = 0) {
  return new Date(hostMs - skew + 8 * HOUR).toISOString().slice(0, 10);
}

function httpGetJson(port, pathname, { timeoutMs = 800, headers = {} } = {}) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };
    try {
      const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'GET', timeout: timeoutMs, headers }, (res) => {
        const chunks = [];
        res.on('data', (c) => chunks.push(c));
        res.on('end', () => {
          let body = null;
          try { body = JSON.parse(Buffer.concat(chunks).toString('utf8')); } catch { body = null; }
          done({ status: res.statusCode, body });
        });
        res.on('error', () => done(null));
      });
      req.on('timeout', () => { req.destroy(); done(null); });
      req.on('error', () => done(null));
      req.end();
    } catch { done(null); }
  });
}
export { httpGetJson };

/**
 * @param {object} o
 * @param {object} o.brains createBrains(root) 的结果
 * @param {string} o.stateDir 桥接 state/（小鲸鱼的）
 * @param {string} o.sisterStateDir sister/state（姐姐的）
 * @param {() => number} [o.skewMs] 本机时钟比真实时间快多少毫秒
 * @param {() => number} [o.now] 本机毫秒
 * @param {string} [o.douyinStateDir]
 * @param {string} [o.feiyuMoodFile]
 * @param {string} [o.noveRoot]
 * @param {object} [o.priceTable]
 * @param {string} [o.tokenUsageFile]
 * @param {number} [o.memoryPort]
 * @param {number} [o.douyinCdpPort]
 */
export function createDaughtersData({
  brains, stateDir, sisterStateDir, skewMs = () => 0, now = () => Date.now(), douyinStateDir = '', feiyuMoodFile = '', novelRoot = '',
  priceTable, tokenUsageFile = '', memoryPort = 3210, douyinCdpPort = 9227, selfHistoryDir = '', pcShotsDir = '',
  fishMoodPushFile = '', sisterMoodPushFile = '', // 2026-10-29 施工单 C：激素推动量文件，心情读叠好的（跟她们自己读到的一致）
  earHeardFile = '', earImageDir = '', // 2026-10-30 耳朵：听过的歌的记录和旋律图（默认在 stateDir 里）
  memoryRecycleDir = '' // 2026-10-30 老大同意：小鲸鱼轻量记忆的回收站（默认 stateDir/memory-recycle）
  , sanmeiStateDir = '' // 2026-12-16 白珑的 state（默认 <项目>/sanmei/state，见 residents.js）
} = {}) {
  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };
  // 2026-12-16 白珑：她的脑子不进 brain/brains.json（住户表注明要老大定了再加），这里按住户表的目录照同样的布局拼几样要用的路径
  const sanmeiBrain = (() => {
    let b = null;

    return () => {
      if (b) return b;

      const dir = brainDirOf(brains.PROJECT_ROOT, 'sanmei');
      const sub = (n) => path.join(dir, n);

      b = Object.freeze({ id: 'sanmei', name: '白珑', dir, works: sub(SUBDIRS.works), worksDir: sub(SUBDIRS.works), days: sub(SUBDIRS.days), recent: sub(SUBDIRS.recent), indexDir: sub(SUBDIRS.index), mood: path.join(sub(SUBDIRS.recent), '心情.json'), chatLogs: '' });

      return b;
    };
  })();
  const brainOf = (who) => (who === 'sanmei' ? sanmeiBrain() : brains.brainOf(who === 'fish' ? 'whale' : 'sister'));
  const sanmeiState = () => sanmeiStateDir || residentStateDirOf(brains.PROJECT_ROOT, 'sanmei');
  const stateOf = (who) => (who === 'fish' ? stateDir : who === 'sanmei' ? sanmeiState() : sisterStateDir);
  const label = (who) => (who === 'fish' ? '小鲸鱼' : who === 'sanmei' ? '白珑' : '姐姐');
  const hostNow = () => now();

  // ── 器官（耳朵……）：每个器官一块，在这里登记；网页和路由都认这张表 ──────────
  const ear = createEarOrgan({
    heardFile: earHeardFile || path.join(stateDir, 'heard-music.jsonl'), imageDir: earImageDir || path.join(stateDir, 'heard-music'),
    chatDirOf: (who) => brainOf(who).chatLogs, skewMs: skew, now: hostNow
  });
  // 2026-10-30 老大：再加身体（vitals）、神经（nerves）、关系（bonds）、睡眠和梦（sleep）四块，写在 src/daughters-organs.js；
  // 不叫 body 是因为 /api/daughters/body 已经是「心情 + 激素」那一块。睡眠和梦要问记忆服务，read 是异步的（路由那边 await）。
  const organs = Object.freeze({
    ear: Object.freeze({ title: '耳朵', read: (who, opts) => ear.read(who, opts) }),
    ...createOrgans({ brains, stateDirOf: stateOf, now: hostNow, memoryPort }),
    // 2026-11-05 舌头、耳朵听语音（都在影子期：只记录，不进她的提示）
    tongue: Object.freeze({ title: '舌头', read: (who) => maskDeep(tongueOrgan(brains.PROJECT_ROOT, who)) }),
    voice: Object.freeze({ title: '耳朵听语音', read: (who) => maskDeep(voiceOrgan(brains.PROJECT_ROOT, who)) }),
    // 2026-11-05 看病记录（src/clinic.js 写的 共享/看病记录.jsonl；开关 clinic.enabled 11-14 才开，之前是空的）
    clinic: Object.freeze({ title: '看病记录', read: (who) => maskDeep(clinicOrgan(brains.PROJECT_ROOT, who)) }),
    // 2026-11-05 心里的余温（src/afterglow.js 写的 共享/余温/<谁>.json + logs/afterglow-shadow-<谁>.jsonl；影子到 11-14）
    afterglow: Object.freeze({ title: '心里的余温', read: (who) => maskDeep(afterglowOrgan(brains.PROJECT_ROOT, who)) }),
    // 2026-11-05 眼睛、声带做成正经器官（src/organs/，影子期：只记、只算，不进她的提示）
    eyes: Object.freeze({ title: '眼睛', read: (who) => maskDeep(eyesOrgan(brains.PROJECT_ROOT, who)) }),
    larynx: Object.freeze({ title: '声带', read: (who) => maskDeep(larynxOrgan(brains.PROJECT_ROOT, who)) }),
    nose: Object.freeze({ title: '鼻子', read: (who) => maskDeep(noseOrgan(brains.PROJECT_ROOT, who)) }),
    // 2026-11-06 海马体（src/organs/hippocampus-organ.js）：问记忆服务的 /hippocampus/status；服务没回应就给上次存下的样子，标「服务没开」。read 是异步的
    hippocampus: Object.freeze({ title: '海马体', read: async (who) => maskDeep(await hippocampusOrgan(brains.PROJECT_ROOT, who, { port: memoryPort })) })
  });

  // 2026-11-02 相册（控制台「家」页）：姐妹情深 + 两人各自的照片，只读（src/photo-album.js）
  const baseAlbum = createPhotoAlbum({ root: brains.PROJECT_ROOT, worksOf: (who) => (who === 'sanmei' ? path.join(residentBrainDirOf('sanmei'), '作品') : brainOf(who).works), skewMs: skew, includeSanmei: true }); // 12-16 白珑的照片
  // 2026-12-16 白珑自己的那本（album=sanmei）：src/photo-album.js 认得她以后照常走它；还不认得时给一本空的「白珑还没有照片」，其余几本的张数里也补上她这一本
  const SANMEI_ALBUM = Object.freeze({ key: 'sanmei', name: '白珑的照片', note: '白珑拍的' });
  const withSanmeiTab = (r) => (r && Array.isArray(r.albums) && !r.albums.some((a) => a.key === 'sanmei') ? { ...r, albums: [...r.albums, { ...SANMEI_ALBUM, count: 0 }] } : r);
  const album = Object.freeze({
    list(key, opts) {
      const r = baseAlbum.list(key, opts);

      if (key !== 'sanmei' || r?.ok !== false) return withSanmeiTab(r);

      const others = baseAlbum.list('sisters', { limit: 1 });

      return withSanmeiTab({ ok: true, album: { ...SANMEI_ALBUM, count: 0 }, albums: others?.albums || [], items: [], skewMs: skew(), note: '白珑还没有照片' });
    },
    imagePath: (key, name) => baseAlbum.imagePath(key, name)
  });
  // 2026-11-05 衣柜（控制台「家」页）：两人各自的，只读（src/wardrobe.js）；时间按真实北京时间
  // 2026-11-06 3D 大脑页右边的信念（src/soul-report.js，影子，只读）
  const beliefs = (who) => beliefsPanel(brainOf(who).dir, { root: brains.PROJECT_ROOT, who });
  const wardrobe = Object.freeze({
    list: (who) => wardrobeView(brainOf(who).works, { now: now() - skew(), who }),
    imagePath: (who, file) => wardrobeImagePath(brainOf(who).works, file, who)
  });

  // ── 心情 ──────────────────────────────────────────────────────────────────
  function mood(who) {
    try {
      const b = brainOf(who);
      const file = who === 'fish' ? (feiyuMoodFile || b.mood) : b.mood; // 2026-11-27 两人都是自己记的心情（妹妹原来读心情插件）
      const pushFile = who === 'fish' ? fishMoodPushFile : who === 'sanmei' ? path.join(sanmeiState(), 'mood-push-sanmei.json') : sisterMoodPushFile; // 12-16 白珑的推动量在她 state 里（src/mood.js moodPushFile）
      const st = overlayMood(readMoodFile(file), pushFile ? readPush(pushFile) : null, hostNow());
      if (!st) return { ...unavailable('她还没有调过心情'), source: file };
      const t = hostNow();
      const d = decayMood(st, t);
      const tl = (Array.isArray(st.timeline) ? st.timeline : []).filter((r) => r && Number.isFinite(+r.at));
      const since = t - DAY;
      const curve = tl.filter((r) => r.at >= since).map((r) => ({ at: r.at, mood: Number(r.mood) }));
      curve.push({ at: t, mood: Math.round(d.mood * 10) / 10 });
      return {
        ok: true,
        source: '她脑子里的 最近/心情.json（她自己用 qq_mood 记的，叠上激素的推动量）',
        updatedAt: Number(st.updatedAt) || mtimeOf(file),
        score: Math.round(d.mood),
        base: MOOD_BASE,
        word: moodWord(d.mood),
        dims: MOOD_DIMS.map(([k, name]) => ({ key: k, name, value: Math.round(d.dims[k] * 10) / 10, saved: Number(st.dims?.[k]) || 0 })),
        reason: oneLine(st.lastReason, 300),
        curve,
        recent: tl.slice(-12).reverse().map((r) => ({ at: r.at, mood: r.mood, delta: r.delta, reason: oneLine(r.reason, 200) }))
      };
    } catch (e) { return unavailable('心情', e); }
  }

  // ── 激素 ──────────────────────────────────────────────────────────────────
  /** 最近 hours 小时的行（最多读 3 MB），时间升序。 */
  function hormoneRows(who, hours = 24) {
    const file = path.join(stateOf(who), `hormones-${who}.jsonl`);
    const cutoff = hostNow() - hours * HOUR;
    const rows = tailJsonl(file, 3000, 3 * 1024 * 1024).filter((r) => Date.parse(r.at) >= cutoff);
    return { file, rows };
  }
  /** 身体核心那份真激素：名字、现在的水平（0～1，0.5 左右算平常）、管什么、现在为什么是这样（前三条）。读不到给 []。 */
  function bodyHormones(who) {
    try {
      const j = JSON.parse(fs.readFileSync(path.join(stateOf(who), `physio-${who}.json`), 'utf8'));
      const hs = j?.now?.hormones || {};
      return Object.keys(BODY_HORMONES).filter((k) => hs[k] && Number.isFinite(+hs[k].v)).map((k) => ({
        key: k, name: BODY_HORMONES[k].name, v: +hs[k].v, what: BODY_HORMONES[k].what,
        why: (Array.isArray(hs[k].why) ? hs[k].why : []).slice(0, 3).map((w) => ({ k: oneLine(w.k, 20), v: Number(w.v) || 0 }))
      }));
    } catch { return []; }
  }
  function hormones(who, { hours = 24, enabled = null } = {}) {
    try {
      const { file, rows } = hormoneRows(who, hours);
      if (rows.length === 0) return { ...unavailable('激素记录还没有（激素关着，或刚开）'), source: file, enabled };
      const last = rows[rows.length - 1];
      const HL = hormoneLabelsOf(who); // 2026-12-16 每一格叫那一位
      const keys = Object.keys(LV_LABEL).filter((k) => rows.some((r) => Number.isFinite(r.lv?.[k])) && (['satisfaction', 'alert'].every((x) => x !== k) || new Set(rows.map((r) => r.lv?.[k])).size > 1));
      const stride = Math.max(1, Math.ceil(rows.length / 240));
      const points = [];
      rows.forEach((r, i) => {
        if (i % stride === 0 || i === rows.length - 1 || (r.would || []).length > 0) {
          points.push({ t: Date.parse(r.at), asleep: !!r.asleep, lv: Object.fromEntries(keys.map((k) => [k, r.lv?.[k] ?? null])) });
        }
      });
      const would = rows.filter((r) => (r.would || []).length > 0).slice(-60).map((r) => ({ t: Date.parse(r.at), what: r.would.map((b) => HL.behaviors[b] || b), felt: r.felt || '' }));
      const sum = summarize(file, bjDay(Date.parse(last.at), skew()));
      return {
        ok: true,
        source: file.replace(/^.*[\\/]/, ''),
        enabled: enabled === null ? hostNow() - Date.parse(last.at) < 5 * 60e3 : enabled,
        updatedAt: Date.parse(last.at),
        asleep: !!last.asleep,
        felt: last.felt || '',
        keys: keys.map((k) => ({ key: k, name: HL.levels[k], what: HL.what[k] || '' })),
        body: bodyHormones(who),
        now: Object.fromEntries(keys.map((k) => [k, last.lv?.[k] ?? null])),
        points,
        would,
        wouldCount: Object.fromEntries(Object.entries(sum.would || {}).map(([b, n]) => [HL.behaviors[b] || b, n])),
        summary: sum.text || ''
      };
    } catch (e) { return unavailable('激素', e); }
  }

  // ── 记忆和成长 ────────────────────────────────────────────────────────────
  function recall(who) {
    const b = brainOf(who);
    const rows = tailJsonl(b.recallLog, 12, 256 * 1024);
    return rows.reverse().map((r) => ({
      at: r.at, mode: r.mode, q: oneLine(r.q, 120),
      picks: (r.picks || []).slice(0, 4).map((p) => ({ label: p.label, score: p.score, preview: oneLine(p.preview, 140) }))
    }));
  }
  function moments(who, limit = 12) {
    const b = brainOf(who);
    let files = [];
    try { files = fs.readdirSync(b.momentsDir).filter((f) => f.endsWith('.jsonl')); } catch { return []; }
    const all = [];
    for (const f of files) for (const r of tailJsonl(path.join(b.momentsDir, f), 25, 128 * 1024)) if (r && r.at) all.push(r);
    all.sort((x, y) => y.at - x.at);
    return all.slice(0, limit).map((r) => ({
      id: r.id, at: r.at, key: r.key, who: r.who,
      them: oneLine((r.them || []).join('；'), 180), me: oneLine((r.me || []).join('；'), 180),
      inner: oneLine(r.inner, 300), felt: oneLine(r.felt, 160), mood: r.mood || null, tags: r.tags || [], source: r.source || ''
    }));
  }
  function selfPage(who) {
    const b = brainOf(who);
    const text = readText(b.self, 30000);
    if (text === null) return unavailable('self 这一页');
    const mt = mtimeOf(b.self);
    // 有备份才做对比：小鲸鱼每次改都会把上一版放进 state/agents/self-history/；姐姐没有的话看同目录的 .bak*
    let prevFile = '';
    try {
      const dirs = who === 'fish' && selfHistoryDir ? [[selfHistoryDir, (f) => f.endsWith('.md')]] : [];
      dirs.push([path.dirname(b.self), (f) => f.startsWith(path.basename(b.self)) && /\.bak/.test(f)]);
      for (const [dir, ok] of dirs) {
        const names = fs.readdirSync(dir).filter(ok).map((f) => path.join(dir, f)).map((f) => [f, mtimeOf(f)]).sort((x, y) => y[1] - x[1]);
        if (names.length) { prevFile = names[0][0]; break; }
      }
    } catch { /* 没有备份 */ }
    const prev = prevFile ? readText(prevFile, 30000) : null;
    return {
      ok: true, source: path.basename(b.self), mtime: mt, text,
      hasBackup: prev !== null, prevMtime: prevFile ? mtimeOf(prevFile) : 0,
      diff: prev !== null ? lineDiff(prev, text).filter((d, i, arr) => d.t !== ' ' || arr.slice(Math.max(0, i - 1), i + 2).some((x) => x.t !== ' ')) : []
    };
  }
  function latestRambling(who) {
    const b = brainOf(who);
    const t = readText(b.rambling, 200000);
    if (t === null) return { ok: false, reason: '暂时读不到：她还没写过碎碎念' };
    const parts = t.split(/\n(?=\d{1,2}月\d{1,2}日\s*\n)/);
    return { ok: true, mtime: mtimeOf(b.rambling), text: clip(parts[parts.length - 1].trim(), 3000) };
  }
  function latestDiary(who) {
    const b = brainOf(who);
    try {
      const names = fs.readdirSync(b.diaryDir).filter((f) => f.endsWith('.md')).sort();
      if (!names.length) return { ok: false, reason: '暂时读不到：还没有日记' };
      const f = path.join(b.diaryDir, names[names.length - 1]);
      return { ok: true, name: names[names.length - 1], mtime: mtimeOf(f), text: clip(readText(f, 6000) || '', 3000) };
    } catch { return { ok: false, reason: '暂时读不到：还没有日记' }; }
  }
  function growth(who) {
    const b = brainOf(who);
    const t = readText(b.growth, 60000);
    if (t === null) return { ok: false, reason: '暂时读不到：还没有成长札记' };
    const lines = t.split('\n').filter((l) => l.startsWith('- ')).slice(-6);
    return { ok: true, mtime: mtimeOf(b.growth), lines: lines.map((l) => clip(l, 300)) };
  }
  function impressions(who) {
    const b = brainOf(who);
    const j = readJson(b.impressions);
    if (!j || typeof j !== 'object') return { ok: false, reason: '暂时读不到：还没有印象' };
    const list = Object.entries(j).map(([uid, v]) => ({
      uid: String(uid).replace(/\d(?=\d{4})/g, '•'), // 号码只留末四位
      name: v.name || '', score: Number(v.score) || 0, updatedAt: Number(v.updatedAt) || 0,
      note: oneLine(v.notes?.[v.notes.length - 1]?.text, 160)
    })).sort((x, y) => y.updatedAt - x.updatedAt).slice(0, 14);
    return { ok: true, count: Object.keys(j).length, list };
  }
  function simpleDoc(file, max = 5000) {
    const t = readText(file, max);
    return t === null ? { ok: false, reason: '暂时读不到：这一页还没有' } : { ok: true, mtime: mtimeOf(file), text: t };
  }
  function novels() {
    try {
      const root = novelRoot || brains.NOVEL_ROOT;
      const nv = createNovel({ root, skewMs: skew() });
      const out = [];
      for (const name of nv.list().slice(0, 6)) {
        try {
          const o = nv.open(name);
          const dir = path.join(root, name);
          out.push({ book: o.book, sections: o.sections, entries: o.entries, mtime: Math.max(mtimeOf(path.join(dir, '正文.md')), mtimeOf(path.join(dir, '设定.md'))), last: (o.last || []).map((e) => ({ id: e.id, author: e.author, time: e.time, text: oneLine(e.text, 160) })) });
        } catch (e) { out.push({ book: name, error: oneLine(e?.message, 80) }); }
      }
      return { ok: true, books: out };
    } catch (e) { return unavailable('合写的书', e); }
  }
  function memory(who) {
    const b = brainOf(who);
    return {
      ok: true, who, source: '脑子目录（只读）',
      recall: recall(who),
      moments: moments(who),
      sticky: simpleDoc(b.sticky, 4000),
      self: selfPage(who),
      rambling: latestRambling(who),
      diary: latestDiary(who),
      growth: growth(who),
      impressions: impressions(who),
      handoff: simpleDoc(b.handoff, 4000),
      novels: novels()
    };
  }

  // ── 在外面玩 ──────────────────────────────────────────────────────────────
  function douyin() {
    if (!douyinStateDir) return { ok: false, reason: '暂时读不到：没配抖音插件目录' };
    try {
      const watch = readJson(path.join(douyinStateDir, 'watch-state.json')) || {};
      const events = tailJsonl(path.join(douyinStateDir, 'watch-events.jsonl'), 14, 256 * 1024).reverse().map((e) => ({
        at: e.at, type: e.type, text: oneLine(e.message || e.title || (e.report ? `看完一轮，记了 ${e.report.observedCount ?? '?'} 条` : '') || e.type, 160)
      }));
      const tells = tailJsonl(path.join(douyinStateDir, 'watch-tell.jsonl'), 6, 256 * 1024).reverse().map((e) => ({ at: e.at, title: oneLine(e.title, 80), author: e.author || '', tell: oneLine(e.tell, 200) }));
      const chat = tailJsonl(path.join(douyinStateDir, 'chat-events.jsonl'), 10, 128 * 1024).reverse().map((e) => ({ at: typeof e.at === 'number' ? e.at : Date.parse(e.at), type: e.type, text: oneLine(e.message, 140) }));
      return {
        ok: true,
        status: watch.status || '',
        lastError: oneLine(watch.lastError, 120),
        lastTell: oneLine(watch.lastDecision?.tell, 200),
        running: fs.existsSync(path.join(douyinStateDir, 'watch-loop.lock')),
        watchUpdated: mtimeOf(path.join(douyinStateDir, 'watch-state.json')),
        events, tells, chat
      };
    } catch (e) { return unavailable('抖音', e); }
  }
  function explore(who) {
    try {
      const rows = who === 'fish'
        ? tailJsonl(path.join(stateDir, 'explore-impressions.jsonl'), 10, 256 * 1024)
        : tailJsonl(path.join(brainOf(who === 'sanmei' ? 'sanmei' : 'sister').days, '逛过的.jsonl'), 10, 256 * 1024); // 12-16 白珑的 qq_explore 记在她自己脑子里
      return {
        ok: true,
        list: rows.reverse().map((r) => ({ at: r.at, kind: r.kind, title: oneLine(r.title, 80), why: oneLine(r.why, 100), impression: oneLine(r.impression, 240) }))
      };
    } catch (e) { return unavailable('随便逛', e); }
  }
  function bili(who) {
    try {
      const rows = tailJsonl(path.join(stateDir, 'bili-watch.jsonl'), 60, 256 * 1024).filter((r) => r.who === who).slice(-10).reverse();
      return { ok: true, list: rows.map((r) => ({ at: r.at, kind: r.kind, title: oneLine(r.title, 80), up: r.up || '', bvid: r.bvid || '' })) };
    } catch (e) { return unavailable('B 站', e); }
  }
  function shots() {
    if (!pcShotsDir) return { ok: true, list: [], note: '还没有屏幕截图的存档（她看老大电脑时截的图现在没有存档）' };
    try {
      const names = fs.readdirSync(pcShotsDir).filter((f) => /\.(png|jpe?g|webp)$/i.test(f)).map((f) => [f, mtimeOf(path.join(pcShotsDir, f))]).sort((a, b) => b[1] - a[1]).slice(0, 12);
      return { ok: true, list: names.map(([name, at]) => ({ name, at })), note: names.length ? '' : '还没有屏幕截图的存档' };
    } catch { return { ok: true, list: [], note: '还没有屏幕截图的存档' }; }
  }
  // 2026-11-05：姐姐有自己的抖音号了（老大登的），新工具在影子里跑到 11-14，这里只照实说现在的样子
  function sisterDouyin() {
    const file = path.join(stateDir, '..', 'logs', 'douyin-shadow-sister.jsonl');
    let last = null;
    try { last = JSON.parse(fs.readFileSync(file, 'utf8').trim().split('\n').at(-1)); } catch { /* 还没记过 */ }
    const base = '姐姐的抖音 11-20 起在用（刷视频、看评论、私信都是她自己来）；这里只看得到窗口的样子';
    if (!last) return { ok: false, reason: base };
    const at = Date.parse(last.at) - skewMs();
    const state = !last.open ? '窗口没开' : last.verify ? '页面要验证' : last.loggedIn ? '登着' : '没登着';
    return { ok: false, reason: `${base}（上次看窗口：${new Date(at + 8 * 3600e3).toISOString().slice(11, 16)}，${state}，占 ${Math.round((Number(last.gb) || 0) * 100) / 100}G）` };
  }
  function outside(who) {
    return {
      ok: true, who,
      douyin: who === 'fish' ? douyin() : who === 'sanmei' ? { ok: false, reason: '白珑没有抖音号' } : sisterDouyin(), // 12-16 白珑没有抖音，别读成姐姐的
      explore: explore(who),
      bili: bili(who),
      shots: shots()
    };
  }

  // ── 运行情况 ──────────────────────────────────────────────────────────────
  const ERR_RE = /错误|出错|失败|异常|超时|拒绝|拦截|断开|崩|error|fail|exception|timeout|⚠|ECONN|ENOENT|EPERM/i;
  const NOISE_RE = /忽略未授权会话|逐轮明细超过/;
  function errors(who) {
    const file = who === 'fish' ? path.join(stateDir, 'bridge.log') : path.join(sisterStateDir, 'sister.log');
    const lines = tailLines(file, 600, 400 * 1024).filter((l) => ERR_RE.test(l) && !NOISE_RE.test(l)).slice(-25).reverse();
    return { ok: true, source: path.basename(file), mtime: mtimeOf(file), lines: lines.map((l) => clip(l, 260)) };
  }
  function mailbox() {
    const j = readJson(path.join(stateDir, 'mom-mailbox', 'letters.json'));
    if (!j) return { ok: false, reason: '暂时读不到：妈妈信箱还没有信' };
    const letters = Array.isArray(j.letters) ? j.letters : [];
    const counts = {};
    for (const l of letters) counts[l.status || 'new'] = (counts[l.status || 'new'] || 0) + 1;
    // 2026-12-16 家里人共用：每封标是谁写的（key：sister 姐姐、sanmei 白珑，别的会话都是小鲸鱼；没 key 的是通知），再按人数一数
    const writer = (l) => (l.key === 'sister' ? 'sister' : l.key === 'sanmei' ? 'sanmei' : l.key ? 'fish' : '');
    const byWho = { fish: 0, sister: 0, sanmei: 0 };
    for (const l of letters) if (writer(l)) byWho[writer(l)] += 1;
    return {
      ok: true, total: letters.length, counts, byWho,
      letters: letters.slice(-8).reverse().map((l) => ({ id: l.id, at: l.at, who: writer(l), from: l.fromLabel || '', status: l.status || 'new', text: oneLine(l.text, 200), reply: oneLine(l.reply, 160) }))
    };
  }
  /** 小鲸鱼今天的花费：state/token-usage.jsonl 的逐轮行（同一回合同一步只算最后一次）× 价目表。 */
  function costFish() {
    try {
      if (!tokenUsageFile || !priceTable) return unavailable('小鲸鱼的用量账本');
      const rows = tailJsonl(tokenUsageFile, 25000, 8 * 1024 * 1024);
      const today = bjDay(hostNow(), skew()); // 2026-11-06：账本行的 t 实际是本机钟（DSH 事件的 time），跟 now 一样扣偏差
      const seen = new Map();
      for (const r of rows) if (r.k === 'turn' && Number.isFinite(+r.t) && bjDay(+r.t, skew()) === today) seen.set(`${r.sid}|${r.turn}|${r.step}|${r.retry}`, r);
      let buckets = { ...ZERO_BUCKETS };
      let money = 0;
      const byKey = {};
      for (const r of seen.values()) {
        const b = normalizeUsage(r.b);
        buckets = addBuckets(buckets, b);
        const c = priceUsage(b, { model: r.model, at: +r.t - skew(), table: priceTable }).cost.total; // 峰谷按北京真实钟点
        money += c;
        byKey[r.key || '?'] = (byKey[r.key || '?'] || 0) + c;
      }
      return {
        ok: true, day: today, turns: seen.size, tokens: totalTokensOf(buckets),
        input: buckets.cacheMiss + buckets.cacheHit + buckets.cacheWrite, output: buckets.output,
        cost: Math.round(money * 10000) / 10000, symbol: priceTable.symbol || '¥', currency: priceTable.currency || 'CNY',
        byKey: Object.entries(byKey).map(([key, v]) => ({ key, cost: Math.round(v * 10000) / 10000 })).sort((a, b) => b.cost - a.cost).slice(0, 8),
        note: '按价目表折算，只在网页里给老大看'
      };
    } catch (e) { return unavailable('小鲸鱼的花费', e); }
  }
  /** 姐姐今天的花费：汇总 sister/state/usage.jsonl 当天的 token（走订阅，美元数只是折合）。 */
  function costSister() {
    try {
      const file = path.join(sisterStateDir, 'usage.jsonl');
      const rows = tailJsonl(file, 3000, 4 * 1024 * 1024);
      const today = bjDay(hostNow(), skew());
      let input = 0; let output = 0; let cacheRead = 0; let cacheWrite = 0; let usd = 0; let n = 0; let week = null;
      for (const r of rows) {
        if (bjDay(Date.parse(r.t), skew()) !== today) continue;
        n += 1;
        const u = r.usage || {};
        input += Number(u.input_tokens) || 0; output += Number(u.output_tokens) || 0;
        cacheRead += Number(u.cache_read_input_tokens) || 0; cacheWrite += Number(u.cache_creation_input_tokens) || 0;
        usd += Number(r.costUsd) || 0;
        if (Number.isFinite(+r.week)) week = +r.week;
      }
      return {
        ok: true, day: today, turns: n, tokens: input + output + cacheRead + cacheWrite, input: input + cacheRead + cacheWrite, output,
        cost: Math.round(usd * 100) / 100, symbol: '$', currency: 'USD', weekUsed: week,
        note: '姐姐走订阅，美元数是折合，不实际扣钱；只在网页里给老大看'
      };
    } catch (e) { return unavailable('姐姐的花费', e); }
  }
  const cost = (who) => (who === 'fish' ? costFish() : costSister());

  /**
   * 小鲸鱼轻量记忆的回收站（2026-10-30 老大同意）：qq_memory_clear / qq_memory_remove 清掉的东西先存在这里，留 30 份。
   * 只给老大看「什么时候、哪个会话、清了哪类、各几条」，不带正文；要找回时妈妈去 state/memory-recycle/<文件名> 拿原样。
   * 页面先没接（只在数据里加了这一项）。
   */
  function memoryRecycle({ limit = RECYCLE_KEEP } = {}) {
    try {
      const dir = memoryRecycleDir || path.join(stateDir, 'memory-recycle');
      // 号码打码只留末四位（跟耳朵、器官一个做法）
      const list = listRecycle(dir, { limit }).map((x) => ({ ...x, key: maskNumbers(x.key) }));
      return { ok: true, keep: RECYCLE_KEEP, total: list.length, list, note: list.length ? '' : '回收站是空的' };
    } catch (e) { return unavailable('记忆回收站', e); }
  }

  async function pingMemory() {
    const r = await httpGetJson(memoryPort, '/health', { timeoutMs: 900 });
    if (!r || r.status !== 200 || !r.body) return { ok: false, reason: '检索服务没有回应（127.0.0.1:3210）' };
    const b = r.body;
    return { ok: true, ready: !!b.ready, building: !!b.building, chunks: b.chunks ?? null, builtAt: b.builtAt ? b.builtAt * 1000 : 0, brains: b.brains || {} };
  }
  async function pingDouyin() {
    const r = await httpGetJson(douyinCdpPort, '/json/version', { timeoutMs: 700 });
    return r && r.status === 200 ? { ok: true, browser: oneLine(r.body?.Browser, 40) } : { ok: false, reason: '抖音专用窗口没有回应' };
  }

  return {
    label, mood, hormones, hormoneRows, memory, outside, errors, mailbox, cost, costFish, costSister, pingMemory, pingDouyin,
    recall, moments, selfPage, novels, douyin, explore, bili, shots, skew, organs, earImagePath: ear.imagePath, memoryRecycle, album, beliefs, wardrobe,
    bjDay: (ms) => bjDay(ms, skew())
  };
}
