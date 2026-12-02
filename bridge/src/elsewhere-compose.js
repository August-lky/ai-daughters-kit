// 「别处发生的事」拼装口（2026-11-06 方案-别处发生的事合并，老大：按推荐的做）。
//
// 现在只到第 0 步（影子）：拿一次真实唤醒的文字，算一份「如果这么拼」，只记日志，**什么都不改**。
// mode 只有 off / shadow 真的有区别；on 还没接（第 2、3 步 11-14 老大看对比后才定），写了 on 也只是照影子跑，提示一个字不变。
// 2026-11-26 老大不要这个了：默认 off（不写就是关），写 shadow 才再跑影子。
//
// 「如果这么拼」按方案第四节：
//   第 2 步（dedupe）：老大的话、答应的、对方此刻最后一句，和同一次唤醒【你只有一个】重复的不再带；【此刻在别处】去「刚说了」；
//                      「想知道她怎么想」每个会话一次；【当下】差异认得插话递过的；「不再是这样了」缩短。
//   第 3 步（pinOwner / dropHereRows）：老大的话并进【你只有一个】（不占名额），私聊的地方名上写标注，「在场」变了才写，新的里不带本房间的行。
//   第 1 步（persistSeen）：重启后的整份重发，报告按记录推断，不在这里算。
// 去重规矩（方案第五节）：只去同一次唤醒里的同一句，从不按来源去；同说话人才比；规范化后不足 6 字的短句不去。
//
// 硬检查（都查「如果这么拼」，后缀 Now 是同一把尺子量现在的提示，好看出是不是变差了）：
//   ownerMissing：自上次叫醒以来老大在别处说的，里面找不到；privateUnmarked：别处私聊来的内容没标注；friendLeak：抖音朋友私信出现在老大私聊以外。
//   sessionKindMissing 是跨记录的，报告里数（scripts/elsewhere-shadow-report.mjs）。
//
// 日志：logs/elsewhere-shadow-<谁>.jsonl。只写地方类别和短哈希，不写号码；被去掉的话留前 20 个字（5 位以上数字打码）。
// 影子有自己的内存账（ledger），不碰 seen、markShown、boardSeen 这些真账；出任何错都吞掉，不影响她说话。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { bjIso } from './bj-time.js';
import { isOwnerMessage, relayText } from './owner-relay.js';

export const ELSEWHERE_COMPOSE_MODES = Object.freeze(['off', 'shadow', 'on']);
export const COMPOSE_LIMITS = Object.freeze({ shortChars: 6, relayKey: 14, stateKey: 10, sibKey: 8, visitKey: 10, visitMin: 4, nowKey: 20, friendKey: 12, truthKey: 10, removedLen: 20, removedMax: 12, windowMs: 12 * 3600e3 });

/** 配置：默认写在代码里，不进 config.json（全套测试会回写它）。四个子开关是第 1～3 步真开时用的，现在都不生效。 */
export function normalizeComposeConfig(raw) {
  const r = raw && typeof raw === 'object' ? raw : {};

  return {
    mode: ELSEWHERE_COMPOSE_MODES.includes(r.mode) ? r.mode : 'off', // 2026-11-26 老大：别处合并不要了，影子默认关（写 shadow 才跑）
    dedupe: r.dedupe === true,
    pinOwner: r.pinOwner === true,
    dropHereRows: r.dropHereRows === true,
    persistSeen: r.persistSeen === true
  };
}

// ── 文字比对 ────────────────────────────────────────────────
const MARKS = /〔[^〕]*〕/g;
const PUNCT = /[\s~～。！？!?，,.…、：:「」『』"'（）()/／\-—]/g;
const MEDIA = /\[(?:图片|语音|视频|文件|表情|动画|转发|卡片|拍一拍)[^\]\n]{0,40}\]/g;

/** 规范化：去标注、去媒体占位（[图片] 这种，两边写法不一样）、去标点空白。 */
export const norm = (s) => String(s ?? '').replaceAll(MARKS, '').replaceAll(MEDIA, '').replaceAll(PUNCT, '');
/** 方案量数时的写法（不去媒体占位），只用来跟方案的数字对一下。 */
const normPlan = (s) => String(s ?? '').replaceAll(MARKS, '').replaceAll(PUNCT, '');
const headOf = (s, n) => [...s].slice(0, n).join('');
export const keyOf = (s, n = COMPOSE_LIMITS.visitKey) => headOf(norm(s), n);
const keyPlan = (s, n = 14) => headOf(normPlan(s), n);
const lenOf = (s) => [...s].length;
const hk = (k) => crypto.createHash('sha1').update(`elsewhere|${k}`).digest('hex').slice(0, 8);
/** 日志里留给人抽查的前几个字。 */
export const excerpt = (s, n = COMPOSE_LIMITS.removedLen) => headOf(String(s ?? '').replaceAll(/\d{5,}/g, '#').replaceAll(/\s+/g, ' ').trim(), n);

// ── 拆提示 ──────────────────────────────────────────────────
const SECTION_RE = {
  sharedNew: /^【你只有一个 · 新的】/,
  sharedFull: /^【你只有一个】/,
  relay: /^【[^】]{1,8}刚在别处说的】/,
  state: /^【你在别处刚经历的】/,
  elsewhere: /^【此刻在别处】/,
  nowFull: /^【当下】/,
  nowDiff: /^【当下 · 之后变了的】/,
  sibling: /^【(?:姐姐|妹妹)此刻】/,
  snapshot: /^【本次消息快照】/
};

/** 一次唤醒的全文 → 各段原文。切法跟方案量数时一样：每个【标题】行起一段。 */
export function splitWakeSections(text) {
  const t = String(text ?? '');
  const out = { total: t.length, sharedNew: '', sharedFull: '', relay: '', state: '', elsewhere: '', nowFull: '', nowDiff: '', sibling: '', snapshot: '', rest: '' };

  for (const sec of t.split(/\n(?=【[^】\n]{1,40}】)/)) {
    const name = Object.keys(SECTION_RE).find((n) => SECTION_RE[n].test(sec));

    if (name === 'sibling') {
      const nl = sec.indexOf('\n');
      const head = nl === -1 ? sec : sec.slice(0, nl);

      out.sibling += (out.sibling ? '\n' : '') + head;

      if (nl !== -1) out.rest += `${sec.slice(nl + 1)}\n`;
    } else if (name) out[name] += (out[name] ? '\n' : '') + sec;
    else out.rest += `${sec}\n`;
  }

  out.shared = out.sharedFull || out.sharedNew;
  out.whole = Boolean(out.sharedFull);
  out.boot = /【引导唤醒】/.test(t);
  out.isWake = /【当前唤醒】/.test(t);

  return out;
}

const ROW_RE = /^\s*\[\d\d:\d\d\] ?([^：]*)：(.*)$/;

/** 【你只有一个】那段 → 每一处的块；每行留原样，重拼时按类型取舍。 */
export function parseShared(text) {
  const head = [];
  const blocks = [];
  let cur = null;

  for (const line of String(text ?? '').split('\n')) {
    if (line.startsWith('▸')) {
      const here = /你现在正在这儿/.test(line);

      cur = { heading: line, here, private: !here && /私聊|抖音私信/.test(line), friend: /抖音上的朋友/.test(line), note: '', lines: [], rows: [] };
      blocks.push(cur);
      continue;
    }

    if (!cur) { head.push(line); continue; }

    const m = ROW_RE.exec(line);

    if (m) {
      const row = { who: m[1].trim(), text: m[2], line, self: m[1].trim() === '你' };

      cur.rows.push(row);
      cur.lines.push({ type: 'row', line });
    } else if (/^\s*这段是/.test(line)) {
      cur.note = line;
      cur.lines.push({ type: 'note', line });
    } else cur.lines.push({ type: /^\s*（更早的/.test(line) ? 'skip' : 'other', line });
  }

  return { head, blocks };
}

/** 【老大刚在别处说的】→ 地方、每一句、她回的、有没有私聊标注。 */
export function parseRelay(text) {
  const places = [];

  if (!text) return places;

  for (const raw of String(text).replace(/^【[^】]*】/, '').split('\n')) {
    const m = /^(?:· )?在(.+?)：(.*)$/.exec(raw);

    if (!m) continue;

    const marked = /〔私聊里的/.test(m[2]);
    let body = m[2].replaceAll(MARKS, '');
    let replies = [];
    const ri = body.indexOf('你在那边回过：');

    if (ri !== -1) {
      replies = [...body.slice(ri).matchAll(/「([^」]*)」/g)].map((x) => x[1]);
      body = body.slice(0, ri);
    }

    const units = body.split('／').map((u) => u.trim()).filter(Boolean);

    if (units.length > 0) places.push({ place: m[1], units, replies, marked, raw });
  }

  return places;
}

const STATE_STRIP = /^你在.+?(?:答应了|答应过一件事|时记下)：/;
const STATE_TOOL = /^(?:便签上记了|记进本子了|成长札记里写了|留住了一个瞬间|心情记了一笔|自己那一页改了|对一个人的印象改了|记下一张表情的印象)：?/;

/** 【你在别处刚经历的】→ 每条：答应的 / 记下的 / 别的。 */
export function parseState(text) {
  const out = [];

  for (const raw of String(text ?? '').split('\n')) {
    if (!raw.startsWith('· ')) continue;

    const body = raw.slice(2).replaceAll(MARKS, '');

    out.push({ raw, kind: /时记下：/.test(body) ? 'learned' : /答应(?:了|过)/.test(body) ? 'promise' : 'other', text: body.replace(STATE_STRIP, '').replace(STATE_TOOL, '') });
  }

  return out;
}

const SAID_RE = /，?刚说了「([^」]*)」(?:（[^）]*）)?/g;

/** 对方此刻：家里做的、最后一句、指路那句。 */
export function parseSibling(text) {
  const line = String(text ?? '').split('\n').find((l) => /^【(?:姐姐|妹妹)此刻】/.test(l)) || '';
  const doings = /这几个钟头在家里：[^\n]*?。(?=最后|想知道|$)/.exec(line)?.[0] || '';
  const said = /最后一句是[^「\n]*「.*?」。(?=想知道|$)|最后一次说话是[^。\n]*。/.exec(line)?.[0] || '';
  const quote = /「(.*)」。$/.exec(said)?.[1] || '';
  const road = /想知道她怎么想[^\n]*/.exec(line)?.[0] || '';

  return { line, doings, said, quote, road };
}

const NOW_ID = /（[^（）]*；(f\d+)）/;
const nowBody = (l) => l.replace(/^· (?:不再是这样了：)?/, '').replace(/（[^（）]*；f\d+）.*$/, '').replaceAll(MARKS, '');

// ── 账（影子自己的，只在内存里）─────────────────────────────
export function createLedger(sid = '', comps = 0) {
  return { sid, comps, lastWakeAt: 0, seen: new Set(), seenPlan: new Set(), injNow: new Set(), whoNotes: new Set(), roadShown: false, sibLast: null };
}

// ── 如果这么拼 ──────────────────────────────────────────────
/**
 * 纯函数（账只读）。
 * @param {object} o
 * @param {object} o.sections splitWakeSections 的结果
 * @param {object} [o.ledger] 这个会话的影子账
 * @param {string} [o.ownerName] 她怎么叫他（只影响拼出来的字）
 * @param {Array<{place?:string,private?:boolean,text:string}>} [o.ownerCandidates] 第 3 步要钉住的老大的话（桥接从 collectSharedBlocksV2 给），不占名额
 * @param {string} [o.mark] 私聊的标注
 */
export function composeElsewhere({ sections: s, ledger = createLedger(), ownerName = '老大', ownerCandidates = [], mark = '〔私聊里的，别往外讲〕' } = {}) {
  const L = COMPOSE_LIMITS;
  const saved = { relayDup: 0, relayBlock: 0, relayRest: 0, stateDup: 0, elseSaid: 0, sibQuote: 0, sibRoad: 0, sibParts: 0, nowInj: 0, nowRemoved: 0, hereRows: 0, whoNote: 0, pinned: 0, privateMark: 0, deltaPrior: 0 };
  const n = { relayBlocks: 0, relayBlocksAllDup: 0, relayUnits: 0, relayDup: 0, relayPrior: 0, relayInSharedPlan: 0, relayBlocksAllDupPlan: 0, statePromise: 0, statePromiseDup: 0, statePromiseDupPlan: 0, stateLearned: 0, stateLearnedDupPlan: 0, elseSaid: 0, elseSaidDup: 0, elseSaidDupPlan: 0, elseSaidUnique: 0, elseActive: 0, sibQuote: 0, sibQuoteDup: 0, sibQuoteDupPlan: 0, nowAdded: 0, nowInj: 0, nowRemoved: 0, hereRows: 0, hereRowsNotInSnap: 0, hereRowsNotInSnapNew: 0, deltaRows: 0, deltaPrior: 0, relayWithShared: 0 };
  const removed = [];
  const drop = (from, text, extra = {}) => { removed.push({ from, text: excerpt(text), ...extra }); };

  const visitsNow = [];
  const visitsWould = [];
  const parsed = parseShared(s.shared);
  const snapHay = norm(s.snapshot);
  const allRows = parsed.blocks.flatMap((b) => b.rows);
  const otherHay = allRows.filter((r) => !r.self).map((r) => norm(r.text)).join('\u0001');
  // 老大的话是别处来的：本房间的同一句是另一次说的，姐姐转述的也不算他说的（同说话人才比）
  const ownerHay = parsed.blocks.filter((b) => !b.here).flatMap((b) => b.rows).filter((r) => !r.self && !/姐姐/.test(r.who)).map((r) => norm(r.text)).join('\u0001');
  const selfHay = allRows.filter((r) => r.self).map((r) => norm(r.text)).join('\u0001');
  const sharedPlan = normPlan(s.shared);
  const relayPlan = normPlan(s.relay);
  const dupIn = (hay, text, keyLen) => lenOf(norm(text)) >= L.shortChars && hay.includes(keyOf(text, keyLen));

  for (const b of parsed.blocks) if (!b.here) for (const r of b.rows) { visitsNow.push({ ch: s.whole ? 'S' : 's', text: r.text }); visitsWould.push({ ch: s.whole ? 'S' : 's', text: r.text }); }

  // 老大的话：重复的去掉，没重复的钉进【你只有一个】
  const pins = [];
  const pinned = new Set();
  const relayPlaces = parseRelay(s.relay);

  if (s.relay) {
    n.relayBlocks = 1;

    if (s.shared) n.relayWithShared = 1;
  }

  let relayAll = 0, relayAllDup = 0, relayAllDupPlan = 0;

  for (const p of relayPlaces) {
    const kept = [];

    for (const u of p.units) {
      if (!keyOf(u, L.relayKey)) continue;

      n.relayUnits += 1;
      relayAll += 1;
      visitsNow.push({ ch: 'r', text: u });
      const inPlan = sharedPlan.includes(keyPlan(u));

      if (inPlan) { n.relayInSharedPlan += 1; relayAllDupPlan += 1; }

      if (ledger.seenPlan.has(keyPlan(u))) n.relayPrior += 1;

      if (dupIn(ownerHay, u, L.relayKey)) {
        n.relayDup += 1;
        relayAllDup += 1;
        saved.relayDup += u.length + 1;
        drop('relay', u);

        // 那一行开头跟这句写法不同（前面带 @ 之类）时，遍数要记到这句的账上，不然看起来像丢了
        if (!parsed.blocks.some((b) => !b.here && b.rows.some((r) => keyOf(r.text) === keyOf(u)))) visitsWould.push({ ch: 'd', text: u });
      } else kept.push(u);
    }

    if (kept.length > 0) {
      const replies = p.replies.filter((r) => !selfHay.includes(keyOf(r, L.relayKey)));
      pins.push({ place: `在${p.place}`, private: p.marked, rows: kept, replies });

      for (const u of kept) pinned.add(keyOf(u, L.relayKey));
    }
  }

  // 整块都重复时连标题一起省（算第 2 步）；否则第 2 步只省重复的句子，块剩下的部分要到第 3 步并进【你只有一个】才省
  if (relayAll && relayAll === relayAllDup) { n.relayBlocksAllDup = 1; saved.relayBlock = Math.max(0, s.relay.length - saved.relayDup); }

  saved.relayRest = Math.max(0, s.relay.length - saved.relayDup - saved.relayBlock);

  if (relayAll && relayAll === relayAllDupPlan) n.relayBlocksAllDupPlan = 1;

  // 被每处 8 句挤掉的老大的话（桥接给的候选）也钉住
  for (const c of ownerCandidates) {
    const k = keyOf(c.text, L.relayKey);

    if (!k || pinned.has(k) || ownerHay.includes(k)) continue;

    pinned.add(k);
    pins.push({ place: c.place || '别处', private: Boolean(c.private), rows: [c.text], replies: [] });
  }

  // 【你只有一个】重拼
  const out = [...parsed.head];
  const hereSamples = [];

  for (const b of parsed.blocks) {
    if (!s.whole && b.here) {
      for (const r of b.rows) {
        n.hereRows += 1;

        if (!snapHay.includes(keyOf(r.text, L.stateKey))) {
          n.hereRowsNotInSnap += 1;

          if (!r.self && !ledger.seen.has(keyOf(r.text, L.stateKey))) {
            n.hereRowsNotInSnapNew += 1;

            if (hereSamples.length < 5) hereSamples.push(excerpt(`${r.who}：${r.text}`));
          }
        }
      }

      saved.hereRows += [b.heading, ...b.lines.map((x) => x.line)].join('\n').length + 1;
      continue;
    }

    let {heading} = b;

    if (b.private && !/〔私聊里的/.test(heading) && !b.friend) {
      heading += mark;
      saved.privateMark += mark.length;
    }

    out.push(heading);

    for (const x of b.lines) {
      if (x.type === 'note' && !s.whole && ledger.whoNotes.has(x.line)) { saved.whoNote += x.line.length + 1; continue; }

      if (x.type === 'row' && !s.whole) {
        n.deltaRows += 1;

        if (ledger.seen.has(keyOf(x.line.replace(ROW_RE, '$2'), L.stateKey))) { n.deltaPrior += 1; saved.deltaPrior += x.line.length; }
      }

      out.push(x.line);
    }
  }

  for (const p of pins) {
    const heading = `▸ ${p.place}${p.private ? mark : ''}`;
    const rows = p.rows.map((u) => `  ${ownerName}：${u}`);
    const replies = p.replies.length > 0 ? [`  你回过：${p.replies.map((r) => `「${r}」`).join('')}`] : [];
    const block = [heading, ...rows, ...replies];

    out.push(...block);
    saved.pinned += block.join('\n').length + 1;

    for (const u of p.rows) visitsWould.push({ ch: 'p', text: u });
  }

  const sharedWould = s.shared || pins.length > 0 ? out.join('\n') : '';

  // 答应的、记下的
  const stateKept = [];

  for (const e of parseState(s.state)) {
    const key = keyPlan(e.text);
    const inPlan = Boolean(key) && (sharedPlan.includes(key) || relayPlan.includes(key));

    visitsNow.push({ ch: 't', text: e.text });

    if (e.kind === 'learned') { n.stateLearned += 1;

 if (inPlan) n.stateLearnedDupPlan += 1; }

    if (e.kind === 'promise') {
      n.statePromise += 1;

      if (inPlan) n.statePromiseDupPlan += 1;

      if (dupIn(selfHay, e.text, L.stateKey)) {
        n.statePromiseDup += 1;
        saved.stateDup += e.raw.length + 1;
        drop('state', e.text);
        continue;
      }
    }

    visitsWould.push({ ch: 't', text: e.text });
    stateKept.push(e.raw);
  }

  const stateWould = stateKept.length > 0 ? s.state.split('\n').filter((l) => !l.startsWith('· ') || stateKept.includes(l)).join('\n') : '';

  // 此刻在别处：只留「正在干嘛」
  let elseWould = s.elsewhere;

  if (s.elsewhere) {
    const sn = norm(s.shared);

    for (const m of s.elsewhere.matchAll(SAID_RE)) {
      n.elseSaid += 1;
      visitsNow.push({ ch: 'e', text: m[1] });
      saved.elseSaid += m[0].length;
      const inShared = sn.includes(keyOf(m[1], L.sibKey));
      const prior = ledger.seen.has(keyOf(m[1], L.stateKey));

      if (sharedPlan.includes(keyPlan(m[1], 8)) || ledger.seenPlan.has(keyPlan(m[1]))) n.elseSaidDupPlan += 1;

      if (inShared || prior) n.elseSaidDup += 1;
      else { n.elseSaidUnique += 1; drop('elsewhere', m[1], { uniq: 1 }); }
    }

    const body = /地方：(.*)。（只是/.exec(s.elsewhere)?.[1];

    if (body != null) {
      const kept = body.split('；').map((part) => part.replaceAll(SAID_RE, '')).filter((part) => /正在|在刷抖音/.test(part));

      if (kept.length > 0) n.elseActive = 1;

      elseWould = kept.length > 0 ? s.elsewhere.replace(body, kept.join('；')) : '';
    }
  }

  // 对方此刻
  let sibWould = s.sibling;
  const sib = parseSibling(s.sibling);

  if (sib.line) {
    if (sib.quote) {
      n.sibQuote += 1;
      visitsNow.push({ ch: 'b', text: sib.quote });

      if (sharedPlan.includes(keyPlan(sib.quote, 8)) || ledger.seenPlan.has(keyPlan(sib.quote))) n.sibQuoteDupPlan += 1;

      if (lenOf(norm(sib.quote)) >= L.shortChars && otherHay.includes(keyOf(sib.quote, L.sibKey))) {
        n.sibQuoteDup += 1;
        saved.sibQuote += sib.said.length;
        sibWould = sibWould.replace(sib.said, '');
        drop('sibling', sib.quote);
      } else visitsWould.push({ ch: 'b', text: sib.quote });
    }

    if (sib.road && ledger.roadShown) {
      saved.sibRoad += sib.road.length;
      sibWould = sibWould.replace(sib.road, '');
    }

    // 只发变了的那部分：方案里姐姐那行写的上限，单独记，不算进第 2 步的省字
    if (ledger.sibLast) {
      if (sib.doings && sib.doings === ledger.sibLast.doings) saved.sibParts += sib.doings.length;
      if (sib.said && sib.said === ledger.sibLast.said) saved.sibParts += sib.said.length;
    }
  }

  // 当下差异：插话递过的不再发；「不再是这样了」缩短
  const nowOut = [];

  for (const raw of s.nowDiff.split('\n')) {
    if (!raw.startsWith('· ')) { nowOut.push(raw); continue; }

    if (raw.startsWith('· 不再是这样了')) {
      n.nowRemoved += 1;
      const id = NOW_ID.exec(raw)?.[1] || '';
      const marked = /〔私聊里的/.test(raw);
      const short = `· 不再是这样了：${id}${id ? ' ' : ''}${headOf(nowBody(raw), 12)}…${marked ? mark : ''}`;

      if (short.length < raw.length) { saved.nowRemoved += raw.length - short.length; nowOut.push(short); } else nowOut.push(raw);

      continue;
    }

    n.nowAdded += 1;

    if (ledger.injNow.has(keyOf(nowBody(raw), L.nowKey))) {
      n.nowInj += 1;
      saved.nowInj += raw.length + 1;
      drop('now', nowBody(raw));
      continue;
    }

    nowOut.push(raw);
  }

  const nowWould = nowOut.some((l) => l.startsWith('· ')) ? nowOut.join('\n') : '';
  const would = { shared: sharedWould, relay: '', state: stateWould, elsewhere: elseWould, sibling: sibWould, nowFull: s.nowFull, nowDiff: nowWould };
  const delta = ['shared', 'relay', 'state', 'elsewhere', 'sibling', 'nowDiff'].reduce((sum, k) => sum + (would[k].length - s[k].length), 0);

  return { would, wouldTotal: s.total + delta, saved, n, removed, hereSamples, visitsNow, visitsWould };
}

// ── 硬检查 ──────────────────────────────────────────────────
/** 别处私聊来的内容有没有标注。strict：要有〔私聊里的…〕；「这段是…私聊里的」那行不算（方案第五节说的缝）。 */
export function privateUnmarkedBy({ shared = '', relay = '', state = '', nowFull = '', nowDiff = '', sibling = '' } = {}, kind = 'group') {
  const inOwner = kind === 'owner' || kind === 'main'; // 姐姐只有一个会话，看当下按老大私聊的视角
  const by = { shared: 0, relay: 0, state: 0, now: 0, sibling: 0 };

  for (const b of parseShared(shared).blocks) {
    if (!b.private || b.rows.length === 0 || /〔私聊里的|（私聊里的|别拿到群里讲/.test(b.heading)) continue;
    if (inOwner && /在抖音上聊的/.test(b.heading)) continue; // 抖音上的老大和私聊里的是同一个人

    by.shared += b.rows.length;
  }

  for (const p of parseRelay(relay)) if (/私聊/.test(p.place) && !p.marked && !inOwner) by.relay += p.units.length;

  for (const e of parseState(state)) {
    if (!/^· 你在[^：]*私聊/.test(e.raw) || /〔私聊里的/.test(e.raw) || inOwner) continue;
    if (kind === 'sister' && e.raw.startsWith('· 你在姐姐私聊')) continue; // 她就在跟姐姐的私聊里

    by.state += 1;
  }

  if (!inOwner) for (const raw of `${nowFull}\n${nowDiff}`.split('\n')) if (raw.startsWith('· ') && /（主人[，；]/.test(raw) && !/〔私聊里的/.test(raw)) by.now += 1;

  // 对方跟老大、跟别人私聊说的本来就不该带原话；「跟你私聊的时候」是她俩自己的，可以带
  if (/跟(?:老大|别人)私聊的时候说的：「|在抖音上跟老大说话的时候说的：「/.test(sibling)) by.sibling += 1;

  return by;
}

export const countPrivateUnmarked = (sections, kind = 'group') => Object.values(privateUnmarkedBy(sections, kind)).reduce((a, b) => a + b, 0);

/** 抖音朋友私信出现在老大私聊以外。texts：桥接给的朋友私信原文和只给老大私聊看的事实（回放时没有，只认标题）。 */
export function countFriendLeak(hayText, kind, texts = []) {
  if (kind === 'owner' || kind === 'main') return 0;

  let bad = 0;

  for (const b of parseShared(hayText).blocks) if (b.friend) bad += Math.max(1, b.rows.length);

  const hay = norm(hayText);

  for (const t of texts) {
    if (lenOf(norm(t)) >= COMPOSE_LIMITS.shortChars && hay.includes(keyOf(t, COMPOSE_LIMITS.friendKey))) bad += 1;
  }

  return bad;
}

const joined = (o) => ['shared', 'relay', 'state', 'elsewhere', 'sibling', 'nowFull', 'nowDiff'].map((k) => o[k] || '').join('\n');

/** 老大的话有没有丢：truth 是自上次叫醒以来他说的（已经滤过时间和给过的）。 */
export function ownerCheck(truth, sections, would) {
  const nowHay = norm(joined(sections));
  const wouldHay = norm(joined(would));
  const snapHay = norm(sections.snapshot);
  const out = { ownerMissing: 0, ownerMissingNow: 0, ownerHereNotInSnap: 0, samples: [] };

  for (const t of truth) {
    const k = keyOf(t.text, COMPOSE_LIMITS.truthKey);

    if (!k) continue;

    if (t.here) {
      if (!snapHay.includes(k)) out.ownerHereNotInSnap += 1;

      continue;
    }

    const inNow = nowHay.includes(k);
    const inWould = wouldHay.includes(k);

    if (!inNow) out.ownerMissingNow += 1;
    if (!inWould) out.ownerMissing += 1;
    if (!inWould && out.samples.length < 5) out.samples.push(excerpt(t.text));
  }

  return out;
}

// ── 记账 ────────────────────────────────────────────────────
/** 各会话的 recentMessages → 老大说的话（不走 collectSharedBlocksV2 的尾 30 句，硬检查才有独立的真本）。只发了图 / 表情的不算。 */
export function ownerRowsOf(conversations, currentKey) {
  const out = [];

  for (const [k, c] of conversations) {
    for (const m of c?.recentMessages || []) {
      if (!isOwnerMessage(m)) continue;

      const text = relayText(m);

      if (text && !text.startsWith('（发了')) out.push({ text, at: Number(m.at ?? m.time ?? 0), here: k === currentKey });
    }
  }

  return out;
}

/** 插话 / 回合中途 / 发送前递进去的文字 → 里面的句子。 */
export function viaUnits(text) {
  const rows = [];
  const now = [];
  const t = String(text ?? '');
  const parts = t.includes('发之前提一句') ? t.replace(/^发之前提一句，你在别处刚有新情况：/, '').replace(/。[^。]*还没发出去[\s\S]*$/, '').split('；') : t.split('\n');

  for (const l of parts) {
    const row = ROW_RE.exec(l);

    if (row) { rows.push(row[2]); continue; }

    const said = /^(?:· )?在.+?，[^：]{1,6}说：(.*)$/.exec(l);

    if (said) { rows.push(said[1]); continue; }

    const prom = /^(?:· )?你在.+?(?:答应了|答应过一件事)：(.*)$/.exec(l);

    if (prom) { rows.push(prom[1]); continue; }

    if (l.startsWith('· ') && !l.startsWith('· 不再成立')) now.push(nowBody(l));
  }

  return { rows, now };
}

/** 影子本体：一个人一份。config 每次现读（测试能换），sink 能换（报告回放时不写盘）。 */
export function createElsewhereShadow({ who = 'fish', root = '.', config = () => null, skewMs = () => 0, onError = () => {}, sink = null, file = '' } = {}) {
  const logFile = file || path.join(root, 'logs', `elsewhere-shadow-${who}.jsonl`);
  const ledgers = new Map();
  let errors = 0;
  const fail = (error) => { errors += 1;

 if (errors <= 3) { try { onError(String(error?.message ?? error)); } catch { /* 记不下就算了 */ } } };

  const write = sink || ((rec) => {
    fs.mkdirSync(path.dirname(logFile), { recursive: true });
    fs.appendFileSync(logFile, `${JSON.stringify(rec)}\n`);
  });
  const active = () => normalizeComposeConfig(config()).mode !== 'off';
  const ledgerFor = (key, sid, comps) => {
    let l = ledgers.get(key);

    if (!l || l.sid !== sid || l.comps !== comps) { l = createLedger(sid, comps); ledgers.set(key, l); }

    return l;
  };

  const visitKeys = (list, filter) => {
    const out = [];

    for (const v of list) {
      const k = keyOf(v.text, COMPOSE_LIMITS.visitKey);

      if (lenOf(k) < COMPOSE_LIMITS.visitMin) continue;

      const h = hk(k);

      if (!filter || filter.has(h) || v.ch === 'r' || v.ch === 'p') out.push(`${v.ch}:${h}`);
    }

    return out;
  };

  return {
    logFile,
    active,
    /** 回放用：看某个会话的账。 */
    ledgerOf: (key) => ledgers.get(key) || null,
    /**
     * 一次真被接受的唤醒。ownerRows：能拿到的老大的话 [{ text, at, here }]；ownerCandidates 同 composeElsewhere；
     * sessionKinds：现在有哪几类会话（报告据此数 sessionKindMissing）。ownerFilter=false 时 ov 不筛（回放用）。
     */
    noteWake({ key, sid = '', comps = 0, kind = 'group', reason = '', text = '', at = Date.now(), totalChars = 0, ownerRows = null, ownerCandidates = [], friendTexts = [], sessionKinds = [], ownerName = '老大', sinceHint = 0 } = {}) {
      try {
        if (!active()) return null;

        const sections = splitWakeSections(text);
        const ledger = ledgerFor(key, sid, comps);
        const since = Math.max(ledger.lastWakeAt || Number(sinceHint) || 0, at - COMPOSE_LIMITS.windowMs);
        const composed = composeElsewhere({ sections, ledger, ownerName, ownerCandidates: ownerCandidates.filter((c) => !c.at || (c.at > since && c.at <= at)) });
        const truth = (ownerRows || []).filter((r) => r.at > since && r.at <= at && !ledger.seen.has(keyOf(r.text, COMPOSE_LIMITS.truthKey))).map((r) => ({ text: r.text, here: Boolean(r.here) }));

        // 这次【老大刚在别处说的】里有的也算真本：回放时只有这个，真跑时多查一道
        for (const p of parseRelay(sections.relay)) for (const u of p.units) truth.push({ text: u, here: false });

        const owner = ownerCheck(truth, sections, composed.would);
        const restText = sections.rest;
        const privateBy = privateUnmarkedBy(composed.would, kind);
        const checks = {
          ownerMissing: owner.ownerMissing,
          ownerMissingNow: owner.ownerMissingNow,
          ownerHereNotInSnap: owner.ownerHereNotInSnap,
          privateUnmarked: Object.values(privateBy).reduce((a, b) => a + b, 0),
          privateUnmarkedNow: countPrivateUnmarked(sections, kind),
          friendLeak: countFriendLeak(`${joined(composed.would)}\n${restText}`, kind, friendTexts),
          friendLeakNow: countFriendLeak(`${joined(sections)}\n${restText}`, kind, friendTexts),
          hereRowsNotInSnap: composed.n.hereRowsNotInSnap,
          hereRowsNotInSnapNew: composed.n.hereRowsNotInSnapNew
        };
        const filter = ownerRows ? new Set(ownerRows.map((r) => hk(keyOf(r.text, COMPOSE_LIMITS.visitKey)))) : null;
        const chars = {};

        for (const k of ['shared', 'relay', 'state', 'elsewhere', 'sibling', 'nowFull', 'nowDiff', 'snapshot']) chars[k] = sections[k].length;

        const total = totalChars || sections.total;
        const rec = {
          kind: 'wake', t: bjIso(at, { skewMs: skewMs() }), at, who, place: kind, p: hk(key), s: hk(sid), c: comps,
          reason: excerpt(reason, 16), whole: sections.whole, boot: sections.boot,
          chars: { total, ...chars },
          wouldTotal: total + (composed.wouldTotal - sections.total),
          saved: composed.saved, n: composed.n, checks,
          ...(checks.privateUnmarked ? { privateBy } : {}),
          ov: visitKeys(composed.visitsNow, filter), ow: visitKeys(composed.visitsWould, filter),
          kinds: sessionKinds,
          ...(composed.removed.length > 0 ? { removed: composed.removed.slice(0, COMPOSE_LIMITS.removedMax) } : {}),
          ...(owner.samples.length > 0 ? { missing: owner.samples } : {}),
          ...(composed.hereSamples.length > 0 ? { hereNew: composed.hereSamples } : {})
        };

        write(rec);

        // 账：只记影子自己的
        for (const b of parseShared(sections.shared).blocks) {
          if (b.note) ledger.whoNotes.add(b.note);

          for (const r of b.rows) { ledger.seen.add(keyOf(r.text, COMPOSE_LIMITS.truthKey)); ledger.seenPlan.add(keyPlan(r.text)); }
        }

        for (const p of parseRelay(sections.relay)) for (const u of p.units) { ledger.seen.add(keyOf(u, COMPOSE_LIMITS.truthKey)); ledger.seenPlan.add(keyPlan(u)); }

        const sib = parseSibling(sections.sibling);

        if (sib.road) ledger.roadShown = true;
        if (sib.line) ledger.sibLast = { doings: sib.doings, said: sib.said };

        try {
          const snap = JSON.parse(sections.snapshot.split('\n')[1] || '{}');

          for (const m of [...(snap.messages || []), ...(snap.recent || [])]) if (m?.text) ledger.seen.add(keyOf(m.text, COMPOSE_LIMITS.truthKey));
        } catch { /* 快照读不动就不记 */ }

        ledger.lastWakeAt = at;

        return rec;
      } catch (error) { fail(error);

 return null; }
    },
    /** 回合进行中递进去的：via = i 插话 / m 回合中途 / f 发送前。text 原样给，这里拆句子。 */
    noteVia({ key, sid = '', comps = 0, via = 'i', text = '', at = Date.now(), kind = 'group' } = {}) {
      try {
        if (!active() || !key) return null;

        const ledger = ledgerFor(key, sid, comps);
        const { rows, now } = viaUnits(text);

        for (const r of rows) { ledger.seen.add(keyOf(r, COMPOSE_LIMITS.truthKey)); ledger.seenPlan.add(keyPlan(r)); }

        for (const f of now) ledger.injNow.add(keyOf(f, COMPOSE_LIMITS.nowKey));

        if (rows.length === 0 && now.length === 0) return null;

        const ov = rows.map((r) => keyOf(r, COMPOSE_LIMITS.visitKey)).filter((k) => lenOf(k) >= COMPOSE_LIMITS.visitMin).map((k) => `${via}:${hk(k)}`);
        const rec = { kind: 'via', t: bjIso(at, { skewMs: skewMs() }), at, who, via, place: kind, p: hk(key), s: hk(sid), c: comps, ov, nowLines: now.length, chars: String(text).length };

        write(rec);

        return rec;
      } catch (error) { fail(error);

 return null; }
    }
  };
}

/** 包一层 session-link：投递成功才记（8 处调用方一个都不用改）。note 出错不影响投递结果。 */
export function linkWithShadow(link, note) {
  return {
    ...link,
    async deliver(o) {
      const r = await link.deliver(o);

      if (r?.delivered) { try { note(o); } catch { /* 影子出错不影响投递 */ } }

      return r;
    }
  };
}
