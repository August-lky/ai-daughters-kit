// 群聊黑话学习的「一次性进程」版（2026-11-05 老大：姐姐那边的群聊也学，跟妹妹同一套）。
//
// 妹妹的接法在 bridge.js（runSlangExtraction / runSlangResearch）：群里每条话进滚动窗口，攒够 extractMinMessages 条、
// 冷却过了，就让学习会话抽候选；同一个词出现到 2 / 4 / 8 次，再联网考究它的意思。规则、提示词、存法全在 src/slang-learner.js。
// 姐姐没有 DSH 会话，这里把「问模型」做成可注入的 ask(prompt) / research(prompt)（sister.mjs 用她自己账号的 Haiku 一次性进程），
// 其余照搬：同一份抽取提示、同一个阈值、同一个文件格式。词库存她自己那份（sister/state/slang.json），妹妹那份只读不写——
// 桥接进程把整库放在内存里、整文件回写，两边写同一个文件会互相盖掉。
//
// 给她看的黑话表（block）：她学的 + 妹妹学的合在一起。妹妹那边「确认」要老大在控制台点（11-05 看：2000 条里 0 条确认、127 条查过意思），
// 所以这里查过意思、考究时确认过的（meaning 有、lastInferenceCount > 0）也算，标题照实写「查过意思的」。

import fs from 'node:fs';
import {
  loadSlang, saveSlang, upsertSlangEntry, buildExtractionPrompt, buildResearchPrompt, parseExtractionJson, parseResearchJson, SLANG_STATUS
} from './slang-learner.js';

const clean = (s) => String(s ?? '').replaceAll(/\[CQ:/gi, '[CQ：').replaceAll(/[<>]/g, '').replaceAll(/\s+/g, ' ').trim();

/** 合并几份词库：同一个词次数相加，解释取有的那份（自己的优先）。 */
export function mergeSlangStores(...lists) {
  const map = new Map();

  for (const list of lists) {
    for (const e of Array.isArray(list) ? list : []) {
      if (!e?.content || e.status === SLANG_STATUS.REJECTED) continue;

      const had = map.get(e.content);

      if (!had) { map.set(e.content, { ...e, count: Number(e.count) || 0 }); continue; }

      had.count += Number(e.count) || 0;

      if (!had.meaning && e.meaning) Object.assign(had, { meaning: e.meaning, usage: e.usage, example: e.example, lastInferenceCount: e.lastInferenceCount });
      if (e.status === SLANG_STATUS.CONFIRMED) had.status = SLANG_STATUS.CONFIRMED;
    }
  }

  return [...map.values()];
}

/** 能给她看的：确认过的，或者考究时确认了意思的。按出现次数排，最多 max 条。 */
export function knownSlang(entries, max = 8) {
  return (entries || [])
    .filter((e) => e?.content && e.meaning && e.status !== SLANG_STATUS.REJECTED && (e.status === SLANG_STATUS.CONFIRMED || Number(e.lastInferenceCount) > 0))
    .sort((a, b) => (Number(b.count) || 0) - (Number(a.count) || 0))
    .slice(0, Math.max(1, Math.min(30, Number(max) || 8)));
}

/** 黑话表正文；一条都没有返回 ''。 */
export function slangBlockText(entries, max = 8) {
  const list = knownSlang(entries, max);

  if (list.length === 0) return '';

  const lines = list.map((e) => `- ${clean(e.content)}：${clean(e.meaning)}${e.usage ? `（${clean(e.usage).slice(0, 60)}）` : ''}`);

  return `[群里常见的说法（群里出现过、查过意思的；知道就好，用不用、学不学你自己定）]\n${lines.join('\n')}\n`;
}

/**
 * file：她自己的词库；also：只读的别的词库（妹妹的 state/slang.json）。
 * ask(prompt) → 模型输出文字（抽候选）；research(prompt) → 模型输出文字（联网考究）。都可以抛错，抛了就下次再来。
 */
export function createSlangLoop({ file, also = [], ask, research, cfg = {}, now = Date.now, log = () => {} } = {}) {
  let entries = [];
  let writable = true;

  try { entries = loadSlang(file, { onCorrupt: (m) => log(`⚠️ ${m}`) }); } catch (error) { writable = false; log(`⚠️ 黑话库读不了，这次只学不存：${error?.message ?? error}`); }

  const windows = new Map();
  const cooldowns = new Map();
  const researching = new Set();
  let chain = Promise.resolve();
  const min = () => Math.max(1, Number(cfg.extractMinMessages ?? 10));
  const thresholds = () => (Array.isArray(cfg.inferenceThresholds) ? cfg.inferenceThresholds.map(Number).filter(Boolean) : [2, 4, 8]);
  const save = () => { if (writable) try { entries = saveSlang(file, entries).entries; } catch (error) { log(`⚠️ 黑话库没存上：${error?.message ?? error}`); } };

  const queue = (fn) => { chain = chain.then(fn).catch((error) => log(`黑话学习出错：${error?.message ?? error}`));

 return chain; };

  async function runResearch(targets) {
    targets = targets.filter((e) => !researching.has(e.content));

    if (targets.length === 0 || typeof research !== 'function') return;

    for (const e of targets) researching.add(e.content);

    try {
      const results = parseResearchJson(await research(buildResearchPrompt(targets)));
      let n = 0;

      for (const r of results) {
        const entry = entries.find((e) => e.content === r.content);

        if (!entry || r.confirmed !== true) continue; // 没确认的留着，下回再查（跟妹妹一样）

        Object.assign(entry, { meaning: r.meaning || entry.meaning, usage: r.usage || entry.usage, example: r.example || entry.example, risk: r.risk || entry.risk, lastInferenceCount: entry.count, updatedAt: new Date(now()).toISOString() });

        if (r.sources?.length) entry.sources = r.sources;

        n += 1;
      }

      save();
      log(`黑话考究：${targets.length} 个里确认了 ${n} 个`);
    } finally { for (const e of targets) researching.delete(e.content); }
  }

  async function runExtraction(key) {
    const messages = windows.get(key) ?? [];

    if (messages.length < min() || typeof ask !== 'function') return;

    const items = parseExtractionJson(await ask(buildExtractionPrompt(messages)));
    windows.set(key, (windows.get(key) ?? []).slice(messages.length));
    const due = [];
    const seen = new Set();

    for (const item of items) {
      if (seen.has(item.content) || item.content.length > 50) continue;

      seen.add(item.content);
      const idx = Number(item.source_id) - 1;
      const src = Number.isInteger(idx) && idx >= 0 && idx < messages.length ? messages[idx] : null;
      const evidence = src ? [{ key, sender: src.sender, text: src.text, time: src.time }] : [];
      const r = upsertSlangEntry(entries, item.content, { evidence, countIncrement: 1 });

      if (r.entry && r.entry.status === SLANG_STATUS.CANDIDATE && thresholds().includes(r.entry.count) && r.entry.count > (Number(r.entry.lastInferenceCount) || 0)) due.push(r.entry);
    }

    if (items.length > 0) save();

    log(`黑话抽取：${key} ${items.length} 个候选`);

    if (due.length > 0 && cfg.autoResearch !== false) await runResearch(due);
  }

  return {
    /** 群里一条话进窗口；够数、冷却过了就排一次抽取。返回这次有没有排上（测试用）。 */
    feed(key, sender, text) {
      if (cfg.enabled === false || !key) return false;

      const t = String(text ?? '').trim();

      if (!t || t.startsWith('/') || /进入角色扮演|退出角色扮演|切换角色|设置角色|改角色|换角色/.test(t)) return false;
      if (!windows.has(key)) windows.set(key, []);

      const win = windows.get(key);
      win.push({ sender: String(sender || '未知'), text: t.slice(0, 200), time: now() });

      if (win.length > 80) win.splice(0, win.length - 80);
      if (win.length < min() || (cooldowns.has(key) && now() - cooldowns.get(key) < Number(cfg.extractCooldownMs ?? 300_000))) return false;

      cooldowns.set(key, now());
      queue(() => runExtraction(key));

      return true;
    },
    /** 等排着的学完（测试 / 退出前用）。 */
    idle: () => chain,
    entries: () => entries,
    /** 她学的 + 别的词库（只读）合并后的黑话表正文。 */
    block(max = cfg.injectMax ?? 8) {
      const others = also.map((f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return []; } });

      return slangBlockText(mergeSlangStores(entries, ...others), max);
    }
  };
}
