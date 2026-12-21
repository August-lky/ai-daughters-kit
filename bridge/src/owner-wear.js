// 老爹今天穿什么（2026-12-19 老大：「以后她们和我合照，要以当天穿着的服装为准；她们也要知道我穿着啥」）。
// 跟 3D 家立牌换衣服同一套挑法（public/home3d/owner-outfit.js 的 seasonFor）：在家穿那一季的居家服；
// 出门上班（家里记着「上班去了 / 下班在路上」，或者没记但今天是上班日、上班钟点里不在家）穿原设定那身灰西装；
// 别的出门穿那一季的外出服。这里只算，读家里记录在 home.js 的 ownerWearNow。
import path from 'node:path';
import { seasonFor } from '../public/home3d/owner-outfit.js';

// 衣服怎么说（照 共享/家/老爹/常服/ 那八张设定图写的；改了图这里跟着改）
export const OWNER_WEAR = Object.freeze({
  'spring-home': '灰色长袖T恤、藏青抽绳家居裤、灰拖鞋',
  'summer-home': '白T恤、灰色短裤、人字拖',
  'autumn-home': '米色麻花开衫套白T恤、灰色束脚家居裤、毛绒拖鞋',
  'winter-home': '藏青珊瑚绒家居服一套、毛绒拖鞋',
  'spring-out': '卡其工装夹克套白T恤、浅蓝牛仔裤、白球鞋',
  'summer-out': '浅蓝云朵图案T恤、卡其短裤、米色棒球帽、斜挎小包、白球鞋',
  'autumn-out': '墨绿连帽卫衣、深色牛仔裤、灰球鞋',
  'winter-out': '黑色短款羽绒服、灰围巾、深色牛仔裤、棕色短靴',
  work: '上班那身：灰西装、白衬衫、深色领带、挂着工牌、黑皮鞋'
});

const ZH = Object.freeze({ spring: '春', summer: '夏', autumn: '秋', winter: '冬', home: '居家', out: '外出' });
const BJ = 8 * 3600e3;
const WORK_HOURS = [8, 22]; // 作息里写的八点出门、十点左右到家

/**
 * 老爹此刻穿哪套。facts 都是调用方读好的：
 * home 在家（room 有、没出门）；out 家里记的 'work' / 'offwork' / ''；weather 天气（带 season、feelsC）；workday 今天上不上班；realMs 真实时间。
 * 回 { key, text }：key 是 'winter-home' / 'work' 这种。
 */
export function ownerWearOf(facts = {}) {
  const { home = false, weather = {}, realMs = Date.now() } = facts;

  if (home) return wearOf(`${seasonFor({ weather }, realMs, false)}-home`);
  if (atWork(facts, realMs)) return wearOf('work');

  return wearOf(`${seasonFor({ weather }, realMs, true)}-out`);
}

/** 不在家时算不算在上班：家里记着上班 / 下班路上；没记就看今天是不是上班日、是不是上班钟点。 */
function atWork({ out = '', workday = false }, realMs) {
  if (out === 'work' || out === 'offwork') return true;

  const h = new Date(realMs + BJ).getUTCHours();

  return workday && h >= WORK_HOURS[0] && h < WORK_HOURS[1];
}

const wearOf = (key) => ({ key, text: OWNER_WEAR[key] });

/**
 * 合照带的老爹参考图：上班穿西装用原来的设定图；常服用 共享/家/老爹/常服/合照参考/合照-冬-居家.jpg 这种
 * （左边是原设定图的两张脸，右边是那套常服的全身正背面；scripts/make-owner-photo-refs.py 拼的）。
 */
export function ownerWearRef(homeDir, key) {
  if (key === 'work' || !OWNER_WEAR[key]) return path.join(homeDir, '老爹', '设定图-全身三视图.jpg');

  const [season, place] = key.split('-');

  return path.join(homeDir, '老爹', '常服', '合照参考', `合照-${ZH[season]}-${ZH[place]}.jpg`);
}
