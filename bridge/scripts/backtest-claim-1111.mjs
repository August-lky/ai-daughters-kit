// 2026-11-11 傍晚：「发前对一下」补说法以后，拿 15 天真聊天回测——同样的假状态下，新版比旧版（正式目录）多拦 / 少拦了哪些句子。
// 只读正式目录的聊天记录和旧版代码，写全在临时目录。用法：node scripts/backtest-claim-1111.mjs [正式目录] [天数]
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { claimIssues as newIssues } from '../src/claim-check.js';

const LIVE = process.argv[2] || 'E:/qq-bridge';
const DAYS = Number(process.argv[3]) || 15;
const { claimIssues: oldIssues } = await import(pathToFileURL(path.join(LIVE, 'src', 'claim-check.js')).href);
const HOME = path.join('共享', '家');

/** 假的家：两人在哪、睡没睡。 */
function fakeRoot({ fish, sister, asleep }) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'bt-claim-'));
  fs.mkdirSync(path.join(root, HOME), { recursive: true });
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  fs.mkdirSync(path.join(root, 'sister', 'state'), { recursive: true });
  const at = Date.now();

  for (const [w, room] of [['fish', fish], ['sister', sister]]) fs.writeFileSync(path.join(root, HOME, `在哪-${w}.json`), JSON.stringify({ who: w, room, doing: asleep ? 'sleep' : 'idle', text: '待着', at, since: at - 3600e3 }));

  fs.writeFileSync(path.join(root, 'state', 'sleep-state.json'), JSON.stringify(asleep ? { sleeping: true, until: at + 8 * 3600e3 } : { sleeping: false }));
  fs.writeFileSync(path.join(root, 'sister', 'state', 'sister-state.json'), JSON.stringify(asleep ? { sleep: { until: at + 8 * 3600e3 } } : {}));
  fs.writeFileSync(path.join(root, HOME, '触碰.jsonl'), '');

  return root;
}

const roots = [fakeRoot({ fish: 'beach', sister: 'watchRoom', asleep: false }), fakeRoot({ fish: 'beach', sister: 'watchRoom', asleep: true })];
const since = new Date(Date.now() - DAYS * 86_400e3).toISOString().slice(0, 10);
const LOGS = { fish: { dir: ['家', '小鲸鱼', '聊天记录'], self: '小鲸鱼' }, sister: { dir: ['sister', '聊天记录'], self: '姐姐' } };
const added = [], removed = [];
let lines = 0;

for (const [who, c] of Object.entries(LOGS)) {
  const dir = path.join(LIVE, ...c.dir);

  for (const f of fs.readdirSync(dir).filter((x) => x.endsWith('.md') && x.slice(0, 10) >= since)) {
    for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      const m = /^- (\d{2}:\d{2}) \*\*(.+?)\*\*[：:](.*)$/.exec(l.trim());

      if (!m || m[2] !== c.self) continue;

      lines++;
      const key = (x) => `${x.kind}|${x.clause}`;

      for (const root of roots) {
        const a = new Set(oldIssues(m[3], who, root).map(key)), b = newIssues(m[3], who, root);

        for (const x of b) if (!a.has(key(x))) added.push({ who, f: f.slice(0, -3), hm: m[1], kind: x.kind, clause: x.clause, text: m[3].slice(0, 60) });
        for (const k of a) if (!b.some((x) => key(x) === k)) removed.push({ who, f: f.slice(0, -3), hm: m[1], k, text: m[3].slice(0, 60) });
      }
    }
  }
}

for (const r of roots) fs.rmSync(r, { recursive: true, force: true });

const uniq = (arr) => [...new Map(arr.map((x) => [`${x.who}|${x.f}|${x.hm}|${x.kind || x.k}|${x.clause || ''}`, x])).values()];
const A = uniq(added), R = uniq(removed);
console.log(`${DAYS} 天，她们自己说的 ${lines} 句`);
console.log(`\n新版多认出来的（${A.length}）：`);

for (const x of A) console.log(`  [${x.kind}] ${x.who === 'fish' ? '妹妹' : '姐姐'} ${x.f.replace(/^\d{4}-/, '')} ${x.hm}「${x.clause}」 ← ${x.text}`);

console.log(`\n新版不再认的（${R.length}）：`);

for (const x of R) console.log(`  ${x.who === 'fish' ? '妹妹' : '姐姐'} ${x.f.replace(/^\d{4}-/, '')} ${x.hm} ${x.k} ← ${x.text}`);
