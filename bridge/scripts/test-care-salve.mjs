// 2026-12-19 老爹「先帮大姐治疗一下」：活血化瘀药膏让淤青好得快、冷敷止疼；别的伤不管。
import assert from 'node:assert/strict';
import { SYSTEM as wounds, addWound } from '../src/physio/wounds.js';
import { SYSTEM as care } from '../src/physio/care.js';

const mk = () => {
  const s = { sig: { debtF: 0, illness: 0, pain: 0 }, skin: { dirt: 0, mouth: 0 }, imm: { reserve: 0.85, infect: 0 }, h: {}, sleep: { S: 0.5 }, mus: { fatigue: 0 }, count: {}, t: 0 };
  wounds.init(s); care.init(s);

  return s;
};

const step = (s, min) => { for (let m = 0; m < min; m += 10) { wounds.step(s, { realMs: 0 }, 10); care.step(s, { realMs: 0 }, 10); } };

let pass = 0;
const t = (name, fn) => { fn(); pass += 1; console.log('✅', name); };

t('抹了药膏，淤青半天里比不抹好得快', () => {
  const a = mk(), b = mk();
  addWound(a, 'bruise', 0.2, { site: '脚踝' }); addWound(b, 'bruise', 0.2, { site: '脚踝' });
  care.onEvent(b, { type: 'use', name: '活血化瘀药膏' });
  step(a, 720); step(b, 720);
  assert.ok(b.wounds.list[0].sev < a.wounds.list[0].sev - 0.005, `${b.wounds.list[0].sev} vs ${a.wounds.list[0].sev}`);
});

t('冷敷冰袋：淤青的疼轻一截，两小时后基本退了', () => {
  const a = mk(), b = mk();
  addWound(a, 'bruise', 0.3, { site: '脚踝' }); addWound(b, 'bruise', 0.3, { site: '脚踝' });
  care.onEvent(b, { type: 'use', name: '一次性冷敷冰袋' });
  step(a, 10); step(b, 10);
  assert.ok(b.sig.pain < a.sig.pain * 0.75, `${b.sig.pain} vs ${a.sig.pain}`);
  step(b, 240);
  assert.ok(b.care.coldpack < 0.01);
});

t('药膏不管手上的口子', () => {
  const a = mk(), b = mk();
  addWound(a, 'cut', 0.2, { site: '左手食指' }); addWound(b, 'cut', 0.2, { site: '左手食指' });
  care.onEvent(b, { type: 'use', name: '活血化瘀药膏' });
  step(a, 720); step(b, 720);
  assert.equal(b.wounds.list[0].sev.toFixed(6), a.wounds.list[0].sev.toFixed(6));
});

console.log(`全部通过 ${pass} 组`);
