// 真人说话的范例（2026-11-10 老大批准，姐妹俩同一份）：别人正跟她说话时，递几句群友平时的短句，只让她感受语气。
// 不列「别说什么」，也不拦消息：禁词表会变提词器（见 workspace/妈妈/口癖/说明.md）。
// 语料是 scripts/build-voice-examples.mjs 挑的，只有句子，没有人名。state/voice-examples/off 存在就整个关掉。
import fs from 'node:fs';
import path from 'node:path';
import { styleHint } from './style-learner.js';

const SLOT_MS = 20 * 60e3; // 同一个会话 20 分钟换一批，不会每句话都变
let cached = { file: '', mtime: 0, lines: [] };

function loadCorpus(root) {
  const dir = path.join(root, 'state', 'voice-examples'), file = path.join(dir, 'corpus.json');

  try {
    if (fs.existsSync(path.join(dir, 'off'))) return [];

    const mtime = fs.statSync(file).mtimeMs;

    if (cached.file !== file || cached.mtime !== mtime) cached = { file, mtime, lines: JSON.parse(fs.readFileSync(file, 'utf8')) };

    return cached.lines;
  } catch { return []; }
}

const bigrams = (t) => { const c = String(t).match(/[一-鿿]/g) || [], s = new Set();

 for (let i = 0; i + 1 < c.length; i++) s.add(c[i] + c[i + 1]);

 return s; };

function hash(s) { let h = 5381;

 for (const c of String(s)) h = (Math.imul(h, 33) + c.codePointAt(0)) >>> 0;

 return h; }

/** 挑 n 句：最多 2 句跟眼下话题沾边，其余按时间段轮换。同样的输入结果一样。 */
export function pickExamples(lines, topic, seed, n = 5) {
  if (!Array.isArray(lines) || lines.length === 0) return [];

  const want = bigrams(topic), start = hash(seed) % lines.length, picked = [];

  if (want.size > 0) {
    const hits = [];

    for (let i = 0; i < lines.length; i++) { const line = lines[(start + i) % lines.length]; let score = 0;

 for (const b of bigrams(line)) if (want.has(b)) score += 1;

 if (score > 0) hits.push([score, line]); }

    hits.sort((a, b) => b[0] - a[0]);

    for (const [, line] of hits.slice(0, 2)) picked.push(line);
  }

  const step = Math.max(1, Math.floor(lines.length / 53) | 1);

  for (let i = 0; picked.length < n && i < lines.length; i++) { const line = lines[(start + i * step) % lines.length];

 if (!picked.includes(line)) picked.push(line); }

  return picked.slice(0, n);
}

/** 叫醒时加的一行；没语料、被关掉就是空串。topic 是对方刚说的话，key 是哪个会话。
 * 2026-12-06 后面再带三条边聊边学到的「什么情况下怎么说」（src/style-learner.js，两人同一份，state/style-learned.off 单独关）。 */
export function voiceExamplesLine(root, { topic = '', key = '', now = Date.now(), n = 5 } = {}) {
  const seed = `${key}|${Math.floor(now / SLOT_MS)}`, about = String(topic).slice(-200);
  const ex = pickExamples(loadCorpus(root), about, seed, n);
  let st = '';

  try { st = styleHint(root, { topic: about, seed, now }); } catch { st = ''; }

  return `${ex.length > 0 ? `[别人平时聊天的样子，感受下语气就好，不用学着说，也不用提起：${ex.join(' ／ ')}]\n` : ''}${st ? `[${st}]\n` : ''}`;
}
