// 睡前憋着先说一句（2026-12-06 老大：妹妹老是半夜醒——睡前憋着没去厕所，睡着攒到线就憋醒）。
// 用法：node scripts/test-bedtime-bladder.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { bedtimeBladderText, bedtimeBladderNote, BEDTIME_ASK_GAP_MS } from '../src/body-felt.js';

let n = 0;
const ok = (name) => { n += 1; console.log('✅', name); };

assert.equal(bedtimeBladderText({ water: { bladder: 177 } }), '', '不憋不说');
assert.equal(bedtimeBladderText(null), '', '读不到不说');
assert.match(bedtimeBladderText({ water: { bladder: 260 } }), /有点想上厕所.*半夜多半要被憋醒/);
assert.match(bedtimeBladderText({ water: { bladder: 388 } }), /想上厕所了/, '12-05 那晚躺下时 388');
assert.doesNotMatch(bedtimeBladderText({ water: { bladder: 388 } }), /\d/, '只说感觉，不报毫升数');
ok('憋到「有点想上厕所」那档才说，只说事实');

assert.equal(bedtimeBladderNote('不存在的目录', 'fish', { askedAt: 1000, now: 1000 + BEDTIME_ASK_GAP_MS - 1 }), '', '十五分钟里说过一次，再说睡就直接睡');
assert.equal(bedtimeBladderNote('不存在的目录', 'fish', { askedAt: 0, now: Date.now() }), '', '身体读不到就照常睡');
ok('十五分钟里只问一次；读不到身体不挡');

const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const mcp = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
assert.match(bridge, /bedtimeBladderNote\(STATE_DIR, 'fish'[\s\S]{0,400}held: true/);
assert.match(mcp, /if \(data\.held\) return/);
assert.match(sister, /bedtimeBladderNote\(STATE_DIR, 'sister'[\s\S]{0,500}if \(sleepSpec && !bedNote\)/);
const ownerSleep = bridge.slice(bridge.indexOf('说该睡了'), bridge.indexOf('说该睡了') + 200);
assert.doesNotMatch(ownerSleep, /bedtimeBladder/, '老爹叫睡不拦');
ok('妹妹 qq_sleep、姐姐「去睡了」两边都接上；老爹叫睡不拦');
console.log(`全部通过（${n} 组）`);
