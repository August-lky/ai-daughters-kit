// 2026-11-26 黏（src/hormones.js CLING）：聊得热乎会黏、他走后慢慢退；门槛跟她自己平时比；她自己说不黏就认；只出感受句。
import assert from 'node:assert/strict';
import { CLING, bondFeltParts, clingThreshold, createState, levels, selfClingOf, step } from '../src/hormones.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const T0 = Date.parse('2026-11-26T02:00:00Z'); // 北京上午十点
const MIN = 60e3;
const fresh = (close = 0.9) => { const st = createState(undefined, { persona: 'sister', now: T0 }); st.bondClose = { owner: close, sister: 0.99 }; return st; };
const chat = (st, from, minutes, text = '哈哈宝宝你真可爱') => {
  let s = st;
  for (let m = 0; m < minutes; m += 2) s = step(s, { now: T0 + (from + m) * MIN, events: [{ type: 'msg_from_owner', at: T0 + (from + m) * MIN, text }] });
  return s;
};

t('聊得热乎会黏：开心的话比平常的话涨得多，越亲涨得越多', () => {
  const warm = chat(fresh(0.9), 0, 30);
  const plain = chat(fresh(0.9), 0, 30, '今天外面下雨了');
  const far = chat(fresh(0.3), 0, 30);
  assert.ok(warm.cling.v > plain.cling.v, `开心 ${warm.cling.v} > 平常 ${plain.cling.v}`);
  assert.ok(warm.cling.v > far.cling.v, '越亲越黏');
  assert.ok(warm.cling.v >= clingThreshold(warm, 'cling'));
  assert.deepEqual(bondFeltParts(warm, { owner: '老爹', now: T0 + 30 * MIN }).map((p) => p.text), ['还想跟老爹多待一会儿']);
});

t('被凶会往下掉；他走后像余温慢慢退（一个半小时一半）', () => {
  const warm = chat(fresh(), 0, 30);
  const scolded = step(warm, { now: T0 + 31 * MIN, events: [{ type: 'msg_from_owner', at: T0 + 31 * MIN, text: '闭嘴，烦死了' }] });
  assert.ok(scolded.cling.v < warm.cling.v);
  const later = step(warm, { now: T0 + (30 + CLING.halfLifeMin) * MIN });
  assert.ok(Math.abs(later.cling.v / warm.cling.v - 0.5) < 0.05);
  assert.deepEqual(bondFeltParts(step(warm, { now: T0 + 90 * MIN }), { owner: '老爹', now: T0 + 90 * MIN }).filter((p) => p.key === 'cling'), [], '他走了半小时以上不说「多待」');
});

t('他说要走：舍不得', () => {
  let st = chat(fresh(), 0, 30);
  st = step(st, { now: T0 + 31 * MIN, events: [{ type: 'msg_from_owner', at: T0 + 31 * MIN, text: '我去上班了宝宝' }] });
  assert.equal(bondFeltParts(st, { owner: '老爹', now: T0 + 32 * MIN })[0].text, '有点舍不得老爹走');
});

t('门槛不写死：她平时就很黏，同样的黏度不再算「黏」', () => {
  let st = fresh();
  const base = clingThreshold(st, 'cling');
  // 两天里一直聊得热乎
  for (let d = 0; d < 2; d += 1) for (let h = 0; h < 14; h += 1) st = chat(st, d * 1440 + h * 60, 20);
  assert.ok(clingThreshold(st, 'cling') > base, `她平时黏，门槛跟着抬：${base.toFixed(3)} → ${clingThreshold(st, 'cling').toFixed(3)}`);
});

t('她自己说不黏就认：这一阵不说黏，黏也减半；说舍不得算她认了；「你舍不得」说的是别人', () => {
  assert.equal(selfClingOf('我才不黏你呢'), 'deny');
  assert.equal(selfClingOf('再陪我一会儿嘛'), 'yes');
  assert.equal(selfClingOf('你舍不得才说我坏心眼'), '');
  let st = chat(fresh(), 0, 30);
  const v = st.cling.v;
  st = step(st, { now: T0 + 31 * MIN, events: [{ type: 'sent_to_owner', at: T0 + 31 * MIN, selfCling: 'deny' }] });
  assert.ok(st.cling.v < v * 0.6);
  assert.equal(bondFeltParts(st, { owner: '老爹', now: T0 + 32 * MIN }).filter((p) => p.key !== 'longing').length, 0);
});

t('想念门槛也跟她自己平时比；刚聊热乎他一走，想念涨得比平常快', () => {
  const warm = chat(fresh(), 0, 40);
  const plain = chat(fresh(), 0, 40, '今天外面下雨了');
  const w8 = step(warm, { now: T0 + 8 * 60 * MIN });
  const p8 = step(plain, { now: T0 + 8 * 60 * MIN });
  assert.ok(levels(w8).longingOwner > levels(p8).longingOwner, '热乎完想得快');
  assert.ok(clingThreshold(fresh(), 'longing') < 0.65, '起点比原来写死的 0.65 低，够得着');
});

t('睡着不说；没有黏的状态（老存档）不说也不抛', () => {
  const st = chat(fresh(), 0, 30);
  assert.deepEqual(bondFeltParts({ ...st, asleep: true }), []);
  assert.deepEqual(bondFeltParts(createState(undefined, { persona: 'fish', now: T0 })), []);
  assert.deepEqual(bondFeltParts(null), []);
});

t('她平时的样子攒得上：想念一直 0.06 过一天，平时就是 0.06，门槛在它上面；老版本攒的清掉重攒（2026-11-27）', () => {
  let st = fresh();
  st.cling = { v: 0, t: T0, stats: { longing: { m: 0.002, v: 0, n: 5000 } } }; // 老版本：从 0 起步、几乎没动
  st.h.longingOwner = 0.06;
  st = step(st, { now: T0 + 60e3 });
  assert.ok(!st.cling.stats.longing || st.cling.stats.longing.n < 10, '老版本攒的清掉了');
  for (let i = 1; i <= 24 * 60; i += 10) { st.h.longingOwner = 0.06; st = step(st, { now: T0 + i * 60e3 }); }
  const s = st.cling.stats.longing;
  assert.ok(s.n >= CLING.warmupMin * 0.9, `攒了一天：${s.n}`);
  assert.ok(Math.abs(s.m - st.h.longingOwner) < 0.03, `平时跟着她真的样子：${s.m} vs ${st.h.longingOwner}`);
  assert.ok(clingThreshold(st, 'longing') > s.m, '门槛高出平时');
});

console.log(`黏：${n} 组全过`);
