// 2026-11-05 姐姐动笔：rambling_append 两人共用写法、写没写的事实、自己醒的事实和连着几轮。全离线，不调模型、不碰活的东西。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { appendRambling, ramblingSavedText, ramblingToday, lastRamblingDay, penFactsLine, lastPenMarker, isoToMarker } from '../src/rambling.js';
import { toolHormoneEvents } from '../src/hormone-feed.js';
import { selfChainNext, selfChainLimits, SELF_CHAIN_DEFAULTS } from '../sister/sister.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sister-pen-'));
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

// 北京时间 2026-11-05 10:00（周四）；skew 0
const NOW = Date.UTC(2026, 10, 5, 2, 0);
const NEXT_DAY = NOW + 86400e3;

// ── 写法：日期行只在换天时写，格式跟她以前手写的一样 ──
{
  const file = path.join(work, '碎碎念', '碎碎念.md');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, '\n——10月31日 周六——\n六点半醒。\n');
  const a = appendRambling(file, '  今天想吃面  ', { nowMs: NOW });
  assert.deepEqual(a, { header: true, marker: '11月5日' });
  assert.equal(ramblingSavedText(a), '写进去了（换了 11月5日 那一页）。');
  const b = appendRambling(file, '又想了一下，还是米饭。', { nowMs: NOW + 3600e3 });
  assert.equal(b.header, false);
  assert.equal(ramblingSavedText(b), '写进去了。');
  assert.equal(fs.readFileSync(file, 'utf8'), '\n——10月31日 周六——\n六点半醒。\n\n——11月5日 周四——\n今天想吃面\n又想了一下，还是米饭。\n');
  ok('碎碎念：换天写日期行（周几对），同一天接着写，空行分隔跟手写的一样');
  assert.throws(() => appendRambling(file, '   ', { nowMs: NOW }), /写点什么再记/);
  assert.throws(() => appendRambling(file, 'x'.repeat(2001), { nowMs: NOW }), /上限 2000 字/);
  const fresh = path.join(work, '新', '碎碎念.md');
  appendRambling(fresh, '第一句', { nowMs: NOW });
  assert.equal(fs.readFileSync(fresh, 'utf8'), '\n——11月5日 周四——\n第一句\n');
  ok('碎碎念：空的、太长的不写；文件夹不在会自己建');
  // 时钟偏差：本机快 3 小时，北京 11-06 01:00 实际还是 11-05 22:00
  assert.equal(ramblingToday(Date.UTC(2026, 10, 5, 17, 0), 3 * 3600e3).marker, '11月5日');
  ok('碎碎念：日期按校正过的北京时间算');
}

// ── 写没写的事实：只说事实，不催 ──
{
  const text = '\n——10月30日 周五——\n第一句\n\n——10月31日 周六——\n第二句\n';
  assert.deepEqual(lastRamblingDay(text, { nowMs: NOW }), { marker: '10月31日', iso: '2026-10-31' });
  assert.equal(lastRamblingDay('\n——11月1日 周日——\n\n', { nowMs: NOW }), null, '只有日期行、底下没字的不算');
  assert.equal(lastRamblingDay('\n——12月30日 周三——\n去年的\n', { nowMs: NOW }).iso, '2025-12-30', '比今天晚的算去年');
  const growth = [{ day: '2026-10-28' }, { day: '2026-11-02' }];
  const l1 = penFactsLine({ ramblingText: text, growthRows: growth, nowMs: NOW });
  assert.equal(l1, '[碎碎念今天还没写，最近一条是 10月31日；成长札记最近一条是 11月2日。]');
  const l2 = penFactsLine({ ramblingText: `${text}\n——11月5日 周四——\n今天的\n`, growthRows: [], nowMs: NOW });
  assert.equal(l2, '[碎碎念今天写过了；成长札记还是空的。]');
  assert.equal(penFactsLine({ nowMs: NOW }), '[碎碎念还没写过；成长札记还是空的。]');
  for (const l of [l1, l2]) assert.doesNotMatch(l, /该写|记得|写一条|写点|趁现在/);
  ok('说说那次的事实：今天写没写、最近一条几号、札记最近一条几号，没有催的字眼');
  assert.equal(isoToMarker('2026-11-02'), '11月2日');
  assert.equal(lastPenMarker({ ramblingText: text, growthRows: growth, nowMs: NOW }), '11月2日');
  assert.equal(lastPenMarker({ ramblingText: text, growthRows: growth, lastPenAt: NOW, nowMs: NEXT_DAY }), '11月5日', '程序记下的动笔时间（日记、作品也算）');
  assert.equal(lastPenMarker({ nowMs: NOW }), '');
  ok('上一次自己动笔：碎碎念、札记、程序记的时间里取最晚的');
}

// ── 激素那边认得 rambling_append（姐姐的工具名带 mcp__sister-qq__ 前缀） ──
{
  assert.deepEqual(toolHormoneEvents('mcp__sister-qq__rambling_append', { text: '嗯' }), [{ type: 'created', kind: 'tidbit' }]);
  assert.deepEqual(toolHormoneEvents('mcp__sister-qq__qq_growth_note', { sentence: '嗯嗯嗯嗯' }), [{ type: 'created', kind: 'diary' }]);
  assert.deepEqual(toolHormoneEvents('Write', { file_path: 'E:/qq-bridge/sister/home/脑子/日子/碎碎念/碎碎念.md' }), [{ type: 'created', kind: 'tidbit' }]);
  ok('激素：姐姐用工具写、手写碎碎念都记成 created tidbit');
}

// ── 两边的工具：同名同参数，妹妹那份改用共用写法 ──
{
  const mcp = read('sister/qq-mcp.mjs');
  assert.match(mcp, /server\.tool\(\s*'rambling_append',/);
  assert.match(mcp, /text: z\.string\(\)\.describe\('要写的一两句，口语一点，直接写你脑子里冒出来的那句'\)/);
  assert.match(mcp, /appendRambling\(SISTER_BRAIN\.rambling, text/);
  const whale = read('src/mcp-snowluma-safe.js');
  assert.match(whale, /text: z\.string\(\)\.describe\('要写的一两句，口语一点，直接写你脑子里冒出来的那句'\)/);
  assert.match(whale, /appendRambling\(RAMBLING_FILE, body/);
  assert.doesNotMatch(whale, /function ramblingToday\(/, '妹妹那份不再自己拼日期行');
  const toolset = read('workspace/工具集.md');
  assert.match(toolset, /\*\*碎碎念\*\*（🐳📖 一样，工具名都叫 rambling_append/);
  ok('工具：姐姐有同名同参数的 rambling_append，妹妹那份用共用写法，工具集写成两人都有');
}

// ── 自己醒连着几轮 ──
{
  const t0 = 1_000_000;
  const c1 = { startedAt: t0, round: 1 };
  assert.deepEqual(selfChainNext(c1, { did: true }, t0 + 60e3), { startedAt: t0, round: 2 });
  assert.equal(selfChainNext(c1, { did: false }, t0 + 60e3), null, '这一轮什么都没做：不接着');
  assert.equal(selfChainNext(c1, { did: true, nextWakeMin: 60 }, t0 + 60e3), null, '写了下次醒：照她的');
  assert.equal(selfChainNext(c1, { did: true, sleepSpec: '自然醒' }, t0 + 60e3), null, '去睡了：不接着');
  assert.equal(selfChainNext(c1, null, t0 + 60e3), null);
  assert.equal(selfChainNext(null, { did: true }, t0), null);
  assert.equal(selfChainNext({ startedAt: t0, round: 4 }, { did: true }, t0 + 60e3), null, '到 4 轮就停');
  assert.equal(selfChainNext({ startedAt: t0, round: 2 }, { did: true }, t0 + 15 * 60e3), null, '过了 15 分钟就停');
  assert.deepEqual(selfChainLimits({}), SELF_CHAIN_DEFAULTS);
  assert.deepEqual(selfChainLimits({ selfChain: { maxRounds: 9, maxMin: 60 } }), { maxRounds: 5, maxMs: 30 * 60e3 }, '配置也夹在 5 轮、30 分钟以内');
  assert.equal(selfChainLimits({ selfChain: { maxRounds: 1 } }).maxRounds, 1);
  ok('自己醒连着：做了事、没说下次醒 / 去睡了才接着，最多 4 轮、15 分钟');
}

// ── sister.mjs 里接上的地方 ──
{
  const src = read('sister/sister.mjs');
  assert.match(src, /这次醒来没有人等你。/);
  assert.match(src, /你上一次自己动笔（碎碎念、札记、日记、作品）是 /);
  assert.match(src, /penFactsLine\(\{ ramblingText: rt, growthRows: readGrowthFile\(MY_GROWTH\)/);
  assert.match(src, /今天的碎碎念会跟着你到明天，换了会话也在/);
  assert.match(src, /sectionOnce\('myRambling'/);
  assert.match(src, /else if \(st\.selfChain\) \{ st\.selfChain = null;/, '被人叫走：这一阵收掉');
  assert.match(src, /if \(ev\.type === 'created'\) st\.lastPenAt = Date\.now\(\)/);
  ok('sister.mjs：说说事实、睡前一句、自己醒带碎碎念、动笔时间、被人叫走收掉连着的那一阵都接上了');
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 项`);
