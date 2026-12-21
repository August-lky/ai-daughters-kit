// 身体核心·影子记录（2026-11-05，照 body-shadow.js 的样子）：每分钟一拍，只算、只记录、只在控制台显示。
// 不进她们的提示，不改她们的行为，不写回激素，不调模型，不花钱。她看不到。
//
// 事件从哪来（全是只读，从上次读到的位置接着读新行；第一次起从文件末尾开始，不回放历史；超过十分钟的旧行跳过）：
//   1. 激素日志 state/hormones-<who>.jsonl（hormone-feed 记的）：她发出去的话 → 说话耗气；被夸、被凶、被安慰、新鲜事……→ 心里的一下；
//      最后一行的 lv（压力、困……）当这一分钟的心理水平，asleep 当睡没睡（没给 isAsleep 的时候）。
//   2. 共享/家/动静-<who>.jsonl（home.js 的 homeMoment）：eat 吃了什么、tea 泡了茶、cook / wash 站着干活；
//      共享/家/触碰.jsonl（touch.js）：被碰了（to 是她），或者她去抱别人（from 是她）。
//   3. 共享/家/厨房日志.jsonl：她吃的那一口写着「已经放坏了」→ 吃坏了。
//   4. 共享/家/在哪-<who>.json：在哪间屋（楼层变了 = 上下楼；露台、外廊、门廊算室外；在浴室泡着算泡澡）。
//   5. 共享/家/天气.json：外面的温度、体感、湿度、风、白天黑夜。
//   只认类型、时间、菜名 / 茶名、碰法、屋子，不留任何聊天原文、号码。
//
// 写到哪：妹妹 state/physio-fish.json + .jsonl；姐姐 sister/state/physio-sister.json + .jsonl（stateDir 由调用方给）。
//   .json 是快照（整个身体状态 + 最近四小时每分钟、最近一天每十分钟的曲线，重启接着算）；.jsonl 一分钟一行。
//   换天把 .jsonl 改名 physio-<who>.<日期>.jsonl，单个超过 4MB 另起一份，留 30 天。

import fs from 'node:fs';
import { WATER_TEMP } from '../activity-fun-state.js';
import { lampClimate } from '../aircon.js'; // 2026-11-19 灯室迷你空调
import path from 'node:path';
import { eventsFromHormoneLine, readNewLines } from '../body-shadow.js';
import { bjStamp } from '../hormone-shadow.js';
import { HOUSE, ownerHereRecent } from '../home.js';
import { floorsBy } from '../home-space.js'; // 2026-12-19 直通电梯：坐电梯的那几层不算爬楼梯
import { rainCoverOf } from '../raingear.js'; // 2026-11-28 打伞、穿雨衣、淋着
import { createState, snapshot, step } from './core.js';
import { nutritionOf } from './digestion.js'; // 2026-11-21 舌头营养回表用
import { COMMON as C, HORMONE_KEYS, MIND_IMPULSES, USUAL_CLO } from './params.js';
import { r1, r2, r3 } from './util.js';
import { takeSides } from './acts.js'; // 2026-11-21 手上的事
import { applyActSides } from '../act-sides.js';
import { brainDirOf, firstOther, pairOf } from '../residents.js'; // 2026-12-16 住户表

const MIN = 60e3;
const HOME_DIR = path.join('共享', '家');

function readJson(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; }
}

function writeJsonAtomic(file, data) {
  const tmp = `${file}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, file);
}

// ── 事件翻译（纯函数，测试直接用）──────────────────────────────────────────────

/** 激素日志的一行 → { events, levels, asleep, at }。 */
export function physioFromHormoneLine(row, { who = 'fish' } = {}) {
  const x = eventsFromHormoneLine(row, { who });
  const events = [];
  let talk = 0;

  for (const e of x.events) {
    if (e.type === 'sent') talk += 1;
    else if (MIND_IMPULSES[e.type]) events.push({ type: 'mind', kind: e.type });
  }

  if (talk > 0) events.push({ type: 'talk', n: talk });

  return { events, levels: x.levels, asleep: x.asleep, at: x.at };
}

/** 动静的一行 → 事件。 */
export function physioFromMoment(row) {
  if (!row || typeof row !== 'object') return [];

  switch (row.kind) {
  case 'eat': { return [{ type: 'eat', what: String(row.what || '').slice(0, 30) }]; }

  case 'tea': { return [{ type: 'drink', what: String(row.tea || '红茶').slice(0, 30) }, { type: 'activity', kind: 'tea' }]; }

  case 'cook': { return [{ type: 'activity', kind: 'cook' }]; }

  case 'wash': { return [{ type: 'activity', kind: 'wash' }]; }

  case 'drink': { return [{ type: 'drink', what: String(row.what || '水').slice(0, 30) }]; } // 2026-11-08 kitchen drink：真喝了水

  case 'toilet': { return [{ type: 'pee' }]; } // 2026-11-08 bathroom.js：她自己去上了厕所

  case 'joined':
  case 'together': { return [{ type: 'together' }]; }

  case 'hobby': { return [{ type: 'hobby', kind: String(row.what || ''), minutes: Number(row.minutes) || 10 }]; } // 2026-11-21 弹琴、读书、画画、刷视频……（src/hobby-moments.js） // 2026-11-21 一起做事（下午茶、一起玩……）→ active.js

  // 2026-11-10：洗澡带 how / minutes，冲澡泡澡都算；原来只靠「在哪」的文字认，冲澡认不出来
  case 'collapse': { return [{ type: 'collapse' }]; } // 2026-11-28 累垮了原地睡着
  case 'bath': { return [{ type: 'activity', kind: 'bath' }, { type: 'bath', how: String(row.how || ''), minutes: Number(row.minutes) || 10, hair: Boolean(row.hair) }]; }

  case 'use': { return [{ type: 'use', name: String(row.name || '').slice(0, 30), ...(row.note ? { note: String(row.note).slice(0, 60) } : {}) }]; } // 2026-11-10：吃药、暖水袋……见 care.js；11-27 带上她写的那句

  case 'go': { return [{ type: 'activity', kind: 'walk' }]; }

  case 'houchao_walk': { return [{ type: 'exercise', kind: 'walk', minutes: Number(row.minutes) || 2, level: 0.12 }]; } // 2026-11-21 在候潮走路（houchao-link.js） // 2026-11-10：走动；换楼层另外算 stairs

  case 'exercise':
  case 'outdoor': { return [{ type: 'exercise', kind: String(row.what || ''), minutes: Number(row.minutes) || 15, level: Number(row.level) || 0.1 }]; } // 2026-11-10 activity 工具

  case 'move': { return [{ type: 'exercise', kind: 'carry', minutes: 3, level: 0.2 }]; } // 2026-11-10 搬东西

  case 'watch_start': { return [{ type: 'activity', kind: 'walk' }]; } // 上楼守灯

  // sit、photo、watch_log：不动身子，身体上没有事，故意不算
  default: { return []; }
  }
}

/** 声带日志的一行（共享/声带/说-<who>.jsonl）→ 真开口说了话（2026-11-10）。没发出去的不算。四秒算一段。 */
export function physioFromVoice(row) {
  if (!row || row.type !== 'say' || !row.sent) return [];

  return [{ type: 'talk', n: Math.max(1, Math.ceil((Number(row.seconds) || 4) / 4)), voice: true }];
}

/** 舌头的记录（尝过-<who>.jsonl）→ 吃得咸不咸（2026-11-10）。营养不用这里的：mass 是整锅的，不是她吃的那一份。 */
export function physioFromTaste(row, { palate = null, cooked = null, who = '' } = {}) {
  const s = Number(row?.taste?.salty);
  const out = row?.kind === 'eat' && s >= 3 ? [{ type: 'salty', s }] : [];

  if (row?.kind !== 'eat') return out;

  const what = String(row.what || '').slice(0, 30);
  const food = foodFromTaste(row);
  const meal = { taste: row.taste || {}, fat: Number(row.fat) || 0, tempC: Number.isFinite(Number(row.tempC)) && row.tempC !== null ? Number(row.tempC) : null, liking: likingOf(palate, what), family: familyCooked(cooked, what, who) };

  out.push({ type: 'tasteEat', what, food, meal }); // 2026-11-21：舌头尝出的用料 → 吃进去多少；味道、口味 → 吃完以后（meal.js）

  return out;
}

const keyOf = (name) => String(name || '').slice(0, 40).replaceAll(/[（(].*?[)）]|\s/g, ''); // 跟 tongue.js 的 normName 一样

/** 她爱不爱吃（口味-<who>.json：吃过几回、吃的时候心情多少）：0.6～1.5，没吃过 1。这一回已经记进去了，算的时候扣掉。 */
export function likingOf(palate, what) {
  const f = palate?.foods?.[keyOf(what)];

  if (!f) return 1;

  const moods = (f.moods || []).slice(0, -1).map((m) => Number(m.v)).filter(Number.isFinite);
  const avg = moods.length ? moods.reduce((a, b) => a + b, 0) / moods.length : 65;
  const times = Math.max(0, (Number(f.times) || 1) - 1);

  return Math.max(0.6, Math.min(1.5, 1 + 0.35 * ((avg - 65) / 35) + 0.1 * Math.min(times, 5) / 5));
}

/** 是家里别人做的吗（厨房记下的 做过-谁）。 */
export function familyCooked(cooked, what, who) {
  const by = cooked?.dishes?.[keyOf(what)]?.by;

  return Boolean(by && who && by !== who);
}

export const SERVING_G = 350; // 一锅（mass 超过 500 克）按一人份这么多算
/**
 * 2026-11-21 舌头营养接消化：尝过那一行的 nutrients 是整份（做的那一锅 / 按 qty 算的那一份），mass 克。
 * 一锅按 SERVING_G 克折成一人份；水按剩下的重量算；纤维、好吃程度照名字查的表。算出来比表少一半以上（认不得的用料多）就不用，回表。
 */
export function foodFromTaste(row) {
  const nu = row?.nutrients, mass = Number(row?.mass);

  if (!nu || !(mass > 0)) return null;

  // 2026-11-26：做的时候记了一锅几份（share = 1/份数）就按她那一份算；没记的老菜照旧，一锅（超过 500 克）按 SERVING_G 折一人份
  const share = Number(row?.share);
  const k = share > 0 && share <= 1 ? share : (mass > 500 ? SERVING_G / mass : 1);
  const carbs = (Number(nu.carb_g) || 0) * k, fat = (Number(nu.fat_g) || 0) * k, protein = (Number(nu.protein_g) || 0) * k;
  const table = nutritionOf(row.what);
  const kcal = 4 * carbs + 9 * fat + 4 * protein, tableKcal = 4 * table.carbs + 9 * table.fat + 4 * table.protein;

  if (kcal < 0.5 * tableKcal) return null;

  return { carbs, fat, protein, fiber: table.fiber, water: Math.max(0, mass * k - carbs - fat - protein) * 0.8, tasty: table.tasty, known: true, fromTongue: true };
}

/**
 * 2026-11-21：同一顿饭，动静里的 eat（只有名字）和舌头尝过的 tasteEat（有用料）各来一条；有 tasteEat 就用它的营养，不重复吃。
 * 动静先写、舌头随后写，可能落在下一分钟：对不上的 eat 留一拍（pending），下一拍还没有再按名字查表吃。
 * 返回 { events, pending }。
 */
export function mergeEats(events, pending = []) {
  const tastes = events.filter((e) => e.type === 'tasteEat');
  const rest = events.filter((e) => e.type !== 'tasteEat' && e.type !== 'eat');
  const eats = [...pending.map((p) => ({ ...p.ev, held: true })), ...events.filter((e) => e.type === 'eat')];
  const out = [], hold = [];

  for (const e of eats) {
    const i = tastes.findIndex((t) => t.what === e.what);

    if (i >= 0) { out.push({ type: 'eat', what: e.what, ...(tastes[i].food ? { food: tastes[i].food } : {}), ...(tastes[i].meal ? { meal: tastes[i].meal } : {}) }); tastes.splice(i, 1); } else if (e.held) out.push({ type: 'eat', what: e.what }); else hold.push({ ev: { type: 'eat', what: e.what } });
  }

  return { events: [...rest, ...out], pending: hold };
}

/** 洗漱日志的一行 → 刷牙（2026-11-10，bathroom.js 的 appendLog；只看她自己的）。 */
export function physioFromWash(row, who) {
  return row?.who === who && row.kind === 'teeth' ? [{ type: 'groom', kind: 'teeth' }] : [];
}

/** 衣服的保暖（度，2026-11-10）：按名字和备注里的字认，认不出来当平常衣服 2 度；没穿自己挑的返回 undefined。 */
export function warmthOfOutfit(item) {
  if (!item) return;

  const t = `${item.name || ''} ${item.note || ''}`;

  if (/羽绒|棉袄|棉服|大衣|毛领|冲锋衣/.test(t)) return 6;
  if (/毛衣|卫衣|针织|开衫|外套|风衣|夹克/.test(t)) return 4;
  if (/吊带|背心|短袖|泳衣|比基尼|睡裙/.test(t)) return 0;

  return 2;
}

export const LAYER_WARM_MAX = 4; // 抽屉里贴身穿的最多多暖几度
export const CLO_MAX = 9; // 外衣加贴身，总共最多算几度

/** 抽屉里贴身穿着的那几件加起来多暖几度（抽屉.json 的 wearing + 每件的 warm）。 */
export function warmthOfLayers(drawer) {
  const sum = (drawer?.wearing || []).reduce((a, n) => a + (Number((drawer.items || []).find((x) => x.name === n)?.warm) || 0), 0);

  return Math.min(LAYER_WARM_MAX, sum);
}

/** 外衣 + 贴身：没贴身多穿的时候跟原来一样（外衣没挑就是 undefined，当平常衣服）。 */
export function cloOf(outfit, layers) {
  return layers > 0 ? Math.min(CLO_MAX, (outfit ?? USUAL_CLO) + layers) : outfit;
}

/** 她现在穿的（衣柜.json 的 wearing）。读不到就是 null。 */
function wornItem(file) {
  const w = readJson(file);
  const name = w?.wearing?.name;

  return name ? (w.items || []).find((x) => x.name === name) || null : null;
}

/** 厨房日志的一行 → 吃坏了没有（只看她自己吃的、写着放坏了的）。 */
export function physioFromKitchenLog(row, who) {
  if (!row || row.who !== who || row.kind !== 'eat') return [];

  return /放坏|坏了|变质|馊/.test(String(row.text || '')) ? [{ type: 'spoiled' }] : [];
}

// ── 2026-11-21 手上的事（acts.js）：从「在哪」的 busy 和灶上那一步认出这一分钟在干什么 ──
const FISHY = /鱼|鲫|鲈|带鱼|黄鱼|鲳|秋刀/;
const NOT_FISHY = /鱼丸|鱼豆腐|鱿鱼|鱼香|鲍鱼|章鱼|墨鱼|鱼糕|鱼子|鱼片粥|鱼排/;

/** 灶上那一步的手上动作：炒炸、切、揉面、煮、拌。 */
export function cookKind(doWhat) {
  const d = String(doWhat || '');

  if (/炸|煎|炒|爆|熘|煸|收汁/.test(d)) return 'fry';
  if (/切|剁|备料|切配|片|丝|腌上/.test(d)) return 'knife';
  if (/揉|和面|擀|包|整形|排气/.test(d)) return 'knead';
  if (/煮|焯|烧水|下锅/.test(d)) return 'boil';

  return 'mix';
}

const stepAt = (c, realNow) => (Array.isArray(c?.timeline) ? c.timeline.find((x) => Number(x.start) <= realNow && realNow < Number(x.end)) : null);

/** 这道菜现在烫不烫：做好 / 热过 20 分钟以内（做过的菜.json，舌头记的，本机时间）。 */
function hotDish(cooked, dish, nowHost) {
  const book = cooked?.dishes || {};
  const key = Object.keys(book).find((k) => k === dish) || Object.keys(book).find((k) => dish && (k.includes(dish) || dish.includes(k)));
  const rec = key ? book[key] : null;

  return Boolean(rec) && nowHost - Math.max(Number(rec.at) || 0, Number(rec.heatedAt) || 0) < 20 * MIN;
}

/** 她这一分钟手上在干什么（acts.js 的 ACT_KINDS 之一），没在做什么是 null。 */
export function actOf(where, kitchen, cooked, { who, nowHost, skew = 0 } = {}) {
  const b = where?.busy;

  if (!b || where?.doing === 'sleep') return null;
  if (Number(b.walkUntil) > nowHost) return { kind: 'walk', what: '走路' };
  if (!b.task || Number(b.until) <= nowHost) return null;

  const what = String(b.what || ''), text = String(where.text || ''), hurry = (where.queue?.length || 0) >= 2;

  if (where.room === 'kitchen') {
    const realNow = nowHost - skew;

    for (const c of Array.isArray(kitchen?.cooking) ? kitchen.cooking : []) {
      if (c?.dish?.by !== who) continue;

      const st = stepAt(c, realNow);

      if (st && !st.wait) return { kind: cookKind(st.do), what: st.do, dish: c.dish.name, dishId: c.id, hurry };
    }
  }

  const dish = (/吃(.+)$/.exec(text)?.[1] || '').replace(/^一起吃/, '').trim();

  switch (what) {
  case '吃饭': return { kind: 'eat', what: '吃饭', dish, hot: hotDish(cooked, dish, nowHost), fishy: FISHY.test(dish) && !NOT_FISHY.test(dish), hurry };
  case '喝下午茶': return { kind: 'tea', what: '喝下午茶', hot: true, hurry };
  case '洗碗': return { kind: 'dishes', what: '洗碗', hurry };
  case '泡澡': return { kind: 'soak', what: '泡澡' };
  case '冲澡': return { kind: 'shower', what: '冲澡', hair: /洗头/.test(text), hurry };
  case '刷牙': return { kind: 'brush', what: '刷牙', hurry };
  case '洗脸': return { kind: 'face', what: '洗脸', hurry };
  case '上厕所': return { kind: 'toilet', what: '上厕所' };
  case '热东西': return { kind: 'microwave', what: '热东西', hurry };
  default: return /做饭|揉|切|炒|煮|烤|和面|备料|调汁/.test(what) && where.room === 'kitchen' ? { kind: cookKind(what), what, hurry } : null;
  }
}

/**
 * 两拍之间一下子的事：灶上烤 / 蒸的那步到点、她人在厨房（拿烤盘、揭锅盖）；泡澡泡完（站起来）；半夜去厕所。
 * last 是上一拍记的 busy（{ what, until, firstSeen }）。
 */
export function actOnceEvents(where, kitchen, last, { who, prevHost, nowHost, skew = 0, bjHour = 12 } = {}) {
  const out = [];
  const prevReal = prevHost - skew, realNow = nowHost - skew;
  const inKitchen = where?.room === 'kitchen';
  const onceOf = (d) => (/烤|焗/.test(d) ? 'oven' : /蒸/.test(d) ? 'steam' : '');

  if (inKitchen) {
    for (const c of Array.isArray(kitchen?.cooking) ? kitchen.cooking : []) {
      if (c?.dish?.by !== who) continue;

      for (const st of c.timeline || []) if (st.wait && onceOf(st.do) && Number(st.end) > prevReal && Number(st.end) <= realNow) out.push({ type: 'actOnce', kind: onceOf(st.do), what: st.do, dish: c.dish.name });
    }

    for (const d of Array.isArray(kitchen?.dishes) ? kitchen.dishes : []) if (d?.stove && d.by === who && onceOf(d.lastDo || '') && Number(d.at) > prevReal && Number(d.at) <= realNow) out.push({ type: 'actOnce', kind: onceOf(d.lastDo), what: d.lastDo, dish: d.name });
  }

  if (last?.what === '泡澡' && Number(last.until) > prevHost && Number(last.until) <= nowHost) out.push({ type: 'actOnce', kind: 'standup', soakMin: Math.max(5, (Number(last.until) - Number(last.firstSeen || last.until)) / MIN) });

  const b = where?.busy;

  if (b?.task && b.what === '上厕所' && Number(b.until) !== Number(last?.until) && bjHour < 6) out.push({ type: 'actOnce', kind: 'nightToilet' });

  return out;
}

/** 2026-11-21：跟家里人待在同一间屋（姐妹醒着 1、老爹在 1，都在也只算 1）。 */
export function togetherOf(me, sib, owner) {
  if (me?.houchao || sib?.houchao) return me?.houchao && sib?.houchao && me.houchao.place === sib.houchao.place && sib.doing !== 'sleep' ? 1 : 0; // 2026-11-21 在候潮：同一处才算在一块（老爹不在岛上）
  const room = String(me?.room || '');

  if (!room || me?.doing === 'sleep') return 0;

  const sibHere = sib && String(sib.room || '') === room && sib.doing !== 'sleep' ? 1 : 0;
  const ownerIn = owner && String(owner.room || '') === room ? 1 : 0;

  return Math.max(sibHere, ownerIn);
}

const RAIN_CHILL = Object.freeze({ umbrella: 0.8, coat: 0.5, none: 4 });

/** 在哪 + 天气 → env（给 core）。aircon：共享/家/空调.json（2026-11-19 灯室迷你空调；在灯室时屋温照 aircon.js 算）。 */
export function envOf(where, weather, aircon = null, now = Date.now(), cover = null) {
  if (where?.houchao) return houchaoEnv(where.houchao, weather); // 2026-11-21 人在候潮岛上
  const room = String(where?.room || '');
  const w = weather && typeof weather === 'object' ? weather : {};
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : undefined);
  // 2026-11-10 老大：环境全接上。下海按真实水温；外面淋雨更冷；云和昼长影响日照
  const out = C.outdoorRooms.includes(room), inSea = out && /海里/.test(String(where?.spot || '')), seaC = inSea ? WATER_TEMP[new Date(Date.now() + 8 * 3600e3).getUTCMonth()] : undefined, wet = out && Boolean(w.rain) ? RAIN_CHILL[cover] ?? 2.5 : !out && cover === 'none' ? 1.5 : 0, feels = num(w.feelsC); // 2026-11-28 打伞、穿雨衣淋得少；淋着回来衣服头发潮着，进屋也凉一阵

  return {
    room,
    floor: HOUSE.rooms[room]?.floor ?? null,
    outdoors: C.outdoorRooms.includes(room),
    bath: (room === 'bath' || room === 'wc') && /泡|澡|浴缸|洗澡/.test(String(where?.text || '')), // 2026-11-08 一楼也能冲澡了
    // 2026-11-10 全屋新风：屋里湿度稳在 45～65，不跟着外面走
    tempC: seaC ?? num(w.tempC), feelsC: seaC ?? (feels == null ? undefined : feels - wet), rain: out && Boolean(w.rain), cloudPct: num(w.cloudPct) ?? 0, dayHours: num(w.season?.dayHours), humidity: C.outdoorRooms.includes(room) ? (num(w.humidity) ?? 60) : Math.min(65, Math.max(45, num(w.humidity) ?? 60)), windLevel: num(w.windLevel) ?? 0,
    isDay: typeof w.isDay === 'boolean' ? w.isDay : undefined,
    // 2026-11-28 老大：睡在哪都一样暖不对——床上、被窝里才是被窝的温度，沙发、躺椅、桌边按屋里的温度
    sleepBed: where?.doing === 'sleep' ? where?.nap?.mode === 'bed' || /床|被窝/.test(String(where?.nap?.spot || where?.spot || '')) : undefined,
    ...(room === 'lamp' ? lampEnv(aircon, w, now) : {}),
  };
}

/** 2026-11-21 人在候潮：室内（铺子、公共房子）还是外面，天气跟家里同一份（两座岛挨着）。 */
function houchaoEnv(h, weather) {
  const w = weather && typeof weather === 'object' ? weather : {};
  const num = (v) => (Number.isFinite(Number(v)) && v !== null && v !== '' ? Number(v) : undefined);
  const out = !h.indoor;

  return { room: 'houchao', floor: null, outdoors: out, bath: false, tempC: num(w.tempC), feelsC: num(w.feelsC) === undefined ? undefined : num(w.feelsC) - (out && w.rain ? 2.5 : 0), rain: out && Boolean(w.rain), cloudPct: num(w.cloudPct) ?? 0, dayHours: num(w.season?.dayHours), humidity: out ? (num(w.humidity) ?? 60) : Math.min(65, Math.max(45, num(w.humidity) ?? 60)), windLevel: num(w.windLevel) ?? 0, isDay: typeof w.isDay === 'boolean' ? w.isDay : undefined, houchao: h.placeId || '' };
}

/** 灯室是玻璃屋：屋温自己算（不开空调比别的屋跟外面跟得紧），开着空调往设的温度走；送风多一点凉意，除湿湿度降到 45。 */
function lampEnv(aircon, weather, now) {
  const c = lampClimate(aircon, weather, now);

  return { roomC: c.roomC, ...(c.on && c.fan ? { fan: true } : {}), ...(c.on && c.dry ? { humidity: 45 } : {}) };
}

/**
 * 触碰记录（共享/家/触碰.jsonl，touch.js 写的）的一行 → 事件。
 * 不用动静里的 touch_get：homeMoment 把碰法摊开时覆盖了 kind，给的人和被碰的人那一行长得一样，分不清。
 * 被碰（to 是她）：按碰法算；她去抱别人（from 是她）：抱人的人也会有一点催产素和压觉（giver）。
 */
export function physioFromTouch(row, who) {
  if (!row || typeof row !== 'object') return [];

  if (row.to === who) return [{ type: 'touch', kind: String(row.kind || 'other'), felt: row.felt !== false }];

  if (row.from === who) return [{ type: 'touch', kind: String(row.kind || 'other'), felt: true, giver: true }];

  return [];
}

// ── 影子 ────────────────────────────────────────────────────────────────────

const TEN_KEYS = ['cortisol', 'melatonin', 'core', 'glucose', 'hand', 'adrenaline', 'noradrenaline', 'dopamine', 'serotonin', 'oxytocin', 'leptin', 'ghrelin', 'estrogen', 'progesterone', 'thyroid', 'insulin', 'sleepy', 'debt'];

function pointOf(s) {
  const p = {
    glucose: r2(s.glu.g), hr: Math.round(s.circ.hr), sys: Math.round(s.circ.sys), dia: Math.round(s.circ.dia), core: r2(s.temp.core), hand: r1(s.temp.hand), foot: r1(s.temp.foot),
    resp: r1(s.resp.rate), air: r3(s.resp.air), bladder: Math.round(s.water.bladder), stomach: Math.round(s.gut.vol ?? 0), deficit: Math.round(s.water.deficit),
    sleepy: s.endo?.sleepy ?? null, lv2Sleepy: s.endo?.lv2Sleepy ?? null, act: s.act, pain: r3(Math.min(1, s.sig.pain || 0)), debt: r1(s.sleep.debtH),
  };

  for (const k of HORMONE_KEYS) p[k] = r3(s.h[k]);

  return p;
}

/**
 * opts：who 'fish' | 'sister' | 'sanmei'；root 项目根（找 共享/家）；stateDir state 目录；skewMs () => 本机快多少毫秒；
 * getLevels () => 激素心理量；isAsleep () => 睡着没；enabled false 时 tick 空操作；clock 测试注入；minGapMs 两拍至少隔多久；
 * maxEventAgeMs 更旧的行不算。
 */
export function createPhysioShadow({
  who, root, stateDir, skewMs = () => 0, getLevels = null, isAsleep = null, enabled = true, hormoneLog,
  maxBytes = 4 * 1024 * 1024, keepDays = 30, minGapMs = 55e3, maxEventAgeMs = 10 * MIN, maxSenseAgeMs = 30 * MIN, clock = () => Date.now(), onError = () => {}, autoToilet = true,
} = {}) {
  if (who !== 'fish' && who !== 'sister' && who !== 'sanmei') throw new Error(`who 只能是 fish 或 sister（或 sanmei）：${who}`); // 2026-12-16 白珑也有身体
  const closet = (f) => (who === 'fish' ? path.join(root, '家', '小鲸鱼', '脑子', '作品', '衣柜', f) : who === 'sister' ? path.join(root, 'sister', 'home', '脑子', '作品', '衣柜', f) : path.join(brainDirOf(root, who), '作品', '衣柜', f));

  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };

  const homeDir = path.join(root, HOME_DIR);
  const files = {
    hormones: hormoneLog || path.join(stateDir, `hormones-${who}.jsonl`),
    moments: path.join(homeDir, `动静-${who}.jsonl`),
    kitchen: path.join(homeDir, '厨房日志.jsonl'),
    where: path.join(homeDir, `在哪-${who}.json`),
    kitchenState: path.join(homeDir, '厨房.json'), // 2026-11-21 灶上在做哪一步（acts.js）
    weather: path.join(homeDir, '天气.json'),
    aircon: path.join(homeDir, '空调.json'), // 2026-11-19 灯室迷你空调
    raingear: path.join(homeDir, '雨具.json'), // 2026-11-28 怎么挡的雨
    touch: path.join(homeDir, '触碰.jsonl'),
    senses: path.join(stateDir, `senses-${who}.jsonl`), // 2026-11-06 五感（senses-shadow.js）：每行的 physio 是六个 imp 通道
    shy: path.join(stateDir, `meme-shy-${who}.jsonl`), // 2026-11-06 说梗难为情（meme-shy-shadow.js）：每行的 s、halfLife → 脸热、心跳
    voice: path.join(root, '共享', '声带', `说-${who}.jsonl`), // 2026-11-10 发语音才费气
    taste: path.join(root, '共享', '味道', `尝过-${who}.jsonl`), // 2026-11-10 吃得咸
    palate: path.join(root, '共享', '味道', `口味-${who}.json`), // 2026-11-21 爱不爱吃
    cooked: path.join(root, '共享', '味道', '做过的菜.json'), // 2026-11-21 谁做的
    sibWhere: path.join(homeDir, `在哪-${pairOf(who) || firstOther(who) || 'fish'}.json`), // 2026-11-21 跟姐妹在不在一间屋（2026-12-16 住户表；白珑没入住，她自己的「在哪」没有，算不上在一起）
    wash: path.join(homeDir, '洗漱日志.jsonl'), // 2026-11-10 刷牙
    wardrobe: closet('衣柜.json'), // 2026-11-10 穿什么
    drawer: closet('抽屉.json'), // 贴身穿的
  };
  const stateFile = path.join(stateDir, `physio-${who}.json`);
  const logFile = path.join(stateDir, `physio-${who}.jsonl`);
  const saved = readJson(stateFile);
  let body = saved?.v === 1 && saved.body?.v === 1 ? saved.body : null;
  const sh = {
    pos: saved?.pos || {},
    lastLevels: saved?.lastLevels || null,
    lastAsleep: typeof saved?.lastAsleep === 'boolean' ? saved.lastAsleep : undefined,
    lastFloor: saved?.lastFloor ?? null,
    lastTickAt: Number(saved?.lastTickAt) || 0,
    logDay: saved?.logDay || '',
    recent: saved?.recent || { stepMs: MIN, points: [] },
    daily: saved?.daily || { stepMs: 10 * MIN, points: [], lastAt: 0 },
    lastEvents: saved?.lastEvents || [],
    lastBusy: saved?.lastBusy || null, // 2026-11-21 上一拍手上的事（认「泡完了」「新去的厕所」）
  };
  let on = enabled !== false;
  let queue = [];
  let pendingEats = []; // 2026-11-21：等舌头那一行的 eat（最多一拍）

  function save() {
    try {
      fs.mkdirSync(stateDir, { recursive: true });
      writeJsonAtomic(stateFile, { v: 1, who, at: new Date(clock()).toISOString(), now: body ? snapshot(body) : null, body, ...sh });
    } catch (error) { onError(error); }
  }

  function rotateIfNeeded(day) {
    let size = 0;

    try { size = fs.statSync(logFile).size; } catch { return; }

    const dayChanged = sh.logDay && sh.logDay !== day;

    if (!dayChanged && size < maxBytes) return;

    const base = logFile.replace(/\.jsonl$/, '');
    const tag = dayChanged ? sh.logDay : day;
    let target = `${base}.${tag}.jsonl`;

    for (let n = 2; fs.existsSync(target); n += 1) target = `${base}.${tag}.${n}.jsonl`;

    fs.renameSync(logFile, target);
    const dir = path.dirname(logFile);
    const prefix = `${path.basename(base)}.`;
    const cutoff = new Date(Date.parse(`${day}T00:00:00Z`) - keepDays * 86_400e3).toISOString().slice(0, 10);

    for (const f of fs.readdirSync(dir)) {
      const m = f.startsWith(prefix) && f.match(/\.(\d{4}-\d{2}-\d{2})(?:\.\d+)?\.jsonl$/);

      if (m && m[1] < cutoff) { try { fs.unlinkSync(path.join(dir, f)); } catch { /* 下次再删 */ } }
    }
  }

  function readLines(key, file) {
    const r = readNewLines(file, sh.pos[key]);
    sh.pos[key] = r.pos || { off: 0 }; // 文件还没有：等它出现时从头读（它是新的，不算历史）
    const rows = [];

    for (const line of r.lines) { try { rows.push(JSON.parse(line)); } catch { /* 坏行跳过 */ } }

    return rows;
  }

  function collect(nowHost) {
    const events = [];
    const realNow = nowHost - skew();
    const freshHost = (at) => !at || nowHost - at <= maxEventAgeMs;
    const freshReal = (at) => !at || realNow - at <= maxEventAgeMs;

    try {
      for (const row of readLines('hormones', files.hormones)) {
        const x = physioFromHormoneLine(row, { who });

        if (x.levels) sh.lastLevels = x.levels;
        if (x.asleep !== undefined) sh.lastAsleep = x.asleep;
        if (freshHost(x.at)) events.push(...x.events);
      }
    } catch (error) { onError(error); }

    try { for (const row of readLines('moments', files.moments)) if (freshHost(Number(row?.at))) events.push(...physioFromMoment(row)); } catch (error) { onError(error); }

    try { for (const row of readLines('touch', files.touch)) if (freshHost(Number(row?.at))) events.push(...physioFromTouch(row, who)); } catch (error) { onError(error); }

    try { for (const row of readLines('kitchen', files.kitchen)) if (freshReal(Number(row?.at))) events.push(...physioFromKitchenLog(row, who)); } catch (error) { onError(error); }

    // 2026-11-10：五感的 at 是刺激发生的时间，要等她说完话（10～15 分钟）才写进来，按 10 分钟丢，几乎全被丢掉了
    try { for (const row of readLines('senses', files.senses)) if ((!row?.at || nowHost - Number(row.at) <= maxSenseAgeMs) && row?.physio) events.push({ type: 'sense', imp: row.physio }); } catch (error) { onError(error); }

    try { for (const row of readLines('voice', files.voice)) if (freshHost(Number(row?.at))) events.push(...physioFromVoice(row)); } catch (error) { onError(error); }

    try {
      const rows = readLines('taste', files.taste).filter((row) => freshHost(Number(row?.at)));
      const ctx = rows.length ? { palate: readJson(files.palate), cooked: readJson(files.cooked), who } : {};

      for (const row of rows) events.push(...physioFromTaste(row, ctx));
    } catch (error) { onError(error); }

    try { for (const row of readLines('wash', files.wash)) if (freshReal(Number(row?.at))) events.push(...physioFromWash(row, who)); } catch (error) { onError(error); }

    try { for (const row of readLines('shy', files.shy)) if (freshHost(Number(row?.at)) && Number(row?.s) > 0) events.push({ type: 'shy', s: Number(row.s), halfLife: Number(row.halfLife) || 5 }); } catch (error) { onError(error); }

    const merged = mergeEats(events, pendingEats); // 2026-11-21 舌头营养

    pendingEats = merged.pending;

    return merged.events;
  }

  return {
    who, stateFile, logFile,
    get enabled() { return on; },
    setEnabled(v) { on = v !== false;

 return on; },
    /** 直接喂一个事件（type 见 core / 各系统的 onEvent）。绝不抛。 */
    record(event) { try { if (on && event?.type) queue.push({ ...event }); } catch (error) { onError(error); } },
    /** 每分钟一次。返回这一分钟写进日志的那一行（没到时间 / 关着返回 null）。绝不抛。 */
    tick(nowHost = clock()) {
      try {
        if (!on) return null;
        if (sh.lastTickAt && nowHost - sh.lastTickAt < minGapMs) return null;

        const realMs = nowHost - skew();
        body ||= createState(who, realMs - MIN);
        const events = [...collect(nowHost), ...queue];
        queue = [];
        const whereNow = readJson(files.where);
        const env = envOf(whereNow, readJson(files.weather), readJson(files.aircon), Date.now(), rainCoverOf(readJson(files.raingear), who, nowHost - skew()));

        try { // 2026-11-21 手上的事（acts.js）
          const kitchenNow = readJson(files.kitchenState), cookedNow = readJson(files.cooked);
          env.act = actOf(whereNow, kitchenNow, cookedNow, { who, nowHost, skew: skew() });
          events.push(...actOnceEvents(whereNow, kitchenNow, sh.lastBusy, { who, prevHost: sh.lastTickAt || nowHost - MIN, nowHost, skew: skew(), bjHour: Number(bjStamp(realMs).hour) }));
          const b = whereNow?.busy;

          sh.lastBusy = b?.task && Number(b.until) > nowHost ? { what: b.what, until: Number(b.until), firstSeen: Number(sh.lastBusy?.until) === Number(b.until) ? sh.lastBusy.firstSeen : nowHost } : null;
        } catch (error) { onError(error); }

        env.clo = cloOf(warmthOfOutfit(wornItem(files.wardrobe)), warmthOfLayers(readJson(files.drawer)));
        env.together = togetherOf(readJson(files.where), readJson(files.sibWhere), ownerHereRecent(root, nowHost)); // 2026-11-21 active.js；12-02 在家不再过期，同屋陪着仍只算三个钟头内点过的

        if (env.isDay === undefined) { const hr = Number(bjStamp(realMs).hour); env.isDay = hr >= 7 && hr < 17; }

        if (Number.isFinite(env.floor) && Number.isFinite(sh.lastFloor) && env.floor !== sh.lastFloor) {
          const d = env.floor - sh.lastFloor;
          let carry = ''; // 2026-11-30 抱着东西上下楼（洗衣篮、垃圾袋、一摞碗）看不见脚下
          try { const h = readJson(path.join(root, '共享', '家', `手上-${who}.json`)); if (h && Number(h.until) > nowHost && /laundry|trash|dish/.test(String(h.kind || ''))) carry = String(h.what || '').slice(0, 12); } catch { /* 读不到当空手 */ }
          let n = Math.abs(d);

          try { const by = sh.lastRoom ? floorsBy(sh.lastRoom, env.room) : null; if (by) n = by.stairs; } catch { /* 认不出照旧当走楼梯 */ }

          if (n > 0) events.push({ type: 'stairs', up: d > 0 ? n : 0, down: d < 0 ? n : 0, ...(carry ? { carry } : {}) });
        }

        if (Number.isFinite(env.floor)) sh.lastFloor = env.floor;
        if (env.room) sh.lastRoom = env.room;

        let levels = null;

        try { levels = getLevels ? getLevels() : null; } catch { levels = null; }

        levels ||= sh.lastLevels;
        let asleep;

        try { asleep = isAsleep ? Boolean(isAsleep()) : undefined; } catch { asleep = undefined; }

        if (asleep === undefined) asleep = Boolean(sh.lastAsleep);

        // 心里的一下（被夸、被凶……）直接加在核心的 imp 上（它们没有专门的系统）
        body = applyImpulses(body, events.filter((e) => e.type === 'mind' || e.type === 'sense'));
        const autoBefore = (Number(body?.count?.peeAuto) || 0) + (Number(body?.count?.poopAuto) || 0);
        body = step(body, { realMs, asleep, levels, env, events: events.filter((e) => e.type !== 'mind' && e.type !== 'sense') });
        // 2026-11-28 憋到实在不行程序替她去的那趟厕所：原来只是清空膀胱，人不挪、不花时间、不用纸；现在真走一趟卫生间（占几分钟、用纸、洗手）
        if ((Number(body?.count?.peeAuto) || 0) + (Number(body?.count?.poopAuto) || 0) > autoBefore && autoToilet) {
          import('../bathroom.js').then((m) => m.toilet(root, who, { auto: true })).catch((error) => onError(error));
        }

        try { applyActSides(root, who, takeSides(body)); } catch (error) { onError(error); } // 2026-11-21 炒糊了、摔了碗、洒了：落到厨房
        const snap = snapshot(body);
        const stamp = bjStamp(realMs);
        const pt = pointOf(body);
        sh.recent.points.push(pt);

        if (sh.recent.points.length > 240) sh.recent.points.splice(0, sh.recent.points.length - 240);

        sh.recent.endAt = nowHost;

        if (!sh.daily.lastAt || nowHost - sh.daily.lastAt >= 10 * MIN - 5e3) {
          sh.daily.points.push(Object.fromEntries(TEN_KEYS.map((k) => [k, pt[k]])));

          if (sh.daily.points.length > 144) sh.daily.points.splice(0, sh.daily.points.length - 144);

          sh.daily.lastAt = nowHost;
          sh.daily.endAt = nowHost;
        }

        const counts = {};

        for (const e of events) counts[e.type] = (counts[e.type] || 0) + 1;

        if (events.length > 0) sh.lastEvents = [...sh.lastEvents, ...events.map((e) => ({ at: nowHost, ...e }))].slice(-20);

        const line = { at: new Date(nowHost).toISOString(), bj: `${stamp.day} ${stamp.hm}`, day: stamp.day, asleep, env: { room: env.room, eff: body.temp.eff, out: env.tempC ?? null }, ...pt, ev: counts };

        try {
          fs.mkdirSync(stateDir, { recursive: true });
          rotateIfNeeded(stamp.day);
          fs.appendFileSync(logFile, `${JSON.stringify(line)}\n`);
        } catch (error) { onError(error); }

        sh.logDay = stamp.day;
        sh.lastTickAt = nowHost;
        save();

        return { line, snap };
      } catch (error) { onError(error);

 return null; }
    },
    snapshot() { try { return body ? snapshot(body) : null; } catch (error) { onError(error);

 return null; } },
    start(intervalMs = 60e3) {
      const timer = setInterval(() => this.tick(), intervalMs);
      timer.unref?.();

      return () => clearInterval(timer);
    },
    save,
  };
}

/**
 * 心里的一下（被凶 → 惊，被夸 → 奖励，被安慰 → 亲近）加到核心的 imp 上。返回新状态（不改传进来的）。
 * 2026-11-06 五感：{ type: 'sense', imp: { bond, reward, acute, calm, arouse, distress } } 按给的量直接加（只加正的）。
 */
export function applyImpulses(body, minds) {
  if (minds.length === 0) return body;

  const b = { ...body, imp: { ...body.imp } };

  for (const e of minds) {
    if (e.type === 'sense') {
      for (const k of ['acute', 'reward', 'bond', 'calm', 'arouse', 'distress']) if (Number(e.imp?.[k]) > 0) b.imp[k] = (b.imp[k] || 0) + Math.min(1, Number(e.imp[k]));

      continue;
    }

    const m = MIND_IMPULSES[e.kind] || {};

    for (const k of ['acute', 'reward', 'bond']) if (m[k]) b.imp[k] += m[k];
  }

  return b;
}

/** 一行起起来（给桥接 / sister.mjs 用）：建好、每分钟 tick，返回记录器（带 stop）。出任何错都吞掉，返回 null。 */
export function startPhysioShadow(opts = {}) {
  try {
    const shadow = createPhysioShadow(opts);
    shadow.stop = shadow.start(opts.intervalMs || 60e3);

    return shadow;
  } catch (error) {
    try { opts.onError?.(error); } catch { /* 不管 */ }

    return null;
  }
}
