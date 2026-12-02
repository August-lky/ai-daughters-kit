// 2026-11-28 老大「检查一下所有身体数据是否正常」查出来的四处：
// 快照里没有总的疼（她身上那句只拿到伤口那份）、脏 / 没刷牙 / 痒 / 吃坏肚子 / 经前不舒服算了没说、发炎只涨不退、热量表一道菜只认第一个词。
import assert from 'node:assert/strict';
import { createState, snapshot } from '../src/physio/core.js';
import { feltNow } from '../src/body-felt.js';
import { SYSTEM as wounds, addWound } from '../src/physio/wounds.js';
import { nutritionOf } from '../src/physio/digestion.js';

let pass = 0;
const t = (name, fn) => { fn(); pass += 1; console.log('✅', name); };
const kcal = (n) => 4 * n.carbs + 4 * n.protein + 9 * n.fat;

t('快照带总的疼（缺觉头疼、例假、酸疼都在里面），她身上那句按它说', () => {
  const s = createState('fish', Date.UTC(2026, 10, 28, 2));
  s.sig.pain = 0.45;
  const n = snapshot(s);
  assert.equal(n.pain, 0.45);
  assert.ok(feltNow(n).pain.lv >= 1, '0.45 过了 0.35，该说疼');
});

t('身上脏、嘴里不清爽、痒、吃坏肚子、经前不舒服都进【身上】', () => {
  const n = { systems: { skin: { dirt: 1, mouth: 1, itch: 0.5 }, digestion: { upset: 0.4 }, reproductive: { pms: 0.4 } } };
  const f = feltNow(n);
  assert.match(f.dirt.text, /头发油/);
  assert.match(f.mouth.text, /嘴里/);
  assert.match(f.itch.text, /痒/);
  assert.match(f.upset.text, /肚子/);
  assert.match(f.pms.text, /例假快来/);
  const clean = feltNow({ systems: { skin: { dirt: 0.3, mouth: 0.2, itch: 0.1 } } });
  assert.equal(clean.dirt.lv + clean.mouth.lv + clean.itch.lv, 0, '干净的时候不说');
});

t('发炎会自己退：贴着或身上干净两三天退下去；没贴又脏才涨', () => {
  const mk = (dirt) => { const s = { sig: { debtF: 0, illness: 0, pain: 0 }, skin: { dirt, mouth: 0 }, imm: { reserve: 0.6, infect: 0 }, sleep: { S: 0.5 }, mus: { fatigue: 0 }, count: {}, t: 0 }; wounds.init(s); addWound(s, 'cut', 0.3, { site: '左手食指' }); s.wounds.list[0].inf = 0.75; return s; };
  const run = (s, min) => { for (let m = 0; m < min; m += 10) wounds.step(s, { realMs: 0 }, 10); };
  const clean = mk(0.1);
  run(clean, 3 * 1440);
  assert.ok(clean.wounds.list[0].inf < 0.1, `干净三天还有 ${clean.wounds.list[0].inf}`);
  const dirty = mk(1);
  run(dirty, 1440);
  assert.ok(dirty.wounds.list[0].inf > 0.75, '没贴又脏还在涨');
});

t('热量按营养数据表算一人份：热牛奶不再当肉、炒米粉不再一百多千卡；认不出的回老表', () => {
  assert.ok(kcal(nutritionOf('热牛奶')) < 200, `热牛奶 ${kcal(nutritionOf('热牛奶'))}`);
  assert.ok(kcal(nutritionOf('江西炒米粉（挂面顶）')) > 400);
  assert.ok(kcal(nutritionOf('清汤挂面卧鸡蛋')) > 250);
  assert.ok(nutritionOf('白粥').water >= 200, '粥里的水按老表');
  const odd = nutritionOf('某种不认识的东西');
  assert.equal(odd.fromTable, undefined);
  assert.ok(kcal(odd) > 100);
});

console.log(`身体体检 11-28：${pass} 组全过`);
