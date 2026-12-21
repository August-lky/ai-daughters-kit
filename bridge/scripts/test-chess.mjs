// 国际象棋（2026-11-05，src/chess-game.js + src/chess-render.js + 两边的 chess 工具 + 控制台 chess.html）。
// 全在临时目录里跑：不碰活的 共享/棋局/、不起她们的进程、不连 QQ。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { chessAction, startGame, makeMove, resign, offerDraw, allGames, loadGame, pendingNotes, markNoted, gameView, describeGame, CHESS_TOOL, CHESS_ACTIONS, CHESS_DIR_NAME, bjLabel } from '../src/chess-game.js';
import { renderBoard, boardPngFor, footLine1 } from '../src/chess-render.js';
import { createDaughtersConsole } from '../src/daughters-console.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const SKEW = 3 * 3600e3;
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'chess-')); fs.mkdirSync(path.join(d, 'state'), { recursive: true }); fs.writeFileSync(path.join(d, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: SKEW })); return d; };
const err = (fn) => { try { fn(); } catch (e) { return e.message; } assert.fail('应该走不了'); };
const play = (root, seq, game) => { for (const [w, m] of seq) chessAction(root, w, { action: 'move', move: m, ...(game ? { game } : {}) }); };

// ① 开局、轮流、SAN 和起止格都认、存在 共享/棋局/、时间是北京真实时间
{
  const root = tmp();
  const now = Date.UTC(2026, 10, 5, 7, 0); // 本机钟（快 3 小时）
  const r = chessAction(root, 'sister', { action: 'start', white: 'sister', black: 'fish' }, { now });
  const g0 = r.game;
  assert.ok(fs.existsSync(path.join(root, CHESS_DIR_NAME, `${g0.id}.json`)), '一局一个文件，在 共享/棋局/');
  assert.equal(g0.startedAt, now - SKEW, '开局时间扣掉了本机钟的偏差');
  assert.equal(bjLabel(g0.startedAt), '11-05 12:00', '北京时间 = 真实 UTC 04:00 + 8');
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: 'e5' })), /轮到姐姐（白）/);
  assert.match(chessAction(root, 'sister', { action: 'move', move: 'e2e4' }, { now: now + 60e3 }).text, /第 1 手 e4/);
  assert.match(chessAction(root, 'fish', { action: 'move', move: 'e5' }).text, /第 2 手 e5/);
  assert.match(chessAction(root, 'sister', { action: 'move', move: 'g1-f3' }).text, /Nf3/);
  const g = loadGame(root, g0.id);
  assert.deepEqual(g.moves.map((m) => [m.san, m.by]), [['e4', 'sister'], ['e5', 'fish'], ['Nf3', 'sister']], '每步记了谁走的');
  assert.equal(g.moves[0].at, now + 60e3 - SKEW, '每步记了什么时候（真实时间）');
  assert.match(err(() => chessAction(root, 'fish', { action: 'start', white: 'fish', black: 'sister' })), /已经有一盘在下了/, '同两个人同时只下一盘');
  assert.match(err(() => chessAction(root, 'fish', { action: 'start', white: 'sister', black: 'owner' })), /只能开有自己的局/, '不能替别人开局');
  ok('开局、轮流走、SAN / 起止格、存档位置、北京真实时间');
}

// ② 走不了要说为什么（只讲规则，不出主意）
{
  const root = tmp();
  chessAction(root, 'fish', { action: 'start', white: 'fish', black: 'owner' });
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: 'e3e4' })), /e3 上没有子/);
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: 'e7e5' })), /对方的兵/);
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: 'e2e5' })), /兵走不到 e5。它现在能走：e3 e4/);
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: 'Ke9' })), /走不了。现在白方能走的有 20 种/);
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: '' })), /SAN/);
  // 被将军：解不了将
  play(root, [['fish', 'e4'], ['owner', 'f5'], ['fish', 'Qh5+']]);
  assert.match(err(() => chessAction(root, 'owner', { action: 'move', move: 'a7a6' })), /正被将军，这步解不了将/);
  assert.match(chessAction(root, 'owner', { action: 'move', move: 'g6' }).text, /g6/);
  ok('走不了会说原因：没子、对方的子、走不到（列出能去的格）、乱写、被将军解不了');
}
{
  // 钉住
  const root = tmp();
  chessAction(root, 'sister', { action: 'start', white: 'sister', black: 'fish' });
  play(root, [['sister', 'e4'], ['fish', 'd6'], ['sister', 'd4'], ['fish', 'Nc6'], ['sister', 'Bb5']]);
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: 'c6e5' })), /被钉住了/);
  ok('被钉住的子：说被钉住了');
}

// ③ 王车易位、吃过路兵、升变（不写变什么要说）、0-0 写法
{
  const root = tmp();
  chessAction(root, 'fish', { action: 'start', white: 'fish', black: 'sister' });
  play(root, [['fish', 'e4'], ['sister', 'a6'], ['fish', 'e5'], ['sister', 'd5']]);
  assert.match(chessAction(root, 'fish', { action: 'move', move: 'exd6' }).text, /exd6/, '吃过路兵');
  play(root, [['sister', 'a5'], ['fish', 'Nf3'], ['sister', 'a4'], ['fish', 'Bc4'], ['sister', 'a3']]);
  assert.match(chessAction(root, 'fish', { action: 'move', move: '0-0' }).text, /O-O/, '0-0 也认');
  play(root, [['sister', 'axb2'], ['fish', 'dxc7'], ['sister', 'h6']]);
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: 'c7d8' })), /升变/, '升变不写变什么会提醒');
  assert.match(chessAction(root, 'fish', { action: 'move', move: 'c7d8n' }).text, /cxd8=N/, '起止格带升变');
  assert.match(chessAction(root, 'sister', { action: 'move', move: 'bxa1=Q' }).text, /bxa1=Q/, 'SAN 升变');
  ok('王车易位、吃过路兵、升变两种写法');
}

// ④ 将死、逼和、认输、提和 / 同意 / 走一步就算不同意
{
  const root = tmp();
  chessAction(root, 'sister', { action: 'start', white: 'sister', black: 'fish' });
  play(root, [['sister', 'e4'], ['fish', 'e5'], ['sister', 'Bc4'], ['fish', 'Nc6'], ['sister', 'Qh5'], ['fish', 'Nf6']]);
  const r = chessAction(root, 'sister', { action: 'move', move: 'Qxf7#' });
  assert.match(r.text, /将死，白胜（你赢了）/);
  assert.equal(r.game.result, '1-0');
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: 'Ke7', game: r.game.id })), /已经结束/);
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: 'Ke7' })), /没有你在下的棋局/);

  const g2 = startGame(root, { white: 'fish', black: 'owner', by: 'owner' });
  let d = offerDraw(root, { by: 'owner' });
  assert.ok(!d.agreed && d.game.drawOffer.by === 'owner');
  play(root, [['fish', 'e4']]);
  assert.equal(loadGame(root, g2.id).drawOffer, null, '对方接着走了就是不同意');
  offerDraw(root, { by: 'fish' });
  d = offerDraw(root, { by: 'owner' });
  assert.ok(d.agreed && d.game.result === '1/2-1/2' && /同意和棋/.test(d.game.reason), '对方提过再 draw 就是同意');

  const g3 = startGame(root, { white: 'sister', black: 'owner', by: 'sister' });
  const rs = resign(root, { by: 'owner', game: g3.id });
  assert.equal(rs.result, '1-0');

  // 逼和（Sam Loyd 十手逼和）
  const g4 = startGame(root, { white: 'fish', black: 'sister', by: 'fish' });
  play(root, ['e3', 'a5', 'Qh5', 'Ra6', 'Qxa5', 'h5', 'h4', 'Rah6', 'Qxc7', 'f6', 'Qxd7+', 'Kf7', 'Qxb7', 'Qd3', 'Qxb8', 'Qh7', 'Qxc8', 'Kg6', 'Qe6'].map((m, i) => [i % 2 ? 'sister' : 'fish', m]));
  const g4e = loadGame(root, g4.id);
  assert.ok(g4e.status === 'over' && /逼和/.test(g4e.reason), `逼和判出来了：${g4e.reason}`);
  ok('将死、逼和、认输、提和 / 同意 / 走一步算不同意，下完了不能再走');
}

// ⑤ 轮到谁就告诉谁：只说事实，不催；老大不记；告诉过的不再说
{
  const root = tmp();
  chessAction(root, 'owner', { action: 'start', white: 'fish', black: 'owner' });
  let n = pendingNotes(root, 'fish');
  assert.equal(n.length, 1);
  assert.match(n[0].text, /开了一盘国际象棋，你执白，轮到你$/);
  assert.equal(n[0].from, 'owner');
  markNoted(root, 'fish', n);
  assert.equal(pendingNotes(root, 'fish').length, 0, '告诉过的不再说');
  play(root, [['fish', 'e4'], ['owner', 'e5']]);
  n = pendingNotes(root, 'fish');
  assert.equal(n.length, 1);
  assert.match(n[0].text, /走了 e5，轮到你$/);
  assert.equal(pendingNotes(root, 'owner').length, 0, '老大那边看控制台，不记');
  const sg = chessAction(root, 'sister', { action: 'start', white: 'sister', black: 'fish' }).game.id;
  play(root, [['sister', 'e4']]);
  assert.match(err(() => chessAction(root, 'fish', { action: 'move', move: 'f6' })), /同时在下 2 盘，用 game 说是哪一盘/, '两盘都轮到她：要说是哪盘');
  const sn = pendingNotes(root, 'fish').map((x) => x.text);
  assert.ok(sn.some((t) => t === '姐姐走了 e4，轮到你'), `妹妹眼里是「姐姐」：${sn}`);
  play(root, [['fish', 'f6'], ['sister', 'd4'], ['fish', 'g5'], ['sister', 'Qh5#']], sg);
  const all = [...pendingNotes(root, 'fish'), ...pendingNotes(root, 'sister')].map((x) => x.text);
  assert.ok(all.some((t) => t === '妹妹走了 e4，轮到你' || /^妹妹走了/.test(t)), '姐姐眼里是「妹妹」');
  assert.ok(all.some((t) => /Qh5#，将死，白胜（姐姐赢）/.test(t)));
  for (const t of all) assert.doesNotMatch(t, /快|赶紧|催|别让|等你很久|该你了吧|抓紧/, `只给事实，不催：${t}`);
  ok('轮到谁就告诉谁（只说事实）、老大不记、说过的不重复、各自的叫法');
}

// ⑥ 提示 / 说明里没有催促，也不出主意
{
  const texts = [CHESS_TOOL.description, CHESS_TOOL.actionDescribe, CHESS_TOOL.moveDescribe, CHESS_TOOL.gameDescribe, CHESS_TOOL.playerDescribe, CHESS_TOOL.imageDescribe];
  for (const t of texts) {
    assert.doesNotMatch(t, /快走|快点|赶紧|抓紧|别让.*等|必须|一定要|不许|禁止|控制台|花费|额度/, `工具说明干净：${t}`);
  }
  const src = fs.readFileSync(path.join(ROOT, 'src', 'chess-game.js'), 'utf8');
  assert.doesNotMatch(src, /stockfish|engine\.|bestMove|evaluate\(/i, '没接引擎');
  ok('工具说明不催、不禁止、不提控制台和花费；没接引擎');
}

// ⑦ 渲染：PNG、尺寸、最后一步、将军、翻转、页脚两行
{
  const root = tmp();
  chessAction(root, 'sister', { action: 'start', white: 'sister', black: 'fish' });
  play(root, [['sister', 'e4'], ['fish', 'e5'], ['sister', 'Nf3'], ['fish', 'Nc6'], ['sister', 'Bb5'], ['fish', 'a6'], ['sister', 'Bxc6'], ['fish', 'dxc6'], ['sister', 'd4'], ['fish', 'Bb4+']]);
  const g = allGames(root)[0];
  const png = renderBoard(g);
  assert.ok(png.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])), '出的是 PNG');
  assert.equal(png.readUInt32BE(16), 728, '宽 728');
  assert.equal(png.readUInt32BE(20), 832, '高 832（含页脚）');
  assert.ok(png.length > 30_000, `有内容（${png.length} 字节）`);
  assert.equal(footLine1(g), '第 10 手　Bb4+　轮到白（克劳德姐姐）走　将军');
  const flipped = boardPngFor(g, 'fish');
  assert.ok(!flipped.equals(png), '执黑的人看时黑在下');
  const out = path.join(os.tmpdir(), 'chess-render-test.png');
  fs.writeFileSync(out, png);
  console.log(`   样图：${out}`);
  const over = startGame(root, { white: 'fish', black: 'owner', by: 'owner' });
  resign(root, { by: 'owner', game: over.id });
  assert.equal(footLine1(loadGame(root, over.id)), '开局　黑方认输，白胜');
  ok('渲染出 PNG：尺寸对、页脚第 N 手 / 轮谁走 / 将军、下完写结果、执黑翻转');
}

// ⑧ 看棋盘的文字：执黑的黑在下，轮到自己才列能走的
{
  const root = tmp();
  chessAction(root, 'fish', { action: 'start', white: 'sister', black: 'fish' });
  let t = chessAction(root, 'fish', { action: 'look' }).text;
  assert.match(t, /白：姐姐　黑：你/);
  assert.match(t.split('\n')[1], /^1 R N B K Q B N R$/, '执黑看：1 横排在上，从 h 到 a');
  assert.doesNotMatch(t, /你现在能走的/, '没轮到她就不列');
  t = chessAction(root, 'sister', { action: 'look' }).text;
  assert.match(t, /^8 r n b q k b n r$/m);
  assert.match(t, /你现在能走的（20 种）/);
  assert.match(chessAction(root, 'sister', { action: 'list' }).text, /在下，第 0 手，轮到你/);
  assert.equal(describeGame(allGames(root)[0]).includes('FEN：'), true);
  ok('看棋盘：文字棋盘方向跟着执子方，轮到才列能走的，list 有对局');
}

// ⑨ 两边都挂了 chess 工具，同名同参数（只差发图那一项：妹妹 key/token、姐姐 where）
{
  const grab = (file) => {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    const i = src.indexOf('  CHESS_TOOL.name,');
    assert.ok(i > 0, `${file} 挂了 chess`);
    const body = src.slice(i, src.indexOf('\n);', i));
    return { body, keys: [...body.matchAll(/^ {4}(\w+): z\./gm)].map((m) => m[1]) };
  };
  const fish = grab('src/mcp-snowluma-safe.js'), sis = grab('sister/qq-mcp.mjs');
  const common = (k) => k.filter((x) => !['key', 'token', 'where'].includes(x));
  assert.deepEqual(common(fish.keys), common(sis.keys), '共同参数一样');
  assert.deepEqual(common(fish.keys), ['action', 'kind', 'white', 'black', 'move', 'game', 'image', 'text', 'limit']); // 11-05 加了 kind（中国象棋）；12-16 text（观战插嘴）
  assert.ok(fish.keys.includes('key') && fish.keys.includes('token') && sis.keys.includes('where'));
  assert.match(fish.body, /chessAction\(ROOT, 'fish'/);
  assert.match(sis.body, /chessAction\(root, (?:'sister'|WHO)/);
  assert.match(fish.body, /\/api\/send\/image/, '妹妹发图走桥接的发图接口');
  assert.match(sis.body, /sendAction\(key, \[\{ type: 'image'/, '姐姐发图走 sendAction');
  assert.deepEqual([...CHESS_ACTIONS], ['start', 'move', 'look', 'resign', 'draw', 'list', 'send', 'watch', 'say']); // 12-16 观战、在棋桌边说话
  // 轮到她就递一句：两边的主程序都接了，睡着不叫
  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  const sister = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  const bi = bridge.indexOf('const chessNoteTimer'), si = sister.indexOf('const chessNoteTimer');
  assert.ok(bi > 0 && si > 0, '桥接和 sister.mjs 都看棋局');
  assert.match(bridge.slice(bi, bi + 400), /sleepState\.sleeping/, '妹妹睡着不叫');
  assert.match(sister.slice(si, si + 300), /asleep\(\)/, '姐姐睡着不叫');
  const toolset = fs.readFileSync(path.join(ROOT, 'workspace', '工具集.md'), 'utf8');
  assert.match(toolset, /chess/, '工具集里写了 chess');
  ok('两边都挂了 chess（同名同参数）、发图各走各的通道、两边主程序都会递「轮到你」、睡着不叫、工具集写了');
}

// ⑩ 控制台：看、老大走子（同一套规则）、要令牌和 confirm、页面不拼 HTML
{
  const root = tmp();
  const TOKEN = 'chess-test-token-0123456789';
  const dc = createDaughtersConsole({ data: { skew: () => 0, bjDay: () => '' }, live: {}, publicDir: path.join(ROOT, 'public'), chessDir: root, fish: {}, isAuthed: (rq, url) => String(url.searchParams.get('token') ?? rq.headers['x-console-token'] ?? '') === TOKEN });
  const server = http.createServer(async (rq, rs) => {
    const url = new URL(rq.url, 'http://127.0.0.1');
    const sendJson = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(obj)); };
    const readBody = () => new Promise((resolve) => { const c = []; rq.on('data', (d) => c.push(d)); rq.on('end', () => { try { resolve(JSON.parse(Buffer.concat(c).toString() || '{}')); } catch { resolve({}); } }); });
    if (!(await dc.handle({ req: rq, res: rs, url, sendJson, readBody }))) sendJson({ ok: false }, 404);
  });
  await new Promise((r) => server.listen(0, '127.0.0.1', r));
  const base = `http://127.0.0.1:${server.address().port}`;
  const call = async (p, body, token = TOKEN) => { const res = await fetch(base + p, body ? { method: 'POST', headers: { 'content-type': 'application/json', 'x-console-token': token }, body: JSON.stringify(body) } : { headers: { 'x-console-token': token } }); return { status: res.status, json: await res.json().catch(() => null), res }; };
  try {
    assert.equal((await call('/api/daughters/chess', null, 'nope')).status, 403, '没令牌 403');
    assert.equal((await call('/api/daughters/chess-act', { action: 'start', white: 'owner', black: 'fish', confirm: true }, 'nope')).status, 403);
    assert.equal((await call('/api/daughters/chess-act', { action: 'start', white: 'owner', black: 'fish' })).status, 400, '没 confirm 不动手');
    let r = await call('/api/daughters/chess-act', { action: 'start', white: 'owner', black: 'fish', confirm: true });
    assert.ok(r.json.ok && r.json.game.white === 'owner', r.json.error);
    const id = r.json.game.id;
    r = await call('/api/daughters/chess-act', { action: 'move', game: id, move: 'e2e5', confirm: true });
    assert.ok(!r.json.ok && /走不到 e5/.test(r.json.error), '老大也走同一套规则');
    r = await call('/api/daughters/chess-act', { action: 'move', game: id, move: 'e2e4', confirm: true });
    assert.ok(r.json.ok && r.json.game.moves[0].san === 'e4');
    assert.equal(pendingNotes(root, 'fish').at(-1).text.endsWith('走了 e4，轮到你'), true, '老大走了，妹妹会被告诉');
    r = await call('/api/daughters/chess');
    assert.equal(r.json.playing.length, 1);
    assert.equal(r.json.playing[0].turnWho, 'fish');
    assert.equal(r.json.playing[0].legal.length, 20);
    assert.equal(r.json.history[0].id, id);
    r = await call(`/api/daughters/chess-game?id=${id}`);
    assert.equal(r.json.game.board[4][4], 'wp', 'e4 上是白兵');
    assert.equal((await call('/api/daughters/chess-game?id=../../x')).status, 404, 'id 不许乱写');
    const page = await fetch(`${base}/chess.html`, { headers: { 'x-console-token': TOKEN } });
    assert.equal(page.status, 200);
    const html = await page.text();
    assert.ok(html.includes('chess-act') && html.includes('/api/daughters/chess'));
    assert.doesNotMatch(html, /innerHTML|outerHTML|insertAdjacentHTML|document\.write|\beval\(/, 'chess.html 不拼 HTML');
    assert.match(fs.readFileSync(path.join(ROOT, 'public', 'home.html'), 'utf8'), /href="\/chess\.html"/, '家页上有去「棋」的链接');
  } finally { server.closeAllConnections?.(); server.close(); }
  ok('控制台：令牌 + confirm、老大走子同一套规则、走了会告诉对方、实时数据、看一盘、页面不拼 HTML');
}

// ⑪ gameView 的叫法：中立全名
{
  const root = tmp();
  const g = startGame(root, { white: 'sister', black: 'fish', by: 'fish' });
  const v = gameView(g);
  assert.equal(v.whiteName, '克劳德姐姐');
  assert.equal(v.blackName, '小鲸鱼');
  ok('控制台上的叫法是全名');
}

console.log(`\n全部通过：${passed} 项`);
