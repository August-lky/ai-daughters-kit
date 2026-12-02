// 中国象棋棋盘图（2026-11-05 老大要的样子：米色底、木纹、楚河汉界、上一步高亮、「第 N 手」；照国际象棋那张的风格）。
//
// 用 @napi-rs/canvas 自己画，不用任何素材图。棋子字用系统的华文楷体（STKAITI.TTF），没有就退回隶书、再退回微软雅黑；
// 页脚和纵线号用微软雅黑。红方：帥仕相俥傌炮兵；黑方：將士象車馬砲卒。
import fs from 'node:fs';
import { createCanvas, GlobalFonts } from '@napi-rs/canvas';
import { Xiangqi, sqIndex, lineOf } from './xiangqi-rules.js';

const FONT_DIR = process.env.WINDIR ? String.raw`${process.env.WINDIR}\Fonts` : String.raw`C:\Windows\Fonts`;
let fontsReady = null;
/** 注册字体（只做一次）；返回 { piece, text } 两个字体名。 */
export function ensureFonts() {
  if (fontsReady) return fontsReady;

  const reg = (file, family) => { try { const p = `${FONT_DIR}\\${file}`;

 return fs.existsSync(p) && GlobalFonts.registerFromPath(p, family) ? family : ''; } catch { return ''; } };

  const text = reg('msyh.ttc', 'XqText') || 'sans-serif';

  fontsReady = { piece: reg('STKAITI.TTF', 'XqKai') || reg('SIMLI.TTF', 'XqLi') || text, text };

  return fontsReady;
}

const GLYPH = { K: '帥', A: '仕', B: '相', N: '傌', R: '俥', C: '炮', P: '兵', k: '將', a: '士', b: '象', n: '馬', r: '車', c: '砲', p: '卒' };
const CN_NUM = '一二三四五六七八九';
const COLORS = Object.freeze({
  bg: '#F4EAD5', frame: '#6B4426', wood: '#E3C08A', line: '#4A2E18', coord: '#5A3A22',
  red: '#B3261E', black: '#1E1610', face: '#F6E2B8', faceEdge: '#C9A06A', rim: '#7A5230',
  ring: '#FF8A1F', from: 'rgba(255,138,31,0.32)', check: 'rgba(225,30,30,0.85)', text: '#3E2A1A', sub: '#7A5C44'
});
const GAP = 72, MARGIN = 92, FOOT = 96, R = 31;

function rng(seed) {
  let s = seed >>> 0;

  return () => { s = (s * 1_664_525 + 1_013_904_223) >>> 0;

 return s / 2 ** 32; };
}

/** 整块木板：底色 + 横向木纹。 */
function woodPanel(ctx, x, y, w, h) {
  const rand = rng(20_261_105);
  const g = ctx.createLinearGradient(x, y, x + w, y + h);
  g.addColorStop(0, '#E8C894'); g.addColorStop(0.5, COLORS.wood); g.addColorStop(1, '#D9B47C');
  ctx.fillStyle = g;
  ctx.fillRect(x, y, w, h);
  ctx.save();
  ctx.beginPath(); ctx.rect(x, y, w, h); ctx.clip();

  for (let i = 0; i < 140; i++) {
    const yy = y + rand() * h, amp = 0.8 + rand() * 2.2, ph = rand() * Math.PI * 2, len = 40 + rand() * 70;
    ctx.strokeStyle = `rgba(110,65,25,${0.05 + rand() * 0.09})`;
    ctx.lineWidth = 0.8 + rand() * 1.8;
    ctx.beginPath();

    for (let dx = 0; dx <= w; dx += 6) { const py = yy + Math.sin(dx / len + ph) * amp;

 if (dx === 0) ctx.moveTo(x + dx, py); else ctx.lineTo(x + dx, py); }

    ctx.stroke();
  }

  ctx.restore();
}

/** 炮位、兵位的花角。 */
function cornerMarks(ctx, cx, cy, left, right) {
  const d = 5, l = 12;
  const draw = (sx, sy) => {
    ctx.beginPath();
    ctx.moveTo(cx + sx * d, cy + sy * (d + l)); ctx.lineTo(cx + sx * d, cy + sy * d); ctx.lineTo(cx + sx * (d + l), cy + sy * d);
    ctx.stroke();
  };

  if (left) { draw(-1, -1); draw(-1, 1); }

  if (right) { draw(1, -1); draw(1, 1); }
}

/** 一枚棋子：木片 + 双圈 + 楷体字。 */
function piece(ctx, cx, cy, p, font) {
  const red = p === p.toUpperCase();
  const ink = red ? COLORS.red : COLORS.black;
  ctx.save();
  ctx.shadowColor = 'rgba(40,20,5,0.45)'; ctx.shadowBlur = 6; ctx.shadowOffsetX = 2; ctx.shadowOffsetY = 3;
  const g = ctx.createRadialGradient(cx - 8, cy - 10, 4, cx, cy, R);
  g.addColorStop(0, '#FFF3D6'); g.addColorStop(0.7, COLORS.face); g.addColorStop(1, COLORS.faceEdge);
  ctx.fillStyle = g;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.fill();
  ctx.restore();
  ctx.strokeStyle = COLORS.rim; ctx.lineWidth = 2;
  ctx.beginPath(); ctx.arc(cx, cy, R, 0, Math.PI * 2); ctx.stroke();
  ctx.strokeStyle = ink; ctx.lineWidth = 1.6;
  ctx.beginPath(); ctx.arc(cx, cy, R - 5, 0, Math.PI * 2); ctx.stroke();
  ctx.fillStyle = ink;
  ctx.font = `bold 38px ${font}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText(GLYPH[p], cx, cy + 2);
}

/** 照 g.moves（{from,to} ICCS 格）重放成一局。 */
export function replayXq(g) {
  const x = new Xiangqi(g.startFen || undefined);

  for (const m of g.moves || []) x.move(`${m.from}${m.to}`);

  return x;
}

/**
 * 画一局当前的样子，返回 PNG Buffer。
 * opts.flip：黑在下（执黑的人自己看时用）；opts.names：{ red, black } 页脚上的叫法；opts.foot：页脚第一行（不给就按局面写）。
 */
export function renderXiangqi(g, { flip = false, names = {}, foot = '' } = {}) {
  const fonts = ensureFonts();
  const x = replayXq(g);
  const board = x.board();
  const W = MARGIN * 2 + GAP * 8, BH = MARGIN * 2 + GAP * 9, H = BH + FOOT;
  const canvas = createCanvas(W, H);
  const ctx = canvas.getContext('2d');
  ctx.fillStyle = COLORS.bg;
  ctx.fillRect(0, 0, W, H);

  // 木框 + 木板
  ctx.fillStyle = COLORS.frame;
  ctx.fillRect(MARGIN - 40, MARGIN - 40, GAP * 8 + 80, GAP * 9 + 80);
  woodPanel(ctx, MARGIN - 32, MARGIN - 32, GAP * 8 + 64, GAP * 9 + 64);

  // 交叉点坐标：列 f（a..i），行 r（0 = 红方底线）
  const pt = (f, r) => ({ x: MARGIN + (flip ? 8 - f : f) * GAP, y: MARGIN + (flip ? r : 9 - r) * GAP });
  const P = (sq) => pt(sq % 9, Math.floor(sq / 9));

  ctx.strokeStyle = COLORS.line;
  ctx.lineWidth = 4;
  ctx.strokeRect(MARGIN - 8, MARGIN - 8, GAP * 8 + 16, GAP * 9 + 16);
  ctx.lineWidth = 1.6;
  ctx.strokeRect(MARGIN, MARGIN, GAP * 8, GAP * 9);

  // 横线
  for (let r = 0; r <= 9; r++) { const a = pt(0, r), b = pt(8, r); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }

  // 竖线（中间七条在河界断开）
  for (let f = 1; f < 8; f++) {
    for (const [r0, r1] of [[0, 4], [5, 9]]) { const a = pt(f, r0), b = pt(f, r1); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  }

  // 九宫斜线
  for (const [r0, r1] of [[0, 2], [7, 9]]) {
    for (const [f0, f1] of [[3, 5], [5, 3]]) { const a = pt(f0, r0), b = pt(f1, r1); ctx.beginPath(); ctx.moveTo(a.x, a.y); ctx.lineTo(b.x, b.y); ctx.stroke(); }
  }

  // 花角：炮位、兵卒位
  ctx.lineWidth = 1.4;

  for (const [f, r] of [[1, 2], [7, 2], [1, 7], [7, 7], ...[0, 2, 4, 6, 8].flatMap((f) => [[f, 3], [f, 6]])]) {
    const p = pt(f, r);
    const leftEdge = flip ? f === 8 : f === 0, rightEdge = flip ? f === 0 : f === 8;
    cornerMarks(ctx, p.x, p.y, !leftEdge, !rightEdge);
  }

  // 楚河 汉界（字头朝向下面那一方）
  const riverY = MARGIN + GAP * 4.5;
  ctx.fillStyle = COLORS.line;
  ctx.font = `bold 34px ${fonts.piece}`;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillText('楚 河', MARGIN + GAP * 2, riverY + 2);
  ctx.fillText('汉 界', MARGIN + GAP * 6, riverY + 2);

  // 纵线号：下面那一方的号在下，对面的在上
  ctx.fillStyle = COLORS.coord;
  ctx.font = `600 20px ${fonts.text}`;
  const bottom = flip ? 'b' : 'w', top = flip ? 'w' : 'b';
  const label = (f, c) => (c === 'w' ? CN_NUM[lineOf(f, c) - 1] : String(lineOf(f, c)));

  for (let f = 0; f < 9; f++) {
    ctx.fillText(label(f, bottom), pt(f, flip ? 9 : 0).x, MARGIN + GAP * 9 + 64);
    ctx.fillText(label(f, top), pt(f, flip ? 0 : 9).x, MARGIN - 64);
  }

  // 上一步：起点一个淡色框
  const last = g.moves?.at(-1);

  if (last) {
    const p = P(sqIndex(last.from)), s = 18;
    ctx.fillStyle = COLORS.from;
    ctx.beginPath(); ctx.arc(p.x, p.y, R - 6, 0, Math.PI * 2); ctx.fill();
    ctx.strokeStyle = COLORS.ring; ctx.lineWidth = 3;

    for (const [sx, sy] of [[-1, -1], [1, -1], [-1, 1], [1, 1]]) {
      ctx.beginPath(); ctx.moveTo(p.x + sx * s, p.y + sy * (s - 8)); ctx.lineTo(p.x + sx * s, p.y + sy * s); ctx.lineTo(p.x + sx * (s - 8), p.y + sy * s); ctx.stroke();
    }
  }

  // 被将的将帅底下一团红
  if (x.inCheck()) {
    const k = P(x.kingSquare(x.turn()));
    const gr = ctx.createRadialGradient(k.x, k.y, R - 4, k.x, k.y, R + 22);
    gr.addColorStop(0, COLORS.check); gr.addColorStop(1, 'rgba(220,40,40,0)');
    ctx.fillStyle = gr;
    ctx.beginPath(); ctx.arc(k.x, k.y, R + 22, 0, Math.PI * 2); ctx.fill();
  }

  for (const [sq, p] of board.entries()) { if (p) { const q = P(sq); piece(ctx, q.x, q.y, p, fonts.piece); } }

  // 上一步走到的那个子：外面一圈橘色
  if (last) {
    const p = P(sqIndex(last.to));
    ctx.strokeStyle = COLORS.ring; ctx.lineWidth = 4.5;
    ctx.beginPath(); ctx.arc(p.x, p.y, R + 4, 0, Math.PI * 2); ctx.stroke();
  }

  // 页脚
  const fy = BH - 10;
  ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
  ctx.fillStyle = COLORS.text;
  ctx.font = `600 28px ${fonts.text}`;
  ctx.fillText(foot || xqFootLine1(g, x, names), W / 2, fy + 28);
  ctx.fillStyle = COLORS.sub;
  ctx.font = `24px ${fonts.text}`;
  ctx.fillText(`红：${names.red || g.white || '?'}　黑：${names.black || g.black || '?'}`, W / 2, fy + 72);

  return canvas.toBuffer('image/png');
}

/** 「第 N 手 走法 轮谁走」；下完了写结果。 */
export function xqFootLine1(g, x = replayXq(g), names = {}) {
  const last = g.moves?.at(-1);
  const head = last ? `第 ${g.moves.length} 手　${last.san}` : '开局';

  if (g.status === 'over') {
    if (g.result === '1/2-1/2') return `${head}　和棋（${g.reason}）`;

    return `${head}　${g.reason}，${g.result === '1-0' ? '红' : '黑'}胜`;
  }

  const red = x.turn() === 'w';
  const who = red ? names.red || g.white : names.black || g.black;

  return `${head}　轮到${red ? '红' : '黑'}（${who}）走${x.inCheck() ? '　将军' : ''}`;
}
