// 根治 A（2026-11-11 老大：「深度排查妹妹全部的部分，找到根治的方案」→ 方案 workspace/妈妈/方案-妹妹根治-2026-11-11.md 第三节第 2 件）：
// 「此刻」只留一份、都带时间。这里测新加的那几样；全在临时目录里跑，不碰活的 共享/家/、不起任何进程。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { goTo, reportWhere, readWhere, ownerPresenceLine, ownerSaidText, HOME_DIR_NAME, ownerLeave } from '../src/home.js';
import { bodyFacts, recentDoings, sinceText } from '../src/sibling-now.js';
import { createNowFacts, integratePrompt, parseOps, STATE_KIND_MAX_MS, renderNow } from '../src/now-facts.js';
import { ownerIdleFactsText, createStickyNote, stripLineStamps } from '../src/freedom.js';
import { writeBoard, boardLine, boardWhen } from '../src/mind-board.js';
import { createStateCenter } from '../src/state-center.js';
import { ownerSaidFromLogs } from '../sister/sister.mjs';

let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'root-a-')); fs.mkdirSync(path.join(d, 'state'), { recursive: true }); fs.writeFileSync(path.join(d, 'state', 'clock-skew.json'), JSON.stringify({ skewMs: 0 }));

 return d; };
const MIN = 60e3, HOUR = 3600e3;
const hm = (ms) => new Date(ms + 8 * HOUR).toISOString().slice(11, 16);
// 北京时间今天 10:00（本测试里本机钟 = 真实钟）
const bjDay = new Date(Date.now() + 8 * HOUR).toISOString().slice(0, 10);
const T10 = Date.parse(`${bjDay}T10:00:00+08:00`);

// ① 在哪带「几点起」：进这间屋的时间，待着不动不变；她自己 go 时说的在干嘛跟在后面；程序按说话对象摆的不写
{
  const root = tmp();
  reportWhere(root, 'fish', 'owner', T10 - 30 * MIN);
  reportWhere(root, 'fish', 'owner', T10 - 5 * MIN);
  let b = bodyFacts(root, 'fish', { now: T10 });
  assert.equal(b.self, `你醒着，在圆客厅的火边（${hm(T10 - 30 * MIN)} 起）`, b.self);
  assert.ok(!/跟老爹说话/.test(b.self), '程序按在跟谁说话摆的那句不写（几分钟就变）');
  goTo(root, 'fish', 'reading', { why: '窗台上看书', now: T10 });
  reportWhere(root, 'fish', 'idle', T10 + MIN);
  b = bodyFacts(root, 'fish', { now: T10 + 2 * MIN });
  assert.match(b.self, /^你醒着，在读书层[^（]*，窗台上看书（\d\d:\d\d 起）$/, b.self);
  assert.equal(sinceText(T10 - 24 * HOUR, T10).slice(0, 5), new Date(T10 - 24 * HOUR + 8 * HOUR).toISOString().slice(5, 10), '不是今天的带日期');
  ok('在哪带几点起；她自己说的在干嘛跟在后面；按说话对象摆的不写');
}

// ② 给了时长的事到点：2026-11-11 晚起人不挪，留在原处；记一笔 ended（她写的下一步到点提醒用），不记「回到哪儿」
{
  const root = tmp();
  goTo(root, 'fish', 'shore', { minutes: 45, why: '在礁石滩赶海', now: T10 });
  reportWhere(root, 'fish', 'idle', T10 + 10 * MIN);
  reportWhere(root, 'fish', 'owner', T10 + 50 * MIN);
  const lines = fs.readFileSync(path.join(root, HOME_DIR_NAME, '动静-fish.jsonl'), 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.ok(!lines.some((e) => e.kind === 'back'), '没挪就不记回到哪儿');
  assert.equal(lines.filter((e) => e.kind === 'ended').length, 1, JSON.stringify(lines));
  assert.deepEqual([readWhere(root, 'fish').room, readWhere(root, 'fish').text], ['shore', '跟老爹说话'], '人还在礁石滩，只换在干嘛');
  const done = recentDoings(root, 'fish', { now: T10 + 51 * MIN });
  assert.ok(!done.some((t) => /回到/.test(t)), done.join('；'));
  reportWhere(root, 'fish', 'owner', T10 + 52 * MIN);
  assert.equal(fs.readFileSync(path.join(root, HOME_DIR_NAME, '动静-fish.jsonl'), 'utf8').split('"ended"').length - 1, 1, '只记一回');
  // 她自己选了 auto（跟着在做的事走）才照原来那样挪，到点回来也记「回到哪儿」
  const r2 = tmp();
  goTo(r2, 'fish', 'auto', { now: T10 - MIN });
  goTo(r2, 'fish', 'shore', { minutes: 45, why: '在礁石滩赶海', now: T10, auto: true });
  reportWhere(r2, 'fish', 'owner', T10 + 50 * MIN);
  assert.equal(readWhere(r2, 'fish').room, 'living', 'auto 的照原来跟着在做的事走');
  assert.ok(recentDoings(r2, 'fish', { now: T10 + 51 * MIN }).some((t) => /^\d\d:\d\d 从.*回到圆客厅$/.test(t)));
  ok('到点留在原处，记一笔 ended，不记回到哪儿；她自己选 auto 才照原来挪');
}

// ③ 整理当下：程序记的摆给心看；心标「状态」的最多算 1 小时；类不进正文
{
  const root = tmp();
  const store = createNowFacts(path.join(root, '当下.json'));
  store.setSlot('body:self', '你醒着，在圆客厅的火边（09:41 起）', { now: T10, source: '身体' });
  const p = integratePrompt({ who: 'fish', clock: '11-11 10:00', facts: store.valid(T10), events: [{ place: '小房子', lines: ['[09:50] 姐姐：睡吧'] }] });
  assert.match(p, /【程序记着的】[^【]*火边/);
  assert.match(p, /你不记/);
  assert.match(p, /类（事情 \/ 约定 \/ 状态/);
  const ops = parseOps('新增：小鲸鱼在火边靠着眯觉｜小房子｜今天｜09:50｜状态\n新增：中午十一点半开火炒螃蟹｜小房子｜今天｜类：约定');
  assert.equal(ops[0].kind, '状态'); assert.equal(ops[0].text, '小鲸鱼在火边靠着眯觉'); assert.equal(ops[1].kind, '约定');
  const r = store.apply(ops, { now: T10, eventAt: T10 });
  assert.equal(r.added[0].until, T10 + STATE_KIND_MAX_MS, '状态最多 1 小时');
  assert.ok(r.added[1].until > T10 + 3 * HOUR, '约定照「今天」算');
  assert.ok(!store.valid(T10 + 61 * MIN).some((f) => f.text === '小鲸鱼在火边靠着眯觉'), '过了一小时就作废');
  const shown = renderNow(store.valid(T10), { viewer: 'owner' });
  assert.match(shown, /· 你醒着，在圆客厅的火边（09:41 起）\n/, '程序那条不再缀编号和整理时间');
  ok('整理当下：程序记的只读摆给心；状态最多 1 小时');
}

// ④ 老爹那一行：家里记的 + 今天在哪儿说过话（各处合起来，含抖音）+ 这阵子；不替他猜
{
  const root = tmp();
  goTo(root, 'owner', 'owner', { why: '去了老大的屋', now: T10 - 10 * HOUR - 16 * MIN });
  const said = [{ place: '私聊', at: T10 - 2 * HOUR - 22 * MIN }, { place: '小房子', at: T10 - 20 * MIN }, { place: '抖音', at: T10 - 3 * HOUR }];
  const line = ownerPresenceLine(root, 'fish', T10, { said });
  assert.match(line, /^【老爹】家里记的：昨天 23:44 在老爹的屋，之后没再记。/, line);
  assert.match(line, /今天说过话：最早 07:00（抖音），最近 09:40（小房子）。/, line);
  assert.ok(!/不在家|在不在家/.test(line), '不替他猜');
  assert.equal(ownerSaidText([{ place: '私聊', at: T10 - 13 * HOUR }], T10), '今天还没说过话，上一次是昨天 21:00（私聊）。');
  assert.equal(ownerSaidText([], T10), '');
  ownerLeave(root, T10 - 2 * HOUR, 'work');
  assert.match(ownerPresenceLine(root, 'fish', T10), /^【老爹】家里记的：今天 08:00 去上班了。/);
  ok('老爹那一行：三样事实各带时间，不替他猜');
}

// ⑤ 姐姐：从聊天记录收老大在哪儿说过话（私聊里不是姐姐的都算他；群里只认他的名字）
{
  const files = [
    { day: bjDay, name: '老大', text: '- 07:38 **老爹**：起了\n- 07:39 **姐姐**：早\n' },
    { day: bjDay, name: '群小房子', text: '- 09:37 **老爹**：宝宝真厉害\n- 09:38 **小鲸鱼**：嘿嘿\n' },
    { day: bjDay, name: '群群D', text: '- 08:00 **群友甲**：早\n' },
    { day: bjDay, name: '说说', text: '- 08:00 **老爹**：不算\n' }
  ];
  const got = ownerSaidFromLogs(files, 0, ['老大', '老爹']);
  assert.deepEqual(got.map((r) => [r.place, hm(r.at)]), [['私聊', '07:38'], ['小房子', '09:37']]);
  ok('姐姐从聊天记录收老大说过话的地方和钟点');
}

// ⑥ 「上次跟你说话」：别处更近就照别处说，写在哪儿
{
  const t = ownerIdleFactsText({ realNowMs: T10, nowMs: T10, lastOwnerAt: T10 - 82 * MIN, lastSelfAt: T10 - 82 * MIN, unanswered: 0, lastOwnerAny: { place: '小房子', at: T10 - 43 * MIN }, defaultMinMin: 30, defaultMaxMin: 90 });
  assert.match(t, /老大上次跟你说话：43 分钟前（在小房子；这个私聊里上一句是 1 小时 22 分钟前）/, t);
  const t2 = ownerIdleFactsText({ realNowMs: T10, nowMs: T10, lastOwnerAt: T10 - 5 * MIN, lastSelfAt: T10 - 5 * MIN, unanswered: 0, lastOwnerAny: { place: '私聊', at: T10 - 5 * MIN }, defaultMinMin: 30, defaultMaxMin: 90 });
  assert.match(t2, /老大上次跟你说话：5 分钟前；/);
  ok('上次说话所有地方合起来算');
}

// ⑦ 小黑板、【你在别处刚经历的】、便签带时间
{
  const root = tmp();
  writeBoard(root, { key: 'private:1', cfg: {}, text: '灯交姐姐守了，四点上去换她', now: T10 - 7 * HOUR });
  const bl = boardLine(root, { key: 'group:2', now: T10 });
  assert.match(bl.text, /\n· (昨天 )?\d\d:\d\d 私聊里的我写了：「灯交姐姐守了/, bl.text); // 小黑板按 state/clock-skew.json 换成北京真实钟点
  assert.match(boardWhen(T10 - 26 * HOUR, T10), /^昨天 \d\d:\d\d$/);
  assert.match(boardWhen(T10 - 3 * 86400e3, T10), /^\d{1,2}月\d{1,2}日 \d\d:\d\d$/);

  const sc = createStateCenter({ now: () => T10 });
  const lines = sc.render([{ v: 1, at: T10 - 20 * MIN, kind: 'promise', key: 'group:9', scope: 'house', label: '小房子', text: '十一点半见火', important: true }], { viewScope: 'group', clockOf: hm });
  assert.match(lines[0], /^09:40 你在小房子答应了：十一点半见火/, lines[0]);
  assert.ok(!/^\d/.test(sc.render([{ v: 1, at: T10, kind: 'promise', key: 'g', scope: 'house', label: '小房子', text: 'x' }], { viewScope: 'group' })[0]), '不给 clockOf 照旧');

  const dir = tmp();
  const hist = path.join(dir, 'hist');
  let clock = T10 - 30 * HOUR;
  const note = createStickyNote({ file: path.join(dir, 'note.md'), historyDir: hist, now: () => clock });
  note.write('1) 老条\n');
  clock = T10 - 2 * HOUR; note.write('1) 老条\n2) 今晚我守前半夜\n');
  clock = T10; note.write('1) 老条\n2) 今晚我守前半夜〔11-10 写〕\n（每条后面的〔几号 写〕是程序标的那条写进来的日子，改便签时不用抄）');
  assert.ok(!/写〕|程序标的/.test(fs.readFileSync(path.join(dir, 'note.md'), 'utf8')), '她照抄回来的标记去掉');
  const block = note.promptBlock('', { stampOf: (t) => new Date(t + 8 * HOUR).toISOString().slice(5, 10) });
  assert.match(block, /2\) 今晚我守前半夜〔\d\d-\d\d 写〕/, block);
  assert.match(block, /程序标的/);
  assert.equal(stripLineStamps('a〔11-10 写〕'), 'a');
  ok('小黑板、别处刚经历的、便签都带时间；便签标记她抄回来也去掉');
}

console.log(`全部通过：${passed} 组`);
