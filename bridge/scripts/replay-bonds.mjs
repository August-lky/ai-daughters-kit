// 亲近度按现在的规则从头重算（2026-11-27 老大：「改完记得重置一下亲近度的数值」）。
// 用 mind-shadow 本身把全部聊天记录在临时目录里读一遍（亲近只吃聊天：程序认粗话和明显的凶，疙瘩看她自己记的心情），
// 结果写到 <out>/亲近-<who>.json。加 --apply 才覆盖各自脑子里的 亲近.json（只能趁桥接、姐姐停着的时候，原文件留 .bak-replay-1127）。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createMindShadow } from '../src/mind-shadow.js';
import { createBrains } from '../src/brains.js';
import { snapshot } from '../src/bonds.js';

const apply = process.argv.includes('--apply');
const out = path.join(os.tmpdir(), 'replay-bonds-1127');
fs.mkdirSync(out, { recursive: true });
const brains = createBrains();

for (const who of ['fish', 'sister']) {
  const stateDir = fs.mkdtempSync(path.join(out, `${who}-`));
  const bondsFile = path.join(out, `亲近-${who}.json`);
  fs.rmSync(bondsFile, { force: true });
  const ms = createMindShadow({ who, stateDir, bondsFile, toolFiles: [], fetchGraph: async () => null, limits: { readBytesPerTick: 512 * 1024 * 1024 } });
  await ms.tick();
  await ms.tick();
  const j = JSON.parse(fs.readFileSync(bondsFile, 'utf8'));
  const live = path.join(brains.brainOf(who === 'fish' ? 'whale' : 'sister').indexDir, '亲近.json');
  const old = JSON.parse(fs.readFileSync(live, 'utf8'));
  const a = snapshot(old.state, undefined, { now: Date.now() }).people.slice(0, 5);
  const b = snapshot(j.state, undefined, { now: Date.now() }).people.slice(0, 5);
  console.log(`\n== ${who}（重算 ${Object.keys(j.state.people).length} 人，原来 ${Object.keys(old.state.people).length} 人）`);
  for (const p of b) {
    const o = a.find((x) => x.name === p.name);
    console.log(`  ${p.name}  亲近 ${o ? o.closeness : '-'} → ${p.closeness}  信任 ${o ? o.trust : '-'} → ${p.trust}  疙瘩 ${o ? o.hurt : '-'} → ${p.hurt}  来往 ${o ? o.count : '-'} → ${p.count}`);
  }
  if (apply) { fs.copyFileSync(live, `${live}.bak-replay-1127`); fs.copyFileSync(bondsFile, live); console.log('  已写入', path.basename(path.dirname(path.dirname(live)))); }
}
