// 姐姐那边老大私聊插队（2026-10-30 收尾，老大）的测试：
//   ① src/priority-chain.js：等着的任务按优先级排、同级先来后到、正在跑的不打断、出错不断链、插队会报；
//   ② src/midnote.js：回合中途递话的小文件——取走就删、过期不递、同时取只有一个拿到、清得掉；
//   ③ sister/sister.mjs 里的接线（serial 走优先链、老大的 flush 带优先、递话的条件）：把那一段原样抽出来，配上假的依赖跑；
//   ④ sister/qq-mcp.mjs 的工具返回会带上递话、sister/config.json 里开关默认开、sister.mjs 的 queue() 接了线。
// 不起任何 claude、不碰真的 sister/state、不联网。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createPriorityChain } from '../src/priority-chain.js';
import { putMidNote, takeMidNote, clearMidNote } from '../src/midnote.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const tick = (ms = 0) => new Promise((resolve) => setTimeout(resolve, ms));
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-first-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 临时目录 */ } });

/** 一个可以手动放行的任务：started 记开始顺序，done 放行 */
function gate(order, name) {
  let release;
  const wait = new Promise((resolve) => { release = resolve; });

  return { fn: async () => { order.push(`start:${name}`); await wait; order.push(`end:${name}`); }, release };
}

// ───────── ① 优先链 ─────────
{
  const order = [];
  const jumps = [];
  const chain = createPriorityChain({ onJump: (j) => jumps.push(j) });
  const a = gate(order, 'A');
  const pa = chain.run(a.fn, { tag: 'group' });
  await tick();
  assert.equal(chain.running(), true);
  assert.equal(chain.current().tag, 'group');
  const pb = chain.run(async () => { order.push('B'); }, { tag: 'group2' });
  const pc = chain.run(async () => { order.push('C'); }, { tag: 'fish' });
  const pd = chain.run(async () => { order.push('D'); }, { priority: 100, tag: 'owner' });
  const pe = chain.run(async () => { order.push('E'); }, { priority: 100, tag: 'owner' });
  assert.deepEqual(chain.waitingTags(), ['owner', 'owner', 'group2', 'fish'], '老大的排在所有等着的前面，两个老大的先来后到');
  assert.equal(chain.size(), 4);
  assert.deepEqual(order, ['start:A'], '正在跑的 A 没被打断');
  a.release();
  await Promise.all([pa, pb, pc, pd, pe]);
  assert.deepEqual(order, ['start:A', 'end:A', 'D', 'E', 'B', 'C']);
  assert.equal(jumps.length, 2, '两次插队都报了');
  assert.deepEqual(jumps[0], { tag: 'owner', priority: 100, ahead: 0, passed: ['group2', 'fish'] });
  assert.deepEqual(jumps[1].passed, ['group2', 'fish'], '第二个老大的越过的是同样两个（没越过第一个老大）');
  assert.equal(jumps[1].ahead, 1);
  assert.equal(chain.stats().jumped, 2);
  ok('优先链：老大的排最前、同级先来后到、正在跑的不打断');
}

{
  const order = [];
  const chain = createPriorityChain();
  const a = gate(order, 'A');
  const pa = chain.run(a.fn);
  await tick();
  const ps = [chain.run(async () => { order.push('B'); }), chain.run(async () => { order.push('C'); }), chain.run(async () => { order.push('D'); })];
  a.release();
  await Promise.all([pa, ...ps]);
  assert.deepEqual(order, ['start:A', 'end:A', 'B', 'C', 'D']);
  assert.equal(chain.stats().jumped, 0);
  ok('没有优先级的时候跟原来的串行链一样：纯先来后到');
}

{
  const logs = [];
  const order = [];
  const chain = createPriorityChain({ log: (...a) => logs.push(a.join(' ')) });
  const p1 = chain.run(async () => { throw new Error('炸了'); });
  const p2 = chain.run(async () => { order.push('after'); });
  await Promise.all([p1, p2]);
  assert.deepEqual(order, ['after'], '前一件出错不断链');
  assert.ok(logs.some((l) => l.includes('炸了')), '出错记了日志');
  let startedSync = false;
  const p3 = chain.run(async () => { startedSync = true; });
  assert.equal(startedSync, false, 'run() 返回时任务还没开始（跟原来 chain.then 一样是异步开跑）');
  await p3;
  assert.equal(chain.running(), false);
  assert.equal(chain.size(), 0);
  ok('优先链：出错只记日志不断链；异步开跑');
}

{
  const chain = createPriorityChain({ onJump: () => { throw new Error('记日志坏了'); } });
  const order = [];
  const a = gate(order, 'A');
  const pa = chain.run(a.fn);
  await tick();
  const pb = chain.run(async () => { order.push('B'); });
  const pd = chain.run(async () => { order.push('D'); }, { priority: 5 });
  a.release();
  await Promise.all([pa, pb, pd]);
  assert.deepEqual(order, ['start:A', 'end:A', 'D', 'B'], '报插队时出错不影响排队');
  ok('优先链：onJump 出错不影响排队');
}

// ───────── ② 递话的小文件 ─────────
{
  const file = path.join(tmp, 'mid-note.json');
  assert.equal(takeMidNote(file), '', '没有话：空');
  assert.equal(putMidNote(file, '  老大在私聊找你  '), true);
  assert.equal(putMidNote(file, '   '), false, '空话不写');
  const t = takeMidNote(file);
  assert.equal(t, '\n\n[顺带一句：老大在私聊找你]');
  assert.equal(takeMidNote(file), '', '取走就删，只递一次');
  assert.ok(!fs.existsSync(file));
  putMidNote(file, '旧的话', { now: 1000 });
  assert.equal(takeMidNote(file, { now: 1000 + 6 * 60e3 }), '', '过期了不递');
  assert.ok(!fs.existsSync(file), '过期的也清掉');
  putMidNote(file, '后写的覆盖先写的');
  putMidNote(file, '后写的');
  assert.match(takeMidNote(file), /后写的\]$/);
  putMidNote(file, '没递出去的');
  clearMidNote(file);
  assert.equal(takeMidNote(file), '');
  clearMidNote(file); // 没有也不报错
  fs.writeFileSync(file, '{坏的');
  assert.equal(takeMidNote(file), '', '读坏了当没有');
  assert.ok(!fs.existsSync(file));
  putMidNote(file, '同时取');
  const both = [takeMidNote(file), takeMidNote(file)].filter(Boolean);
  assert.equal(both.length, 1, '两个工具同时取只有一个拿到');
  assert.ok(!/排队|队列|名额|并发|优先|控制台|花费/.test('老大在私聊找你，正等着呢。这边你想先收尾，还是先过去回他，你自己定。'), '家常话，不带运维词');
  ok('递话小文件：取走就删、过期不递、覆盖、清得掉、坏文件当没有、同时取只有一个拿到');
}

// ───────── ③ sister.mjs 里的接线（把那一段原样抽出来跑） ─────────
const src = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
const start = src.indexOf('  const OWNER_PRIORITY = 100;');
const endMarker = '    } catch { /* 递话是锦上添花，出错不能影响收消息 */ }\n  }\n';
const end = src.indexOf(endMarker, start) + endMarker.length;
assert.ok(start > 0 && end > start, '找到 sister.mjs 里 serial / 递话那一段');
const region = src.slice(start, end);

function build(cfg = {}) {
  const logs = [];
  const noteFile = path.join(tmp, `note-${Math.random().toString(36).slice(2)}.json`);
  const make = new Function('deps', `
    const { cfg, log, createPriorityChain, putMidNote, clearMidNote, MID_NOTE_FILE, OWN } = deps;
    let claudeBusy = false;
    ${region}
    return {
      serial, nudgeOwnerWaiting, ownerJobOpts, jobChain,
      setBusy: (v) => { claudeBusy = v; },
      state: () => ({ running, ownerNudged })
    };`);
  const api = make({ cfg, log: (...a) => logs.push(a.join(' ')), createPriorityChain, putMidNote, clearMidNote, MID_NOTE_FILE: noteFile, OWN: () => '老大' });

  return { ...api, logs, noteFile };
}

{
  // 排队顺序：A 在跑，群 / 小鲸鱼 / 自己醒在等，老大来了 → 老大先于它们
  const s = build({});
  const order = [];
  const a = gate(order, 'A');
  const pa = s.serial(a.fn, { tag: 'group:1' });
  await tick();
  const ps = [
    s.serial(async () => { order.push('group2'); }, { tag: 'group:2' }),
    s.serial(async () => { order.push('fish'); }, { tag: 'fish' }),
    s.serial(async () => { order.push('self'); })
  ];
  ps.push(s.serial(async () => { order.push('owner'); }, s.ownerJobOpts()));
  a.release();
  await Promise.all([pa, ...ps]);
  assert.deepEqual(order, ['start:A', 'end:A', 'owner', 'group2', 'fish', 'self']);
  assert.ok(s.logs.some((l) => /老大的私聊排到了最前（越过了 3 件/.test(l)), s.logs.join('\n'));
  ok('接线：老大私聊的 flush 带优先，插到群 / 小鲸鱼 / 自己醒等着的任务前面；正在跑的不打断');
}

{
  const s = build({ ownerFirst: { enabled: false } });
  const order = [];
  const a = gate(order, 'A');
  const pa = s.serial(a.fn, { tag: 'group:1' });
  await tick();
  const ps = [s.serial(async () => { order.push('group2'); }, { tag: 'group:2' }), s.serial(async () => { order.push('owner'); }, s.ownerJobOpts())];
  a.release();
  await Promise.all([pa, ...ps]);
  assert.deepEqual(order, ['start:A', 'end:A', 'group2', 'owner'], '开关关了：老样子，纯先来后到');
  assert.equal(s.ownerJobOpts().priority, undefined);
  ok('开关 ownerFirst.enabled=false：老样子');
}

{
  // 递话：她正在别的回合里（claude 在跑）→ 写一句；一回合一次；回合结束清掉并重置
  const s = build({});
  const order = [];
  const a = gate(order, 'A');
  const pa = s.serial(a.fn, { tag: 'group:1' });
  await tick();
  s.setBusy(true);
  s.nudgeOwnerWaiting();
  assert.ok(fs.existsSync(s.noteFile), '写了一句');
  const written = JSON.parse(fs.readFileSync(s.noteFile, 'utf8')).text;
  assert.match(written, /^老大在私聊找你，正等着呢。这边你想先收尾，还是先过去回他，你自己定。$/);
  assert.ok(!/排队|队列|名额|并发|优先|控制台|花费/.test(written), '家常话，不带运维词');
  assert.equal(s.state().ownerNudged, true);
  fs.unlinkSync(s.noteFile);
  s.nudgeOwnerWaiting();
  assert.ok(!fs.existsSync(s.noteFile), '同一回合不重复递');
  fs.writeFileSync(s.noteFile, JSON.stringify({ text: '没递出去的', at: Date.now() }));
  a.release();
  await pa;
  assert.ok(!fs.existsSync(s.noteFile), '回合结束：没递出去的清掉');
  assert.equal(s.state().ownerNudged, false, '回合结束：重置，下一回合能再递');
  assert.equal(s.state().running, false);
  ok('递话：她在别的回合里才递、一回合一次、回合结束清掉并重置');
}

{
  // 不该递的情况
  for (const [name, cfg, setup] of [
    ['没有回合在跑', {}, async () => {}],
    ['claude 没在跑（在拼提示 / 在发话）', {}, async (s) => { s.setBusy(false); }],
    ['递话开关关了', { ownerFirst: { nudge: false } }, async (s) => { s.setBusy(true); }],
    ['整个插队开关关了', { ownerFirst: { enabled: false } }, async (s) => { s.setBusy(true); }]
  ]) {
    const s = build(cfg);
    const a = gate([], 'A');
    const pa = name === '没有回合在跑' ? Promise.resolve() : s.serial(a.fn, { tag: 'group:1' });
    await tick();
    await setup(s);
    s.nudgeOwnerWaiting();
    assert.ok(!fs.existsSync(s.noteFile), `${name}：不递`);
    a.release();
    await pa;
  }

  // 当前这一回合就是在回老大：不递
  const s = build({});
  const a = gate([], 'A');
  const pa = s.serial(a.fn, s.ownerJobOpts());
  await tick();
  s.setBusy(true);
  s.nudgeOwnerWaiting();
  assert.ok(!fs.existsSync(s.noteFile), '正在回老大的回合里，老大又来一句：不递（本来就在回他）');
  a.release();
  await pa;
  ok('递话：没回合 / claude 没在跑 / 开关关了 / 正在回老大，都不递');
}

{
  // 递话出错不影响收消息
  const s = build({});
  s.setBusy(true);
  assert.doesNotThrow(() => s.nudgeOwnerWaiting());
  ok('递话没有回合在跑也不抛错');
}

// ───────── ④ 源码接线 ─────────
{
  assert.match(src, /if \(peer === 'owner'\) nudgeOwnerWaiting\(\);[\t\v\f\r \u00A0\u1680\u2000-\u200A\u2028\u2029\u202F\u205F\u3000\uFEFF]*\n\s*timers\[peer\] = setTimeout\(\(\) => serial\(\(\) => flush\(peer\), peer === 'owner' \? ownerJobOpts\(\) : \{ tag: peer \}\), wait\);/, 'queue() 里老大来了先递话，再按优先级排 flush');
  assert.match(src, /import \{ createPriorityChain \} from '\.\.\/src\/priority-chain\.js';/);
  assert.match(src, /import \{ putMidNote, clearMidNote \} from '\.\.\/src\/midnote\.js';/);
  assert.ok(!/let chain = Promise\.resolve\(\);/.test(src), '旧的纯 Promise 链没了');
  const mcp = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
  assert.match(mcp, /import \{ takeMidNote \} from '\.\.\/src\/midnote\.js';/);
  assert.match(mcp, /const MID_NOTE_FILE = path\.join\((?:HERE, 'state'|STATE_DIR), 'mid-note\.json'\);/);
  assert.match(mcp, /const ok = \(text\) => \(\{ content: \[\{ type: 'text', text: `\$\{text\}\$\{takeMidNote\(MID_NOTE_FILE\)\}` \}\] \}\);/, '工具返回会带上递话');
  assert.ok(src.includes("const MID_NOTE_FILE = path.join(STATE_DIR, 'mid-note.json');"), '两边指同一个文件（sister/state/mid-note.json）');
  const cfg = JSON.parse(fs.readFileSync(new URL('../sister/config.json', import.meta.url), 'utf8'));
  assert.deepEqual(cfg.ownerFirst, { enabled: true, nudge: true }, 'sister/config.json 里开关默认开');
  ok('源码接线：queue() 先递话再按优先级排、qq-mcp 的工具返回带递话、两边指同一个文件、开关默认开');
}

console.log(`全部通过：${passed} 组`);
