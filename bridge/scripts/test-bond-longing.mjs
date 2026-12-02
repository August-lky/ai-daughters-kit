// 2026-11-26 老大「越亲近应该会越想撒娇吧」：亲近度进想念涨速；很满又很亲时那句换成「想跟…黏一会儿」（src/hormones.js）。
import assert from 'node:assert/strict';
import { BOND_LONGING, bondMulOf, createState, feltLine, levels, step } from '../src/hormones.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };
const T0 = Date.parse('2026-11-26T02:00:00Z'); // 北京上午十点，醒着

const grow = (close, persona = 'sister') => {
  let st = createState(undefined, { persona, now: T0 });
  st.peers.owner.lastContact = T0;
  st.bondClose = close === undefined ? undefined : { owner: close, sister: close };

  for (let m = 1; m <= 6 * 60; m += 10) st = step(st, { now: T0 + m * 60e3 });

  return levels(st).longingOwner;
};

t('涨速：亲近 0.5 不变，越亲越快、越生分越慢，没递进来照旧', () => {
  assert.equal(bondMulOf({ bondClose: { owner: 0.5 } }, 'longingOwner'), 1);
  assert.ok(Math.abs(bondMulOf({ bondClose: { owner: 1 } }, 'longingOwner') - 1.3) < 1e-9);
  assert.equal(bondMulOf({ bondClose: { sister: 0 } }, 'longingSister'), BOND_LONGING.low);
  assert.equal(bondMulOf({}, 'longingOwner'), 1);
  const none = grow(undefined), mid = grow(0.5), close = grow(1), far = grow(0);
  assert.ok(Math.abs(none - mid) < 1e-9, '0.5 跟没递一样');
  assert.ok(close > mid && mid > far, `越亲想念越高：${far.toFixed(3)} < ${mid.toFixed(3)} < ${close.toFixed(3)}`);
});

t('那句话：想念很满又很亲才说「想跟…黏一会儿」，不够亲照旧「有点想…」', () => {
  const st = createState(undefined, { persona: 'sister', now: T0 });
  st.h.longingOwner = 0.95;
  st.bondClose = { owner: 0.9, sister: 0.9 };
  assert.match(feltLine(st, null).line, /想跟老大黏一会儿/);
  st.bondClose = { owner: 0.5 };
  assert.match(feltLine(st, null).line, /有点想老大了/);
  st.bondClose = { owner: 0.9 };
  st.h.longingOwner = 0.7;
  assert.match(feltLine(st, null).line, /有点想老大了/, '没那么想：照旧');
});

console.log(`亲近进想念：${n} 组全过`);
