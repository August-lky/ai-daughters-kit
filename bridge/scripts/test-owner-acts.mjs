// 老爹跟在外面的她们互动、守灯加毯子（src/owner-acts.js）。只测纯逻辑和接线，不碰活数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { OUTDOOR_TOUCH, ownerActsAt } from '../src/owner-acts.js';
import { TOUCH_KINDS } from '../src/touch.js';
import { OWNER_TOUCH_KINDS } from '../src/owner-home.js';

let passed = 0;
const ok = (n) => { passed += 1; console.log('✅', n); };
const kinds = (w) => ownerActsAt(w).map(([k]) => k);

{
  assert.deepEqual(kinds({ room: 'lamp', text: '守灯' }), ['blanket']);
  assert.ok(kinds({ room: 'watchRoom', doing: 'watch' }).includes('blanket'));
  assert.ok(kinds({ room: 'gallery', text: '看星星', spot: '橘椅子上' }).includes('blanket'), '外廊也算守灯的地方');
  assert.deepEqual(kinds({ room: 'living', text: '看书' }), [], '屋里平常没有额外的');
  assert.deepEqual(kinds({ room: 'lamp', doing: 'sleep' }), [], '睡着的那几样页面上已有');
  ok('守灯时能加毯子，屋里平常不多给');
}

{
  assert.deepEqual(kinds({ room: 'meadow', text: '骑自行车', spot: '自行车上' }), ['steady_bike', 'coat', 'hand_water']);
  assert.equal(kinds({ room: 'meadow', text: '绕岛散步', spot: '环岛路' })[0], 'walk_with');
  assert.equal(kinds({ room: 'pier', text: '钓鱼', spot: '钓鱼台上' })[0], 'fish_with');
  assert.equal(kinds({ room: 'beach', text: '下海游泳', spot: '海里' })[0], 'towel');
  assert.equal(kinds({ room: 'rooftop', text: '晒被子', spot: '晾衣架旁' })[0], 'laundry_help');
  assert.equal(kinds({ room: 'beach', text: '发呆' })[0], 'coat', '在外面什么都没干也能披外套');
  ok('外面按她在干嘛给对应的动作');
}

{
  for (const k of Object.keys(OUTDOOR_TOUCH)) { assert.ok(TOUCH_KINDS[k], `碰法里有 ${k}`); assert.ok(OWNER_TOUCH_KINDS.includes(k), `老爹能做 ${k}`); }
  const params = fs.readFileSync(new URL('../src/physio/params.js', import.meta.url), 'utf8');
  for (const k of Object.keys(OUTDOOR_TOUCH)) assert.match(params, new RegExp(`\\b${k}: \\{ press`), `身体认识 ${k}`);
  ok('新动作走同一套碰法，身体也认识');
}

{
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  assert.match(read('../src/home.js'), /withActs\(readWhere\(root, 'fish'\)\)/);
  assert.match(read('../public/home.html'), /where\.acts/);
  assert.match(read('../public/home3d/panels.js'), /where\?\.acts/);
  assert.match(read('../public/home3d/main.js'), /actsOf\(who\)/);
  ok('2D、3D 面板和点她弹出的卡片都接上了');
}

console.log(`\n全部通过：${passed} 组`);
