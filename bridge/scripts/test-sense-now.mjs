// 刚感觉到（src/sense-now.js，2026-11-20）：只说新冒出来、够明显的；海风、海浪、鸟叫这些不说；说过的不再说。临时目录，不碰真数据。
// 用法：node scripts/test-sense-now.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSenseNow, senseEvents } from '../src/sense-now.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sense-now-'));
const now = Date.now();
const nose = path.join(root, '共享', '鼻子');
const ear = path.join(root, '共享', '耳朵');
fs.mkdirSync(nose, { recursive: true });
fs.mkdirSync(ear, { recursive: true });
const w = (f, rows) => fs.writeFileSync(f, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
try {
  w(path.join(nose, '闻-fish.jsonl'), [
    { at: now - 2 * 3600e3, smells: [{ odor: '焦香', felt: 5 }], onset: ['焦香'] }, // 太早
    { at: now - 10 * 60e3, smells: [{ odor: '焦香', felt: 3 }, { odor: '海风', felt: 4 }, { odor: '茶', felt: 0.3 }], onset: ['焦香', '海风', '茶'] },
    { at: now - 9 * 60e3, asleep: true, smells: [{ odor: '蛋', felt: 5 }], onset: ['蛋'] }, // 睡着不算
  ]);
  w(path.join(ear, '环境-fish.jsonl'), [
    { at: now - 8 * 60e3, sounds: [{ sound: '雨', felt: 1.1 }, { sound: '海浪', felt: 3 }, { sound: '鸟叫', felt: 2.5 }], onset: ['雨', '海浪', '鸟叫'], gone: [] },
    { at: now - 3 * 60e3, sounds: [], onset: [], gone: ['雨'] },
  ]);
  const ev = senseEvents(root, 'fish', { now });
  assert.deepEqual(ev.map((e) => e.key), ['闻:焦香', '听:雨', '停:雨'], '只有焦香、下雨、雨停；海风、茶、海浪、鸟叫、睡着的、太早的都不算');
  const s = createSenseNow(root, 'fish');
  const fresh = createSenseNow(root, 'fish');
  assert.equal(fresh.take({ now }), '', '起来之前的不翻旧账');
  // 起来之后的：手动把起点挪回去
  const s2 = { ...s };
  void s2;
  const late = createSenseNow(root, 'sister');
  assert.equal(late.take({ now }), '', '姐姐那边没文件就空');
  fs.appendFileSync(path.join(ear, '环境-fish.jsonl'), `${JSON.stringify({ at: Date.now() + 1000, sounds: [{ sound: '雷', felt: 9 }], onset: ['雷'], gone: [] })}\n`);
  const line = fresh.take({ now: Date.now() + 2000 });
  assert.match(line, /^【刚感觉到】\d\d:\d\d 打雷了\n\n$/, line);
  assert.equal(fresh.take({ now: Date.now() + 3000 }), '', '说过的不再说');

  // 2026-11-26 家里人走动的声音：姐姐跨楼层（脚步）、出门进门（门响）；老爹回家出门；她在那间就不算听见
  const home = path.join(root, '共享', '家');
  fs.mkdirSync(home, { recursive: true });
  fs.writeFileSync(path.join(home, '在哪-fish.json'), JSON.stringify({ room: 'fishRoom' }));
  w(path.join(home, '动静-sister.jsonl'), [
    { at: now - 3 * 3600e3, kind: 'go', room: 'lamp' },
    { at: now - 20 * 60e3, kind: 'go', room: 'kitchen' }, // 四楼 → 一楼：往下
    { at: now - 15 * 60e3, kind: 'go', room: 'living' }, // 同一层：没脚步
    { at: now - 12 * 60e3, kind: 'go', room: 'garden' }, // 出门
    { at: now - 6 * 60e3, kind: 'go', room: 'hall' }, // 进门
    { at: now - 5 * 60e3, kind: 'go', room: 'fishRoom' }, // 到她屋里：看见的，不算听见
    { at: now - 4 * 60e3, kind: 'cook', dish: '面' },
  ]);
  w(path.join(home, '老爹的动静.jsonl'), [{ at: now - 2 * 60e3, kind: 'home', text: '{老爹}回家了，在圆客厅' }, { at: now - 60e3, kind: 'kitchen', text: '{老爹}往厨房添了盘子' }]);
  fs.writeFileSync(path.join(home, '称呼-fish.json'), JSON.stringify({ call: '老爸' }));
  const hs = senseEvents(root, 'fish', { now }).filter((e) => /^(门|脚步)/.test(e.key)).map((e) => e.text);
  assert.deepEqual(hs, ['楼梯上有脚步声往下去，像是姐姐', '楼下门响了一声，像是姐姐出去了', '楼下门响了，像是姐姐回来了', '楼下门响了，像是老爸回来了']);
  fs.writeFileSync(path.join(home, '在哪-fish.json'), JSON.stringify({ room: 'living' }));
  assert.equal(senseEvents(root, 'fish', { now }).filter((e) => e.key.startsWith('门')).length, 0, '在客厅：门口的事是看见的');
  console.log('刚感觉到：5 项通过');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
