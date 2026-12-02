// 真人范例（src/voice-examples.js）。只用临时目录，不碰活的 state/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { pickExamples, voiceExamplesLine } from '../src/voice-examples.js';

let passed = 0;
const ok = (n) => { passed += 1; console.log('✅', n); };
const lines = Array.from({ length: 300 }, (_, i) => `闲聊第${'一二三四五六七八九'[i % 9]}句话${i}`);

{
  const a = pickExamples(lines, '', 'k|1', 5), b = pickExamples(lines, '', 'k|1', 5), c = pickExamples(lines, '', 'k|2', 5);
  assert.equal(a.length, 5); assert.deepEqual(a, b); assert.notDeepEqual(a, c); assert.equal(new Set(a).size, 5);
  ok('同一时段同一会话结果固定，换时段就换一批，不重复');
}

{
  const pool = [...lines, '好累啊我想躺会'];
  assert.ok(pickExamples(pool, '今天好累啊不想动', 'x', 5).includes('好累啊我想躺会'));
  ok('跟眼下话题沾边的优先');
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'voice-')), dir = path.join(root, 'state', 'voice-examples');
  assert.equal(voiceExamplesLine(root, { topic: 'x' }), '', '没语料就不带');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, 'corpus.json'), JSON.stringify(lines));
  const line = voiceExamplesLine(root, { topic: '吃饭', key: 'a', now: 1e12 });
  assert.match(line, /^\[别人平时聊天的样子.*\]\n$/);
  assert.equal(line.split('／').length, 5);
  fs.writeFileSync(path.join(dir, 'off'), '');
  fs.utimesSync(path.join(dir, 'corpus.json'), new Date(), new Date(Date.now() + 5000));
  assert.equal(voiceExamplesLine(root, { topic: '吃饭', key: 'a', now: 1e12 }), '', 'off 文件能关掉');
  fs.rmSync(root, { recursive: true, force: true });
  ok('没语料不带；一行五句；off 文件关得掉');
}

{
  const file = new URL('../state/voice-examples/corpus.json', import.meta.url), src = fs.readFileSync(new URL('../src/voice-examples.js', import.meta.url), 'utf8');

  if (fs.existsSync(file)) {
    const all = JSON.parse(fs.readFileSync(file, 'utf8'));
    assert.ok(all.every((t) => typeof t === 'string' && t.length <= 18));
    assert.ok(!all.some((t) => /我认|接住|兜住|稳|我服|宝宝|老爹|老大|小鲸鱼|克劳德|钱|\d{5,}|https?:/.test(t)), '语料里没有口癖、称呼、钱、号码');
  }

  assert.doesNotMatch(src.replace(/\/\/.*$/gm, ''), /不要说|别说|禁/, '给她看的文字里不列禁词');
  ok('语料干净：只有短句，没有口癖、称呼、钱和号码；提示里不列禁词');
}

{
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8'), sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  assert.match(bridge, /ownerPresence, (?:goingNow, )?voiceNow, bookNow, monthNow\]\.filter\(Boolean\)/); // 2026-11-11 中间多了「说了要去」
  assert.match(bridge, /un\.length > 0 \? voiceExamplesLine/, '妹妹：有未读才带');
  assert.match(sister, /skyLine \+ voiceLine \+ bookLine \+ monthLine \+ homeLine/);
  assert.match(sister, /if \(defaultPeer && !selfWake\) voiceLine = voiceExamplesLine/, '姐姐：有人说话才带');
  ok('姐妹俩都接上了，自己醒着的时候不带');
}

console.log(`\n全部通过：${passed} 组`);
