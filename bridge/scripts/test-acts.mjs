// 2026-11-21 手上的事（src/physio/acts.js）：动作、走神、出岔子、身体和心情跟着变；shadow 认动作（actOf / actOnceEvents）；岔子落到厨房（act-sides.js）；她看得到（body-felt）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createState, snapshot, step } from '../src/physio/core.js';
import { lapseOf } from '../src/physio/acts.js';
import { actOf, actOnceEvents, cookKind } from '../src/physio/shadow.js';
import { applyActSides } from '../src/act-sides.js';
import { feltNow, newHurts } from '../src/body-felt.js';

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

const base = () => run(createState('fish', bj('2026-11-21', 11)), 30);
// 2026-11-27 校准后边说话边做只算一点走神；要出岔子得真心不在焉：欠一大截觉、困得不行
const tired = () => { const s = base(); s.sleep.debtH = 8; s.sleep.S = 0.97; return s; };
const knife = (extra = {}) => ({ env: { ...KITCHEN, act: { kind: 'knife', what: '切肉腌上', dish: '咕噜肉', dishId: 'd1' } }, ...extra });
const cuts = (s) => (s.wounds?.list || []).filter((w) => w.kind === 'cut').length;

t('专心切二十分钟菜：不出事；边切边回消息、又困：切到手，伤口带怎么回事', () => {
  const calm = run(base(), 20, () => knife());

  assert.equal(cuts(calm), 0, '专心切菜不出事');
  assert.ok(calm.acts.lapse < 0.1, `专心：走神 ${calm.acts.lapse}`);
  // 2026-11-27 校准降了（边说话边做只算一点、底子降）：压力大、心里有疙瘩、又一直说着话，切两个钟头才会出一次
  const busy = run(tired(), 90, /* 2026-11-30 拿刀会收着心：说着话、心事那截只算一半，60→90 分钟 */ () => knife({ events: [{ type: 'talk', n: 6 }], levels: { stress: 0.7, grievance: 0.5 } }));

  assert.ok(cuts(busy) >= 1, '心不在焉切菜切到手');
  const w = busy.wounds.list.find((x) => x.kind === 'cut');

  assert.match(w.how, /切肉腌上的时候走了下神，刀一偏切到左手/);
  assert.match(w.site, /左手/);
  assert.ok(busy.acts.why.includes('困') || busy.acts.why.includes('欠觉'), `原因：${busy.acts.why}`);
});

t('走神原因：困、欠觉、边说话边做、压力、疙瘩……各有份，最多 0.9', () => {
  const s = base();
  const quiet = lapseOf(s, CALM);
  const loud = lapseOf({ ...s, acts: { ...s.acts, talk: 3 }, endo: { sleepy: 0.95 }, sig: { ...s.sig, debtF: 1 } }, { stress: 0.9, grievance: 0.9 }, { hurry: true });

  assert.ok(quiet.lapse < 0.05);
  assert.ok(loud.lapse === 0.9, `封顶：${loud.lapse}`);
  assert.ok(loud.why.length === 3 && loud.why.includes('困'));
});

t('站着做饭：不算久坐；炒菜一身油烟；闻着饭香更饿；专心做久了有点顺手的快乐', () => {
  const sit = run(base(), 90, () => ({ env: KITCHEN }));
  const cook = run(base(), 90, () => ({ env: { ...KITCHEN, act: { kind: 'fry', what: '下锅炒', dish: '番茄炒蛋', dishId: 'd2' } } }));
  const a = snapshot(sit), b = snapshot(cook);

  assert.ok(b.systems.musculo.sittingMin < a.systems.musculo.sittingMin, '站着干活不算久坐');
  assert.ok(b.systems.skin.dirt > a.systems.skin.dirt, '炒菜一身油烟');
  assert.ok(cook.h.ghrelin > sit.h.ghrelin, '闻着饭香更饿');
  assert.ok(cook.imp.reward > sit.imp.reward, '专心做饭的那点快乐');
});

// 2026-11-29 疼对走神调轻，60 → 75 分钟；2026-11-30 守着热油会收着心（说着话、心事只算一半），75 → 150 分钟
t('出岔子吓一跳、心里难受，疼跟着来；岔子落到厨房（炒糊了），她看得到', () => {
  const pre = tired();
  const s = run(pre, 150, () => ({ env: { ...KITCHEN, act: { kind: 'fry', what: '裹粉下锅炸', dish: '咕噜肉', dishId: 'd1' } }, events: [{ type: 'talk', n: 6 }], levels: { stress: 0.95, grievance: 0.95 } })); // 2026-11-27 校准降了，走神很厉害炸两个多钟头才出

  assert.ok(s.acts.events.length >= 1, '出过岔子');
  assert.ok(s.acts.sides.some((x) => x.type === 'flaw'), '走神炒糊了');
  assert.ok((s.wounds.list || []).some((w) => w.kind === 'burn' && /油星/.test(w.how)), '油星溅到手背');
  const hurts = newHurts(snapshot(s), pre.t);

  assert.ok(hurts.some((h) => /油星/.test(h.text)) && hurts.some((h) => /糊/.test(h.text)), hurts.map((h) => h.text).join(' / '));
  assert.ok(feltNow(snapshot(s), {}).danger?.lv >= 1, '守着热油走神她自己觉得到（2026-11-30 危险的事走神单独一句）');

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acts-'));

  try {
    fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
    fs.writeFileSync(path.join(root, '共享', '家', '厨房.json'), JSON.stringify({ items: [{ name: '饭碗', qty: 4, unit: '个', kind: '茶具餐具' }], dishes: [], cooking: [{ id: 'd1', dish: { id: 'd1', name: '咕噜肉', by: 'fish' }, timeline: [] }], sink: [] }));
    const got = applyActSides(root, 'fish', [{ type: 'flaw', dishId: 'd1', flaw: '有点糊', at: 1 }, { type: 'break', what: '碗', at: 2 }]);
    const k = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '厨房.json'), 'utf8'));

    assert.equal(got, 2);
    assert.equal(k.cooking[0].dish.flaw, '有点糊');
    assert.equal(k.items[0].qty, 3, '摔了一只碗');
    assert.match(fs.readFileSync(path.join(root, '共享', '家', '厨房日志.jsonl'), 'utf8'), /摔了一只碗/);
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

t('熟练了少出事：同样走神，切过很多菜的攒得慢', () => {
  const plan = () => knife({ events: [{ type: 'talk', n: 1 }], levels: { stress: 0.6 } });
  const fresh = run(base(), 60, plan);
  const pro = base();

  pro.acts.skill.knife = 600;
  const after = run(pro, 60, plan);

  assert.ok(cuts(after) <= cuts(fresh), `新手 ${cuts(fresh)} 刀，熟手 ${cuts(after)} 刀`);
  assert.ok((after.acts.acc.cut || 0) + cuts(after) < (fresh.acts.acc.cut || 0) + cuts(fresh));
});

t('吃：烫的东西吃急了烫舌尖；吃鱼走神卡刺；凉的不烫', () => {
  const hungry = (extra) => run(tired(), 120, () => ({ env: { ...KITCHEN, act: { kind: 'eat', what: '吃饭', ...extra } }, events: [{ type: 'talk', n: 2 }], levels: { stress: 0.6 } }));
  const hot = hungry({ dish: '红烧鱼', hot: true, fishy: true });

  assert.ok(hot.wounds.list.some((w) => w.site === '舌尖') || hot.acts.events.some((e) => e.kind === 'bone'), hot.acts.events.map((e) => e.text).join(' / '));
  const cold = hungry({ dish: '沙拉', hot: false, fishy: false });

  assert.ok(!cold.wounds.list.some((w) => w.site === '舌尖'), '凉的不烫嘴');
});

t('洗澡：泡久了又困，站起来眼前一黑；半夜迷糊去厕所踢到脚趾', () => {
  const sleepyLv = { stress: 0.2, sleepy: 0.9 };
  let s = base();

  s.endo.sleepy = 0.9;
  s = step(s, { realMs: s.t + MIN, env: { ...KITCHEN, room: 'bath' }, levels: sleepyLv, events: [{ type: 'actOnce', kind: 'standup', soakMin: 40 }, { type: 'talk', n: 2 }] });
  s.endo.sleepy = 0.9;
  s = step(s, { realMs: s.t + MIN, env: { ...KITCHEN, room: 'bath' }, levels: sleepyLv, events: [{ type: 'actOnce', kind: 'standup', soakMin: 40 }, { type: 'talk', n: 2 }] });
  assert.ok(s.acts.events.some((e) => /眼前一黑/.test(e.text)), '泡 40 分钟又困：站起来眼前一黑');
});

t('shadow 认动作：灶上那一步、吃什么烫不烫、洗澡洗没洗头、走路；一下子的事', () => {
  const now = bj('2026-11-21', 12), who = 'sister';
  const kitchen = { cooking: [{ id: 'c1', dish: { name: '面包', by: who }, timeline: [{ do: '和面揉面', start: now - 5 * MIN, end: now + 15 * MIN, wait: false }, { do: '烤', start: now + 15 * MIN, end: now + 45 * MIN, wait: true }] }] };

  assert.equal(cookKind('裹粉下锅炸'), 'fry'); assert.equal(cookKind('切块焯水'), 'knife'); assert.equal(cookKind('擀皮包'), 'knead');
  const a = actOf({ room: 'kitchen', busy: { task: true, what: '和面揉面', until: now + 15 * MIN } }, kitchen, null, { who, nowHost: now });

  assert.deepEqual([a.kind, a.dish, a.dishId], ['knead', '面包', 'c1']);
  const eat = actOf({ room: 'kitchen', text: '在长桌边吃红烧鲈鱼', busy: { task: true, what: '吃饭', until: now + 10 * MIN } }, null, { dishes: { 红烧鲈鱼: { at: now - 5 * MIN } } }, { who, nowHost: now });

  assert.deepEqual([eat.kind, eat.hot, eat.fishy], ['eat', true, true]);
  assert.equal(actOf({ room: 'bath', text: '在冲澡，洗头', busy: { task: true, what: '冲澡', until: now + 5 * MIN } }, null, null, { who, nowHost: now }).hair, true);
  assert.equal(actOf({ room: 'living', busy: { walkUntil: now + MIN, until: now + MIN } }, null, null, { who, nowHost: now }).kind, 'walk');
  assert.equal(actOf({ room: 'living', doing: 'sleep', busy: { task: true, what: '吃饭', until: now + MIN } }, null, null, { who, nowHost: now }), null, '睡着不算');
  const once = actOnceEvents({ room: 'kitchen' }, kitchen, null, { who, prevHost: now + 44 * MIN, nowHost: now + 45 * MIN });

  assert.equal(once[0]?.kind, 'oven', '烤好那一下她在厨房：拿烤盘');
  assert.equal(actOnceEvents({ room: 'living' }, kitchen, null, { who, prevHost: now + 44 * MIN, nowHost: now + 45 * MIN }).length, 0, '人不在厨房不算');
  const soak = actOnceEvents({ room: 'bath' }, null, { what: '泡澡', until: now, firstSeen: now - 30 * MIN }, { who, prevHost: now - MIN, nowHost: now + 1 });

  assert.equal(soak[0]?.kind, 'standup'); assert.ok(soak[0].soakMin >= 29);
  assert.equal(actOnceEvents({ busy: { task: true, what: '上厕所', until: now + 3 * MIN } }, null, null, { who, prevHost: now - MIN, nowHost: now, bjHour: 3 })[0]?.kind, 'nightToilet');
});

console.log(`\n全部通过 ${n} 组`);
