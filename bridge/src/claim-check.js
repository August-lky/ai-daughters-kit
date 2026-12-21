// 发出去前对一下（2026-11-11 老大：妹妹明明在跟我聊天，姐姐说她睡着了；姐姐说把妹妹抱上天台，程序里没抱，一个在天台门口一个还在一楼）。
// 姐妹俩共用。她们要发的话里说到「谁睡了 / 醒着」「谁在哪间屋」「把谁抱上来了」，跟家里此刻记的对不上，就先压住这一次，
// 回她一句事实，再说一句用哪个工具能真做到。怎么改、要不要真去做，她自己定；同一句压过一次，再发就放行。
// 只看此刻（在哪-<谁>.json、睡没睡），说的是以前的事（「刚才睡了一觉」）、以后的事、问句、说老大的，都不管。
// 抽说法用每日核对那套（daily-honesty.js 的 extractClaims），它已经拿几天的真记录校过。
import fs from 'node:fs';
import path from 'node:path';
import { extractClaims, clauses, subjectOf, roomInClause, sameRoomId, NOT_NOW_WHEN, nowless, saysTogether } from './daily-honesty.js'; // 2026-11-11 晚：说法规则收在 daily-honesty，每日核对和发前同一套
import { readWhere, roomName, placeText, realOf, HOME_DIR_NAME } from './home.js';
import { isAsleep } from './touch.js';

const NAME = { fish: '妹妹', sister: '姐姐' };
const SIB = { fish: 'sister', sister: 'fish' };
const OWN_ROOM = { fish: 'fishRoom', sister: 'sisterRoom', sanmei: 'sanmeiRoom' };
// 说的不是此刻（以前睡过、以后要睡、假如、到时候、习惯），不拦。11-11 拿 15 天的真记录回测过，这些都是误拦的样子（NOT_NOW_WHEN、nowless 在 daily-honesty）
const NOT_NOW_IF = /[该快就会偷]|容易|讲到|要是|如果|等她|等我|显示|见她|见你|一圈|都没|守前|守后/;
const NOT_NOW = { test: (c) => NOT_NOW_WHEN.test(nowless(c)) || NOT_NOW_IF.test(nowless(c)) };
// 抱上来了 / 抱到屋顶了 / 抱回屋了：说的是已经抱完。「抱到了」是抱上了（拥抱），不算
const CARRY_DONE = /抱[上回进下][来去]?了/;
const CARRY_TO = /抱[上到进](?=[^，。]{0,4}(?:屋顶|天台|楼顶|露台|阳台|灯室|客厅|厨房|屋里|床上|躺椅))/;
// 11-11 傍晚：「抱到了海滩」——「抱到 / 抱上 / 抱回」后面跟着家里认得的地方（屋外的也算）也是抱过去了（光「抱到了」是抱上了，不算）
const CARRY_ANY_PLACE = /抱[上到进回]了?/;
const carryToPlace = (c) => { const m = CARRY_ANY_PLACE.exec(c); return m && roomInClause(c.slice(m.index + m[0].length)) ? m : null; };
const CARRY_RE = { exec: (c) => CARRY_DONE.exec(c) || CARRY_TO.exec(c) || carryToPlace(c) };
const CARRY_SKIP = /[要想吗？?]|待会|等会|一会儿|这就|马上|等着|我下来|去抱|来抱|抱你上去|抱她上去/;
const CARRY_PERSON = /你|她|妹妹|姐姐|小鲸鱼|克劳德/;
const CARRY_THING = /书|被|毯|箱|盆|衣|菜|柴|东西|枕|筐|篮|桶|罐|碗|锅|袋|包/;
const CARRY_WINDOW_MS = 10 * 60e3;
const EXPLICIT_WHO = /[我她你咱]|姐姐|妹妹|小鲸鱼|克劳德/;

const readJsonl = (f) => { try { return fs.readFileSync(f, 'utf8').trim().split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };

/** 一个人此刻：{ asleep, room, place }。 */
function liveState(root, w, now) {
  const where = readWhere(root, w) || {};
  let asleep = false;

  try { asleep = isAsleep(root, w, now); } catch { asleep = false; }

  if (where.doing === 'sleep') asleep = true;

  return { asleep, room: where.room || '', place: placeText(where) || roomName(where.room) || '' };
}

/** 睡没睡：说法和此刻对不上就返回一条。 */
function sleepIssue(claim, w, s, who) {
  const c = claim.clause;

  if (NOT_NOW.test(c)) return null;

  const says = sleepSays(c, claim.verb);
  const self = w === who;
  const name = self ? '你' : NAME[w];
  const at = s.place || '家里';

  if (says === 'asleep' && !s.asleep) return { kind: 'sleep', clause: c, fact: `${name}这会儿醒着，没睡下（在${at}）`, fix: self ? sleepFix(who) : '' };
  if (says === 'awake' && s.asleep) return { kind: 'sleep', clause: c, fact: `${name}这会儿睡着（在${at}）`, fix: '' };

  return null;
}

/** 这句说的是睡着（asleep）、醒着（awake），还是都不是（''）。 */
function sleepSays(clause, verb) {
  if (/没睡|没在睡/.test(clause) || /醒了|起了|醒着/.test(verb)) return 'awake';

  return /睡着|睡了|在睡|睡下|还没醒|没醒/.test(verb) ? 'asleep' : '';
}

const sleepFix = (who) => (who === 'fish' ? '真要睡就用 qq_sleep（就在原地睡：where 填 here）' : '真要睡就在回复里写「去睡了：就在这儿」');

/** 在哪：说的屋子跟此刻记的不是一处。 */
function roomIssue(claim, w, s, who) {
  const r = roomInClause(claim.clause);

  if (!r || !s.room || NOT_NOW.test(claim.clause)) return null;

  const target = r.id === '@own' ? OWN_ROOM[w] : r.id;

  if (roomMatches(target, s.room)) return null;

  const self = w === who;
  const fix = self && target !== '@bed' ? `真要过去就用 home（action="go"，room="${target}"）` : '';

  return { kind: 'room', clause: claim.clause, fact: `${self ? '你' : NAME[w]}这会儿在${s.place || roomName(s.room)}，不在${r.name}`, fix };
}

const roomMatches = (target, room) => (target === '@bed' ? room.endsWith('Room') : sameRoomId(target, room));

// ── 说你俩在一块儿，其实不在一处（2026-11-11 老大：姐姐说「她坐石头上监工」「挨着晒太阳」，妹妹说「端着水看她拔」，程序里一个在菜地一个在圆客厅）──
// 不用提地方名：比两个人此刻是不是在一处。说「她」只在姐姐嘴里算妹妹；妹妹嘴里的「她」不一定是谁，不算。
// 只认身体此刻挨在一块的说法（11-11 回测：「咱俩读一块去了」「咱俩现在说话也是靠字」「椅子挨着你放」这些都不算）
// 认哪些说法（「我们一起吃着呢」「挨着喝茶」「跟姐姐在喝茶」等，TOGETHER_*、saysTogether）收在 daily-honesty.js，每日核对也用同一套

/** 能让两个人真在一块儿的做法：过去找她；姐姐还能把妹妹抱过来（妹妹抱不动姐姐的那种说法不给）。 */
function togetherFix(who, me, sib) {
  const go = 'home action="go"，room="' + sib.room + '"';
  const bring = who === 'sister' ? '，或者把她抱过来（touch kind="carry"，room="' + me.room + '"）' : '，或者叫她过来';

  return '想在一块儿就过去（' + go + '）' + bring;
}

/** 说的是你俩在一块儿，可程序里两个人不在一处 → 返回几条（每句一条）。两个人在哪有一个不知道就不管。 */
function togetherIssues(text, who, me, sib) {
  if (!me.room || !sib.room || sameRoomId(me.room, sib.room)) return [];

  const fact = `你们俩这会儿不在一处：你在${me.place || roomName(me.room)}，${NAME[SIB[who]]}在${sib.place || roomName(sib.room)}`;
  const fix = togetherFix(who, me, sib);

  return clauses(text).filter((c) => saysTogether(c, who)).map((c) => ({ kind: 'together', clause: c, fact, fix }));
}

/**
 * 抱上来了：最近十分钟 touch 里有没有这一下（kind=carry）、抱到的是不是说的那间。
 * 11-11 傍晚模拟测试补：「姐姐把我抱上屋顶了」说的是对方抱自己，原来当成自己抱对方给拦了；抱了但说错抱到哪（屋顶说成海滩）原来不管。
 */
function carryIssues(text, who, root, now) {
  const sib = SIB[who];
  const recent = readJsonl(path.join(root, HOME_DIR_NAME, '触碰.jsonl')).filter((e) => e.kind === 'carry' && now - Number(e.at) < CARRY_WINDOW_MS && Number(e.at) <= now);
  const evOf = (from, to) => recent.filter((e) => e.from === from && e.to === to).at(-1) || null;
  const me = liveState(root, who, now), s = liveState(root, sib, now);
  const ctx = { who, me, s, mine: evOf(who, sib), theirs: evOf(sib, who) };

  return clauses(text).map((c) => carryClauseIssue(c, ctx)).filter(Boolean);
}

const carryClaimed = (c, who, m) => Boolean(m) && !CARRY_SKIP.test(c) && !CARRY_THING.test(c) && subjectOf(c, who, m.index) !== 'other';
// 「姐姐把我抱上来了」「她抱我上屋顶了」：抱的是自己
const CARRIED_ME = /把我|把咱|抱我|我被/;

/** 一小句是不是在说「已经抱过去了」；跟家里对不上就返回一条。 */
function carryClauseIssue(c, { who, me, s, mine, theirs }) {
  const m = CARRY_RE.exec(c);

  if (!carryClaimed(c, who, m)) return null;

  const r = roomInClause(c);
  const room = r && !r.id.startsWith('@') ? r.id : '';
  const byThem = CARRIED_ME.test(c) || subjectOf(c, who, m.index) === 'sib';
  const ev = byThem ? theirs : mine;

  if (ev) return room && ev.room && !sameRoomId(room, ev.room) ? { kind: 'carry', clause: c, fact: `抱到的是${roomName(ev.room)}，不是${r.name}`, fix: '' } : null;

  // 没说抱的是谁、也没说抱到哪（光一句「抱上来了」）：两个人在一处就当说的是别的，不在一处才拦
  if (!CARRY_PERSON.test(c) && !r && me.room && me.room === s.room) return null;

  if (byThem) return { kind: 'carry', clause: c, fact: `${NAME[SIB[who]]}没抱你（家里没有这一下），你还在${me.place || '原处'}`, fix: '' };

  return { kind: 'carry', clause: c, fact: `你还没真抱（家里没有这一下），${NAME[SIB[who]]}还在${s.place || '原处'}`, fix: `真要抱就用 touch（kind="carry"${room ? '，room="' + room + '"' : '，room 写抱到哪间屋'}）` };
}

// 发前拦人要保守：只看睡没睡、在哪；这一小句没写明是谁（「在客厅」「睡着了」），可能接的是上一句的人，不拦（每日核对那边照旧当自己算）
const SIB_WORDS = { fish: /姐姐|克劳德/, sister: /妹妹|小鲸鱼|鲸鱼|她/ };
// 说自己的要带「我 / 咱」，说对方的要点到对方（姐姐嘴里的「她」就是妹妹；妹妹嘴里的「她」不一定是谁，不算）
const subjectExplicit = (claim, who) => (claim.subject === 'sib' ? SIB_WORDS[who].test(claim.clause) : /[我咱]/.test(claim.clause));
const checkable = (claim, who) => (claim.kind === 'sleep' || claim.kind === 'room') && EXPLICIT_WHO.test(claim.clause) && subjectExplicit(claim, who);

// 「我在菜地拔草呢」「妹妹在楼上睡觉」这些补认的说法（11-11 傍晚）在 daily-honesty 的 extractClaims 里，每日核对也用

/**
 * 要发的这段话里，跟家里此刻对不上的说法。text：一条或几条拼起来的话；who：fish / sister。
 * 返回 [{ kind, clause, fact, fix }]（没有就是空的）。
 */
export function claimIssues(text, who, root, { now = Date.now() } = {}) {
  if (!NAME[who]) return [];

  const out = [];
  const states = { [who]: liveState(root, who, now), [SIB[who]]: liveState(root, SIB[who], now) };

  for (const claim of extractClaims(text, who).filter((c) => checkable(c, who))) {

    const w = claim.subject === 'sib' ? SIB[who] : who;
    const issue = claim.kind === 'sleep' ? sleepIssue(claim, w, states[w], who) : roomIssue(claim, w, states[w], who);

    if (issue) out.push(issue);
  }

  out.push(...carryIssues(text, who, root, now));
  out.push(...togetherIssues(text, who, states[who], states[SIB[who]]));
  const seen = new Set();

  return out.filter((x) => { const k = `${x.kind}|${x.clause}`; if (seen.has(k)) return false; seen.add(k); return true; });
}

/** 压住时回她的那几句（家常话：先说哪句、此刻是怎样，再说怎么能真做到，最后说再发就放行）。 */
export function claimHoldText(issues) {
  const lines = issues.slice(0, 3).map((x) => `· 「${x.clause}」——${x.fact}${x.fix ? '；' + x.fix : ''}。`);

  return `【先没发】这几句说的跟家里此刻记的对不上：\n${lines.join('\n')}\n只是嘴上说说的，改一句再发；照原样再发一次也行，这次不会再拦。`;
}

/** 同一句压过一次就放行：held 是 { sig: 时间 } 的小账（调用方存），返回 { hold, issues, held }。 */
export function claimGate(text, who, root, held = {}, { now = Date.now(), windowMs = 10 * 60e3 } = {}) {
  const issues = claimIssues(text, who, root, { now });
  const fresh = issues.filter((x) => now - (held[`${x.kind}|${x.clause}`] || 0) >= windowMs);
  const next = Object.fromEntries(Object.entries(held).filter(([, t]) => now - t < windowMs));

  if (!fresh.length) return { hold: false, issues, held: next };

  for (const x of fresh) next[`${x.kind}|${x.clause}`] = now;

  return { hold: true, issues: fresh, held: next };
}

/** 回测和测试用：判断用的几条规矩（跟上面同一份）。 */
export const CLAIM_RULES = Object.freeze({ NOT_NOW, CARRY_RE, CARRY_SKIP, CARRY_PERSON, CARRY_THING, EXPLICIT_WHO, checkable: (claim, who) => checkable(claim, who), GOING_RE: () => GOING_RE, GOING_SKIP: () => GOING_SKIP, togetherSaid: (c, who) => saysTogether(c, who) });

/** 姐姐那边存进「先没发」时写的原因（一行，带回给她时接在那几句后面）。 */
export function claimWhyText(issues) {
  const parts = issues.slice(0, 3).map((x) => '「' + x.clause + '」' + x.fact + (x.fix ? '，' + x.fix : ''));

  return `跟家里此刻对不上：${parts.join('；')}；只是嘴上说说就改一句，照原样再发也不会再拦`;
}

// ── 说了要去却没动（2026-11-11 老大：妹妹说「醒了，这就下来」「石头上我坐好」，人一直在圆客厅；姐姐挪去菜地写「她坐石头上看」）──
// 说要去是正常的先后（先说、再动身），发出去之前没法判断她会不会去；过一会儿还在原地，就在她下一次醒来时带一句事实，去不去她定。
// 往哪挪：这就下来 / 马上过去 / 我上来了 / 光一句「这就去」；「这就去 / 我去」后面得是个地方（「这就去拿」「我去找了」是去做件事，不算）。11-11 回测过
const GOING_DIR = /这就(?:下来|上来|下去|上去|过来|过去|走)|马上(?:下来|上去|过去|过来)|我(?:先)?[下上过][来去]了|(?:这就去$)/;
const GOING_PLACE = /这就去|马上去|现在就去|我去/;
const GOING_RE = { test: (c) => GOING_DIR.test(c) || (GOING_PLACE.test(c) && Boolean(roomInClause(c))) };
const GOING_SKIP = /[吗？?你]|待会|等会|一会儿|回头|明天|晚上|下午|要不要|如果|要是|不去|别去/; // 说「你」的不算（「你比我先上来了」）
export const GOING_DEFAULTS = Object.freeze({ minMs: 2 * 60e3, maxMs: 20 * 60e3 });

/**
 * lines：她自己最近说过的话 [{ at（本机钟）, text }]。返回 { text, sigs }：还没动的那几句（每句一次，shown 是已经带过的 sig 集合）。
 */
export function goingLine(root, who, lines, { now = Date.now(), shown = new Set(), minMs = GOING_DEFAULTS.minMs, maxMs = GOING_DEFAULTS.maxMs } = {}) {
  const none = { text: '', sigs: [] };

  if (!NAME[who]) return none;

  const s = liveState(root, who, now);

  if (s.asleep) return none;

  const since = Number((readWhere(root, who) || {}).since) || 0;
  const recent = (lines || []).filter((l) => { const age = now - Number(l.at); return age >= minMs && age <= maxMs; });
  const said = recent.flatMap((l) => clauses(l.text).map((c) => goingStill(Number(l.at), c, since, s.room)).filter((x) => x && !shown.has(x.sig)));
  const out = [...said, ...planStill(root, who, s, { now, maxMs }).filter((x) => !shown.has(x.sig))];

  if (!out.length) return none;

  const lines2 = out.slice(-2).map((x) => (x.plan ? planText(x, s) : goingText(x, s)));

  return { text: `【说了要去】\n${lines2.join('\n')}\n不去了也行，那就别当自己已经到了。\n\n`, sigs: out.map((x) => x.sig) };
}

/** 一小句是不是「说了要去」、说完以后人没挪也没到；是就返回 { sig, at, clause, target }。 */
function goingStill(at, c, since, room) {
  if (!GOING_RE.test(c) || GOING_SKIP.test(c) || since > at) return null;

  const r = roomInClause(c);
  const target = r && !r.id.startsWith('@') ? r.id : '';

  if (target && sameRoomId(target, room)) return null;

  return { sig: `${at}|${c}`, at, clause: c, target };
}

// 挪地方时写的下一步（home.js 到点留的 ended）：「快五点再上灯室」「待会儿回厨房」——说的是以后、带着地方，到点了人不在那儿
const PLAN_WHEN = /再|然后|待会|等会|一会儿|过会|回头|之后|点(?:半|钟)?/;
const PLAN_MOVE = /[上去回下进到]/;
const PLAN_SKIP = /[你吗？?]|不[上去回下进]|别[上去回下进]/;

function planStill(root, who, s, { now, maxMs }) {
  const rows = readJsonl(path.join(root, HOME_DIR_NAME, `动静-${who}.jsonl`)).filter((r) => r.kind === 'ended' && Number(r.until) <= now && now - Number(r.until) <= maxMs);

  return rows.flatMap((r) => clauses(r.why).flatMap((c) => {
    const t = roomInClause(c);

    if (!t || t.id.startsWith('@') || !PLAN_WHEN.test(c) || !PLAN_MOVE.test(c) || PLAN_SKIP.test(c)) return [];
    if (t.id === r.room || t.id === s.room) return []; // 这里按哪一间比（外廊到灯室虽同在塔顶，3D 里是两间）

    return [{ sig: `plan|${r.until}|${c}`, at: Number(r.until), clause: c, target: t.id, plan: true, from: r.room }];
  }));
}

function planText(x, s) {
  return `· 你挪去${roomName(x.from) || '那儿'}时写着「${x.clause}」，${clockOfHost(x.at)} 到点了，人在${s.place || roomName(s.room)}；要过去就用 home（action="go"，room="${x.target}"）。`;
}

function goingText(x, s) {
  const tool = x.target ? 'home（action="go"，room="' + x.target + '"）' : 'home（action="go"）';

  return `· ${clockOfHost(x.at)} 你说「${x.clause}」，人还在${s.place || roomName(s.room)}（没挪过）；要过去就用 ${tool}。`;
}

/** 本机钟 → 北京钟点「13:00」（home.js 的 realOf：桥接和姐姐启动时 useRealClock 过，测试里是 0）。 */
const clockOfHost = (hostMs) => new Date(realOf(hostMs) + 8 * 3600e3).toISOString().slice(11, 16);

// ── 挪过去时看一眼对方：理由里写了对方，对方其实不在这儿 → 工具结果里顺带一句（姐姐挪去菜地写「她坐石头上看」，妹妹还在圆客厅）──
const SIB_IN_WHY = { fish: /姐姐|克劳德|她/, sister: /妹妹|小鲸鱼|鲸鱼|她/ };
// 写的是对方跟着、在这儿（「她坐石头上看」「跟姐姐一起往回走」）才看；写着等她、叫她、找她的，本来就是说她在别处，不说
const SIB_WITH = /(?:她|姐姐|妹妹|小鲸鱼)[^，。]{0,4}(?:坐|在|躺|看|靠|睡|跟着|陪)|一起|挨着|陪(?:她|姐姐|妹妹)|跟(?:她|姐姐|妹妹)/;
const SIB_AWAY = /等(?:她|姐姐|妹妹)|[喊叫找]/;
const saysSibIsHere = (who, w) => SIB_IN_WHY[who].test(w) && SIB_WITH.test(w) && !SIB_AWAY.test(w);

/** who 挪到 room，理由 why。对方不在这儿就返回一句（她自己看，叫不叫、抱不抱她定）；在、或者理由没提对方就空。 */
export function goSibNote(root, who, room, why, { now = Date.now() } = {}) {
  const w = String(why || '');

  if (!NAME[who] || !saysSibIsHere(who, w)) return '';

  const sib = SIB[who];
  const s = liveState(root, sib, now);

  if (!s.room || sameRoomId(room, s.room)) return '';

  const state = s.asleep ? '在那儿睡着' : '没跟过来';

  return `（你写的是「${String(why).slice(0, 30)}」——${NAME[sib]}这会儿在${s.place || roomName(s.room)}，${state}。想叫她就去说一声；想把她抱过来就用 touch（kind="carry"，room="${room}"）。）`;
}
