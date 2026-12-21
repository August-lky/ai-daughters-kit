// 2026-12-19 3D 家她们的动作、头顶冒的小东西、名牌图标、聊天气泡：public/home3d/acting.js（纯计算）+ src/sibling-now.js 的 saidBubble。
// node scripts/test-acting.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { actOf, poseOf, restPose, ACTIONS, FX, ICON, bubbleOf, chatting, BUBBLE } from '../public/home3d/acting.js';
import { saidBubble } from '../src/sibling-now.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let n = 0;
const ok = (name, fn) => { fn(); n++; console.log(`✅ ${name}`); };

ok('每样动作都有名牌图标；头顶冒的每种小东西 emotes3d.js 都画得出', () => {
  for (const k of ACTIONS) assert.ok(ICON[k], `${k} 没有图标`);

  const src = fs.readFileSync(path.join(ROOT, 'public/home3d/emotes3d.js'), 'utf8');
  const kinds = new Set([...src.matchAll(/^\s{2}(\w+): \{ (?:glyph|shape)/gm)].map((m) => m[1]));

  for (const [k, fx] of Object.entries(FX)) { assert.ok(ACTIONS.includes(k), `FX ${k} 不是动作`); assert.ok(kinds.has(fx.kind), `${k} 冒的 ${fx.kind} 没画`); }

  const html = fs.readFileSync(path.join(ROOT, 'public/home3d.html'), 'utf8');

  for (const [, move] of Object.values(ICON)) if (move !== 'still') assert.match(html, new RegExp(String.raw`\.ic-${move}\{animation`), `图标动法 ${move} 没写 CSS`);
  for (const f of ['acting.js', 'emotes3d.js']) assert.ok(html.includes(["'", f, "'"].join('')), `${f} 没登记进 files 清单`);
});

ok('认动作：睡着 → 手上的事 → 排着的事 → 她写的那句 → 在聊天 → 待着', () => {
  assert.equal(actOf(null), 'idle');
  assert.equal(actOf({ doing: 'sleep', act: 'eat', text: '吃饭' }), 'sleep');
  assert.equal(actOf({ act: 'knife', text: '跟老爹说话', doing: 'owner' }), 'chop');
  assert.equal(actOf({ act: 'fry' }), 'fry');
  assert.equal(actOf({ act: 'walk', text: '泡澡' }), 'soak', '走路不算动作，往下看那句');
  assert.equal(actOf({ busy: { tag: { kind: 'toilet' } }, text: '上厕所' }), 'toilet');
  assert.equal(actOf({ override: { why: '坐在钢琴前弹琴' }, text: '待着' }), 'music');
  assert.equal(actOf({ text: '在读《海底两万里》' }), 'read');
  assert.equal(actOf({ text: '上跑步机跑步' }), 'exercise');
  assert.equal(actOf({ text: '在灯室守灯' }), 'gaze');
  assert.equal(actOf({ text: '喝下午茶' }), 'drink');
  assert.equal(actOf({ text: '给菜地浇水' }), 'garden');
  assert.equal(actOf({ text: '给大姐冷敷脚踝' }), 'hurt');
  assert.equal(actOf({ doing: 'house', text: '在小房子里聊天' }), 'talk');
  assert.equal(actOf({ doing: 'owner', text: '跟老爹说话', override: { why: '坐在矮桌边的坐垫' } }), 'talk');
  assert.equal(actOf({ doing: 'idle', text: '待着' }), 'idle');
  assert.ok(chatting({ doing: 'house' }) && chatting({ doing: 'owner' }) && !chatting({ doing: 'idle' }) && !chatting(null));
});

/** 一帧的姿势：没有 NaN，幅度不出格。 */
function checkFrame(k, t, r) {
  for (const v of Object.values(r)) assert.ok(Number.isFinite(v), `${k} ${t} 出了 NaN`);

  assert.ok(Math.abs(r.y) <= 0.2 && Math.abs(r.x) <= 0.08 && Math.abs(r.roll) <= 0.15, `${k} ${t.toFixed(2)} 动得太大 ${JSON.stringify(r)}`);
  assert.ok(r.sx > 0.9 && r.sx < 1.1 && r.sy > 0.9 && r.sy < 1.1, `${k} 压扁拉长太多`);
}

ok('每样动作的每一帧：幅度不出格、没有 NaN、写回同一个对象、同一时刻算出来一样', () => {
  const o = restPose();

  for (const k of [...ACTIONS, 'nope']) {
    for (let t = 0; t < 30; t += 0.037) {
      const r = poseOf(k, t, 1.7, o);
      assert.equal(r, o);
      checkFrame(k, t, r);
    }

    const a = { ...poseOf(k, 12.3, 0.4, o) }, b = { ...poseOf(k, 12.3, 0.4, restPose()) };
    assert.deepEqual(a, b);
  }

  // 动的确实在动：一段时间里有起伏（待着也在喘气）
  for (const k of ACTIONS) { let lo = Infinity, hi = -Infinity;

    for (let t = 0; t < 20; t += 0.05) { const r = poseOf(k, t, 0, o), v = r.y + r.x + r.roll + r.sy + r.sx; lo = Math.min(lo, v); hi = Math.max(hi, v); }

    assert.ok(hi - lo > 0.005, `${k} 一动不动`); }
});

ok('聊天气泡：刚说的那句从页面看到起一个字一个字打出来，过一阵收起；跟别人私聊只冒「…」；睡着不冒', () => {
  const at = 1_800_000_000_000, text = '电梯装上了我头一个去按';
  const wh = { doing: 'house', said: { at, where: '在小房子里', text } };
  const seen = at + 30e3; // 记录只到分钟：页面半分钟后才看到
  const b0 = bubbleOf(wh, seen, seen);
  assert.ok(b0.show && !b0.dots && b0.typed === 1 && b0.where === '在小房子里', '一看到就从第一个字开始打');
  const b1 = bubbleOf(wh, seen + 1000, seen);
  assert.ok(b1.typed > 1 && b1.typed < text.length);
  assert.equal(bubbleOf(wh, seen + 5000, seen).typed, text.length, '打完了');
  assert.equal(bubbleOf({ ...wh, doing: 'idle' }, at + BUBBLE.fresh + 1000, seen).show, false, '过了就收');
  assert.equal(bubbleOf({ ...wh, doing: 'idle' }, seen + BUBBLE.hold + text.length * BUBBLE.perChar + 10, seen).show, false, '停够了就收');
  const priv = bubbleOf({ doing: 'idle', said: { at, where: '跟别人私聊', text: '' } }, at + 5000);
  assert.ok(priv.show && priv.dots && priv.text === '', '不带原话');
  const quiet = { doing: 'owner' }; const dots = new Set([0, 1, 2, 3, 4, 5, 6, 7, 8].map((s) => bubbleOf(quiet, at + s * 1000).show));
  assert.ok(dots.has(true) && dots.has(false), '还在聊没新话：时不时冒「…」');
  assert.equal(bubbleOf({ doing: 'sleep', said: { at, text } }, at + 70 * 60e3).show, false);
});

/** 在临时家里只放一份聊天记录（suffix 是记录名，比如「群小房子」「老大」「私聊阿明」），看 saidBubble 给什么。 */
function saidFrom(suffix, hm, text) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'acting-'));
  const dir = path.join(root, '家', '小鲸鱼', '聊天记录');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, `2026-12-19-${suffix}.md`), `# x

- ${hm} **老爹**：嗯
- ${hm} **小鲸鱼**：${text}
`);

  try { return saidBubble(root, 'fish', { realNow: Date.parse('2026-12-19T15:10:30+08:00') }); } finally { fs.rmSync(root, { recursive: true, force: true }); }
}

ok('服务端最后一句：小房子、跟老爹的带原话；跟别人私聊、抖音不带；二十分钟前的不冒', () => {
  assert.deepEqual(saidFrom('群小房子', '15:10', '电梯门在旋梯背后'), { at: Date.parse('2026-12-19T15:10:00+08:00'), where: '在小房子里', text: '电梯门在旋梯背后' });
  assert.equal(saidFrom('老大', '15:09', '老爹我到灯室了').text, '老爹我到灯室了');
  assert.equal(saidFrom('老大', '15:09', '老爹我到灯室了').where, '跟老爹私聊');
  assert.deepEqual([saidFrom('私聊阿明', '15:10', '这句不能露').text, saidFrom('私聊阿明', '15:10', '这句不能露').where], ['', '跟别人私聊']);
  assert.equal(saidFrom('抖音小王', '15:10', '这句也不能露').text, '');
  assert.equal(saidFrom('私聊阿明', '14:40', '半小时前的'), null);
});



console.log(`
全部通过：${n} 组`);
