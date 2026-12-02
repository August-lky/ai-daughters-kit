// 在家里做的那些「坐着的事」也记进动静（2026-11-21 老大：弹琴、读书、画画、刷视频补进去）：
// 她们用了这些工具，就往 共享/家/动静-<谁>.jsonl 记一行 { kind: 'hobby', what, minutes }，身体核心（src/physio/active.js）照这一行给身体和心里的那份。
// 桥接和 sister.mjs 看到她用过的工具时各调一次（工具名可能带 mcp__xxx__ 前缀）。没成的不记。每调一次记一行（翻页、下一条分钟数小）。
import { homeMoment } from './home.js';
import { setHolding } from './trash.js';

// 2026-11-28 做这些事的时候手上拿着什么（3D 家里拿在手上，做完就放下）；弹琴、下棋手在琴键、棋盘上，不拿东西
const HOBBY_HOLD = Object.freeze({ read: { what: '书', kind: 'book', items: ['book'] }, draw: { what: '画本和笔', kind: 'sketchbook', items: ['sketchbook', 'pencil'] }, video: { what: '手机', kind: 'phone', items: ['phone'] }, write: { what: '本子和笔', kind: 'notebook', items: ['notebook', 'pencil'] }, music: { what: '手机', kind: 'phone', items: ['phone'] } });

/** 工具名 → 在做什么、这一下大约几分钟。没列的不记。 */
export const HOBBY_TOOLS = Object.freeze({
  piano: { what: 'piano', minutes: 10 }, // 弹琴
  shelf_read: { what: 'read', minutes: 15 }, shelf_reread: { what: 'read', minutes: 15 }, book_fetch: { what: 'read', minutes: 10 }, novel_read: { what: 'read', minutes: 10 }, turn_page: { what: 'read', minutes: 5 }, // 读书
  draw_picture: { what: 'draw', minutes: 25 }, // 画画
  douyin_watch: { what: 'video', minutes: 10 }, video_watch: { what: 'video', minutes: 10 }, bili_video: { what: 'video', minutes: 10 }, douyin_next: { what: 'video', minutes: 2 }, douyin_listen: { what: 'video', minutes: 2 }, // 刷视频
  music_score: { what: 'music', minutes: 5 }, // 听歌读谱
  chess: { what: 'chess', minutes: 8 }, // 下棋（总是跟人下）
  novel_write: { what: 'write', minutes: 20 }, novel_section_done: { what: 'write', minutes: 5 }, rambling_append: { what: 'write', minutes: 5 }, qq_growth_note: { what: 'write', minutes: 10 }, // 写东西
});

const base = (name) => String(name ?? '').split('__').pop();

/** 这个工具算不算一样「事」：{ what, minutes } | null。 */
export function hobbyOf(name) {
  return HOBBY_TOOLS[base(name)] || null;
}

/** 她用了一个工具：算一样事就记一行动静（没成的不记）。返回记下的 { what, minutes } 或 null。 */
export function noteHobby(root, who, name, { ok = true, write = homeMoment } = {}) {
  const h = ok ? hobbyOf(name) : null;

  if (!h) return null;

  try { write(root, who, 'hobby', { what: h.what, minutes: h.minutes }); } catch { /* 记不下就算了 */ }

  if (HOBBY_HOLD[h.what] && write === homeMoment) { try { setHolding(root, who, { ...HOBBY_HOLD[h.what], until: Date.now() + h.minutes * 60e3 }); } catch { /* 记不上不要紧 */ } }

  return h;
}
