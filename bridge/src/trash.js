// 垃圾和垃圾粉碎机（2026-11-28 老大：「在家外添加一个垃圾粉碎机器，可以用来处理掉扔掉的所有垃圾，她们扔垃圾得出门扔到这儿」）。
// 11-28 第二批（老大）：「收拾好的垃圾弄个垃圾袋放在某处，她们自己决定堆一些再全部拿出门丢，还是有一袋扔一袋；
// 垃圾袋要能放在家里任何位置；垃圾按类型不同或混装可能漏液、发臭」。
//
// · 扔掉的东西进屋里的垃圾桶（厨房一只、卫生间一只），按类分着记：湿（剩菜、果皮、骨头……）、干、可回收（瓶罐纸盒）、有害（电池、过期药）。
//   桶满了不会自己扎袋，满出来就撒在桶边（3D 家里乱）。
// · 扎袋（home action="trash" text「扎起来，放到门厅」）：桶里的扎成一袋，放她说的地方（家里哪儿都行），不说就放桶边。
// · 倒垃圾（text「拿出去扔」「全部扔了」「扔一袋」「把门厅那袋扔了」）：拎着袋子出门走到院子里的垃圾粉碎机，倒进去，机器转几分钟。
//   一趟最多拎三袋；桶里还有没扎的顺手扎上一起拎。手上拎着袋子（手上-<谁>.json，3D 家里拎在手上）。
// · 放久了：湿垃圾多的袋子、桶，放半天以后开始渗水漏液、发臭；湿的和干的、可回收的混装烂得更快。有臭味的屋子身上那句会说。
// 什么时候扎、放哪儿、攒几袋再扔都是她们自己定；这里只记事实。
import fs from 'node:fs';
import path from 'node:path';
import { HOME_DIR_NAME, HOUSE, roomName, goTo, homeMoment, addHomeLineExtra, roomInText } from './home.js';

const FILE = '垃圾.json';
const H = 3600e3;
export const BINS = Object.freeze({ kitchen: '厨房的垃圾桶', bath: '卫生间的垃圾桶' });
const BIN_ROOM = Object.freeze({ kitchen: 'kitchen', bath: 'wc' });
export const SHRED_MIN = 3;
const SHREDDER_ROOM = 'garden', SHREDDER_SPOT = '院子里的垃圾粉碎机旁';
const CARRY_MAX = 3; // 一趟最多拎三袋
export const KINDS = Object.freeze({ wet: '湿垃圾', dry: '干垃圾', recycle: '可回收的', hazard: '有害的' });

const fileOf = (root) => path.join(root, HOME_DIR_NAME, FILE);
const holdFile = (root, who) => path.join(root, HOME_DIR_NAME, `手上-${who}.json`);
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const clamp01 = (v) => Math.max(0, Math.min(1, v));
const emptyKinds = () => ({ wet: 0, dry: 0, recycle: 0, hazard: 0 });

function writeJson(f, j) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(j, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

function load(root) {
  const s = readJson(fileOf(root), {}) || {};
  s.bins ||= {};

  for (const id of Object.keys(BINS)) {
    const b = (s.bins[id] ||= {});
    b.fill = Number(b.fill) || 0;
    b.kinds ||= emptyKinds();
    b.recent ||= [];

    // 老格式（桶边扎好的 bags 是个数）：变成放在桶边的袋子
    if (Number(b.bags) > 0) {
      s.bagList ||= [];

      for (let i = 0; i < b.bags; i++) s.bagList.push({ id: `b${Date.now()}${i}`, room: BIN_ROOM[id], spot: '垃圾桶边', at: Date.now(), by: '', kinds: { ...emptyKinds(), dry: 3 }, n: 3 });
    }

    delete b.bags;
  }

  s.bagList ||= [];
  s.shredder ||= { busyUntil: 0, lastAt: 0, total: 0 };

  return s;
}

/** 一样东西归哪类。 */
export function kindOf(what) {
  const t = String(what || '');

  if (/电池|过期药|药片|药盒|灯泡|温度计|针头|杀虫/.test(t)) return 'hazard';
  if (/瓶|罐|易拉罐|纸箱|纸盒|盒子|快递|报纸|玻璃/.test(t)) return 'recycle';
  if (/剩菜|剩饭|菜|饭|汤|粥|面|果皮|皮|核|骨|鱼|虾|蟹|肉|鸡|鸭|蛋壳|茶叶|茶渣|渣|叶|根|放坏|馊|奶|豆腐|水果|苹果|香蕉|橙|草莓/.test(t)) return 'wet';

  return 'dry';
}

/** 一样东西多占地方（一桶算 1）。 */
function bulkOf(what, qty) {
  const k = kindOf(what);

  if (k === 'wet') return 0.15;
  if (k === 'recycle') return 0.1;

  return Math.min(0.2, 0.05 + 0.01 * (Number(qty) || 0));
}

const total = (k) => Object.values(k || {}).reduce((a, b) => a + (Number(b) || 0), 0);
/** 混装：湿的跟干的 / 可回收的装在一起。 */
const mixedOf = (k) => (Number(k?.wet) || 0) > 0 && ((Number(k?.dry) || 0) + (Number(k?.recycle) || 0)) > 0;

/**
 * 放了多久、装的什么 → 漏液、臭味（0～1）。湿的多、放得久就烂：半天以后开始渗、一天半漏一摊；混装快三成；没湿的不怎么臭。
 * at：这袋（桶）里最早那样扔进来的时候（真实时间）。
 */
export function rotOf(kinds, at, rnow) {
  const n = total(kinds);

  if (n === 0) return { leak: 0, smell: 0, mixed: false };

  const wet = (Number(kinds.wet) || 0) / n, mixed = mixedOf(kinds), k = mixed ? 1.3 : 1;
  const ageH = Math.max(0, rnow - (Number(at) || rnow)) / H;
  const leak = wet > 0 ? clamp01(((ageH - 12) / 36) * wet * k) : 0;
  const smell = clamp01((wet * ageH / 24) * k + (mixed ? 0.1 : 0) + (Number(kinds.hazard) || 0) * 0.02);

  return { leak: Math.round(leak * 1000) / 1000, smell: Math.round(smell * 1000) / 1000, mixed };
}

/** 扔进垃圾桶（bin：kitchen / bath）。返回一句（桶满了 / 满出来了才有话）。 */
export function addTrash(root, bin, what, { qty = 1, now = Date.now() } = {}) {
  try {
    const s = load(root), b = s.bins[bin] || s.bins.kitchen, k = kindOf(what);

    if (total(b.kinds) === 0) b.since = now;

    b.fill += bulkOf(what, qty);
    b.kinds[k] = (b.kinds[k] || 0) + 1;
    b.recent = [...b.recent, { what: String(what || '').slice(0, 30), kind: k, at: now }].slice(-12);
    writeJson(fileOf(root), s);

    if (b.fill >= 1.2) return `${BINS[bin]}满出来了，${KINDS[k]}撒在桶边上。要扎袋子收起来（home action="trash"）。`;
    if (b.fill >= 1) return `${BINS[bin]}满了，再扔就要溢出来，可以扎成一袋（home action="trash"）。`;
  } catch { /* 记不上不影响扔 */ }

  return '';
}

/** 她说的「放哪儿」→ { room, spot }：说了屋名放那间屋（剩下的字是那儿的什么地方），不说放桶边。 */
function placeFrom(text, binId) {
  const t = String(text || '');
  const room = roomInText(t);

  if (!room) return { room: BIN_ROOM[binId], spot: '垃圾桶边' };

  const said = [roomName(room), '客厅', '妹妹屋', '姐姐的屋', '卫生间', '洗衣间', '家政间', '书房', '玄关'].filter((n) => t.includes(n)).sort((a, b) => b.length - a.length)[0] || roomName(room);
  const after = t.slice(t.indexOf(said) + said.length).replace(/^[的里外边旁上，, ]+/, '').replace(/[。，,].*$/, '').slice(0, 12);

  return { room, spot: after || '门边' };
}

/** 扎袋：桶里的扎成一袋放她说的地方。返回 bag 或 null。 */
function tie(s, binId, who, rnow, place) {
  const b = s.bins[binId];

  if (!b || total(b.kinds) === 0) return null;

  const bag = { id: `b${rnow}${binId}`, ...place, at: Number(b.since) || rnow, by: who, kinds: { ...b.kinds }, n: total(b.kinds), from: binId };

  s.bagList.push(bag);
  b.fill = 0; b.kinds = emptyKinds(); b.recent = []; delete b.since;

  return bag;
}

const bagWhere = (g) => `${roomName(g.room)}${g.spot ? `的${g.spot}` : ''}`;
const bagWhat = (g, rnow) => { const r = rotOf(g.kinds, g.at, rnow);

 return `${bagWhere(g)}那袋${r.mixed ? '（湿的干的混在一起）' : ''}${r.leak >= 0.3 ? '，底下渗出一摊水' : ''}${r.smell >= 0.5 ? '，一股馊臭味' : ''}`; };

/**
 * home action="trash"（两边共用）：text 里说扎袋（扎、打包、收拾）就扎袋放她说的地方，说扔（扔、倒、拿出去、丢）就拎出去扔；
 * 扔的时候说「全部 / 都」就都拎（一趟最多三袋），说「一袋」拎最早那袋，说了屋名拎那间屋里的；啥都没说先看看现在怎么样。
 */
export function trashAction(root, who, text = '', { now = Date.now(), skewMs } = {}) {
  const t = String(text || '').trim();
  const rnow = now - (Number.isFinite(Number(skewMs)) ? Number(skewMs) : skewOf(root));

  if (!t || /^看|look/.test(t)) return { ok: true, text: trashLine(root, { rnow, always: true }) };

  const s = load(root);
  const tieOnly = /扎|打包|收拾|装袋|套袋/.test(t) && !/扔|倒|丢|拿出去|拎出去/.test(t);

  if (tieOnly) {
    const which = /卫生间|厕所/.test(t) && !/厨房/.test(t) ? ['bath'] : /厨房/.test(t) && !/卫生间|厕所/.test(t) ? ['kitchen'] : ['kitchen', 'bath'];
    const done = [];

    for (const id of which) {
      const bag = tie(s, id, who, rnow, placeFrom(t.replace(/扎[起好上]?来?|打包|收拾好?|装袋|套袋|放到|放在|拿到|搁到/g, ' '), id));

      if (bag) done.push(`${BINS[id]}里的扎成一袋，放到了${bagWhere(bag)}`);
    }

    if (done.length === 0) return { ok: false, text: '垃圾桶都还空着，没什么要扎的。' };

    writeJson(fileOf(root), s);

    let walk = '';

    try { const first = s.bagList.at(-1); walk = goTo(root, who, first.room, { minutes: 10, why: '扎垃圾袋', now, auto: true, spot: first.spot, busy: 2, busyWhat: '扎垃圾袋' })?.walk || ''; } catch { /* 挪不了就算了 */ }

    setHolding(root, who, { what: '垃圾袋', kind: 'trash', until: Date.now() + 2 * 60e3 });

    return { ok: true, text: `${walk ? `${walk}，` : ''}${done.join('；')}，桶里套上了新袋子。什么时候拎出去扔你自己定（home action="trash" text「拿出去扔」）。` };
  }

  // 扔：挑哪几袋
  const roomHit = roomInText(t);
  let pick = [...s.bagList].sort((a, b) => a.at - b.at);

  if (roomHit) pick = pick.filter((g) => g.room === roomHit);
  if (/一袋|一包/.test(t) && !/全|都/.test(t)) pick = pick.slice(0, 1);

  // 桶里没扎的顺手扎上一起拎（说了「一袋」而且已经有袋子就不扎）
  if (!(roomHit || (/一袋|一包/.test(t) && pick.length > 0))) {
    for (const id of Object.keys(BINS)) {
      if (s.bins[id].fill >= 0.15) { const bag = tie(s, id, who, rnow, { room: BIN_ROOM[id], spot: '垃圾桶边' });

 if (bag) pick.push(bag); }
    }
  }

  if (pick.length === 0) return { ok: false, text: roomHit ? `${roomName(roomHit)}里没有垃圾袋。` : '没有要扔的垃圾，桶都还空着。' };

  const carry = pick.slice(0, CARRY_MAX), left = s.bagList.filter((g) => !carry.includes(g)).length + (pick.length - carry.length > 0 ? 0 : 0);
  let moved = null;

  try { moved = goTo(root, who, SHREDDER_ROOM, { minutes: 15, why: `拎着${carry.length} 袋垃圾出门，扔进院子里的垃圾粉碎机`, now, auto: true, spot: SHREDDER_SPOT, busy: SHRED_MIN + 1, busyWhat: '倒垃圾' }); } catch { /* 挪不了就算了 */ }

  const startAt = Number(moved?.startAt) || now;
  const what = carry.length > 1 ? `${carry.length} 袋垃圾` : '一袋垃圾';
  const smelly = carry.some((g) => rotOf(g.kinds, g.at, rnow).smell >= 0.5), leaky = carry.some((g) => rotOf(g.kinds, g.at, rnow).leak >= 0.3);

  setHolding(root, who, { what, kind: 'trash', n: carry.length, until: startAt + 60e3 });
  s.bagList = s.bagList.filter((g) => !carry.includes(g));
  s.shredder = { busyUntil: startAt + SHRED_MIN * 60e3, lastAt: startAt, total: (Number(s.shredder.total) || 0) + carry.length, lastWho: who };
  writeJson(fileOf(root), s);
  homeMoment(root, who, 'outdoor', { what: 'trash', minutes: 5, level: 0.12 });

  const walk = moved?.walk ? `${moved.walk}，` : '';
  const from = [...new Set(carry.map(bagWhere))].join('、');

  return { ok: true, text: `${walk}从${from}拎起${what}出门${leaky ? '（袋底在滴水，一路滴了几滴）' : ''}${smelly ? '，一股馊臭味' : ''}，走到院子里的垃圾粉碎机旁，掀开盖子倒进去，机器嗡嗡转 ${SHRED_MIN} 分钟就粉碎干净了。${left > 0 ? `家里还剩 ${left} 袋。` : ''}` };
}

/** 旧名字：倒垃圾（全部）。 */
export function takeOutTrash(root, who, { now = Date.now() } = {}) {
  return trashAction(root, who, '全部拿出去扔', { now });
}

function skewOf(root) {
  try { return Number(JSON.parse(fs.readFileSync(path.join(root, 'state', 'clock-skew.json'), 'utf8')).skewMs) || 0; } catch { return 0; }
}

/** 某间屋里的垃圾味（0～1）：这间屋里的袋子、垃圾桶最臭的那个。 */
export function smellIn(root, room, rnow) {
  try {
    const s = load(root);
    const bins = Object.entries(BINS).filter(([id]) => BIN_ROOM[id] === room).map(([id]) => rotOf(s.bins[id].kinds, s.bins[id].since, rnow).smell * 0.8); // 桶有盖，淡一点
    const bags = s.bagList.filter((g) => g.room === room).map((g) => rotOf(g.kinds, g.at, rnow).smell);

    return Math.max(0, ...bins, ...bags);
  } catch { return 0; }
}

/** 桶里、袋子现在怎么样（看家、看厨房时说）。always：没什么也说一句。 */
export function trashLine(root, { rnow = Date.now() - skewOf(root), always = false } = {}) {
  const s = load(root), bits = [];

  for (const [id, name] of Object.entries(BINS)) {
    const b = s.bins[id], r = rotOf(b.kinds, b.since, rnow);

    if (b.fill >= 1.2) bits.push(`${name}满出来了`);
    else if (b.fill >= 0.7) bits.push(`${name}快满了`);
    else if (always && b.fill > 0) bits.push(`${name}里有一点`);

    if (r.smell >= 0.5) bits.push(`${name}有味道了`);
  }

  if (s.bagList.length > 0) bits.push(`扎好还没扔的 ${s.bagList.length} 袋：${s.bagList.map((g) => bagWhat(g, rnow)).join('；')}`);
  if (bits.length === 0) return always ? '垃圾桶都还空着，也没有扎好没扔的袋子。' : '';

  return `${bits.join('；')}。扎袋、放哪儿、什么时候拎出门扔进院子里的垃圾粉碎机，都是你自己定（home action="trash"）。`;
}

/** 手上拿着什么（3D 家里拿在手上）：{ what, kind, items?, until }；until（本机时间）过了就是空手。 */
export function holdingOf(root, who, now = Date.now()) {
  const h = readJson(holdFile(root, who), null);

  return h && Number(h.until) > now ? h : null;
}

/** 拿上一样东西，拿到 until（本机时间）为止。kind 见 HOLD_KINDS。 */
export function setHolding(root, who, { what, kind = 'other', until, items, n }) {
  try { writeJson(holdFile(root, who), { what: String(what || '').slice(0, 30), kind, ...(items ? { items } : {}), ...(n ? { n } : {}), since: Date.now(), until: Number(until) || Date.now() + 5 * 60e3 }); } catch { /* 记不上不影响 */ }
}

/**
 * 2026-11-28 老大「正在切菜手里就拿着刀，做饭就颠锅拿着锅铲」：手上在做的事（在哪的 busy.what、身体核心 acts.doing）→ 手上拿的。
 * 返回 { what, kind, items } 或 null。明着拿的（setHolding）优先，这个只在空手时补。
 */
const ACT_HOLD = [
  [/切|剁|备料|削|刀/, { what: '菜刀', kind: 'knife', items: ['knife'] }],
  [/炒|煎|颠|爆|煸|翻/, { what: '炒锅和锅铲', kind: 'wok', items: ['wok', 'spatula'] }],
  [/煮|炖|熬|焯|烧水|下面/, { what: '汤锅和勺', kind: 'pot', items: ['pot', 'spatula'] }],
  [/搅|打蛋|和面|拌|揉|发面/, { what: '碗和打蛋器', kind: 'bowl', items: ['bowl', 'whisk'] }],
  [/洗碗|刷锅/, { what: '碗和海绵', kind: 'sponge', items: ['dish', 'sponge'] }],
  [/吃饭|吃/, { what: '碗筷', kind: 'chopsticks', items: ['bowl', 'chopsticks'] }],
  [/下午茶/, { what: '茶杯和小点心', kind: 'teacup', items: ['teacup', 'cookie'] }],
  [/喝茶|泡茶|喝/, { what: '茶杯', kind: 'teacup', items: ['teacup'] }],
  [/刷牙/, { what: '牙刷', kind: 'toothbrush', items: ['toothbrush'] }],
  [/吹头|吹头发/, { what: '吹风机', kind: 'hairdryer', items: ['hairdryer'] }],
  [/擦/, { what: '抹布和清洁喷雾', kind: 'rag', items: ['rag', 'spray'] }],
  [/吸尘/, { what: '吸尘器', kind: 'vacuum', items: ['vacuum'] }],
  [/掸/, { what: '鸡毛掸子', kind: 'duster', items: ['duster'] }],
  [/扫/, { what: '扫帚', kind: 'broom', items: ['broom'] }],
  [/拖地|拖/, { what: '拖把', kind: 'mop', items: ['mop', 'bucket'] }],
  [/浇水|浇/, { what: '浇水壶', kind: 'watering', items: ['watering'] }],
  [/钓/, { what: '钓竿', kind: 'rod', items: ['rod'] }],
  [/晒衣|晾/, { what: '洗衣篮', kind: 'laundry', items: ['laundry'] }],
  [/垃圾/, { what: '垃圾袋', kind: 'trash', items: ['trash'] }],
  [/看书|读书|翻书/, { what: '书', kind: 'book', items: ['book'] }],
  [/刷手机|看手机|回消息/, { what: '手机', kind: 'phone', items: ['phone'] }],
];
const DOING_HOLD = { knife: '切', fry: '炒', boil: '煮', mix: '搅', knead: '揉', dishes: '洗碗', eat: '吃', tea: '喝茶', brush: '刷牙' };

export function holdingFromAct(where, actsDoing = '', now = Date.now()) {
  const busy = where?.busy && Number(where.busy.until) > now ? String(where.busy.what || '') : '';
  const t = busy || DOING_HOLD[actsDoing] || '';

  if (!t) return null;

  const hit = ACT_HOLD.find(([re]) => re.test(t));

  return hit ? { ...hit[1], from: 'act' } : null;
}

const OUTDOOR = new Set(['garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach', 'rooftop', 'terrace', 'porch']);

/**
 * 2026-11-28 老大「没做什么事手上不能粘着上一件事拿着的东西」：此刻手上的（3D 家用）。
 * 睡着了空手；伞只在外头才拿着（进屋就放下了）；明着拿上的（端菜、拎垃圾、抱洗衣篮……）到点就放下；没有就看手上正在做的事（到点也就放下）。
 */
export function holdingNow(root, who, where, actsDoing = '', now = Date.now()) {
  if (!where || where.doing === 'sleep') return null;

  const h = holdingOf(root, who, now);

  if (h && !(h.kind === 'umbrella' && !OUTDOOR.has(String(where.room || '')))) return h;

  return holdingFromAct(where, actsDoing, now);
}

/** 控制台 / 3D 用（只读）。 */
export function trashSnapshot(root, rnow = Date.now() - skewOf(root)) {
  const s = load(root);
  const bins = Object.fromEntries(Object.entries(s.bins).map(([id, b]) => [id, { fill: Math.round(b.fill * 100) / 100, kinds: b.kinds, overflow: b.fill > 1, room: BIN_ROOM[id], ...rotOf(b.kinds, b.since, rnow) }]));

  return { bins, bags: s.bagList.map((g) => ({ ...g, ...rotOf(g.kinds, g.at, rnow) })), shredder: s.shredder, spot: { room: SHREDDER_ROOM, name: SHREDDER_SPOT } };
}

// 看家时那一句：桶满了、袋子堆着、有味道才说
addHomeLineExtra((root) => { try { const t = trashLine(root);

 return { text: t, sig: t.replace(/\d+/g, '') }; } catch { return { text: '', sig: '' }; } });
