// 2026-11-28 老大：衣服穿久了要洗；洗、晒干都要时间、看天气；洗好了忘了晾会馊；洗了的那件穿不了，内衣裤袜子也是。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { _setWorksOf, loadClothes, clothesFeel, clothesLine, changeUnder, toHamper, wearBlock, namesIn, USUAL } from '../src/clothes.js';
import { bath, laundry, lineHours, roofHours } from '../src/bathroom.js';
import { wardrobeAction } from '../src/wardrobe.js';
import { feltNow } from '../src/body-felt.js';

const H = 3600e3;
const T0 = Date.UTC(2026, 10, 28, 2, 0, 0); // 北京 11-28 10:00
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'clothes-'));
let n = 0, pass = 0;
const t = async (name, fn) => { await fn(); pass += 1; console.log('✅', name); };
const SUN = { sunny: true, isDay: true, rain: false, humidity: 50, tempC: 18, windLevel: 2, cloudPct: 10 };

function fresh() {
  n += 1;
  const root = path.join(tmp, `r${n}`);

  for (const who of ['fish', 'sister']) {
    const dir = path.join(root, 'works', who, '衣柜');
    fs.mkdirSync(dir, { recursive: true });
    fs.writeFileSync(path.join(dir, '衣柜.json'), JSON.stringify({ items: [{ name: '米白羊羔绒外套', file: 'a.png' }, { name: '老大送的夹克', file: 'b.png' }], wearing: { name: '米白羊羔绒外套', at: T0 } }));
    fs.writeFileSync(path.join(dir, '抽屉.json'), JSON.stringify({ v: 2, items: [{ name: '内衣', qty: 2, unit: '件' }, { name: '内裤', qty: 3, unit: '条' }, { name: '袜子', qty: 3, unit: '双' }], wearing: [] }));
    for (const f of ['a.png', 'b.png']) fs.writeFileSync(path.join(dir, f), 'x');
  }
  fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
  _setWorksOf((who) => path.join(root, 'works', who));

  return root;
}

const opts = (now) => ({ now, skewMs: 0, weather: SUN });

await t('穿着的那身按时间攒；两天多有汗味、四天多一股酸味（身上那句）', () => {
  const root = fresh();
  loadClothes(root, T0);
  assert.equal(clothesFeel(root, 'fish', T0 + 10 * H), null, '还没建档（没动过衣服）就不说');
  changeUnder(root, 'fish', T0); // 建档
  const f2 = clothesFeel(root, 'fish', T0 + 50 * H);
  assert.ok(f2.outerH >= 49, `外面那身 ${f2.outerH}`);
  assert.match(feltNow({ systems: {}, clothes: f2 }).clothes.text, /汗味/);
  assert.match(feltNow({ systems: {}, clothes: clothesFeel(root, 'fish', T0 + 100 * H) }).clothes.text, /汗酸味/);
  assert.match(feltNow({ systems: {}, clothes: clothesFeel(root, 'fish', T0 + 60 * H) }).under.text, /内衣袜子/);
});

await t('洗澡后换上干净的内衣裤袜子；干净的用完就换不了，只能接着穿', () => {
  const root = fresh();
  const r1 = bath(root, 'fish', { how: 'shower', minutes: 10 }, opts(T0));
  assert.match(r1.text, /换了干净的内衣、内裤、袜子/);
  const r2 = bath(root, 'fish', { how: 'shower', minutes: 10 }, opts(T0 + 24 * H));
  assert.match(r2.text, /干净的内衣没了/, '内衣两件：身上一件、换过一次就没了');
  assert.match(r2.text, /换了干净的内裤、袜子/);
  const r3 = bath(root, 'fish', { how: 'shower', minutes: 10 }, opts(T0 + 48 * H));
  assert.match(r3.text, /干净的内衣、内裤、袜子没了/, '内裤三条：换两回就没了');
  const r4 = changeUnder(root, 'fish', T0 + 72 * H);
  assert.equal(r4.ok, false);
  assert.match(r4.text, /drawer_add/);
});

await t('洗了的那件穿不了：放进洗衣机到收回来以前 wear 被拒；收回来能穿了、穿的时间归零', async () => {
  const root = fresh();
  const me = { who: 'fish', root, worksDir: path.join(root, 'works', 'fish'), selfNowFile: path.join(root, 'n1.json'), sibNowFile: path.join(root, 'n2.json') };
  await wardrobeAction(me, { action: 'wear', name: '老大送的夹克' }, { now: T0 + 30 * H, localNow: () => T0 });
  const h = await wardrobeAction(me, { action: 'hamper', name: '米白羊羔绒外套' }, { now: T0 + 30 * H });
  assert.match(h.text, /脏衣篓/);
  await assert.rejects(wardrobeAction(me, { action: 'hamper', name: '老大送的夹克' }, { now: T0 + 30 * H }), /正穿在身上/);
  const w = laundry(root, 'fish', { step: 'wash', what: '这几天的衣服', minutes: 40 }, opts(T0 + 30 * H));
  assert.match(w.text, /米白羊羔绒外套/);
  assert.match(wearBlock(root, 'fish', '米白羊羔绒外套', T0 + 31 * H), /穿不了/);
  await assert.rejects(wardrobeAction(me, { action: 'wear', name: '米白羊羔绒外套' }, { now: T0 + 31 * H, localNow: () => T0 }), /穿不了/);
  laundry(root, 'fish', { step: 'hang' }, opts(T0 + 31 * H));
  laundry(root, 'fish', { step: 'collect' }, opts(T0 + 31 * H + 10 * H));
  assert.equal(wearBlock(root, 'fish', '米白羊羔绒外套', T0 + 42 * H), '');
  const s = loadClothes(root, T0 + 42 * H);
  assert.equal(s.fish.outer['米白羊羔绒外套'].where, 'closet');
  assert.equal(s.fish.outer['米白羊羔绒外套'].wornH, 0);
  assert.match(clothesLine(root, 'fish', T0 + 42 * H), /老大送的夹克：穿着/);
});

await t('脏的内衣裤袜子跟着这桶走：在洗的时候不算干净的，收回来才能换', () => {
  const root = fresh();
  bath(root, 'fish', { how: 'shower', minutes: 10 }, opts(T0)); // 内裤脏 1
  bath(root, 'fish', { how: 'shower', minutes: 10 }, opts(T0 + 24 * H)); // 内裤脏 2，干净的 0
  laundry(root, 'fish', { step: 'wash', what: '内衣袜子', minutes: 40 }, opts(T0 + 25 * H));
  assert.equal(changeUnder(root, 'fish', T0 + 26 * H).changed.includes('内裤'), false, '还在洗');
  laundry(root, 'fish', { step: 'dry', minutes: 50 }, opts(T0 + 26 * H));
  laundry(root, 'fish', { step: 'collect' }, opts(T0 + 28 * H));
  assert.ok(changeUnder(root, 'fish', T0 + 28 * H).changed.includes('内裤'), '收回来能换了');
});

await t('洗好了在洗衣机里放过六个小时就闷馊：晾干了也是馊的，收回来回脏衣篓', () => {
  const root = fresh();
  const me = { who: 'fish', root, worksDir: path.join(root, 'works', 'fish'), selfNowFile: path.join(root, 'n1.json'), sibNowFile: path.join(root, 'n2.json') };
  loadClothes(root, T0);
  changeUnder(root, 'fish', T0);
  toHamper(root, 'fish', '老大送的夹克', T0);
  laundry(root, 'fish', { step: 'wash', what: '一筐衣服', minutes: 40 }, opts(T0));
  assert.match(laundry(root, 'fish', { step: 'look' }, opts(T0)).text, /step/);
  const hang = laundry(root, 'fish', { step: 'hang' }, opts(T0 + 9 * H));
  assert.match(hang.text, /馊/);
  const c = laundry(root, 'fish', { step: 'collect' }, opts(T0 + 20 * H));
  assert.match(c.text, /馊/);
  const s = loadClothes(root, T0 + 20 * H);
  assert.equal(s.fish.outer['老大送的夹克'].where, 'hamper');
  assert.equal(s.fish.outer['老大送的夹克'].sour, true);
  assert.equal(me.who, 'fish');
});

await t('晒干看天气：潮、冷的天晾衣区慢；天台太阳好、有风快，阴天慢；天台淋了雨重新晾、天黑不干', () => {
  assert.ok(lineHours({ humidity: 90, tempC: 5 }) > lineHours({ humidity: 50, tempC: 20 }) + 2);
  assert.ok(roofHours(SUN) < roofHours({ sunny: false, cloudPct: 95, humidity: 85, windLevel: 1 }));
  assert.ok(roofHours({ ...SUN, windLevel: 5 }) < roofHours(SUN));
  const root = fresh();
  laundry(root, 'fish', { step: 'wash', what: '床单', minutes: 30 }, opts(T0));
  laundry(root, 'fish', { step: 'roof' }, opts(T0 + 1 * H));
  const rain = { ...SUN, sunny: false, rain: true };
  laundry(root, 'fish', { step: 'collect' }, { now: T0 + 2 * H, skewMs: 0, weather: rain }); // 下着雨来看一眼：还没干、淋湿了
  const later = laundry(root, 'fish', { step: 'collect' }, opts(T0 + 4.5 * H));
  assert.equal(later.ok, false, '淋湿了重新算，原来三小时该干的还没干');
  const done = laundry(root, 'fish', { step: 'collect' }, opts(T0 + 8 * H));
  assert.match(done.text, /淋过雨/);
});

await t('说名字也认得：省掉前缀、少说最后两个字', () => {
  assert.deepEqual(namesIn(['老大送的夹克', USUAL], '洗夹克'), ['老大送的夹克']);
  assert.deepEqual(namesIn(['米白羊羔绒外套', '羊羔绒外套'], '妹妹的米白羊羔绒，前襟茶渍'), ['米白羊羔绒外套']);
  assert.deepEqual(namesIn(['设定里的女仆裙', USUAL], '洗平常那身'), [USUAL]);
});

await t('内衣裤袜子也能自己上网找喜欢的添：带图存进抽屉图、按名字归类算干净的（「蓝色蕾丝内裤」也是内裤）', async () => {
  const root = fresh();
  const me = { who: 'fish', root, worksDir: path.join(root, 'works', 'fish'), selfNowFile: path.join(root, 'n1.json'), sibNowFile: path.join(root, 'n2.json') };
  const png = Buffer.from('89504e470d0a1a0a0000000d49484452', 'hex');
  bath(root, 'fish', { how: 'shower', minutes: 10 }, opts(T0));
  bath(root, 'fish', { how: 'shower', minutes: 10 }, opts(T0 + 24 * H));
  assert.equal(changeUnder(root, 'fish', T0 + 30 * H).changed.includes('内裤'), false, '原来三条用完了');
  const r = await wardrobeAction(me, { action: 'drawer_add', name: '蓝色蕾丝内裤', note: '网上看到的' }, { getImage: async () => ({ buffer: png, from: '网上的图' }), hasImage: true, now: T0 + 30 * H });
  assert.match(r.text, /图也存好了/);
  const drawer = JSON.parse(fs.readFileSync(path.join(root, 'works', 'fish', '衣柜', '抽屉.json'), 'utf8'));
  const it = drawer.items.find((x) => x.name === '蓝色蕾丝内裤');
  assert.equal(it.unit, '条');
  assert.ok(fs.existsSync(path.join(root, 'works', 'fish', '衣柜', '抽屉图', it.image)));
  assert.ok(changeUnder(root, 'fish', T0 + 31 * H).changed.includes('内裤'), '新添的能换上');
  await assert.rejects(wardrobeAction(me, { action: 'drawer_add', name: '袜子' }, { getImage: async () => ({ buffer: Buffer.from('not an image'), from: 'x' }), hasImage: true, now: T0 }), /不是图片/);
});

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`衣服脏和洗：${pass} 组全过`);
