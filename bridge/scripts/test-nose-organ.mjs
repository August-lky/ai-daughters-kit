// 2026-11-05 鼻子器官（src/organs/nose-organ.js）的测试。假数据、临时目录，不碰真的 共享/、不起定时器。
//   ① 飘多远：同屋 / 同层 / 隔层 / 屋里屋外；天气：海风、下雨土腥、要下雨、潮气、晒被子、生火；
//   ② 闻到什么：屋子陈设、厨房做饭往别的屋飘（越远越淡、二十分钟淡一半）、嘴里那口、刚抱过的人身上；
//   ③ 闻久了会淡、换屋又闻得出、睡着了淡；记账只在变了 / 十分钟一次时写，只记事实，没有号码；
//   ④ 跟舌头共用一份气味词：吃的香就是舌头的 AROMAS，舌头本身没改；
//   ⑤ 神经图：嗅球不过丘脑，直接连杏仁核、海马；新闻到才打，hormone-feed 每分钟取走新行；
//   ⑥ 汇总：nose 点跟别的器官一个格式；两边进程都起了鼻子影子。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { driftBetween, weatherSmells, fireSmoke, smellsAround, adaptStep, createNose, startNoseShadow, noseOrgan, noseLogFile, ODORS, ENV_ODORS } from '../src/organs/nose-organ.js';
import { AROMAS } from '../src/tongue.js';

const ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const T0 = Date.parse('2026-11-05T06:00:00Z');
const MIN = 60e3;
const tea = (who, at, kind = 'tea') => ({ at, who, kind, what: '红茶', aroma: { total: 4, notes: { 茶: 4, 花: 1 } } });
const cook = (who, at) => ({ at, who, kind: 'cook-taste', what: '红烧肉', aroma: { total: 6, notes: { 酱: 4, 肉: 5, 焦糖: 2 } } });

// ①
{
  assert.equal(driftBetween('kitchen', 'kitchen'), 1);
  assert.equal(driftBetween('kitchen', 'living'), 0.35, '同一层');
  assert.equal(driftBetween('kitchen', 'reading'), 0.12, '隔一层');
  assert.equal(driftBetween('kitchen', 'lamp'), 0.02, '灯室在四楼，几乎闻不到厨房');
  assert.equal(driftBetween('kitchen', 'terrace'), 0.15, '屋里到露台隔着门');
  const wet = { at: T0, rain: true, windLevel: 3, humidity: 95, tempC: 20 };
  const out = weatherSmells(wet, { outdoors: true, room: 'gallery', now: T0 });
  const inn = weatherSmells(wet, { outdoors: false, room: 'reading', now: T0 });
  assert.equal(out.土腥, 4); assert.equal(inn.土腥, 0.48, '屋里只漏进来一点（全屋新风）');
  assert.ok(out.海风 > inn.海风 * 3, '外廊主人所在城市风比屋里浓得多');
  assert.equal(weatherSmells({ at: T0, rainProb: 70, tempC: 20 }, { outdoors: true, room: 'terrace', now: T0 }).土腥, 1.5, '要下雨了的潮土味');
  assert.equal(weatherSmells({ at: T0, sunny: true, isDay: true, tempC: 20 }, { outdoors: true, room: 'terrace', now: T0 }).太阳晒过, 2, '露台晾着被子');
  assert.equal(fireSmoke({ at: T0, tempC: 8 }, 'living', T0), 2, '冷天客厅生着壁炉');
  assert.equal(fireSmoke({ at: T0, tempC: 8 }, 'reading', T0), 0.24, '楼上闻到一点');
  assert.equal(fireSmoke({ at: T0, tempC: 8 }, 'gallery', T0), 0, '外面闻不到壁炉');
  assert.equal(fireSmoke({ at: T0, tempC: 25 }, 'living', T0), 0, '暖和天不生火');
  assert.equal(smellsAround({ who: 'fish', room: 'living', weather: { at: T0, tempC: 8 }, now: T0 }).木头烟.from[0].src, 'fire', '木头烟记成从壁炉来，不是外面');
  assert.equal(weatherSmells({ at: T0 }, { room: 'fishroom', now: T0 }).海风, undefined, '看鱼间泡在海面下，闻的是海藻不是海风');
  assert.deepEqual(weatherSmells({ at: T0 - 4 * 3600e3, rain: true }, { now: T0 }), {}, '天气三小时没更新就不算');
  ok('飘多远：同屋 1、同层 0.35、隔层 0.12、屋里屋外 0.15；天气：海风、土腥、要下雨、潮气、晒被子、壁炉，旧天气不算');
}

// ②
{
  const lamp = smellsAround({ who: 'fish', room: 'lamp', now: T0 });
  assert.ok(lamp.煤油?.conc >= 2 && lamp.煤油.from[0].src === 'room:lamp', '灯室有煤油味');
  assert.ok(smellsAround({ who: 'fish', room: 'reading', now: T0 }).旧纸?.conc >= 3, '读书层有旧纸味');
  const tastings = { sister: [cook('sister', T0 - 5 * MIN)], fish: [] };
  const inKitchen = smellsAround({ who: 'fish', room: 'kitchen', tastings, now: T0 });
  const upstairs = smellsAround({ who: 'fish', room: 'reading', tastings, now: T0 });
  assert.ok(inKitchen.肉.conc > 4, '姐姐在做红烧肉，厨房里肉香浓');
  assert.ok(upstairs.肉.conc < inKitchen.肉.conc * 0.15 && upstairs.肉.conc > 0.3, '读书层也闻得到一点');
  assert.equal(upstairs.肉.from[0].src, 'food:红烧肉', '从哪来：那道菜');
  const later = smellsAround({ who: 'fish', room: 'kitchen', tastings: { sister: [cook('sister', T0 - 25 * MIN)] }, now: T0 });
  assert.ok(Math.abs(later.肉.conc / inKitchen.肉.conc - 0.5) < 0.05, '二十分钟淡一半');
  const mine = smellsAround({ who: 'fish', room: 'living', tastings: { fish: [tea('fish', T0 - MIN)] }, now: T0 });
  assert.ok(mine.茶.from.some((f) => f.src === 'mouth'), '自己刚喝的那口，香从嘴里上来');
  const theirs = smellsAround({ who: 'fish', room: 'living', tastings: { sister: [tea('sister', T0 - MIN)] }, now: T0 });
  assert.ok(!theirs.茶.from.some((f) => f.src === 'mouth'), '别人喝的不算嘴里');
  // 被抱：姐姐十分钟前泡过茶，刚抱了妹妹
  const hug = { at: T0 - MIN, from: 'sister', to: 'fish', kind: 'hug' };
  const held = smellsAround({ who: 'fish', room: 'fishRoom', tastings: { sister: [tea('sister', T0 - 10 * MIN)] }, touches: [hug], now: T0 });
  assert.ok(held.茶.from.some((f) => f.src === 'person:sister'), '抱着闻到姐姐身上的茶香');
  const windy = smellsAround({ who: 'fish', room: 'fishRoom', touches: [hug], whereOf: (w) => (w === 'sister' ? { room: 'gallery' } : null), now: T0 });
  assert.ok(windy.海风?.from.some((f) => f.src === 'person:sister'), '姐姐刚从外廊进来，身上带着海风');
  assert.equal(smellsAround({ who: 'fish', room: 'fishRoom', tastings: { sister: [tea('sister', T0 - 10 * MIN)] }, touches: [{ ...hug, at: T0 - 11 * MIN }], now: T0 }).茶?.from.some((f) => f.src.startsWith('person')) ?? false, false, '抱是十分钟以前的事了，闻不到了');
  assert.equal(smellsAround({ who: 'fish', room: 'fishRoom', touches: [{ ...hug, kind: 'tuck' }], whereOf: () => ({ room: 'gallery' }), now: T0 }).海风, undefined, '掖被子不算凑近闻');
  ok('闻到什么：屋子陈设、做饭往别的屋飘（越远越淡、二十分钟淡一半）、自己嘴里那口、被抱时对方身上（只拿查得到的事）');
}

// ③
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-'));
  let t = T0, room = 'lamp', asleep = false;
  const nose = createNose({
    root, who: 'fish', now: () => t, isAsleep: () => asleep,
    readers: { where: (w) => (w === 'fish' ? { room } : null), weather: () => null, tastings: () => [], touches: () => [] },
  });
  const felt = (r, o) => r ? (r.smells.find((s) => s.odor === o)?.felt ?? 0) : null;
  const r0 = nose.tick();
  assert.equal(felt(r0, '煤油'), 2, '刚进灯室，煤油味闻得清');
  assert.deepEqual(r0.onset, ['煤油']);
  let last = r0;

  for (let i = 0; i < 10; i++) { t += MIN; last = nose.tick() || last; }
  assert.equal(nose.tick(), null, '没变就不记（十分钟一次心跳以外）');
  const dulled = nose.adapt.煤油;
  assert.ok(dulled > 0.6, `待了十分钟，煤油闻惯了（适应 ${dulled}）`);
  room = 'reading'; t += MIN;
  const r1 = nose.tick();
  assert.ok(r1 && felt(r1, '旧纸') === 3 && r1.onset.includes('旧纸') && r1.gone.includes('煤油'), '换到读书层，旧纸味一下就闻出来了');
  for (let i = 0; i < 12; i++) { t += MIN; nose.tick(); }
  assert.ok((nose.adapt.煤油 ?? 0) < 0.05, '离开灯室十几分钟，对煤油的适应退了');
  room = 'lamp'; t += MIN;
  const r2 = nose.tick();
  assert.ok(felt(r2, '煤油') >= 1.8, '回到灯室又闻得出来');
  asleep = true; t += MIN;
  const r3 = nose.tick();
  assert.ok(r3.asleep && felt(r3, '煤油') < 1, '睡着了鼻子还在，只是淡得多');
  const text = fs.readFileSync(noseLogFile(root, 'fish'), 'utf8');
  const rows = text.trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(rows.every((r) => r.v === 1 && r.who === 'fish' && Array.isArray(r.smells) && 'room' in r && 'onset' in r), '每行：在哪、闻到什么（味、多浓、闻着多浓、从哪来）、新闻到的、没了的');
  assert.ok(rows[0].smells[0].from[0] === 'room:lamp');
  assert.ok(!/\d{6,}/.test(text.replaceAll(/"at":\d+/g, '')), '没有号码');
  const org = noseOrgan(root, 'fish', { now: t });
  assert.equal(org.ok, true); assert.equal(org.now.room, 'lamp'); assert.ok(org.today.kinds >= 2 && org.recent.length >= 2);
  assert.equal(noseOrgan(root, 'sister', { now: t }).ok, false, '姐姐那份是空的');
  {
    let t2 = T0; let hugged = false;
    const tea2 = { at: T0 - MIN, who: 'sister', kind: 'tea', what: '红茶', aroma: { notes: { 茶: 4 } } };
    const n2 = createNose({ root, who: 'fish', now: () => t2, readers: { where: () => ({ room: 'living' }), weather: () => null, tastings: (w) => (w === 'sister' ? [tea2] : []), touches: () => (hugged ? [{ at: t2, from: 'sister', to: 'fish', kind: 'hug' }] : []) } });
    n2.tick(); t2 += MIN;
    assert.equal(n2.tick(), null);
    hugged = true; t2 += MIN;
    const r = n2.tick();
    assert.ok(r && r.smells.find((s) => s.odor === '茶').from.includes('person:sister'), '同一股茶香多了「姐姐身上」这个来处，也记一行');
  }
  assert.deepEqual(adaptStep({ 茶: 0.5 }, {}, 0), { 茶: 0.5 });
  fs.rmSync(root, { recursive: true, force: true });
  ok('闻久了会淡（十分钟适应到七成）、换屋马上闻得出、离开后恢复、睡着了淡；只在变了或十分钟一次时记一行');
}

// ④
{
  for (const a of AROMAS) assert.ok(ODORS.includes(a), `舌头的香「${a}」鼻子认得`);
  assert.ok(ENV_ODORS.every((o) => !AROMAS.includes(o)), '屋里屋外的味道跟吃的香不重名');
  const src = fs.readFileSync(path.join(ROOT, 'src', 'organs', 'nose-organ.js'), 'utf8');
  assert.ok(src.includes("import { AROMAS, tastingFile } from '../tongue.js';"), '吃的香直接读舌头那份：同一个气味词、同一份尝过的记录');
  assert.ok(fs.existsSync(path.join(ROOT, 'src', 'tongue.js.bak-organs-1105')) === false, '舌头没动');
  ok('跟舌头共用一份气味词和尝过的记录（吃的香 = 舌头的 AROMAS），舌头本身没改');
}

// ⑤
{
  const { createRegistry, makeContext, createNet, stepNet, snapshotOf, eventInputs } = await import('../src/nerves.js');
  const { attachPhysio, PHYSIO_EDGES } = await import('../src/nerves-physio.js');
  const reg = attachPhysio(createRegistry());
  assert.ok(reg.nodes.olfBulb, '嗅球是节点');
  const out = PHYSIO_EDGES.filter((e) => e.from === 'olfBulb').map((e) => e.to);
  assert.ok(out.includes('amygdala') && out.includes('hippocampus') && !out.includes('thalamus'), '嗅球直接连杏仁核、海马，不过丘脑');
  assert.ok(!PHYSIO_EDGES.some((e) => e.to === 'olfBulb' && e.from === 'thalamus'));
  const ctx = makeContext({ who: 'fish', registry: reg });
  assert.deepEqual(eventInputs({ type: 'smelled', s: 0.7 }, ctx, { at: T0 }).map((x) => [x.node, x.s]), [['olfBulb', 0.7]]);
  assert.deepEqual(eventInputs({ type: 'smelled', s: 0.7 }, makeContext({ who: 'fish' }), { at: T0 }), [], '没挂嗅球就不打');
  const run = (inputs) => snapshotOf(stepNet(createNet(ctx, { now: T0 }), { now: T0 + 3000, inputs }, ctx), ctx).nodes;
  const base = run([]), sniff = run(eventInputs({ type: 'smelled', s: 0.9 }, ctx, { at: T0 + 10 }));
  assert.ok(sniff.amygdala.a > base.amygdala.a + 1e-3 && sniff.hippocampus.a > base.hippocampus.a + 1e-3, '一股味道：杏仁核、海马都动了');

  const { createHormoneFeed } = await import('../src/hormone-feed.js');
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nose-feed-'));
  const stateDir = path.join(root, 'sister', 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  const f = noseLogFile(root, 'sister');
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(f, `${JSON.stringify({ at: T0 - MIN, smells: [{ odor: '茶', felt: 4 }], onset: ['茶'] })}\n`);
  let t = T0;
  const feed = createHormoneFeed({ who: 'sister', stateDir, clock: () => t });
  feed.tick();
  assert.ok(feed.nerves.snapshot().nodes.olfBulb.a < 0.1, '旧的不补');
  fs.appendFileSync(f, `${JSON.stringify({ at: t, smells: [{ odor: '茶', felt: 1 }], onset: [] })}\n`);
  t += 1000; feed.tick();
  assert.ok(feed.nerves.snapshot().nodes.olfBulb.a < 0.1, '闻惯了的（没有新闻到的）不打');
  fs.appendFileSync(f, `${JSON.stringify({ at: t, smells: [{ odor: '煤油', felt: 2 }], onset: ['煤油'] })}\n`);
  t += 1000; feed.tick();
  assert.ok(feed.nerves.snapshot().nodes.olfBulb.a > 0.2, '新闻到煤油：嗅球亮了（姐姐那边也通）');
  fs.rmSync(root, { recursive: true, force: true });
  ok('神经图：嗅球不过丘脑，直接连杏仁核、海马（还有眶额、岛叶）；只有新闻到的味道才打，旧记录不补');
}

// ⑥
{
  const { buildSummary, ORGANS_NOT_ON_PAGE_YET } = await import('../src/daughters-organs.js');
  assert.ok(!ORGANS_NOT_ON_PAGE_YET.includes('nose') && /\{key: 'nose'[^\n]*view: 'nose'/.test(fs.readFileSync(path.join(ROOT, 'public', 'body.html'), 'utf8')), '人体页有鼻子的点');
  const none = buildSummary({ who: 'fish' }).organs.nose;
  assert.deepEqual([none.tone, Object.keys(none).sort()], ['none', ['level', 'note', 'ok', 'tone']]);
  assert.match(none.note, /还没有数据/);
  const nose = { ok: true, now: { room: 'living', asleep: false, smells: [
    { odor: '茶', conc: 3, felt: 2.4, from: ['person:sister', 'room:living'] }, { odor: '木头烟', conc: 2, felt: 0.2, from: ['weather'] }, { odor: '肉', conc: 1, felt: 0.9, from: ['food:红烧肉'] },
  ] } };
  const o = buildSummary({ who: 'fish', nose }).organs.nose;
  assert.equal(o.note, '闻到茶（明显，姐姐身上）、肉（淡，红烧肉）；闻久了淡了：木头烟');
  assert.equal(o.tone, 'warm', '闻到姐姐身上的味道');
  assert.equal(buildSummary({ who: 'fish', nose: { ok: true, now: { asleep: true, smells: [] } } }).organs.nose.tone, 'sleep');
  assert.equal(startNoseShadow({ root: ROOT, who: 'fish', enabled: false }), null, 'nose.enabled=false 不起');
  const src = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
  assert.ok(src('src/bridge.js').includes("startNoseShadow({ who: 'fish'") && src('sister/sister.mjs').includes("startNoseShadow({ who: 'sister'"), '两边进程都起鼻子');
  assert.ok(src('src/daughters-console.js').includes('data.organs.nose.read(who)'));
  ok('汇总：nose 点（闻到什么、多浓、从哪来，闻惯的另说；闻到对方是暖色，睡着是睡色）；两边进程都起了鼻子影子，可以用 nose.enabled 关');
}

console.log(`\n${passed} 组全部通过`);
