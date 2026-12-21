// 2026-11-21 身上的感觉（src/body-felt.js）+ 舌头接上（tongue.js tastedLine）+ 伤口接上时清一次（wounds.js liveReset）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createBodyFelt, feltNow, levelOf, newHurts, bodyMoodLevels, physioWake } from '../src/body-felt.js';
import { foodFromTaste, mergeEats } from '../src/physio/shadow.js';
import { advancePush, emptyPush } from '../src/mood.js';
import { sleepEndedNow } from '../sister/sister.mjs';
import { SYSTEM as URINARY } from '../src/physio/urinary.js';
import { COMMON as PC } from '../src/physio/params.js';
import { tastedLine, tasteDish } from '../src/tongue.js';
import { SYSTEM as WOUNDS } from '../src/physio/wounds.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'body-felt-'));
const write = (now) => fs.writeFileSync(path.join(dir, 'physio-fish.json'), JSON.stringify({ now }));
const base = (o = {}) => ({
  pain: 0.2,
  systems: {
    digestion: { hunger: 0.3 }, urinary: { thirst: 0 }, skin: { cold: 0, hot: 0 }, immune: { fever: 0, inflammation: 0 },
    musculo: { fatigue: 0, stiff: 0, soreness: 0 }, wounds: { pain: 0, list: [] }, reproductive: { phase: 'follicular', day: 8, cramps: 0 },
    ...o,
  },
});

t('滞回：进门槛 0.55，掉到 0.5 以下才算没了', () => {
  assert.equal(levelOf(0.56, [0.55, 0.7]), 1);
  assert.equal(levelOf(0.52, [0.55, 0.7], 1), 1);
  assert.equal(levelOf(0.49, [0.55, 0.7], 1), 0);
  assert.equal(levelOf(0.72, [0.55, 0.7], 1), 2);
  assert.equal(levelOf(NaN, [0.5]), 0);
});

t('疼按原始疼分三级（2026-11-27）：0.3 不说，0.5 有点疼，0.7 疼得分心，0.9 疼得厉害；发炎的口子算最疼的那处', () => {
  assert.equal(feltNow(base({}), {}).pain.lv, 0);
  const n1 = base({ wounds: { pain: 0.3, list: [{ what: '淤青', site: '膝盖', sev: 0.3, at: 1 }] } });
  n1.pain = 0.3;
  assert.equal(feltNow(n1).pain.lv, 0);
  n1.pain = 0.5;
  let f = feltNow(n1);
  assert.equal(f.pain.lv, 1);
  assert.match(f.pain.text, /膝盖那块淤青有点疼/);
  assert.equal(f.pain.remind, true);
  n1.pain = 0.7;
  assert.match(feltNow(n1).pain.text, /疼得有点分心/);
  n1.pain = 0.9;
  assert.match(feltNow(n1).pain.text, /^疼得厉害/);
  const n2 = base({ wounds: { pain: 0.36, list: [{ what: '淤青', site: '膝盖', sev: 0.25, at: 1 }, { what: '切口', site: '左手中指', sev: 0.16, infected: true, at: 2 }] } });
  n2.pain = 0.5;
  assert.match(feltNow(n2).pain.text, /左手中指那道切口红肿了/);
});

t('缺觉头昏脑涨（2026-11-27）：sleep.fog 分三级，睡着不说', () => {
  const n = base({});
  n.sleep = { asleep: false, fog: 0.2 };
  assert.equal(feltNow(n).fog.lv, 0);
  n.sleep.fog = 0.4;
  assert.match(feltNow(n).fog.text, /发木/);
  n.sleep.fog = 0.6;
  assert.match(feltNow(n).fog.text, /头昏脑涨/);
  n.sleep = { asleep: true, fog: 0.9 };
  assert.equal(feltNow(n).fog.lv, 0);
});

t('变了才说，没变不重复，每个会话各说各的', () => {
  write(base({ digestion: { hunger: 0.6 } }));
  const bf = createBodyFelt(dir, 'fish');
  const now = Date.now();
  assert.equal(bf.take({ key: 'a', now }), '【身上】有点饿了\n\n');
  assert.equal(bf.take({ key: 'a', now: now + 60e3 }), '');
  assert.equal(bf.take({ key: 'b', now: now + 60e3 }), '【身上】有点饿了\n\n');
  assert.equal(bf.take({ key: 'a', sid: 'new', now: now + 60e3 }), '【身上】有点饿了\n\n');
  write(base({ digestion: { hunger: 0.2 } }));
  assert.equal(bf.take({ key: 'a', now: now + 120e3 }), '【身上】不饿了\n\n');
  assert.equal(bf.take({ key: 'a', now: now + 180e3 }), '');
});

t('一直饿着三小时提一次；僵不提醒', () => {
  write(base({ digestion: { hunger: 0.75 }, musculo: { fatigue: 0, stiff: 0.7, soreness: 0 } }));
  const bf = createBodyFelt(dir, 'fish');
  const now = Date.now();
  assert.equal(bf.take({ key: 'a', now }), '【身上】饿了；坐久了，身上有点僵\n\n');
  assert.equal(bf.take({ key: 'a', now: now + 3600e3 }), '');
  assert.equal(bf.take({ key: 'a', now: now + 3.1 * 3600e3 }), '【身上】还是饿了\n\n');
});

t('例假：第几天，换一天说一次，走了说一句', () => {
  write(base({ reproductive: { phase: 'menses', day: 2, cramps: 0 } }));
  const bf = createBodyFelt(dir, 'fish');
  const now = Date.now();
  assert.equal(bf.take({ key: 'a', now }), '【身上】来着例假（第 2 天）\n\n');
  assert.equal(bf.take({ key: 'a', now: now + 60e3 }), '');
  write(base({ reproductive: { phase: 'menses', day: 3, cramps: 0 } }));
  assert.equal(bf.take({ key: 'a', now: now + 120e3 }), '【身上】来着例假（第 3 天）\n\n');
  write(base({ reproductive: { phase: 'follicular', day: 6, cramps: 0 } }));
  assert.equal(bf.take({ key: 'a', now: now + 180e3 }), '【身上】例假走了\n\n');
});

t('新出的伤当时说一句，旧的不翻', () => {
  const now = Date.now();
  assert.deepEqual(newHurts(base({ wounds: { pain: 0.2, list: [{ what: '淤青', site: '膝盖', at: now - 9 * 3600e3 }] } }), now - 6 * 3600e3), []);
  write(base({ wounds: { pain: 0.2, list: [{ what: '淤青', site: '膝盖', at: now - 9 * 3600e3 }] } }));
  const bf = createBodyFelt(dir, 'fish');
  assert.equal(bf.take({ key: 'a', now }), '');
  write(base({ wounds: { pain: 0.2, list: [{ what: '淤青', site: '膝盖', at: now - 9 * 3600e3 }, { what: '切口', site: '手指', at: now + 5e3 }] } }));
  assert.equal(bf.take({ key: 'a', now: now + 60e3 }), '【身上】刚才切菜时手指划了个小口子\n\n');
  assert.equal(bf.take({ key: 'a', now: now + 120e3 }), '');
});

t('读不到、太旧、关着都不说', () => {
  const bf = createBodyFelt(path.join(dir, 'nope'), 'fish');
  assert.equal(bf.take({ key: 'a' }), '');
  write(base({ digestion: { hunger: 0.9 } }));
  const old = (Date.now() - 20 * 60e3) / 1000;
  fs.utimesSync(path.join(dir, 'physio-fish.json'), old, old);
  assert.equal(createBodyFelt(dir, 'fish').take({ key: 'a' }), '');
  write(base({ digestion: { hunger: 0.9 } }));
  assert.equal(createBodyFelt(dir, 'fish').take({ key: 'a', enabled: false }), '');
});

t('伤口：存档里影子期的伤接上时清一次，新状态不清', () => {
  const s = { sig: { pain: 0, debtF: 0, illness: 0 }, imm: { reserve: 0.8 }, skin: { dirt: 0 }, t: 0, wounds: { list: [{ kind: 'bruise', site: '膝盖', sev: 0.2, at: 1, coverLeft: 0, inf: 0 }], kitchen: 0.9, stairs: 0.7, coldMin: 0, n: 5, healed: 1 } };
  WOUNDS.step(s, { realMs: 2 }, 1);
  assert.equal(s.wounds.list.length, 0);
  assert.equal(s.wounds.kitchen, 0);
  assert.equal(s.wounds.liveReset, true);
  // 2026-11-27 做饭出岔子只走 acts.js：伤口这边做一顿饭不再攒「手滑」
  const k = { sig: { pain: 0, debtF: 1, illness: 0 }, imm: { reserve: 0.8 }, skin: { dirt: 0 }, t: 0, mus: { fatigue: 1 } };
  WOUNDS.init(k);
  for (let i = 0; i < 10; i++) WOUNDS.onEvent(k, { type: 'activity', kind: 'cook' }, { realMs: 10 + i });
  assert.equal(k.wounds.list.length, 0);
  const f = { sig: { pain: 0, debtF: 0, illness: 0 }, imm: { reserve: 0.8 }, skin: { dirt: 0 }, t: 0 };
  WOUNDS.init(f);
  WOUNDS.onEvent(f, { type: 'wound', kind: 'cut', sev: 0.2 }, { realMs: 5 });
  WOUNDS.step(f, { realMs: 6 }, 1);
  assert.equal(f.wounds.list.length, 1);
  assert.equal(WOUNDS.view(f).list[0].at, 5);
});

t('舌头：吃的、做时尝的、茶各一句；一样东西不说「X是它自己来的」', () => {
  const r = tasteDish(path.resolve('.'), '咕噜肉', {});
  assert.ok(r && !/是咕噜肉来的/.test(r.taste.sentence));
  assert.match(tastedLine({ kind: 'eat', sentence: '甜。' }), /^\n嘴里尝到：甜。$/);
  assert.match(tastedLine({ kind: 'cook-taste', sentence: '咸。' }), /做的时候尝了一口：咸。/);
  assert.match(tastedLine({ kind: 'tea', sips: [{ what: '红茶', sentence: '涩。' }] }), /红茶——涩。/);
  assert.equal(tastedLine(null), '');
});

t('困、想上厕所、想上大号走身上那句；憋不住替她去了说一声', () => {
  const now = Date.now();
  const n = base({ endocrine: { pineal: { sleepy: 0.75 } }, digestion: { hunger: 0.3, colon: 1.1 }, urinary: { thirst: 0, lastAutoAt: 0 } });
  n.water = { bladder: 360 };
  write(n);
  const bf = createBodyFelt(dir, 'fish');
  assert.equal(bf.take({ key: 'a', now }), '【身上】困了；想上厕所了；憋得慌，得赶紧去上大号\n\n');
  assert.equal(bf.sleepy(), true);
  const n2 = base({ endocrine: { pineal: { sleepy: 0.75 } }, digestion: { hunger: 0.3, colon: 1.1 }, urinary: { thirst: 0, lastAutoAt: now + 5e3 } });
  n2.water = { bladder: 20 };
  write(n2);
  assert.equal(bf.take({ key: 'a', now: now + 60e3 }), '【身上】刚才实在憋不住了，赶紧去了趟厕所\n\n');
  const n3 = base({ endocrine: { pineal: { sleepy: 0.9 } } });
  n3.sleep = { asleep: true };
  assert.equal(feltNow(n3).sleepy.lv, 0);
});

t('膀胱：醒着到 350 不再自动去，憋到 holdMax 才替她去；她自己上厕所清空', () => {
  const s = { water: { deficit: 0, bladder: 400 }, act: 0, resp: { rate: 14 }, temp: { eff: 21 }, sig: { caffF: 0, pain: 0 }, count: {} };
  URINARY.init(s);
  URINARY.step(s, { asleep: false, realMs: 1 }, 1);
  assert.ok(s.water.bladder > 400);
  s.water.bladder = PC.bladderHoldMax;
  URINARY.step(s, { asleep: false, realMs: 99 }, 1);
  assert.ok(s.water.bladder < 30);
  assert.equal(URINARY.view({ ...s, sleep: { asleep: false } }).lastAutoAt, 99);
  s.water.bladder = 300;
  URINARY.onEvent(s, { type: 'pee' });
  assert.equal(s.water.bladder, 20);
});

t('舌头营养：一锅按一人份折，算得太少回表；同一顿只吃一次', () => {
  const f = foodFromTaste({ kind: 'eat', what: '咕噜肉', mass: 1050, nutrients: { carb_g: 150, protein_g: 100, fat_g: 90 } });
  assert.ok(Math.abs(f.carbs - 50) < 0.01 && Math.abs(f.protein - 100 / 3) < 0.01 && f.fromTongue);
  assert.equal(foodFromTaste({ kind: 'eat', what: '咕噜肉', mass: 300, nutrients: { carb_g: 1, protein_g: 1, fat_g: 0 } }), null);
  // 2026-11-26：做的时候记了一锅两份（share 0.5）：307 克的炒米粉两人分，各算一半（原来各算整锅）
  const half = foodFromTaste({ kind: 'eat', what: '江西炒米粉', mass: 307, share: 0.5, nutrients: { carb_g: 80, protein_g: 20, fat_g: 16 } });
  assert.ok(Math.abs(half.carbs - 40) < 0.01 && Math.abs(half.fat - 8) < 0.01, '按她那一份');
  const whole = foodFromTaste({ kind: 'eat', what: '江西炒米粉', mass: 307, nutrients: { carb_g: 80, protein_g: 20, fat_g: 16 } });
  assert.ok(Math.abs(whole.carbs - 80) < 0.01, '没记份数的照旧');
  const m = mergeEats([{ type: 'eat', what: '咕噜肉' }, { type: 'tasteEat', what: '咕噜肉', food: f }, { type: 'drink', what: '水' }]);
  assert.deepEqual(m.events.map((e) => e.type), ['drink', 'eat']);
  assert.equal(m.events[1].food, f);
  const h = mergeEats([{ type: 'eat', what: '饭' }]);
  assert.equal(h.events.length, 0);
  const h2 = mergeEats([], h.pending);
  assert.deepEqual(h2.events, [{ type: 'eat', what: '饭' }]);
  const h3 = mergeEats([{ type: 'tasteEat', what: '饭', food: f }], h.pending);
  assert.equal(h3.events[0].food, f);
});

t('身体给心情的那份：疼、饿、皮质醇高往下压，催产素托一下；睡着不推', () => {
  const n = base({ digestion: { hunger: 0.9 }, endocrine: { pineal: { sleepy: 0 } } });
  n.pain = 1;
  n.hormones = { serotonin: { v: 0.26 }, cortisol: { v: 0.9 }, oxytocin: { v: 0.1 }, dopamine: { v: 0.27 } };
  const b = bodyMoodLevels(n);
  assert.equal(b.pain, 1);
  assert.equal(b.cortisolHigh, 1);
  const p0 = { ...emptyPush(0), at: 1 };
  const withBody = advancePush(p0, { grievance: 0 }, 1 + 20 * 60e3, b);
  const noBody = advancePush(p0, { grievance: 0 }, 1 + 20 * 60e3, null);
  assert.ok(withBody.mood < noBody.mood - 1);
  assert.ok(withBody.dims.worry > noBody.dims.worry);
  assert.equal(advancePush(p0, null, 1 + 20 * 60e3, b).mood, 0);
  assert.equal(bodyMoodLevels(null), null);
});

t('醒：憋醒、睡够了看身体核心；读不到照旧', () => {
  const n = base({ endocrine: { pineal: { sleepy: 0.05 } }, urinary: { nightWakeMl: 450 } });
  n.water = { bladder: 460 };
  n.hormones = { melatonin: { v: 0.1 } };
  write(n);
  const pw = physioWake(dir, 'fish'); // 2026-11-28 还带 restless / collapsed / comfort（睡得舒不舒服）
  assert.deepEqual({ bladder: pw.bladder, rested: pw.rested, restless: pw.restless, collapsed: pw.collapsed }, { bladder: true, rested: true, restless: false, collapsed: false });
  assert.equal(physioWake(path.join(dir, 'nope'), 'fish'), null);
  const now = Date.now();
  const sleep = { since: now - 3 * 3600e3, until: now + 5 * 3600e3, minUntil: now - 3600e3, natural: true };
  assert.equal(sleepEndedNow(sleep, now, null, undefined, { bladder: true, rested: false }), true);
  assert.equal(sleepEndedNow(sleep, now, null, undefined, { bladder: false, rested: false }), false);
  assert.equal(sleepEndedNow(sleep, now, null, undefined, { bladder: false, rested: true }), true);
  assert.equal(sleepEndedNow({ ...sleep, natural: false }, now, null, undefined, { bladder: false, rested: true }), false);
});

t('身体层接上：用脑累、不得劲、累心、发懵进【身上】；变了才说；心跳快走身体核心（2026-11-26）', () => {
  const organs = {
    energy: { energy: 0.1, asleep: false, feltOn: { drained: true } },
    sick: { feltOn: { off: true } },
    load: { feltOn: { weary: true } },
    wave: { stage: 'beta', stageMin: 300, asleep: false },
  };
  fs.writeFileSync(path.join(dir, 'body-fish.json'), JSON.stringify({ organs }));
  write(base());
  const f = createBodyFelt(dir, 'fish');
  const a = f.take({ key: 'k', sid: 'body' });
  assert.match(a, /脑子有点转不动了/);
  assert.match(a, /身上有点不得劲/);
  assert.match(a, /最近有点累心/);
  assert.doesNotMatch(a, /沉在手头/, '专心是醒着的常态，不说');
  assert.equal(f.take({ key: 'k', sid: 'body' }), '', '没变不重复');
  organs.energy.feltOn = { tired: true };
  organs.wave = { stage: 'theta', stageMin: 10, asleep: false };
  fs.writeFileSync(path.join(dir, 'body-fish.json'), JSON.stringify({ organs }));
  const b = f.take({ key: 'k', sid: 'body' });
  assert.match(b, /用脑用得有点累/);
  assert.match(b, /人有点发懵/);
  const calm = feltNow({ ...base(), hr: 110, act: 0.1, hormones: { adrenaline: { v: 0.1 } } });
  assert.equal(calm.racing.lv, 0, '肾上腺素不高：心率高也不算心慌（多半在动）');
  const racing = feltNow({ ...base(), hr: 104, act: 0.1, hormones: { adrenaline: { v: 0.3 } } });
  assert.equal(racing.racing.text, '心口怦怦跳');
  fs.rmSync(path.join(dir, 'body-fish.json'));
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`全部通过 ${n} 组`);

t('12-19 一个钟头以上的伤不说刚才，说钟点', async () => {
  const { hurtLine } = await import('../src/body-felt.js');
  const now = Date.now();
  assert.match(hurtLine({ at: now - 20 * 60e3, text: '下楼梯踩空了一级' }, now), /^刚才下楼梯/);
  const old = hurtLine({ at: now - 20 * 3600e3, text: '下楼梯踩空了一级' }, now);
  assert.match(old, /^早先（(今天|昨天) \d\d:\d\d）下楼梯踩空了一级，是那一回的事$/);
  assert.doesNotMatch(old, /刚才/);
});
