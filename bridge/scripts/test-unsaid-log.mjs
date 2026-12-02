// 写了没发出去的话（src/unsaid-log.js，2026-11-22 盖毯子那次）：记、读、清掉不算话的、整理提示里有规矩。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { appendUnsaid, readUnsaid, cleanUnsaid, unsaidLine, unsaidFile } from '../src/unsaid-log.js';
import { integratePrompt } from '../src/now-facts.js';

let pass = 0;
const t = (name, fn) => { fn(); pass += 1; console.log(`✓ ${name}`); };

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'unsaid-'));

t('不算话的清掉', () => {
  assert.equal(cleanUnsaid('（不回）'), '');
  assert.equal(cleanUnsaid('[不回]'), '');
  assert.equal(cleanUnsaid('嗯。'), '');
  assert.equal(cleanUnsaid('心情：困，因为守了一宿'), '');
  assert.equal(cleanUnsaid('姐姐在火边睡沉了，我给她盖了条毯子。\n去睡了：自然醒'), '姐姐在火边睡沉了，我给她盖了条毯子。');
  assert.equal([...cleanUnsaid('长'.repeat(500))].length, 200);
});

t('记下、按时间读', () => {
  assert.equal(appendUnsaid(dir, 'fish', { at: 1000, key: 'group:1', text: '（不回）' }), null);
  appendUnsaid(dir, 'fish', { at: 2000, key: 'group:1', text: '姐姐在火边睡沉了，我给她盖了条毯子。' });
  appendUnsaid(dir, 'fish', { at: 3000, place: '小房子', text: '我起身把保温壶盖拧好。' });
  assert.equal(readUnsaid(dir, 'fish', 0).length, 2);
  const after = readUnsaid(dir, 'fish', 2000);
  assert.equal(after.length, 1);
  assert.equal(after[0].place, '小房子');
  assert.deepEqual(readUnsaid(dir, 'sister', 0), []); // 没文件不报错
  assert.equal(unsaidLine(after[0], () => '07:08'), '[07:08] 你（写了没发出去）：我起身把保温壶盖拧好。');
});

t('文件太大收短到最近的', () => {
  const big = '盖毯子'.repeat(60);

  for (let i = 0; i < 1200; i += 1) appendUnsaid(dir, 'sister', { at: 10_000 + i, text: `${i} ${big}` });

  const lines = fs.readFileSync(unsaidFile(dir, 'sister'), 'utf8').split('\n').filter(Boolean);
  assert.ok(lines.length <= 1200 && fs.statSync(unsaidFile(dir, 'sister')).size <= 200 * 1024 + 2000);
  assert.ok(JSON.parse(lines.at(-1)).text.startsWith('1199 '));
});

t('整理提示里有「写了没发出去」的规矩', () => {
  const p = integratePrompt({ who: 'fish', clock: '11-22 07:20', facts: [], events: [{ place: '某个群', lines: ['[07:08] 你（写了没发出去）：我给姐姐盖了条毯子。'] }] });
  assert.match(p, /你（写了没发出去）」是你自己写下/);
  assert.match(p, /我给姐姐盖了条毯子/);
});

fs.rmSync(dir, { recursive: true, force: true });
console.log(`全部 ${pass} 组过了`);
