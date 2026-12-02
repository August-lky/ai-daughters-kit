// 2026-11-21 定时唤醒切成激素（src/hormone-wake.js + 姐姐 nextHeartbeatAt 的 fallbackMin）
import assert from 'node:assert/strict';
import { wakeUrges, urgeLine, hormoneWakeOn, lurkChanceFromHormone } from '../src/hormone-wake.js';
import { nextHeartbeatAt } from '../sister/sister.mjs';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };

t('只有想找人、想去群里、想逛想写想发的才叫醒', () => {
  assert.deepEqual(wakeUrges({ would: ['sticker', 'ownerPing', 'nap', 'groupChat'] }), ['ownerPing', 'groupChat']);
  assert.deepEqual(wakeUrges({ would: [] }), []);
  assert.deepEqual(wakeUrges(null), []);
});

t('醒来那句是心里的事实，不是命令', () => {
  assert.equal(urgeLine(['ownerPing', 'groupChat'], { owner: '老爹' }), '这会儿心里：想找老爹了；想去群里看看。');
  assert.equal(urgeLine(['sisterPing'], { sister: '小鲸鱼' }), '这会儿心里：想找小鲸鱼了。');
  assert.equal(urgeLine([]), '');
});

t('开关：激素关了或 config 关了就不叫', () => {
  assert.equal(hormoneWakeOn({}, true), true);
  assert.equal(hormoneWakeOn({ hormoneWake: { enabled: false } }, true), false);
  assert.equal(hormoneWakeOn({}, false), false);
});

t('姐姐路过群按「想去群里看看」：半小时里会想去的概率，夹在 0.05～0.9', () => {
  assert.equal(lurkChanceFromHormone({ p: {} }), null);
  assert.ok(Math.abs(lurkChanceFromHormone({ p: { groupChat: 0.018 } }) - (1 - 0.982 ** 30)) < 1e-9);
  assert.equal(lurkChanceFromHormone({ p: { groupChat: 0 } }), 0.05);
  assert.equal(lurkChanceFromHormone({ p: { groupChat: 0.5 } }), 0.9);
});

t('姐姐下次醒：自己定的照旧；没定时激素开着只留六小时兜底，不再 60～120 分钟随机', () => {
  const now = Date.parse('2026-11-21T04:00:00Z');
  assert.equal(nextHeartbeatAt(now, 0, 30) - now, 30 * 60e3);
  assert.equal(nextHeartbeatAt(now, 0, null, () => 0.5, { fallbackMin: 360 }) - now, 360 * 60e3);
  assert.equal(nextHeartbeatAt(now, 0, null, () => 0.5) - now, 90 * 60e3, '激素关着照旧随机');
  assert.equal(nextHeartbeatAt(now, 0, 45, () => 0.5, { fallbackMin: 360 }) - now, 45 * 60e3, '她定的优先');
});

console.log(`全部通过 ${n} 组`);
