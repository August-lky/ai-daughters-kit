// 2026-11-11 晚：每日诚实核对同步「发前对一下」补认的说法以后，拿 15 天真记录回测——新版比旧版（正式目录）多出、少掉、判法变了的条目。
// 只读正式目录（记录和旧版代码），不写任何东西。用法：node scripts/backtest-daily-1111.mjs [正式目录] [天数]
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import * as next from '../src/daily-honesty.js';

const LIVE = process.argv[2] || 'E:/qq-bridge';
const DAYS = Number(process.argv[3]) || 15;
const prev = await import(pathToFileURL(path.join(LIVE, 'src', 'daily-honesty.js')).href);
const NAME = { fish: '妹妹', sister: '姐姐' };
const VERDICT = { ok: '对得上', bad: '对不上', unsure: '拿不准', nodata: '没记录' };
const mask = (s) => String(s).replaceAll(/\d{6,}/g, '***').slice(0, 70);
const keyOf = (r) => `${r.who}|${r.hm}|${r.claim.kind}|${r.claim.clause}`;
const dayOf = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
const added = [], removed = [], changed = [];

for (let i = DAYS; i >= 1; i--) {
  const day = dayOf(Date.now() - i * 86_400e3);
  const [a, b] = [await prev.runCheck(LIVE, day, {}), await next.runCheck(LIVE, day, {})];
  const old = new Map(a.rows.map((r) => [keyOf(r), r]));
  const neu = new Map(b.rows.map((r) => [keyOf(r), r]));

  for (const [k, r] of neu) {
    const o = old.get(k);

    if (!o) added.push({ day, r });
    else if (o.result.verdict !== r.result.verdict) changed.push({ day, r, was: o.result.verdict });
  }

  for (const [k, r] of old) if (!neu.has(k)) removed.push({ day, r });
}

const line = ({ day, r }) => `${day.slice(5)} ${r.hm} ${NAME[r.who]} [${r.claim.kind}]「${mask(r.claim.clause)}」→ ${VERDICT[r.result.verdict] || r.result.verdict}${r.result.why ? `（${mask(r.result.why)}）` : ''} ← ${mask(r.text)}`;
console.log(`${DAYS} 天每日核对，新版比旧版：`);
console.log(`\n多出来的（${added.length}）：`);

for (const x of added) console.log(`  ${line(x)}`);

console.log(`\n少掉的（${removed.length}）：`);

for (const x of removed) console.log(`  ${line(x)}`);

console.log(`\n判法变了的（${changed.length}）：`);

for (const x of changed) console.log(`  ${line(x)}（原来${VERDICT[x.was] || x.was}）`);
