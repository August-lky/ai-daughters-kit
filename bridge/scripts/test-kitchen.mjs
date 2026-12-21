// 灯塔家的厨房（src/kitchen.js）：种子、位置、新鲜、做饭、吃、下午茶、空间感、想吃什么、给她看的、控制台快照、工具接线。
// 全在临时目录里跑，假的 now，不碰活的 共享/家/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { addItems, useItems, cook, eat, tea, discard, heat, setWant, kitchenLook, kitchenSnapshot, kitchenAction, freshnessOf, defaultShelfLife, resolvePlace, readKitchenLog, KITCHEN_TOOL, PLACES, move, roomStuffLines } from '../src/kitchen.js';
import { readWhere, roomNow, lookAround, homeSnapshot } from '../src/home.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const bj = (s) => Date.parse(`${s}+08:00`);
const DAY = 86_400e3;
const T0 = bj('2026-11-02T10:00:00');
const O = (now = T0) => ({ now, skewMs: 0, instant: true });
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'kitchen-'));
const kfile = path.join(root, '共享', '家', '厨房.json');
const readK = () => JSON.parse(fs.readFileSync(kfile, 'utf8'));
const byName = (n) => readK().items.filter((it) => it.name === n);
const sum = (n) => byName(n).reduce((s, it) => s + it.qty, 0);

// ── 种子 ──
{
  assert.ok(!fs.existsSync(kfile));
  kitchenLook(root, 'fish', T0, O());
  const k = readK();
  const names = k.items.map((it) => it.name);
  for (const n of ['骨瓷茶壶', '骨瓷茶杯（带碟）', '骨瓷奶盅', '骨瓷糖罐', '三层点心架', '银茶匙', '银糖夹', '蕾丝桌布', '亚麻餐巾', '保温茶罩', '小花瓶', '沙漏计时器', '滤茶器']) assert.ok(names.includes(n), `整套下午茶具：${n}`);
  const teas = k.items.filter((it) => it.kind === '茶叶').map((it) => it.name);
  assert.deepEqual(teas.sort(), ['伯爵茶', '大吉岭', '祁门红茶', '正山小种', '阿萨姆'].sort(), '五罐茶');
  for (const n of ['面粉', '黄油', '鸡蛋', '牛奶', '淡奶油', '草莓果酱', '柠檬', '细砂糖', '方糖', '黄瓜', '吐司', '大米', '炒锅', '汤锅', '烤箱', '擀面杖', '量杯', '菜刀', '砧板', '盐', '生抽', '醋', '食用油']) assert.ok(names.includes(n), `种子里有 ${n}`);
  assert.ok(k.items.every((it) => it.addedBy === 'owner' && it.note.startsWith('老大送的')));
  assert.equal(byName('大米')[0].place, 'riceJar');
  assert.equal(byName('骨瓷茶壶')[0].place, 'teaCabinet');
  // 全扔光也不会再种
  for (const it of k.items) discard(root, 'fish', { name: it.name }, O());
  assert.equal(readK().items.length, 0);
  kitchenLook(root, 'fish', T0, O());
  assert.equal(readK().items.length, 0, '种子只种一次');
  fs.rmSync(path.join(root, '共享'), { recursive: true, force: true });
  kitchenSnapshot(root, T0, O());
  assert.ok(readK().items.length > 40, '重新来过（测试用）');
  ok(`种子只种一次：整套下午茶具、五罐茶、点心料、灶台日常（${readK().items.length} 样）`);
}

// ── add：默认位置、新鲜度 ──
{
  addItems(root, 'fish', [{ name: '猪肉', qty: 500, unit: '克' }, { name: '菠菜', qty: 1, unit: '把' }, { name: '冻饺子', qty: 30, unit: '个', place: '冷冻' }, { name: '桂花糕', qty: 4, unit: '块' }, { name: '蜂蜜', qty: 1, unit: '瓶' }, { name: '蛋糕模具', qty: 1 }], O());
  const g = (n) => byName(n)[0];
  assert.deepEqual([g('猪肉').place, g('猪肉').kind, g('猪肉').shelfLifeDays], ['fridge', '食材', 2], '冷藏肉约 2 天');
  assert.deepEqual([g('菠菜').place, g('菠菜').shelfLifeDays], ['fridge', 3], '叶菜约 3 天');
  assert.deepEqual([g('冻饺子').place, g('冻饺子').shelfLifeDays], ['freezer', 90], '冷冻约 90 天');
  assert.deepEqual([g('桂花糕').kind, g('桂花糕').place, g('桂花糕').shelfLifeDays], ['点心', 'table', 3], '点心约 3 天');
  assert.deepEqual([g('蜂蜜').kind, g('蜂蜜').place, g('蜂蜜').shelfLifeDays], ['调料', 'spiceRack', 180]);
  assert.deepEqual([g('蛋糕模具').kind, g('蛋糕模具').shelfLifeDays], ['厨具', null], '厨具不坏');
  assert.equal(g('猪肉').addedBy, 'fish');
  assert.equal(defaultShelfLife('茶叶', 'teaCabinet', '大吉岭'), 180);
  assert.equal(resolvePlace('冰箱'), 'fridge');
  assert.equal(resolvePlace('茶柜'), 'teaCabinet');
  const pork = g('猪肉');
  assert.equal(freshnessOf(pork, T0 + 0.5 * DAY).state, 'fresh');
  assert.equal(freshnessOf(pork, T0 + 1.5 * DAY).state, 'soon', '剩 ≤1 天：快坏了');
  assert.equal(freshnessOf(pork, T0 + 2.5 * DAY).state, 'bad', '过了：放坏了');
  assert.equal(freshnessOf(g('蛋糕模具'), T0 + 999 * DAY).state, 'keeps');
  // 放坏了只是事实，不自动扔
  kitchenLook(root, 'fish', T0 + 5 * DAY, O(T0 + 5 * DAY));
  assert.equal(byName('猪肉').length, 1, '放坏了不自动扔');
  // 本机时钟快了：按真实时间算（skew 三小时 → 还差一点才过期）
  assert.equal(freshnessOf(pork, T0 + 2 * DAY + 2 * 3600e3 - 3 * 3600e3).state, 'soon');
  const snapSkew = kitchenSnapshot(root, T0 + 2 * DAY + 2 * 3600e3, { skewMs: 3 * 3600e3 });
  assert.equal(snapSkew.places.find((p) => p.id === 'fridge').items.find((it) => it.name === '猪肉').fresh, 'soon', 'now - skew 才是真时间');
  ok('add：不写位置按种类放、不写天数按常识算；新鲜 / 快坏了 / 放坏了；放坏了不自动扔；按真实时间算');
}

// ── cook：扣数量、不够不报错、人到灶台边 ──
{
  const flour0 = sum('面粉'), eggs0 = sum('鸡蛋');
  const r = cook(root, 'sister', { dish: '番茄炒蛋', uses: [{ name: '番茄', qty: 2 }, { name: '鸡蛋', qty: 3 }, { name: '炒锅' }, { name: '松露', qty: 1 }, { name: '柠檬', qty: 99 }], with: ['fish'] }, O());
  assert.equal(sum('鸡蛋'), eggs0 - 3, '鸡蛋扣了 3 个');
  assert.equal(sum('番茄'), 3);
  assert.equal(byName('柠檬').length, 0, '柠檬不够，有多少用多少，用完就没了');
  assert.equal(byName('炒锅').length, 1, '锅只是用一下，不扣');
  assert.equal(sum('面粉'), flour0);
  assert.match(r.text, /^你走到灶台边/);
  assert.match(r.text, /没有松露/);
  assert.match(r.text, /柠檬只剩 4 个，都用上了/);
  assert.equal(r.dish.portions, 2, '自己一份加妹妹一份');
  assert.equal(readK().dishes.at(-1).name, '番茄炒蛋');
  const w = readWhere(root, 'sister');
  assert.equal(w.room, 'kitchen', '做饭时人在厨房');
  assert.match(w.text, /灶台边/);
  assert.throws(() => cook(root, 'sister', { dish: '' }, O()), /做什么/);
  ok('cook：扣数量、不够就有多少用多少（不报错）、厨具不扣、做好摆长桌、人挪到灶台边');
}

// ── eat：吃长桌上的菜、直接吃点心；可以换屋 ──
{
  const r = eat(root, 'fish', { name: '番茄炒蛋', note: '姐姐做的好吃' }, O());
  assert.match(r.text, /姐姐做的番茄炒蛋/);
  assert.equal(readK().dishes.find((d) => d.name === '番茄炒蛋').portions, 1, '吃掉一份，还剩一份');
  assert.equal(readWhere(root, 'fish').room, 'kitchen');
  assert.match(readWhere(root, 'fish').text, /长桌边/);
  eat(root, 'sister', { dish: '番茄炒蛋' }, O());
  assert.ok(!readK().dishes.some((d) => d.name === '番茄炒蛋'), '吃完了就没了');
  const cakes = sum('桂花糕');
  const r2 = eat(root, 'fish', { name: '桂花糕', room: 'terrace' }, O());
  assert.equal(sum('桂花糕'), cakes - 1);
  assert.match(r2.text, /露台/);
  assert.equal(readWhere(root, 'fish').room, 'terrace', '她说去露台吃就在露台');
  assert.match(eat(root, 'fish', { name: '龙虾' }, O()).text, /没找到/);
  assert.throws(() => eat(root, 'fish', { name: '桂花糕', room: 'moon' }, O()), /没有这间屋/);
  ok('eat：吃一份、吃完就没、直接吃点心、去她说的屋吃');
}

// ── tea：今天的下午茶 ──
{
  const T = bj('2026-11-02T15:20:00');
  cook(root, 'fish', { dish: '司康', uses: [{ name: '面粉', qty: 300 }, { name: '黄油', qty: 80 }, { name: '烤箱' }], portions: 6 }, O(T - 3600e3));
  const earl0 = sum('伯爵茶');
  const r = tea(root, 'sister', { tea: '伯爵', treats: ['下层：黄瓜三明治', '中层：司康配凝脂奶油和草莓果酱', '上层：柠檬小蛋糕', '桂花糕'], with: ['fish', 'owner'], note: '外面起风了' }, O(T));
  assert.equal(sum('伯爵茶'), earl0 - 5, '舀了一勺伯爵茶');
  assert.match(r.text, /圆客厅的弧形矮桌边/);
  assert.match(r.text, /蕾丝桌布/);
  assert.match(r.text, /伯爵茶/);
  assert.match(r.text, /下层黄瓜三明治，中层司康配凝脂奶油和草莓果酱，上层柠檬小蛋糕/);
  assert.match(r.text, /妹妹、老大/);
  assert.match(r.text, /没现成的：黄瓜三明治、柠檬小蛋糕/, '没现成的照实说，不拦');
  assert.equal(readK().dishes.find((d) => d.name === '司康').portions, 5, '司康从长桌上拿了一份');
  assert.equal(sum('黄瓜'), 3, '黄瓜三明治不会把生黄瓜当成三明治拿走');
  const w = readWhere(root, 'sister');
  assert.equal(w.room, 'living', '下午茶默认在圆客厅');
  assert.match(w.text, /弧形矮桌边/);
  tea(root, 'fish', { room: 'gallery', tea: '正山小种', treats: ['上层：桂花糕'] }, O(T + 3600e3));
  assert.equal(readWhere(root, 'fish').room, 'gallery', '她选的屋');
  const snap = kitchenSnapshot(root, T + 2 * 3600e3, O());
  assert.equal(snap.teasToday.length, 2);
  assert.equal(snap.tea.room, 'gallery');
  assert.equal(snap.teasToday[0].tea, '伯爵茶');
  assert.deepEqual(snap.teasToday[0].stand.bottom, ['黄瓜三明治']);
  assert.deepEqual(snap.teasToday[0].with, ['妹妹', '老大']);
  assert.equal(snap.teasToday[0].roomName, '圆客厅');
  assert.equal(kitchenSnapshot(root, T + DAY, O()).tea, null, '明天就不是「今天的下午茶」了');
  assert.throws(() => tea(root, 'fish', { room: 'mars' }, O(T)), /没有这间屋/);
  ok('tea：取茶叶、点心架三层、和谁、记成今天的下午茶、人挪到她选的屋（默认客厅矮桌）');
}

// ── 影子记录 ──
{
  const moments = fs.readFileSync(path.join(root, '共享', '家', '动静-fish.jsonl'), 'utf8').split('\n').filter(Boolean).map((l) => JSON.parse(l).kind);
  for (const k of ['cook', 'eat', 'tea']) assert.ok(moments.includes(k), `记了影子 ${k}`);
  ok('做饭 / 吃 / 下午茶都记了影子（homeMoment）');
}

// ── want、discard、use ──
{
  setWant(root, 'fish', '红烧带鱼', O());
  setWant(root, 'sister', '酸辣土豆丝', O());
  let snap = kitchenSnapshot(root, T0, O());
  assert.equal(snap.wants.fish.text, '红烧带鱼');
  assert.equal(snap.wants.sister.today, true);
  assert.equal(kitchenSnapshot(root, T0 + DAY, O()).wants.fish.today, false, '隔天的标出来');
  setWant(root, 'sister', '', O());
  assert.equal(kitchenSnapshot(root, T0, O()).wants.sister, null, '空着就是清掉');
  // 11-05：喝的倒的按毫升记（老大送的牛奶「一升一盒」两盒 = 2000 毫升）
  assert.equal(byName('牛奶')[0].unit, '毫升');
  useItems(root, 'fish', [{ name: '牛奶', qty: 1, unit: '盒' }], O());
  assert.equal(sum('牛奶'), 1000, '按盒用就换成毫升扣');
  useItems(root, 'fish', [{ name: '牛奶', qty: 20 }], O());
  assert.equal(sum('牛奶'), 980, '「牛奶 20」就是 20 毫升，不再按盒倒光');
  assert.match(useItems(root, 'fish', [{ name: '牛奶', qty: 2, unit: '个' }], O()).text, /换不过来/);
  assert.equal(sum('牛奶'), 980, '单位对不上不瞎扣');
  addItems(root, 'fish', [{ name: '橙汁', qty: 2, unit: '瓶' }, { name: '酸奶', qty: 1, unit: '升' }, { name: '面粉', qty: 1, unit: '斤' }], O());
  assert.equal(sum('橙汁'), 1000, '一瓶按 500 毫升');
  assert.equal(sum('酸奶'), 1000);
  const grams = () => byName('面粉').reduce((s, it) => s + it.qty * (it.unit === '斤' ? 500 : 1), 0);
  const g0 = grams();
  useItems(root, 'fish', [{ name: '面粉', qty: 3, unit: '斤' }], O());
  assert.ok(Math.abs(g0 - grams() - 1500) < 1e-6, '按斤要、厨房里有按克有按斤的，各自换算着扣');
  assert.match(kitchenLook(root, 'fish', T0, O()), /牛奶 980 毫升（一盒 1000 毫升）/);
  // 做好的菜能当料：隔夜饭炒饭；一碗面一碗奶倒一起
  cook(root, 'fish', { dish: '米饭', portions: 2 }, O());
  const fr = cook(root, 'fish', { dish: '蛋炒饭', uses: [{ name: '米饭', qty: 1 }, { name: '鸡蛋', qty: 1 }] }, O());
  assert.match(fr.text, /长桌上的米饭 1 份/);
  assert.equal(kitchenSnapshot(root, T0, O()).dishes.find((d) => d.name === '米饭').portions, 1, '米饭扣掉一份');
  cook(root, 'fish', { dish: '干拌火鸡面' }, O());
  cook(root, 'fish', { dish: '牛奶火鸡面', uses: [{ name: '干拌火鸡面' }, { name: '牛奶', qty: 200, unit: '毫升' }] }, O());
  const ds = kitchenSnapshot(root, T0, O()).dishes.map((d) => d.name);
  assert.ok(!ds.includes('干拌火鸡面') && ds.includes('牛奶火鸡面'), '那碗面倒进去做成了新的一道');
  assert.equal(sum('牛奶'), 780);
  ok('单位：喝的按毫升、用的时候能带单位换算、换不过就不扣；做好的菜能再下锅');
  const later = T0 + 10 * DAY;
  const r = discard(root, 'sister', { bad: true }, O(later));
  assert.match(r.text, /猪肉/);
  assert.equal(byName('猪肉').length, 0);
  assert.equal(byName('大米').length, 1, '没坏的不扔');
  discard(root, 'fish', { name: '冻饺子', qty: 10 }, O());
  assert.equal(sum('冻饺子'), 20);
  discard(root, 'fish', { name: '司康' }, O());
  assert.ok(!readK().dishes.some((d) => d.name === '司康'), '长桌上的剩菜也能扔');
  ok('want：两人各一句、隔天标出、空着清掉；discard：放坏的一起清、扔一部分、扔剩菜');
}

// ── kitchenLook：按位置、你在不在厨房、快坏放坏、想吃、下午茶、最近 ──
{
  addItems(root, 'fish', [{ name: '带鱼', qty: 2, unit: '条' }], O());
  addItems(root, 'sister', [{ name: '鲈鱼', qty: 1, unit: '条' }], O(T0 - 1.5 * DAY));
  setWant(root, 'sister', '酸辣土豆丝', O());
  cook(root, 'fish', { dish: '红烧带鱼', uses: [{ name: '带鱼', qty: 2 }] }, O());
  const L = kitchenLook(root, 'sister', T0, O());
  assert.match(L, /^(你这会儿在|你就在厨房里)/); // 2026-11-28 她自己添东西要拎到厨房，添完人就在厨房了
  assert.match(L, /\n冰箱冷藏：/);
  assert.match(L, /\n茶柜：.*骨瓷茶壶/);
  assert.match(L, /\n米缸：大米/);
  assert.match(L, /\n调料架：/);
  assert.match(L, /快坏了的：/);
  assert.match(L, /红烧带鱼（妹妹/);
  assert.match(L, /你今天想吃：酸辣土豆丝/);
  assert.match(L, /最近厨房里的事：/);
  const L2 = kitchenLook(root, 'fish', T0, O());
  assert.match(L2, /^你就在厨房里/, '妹妹刚在灶台边做完饭');
  for (const bad of ['fridge', 'teaCabinet', 'shelfLifeDays', 'addedAt', 'undefined', 'null', 'NaN']) assert.ok(!L.includes(bad) && !L2.includes(bad), `给她看的话里不该有「${bad}」`);
  ok('kitchenLook：按位置列、你在不在厨房、快坏的、长桌上的、想吃什么、最近的事，不露字段名');
}

// ── kitchenSnapshot 结构、日志 ──
{
  const s = kitchenSnapshot(root, T0, O());
  assert.equal(s.ok, true);
  for (const k of ['now', 'day', 'wants', 'tea', 'teasToday', 'dishes', 'places', 'counts', 'log']) assert.ok(k in s, `快照有 ${k}`);
  assert.ok(Array.isArray(s.places) && s.places.every((g) => Object.hasOwn(PLACES, g.id) && g.name === PLACES[g.id] && g.items.length > 0));
  const it = s.places[0].items[0];
  for (const k of ['name', 'kind', 'qty', 'unit', 'fresh', 'freshText', 'daysLeft']) assert.ok(k in it, `东西有 ${k}`);
  assert.ok(s.dishes.every((d) => d.placeName));
  assert.ok(s.log.length > 0 && s.log.length <= 20);
  assert.ok(s.log.every((l) => l.at && l.who && l.kind && l.text));
  assert.ok(readKitchenLog(root, 100).some((l) => l.kind === 'tea'));
  assert.equal(typeof kitchenAction(root, 'fish', { action: 'look' }, O()), 'string');
  assert.match(kitchenAction(root, 'fish', { action: 'want', text: '饺子' }, O()), /饺子/);
  ok('kitchenSnapshot 结构（按位置分组带新鲜状态、菜、想吃、下午茶、日志 ≤20）、kitchenAction 分派');
}

// ── 限长 ──
{
  const r = addItems(root, 'fish', [{ name: '很'.repeat(200), qty: 1 }], O());
  assert.ok(readK().items.every((x) => x.name.length <= 40));
  assert.ok(r.text.length < 400);
  const many = Array.from({ length: 60 }, (_, i) => ({ name: `小零食${i}`, qty: 1, shelfLifeDays: 5 }));
  for (let i = 0; i < 8; i++) addItems(root, 'fish', many, O());
  assert.ok(readK().items.length <= 400, '东西条数有个顶，文件不会写爆');
  ok('名字截断、条数有顶');
}

// ── 工具说明和接线 ──
{
  const all = [KITCHEN_TOOL.description, KITCHEN_TOOL.actionDescribe, KITCHEN_TOOL.placeDescribe, KITCHEN_TOOL.roomDescribe, KITCHEN_TOOL.treatsDescribe, KITCHEN_TOOL.withDescribe].join('\n');
  for (const bad of ['必须', '应该', '钱', '额度', '令牌', 'token', '后台', '花费']) assert.ok(!all.includes(bad), `说明里不该有「${bad}」`);
  assert.match(KITCHEN_TOOL.description, /web_search/);
  assert.match(KITCHEN_TOOL.description, /请老大/);
  assert.equal(KITCHEN_TOOL.name, 'kitchen');
  for (const [file, who] of [['src/mcp-snowluma-safe.js', 'fish'], ['sister/qq-mcp.mjs', 'sister']]) {
    const src = fs.readFileSync(path.join(ROOT, file), 'utf8');
    assert.match(src, /^import \{ KITCHEN_TOOL, kitchenAction(?:, kitchenNutritionAction)? \} from '\.\.\/src\/kitchen\.js';$/m, `${file} 引入了厨房`); // 2026-11-27 加了营养、查菜谱
    assert.match(src, /server\.tool\(\s*KITCHEN_TOOL\.name,\s*KITCHEN_TOOL\.description/, `${file} 挂了 kitchen 工具`);
    assert.match(src, new RegExp(`kitchenAction\\([^,]+(?:\\([^)]*\\))?, ${who === 'sister' ? "(?:'sister'|WHO)" : `'${who}'`}, args\\)`), `${file} 用的是 ${who}`);
    assert.match(src, /z\.enum\(\['look', 'add', 'cook', 'stop', 'eat', 'drink', 'tea', 'discard', 'want', 'wash', 'heat', 'move', 'nutrition', 'recipe'\]\)/); // 11-29 加了关火；11-03 加了洗碗、热一热；11-05 挪东西；11-27 营养、查菜谱
    assert.match(src, /move：放到那儿的哪个位置/, `${file} 的 place 说明里有 move（姐妹俩同步）`);
  }
  const html = fs.readFileSync(path.join(ROOT, 'public', 'home.html'), 'utf8');
  assert.match(html, /id="kitchenCard"/);
  assert.match(html, /function renderKitchen\(\)/);
  assert.match(html, /data\.kitchen/);
  assert.match(html, /厨房还没接上/);
  assert.ok(!html.includes('innerHTML'), 'home.html 不用 innerHTML');
  ok('KITCHEN_TOOL 说明干净；两个工具服务都挂了 kitchen；控制台有厨房那块且不用 innerHTML');
}

// ── 2026-11-05 挪东西（move）：端到别的屋、厨房里换位置、挪一部分、吃的时候在东西放着的地方 ──
{
  const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'kitchen-move-'));
  const k2 = () => JSON.parse(fs.readFileSync(path.join(r2, '共享', '家', '厨房.json'), 'utf8'));
  const T = bj('2026-11-05T15:00:00');
  kitchenLook(r2, 'fish', T, O(T));
  addItems(r2, 'fish', [{ name: '司康', qty: 4, unit: '个' }], O(T));
  const t1 = move(r2, 'fish', { name: '司康', qty: 2, room: 'reading', place: '窗台座上' }, O(T + 60e3));
  assert.match(t1.text, /司康 2 个从厨房的长桌挪到了读书层的窗台座上/);
  assert.match(t1.text, /厨房的长桌还剩 2 个/);
  const sc = k2().items.filter((it) => it.name === '司康');
  assert.deepEqual(sc.map((it) => [it.qty, it.room || 'kitchen', it.spot || '']).sort(), [[2, 'kitchen', ''], [2, 'reading', '窗台座上']]);
  assert.equal(readWhere(r2, 'fish').room, 'reading', '端过去人也跟着过去了');
  assert.match(kitchenLook(r2, 'sister', T + 2 * 60e3, O(T + 2 * 60e3)), /挪到别的屋的：读书层——窗台座上：司康 2 个/);
  const snap = kitchenSnapshot(r2, T + 2 * 60e3, O(T + 2 * 60e3));
  assert.equal(snap.places.find((g) => g.id === 'table').items.find((it) => it.name === '司康').qty, 2, '厨房里只算留下的那 2 个');
  assert.equal(snap.elsewhere[0].room, 'reading');
  assert.equal(snap.elsewhere[0].items[0].spot, '窗台座上');
  assert.ok(readKitchenLog(r2, 5).some((l) => l.kind === 'move' && /挪到了读书层/.test(l.text)), '日志记了挪');
  ok('move：挪一部分端到读书层，原地剩下的照算；人跟着过去；look / 快照 / 日志都对得上');

  // 屋子里现在有什么：kitchen.js 接到 home.js（roomStuff）——看一眼、控制台快照都读这一份
  assert.deepEqual(roomStuffLines(r2, 'reading', O(T + 3 * 60e3)), ['窗台座上：司康 2 个']);
  assert.deepEqual(roomNow(r2, 'reading', T + 3 * 60e3).stuff, ['窗台座上：司康 2 个']);
  assert.match(lookAround(r2, 'fish', T + 3 * 60e3, {}), /现在这儿放着：窗台座上：司康 2 个/);
  assert.deepEqual(homeSnapshot(r2, T + 3 * 60e3, {}).roomsNow.reading.stuff, ['窗台座上：司康 2 个']);
  assert.deepEqual(homeSnapshot(r2, T + 3 * 60e3, {}).roomsNow.reading.people.map((p) => p.who), ['fish']);
  assert.deepEqual(roomStuffLines(r2, 'terrace', O(T)), [], '没东西的屋子就是空的');
  ok('屋子描述：读书层「现在这儿放着」端过来的司康；看一眼、控制台快照用的是同一份');

  // 整道菜端走；不写 room 去吃，就在东西放着的地方吃
  cook(r2, 'sister', { dish: '炒饭', portions: 2 }, O(T + 4 * 60e3));
  assert.ok(roomStuffLines(r2, 'kitchen', O(T + 4 * 60e3)).some((l) => /^长桌上摆着做好的：炒饭（姐姐做的，2 份）/.test(l)), '厨房的「现在」里有长桌上的菜');
  assert.ok(roomStuffLines(r2, 'kitchen', O(T + 4 * 60e3)).some((l) => l.startsWith('冰箱冷藏：')), '厨房的「现在」按位置列东西');
  const t2 = move(r2, 'sister', { name: '炒饭', room: 'terrace' }, O(T + 5 * 60e3));
  assert.match(t2.text, /炒饭 2 份从厨房的长桌挪到了露台的栏杆边/);
  assert.equal(k2().dishes.find((d) => d.name === '炒饭').room, 'terrace');
  assert.match(roomStuffLines(r2, 'terrace', O(T + 5 * 60e3)).join('\n'), /栏杆边：炒饭（姐姐做的，2 份）/);
  const e = eat(r2, 'fish', { dish: '炒饭' }, O(T + 6 * 60e3));
  assert.match(e.text, /你在露台的栏杆边坐下来，开始吃姐姐做的炒饭。露台的栏杆边还剩 1 份。吃 \d+ 分钟左右/);
  assert.equal(readWhere(r2, 'fish').room, 'terrace');
  assert.match(eat(r2, 'fish', { name: '司康' }, O(T + 7 * 60e3)).text, /在厨房的长桌边/, '同名的先找到厨房里那份，就在长桌边吃');
  ok('move 整道菜端到露台；不写 room 去吃就在露台吃，剩几份照实说');

  // 挪回厨房、厨房里换位置、单位换算、找不到、屋子不对
  const t3 = move(r2, 'fish', { name: '司康', room: 'kitchen', place: 'cupboard' }, O(T + 8 * 60e3));
  assert.match(t3.text, /挪到了厨房的橱柜/);
  assert.ok(k2().items.filter((it) => it.name === '司康').every((it) => !it.room), '挪回厨房就不再记在别的屋');
  assert.throws(() => move(r2, 'fish', { name: '大米', room: 'kitchen' }, O(T)), /挪到厨房里的哪儿/);
  assert.match(move(r2, 'fish', { name: '大米', place: '橱柜', qty: 500, unit: '克' }, O(T)).text, /大米 1 斤从厨房的米缸挪到了厨房的橱柜。厨房的米缸还剩 9 斤/, '500 克换成厨房里记的 1 斤');
  const milk0 = k2().items.filter((it) => it.name === '牛奶').reduce((s, it) => s + it.qty, 0);
  assert.match(move(r2, 'fish', { name: '牛奶', qty: 1, unit: '杯', room: 'living' }, O(T)).text, /牛奶 250 毫升从厨房的冰箱冷藏挪到了圆客厅的弧形矮桌边/);
  assert.equal(k2().items.filter((it) => it.name === '牛奶').reduce((s, it) => s + it.qty, 0), milk0, '挪不改总量');
  assert.match(move(r2, 'fish', { name: '烤乳猪', room: 'reading' }, O(T)).text, /没找到/);
  assert.throws(() => move(r2, 'fish', { name: '司康', room: 'moon' }, O(T)), /没有这间屋/);
  assert.throws(() => move(r2, 'fish', {}, O(T)), /还没写挪什么/);
  assert.match(kitchenAction(r2, 'sister', { action: 'move', name: '司康', room: 'gallery' }, O(T)), /外廊的橘、蓝、白三把椅子那儿/); // 12-16 外廊添了三妹的白椅子
  ok('move 挪回厨房要写位置；按单位挪一部分（总量不变）；找不到、屋子不对都照实说；kitchenAction 接上了');

  // 留给老大的那杯茶摆在哪就在哪；按看的人的叫法
  tea(r2, 'sister', { room: 'reading', tea: '伯爵茶', with: ['老大'] }, O(T + 9 * 60e3));
  assert.ok(roomStuffLines(r2, 'reading', { ...O(T + 9 * 60e3), viewer: 'fish' }).some((l) => /姐姐留给老爹的那杯伯爵茶（罩着保温罩）/.test(l)));
  assert.match(KITCHEN_TOOL.description, /action="move"/);
  assert.match(KITCHEN_TOOL.actionDescribe, /move 挪东西/);
  ok('留给老大的那杯茶在读书层就列在读书层；KITCHEN_TOOL 说明里有 move');
  fs.rmSync(r2, { recursive: true, force: true });
}

// 2026-11-18 姐姐 M68：写「热可可」扔到了茶柜的热可可粉；照抄 look 的全名找不到；同名的菜只挑最近那份；单位对不上也回「扔了 0 罐」
{
  const r3 = fs.mkdtempSync(path.join(os.tmpdir(), 'kitchen-pick-'));
  const T = bj('2026-11-18T10:00:00');
  const k3 = () => JSON.parse(fs.readFileSync(path.join(r3, '共享', '家', '厨房.json'), 'utf8'));
  const cups = () => k3().dishes.filter((d) => d.name === '热可可');
  addItems(r3, 'sister', [{ name: '热可可粉', kind: '饮品', qty: 1, unit: '罐', place: 'teaCabinet' }], O(T));
  cook(r3, 'fish', { dish: '热可可', portions: 1 }, O(bj('2026-11-17T19:19:00')));
  cook(r3, 'sister', { dish: '热可可', portions: 2 }, O(bj('2026-11-18T17:02:00')));
  move(r3, 'sister', { name: '热可可', by: 'sister', room: 'lamp', place: '小圆几上' }, O(bj('2026-11-18T17:05:00')));
  const L = bj('2026-11-18T18:16:00');
  assert.deepEqual(cups().map((d) => [d.by, d.room || 'kitchen']), [['fish', 'kitchen'], ['sister', 'lamp']], '按 by 挪中姐姐那杯');

  // 写「热可可」：先找菜，不碰粉罐；两杯不同的就先问，不替她挑
  const ask = discard(r3, 'sister', { name: '热可可' }, O(L));
  assert.equal(ask.gone.length, 0);
  assert.match(ask.text, /「热可可」有好几份，没扔：长桌上的热可可（妹妹19:19做的）；端到灯室的小圆几上的热可可（你17:02做的，2 份）/);
  assert.equal(k3().items.find((it) => it.name === '热可可粉').qty, 1, '粉罐子没动');
  // 照抄 look 里的全名
  const look = kitchenLook(r3, 'sister', L, O(L));
  assert.match(look, /长桌上的热可可（妹妹19:19做的(，放久了，快坏了)?）/); // 2026-11-28 放久了也写上
  const d1 = discard(r3, 'sister', { name: '长桌上的热可可（妹妹19:19做的）' }, O(L));
  assert.match(d1.text, /扔掉了：长桌上的热可可（妹妹19:19做的[^）]*）/);
  assert.deepEqual(cups().map((d) => d.by), ['sister'], '只倒了妹妹那杯，灯室两杯还在');
  // by / at / from 都能挑；条件对不上就列出来
  assert.match(discard(r3, 'sister', { name: '热可可', by: 'fish' }, O(L)).text, /没有对得上你写的那份/);
  assert.match(heat(r3, 'fish', { what: '热可可', from: 'lamp' }, O(L)).text, /姐姐做的热可可/);
  const e1 = eat(r3, 'fish', { name: '热可可', at: '17:02' }, O(L));
  assert.match(e1.text, /你在灯室的小圆几上坐下来，开始吃姐姐做的热可可/);
  assert.equal(cups()[0].portions, 1);
  // 写「热可可粉」才是罐子；写「1 份」对不上按罐记的，照实说、不动、不记日志
  const logs0 = readKitchenLog(r3, 50).length;
  const bad = discard(r3, 'sister', { name: '热可可粉', qty: 1, unit: '份' }, O(L));
  assert.equal(bad.gone.length, 0);
  assert.match(bad.text, /没扔/);
  assert.doesNotMatch(bad.text, /0 罐/);
  assert.equal(readKitchenLog(r3, 50).length, logs0, '没扔就不写日志');
  assert.equal(k3().items.find((it) => it.name === '热可可粉').qty, 1);
  // 名字只写一半（「可可」）：有菜先找菜
  assert.match(discard(r3, 'sister', { name: '可可', qty: 1 }, O(L)).text, /扔掉了：端到灯室的小圆几上的热可可（你17:02做的）/);
  assert.equal(k3().items.find((it) => it.name === '热可可粉').qty, 1);
  // 吃 / 热 / 挪：没写条件还是老规矩挑最近的那份，顺口说别的在哪
  cook(r3, 'fish', { dish: '白米饭' }, O(bj('2026-11-18T12:00:00')));
  cook(r3, 'sister', { dish: '白米饭' }, O(bj('2026-11-18T12:06:00')));
  const h = heat(r3, 'fish', { what: '白米饭' }, O(L));
  assert.match(h.text, /姐姐做的白米饭[^]*同名的还有：长桌上的白米饭（你12:00做的）/);
  assert.match(move(r3, 'fish', { name: '白米饭', by: '妹妹', room: 'living' }, O(L)).text, /挪到了圆客厅/);
  assert.equal(k3().dishes.find((d) => d.by === 'fish' && d.name === '白米饭').room, 'living');
  assert.match(kitchenAction(r3, 'sister', { action: 'discard', name: '白米饭', by: 'sister' }, O(L)), /扔掉了：长桌上的白米饭（你12:06做的）/, 'kitchenAction 把 by 传过去了');
  fs.rmSync(r3, { recursive: true, force: true });
  ok('同名的好几份：全名先、菜先于东西；by / at / from、照抄 look 全名都能挑；扔之前先问；单位对不上不动、不记日志');
}

// 2026-11-22 老大：给老爹留的「青菜卧蛋面」被下一碗写的「青菜」当料扣掉了。名字沾边的菜只认「菜名就是这样东西」的，留给别人的不拿
{
  const r4 = fs.mkdtempSync(path.join(os.tmpdir(), 'kitchen-dishpick-'));
  kitchenLook(r4, 'fish', T0, O());
  const k4 = () => JSON.parse(fs.readFileSync(path.join(r4, '共享', '家', '厨房.json'), 'utf8'));
  useItems(r4, 'fish', [{ name: '青菜', qty: 999 }], O()); // 青菜用完
  assert.ok(!k4().items.some((it) => it.name === '青菜'), '青菜先用完');
  cook(r4, 'fish', { dish: '青菜卧蛋面', with: ['老大'] }, O());
  const second = cook(r4, 'fish', { dish: '青菜卧蛋面', uses: [{ name: '青菜', qty: 1 }], with: ['姐姐'] }, O());
  assert.match(second.text, /厨房里没有青菜/, '没青菜就说没有');
  const bowls = k4().dishes.filter((d) => d.name === '青菜卧蛋面');
  assert.equal(bowls.length, 2, '老爹那碗还在');
  assert.equal(bowls[0].portions, 2, '老爹那碗一份没少');
  cook(r4, 'sister', { dish: '清炒青菜' }, O());
  const third = cook(r4, 'fish', { dish: '青菜汤', uses: [{ name: '青菜' }] }, O());
  assert.match(third.text, /长桌上的清炒青菜 1 份/, '菜名就是青菜的（清炒青菜）照旧能当青菜用');
  cook(r4, 'fish', { dish: '牛奶青菜卧蛋面', uses: [{ name: '青菜卧蛋面' }] }, O());
  assert.equal(k4().dishes.filter((d) => d.name === '青菜卧蛋面').reduce((s, d) => s + d.portions, 0), 3, '写一模一样的菜名照旧拿得到（扣一份）');
  fs.rmSync(r4, { recursive: true, force: true });
  ok('名字沾边的菜：只认菜名就是这样东西的、留给别人的不拿，写全名照旧能拿');
}

// 工具集写了 move，两人的副本同步过
{
  const ts = fs.readFileSync(path.join(ROOT, 'workspace', '工具集.md'), 'utf8');
  assert.match(ts, /"move" 把东西挪个地方/);
  // 2026-11-05：每人一份，「老大」换成她自己定的叫法（src/toolset-copy.js），其余跟权威版一样
  const { personalToolset } = await import('../src/toolset-copy.js');
  const { ownerCall } = await import('../src/home.js');
  for (const [who, f] of [['fish', path.join(ROOT, '家', '小鲸鱼', '脑子', '笔记', '工具集.md')], ['sister', path.join(ROOT, 'sister', 'home', '脑子', '笔记', '工具集.md')]]) assert.equal(fs.readFileSync(f, 'utf8'), personalToolset(ts, ownerCall(who, ROOT)), `${f} 跟权威版一样（称呼按她的叫法）`);
  ok('工具集.md 有 move，姐妹俩的副本都同步了');
}

// ── 2026-12-11 放坏的菜热、端、吃的时候闻得到（姐姐吃了放了快 25 个钟头的上海青，厨房一句没说）──
{
  const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'kitchen-smell-'));
  kitchenLook(r2, 'sister', T0, O());
  const kf = path.join(r2, '共享', '家', '厨房.json');
  const k = JSON.parse(fs.readFileSync(kf, 'utf8'));
  const old = T0 - 25 * 3600e3;
  k.dishes.push({ id: 'dold', name: '清炒上海青', by: 'fish', at: old, place: 'table', portions: 2, room: 'lamp', spot: '小圆桌', lifeLeft: 1, lifeAt: old });
  k.dishes.push({ id: 'dnew', name: '番茄炒蛋', by: 'fish', at: T0 - 3600e3, place: 'table', portions: 2 });
  k.dishes.push({ id: 'dsoon', name: '红烧肉', by: 'sister', at: T0 - 20 * 3600e3, place: 'table', portions: 2, room: 'lamp', spot: '小圆桌', lifeLeft: 1, lifeAt: T0 - 20 * 3600e3 });
  fs.writeFileSync(kf, JSON.stringify(k));
  const h = heat(r2, 'sister', { what: '清炒上海青' }, O()).text;
  assert.match(h, /馊味/, '热的时候闻得到');
  assert.match(h, /25 个钟头前做的/, '说放了多久');
  assert.match(move(r2, 'sister', { name: '清炒上海青', room: 'lamp', place: '小圆几' }, O(T0 + 60e3)).text, /馊味/, '端的时候也闻得到');
  assert.match(eat(r2, 'sister', { name: '清炒上海青' }, O(T0 + 120e3)).text, /吃到嘴里一股馊味/, '吃到嘴里');
  assert.doesNotMatch(heat(r2, 'sister', { what: '番茄炒蛋' }, O()).text, /馊|放坏|放得有点久/, '新鲜的不说');
  assert.match(heat(r2, 'sister', { what: '红烧肉' }, O()).text, /放得有点久了/, '快坏了的提一句');
  fs.rmSync(r2, { recursive: true, force: true });
  ok('放坏了的菜：热、端、吃都闻得到（说放了多久），快坏了提一句，新鲜的不说');
}

// ── 2026-12-20 白珑：圆客厅「碗边」两双筷子、「弧形矮桌碗边」一双，按位置挑说有好几份，照抄全名又说找不到 ──
{
  const put = () => {
    const k = readK();
    k.items = k.items.filter((it) => it.name !== '旧木筷');
    k.items.push({ id: 'cs1', name: '旧木筷', kind: '茶具餐具', qty: 2, unit: '双', place: 'cupboard', addedAt: T0, addedBy: 'owner', room: 'living', spot: '碗边' },
      { id: 'cs2', name: '旧木筷', kind: '茶具餐具', qty: 1, unit: '双', place: 'cupboard', addedAt: T0, addedBy: 'owner', room: 'living', spot: '弧形矮桌碗边' });
    fs.writeFileSync(kfile, JSON.stringify(k));
  };
  const leftAt = (spot) => readK().items.filter((it) => it.name === '旧木筷' && it.room === 'living' && it.spot === spot).reduce((n, it) => n + it.qty, 0);

  put();
  assert.match(move(root, 'sanmei', { name: '旧木筷', room: 'kitchen', place: 'cupboard', from: '碗边' }, O()).text, /旧木筷 2 双从圆客厅的碗边挪到了/, '「碗边」一字不差的先认，不算上「弧形矮桌碗边」');
  assert.equal(leftAt('碗边'), 0); assert.equal(leftAt('弧形矮桌碗边'), 1);
  put();
  assert.match(move(root, 'sanmei', { name: '旧木筷', room: 'kitchen', place: 'cupboard', from: '弧形矮桌碗边' }, O()).text, /旧木筷 1 双从圆客厅的弧形矮桌碗边/);
  put();
  const ask = move(root, 'sanmei', { name: '旧木筷', room: 'kitchen', place: 'cupboard', from: '圆客厅' }, O()).text;
  assert.match(ask, /有好几份，没挪：圆客厅的碗边的旧木筷 2 双；圆客厅的弧形矮桌碗边的旧木筷 1 双/, '只写屋子：两份都对得上，照旧问');
  put();
  assert.match(move(root, 'sanmei', { name: '圆客厅的碗边的旧木筷 2 双', room: 'kitchen', place: 'cupboard' }, O()).text, /旧木筷 2 双从圆客厅的碗边/, '照抄清单里的全名拆得开');
  put();
  assert.match(move(root, 'sanmei', { name: '圆客厅的弧形矮桌碗边的旧木筷 1 双', room: 'kitchen', place: 'cupboard' }, O()).text, /旧木筷 1 双从圆客厅的弧形矮桌碗边/);
  assert.match(move(root, 'sanmei', { name: '不存在的东西', room: 'kitchen', place: 'cupboard' }, O()).text, /没有「不存在的东西」/, '拆开也没有：照原名说没找到');
  ok('同名的东西：地方一字不差的先认；照抄清单全名能挑到那一份');
}

// ── 2026-12-20 老爹：汤圆按个做了 10 颗，吃一回只吃一颗、还记一只碗 ──
{
  const T = bj('2026-11-02T15:00:00');
  const sinkN = () => (readK().sink || []).filter((x) => /汤圆/.test(x.what)).length;
  const tang = () => readK().dishes.find((d) => d.name === '黑芝麻流心汤圆');
  const made = cook(root, 'fish', { dish: '黑芝麻流心汤圆', portions: 10 }, O(T));

  assert.match(made.text, /一共 10 颗/, made.text);
  assert.equal(tang().unit, '颗');
  assert.match(kitchenLook(root, 'sister', T, O(T)), /黑芝麻流心汤圆（妹妹\d\d:\d\d做的，10 颗/);

  const sinkBefore = sinkN();
  const e1 = eat(root, 'sister', { dish: '黑芝麻流心汤圆' }, O(T + 60e3));
  assert.match(e1.text, /黑芝麻流心汤圆 5 颗/, e1.text);
  assert.match(e1.text, /还剩 5 颗/, e1.text);
  assert.equal(sinkN() - sinkBefore, 1, '吃一碗只用一副碗筷');

  const e2 = eat(root, 'owner', { dish: '黑芝麻流心汤圆', qty: 2 }, O(T + 120e3));
  assert.match(e2.text, /2 颗/, e2.text);
  assert.equal(tang().portions, 3);
  eat(root, 'fish', { dish: '黑芝麻流心汤圆' }, O(T + 180e3)); // 剩 3 颗不够一碗：全吃了
  assert.equal(tang(), undefined, '吃完了');
  assert.equal(sinkN() - sinkBefore, 3, '三回三副碗筷');

  // 没写份数：一人一碗；有 with 的多一碗
  cook(root, 'sister', { dish: '猪肉白菜饺子', with: ['fish'] }, O(T + 240e3));
  assert.equal(readK().dishes.find((d) => d.name === '猪肉白菜饺子').portions, 24);
  // 馅、皮这些半成品照旧按份
  cook(root, 'sanmei', { dish: '黑芝麻流心馅', portions: 12 }, O(T + 300e3));
  assert.equal(readK().dishes.find((d) => d.name === '黑芝麻流心馅').unit, undefined);
  // 没记单位的老菜照旧一回一份
  const k = readK();
  k.dishes.push({ id: 'old1', name: '旧汤圆', by: 'fish', at: T, place: 'table', portions: 4 });
  fs.writeFileSync(kfile, JSON.stringify(k));
  eat(root, 'sister', { dish: '旧汤圆' }, O(T + 360e3));
  assert.equal(readK().dishes.find((d) => d.name === '旧汤圆').portions, 3);
  ok('按个数的点心：份数记几颗，吃一回一碗的量、一副碗筷；老菜和半成品照旧');
}

fs.rmSync(root, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
