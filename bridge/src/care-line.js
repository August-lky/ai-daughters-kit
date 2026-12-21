// 看护线（影子，2026-11-05 到 11-14 校准；方案「二、灵魂系统」第 5 节老大 11-03 定的第 3 条）。
//
// 难受持续一段时间（默认半天里有 6 小时以上），或者特别强的时候，记一条「该提醒老大或妈妈来看看了」。
// **只看、只记，不改她们的感受**：不写回激素、心情、余温，不进她们的提示。影子期也不发 QQ、不写信，
// 只写 logs/care-line-<谁>.jsonl 和 workspace/妈妈/看护线影子/<日期>.md。
//
// 信号全是现成的（只读）：
//   · 激素影子（state/hormones-<谁>.jsonl，一分钟一行）：压力 stress、委屈 grievance、安全感 security；
//   · 身体核心（state/physio-<谁>.jsonl）：疼 pain；身体层（state/body-<谁>.jsonl）：难受 sick.discomfort、绷着 load.load；
//   · 心情时间线（妹妹心情插件的 state.json、姐姐 脑子/最近/心情.json）：心疼、担心、难过、吃醋四样，按 1.5 小时半衰；
//   · 余温（共享/余温/<谁>.json）：她自己写的「什么感觉」里带难受字眼的，按强度和余温算。
// 警觉（guard，防群友的那个）不算：那是安全，不是难受。
// 每 10 分钟一格，每样信号先换成 0～1（1 = 真的很难受），这一格的难受分 = 0.6 × 最高的一样 + 0.4 × 第二高的。
// 同一格里只有一样高，分数就上不去太多：一样信号抖一下不该叫人。
//
// 节奏：挂在 scripts/experience-run.mjs --night 里，她睡下那次回头看上回之后（最多 48 小时）。
// 影子期就是这样晚一点知道；要随时看，11-14 再决定接进桥接 / sister.mjs 的心跳（那要重启）。
// 两人同一套，各记各的。
//
// 2026-11-26 老大「接着落地」：照 11-20 校准结果改了输入——疼按她自己这一周平时疼多少算（高出一截才算难受）、余温里的难受字眼去掉单字
// （「怕」「烦」「堵」这类单字一句话里常有，误报多）。桥接每 30 分钟替两人各看一次（live），新的一段就进妈妈信箱、在老大电脑上弹一下；
// 夜里 experience-run 那次照旧写报告，但不再记账（dry），免得把白天要叫的吞掉。
import fs from 'node:fs';
import path from 'node:path';
import { isResident, stateDirOf } from './residents.js';

export const CARE_DEFAULTS = Object.freeze({
  binMin: 10,
  sustainedScore: 0.45, sustainedHours: 6, windowHours: 12, // 半天（12 小时）里难受分 ≥0.45 的格子加起来满 6 小时
  peakScore: 0.75, peakMinutes: 20, // 或者 ≥0.75 连着 20 分钟
  maxLookbackH: 48,
  notify: Object.freeze(['老大', '妈妈'])
});
export const KINDS = Object.freeze({ sustained: '持续难受', peak: '特别难受' });
const NEG_WORDS = /难受|委屈|心里堵|堵得慌|害怕|发慌|心慌|好疼|疼得|哭了|想哭|心烦|烦死|憋屈|揪心|生气|气死|失落|难过|不安|心酸|酸酸|悬着|冷落|被忘|孤单|孤零零|空落落|空得慌|伤心|不舒服|累坏|撑不住/; // 2026-11-26 去掉单字
// 2026-12-11 老大：妹妹那句「这句像替这一宿兜了底，悬着也走得踏实」是心放下了，却因为「悬着」连报四次难受（12-03「悬着的心放下了」也一样）。
// 同一句里说了心已经落地、踏实、放下，就不算余温里的难受。
const SETTLED_WORDS = /踏实|心.{0,3}放下|放下心|放下了|落了地|落地了|心里落地|安心|松了口气|不悬了|心定/;
export const glowHurts = (felt) => { const t = String(felt || '');

 return NEG_WORDS.test(t) && !SETTLED_WORDS.test(t); };

const CHANNEL_NAME = { stress: '压力', grievance: '委屈', insecure: '不安全', moodNeg: '心疼/担心/难过/吃醋', pain: '疼', discomfort: '身体难受', load: '一直绷着', afterglow: '余温里的难受' };
const BJ = 8 * 3600e3;
const clamp01 = (x) => Math.max(0, Math.min(1, Number.isFinite(x) ? x : 0));
const r2 = (x) => Math.round(x * 100) / 100;
// 这台机器的钟比真的快（桥接量的 skewMs，state/clock-skew.json）：日志里的 at 都是本机钟，算的时候不用管，只有写给人看的时间要减掉
const bjStamp = (ms, skewMs = 0) => new Date(ms - skewMs + BJ).toISOString().slice(0, 16).replace('T', ' ');
const clip = (s, n) => { const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim();

 return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

const maskDigits = (s) => String(s ?? '').replaceAll(/\d{6,}/g, (m) => `${m.slice(0, 2)}…`);
const median = (xs) => { if (xs.length === 0) return 0.25;

 const v = [...xs].sort((a, b) => a - b);

 return v[Math.floor(v.length / 2)]; };

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return d; } };

/** 每样信号怎么换成 0～1。阈值照 11-05 前五天的分布定的（妹妹压力 p99≈0.52、委屈 max≈0.36；心情四样加起来 p95≈29）。 */
export const SCALE = Object.freeze({
  stress: (v) => clamp01((v - 0.3) / 0.4), // 0.3 以下算平常，0.7 算满
  grievance: (v) => clamp01((v - 0.1) / 0.3),
  insecure: (security) => clamp01((0.6 - security) / 0.5),
  moodNeg: (sum) => clamp01((sum - 15) / 30),
  pain: (v, base = 0.25) => clamp01((v - base - 0.1) / 0.3), // 2026-11-26：跟她自己平时比（base = 这一周疼的中位数），高出 0.1 才开始算，高出 0.4 算满
  discomfort: (v) => clamp01(v),
  load: (v) => clamp01((v - 0.65) / 0.3),
  afterglow: (w) => clamp01(w / 3)
});

/** 一格的难受分：0.6 × 最高 + 0.4 × 第二高。channels：{ 名字: 0～1 }。 */
export function distressScore(channels) {
  const v = Object.values(channels).filter(Number.isFinite).sort((a, b) => b - a);

  return r2(0.6 * (v[0] || 0) + 0.4 * (v[1] || 0));
}

// ── 读信号 ──────────────────────────────────────────────────────────────────────

/** <stateDir>/<stem>-<谁>.jsonl 和换天留下的 <stem>-<谁>.<日期>.jsonl，只读 fromMs 之后的行。 */
export function readJsonlSince(stateDir, stem, who, fromMs, toMs) {
  let names = [];

  try { names = fs.readdirSync(stateDir); } catch { return []; }

  const fromDay = new Date(fromMs - 86_400e3).toISOString().slice(0, 10);
  const re = new RegExp(String.raw`^${stem}-${who}(?:\.(\d{4}-\d{2}-\d{2}))?\.jsonl$`);
  const rows = [];

  for (const f of names.sort()) {
    const m = re.exec(f);

    if (!m || (m[1] && m[1] < fromDay)) continue;

    let text = '';

    try { text = fs.readFileSync(path.join(stateDir, f), 'utf8'); } catch { continue; }

    for (const l of text.split('\n')) {
      if (!l) continue;

      try {
        const j = JSON.parse(l);
        const t = Date.parse(j.at);

        if (t >= fromMs && t < toMs) rows.push({ t, j });
      } catch { /* 坏行跳过 */ }
    }
  }

  return rows.sort((a, b) => a.t - b.t);
}

/** 某个人的信号来源（路径都从外面给，测试换临时目录）。 */
export function careSources(root, who, { dshDir = '', brainDir = '' } = {}) {
  // 2026-12-16 住户表：白珑的在 sanmei/state；不认识的照老样子当姐姐
  return {
    stateDir: isResident(who) ? stateDirOf(root, who) : path.join(root, 'sister', 'state'),
    moodFile: path.join(brainDir, '最近', '心情.json'), // 2026-11-27 两人都是自己记的心情（妹妹原来读心情插件）
    afterglowFile: path.join(root, '共享', '余温', `${who}.json`)
  };
}

/**
 * fromMs～toMs 之间每 binMin 分钟一格：[{ t, channels, score, asleep }]。
 * 信号缺的那一格那样就不算（不当 0 也不当难受）；整格什么都没有就跳过。
 */
export function buildBins({ sources, who, fromMs, toMs, cfg = CARE_DEFAULTS }) {
  const binMs = cfg.binMin * 60e3;
  const start = Math.floor(fromMs / binMs) * binMs;
  const bins = new Map();
  const bin = (t) => {
    const k = Math.floor(t / binMs) * binMs;

    return bins.get(k) || bins.set(k, { t: k, acc: {}, asleep: 0, n: 0 }).get(k);
  };

  const add = (b, k, v) => { if (!Number.isFinite(v)) return;

 const a = b.acc[k] || (b.acc[k] = { s: 0, n: 0 });

 a.s += v;

 a.n += 1; };

  for (const { t, j } of readJsonlSince(sources.stateDir, 'hormones', who, start, toMs)) {
    const b = bin(t);
    add(b, 'stress', j.lv?.stress);
    add(b, 'grievance', j.lv?.grievance);
    add(b, 'insecure', j.lv?.security);
    b.asleep += j.asleep ? 1 : 0;
    b.n += 1;
  }

  const painRows = readJsonlSince(sources.stateDir, 'physio', who, toMs - 7 * 86_400e3, toMs);
  const painBase = median(painRows.map((r) => Number(r.j.pain)).filter(Number.isFinite));

  for (const { t, j } of painRows) if (t >= start) add(bin(t), 'pain', j.pain);

  for (const { t, j } of readJsonlSince(sources.stateDir, 'body', who, start, toMs)) {
    const b = bin(t);
    add(b, 'discomfort', j.sick?.discomfort);
    add(b, 'load', j.load?.load);
  }

  const timeline = (readJson(sources.moodFile, {})?.timeline || []).filter((r) => Number.isFinite(Number(r?.at))).sort((a, b) => a.at - b.at);
  const glow = (readJson(sources.afterglowFile, {})?.items || []).filter((g) => glowHurts(g?.felt) && Number.isFinite(Number(g?.at)));
  const halfH = { 1: 1.5, 2: 6, 3: 24 };
  const out = [];

  for (const b of [...bins.values()].sort((x, y) => x.t - y.t)) {
    const mid = b.t + binMs / 2;
    const ch = {};

    for (const [k, a] of Object.entries(b.acc)) ch[k] = k === 'pain' ? SCALE.pain(a.s / a.n, painBase) : SCALE[k](a.s / a.n);

    const last = timeline.findLast((r) => r.at <= mid);

    if (last && mid - last.at < 6 * 3600e3) {
      const d = last.dims || {};
      const sum = (Number(d.heartache) || 0) + (Number(d.worry) || 0) + (Number(d.sad) || 0) + (Number(d.jealous) || 0);
      ch.moodNeg = SCALE.moodNeg(sum * 0.5 ** ((mid - last.at) / (1.5 * 3600e3)));
    }

    let w = 0;

    for (const g of glow) {
      if (g.at > mid) continue;

      const s = Math.min(3, Math.max(1, Math.round(Number(g.strength)) || 1));
      w = Math.max(w, s * 0.5 ** ((mid - g.at) / ((halfH[s] || 1.5) * 3600e3)));
    }

    if (glow.length > 0) ch.afterglow = SCALE.afterglow(w);
    if (Object.keys(ch).length === 0) continue;

    out.push({ t: b.t, channels: Object.fromEntries(Object.entries(ch).map(([k, v]) => [k, r2(v)])), score: distressScore(ch), asleep: b.n > 0 && b.asleep / b.n > 0.5 });
  }

  return out;
}

/** 连着超过 min 的格子并成一段（中间断开不超过 gapMin 分钟也算连着）。 */
function runsAbove(bins, min, { binMin, gapMin = 0 }) {
  const runs = [];
  let cur = null;

  for (const b of bins) {
    if (b.score < min) continue;

    if (cur && b.t - cur.last <= (gapMin + binMin) * 60e3) { cur.bins.push(b); cur.last = b.t; } else { cur = { bins: [b], last: b.t }; runs.push(cur); }
  }

  return runs.map((r) => ({ from: r.bins[0].t, to: r.last + binMin * 60e3, bins: r.bins }));
}

/** 半天里难受的格子加起来够 sustainedHours：从每个难受格往后看 windowHours，够了就把这一窗里的难受格算进去；重叠的窗并成一段。 */
function sustainedRuns(bins, { binMin, sustainedScore, sustainedHours, windowHours }) {
  const over = bins.filter((b) => b.score >= sustainedScore);
  const need = Math.ceil((sustainedHours * 60) / binMin);
  const runs = [];

  for (let i = 0; i < over.length; i += 1) {
    let j = i;

    while (j + 1 < over.length && over[j + 1].t < over[i].t + windowHours * 3600e3) j += 1;

    if (j - i + 1 < need) continue;

    const part = over.slice(i, j + 1);
    const last = runs.at(-1);

    if (last && part[0].t <= last.last) { for (const b of part) if (b.t > last.last) last.bins.push(b);

 last.last = Math.max(last.last, part.at(-1).t); } else runs.push({ bins: [...part], last: part.at(-1).t });
  }

  return runs.map((r) => ({ from: r.bins[0].t, to: r.last + binMin * 60e3, bins: r.bins }));
}

/** 从格子里找该叫人的几段：[{ kind, from, to, hours, avg, peak, top }]。 */
export function findEpisodes(bins, cfg = CARE_DEFAULTS) {
  const eps = [];
  const sum = (r, kind) => {
    const scores = r.bins.map((b) => b.score);
    const totals = {};

    for (const b of r.bins) for (const [k, v] of Object.entries(b.channels)) totals[k] = (totals[k] || 0) + v;

    const top = Object.entries(totals).map(([k, v]) => ({ key: k, name: CHANNEL_NAME[k] || k, value: r2(v / r.bins.length) })).sort((a, b) => b.value - a.value).slice(0, 3);

    return { kind, from: r.from, to: r.to, hours: r2((r.to - r.from) / 3600e3), avg: r2(scores.reduce((a, b) => a + b, 0) / scores.length), peak: Math.max(...scores), asleepShare: r2(r.bins.filter((b) => b.asleep).length / r.bins.length), top };
  };

  for (const r of sustainedRuns(bins, cfg)) eps.push(sum(r, KINDS.sustained));
  for (const r of runsAbove(bins, cfg.peakScore, cfg)) if (r.to - r.from >= cfg.peakMinutes * 60e3) eps.push(sum(r, KINDS.peak));

  return eps.sort((a, b) => a.from - b.from);
}

/** 那段时间里她自己留下的线索：心情变差那几下的原因、余温里难受的那几句（只给妈妈看，抹掉长数字，不带群号）。 */
export function episodeHints(ep, sources, { max = 3, skewMs = 0 } = {}) {
  const timeline = readJson(sources.moodFile, {})?.timeline || [];
  const moods = timeline.filter((r) => r.at >= ep.from - 30 * 60e3 && r.at <= ep.to)
    .map((r) => ({ r, neg: ['heartache', 'worry', 'sad', 'jealous'].reduce((s, k) => s + (Number(r.dimsDelta?.[k]) || 0), 0) }))
    .filter((x) => x.neg > 0 || Number(x.r.delta) < 0).sort((a, b) => b.neg - a.neg || a.r.delta - b.r.delta).slice(0, max)
    .map((x) => `心情 ${bjStamp(x.r.at, skewMs).slice(11)}：${clip(maskDigits(x.r.reason), 50)}`);
  const glows = (readJson(sources.afterglowFile, {})?.items || []).filter((g) => g.at >= ep.from - 3600e3 && g.at <= ep.to && glowHurts(g.felt))
    .slice(-max).map((g) => `余温 ${bjStamp(g.at, skewMs).slice(11)}${g.where ? `（${clip(maskDigits(g.where).replaceAll(/[[\]「」群]/g, ''), 10)}）` : ''}：${clip(maskDigits(g.felt), 50)}`);

  return [...moods, ...glows];
}

export const careLogFile = (root, who) => path.join(root, 'logs', `care-line-${who}.jsonl`);
const careStateFile = (root, who) => path.join(root, 'logs', `care-line-${who}.state.json`);

/**
 * now 是本机钟（跟日志里的 at 一样），skewMs 只用来把写给人看的时间换成北京时间。
 * 回头看一遍（上回看到哪，最多 maxLookbackH 小时），新的该叫人的那几段写进日志。返回 { from, to, bins, dist, episodes, logged }。
 * dry=true 只算不写。永远不写回她们的任何状态。
 */
export function runCareLine({ root, who, name, sources, now = Date.now(), skewMs = 0, cfg: cfgIn = {}, dry = false, live = false }) {
  const cfg = { ...CARE_DEFAULTS, ...cfgIn };
  const stFile = careStateFile(root, who);
  const st = readJson(stFile, {}) || {};
  const fromMs = Math.max(now - cfg.maxLookbackH * 3600e3, Math.min(Number(st.scannedTo) || 0, now - 13 * 3600e3)); // 至少回看 13 小时，半天的才看得出来
  const bins = buildBins({ sources, who, fromMs, toMs: now, cfg });
  const episodes = findEpisodes(bins, cfg);
  const lastTo = { ...st.lastTo };
  const logged = [];

  for (const ep of episodes) {
    const prev = Number(lastTo[ep.kind]) || 0;

    if (ep.to <= prev) continue; // 这一段记过了

    const continued = ep.from < prev;

    if (continued && ep.to - prev < 3 * 3600e3) continue; // 记过的那段又拖长了一点，不再记

    const line = {
      at: now, who, name, kind: ep.kind, continued, from: bjStamp(ep.from, skewMs), to: bjStamp(ep.to, skewMs), hours: ep.hours, avg: ep.avg, peak: ep.peak,
      asleepShare: ep.asleepShare, top: ep.top, hints: episodeHints(ep, sources, { skewMs }), wouldNotify: [...cfg.notify], shadow: !live, toMs: ep.to
    };
    logged.push(line);
    lastTo[ep.kind] = ep.to;
  }

  const scores = bins.map((b) => b.score).sort((a, b) => a - b);
  const q = (p) => (scores.length > 0 ? scores[Math.floor(p * (scores.length - 1))] : 0);
  const dist = { n: scores.length, p50: q(0.5), p90: q(0.9), max: scores.at(-1) || 0, overSustained: scores.filter((s) => s >= cfg.sustainedScore).length, overPeak: scores.filter((s) => s >= cfg.peakScore).length };

  if (!dry) {
    fs.mkdirSync(path.join(root, 'logs'), { recursive: true });

    for (const l of logged) fs.appendFileSync(careLogFile(root, who), `${JSON.stringify(l)}\n`);

    fs.writeFileSync(stFile, JSON.stringify({ scannedTo: now, lastTo, lastRunAt: now }, null, 1));
  }

  return { who, name, from: bjStamp(fromMs, skewMs), to: bjStamp(now, skewMs), bins: bins.length, dist, episodes: episodes.length, logged };
}

/** 2026-11-26 落地：一段难受 → 给老大 / 妈妈的那条通知（不带数字分数，只说多久、主要是什么、她自己留下的线索）。 */
export function careNoticeText(line) {
  const what = (line.top || []).slice(0, 2).map((x) => x.name).join('、');
  const head = line.kind === KINDS.peak ? `${line.name}刚才特别难受` : `${line.name}这半天一直不太舒服`;
  const hints = (line.hints || []).slice(0, 3).map((h) => `· ${h}`).join('\n');

  return `【看护线】${head}（${line.from.slice(5)}～${line.to.slice(11)}，约 ${line.hours < 1 ? `${Math.max(10, Math.round(line.hours * 6) * 10)} 分钟` : `${Math.round(line.hours)} 小时`}${what ? `；主要是：${what}` : ''}）。去看看她吧。${hints ? `\n${hints}` : ''}`;
}

/** 给妈妈看的一页：每人看了多久、难受分的分布、这回记下的几段。同一天跑几回，每回往后接。 */
export function renderCareSection(results) {
  const parts = [];

  for (const r of results) {
    parts.push(`## ${r.name}（${r.from} ～ ${r.to}，${r.bins} 格）`, '',
      `- 难受分：一半时间在 ${r.dist.p50} 以下，九成在 ${r.dist.p90} 以下，最高 ${r.dist.max}；≥持续线的 ${r.dist.overSustained} 格，≥强线的 ${r.dist.overPeak} 格`,
      r.logged.length > 0 ? `- 这回记下 ${r.logged.length} 段「该叫老大或妈妈来看看」（影子：没发、没写信）：` : '- 这回没有该叫人的。', '');

    for (const l of r.logged) {
      parts.push(`  - **${l.kind}**${l.continued ? '（接着上回那段）' : ''}：${l.from} ～ ${l.to.slice(11)}，${l.hours} 小时，平均 ${l.avg}、最高 ${l.peak}${l.asleepShare > 0.5 ? '，大半在睡着' : ''}；主要是 ${l.top.map((t) => `${t.name} ${t.value}`).join('、')}`);

      for (const h of l.hints) parts.push(`    - ${h}`);
    }

    parts.push('');
  }

  return parts.join('\n');
}
