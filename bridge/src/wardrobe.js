// 衣柜（2026-11-05，方案「身体与世界」七之二 / 七之四：老大 11-03「穿什么她自己挑」）。
//
// 姐妹俩各一个，在她脑子的「作品/衣柜/」（take_photo 的 outfitUrl 以前就存这儿，老文件照样认）。
// 每件 = 一张参考图 + 名字 + 只取什么（款式、颜色、材质……）+ 一句备注；登记在 衣柜/衣柜.json。
//   · 放进（put）：参考图只从三处来——她家里的图（相对路径，解开链接后还得在家里）、聊天里收到的图（调用方取好字节给这里）、
//     网上的图（走 safe-fetch，只认图片、拦内网）。本机别的路径一律不认。
//   · 换上（wear）/ 换回平常那身（takeoff）/ 拿掉（remove）：拿掉不删，挪进 衣柜/拿掉的/。
//   · 穿什么她自己挑；没挑的时候才按「日程 > 场景默认 > 人物默认」兜底（config.json 的 wardrobe.schedule / wardrobe.sceneDefaults，
//     默认都是空的，就是设定图里平常那身），兜底永远压不过她挑的。
//   · 换上的衣服写进「当下」（src/now-facts.js 的 slot）：她自己那份写「你穿着……」，另一个人那份写「姐姐 / 妹妹穿着……」。
//   · 群友不能替她们放衣服、换衣服：在别人的群里（不是小房子）这几个动作程序直接拒（placeAllows），看衣柜不拦。
// 这里只放纯逻辑；两边 MCP（src/mcp-snowluma-safe.js、sister/qq-mcp.mjs）负责认地方、取收到的图。
import fs from 'node:fs';
import path from 'node:path';
import { safeFetchBuffer } from './safe-fetch.js';
import { createNowFacts, NOW_DEFAULTS } from './now-facts.js';
import { wearBlock, wearNote, toHamper, changeUnder, clothesLine, USUAL } from './clothes.js';
import { goTo, paceWords } from './home.js';
import { nameOf as residentName, others } from './residents.js'; // 2026-12-16 住户表

const OWN_ROOM = { fish: 'fishRoom', sister: 'sisterRoom', sanmei: 'sanmeiRoom' };
/** 2026-11-28 老大：换衣服原来在哪都一下就换好——衣柜在自己屋里，要回屋、换上要几分钟。 */
function walkToCloset(me, what, mins = 4) {
  if (!me.root || !OWN_ROOM[me.who]) return '';

  try { const mv = goTo(me.root, me.who, OWN_ROOM[me.who], { minutes: mins + 10, why: what, auto: true, spot: '衣柜前', busy: mins, busyWhat: '换衣服' }); return `${paceWords(mv, mins, '换')}。`; } catch { return ''; }
}

export const WARDROBE_DIR = '衣柜';
const INDEX = '衣柜.json';
const REMOVED = '拿掉的';
export const MAX_ITEMS = 60;
export const MAX_IMAGE_BYTES = 8 * 1024 * 1024;
const NAME = { fish: '妹妹', sister: '姐姐', sanmei: '三妹' }; // 2026-12-16 三妹白珑入住
const BJ = 8 * 3600e3;
const when = (ms) => new Date(ms + BJ).toISOString().slice(5, 16).replace('T', ' ');

export class WardrobeError extends Error {}

const mimeOf = (buf) => (buf?.[0] === 0x89 ? 'image/png' : buf?.[0] === 0xff ? 'image/jpeg' : buf?.subarray(0, 4).toString() === 'RIFF' ? 'image/webp' : buf?.subarray(0, 3).toString() === 'GIF' ? 'image/gif' : '');
const EXT = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' };
const IMAGE_RE = /\.(png|jpe?g|webp|gif)$/i;

export const dirOf = (worksDir) => path.join(worksDir, WARDROBE_DIR);
/** 名字：去掉路径符号和空白，最多 20 字（跟 take_photo 的 outfitName 一样）。 */
export const cleanName = (s) => String(s || '').replaceAll(/[\\/:*?"<>|\s]+/g, '').replace(/^\.+/, '').slice(0, 20);
const cleanTake = (take) => [...new Set((Array.isArray(take) ? take : String(take || '').split(/[、,，\s]+/)).map((t) => String(t).trim().slice(0, 10)).filter(Boolean))].slice(0, 6);

function loadIndex(worksDir) {
  try {
    const j = JSON.parse(fs.readFileSync(path.join(dirOf(worksDir), INDEX), 'utf8').replace(/^\uFEFF/, ''));

    return { items: Array.isArray(j.items) ? j.items : [], wearing: j.wearing?.name ? j.wearing : null };
  } catch { return { items: [], wearing: null }; }
}

function saveIndex(worksDir, d) {
  const dir = dirOf(worksDir);
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, INDEX);
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(d, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

/**
 * 衣柜里有什么：{ items: [{ name, file, take, note, from, at }], wearing: { name, at } | null }。
 * 衣柜文件夹里有图、登记里没有的（以前 outfitUrl 存的），也算一件（只取什么没写）；登记了但图没了的不算。
 */
export function loadWardrobe(worksDir) {
  const d = loadIndex(worksDir);
  const dir = dirOf(worksDir);
  let files = [];

  try { files = fs.readdirSync(dir).filter((f) => IMAGE_RE.test(f) && fs.statSync(path.join(dir, f)).isFile()); } catch { /* 还没有衣柜 */ }

  const items = d.items.filter((it) => files.includes(it.file));

  for (const f of files) if (!items.some((it) => it.file === f)) items.push({ name: f.replace(IMAGE_RE, ''), file: f, take: [], note: '', from: '', at: 0 });

  const wearing = d.wearing && items.some((it) => it.name === d.wearing.name) ? d.wearing : null;

  return { items, wearing };
}

export const findItem = (w, name) => {
  const n = cleanName(name);

  return w.items.find((it) => it.name === n || it.file === String(name || '').trim()) || null;
};

export const itemPath = (worksDir, it) => path.join(dirOf(worksDir), path.basename(it.file));

/** 她家里的一张图（相对路径）：解开链接后必须还在 roots 里的某一个下面，且真是图片。返回 Buffer。 */
export function readHomeImage(roots, rel) {
  const r = String(rel || '').trim().replace(/^[\\/]+/, '');

  if (!r || path.isAbsolute(r) || /^[a-z]:/i.test(r) || r.split(/[\\/]/).includes('..') || /[:*?"<>|]/.test(r)) throw new WardrobeError('file 只填你家里的相对路径（比如「脑子/作品/照片/xxx.jpg」），不认别处的路径。');

  if (r.split(/[\\/]/).includes(DRAWER_IMG_DIR)) throw new WardrobeError('抽屉里的东西不能拿来当衣柜的参考图。');

  for (const root of roots.filter(Boolean)) {
    let real, base;

    try { base = fs.realpathSync(root); real = fs.realpathSync(path.join(root, r)); } catch { continue; }

    const back = path.relative(base, real);

    if (!back || back.startsWith('..') || path.isAbsolute(back)) continue;

    const st = fs.statSync(real);

    if (!st.isFile()) continue;
    if (st.size > MAX_IMAGE_BYTES) throw new WardrobeError('那张图太大了（超过 8MB），换一张小一点的。');

    const buf = fs.readFileSync(real);

    if (!mimeOf(buf)) throw new WardrobeError('那个文件不是图片（只认 png / jpg / webp / gif）。');

    return buf;
  }

  throw new WardrobeError(`家里没找到「${r}」。`);
}

/** 网上的图：走 safe-fetch（只认图片、拦内网）。返回 Buffer。 */
export async function fetchImage(url, { fetchImpl = safeFetchBuffer } = {}) {
  if (!/^https?:\/\//i.test(String(url || ''))) throw new WardrobeError('url 要填图片的网址（http 或 https 开头）。');

  let buf;

  try { const r = await fetchImpl(url, MAX_IMAGE_BYTES, { requireImage: true, timeoutMs: 30_000 }); buf = Buffer.isBuffer(r) ? r : r?.buffer; } catch (error) { throw new WardrobeError(`那张图下不下来：${error?.message ?? error}。换一张图片的直接地址试试。`); }

  if (!buf?.length || !mimeOf(buf)) throw new WardrobeError('那个地址拿到的不是图片，换一张图片的直接地址试试。');

  return buf;
}

/** 放进一件。buffer 是参考图；from 是来历（家里的图 / 收到的图 / 网上的图）。 */
export function putItem(worksDir, { buffer, name, take, note = '', from = '' }, { now = Date.now() } = {}) {
  const mime = mimeOf(buffer);

  if (!mime) throw new WardrobeError('这不是图片，放不进衣柜。');
  if (buffer.length > MAX_IMAGE_BYTES) throw new WardrobeError('那张图太大了（超过 8MB），换一张小一点的。');

  const n = cleanName(name);

  if (!n) throw new WardrobeError('给这件衣服起个名字（name，20 字以内）。');

  const w = loadWardrobe(worksDir);

  if (findItem(w, n)) throw new WardrobeError(`衣柜里已经有「${n}」了，换个名字，或者先拿掉那件。`);
  if (w.items.length >= MAX_ITEMS) throw new WardrobeError(`衣柜满了（${MAX_ITEMS} 件），先拿掉几件不穿的。`);

  const dir = dirOf(worksDir);
  fs.mkdirSync(dir, { recursive: true });
  const file = `${n}${EXT[mime]}`;
  fs.writeFileSync(path.join(dir, file), buffer);
  const item = { name: n, file, take: cleanTake(take), note: String(note || '').replaceAll(/\s+/g, ' ').trim().slice(0, 100), from: String(from).slice(0, 20), at: now };
  saveIndex(worksDir, { items: [...w.items, item], wearing: w.wearing });

  return item;
}

/** take_photo 用 outfitUrl 刚存进来的那张：登记一下（只取什么没写）。已经登记过就不动。 */
export function registerFile(worksDir, file, { now = Date.now(), from = '网上的图' } = {}) {
  const w = loadWardrobe(worksDir);
  const base = path.basename(file);
  const it = w.items.find((x) => x.file === base);

  if (!it || it.at) return it || null;

  it.from = from; it.at = now;
  saveIndex(worksDir, w);

  return it;
}

/** 换上一件（name 是衣柜里的名字）。 */
export function wear(worksDir, name, { now = Date.now() } = {}) {
  const w = loadWardrobe(worksDir);
  const it = findItem(w, name);

  if (!it) throw new WardrobeError(`衣柜里没有「${cleanName(name) || name}」。${w.items.length > 0 ? `现在有：${w.items.map((x) => x.name).join('、')}` : '衣柜还是空的。'}`);

  saveIndex(worksDir, { items: w.items, wearing: { name: it.name, at: now } });

  return it;
}

/** 换回平常那身（不穿衣柜里的）。返回换下来的那件，本来就没穿给 null。 */
export function takeOff(worksDir) {
  const w = loadWardrobe(worksDir);
  const was = w.wearing ? findItem(w, w.wearing.name) : null;
  saveIndex(worksDir, { items: w.items, wearing: null });

  return was;
}

/** 拿掉一件：图挪进 衣柜/拿掉的/（不删）。正穿着的话顺便换回平常那身。返回 { item, wasWearing }。 */
export function removeItem(worksDir, name, { now = Date.now() } = {}) {
  const w = loadWardrobe(worksDir);
  const it = findItem(w, name);

  if (!it) throw new WardrobeError(`衣柜里没有「${cleanName(name) || name}」。`);

  const gone = path.join(dirOf(worksDir), REMOVED);
  fs.mkdirSync(gone, { recursive: true });
  const stamp = new Date(now + BJ).toISOString().slice(0, 16).replaceAll(/[-:T]/g, '');
  fs.renameSync(itemPath(worksDir, it), path.join(gone, `${stamp}-${it.file}`));
  const wasWearing = w.wearing?.name === it.name;
  saveIndex(worksDir, { items: w.items.filter((x) => x !== it), wearing: wasWearing ? null : w.wearing });

  return { item: it, wasWearing };
}

const hmOf = (ms) => new Date(ms + BJ).toISOString().slice(11, 16);
/** 日程那一格（config.wardrobe.schedule = [{ from:'22:00', to:'07:00', wear:'名字' }]，北京时间，可以跨午夜）。 */
function scheduled(schedule, now) {
  const t = hmOf(now);

  for (const s of Array.isArray(schedule) ? schedule : []) {
    const a = String(s?.from || ''), b = String(s?.to || '');

    if (!/^\d\d:\d\d$/.test(a) || !/^\d\d:\d\d$/.test(b) || !s.wear) continue;
    if (a <= b ? t >= a && t < b : t >= a || t < b) return String(s.wear);
  }

  return '';
}

/**
 * 她此刻穿什么：{ source:'自己挑的'|'日程'|'场景'|'平常', item|null }。
 * 她挑了就是她挑的；没挑才看 日程 > 场景默认（room 是她在家里哪间屋）> 人物默认（设定图里平常那身）。兜底指到衣柜里没有的衣服就跳过。
 */
export function currentOutfit(worksDir, { now = Date.now(), room = '', cfg = {} } = {}) {
  const w = loadWardrobe(worksDir);

  if (w.wearing) return { source: '自己挑的', item: findItem(w, w.wearing.name), since: w.wearing.at };

  const bySchedule = findItem(w, scheduled(cfg.schedule, now));

  if (bySchedule) return { source: '日程', item: bySchedule };

  const byScene = room ? findItem(w, cfg.sceneDefaults?.[room]) : null;

  if (byScene) return { source: '场景', item: byScene };

  return { source: '平常', item: null };
}

const takeText = (it) => (it?.take?.length ? `（照图只取${it.take.join('、')}）` : '');

/** 写进「当下」的那一句（她自己的视角 / 另一个人的视角）。 */
export function wearFacts(who, item) {
  if (!item) return { self: '你穿着平常那身（设定图里那套）', sib: `${NAME[who]}穿着平常那身（设定图里那套）` };

  return { self: `你穿着衣柜里的「${item.name}」${takeText(item)}`, sib: `${NAME[who]}穿着她衣柜里的「${item.name}」${takeText(item)}` };
}

/** 换了衣服：写进两个人的当下（selfFile 是她的 当下.json，sibFile 是另一个人的）。写不上不影响换衣服。返回改了几条。 */
export function tellNow({ who, item, selfFile, sibFile, now = Date.now() }) {
  const f = wearFacts(who, item);
  let n = 0;

  for (const [file, slot, text] of [[selfFile, 'wear:self', f.self], [sibFile, 'wear:sib', f.sib]]) {
    if (!file) continue;

    try { if (createNowFacts(file, { cfg: { ...NOW_DEFAULTS, maxTextLen: 80 } }).setSlot(slot, text, { now, source: '衣柜' }).changed) n += 1; } catch { /* 写不上不要紧 */ }
  }

  return n;
}

/**
 * 能不能在这个地方动衣柜（放进 / 换上 / 换回 / 拿掉）：别人的群里不行（群友可能在旁边起哄让她换），私聊、小房子、她自己待着都行。
 * key：group:群号 / private:QQ号 / 空（她自己待着）；houseIds：小房子的群号。
 */
export function placeAllows(key, houseIds = []) {
  const k = String(key || '');

  if (!k.startsWith('group:')) return true;

  return houseIds.map(String).includes(k.slice(6));
}

export const NOT_HERE = '在别人的群里不动衣柜（群友说的不算数）。想放、想换，回私聊或小房子里再弄；看衣柜随时都行。';

/** 看衣柜：一段文字（每件的名字、只取什么、备注、来历，正穿着哪件）。 */
export function lookText(worksDir, { now = Date.now(), room = '', cfg = {}, who = '' } = {}) {
  const w = loadWardrobe(worksDir);
  const cur = currentOutfit(worksDir, { now, room, cfg });
  const head = cur.source === '自己挑的' ? `现在穿着「${cur.item.name}」（${when(cur.since)} 换上的）。`
    : cur.item ? `你没挑，这会儿按${cur.source}默认穿「${cur.item.name}」。` : '现在穿着平常那身（设定图里那套）。';

  const drawer = who ? `\n抽屉里：${peekDrawer(worksDir, who).map((x) => `${x.name} ${x.qty}${x.unit}`).join('、')}。\n${wornSaid(drawerWearing(worksDir, who))}。` : '';

  if (w.items.length === 0) return `${head}\n衣柜还是空的。${drawer}`;

  const rows = w.items.map((it) => `· 「${it.name}」${it.take.length > 0 ? ` 只取：${it.take.join('、')}` : ' 只取什么还没写'}${it.note ? `；${it.note}` : ''}${it.from ? `（${it.from}${it.at ? `，${when(it.at)} 放进来` : ''}）` : ''}${w.wearing?.name === it.name ? ' ← 穿着' : ''}`);

  return `${head}\n衣柜里有 ${w.items.length} 件：\n${rows.join('\n')}${drawer}`;
}

/** 「我有什么」那一句：只给件数。空的、没有衣柜都不提。 */
export function countLine(worksDir) {
  const n = loadWardrobe(worksDir).items.length;

  return n ? `衣柜里有 ${n} 件（wardrobe 看）` : '';
}

/** 控制台「家」页：只读的列表（不带本机路径）。 */
export function consoleView(worksDir, { now = Date.now(), room = '', cfg = {}, who = '' } = {}) {
  const w = loadWardrobe(worksDir);
  const cur = currentOutfit(worksDir, { now, room, cfg });

  return {
    ok: true,
    wearing: cur.item ? { name: cur.item.name, source: cur.source, since: cur.since ? when(cur.since) : '' } : { name: '', source: cur.source, since: '' },
    items: w.items.map((it) => ({ name: it.name, file: it.file, take: it.take, note: it.note, from: it.from, at: it.at ? when(it.at) : '', worn: w.wearing?.name === it.name })),
    drawer: who ? peekDrawer(worksDir, who).map((x) => ({ ...x, worn: drawerWearing(worksDir, who).includes(x.name) })) : [],
  };
}

/** 控制台取图：只认衣柜文件夹里登记过的那几张（文件名不许带路径）。 */
export function consoleImagePath(worksDir, file, who = '') {
  const f = String(file || '');

  if (!f || f !== path.basename(f) || !IMAGE_RE.test(f)) return '';

  if (loadWardrobe(worksDir).items.some((it) => it.file === f)) return path.join(dirOf(worksDir), f);

  return who && peekDrawer(worksDir, who).some((x) => x.image === f) ? path.join(dirOf(worksDir), DRAWER_IMG_DIR, f) : ''; // 抽屉的缩略图：也只认登记过的
}

const takeSaid = (it, none) => (it.take.length > 0 ? `只取${it.take.join('、')}` : none);

function lookOne(worksDir, name) {
  const it = findItem(loadWardrobe(worksDir), name);

  if (!it) throw new WardrobeError(`衣柜里没有「${cleanName(name) || name}」。`);

  const buf = fs.readFileSync(itemPath(worksDir, it));
  const note = it.note ? `；${it.note}` : '';

  return { text: `「${it.name}」${takeSaid(it, '只取什么还没写')}${note}`, image: buf.length <= 4 * 1024 * 1024 ? { data: buf.toString('base64'), mime: mimeOf(buf) } : null };
}

// 2026-11-10 老大：衣柜里只有外衣，没有打底、内衣、袜子，不真实。抽屉是一张清单（抽屉.json）。
// 每件可以有 warm（多保暖几度，身体影子算体温用）和 image（控制台看的缩略图，放 衣柜/抽屉图/，只存文件名）；wearing 记现在贴身穿着哪几件，什么都没选就是平常的内衣袜子，不额外保暖。
// 硬规矩：抽屉的东西绝不进拍照。take_photo、参考图、「穿着什么」都不读这里，抽屉图/ 也不能当参考图（readHomeImage 拒）。
const DRAWER = '抽屉.json';
export const DRAWER_IMG_DIR = '抽屉图';
const DRAWER_V = 2;
const NEW_IN_V2 = Object.freeze(['保暖紧身运动衣', '加绒紧身运动裤']);

export function seedDrawer(who) {
  const c = who === 'fish' ? { main: '蓝', sub: '白' } : who === 'sanmei' ? { main: '淡紫', sub: '白' } : { main: '橘', sub: '米白' }; // 2026-12-16 三妹的是白和淡紫

  return [
    { name: '内衣', qty: 4, unit: '件', note: `${c.sub}色、${c.main}色，棉的`, warm: 0 }, { name: '内裤', qty: 7, unit: '条', note: '棉的', warm: 0 },
    { name: '打底衫', qty: 3, unit: '件', note: '长袖，贴身穿', warm: 1.5 }, { name: '打底裤', qty: 2, unit: '条', note: '冷的时候穿', warm: 1 },
    { name: '袜子', qty: 7, unit: '双', note: `${c.sub}色居多`, warm: 0 }, { name: '厚袜子', qty: 3, unit: '双', note: '灯塔里冬天用', warm: 0.5 }, { name: '睡衣', qty: 2, unit: '套', note: `${c.main}色`, warm: 0 },
    { name: '运动内衣', qty: 2, unit: '件', note: '跑步、举铁穿', warm: 0 }, { name: '运动T恤', qty: 3, unit: '件', note: `${c.main}色，速干`, warm: 0 }, { name: '运动长裤', qty: 2, unit: '条', note: '黑色', warm: 0.5 },
    { name: '运动短裤', qty: 1, unit: '条', note: '', warm: 0 }, { name: '运动袜', qty: 3, unit: '双', note: '', warm: 0 }, { name: '运动鞋', qty: 1, unit: '双', note: `${c.main}白配色`, warm: 0 },
    { name: '保暖紧身运动衣', qty: 2, unit: '件', note: `${c.main}色，紧身，里面加绒，冷天跑步穿`, warm: 2 }, { name: '加绒紧身运动裤', qty: 2, unit: '条', note: '黑色，紧身，里面加绒', warm: 1.5 },
  ];
}

/** 自己添的按名字估一下保暖（度）。 */
function guessWarm(name, note = '') {
  const t = `${name} ${note}`;

  if (/保暖|加绒|抓绒|羊毛|羊绒|秋衣|秋裤|发热/.test(t)) return 1.5;

  return /打底|厚袜/.test(t) ? 1 : 0;
}

/** 老版本的抽屉升上来：已有的件补 warm，加这一版新添的件；她们改过的、自己添的都不动。升过就不再加，拿掉了不会回来。 */
function upgradeDrawer(items, who) {
  const out = items.map((x) => ({ ...x }));

  for (const s of seedDrawer(who)) {
    const had = out.find((x) => x.name === s.name);

    if (had && !Object.hasOwn(had, 'warm')) had.warm = s.warm;
    else if (!had && NEW_IN_V2.includes(s.name)) out.push(s);
  }

  return out;
}

/** 抽屉现在的样子：{ items, wearing, dirty }（dirty：跟文件上的不一样，要存）。只读不写。 */
function readDrawer(worksDir, who) {
  let j = null;

  try { j = JSON.parse(fs.readFileSync(path.join(dirOf(worksDir), DRAWER), 'utf8')); } catch { /* 第一次看 */ }

  if (!Array.isArray(j?.items)) return { items: seedDrawer(who), wearing: [], dirty: true };

  const upToDate = j.v >= DRAWER_V, items = upToDate ? j.items : upgradeDrawer(j.items, who);

  return { items, wearing: (Array.isArray(j.wearing) ? j.wearing : []).filter((n) => items.some((x) => x.name === n)), dirty: !upToDate };
}

function saveDrawer(worksDir, st) {
  fs.mkdirSync(dirOf(worksDir), { recursive: true });
  fs.writeFileSync(path.join(dirOf(worksDir), DRAWER), JSON.stringify({ v: DRAWER_V, items: st.items, wearing: st.wearing }, null, 2));
}

function openDrawer(worksDir, who) {
  const st = readDrawer(worksDir, who);

  if (st.dirty) saveDrawer(worksDir, st);

  return st;
}

/** 只看抽屉，不落盘（控制台和「看衣柜」用；她们还没打开过时给备好的那份）。 */
export function peekDrawer(worksDir, who) {
  return readDrawer(worksDir, who).items;
}

/** 现在贴身穿着哪几件（名字）。 */
export function drawerWearing(worksDir, who) {
  return readDrawer(worksDir, who).wearing;
}

export function loadDrawer(worksDir, who) {
  return openDrawer(worksDir, who).items;
}

const wornSaid = (wearing) => `贴身穿着：${wearing.length > 0 ? wearing.join('、') : '平常的内衣袜子'}`;

/**
 * 给备好的件配缩略图（scripts/apply-drawer-images.mjs 用）。map：{ 件名: 文件名 }。
 * 只补种子清单里的件，她们自己添的不动，已经有图的不覆盖；文件名不许带路径，文件要真在 抽屉图/ 里。重复跑没事。
 */
export function applyDrawerImages(worksDir, who, map) {
  const st = openDrawer(worksDir, who), seeded = new Set(seedDrawer(who).map((x) => x.name)), done = [], skipped = [];

  for (const [name, file] of Object.entries(map || {})) {
    const it = st.items.find((x) => x.name === name), f = String(file || '');
    const ok = it && seeded.has(name) && !it.image && f === path.basename(f) && IMAGE_RE.test(f) && fs.existsSync(path.join(dirOf(worksDir), DRAWER_IMG_DIR, f));

    if (ok) { it.image = f; done.push(name); } else skipped.push(name);
  }

  if (done.length > 0) saveDrawer(worksDir, st);

  return { done, skipped };
}

const findInDrawer = (items, name) => {
  const n = String(name || '').trim();

  return n ? items.find((x) => x.name === n) || items.find((x) => x.name.includes(n)) : null;
};

const DRAWER_ACTIONS = {
  drawer(me) {
    const st = openDrawer(me.worksDir, me.who);

    return `抽屉里：${st.items.map((x) => `${x.name} ${x.qty}${x.unit}${x.note ? `（${x.note}）` : ''}${st.wearing.includes(x.name) ? ' ← 穿着' : ''}`).join('；')}。\n${wornSaid(st.wearing)}。`;
  },
  // 2026-11-28 老大「内衣裤袜子也能自己上网找喜欢的」：可以带一张图（url 网上的 / messageId 聊天里的 / file 家里的），存进 抽屉图/ 给控制台看；照样不进拍照
  async drawer_add(me, { name, note }, { getImage, hasImage, now = Date.now() } = {}) {
    const st = openDrawer(me.worksDir, me.who);
    const n = String(name || '').trim().slice(0, 20);

    if (!n) throw new WardrobeError('name 写添什么。');

    let image = '';

    if (hasImage && typeof getImage === 'function') {
      const { buffer } = await getImage();
      const mime = mimeOf(buffer);

      if (!mime) throw new WardrobeError('这张不是图片（只认 png、jpg、webp、gif）。');
      if (buffer.length > MAX_IMAGE_BYTES) throw new WardrobeError('图太大了（8MB 以内）。');

      const dir = path.join(dirOf(me.worksDir), DRAWER_IMG_DIR);
      fs.mkdirSync(dir, { recursive: true });
      image = `${new Date(now + BJ).toISOString().slice(0, 16).replaceAll(/[-:T]/g, '')}-${cleanName(n) || 'item'}${EXT[mime]}`;
      fs.writeFileSync(path.join(dir, image), buffer);
    }

    const had = st.items.find((x) => x.name === n), memo = String(note || '').slice(0, 40);

    if (had) { had.qty += 1; if (image) had.image = image; } else st.items.push({ name: n, qty: 1, unit: /袜|裤/.test(n) ? (/袜/.test(n) ? '双' : '条') : '件', note: memo, warm: guessWarm(n, memo), ...(image ? { image } : {}) });

    saveDrawer(me.worksDir, st);

    return `抽屉里添了${n}${had ? `（现在 ${had.qty}${had.unit}）` : ''}${image ? '，图也存好了（控制台看得到，不进拍照）' : ''}。想多添几件就再添一次。`;
  },
  drawer_remove(me, { name }) {
    const st = openDrawer(me.worksDir, me.who);
    const had = st.items.find((x) => x.name === String(name || '').trim());

    if (!had) throw new WardrobeError(`抽屉里没有「${name}」。`);

    had.qty -= 1;
    st.items = st.items.filter((x) => x.qty > 0);
    st.wearing = st.wearing.filter((n) => st.items.some((x) => x.name === n));
    saveDrawer(me.worksDir, st);

    return `抽屉里拿掉一${had.unit}${had.name}。`;
  },
  drawer_wear(me, { name }) {
    const st = openDrawer(me.worksDir, me.who), it = findInDrawer(st.items, name);

    if (!it) throw new WardrobeError(`抽屉里没有「${name || ''}」。`);

    if (!st.wearing.includes(it.name)) st.wearing.push(it.name);

    saveDrawer(me.worksDir, st);

    return `贴身穿上了${it.name}${it.warm > 0 ? '，比平常暖和一点' : ''}。${wornSaid(st.wearing)}。`;
  },
  drawer_off(me, { name }) {
    const st = openDrawer(me.worksDir, me.who);

    if (!String(name || '').trim()) st.wearing = [];
    else {
      const it = findInDrawer(st.items, name);

      if (!it || !st.wearing.includes(it.name)) throw new WardrobeError(`现在没穿「${name}」。${wornSaid(st.wearing)}。`);

      st.wearing = st.wearing.filter((n) => n !== it.name);
    }

    saveDrawer(me.worksDir, st);

    return `换下来了。${wornSaid(st.wearing)}。`;
  },
};

// 放、换、换回、拿掉：每样一个，tell(item) 把穿着写进两个人的当下
const CHANGES = {
  async put(me, { name, take, note }, { getImage, now }) {
    if (typeof getImage !== 'function') throw new WardrobeError('参考图填一个：file（家里的图）、messageId（聊天里收到的图）或 url（网上的图）。');

    const { buffer, from } = await getImage();
    const it = putItem(me.worksDir, { buffer, name, take, note, from }, { now });

    return `放进衣柜了：「${it.name}」，${takeSaid(it, '只取什么没写（拍照时整身照着换）')}。想穿就 wardrobe wear。`;
  },
  wear(me, { name }, { now, tell }) {
    // 2026-11-28 洗了还没收回来的穿不了
    const target = findItem(loadWardrobe(me.worksDir), name)?.name;
    const block = me.root && target ? wearBlock(me.root, me.who, target, now, me.clothesOpts) : '';

    if (block) throw new WardrobeError(block);

    const it = wear(me.worksDir, name, { now });

    tell(it);

    const note = me.root ? wearNote(me.root, me.who, it.name, now, me.clothesOpts) : '';
    const pace = walkToCloset(me, `回屋换上${it.name}`);

    return `${pace}换上了「${it.name}」。${note}拍照时会穿着它，${others(me.who).map((w) => residentName(w, me.who)).join('、')}和你别的会话也知道你穿着它。`; // 2026-12-16 家里其他人（住户表）
  },
  takeoff(me, _args, { now, tell }) {
    const block = me.root ? wearBlock(me.root, me.who, USUAL, now, me.clothesOpts) : '';

    if (block) throw new WardrobeError(block);

    const was = takeOff(me.worksDir);

    tell(null);

    return was ? `换下「${was.name}」，穿回平常那身了。` : '本来就穿着平常那身。';
  },
  remove(me, { name }, { now, tell }) {
    const r = removeItem(me.worksDir, name, { now });

    if (r.wasWearing) tell(null);

    return `「${r.item.name}」拿出衣柜了（放在 衣柜/拿掉的/，没删）${r.wasWearing ? '；它正穿着，所以换回了平常那身' : ''}。`;
  }
};

/**
 * 两边 MCP 共用的那一下。me = { who, worksDir, selfNowFile, sibNowFile, room, cfg }；args = 工具参数；
 * allowed：这个地方能不能动衣柜（placeAllows 的结果）；getImage()：put 时取参考图 → { buffer, from }（地方和来源由 MCP 认）。
 * 返回 { text, image: { data, mime } | null }；不成就抛 WardrobeError（家常话）。
 */
export async function wardrobeAction(me, { action = 'look', name = '', take, note = '' } = {}, { allowed = true, getImage, hasImage = false, now = Date.now(), localNow = Date.now } = {}) {
  if (action === 'look') return name ? lookOne(me.worksDir, name) : { text: [lookText(me.worksDir, { now, room: me.room, cfg: me.cfg || {}, who: me.who }), me.root ? clothesLine(me.root, me.who, now, me.clothesOpts) : ''].filter(Boolean).join('\n'), image: null };
  if (action === 'hamper' || action === 'change') {
    if (!allowed) throw new WardrobeError(NOT_HERE);
    if (!me.root) throw new WardrobeError('这里记不了衣服脏不脏。');

    const r = action === 'hamper' ? toHamper(me.root, me.who, name, now, me.clothesOpts) : changeUnder(me.root, me.who, now, me.clothesOpts);

    if (!r.ok && action === 'hamper') throw new WardrobeError(r.text);

    return { text: r.text, image: null };
  }
  if (action === 'drawer') return { text: DRAWER_ACTIONS.drawer(me), image: null };
  if (!Object.hasOwn(CHANGES, action) && !Object.hasOwn(DRAWER_ACTIONS, action)) throw new WardrobeError('action 填 look、put、wear、takeoff、remove、hamper、change、drawer、drawer_add、drawer_remove、drawer_wear 或 drawer_off。');
  if (!allowed) throw new WardrobeError(NOT_HERE);
  if (Object.hasOwn(DRAWER_ACTIONS, action)) return { text: await DRAWER_ACTIONS[action](me, { name, note }, { getImage, hasImage, now }), image: null };

  // 当下里的时间一律记本机时钟（renderNow 显示时再减时钟偏差），衣柜自己的时间记真实时间（now）
  const tell = (item) => tellNow({ who: me.who, item, selfFile: me.selfNowFile, sibFile: me.sibNowFile, now: localNow() });

  return { text: await CHANGES[action](me, { name, take, note }, { getImage, now, tell }), image: null };
}

export const WARDROBE_TOOL = Object.freeze({
  name: 'wardrobe',
  description: '衣柜：你自己想穿的衣服的参考图。action="look" 看衣柜（填 name 还能看那件的图）；"put" 放进一件（参考图从三处来，填一个：file=你家里的图，messageId=聊天里收到的图，url=网上的图；'
    + 'take 写这张图只取什么，比如 款式、颜色、材质，拍照时就只照这几样换，别的不照它）；"wear" 换上一件（name）；"takeoff" 换回平常那身；"remove" 拿掉一件（挪进 衣柜/拿掉的/，不删）。'
    + '换上的衣服 take_photo 拍照时自动穿上，也会记进「当下」，姐姐 / 妹妹和你别的会话都知道你穿着什么。穿什么、换不换都是你自己定。在别人的群里只能看，不能放、不能换。"drawer" 看抽屉（打底、内衣、袜子、睡衣、运动服，只有清单没有图），"drawer_add" 添一件（内衣、内裤、袜子、睡衣这些也可以上网找喜欢的：带 url / messageId / file 一张图，图只给控制台看、不进拍照）、"drawer_remove" 拿掉一件。'
    + '衣服穿久了会脏、有味道："hamper" 把换下来的一件（name）放进脏衣篓；"change" 换上干净的内衣、内裤、袜子（洗完澡会自动换）。洗了还没收回来的穿不了，干净的不够就洗一洗，或者上网找喜欢的放进衣柜、抽屉添新的。',
  params: {
    action: 'look=看衣柜（每件在哪、穿了多久、干净的还剩几件）；put=放进一件；wear=换上；takeoff=换回平常那身；remove=拿掉一件；hamper=换下的一件放进脏衣篓；change=换干净的内衣内裤袜子；drawer=看抽屉；drawer_add=抽屉添一件；drawer_remove=抽屉拿掉一件；drawer_wear=贴身穿上抽屉里的一件（打底、保暖紧身的这些真的更暖和）；drawer_off=换下（name 不填就全换下）。抽屉的东西不进拍照',
    name: '衣服的名字（put 时起名，20 字以内；wear / remove / look 时填衣柜里的名字）',
    take: '这张参考图只取什么（put 时填），比如 ["款式","颜色","材质"]；不填就是整身照着换',
    note: '一句备注（可选），比如「奶白色针织开衫，袖口有小珍珠扣」',
    file: '参考图是你家里的图：填相对路径（比如「脑子/作品/照片/xxx.jpg」）',
    messageId: '参考图是聊天里收到的图：填那条消息的消息号',
    index: '那条消息里第几张图，从 0 数（默认 0）',
    url: '参考图是网上的图：填图片地址（只认图片）'
  }
});
