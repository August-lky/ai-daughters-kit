// 离线试验（2026-12-06 老爹：「我们家的学的太慢了，说话也没别人的有意思」，想要 MaiBot 那种学法）：
// 从外面群聊里按「什么情况下 → 可以怎么说」学说话方式，只学群友，不学她俩、老爹；不记人名。只出报告，不接到她们身上。
// 思路借 MaiBot（GPL-3.0）的「表达学习」，代码和提示词是自己写的。模型用 DeepSeek（不占 Claude 周额度）。
// 用法：node scripts/trial-style-learn.mjs [天数=14] [最多批数=24]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { loadSearchConfig, resolveSearchApiKey } from '../src/web-search.js';
import { ADULT_OUT, TIC_OUT, NOT_PEOPLE } from './build-voice-examples.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DAYS = Number(process.argv[2]) || 14;
const MAX_BATCHES = Number(process.argv[3]) || 24;
const DIRS = [path.join(ROOT, '家/小鲸鱼/聊天记录'), path.join(ROOT, 'sister/聊天记录')];
const LINE = /^- \d\d:\d\d \*\*(.+?)\*\*：(.*)$/;
const SELF = /^(?:小鲸鱼|姐姐|克劳德|克劳德姐姐|妈妈|小克|老爹|老大|爸爸?|爹|主人)$/;
const BATCH = 30, MIN_OTHERS = 10;
// 第二版：别家的 bot（「XX家的鱼」、名字带 ai、句子长又总打句号的）只当上下文不学；粗口、鱼八股学到了也不要
const BOT_NAME = /家的|的鱼|\[ai\]|bot|鱼/i;
const CRUDE = /我草|卧槽|他妈|tmd|ntmd|nmsl|这b|wdf|傻狗|弱智/i;
const stats = new Map();
const isPerson = (who) => {
  const s = stats.get(who);

  return Boolean(s) && !SELF.test(who) && !NOT_PEOPLE.test(who) && !BOT_NAME.test(who) && s.n >= 20 && s.len / s.n <= 18 && s.end / s.n <= 0.25;
};

function countSpeakers(file) {
  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = LINE.exec(raw);

    if (!m) continue;

    const s = stats.get(m[1]) || { n: 0, len: 0, end: 0 }, t = m[2].trim();
    s.n += 1; s.len += t.length;

    if (/[。！？]$/.test(t)) s.end += 1;

    stats.set(m[1], s);
  }
}

/** 一个群一天的记录 → 一批批对话：说话人换成代号，她俩和老爹标「自己人」（只给上下文，不学）。 */
function batchesOf(file) {
  const rows = [];

  for (const raw of fs.readFileSync(file, 'utf8').split(/\r?\n/)) {
    const m = LINE.exec(raw);

    if (m && m[2].trim()) rows.push({ who: m[1], text: m[2].trim().slice(0, 120) });
  }

  const out = [];

  for (let i = 0; i + MIN_OTHERS <= rows.length; i += BATCH) {
    const part = rows.slice(i, i + BATCH);
    const names = new Map();
    const lines = part.map((r, j) => {
      if (!isPerson(r.who)) return `[id:${j}] 自己人：${r.text}`;

      if (!names.has(r.who)) names.set(r.who, `群友${String.fromCodePoint(65 + names.size)}`);

      return `[id:${j}] ${names.get(r.who)}：${r.text}`;
    });

    if (part.filter((r) => isPerson(r.who)).length >= MIN_OTHERS) out.push(lines.join('\n'));
  }

  return out;
}

const PROMPT = (chat) => `下面是一段 QQ 群聊（群友A、群友B……是不同的人；「自己人」是我们自己和别家的机器人，只当上下文，不要学）：

${chat}

从群友的话里总结他们说话的方式：什么情况下，他们会怎么说。
1. 只看文字，不管表情和图片
2. 不要学「自己人」说的话
3. 不写具体人名、群名、具体东西的名字，要的是能换个场合也用得上的说法
4. 有梗、黑话、抽象话的，一定写进去，写清楚这个梗大概什么意思
5. 只按这段聊天里真出现的总结，别自己编

每条写成：情况（不超过 20 字）→ 说法（不超过 20 字，尽量保留原来的句式或词）。一般 3～5 条，最多 8 条；这段聊天要是没什么有意思的说法，可以少写或不写。

只输出 JSON 数组，不要别的：
[{"situation":"…","style":"…","meme":"是梗/黑话就写一句意思，不是就空着","id":"出处那句的 id 数字"}]`;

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

  return { items: a >= 0 && b > a ? JSON.parse(text.slice(a, b + 1)) : [], usage: j.usage || {} };
}

const since = new Date(Date.now() - DAYS * 864e5).toISOString().slice(0, 10);
const files = DIRS.flatMap((d) => (fs.existsSync(d) ? fs.readdirSync(d).map((f) => path.join(d, f)) : []))
  .filter((f) => /群/.test(path.basename(f)) && !/小房子|抖音/.test(path.basename(f)) && path.basename(f).slice(0, 10) >= since);
for (const f of files) countSpeakers(f);

const all = files.flatMap((f) => batchesOf(f).map((chat) => ({ chat, from: path.basename(f, '.md') })));
const step = Math.max(1, all.length / MAX_BATCHES);
const picked = Array.from({ length: Math.min(MAX_BATCHES, all.length) }, (_, i) => all[Math.floor(i * step)]);

const { key } = resolveSearchApiKey(loadSearchConfig(ROOT));

if (!key) throw new Error('没找到 DeepSeek key');

const learned = [];
let tokensIn = 0, tokensOut = 0;

for (const [i, b] of picked.entries()) {
  try {
    const r = await ask(key, PROMPT(b.chat));
    tokensIn += r.usage.input_tokens || 0; tokensOut += r.usage.output_tokens || 0;
    const lines = b.chat.split('\n');

    for (const it of r.items) {
      const src = lines.find((l) => l.startsWith(`[id:${String(it.id).replace(/\D/g, '')}]`)) || '';

      if (it.situation && it.style && src && !/^\[id:\d+\] 自己人/.test(src) && ![ADULT_OUT, TIC_OUT, CRUDE].some((re) => re.test(it.style) || re.test(src))) learned.push({ ...it, from: b.from.replace(/^\d{4}-/, ''), src: src.replace(/^\[id:\d+\] 群友\w：/, '') });
    }

    console.log(`第 ${i + 1}/${picked.length} 批（${b.from}）：${r.items.length} 条`);
  } catch (error) { console.log(`第 ${i + 1} 批没成：${error.message}`); }
}

const out = path.join(ROOT, 'workspace', '妈妈', `表达学习试验-${new Date().toISOString().slice(0, 10)}.json`);
fs.mkdirSync(path.dirname(out), { recursive: true });
fs.writeFileSync(out, JSON.stringify({ days: DAYS, batchesAvailable: all.length, batches: picked.length, tokensIn, tokensOut, learned }, null, 2));
console.log(`近 ${DAYS} 天外面群聊可学 ${all.length} 批，试了 ${picked.length} 批，学到 ${learned.length} 条；输入 ${tokensIn} / 输出 ${tokensOut} token → ${out}`);
