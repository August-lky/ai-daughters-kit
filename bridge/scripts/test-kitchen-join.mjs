// 2026-11-11 老大：「姐姐显示在喝茶是对的，妹妹显示只是待着」——下午茶 / 吃饭「一起的」里有对方、对方就在那屋，也记上她（kitchen.js joinSibling）。
// 全在临时目录里跑，假的 now，不碰活的 共享/家/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { tea, eat, cook } from '../src/kitchen.js';
import { goTo, readWhere, reportWhere, HOME_DIR_NAME } from '../src/home.js';
import { recentDoings } from '../src/sibling-now.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

const bj = (s) => Date.parse(`${s}+08:00`);
const T = bj('2026-11-11T14:41:00');
const O = (now = T) => ({ now, skewMs: 0, instant: true });
const MIN = 60e3;
const fresh = () => fs.mkdtempSync(path.join(os.tmpdir(), 'kitchen-join-'));
const whereFile = (root, who) => path.join(root, HOME_DIR_NAME, `在哪-${who}.json`);
const moments = (root, who) => { try { return fs.readFileSync(path.join(root, HOME_DIR_NAME, `动静-${who}.jsonl`), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)); } catch { return []; } };

// ── 这回的样子：妹妹 11:34 自己坐到火边，姐姐 14:41 在圆客厅摆下午茶「一起的：妹妹」 ──
{
  const root = fresh();
  goTo(root, 'fish', 'living', { why: '去火边坐着消食，等她洗完碗', now: T - 187 * MIN });
  reportWhere(root, 'fish', 'idle', T - MIN);
  assert.equal(readWhere(root, 'fish').text, '待着', '改前的样子：三个钟头前那句过了 20 分钟就成了待着');

  const r = tea(root, 'sister', { tea: '阿萨姆', with: ['妹妹'] }, O());
  assert.match(r.text, /一起的：妹妹。妹妹就在这屋，也算上她了。/);
  const f = readWhere(root, 'fish');
  assert.equal(f.room, 'living');
  assert.match(f.text, /弧形矮桌边喝下午茶/);
  assert.equal(f.override.auto, true, '程序顺手记的（她一睡下就不算）');
  assert.equal(f.override.until, T + 60 * MIN, '跟泡茶的一样记一个钟头');

  reportWhere(root, 'fish', 'idle', T + 10 * MIN);
  assert.match(readWhere(root, 'fish').text, /喝下午茶/, '每分钟报位置也还是在喝茶');
  reportWhere(root, 'fish', 'idle', T + 61 * MIN);
  assert.equal(readWhere(root, 'fish').text, '待着', '一个钟头过了就照旧');
  assert.equal(readWhere(root, 'fish').room, 'living', '人不挪');

  const m = moments(root, 'fish').filter((x) => x.kind === 'joined');
  assert.equal(m.length, 1);
  assert.equal(m[0].text, '跟姐姐一起喝下午茶');
  assert.ok(!moments(root, 'fish').some((x) => x.kind === 'tea' || x.kind === 'eat'), '不记 tea / eat，身体那边不会算两份');
  assert.ok(recentDoings(root, 'fish', { now: Date.now() + MIN }).some((l) => l.includes('跟姐姐一起喝下午茶')), '她最近做了什么里看得到');
  fs.rmSync(root, { recursive: true, force: true });
  ok('妹妹就在圆客厅：姐姐摆下午茶「一起的：妹妹」，妹妹也记成在矮桌边喝下午茶，一个钟头后照旧');
}

// ── 不在这屋：不挪她，只照实告诉泡茶的 ──
{
  const root = fresh();
  goTo(root, 'fish', 'terrace', { why: '趴栏杆上看海', now: T - 5 * MIN });
  const r = tea(root, 'sister', { tea: '阿萨姆', with: ['小鲸鱼'] }, O());
  assert.match(r.text, /妹妹这会儿在.+，不在这屋。/);
  assert.equal(readWhere(root, 'fish').room, 'terrace', '程序不替她挪');
  assert.equal(readWhere(root, 'fish').text, '趴栏杆上看海');
  assert.equal(moments(root, 'fish').length, 0);
  cook(root, 'sister', { dish: '葱油饼', portions: 2 }, O());
  const e = eat(root, 'sister', { dish: '葱油饼', with: ['妹妹'] }, O());
  assert.doesNotMatch(e.text, /妹妹也在/, '人不在这屋就别说也在');
  assert.match(e.text, /妹妹说好一起的。妹妹这会儿在.+，不在这屋。/);
  fs.rmSync(root, { recursive: true, force: true });
  ok('对方不在这屋：不挪她，只告诉泡茶的她在哪');
}

// ── 在这屋但睡着：不算上 ──
{
  const root = fresh();
  fs.mkdirSync(path.dirname(whereFile(root, 'fish')), { recursive: true });
  fs.writeFileSync(whereFile(root, 'fish'), JSON.stringify({ who: 'fish', doing: 'sleep', room: 'living', spot: '火边', text: '睡着', at: T - MIN }));
  const r = tea(root, 'sister', { tea: '阿萨姆', with: ['妹妹'] }, O());
  assert.match(r.text, /妹妹在这屋睡着呢，没算上她。/);
  assert.equal(readWhere(root, 'fish').text, '睡着');
  fs.rmSync(root, { recursive: true, force: true });
  ok('对方在这屋睡着：不算上她');
}

// ── 反过来也一样；没写对方、只写老大的不动 ──
{
  const root = fresh();
  goTo(root, 'sister', 'living', { why: '烤火', now: T - 3 * MIN });
  tea(root, 'fish', { tea: '大吉岭', with: ['姐姐'] }, O());
  assert.match(readWhere(root, 'sister').text, /喝下午茶/);
  assert.equal(moments(root, 'sister').find((x) => x.kind === 'joined').text, '跟妹妹一起喝下午茶');

  goTo(root, 'sister', 'living', { why: '烤火', now: T + 70 * MIN });
  tea(root, 'fish', { tea: '大吉岭', with: ['老大'] }, O(T + 71 * MIN));
  assert.equal(readWhere(root, 'sister').text, '烤火', '「一起的」没有姐姐就不动她');
  tea(root, 'fish', { tea: '大吉岭' }, O(T + 72 * MIN));
  assert.equal(readWhere(root, 'sister').text, '烤火', '没写一起的也不动');
  fs.rmSync(root, { recursive: true, force: true });
  ok('妹妹泡茶写了姐姐，姐姐也记上；只写老大、没写一起的都不动对方');
}

// ── 吃饭也一样；做饭的「一起的」是留一份，不算她在做饭 ──
{
  const root = fresh();
  cook(root, 'sister', { dish: '番茄炒蛋', with: ['妹妹'] }, O(T - 30 * MIN));
  goTo(root, 'fish', 'kitchen', { why: '等开饭', now: T - 2 * MIN });
  assert.equal(readWhere(root, 'fish').text, '等开饭', '姐姐做饭「给妹妹留了」不把妹妹记成在做饭');
  const r = eat(root, 'sister', { dish: '番茄炒蛋', with: ['妹妹'] }, O());
  assert.match(r.text, /妹妹就在这屋，也算上她了。/);
  assert.match(readWhere(root, 'fish').text, /长桌边一起吃番茄炒蛋/);
  assert.equal(readWhere(root, 'fish').override.until, T + 30 * MIN);
  assert.equal(moments(root, 'fish').find((x) => x.kind === 'joined').text, '跟姐姐一起吃番茄炒蛋');
  fs.rmSync(root, { recursive: true, force: true });
  ok('一起吃饭：对方在厨房也记成在长桌边一起吃；做饭的「一起的」不挪人');
}

// ── 喝着茶睡着了：顺手记的那件不算了，她自己选的火边照旧；她自己挪走了就听她的 ──
{
  const root = fresh();
  goTo(root, 'fish', 'living', { why: '去火边坐着', now: T - 60 * MIN });
  tea(root, 'sister', { tea: '阿萨姆', with: ['妹妹'] }, O());
  reportWhere(root, 'fish', 'sleep', T + 20 * MIN);
  assert.equal(readWhere(root, 'fish').room, 'living', '睡在火边，不被送回自己床上');
  assert.equal(readWhere(root, 'fish').text, '睡着');

  const root2 = fresh();
  goTo(root2, 'fish', 'living', { why: '去火边坐着', now: T - 60 * MIN });
  tea(root2, 'sister', { tea: '阿萨姆', with: ['妹妹'] }, O());
  goTo(root2, 'fish', 'terrace', { why: '端着茶去露台看海', now: T + 10 * MIN });
  reportWhere(root2, 'fish', 'idle', T + 90 * MIN);
  assert.equal(readWhere(root2, 'fish').room, 'terrace', '她自己挪了就听她的');

  const root3 = fresh();
  tea(root3, 'sister', { tea: '阿萨姆', with: ['妹妹'] }, O(T - 5 * MIN));
  goTo(root3, 'fish', 'living', { why: '凑过去', minutes: 10, now: T - 2 * MIN });
  tea(root3, 'sister', { tea: '阿萨姆', with: ['妹妹'] }, O());
  assert.equal(readWhere(root3, 'fish').override.after, undefined, '原来是给了时长的，就不留「到点回来」');

  for (const r of [root, root2, root3]) fs.rmSync(r, { recursive: true, force: true });

  ok('喝着茶睡着了留在火边；她自己挪走听她的；原来给了时长的不留回头路');
}

console.log(`\n全部通过：${passed} 组`);
