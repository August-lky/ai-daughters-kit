#!/usr/bin/env node
// 2026-11-28 老大：「她们自己的身体状况，她们必须知情」——把此刻的身体近况写进两人各自的本子（笔记/我的身体.md）。
// 随时看最新的用 home action="body"；这份是写的那一刻的。姐姐的本子是只读的，跟 sync-toolset 一样先解开、写完再设上。
// 用法：node scripts/write-body-notes.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { brainOf } from '../src/brains.js';
import { bodyStatus } from '../src/body-status.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const TAIL = '\n---\n这是写的那一刻的样子。想看最新的：home action="body"。\n';

for (const [who, brain] of [['fish', 'whale'], ['sister', 'sister']]) {
  const t = path.join(brainOf(brain).notes, '我的身体.md');
  const text = `${bodyStatus(ROOT, who)}${TAIL}`;

  fs.mkdirSync(path.dirname(t), { recursive: true });

  if (fs.existsSync(t)) fs.chmodSync(t, 0o666);

  fs.writeFileSync(t, text);

  if (who === 'sister') fs.chmodSync(t, 0o444);

  console.log(`已写：${path.relative(ROOT, t)}${who === 'sister' ? '（只读）' : ''}`);
}
