// 带记忆影子（src/experience-carry.js，分层记忆第 3 步，2026-11-05）：认旧的记忆块、存档拆回合、用上没有、经历能不能用、
// 新办法按会话去重、漏了的判法、跑一回只写影子文件、报告不漏号码。全是假数据、临时目录，不调模型、不读真存档。
import assert from 'node:assert/strict';
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import * as E from '../src/experience.js';
import * as S from '../src/experience-scenes.js';
import * as C from '../src/experience-carry.js';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

const at = (s) => Date.parse(`${s}+08:00`);

{
  const snap = 'Current runtime context.\n\n【你记得的事】\n下面是你们过去真实发生过的事。\n\n- 昨天 17:22：城的名字定了：候潮。\n- 4 天前：守灯排班改了。\n【别的段】\n- 不是记忆\n';
  assert.deepEqual(C.pluginMemoryLines(snap), ['昨天 17:22：城的名字定了：候潮。', '4 天前：守灯排班改了。']);
  const wake = '【当前时间】…\n【可能想起的：想用就用，不想提就当没想起】\n· 16:37 小鲸鱼：吵得挺好，不用赔\n· 这件事你一直压着：咕噜肉\n\n【对方刚说】\n主人：我到家啦！\n你：两声，我听着\n\n后面';
  assert.deepEqual(C.recallBlockLines(wake), ['16:37 小鲸鱼：吵得挺好，不用赔', '这件事你一直压着：咕噜肉']);
  assert.ok(!C.stripMemoryBlocks(wake).includes('咕噜肉') && C.stripMemoryBlocks(wake).includes('我到家啦'), '上下文去掉记忆块、留别的');
  assert.equal(C.whaleQuery(wake), '主人：我到家啦！\n你：两声，我听着');
  assert.equal(C.sisterQuery('前面一堆\n[北京时间 11月6日 10:27，小鲸鱼私聊你]\n小鲸鱼：\n[#-1234567890] 肥的归我'), '小鲸鱼：\n肥的归我');
  ok('认旧的记忆块：插件【你记得的事】、【可能想起的】、【对方刚说】、姐姐的消息段');
}

{
  const ev = [
    { type: 'turn/start', time: at('2026-11-06T10:00:00') + 5000, data: { turn: 1 } },
    { type: 'user/message', data: { content: [{ type: 'text', text: '【对方刚说】\n主人：吃了吗\n\n' }] } },
    { type: 'user/message', data: { content: [{ type: 'text', text: 'Current runtime context.\n\n【你记得的事】\n\n- 老爹爱吃红烧肉\n' }] } },
    { type: 'tool/call', data: { name: 'mcp__snowluma__qq_send_message', arguments: JSON.stringify({ token: 'x', message: ['吃了', '红烧肉'] }) } },
    { type: 'tool/call', data: { name: 'mcp__snowluma__qq_mark_read', arguments: '{}' } },
    { type: 'user/message', data: { content: [{ type: 'text', text: 'Current runtime context.\n\n【你记得的事】\n\n- 老爹爱吃红烧肉\n- 姐姐守前半夜\n' }] } },
    { type: 'turn/end', data: { turn: 1 } }
  ].map((e) => JSON.stringify(e));
  const [t] = C.parseDshTurns(ev, { sid: 'session-a', skewMs: 5000 });
  assert.equal(t.at, at('2026-11-06T10:00:00'), '本机钟快的减回去');
  assert.deepEqual(t.old.map((o) => o.text), ['老爹爱吃红烧肉', '老爹爱吃红烧肉', '姐姐守前半夜'], '同一轮几次快照照实记');
  assert.deepEqual(t.outs, ['吃了', '红烧肉'], '只认发消息的工具');
  assert.equal(t.query, '主人：吃了吗');
  const rows = [
    { type: 'user', sessionId: 's1', timestamp: '2026-11-06T02:00:00.000Z', message: { content: '【可能想起的：想用就用】\n· 去年冬天一起堆雪人\n\n[北京时间 11月6日 10:00，老大私聊你]\n老大：冷不冷' } },
    { type: 'assistant', message: { content: [{ type: 'thinking', thinking: '…' }, { type: 'text', text: '冷，想起堆雪人那回' }] } },
    { type: 'user', sessionId: 's1', timestamp: '2026-11-06T02:00:05.000Z', message: { content: [{ type: 'tool_result', content: 'ok' }] } },
    { type: 'assistant', message: { content: [{ type: 'text', text: '[不回]' }] } }
  ];
  const ct = C.parseClaudeTurns(rows);
  assert.equal(ct.length, 1, '工具返回不算一轮');
  assert.deepEqual(ct[0].old, [{ text: '去年冬天一起堆雪人', src: 'recall' }]);
  assert.deepEqual(ct[0].outs, ['冷，想起堆雪人那回'], '[不回] 不算说出去的话');
  assert.equal(ct[0].query, '老大：冷不冷');
  ok('存档拆回合：DSH 事件、姐姐的 Claude 记录（时间、旧带的、她发出去的话）');
}

{
  const mem = '老爹说周六带我们去看海边的灯塔';
  assert.ok(C.usedChars(mem, ['周六要去看海边的灯塔啦'], '') >= 6, '照着记忆说出 6 个字以上：用上了');
  assert.equal(C.usedChars(mem, ['周六要去看海边的灯塔啦'], '老大：周六去看海边的灯塔'), 0, '别人刚说过的：那是接话，不算');
  assert.equal(C.usedChars(mem, ['好的好的'], ''), 0);
  assert.equal(C.usedChars('abcdefgh 12345678', ['abcdefgh 12345678'], ''), 0, '一截不到 3 个汉字不算');
  assert.equal(C.usedChars(mem, ['周六要去看海边的灯塔啦'], '', { alsoIn: '别的事' }), 0, 'alsoIn：新办法带的里没有这句');
  assert.ok(C.usedChars(mem, ['周六要去看海边的灯塔啦'], '', { alsoIn: '- 老爹周六带去看海边的灯塔' }) >= 6);
  ok('用上没有：4 字一截、6 个字、接话不算、少于 3 个汉字不算');
}

{
  const it = { times: ['2026-11-05 22:00'] };
  assert.equal(C.usableAt(it, at('2026-11-06T09:00:00')), true, '前一天的，今天能带');
  assert.equal(C.usableAt({ times: ['2026-11-06 08:00'] }, at('2026-11-06T09:00:00')), false, '当天的要等晚上进库');
  assert.equal(C.usableAt({ times: ['2026-11-06 08:00'] }, at('2026-11-06T09:00:00'), 'none'), true, 'none：发生在这轮之前就算');
  assert.equal(C.usableAt({ times: [] }, at('2026-11-06T09:00:00')), false);
  ok('经历能不能用：每晚才进库（night）/ 随时进库（none）');
}

// 假 L1 + L2（临时目录）
const brainDir = fs.mkdtempSync(path.join(os.tmpdir(), 'carry-'));
const l1 = E.createExperienceStore(brainDir, { now: () => at('2026-11-05T23:00:00') });
const mk = (summary, times, weight = 50) => l1.add({ type: '事', weight, scene: null, summary, who: [], refs: [{ file: 'x.md', line: 1 }], times }, '假');
const eSea = mk('老爹说周六带我们去看海边的灯塔', ['2026-11-05 20:00'], 70);
const eLamp = mk('我跟姐姐轮班守灯，她守前半夜', ['2026-11-05 21:00'], 60);
mk('姐姐做了红烧肉给我留了一碗', ['2026-11-05 19:00'], 40);
const ss = S.createSceneStore(brainDir, { now: () => at('2026-11-05T23:00:00') });
ss.create({ name: '守灯夜', summary: '轮班守灯', members: [eLamp.id] });
const md5 = (f) => crypto.createHash('md5').update(fs.readFileSync(f)).digest('hex');
const before = { l1: md5(l1.paths.log), sc: md5(S.scenePaths(brainDir).log) };

{
  const entries = l1.current();
  const t = (sid, hhmm, query, old = [], outs = []) => ({ sid, at: at(`2026-11-06T${hhmm}:00`), wake: query, query, old: old.map((x) => ({ text: x, src: 'plugin' })), outs });
  const turns = [
    t('s1', '09:00', '周六去海边灯塔吗', ['老爹说周六带我们去看海边的灯塔'], ['周六去看海边的灯塔']),
    t('s1', '09:10', '周六去海边灯塔', ['老爹说周六带我们去看海边的灯塔', '姐姐的猫叫团子'], ['姐姐的猫叫团子，今天又睡窗台']),
    t('s2', '09:20', '周六海边灯塔', [], [])
  ];
  const rows = C.compareTurns(turns, { entries, scenes: [], frozen: '【我自己】守灯', lag: 'night' });
  assert.deepEqual(rows[0].new.ids, [eSea.id], '就近带了海边那条');
  assert.equal(rows[0].new.frozen, '【我自己】守灯'.length, '会话头一轮算冻住那块');
  assert.equal(rows[0].overlap, 1, '旧办法那行新办法也带了');
  assert.equal(rows[0].used.old, 1);
  assert.deepEqual(rows[0].used.new, [eSea.id], '新办法带的她也用上了');
  assert.deepEqual(rows[0].missed, []);
  assert.deepEqual(rows[1].new.ids, [], '同一会话带过的不重带');
  assert.equal(rows[1].new.frozen, 0, '冻住那块一个会话只算一次');
  assert.equal(rows[1].old.repeat, 1, '旧办法原样重带的一行记下来');
  assert.equal(rows[1].missed.length, 1, '旧办法带的「团子」她用上了，新办法没有：漏了');
  assert.match(rows[1].missed[0].text, /团子/);
  assert.deepEqual(rows[2].new.ids, [eSea.id], '换了会话重新带');
  const withScene = C.compareTurns([t('s3', '10:00', 'q')], {
    entries, scenes: [{ name: '守灯夜', members: [eLamp.id] }], vecOf: (it) => (it.id === eLamp.id ? [1, 0] : [0, 1]), qVec: () => [0.9, 0.1]
  });
  assert.equal(withScene[0].new.scene, '守灯夜', '场景命中');
  assert.ok(withScene[0].new.ids.includes(eLamp.id));
  ok('新办法：就近 + 场景补、按会话去重、冻住那块只算一次、重合、漏了的判法');
}

{
  const dshOld = '老爹说周六带我们去看海边的灯塔，号码 13800001234';
  const turns = [
    { sid: 's1', at: at('2026-11-06T09:00:00'), wake: 'q', query: '周六海边灯塔', old: [{ text: dshOld, src: 'recall' }], outs: ['周六去看海边的灯塔'] },
    { sid: 's1', at: at('2026-11-07T09:00:00'), wake: 'q', query: '别的', old: [], outs: [] }
  ];
  const run = (o = {}) => C.runCarry({ brainDir, who: 'whale', loadTurns: async () => turns, from: at('2026-11-06T00:00:00'), to: at('2026-11-06T23:59:59'), frozenPages: [{ label: '我自己', text: '守灯' }], now: () => at('2026-11-07T01:00:00'), ...o });
  const dry = await run({ dry: true });
  assert.equal(dry.rows.length, 1, '窗口外的回合不出行');
  assert.ok(!fs.existsSync(C.carryPaths(brainDir).rows), '试跑不写');
  await run();
  await run();
  const saved = C.readJsonl(C.carryPaths(brainDir).rows);
  assert.equal(saved.length, 1, '同一回合跑两回只写一次');
  assert.equal(saved[0].who, 'whale');
  assert.deepEqual({ l1: md5(l1.paths.log), sc: md5(S.scenePaths(brainDir).log) }, before, 'L1、场景一个字没动');
  const s = C.summarize(saved, { tpc: 0.6 });
  assert.equal(s.turns, 1);
  const md = C.renderCarryReport('2026-11-06', { whale: { ...s, name: '小鲸鱼', lag: 'night' }, sister: { turns: 0, name: '姐姐' } });
  assert.match(md, /## 小鲸鱼/);
  assert.match(md, /这天没有回合/);
  assert.ok(!/\d{6,}/.test(md) && !/\d{6,}/.test(fs.readFileSync(C.carryPaths(brainDir).rows, 'utf8').replaceAll(/"(?:at|runAt)":\d+|e_[0-9a-f]+/g, '')), '报告、日志里不出长号码');
  ok('跑一回：只写 带记忆影子.jsonl、同一回合不重写、试跑不写、不动 L1 和场景、报告不漏号码');
}

{
  const d = fs.mkdtempSync(path.join(os.tmpdir(), 'carry-files-'));
  fs.mkdirSync(path.join(d, 'session-a'));
  fs.writeFileSync(path.join(d, 'session-a', 'session.v4.jsonl.zstd'), 'x');
  fs.writeFileSync(path.join(d, 'b.jsonl'), '{}\n');
  fs.writeFileSync(path.join(d, 'old.jsonl'), '{}\n');
  const old = new Date(Date.now() - 3 * 86_400e3);
  fs.utimesSync(path.join(d, 'old.jsonl'), old, old);
  const since = Date.now() - 86_400e3;
  assert.deepEqual(C.recentFiles(d, since, (n) => n === 'session.v4.jsonl.zstd').map((f) => f.sid), ['session-a']);
  assert.deepEqual(C.recentFiles(d, since, (n) => n.endsWith('.jsonl')).map((f) => f.sid), ['b'], '太久没动的会话不读');
  assert.equal(C.claudeProjectSlug(String.raw`E:\qq-bridge\sister\home`), 'E--qq-bridge-sister-home');
  ok('找存档：只读最近动过的会话、Claude 的目录写法');
}

console.log(`\n带记忆影子：${passed} 组全过`);
