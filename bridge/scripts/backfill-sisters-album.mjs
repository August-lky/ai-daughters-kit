// 把已有的合照补拷一份进共享/姐妹情深/（2026-11-02）。
// 从两人各自脑子「作品/照片/」的记录里找「同时拍了两人」的：文件名是「合照」的，加上自拍里她写了对方也在画面里的（bothInFrame）。
// 只拷贝，不动原来的文件；目标文件已经有了就跳过（可以反复跑）。默认只列出来（dry run），加 --apply 才真的拷。
//   node scripts/backfill-sisters-album.mjs            看会拷哪些
//   node scripts/backfill-sisters-album.mjs --apply    拷
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrains } from '../src/brains.js';
import { bothInFrame } from '../src/photo.js';
import { albumDir, parsePhotoMd } from '../src/photo-album.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const apply = process.argv.includes('--apply');
const brains = createBrains(ROOT);
const out = albumDir(ROOT);
const plan = [];

for (const who of ['fish', 'sister']) {
  const dir = path.join(brains.brainOf(who === 'fish' ? 'whale' : 'sister').works, '照片');
  let names = [];

  try { names = fs.readdirSync(dir).filter((n) => /\.(jpg|png)$/i.test(n)); } catch { /* 没拍过 */ }

  for (const name of names.sort()) {
    const m = /^(.+)-(自拍|合照|拍姐姐|拍妹妹)(\.\w+)$/.exec(name);

    if (!m) continue;

    const mdFile = path.join(dir, name.replace(/\.\w+$/, '.md'));
    let md = '';

    try { md = fs.readFileSync(mdFile, 'utf8'); } catch { /* 没有记录 */ }

    const p = parsePhotoMd(md);
    const both = m[2] === '合照' || (m[2] === '自拍' && bothInFrame('selfie', p.what, who));

    if (!both) continue;

    const by = who === 'fish' ? '妹妹' : '姐姐';
    const base = `${m[1]}-${m[2]}-${by}拍`;
    plan.push({ who, src: path.join(dir, name), srcMd: mdFile, hasMd: Boolean(md), md, dst: path.join(out, `${base}${m[3]}`), dstMd: path.join(out, `${base}.md`), why: m[2] === '合照' ? '合照' : '自拍里对方也在画面里' });
  }
}

let copied = 0;

for (const x of plan) {
  const exists = fs.existsSync(x.dst);
  console.log(`${exists ? '已有，跳过' : apply ? '拷贝' : '会拷贝'}  ${x.who === 'fish' ? '妹妹' : '姐姐'}的 ${path.basename(x.src)}  →  ${path.relative(ROOT, x.dst)}  （${x.why}）`);

  if (exists || !apply) continue;

  fs.mkdirSync(out, { recursive: true });
  fs.copyFileSync(x.src, x.dst);
  const lines = x.md.replaceAll('\r\n', '\n').split('\n');
  const head = lines[0] || `# ${path.basename(x.src)}`;
  const rest = lines.slice(1).join('\n').replace(/^\n+/, '');
  fs.writeFileSync(x.dstMd, `${head}\n\n拍照的人：${x.who === 'fish' ? '妹妹（小鲸鱼）' : '姐姐（克劳德）'}\n画面里：妹妹和姐姐\n\n${rest}`);
  copied += 1;
}

console.log(`${apply ? `拷了 ${copied} 张` : `共 ${plan.length} 张要补（加 --apply 才真的拷）`}`);
