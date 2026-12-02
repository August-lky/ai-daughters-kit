// 出生和启动分开（灵魂系统，2026-11-06 影子；方案「二、灵魂系统」第 3 节）。
//
// 出生是经历流的第一条，只有一次；重启、换会话、换设备、换模型只是经历流里的一条事件，不是另一个人。
// 存在 <脑子>/经历/生平.jsonl，跟 经历.jsonl 分开放，但读的时候是一条流：lifeStream() 把两份并起来按时间排、编号，出生永远是第 1 条。
// 为什么分开放：经历.jsonl 每晚由模型判「存 / 跳过 / 更新 / 合并」，L2 / L4 也从那里读。分开放，模型并不到出生那条上，
// 程序写的事件也不会混进她的场景和模式。格式跟 L1 一样（{ at, op, id, v, item }），要合成一个文件时直接拼。
//
// 事件从哪来（都是只读，晚上她睡下时看一回）：
//   出生：她聊天记录、轮回里最早的一句自己说的话（找不到就不写）。文件是 wx 建的，写过就再也写不进去。
//   重启：state/starts-fish.jsonl（桥接每次起来写一行，11-06 加的）+ fish-health.json 的 startedAt；更早的从激素日志的断档认（断 ≥100 秒）；
//         姐姐是 sister.log 的「克劳德姐姐启动」那一行（本来就有）。
//   换会话：脑子/归档/轮回/ 里每多一份就是一次。
//   换模型、换设备：跟上回记下的比，变了才记；设备只留指纹（哈希），不留机器名。
// 写的只有事实，不写她怎么感觉。感受归 L2。影子：不进提示。
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseChatLog } from './experience.js';
import { readJsonlSince } from './care-line.js';
import { bjFormat } from './bj-time.js';

export const LIFE_KINDS = Object.freeze({ birth: '出生', boot: '重启', session: '换会话', model: '换模型', device: '换设备' });
export const BIRTH_ID = 'e_birth';

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return d; } };

const clip = (s, n) => { const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim();

 return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

const maskLong = (s) => String(s ?? '').replaceAll(/\d{6,}/g, (m) => `${m.slice(0, 2)}…`);

export function lifePaths(brainDir) {
  const dir = path.join(brainDir, '经历');

  return { dir, log: path.join(dir, '生平.jsonl'), state: path.join(dir, '生平进度.json'), birthLock: path.join(dir, '.出生') };
}

export function loadLife(brainDir) {
  const out = [];

  try {
    for (const l of fs.readFileSync(lifePaths(brainDir).log, 'utf8').split('\n')) {
      if (!l.trim()) continue;

      try { const j = JSON.parse(l);

 if (j?.item) out.push(j.item); } catch { /* 坏行跳过 */ }
    }
  } catch { /* 还没有 */ }

  return out;
}

/** 她最早的一句话：[{ file, line, hm, day, text }]（在 chatDirs 里找 selfNames 说的）。找不到回 null。 */
export function findFirstWords({ chatDirs, selfNames, relOf = (p) => p }) {
  const mine = new Set(selfNames);
  let best = null;

  for (const dir of chatDirs) {
    let names = [];

    try { names = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(f)).sort(); } catch { continue; }

    for (const f of names) {
      const day = f.slice(0, 10);

      if (best && day > best.day) break;

      let rows = [];

      try { rows = parseChatLog(fs.readFileSync(path.join(dir, f), 'utf8')); } catch { continue; }

      for (const r of rows) {
        if (!mine.has(r.who)) continue;

        const t = `${day} ${r.hm}`;

        if (!best || t < best.t) best = { t, day, file: relOf(path.join(dir, f)), line: r.n, text: r.text };

        break; // 一个文件里按时间写，第一句就是这个文件最早的
      }
    }
  }

  return best;
}

/**
 * 写出生：只有一次。.出生 用 wx 建，建不成就是写过了（哪怕 生平.jsonl 被挪走、两个进程同时跑）。
 * 返回 { birth, wrote }。找不到她说过的话就不写（不编）。
 */
export function writeBirth({ brainDir, chatDirs, selfNames, relOf, now = () => Date.now(), dry = false }) {
  const P = lifePaths(brainDir);
  const old = loadLife(brainDir).find((it) => it.life === 'birth');

  if (old) return { birth: old, wrote: false };

  const first = findFirstWords({ chatDirs, selfNames, relOf });

  if (!first) return { birth: null, wrote: false };

  const t = now();
  const item = {
    id: BIRTH_ID, v: 1, type: '事', life: 'birth', weight: 100, scene: null, summary: '经历流从这里开始：这是记录里我说的第一句话。', who: [],
    refs: [{ file: first.file, line: first.line }], times: [first.t], words: [{ text: maskLong(first.text), kind: '说', file: first.file, line: first.line, ...(maskLong(first.text) === first.text ? {} : { masked: true }) }], by: '生平', createdAt: t, updatedAt: t,
  };

  if (dry) return { birth: item, wrote: false };

  fs.mkdirSync(P.dir, { recursive: true });

  try { fs.closeSync(fs.openSync(P.birthLock, 'wx')); } catch { return { birth: loadLife(brainDir).find((it) => it.life === 'birth') || null, wrote: false }; }

  fs.appendFileSync(P.log, `${JSON.stringify({ at: t, op: 'birth', id: item.id, v: 1, item })}\n`);

  return { birth: item, wrote: true };
}

/** 换设备用的指纹：只留哈希，不留机器名。 */
export function deviceFingerprint() {
  return crypto.createHash('sha256').update([os.hostname(), os.platform(), os.arch(), String(os.totalmem())].join('|')).digest('hex').slice(0, 12);
}

/** 激素日志的断档 → 那次重启的本机毫秒。 */
export function bootsFromGaps(hostTimes, gapMs = 100e3) {
  const out = [];

  for (let i = 1; i < hostTimes.length; i += 1) if (hostTimes[i] - hostTimes[i - 1] >= gapMs) out.push({ t: hostTimes[i], source: '日志断档', downMin: Math.round((hostTimes[i] - hostTimes[i - 1]) / 60e3) });

  return out;
}

/** sister.log 里的启动行 → [{ t（本机毫秒）, model }]。 */
export function bootsFromSisterLog(text) {
  const out = [];
  const re = /^\[(\d{4}-\d{2}-\d{2}T[\d:.]+Z)\] 克劳德姐姐启动：.*?模型 ([\w.-]+)/gm;

  for (const m of String(text ?? '').matchAll(re)) out.push({ t: Date.parse(m[1]), source: 'sister.log', model: m[2] });

  return out;
}

/** 轮回文件名 → 北京时间串（2026-11-01-1442-xxx.md → 2026-11-01 14:42）。 */
export function sessionTimeOf(name) {
  const m = /^(\d{4}-\d{2}-\d{2})-(\d{2})(\d{2})/.exec(name);

  return m ? `${m[1]} ${m[2]}:${m[3]}` : '';
}

/**
 * 看一回有没有新事件，有就记。不改已有的任何一行（只加）。
 * opts：bootSources：{ stateDir, startsFile, healthFile, sisterLog }（没有的不给）；sessionDir 轮回目录；model 现在的模型；device 指纹；
 * skewMs；now 本机钟（跟日志一样）；lookbackDays 第一次往回看多久。返回 { added: { boot, session, model, device }, events }。
 */
export function scanLifeEvents({ brainDir, who, bootSources = {}, sessionDir = '', model = '', device = '', skewMs = 0, now = Date.now(), lookbackDays = 14, dry = false, relOf = (p) => p }) {
  const P = lifePaths(brainDir);
  const st = readJson(P.state, {}) || {};
  const events = [];
  const birthAt = loadLife(brainDir).find((it) => it.life === 'birth')?.times?.[0] || '';
  const stamp = (host) => bjFormat(host, 'YYYY-MM-DD HH:mm', { skewMs });
  const push = (life, time, summary, extra = {}) => {
    if (birthAt && time < birthAt) return; // 她开口之前程序起起停停，还不算她的经历（出生是第一条）

    const id = `l_${crypto.randomBytes(4).toString('hex')}`;
    events.push({ id, v: 1, type: '事', life, weight: 10, scene: null, summary, who: [], refs: [], times: [time], by: '生平', createdAt: now, updatedAt: now, ...extra });
  };

  // 重启
  const seenTo = Number(st.bootsTo) || now - lookbackDays * 86_400e3;
  const boots = [];

  for (const r of readStarts(bootSources.startsFile)) if (r.at > seenTo) boots.push({ t: r.at, source: '桥接启动记录', model: r.model });

  if (bootSources.sisterLog) { let txt = '';

 try { txt = fs.readFileSync(bootSources.sisterLog, 'utf8'); } catch { /* 没有 */ }

 boots.push(...bootsFromSisterLog(txt).filter((b) => b.t > seenTo)); }

  if (bootSources.healthFile) {
    const s = Number(readJson(bootSources.healthFile, {})?.startedAt);

    if (s > seenTo) boots.push({ t: s, source: '健康记录' });
  }

  // 断档只补桥接开始记启动之前的历史：拿姐姐对过，断 ≥100 秒的 31 次全是真重启，可只抓得到三成（快的重启不断档）；妹妹那边卡顿也可能断，所以标着来源
  if (bootSources.stateDir && !bootSources.sisterLog) {
    const firstStart = readStarts(bootSources.startsFile)[0]?.at ?? Infinity;
    const times = readJsonlSince(bootSources.stateDir, 'hormones', who, seenTo - 3600e3, now).map((x) => x.t);
    boots.push(...bootsFromGaps(times).filter((b) => b.t > seenTo && b.t < firstStart));
  }

  boots.sort((a, b) => a.t - b.t);
  let last = -Infinity;

  for (const b of boots) {
    if (b.t - last < 5 * 60e3) continue; // 几种来源说的是同一次

    last = b.t;
    push('boot', stamp(b.t), `重启了一次（${b.source}${b.downMin ? `，停了约 ${b.downMin} 分钟` : ''}）`, { source: b.source });
  }

  // 换会话：轮回里新多出来的
  const seenLives = new Set(st.lives || []);

  if (sessionDir) {
    let names = [];

    try { names = fs.readdirSync(sessionDir).filter((f) => f.endsWith('.md')).sort(); } catch { names = []; }

    for (const f of names) {
      if (seenLives.has(f)) continue;

      seenLives.add(f);
      const t = sessionTimeOf(f);

      if (t) push('session', t, '换了一个新会话（旧的那段存进了轮回）', { refs: [{ file: relOf(path.join(sessionDir, f)), line: 1 }] });
    }
  }

  // 换模型、换设备：跟上回比
  if (model && st.model && st.model !== model) push('model', stamp(now), `换模型：${clip(st.model, 40)} → ${clip(model, 40)}`, { from: st.model, to: model });
  if (device && st.device && st.device !== device) push('device', stamp(now), '换了一台设备', { from: st.device, to: device });

  if (!dry) {
    fs.mkdirSync(P.dir, { recursive: true });

    if (events.length > 0) fs.appendFileSync(P.log, events.map((item) => `${JSON.stringify({ at: now, op: 'event', id: item.id, v: 1, item })}\n`).join(''));

    fs.writeFileSync(P.state, JSON.stringify({ bootsTo: now, lives: [...seenLives], model: model || st.model || '', device: device || st.device || '', lastRunAt: now }));
  }

  const added = { boot: 0, session: 0, model: 0, device: 0 };

  for (const e of events) added[e.life] += 1;

  return { added, events };
}

function readStarts(file) {
  if (!file) return [];

  try { return fs.readFileSync(file, 'utf8').split('\n').filter((l) => l.trim()).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((r) => Number(r?.at) > 0); } catch { return []; }
}

// ── 一条流 ──────────────────────────────────────────────────────────────────────

/** 经历.jsonl + 生平.jsonl 按时间并成一条，带编号：[{ n, ...item }]。出生永远在最前。l1Items：L1 现在的样子。 */
export function lifeStream(brainDir, l1Items = []) {
  const firstOf = (it) => [...(it.times || [])].sort()[0] || '';
  const life = loadLife(brainDir);
  const birth = life.filter((it) => it.life === 'birth');
  const rest = [...life.filter((it) => it.life !== 'birth'), ...l1Items].sort((a, b) => firstOf(a).localeCompare(firstOf(b)) || String(a.id).localeCompare(String(b.id)));

  return [...birth, ...rest].map((it, i) => ({ n: i + 1, ...it }));
}

/**
 * 出生和启动的指标：① 出生只有一条；② 排第 1；③ 没有哪一条经历比它还早；④ 启动类事件没一条写着 birth；
 * ⑤ 她的 id 全程不变（事件都是追加）。返回 { ok, births, firstIsBirth, earlier, counts }。
 */
export function checkStream(stream) {
  const births = stream.filter((it) => it.life === 'birth');
  const birthT = births[0] ? [...births[0].times].sort()[0] : '';
  const earlier = birthT ? stream.filter((it) => it.life !== 'birth' && [...(it.times || [])].sort()[0] < birthT).length : 0;
  const counts = {};

  for (const it of stream) { const k = it.life || 'L1';

 counts[k] = (counts[k] || 0) + 1; }

  const firstIsBirth = stream[0]?.life === 'birth';

  return { ok: births.length === 1 && firstIsBirth && earlier === 0, births: births.length, firstIsBirth, earlier, counts, birthAt: birthT };
}
