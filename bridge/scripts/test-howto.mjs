// 做法本（src/howto-book.js，经 my_notebook 的 howto_add / howto_view / howto_patch）。只用临时目录，不碰真脑子。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { SELF_BOOK_TOOL, selfBookAction, selfBookWakeLine } from '../src/self-book.js';
import { howtoDir, howtoEntries, howtoTitle, howtoWakeLine, stowOld } from '../src/howto-book.js';

let passed = 0;
const ok = (n) => { passed += 1; console.log('✅', n); };

const root = fs.mkdtempSync(path.join(os.tmpdir(), 'howto-'));
const T = Date.parse('2026-12-03T02:00:00Z'), H = 3600e3, D = 24 * H;
const act = (who, a, rnow = T, o = {}) => selfBookAction(root, who, a, { rnow, ...o });

{
  for (const a of ['howto_add', 'howto_view', 'howto_patch']) assert.ok(SELF_BOOK_TOOL.actions.includes(a), a);

  assert.match(SELF_BOOK_TOOL.description, /做法本/);
  ok('my_notebook 带上了三个做法动作，说明里有做法本');
}

{
  assert.equal(act('fish', { action: 'howto_view' }), '做法本还空着。');
  assert.throws(() => act('fish', { action: 'howto_add', title: '煎蛋不粘锅' }), /steps/);
  assert.throws(() => act('fish', { action: 'howto_add', steps: '先热锅' }), /title/);
  assert.match(act('fish', { action: 'howto_add', title: '煎蛋不粘锅', when: '早上煎蛋', steps: '1. 锅烧热再倒油\n2. 油热了再下蛋', pitfalls: '冷锅下蛋会粘' }), /记进做法本/);
  const file = path.join(howtoDir(root, 'fish'), '煎蛋不粘锅.md'), text = fs.readFileSync(file, 'utf8');
  assert.match(text, /^# 煎蛋不粘锅/);
  assert.match(text, /什么时候用：早上煎蛋/);
  assert.match(text, /步骤：\n1\. 锅烧热再倒油\n2\. 油热了再下蛋/);
  assert.match(text, /踩过的坑：\n冷锅下蛋会粘/);
  assert.ok(file.includes(path.join('家', '小鲸鱼', '脑子', '笔记', '做法')), '妹妹的存在她脑子的 笔记/做法/');
  assert.throws(() => act('fish', { action: 'howto_add', title: '煎蛋不粘锅', steps: 'x' }), /howto_patch/, '同名提示改用 patch');
  ok('howto_add 写成一页 md，同名不覆盖');
}

{
  assert.match(act('fish', { action: 'howto_view' }), /做法本 1 条：煎蛋不粘锅/);
  assert.match(act('fish', { action: 'howto_view', title: '煎蛋' }), /油热了再下蛋/, '写半个标题也能找到');
  assert.throws(() => act('fish', { action: 'howto_view', title: '炒饭' }), /没找到/);
  act('fish', { action: 'howto_add', title: '煎蛋饼', steps: '摊开' });
  assert.throws(() => act('fish', { action: 'howto_view', title: '煎蛋' }), /好几条像：煎蛋不粘锅、煎蛋饼|好几条像：煎蛋饼、煎蛋不粘锅/);
  assert.match(act('fish', { action: 'howto_view', title: '煎蛋不粘锅' }), /油热了/, '标题一模一样的优先');
  assert.throws(() => act('fish', { action: 'howto_view', title: '蛋' }), /好几条像/);
  ok('howto_view：不填看标题，填了看全文，像好几条时让她写全');
}

{
  assert.throws(() => act('fish', { action: 'howto_patch', title: '煎蛋不粘锅', old: '没有这句', new: 'x' }), /没找到 old/);
  assert.throws(() => act('fish', { action: 'howto_patch', title: '煎蛋不粘锅', old: '再', new: 'x' }), /不止一次/);
  assert.match(act('fish', { action: 'howto_patch', title: '煎蛋不粘锅', old: '冷锅下蛋会粘', new: '冷锅下蛋会粘；火太大边会焦' }), /改好了/);
  assert.match(fs.readFileSync(path.join(howtoDir(root, 'fish'), '煎蛋不粘锅.md'), 'utf8'), /火太大边会焦/);
  assert.match(act('fish', { action: 'howto_patch', title: '煎蛋饼', old: '摊开', new: '' }), /改好了/, 'new 不填就是删掉那段');
  assert.throws(() => act('fish', { action: 'howto_patch', title: '炒饭', old: 'a', new: 'b' }), /howto_add/);
  ok('howto_patch 按原文换新文，对不上、对上多处都不改');
}

{
  assert.throws(() => act('fish', { action: 'howto_add', title: 'x', steps: 'y' }, T, { allowed: false }), /别人的群里/);
  assert.match(act('fish', { action: 'howto_view' }, T, { allowed: false }), /煎蛋/, '别人的群里能翻');
  assert.equal(howtoTitle('a/b:c*?.md'), 'abc.md');
  assert.equal(howtoTitle(String.raw`..\..\逃出去`), '逃出去');
  ok('别人的群里只能翻不能写；标题里的路径符号去掉');
}

{
  const r2 = fs.mkdtempSync(path.join(os.tmpdir(), 'howto-wake-'));
  const add = (title, at) => { selfBookAction(r2, 'sister', { action: 'howto_add', title, steps: '步骤' }, { rnow: at }); fs.utimesSync(path.join(howtoDir(r2, 'sister'), `${title}.md`), new Date(at), new Date(at)); };

  assert.ok(howtoDir(r2, 'sister').includes(path.join('sister', 'home', '脑子', '笔记', '做法')), '姐姐的存在她脑子里');

  for (let i = 0; i < 18; i++) add(`第${i}条`, T - i * H);

  add('半个月前', T - 15 * D);
  add('四十天前', T - 40 * D);
  const line = howtoWakeLine(r2, 'sister', T);
  assert.match(line, /^\[你的做法本/);
  const titles = line.replace(/^.*?：/, '').replace(/\]$/, '').split('；');
  assert.equal(titles.length, 15, '最多 15 条');
  assert.equal(titles[0], '第0条', '最近用过的排前面');
  assert.ok(!line.includes('半个月前'), '14 天没碰的不进清单');
  const stowed = howtoEntries(r2, 'sister').find((e) => e.title === '四十天前');
  assert.equal(stowed.stowed, true, '30 天没碰的挪进 收起来/');
  assert.ok(fs.existsSync(path.join(howtoDir(r2, 'sister'), '收起来', '四十天前.md')), '只挪不删');
  assert.match(selfBookAction(r2, 'sister', { action: 'howto_view' }, { rnow: T }), /收起来的 1 条：四十天前/);
  assert.match(selfBookAction(r2, 'sister', { action: 'howto_view', title: '四十天前' }, { rnow: T }), /从收起来里拿回来了[\s\S]*步骤/);
  assert.ok(fs.existsSync(path.join(howtoDir(r2, 'sister'), '四十天前.md')), '翻了就挪回来');
  assert.equal(stowOld(r2, 'sister', T + H), 0, '刚翻过不会马上又收起来');
  assert.match(howtoWakeLine(r2, 'sister', T + H), /四十天前/, '翻过的回到清单前面');
  ok('醒来清单：14 天内、最多 15 条、按最近用过排；30 天收起来，翻了拿回来');
}

{
  const r3 = fs.mkdtempSync(path.join(os.tmpdir(), 'howto-self-'));

  assert.equal(selfBookWakeLine(r3, 'fish', 'private:1', T), '', '什么都没写就不打扰');
  selfBookAction(r3, 'fish', { action: 'howto_add', title: '回老爹消息', steps: '先看完再回' }, { rnow: T });
  const first = selfBookWakeLine(r3, 'fish', 'private:1', T);
  assert.match(first, /做法本.*回老爹消息/);
  assert.ok(!first.includes('先看完再回'), '醒来只带标题不带全文');
  assert.equal(selfBookWakeLine(r3, 'fish', 'private:1', T + H), '', '同一天同一个会话不重复');
  assert.match(selfBookWakeLine(r3, 'fish', 'group:2', T + H), /回老爹消息/, '每个会话各看各的');
  assert.match(selfBookWakeLine(r3, 'fish', 'private:1', T + D), /回老爹消息/, '第二天又带一次');
  assert.match(selfBookAction(r3, 'fish', { action: 'look' }, { rnow: T }), /做法本：1 条/);
  ok('醒来那行跟本本一起：每个会话每天一次，只带标题；look 里也有');
}

{
  const read = (f) => fs.readFileSync(new URL(f, import.meta.url), 'utf8');

  for (const f of ['../src/mcp-snowluma-safe.js', '../sister/qq-mcp.mjs']) {
    const s = read(f);

    for (const p of ['title:', 'steps:', 'pitfalls:', 'old:', 'new:']) assert.ok(s.includes(`  ${p} z.string()`), `${f} 有 ${p}`);
  }

  assert.match(read('../src/mcp-snowluma-safe.js'), /args\.action !== 'look' && args\.action !== 'howto_view'/, '妹妹翻做法不用填令牌');
  assert.match(read('../workspace/工具集.md'), /做法本/);
  ok('两边工具参数一样，工具集写上了');
}

console.log(`\n${passed} 组通过`);
