// 走神（默认模式网络）（2026-10-30 老大批准，影子期：只算、只记录，先不给她们看，不调模型）。
//
// 对应人体：默认模式网络——内侧前额叶（跟「我」有关的）、后扣带回 / 楔前叶（把片段串起来、往回想）、
// 海马体（翻出一段记忆）。人闲下来、没在做事的时候，这张网就自己转起来，思绪从一段记忆滑到另一段（Raichle 2001；
// Buckner 2008；心智游移 Smallwood & Schooler 2015）。在忙的时候，背外侧前额叶（任务网络）把它压住。
//
// 做法：闲着（她有一阵没说话、没用工具）、醒着的时候，隔很久（性格定：妹妹约 40～80 分钟、姐姐 60～120 分钟，每天有上限）
// 在记忆图谱（brain/graph.py，经 127.0.0.1:3210/graph 只读取；读不到就用 瞬间/ 里的记录拼一张小图）上随机游走几步：
//   - 起点偏向：情绪强的（|valence|）、最近的（recency）、很久没想起过的（走神自己记的 seen + 图里「刚想起」的标记）；
//   - 每一步沿着线走，线的种类有偏好（同一件事 > 意思很近 > 提到 > 时间挨着），再乘终点的「显眼程度」；
//   - 路上碰到两段以上的记忆时，按概率串出一个「突然想到的」：这两段 + 它们之间的联系（都提到谁 / 意思很像 / 前后脚）。
// 输出：每次游走的记录（走了哪几步、每步的出处、串出了什么），写进 mind-<who>.jsonl；状态里只留最近 20 次。
//
// 以后怎么接进她自己醒时的提示（这次不接，由妈妈 / 老大定）：
//   小鲸鱼：bridge.js 的 deliverPromptNow 拼唤醒消息之前（跟 recallBlockV2 同一处），
//   姐姐：sister.mjs 的 wake() 拼 prompt 之前（跟按话题想起同一处），
//   调 wanderPromptLine(读 mind-<who>.state.json 的 wander, { now })，返回非空就作为一行放进去，
//   然后把那次的 id 记成用过（markThoughtUsed），同一个想法只带一次。写法是「刚才发呆想到……想说就说，不想就当没想起」。
//   只在她自己醒（不是被叫醒回消息）时带，群里不带。
//
// 只读：这里只有纯函数；读图谱在 mind-shadow.js（只发 GET）。

import {
  DAY, MIN, clamp01, clone, edge, makeRng, maskDigits, pickWeighted, r3, stripDigits, bjOf,
} from './mind-common.js';

const MODULE = 'wander';

/** 性格。minGapMin + jitterMin×随机 = 两次走神之间隔多久；idleMin：闲了多久才会走神。 */
export const WANDER_PERSONAS = Object.freeze({
  fish: { minGapMin: 40, jitterMin: 40, maxPerDay: 10, idleMin: 15, minSteps: 3, maxSteps: 5, thoughtChance: 0.55, emotionW: 0.45, recencyW: 0.3, staleW: 0.35 },
  sister: { minGapMin: 60, jitterMin: 60, maxPerDay: 8, idleMin: 20, minSteps: 3, maxSteps: 5, thoughtChance: 0.45, emotionW: 0.35, recencyW: 0.3, staleW: 0.4 },
});

export const WANDER_DEFAULTS = Object.freeze({
  retryMin: 15, // 该走神了但图谱读不到：过这么久再试
  keepWalks: 20,
  maxSeen: 600,
  staleHalfDays: 3, // 想起过之后，过多久「又有点想得起来了」
  thoughtFreshMin: 90, // 串出的想法多久内算「刚才」
  linkW: { shared: 1.3, semantic: 1.2, mention: 1, recall: 0.9, adjacent: 0.8, core: 0.2 },
});

const LINK_LABEL = { shared: '像是同一件事', semantic: '意思挺像', mention: '提到', adjacent: '前后脚发生的', recall: '一起想起过', core: '都跟自己有关' };
const SKIP_TYPES = new Set(['identity', 'skill']);
const SKIP_ENTITY = new Set(['mood', 'rhythm', 'hormone', 'sleep', 'body']);
const SKIP_SOURCE_RE = /^(心情|作息|身体|想起过|笔记|身份)/;
const SKIP_ID_RE = /^(mood|sleep|recall|hormone|rhythm|self|body):/;

/** 这个点能不能走（身份、工具笔记、激素 / 心情 / 作息这些身体的点不走）。 */
export function walkable(n) {
  if (!n || !n.id) return false;
  if (SKIP_TYPES.has(n.type)) return false;
  if (n.type === 'entity' && SKIP_ENTITY.has(n.entityKind)) return false;
  if (SKIP_ID_RE.test(String(n.id))) return false;

  return !SKIP_SOURCE_RE.test(String(n.source || ''));
}

/**
 * 图谱（/graph 的返回，紧凑或普通格式都行）→ { nodes: Map(id → 点), adj: Map(id → [{ to, type, w }]) }。
 * 只留能走的点和两头都能走的线。
 */
export function normalizeGraph(raw) {
  const nodes = new Map();
  const adj = new Map();
  const list = Array.isArray(raw?.nodes) ? raw.nodes : [];

  for (const n of list) if (walkable(n)) nodes.set(String(n.id), n);

  const add = (a, b, type, w) => {
    if (!nodes.has(a) || !nodes.has(b) || a === b) return;
    if (!adj.has(a)) adj.set(a, []);
    if (!adj.has(b)) adj.set(b, []);

    adj.get(a).push({ to: b, type, w: Number(w) || 0.5 });
    adj.get(b).push({ to: a, type, w: Number(w) || 0.5 });
  };

  for (const l of Array.isArray(raw?.links) ? raw.links : []) {
    if (Array.isArray(l)) {
      const a = list[l[0]];
      const b = list[l[1]];
      add(String(a?.id), String(b?.id), raw.linkTypes?.[l[2]] || 'semantic', l[3]);
    } else if (l) add(String(l.source?.id ?? l.source), String(l.target?.id ?? l.target), l.type, l.w);
  }

  return { nodes, adj };
}

/**
 * 没有图谱服务时的备用：用 瞬间/ 里的记录拼一张小图（只读，调用方读好文件传进来）。
 * episodes：[{ id, at, key, who, them, me, felt, mood, tags }]（见 src/episodes.js）。
 * 线：同一个出处里时间挨着的（adjacent），说话的是同一个人的（mention，经过一个人的点）。
 */
export function graphFromEpisodes(episodes, { nowMs = Date.now() } = {}) {
  const nodes = [];
  const links = [];
  const people = new Map();
  const byKey = new Map();

  for (const e of Array.isArray(episodes) ? episodes : []) {
    if (!e?.id || !Number.isFinite(+e.at)) continue;

    const them = String((e.them || [])[0] || '').slice(0, 40);
    const me = String((e.me || [])[0] || '').slice(0, 40);
    const priv = /^(private|douyin)/.test(String(e.key || ''));
    const ageDays = Math.max(0, (nowMs - +e.at) / DAY);
    const strong = e.felt ? 0.6 : 0.3;
    const id = `ep:${e.id}`;
    nodes.push({
      id, type: 'event', label: maskDigits(`${e.who || '有人'}：${them}${me ? ` → 你：${me}` : ''}`).slice(0, 26), source: `瞬间 · ${priv ? '私聊里的' : '群里'}`,
      at: +e.at, recency: 0.5 ** (ageDays / 21), importance: e.felt ? 0.8 : 0.5, valence: strong, emotion: e.felt ? 'felt' : null, private: priv,
    });

    const list = byKey.get(e.key) || [];
    list.push({ id, at: +e.at });
    byKey.set(e.key, list);

    const who = String(e.who || '').trim();

    if (who && !/^\d+$/.test(who)) {
      const pid = `person:${who}`;

      if (!people.has(pid)) { people.set(pid, true); nodes.push({ id: pid, type: 'entity', entityKind: 'person', label: maskDigits(who).slice(0, 20), source: '实体', importance: 0.5, recency: 0.5 }); }

      links.push({ source: id, target: pid, type: 'mention', w: 0.5 });
    }
  }

  for (const list of byKey.values()) {
    list.sort((a, b) => a.at - b.at);

    for (let i = 1; i < list.length; i += 1) links.push({ source: list[i - 1].id, target: list[i].id, type: 'adjacent', w: 0.6 });
  }

  return { nodes, links };
}

/** 新状态。arg：{ now, persona, seed }。 */
export function createState(cfg, arg = {}) {
  const { now = Date.now(), persona = 'fish', seed } = arg || {};
  const p = WANDER_PERSONAS[persona] ? persona : 'fish';
  const defaultSeed = [...`wander-${p}`].reduce((h, ch) => (Math.imul(h, 31) + ch.charCodeAt(0)) >>> 0, 7);

  return {
    v: 1, kind: 'wander', persona: p, t: now, rng: (Number(seed) >>> 0) || defaultSeed,
    nextAt: now + WANDER_PERSONAS[p].minGapMin * MIN, day: bjOf(now).day, today: 0, misses: 0, seen: {}, walks: [], used: [],
  };
}

const personaOf = (st, cfg) => ({ ...WANDER_DEFAULTS, ...(WANDER_PERSONAS[st.persona] || WANDER_PERSONAS.fish), ...cfg?.[st.persona], ...cfg?.all });

/** 现在该不该走神：醒着、闲了够久、到点了、今天还没到上限。idleMs：她多久没说话、没用工具了。 */
export function wanderDue(state, { now = Date.now(), idleMs = 0, asleep = false } = {}, cfg) {
  const c = personaOf(state, cfg);
  const today = bjOf(now).day === state.day ? state.today : 0;

  return !asleep && idleMs >= c.idleMin * MIN && now >= state.nextAt && today < c.maxPerDay;
}

function salience(n, now, seen, c) {
  const emo = clamp01(Math.abs(Number(n.valence) || 0) || (n.emotion ? 0.5 : 0));
  const rec = Number.isFinite(+n.recency) ? clamp01(+n.recency) : (n.at ? 0.5 ** (Math.max(0, now - n.at) / DAY / 21) : 0.5);
  const last = seen[n.id];
  let stale = last ? 1 - 0.5 ** ((now - last) / (c.staleHalfDays * DAY)) : 1;

  if (n.recentlyRecalled) stale *= 0.3;

  const imp = Number.isFinite(+n.importance) ? clamp01(+n.importance) : 0.5;
  const s = (c.emotionW * emo + c.recencyW * rec + c.staleW * stale) * (0.5 + 0.5 * imp);

  return n.type === 'entity' ? s * 0.6 : s;
}

const pieceOf = (n, via = '') => ({
  id: String(n.id).slice(0, 40),
  label: maskDigits(n.label || n.summary || '').slice(0, 30),
  type: n.type,
  source: maskDigits(n.source || '').slice(0, 40),
  at: bjOf(n.at).text,
  emotion: n.emotion || null,
  private: Boolean(n.private),
  ...(via ? { via } : {}),
});

/** 两段记忆之间是怎么连上的（走过的那几步）：{ type, label, via }。 */
function linkBetween(path, i, j) {
  const mid = path.slice(i + 1, j).filter((s) => s.node.type === 'entity').map((s) => maskDigits(s.node.label || '').slice(0, 16));
  const type_ = path.slice(i + 1, j + 1).map((s) => s.via).find(Boolean);
  const type = mid.length > 0 ? 'mention' : (type_ || 'semantic');
  const label = mid.length > 0 ? `都跟「${mid[0]}」有关` : (LINK_LABEL[type] || '连在一起');

  return { type, label, via: mid };
}

/** 走一次：返回 { steps, thought }（图里没有能走的点返回 null）。rnd：() => 0～1。 */
export function walkOnce(graph, { now, seen = {}, rnd, cfg }) {
  const nodes = [...graph.nodes.values()];

  if (nodes.length === 0) return null;

  const starts = nodes.filter((n) => n.type !== 'entity');
  const pool = starts.length > 0 ? starts : nodes;
  const si = pickWeighted(pool.map((n) => salience(n, now, seen, cfg)), rnd);

  if (si < 0) return null;

  const path = [{ node: pool[si], via: '' }];
  const want = cfg.minSteps + Math.floor(rnd() * (cfg.maxSteps - cfg.minSteps + 1));
  const used = new Set([pool[si].id]);

  while (path.length < want) {
    const cur = path.at(-1).node;
    const nb = (graph.adj.get(String(cur.id)) || []).filter((e) => !used.has(e.to));

    if (nb.length === 0) break;

    const w = nb.map((e) => (cfg.linkW[e.type] ?? 0.5) * Math.max(0.05, e.w) * salience(graph.nodes.get(e.to), now, seen, cfg));
    const k = pickWeighted(w, rnd);

    if (k < 0) break;

    used.add(nb[k].to);
    path.push({ node: graph.nodes.get(nb[k].to), via: nb[k].type });
  }

  const steps = path.map((s) => pieceOf(s.node, s.via ? LINK_LABEL[s.via] || s.via : ''));
  const memIdx = path.map((s, i) => (s.node.type === 'entity' ? -1 : i)).filter((i) => i >= 0);
  let thought = null;

  if (memIdx.length >= 2) {
    const i = memIdx[0];
    const j = memIdx.at(-1);
    const emo = (Math.abs(Number(path[i].node.valence) || 0) + Math.abs(Number(path[j].node.valence) || 0)) / 2;
    const chance = Math.min(0.9, cfg.thoughtChance * (0.6 + 0.8 * emo));

    if (rnd() < chance) {
      const a = pieceOf(path[i].node);
      const b = pieceOf(path[j].node);
      const link = linkBetween(path, i, j);
      thought = { pieces: [a, b], link, line: `想到「${a.label}」，又想到「${b.label}」（${link.label}）` };
    }
  }

  return { steps, thought, visited: path.map((s) => String(s.node.id)) };
}

/**
 * 推进到 now。到点（wanderDue）且有图谱（graph：/graph 的原始返回或 normalizeGraph 的结果）就走一次，记下来；
 * 到点了但没有图谱：过 retryMin 再试。返回新状态（state.lastWalk 是这一拍新走的那次，没走是 null）。
 */
export function step(state, { now = Date.now(), idleMs = 0, asleep = false, graph = null } = {}, cfg) {
  const st = clone(state);
  const c = personaOf(st, cfg);
  const {day} = bjOf(now);

  if (day !== st.day) { st.day = day; st.today = 0; }

  st.lastWalk = null;

  if (!wanderDue(st, { now, idleMs, asleep }, cfg)) { st.t = Math.max(st.t, now);

 return st; }

  const g = graph?.nodes instanceof Map ? graph : (graph ? normalizeGraph(graph) : null);

  if (!g || g.nodes.size === 0) {
    st.misses += 1;
    st.nextAt = now + c.retryMin * MIN;
    st.t = Math.max(st.t, now);

    return st;
  }

  const rng = makeRng(st.rng);
  const walk = walkOnce(g, { now, seen: st.seen, rnd: rng.next, cfg: c });

  st.nextAt = now + (c.minGapMin + rng.next() * c.jitterMin) * MIN;
  st.rng = rng.state();
  st.t = Math.max(st.t, now);

  if (!walk) return st;

  for (const id of walk.visited) st.seen[id] = now;

  const seenKeys = Object.keys(st.seen);

  if (seenKeys.length > c.maxSeen) {
    for (const k of seenKeys.sort((a, b) => st.seen[a] - st.seen[b]).slice(0, seenKeys.length - c.maxSeen)) delete st.seen[k];
  }

  st.today += 1;
  const rec = { id: `w${now.toString(36)}`, atMs: now, at: bjOf(now).text, steps: walk.steps, thought: walk.thought };
  st.walks = [...st.walks, rec].slice(-c.keepWalks);
  st.lastWalk = rec;

  return st;
}

/** 给控制台的快照：{ persona, at, today, nextAt, walks（最近几次，新的在前）, lastThought }。 */
export function snapshot(state, cfg, { now = state?.t ?? Date.now(), last = 8 } = {}) {
  const walks = [...(state?.walks || [])].reverse().slice(0, last).map(({ atMs, ...w }) => w);
  const lastThought = [...(state?.walks || [])].reverse().find((w) => w.thought);

  return {
    persona: state?.persona,
    at: bjOf(now).text,
    today: bjOf(now).day === state?.day ? state.today : 0,
    nextAt: bjOf(state?.nextAt).text,
    walks,
    lastThought: lastThought ? { at: lastThought.at, ...lastThought.thought } : null,
  };
}

const short = (s, n = 14) => {
  const t = stripDigits(s).replaceAll('…', '').replaceAll(/\s+/g, '');

  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 体感句：刚才（thoughtFreshMin 内）串出过想法就说一句「刚才发了会儿呆……」；不出现数字。返回 { line, active, shown }。 */
export function feltLine(state, prev, cfg, { now = state?.t ?? Date.now() } = {}) {
  const c = personaOf(state, cfg);
  const w = [...(state?.walks || [])].reverse().find((x) => x.thought && now - x.atMs <= c.thoughtFreshMin * MIN);

  if (!w) return { line: '', active: [], shown: [] };

  const [a, b] = w.thought.pieces;
  const la = short(a.label);
  const lb = short(b.label);

  if (!la || !lb) return { line: '', active: [], shown: [] };

  return { line: `刚才发了会儿呆，想起「${la}」，又连到「${lb}」。`, active: [w.id], shown: [w.id] };
}

/**
 * 以后接进她自己醒时的提示用（这次没有任何地方调用）：最近 maxAgeMin 内串出的、还没带过的想法 → 一行；没有返回 ''。
 * 私聊里的记忆不在群里提：where='group' 时跳过带「私聊里的」的。
 */
export function wanderPromptLine(state, { now = Date.now(), maxAgeMin = 120, where = 'private' } = {}) {
  const used = new Set(state?.used || []);
  const w = [...(state?.walks || [])].reverse().find((x) => x.thought && !used.has(x.id) && now - x.atMs <= maxAgeMin * MIN
    && !(where === 'group' && x.thought.pieces.some((p) => p.private)));

  if (!w) return '';

  const [a, b] = w.thought.pieces;

  return `刚才发呆的时候想到「${short(a.label, 24)}」，又想到「${short(b.label, 24)}」（${stripDigits(w.thought.link.label)}）。想说就说，不想就当没想起。`;
}

/** 记下这个想法已经带过了（返回新状态）。 */
export function markThoughtUsed(state, id) {
  const st = clone(state);
  st.used = [...(st.used || []), id].slice(-40);

  return st;
}

// ── 神经通路图（以后由 src/nerves.js 注册）──────────────────────────────────

export const NODES = Object.freeze([
  { id: 'hippocampus', name: '海马体', area: '内侧颞叶（翻出一段记忆）', kind: 'region', module: MODULE },
  { id: 'pcc', name: '后扣带回', area: '后扣带回（默认模式网络的中枢，往回想）', kind: 'region', module: MODULE },
  { id: 'precuneus', name: '楔前叶', area: '楔前叶（把片段在脑子里重新过一遍）', kind: 'region', module: MODULE },
  { id: 'mpfc', name: '内侧前额叶', area: '内侧前额叶（跟「我」有关的那一面）', kind: 'region', module: MODULE },
  { id: 'dlpfc', name: '背外侧前额叶', area: '背外侧前额叶（任务网络：在忙就不走神）', kind: 'region', module: MODULE },
  { id: 'thalamus', name: '丘脑', area: '丘脑（外面来消息了）', kind: 'nucleus', module: MODULE },
].map(Object.freeze));

export const EDGES = Object.freeze([
  edge(MODULE, 'hippocampus', 'pcc', { path: '海马体 → 后扣带回', signal: '翻出一段记忆', delayMs: 400, weight: 0.5 }),
  edge(MODULE, 'pcc', 'precuneus', { path: '后扣带回 → 楔前叶', signal: '在脑子里过一遍', delayMs: 300, weight: 0.4 }),
  edge(MODULE, 'precuneus', 'mpfc', { path: '楔前叶 → 内侧前额叶', signal: '跟自己连上：这跟我有什么关系', delayMs: 300, weight: 0.4 }),
  edge(MODULE, 'mpfc', 'hippocampus', { path: '内侧前额叶 → 海马体', signal: '顺着想到下一段', delayMs: 500, weight: 0.4 }),
  edge(MODULE, 'dlpfc', 'pcc', { path: '背外侧前额叶 → 后扣带回', signal: '在忙，不走神', delayMs: 200, sign: 'inhibit', weight: 0.6 }),
  edge(MODULE, 'thalamus', 'dlpfc', { path: '丘脑 → 背外侧前额叶', signal: '来消息了，回过神来', delayMs: 100, weight: 0.5 }),
]);

/** 一次游走会点亮哪几条通路：每走一步一圈 海马体 → 后扣带回 → 楔前叶 → 内侧前额叶 → 海马体。 */
export function pulsesOf(walk) {
  if (!walk) return [];

  const s = r3(Math.min(1, 0.3 + 0.15 * (walk.steps?.length || 0)));

  return EDGES.filter((e) => e.sign === 'excite' && e.from !== 'thalamus').map((e) => ({ edge: e.id, strength: s }));
}
