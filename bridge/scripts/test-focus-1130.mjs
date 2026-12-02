// 2026-11-30 老大：「拿着刀在做菜，这个时候她们应该要知道自己应该专注，因为这是很危险的事情；上下楼也是需要注意磕碰」。
// 危险的事（拿刀、热油、开水、上下楼）收着心；走神了身上觉得到；上下楼会磕、抱着东西更容易；做菜回话提一句刀。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createState, step } from '../src/physio/core.js';
import { lapseOf, hazardLapse, DANGER_KINDS } from '../src/physio/acts.js';
import { feltNow } from '../src/body-felt.js';
import { cook, addItems } from '../src/kitchen.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const MIN = 60e3;
const bj = (day, h = 0) => Date.parse(`${day}T00:00:00+08:00`) + h * 3600e3;
const KITCHEN = { room: 'kitchen', floor: 1, outdoors: false, tempC: 18, feelsC: 17, humidity: 55, windLevel: 0, isDay: true };
const CALM = { stress: 0.1, grievance: 0, sleepy: 0.1 };

function run(s, minutes, plan = () => ({})) {
  let cur = s;

  for (let i = 0; i < minutes; i++) {
    const p = plan(i, cur) || {};
    cur = step(cur, { realMs: cur.t + MIN, asleep: false, env: p.env || KITCHEN, levels: p.levels ?? CALM, events: p.events || [] });
  }

  return cur;
}
const base = () => run(createState('fish', bj('2026-11-30', 11)), 30);
const knife = { env: { ...KITCHEN, act: { kind: 'knife', what: '切菜', dish: '青菜面', dishId: 'd1' } } };

t('危险的事收着心：说着话、心事那截只算一半，困和欠觉收不住', () => {
  const s0 = base();
  s0.sleep.debtH = 8;
  const s = run(s0, 2); // 让身体先算一步欠觉
  s.acts.talk = 6;
  const l = lapseOf(s, { stress: 0.7, grievance: 0.5 });

  assert.ok(l.soft > 0.1 && l.fixed > 0, `收得住 ${l.soft}，收不住 ${l.fixed}`);
  assert.ok(Math.abs(l.fixed + l.soft - l.lapse) < 1e-9);
  assert.ok(hazardLapse('knife', l) < l.lapse - 0.04, `拿刀：${hazardLapse('knife', l)} < 平常 ${l.lapse}`);
  assert.equal(hazardLapse('dishes', l), l.lapse, '洗碗不算危险的事');
  assert.ok(hazardLapse('knife', { lapse: 0.5, fixed: 0.5, soft: 0 }) === 0.5, '困得发懵，知道危险也收不住');
  for (const k of ['knife', 'fry', 'boil', 'stairs']) assert.ok(DANGER_KINDS.has(k));
});

t('拿着刀走神，身上觉得到（门槛比平常的心不在焉低）；不拿刀时还是原来那句', () => {
  const s = base();
  s.acts.talk = 6; s.sleep.debtH = 8;
  const cut = run(s, 3, () => ({ ...knife, events: [{ type: 'talk', n: 2 }], levels: { stress: 0.7, grievance: 0.5 } }));
  const felt = feltNow({ systems: { acts: { doing: cut.acts.doing, lapse: cut.acts.lapse } } }, {});

  assert.equal(cut.acts.doing, 'knife');
  assert.ok(felt.danger.lv >= 1 && /手里拿着刀/.test(felt.danger.text), felt.danger.text);
  assert.equal(felt.absent.lv, 0, '拿刀时不再重复说「心不在焉」');
  const fry = feltNow({ systems: { acts: { doing: 'fry', lapse: 0.45 } } }, {});

  assert.match(fry.danger.text, /热油/);
  const wash = feltNow({ systems: { acts: { doing: 'dishes', lapse: 0.5 } } }, {});

  assert.equal(wash.danger.lv, 0);
  assert.match(wash.absent.text, /心有点不在这儿/);
  const focused = feltNow({ systems: { acts: { doing: 'knife', lapse: 0.05 } } }, {});

  assert.equal(focused.danger.lv, 0, '专心切就什么都不说');
});

t('上下楼会磕：困得发懵时一百来层就会出一次；睡够了、专心走，几百层也没事；抱着东西更容易', () => {
  const sleepy = base();
  sleepy.sleep.debtH = 8; sleepy.sleep.S = 0.97;
  const tired = run(sleepy, 6 * 60, (i) => ({ events: i % 10 === 0 ? [{ type: 'stairs', up: 2, down: 2 }] : [] })); // 一百四十来层
  const ev = tired.acts.events.filter((e) => /楼梯/.test(e.text));

  assert.ok(ev.length >= 1, `困着上下楼磕了：${ev.length}`);
  assert.ok((tired.wounds.list || []).some((w) => /脚踝|膝盖|小腿/.test(w.site)), '磕出淤青');
  const rested = run(base(), 6 * 60, (i) => ({ events: i % 10 === 0 ? [{ type: 'stairs', up: 1, down: 1 }] : [] }));

  assert.equal(rested.acts.events.filter((e) => /楼梯/.test(e.text)).length, 0, '睡够了七十来层没事');
  // 抱着东西：同样困，攒得快一半
  const a = run(JSON.parse(JSON.stringify(sleepy)), 1, () => ({ events: [{ type: 'stairs', up: 0, down: 1 }] }));
  const b = run(JSON.parse(JSON.stringify(sleepy)), 1, () => ({ events: [{ type: 'stairs', up: 0, down: 1, carry: '一篮衣服' }] }));

  assert.ok(b.acts.acc.stairDown > a.acts.acc.stairDown * 1.4, `抱着东西 ${b.acts.acc.stairDown} > 空手 ${a.acts.acc.stairDown}`);
});

t('踩空的那句说清怎么回事；刚磕过两天里格外小心', () => {
  const s = base();
  s.sleep.debtH = 8; s.sleep.S = 0.97; s.acts.acc.stairDown = 0.999;
  const hit = run(s, 1, () => ({ events: [{ type: 'stairs', up: 0, down: 1, carry: '垃圾袋' }] }));
  const e = hit.acts.events.at(-1);

  assert.match(e.text, /抱着垃圾袋下楼梯看不见脚下，踩空了一级/);
  const before = hit.acts.acc.stairDown;
  const again = run(hit, 1, () => ({ events: [{ type: 'stairs', up: 0, down: 1 }] }));
  const fresh = run(base(), 0);

  assert.ok(again.acts.acc.stairDown - before < 0.05, '刚踩空，再下楼攒得慢');
  assert.ok(fresh);
});

t('做菜有切的那步，回话里提一句手里拿着刀', () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'focus-'));
  const now = bj('2026-11-30', 11);

  addItems(root, 'owner', [{ name: '青菜', qty: 500, unit: '克' }], { now, skewMs: 0 });
  const r = cook(root, 'fish', { dish: '清炒青菜', uses: [{ name: '青菜', qty: 300, unit: '克' }], how: '洗菜切段 5 分钟，下锅炒 5 分钟' }, { now, skewMs: 0 });

  assert.match(r.text, /手里拿着刀，心思放在手上/);
});

console.log(`\n拿刀和上下楼要专心 11-30：${n} 组全过`);
