// 国际象棋棋盘图（2026-11-05 老大给的样子：米色底、木纹棋盘、最后一步那个子外面一圈橘色；
// 页脚两行：「第 N 手 走法 轮谁走」「白：谁　黑：谁」）。
//
// 用 @napi-rs/canvas 直接画成 PNG。棋子不用素材图，用字体里的国际象棋符号（Segoe UI Symbol 里有 ♚♛♜♝♞♟），避开素材许可证；
// 中文用微软雅黑。字体找不到就退回默认字体（图照样出，只是不那么好看）。
import fs from 'node:fs';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { replay, nameOf, kindOf } from './chess-game.js';
import { renderXiangqi } from './xiangqi-render.js';

const FONT_DIR = process.env.WINDIR ? String.raw`${process.env.WINDIR}\Fonts` : String.raw`C:\Windows\Fonts`;
let fontsReady = null;
/** 注册字体（只做一次）；返回 { piece, text } 两个字体名。 */
export function ensureFonts() {
  if (fontsReady) return fontsReady;

  const reg = (file, family) => { try { const p = `${FONT_DIR}\\${file}`;

 return fs.existsSync(p) && GlobalFonts.registerFromPath(p, family) ? family : ''; } catch { return ''; } };

  fontsReady = { piece: reg('seguisym.ttf', 'ChessSymbol') || 'sans-serif', text: reg('msyh.ttc', 'ChessText') || 'sans-serif' };

  return fontsReady;
}

// 实心符号（白子也用实心的，填白描黑边，比空心的清楚）
const GLYPH = { k: '\u265A', q: '\u265B', r: '\u265C', b: '\u265D', n: '\u265E', p: '\u265F' };
const COLORS = Object.freeze({
  bg: '#F4EAD5', frame: '#6B4426', light: '#E9CFA3', dark: '#B07B4F', coord: '#5A3A22',
  ring: '#FF8A1F', from: 'rgba(255,138,31,0.28)', check: 'rgba(225,30,30,0.85)', text: '#3E2A1A', sub: '#7A5C44'
});
const SQ = 80, MARGIN = 44, FOOT = 104;

/** 一个固定种子的小随机数（木纹每次一样）。 */
function rng(seed) {
  let s = seed >>> 0;

  return () => { s = (s * 1_664_525 + 1_013_904_223) >>> 0;

 return s / 2 ** 32; };
}

/** 一个格子：底色 + 几道木纹。 */
function woodSquare(ctx, x, y, base, rand) {
  ctx.fillStyle = base;
  ctx.fillRect(x, y, SQ, SQ);
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, SQ, SQ); ctx.clip();
  const lines = 7 + Math.floor(rand() * 4);

  for (let i = 0; i < lines; i++) {
    const yy = y + rand() * SQ, amp = 1.5 + rand() * 3, ph = rand() * Math.PI * 2;
    ctx.strokeStyle = `rgba(90,55,25,${0.06 + rand() * 0.1})`;
    ctx.lineWidth = 0.8 + rand() * 1.6;
    ctx.beginPath();

    for (let dx = 0; dx <= SQ; dx += 4) { const py = yy + Math.sin(dx / 13 + ph) * amp;

 if (dx === 0) ctx.moveTo(x + dx, py); else ctx.lineTo(x + dx, py); }

    ctx.stroke();
  }

  ctx.restore();
}

/**
 * 画一局当前的样子，返回 PNG Buffer。
 * opts.flip：黑在下（执黑的人自己看时用）；opts.viewer：页脚上的叫法跟着谁（不给就是全名）。
 */
export function renderBoard(g, { flip = false, viewer = '' } = {}) {
  const fonts = ensureFonts();
  const c = replay(g);
  const W = MARGIN * 2 + SQ * 8, H = MARGIN * 2 + SQ * 8 + FOOT;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);

  // 木框
  ctx.fillStyle = COLORS.frame;
  ctx.fillRect(MARGIN - 10, MARGIN - 10, SQ * 8 + 20, SQ * 8 + 20);

  const pos = (sq) => { const f = sq.charCodeAt(0) - 97, r = Number(sq[1]) - 1; const col = flip ? 7 - f : f, row = flip ? r : 7 - r;

 return { x: MARGIN + col * SQ, y: MARGIN + row * SQ }; };

  const rand = rng(20_261_105);

  for (let row = 0; row < 8; row++) for (let col = 0; col < 8; col++) woodSquare(ctx, MARGIN + col * SQ, MARGIN + row * SQ, (row + col) % 2 === 0 ? COLORS.light : COLORS.dark, rand);

  // 坐标
  ctx.fillStyle = COLORS.coord;
  ctx.font = `600 20px ${fonts.text}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

  for (let i = 0; i < 8; i++) {
    const file = String.fromCharCode(97 + (flip ? 7 - i : i)), rank = String(flip ? i + 1 : 8 - i);
    ctx.fillText(file, MARGIN + i * SQ + SQ / 2, MARGIN + SQ * 8 + 26);
    ctx.fillText(rank, MARGIN - 26, MARGIN + i * SQ + SQ / 2);
  }

  const last = g.moves.at(-1);

  if (last) { const p = pos(last.from); ctx.fillStyle = COLORS.from; ctx.fillRect(p.x, p.y, SQ, SQ); }

  // 被将的王底下一团红
  if (c.inCheck()) {
    const k = c.findPiece({ type: 'k', color: c.turn() })[0];

    if (k) { const p = pos(k); const gr = ctx.createRadialGradient(p.x + SQ / 2, p.y + SQ / 2, 4, p.x + SQ / 2, p.y + SQ / 2, SQ / 2); gr.addColorStop(0, COLORS.check); gr.addColorStop(1, 'rgba(220,40,40,0)'); ctx.fillStyle = gr; ctx.fillRect(p.x, p.y, SQ, SQ); }
  }

  // 棋子
  ctx.font = `64px ${fonts.piece}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';

  for (const row of c.board()) for (const sq of row) {
    if (!sq) continue;

    const p = pos(sq.square), cx = p.x + SQ / 2, cy = p.y + SQ / 2 + 3;
    const ch = GLYPH[sq.type];
    ctx.lineJoin = 'round';

    if (sq.color === 'w') { ctx.lineWidth = 5; ctx.strokeStyle = '#2B1D12'; ctx.strokeText(ch, cx, cy); ctx.fillStyle = '#FFFDF7'; ctx.fillText(ch, cx, cy); }
    else { ctx.lineWidth = 2.5; ctx.strokeStyle = '#F5E6CC'; ctx.strokeText(ch, cx, cy); ctx.fillStyle = '#1E140C'; ctx.fillText(ch, cx, cy); }
  }

  // 最后一步走到的那个子：外面一圈橘色
  if (last) {
    const p = pos(last.to);
    ctx.strokeStyle = COLORS.ring; ctx.lineWidth = 5;
    ctx.beginPath(); ctx.arc(p.x + SQ / 2, p.y + SQ / 2, SQ / 2 - 5, 0, Math.PI * 2); ctx.stroke();
  }

  // 页脚
  const fy = MARGIN * 2 + SQ * 8 - 4;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = COLORS.text;
  ctx.font = `600 28px ${fonts.text}`;
  ctx.fillText(footLine1(g, c, viewer), W / 2, fy + 28);
  ctx.fillStyle = COLORS.sub;
  ctx.font = `24px ${fonts.text}`;
  ctx.fillText(`白：${nameOf(g.white, viewer === g.white ? '' : viewer)}　黑：${nameOf(g.black, viewer === g.black ? '' : viewer)}`, W / 2, fy + 72);

  return canvas.toBuffer('image/png');
}

/** 「第 N 手 走法 轮谁走」；下完了写结果。 */
export function footLine1(g, c = replay(g), viewer = '') {
  const last = g.moves.at(-1);
  const head = last ? `第 ${g.moves.length} 手　${last.san}` : '开局';

  if (g.status === 'over') {
    if (g.result === '1/2-1/2') return `${head}　和棋（${g.reason}）`;

    return `${head}　${g.reason}，${g.result === '1-0' ? '白' : '黑'}胜`;
  }

  const turn = c.turn() === 'w' ? '白' : '黑';
  const who = c.turn() === 'w' ? g.white : g.black;

  return `${head}　轮到${turn}（${nameOf(who, viewer === who ? '' : viewer)}）走${c.inCheck() ? '　将军' : ''}`;
}

/** who 自己看 / 发出去的那张：执黑就黑在下，页脚叫法跟着她。中国象棋那盘交给 xiangqi-render.js 画。 */
export function boardPngFor(g, who) {
  const flip = g.black === who && g.white !== who;

  if (kindOf(g) === 'xiangqi') return renderXiangqi(g, { flip, names: { red: nameOf(g.white, who === g.white ? '' : who), black: nameOf(g.black, who === g.black ? '' : who) } });

  return renderBoard(g, { flip, viewer: who });
}
