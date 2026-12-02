// 2026-11-28 生活日常那批的起头（停着的空档跑一次，跑过写 state/.patch-1128-life-done）：
//  ① 冷冻室里原来就放着的生鲜（妹妹挪进去的土鸡、猪里脊）：挪的时候保质期没跟着变，按「现在还剩几天 × 10」补上（已经坏了的不动）；
//  ② 打扫：每间屋当三天前扫过建档。
import fs from 'node:fs';
import path from 'node:path';
import { seedChores } from '../src/chores.js';

const ROOT = 'E:/qq-bridge';
const done = path.join(ROOT, 'state', '.patch-1128-life-done');

if (fs.existsSync(done)) { console.log('patch-1128-life 已经做过'); process.exit(0); }

let skew = 0;

try { skew = Number(JSON.parse(fs.readFileSync(path.join(ROOT, 'state', 'clock-skew.json'), 'utf8')).skewMs) || 0; } catch { /* 当不偏 */ }

const rnow = Date.now() - skew, DAY = 86_400e3;
const kf = path.join(ROOT, '共享', '家', '厨房.json');
const k = JSON.parse(fs.readFileSync(kf, 'utf8'));
const fixed = [];

for (const it of k.items || []) {
  const days = Number(it.shelfLifeDays);

  if (it.place !== 'freezer' || it.shelfLifeDays == null || !Number.isFinite(days) || days >= 30) continue;

  const left = (Number(it.addedAt || 0) + days * DAY - rnow) / DAY;

  if (left <= 0) continue;

  it.addedAt = rnow;
  it.shelfLifeDays = Math.min(180, Math.round(left * 10 * 10) / 10);
  fixed.push(`${it.name} ${it.shelfLifeDays} 天`);
}

fs.copyFileSync(kf, `${kf}.bak-patch-1128-life`);
fs.writeFileSync(`${kf}.tmp`, JSON.stringify(k, null, 2));
fs.renameSync(`${kf}.tmp`, kf);
seedChores(ROOT, rnow);
fs.writeFileSync(done, new Date().toISOString());
console.log(`冷冻室补保质期：${fixed.join('、') || '没有要补的'}；打扫建档好了`);
