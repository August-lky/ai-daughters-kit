// 合照让对方也知道（2026-11-05 老大：一个把姐妹俩的合照发给了谁，另一个完全不知道）。
// 拍照工具（take_photo）拍出两人同框、存进 共享/姐妹情深/ 那一下，给另一个人的「当下」（src/now-facts.js）记一条事实：
// 谁拍的、画的是什么、发到了哪（私聊老大 / 哪个群 / 小房子 / 没发）、图在哪、怎么看（eyes_look）。时间 renderNow 会标。
// 当下是她所有会话共用的，妹妹每个会话醒来都带得到。发去老大私聊的标成 private（别处会注一句「私聊里的」）。
// 钩子在两边的拍照工具里（src/mcp-snowluma-safe.js、sister/qq-mcp.mjs），这里只管拼这一句和写进去。
import path from 'node:path';
import { createNowFacts, NOW_DEFAULTS } from './now-facts.js';
import { brainOf } from './brains.js';
import { albumDir } from './photo-album.js';

const NAME = { fish: '妹妹', sister: '姐姐' };
const OTHER = { fish: 'sister', sister: 'fish' };
const BRAIN_ID = { fish: 'whale', sister: 'sister' };
export const PHOTO_NOTICE_DEFAULTS = Object.freeze({ whatLen: 30, maxTextLen: 200, ttl: '1天' });

/**
 * 发到哪 → { text, scope }。key：发去的会话（group:群号 / private:QQ号），没发是 ''；ok=false 是想发没发成。
 * ids：{ ownerId, siblingId, houseIds:Set|Array, groupNames:{群号:名字} }。
 */
export function sentPlace(key, { ok = true, ownerId = '', siblingId = '', houseIds = [], groupNames = {} } = {}) {
  const k = String(key || '');

  if (!k) return { text: '没发出去，只存着', scope: 'house' };
  if (!ok) return { text: '想发出去但没发成，只存着', scope: 'house' };

  const [type, id] = k.split(':');

  if (type === 'private') {
    if (id && id === String(ownerId)) return { text: '私聊发给了老大', scope: 'private' };
    if (id && id === String(siblingId)) return { text: '私聊发给了你', scope: 'house' };

    return { text: '私聊发给了别人', scope: 'private' };
  }

  if (new Set([...houseIds].map(String)).has(id)) return { text: '发在小房子里', scope: 'house' };

  const name = String(groupNames?.[id] || '').trim();

  return { text: name ? `发在${name.replace(/群$/, '')}群里` : '发在一个群里', scope: 'public' };
}

/** 那一句（不带时间，renderNow 会标）。albumRel：相册里的文件名（不带目录）。 */
export function noticeText({ who, what = '', albumName, place, opts = {} }) {
  const o = { ...PHOTO_NOTICE_DEFAULTS, ...opts };
  const w = String(what || '').replaceAll(/\s+/g, ' ').trim();
  const pic = w ? `，画面是「${w.length > o.whatLen ? `${w.slice(0, o.whatLen)}…` : w}」` : '';

  return `${NAME[who]}拍了张${/全家福/.test(String(albumName)) ? '全家福' : '你俩的合照'}${pic}；${place.text}。图在 共享/姐妹情深/${albumName}（想看用 eyes_look，file 填「姐妹情深/${albumName}」）`;
}

/**
 * 记进另一个人的当下。album：takePhoto 返回的 album（{ file, rel }），没有（不是两人同框）就什么都不做。
 * nowFile：另一个人的 当下.json（测试注入；不给就按脑子位置找）。返回写进去的那条事实，或 null。
 */
export function noticeTogetherPhoto({ root, who, album, what = '', key = '', ok = true, ids = {}, nowFile, now = Date.now(), opts = {} }) {
  if (!album?.file || !OTHER[who]) return null;

  const o = { ...PHOTO_NOTICE_DEFAULTS, ...opts };
  const albumName = path.relative(albumDir(root), album.file).replaceAll('\\', '/');
  const place = sentPlace(key, { ok, ...ids });
  const text = noticeText({ who, what, albumName, place, opts: o });
  const facts = createNowFacts(nowFile || brainOf(BRAIN_ID[OTHER[who]]).nowFacts, { cfg: { ...NOW_DEFAULTS, maxTextLen: o.maxTextLen } });
  const r = facts.apply([{ op: 'add', text, place: '相册', ttl: o.ttl }], { now, source: NAME[who], placeOf: () => ({ key: '', scope: place.scope }) });

  return r.added[0] || null;
}
