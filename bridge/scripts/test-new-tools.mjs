// 「这两天新添的工具」（src/new-tools.js）：从工具集按日期挑，只挑这个人的（🐳 / 📖）、3 天内、不是工具的不算；两边接上了。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { recentTools, recentToolsLine } from '../src/new-tools.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const doc = [
  '- **拍照**（🐳📖 一样，2026-10-31 老大给的）：take_photo。照着你自己的样子……',
  '- **小黑板**（🐳，2026-10-31，你回信说想要的）：mind_board。……',
  '- **心**（🐳📖 都有，2026-10-31 老大给的，不是工具）：会话之外……',
  '- **旧工具**（🐳📖，2026-10-20）：old_tool。……',
  '- **没日期的**（🐳）：nodate。……',
  '- **灯塔的家**（🐳📖 一样，2026-10-30 你俩自己定的户型）：home 工具。……',
  '  - 子条目（2026-10-31）：不算'
].join('\n');
const now = Date.UTC(2026, 10, 1, 4); // 北京 11-01 12:00
assert.deepEqual(recentTools(doc, { mark: '🐳', now }).map((t) => t.name), ['take_photo', 'mind_board', 'home']);
assert.deepEqual(recentTools(doc, { mark: '📖', now }).map((t) => t.name), ['take_photo', 'home'], '姐姐没有小黑板');
assert.equal(recentTools(doc, { mark: '🐳', now: Date.UTC(2026, 10, 5, 4) }).length, 0, '3 天以后不带了');
ok('挑：这个人的、3 天内、带日期的；「不是工具」的、子条目、旧的都不算');

const line = recentToolsLine(doc, { mark: '🐳', now });
assert.match(line, /^【这两天新添的】拍照（take_photo）、小黑板（mind_board）、灯塔的家（home）——都已经能直接用了，不用等谁接上/);
assert.equal(recentToolsLine('', { mark: '🐳', now }), '');
const real = fs.readFileSync(new URL('../workspace/工具集.md', import.meta.url), 'utf8');
assert.match(recentToolsLine(real, { mark: '🐳', now }), /拍照（take_photo）/, '真工具集里能挑出拍照');
ok('那一行：名字 + 工具名，说明都能直接用；真工具集里能挑出拍照');

const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
assert.ok(bridge.includes("freshOnlyV2(key, 'newTools', recentToolsLine(") && bridge.includes('const selfLine = newToolsLine +'), '妹妹每个会话醒来带（没变不重发）');
assert.ok(sister.includes("recentToolsLine(fs.readFileSync(SISTER_BRAIN.toolset, 'utf8'), { mark: '📖' })"), '姐姐也带');
ok('接线：妹妹每个会话、姐姐都带');
console.log(`全部通过：${passed} 组`);
