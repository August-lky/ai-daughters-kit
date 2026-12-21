// 2026-11-08 洗漱和日用品（src/bathroom.js）。只用临时目录，不碰活的 共享/家/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { bath, brush, face, toilet, laundry, useItem, addItems, discard, bathroomLook, bathroomSnapshot, bathroomAction, hygieneLine, loadBathroom, agoText, guessKind, defaultPlace, resolvePlace, useAmountOf, PLACES, BATHROOM_TOOL, readBathroomLog, _internals } from '../src/bathroom.js';
import { homeLine, readWhere, roomNow, goTo, HOUSE, stopText, settleWhere } from '../src/home.js';
import { _setWorksOf, wearBlock, loadClothes } from '../src/clothes.js';
import { physioFromMoment } from '../src/physio/shadow.js';
import { SYSTEM as URINARY } from '../src/physio/urinary.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const DAY = 86_400e3;
const T0 = Date.UTC(2026, 10, 8, 4, 0, 0); // 北京 11-08 12:00
const O = (now = T0) => ({ now, skewMs: 0 });
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'bathroom-'));
let n = 0;
const fresh = () => { n += 1; const r = path.join(tmp, `r${n}`); fs.mkdirSync(r, { recursive: true }); return r; };
const qtyOf = (root, name) => loadBathroom(root, O()).items.find((it) => it.name === name)?.qty;
const moments = (root, who) => fs.readFileSync(path.join(root, '共享', '家', `动静-${who}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

{
  const { SEED } = _internals;
  for (const [name, , , , place] of SEED) assert.ok(PLACES[place], `${name} 的位置存在`);
  for (const p of Object.values(PLACES)) assert.ok(HOUSE.rooms[p.room], `${p.name} 的屋子存在`);
  const names = SEED.map((x) => x[0]).join(' ');
  for (const need of ['洗发水', '沐浴露', '牙膏', '牙刷', '浴巾', '卫生纸', '卫生巾', '体温计', '布洛芬', '感冒冲剂', '蒙脱石散', '创可贴', '暖水袋', '护手霜', '洗衣液', '吹风机']) assert.ok(names.includes(need), `备了 ${need}`);
  ok('备的东西：洗澡、牙、纸、经期、药箱、暖水袋、护肤、洗衣都有，位置和屋子都对得上');
}

{
  const root = fresh();
  loadBathroom(root, O());
  const a = qtyOf(root, '沐浴露');
  loadBathroom(root, O(T0 + DAY));
  assert.equal(qtyOf(root, '沐浴露'), a, '只种一次');
  const r = bath(root, 'fish', { how: 'soak', hair: true, salt: true }, O());
  assert.ok(r.ok);
  assert.match(r.text, /泡 30 分钟/);
  assert.match(r.text, /牌子翻到「有人」/);
  assert.match(r.text, /深蓝/, '告诉她自己的浴巾');
  assert.equal(qtyOf(root, '沐浴露'), 735);
  assert.equal(qtyOf(root, '洗发水'), 738);
  assert.equal(qtyOf(root, '护发素'), 490);
  assert.equal(qtyOf(root, '浴盐'), 470);
  const w = readWhere(root, 'fish');
  assert.equal(w.room, 'bath', '人挪到浴室');
  assert.match(w.text, /泡澡/, '身体影子靠「泡 / 澡」认出泡着');
  assert.equal(moments(root, 'fish').at(-1).kind, 'bath');
  // 姐姐这时要进去
  const busy = bath(root, 'sister', {}, O(T0 + 60e3));
  assert.equal(busy.ok, false);
  assert.match(busy.text, /妹妹在里面泡澡/);
  assert.equal(qtyOf(root, '沐浴露'), 735, '没进去不扣东西');
  const both = bath(root, 'sister', { how: 'shower', with: ['妹妹'] }, O(T0 + 120e3));
  assert.ok(both.ok, '说好一起就能进');
  assert.match(both.text, /跟妹妹一起/);
  const late = bath(root, 'sister', { how: 'shower' }, O(T0 + 2 * 3600e3));
  assert.ok(late.ok, '洗完了牌子就翻回来');
  ok('洗澡：泡 / 冲、洗头、浴盐按量扣，人挪到浴室，牌子「有人」，别人要等或者说好一起');
}

{
  const root = fresh();
  assert.match(brush(root, 'sister', O()).text, /橘色/);
  assert.equal(qtyOf(root, '牙膏'), 239);
  assert.match(face(root, 'sister', { skincare: true }, O()).text, /抹面霜/);
  assert.equal(qtyOf(root, '洗面奶'), 198);
  assert.equal(qtyOf(root, '面霜'), 98);
  assert.match(toilet(root, 'fish', O()).text, /顺手洗手/);
  assert.equal(qtyOf(root, '卫生纸'), 11.97);
  assert.equal(qtyOf(root, '洗手液'), 498);
  assert.equal(readWhere(root, 'fish').room, 'wc');
  assert.equal(moments(root, 'fish').at(-1).kind, 'toilet');
  ok('刷牙、洗脸护肤、上厕所：按量扣，用自己的牙刷，人挪到卫生间');
}

{
  // 2026-12-08 姐姐下午五趟只 home go 去卫生间、嘴上说上厕所，身体一直当她没去过
  const { toiletMeant, goMaybeToilet } = await import('../src/bathroom.js');
  for (const t of ['肚子不对，下去一趟', '下楼上厕所', '肚子闹', '憋不住了', '去上个大号', '尿急']) assert.ok(toiletMeant('wc', t), t);
  for (const t of ['洗把脸', '', '不是上厕所，拿条毛巾', '刷牙']) assert.ok(!toiletMeant('wc', t), t);
  assert.ok(toiletMeant('bath', '上厕所'), '二楼浴室的马桶间也算');
  assert.ok(!toiletMeant('kitchen', '上厕所'), '去厨房不算');

  const root = fresh();
  loadBathroom(root, O());
  goTo(root, 'sister', 'reading', { now: T0, auto: true });
  const r = goMaybeToilet(root, 'sister', 'wc', { why: '肚子闹', now: T0 + 60e3, skewMs: 0 });
  assert.match(r.toiletText, /顺手洗手/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '在哪-sister.json'), 'utf8')).busy?.what, '上厕所', '占着 4 分钟上厕所');
  assert.equal(readWhere(root, 'sister').room, 'wc', '人在卫生间');
  assert.equal(qtyOf(root, '卫生纸'), 11.97, '扣了纸');
  assert.equal(qtyOf(root, '洗手液'), 498, '扣了洗手液');
  assert.equal(moments(root, 'sister').filter((m) => m.kind === 'toilet').length, 1, '身体那边记了一次上厕所');
  assert.ok(readBathroomLog(root, 5).some((l) => /上厕所/.test(JSON.stringify(l))), '记进浴室日志');

  const root2 = fresh();
  loadBathroom(root2, O());
  const plain = goMaybeToilet(root2, 'fish', 'wc', { why: '拿条毛巾', now: T0, skewMs: 0 });
  assert.equal(plain.toiletText, '');
  assert.equal(qtyOf(root2, '卫生纸'), 12, '没说上厕所不扣纸');
  const mf = path.join(root2, '共享', '家', '动静-fish.jsonl');
  assert.ok(!fs.existsSync(mf) || !moments(root2, 'fish').some((m) => m.kind === 'toilet'), '没说就不算上');

  const root3 = fresh();
  loadBathroom(root3, O());
  goTo(root3, 'fish', 'fishRoom', { now: T0, auto: true });
  const up = goMaybeToilet(root3, 'fish', 'bath', { why: '上厕所', now: T0 + 60e3, skewMs: 0 });
  assert.match(up.toiletText, /二楼马桶间/);
  assert.equal(readWhere(root3, 'fish').spot, '马桶间');

  for (const file of ['src/mcp-snowluma-safe.js', 'sister/qq-mcp.mjs']) {
    const src = fs.readFileSync(new URL(`../${file}`, import.meta.url), 'utf8');
    assert.match(src, /const r = goMaybeToilet\(root, (?:'(fish|sister)'|WHO), String\(room \|\| ''\), \{ minutes, why: text \}\)/, `${file} 的 go 接上`);
    assert.match(src, /r\.toiletText \|\|/, `${file} 回话用上厕所那句`);
  }
  ok('走进卫生间说了去上厕所：真上一次（扣纸和洗手液、身体记上、占 4 分钟），没说就只是走过去；两边 go 都接上');
}

{
  const root = fresh();
  const pill = useItem(root, 'fish', { name: '布洛芬', note: '肚子疼' }, O());
  assert.match(pill.text, /布洛芬 1 片/);
  assert.match(pill.text, /储物间的药箱/);
  assert.equal(qtyOf(root, '布洛芬'), 19);
  assert.match(useItem(root, 'sister', { name: '暖水袋' }, O()).text, /用了暖水袋/);
  assert.equal(qtyOf(root, '暖水袋'), 2, '用具不会少');
  assert.match(useItem(root, 'fish', { name: '卫生巾' }, O()).text, /卫生巾（日用） 1 片/);
  assert.equal(useItem(root, 'fish', { name: '金疮药' }, O()).ok, false);
  assert.equal(useItem(root, 'fish', {}, O()).ok, false);
  ok('用一样东西：吃药按片扣、用具不少、没有的照实说');
}

{
  const root = fresh();
  const s = loadBathroom(root, O());
  s.items.find((it) => it.name === '沐浴露').qty = 20;
  for (const it of s.items) if (it.name === '洗发水') it.qty = 0; // 三处都空了（浴缸边、两间淋浴房）
  fs.writeFileSync(_internals.stateFile(root), JSON.stringify(s));
  const r = bath(root, 'fish', { hair: true }, O());
  assert.match(r.text, /沐浴露快用完了/);
  assert.match(r.text, /action="add"/);
  assert.ok(!/用了：.*洗发水/.test(r.text), '没有的不算用了');
  assert.match(r.text, /洗发水用完了/, '空了说用完了，不说家里没有');
  assert.match(bathroomLook(root, 'fish', T0, O()), /洗发水 0 毫升（用完了）/);
  const add = addItems(root, 'fish', [{ name: '洗发水', qty: 750, unit: '毫升' }, { name: '薄荷漱口水', qty: 500, unit: '毫升' }, { name: '头绳' }], O());
  assert.ok(add.ok);
  assert.equal(qtyOf(root, '洗发水'), 750, '同样的并进去');
  assert.equal(loadBathroom(root, O()).items.find((it) => it.name === '薄荷漱口水').place, 'wcSink', '按名字猜位置');
  assert.equal(addItems(root, 'fish', [{}], O()).ok, false);
  assert.match(discard(root, 'fish', { name: '薄荷漱口水', qty: 100 }, O()).text, /还剩 400/);
  assert.match(discard(root, 'fish', { name: '薄荷漱口水' }, O()).text, /拿走了/);
  assert.equal(discard(root, 'fish', { name: '没这个' }, O()).ok, false);
  ok('快用完 / 用完照实说；添（同样的并进去、猜位置）、扔（一部分 / 整样）');
}

{
  const root = fresh();
  const L0 = bathroomLook(root, 'fish', T0, O());
  assert.match(L0, /洗澡：在家里还没有过/);
  assert.match(L0, /【一楼卫生间】/);
  assert.match(L0, /【浴室】/);
  assert.match(L0, /牙刷（你的）/);
  assert.match(L0, /牙刷（姐姐的）/);
  assert.match(hygieneLine(root, 'fish', T0, O()).text, /还没在家里洗过澡/);
  bath(root, 'fish', { hair: true }, O());
  assert.match(bathroomLook(root, 'fish', T0, O()), /洗澡 今天 12:00（泡澡）/);
  assert.match(bathroomLook(root, 'sister', T0 + 60e3, O(T0 + 60e3)), /有人：妹妹在里面/);
  assert.equal(hygieneLine(root, 'fish', T0, O()).text, '', '今天洗过不提');
  assert.equal(hygieneLine(root, 'fish', T0 + DAY, O(T0 + DAY)).text, '', '隔一天不提');
  assert.match(hygieneLine(root, 'fish', T0 + 3 * DAY, O(T0 + 3 * DAY)).text, /离你上次洗澡 3 天了/);
  assert.match(hygieneLine(root, 'sister', T0 + 60e3, O(T0 + 60e3)).text, /妹妹在浴室泡澡/);
  assert.equal(agoText(T0 - DAY, T0), '昨天 12:00');
  ok('看：上次洗澡、谁的东西、谁在浴室；叫醒只在没洗过或两天以上才提');
}

{
  const root = fresh();
  loadBathroom(root, O());
  const stuff = roomNow(root, 'bath', T0, 'fish').stuff.join(' ');
  assert.match(stuff, /沐浴露/, '浴室「现在这儿放着」');
  const hl = homeLine(root, 'fish', T0, null);
  assert.match(hl.text, /还没在家里洗过澡/, '叫醒那段接上了');
  assert.match(hl.sig, /never/);
  const snap = bathroomSnapshot(root, T0, O());
  assert.ok(snap.places.some((p) => p.id === 'medBox' && p.items.some((it) => it.name === '布洛芬')));
  assert.equal(typeof bathroomAction(root, 'fish', { action: 'look' }, O()), 'string');
  assert.match(bathroomAction(root, 'fish', { action: 'bath', how: 'shower' }, O()), /冲 10 分钟/);
  assert.match(bathroomAction(root, 'sister', { action: 'use', name: '创可贴' }, O()), /创可贴/);
  ok('接上：屋里放着什么、叫醒那段、控制台数据、工具分派');
}

// 2026-11-08 一楼淋浴、二楼三分离、洗衣间
{
  const root = fresh();
  const here = (who, room) => goTo(root, who, room, { now: T0, auto: true });
  const q = (place, name) => loadBathroom(root, O()).items.find((it) => it.place === place && it.name === name)?.qty;
  here('fish', 'fishRoom');
  assert.match(toilet(root, 'fish', O()).text, /顺手洗手/);
  assert.equal(readWhere(root, 'fish').room, 'bath', '在楼上就用楼上的马桶');
  assert.equal(readWhere(root, 'fish').spot, '马桶间');
  assert.equal(q('bathPaper', '卫生纸'), 11.97);
  assert.equal(q('wcPaper', '卫生纸'), 12, '楼下的纸不动');
  here('sister', 'kitchen');
  assert.ok(bath(root, 'sister', { how: 'shower', hair: true }, O()).ok);
  assert.equal(readWhere(root, 'sister').room, 'wc', '在楼下冲澡就用一楼淋浴间');
  assert.match(readWhere(root, 'sister').text, /澡/, '身体影子靠这个认');
  assert.equal(q('wcShower', '沐浴露'), 485);
  assert.equal(q('tubShelf', '沐浴露'), 750);
  assert.ok(bath(root, 'fish', { how: 'soak' }, O()).ok, '两边分开，互不耽误');
  assert.equal(bath(root, 'fish', { how: 'soak', where: '一楼' }, O(T0 + 120 * 60e3)).ok, false, '一楼没浴缸');
  const shut = bath(root, 'fish', { how: 'shower', where: '一楼' }, O(T0 + 60e3));
  assert.equal(shut.ok, false);
  assert.match(shut.text, /一楼淋浴间里有人/);
  // 湿区有人，马桶间和洗手台照常用
  here('sister', 'corridor');
  assert.ok(toilet(root, 'sister', O(T0 + 60e3)).ok);
  assert.match(brush(root, 'sister', O(T0 + 60e3)).text, /楼上这支/, '用楼上的牙刷');
  ok('一楼能冲澡、二楼三分离：就近、各用各的东西、一个洗澡不耽误另一个');
}

{
  const root = fresh();
  const s = loadBathroom(root, O());
  delete s.seed2At;
  s.items = s.items.filter((it) => !_internals.SEED2.some(([, , , , p]) => p === it.place));
  s.items.find((it) => it.name === '沐浴露').qty = 99;
  fs.writeFileSync(_internals.stateFile(root), JSON.stringify(s));
  const after = loadBathroom(root, O());
  assert.equal(after.items.find((it) => it.place === 'tubShelf' && it.name === '沐浴露').qty, 99, '老家当不动');
  assert.ok(after.items.some((it) => it.place === 'bathPaper' && it.name === '卫生纸'), '新地方补上了');
  const n0 = after.items.length;
  assert.equal(loadBathroom(root, O()).items.length, n0, '只补一次');
  for (const [name, , , , place] of _internals.SEED2) assert.ok(PLACES[place], `${name} 的位置存在`);
  ok('已经住进来的只给新地方补一次，她们的东西不动');
}

{
  const root = fresh();
  const M = 60e3;
  assert.equal(laundry(root, 'fish', { step: 'dry' }, O()).ok, false);
  assert.match(laundry(root, 'fish', { what: '床单' }, O()).text, /床单放进1 号洗衣机/);
  assert.equal(qtyOf(root, '洗衣液'), 2960);
  assert.equal(readWhere(root, 'fish').room, 'laundry');
  assert.match(laundry(root, 'fish', { step: 'dry' }, O(T0 + 10 * M)).text, /还没洗好/);
  assert.match(laundry(root, 'sister', { what: '毛衣' }, O()).text, /2 号洗衣机/);
  assert.match(laundry(root, 'sister', { what: '外套' }, O()).text, /3 号洗衣机/);
  assert.match(laundry(root, 'fish', { what: '袜子' }, O()).text, /三台洗衣机都占着/);
  assert.match(laundry(root, 'fish', { step: 'dry' }, O(T0 + 41 * M)).text, /床单放进1 号烘干机/);
  assert.equal(qtyOf(root, '烘干纸'), 39);
  assert.match(laundry(root, 'sister', { step: 'hang' }, O(T0 + 41 * M)).text, /毛衣晾到晾衣区一号杆上/);
  assert.match(bathroomLook(root, 'fish', T0 + 42 * M, O(T0 + 42 * M)), /【洗衣】.*你的床单，在烘/);
  assert.match(laundry(root, 'fish', { step: 'collect' }, O(T0 + 50 * M)).text, /还没干/);
  assert.match(laundry(root, 'fish', { step: 'collect' }, O(T0 + 400 * M + 41 * M)).text, /收好了：床单、毛衣/);
  assert.match(bathroomAction(root, 'fish', { action: 'laundry', step: 'wash', what: '枕套' }, O(T0 + 500 * M)), /枕套/);
  assert.equal(laundry(root, 'fish', { step: '乱写' }, O()).ok, false);
  ok('洗衣：三台洗衣机、两台烘干机、晾衣区，洗好要自己拿去烘或晾，再收');
}

// ── 2026-11-29 半路停下：洗澡撂下牌子撤掉、停洗衣机 / 烘干机、没干的收回来 ─────────────
{
  const root = fresh(), M = 60e3;
  const sign = () => loadBathroom(root, O()).busy.bath;
  bath(root, 'fish', { how: 'soak', hair: true, minutes: 30 }, O());
  assert.ok(sign()?.id, '牌子带着这一回澡的 id');
  const cut = stopText(root, 'fish', { now: T0 + 5 * M });
  assert.match(cut, /撂下了泡澡/);
  assert.match(cut, /不算洗过澡/);
  assert.match(cut, /头也没洗成/);
  assert.equal(sign(), undefined, '撂下了牌子就撤掉');
  const last = loadBathroom(root, O()).last.fish;
  assert.equal(last.bath, undefined, '泡了五分钟（不到三成）不算洗过');
  assert.equal(last.hair, undefined);
  assert.ok(bath(root, 'sister', { how: 'soak' }, O(T0 + 6 * M)).ok, '姐姐不用等到原来的钟点');
  assert.match(readBathroomLog(root, 5).map((r) => r.text).join(' '), /泡了5 分钟就出来了/);
  ok('洗澡撂下（home stop）：牌子撤掉，泡了不到三成不算洗过澡、洗过头，别人马上能进');
}

{
  const root = fresh(), M = 60e3;
  bath(root, 'fish', { how: 'shower', hair: true, minutes: 20 }, O());
  const gel = qtyOf(root, '沐浴露');
  const r = bath(root, 'fish', { how: 'shower', note: '先不洗了' }, O(T0 + 12 * M));
  assert.ok(r.ok);
  assert.match(r.text, /撂下了冲澡/);
  assert.match(r.text, /算洗过了/);
  assert.match(r.text, /home action="stop"/);
  assert.equal(qtyOf(root, '沐浴露'), gel, '没再放一缸水、没再扣东西');
  const s = loadBathroom(root, O());
  assert.equal(s.busy.bath, undefined, '牌子撤了');
  assert.equal(s.last.fish.bath.at, T0, '洗了六成算洗过');
  assert.equal(s.last.fish.hair.at, T0, '过了一半头也算洗了');
  assert.ok(!settleWhere(root, 'fish', T0 + 12 * M)?.queue?.length, '没再排一缸');
  assert.match(bath(root, 'sister', { how: 'shower' }, O()).text, /得 10 分钟.*home action="stop"/, '提示撂下用 home stop，不再叫她 text 写「先不泡了」');
  ok('bathroom bath 的 text 写「先不洗了」且正洗着：直接撂下，不再排一缸；提示改成 home action="stop"');
}

{
  const root = fresh(), M = 60e3;
  goTo(root, 'fish', 'kitchen', { now: T0, busy: 30, busyWhat: '做饭' });
  const gel0 = qtyOf(root, '沐浴露') ?? 750;
  const r = bath(root, 'fish', { how: 'soak' }, O(T0 + M));
  assert.ok(r.ok);
  assert.ok(settleWhere(root, 'fish', T0 + M).queue?.length === 1, '澡排在做饭后头');
  assert.ok(qtyOf(root, '沐浴露') < gel0);
  const again = bath(root, 'fish', { how: 'soak', note: '先不泡了' }, O(T0 + 2 * M));
  assert.equal(again.ok, false);
  assert.match(again.text, /还排在「做饭」后头/);
  assert.equal(settleWhere(root, 'fish', T0 + 2 * M).queue.length, 1, '没再排一缸');
  const cut = stopText(root, 'fish', { now: T0 + 3 * M });
  assert.match(cut, /澡还没开始泡就不泡了/);
  const s = loadBathroom(root, O());
  assert.equal(s.busy.bath, undefined, '排着没开始的澡，牌子删掉');
  assert.equal(qtyOf(root, '沐浴露'), 750, '拿出来的沐浴露放回去');
  assert.equal(s.last.fish.bath, undefined, '不算洗过');
  ok('排在后头还没开始的澡被撂下：牌子删掉、东西放回去、不算洗过');
}

{
  const root = fresh(), M = 60e3;
  bath(root, 'fish', { how: 'soak' }, O());
  const kept = loadBathroom(root, O()).busy.bath;
  goTo(root, 'fish', 'kitchen', { now: T0 + M, force: true, busy: 20, busyWhat: '做饭' }); // 被抱去厨房
  assert.equal(loadBathroom(root, O()).busy.bath, undefined, '被抱走也撤牌子');
  const s = loadBathroom(root, O());
  s.busy.bath = kept; // 假装收尾没撤掉（比如别的进程没登记 onStop）
  fs.writeFileSync(_internals.stateFile(root), JSON.stringify(s));
  assert.ok(bath(root, 'sister', { how: 'soak' }, O(T0 + 2 * M)).ok, '牌子上的人手上已经是别的事了：当牌子撤了');
  assert.doesNotMatch(bathroomLook(root, 'sister', T0 + 2 * M, O(T0 + 2 * M)), /妹妹在里面/);
  ok('读牌子兜底：牌子上的人 where.busy 已经不是这回澡，就当撤了');
}

{
  const root = fresh(), M = 60e3;
  for (const who of ['fish', 'sister']) {
    const dir = path.join(root, 'works', who, '衣柜');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '衣柜.json'), JSON.stringify({ items: [{ name: '米白羊羔绒外套' }, { name: '老大送的夹克' }], wearing: { name: '米白羊羔绒外套', at: T0 } }));
    fs.writeFileSync(path.join(dir, '抽屉.json'), JSON.stringify({ v: 2, items: [{ name: '内衣', qty: 2 }, { name: '内裤', qty: 3 }, { name: '袜子', qty: 3 }] }));
  }
  _setWorksOf((who) => path.join(root, 'works', who));
  const SUN = { sunny: true, isDay: true, rain: false, humidity: 50, tempC: 18, windLevel: 2, cloudPct: 10 };
  const W = (now, weather = SUN) => ({ now, skewMs: 0, weather });
  const L = () => loadBathroom(root, O()).laundry;

  // 洗衣机洗了不到一半就停：湿着、还算脏，机器空出来，重洗
  assert.match(laundry(root, 'fish', { what: '老大送的夹克', minutes: 40 }, W(T0)).text, /1 号洗衣机/);
  assert.match(wearBlock(root, 'fish', '老大送的夹克', T0), /穿不了/);
  assert.equal(laundry(root, 'fish', { step: 'stop' }, W(T0 + 10 * M)).ok, true);
  assert.equal(L().washers[0], null, '停了机器空出来');
  assert.equal(L().basket[0].washed, false);
  assert.match(wearBlock(root, 'fish', '老大送的夹克', T0 + 10 * M), /穿不了/, '湿着、没洗干净，还是穿不了');
  assert.match(laundry(root, 'fish', { step: 'hang' }, W(T0 + 11 * M)).text, /还没洗干净.*step="wash"/, '没洗干净的不能拿去晾');
  assert.match(bathroomLook(root, 'fish', T0 + 11 * M, W(T0 + 11 * M)), /洗衣篮：你的老大送的夹克，洗到一半停下的/);
  assert.match(laundry(root, 'fish', {}, W(T0 + 12 * M)).text, /洗衣篮里湿着的老大送的夹克重新放进1 号洗衣机从头洗/);
  assert.equal(L().basket.length, 0);
  assert.equal(L().washers[0].pieces[0].outer, '老大送的夹克', '这一桶的衣服跟着走');

  // 过了一半再停：算洗过、湿着，能拿去烘；烘到一半再停：半干，拿去晾；晾着没干收回来：湿的，进洗衣篮，穿不了；再晾干了收回来才能穿
  const st = laundry(root, 'fish', { step: 'stop', what: '1 号洗衣机' }, W(T0 + 40 * M));
  assert.match(st.text, /算洗过了/);
  assert.equal(L().basket[0].washed, true);
  assert.match(laundry(root, 'fish', { step: 'dry' }, W(T0 + 41 * M)).text, /从洗衣篮里拿的.*1 号烘干机/);
  assert.equal(L().basket.length, 0);
  assert.equal(laundry(root, 'sister', { step: 'stop' }, W(T0 + 50 * M)).ok, false, '姐姐没开着机器，不写 what 不停妹妹的');
  const ds = laundry(root, 'fish', { step: 'stop', what: '烘干机' }, W(T0 + 66 * M));
  assert.match(ds.text, /1 号烘干机停了.*半干/);
  assert.equal(L().dryers[0], null);
  assert.ok(Math.abs(L().basket[0].dry - 0.5) < 0.01, '烘了一半就是半干');
  const hang = laundry(root, 'fish', { step: 'hang' }, W(T0 + 67 * M));
  assert.match(hang.text, /已经半干/);
  const line = L().line[0], full = line.fullMs;
  assert.ok(Math.abs((line.until - (T0 + 67 * M)) - full / 2) < 6 * M, '半干的再晾一半的时间');
  assert.match(laundry(root, 'fish', { step: 'collect' }, W(T0 + 70 * M)).text, /还没干.*「全部」/, '不写 what 只收干了的，提示能抢收');
  const wet = laundry(root, 'fish', { step: 'collect', what: '全部' }, W(T0 + 70 * M));
  assert.ok(wet.ok);
  assert.match(wet.text, /没干的也收回来了：老大送的夹克（半干）/);
  assert.match(wet.text, /不能放回衣柜穿/);
  assert.equal(L().line.length, 0);
  assert.match(wearBlock(root, 'fish', '老大送的夹克', T0 + 70 * M), /穿不了/, '没干的收回来还是穿不了');
  assert.match(laundry(root, 'fish', { step: 'hang', what: '夹克' }, W(T0 + 71 * M)).text, /从洗衣篮里拿的/);
  assert.match(laundry(root, 'fish', { step: 'collect' }, W(T0 + 10 * 60 * M)).text, /收好了：老大送的夹克/);
  assert.equal(wearBlock(root, 'fish', '老大送的夹克', T0 + 10 * 60 * M), '', '干透收回来才能穿');
  ok('洗衣半路停：洗衣机不到一半湿着还脏可重洗、过半算洗过；烘干机停了半干；没干的收进洗衣篮，干透收回来以前都穿不了');
}

{
  const root = fresh(), M = 60e3, H = 60 * M;
  const SUN = { sunny: true, isDay: true, rain: false, humidity: 50, tempC: 18, windLevel: 2, cloudPct: 10 };
  const RAIN = { ...SUN, sunny: false, rain: true, cloudPct: 100, humidity: 90 };
  laundry(root, 'sister', { what: '床单' }, { now: T0, skewMs: 0, weather: SUN });
  assert.match(laundry(root, 'sister', { step: 'roof', spot: 'roofEast' }, { now: T0 + 41 * M, skewMs: 0, weather: SUN }).text, /床单搭到天台东边/);
  const grab = laundry(root, 'sister', { step: 'collect', what: '外头' }, { now: T0 + 41 * M + H, skewMs: 0, weather: RAIN });
  assert.ok(grab.ok);
  assert.match(grab.text, /床单（淋湿了）/);
  assert.match(grab.text, /抢着收回来/);
  const s = loadBathroom(root, O());
  assert.equal(s.laundry.roof.length, 0);
  assert.equal(s.laundry.basket[0].rained, true);
  assert.equal(laundry(root, 'sister', { step: 'roof' }, { now: T0 + 3 * H, skewMs: 0, weather: RAIN }).ok, false, '下着雨晒不了');
  assert.match(laundry(root, 'sister', { step: 'dry', what: '床单' }, { now: T0 + 3 * H, skewMs: 0, weather: RAIN }).text, /从洗衣篮里拿的.*烘干机/, '淋湿的拿去烘');
  // 湿着在洗衣篮里放久了会馊
  laundry(root, 'fish', { what: '枕套' }, { now: T0, skewMs: 0, weather: SUN });
  laundry(root, 'fish', { step: 'stop', what: '枕套' }, { now: T0 + 30 * M, skewMs: 0, weather: SUN });
  assert.match(laundry(root, 'fish', { step: 'hang', what: '枕套' }, { now: T0 + 30 * M + 7 * H, skewMs: 0, weather: SUN }).text, /闷出馊味/);
  assert.match(laundry(root, 'fish', { step: 'stop' }, { now: T0 + 8 * H, skewMs: 0, weather: SUN }).text, /没在转|你没有开着/);
  // 洗了不到三成就撂下：换上的贴身衣物换回去（上面那组已经把衣柜指到临时目录）
  const r2 = fresh();
  for (const who of ['fish', 'sister']) {
    const dir = path.join(r2, 'works', who, '衣柜');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '衣柜.json'), JSON.stringify({ items: [], wearing: null }));
    fs.writeFileSync(path.join(dir, '抽屉.json'), JSON.stringify({ v: 2, items: [{ name: '内衣', qty: 3 }, { name: '内裤', qty: 3 }, { name: '袜子', qty: 3 }] }));
  }
  _setWorksOf((who) => path.join(r2, 'works', who));
  const dirty = (now) => Number(loadClothes(r2, now).fish.drawer['内裤']?.dirty) || 0;
  const d0 = (() => { loadClothes(r2, T0); return 0; })();
  assert.match(bath(r2, 'fish', { how: 'shower', minutes: 10 }, O()).text, /换了干净的/);
  assert.equal(dirty(T0), d0 + 1);
  stopText(r2, 'fish', { now: T0 + M });
  assert.equal(dirty(T0 + M), d0, '没洗成，换下来的那条不算进脏衣篓');
  ok('天台下雨抢收：收回来淋湿的进洗衣篮，能拿去烘；湿着放久了会馊；没在转的不用停');
}

{
  assert.deepEqual(physioFromMoment({ kind: 'toilet' }), [{ type: 'pee' }]);
  assert.deepEqual(physioFromMoment({ kind: 'bath' })[0], { type: 'activity', kind: 'bath' });
  const s = { water: { bladder: 200 }, count: {} };
  URINARY.onEvent(s, { type: 'pee' });
  assert.equal(s.water.bladder, 20, '上完厕所膀胱空了');
  const s2 = { water: { bladder: 30 }, count: {} };
  URINARY.onEvent(s2, { type: 'pee' });
  assert.equal(s2.water.bladder, 30, '没什么可尿不算');
  ok('身体影子：上厕所清膀胱，泡澡算一件事');
}

{
  assert.equal(guessKind('布洛芬缓释胶囊'), '药');
  assert.equal(guessKind('沐浴露'), '洗护');
  assert.equal(guessKind('牙刷'), '用具');
  assert.equal(defaultPlace('洗护', '洗发水'), 'tubShelf');
  assert.equal(defaultPlace('药', '感冒药'), 'medBox');
  assert.equal(resolvePlace('药箱'), 'medBox');
  assert.equal(resolvePlace('浴缸边'), 'tubShelf');
  assert.equal(resolvePlace('火星'), '');
  assert.equal(useAmountOf({ name: '布洛芬', unit: '片' }), 1);
  assert.equal(useAmountOf({ name: '某种乳液', unit: '毫升' }), 5);
  ok('猜种类、猜位置、用量');
}

{
  const ROOT = new URL('..', import.meta.url);
  const read = (f) => fs.readFileSync(new URL(f, ROOT), 'utf8');
  assert.equal(BATHROOM_TOOL.name, 'bathroom');
  for (const [file, who] of [['src/mcp-snowluma-safe.js', 'fish'], ['sister/qq-mcp.mjs', 'sister']]) {
    const src = read(file);
    assert.match(src, /import \{ BATHROOM_TOOL, bathroomAction(?:, goMaybeToilet)? \} from '\.\.\/src\/bathroom\.js';/, `${file} 引入`);
    assert.match(src, /server\.tool\(\s*BATHROOM_TOOL\.name,\s*BATHROOM_TOOL\.description/, `${file} 挂了工具`);
    assert.match(src, new RegExp(`bathroomAction\\([^,]+(?:\\([^)]*\\))?, ${who === 'sister' ? "(?:'sister'|WHO)" : `'${who}'`}, args\\)`), `${file} 用的是 ${who}`);
  }
  assert.match(read('sister/sister.mjs'), /import '\.\.\/src\/bathroom\.js';/, '姐姐叫醒那段接上');
  assert.match(read('src/bridge.js'), /snap\.bathroom = bathroomSnapshot/, '妹妹桥接接上、控制台有数据');
  const html = read('public/home.html');
  assert.match(html, /id="bathroomCard"/);
  assert.match(html, /function renderBathroom\(\)/);
  assert.ok(!html.includes('innerHTML'), 'home.html 不用 innerHTML');
  ok('接线：两个工具服务都挂了 bathroom（姐妹同步），控制台有这一块');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 组`);
