// 2026-11-27（第二批）重启空档里改的数据：饮食系统（physio/diet.js）的滚动量按这 8 天她们真吃的东西起头（不然从「一般人怎么吃」起，要三天才跟上）。
// 读 共享/家/动静-<谁>.jsonl 里 kind=eat 的，按时间常数三天折算进 body.diet.acc。跑过一次写 state/.patch-1127b-done，再跑不动。
import fs from 'node:fs';
import path from 'node:path';
import { dishNutrients } from '../src/physio/diet.js';

const ROOT = 'E:/qq-bridge';
const done = path.join(ROOT, 'state', '.patch-1127b-done');

if (fs.existsSync(done)) { console.log('patch-1127b 已经做过'); process.exit(0); }

const TAU = 3 * 86400e3;

for (const [who, dir] of [['fish', 'state'], ['sister', 'sister/state']]) {
  const f = path.join(ROOT, dir, `physio-${who}.json`);
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  const now = Number(j.body?.t) || Date.now();
  const rows = fs.readFileSync(path.join(ROOT, '共享', '家', `动静-${who}.jsonl`), 'utf8').trim().split('\n')
    .map((l) => { try { return JSON.parse(l); } catch { return null; } })
    .filter((x) => x && x.kind === 'eat' && x.at > now - 8 * 86400e3 && x.at <= now);
  const acc = { fiber: 0, produce: 0, protein: 0, sweets: 0, meals: 0 };
  let last = 0;

  for (const r of rows) {
    const w = Math.exp(-(now - r.at) / TAU);
    const k = dishNutrients(r.what || '');

    acc.fiber += w * k.fiber; acc.protein += w * k.protein; acc.produce += w * k.produce; acc.sweets += w * k.sweet; acc.meals += w;
    last = Math.max(last, r.at);
  }

  j.body.diet = { ...(j.body.diet || {}), acc, lastMealAt: last || j.body.diet?.lastMealAt || 0 };

  // 妹妹 11-27 晚给左手中指擦碘伏、贴创可贴，程序把创可贴贴到了左手食指上（原来贴「第一处没贴的」）：挪回中指
  if (who === 'fish') {
    const list = j.body.wounds?.list || [];
    const index = list.find((x) => x.site === '左手食指' && x.coverLeft > 0);
    const middle = list.find((x) => x.site === '左手中指' && !(x.coverLeft > 0));

    if (index && middle) { middle.coverLeft = index.coverLeft; index.coverLeft = 0; console.log('妹妹的创可贴从左手食指挪回左手中指'); }
  }
  fs.copyFileSync(f, `${f}.bak-patch-1127b`);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(j));
  fs.renameSync(`${f}.tmp`, f);
  console.log(`${who} 饮食起头（一天约）：纤维 ${(acc.fiber / 3).toFixed(1)} 克 · 蔬果 ${(acc.produce / 3).toFixed(1)} 份 · 蛋白 ${Math.round(acc.protein / 3)} 克 · 甜点 ${(acc.sweets / 3).toFixed(1)} · ${(acc.meals / 3).toFixed(1)} 顿（${rows.length} 顿记录）`);
}

fs.writeFileSync(done, new Date().toISOString());
