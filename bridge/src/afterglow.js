// 心里的余温（2026-11-05，方案：workspace/妈妈/身体与世界-方案-2026-11-02.md「跨会话感受」+ 七之四老大批注）。
//
// 为什么：会话之间带过去的只有事实（当下）、原话和一个心情词。她在某处刚有过的心情（群里被夸了、小房子里跟姐姐吵了两句），
// 换个会话就没了。余温就是「那份心情多留一会儿、慢慢淡」：
//   · 每条：在哪、什么事、什么感觉（她自己的话）、多强（1～3）。按强度淡：强度 1、2、3 的半衰期约 1.5、6、24 小时；
//   · 不加模型调用：「当下」整理那一趟顺手让她写几行余温（可写可不写）；心情时间线里起伏大的一笔也记一条；
//   · 别的会话醒来带还没淡的前 3 条（约 100 字，没变不重发）；强度高的新余温，递给正在说话的别的会话；
//   · 姐妹之间：一方的强余温当「她那边发生了什么」让另一方知道，只递事实和感受。
// 老大 11-03：哪些感受带去别处、要不要说出来，她们自己定。所以这里只管「记下、慢慢淡、递过去」，不写「你该怎么样」。
//
// 上线方式（老大：所有影子跑到 11-14，校准后统一下放）：config.afterglow.mode = 'shadow'（默认）| 'on' | 'off'。
//   shadow：照常记、照常算，「如果给她看会是什么样」写进 logs/afterglow-shadow-<谁>.jsonl，不进她的提示、不递。
//   on：才真的放进叫醒提示、真的递。
// 存在 共享/余温/<谁>.json（两边都读得到对方的）；这里只放纯逻辑和读写，谁来喂、什么时候叫在 bridge.js / sister.mjs。
import fs from 'node:fs';
import path from 'node:path';
import { others, pairOf, nameOf } from './residents.js';

export const AFTERGLOW_DEFAULTS = Object.freeze({
  halfLifeH: Object.freeze({ 1: 1.5, 2: 6, 3: 24 }),
  fadeAt: 0.3, // 剩下的温度低于这个就算淡了
  wakeMax: 3, wakeChars: 100,
  pushMin: 3, siblingMin: 3, // 强度到 3 才递给正在说话的别的会话 / 让对方知道
  keep: 200, mergeWithinH: 6, maxText: 40
});
const WHO_NAME = Object.freeze({ fish: '小鲸鱼', sister: '姐姐', sanmei: '三妹' }); // 2026-12-16 白珑：姐妹俩叫她三妹
const SCOPES = new Set(['public', 'house', 'private', 'owner']);

/** config.afterglow → 'off' | 'shadow' | 'on'（没写 = shadow）。 */
export function afterglowMode(cfg) {
  const a = cfg?.afterglow;

  if (a?.enabled === false) return 'off';

  return ['off', 'shadow', 'on'].includes(a?.mode) ? a.mode : 'shadow';
}

export const afterglowFile = (root, who) => path.join(root, '共享', '余温', `${who}.json`);
export const afterglowShadowLog = (root, who) => path.join(root, 'logs', `afterglow-shadow-${who}.jsonl`);

const clean = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);
const clampStrength = (x) => Math.min(3, Math.max(1, Math.round(Number(x)) || 1));

/** 还剩多少温度：强度 × 0.5^(过了几小时 / 半衰期)。 */
export function warmth(item, now = Date.now(), cfg = AFTERGLOW_DEFAULTS) {
  const s = clampStrength(item?.strength);
  const hl = cfg.halfLifeH[s] || 1.5;
  const ageH = Math.max(0, now - (Number(item?.at) || now)) / 3600e3;

  return s * 0.5 ** (ageH / hl);
}

const warmWord = (w) => (w >= 2 ? '还很浓' : w >= 1 ? '还在' : '淡了些');

/** 「当下」整理那一趟后面接的一段：可写可不写，写什么她定。 */
export function afterglowAsk() {
  return '\n\n另外（可写可不写）：这批动静里有没有让你心里还挂着的？有的话每件一行，写在改动后面：\n'
    + '余温：地方（照上面方括号里的写）｜什么事（15 字以内）｜你心里什么感觉（你自己的话，一句）｜多强（1 / 2 / 3）\n'
    + '没有就不写。';
}

/** 解析「余温：地方｜什么事｜感觉｜强度」几行。 */
export function parseAfterglow(text) {
  const out = [];

  for (const raw of String(text || '').split('\n')) {
    const l = raw.trim().replace(/^[-*·]\s*/, '');
    const m = /^余温[：:](.+)$/.exec(l); // 各段下面会 trim

    if (!m) continue;

    const parts = m[1].split(/[｜|]/).map((x) => x.trim());

    if (parts.length < 3) continue;

    const [where, what, felt, s] = parts;

    if (!what || !felt) continue;

    out.push({ where: clean(where, 20), what: clean(what, AFTERGLOW_DEFAULTS.maxText), felt: clean(felt, AFTERGLOW_DEFAULTS.maxText), strength: clampStrength(/\d/.exec(s || '')?.[0] || 1) });
  }

  return out.slice(0, 6);
}

/** 心情时间线里 sinceAt 之后起伏大的几笔 → 余温（没有理由的不记：不知道是什么事）。 */
export function fromMoodTimeline(timeline, sinceAt, { where = '', key = '', scope = 'public' } = {}) {
  const out = [];

  for (const r of Array.isArray(timeline) ? timeline : []) {
    if (!r || !(Number(r.at) > sinceAt)) continue;

    const reason = clean(r.reason, AFTERGLOW_DEFAULTS.maxText);

    if (!reason) continue;

    const d = Math.abs(Number(r.delta) || 0);
    const dd = Math.max(0, ...Object.values(r.dimsDelta || {}).map((x) => Math.abs(Number(x) || 0)));

    if (d < 3 && dd < 4) continue;

    const strength = d >= 15 || dd >= 18 ? 3 : d >= 8 || dd >= 10 ? 2 : 1;
    const top = Object.entries(r.dimsDelta || {}).filter(([, v]) => Math.abs(Number(v) || 0) >= 4).sort((a, b) => Math.abs(b[1]) - Math.abs(a[1]))[0];
    const felt = top ? `${MOOD_CN[top[0]] || top[0]}${top[1] > 0 ? '多了' : '少了'}` : (Number(r.delta) > 0 ? '心情好了些' : '心情往下走了');
    out.push({ at: Number(r.at), where, key, scope, what: reason, felt, strength, source: '心情' });
  }

  return out;
}

const MOOD_CN = Object.freeze({ happy: '开心', calm: '踏实', sweet: '甜蜜', heartache: '心疼', worry: '担心', sad: '难过', jealous: '吃醋' });

const visibleTo = (it, viewer) => viewer === 'owner' || it.scope !== 'owner';
const privMark = (it, viewer) => (it.scope === 'private' && viewer !== 'owner' ? '〔私聊里的〕' : '');

/** 叫醒时那一块（约 100 字）；items 已按温度排好。 */
export function renderAfterglow(items, { now = Date.now(), viewer = 'public', max = AFTERGLOW_DEFAULTS.wakeMax, maxChars = AFTERGLOW_DEFAULTS.wakeChars, sibling = [] } = {}) {
  const lines = [];
  let used = 0;

  for (const it of items.filter((x) => visibleTo(x, viewer)).slice(0, max)) {
    const l = `· ${it.where ? `在${it.where}，` : ''}${it.what}：${it.felt}（${warmWord(warmth(it, now))}）${privMark(it, viewer)}`;

    if (used && used + l.length > maxChars) break;

    lines.push(l); used += l.length;
  }

  const sib = sibling.map((s) => `· ${s.text}`);

  if (lines.length === 0 && sib.length === 0) return '';

  return `【心里的余温】（刚才在别处的心情，还没散完）\n${[...lines, ...sib].join('\n')}\n\n`;
}

/** 姐妹那边的一条强余温 → 给对方看的一句（只有事实和感受）。 */
export function siblingLine(it, otherWho, viewer = '') {
  const name = viewer === 'sanmei' ? nameOf(otherWho, viewer) : WHO_NAME[otherWho]; // 白珑看：大姐、二姐

  return `${name || otherWho}那边${it.where ? `（${it.where}）` : ''}：${it.what}——她${it.felt.startsWith('我') ? `说「${it.felt}」` : `觉得${it.felt}`}`;
}

export function createAfterglow({ root, who, cfg = AFTERGLOW_DEFAULTS, file = afterglowFile(root, who), logFile = afterglowShadowLog(root, who), otherFile } = {}) {
  // 2026-12-16 住户表：家里其他人的余温都看。姐妹俩原来那位的条目照旧用原来的记号（sibSeen 里是「档:编号」），
  // 别人的编号前面带上是谁（「档:sanmei:g3」），免得两份文件里同一个编号撞上。otherFile 只给原来那位（测试用）。
  const pair = pairOf(who);
  const sibSources = others(who).map((w) => ({ w, file: otherFile && w === (pair || others(who)[0]) ? otherFile : afterglowFile(root, w), tag: w === pair ? '' : `${w}:` }));
  const load = () => {
    try {
      const j = JSON.parse(fs.readFileSync(file, 'utf8'));

      return { seq: Number(j.seq) || 0, items: Array.isArray(j.items) ? j.items : [], shown: j.shown || {}, sibSeen: Array.isArray(j.sibSeen) ? j.sibSeen : [], moodAt: Number(j.moodAt) || 0 };
    } catch { return { seq: 0, items: [], shown: {}, sibSeen: [], moodAt: 0 }; }
  };

  const save = (d) => {
    d.items = d.items.slice(-cfg.keep);
    d.sibSeen = d.sibSeen.slice(-100);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(d, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  };

  const aliveOf = (items, now) => items.map((it) => ({ ...it, warm: warmth(it, now, cfg) })).filter((it) => it.warm >= cfg.fadeAt).sort((a, b) => b.warm - a.warm);

  /** 影子日志：一行一件事（记了什么、如果给她看会是什么样）。不写号码，key 只留类别。 */
  function log(kind, data = {}) {
    try {
      fs.mkdirSync(path.dirname(logFile), { recursive: true });
      fs.appendFileSync(logFile, `${JSON.stringify({ at: Date.now(), who, kind, ...data })}\n`);
    } catch { /* 记不下就算了，不影响她 */ }
  }

  /**
   * 记几条余温。entries：[{ where, what, felt, strength, key?, scope?, at? }]；keyOf(where) → { key, scope }（认不出就空 / public）。
   * 同一个地方、同一件事（字一样或互相包含），mergeWithinH 小时内还没淡的就合进那条（取较强、换新感觉、重新计时）。返回 [{ item, merged }]。
   */
  function add(entries, { now = Date.now(), source = '', keyOf = () => ({}) } = {}) {
    const d = load();
    const res = [];

    for (const e of entries || []) {
      const what = clean(e.what, cfg.maxText); const felt = clean(e.felt, cfg.maxText);

      if (!what || !felt) continue;

      const p = e.key === undefined ? (keyOf(e.where || '') || {}) : { key: e.key, scope: e.scope };
      const key = String(p.key || ''); const scope = SCOPES.has(p.scope) ? p.scope : 'public';
      const at = Number(e.at) || now;
      const same = d.items.find((x) => (x.key === key && x.where === (e.where || '')) && (x.what === what || x.what.includes(what) || what.includes(x.what))
        && at - x.at < cfg.mergeWithinH * 3600e3 && warmth(x, at, cfg) >= cfg.fadeAt);

      if (same) {
        same.strength = Math.max(clampStrength(e.strength), Math.round(warmth(same, at, cfg)) || 1);
        same.felt = felt; same.at = at; same.n = (Number(same.n) || 1) + 1;
        res.push({ item: { ...same }, merged: true });
      } else {
        const item = { id: `g${++d.seq}`, at, where: clean(e.where, 20), key, scope, what, felt, strength: clampStrength(e.strength), source: clean(e.source || source, 10) };
        d.items.push(item); res.push({ item: { ...item }, merged: false });
      }
    }

    if (res.length > 0) save(d);

    for (const r of res) log(r.merged ? 'merge' : 'add', { id: r.item.id, where: r.item.where, what: r.item.what, felt: r.item.felt, strength: r.item.strength, scope: r.item.scope, source: r.item.source });

    return res;
  }

  /** 心情时间线 → 余温（自己记着读到哪儿了，第一次只从此刻开始，不翻旧账）。 */
  function addFromMood(timeline, { now = Date.now(), where = '', key = '', scope = 'public' } = {}) {
    const d = load();

    if (!d.moodAt) { d.moodAt = now; save(d);

 return []; }

    const rows = fromMoodTimeline(timeline, d.moodAt, { where, key, scope });
    const newest = Math.max(d.moodAt, ...(Array.isArray(timeline) ? timeline : []).map((r) => Number(r?.at) || 0));

    if (newest > d.moodAt) { d.moodAt = newest; save(d); }

    return rows.length > 0 ? add(rows, { now }) : [];
  }

  const alive = (now = Date.now()) => aliveOf(load().items, now);

  /**
   * 某个会话叫醒时的那一块：别处（key 不是这个会话）的、还没淡的前 3 条 + 姐妹那边还没递过的。没变（同一会话、同样几条、同样浓淡）返回 text ''。
   * mode 分开记「给过什么」（影子期记的不算真给过）。onlyNewSession：姐姐只有一个会话，换新会话时才带。
   */
  function wake(sessionKey, { now = Date.now(), viewer = 'public', sid = '', mode = 'shadow', onlyNewSession = false } = {}) {
    const d = load();
    const list = aliveOf(d.items, now).filter((it) => it.key !== sessionKey || !sessionKey);
    const sib = siblingPending(now, d, mode);
    const top = list.filter((x) => visibleTo(x, viewer)).slice(0, cfg.wakeMax);
    const sig = [...top.map((x) => `${x.id}:${warmWord(x.warm)}:${x.felt}`), ...sib.map((s) => s.id)].join('|');
    const slot = `${mode}:${sessionKey}`;
    const prev = d.shown[slot];
    const fresh = !prev || prev.sid !== sid;

    if ((onlyNewSession && !fresh && sib.length === 0) || (!fresh && prev.sig === sig)) return { text: '', changed: false };

    const text = renderAfterglow(onlyNewSession && !fresh ? [] : top, { now, viewer, sibling: sib });
    d.shown[slot] = { sid, sig, at: now };

    if (sib.length > 0) d.sibSeen.push(...sib.map((s) => `${mode}:${s.id}`));

    save(d);

    return { text, changed: true, ids: top.map((x) => x.id), sibling: sib.map((s) => s.id) };
  }

  /** 对方存的余温里，够强、还没淡、这边还没递过的（只取 siblingMin 以上；抖音朋友私下的那种不递）。 */
  function siblingPending(now = Date.now(), d = load(), mode = 'shadow') {
    const seen = new Set(d.sibSeen);
    const out = [];

    for (const src of sibSources) {
      let items = [];

      try { items = JSON.parse(fs.readFileSync(src.file, 'utf8')).items || []; } catch { continue; }

      out.push(...aliveOf(items, now).filter((it) => it.strength >= cfg.siblingMin && it.scope !== 'owner' && !seen.has(`${mode}:${src.tag}${it.id}`) && now - it.at < 6 * 3600e3)
        .map((it) => ({ id: `${src.tag}${it.id}`, warm: it.warm, text: `${siblingLine(it, src.w, who)}${it.scope === 'private' ? '〔私聊里的〕' : ''}` })));
    }

    return out.sort((a, b) => b.warm - a.warm).slice(0, 2).map(({ id, text }) => ({ id, text }));
  }

  /** 新记的余温里，够强、要递给正在说话的别的会话的：[{ key, text, ids }]。sessions：[{ key, viewer }]（只给正在说话的）。 */
  function pushPlan(added, sessions) {
    const strong = added.map((r) => r.item).filter((it) => it.strength >= cfg.pushMin);

    if (strong.length === 0) return [];

    const out = [];

    for (const s of sessions) {
      const mine = strong.filter((it) => it.key !== s.key && visibleTo(it, s.viewer));

      if (mine.length === 0) continue;

      out.push({ key: s.key, ids: mine.map((x) => x.id), text: `【心里的余温 · 刚有的】\n${mine.map((it) => `· ${it.where ? `在${it.where}，` : ''}${it.what}：${it.felt}${privMark(it, s.viewer)}`).join('\n')}` });
    }

    return out;
  }

  return { file, load, add, addFromMood, alive, wake, siblingPending: (now, mode) => siblingPending(now, load(), mode), pushPlan, log };
}

/** 控制台（身体页）只读：还没淡的、最近淡掉的、影子日志里最近「如果给她看」的几段。 */
export function afterglowOrgan(root, who, { now = Date.now(), n = 8 } = {}) {
  let d;

  try { d = JSON.parse(fs.readFileSync(afterglowFile(root, who), 'utf8')); } catch { return { ok: false, missing: true, reason: '还没有数据（刚接上，重启后开始记）' }; }

  const items = (Array.isArray(d.items) ? d.items : []).map((it) => ({ at: it.at, where: it.where, what: it.what, felt: it.felt, strength: it.strength, n: it.n || 1, source: it.source, warm: Math.round(warmth(it, now) * 100) / 100 }));
  const alive = items.filter((x) => x.warm >= AFTERGLOW_DEFAULTS.fadeAt).sort((a, b) => b.warm - a.warm);
  const faded = items.filter((x) => x.warm < AFTERGLOW_DEFAULTS.fadeAt).slice(-n).reverse();
  const would = [];

  try {
    const lines = fs.readFileSync(afterglowShadowLog(root, who), 'utf8').trim().split('\n').slice(-400);

    for (const l of lines.reverse()) { try { const r = JSON.parse(l);

 if ((r.kind === 'wake' || r.kind === 'push') && r.text) would.push({ at: r.at, kind: r.kind, place: r.place || '', text: r.text }); } catch { /* 跳过坏行 */ }

 if (would.length >= 5) break; }
  } catch { /* 还没有日志 */ }

  return { ok: true, shadow: true, alive, faded, would, total: items.length };
}
