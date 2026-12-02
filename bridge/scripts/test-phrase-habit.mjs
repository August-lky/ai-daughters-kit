// 口头禅提醒（2026-10-30）：只数她自己的短句、不算表情包 / 话题词 / 序数，同一个说法只提一次。不碰真聊天记录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { ownLines, repeatedPhrases, repeatedOpeners, habitsOf, habitNote, linesOfSend, noteShape, shapeHabit, shapeNote, douyinOwnLines } from '../src/phrase-habit.js';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

{
  const log = [
    '- 12:41 **姐姐**：刷你的去', '- 12:42 **小鲸鱼**：刷你的去', '- 12:43 **姐姐**：嘚瑟够了刷你的去', '- 12:44 **姐姐**：去刷你的',
    '- 12:45 **姐姐**：刷你的季候风去', '- 12:46 **姐姐**：记本子上', '- 12:47 **姐姐**：第二回，记本子上', '- 12:48 **姐姐**：欠着就欠着，我记本子上了',
    '- 12:49 **姐姐**：数错就数错吧，记本子上', '- 12:50 **姐姐**：[表情包:小鲸鱼不赖]', '- 12:51 **姐姐**：[表情包:小鲸鱼不赖]', '- 12:52 **姐姐**：[表情包:小鲸鱼不赖]',
    '- 12:53 **姐姐**：[表情包:小鲸鱼不赖]', '- 12:54 **姐姐**：第十一节我写了', '- 12:55 **姐姐**：第十一节接上', '- 12:56 **姐姐**：第十一节收', '- 12:57 **姐姐**：第十一节好了',
  ].join('\n');
  const lines = ownLines(log);
  assert.equal(lines.length, 16, '只要她自己的');
  const found = repeatedPhrases(lines);
  assert.deepEqual(found.map((f) => f.phrase).sort(), ['刷你的', '记本子上'].sort(), JSON.stringify(found));
  ok('数出口头禅：表情包、序数话题词不算，「本子上 / 记本子上」只留一个');
  const note = habitNote(found, []);
  assert.match(note, /^\[顺嘴一提：今天「/);
  assert.match(note, /想换个说法就换，不换也行。\]$/);
  assert.doesNotMatch(note, /\d/, '不出现数字');
  assert.equal(habitNote(found, found.map((f) => f.phrase)), '', '提过的不再提');
  assert.equal(habitNote([], []), '');
  ok('提醒一句：口气是许可，没有数字，提过的不再提');
}

{
  const long = Array.from({ length: 6 }, (_, i) => `- 10:0${i} **姐姐**：今天写书写到很晚，那一段写进去了以后又改了好几遍才满意`).join('\n');
  assert.deepEqual(repeatedPhrases(ownLines(long)), [], '长句里的重复是话题，不算口头禅');
  ok('长句不算');
}

{
  const lines = [...Array.from({ length: 12 }, (_, i) => `行，第${i}件事我去办了`), ...Array.from({ length: 12 }, (_, i) => `老大，第${i}回喊你了`), ...Array.from({ length: 9 }, (_, i) => `好，第${i}个`), '行不行啊', '我说行，你呢'];
  const open = repeatedOpeners(lines);
  assert.deepEqual(open.map((f) => [f.phrase, f.n]), [['行，', 12]], '只数句首带逗号的；称呼不算；不到十回不算');
  assert.deepEqual(repeatedOpeners(['行，好']), []);
  const note = habitNote(open, []);
  assert.match(note, /开头的「行，」用了好多回/);
  assert.equal(habitNote(open, ['行，']), '', '提过的不再提');
  assert.ok(habitsOf(lines).some((f) => f.phrase === '行，'), '跟短句里的一起算');
  ok('句首的「行，」也数得到（2026-11-06）');
}

{ // 2026-11-13 回话变成定式：一回话两行
  assert.equal(linesOfSend("去吧，慢慢洗\n这三条你回来再看"), 2, "一条里换行的算两行");
  assert.equal(linesOfSend(["好", "我就数到底"]), 2, "分两条发的也算两行");
  let book = {};
  for (let i = 0; i < 20; i++) book = noteShape(book, "private:1", i % 6 === 0 ? "嗯" : "一句\n再一句");
  const h = shapeHabit(book["private:1"]);
  assert.equal(h.lines, 2); assert.ok(h.hits >= 14);
  assert.match(shapeNote(h), /最近 20 回话里，有 \d+ 回都是两行/);
  assert.equal(shapeHabit([1, 2, 3, 1, 2, 3, 4, 2, 1, 3, 2, 4]), null, "长短不齐就不提");
  assert.equal(shapeHabit([2, 2, 2]), null, "回数太少不提");
  assert.doesNotMatch(shapeNote(h), /别|不要|不许/, "只说数出来的，不给禁止");
  for (const f of ["src/bridge.js", "sister/sister.mjs"]) assert.ok(fs.readFileSync(f, "utf8").includes("shapeNote(shapeHabit("), f + " 接上了");
  ok("回话的样子：一个样子占七成以上才提一句，只给数；姐妹俩都接上");
}

{ // 2026-11-13 老大：抖音私信里她发出去的话也要算进口头禅
  const day = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(0, 10);
  const ev = (at, type, text) => JSON.stringify({ at, type, recipientId: 'conv:x', ...(text ? { text } : {}) });
  const jsonl = [
    ev('2026-11-13T02:00:00.000Z', 'chat.proactive_send', '行吧，那我认了'),
    ev('2026-11-13T02:01:00.000Z', 'chat.proactive_send', '可爱罪，那我认了\n判几年'),
    ev('2026-11-13T02:02:00.000Z', 'message.relayed'),
    ev('2026-11-12T10:00:00.000Z', 'chat.proactive_send', '昨天那句那我认了'),
    '坏行{'
  ].join('\n');
  const lines = douyinOwnLines(jsonl, '2026-11-13', day);
  assert.deepEqual(lines, ['行吧，那我认了', '可爱罪，那我认了', '判几年'], '只要当天她发出去的，一行一句');
  const qq = ['那我认了', '行，那我认了'];
  assert.ok(habitsOf([...qq, ...lines]).some((h) => h.phrase.includes('那我认')), 'QQ 两回加抖音两回，凑够四回就提');
  assert.ok(!habitsOf(qq).some((h) => h.phrase.includes('那我认')), '光数 QQ 数不到');
  assert.ok(fs.readFileSync('src/bridge.js', 'utf8').includes('douyinOwnLines(fs.readFileSync('), '桥接接上了');
  ok('抖音私信里她发出去的话也算进口头禅');
}

console.log(`全部通过：${passed} 组`);
