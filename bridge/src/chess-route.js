// 棋盘上的事往哪递、什么时候递（2026-11-05 修：姐妹俩在小房子里下棋，姐姐每走一步都去叫醒妹妹的老爹私聊，那边的她没在下棋，被叫醒五六回）。
//
// 姐妹俩两边（桥接、sister.mjs）共用，规矩对称：
//   1. 递给正在下这盘棋的那个她：每盘棋记下她上一次在哪个会话动的棋（.在哪-<who>.json），棋盘上的事递回那个会话。
//   2. 不每一步都叫：最新一条刚来不到 quietMs 先攒着（对方可能还在连着走、在说话），几步合成一条；
//      她下棋的那个群里对方刚说过话（这一步她在群里本来就看得到），就不单独叫醒，跟着下一次叫醒顺带。
// 程序只给事实，叫醒的话照旧是 chess-game.js 里写好的那几句。
import fs from 'node:fs';
import path from 'node:path';
import { CHESS_DIR_NAME, allGames, replay, clockOf } from './chess-game.js';
import { isMovedIn } from './residents.js';

export const CHESS_NOTE_TIMING = Object.freeze({
  quietMs: 20e3, // 最新一条来了 20 秒还没新的，才递（几步合成一条）
  maxHoldMs: 90e3, // 最早一条最多攒 90 秒
  sameRoomMs: 3 * 60e3 // 对方 3 分钟内在同一个群里说过话 = 她在群里看得到
});

const roomFile = (root, who) => path.join(root, CHESS_DIR_NAME, `.在哪-${who}.json`);
const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } };

const colorOf = (g, who) => (g.white === who ? 'w' : g.black === who ? 'b' : '');

/** 调 chess 的参数 → 是哪一盘：写了 game 就是它；只在下一盘就是那盘；好几盘里只有一盘轮到她就是那盘；认不出给 ''。 */
export function guessGameOf(root, who, args = {}) {
  if (args.game) return String(args.game).slice(0, 40);

  const mine = allGames(root).filter((g) => g.status === 'playing' && colorOf(g, who));

  if (mine.length === 1) return mine[0].id;

  const turn = mine.filter((g) => { try { return replay(g).turn() === colorOf(g, who); } catch { return false; } });

  return turn.length === 1 ? turn[0].id : '';
}

/** who 刚在 key 这个会话里动了棋：记下来。认得出哪盘就记在那盘上；开局前、认不出的只记「最近一次」。时间记真实时间（跟棋局里的一样）。 */
export function recordChessRoom(root, who, key, { game = '', now } = {}) {
  if (!key) return;

  const { rnow } = clockOf(root, { now });
  const rec = readJson(roomFile(root, who)) || {};
  rec.last = { key: String(key), at: rnow };
  rec.games ||= {};

  if (game) rec.games[game] = { key: String(key), at: rnow };

  const ids = Object.keys(rec.games);

  if (ids.length > 30) for (const id of ids.sort((a, b) => rec.games[a].at - rec.games[b].at).slice(0, ids.length - 30)) delete rec.games[id];

  fs.mkdirSync(path.dirname(roomFile(root, who)), { recursive: true });
  const tmp = `${roomFile(root, who)}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(rec, null, 1));
  fs.renameSync(tmp, roomFile(root, who));
}

/** who 这盘棋在哪个会话动的：记在这盘上的；没有就看「最近一次」是不是这盘开了以后（开局那一下还没有棋局 id）。都没有给 null。 */
export function chessRoomOf(root, who, gameId) {
  const rec = readJson(roomFile(root, who));

  if (!rec) return null;
  if (rec.games?.[gameId]?.key) return rec.games[gameId];

  const g = allGames(root).find((x) => x.id === gameId);

  if (g && rec.last?.key && Number(rec.last.at) >= Number(g.startedAt) - 60e3) return rec.last;

  return null;
}

/** who 最后一次动这一盘（走、看、发图…）的真实时间；没记过给 0。 */
export const chessActedAt = (root, who, gameId) => Number(readJson(roomFile(root, who))?.games?.[gameId]?.at) || 0;

/**
 * 妹妹那边：这条棋盘上的事递到她哪个会话（她有好几个会话；姐姐只有一个，不用挑）。
 *   1. 她上一次在哪个会话动的这盘；
 *   2. 还没动过：姐姐在哪个群动的、她也在那个群，就是那里；
 *   3. 跟老爹下的：老爹私聊；跟姐姐（2026-12-16 起也算白珑）下的：小房子；
 *   4. 都不行给 ''（不递）。老爹私聊只在 1（在那儿下的 / 在那儿开的）和 3（跟老爹下的）收到。
 * allowed(key)：这个会话现在能不能叫（桥接的 isSessionAllowedInCurrentMode）。
 */
export function fishChessTarget(root, note, { ownerKey = '', houseKey = '', allowed = () => true } = {}) {
  const ok = (k) => Boolean(k) && allowed(k);
  const mine = chessRoomOf(root, 'fish', note.game)?.key;

  if (ok(mine)) return mine;

  // 2026-12-16 住户表：跟姐姐下、跟白珑下一个样（对方在哪个群动的、她也在就是那里；不然小房子）
  const sib = note.from !== 'fish' && isMovedIn(note.from);
  const theirs = sib ? chessRoomOf(root, note.from, note.game)?.key : '';

  if (String(theirs || '').startsWith('group:') && ok(theirs)) return theirs;
  if (note.from === 'owner' && ownerKey) return ownerKey;
  if (sib && ok(houseKey)) return houseKey;

  return '';
}

/** 攒着的几条现在递不递（notes 的 at 是真实时间，rnow 也是）。 */
export function chessNotesDue(notes, rnow, timing = CHESS_NOTE_TIMING) {
  if (!notes?.length) return false;

  const newest = Math.max(...notes.map((n) => Number(n.at) || 0));
  const oldest = Math.min(...notes.map((n) => Number(n.at) || 0));

  return rnow - newest >= timing.quietMs || rnow - oldest >= timing.maxHoldMs;
}

/** 对方刚在这同一个群里说过话 / 发过图：这几步她在群里本来就看得到，不单独叫醒。heardAt 是本机时间。 */
export function opponentJustInRoom(key, heardAt, now = Date.now(), timing = CHESS_NOTE_TIMING) {
  return String(key || '').startsWith('group:') && Number(heardAt) > 0 && now - Number(heardAt) <= timing.sameRoomMs;
}

/**
 * 这一批棋盘上的事怎么递，按会话分好：
 *   inject 那个会话正在说话 → 会话互通递进去；
 *   wait   还在攒（对方可能还在连着走），这回先不动、也不记成说过了；
 *   ride   对方刚在同一个群里说过话 → 不单独叫醒，挂在那个会话下一次叫醒上顺带；
 *   wake   叫醒那个会话一轮（唤醒理由 chess）；
 *   drop   哪儿都对不上（没在哪下过、也推不出来）→ 记成说过了，她 look 看得到；
 *   seen   这条之后她自己已经在这盘动过棋了（在群里看到就走了）→ 记成说过了，不再递。
 * targetOf(note) → 会话 key；running(key)、heardAt(key, from)、actedAt(game)（她最后一次动这盘的真实时间）由两边各自给。
 */
export function planChessNotes({ notes, targetOf, running = () => false, heardAt = () => 0, actedAt = () => 0, rnow, now = Date.now(), timing = CHESS_NOTE_TIMING }) {
  const byKey = new Map();
  const seen = (notes || []).filter((n) => Number(actedAt(n.game)) > Number(n.at));
  const out = seen.length > 0 ? [{ key: '', notes: seen, action: 'seen' }] : [];

  for (const n of notes || []) {
    if (seen.includes(n)) continue;

    const k = targetOf(n) || '';

    if (!byKey.has(k)) byKey.set(k, []);

    byKey.get(k).push(n);
  }

  return [...out, ...[...byKey].map(([key, ns]) => {
    if (!key) return { key, notes: ns, action: 'drop' };
    if (running(key)) return { key, notes: ns, action: 'inject' };
    if (!chessNotesDue(ns, rnow, timing)) return { key, notes: ns, action: 'wait' };
    if (opponentJustInRoom(key, heardAt(key, ns.at(-1).from), now, timing)) return { key, notes: ns, action: 'ride' };

    return { key, notes: ns, action: 'wake' };
  })];
}

/** 几条攒成一段（叫醒、顺带、递进去都用这一段）。 */
export const chessNoteText = (notes) => `【棋盘上 · 刚刚】\n${notes.map((n) => `· ${n.text}`).join('\n')}`;
