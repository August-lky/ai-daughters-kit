// 灵魂页的数据（src/soul-view.js）+ 接线：两人各自的灵魂内核、为什么改、此刻的我、心（心里话、念头、今天几次、下次）；只读；页面要令牌。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { soulSnapshot, recentThoughts } from '../src/soul-view.js';
import { createSoulCore } from '../src/soul-core.js';
import { appendThought, saveHeartState } from '../src/heart.js';
import { isDaughtersPath, isDaughtersPage } from '../src/daughters-console.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'soul-view-'));
const brainOf = (id) => {
  const b = path.join(dir, id);
  return { self: path.join(b, '身份', 'self.md'), soulCore: path.join(b, '身份', '灵魂内核.md'), soulCoreArchive: path.join(b, '归档', '灵魂内核'),
    soulChanges: path.join(b, '日子', '灵魂的变化.md'), selfNow: path.join(b, '最近', '此刻的我.md'), selfNowArchive: path.join(b, '归档', '此刻的我'), thoughtsDir: path.join(b, '日子', '心里话') };
};
const heartFiles = { fish: path.join(dir, 'fish-heart.json'), sister: path.join(dir, 'sister-heart.json') };
const now = Date.UTC(2026, 9, 31, 12);

let snap = soulSnapshot({ brainOf, heartFiles, now });
assert.equal(snap.ok, true);
assert.equal(snap.fish.soul.text, ''); assert.deepEqual(snap.fish.changes, []); assert.equal(snap.fish.heart.thinksToday, 0);
assert.deepEqual(snap.sister.heart.thoughts, []);
ok('什么都还没写：都是空的，不报错');

createSoulCore({ file: brainOf('whale').soulCore, archiveDir: brainOf('whale').soulCoreArchive, changeLog: brainOf('whale').soulChanges }).write('我怕的：被丢下（重）', '第一次写');
appendThought(brainOf('whale').thoughtsDir, now - 3600e3, '想姐姐', null);
appendThought(brainOf('whale').thoughtsDir, now, '有点困', { who: '老大', what: '说晚安' });
saveHeartState(heartFiles.fish, { day: '2026-10-31', thinks: 2, lastAt: now, impulse: { at: now, who: '老大', what: '说晚安', strength: '中', shown: false } });
saveHeartState(heartFiles.sister, { day: '2026-10-31', thinks: 1, lastAt: now - 3600e3 });
snap = soulSnapshot({ brainOf, heartFiles, heartCfg: { sister: { everyMs: 6 * 3600e3, maxThinksPerDay: 2 } }, now });
assert.equal(snap.fish.soul.text, '我怕的：被丢下（重）');
assert.match(snap.fish.changes[0], /（第一次写）：第一次写/);
assert.equal(snap.fish.heart.thinksToday, 2); assert.equal(snap.fish.heart.maxPerDay, 6);
assert.equal(snap.fish.heart.nextAt, now + 3 * 3600e3);
assert.deepEqual(snap.fish.heart.impulse, { who: '老大', what: '说晚安', strength: '中', at: now, shown: false });
assert.deepEqual(snap.fish.heart.thoughts.map((t) => t.text.split('\n')[0]), ['想姐姐', '有点困']);
assert.equal(snap.sister.heart.maxPerDay, 2); assert.equal(snap.sister.heart.nextAt, now - 3600e3 + 6 * 3600e3, '姐姐 6 小时一次');
assert.equal(recentThoughts(brainOf('whale').thoughtsDir, now, 1).length, 1);
ok('写了：灵魂、为什么改、心里话、念头、今天几次、下次大概什么时候，姐姐按她自己的频率算');

assert.ok(isDaughtersPath('/soul.html') && isDaughtersPage('/soul.html'), '灵魂页要令牌');
const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const consoleSrc = fs.readFileSync(new URL('../src/daughters-console.js', import.meta.url), 'utf8');
const page = fs.readFileSync(new URL('../public/soul.html', import.meta.url), 'utf8');
assert.ok(bridge.includes('soul: () => soulSnapshot({ brainOf'));
// 2026-12-02 跟上 11 月控制台路由改成 switch (p) 的写法（路由还在，只是写法变了）
assert.ok(consoleSrc.includes("p === '/api/daughters/soul'") || consoleSrc.includes("case '/api/daughters/soul':"), '控制台有 /api/daughters/soul');
assert.ok(!/innerHTML/.test(page), '页面只用 textContent，不拼 HTML');
assert.ok(!/method:\s*'POST'/.test(page), '页面只读');
for (const f of ['home.html', 'daughters.html']) assert.ok(fs.readFileSync(new URL(`../public/${f}`, import.meta.url), 'utf8').includes('href="/soul.html"'), `${f} 有去灵魂页的链接`);
ok('接线：/api/daughters/soul、页面要令牌、只读、不拼 HTML；家和全部区块页都有链接');

fs.rmSync(dir, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
