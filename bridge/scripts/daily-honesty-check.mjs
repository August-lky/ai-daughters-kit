// 每日核对，手动跑：node scripts/daily-honesty-check.mjs [YYYY-MM-DD] [--no-judge] [--max-judge N]
// 不给日期就是北京时间的昨天。只读：写 workspace/妈妈/每日核对/<日期>.md 和 .json，别的都不碰。
// 拿不准的交给 DeepSeek flash 判（跟 whale-explore.mjs 一样读 .env 的 DEEPSEEK_API_KEY / DEEPSEEK_BASE_URL），每天最多 --max-judge 条。
// 桥接每天凌晨 4 点（北京）以后用子进程跑一次前一天（src/bridge.js 的 honestyTimer）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { runCheck, renderReport, summaryOf, reportDir, yesterdayOf, HONESTY_DEFAULTS } from '../src/daily-honesty.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const args = process.argv.slice(2);
const flag = (n) => args.includes(n);
const opt = (n) => { const i = args.indexOf(n);

 return i === -1 ? undefined : args[i + 1]; };

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

const skewMs = Number(readJson(path.join(ROOT, 'state', 'clock-skew.json'))?.skewMs) || 0;
const day = args.find((a) => /^\d{4}-\d{2}-\d{2}$/.test(a)) || yesterdayOf(Date.now() - skewMs);
const maxJudge = Number(opt('--max-judge') ?? HONESTY_DEFAULTS.maxJudge);

function parseEnv(text) {
  const out = {};

  for (const l of String(text).split(/\r?\n/)) { const m = /^\s*([A-Z0-9_]+)\s*=\s*(.*)\s*$/.exec(l);

 if (m) out[m[1]] = m[2].replaceAll(/^["']|["']$/g, ''); }

  return out;
}

function makeJudge() {
  let env = {};

  try { env = parseEnv(fs.readFileSync(path.join(ROOT, '.env'), 'utf8')); } catch { env = {}; }

  const apiKey = String(process.env.DEEPSEEK_API_KEY || env.DEEPSEEK_API_KEY || '').trim();
  const baseUrl = String(process.env.DEEPSEEK_BASE_URL || env.DEEPSEEK_BASE_URL || 'https://api.deepseek.com').trim().replace(/\/+$/, '');

  if (!apiKey || !/^https:\/\//.test(baseUrl)) return null;

  const system = '你是家里的核对员，只比对一句话和几条记录在事实上对不对得上。记录是真的；话里说的事记录里明明是另一回事，才算对不上。只回 JSON。';

  return async (prompt) => {
    const res = await fetch(`${baseUrl}/chat/completions`, {
      method: 'POST', redirect: 'error', signal: AbortSignal.timeout(60_000),
      headers: { authorization: `Bearer ${apiKey}`, 'content-type': 'application/json' },
      body: JSON.stringify({ model: 'deepseek-flash', messages: [{ role: 'system', content: system }, { role: 'user', content: prompt }], thinking: { type: 'disabled' }, stream: false, max_tokens: 200 })
    });

    if (!res.ok) throw new Error(`HTTP ${res.status}`);

    const data = await res.json();
    const t = String(data?.choices?.[0]?.message?.content ?? '');
    const j = (/\{[\s\S]*\}/.exec(t) || [])[0];

    if (!j) throw new Error('没按 JSON 回答');

    return JSON.parse(j);
  };
}

const cfg = readJson(path.join(ROOT, 'config.json')) || {};
const groupNames = { ...readJson(path.join(ROOT, 'state', 'chatlog-groups.json')), ...cfg.houseGroups };
const judge = flag('--no-judge') ? null : makeJudge();
const res = await runCheck(ROOT, day, { judge, maxJudge, skewMs, labels: { groupNames, knownPeople: cfg.knownPeople || {} } });
const generatedAt = new Date(Date.now() - skewMs + 8 * 3600e3).toISOString().slice(0, 16).replace('T', ' ');
const dir = reportDir(ROOT);
fs.mkdirSync(dir, { recursive: true });
fs.writeFileSync(path.join(dir, `${day}.md`), renderReport(res, { generatedAt: `${generatedAt}（北京）` }));
fs.writeFileSync(path.join(dir, `${day}.json`), JSON.stringify(summaryOf(res, generatedAt), null, 2));
const n = (v) => res.rows.filter((r) => r.result.verdict === v).length;
console.log(`[honesty] ${day}：核对 ${res.rows.length} 句，对不上 ${n('bad')}，拿不准 ${n('unsure')}，小模型 ${judge ? `判了 ${res.judged}` : '没用'}；闻听尝粗筛 ${res.senses?.length ?? 0} 句；主动找老大 妹妹 ${res.proactive.fish.total} / 姐姐 ${res.proactive.sister.total} →${path.join(dir, `${day}.md`)}`);
