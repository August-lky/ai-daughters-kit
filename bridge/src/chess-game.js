// 国际象棋（2026-11-05 老大：「她俩互相下；跟我在控制台上下；控制台能实时看棋局；每走一步出一张棋盘图，能发到 QQ」）。
//
// 规则全交给 chess.js（合法着法、将军 / 将死、和棋、王车易位、吃过路兵、升变）；这里只管对局：谁执白谁执黑、谁什么时候走了哪步、
// 认输、提和、存档、轮到谁就记一条「该告诉谁」。不接引擎，不替她们想，不评价好坏——下不下、跟谁下、怎么走都她们自己定。
//
// 存在 共享/棋局/<id>.json（一局一个文件）。时间一律记北京真实时间：本机时钟快约 3 小时，扣掉 state/clock-skew.json 里的偏差（同 kitchen.js 的 clockOf）。
// 「该告诉谁」：每局里有 events（to=fish|sister），各自的进程（桥接、sister.mjs）看 共享/棋局/.告诉-<who>.json 里记到哪一条，
// 她醒着就递一句事实（「姐姐走了 e4，轮到你」），睡着不叫，醒了下一次看就递。老大那边看控制台，不用告诉。
//
// 2026-11-05 加中国象棋：每局有 kind（chess 国际象棋 / xiangqi 中国象棋；老存档没写就是 chess）。象棋规则在 xiangqi-rules.js，
// 存档里 white = 红方（先走）、black = 黑方，着法记中文纵线记法（炮二平五）和 ICCS 起止点；存取、提和、认输、该告诉谁都共用这里。
import fs from 'node:fs';
import path from 'node:path';
import { Chess } from 'chess.js';
import { ownerCall, sitDown, readWhere } from './home.js';
import { isResident, isMovedIn, nameOf as homeNameOf } from './residents.js';
import { Xiangqi, legalMoves as xqLegal, toChinese as xqChinese, sqName as xqSq, pieceName as xqPieceName } from './xiangqi-rules.js';

export const CHESS_DIR_NAME = path.join('共享', '棋局');
export const PLAYERS = Object.freeze(['fish', 'sister', 'sanmei', 'owner']); // 2026-12-16 白珑（sanmei）入住，也能下
export const CHESS_ACTIONS = Object.freeze(['start', 'move', 'look', 'resign', 'draw', 'list', 'send', 'watch', 'say']); // 12-16 两个人下，第三个人在旁边看、吐槽
export const CHESS_KINDS = Object.freeze(['chess', 'xiangqi']);
export const kindOf = (g) => (g?.kind === 'xiangqi' ? 'xiangqi' : 'chess');
const KIND_NAME = { chess: '国际象棋', xiangqi: '中国象棋' };
const MAX_ACTIVE = 6;
const PIECE_NAMES = { p: '兵', n: '马', b: '象', r: '车', q: '后', k: '王' };

const clip = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);
const dirOf = (root) => path.join(root, CHESS_DIR_NAME);
const fileOf = (root, id) => path.join(dirOf(root), `${id}.json`);
const noteFile = (root, who) => path.join(dirOf(root), `.告诉-${who}.json`);
const ID_RE = /^c\d{8}-\d{4}-[a-z0-9]{3}$/;

/** 本机时间扣掉偏差 = 真实时间（同 kitchen.js 的 clockOf）。 */
export function clockOf(root, { now = Date.now(), skewMs } = {}) {
  let skew = Number(skewMs);

  if (!Number.isFinite(skew)) { try { skew = Number(JSON.parse(fs.readFileSync(path.join(root, 'state', 'clock-skew.json'), 'utf8')).skewMs) || 0; } catch { skew = 0; } }

  return { now, rnow: now - skew };
}

/** 真实时间（毫秒）→ 北京时间「11-05 14:03」。 */
export function bjLabel(rnow) {
  const d = new Date(Number(rnow) + 8 * 3600e3);
  const p = (n) => String(n).padStart(2, '0');

  return `${p(d.getUTCMonth() + 1)}-${p(d.getUTCDate())} ${p(d.getUTCHours())}:${p(d.getUTCMinutes())}`;
}

/** 谁在 viewer 眼里叫什么（viewer 不给就是中立的全名，画图、控制台用）。 */
export function nameOf(who, viewer = '') {
  if (who === viewer) return '你';
  if (who === 'owner') return isResident(viewer) ? ownerCall(viewer) : ownerCall('fish');
  // 2026-12-16 白珑：她嘴里大姐、二姐；姐妹俩叫她三妹；中立的写她名字
  if (viewer === 'sanmei' && isResident(who)) return homeNameOf(who, viewer);
  if (who === 'fish') return viewer === 'sister' ? '妹妹' : '小鲸鱼';
  if (who === 'sister') return viewer === 'fish' ? '姐姐' : '克劳德姐姐';
  if (who === 'sanmei') return isResident(viewer) ? homeNameOf(who, viewer) : '白珑';

  return String(who || '?');
}

const sheHer = (who) => (who === 'owner' ? '他' : '她');

// ── 存取 ─────────────────────────────────────────────────────────────────
function writeJson(file, obj) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const tmp = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(obj, null, 1));
  fs.renameSync(tmp, file);
}

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

export function loadGame(root, id) {
  if (!ID_RE.test(String(id || ''))) return null;

  return readJson(fileOf(root, id));
}

const saveGame = (root, g) => writeJson(fileOf(root, g.id), g);

/** 所有对局（新的在前）。 */
export function allGames(root) {
  let names = [];

  try { names = fs.readdirSync(dirOf(root)).filter((n) => n.endsWith('.json') && ID_RE.test(n.slice(0, -5))); } catch { names = []; }

  return names.map((n) => readJson(path.join(dirOf(root), n))).filter((g) => g && g.id).sort((a, b) => b.startedAt - a.startedAt);
}

/** 按存下来的着法重放出一盘 Chess（三次重复要靠历史判断，所以不只存 FEN）。 */
export function replay(g) {
  if (kindOf(g) === 'xiangqi') {
    const x = new Xiangqi();

    for (const m of g.moves || []) x.move(`${m.from}${m.to}`);

    return x;
  }

  const c = new Chess();

  for (const m of g.moves || []) c.move(m.san);

  return c;
}

const colorOf = (g, who) => (g.white === who ? 'w' : g.black === who ? 'b' : '');
const whoOf = (g, color) => (color === 'w' ? g.white : g.black);
const opponentOf = (g, who) => (g.white === who ? g.black : g.white);
/** 白 / 黑；象棋是红 / 黑。 */
const colorName = (color, g = null) => (color === 'w' ? (kindOf(g) === 'xiangqi' ? '红' : '白') : '黑');

function newId(rnow) {
  const d = new Date(rnow + 8 * 3600e3);
  const p = (n) => String(n).padStart(2, '0');

  return `c${d.getUTCFullYear()}${p(d.getUTCMonth() + 1)}${p(d.getUTCDate())}-${p(d.getUTCHours())}${p(d.getUTCMinutes())}-${Math.random().toString(36).slice(2, 5).padEnd(3, '0')}`;
}

/** 给 to 记一条事实（to 是老大就不记：他看控制台）。text 是一个函数：按收的人叫法写。 */
function pushEvent(g, to, text, rnow, from = '') {
  if (!isMovedIn(to)) return; // 老大不记（他看控制台）；家里的人各记各的（白珑的在 .告诉-sanmei.json）

  g.events ||= [];
  g.events.push({ seq: g.events.length + 1, to, at: rnow, text: clip(text(to), 200), ...(from ? { from } : {}) });
}

// ── 12-16 观战：两个人下，家里另一个人可以坐自己那只圆凳在旁边看、插嘴 ─────────────
/** 这一局不在下的、住在家里的人（老爹不算：他看控制台）。 */
const bystandersOf = (g) => PLAYERS.filter((p) => p !== g.white && p !== g.black && isMovedIn(p));

/** 还坐在棋桌边看的（起身走了就不算了，顺手从名单里去掉）。 */
function watchersNow(root, g) {
  const still = (g.watchers || []).filter((w) => { try { return readWhere(root, w)?.spot === BOARD_STOOL[w]; } catch { return false; } });

  g.watchers = still;

  return still;
}

/** 棋盘上有动静，告诉在旁边看着的（不告诉动的那个人自己）。 */
function tellWatchers(root, g, by, text, rnow) {
  for (const w of watchersNow(root, g)) if (w !== by) pushEvent(g, w, text, rnow, by);
}

/** 在棋桌边说话能听到的：下棋的两个（老爹不记）、在看的，除了说的人自己。 */
const earsAtBoard = (root, g, by) => [...new Set([g.white, g.black, ...watchersNow(root, g)])].filter((w) => w !== by);

/** 找 who 要看 / 要插嘴的那一盘：给了 id 就用；她自己在下的优先；不然正在下的里只有一盘就是它。 */
function pickWatchGame(root, who, id) {
  if (id) return pickGame(root, who, id);

  const playing = allGames(root).filter((g) => g.status === 'playing');
  const mine = playing.filter((g) => g.white === who || g.black === who);

  if (mine.length === 1) return mine[0];

  const others = playing.filter((g) => !mine.includes(g));

  if (others.length === 0) throw new Error(mine.length > 1 ? `你同时在下 ${mine.length} 盘，用 game 说是哪一盘` : '现在没有人在下棋');
  if (others.length > 1) throw new Error(`现在有 ${others.length} 盘在下，用 game 说看哪一盘：${others.map((g) => `${g.id}（${nameOf(g.white, who)}对${nameOf(g.black, who)}）`).join('、')}`);

  return others[0];
}

/** 坐过去看（自己在下的那盘不用看，直接下）。 */
export function watchGame(root, { game, by, now } = {}) {
  const g = pickWatchGame(root, by, game);

  if (colorOf(g, by)) throw new Error('这一盘有你，直接下就行');
  if (g.status !== 'playing') throw new Error(`这一局已经下完了：${resultText(g, by)}`);

  const { rnow } = clockOf(root, { now });
  const was = watchersNow(root, g).includes(by);
  sitAtBoard(root, by, { now });
  g.watchers = [...new Set([...(g.watchers || []), by])];

  if (!was) for (const p of [g.white, g.black]) pushEvent(g, p, (to) => `${nameOf(by, to)}坐到棋桌边来看了`, rnow, by);

  saveGame(root, g);

  return g;
}

/** 在棋桌边说一句（看的吐槽、下的回嘴都行）；没在下也没在看就先坐过去。 */
export function sayAtBoard(root, { game, by, text, now } = {}) {
  const t = clip(text, 120);

  if (!t) throw new Error('say 要写 text：想说的那句');

  let g = pickWatchGame(root, by, game);

  if (g.status !== 'playing') throw new Error(`这一局已经下完了：${resultText(g, by)}`);
  if (!colorOf(g, by) && !watchersNow(root, g).includes(by)) g = watchGame(root, { game: g.id, by, now });

  const { rnow } = clockOf(root, { now });
  const ears = earsAtBoard(root, g, by);

  for (const w of ears) pushEvent(g, w, (to) => `${nameOf(by, to)}在棋桌边说：「${t}」`, rnow, by);
  g.talk = [...(g.talk || []), { by, at: rnow, text: t, move: g.moves.length }].slice(-60);
  saveGame(root, g);

  return { game: g, ears };
}

/** 找这一局：给了 id 就用；没给就找 who 唯一一盘正在下的（走子时：好几盘里只有一盘轮到她，就是那盘）。 */
function pickGame(root, who, id, { myTurn = false } = {}) {
  if (id) {
    const g = loadGame(root, clip(id, 40));

    if (!g) throw new Error(`没有这一局：${clip(id, 40)}（list 看看有哪些）`);

    return g;
  }

  const mine = allGames(root).filter((g) => g.status === 'playing' && (g.white === who || g.black === who));

  if (mine.length === 0) throw new Error('现在没有你在下的棋局（start 开一局）');
  if (mine.length > 1 && myTurn) { const turn = mine.filter((g) => whoOf(g, replay(g).turn()) === who);

 if (turn.length === 1) return turn[0]; }

  if (mine.length > 1) throw new Error(`你同时在下 ${mine.length} 盘，用 game 说是哪一盘：${mine.map((g) => `${g.id}（${nameOf(opponentOf(g, who), who)}）`).join('、')}`);

  return mine[0];
}

// ── 开局 ─────────────────────────────────────────────────────────────────
export function startGame(root, { white, black, by, now, kind = 'chess' } = {}) {
  if (!CHESS_KINDS.includes(kind || 'chess')) throw new Error('kind 只认 chess（国际象棋）、xiangqi（中国象棋）');
  if (!PLAYERS.includes(white) || !PLAYERS.includes(black)) throw new Error('white / black 只认 fish、sister、sanmei、owner');
  if (white === black) throw new Error(kind === 'xiangqi' ? '红和黑得是两个人' : '白和黑得是两个人');
  if (by && by !== white && by !== black) throw new Error('只能开有自己的局');

  const k = kind || 'chess';
  const active = allGames(root).filter((g) => g.status === 'playing');
  const same = active.find((g) => kindOf(g) === k && new Set([g.white, g.black]).has(white) && new Set([g.white, g.black]).has(black));

  if (same) throw new Error(`你们俩已经有一盘在下了（${KIND_NAME[k]} ${same.id}，第 ${same.moves.length} 手），下完或认输再开新的`);
  if (active.length >= MAX_ACTIVE) throw new Error(`同时在下的已经有 ${active.length} 盘了，先下完几盘`);

  const { rnow } = clockOf(root, { now });
  const g = { id: newId(rnow), kind: k, white, black, startedBy: by || white, startedAt: rnow, status: 'playing', result: null, reason: '', moves: [], drawOffer: null, events: [], fen: k === 'xiangqi' ? new Xiangqi().fen() : new Chess().fen() };
  const other = opponentOf(g, g.startedBy);
  pushEvent(g, other, (to) => `${nameOf(g.startedBy, to)}开了一盘${KIND_NAME[k]}，${nameOf(to, to)}执${colorName(colorOf(g, to), g)}${colorOf(g, to) === 'w' ? '，轮到你' : `，等${sheHer(g.startedBy)}先走`}`, rnow);
  for (const b of bystandersOf(g)) pushEvent(g, b, (to) => `${nameOf(white, to)}和${nameOf(black, to)}在客厅棋桌开了一盘${KIND_NAME[k]}（${nameOf(white, to)}执${colorName('w', g)}）`, rnow, g.startedBy);
  saveGame(root, g);

  return g;
}

// ── 走一步 ───────────────────────────────────────────────────────────────
const COORD_RE = /^([a-h][1-8])\s*[-x:\s]?\s*([a-h][1-8])\s*(?:=\s*)?([qrbn])?$/i;

/** 把她写的走法理一理：0-0 → O-O，全角、中文空格去掉。 */
function tidyMove(s) {
  return clip(s, 20).replaceAll(/[０-９]/g, (d) => String.fromCharCode(d.charCodeAt(0) - 0xfe_e0)).replaceAll('０', '0').replace(/^0-0-0/, 'O-O-O').replace(/^0-0/, 'O-O').replace(/^o-o-o$/i, 'O-O-O').replace(/^o-o$/i, 'O-O');
}

/** 为什么这步走不了（只讲规则上的原因，不出主意）。 */
function whyIllegal(c, text) {
  const m = COORD_RE.exec(text);

  if (!m) {
    const legal = c.moves();

    return `「${text}」走不了。现在${colorName(c.turn())}方能走的有 ${legal.length} 种：${legal.join(' ')}`;
  }

  const [, from, to, promo] = m;
  const fromL = from.toLowerCase(), toL = to.toLowerCase();
  const piece = c.get(fromL);

  if (!piece) return `${fromL} 上没有子`;
  if (piece.color !== c.turn()) return `${fromL} 上是对方的${PIECE_NAMES[piece.type]}`;

  const legal = c.moves({ square: fromL, verbose: true });
  const hit = legal.filter((x) => x.to === toL);

  if (hit.length > 0 && hit[0].promotion && !promo) return `${PIECE_NAMES.p}走到底线要升变，说变成什么：${fromL}${toL}q（后）/ r（车）/ b（象）/ n（马）`;
  // 不管王的安危，这子本来走不走得到：把对方别的子（王和 to 上那个除外）拿掉再看
  if (hit.length === 0 && reachable(c, fromL, toL)) {
    const can = legal.length > 0 ? legal.map((x) => x.to).join(' ') : '哪儿都走不了';

    return c.inCheck() ? `你正被将军，这步解不了将。${fromL} 的${PIECE_NAMES[piece.type]}现在能走：${can}` : `${fromL} 的${PIECE_NAMES[piece.type]}被钉住了，走到 ${toL} 自己的王就会被将。它现在能走：${can}`;
  }

  return `${fromL} 的${PIECE_NAMES[piece.type]}走不到 ${toL}。它现在能走：${legal.length > 0 ? legal.map((x) => x.to).join(' ') : '哪儿都走不了'}`;
}

function reachable(c, from, to) {
  const t = new Chess(c.fen());
  const mine = t.get(from)?.color;

  for (const row of t.board()) for (const sq of row) if (sq && sq.color !== mine && sq.type !== 'k' && sq.square !== to) t.remove(sq.square);

  return t.moves({ square: from, verbose: true }).some((x) => x.to === to);
}

/** 终局了吗（返回 { result, reason } 或 null）。 */
function endOf(c) {
  if (c.isCheckmate()) return { result: c.turn() === 'w' ? '0-1' : '1-0', reason: '将死' };
  if (c.isStalemate()) return { result: '1/2-1/2', reason: '逼和（无子可动）' };
  if (c.isInsufficientMaterial()) return { result: '1/2-1/2', reason: '双方子力都不够将死' };
  if (c.isThreefoldRepetition()) return { result: '1/2-1/2', reason: '同一局面出现三次' };
  if (c.isDrawByFiftyMoves()) return { result: '1/2-1/2', reason: '五十回合没吃子没动兵' };

  return null;
}

const resultText = (g, viewer = '') => {
  if (g.result === '1/2-1/2') return `和棋（${g.reason}）`;

  const winner = g.result === '1-0' ? g.white : g.black;

  return `${g.reason}，${colorName(g.result === '1-0' ? 'w' : 'b', g)}胜（${nameOf(winner, viewer)}${winner === viewer ? '赢了' : '赢'}）`;
};

export function makeMove(root, { game, by, move, now } = {}) {
  const g = pickGame(root, by, game, { myTurn: true });

  if (g.status !== 'playing') throw new Error(`这一局已经结束了：${resultText(g, by)}`);

  const mine = colorOf(g, by);

  if (!mine) throw new Error('这一局没有你');

  const c = replay(g);

  if (c.turn() !== mine) throw new Error(`现在轮到${nameOf(whoOf(g, c.turn()), by)}（${colorName(c.turn(), g)}）走`);
  if (kindOf(g) === 'xiangqi') return xqMove(root, g, c, by, move, now);

  const text = tidyMove(move);

  if (!text) throw new Error('move 写走法：SAN（e4、Nf3、exd5、O-O、e8=Q）或起止格（e2e4、g1f3、e7e8q）');

  let mv = null;
  const cm = COORD_RE.exec(text);

  try {
    mv = cm ? c.move({ from: cm[1].toLowerCase(), to: cm[2].toLowerCase(), ...(cm[3] ? { promotion: cm[3].toLowerCase() } : {}) }) : c.move(text);
  } catch { mv = null; }

  if (!mv) throw new Error(whyIllegal(c, text));

  const { rnow } = clockOf(root, { now });
  g.moves.push({ san: mv.san, from: mv.from, to: mv.to, by, at: rnow });
  g.fen = c.fen();
  const other = opponentOf(g, by);

  // 走了就等于没同意对方的提和
  if (g.drawOffer && g.drawOffer.by === other) g.drawOffer = null;

  const end = endOf(c);

  if (end) {
    Object.assign(g, { status: 'over', result: end.result, reason: end.reason, endedAt: rnow });
    pushEvent(g, other, (to) => `${nameOf(by, to)}走了 ${mv.san}，${resultText(g, to)}`, rnow);
  } else {
    pushEvent(g, other, (to) => `${nameOf(by, to)}走了 ${mv.san}${c.inCheck() ? '（将军）' : ''}，轮到你`, rnow);
  }

  tellWatchers(root, g, by, (to) => `${nameOf(by, to)}走了 ${mv.san}${end ? `，${resultText(g, to)}` : c.inCheck() ? '（将军）' : ''}`, rnow);
  saveGame(root, g);

  return { game: g, san: mv.san, check: c.inCheck(), end };
}

/** 中国象棋走一步（规则和「为什么走不了」都在 xiangqi-rules.js）。 */
function xqMove(root, g, x, by, move, now) {
  const text = clip(move, 20);

  if (!text) throw new Error('move 写走法：中文纵线记法（炮二平五、马8进7、前车进一）或起止点（h2e2）');

  const mv = x.move(text);
  const { rnow } = clockOf(root, { now });
  g.moves.push({ san: mv.san, from: mv.from, to: mv.to, by, at: rnow });
  g.fen = x.fen();
  const other = opponentOf(g, by);

  if (g.drawOffer && g.drawOffer.by === other) g.drawOffer = null;

  const end = x.outcome();

  if (end) {
    Object.assign(g, { status: 'over', result: end.result, reason: end.reason, endedAt: rnow });
    pushEvent(g, other, (to) => `${nameOf(by, to)}走了 ${mv.san}，${resultText(g, to)}`, rnow);
  } else {
    pushEvent(g, other, (to) => `${nameOf(by, to)}走了 ${mv.san}${mv.check ? '（将军）' : ''}，轮到你`, rnow);
  }

  tellWatchers(root, g, by, (to) => `${nameOf(by, to)}走了 ${mv.san}${end ? `，${resultText(g, to)}` : mv.check ? '（将军）' : ''}`, rnow);
  saveGame(root, g);

  return { game: g, san: mv.san, check: mv.check, end };
}

export function resign(root, { game, by, now } = {}) {
  const g = pickGame(root, by, game);

  if (g.status !== 'playing') throw new Error(`这一局已经结束了：${resultText(g, by)}`);

  const mine = colorOf(g, by);

  if (!mine) throw new Error('这一局没有你');

  const { rnow } = clockOf(root, { now });
  Object.assign(g, { status: 'over', result: mine === 'w' ? '0-1' : '1-0', reason: `${colorName(mine, g)}方认输`, endedAt: rnow, drawOffer: null });
  pushEvent(g, opponentOf(g, by), (to) => `${nameOf(by, to)}认输了，你赢了`, rnow);
  tellWatchers(root, g, by, (to) => `${nameOf(by, to)}认输了，${nameOf(opponentOf(g, by), to)}赢`, rnow);
  saveGame(root, g);

  return g;
}

/** 提和；对方已经提过就是同意（和棋）。 */
export function offerDraw(root, { game, by, now } = {}) {
  const g = pickGame(root, by, game);

  if (g.status !== 'playing') throw new Error(`这一局已经结束了：${resultText(g, by)}`);
  if (!colorOf(g, by)) throw new Error('这一局没有你');

  const { rnow } = clockOf(root, { now });
  const other = opponentOf(g, by);

  if (g.drawOffer && g.drawOffer.by === other) {
    Object.assign(g, { status: 'over', result: '1/2-1/2', reason: '双方同意和棋', endedAt: rnow, drawOffer: null });
    pushEvent(g, other, (to) => `${nameOf(by, to)}同意了和棋，这盘和了`, rnow);
    tellWatchers(root, g, by, (to) => `${nameOf(by, to)}同意了和棋，这盘和了`, rnow);
    saveGame(root, g);

    return { game: g, agreed: true };
  }

  if (g.drawOffer && g.drawOffer.by === by) return { game: g, agreed: false, already: true };

  g.drawOffer = { by, at: rnow };
  pushEvent(g, other, (to) => `${nameOf(by, to)}提和（同意也用 draw；接着走就是不同意）`, rnow);
  tellWatchers(root, g, by, (to) => `${nameOf(by, to)}提和了`, rnow);
  saveGame(root, g);

  return { game: g, agreed: false };
}

// ── 看 ───────────────────────────────────────────────────────────────────
/** 文字棋盘（白在下；viewer 执黑就黑在下）。大写白、小写黑，点是空格。 */
export function asciiBoard(c, flip = false) {
  const rows = c.board();
  const order = flip ? [...rows].reverse().map((r) => [...r].reverse()) : rows;
  const files = flip ? 'hgfedcba' : 'abcdefgh';
  const lines = order.map((r, i) => `${flip ? i + 1 : 8 - i} ${r.map((sq) => (sq ? (sq.color === 'w' ? sq.type.toUpperCase() : sq.type) : '.')).join(' ')}`);

  return `${lines.join('\n')}\n  ${files.split('').join(' ')}`;
}

/** 着法记录「1. e4 e5 2. Nf3 …」。 */
export const moveList = (g) => (g.moves || []).reduce((s, m, i) => `${s}${i % 2 === 0 ? `${i ? ' ' : ''}${i / 2 + 1}. ` : ' '}${m.san}`, '');

const XQ_GLYPH = { K: '帅', A: '仕', B: '相', N: '傌', R: '俥', C: '炮', P: '兵', k: '将', a: '士', b: '象', n: '馬', r: '車', c: '砲', p: '卒' };
const FULL_DIGIT = '１２３４５６７８９';

/** 象棋文字棋盘：红子 帅仕相傌俥炮兵、黑子 将士象馬車砲卒，空点「＋」；上下标纵线号（下面那方的在下）。 */
export function xqAsciiBoard(x, flip = false) {
  const b = x.board();
  const ranks = flip ? [0, 1, 2, 3, 4, 5, 6, 7, 8, 9] : [9, 8, 7, 6, 5, 4, 3, 2, 1, 0];
  const files = flip ? [8, 7, 6, 5, 4, 3, 2, 1, 0] : [0, 1, 2, 3, 4, 5, 6, 7, 8];
  const red = files.map((f) => '九八七六五四三二一'[f]).join('');
  const black = files.map((f) => FULL_DIGIT[f]).join('');
  const rows = ranks.map((r) => files.map((f) => XQ_GLYPH[b[r * 9 + f]] || '＋').join(''));
  rows.splice(5, 0, '～～楚河　汉界～～');

  return [flip ? red : black, ...rows, flip ? black : red].join('\n');
}

/** 一局给 viewer 看的文字。 */
export function describeGame(g, viewer = '') {
  const c = replay(g);
  const xq = kindOf(g) === 'xiangqi';
  const last = g.moves.at(-1);
  const head = `${g.id}　${KIND_NAME[kindOf(g)]}　${colorName('w', g)}：${nameOf(g.white, viewer)}　黑：${nameOf(g.black, viewer)}　开局 ${bjLabel(g.startedAt)}`;
  const lines = [head];
  lines.push(xq ? xqAsciiBoard(c, colorOf(g, viewer) === 'b') : asciiBoard(c, colorOf(g, viewer) === 'b'));
  lines.push(`着法：${moveList(g) || '还没走'}`);

  if (last) lines.push(`最后一步：第 ${g.moves.length} 手 ${last.san}（${nameOf(last.by, viewer)}，${bjLabel(last.at)}）`);
  if (g.status === 'over') lines.push(`结束：${resultText(g, viewer)}`);
  else {
    const turnWho = whoOf(g, c.turn());
    lines.push(`轮到${nameOf(turnWho, viewer)}（${colorName(c.turn(), g)}）走${c.inCheck() ? '，正被将军' : ''}`);

    if (g.drawOffer) lines.push(`${nameOf(g.drawOffer.by, viewer)}提了和，还没回`);
    if (turnWho === viewer) lines.push(`你现在能走的（${c.moves().length} 种）：${c.moves().join(' ')}`);
  }

  const near = (g.watchers || []).filter((w) => w !== viewer);
  const talk = (g.talk || []).slice(-4);

  if (g.status === 'playing' && near.length > 0) lines.push(`在旁边看的：${near.map((w) => nameOf(w, viewer)).join('、')}`);
  if (talk.length > 0) lines.push(`棋桌边刚说的：${talk.map((t) => `${nameOf(t.by, viewer)}「${t.text}」`).join('　')}`);

  lines.push(`FEN：${g.fen}`);

  return lines.join('\n');
}

/** 历史对局一行一盘。 */
export function listGames(root, { who = '', limit = 15 } = {}) {
  const rows = allGames(root).filter((g) => !who || g.white === who || g.black === who).slice(0, Math.max(1, Math.min(Number(limit) || 15, 100)));

  return rows;
}

export function gameLine(g, viewer = '') {
  const state = g.status === 'playing' ? `在下，第 ${g.moves.length} 手，轮到${nameOf(whoOf(g, replay(g).turn()), viewer)}` : resultText(g, viewer);

  return `${g.id}　${KIND_NAME[kindOf(g)]}　${colorName('w', g)} ${nameOf(g.white, viewer)} / 黑 ${nameOf(g.black, viewer)}　${bjLabel(g.startedAt)}　${state}`;
}

// ── 该告诉谁 ─────────────────────────────────────────────────────────────
/** who 还没被告诉的事实（各局 events 里 to=who、seq 比记到的大的）。 */
export function pendingNotes(root, who) {
  const seen = readJson(noteFile(root, who)) || {};
  const out = [];

  for (const g of allGames(root)) {
    for (const e of g.events || []) if (e.to === who && e.seq > (Number(seen[g.id]) || 0)) out.push({ game: g.id, seq: e.seq, at: e.at, text: e.text, from: e.from || opponentOf(g, who) });
  }

  return out.sort((a, b) => a.at - b.at);
}

/** 这些告诉过了。 */
export function markNoted(root, who, notes) {
  if (!notes?.length) return;

  const seen = readJson(noteFile(root, who)) || {};

  for (const n of notes) seen[n.game] = Math.max(Number(seen[n.game]) || 0, n.seq);

  writeJson(noteFile(root, who), seen);
}

// ── 给工具用的一个入口 ───────────────────────────────────────────────────
/**
 * who（fish / sister / owner）做 args.action：start / move / look / resign / draw / list。
 * 返回 { text, game? }；做不了抛 Error（一句原因）。send 由两边工具自己发图（要会话通道）。
 */
/** 2026-11-08 下棋的人走到客厅棋桌，坐自己那只圆凳（橘的姐姐、蓝的妹妹；12-16 白的三妹）。老爹不用。 */
const BOARD_STOOL = Object.freeze({ sister: '橘色圆凳', fish: '蓝色圆凳', sanmei: '白色圆凳' });

function sitAtBoard(root, who, opts = {}) {
  const seat = BOARD_STOOL[who];

  if (!seat) return;

  try { if (readWhere(root, who)?.spot !== seat) sitDown(root, who, seat, { minutes: 40, auto: true, now: opts.now }); } catch { /* 坐不下也下得了棋 */ }
}

/** 棋桌上摆的（给 3D 家）：正在下的最新一盘，没有就一天内下完的。{ kind, flip, pieces: [{ x, y（从北往南）, c, t }] }；都没有返回 null。 */
export function boardView(root, { now = Date.now() } = {}) {
  const all = allGames(root), stamp = (g) => Number(g.moves?.at(-1)?.at || g.startedAt || 0);
  const g = all.filter((x) => x.status === 'playing').sort((p, q) => stamp(q) - stamp(p))[0] || all.filter((x) => now - stamp(x) < 86_400e3).sort((p, q) => stamp(q) - stamp(p))[0];

  if (!g) return null;
  const board = replay(g), pieces = [], flip = g.white === 'sister'; // 姐姐的橘凳在北边：她执白 / 红时把棋盘转过来

  if (kindOf(g) === 'xiangqi') {
    board.board().forEach((p, i) => { if (p) pieces.push({ x: i % 9, y: 9 - Math.floor(i / 9), c: p === p.toUpperCase() ? 'w' : 'b', t: p.toLowerCase() }); });
  } else board.board().forEach((row, y) => row.forEach((p, x) => { if (p) pieces.push({ x, y, c: p.color, t: p.type }); }));

  return { kind: kindOf(g), flip, pieces };
}

export function chessAction(root, who, args = {}, opts = {}) {
  const a = args.action;

  if (a === 'start' || a === 'move') sitAtBoard(root, who, opts); // watch、say 自己会坐过去

  switch (a) {
    case 'start': {
      let { white, black } = args;

      if (!white && !black) throw new Error('start 要写 white 和 black（fish / sister / sanmei / owner），比如自己执白就 white 写自己');
      if (!white) white = black === who ? '' : who;
      if (!black) black = white === who ? '' : who;
      if (!white || !black) throw new Error('white 和 black 都写上');

      const g = startGame(root, { white, black, by: who, kind: args.kind || 'chess', ...opts });
      const w = colorName('w', g);

      return { game: g, text: `开了一盘${KIND_NAME[kindOf(g)]}（${g.id}）：${w} ${nameOf(white, who)}，黑 ${nameOf(black, who)}。${white === who ? `你执${w}，先走。` : `${nameOf(white, who)}执${w}先走。`}` };
    }

    case 'move': {
      const r = makeMove(root, { game: args.game, by: who, move: args.move, ...opts });
      const g = r.game;
      const tail = r.end ? `${resultText(g, who)}。` : `${r.check ? '将军。' : ''}轮到${nameOf(opponentOf(g, who), who)}。`;

      return { game: g, text: `第 ${g.moves.length} 手 ${r.san}。${tail}` };
    }

    case 'resign': { const g = resign(root, { game: args.game, by: who, ...opts });

 return { game: g, text: `认输了，这盘${nameOf(opponentOf(g, who), who)}赢。` }; }

    case 'draw': {
      const r = offerDraw(root, { game: args.game, by: who, ...opts });
      const other = nameOf(opponentOf(r.game, who), who);

      return { game: r.game, text: r.agreed ? '同意和棋，这盘和了。' : r.already ? `你已经提过和了，等${other}回。` : `提和了，等${other}回。` };
    }

    case 'list': {
      const rows = listGames(root, { who: args.mine === false ? '' : who, limit: args.limit });

      return { text: rows.length > 0 ? rows.map((g) => gameLine(g, who)).join('\n') : '还没有棋局' };
    }

    case 'watch': {
      const g = watchGame(root, { game: args.game, by: who, ...opts });

      return { game: g, text: `你坐到自己那只圆凳上，看${nameOf(g.white, who)}和${nameOf(g.black, who)}下。之后每走一步都会告诉你一声，想说什么用 say。\n${describeGame(g, who)}` };
    }

    case 'say': {
      const r = sayAtBoard(root, { game: args.game, by: who, text: args.text, ...opts });
      const heard = r.ears.map((w) => nameOf(w, who)).join('、');

      return { game: r.game, text: heard ? `说了，${heard}听得到。` : '说了，可旁边没人听见。' };
    }

    case 'look': {
      let g;

      try { g = pickGame(root, who, args.game); } catch (error) {
        const last = allGames(root).find((x) => x.white === who || x.black === who);
        const others = allGames(root).filter((x) => x.status === 'playing');

        if (!args.game && last) g = last; else if (!args.game && others.length === 1) g = others[0]; else throw error;
      }

      return { game: g, text: describeGame(g, who) };
    }

    default: { throw new Error(`action 只认：${CHESS_ACTIONS.join(' / ')}`);
    }
  }
}

/** 控制台用的一局（中立叫法；老大是 viewer=owner）。 */
export function gameView(g) {
  const c = replay(g);

  if (kindOf(g) === 'xiangqi') return xqView(g, c);

  return {
    id: g.id, kind: 'chess', white: g.white, black: g.black, whiteName: nameOf(g.white), blackName: nameOf(g.black),
    status: g.status, result: g.result, reason: g.reason, resultText: g.status === 'over' ? resultText(g) : '',
    startedAt: g.startedAt, startedBj: bjLabel(g.startedAt), endedAt: g.endedAt || null,
    fen: g.fen, turn: c.turn(), turnWho: whoOf(g, c.turn()), inCheck: c.inCheck(),
    moves: g.moves.map((m) => ({ san: m.san, from: m.from, to: m.to, by: m.by, byName: nameOf(m.by), bj: bjLabel(m.at) })),
    drawOffer: g.drawOffer ? { by: g.drawOffer.by, byName: nameOf(g.drawOffer.by) } : null,
    board: c.board().map((r) => r.map((sq) => (sq ? `${sq.color}${sq.type}` : ''))),
    legal: g.status === 'playing' ? c.moves({ verbose: true }).map((m) => ({ from: m.from, to: m.to, san: m.san, promotion: m.promotion || '' })) : []
  };
}

/** 象棋那一局：board 是 10 行（第 0 行 = 黑方底线）× 9 列，子写成 'wr'（红车）'bk'（黑将）这样；格名是 ICCS（a0 = 红方左下）。 */
function xqView(g, x) {
  const flat = x.board();
  const board = Array.from({ length: 10 }, (_, i) => Array.from({ length: 9 }, (_, f) => { const p = flat[(9 - i) * 9 + f];

 return p ? `${p === p.toUpperCase() ? 'w' : 'b'}${p.toLowerCase()}` : ''; }));
  const pieceNames = {};

  for (const p of 'KABNRCPkabnrcp') pieceNames[`${p === p.toUpperCase() ? 'w' : 'b'}${p.toLowerCase()}`] = xqPieceName(p);

  return {
    id: g.id, kind: 'xiangqi', white: g.white, black: g.black, whiteName: nameOf(g.white), blackName: nameOf(g.black),
    status: g.status, result: g.result, reason: g.reason, resultText: g.status === 'over' ? resultText(g) : '',
    startedAt: g.startedAt, startedBj: bjLabel(g.startedAt), endedAt: g.endedAt || null,
    fen: g.fen, turn: x.turn(), turnWho: whoOf(g, x.turn()), inCheck: x.inCheck(),
    moves: g.moves.map((m) => ({ san: m.san, from: m.from, to: m.to, by: m.by, byName: nameOf(m.by), bj: bjLabel(m.at) })),
    drawOffer: g.drawOffer ? { by: g.drawOffer.by, byName: nameOf(g.drawOffer.by) } : null,
    board, pieceNames,
    legal: g.status === 'playing' ? xqLegal(x.pos).map((m) => ({ from: xqSq(m.from), to: xqSq(m.to), san: xqChinese(x.pos, m), promotion: '' })) : []
  };
}

// ── 工具说明（两边同名同参数，写法照 KITCHEN_TOOL） ──────────────────────
export const CHESS_TOOL = Object.freeze({
  name: 'chess',
  description: '下棋（国际象棋或中国象棋）：跟妹妹 / 姐姐或者你们的父亲下。开一局、走一步、看棋盘、认输、提和、翻以前的对局、把棋盘图发到 QQ。规则程序管（走不了会说为什么），怎么下、下不下、跟谁下都是你自己的事。'
    + '轮到你的时候对方走了什么会告诉你一声。中国象棋的长将判负、三次重复局面判和、六十回合没吃子判和；长捉程序不判，两人自己商量。'
    + '别人在下的时候你可以坐过去看（watch），在旁边看着每一步都会告诉你；想插嘴、吐槽、支招、回嘴就 say，下的人和旁边看的都听得到。看不看、说不说、说什么都随你。',
  actionDescribe: 'start 开一局（写 white、black，中国象棋再写 kind:xiangqi）；move 走一步（写 move）；look 看棋盘（image:true 带一张图给你自己看）；resign 认输；draw 提和（对方提过再 draw 就是同意）；list 以前的对局；send 把当前棋盘图发到 QQ 会话；watch 坐到棋桌边看别人下；say 在棋桌边说一句（写 text）',
  kindDescribe: 'start：下哪种棋，chess 国际象棋（不写就是它）/ xiangqi 中国象棋；之后走子不用再写，按那一盘来',
  playerDescribe: 'fish 小鲸鱼 / sister 克劳德姐姐 / sanmei 白珑（三妹）/ owner 你们的父亲；中国象棋里 white 就是红方（先走）',
  moveDescribe: '国际象棋：SAN（e4、Nf3、exd5、O-O、e8=Q）或起止格（e2e4、g1f3、e7e8q）。中国象棋：中文纵线记法（炮二平五、马8进7、前车进一；红方用一到九，黑方用 1-9）或起止点（h2e2，列 a-i、行 0-9，红方底线是 0）',
  gameDescribe: '哪一盘（id，list 里有）；只在下一盘就不用写',
  imageDescribe: 'look：true 就附一张棋盘图给你自己看',
  textDescribe: 'say：在棋桌边说的那句话'
});
