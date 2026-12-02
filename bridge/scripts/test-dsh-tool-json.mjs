// 测「工具参数漏引号就补回」：真实出错的 5 条 + 边界情况 + 补丁脚本打到适配器副本上。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { __qqRepairToolJson as repair } from './dsh-tool-json-repair.js';
import { patchText } from './patch-dsh-tool-json.mjs';
import { DEFAULT_ASAR, readEntry } from './dsh-asar.mjs';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
let pass = 0;
const pending = [];
const quietWarn = console.warn;
console.warn = () => {};
function t(name, fn) {
  try { const r = fn(); if (r && r.then) pending.push(r.catch((e) => { console.warn = quietWarn; console.error(`✗ ${name}`, e); process.exit(1); })); pass++; } catch (e) { console.warn = quietWarn; console.error(`✗ ${name}\n`, e); process.exit(1); }
}

const fixtures = JSON.parse(fs.readFileSync(path.join(__dirname, 'fixtures-dsh-tool-json.json'), 'utf8'));
t('5 条真实坏参数都能补回，内容一字不差', () => {
  assert.equal(fixtures.length, 5);
  for (const raw of fixtures) {
    assert.throws(() => JSON.parse(raw));
    const obj = JSON.parse(repair(raw));
    assert.equal(obj.key, 'group:10034');
    assert.equal(obj.token, 'fake-token');
    const bare = raw.match(/"messages": ([\s\S]*?), "token"/)[1];
    assert.equal(obj.messages, bare);
    assert.ok(obj.messages.includes('\n'));
  }
  const withSeq = JSON.parse(repair(fixtures[2]));
  assert.equal(withSeq.markReadThroughSeq, 7276);
});
t('本来就对的不动（同一个字符串返回）', () => {
  const ok = '{"key": "group:1", "messages": ["a", "b"], "token": "x", "atUserId": [1, 2]}';
  assert.equal(repair(ok), ok);
  assert.equal(repair('{}'), '{}');
});
t('只漏开头引号 / 只漏结尾引号', () => {
  assert.equal(JSON.parse(repair('{"messages": 你好", "token": "x"}')).messages, '你好');
  assert.equal(JSON.parse(repair('{"messages": "你好, "token": "x"}')).messages, '你好');
});
t('漏引号的在最后一个字段', () => {
  assert.deepEqual(JSON.parse(repair('{"key": "k", "messages": 晚安\n明天见}')), { key: 'k', messages: '晚安\n明天见' });
});
t('正文里带引号和反斜杠也照原样', () => {
  const o = JSON.parse(repair('{"messages": 他说"行"就行 C:\\a, "token": "x"}'));
  assert.equal(o.messages, '他说"行"就行 C:\\a');
});
t('修不了的照旧原样返回（让 DSH 照常报错）', () => {
  for (const bad of ['{"messages": , "token": "x"}', '{"messages": [1, 2, "token": "x"}', '{"a": 1', 'not json', '"messages": hi']) {
    assert.equal(repair(bad), bad);
  }
  assert.equal(repair(''), '');
});

// 补丁脚本：打到真适配器的副本上（不碰真文件）
const real = path.join(process.env.APPDATA || '', 'dsh-tauri', 'dependencies', 'dsh', 'node_modules',
  '@deepseek-ai', 'dsh-llm-deepseek', 'lib', 'index.js');
t('补丁打到适配器副本：能打、只打一次、语法过、能调用', () => {
  // 11-25 起 DSH 核心是 asar：散文件不在就从 asar 里读
  const raw = fs.existsSync(real) ? fs.readFileSync(real, 'utf8') : readEntry(DEFAULT_ASAR, 'node_modules/@deepseek-ai/dsh-llm-deepseek/lib/index.js').toString('utf8');
  // 先还原调用那行（它的标记在函数块前面），再删函数块，不然正则会从调用行一路删到锚点
  const text = raw.replace(' = __qqRepairToolJson(block.json); /* qq-bridge:tool-json-repair */', ' = block.json;')
    .replace(/\/\* qq-bridge:tool-json-repair \*\/[\s\S]*?(?=\/\/#region lib\/types\/adapter\.js)/, '');
  const first = patchText(text);
  assert.equal(first.state, 'patched');
  assert.equal(patchText(first.text).state, 'already');
  assert.equal(first.text.split('__qqRepairToolJson(block.json)').length - 1, 1);
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'dsh-tooljson-'));
  const copy = path.join(dir, 'index.mjs');
  fs.writeFileSync(copy, first.text);
  execFileSync(process.execPath, ['--check', copy]);
  const fnOnly = path.join(dir, 'fn.mjs');
  const fnSrc = first.text.slice(first.text.indexOf('function __qqRepairToolJson'), first.text.indexOf('//#region lib/types/adapter.js'));
  fs.writeFileSync(fnOnly, fnSrc + '\nexport { __qqRepairToolJson };\n');
  return import('file://' + fnOnly.replace(/\\/g, '/')).then((m) => {
    assert.equal(JSON.parse(m.__qqRepairToolJson(fixtures[0])).token, 'fake-token');
  });
});
t('认不出位置的适配器不乱改', () => {
  assert.match(patchText('// 别的版本\n').state, /^not-matched/);
});

await Promise.all(pending);
console.warn = quietWarn;
console.log(`dsh-tool-json: ${pass} 组全过`);
