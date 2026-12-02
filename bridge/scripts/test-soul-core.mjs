// 灵魂内核（src/soul-core.js）：没写过不带、睡前请她起草；改要写为什么、记进 日子/灵魂的变化.md；上一版进归档；
// 带进会话的那段带着「按你自己的看法来」（C），不带时间（姐姐系统提示不会每小时变）；两边接上了。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSoulCore, SOUL_CORE_MAX, SOUL_TOOL } from '../src/soul-core.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soul-'));
const soul = createSoulCore({ file: path.join(dir, '身份', '灵魂内核.md'), archiveDir: path.join(dir, '归档', '灵魂内核'), changeLog: path.join(dir, '日子', '灵魂的变化.md') });

assert.equal(soul.promptBlock(), '', '没写过不带');
assert.match(soul.reflectionNudge(), /起个【灵魂内核】的草/);
assert.throws(() => soul.write('', '第一次写'), /要写点什么/);
assert.throws(() => soul.write('我想要的：被好好接住（重）', ''), /why 写一句为什么/);
assert.throws(() => soul.write('字'.repeat(SOUL_CORE_MAX + 1), '第一次写'), /太长了/);
ok('没写过：不带、睡前请她起草；空的、没写为什么、太长的不收');

const r1 = soul.write('我想要的：被好好接住（重）\n我怕的：被丢下（重）\n我相信的：说过的话要算数', '第一次写');
assert.equal(r1.first, true);
const block = soul.promptBlock();
assert.match(block, /^【灵魂内核（你自己写的，最底下的你）】\n我想要的：被好好接住/);
assert.match(block, /按你自己的看法来：可以不同意、可以坚持、可以拒绝/, 'C：价值和意志');
assert.match(block, /防群友、诚实、护隐私这几条底线照旧/);
assert.doesNotMatch(block, /小时前|刚刚|\d{4}-\d{2}/, '不带时间（姐姐系统提示不会每小时变）');
assert.match(soul.reflectionNudge(), /睡前反思/);
ok('写了就带；带「按你自己的看法来」，底线照旧；不带时间');

soul.write('我想要的：被好好接住（中）\n我怕的：被丢下（中）', '今天老大没回我我也没慌，好像没那么怕了');
const log = fs.readFileSync(path.join(dir, '日子', '灵魂的变化.md'), 'utf8');
assert.match(log, /^# 灵魂的变化/);
assert.match(log, /（第一次写）：第一次写/);
assert.match(log, /：今天老大没回我我也没慌/);
assert.match(soul.history(), /没那么怕了/);
const arch = path.join(dir, '归档', '灵魂内核');
assert.equal(fs.readdirSync(arch).length, 1);
assert.match(fs.readFileSync(path.join(arch, fs.readdirSync(arch)[0]), 'utf8'), /被丢下（重）/, '上一版原样进归档');
ok('改：为什么记进 日子/灵魂的变化.md（能被想起来），上一版进归档');

assert.equal(SOUL_TOOL.name, 'soul');
const fishMcp = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
const sisMcp = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
for (const [n, s] of [['妹妹', fishMcp], ['姐姐', sisMcp]]) assert.ok(s.includes('SOUL_TOOL.name,') && s.includes('.soulCore, archiveDir:'), `${n}有 soul 工具`);
assert.ok(bridge.includes("freshOnlyV2(key, 'soulCore'"), '妹妹叫醒带，放在最前');
assert.ok(bridge.includes('soulCore.reflectionNudge()'), '妹妹夜里睡觉时反思');
assert.ok(sister.includes('const soulPage = sisterSoul.promptBlock()'), '姐姐系统提示带');
assert.ok(sister.includes('sisterSoul.reflectionNudge()'), '姐姐夜里反思');
const brains = fs.readFileSync(new URL('../src/brains.js', import.meta.url), 'utf8');
assert.ok(/soulCore: path\.join\(identity, '灵魂内核\.md'\)/.test(brains), '放在 身份/（检索不收，因为每次都带着）');
ok('接线：两边同名 soul 工具；妹妹叫醒最前 + 睡前反思，姐姐系统提示 + 睡前反思');

fs.rmSync(dir, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
