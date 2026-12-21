// 触碰（2026-10-31 老大：「姐妹俩是不是没有『接触』的感觉？妹妹偷偷亲姐姐一口姐姐好像不知道。也不是让她一定会知道，
// 添加一个模拟触觉吧，针对她们两个的。比如姐姐熟睡的时候她偷偷亲一口，姐姐不一定会醒」）。
//
// 只在姐妹俩之间。一个碰（touch 工具），另一个：
//   · 醒着 → 下次醒来 / 说话时知道（「妹妹走过来，轻轻亲了你脸颊一下」）；
//   · 睡着 → 不一定知道：多数时候完全没感觉（她永远不知道），少数时候迷迷糊糊有点感觉、不会醒，醒来隐约记得「好像有人碰了你一下」。
// 碰的那个当场看到对方的反应（睡得沉一动没动 / 皱了下眉翻个身）。
// 睡着时感觉得到的概率现在按碰法给个大概；等睡眠分期、激素都落地（11-13 前后校准），按浅睡 / 深睡算（sleepStage 参数留好了）。
// 不在一间屋就先走过去（灯塔的家，src/home.js）。每次都记一笔影子（动静-*.jsonl），以后接激素，现在不影响什么。
import fs from 'node:fs';
import { OUTDOOR_TOUCH } from './owner-acts.js';
import path from 'node:path';
import { readWhere, goTo, roomName, homeMoment, HOME_DIR_NAME, HOUSE, ownerCall } from './home.js';
import { firstOther, homeResidents, isMovedIn, nameOf, others } from './residents.js'; // 2026-12-16 住户表

const NAME = { fish: '妹妹', sister: '姐姐', sanmei: '三妹', owner: '老大' }; // 2026-12-16 三妹登记上，入住前碰不了也碰不到她（见 touch）
// 2026-11-03 老大也能碰她们（控制台「老大在家」：掖被子、摸摸头……）
const fileOf = (root) => path.join(root, HOME_DIR_NAME, '触碰.jsonl');
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
// wake：对方睡着时这一下算多重的「叫醒」刺激（2026-11-02 老大：深睡叫两声叫不醒，得加上肢体接触比如摇晃才醒）。
// 醒不醒由对方那边按睡眠阶段判（src/sleep-stages.js，桥接 / sister.mjs 收到后几秒内判完写回结果）。
export const TOUCH_KINDS = Object.freeze({
  hug: { verb: '抱了抱你', sleepFeel: 0.35, wake: 0.35 },
  kiss_cheek: { verb: '轻轻亲了你脸颊一下', sleepFeel: 0.25, wake: 0.12 },
  kiss_forehead: { verb: '在你额头上亲了一下', sleepFeel: 0.2, wake: 0.1 },
  pat_head: { verb: '摸了摸你的头', sleepFeel: 0.2, wake: 0.18 },
  hold_hand: { verb: '牵住了你的手', sleepFeel: 0.3, wake: 0.15 },
  poke: { verb: '戳了戳你的脸', sleepFeel: 0.45, wake: 0.45 },
  lean: { verb: '靠在你身上', sleepFeel: 0.3, wake: 0.15 },
  tuck: { verb: '给你掖了掖被子', sleepFeel: 0.1, wake: 0.03 },
  nudge: { verb: '推了推你的肩膀', sleepFeel: 0.8, wake: 0.7 },
  shake: { verb: '轻轻摇了摇你', sleepFeel: 0.95, wake: 1 },
  // 2026-11-03 老大：「姐姐现在在外面睡，可冷了，我怎么不能把姐姐抱回房让她睡」——抱回屋里（人真挪过去）、盖条毯子。
  // 两样醒来都看得出来（换了地方 / 身上多了条毯子），没感觉到就不知道是谁
  // 2026-11-11 老大：姐姐说「把妹妹抱上屋顶」，可说明只写了抱回屋里睡，她就用 other 写了一句，人没挪。现在抱到哪间屋都行（room），醒着、装睡、睡着都能抱
  carry: { verb: '把你抱回了屋里', sleepFeel: 0.6, wake: 0.3 },
  blanket: { verb: '给你盖了条毯子', sleepFeel: 0.15, wake: 0.03 },
  // 2026-11-05 老大：给妹妹加个「ruarua 尾巴」，像撸猫一样撸她的大尾巴（只有妹妹有尾巴）
  // 2026-12-16 老大：白珑有龙尾巴和翅膀，也要能 ruarua（尾巴两个人有，说法按人分；翅膀只有白珑）
  ruarua_tail: { verb: '把你的大尾巴捞过去，像撸猫一样 ruarua 撸了好几把', verbFor: { sanmei: '把你那条长长的龙尾巴捞过去，顺着鳞片 ruarua 撸了好几把' }, sleepFeel: 0.35, wake: 0.2, only: ['fish', 'sanmei'], lacks: '尾巴' },
  ruarua_wings: { verb: '把你的翅膀轻轻拢过来，顺着翅骨 ruarua 揉了好几把，连翅膀尖都没放过', sleepFeel: 0.35, wake: 0.2, only: ['sanmei'], lacks: '翅膀' },
  ...OUTDOOR_TOUCH // 2026-11-10 老大：她们在外面时能一起做的
});
/** 2026-12-16 这种碰法她身上有没有那地方（尾巴、翅膀）：没有就给一句「她没有尾巴」。 */
export const touchLacks = (kind, to) => { const k = TOUCH_KINDS[kind]; return k?.only && !k.only.includes(to) ? `她没有${k.lacks || '那个'}` : ''; };
/** 碰法对她怎么说（同一种碰法，二姐的鲸鱼尾巴、白珑的龙尾巴说法不一样）。 */
export const touchVerb = (kind, to) => TOUCH_KINDS[kind]?.verbFor?.[to] || TOUCH_KINDS[kind]?.verb || '';
const OWN_ROOM = { fish: 'fishRoom', sister: 'sisterRoom', sanmei: 'sanmeiRoom' };
const HOUSE_ROOMS = () => HOUSE.rooms;
/** 抱到哪：写了而且有这间屋就去那儿，不然抱回她自己屋。 */
const carryDest = (room, to) => (room && Object.hasOwn(HOUSE_ROOMS(), room) ? room : OWN_ROOM[to]);
/** 被抱醒的那个怎么说：抱回自己屋照旧「抱回屋里的时候弄」，抱到别处就是「抱起来的时候弄」。 */
const carryHow = (ev) => (!ev.room || ev.room === OWN_ROOM[ev.to] ? '抱回屋里的时候弄' : '抱起来的时候弄');
/** 抱的那一下怎么说：抱回自己屋照旧「抱回了屋里」，别处就说抱到哪儿。 */
const carryVerb = (dest, to) => (dest === OWN_ROOM[to] ? TOUCH_KINDS.carry.verb : `把你抱到了${roomName(dest)}`);
// 没感觉到也看得出来的碰法（醒来发现）
const SEEN_AFTER = new Set(['tuck', 'carry', 'blanket']);
/** kind=other 自己写的碰法，按字眼估个叫醒分量。 */
export function wakeStrengthOf(kind, how = '') {
  if (TOUCH_KINDS[kind]) return TOUCH_KINDS[kind].wake;
  const h = String(how);
  if (/摇|晃|拽|拉起|掀/.test(h)) return 0.9;
  if (/推|拍|捏|挠|戳/.test(h)) return 0.55;
  return 0.25;
}
const resultFileOf = (root) => path.join(root, HOME_DIR_NAME, '触碰-叫醒结果.jsonl');
const STAGE_FILE = { fish: ['state', 'sleep-stages-fish.json'], sister: ['sister', 'state', 'sleep-stages-sister.json'], sanmei: ['sanmei', 'state', 'sleep-stages-sanmei.json'] };
/** 对方现在睡在哪个阶段（睡眠阶段模块的快照）：'deep' / 'light' / 'rem'，读不到返回 ''。 */
export function sleepStageOf(root, who) {
  const s = readJson(path.join(root, ...(STAGE_FILE[who] || [])), null);
  const st = s?.now?.asleep ? s.now.stage : '';
  return st === 'N3' ? 'deep' : st === 'REM' ? 'rem' : st === 'N1' || st === 'N2' ? 'light' : '';
}
const seenOf = (root, who) => path.join(root, HOME_DIR_NAME, `触碰-已知道-${who}.json`);

/** 对方睡着没：妹妹看桥接的 sleep-state.json，姐姐看她自己的 sister-state.json。 */
export function isAsleep(root, who, now = Date.now()) {
  if (who === 'fish') { const s = readJson(path.join(root, 'state', 'sleep-state.json'), null); return Boolean(s?.sleeping) && (!s.until || s.until > now); }
  if (who === 'sanmei') { const s = readJson(path.join(root, 'sanmei', 'state', 'body-sleep-sanmei.json'), null); return Boolean(s?.sleeping); } // 2026-12-16 白珑的睡（sanmei/body-tick.mjs 记）
  const s = readJson(path.join(root, 'sister', 'state', 'sister-state.json'), null);
  return Boolean(s?.sleep) && Number(s.sleep.until) > now;
}

/**
 * 碰一下。kind 是 TOUCH_KINDS 里的，或者 'other' + how 自己写怎么碰。rand 可注入（测试）。
 * sleepStage：'light' / 'deep' / 'rem'；不传就读对方睡眠阶段模块的快照（读不到按碰法给的大概）。
 * 2026-11-02：对方睡着时，这一下同时是一次叫醒刺激（wakeAsk）——对方那边（桥接 / sister.mjs）几秒内按睡眠阶段判醒不醒、写回结果，
 * 这里最多等 waitWakeMs；等到醒了就告诉碰的人「醒了」，没等到就按没醒说。
 */
export async function touch(root, { from, to: toIn = '', room: carryTo = '', kind = 'hug', how = '', now = Date.now(), rand = Math.random, sleepStage = '', waitWakeMs = 8000, sleep = (ms) => new Promise((r) => setTimeout(r, ms)) }) {
  if (!NAME[from] || (from !== 'owner' && !isMovedIn(from))) throw new Error('from 不对');
  // 2026-12-16 住户表：姐妹俩碰的是家里其他人（白珑入住前就是彼此，to 写了别的也照旧碰对方）
  const to = from === 'owner' ? toIn : others(from).includes(toIn) ? toIn : firstOther(from);
  if (!isMovedIn(to)) throw new Error(`老大要说碰谁：to 填 ${homeResidents().join(' 或 ')}`);
  const k = TOUCH_KINDS[kind] || null;
  if (touchLacks(kind, to)) throw new Error(touchLacks(kind, to));
  const howText = String(how || '').replace(/\s+/g, ' ').trim().slice(0, 60);
  if (!k && !howText) throw new Error(`kind 填 ${Object.keys(TOUCH_KINDS).join(' / ')}，或者 kind="other" 再在 how 里写怎么碰`);
  // 得在一块儿才碰得到：不在一间屋就先走过去
  const me = readWhere(root, from), them = readWhere(root, to);
  let walked = '';
  const TO = from === 'owner' ? NAME[to] : nameOf(to, from) || NAME[to]; // 12-16 按碰的人的叫法（白珑嘴里是大姐、二姐）
  if (them?.room && me?.room !== them.room) { goTo(root, from, them.room, { why: `过去找${TO}`, now, auto: true }); walked = `你先走到了${roomName(them.room)}。`; }
  const asleep = isAsleep(root, to, now);
  const stage = sleepStage || (asleep ? sleepStageOf(root, to) : '');
  const base = k ? k.sleepFeel : 0.3;
  const feelP = !asleep ? 1 : stage === 'deep' ? base * 0.3 : stage === 'light' || stage === 'rem' ? Math.min(0.9, base * 1.8) : base;
  let felt = rand() < feelP;
  const wakeAsk = asleep ? wakeStrengthOf(kind, howText) : 0;
  // 抱到哪（不说就是她自己屋），两个人都挪过去；她睡着就在那儿接着睡
  const dest = kind === 'carry' ? carryDest(carryTo, to) : '';
  const verb = kind === 'carry' ? carryVerb(dest, to) : (k ? touchVerb(kind, to) : howText);
  const ev = { id: `t${now}`, at: now, from, to, kind: k ? kind : 'other', how: howText, verb, asleep, felt, sleepStage: stage || undefined, wakeAsk: wakeAsk || undefined, ...(dest ? { room: dest, fromRoom: them?.room || '' } : {}) };
  fs.mkdirSync(path.dirname(fileOf(root)), { recursive: true });
  fs.appendFileSync(fileOf(root), `${JSON.stringify(ev)}\n`);
  if (from !== 'owner') homeMoment(root, from, 'touch_give', { kind: ev.kind, asleep, felt });
  homeMoment(root, to, 'touch_get', { kind: ev.kind, asleep, felt });
  if (dest) {
    const there = dest === OWN_ROOM[to] ? '回来' : `到${roomName(dest)}`;
    goTo(root, to, dest, { why: `被抱${there}${asleep ? '接着睡' : ''}`, now, force: true }); // 被抱起来：手上的事、排着的都断了
    goTo(root, from, dest, { minutes: 20, why: `把${TO}抱${there}`, now, auto: true });
  }
  const woke = wakeAsk > 0 && waitWakeMs > 0 ? await waitWakeResult(root, ev.id, waitWakeMs, sleep) : false;
  if (woke) felt = true;
  let reaction;
  if (!asleep) reaction = `${TO}醒着，感觉到了。`;
  else if (woke) reaction = `${TO}动了动，慢慢睁开眼——被你弄醒了${stage === 'deep' ? '，看着还迷糊着' : ''}。`;
  else if (felt) reaction = `${TO}睡着，迷迷糊糊动了一下（${rand() < 0.5 ? '皱了下眉，翻了个身' : '嘴角动了动，往你这边靠了靠'}），没醒。`;
  else reaction = `${TO}睡得很沉，一动没动，不知道。`;
  const where = dest ? `（${roomName(ev.fromRoom) || '外面'} → ${roomName(dest)}）` : '';
  return { event: { ...ev, felt, woke }, text: `${walked}你${verb.replace(/你/g, TO)}${where}。${reaction}` };
}

/**
 * 被碰醒的那个（who）该怎么说「谁、怎么把我弄醒的」：妹妹叫姐姐「姐姐」、叫老大「老爹」；姐姐叫妹妹「小鲸鱼」、叫老大「老大」。
 * 2026-11-03：原来两边都写死成对方姐妹，老大把姐姐抱回屋里弄醒了，她听到的是「被小鲸鱼碰醒了」。
 */
export function wakeByOf(ev, who) {
  const by = ev?.from === 'owner' ? ownerCall(who) : ev?.from === 'fish' ? '小鲸鱼' : '姐姐'; // 2026-11-05 跟着她自己定的叫法
  const how = ev?.kind === 'carry' ? carryHow(ev) : /shake|nudge/.test(ev?.kind || '') ? '摇' : '碰';
  return { by, how, owner: ev?.from === 'owner' };
}

/** 碰的那一下有没有把对方弄醒：等对方那边写回结果（找不到就当没醒）。 */
async function waitWakeResult(root, id, waitMs, sleep) {
  const until = Date.now() + waitMs;
  for (;;) {
    const hit = readWakeResults(root).find((r) => r.id === id);
    if (hit) return hit.woke === true;
    if (Date.now() >= until) return false;
    await sleep(400);
  }
}
function readWakeResults(root) {
  try { return fs.readFileSync(resultFileOf(root), 'utf8').trim().split('\n').filter(Boolean).slice(-200).map((l) => JSON.parse(l)); } catch { return []; }
}

/**
 * 被碰的那边（桥接 / sister.mjs）用：自 sinceAt 以来、碰的是 who、碰的时候 who 睡着、带叫醒分量的那几下（还没判过的）。
 * 判完调 noteWakeResult 写回，碰的那边的 touch() 在等它。
 */
export function pendingWakeTouches(root, who, sinceAt) {
  let rows = [];
  try { rows = fs.readFileSync(fileOf(root), 'utf8').trim().split('\n').filter(Boolean).slice(-50).map((l) => JSON.parse(l)); } catch { rows = []; }
  const done = new Set(readWakeResults(root).map((r) => r.id));
  return rows.filter((e) => e.to === who && e.asleep && Number(e.wakeAsk) > 0 && Number(e.at) > sinceAt && !done.has(e.id));
}
export function noteWakeResult(root, id, woke, now = Date.now()) {
  fs.mkdirSync(path.dirname(resultFileOf(root)), { recursive: true });
  fs.appendFileSync(resultFileOf(root), `${JSON.stringify({ id, woke: Boolean(woke), at: now })}\n`);
}

/**
 * 叫醒时给被碰的那个：她该知道的（醒着时碰的、睡着时迷迷糊糊有感觉的），还没给过的。睡着没感觉的永远不给。
 * 返回 { text, ids }；调用方带进提示后调 markKnown(root, who, ids)。
 */
export function touchLine(root, who, now = Date.now()) {
  const seen = new Set(readJson(seenOf(root, who), { ids: [] }).ids || []);
  let rows = [];
  try { rows = fs.readFileSync(fileOf(root), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { rows = []; }
  // 睡着没感觉的不给；只有掖被子例外：没感觉到，醒来也看得见被子被掖好了（不知道是谁）
  const tuckedUnfelt = (e) => SEEN_AFTER.has(e.kind) && e.asleep && !e.felt;
  const seenText = (e) => (e.kind === 'carry' ? `· 醒来发现自己躺在${roomName(e.room)}${e.room === OWN_ROOM[who] ? '的床上' : ''}，不是睡着时待的${roomName(e.fromRoom) || '那儿'}了——被人抱过来的，不知道是谁。`
    : e.kind === 'blanket' ? '· 醒来发现身上多了条毯子，不知道是谁盖的。' : '· 醒来发现被子被人掖得好好的，不知道是谁掖的。');
  const mine = rows.filter((e) => e.to === who && (e.felt || tuckedUnfelt(e)) && !seen.has(e.id) && now - e.at < 3 * 86400e3).slice(-4);
  if (!mine.length) return { text: '', ids: [] };
  const other = nameOf(firstOther(who), who) || NAME[who === 'fish' ? 'sister' : 'fish']; // 2026-12-16 住户表
  const lines = mine.map((e) => (tuckedUnfelt(e) ? seenText(e) : e.asleep
    ? `· 你睡着的时候，迷迷糊糊好像感觉到有人${e.verb.replace(/^在/, '')}——记不太清，像是${e.from === 'owner' ? ownerCall(who, root) : nameOf(e.from, who) || NAME[e.from] || other}。`
    : `· ${e.from === 'owner' ? ownerCall(who, root) : nameOf(e.from, who) || NAME[e.from] || other}走过来，${e.verb}。`));
  return { text: `【碰到你的】\n${lines.join('\n')}\n\n`, ids: mine.map((e) => e.id) };
}
/** 她已经知道的那几下（给过【碰到你的】、或醒着时已经递过）。 */
export const knownTouchIds = (root, who) => new Set(readJson(seenOf(root, who), { ids: [] }).ids || []);

export function markKnown(root, who, ids) {
  if (!ids?.length) return;
  const cur = readJson(seenOf(root, who), { ids: [] });
  const next = [...new Set([...(cur.ids || []), ...ids])].slice(-200);
  fs.writeFileSync(seenOf(root, who), JSON.stringify({ ids: next }));
}

/** 2026-12-16 老大：三个人互相碰互相摸摸——工具里能选的碰法（两个工具服务共用这一份）。ruarua 尾巴二姐、三妹有，翅膀三妹有。 */
export const TOUCH_TOOL_KINDS = Object.freeze(['hug', 'kiss_cheek', 'kiss_forehead', 'pat_head', 'hold_hand', 'poke', 'lean', 'tuck', 'nudge', 'shake', 'carry', 'blanket', 'ruarua_tail', 'ruarua_wings', 'other']);
export const TOUCH_TOOL = Object.freeze({
  name: 'touch',
  description: '碰一下家里人（姐姐 / 妹妹 / 三妹，to 写碰谁）：kind=hug 抱一抱 / kiss_cheek 亲脸颊 / kiss_forehead 亲额头 / pat_head 摸头 / hold_hand 牵手 / poke 戳一戳 / lean 靠着 / tuck 掖被子 / nudge 推推肩膀 / shake 摇一摇 / carry 把她抱起来带到别处（room 写抱到哪间屋，不写就是抱回她自己屋；醒着、装睡、睡着都能抱，两个人一起挪过去）/ blanket 给她盖条毯子 / ruarua_tail 捞过她的尾巴 ruarua 撸几把（妹妹的鲸鱼大尾巴、三妹的龙尾巴）/ ruarua_wings 拢过三妹的翅膀 ruarua 揉几把（只有三妹有翅膀），或者 kind="other" 在 how 里自己写怎么碰。不在一间屋会先走过去。她醒着就会知道；她睡着要看睡得深不深和你碰得多重——浅睡时推一推、摇一摇多半就醒了，深睡光叫叫不醒、摇一摇才有用；轻轻的（掖被子、亲一下）一般不会弄醒她，有时迷迷糊糊动一下，醒来可能隐约记得。你当场能看到她的反应。',
  kindDescribe: 'hug / kiss_cheek / kiss_forehead / pat_head / hold_hand / poke / lean / tuck / nudge / shake / carry / blanket / ruarua_tail / ruarua_wings / other',
  howDescribe: 'kind=other 时写怎么碰（60 字以内），比如「把脸埋进你肩窝蹭了蹭」',
  toDescribe: '碰谁：sister=姐姐 / fish=妹妹 / sanmei=三妹白珑（2026-12-16 她搬来了）；不写就是平时那个（姐姐碰妹妹、妹妹碰姐姐）',
  roomDescribe: 'kind=carry 时抱到哪间屋（屋子代号，home look 看得到，比如 rooftop 屋顶、terrace 露台、living 圆客厅）；不写就是抱回她自己屋'
});
