// 中国象棋规则（2026-11-05 老大批：规则自己写、不接引擎；记法用中文纵线记法「炮二平五」「马8进7」，也认 ICCS 坐标「h2e2」）。
//
// 棋盘 9 列 × 10 行：格号 = 行 * 9 + 列；列 0..8 = ICCS 的 a..i（红方从左到右），行 0..9 = 红方底线到黑方底线。
// 子用 FEN 字母：红大写 K A B N R C P，黑小写。FEN 第一段从黑方底线（第 9 行）写起，轮走方 w = 红、b = 黑。
// 纵线号：红方从自己右手数（i 线 = 一），黑方从自己右手数（a 线 = 1）。
//
// 终局：轮走的一方无子可走就输（将死或困毙）；双方都没有能过河的子判和；120 步（60 回合）没吃子判和；
// 同一局面第 3 次出现时，这一段里一方步步将军、另一方不是，长将的一方负，否则判和。「长捉」不判，留给下棋的人提和。
// 不评价好坏、不替人想：这里只回答「能不能走、走了是什么」。

export const START_FEN = 'rnbakabnr/9/1c5c1/p1p1p1p1p/9/9/P1P1P1P1P/1C5C1/9/RNBAKABNR w - - 0 1';
export const FILES = 'abcdefghi';
const CN_NUM = '一二三四五六七八九';
const RED_NAME = { K: '帅', A: '仕', B: '相', N: '马', R: '车', C: '炮', P: '兵' };
const BLACK_NAME = { k: '将', a: '士', b: '象', n: '马', r: '车', c: '炮', p: '卒' };
// 写法里各种字都认（繁体、俥傌、砲、士相互写混也认）
const NAME_ALIAS = {
  帅: 'k', 帥: 'k', 将: 'k', 將: 'k', 仕: 'a', 士: 'a', 相: 'b', 象: 'b', 马: 'n', 馬: 'n', 傌: 'n', 碼: 'n',
  车: 'r', 車: 'r', 俥: 'r', 炮: 'c', 砲: 'c', 包: 'c', 兵: 'p', 卒: 'p'
};
const TYPE_NAME = { k: '将帅', a: '仕士', b: '相象', n: '马', r: '车', c: '炮', p: '兵卒' };

const isRed = (p) => p !== '' && p === p.toUpperCase();
const colorOfPiece = (p) => (p ? (isRed(p) ? 'w' : 'b') : '');
const typeOf = (p) => p.toLowerCase();
const rankOf = (sq) => Math.floor(sq / 9);
const fileOf = (sq) => sq % 9;
const at = (r, f) => (r >= 0 && r <= 9 && f >= 0 && f <= 8 ? r * 9 + f : -1);
export const sqName = (sq) => `${FILES[fileOf(sq)]}${rankOf(sq)}`;
export const sqIndex = (s) => { const m = /^([a-i])(\d)$/.exec(String(s).toLowerCase());

 return m ? Number(m[2]) * 9 + FILES.indexOf(m[1]) : -1; };

const other = (c) => (c === 'w' ? 'b' : 'w');
const inPalace = (sq, c) => { const r = rankOf(sq), f = fileOf(sq);

 return f >= 3 && f <= 5 && (c === 'w' ? r <= 2 : r >= 7); };

const ownSide = (sq, c) => (c === 'w' ? rankOf(sq) <= 4 : rankOf(sq) >= 5);
const fwd = (c) => (c === 'w' ? 1 : -1);

/** 这一方眼里第 f 列是第几路（1..9）。 */
export const lineOf = (f, c) => (c === 'w' ? 9 - f : f + 1);
const fileOfLine = (n, c) => (c === 'w' ? 9 - n : n - 1);
const numText = (n, c) => (c === 'w' ? CN_NUM[n - 1] : String(n));
export const pieceName = (p) => (isRed(p) ? RED_NAME[p] : BLACK_NAME[p]);

// ── FEN ──────────────────────────────────────────────────────────────────
export function parseFen(fen) {
  const parts = String(fen || '').trim().split(/\s+/);
  const rows = (parts[0] || '').split('/');

  if (rows.length !== 10) throw new Error('FEN 要有 10 行');

  const board = Array.from({ length: 90 }, () => '');

  for (const [i, row] of rows.entries()) {
    let f = 0;
    const r = 9 - i;

    for (const ch of row) {
      if (/\d/.test(ch)) f += Number(ch);
      else if (/[kabnrcp]/i.test(ch)) { if (f > 8) throw new Error(`FEN 第 ${i + 1} 行超过 9 列`);

 board[r * 9 + f] = ch; f++; }
      else throw new Error(`FEN 里有认不得的字：${ch}`);
    }

    if (f !== 9) throw new Error(`FEN 第 ${i + 1} 行不是 9 列`);
  }

  return { board, turn: parts[1] === 'b' ? 'b' : 'w', idle: Number(parts[4]) || 0, fullmove: Number(parts[5]) || 1 };
}

export function toFen(pos) {
  const rows = [];

  for (let r = 9; r >= 0; r--) {
    let s = '', gap = 0;

    for (let f = 0; f < 9; f++) {
      const p = pos.board[r * 9 + f];

      if (!p) { gap++; continue; }

      if (gap) { s += gap; gap = 0; }

      s += p;
    }

    rows.push(gap ? s + gap : s);
  }

  return `${rows.join('/')} ${pos.turn} - - ${pos.idle} ${pos.fullmove}`;
}

// ── 走法生成 ─────────────────────────────────────────────────────────────
const ORTHO = [[1, 0], [-1, 0], [0, 1], [0, -1]];
const DIAG = [[1, 1], [1, -1], [-1, 1], [-1, -1]];
// 马：[dr, df, 马腿 dr, 马腿 df]
const KNIGHT = [[2, 1, 1, 0], [2, -1, 1, 0], [-2, 1, -1, 0], [-2, -1, -1, 0], [1, 2, 0, 1], [-1, 2, 0, 1], [1, -2, 0, -1], [-1, -2, 0, -1]];

/** 一个子不管自己被不被将能去的地方（含吃子）。 */
function pseudoFrom(board, sq) {
  const p = board[sq];

  if (!p) return [];

  const c = colorOfPiece(p), r = rankOf(sq), f = fileOf(sq), out = [];
  const push = (to) => { if (to >= 0 && colorOfPiece(board[to]) !== c) out.push(to); };

  switch (typeOf(p)) {
    case 'k': { for (const [dr, df] of ORTHO) { const to = at(r + dr, f + df);

 if (to >= 0 && inPalace(to, c)) push(to); }

 break;
    }

    case 'a': { for (const [dr, df] of DIAG) { const to = at(r + dr, f + df);

 if (to >= 0 && inPalace(to, c)) push(to); }

 break;
    }

    case 'b': {
      for (const [dr, df] of DIAG) {
        const to = at(r + 2 * dr, f + 2 * df), eye = at(r + dr, f + df);

        if (to >= 0 && ownSide(to, c) && !board[eye]) push(to);
      }

      break;
    }

    case 'n': {
      for (const [dr, df, lr, lf] of KNIGHT) { const to = at(r + dr, f + df);

 if (to >= 0 && !board[at(r + lr, f + lf)]) push(to); }

      break;
    }

    case 'r': {
      for (const [dr, df] of ORTHO) {
        for (let k = 1; ; k++) { const to = at(r + dr * k, f + df * k);

 if (to < 0) break;

 push(to);

 if (board[to]) break; }
      }

      break;
    }

    case 'c': {
      for (const [dr, df] of ORTHO) {
        let screen = false;

        for (let k = 1; ; k++) {
          const to = at(r + dr * k, f + df * k);

          if (to < 0) break;
          if (!screen) { if (board[to]) screen = true; else out.push(to); }
          else if (board[to]) { if (colorOfPiece(board[to]) !== c) out.push(to);

 break; }
        }
      }

      break;
    }

    case 'p': {
      push(at(r + fwd(c), f));

      if (!ownSide(sq, c)) { push(at(r, f + 1)); push(at(r, f - 1)); }

      break;
    }

    default: { break;
    }
  }

  return out;
}

const kingSq = (board, c) => board.indexOf((c === 'w' ? 'K' : 'k'));

/** 两个将帅在同一条线上、中间没子。 */
export function kingsFacing(board) {
  const a = kingSq(board, 'w'), b = kingSq(board, 'b');

  if (a < 0 || b < 0 || fileOf(a) !== fileOf(b)) return false;

  for (let s = a + 9; s < b; s += 9) if (board[s]) return false;

  return true;
}

/** c 这一方的将帅正被对方的子攻击（不算照面，照面另看）。 */
export function attacked(board, c) {
  const k = kingSq(board, c);

  if (k < 0) return true;

  const r = rankOf(k), f = fileOf(k), them = other(c);
  const is = (sq, t) => sq >= 0 && board[sq] && colorOfPiece(board[sq]) === them && typeOf(board[sq]) === t;

  // 车、炮（还有对面将帅当车看 = 照面）
  for (const [dr, df] of ORTHO) {
    let seen = 0;

    for (let k2 = 1; ; k2++) {
      const sq = at(r + dr * k2, f + df * k2);

      if (sq < 0) break;
      if (!board[sq]) continue;
      if (seen === 0 && (is(sq, 'r') || (df === 0 && is(sq, 'k')))) return true;
      if (seen === 1) { if (is(sq, 'c')) return true;

 break; }

      seen++;
    }
  }

  // 马：马在 k - 走法 的位置，马腿在马旁边
  for (const [dr, df, lr, lf] of KNIGHT) {
    const nr = r - dr, nf = f - df, n = at(nr, nf);

    if (is(n, 'n') && !board[at(nr + lr, nf + lf)]) return true;
  }

  // 兵卒：对方兵从正前方（对它来说）或过河后从左右
  if (is(at(r - fwd(them), f), 'p')) return true;

  for (const df of [1, -1]) { const s = at(r, f + df);

 if (is(s, 'p') && !ownSide(s, them)) return true; }

  return false;
}

const illegalAfter = (board, from, to, c) => {
  const b = [...board];
  b[to] = b[from]; b[from] = '';

  return attacked(b, c);
};

/** 当前一方所有合法着法 [{from,to}]。from 给了就只看那个子。 */
export function legalMoves(pos, from = -1) {
  const out = [];
  const list = from >= 0 ? [from] : pos.board.map((_, i) => i);

  for (const sq of list) {
    if (colorOfPiece(pos.board[sq]) !== pos.turn) continue;

    for (const to of pseudoFrom(pos.board, sq)) if (!illegalAfter(pos.board, sq, to, pos.turn)) out.push({ from: sq, to });
  }

  return out;
}

export function applyMove(pos, { from, to }) {
  const board = [...pos.board];
  const captured = board[to];
  board[to] = board[from]; board[from] = '';

  return { board, turn: other(pos.turn), idle: captured ? 0 : pos.idle + 1, fullmove: pos.fullmove + (pos.turn === 'b' ? 1 : 0), captured };
}

export const inCheck = (pos) => attacked(pos.board, pos.turn);

/** perft：走 depth 步一共多少种局面（验规则用）。 */
export function perft(pos, depth) {
  if (depth === 0) return 1;

  const moves = legalMoves(pos);

  if (depth === 1) return moves.length;

  let n = 0;

  for (const m of moves) n += perft(applyMove(pos, m), depth - 1);

  return n;
}

// ── 中文纵线记法 ─────────────────────────────────────────────────────────
/** 同一列上同类子从前到后的叫法。 */
function rankWords(count) {
  if (count === 2) return ['前', '后'];
  if (count === 3) return ['前', '中', '后'];

  return [...CN_NUM.slice(0, count)];
}

/** 和 sq 同一列、同色同类的子，从前往后排。 */
function sameFile(board, sq) {
  const p = board[sq], c = colorOfPiece(p), f = fileOf(sq);
  const list = [];

  for (let r = 0; r <= 9; r++) if (board[r * 9 + f] === p) list.push(r * 9 + f);

  return c === 'w' ? list.reverse() : list;
}

/** 这一步（合法的）写成中文：炮二平五、马8进7、前车进一。 */
export function toChinese(pos, { from, to }) {
  const p = pos.board[from], c = colorOfPiece(p), t = typeOf(p);
  const fr = rankOf(from), ff = fileOf(from), tr = rankOf(to), tf = fileOf(to);
  const col = sameFile(pos.board, from);
  let head;

  if (col.length > 1) {
    const word = rankWords(col.length)[col.indexOf(from)];
    // 兵卒在不止一列上叠着时，用「前七」这种（位置 + 纵线）分清
    const multiCol = t === 'p' && new Set(pos.board.map((q, i) => (q === p ? fileOf(i) : -1)).filter((x) => x >= 0 && pos.board.filter((q2, j) => q2 === p && fileOf(j) === x).length > 1)).size > 1;
    head = multiCol ? `${word}${numText(lineOf(ff, c), c)}` : `${word}${pieceName(p)}`;
  } else {
    head = `${pieceName(p)}${numText(lineOf(ff, c), c)}`;
  }

  if (fr === tr) return `${head}平${numText(lineOf(tf, c), c)}`;

  const dir = (tr - fr) * fwd(c) > 0 ? '进' : '退';
  const straight = t === 'r' || t === 'c' || t === 'p' || t === 'k';

  return `${head}${dir}${straight ? numText(Math.abs(tr - fr), c) : numText(lineOf(tf, c), c)}`;
}

const DIGIT = { 一: 1, 二: 2, 三: 3, 四: 4, 五: 5, 六: 6, 七: 7, 八: 8, 九: 9 };
/** 统一写法：全角数字、中文数字都换成 1-9，子名换成类型字母，去掉空白和标点。 */
function normalize(text) {
  let s = '';

  for (const ch of String(text || '').replaceAll(/[\s，。,.!！?？+＋#＃]/g, '')) {
    const code = ch.charCodeAt(0);

    if (code >= 0xFF_10 && code <= 0xFF_19) s += String(code - 0xFF_10);
    else if (DIGIT[ch]) s += String(DIGIT[ch]);
    else if (NAME_ALIAS[ch]) s += NAME_ALIAS[ch];
    else if (ch === '後') s += '后';
    else if (ch === '進') s += '进';
    else s += ch;
  }

  return s;
}

/** 把中文写法解析成结构（不管走不走得通）。认不出返回 null。 */
function parseShape(norm) {
  const m = /^([前中后])?([kabnrcp])?([1-9])?([进退平])([1-9])$/.exec(norm);

  if (!m || (!m[2] && !(m[1] && m[3])) || (!m[1] && !m[3])) {
    // 「1兵进1」「3兵平4」这种（第几个兵）
    const m2 = /^([1-5])([kabnrcp])([进退平])([1-9])$/.exec(norm);

    return m2 ? { order: Number(m2[1]), type: m2[2], dir: m2[3], num: Number(m2[4]) } : null;
  }

  return { order: m[1] || '', type: m[2] || 'p', line: m[3] ? Number(m[3]) : 0, dir: m[4], num: Number(m[5]) };
}

const ICCS_RE = /^([a-i])(\d)[-—→]?([a-i])(\d)$/i;

/**
 * 把一句走法认成这一方的一步合法着法；走不了就抛错，说清为什么（没子 / 蹩马腿 / 塞象眼 / 出九宫 / 过河 / 走了被将 / 将帅照面…）。
 * 认：炮二平五、马8进7、前车进一、车一进一（红方用阿拉伯数字也行）、h2e2 / h2-e2。
 */
export function parseMove(pos, text) {
  const raw = String(text || '').trim();
  const legal = legalMoves(pos);
  const ic = ICCS_RE.exec(raw.replaceAll(/\s/g, ''));

  if (ic) {
    const from = sqIndex(ic[1] + ic[2]), to = sqIndex(ic[3] + ic[4]);
    const hit = legal.find((m) => m.from === from && m.to === to);

    if (hit) return hit;

    throw new Error(whyNot(pos, from, to));
  }

  const norm = normalize(raw);

  for (const m of legal) if (normalize(toChinese(pos, m)) === norm) return m;

  // 没对上：照写法找那个子和想去的地方，说原因
  const shape = parseShape(norm);

  if (!shape) throw new Error(`认不出「${raw.slice(0, 20)}」。写法像「炮二平五」「马8进7」「前车进一」，也可以写起止点「h2e2」`);

  const froms = candidates(pos, shape);

  if (typeof froms === 'string') throw new Error(froms);

  const reasons = [];

  for (const from of froms) {
    const to = targetOf(pos, from, shape);

    if (typeof to === 'string') { reasons.push(to); continue; }

    const hit = legal.find((m) => m.from === from && m.to === to);

    if (hit) return hit;

    reasons.push(whyNot(pos, from, to));
  }

  throw new Error(reasons[0] || `「${raw.slice(0, 20)}」走不了`);
}

/** 写法指的是自己哪个（些）子；指不出来就返回原因字符串。 */
function candidates(pos, shape) {
  const c = pos.turn;
  const mine = pos.board.map((p, i) => (p && colorOfPiece(p) === c && typeOf(p) === shape.type ? i : -1)).filter((i) => i >= 0);
  const label = c === 'w' ? RED_NAME[shape.type.toUpperCase()] : BLACK_NAME[shape.type];

  if (mine.length === 0) return `你已经没有${label}了`;

  let pool = mine;

  if (shape.line) {
    pool = pool.filter((sq) => fileOf(sq) === fileOfLine(shape.line, c));

    if (pool.length === 0) return `你在第 ${numText(shape.line, c)} 路上没有${label}`;
  }

  if (shape.order) {
    const files = new Map();

    for (const sq of pool) files.set(fileOf(sq), [...(files.get(fileOf(sq)) || []), sq]);

    const stacks = [...files.values()].filter((l) => l.length > 1).map((l) => (c === 'w' ? l.sort((a, b) => b - a) : l.sort((a, b) => a - b)));

    if (stacks.length === 0) return `你没有两个${label}在同一路上，不用写前后，写「${label}几路」就行`;

    const picked = [];

    for (const st of stacks) {
      const words = rankWords(st.length);
      const idx = typeof shape.order === 'number' ? shape.order - 1 : words.indexOf(shape.order);

      if (idx >= 0 && idx < st.length) picked.push(st[idx]);
    }

    if (picked.length === 0) return `同一路上的${label}没有「${shape.order}」这个`;

    return picked;
  }

  return pool;
}

/** 照写法算这个子要去哪；写法本身不成立返回原因。 */
function targetOf(pos, from, shape) {
  const c = pos.turn, p = pos.board[from], t = typeOf(p), r = rankOf(from), f = fileOf(from);
  const name = pieceName(p);

  if (shape.dir === '平') {
    if (t === 'n' || t === 'b' || t === 'a') return `${name}不能「平」，${name}只能斜着走（写进或退加要到的那一路）`;

    const tf = fileOfLine(shape.num, c);

    if (tf === f) return `已经在第 ${numText(shape.num, c)} 路上了`;

    return r * 9 + tf;
  }

  const sign = (shape.dir === '进' ? 1 : -1) * fwd(c);

  if (t === 'r' || t === 'c' || t === 'p' || t === 'k') {
    const to = at(r + sign * shape.num, f);

    return to < 0 ? `往${shape.dir === '进' ? '前' : '后'}走 ${shape.num} 步就出棋盘了` : to;
  }

  const tf = fileOfLine(shape.num, c), dfAbs = Math.abs(tf - f);
  let dr;

  if (t === 'n') { if (dfAbs !== 1 && dfAbs !== 2) return `马从第 ${numText(lineOf(f, c), c)} 路走不到第 ${numText(shape.num, c)} 路（马一次只横移一或两路）`;

 dr = dfAbs === 1 ? 2 : 1; }
  else if (t === 'b') { if (dfAbs !== 2) return `${name}一次要横移两路，第 ${numText(lineOf(f, c), c)} 路到不了第 ${numText(shape.num, c)} 路`;

 dr = 2; }
  else { if (dfAbs !== 1) return `${name}一次只斜走一格，第 ${numText(lineOf(f, c), c)} 路到不了第 ${numText(shape.num, c)} 路`;

 dr = 1; }

  const to = at(r + sign * dr, tf);

  return to < 0 ? '那样就出棋盘了' : to;
}

/** from → to 为什么走不了（已知不是合法着法）；最后列出这个子能走的几步。 */
export function whyNot(pos, from, to) {
  const p = from >= 0 ? pos.board[from] : '';
  const c = pos.turn;

  if (from < 0 || to < 0) return '格子写错了：列是 a-i（红方从左到右），行是 0-9（红方底线是 0）';
  if (!p) return `${sqName(from)} 上没有子`;
  if (colorOfPiece(p) !== c) return `${sqName(from)} 上是对方的${pieceName(p)}`;

  const name = pieceName(p), t = typeOf(p);
  const r = rankOf(from), f = fileOf(from), tr = rankOf(to), tf = fileOf(to), dr = tr - r, df = tf - f;
  let why = '';

  if (pseudoFrom(pos.board, from).includes(to)) {
    const b = [...pos.board];
    b[to] = b[from]; b[from] = '';

    if (inCheck(pos)) why = '你正被将军，这一步解不了将';
    else why = kingsFacing(b) ? '走了以后将帅照面（白脸将），不行' : '走了以后自己的将帅会被吃，不行';
  } else if (colorOfPiece(pos.board[to]) === c) {
    why = `${sqName(to)} 上是你自己的${pieceName(pos.board[to])}`;
  } else if (t === 'n' && ((Math.abs(dr) === 2 && Math.abs(df) === 1) || (Math.abs(dr) === 1 && Math.abs(df) === 2))) {
    why = '蹩马腿了：马走的那个方向紧挨着有子';
  } else if (t === 'b' && Math.abs(dr) === 2 && Math.abs(df) === 2) {
    why = ownSide(to, c) ? '塞象眼了：田字中间有子' : `${name}不能过河`;
  } else if ((t === 'k' || t === 'a') && !inPalace(to, c)) {
    why = `${name}不能出九宫`;
  } else if (t === 'p' && dr * fwd(c) < 0) {
    why = `${name}不能后退`;
  } else if (t === 'p' && dr === 0 && ownSide(from, c)) {
    why = `${name}没过河，还不能横着走`;
  } else if (t === 'c' && (dr === 0 || df === 0) && pos.board[to]) {
    why = '炮吃子要隔着正好一个子（炮架）';
  } else if ((t === 'r' || t === 'c') && (dr === 0 || df === 0)) {
    why = '路上有子挡着';
  } else {
    why = `${name}不这么走`;
  }

  const can = legalMoves(pos, from).map((m) => toChinese(pos, m));

  return `${why}。这个${name}现在${can.length > 0 ? `能走：${can.join('、')}` : '一步也走不了'}`;
}

// ── 一局 ─────────────────────────────────────────────────────────────────
const posKey = (pos) => `${pos.board.map((p) => p || '.').join('')}${pos.turn}`;
const hasAttacker = (board, c) => board.some((p) => p && colorOfPiece(p) === c && 'nrcp'.includes(typeOf(p)));

/**
 * 一局象棋（接口仿 chess.js 用到的那几样：move / turn / inCheck / fen / history / outcome）。
 * move(text) 走不了会抛错，错误信息就是原因。
 */
export class Xiangqi {
  constructor(fen = START_FEN) {
    this.pos = parseFen(fen);
    this.past = [];
    this.keys = [posKey(this.pos)];
  }

  turn() { return this.pos.turn; }
  fen() { return toFen(this.pos); }
  inCheck() { return inCheck(this.pos); }
  board() { return [...this.pos.board]; }
  history() { return this.past.map((m) => m.san); }
  moves() { return legalMoves(this.pos).map((m) => toChinese(this.pos, m)); }
  kingSquare(c) { return kingSq(this.pos.board, c); }

  move(text) {
    const m = parseMove(this.pos, text);
    const san = toChinese(this.pos, m);
    const before = this.pos;
    this.pos = applyMove(before, m);
    const rec = { san, from: sqName(m.from), to: sqName(m.to), piece: before.board[m.from], captured: this.pos.captured || '', check: inCheck(this.pos), color: before.turn };
    this.past.push(rec);
    this.keys.push(posKey(this.pos));

    return rec;
  }

  /** 下完了没有：{ result: '1-0'|'0-1'|'1/2-1/2', reason } 或 null。1-0 = 红胜。 */
  outcome() {
    const {pos} = this;
    const win = (c, reason) => ({ result: c === 'w' ? '1-0' : '0-1', reason });

    if (legalMoves(pos).length === 0) return win(other(pos.turn), inCheck(pos) ? '将死' : '困毙（无子可走）');
    if (!hasAttacker(pos.board, 'w') && !hasAttacker(pos.board, 'b')) return { result: '1/2-1/2', reason: '双方都没有能过河攻击的子' };

    const key = this.keys.at(-1);
    const seen = this.keys.reduce((n, k) => n + (k === key ? 1 : 0), 0);

    if (seen >= 3) {
      const first = this.keys.indexOf(key);
      const cycle = this.past.slice(first);
      const allCheck = (c) => { const mine = cycle.filter((m) => m.color === c);

 return mine.length > 0 && mine.every((m) => m.check); };

      const rc = allCheck('w'), bc = allCheck('b');

      if (rc && !bc) return win('b', '红方长将，判负');
      if (bc && !rc) return win('w', '黑方长将，判负');

      return { result: '1/2-1/2', reason: '同一局面出现三次' };
    }

    if (pos.idle >= 120) return { result: '1/2-1/2', reason: '六十回合没有吃子' };

    return null;
  }
}

export const TYPE_LABEL = TYPE_NAME;
