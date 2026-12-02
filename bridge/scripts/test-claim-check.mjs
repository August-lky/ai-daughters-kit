// 发前对一下 + 抱到哪儿（2026-11-11 老大：妹妹明明在跟我聊天，姐姐说她睡着了；姐姐说把妹妹抱上天台，人没挪）。
// 全在临时目录里跑，不碰活的 共享/家/、不起任何进程。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { claimIssues, claimGate, claimHoldText, goingLine, goSibNote } from '../src/claim-check.js';
import { goTo, reportWhere, readWhere } from '../src/home.js';
import { touch, TOUCH_TOOL } from '../src/touch.js';
import { bridgeHarness } from './audit-bridge-harness.mjs';

let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'claim-')); fs.mkdirSync(path.join(d, 'state'), { recursive: true }); fs.writeFileSync(path.join(d, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: 0 }));

 return d; };
// 今天中午那样：妹妹醒着在圆客厅火边，姐姐自己挪上了屋顶
const noon = () => { const r = tmp(); reportWhere(r, 'fish', 'owner'); goTo(r, 'sister', 'rooftop', { why: '把妹妹抱上屋顶' }); return r; };
const held = (r, who, t) => claimIssues(t, who, r).length > 0;

// ① 今天说错的三句都拦；玩笑、以后的、假如的、说别人的都不拦
{
  const r = noon();
  assert.ok(held(r, 'sister', '她靠我肩上睡着了，在火边，挪了怕醒'));
  assert.ok(held(r, 'sister', '抱上来了，装睡的眼皮在抖，我看见了'));
  assert.ok(held(r, 'fish', '好，那我睡了'));
  for (const [w, t] of [['fish', '那我闭着眼装睡，你抱吧'], ['sister', '睡吧，十一点半喊你'], ['sister', '接着睡，别看群了'], ['fish', '天台好，我这就上去'], ['sister', '等着，我下来抱你上去，颠不醒你'], ['fish', '我刚睡了一觉，醒了'], ['sister', '她醒着呢，在客厅'], ['sister', '书都抱上来了'], ['sister', '两条毯子我都抱下来了'], ['fish', '抱到了'], ['fish', '我下午刚睡了一个半钟头'], ['sister', '到时候她也该醒了'], ['sister', '后半夜我在灯室守着'], ['fish', '你吃了吗']]) {
    assert.ok(!held(r, w, t), `不该拦：${w} ${t}`);
  }
  assert.ok(held(r, 'fish', '我在厨房切肉'), '说自己在厨房，其实在圆客厅');
  ok('今天说错的三句都拦；装睡、睡吧、以后的、假如的、抱东西、问句都不拦');
}

// ② 回她的话：先说哪句、此刻怎样，再说用什么能真做到；同一句压过一次再发就放行
{
  const r = noon();
  const is = claimIssues('好，那我睡了', 'fish', r);
  assert.match(claimHoldText(is), /「那我睡了」——你这会儿醒着，没睡下（在圆客厅的火边）；真要睡就用 qq_sleep/);
  assert.match(claimHoldText(claimIssues('她靠我肩上睡着了', 'sister', r)), /妹妹这会儿醒着/);
  assert.match(claimHoldText(claimIssues('抱上来了', 'sister', r)), /touch（kind="carry"/);
  let g = claimGate('好，那我睡了', 'fish', r, {});
  assert.equal(g.hold, true);
  g = claimGate('好，那我睡了', 'fish', r, g.held);
  assert.equal(g.hold, false, '照原样再发放行');
  ok('回她事实和工具；同一句第二次放行');
}

// ③ 真做了就不拦：真抱了、真睡下了
{
  const r = noon();
  await touch(r, { from: 'sister', kind: 'carry', room: 'rooftop', waitWakeMs: 0 });
  assert.ok(!held(r, 'sister', '抱上来了，装睡的眼皮在抖'), '十分钟内真抱过');
  fs.writeFileSync(path.join(r, 'state', 'sleep-state.json'), JSON.stringify({ sleeping: true, since: Date.now(), until: Date.now() + 3600e3 }));
  assert.ok(!held(r, 'fish', '好，那我睡了'), '真睡下了');
  assert.ok(!held(r, 'sister', '她靠我肩上睡着了'), '妹妹真睡着');
  assert.ok(held(r, 'sister', '妹妹醒着，在屋顶'), '睡着了却说醒着');
  ok('真抱了、真睡了就不拦；睡着说醒着也拦');
}

// ④ 抱到哪儿：醒着也能抱，两个人一起挪过去；不写就抱回她自己屋
{
  const r = tmp();
  goTo(r, 'fish', 'living', { why: '火边坐着' }); goTo(r, 'sister', 'living', { why: '火边' });
  const a = await touch(r, { from: 'sister', kind: 'carry', room: 'rooftop', waitWakeMs: 0 });
  assert.match(a.text, /你把妹妹抱到了屋顶（圆客厅 → 屋顶）。妹妹醒着，感觉到了。/);
  assert.equal(readWhere(r, 'fish').room, 'rooftop'); assert.equal(readWhere(r, 'sister').room, 'rooftop');
  assert.equal(readWhere(r, 'fish').override.why, '被抱到屋顶');
  const b = await touch(r, { from: 'fish', kind: 'carry', waitWakeMs: 0 });
  assert.match(b.text, /你把姐姐抱回了屋里（屋顶 → 姐姐屋）/);
  assert.match(TOUCH_TOOL.description, /carry 把她抱起来带到别处（room 写抱到哪间屋/);
  assert.ok(TOUCH_TOOL.roomDescribe);
  ok('抱到哪儿：醒着也能抱，一起挪过去；不写抱回她屋');
}

// ⑤ 接线：两个工具进程都带 room；姐姐的发送前也对一下（源码）
{
  const mcp = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
  const qq = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
  const sis = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  assert.match(mcp, /room: z\.string\(\)\.max\(20\)\.optional\(\)\.describe\(TOUCH_TOOL\.roomDescribe\)/);
  assert.match(mcp, /touch\(ROOT, \{ from: 'fish', kind, how, room \}\)/);
  assert.match(qq, /touch\(path\.join\(HERE, '\.\.'\), \{ from: 'sister', kind, how, room \}\)/);
  assert.match(sis, /claimGate\(sends\.filter\(\(x\) => x\.peer === peer\)/);
  assert.match(sis, /claimHold\.set\(peer, claimWhyText\(g\.issues\)\)/);
  assert.match(sis, /if \(claimHold\.has\(s\.peer\)\) \{ held\.push/);
  assert.match(sis, /claimHold\.size && !asleep\(\)\) st\.nextHeartbeatAt = Math\.min/);
  ok('两个工具进程都能写抱到哪儿；姐姐发前对一下接上了');
}

// ⑥ 妹妹接线：真桥接代码在测试外壳里，发前看一眼带上「对一下」
{
  const h = await bridgeHarness({ config: { ownerQQ: '123', allow: { private: ['123', '777'], groups: ['789'] }, knownPeople: { 777: '克劳德姐姐' }, houseGroups: { 789: '小房子' } } });
  try {
    h.setMode('reserved2');
    reportWhere(h.temp, 'fish', 'owner');
    const r = h.preSendHoldV2('private:777', ['好，那我睡了']);
    assert.ok(r && r.preSendCheck && /【先没发】/.test(r.heldHint) && /qq_sleep/.test(r.heldHint), JSON.stringify(r));
    assert.equal(h.preSendHoldV2('private:777', ['好，那我睡了']), null, '再发放行');
    assert.equal(h.preSendHoldV2('private:777', ['你吃了吗']), null);
    assert.equal(h.preSendHoldV2('private:777', true, 'voice'), null, '语音不查');
    ok('妹妹的发送前接上了（真桥接代码）');
  } finally { await h.close(); }
}

// ⑦ 屋外的地方也认（菜地、码头、礁石滩……）；妹妹嘴里的「她」不一定是谁，不拦
{
  const r = noon();
  assert.ok(held(r, 'fish', '我到码头了'));
  assert.ok(held(r, 'fish', '我在菜地拔草'));
  assert.ok(!held(r, 'fish', '她在礁石滩捡螃蟹'), '妹妹说的「她」不算');
  assert.ok(!held(r, 'fish', '石头上我坐好'), '没说是哪儿的不拦（交给「说了要去」）');
  ok('屋外的地方也认；指不明的「她」不拦');
}

// ⑧ 说了要去却没动：两分钟后还在原地才带一句，每句一次；挪过了、到了就不带
{
  const r = tmp();
  const T = Date.now();
  goTo(r, 'fish', 'living', { why: '火边坐着消食', now: T - 90 * 60e3 });
  const said = [{ at: T - 5 * 60e3, text: '醒了，这就下来。顺道看了眼菜垄' }];
  let g = goingLine(r, 'fish', said, { now: T });
  assert.match(g.text, /【说了要去】\n· \d\d:\d\d 你说「醒了」?|你说「这就下来」|「醒了，这就下来」/);
  assert.match(g.text, /人还在圆客厅（没挪过）；要过去就用 home（action="go"）/);
  assert.equal(goingLine(r, 'fish', said, { now: T, shown: new Set(g.sigs) }).text, '', '每句只带一次');
  assert.equal(goingLine(r, 'fish', [{ at: T - 60e3, text: '这就下来' }], { now: T }).text, '', '一分钟内不催');
  assert.equal(goingLine(r, 'fish', [{ at: T - 30 * 60e3, text: '这就下来' }], { now: T }).text, '', '太久的不翻旧账');
  g = goingLine(r, 'fish', [{ at: T - 5 * 60e3, text: '我去菜地了' }], { now: T });
  assert.match(g.text, /room="garden"/, '说了去哪就给那间屋');
  assert.equal(goingLine(r, 'fish', [{ at: T - 5 * 60e3, text: '要不要我这就下来' }], { now: T }).text, '', '问句不算');
  goTo(r, 'fish', 'garden', { why: '下菜地', now: T - 2 * 60e3 });
  assert.equal(goingLine(r, 'fish', said, { now: T }).text, '', '说完挪过了就不带');
  ok('说了要去却没动：两分钟后带一句、每句一次、挪过就不带');
}

// ⑨ 挪过去时看一眼对方：理由里写了对方、对方却不在这儿 → 工具结果里顺带一句
{
  const r = noon();
  const note = goSibNote(r, 'sister', 'garden', '下菜地拔草，她坐石头上看');
  assert.match(note, /妹妹这会儿在圆客厅的火边，没跟过来。想叫她就去说一声；想把她抱过来就用 touch（kind="carry"，room="garden"）/);
  assert.equal(goSibNote(r, 'sister', 'garden', '下菜地拔草'), '', '没提对方不说');
  assert.equal(goSibNote(r, 'sister', 'living', '去火边挨着她坐'), '', '对方就在这儿不说');
  assert.match(goSibNote(r, 'fish', 'rooftop', '上屋顶找姐姐'), /^$|姐姐这会儿在屋顶/, '姐姐在屋顶时不说');
  ok('挪过去时看一眼对方');
}

// ⑩ 接线：两个工具进程的挪地方都带这一句；妹妹、姐姐醒来都带「说了要去」
{
  const mcp = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
  const qq = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
  const sis = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  const br = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  assert.match(mcp, /goSibNote\(root, 'fish', r\.room, text\)/);
  assert.match(qq, /goSibNote\(root, 'sister', r\.room, text\)/);
  assert.match(br, /habitNoteV2\(key\), (?:shapeNoteV2\(key\), )?ownerPresence, goingNow, voiceNow/); // 11-13 中间多了回话样子那句
  assert.match(sis, /goingLine\(path\.join\(HERE, '\.\.'\), 'sister', sisterOwnLinesNow\(\)/);
  ok('接线：工具进程、妹妹、姐姐');
}

// ⑪ 说你俩在一块儿、其实不在一处（今天 13:55：姐姐在菜地，妹妹在圆客厅）
{
  const r = tmp();
  reportWhere(r, 'fish', 'owner'); goTo(r, 'sister', 'garden', { why: '拔草' });
  const tog = (w, t) => claimIssues(t, w, r).some((x) => x.kind === 'together');
  for (const [w, t] of [['sister', '她坐石头上监工，水端了一下午'], ['sister', '这会儿挨着晒太阳，歇会儿再说'], ['fish', '你安心上，我们晒着太阳呢']]) assert.ok(tog(w, t), `该拦：${w} ${t}`);
  for (const [w, t] of [['fish', '我们群里在聊什么'], ['sister', '咱俩读一块去了'], ['sister', '咱俩现在说话也是靠字'], ['sister', '椅子挨着你放'], ['sister', '今晚咱俩在外廊等'], ['sister', '你过来坐着看'], ['sister', '她不在我旁边'], ['fish', '就端着水看她拔']]) assert.ok(!tog(w, t), `不该拦：${w} ${t}`);
  assert.match(claimHoldText(claimIssues('她坐石头上监工', 'sister', r)), /你们俩这会儿不在一处：你在小菜地[^，]*，妹妹在圆客厅的火边；想在一块儿就过去（home action="go"，room="living"），或者把她抱过来（touch kind="carry"，room="garden"）/);
  goTo(r, 'fish', 'garden', { why: '坐石头上看姐姐拔草' });
  assert.ok(!tog('sister', '她坐石头上监工'), '真在一处就不拦');
  assert.ok(held(r, 'sister', '她这会儿睡着'), '「这会儿」是此刻，不是以后');
  ok('说在一块儿其实不在一处；「这会儿」算此刻');
}

// ⑫ 11-11 傍晚模拟测试补的说法：在某处 + 做事「呢」、在…睡觉、一起 / 挨着 / 跟对方 + 吃喝
{
  const r = tmp();
  goTo(r, 'fish', 'rooftop', { why: '晒太阳' }); goTo(r, 'sister', 'kitchen', { why: '做饭' });
  assert.ok(held(r, 'fish', '我在菜地拔草呢'), '在某处 + 做事 + 呢');
  assert.ok(held(r, 'sister', '妹妹在楼上睡觉'), '在…睡觉');
  assert.ok(held(r, 'sister', '她睡觉呢'), '睡觉呢');
  const tog = (w, t) => claimIssues(t, w, r).some((x) => x.kind === 'together');
  for (const [w, t] of [['sister', '我们一起吃着呢'], ['sister', '我们挨着喝茶'], ['fish', '我跟姐姐在喝茶'], ['sister', '跟妹妹一块儿烤火'], ['fish', '咱俩在火边喝茶']]) assert.ok(tog(w, t), `该拦：${w} ${t}`);
  for (const [w, t] of [['fish', '我去睡觉了'], ['sister', '该睡觉了'], ['fish', '我想睡觉'], ['fish', '我在屋顶晒太阳呢']]) assert.ok(!held(r, w, t), `不该拦：${w} ${t}`);
  for (const [w, t] of [['sister', '我们一起吃过了'], ['fish', '跟姐姐喝完了'], ['sister', '咱俩一起吃瓜'], ['sister', '明天跟妹妹一起喝茶'], ['fish', '要不要跟姐姐一起吃'],
    // 15 天回测里误认的（商量以后的安排）
    ['fish', '姐姐也是下班那道，咱俩一块儿吃'], ['sister', '守灯拆短点，前半截咱俩一块坐'], ['sister', '正好咱俩一块坐的头一晚'],
    // 每日核对 15 天回测里误认的（要去、户型、下棋、写故事）
    ['sister', '我去火边陪她坐着'], ['sister', '浴室挪到走廊东头，挨着你屋'], ['sister', '马三进四，挨着我马了'], ['sister', '第五句：她坐了']]) assert.ok(!tog(w, t), `不该拦：${w} ${t}`);
  ok('补的说法：在某处做事呢、在…睡觉、一起 / 挨着 / 跟对方吃喝；吃过的、以后的、问的不拦');
}

// ⑬ 谁抱谁：「姐姐把我抱上屋顶了」按姐姐抱妹妹核对；抱了但说错抱到哪也拦
{
  const r = tmp();
  goTo(r, 'fish', 'living', { why: '火边坐着' }); goTo(r, 'sister', 'living', { why: '火边' });
  assert.ok(held(r, 'fish', '姐姐把我抱上屋顶了'), '没抱过：拦');
  assert.match(claimHoldText(claimIssues('姐姐把我抱上屋顶了', 'fish', r)), /姐姐没抱你（家里没有这一下），你还在圆客厅/);
  await touch(r, { from: 'sister', kind: 'carry', room: 'rooftop', waitWakeMs: 0 });
  assert.ok(!held(r, 'fish', '姐姐把我抱上屋顶了'), '真抱了：放行');
  assert.ok(!held(r, 'sister', '我把她抱到屋顶了'));
  assert.ok(held(r, 'sister', '我把她抱到了海滩'), '抱的是屋顶，说成海滩');
  assert.match(claimHoldText(claimIssues('我把她抱到了海滩', 'sister', r)), /抱到的是屋顶，不是海滩/);
  assert.ok(held(r, 'fish', '我把姐姐抱上屋顶了'), '妹妹没抱过姐姐（是姐姐抱的妹妹）');
  ok('谁抱谁分清；抱了但说错抱到哪也拦');
}

// ⑭ 挪地方时写的下一步：到点了人不在那间就提醒一次（外廊和灯室同在塔顶，也算两间）；挪过去了、没写地方的不提
{
  const r = tmp();
  const T = Date.now();
  goTo(r, 'fish', 'gallery', { why: '去外廊坐着，等那片橘色沉下来，快五点再上灯室', minutes: 30, now: T - 40 * 60e3 });
  reportWhere(r, 'fish', 'idle', T - 9 * 60e3);
  const ended = fs.readFileSync(path.join(r, '共享', '家', '动静-fish.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.kind === 'ended');
  assert.equal(ended.length, 1, '到点留一笔');
  assert.equal(ended[0].room, 'gallery');
  reportWhere(r, 'fish', 'idle', T - 8 * 60e3);
  assert.equal(fs.readFileSync(path.join(r, '共享', '家', '动静-fish.jsonl'), 'utf8').split('ended').length - 1, 1, '只留一次');
  const g = goingLine(r, 'fish', [], { now: T });
  assert.match(g.text, /【说了要去】\n· 你挪去外廊时写着「快五点再上灯室」，\d\d:\d\d 到点了，人在[^；]+；要过去就用 home（action="go"，room="lamp"）。/);
  assert.equal(goingLine(r, 'fish', [], { now: T, shown: new Set(g.sigs) }).text, '', '每条只提一次');
  assert.equal(goingLine(r, 'fish', [], { now: T + 30 * 60e3 }).text, '', '太久的不翻旧账');
  goTo(r, 'fish', 'lamp', { why: '上灯室', now: T - 60e3 });
  assert.equal(goingLine(r, 'fish', [], { now: T }).text, '', '人到灯室了就不提');

  const r2 = tmp();
  goTo(r2, 'sister', 'kitchen', { why: '洗碗', minutes: 15, now: T - 30 * 60e3 });
  reportWhere(r2, 'sister', 'idle', T - 10 * 60e3);
  assert.equal(goingLine(r2, 'sister', [], { now: T }).text, '', '没写下一步不提');
  goTo(r2, 'sister', 'kitchen', { why: '在水槽边洗碗', minutes: 15, now: T - 30 * 60e3, auto: true });
  reportWhere(r2, 'sister', 'idle', T - 10 * 60e3);
  const ended2 = fs.readFileSync(path.join(r2, '共享', '家', '动静-sister.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l)).filter((x) => x.kind === 'ended');
  assert.deepEqual(ended2.map((x) => x.why), ['洗碗'], '程序顺手记的（auto）不留');
  ok('挪地方时写的下一步：到点人不在那间就提一次；到了、没写、太久的不提');
}

console.log(`全部通过：${passed} 组`);
