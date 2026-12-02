// 2026-11-27 重启空档里改的两样数据（运行中的进程把状态放在内存里，只能趁停着写）：
//   1. 亲近度按新规则从头重算（replay-bonds.mjs --apply）。
//   2. 两人的「长期缺觉」chronicH 起个头：拿这 7 天身体核心每分钟的睡眠债，按新规则（往欠的觉靠、时间常数 4 天；不欠觉才退，一周剩一半）重放一遍。
// 跑过一次会写 state/.patch-1127-done，再跑不动。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'E:/qq-bridge';
const done = path.join(ROOT, 'state', '.patch-1127-done');

if (fs.existsSync(done)) { console.log('patch-1127 已经做过'); process.exit(0); }

const writeJson = (f, v) => { fs.copyFileSync(f, `${f}.bak-patch-1127`); fs.writeFileSync(`${f}.tmp`, JSON.stringify(v)); fs.renameSync(`${f}.tmp`, f); };

// 1. 亲近度按新规则从头重算（老大「改完记得重置一下亲近度的数值」）：两人全部聊天记录重读一遍，覆盖各自的 亲近.json（原文件留 .bak-replay-1127）
{
  const { execFileSync } = await import('node:child_process');

  console.log(execFileSync(process.execPath, [path.join(ROOT, 'scripts', 'replay-bonds.mjs'), '--apply'], { cwd: ROOT, encoding: 'utf8', timeout: 300e3 }).replace(/\d{6,}/g, '#'));
}

// 2. 长期缺觉
const CHRONIC_RISE_MIN = 4 * 1440, HALF = 7 * 1440;

for (const [who, dir] of [['fish', 'state'], ['sister', 'sister/state']]) {
  const d = path.join(ROOT, dir);
  const re = new RegExp(`^physio-${who}(\\.2026-11-\\d\\d)?\\.jsonl$`);
  const files = fs.readdirSync(d).filter((x) => re.test(x)).sort().slice(-8);
  let chronic = 0, lastT = 0;

  for (const x of files) {
    for (const l of fs.readFileSync(path.join(d, x), 'utf8').split('\n')) {
      if (!l) continue;
      let r;
      try { r = JSON.parse(l); } catch { continue; }
      const t = Date.parse(r.at), debt = Number(r.debt);

      if (!Number.isFinite(t) || !Number.isFinite(debt)) continue;
      const dt = lastT ? Math.min(60, (t - lastT) / 60e3) : 1;

      lastT = t;
      if (dt <= 0) continue;
      if (debt > chronic) chronic += (debt - chronic) * Math.min(1, dt / CHRONIC_RISE_MIN);
      else if (debt <= 1) chronic *= 0.5 ** (dt / HALF);
    }
  }

  const f = path.join(d, `physio-${who}.json`);
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));

  j.body.sleep.chronicH = Math.round(chronic * 100) / 100;
  writeJson(f, j);
  console.log(`${who} 长期缺觉起头 ${j.body.sleep.chronicH} 小时（眼下欠 ${j.body.sleep.debtH.toFixed(1)}）`);
}

fs.writeFileSync(done, new Date().toISOString());
