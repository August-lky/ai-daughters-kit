// 下午茶的测试。2026-11-04 老大：「下午茶不要规定什么时候才能喝，想喝的时候就喝，看书的时候想边看边喝了就边看边喝」——
// 每天 15:00～16:00 定时叫姐姐喝茶那一下（原来的 src/library-tea.js）拿掉了，两边都不再定时提醒。
// 这里核对：定时叫没了；茶照旧随时能泡（kitchen action="tea"，两边都有），泡了才记「放松」；图书馆的工具照旧放行。只读源码，不起进程。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { toolHormoneEvents } from '../src/hormone-feed.js';
import { KITCHEN_TOOL } from '../src/kitchen.js';
import { placeFor } from '../src/home.js';
import { whatIHave } from '../src/what-i-have.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');

{
  const sister = read('sister/sister.mjs');
  const bridge = read('src/bridge.js');
  assert.ok(!fs.existsSync(path.join(ROOT, 'src', 'library-tea.js')), '定时叫喝茶的模块拿掉了');
  for (const [name, src] of [['sister.mjs', sister], ['bridge.js', bridge]]) {
    assert.ok(!/library-tea|teaDue|teaPrompt/.test(src), `${name} 不再接定时下午茶`);
    assert.ok(!src.includes('下午茶的时候到了'), `${name} 里没有「下午茶的时候到了」`);
  }
  assert.ok(!/st\.tea\?\.at/.test(sister), '不再按「被叫去喝茶」算她在客厅');
  assert.notEqual(placeFor('fish', 'idle', Date.parse('2026-11-05T15:30:00+08:00')).text, '喝下午茶', '闲着不按钟点算喝下午茶');
  assert.notEqual(placeFor('sister', 'idle', Date.parse('2026-11-05T15:30:00+08:00')).text, '喝下午茶');
  const toolset = read('workspace/工具集.md');
  assert.ok(!toolset.includes('每天下午三点到四点之间会随机有一刻叫你一声'), '工具集里没有定时叫的说法');
  assert.match(toolset, /茶随时能喝，读书时想边看边喝就泡/);
  ok('定时叫喝茶拿掉了：两边都不叫，闲着不按钟点算喝茶，工具集里也改了');
}

{
  assert.match(KITCHEN_TOOL.description, /action="tea"/, '茶照旧随时能泡');
  assert.match(KITCHEN_TOOL.description, /with|叫|请/, '叫妹妹、请老大的参数还在');
  assert.match(read('src/mcp-snowluma-safe.js'), /KITCHEN_TOOL\.name/, '妹妹有 kitchen');
  assert.match(read('sister/qq-mcp.mjs'), /KITCHEN_TOOL\.name/, '姐姐有 kitchen');
  assert.deepEqual(toolHormoneEvents('mcp__sister-qq__kitchen', { action: 'tea', tea: '伯爵' }), [{ type: 'tea' }], '泡了茶才记放松');
  assert.deepEqual(toolHormoneEvents('kitchen', { action: 'cook' }), []);
  const toolset = read('workspace/工具集.md');
  for (const who of ['fish', 'sister']) assert.match(whatIHave(ROOT, who, { toolsetText: toolset }).text, /茶柜（随时能泡）/, `${who} 的「我有什么」里有茶柜`);
  ok('茶随时能泡：两边都有 kitchen 的 tea（叫谁、请谁照旧），泡了才记放松，「我有什么」里写着茶柜（随时能泡）');
}

{
  const src = read('sister/sister.mjs');
  const fun = /const FUN_TOOLS = \[([^\]]*)\]/.exec(src)[1];
  for (const t of ['shelf_list', 'shelf_status', 'shelf_read', 'shelf_bookmark', 'shelf_inbox', 'shelf_add',
    'book_search', 'book_fetch', 'shelf_arrange', 'shelf_edit', 'shelf_remove', 'shelf_trash']) assert.ok(fun.includes(`'${t}'`), `姐姐放行 ${t}`);
  assert.match(read('src/mcp-web-search-safe.js'), /setupLibrary\(server, z,/);
  ok('接线：图书馆的工具照旧放行、工具服务里挂上');
}

console.log(`\n全部通过：${passed} 组`);
