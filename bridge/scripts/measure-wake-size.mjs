// 量妹妹某个会话里唤醒提示每块平均多少字（2026-11-02 查上下文涨太快用）。用法：node scripts/measure-wake-size.mjs <session-id>
import fs from 'node:fs';
import os from 'node:os';
import { decodeZstdLines } from '../src/chatlog-backfill.js';
const sid = process.argv[2];
const L = decodeZstdLines(fs.readFileSync(`${os.homedir()}/.dsh/sessions/--E-qq-bridge-state-agents--/${sid}/session.v4.jsonl.zstd`));
const tot = {}; let n = 0;
const texts = (o) => { const out = []; const walk = (x) => { if (!x || typeof x !== 'object') return; if (typeof x.text === 'string') out.push(x.text); for (const v of Object.values(x)) walk(v); }; walk(o); return out; };
for (const l of L) {
  let j; try { j = JSON.parse(l); } catch { continue; }
  if (j.type !== 'agent/inbox/spliced' && j.type !== 'user/message') continue;
  for (const t of texts(j.data)) {
    if (!t.startsWith('【当前时间】')) continue;
    n++;
    for (const s of t.split(/(?=【)/)) { const h = (s.match(/^【([^】]{0,14})/) || [, '?'])[1].replace(/\d/g, ''); tot[h] = (tot[h] || 0) + s.length; }
  }
}
console.log('wakes', n);
console.log(Object.entries(tot).sort((a, b) => b[1] - a[1]).slice(0, 18).map(([k, v]) => `${k}:${Math.round(v / n)}`).join('  '));
