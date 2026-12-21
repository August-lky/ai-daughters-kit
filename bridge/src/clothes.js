// 衣服的脏和洗（2026-11-28 老大：「衣服穿够久了得洗；洗衣服、晒干都要时间，看天气；放久了忘了晒会馊发臭；
// 洗了的那件就不能穿，得找别的衣服，或者上网找喜欢的放进衣柜；内衣裤袜子也是」）。
//
// 每人每件分开记，存 共享/家/衣物.json（两个人一份）：
//   · 外面那身：衣柜（wardrobe.js）里的每件 + 「平常那身」（没换衣柜里的时候穿的设定图那套）。
//     where：closet 在衣柜里 / on 穿着 / hamper 脏衣篓 / wash 在洗、晾、烘（这时候穿不了）；wornH 穿了多少小时（洗了归零）。
//   · 贴身的（内衣、内裤、袜子）：抽屉（wardrobe.js 的 抽屉.json）里有几件是数量，这里只记 dirty（脏衣篓里几件）和 away（在洗几件）。
//     能换的干净的 = 数量 − 脏的 − 在洗的 − 身上那件。没干净的了就换不了，只能接着穿，或者添新的（wardrobe drawer_add）。
//   · 洗衣机洗好了一直没拿出来，过了六个小时就闷馊了：拿去晾、烘干了还是一股馊味，收回来回脏衣篓，得重洗。
// 穿多久、换不换、洗不洗都是她们自己定；这里只记事实，身上的感觉由 body-felt 读 feel() 说。
import fs from 'node:fs';
import path from 'node:path';
import { brainOf, PROJECT_ROOT } from './brains.js';
import { brainDirOf, homeResidents, others } from './residents.js'; // 2026-12-16 住户表

const FILE = '衣物.json';
const H = 3600e3;
export const USUAL = '平常那身';
export const UNDER = Object.freeze(['内衣', '内裤', '袜子']); // 换贴身的时候一样换一件
// 抽屉里按名字归类（她们自己上网找来添的「蓝色蕾丝内裤」「小熊袜」也算）；数量是这一类所有件加起来
const UNDER_RE = Object.freeze({ 内衣: /内衣|文胸|胸罩|胸衣|bra/i, 内裤: /内裤/, 袜子: /袜/ });
export const SOUR_AFTER_H = 6;
const NAME = { fish: '妹妹', sister: '姐姐', sanmei: '三妹' }; // 2026-12-16 三妹登记上
// 2026-12-16 住户表：原来只认「对方」，现在是家里其他人（白珑入住前就是姐妹俩彼此，跟原来一样）
/** 这句话里点到了家里其他人里的谁。 */
const namedOthers = (who, t) => others(who).filter((o) => NAME[o] && t.includes(NAME[o]));
/** 洗谁的：说了「一起 / 俩」带上家里其他人，点了谁的名带谁。 */
const washList = (who, t) => [who, ...(BOTH.test(t) ? others(who) : namedOthers(who, t))];
/** 说的时候常省掉前面那截（「老大送的夹克」说「夹克」、「设定里的女仆裙」说「女仆裙」）。 */
const shortName = (n) => String(n).replace(/^(?:老大|老爹|妹妹|姐姐|我)(?:送的|挑的|画的)|^设定里的/, '');
/** 一句话里点到了衣柜里哪几件：整名（或省掉前缀的名）对上的都算；一件都没对上，再看去掉最后两个字（「米白羊羔绒外套」→「米白羊羔绒」），只取最长的那一件。 */
export function namesIn(names, text) {
  const t = String(text || '');
  const exact = names.filter((n) => n !== USUAL && t.includes(shortName(n)));

  if (/平常那身/.test(t) && names.includes(USUAL)) exact.push(USUAL);
  if (exact.length > 0) return exact;

  const fuzzy = names.filter((n) => n !== USUAL && shortName(n).length >= 4 && t.includes(shortName(n).slice(0, -2))).sort((a, b) => shortName(b).length - shortName(a).length);

  return fuzzy.slice(0, 1);
}

const fileOf = (root) => path.join(root, '共享', '家', FILE);
let worksOfDefault = (who) => { try { return who === 'sanmei' ? path.join(brainDirOf(PROJECT_ROOT, who), '作品') : brainOf(who === 'fish' ? 'whale' : 'sister').works; } catch { return ''; } }; // 2026-12-16 白珑的脑子目录在住户表
/** 测试用：她们的「作品」目录换成临时的。 */
export function _setWorksOf(fn) { worksOfDefault = fn; }

function readJson(f, fallback) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fallback; }
}

function writeJson(f, j) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(j, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

/** 她衣柜里在穿哪件（名字；穿着平常那身给 USUAL）和抽屉数量。读不到就空。 */
function wardrobeOf(worksDir) {
  const out = { wearing: USUAL, wearingAt: 0, outer: [], drawer: {}, usual: USUAL };

  if (!worksDir) return out;

  const w = readJson(path.join(worksDir, '衣柜', '衣柜.json'), {});

  for (const it of Array.isArray(w.items) ? w.items : []) if (it?.name && !out.outer.includes(it.name)) out.outer.push(it.name);

  // 衣柜里登记了设定图那套（「设定里的女仆裙」，备注「就是平常那身」）：平常那身就是它，不另算一件
  const usual = (Array.isArray(w.items) ? w.items : []).find((it) => it?.name && (/^设定里的/.test(it.name) || /就是平常那身/.test(String(it.note || ''))));

  if (usual) { out.usual = usual.name; out.wearing = usual.name; }

  if (w.wearing?.name && out.outer.includes(w.wearing.name)) { out.wearing = w.wearing.name; out.wearingAt = Number(w.wearing.at) || 0; }

  const d = readJson(path.join(worksDir, '衣柜', '抽屉.json'), {});

  for (const it of Array.isArray(d.items) ? d.items : []) for (const [cat, re] of Object.entries(UNDER_RE)) if (it?.name && re.test(it.name)) out.drawer[cat] = (out.drawer[cat] || 0) + (Number(it.qty) || 0);

  return out;
}

const blankPerson = (now) => ({ outer: {}, on: USUAL, under: { since: now }, drawer: {}, lastAt: now });

/**
 * 读出来，顺手：① 衣柜里换了衣服（wardrobe wear / takeoff）就跟上；② 身上那件按过了多久加穿的时间。
 * opts.worksOf(who) 给她的「作品」目录（测试用）；opts.seed(who, now) 第一次见到这个人时给起头（见 seedPerson）。
 */
export function loadClothes(root, now, opts = {}) {
  const s = readJson(fileOf(root), null) || { v: 1 };
  const worksOf = opts.worksOf || worksOfDefault;

  for (const who of homeResidents()) { // 2026-12-16 住进家里的人（住户表）
    const wd = wardrobeOf(worksOf(who));

    s[who] ||= opts.seed === false ? blankPerson(now) : (opts.seed || ((w, n, d) => seedPerson(root, w, n, d)))(who, now, wd);
    const p = s[who];
    p.outer ||= {}; p.drawer ||= {}; p.under ||= { since: now };
    p.linen ||= { towelUses: 3, sheetsSince: now - 9 * 24 * H }; // 2026-11-28 没记过的：按用了几回、睡了九天起头

    for (const n of [wd.usual, ...wd.outer]) p.outer[n] ||= { where: 'closet', wornH: 0 };

    if (wd.usual !== USUAL && p.outer[USUAL]) { if (p.on === USUAL) p.on = wd.usual; delete p.outer[USUAL]; }

    p.usual = wd.usual;

    const dt = Math.max(0, now - (Number(p.lastAt) || now)) / H;

    if (p.outer[p.on]) p.outer[p.on].wornH = (Number(p.outer[p.on].wornH) || 0) + dt;

    if (wd.wearing !== p.on) {
      if (p.outer[p.on]?.where === 'on') p.outer[p.on].where = 'closet';

      p.on = wd.wearing;
    }

    if (p.outer[p.on] && p.outer[p.on].where !== 'wash') p.outer[p.on].where = 'on';

    p.lastAt = now;
    p._drawerQty = wd.drawer; // 只在内存里用，不存
  }

  return s;
}

export function saveClothes(root, s) {
  const out = JSON.parse(JSON.stringify(s));

  for (const who of homeResidents()) if (out[who]) delete out[who]._drawerQty;

  writeJson(fileOf(root), out);
}

const cleanCount = (p, name) => {
  const qty = Number(p._drawerQty?.[name]) || 0, d = p.drawer[name] || {};

  return qty - (Number(d.dirty) || 0) - (Number(d.away) || 0) - (qty > 0 ? 1 : 0); // 身上穿着一件
};

/** 换外面那件之前问一声：在洗的穿不了。返回 '' 可以穿，不然是一句家常话。 */
export function wearBlock(root, who, name, now, opts = {}) {
  try {
    const s = loadClothes(root, now, opts), x = s[who]?.outer?.[!name || name === USUAL ? s[who]?.usual || USUAL : name];

    if (x?.where === 'wash') return `「${name || USUAL}」洗了还没收回来（在洗衣机、晾衣杆、烘干机或者天台上），现在穿不了。换别的，或者上网找件喜欢的放进衣柜（wardrobe put）。`;
  } catch { /* 读不到不拦 */ }

  return '';
}

/** 换上以后的一句提醒（这件之前穿了挺久 / 在脏衣篓里拿出来的）。 */
export function wearNote(root, who, name, now, opts = {}) {
  try {
    const s = loadClothes(root, now, opts), x = s[who]?.outer?.[!name || name === USUAL ? s[who]?.usual || USUAL : name];

    saveClothes(root, s);

    if (!x) return '';
    if (x.sour) return '这件有股馊味（上回闷在洗衣机里没及时晾）。';
    if (x.wornH >= 48) return `这件之前已经穿了 ${Math.round(x.wornH / 24)} 天多，有点味道了。`;
  } catch { /* 记不上不影响换 */ }

  return '';
}

/** 外面那件放进脏衣篓（穿着的不行，先换一件）。 */
export function toHamper(root, who, name, now, opts = {}) {
  const s = loadClothes(root, now, opts), p = s[who], raw = String(name || '').trim(), n = !raw || raw === USUAL ? p.usual || USUAL : raw, x = p.outer[n];

  if (!x) return { ok: false, text: `衣柜里没有「${n}」。` };
  if (p.on === n) return { ok: false, text: `「${n}」正穿在身上，先换一件（wardrobe wear 衣柜里别的 / takeoff 换回平常那身），再把它放进脏衣篓。` };
  if (x.where === 'wash') return { ok: false, text: `「${n}」已经在洗了。` };

  x.where = 'hamper';
  saveClothes(root, s);

  return { ok: true, text: `「${n}」放进脏衣篓了，洗衣服的时候 bathroom laundry 一起洗。` };
}

/** 换贴身的（内衣、内裤、袜子各换一件；脏的进脏衣篓）。洗完澡默认换。返回 { ok, changed, missing, text }。 */
export function changeUnder(root, who, now, opts = {}) {
  const s = loadClothes(root, now, opts), p = s[who], changed = [], missing = [];

  for (const n of UNDER) {
    if (!(Number(p._drawerQty?.[n]) > 0)) continue; // 抽屉里本来就没有这样（她拿掉了）

    if (cleanCount(p, n) >= 1) { p.drawer[n] ||= { dirty: 0, away: 0 }; p.drawer[n].dirty = (Number(p.drawer[n].dirty) || 0) + 1; changed.push(n); } else missing.push(n);
  }

  if (changed.includes('内裤') || (changed.length > 0 && missing.length === 0)) { p.under.since = now; p.under.sour = false; }

  saveClothes(root, s);

  const left = UNDER.filter((n) => Number(p._drawerQty?.[n]) > 0).map((n) => `${n} ${Math.max(0, cleanCount(p, n))}`).join('、');
  const text = `${changed.length > 0 ? `换了干净的${changed.join('、')}，换下来的进了脏衣篓` : ''}${missing.length > 0 ? `${changed.length > 0 ? '；' : ''}干净的${missing.join('、')}没了（都在脏衣篓或者在洗），只能接着穿——洗一洗，或者添新的（wardrobe drawer_add）` : ''}。干净的还剩：${left}。`;

  return { ok: changed.length > 0, changed, missing, text };
}

const WHOLE_BASKET = /衣服|脏衣|这几天|一筐|一篓|一桶|全部|都洗|内衣|内裤|袜子|贴身/;
const BOTH = /两个人|两人|一起|我们|俩|姐妹/;

/**
 * 洗衣服：what 里点到名字的外衣（她的、对方的），加上脏衣篓（说了「衣服 / 这几天的 / 内衣袜子」这类就是整篓；说了「一起 / 姐姐的」也带对方的）。
 * 都标成「在洗」，返回 pieces（跟着这一桶走：晾、烘、收）。穿在身上的不收。
 */
export function takeForWash(root, who, what, now, opts = {}) {
  const s = loadClothes(root, now, opts), t = String(what || ''), pieces = [];
  const whoList = washList(who, t);
  const basket = WHOLE_BASKET.test(t);

  for (const w of whoList) {
    const p = s[w];

    const hit = namesIn(Object.keys(p.outer), w === who ? t : t.split(NAME[w]).slice(1).join(NAME[w]) || (BOTH.test(t) ? t : ''));

    for (const [n, x] of Object.entries(p.outer)) {
      if (x.where === 'wash' || p.on === n) continue;
      if ((basket && x.where === 'hamper') || hit.includes(n)) { x.where = 'wash'; pieces.push({ who: w, outer: n, sour: Boolean(x.sour) }); }
    }

    if (basket) {
      for (const [n, d] of Object.entries(p.drawer)) {
        const k = Number(d.dirty) || 0;

        if (k > 0) { d.dirty = 0; d.away = (Number(d.away) || 0) + k; pieces.push({ who: w, drawer: n, n: k }); }
      }
    }
  }

  saveClothes(root, s);

  return pieces;
}

/** 老的一桶（11-28 以前洗的，没记 pieces）：按名字认回来。 */
export function piecesFromText(root, what, now, opts = {}) {
  const s = loadClothes(root, now, opts), t = String(what || ''), out = [];

  for (const w of homeResidents()) if (t.includes(NAME[w]) || namedOthers(w, t).length === 0) for (const n of namesIn(Object.keys(s[w].outer), t)) out.push({ who: w, outer: n });

  return out;
}

/** 收回来：干净的回衣柜 / 抽屉；闷馊了的回脏衣篓（带着馊味，得重洗）。 */
export function backFromWash(root, pieces, now, { sour = false } = {}, opts = {}) {
  if (!Array.isArray(pieces) || pieces.length === 0) return;

  const s = loadClothes(root, now, opts);

  for (const pc of pieces) {
    const p = s[pc.who];

    if (!p) continue;

    if (pc.outer && p.outer[pc.outer]) {
      const x = p.outer[pc.outer];
      x.where = sour ? 'hamper' : p.on === pc.outer ? 'on' : 'closet';
      x.wornH = 0;
      x.sour = Boolean(sour);
    } else if (pc.drawer) {
      const d = (p.drawer[pc.drawer] ||= { dirty: 0, away: 0 });
      d.away = Math.max(0, (Number(d.away) || 0) - (Number(pc.n) || 0));

      if (sour) d.dirty = (Number(d.dirty) || 0) + (Number(pc.n) || 0);
    }
  }

  saveClothes(root, s);
}

/** 一桶里是谁的什么（说给她听）。 */
export function piecesText(pieces, viewer) {
  const parts = [];

  for (const pc of pieces || []) {
    const owner = pc.who === viewer ? '' : `${NAME[pc.who]}的`;

    parts.push(pc.outer ? `${owner}「${pc.outer}」` : `${owner}${pc.drawer} ${pc.n} 件`);
  }

  return parts.join('、');
}

/** 身上的感觉要的几个数：{ outerH 外面那身穿了几小时, underH 贴身的几小时没换, sour 穿着馊的 }。读不到给 null。 */
export function clothesFeel(root, who, now, opts = {}) {
  try {
    if (!fs.existsSync(fileOf(root))) return null;

    const s = loadClothes(root, now, opts), p = s[who], x = p.outer[p.on];

    return { outerH: Number(x?.wornH) || 0, underH: Math.max(0, now - (Number(p.under.since) || now)) / H, sour: Boolean(x?.sour), sheetDays: sheetDays(p, now) };
  } catch { return null; }
}

/** 看衣柜时那一段：每件在哪、穿了多久；贴身的干净的还剩几件；脏衣篓里有什么。 */
export function clothesLine(root, who, now, opts = {}) {
  try {
    const s = loadClothes(root, now, opts), p = s[who];
    const where = { closet: '在衣柜里', on: '穿着', hamper: '在脏衣篓里', wash: '在洗（还没收回来）' };
    const outer = Object.entries(p.outer).map(([n, x]) => `${n}：${where[x.where] || x.where}${x.wornH >= 12 ? `，穿了 ${x.wornH >= 36 ? `${Math.round(x.wornH / 24)} 天` : `${Math.round(x.wornH)} 小时`}没洗` : ''}${x.sour ? '，有股馊味' : ''}`);
    const under = UNDER.filter((n) => Number(p._drawerQty?.[n]) > 0).map((n) => `${n}干净的 ${Math.max(0, cleanCount(p, n))}、脏的 ${Number(p.drawer[n]?.dirty) || 0}${Number(p.drawer[n]?.away) ? `、在洗 ${p.drawer[n].away}` : ''}`);
    const underH = Math.max(0, now - (Number(p.under.since) || now)) / H;

    saveClothes(root, s);

    return `【衣服】${outer.join('；')}。\n贴身的 ${underH >= 36 ? `${Math.round(underH / 24)} 天` : `${Math.round(underH)} 小时`}没换（洗完澡会换上干净的，也可以 wardrobe change 换）：${under.join('；')}。`;
  } catch { return ''; }
}

/**
 * 第一次见到这个人：按她这几天真的样子起头（2026-11-28 上线）。
 * 外面那件：从衣柜里换上它那会儿算起（最多三天）；贴身的：从上次洗澡算起；脏衣篓里的内衣裤袜子：上回收衣服以后洗了几次澡就几件。
 */
export function seedPerson(root, who, now, wd) {
  const p = blankPerson(now);
  p.linen = { towelUses: 3, sheetsSince: now - 9 * 24 * H }; // 起头：没有换洗记录，按用了几回、睡了九天算
  const bath = readJson(path.join(root, '共享', '家', '洗漱.json'), {});
  const lastBath = Number(bath?.last?.[who]?.bath?.at) || 0;
  const rows = (() => { try { return fs.readFileSync(path.join(root, '共享', '家', '洗漱日志.jsonl'), 'utf8').trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } })();
  const lastCollect = Math.max(0, ...rows.filter((r) => r.kind === 'laundry' && /^收了/.test(String(r.text || ''))).map((r) => Number(r.at) || 0));
  const baths = rows.filter((r) => r.kind === 'bath' && r.who === who && r.at > lastCollect && r.at < now - 60e3).length; // 正在洗的这一次不算（它马上自己换）

  p.on = wd.wearing;
  p.outer[p.on] = { where: 'on', wornH: Math.min(72, Math.max(0, now - (wd.wearingAt || lastBath || now)) / H) };
  p.under.since = lastBath || now;

  for (const n of UNDER) if (Number(wd.drawer[n]) > 0) p.drawer[n] = { dirty: Math.max(0, Math.min(Number(wd.drawer[n]) - 2, baths)), away: 0 };

  // 已经在洗衣间里的（11-28 以前洗的那几桶，只有一句 what）：按名字认出来的标成在洗
  const L = bath?.laundry || {};
  const busy = [...(L.washers || []), ...(L.dryers || []), ...(L.line || []), ...(L.roof || [])].filter(Boolean).map((m) => String(m.what || ''));

  for (const t of busy) if (t.includes(NAME[who]) || namedOthers(who, t).length === 0) for (const n of namesIn(wd.outer, t)) if (n !== p.on) p.outer[n] = { where: 'wash', wornH: 0 };

  return p;
}

// ── 2026-11-28 浴巾、床单也会脏（老大「全修」那批）──────────────────────────
// 浴巾：洗一回澡用一回，用到五回有股潮味；床单被套：睡十天闷、二十天有味道。洗衣服时 what 写上「浴巾 / 毛巾」「床单 / 被套 / 四件套」就换洗了（家里有备用的，洗着的时候照样有得用）。
const TOWEL_RE = /浴巾|毛巾/, SHEET_RE = /床单|被套|枕套|四件套|床品|被罩/;

/** 洗完澡用了一回浴巾。返回一句（用久了才说）。 */
export function useTowel(root, who, now, opts = {}) {
  try {
    const s = loadClothes(root, now, opts), p = s[who];
    p.linen ||= { towelUses: 0, sheetsSince: now };
    p.linen.towelUses = (Number(p.linen.towelUses) || 0) + 1;
    saveClothes(root, s);

    const n = p.linen.towelUses;

    if (n >= 8) return `你的浴巾用了 ${n} 回没洗，擦身上一股潮霉味。`;
    if (n >= 5) return `你的浴巾用了 ${n} 回，有点潮味了。`;
  } catch { /* 记不上不影响 */ }

  return '';
}

/** 洗衣服时 what 里有浴巾 / 床单：换洗了（换上备用的）。 */
export function washLinen(root, who, what, now, opts = {}) {
  const t = String(what || '');

  if (!TOWEL_RE.test(t) && !SHEET_RE.test(t)) return;

  const s = loadClothes(root, now, opts);
  const whoList = washList(who, t);

  for (const w of whoList) {
    const p = s[w];
    p.linen ||= { towelUses: 0, sheetsSince: now };

    if (TOWEL_RE.test(t)) p.linen.towelUses = 0;
    if (SHEET_RE.test(t)) p.linen.sheetsSince = now;
  }

  saveClothes(root, s);
}

/** 床单多少天没换（身上那句、看衣柜用）。 */
export function sheetDays(p, now) {
  return Math.max(0, now - (Number(p?.linen?.sheetsSince) || now)) / (24 * H);
}
