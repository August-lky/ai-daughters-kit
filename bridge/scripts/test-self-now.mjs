// 此刻的我（src/self-now.js）：没写过不带；写了带上（妹妹带「几小时前」，姐姐的系统提示不带）；翻页时上一页收进归档、最多留 30 页；
// 睡前提醒 12 小时内翻过就不提；两边都接上了（妹妹叫醒 + 睡觉回包、姐姐系统提示 + 困了那句、两边同名工具）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSelfNow, SELF_NOW_MAX, SELF_NOW_TOOL } from '../src/self-now.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'self-now-'));
const page = createSelfNow({ file: path.join(dir, '最近', '此刻的我.md'), archiveDir: path.join(dir, '归档', '此刻的我') });

assert.equal(page.promptBlock(), '', '没写过不带');
assert.match(page.bedtimeNudge(), /翻一页【此刻的我】/, '没写过睡前提一句');
assert.throws(() => page.write(''), /要写点什么/);
assert.throws(() => page.write('字'.repeat(SELF_NOW_MAX + 1)), /太长了/);
ok('没写过：叫醒不带、睡前提一句；空的、太长的不收');

const r1 = page.write('最近老想着灯塔外廊那盏灯。对姐姐有点黏。想把那首歌的谱读完。');
assert.equal(r1.archived, false);
assert.match(page.promptBlock(), /^【此刻的我（你自己 \d{2}-\d{2} \d{2}:\d{2} 写的）】换了地方、换了会话都是这个你：\n最近老想着灯塔/);
assert.doesNotMatch(page.promptBlock(), /小时前|刚刚/, '只带写的时间，翻页才变（妹妹没变不重发才管用、姐姐系统提示不每小时变）');
assert.equal(page.bedtimeNudge(), '', '12 小时内翻过页不提');
assert.match(page.bedtimeNudge(Date.now() + 13 * 3600e3), /翻一页/);
ok('写了就带（只带写的时间）；12 小时内翻过不再提');

const r2 = page.write('第二页');
assert.equal(r2.archived, true);
const arch = path.join(dir, '归档', '此刻的我');
assert.equal(fs.readdirSync(arch).length, 1);
assert.match(fs.readFileSync(path.join(arch, fs.readdirSync(arch)[0]), 'utf8'), /灯塔外廊/, '上一页原样收进归档');
for (let i = 0; i < 40; i++) {
  fs.writeFileSync(path.join(arch, `2026-01-${String(i).padStart(2, '0')}-0000.md`), 'x'); // 造一堆旧页
}
page.write('第三页');
assert.ok(fs.readdirSync(arch).length <= 30, '最多留 30 页');
page.write('第四页'); page.write('第五页'); // 同一秒连写：归档不互相覆盖（审查 10-31）
assert.ok(fs.readdirSync(arch).some((f) => /-2\.md$/.test(f)), '撞名加序号');
assert.equal(page.read().text, '第五页');
ok('翻页：上一页收进 归档/此刻的我/，最多留 30 页');

assert.equal(SELF_NOW_TOOL.name, 'self_now');
const fishMcp = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
const sisMcp = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
for (const [name, src] of [['妹妹', fishMcp], ['姐姐', sisMcp]]) assert.ok(src.includes('SELF_NOW_TOOL.name,') && src.includes('.selfNow, archiveDir:'), `${name}有 self_now 工具`);
assert.ok(bridge.includes("freshOnlyV2(key, 'selfNow'"), '妹妹叫醒带（没变不重发）');
assert.ok(bridge.includes('selfNow: selfNowNudge'), '妹妹睡觉回包里提一句');
assert.ok(sister.includes('const nowPage = sisterSelfNow.promptBlock()'), '姐姐系统提示带');
// 2026-12-02 跟上 11-21 改动：困改走身体核心（sleepyBody），条件里多了这一项；「只在夜里、一晚一次」不变
assert.ok(sister.includes('sisterSelfNow.bedtimeNudge()') && sister.includes('night && (sleepyLine || sleepyBody || selfWake) && st.selfNowNudgedFor !== nightOf'),'姐姐夜里提一句，一晚一次（白天犯困不算）');
ok('接线：两边同名工具；妹妹叫醒 + 睡觉回包，姐姐系统提示 + 困了那句');

fs.rmSync(dir, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
