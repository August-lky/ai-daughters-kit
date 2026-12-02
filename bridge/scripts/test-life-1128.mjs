// 2026-11-28 老大「全修」那批生活日常 + 「睡得不舒服更容易醒，累垮了原地倒下算身体不适」。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { cook, eat, move, discard, addItems, kitchenSnapshot, dishFreshness } from '../src/kitchen.js';
import { physioFromKitchenLog, envOf } from '../src/physio/shadow.js';
import { goTo, readWhere, stopText } from '../src/home.js';
import { effectiveTemp } from '../src/physio/circulation.js';
import { SYSTEM as SKIN } from '../src/physio/skin.js';
import { activityAction } from '../src/activity.js';
import { cleanRoom, dustOf, seedChores } from '../src/chores.js';
import { takeOutTrash, holdingOf, trashSnapshot, trashAction, rotOf, holdingFromAct, smellIn, holdingNow, setHolding } from '../src/trash.js';
import { messSnapshot } from '../src/chores.js';
import { robotsNow, robotAction, roomsOnFloor } from '../src/robots.js';
import { laundry, bath } from '../src/bathroom.js';
import { _setWorksOf } from '../src/clothes.js';
import { sleepComfortOf, physioWake } from '../src/body-felt.js';
import { sleepEndedNow } from '../sister/sister.mjs';

const H = 3600e3, DAY = 24 * H;
const T0 = Date.UTC(2026, 10, 28, 4, 0, 0); // 北京 11-28 12:00
const O = (now = T0, extra = {}) => ({ now, skewMs: 0, instant: true, ...extra });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'life-'));
let n = 0, pass = 0;
const fresh = () => { n += 1; const r = path.join(tmp, `r${n}`); fs.mkdirSync(path.join(r, '共享', '家'), { recursive: true }); fs.mkdirSync(path.join(r, 'state'), { recursive: true }); return r; };
const t = async (name, fn) => { await fn(); pass += 1; console.log('✅', name); };
const log = (root) => fs.readFileSync(path.join(root, '共享', '家', '厨房日志.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
const moments = (root, who) => { try { return fs.readFileSync(path.join(root, '共享', '家', `动静-${who}.jsonl`), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };
_setWorksOf(() => '');

await t('做好的菜会坏：长桌上放过一天算放坏了，吃了日志写「放坏了」，身体认得出吃坏了', () => {
  const root = fresh();
  cook(root, 'fish', { dish: '番茄炒蛋', portions: 2 }, O());
  const d = kitchenSnapshot(root, T0 + 30 * H, O(T0 + 30 * H)).dishes[0];
  assert.equal(d.fresh, 'bad');
  eat(root, 'fish', { name: '番茄炒蛋' }, O(T0 + 30 * H));
  const row = log(root).filter((r) => r.kind === 'eat').at(-1);
  assert.match(row.text, /放坏了/);
  assert.deepEqual(physioFromKitchenLog(row, 'fish'), [{ type: 'spoiled' }]);
});

await t('挪进冰箱坏得慢（三天），冷冻一个月；东西挪进冷冻室保质期拉长', () => {
  const root = fresh();
  cook(root, 'fish', { dish: '红烧肉', portions: 3 }, O());
  move(root, 'fish', { name: '红烧肉', room: 'kitchen', place: 'fridge' }, O(T0 + H));
  assert.equal(dishFreshness(kitchenSnapshot(root, T0 + 40 * H, O(T0 + 40 * H)).dishes[0], T0 + 40 * H).state, 'fresh');
  addItems(root, 'fish', [{ name: '猪里脊', qty: 500, unit: '克', place: 'fridge', shelfLifeDays: 2 }], O());
  move(root, 'fish', { name: '猪里脊', room: 'kitchen', place: 'freezer' }, O(T0 + H));
  const it = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '厨房.json'), 'utf8')).items.find((x) => x.name === '猪里脊');
  assert.ok(Number(it.shelfLifeDays) >= 15, `冻上以后 ${it.shelfLifeDays} 天`);
});

await t('碗就六个：水槽里堆了六副吃过的碗筷，先洗碗才有碗盛', () => {
  const root = fresh();
  cook(root, 'fish', { dish: '白粥', portions: 8 }, O());
  for (let i = 0; i < 6; i++) eat(root, 'fish', { name: '白粥' }, O(T0 + i * 60e3));
  assert.match(eat(root, 'fish', { name: '白粥' }, O(T0 + 7 * 60e3)).text, /先洗碗/);
});

await t('排在后头还没开始的事：身体那份等真开始做才写（被撂下就不写）', () => {
  const root = fresh();
  goTo(root, 'fish', 'bath', { minutes: 40, why: '泡澡', now: T0, busy: 30, busyWhat: '泡澡' });
  const before = moments(root, 'fish').filter((m) => m.kind === 'eat').length;
  goTo(root, 'fish', 'kitchen', { minutes: 30, why: '吃饭', now: T0 + 5 * 60e3, busy: 15, busyWhat: '吃饭', moment: { kind: 'eat', extra: { what: '白粥' } } });
  assert.equal(moments(root, 'fish').filter((m) => m.kind === 'eat').length, before, '还在泡澡，没开始吃');
  const w = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '在哪-fish.json'), 'utf8'));
  assert.ok(Array.isArray(w.queue) && w.queue[0]?.opts?.moment, '吃饭排在后头，动静跟着');
  readWhere(root, 'fish'); // 读「在哪」会把到点的排队做掉（这会儿早过了泡澡的点）
  assert.equal(moments(root, 'fish').filter((m) => m.kind === 'eat').length, before + 1, '轮到吃了才进身体');
  const root2 = fresh();
  goTo(root2, 'fish', 'bath', { minutes: 40, why: '泡澡', now: Date.now(), busy: 30, busyWhat: '泡澡' });
  goTo(root2, 'fish', 'kitchen', { minutes: 30, why: '吃饭', now: Date.now(), busy: 15, busyWhat: '吃饭', moment: { kind: 'eat', extra: { what: '白粥' } } });
  goTo(root2, 'fish', 'living', { why: '先不吃了，去客厅', now: Date.now() + 60e3 });
  readWhere(root2, 'fish');
  assert.equal(moments(root2, 'fish').filter((m) => m.kind === 'eat').length, 0, '撂下了就不进身体');
});

await t('雨具：打伞、穿雨衣淋得少；淋着回来进屋也凉一阵', () => {
  const w = { rain: true, feelsC: 10, tempC: 11 };
  const out = (cover) => envOf({ room: 'garden' }, w, null, Date.now(), cover).feelsC;
  assert.ok(out('umbrella') > out(null) && out(null) > out('none'));
  assert.ok(envOf({ room: 'living' }, w, null, Date.now(), 'none').feelsC < envOf({ room: 'living' }, w, null, Date.now(), null).feelsC);
});

await t('睡在哪：床上被窝 28 度，沙发上按屋温（盖毯子暖些）', () => {
  const bed = effectiveTemp({ tempC: 8 }, { asleep: true, cover: 0 });
  const sofa = effectiveTemp({ tempC: 8, sleepBed: false }, { asleep: true, cover: 0 });
  const sofaBlanket = effectiveTemp({ tempC: 8, sleepBed: false }, { asleep: true, cover: 1 });
  assert.ok(bed - sofa >= 5, `床 ${bed} 沙发 ${sofa}`);
  assert.ok(sofaBlanket > sofa + 3);
  assert.equal(envOf({ room: 'living', doing: 'sleep', nap: { mode: 'here', spot: '沙发上' } }, {}).sleepBed, false);
});

await t('湿头发：洗了头湿着，屋里一个来小时自己干；吹风机一下就干', () => {
  const s = { skin: {}, circ: { sweat: 0 }, imm: {}, care: {}, count: {}, sig: {} };
  SKIN.init(s);
  SKIN.onEvent(s, { type: 'bath', minutes: 10, hair: true }, {});
  assert.equal(s.skin.hairWet, 1);
  s.skin.bathMin = 0;
  SKIN.onEvent(s, { type: 'use', name: '吹风机' }, {});
  assert.equal(s.skin.hairWet, 0);
});

await t('菜地：干七天枯死（拔掉重种），草多长得慢', () => {
  const root = fresh();
  const act = (a, now) => activityAction(root, 'fish', a, { now, skewMs: 0, weather: { rain: false, isDay: true, tempC: 18 }, tide: { level: 0, text: '' } });
  act({ action: 'garden', do: 'sow', crop: '小青菜' }, T0);
  assert.match(act({ action: 'garden', do: 'look' }, T0 + 8 * DAY), /干死了/);
  assert.match(act({ action: 'garden', do: 'clear' }, T0 + 8 * DAY), /拔掉了/);
});

await t('屋子会落灰：常待的屋子一个礼拜落满；打扫要花时间', () => {
  const root = fresh();
  cleanRoom(root, 'fish', '厨房', { now: T0 });
  const s = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '打扫.json'), 'utf8'));
  assert.equal(dustOf(s, 'kitchen', T0), 0);
  assert.ok(dustOf(s, 'kitchen', T0 + 7 * DAY) >= 0.99);
  assert.ok(dustOf(s, 'storage', T0 + 7 * DAY) < 0.6, '不常待的落得慢');
});

await t('垃圾：扔的进垃圾桶；倒垃圾拎着袋子出门扔进院子里的粉碎机，机器转几分钟', () => {
  const root = fresh();
  addItems(root, 'fish', [{ name: '鸡蛋', qty: 30, unit: '个' }, { name: '剩菜甲', qty: 1, unit: '份' }], O());
  for (let i = 0; i < 8; i++) { addItems(root, 'fish', [{ name: `剩菜${i}`, qty: 1, unit: '份' }], O()); discard(root, 'fish', { name: `剩菜${i}` }, O()); }
  const snap = trashSnapshot(root);
  assert.ok(snap.bins.kitchen.fill > 0.5);
  assert.ok(snap.bins.kitchen.kinds.wet >= 8, '剩菜算湿垃圾');
  const r = takeOutTrash(root, 'fish', { now: Date.now() });
  assert.match(r.text, /垃圾粉碎机/);
  assert.equal(holdingOf(root, 'fish')?.kind, 'trash');
  assert.ok(trashSnapshot(root).shredder.busyUntil > Date.now() - 60e3);
  assert.equal(takeOutTrash(root, 'fish').ok, false, '倒完就空了');
});

await t('晾衣服有很多地方自己挑：天台、露台走看天气那条；挂满了说空着的', () => {
  const root = fresh();
  const W = { weather: { sunny: true, isDay: true, rain: false, humidity: 50, tempC: 18, windLevel: 2 } };
  laundry(root, 'fish', { step: 'wash', what: '床单', minutes: 30 }, O(T0, W));
  const r = laundry(root, 'fish', { step: 'hang', spot: '露台的晾衣绳' }, O(T0 + H, W));
  assert.match(r.text, /露台的晾衣绳/);
  laundry(root, 'fish', { step: 'wash', what: '毛巾', minutes: 30 }, O(T0 + H, W));
  laundry(root, 'fish', { step: 'hang', spot: 'rod2' }, O(T0 + 2 * H, W));
  laundry(root, 'fish', { step: 'wash', what: '毛巾', minutes: 30 }, O(T0 + 2 * H, W));
  assert.match(laundry(root, 'fish', { step: 'hang', spot: '晾衣区二号杆' }, O(T0 + 3 * H, W)).text, /挂满了/);
});

await t('睡得不舒服（沙发上、冷）：算不安稳，睡上一阵自己醒；累垮了原地睡算身体不适', () => {
  const root = fresh();
  const stateDir = path.join(root, 'state');
  const home = path.join(root, '共享', '家');
  const now = Date.now();
  const write = (sys, sleep = { asleep: true, debtH: 2 }) => fs.writeFileSync(path.join(stateDir, 'physio-fish.json'), JSON.stringify({ now: { t: now, sleep, systems: sys, pain: 0.1, hormones: {} } }));
  fs.writeFileSync(path.join(home, '在哪-fish.json'), JSON.stringify({ doing: 'sleep', room: 'living', nap: { mode: 'here', spot: '沙发上' } }));
  write({ skin: { cold: 0.5 }, endocrine: { pineal: { sleepy: 0.5 } } });
  const c = sleepComfortOf(stateDir, 'fish');
  assert.equal(c.inBed, false);
  assert.ok(c.discomfort >= 0.5);
  assert.equal(physioWake(stateDir, 'fish').restless, true);
  assert.equal(sleepEndedNow({ since: now - 60 * 60e3, until: now + 5 * H, natural: false }, now, null, undefined, { restless: true }), true);
  assert.equal(sleepEndedNow({ since: now - 20 * 60e3, until: now + 5 * H }, now, null, undefined, { restless: true }), false, '刚睡下不算');
  write({ skin: { cold: 0.5 }, endocrine: { pineal: { sleepy: 0.97 } } }, { asleep: true, debtH: 12 });
  const p = physioWake(stateDir, 'fish');
  assert.equal(p.restless, false, '累垮了睡得死，不会不安稳醒');
  assert.equal(p.collapsed, true);
});

await t('垃圾袋：扎好放哪儿她定（门厅也行）；湿的放久了漏液发臭，混装烂得快；攒几袋一起扔还是扔一袋她定', () => {
  const root = fresh();
  const now = Date.now();
  for (let i = 0; i < 4; i++) addItems(root, 'fish', [{ name: `剩菜${i}`, qty: 1, unit: '份' }], O());
  for (let i = 0; i < 4; i++) discard(root, 'fish', { name: `剩菜${i}` }, O());
  const r = trashAction(root, 'fish', '扎起来放到门厅的鞋柜边', { now, skewMs: 0 });
  assert.match(r.text, /门厅/);
  let snap = trashSnapshot(root, now);
  assert.equal(snap.bags.length, 1);
  assert.equal(snap.bags[0].room, 'hall');
  assert.equal(snap.bins.kitchen.fill, 0);
  snap = trashSnapshot(root, now + 40 * H);
  assert.ok(snap.bags[0].leak > 0.3 && snap.bags[0].smell > 0.5, JSON.stringify(snap.bags[0]));
  assert.ok(smellIn(root, 'hall', now + 40 * H) > 0.5);
  assert.ok(messSnapshot(root, now + 40 * H, snap).hall > 0.2, '门厅放着臭袋子，乱');
  const wet = rotOf({ wet: 4, dry: 0, recycle: 0, hazard: 0 }, 0, 20 * H), mixed = rotOf({ wet: 2, dry: 2, recycle: 0, hazard: 0 }, 0, 20 * H);
  assert.ok(mixed.mixed && !wet.mixed);
  addItems(root, 'fish', [{ name: '空酱油瓶', qty: 1, unit: '个' }], O());
  discard(root, 'fish', { name: '空酱油瓶' }, O());
  trashAction(root, 'fish', '扎起来', { now, skewMs: 0 });
  assert.equal(trashSnapshot(root, now).bags.length, 2, '攒着两袋');
  const one = trashAction(root, 'fish', '扔一袋', { now, skewMs: 0 });
  assert.match(one.text, /还剩 1 袋/);
});

await t('手上拿着的：切菜拿刀、炒菜拿锅和锅铲、扫地拿扫帚（3D 家里拿在手上）', () => {
  const busy = (what) => ({ busy: { what, until: Date.now() + 60e3 } });
  assert.deepEqual(holdingFromAct(busy('切菜'))?.items, ['knife']);
  assert.deepEqual(holdingFromAct(busy('炒青菜'))?.items, ['wok', 'spatula']);
  assert.equal(holdingFromAct(busy('打扫'))?.kind, 'broom');
  assert.equal(holdingFromAct({}, 'knife')?.kind, 'knife');
  assert.equal(holdingFromAct({}), null);
});

await t('手上不粘着上一件事的东西：睡着空手、进屋伞就放下、到点放下；下午茶拿杯子和点心', () => {
  const root = fresh();
  setHolding(root, 'fish', { what: '蓝伞', kind: 'umbrella', until: Date.now() + 60 * 60e3 });
  assert.equal(holdingNow(root, 'fish', { room: 'garden' })?.kind, 'umbrella');
  assert.equal(holdingNow(root, 'fish', { room: 'living' }), null, '进屋伞放下了');
  assert.equal(holdingNow(root, 'fish', { room: 'garden', doing: 'sleep' }), null);
  setHolding(root, 'fish', { what: '书', kind: 'book', until: Date.now() - 1 });
  assert.equal(holdingNow(root, 'fish', { room: 'reading' }), null, '读完放下了');
  assert.deepEqual(holdingNow(root, 'fish', { room: 'living', busy: { what: '喝下午茶', until: Date.now() + 60e3 } })?.items, ['teacup', 'cookie']);
  assert.equal(holdingNow(root, 'fish', { room: 'kitchen', busy: { what: '切菜', until: Date.now() - 1 } }), null, '切完了刀放下');
});

await t('打扫看用什么：擦去掉一部分灰、整套干净透；手上拿着抹布 / 吸尘器', () => {
  const root = fresh();
  cleanRoom(root, 'fish', '厨房', { now: T0 });
  const f = path.join(root, '共享', '家', '打扫.json');
  const later = T0 + 7 * DAY;
  const r1 = cleanRoom(root, 'fish', '擦一下厨房的桌子', { now: later, skewMs: 0 });
  assert.match(r1, /抹布/);
  const d1 = dustOf(JSON.parse(fs.readFileSync(f, 'utf8')), 'kitchen', later);
  assert.ok(d1 > 0.4 && d1 < 0.7, `擦完还剩 ${d1}`);
  assert.equal(holdingOf(root, 'fish')?.kind, 'rag');
  cleanRoom(root, 'fish', '大扫除厨房', { now: later + 60e3, skewMs: 0 });
  assert.ok(dustOf(JSON.parse(fs.readFileSync(f, 'utf8')), 'kitchen', later + 60e3) < 0.01);
  assert.equal(holdingOf(root, 'fish')?.kind, 'vacuum');
});

await t('扫地机器人：每层一台，到点自己出去一间间扫、扫过的屋灰少一大半；能叫它扫、叫它回去、改钟点', () => {
  const root = fresh();
  cleanRoom(root, 'fish', '客厅', { now: T0 - 7 * DAY });
  const f = path.join(root, '共享', '家', '打扫.json');
  const day = Date.UTC(2026, 10, 28, 2, 31); // 北京 10:31，一楼的 10:30 刚出发
  const a = robotsNow(root, day);
  assert.equal(a.length, 5);
  assert.equal(a.find((r) => r.floor === 1).state, 'cleaning');
  const after = robotsNow(root, day + 6 * H);
  assert.equal(after.find((r) => r.floor === 1).state, 'docked');
  assert.ok(dustOf(JSON.parse(fs.readFileSync(f, 'utf8')), 'living', day + 6 * H) < 0.6, '扫过客厅灰少了');
  assert.match(robotAction(root, 'fish', '灯室的每天 9:00 扫', { now: day + 6 * H }), /09:00/);
  assert.match(robotAction(root, 'fish', '二楼的扫一下', { now: day + 7 * H }), /出发了/);
  assert.match(robotAction(root, 'fish', '二楼的回去', { now: day + 7 * H + 3 * 60e3 }), /回充电座/);
  assert.ok(roomsOnFloor(2).includes('fishRoom') && !roomsOnFloor(2).includes('terrace'));
});

await t('回锅、调味不是从头做一道新菜：拿长桌上的鸡汤补 3 克盐，几分钟就好，还叫原来的名字（11-27 妹妹「补盐补出岔子」）', () => {
  const root = fresh();
  addItems(root, 'fish', [{ name: '盐', qty: 500, unit: '克' }], O());
  cook(root, 'fish', { dish: '老母鸡汤', portions: 3 }, O());
  cook(root, 'fish', { dish: '老母鸡汤补盐调味', uses: [{ name: '老母鸡汤', qty: 3 }, { name: '盐', qty: 3, unit: '克' }] }, { now: T0 + H, skewMs: 0 });
  const k = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '厨房.json'), 'utf8'));
  const c = k.cooking.at(-1);
  assert.ok(c, '回锅也在灶上');
  assert.ok(c.readyAt - c.startAt <= 15 * 60e3, `回锅排了 ${Math.round((c.readyAt - c.startAt) / 60e3)} 分钟`);
  assert.equal(c.dish.name, '老母鸡汤');
  assert.equal(c.dish.portions, 3);
  assert.match(log(root).filter((r) => r.kind === 'cook').at(-1).text, /把老母鸡汤回锅/);
});

// ── 2026-11-29 老大「一旦开工就不能停了，当然要能让她们从半路停下来」：打扫、扫地机器人、户外活动半路撂下 ──
const rawJ = (root, name) => { try { return JSON.parse(fs.readFileSync(path.join(root, '共享', '家', name), 'utf8')); } catch { return null; } };
const kItems = (root, pred) => (rawJ(root, '厨房.json')?.items || []).filter(pred);
const isFish = (it) => it.unit === '条' && /鲷|鱼|石斑/.test(it.name); // 厨房起头就有一条吐司
const NICE = (now, tide = { level: 0, text: '平潮' }) => ({ now, rnow: now, weather: { rain: false, isDay: true, windLevel: 2, tempC: 18 }, tide });

await t('打扫擦到一半撂下：没做完那份灰加回去（剩一半灰），回她「弄了一半」', () => {
  const root = fresh();
  cleanRoom(root, 'fish', '厨房', { now: T0 - 7 * DAY, skewMs: 0 }); // 七天前扫过：这会儿灰落满
  const r = cleanRoom(root, 'fish', '大扫除厨房', { now: T0, skewMs: 0 });
  assert.match(r, /35 分钟/);
  assert.ok(dustOf(rawJ(root, '打扫.json'), 'kitchen', T0) < 0.01, '开工时先记成扫干净');
  const txt = stopText(root, 'fish', { now: T0 + 17.5 * 60e3 });
  assert.match(txt, /撂下了吸尘/);
  assert.match(txt, /厨房从里到外打扫一遍弄了一半，没弄到的地方灰还在/);
  const d = dustOf(rawJ(root, '打扫.json'), 'kitchen', T0 + 17.5 * 60e3);
  assert.ok(d > 0.45 && d < 0.56, `剩一半灰（${d}）`);
  assert.ok(!holdingOf(root, 'fish', T0 + 17.5 * 60e3 + 1000), '吸尘器放下了');
});

await t('打扫排在后头还没开始就撂下：灰全加回去；家伙拿到这件事真开始 + 扫的时长', () => {
  const root = fresh();
  cleanRoom(root, 'fish', '厨房', { now: T0 - 7 * DAY, skewMs: 0 });
  goTo(root, 'fish', 'kitchen', { why: '泡茶', now: T0, auto: true, busy: 20, busyWhat: '泡茶' });
  cleanRoom(root, 'fish', '大扫除厨房', { now: T0 + 60e3, skewMs: 0 });
  assert.equal(rawJ(root, '手上-fish.json')?.until, T0 + 20 * 60e3 + 35 * 60e3, '泡完茶（20 分钟）才开始扫 35 分钟');
  const txt = stopText(root, 'fish', { now: T0 + 5 * 60e3 });
  assert.match(txt, /厨房还没开始从里到外打扫一遍，灰照旧/);
  assert.ok(dustOf(rawJ(root, '打扫.json'), 'kitchen', T0 + 5 * 60e3) >= 0.99, '没扫的灰全回来');
  assert.equal(moments(root, 'fish').filter((m) => m.what === 'clean').length, 1, '排着没开始的打扫不记动静（只有七天前那回）');
});

await t('扫地机器人：「不用扫了」「别扫了」「先不扫」它没在扫不出发；扫到一半叫回去按扫了的时间去灰', () => {
  const root = fresh();
  const day = Date.UTC(2026, 10, 29, 0, 0); // 北京 08:00，定时都还没到
  seedChores(root, day);
  for (const say of ['一楼的不用扫了', '二楼的别扫了', '灯室的先不扫', '一楼今天不扫']) {
    assert.match(robotAction(root, 'fish', say, { now: day }), /本来就在充电座上/, say);
  }
  assert.ok(robotsNow(root, day).every((v) => v.state === 'docked'), '一台都没出发');
  // 二楼的扫起来，第一间扫到一半叫回去
  assert.match(robotAction(root, 'fish', '二楼的扫一下', { now: day }), /出发了/);
  const leg = rawJ(root, '扫地机器人.json').robots[2].run.legs[0];
  const s0 = rawJ(root, '打扫.json');
  s0.rooms[leg.room].at = day - 7 * DAY; // 这间灰落满
  fs.writeFileSync(path.join(root, '共享', '家', '打扫.json'), JSON.stringify(s0));
  const mid = leg.from + (leg.to - leg.from) / 2;
  const d0 = dustOf(rawJ(root, '打扫.json'), leg.room, mid);
  assert.match(robotAction(root, 'fish', '二楼的不扫了', { now: mid }), /掉头回充电座/);
  robotsNow(root, mid + 10 * 60e3);
  const d1 = dustOf(rawJ(root, '打扫.json'), leg.room, mid);
  const want = d0 * (1 - 0.6 * 0.5);
  assert.ok(Math.abs(d1 - want) < 0.02, `扫了一半去一半的灰：${d0.toFixed(2)} → ${d1.toFixed(2)}（该是 ${want.toFixed(2)}）`);
  assert.match(robotAction(root, 'fish', '二楼的停下', { now: mid + 20 * 60e3 }), /本来就在充电座上/);
});

/** 找一个钓得上好几条的钟点（结果是固定的，按钟点算）。 */
function fishyHour(minN) {
  for (let i = 0; i < 200; i++) {
    const root = fresh(), at = T0 + i * H;
    activityAction(root, 'fish', { action: 'fish', minutes: 180 }, NICE(at));
    const n = kItems(root, isFish).length;

    if (n >= minN) return { at, n };
  }

  throw new Error('两百个钟点都钓不上来');
}

await t('钓鱼钓到四分之一撂下：只留按比例钓到的，没上钩的从冰箱撤回，钓鱼本跟着改；过一半撂下全算', () => {
  const { at, n } = fishyHour(4);
  const root = fresh();
  activityAction(root, 'fish', { action: 'fish', minutes: 180 }, NICE(at));
  assert.equal(kItems(root, isFish).length, n);
  const txt = activityAction(root, 'fish', { action: 'stop' }, NICE(at + 45 * 60e3));
  assert.match(txt, /撂下了钓鱼/);
  assert.match(txt, /钓鱼做了 45 分钟（打算 180 分钟）就收了/);
  assert.match(txt, /只钓上来.*还没来得及上钩/);
  const keep = Math.floor(n * 0.25);
  assert.equal(kItems(root, isFish).length, keep, `钓了四分之一留 ${keep} 条`);
  assert.equal(rawJ(root, '户外.json').fun.fishLog.n, keep, '钓鱼本只记到手的');
  assert.ok(!Object.keys(rawJ(root, '户外.json').trips || {}).length, '这一趟收完尾就清掉');
  assert.ok((fs.readFileSync(path.join(root, '共享', '家', '户外日志.jsonl'), 'utf8')).includes('"kind":"cut"'), '户外日志记一笔实际做了多久');
  // 过一半撂下：都算到手
  const root2 = fresh();
  activityAction(root2, 'fish', { action: 'fish', minutes: 180 }, NICE(at));
  assert.match(stopText(root2, 'fish', { now: at + 100 * 60e3 }), /都留着/);
  assert.equal(kItems(root2, isFish).length, n);
});

await t('钓鱼排在后头还没开始就不钓了：冰箱里一条都不留，身体动静也不记', () => {
  const { at, n } = fishyHour(1);
  const root = fresh();
  goTo(root, 'fish', 'living', { why: '擦桌子', now: at, auto: true, busy: 30, busyWhat: '擦桌子' });
  activityAction(root, 'fish', { action: 'fish', minutes: 90 }, NICE(at + 60e3));
  assert.ok(kItems(root, isFish).length >= 1 && n >= 1);
  const txt = stopText(root, 'fish', { now: at + 5 * 60e3 });
  assert.match(txt, /钓鱼还没开始就不去了/);
  assert.equal(kItems(root, isFish).length, 0);
  assert.equal(moments(root, 'fish').filter((m) => m.what === 'fish').length, 0, '没去成不算活动');
});

await t('赶海捡到四分之一撂下：按比例少拿；篝火撂下就灭；activity 的 text 写「不烤了」也能停', () => {
  const root = fresh();
  const low = { level: -0.9, text: '干潮' };
  activityAction(root, 'fish', { action: 'clam', minutes: 40 }, NICE(T0, low));
  const it = kItems(root, (x) => /牡蛎|海螺|小螃蟹/.test(x.name))[0];
  const qty = it.qty;
  const txt = activityAction(root, 'fish', { action: 'stop' }, NICE(T0 + 10 * 60e3, low));
  assert.match(txt, /赶海做了 10 分钟/);
  const left = kItems(root, (x) => x.name === it.name).reduce((s, x) => s + x.qty, 0);
  assert.equal(left, Math.floor(qty * 0.25), `捡了四分之一（${qty} → ${left}）`);
  // 篝火
  const o = rawJ(root, '户外.json');
  o.fun.wood = 4;
  fs.writeFileSync(path.join(root, '共享', '家', '户外.json'), JSON.stringify(o));
  activityAction(root, 'fish', { action: 'bonfire', minutes: 40 }, NICE(T0 + H));
  assert.ok(rawJ(root, '户外.json').fun.fireUntil > T0 + H + 30 * 60e3);
  const t2 = activityAction(root, 'fish', { action: 'bonfire', text: '不烤了' }, NICE(T0 + H + 10 * 60e3));
  assert.match(t2, /篝火用沙子盖灭了/);
  assert.ok(rawJ(root, '户外.json').fun.fireUntil <= T0 + H + 10 * 60e3, '火灭了');
  assert.equal(rawJ(root, '户外.json').fun.wood, 2, '点着了的柴不退');
  assert.match(activityAction(root, 'fish', { action: 'stop' }, NICE(T0 + 2 * H)), /手上没在做什么/);
});

await t('骑车、水上摩托半路收：公里数、油按骑了的算', () => {
  const root = fresh();
  activityAction(root, 'fish', { action: 'bike', minutes: 40 }, NICE(T0));
  const full = rawJ(root, '户外.json').fun.bikeKm.fish;
  stopText(root, 'fish', { now: T0 + 10 * 60e3 });
  const km = rawJ(root, '户外.json').fun.bikeKm.fish;
  assert.ok(Math.abs(km - full / 4) <= 0.11, `骑了四分之一：${full} → ${km}`);
  activityAction(root, 'fish', { action: 'jetski', minutes: 20 }, NICE(T0 + H));
  const b = rawJ(root, '在哪-fish.json').busy, stopAt = Number(b.startAt) + 10 * 60e3; // 从草地走到沙滩要几分钟，骑上去才算开始
  assert.ok(b.startAt > T0 + H, '先得走过去');
  stopText(root, 'fish', { now: stopAt });
  const fuel = rawJ(root, '户外.json').fun.skis[0].fuel; // 油多的那台先骑（两台都满就是第一台）
  assert.ok(Math.abs(fuel - (100 - 25)) < 0.01, `骑了一半油只烧一半：${fuel}`);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`生活日常 11-28：${pass} 组全过`);
