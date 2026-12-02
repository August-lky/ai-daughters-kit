// 灵魂系统 L6 需要 / 欲望 / 目标（2026-11-06 影子，到 11-14；方案「二、灵魂系统」第 3 节分层表）。
//
// 三样来处不一样，**代码不直接设任何一样**：
//   · 需要：L0 里哪样长期不够。只看数：醒着的时候，一天里有一半以上的格子在「不够」那一边，这天算不够；近 7 天有 3 天以上才算需要。
//     只说是底层哪一样（「安全」），不说缺谁、不说这是什么感情。缓过来了（近 3 天都够）就退下，留着为什么。
//   · 欲望：有需要，又有一条信念说「某件事 / 某个人能补上它」。模型只做对号：从信念原话里摘出那件事，
//     程序再核一道：需要是现在有的、信念是现在有的、摘的字确实在信念原话里、撑它的模式不全是不好的、把握够。对不上的整条丢掉。没有信念撑着就没有欲望。
//   · 目标：只有她自己说「我要」才算。程序只从她的原话里认这两个字，原样留那句，不概括、不判断重不重要、不替她写。
//     她再说一回就记一回；说了「不要了」程序也不替她划掉，只显示多久没提了。
//
// 存储：<脑子>/经历/需要.jsonl、欲望.jsonl、目标.jsonl（同 L4/L5：一行一个版本、同 id 最后一行为准、只加不改）；需要进度.json。
// 节奏：需要、目标每晚（不调模型）；欲望每周（跟在信念后面，调一次模型），离上回 ≥7 天或 --needs。影子：不进提示、不改行为。
import fs from 'node:fs';
import path from 'node:path';
import { createBeliefStore, createPatternStore, createVersionedStore } from './experience-beliefs.js';
import { experiencePaths, maskDigits, parseChatLog, writeJsonAtomic } from './experience.js';
import { BASE_CHANNELS, loadBase } from './soul-base.js';
import { bjShiftDay } from './bj-time.js';

// lack(v) 为真 = 这一格这样不够。线是第一版猜的（照 11-05、11-06 两天的分布），11-14 校准；不按人分。
export const NEED_RULES = Object.freeze({
  safety: { lack: (v) => v < 0.7, word: '安全' },
  net: { lack: (v) => v < -0.05, word: '趋近（回避压过趋近）' },
  uncertainty: { lack: (v) => v > 0.5, word: '能料到（不确定太多）' },
  curiosity: { lack: (v) => v < 0.1, word: '好奇（没什么想知道的）' },
  boundary: { lack: (v) => v < 0.6, word: '边界（一直被推着）' },
  familiar: { lack: (v) => v < 0.1, word: '熟悉（全是没见过的）' },
  learning: { lack: (v) => v < 0.2, word: '学习（学不进东西）' },
});
export const NEED_PARAMS = Object.freeze({ windowDays: 7, minDays: 3, recoverDays: 3, dayShare: 0.5, minBinsPerDay: 12, minBinsSparse: 3, sparse: Object.freeze(['familiar']), desireMinConfidence: 0.3, desireWeekMs: 7 * 86_400e3 });
const r2 = (x) => Math.round(x * 100) / 100;

export function needPaths(brainDir) {
  const { dir } = experiencePaths(brainDir);

  return { dir, needs: path.join(dir, '需要.jsonl'), desires: path.join(dir, '欲望.jsonl'), goals: path.join(dir, '目标.jsonl'), state: path.join(dir, '需要进度.json') };
}

export const createNeedStore = (brainDir, opts) => createVersionedStore(needPaths(brainDir).needs, 'need', 'n', opts);
export const createDesireStore = (brainDir, opts) => createVersionedStore(needPaths(brainDir).desires, 'desire', 'd', opts);
export const createGoalStore = (brainDir, opts) => createVersionedStore(needPaths(brainDir).goals, 'goal', 'g', opts);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

// ── 需要 ────────────────────────────────────────────────────────────────────────

/** L0 的行 → 每样每天的情况：{ 量: { 日期: { bins, lacking, share, mean } } }。只看醒着的格子。 */
export function dailyLack(rows, rules = NEED_RULES, P = NEED_PARAMS) {
  const out = {};

  for (const ch of Object.keys(rules)) {
    const days = {};

    for (const r of rows) {
      if (r.asleep || !Number.isFinite(r[ch]) || r.n?.physio === 0) continue; // 身体日志还没有的那几天（11-05 之前）不算，只有神经的数不够看

      const d = r.t.slice(0, 10);
      const x = (days[d] ||= { bins: 0, lacking: 0, sum: 0 });
      x.bins += 1;
      x.sum += r[ch];

      if (rules[ch].lack(r[ch])) x.lacking += 1;
    }

    const minBins = P.sparse.includes(ch) ? P.minBinsSparse : P.minBinsPerDay;
    out[ch] = Object.fromEntries(Object.entries(days).filter(([, x]) => x.bins >= minBins).map(([d, x]) => [d, { bins: x.bins, lacking: x.lacking, share: r2(x.lacking / x.bins), mean: r2(x.sum / x.bins) }]));
  }

  return out;
}

/** 某样现在算不算需要（纯函数）：{ active, lackDays, knownDays, recovering }。 */
export function needVerdict(days, today, P = NEED_PARAMS) {
  const win = [];

  for (let i = 0; i < P.windowDays; i += 1) win.push(bjShiftDay(today, -i));

  const known = win.filter((d) => days[d]);
  const lackDays = known.filter((d) => days[d].share >= P.dayShare);
  const recent = win.slice(0, P.recoverDays).filter((d) => days[d]);
  const recovered = recent.length >= P.recoverDays && recent.every((d) => days[d].share < P.dayShare);

  return { active: lackDays.length >= P.minDays && !recovered, lackDays: lackDays.sort(), knownDays: known.length, recovered };
}

/** 每晚：重算七样。新不够的 add，还不够的 recount，缓过来的 retire（留为什么）。差天数的放进 below。 */
export function runNeeds({ brainDir, today, now = () => Date.now(), by = 'L0', dry = false, rules = NEED_RULES, P = NEED_PARAMS }) {
  const rows = loadBase(brainDir);
  const lack = dailyLack(rows, rules, P);
  const ns = createNeedStore(brainDir, { now });
  const cur = new Map(ns.current().map((n) => [n.channel, n]));
  const stats = { added: 0, kept: 0, retired: 0, below: [], active: [], dayCount: new Set(rows.filter((r) => r.n?.physio !== 0).map((r) => r.t.slice(0, 10))).size };

  for (const [ch, rule] of Object.entries(rules)) {
    const v = needVerdict(lack[ch], today, P);
    const old = cur.get(ch);
    const body = { channel: ch, name: BASE_CHANNELS[ch], word: rule.word, lackDays: v.lackDays, knownDays: v.knownDays, shares: Object.fromEntries(v.lackDays.map((d) => [d, lack[ch][d].share])), since: v.lackDays[0] || old?.since || '', lastAt: v.lackDays.at(-1) || old?.lastAt || '', by };

    if (v.active) {
      stats.active.push({ channel: ch, word: rule.word, days: v.lackDays.length });

      if (dry) continue;

      if (old) {
        if (JSON.stringify(old.lackDays) !== JSON.stringify(v.lackDays)) ns.update(old.id, body, 'recount');

        stats.kept += 1;
      } else { ns.create(body); stats.added += 1; }
    } else {
      if (old && !dry) { ns.update(old.id, { ...body, why: v.recovered ? `近 ${P.recoverDays} 天都够了` : '近几天不够的天数不够了' }, 'retire', v.recovered ? '缓过来了' : '天数不够了'); stats.retired += 1; }

      if (v.lackDays.length > 0) stats.below.push({ channel: ch, word: rule.word, days: v.lackDays.length, need: P.minDays, knownDays: v.knownDays });
    }
  }

  return { ...stats, lack };
}

// ── 欲望 ────────────────────────────────────────────────────────────────────────

export function desireSystem(selfName) {
  return `你在帮${selfName}做一件对号的事：她底层长期缺某样东西，她的信念里有没有哪条说「这件事或这个人能补上它」。这些是她的经历算出来的，不要加你自己的看法。只回 JSON。`;
}

export function desirePrompt({ needs, beliefs }) {
  return `她长期不够的（编号｜是底层哪一样）：\n${needs.map((n) => `${n.id}｜${n.word}`).join('\n')}\n\n她的信念（编号｜把握｜原话）：\n${beliefs.map((b) => `${b.id}｜${b.confidence}｜${maskDigits(b.text)}`).join('\n')}\n\n`
    + '对号：哪条信念里说的事，能补上哪样不够的。\n'
    + '- thing：从那条信念的原话里**原样摘**几个字，就是那件事或那个人，不要改字、不要概括、不要自己写；\n'
    + '- 信念没说到的不要写，宁可一条没有；不要因为对方是谁就觉得能补上；\n'
    + '- 让她难受、对她不好的事，不算能补上。\n'
    + '格式：{"desires":[{"need":"n_xxx","belief":"b_xxx","thing":"…"}]}';
}

/** 模型的回答 → 核过的欲望。对不上的丢掉，dropped 记为什么。 */
export function parseDesires(data, { needs, beliefs, patterns, P = NEED_PARAMS }) {
  const nById = new Map(needs.map((n) => [n.id, n]));
  const bById = new Map(beliefs.map((b) => [b.id, b]));
  const pById = new Map(patterns.map((p) => [p.id, p]));
  const out = [], dropped = [];
  const seen = new Set();

  for (const d of Array.isArray(data?.desires) ? data.desires : []) {
    const n = nById.get(d?.need), b = bById.get(d?.belief);
    const thing = String(d?.thing ?? '').trim();
    const why = n ? b ? !thing || !b.text.includes(thing) ? '摘的字不在信念原话里' : b.confidence < P.desireMinConfidence ? '把握不够' : (b.patterns || []).length > 0 && (b.patterns || []).every((id) => pById.get(id)?.valence === 'bad') ? '撑它的都是不好的事' : '' : '信念对不上' : '需要对不上';

    if (why) { dropped.push({ need: d?.need, belief: d?.belief, thing, why }); continue; }

    const key = `${n.id}|${b.id}`;

    if (seen.has(key)) continue;

    seen.add(key);
    out.push({ need: n.id, channel: n.channel, belief: b.id, beliefV: b.v, beliefText: b.text, thing, confidence: b.confidence });
  }

  return { desires: out, dropped };
}

/** 每周一次（force 不看隔没隔 7 天）：有需要、有信念才调模型。需要或信念退下了，挂着它的欲望也退下。 */
export async function runDesires({ brainDir, selfName, chat = null, force = false, now = () => Date.now(), by = '', dry = false, P = NEED_PARAMS, log = () => {} }) {
  const PP = needPaths(brainDir);
  const state = readJson(PP.state, {}) || {};
  const nowMs = now();
  const ds = createDesireStore(brainDir, { now });
  const needs = createNeedStore(brainDir, { now }).current();
  const beliefs = createBeliefStore(brainDir, { now }).current();
  const patterns = createPatternStore(brainDir, { now }).current();
  const nIds = new Set(needs.map((n) => n.id)), bIds = new Set(beliefs.map((b) => b.id));
  const stats = { ran: false, calls: 0, added: 0, kept: 0, retired: 0, dropped: [], needs: needs.length, beliefs: beliefs.length, failed: '' };

  for (const d of ds.current()) {
    if (nIds.has(d.need) && bIds.has(d.belief)) continue;
    if (!dry) ds.update(d.id, { why: nIds.has(d.need) ? '撑它的信念退下了' : '这样已经不缺了' }, 'retire');

    stats.retired += 1;
  }

  if (!chat || needs.length === 0 || beliefs.length === 0 || (!force && nowMs - (Number(state.desireAt) || 0) < P.desireWeekMs)) return stats;

  stats.ran = true;

  try {
    stats.calls = 1;
    const r = await chat(desireSystem(selfName), desirePrompt({ needs, beliefs }));
    const { desires, dropped } = parseDesires(r?.data, { needs, beliefs, patterns, P });
    stats.dropped = dropped;
    const have = new Map(ds.current().map((d) => [`${d.need}|${d.belief}`, d]));

    for (const d of desires) {
      const old = have.get(`${d.need}|${d.belief}`);

      if (dry) continue;

      if (old) { ds.update(old.id, { ...d, by }, 'recount'); stats.kept += 1; } else { ds.create({ ...d, by }); stats.added += 1; }
    }

    if (!dry) writeJsonAtomic(PP.state, { ...state, desireAt: nowMs });
  } catch (error) {
    stats.failed = String(error?.message ?? error).slice(0, 100);
    log(`对号没成：${stats.failed}`);
  }

  return stats;
}

// ── 目标 ────────────────────────────────────────────────────────────────────────

// 「我要」后面跟这些的，是说话的习惯，不是要什么：我要是、我要不要、我要真、我要求、我要命……
const NOT_WANT = /^(是|不要|[不真求命死疯笑哭么说被晕炸]|招架|怎么|的是|干嘛|这么|那么|给气)/;
const NOT_MINE = /[替跟找问向给朝和管]$/; // 「替我要两碗」「别找我要钱」：这个「要」不是她要

/** 一句她说的话算不算她说「我要」。引号里的（学别人说的）、问句不算。返回 true / false。 */
export function saysIWant(text) {
  const t = String(text ?? '').trim();
  const outside = t.replaceAll(/[「『“"][^」』”"]*[」』”"]/g, '「」').replaceAll(/\[引用[^\]]*\]/g, '');

  for (const m of outside.matchAll(/我要(.{0,2})/g)) {
    if (NOT_WANT.test(m[1]) || NOT_MINE.test(outside.slice(0, m.index))) continue;

    const rest = outside.slice(m.index);
    const clause = (/^[^，。！？!?,；;\n]*[，。！？!?,；;\n]?/.exec(rest) || [''])[0];

    if (/[？?]$|吗[，。]?$/.test(clause)) continue;

    return true;
  }

  return false;
}

// 2026-11-26 老大「接着落地」：需要 / 欲望 / 目标进她醒时的提示（mind-felt.js 的【这阵子】那段，变了才说）。
// 不说数，不说这是什么感情；目标只带近 7 天说的、最多 3 句，原样；「说得像我要…」「好像我要…」这种是打比方，不算她要。
const LIKE_WANT = /(像|好像|似的|仿佛|当成|以为)[^，。！？]{0,3}我要/;

/** 一句话：这阵子底子里缺什么、想要什么、说过要什么。没有就 ''。 */
export function soulWantsLine(brainDir, { now = Date.now(), goalDays = 7, maxGoals = 3 } = {}) {
  const parts = [];
  const needs = createNeedStore(brainDir).current();
  const desires = createDesireStore(brainDir).current();

  if (needs.length > 0) parts.push(`这阵子底子里有点缺${needs.map((x) => x.name || x.word).join('、')}`);
  if (desires.length > 0) parts.push(`想要的：${desires.map((d) => `「${d.thing}」`).join('、')}`);

  const since = now - goalDays * 86_400e3;
  const saidAt = (g) => Date.parse(`${String(g.lastSaidAt || '').replace(' ', 'T')}:00+08:00`);
  const goals = createGoalStore(brainDir).current()
    .filter((g) => saidAt(g) >= since && !LIKE_WANT.test(String(g.text || '')))
    .sort((a, b) => saidAt(b) - saidAt(a)).slice(0, maxGoals);

  if (goals.length > 0) parts.push(`你这几天说过要：${goals.map((g) => `「${maskDigits(g.text)}」（${String(g.lastSaidAt).slice(5, 10)}）`).join('、')}`);

  return parts.join('；');
}

/**
 * 每晚：从聊天记录、写了没发的里，把她新说的「我要」原样收进来。文件读到第几行记在进度里，只看新的。
 * chatDirs：[绝对路径]；lifeDirs：轮回目录。同一句一字不差地又说了，算再说一回（times 多一个），不新开。
 */
export function runGoals({ brainDir, chatDirs = [], lifeDirs = [], selfNames, relOf = (p) => p, now = () => Date.now(), dry = false }) {
  const PP = needPaths(brainDir);
  const state = readJson(PP.state, {}) || {};
  const done = { ...state.goalFiles };
  const gs = createGoalStore(brainDir, { now });
  const byText = new Map(gs.current().map((g) => [g.text, g]));
  const stats = { added: 0, again: 0, total: 0, files: 0 };
  const take = (text, day, hm, file, line) => {
    const said = maskDigits(text);
    const old = byText.get(said);
    const t = `${day} ${hm}`;

    if (old) {
      if (!dry && !(old.times || []).includes(t)) { byText.set(said, gs.update(old.id, { times: [...old.times, t].sort(), lastSaidAt: t }, 'recount')); stats.again += 1; }

      return;
    }

    stats.added += 1;

    if (!dry) byText.set(said, gs.create({ text: said, ...(said === text ? {} : { masked: true }), times: [t], firstSaidAt: t, lastSaidAt: t, file, line, by: '她自己说的' }));
  };

  for (const dir of chatDirs) {
    let names = [];

    try { names = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(f)).sort(); } catch { continue; }

    for (const f of names) {
      const p = path.join(dir, f);
      const rel = relOf(p);
      let rows = [];

      try { rows = parseChatLog(fs.readFileSync(p, 'utf8')); } catch { continue; }

      const from = Number(done[rel]) || 0;

      for (const r of rows) if (r.n > from && selfNames.includes(r.who) && saysIWant(r.text)) take(r.text, f.slice(0, 10), r.hm, rel, r.n);

      if (rows.length > 0) done[rel] = rows.at(-1).n;

      stats.files += 1;
    }
  }

  for (const dir of lifeDirs) {
    let names = [];

    try { names = fs.readdirSync(dir).filter((f) => /^\d{4}-\d{2}-\d{2}.*\.md$/.test(f)).sort(); } catch { continue; }

    for (const f of names) {
      const p = path.join(dir, f);
      const rel = relOf(p);
      let lines = [];

      try { lines = fs.readFileSync(p, 'utf8').split(/\r?\n/); } catch { continue; }

      const from = Number(done[rel]) || 0;

      for (const [i, raw] of lines.entries()) {
        const m = /^\[\d{2}-\d{2} (\d{2}:\d{2})\] 写：?(.*)$/.exec(raw);

        if (m && i + 1 > from && saysIWant(m[2])) take(m[2].trim(), f.slice(0, 10), m[1], rel, i + 1);
      }

      done[rel] = lines.length;
    }
  }

  if (!dry) writeJsonAtomic(PP.state, { ...readJson(PP.state, {}), goalFiles: done });

  stats.total = gs.current().length;

  return stats;
}

// ── 能验的指标 ──────────────────────────────────────────────────────────────────

/**
 * L6 的指标：① 每条需要都查得到 L0 的天数；② 每条欲望都挂着现在的需要和信念，摘的字在信念原话里；
 * ③ 每个目标回到出处一字不差，而且她确实说了「我要」。返回 { needs, needsTraced, desires, desiresTraced, goals, goalsTraced, bad: [] }。
 */
export function needMetrics({ brainDir, read }) {
  const needs = createNeedStore(brainDir).current();
  const desires = createDesireStore(brainDir).current();
  const goals = createGoalStore(brainDir).current();
  const beliefs = new Map(createBeliefStore(brainDir).current().map((b) => [b.id, b]));
  const lack = dailyLack(loadBase(brainDir));
  const bad = [];
  let needsTraced = 0, desiresTraced = 0, goalsTraced = 0;

  for (const n of needs) {
    if ((n.lackDays || []).every((d) => lack[n.channel]?.[d]?.share >= NEED_PARAMS.dayShare)) needsTraced += 1;
    else bad.push(`需要 ${n.id} 的天数对不上 L0`);
  }

  const needIds = new Set(needs.map((n) => n.id));

  for (const d of desires) {
    const b = beliefs.get(d.belief);

    if (needIds.has(d.need) && b && b.text.includes(d.thing)) desiresTraced += 1;
    else bad.push(`欲望 ${d.id} 对不上需要或信念`);
  }

  for (const g of goals) {
    const text = read(g.file);
    const raw = text === null ? null : text.split(/\r?\n/)[g.line - 1] ?? '';
    const hay = g.masked && raw !== null ? maskDigits(raw) : raw;

    if (raw === null) goalsTraced += 1; // 出处文件没了（挪走了）不算改字
    else if (hay.includes(g.text) && saysIWant(g.text)) goalsTraced += 1;
    else bad.push(`目标 ${g.id} 回不到原话`);
  }

  return { needs: needs.length, needsTraced, desires: desires.length, desiresTraced, goals: goals.length, goalsTraced, bad };
}

