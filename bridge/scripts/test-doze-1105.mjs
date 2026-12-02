// 2026-11-05 睡着就留在原地 + 跨会话认得清谁在睡（老大：「下着棋靠着暖和的壁炉睡着了还能理解，像个机器人一样一言不发走回房间睡着，太奇怪了」；
// 「或者是她们自己像人一样，扛不住了要睡了，要么跟正在聊天的对象譬如姐姐或者我说一声要回房间睡了，或者现在就自己眯一会儿」；「姐妹俩都一样」）。
// 照 11-05 上午那次造：小房子里下棋、姐姐给她盖了毯子靠在一起、她顺手洗了个碗、10:24 用 qq_sleep 睡下（没说睡哪）。
// 全在临时目录里跑，不碰活的家。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { reportWhere, readWhere, goTo, fallAsleep, lookAround, homeLine, placeText } from '../src/home.js';
import { touch } from '../src/touch.js';
import { siblingNowLine, bodyFacts } from '../src/sibling-now.js';
import { meetingPrompt } from '../src/mind-board.js';
import { createNowFacts, renderNow, integratePrompt } from '../src/now-facts.js';
import { createState, step, sleepyFeel, SLEEPY_PHRASES } from '../src/hormones.js';
import { sleepWhereOf } from '../sister/sister.mjs';

const ok = (m) => console.log(`✅ ${m}`);
const T0 = Date.UTC(2026, 10, 5, 2, 20); // 北京 10:20
const MIN = 60e3;
const sun = { sunrise: '06:15', sunset: '17:05' };

function freshRoot() {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'doze-'));
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  fs.mkdirSync(path.join(root, 'sister', 'state'), { recursive: true });
  return root;
}
const sleeps = {
  fish: (root, on, now) => fs.writeFileSync(path.join(root, 'state', 'sleep-state.json'), JSON.stringify(on ? { sleeping: true, since: now, until: now + 10 * 3600e3 } : { sleeping: false })),
  sister: (root, on, now) => fs.writeFileSync(path.join(root, 'sister', 'state', 'sister-state.json'), JSON.stringify(on ? { sleep: { since: now, until: now + 10 * 3600e3 } } : { sleep: null }))
};
const SIS = { fish: 'sister', sister: 'fish' };
const SIS_NAME = { fish: '姐姐', sister: '妹妹' };
const BED = { fish: 'fishRoom', sister: 'sisterRoom' };
const noWake = { waitWakeMs: 0, rand: () => 0.99 };
/** 跟 bridge 的 syncBodyNowV2 / sister.mjs 的 syncBodyNow 一样：两条 slot 写进她自己的当下。 */
function syncBody(root, store, who, now) {
  const b = bodyFacts(root, who, { now });
  return [store.setSlot('body:self', b.self, { now, source: '身体' }), store.setSlot('home:sib', b.sib, { now, source: '家' })];
}

// ── 1. 11-05：在火边睡着就留在火边（两边各一遍）──
for (const who of ['fish', 'sister']) {
  const other = SIS[who];
  const root = freshRoot();
  sleeps.fish(root, false); sleeps.sister(root, false);
  reportWhere(root, who, 'house', T0);
  reportWhere(root, other, 'house', T0);
  await touch(root, { from: other, kind: 'blanket', now: T0 + MIN, ...noWake });
  await touch(root, { from: who, kind: 'lean', now: T0 + 2 * MIN, ...noWake });
  goTo(root, who, 'kitchen', { minutes: 15, why: '在水槽边洗碗', now: T0 + 3 * MIN, auto: true });
  const at = T0 + 4 * MIN;
  sleeps[who](root, true, at);
  const w = fallAsleep(root, who, { reason: '守了一整夜，答应了要去补觉。睡到正午起来做午饭。', now: at });
  assert.equal(w.room, 'living', `${who}：没说睡哪，留在圆客厅`);
  assert.equal(w.pose, `靠在火边睡着了，身上盖着毯子，跟${SIS_NAME[who]}靠在一起`, w.pose);
  for (let i = 1; i <= 90; i += 1) assert.equal(reportWhere(root, who, 'sleep', at + i * MIN).room, 'living', `睡着第 ${i} 分钟还在火边`);
  assert.match(lookAround(root, who, at + 90 * MIN, sun), /你在圆客厅，靠在火边睡着了/);
  const otherName = who === 'fish' ? '妹妹' : '姐姐';
  assert.match(homeLine(root, other, at + 90 * MIN, sun).text, new RegExp(`${otherName}在圆客厅（靠在火边睡着了`));
  // 对方看到的当下（她自己的那块）：对方靠在火边睡着了
  const otherStore = createNowFacts(path.join(root, `now-${other}.json`));
  syncBody(root, otherStore, other, at + 90 * MIN);
  assert.match(renderNow(otherStore.valid(), { viewer: 'owner' }), new RegExp(`${otherName}靠在火边睡着了.*（在圆客厅`)); // 2026-11-11 根治 A：后面带「几点起」
  assert.doesNotMatch(renderNow(otherStore.valid(), { viewer: 'owner' }), /床上/);
  // 对方走开了，「靠在一起」就不写了
  goTo(root, other, 'kitchen', { why: '去做午饭', now: at + 91 * MIN });
  assert.doesNotMatch(reportWhere(root, who, 'sleep', at + 92 * MIN).pose, /靠在一起/);
  // 醒来在哪就是哪：先待在火边，过一阵才跟着在做的事走
  sleeps[who](root, false);
  const up = reportWhere(root, who, 'idle', at + 100 * MIN);
  assert.deepEqual([up.room, up.text, up.pose], ['living', '刚睡醒', undefined], '醒来还在圆客厅');
  assert.notEqual(reportWhere(root, who, 'idle', at + 125 * MIN).text, '刚睡醒', '过一阵跟着在做的事走');
}
ok('11-05（两边各一遍）：盖着毯子靠着对方在火边睡着——留在火边，样子照实写；对方走开不写靠着；醒来还在火边');

// ── 2. 睡哪她自己定：here 留原地、bed 回床、屋子代号去那间；没说就留原地（两边各一遍）──
for (const who of ['fish', 'sister']) {
  const r1 = freshRoot();
  reportWhere(r1, who, 'read', T0);
  const h = fallAsleep(r1, who, { where: 'here', now: T0 + MIN });
  assert.deepEqual([h.room, h.pose], ['reading', '蜷在窗台座上睡着了'], `${who} 选 here：留在原地`);
  const r2 = freshRoot();
  reportWhere(r2, who, 'read', T0);
  const b = fallAsleep(r2, who, { where: 'bed', now: T0 + MIN });
  assert.deepEqual([b.room, b.spot, b.pose], [BED[who], '床上', undefined], `${who} 选 bed：回自己床上`);
  const r3 = freshRoot();
  reportWhere(r3, who, 'read', T0);
  const g = fallAsleep(r3, who, { where: BED[SIS[who]], now: T0 + MIN });
  assert.deepEqual([g.room, g.spot], [BED[SIS[who]], '挤在被窝里'], `${who} 填屋子代号：挤到对方被窝`);
  assert.equal(reportWhere(r3, who, 'sleep', T0 + 5 * 3600e3).room, BED[SIS[who]]);
  const r4 = freshRoot();
  reportWhere(r4, who, 'write', T0);
  assert.deepEqual([fallAsleep(r4, who, { now: T0 + MIN }).room, readWhere(r4, who).pose], ['kitchen', '趴在长桌上睡着了'], `${who} 没说：留原地`);
  const r5 = freshRoot();
  reportWhere(r5, who, 'house', T0);
  assert.equal(fallAsleep(r5, who, { reason: '跟老爹说了一声，回屋睡了', now: T0 + MIN }).room, BED[who], `${who} 话里说了回屋：回床`);
}
// 姐姐「去睡了：」后面写的睡在哪
assert.deepEqual(sleepWhereOf('回屋，自然醒'), { where: 'bed', spec: '自然醒' });
assert.deepEqual(sleepWhereOf('就在这儿'), { where: 'here', spec: '自然醒' });
assert.deepEqual(sleepWhereOf('就在这儿，7小时'), { where: 'here', spec: '7小时' });
assert.deepEqual(sleepWhereOf('外廊'), { where: 'gallery', spec: '自然醒' });
assert.deepEqual(sleepWhereOf('去妹妹的屋，自然醒'), { where: 'fishRoom', spec: '自然醒' });
assert.deepEqual(sleepWhereOf('到 8:30'), { where: '', spec: '到 8:30' });
assert.deepEqual(sleepWhereOf('自然醒'), { where: '', spec: '自然醒' });
ok('睡哪她自己定（两边各一遍）：here 留在原地、bed 回床、屋子代号去那间；没说留原地、话里说回屋就回床；「去睡了：回屋 / 就在这儿 / 外廊」认得出');

// ── 3. 被抱回屋才变：姐姐抱妹妹、妹妹抱姐姐、老爹抱 ──
for (const [who, by] of [['fish', 'sister'], ['sister', 'fish'], ['sister', 'owner'], ['fish', 'owner']]) {
  const root = freshRoot();
  sleeps.fish(root, false); sleeps.sister(root, false);
  reportWhere(root, who, 'house', T0);
  reportWhere(root, SIS[who], 'house', T0);
  sleeps[who](root, true, T0 + 2 * MIN);
  assert.equal(fallAsleep(root, who, { now: T0 + 2 * MIN }).room, 'living');
  for (let i = 3; i < 60; i += 1) reportWhere(root, who, 'sleep', T0 + i * MIN);
  assert.equal(readWhere(root, who).room, 'living', '没人挪：一直在火边');
  const c = await touch(root, { from: by, ...(by === 'owner' ? { to: who } : {}), kind: 'carry', now: T0 + 60 * MIN, ...noWake });
  assert.match(c.text, new RegExp(`圆客厅 → ${who === 'fish' ? '妹妹的屋' : '姐姐屋'}`), c.text);
  const after = reportWhere(root, who, 'sleep', T0 + 61 * MIN);
  assert.deepEqual([after.room, after.spot, after.pose], [BED[who], '床上', undefined], `${by} 抱 ${who} 回屋：到了床上接着睡`);
  assert.equal(reportWhere(root, who, 'sleep', T0 + 200 * MIN).room, BED[who]);
  sleeps[who](root, false);
  const up = reportWhere(root, who, 'house', T0 + 210 * MIN);
  assert.deepEqual([up.room, up.text], [BED[who], '刚睡醒'], '在自己床上醒来，不跳回火边');
  assert.deepEqual(['room', 'text'].map((k) => reportWhere(root, who, 'house', T0 + 235 * MIN)[k]), [BED[who], '在小房子里聊天'], '2026-11-11 晚：人不挪——醒了一阵还在屋里，只换在干嘛');
}
ok('睡着以后只有被抱走才变：姐姐抱妹妹、妹妹抱姐姐、老爹抱她俩都行；醒来就在床上');

// ── 4. 当下：程序写的醒睡、在哪（每样一条，变了换；心改不动）；睡前小会带上 ──
{
  const root = freshRoot();
  sleeps.fish(root, false); sleeps.sister(root, false);
  reportWhere(root, 'fish', 'house', T0);
  reportWhere(root, 'sister', 'write', T0);
  const fishNow = createNowFacts(path.join(root, 'now-fish.json'));
  const sisNow = createNowFacts(path.join(root, 'now-sister.json'));
  syncBody(root, fishNow, 'fish', T0);
  syncBody(root, sisNow, 'sister', T0);
  assert.deepEqual(fishNow.valid().filter((f) => f.slot).map((f) => [f.text.replace(/（[^）]*起）$/, ''), f.source]), [['你醒着，在圆客厅的火边', '身体'], ['姐姐醒着，在厨房的长桌边，写东西', '家']]); // 2026-11-11 晚：对方在干嘛写上 // 2026-11-11 根治 A：后面带（几点起）
  assert.ok(fishNow.valid().filter((f) => f.slot).every((f) => /（[^）]*\d\d:\d\d 起）$/.test(f.text)), '在哪带几点起');
  assert.deepEqual(sisNow.valid().filter((f) => f.slot).map((f) => f.text.replace(/（[^）]*起）$/, '')), ['你醒着，在厨房的长桌边，写东西', '妹妹醒着，在圆客厅的火边，在小房子里聊天'], '视角对称（对方在跟谁说话写上，自己的不写）');
  assert.equal(syncBody(root, fishNow, 'fish', T0 + MIN).some((r) => r.changed), false, '没变什么都不做');
  // 她在火边睡着了
  sleeps.fish(root, true, T0 + 2 * MIN);
  fallAsleep(root, 'fish', { now: T0 + 2 * MIN });
  syncBody(root, fishNow, 'fish', T0 + 2 * MIN);
  syncBody(root, sisNow, 'sister', T0 + 2 * MIN);
  const slotsF = fishNow.valid().filter((f) => f.slot);
  assert.equal(slotsF.length, 2, '每样只留一条');
  assert.match(slotsF.find((f) => f.slot === 'body:self').text, /^你靠在火边睡着了（在圆客厅，[^）]*起）$/);
  assert.ok(fishNow.load().facts.some((f) => f.text.startsWith('你醒着，在圆客厅的火边') && f.invalidAt), '旧的作废');
  assert.match(sisNow.valid().find((f) => f.slot === 'home:sib').text, /^妹妹靠在火边睡着了（在圆客厅，[^）]*起）$/);
  // 别的会话醒来带的【当下】、睡前小会的提示里都有「你靠在火边睡着了」
  const now0 = renderNow(fishNow.valid(), { viewer: 'public' });
  assert.match(now0, /你靠在火边睡着了/);
  assert.match(now0, /姐姐醒着，在厨房的长桌边/);
  const facts = `【当下】\n${slotsF.map((f) => `· ${f.text}`).join('\n')}`;
  const p = meetingPrompt('group:1', { houseGroups: { 1: '小房子' } }, facts);
  assert.match(p, /你靠在火边睡着了/);
  assert.match(p, /姐姐醒着/);
  assert.match(p, /你是小房子里的我/);
  assert.equal(meetingPrompt('group:1', {}).includes('当下'), false, '没给事实就跟原来一样');
  // 心改不动、也看不到这两条
  const id = slotsF[0].id;
  const r = fishNow.apply([{ op: 'drop', id, why: '乱删' }, { op: 'update', id, text: '你在床上' }], { now: T0 + 3 * MIN });
  assert.equal(r.dropped.length + r.updated.length, 0);
  // 2026-11-11 根治 A：程序记的醒睡、在哪摆给心看（只读，【程序记着的】），不进【现在记着的】，也不归它改
  const ip = integratePrompt({ who: 'fish', clock: '11-05 10:30', facts: fishNow.valid(), events: [] });
  assert.match(ip, /【程序记着的】[^【]*火边/);
  assert.doesNotMatch(ip.split('【现在记着的】')[1].split('【刚有的新动静】')[0], /火边/);
  // sibling-now 不再说醒睡、在哪（以当下为准），做了什么、最后一句照旧
  assert.doesNotMatch(siblingNowLine(root, 'sister', { now: T0 + 3 * MIN }) || '', /火边|醒着/);
  assert.equal(placeText({ room: 'living', spot: '火边' }), '圆客厅的火边');
  ok('当下（两边对称）：醒睡、在哪程序直接写，每样一条，变了旧的作废；心改不动；别的会话和睡前小会都看到「你靠在火边睡着了」');
}

// ── 5. 困到快撑不住：只给一句事实 ──
{
  const T = Date.parse('2026-10-29T06:00:00Z');
  for (const persona of ['fish', 'sister']) {
    const base = createState(null, { now: T, persona });
    const at14 = step(base, { now: T + 14 * 3600e3, events: [] });
    const at17 = step(base, { now: T + 17 * 3600e3, events: [] });
    assert.ok(SLEEPY_PHRASES.some((x) => sleepyFeel(at14, null, null).line.includes(x)), '困了：平常那几句');
    const hard = sleepyFeel(at17, null, null);
    assert.equal(hard.line, '困得快撑不住了。', `${persona}`);
    assert.doesNotMatch(hard.line, /回屋|眯|去睡|床/, '不列选项、不是命令');
  }
  ok('困到快撑不住（两边一样）：身上的感觉只说「困得快撑不住了」，不列回屋 / 就地眯');
}

// ── 6. 接线：两边进睡眠的地方都调 fallAsleep，当下由程序写，摘录开头只留一行「这段是哪里的」 ──
{
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  const tool = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
  assert.equal((bridge.match(/fallAsleep\(ROOT, 'fish'/g) || []).length, 2, '妹妹：qq_sleep 和老大让她睡两处');
  assert.match(bridge, /where: String\(body\.where \|\| ''\)/);
  assert.match(tool, /where: z\.string\(\)\.max\(20\)\.optional\(\)/);
  assert.match(bridge, /reportWhere\(ROOT, 'fish', fishDoingV2\(\)\); syncBodyNowV2\(\);/, '妹妹每分钟对一次当下');
  assert.match(bridge, /syncBodyNowV2\(\); facts = bodyNowTextV2\(\);[^\n]*\n\s*const text = meetingPrompt\(key, cfg, facts\)/, '睡前小会带当下');
  assert.match(bridge, /【当下 · 刚变了】\\n\$\{facts\.map/, '变了递给正在说话的她');
  assert.match(bridge, /这段是\$\{where\}里的（在场：/);
  assert.doesNotMatch(bridge, /nowFactsV2|nowFacts\(ROOT/, '摘录开头不再贴此刻');
  assert.match(sister, /fallAsleep\(path\.join\(HERE, '\.\.'\), 'sister'[^\n]*syncBodyNow\(\)/);
  assert.match(sister, /reportWhere\(path\.join\(HERE, '\.\.'\), 'sister', sisterDoing\(\)\); syncBodyNow\(\);/, '姐姐每分钟对一次当下');
  assert.doesNotMatch(sister, /【你此刻】/);
  ok('接线：两边进睡眠都报睡在哪、每分钟对一次当下；妹妹的变化递给正在说话的会话；摘录开头只留「这段是哪里的（在场：…）」');
}

console.log('全部通过：6 组');
