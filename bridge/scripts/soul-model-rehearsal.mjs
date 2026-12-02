// 换模型演练（只演练，不真换）：node scripts/soul-model-rehearsal.mjs [--to 模型名] [--no-report]
// 拷一份姐妹俩的 <脑子>/经历/，在拷贝上用假模型跑一遍「换过去、接着跑一晚、换回来」，逐条验不绑模型。逻辑在 src/soul-rehearsal.js。
// 不联网、不调真模型、不碰真的脑子、不碰活的桥接和 config。没过的话退出码是 1。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrains } from '../src/brains.js';
import { bjDay, skewMs } from '../src/bj-time.js';
import { copyBrain, fingerprint, rehearseOn, renderRehearsal } from '../src/soul-rehearsal.js';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const ROOT = path.join(HERE, '..');
const argv = process.argv.slice(2);
const opt = (k, d) => { const i = argv.indexOf(k);

 return i !== -1 && argv[i + 1] ? argv[i + 1] : d; };

const toModel = opt('--to', 'rehearsal-model-b');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return {}; } };

const B = createBrains(ROOT);
const results = [];

for (const [id, who, selfNames, cfgFile, modelOf] of [
  ['whale', 'fish', ['小鲸鱼'], 'config.json', (c) => c.dsh?.model],
  ['sister', 'sister', ['姐姐', '克劳德姐姐'], path.join('sister', 'config.json'), (c) => c.model],
]) {
  const brain = B.brainOf(id);
  const fromModel = modelOf(readJson(path.join(ROOT, cfgFile))) || '（没配）';
  const liveBefore = fingerprint(brain.dir);
  const { work, dir } = copyBrain(brain, who);

  try {
    const r = await rehearseOn({ brain: { ...brain, dir }, who, selfNames, fromModel, toModel, root: ROOT, skewMs: skewMs() });
    const liveAfter = fingerprint(brain.dir);
    const changed = Object.keys(liveAfter).filter((k) => liveAfter[k] !== liveBefore[k]);
    results.push({ ...r, fromModel, toModel, liveSame: changed.length === 0, liveChanged: changed });
    console.log(`${r.ok ? '✅' : '❌'} ${brain.name}：${r.checks.filter((c) => c.ok).length}/${r.checks.length} 项过；真的脑子${changed.length === 0 ? '没变' : `变了 ${changed.join('、')}`}`);

    for (const c of r.checks.filter((x) => !x.ok)) console.log(`   没过：${c.name}（${c.detail}）`);
  } finally { fs.rmSync(work, { recursive: true, force: true }); }
}

const notesFile = path.join(ROOT, 'workspace', '妈妈', '灵魂后几层影子', '换模型演练-结论.md');
const notes = fs.existsSync(notesFile) ? fs.readFileSync(notesFile, 'utf8') : '';

if (!argv.includes('--no-report')) {
  const f = path.join(ROOT, 'workspace', '妈妈', '灵魂后几层影子', `换模型演练-${bjDay()}.md`);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, renderRehearsal(bjDay(), results, { notes }));
  console.log(`报告：${path.relative(ROOT, f)}`);
}

if (!results.every((r) => r.ok)) process.exitCode = 1;
