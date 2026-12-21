// 棋盘上的事往哪递（2026-11-05 修：小房子里姐妹俩下棋，姐姐每走一步都去叫醒妹妹的老爹私聊）。
// 只用临时目录，不碰活的桥接、活的 config.json、共享/棋局。跑法：node scripts/test-chess-route.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { startGame, makeMove, offerDraw, pendingNotes, markNoted } from '../src/chess-game.js';
import { recordChessRoom, guessGameOf, fishChessTarget, chessActedAt, planChessNotes, CHESS_NOTE_TIMING } from '../src/chess-route.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
const OWNER = 'private:10001', HOUSE = 'group:20002', OTHER = 'group:30003';
let pass = 0;
const ok = (name) => { pass += 1; console.log(`✅ ${name}`); };

function tmpRoot() {
  const r = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-route-'));
  fs.mkdirSync(path.join(r, 'state'), { recursive: true });
  fs.writeFileSync(path.join(r, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: 0 }));
  return r;
}

/** 照着桥接 chessNoteTimer 的做法模拟妹妹那边：每 5 秒看一次，记下叫醒了哪个会话几次、挂了几段顺带。 */
function fishSim(root, { running = () => false } = {}) {
  const heard = new Map(), wakes = {}, rides = {}, injects = {};
  const tick = (now) => {
    const notes = pendingNotes(root, 'fish');
    if (!notes.length) return;
    const steps = planChessNotes({ notes, targetOf: (n) => fishChessTarget(root, n, { ownerKey: OWNER, houseKey: HOUSE }), running, heardAt: (k, from) => heard.get(`${k}|${from}`) || 0, actedAt: (g) => chessActedAt(root, 'fish', g), rnow: now, now });
    for (const s of steps) {
      if (s.action === 'wait') continue;
      markNoted(root, 'fish', s.notes);
      if (s.action === 'wake') wakes[s.key] = (wakes[s.key] || 0) + 1;
      if (s.action === 'ride') rides[s.key] = (rides[s.key] || 0) + 1;
      if (s.action === 'inject') injects[s.key] = (injects[s.key] || 0) + 1;
    }
  };
  return { heard, wakes, rides, injects, tick };
}

const runTicks = (sim, from, to) => { for (let t = from; t <= to; t += 5000) sim.tick(t); };

// ── 1. 13:13 那种：小房子里你来我往 5 步 → 老爹私聊不被叫醒，小房子最多叫醒一次 ──
{
  const root = tmpRoot();
  const sim = fishSim(root);
  let t = Date.UTC(2026, 10, 5, 5, 13);
  const g = startGame(root, { white: 'sister', black: 'fish', by: 'sister', now: t });
  recordChessRoom(root, 'sister', HOUSE, { game: g.id, now: t });
  sim.heard.set(`${HOUSE}|sister`, t + 2000); // 姐姐在群里说「来下棋」
  runTicks(sim, t, t + 30000);
  const sisterMoves = ['e4', 'Nf3', 'Bc4', 'd3', 'O-O'], fishMoves = ['e5', 'Nc6', 'Bc5', 'd6', 'Nf6'];
  for (let i = 0; i < 5; i += 1) {
    t += 40000;
    makeMove(root, { game: g.id, by: 'sister', move: sisterMoves[i], now: t });
    recordChessRoom(root, 'sister', HOUSE, { game: g.id, now: t });
    sim.heard.set(`${HOUSE}|sister`, t + 3000); // 走完在群里发棋盘、说一句
    runTicks(sim, t, t + 25000);
    t += 30000;
    makeMove(root, { game: g.id, by: 'fish', move: fishMoves[i], now: t });
    recordChessRoom(root, 'fish', HOUSE, { game: g.id, now: t }); // 桥接从事件流里看到她在小房子调了 chess
  }
  runTicks(sim, t, t + 120000);
  assert.equal(sim.wakes[OWNER] || 0, 0, '老爹私聊一次都不被叫醒');
  assert.ok((sim.wakes[HOUSE] || 0) <= 1, `小房子最多叫醒一次（实际 ${sim.wakes[HOUSE] || 0}）`);
  assert.ok((sim.rides[HOUSE] || 0) >= 1, '姐姐在群里刚说过话的那几步挂到小房子下一次叫醒顺带');
  assert.equal(pendingNotes(root, 'fish').length, 0, '都处理掉了，不会一直攒着');
  ok('小房子里你来我往 5 步：老爹私聊 0 次，小房子叫醒不超过 1 次，其余顺带');
}

// ── 2. 跟老爹下的棋照旧递到老爹私聊 ──
{
  const root = tmpRoot();
  const sim = fishSim(root);
  const t = Date.UTC(2026, 10, 5, 6, 0);
  const g = startGame(root, { white: 'owner', black: 'fish', by: 'owner', now: t }); // 老爹在控制台开的，没有会话
  runTicks(sim, t, t + 30000);
  assert.equal(sim.wakes[OWNER], 1, '老爹开的局：叫醒老爹私聊一次');
  makeMove(root, { game: g.id, by: 'owner', move: 'd4', now: t + 40000 });
  runTicks(sim, t + 40000, t + 80000);
  assert.equal(sim.wakes[OWNER], 2, '老爹走了一步：再叫醒老爹私聊');
  assert.equal(sim.wakes[HOUSE] || 0, 0, '不去小房子');
  ok('跟老爹下的：开局、走子都递到老爹私聊');
}

// ── 3. 在老爹私聊里开的、跟姐姐下的：递回老爹私聊；在别的群开的：递到那个群 ──
{
  const root = tmpRoot();
  const t = Date.UTC(2026, 10, 5, 7, 0);
  const g = startGame(root, { white: 'fish', black: 'sister', by: 'fish', now: t });
  recordChessRoom(root, 'fish', OWNER, { now: t - 1000 }); // 开局那一下还没有 id，只记「最近一次」
  makeMove(root, { game: g.id, by: 'fish', move: 'e4', now: t + 1000 });
  recordChessRoom(root, 'fish', OWNER, { game: guessGameOf(root, 'fish', {}) || g.id, now: t + 1000 });
  makeMove(root, { game: g.id, by: 'sister', move: 'e5', now: t + 60000 });
  const [n] = pendingNotes(root, 'fish');
  assert.equal(fishChessTarget(root, n, { ownerKey: OWNER, houseKey: HOUSE }), OWNER, '在老爹私聊里下的递回老爹私聊');

  const root2 = tmpRoot();
  const g2 = startGame(root2, { white: 'sister', black: 'fish', by: 'sister', now: t });
  recordChessRoom(root2, 'sister', OTHER, { game: g2.id, now: t });
  const [n2] = pendingNotes(root2, 'fish');
  assert.equal(fishChessTarget(root2, n2, { ownerKey: OWNER, houseKey: HOUSE }), OTHER, '她还没动过：姐姐在哪个群开的就递那个群');
  assert.equal(fishChessTarget(root2, n2, { ownerKey: OWNER, houseKey: HOUSE, allowed: (k) => k !== OTHER }), HOUSE, '那个群叫不了：退到小房子');
  assert.notEqual(fishChessTarget(root2, n2, { ownerKey: OWNER, houseKey: '' }), OWNER, '跟姐姐下的、不在老爹私聊动过：永远不去老爹私聊');
  ok('在哪下的递回哪：老爹私聊里开的回老爹私聊，别的群开的去那个群，跟姐姐下的不去老爹私聊');
}

// ── 4. 没人在群里说话：几步合成一条，叫醒一次；正在说话就递进去；她已经自己走过就不递 ──
{
  const root = tmpRoot();
  const sim = fishSim(root);
  const t = Date.UTC(2026, 10, 5, 8, 0);
  const g = startGame(root, { white: 'fish', black: 'sister', by: 'fish', now: t });
  recordChessRoom(root, 'fish', HOUSE, { game: g.id, now: t });
  makeMove(root, { game: g.id, by: 'fish', move: 'e4', now: t + 1000 });
  recordChessRoom(root, 'fish', HOUSE, { game: g.id, now: t + 1000 });
  makeMove(root, { game: g.id, by: 'sister', move: 'e5', now: t + 10000 });
  offerDraw(root, { game: g.id, by: 'sister', now: t + 15000 });
  runTicks(sim, t + 10000, t + 30000);
  assert.equal(sim.wakes[HOUSE] || 0, 0, '最新一条刚来不到 20 秒，先攒着');
  runTicks(sim, t + 35000, t + 60000);
  assert.equal(sim.wakes[HOUSE], 1, '两条合成一次叫醒');

  const root2 = tmpRoot();
  const sim2 = fishSim(root2, { running: (k) => k === HOUSE });
  const g2 = startGame(root2, { white: 'fish', black: 'sister', by: 'fish', now: t });
  recordChessRoom(root2, 'fish', HOUSE, { game: g2.id, now: t });
  makeMove(root2, { game: g2.id, by: 'fish', move: 'd4', now: t + 1000 });
  makeMove(root2, { game: g2.id, by: 'sister', move: 'd5', now: t + 5000 });
  sim2.tick(t + 6000);
  assert.equal(sim2.injects[HOUSE], 1, '那个会话正在说话：马上递进去');
  assert.equal(sim2.wakes[HOUSE] || 0, 0, '递进去了就不叫醒');

  const root3 = tmpRoot();
  const sim3 = fishSim(root3);
  const g3 = startGame(root3, { white: 'fish', black: 'sister', by: 'fish', now: t });
  makeMove(root3, { game: g3.id, by: 'fish', move: 'c4', now: t + 1000 });
  makeMove(root3, { game: g3.id, by: 'sister', move: 'c5', now: t + 5000 });
  makeMove(root3, { game: g3.id, by: 'fish', move: 'Nc3', now: t + 8000 });
  recordChessRoom(root3, 'fish', HOUSE, { game: g3.id, now: t + 8000 });
  runTicks(sim3, t + 10000, t + 60000);
  assert.equal(Object.keys(sim3.wakes).length, 0, '她在群里看到已经走了：不再叫');
  assert.equal(pendingNotes(root3, 'fish').length, 0, '记成说过了');
  ok('几步合成一条；正在说话就递进去；她已经自己走过的不递');
}

// ── 5. 两边对称、空的 ownerHome 不发、源码接线 ──
{
  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  const sister = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  const mcpSister = fs.readFileSync(path.join(ROOT, 'sister', 'qq-mcp.mjs'), 'utf8');
  const bi = bridge.indexOf('const chessNoteTimer');
  const timer = bridge.slice(bi, bridge.indexOf('chessNoteTimer.unref', bi));
  assert.ok(!timer.includes('ownerHome'), '棋局通知不再借 ownerHome、不碰 ownerHomePendingText');
  assert.ok(timer.includes("scheduleWakeV2(s.key, 'chess')") && timer.includes('planChessNotes'), '妹妹那边用唤醒理由 chess、按 chess-route 的规矩');
  assert.ok(bridge.includes("if (reason === 'chess') {") && /chess: \d+/.test(bridge), '唤醒理由 chess 有正文、有优先级');
  const wakeHead = bridge.slice(bridge.indexOf('async function sendWakePromptV2('), bridge.indexOf('async function sendWakePromptV2(') + 900);
  assert.ok(wakeHead.includes("if (reason === 'ownerHome' && (!ownerHomePendingText || (ownerHomePendingKey && ownerHomePendingKey !== key))) {"), 'ownerHome 那段已经被带走了就不发空唤醒');
  assert.ok(wakeHead.includes("if (reason === 'chess' && !chessPendingV2.get(key)?.length) {"), 'chess 那段已经被带走了就不发空唤醒');
  assert.match(bridge, /TIMER_WAKE_REASONS = new Set\(\[[^\]]*'ownerHome', 'chess'(, 'family')?\]\)/, '繁忙时暂存的 ownerHome / chess 回合结束照样补排（不靠未读）');
  assert.ok(bridge.includes('recordChessFromStreamV2(key, frame.event)'), '桥接从 DSH 事件流里记她在哪个会话动的棋');
  assert.ok(sister.includes('planChessNotes') && sister.includes('chessNote') && sister.includes('chessHeard.set'), '姐姐那边同一套：攒、群里看得到就顺带');
  assert.ok(/recordChessRoom\(root, (?:'sister'|WHO)/.test(mcpSister), '姐姐的 chess 工具记她在哪下的');
  assert.equal(CHESS_NOTE_TIMING.quietMs, 20e3);
  ok('两边都按 chess-route 的规矩；不借 ownerHome；空的 ownerHome / chess 唤醒不发');
}

console.log(`\n全部通过：${pass} 组`);
