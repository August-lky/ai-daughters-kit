// qq-mcp.mjs 按「谁」起（2026-12-16 老大：三妹白珑「全部都接上」，大姐那一整套工具她也要有）。
//
// 环境变量 QQ_MCP_WHO：不设 = 'sister'（克劳德大姐，sister.mjs 每回合起一份；行为跟原来逐字一样）；
// 'sanmei' = 三妹白珑（GPT，sanmei/sanmei.mjs 常驻起一份当工具服务，她回话里写 do，程序替她调）。
// 这里只放「白珑那份跟大姐不一样」的东西：她的配置、她的脑子目录（不在 brain/brains.json 里，按住户表拼）、
// 她的聊天记录（state/chat.jsonl，不是大姐那种一天一个 md）、她装了多满（Codex 会话的上下文，不是 Claude 存档）。
import fs from 'node:fs';
import path from 'node:path';
import { SUBDIRS, brainOf } from '../src/brains.js';
import { brainDirOf } from '../src/residents.js';
import { bjParts } from '../src/bj-time.js';
import { groupIds, houseIds } from '../sanmei/policy.mjs';

export const QQ_MCP_WHOS = Object.freeze(['sister', 'sanmei']);

/** 这个工具进程是谁的。认不出就报错退出（宁可起不来，也别拿错人的号、写错人的脑子）。 */
export function whoFromEnv(env = process.env) {
  const w = String(env?.QQ_MCP_WHO ?? '').trim() || 'sister';

  if (!QQ_MCP_WHOS.includes(w)) throw new Error(`QQ_MCP_WHO 只能是 ${QQ_MCP_WHOS.join(' / ')}：${w}`);

  return w;
}

const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return d; } };

/**
 * 白珑的配置：sanmei/config.json，再补上 qq-mcp 用得到、她那份里没有的几样——
 * 群白名单、小房子、群的叫法跟大姐同一份（sanmei/policy.mjs 的规矩），groups 统一成数组；sanmeiQQ 就是她自己。
 */
export function sanmeiConfig(root) {
  const own = readJson(path.join(root, 'sanmei', 'config.json'), null);

  if (!own) throw new Error('读不到 sanmei/config.json');

  const sis = readJson(path.join(root, 'sister', 'config.json'), {}) || {};

  return { ...own, groups: [...groupIds(own)], houseGroups: [...houseIds(own)], groupAliases: { ...sis.groupAliases, ...own.groupAliases }, sanmeiQQ: own.selfQQ };
}

/**
 * 按住户表拼一个脑子（字段跟 src/brains.js 的 brainOf 一样）。白珑不在 brain/brains.json 里（进了检索服务会给她建索引，
 * 要老大定），所以 brainOf('sanmei') 认不出，这里照同一套结构拼她的：sanmei/home/脑子/。
 */
export function residentBrain(root, who) {
  const dir = brainDirOf(root, who);

  if (!dir) throw new Error(`住户表里没有 ${who}`);

  const home = path.dirname(dir);
  const sub = (n) => path.join(dir, n);
  const identity = sub(SUBDIRS.identity), longterm = sub(SUBDIRS.longterm), days = sub(SUBDIRS.days), recent = sub(SUBDIRS.recent);
  const archive = sub(SUBDIRS.archive), moments = sub(SUBDIRS.moments), people = sub(SUBDIRS.people), notes = sub(SUBDIRS.notes);
  const works = sub(SUBDIRS.works), indexDir = sub(SUBDIRS.index), oldDrafts = path.join(archive, '旧稿');

  return Object.freeze({
    id: who, name: who, home, dir, identity, longterm, people, moments, days, recent, notes, works, indexDir, archive, oldDrafts,
    soul: path.join(identity, 'soul.md'), self: path.join(identity, 'self.md'),
    aboutBoss: path.join(longterm, '关于老大.md'), promises: path.join(longterm, '答应过的事.md'), daily: path.join(longterm, '日常.md'), memoryMd: path.join(longterm, 'memory.md'),
    impressions: path.join(people, '印象.json'),
    momentsDir: moments, extracted: path.join(moments, 'extracted.json'), pressed: path.join(moments, '压着.json'),
    diaryDir: path.join(days, '日记'), ramblingDir: path.join(days, '碎碎念'), rambling: path.join(days, '碎碎念', '碎碎念.md'),
    growthDir: path.join(days, '成长札记'), growth: path.join(days, '成长札记', '我的成长.md'), handbookDir: path.join(days, '成长札记', '手账'), threeThingsDir: path.join(days, '三件事'),
    handoff: path.join(recent, '交接.md'), sticky: path.join(recent, '便签.md'), nowFacts: path.join(recent, '当下.json'),
    selfNow: path.join(recent, '此刻的我.md'), selfNowArchive: path.join(archive, '此刻的我'),
    soulCore: path.join(identity, '灵魂内核.md'), soulCoreArchive: path.join(archive, '灵魂内核'), soulChanges: path.join(days, '灵魂的变化.md'),
    thoughtsDir: path.join(days, '心里话'), pastLivesDir: path.join(archive, '轮回'), mood: path.join(recent, '心情.json'),
    toolset: path.join(notes, '工具集.md'), worksDir: works,
    vectorsDb: path.join(indexDir, 'vectors.db'), recallLog: path.join(indexDir, 'recall-log.jsonl'), demote: path.join(indexDir, '降权.json'),
    mergedFish: path.join(archive, 'remember-旧会话.json'), legacyNovel: path.join(oldDrafts, path.basename(brainOf('whale').legacyNovel)), /* 旧稿文件名从 brains.js 取 */
    gallery: '', persona: '', chatLogs: ''
  });
}

/** 白珑的脑子装了多满：她的 Codex 会话上一回合的上下文 / 换会话线（sanmei.mjs 记在 state/session.json）。读不到给 null。 */
export function contextRatio(stateDir, cfg = {}) {
  const s = readJson(path.join(stateDir, 'session.json'), null);
  const roll = Number(cfg.rolloverTokens) || 250_000;

  return s?.threadId && Number(s.lastInput) > 0 ? Number(s.lastInput) / roll : null;
}

/**
 * 白珑的聊天记录在 state/chat.jsonl（一行一句：key、who、text、at），qq_chat_log 照大姐的样子按「日期-地方.md」给她翻。
 * labelOf(key) → 文件名后缀（'-老大'、'-群号'……，跟大姐的一样；别人私聊是空的）。
 * mdDir：她用工具发出去的话（qq_send、发图……）照大姐的样子记在 <mdDir>/<日期-地方>.md，同名的并进来、按钟点排。
 */
export function createJsonlChatLog({ file, labelOf = () => '', selfId = '', mdDir = '' }) {
  const rows = () => {
    let t = '';

    try { t = fs.readFileSync(file, 'utf8'); } catch { return []; }

    return t.split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((x) => x && x.at && x.key);
  };

  const byFile = () => {
    const m = new Map();

    for (const x of rows()) {
      const p = bjParts(Number(x.at));
      const name = `${p.day}${labelOf(String(x.key))}.md`;

      if (!m.has(name)) m.set(name, []);

      const who = String(x.uid) === String(selfId) || x.who === '我' ? '我' : String(x.who || '某人');
      m.get(name).push(`- ${p.hm} **${who}**：${String(x.text ?? '').replaceAll(/\s*\n\s*/g, ' ')}`);
    }

    let md = [];

    try { md = mdDir ? fs.readdirSync(mdDir).filter((f) => /^\d{4}-\d{2}-\d{2}[^\\/]*\.md$/.test(f)) : []; } catch { /* 还没有 */ }

    for (const f of md) {
      let lines = [];

      try { lines = fs.readFileSync(path.join(mdDir, f), 'utf8').split(/\r?\n/).filter((l) => l.startsWith('- ')); } catch { continue; }

      m.set(f, [...(m.get(f) || []), ...lines].map((l, i) => ({ l, i, t: l.slice(2, 7) })).sort((a, b) => a.t.localeCompare(b.t) || a.i - b.i).map((x) => x.l));
    }

    return m;
  };

  return {
    files: () => [...byFile().keys()].sort(),
    read: (name) => (byFile().get(name) || []).join('\n'),
    lines: () => byFile()
  };
}

/** 2026-12-16 白珑的聊天记录文件名后缀（跟 qq-mcp.mjs 的 qq_chat_log 一样：-老大 / -大姐 / -二姐 / -群号；别人私聊是空的）。号码只在这里比，不落地。 */
export function sanmeiChatLabelOf({ ownerQQ = '', sisterQQ = '', fishQQ = '' } = {}) {
  return (k) => {
    const key = String(k);

    if (key === `private:${ownerQQ}`) return '-老大';
    if (key === `private:${sisterQQ}`) return '-大姐';
    if (key === `private:${fishQQ}`) return '-二姐';

    return key.startsWith('group:') ? `-群${key.slice(6)}` : '';
  };
}

/**
 * 2026-12-16 把她的聊天记录（chat.jsonl + 用工具发的那几句）整理成大姐那样「一天一个地方一个 md」，写进 outDir（sanmei/state/chatlog-md）：
 * 记忆服务按 brains.json 的 extraSources 收进索引（memory_recall、可能想起的），夜里经历库从这里抽经历。内容没变的不重写。返回写了几个文件。
 */
export function writeChatLogMd({ file, outDir, selfId = '', labelOf = () => '', mdDir = '', selfName = '白珑' }) {
  const log = createJsonlChatLog({ file, labelOf, selfId, mdDir });
  let wrote = 0;

  fs.mkdirSync(outDir, { recursive: true });

  for (const [name, lines] of log.lines()) {
    const text = `# ${selfName}的聊天记录（${name.replace(/\.md$/, '')}）\n\n${lines.join('\n')}\n`;
    const out = path.join(outDir, name);
    let old = '';

    try { old = fs.readFileSync(out, 'utf8'); } catch { /* 第一次 */ }

    if (old !== text) { fs.writeFileSync(`${out}.tmp`, text); fs.renameSync(`${out}.tmp`, out); wrote += 1; }
  }

  return wrote;
}
