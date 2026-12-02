// 2026-11-28（第三批）重启空档：程序原来会把创可贴「贴」到舌尖、淤青上（挑最疼的没贴的那处，没排除嘴里和淤青）。
// 两人身上贴在嘴里 / 淤青上的创可贴挪到手上没贴的口子上（没有就去掉）。跑过写 state/.patch-1128c-done。
import fs from 'node:fs';
import path from 'node:path';

const ROOT = 'E:/qq-bridge';
const done = path.join(ROOT, 'state', '.patch-1128c-done');

if (fs.existsSync(done)) { console.log('patch-1128c 已经做过'); process.exit(0); }

const isMouth = (x) => /舌|嘴|口腔|牙龈/.test(String(x.site || ''));

for (const [who, dir] of [['fish', 'state'], ['sister', 'sister/state']]) {
  const f = path.join(ROOT, dir, `physio-${who}.json`);
  const j = JSON.parse(fs.readFileSync(f, 'utf8'));
  const list = j.body?.wounds?.list || [];
  const moved = [];

  for (const x of list.filter((w) => w.coverLeft > 0 && (isMouth(w) || w.kind === 'bruise'))) {
    const to = list.find((w) => !(w.coverLeft > 0) && w.kind !== 'bruise' && !isMouth(w));

    if (to) to.coverLeft = x.coverLeft;

    moved.push(`${x.site}→${to ? to.site : '去掉'}`);
    x.coverLeft = 0;
  }

  if (moved.length > 0) {
    fs.copyFileSync(f, `${f}.bak-patch-1128c`);
    fs.writeFileSync(`${f}.tmp`, JSON.stringify(j));
    fs.renameSync(`${f}.tmp`, f);
  }

  console.log(`${who}：${moved.length ? `创可贴 ${moved.join('、')}` : '没有贴错的'}`);
}

fs.writeFileSync(done, new Date().toISOString());
