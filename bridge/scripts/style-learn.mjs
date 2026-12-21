// 边聊边学「什么情况下，群友会怎么说」（2026-12-06，说明见 src/style-learner.js 开头）。姐姐进程每小时跑一次。
// 只读外面群聊（不含小房子、抖音）最近三天的新消息，接着上回读到的行往下读；模型用 DeepSeek flash（不占 Claude 周额度）。
// 用法：node scripts/style-learn.mjs [这回最多几批=40]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSearchConfig, resolveSearchApiKey } from '../src/web-search.js';
import { STYLE_FILE, LEARN_PROMPT, REVIEW_PROMPT, speakerStats, isPerson, batchesFrom, keepLearned, mergeLearned, unreviewed, applyReview } from '../src/style-learner.js';
import { TIC_OUT, NOT_PEOPLE } from './build-voice-examples.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MAX_BATCHES = Number(process.argv[2]) || 40;
const DIRS = [path.join(ROOT, '家/小鲸鱼/聊天记录'), path.join(ROOT, 'sister/聊天记录')];
const skew = Number(process.env.BJ_TIME_SKEW_MS) || 0;
const now = Date.now() - skew;
const dayOf = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);

async function ask(key, prompt) {
  const res = await fetch('https://api.deepseek.com/anthropic/v1/messages', {
    method: 'POST',
    headers: { 'x-api-key': key, authorization: `Bearer ${key}`, 'anthropic-version': '2023-06-01', 'content-type': 'application/json' },
    body: JSON.stringify({ model: 'deepseek-v4-flash', max_tokens: 1500, thinking: { type: 'disabled' }, messages: [{ role: 'user', content: prompt }] }),
    signal: AbortSignal.timeout(90e3),
  });

  if (!res.ok) throw new Error(`DeepSeek HTTP ${res.status}`);

  const j = await res.json();
  const text = (j.content || []).filter((c) => c.type === 'text').map((c) => c.text).join('');
  const a = text.indexOf('['), b = text.lastIndexOf(']');

  return a >= 0 && b > a ? JSON.parse(text.slice(a, b + 1)) : [];
}

/** 外面的群聊文件：同一个群两边都记了的，取行多的那份（别学两遍）。 */
function groupFiles(sinceDay) {
  const best = new Map();

  for (const dir of DIRS) {
    if (!fs.existsSync(dir)) continue;

    for (const name of fs.readdirSync(dir)) {
      if (!name.endsWith('.md') || !/群/.test(name) || /小房子|抖音/.test(name) || name.slice(0, 10) < sinceDay) continue;

      const file = path.join(dir, name), size = fs.statSync(file).size;

      if (!best.has(name) || best.get(name).size < size) best.set(name, { file, size });
    }
  }

  return [...best.entries()].sort(([a], [b]) => a.localeCompare(b)).map(([name, { file }]) => ({ name, file }));
}

const file = STYLE_FILE(ROOT);
let db = { cursor: {}, items: [] };

try { db = { cursor: {}, items: [], ...JSON.parse(fs.readFileSync(file, 'utf8')) }; } catch { /* 第一次 */ }

const stats = speakerStats(groupFiles(dayOf(now - 14 * 864e5)).map((f) => fs.readFileSync(f.file, 'utf8')));
const person = (who) => isPerson(stats, who, NOT_PEOPLE);
const todo = [];

for (const f of groupFiles(dayOf(now - 3 * 864e5))) {
  for (const b of batchesFrom(fs.readFileSync(f.file, 'utf8'), Number(db.cursor[f.name]) || 0, person)) todo.push({ ...b, name: f.name });
}

const { key } = resolveSearchApiKey(loadSearchConfig(ROOT));

if (!key) { console.log('[学说法] 没找到 DeepSeek key，这回不学'); process.exit(0); }

let done = 0, got = 0, failed = 0;

for (const b of todo.slice(0, MAX_BATCHES)) {
  if (b.chat) {
    try {
      const kept = keepLearned(await ask(key, LEARN_PROMPT(b.chat)), b.chat, [TIC_OUT]);
      db = mergeLearned(db, kept, now);
      got += kept.length;
    } catch (error) { failed += 1; console.log(`[学说法] ${b.name} 这批没成：${error.message}`); if (failed >= 3) break; continue; }
  }

  db.cursor[b.name] = b.upto;
  done += 1;
}

// 第二道：新学到的再挑一遍，挑中的才给她们（一回最多挑 MAX_REVIEW 轮，每轮 40 条）
const MAX_REVIEW = Number(process.argv[3]) || 6;
let reviewed = 0, passed = 0;

for (let r = 0; r < MAX_REVIEW; r++) {
  const list = unreviewed(db, 40);

  if (list.length === 0) break;

  try {
    applyReview(list, await ask(key, REVIEW_PROMPT(list)));
    reviewed += list.length; passed += list.filter((x) => x.ok).length;
  } catch (error) { console.log(`[学说法] 挑的时候没成：${error.message}`); break; }
}

// 三天前的游标用不着了
const keepFrom = dayOf(now - 4 * 864e5);
db.cursor = Object.fromEntries(Object.entries(db.cursor).filter(([name]) => name.slice(0, 10) >= keepFrom));
fs.mkdirSync(path.dirname(file), { recursive: true });
fs.writeFileSync(`${file}.tmp`, JSON.stringify(db, null, 1));
fs.renameSync(`${file}.tmp`, file);
console.log(`[学说法] 这回读了 ${done} 批（还剩 ${Math.max(0, todo.length - done)} 批），留下 ${got} 条；挑了 ${reviewed} 条、选中 ${passed} 条；库里 ${db.items.length} 条，能给她们的 ${db.items.filter((x) => x.ok).length} 条`);
