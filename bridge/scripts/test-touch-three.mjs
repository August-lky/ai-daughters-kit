// 12-16 老大：三个人可以互相碰互相摸摸——大姐、二姐、白珑两两之间都碰得到；ruarua 尾巴（二姐、白珑有）、翅膀（白珑有）。临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { touch as touchRaw, touchLine, TOUCH_TOOL_KINDS, TOUCH_TOOL } from '../src/touch.js';
import { reportWhere } from '../src/home.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const touch = (root, o) => touchRaw(root, { waitWakeMs: 0, rand: () => 0.5, ...o });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'touch3-'));
for (const d of ['state', 'sister/state', 'sanmei/state']) fs.mkdirSync(path.join(root, d), { recursive: true });
const t0 = Date.UTC(2026, 11, 16, 6);
for (const w of ['fish', 'sister', 'sanmei']) reportWhere(root, w, 'idle', t0);

// ① 两两之间都碰得到（六个方向），碰谁就是谁
{
  let i = 0;
  for (const [from, to] of [['sister', 'fish'], ['sister', 'sanmei'], ['fish', 'sister'], ['fish', 'sanmei'], ['sanmei', 'sister'], ['sanmei', 'fish']]) {
    const r = await touch(root, { from, to, kind: 'pat_head', now: t0 + (i++) * 60e3 });
    assert.equal(r.event.to, to, `${from} 碰 ${to}`);
    assert.equal(r.event.from, from);
  }
  ok('大姐、二姐、白珑两两之间都碰得到，碰的就是写的那个人');
}

// ② ruarua：尾巴二姐、白珑有，翅膀白珑有；说法按人分
{
  let r = await touch(root, { from: 'sister', to: 'sanmei', kind: 'ruarua_wings', now: t0 + 600e3 });
  assert.match(r.event.verb, /翅膀/);
  r = await touch(root, { from: 'fish', to: 'sanmei', kind: 'ruarua_tail', now: t0 + 660e3 });
  assert.match(r.event.verb, /龙尾巴/);
  r = await touch(root, { from: 'sanmei', to: 'fish', kind: 'ruarua_tail', now: t0 + 720e3 });
  assert.match(r.event.verb, /大尾巴/);
  assert.doesNotMatch(r.event.verb, /龙/);
  await assert.rejects(touch(root, { from: 'sanmei', to: 'sister', kind: 'ruarua_tail', now: t0 + 780e3 }), /她没有尾巴/);
  await assert.rejects(touch(root, { from: 'sister', to: 'fish', kind: 'ruarua_wings', now: t0 + 840e3 }), /她没有翅膀/);
  const { text: line } = touchLine(root, 'sanmei', t0 + 900e3);
  assert.match(line, /大姐走过来，把你的翅膀/, '白珑看得到大姐 rua 了她翅膀（叫大姐）');
  assert.match(line, /二姐走过来，把你那条长长的龙尾巴/, '二姐 rua 尾巴（叫二姐）');
  const back = await touch(root, { from: 'sanmei', to: 'sister', kind: 'hug', now: t0 + 960e3 });
  assert.match(back.text, /抱了抱大姐/, '白珑碰大姐，她那边说大姐');
  const fromFish = await touch(root, { from: 'fish', to: 'sister', kind: 'hug', now: t0 + 1000e3 });
  assert.match(fromFish.text, /抱了抱姐姐/, '二姐那边还是叫姐姐');
  ok('ruarua 尾巴、翅膀：有才碰得到，说法按人分，被碰的看得到');
}

// ③ 工具里能选：两个工具服务共用一份碰法清单
{
  assert.ok(TOUCH_TOOL_KINDS.includes('ruarua_tail') && TOUCH_TOOL_KINDS.includes('ruarua_wings'));
  assert.match(TOUCH_TOOL.description, /ruarua_wings/);
  const root2 = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
  for (const f of ['sister/qq-mcp.mjs', 'src/mcp-snowluma-safe.js']) assert.match(fs.readFileSync(path.join(root2, f), 'utf8'), /kind: z\.enum\(TOUCH_TOOL_KINDS\)/, `${f} 用共用的碰法清单`);
  ok('大姐、二姐（和白珑那份工具）都能选 ruarua 尾巴、翅膀');
}

console.log(`全部通过：${passed} 组`);
