// 心里的余温（src/afterglow.js，2026-11-05 影子期）：解析、慢慢淡、合并、叫醒那一块没变不重发、强的才递、姐妹互相知道、心情时间线、开关。
// 全部写进临时目录，不碰活的 共享/ 和 logs/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as A from '../src/afterglow.js';

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'afterglow-'));
let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };
const H = 3600e3;
const T0 = Date.UTC(2026, 10, 5, 6, 0);

{
  assert.equal(A.afterglowMode({}), 'shadow');
  assert.equal(A.afterglowMode({ afterglow: { mode: 'on' } }), 'on');
  assert.equal(A.afterglowMode({ afterglow: { enabled: false, mode: 'on' } }), 'off');
  assert.equal(A.afterglowMode({ afterglow: { mode: '乱写' } }), 'shadow');
  ok('开关：默认影子，on / off 认得');
}
{
  const r = A.parseAfterglow('新增：老大在家｜老大私聊｜今天\n余温：小房子｜跟姐姐抢最后一块排骨｜我有点得意又有点心虚｜2\n- 余温：群里｜被夸画得好｜开心到想再画一张｜3\n余温：缺字段\n不变');
  assert.equal(r.length, 2);
  assert.deepEqual(r[0], { where: '小房子', what: '跟姐姐抢最后一块排骨', felt: '我有点得意又有点心虚', strength: 2 });
  assert.equal(r[1].strength, 3);
  assert.equal(A.parseAfterglow('余温：群｜事｜感觉｜9')[0].strength, 3, '强度夹到 1～3');
  ok('解析余温行：只认格式对的，强度夹住');
}
{
  const w = (s, h) => A.warmth({ strength: s, at: T0 }, T0 + h * H);
  assert.ok(Math.abs(w(1, 1.5) - 0.5) < 1e-9);
  assert.ok(Math.abs(w(2, 6) - 1) < 1e-9);
  assert.ok(Math.abs(w(3, 24) - 1.5) < 1e-9);
  assert.ok(w(1, 3) < 0.3 && w(3, 48) > 0.3, '弱的几小时就淡，强的两天还在');
  ok('慢慢淡：半衰期 1.5 / 6 / 24 小时');
}
{
  const g = A.createAfterglow({ root, who: 'fish' });
  const keyOf = (w) => (w === '老大私聊' ? { key: 'private:owner', scope: 'private' } : w === '小房子' ? { key: 'group:house', scope: 'house' } : { key: 'group:x', scope: 'public' });
  const a = g.add([{ where: '小房子', what: '跟姐姐抢排骨', felt: '有点得意', strength: 2 }], { now: T0, keyOf, source: '当下' });
  assert.equal(a[0].merged, false);
  const b = g.add([{ where: '小房子', what: '跟姐姐抢排骨', felt: '其实有点心虚', strength: 1 }], { now: T0 + 0.5 * H, keyOf });
  assert.equal(b[0].merged, true);
  assert.equal(g.alive(T0 + 0.5 * H).length, 1, '同一件事合成一条');
  assert.equal(g.alive(T0 + 0.5 * H)[0].felt, '其实有点心虚');
  assert.equal(g.alive(T0 + 0.5 * H)[0].strength, 2, '合并取较强的');
  g.add([{ where: '老大私聊', what: '老大说今晚早点睡', felt: '心里软软的', strength: 3 }, { where: '群里', what: '群友斗图', felt: '好笑', strength: 1 }], { now: T0 + H, keyOf });

  // 叫醒：别处的、前 3 条、约 100 字；同一会话没变不重发；换会话重发
  const w1 = g.wake('group:x', { now: T0 + 1.1 * H, viewer: 'public', sid: 's1' });
  assert.ok(w1.changed && w1.text.startsWith('【心里的余温】'));
  assert.ok(w1.text.includes('老大说今晚早点睡') && w1.text.includes('〔私聊里的〕'), '私聊来的在别处标一句');
  assert.ok(!w1.text.includes('群友斗图'), '自己这个会话的不带');
  const body = w1.text.split('\n').slice(1).join('');
  assert.ok(body.length <= 130, `约 100 字：${body.length}`);
  assert.equal(g.wake('group:x', { now: T0 + 1.2 * H, viewer: 'public', sid: 's1' }).text, '', '没变不重发');
  assert.ok(g.wake('group:x', { now: T0 + 1.2 * H, viewer: 'public', sid: 's2' }).text, '换会话再给整份');
  assert.ok(g.wake('group:x', { now: T0 + 1.2 * H, viewer: 'public', sid: 's1', mode: 'on' }).text, '影子期记的「给过」不算真给过');
  const own = g.wake('private:owner', { now: T0 + 1.2 * H, viewer: 'owner', sid: 'o1' });
  assert.ok(!own.text.includes('〔私聊里的〕'));
  ok('合并 + 叫醒那一块：别处的前 3 条、私聊标注、没变不重发、影子和真的分开记');

  // 递：只有强度 3 的，递给别的正在说话的会话
  const plan = g.pushPlan([...a, ...g.add([{ where: '群里', what: '被夸画得好', felt: '开心到想再画一张', strength: 3 }], { now: T0 + 2 * H, keyOf })],
    [{ key: 'group:x', viewer: 'public' }, { key: 'private:owner', viewer: 'owner' }]);
  assert.equal(plan.length, 1);
  assert.equal(plan[0].key, 'private:owner');
  assert.ok(plan[0].text.includes('被夸画得好'));
  ok('强余温递给正在说话的别的会话（来源那个不递，弱的不递）');

  // 淡掉：两天后只剩强的
  const later = g.alive(T0 + 50 * H).map((x) => x.what);
  assert.ok(!later.includes('群友斗图') && !later.includes('跟姐姐抢排骨'));
  ok(`慢慢淡：两天后还剩 ${later.length} 条（${later.join('、')}）`);

  // 姐妹：姐姐那边强的、还没淡的，让妹妹知道；递过一次不再递；抖音朋友私下的不递
  const s = A.createAfterglow({ root, who: 'sister' });
  s.add([{ where: '老大私聊', what: '老大说她写的诗很好', felt: '我有点想哭', strength: 3, key: 'main', scope: 'private' },
    { where: '抖音', what: '朋友私下说的事', felt: '担心', strength: 3, key: 'dy', scope: 'owner' },
    { where: '群里', what: '小事', felt: '还行', strength: 1, key: 'g', scope: 'public' }], { now: T0 + 2 * H });
  const sp = g.siblingPending(T0 + 2.1 * H);
  assert.equal(sp.length, 1);
  assert.ok(sp[0].text.startsWith('姐姐那边（老大私聊）：老大说她写的诗很好——她说「我有点想哭」'), sp[0].text);
  const w2 = g.wake('group:x', { now: T0 + 2.1 * H, viewer: 'public', sid: 's1' });
  assert.ok(w2.text.includes('姐姐那边'));
  assert.equal(g.siblingPending(T0 + 2.2 * H).length, 0, '递过一次就不再递');
  assert.equal(g.siblingPending(T0 + 2.2 * H, 'on').length, 1, '影子递过的不算真递过');
  ok('姐妹互相知道：只递强的事实和感受，递过不重复，抖音朋友私下的不出去');

  // 姐姐一个会话：只在换新会话时带（姐妹那边的新事除外）
  const s1 = s.wake('main', { now: T0 + 3 * H, viewer: 'owner', sid: 'A', onlyNewSession: true });
  assert.ok(s1.changed);
  s.add([{ where: '群里', what: '又一件事', felt: '高兴', strength: 2, key: 'g2', scope: 'public' }], { now: T0 + 3.1 * H });
  assert.equal(s.wake('main', { now: T0 + 3.2 * H, viewer: 'owner', sid: 'A', onlyNewSession: true }).text, '', '同一个会话里不重带');
  assert.ok(s.wake('main', { now: T0 + 3.2 * H, viewer: 'owner', sid: 'B', onlyNewSession: true }).text.includes('又一件事'));
  ok('姐姐：新开会话时才带 3 条');
}
{
  const g = A.createAfterglow({ root, who: 'fish', file: path.join(root, 'm.json'), logFile: path.join(root, 'm.jsonl') });
  const tl = [{ at: T0 - H, delta: 20, reason: '旧账' }];
  assert.deepEqual(g.addFromMood(tl, { now: T0 }), [], '第一次不翻旧账');
  tl.push({ at: T0 + 60e3, delta: 1, reason: '小起伏', dimsDelta: { happy: 1 } },
    { at: T0 + 120e3, delta: -9, reason: '老大说要出差一周', dimsDelta: { sad: 12, happy: -3 } },
    { at: T0 + 180e3, delta: 5, reason: '' });
  const r = g.addFromMood(tl, { now: T0 + 200e3, where: '老大私聊', key: 'private:owner', scope: 'private' });
  assert.equal(r.length, 1);
  assert.equal(r[0].item.what, '老大说要出差一周');
  assert.equal(r[0].item.felt, '难过多了');
  assert.equal(r[0].item.strength, 2);
  assert.equal(g.addFromMood(tl, { now: T0 + 300e3 }).length, 0, '读过的不再记');
  ok('心情时间线：起伏大、有理由的才记，第一次不翻旧账');
  const log = fs.readFileSync(path.join(root, 'm.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(log.some((x) => x.kind === 'add' && x.source === '心情'));
  ok('影子日志写了');
}
{
  const o = A.afterglowOrgan(root, 'fish', { now: Date.UTC(2026, 10, 5, 9, 0) });
  assert.ok(o.ok && o.alive.length >= 1 && o.total >= 4);
  assert.equal(A.afterglowOrgan(path.join(root, 'nope'), 'fish').missing, true);
  ok('控制台只读块');
}
fs.rmSync(root, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 项`);
