// 关系和心智·影子记录的驱动（2026-10-30 老大批准，妈妈派的帮手做）：亲近 bonds / 传染 contagion / 走神 wander / 熟练 practice。
//
// 只算、只记录：不改变她们的任何行为，不调模型，不花钱；不写激素，不进她们的提示。每几分钟（默认 5 分钟）跑一拍。
//
// 事件从哪来（全部只读，跟 hormone-feed.js 同一套口径，只是这里不用桥接 / sister.mjs 推，自己去读她们已经在写的文件）：
//   - 消息：两人的聊天记录（小鲸鱼 家/小鲸鱼/聊天记录/，姐姐 sister/聊天记录/；路径从 brains.js 的 chatLogs 取）。
//     格式见 src/chatlog.js：文件名 <日期>-<会话>.md，每行「- HH:MM **名字**：原话」。按字节偏移增量读，只读新写的行。
//     文件名和名字里的号码（没名字时聊天记录会写 QQ 号）一律不进输出：人键换成指纹，显示名换成「一位没留名字的」。
//   - 工具：妹妹 state/tool-calls.jsonl（和轮转出来的 .1），姐姐 sister/state/sister.log 里「用了工具：」的行。
//   - 睡没睡：各自的激素状态文件 hormones-<who>.json 的 asleep（只读）。
//   - 走神用的记忆图谱：127.0.0.1:3210/graph（只发 GET）；读不到就用 脑子/瞬间/*.jsonl 拼一张小图（只读）。
//
// 写到哪（都设了上限）：
//   - <stateDir>/mind-<who>.jsonl        每拍一行（有事才写，没事每小时一行心跳）；超过 2MB 轮转成 mind-<who>.1.jsonl（只留一份旧的）
//   - <stateDir>/mind-<who>.json         当前快照（给控制台）
//   - <stateDir>/mind-<who>.state.json   驱动自己的状态（读到哪了、传染 / 走神 / 熟练的状态、上一句体感）
//   - 脑子/.索引/亲近.json                 亲近度（各自脑子里，路径从 brains.js 取）
//   小鲸鱼的 stateDir 是 state/，姐姐的是 sister/state/。
//
// 怎么启动（这次不改 bridge.js / sister.mjs，由妈妈来接）：
//   import { startMindShadow } from './mind-shadow.js';   （姐姐那边是 '../src/mind-shadow.js'）
//   小鲸鱼：startMindShadow({ who: 'fish', root: ROOT, stateDir: STATE_DIR, skewMs: () => clockSkewMs, enabled: cfg.mind?.enabled !== false, onError });
//   姐姐：  startMindShadow({ who: 'sister', root: ROOT, stateDir: STATE_DIR, skewMs: () => clockSkewMs(), enabled: cfg.mind?.enabled !== false, onError });
//   返回 { shadow, stop }；定时器 unref，出任何错都走 onError，绝不抛、不影响她说话。
//
// 时间：本机时钟比真实时间快约 3 小时。clock() 是本机毫秒；各器官里一律用真实毫秒（扣掉 skewMs()），日志里 at 是本机 ISO、bj 是北京时间。

import fs from 'node:fs';
import path from 'node:path';
import { createBrains } from './brains.js';
import { brainDirOf } from './residents.js'; // 2026-12-16 住户表（白珑的脑子目录）
import * as bondsM from './bonds.js';
import * as contagionM from './contagion.js';
import * as wanderM from './wander.js';
import * as practiceM from './practice.js';
import {
  HOUR, MIN, bjOf, displayName, hashKey, maskDigits, r3, realMsOfBj,
} from './mind-common.js';

export const MIND_LIMITS = Object.freeze({
  logBytes: 32 * 1024 * 1024, // 日志超过这么大就轮转（2026-10-30 从 2MB 调大：校准要两周完整数据，2MB 只留得下四五天）
  lineBytes: 8 * 1024, // 一行最多这么大（超了先砍长列表）
  readBytesPerTick: 8 * 1024 * 1024, // 一拍最多读这么多聊天记录（第一次会把以前的都读一遍）
  heartbeatMs: HOUR, // 没事的时候多久写一行心跳
  maxConvCtx: 200,
  maxEpisodes: 2000,
  graphTimeoutMs: 8000,
});

const WHO = Object.freeze({
  fish: {
    brain: 'whale', name: '小鲸鱼', selfName: '小鲸鱼', selfAliases: ['小鲸鱼', '鲸鱼', '小鲸', '🐳'], sisterNames: ['姐姐', '克劳德姐姐'], familyNames: { owner: '老大', sister: '姐姐' },
    stateSub: 'state', toolFiles: ['state/tool-calls.jsonl.1', 'state/tool-calls.jsonl'], toolFormat: 'fish', houseGroups: ['小房子'],
  },
  sister: {
    brain: 'sister', name: '姐姐', selfName: '姐姐', selfAliases: ['克劳德', '姐姐', '📖'], sisterNames: ['小鲸鱼'], familyNames: { owner: '老大', sister: '小鲸鱼' },
    stateSub: 'sister/state', toolFiles: ['sister/state/sister.log'], toolFormat: 'sister', houseGroups: ['小房子'],
  },
  // 2026-12-16 初值，往后看她自己：白珑（三妹）。脑子还没进 brains.json（brain 空着，用住户表登记的 sanmei/home/脑子）；
  // 她的聊天记录是 sanmei/state/chat.jsonl（不是按天的 md），这里读不到，等接她的聊天记录再开；工具记录也还没有。
  sanmei: {
    brain: 'sanmei', name: '白珑', selfName: '白珑', selfAliases: ['白珑', '三妹', '珑珑'], sisterNames: ['大姐', '小克'], kinNames: { fish: ['二姐', '鲸鲸', '小鲸鱼'] }, prefixKeys: { sister: ['大姐'], fish: ['二姐'] }, familyKeys: ['owner', 'sister', 'fish'], familyNames: { owner: '老大', sister: '大姐', fish: '二姐' }, selfLabels: ['我'], // 12-16 老大「分开算」：大姐、二姐各一份亲近 // 2026-12-16 进了 brains.json：聊天记录读 sanmei/state/chatlog-md（她的程序整理出来的）
    stateSub: 'sanmei/state', toolFiles: [], toolFormat: 'sister', houseGroups: ['小房子'],
    // 12-16 她的群记录按群号起名：小房子的群号跟 sanmei/policy.mjs 的 houseIds 一样从这两份 config 的 houseGroups 读（号码不写进代码）；
    // 认出小房子以前算的亲近（小房子当成「一个群」）载入时重算一次（rebuild）
    houseConfigs: ['sister/config.json', 'sanmei/config.json'], rebuild: ['house-gid-1216'],
  },
});

/** config 里的 houseGroups（数组是群号列表，对象是 群号 → 名字）→ 群号字符串。读不到给空。 */
export function houseIdsOf(root, files = []) {
  const out = new Set();

  for (const f of files) {
    const hg = readJson(path.join(root, f))?.houseGroups;

    for (const id of Array.isArray(hg) ? hg : hg && typeof hg === 'object' ? Object.keys(hg) : []) if (String(id).trim()) out.add(String(id).trim());
  }

  return [...out];
}

/** 2026-12-16 还没进 brains.json 的人（白珑）：照脑子的固定结构，从住户表登记的目录推出这里要用的几处。 */
function residentBrain(root, who) {
  const dir = brainDirOf(root, who);

  return { indexDir: path.join(dir, '.索引'), chatLogs: '', momentsDir: path.join(dir, '瞬间'), mood: path.join(dir, '最近', '心情.json') };
}

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

function writeJsonAtomic(file, data) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

/** 图谱点的 id（十六进制指纹，可带「imp:」这类前缀，必须夹着字母）：不是号码，原样留着给控制台去点开。 */
const HEX_ID_RE = /^(?:[a-z]+:)*(?=[0-9a-f]*[a-f])[0-9a-f]{8,}$/;

/** 对象里所有字符串过一遍 maskDigits（号码不出去）；只有 id 字段里的十六进制指纹不动。 */
export function deepMask(v, key = '') {
  if (typeof v === 'string') return key === 'id' && HEX_ID_RE.test(v) ? v : maskDigits(v);
  if (Array.isArray(v)) return v.map((x) => deepMask(x));
  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [maskDigits(k), deepMask(x, k)]));

  return v;
}

/**
 * 聊天记录的文件名 → 会话：{ key, type: 'group' | 'private', name, partnerKey, house, skip }。认不出返回 null。
 * 会话 key 里不留号码（整个是数字的群名 / 昵称换成指纹）。
 */
export function convOfChatLog(file, { houseGroups = ['小房子'] } = {}) {
  const m = String(file).match(/^(\d{4}-\d{2}-\d{2})(?:-(.+))?\.md$/);

  if (!m) return null;

  const day = m[1];
  const suffix = m[2] || '';
  const idOf = (prefix, raw) => {
    const { name, numeric } = displayName(raw, prefix === 'g' ? '一个群' : '一位没留名字的');

    return { key: numeric ? `${prefix}#${hashKey(raw)}` : `${prefix}:${name}`, name };
  };

  if (!suffix) return { day, key: 'p:sister', type: 'private', name: '姐妹私聊', partnerKey: 'sister', house: false };
  if (suffix === '老大') return { day, key: 'p:owner', type: 'private', name: '老大私聊', partnerKey: 'owner', house: false };
  if (suffix === '姐姐') return { day, key: 'p:sister', type: 'private', name: '姐妹私聊', partnerKey: 'sister', house: false };
  // 12-16 白珑的私聊记录按 -大姐 / -二姐 分文件（sister/qq-mcp-who.mjs sanmeiChatLabelOf），各算各的
  if (suffix === '大姐') return { day, key: 'p:sister', type: 'private', name: '大姐私聊', partnerKey: 'sister', house: false };
  if (suffix === '二姐') return { day, key: 'p:fish', type: 'private', name: '二姐私聊', partnerKey: 'fish', house: false };
  // 12-16 大姐跟白珑的私聊（sister/聊天记录/<日期>-三妹.md），人键是 sanmei（bonds.js 的 KIN_NAMES）
  if (suffix === '三妹') return { day, key: 'p:sanmei', type: 'private', name: '三妹私聊', partnerKey: 'sanmei', house: false };
  if (suffix === '说说') return { day, key: 'qzone', type: 'qzone', name: '说说', skip: true };
  if (suffix === '抖音老大') return { day, key: 'dy:owner', type: 'private', name: '老大的抖音私信', partnerKey: 'owner', house: false };
  if (suffix.startsWith('抖音')) { const c = idOf('dy', suffix.slice(2));

 return { day, ...c, type: 'private', partnerKey: '', house: false }; }

  // 12-16 白珑的群记录文件名是群号（-群<号>）：houseGroups 里带上小房子的群号（从 config 读，见 houseIdsOf），认出来叫「小房子」，键照旧是指纹
  if (suffix.startsWith('群')) { const raw = suffix.slice(1); const c = idOf('g', raw); const house = houseGroups.map(String).includes(raw);

 return { day, ...c, ...(house ? { name: '小房子' } : {}), type: 'group', house }; }

  if (suffix.startsWith('私聊')) { const c = idOf('p', suffix.slice(2));

 return { day, ...c, type: 'private', partnerKey: '', house: false }; }

  return null;
}

const LINE_RE = /^- (\d{1,2}:\d{2}) \*\*(.+?)\*\*：(.*)$/;

/** 聊天记录里的一行 → 消息（不是消息行返回 null）。conv 是 convOfChatLog 的结果。 */
/** 2026-11-21：她叫过他的所有叫法（家里 称呼-<谁>.json 的 call 和 history；没有就老大 / 老爹 / 主人）。 */
export function ownerNamesOf(root, who) {
  const out = new Set(['老大', '老爹', '主人']);

  try {
    const j = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', `称呼-${who}.json`), 'utf8'));

    for (const c of [j?.call, ...(Array.isArray(j?.history) ? j.history.map((h) => h?.call) : [])]) if (c && String(c).trim()) out.add(String(c).trim());
  } catch { /* 没定过就用默认几个 */ }

  return [...out];
}

/** 她现在怎么叫他（称呼-<谁>.json 的 call；没有就妹妹「老爹」、姐姐「老大」，跟 home.js 的 ownerCall 一样）。 */
export function ownerCallOf(root, who) {
  try { const c = String(JSON.parse(fs.readFileSync(path.join(root, '共享', '家', `称呼-${who}.json`), 'utf8'))?.call || '').trim(); if (c) return c; } catch { /* 用默认 */ }

  return who === 'fish' ? '老爹' : '老大';
}

/**
 * 2026-11-21：亲近度里同一个他被记成了两个人——「名:老爹」这样的条目并进 owner：句数加起来、最近时间取晚的、余温取大的；
 * 亲近、信任、疙瘩按家里人那条（外人那套参数算出来的不搬），名字改成她现在的叫法。返回并了几条。
 */
export function mergeOwnerAliases(st, names, call) {
  if (!st?.people?.owner) return 0;

  const o = st.people.owner;
  let n = 0;

  for (const name of names) {
    const k = `名:${name}`;
    const p = st.people[k];

    if (!p) continue;

    o.count = (Number(o.count) || 0) + (Number(p.count) || 0);
    for (const t of ['lastAt', 'lastSeenAt']) o[t] = Math.max(Number(o[t]) || 0, Number(p[t]) || 0);
    o.firstAt = Math.min(Number(o.firstAt) || Infinity, Number(p.firstAt) || Infinity);
    o.glow = Math.max(Number(o.glow) || 0, Number(p.glow) || 0);
    delete st.people[k];
    n += 1;
  }

  if (call) o.name = call;

  return n;
}

export function parseChatLine(line, conv, persona) {
  const m = String(line).match(LINE_RE);

  if (!m || !conv || conv.skip) return null;

  const at = realMsOfBj(conv.day, m[1]);

  if (!Number.isFinite(at)) return null;

  const raw = m[2].trim();
  const self = raw === persona.selfName || (persona.selfLabels || []).includes(raw); // 12-16 白珑的聊天记录里她自己那行署「我」
  const who = self ? { key: '', name: persona.name } : bondsM.personKeyOf(raw, { ownerNames: persona.ownerNames || ['老大', '老爹', '主人'], sisterNames: persona.sisterNames, prefixKeys: persona.prefixKeys, ...(persona.kinNames ? { kinNames: { ...bondsM.KIN_NAMES, ...persona.kinNames } } : {}) }); // 2026-11-21 她叫过他的所有叫法都是他

  return { at, conv, self, speakerKey: who.key, speakerName: who.name, text: m[3] };
}

/** 从 start 读到 end（字节），只交出完整的行；返回 { lines, consumed }。 */
function readNewLines(file, start, end) {
  const len = end - start;

  if (len <= 0) return { lines: [], consumed: 0 };

  const fd = fs.openSync(file, 'r');

  try {
    const buf = Buffer.alloc(len);
    const n = fs.readSync(fd, buf, 0, len, start);
    const last = buf.lastIndexOf(0x0a, n - 1);

    if (last === -1) return { lines: [], consumed: 0 };

    return { lines: buf.subarray(0, last).toString('utf8').split('\n').map((l) => l.replace(/\r$/, '')), consumed: last + 1 };
  } finally { fs.closeSync(fd); }
}

/** 默认的图谱读取：GET 127.0.0.1:3210/graph（紧凑格式，600 个点以内）。读不到返回 null。 */
export function httpGraphFetcher({ base = 'http://127.0.0.1:3210', limit = 600, timeoutMs = MIND_LIMITS.graphTimeoutMs, fetchImpl = globalThis.fetch } = {}) {
  return async (brainId) => {
    try {
      const r = await fetchImpl(`${base}/graph?brain=${encodeURIComponent(brainId)}&limit=${limit}&compact=1`, { method: 'GET', signal: AbortSignal.timeout(timeoutMs) });

      if (!r.ok) return null;

      const j = await r.json();

      return j?.ok === false ? null : j;
    } catch { return null; }
  };
}

/** 读 瞬间/*.jsonl 拼一张小图（只读）。 */
export function graphFromMomentsDir(dir, { nowMs = Date.now(), max = MIND_LIMITS.maxEpisodes } = {}) {
  const eps = [];

  try {
    for (const f of fs.readdirSync(dir)) {
      if (!f.endsWith('.jsonl')) continue;

      for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
        if (!line.trim()) continue;

        try { eps.push(JSON.parse(line)); } catch { /* 坏行跳过 */ }
      }
    }
  } catch { return null; }

  eps.sort((a, b) => (b.at || 0) - (a.at || 0));

  return wanderM.graphFromEpisodes(eps.slice(0, max), { nowMs });
}

/** 四个器官的神经通路合在一起（同 id 的节点合并，modules 列出来自哪几个模块）。给 nerves.js 注册用。 */
export function mindWiring() {
  const nodes = new Map();
  const edges = [];

  for (const m of [bondsM, contagionM, wanderM, practiceM]) {
    for (const n of m.NODES) {
      const hit = nodes.get(n.id);

      if (hit) hit.modules = [...new Set([...hit.modules, n.module])];
      else nodes.set(n.id, { ...n, modules: [n.module] });
    }

    edges.push(...m.EDGES);
  }

  return { nodes: [...nodes.values()], edges };
}

function mergePulses(list, max = 24) {
  const best = new Map();

  for (const p of list) if (p?.edge) best.set(p.edge, Math.max(best.get(p.edge) || 0, p.strength || 0));

  return [...best].sort((a, b) => b[1] - a[1]).slice(0, max).map(([e, s]) => ({ edge: e, strength: r3(s) }));
}

function fitLine(line, maxBytes) {
  let s = JSON.stringify(line);

  if (Buffer.byteLength(s) <= maxBytes) return s;

  const cut = { ...line, bonds: { ...line.bonds, changed: (line.bonds?.changed || []).slice(0, 3) }, contagion: (line.contagion || []).slice(0, 3), pulses: (line.pulses || []).slice(0, 6), truncated: true };

  if (cut.wander?.steps) cut.wander = { ...cut.wander, steps: cut.wander.steps.slice(0, 3) };

  s = JSON.stringify(cut);

  return Buffer.byteLength(s) <= maxBytes ? s : JSON.stringify({ at: line.at, bj: line.bj, who: line.who, truncated: true });
}

/**
 * 一个人的影子驱动。opts：
 *   who：'fish' | 'sister'；root：项目根（默认真根）；brains：createBrains(root) 的结果（可以注入）
 *   stateDir / chatLogDir / toolFiles / hormoneFile / bondsFile / momentsDir：都有默认值，测试用临时目录覆盖
 *   fetchGraph：async (brainId) => 图谱 | null（默认 GET 127.0.0.1:3210/graph）；skewMs：() => 本机快多少毫秒；clock：() => 本机毫秒
 *   cfg：{ bonds, contagion, wander, practice } 各器官的参数覆盖；limits：覆盖 MIND_LIMITS；onError
 * 返回 { who, files, tick: async () => 这一拍的记录 | null, snapshot: () => 当前快照 }。tick 绝不抛。
 */
export function createMindShadow(opts = {}) {
  const {who} = opts;

  if (!Object.hasOwn(WHO, who)) throw new Error(`who 只能是 fish 或 sister（或 sanmei）：${who}`);

  const P = WHO[who];
  const brains = opts.brains || createBrains(opts.root);
  const root = brains.PROJECT_ROOT;
  const brain = P.brain ? brains.brainOf(P.brain) : residentBrain(root, who);
  const stateDir = opts.stateDir || path.join(root, P.stateSub);
  const files = {
    log: path.join(stateDir, `mind-${who}.jsonl`),
    logOld: path.join(stateDir, `mind-${who}.1.jsonl`),
    snapshot: path.join(stateDir, `mind-${who}.json`),
    state: path.join(stateDir, `mind-${who}.state.json`),
    bonds: opts.bondsFile || path.join(brain.indexDir, '亲近.json'),
    chatLogDir: opts.chatLogDir || brain.chatLogs,
    toolFiles: opts.toolFiles || P.toolFiles.map((f) => path.join(root, f)),
    hormone: opts.hormoneFile || path.join(stateDir, `hormones-${who}.json`),
    momentsDir: opts.momentsDir || brain.momentsDir,
  };
  const L = { ...MIND_LIMITS, ...opts.limits };
  const cfg = opts.cfg || {};
  const onError = opts.onError || (() => {});
  const clock = opts.clock || (() => Date.now());
  const fetchGraph = opts.fetchGraph || httpGraphFetcher();
  const houseGroups = opts.houseGroups || [...P.houseGroups, ...houseIdsOf(root, P.houseConfigs || [])];
  let skewCache = { at: 0, v: 0 };
  const skew = () => {
    try {
      if (opts.skewMs) return Number(opts.skewMs()) || 0;

      if (clock() - skewCache.at > 10 * MIN) skewCache = { at: clock(), v: Number(readJson(path.join(root, 'state', 'clock-skew.json'))?.skewMs) || 0 };

      return skewCache.v;
    } catch { return 0; }
  };

  const nowReal = () => clock() - skew();

  // ── 读状态 ──
  const t0 = nowReal();
  const savedBonds = readJson(files.bonds);
  let bonds = savedBonds?.state?.kind === 'bonds' ? savedBonds.state : bondsM.createState(cfg.bonds, { now: t0, persona: who, familyNames: P.familyNames, ...(P.familyKeys ? { family: P.familyKeys } : {}) });
  // 12-16 白珑：以前两位姐姐并成一个「姐姐们」，存档里补上二姐、改回各自的叫法（家里人的名字以这里为准）
  if (P.familyKeys) {
    const fresh = bondsM.createState(cfg.bonds, { now: t0, persona: who, family: P.familyKeys, familyNames: P.familyNames });
    for (const k of P.familyKeys) {
      if (!bonds.family.includes(k)) bonds.family.push(k);
      if (!bonds.people[k]) bonds.people[k] = fresh.people[k];
      else if (P.familyNames?.[k]) bonds.people[k].name = P.familyNames[k];
    }
  }
  // 2026-11-21：他的几个叫法认成同一个人，以前分出去的并回来
  const ownerNames = ownerNamesOf(root, who);
  try { mergeOwnerAliases(bonds, ownerNames, ownerCallOf(root, who)); } catch { /* 并不了下次再并 */ }
  const PX = { ...P, ownerNames };
  const saved = readJson(files.state) || {};
  let contagion = saved.contagion?.kind === 'contagion' ? saved.contagion : contagionM.createState(cfg.contagion, { now: t0, persona: who });
  let wander = saved.wander?.kind === 'wander' ? saved.wander : wanderM.createState(cfg.wander, { now: t0, persona: who });
  let practice = saved.practice?.kind === 'practice' ? saved.practice : practiceM.createState(cfg.practice, { now: t0, persona: who });
  const cursors = saved.cursors || { chat: {}, tools: {} };
  const selfMood = bondsM.SELF_MOOD_HURT[who] && cfg.bonds?.selfMood !== false; // 2026-11-27 疙瘩看她自己记的心情
  const moodFile = opts.moodFile || brain.mood;
  if (selfMood && !cursors.moodAt) cursors.moodAt = t0; // 第一次：从现在起算，以前的心情不翻旧账
  const convCtx = new Map(Array.isArray(saved.convCtx) ? saved.convCtx : []);
  // 12-16 载入迁移：认人的规矩改了（白珑认出小房子的群号）→ 亲近、群里气氛按全部聊天记录从头重算一次（跟 scripts/replay-bonds.mjs 一样从头读）；
  // 走神、熟练不动。没存档（第一次起）不用重算。做过的记在状态文件 mig 里
  const mig = new Set(Array.isArray(saved.mig) ? saved.mig : []);
  for (const m of P.rebuild || []) {
    if (mig.has(m)) continue;
    mig.add(m);
    if (!saved.cursors) continue;
    bonds = bondsM.createState(cfg.bonds, { now: t0, persona: who, familyNames: P.familyNames, ...(P.familyKeys ? { family: P.familyKeys } : {}) });
    contagion = contagionM.createState(cfg.contagion, { now: t0, persona: who });
    cursors.chat = {};
    convCtx.clear();
  }
  let felt = saved.felt || { bonds: null, contagion: null, wander: null, practice: null };
  let lastSelfAt = Number(saved.lastSelfAt) || 0;
  let lastToolHost = Number(saved.lastToolHost) || 0;
  let lastLineAt = Number(saved.lastLineAt) || 0;
  let lastSnapshot = readJson(files.snapshot);
  let running = false;

  function readChat() {
    const out = [];
    let budget = L.readBytesPerTick;
    let list = [];

    try { list = fs.readdirSync(files.chatLogDir).filter((f) => f.endsWith('.md')).sort(); } catch { return out; }

    // 2026-10-30 进度表的键：文件名里的五位以上数字（没名字的群 / 私聊会用 QQ 号当名字）换成指纹，状态文件里也不留号码
    const curKey = (f) => f.replaceAll(/[0-9０-９]{5,}/g, (m) => hashKey(m));
    const present = new Set(list.map(curKey));

    for (const k of Object.keys(cursors.chat)) if (!present.has(k)) delete cursors.chat[k];

    for (const f of list) {
      if (budget <= 0) break;

      const conv = convOfChatLog(f, { houseGroups });

      if (!conv || conv.skip) continue;

      const full = path.join(files.chatLogDir, f);
      const ck = curKey(f);
      let size = 0;

      try { size = fs.statSync(full).size; } catch { continue; }

      let off = Number(cursors.chat[ck]) || 0;

      if (size < off) off = 0; // 文件被重写了，从头读

      if (size <= off) continue;

      const end = Math.min(size, off + budget);
      const { lines, consumed } = readNewLines(full, off, end);
      cursors.chat[ck] = off + consumed;
      budget -= consumed;

      for (const line of lines) {
        const msg = parseChatLine(line, conv, PX);

        if (msg) out.push(msg);
      }
    }

    return out.sort((a, b) => a.at - b.at);
  }

  function readTools() {
    const out = [];
    let watermark = lastToolHost;

    for (const file of files.toolFiles) {
      let size = 0;

      try { size = fs.statSync(file).size; } catch { continue; }

      let off = Number(cursors.tools[file]) || 0;

      if (size < off) off = 0; // 轮转了：从头读，按时间水位去重

      if (size <= off) continue;

      const { lines, consumed } = readNewLines(file, off, Math.min(size, off + L.readBytesPerTick));
      cursors.tools[file] = off + consumed;

      for (const line of lines) {
        const rows = P.toolFormat === 'fish' ? [practiceM.parseFishToolLine(line)].filter(Boolean) : practiceM.parseSisterToolLine(line);

        for (const r of rows) {
          if (r.hostMs <= lastToolHost) continue;

          watermark = Math.max(watermark, r.hostMs);
          // 2026-11-06：妹妹的 tool-calls.jsonl 本来就是真实时间，不能再扣一次偏差（姐姐的 sister.log 是本机钟，要扣）
          out.push({ tool: r.tool, at: P.toolFormat === 'fish' ? r.hostMs : r.hostMs - skew() });
        }
      }
    }

    lastToolHost = watermark;

    return out;
  }

  const asleepNow = () => readJson(files.hormone)?.hormones?.asleep === true;

  async function loadGraph(nowMs) {
    try {
      const g = await fetchGraph(P.brain);

      if (g && Array.isArray(g.nodes) && g.nodes.length > 0) return { graph: g, from: 'graph' };
    } catch { /* 用备用 */ }

    const g2 = graphFromMomentsDir(files.momentsDir, { nowMs, max: L.maxEpisodes });

    return g2 && g2.nodes.length > 0 ? { graph: g2, from: 'moments' } : { graph: null, from: '' };
  }

  function rotateLog() {
    try {
      if (fs.statSync(files.log).size >= L.logBytes) fs.renameSync(files.log, files.logOld);
    } catch { /* 还没有日志 */ }
  }

  function buildSnapshot(now, extra = {}) {
    return deepMask({
      v: 1,
      who,
      name: P.name,
      shadow: true,
      at: bjOf(now).text,
      updatedAt: new Date(clock()).toISOString(),
      bonds: bondsM.snapshot(bonds, cfg.bonds, { now }),
      contagion: contagionM.snapshot(contagion, cfg.contagion, { now }),
      wander: wanderM.snapshot(wander, cfg.wander, { now }),
      practice: practiceM.snapshot(practice, cfg.practice, { now }),
      felt: {
        bonds: felt.bonds?.line || '', contagion: felt.contagion?.line || '', wander: felt.wander?.line || '', practice: felt.practice?.line || '',
      },
      idleMin: lastSelfAt ? Math.round((now - lastSelfAt) / MIN) : null,
      asleep: extra.asleep ?? false,
      pulses: extra.pulses || [],
      graphFrom: extra.graphFrom || '',
    });
  }

  function persist(now, lineObj) {
    fs.mkdirSync(stateDir, { recursive: true });

    if (convCtx.size > L.maxConvCtx) for (const k of [...convCtx.keys()].slice(0, convCtx.size - L.maxConvCtx)) convCtx.delete(k);

    writeJsonAtomic(files.bonds, { v: 1, who, kind: 'bonds', updatedAt: new Date(clock()).toISOString(), state: bonds });
    writeJsonAtomic(files.state, {
      v: 1, who, cursors, convCtx: [...convCtx], lastSelfAt, lastToolHost, lastLineAt, contagion, wander, practice, felt, mig: [...mig],
    });
    writeJsonAtomic(files.snapshot, lastSnapshot);

    if (lineObj) {
      rotateLog();
      fs.appendFileSync(files.log, `${fitLine(lineObj, L.lineBytes)}\n`);
    }
  }

  /** 她心情时间线里上次读到之后的几笔 → 疙瘩事件（时间是心情记下的本机时间，扣掉钟偏算真实时间）。 */
  function readMoodHurt() {
    try {
      const rows = (readJson(moodFile)?.timeline || []).filter((r) => !r.from).map((r) => ({ ...r, at: Number(r.at) - skew() }));
      const fresh = rows.filter((r) => r.at > (cursors.moodAt || 0));
      if (!fresh.length) return [];
      cursors.moodAt = Math.max(...fresh.map((r) => r.at));
      return bondsM.moodHurtEvents(fresh, { persona: who, people: bonds.people, ownerNames });
    } catch (e) { onError(e); return []; }
  }

  async function tickInner() {
    const now = nowReal();
    const msgs = readChat();
    const tools = readTools();

    for (const m of msgs) if (m.self) lastSelfAt = Math.max(lastSelfAt, m.at);
    for (const t of tools) lastSelfAt = Math.max(lastSelfAt, t.at);

    // 亲近
    const nameOf = (key) => bonds.people[key]?.name || '';
    // 2026-11-27 老大：疙瘩让她自己记的心情决定——聊天里程序只认粗话和明显的凶（strongOnly），不再猜冷落；她心情理由里点名说被谁弄得不舒服才算一笔
    const bondEvents = [
      ...bondsM.bondEventsFromMessages(msgs, convCtx, { selfAliases: P.selfAliases, selfName: P.selfName, strongOnly: selfMood }),
      ...(selfMood ? [] : bondsM.coldEvents(convCtx, now, { nameOf })),
      ...(selfMood ? readMoodHurt() : []),
    ];
    const before = new Map(Object.entries(bonds.people).map(([k, p]) => [k, bondsM.closenessOf(bonds, k, cfg.bonds)]));
    bonds = bondsM.step(bonds, { now, events: bondEvents }, cfg.bonds);

    // 传染
    contagion = contagionM.step(contagion, { now, messages: msgs, bonds }, cfg.contagion);

    // 熟练
    practice = practiceM.step(practice, { now, events: tools }, cfg.practice);

    // 走神
    const asleep = asleepNow();
    const idleMs = lastSelfAt ? now - lastSelfAt : Infinity;
    let graphFrom = '';
    let graph = null;

    if (wanderM.wanderDue(wander, { now, idleMs, asleep }, cfg.wander)) ({ graph, from: graphFrom } = await loadGraph(now));

    wander = wanderM.step(wander, { now, idleMs, asleep, graph }, cfg.wander);
    const walk = wander.lastWalk;

    // 体感
    felt = {
      bonds: bondsM.feltLine(bonds, felt.bonds, cfg.bonds, { now }),
      contagion: contagionM.feltLine(contagion, felt.contagion, cfg.contagion),
      wander: wanderM.feltLine(wander, felt.wander, cfg.wander, { now }),
      practice: practiceM.feltLine(practice, felt.practice, cfg.practice, { now }),
    };

    // 神经通路的脉冲
    const touchedSkills = [...new Set(tools.map((t) => practiceM.skillOf(t.tool)).filter(Boolean))];
    const pulses = mergePulses([
      ...bondEvents.filter((e) => e.type !== 'seen').flatMap(bondsM.pulsesOf),
      ...Object.values(contagion.groups).flatMap((g) => contagionM.pulsesOf(g.push)),
      ...wanderM.pulsesOf(walk),
      ...touchedSkills.flatMap((k) => practiceM.pulsesOf(practice.skills[k]?.level || 0)),
    ]);

    lastSnapshot = buildSnapshot(now, { asleep, pulses, graphFrom });

    // 这一拍的记录：有事才写；没事每小时一行心跳
    const touched = [...new Set(bondEvents.filter((e) => e.type !== 'seen').map((e) => e.key))];
    const changed = touched.map((k) => {
      const p = bonds.people[k];

      if (!p) return null;

      const c = bondsM.closenessOf(bonds, k, cfg.bonds);

      return { name: p.name, kind: p.kind, closeness: r3(c), delta: r3(c - (before.get(k) ?? c)), hurt: r3(p.hurt) };
    }).filter(Boolean).slice(0, 8);
    const busy = msgs.length > 0 || tools.length > 0 || walk;
    const hostNow = clock();
    let line = null;

    if (busy || hostNow - lastLineAt >= L.heartbeatMs) {
      lastLineAt = hostNow;
      line = deepMask({
        at: new Date(hostNow).toISOString(),
        bj: bjOf(now).text,
        who,
        n: { msgs: msgs.length, bondEvents: bondEvents.length, tools: tools.length },
        bonds: { closest: lastSnapshot.bonds.closest, changed },
        contagion: lastSnapshot.contagion.groups.filter((g) => g.n > 0 || Math.abs(g.push.valence) + g.push.arousal > 0.02)
          .slice(0, 6).map((g) => ({ name: g.name, label: g.label, push: g.push, susceptibility: g.susceptibility })),
        push: lastSnapshot.contagion.push,
        wander: walk ? { steps: walk.steps, thought: walk.thought, from: graphFrom } : null,
        practice: touchedSkills.map((k) => ({ label: practiceM.SKILLS[k], level: r3(practice.skills[k].level), felt: practiceM.skillFeel(practice.skills[k], now, cfg.practice, who) })),
        felt: lastSnapshot.felt,
        asleep,
        pulses,
      });
    }

    persist(now, line);

    return line;
  }

  return {
    who,
    files,
    /** 跑一拍。上一拍还没跑完就跳过（返回 null）。绝不抛。 */
    async tick() {
      if (running) return null;

      running = true;

      try { return await tickInner(); } catch (error) { onError(error);

 return null; } finally { running = false; }
    },
    /** 当前快照（跑过至少一拍才有；之前读文件里的）。 */
    snapshot() { return lastSnapshot; },
    /** 走神状态（以后接进她醒时提示用：wanderPromptLine(shadow.wanderState(), { now })）。 */
    wanderState() { return wander; },
  };
}

/**
 * 起定时器：firstDelayMs 后跑第一拍，之后每 intervalMs 一拍。enabled=false 什么都不做。
 * 返回 { shadow, stop }。定时器 unref，出错走 onError。
 */
export function startMindShadow({ intervalMs = 5 * MIN, firstDelayMs = 90e3, enabled = true, ...opts } = {}) {
  if (enabled === false) return { shadow: null, stop() {} };

  let shadow = null;

  try { shadow = createMindShadow(opts); } catch (error) { (opts.onError || (() => {}))(error);

 return { shadow: null, stop() {} }; }

  const run = () => { shadow.tick().catch(() => {}); };

  const first = setTimeout(run, firstDelayMs);
  const timer = setInterval(run, intervalMs);

  first.unref?.();
  timer.unref?.();

  return { shadow, stop() { clearTimeout(first); clearInterval(timer); } };
}
