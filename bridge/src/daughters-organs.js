// 她们俩的网页（public/daughters.html）的四个「新器官」块（2026-10-30 老大：把身体层、神经通路、关系和心智、睡眠和梦都摆到网页上看）：
//   vitals  身体    读 body-<who>.json（心率、脑电波、长期负荷、精力、不适、各器官的体感句、最近两小时的曲线）
//   nerves  神经    读 nerves-<who>.json + nerves-topology-<who>.json（7 种调质、学来的线、最近的脉冲、最活跃的节点、通路图要的坐标）
//   bonds   关系    读 mind-<who>.json（亲近度、群里气氛、走神、熟能生巧）
//   causes  为什么 读 hormones-lv2-<who>.json 里 explainState 的结果（2026-10-31 lv2 影子通道的原因记录：现在哪几项偏了、为什么、最近几笔的调节因子）
//   sleep   睡眠和梦 读记忆服务（127.0.0.1:3210 的 /strength、/dreams）+ 脑子/.索引/睡眠整理/ 里最新的整理报告
//                   + 梦给她看过没有（妹妹 state/dreams-shown.json；姐姐 sister/state/sister-state.json 的 dreamsShown）
// 起名为什么是 vitals 而不是 body：/api/daughters/body 已经是「心情 + 激素」那一块了，路由先认它。
//
// 照 daughters-ear.js 的样子写：createOrgans(...) 返回 { vitals, nerves, bonds, sleep }，每项 { title, read(who) }，
// 在 daughters-data.js 的 organs 里并进去；网页那边 public/daughters.html 的 ORGAN_VIEWS 里各有一个画法。
//
// 这个文件**不写任何文件**，也不改任何器官模块（只读它们存下的快照）。读不到的地方不抛错：
//   文件不存在 → { ok: false, missing: true, reason: '还没有数据（刚接上，重启后开始记）' }
//   文件读不出来 / 服务没回应 → { ok: false, reason: '暂时读不到：…' }
// 时间一律返回本机毫秒（网页按 skewMs 校成北京时间）；已经是北京时间文字的（mind 的 lastAt、梦的 atText）原样给。
// 号码：五位以上的数字一律打码只留末四位（跟耳朵、印象一个做法）；亲近度里人的 id 是指纹，不往外给，只给名字。
import fs from 'node:fs';
import http from 'node:http';
import path from 'node:path';
import { maskNumbers } from './daughters-ear.js';
import { HORMONES as BODY_HORMONES, HORMONE_ABOUT } from './physio/params.js';

const MIN = 60e3;
export const NO_DATA = '还没有数据（刚接上，重启后开始记）';

const clip = (s, n) => {
  const t = String(s ?? '');

  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const text = (s, n) => clip(String(s ?? '').replaceAll(/\s+/g, ' ').trim(), n);
/** 数字取几位小数；不是数字（含 null / 空串 / 布尔）给 null。 */
const nd = (v, d = 3) => (v === null || v === undefined || v === '' || typeof v === 'boolean' || !Number.isFinite(+v) ? null : Math.round(+v * 10 ** d) / 10 ** d);
const missing = (what) => ({ ok: false, missing: true, reason: NO_DATA, ...(what ? { source: what } : {}) });
const unavailable = (what, err) => ({ ok: false, reason: `暂时读不到：${what}${err ? `（${clip(err?.message ?? err, 80)}）` : ''}` });

/** 里里外外所有字符串（含键名）过一遍号码打码。 */
export function maskDeep(v) {
  if (typeof v === 'string') return maskNumbers(v);

  if (Array.isArray(v)) return v.map((x) => maskDeep(x));

  if (v && typeof v === 'object') return Object.fromEntries(Object.entries(v).map(([k, x]) => [maskNumbers(k), maskDeep(x)]));

  return v;
}

function mtimeOf(file) {
  try { return fs.statSync(file).mtimeMs; } catch { return 0; }
}

/** 读一个快照文件：不存在 / 读不出来 / 正常，分开说。 */
function readSnapshot(file) {
  let raw;

  try { raw = fs.readFileSync(file, 'utf8'); } catch (error) { return { kind: error?.code === 'ENOENT' ? 'missing' : 'bad' }; }

  try {
    const json = JSON.parse(raw.replace(/^\uFEFF/, ''));

    if (json && typeof json === 'object') return { kind: 'ok', json, mtime: mtimeOf(file) };
  } catch { /* 下面按读不出来算 */ }

  return { kind: 'bad' };
}

function readJsonQuiet(file) {
  const r = readSnapshot(file);

  return r.kind === 'ok' ? r.json : null;
}

/** 日志文件的最后一行（只读末尾一小段）。 */
function lastJsonlLine(file, maxBytes = 16 * 1024) {
  try {
    const fd = fs.openSync(file, 'r');

    try {
      const {size} = fs.fstatSync(fd);
      const len = Math.min(size, maxBytes);
      const buf = Buffer.alloc(len);
      fs.readSync(fd, buf, 0, len, size - len);
      const lines = buf.toString('utf8').split('\n').filter((l) => l.trim());

      for (let i = lines.length - 1; i >= 0; i -= 1) {
        try { return JSON.parse(lines[i]); } catch { /* 半截的行，往前找 */ }
      }
    } finally { fs.closeSync(fd); }
  } catch { /* 没有日志 */ }

  return null;
}

/** 打到本机某个端口的 GET，返回 { status, body } 或 null（连不上 / 超时）。 */
function getJson(port, pathname, timeoutMs = 20_000) {
  return new Promise((resolve) => {
    let settled = false;
    const done = (v) => { if (!settled) { settled = true; resolve(v); } };

    try {
      const req = http.request({ host: '127.0.0.1', port, path: pathname, method: 'GET', timeout: timeoutMs }, (res) => {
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

// ── 名字对照（给老大看的中文）──────────────────────────────────────────────
const MOD_ORDER = ['dopamine', 'norepinephrine', 'serotonin', 'oxytocin', 'cortisol', 'acetylcholine', 'melatonin'];
const MOD_NAME = { dopamine: '多巴胺', norepinephrine: '去甲肾上腺素', serotonin: '血清素', oxytocin: '催产素', cortisol: '皮质醇', acetylcholine: '乙酰胆碱', melatonin: '褪黑素' };
const STAGE_NAME = { beta: 'β 专注', alpha: 'α 放松', theta: 'θ 犯困', delta: 'δ 深睡', rem: 'REM 做梦' };
const SPECIAL_NODE = { self: '她自己', input: '外界输入', learned: '学来的线' };
const shortName = (label, id) => String(label || id || '').replace(/[（(].*$/, '').trim() || String(id || '');

/**
 * @param {object} o
 * @param {object} o.brains createBrains(root) 的结果（睡眠整理、梦在各自脑子的 .索引/ 里）
 * @param {(who: string) => string} o.stateDirOf 'fish' → 桥接 state/；'sister' → sister/state/
 * @param {() => number} [o.now] 本机毫秒
 * @param {number} [o.memoryPort] 记忆服务端口，默认 3210
 * @param {number} [o.sleepCacheMs] 睡眠块两次去问记忆服务之间至少隔多久（强度要把整个脑子过一遍，别每分钟都算两次），默认 45 秒
 */
export function createOrgans({ brains, stateDirOf, now = () => Date.now(), memoryPort = 3210, sleepCacheMs = 45e3 } = {}) {
  // 2026-12-16 白珑（sanmei）有身体了：身体、身体核心、神经、为什么、睡眠阶段读她 sanmei/state/ 里的同名文件；
  // 她的脑子没进记忆服务，睡眠和梦里记忆服务那几样（强度、整理、梦）不去问，直接说没有（见 sleepCore）。
  const validWho = (who) => who === 'fish' || who === 'sister' || who === 'sanmei';
  const brainIdOf = (who) => (who === 'fish' ? 'whale' : who === 'sanmei' ? 'sanmei' : 'sister'); // 2026-12-16 白珑进了 brains.json，按她自己的问记忆服务
  const guard = (what, fn) => (who) => {
    if (!validWho(who)) return { ok: false, reason: 'who 要是 fish、sister 或 sanmei' };

    try { return maskDeep(fn(who)); } catch (error) { return unavailable(what, error); }
  };

  // ── 身体 ──────────────────────────────────────────────────────────────────
  const series = (a) => (Array.isArray(a) ? a.slice(-120).map((x) => nd(x, 3)) : []);

  function readVitals(who) {
    const name = `body-${who}.json`;
    const file = path.join(stateDirOf(who), name);
    const r = readSnapshot(file);

    if (r.kind === 'missing') return missing(name);

    if (r.kind === 'bad' || !r.json.now || typeof r.json.now !== 'object') return unavailable('身体快照读不出来（文件可能正在写，过一会儿再看）');

    const j = r.json;
    const n = j.now;
    const wave = n.wave || {};
    const heart = n.heart || {};
    const load = n.load || {};
    const energy = n.energy || {};
    const sick = n.sick || {};
    const updatedAt = Date.parse(j.at) || r.mtime;
    // 体感句：快照文件里没有，写在当天的日志（body-<who>.jsonl）每一行里；文件里有就用文件的
    const feltSrc = j.felt && typeof j.felt === 'object' ? j.felt : (lastJsonlLine(path.join(stateDirOf(who), `body-${who}.jsonl`))?.felt || {});
    const felt = {};

    for (const k of ['wave', 'heart', 'load', 'energy', 'sick']) felt[k] = text(feltSrc[k], 120);

    const rec = j.recent && typeof j.recent === 'object' ? j.recent : {};

    return {
      ok: true,
      who,
      source: name,
      updatedAt,
      stale: now() - updatedAt > 10 * MIN,
      asleep: Boolean(wave.asleep),
      heart: { bpm: nd(heart.bpm, 0), arousal: nd(heart.arousal), hrvMs: nd(heart.hrvMs, 0), chronic: nd(heart.chronic), recoveryMin: nd(heart.recoveryMin, 1) },
      wave: {
        stage: String(wave.stage || ''),
        label: String(wave.label || STAGE_NAME[wave.stage] || wave.stage || ''),
        stageMin: nd(wave.stageMin, 1),
        bands: Object.fromEntries(['delta', 'theta', 'alpha', 'beta', 'gamma'].map((b) => [b, nd(wave.bands?.[b])])),
        can: Object.fromEntries(['replay', 'dream', 'wander', 'focus', 'interrupt'].map((k) => [k, wave.can ? Boolean(wave.can[k]) : null])),
        interruptibility: nd(wave.interruptibility),
        sleptMin: nd(wave.sleep?.sleptMin, 1)
      },
      load: { load: nd(load.load), bp: load.bp ? { sys: nd(load.bp.sys, 0), dia: nd(load.bp.dia, 0) } : null, trend: { label: String(load.trend?.label || ''), perDay: nd(load.trend?.perDay) }, days: nd(load.days, 1) },
      energy: { energy: nd(energy.energy), tired: Boolean(energy.tired), idleMin: nd(energy.idleMin, 1) },
      sick: {
        discomfort: nd(sick.discomfort),
        inflame: nd(sick.inflame),
        phase: String(sick.phase || ''),
        causes: (Array.isArray(sick.causes) ? sick.causes : []).slice(0, 6).map((c) => ({ key: String(c.key || ''), label: text(c.label, 30), level: nd(c.level) })),
        netDown: Boolean(sick.netDown)
      },
      felt,
      recent: { stepMs: MIN, endAt: updatedAt, bpm: series(rec.bpm), arousal: series(rec.arousal), energy: series(rec.energy), discomfort: series(rec.discomfort) }
    };
  }

  // ── 神经 ──────────────────────────────────────────────────────────────────
  function readNerves(who) {
    const name = `nerves-${who}.json`;
    const dir = stateDirOf(who);
    const r = readSnapshot(path.join(dir, name));

    if (r.kind === 'missing') return missing(name);

    if (r.kind === 'bad' || !r.json.nodes || typeof r.json.nodes !== 'object') return unavailable('神经快照读不出来（文件可能正在写，过一会儿再看）');

    const j = r.json;
    const topo = readJsonQuiet(path.join(dir, `nerves-topology-${who}.json`));
    const topoNodes = new Map((Array.isArray(topo?.nodes) ? topo.nodes : []).filter((x) => x && x.id).map((x) => [String(x.id), x]));
    const topoMods = new Map((Array.isArray(topo?.modulators) ? topo.modulators : []).filter((x) => x && x.id).map((x) => [String(x.id), x]));
    const nodeName = (id) => (topoNodes.has(String(id)) ? shortName(topoNodes.get(String(id)).label, id) : (SPECIAL_NODE[id] || String(id ?? '?')));
    const otherSister = who === 'fish' ? '姐姐' : who === 'sanmei' ? '大姐 / 二姐' : '小鲸鱼'; // 白珑的「姐妹」来源是两位姐姐（2026-12-16 起分得出是谁：看特征里的「人:大姐 / 人:二姐」；大姐二姐这边三妹来的也落在这一类，看「人:三妹」）
    const srcName = (s) => ({ owner: '老大', sister: otherSister, group: '群友' }[s] || String(s || ''));
    const updatedAt = Date.parse(j.at) || Number(j.t) || r.mtime;
    const mods = MOD_ORDER.filter((m) => j.mods && m in j.mods).map((m) => ({ id: m, name: topoMods.get(m)?.label || MOD_NAME[m], value: nd(j.mods[m]) }));
    // 2026-11-05 对照列（只读）：同一种调质，原来 hormones.js 心理量换算的（mods）vs 身体核心激素换算的（modsPhysio，影子里并排算的那份）
    const modsCompare = j.modsPhysio && typeof j.modsPhysio === 'object'
      ? mods.filter((m) => m.id in j.modsPhysio).map((m) => ({ id: m.id, name: m.name, old: m.value, physio: nd(j.modsPhysio[m.id]) }))
      : [];
    const learned = (Array.isArray(j.learned) ? j.learned : []).filter((x) => x && Number.isFinite(+x.w)).sort((a, b) => b.w - a.w).slice(0, 10)
      .map((x) => ({ feat: text(x.feat, 40), to: String(x.to || ''), toName: nodeName(x.to), w: nd(x.w), n: nd(x.n, 0) }));
    const pulses = (Array.isArray(j.pulses) ? j.pulses : []).slice(-20).reverse().map((p) => ({
      from: String(p.f || ''), fromName: nodeName(p.f), to: String(p.t || ''), toName: nodeName(p.t), s: nd(p.s), sign: p.sg < 0 ? -1 : 1,
      src: p.pn ? String(p.pn).slice(0, 12) : p.src ? srcName(p.src) : '', /* 12-16 按人：三妹、大姐、二姐 */ cond: Boolean(p.cond), at: nd(p.ar, 0)
    }));
    const nodeAct = Object.entries(j.nodes).filter(([, x]) => x && Number.isFinite(+x.a)).map(([id, x]) => ({ id, a: nd(x.a), g: nd(x.g), inh: nd(x.inh) }));
    const top = [...nodeAct].sort((a, b) => b.a - a.a).slice(0, 8).map((x) => ({
      id: x.id, name: nodeName(x.id), group: topoNodes.get(x.id)?.group || '', a: x.a, base: nd(topoNodes.get(x.id)?.base), g: x.g, inh: x.inh
    }));
    const actOf = new Map(nodeAct.map((x) => [x.id, x]));
    const graphNodes = [...topoNodes.values()].filter((x) => Array.isArray(x.xy) && Number.isFinite(+x.xy[0]) && Number.isFinite(+x.xy[1]))
      .map((x) => ({ id: String(x.id), name: shortName(x.label, x.id), group: String(x.group || ''), xy: [nd(x.xy[0], 1), nd(x.xy[1], 1)], base: nd(x.base), a: actOf.get(String(x.id))?.a ?? null }));

    return {
      ok: true,
      who,
      source: name,
      updatedAt,
      stale: now() - updatedAt > 10 * MIN,
      asleep: Boolean(j.asleep),
      hasTopology: topoNodes.size > 0,
      mods,
      modsCompare,
      learned,
      pulses,
      top,
      graph: { nodes: graphNodes, top: top.map((x) => x.id), lines: pulses.filter((p) => graphNodes.some((x) => x.id === p.from) && graphNodes.some((x) => x.id === p.to)).slice(0, 12).map((p) => ({ from: p.from, to: p.to, s: p.s, sign: p.sign })) },
      counts: { learned: Array.isArray(j.learned) ? j.learned.length : 0, inFlight: Array.isArray(j.inFlight) ? j.inFlight.length : 0, dropped: nd(j.dropped, 0) }
    };
  }

  // ── 关系 ──────────────────────────────────────────────────────────────────
  function readBonds(who) {
    const name = `mind-${who}.json`;
    const r = readSnapshot(path.join(stateDirOf(who), name));

    if (r.kind === 'missing') return missing(name);

    if (r.kind === 'bad' || !r.json.bonds) return unavailable('关系快照读不出来（文件可能正在写，过一会儿再看）');

    const j = r.json;
    const updatedAt = Date.parse(j.updatedAt) || r.mtime;
    // 人用名字显示；id 是指纹，不往外给（连同没名字的人也只说「一位没留名字的」）
    const people = (Array.isArray(j.bonds?.people) ? j.bonds.people : []).filter((p) => p && typeof p === 'object')
      .sort((a, b) => (Number(b.closeness) || 0) - (Number(a.closeness) || 0) || (Number(b.familiarity) || 0) - (Number(a.familiarity) || 0)).slice(0, 8)
      .map((p) => ({
        name: text(p.name, 30) || '一位没留名字的', kind: String(p.kind || ''), closeness: nd(p.closeness), trust: nd(p.trust), hurt: nd(p.hurt), familiarity: nd(p.familiarity),
        count: nd(p.count, 0), lastAt: text(p.lastAt, 20), felt: text(p.felt, 120)
      }));
    const groups = (Array.isArray(j.contagion?.groups) ? j.contagion.groups : []).filter((g) => g && typeof g === 'object').slice(0, 12).map((g) => ({
      name: text(g.name, 30) || '一个群', label: text(g.label, 12), joy: nd(g.joy), hostility: nd(g.hostility), liveliness: nd(g.liveliness), calm: nd(g.calm),
      speakers: nd(g.speakers, 0), n: nd(g.n, 0), push: { valence: nd(g.push?.valence), arousal: nd(g.push?.arousal) }, lastAt: text(g.lastAt, 20)
    }));
    const pieces = (list) => (Array.isArray(list) ? list : []).slice(0, 6).map((s) => ({ label: text(s?.label, 30), via: text(s?.via, 20), private: Boolean(s?.private) }));
    const w = j.wander || {};
    const wander = {
      today: nd(w.today, 0),
      nextAt: text(w.nextAt, 20),
      lastThought: w.lastThought ? { at: text(w.lastThought.at, 20), line: text(w.lastThought.line, 160), pieces: pieces(w.lastThought.pieces), link: text(w.lastThought.link?.label, 40) } : null,
      walks: (Array.isArray(w.walks) ? w.walks : []).slice(0, 5).map((x) => ({ at: text(x.at, 20), steps: pieces(x.steps), thought: text(x.thought?.line, 160) }))
    };
    const skills = (Array.isArray(j.practice?.skills) ? j.practice.skills : []).filter((s) => s && typeof s === 'object').slice(0, 12).map((s) => ({
      skill: String(s.skill || ''), label: text(s.label, 20), level: nd(s.level), peak: nd(s.peak), sessions: nd(s.sessions, 0), calls: nd(s.calls, 0), lastAt: text(s.lastAt, 20), felt: text(s.felt, 40)
    }));
    const f = j.felt && typeof j.felt === 'object' ? j.felt : {};

    return {
      ok: true,
      who,
      source: name,
      updatedAt,
      stale: now() - updatedAt > 30 * MIN, // 心智每 5 分钟一拍
      asleep: Boolean(j.asleep),
      totalPeople: nd(j.bonds?.count, 0),
      people,
      groups,
      groupPush: j.contagion?.push ? { valence: nd(j.contagion.push.valence), arousal: nd(j.contagion.push.arousal) } : null,
      wander,
      skills,
      bestSkill: text(j.practice?.best, 20),
      felt: { bonds: text(f.bonds, 160), contagion: text(f.contagion, 160), wander: text(f.wander, 160), practice: text(f.practice, 160) }
    };
  }

  // ── 睡眠和梦 ──────────────────────────────────────────────────────────────
  const itemBrief = (it, extra = {}) => ({
    label: text(it?.label, 60), kind: String(it?.kind || ''), brief: text(it?.brief, 90), private: Boolean(it?.private),
    strength: nd(it?.strength), stability: nd(it?.stability, 1), recalls: nd(it?.recalls, 0), replays: nd(it?.replays, 0), offered: nd(it?.offered, 0), ...extra
  });
  const binsOf = (b) => (Array.isArray(b) ? b : []).map((x) => ({ from: nd(x.from, 1), to: nd(x.to, 1), n: nd(x.n, 0) }));
  const byKindOf = (k) => Object.entries(k && typeof k === 'object' ? k : {}).map(([kind, v]) => ({ kind, n: nd(v?.n, 0), avg: nd(v?.avg) })).sort((a, b) => b.n - a.n);
  // 2026-11-05（七之九）：按快慢层（当下 → 经历 → 模式 → 信念，服务给的顺序）；想起算数的次数：用上 / 自己搜 / 递过去没用上 / 回放
  const byLayerOf = (k) => Object.entries(k && typeof k === 'object' ? k : {}).map(([layer, v]) => ({ layer, n: nd(v?.n, 0), avg: nd(v?.avg), halfLife: v?.halfLife == null ? null : nd(v.halfLife, 0) }));
  const usageOf = (u) => (u && typeof u === 'object' ? { used: nd(u.used, 0), self: nd(u.self, 0), offered: nd(u.offered, 0), replay: nd(u.replay, 0) } : null);

  /** 记忆强度：先问服务；服务没回应 / 还是旧版本，就读上次存下的概况（分布有，最强 / 最弱要服务回应才有）。 */
  async function strengthPart(who, indexDir) {
    const r = await getJson(memoryPort, `/strength?brain=${brainIdOf(who)}&top=5`);
    const b = r?.body;

    if (r && r.status === 200 && b?.ok) {
      return {
        ok: true, from: 'service', total: nd(b.total, 0), avg: nd(b.avg, 4), bins: binsOf(b.bins), byKind: byKindOf(b.byKind), reinforced: nd(b.reinforced, 0), demoted: nd(b.demoted, 0),
        pendingRecalls: nd(b.pendingRecalls, 0), updatedAt: nd(b.updatedAt, 0),
        wiredIntoRecall: typeof b.wiredIntoRecall === 'boolean' ? b.wiredIntoRecall : null, usage: usageOf(b.usage), byLayer: byLayerOf(b.byLayer),
        strongest: (b.strongest || []).slice(0, 5).map((x) => itemBrief(x)), weakest: (b.weakest || []).slice(0, 5).map((x) => itemBrief(x)), mostReinforced: (b.mostReinforced || []).slice(0, 5).map((x) => itemBrief(x))
      };
    }

    const why = r ? (r.status === 404 ? '记忆服务还是旧版本，没有强度接口，重启一下才有' : `记忆服务回了：${text(b?.error || r.status, 80)}`)
      : '记忆服务没有回应（127.0.0.1:3210，它可能还没开，或正在重建索引）';
    const sum = readJsonQuiet(path.join(indexDir, '记忆强度.json'))?.summary;

    if (sum && typeof sum === 'object' && sum.total) {
      return {
        ok: true, from: 'file', note: `${why}。下面是上次存下的概况，最强 / 最弱 / 被加固最多的要服务回应才有。`, total: nd(sum.total, 0), avg: nd(sum.avg, 4), bins: binsOf(sum.bins), byKind: byKindOf(sum.byKind),
        reinforced: nd(sum.reinforced, 0), demoted: nd(sum.demoted, 0), usage: usageOf(sum.usage), byLayer: byLayerOf(sum.byLayer), wiredIntoRecall: null, updatedAt: nd(readJsonQuiet(path.join(indexDir, '记忆强度.json'))?.updatedAt, 0), strongest: [], weakest: [], mostReinforced: []
      };
    }

    return { ok: false, reason: `暂时读不到：${why}` };
  }

  /** 最近一次整理报告：在 .索引/睡眠整理/ 里取最近改过的几份，按报告里的 at 挑最新的。 */
  function reportPart(indexDir) {
    const dir = path.join(indexDir, '睡眠整理');
    let files;

    try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')); } catch { return { ok: false, missing: true, reason: '还没有整理报告（她睡过一觉、记忆服务整理过才有）' }; }

    const recent = files.map((f) => [f, mtimeOf(path.join(dir, f))]).sort((a, b) => b[1] - a[1]).slice(0, 8);
    let best = null;

    for (const [f] of recent) {
      const j = readJsonQuiet(path.join(dir, f));

      if (j && typeof j === 'object' && (best === null || (Number(j.at) || 0) > (Number(best.at) || 0))) best = { ...j, __file: f };
    }

    if (!best) return { ok: false, missing: true, reason: '还没有整理报告（她睡过一觉、记忆服务整理过才有）' };

    const phase = (k) => (Array.isArray(best.phases) ? best.phases.find((p) => p?.phase === k) : null) || {};
    const deep = phase('deep');
    const rem = phase('rem');
    const fade = deep.fade && typeof deep.fade === 'object' ? deep.fade : {};
    const c = best.counts || {};

    return {
      ok: true,
      sleepId: text(best.sleepId || best.__file.replace(/\.json$/, ''), 40),
      at: nd(best.at, 0),
      atText: text(best.atText, 20),
      window: { sinceText: text(best.window?.sinceText, 20), untilText: text(best.window?.untilText, 20) },
      dryRun: best.dryRun !== false,
      counts: { candidates: nd(c.candidates, 0), reinforced: nd(c.reinforced, 0), ...(c.reviewed == null ? {} : { reviewed: nd(c.reviewed, 0) }), mergeGroups: nd(c.mergeGroups, 0), fade: nd(c.fade, 0), demoted: nd(c.demoted, 0), dreamFragments: nd(c.dreamFragments, 0) },
      strength: { before: nd(best.strengthBefore?.avg, 4), after: nd(best.strengthAfter?.avg, 4) },
      reinforced: (deep.reinforced || []).slice(0, 5).map((x) => itemBrief(x, { before: nd(x.before), after: nd(x.after), emotion: text(x.emotion, 10) })),
      reviewed: (deep.reviewed || []).slice(0, 5).map((x) => itemBrief(x, { before: nd(x.before), after: nd(x.after), emotion: text(x.emotion, 10) })),
      merge: (deep.merge || []).slice(0, 3).map((g) => ({
        size: nd(g.size, 0), maxCos: nd(g.maxCos), minCos: nd(g.minCos), note: text(g.note, 80),
        members: (g.members || []).slice(0, 3).map((m) => itemBrief(m, { keep: Boolean(m.keep) }))
      })),
      fade: {
        total: nd(fade.total, 0), threshold: nd(fade.threshold), byKind: Object.entries(fade.byKind || {}).map(([kind, n]) => ({ kind, n: nd(n, 0) })), note: text(fade.note, 80),
        items: (fade.items || []).slice(0, 5).map((x) => itemBrief(x, { ageDays: nd(x.ageDays, 0) })), demoted: (fade.demoted || []).slice(0, 3).map((x) => itemBrief(x))
      },
      rem: { note: text(rem.note, 100), fragments: (rem.fragments || []).slice(0, 4).map((x) => ({ label: text(x.label, 50), emotion: text(x.emotion, 10), today: Boolean(x.today) })) }
    };
  }

  /** 梦给她看过没有：妹妹记在 state/dreams-shown.json（一个 sleepId 数组），姐姐记在 sister-state.json 的 dreamsShown，白珑记在 dream-note.json（{ sleepId, shown }）。 */
  function shownList(who) {
    if (who === 'sanmei') { // 2026-12-16 sanmei/brain-tick.mjs 记的
      const d = readJsonQuiet(path.join(stateDirOf(who), 'dream-note.json'));

      return { known: Boolean(d), list: d?.shown && d.sleepId ? [String(d.sleepId)] : [] };
    }

    const file = path.join(stateDirOf(who), who === 'fish' ? 'dreams-shown.json' : 'sister-state.json');
    const j = readJsonQuiet(file);
    const list = who === 'fish' ? j : j?.dreamsShown;

    return { known: Array.isArray(list), list: Array.isArray(list) ? list.map(String) : [] };
  }

  const dreamOf = (d, shown) => {
    const seen = new Set();
    const elements = [];

    for (const e of Array.isArray(d.elements) ? d.elements : []) {
      const w = text(e?.word, 20);

      if (w && !seen.has(w)) { seen.add(w); elements.push({ word: w, kind: text(e.kind, 6) }); }
    }

    return {
      sleepId: text(d.sleepId, 40),
      at: nd(d.at, 0),
      atText: text(d.atText, 20),
      tone: nd(d.tone, 2),
      toneText: text(d.toneText, 10),
      emotions: (Array.isArray(d.emotions) ? d.emotions : []).slice(0, 5).map((e) => ({ label: text(e?.label || e?.id, 10), n: nd(e?.n, 0) })),
      elements: elements.slice(0, 14),
      fragments: (Array.isArray(d.fragments) ? d.fragments : []).slice(0, 4).map((x) => ({
        label: text(x?.label, 50), kind: text(x?.kind, 10), when: text(x?.when, 20), today: Boolean(x?.today), private: Boolean(x?.private),
        emotion: text(x?.emotionLabel || x?.emotion, 10), brief: text(x?.brief, 90), elements: (Array.isArray(x?.elements) ? x.elements : []).slice(0, 4).map((w) => text(w, 20))
      })),
      shown: shown.list.includes(String(d.sleepId))
    };
  };

  /** 最近几个梦：先问服务，没回应就直接读脑子/.索引/梦/ 里的文件。 */
  async function dreamsPart(who, indexDir, shown) {
    const r = await getJson(memoryPort, `/dreams?brain=${brainIdOf(who)}&n=3`);
    let list = null;
    let from = 'service';

    if (r && r.status === 200 && r.body?.ok && Array.isArray(r.body.dreams)) list = r.body.dreams;
    else {
      from = 'file';
      const dir = path.join(indexDir, '梦');

      try {
        const files = fs.readdirSync(dir).filter((f) => f.endsWith('.json')).map((f) => [f, mtimeOf(path.join(dir, f))]).sort((a, b) => b[1] - a[1]).slice(0, 12);
        list = files.map(([f]) => readJsonQuiet(path.join(dir, f))).filter((x) => x && typeof x === 'object').sort((a, b) => (Number(b.at) || 0) - (Number(a.at) || 0)).slice(0, 3);
      } catch { list = null; }
    }

    if (list === null) return { ok: false, missing: true, reason: '还没有做过梦（她睡过一觉、记忆服务整理过才有）' };

    return { ok: true, from, shownKnown: shown.known, list: list.slice(0, 3).map((d) => dreamOf(d, shown)), note: list.length === 0 ? '还没有做过梦' : '' };
  }

  const sleepCache = new Map(); // who → { at, value, pending }

  async function readSleep(who) {
    const {indexDir} = brains.brainOf(brainIdOf(who));
    const shown = shownList(who);
    const [strength, dreams] = await Promise.all([strengthPart(who, indexDir), dreamsPart(who, indexDir, shown)]);

    return { ok: true, who, source: '记忆服务 + 睡眠整理报告', strength, report: reportPart(indexDir), dreams };
  }

  // ── 睡眠阶段与叫醒阈值（影子，2026-10-31 老大：先跑到校准日约 11-13，她们照旧一叫就醒，这里只给老大看「按睡眠阶段会不会醒」）─────
  // 读 sleep-stages-<who>.json（src/sleep-stages.js 每分钟存的快照）；挂在「睡眠和梦」这一块里（stages 字段），每次现读，不走记忆服务的缓存。
  const SLEEP_STAGES = new Set(['W', 'N1', 'N2', 'N3', 'REM']);
  const SRC_LABEL = {
    owner_private: '老大私聊', owner_group: '老大在群里', sibling: '姐妹（私聊 / 小房子）', friend_private: '别人私聊', group_at: '群里被 @ / 叫名字',
    group_chat: '群里闲聊', poke_owner: '老大拍一拍', poke_other: '别人拍一拍'
  };
  const stageOf = (s) => (SLEEP_STAGES.has(s) ? s : '');
  const totalsOf = (t) => Object.fromEntries(['W', 'N1', 'N2', 'N3', 'REM'].map((k) => [k, nd(t?.[k], 1)]));

  function recentNights(who, keep = 7) {
    try {
      const dir = stateDirOf(who);
      const stem = `sleep-stages-${who}.`;
      const files = fs.readdirSync(dir).filter((f) => f.startsWith(stem) && f.endsWith('.jsonl')).sort().slice(-12); // 带日期的按日期排，当天的 .jsonl 排在 .2026- 之前，下面按 night id 再排一次
      const byId = new Map();

      for (const f of files) {
        for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
          if (!line.includes('"k":"night"')) continue;

          try {
            const x = JSON.parse(line);

            if (x?.k === 'night' && x.night) byId.set(String(x.night), x);
          } catch { /* 坏的一行跳过 */ }
        }
      }

      return [...byId.values()].sort((a, b) => String(a.night).localeCompare(String(b.night))).slice(-keep).reverse().map((x) => ({
        id: text(x.night, 30), onsetBj: text(x.onsetBj, 20), endBj: text(x.endBj, 20), sleptMin: nd(x.sleptMin, 1), cycles: nd(x.cycles, 0), reason: text(x.reason, 30), totals: totalsOf(x.totals)
      }));
    } catch { return []; }
  }

  function stagesPart(who) {
    const name = `sleep-stages-${who}.json`;
    const r = readSnapshot(path.join(stateDirOf(who), name));

    if (r.kind === 'missing') return missing(name);

    if (r.kind === 'bad' || !r.json.now || typeof r.json.now !== 'object') return unavailable('睡眠阶段快照读不出来（文件可能正在写，过一会儿再看）');

    const j = r.json;
    const n = j.now;
    const updatedAt = Date.parse(j.at) || r.mtime;
    const night = j.night && typeof j.night === 'object' && Array.isArray(j.night.segments) ? j.night : null;
    const last = j.lastNight && typeof j.lastNight === 'object' ? j.lastNight : null;
    const nightOut = night ? {
      id: text(night.id, 30), onsetAt: nd(night.onsetAt, 0), onsetBj: text(night.onsetBj, 20), elapsedMin: nd(night.elapsedMin, 1), source: text(night.source, 20),
      pressure0: nd(night.pressure0), melatonin0: nd(night.melatonin0), latency: nd(night.latency, 0),
      segments: night.segments.slice(0, 160).filter((s) => Array.isArray(s) && stageOf(s[0])).map((s) => [s[0], nd(s[1], 1), nd(s[2], 1), nd(s[3], 0)]),
      cycles: (Array.isArray(night.cycles) ? night.cycles : []).slice(0, 24).map((c) => ({ k: nd(c.k, 0), start: nd(c.start, 1), end: nd(c.end, 1), ...totalsOf(c) })),
      totals: totalsOf(night.totals), firstHalf: totalsOf(night.firstHalf), secondHalf: totalsOf(night.secondHalf),
      marks: (Array.isArray(night.marks) ? night.marks : []).slice(-120).map((m) => ({ t: nd(m.t, 1), src: text(m.s, 20), would: m.w === 1, actual: m.a === 1 ? true : (m.a === 0 ? false : null) })),
      counts: { n: nd(night.counts?.n, 0), would: nd(night.counts?.would, 0), actual: nd(night.counts?.actual, 0), known: nd(night.counts?.known, 0), agree: nd(night.counts?.agree, 0) },
      actualWoken: nd(night.actualWakeAt, 0) > 0
    } : null;
    const lastOut = last ? {
      id: text(last.id, 30), onsetBj: text(last.onsetBj, 20), endBj: text(last.endBj, 20), reason: text(last.reason, 30), sleptMin: nd(last.sleptMin, 1), cycles: nd(last.cycles, 0),
      totals: totalsOf(last.totals), firstHalf: totalsOf(last.firstHalf), secondHalf: totalsOf(last.secondHalf), stim: nd(last.stim, 0), would: nd(last.would, 0), actual: nd(last.actual, 0), source: text(last.source, 20)
    } : null;
    // 2026-11-05 最近 7 晚：sleep-stages-<谁>[.日期].jsonl 里每睡完一觉写一行 k:'night'，同一晚取最后一行
    const nights = recentNights(who);
    const rows = (Array.isArray(j.stats?.bySrc) ? j.stats.bySrc : []).filter((s) => s && typeof s === 'object').slice(0, 12).map((s) => ({
      src: text(s.src, 20), label: SRC_LABEL[s.src] || text(s.label, 30), n: nd(s.n, 0), would: nd(s.would, 0), actual: nd(s.actual, 0), known: nd(s.known, 0), agree: nd(s.agree, 0),
      delayed: nd(s.delayed, 0), delayMax: nd(s.delayMax, 1), delayAvg: nd(s.delayAvg, 1), delayNever: nd(s.delayNever, 0)
    }));
    const recent = (Array.isArray(j.recent) ? j.recent : []).slice(-12).reverse().filter((x) => x && typeof x === 'object').map((x) => ({
      at: nd(x.at, 0), src: text(x.src, 20), label: SRC_LABEL[x.src] || text(x.src, 20), stage: stageOf(x.stage), tMin: nd(x.tMin, 1), s: nd(x.s), A: nd(x.A), thr: nd(x.thr), would: Boolean(x.would),
      why: text(x.why, 20), actual: x.actual === true ? true : (x.actual === false ? false : null), delayMin: nd(x.delayMin, 0), flags: (Array.isArray(x.flags) ? x.flags : []).slice(0, 3).map((f) => text(f, 10))
    }));

    return {
      ok: true,
      who,
      source: name,
      updatedAt,
      stale: now() - updatedAt > 10 * MIN,
      enabled: j.enabled !== false,
      now: {
        asleep: Boolean(n.asleep), stage: stageOf(n.stage), label: text(n.label, 30), cycle: nd(n.cycle, 0), tMin: nd(n.tMin, 1), stageMin: nd(n.stageMin, 1), nextChangeMin: nd(n.nextChangeMin, 1),
        nextStage: stageOf(n.nextStage), thr: nd(n.thr), scale: nd(n.scale), melatonin: nd(n.melatonin), pressure: nd(n.pressure), hormonePressure: nd(n.hormonePressure), actualWoken: Boolean(n.actualWoken)
      },
      night: nightOut,
      lastNight: lastOut,
      nights,
      stats: { since: nd(j.stats?.since, 0), nights: nd(j.stats?.nights, 0), rows },
      recent
    };
  }

  const stagesGuard = (who) => {
    try { return maskDeep(stagesPart(who)); } catch (error) { return unavailable('睡眠阶段', error); }
  };

  async function sleep(who) {
    const v = await sleepCore(who);

    return v && v.ok !== false ? { ...v, stages: stagesGuard(who) } : v;
  }

  async function sleepCore(who) {
    if (!validWho(who)) return { ok: false, reason: 'who 要是 fish、sister 或 sanmei' };

    try {
      const hit = sleepCache.get(who);

      if (hit?.pending) return await hit.pending;

      if (hit && sleepCacheMs > 0 && now() - hit.at < sleepCacheMs) return hit.value;

      const pending = readSleep(who).then((v) => maskDeep(v));
      sleepCache.set(who, { at: hit?.at ?? 0, value: hit?.value, pending });

      try {
        const value = await pending;
        sleepCache.set(who, { at: now(), value });

        return value;
      } catch (error) {
        sleepCache.delete(who);
        throw error;
      }
    } catch (error) { return unavailable('睡眠和梦', error); }
  }

  // ── 为什么（2026-10-31 lv2 原因记录；11-26 lv2 接上，hormones.lv2Live）─────────────────
  // 时间：原因记录里是真实时间，这里直接换成北京时间的文字（「下午」「约 17:40 退回」），不给毫秒，免得网页再按时钟偏差校一遍。
  const bjHm = (ms) => (Number.isFinite(+ms) && +ms > 0 ? new Date(+ms + 8 * 3600e3).toISOString().slice(11, 16) : '');

  function readCauses(who) {
    const name = `hormones-lv2-${who}.json`;
    const r = readSnapshot(path.join(stateDirOf(who), name));

    if (r.kind === 'missing') return missing(name);

    const ex = r.kind === 'ok' ? r.json.explain : null;

    if (!ex || typeof ex !== 'object') return unavailable('原因记录读不出来（文件可能正在写，过一会儿再看）');

    const updatedAt = r.mtime;

    return {
      ok: true,
      who,
      source: name,
      updatedAt,
      stale: now() - updatedAt > 10 * MIN,
      note: '11-26 起在用：她心里这几样的水平就是 lv2 算的（加对齐数），想找人、自然醒都按它。每项偏离都由下面的原因加起来，没有说不清的那一截。',
      vars: (Array.isArray(ex.vars) ? ex.vars : []).slice(0, 8).map((x) => ({
        label: text(x.label, 20), level: nd(x.level), base: nd(x.base), offset: nd(x.offset), line: text(x.line, 240),
        causes: (Array.isArray(x.causes) ? x.causes : []).slice(0, 5).map((c) => ({ text: text(c.text, 60), contrib: nd(c.contrib) })),
        amplifiers: (Array.isArray(x.amplifiers) ? x.amplifiers : []).slice(0, 4).map((a) => text(a, 60)),
      })),
      sleep: { debtH: nd(ex.sleep?.debtH, 2), needH: nd(ex.sleep?.needH, 1), phrase: text(ex.sleep?.phrase, 40) },
      recent: (Array.isArray(ex.recent) ? ex.recent : []).slice(0, 12).map((x) => ({
        when: text(x.when, 10), label: text(x.label, 20), text: text(x.text, 80), amp: nd(x.amp), before: nd(x.before), after: nd(x.after),
        factors: (Array.isArray(x.factors) ? x.factors : []).slice(0, 10).map((y) => text(y, 20)), backAt: bjHm(x.backAt),
      })),
    };
  }

  // ── 身体核心（2026-11-05，生理层影子，src/physio/）：读 physio-<who>.json ─────────────
  // 给网页：现在的样子（核心的量、13 种激素和原因、九个系统各自的 view）、最近四小时每分钟、最近一天每十分钟的曲线、最近的事件（只有类型和菜名 / 碰法）。
  const seriesOf = (points, keys) => Object.fromEntries(keys.map((k) => [k, (Array.isArray(points) ? points : []).map((p) => nd(p?.[k], 2))]));
  const PHYSIO_MINUTE = ['glucose', 'insulin', 'ghrelin', 'hr', 'sys', 'dia', 'core', 'hand', 'foot', 'resp', 'air', 'bladder', 'stomach', 'deficit', 'sleepy', 'lv2Sleepy', 'act', 'pain', 'oxytocin', 'adrenaline'];
  const PHYSIO_DAILY = ['cortisol', 'melatonin', 'core', 'glucose', 'hand', 'adrenaline', 'noradrenaline', 'dopamine', 'serotonin', 'oxytocin', 'leptin', 'ghrelin', 'estrogen', 'progesterone', 'thyroid', 'insulin', 'sleepy', 'debt'];

  const withHormoneWhat = (n) => (n && n.hormones && typeof n.hormones === 'object'
    ? { ...n, hormones: Object.fromEntries(Object.entries(n.hormones).map(([k, x]) => [k, { ...x, what: BODY_HORMONES[k]?.what || '', about: HORMONE_ABOUT[k] || null }])) }
    : n);

  function readPhysio(who) {
    const name = `physio-${who}.json`;
    const r = readSnapshot(path.join(stateDirOf(who), name));

    if (r.kind === 'missing') return missing(name);

    if (r.kind === 'bad' || !r.json.now || typeof r.json.now !== 'object') return unavailable('身体核心快照读不出来（文件可能正在写，过一会儿再看）');

    const j = r.json;
    const updatedAt = Date.parse(j.at) || r.mtime;
    const rec = j.recent && typeof j.recent === 'object' ? j.recent : {};
    const day = j.daily && typeof j.daily === 'object' ? j.daily : {};

    return {
      ok: true, who, source: name, updatedAt, stale: now() - updatedAt > 10 * MIN,
      now: withHormoneWhat(j.now), // 2026-11-27 每种激素带上「管什么」（params.js HORMONES 的 what）
      minute: { stepMs: MIN, endAt: nd(rec.endAt, 0) || updatedAt, series: seriesOf(rec.points, PHYSIO_MINUTE) },
      daily: { stepMs: 10 * MIN, endAt: nd(day.endAt, 0) || updatedAt, series: seriesOf(day.points, PHYSIO_DAILY) },
      events: (Array.isArray(j.lastEvents) ? j.lastEvents : []).slice(-12).map((e) => ({ at: nd(e.at, 0), type: text(e.type, 12), what: text(e.what || e.kind || '', 20), giver: Boolean(e.giver) })),
    };
  }

  return Object.freeze({
    vitals: Object.freeze({ title: '身体', read: guard('身体', readVitals) }),
    core: Object.freeze({ title: '身体核心', read: guard('身体核心', readPhysio) }),
    nerves: Object.freeze({ title: '神经', read: guard('神经', readNerves) }),
    bonds: Object.freeze({ title: '关系', read: guard('关系', readBonds) }),
    causes: Object.freeze({ title: '为什么', read: guard('原因记录', readCauses) }),
    sleep: Object.freeze({ title: '睡眠和梦', read: sleep })
  });
}

// ── 人体总览页（public/body.html）要的汇总 ──────────────────────────────────────
// 2026-10-30 老大：把器官摆到她们设定图的剪影上，每个人旁边一张小窗口（心情、压力、心率、脑电波、精力、不适、长期负荷、睡着还是醒着、此刻在干什么）。
// 这里不读任何文件：数据由路由（daughters-console.js 的 summaryOf）用现成的接口函数读好递进来，
// 所以缺哪块都不报错（那一项就是 { ok: false, reason }，页面把对应的器官点灰掉、悬停写「还没有数据」）。
// 器官点的颜色靠 tone（ok 平常 / warm 偏暖 / warn 注意 / hot 偏红 / sleep 睡着 / none 没数据），level 是 0～1 的大小（可能没有）。
const PHASE_LABEL = { well: '没事', onset: '正在起来', sick: '难受着', recovering: '在缓过来' };
const clamp01 = (v) => Math.max(0, Math.min(1, Number(v)));
const lvl = (v) => (v === null || v === undefined || v === '' || typeof v === 'boolean' || !Number.isFinite(+v) ? null : clamp01(v));
const NO_ORGAN = Object.freeze({ ok: false, tone: 'none', level: null, note: '还没有数据' });
const okOf = (x) => Boolean(x && typeof x === 'object' && x.ok !== false);
const why = (x, fallback = '还没有数据') => (x && x.reason ? String(x.reason) : fallback);
const pct = (v) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);

// 2026-11-05 身体核心九个系统 + 舌头 + 听语音也进汇总：规则跟上面的点一样，偏了 warn、过了 hot，平常时睡着就 sleep，读不到才灰。
// 阈值是看着生理常识定的（体温 37.8 算发烧、血氧 92 以下算低、血糖 3.9 以下算低），只管颜色，不影响她。
const n0 = (v) => (Number.isFinite(+v) ? +v : 0);
const pick = (hot, warn, calm) => (hot ? 'hot' : (warn ? 'warn' : calm));
const SYS_TONE = {
  digestion: (e, g) => ({ tone: pick(g > 0 && g < 3.9, n0(e.hunger) > 0.65 || n0(e.upset) > 0.3, 'ok'), level: lvl(e.hunger), note: `饿 ${pct(lvl(e.hunger))}，胃里 ${Math.round(n0(e.stomachMl))} 毫升，血糖 ${g ? g.toFixed(1) : '—'}` }),
  urinary: (e) => ({ tone: pick(n0(e.deficitMl) > 1500, n0(e.urge) > 0.8 || n0(e.thirst) > 0.5, 'ok'), level: lvl(Math.max(n0(e.urge), n0(e.thirst))), note: `渴 ${pct(lvl(e.thirst))}，膀胱 ${Math.round(n0(e.bladderMl))} 毫升（想去 ${pct(lvl(e.urge))}）` }),
  respiration: (e) => ({ tone: pick(e.spo2 != null && n0(e.spo2) < 92, Boolean(e.breathless), 'ok'), level: lvl(1 - n0(e.air)), note: `呼吸 ${n0(e.rate).toFixed(1)} 次/分，血氧 ${n0(e.spo2).toFixed(1)}%${e.breathless ? '，喘' : ''}` }),
  circulation: (e) => ({ tone: pick(n0(e.core) >= 37.8 || (e.core != null && n0(e.core) < 35.5) || n0(e.hr) >= 100, n0(e.shiver) > 0.3 || n0(e.sys) >= 135 || n0(e.core) >= 37.3, 'ok'), level: lvl((n0(e.hr) - 50) / 90), note: `体温 ${n0(e.core).toFixed(1)}°C，血压 ${Math.round(n0(e.sys))}/${Math.round(n0(e.dia))}，手 ${n0(e.hand).toFixed(1)}°C` }),
  skin: (e) => ({ tone: pick(n0(e.coldPain) > 0.3, n0(e.cold) > 0.5 || n0(e.hot) > 0.6, n0(e.warmTouch) > 0.3 ? 'warm' : 'ok'), level: lvl(Math.max(n0(e.cold), n0(e.hot), n0(e.warmTouch))), note: `冷 ${pct(lvl(e.cold))}、热 ${pct(lvl(e.hot))}，今天被碰 ${Math.round(n0(e.touchedToday))} 次` }),
  immune: (e) => ({ tone: pick(e.phase === '病着' || n0(e.fever) >= 0.8, e.phase === '在扛' || e.phase === '肠胃闹着' || n0(e.reserve) < 0.5, 'ok'), level: lvl(Math.max(n0(e.infection), n0(e.inflammation))), pulse: e.phase === '病着', note: `${text(e.phase, 8) || '—'}，底子 ${pct(lvl(e.reserve))}${n0(e.fever) > 0.05 ? `，发烧 +${n0(e.fever).toFixed(1)}°C` : ''}` }),
  reproductive: (e) => ({ tone: pick(n0(e.cramps) > 0.5, n0(e.cramps) > 0.2 || n0(e.pms) > 0.4, 'ok'), level: lvl(Math.max(n0(e.cramps), n0(e.pms))), note: `第 ${Math.round(n0(e.day))} / ${Math.round(n0(e.len))} 天，${text(e.phaseName, 10) || '—'}` }),
  musculo: (e) => ({ tone: pick(n0(e.soreness) > 0.6, n0(e.fatigue) > 0.6 || n0(e.soreness) > 0.3, 'ok'), level: lvl(Math.max(n0(e.fatigue), n0(e.soreness))), note: `累 ${pct(lvl(e.fatigue))}、酸 ${pct(lvl(e.soreness))}，今天上下楼 ${Math.round(n0(e.floorsToday))} 层` }),
  endocrine: (e) => { const c = n0(e.adrenal?.cortisol);

 return { tone: pick(c > 0.75, c > 0.55, 'ok'), level: lvl(c), note: `皮质醇 ${pct(lvl(c))}，松果体的困 ${pct(lvl(e.pineal?.sleepy))}` }; },
};

/** 身体核心的十个点（九个系统 + 「核心」总点）；读不到全灰。 */
function physioOrgans(core) {
  const out = {};
  const nw = okOf(core) && core.now && typeof core.now === 'object' ? core.now : null;
  const sys = nw?.systems && typeof nw.systems === 'object' ? nw.systems : {};
  const asleep = Boolean(nw?.sleep?.asleep);
  const old = core?.stale ? '（快照有点旧）' : '';
  let worst = 'ok';

  for (const [id, fn] of Object.entries(SYS_TONE)) {
    const e = sys[id];

    if (!nw || !e || typeof e !== 'object') { out[id] = nw ? { ...NO_ORGAN, note: '这个系统还没记' } : NO_ORGAN; continue; }

    const o = fn(e, n0(nw.glucose));
    const tone = o.tone === 'ok' && asleep ? 'sleep' : o.tone;

    if (o.tone === 'hot' || (o.tone === 'warn' && worst !== 'hot')) worst = o.tone;
    out[id] = { ok: true, tone, level: o.level === null ? null : Math.round(o.level * 1000) / 1000, pulse: Boolean(o.pulse), note: `${o.note}${old}` };
  }
  out.core = nw
    ? { ok: true, tone: worst === 'ok' && asleep ? 'sleep' : worst, level: null, note: `${asleep ? '睡着' : '醒着'}，体温 ${n0(nw.temp?.core).toFixed(1)}°C，心率 ${Math.round(n0(nw.hr))}，血糖 ${n0(nw.glucose).toFixed(1)}${old}` }
    : NO_ORGAN;

  return out;
}

/** 舌头、耳朵听语音：有记录就亮，最近一次出错的标 warn。 */
function senseOrgans(tongue, voice) {
  const t = okOf(tongue) && Array.isArray(tongue.recent) ? tongue.recent[0] : null;
  const vc = okOf(voice) && Array.isArray(voice.list) ? voice.list[0] : null;
  const miss = t && Array.isArray(t.unknown) ? t.unknown.length : 0;

  return {
    tongue: t
      ? { ok: true, tone: 'ok', level: null, note: `最近一口：${text(t.what, 20) || '—'}${miss ? `（${miss} 样没认出味道）` : ''}` }
      : { ...NO_ORGAN, note: okOf(tongue) ? '还没有尝过东西' : '还没有数据' },
    voice: vc
      ? { ok: true, tone: vc.error ? 'warn' : 'ok', level: lvl(vc.arousal), note: vc.error ? `最近一条没听成：${text(vc.error, 30)}` : `最近一条语音${vc.seconds ? ` ${vc.seconds} 秒` : ''}${vc.color ? `，${text(String(vc.color).replace(/（机器量的，不一定准）$/, ''), 20)}` : ''}` }
      : { ...NO_ORGAN, note: okOf(voice) ? '还没有听过语音' : '还没有数据' },
  };
}

// 2026-11-05 眼睛、声带（src/organs/）：今天看清的比例、认出字几张；今天说了几句、这一小时离上限还剩多少。
// 身体影子（眼睛花、嗓子累 / 哑）只拿来上颜色，不进她的提示。没看清得多、眼睛花、嗓子哑是 warn，过了是 hot，睡着是 sleep。
const MATCH_WORD = { book: '对上梗本', library: '对上图书馆', search: '提醒去查' };
const WHY_WORD = { too_big: '太大', download: '下载失败', extract: '抽帧失败', format: '格式不对', empty: '没画面', other: '别的' };
// 汇总里有、人体页（public/body.html）还没画点的器官：先做后端时列在这里，页面加好了就删掉（test-body-page 的点位表对照会跳过这里列的）。
// 2026-11-05 眼睛、声带、鼻子的点和卡都加上了；2026-11-06 海马体的点和卡也加上了，现在是空的。
export const ORGANS_NOT_ON_PAGE_YET = Object.freeze([]);
const hasNum = (x) => x !== null && x !== undefined && Number.isFinite(+x);

/** 眼睛：今天看了几回、看清多少、没看清多半为什么、认出字几张对上什么、慢的几回、眼睛花不花。 */
function eyesOrganDot(eyes) {
  if (!okOf(eyes) || !eyes.today) return { ...NO_ORGAN, note: eyes?.missing ? '还没有数据（还没看过东西，重启后开始记）' : why(eyes) };

  const t = eyes.today, b = eyes.body || {};
  const blur = n0(b.blur), rate = hasNum(t.clearRate) ? +t.clearRate : null;
  const worstWhy = Object.entries(t.blurred || {}).sort((x, y) => y[1] - x[1]).find(([, n]) => n > 0);
  const got = n0(t.read?.gotText);
  const matched = Object.entries(t.read?.matched || {}).filter(([, n]) => n > 0).map(([k, n]) => `${MATCH_WORD[k] || k} ${n}`);
  const bits = [`今天看了 ${n0(t.looks)} 回${rate === null ? '' : '，看清 ' + pct(rate)}`];

  if (worstWhy) bits.push(`没看清多半是${WHY_WORD[worstWhy[0]] || worstWhy[0]}`);

  if (got > 0) bits.push(`认出字 ${got} 张${matched.length > 0 ? '（' + matched.join('、') + '）' : ''}`);

  if (n0(t.slow) > 0) bits.push(`${n0(t.slow)} 回看得慢`);

  if (b.closed) bits.push('睡着闭着眼');
  else if (blur > 0.2) bits.push(`眼睛有点花（${(b.why || []).slice(0, 2).join('、')}）`);

  const many = n0(t.looks) >= 4;
  const tone = b.closed ? 'sleep' : pick(blur > 0.6 || (many && rate !== null && rate < 0.5), blur > 0.3 || (many && rate !== null && rate < 0.8), 'ok');

  return { ok: true, tone, level: lvl(blur), note: bits.join('；') };
}

/** 声带：今天说了几句几秒、这一小时还能说几句、被挡 / 没落地 / 没发成的、嗓子累不累哑不哑。 */
function larynxOrganDot(larynx) {
  if (!okOf(larynx) || !larynx.today) return { ...NO_ORGAN, note: larynx?.missing ? '还没有数据（还没开过口，重启后开始记）' : why(larynx) };

  const t = larynx.today, b = larynx.body || {}, lim = larynx.limit || {};
  const hoarse = n0(b.hoarse), tired = n0(b.tired);
  const left = hasNum(lim.remainingHour) ? +lim.remainingHour : null;
  const blocked = Object.values(t.blocked || {}).reduce((a, n) => a + n0(n), 0);
  const unverified = t.verified ? n0(t.verified.checked) - n0(t.verified.ok) : 0;
  const bits = [`今天说了 ${n0(t.said)} 句${n0(t.seconds) > 0 ? '、' + Math.round(n0(t.seconds)) + ' 秒' : ''}`];

  if (left !== null) bits.push(`这一小时还能说 ${left} 句${lim.scope === 'session' ? '（按会话算，取最紧的）' : ''}`);

  if (blocked > 0) bits.push(`被挡了 ${blocked} 回`);

  if (unverified > 0) bits.push(`${unverified} 句没查到落地`);

  if (n0(t.failed) > 0) bits.push(`${n0(t.failed)} 句没发成`);

  if (hoarse > 0.2) bits.push(`嗓子有点哑（${(b.why || []).slice(0, 2).join('、')}）`);
  else if (tired > 0.2) bits.push('嗓子有点累');

  const tone = pick(hoarse > 0.6 || left === 0, hoarse > 0.3 || tired > 0.4 || n0(t.failed) > 0, b.asleep ? 'sleep' : 'ok');

  return { ok: true, tone, level: lvl(Math.max(hoarse, tired)), note: bits.join('；') };
}

const SRC_WORD = (src) => {
  const [k, v] = String(src || '').split(':');

  return { weather: '外面', fire: '壁炉', mouth: '嘴里', room: '屋里', food: v ? v : '厨房', person: v === 'sister' ? '姐姐身上' : v === 'fish' ? '妹妹身上' : '身上' }[k] || '';
};
const STRENGTH = (f) => (f >= 4 ? '浓' : f >= 1.5 ? '明显' : '淡');

/** 鼻子：现在闻到的几股味（多浓、从哪来），闻久了淡下去的另说；刚抱过闻到对方的算暖。 */
function noseOrganDot(nose) {
  if (!okOf(nose) || !nose.now) return { ...NO_ORGAN, note: nose?.missing ? '还没有数据（还没闻过东西，重启后开始记）' : why(nose) };

  const sm = Array.isArray(nose.now.smells) ? nose.now.smells : [];
  const felt = sm.filter((x) => n0(x.felt) >= 0.3).slice(0, 3);
  const dull = sm.filter((x) => n0(x.felt) < 0.3 && n0(x.conc) >= 1).slice(0, 2);
  const bits = [felt.length > 0 ? `闻到${felt.map((x) => `${x.odor}（${STRENGTH(n0(x.felt))}，${SRC_WORD(x.from?.[0])}）`).join('、')}` : '这会儿没闻到什么'];

  if (dull.length > 0) bits.push(`闻久了淡了：${dull.map((x) => x.odor).join('、')}`);

  if (nose.stale) bits.push('（有一阵没更新了）');

  const person = felt.some((x) => (x.from || []).some((f) => String(f).startsWith('person:')));
  const tone = nose.now.asleep ? 'sleep' : (person ? 'warm' : 'ok');

  return { ok: true, tone, level: felt.length > 0 ? lvl(n0(felt[0].felt) / 10) : 0, note: bits.join('；') };
}

/**
 * 海马体（2026-11-06，src/organs/hippocampus-organ.js → 记忆服务 /hippocampus/status）：今天记了几件、想起几次、递过去她用上几段、
 * 最近一觉加固 / 该淡化多少、双轨第一条对上多少。记忆服务没回应 = 她这会儿想不起事，是 hot（下面写的是上次存下的样子）。
 */
function hippocampusOrganDot(h) {
  if (!okOf(h)) return { ...NO_ORGAN, note: why(h) };

  // 服务从没回应过、也没有上次存下的样子：算没数据（灰），原因写上；有过样子而服务断了才是 hot
  if (h.from === 'files') return { ...NO_ORGAN, note: `还没有数据（${h.service?.reason || '记忆服务没回应'}）` };

  const up = h.service?.up !== false && h.from === 'service';
  const live = h.live || {};
  const enc = h.encode || {}, rc = h.recall || {}, con = h.consolidate || {}, cmp = h.store?.compare;
  const moments = up ? n0(enc.moments?.today) : n0(live.moments ?? enc.moments?.today);
  const ex = enc.experiences?.today || {};
  const exN = n0(ex.add) + n0(ex.update) + n0(ex.merge);
  const offered = up ? n0(rc.offered?.calls) : n0(live.offered ?? rc.offered?.calls);
  const selfN = up ? n0(rc.self?.calls) : n0(live.self ?? rc.self?.calls);
  const used = rc.used && typeof rc.used === 'object' ? rc.used : null;
  const bits = [];

  if (!up) bits.push(`记忆服务没开，她这会儿想不起事${h.from === 'snapshot' ? '（下面有的是上次存下的样子）' : ''}`);

  bits.push(`今天记了 ${moments + exN} 件（瞬间 ${moments}${exN > 0 ? `、经历 ${exN}` : ''}）`);
  bits.push(`想起 ${offered + selfN} 次${selfN > 0 ? `（自己搜 ${selfN}）` : ''}`);

  if (used && n0(used.judged) > 0) bits.push(`递过去的用上 ${n0(used.used)} / ${n0(used.judged)} 段`);

  const ls = con.lastSleep;

  if (ls) bits.push(`最近一觉加固 ${n0(ls.reinforced)}、该淡化 ${n0(ls.fade)}`);

  // 修过四处差异之后量的优先：老管线量的混进来只会误导（11-06 第二步）
  const cmpNow = cmp?.fixed?.n > 0 ? cmp.fixed : cmp?.recent;

  if (cmpNow?.n > 0 && cmpNow.top1Same !== null && cmpNow.top1Same !== undefined) bits.push(`双轨第一条对上 ${pct(cmpNow.top1Same)}`);

  const busy = clamp01((moments + exN + offered + 2 * selfN) / 40);
  const tone = up ? (h.service?.ready === false ? 'warn' : 'ok') : 'hot';

  return { ok: true, tone, level: busy, pulse: !up, note: bits.join('；') };
}

/**
 * @param {object} i
 * @param {string} i.who
 * @param {number} i.at 本机毫秒
 * @param {object} [i.now] nowOf(who) 的结果
 * @param {object} [i.mood] data.mood(who)
 * @param {object} [i.hormones] data.hormones(who)
 * @param {object} [i.vitals] organs.vitals.read(who)
 * @param {object} [i.nerves] organs.nerves.read(who)
 * @param {object} [i.bonds] organs.bonds.read(who)
 * @param {object} [i.ear] organs.ear.read(who, { limit: 1 })
 * @param {object} [i.core] organs.core.read(who)（身体核心，2026-11-05）
 * @param {object} [i.tongue] organs.tongue.read(who)
 * @param {object} [i.voice] organs.voice.read(who)
 * @param {object} [i.eyes] organs.eyes.read(who)（眼睛器官，2026-11-05）
 * @param {object} [i.larynx] organs.larynx.read(who)（声带器官，2026-11-05）
 * @param {object} [i.nose] organs.nose.read(who)（鼻子器官，2026-11-05）
 * @param {object} [i.hippocampus] organs.hippocampus.read(who)（海马体器官，2026-11-06）
 */
export function buildSummary({ who, at = Date.now(), now, mood, hormones, vitals, nerves, bonds, ear, core, tongue, voice, eyes, larynx, nose, hippocampus } = {}) {
  const v = okOf(vitals) && vitals.heart && vitals.wave && vitals.energy && vitals.sick && vitals.load && vitals.felt ? vitals : null;
  const hm = okOf(hormones) ? hormones : null;
  const md = okOf(mood) ? mood : null;
  const nv = okOf(nerves) ? nerves : null;
  const bd = okOf(bonds) ? bonds : null;
  const nw = okOf(now) ? now : null;

  // 醒着还是睡着：此刻那块说了算；读不到就看身体快照 / 激素日志
  let awake = null;

  if (nw && typeof nw.awake === 'boolean') awake = nw.awake;
  else if (v) awake = !v.asleep;
  else if (hm && typeof hm.asleep === 'boolean') awake = !hm.asleep;

  const cur = nw?.current && typeof nw.current === 'object' ? nw.current : null;
  let doing = '';

  if (awake === false) doing = '睡着';
  else if (cur) doing = text(cur.label || cur.key || '', 60) || '醒着';
  else if (nw) doing = '醒着，没有正在跑的会话';

  const state = {
    ok: awake !== null || Boolean(nw),
    awake,
    label: awake === null ? '—' : (awake ? '醒着' : '睡着'),
    doing,
    busy: Boolean(cur?.busy),
    busyReason: text(cur?.busyReason, 40),
    sleepUntil: awake === false && nw?.sleep ? Number(nw.sleep.until) || 0 : 0,
    live: nw ? nw.live !== false : false,
    reason: nw ? '' : why(now, '暂时读不到：此刻的状态')
  };

  // 心情
  const moodOut = md && nd(md.score, 0) !== null ? { ok: true, score: nd(md.score, 0), word: text(md.word, 12), reason: text(md.reason, 90), base: nd(md.base, 0) } : { ok: false, reason: why(mood) };

  // 压力：激素里的压力；皮质醇取神经里的调质
  const stressLv = hm ? lvl(hm.now?.stress) : null;
  const cortisol = nv ? lvl((Array.isArray(nv.mods) ? nv.mods : []).find((m) => m?.id === 'cortisol')?.value) : null;
  const stress = stressLv === null && cortisol === null
    ? { ok: false, reason: why(hormones, '还没有激素记录') }
    : { ok: true, level: stressLv, cortisol, felt: text(hm?.felt, 100) };

  // 身体层
  const bad = { ok: false, reason: why(vitals) };
  const heart = v && v.heart.bpm != null ? { ok: true, bpm: v.heart.bpm, arousal: lvl(v.heart.arousal), felt: v.felt.heart } : bad;
  const wave = v && v.wave.label ? { ok: true, stage: v.wave.stage, label: v.wave.label, minutes: v.wave.stageMin, asleep: v.asleep, felt: v.felt.wave } : bad;
  const energy = v && v.energy.energy != null ? { ok: true, value: lvl(v.energy.energy), tired: v.energy.tired, felt: v.felt.energy } : bad;
  const sick = v && v.sick.discomfort != null ? { ok: true, value: lvl(v.sick.discomfort), phase: v.sick.phase, causes: (Array.isArray(v.sick.causes) ? v.sick.causes : []).map((c) => c?.label).filter(Boolean).slice(0, 3), felt: v.felt.sick } : bad;
  const load = v && v.load.load != null ? { ok: true, value: lvl(v.load.load), bp: v.load.bp, trend: v.load.trend?.label || '', felt: v.felt.load } : bad;

  // 每个器官点：有没有数据、多大、什么颜色、悬停写什么
  const organs = {};
  const heardTotal = Number(ear?.total) || 0;

  organs.brain = { ok: true, tone: 'ok', level: null, note: '记忆图谱' };
  organs.ear = okOf(ear) && heardTotal > 0
    ? { ok: true, tone: 'ok', level: null, note: `听过 ${heardTotal} 首，最近一首《${text(ear.list?.[0]?.title, 24) || '没留名'}》` }
    : { ...NO_ORGAN, note: okOf(ear) ? '还没有听过歌' : '还没有数据' };
  organs.heart = heart.ok
    ? { ok: true, tone: heart.bpm >= 100 ? 'hot' : (heart.bpm >= 85 ? 'warn' : (v.asleep ? 'sleep' : 'ok')), level: clamp01((heart.bpm - 50) / 90), note: `心率 ${heart.bpm} 次/分${heart.felt ? `，${heart.felt}` : ''}` }
    : NO_ORGAN;
  organs.wave = wave.ok
    ? { ok: true, tone: wave.asleep ? 'sleep' : 'ok', level: null, note: `脑电波：${wave.label}${wave.felt ? `，${wave.felt}` : ''}` }
    : NO_ORGAN;
  organs.adrenal = load.ok
    ? { ok: true, tone: load.value > 0.7 ? 'hot' : (load.value > 0.45 ? 'warn' : 'ok'), level: load.value, note: `长期负荷 ${pct(load.value)}${load.bp ? `，模拟血压 ${load.bp.sys}/${load.bp.dia}` : ''}` }
    : NO_ORGAN;
  organs.forehead = energy.ok
    ? { ok: true, tone: energy.value < 0.15 ? 'hot' : (energy.value < 0.3 ? 'warn' : 'ok'), level: energy.value, note: `精力 ${pct(energy.value)}${energy.tired ? '，累着' : ''}` }
    : NO_ORGAN;
  organs.sick = sick.ok
    ? { ok: true, tone: sick.value > 0.5 ? 'hot' : (sick.value > 0.2 ? 'warn' : 'ok'), level: sick.value, pulse: sick.value > 0.5, note: `不适 ${pct(sick.value)}${sick.phase ? `（${PHASE_LABEL[sick.phase] || sick.phase}）` : ''}` }
    : NO_ORGAN;
  organs.mood = moodOut.ok
    ? { ok: true, tone: moodOut.score >= 65 ? 'warm' : (moodOut.score <= 30 ? 'hot' : (moodOut.score <= 45 ? 'warn' : 'ok')), level: clamp01(moodOut.score / 100), note: `心情 ${moodOut.score}${moodOut.word ? `，${moodOut.word}` : ''}` }
    : NO_ORGAN;
  organs.hormone = stress.ok && stress.level !== null
    ? { ok: true, tone: stress.level > 0.75 ? 'hot' : (stress.level > 0.5 ? 'warn' : 'ok'), level: stress.level, note: `压力 ${pct(stress.level)}${stress.cortisol === null ? '' : `，皮质醇 ${pct(stress.cortisol)}`}` }
    : NO_ORGAN;

  const topNode = Array.isArray(nv?.top) ? nv.top[0] : null;

  organs.nerves = nv
    ? { ok: true, tone: nv.asleep ? 'sleep' : 'ok', level: topNode ? lvl(topNode.a) : null, note: topNode ? `神经通路，现在最活跃的是${topNode.name}` : '神经通路' }
    : NO_ORGAN;

  const closest = Array.isArray(bd?.people) ? bd.people[0] : null;

  organs.bonds = bd && closest
    ? { ok: true, tone: 'warm', level: lvl(closest.closeness), note: `最亲近的是${closest.name}` }
    : { ...NO_ORGAN, note: bd ? '还没有亲近度记录' : '还没有数据' };

  const skill = Array.isArray(bd?.skills) && bd.skills.length ? [...bd.skills].sort((a, b) => (b.level ?? 0) - (a.level ?? 0))[0] : null;

  organs.practice = bd && skill
    ? { ok: true, tone: 'ok', level: lvl(skill.level), note: `熟能生巧：最熟的是${skill.label || skill.skill}` }
    : { ...NO_ORGAN, note: bd ? '还没有技能记录' : '还没有数据' };
  organs.sleep = v
    ? { ok: true, tone: v.asleep ? 'sleep' : 'ok', level: null, note: v.asleep ? `睡着了（${v.wave.label || '睡眠中'}）` : '醒着；睡眠和梦的记录点进去看' }
    : NO_ORGAN;

  Object.assign(organs, physioOrgans(core), senseOrgans(tongue, voice));
  organs.eyes = eyesOrganDot(eyes);
  organs.larynx = larynxOrganDot(larynx);
  organs.nose = noseOrganDot(nose);
  organs.hippocampus = hippocampusOrganDot(hippocampus);

  const updated = [v?.updatedAt, md?.updatedAt, hm?.updatedAt, nv?.updatedAt].filter((x) => Number.isFinite(+x) && +x > 0);

  return maskDeep({
    ok: true,
    who,
    at,
    state,
    mood: moodOut,
    stress,
    heart,
    wave,
    energy,
    sick,
    load,
    organs,
    updatedAt: updated.length > 0 ? Math.max(...updated) : 0,
    stale: Boolean(v?.stale)
  });
}
