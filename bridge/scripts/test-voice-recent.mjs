// 2026-11-13 老大：姐姐翻最近消息（qq_recent）时语音只写「[语音]」，她当成没转字。
// 现在先拿两边耳朵听过的那句（转好的字 + 声音听着）。只用临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { knownVoiceLine } from '../src/ear.js';
import { recordVoice } from '../src/voice-tone.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-recent-'));

try {
  const line = '[语音 3秒：「就算我们走散在人潮，回忆也不会失效。」；声音听着：说得快]';
  recordVoice(root, 'sister', { key: 'a.amr', line, seconds: 3 });
  assert.equal(knownVoiceLine({ file: 'a.amr' }, { who: 'sister', root }), line, '自己耳朵听过的');
  recordVoice(root, 'fish', { key: 'b.amr', line: '[语音 2秒：「嗯」]', seconds: 2 });
  assert.equal(knownVoiceLine({ file: 'b.amr' }, { who: 'sister', root }), '[语音 2秒：「嗯」]', '妹妹耳朵听过的也算');
  recordVoice(root, 'sister', { key: 'c.amr', line: '[语音]', error: '超时' });
  assert.equal(knownVoiceLine({ file: 'c.amr' }, { who: 'sister', root }), '', '没听成的不算');
  assert.equal(knownVoiceLine({ file: 'nope.amr' }, { who: 'sister', root }), '', '谁都没听过');
  assert.equal(knownVoiceLine({}, { who: 'sister', root }), '');
  ok('翻消息时语音先拿两边耳朵听过的那句；没听成、没听过的不算');

  const src = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
  assert.match(src, /case 'record': return d\.__heard \|\| '\[语音\]';/);
  assert.match(src, /const msgs = \(d\?\.messages \|\| \[\]\)\.slice\(-count\);\n\s+await hearVoices\(msgs\);/, 'qq_recent 接上了');
  assert.match(src, /await hearVoices\(\[m\]\);/, 'qq_message 接上了');
  assert.match(src, /await hearVoices\(fresh, \{ listen: false \}\)/, '发前看一眼只拿听过的');
  ok('姐姐的 qq_recent、qq_message、发前看一眼都接上了');
} finally { fs.rmSync(root, { recursive: true, force: true }); }

console.log(`\n全部通过：${passed} 组`);
