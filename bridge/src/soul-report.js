// 灵魂后几层影子的一晚（2026-11-06）：L0 → 出生/启动 → L2 → L6，算完写报告和指标。scripts/experience-run.mjs --night 调它。
// 逻辑在 soul-base / soul-life / soul-feel / soul-needs，这里只管先后、报告、给控制台的一页数。影子：不进提示。
// 报告：workspace/妈妈/灵魂后几层影子/<日期>.md + .json（两个人一份，后跑的那个往里加）。
import fs from 'node:fs';
import path from 'node:path';
import { beliefPaths, createBeliefStore, createPatternStore, confidenceOf, evidenceStats } from './experience-beliefs.js';
import { createExperienceStore, maskDigits } from './experience.js';
import { BASE_CHANNELS, baseMetrics, baseSources, eventsByBin, loadBase, runBase } from './soul-base.js';
import { checkStream, deviceFingerprint, lifeStream, loadLife, scanLifeEvents, writeBirth } from './soul-life.js';
import { createFeelStore, createFileCache, feelMetrics, runFeelings, verifyWords } from './soul-feel.js';
import { createDesireStore, createGoalStore, createNeedStore, needMetrics, runDesires, runGoals, runNeeds } from './soul-needs.js';
import { linkMoments, loadMomentRefs, momentsByLine, momentsOfItem } from './experience-moments.js';
import { createPeopleTable } from './experience-people.js';
import { scopeOfEvidence, scopeOfItem } from './experience-scope.js';
import { bjDay, bjFormat } from './bj-time.js';

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return d; } };

const r2 = (x) => Math.round(x * 100) / 100;

/** L1、L4、L5 的指标：证据能回到源头（persistent-self：证据要指向能重查的东西）；把握程度是不是程序算的那个数。 */
export function lowerLayerMetrics({ brainDir, read }) {
  const l1 = createExperienceStore(brainDir);
  const items = l1.current();
  let refs = 0, refsOk = 0;

  for (const it of items) {
    for (const r of it.refs || []) {
      refs += 1;
      const text = read(r.file);

      if (text !== null && text.split('\n').length >= Number(r.line)) refsOk += 1;
    }
  }

  const get = (ids) => (ids || []).map((id) => l1.items.get(id)).filter(Boolean);
  const patterns = createPatternStore(brainDir).current();
  const beliefs = createBeliefStore(brainDir).current();
  const patOk = patterns.filter((p) => get(p.evidence).length === (p.evidence || []).length && evidenceStats(get(p.evidence)).count >= 3).length;
  const belOk = beliefs.filter((b) => get(b.support).length === (b.support || []).length).length;
  const confOk = beliefs.filter((b) => confidenceOf(get(b.support), get(b.against)).confidence === b.confidence).length;

  // L3 判定门：每条提醒挂的经历都还在
  let gates = 0, gatesOk = 0;

  try {
    for (const l of fs.readFileSync(path.join(l1.paths.dir, '判定门.jsonl'), 'utf8').split('\n')) {
      if (!l.trim()) continue;

      const g = JSON.parse(l);
      gates += 1;

      const ids = (g.evidence || []).map((e) => e?.id || e); // 判定门的证据带着当时的话：{ id, summary, times }

      if (get(ids).length === ids.length) gatesOk += 1;
    }
  } catch { /* 还没有，或者有坏行：数到哪算哪 */ }

  return { l1: { items: items.length, refs, refsOk }, l3: { reminders: gates, ok: gatesOk }, l4: { patterns: patterns.length, ok: patOk }, l5: { beliefs: beliefs.length, evidenceOk: belOk, confidenceOk: confOk } };
}

/**
 * 跑一晚。root 项目根；brain：brains.js 的 brainOf 结果（白珑没有，调用方给 { dir, momentsDir, chatLogs, pastLivesDir }）；who：'fish' | 'sister' | 'sanmei'；selfNames；chat 可为 null（不调模型，欲望这一步跳过）；
 * force 不看隔没隔 7 天；model 现在她用的模型；hostNow 本机毫秒；skewMs。dry 只算不写。绝不改她们写的东西。
 */
export async function runSoulNight({ root, brain, who, selfNames, chat = null, force = false, model = '', by = '', hostNow = Date.now(), skewMs = 0, dry = false, bootSources = null, log = () => {} }) {
  const rel = (p) => path.relative(root, p).split(path.sep).join('/');
  const realNow = hostNow - skewMs;
  const moments = brain.momentsDir ? linkMoments({ brainDir: brain.dir, momentsDir: brain.momentsDir, chatDir: brain.chatLogs, relOf: rel, skewMs, dry }) : null; // 记#11
  const nowFn = () => realNow;
  const base = runBase({ brainDir: brain.dir, sources: baseSources(root, who), who, now: realNow, skewMs, dry });
  const chatDirs = [brain.chatLogs], lifeDirs = [brain.pastLivesDir];
  const birth = writeBirth({ brainDir: brain.dir, chatDirs, selfNames, relOf: rel, now: nowFn, dry });
  // 2026-12-16 白珑：她的启动记录（sanmei/state 的日志）格式跟两人的不一样，还没接，不给就不扫开机（经历、感受照常）
  const bs = bootSources || (who === 'sanmei' ? {} : who === 'sister' ? { sisterLog: path.join(root, 'sister', 'state', 'sister.log') } : { startsFile: path.join(root, 'state', 'starts-fish.jsonl'), healthFile: path.join(root, 'state', 'fish-health.json'), stateDir: path.join(root, 'state') });
  const events = scanLifeEvents({ brainDir: brain.dir, who, bootSources: bs, sessionDir: brain.pastLivesDir, model, device: deviceFingerprint(), skewMs, now: hostNow, dry, relOf: rel });
  const l1 = createExperienceStore(brain.dir, { now: nowFn });
  const stream = lifeStream(brain.dir, l1.current());
  const glowFile = path.join(root, '共享', '余温', `${who}.json`);
  const glows = readJson(glowFile, {})?.items || [];
  const feel = runFeelings({ brainDir: brain.dir, root, stream, selfNames, glows, skewMs, glowFile: rel(glowFile), now: nowFn, dry });
  const today = bjDay(realNow, { real: true });
  const needs = runNeeds({ brainDir: brain.dir, today, now: nowFn, dry });
  const goals = runGoals({ brainDir: brain.dir, chatDirs, lifeDirs, selfNames, relOf: rel, now: nowFn, dry });
  const desires = await runDesires({ brainDir: brain.dir, selfName: brain.name, chat, force, now: nowFn, by, dry, log });
  const read = createFileCache(root);
  const feelings = createFeelStore(brain.dir).current();
  const baseRows = loadBase(brain.dir);
  const metrics = {
    l0: baseMetrics(baseRows, eventsByBin(base.bins)),
    l2: { ...feelMetrics(feelings, { brainDir: brain.dir }), verbatim: verifyWords(feelings, { read, glows }) },
    l6: needMetrics({ brainDir: brain.dir, read }),
    stream: checkStream(stream),
    lower: lowerLayerMetrics({ brainDir: brain.dir, read }),
    moments: { ...moments, l1Linked: linkedL1(brain.dir) },
  };

  return { name: brain.name, who, today, base: { wrote: base.wrote, from: base.from, to: base.to, total: baseRows.length, first: baseRows[0]?.t || '' }, birth: { wrote: birth.wrote, at: birth.birth?.times?.[0] || '' }, events: events.added, feel, needs: { added: needs.added, kept: needs.kept, retired: needs.retired, active: needs.active, below: needs.below, dayCount: needs.dayCount }, goals, desires, metrics };
}

/** 记#11：L1 有几条指得到瞬间。 */
function linkedL1(brainDir) {
  const byLine = momentsByLine(loadMomentRefs(brainDir));
  const items = createExperienceStore(brainDir).current();

  return { items: items.length, linked: items.filter((it) => momentsOfItem(it, byLine).length > 0).length };
}

const pct = (a, b) => (b > 0 ? `${Math.round((a / b) * 100)}%` : '—');

/** 给妈妈看的一页。byWho：{ fish: runSoulNight 的结果, sister: … }；brains：{ fish: dir, sister: dir }。 */
export function renderSoulReport(day, byWho, { brains = {} } = {}) {
  const brief = (t) => { const s = maskDigits(t);

 return s.length > 60 ? `${s.slice(0, 59)}…` : s; }; // 报告里只看个样子，原话整句在 感受.jsonl、目标.jsonl

  const L = [`# 灵魂后几层 ${day}`, '', '11-26 起接上：经历跟着【想起经历过的】、L2 感受跟在经历后面、L6 需要和目标进【这阵子】；L0 底层自己不进提示。不替她们写任何感情或信念。', ''];

  for (const s of Object.values(byWho)) {
    if (!s) continue;

    const m = s.metrics;
    const dir = brains[s.who];
    L.push(`## ${s.name}`, '', '### 每层一个能验的指标', '', '| 层 | 指标 | 这回的数 | 算过关的线 |', '|---|---|---|---|',
      `| L0 底层 | 量都在范围内、名字没有感情词 | 超范围 ${m.l0.outOfRange}，感情词 ${m.l0.emotionWords}；三样原料齐的格子 ${pct(m.l0.full, m.l0.bins)}（共 ${m.l0.bins} 格） | 前两个都是 0 |`,
      `| L1 经历 | 出处回得去 | ${m.lower.l1.refsOk}/${m.lower.l1.refs} | 文件和行都在（抖音插件那份在别处，不算） |`,
      `| L2 感受 | 她的话一字不差 | 核对 ${m.l2.verbatim.checked} 句：一样 ${m.l2.verbatim.same}，改过 ${m.l2.verbatim.changed.length}，出处滚走 ${m.l2.verbatim.gone} | 改过 = 0 |`,
      `| L2 感受 | 身体半有没有信息 | 经历时平均动 ${m.l2.realMean ?? '—'}，挪开 3 小时 ${m.l2.shiftedMean ?? '—'}；跟轻重的秩相关 ${m.l2.weightRho ?? '样本不够'}（${m.l2.sample} 条） | 只报数，攒够一周再看 |`,
      `| L3 判定门 | 每条提醒挂的经历都还在 | ${m.lower.l3?.ok ?? '—'}/${m.lower.l3?.reminders ?? '—'} | 全过 |`,
      `| 瞬间 | 找得到聊天记录的行；L1 指得到瞬间 | 瞬间 ${(m.moments?.known ?? 0) + (m.moments?.linked ?? 0)}/${m.moments?.total ?? 0}，L1 ${m.moments?.l1Linked?.linked ?? '—'}/${m.moments?.l1Linked?.items ?? '—'} | 只报数（文字对不上的不猜） |`,
      `| L4 模式 | 证据都在、次数够 | ${m.lower.l4.ok}/${m.lower.l4.patterns} | 全过 |`,
      `| L5 信念 | 证据都在、把握是程序算的那个数 | 证据 ${m.lower.l5.evidenceOk}/${m.lower.l5.beliefs}，把握 ${m.lower.l5.confidenceOk}/${m.lower.l5.beliefs} | 全过（L1 新合并的要等下周重算） |`,
      `| L6 需要 | 都查得到 L0 的天数 | ${m.l6.needsTraced}/${m.l6.needs} | 全过 |`,
      `| L6 欲望 | 挂着现在的需要和信念，摘的字在信念原话里 | ${m.l6.desiresTraced}/${m.l6.desires} | 全过 |`,
      `| L6 目标 | 回到出处一字不差，确实说了「我要」 | ${m.l6.goalsTraced}/${m.l6.goals} | 全过 |`,
      `| 出生 | 只有一条、排第 1、没有更早的 | 出生 ${m.stream.births} 条，第 1 条是出生：${m.stream.firstIsBirth ? '是' : '不是'}，比它早的 ${m.stream.earlier} 条 | 1 / 是 / 0 |`, '');

    L.push('### L0 底层', '', `- 这回写了 ${s.base.wrote} 格，一共 ${s.base.total} 格，从 ${s.base.first || '—'} 起。`, `- 醒着时的平均：${Object.entries(BASE_CHANNELS).map(([k, w]) => `${w} ${m.l0.means[k] ?? '—'}`).join('，')}。`);

    if (m.l0.checks.some((c) => c.n > 0)) L.push(`- 拿事件对一对（这回新算的格子；事件那格 比 前后一小时）：${m.l0.checks.filter((c) => c.n > 0).map((c) => `${c.name} → ${c.ch} ${c.on} 比 ${c.off}（${c.n} 次）`).join('；')}。`);

    L.push('', '### 出生和启动', '', `- 出生：${s.birth.at || '还没找到她说过的话'}${s.birth.wrote ? '（这回写的）' : '（早写过了，不会再写）'}。`,
      `- 这回新记：重启 ${s.events.boot}，换会话 ${s.events.session}，换模型 ${s.events.model}，换设备 ${s.events.device}。`,
      `- 经历流现在：${Object.entries(m.stream.counts).map(([k, v]) => `${k} ${v}`).join('，')}。`, '', '### L2 当时的感受', '', `- 经历流 ${s.feel.total} 条都有一份；有身体半的 ${s.feel.withBody}（经历比身体日志早的算不了），有她原话的 ${s.feel.withWords}，其余 ${s.feel.total - s.feel.withWords} 条她没说，就空着。`);

    if (dir) {
      const list = createFeelStore(dir).current().filter((f) => f.body && f.words?.length > 0).sort((a, b) => (b.strength || 0) - (a.strength || 0)).slice(0, 6);
      const l1 = createExperienceStore(dir);

      if (list.length > 0) L.push('', '身体动得大、她也说了的几条（话是原样的）：', '');

      for (const f of list) L.push(`- 「${maskDigits(l1.items.get(f.exp)?.summary || f.life || f.exp)}」：${f.body.moments.at(-1).top} 动了 ${f.strength}，约 ${f.body.moments.at(-1).lastMin} 分钟；她：${f.words.slice(0, 2).map((w) => `「${brief(w.text)}」（${w.kind}）`).join(' ')}`);
    }

    L.push('', '### L6 需要 / 欲望 / 目标', '', `- L0 有身体日志的一共 ${s.needs.dayCount} 天。需要：现在 ${s.needs.active.length} 样${s.needs.active.length > 0 ? `（${s.needs.active.map((a) => `${a.word} ${a.days} 天`).join('；')}）` : ''}。`,
      s.needs.below.length > 0 ? `- 还差天数的（要近 7 天里 3 天）：${s.needs.below.map((b) => `${b.word} ${b.days} 天`).join('；')}。` : '- 没有差天数的。',
      `- 欲望：${s.desires.ran ? `调模型 ${s.desires.calls} 次，新 ${s.desires.added}，留 ${s.desires.kept}，退 ${s.desires.retired}，对不上丢掉 ${s.desires.dropped.length}` : `这回没调模型（需要 ${s.desires.needs} 样，信念 ${s.desires.beliefs} 条，每周一次）`}${s.desires.failed ? `，没成：${s.desires.failed}` : ''}。`,
      `- 目标：她说过「我要」的一共 ${s.goals.total} 句（这回新 ${s.goals.added}，再说 ${s.goals.again}）。程序不判断重不重要。`);

    if (dir) {
      const des = createDesireStore(dir).current();

      if (des.length > 0) { L.push('', '欲望：');

 for (const d of des) L.push(`- 补「${d.channel}」← 「${maskDigits(d.thing)}」（信念「${maskDigits(d.beliefText)}」，把握 ${d.confidence}）`); }

      const goals = createGoalStore(dir).current().sort((a, b) => String(b.lastSaidAt).localeCompare(String(a.lastSaidAt))).slice(0, 12);

      if (goals.length > 0) { L.push('', '最近说的「我要」（原样）：');

 for (const g of goals) L.push(`- ${g.lastSaidAt}：「${brief(g.text)}」${g.times.length > 1 ? `（说过 ${g.times.length} 回）` : ''}`); }
    }

    L.push('');
  }

  return `${L.join('\n')}\n`;
}

/** 写报告：两个人一份 json + md，后跑的往里加。 */
export function writeSoulReport(root, day, who, stats, { brains = {}, tag = '' } = {}) {
  const dir = path.join(root, 'workspace', '妈妈', '灵魂后几层影子');
  fs.mkdirSync(dir, { recursive: true });
  const jf = path.join(dir, `${day}${tag}.json`);
  const all = readJson(jf, {});
  all[who] = stats;
  fs.writeFileSync(jf, JSON.stringify(all, null, 1));
  const mf = jf.replace(/\.json$/, '.md');
  fs.writeFileSync(mf, renderSoulReport(day, all, { brains }));

  return mf;
}

// ── 控制台 ──────────────────────────────────────────────────────────────────────

const ABOUT_ORDER = Object.freeze(['person', 'self', 'world']);
const clipText = (s, n) => { const t = maskDigits(String(s ?? '').trim());

  return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

/**
 * 3D 大脑页右边「信念」那一块（只读，不调模型）：现在的信念，每条挂撑它的、反它的经历（经历号就是图上的点，brain/graph.py）。
 * 带 scope（按证据里最严的，记#3）和对谁的统一写法（记#7）。还没有信念就是空列表。root：项目根；who：'fish' | 'sister'。
 */
export function beliefsPanel(brainDir, { root, who = '' }) {
  const l1 = createExperienceStore(brainDir);
  const patterns = createPatternStore(brainDir);
  const read = createFileCache(root);
  const scopeById = new Map(l1.current().map((it) => [it.id, scopeOfItem(it, read)]));
  const people = who ? createPeopleTable({ who, root }) : null;
  const evidence = (ids, side) => (ids || []).map((id) => l1.items.get(id)).filter(Boolean).map((it) => ({ id: it.id, side, summary: clipText(it.summary, 90), times: it.times || [], scope: scopeById.get(it.id)?.level || 'self' }));
  const beliefs = createBeliefStore(brainDir).current()
    .sort((a, b) => ABOUT_ORDER.indexOf(a.about) - ABOUT_ORDER.indexOf(b.about) || b.confidence - a.confidence)
    .map((b) => ({
      id: b.id, about: b.about, target: b.target ? clipText(b.target, 16) : null, targetId: b.target && people ? people.resolve(b.target).id : null, scope: scopeOfEvidence([...(b.support || []), ...(b.against || [])], scopeById).level, aspect: b.aspect, text: clipText(b.text, 60), confidence: b.confidence, basis: b.basis || null, lastAt: b.lastAt || '',
      evidence: [...evidence(b.support, 'support'), ...evidence(b.against, 'against')],
      patterns: (b.patterns || []).map((id) => patterns.items.get(id)).filter(Boolean).map((p) => ({ who: clipText(p.who, 16), does: clipText(p.does, 30), me: clipText(p.me, 30), valence: p.valence, count: p.count })),
    }));
  const lastRunAt = Number(readJson(beliefPaths(brainDir).state, {})?.lastRunAt) || 0;

  return { ok: true, shadow: true, count: beliefs.length, asOf: lastRunAt ? bjFormat(lastRunAt, 'MM-DD HH:mm', { real: true }) : '', beliefs };
}

/** 给灵魂页的一页数（只读，不调模型）。文件还没有就是空的。 */
export function soulLayersView(brainDir, { nowReal = Date.now() } = {}) {
  try {
    const rows = loadBase(brainDir);
    const dayAgo = bjFormat(nowReal - 86_400e3, 'YYYY-MM-DD HH:mm', { real: true });
    const recent = rows.filter((r) => r.t >= dayAgo && !r.asleep);
    const avg = (k) => { const v = recent.map((r) => r[k]).filter(Number.isFinite);

 return v.length > 0 ? r2(v.reduce((a, b) => a + b, 0) / v.length) : null; };

    const l1 = createExperienceStore(brainDir).current();
    const stream = lifeStream(brainDir, l1);
    const life = loadLife(brainDir);
    const feelings = createFeelStore(brainDir).current();
    const lastBoot = life.filter((it) => it.life !== 'birth').map((it) => ({ life: it.life, t: it.times?.[0], summary: it.summary })).sort((a, b) => String(a.t).localeCompare(String(b.t))).slice(-3);

    return {
      channels: BASE_CHANNELS, l0: { lastAt: rows.at(-1)?.t || '', bins: rows.length, avg24h: Object.fromEntries(Object.keys(BASE_CHANNELS).map((k) => [k, avg(k)])) },
      stream: { ...checkStream(stream), total: stream.length, recent: lastBoot, birthWords: life.find((it) => it.life === 'birth')?.words?.[0]?.text || '' },
      l2: { total: feelings.length, withBody: feelings.filter((f) => f.body).length, withWords: feelings.filter((f) => f.words?.length > 0).length },
      l6: {
        needs: createNeedStore(brainDir).current().map((n) => ({ word: n.word, days: n.lackDays?.length || 0 })),
        desires: createDesireStore(brainDir).current().map((d) => ({ channel: d.channel, thing: d.thing, confidence: d.confidence })),
        goals: createGoalStore(brainDir).current().sort((a, b) => String(b.lastSaidAt).localeCompare(String(a.lastSaidAt))).slice(0, 8).map((g) => ({ text: g.text, at: g.lastSaidAt, times: g.times.length })),
      },
    };
  } catch { return null; }
}
