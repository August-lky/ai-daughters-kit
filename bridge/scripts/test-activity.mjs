// 锻炼和户外（src/activity.js）、衣柜抽屉（src/wardrobe.js）。只用临时目录，不碰活的 共享/家/、不碰真进程。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ACTIVITY_TOOL, CROPS, FLOWERS, activityAction, fateOf } from '../src/activity.js';
import { DRAWER_IMG_DIR, applyDrawerImages, consoleImagePath, consoleView, drawerWearing, peekDrawer, readHomeImage, seedDrawer, loadDrawer, wardrobeAction } from '../src/wardrobe.js';
import { closetFile } from '../src/photo.js';

const upImage = (w, n) => peekDrawer(w, 'fish').find((x) => x.name === n)?.image;
import { createState, step } from '../src/physio/core.js';
import { addItems } from '../src/kitchen.js';
import { ownerAct } from '../src/owner-home.js';
import { outdoorRoomStuff, outdoorSnap } from '../src/activity-fun-state.js';
import { physioFromMoment } from '../src/physio/shadow.js';

let passed = 0;
const ok = (n) => { passed += 1; console.log('✅', n); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'activity-'));
fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
const T0 = Date.parse('2026-11-10T02:00:00Z');
const nice = { rain: false, sunny: true, isDay: true, windLevel: 3, tempC: 14 };
const O = (x = {}) => ({ now: T0, rnow: T0, weather: nice, tide: { level: -0.9, text: '干潮' }, ...x });
const where = (w) => JSON.parse(fs.readFileSync(path.join(root, '共享', '家', `在哪-${w}.json`), 'utf8'));
// 11-13 手上的事占着时间（home.js goTo 的 busy）：这里一件件试功能，每件开始前当她闲着（排队另在 test-pace 里测）
const free = (w) => { const f = path.join(root, '共享', '家', `在哪-${w}.json`); try { const j = JSON.parse(fs.readFileSync(f, 'utf8')); delete j.busy; delete j.queue; fs.writeFileSync(f, JSON.stringify(j)); } catch { /* 还没有 */ } };
const act = (r, w, ...rest) => { free(w); return activityAction(r, w, ...rest); };
const moments = (w) => fs.readFileSync(path.join(root, '共享', '家', `动静-${w}.jsonl`), 'utf8').trim().split('\n').map((l) => JSON.parse(l));

{
  assert.match(act(root, 'fish', { action: 'look' }, O()), /能做的.*赶海/);
  assert.doesNotMatch(act(root, 'fish', { action: 'look' }, O({ tide: { level: 0.9, text: '满潮' } })), /赶海/, '满潮不能赶海');
  ok('看一眼：按天气和潮水说能做什么');
}

{
  assert.match(act(root, 'fish', { action: 'gym', kind: 'treadmill', level: 'hard', minutes: 30 }, O()), /跑步机/);
  assert.equal(where('fish').room, 'fishroom');
  const m = moments('fish').at(-1);
  assert.equal(m.kind, 'exercise', '动静里是 exercise，身体影子才认');
  assert.equal(m.what, 'treadmill');
  assert.equal(m.level, 0.7);
  assert.throws(() => act(root, 'fish', { action: 'gym', kind: '没有的' }, O()), /kind/);
  ok('锻炼：人真的走到看鱼间，记进动静');
}

{
  act(root, 'sister', { action: 'walk', where: 'pier', minutes: 40 }, O());
  assert.equal(where('sister').room, 'pier');
  assert.throws(() => act(root, 'sister', { action: 'walk', where: 'shore' }, O({ weather: { ...nice, windLevel: 7 } })), /浪大/);
  assert.throws(() => act(root, 'sister', { action: 'kite' }, O({ weather: { ...nice, windLevel: 1 } })), /风太小/);
  assert.throws(() => act(root, 'sister', { action: 'stars' }, O()), /天还亮/);
  assert.match(act(root, 'sister', { action: 'stars' }, O({ weather: { ...nice, isDay: false } })), /星星/);
  ok('户外：真下不去的才拦，其余照走');
}

{
  assert.equal(fateOf('fish', 1, 2), fateOf('fish', 1, 2), '同样的情况结果一样');
  const kitchen = () => { try { return fs.readFileSync(path.join(root, '共享', '家', '厨房.json'), 'utf8'); } catch { return ''; } };
  let got = 0;

  for (let i = 0; i < 12; i += 1) if (/钓上来/.test(act(root, 'fish', { action: 'fish' }, O({ now: T0 + i * 3600e3, rnow: T0 + i * 3600e3, tide: { level: 0, text: '落潮' } })))) got += 1;

  assert.ok(got > 0 && got < 12, `有时钓得上有时钓不上：${got}/12`);
  assert.match(kitchen(), /"unit": ?"条"/, '钓的进厨房');
  assert.match(act(root, 'fish', { action: 'clam' }, O()), /放进冰箱/);
  assert.throws(() => act(root, 'fish', { action: 'clam' }, O({ tide: { level: 0.5, text: '涨潮' } })), /没退/);
  assert.match(act(root, 'fish', { action: 'clam' }, O()), /拿上防割手套.*挂回储物间/);
  assert.match(act(root, 'fish', { action: 'clam', gear: false }, O()), /空着手/);
  assert.doesNotMatch(act(root, 'fish', { action: 'clam', gear: false }, O()), /防割手套/);
  ok('钓鱼、赶海：结果固定可查，进厨房');
}

{
  assert.match(act(root, 'fish', { action: 'garden', do: 'look' }, O()), /还空着/);
  act(root, 'fish', { action: 'garden', do: 'sow', crop: '小青菜' }, O());
  act(root, 'fish', { action: 'garden', do: 'sow', crop: '三色堇' }, O());
  assert.throws(() => act(root, 'fish', { action: 'garden', do: 'sow', crop: '黄瓜' }, O()), /种不活/);
  assert.equal(where('fish').room, 'garden');
  assert.throws(() => act(root, 'fish', { action: 'garden', do: 'harvest' }, O()), /没有能收/);
  const later = T0 + (CROPS.小青菜.days + 1) * 86_400e3;
  let t = T0;

  while (t < later) { t += 2 * 86_400e3; act(root, 'sister', { action: 'garden', do: 'water' }, O({ now: t, rnow: t })); act(root, 'sister', { action: 'garden', do: 'weed' }, O({ now: t, rnow: t })); } // 2026-11-28 草多了长得慢，得拔

  assert.match(act(root, 'sister', { action: 'garden', do: 'harvest' }, O({ now: t, rnow: t })), /小青菜/);
  assert.ok(FLOWERS.三色堇.days > CROPS.小青菜.days, '花比菜慢，这时还留在地里');
  assert.match(act(root, 'fish', { action: 'garden', do: 'look' }, O({ now: t, rnow: t })), /三色堇/);
  ok('菜地：种、浇、等、收，种错季节不行');
}

{
  act(root, 'sister', { action: 'gym', kind: 'treadmill', level: 'hard', minutes: 30 }, O());
  const ev = physioFromMoment(moments('sister').at(-1)); // 走真实链路：动作 → 动静文件那一行 → 身体影子
  act(root, 'sister', { action: 'walk', where: 'pier', minutes: 20 }, O());
  assert.equal(physioFromMoment(moments('sister').at(-1))[0].type, 'exercise', '户外活动也算活动量');
  assert.equal(ev[0].type, 'exercise');
  assert.equal(ev[0].kind, 'treadmill');
  let s = createState('fish', T0);
  const s0 = s;
  s = step(s, { realMs: T0 + 60e3, asleep: false, events: ev });
  assert.ok(s.act >= 0.7 && s.mus.pending > s0.mus.pending, '动起来，第二天会酸');
  s.mus.fit = 300;
  const p0 = s.mus.pending;
  s = step(s, { realMs: T0 + 120e3, asleep: false, events: ev });
  assert.ok(s.mus.pending - p0 < 0.01, '练出来了不容易酸');
  ok('进身体影子：活动量、酸、练出来');
}

{
  const me = { who: 'fish', worksDir: path.join(root, 'works') };
  const names = seedDrawer('fish').map((x) => x.name);

  for (const n of ['内衣', '内裤', '打底衫', '袜子', '运动内衣', '运动T恤', '运动鞋']) assert.ok(names.includes(n), n);

  assert.equal(new Set(loadDrawer(me.worksDir, 'fish').map((x) => x.name)).size, names.length);
  assert.match((await wardrobeAction(me, { action: 'drawer' })).text, /运动内衣/);
  await wardrobeAction(me, { action: 'drawer_add', name: '毛线袜', note: '厚' });
  assert.match((await wardrobeAction(me, { action: 'drawer' })).text, /毛线袜/);
  await wardrobeAction(me, { action: 'drawer_remove', name: '毛线袜' });
  assert.doesNotMatch((await wardrobeAction(me, { action: 'drawer' })).text, /毛线袜/);
  await assert.rejects(wardrobeAction(me, { action: 'drawer_add', name: 'x' }, { allowed: false }), /别人的群/);
  assert.equal((await wardrobeAction(me, { action: 'drawer' })).image, null, '抽屉没有图');
  assert.match((await wardrobeAction({ ...me, room: 'living' }, { action: 'look' })).text, /抽屉里：内衣 \d+件.*袜子/, '翻衣柜就看得到抽屉');
  assert.ok(consoleView(me.worksDir, { who: 'fish' }).drawer.some((x) => x.name === '内裤'), '控制台衣柜页也有');
  ok('抽屉：清单，添减，别人的群里不能动');

  // 保暖、穿脱、配图；抽屉绝不进拍照
  const seed = Object.fromEntries(seedDrawer('sister').map((x) => [x.name, x]));
  assert.ok(seed.打底衫.warm > 0 && seed.保暖紧身运动衣.warm > 0 && seed.加绒紧身运动裤.warm > 0);
  assert.equal(seed.运动T恤.warm, 0, '普通速干的不算保暖');
  assert.equal(seed.运动短裤.warm, 0);

  const old = path.join(root, 'old-works'), oldDir = path.join(old, '衣柜');
  fs.mkdirSync(path.join(oldDir, DRAWER_IMG_DIR), { recursive: true });
  fs.writeFileSync(path.join(oldDir, '抽屉.json'), JSON.stringify({ items: [{ name: '打底衫', qty: 9, unit: '件', note: '她改过的' }, { name: '毛线袜', qty: 1, unit: '双', note: '自己添的' }] }));
  const peeked = peekDrawer(old, 'fish');
  assert.ok(peeked.some((x) => x.name === '保暖紧身运动衣'), '看一眼就算上新件');
  assert.ok(!/warm/.test(fs.readFileSync(path.join(oldDir, '抽屉.json'), 'utf8')), '只看不落盘');
  const up = loadDrawer(old, 'fish');
  const upOne = (n) => up.find((x) => x.name === n);
  assert.equal(upOne('打底衫').qty, 9, '她改过的不动');
  assert.equal(upOne('打底衫').note, '她改过的');
  assert.equal(upOne('打底衫').warm, 1.5, '补上保暖');
  assert.ok(upOne('毛线袜'), '自己添的还在');
  assert.ok(upOne('加绒紧身运动裤'), '新件加上了');
  assert.equal(up.filter((x) => x.name === '内衣').length, 0, '老清单里没有的旧件不硬塞');
  const oldMe = { who: 'fish', worksDir: old };
  await wardrobeAction(oldMe, { action: 'drawer_remove', name: '加绒紧身运动裤' });
  await wardrobeAction(oldMe, { action: 'drawer_remove', name: '加绒紧身运动裤' });
  assert.ok(!loadDrawer(old, 'fish').some((x) => x.name === '加绒紧身运动裤'), '拿掉了不会自己回来');

  assert.match((await wardrobeAction(oldMe, { action: 'drawer_wear', name: '打底衫' })).text, /贴身穿着：打底衫/);
  await wardrobeAction(oldMe, { action: 'drawer_wear', name: '保暖紧身' });
  assert.deepEqual(drawerWearing(old, 'fish'), ['打底衫', '保暖紧身运动衣'], '名字写一半也认');
  assert.match((await wardrobeAction(oldMe, { action: 'drawer' })).text, /打底衫.*← 穿着/);
  assert.match((await wardrobeAction({ ...oldMe, room: 'living' }, { action: 'look' })).text, /贴身穿着：打底衫、保暖紧身运动衣/);
  await assert.rejects(wardrobeAction(oldMe, { action: 'drawer_wear', name: '没有的' }), /没有/);
  await assert.rejects(wardrobeAction(oldMe, { action: 'drawer_wear', name: '内裤' }, { allowed: false }), /别人的群/);
  await wardrobeAction(oldMe, { action: 'drawer_off', name: '打底衫' });
  assert.deepEqual(drawerWearing(old, 'fish'), ['保暖紧身运动衣']);
  const view = consoleView(old, { who: 'fish' }).drawer;
  assert.equal(view.find((x) => x.name === '保暖紧身运动衣').worn, true, '控制台标出穿着');
  await wardrobeAction(oldMe, { action: 'drawer_off' });
  assert.deepEqual(drawerWearing(old, 'fish'), [], '不填名字就全换下');
  assert.match((await wardrobeAction(oldMe, { action: 'drawer' })).text, /平常的内衣袜子/);

  fs.writeFileSync(path.join(oldDir, DRAWER_IMG_DIR, 'di.jpg'), 'x');
  const applied = applyDrawerImages(old, 'fish', { 打底衫: 'di.jpg', 毛线袜: 'di.jpg', 厚袜子: '../evil.jpg', 保暖紧身运动衣: 'none.jpg' });
  assert.deepEqual(applied.done, ['打底衫']);
  assert.ok(!upImage(old, '毛线袜'), '自己添的不配');
  fs.writeFileSync(path.join(oldDir, DRAWER_IMG_DIR, 'di2.jpg'), 'x');
  assert.deepEqual(applyDrawerImages(old, 'fish', { 打底衫: 'di2.jpg' }).done, [], '已有的不覆盖');
  assert.equal(upImage(old, '打底衫'), 'di.jpg');
  assert.equal(consoleImagePath(old, 'di.jpg', 'fish'), path.join(oldDir, DRAWER_IMG_DIR, 'di.jpg'), '控制台取得到登记过的');
  for (const bad of ['di2.jpg', '../di.jpg', DRAWER_IMG_DIR + '/di.jpg']) assert.equal(consoleImagePath(old, bad, 'fish'), '', '没登记、带路径的取不到：' + bad);
  assert.equal(consoleImagePath(old, 'di.jpg'), '', '不说是谁的不查抽屉');

  assert.throws(() => readHomeImage([root], 'old-works/衣柜/' + DRAWER_IMG_DIR + '/di.jpg'), /抽屉/, '抽屉图不能当衣柜的参考图');
  assert.throws(() => closetFile(old, DRAWER_IMG_DIR), /抽屉/, '拍照不认抽屉');
  assert.throws(() => closetFile(old, '抽屉.json'), /抽屉/);
  const photoSrc = fs.readFileSync(new URL('../src/photo.js', import.meta.url), 'utf8');
  assert.doesNotMatch(photoSrc, /peekDrawer|loadDrawer|drawerWearing|DRAWER_IMG_DIR|抽屉\.json/, '拍照不读抽屉');
  ok('抽屉：保暖分得清，能穿能脱，老清单合并不丢东西；图只给控制台，绝不进拍照');
}

{
  // 2026-11-10 娱乐：每样都有真实结果，留得住
  const d0 = () => JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '户外.json'), 'utf8')).fun;
  const seat = (w, room) => fs.writeFileSync(path.join(root, '共享', '家', `在哪-${w}.json`), JSON.stringify({ who: w, room, doing: 'idle', at: T0, text: '' }));

  seat('sister', 'living');
  assert.match(act(root, 'fish', { action: 'volleyball' }, O()), /颠了 \d+ 个/, '她不在沙滩上，只能颠球');
  seat('sister', 'beach');
  assert.match(act(root, 'fish', { action: 'volleyball' }, O({ now: T0 + 1e3, rnow: T0 + 1e3 })), /打了一局/);
  assert.equal(d0().games.fish + d0().games.sister, 1, '比分留下来');
  assert.throws(() => act(root, 'fish', { action: 'volleyball' }, O({ weather: { ...nice, rain: true } })), /下着雨/);

  act(root, 'fish', { action: 'jetski', minutes: 20 }, O());
  assert.equal(d0().skis[0].fuel + d0().skis[1].fuel, 150, '骑了就少油');
  assert.throws(() => act(root, 'fish', { action: 'jetski', minutes: 60 }, O({ weather: { ...nice, windLevel: 6 } })), /浪太大/);
  act(root, 'sister', { action: 'jetski', minutes: 40 }, O());
  assert.equal(d0().skis.length, 3, '12-16 三台：橘、蓝、白（三妹的）');
  act(root, 'sister', { action: 'jetski', minutes: 40 }, O()); // 12-16 第三台（白的）也骑一趟，三台都不够 40 分钟了
  assert.throws(() => act(root, 'sister', { action: 'jetski', minutes: 40 }, O()), /油不够/, '没油骑不了');
  act(root, 'sister', { action: 'jetski', do: 'refuel' }, O());
  assert.equal(d0().skis[0].fuel, 100, '加满');

  assert.throws(() => act(root, 'fish', { action: 'kayak', do: 'round' }, O({ weather: { ...nice, windLevel: 4 } })), /绕岛/);
  assert.match(act(root, 'fish', { action: 'swim', minutes: 60 }, O()), /水温 17 度/, '11 月水温');
  assert.match(act(root, 'fish', { action: 'swim', minutes: 60 }, O()), /游了 20 分钟/, '水凉待不久');

  const noFlood = () => ({ level: 0 });
  const flood = () => ({ level: 1 });
  act(root, 'fish', { action: 'sandcastle', minutes: 60 }, O({ tideOf: noFlood }));
  assert.equal(d0().castles.length, 1, '沙堡立着');
  assert.throws(() => act(root, 'fish', { action: 'sandcastle' }, O({ tide: { level: 0.9, text: '满潮' } })), /潮太高/);
  assert.match(act(root, 'fish', { action: 'sandcastle' }, O({ now: T0 + 7200e3, rnow: T0 + 7200e3, tideOf: flood })), /冲没了/, '满潮冲掉');

  assert.throws(() => act(root, 'fish', { action: 'bonfire' }, O()), /柴不够/, '没柴点不着');
  for (let i = 0; i < 12; i += 1) act(root, 'fish', { action: 'beachcomb' }, O());
  assert.ok(Object.keys(d0().finds).length >= 3, '捡到的留着');
  assert.ok(d0().wood >= 2, '漂流木变成柴');
  const woodBefore = d0().wood;
  assert.match(act(root, 'fish', { action: 'bonfire', minutes: 30 }, O()), /点了堆篝火/);
  assert.equal(d0().wood, woodBefore - 2, '烧了就少柴');

  act(root, 'fish', { action: 'skip', count: 8 }, O());
  assert.ok(d0().skipBest >= 0);
  assert.equal(where('fish').room, 'meadow');
  assert.match(act(root, 'fish', { action: 'birdwatch', where: 'beach' }, O()), /观鸟本|一只也没/);
  assert.throws(() => act(root, 'fish', { action: 'birdwatch' }, O({ weather: { ...nice, isDay: false } })), /天黑/);
  act(root, 'fish', { action: 'hammock' }, O());
  assert.equal(where('fish').room, 'grove');
  assert.throws(() => act(root, 'fish', { action: 'picnic' }, O()), /dish/);
  assert.match(act(root, 'fish', { action: 'look' }, O()), /水上摩托的油/, 'look 看得到记录');
  ok('娱乐：比分、油量、沙堡冲掉、柴、观鸟本都是真的');

  assert.match(act(root, 'fish', { action: 'get', name: '羽毛球拍', note: '两副，沙滩上打', where: 'beach' }, O()), /添了「羽毛球拍」/);
  assert.throws(() => act(root, 'fish', { action: 'get', name: '群友说的' }, O({ allowed: false })), /别人的群/, '别人的群里添不了');
  assert.match(act(root, 'sister', { action: 'play', name: '羽毛球', minutes: 20 }, O()), /羽毛球拍.*第 1 回/, '添了姐妹俩都能玩');
  assert.equal(where('sister').room, 'beach', '人真的走过去');
  assert.equal(d0().own[0].uses, 1, '玩过的次数留着');
  assert.match(act(root, 'fish', { action: 'look' }, O()), /自己添的：羽毛球拍/);
  assert.throws(() => act(root, 'fish', { action: 'play', name: '没有的' }, O()), /action="get"/);
  assert.throws(() => act(root, 'fish', { action: 'drop', name: '羽毛球拍' }, O({ allowed: false })), /别人的群/);
  act(root, 'fish', { action: 'drop', name: '羽毛球拍' }, O());
  assert.equal(d0().own.length, 0, '拿掉了');
  ok('缺什么自己添：添上、都能玩、次数留着、拿掉；别人的群里不行');
}

{
  // 2026-11-10 接线核查：where 说错要报错，老爹能玩，翻观鸟本，野餐要真有菜，花收了有去处
  assert.throws(() => act(root, 'fish', { action: 'walk', where: 'living' }, O()), /walk 的 where/, '不悄悄换地方');
  assert.throws(() => act(root, 'fish', { action: 'sun', where: 'shore' }, O()), /晒太阳的 where/);
  assert.throws(() => act(root, 'fish', { action: 'fish', where: 'beach' }, O()), /钓鱼的 where/);
  assert.throws(() => act(root, 'fish', { action: 'birdwatch', where: 'pier' }, O()), /观鸟的 where/);
  assert.throws(() => act(root, 'fish', { action: 'get', name: '书', where: '月球' }, O()), /没有这地方/);
  act(root, 'fish', { action: 'get', name: '拼图', where: 'kitchen' }, O());
  assert.match(act(root, 'fish', { action: 'birdwatch', do: 'book' }, O({ weather: { ...nice, isDay: false } })), /观鸟本/, '夜里也能翻本子');

  assert.match(act(root, 'fish', { action: 'picnic', dish: '没有的菜' }, O()), /没找到/);
  assert.notEqual(where('fish').spot, '野餐桌边', '没菜不算野餐');
  addItems(root, 'fish', [{ name: '苹果', qty: 3, unit: '个', kind: '食材' }], O());
  assert.match(act(root, 'fish', { action: 'picnic', dish: '苹果', minutes: 30 }, O()), /苹果/);
  assert.equal(where('fish').room, 'meadow');
  // 2026-11-29 activity 走路改按同一个 now 算（原来走路用真钟、吃饭用 T0，吃饭早「吃完」了）：这会儿还在吃，野餐桌边排在吃完以后
  { const w = where('fish');

    assert.ok(w.spot === '野餐桌边' || (w.queue || []).some((q) => q.opts?.spot === '野餐桌边'), '吃完位置和时长留着'); }

  const seat = (w, room) => fs.writeFileSync(path.join(root, '共享', '家', `在哪-${w}.json`), JSON.stringify({ who: w, room, doing: 'idle', at: T0, text: '' }));
  const rows = () => JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '户外.json'), 'utf8'));

  seat('fish', 'beach');
  seat('sister', 'living');
  assert.match((await ownerAct(root, { action: 'activity', activity: { action: 'volleyball' } }, { now: T0 })).text, /打了一局/, '老爹跟沙滩上的女儿打');
  const g = rows().fun.games;
  assert.equal((g.owner || 0) + (g.fish || 0) + (g.sister || 0) >= 2, true, '老爹那局也记分');
  assert.equal((await ownerAct(root, { action: 'activity', activity: { action: 'gym' } }, { now: T0 })).ok, false, '老爹不认的动作');
  assert.match(fs.readFileSync(path.join(root, '共享', '家', '老爹的动静.jsonl'), 'utf8'), /在沙滩上打排球/, '她们知道老爹在玩');

  act(root, 'fish', { action: 'get', name: '沙滩球', where: 'beach' }, O());
  const j = rows();
  const snap = outdoorSnap(j, T0, () => ({ level: 0 }));
  assert.ok(snap.games && snap.own.some((x) => x.name === '沙滩球') && Array.isArray(snap.plots) && typeof snap.records.skipBest === 'number', '控制台那份都带上');
  assert.ok(outdoorRoomStuff(j, 'beach', T0, () => ({ level: 0 })).some((x) => /沙滩球/.test(x)), '这地方看得到自己添的');
  ok('接线：where 校验、老爹能玩、观鸟本、野餐要有菜、控制台和家的文字都接上');
}

{
  fs.writeFileSync(path.join(root, '共享', '家', '户外.json'), JSON.stringify({ plots: [{ crop: '雏菊', by: 'fish', sownAt: T0, lastCalc: T0, wateredAt: T0, grown: 999, weeds: 0 }], n: 0, fun: {} }));
  assert.match(act(root, 'fish', { action: 'garden', do: 'harvest' }, O()), /花剪下来放在厨房/);
  assert.match(fs.readFileSync(path.join(root, '共享', '家', '厨房.json'), 'utf8'), /雏菊/, '花有去处');
  ok('花带收获：花进厨房');
}

assert.deepEqual([...ACTIVITY_TOOL.actions].sort(), ['beachcomb', 'bike', 'birdwatch', 'bonfire', 'clam', 'drop', 'fish', 'garden', 'get', 'gulls', 'gym', 'hammock', 'jetski', 'kayak', 'kite', 'look', 'picnic', 'play', 'raingear', 'sandcastle', 'skip', 'stars', 'stop', 'sun', 'swim', 'telescope', 'volleyball', 'walk']);
fs.rmSync(root, { recursive: true, force: true });
console.log(`\n锻炼和户外：${passed} 项通过`);
