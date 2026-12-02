#!/usr/bin/env node
// 给抽屉里备好的件配缩略图（2026-11-10）。清单：workspace/妈妈/抽屉图备选/manifest.json，{ "fish": { "件名": "文件名.jpg" }, "sister": { ... } }。
// 图放在两人衣柜目录的 抽屉图/ 里。只补清单里的、备好的件；她们自己添的不动，已经有图的不覆盖，重复跑没事。
// 抽屉的图只给控制台看，不进拍照。
//   node scripts/apply-drawer-images.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brainOf } from '../src/brains.js';
import { applyDrawerImages } from '../src/wardrobe.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const MANIFEST = path.join(ROOT, 'workspace', '妈妈', '抽屉图备选', 'manifest.json');

if (!fs.existsSync(MANIFEST)) {
  console.log('清单还没有：workspace/妈妈/抽屉图备选/manifest.json');
  process.exit(0);
}

const manifest = JSON.parse(fs.readFileSync(MANIFEST, 'utf8'));

for (const [who, brain] of [['fish', 'whale'], ['sister', 'sister']]) {
  const { done, skipped } = applyDrawerImages(brainOf(brain).works, who, manifest[who] || {});

  console.log(`${who}：配上 ${done.length} 件${done.length > 0 ? `（${done.join('、')}）` : ''}；跳过 ${skipped.length} 件${skipped.length > 0 ? `（${skipped.join('、')}）` : ''}`);
}
