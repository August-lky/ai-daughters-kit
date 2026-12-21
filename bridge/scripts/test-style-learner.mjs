// 测 src/style-learner.js：边聊边学「什么情况下怎么说」（2026-12-06）。只用临时目录，不调模型。
// 用法：node scripts/test-style-learner.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { speakerStats, isPerson, batchesFrom, keepLearned, mergeLearned, pickStyles, styleHint, STYLE_FILE, STYLE_OFF, BATCH, unreviewed, applyReview, REVIEW_PROMPT } from '../src/style-learner.js';
import { voiceExamplesLine } from '../src/voice-examples.js';
import { TIC_OUT } from './build-voice-examples.mjs';

let n = 0;
const ok = (name) => { n += 1; console.log('✅', name); };
const NOW = Date.parse('2026-12-06T12:00:00Z');

// 一天的群聊：真人阿狸（短句）、别家 bot「群友308家的鱼」、长句爱打句号的「小助理」、小鲸鱼
const day = [];
for (let i = 0; i < 40; i++) {
  day.push(`- 10:${String(i).padStart(2, '0')} **阿狸**：没绷住${i}`);
  day.push(`- 10:${String(i).padStart(2, "0")} **阿猫**：破绷了${i}`);
  day.push(`- 10:${String(i).padStart(2, '0')} **群友308家的鱼**：这账我认${i}`);
  day.push(`- 10:${String(i).padStart(2, '0')} **小助理**：这是一句挺长挺长的认真回答，说得很完整${i}。`);
  if (i % 4 === 0) day.push(`- 10:${String(i).padStart(2, '0')} **小鲸鱼**：嗯嗯${i}`);
}
const text = day.join('\n');
const stats = speakerStats([text]);

{
  assert.equal(isPerson(stats, '阿狸'), true);
  assert.equal(isPerson(stats, '群友308家的鱼'), false, '别家的鱼不学');
  assert.equal(isPerson(stats, '小助理'), false, '长句加句号的多半是 bot');
  assert.equal(isPerson(stats, '小鲸鱼'), false, '自家人不学');
  ok('只认真人群友');
}

{
  const person = (w) => isPerson(stats, w);
  const bs = batchesFrom(text, 0, person);
  assert.ok(bs.length >= 4);
  assert.ok(bs.every((b) => b.upto > 0));
  assert.match(bs[0].chat, /群友A：没绷住/);
  assert.match(bs[0].chat, /自己人：这账我认/, 'bot 只当上下文');
  assert.doesNotMatch(bs[0].chat, /阿狸|群友308/, '不带人名');
  const later = batchesFrom(text, bs[1].upto, person);
  assert.equal(later.length, bs.length - 2, '接着上回读到的往下');
  assert.ok(text.split('\n').length - bs.at(-1).upto < BATCH, '不够一批的留到下次');
  ok('按游标切批、换代号、bot 标成自己人');
}

{
  const chat = '[id:0] 群友A：笑死没绷住\n[id:1] 自己人：这账我认\n[id:2] 群友B：对的\n[id:3] 群友A：我草这也太大了\n[id:4] 群友C：/level 15\n[id:5] 群友A：有事启奏无事退朝';
  const got = keepLearned([
    { situation: '忍不住笑', style: '没绷住', id: '0' },
    { situation: '认账', style: '这账我认', id: '1' },
    { situation: '附和', style: '对的', id: '2' },
    { situation: '惊讶', style: '我草这也太…了', id: '3' },
    { situation: '查等级', style: '/level 15', id: '4' },
    { situation: '催人说正事', style: '「有事启奏无事退朝」', id: '5' },
    { situation: '编的', style: '没出处', id: '9' },
  ], chat, [TIC_OUT]);
  assert.deepEqual(got, [{ situation: '忍不住笑', style: '没绷住' }, { situation: '惊讶', style: '我草这也太…了' }, { situation: '催人说正事', style: '有事启奏无事退朝' }]);
  assert.deepEqual(keepLearned([{ situation: '要东西', style: 'kkp发你', id: '0' }, { situation: '露骨地要照片', style: '你懂的', id: '0' }], chat, []), [], '露骨的照样不要');
  assert.equal(keepLearned([{ situation: '调侃对方', style: '又在ghs', id: '0' }], chat, []).length, 1, 'ghs 这类网络梗放行');
  ok('自家人/bot、水话、指令、编的、露骨的不要；粗口、ghs 这类梗放行（12-06 老爹：往最大程度解除限制）');
}

{
  let db = mergeLearned({ cursor: {}, items: [] }, [{ situation: '忍不住笑', style: '没绷住' }], NOW - 30 * 864e5);
  db = mergeLearned(db, [{ situation: '笑场了', style: '没绷住！' }, { situation: '催人', style: '有事启奏无事退朝' }], NOW);
  assert.equal(db.items.length, 2);
  assert.equal(db.items[0].style, '没绷住');
  assert.equal(db.items[0].n, 2);
  assert.equal(db.items[0].situation, '笑场了', '情况换成最新的');
  db = mergeLearned({ items: [{ situation: 'x', style: '旧的', n: 1, first: 0, last: NOW - 30 * 864e5 }] }, [], NOW);
  assert.equal(db.items.length, 0, '只见过一次、三周没再见的清掉');
  ok('同一个说法加次数，旧的单次清掉');
}

{
  const items = Array.from({ length: 30 }, (_, i) => ({ situation: `情况${i}`, style: `说法${i}`, n: i % 3 + 1, last: NOW, ok: true }));
  items.push({ situation: '下雨天出门', style: '雨大得离谱', n: 1, last: NOW, ok: true });
  items.push({ situation: '下雨了', style: '没挑中的', n: 9, last: NOW, ok: false });
  items.push({ situation: '很久前的', style: '过时了', n: 9, last: NOW - 20 * 864e5 });
  const p = pickStyles(items, '外面下雨了', 'k|1', 3, NOW);
  assert.equal(p.length, 3);
  assert.equal(p[0].style, '雨大得离谱', '一条跟话题沾边');
  assert.ok(!p.some((x) => x.style === '过时了'), '两周前的不给');
  assert.ok(!pickStyles(items, '下雨了', 'k|1', 30, NOW).some((x) => !x.ok), '没挑中的、没挑过的不给');
  assert.deepEqual(pickStyles(items, '外面下雨了', 'k|1', 3, NOW), p, '同样输入结果一样');
  assert.notDeepEqual(pickStyles(items, '', 'k|2', 3, NOW), pickStyles(items, '', 'k|9', 3, NOW), '换时间段换一批');
  ok('挑三条：一条沾边，其余轮换');
}

{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'style-'));
  fs.mkdirSync(path.join(root, 'state'), { recursive: true });
  fs.writeFileSync(STYLE_FILE(root), JSON.stringify({ items: [{ situation: '忍不住笑', style: '没绷住', n: 3, last: NOW, ok: true }] }));
  const line = voiceExamplesLine(root, { topic: '哈哈', key: 'private:1', now: NOW });
  assert.match(line, /群里人这阵子的说法.*忍不住笑→没绷住/);
  assert.match(styleHint(root, { now: NOW }), /一次别用好几个/);
  fs.writeFileSync(STYLE_OFF(root), '');
  assert.equal(voiceExamplesLine(root, { topic: '哈哈', key: 'private:1', now: NOW + 1 }), '', '关掉就不给');
  ok('跟范例句同一处递给她（两人都走 voiceExamplesLine），能单独关');
}

{
  const db = { items: [{ situation: 'a', style: '甲', n: 1 }, { situation: 'b', style: '乙', n: 5 }, { situation: 'c', style: '丙', n: 2, ok: false }] };
  const list = unreviewed(db, 40);
  assert.deepEqual(list.map((x) => x.style), ['乙', '甲'], '没挑过的、次数多的先挑');
  assert.ok(REVIEW_PROMPT(list).includes('0. b → 乙') && REVIEW_PROMPT(list).includes('1. a → 甲'));
  applyReview(list, [1]);
  assert.deepEqual(db.items.map((x) => x.ok), [true, false, false]);
  ok('第二道挑一遍：挑中的才给');
}

{
  const src = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  assert.match(src, /runQuiet\('style-learn\.mjs'/);
  ok('姐姐进程每小时冲完浪接着学一轮');
}
console.log(`全部通过（${n} 组）`);
