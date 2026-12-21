// 合照让对方也知道（2026-11-05 老大：一个把姐妹俩的合照发给了谁，另一个完全不知道）。
// 拍照工具（take_photo）拍出两人同框、存进 共享/姐妹情深/ 那一下，给另一个人的「当下」（src/now-facts.js）记一条事实：
// 谁拍的、画的是什么、发到了哪（私聊老大 / 哪个群 / 小房子 / 没发）、图在哪、怎么看（eyes_look）。时间 renderNow 会标。
// 当下是她所有会话共用的，妹妹每个会话醒来都带得到。发去老大私聊的标成 private（别处会注一句「私聊里的」）。
// 钩子在两边的拍照工具里（src/mcp-snowluma-safe.js、sister/qq-mcp.mjs），这里只管拼这一句和写进去。
//
// 2026-12-16 三妹白珑（who='sanmei'）：画面里同框的其他人每人记一条（album.inFrame 写着有谁；旧的没写就是姐妹俩）。
//   · 大姐、二姐照旧记进各自的当下；称呼按看的人来（二姐看到的是「三妹拍了张……」，白珑看到的是「大姐拍了张……」）。
//   · 白珑的当下在她脑子目录（sanmei/home/脑子/最近/当下.json）也记一份，但她现在的提示词不读当下（sanmei.mjs 只读本子和留言），
//     所以同时往 sanmei/state/留言.jsonl 追加一行 {at, from:'家里', text}，她下一回合就看到。她没有 eyes_look，给她的那句不提怎么看。
//   · 白珑自己拍的（sanmei/home-acts.mjs 的 do photo）也走这里，大姐、二姐照样记进当下。
import fs from 'node:fs';
import path from 'node:path';
import { createNowFacts, NOW_DEFAULTS } from './now-facts.js';
import { brainOf } from './brains.js';
import { albumDir } from './photo-album.js';
import { brainDirOf, stateDirOf, nameOf, isResident } from './residents.js';

const NAME = { fish: '妹妹', sister: '姐姐' };
const OTHER = { fish: 'sister', sister: 'fish' };
const BRAIN_ID = { fish: 'whale', sister: 'sister' };
const ORDER = ['fish', 'sister', 'sanmei'];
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

/**
 * 2026-12-16 给某一个看的人算「发到哪」：私聊发给了她自己就是「发给了你」，发给了家里别人就说是谁（按她的叫法）。
 * ids 里家里人的 QQ：residentIds:{fish,sister,sanmei}；老写法 siblingId 是拍的人那个姐妹（OTHER[who]），sanmeiId 是白珑。
 */
function placeFor(viewer, who, key, ok, ids = {}) {
  const idOf = { ...ids.residentIds };

  if (ids.siblingId && OTHER[who] && !idOf[OTHER[who]]) idOf[OTHER[who]] = ids.siblingId;
  if (ids.sanmeiId && !idOf.sanmei) idOf.sanmei = ids.sanmeiId;

  const base = sentPlace(key, { ok, ...ids, siblingId: idOf[viewer] || '' });
  const [type, id] = String(key || '').split(':');

  if (ok && type === 'private' && id && base.text === '私聊发给了别人') {
    const x = ORDER.find((r) => r !== viewer && String(idOf[r] || '') === id);

    if (x) return { text: `私聊发给了${nameOf(x, viewer)}`, scope: 'house' };
  }

  return base;
}

/** 照片里是什么（按看的人说）：全家福 / 你俩的合照 / 你和谁的合照。 */
function photoWord({ who, viewer, albumName, inFrame }) {
  if (/全家福/.test(String(albumName))) return '全家福';

  const rest = inFrame.filter((x) => x !== viewer && x !== who);

  if (inFrame.includes(who) && rest.length === 0) return '你俩的合照';

  return rest.length > 0 ? `你和${rest.map((x) => nameOf(x, viewer)).join('、')}的合照` : '你俩的合照';
}

/**
 * 那一句（不带时间，renderNow 会标）。albumRel：相册里的文件名（不带目录）。
 * viewer：看这句的人（不给就是姐妹俩里的另一个，跟以前一样）；inFrame：画面里的姐妹（不给就是姐妹俩）。
 */
export function noticeText({ who, what = '', albumName, place, opts = {}, viewer, inFrame }) {
  const o = { ...PHOTO_NOTICE_DEFAULTS, ...opts };
  const v = viewer || OTHER[who];
  const cast = inFrame?.length ? inFrame : [who, OTHER[who]];
  const w = String(what || '').replaceAll(/\s+/g, ' ').trim();
  const pic = w ? `，画面是「${w.length > o.whatLen ? `${w.slice(0, o.whatLen)}…` : w}」` : '';
  const by = NAME[who] && v === OTHER[who] ? NAME[who] : nameOf(who, v);
  const head = `${by}拍了张${photoWord({ who, viewer: v, albumName, inFrame: cast })}${pic}；${place.text}。`;

  // 白珑没有 eyes_look，给她的那句只说存哪了，短一点
  if (v === 'sanmei') return `${head}存进家里的相册「姐妹情深」了。`;

  return `${head}图在 共享/姐妹情深/${albumName}（想看用 eyes_look，file 填「姐妹情深/${albumName}」）`;
}

/** 看的人的当下.json：姐妹俩照旧按 brains.json 找；白珑在她的脑子目录（住户表）。 */
function nowFileOf(root, viewer) {
  return viewer === 'sanmei' ? path.join(brainDirOf(root, 'sanmei'), '最近', '当下.json') : brainOf(BRAIN_ID[viewer]).nowFacts;
}

/** 白珑的留言箱（sanmei.mjs 每回合读没看过的）：追加一行 {at, from, text}。同一句已经在里面就不重复。 */
function leaveSanmeiNote(file, text, now) {
  try {
    let old = '';

    try { old = fs.readFileSync(file, 'utf8'); } catch { /* 还没有留言 */ }

    if (old.split(/\r?\n/).some((l) => { try { return JSON.parse(l).text === text; } catch { return false; } })) return false;

    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${old && !old.endsWith('\n') ? '\n' : ''}${JSON.stringify({ at: now, from: '家里', text })}\n`);

    return true;
  } catch { return false; }
}

/**
 * 2026-12-16：记进画面里每个其他人那儿。返回 [{ viewer, fact, note }]（fact 是写进当下的那条，note 是白珑的留言写没写上）。
 * nowFiles：{fish, sister, sanmei} 各人的 当下.json（测试注入）；nowFile：老写法，姐妹俩里另一个的；inboxFile：白珑的留言.jsonl（测试注入）。
 */
export function noticeInFrame({ root, who, album, what = '', key = '', ok = true, ids = {}, nowFile, nowFiles = {}, inboxFile, now = Date.now(), opts = {} }) {
  if (!album?.file || !isResident(who)) return [];

  const o = { ...PHOTO_NOTICE_DEFAULTS, ...opts };
  const inFrame = album.inFrame?.length ? album.inFrame : [who, OTHER[who]].filter(Boolean);
  const albumName = path.relative(albumDir(root), album.file).replaceAll('\\', '/');
  const out = [];

  for (const viewer of ORDER.filter((x) => x !== who && inFrame.includes(x))) {
    try {
      const place = placeFor(viewer, who, key, ok, ids);
      const text = noticeText({ who, what, albumName, place, opts: o, viewer, inFrame });
      const file = nowFiles[viewer] || (viewer === OTHER[who] && nowFile) || nowFileOf(root, viewer);
      const facts = createNowFacts(file, { cfg: { ...NOW_DEFAULTS, maxTextLen: o.maxTextLen } });
      const r = facts.apply([{ op: 'add', text, place: '相册', ttl: o.ttl }], { now, source: nameOf(who, viewer), placeOf: () => ({ key: '', scope: place.scope }) });
      let note = false;

      if (viewer === 'sanmei') {
        const noteText = place.scope === 'private' ? `${text}（私聊那边的事）` : text;

        note = leaveSanmeiNote(inboxFile || path.join(stateDirOf(root, 'sanmei'), '留言.jsonl'), noteText, now);
      }

      out.push({ viewer, fact: r.added[0] || null, note });
    } catch { /* 记不上一个人，不耽误下一个 */ }
  }

  return out;
}

/**
 * 记进另一个人的当下。album：takePhoto 返回的 album（{ file, rel, inFrame }），没有（不是两人同框）就什么都不做。
 * nowFile：另一个人的 当下.json（测试注入；不给就按脑子位置找）。返回写进去的那条事实，或 null。
 * 2026-12-16：画面里同框的其他人都记（noticeInFrame），这里返回排第一个的那条（姐妹俩的照片就是另一个人那条，跟以前一样）。
 */
export function noticeTogetherPhoto(args) {
  return noticeInFrame(args)[0]?.fact || null;
}
