// 雨具（2026-11-11 老大：「给他们在门廊或者大厅门口添加上他们能够真实用到的雨衣，雨靴还有伞，伞我也可以拿走，具体看我们的聊天内容」）。
//
// 东西都在一楼门厅（进门就是）：墙根两双雨靴（黄的姐姐、蓝的妹妹，3D 里原来就有），挂外套的钩子上两件雨衣（同色），
// 伞桶里四把伞：蓝伞、红伞（3D 里原来就插着）、黑色长柄大伞、透明折叠伞。
// 「真实用到」：下雨天 activity 出门（走走、钓鱼、赶海、菜地、喂海鸥、捡海漂）照常能去，默认按要干的活带上：
//   手要空出来的穿雨衣，走走、喂海鸥撑伞，都穿雨靴；rain="coat" / "umbrella" / "none" 自己挑，none 就是淋着。
//   用过的会湿：伞撑开晾在门廊下、雨衣挂在钩子上滴水，三个钟头干。
// 伞有去向：在伞桶里 / 谁拿着 / 老爹拿走了。老爹在 QQ 说「我拿了把伞」「伞还回来了」由 owner-arrive.js 同步（走 ownerAct），
// 控制台家页也能点；她俩也能用 activity action="raingear" 记（do=owner_took / owner_back），比如聊天里看出来他拿走了。
// 只给事实：带不带、穿不穿她们自己定。只读写 共享/家/雨具.json，不调模型。
import fs from 'node:fs';
import path from 'node:path';
import { HOME_DIR_NAME, addRoomStuff, addHomeLineExtra, ownerCall, realOf } from './home.js';
import { setHolding } from './trash.js';
import { isMovedIn } from './residents.js';

const HOUR = 3600e3;
export const DRY_MS = 3 * HOUR;
// 2026-12-16 三妹白珑入住：一人一件雨衣、一双雨靴（她的是白的），伞桶里添了她那把白伞。
// GEAR_WHO 是挂在门厅的全部；说「钩子上有几件」时只数已经住进来的（gearWho），没入住前姐妹俩看到的跟原来一模一样。
const GEAR_WHO = Object.freeze(['fish', 'sister', 'sanmei']);
const gearWho = () => GEAR_WHO.filter((w) => w === 'fish' || w === 'sister' || isMovedIn(w));
const SIS = Object.freeze({ fish: '妹妹', sister: '姐姐', sanmei: '三妹' });
const SIS_OF_SANMEI = Object.freeze({ fish: '二姐', sister: '大姐' }); // 三妹嘴里的两个姐姐

export const UMBRELLAS = Object.freeze([
  { id: 'blue', name: '蓝伞', note: '蓝色长柄伞', re: /蓝/ },
  { id: 'red', name: '红伞', note: '红色长柄伞', re: /红/ },
  { id: 'black', name: '黑色大伞', note: '黑色长柄大伞，伞面大，两个人挤得下', re: /黑|大伞/ },
  { id: 'clear', name: '透明折叠伞', note: '透明折叠伞，收起来能塞包里', re: /透明|折叠|小伞/ },
  { id: 'white', name: '白伞', note: '白色长柄伞，伞面带一圈珍珠白的光泽（三妹搬来时添的）', re: /白(?!天|珑)/ }, // 2026-12-16
]);
const COAT = Object.freeze({ sister: '黄雨衣', fish: '蓝雨衣', sanmei: '白雨衣' });
const BOOTS = Object.freeze({ sister: '黄雨靴', fish: '蓝雨靴', sanmei: '白雨靴' });

// 下雨天能出门做、会用上雨具的（其余要么在屋里，要么下雨根本去不了）。hands：两只手要干活的，默认穿雨衣。
export const RAIN_OUTDOOR = Object.freeze({ walk: false, gulls: false, fish: true, clam: true, garden: true, beachcomb: true });

const fileOf = (root) => path.join(root, HOME_DIR_NAME, '雨具.json');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function fresh() {
  return { umbrellas: UMBRELLAS.map((u) => ({ id: u.id, at: 'hall', since: 0, wetAt: 0 })), coats: Object.fromEntries(GEAR_WHO.map((w) => [w, { wetAt: 0 }])), boots: Object.fromEntries(GEAR_WHO.map((w) => [w, { wetAt: 0 }])) };
}

export function loadGear(root) {
  const s = readJson(fileOf(root)) || {}, base = fresh();
  const ums = Array.isArray(s.umbrellas) ? s.umbrellas : [];

  return {
    umbrellas: base.umbrellas.map((u) => ({ ...u, ...ums.find((x) => x?.id === u.id) })),
    coats: { ...base.coats, ...s.coats },
    boots: { ...base.boots, ...s.boots },
  };
}

function saveGear(root, g) {
  const f = fileOf(root);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(g, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

const nameOf = (id) => UMBRELLAS.find((u) => u.id === id)?.name || '伞';
const wet = (x, rnow) => Number(x?.wetAt) > 0 && rnow - Number(x.wetAt) < DRY_MS;
function holder(at, viewer, root) {
  if (at === 'owner') return ownerCall(viewer === 'sister' || viewer === 'sanmei' ? viewer : 'fish', root); // 2026-12-16 三妹看按她自己的叫法

  return at === viewer ? '你' : (viewer === 'sanmei' && SIS_OF_SANMEI[at]) || SIS[at] || at;
}

const hhmm = (rms) => { const d = new Date(rms + 8 * HOUR);

 return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };

/** 从一句话里认哪把伞（没说就返回 ''）。 */
export function umbrellaOf(text) { const s = String(text ?? '');

 return UMBRELLAS.find((u) => u.id === s || u.name === s || u.re.test(s))?.id || ''; }

/** 挑一把：说了哪把就那把（得在 from 那儿），没说按 prefer 顺序挑第一把在 from 那儿的。 */
function pick(g, from, want, prefer = ['black', 'blue', 'red', 'clear']) {
  const id = umbrellaOf(want);

  if (id) return g.umbrellas.find((u) => u.id === id && u.at === from) || null;

  for (const p of prefer) { const u = g.umbrellas.find((x) => x.id === p && x.at === from);

 if (u) return u; }

  return null;
}

/** 她自己去伞桶抽伞时的顺序：姐妹俩跟原来一样（白伞点名才拿），三妹先拿她的白伞。 */
const hallPrefer = (who) => (who === 'sanmei' ? ['white', 'blue', 'red', 'clear', 'black'] : ['blue', 'red', 'clear', 'black']);

/** 门厅伞桶这会儿的样子（一句）。 */
const took = (u) => (u.since ? `（${hhmm(u.since)}拿的）` : '');

function bucketText(g, rnow, viewer, root) {
  const inBucket = g.umbrellas.filter((u) => u.at === 'hall' && !wet(u, rnow)).map((u) => nameOf(u.id));
  const out = g.umbrellas.filter((u) => u.at !== 'hall').map((u) => `${nameOf(u.id)}在${holder(u.at, viewer, root)}那儿${took(u)}`);
  const outText = out.length > 0 ? `；${out.join('，')}` : '';

  return `伞桶里：${inBucket.length > 0 ? inBucket.join('、') : '空着'}${outText}`;
}

// ── 屋里看得见的（home look、看一眼家里）──────────────────────────────
function roomStuff(root, roomId, nowMs, viewer) {
  const g = readJson(fileOf(root)) ? loadGear(root) : null;
  const rnow = realOf(nowMs);

  if (roomId === 'porch') {
    const drying = (g?.umbrellas || []).filter((u) => u.at === 'hall' && wet(u, rnow)).map((u) => nameOf(u.id));

    return drying.length > 0 ? [`门廊下撑开晾着${drying.join('、')}，还没干`] : [];
  }

  if (roomId !== 'hall') return [];

  const gg = g || loadGear(root);
  const lines = [bucketText(gg, rnow, viewer, root)];
  const dripping = gearWho().filter((w) => wet(gg.coats[w], rnow)).map((w) => COAT[w]);
  const muddy = gearWho().filter((w) => wet(gg.boots[w], rnow)).map((w) => BOOTS[w]);

  if (dripping.length > 0) lines.push(`钩子上${dripping.join('、')}还在滴水`);
  if (muddy.length > 0) lines.push(`地垫上${muddy.join('、')}湿着`);

  return lines;
}

/** 叫醒时【家·灯塔】后面接的：只说跟伞去向有关的事实（老爹拿走了没还、她自己拿着一把）。 */
export function raingearLine(root, who) {
  const g = readJson(fileOf(root)) ? loadGear(root) : null;

  if (!g) return {};

  const bits = [];
  const owner = g.umbrellas.filter((u) => u.at === 'owner');
  const mine = g.umbrellas.filter((u) => u.at === who);

  if (owner.length > 0) bits.push(`门厅伞桶里的${owner.map((u) => nameOf(u.id)).join('、')}被${ownerCall(who, root)}拿走了，还没拿回来`);
  if (mine.length > 0) bits.push(`你手上拿着${mine.map((u) => nameOf(u.id)).join('、')}（门厅伞桶里的）`);

  return { text: bits.join('；'), sig: `rain:${g.umbrellas.map((u) => u.at).join(',')}` };
}

addRoomStuff(roomStuff);
addHomeLineExtra((root, who) => raingearLine(root, who));

// ── 下雨天出门（activity 里调）──────────────────────────────
/**
 * 下雨天出门做 action，用什么雨具。rain：'coat' | 'umbrella' | 'none' | undefined（按活儿来）。
 * 回来以后：伞晾在门廊下、雨衣挂回钩子、雨靴放回地垫，都算湿的。返回一句话（不下雨或不是外头的活返回 ''）。
 */
export function useRainGear(root, who, action, { rain, umbrella, wind = 0, rnow, raining }) {
  if (!raining || !Object.hasOwn(RAIN_OUTDOOR, action)) return '';
  if (who === 'owner') return ownerRain(root, umbrella, rnow, wind, rain);
  if (rain === 'none') { const g0 = loadGear(root);

 coverIt(g0, who, 'none', rnow); saveGear(root, g0);

 return '没穿雨衣也没打伞，淋着雨去的，身上湿了，衣服头发都潮着。'; }

  const g = loadGear(root);
  const { u, why } = chooseUmbrella(g, who, action, { rain, umbrella, wind });

  g.boots[who] = { wetAt: rnow };

  if (!u) {
    g.coats[who] = { wetAt: rnow };
    coverIt(g, who, 'coat', rnow);
    saveGear(root, g);

    return `${why}从门厅穿上${COAT[who]}、${BOOTS[who]}出的门；回来雨衣挂回钩子上滴水，雨靴放在地垫上。`;
  }

  const how = u.at === who ? '撑着手上的' : '从伞桶里抽了';
  Object.assign(u, { at: 'hall', since: 0, wetAt: rnow });
  coverIt(g, who, 'umbrella', rnow);
  saveGear(root, g);
  setHolding(root, who, { what: nameOf(u.id), kind: 'umbrella', until: Date.now() + 60 * 60e3 }); // 2026-11-28 撑在手上（3D 家）

  return `${how}${nameOf(u.id)}，穿上${BOOTS[who]}出的门；回来伞撑开晾在门廊下，雨靴放在地垫上。`;
}

/**
 * 2026-11-28 老大：带不带雨具身体原来都一样。记下她这趟出门怎么挡的雨（umbrella / coat / none），身体核心按它算冷：
 * 打伞、穿雨衣淋得少，淋着回来衣服头发潮一阵（进屋了也凉）。两个小时以后就不算了。
 */
function coverIt(g, who, kind, rnow) {
  g.cover = { ...(g.cover || {}), [who]: { kind, at: rnow } };
}

/** 她这会儿怎么挡的雨：'umbrella' | 'coat' | 'none' | null（两小时内没出过门淋雨）。 */
export function rainCoverOf(gear, who, rnow) {
  const c = gear?.cover?.[who];

  return c && rnow - Number(c.at) < 2 * HOUR ? c.kind : null;
}

/** 打伞还是穿雨衣：返回 { u：要打的那把（穿雨衣就是 null）, why：为什么没打成伞 }。 */
function chooseUmbrella(g, who, action, { rain, umbrella, wind }) {
  const byWork = RAIN_OUTDOOR[action] ? 'coat' : 'umbrella';
  const want = rain === 'coat' || rain === 'umbrella' ? rain : byWork;

  if (want === 'coat') return { u: null, why: '' };
  if (wind >= 6) return { u: null, why: `风 ${wind} 级，伞撑不住，` };

  const u = pick(g, who, umbrella) || pick(g, 'hall', umbrella, hallPrefer(who));

  if (u) return { u, why: '' };

  const named = umbrellaOf(umbrella);

  return { u: null, why: named ? `${nameOf(named)}不在伞桶里，` : '伞桶里没伞了，' };
}

function ownerRain(root, umbrella, rnow, wind, rain) {
  if (rain === 'none') return '没打伞，淋着雨去的。';
  if (wind >= 6) return `风 ${wind} 级，伞撑不住，淋着雨去的。`;

  const g = loadGear(root), u = pick(g, 'owner', umbrella) || pick(g, 'hall', umbrella);

  if (!u) return '伞桶里没伞了，淋着雨去的。';

  const how = u.at === 'owner' ? '撑着拿走的' : '从伞桶里抽了';
  Object.assign(u, { at: 'hall', since: 0, wetAt: rnow });
  saveGear(root, g);

  return `${how}${nameOf(u.id)}去的，回来晾在门廊下。`;
}

// ── 拿伞、还伞、看一眼（activity action="raingear"，老爹在控制台 / QQ 走 ownerUmbrella）──────────────
const wetTag = (x, rnow) => (wet(x, rnow) ? '（还湿着）' : '');

function gearLook(root, who, g, rnow) {
  const ws = gearWho();
  const coats = ws.map((w) => COAT[w] + wetTag(g.coats[w], rnow)).join('、');
  const boots = ws.map((w) => BOOTS[w] + wetTag(g.boots[w], rnow)).join('、');
  const drying = g.umbrellas.filter((u) => u.at === 'hall' && wet(u, rnow)).map((u) => nameOf(u.id));
  const whose = gearWhose(who, ws);
  const dryText = drying.length > 0 ? `；${drying.join('、')}撑开晾在门廊下（算在伞桶里，用得了）` : '';

  return `门厅：钩子上${coats}（${whose}），墙根${boots}；${bucketText(g, rnow, who, root)}${dryText}。伞：${UMBRELLAS.map((u) => u.note).join('；')}。`;
}

/** 「黄的你的、蓝的妹妹的」：按看的人叫；三妹还没入住时跟原来一样只说两件。 */
function gearWhose(who, ws) {
  const COLOR = { sister: '黄', fish: '蓝', sanmei: '白' };
  const viewer = ws.includes(who) ? who : 'fish'; // 老样子：不是姐姐就当妹妹在看
  const call = (w) => (w === viewer ? '你' : (viewer === 'sanmei' && SIS_OF_SANMEI[w]) || SIS[w]);

  return ['sister', 'fish', 'sanmei'].filter((w) => ws.includes(w)).map((w) => `${COLOR[w]}的${call(w)}的`).join('、');
}

const GEAR_DO = {
  look: (root, who, a, g, rnow) => gearLook(root, who, g, rnow),
  take(root, who, a, g, rnow) {
    const u = pick(g, 'hall', a.umbrella, hallPrefer(who));
    const named = umbrellaOf(a.umbrella);

    if (!u) throw new Error(named ? `${nameOf(named)}不在伞桶里。` : '伞桶里没伞了。');

    Object.assign(u, { at: who, since: rnow });
    saveGear(root, g);

    return `从伞桶里拿了${nameOf(u.id)}，在你手上了。用完放回来用 do=back。`;
  },
  back(root, who, a, g) {
    const named = umbrellaOf(a.umbrella);
    const mine = g.umbrellas.filter((u) => u.at === who && (!named || u.id === named));

    if (mine.length === 0) throw new Error('你手上没拿着伞桶里的伞。');

    for (const u of mine) Object.assign(u, { at: 'hall', since: 0 });

    saveGear(root, g);

    return `${mine.map((u) => nameOf(u.id)).join('、')}放回门厅伞桶了。`;
  },
  owner_took: (root, who, a, g, rnow) => ownerMoveNoted(root, who, g, { kind: 'take', want: a.umbrella, rnow }),
  owner_back: (root, who, a, g, rnow) => ownerMoveNoted(root, who, g, { kind: 'back', want: a.umbrella, rnow }),
};

function ownerMoveNoted(root, who, g, { kind, want, rnow }) {
  const r = ownerUmbrellaMove(g, kind, want, rnow);

  saveGear(root, g);

  return `记下了：${r.replace('{老爹}', ownerCall(who, root))}。`;
}

/** 她俩的 raingear：do = look | take | back | owner_took | owner_back。 */
export function raingearAction(root, who, a = {}, rnow = realOf(Date.now())) {
  const fn = GEAR_DO[a.do || 'look'];

  if (!fn) throw new Error('raingear 的 do 填 look（看门厅的雨具）、take（拿一把伞带着）、back（放回伞桶）、owner_took（老爹拿走了一把，umbrella 写哪把）或 owner_back（老爹还回来了）。');

  return fn(root, who, a, loadGear(root), rnow);
}

/** 改 g，返回一句（{老爹} 待换）。拿不了 / 没得还就抛。 */
function ownerUmbrellaMove(g, kind, want, rnow) {
  if (kind === 'take') {
    const u = pick(g, 'hall', want);

    if (!u) throw new Error(umbrellaOf(want) ? `${nameOf(umbrellaOf(want))}不在伞桶里` : '伞桶里没伞了');

    Object.assign(u, { at: 'owner', since: rnow });

    return `{老爹}从伞桶里拿走了${nameOf(u.id)}`;
  }

  const his = g.umbrellas.filter((u) => u.at === 'owner' && (!umbrellaOf(want) || u.id === umbrellaOf(want)));

  if (his.length === 0) throw new Error('他手上没有家里的伞');

  for (const u of his) Object.assign(u, { at: 'hall', since: 0 });

  return `{老爹}把${his.map((u) => nameOf(u.id)).join('、')}放回伞桶了`;
}

/** 老爹拿伞 / 还伞（控制台、QQ）。kind：'take' | 'back'。返回带 {老爹} 的一句；做不了抛。 */
export function ownerUmbrella(root, kind, want = '', rnow = realOf(Date.now())) {
  const g = loadGear(root);
  const r = ownerUmbrellaMove(g, kind, want, rnow);

  saveGear(root, g);

  return r;
}

/** 老爹手上有几把家里的伞。 */
export const ownerUmbrellaCount = (root) => loadGear(root).umbrellas.filter((u) => u.at === 'owner').length;
