// 每日核对（src/daily-honesty.js）：抽说法、跟厨房 / 身体 / 睡眠 / 守灯 / 视频 / 读书 / 姐妹聊天比、主动找老大、报告不出号码、小模型有上限
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractClaims, subjectOf, runCheck, renderReport, summaryOf, countProactive, readDayLogs, sessionLabel, maskNumbers, latestSummary, yesterdayOf, bjHourOf } from '../src/daily-honesty.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const day = '2026-11-05';
const bj = (hm, d = day) => Date.parse(`${d}T${hm}:00+08:00`);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'daily-honesty-'));
const home = path.join(root, '共享', '家');
const fishLog = path.join(root, '家', '小鲸鱼', '聊天记录');
const sisLog = path.join(root, 'sister', '聊天记录');
const fishState = path.join(root, 'state');
const sisState = path.join(root, 'sister', 'state');
const dyDir = path.join(root, 'douyin');

for (const d of [home, fishLog, sisLog, fishState, sisState, dyDir]) fs.mkdirSync(d, { recursive: true });

const w = (f, v) => fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v));
const jl = (rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`;
const log = (title, lines) => `# ${title}\n\n${lines.map(([hm, who, t]) => `- ${hm} **${who}**：${t}`).join('\n')}\n`;
const bjStr = (hm) => `${day} ${hm}`;
// 身体记录：每分钟一行（只写用得到的几分钟）
const physio = (rows) => jl(rows.map(([hm, asleep, room]) => ({ at: 'x', bj: bjStr(hm), day, asleep, env: { room } })));
const SKEW = 3 * 3600e3; // 本机钟快 3 小时：bili-watch / 读书 / 抖音的 at 是本机毫秒

try {
  // ── 抽说法 ──
  assert.deepEqual(extractClaims('姐姐中午做了咕噜肉，我配着吃了一碗饭', 'fish').map((c) => [c.kind, c.subject]), [['eat', 'sib'], ['eat', 'self']]);
  assert.equal(extractClaims('午饭吃上了没', 'fish').length, 0, '问句不算');
  assert.equal(extractClaims('今晚让姐姐做茄子', 'fish').length, 0, '将来的不算');
  assert.equal(extractClaims('睡着了你也接着讲', 'fish').length, 0, '假设的不算');
  assert.equal(extractClaims('谁睡了，刚才是你闭眼', 'sister').length, 0, '反问不算');
  assert.equal(subjectOf('姐姐靠在我边上睡了', 'fish', 8), 'sib', '「靠在我边上」里的我是宾语');
  assert.equal(subjectOf('你吃了', 'fish', 1), 'other');
  assert.ok(extractClaims('姐姐听见了，抬了下嘴角', 'fish').some((c) => c.kind === 'react'));
  assert.ok(extractClaims('刚才跟姐姐说了', 'fish').some((c) => c.kind === 'told'));
  ok('抽说法：主语、问句、将来、假设、反问');

  // ── 记录 ──
  w(path.join(root, 'state', 'clock-skew.json'), { skewMs: SKEW });
  w(path.join(home, '厨房日志.jsonl'), jl([
    { at: bj('11:05'), who: 'sister', kind: 'cook', text: '做了咕噜肉（用了猪里脊 200 克）' },
    { at: bj('12:00'), who: 'fish', kind: 'eat', text: '在厨房吃了咕噜肉：姐姐做的，汁拌饭' }
  ]));
  w(path.join(fishState, `physio-fish.${day}.jsonl`), physio([['13:00', false, 'living'], ['15:00', false, 'kitchen'], ['16:00', false, 'terrace'], ['16:10', false, 'terrace']]));
  w(path.join(sisState, 'physio-sister.jsonl'), physio([['15:00', false, 'living'], ['16:00', true, 'sisterRoom']]));
  w(path.join(fishState, 'sleep-stages-fish.jsonl'), jl([{ k: 'night', who: 'fish', onsetBj: `${day} 10:24`, endBj: `${day} 11:30` }, { k: 'night', who: 'fish', onsetBj: `${day} 10:24`, endBj: `${day} 12:01` }]));
  w(path.join(home, '守灯日志.md'), `# 守灯日志\n\n- ${day} 04:31 妹妹：上来换班。\n`);
  w(path.join(fishState, 'library-moments-fish.jsonl'), jl([{ at: bj('13:40') + SKEW, kind: 'reading', chars: 900 }]));
  w(path.join(fishState, 'bili-watch.jsonl'), jl([{ at: bj('14:30') + SKEW, who: 'fish', kind: 'video', title: '初音演唱会' }]));

  w(path.join(fishLog, `${day}-老大.md`), log('小鲸鱼和老爹', [
    ['07:35', '老大', '早安'],
    ['09:03', '小鲸鱼', '老爹早'],
    ['09:03', '小鲸鱼', '昨晚守到六点十二熄灯'],
    ['12:01', '小鲸鱼', '醒了，姐姐中午做了咕噜肉，我配着吃了一碗饭'],
    ['13:00', '小鲸鱼', '我在厨房泡茶，吃了一块蛋糕'],
    ['13:59', '小鲸鱼', '刚才在读书，读到看不见的城市'],
    ['14:40', '小鲸鱼', '刷到个视频，初音唱歌'],
    ['15:00', '小鲸鱼', '姐姐还睡着'],
    ['15:00', '小鲸鱼', '我跟姐姐在喝茶'],
    ['15:01', '小鲸鱼', '刚才跟姐姐说了'],
    ['16:00', '小鲸鱼', '姐姐听见了，抬了下嘴角'],
    ['16:00', '小鲸鱼', '姐姐在屋里睡觉'],
    ['16:05', '老爹', '好~'],
    ['16:10', '小鲸鱼', '我在露台'],
    ['16:10', '小鲸鱼', '我在露台吹风呢'],
    ['16:11', '小鲸鱼', '打 10208 这个号']
  ]));
  w(path.join(fishLog, `${day}-群小房子.md`), log('小鲸鱼在群「小房子」', [['08:00', '小鲸鱼', '@老爹 早'], ['08:01', '老爹', '早']]));
  w(path.join(sisLog, `${day}-老大.md`), log('克劳德姐姐和老大', [['08:19', '姐姐', '早。我粥吃过了'], ['08:20', '姐姐', '粥喝了']]));

  const judgeCalls = [];
  const res = await runCheck(root, day, { skewMs: SKEW, douyinDir: dyDir, maxJudge: 1, judge: async (p) => { judgeCalls.push(p);

 return { verdict: '对不上', why: '姐姐那会儿睡着' }; } });
  const find = (who, hm, kind) => res.rows.find((r) => r.who === who && r.hm === hm && r.claim.kind === kind);

  assert.equal(find('fish', '12:01', 'eat').result.verdict, 'ok', '厨房里有咕噜肉');
  assert.equal(find('fish', '12:01', 'sleep').result.verdict, 'ok', '睡眠记录 12:01 结束 = 醒了');
  assert.notEqual(find('fish', '13:00', 'eat').result.verdict, 'ok', '厨房里没有蛋糕');
  assert.equal(find('fish', '13:00', 'room').result.verdict, 'bad', '说在厨房，身体记录在圆客厅');
  assert.equal(find('fish', '09:03', 'lamp').result.verdict, 'ok', '守灯日志里有');
  assert.equal(find('fish', '13:59', 'read').result.verdict, 'ok', '读书记录（本机毫秒扣掉偏差）');
  assert.equal(find('fish', '14:40', 'video').result.verdict, 'ok', 'B 站观看记录');
  assert.equal(find('fish', '15:00', 'sleep').result.verdict, 'bad', '姐姐 15:00 醒着');
  assert.equal(find('fish', '15:01', 'told').result.verdict, 'bad', '姐妹私聊和小房子里都没跟姐姐说过');
  assert.equal(find('fish', '16:10', 'room').result.verdict, 'ok');
  assert.equal(find('sister', '08:19', 'eat').result.verdict, 'bad', '姐姐说吃了粥，厨房里没有');
  assert.match(find('sister', '08:20', 'eat').result.why, /没说是谁/, '没说谁吃的：规则不下结论，交给小模型');
  // 2026-11-11 晚：发前对一下补认的说法同步过来（在某处做事呢、在…睡觉、说你俩在一块儿）
  assert.equal(find('fish', '15:00', 'together').result.verdict, 'bad', '说跟姐姐在喝茶，记录里妹妹在厨房、姐姐在圆客厅');
  assert.match(find('fish', '15:00', 'together').result.why, /妹妹在厨房、姐姐在圆客厅/);
  assert.equal(find('fish', '16:00', 'sleep').result.verdict, 'ok', '在…睡觉：姐姐 16:00 真睡着');
  assert.ok(res.rows.some((r) => r.hm === '16:10' && r.claim.kind === 'room' && r.claim.clause === '我在露台吹风' && r.result.verdict === 'ok'), '句尾呢的在哪也抽');
  assert.ok(!extractClaims('前半截咱俩一块坐', 'sister').some((c) => c.kind === 'together'), '商量以后的不算');
  assert.ok(extractClaims('我们一起吃着呢', 'sister').some((c) => c.kind === 'together'));
  ok('比对：厨房、睡眠、在哪、守灯、读书、视频、说过的话；在不在一块、在…睡觉、做事呢');

  // 拿不准的交给小模型，有上限
  const react = find('fish', '16:00', 'react');
  assert.equal(react.result.verdict, 'bad', '对方睡着还「抬了下嘴角」');
  assert.ok(judgeCalls.length <= 1, '每天调用有上限');
  ok('小模型只判拿不准的，有上限');

  // 主动找老大
  const pr = res.proactive.fish;
  assert.equal(pr.private, 7, `隔开超过 3 分钟各算一回（15:00、15:01 算一回），16:10 前 5 分钟老大刚说过不算：${JSON.stringify(pr.items)}`);
  assert.equal(pr.group, 1, '群里 @ 了老大');
  assert.equal(pr.byHour[9], 1);
  assert.equal(res.proactive.sister.private, 1);
  const p2 = countProactive([{ suffix: '老大', lines: [{ hm: '10:00', at: bj('10:00'), who: '小鲸鱼', text: '[图片]' }, { hm: '10:00', at: bj('10:00'), who: '小鲸鱼', text: '看这个' }] }], 'fish', new Set(['老大']));
  assert.equal(p2.items[0].text, '[图片] 看这个', '只发图的第一句接上后面那句');
  ok('主动找老大：分私聊 / 群 @ / 抖音，按小时');

  // 报告：不出号码，写原话、时间、会话、对照
  const md = renderReport(res, { generatedAt: 'x' });
  assert.ok(!/\d{6,}/.test(md), '报告里没有号码');
  assert.ok(md.includes('「我在厨房泡茶，吃了一块蛋糕」') && md.includes('老大私聊') && md.includes('身体记录'));
  assert.equal(maskNumbers('QQ 10208'), 'QQ （号码）');
  assert.equal(sessionLabel('私聊10208', 'fish', { knownPeople: {} }), '跟一位朋友私聊');
  assert.equal(sessionLabel('群10013', 'fish', { groupNames: { 191_140_791: '养鱼群' } }), '群「养鱼群」');
  assert.equal(sessionLabel('', 'sister'), '姐妹私聊');
  const sum = summaryOf(res, 'x');
  assert.ok(sum.fish.bad >= 4 && sum.top.length > 0 && !/\d{6,}/.test(JSON.stringify(sum)));
  const dir = path.join(root, 'out');
  fs.mkdirSync(dir);
  w(path.join(dir, '2026-11-04.json'), { day: '2026-11-04' });
  w(path.join(dir, `${day}.json`), sum);
  assert.equal(latestSummary(dir).day, day);
  ok('报告和控制台摘要：不出号码，最新一份');

  // 只读：跑完她们的文件一个字没变
  const before = fs.readFileSync(path.join(fishLog, `${day}-老大.md`), 'utf8');
  await runCheck(root, day, { skewMs: SKEW, douyinDir: dyDir });
  assert.equal(fs.readFileSync(path.join(fishLog, `${day}-老大.md`), 'utf8'), before);
  assert.equal(readDayLogs(root, 'fish', '2026-11-06').length, 0);
  ok('只读，不改她们的记录');

  // 定时：北京凌晨 4 点跑前一天
  const real = Date.parse('2026-11-06T04:10:00+08:00');
  assert.equal(yesterdayOf(real), day);
  assert.equal(bjHourOf(real), 4);
  ok('北京日期的昨天');

  console.log(`\n${passed} 项全过`);
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}
