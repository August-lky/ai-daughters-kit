// 测 src/queue-coalesce.js：DSH 断线攒下的补投队列，同一会话的多次唤醒并成一次。
// 用法：node scripts/test-queue-coalesce.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { coalesceQueuedWakes, mergeWakePrefixes } from '../src/queue-coalesce.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log(`ok ${n} - ${name}`); };

t('0 或 1 次唤醒原样返回', () => {
  assert.deepEqual(coalesceQueuedWakes([]), { items: [], merged: 0 });
  const one = [{ promptText: 'a', wakeReason: 'family' }];
  const r = coalesceQueuedWakes(one);
  assert.equal(r.merged, 0);
  assert.deepEqual(r.items, one);
  assert.notEqual(r.items, one, '返回新数组，不改原队列');
});

t('20 次唤醒并成 1 次，原因取最后一次', () => {
  const items = Array.from({ length: 20 }, (_, i) => ({ promptText: `p${i}`, wakeReason: i === 19 ? 'speaker:老大' : 'family', wakePrefix: '' }));
  const r = coalesceQueuedWakes(items);
  assert.equal(r.merged, 19);
  assert.equal(r.items.length, 1);
  assert.equal(r.items[0].wakeReason, 'speaker:老大');
  assert.equal(r.items[0].promptText, 'p19');
});

t('不是唤醒的条目原样保留、顺序不变，并好的唤醒放在最后一次唤醒的位置', () => {
  const items = [
    { promptText: 'w1', wakeReason: 'family' },
    { promptText: 'silent1', silent: true },
    { promptText: 'w2', wakeReason: 'question' },
    { promptText: 'media1', media: ['img.png'] },
  ];
  const r = coalesceQueuedWakes(items);
  assert.equal(r.merged, 1);
  assert.deepEqual(r.items.map((x) => x.promptText), ['silent1', 'w2', 'media1']);
  assert.equal(r.items[1].wakeReason, 'question');
});

t('附言全带上、按段去重，最新的状态句排在后面', () => {
  const a = '【妈妈留言】记得喝水\n\n老爹不在家（15:01）';
  const b = '老爹不在家（15:05）\n\n【抖音】有人给你点赞';
  const c = '【妈妈留言】记得喝水\n\n老爹不在家（15:05）';
  const merged = mergeWakePrefixes([a, b, c]);
  assert.equal(merged.split('\n\n').filter((p) => p === '【妈妈留言】记得喝水').length, 1, '同一段留言只出现一次');
  assert.ok(merged.includes('【抖音】有人给你点赞'), '中间那次的抖音通知也带上');
  assert.ok(merged.indexOf('老爹不在家（15:05）') > merged.indexOf('老爹不在家（15:01）'), '新的状态句排在后面');
  const r = coalesceQueuedWakes([{ promptText: '1', wakeReason: 'x', wakePrefix: a }, { promptText: '2', wakeReason: 'y', wakePrefix: b }]);
  assert.ok(r.items[0].wakePrefix.includes('记得喝水') && r.items[0].wakePrefix.includes('点赞'));
});

t('图片合并去重；有一次要告别就告别；全都静默才静默', () => {
  const r = coalesceQueuedWakes([
    { promptText: '1', wakeReason: 'a', media: ['x.png'], silent: true },
    { promptText: '2', wakeReason: 'b', media: ['x.png', 'y.png'], farewell: true, silent: false },
  ]);
  assert.deepEqual(r.items[0].media, ['x.png', 'y.png']);
  assert.equal(r.items[0].farewell, true);
  assert.equal(r.items[0].silent, false);
});

t('bridge.js 的 flushQueue 接上了合并', () => {
  const src = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  assert.match(src, /import \{ coalesceQueuedWakes \} from '\.\/queue-coalesce\.js';/);
  assert.match(src, /for \(const \[key, rawItems\] of entries\) \{[\s\S]{0,400}coalesceQueuedWakes\(rawItems\)/);
});

console.log(`全部通过（${n} 组）`);
