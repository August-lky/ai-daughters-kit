// 睡眠阶段与叫醒阈值（影子）的校准汇总：读两人的 sleep-stages-<who>*.jsonl（当天的 + 按天轮转出来的），打印校准日要看的指标。
// 只读，不改任何文件。用法：node scripts/sleep-stages-report.mjs [--days N]（默认全部）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { summarizeLog } from '../src/sleep-stages.js';
import { bjDay } from '../src/bj-time.js';

const ROOT = fileURLToPath(new URL('..', import.meta.url));
const dirs = { fish: path.join(ROOT, 'state'), sister: path.join(ROOT, 'sister', 'state') };
const argDays = process.argv.indexOf('--days');
const keepDays = argDays > 0 ? Number(process.argv[argDays + 1]) : Infinity;
// 2026-11-10：11-02 老大定转真、判断规则改了，那之前记的「会醒」是旧规则算的（群里闲聊也算会醒），混进来比例全不对。默认只看 11-03 起，要看全部加 --all
const RULE_LIVE_DAY = process.argv.includes('--all') ? '' : '2026-11-03';
const cutoff = Number.isFinite(keepDays) ? bjDay(Date.now() - keepDays * 86_400e3) : RULE_LIVE_DAY; // 跟 r.day 一样按北京真实日子（2026-11-06：原来是 UTC 日子）

function rowsOf(who) {
  const dir = dirs[who];
  const files = fs.existsSync(dir) ? fs.readdirSync(dir).filter((f) => new RegExp(String.raw`^sleep-stages-${who}(\.\d{4}-\d{2}-\d{2}(\.\d+)?)?\.jsonl$`).test(f)) : [];
  const rows = [];

  for (const f of files) {
    for (const line of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!line.trim()) continue;

      try {
        const r = JSON.parse(line);

        if (!cutoff || String(r.day) >= cutoff) rows.push(r);
      } catch { /* 半截的行 */ }
    }
  }

  return rows;
}

const pct = (v) => (v === null || v === undefined ? '—' : `${Math.round(v * 100)}%`);

for (const who of ['fish', 'sister']) {
  const name = who === 'fish' ? '小鲸鱼' : '姐姐';
  const r = summarizeLog(rowsOf(who));

  console.log(`\n===== ${name}：睡着时来过 ${r.stim} 条消息，${r.nights.length} 晚 =====`);

  for (const [src, s] of Object.entries(r.bySrc)) console.log(`  ${src.padEnd(14)} ${String(s.n).padStart(5)} 条　按阶段会醒 ${pct(s.wouldRate)}　实际叫醒 ${pct(s.actualRate)}　一致 ${pct(s.agreeRate)}（不一致 ${s.disagree}）`);

  const o = r.ownerPrivate;

  console.log(`  老大私聊 ${o.n} 条里，按阶段会被「延迟」的 ${o.delayed} 条（${pct(o.delayedRate)}），平均要等 ${o.delayAvgMin ?? '—'} 分钟，最长 ${o.delayMaxMin ?? '—'} 分钟，睡到天亮都不会醒的 ${o.never} 条；不是叫她的（晚安之类，本来就不叫醒）${o.notCall ?? 0} 条`);
  console.log(`  各阶段会醒的比例：${Object.entries(r.byStage).map(([k, g]) => `${k} ${pct(g.wouldRate)}（${g.n} 条）`).join('　') || '—'}`);

  for (const n of r.nights.slice(-7)) console.log(`  ${n.onsetBj} → ${n.endBj}　睡 ${n.sleptMin} 分钟　深睡 ${n.totals?.N3} / REM ${n.totals?.REM}　前半深睡 ${n.firstHalf?.N3} / 后半深睡 ${n.secondHalf?.N3}　收尾：${n.reason}`);
}
