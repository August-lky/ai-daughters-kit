// 2026-11-21 吃完以后（src/physio/meal.js）+ 动起来和在一起（src/physio/active.js）+ 内啡肽，以及她看到的「身上」和心情那份
import assert from 'node:assert/strict';
import { createState, snapshot, step } from '../src/physio/core.js';
import { palatability, lingering } from '../src/physio/meal.js';
import { ACT_MIND } from '../src/physio/active.js';
import { likingOf, familyCooked, togetherOf, mergeEats, physioFromMoment } from '../src/physio/shadow.js';
import { noteHobby } from '../src/hobby-moments.js';
import { feltNow, bodyMoodLevels, newHurts } from '../src/body-felt.js';
import { pullFromLevels, BODY_RULES } from '../src/mood.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const MIN = 60e3;
const bj = (day, h = 0) => Date.parse(`${day}T00:00:00+08:00`) + h * 3600e3;
const INDOOR = { room: 'living', floor: 1, outdoors: false, tempC: 18, feelsC: 17, humidity: 60, windLevel: 2, isDay: true };
const OUT = { ...INDOOR, room: 'meadow', floor: 0, outdoors: true };

function run(s, minutes, plan = () => ({})) {
  let cur = s;

  for (let i = 0; i < minutes; i++) {
    const p = plan(i, cur) || {};
    cur = step(cur, { realMs: cur.t + MIN, asleep: Boolean(p.asleep), env: p.env || INDOOR, levels: p.levels || null, events: p.events || [] });
  }

  return cur;
}

const base = () => run(createState('fish', bj('2026-11-21', 11)), 60);
const food = { carbs: 50, fat: 30, protein: 35, fiber: 1, water: 180, tasty: 0.7, known: true };
const sweetSour = { sweet: 6, sour: 5, salty: 3, umami: 4 };

t('好不好吃是嘴里尝出来的：酸甜鲜香舒服，太甜太咸太腻苦涩皱眉，爱吃的苦皱得少', () => {
  assert.ok(palatability(sweetSour, { fat: 0.2, tempC: 55 }) > 0.6);
  assert.ok(palatability({ bitter: 6, astringent: 4 }) < -0.3);
  assert.ok(palatability({ bitter: 6, astringent: 4 }, { liking: 1.4 }) > palatability({ bitter: 6, astringent: 4 }));
  assert.ok(palatability({ salty: 9 }) < palatability({ salty: 4 }));
  assert.ok(palatability({ sweet: 6 }, { fat: 0.6 }) < palatability({ sweet: 6 }, { fat: 0.2 }));
  assert.deepEqual(lingering({ sweet: 6 }), ['嘴里还甜丝丝的']);
  assert.deepEqual(lingering({ spicy: 6 }, 0.5), ['嘴里辣得发烫，额头冒了点汗', '嘴里有点腻']);
});

t('爱不爱吃按口味记录（扣掉这一回），谁做的看做过的菜', () => {
  const palate = { foods: { 咕噜肉: { times: 4, moods: [{ v: 90 }, { v: 95 }, { v: 85 }, { v: 70 }] }, 苦瓜: { times: 3, moods: [{ v: 40 }, { v: 45 }, { v: 50 }] } } };
  assert.ok(likingOf(palate, '咕噜肉') > 1.2);
  assert.ok(likingOf(palate, '苦瓜') < 0.9);
  assert.equal(likingOf(palate, '没吃过的'), 1);
  assert.equal(familyCooked({ dishes: { 咕噜肉: { by: 'sister' } } }, '咕噜肉', 'fish'), true);
  assert.equal(familyCooked({ dishes: { 咕噜肉: { by: 'fish' } } }, '咕噜肉', 'fish'), false);
  const m = mergeEats([{ type: 'eat', what: '咕噜肉' }, { type: 'tasteEat', what: '咕噜肉', food, meal: { taste: sweetSour } }]);
  assert.equal(m.events[0].meal.taste.sweet, 6);
});

t('饿着吃到爱吃的、姐姐做的：更开心（多巴胺）、更暖（催产素）、松下来；吃完记下那一句', () => {
  const s0 = base();
  const good = run(s0, 5, (i) => ({ events: i === 0 ? [{ type: 'eat', what: '咕噜肉', food, meal: { taste: sweetSour, fat: 0.2, tempC: 55, liking: 1.3, family: true } }] : [] }));
  const plain = run(s0, 5, (i) => ({ events: i === 0 ? [{ type: 'eat', what: '咕噜肉', food }] : [] }));
  const bad = run(s0, 5, (i) => ({ events: i === 0 ? [{ type: 'eat', what: '苦瓜', food, meal: { taste: { bitter: 7, astringent: 3 }, liking: 0.7 } }] : [] }));
  assert.ok(good.h.dopamine > plain.h.dopamine + 0.02, `多巴胺 ${good.h.dopamine} vs ${plain.h.dopamine}`);
  assert.ok(good.h.oxytocin > plain.h.oxytocin + 0.02, '家里人做的');
  assert.ok(bad.h.dopamine < good.h.dopamine && bad.h.cortisol >= good.h.cortisol, '不对胃口');
  const v = snapshot(good).systems.meal;
  assert.ok(v.words.includes('吃得很舒坦') && v.words.includes('嘴里还甜丝丝的'), v.words.join('，'));
  assert.ok(snapshot(bad).systems.meal.words.includes('不太对胃口'));
  assert.ok(good.meal.drowsy > 0.3, '吃得多饭后犯困');
});

t('锻炼：动了一阵出内啡肽、人松快；练过头进保护——闷、没精神、多巴胺血清素低、皮质醇高，歇几天退', () => {
  const s0 = base();
  const vb = run(s0, 20, (i) => ({ events: i === 0 ? [{ type: 'exercise', kind: 'volleyball', minutes: 40, level: 0.55 }] : [] }));
  assert.ok(vb.h.endorphin > 0.3, `打完排球内啡肽 ${vb.h.endorphin}`);
  assert.ok(vb.h.dopamine > s0.h.dopamine);
  let hard = s0;
  for (let d = 0; d < 3; d++) hard = run(hard, 8 * 60, (i) => ({ events: i % 120 === 0 ? [{ type: 'exercise', kind: 'treadmill', minutes: 90, level: 0.7 }] : [] }));
  const calm = run(s0, 24 * 60);
  const v = snapshot(hard).systems.active;
  assert.ok(v.overtrain > 0.3, `练过头 ${v.overtrain}`);
  const hardNoon = run(hard, 30), calmNoon = run(calm, 30);
  assert.ok(hardNoon.h.dopamine < calmNoon.h.dopamine + 0.05 && hardNoon.h.cortisol > calmNoon.h.cortisol - 0.05, '保护：皮质醇高、多巴胺不高');
  assert.ok(feltNow(snapshot(hard)).overtrain.lv >= 1);
  const rested = run(hard, 4 * 24 * 60, (i) => ({ asleep: (i % 1440) > 960 }));
  assert.ok(snapshot(rested).systems.active.overtrain < 0.1, `歇四天 ${snapshot(rested).systems.active.overtrain}`);
});

t('在外面走走心里松下来（血清素高、皮质醇低），跟家里人同屋催产素高', () => {
  const s0 = base();
  const out = run(s0, 60, () => ({ env: OUT, events: [{ type: 'activity', kind: 'walk' }] }));
  const inn = run(s0, 60, () => ({ events: [{ type: 'activity', kind: 'walk' }] }));
  assert.ok(out.h.serotonin > inn.h.serotonin && out.h.cortisol < inn.h.cortisol, `外面 ${out.h.serotonin}/${out.h.cortisol} 屋里 ${inn.h.serotonin}/${inn.h.cortisol}`);
  const tog = run(s0, 60, () => ({ env: { ...INDOOR, together: 1 } }));
  assert.ok(tog.h.oxytocin > inn.h.oxytocin + 0.05, `同屋催产素 ${tog.h.oxytocin}`);
  assert.equal(togetherOf({ room: 'living' }, { room: 'living', doing: 'idle' }, null), 1);
  assert.equal(togetherOf({ room: 'living' }, { room: 'living', doing: 'sleep' }, null), 0);
  assert.equal(togetherOf({ room: 'lamp' }, { room: 'living' }, { room: 'lamp' }), 1);
});

t('各样活动给心里的不一样：钓鱼吊床静、摩托艇排球带劲；泡澡身子松、过一阵犯困', () => {
  assert.ok(ACT_MIND.hammock.calm > (ACT_MIND.jetski.calm ?? 0));
  assert.ok(ACT_MIND.jetski.arouse > (ACT_MIND.fish.arouse ?? 0));
  const s0 = base();
  const fish = run(s0, 30, (i) => ({ env: OUT, events: i === 0 ? [{ type: 'exercise', kind: 'fish', minutes: 60, level: 0.08 }] : [] }));
  const jet = run(s0, 30, (i) => ({ env: OUT, events: i === 0 ? [{ type: 'exercise', kind: 'jetski', minutes: 30, level: 0.45 }] : [] }));
  assert.ok(fish.h.cortisol < jet.h.cortisol && jet.h.noradrenaline > fish.h.noradrenaline);
  const stiff = run(s0, 200);
  assert.ok(stiff.mus.stiff > 0.5);
  const bath = run(stiff, 1, () => ({ events: [{ type: 'bath', how: '泡澡', minutes: 20 }] }));
  assert.ok(bath.mus.stiff < 0.1 && bath.active.drowsy > 0.2);
});

t('她看到的：刚吃完那句、吃饱 / 吃撑、松快、没精神；心情里身体那份', () => {
  const now = Date.now();
  const n0 = { systems: { meal: { at: now, what: '咕噜肉', words: ['吃得很舒坦', '嘴里还甜丝丝的'] }, digestion: { full: 0.7 }, active: { overtrain: 0 } }, hormones: { endorphin: { v: 0.5 }, serotonin: { v: 0.3 }, cortisol: { v: 0.4 } } };
  assert.deepEqual(newHurts(n0, now - 1).map((h) => h.text), ['吃完咕噜肉，吃得很舒坦，嘴里还甜丝丝的']);
  const f = feltNow(n0);
  assert.equal(f.full.text, '吃饱了');
  assert.equal(f.loose.text, '身上松快');
  assert.equal(feltNow({ systems: { digestion: { full: 1.1 } } }).full.text, '吃撑了，肚子胀胀的');
  const b = bodyMoodLevels(n0);
  assert.ok(b.sated > 0.5 && b.endorphin > 0.5);
  assert.ok(pullFromLevels(b, BODY_RULES).mood > 2);
  assert.ok(pullFromLevels({ overtrain: 1 }, BODY_RULES).mood < -2);
});

t('坐着的事：用了工具记进动静；读书弹琴静，刷视频越刷越淡、眼睛酸、脑子木；下棋亲近', () => {
  const rows = [];
  assert.deepEqual(noteHobby('/x', 'fish', 'mcp__snowluma__piano', { write: (r, w, k, e) => rows.push({ w, k, ...e }) }), { what: 'piano', minutes: 10 });
  assert.equal(noteHobby('/x', 'fish', 'shelf_read', { ok: false, write: () => rows.push(1) }), null);
  assert.equal(noteHobby('/x', 'fish', 'qq_send', { write: () => rows.push(1) }), null);
  assert.deepEqual(rows, [{ w: 'fish', k: 'hobby', what: 'piano', minutes: 10 }]);
  assert.deepEqual(physioFromMoment({ kind: 'hobby', what: 'read', minutes: 15 }), [{ type: 'hobby', kind: 'read', minutes: 15 }]);
  const s0 = base();
  const read = run(s0, 40, (i) => ({ events: i % 15 === 0 ? [{ type: 'hobby', kind: 'read', minutes: 15 }] : [] }));
  const idle = run(s0, 40);
  assert.ok(read.h.serotonin > idle.h.serotonin && read.h.cortisol < idle.h.cortisol, '读书静下来');
  const binge = run(s0, 150, (i) => ({ events: i % 2 === 0 ? [{ type: 'hobby', kind: 'video', minutes: 2 }] : [] }));
  const v = snapshot(binge).systems.active;
  assert.ok(v.eyes > 0.4 && v.binge > 0.5, `眼睛 ${v.eyes} 刷久 ${v.binge}`);
  const f = feltNow(snapshot(binge));
  assert.ok(f.eyes.lv >= 1 && f.binge.text === '刷久了，脑子有点木');
  const first = run(s0, 1, () => ({ events: [{ type: 'hobby', kind: 'video', minutes: 10 }] }));
  const late = run(binge, 1, () => ({ events: [{ type: 'hobby', kind: 'video', minutes: 10 }] }));
  assert.ok(late.imp.reward - binge.imp.reward < first.imp.reward - s0.imp.reward, '越刷越淡');
  const chess = run(s0, 10, (i) => ({ events: i === 0 ? [{ type: 'hobby', kind: 'chess', minutes: 30 }] : [] }));
  assert.ok(chess.h.oxytocin > idle.h.oxytocin);
  assert.ok(pullFromLevels({ binge: 1 }, BODY_RULES).mood < 0);
});

console.log(`全部通过 ${n} 组`);
