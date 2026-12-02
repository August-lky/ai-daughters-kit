// 唤醒里的【本次消息快照】换成一句一行（2026-11-11，老大 11-03 定的 6.1 写法 B）。
//
// 原来是 JSON：每条消息带七八个字段名、十位 QQ 号、十三位毫秒时间戳，群里两三个字的话壳比正文长好几倍（大群里快照占唤醒的约 42%）。
// 现在：
//   谁=QQ：Valhalla=10096，群友676=10044
//   新消息 30/30 条，读到 #37551：
//   #37522 11:03 Valhalla：还有方言 〔mid <用户ID>〕
// 一个不丢：消息号（引用回复用）、读到哪（接着读、标已读用）、没读完、「引用的是别人的话」、老大标记、你自己说的、图 / 表情 / 合并转发 / 戳一戳、
// 长消息的结尾。认不出的字段原样放进〔〕的「其他」里。
// 读回来（parseSnapshotLines）给 chatlog-backfill.js、episode-extract.js 用：旧会话存档里的 JSON 快照它们照旧认，新的一句一行也认。
// 开关 config.json wakeSnapshotLines：{ enabled, keys: ['family' | 'private:…' | 'group:…' | '*'] }，不写 = 关（照旧 JSON）。
import { bjFormat } from './bj-time.js';

const HEAD = '（一句一行：#本地序号 北京时间 谁：说的话 〔mid QQ消息号；…〕。引用回复用 mid 后面的号；接着读、标已读用 # 后面的序号）';
const RECENT_HEAD = '刚才的几条（读过了，接上前文）：';
const FAMILY_HEAD = '家里别处的新消息（同一个你、同一个会话，送到就算看过了；要回哪儿，发消息时 key 写那处的 key）：';
const KNOWN = new Set(['seq', 'messageId', 'sender', 'userId', 'text', 'plain', 'tail', 'time', 'isOwner', 'ownerLabel', 'isSelf', 'quoteTargetIsSelf',
  'replyingTo', 'toWhom', 'media', 'hasMedia', 'forwardIds', 'nestedForwardIds', 'hasForward', 'sticker', 'poke', 'kind']);

const oneLine = (s) => String(s ?? '').replaceAll('\r', '').replaceAll('\n', ' ↵ ');
const whoOf = (s) => oneLine(s || "某人").replaceAll("：", ":"); // 名字里的全角冒号换半角，读回来按第一个「：」切
const isEmpty = (v) => v == null || v === '' || v === false || (Array.isArray(v) && v.length === 0) || (typeof v === 'object' && !Array.isArray(v) && Object.keys(v).length === 0);

/** 开关：family 指家里那个会话（老爹私聊，小房子和姐姐私聊都并进来了）。 */
export function snapshotLinesOn(cfg, key, { familyHomeKey = '' } = {}) {
  const c = cfg?.wakeSnapshotLines;

  if (!c || c.enabled !== true) return false;

  const keys = Array.isArray(c.keys) ? c.keys.map(String) : [];

  return keys.includes('*') || keys.includes(String(key)) || (keys.includes('family') && Boolean(familyHomeKey) && String(key) === String(familyHomeKey));
}

function mediaBits(msg) {
  const media = Array.isArray(msg.media) ? msg.media : [];

  if (media.length === 0) return [];

  const local = Number.isSafeInteger(msg.seq) && msg.seq > 0 && media.every((m) => !m?.url);

  if (!local) return [`媒体 ${JSON.stringify(media)}`];

  const text = String(msg.text ?? '');
  const notes = [...new Set(media.map((m) => m?.summary).filter((s) => s && !text.includes(s)))];

  return [`图 ${media.length}${notes.length > 0 ? `（${notes.join('、')}）` : ''}`];
}

/** 一条消息 → 一行。ids：sender → userId（名字对不上一个号的，号写进〔〕）。 */
/** 谁、引用：老大标记、你自己、引用。 */
function whoBits(m) {
  const bits = [];

  if (m.isOwner) bits.push(m.ownerLabel ? `老大（${oneLine(m.ownerLabel)}）` : '老大');
  if (m.isSelf) bits.push('你自己说的');
  if (m.quoteTargetIsSelf) bits.push('引用的是你的话');
  if (m.replyingTo) bits.push(`引用：${oneLine(m.replyingTo)}`);
  if (m.toWhom) bits.push(`对象：${oneLine(m.toWhom)}`); // 2026-11-11 每句标方向（src/addressee.js）

  return bits;
}

/** 附带的东西：转发、表情、戳一戳、类型、跟正文不一样的原文 / 结尾。 */
function extraBits(m, text) {
  const pokeText = typeof m.poke === 'object' ? JSON.stringify(m.poke) : String(m.poke);
  const list = (arr) => (Array.isArray(arr) ? arr.join(',') : '');
  const differs = (s) => Boolean(s) && s !== text && !text.includes(s);

  return [
    list(m.forwardIds) && `合并转发 ${list(m.forwardIds)}`,
    list(m.nestedForwardIds) && `里层转发 ${list(m.nestedForwardIds)}`,
    m.sticker?.id && `表情 id ${m.sticker.id}`,
    !isEmpty(m.poke) && `戳一戳 ${pokeText}`,
    m.kind && `类型 ${m.kind}`,
    differs(m.plain) && `原文：${oneLine(m.plain)}`,
    differs(m.tail) && `结尾：${oneLine(m.tail)}`
  ].filter(Boolean);
}

export function messageLine(msg, { hm = (ms) => bjFormat(ms, 'HH:mm'), ids = new Map() } = {}) {
  const m = msg || {};
  const text = String(m.text ?? m.plain ?? m.tail ?? '');
  const uid = m.userId == null ? '' : String(m.userId);
  const other = Object.fromEntries(Object.entries(m).filter(([k, v]) => !KNOWN.has(k) && !isEmpty(v)));
  const bits = [`mid ${m.messageId ?? '-'}`, ...whoBits(m), ...mediaBits(m), ...extraBits(m, text)];

  if (uid && ids.get(whoOf(m.sender)) !== uid) bits.push(`QQ ${uid}`);
  if (Object.keys(other).length > 0) bits.push(`其他 ${JSON.stringify(other)}`);

  const time = Number(m.time) > 0 ? hm(Number(m.time)) : '--:--';
  const meta = bits.map((b) => b.replaceAll('〕', ']')).join('；');

  const who = whoOf(m.sender);

  return `#${m.seq ?? '-'} ${time} ${who}：${oneLine(text)} 〔${meta}〕`;
}

/** 同一个名字只对一个号的，号放开头一次说；一个名字对好几个号的，号跟着那一行走。 */
function idMap(msgs) {
  const seen = new Map();

  for (const m of msgs) {
    const name = m?.sender ? whoOf(m.sender) : '', uid = m?.userId != null && m.userId !== '' ? String(m.userId) : '';

    if (!name || !uid) continue;
    if (!seen.has(name)) seen.set(name, new Set());

    seen.get(name).add(uid);
  }

  return new Map([...seen].filter(([, s]) => s.size === 1).map(([name, s]) => [name, [...s][0]]));
}

/** 整包 → 文字（bridge.js 的 buildWakeSnapshotV2 那个 packet）。 */
export function renderSnapshotLines(packet, opts = {}) {
  const p = packet || {};
  const msgs = Array.isArray(p.messages) ? p.messages : [];
  const recent = Array.isArray(p.recent) ? p.recent : [];
  const family = Array.isArray(p.family) ? p.family : [];
  const all = [...msgs, ...recent, ...family.flatMap((f) => f.messages || [])];
  const ids = idMap(all);
  const lineOf = (m) => messageLine(m, { ...opts, ids });
  const out = [HEAD];

  if (ids.size > 0) out.push(`谁=QQ：${[...ids].map(([n, u]) => `${n}=${u}`).join('，')}`);

  out.push(`新消息 ${p.includedUnreadCount ?? msgs.length}/${p.unreadCount ?? msgs.length} 条，读到 #${p.readThroughSeq ?? 0}${p.partial ? '，还没读完' : ''}：`);

  if (msgs.length === 0) out.push('（这回没有新的）');

  out.push(...msgs.map(lineOf));

  if (recent.length > 0) out.push(RECENT_HEAD, ...recent.map(lineOf));
  if (p.folded && typeof p.folded === 'object') out.push(`折起来的 #${p.folded.fromSeq}～#${p.folded.toSeq}：${oneLine(p.folded.note || `${p.folded.count} 条`)}`);

  if (family.length > 0) {
    out.push(FAMILY_HEAD);

    for (const f of family) out.push(`【${oneLine(f.place || f.key)}】key=${f.key}，读到 #${f.readThroughSeq ?? 0}`, ...(f.messages || []).map(lineOf));
  }

  return out.join('\n');
}

const HEAD_RE = /^#(-?\d+|-) (\d{1,2}:\d{2}|--:--) /;

/** 「#序号 几点 谁：话 〔…〕」按位置切开（不用回溯的正则）：谁 = 到第一个「：」，〔…〕= 最后一个「 〔」到行尾的「〕」。 */
function splitLine(line) {
  const s = String(line ?? '');
  const head = HEAD_RE.exec(s);

  if (!head || !s.endsWith('〕')) return null;

  const rest = s.slice(head[0].length);
  const colon = rest.indexOf('：');
  const metaAt = rest.lastIndexOf(' 〔');

  if (colon === -1 || metaAt < colon) return null;

  return [s, head[1], head[2], rest.slice(0, colon), rest.slice(colon + 1, metaAt), rest.slice(metaAt + 2, -1)];
}

/** 一行 → 消息（读回来时用；time 只有几点，不还原毫秒，调用方拿那条唤醒的时间兜底）。 */
export function parseMessageLine(line, ids = new Map()) {
  const m = splitLine(line);

  if (!m) return null;

  const bits = m[5].split('；');
  const get = (prefix) => { const b = bits.find((x) => x.startsWith(prefix));

 return b == null ? null : b.slice(prefix.length); };

  const mid = get('mid ');
  const sender = m[3];
  const qq = get('QQ ');
  const out = { seq: m[1] === '-' ? undefined : Number(m[1]), hm: m[2] === '--:--' ? '' : m[2], sender, text: m[4].replaceAll(' ↵ ', '\n') };

  if (mid && mid !== '-') out.messageId = mid;

  const uid = qq || ids.get(sender);

  if (uid) out.userId = uid;
  if (bits.some((b) => b === '老大' || b.startsWith('老大（'))) out.isOwner = true;
  if (bits.includes('你自己说的')) out.isSelf = true;
  if (bits.includes('引用的是你的话')) out.quoteTargetIsSelf = true;

  const rt = get('引用：');

  if (rt) out.replyingTo = rt;

  const tw = get('对象：');

  if (tw) out.toWhom = tw;

  return out;
}

/** 文字 → { messages, recent, family }（family 里每处 { place, key, messages }）。不是一句一行的快照返回 null。 */
export function parseSnapshotLines(text) {
  const lines = String(text ?? '').split('\n');

  if (!lines.some((l) => l.startsWith('（一句一行'))) return null;

  const ids = new Map();
  const out = { messages: [], recent: [], family: [] };
  let into = out.messages;

  for (const l of lines) {
    if (l.startsWith('谁=QQ：')) {
      for (const pair of l.slice(5).split('，')) { const i = pair.lastIndexOf('=');

 if (i > 0) ids.set(pair.slice(0, i), pair.slice(i + 1)); }
    } else if (l === RECENT_HEAD) into = out.recent;
    else if (l === FAMILY_HEAD) into = null;
    else if (l.startsWith('【') && into !== out.messages && into !== out.recent) {
      const k = /^【(.*)】key=(\S+?)，/.exec(l);
      const place = { place: k ? k[1] : '', key: k ? k[2] : '', messages: [] };
      out.family.push(place);
      into = place.messages;
    } else if (l.startsWith('#') && into) {
      const msg = parseMessageLine(l, ids);

      if (msg) into.push(msg);
    }
  }

  return out;
}

/** 唤醒正文里截出快照那一段（JSON 或一句一行都认）→ { messages, recent }，没有返回 null。两个读快照的程序共用。 */
export function snapshotFromPrompt(text) {
  const s = String(text ?? '');
  const json = /【本次消息快照】\n(\{.*\})/.exec(s);

  if (json) {
    try { return JSON.parse(json[1]); } catch { /* 坏了再试下面的 */ }
  }

  const at = s.indexOf('【本次消息快照】\n（一句一行');

  if (at === -1) return null;

  const body = s.slice(at + '【本次消息快照】\n'.length);
  const end = body.indexOf('\n以上消息已提供');

  return parseSnapshotLines(end === -1 ? body : body.slice(0, end));
}
