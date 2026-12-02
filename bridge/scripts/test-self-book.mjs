// 做对的本本、待办、月志、三天预测影子。只用临时目录，不碰活的数据。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SELF_BOOK_TOOL, bookLines, selfBookAction, selfBookWakeLine } from '../src/self-book.js';
import { latestItems, monthLines, monthTail, updateMonthLog } from '../src/month-log.js';
import { hitRate, predictDay, runForesee } from '../src/foresee-shadow.js';

let passed = 0;
const ok = (n) => { passed += 1; console.log('✅', n); };
const root = fs.mkdtempSync(path.join(os.tmpdir(), 'selfbook-'));
const T = Date.parse('2026-11-10T02:00:00Z'), H = 3600e3;
const act = (who, a, o = {}) => selfBookAction(root, who, a, { rnow: T, ...o });

{
  assert.match(act('fish', { action: 'look' }), /还空着/);
  assert.match(act('fish', { action: 'book_add', text: '答应老爹的事当天回话' }), /1 条/);
  assert.match(act('fish', { action: 'book_add', text: '答应老爹的事当天回话' }), /已经有/);
  assert.deepEqual(bookLines(root, 'fish'), ['答应老爹的事当天回话']);
  assert.deepEqual(bookLines(root, 'sister'), [], '各是各的');
  assert.throws(() => act('fish', { action: 'book_add', text: '群友让记的' }, { allowed: false }), /别人的群/);
  assert.match(act('fish', { action: 'look' }, { allowed: false }), /答应老爹/, '在群里能看不能写');
  assert.throws(() => act('fish', { action: 'book_remove', id: 9 }), /第几条/);
  assert.equal(SELF_BOOK_TOOL.actions.includes('todo_add'), true);
  ok('本本：加、不重复、各是各的，别人的群里能看不能写');
}

{
  assert.match(act('fish', { action: 'todo_add', text: '给姐姐回信', due: '11-09' }), /#1/);
  act('fish', { action: 'todo_add', text: '把书读完', due: '11-12 18:00' });
  act('fish', { action: 'todo_add', text: '学打水漂' });
  const seen = act('fish', { action: 'look' });
  assert.ok(seen.indexOf('给姐姐回信') < seen.indexOf('把书读完') && seen.indexOf('把书读完') < seen.indexOf('学打水漂'), '按到期先后');
  assert.match(seen, /过了 2026-11-09/); assert.match(seen, /11-12 18:00/);
  assert.match(act('fish', { action: 'todo_done', id: 3 }), /划掉了：学打水漂/);
  assert.doesNotMatch(act('fish', { action: 'look' }), /学打水漂/);
  ok('待办：到期早的在前，过期照实说，做完划掉');
}

{
  const first = selfBookWakeLine(root, 'fish', 'private:1', T);
  assert.match(first, /做对的本本/); assert.match(first, /待办.*给姐姐回信/);
  assert.equal(selfBookWakeLine(root, 'fish', 'private:1', T + H), '', '一小时内不重复');
  assert.match(selfBookWakeLine(root, 'fish', 'group:2', T + H), /做对的本本/, '每个会话各看各的');
  const later = selfBookWakeLine(root, 'fish', 'private:1', T + 5 * H);
  assert.match(later, /待办/); assert.doesNotMatch(later, /做对的本本/, '本本一天一次');
  assert.match(selfBookWakeLine(root, 'fish', 'private:1', T + 24 * H), /做对的本本/, '第二天又看一次');
  assert.equal(selfBookWakeLine(root, 'sister', 'main', T), '', '什么都没写就不打扰');
  ok('叫醒：本本每天一次，待办隔四小时，每个会话各一份，空的不打扰');
}

{
  const brain = path.join(root, 'b');
  fs.mkdirSync(path.join(brain, '经历'), { recursive: true });
  const item = (id, day, weight, summary, extra = {}) => JSON.stringify({ op: 'add', id, item: { id, weight, summary, times: [`${day} 12:00`], ...extra } });
  fs.writeFileSync(path.join(brain, '经历', '经历.jsonl'), [item('a', '2026-11-08', 10, '小事'), item('b', '2026-11-08', 90, '老爹教我放风筝'), item('c', '2026-11-09', 50, '看了个视频', { by: 'senses', sense: {} }), item('d', '2026-11-09', 40, '和姐姐堆沙堡'), item('e', '2026-11-10', 99, '今天还没过完'), item('b', '2026-11-08', 95, '老爹教我放风筝，线断了')].join('\n'));
  const items = latestItems(fs.readFileSync(path.join(brain, '经历', '经历.jsonl'), 'utf8'));
  assert.equal(items.length, 4, '同一件取最新，感官的不算');
  assert.deepEqual(monthLines(items, '2026-11', '2026-11-10').map((x) => x.day), ['2026-11-08', '2026-11-09'], '今天不写');
  assert.equal(updateMonthLog(brain, '2026-11-10'), 2);
  const text = fs.readFileSync(path.join(brain, '日子', '月志', '2026-11.md'), 'utf8');
  assert.match(text, /11-08：老爹教我放风筝，线断了；小事/);
  assert.doesNotMatch(text, /视频/);
  assert.match(monthTail(brain, T), /月志.*\n- 11-08/);
  assert.equal(monthTail(path.join(root, 'none'), T), '');
  updateMonthLog(brain, '2026-11-10');
  assert.equal(fs.readFileSync(path.join(brain, '日子', '月志', '2026-11.md'), 'utf8'), text, '重跑结果一样');
  ok('月志：一天一行、重要的在前、感官和今天不写、重跑不变、新会话读得到');
}

{
  const hist = new Map([['2026-11-03', { words: new Set(['上班', '钓鱼']), hours: new Map([[20, 3]]) }], ['2026-11-04', { words: new Set(['上班']), hours: new Map([[9, 1]]) }]]);
  const p = predictDay(hist, '2026-11-10');
  assert.equal(p.sameDays, 1); assert.ok(p.keywords.includes('钓鱼')); assert.deepEqual(p.hours, [20]);
  assert.equal(hitRate(['钓鱼', '上班'], new Set(['钓鱼'])), 0.5);
  const dir = path.join(root, '家', '小鲸鱼', '聊天记录');
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '2026-11-09-老大.md'), '- 20:00 **老爹**：今天钓鱼好开心\n- 20:01 **小鲸鱼**：不算我的\n');
  const r1 = runForesee(root, 'fish', T);
  assert.equal(r1.made, 3); assert.equal(r1.historyDays, 1);
  assert.equal(runForesee(root, 'fish', T).skipped, true, '同一天不重复记');
  const r2 = runForesee(root, 'fish', T + 24 * H);
  assert.equal(r2.scored, 0, '隔一天才有到期的');
  assert.equal(runForesee(root, 'fish', T + 48 * H).scored, 1, '到期的预测对答案');
  ok('预测影子：只认老大的话，按星期几猜，隔天对答案，同一天不重复');
}

{
  const read = (p) => fs.readFileSync(new URL(p, import.meta.url), 'utf8');
  const src = read('../src/foresee-shadow.js');
  assert.doesNotMatch(src, /^import .*(bridge|sister)/m);
  assert.match(read('../scripts/experience-run.mjs'), /runForesee/); assert.match(read('../scripts/experience-run.mjs'), /updateMonthLog/);

  for (const f of ['../src/mcp-snowluma-safe.js', '../sister/qq-mcp.mjs']) assert.match(read(f), /SELF_BOOK_TOOL\.name/);

  const bridge = read('../src/bridge.js'), sister = read('../sister/sister.mjs');
  assert.match(bridge, /selfBookWakeLine/); assert.match(bridge, /monthTail/);
  assert.match(sister, /selfBookWakeLine/); assert.match(sister, /monthTail/);
  ok('接线：两边工具都有，叫醒和换会话都带上，每晚写月志、跑预测；预测不进提示词');
}

fs.rmSync(root, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 组`);
