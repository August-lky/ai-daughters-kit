// 中国象棋测试（2026-11-05）：规则（perft、记法、走不了的原因、终局）、对局（kind、老存档、递话不催）、出图、两边工具、控制台、工具集。
// 只用临时目录，不碰真 QQ、真桥接、真 Edge、真 config.json。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Xiangqi, START_FEN, parseFen, toFen, perft, legalMoves, applyMove, toChinese, parseMove, sqName } from '../src/xiangqi-rules.js';
import { renderXiangqi, ensureFonts } from '../src/xiangqi-render.js';
import { chessAction, startGame, makeMove, loadGame, pendingNotes, gameView, describeGame, CHESS_TOOL, CHESS_KINDS, CHESS_DIR_NAME, kindOf } from '../src/chess-game.js';
import { boardPngFor } from '../src/chess-render.js';
import { guessGameOf } from '../src/chess-route.js';
import { createDaughtersConsole } from '../src/daughters-console.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };

const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'xiangqi-')); fs.mkdirSync(path.join(d, 'state'), { recursive: true }); fs.writeFileSync(path.join(d, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: 0 }));

 return d; };

const err = (fn) => { try { fn(); } catch (error) { return error.message; }

 assert.fail('应该走不了'); };

const NUDGE = /快走|该你了吧|加油|建议|好棋|妙|你应该|不如|要不要|别忘了|记得/;

// ① perft：开局走 1-4 步的局面数和公开数据一样
{
  const p = parseFen(START_FEN);
  assert.deepEqual([1, 2, 3, 4].map((d) => perft(p, d)), [44, 1920, 79_666, 3_290_240]);
  assert.equal(toFen(p), START_FEN, 'FEN 读进来写回去一样');
  ok('perft 1-4 = 44 / 1920 / 79666 / 3290240，FEN 往返');
}

// ② 记法：随机下很多局，每个局面每一步合法着法写成中文都能原样认回来；各种写法都认
{
  let s = 20_261_105;
  const rand = () => { s = (s * 1_664_525 + 1_013_904_223) >>> 0;

 return s / 2 ** 32; };

  let checked = 0;

  for (let game = 0; game < 40; game++) {
    let pos = parseFen(START_FEN);

    for (let ply = 0; ply < 120; ply++) {
      const moves = legalMoves(pos);

      if (moves.length === 0) break;

      for (const m of moves) {
        const back = parseMove(pos, toChinese(pos, m));
        assert.deepEqual([back.from, back.to], [m.from, m.to], `${toChinese(pos, m)} 认回来不一样（${toFen(pos)}）`);
        const ic = parseMove(pos, `${sqName(m.from)}${sqName(m.to)}`);
        assert.deepEqual([ic.from, ic.to], [m.from, m.to]);
        checked++;
      }

      pos = applyMove(pos, moves[Math.floor(rand() * moves.length)]);
    }
  }

  assert.ok(checked > 50_000, `核对了 ${checked} 步`);
  const x = new Xiangqi();
  assert.equal(x.move('炮二平五').san, '炮二平五');
  assert.equal(x.move('馬８進７').san, '马8进7', '繁体、全角数字也认');
  assert.equal(x.move('傌2进3').san, '马二进三', '红方写阿拉伯数字也认');
  assert.equal(x.move('b9c7').san, '马2进3', 'ICCS 起止点');
  assert.equal(x.move('i 0 - i 1').san, '车一进一', '起止点中间有空格、横杠也认');
  // 同一路两个车：前车 / 后车
  const y = new Xiangqi('4k4/9/9/9/9/9/R8/9/R8/4K4 w - - 0 1');
  assert.ok(y.moves().includes('前车平五') && y.moves().includes('后车平五'));
  assert.equal(y.move('后车平五').from, 'a1');
  ok(`记法：${checked} 步中文 / 起止点往返都对；繁体、全角、红方阿拉伯数字、前后车都认`);
}

// ③ 走不了会说为什么
{
  const x = new Xiangqi();
  assert.match(err(() => x.move('马三进四')), /第 三 路上没有马/, '没有那一路的子');
  assert.match(err(() => x.move('马2进4')), /蹩马腿/, '马二进四：相在旁边，蹩马腿');
  assert.match(err(() => x.move('兵三平四')), /没过河，还不能横着走/);
  assert.match(err(() => x.move('炮二进六')), /路上有子挡着/);
  assert.match(err(() => x.move('炮二进八')), /往前走 8 步就出棋盘了/);
  assert.match(err(() => x.move('h2h8')), /路上有子挡着/);
  assert.match(err(() => new Xiangqi('3k5/9/9/9/9/9/4p4/9/4C4/5K3 w - - 0 1').move('炮五进二')), /炮吃子要隔着正好一个子/, '炮直接吃卒没有炮架');
  assert.match(err(() => x.move('马二平三')), /马不能「平」/);
  assert.equal(new Xiangqi(x.fen()).move('h2h9').captured, 'n', '隔着炮架能吃马');
  // 蹩马腿
  const legBlock = new Xiangqi('4k4/9/9/9/9/9/9/9/4P4/4NK3 w - - 0 1');
  assert.match(err(() => legBlock.move('马五进四')), /蹩马腿/);
  // 塞象眼、象不能过河
  const eye = new Xiangqi('4k4/9/9/9/9/2B6/3P5/9/9/4K4 w - - 0 1');
  assert.match(err(() => eye.move('c4e6')), /不能过河/);
  const eye2 = new Xiangqi('4k4/9/9/9/9/9/9/9/3P5/2B1K4 w - - 0 1');
  assert.match(err(() => eye2.move('c0e2')), /塞象眼/);
  // 出九宫
  const palace = new Xiangqi('4k4/9/9/9/9/9/9/9/9/3K5 w - - 0 1');
  assert.match(err(() => palace.move('d0c0')), /不能出九宫/);
  // 白脸将：车走开将帅就照面
  const face = new Xiangqi('4k4/9/9/9/4R4/9/9/9/9/4K4 w - - 0 1');
  assert.match(err(() => face.move('车五平四')), /将帅照面/);
  // 被将不应
  const check = new Xiangqi('4k4/9/9/9/9/9/9/9/4r4/R2K5 w - - 0 1');
  assert.equal(check.inCheck(), false);
  const ch2 = new Xiangqi('5k3/9/9/9/9/9/9/9/9/R2Kr4 w - - 0 1');
  assert.equal(ch2.inCheck(), true);
  assert.match(err(() => ch2.move('车九进一')), /你正被将军/);
  // 兵不能后退
  const back = new Xiangqi('4k4/9/9/9/4P4/9/9/9/9/3K5 w - - 0 1');
  assert.match(err(() => back.move('兵五退一')), /不能后退/);
  ok('走不了说原因：没子、没过河横走、炮架、出界、马不能平、蹩马腿、塞象眼、象过河、出九宫、白脸将、被将不应、兵后退，并列出能走的');
}

// ④ 终局：将死、困毙、长将判负、三次重复和、六十回合和、双方没攻击子和
{
  assert.deepEqual(new Xiangqi('3k4R/R8/9/9/9/9/9/9/9/5K3 b - - 0 1').outcome(), { result: '1-0', reason: '将死' });
  assert.deepEqual(new Xiangqi('3k5/2P1P4/9/9/9/9/9/9/9/5K3 b - - 0 1').outcome(), { result: '1-0', reason: '困毙（无子可走）' }, '象棋里无子可走算输');
  // 长将
  let g = new Xiangqi('4k4/9/9/9/9/9/9/9/9/R2K5 w - - 0 1');
  let end = null;

  for (const m of ['车九进九', '将5进1', '车九退一', '将5退1', '车九进一', '将5进1', '车九退一', '将5退1', '车九进一']) { g.move(m); end = g.outcome();

 if (end) break; }

  assert.deepEqual(end, { result: '0-1', reason: '红方长将，判负' });
  // 三次重复（谁也没将军）
  g = new Xiangqi('r2k5/9/9/9/9/9/9/9/9/4K3R w - - 0 1');
  end = null;

  for (const m of ['帅五平四', '将4进1', '帅四平五', '将4退1', '帅五平四', '将4进1', '帅四平五', '将4退1']) { g.move(m); end = g.outcome();

 if (end) break; }

  assert.deepEqual(end, { result: '1/2-1/2', reason: '同一局面出现三次' });
  g = new Xiangqi('r2k5/9/9/9/9/9/9/9/9/4K3R w - - 119 60');
  g.move('帅五平四');
  assert.deepEqual(g.outcome(), { result: '1/2-1/2', reason: '六十回合没有吃子' });
  assert.equal(new Xiangqi('3k5/4a4/9/9/9/9/9/9/4A4/5K3 w - - 0 1').outcome().result, '1/2-1/2', '只剩将帅仕士');
  assert.equal(new Xiangqi().outcome(), null);
  ok('终局：将死、困毙判负、长将判负、三次重复和、六十回合和、双方没有攻击子和');
}

// ⑤ 对局：kind、老存档当国际象棋、一对人每种棋各一盘、递话只说事实
{
  const root = tmp();
  const r = chessAction(root, 'sister', { action: 'start', white: 'sister', black: 'fish', kind: 'xiangqi' });
  assert.equal(r.game.kind, 'xiangqi');
  assert.match(r.text, /中国象棋.*红 你.*你执红，先走/);
  assert.match(err(() => chessAction(root, 'fish', { action: 'start', white: 'fish', black: 'sister', kind: 'xiangqi' })), /已经有一盘在下了/);
  const c = chessAction(root, 'fish', { action: 'start', white: 'fish', black: 'sister' });
  assert.equal(kindOf(c.game), 'chess', '同两个人可以同时一盘国际象棋一盘象棋');
  assert.match(err(() => chessAction(root, 'sister', { action: 'start', white: 'sister', black: 'fish', kind: 'go' })), /kind 只认/);
  const xid = r.game.id;
  assert.match(chessAction(root, 'sister', { action: 'move', game: xid, move: '炮二平五' }).text, /第 1 手 炮二平五。轮到妹妹/);
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', game: xid, move: '马2进4' })), /蹩马腿/);
  assert.match(err(() => chessAction(root, 'sister', { action: 'move', game: xid, move: '马二进三' })), /现在轮到妹妹（黑）走/);
  chessAction(root, 'fish', { action: 'move', game: xid, move: '马8进7' });
  const fishNotes = pendingNotes(root, 'fish').map((n) => n.text);
  assert.ok(fishNotes.includes('姐姐开了一盘中国象棋，你执黑，等她先走'), fishNotes.join(' | '));
  assert.ok(fishNotes.includes('姐姐走了 炮二平五，轮到你'));
  assert.ok(pendingNotes(root, 'sister').some((n) => n.text === '妹妹走了 马8进7，轮到你'));

  for (const t of [...fishNotes, ...pendingNotes(root, 'sister').map((n) => n.text)]) assert.doesNotMatch(t, NUDGE, `递话不催：${t}`);

  const g = loadGame(root, xid);
  assert.deepEqual(g.moves.map((m) => [m.san, m.from, m.to]), [['炮二平五', 'h2', 'e2'], ['马8进7', 'h9', 'g7']]);
  const look = describeGame(g, 'sister');
  assert.match(look, /楚河/);
  assert.match(look, /你现在能走的（\d+ 种）：.*车一进一/);
  assert.match(look, /红：你\u3000黑：妹妹/);
  // 认输（红方）
  const m = startGame(root, { white: 'owner', black: 'sister', by: 'owner', kind: 'xiangqi' });
  assert.match(chessAction(root, 'owner', { action: 'resign', game: m.id }).text, /认输了/);
  assert.equal(loadGame(root, m.id).reason, '红方认输');
  // 老存档（没有 kind）照常是国际象棋
  const old = startGame(root, { white: 'owner', black: 'fish', by: 'owner' });
  const raw = JSON.parse(fs.readFileSync(path.join(root, CHESS_DIR_NAME, `${old.id}.json`), 'utf8'));
  delete raw.kind;
  fs.writeFileSync(path.join(root, CHESS_DIR_NAME, `${old.id}.json`), JSON.stringify(raw));
  assert.equal(makeMove(root, { game: old.id, by: 'owner', move: 'e4' }).san, 'e4', '没有 kind 的老存档照常能下');
  assert.equal(gameView(loadGame(root, old.id)).kind, 'chess');
  // 走子时只有一盘轮到她就是那盘（chess-route 也认得象棋）
  assert.equal(guessGameOf(root, 'sister', {}), xid, '姐姐只在象棋那盘轮到她');
  ok('对局：kind 存档、老存档当国际象棋、每种棋一对人一盘、红黑叫法、递话是事实不催、看盘文字、认输、chess-route 认得象棋');
}

// ⑥ 出图：尺寸、执黑翻过来、字体
{
  const root = tmp();
  const g0 = startGame(root, { white: 'sister', black: 'fish', by: 'sister', kind: 'xiangqi' });
  makeMove(root, { game: g0.id, by: 'sister', move: '炮二平五' });
  const g = loadGame(root, g0.id);
  const png = renderXiangqi(g, { names: { red: '克劳德姐姐', black: '小鲸鱼' } });
  assert.equal(png.subarray(1, 4).toString(), 'PNG');
  assert.equal(png.readUInt32BE(16), 760);
  assert.equal(png.readUInt32BE(20), 928);
  const forFish = boardPngFor(g, 'fish'), forSister = boardPngFor(g, 'sister');
  assert.equal(forFish.readUInt32BE(16), 760, 'boardPngFor 认得象棋');
  assert.ok(!forFish.equals(forSister), '执黑的那张翻过来');
  assert.ok(ensureFonts().piece, '有棋子字体（没有楷体就退回别的）');
  const out = path.join(os.tmpdir(), 'xiangqi-render-test.png');
  fs.writeFileSync(out, forFish);
  console.log(`   样图：${out}`);
  ok('出图：760×928 PNG，执黑的人看到黑在下，chess-render 按 kind 交给象棋画');
}

// ⑦ 两边工具都有 kind，说明里写了中文记法，不催
{
  const grab = (file) => { const src = fs.readFileSync(path.join(ROOT, file), 'utf8'); const i = src.indexOf('  CHESS_TOOL.name,');

 return src.slice(i, src.indexOf('\n);', i)); };

  for (const f of ['src/mcp-snowluma-safe.js', 'sister/qq-mcp.mjs']) assert.match(grab(f), /kind: z\.enum\(CHESS_KINDS\)/, `${f} 有 kind`);

  assert.deepEqual([...CHESS_KINDS], ['chess', 'xiangqi']);
  assert.match(CHESS_TOOL.moveDescribe, /炮二平五/);
  assert.match(CHESS_TOOL.kindDescribe, /xiangqi/);

  for (const t of Object.values(CHESS_TOOL)) assert.doesNotMatch(String(t), NUDGE, `工具说明不催：${t}`);

  const toolset = fs.readFileSync(path.join(ROOT, 'workspace', '工具集.md'), 'utf8');
  assert.match(toolset, /kind="xiangqi"/);

  for (const copy of [path.join('家', '小鲸鱼', '脑子', '笔记', '工具集.md'), path.join('sister', 'home', '脑子', '笔记', '工具集.md')]) {
    assert.match(fs.readFileSync(path.join(ROOT, copy), 'utf8'), /kind="xiangqi"/, `${copy} 同步了`);
  }

  ok('两边 chess 工具都加了 kind，说明写了中文记法、不催；工具集写了并同步到两人');
}

// ⑧ 控制台：开象棋、点着走（起止点）、走不了说原因、数据带 kind、页面不拼 HTML
{
  const root = tmp();
  const TOKEN = 'xiangqi-test-token-0123456789';
  const dc = createDaughtersConsole({ data: { skew: () => 0, bjDay: () => '' }, live: {}, publicDir: path.join(ROOT, 'public'), chessDir: root, fish: {}, isAuthed: (rq, url) => String(url.searchParams.get('token') ?? rq.headers['x-console-token'] ?? '') === TOKEN });
  const server = http.createServer(async (rq, rs) => {
    const url = new URL(rq.url, 'http://127.0.0.1');
    const sendJson = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(obj)); };

    const readBody = () => new Promise((resolve) => { const c = []; rq.on('data', (d) => c.push(d)); rq.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch { resolve({}); } }); });

    if (!(await dc.handle({ req: rq, res: rs, url, sendJson, readBody }))) sendJson({ ok: false }, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, body) => { const res = await fetch(base + p, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-console-token': TOKEN }, body: JSON.stringify(body) } : { headers: { 'x-console-token': TOKEN } });

 return { status: res.status, json: await res.json().catch(() => null) }; };

  try {
    let r = await call('/api/daughters/chess-act', { action: 'start', kind: 'xiangqi', white: 'owner', black: 'fish', confirm: true });
    assert.ok(r.json.ok && r.json.game.kind === 'xiangqi', r.json.error);
    const {id} = r.json.game;
    assert.equal(r.json.game.board.length, 10);
    assert.equal(r.json.game.board[9][4], 'wk', '红帅在 e0');
    assert.equal(r.json.game.board[0][4], 'bk');
    assert.equal(r.json.game.legal.length, 44);
    assert.ok(r.json.game.legal.some((m) => m.from === 'h2' && m.to === 'e2' && m.san === '炮二平五'));
    r = await call('/api/daughters/chess-act', { action: 'move', game: id, move: 'b0c3', confirm: true });
    assert.ok(!r.json.ok && /这个马现在能走/.test(r.json.error), r.json.error);
    r = await call('/api/daughters/chess-act', { action: 'move', game: id, move: 'h2e2', confirm: true });
    assert.ok(r.json.ok && r.json.game.moves[0].san === '炮二平五', r.json.error);
    assert.ok(pendingNotes(root, 'fish').at(-1).text.endsWith('走了 炮二平五，轮到你'), '老大走了，妹妹会被告诉');
    r = await call('/api/daughters/chess');
    assert.equal(r.json.playing[0].kind, 'xiangqi');
    assert.equal(r.json.history[0].kind, 'xiangqi');
    const html = await (await fetch(`${base}/chess.html`, { headers: { 'x-console-token': TOKEN } })).text();
    assert.ok(html.includes('xqWrap') && html.includes('newKind') && html.includes("kind === 'xiangqi'"));
    assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(/, 'chess.html 不拼 HTML');
  } finally { server.closeAllConnections?.(); server.close(); }

  ok('控制台：开中国象棋、点起止点走、走不了说原因、老大走了告诉对方、数据带 kind、页面不拼 HTML');
}

console.log(`\n全部通过：${passed} 项`);
