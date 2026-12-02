// 2026-11-05 妹妹换会话交接瘦身：原话只留跟她有关的约 40 句（handoffFocusLines）、碎碎念最后几段（ramblingTail）、
// 【刚才在干嘛】最后 8 行且相邻同样的并成 ×N（trailBlock merge，默认关、姐姐不变）；接线：灵魂 / 便签 / 心情 / 瞬间原样。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { handoffFocusLines, ramblingTail } from '../src/freedom.js';
import { trailBlock } from '../src/past-life.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const T = Date.UTC(2026, 10, 5, 4);

// ── 1. 原话：跟她有关的才留 ──
{
  const m = (sender, text, extra = {}) => ({ sender, text, time: T, ...extra });
  const list = [
    m('甲', '群友闲聊一'),
    m('乙', '群友闲聊二'),
    m('丙', '@小鲸鱼 吃饭没'),
    m('丁', '[引用 你：米饭]好吃吗'),
    m('戊', '拍了拍', { quoteTargetIsSelf: true }),
    m('己', '鲸鱼今天好安静'),
    m('主人', '我回来了', { isOwner: true }),
    m('克劳德姐姐', '妹妹过来', { userId: '42' }),
    m('庚', '群友闲聊三'),
    m('辛', '这句她接了'),
    m('我', '我接一句', { isSelf: true, isOwner: true }),
    m('壬', '群友闲聊四')
  ];
  const r = handoffFocusLines(list, { names: ['小鲸鱼', '鲸鱼'], isSister: (x) => x.userId === '42' });
  const got = r.text.split('\n');
  assert.deepEqual(got, ['丙：@小鲸鱼 吃饭没', '丁：[引用 你：米饭]好吃吗', '戊：拍了拍', '己：鲸鱼今天好安静', '主人：我回来了', '克劳德姐姐：妹妹过来', '辛：这句她接了', '你：我接一句']);
  assert.equal(r.lines, 8);
  assert.equal(r.dropped, 2, '从最早留下的那句往后，丢掉的是「群友闲聊三」「群友闲聊四」');
  assert.ok(!r.text.includes('群友闲聊'));
  ok('原话：她说的、@ / 引用 / 拍她、提到名字、老大、姐姐、她开口前那句留下；群友互聊丢掉');

  const many = Array.from({ length: 100 }, (_, i) => m('我', `第${i}句`, { isSelf: true }));
  const r2 = handoffFocusLines(many);
  assert.equal(r2.lines, 40);
  assert.ok(r2.text.endsWith('你：第99句') && r2.text.startsWith('你：第60句'));
  ok('原话：最多 40 句，留最新的');

  const long = handoffFocusLines(Array.from({ length: 40 }, () => m('我', '字'.repeat(500), { isSelf: true })), { maxChars: 3500 });
  assert.ok([...long.text].length <= 3500 && long.lines >= 1);
  assert.match(long.text.split('\n')[0], /^你：字{200}…$/);
  ok('原话：每句最多 200 字，总长 3500 字以内（从最旧的丢）');

  assert.deepEqual(handoffFocusLines([m('甲', '跟她无关')]), { text: '', lines: 0, dropped: 0 });
  assert.equal(handoffFocusLines([m('甲', '小鱼说'), m('甲', '鲸')], { names: ['鱼', '鲸'] }).lines, 0, '一个字的名字不拿来匹配');
  ok('原话：全是群友互聊 → 空；一个字的名字不算');
}

// ── 2. 碎碎念最后几段 ──
{
  const book = '# 碎碎念\n——11月3日 周二——\n一\n二\n\n三\n——11月4日 周三——\n四\n五\n六\n';
  assert.equal(ramblingTail(book, 4), '——11月3日 周二——\n三\n——11月4日 周三——\n四\n五\n六');
  assert.equal(ramblingTail(book, 2), '——11月4日 周三——\n五\n六');
  assert.equal(ramblingTail('', 4), '');
  assert.equal(ramblingTail('——11月4日 周三——\n', 4), '');
  ok('碎碎念：只带最后几段，最早那段上面的日期行带上');
}

// ── 3. 刚才在干嘛：合并 + 8 行；默认（姐姐）不变 ──
{
  const at = (i) => T + i * 60e3;
  const life = [
    { at: at(0), kind: 'tool', name: 'home', text: '{"action":"look"}' },
    { at: at(1), kind: 'tool', name: 'home', text: '{"action":"look"}' },
    { at: at(2), kind: 'tool', name: 'home', text: '{"action":"look"}' },
    { at: at(3), kind: 'tool', name: 'home', text: '{"action":"sit"}' },
    ...Array.from({ length: 10 }, (_, i) => ({ at: at(4 + i), kind: 'tool', name: `t${i}`, text: '' })),
    { at: at(20), kind: 'tool', name: 'qq_wait_for_messages', text: '' }
  ];
  const plain = trailBlock(life);
  assert.equal((plain.match(/^ {2}\[/gm) || []).length, 14, '默认不合并、不限 8 行（姐姐那边照旧）');
  assert.ok(!plain.includes('×'));
  const merged = trailBlock(life.slice(0, 5), { merge: true });
  assert.match(merged, /home \{"action":"look"\} ×3\n/);
  assert.match(merged, /home \{"action":"sit"\}\n/);
  assert.equal((merged.match(/^ {2}\[/gm) || []).length, 3);
  const eight = trailBlock(life, { tools: 8, merge: true });
  assert.equal((eight.match(/^ {2}\[/gm) || []).length, 8);
  assert.ok(eight.includes('t9') && !eight.includes('qq_wait_for_messages'));
  ok('刚才在干嘛：相邻同名同参数并成 ×N，取最后 8 行；不传 merge 跟以前一样');
}

// ── 4. 接线 ──
{
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  const a = bridge.indexOf('function buildMoveHandoffV2(');
  const seg = bridge.slice(a, bridge.indexOf('\n  }\n', a));
  assert.match(seg, /const lastFew = ramblingTail\(rambling, 4\);/);
  // 2026-11-05 七之十：挑出来的 40 句换成最后 30 轮原话（scripts/test-raw30.mjs）
  // 2026-12-02 跟上 11-22 家里会话换会话时几处原话按时间合在一起（famKeys），单处时仍是 4000 字
  assert.match(seg, /famKeys\.flatMap\(\(k\) => \(getSocialV2State\(k\)\.recentMessages \|\| \[\]\)/);
  assert.match(seg, /const lastTurns = lastTurnsBlock\(lastRows\.map\(/);
  assert.ok(seg.includes('{ turns: 30, maxChars: famKeys.length > 1 ? 6000 : 4000, lineChars: 200, othersPerTurn: 6,'));
  assert.ok(seg.includes('更早的聊天可以用 qq_get_recent_messages 自己翻。'));
  assert.ok(seg.includes('（整本在你脑子里的 日子/碎碎念/碎碎念.md，前面的都在）'));
  assert.ok(!seg.includes('handoffRecentLines') && !seg.includes('lastTwo'));
  // 原样保留的几块
  assert.ok(seg.includes('`【soul（你是谁）】\\n${read(WHALE_BRAIN.soul)}`'));
  assert.ok(seg.includes("parts.push(`【便签（你自己记的，随你改）】\\n${isOwner ? '' : STICKY_NOT_PRIVATE_NOTE + '\\n'}${n.text.trim()}`)"));
  assert.ok(seg.includes('`【那会儿的心情和原因】\\n${moodNote}`'));
  assert.ok(seg.includes("episodeStore.handoffBlock('', { hours: 72, max: 3, title: '【感受最深的几个瞬间（你自己留下的）】\\n' })"));
  assert.ok(bridge.includes('mv.trail = trailBlock(life, { skewMs: clockSkewMs, tools: 8, merge: true })'));
  const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  assert.ok(sister.includes('trail = trailBlock(life, { skewMs: clockSkewMs() });'), '姐姐的调用不变');
  ok('接线：交接用新原话 / 碎碎念 / 8 行轨迹；灵魂、便签、心情、瞬间原样；姐姐那边不动');
}

console.log(`\n${passed} 组通过`);
