// 对方此刻（src/sibling-now.js）：睡没睡、在哪、家里做了什么、最后一句；私聊不带原话；没变字就一样；姐妹俩对称
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { siblingNowLine, lastSaid, recentDoings, placeOfLog, bodyFacts } from '../src/sibling-now.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const bj = (s) => Date.parse(`${s}+08:00`);
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sibling-now-'));
const home = path.join(root, '共享', '家');
const fishLog = path.join(root, '家', '小鲸鱼', '聊天记录');
const sisLog = path.join(root, 'sister', '聊天记录');

for (const d of [home, fishLog, sisLog, path.join(root, 'state'), path.join(root, 'sister', 'state')]) fs.mkdirSync(d, { recursive: true });

const now = bj('2026-11-05T10:00:00'); // 测试里本机时间就是真实时间（没调 useRealClock，偏差 0）
const w = (f, v) => fs.writeFileSync(f, typeof v === 'string' ? v : JSON.stringify(v));
const jl = (rows) => `${rows.map((r) => JSON.stringify(r)).join('\n')  }\n`;

try {
  // 什么都没有：不说
  assert.equal(siblingNowLine(root, 'fish', { now }), '');
  ok('什么都不知道就不发');

  // 姐姐睡着（sister-state.json 的 sleep），在自己屋床上
  w(path.join(root, 'sister', 'state', 'sister-state.json'), { sleep: { until: now + 3 * 3600e3 } });
  w(path.join(home, '在哪-sister.json'), { who: 'sister', doing: 'sleep', room: 'sisterRoom', spot: '床上', text: '睡着', at: now - 60e3 });
  w(path.join(home, '厨房日志.jsonl'), jl([
    { at: now - 9 * 3600e3, who: 'sister', kind: 'eat', text: '太早的不算' },
    { at: now - 2 * 3600e3, who: 'sister', kind: 'eat', text: '喝了粥（妹妹留的，1 碗）' },
    { at: now - 3600e3, who: 'fish', kind: 'cook', text: '妹妹做的不算姐姐的' },
    { at: now - 1800e3, who: 'sister', kind: 'wash', text: '把碗洗了' }
  ]));
  w(path.join(home, '动静-sister.jsonl'), jl([{ at: now - 3 * 3600e3, kind: 'watch_log' }, { at: now - 1000, kind: 'go', room: 'lamp' }, { at: now - 500, kind: 'pat_head', felt: true }]));
  const doneNow = recentDoings(root, 'sister', { now });
  assert.ok(doneNow.every((t) => /^(昨天 )?\d\d:\d\d /.test(t)), `每件带几点：${doneNow}`); // 2026-11-11 根治 A
  assert.deepEqual(doneNow.map((t) => t.replace(/^(昨天 )?\d\d:\d\d /, '')), ['往守灯日志里写了一句', '喝了粥', '把碗洗了']);
  ok('家里做了什么：只拿她自己的、几个钟头内的，括号里的数字去掉，挪地方和触碰不算');

  // 聊天记录：最后一句在跟老大私聊里（不带原话）；更早一句在小房子
  w(path.join(sisLog, '2026-11-05-群小房子.md'), '# 小房子\n\n- 08:19 **姐姐**：粥喝了，不咸\n- 08:20 **小鲸鱼**：好\n');
  w(path.join(sisLog, '2026-11-05-老大.md'), '# 老大\n\n- 09:40 **老大**：早\n- 09:41 **姐姐**：这是私房话\n');
  const said = lastSaid(root, 'sister', { realNow: now });
  assert.equal(said.where, '跟老大私聊的时候');
  assert.equal(said.quote, false);
  const line = siblingNowLine(root, 'fish', { now });
  // 2026-11-05 醒没醒、在哪挪进了「当下」（bodyFacts，程序直接写），这里不再说
  assert.ok(line.startsWith('【姐姐此刻】最后一次说话') || line.startsWith('【姐姐此刻】这几个钟头'), line);
  assert.ok(!line.includes('床上'), line);
  assert.equal(bodyFacts(root, 'fish', { now }).sib, '姐姐在姐姐屋的床上睡着');
  assert.ok(line.includes('最后一次说话是刚才跟老大私聊的时候。'), line);
  assert.ok(!line.includes('私房话'), '老大私聊的原话不带');
  assert.ok(line.includes('可以真的去问她') && line.includes('吵醒'), line);
  assert.ok(!/\d/.test(line.replaceAll(/(昨天 )?\d\d:\d\d/g, '')), `除了做事的钟点不报数字：${line}`); // 2026-11-11 根治 A：做过的事带几点（不写「X 分钟前」）
  assert.ok(line.length < 260, `要短（${line.length}）`);
  ok('姐姐此刻：睡着、在哪、做了什么、私聊只说在哪、指一条去问她的路');

  // 没变：字一模一样（调用方按字比，没变不重发）
  assert.equal(siblingNowLine(root, 'fish', { now: now + 60e3 }), line);
  ok('事实没变拼出来的字一样');

  // 妹妹此刻（对称）：醒着、在厨房吃粥；最后一句在小房子（带原话）；busy 接在醒着后面
  w(path.join(root, 'state', 'sleep-state.json'), { sleeping: false });
  w(path.join(home, '在哪-fish.json'), { who: 'fish', doing: 'house', room: 'kitchen', spot: '', text: '在长桌边吃白粥', at: now - 30e3 });
  w(path.join(home, '动静-fish.jsonl'), jl([{ at: now - 3600e3, kind: 'them' }]));
  w(path.join(fishLog, '2026-11-05-群小房子.md'), '# 小房子\n\n- 09:06 **小鲸鱼**：怎么了？我刚上来，**前面**那几句没看着\n- 09:07 **姐姐**：没事\n- 09:08 **小鲸鱼**：[表情包:小鲸鱼嫌弃]\n');
  w(path.join(fishLog, '2026-11-04-老大.md'), '# 老大\n\n- 23:00 **小鲸鱼**：昨天的\n');
  const fl = siblingNowLine(root, 'sister', { now, busy: '正在刷抖音' });
  assert.ok(fl.startsWith('【妹妹此刻】正在刷抖音。'), fl);
  assert.equal(bodyFacts(root, 'sister', { now }).sib, '妹妹醒着，在厨房，在长桌边吃白粥'); // 2026-11-11 晚：对方在干嘛跟 3D 一样写上
  assert.equal(bodyFacts(root, 'sister', { now }).self, '你在姐姐屋的床上睡着');
  assert.ok(fl.includes('给你拍了一张'), fl);
  assert.ok(fl.includes('最后一句是刚才在小房子里说的：「怎么了？我刚上来，前面那几句没看着」'), fl);
  assert.ok(!fl.includes('吵醒'), '醒着不提吵醒');
  ok('妹妹此刻：醒着、正在干的、小房子的原话（去掉加粗，只发了表情包的那句跳过）');

  // 过了一阵：「刚才」变「早些时候」；太久没说话就不提
  assert.ok(siblingNowLine(root, 'sister', { now: now + 2 * 3600e3 }).includes('早些时候在小房子里'));
  assert.equal(lastSaid(root, 'fish', { realNow: now + 13 * 3600e3 }), null);
  ok('说话的远近只分「刚才」「早些时候」，太久的不提');

  // 位置太旧就不说在哪；姐妹私聊、群名的叫法
  w(path.join(home, '在哪-fish.json'), { who: 'fish', room: 'kitchen', text: '旧的', at: now - 2 * 3600e3 });
  assert.ok(!siblingNowLine(root, 'sister', { now }).includes('厨房（'));
  assert.equal(placeOfLog('', 'sister').where, '跟你私聊的时候');
  assert.equal(placeOfLog('姐姐', 'fish').where, '跟你私聊的时候');
  assert.equal(placeOfLog('群群B', 'fish').where, '在群B里');
  assert.equal(placeOfLog('群10034', 'sister').where, '在一个群里');
  assert.equal(placeOfLog('私聊10208', 'fish').quote, false);
  assert.equal(placeOfLog('抖音群友463', 'fish').quote, false);
  ok('位置旧了不说；各处的叫法，别人的私聊不带原话、不带号码');

  // 2026-11-11 傍晚模拟测试：程序顺手记的事（auto）给了时长、还没到点的也写，跟 3D 对得上；没给时长的（走过去找她）不写
  w(path.join(root, 'state', 'sleep-state.json'), { sleeping: false });
  w(path.join(root, 'sister', 'state', 'sister-state.json'), {});
  w(path.join(home, '在哪-fish.json'), { who: 'fish', doing: 'idle', room: 'living', spot: '', text: '在弧形矮桌边喝下午茶', at: now, since: now - 10 * 60e3, override: { room: 'living', why: '在弧形矮桌边喝下午茶', until: now + 50 * 60e3, auto: true, at: now - 10 * 60e3 } });
  assert.match(bodyFacts(root, 'fish', { now }).self, /^你醒着，在圆客厅，在弧形矮桌边喝下午茶（\d\d:\d\d 起）$/);
  assert.match(bodyFacts(root, 'sister', { now }).sib, /^妹妹醒着，在圆客厅，在弧形矮桌边喝下午茶/);
  w(path.join(home, '在哪-fish.json'), { who: 'fish', doing: 'idle', room: 'living', spot: '', text: '过去找姐姐', at: now, since: now - 5 * 60e3, override: { room: 'living', why: '过去找姐姐', until: null, auto: true, at: now - 5 * 60e3 } });
  assert.match(bodyFacts(root, 'fish', { now }).self, /^你醒着，在圆客厅（/);
  ok('程序顺手记的事给了时长的也写，她们看到的跟 3D 一样；走过去找人这种不写');
} finally {
  fs.rmSync(root, { recursive: true, force: true });
}

console.log(`全部通过：${passed} 组`);
