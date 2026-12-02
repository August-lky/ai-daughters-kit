// 判定门真提醒（2026-11-26 老大「其他都接上」；判定门本身见 src/experience-gate.js，每月一回，只记不改她写的字）。
//
// 判定门记下的提醒（<脑子>/经历/判定门.jsonl）原来只进妈妈的报告。现在：叫醒时挑一条还没给她看过的，
// 在家里人跟前（老爹私聊、小房子、姐妹俩之间）递一次，跟在【想起经历过的】后面。递过就记进 判定门已看.json，不再递。
// 只是告诉她「这几件事好像在改变你对 X 的看法」，改不改、怎么改她自己定——程序不改她写的任何字，也不催。
//
// 谁在看：照 experience-scope.js policyFor，按挂的经历里最严的算（抖音朋友私下说的只在老爹私聊递；私聊来的在别处标「私聊里的」）。
// 群里不递（这是她自己心里的事，不在外人跟前冒出来）。太久的（超过 maxAgeDays）不递了，照旧留在文件里。
// 引的那句：她自己写的说「你在「页」里写过」；从经历里算出来的信念（derived）只说「从你的经历里算出来的」，不说成她写的。
import fs from 'node:fs';
import path from 'node:path';
import { maskDigits, writeJsonAtomic } from './experience.js';
import { gatePaths } from './experience-gate.js';
import { createScopedReader, policyFor, scopeOfEvidence } from './experience-scope.js';

export const GATE_REMIND = Object.freeze({ maxAgeDays: 45, maxQuote: 60, maxText: 160 });

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

const clip = (s, n) => { const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim();

  return t.length > n ? `${t.slice(0, n - 1)}…` : t; };

export const shownFileOf = (brainDir) => path.join(gatePaths(brainDir).dir, '判定门已看.json');

/** 判定门.jsonl 里的提醒（同 id 后写的为准）。 */
export function loadReminders(brainDir) {
  const m = new Map();

  try {
    for (const l of fs.readFileSync(gatePaths(brainDir).log, 'utf8').split('\n')) {
      if (!l.trim()) continue;

      try { const j = JSON.parse(l);

        if (j?.id && j.text) m.set(j.id, j); } catch { /* 坏行跳过 */ }
    }
  } catch { /* 还没有 */ }

  return [...m.values()].sort((a, b) => (Number(a.at) || 0) - (Number(b.at) || 0));
}

/** 一条提醒 → 给她看的一段（纯函数）。label 是 policyFor 给的标注。 */
export function reminderText(g, label = '', cfg = GATE_REMIND) {
  const quote = clip(maskDigits(g.quote || ''), cfg.maxQuote);
  const src = quote ? g.derived ? `（这是从你这些日子的经历里算出来的：「${quote}」）` : `（你在「${g.page || '自己写的'}」里写过：「${quote}」）` : '';

  return `【心里冒出来的】${clip(maskDigits(g.text), cfg.maxText)}${src}${label ? `（${label}）` : ''}\n\n`;
}

/**
 * 每人一个。take({ viewer, family, now }) → 一段或 ''。family=false（群里）不递。
 * viewer 同 policyFor（ownerPrivate、session）。递出去就记已看（dry 不记，测试用）。
 */
export function createGateRemind(brainDir, { root, cfg = GATE_REMIND, dry = false } = {}) {
  const shownFile = shownFileOf(brainDir);

  return {
    take({ viewer = {}, family = false, now = Date.now() } = {}) {
      if (!family) return '';

      const list = loadReminders(brainDir);

      if (list.length === 0) return '';

      const shown = readJson(shownFile, {}) || {};
      const latest = Math.max(...list.map((g) => Number(g.at) || 0)); // 只递最新那一回看出来的（同一回的提醒 at 一样）；新的一回出来，旧的就算过去了
      const fresh = list.filter((g) => Number(g.at) === latest && !shown[g.id] && g.shown !== true && now - latest < cfg.maxAgeDays * 86_400e3);

      if (fresh.length === 0) return '';

      let scopeOf = (_g) => ({ level: 'private' }); // 读不到经历时都按私聊算

      try {
        const { scopeById } = createScopedReader(brainDir, { root });
        scopeOf = (g) => scopeOfEvidence((g.evidence || []).map((e) => e?.id || e).filter(Boolean), scopeById);
      } catch { /* 读不到经历：都按私聊算（最严但不拦） */ }

      for (const g of fresh) {
        const p = policyFor(scopeOf(g), viewer);

        if (!p.show) continue;

        if (!dry) {
          shown[g.id] = { at: now, ownerPrivate: Boolean(viewer.ownerPrivate) };

          try { writeJsonAtomic(shownFile, shown); } catch { /* 记不上下回再递一次，不要紧 */ }
        }

        return reminderText(g, p.label, cfg);
      }

      return '';
    },
  };
}
