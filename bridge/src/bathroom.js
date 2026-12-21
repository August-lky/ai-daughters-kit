// 灯塔家的洗漱和日用品（2026-11-08 老大：「光做了厨房，厕所和浴室用品都没加上，她俩不知道得有多久没洗澡了」，
// 又让「对着人体系统顺手排查还缺什么生活用品」）。
//
// 屋子早就有（home.js）：一楼卫生间（马桶、洗手池）、二楼浴室（1.8 米大浴缸、门口「有人」的牌子）、储物间、洗衣间。缺的是里面的东西和洗漱这些事。
// 这里管：
//   1. 东西：洗澡洗头的、刷牙洗脸的、护肤的（海边风大日头毒）、卫生纸、卫生巾（周期）、药箱（感冒发烧吃坏肚子、磕了碰了、晕船）、
//      暖水袋（冷、经期肚子疼）、洗衣的。放在哪、还剩多少，用了就少，快没了照实说，她们自己添（action="add"，跟厨房一样）。
//   2. 事：泡澡 / 冲澡（洗不洗头）、刷牙、洗脸护肤、上厕所、用一样东西（吃药、贴创可贴、灌暖水袋……）。
//      做的时候顺手把她挪到那间屋（浴室门口的牌子翻到「有人」，不锁）；记下上次什么时候洗的。
//   3. 身体（影子）：上厕所 → 膀胱清空、泡澡 → 泡在热水里（physio/shadow.js 读 动静-<who>.jsonl 和 在哪-<who>.json）。
// 什么时候洗、洗不洗、用什么都是她们自己定，这里只给事实：上次洗澡是哪天、东西还剩多少。叫醒时只在两天以上没洗澡时提一句事实。
// 只读写 共享/家/洗漱.json 和 共享/家/洗漱日志.jsonl，第一次打开时种一份「老大备的」，之后全由她们添减。不调模型、不联网。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { addTrash, setHolding } from './trash.js';
import { isMovedIn, isResident } from './residents.js'; // 2026-12-16 住户表
import { takeForWash, backFromWash, piecesFromText, piecesText, changeUnder, SOUR_AFTER_H, useTowel, washLinen, loadClothes, saveClothes } from './clothes.js';
import { HOME_DIR_NAME, HOUSE, roomName, goTo, readWhere, homeMoment, addRoomStuff, addHomeLineExtra, paceWords, hmHost, onStop, stopText, settleWhere, CUT_SHORT } from './home.js';

const BJ = 8 * 3600e3;
const DAY = 86_400e3;
const MAX_ITEMS = 300;
const LOG_MAX_BYTES = 300 * 1024;
const LOG_KEEP_LINES = 1200;

const stateFile = (root) => path.join(root, HOME_DIR_NAME, '洗漱.json');
const logFile = (root) => path.join(root, HOME_DIR_NAME, '洗漱日志.jsonl');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

const clip = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);
const newId = () => `b${Date.now().toString(36)}${crypto.randomBytes(3).toString('hex')}`;
const WHO_NAME = { fish: '妹妹', sister: '姐姐', sanmei: '三妹', owner: '老大' };
const nameOf = (who) => WHO_NAME[who] || clip(who, 10) || '有人';
const otherOf = (who) => (who === 'fish' ? 'sister' : 'fish');
const PEOPLE = Object.freeze(['fish', 'sister', 'sanmei']); // 2026-12-16 三妹白珑入住：洗漱用品、上次洗澡这些按人记

/** with 里写的是谁（可多个）。姐妹俩写「姐 / 妹」照旧是对方；写三妹 / 白珑是三妹；三妹写大姐 / 二姐。 */
function withWhoOf(who, withWho) {
  const out = new Set();

  for (const w0 of Array.isArray(withWho) ? withWho : []) {
    const w = String(w0);

    if (PEOPLE.includes(w)) out.add(w);
    else if (/三妹|白珑|sanmei/.test(w)) out.add('sanmei');
    else if (/大姐/.test(w)) out.add('sister');
    else if (/二姐/.test(w)) out.add('fish');
    else if (/姐|妹|fish|sister/.test(w)) out.add(who === 'fish' || who === 'sister' ? otherOf(who) : /妹|鱼|fish/.test(w) ? 'fish' : 'sister');
  }

  out.delete(who);

  return [...out];
}

/** add 时 owner 写的是谁（'' = 大家共用）。 */
function ownerOfRaw(raw) {
  const o = String(raw ?? '');

  if (PEOPLE.includes(o)) return o;
  if (/三妹|白珑|龙/.test(o)) return 'sanmei';
  if (/二姐/.test(o)) return 'fish';
  if (/姐/.test(o)) return 'sister';
  if (/妹|鱼/.test(o)) return 'fish';

  return '';
}
const r2 = (x) => Math.round(Number(x) * 100) / 100;

/** 真时间：now（本机）- skew（跟 kitchen.js 一个读法）。 */
function clockOf(root, { now = Date.now(), skewMs } = {}) {
  let skew = Number(skewMs);

  if (!Number.isFinite(skew)) { try { skew = Number(JSON.parse(fs.readFileSync(path.join(root, 'state', 'clock-skew.json'), 'utf8')).skewMs) || 0; } catch { skew = 0; } }

  return { now, rnow: now - skew };
}

const bjText = (ms) => { const d = new Date(ms + BJ);

 return `${d.getUTCMonth() + 1}月${d.getUTCDate()}日 ${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`; };

/** 「今天 08:12」「昨天 21:40」「3 天前（11月5日 21:40）」 */
export function agoText(at, rnow) {
  if (!at) return '';

  const day = (ms) => Math.floor((ms + BJ) / DAY);
  const d = day(rnow) - day(at), hm = bjText(at).slice(-5);

  if (d <= 0) return `今天 ${hm}`;
  if (d === 1) return `昨天 ${hm}`;
  if (d === 2) return `前天 ${hm}`;

  return `${d} 天前（${bjText(at)}）`;
}

// ── 1. 放在哪、什么种类 ─────────────────────────────────────────────────────
export const PLACES = Object.freeze({
  wcSink: { room: 'wc', name: '洗手池台面' },
  wcCabinet: { room: 'wc', name: '洗手池上面的镜柜' },
  wcPaper: { room: 'wc', name: '马桶边的纸巾架' },
  tubShelf: { room: 'bath', name: '浴缸边的架子' },
  towelRack: { room: 'bath', name: '毛巾架' },
  bathCabinet: { room: 'bath', name: '浴室柜' },
  medBox: { room: 'storage', name: '药箱' },
  storageShelf: { room: 'storage', name: '靠门的矮柜' },
  laundryShelf: { room: 'laundry', name: '洗衣机上面的架子' },
  // 2026-11-08 老大：一楼加淋浴、二楼三分离、洗衣间扩出晾衣区（新的放后面，别改认位置的先后）
  wcShower: { room: 'wc', name: '一楼淋浴间的架子' },
  wcTowel: { room: 'wc', name: '一楼的毛巾杆' },
  bathBasin: { room: 'bath', name: '洗手台台面' },
  bathMirror: { room: 'bath', name: '洗手台上面的镜柜' },
  bathPaper: { room: 'bath', name: '二楼马桶边的纸巾架' },
  showerShelf: { room: 'bath', name: '二楼淋浴间的架子' },
  bathLinen: { room: 'bath', name: '布草柜' },
  dryerShelf: { room: 'laundry', name: '烘干机上面的架子' },
  // 2026-11-28 老大：洗衣间并进家政间（洗衣家政间），打扫的家伙都在这儿
  utilityCabinet: { room: 'utility', name: '家政柜' },
  mopSink: { room: 'utility', name: '拖把池边的挂钩' }
});
export const PLACE_IDS = Object.freeze(Object.keys(PLACES));
// 用具：用了不会少（牙刷、毛巾、吹风机、体温计、暖水袋……）；别的用了按量扣
export const KINDS = Object.freeze(['洗护', '卫生用品', '药', '用具', '洗衣', '其他']);

export function guessKind(name) {
  const n = String(name || '');

  if (/洗衣|柔顺|消毒液|漂白|烘干|除菌|去渍/.test(n)) return '洗衣';
  if (/药|片$|冲剂|胶囊|散$|膏药|创可贴|碘伏|酒精|纱布|眼药水/.test(n)) return '药';
  if (/卫生纸|纸巾|卫生巾|护垫|棉签|湿巾|化妆棉/.test(n)) return '卫生用品';
  if (/牙刷|毛巾|浴巾|[梳杯夹篓镜]|吹风|指甲|体温计|暖水袋|发绳|发夹|浴帽|拖鞋|润唇|抹布|拖把|扫帚|簸箕|吸尘器|掸子|水桶|手套/.test(n)) return '用具';
  if (/洗发|护发|沐浴|香皂|肥皂|洗手|牙膏|漱口水|洗面|面霜|乳|霜|精华|水$|防晒|浴盐|泡泡|发油|发膜/.test(n)) return '洗护';

  return '其他';
}

export function defaultPlace(kind, name = '') {
  const n = String(name);

  switch (kind) {
  case '药': { return 'medBox'; }

  case '洗衣': { return 'laundryShelf'; }

  case '卫生用品': { return /卫生纸|纸巾/.test(n) ? 'wcPaper' : /卫生巾|护垫/.test(n) ? 'bathCabinet' : 'wcCabinet'; }

  case '用具': { return /浴巾|毛巾|浴帽/.test(n) ? 'towelRack' : /吹风/.test(n) ? 'bathCabinet' : /暖水袋/.test(n) ? 'storageShelf' : /体温计/.test(n) ? 'medBox' : /夹|篓/.test(n) ? 'laundryShelf' : 'wcSink'; }

  case '洗护': { return /洗发|护发|沐浴|浴盐|泡泡|身体乳|发膜/.test(n) ? 'tubShelf' : /洗手|牙膏|洗面|漱口/.test(n) ? 'wcSink' : 'wcCabinet'; }

  default: { return 'storageShelf'; }
  }
}

/** 「浴室」「架子」「药箱」都认；认不出返回 ''。 */
export function resolvePlace(p) {
  const s = clip(p, 20);

  if (!s) return '';
  if (Object.hasOwn(PLACES, s)) return s;

  const hit = PLACE_IDS.find((id) => PLACES[id].name === s) || PLACE_IDS.find((id) => PLACES[id].name.includes(s) || s.includes(PLACES[id].name));

  if (hit) return hit;
  if (/淋浴/.test(s)) return /一楼/.test(s) ? 'wcShower' : 'showerShelf';
  if (/洗手台/.test(s)) return 'bathBasin';
  if (/烘干|晾衣/.test(s)) return 'dryerShelf';
  if (/布草/.test(s)) return 'bathLinen';
  if (/浴缸|架子/.test(s)) return 'tubShelf';
  if (/毛巾/.test(s)) return 'towelRack';
  if (/浴室/.test(s)) return 'bathCabinet';
  if (/镜/.test(s)) return 'wcCabinet';
  if (/洗手池|卫生间|厕所/.test(s)) return 'wcSink';
  if (/药/.test(s)) return 'medBox';
  if (/洗衣/.test(s)) return 'laundryShelf';
  if (/储物/.test(s)) return 'storageShelf';

  return '';
}

// ── 2. 老大备的那一份（第一次打开时种，只种一次）─────────────────────────────
// [名字, 种类, 数量, 单位, 位置, 谁的（''=两人共用）, 备注]
const SEED = [
  ['洗手液', '洗护', 500, '毫升', 'wcSink', '', ''],
  ['牙膏', '洗护', 240, '克', 'wcSink', '', '两支'],
  ['牙刷', '用具', 1, '支', 'wcSink', 'sister', '橘色的'],
  ['牙刷', '用具', 1, '支', 'wcSink', 'fish', '青色的'],
  ['漱口杯', '用具', 2, '个', 'wcSink', '', '一橘一青'],
  ['洗面奶', '洗护', 200, '克', 'wcSink', '', ''],
  ['擦手毛巾', '用具', 1, '条', 'wcSink', '', ''],
  ['面霜', '洗护', 100, '克', 'wcCabinet', '', ''],
  ['护手霜', '洗护', 120, '克', 'wcCabinet', '', '海风吹得手干'],
  ['防晒霜', '洗护', 60, '克', 'wcCabinet', '', '上外廊、露台晒太阳用'],
  ['润唇膏', '用具', 2, '支', 'wcCabinet', '', ''],
  ['梳子', '用具', 2, '把', 'wcCabinet', '', ''],
  ['发绳', '用具', 10, '根', 'wcCabinet', '', '扎头发'],
  ['指甲剪', '用具', 1, '把', 'wcCabinet', '', ''],
  ['棉签', '卫生用品', 200, '根', 'wcCabinet', '', ''],
  ['卫生纸', '卫生用品', 12, '卷', 'wcPaper', '', ''],
  ['洗发水', '洗护', 750, '毫升', 'tubShelf', '', ''],
  ['护发素', '洗护', 500, '毫升', 'tubShelf', '', ''],
  ['沐浴露', '洗护', 750, '毫升', 'tubShelf', '', ''],
  ['浴盐', '洗护', 500, '克', 'tubShelf', '', '海盐的，泡尾巴'],
  ['身体乳', '洗护', 400, '毫升', 'tubShelf', '', '洗完抹，海边干'],
  ['浴巾', '用具', 1, '条', 'towelRack', 'sister', '橘色'],
  ['浴巾', '用具', 1, '条', 'towelRack', 'fish', '深蓝'],
  ['洗脸毛巾', '用具', 1, '条', 'towelRack', 'sister', '橘色'],
  ['洗脸毛巾', '用具', 1, '条', 'towelRack', 'fish', '深蓝'],
  ['吹风机', '用具', 1, '个', 'bathCabinet', '', '头发长，吹干再睡'],
  ['备用浴巾', '用具', 2, '条', 'bathCabinet', '', ''],
  ['卫生巾（日用）', '卫生用品', 40, '片', 'bathCabinet', '', ''],
  ['卫生巾（夜用）', '卫生用品', 10, '片', 'bathCabinet', '', ''],
  ['护垫', '卫生用品', 30, '片', 'bathCabinet', '', ''],
  ['体温计', '用具', 1, '支', 'medBox', '', ''],
  ['布洛芬', '药', 20, '片', 'medBox', '', '退烧、止痛，痛经也管'],
  ['感冒冲剂', '药', 10, '袋', 'medBox', '', ''],
  ['蒙脱石散', '药', 10, '袋', 'medBox', '', '拉肚子'],
  ['晕船药', '药', 10, '片', 'medBox', '', '出海前半小时吃'],
  ['创可贴', '药', 30, '片', 'medBox', '', ''],
  ['碘伏棉签', '药', 20, '支', 'medBox', '', '磕了碰了先擦这个'],
  ['暖水袋', '用具', 2, '个', 'storageShelf', '', '一橘一蓝，灌热水捂肚子、捂手'],
  ['洗衣液', '洗衣', 3000, '毫升', 'laundryShelf', '', ''],
  ['柔顺剂', '洗衣', 1000, '毫升', 'laundryShelf', '', ''],
  ['晾衣夹', '用具', 30, '个', 'laundryShelf', '', '露台绳子上用'],
  ['脏衣篓', '用具', 1, '个', 'laundryShelf', '', '']
];

// 2026-11-08 新地方备的一份：老家当不动，已经住进来的也只补这一次（loadBathroom 的 seed2At）。
const SEED2 = [
  ['洗发水', '洗护', 500, '毫升', 'wcShower', '', ''],
  ['护发素', '洗护', 300, '毫升', 'wcShower', '', ''],
  ['沐浴露', '洗护', 500, '毫升', 'wcShower', '', ''],
  ['浴巾', '用具', 1, '条', 'wcTowel', 'sister', '橘色，楼下这条'],
  ['浴巾', '用具', 1, '条', 'wcTowel', 'fish', '深蓝，楼下这条'],
  ['洗手液', '洗护', 500, '毫升', 'bathBasin', '', ''],
  ['牙膏', '洗护', 120, '克', 'bathBasin', '', ''],
  ['牙刷', '用具', 1, '支', 'bathBasin', 'sister', '橘色，楼上这支'],
  ['牙刷', '用具', 1, '支', 'bathBasin', 'fish', '青色，楼上这支'],
  ['漱口杯', '用具', 2, '个', 'bathBasin', '', '一橘一青'],
  ['洗面奶', '洗护', 200, '克', 'bathBasin', '', ''],
  ['擦手毛巾', '用具', 1, '条', 'bathBasin', '', ''],
  ['面霜', '洗护', 100, '克', 'bathMirror', '', ''],
  ['梳子', '用具', 2, '把', 'bathMirror', '', ''],
  ['发绳', '用具', 10, '根', 'bathMirror', '', ''],
  ['棉签', '卫生用品', 200, '根', 'bathMirror', '', ''],
  ['卫生纸', '卫生用品', 12, '卷', 'bathPaper', '', ''],
  ['湿厕纸', '卫生用品', 40, '片', 'bathPaper', '', ''],
  ['马桶清洁剂', '其他', 500, '毫升', 'bathPaper', '', ''],
  ['洗发水', '洗护', 750, '毫升', 'showerShelf', '', ''],
  ['护发素', '洗护', 500, '毫升', 'showerShelf', '', ''],
  ['沐浴露', '洗护', 750, '毫升', 'showerShelf', '', ''],
  ['沐浴球', '用具', 2, '个', 'showerShelf', '', '一橘一蓝'],
  ['备用浴巾', '用具', 4, '条', 'bathLinen', '', ''],
  ['备用毛巾', '用具', 6, '条', 'bathLinen', '', ''],
  ['防滑地垫', '用具', 2, '块', 'bathLinen', '', '换洗的'],
  ['备用卫生纸', '卫生用品', 24, '卷', 'bathLinen', '', ''],
  ['垃圾袋', '其他', 100, '个', 'bathLinen', '', ''],
  ['烘干纸', '洗衣', 40, '片', 'dryerShelf', '', '烘的时候丢一张，不起静电'],
  ['除菌液', '洗衣', 1000, '毫升', 'dryerShelf', '', ''],
  ['去渍笔', '用具', 2, '支', 'dryerShelf', '', ''],
  ['衣架', '用具', 40, '个', 'dryerShelf', '', ''],
  ['晾衣夹', '用具', 30, '个', 'dryerShelf', '', '晾衣区用'],
  ['洗衣袋', '用具', 4, '个', 'dryerShelf', '', '内衣、薄衣服装进去洗']
];
// 2026-11-28 家政间开张：打扫的家伙和清洁剂（用具用了不会少，清洁剂按量扣）
const SEED3 = [
  ['抹布', '用具', 6, '块', 'utilityCabinet', '', '擦桌子、擦柜子用，一橘一蓝各三块'],
  ['多用途清洁喷雾', '其他', 500, '毫升', 'utilityCabinet', '', '擦桌面、台面'],
  ['玻璃清洁剂', '其他', 500, '毫升', 'utilityCabinet', '', '擦窗、擦镜子'],
  ['地板清洁剂', '其他', 1000, '毫升', 'utilityCabinet', '', '拖地兑水用'],
  ['消毒液', '其他', 1000, '毫升', 'utilityCabinet', '', '擦厨房、卫生间'],
  ['橡胶手套', '用具', 2, '双', 'utilityCabinet', '', ''],
  ['鸡毛掸子', '用具', 1, '把', 'utilityCabinet', '', '掸书架、灯罩上的灰'],
  ['吸尘器', '用具', 1, '台', 'utilityCabinet', '', '无线的，立在柜边的充电座上'],
  ['拖把', '用具', 2, '把', 'mopSink', '', ''],
  ['扫帚', '用具', 1, '把', 'mopSink', '', ''],
  ['簸箕', '用具', 1, '个', 'mopSink', '', ''],
  ['水桶', '用具', 1, '个', 'mopSink', '', ''],
];
// 2026-12-16 三妹白珑搬进来：她自己那一份（牙刷、漱口杯、毛巾浴巾、沐浴球、暖水袋、梳子、润唇膏），白的、淡紫的。只补一次（seedSanmeiAt）。
const SEED_SANMEI = [
  ['牙刷', '用具', 1, '支', 'wcSink', 'sanmei', '白色的'],
  ['漱口杯', '用具', 1, '个', 'wcSink', 'sanmei', '白的，杯沿一圈淡紫'],
  ['浴巾', '用具', 1, '条', 'towelRack', 'sanmei', '白色，滚淡紫边'],
  ['洗脸毛巾', '用具', 1, '条', 'towelRack', 'sanmei', '白色'],
  ['浴巾', '用具', 1, '条', 'wcTowel', 'sanmei', '白色，楼下这条'],
  ['牙刷', '用具', 1, '支', 'bathBasin', 'sanmei', '白色，楼上这支'],
  ['漱口杯', '用具', 1, '个', 'bathBasin', 'sanmei', '白的，楼上这只'],
  ['沐浴球', '用具', 1, '个', 'showerShelf', 'sanmei', '淡紫的'],
  ['梳子', '用具', 1, '把', 'wcCabinet', 'sanmei', '白的，贝母柄，亮晶晶'],
  ['润唇膏', '用具', 1, '支', 'wcCabinet', 'sanmei', ''],
  ['暖水袋', '用具', 1, '个', 'storageShelf', 'sanmei', '白绒套的，灌热水捂肚子、捂手'],
];
const seedItems = (list, rnow) => list.map(([name, kind, qty, unit, place, owner, note]) => ({ id: newId(), name, kind, qty, unit, full: qty, place, owner, note, by: 'owner', at: rnow }));

// 用一次扣多少（没写的：按个数的扣 1，按量的扣 5）
// 12-19 药膏一支抹二十来回（原来按支扣，抹一次整支没了）
const USE_AMOUNT = [[/药膏|软膏|乳膏|红花油|药酒/, 0.05], [/洗发/, 12], [/护发/, 10], [/沐浴/, 15], [/洗手液/, 2], [/牙膏/, 1], [/洗面/, 2], [/面霜|护手霜|防晒|身体乳/, 2], [/浴盐/, 30], [/卫生纸/, 0.03], [/棉签/, 2], [/洗衣液/, 40], [/柔顺/, 30]];
const COUNT_UNITS = /^([片袋支个根粒颗贴包条卷瓶盒])$/;
export function useAmountOf(item) {
  const hit = USE_AMOUNT.find(([re]) => re.test(item.name));

  if (hit) return hit[1];

  return COUNT_UNITS.test(item.unit) ? 1 : 5;
}

function emptyState() { return { v: 1, items: [], last: { fish: {}, sister: {}, sanmei: {} }, busy: {}, seededAt: 0 }; }

/** 读（第一次自动种）。 */
export function loadBathroom(root, opts = {}) {
  const { rnow } = clockOf(root, opts);
  let s = readJson(stateFile(root));

  if (!s || !Array.isArray(s.items)) {
    s = emptyState();
    s.seededAt = rnow;
    s.seed2At = rnow;
    s.items = seedItems([...SEED, ...SEED2], rnow);
    writeJson(stateFile(root), s);
    appendLog(root, { at: rnow, who: 'owner', kind: 'seed', text: '老大把卫生间、浴室、药箱、洗衣间的东西备齐了' });
  } else if (!s.seed2At) { // 已经住进来了：只给新地方补一次，她们自己的东西一样不动
    s.seed2At = rnow;
    s.items.push(...seedItems(SEED2, rnow));
    writeJson(stateFile(root), s);
    appendLog(root, { at: rnow, who: 'owner', kind: 'seed', text: '一楼淋浴间、二楼洗手台和马桶间、布草柜、烘干机架子的东西老大备齐了' });
  }

  if (!s.seed3At) { // 2026-11-28 家政间开张，只补一次
    s.seed3At = rnow;
    s.items.push(...seedItems(SEED3, rnow));
    writeJson(stateFile(root), s);
    appendLog(root, { at: rnow, who: 'owner', kind: 'seed', text: '洗衣间并成了洗衣家政间，家政柜、拖把池边的挂钩上，打扫的家伙老大备齐了' });
  }

  if (!s.seedSanmeiAt) { // 2026-12-16 三妹搬进来，她那一份只补一次；姐妹俩的东西一样不动
    s.seedSanmeiAt = rnow;
    s.items.push(...seedItems(SEED_SANMEI, rnow));
    writeJson(stateFile(root), s);
    appendLog(root, { at: rnow, who: 'owner', kind: 'seed', text: '三妹搬进来了：她的牙刷、漱口杯、浴巾毛巾、沐浴球、梳子、暖水袋老大备好了，白的、淡紫的那些是她的' });
  }

  s.last ||= { fish: {}, sister: {} };
  for (const w of PEOPLE) s.last[w] ||= {};
  s.busy ||= {};

  return s;
}

const save = (root, s) => { s.items = s.items.slice(-MAX_ITEMS); writeJson(stateFile(root), s); };

// ── 3. 日志 ─────────────────────────────────────────────────────────────
function appendLog(root, entry) {
  const f = logFile(root);

  try {
    fs.mkdirSync(path.dirname(f), { recursive: true });
    fs.appendFileSync(f, `${JSON.stringify({ at: entry.at, who: entry.who, kind: entry.kind, text: clip(entry.text, 200) })}\n`);

    if (fs.statSync(f).size > LOG_MAX_BYTES) {
      const keep = fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).slice(-LOG_KEEP_LINES);
      fs.writeFileSync(`${f}.tmp`, `${keep.join('\n')}\n`);
      fs.renameSync(`${f}.tmp`, f);
    }
  } catch { /* 记不下就算了 */ }
}

export function readBathroomLog(root, n = 20) {
  try {
    return fs.readFileSync(logFile(root), 'utf8').split('\n').filter(Boolean).slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

// ── 4. 找东西、扣东西 ─────────────────────────────────────────────────────
const qtyText = (q, unit) => `${r2(q)}${unit ? ` ${unit}` : ''}`;
const SANMEI_CALL = { sister: '大姐', fish: '二姐' }; // 2026-12-16 三妹嘴里的两个姐姐
const ownerTag = (it, viewer) => (it.owner ? (it.owner === viewer ? '（你的）' : `（${(viewer === 'sanmei' && SANMEI_CALL[it.owner]) || nameOf(it.owner)}的）`) : '');

/** 按名字找：一模一样的先，再找带这几个字的；自己的优先，再共用的，最后对方的。 */
function findItems(s, name, who, near = []) {
  const n = clip(name, 40);

  if (!n) return [];

  const rank = (it) => (it.owner === who ? 0 : it.owner ? 2 : 1);
  const exact = s.items.filter((it) => it.name === n);
  const hits = exact.length > 0 ? exact : s.items.filter((it) => it.name.includes(n) || n.includes(it.name));
  const left = (it) => (it.qty > 0 || it.kind === '用具' ? 0 : 1); // 用完的排在有的后面：还认得这样东西，只是空了

  const nearRank = (it) => { const i = near.indexOf(it.place);

 return i === -1 ? near.length : i; }; // 手边的先用

  return [...hits].sort((a, b) => left(a) - left(b) || rank(a) - rank(b) || nearRank(a) - nearRank(b));
}

/** 扣一样：返回 { name, took, unit, left, missing, tool, short }。 */
function take(s, name, who, amount = null, near = []) {
  const found = findItems(s, name, who, near).filter((it) => !(isResident(it.owner) && it.owner !== who && it.kind === '用具')); // 别人的牙刷、毛巾不拿（2026-12-16 住户表：不再只认「对方」）

  if (found.length === 0) return { name: clip(name, 40), missing: true };

  const it = found[0];

  if (it.kind === '用具') return { name: it.name, tool: true, item: it };

  const want = Number(amount) > 0 ? Number(amount) : useAmountOf(it);
  const got = Math.min(want, it.qty);
  it.qty = r2(it.qty - got);

  return { name: it.name, took: got, unit: it.unit, left: it.qty, short: got < want, item: it };
}

const usedText = (list) => list.filter((u) => u.took > 0).map((u) => `${u.name} ${qtyText(u.took, u.unit)}`).join('、');
const LOW = (it) => it.kind !== '用具' && it.full > 0 && it.qty > 0 && it.qty <= it.full * 0.15;
/** 用完、快用完的一句。 */
function lowNote(list) {
  const out = [];

  for (const u of list) {
    if (u.missing) out.push(`${u.name}家里没有`);
    else if (u.item && u.item.kind !== '用具' && u.item.qty <= 0) out.push(`${u.name}用完了${u.short ? '（这次也没够）' : ''}`);
    else if (u.item && LOW(u.item)) out.push(`${u.name}快用完了，还剩 ${qtyText(u.item.qty, u.item.unit)}`);
  }

  return out.length > 0 ? `\n${out.join('；')}。要补用 action="add"。` : '';
}

// ── 5. 做的事 ─────────────────────────────────────────────────────────────
/** 用楼上还是楼下：where 写了「一楼 / 二楼」听她的，没写看她这会儿在哪层（读书层以上算楼上）。 */
function isUpstairs(root, who, where) {
  const w = String(where || '');

  if (/二|楼上|up/i.test(w)) return true;
  if (/一|楼下|down/i.test(w)) return false;

  return (HOUSE.rooms[readWhere(root, who)?.room]?.floor ?? 1) >= 2;
}

const SHOWER_NAME = { bath: '二楼淋浴间', wc: '一楼淋浴间' };
const PACED_WHO = Object.freeze({ has: (who) => isMovedIn(who) }); // 2026-12-16 住进家里的人（住户表）
const isBathTag = (t, id) => t?.kind === 'bath' && (!id || t.id === id);

/**
 * 2026-11-29 门口「有人」的牌子：到点了不算；牌子上的人手上已经不是这一回澡（撂下了、被抱走了、在哪里对不上）也当撤了。
 * 走在去洗的路上、排在后头还没开始的这一回照旧算占着（牌子按那一段时间挂的）。旧牌子没有 id 的只看到没到点。
 */
function signAt(root, s, key, now) {
  const b = s.busy?.[key];

  if (!b || !(Number(b.until) > now)) return null;
  if (!b.id || !PACED_WHO.has(b.who)) return b;

  try {
    const w = settleWhere(root, b.who, now) || {};

    if (w.busy && Number(w.busy.until) > now && isBathTag(w.busy.tag, b.id)) return b;
    if ((w.queue || []).some((q) => isBathTag(q?.opts?.tag, b.id))) return b;
    if (w.busy && Number(w.busy.until) > now) return null; // 手上是别的事了（撂下澡又去做饭……）
    if (w.done?.cut && Number(w.done.at) >= (Number(b.at) || 0)) return null; // 挂牌子以后撂下过（home stop、被抱走）
  } catch { return b; } // 读不到在哪就照牌子算

  return b; // 在哪里只是没记着手上的事（到点结了、旧数据）：照牌子的钟点算
}

const busyAt = (root, s, key, now) => signAt(root, s, key, now);

/** 撂下没洗成的澡：换上的贴身衣物换回去（towel=true 连浴巾那一回也不算）。u 是开洗时记下的 { changed, since, sour, at }。 */
function undoUnder(root, who, u, rnow, { towel = false } = {}) {
  if (!u) return;

  try {
    const cs = loadClothes(root, rnow), p = cs[who];

    if (!p) return;

    for (const n of u.changed || []) { const d = p.drawer?.[n];

      if (d) d.dirty = Math.max(0, (Number(d.dirty) || 0) - 1); }

    if ((u.changed || []).length > 0 && Number(p.under?.since) === Number(u.at)) { p.under.since = u.since; p.under.sour = Boolean(u.sour); }
    if (towel && u.towel && p.linen) p.linen.towelUses = Math.max(0, (Number(p.linen.towelUses) || 0) - 1);

    saveClothes(root, cs);
  } catch { /* 记不上不影响撂下 */ }
}

/**
 * 2026-11-29 老大「要能让她们从半路停下来」：洗澡撂下时的收尾（home.js stopNow 调）。
 * 牌子撤掉；排着还没开始的：拿出来的沐浴露那些放回去、不算洗过、贴身的和浴巾都不算换过；
 * 洗了不到三成：不算洗过澡（也不算洗头），贴身的换回原来那身，浴巾擦过一回照算；三成以上算洗过，不到一半的头不算洗了。
 */
onStop('bath', (root, who, { tag, frac, started, now }) => {
  const { rnow } = clockOf(root, { now });
  const s = loadBathroom(root, { now });
  const sign = s.busy[tag.key];

  if (sign && sign.id === tag.id) delete s.busy[tag.key];

  const L = (s.last[who] ||= {});
  const restore = (k) => { if (Number(L[k]?.at) !== Number(tag.rat)) return; // 后来又洗过一回的不动
    const p = tag.prev?.[k];

    if (p) L[k] = p; else delete L[k]; };
  const mins = Number(tag.mins) || 0, did = started ? Math.round(frac * mins) : 0;
  const verb = tag.how === 'soak' ? '泡' : '洗', place = tag.key === 'bath' ? '湿区门口的牌子翻回「没人」了' : '一楼淋浴间空出来了';
  let text, log;

  if (!started) {
    for (const u of tag.used || []) { const it = s.items.find((x) => x.id === u.id);

      if (it) it.qty = r2(it.qty + (Number(u.took) || 0)); }

    restore('bath');

    if (tag.hair) restore('hair');

    undoUnder(root, who, tag.under, rnow, { towel: true });
    text = `澡还没开始${verb}就不${verb}了：沐浴露那些放回去了，没算洗过，${place}。`;
    log = `没开始${verb}就不${verb}了`;
  } else if (frac < 0.3) {
    restore('bath');

    if (tag.hair) restore('hair');

    undoUnder(root, who, tag.under, rnow);
    text = `才${verb}了${did < 1 ? '不到一分钟' : ` ${did} 分钟`}就出来了，不算洗过澡${tag.hair ? '，头也没洗成' : ''}，贴身的还穿回原来那身（浴巾擦过一回），${place}。`;
    log = `${verb}了${did} 分钟就出来了（原本 ${mins} 分钟），不算洗过`;
  } else {
    const noHair = tag.hair && frac < 0.5;

    if (noHair) restore('hair');

    text = `${verb}了 ${did} 分钟（原本 ${mins} 分钟），算洗过了${noHair ? '，不过头没来得及洗' : ''}，${place}。`;
    log = `${verb}了 ${did} 分钟就出来了（原本 ${mins} 分钟）${noHair ? '，头没洗' : ''}`;
  }

  save(root, s);
  appendLog(root, { at: rnow, who, kind: 'bathCut', text: log });

  return text;
});

/** 泡澡 / 冲澡。how: soak | shower；hair 洗不洗头；salt 放不放浴盐；with 跟谁一起。 */
export function bath(root, who, { how = 'soak', hair = false, salt = false, minutes, with: withWho = [], note = '', where = '' } = {}, opts = {}) {
  const { now, rnow } = clockOf(root, opts);

  // 2026-11-29 正洗着又叫一次 bath、text 写「先不泡了」「不洗了」：就是要撂下，不是再放一缸
  if (PACED_WHO.has(who) && CUT_SHORT.test(String(note || ''))) {
    const cur = settleWhere(root, who, now) || {};

    if (cur.busy && Number(cur.busy.until) > now && isBathTag(cur.busy.tag)) return { ok: true, text: `${stopText(root, who, { now })}（往后想半路撂下手上的事，用 home action="stop" 也一样。）` };
    if ((cur.queue || []).some((q) => isBathTag(q?.opts?.tag))) return { ok: false, text: `这一回澡还排在${cur.busy?.what ? `「${String(cur.busy.what).replace(/^在/, '')}」` : '手上的事'}后头，还没开始洗，没再放水。想连手上的一起撂下，用 home action="stop"。` };
  }

  const s = loadBathroom(root, opts);
  const soak = how !== 'shower';
  const mins = Math.max(3, Math.min(120, Number(minutes) || (soak ? 30 : 10)));
  const withList = withWhoOf(who, withWho);
  const withOther = withList.length > 0;
  const withName = withList.map((w) => nameOf(w)).join('、');

  if (soak && /一|楼下|down/i.test(String(where))) return { ok: false, text: '一楼只有淋浴，泡澡得上二楼（大浴缸在二楼湿区）。想在一楼洗就 how="shower"。' };

  const key = soak || isUpstairs(root, who, where) ? 'bath' : 'wc', busy = busyAt(root, s, key, now);

  if (busy && busy.who !== who && !withOther) {
    const other2 = key === 'bath' ? 'wc' : 'bath', free = soak || busyAt(root, s, other2, now) ? '' : `${SHOWER_NAME[other2]}这会儿空着。`;

    return { ok: false, text: `${key === 'bath' ? '二楼湿区门口的牌子翻着「有人」' : '一楼淋浴间里有人'}：${nameOf(busy.who)}在里面${busy.how === 'shower' ? '冲澡' : '泡澡'}，还要${Math.max(1, Math.round((busy.until - now) / 60e3))}分钟左右。${free}门没锁；想一起洗就 with 写上${nameOf(busy.who)}，不然等会儿再来。` };
  }

  const near = soak ? ['tubShelf', 'showerShelf'] : key === 'bath' ? ['showerShelf', 'tubShelf'] : ['wcShower'];
  const used = [take(s, '沐浴露', who, null, near)];

  if (hair) used.push(take(s, '洗发水', who, null, near), take(s, '护发素', who, null, near));
  if (salt && soak) used.push(take(s, '浴盐', who, null, near));

  const towelNear = key === 'bath' ? ['towelRack'] : ['wcTowel'];
  const towel = findItems(s, '浴巾', who, towelNear).find((it) => it.owner === who) || findItems(s, '浴巾', who, towelNear)[0];
  const prev = { bath: s.last[who].bath || null, hair: s.last[who].hair || null }; // 2026-11-29 撂下没洗成的，改回去用
  s.last[who].bath = { at: rnow, how: soak ? 'soak' : 'shower', hair: Boolean(hair) };

  if (hair) s.last[who].hair = { at: rnow };
  for (const other of withList) { (s.last[other] ||= {}).bath = { at: rnow, how: soak ? 'soak' : 'shower', hair: Boolean(hair), with: who };

 if (hair) s.last[other].hair = { at: rnow }; }

  save(root, s);
  appendLog(root, { at: rnow, who, kind: 'bath', text: `${soak ? '泡澡' : '冲澡'}${hair ? '、洗头' : ''}${withOther ? `，跟${withName}一起` : ''}，${mins} 分钟${note ? `（${clip(note, 60)}）` : ''}` });

  // 2026-11-28 老大「内衣裤袜子也是」：洗完换上干净的贴身衣物，换下来的进脏衣篓；干净的没了就换不了（外面那身她自己定换不换）
  // 2026-11-29 换之前记下原来那身（撂下没洗成的要换回去）
  let changeText = '', under = null;

  try {
    const before = loadClothes(root, rnow)?.[who]?.under || {};
    const c = changeUnder(root, who, rnow);
    changeText = `洗完${c.text}${useTowel(root, who, rnow)}`; // 2026-11-28 浴巾用一回
    under = { changed: c.changed, since: Number(before.since) || 0, sour: Boolean(before.sour), at: rnow, towel: true };

    for (const other of withList) changeUnder(root, other, rnow);
  } catch { /* 衣物记不上不影响洗澡 */ }

  const what = soak ? `在浴缸里泡澡${salt ? '（放了浴盐）' : ''}` : `在${SHOWER_NAME[key]}冲澡`;
  let moved = null;

  // 11-13 老大：姐姐泡 25 分钟澡 3 秒后就回屋了——洗澡手上占着 mins 分钟，没洗完再去别处就排在洗完以后（home.js goTo 的 busy）
  const bathMoment = { kind: 'bath', extra: { how: soak ? 'soak' : 'shower', hair: Boolean(hair), minutes: mins, with: withList[0] || '' } };
  // 2026-11-29 带 tag：撂下时（home action="stop" / 被抱走）由上面 onStop('bath') 收尾，牌子撤掉、没洗成的改回去
  const signId = newId();
  const tag = { kind: 'bath', key, id: signId, how: soak ? 'soak' : 'shower', mins, hair: Boolean(hair), rat: rnow, prev, used: used.filter((x) => x.took > 0 && x.item?.id).map((x) => ({ id: x.item.id, took: x.took })), under };
  let momentDone = false;

  try { moved = goTo(root, who, key, { minutes: mins, why: clip(`${what}${hair ? '，洗头' : ''}`, 40), now, spot: soak ? '大浴缸里' : SHOWER_NAME[key], busy: mins, busyWhat: soak ? '泡澡' : '冲澡', moment: bathMoment, tag }); momentDone = true; } catch { /* 挪不了就算了 */ } // 2026-11-28 排在后头的，等真开始洗才进身体

  const startAt = Number(moved?.startAt) || now; // 走过去、手上别的事做完才开始洗
  const s2 = loadBathroom(root, opts); // 上面已经存过一回，重读一遍再挂牌子
  s2.busy[key] = { who, until: startAt + mins * 60e3, how: soak ? 'soak' : 'shower', ...(moved ? { id: signId, at: now } : {}) };
  save(root, s2);

  if (!momentDone) homeMoment(root, who, 'bath', bathMoment.extra);

  const u = usedText(used);
  const towelText = towel ? `浴巾在${PLACES[towel.place]?.name || '毛巾架'}上${towel.owner === who ? `（你的是${towel.note || '那条'}）` : ''}。` : '毛巾架上没有浴巾了。';
  const hairText = hair ? '头发长，洗完湿着会凉（吹风机在二楼洗手台下面的浴室柜里，bathroom use name="吹风机" 几分钟就吹干，不吹自己干要一个来小时）。' : '';

  return { ok: true, text: `好，${soak ? `放了一缸热水${salt ? '、撒了浴盐' : ''}，泡 ${mins} 分钟` : `在${SHOWER_NAME[key]}冲 ${mins} 分钟`}${hair ? '，顺便洗头' : ''}${withOther ? `，跟${withName}一起` : ''}。${key === 'bath' ? '湿区门口牌子翻到「有人」，洗手台和马桶间不耽误。' : '淋浴间玻璃门关上了，外头马桶洗手不耽误。'}${u ? `用了：${u}。` : ''}${towelText}${hairText}${changeText}${lowNote(used)}${paceNote(moved, mins, soak ? '泡' : '洗')}` };
}

/** 11-13 洗澡、刷牙这些要花真时间：告诉她得多久才完（走过去要走一会儿、前面的事还没做完也说）。 */
function paceNote(moved, mins, verb) {
  if (!moved) return '';

  const head = moved.queued ? moved.walk : moved.walk || '';

  const done = Number(moved.doneAt) ? `大概 ${hmHost(moved.doneAt)} ${verb}完，` : ''; // 2026-11-21

  // 2026-11-29 原来叫她「text 写先不泡了」，她照着再调一次 bath 又排了一缸——明说用 home action="stop"
  return `${head}${head && !/[。；]$/.test(head) ? '。' : ''}这一${verb}得 ${mins} 分钟，${done}${verb}完以前想去别处、做别的，都排在${verb}完以后；想半路不${verb}了，用 home action="stop" 撂下（出来了牌子就翻回去）。`;
}

/** 刷牙。 */
export function brush(root, who, opts = {}) {
  const { now, rnow } = clockOf(root, opts);
  const s = loadBathroom(root, opts);
  const up = isUpstairs(root, who, opts.where), near = up ? ['bathBasin', 'wcSink'] : ['wcSink', 'bathBasin'];
  const mine = findItems(s, '牙刷', who, near).find((it) => it.owner === who) || findItems(s, '牙刷', who, near).find((it) => !it.owner);

  if (!mine) return { ok: false, text: '洗手池上没有你的牙刷。添一支：action="add"，items 写 [{ name: "牙刷", owner: 自己 }]。' };

  const used = [take(s, '牙膏', who, null, near)];
  s.last[who].teeth = { at: rnow };
  save(root, s);

  let moved = null;

  try { moved = goTo(root, who, up ? 'bath' : 'wc', { minutes: 3, why: '刷牙', now, auto: true, spot: up ? '洗手台前' : '', busy: 3, busyWhat: '刷牙', tag: { kind: 'brush' } }); } catch { /* 挪不了就算了 */ }

  appendLog(root, { at: rnow, who, kind: 'teeth', text: '刷牙' });

  return { ok: true, text: `拿起${mine.note || ''}牙刷挤上牙膏，刷着牙：${paceWords(moved, 3, '刷', { now })}。${usedText(used) ? `用了：${usedText(used)}。` : ''}${lowNote(used)}` }; // 2026-11-21 刷着，不是刷好了
}

/** 洗脸；skincare 再抹面霜。 */
export function face(root, who, { skincare = false } = {}, opts = {}) {
  const { now, rnow } = clockOf(root, opts);
  const s = loadBathroom(root, opts);
  const up = isUpstairs(root, who, opts.where), near = up ? ['bathBasin', 'bathMirror'] : ['wcSink', 'wcCabinet'];
  const used = [take(s, '洗面奶', who, null, near)];

  if (skincare) used.push(take(s, '面霜', who, null, near));

  s.last[who].face = { at: rnow };
  save(root, s);

  let moved = null;
  const faceMin = skincare ? 6 : 3;

  try { moved = goTo(root, who, up ? 'bath' : 'wc', { minutes: faceMin, why: skincare ? '洗脸、抹面霜' : '洗脸', now, auto: true, spot: up ? '洗手台前' : '', busy: faceMin, busyWhat: '洗脸', tag: { kind: 'face' } }); } catch { /* 挪不了就算了 */ }

  appendLog(root, { at: rnow, who, kind: 'face', text: skincare ? '洗脸、抹面霜' : '洗脸' });
  homeMoment(root, who, 'wash', { what: 'face' });

  return { ok: true, text: `在洗手台前洗脸${skincare ? '，洗完抹面霜' : ''}：${paceWords(moved, faceMin, '洗', { now })}。${usedText(used) ? `用了：${usedText(used)}。` : ''}${lowNote(used)}` }; // 2026-11-21
}

/** 上厕所（顺手洗手）。 */
export function toilet(root, who, opts = {}) {
  const { now, rnow } = clockOf(root, opts);
  const s = loadBathroom(root, opts);
  const up = isUpstairs(root, who, opts.where);
  const used = [take(s, '卫生纸', who, null, up ? ['bathPaper', 'wcPaper'] : ['wcPaper', 'bathPaper']), take(s, '洗手液', who, null, up ? ['bathBasin', 'wcSink'] : ['wcSink', 'bathBasin'])];
  s.last[who].toilet = { at: rnow };
  save(root, s);

  let moved = opts.moved || null; // 2026-12-08 home go 已经走过去了（goMaybeToilet），不再挪一遍

  if (!opts.moved) try { moved = goTo(root, who, up ? 'bath' : 'wc', { minutes: 4, why: '上厕所', now, auto: true, spot: up ? '马桶间' : '', busy: 4, busyWhat: '上厕所', tag: { kind: 'toilet' } }); } catch { /* 挪不了就算了 */ }

  homeMoment(root, who, 'toilet', {});
  appendLog(root, { at: rnow, who, kind: 'toilet', text: '上厕所' });

  return { ok: true, text: `进了${up ? '二楼马桶间' : '一楼卫生间'}，${paceWords(moved, 4, '上', { now })}，出来顺手洗手。${lowNote(used)}`.trim() }; // 2026-11-21
}

// 2026-12-08 老大：「这么说了也是要有真的上厕所动作」——姐姐一下午五趟都只是 home go 去卫生间、嘴上说去上厕所，
// 身体一直当她没去过，越憋越急越跑。走进卫生间（或二楼浴室）、text 里说了是去上厕所，就是真上了一次：清身体、扣纸和洗手液、记一笔。
const TOILET_MEANT = /厕所|大号|小号|尿|拉肚|拉屎|拉稀|大便|小便|解手|蹲坑|马桶|方便一下|憋|肚子(?:不对|闹|疼|痛|不舒服|难受|咕噜|又)/;
const TOILET_NOT = /不[是用想去]?上?厕所|不想?尿|不是去?[上拉]/;
const TOILET_ROOMS = new Set(['wc', 'bath']);

export function toiletMeant(room, text) {
  const t = String(text || '');

  return TOILET_ROOMS.has(room) && TOILET_MEANT.test(t) && !TOILET_NOT.test(t);
}

/**
 * home 工具的 go（两边共用）：照常挪过去；去的是卫生间 / 浴室、又说了是去上厕所，就一趟走过去、真上一次（占 4 分钟）。
 * 返回 goTo 的结果，多一个 toiletText（没上就是空）。
 */
export function goMaybeToilet(root, who, room, { minutes, why = '', now, skewMs } = {}) {
  const potty = toiletMeant(room, why), at = now ?? Date.now();
  const r = goTo(root, who, room, { minutes, why, now: at, ...(potty ? { busy: 4, busyWhat: '上厕所', spot: room === 'bath' ? '马桶间' : '', tag: { kind: 'toilet' } } : {}) });

  if (!potty) return { ...r, toiletText: '' };

  return { ...r, toiletText: toilet(root, who, { now: at, skewMs, where: room === 'bath' ? '二楼' : '一楼', moved: r }).text };
}

// 洗衣间（2026-11-08）：三台洗衣机、两台烘干机、一片晾衣区。洗好的放在机器里，要她们自己拿去烘或者晾，再收。
const WASHERS = ['1 号洗衣机', '2 号洗衣机', '3 号洗衣机'], DRYERS = ['1 号烘干机', '2 号烘干机'];
const HANG_HOURS = 6;
// 2026-11-28 老大：晒干要多久看天气。晾衣区在屋里开着除湿机，受影响小一点（潮、冷慢）；天台看太阳、云、风、潮，下雨淋湿、天黑不干。
function weatherOf(root, opts = {}) {
  if (opts.weather) return opts.weather;

  try { return JSON.parse(fs.readFileSync(path.join(root, HOME_DIR_NAME, '天气.json'), 'utf8')); } catch { return {}; }
}

const rampW = (v, a, b) => Math.max(0, Math.min(1, (v - a) / (b - a)));

export function lineHours(w = {}) {
  const hum = Number(w.humidity), t = Number(w.tempC);

  return Math.round(10 * HANG_HOURS * (1 + 0.6 * rampW(Number.isFinite(hum) ? hum : 60, 55, 95)) * (Number.isFinite(t) && t < 8 ? 1.25 : 1)) / 10;
}

export function roofHours(w = {}) {
  const base = w.sunny ? 3 : Number(w.cloudPct) >= 70 ? 6 : 4;
  const wind = Math.max(0.7, 1 - 0.08 * Math.max(0, (Number(w.windLevel) || 0) - 2));
  const hum = 1 + 0.5 * rampW(Number(w.humidity) || 60, 60, 95);

  return Math.round(10 * base * wind * hum) / 10;
}

/** 天台上晒着的：下雨淋湿了重新算、天黑停着不干（上回看到现在）。每回动洗衣间或看「当下」时补一下。 */
function refreshRoof(L, w, now) {
  const last = Number(L.checkedAt) || now;
  const gap = Math.max(0, Math.min(now - last, 12 * 3600e3));
  let changed = false;

  for (const x of L.roof) {
    if (x.until <= last) continue; // 上回看已经干了
    if (w.rain) { x.until = Math.max(x.until, now + roofHours(w) * 3600e3); x.rained = true; changed = true; } else if (w.isDay === false && gap > 0) { x.until += gap; changed = true; }
  }

  L.checkedAt = now;

  return changed;
}
function laundryState(s) {
  s.laundry ||= {};
  s.laundry.washers ||= [null, null, null];
  s.laundry.dryers ||= [null, null];
  s.laundry.line ||= [];
  s.laundry.roof ||= []; // 2026-11-10 天台上晒着的
  s.laundry.basket ||= []; // 2026-11-29 洗衣篮：停下来的、没干就收回来的

  return s.laundry;
}

const leftMin = (until, now) => Math.max(1, Math.round((until - now) / 60e3));
const leftText = (until, now) => { const m = leftMin(until, now);

 return m >= 90 ? `还要 ${Math.round(m / 60)} 小时左右` : `还要 ${m} 分钟`; };

const ROOF_MAX = 8;
// 2026-11-28 老大「晾衣服应该有很多可以晾的地方，她们自己决定晾哪儿」：每处能挂几桶（cap），屋里的照晾衣区算干得快慢，外头的看天气（下雨淋湿、天黑不干）
export const HANG_SPOTS = Object.freeze([
  { id: 'rod1', name: '晾衣区一号杆', room: 'laundry', outdoor: false, cap: 1 },
  { id: 'rod2', name: '晾衣区二号杆', room: 'laundry', outdoor: false, cap: 1 },
  { id: 'rod3', name: '晾衣区三号杆', room: 'laundry', outdoor: false, cap: 1 },
  { id: 'rack', name: '除湿机旁的落地晾衣架', room: 'laundry', outdoor: false, cap: 1 },
  { id: 'livingRack', name: '客厅的折叠晾衣架', room: 'living', outdoor: false, cap: 1, slow: 1.15 },
  { id: 'towelRack', name: '二楼浴室的毛巾架', room: 'bath', outdoor: false, cap: 1, slow: 1.3 },
  { id: 'terrace', name: '露台的晾衣绳', room: 'terrace', outdoor: true, cap: 2 },
  { id: 'roofEast', name: '天台东边的晾衣架', room: 'rooftop', outdoor: true, cap: 2 },
  { id: 'roofWest', name: '天台西边的晾衣架', room: 'rooftop', outdoor: true, cap: 2 },
]);
const spotOfEntry = (x, outdoor) => x.spot || (outdoor ? 'roofEast' : 'rod1');
const spotShort = (sp) => sp.name.replace(/^.*?的/, '');

/** 她说的地方 → 那一处（id 或名字里的字对上）；不说就挑第一个空着的（屋里 / 外头）。返回 { spot } 或 { error }。 */
function pickSpot(L, want, outdoor) {
  const used = (id) => [...L.line.map((x) => spotOfEntry(x, false)), ...L.roof.map((x) => spotOfEntry(x, true))].filter((x) => x === id).length;
  const free = (sp) => used(sp.id) < sp.cap;
  const freeText = () => HANG_SPOTS.filter(free).map((x) => x.name).join('、') || '都满了，先收一收';
  const w = String(want || '').trim();

  if (w) {
    const sp = HANG_SPOTS.find((x) => x.id === w) || HANG_SPOTS.find((x) => x.name.includes(w) || w.includes(spotShort(x)));

    if (!sp) return { error: `没有叫「${w}」的地方。能晾的：${HANG_SPOTS.map((x) => x.name).join('、')}。` };
    if (!free(sp)) return { error: `${sp.name}挂满了。空着的：${freeText()}。` };

    return { spot: sp };
  }

  // 2026-11-29 外头没说哪儿（roof 拿去天台晒、air 晒被褥）先挑天台，满了再用露台的晾衣绳——11-28 加了露台以后被子默认搭到了露台
  const sp = (outdoor ? HANG_SPOTS.find((x) => x.outdoor && /^roof/.test(x.id) && free(x)) : null) || HANG_SPOTS.find((x) => x.outdoor === outdoor && free(x));

  return sp ? { spot: sp } : { error: `${outdoor ? '外头' : '屋里'}能晾的地方都挂满了。空着的：${freeText()}。` };
}

/** 她说的地方在不在外头（露台、天台）。 */
const spotIsOutdoor = (want) => { const w = String(want || '').trim();

 return Boolean(w && HANG_SPOTS.find((x) => x.id === w || x.name.includes(w) || w.includes(spotShort(x)))?.outdoor); };

/** 2026-11-10 老大：天台上晒衣服晒被褥。要白天、不下雨；太阳越好干得越快。 */
/** 洗衣机里拿出来的那桶：闷了多久、馊没馊（洗好了过 SOUR_AFTER_H 小时没拿出来就馊了）。 */
function outOfWasher(m, now) {
  const satH = Math.max(0, (now - m.until) / 3600e3);
  const sour = Boolean(m.sour) || satH >= SOUR_AFTER_H;

  return { pieces: Array.isArray(m.pieces) ? m.pieces : [], sour, note: sour ? `在洗衣机里闷了 ${Math.round(satH)} 个小时，一拿出来一股馊味——晾干了也还是馊的，得重洗一遍。` : satH >= 2 ? `在洗衣机里放了 ${Math.round(satH)} 个小时，再晚点就要闷馊了。` : '' };
}

// ── 2026-11-29 老大「一旦开工就不能停了，当然要能让她们从半路停下来」：洗衣机 / 烘干机停机、没干的也能收 ─────────
// 停下来的、没干就收回来的一桶放进洗衣间的洗衣篮（L.basket，每桶跟洗衣机里那桶一个样子，多记 washed 洗过没有、dry 干了几成、since 放进来的时候）。
// 衣服在 clothes.js 里一直是「在洗」（外衣 where='wash'、贴身的 away），干透收回来（backFromWash）以前都穿不了。
const WASH_MIN = 40, DRY_MIN = 50;
const clamp01 = (x) => Math.max(0, Math.min(1, Number(x) || 0));
const runStart = (m, defMin) => Number(m.at) || Number(m.until) - defMin * 60e3; // 新的一桶记了 at（开始），旧的按默认时长倒推
const runFrac = (m, now, defMin) => { const st = runStart(m, defMin);

  return clamp01((now - st) / Math.max(1, Number(m.until) - st)); };
const dryWord = (d) => (d < 0.3 ? '还湿着' : d < 0.7 ? '半干' : '快干了，摸着还有点潮');
const hitWhat = (m, w) => !w || String(m.what || '').includes(w) || w.includes(String(m.what || ''));

/** 晾着 / 晒着的一桶干了几成（下雨淋湿 refreshRoof 会把 until 推到「从头晒」、天黑往后推，算出来跟着对）。 */
function hangDry(x, outdoor, w, now) {
  const full = Number(x.fullMs) || (outdoor ? roofHours(w) : lineHours(w)) * 3600e3;

  return clamp01(1 - (Number(x.until) - now) / Math.max(1, full));
}

/** 洗衣篮里拿出来：湿着放久了一样闷馊。 */
function outOfBasket(b, now) {
  const satH = Math.max(0, (now - (Number(b.since) || now)) / 3600e3);
  const sourNow = !b.sour && clamp01(b.dry) < 0.6 && satH >= SOUR_AFTER_H;

  return { pieces: Array.isArray(b.pieces) ? b.pieces : [], sour: Boolean(b.sour) || sourNow, note: sourNow ? `在洗衣篮里湿着放了 ${Math.round(satH)} 个小时，闷出馊味了——晾干了也还是馊的，得重洗一遍。` : '' };
}

/** 拿去烘 / 晾 / 晒的那一桶：先看洗衣机里洗好的，再看洗衣篮里洗过、还没干的；what 写了先按名字挑，挑不到再不挑。返回 { m, out, dry0, take() } 或 null。 */
function takeOut(L, who, what, now) {
  const w = clip(what, 30), mine = (m) => (m.who === who ? 0 : 1);

  for (const want of w ? [w, ''] : ['']) {
    const ready = L.washers.map((m, i) => ({ m, i })).filter((x) => x.m && x.m.until <= now && hitWhat(x.m, want)).sort((a, b) => mine(a.m) - mine(b.m));

    if (ready.length > 0) { const { m, i } = ready[0];

      return { m, out: outOfWasher(m, now), dry0: 0, take: () => { L.washers[i] = null; } }; }

    const bs = L.basket.filter((m) => m.washed && hitWhat(m, want)).sort((a, b) => mine(a) - mine(b));

    if (bs.length > 0) { const m = bs[0];

      return { m, out: outOfBasket(m, now), dry0: clamp01(m.dry), fromBasket: true, take: () => { L.basket = L.basket.filter((x) => x !== m); } }; }
  }

  return null;
}

/** 没得拿的时候说清楚为什么。 */
function nothingToTake(L, now) {
  const running = L.washers.find((m) => m && m.until > now), dirty = L.basket.find((m) => !m.washed);

  if (running) return `还没洗好：${running.what}${leftText(running.until, now)}。`;
  if (dirty) return `洗衣篮里的${dirty.what}是洗到一半停下的，还没洗干净，先 step="wash" 重洗。`;

  return '洗衣机里没有洗好的衣服。';
}

const carryOf = (out) => ({ ...(out.pieces.length > 0 ? { pieces: out.pieces } : {}), ...(out.sour ? { sour: true } : {}) });
const toBasket = (L, b) => { L.basket.push(b); L.basket = L.basket.slice(-12); };
const fromNote = (t) => (t.fromBasket && t.dry0 > 0 ? `（从洗衣篮里拿的，已经${dryWord(t.dry0)}）` : t.fromBasket ? '（从洗衣篮里拿的）' : '');
const NUM_RE = /([1-3一二三])\s*号/, NUM = { 1: 1, 2: 2, 3: 3, 一: 1, 二: 2, 三: 3 };

/** step="stop" 停哪台：what 写「1 号洗衣机」「烘干机」或者洗的什么；不写就是她自己开着的那台。返回 { pick } 或 { error }。 */
function pickMachine(L, who, what, now) {
  const all = [...L.washers.map((m, i) => ({ type: 'washer', i, m, name: WASHERS[i] })), ...L.dryers.map((m, i) => ({ type: 'dryer', i, m, name: DRYERS[i] }))].filter((x) => x.m);
  const running = all.filter((x) => x.m.until > now);
  const list = (xs) => xs.map((x) => `${x.name}（${x.m.who === who ? '你' : nameOf(x.m.who)}的${x.m.what}，${leftText(x.m.until, now)}）`).join('、');

  if (running.length === 0) return { error: `洗衣机、烘干机都没在转${all.length > 0 ? '；洗好、烘好了的不用停，直接 step="hang" / "dry" 拿出来或者 step="collect" 收' : ''}。` };

  const w = clip(what, 30);
  let hits;

  if (w) {
    const n = NUM[(w.match(NUM_RE) || [])[1]], type = /烘/.test(w) ? 'dryer' : /洗衣机/.test(w) ? 'washer' : '';

    hits = n || type ? running.filter((x) => (!type || x.type === type) && (!n || x.i + 1 === n)) : running.filter((x) => hitWhat(x.m, w));
  } else hits = running.filter((x) => x.m.who === who);

  if (hits.length > 1 && hits.filter((x) => x.m.who === who).length === 1) hits = hits.filter((x) => x.m.who === who);
  if (hits.length === 1) return { pick: hits[0] };
  if (hits.length === 0) return { error: `${w ? `没有在转的「${w}」` : '你没有开着的洗衣机、烘干机'}。在转的：${list(running)}。what 写停哪台（「1 号洗衣机」）或者洗的什么。` };

  return { error: `好几台在转：${list(hits)}。what 写停哪台（「2 号洗衣机」「1 号烘干机」）或者洗的什么。` };
}

/** 2026-11-10 老大：天台上晒衣服晒被褥。要白天、不下雨；太阳越好、风越大干得越快（11-28 加风和潮）。 */
function toRoof(root, who, s, L, { step, label, what, now, rnow, opts, spot: want = '' }) {
  const w = weatherOf(root, opts);
  const picked = pickSpot(L, want, true);

  if (picked.error) return { ok: false, text: picked.error };

  const sp = picked.spot;

  if (w.rain) return { ok: false, text: '下着雨，天台上晒不了。' };
  if (w.isDay === false) return { ok: false, text: '天黑了，等明天有太阳再晒。' };
  if (L.roof.length >= ROOF_MAX) return { ok: false, text: `天台的架子都挂满了（${ROOF_MAX} 件），先收一收。` };

  let name = clip(what, 30) || '被子', out = { pieces: [], sour: false, note: '' }, dry0 = 0, from = '';

  if (step === 'roof') {
    const t = takeOut(L, who, what, now); // 2026-11-29 洗衣篮里没干的也能拿上来晒

    if (!t) return { ok: false, text: nothingToTake(L, now) };

    name = t.m.what;
    out = t.out;
    dry0 = t.dry0;
    from = fromNote(t);
    t.take();
  } else if (!clip(what, 30)) name = label === '一筐衣服' ? '被子' : label;

  const hours = roofHours(w), left = Math.max(0.2, Math.round(10 * hours * (1 - dry0)) / 10);

  setHolding(root, who, { what: `一篮${name}`, kind: 'laundry', until: Date.now() + 5 * 60e3 }); // 2026-11-28 抱着洗衣篮上去晒
  L.roof.push({ who, what: name, until: now + left * 3600e3, at: now, fullMs: hours * 3600e3, kind: step, spot: sp.id, ...carryOf(out) });
  L.checkedAt ||= now;
  save(root, s);

  try { goTo(root, who, sp.room, { minutes: 5, why: `晒${name}`, now, auto: true, spot: spotShort(sp), busy: 5, busyWhat: '晒衣服' }); } catch { /* 挪不了就算了 */ }

  appendLog(root, { at: rnow, who, kind: 'laundry', text: `${sp.name}上晒${name}` });
  homeMoment(root, who, 'outdoor', { what: 'laundry', minutes: 8, level: 0.18 });

  return { ok: true, text: `${out.note}${name}${from}搭到${sp.name}上了，${w.sunny ? '太阳好' : '今天云多'}${Number(w.windLevel) >= 3 ? '、有风' : ''}，差不多 ${left} 小时，好了 step="collect" 收。天黑了不干，下雨会淋湿，记得收（没干也能抢收回来，collect 的 what 写名字或者「全部」）。` };
}

/**
 * step：wash 洗、dry 洗好的烘、hang 洗好的晾、roof 洗好的拿去天台晒、air 晒被褥、collect 收回来、stop 洗衣机 / 烘干机中途停下。what 写洗的是什么。
 * 2026-11-29：stop 停下来的、collect 没干就收的进洗衣篮；洗衣篮里洗过的可以再 dry / hang / roof，没洗干净的 wash 重洗。
 */
export function laundry(root, who, { step: stepIn = 'wash', what = '', minutes, spot = '' } = {}, opts = {}) {
  const step = stepIn === 'hang' && spotIsOutdoor(spot) ? 'roof' : stepIn; // 晾到外头（露台、天台）的走晒那条路（看天气）

  const { now, rnow } = clockOf(root, opts);
  const s = loadBathroom(root, opts), L = laundryState(s), label = clip(what, 30) || '一筐衣服', mine = (m) => (m.who === who ? 0 : 1);
  const finished = (list) => list.map((m, i) => ({ m, i })).filter((x) => x.m && x.m.until <= now).sort((a, b) => mine(a.m) - mine(b.m));
  const moveTo = (spot, why) => { try { goTo(root, who, 'laundry', { minutes: 3, why, now, auto: true, spot, busy: 3, busyWhat: String(why).slice(0, 8) }); } catch { /* 挪不了就算了 */ } };

  if (refreshRoof(L, weatherOf(root, opts), now)) save(root, s);

  if (step === 'wash') {
    const i = L.washers.findIndex((m) => !m);

    if (i === -1) return { ok: false, text: `三台洗衣机都占着：${L.washers.map((m, k) => `${WASHERS[k]}${m.until > now ? leftText(m.until, now) : '洗好了等人拿'}`).join('、')}。` };

    const mins = Math.max(15, Math.min(120, Number(minutes) || WASH_MIN)), used = [take(s, '洗衣液', who, null, ['laundryShelf']), take(s, '柔顺剂', who, null, ['laundryShelf'])];
    // 2026-11-29 洗衣篮里洗到一半停下的（还没洗干净）：what 不写或者对得上，就把它放回去从头洗
    const redo = L.basket.filter((m) => !m.washed && hitWhat(m, clip(what, 30))).sort((a, b) => mine(a) - mine(b))[0];
    let pieces = [], name = label;

    if (redo) {
      pieces = Array.isArray(redo.pieces) ? redo.pieces : [];
      name = redo.what;
      L.basket = L.basket.filter((x) => x !== redo);
    } else {
      try { pieces = takeForWash(root, who, label, rnow); washLinen(root, who, label, rnow); } catch { /* 衣物记不上不影响洗 */ }
    }

    L.washers[i] = { who, what: name, until: now + mins * 60e3, at: now, ...(pieces.length > 0 ? { pieces } : {}) };
    save(root, s);
    moveTo('洗衣机前', `洗${name}`);
    appendLog(root, { at: rnow, who, kind: 'laundry', text: `${redo ? '重洗' : '洗'}${name}（${WASHERS[i]}，${mins} 分钟）` });
    homeMoment(root, who, 'outdoor', { what: 'laundry', minutes: 5, level: 0.12 });

    const inside = pieces.length > 0 ? `这一桶里：${piecesText(pieces, who)}（洗好收回来以前都穿不了）。` : '';
    const dirtyLeft = !redo && L.basket.some((m) => !m.washed) ? '洗衣篮里还有洗到一半停下的，要重洗再 step="wash"（what 写它的名字）。' : '';

    return { ok: true, text: `${redo ? `洗衣篮里湿着的${name}重新放进${WASHERS[i]}从头洗` : `${name}放进${WASHERS[i]}了`}，${mins} 分钟。${inside}${usedText(used) ? `用了：${usedText(used)}。` : ''}洗好了尽快 step="dry" 烘或者 step="hang" 晾，在洗衣机里闷久了会馊；想半路停下用 step="stop"。${dirtyLeft}${lowNote(used)}` };
  }

  if (step === 'stop') {
    const r = pickMachine(L, who, what, now);

    if (r.error) return { ok: false, text: r.error };

    const { type, i, m, name } = r.pick, defMin = type === 'washer' ? WASH_MIN : DRY_MIN;
    const frac = runFrac(m, now, defMin), ran = Math.max(1, Math.round((now - runStart(m, defMin)) / 60e3));
    const pieces = Array.isArray(m.pieces) ? m.pieces : [], base = { who: m.who, what: m.what, ...(pieces.length > 0 ? { pieces } : {}), since: now };
    let text;

    if (type === 'washer') {
      L.washers[i] = null;

      if (frac < 0.5) {
        toBasket(L, { ...base, washed: false, dry: 0 });
        text = `${name}停了：${m.what}才洗了 ${ran} 分钟（不到一半），拿出来湿漉漉的、还没洗干净，放在洗衣间的洗衣篮里了。要重洗就 step="wash"（放进空着的洗衣机从头洗）；湿着放久了会闷馊，洗干净收回来以前还是穿不了。`;
      } else {
        toBasket(L, { ...base, washed: true, dry: 0 });
        text = `${name}停了：${m.what}洗了 ${ran} 分钟（过了一大半），算洗过了，就是没甩干、湿哒哒的，放在洗衣篮里了。拿去 step="hang" 晾、"roof" 晒或者 "dry" 烘（what 写「${m.what}」）；干了收回来以前穿不了，湿着放久了会闷馊。`;
      }
    } else {
      L.dryers[i] = null;

      const dry0 = clamp01(m.dry0), dry = clamp01(dry0 + (1 - dry0) * frac);

      if (dry >= 0.95) {
        try { backFromWash(root, pieces.length > 0 ? pieces : piecesFromText(root, m.what, rnow), rnow, { sour: Boolean(m.sour) }); } catch { /* 记不上不影响收 */ }

        text = `${name}停了：${m.what}烘了 ${ran} 分钟，已经干透了，直接收回来了。${m.sour ? '闷馊过的那桶还是一股馊味，先放脏衣篓，得重洗。' : ''}`;
      } else {
        toBasket(L, { ...base, washed: true, dry, ...(m.sour ? { sour: true } : {}) });
        text = `${name}停了：${m.what}烘了 ${ran} 分钟，${dryWord(dry)}，放在洗衣篮里了。再烘 step="dry"、或者拿去 step="hang" 晾（what 写「${m.what}」）；没干透收不进衣柜。`;
      }
    }

    save(root, s);
    moveTo(type === 'washer' ? '洗衣机前' : '烘干机前', `停${type === 'washer' ? '洗衣机' : '烘干机'}`);
    appendLog(root, { at: rnow, who, kind: 'laundry', text: `停了${name}（${m.what}，转了 ${ran} 分钟）` });

    return { ok: true, text };
  }

  if (step === 'dry' || step === 'hang') {
    const t = takeOut(L, who, what, now);

    if (!t) return { ok: false, text: nothingToTake(L, now) };

    const { m, out, dry0 } = t, carry = carryOf(out), from = fromNote(t);

    if (step === 'hang') {
      const picked = pickSpot(L, spot, false);

      if (picked.error) return { ok: false, text: picked.error };

      const sp = picked.spot, full = Math.round(10 * lineHours(weatherOf(root, opts)) * (sp.slow || 1)) / 10, hours = Math.max(0.2, Math.round(10 * full * (1 - dry0)) / 10);
      t.take();
      L.line.push({ who, what: m.what, until: now + hours * 3600e3, at: now, fullMs: full * 3600e3, spot: sp.id, ...carry });
      setHolding(root, who, { what: `一篮${m.what}`, kind: 'laundry', until: Date.now() + 4 * 60e3 }); // 2026-11-28 抱着洗衣篮过去晾（3D 家）
      L.line = L.line.slice(-12);
      save(root, s);

      if (sp.room === 'laundry') moveTo(spotShort(sp), `晾${m.what}`);
      else { try { goTo(root, who, sp.room, { minutes: 4, why: `晾${m.what}`, now, auto: true, spot: spotShort(sp), busy: 4, busyWhat: '晾衣服' }); } catch { /* 挪不了就算了 */ } }

      appendLog(root, { at: rnow, who, kind: 'laundry', text: `晾${m.what}` });
      homeMoment(root, who, 'outdoor', { what: 'laundry', minutes: 8, level: 0.15 });

      return { ok: true, text: `${out.note}${m.what}${from}晾到${sp.name}上了，今天差不多 ${hours} 小时干（${sp.room === 'laundry' ? '旁边开着除湿机；' : ''}天潮、天冷干得慢）。` };
    }

    const d = L.dryers.findIndex((x) => !x);

    if (d === -1) return { ok: false, text: `两台烘干机都占着：${L.dryers.map((x, k) => `${DRYERS[k]}${x.until > now ? leftText(x.until, now) : '烘好了等人收'}`).join('、')}。也可以 step="hang" 晾。` };

    const mins = Math.max(15, Math.min(120, Number(minutes) || Math.round(DRY_MIN * (1 - dry0)))), used = [take(s, '烘干纸', who, 1, ['dryerShelf'])];
    t.take();
    L.dryers[d] = { who, what: m.what, until: now + mins * 60e3, at: now, ...(dry0 > 0 ? { dry0 } : {}), ...carry };
    save(root, s);
    moveTo('烘干机前', `烘${m.what}`);
    appendLog(root, { at: rnow, who, kind: 'laundry', text: `烘${m.what}（${DRYERS[d]}，${mins} 分钟）` });

    return { ok: true, text: `${out.note}${m.what}${from}放进${DRYERS[d]}了，${mins} 分钟。烘好了 step="collect" 收；想半路停下用 step="stop"。${lowNote(used.filter((u) => !u.missing))}` };
  }

  if (step === 'collect') {
    const w = weatherOf(root, opts), want = clip(what, 30);
    // 2026-11-29 没干的也能收（天台要下雨了抢收）：what 写那件的名字、晾在哪，或者「全部」「没干的也收」
    const grabAll = /全部|都收|都拿|没干|湿|抢收|半干|一起收/.test(want);
    const wetHit = (x, outdoor) => grabAll || Boolean(want && (hitWhat(x, want) || spotName(x, outdoor).includes(want) || (/外头|外面/.test(want) && outdoor)));
    const dry = finished(L.dryers), hung = L.line.filter((x) => x.until <= now), sunned = L.roof.filter((x) => x.until <= now);
    const wet = [...L.line.filter((x) => x.until > now && wetHit(x, false)).map((x) => ({ x, outdoor: false })), ...L.roof.filter((x) => x.until > now && wetHit(x, true)).map((x) => ({ x, outdoor: true }))]
      .map((e) => ({ ...e, dry: hangDry(e.x, e.outdoor, w, now) }));
    const nearly = wet.filter((e) => e.dry >= 0.95), damp = wet.filter((e) => e.dry < 0.95); // 差一点就干的当干了
    const got = [...dry.map((x) => x.m.what), ...hung.map((x) => x.what), ...sunned.map((x) => x.what), ...nearly.map((e) => e.x.what)];

    if (got.length === 0 && damp.length === 0) {
      const wait = [...L.dryers.filter(Boolean), ...L.line, ...L.roof].filter((x) => x.until > now).map((x) => `${x.what}${leftText(x.until, now)}`);
      const inDryer = want && L.dryers.some((x) => x && x.until > now && hitWhat(x, want));

      return { ok: false, text: wait.length > 0 ? `还没干：${wait.join('、')}。${inDryer ? '烘干机里的要拿出来用 step="stop"。' : '要现在就收（比如天台要下雨了抢收），what 写那件的名字、晾在哪，或者写「全部」：收回来是湿的，先放洗衣篮，之后再晾、再烘。'}` : '烘干机和晾衣杆上没有要收的。' };
    }

    // 2026-11-28 收回来的衣服回衣柜 / 抽屉能穿了；闷馊了的回脏衣篓；天台淋过雨的说一声
    const back = [...dry.map((x) => x.m), ...hung, ...sunned, ...nearly.map((e) => e.x)];

    for (const m of back) { try { backFromWash(root, Array.isArray(m.pieces) ? m.pieces : piecesFromText(root, m.what, rnow), rnow, { sour: Boolean(m.sour) }); } catch { /* 记不上不影响收 */ } }

    // 2026-11-29 没干的进洗衣篮：衣服还算「在洗」，收不进衣柜、穿不了；晒被子没淋雨的只是没晒透，收了就是了
    const early = [], wetIn = [];

    for (const e of damp) {
      if (e.x.kind === 'air' && !e.x.rained) { early.push(e); continue; }

      toBasket(L, { who: e.x.who, what: e.x.what, ...(Array.isArray(e.x.pieces) ? { pieces: e.x.pieces } : {}), ...(e.x.sour ? { sour: true } : {}), washed: true, dry: e.dry, since: now, ...(e.x.kind === 'air' ? { kind: 'air' } : {}), ...(e.x.rained ? { rained: true } : {}) });
      wetIn.push(e);
    }

    const taken = new Set(wet.map((e) => e.x));
    const sourNote = back.some((m) => m.sour) ? '闷馊过的那桶还是一股馊味，收回来先放脏衣篓，得重洗。' : '';
    const rainNote = sunned.some((m) => m.rained) ? '天台上的淋过雨，晒了这么久才干。' : '';

    for (const { i } of dry) L.dryers[i] = null;

    L.line = L.line.filter((x) => x.until > now && !taken.has(x));
    L.roof = L.roof.filter((x) => x.until > now && !taken.has(x));
    save(root, s);
    moveTo('晾衣区', '收衣服');
    appendLog(root, { at: rnow, who, kind: 'laundry', text: `收了${[...got, ...damp.map((e) => `${e.x.what}（没干）`)].join('、')}` });
    homeMoment(root, who, 'outdoor', { what: 'laundry', minutes: 5, level: 0.12 });

    const avgDry = early.reduce((a, e) => a + e.dry, 0) / Math.max(1, early.length);
    const gotText = got.length > 0 ? `收好了：${got.join('、')}。${sunned.some((x) => /被|褥|毯/.test(x.what) && !x.sour) ? '被子一股太阳味。' : ''}${rainNote}${sourNote}` : '';
    const wetText = wetIn.length > 0 ? `没干的也收回来了：${wetIn.map((e) => `${e.x.what}（${e.x.rained && w.rain && e.outdoor ? '淋湿了' : dryWord(e.dry)}）`).join('、')}——放在洗衣篮里，没干透不能放回衣柜穿；之后 step="hang" 再晾、"dry" 烘，不下雨了也能 "roof" 再晒，what 写名字。${w.rain && wetIn.some((e) => e.outdoor) ? '外头下着雨，抢着收回来的。' : ''}湿着放久了会闷馊。` : '';
    const earlyText = early.length > 0 ? `${early.map((e) => e.x.what).join('、')}晒了 ${Math.max(1, Math.round(avgDry * 10))} 成就收了，没晒透。` : '';

    return { ok: true, text: `${gotText}${wetText}${earlyText}` };
  }

  if (step === 'roof' || step === 'air') return toRoof(root, who, s, L, { step, label, what, now, rnow, opts, spot });

  return { ok: false, text: 'step 写 wash（洗）、dry（烘）、hang（晾）、roof（洗好的拿去天台晒）、air（晒被褥）、collect（收，没干的也能收）或 stop（洗衣机 / 烘干机半路停下）。' };
}

const spotName = (m, outdoor) => HANG_SPOTS.find((x) => x.id === spotOfEntry(m, outdoor))?.name || (outdoor ? '天台' : '晾衣杆');

function laundryLine(s, viewer, now) {
  const L = s.laundry;

  if (!L) return '';

  const sat = (m) => { const h = (now - m.until) / 3600e3;

 return h >= SOUR_AFTER_H || m.sour ? `（放了 ${Math.round(h)} 个小时，闷馊了）` : h >= 1 ? `（放了 ${Math.round(h)} 个小时了）` : ''; };
  const say = (name, m, busy, done) => (m ? `${name}：${m.who === viewer ? '你' : nameOf(m.who)}的${m.what}${m.until > now ? `，${busy}${leftText(m.until, now)}${m.rained ? '（淋过雨）' : ''}` : `，${done}${name.includes('洗衣机') ? sat(m) : ''}`}` : '');
  // 2026-11-29 洗衣篮里停下来的、没干就收回来的
  const basket = (m) => { const h = (now - (Number(m.since) || now)) / 3600e3, sour = m.sour || (clamp01(m.dry) < 0.6 && h >= SOUR_AFTER_H);

    return `洗衣篮：${m.who === viewer ? '你' : nameOf(m.who)}的${m.what}，${m.washed ? `${m.kind === 'air' ? '淋湿了，' : '洗过了，'}${dryWord(clamp01(m.dry))}` : '洗到一半停下的，湿着、还没洗干净'}${sour ? `（湿着放了 ${Math.round(h)} 个小时，闷馊了）` : h >= 1 ? `（放了 ${Math.round(h)} 个小时了）` : ''}`; };
  const bits = [...(L.washers || []).map((m, i) => say(WASHERS[i], m, '在洗', '洗好了等人拿')), ...(L.dryers || []).map((m, i) => say(DRYERS[i], m, '在烘', '烘好了等人收')), ...(L.line || []).map((m) => say(spotName(m, false), m, '晾着', '干了等人收')), ...(L.roof || []).map((m) => say(spotName(m, true), m, '晒着', '晒好了等人收')), ...(L.basket || []).map(basket)].filter(Boolean);

  return bits.join('；');
}

/** 用一样东西（吃药、贴创可贴、灌暖水袋、抹护手霜、换卫生巾、量体温……）。qty 不给按一次的量。 */
export function useItem(root, who, { name, qty, note = '' } = {}, opts = {}) {
  const { rnow } = clockOf(root, opts);
  const n = clip(name, 40);

  if (!n) return { ok: false, text: '用什么？name 写上东西的名字。' };

  const s = loadBathroom(root, opts);
  const u = take(s, n, who, qty);

  if (u.missing) return { ok: false, text: `家里没有${n}。要的话用 action="add" 添上。` };
  if (!u.tool && !u.took) return { ok: false, text: `${u.name}已经用完了。要补用 action="add"。` };

  save(root, s);
  homeMoment(root, who, 'use', { name: u.name, itemKind: u.item?.kind || '', ...(note ? { note: clip(note, 60) } : {}) }); // 11-10：原来写 kind 把事件种类盖掉了，吃药、暖水袋进不了身体；11-27 带上她写的那句（创可贴贴哪根手指）
  appendLog(root, { at: rnow, who, kind: 'use', text: `用了${u.tool ? u.name : `${u.name} ${qtyText(u.took, u.unit)}`}${note ? `（${clip(note, 60)}）` : ''}` });
  const where = PLACES[u.item?.place] ? `（${roomName(PLACES[u.item.place].room)}的${PLACES[u.item.place].name}）` : '';

  return { ok: true, text: u.tool ? `用了${u.name}${where}。` : `用了${u.name} ${qtyText(u.took, u.unit)}${where}，还剩 ${qtyText(u.left, u.unit)}。${lowNote([u])}`.trim() };
}

/** 添东西（想要就添，不用出门买；老大带回来的、自己做的也走这里）。items: [{ name, qty, unit, kind, place, owner, note }] */
export function addItems(root, who, items = [], opts = {}) {
  const { rnow } = clockOf(root, opts);
  const s = loadBathroom(root, opts);
  const added = [];

  for (const raw of (Array.isArray(items) ? items : []).slice(0, 20)) {
    const name = clip(raw?.name, 40);

    if (!name) continue;

    const kind = KINDS.includes(raw.kind) ? raw.kind : guessKind(name);
    const place = resolvePlace(raw.place) || defaultPlace(kind, name);
    const qty = Math.max(0, Number(raw.qty) || 1);
    const unit = clip(raw.unit, 6) || (kind === '用具' ? '个' : '');
    const owner = ownerOfRaw(raw.owner);
    const same = s.items.find((it) => it.name === name && it.place === place && it.unit === unit && it.owner === owner && it.kind !== '用具');

    if (same) { same.qty = r2(same.qty + qty); same.full = Math.max(same.full || 0, same.qty); }
    else s.items.push({ id: newId(), name, kind, qty, unit, full: qty, place, owner, note: clip(raw.note, 40), by: who, at: rnow });

    added.push(`${name} ${qtyText(qty, unit)}（放在${roomName(PLACES[place].room)}的${PLACES[place].name}）`);
  }

  if (added.length === 0) return { ok: false, text: '没添上：items 里每样至少写个 name。' };

  save(root, s);
  appendLog(root, { at: rnow, who, kind: 'add', text: `添了：${added.join('、')}` });

  return { ok: true, text: `添好了：${added.join('；')}。` };
}

/** 扔掉 / 拿走（坏了、不要了）。qty 不给就整样拿走。 */
export function discard(root, who, { name, qty } = {}, opts = {}) {
  const { rnow } = clockOf(root, opts);
  const s = loadBathroom(root, opts);
  const it = findItems(s, name, who)[0];

  if (!it) return { ok: false, text: `没找到${clip(name, 40) || '这样东西'}。` };

  const all = !(Number(qty) > 0) || Number(qty) >= it.qty;

  if (all) s.items = s.items.filter((x) => x !== it);
  else it.qty = r2(it.qty - Number(qty));

  save(root, s);
  appendLog(root, { at: rnow, who, kind: 'discard', text: `扔了${it.name}${all ? '' : ` ${qtyText(Number(qty), it.unit)}`}` });

  const binNote = addTrash(root, 'bath', it.name, { now: rnow }); // 2026-11-28 进卫生间的垃圾桶

  return { ok: true, text: `${all ? `${it.name}拿走了` : `${it.name}扔了 ${qtyText(Number(qty), it.unit)}，还剩 ${qtyText(it.qty, it.unit)}`}。${binNote}` };
}

// ── 6. 看 ───────────────────────────────────────────────────────────────
const LAST_LABEL = [['bath', '洗澡'], ['hair', '洗头'], ['teeth', '刷牙'], ['face', '洗脸'], ['toilet', '上厕所']];
function lastLine(s, who, rnow) {
  const L = s.last[who] || {};
  const bits = LAST_LABEL.map(([k, label]) => (L[k]?.at ? `${label} ${agoText(L[k].at, rnow)}${k === 'bath' ? (L[k].how === 'shower' ? '（冲澡）' : '（泡澡）') : ''}` : `${label}：在家里还没有过`));

  return bits.join('；');
}

const itemLine = (it, viewer) => `${it.name}${ownerTag(it, viewer)}${it.kind === '用具' ? (it.qty > 1 ? ` ${it.qty} ${it.unit}` : '') : ` ${qtyText(it.qty, it.unit)}`}${it.kind !== '用具' && it.qty <= 0 ? '（用完了）' : LOW(it) ? '（快用完了）' : ''}${it.note ? `，${it.note}` : ''}`;

export function bathroomLook(root, who, now = Date.now(), opts = {}) {
  const { rnow } = clockOf(root, { ...opts, now });
  const s = loadBathroom(root, { ...opts, now });
  const lines = [`你：${lastLine(s, who, rnow)}。`];
  const busy = signAt(root, s, 'bath', now), busyWc = signAt(root, s, 'wc', now); // 2026-11-29 撂下了的牌子不算

  if (busy) lines.push(`浴室这会儿${busy.who === who ? '是你在用' : `有人：${nameOf(busy.who)}在里面`}（湿区的牌子翻着「有人」，洗手台和马桶间照常用）。`);
  if (busyWc) lines.push(`一楼淋浴间这会儿${busyWc.who === who ? '是你在用' : `有人：${nameOf(busyWc.who)}在里面`}。`);

  const clothes = laundryLine(s, who, now);

  if (clothes) lines.push(`【洗衣】${clothes}`);

  for (const room of ['wc', 'bath', 'storage', 'laundry']) {
    const places = PLACE_IDS.filter((p) => PLACES[p].room === room);
    const parts = places.map((p) => { const its = s.items.filter((it) => it.place === p);

 return its.length > 0 ? `${PLACES[p].name}：${its.map((it) => itemLine(it, who)).join('；')}` : ''; }).filter(Boolean);

    if (parts.length > 0) lines.push(`【${roomName(room)}】${parts.join('\n  ')}`);
  }

  const recent = readBathroomLog(root, 6).filter((r) => r.kind !== 'seed').map((r) => `${agoText(r.at, rnow)} ${nameOf(r.who)}${r.text}`);

  if (recent.length > 0) lines.push(`最近：${recent.join('；')}`);

  return lines.join('\n');
}

/** 控制台用（只读）。 */
export function bathroomSnapshot(root, now = Date.now(), opts = {}) {
  const { rnow } = clockOf(root, { ...opts, now });
  const s = loadBathroom(root, { ...opts, now });

  return {
    ok: true, realNow: rnow,
    places: PLACE_IDS.map((p) => ({ id: p, name: PLACES[p].name, room: PLACES[p].room, roomName: roomName(PLACES[p].room), items: s.items.filter((it) => it.place === p).map((it) => ({ name: it.name, kind: it.kind, qty: it.qty, unit: it.unit, full: it.full, owner: it.owner, note: it.note, low: LOW(it), empty: it.kind !== '用具' && it.qty <= 0 })) })),
    last: { fish: s.last.fish, sister: s.last.sister, sanmei: s.last.sanmei || {} },
    busy: signAt(root, s, 'bath', now),
    busyWc: signAt(root, s, 'wc', now),
    laundry: { washers: s.laundry?.washers || [null, null, null], dryers: s.laundry?.dryers || [null, null], line: (s.laundry?.line || []).map((x) => ({ ...x, spot: spotOfEntry(x, false) })), roof: (s.laundry?.roof || []).map((x) => ({ ...x, spot: spotOfEntry(x, true) })), basket: s.laundry?.basket || [] },
    now, hangSpots: HANG_SPOTS, // 2026-11-28 3D 家：洗衣机在不在转（until > now）、衣服晾在哪
    log: readBathroomLog(root, 20)
  };
}

/** 叫醒时那一句：两天以上没洗澡、或者还没在家里洗过，才说（只说事实）；浴室有人也说。 */
export function hygieneLine(root, who, now = Date.now(), opts = {}) {
  try {
    const { rnow } = clockOf(root, { ...opts, now });
    const s = readJson(stateFile(root));
    const at = s?.last?.[who]?.bath?.at;
    const day = (ms) => Math.floor((ms + BJ) / DAY);
    const bits = [];

    if (!at) bits.push('搬进灯塔以后你还没在家里洗过澡（二楼浴室，洗漱的东西备齐了，bathroom 工具）');
    else if (day(rnow) - day(at) >= 2) bits.push(`离你上次洗澡 ${day(rnow) - day(at)} 天了`);

    const busy = s?.busy ? signAt(root, s, 'bath', now) : null, busyWc = s?.busy ? signAt(root, s, 'wc', now) : null; // 2026-11-29 撂下了的牌子不算

    if (busy && busy.who !== who) bits.push(`${nameOf(busy.who)}在浴室${busy.how === 'shower' ? '冲澡' : '泡澡'}`);
    if (busyWc && busyWc.who !== who) bits.push(`${nameOf(busyWc.who)}在一楼淋浴间冲澡`);

    return { text: bits.join('；'), sig: `${at ? day(rnow) - day(at) : 'never'}|${busy ? busy.who : ''}|${busyWc ? busyWc.who : ''}` };
  } catch { return { text: '', sig: '' }; }
}

/** 屋里「现在这儿放着」：只说个大概（几样东西），细的用 bathroom look。 */
function roomStuff(root, roomId, nowMs, viewer) {
  const s = readJson(stateFile(root));

  if (!s?.items) return [];

  const out = [];

  for (const p of PLACE_IDS.filter((x) => PLACES[x].room === roomId)) {
    const its = s.items.filter((it) => it.place === p);

    if (its.length > 0) out.push(`${PLACES[p].name}上：${its.slice(0, 6).map((it) => `${it.name}${ownerTag(it, viewer)}`).join('、')}${its.length > 6 ? ` 等 ${its.length} 样` : ''}`);
  }

  const sign = (key) => (s.busy ? signAt(root, s, key, nowMs) : null); // 2026-11-29 撂下了的牌子不算
  const busy = roomId === 'bath' ? sign('bath') : null, busyWc = roomId === 'wc' ? sign('wc') : null;

  if (busy) out.push(`湿区门口牌子翻着「有人」（${nameOf(busy.who)}）`);
  if (busyWc) out.push(`淋浴间里有人（${nameOf(busyWc.who)}）`);
  if (roomId === 'laundry') { const c = laundryLine(s, viewer, nowMs);

 if (c) out.push(c); }

  return out;
}

addRoomStuff(roomStuff);
addHomeLineExtra((root, who, nowMs) => hygieneLine(root, who, nowMs));

// ── 7. 工具（两边同名同参数）─────────────────────────────────────────────
export const BATHROOM_TOOL = Object.freeze({
  name: 'bathroom',
  description: '家里的洗漱和日用品：一楼卫生间（干湿分开：马桶、洗手池、镜柜，加一间淋浴房）、二楼浴室（三分离：洗手台、马桶间、湿区的大浴缸和淋浴房）、储物间的药箱和暖水袋、洗衣间（三台洗衣机、两台烘干机、晾衣区）、隔壁的家政间（干湿分开：湿区拖把池、水桶，干区家政柜、吸尘器、扫帚簸箕）。'
    + 'action="look" 看看有什么、还剩多少、你上次洗澡 / 洗头 / 刷牙是什么时候；'
    + 'action="bath" 洗澡（how="soak" 泡澡，只有二楼有浴缸；"shower" 冲澡；where="一楼" / "二楼" 用哪边，不写按你在哪层；hair=true 顺便洗头；salt=true 放浴盐；minutes 洗多久；with 写上姐姐 / 妹妹就一起洗），门口牌子翻到「有人」；洗澡要花真时间，想半路不洗了用 home action="stop" 撂下（正洗着再叫 bath、text 写「先不泡了」也行），洗了不到三成的不算洗过；'
    + 'action="brush" 刷牙；action="face" 洗脸（skincare=true 再抹面霜）；action="toilet" 上厕所（这三样都是就近，where 可以指定楼层）；'
    + 'action="laundry" 洗衣服（step="wash" 洗、"dry" 洗好的烘、"hang" 洗好的晾、"roof" 洗好的拿去天台晒、"air" 把被褥拿去天台晒、"collect" 收、"stop" 洗衣机 / 烘干机半路停下；what 写洗的是什么；晾、晒时 spot 写晾哪儿：' + HANG_SPOTS.map((x) => x.name).join('、') + '，不写挑空着的；屋里的干得慢，外头的看天气。'
    + 'stop 的 what 写停哪台（「1 号洗衣机」「烘干机」）或者洗的什么，不写就是你自己开着的那台：洗衣机洗了不到一半停的，衣服湿着、还没洗干净，再 wash 重洗；过了一半的算洗过、湿着，拿去 hang / dry；烘干机停了没干透的拿去晾或者再烘。'
    + 'collect 平常只收干了的；what 写那件的名字、晾在哪或者「全部」，没干的也收回来（天台要下雨了抢收），收回来是湿的 / 半干的，放洗衣篮里，之后再 hang / dry / roof。没干透的收不进衣柜、穿不了，湿着放久了会闷馊）；'
    + 'action="use" 用一样东西（吃药、贴创可贴、灌暖水袋、抹护手霜、换卫生巾、量体温……name 写名字，qty 用多少，不写按一次的量）；'
    + 'action="add" 添东西（想要什么就添，不用出门买；items 每样写 name、qty、unit，可选 place、owner、note）；action="discard" 扔掉 / 拿走。'
    + '什么时候洗、用什么都是你自己定。',
  actionDescribe: 'look 看 / bath 洗澡 / brush 刷牙 / face 洗脸 / toilet 上厕所 / laundry 洗衣服 / use 用一样东西 / add 添 / discard 扔',
  placeDescribe: `放在哪：${PLACE_IDS.map((p) => `${p}=${roomName(PLACES[p].room)}的${PLACES[p].name}`).join('，')}；不写按东西猜`,
  kinds: KINDS
});

/** 工具分派（两边共用）。 */
export function bathroomAction(root, who, args = {}, opts = {}) {
  const a = args || {};

  switch (a.action) {
  case 'bath': { return bath(root, who, { how: a.how, hair: a.hair, salt: a.salt, minutes: a.minutes, with: a.with, note: a.text, where: a.where }, opts).text; }

  case 'brush': { return brush(root, who, { ...opts, where: a.where }).text; }

  case 'face': { return face(root, who, { skincare: a.skincare }, { ...opts, where: a.where }).text; }

  case 'toilet': { return toilet(root, who, { ...opts, where: a.where }).text; }

  case 'laundry': { return laundry(root, who, { step: a.step, what: a.what, minutes: a.minutes, spot: a.spot }, opts).text; }

  case 'use': { return useItem(root, who, { name: a.name, qty: a.qty, note: a.text }, opts).text; }

  case 'add': { return addItems(root, who, a.items || [], opts).text; }

  case 'discard': { return discard(root, who, { name: a.name, qty: a.qty }, opts).text; }

  default: { return bathroomLook(root, who, opts.now ?? Date.now(), opts); }
  }
}

export const _internals = { SEED, SEED2, stateFile, logFile, readWhere };
