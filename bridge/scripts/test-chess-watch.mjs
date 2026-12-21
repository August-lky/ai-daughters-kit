// 12-16 老大：两个人下棋，第三个人在旁边观战、吐槽。临时目录，不碰活的棋局和家。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { chessAction, pendingNotes, markNoted, loadGame, describeGame } from '../src/chess-game.js';
import { readWhere, goTo } from '../src/home.js';

let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-watch-')); fs.mkdirSync(path.join(d, 'state'), { recursive: true }); fs.writeFileSync(path.join(d, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: 0 })); return d; };
const err = (fn) => { try { fn(); } catch (e) { return e.message; } assert.fail('应该做不了'); };
const texts = (root, who) => pendingNotes(root, who).map((n) => n.text);

// ① 姐姐和妹妹开局：三妹知道一声；她坐过去看，之后每一步都告诉她
{
  const root = tmp();
  const now = Date.UTC(2026, 11, 16, 6, 0);
  const g0 = chessAction(root, 'sister', { action: 'start', white: 'sister', black: 'fish' }, { now }).game;
  assert.deepEqual(texts(root, 'sanmei'), ['大姐和二姐在客厅棋桌开了一盘国际象棋（大姐执白）'], '开局家里第三个人知道一声');
  markNoted(root, 'sanmei', pendingNotes(root, 'sanmei'));

  chessAction(root, 'sister', { action: 'move', move: 'e4' }, { now: now + 60e3 });
  assert.equal(texts(root, 'sanmei').length, 0, '没坐过去看就不一步一步告诉她');

  const w = chessAction(root, 'sanmei', { action: 'watch' }, { now: now + 120e3 });
  assert.match(w.text, /看大姐和二姐下/);
  assert.match(w.text, /1\. e4/, '坐过去就看得到棋盘');
  assert.equal(readWhere(root, 'sanmei')?.spot, '白色圆凳', '坐在自己那只白圆凳上');
  assert.ok(texts(root, 'fish').some((t) => /三妹坐到棋桌边来看了/.test(t)), '下棋的知道她来看了');
  assert.ok(texts(root, 'sister').some((t) => /三妹坐到棋桌边来看了/.test(t)));
  assert.match(err(() => chessAction(root, 'fish', { action: 'watch' })), /这一盘有你/, '自己在下的不用看');

  chessAction(root, 'fish', { action: 'move', move: 'e5' }, { now: now + 180e3 });
  assert.deepEqual(texts(root, 'sanmei'), ['二姐走了 e5'], '在旁边看着，每一步都告诉她（不说「轮到你」）');
  assert.equal(pendingNotes(root, 'sanmei')[0].from, 'fish', '是谁的动静记对了（不是「对手」）');
  assert.equal(loadGame(root, g0.id).watchers.length, 1);
  ok('开局告诉一声、坐白圆凳观战、每步告诉她、下棋的知道她来了');

  // ② 吐槽：下棋的两个都听得到；下棋的也能回嘴，她听得到
  markNoted(root, 'sanmei', pendingNotes(root, 'sanmei'));
  markNoted(root, 'fish', pendingNotes(root, 'fish'));
  markNoted(root, 'sister', pendingNotes(root, 'sister'));
  const s = chessAction(root, 'sanmei', { action: 'say', text: '二姐这步跟大姐一模一样，抄作业？' }, { now: now + 200e3 });
  assert.match(s.text, /大姐、二姐听得到|二姐、大姐听得到/);
  assert.deepEqual(texts(root, 'fish'), ['三妹在棋桌边说：「二姐这步跟大姐一模一样，抄作业？」']);
  assert.deepEqual(texts(root, 'sister'), ['三妹在棋桌边说：「二姐这步跟大姐一模一样，抄作业？」']);
  chessAction(root, 'fish', { action: 'say', text: '这叫对称美' }, { now: now + 220e3 });
  assert.deepEqual(texts(root, 'sanmei'), ['二姐在棋桌边说：「这叫对称美」'], '回嘴她也听得到');
  assert.match(describeGame(loadGame(root, g0.id), 'sister'), /在旁边看的：三妹/);
  assert.match(describeGame(loadGame(root, g0.id), 'sister'), /棋桌边刚说的：三妹「二姐这步/);
  assert.match(err(() => chessAction(root, 'sanmei', { action: 'say' })), /say 要写 text/);
  ok('观战的吐槽下棋的都听得到，下棋的回嘴她也听得到，看棋盘时带着');

  // ③ 起身走了就不再一步一步告诉她；认输时还在看的人知道结果
  markNoted(root, 'sanmei', pendingNotes(root, 'sanmei'));
  goTo(root, 'sanmei', 'kitchen', { now: now + 300e3 });
  chessAction(root, 'sister', { action: 'move', move: 'Nf3' }, { now: now + 360e3 });
  assert.equal(texts(root, 'sanmei').length, 0, '走开了就不告诉每一步');
  assert.equal(loadGame(root, g0.id).watchers.length, 0, '名单里也去掉了');
  chessAction(root, 'sanmei', { action: 'watch' }, { now: now + 400e3 });
  chessAction(root, 'fish', { action: 'resign' }, { now: now + 420e3 });
  assert.deepEqual(texts(root, 'sanmei'), ['二姐认输了，大姐赢'], '坐回来看，认输也告诉她');
  ok('起身走开就不再告诉每一步，坐回来接着看，结果也知道');
}

// ④ 没在下的棋：watch 说没人在下；没坐过去直接 say 就先坐过去
{
  const root = tmp();
  const now = Date.UTC(2026, 11, 16, 8, 0);
  assert.match(err(() => chessAction(root, 'sanmei', { action: 'watch' })), /现在没有人在下棋/);
  chessAction(root, 'fish', { action: 'start', white: 'fish', black: 'sanmei', kind: 'xiangqi' }, { now });
  assert.deepEqual(texts(root, 'sister'), ['妹妹和三妹在客厅棋桌开了一盘中国象棋（妹妹执红）'], '谁不在下谁知道一声');
  markNoted(root, 'sister', pendingNotes(root, 'sister'));
  chessAction(root, 'sister', { action: 'say', text: '三妹别让她，她悔棋' }, { now: now + 60e3 });
  assert.equal(readWhere(root, 'sister')?.spot, '橘色圆凳', '直接插嘴就先坐到棋桌边');
  assert.ok(texts(root, 'sanmei').some((t) => t === '大姐在棋桌边说：「三妹别让她，她悔棋」'));
  chessAction(root, 'fish', { action: 'move', move: '炮二平五' }, { now: now + 120e3 });
  assert.deepEqual(texts(root, 'sister'), ['妹妹走了 炮二平五'], '中国象棋也一样告诉在看的');
  ok('没人下时说清楚、直接插嘴会先坐过去、中国象棋也观战');
}

console.log(`全部通过：${passed} 组`);
