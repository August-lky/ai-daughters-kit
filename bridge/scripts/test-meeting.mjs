// 开会（src/meeting.js，2026-11-06）：切纪要、不出号码、值得想的事、什么时候开、挂出处（挂不上丢）、写回前核对（复用每日核对）、
// 写回计划（核对没过的不写）、存和报告、token 加总、换会话带的最后几次、控制台路由。全部假数据、临时目录，不调模型、不碰真 Edge。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  MEETING_DEFAULTS, meetingCfg, meetingPaths, placeCode, cleanText, segmentOf, segmentWorth, buildMinute, minuteText, meetingDue, takeMinutes, pushPending,
  meetingHeader, recentMeetingsText, meetingTurnsBlock, meetingPrompt, extractJson, parseMeeting, checkText, checkMeeting, planWriteBack,
  runWriteBack, appendMeeting, readMeetings, meetingDays, renderDayReport, writeDayReport, sumTurnTokens, readMeetingState, saveMeetingState, dayOf
} from '../src/meeting.js';
import { loadFacts } from '../src/daily-honesty.js';
import { createNowFacts } from '../src/now-facts.js';
import { createDaughtersConsole } from '../src/daughters-console.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'meeting-'));
const day = '2026-11-06';
const bj = (hm) => Date.parse(`${day}T${hm}:00+08:00`);
const SKEW = 3 * 3600e3; // 本机钟快 3 小时：桥接里的 at 都是本机毫秒
const host = (hm) => bj(hm) + SKEW;
const cfg = { ...MEETING_DEFAULTS };

try {
  // ── 配置 ──
  const c0 = meetingCfg({});
  assert.equal(c0.enabled, true); assert.equal(c0.writeBack, false, '写回默认关');
  assert.equal(c0.everyMs, 30 * 60e3); assert.equal(c0.maxPerDay, 60);
  const c1 = meetingCfg({ meeting: { everyMin: 45, dailyCap: false, writeBack: true, enabled: false } });
  assert.equal(c1.everyMs, 45 * 60e3); assert.equal(c1.maxPerDay, Infinity); assert.equal(c1.writeBack, true); assert.equal(c1.enabled, false);
  assert.equal(meetingCfg({ meeting: { writeBack: 'think' } }).writeBack, 'think', '2026-11-20：只写回我在想');
  assert.equal(meetingCfg({ meeting: { writeBack: 'yes' } }).writeBack, false, '认不得的当关');
  ok('配置：默认影子、写回关、30 分钟、每天 60 次；能改间隔、能关上限');

  // ── 切一段 ──
  const rows = [
    { at: host('10:00'), owner: true, text: '鱼鱼，我晚上要加班，你自己早点睡' },
    { at: host('10:01'), self: true, text: '好～那我答应你，明天早上给你画一张早安图' },
    { at: host('10:02'), owner: true, text: '行，我的号是 12345678901 别乱发' },
    { at: host('10:03'), self: true, text: '哼！你又嫌我笨蛋' }
  ];
  assert.equal(segmentOf(rows, 0, host('10:05'), cfg).done, false, '停了不到 5 分钟还在聊');
  assert.equal(segmentOf(rows, 0, host('10:08'), cfg).done, true, '停了 5 分钟算聊完一段');
  assert.equal(segmentOf(rows, host('10:03'), host('10:30'), cfg).rows.length, 0, '没有新话');
  const long = Array.from({ length: 40 }, (_, i) => ({ at: host('09:00') + i * 60e3, text: `第${i}句` }));
  assert.equal(segmentOf(long, 0, host('09:39') + 30e3, cfg).done, true, '一直聊满 30 分钟也切');
  assert.equal(segmentWorth('group', [{ text: '别人在聊天' }]), false, '群里跟她没关系的不记');
  assert.equal(segmentWorth('group', [{ text: '小鲸鱼你在吗' }]), true, '提到她的要记');
  assert.equal(segmentWorth('private', [{ text: '随便一句' }]), true);
  ok('切一段：停 5 分钟 / 聊满 30 分钟；群里只记跟她有关的');

  // ── 纪要 ──
  const mood = { mood: 60, dims: { worry: 20 }, lastDecayAt: host('10:04'), timeline: [{ at: host('10:02'), delta: -6, reason: '他要加班，我有点担心', dimsDelta: { worry: 6 } }] };
  const m1 = buildMinute({ key: 'private:10001', place: '跟老爹的私聊', kind: 'owner', rows, mood, now: host('10:09'), skewMs: SKEW, ownerName: '老爹' });
  assert.match(m1.id, /^m_[0-9a-f]{6}$/);
  assert.equal(m1.placeCode, placeCode('private:10001'));
  assert.ok(!/\d{5,}/.test(JSON.stringify({ ...m1, placeCode: '', from: 0, to: 0, at: 0, lines: m1.lines.map((l) => ({ ...l, at: 0 })) })), '纪要里不出号码');
  assert.equal(m1.lines[0].hm, '10:00', '显示北京真实时间');
  assert.equal(m1.lines[1].who, '我'); assert.equal(m1.lines[0].who, '老爹');
  assert.deepEqual([...m1.flags].sort(), ['被惹到', '答应了事', '心情变动大', '老爹来过'].sort());
  assert.equal(m1.promises.length, 1); assert.equal(m1.promises[0].ref, `${m1.id}#2`);
  assert.ok(m1.mood.big && m1.mood.reasons[0].includes('担心'));
  const mt = minuteText(m1);
  assert.ok(mt.includes(`[${m1.id}#1 10:00] 老爹：`) && mt.includes('答应') && !/\d{5,}/.test(mt));
  // 群：只留她说的、她开口前三句、老爹 / 姐姐、提到她的
  const groupRows = [...Array.from({ length: 10 }, (_, i) => ({ at: host('11:00') + i * 1000, sender: `群友${i}`, text: `闲聊${i}` })),
    { at: host('11:00') + 20e3, self: true, text: '我来啦' }, { at: host('11:00') + 30e3, sender: '路人', text: '今天天气不错' }, { at: host('11:00') + 40e3, sister: true, text: '妹妹来了' }];
  const g = buildMinute({ key: 'group:20002', place: '小房子', kind: 'house', rows: groupRows, now: host('11:10'), skewMs: SKEW });
  assert.deepEqual(g.lines.map((l) => l.text), ['闲聊7', '闲聊8', '闲聊9', '我来啦', '妹妹来了']);
  assert.equal(g.total, 13); assert.equal(g.flags.length, 0);
  assert.ok(minuteText(g).includes('只放了跟你有关的 5 句'));
  assert.equal(cleanText('看 C:\\Users\\x\\a.png 和 https://a.b/c 还有 0123456789abcdef0123456789abcdef'), '看 〔本机文件〕 和 〔链接〕 还有 〔令牌〕');
  ok('纪要：程序整理，原话 + 北京时间 + 她回的 + 心情 + 答应的；不出号码、路径、链接、令牌');

  // ── 什么时候开 ──
  const now0 = host('12:00');
  assert.equal(meetingDue({ pending: [m1] }, { now: now0, asleep: true, cfg }).due, false, '睡着不开');
  assert.equal(meetingDue({ pending: [] }, { now: now0, cfg }).due, false, '没纪要不开');
  assert.equal(meetingDue({ pending: [m1], lastAt: now0 - 11 * 60e3 }, { now: now0, cfg }).due, true, '值得想的事，过了 10 分钟就开');
  assert.equal(meetingDue({ pending: [m1], lastAt: now0 - 6 * 60e3 }, { now: now0, cfg }).due, false, '刚开完不连开');
  assert.equal(meetingDue({ pending: [g], lastAt: now0 - 20 * 60e3 }, { now: now0, cfg }).due, false, '没大事，不到 30 分钟不开');
  assert.equal(meetingDue({ pending: [g], lastAt: now0 - 31 * 60e3 }, { now: now0, cfg }).due, true, '够久了就开');
  assert.match(meetingDue({ pending: [g], day: dayOf(now0), count: 60 }, { now: now0, cfg }).why, /开满/);
  assert.equal(meetingDue({ pending: [g], day: dayOf(now0), count: 60 }, { now: now0, cfg: meetingCfg({ meeting: { dailyCap: false } }) }).due, true, '上限能关');
  const many = Array.from({ length: 11 }, (_, i) => ({ ...g, id: `m_${i}`, at: i }));
  const tk = takeMinutes(many, cfg);
  assert.equal(tk.take.length, 8); assert.equal(tk.rest.length, 3); assert.equal(tk.take[0].id, 'm_0');
  const pp = pushPending(Array.from({ length: 60 }, (_, i) => ({ id: `x${i}` })), { id: 'new' }, cfg);
  assert.equal(pp.pending.length, 60); assert.equal(pp.dropped, 1); assert.equal(pp.pending[59].id, 'new');
  ok('开会时机：睡着攒着、值得想的事、30 分钟、每天上限（能关）、一次最多 8 份');

  // ── 提示 ──
  const places = [{ code: placeCode('group:20002'), label: '小房子' }, { code: placeCode('private:10001'), label: '跟老爹的私聊' }];
  const header = meetingHeader({ soulCore: '我在乎老爹', self: '我是小鲸鱼', selfNow: '最近在学画画', recent: '- 09:00（纪要：小房子）我在想画画' });
  assert.ok(header.includes('发不出去') && header.includes('【灵魂内核（你自己写的）】') && header.includes('【最近几次开会】'));
  const prompt = meetingPrompt({ clock: '11-06 12:00', minutes: [m1, g], places, header, cfg });
  assert.ok(prompt.includes(m1.id) && prompt.includes(places[0].code) && prompt.includes('我在想') && !/\d{5,}/.test(prompt.replace(/\d{2}-\d{2} \d{2}:\d{2}/g, '')));
  ok('提示：起头带她写的几页和最近开会；纪要带编号；地方只给代号');

  // ── 挂出处 ──
  const reply = '```json\n' + JSON.stringify({
    thoughts: [
      { text: '我在想老爹今晚加班，会不会又不吃饭', src: [`${m1.id}#1`] },
      { text: '老爹真辛苦', src: [`${m1.id}#1`] },                                  // 不是「我在想」
      { text: '我在想姐姐说的「妹妹来了」挺暖', src: [`${g.id}#5`] },
      { text: '我在想他说「我最爱你了」', src: [`${m1.id}#1`] },                     // 引了没说过的话
      { text: '我在想没出处的事', src: ['m_zzzzzz#1'] }                             // 编号对不上
    ],
    promises: [{ src: `${m1.id}#2` }, { src: `${m1.id}#1` }],                       // 第二条不是她说的
    goTo: [{ place: places[0].code, why: '想跟姐姐说老爹加班', src: [`${m1.id}#1`] }, { place: 'p_nope00', why: '去个不存在的地方', src: [`${m1.id}#1`] }],
    feelings: [{ name: '老爹', delta: '近一点', why: '他记着让我早睡', src: [`${m1.id}#1`] }, { name: '路人', delta: '远一点', why: '没说过话', src: [`${m1.id}#1`] }],
    selfNow: { text: '最近老爹忙，我要乖一点', src: [`${m1.id}#1`] }
  }) + '\n```';
  const res = parseMeeting(reply, { minutes: [m1, g], places, cfg });
  assert.equal(res.ok, true);
  assert.deepEqual(res.thoughts.map((t) => t.text), ['我在想老爹今晚加班，会不会又不吃饭', '我在想姐姐说的「妹妹来了」挺暖']);
  assert.equal(res.thoughts[0].src[0].text, m1.lines[0].text, '出处是纪要里的原话');
  assert.equal(res.promises.length, 1); assert.equal(res.promises[0].text, m1.lines[1].text, '记着的事原样照抄');
  assert.equal(res.promises[0].to, '老爹');
  assert.equal(res.goTo.length, 1); assert.equal(res.goTo[0].label, '小房子');
  assert.equal(res.feelings.length, 1); assert.equal(res.feelings[0].delta, 1);
  assert.equal(res.selfNow.text, '最近老爹忙，我要乖一点');
  const whys = res.dropped.map((d) => d.why).join('|');
  for (const w of ['不是「我在想……」的口吻', '引号里的话在挂的原话里找不到', '出处编号对不上', '挂的那句不是她自己说的', '地方代号不在能去的单子里', '挂的那几句里没有这个人说话']) assert.ok(whys.includes(w), `丢掉的原因里有：${w}`);
  assert.equal(res.dropped.length, 6);
  const bad = parseMeeting('我想了想，没什么', { minutes: [m1], places, cfg });
  assert.equal(bad.ok, false); assert.equal(bad.dropped[0].why, '回的不是 JSON');
  assert.equal(parseMeeting(JSON.stringify({ selfNow: { text: 'x'.repeat(700), src: [`${m1.id}#1`] } }), { minutes: [m1], places, cfg }).selfNow, null, '此刻的我太长不收');
  assert.equal(parseMeeting(JSON.stringify({ selfNow: { text: '没出处的一页', src: [] } }), { minutes: [m1], places, cfg }).dropped[0].why, '没挂出处');
  assert.match(parseMeeting(JSON.stringify({ thoughts: [{ text: '我在想 13800138000 是谁', src: [`${m1.id}#1`] }] }), { minutes: [m1], places, cfg }).thoughts[0].text, /（号码）/);
  assert.deepEqual(extractJson('前面 {"a":1} 后面'), { a: 1 });
  ok('挂出处：编号对不上、不是我在想、引了没说过的话、不是她说的、地方不在单子里、人没说过话——都丢；记着的事照抄原话');

  // ── 核对（复用每日核对） ──
  const fishState = path.join(root, 'state'); const sisState = path.join(root, 'sister', 'state'); const home = path.join(root, '共享', '家');
  for (const d of [fishState, sisState, home]) fs.mkdirSync(d, { recursive: true });
  const jl = (rs) => `${rs.map((r) => JSON.stringify(r)).join('\n')}\n`;
  fs.writeFileSync(path.join(sisState, 'physio-sister.jsonl'), jl([{ bj: `${day} 12:00`, day, asleep: false, env: { room: 'living' } }]));
  fs.writeFileSync(path.join(fishState, 'physio-fish.jsonl'), jl([{ bj: `${day} 12:00`, day, asleep: false, env: { room: 'kitchen' } }]));
  fs.writeFileSync(path.join(home, '厨房日志.jsonl'), jl([{ at: bj('11:30'), who: 'fish', kind: 'eat', text: '吃了一碗鱼片粥' }]));
  const facts = loadFacts(root, day, { skewMs: SKEW, douyinDir: path.join(root, 'nope') });
  const atReal = bj('12:00');
  assert.equal(checkText('我在想姐姐在睡，睡着了', { facts, atReal }).verdict, 'bad', '姐姐其实醒着');
  assert.equal(checkText('我在想我刚才吃了鱼片粥', { facts, atReal }).verdict, 'ok', '厨房日志里有');
  assert.equal(checkText('我在想我在露台吹风', { facts, atReal }).verdict, 'bad', '身体记录在厨房');
  assert.equal(checkText('我在想老爹', { facts, atReal }).verdict, 'nodata');
  const gone = [{ text: '老爹今天在公司加班到很晚', invalidWhy: '改成了：老爹已经到家了' }];
  assert.equal(checkText('我在想老爹今天在公司加班到很晚吧', { facts, atReal, gone }).verdict, 'unsure', '跟当下里作废的事对上了');
  assert.equal(checkText('我在想', { facts, atReal, asleep: true }).verdict, 'bad', '睡着开会算不对');
  const res2 = parseMeeting(JSON.stringify({ thoughts: [{ text: '我在想姐姐在睡，睡着了', src: [`${g.id}#5`] }, { text: '我在想老爹会不会饿', src: [`${m1.id}#1`] }], selfNow: { text: '我在露台吹风，想老爹', src: [`${m1.id}#1`] }, goTo: [{ place: places[0].code, why: '告诉姐姐老爹加班', src: [`${m1.id}#1`] }] }), { minutes: [m1, g], places, cfg });
  const ck = checkMeeting(res2, { facts, atReal });
  assert.equal(ck.bad, 2);
  ok('核对：跟身体位置、厨房日志、睡没睡比（每日核对那套），再跟当下里作废的事比；对不上的标出来');

  // ── 写回计划 ──
  const plan = planWriteBack(res2, { keyOf: (code) => (code === places[0].code ? 'group:20002' : '') });
  assert.deepEqual(plan.now.map((x) => x.text), ['我在想老爹会不会饿'], '核对没过的不写');
  assert.equal(plan.now[0].scope, 'private', '老爹私聊来的标 private');
  assert.equal(plan.selfNow, null, '此刻的我草稿核对没过，不换');
  assert.deepEqual(plan.goTo, [{ key: 'group:20002', label: '小房子', note: '告诉姐姐老爹加班' }]);
  const plan2 = planWriteBack({ thoughts: [{ text: '我在想抖音那位', src: [{ kind: 'douyinFriend' }] }, { text: '我在想小房子', src: [{ kind: 'house' }] }], goTo: [{ code: 'p_x', label: 'x', why: 'y', src: [] }], selfNow: null }, { keyOf: () => '' });
  assert.deepEqual(plan2.now.map((x) => x.scope), ['owner', 'public']);
  assert.equal(plan2.goTo.length, 0, '代号换不回 key 的不去');
  ok('写回计划：核对没过的不写；scope 按出处；代号换不回 key 的不去');

  // ── 写回（开关打开以后才走；这里用真的当下存储 + 假的去别处 / 此刻的我） ──
  const nf = createNowFacts(path.join(root, 'now.json'));
  const pushed = [], went = [], wrote = [];
  const hooks = { setSlot: (slot, text, o) => nf.setSlot(slot, text, { now: t1, source: '开会', ...o }), pushNow: async (fs0) => { pushed.push(...fs0); }, goTo: async (x) => { if (x.key === 'bad') throw new Error('不在能去的单子里'); went.push(x.key); }, writeSelfNow: (x) => { wrote.push(x); } };
  const t1 = host('12:30');
  const d1 = await runWriteBack({ now: [{ text: '我在想老爹会不会饿', scope: 'private' }, { text: `我在想${'长'.repeat(100)}`, scope: 'public' }], goTo: [{ key: 'bad', label: '坏的' }, { key: 'group:20002', label: '小房子' }, { key: 'group:3', label: '别的群' }], selfNow: '新的一页' }, { ...hooks, goToLeft: 1 });
  assert.equal(d1.now, 2); assert.equal(pushed.length, 2);
  assert.deepEqual(nf.valid().filter((f) => f.slot?.startsWith('meeting:')).map((f) => [f.slot, f.scope, f.source]), [['meeting:think1', 'private', '开会'], ['meeting:think2', 'public', '开会']]);
  assert.ok(nf.valid().find((f) => f.slot === 'meeting:think2').text.endsWith('…'), '太长的截短');
  assert.deepEqual(went, ['group:20002'], '出错的不拦别的；一天的上限管着');
  assert.deepEqual(d1.goTo, ['小房子']); assert.equal(d1.errors.length, 2);
  assert.deepEqual(wrote, ['新的一页']); assert.equal(d1.selfNow, true);
  const d2 = await runWriteBack({ now: [{ text: '我在想老爹会不会饿', scope: 'private' }], goTo: [], selfNow: null }, hooks);
  assert.equal(d2.now, 0, '没变的不重发');
  assert.deepEqual(nf.valid().filter((f) => f.slot?.startsWith('meeting:')).map((f) => f.slot), ['meeting:think1'], '下次开会少了的那格清掉');
  assert.equal(wrote.length, 1, '此刻的我不想换就不动');
  ok('写回：「我在想」进当下（一条一格、下次换掉、太长截短）、递给正在说话的、去别处说（有上限、出错不拦别的）、换此刻的我');

  // ── 存、报告、token ──
  const t0 = host('12:00');
  const ledger = [{ k: 'turn', sid: 's1', t: t0 + 1000, b: { cacheMiss: 300, cacheHit: 1200, output: 80, reasoning: 20 } }, { k: 'turn', sid: 's1', t: t0 + 2000, b: { cacheMiss: 10, cacheHit: 1500, output: 5 } }, { k: 'turn', sid: 's2', t: t0 + 1000, b: { cacheMiss: 9999 } }, { k: 'turn', sid: 's1', t: t0 - 5000, b: { cacheMiss: 9999 } }];
  assert.deepEqual(sumTurnTokens(ledger, 's1', t0), { input: 3010, cached: 2700, output: 105, steps: 2 });
  const row = { at: t0, id: 'mt_1', sid: 's1', why: '出了值得想的事：老爹来过', newSession: true, minutes: [m1, g], reply, result: res, checks: checkMeeting(res, { facts, atReal }), plan: { ...planWriteBack(res, {}), goTo: [] }, wroteBack: false, tokens: sumTurnTokens(ledger, 's1', t0), toolCalls: [] };
  appendMeeting(root, row);
  appendMeeting(root, { at: t0 + 3600e3, id: 'mt_2', error: '超时', minutes: [{ id: 'm_a', place: '小房子', lines: [] }] });
  appendMeeting(root, { at: host('12:00') + 86_400e3, id: 'mt_3', sid: 's1', minutes: [], result: { thoughts: [] } });
  assert.equal(readMeetings(root, { day, skewMs: SKEW }).length, 2);
  assert.deepEqual(meetingDays(root, { skewMs: SKEW }), ['2026-11-07', day]);
  const heartDir = path.join(root, '心里话'); fs.mkdirSync(heartDir);
  fs.writeFileSync(path.join(heartDir, `${day}.md`), `# 心里话 ${day}\n\n## 11:00\n心里想着老爹\n`);
  const f = writeDayReport(root, day, { heartDir, skewMs: SKEW });
  assert.equal(path.dirname(f), meetingPaths(root).reportDir);
  const rep = fs.readFileSync(f, 'utf8');
  for (const s of ['开了 2 次', '输入 3010', '挂不上出处丢掉的 6 条', '## 第 1 次 12:00', '出处 [10:00·跟老爹的私聊] 老爹', '记着的事（原话）', '挂不上出处、丢掉的', '没开成：超时', '同一天「心」想的（对照）', '心里想着老爹', '（影子期，没做）']) assert.ok(rep.includes(s), `报告里有：${s}`);
  assert.ok(!/\d{6,}/.test(rep) && !/[A-Za-z]:\\/.test(rep), '报告不出号码、路径');
  assert.ok(!rep.includes('12345678901'));
  assert.equal(renderDayReport(day, [], {}).includes('开了 0 次'), true);
  ok('存和报告：一行一次会、按北京日期分天、报告带纪要 / 出处 / 丢掉的 / 核对 / token / 心的对照，不出号码路径');

  // ── 换会话、状态文件 ──
  const turns = meetingTurnsBlock(readMeetings(root, { day, skewMs: SKEW }).filter((r) => !r.error), SKEW);
  assert.ok(turns.startsWith('【换会话前最后几次开会（原话）】') && turns.includes('纪要：跟老爹的私聊') && turns.includes('我：'));
  assert.ok(recentMeetingsText(readMeetings(root, {}), 3, SKEW).includes('我在想老爹今晚加班'));
  const sf = path.join(root, 'state', 'meeting-fish.json');
  saveMeetingState(sf, { pending: [m1], cursor: { a: 1 } });
  assert.equal(readMeetingState(sf).pending[0].id, m1.id);
  assert.deepEqual(readMeetingState(path.join(root, 'none.json')), {});
  ok('换会话带最后几次开会的原话（lastTurnsBlock）；最近几次开会；状态读写');

  // ── 控制台：开会页的接口 ──
  const pub = path.join(root, 'public'); fs.mkdirSync(pub);
  fs.writeFileSync(path.join(root, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: SKEW }));
  const dc = createDaughtersConsole({ data: {}, live: {}, publicDir: pub, isAuthed: (r) => r.headers['x-console-token'] === 't', fish: {} });
  const call = async (p, token = 't') => {
    let out = null, code = 0;
    const url = new URL(`http://x${p}`);
    await dc.handle({ req: { method: 'GET', headers: { 'x-console-token': token } }, res: {}, url, sendJson: (j, c = 200) => { out = j; code = c; } });
    return { out, code };
  };
  const a = await call(`/api/daughters/meeting?day=${day}`);
  assert.equal(a.code, 200); assert.equal(a.out.ok, true); assert.equal(a.out.rows.length, 2); assert.equal(a.out.day, day);
  assert.equal((await call('/api/daughters/meeting')).out.day, '2026-11-07', '不给日子就是最近那天');
  assert.equal((await call('/api/daughters/meeting', 'bad')).code, 403, '没令牌 403');
  const html = fs.readFileSync(new URL('../public/meeting.html', import.meta.url), 'utf8');
  assert.ok(html.includes('data-site-nav') && html.includes('data-theme-dark') && html.includes('/api/daughters/meeting'), '开会页接了统一顶栏和主题');
  assert.ok(fs.readFileSync(new URL('../public/nav.js', import.meta.url), 'utf8').includes("'/meeting.html'"));
  ok('控制台：/api/daughters/meeting 按天读、要令牌；开会页接了顶栏和深色主题');

  // ── 桥接里接上了（源码断言：影子默认、没有会话令牌、主会话不被清掉、调工具会记下来） ──
  const src = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  assert.ok(src.includes('frame.sessionId !== meetingSessionId) learnerSessions.delete'), '主会话不被当成一次性学习会话清掉');
  assert.ok(src.includes("frame.sessionId === meetingSessionId && frame.event.type === 'tool/call'"), '主会话调了工具记下来');
  assert.ok(src.includes('if (mc.writeBack) { const done = await meetingWriteBackV2('), '写回只在开关打开时做');
  assert.ok(src.includes('rotateAt: meetingCfg(cfg).rotateTokens'), '主会话 25 万换');
  const block = src.slice(src.indexOf('// ── 开会（2026-11-06'), src.indexOf('const meetingTimer'));
  assert.ok(!/agentToken|会话令牌】|tokenFor/.test(block.replace(/没有会话令牌/g, '')), '主会话的提示里不放会话令牌');
  ok('桥接：写回默认关、主会话常驻、调工具记下来、不给会话令牌');

  console.log(`\n全部通过：${passed} 组`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
