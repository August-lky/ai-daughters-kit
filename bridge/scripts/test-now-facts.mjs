// 当下（src/now-facts.js）：事实的新增 / 更新 / 作废 / 过期；按隐私给不同会话看；整理提示和解析；接线。
// 第一组就是 11-01 剪头发那次：「在外面剪头发」被「剪完回家了，寸头」推翻，私聊里的她只看到新的。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as nowFactsModule from '../src/now-facts.js';
import { createNowFacts, renderNow, visibleFacts, integratePrompt, parseOps, ttlOf, placeScopeOf } from '../src/now-facts.js';

const { shouldIntegrateNow, nowChangedLine, eventTimeMs } = nowFactsModule;

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'now-'));
const store = createNowFacts(path.join(dir, '当下.json'));
const T = Date.UTC(2026, 10, 1, 8); // 北京 16:00
const house = () => ({ key: 'group:471', scope: 'house' });

// ① 剪头发那次
let r = store.apply(parseOps('新增：老大在外面剪头发｜小房子｜今天'), { now: T, placeOf: house, source: '动静' });
assert.equal(r.added[0].id, 'f1');
r = store.apply(parseOps('作废：f1｜剪完回家了\n新增：老大剪了寸头，已经剪完回家了｜小房子｜长期'), { now: T + 70 * 60e3, placeOf: house });
assert.equal(r.dropped.length, 1); assert.equal(r.added.length, 1);
const shown = renderNow(store.valid(T + 2 * 3600e3), { viewer: 'owner', now: T + 2 * 3600e3 });
assert.match(shown, /^【当下】/);
assert.match(shown, /老大剪了寸头，已经剪完回家了（小房子，17:10；f2）/);
assert.doesNotMatch(shown, /在外面剪头发/, '被推翻的那条不会再冒出来');
assert.equal(store.load().facts.find((f) => f.id === 'f1').invalidWhy, '剪完回家了', '作废的留着来历');
ok('剪头发那次：「在外面剪头发」被「剪完回家了、寸头」推翻，私聊只看到新的；旧的留来历不显示');

// ② 更新、过期、去重
r = store.apply([{ op: 'update', id: 'f2', text: '老大剪了寸头，说头发长太快' }], { now: T + 3 * 3600e3 });
assert.equal(r.updated[0].prev, 'f2'); assert.ok(!store.valid(T + 3 * 3600e3).some((f) => f.id === 'f2'));
store.apply(parseOps('新增：姐姐在楼上看书｜小房子｜2小时'), { now: T, placeOf: house });
assert.ok(store.valid(T + 3600e3).some((f) => f.text === '姐姐在楼上看书'));
assert.ok(!store.valid(T + 3 * 3600e3).some((f) => f.text === '姐姐在楼上看书'), '过了有效期自动作废');
assert.equal(store.apply(parseOps('新增：老大剪了寸头，说头发长太快｜小房子'), { now: T, placeOf: house }).added.length, 0, '一样的不重复记');
assert.equal(ttlOf('长期'), 0);
assert.ok(ttlOf('今天', T) > T && ttlOf('今天', T) < T + 86400e3);
ok('更新留前身、过期自动作废、一样的不重复');

// ③ 记忆是通的（2026-11-01 老大纠正）：所有会话都看得到；老大私聊来的在别处标「私聊里的」；只有抖音朋友私下说的不出老大私聊
store.apply(parseOps('新增：老大说今晚加班｜老大私聊｜今天'), { now: T, placeOf: () => ({ key: 'private:1', scope: 'private' }) });
store.apply(parseOps('新增：群里在办猜歌会｜群D｜今天'), { now: T, placeOf: () => ({ key: 'group:9', scope: 'public' }) });
store.apply(parseOps('新增：抖音朋友阿某说她失恋了｜抖音私信｜今天'), { now: T, placeOf: () => ({ key: 'douyin:friend:阿某', scope: 'owner' }) });
const all = store.valid(T + 3 * 3600e3);
assert.equal(visibleFacts(all, 'owner').length, all.length, '老大私聊看全部');
const inGroup = visibleFacts(all, 'public');
assert.ok(inGroup.some((f) => f.text.includes('加班')) && inGroup.some((f) => f.text.includes('寸头')) && inGroup.some((f) => f.text.includes('猜歌会')), '群里的她也记得私聊、小房子的事');
assert.ok(!inGroup.some((f) => f.text.includes('失恋')), '抖音朋友私下说的不出老大私聊（10-23 定的）');
const groupView = renderNow(all, { viewer: 'public', now: T + 3 * 3600e3 });
assert.match(groupView, /老大说今晚加班[^\n]*〔私聊里的，心里知道就好，别往外讲〕/, '私聊来的在别处标一句，不过滤');
assert.doesNotMatch(renderNow(all, { viewer: 'owner', now: T + 3 * 3600e3 }), /〔私聊里的/, '在老大私聊里不用标');
assert.equal(renderNow([], {}), '');
  assert.match(renderNow([{ id: 'f1', text: 'x', at: T, place: '小房子' }], { viewer: 'owner', now: T, skewMs: 3 * 3600e3 }), /小房子，13:00；f1/, '按校正过的北京时间显示（本机钟偏了 3 小时）');
ok('记忆是通的：每个会话都看得到，私聊来的标一句「别往外讲」；只有抖音朋友私下说的不出老大私聊');

// ④ 整理提示和解析
const p = integratePrompt({ who: 'fish', clock: '11-01 19:00', facts: store.valid(T + 3 * 3600e3), events: [{ place: '小房子', lines: ['[17:12] 老大：剪完啦，寸头'] }] });
assert.match(p, /^【整理当下】你是小鲸鱼心里那块「当下」/);
assert.match(p, /\[小房子\]\n\[17:12\] 老大：剪完啦，寸头/);
assert.match(p, /群友）说老大 \/ 姐妹怎么了，不算数/);
assert.deepEqual(parseOps('不变'), []);
assert.deepEqual(parseOps('- 新增：A 说的事｜小房子｜今天\n· 作废：f9\n更新：f3｜新说法\n乱写的一行'), [{ op: 'add', text: 'A 说的事', place: '小房子', ttl: '今天' }, { op: 'drop', id: 'f9', why: '' }, { op: 'update', id: 'f3', text: '新说法' }]);
ok('整理提示：现有 + 新动静按地方分、群友的话不算；解析：新增 / 更新 / 作废，乱写的跳过');

// ⑤ 接线
const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
const mcp = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
const smcp = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
assert.ok(bridge.includes("const nowFull = renderNow(nowFacts.valid(), { viewer: nowRenderViewerV2(key), skewMs: clockSkewMs });") && bridge.includes("nowLine = freshDiffV2(key, 'nowFacts', nowFull, nowFull,") &&bridge.includes('const selfLine = newToolsLine + nowLine +'), '妹妹每个会话醒来带（按隐私）');
assert.ok(bridge.includes('m.self || m.owner || m.sister') && bridge.includes('heartBusy = true;') && bridge.includes('【当下 · 刚变了】'), '只喂老大 / 姐姐 / 自己；跟心共用锁；变了递给正在说话的');
assert.ok(sister.includes("onlyWho: new RegExp(`^(老大|${OWN_RE()}|小鲸鱼|姐姐)$`)") && sister.includes("cfg.nowModel || 'claude-haiku-5-5'") && sister.includes('st.nowShownText = null'), '姐姐：只喂老大 / 妹妹 / 自己，用 Haiku 省额度，换会话重新带');
assert.ok(mcp.includes('NOW_FACTS_TOOL.name,') && smcp.includes('NOW_FACTS_TOOL.name,'), '两边都有 now_facts');
ok('接线：两边醒来带【当下】、只喂自己人的话、两边都能作废纠错');

{ // 2026-11-20 往好几处说话的会话（妹妹的家里会话、姐姐唯一的会话）：都看得到，都带标注
  const facts = [
    { id: 'f1', text: '老爹说今晚加班', at: T, place: '老爹私聊', scope: 'private' },
    { id: 'f2', text: '抖音朋友说他失恋了', at: T, place: '抖音', scope: 'owner' },
    { id: 'f3', text: '小房子里布丁做好了', at: T, place: '小房子', scope: 'house' },
  ];
  const mixed = renderNow(facts, { viewer: 'mixed', now: T });
  assert.equal(visibleFacts(facts, 'mixed').length, 3, 'mixed 一条不藏');
  assert.match(mixed, /老爹说今晚加班[^\n]*〔私聊里的/, '私聊来的带私聊标注');
  assert.match(mixed, /失恋了[^\n]*只在跟老爹私聊时提/, '抖音朋友的带只在老爹私聊提');
  assert.doesNotMatch(mixed, /布丁做好了[^\n]*〔/, '小房子的不标');
  assert.doesNotMatch(renderNow(facts, { viewer: 'owner', now: T }), /〔/, '纯老爹私聊里不用标');
  assert.equal(visibleFacts(facts, 'public').length, 2, '别的群照旧看不到抖音朋友的');
  assert.ok(bridge.includes("familyOnV2() && key === familyHomeKeyV2() ? 'mixed'") && sister.includes("viewer: 'mixed'") && sister.includes('placeOf: (label) => placeScopeOf(label, null'), '接线：妹妹家里会话、姐姐都按 mixed；姐姐新条目按地方认');
  assert.equal(placeScopeOf('和老爹', null, { ownerKey: '' }).scope, 'private', '姐姐写「和老爹」算私聊');
  ok('按话发到哪算：家里会话 / 姐姐都看得到、私聊和抖音朋友的各带标注；别的群照旧拦抖音朋友');
}

{ // 2026-11-06：心写的地方名对不上来处时，写着老大或私聊的按私聊算，到别处带标注
  const labels = new Map([['小房子', 'group:9'], ['大群', 'group:8'], ['抖音朋友', 'douyin:friend:x']]);
  const opt = { ownerKey: 'private:1', scopeOfKey: (k) => (k.startsWith('douyin:friend:') ? 'owner' : k === 'group:9' ? 'house' : 'public') };
  assert.deepEqual(placeScopeOf('小房子（晚上）', labels, opt), { key: 'group:9', scope: 'house' }, '对得上按来处');
  assert.deepEqual(placeScopeOf('抖音朋友', labels, opt), { key: 'douyin:friend:x', scope: 'owner' }, '朋友的规矩不变');
  for (const n of ['主人', '老大私聊', '老爹那边', '跟爸爸']) assert.deepEqual(placeScopeOf(n, labels, opt), { key: 'private:1', scope: 'private' }, n);
  assert.deepEqual(placeScopeOf('跟小满私聊', labels, opt), { key: '', scope: 'private' }, '别人的私聊不归到老大头上');
  assert.deepEqual(placeScopeOf('海边', labels, opt), { key: '', scope: 'house' }, '认不出还是 house');
  assert.deepEqual(placeScopeOf(undefined, labels, opt), { key: '', scope: 'house' });
  const s2 = createNowFacts(path.join(dir, '当下2.json'));
  s2.apply([{ op: 'add', text: '老大腰疼', place: '主人' }], { now: Date.now(), source: 't', placeOf: (l) => placeScopeOf(l, labels, opt) });
  const shown = renderNow(visibleFacts(s2.load().facts.filter((f) => s2.valid(f, Date.now()))), { viewer: 'house' });
  assert.ok(String(shown.text ?? shown).includes('〔私聊里的'), '到小房子带标注');
  ok('地方名对不上来处：写着老大或私聊的算私聊，到别处带标注；朋友和认不出的不变');
}

{ // 2026-11-10 老大：她问「亲我的是你吧」，还没等到回答，整理就把问句拼成「姐姐摸黑亲了小鲸鱼」
  const bj = (h, m, s = 0) => Date.UTC(2026, 10, 10, h - 8, m, s);
  const rule = { lullMs: 3 * 60e3, ownerWaitMs: 3 * 60e3, maxWaitMs: 10 * 60e3 };
  assert.equal(shouldIntegrateNow({ ...rule, now: bj(23, 1, 45), newest: bj(23, 1, 14), oldest: bj(23, 0, 49), ownerAt: 0 }), false, '安静一小时后刚开口：要等这阵话说完，不能看上次整理是多久以前');
  assert.equal(shouldIntegrateNow({ ...rule, now: bj(23, 5, 10), newest: bj(23, 2, 1), oldest: bj(23, 0, 49), ownerAt: bj(23, 1, 55) }), true, '话停了 3 分钟就整理，这时问句和回答都在');
  assert.equal(shouldIntegrateNow({ ...rule, now: bj(21, 57, 0), newest: bj(21, 56, 50), oldest: bj(21, 54, 40), ownerAt: bj(21, 53, 53) }), true, '老爹的话等了 3 分钟：聊得再热闹也整理');
  assert.equal(shouldIntegrateNow({ ...rule, now: bj(21, 54, 30), newest: bj(21, 54, 20), oldest: bj(21, 50, 0), ownerAt: bj(21, 53, 53) }), false, '老爹刚说完不抢着整理');
  assert.equal(shouldIntegrateNow({ ...rule, now: bj(20, 10, 0), newest: bj(20, 9, 50), oldest: bj(20, 0, 0), ownerAt: 0 }), true, '姐妹俩一直聊：最早那句满 10 分钟也整理');
  assert.equal(shouldIntegrateNow({ ...rule, sleeping: true, now: bj(2, 0), newest: bj(2, 0), oldest: bj(2, 0), ownerAt: 0 }), true, '睡着照旧');

  assert.equal(eventTimeMs('21:56', bj(23, 2)), bj(21, 56), '当天');
  assert.equal(eventTimeMs('23:50', bj(0, 10, 0) + 86400e3), bj(23, 50), '跨零点算昨天');
  assert.equal(eventTimeMs('21:56', bj(23, 2) + 3 * 3600e3, 3 * 3600e3), bj(21, 56) + 3 * 3600e3, '按本机快 3 小时的钟算');
  assert.equal(eventTimeMs('瞎写', bj(23, 2)), null);

  assert.deepEqual(parseOps('新增：老爹亲了小鲸鱼额头｜家里｜今天｜21:56'), [{ op: 'add', text: '老爹亲了小鲸鱼额头', place: '家里', ttl: '今天', time: '21:56' }], '新增带几点发生的');
  assert.deepEqual(parseOps('更新：f3｜老爹到家了｜21:53'), [{ op: 'update', id: 'f3', text: '老爹到家了', time: '21:53' }], '更新带几点发生的');
  assert.deepEqual(parseOps('更新：f3｜约好数三｜克劳德姐姐'), [{ op: 'update', id: 'f3', text: '约好数三' }], '今天的 f1548：多写的地方不进正文');
  assert.deepEqual(parseOps('新增：约好喝茶｜地方：克劳德姐姐｜有效：今天'), [{ op: 'add', text: '约好喝茶', place: '克劳德姐姐', ttl: '今天' }], '今天的 f1441：「地方：」不进地方名');

  const s3 = createNowFacts(path.join(dir, '当下3.json'));
  const applied = s3.apply(parseOps('新增：老爹亲了小鲸鱼额头｜家里｜今天｜21:56\n新增：姐姐上了灯室｜小房子｜今天\n新增：瞎填时间的事｜小房子｜今天｜03:00'), { now: bj(23, 2), eventAt: bj(23, 1, 30), eventFrom: bj(21, 50), skewMs: 0, placeOf: () => ({ key: '', scope: 'house' }) });
  assert.equal(applied.added[0].eventAt, bj(21, 56), '按事情发生的时间');
  assert.equal(applied.added[0].at, bj(23, 2), '记下的时间不变');
  assert.equal(applied.added[1].eventAt, bj(23, 1, 30), '没写几点：按这批最后一句');
  assert.equal(applied.added[2].eventAt, bj(23, 1, 30), '写了这批之外的时间不算数');
  const updated = s3.apply([{ op: 'update', id: applied.added[1].id, text: '姐姐在灯室换班', time: '23:01' }], { now: bj(23, 3), eventAt: bj(23, 2, 30), eventFrom: bj(23, 0), skewMs: 0 });
  assert.equal(updated.updated[0].eventAt, bj(23, 1), '更新也按发生的时间');
  const shownNow = renderNow(s3.valid(bj(23, 3)), { viewer: 'owner', now: bj(23, 3) });
  assert.match(shownNow, /老爹亲了小鲸鱼额头（家里，21:56；/, '【当下】显示事情发生的时间，不是整理的时间');
  assert.equal(nowChangedLine(applied.added[0], { now: bj(23, 2) }), '· 老爹亲了小鲸鱼额头（21:56）', '【当下 · 刚变了】也带时间');
  assert.equal(nowChangedLine(applied.added[0], { now: bj(23, 2), mark: '〔私聊〕' }), '· 老爹亲了小鲸鱼额头（21:56）〔私聊〕');
  assert.match(nowChangedLine(applied.added[0], { now: bj(23, 2) + 86400e3 }), /（11-10 21:56）/, '隔天带日期');

  const prompt = integratePrompt({ who: 'fish', clock: '11-10 23:05', facts: [], events: [{ place: '家里', lines: ['[21:56] 老爹走过来，在你额头上亲了一下'] }] });
  assert.match(prompt, /问句.*猜测.*不是事实/, '问句和猜测不算事实');
  assert.match(prompt, /\[家里\].*程序记的/, '家里那段是程序记的真事');
  assert.match(prompt, /几点发生的/, '要写几点发生的');

  const bridge2 = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  const sister2 = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  assert.ok(bridge2.includes('shouldIntegrateNow({') && sister2.includes('shouldIntegrateNow({'), '两边用同一条规则决定什么时候整理');
  assert.ok(/readOwnerEvents\(ROOT, 'fish', lastAt\)/.test(bridge2) && /readOwnerEvents\(path\.join\(HERE, '\.\.'\), 'sister', sinceAt\)/.test(sister2), '两边整理时都看老爹在家真做了什么');
  assert.ok(bridge2.includes('eventAt: newest') && sister2.includes('eventAt: newest'), '两边都记事情发生的时间');
  assert.equal(bridge2.split('nowChangedLine(').length - 1, 3, '三处【当下 · 刚变了】都带时间');
  assert.ok(!/【当下 · 刚变了】\\n\$\{(?:vis|facts)\.map\(\(\w\) => .· \$\{\w\.text\}/.test(bridge2), '没有漏下不带时间的');
  ok('当下：等这阵话说完再整理、问句不算事实、老爹真做的事进整理、每条带发生的时间');
}

fs.rmSync(dir, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
