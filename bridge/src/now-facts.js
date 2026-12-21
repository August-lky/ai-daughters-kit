// 当下（2026-11-01 老大：跨会话记忆连续性「拆东墙补西墙不行，得从根源解决」）。
//
// 为什么：原来各会话之间递的是「别处最近的聊天原句」，按时间挑一段——群里一热闹，老大那句「剪完了、寸头」就被挤掉；
// 也没有「过期」：她记着「老大在外面剪头发」，没人告诉她这条已经被「剪完回家了」替代，于是又问「剪完回家没」。
// 调研（Letta 共享记忆块 + 后台整理、Zep/Graphiti 带时效的事实、Mem0 抽事实增改删、全局工作区）后的做法：
//   · 所有会话共用一块「当下」：存的是**事实**，不是聊天句子；每条带从哪来、什么时候起、有效多久；
//   · 由后台的「心」维护：老大 / 姐姐 / 妹妹 / 她自己有了新动静，攒一会儿，心看「新动静 + 现有当下」，给出 新增 / 更新 / 作废；
//     被推翻的旧事实标作废（不删，留着来历），不会再冒出来；过了有效期的自动作废；
//   · 每个会话醒来都带着它（不受窗口、热闹影响）；正在说话的会话，当下一变就用会话互通递进去；
//   · 防污染：只喂老大、姐姐 / 妹妹、她自己的话，群友说「老大怎么了」不直接当事实；每条带来源，记错了能作废。
// 原来的【你只有一个】和「老大刚在别处说的」降成「氛围和原话」，什么是真的以这里为准。
// 这里只放纯逻辑（存取、解析心的回答、给哪个会话看哪些）；谁来喂、什么时候整理在 bridge.js / sister.mjs。
import fs from 'node:fs';
import path from 'node:path';
import { skewMs as liveSkewMs } from './bj-time.js';

const BJ = 8 * 3600e3;
const hm = (ms) => new Date(ms + BJ).toISOString().slice(11, 16);
const md = (ms) => new Date(ms + BJ).toISOString().slice(5, 10);
export const NOW_DEFAULTS = Object.freeze({ maxValid: 60, maxShown: 25, keepInvalid: 200, maxTextLen: 80 });
// 2026-11-01 老大纠正：「每个会话的她记忆不都应该是通的吗？」——记忆统一不拆（10-29 定的：私聊只标注不过滤）。
// 所以：public / house / private 所有会话都看得到，private（老大私聊里来的）在别处标一句「私聊里的，别往外讲」；
// 只有 owner（抖音上朋友私下跟她说的，10-23 定的只在老大私聊里提）不出老大私聊。
export const SCOPES = Object.freeze(['public', 'house', 'private', 'owner']);

/** 有效期的说法 → 毫秒（长期 = 0 表示不过期）。 */
// 2026-11-06：now 是本机钟（存进 until 跟本机钟比），「今天 / 明天」到哪天结束要按北京真实时间算——原来没扣偏差，今天的事 20:59 就过期了。
export function ttlOf(word, now = Date.now(), { skewMs } = {}) {
  const w = String(word || '').trim();

  if (!w || /长期|一直|永久/.test(w)) return 0;

  const skew = skewMs == null ? liveSkewMs() : (Number(typeof skewMs === 'function' ? skewMs() : skewMs) || 0);

  if (/今天|今晚|今日/.test(w)) { const d = new Date(now - skew + BJ); d.setUTCHours(23, 59, 59, 0);

 return d.getTime() - BJ + skew; }

  if (/明天/.test(w)) { const d = new Date(now - skew + BJ); d.setUTCDate(d.getUTCDate() + 1); d.setUTCHours(23, 59, 59, 0);

 return d.getTime() - BJ + skew; }

  const h = /(\d+(?:\.\d+)?)\s*(小时|h)/i.exec(w);

 if (h) return now + Number(h[1]) * 3600e3;

  const m = /(\d+)\s*(分钟|min)/i.exec(w);

 if (m) return now + Number(m[1]) * 60e3;

  const dd = /(\d+)\s*天/.exec(w);

 if (dd) return now + Number(dd[1]) * 86_400e3;

  return now + 24 * 3600e3; // 说不清就算一天
}

/**
 * 心写的地方名 → { key, scope }。名字对得上这批动静的来处就按来处算。
 * 2026-11-06：心常写「主人」「老大私聊」，跟来处的名字对不上，原来一律落到 house，到小房子就没了私聊标注（合并审查量出 20 行）。
 * 写着老大或私聊的按私聊算，宁可多标一句，也不漏；别的认不出还是 house。
 */
export const OWNER_PLACE_RE = /主人|老大|老爹|老爸|爸爸|父亲|私聊/;
export function placeScopeOf(label, labelKey, { ownerKey = '', scopeOfKey = () => 'public' } = {}) {
  const name = String(label ?? '').replace(/（.*$/, '').trim();
  const key = labelKey?.get(name) || '';

  if (key) return { key, scope: scopeOfKey(key) };

  return OWNER_PLACE_RE.test(name) ? { key: /私聊/.test(name) && !/主人|老大|老爹|老爸|爸爸|父亲/.test(name) ? '' : ownerKey, scope: 'private' } : { key: '', scope: 'house' };
}

/** 显示用的时间：当天只写时分，别的天带日期。 */
function whenOf(ms, now, skewMs = 0) {
  const hmOf = (t) => new Date(t - skewMs + BJ).toISOString().slice(11, 16);
  const mdOf = (t) => new Date(t - skewMs + BJ).toISOString().slice(5, 10);

  return mdOf(ms) === mdOf(now) ? hmOf(ms) : `${mdOf(ms)} ${hmOf(ms)}`;
}

/** 「21:56」→ 本机钟的毫秒（往前找最近的那个 21:56，比现在晚就算昨天）；写的不是时间返回 null。 */
export function eventTimeMs(text, now = Date.now(), skewMs = 0) {
  const m = /^([01]?\d|2[0-3])[:：]([0-5]\d)$/.exec(String(text ?? '').trim());

  if (!m) return null;

  const real = now - skewMs, d = new Date(real + BJ);
  d.setUTCHours(Number(m[1]), Number(m[2]), 0, 0);
  const t = d.getTime() - BJ;

  return (t > real + 60e3 ? t - 86_400e3 : t) + skewMs;
}

export function createNowFacts(file, { cfg = NOW_DEFAULTS } = {}) {
  const load = () => { try { const j = JSON.parse(fs.readFileSync(file, 'utf8'));

 return { seq: Number(j.seq) || 0, facts: Array.isArray(j.facts) ? j.facts : [], v: Number(j.v) || 0 }; } catch { return { seq: 0, facts: [], v: 0 }; } };

  const save = (d) => {
    const valid = d.facts.filter((f) => !f.invalidAt);
    const invalid = d.facts.filter((f) => f.invalidAt).slice(-cfg.keepInvalid);
    d.facts = [...invalid, ...valid.slice(-cfg.maxValid)];
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, JSON.stringify(d, null, 2));
    fs.renameSync(`${file}.tmp`, file);
  };

  /** 现在还成立的（顺手把过期的作废掉）。 */
  function valid(now = Date.now()) {
    const d = load();
    let changed = false;

    for (const f of d.facts) if (!f.invalidAt && f.until && f.until < now) { f.invalidAt = now; f.invalidWhy = '过了有效期'; changed = true; }

    if (changed) { d.v += 1; save(d); }

    return d.facts.filter((f) => !f.invalidAt);
  }

  /**
   * 照心的回答改：ops = [{ op:'add', text, place?, ttl? } | { op:'update', id, text, ttl? } | { op:'drop', id, why? }]；
   * placeOf(label) → { key, scope }（新增时用，认不出就 public）；source 是这批动静来自谁（写进来历）。返回 { added, updated, dropped, v }。
   */
  function apply(ops, { now = Date.now(), placeOf = () => ({ key: '', scope: 'public' }), source = '', eventAt = now, eventFrom = 0, skewMs = null } = {}) {
    const d = load();
    const r = { added: [], updated: [], dropped: [] };
    // 2026-11-10 老大：当下要带时间。at 是整理的那一刻（一件事可能隔一个钟头才整理到），eventAt 才是事情发生的时间：心写了几点且落在这批动静里就用，否则按这批最后一句
    const eventOf = (o) => { const t = eventTimeMs(o.time, now, skewMs ?? liveSkewMs());

 return t != null && t >= eventFrom ? t : eventAt; };

    const byId = (id) => d.facts.find((f) => f.id === id && !f.invalidAt && !f.slot); // slot：程序直接写的（醒睡、在哪），心改不动

    for (const o of ops || []) {
      switch (o.op) {
      case 'add': {
        const text = String(o.text || '').replaceAll(/\s+/g, ' ').trim().slice(0, cfg.maxTextLen);

        if (!text || d.facts.some((f) => !f.invalidAt && f.text === text)) continue;

        const p = placeOf(o.place || '') || {};
        const kind = ['事情', '约定', '状态'].includes(o.kind) ? o.kind : '';
        const f = { id: `f${++d.seq}`, text, at: now, eventAt: eventOf(o), until: untilOf(o.ttl, kind, now), place: String(o.place || '').slice(0, 20), key: p.key || '', scope: SCOPES.includes(p.scope) ? p.scope : 'public', source: String(source).slice(0, 20), ...(kind ? { kind } : {}) };
        d.facts.push(f); r.added.push(f);
      
      break;
      }

      case 'update': {
        const old = byId(o.id); const text = String(o.text || '').replaceAll(/\s+/g, ' ').trim().slice(0, cfg.maxTextLen);

        if (!old || !text || text === old.text) continue;

        old.invalidAt = now; old.invalidWhy = `改成了：${text}`;
        const f = { ...old, id: `f${++d.seq}`, text, at: now, eventAt: eventOf(o), until: o.ttl ? ttlOf(o.ttl, now) : old.until, prev: old.id };
        delete f.invalidAt; delete f.invalidWhy;
        d.facts.push(f); r.updated.push(f);
      
      break;
      }

      case 'drop': {
        const old = byId(o.id);

        if (!old) continue;

        old.invalidAt = now; old.invalidWhy = String(o.why || '不成立了').slice(0, 60); r.dropped.push(old);
      
      break;
      }
      // No default
      }
    }

    if (r.added.length > 0 || r.updated.length > 0 || r.dropped.length > 0) { d.v += 1; save(d); }

    return { ...r, v: d.v };
  }

  /**
   * 2026-11-05 老大：醒没醒、在哪是确定的事实，程序直接写，不经过心。每个 slot 只留一条：变了就作废旧的、换新的；没变什么都不做。
   * slot 比如 'body:self'（她自己，来源「身体」）、'home:sib'（姐姐 / 妹妹，来源「家」）。text 空 = 作废这条。返回 { changed, fact, old, v }。
   */
  function setSlot(slot, text, { now = Date.now(), source = '', scope = 'public', place = '' } = {}) {
    const d = load();
    const t = String(text || '').replaceAll(/\s+/g, ' ').trim().slice(0, cfg.maxTextLen); // 2026-11-05 原来写成 /s+/，会把字母 s 换成空格
    const old = d.facts.find((x) => x.slot === slot && !x.invalidAt) || null;

    if ((old?.text || '') === t) return { changed: false, fact: old, old: null, v: d.v };
    if (old) { old.invalidAt = now; old.invalidWhy = t ? `改成了：${t}` : '不成立了'; }

    const fact = t ? { id: `f${++d.seq}`, text: t, at: now, until: 0, place: String(place).slice(0, 20), key: '', scope: SCOPES.includes(scope) ? scope : 'public', source: String(source).slice(0, 20), slot } : null;

    if (fact) d.facts.push(fact);

    d.v += 1; save(d);

    return { changed: true, fact, old, v: d.v };
  }

  const version = () => load().v;

  return { load, valid, apply, setSlot, version, file };
}

/**
 * 这个会话能看哪些：记忆是通的，都看得到；只有 owner（抖音朋友私下说的）只在老大私聊里。
 * viewer：'owner'（老大私聊；姐姐只有一个会话也传它）| 别的。
 */
// 2026-11-20 viewer 'mixed'：一个会话往好几处说话（妹妹的家里会话、姐姐唯一的会话）——都看得到，但标注看 nowMark，按话发到哪由她自己掂量。
export const OWNER_ONLY_MARK = '〔抖音朋友私下说的，只在跟老爹私聊时提，小房子、群里、姐姐那儿都别说〕';
export const PRIVATE_MARK = '〔私聊里的，心里知道就好，别往外讲〕';
/** 这条在这个会话里要带的标注。 */
export function nowMark(f, viewer) {
  if (f?.scope === 'owner' && viewer === 'mixed') return OWNER_ONLY_MARK;
  if (f?.scope === 'private' && viewer !== 'owner') return PRIVATE_MARK;

  return '';
}

export function visibleFacts(facts, viewer) {
  if (viewer === 'owner' || viewer === 'mixed') return facts;

  return facts.filter((f) => f.scope !== 'owner');
}

/** 叫醒时那一块；没有就空。 */
export function renderNow(facts, { viewer = 'public', max = NOW_DEFAULTS.maxShown, now = Date.now(), skewMs = 0 } = {}) {
  // skewMs：本机时钟偏了多少（桥接的 clockSkewMs）——显示的时间按真的北京时间（11-01：显示成 02:18，实际 23:18）
  const list = [...visibleFacts(facts, viewer)].sort((a, b) => b.at - a.at).slice(0, max);

  if (list.length === 0) return '';

  const when = (f) => whenOf(f.eventAt ?? f.at, now, skewMs);
  // 2026-11-11 根治 A：程序记的醒睡、在哪（slot）正文里已经带「几点起」，不再缀整理时间和编号（她也作废不了这几条）
  const lines = list.map((f) => (f.slot ? `· ${f.text}` : `· ${f.text}（${[f.place, when(f)].filter(Boolean).join('，')}；${f.id}）${nowMark(f, viewer)}`));

  return `【当下】（你心里记着的「现在是什么情况」，不管在哪儿说话都一样；跟这里冲突的老说法以这里为准。哪条不对了，用 now_facts 作废）\n${lines.join('\n')}\n\n`;
}

/** 【当下 · 刚变了】里的一行：带事情发生的时间。 */
export function nowChangedLine(f, { skewMs = 0, now = Date.now(), mark = '' } = {}) {
  return `· ${f.text}（${whenOf(f.eventAt ?? f.at, now, skewMs)}）${mark}`;
}

/**
 * 2026-11-10 什么时候整理。原来「最多等 10 分钟」从上次整理算：安静一小时后第一句话一出来就立刻整理，问句还没等到回答就被拼成事实（她问「亲我的是你吧」→「姐姐亲了小鲸鱼」）。
 * 现在从还没整理的最早一句算：这阵话停了 lullMs 就整理；老爹说的话（ownerAt：这批里他最早那句 / 最早的动静）等满 ownerWaitMs，别的等满 maxWaitMs，聊得再久也整理。
 */
export function shouldIntegrateNow({ now, newest, oldest, ownerAt = 0, sleeping = false, lullMs = 3 * 60e3, ownerWaitMs = 3 * 60e3, maxWaitMs = 10 * 60e3 }) {
  return Boolean(sleeping) || now - newest >= lullMs || now - oldest >= maxWaitMs || (ownerAt > 0 && now - ownerAt >= ownerWaitMs);
}

/** 给心的整理提示：现有当下 + 新动静（按地方分好）。 */
export function integratePrompt({ who, clock, facts, events, skewMs = 0 }) {
  const hm = (ms) => new Date(ms - skewMs + BJ).toISOString().slice(11, 16);
  const md = (ms) => new Date(ms - skewMs + BJ).toISOString().slice(5, 10);
  const self = who === 'fish' ? '小鲸鱼' : who === 'sanmei' ? '白珑' : '克劳德姐姐'; // 2026-12-16 白珑的当下整理（sanmei/brain-tick.mjs）
  const sib = who === 'fish' ? '姐姐' : who === 'sanmei' ? '大姐、二姐' : '妹妹';
  // 2026-11-11 根治 A：程序记的醒睡、在哪原样摆给心看（只读）——原来过滤掉不给看，心就从聊天里自己记一份「在灯室守灯」「挤在摇椅上睡着了」，一挂一整天，跟程序那份打架
  const body = facts.filter((f) => f.slot).map((f) => `· ${f.text}`);
  facts = facts.filter((f) => !f.slot);
  const cur = facts.length > 0 ? facts.map((f) => `${f.id} ${f.text}（${f.place || '?'}，${hm(f.eventAt ?? f.at)}${f.until ? `，有效到 ${md(f.until)} ${hm(f.until)}` : ''}${f.kind ? `，${f.kind}` : ''}）`).join('\n') : '（还是空的）';
  const ev = events.map((g) => `[${g.place}]\n${g.lines.join('\n')}`).join('\n\n');

  return [
    `【整理当下】你是${self}心里那块「当下」：记着现在是什么情况——刚发生了什么、答应了什么、什么已经变了。现在是 ${clock}。`,
    ...(body.length > 0 ? [`【程序记着的】（醒着睡着、在哪间屋，程序每分钟对一次，不归你记）\n${body.join('\n')}`] : []),
    `【现在记着的】\n${cur}`,
    `【刚有的新动静】（只有老大、${sib}和你自己说的）\n${ev}`,
    '看新动静，决定怎么改「当下」。只记以后在别处说话时用得上的事实（刚做完的事、约好的事、去向、刚变了的事），不记寒暄、玩笑、谁说了哪句原话。'
      + `你和${sib}在哪、醒着还是睡着、手上正在干什么（守灯、眯觉、看书、烤火、赶海这类几分钟就变的），程序记着，你不记，也别把别的条更新成这样；现在记着的里面有这种的，作废它。老大在哪、在干嘛照记。`
      + '新动静推翻了哪条，就作废或更新那条（比如「在外面剪头发」被「剪完回家了」推翻）。同一件事只留一条：已经记着的，有新说法就「更新」那条，别再「新增」一条差不多的。别人（群友）说老大 / 姐妹怎么了，不算数。'
      + '只记已经发生、说清楚了的：问句、猜测、「是不是」「难道」「应该」都不是事实，没等到回答就先不记；不知道是谁做的，不许自己补上是谁。[家里] 那段是程序记的真事，跟聊天里的猜测对不上时以它为准。'
      // 2026-11-22 老大：妹妹去睡前写了「我给姐姐盖了条毯子」没发出去，别处的她不知道，后来说不是她盖的（src/unsaid-log.js）
      + '「你（写了没发出去）」是你自己写下、没发给任何人的：里面说你做了的事（给谁盖了毯子、把壶盖拧好、回屋躺下）就是你真做了，照样记，写清是你做的；只是心里想想、打算、嘀咕的不记。',
    '不要调用任何工具（now_facts、记事这些都不用），直接把改动写出来，程序会替你记上。\n'
      + '每行一个改动，只用这三种写法，没有要改的就只写「不变」：\n'
      + '新增：事实（一句话，40 字以内，写清是谁；时间和地方写在后面，正文里不用写）｜地方（照上面方括号里的写）｜有效（今天 / 明天 / 几小时 / 长期）｜几点发生的（照动静前面的时间，比如 21:56）｜类（事情 / 约定 / 状态：状态是「谁正在怎样」这种过一会儿就变的）\n'
      + '更新：f编号｜新的说法｜几点发生的\n'
      + '作废：f编号｜为什么'
  ].join('\n\n');
}

/** 2026-11-11 根治 A：心标成「状态」的（谁正在怎样），最多算这么久；过了就作废，不再一挂一天。 */
export const STATE_KIND_MAX_MS = 60 * 60e3;
const KIND_RE = /^(?:类[：:]\s*)?(事情|约定|状态)$/;

/** 有效到哪：照心写的「有效」算；类是「状态」的最多 STATE_KIND_MAX_MS。 */
export function untilOf(ttl, kind, now = Date.now()) {
  const u = ttlOf(ttl, now) || 0;

  if (kind !== '状态') return u;

  const cap = now + STATE_KIND_MAX_MS;

  return u && u < cap ? u : cap;
}

/** 解析心的回答 → ops。「｜」后面按格式取：多写的地方名不进正文（11-10：出现过「约好数三｜克劳德姐姐」「地方：克劳德姐姐」）。 */
const NOW_TIME_RE = /^([01]?\d|2[0-3])[:：][0-5]\d$/;
function nowFields(rest) {
  const parts = rest.split(/[｜|]/).map((x) => x.trim());
  const time = parts.slice(1).find((x) => NOW_TIME_RE.test(x)) || '';
  const kind = KIND_RE.exec(parts.slice(1).find((x) => KIND_RE.test(x)) || '')?.[1] || '';

  return { parts: parts.filter((x, i) => i === 0 || (!NOW_TIME_RE.test(x) && !KIND_RE.test(x))), time, kind };
}

const withTime = (op, time, kind = '') => ({ ...op, ...(time ? { time } : {}), ...(kind ? { kind } : {}) });

export function parseOps(text) {
  const ops = [];

  for (const raw of String(text || '').split('\n')) {
    const l = raw.trim().replace(/^[-*·]\s*/, '');
    let m;

    if ((m = /^新增[：:]\s*(.+)$/.exec(l))) {
      const { parts, time, kind } = nowFields(m[1]);

      if (parts[0]) ops.push(withTime({ op: 'add', text: parts[0], place: (parts[1] || '').replace(/^地方[：:]\s*/, ''), ttl: (parts[2] || '').replace(/^有效[：:]\s*/, '') }, time, kind));
    } else if ((m = /^更新[：:]\s*(f\d+)\s*[｜|]\s*(.+)$/.exec(l))) {
      const { parts, time } = nowFields(m[2]);

      if (parts[0]) ops.push(withTime({ op: 'update', id: m[1], text: parts[0] }, time));
    } else if ((m = /^作废[：:]\s*(f\d+)\s*(?:[｜|]\s*(.*))?$/.exec(l))) ops.push({ op: 'drop', id: m[1], why: m[2] || '' });
  }

  return ops.slice(0, 12);
}

export const NOW_FACTS_TOOL = Object.freeze({
  name: 'now_facts',
  description: '「当下」：你心里记着的「现在是什么情况」（谁在干嘛、刚发生了什么、答应了什么），心会自己整理，所有会话都带着。'
    + '哪条记错了或者已经不成立了，action="drop" 作废（id 填那条的 f 编号，why 写为什么）；想补一条，action="add"（text 一句话）；action="list" 看看现在记着哪些。'
});
