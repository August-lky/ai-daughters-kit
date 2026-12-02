// 经历层进提示（2026-11-26 老大：经历层的「谁在看」按话发到哪算）。
//
// 每次叫醒时，用这一轮的话去 L1 经历（<脑子>/经历/经历.jsonl，每晚整理出来的）里找最近的几条，跟【可能想起的】并排带上。
// 不替换旧的【可能想起的】（11-20 校准：新办法替换会漏掉旧办法用上的），只是多一块。
//
// 谁在看：按这次唤醒发到哪（不是按 DSH 会话——11-11 起老大私聊那个会话也在回小房子、姐姐私聊）。规矩照 experience-scope.js 的 policyFor：
//   · 抖音朋友私下说的：只在老大私聊里带（硬规矩唯一的例外）；
//   · 私聊里的：不过滤，不是在那个私聊、也不是老大私聊时标「私聊里的」；
//   · 群里的、她自己的（五感这类）：照常带。
// 向量：经历的在 .向量.json（每晚算好），这一轮的话问记忆服务 /embed（同一个模型）；问不到就不带，绝不拖慢她说话。
// 同一个会话带过的不再带（按 seenKey 记在内存里）。
// 2026-11-26 灵魂 L2 接上：每条后面跟那会儿身上动得最大的那样（感受.jsonl 身体那一半，程序按 L0 算的；强度到 feelMin 才说、睡着时的不说），
//   她那一半（她自己写的感想、余温，原话）挑一句短的跟上；聊天里说的那几句不带（经历本来就是从那儿概括的）。
// 2026-11-26 经历进库：递过哪几条记进 <脑子>/经历/想起经历.jsonl（只记号和是不是老爹私聊），记忆库按「递过」收，不算「想起」（想起只算她真用上）。
import fs from 'node:fs';
import path from 'node:path';
import { cosine, createExperienceStore, maskDigits } from './experience.js';
import { createScopedReader, policyFor } from './experience-scope.js';
import { createFeelStore, feelPaths } from './soul-feel.js';

export const EXP_RECALL = Object.freeze({
  k: 3, // 一轮最多带几条
  minCos: 0.6, // 够「有关」（跟 experience-carry 的 vecMin 一样）
  timeoutMs: 1500,
  maxChars: 90,
  seenMax: 600, // 每个会话记住带过的最多这么多条
  feelMin: 0.7, feelStrong: 0.85, lastMin: 30, wordMax: 30, // L2：强度到 0.7 才说「那会儿…」（11-26 回算：大约三成经历够得上），0.85 以上说「很」；缓了 30 分钟以上带一句；她的原话最长 30 字
});

// L0 七个量动的方向 → 那会儿的感觉（没有感情名词，只说身上那样）。每样 [往上, 往下]，每个方向 [很强时, 一般时] 两句整话。
const FEEL_WORDS = Object.freeze({
  net: [['特别来劲', '有点来劲'], ['很想躲开', '有点想躲开']],
  safety: [['心里很踏实', '心里踏实下来'], ['很不踏实', '有点不踏实']],
  uncertainty: [['心里很没底', '心里有点没底'], null],
  curiosity: [['特别好奇', '有点好奇'], ['完全提不起兴致', '有点提不起兴致']],
  boundary: [null, ['像被狠狠推了一下', '有点被冒犯']],
  familiar: [['特别熟悉', '有点熟悉'], ['特别新鲜', '有点新鲜']],
  learning: [['脑子特别进东西', '脑子挺进东西'], ['脑子转不动', '脑子有点转不动']],
});
const lastWords = (min, cfg) => {
  if (min >= 60) return '，过了一个多小时才过去';

  return min >= cfg.lastMin ? '，好一阵才过去' : '';
};
const HER_KINDS = new Set(['她写的感想', '余温', '写了没发']);

/** 一份感受 → 「那会儿有点没底，缓了半个多小时」这类一小句（纯函数）。不够强、睡着、没方向词回 ''。 */
export function feelPhrase(feeling, cfg = EXP_RECALL) {
  const ms = (feeling?.body?.moments || []).filter((m) => !m.asleep && Number.isFinite(m.strength));
  const m = ms.sort((a, b) => b.strength - a.strength)[0];
  const bits = [];

  if (m && m.strength >= cfg.feelMin) {
    const pair = FEEL_WORDS[m.top]?.[(Number(m.moved?.[m.top]) || 0) >= 0 ? 0 : 1];
    const w = pair?.[m.strength >= cfg.feelStrong ? 0 : 1];

    if (w) bits.push(`那会儿${w}${lastWords(m.lastMin, cfg)}`);
  }

  const word = (feeling?.words || []).find((x) => HER_KINDS.has(x.kind) && String(x.text || '').trim().length <= cfg.wordMax);

  if (word) bits.push(`你那时${word.kind === '写了没发' ? '写了没发' : '记下'}：「${maskDigits(String(word.text).trim())}」`);

  return bits.join('；');
}

const mtimeOf = (f) => { try { return fs.statSync(f).mtimeMs; } catch { return 0; } };

const dayOf = (it) => String(it.times?.[0] || '').slice(5, 10);
const clip = (s, n) => (s.length > n ? `${s.slice(0, n - 1)}…` : s);

/** 一条经历 → 一行（带日子和标注，抹掉长数字）。 */
export function experienceLine(it, label = '', feel = '') {
  const day = dayOf(it);
  const sum = String(it.summary || '').trim();
  const pre = day && !sum.startsWith(day) ? `${day} ` : ''; // 2026-11-27：概括自己就以这个日子开头的（「11-23小鸟绕灯…」）不再重复一遍

  return `· ${pre}${clip(maskDigits(String(it.summary || '').trim()), EXP_RECALL.maxChars)}${label ? `（${label}）` : ''}${feel ? `——${feel}` : ''}`;
}

/**
 * 挑几条：qvec 是这一轮的话的向量；items 带 vec 和 scope；viewer 同 policyFor；seen 是这个会话带过的 id。
 * 返回 [{ it, label, sim }]，按相似度从高到低。
 */
export function pickExperiences(qvec, items, viewer, seen = new Set(), { k = EXP_RECALL.k, minCos = EXP_RECALL.minCos } = {}) {
  const scored = [];

  for (const it of items) {
    if (!it.vec || seen.has(it.id)) continue;

    const sim = cosine(qvec, it.vec);

    if (sim < minCos) continue;

    const p = policyFor(it.scope, viewer);

    if (p.show) scored.push({ it, label: p.label, sim });
  }

  return scored.sort((a, b) => b.sim - a.sim).slice(0, k);
}

/**
 * 每个进程一个（每人一份）。take({ query, viewer, seenKey }) → 「【想起经历过的】…」一段或 ''。
 * embed(texts) 可换（测试用）；默认问记忆服务 /embed。
 */
export function createExperienceRecall(brainDir, { root, host = '127.0.0.1', port = 3210, embed = null, cfg = EXP_RECALL, offeredLog = true } = {}) {
  const store = () => createExperienceStore(brainDir);
  const files = () => [store().paths.log, store().paths.vectors];
  let cache = null; // { stamp, items }
  let feelCache = null; // { stamp, byExp }
  const seen = new Map();
  const feelFile = () => feelPaths(brainDir).log;
  const feelingOf = (id) => {
    try {
      const stamp = mtimeOf(feelFile());

      if (feelCache?.stamp !== stamp) feelCache = { stamp, byExp: new Map(createFeelStore(brainDir).current().map((x) => [x.exp, x])) };

      return feelCache.byExp.get(id) || null;
    } catch { return null; }
  };

  const logOffered = (ids, viewer) => {
    if (!offeredLog) return;

    try { fs.appendFileSync(path.join(brainDir, '经历', '想起经历.jsonl'), `${JSON.stringify({ at: Date.now(), ids, ownerPrivate: Boolean(viewer?.ownerPrivate) })}\n`); } catch { /* 记不上不要紧 */ }
  };

  const load = () => {
    const stamp = files().map(mtimeOf).join('|');

    if (cache?.stamp === stamp) return cache.items;

    const s = store();
    const reader = createScopedReader(brainDir, { root });
    const items = reader.items().map((it) => ({ ...it, vec: s.vectorOf(it) })).filter((it) => it.vec);
    cache = { stamp, items };

    return items;
  };

  const embedDefault = async (texts) => {
    const r = await fetch(`http://${host}:${port}/embed`, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ texts }), signal: AbortSignal.timeout(cfg.timeoutMs),
    });
    const j = await r.json();

    return j?.ok ? j.vectors : null;
  };

  return {
    async take({ query = '', viewer = {}, seenKey = '' } = {}) {
      const q = String(query || '').trim();

      if (!q) return '';

      const items = load();

      if (items.length === 0) return '';

      const vecs = await (embed || embedDefault)([q.slice(0, 512)]);
      const qvec = Array.isArray(vecs?.[0]) ? Float32Array.from(vecs[0]) : null;

      if (!qvec) return '';

      const set = seen.get(seenKey) || new Set();
      const picked = pickExperiences(qvec, items, viewer, set, cfg);

      if (picked.length === 0) return '';

      for (const p of picked) set.add(p.it.id);

      if (set.size > cfg.seenMax) set.delete(set.values().next().value);

      seen.set(seenKey, set);
      logOffered(picked.map((p) => p.it.id), viewer);

      if (seen.size > 200) seen.delete(seen.keys().next().value);

      return `【想起经历过的】（你自己的经历，按这几句话想起来的）\n${picked.map((p) => experienceLine(p.it, p.label, cfg.feel === false ? '' : feelPhrase(feelingOf(p.it.id), cfg))).join('\n')}\n\n`;
    },
    /** 测试 / 页面用：现在读到几条。 */
    size: () => load().length,
  };
}

/** 存档路径（给调用方判断有没有经历库）。 */
export const experienceLogOf = (brainDir) => path.join(brainDir, '经历', '经历.jsonl');
