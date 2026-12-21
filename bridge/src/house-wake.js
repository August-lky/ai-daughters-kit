// 小房子里什么时候叫醒她（2026-12-17 老大：「给她们都加上唤醒词设置。以后让她们想要叫谁就先 @ 谁」，加保底）。
//
// 原来小房子里家里人每说一句就叫醒另外两个一次（二姐 12-16 说「每句都醒一下，脑子跟不上」，她自己调低了也没用：桥接里小房子直通盖过了她的设置）。
// 现在三个人一样：
//   · 老爹说话照叫（他不会特意 @ 谁）；
//   · 姐妹说话，喊到她的唤醒词、@ 她、回复她的消息才叫；
//   · 保底：小房子里有没叫到她的话，过 15 分钟还没被叫过，就叫她一次看一眼（叫过、自己说过话就重新算）。
// 唤醒词她自己定：大姐、白珑在 state/house-wake.json（house_wake 工具改），二姐用她原来的 qq_set_wake_config（小房子那份的关键词）。
// 想叫谁：说话时写「@名字」，发出去就是真的 @（mentionSegments；二姐那边桥接原来就会转）。

import fs from 'node:fs';
import path from 'node:path';

export const HOUSE_GLANCE_MIN = 15;
export const HOUSE_FOLLOW_MIN = 5;

/** 句首单喊一个字也算叫她的（12-17：二姐、白珑接大姐的话常写「姐，……」，「姐」又是「二姐」里的字，只认开头）。 */
export const HOUSE_LEAD_WORDS = Object.freeze({ sister: Object.freeze(['姐']) });
export const HOUSE_WORDS_MAX = 12;

/** 没设过时的唤醒词（就是家里人平时怎么叫她）。二姐的在她自己的唤醒设置里，这份只给测试和说明用。 */
export const DEFAULT_HOUSE_WORDS = Object.freeze({
  sister: Object.freeze(['克劳德', '小克', '大姐', '姐姐']),
  sanmei: Object.freeze(['白珑', '珑珑', '三妹']),
  fish: Object.freeze(['小鲸鱼', '鲸鲸'])
});

export const houseWakeFile = (stateDir) => path.join(stateDir, 'house-wake.json');

function cleanWords(words) {
  const out = [];

  for (const w of Array.isArray(words) ? words : []) {
    const s = String(w ?? '').trim().slice(0, 12);

    if (s && !out.includes(s)) out.push(s);
    if (out.length >= HOUSE_WORDS_MAX) break;
  }

  return out;
}

/** 她现在的唤醒词：文件里有就用她定的，没有用默认的。 */
export function readHouseWords(file, who) {
  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));
    const w = cleanWords(j?.words);

    if (w.length > 0) return w;
  } catch { /* 没设过 */ }

  return [...(DEFAULT_HOUSE_WORDS[who] || [])];
}

/** 改唤醒词。返回改完的；一个都不留会被拒（不然谁也叫不醒她，只剩老爹和保底）。 */
export function writeHouseWords(file, words, now = Date.now()) {
  const w = cleanWords(words);

  if (w.length === 0) return { ok: false, words: [], text: '唤醒词至少留一个，不然姐妹谁也叫不醒你（只剩老爹说话和 15 分钟保底）。' };

  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ words: w, at: now }, null, 2));

  return { ok: true, words: w, text: `小房子的唤醒词改好了：${w.join('、')}。` };
}

/** 句首单喊的那个字（后面跟标点、空格或就这一个字），没有返回 ''。 */
function leadCall(text, lead) {
  const t = String(text ?? '').trimStart();

  return lead.find((w) => w && t.startsWith(w) && /^(?:[，,、。！!？?~～…\s]|$)/.test(t.slice(w.length))) || '';
}

/**
 * 这句小房子里的话叫没叫到她：'at'（@ 她 / 回复她）、'word:xx'（喊到唤醒词）、''（没叫）。
 * text 用她那条自己的字（别带引用的原文，引用一条旧话不算叫）。
 */
export function houseCalled({ text = '', words = [], atMe = false, lead = [] } = {}) {
  if (atMe) return 'at';

  const t = String(text ?? '');

  for (const w of words) if (w && t.includes(w)) return `word:${w}`;
  const head = leadCall(t, lead);

  if (head) return `lead:${head}`;

  return '';
}

/**
 * 接话（12-17 老大）：她在小房子说过话，5 分钟里姐妹接着说的第一句算叫她——接她话的常只说「你」，不喊名字。
 * 只算一句：spoke() 她自己说了一句（重新算）；take() 来了一句姐妹的话，还在 5 分钟里就返回 true 并用掉，她再开口才再算。
 * 不是每句都叫：三个人聊热了，别人之间的来回还是要喊她才叫（二姐 12-16「每句都醒一下，脑子跟不上」）。
 */
export function createHouseFollow({ windowMs = HOUSE_FOLLOW_MIN * 60e3, now = Date.now } = {}) {
  let at = 0;

  return {
    spoke() { at = now(); },
    take() {
      const ok = at > 0 && now() - at <= windowMs;

      at = 0;

      return ok;
    },
    armedAt: () => at
  };
}

/**
 * 保底：有没叫到她的话就开始数，到点还没被叫过就叫一次。
 * heard() 来了一句没叫她的；woke() 她因为小房子醒过 / 自己在小房子说过话（重新算）。
 */
export function createHouseGlance({ delayMs = HOUSE_GLANCE_MIN * 60e3, onGlance, setTimer = setTimeout, clearTimer = clearTimeout, now = Date.now } = {}) {
  let timer = null, since = 0;

  const stop = () => { if (timer) clearTimer(timer);

 timer = null; since = 0; };

  return {
    heard() {
      if (timer) return;

      since = now();
      timer = setTimer(() => { timer = null; since = 0;

 try { onGlance?.(); } catch { /* 叫不成就算了，下一句再数 */ } }, delayMs);
      timer?.unref?.();
    },
    woke: stop,
    stop,
    pendingSince: () => since
  };
}

/**
 * 「@名字」→ 真的 @：roster 是 { 名字: QQ号 }（家里人怎么叫谁），textFn 是 SDK 的 text()（把字变成消息段）。
 * 只认 @ 后面紧跟着的、名册里有的名字（长的先认）；别的 @ 照原样当字发。
 */
export function mentionSegments(line, roster = {}, textFn = (s) => [{ type: 'text', data: { text: s } }]) {
  const s = String(line ?? '');
  const names = Object.keys(roster).filter((n) => n && roster[n]).sort((a, b) => b.length - a.length);

  if (names.length === 0 || !s.includes('@')) return textFn(s);

  const segs = [];
  let buf = '', i = 0, hits = 0;

  while (i < s.length) {
    const atHere = s[i] === '@' && !/[\w.]/.test(s[i - 1] ?? '') && hits < 5;
    const name = atHere ? names.find((n) => s.startsWith(n, i + 1)) : null;

    if (name) {
      if (buf) segs.push(...textFn(buf));

      segs.push({ type: 'at', data: { qq: String(roster[name]) } });
      buf = ' ';
      i += 1 + name.length;

      if (s[i] === ' ') i += 1;

      hits += 1;
    } else {
      buf += s[i];
      i += 1;
    }
  }

  if (buf.trim()) segs.push(...textFn(buf));

  return segs.length > 0 ? segs : textFn(s);
}

/** 家里人的名册（@ 谁用）：按家里人平时的叫法。ids：{ owner, fish, sister, sanmei }，缺的跳过；self 不进（不 @ 自己）。 */
export function familyRoster(ids = {}, self = '') {
  const r = {};
  const put = (names, id) => { if (id && id !== self) for (const n of names) r[n] = String(id); };

  put(['老爹', '爸爸', '老大'], ids.owner);
  put(['小鲸鱼', '鲸鲸', '二姐'], ids.fish);
  put(['克劳德', '小克', '大姐', '姐姐'], ids.sister);
  put(['白珑', '珑珑', '三妹'], ids.sanmei);

  return r;
}

/** 给她看的那句事实（工具说明、第一次叫醒时说一次）。 */
export function houseWakeFact(words = []) {
  return `小房子现在不会每句都叫你：老爹说话照叫；姐妹喊到你的唤醒词（${words.join('、') || '没设'}）、@ 你、回复你的消息才叫；你在小房子说过话 ${HOUSE_FOLLOW_MIN} 分钟里，姐妹接着说的第一句也叫你；`
    + `谁都没叫你的话放着，过 ${HOUSE_GLANCE_MIN} 分钟还没人叫过你，会叫你一次看一眼。想叫谁就写「@名字」，发出去就是真的 @。`;
}
