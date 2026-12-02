// 「别处发生的事」影子报告（第 0 步，方案-别处发生的事合并-2026-11-06）。只读：不写任何文件、不连任何服务。
//
// 用法：
//   node scripts/elsewhere-shadow-report.mjs                看 logs/elsewhere-shadow-*.jsonl（桥接和姐姐重启后才有）
//   node scripts/elsewhere-shadow-report.mjs --days 7       只看最近 7 天
//   node scripts/elsewhere-shadow-report.mjs --replay       拿 DSH 会话存档和姐姐的会话记录回放（默认最近 48 小时），跟方案的数字并排
//     --hours 48  --until <本机毫秒>  --wakes-file <文件>   回放的窗口；wakes-file 是量数时抽出来的 jsonl（只回放这份，不读存档）
//     --sister-since <本机毫秒>                            姐姐从哪开始算（默认：最后一次「同一会话里整份给当下」之后，跟方案一样）
//   --samples 10  被去掉的话抽几条给人看（每条前 20 个字）
//
// 最要紧的看第二段「老大的话看到几遍」和第一段硬检查。进真的之前的标准（看 7 天）：
// ownerMissing、privateUnmarked、friendLeak 一周全 0；第 3 步再抽查 hereRowsNotInSnap。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { bjFormat } from '../src/bj-time.js';
import { createElsewhereShadow, splitWakeSections } from '../src/elsewhere-compose.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
export const PLACE_NAME = { owner: '老大私聊', house: '小房子', group: '别的群', friend: '别的私聊', sister: '别的私聊', main: '姐姐' };
const FOUR_KINDS = ['老大私聊', '小房子', '别的群', '别的私聊'];

const add = (o, k, v = 1) => { o[k] = (o[k] || 0) + v; };

const pct = (a, b) => (b ? `${(100 * a / b).toFixed(1)}%` : '—');

/** 老大的一句话在同一个会话里被递了几回：现在 vs 如果这么拼。universe='relay' 只数在【老大刚在别处说的】里出现过的（方案量数的口径），'all' 数日志里全部老大的话。 */
export function ownerVisitStats(records, { universe = 'all' } = {}) {
  const per = new Map(); // s|k → { now, would, chans }
  const get = (s, k) => { const id = `${s}|${k}`;

 if (!per.has(id)) per.set(id, { now: 0, would: 0, relay: false, chans: {} });

 return per.get(id); };

  for (const r of records) {
    for (const v of r.ov || []) {
      const [ch, k] = v.split(':');
      const e = get(r.s, k);

      e.now += 1;
      add(e.chans, ch);

      if (ch === 'r') e.relay = true;
      if (r.kind === 'via') e.would += 1; // 插话、回合中途、发送前照旧
    }

    for (const v of r.ow || []) get(r.s, v.split(':')[1]).would += 1;
  }

  const list = [...per.values()].filter((e) => (universe === 'relay' ? e.relay : true));
  const dist = (f) => { const d = { 0: 0, 1: 0, 2: 0, 3: 0, '4+': 0 };

 for (const e of list) { const v = f(e); add(d, v >= 4 ? '4+' : v); }

 return d; };

  const sum = (f) => list.reduce((a, e) => a + f(e), 0);
  const combos = {};

  for (const e of list) add(combos, Object.keys(e.chans).sort().join('+'));

  return {
    sentences: list.length,
    avgNow: list.length > 0 ? sum((e) => e.now) / list.length : 0,
    avgWould: list.length > 0 ? sum((e) => e.would) / list.length : 0,
    distNow: dist((e) => e.now),
    distWould: dist((e) => e.would),
    droppedToZero: list.filter((e) => e.now > 0 && e.would === 0).length,
    combos
  };
}

/** 把一堆记录汇总成报告要的数字。 */
export function summarize(records) {
  const wakes = records.filter((r) => r.kind === 'wake');
  const vias = records.filter((r) => r.kind === 'via');
  const S = { wakes: wakes.length, vias: vias.length, viaByKind: {}, chars: 0, would: 0, kinds: {}, n: {}, saved: {}, checks: {}, checkWakes: {}, privateBy: {}, sessionKinds: new Set(), restart: { sharedN: 0, sharedChars: 0, nowN: 0, nowChars: 0 }, removed: [], missing: [], hereNew: [], sectionsIn: {}, sectionsChars: {}, atLeast: { 2: 0, 3: 0, 4: 0 } };
  const lastFull = new Map();
  const lastNow = new Map();
  const lastWake = new Map();

  for (const v of vias) add(S.viaByKind, v.via);

  for (const r of [...wakes].sort((a, b) => a.at - b.at)) {
    S.chars += r.chars.total;
    S.would += r.wouldTotal;
    const place = PLACE_NAME[r.place] || r.place;
    const k = S.kinds[place] || (S.kinds[place] = { n: 0, total: 0, shared: 0, relay: 0, state: 0, elsewhere: 0, now: 0, sibling: 0, snapshot: 0, would: 0 });

    k.n += 1; k.total += r.chars.total; k.would += r.wouldTotal;

    for (const f of ['shared', 'relay', 'state', 'elsewhere', 'sibling', 'snapshot']) k[f] += r.chars[f] || 0;

    k.now += (r.chars.nowFull || 0) + (r.chars.nowDiff || 0);

    for (const [f, v] of Object.entries(r.n || {})) add(S.n, f, v);
    for (const [f, v] of Object.entries(r.saved || {})) add(S.saved, f, v);
    for (const [f, v] of Object.entries(r.checks || {})) { add(S.checks, f, v);

 if (v) add(S.checkWakes, f); }

    for (const [f, v] of Object.entries(r.privateBy || {})) add(S.privateBy, f, v);
    for (const x of r.kinds || []) S.sessionKinds.add(PLACE_NAME[x] || x);
    for (const f of ['shared', 'relay', 'state', 'elsewhere', 'nowFull', 'nowDiff', 'sibling']) if (r.chars[f]) { add(S.sectionsIn, f); add(S.sectionsChars, f, r.chars[f]); }

    const inBlocks = [r.chars.shared, r.chars.relay, r.chars.state, r.chars.elsewhere, (r.chars.nowFull || 0) + (r.chars.nowDiff || 0), r.chars.sibling].filter(Boolean).length;

    for (const a of [2, 3, 4]) if (inBlocks >= a) S.atLeast[a] += 1;

    // 第 1 步那 10.2%：同一会话、不是引导、没压缩、离上次整份不到 12 小时还给整份，只剩重启这条路（方案里同样是推断）
    const id = `${r.p}|${r.s}|${r.c}`;
    const prev = lastWake.get(id);

    if (r.whole && !r.boot && prev && lastFull.has(id) && r.at - lastFull.get(id) < 12 * 3600e3) { S.restart.sharedN += 1; S.restart.sharedChars += r.chars.shared; }

    if (r.chars.nowFull && !r.boot && prev && lastNow.has(id) && r.at - lastNow.get(id) < 12 * 3600e3) { S.restart.nowN += 1; S.restart.nowChars += r.chars.nowFull; }

    if (r.whole) lastFull.set(id, r.at);
    if (r.chars.nowFull) lastNow.set(id, r.at);

    lastWake.set(id, r.at);

    for (const x of r.removed || []) S.removed.push({ ...x, place });
    for (const x of r.missing || []) S.missing.push({ text: x, place });
    for (const x of r.hereNew || []) S.hereNew.push({ text: x, place });
  }

  const present = new Set(Object.keys(S.kinds));

  S.sessionKindMissing = [...S.sessionKinds].filter((k) => !present.has(k));
  S.fourKindsAbsent = FOUR_KINDS.filter((k) => !present.has(k));
  S.step2 = ['relayDup', 'relayBlock', 'stateDup', 'elseSaid', 'sibQuote', 'sibRoad', 'nowInj', 'nowRemoved'].reduce((a, f) => a + (S.saved[f] || 0), 0);
  S.step3 = ['relayRest', 'hereRows', 'whoNote'].reduce((a, f) => a + (S.saved[f] || 0), 0) - (S.saved.pinned || 0) - (S.saved.privateMark || 0);
  S.visits = ownerVisitStats(records, { universe: 'all' });

  return S;
}

const fmt = (n) => Math.round(n).toLocaleString('en-US');

/** 给人看的一段。who 只影响标题。 */
export function renderSummary(S, { title = '', samples = 8, relayUniverse = null, replay = false } = {}) {
  const o = [];
  const line = (s = '') => o.push(s);

  line(`━━ ${title} ━━`);
  line(`唤醒 ${fmt(S.wakes)} 次，共 ${fmt(S.chars)} 字，平均 ${S.wakes ? fmt(S.chars / S.wakes) : 0}；如果这么拼平均 ${S.wakes ? fmt(S.would / S.wakes) : 0}。半路递话：插话 ${S.viaByKind.i || 0}、回合中途 ${S.viaByKind.m || 0}、发送前 ${S.viaByKind.f || 0}。`);
  line('');
  line('【硬检查】前三个要 0；括号里是同一把尺子量现在的提示，好看出是变差了还是本来就这样');
  const c = S.checks;
  const wk = S.checkWakes;

  line(`  ownerMissing     老大说的如果这么拼找不到：${c.ownerMissing || 0}（现在 ${c.ownerMissingNow || 0}）`);
  line(`  privateUnmarked  别处私聊的内容没写标注：${c.privateUnmarked || 0}（现在 ${c.privateUnmarkedNow || 0} 行；现在的数大是方案第五节说的那道缝，第 3 步才补）`);

  if (Object.values(S.privateBy).some(Boolean)) line(`    如果这么拼还剩的都是现存的缝，第 3 步管不到：${Object.entries(S.privateBy).filter(([, x]) => x).map(([k, x]) => `${{ shared: '你只有一个', relay: '老大块', state: '经历（姐姐私聊没标）', now: '当下（地方写主人、范围记成小房子）', sibling: '对方此刻' }[k] || k} ${x}`).join('、')}`);

  line(`  friendLeak       抖音朋友私信出了老大私聊：${c.friendLeak || 0}（现在 ${c.friendLeakNow || 0}）`);
  line(`  sessionKindMissing 有这类会话却一次没进影子：${S.sessionKindMissing.length > 0 ? S.sessionKindMissing.join('、') : '0'}；这段时间四类里没出现的：${S.fourKindsAbsent.length > 0 ? S.fourKindsAbsent.join('、') : '无'}`);
  line(`  ──不要求 0，决定第 3 步「新的里不带本房间的行」做不做：`);
  line(`  本房间的行 ${fmt(S.n.hereRows || 0)} 行，不在这次快照里的 ${fmt(c.hereRowsNotInSnap || 0)}；其中不是她自己说的、也没递过的 ${fmt(c.hereRowsNotInSnapNew || 0)}（抽查这些）`);
  line(`  本房间老大的话不在快照里的 ${c.ownerHereNotInSnap || 0}（出现 ${wk.ownerHereNotInSnap || 0} 次唤醒）`);
  line('');
  line('【老大的话看到几遍】一句话 × 一个会话（最大的风险单独数）');
  const v = S.visits;

  if (!replay && v.sentences) {
    line(`  句子 ${fmt(v.sentences)} 个；平均现在 ${v.avgNow.toFixed(2)} 回 → 如果这么拼 ${v.avgWould.toFixed(2)} 回；从有变到 0 回的 ${v.droppedToZero}（必须是 0）`);
    line(`  现在：1 回 ${v.distNow[1]}、2 回 ${v.distNow[2]}、3 回 ${v.distNow[3]}、4 回及以上 ${v.distNow['4+']}`);
    line(`  如果：0 回 ${v.distWould[0]}、1 回 ${v.distWould[1]}、2 回 ${v.distWould[2]}、3 回 ${v.distWould[3]}、4 回及以上 ${v.distWould['4+']}`);
  } else if (!relayUniverse) line('  不适用（没有老大的话的记录；姐姐只有一个会话，他的话都在她上下文里，这次不动）');
  if (relayUniverse) line(`  只算进过【老大刚在别处说的】的（方案的口径）：${fmt(relayUniverse.sentences)} 个，平均 ${relayUniverse.avgNow.toFixed(2)} → ${relayUniverse.avgWould.toFixed(2)}；现在 1/2/3/4+ 回 = ${relayUniverse.distNow[1]}/${relayUniverse.distNow[2]}/${relayUniverse.distNow[3]}/${relayUniverse.distNow['4+']}；如果 0/1/2/3/4+ = ${relayUniverse.distWould[0]}/${relayUniverse.distWould[1]}/${relayUniverse.distWould[2]}/${relayUniverse.distWould[3]}/${relayUniverse.distWould['4+']}；到 0 回的 ${relayUniverse.droppedToZero}`);

  line('');
  line('【省多少】（字，占唤醒总字）');
  const s = S.saved;
  const row = (name, x) => line(`  ${name}：${fmt(x || 0)}（${pct(x || 0, S.chars)}）`);

  row('第 1 步 重启后【你只有一个】又给整份', S.restart.sharedChars);
  row('第 1 步 重启后【当下】又给整份', S.restart.nowChars);
  row('第 2 步合计', S.step2);
  row('  老大的话和你只有一个重复', s.relayDup);
  row('  老大块整块重复时的标题', s.relayBlock);
  row('  答应的重复', s.stateDup);
  row('  【此刻在别处】去「刚说了」', s.elseSaid);
  row('  对方此刻最后一句重复', s.sibQuote);
  row('  「想知道她怎么想」每会话一次', s.sibRoad);
  row('  当下差异里插话递过的', s.nowInj);
  row('  「不再是这样了」缩短', s.nowRemoved);
  row('第 3 步合计（已扣掉多带的）', S.step3);
  row('  老大块剩下的部分并进去', s.relayRest);
  row('  新的里本房间的行', s.hereRows);
  row('  重复的「这段是……在场」', s.whoNote);
  row('  多带：钉住的老大的话（扣）', s.pinned);
  row('  多带：私聊地方名上的标注（扣）', s.privateMark);
  row('另记 对方此刻只发变了的部分（上限，不算进第 2 步）', s.sibParts);
  row('另记 新的里早前递过的（只数不去）', s.deltaPrior);
  line('');
  line('【重复的量】');
  const {n} = S;

  line(`  老大的话 ${fmt(n.relayUnits || 0)} 句，按规矩算重复 ${fmt(n.relayDup || 0)}（${pct(n.relayDup, n.relayUnits)}）`);
  line(`  答应的 ${fmt(n.statePromise || 0)} 条，重复 ${fmt(n.statePromiseDup || 0)}；记下的 ${fmt(n.stateLearned || 0)} 条，全留`);
  line(`  「刚说了」${fmt(n.elseSaid || 0)} 句，别处也有的 ${fmt(n.elseSaidDup || 0)}，别处没有的 ${fmt(n.elseSaidUnique || 0)}（这些去掉后就只在她自己会话里，抽查）`);
  line(`  对方此刻最后一句 ${fmt(n.sibQuote || 0)} 句，重复 ${fmt(n.sibQuoteDup || 0)}`);
  line('');
  line('【各类会话】');

  for (const [k, a] of Object.entries(S.kinds)) line(`  ${k}：${a.n} 次，平均 ${fmt(a.total / a.n)} → ${fmt(a.would / a.n)}；你只有一个 ${fmt(a.shared / a.n)}、老大 ${fmt(a.relay / a.n)}、经历 ${fmt(a.state / a.n)}、别处 ${fmt(a.elsewhere / a.n)}、当下 ${fmt(a.now / a.n)}、对方此刻 ${fmt(a.sibling / a.n)}、快照 ${fmt(a.snapshot / a.n)}`);

  if (samples > 0 && S.removed.length > 0) {
    line('');
    line(`【被去掉的话，抽 ${samples} 条（前 20 个字）】uniq=别处没有`);
    const step = Math.max(1, Math.floor(S.removed.length / samples));

    for (let i = 0; i < S.removed.length && i / step < samples; i += step) { const x = S.removed[i]; line(`  [${x.from}${x.uniq ? ' uniq' : ''}｜${x.place}] ${x.text}`); }
  }

  if (S.missing.length > 0) {
    line('');
    line('【ownerMissing 明细（前 20 个字）】');

    for (const x of S.missing.slice(0, 20)) line(`  [${x.place}] ${x.text}`);
  }

  if (samples > 0 && S.hereNew.length > 0) {
    line('');
    line(`【本房间不在快照、也没递过的行，抽 ${samples} 条】`);

    for (const x of S.hereNew.slice(-samples)) line(`  [${x.place}] ${x.text}`);
  }

  return o.join('\n');
}

// ── 读日志 ──────────────────────────────────────────────────
export function readShadowLog(file, { sinceAt = 0 } = {}) {
  let raw = '';

  try { raw = fs.readFileSync(file, 'utf8'); } catch { return []; }

  const out = [];

  for (const l of raw.split('\n')) {
    if (!l) continue;

    try { const r = JSON.parse(l);

 if (Number(r.at) >= sinceAt) out.push(r); } catch { /* 写到一半的行跳过 */ }
  }

  return out;
}

// ── 回放（只读）──────────────────────────────────────────────
function placeClassifier() {
  let cfg = {};

  try { cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8').replace(/^\uFEFF/, '')); } catch { /* 读不到就都算群 */ }

  return (k) => {
    if (!k) return 'group';

    const id = k.split(':')[1];

    if (k.startsWith('group:')) return cfg.houseGroups?.[id] ? 'house' : 'group';

    return String(cfg.ownerQQ) === id ? 'owner' : 'friend';
  };
}

const KEY_IN = /【(?:唤醒|回复检查|主动机会|醒了|引导唤醒|今日说说|自检)】[^\n]*?((?:group|private):\d+)/;

/** 回放一批妹妹的提示。rows：{ sid, at, type:'user'|'toolres', text }。不读不写别的。 */
export function replayFish(rows, { kindOf = () => 'group' } = {}) {
  const records = [];
  const shadow = createElsewhereShadow({ who: 'fish', config: () => ({ mode: 'shadow' }), sink: (r) => records.push(r) });
  const sorted = [...rows].sort((a, b) => a.at - b.at);
  const sidKey = {};

  for (const r of sorted) if (r.type === 'user' && !sidKey[r.sid]) { const m = KEY_IN.exec(r.text);

 if (m) sidKey[r.sid] = m[1]; }

  for (const r of sorted) {
    const key = sidKey[r.sid] || `sid:${r.sid}`;
    const kind = kindOf(sidKey[r.sid] || '');

    if (r.type === 'toolres') {
      if (/发之前提一句/.test(r.text)) {
        const m = /发之前提一句[^"]*/.exec(r.text);

        if (m) shadow.noteVia({ key, sid: r.sid, via: 'f', text: m[0].replace(/\\n[\s\S]*$/, ''), at: r.at, kind });
      }

      if (/elsewhereNotes/.test(r.text)) {
        const m = /elsewhereNotes\\*":\s*\[(.*?)\]/.exec(r.text);

        if (m) shadow.noteVia({ key, sid: r.sid, via: 'm', text: m[1].split(/\\*",\s*\\*"/).map((u) => u.replace(/^\\*"/, '')).join('\n'), at: r.at, kind });
      }

      continue;
    }

    if (!/【当前唤醒】/.test(r.text)) {
      shadow.noteVia({ key, sid: r.sid, via: 'i', text: r.text, at: r.at, kind });
      continue;
    }

    const name = /【([^】]{1,8})刚在别处说的】/.exec(r.text)?.[1];

    shadow.noteWake({ key, sid: r.sid, comps: 0, kind, reason: 'replay', text: r.text, at: r.at, ownerName: name || '老大', sessionKinds: [kind] });
  }

  return records;
}

const textsOf = (o) => { const out = []; const walk = (x) => { if (!x || typeof x !== 'object') return; if (typeof x.text === 'string') out.push(x.text);

 for (const v of Object.values(x)) walk(v); };

 walk(o);

 return out; };

/** 从 DSH 存档抽提示（只读）。 */
export async function collectFishRows({ hours = 48, until = Date.now() } = {}) {
  const { decodeZstdLines } = await import('../src/chatlog-backfill.js');
  const base = path.join(os.homedir(), '.dsh', 'sessions', '--E-qq-bridge-state-agents--');
  const cutoff = until - hours * 3600e3;
  const rows = [];

  for (const n of fs.readdirSync(base)) {
    const f = path.join(base, n, 'session.v4.jsonl.zstd');
    let st;

    try { st = fs.statSync(f); } catch { continue; }

    if (st.mtimeMs < cutoff) continue;

    let lines;

    try { lines = decodeZstdLines(fs.readFileSync(f)); } catch { continue; }

    for (const l of lines) {
      let j;

      try { j = JSON.parse(l); } catch { continue; }

      const at = Number(j.time) || 0;

      if (at < cutoff || at > until) continue;

      if (j.type === 'user/message') {
        const t = textsOf(j.data?.content ?? j.data).join('\n');

        if (!/^Current runtime context|^<system-reminder>/.test(t)) rows.push({ sid: n, at, type: 'user', text: t });
      } else if (j.type === 'tool/result') {
        const s = JSON.stringify(j.data);

        if (/elsewhereNotes|发之前提一句/.test(s)) rows.push({ sid: n, at, type: 'toolres', text: s.slice(0, 6000) });
      }
    }
  }

  return rows;
}

/** 姐姐的提示（只读）：她自己的 Claude 会话记录。since 不给就从「最后一次同一会话里整份给当下」之后算，跟方案一样（再早的还没瘦身）。 */
export function collectSisterRows({ hours = 48, until = Date.now(), since = 0 } = {}) {
  const dir = path.join(os.homedir(), '.claude', 'projects', 'E--qq-bridge-sister-home');
  const cutoff = until - hours * 3600e3;
  const rows = [];
  const seen = new Set();
  let files = [];

  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.jsonl') && fs.statSync(path.join(dir, f)).mtimeMs > cutoff); } catch { return { rows, since: 0 }; }

  for (const f of files) {
    for (const l of fs.readFileSync(path.join(dir, f), 'utf8').split('\n')) {
      if (!l) continue;

      let j;

      try { j = JSON.parse(l); } catch { continue; }

      const at = Date.parse(j.timestamp || '') || 0;

      if (at < cutoff || at > until || j.type !== 'user' || j.isSidechain) continue;
      if (j.uuid && seen.has(j.uuid)) continue;
      if (j.uuid) seen.add(j.uuid);

      const c = j.message?.content;
      const blocks = Array.isArray(c) ? c : typeof c === 'string' ? [{ type: 'text', text: c }] : [];

      for (const b of blocks) if (b.type === 'text' && b.text && b.text.length >= 40) rows.push({ f, at, t: b.text });
    }
  }

  rows.sort((a, b) => a.at - b.at);

  let start = since;

  if (!start) {
    let prev = '';

    for (const r of rows) { if (r.f === prev && /【当下】/.test(r.t) && !/\[这是新的一段会话/.test(r.t)) start = r.at;

 prev = r.f; }
  }

  return { rows: rows.filter((r) => r.at > start), since: start };
}

export function replaySister(rows) {
  const records = [];
  const shadow = createElsewhereShadow({ who: 'sister', config: () => ({ mode: 'shadow' }), sink: (r) => records.push(r) });

  for (const r of rows) {
    const s = splitWakeSections(r.t);

    shadow.noteWake({ key: 'main', sid: r.f, kind: 'main', reason: 'replay', text: r.t, at: r.at, sessionKinds: ['main'], totalChars: s.total, ownerRows: [] });
  }

  return records;
}

/** 方案里写的数（妹妹 48 小时，姐姐 19.9 小时），跟这次回放并排。 */
export function planComparison(S, relayVisits) {
  const {n} = S;

  return [
    ['唤醒次数', 727, S.wakes],
    ['唤醒总字', 3_233_779, S.chars],
    ['老大块出现', 178, n.relayBlocks],
    ['  同时有【你只有一个】', 178, n.relayWithShared],
    ['  整块重复', 117, n.relayBlocksAllDupPlan],
    ['老大的话（句）', 692, n.relayUnits],
    ['  和你只有一个重复（方案的比法）', 537, n.relayInSharedPlan],
    ['答应的（条）', 139, n.statePromise],
    ['  重复（方案的比法）', 59, n.statePromiseDupPlan],
    ['记下的（条）', 110, n.stateLearned],
    ['  重复（方案的比法）', 0, n.stateLearnedDupPlan],
    ['「刚说了」（句）', 438, n.elseSaid],
    ['  重复（含早前递过，方案的比法）', 282, n.elseSaidDupPlan],
    ['对方此刻最后一句', 279, n.sibQuote],
    ['  重复（含早前递过，方案的比法）', 234, n.sibQuoteDupPlan],
    ['老大句×会话', 606, relayVisits.sentences],
    ['  平均递几回', 2.37, Number(relayVisits.avgNow.toFixed(2))],
    ['  1 回', 74, relayVisits.distNow[1]],
    ['  2 回', 326, relayVisits.distNow[2]],
    ['  3 回', 150, relayVisits.distNow[3]],
    ['  4 回及以上', 56, relayVisits.distNow['4+']],
    ['  早前给过又给一遍', 104, n.relayPrior],
    ['重启后整份（你只有一个，次）', 43, S.restart.sharedN],
    ['  字', 261_834, S.restart.sharedChars],
    ['重启后整份（当下，次）', 48, S.restart.nowN],
    ['  字', 67_057, S.restart.nowChars],
    ['新的里本房间的行（字）', 106_320, S.saved.hereRows],
    ['重复的「在场」（字）', 21_684, S.saved.whoNote],
    ['「不再是这样了」可缩（字）', 15_036, S.saved.nowRemoved],
    ['第 2 步省（字）', 72_000, S.step2],
    ['第 3 步省（字，方案约数）', 125_000, S.step3]
  ];
}

export function sisterPlanComparison(S) {
  return [
    ['提示条数', 413, S.wakes],
    ['总字', 555_526, S.chars],
    ['【妹妹此刻】出现', 258, S.sectionsIn.sibling || 0],
    ['  字', 38_332, S.sectionsChars.sibling || 0],
    ['「想知道她怎么想」可省', 8500, S.saved.sibRoad || 0],
    ['只发变了的（上限）', 15_000, S.saved.sibParts || 0],
    ['「不再是这样了」可省', 2084, S.saved.nowRemoved || 0]
  ];
}

const renderCompare = (rows) => rows.map(([name, plan, got]) => `  ${name.padEnd(24, '　')} 方案 ${String(plan).padStart(9)}   这次 ${String(got ?? 0).padStart(9)}`).join('\n');

function argOf(name, dflt = null) {
  const i = process.argv.indexOf(`--${name}`);

  return i === -1 ? dflt : process.argv[i + 1];
}

async function main() {
  const samples = Number(argOf('samples', 8));
  const out = [];

  if (process.argv.includes('--replay')) {
    const hours = Number(argOf('hours', 48));
    const until = Number(argOf('until', Date.now()));
    const wakesFile = argOf('wakes-file');
    const fishRows = wakesFile
      ? fs.readFileSync(wakesFile, 'utf8').trim().split('\n').map((l) => JSON.parse(l))
      : await collectFishRows({ hours, until });
    const fish = replayFish(fishRows, { kindOf: placeClassifier() });
    const F = summarize(fish);
    const relayV = ownerVisitStats(fish, { universe: 'relay' });

    out.push(renderSummary(F, { title: `妹妹回放（${wakesFile ? '抽好的那份' : `最近 ${hours} 小时`}）`, samples, relayUniverse: relayV, replay: true }));
    out.push('', '【跟方案对一下：妹妹】', renderCompare(planComparison(F, relayV)));

    const { rows, since } = collectSisterRows({ hours, until, since: Number(argOf('sister-since', 0)) });
    const sisterRecs = replaySister(rows);
    const Z = summarize(sisterRecs);

    out.push('', renderSummary(Z, { title: `姐姐回放（从 ${since ? bjFormat(since, 'MM-DD HH:mm') : '头'} 起，${rows.length > 0 ? ((rows.at(-1).at - rows[0].at) / 3600e3).toFixed(1) : 0} 小时）`, samples: 0 }));
    out.push('', '【跟方案对一下：姐姐】', renderCompare(sisterPlanComparison(Z)));
  } else {
    const days = Number(argOf('days', 0));
    const sinceAt = days > 0 ? Date.now() - days * 86_400e3 : 0;

    for (const [who, name] of [['fish', '妹妹'], ['sister', '姐姐']]) {
      const f = path.join(ROOT, 'logs', `elsewhere-shadow-${who}.jsonl`);
      const recs = readShadowLog(f, { sinceAt });

      if (recs.length === 0) { out.push(`━━ ${name} ━━`, `  ${path.basename(f)} 还没有记录（桥接 / 姐姐重启之后才开始记）`, ''); continue; }

      const first = recs[0].at, last = recs.at(-1).at;

      out.push(renderSummary(summarize(recs), { title: `${name}（${bjFormat(first, 'MM-DD HH:mm')} ～ ${bjFormat(last, 'MM-DD HH:mm')}，${((last - first) / 86_400e3).toFixed(1)} 天）`, samples }), '');
    }
  }

  console.log(out.join('\n'));
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) await main();
