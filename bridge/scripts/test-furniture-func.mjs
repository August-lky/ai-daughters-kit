// 2026-11-08 家具的实际功能：钢琴弹成声音、喝水进身体、下棋走到棋桌、棋盘跟着棋局。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { parseScore, midiOf, tonicOf, renderPiano, wavBuffer, playPiano, SAMPLE_RATE, PIANO_TOOL } from '../src/piano.js';
import { kitchenAction, drink } from '../src/kitchen.js';
import { chessAction, boardView } from '../src/chess-game.js';
import { readWhere } from '../src/home.js';
import { physioFromMoment } from '../src/physio/shadow.js';
import { chessParts, goodsParts, FURNITURE } from '../public/home3d/interior.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'furn-'));
let n = 0;
const fresh = () => { n += 1; const r = path.join(tmp, `r${n}`); fs.mkdirSync(r, { recursive: true }); return r; };

{
  assert.equal(midiOf('1'), 60); assert.equal(midiOf('5'), 67); assert.equal(midiOf("1'"), 72); assert.equal(midiOf('1,'), 48); assert.equal(midiOf('#4'), 66); assert.equal(midiOf('b7'), 70); assert.equal(midiOf("1''"), 84); assert.equal(midiOf('8'), null);
  assert.equal(midiOf('1', tonicOf('G')), 67); assert.equal(tonicOf('1=Bb'), 10); assert.equal(tonicOf('c'), 0); assert.equal(tonicOf('H'), null);
  const p = parseScore("1 2_ 3__ 5. - | 0 [1 3 5] [1' 5,]_");
  assert.deepEqual(p.map((x) => x.beats), [1, 0.5, 0.25, 2.5, 1, 1, 0.5]);
  assert.deepEqual(p[4].midis, []);
  assert.deepEqual(p[5].midis, [60, 64, 67]);
  assert.deepEqual(p[6].midis, [72, 55]);
  assert.throws(() => parseScore(''), /空的/);
  assert.throws(() => parseScore('- 1'), /开头不能/);
  assert.throws(() => parseScore('1 x 3'), /看不懂/);
  ok('谱子看得懂：音高、升降、八度、半拍、附点、拖长、休止、和弦，写错照实说');
}

{
  const r = renderPiano('1 1 5 5 | 6 6 5 -', { bpm: 120 });
  assert.equal(r.count, 7);
  assert.ok(Math.abs(r.seconds - 6.2) < 0.2, `${r.seconds} 秒`);
  let peak = 0, energy = 0;
  for (const v of r.samples) { peak = Math.max(peak, Math.abs(v)); energy += v * v; assert.ok(Number.isFinite(v)); }
  assert.ok(peak > 0.8 && peak <= 0.86, '音量归一');
  assert.ok(energy / r.samples.length > 1e-3, '真有声音');
  // 真的是这个音：第一拍里 C4（261.6Hz）的能量比旁边的音强
  const seg = r.samples.slice(2000, 8000), power = (f) => { let a = 0, b = 0; seg.forEach((v, i) => { a += v * Math.cos(2 * Math.PI * f * i / SAMPLE_RATE); b += v * Math.sin(2 * Math.PI * f * i / SAMPLE_RATE); }); return a * a + b * b; };
  assert.ok(power(261.63) > power(311.13) * 20, '弹的是 do');
  assert.throws(() => renderPiano('1 '.repeat(300), { bpm: 60 }), /秒以内/);
  assert.throws(() => renderPiano('1', { tonic: 'Z' }), /看不懂/);
  const w = wavBuffer(new Float32Array([0, 1, -1]));
  assert.equal(w.toString('ascii', 0, 4), 'RIFF'); assert.equal(w.readUInt32LE(24), SAMPLE_RATE); assert.equal(w.length, 50);
  const root = fresh(), f = playPiano(root, { notes: '1 2 3', title: '试音' });
  assert.ok(fs.statSync(f.file).size > 10000); assert.match(f.name, /^piano\/[0-9a-f]+\.wav$/); assert.match(f.text, /试音/);
  assert.equal(PIANO_TOOL.name, 'piano');
  ok('钢琴：弹出来的是真的音，音量对，太长、调不对照实说，存进语音库');
}

{
  const root = fresh(), O = { now: Date.UTC(2026, 10, 8), skewMs: 0 };
  fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
  assert.match(kitchenAction(root, 'fish', { action: 'drink' }, O), /温水/);
  assert.match(drink(root, 'sister', { name: '凉白开' }, O).text, /凉白开/);
  const row = fs.readFileSync(path.join(root, '共享', '家', '动静-fish.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).at(-1);
  assert.equal(row.kind, 'drink');
  assert.deepEqual(physioFromMoment(row), [{ type: 'drink', what: '温水' }]);
  ok('喝水：记进动静，身体影子算一次喝水');
}

{
  const root = fresh(), O = { now: Date.UTC(2026, 10, 8), skewMs: 0 };
  assert.equal(boardView(root, O), null);
  assert.equal(chessParts(null).filter((p) => p.tag === 'chessPiece').length, 0, '没下棋就空棋盘');
  const r = chessAction(root, 'fish', { action: 'start', white: 'fish', black: 'sister' }, O);
  assert.equal(readWhere(root, 'fish').spot, '蓝色圆凳', '开局坐到自己的凳子');
  let v = boardView(root, O);
  assert.equal(v.pieces.length, 32); assert.equal(v.kind, 'chess'); assert.equal(v.flip, false);
  chessAction(root, 'fish', { action: 'move', game: r.game.id, move: 'e4' }, O);
  chessAction(root, 'sister', { action: 'move', game: r.game.id, move: 'd5' }, O);
  chessAction(root, 'fish', { action: 'move', game: r.game.id, move: 'exd5' }, O);
  assert.equal(readWhere(root, 'sister').spot, '橘色圆凳');
  v = boardView(root, O);
  assert.equal(v.pieces.length, 31, '吃掉一个，桌上少一个');
  assert.ok(v.pieces.some((p) => p.x === 3 && p.y === 3 && p.c === 'w' && p.t === 'p'), '白兵真走到了 d5');
  assert.equal(chessParts(v).filter((p) => p.tag === 'chessPiece').length, 62);
  assert.ok(goodsParts(null, 1, v).some((p) => p.tag === 'chessPiece'), '没有洗漱数据也摆得出棋');
  const root2 = fresh();
  chessAction(root2, 'sister', { action: 'start', white: 'sister', black: 'fish', kind: 'xiangqi' }, O);
  const x = boardView(root2, O);
  assert.equal(x.kind, 'xiangqi'); assert.equal(x.pieces.length, 32); assert.equal(x.flip, true, '姐姐执红：红方转到她那边');
  assert.equal(x.pieces.filter((p) => p.c === 'w').length, 16);
  assert.ok(x.pieces.filter((p) => p.c === 'w').every((p) => p.y >= 5), '红方在下半边（转之前）');
  ok('下棋：走到自己的圆凳，桌上的棋子跟着真实棋局，吃子会少，象棋也摆得对');
}

{
  assert.equal(FURNITURE.fishDesk.panel, 'fishlog');
  for (const [file, who] of [['src/mcp-snowluma-safe.js', 'fish'], ['sister/qq-mcp.mjs', 'sister']]) {
    const s = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.match(s, /PIANO_TOOL\.name/, `${file} 有钢琴`);
    assert.match(s, new RegExp(`sitDown\\(root, ${who === 'sister' ? "(?:'sister'|WHO)" : `'${who}'`}, text`), `${file} 能坐`);
    assert.match(s, new RegExp(`writeFishLog\\(root, ${who === 'sister' ? "(?:'sister'|WHO)" : `'${who}'`}, text\\)`), `${file} 能写看鱼日记`);
    assert.match(s, /'eat', 'drink', 'tea'/, `${file} 能喝水`);
  }
  ok('姐妹两边都接上了');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 组`);
