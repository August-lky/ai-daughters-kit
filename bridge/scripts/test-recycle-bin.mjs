// 回收站三件事（2026-10-31 老大定：①放进控制台能看能还原 ②进私人备份 ③超过 30 天自动删）。
// 覆盖 src/recycle-bin.js、src/memory-recycle.js（purgeExpired / updateRecycle）、src/meme-book.js 的 restore、
// src/daughters-console.js 的两个回收站接口、scripts/backup-her.mjs 的回收站部分（借它的脱敏和扫描）、核心 shelf purge-trash（真 python，临时目录）。
// 全部在临时目录里：不碰真的 state/memory-recycle、不碰真的图书馆数据、不跑真的备份、不推送、不动桥接进程。里面的名字和话都是编的。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { fileURLToPath } from 'node:url';
import { RECYCLE_DAYS, createMemoryRecycle, purgeExpired, readRecycle, updateRecycle } from '../src/memory-recycle.js';
import { createRecycleBin, createShelfTrash, exportRecycleForBackup, recycleWho, restoreSocialInto } from '../src/recycle-bin.js';
import { createMemeBook } from '../src/meme-book.js';
import { createDaughtersConsole } from '../src/daughters-console.js';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const tmpDirs = [];
const tmp = () => { const d = fs.mkdtempSync(path.join(os.tmpdir(), 'recycle-bin-test-')); tmpDirs.push(d);

 return d; };

const DAY = 24 * 3600e3;
const T0 = Date.UTC(2026, 9, 30, 4, 0, 0);
const texts = (list) => Array.from(list ?? [], (t) => t.text); // 桥接跑在 VM 里，数组原型不同，转成这边的数组再比

/** 一个临时世界：回收站目录、假的轻量记忆、两人的真梗本（临时文件）、假的书架、假的时钟。 */
function world({ withShelf = true } = {}) {
  const root = tmp();
  const dir = path.join(root, 'memory-recycle');
  const clock = { t: T0 };
  const recycle = createMemoryRecycle({ dir, now: () => clock.t });
  const states = new Map();
  const saves = { n: 0 };
  const social = {
    getState: (key) => { if (key === 'bad') throw new Error('无效的会话 key'); if (!states.has(key)) states.set(key, { activeTopics: [], pendingThoughts: [], memberImpressions: {} });

 return states.get(key); },
    save: () => { saves.n += 1; }
  };
  const book = (who) => createMemeBook({
    files: { json: path.join(root, who, '长期', '梗本.json'), md: path.join(root, who, '长期', '梗本.md'), replay: path.join(root, who, '.索引', '梗本复习.json') },
    name: who === 'sister' ? '姐姐' : '小鲸鱼', who: who === 'sister' ? 'sister' : 'whale', recycle, now: () => clock.t, flushMs: 0, checkMs: 0
  });
  const memes = { fish: book('fish'), sister: book('sister') };
  const shelfBooks = [];
  const shelfCalls = { restore: [], purge: [] };
  const shelf = withShelf ? {
    list: () => shelfBooks.map((b) => ({ ...b })),
    restore: async (id) => { shelfCalls.restore.push(id); const i = shelfBooks.findIndex((b) => b.id === id);

 if (i === -1) return { ok: false, error: `回收站里没有《${id}》` }; if (shelfBooks[i].title === '撞车的书') return { ok: false, error: '书架上已经有《撞车的书》了', conflict: true };

 const b = shelfBooks.splice(i, 1)[0];

 return { ok: true, book: b.title }; },
    purge: async (days) => { shelfCalls.purge.push(days); const cut = clock.t - days * DAY; const gone = shelfBooks.filter((b) => b.removedAt < cut);

 for (const g of gone) shelfBooks.splice(shelfBooks.indexOf(g), 1);

 return { ok: true, purged: gone.length }; }
  } : null;
  const logs = [];
  const bin = createRecycleBin({ dir, social, memes, shelf, now: () => clock.t, skewMs: () => 0, log: (m) => logs.push(m) });

  return { root, dir, clock, recycle, states, saves, social, memes, shelfBooks, shelfCalls, shelf, logs, bin };
}

const TING = { trigger: '听雨的声音', next: '一点点清晰', meaning: '编的梗：有人说前半句就该接后半句', source: '编的', firstMet: '测试里' };

// ① 列出：两人分开；删了什么、什么时候、怎么删的、还剩几天；号码打码；书架在姐姐这边
{
  const w = world();
  w.recycle.put({ action: 'clear', key: 'group:987654321', category: 'all', removed: { activeTopics: [{ text: '周末去爬山' }], pendingThoughts: [{ text: '想问阿明辣不辣' }], memberImpressions: { 'group:987654321': { 阿明: { traits: ['爱吃辣'] } } } } });
  w.clock.t += 60e3;
  w.recycle.put({ action: 'remove', key: 'private:123456789', category: 'activeTopic', removed: { activeTopics: [{ text: '私聊里的话题，QQ 123456789 说的' }] } });
  w.clock.t += 60e3;
  w.memes.fish.learn(TING);
  w.memes.fish.forget('听雨的声音');
  w.memes.sister.learn({ trigger: '姐姐的梗', meaning: '编的', source: '编的' });
  w.memes.sister.forget('姐姐的梗');
  w.shelfBooks.push({ id: 'b-0123456789', title: '小书', author: '甲', chars: 1234, category: '散文', removedBy: 'sister', removedAt: T0, bookmarks: 2 });
  w.clock.t += 2 * DAY; // 两天后来看

  assert.equal(recycleWho('meme:sister'), 'sister');
  assert.equal(recycleWho('meme:whale'), 'fish');
  assert.equal(recycleWho('group:456'), 'fish');
  const fish = w.bin.list('fish');
  const sister = w.bin.list('sister');
  assert.equal(fish.ok, true);
  assert.equal(fish.days, 30);
  assert.equal(fish.total, 3, '小鲸鱼：清空一次、删一条、划掉一个梗');
  assert.equal(sister.total, 2, '姐姐：划掉一个梗 + 书架拿下的一本书');
  assert.deepEqual(sister.items.map((i) => i.kind).sort(), ['meme', 'shelf']);
  assert.ok(fish.items.every((i) => i.who === 'fish') && sister.items.every((i) => i.who === 'sister'), '两人分开');
  const clear = fish.items.find((i) => i.action === 'clear');
  assert.match(clear.how, /清空了记忆/);
  assert.equal(clear.counts.activeTopics, 1);
  assert.equal(clear.daysLeft, 28, '30 天减去已经过的 2 天');
  assert.equal(clear.expiresAt, clear.at + 30 * DAY);
  assert.equal(clear.where, 'group:•••••4321', '号码只留末四位');
  assert.ok(clear.preview.some((l) => l.startsWith('话题：周末去爬山')) && clear.preview.some((l) => l.startsWith('印象：阿明')), '列出删了什么');
  const rm = fish.items.find((i) => i.action === 'remove' && i.kind === 'memory');
  assert.match(rm.how, /删了一条「在聊的话题」/);
  assert.ok(!JSON.stringify(rm).includes('123456789') && rm.preview[0].includes('•••••6789'), '正文里的长数字也打码');
  const meme = fish.items.find((i) => i.kind === 'meme');
  assert.match(meme.how, /划掉了一个梗/);
  assert.ok(meme.preview[0].includes('听雨的声音') && meme.preview[0].includes('一点点清晰'));
  const shelfItem = sister.items.find((i) => i.kind === 'shelf');
  assert.equal(shelfItem.id, 'shelf:b-0123456789');
  assert.equal(shelfItem.daysLeft, 28);
  assert.match(shelfItem.how, /拿下了书架/);
  assert.ok(shelfItem.preview[0].includes('小书') && shelfItem.preview[0].includes('书签 2 个'));
  assert.ok(fish.items.every((i) => !i.id.startsWith('shelf:')), '书架不出现在小鲸鱼这边');
  assert.deepEqual(fish.items.map((i) => i.at), fish.items.map((i) => i.at).toSorted((a, b) => b - a), '新的在前');
  assert.equal(w.bin.list('nobody').ok, false);
  // 书架的回收站读不到：只是没有这几本，不影响别的
  const noShelf = world({ withShelf: false });
  assert.equal(noShelf.bin.list('sister').total, 0);
  assert.equal(noShelf.bin.list('sister').note, '回收站是空的');
  ok('列出：两人分开、删了什么 / 什么时候 / 怎么删的 / 还剩几天、号码打码、书架在姐姐这边');
}

// ② 还原轻量记忆：放回去、不覆盖、报出来、留下没放回去的、期限不重新计时
{
  const w = world();
  const key = 'group:456';
  w.recycle.put({ action: 'clear', key, category: 'all', removed: {
    activeTopics: [{ text: '周末去爬山', at: 1 }, { text: '新出的游戏', at: 2 }],
    pendingThoughts: [{ text: '想问阿明辣不辣', at: 3 }],
    memberImpressions: { 'group:456': { 老王: { traits: ['爱下棋'] } }, 'private:123': { 小红: { traits: ['画画'] }, 阿明: { traits: ['私聊里聊过'] } } }
  } });
  const {id} = w.bin.list('fish').items[0];
  const at0 = readRecycle(w.dir, id).at;

  // 先让原位置有一份同名的：话题「新出的游戏」、阿明的印象
  w.social.getState(key).activeTopics.push({ text: '新出的游戏', at: 99 });
  w.social.getState('private:123').memberImpressions = { 阿明: { traits: ['现在的印象，不能被盖掉'] } };
  w.clock.t += 5 * DAY;

  const wrongWho = await w.bin.restore({ who: 'sister', id });
  assert.equal(wrongWho[0], 400, '不是这个人的');
  const [status, out] = await w.bin.restore({ who: 'fish', id });
  assert.equal(status, 200, JSON.stringify(out));
  assert.equal(out.ok, true);
  assert.equal(out.restored, 4, '话题 1 + 想说的话 1 + 印象 2 放回去了');
  assert.equal(out.conflicts.length, 2, '同名的两条没覆盖，报出来');
  assert.deepEqual(out.conflicts.map((c) => c.type).sort(), ['印象', '话题']);
  assert.equal(out.kept, true, '没放回去的还留在回收站里');
  assert.match(out.message, /没有覆盖/);
  const g = w.social.getState(key);
  assert.deepEqual(texts(g.activeTopics), ['新出的游戏', '周末去爬山'], '话题：原来的那条没变，另一条放回来了');
  assert.equal(g.activeTopics[0].at, 99, '同名话题没被覆盖');
  assert.deepEqual(texts(g.pendingThoughts), ['想问阿明辣不辣']);
  assert.deepEqual(g.memberImpressions.老王.traits, ['爱下棋']);
  const p = w.social.getState('private:123');
  assert.deepEqual(p.memberImpressions.阿明.traits, ['现在的印象，不能被盖掉'], '同名印象不覆盖');
  assert.deepEqual(p.memberImpressions.小红.traits, ['画画']);
  assert.ok(w.saves.n >= 1, '放回去之后存了盘');

  // 回收站里只剩没放回去的两条，存的时刻没变（不重新计 30 天）
  const left = readRecycle(w.dir, id);
  assert.deepEqual(texts(left.removed.activeTopics), ['新出的游戏']);
  assert.deepEqual(left.removed.memberImpressions['private:123'].阿明.traits, ['私聊里聊过']);
  assert.equal(left.removed.pendingThoughts, undefined);
  assert.deepEqual(left.counts, { activeTopics: 1, pendingThoughts: 0, memberImpressions: 1 });
  assert.equal(left.at, at0);
  assert.equal(w.bin.list('fish').items[0].daysLeft, 25);

  // 再还原一次：全是同名，一条都放不回去 → 409，什么也没覆盖
  const savesBefore = w.saves.n;
  const [s2, o2] = await w.bin.restore({ who: 'fish', id });
  assert.equal(s2, 409);
  assert.equal(o2.ok, false);
  assert.equal(o2.restored, 0);
  assert.match(o2.error, /没有覆盖/);
  assert.equal(w.saves.n, savesBefore, '什么也没放回去就不存盘');
  assert.deepEqual(w.social.getState('private:123').memberImpressions.阿明.traits, ['现在的印象，不能被盖掉']);

  // 把原来的同名删掉再还原：这回全放回去了，整份从回收站拿掉
  w.social.getState(key).activeTopics = [];
  delete w.social.getState('private:123').memberImpressions.阿明;
  const [s3, o3] = await w.bin.restore({ who: 'fish', id });
  assert.equal(s3, 200);
  assert.equal(o3.kept, false);
  assert.equal(fs.existsSync(path.join(w.dir, id)), false, '放完了，这一份就没有了');
  assert.deepEqual(w.social.getState('private:123').memberImpressions.阿明.traits, ['私聊里聊过']);
  assert.equal((await w.bin.restore({ who: 'fish', id }))[0], 404, '已经没有了');
  assert.equal((await w.bin.restore({ who: 'fish', id: '../../config.json' }))[0], 400, 'id 只认回收站自己的文件名');

  // 会话 key 失效（getState 抛错）：不抛出去，留在回收站
  w.recycle.put({ action: 'remove', key: 'bad', category: 'activeTopic', removed: { activeTopics: [{ text: '会话没了' }] } });
  const badId = w.bin.list('fish').items.find((i) => i.where === 'bad').id;
  const [s4, o4] = await w.bin.restore({ who: 'fish', id: badId });
  assert.equal(s4, 409);
  assert.match(o4.conflicts[0].reason, /找不到/);
  assert.ok(readRecycle(w.dir, badId), '还在');

  // 纯逻辑：没有的内容不报错
  assert.deepEqual(restoreSocialInto(w.social, { key, removed: {} }).restored, { activeTopics: 0, pendingThoughts: 0, memberImpressions: 0 });
  assert.equal(updateRecycle(w.dir, 'x.json', {}), null);
  ok('还原记忆：放回去、同名的不覆盖并报出来、没放回去的留在回收站且期限不重算、全放回去才整份拿掉、坏的会话不抛错');
}

// ③ 还原梗：放回本子（次数、强度保留）；原位置已有同名的梗不覆盖；两人的梗各回各的本子
{
  const w = world();
  const fishBook = w.memes.fish;
  fishBook.learn(TING);
  fishBook.noteUse?.('听雨的声音', 'private:1');
  const before = fishBook.list()[0];
  fishBook.forget('听雨的声音');
  assert.equal(fishBook.list().length, 0);
  const {id} = w.bin.list('fish').items[0];
  const [s, o] = await w.bin.restore({ who: 'fish', id });
  assert.equal(s, 200, JSON.stringify(o));
  assert.equal(o.restored, 1);
  assert.equal(o.kept, false);
  const back = fishBook.list();
  assert.equal(back.length, 1);
  assert.equal(back[0].id, before.id, '原样放回，id 不变');
  assert.equal(back[0].next, '一点点清晰');
  assert.equal(back[0].learnedAt, before.learnedAt, '学会的时刻保留');
  assert.equal(fishBook.peek('听雨的声音')?.trigger ?? '听雨的声音', '听雨的声音');
  assert.equal(w.bin.list('fish').total, 0);

  // 同名已经有了（划掉后又重新学了一个）：不覆盖
  fishBook.forget('听雨的声音');
  fishBook.learn({ ...TING, meaning: '重新学的，不能被旧的盖掉' });
  const id2 = w.bin.list('fish').items[0].id;
  const [s2, o2] = await w.bin.restore({ who: 'fish', id: id2 });
  assert.equal(s2, 409);
  assert.equal(o2.restored, 0);
  assert.equal(o2.conflicts[0].type, '梗');
  assert.match(o2.conflicts[0].reason, /已经有同名/);
  assert.equal(fishBook.list().length, 1);
  assert.equal(fishBook.list()[0].meaning, '重新学的，不能被旧的盖掉');
  assert.ok(readRecycle(w.dir, id2), '还在回收站里');

  // 姐姐的梗：放回姐姐的本子，小鲸鱼那边点不了
  const sisterBook = w.memes.sister;
  sisterBook.learn({ trigger: '姐姐的梗', meaning: '编的', source: '编的' });
  sisterBook.forget('姐姐的梗');
  const sid = w.bin.list('sister').items[0].id;
  assert.equal((await w.bin.restore({ who: 'fish', id: sid }))[0], 400);
  const [s3] = await w.bin.restore({ who: 'sister', id: sid });
  assert.equal(s3, 200);
  assert.equal(sisterBook.list()[0].trigger, '姐姐的梗');
  assert.equal(fishBook.list().some((e) => e.trigger === '姐姐的梗'), false, '没有串到别人的本子');
  // 本子没接上
  const bare = createRecycleBin({ dir: w.dir, memes: {}, now: () => w.clock.t });
  assert.equal((await bare.restore({ who: 'fish', id: id2 }))[0], 503);
  ok('还原梗：原样放回（id、学会的时刻保留）、同名的不覆盖并报出来、两人各回各的本子');
}

// ④ 还原书架：走核心的 restore；书架上已有同名的书不覆盖；只有姐姐这边
{
  const w = world();
  w.shelfBooks.push({ id: 'b-aaaaaaaaaa', title: '小书', author: '甲', chars: 100, category: '', removedBy: 'sister', removedAt: T0 - DAY, bookmarks: 0 }, { id: 'b-bbbbbbbbbb', title: '撞车的书', author: '', chars: 100, category: '', removedBy: 'owner', removedAt: T0 - DAY, bookmarks: 0 });
  assert.equal((await w.bin.restore({ who: 'fish', id: 'shelf:b-aaaaaaaaaa' }))[0], 400, '书架在姐姐这边');
  const [s, o] = await w.bin.restore({ who: 'sister', id: 'shelf:b-aaaaaaaaaa' });
  assert.equal(s, 200, JSON.stringify(o));
  assert.match(o.message, /《小书》放回书架了/);
  assert.deepEqual(w.shelfCalls.restore, ['b-aaaaaaaaaa']);
  const [s2, o2] = await w.bin.restore({ who: 'sister', id: 'shelf:b-bbbbbbbbbb' });
  assert.equal(s2, 409);
  assert.equal(o2.ok, false);
  assert.equal(o2.conflicts[0].type, '书');
  assert.equal(w.shelfBooks.length, 1, '撞车的书还在回收站');
  assert.equal((await createRecycleBin({ dir: w.dir, now: () => w.clock.t }).restore({ who: 'sister', id: 'shelf:b-aaaaaaaaaa' }))[0], 503);
  ok('还原书架：只在姐姐这边、走核心的还原、书架上已有同名的不覆盖');
}

// ⑤ 30 天自动清：超过的真删，没超过的留着；日志只有数量和类型
{
  const w = world();
  const secret = '绝密话题-不能进日志';
  const put = (label, key = 'group:456', ageDays) => { w.clock.t = T0 - ageDays * DAY;

 return w.recycle.put({ action: 'remove', key, category: 'activeTopic', removed: key.startsWith('meme:') ? { memes: [{ trigger: `${label}${secret}`, id: 'm00000001' }] } : { activeTopics: [{ text: `${label}${secret}` }] } }); };

  const old1 = put('旧1', 'group:456', 40);
  const old2 = put('旧2', 'meme:sister', 31);
  const edge = put('边缘', 'group:456', 29);
  const fresh = put('新', 'group:456', 1);
  w.shelfBooks.push({ id: 'b-oldoldold1', title: '过期的书', author: '', chars: 1, category: '', removedBy: 'sister', removedAt: T0 - 35 * DAY, bookmarks: 0 }, { id: 'b-newnewnew1', title: '没过期的书', author: '', chars: 1, category: '', removedBy: 'sister', removedAt: T0 - 5 * DAY, bookmarks: 0 });
  w.clock.t = T0;
  const r = await w.bin.purge();
  assert.equal(RECYCLE_DAYS, 30);
  assert.equal(r.ok, true);
  assert.equal(r.removed, 3, '两份记忆 / 梗 + 一本书');
  assert.deepEqual(r.byType, { memory: 1, meme: 1, book: 1 });
  const left = fs.readdirSync(w.dir).filter((n) => n.endsWith('.json')).sort();
  assert.deepEqual(left, [edge.file, fresh.file].sort(), '29 天和 1 天的留着');
  assert.equal(fs.existsSync(path.join(w.dir, old1.file)) || fs.existsSync(path.join(w.dir, old2.file)), false);
  assert.deepEqual(w.shelfCalls.purge, [30]);
  assert.deepEqual(w.shelfBooks.map((b) => b.id), ['b-newnewnew1']);
  assert.equal(w.logs.length, 1);
  assert.match(w.logs[0], /每日清理/);
  assert.match(w.logs[0], /记忆 1 份，梗 1 份，书 1 本/);
  assert.ok(!w.logs.join('\n').includes(secret) && !w.logs.join('\n').includes('过期的书'), '日志只记数量和类型，不记内容');
  // 再清一次：没有到期的
  const r2 = await w.bin.purge();
  assert.equal(r2.removed, 0);
  assert.match(w.logs[1], /记忆 0 份，梗 0 份，书 0 本/);
  // purgeExpired 单独：刚好 30 天不删，坏文件按修改时间算
  const d = path.join(tmp(), 'r');
  const rc = createMemoryRecycle({ dir: d, now: () => T0 });
  const exact = rc.put({ action: 'remove', key: 'k', category: 'activeTopic', removed: { activeTopics: [{ text: 'a' }] } });
  assert.equal(purgeExpired(d, { now: T0 + 30 * DAY }).removed, 0, '刚好 30 天还留着');
  assert.equal(purgeExpired(d, { now: T0 + 30 * DAY + 1 }).removed, 1, '多一毫秒就删');
  assert.equal(fs.existsSync(path.join(d, exact.file)), false);
  fs.writeFileSync(path.join(d, '20260101-000000-000.json'), '{坏了');
  assert.equal(purgeExpired(d, { now: Date.now() }).removed, 0, '坏文件修改时间是刚刚，不删');
  assert.equal(purgeExpired(d, { now: Date.now() + 31 * DAY }).removed, 1, '坏文件到期也删');
  // 书架那边问不到：记一笔，下次再清，不抛
  const w2 = world();
  w2.shelf.purge = async () => { throw new Error('python 不在'); };

  const r3 = await w2.bin.purge();
  assert.equal(r3.shelfOk, false);
  assert.match(w2.logs[0], /书架那边没问成/);
  ok('30 天自动清：超过的真删、刚好 30 天留着、书架一起清、日志只有数量和类型、书架问不到不抛');
}

// ⑥ 真的核心（python，临时数据目录）：purge-trash 真删记录和正文；列出 / 还原走真的命令行
{
  const repo = path.resolve(ROOT, '..', 'digital-life-library');
  let py = '';

  try { execFileSync('python', ['--version'], { stdio: 'pipe' }); py = 'python'; } catch { py = ''; }

  if (!py || !fs.existsSync(path.join(repo, 'dlolib', 'shelf.py'))) {
    console.log(String.raw`⚠️ 跳过：没有 python 或没有核心仓库 E:\digital-life-library`);
  } else {
    const home = path.join(tmp(), 'lib');
    const env = { ...process.env, PYTHONPATH: repo, PYTHONUTF8: '1', PYTHONIOENCODING: 'utf-8' };
    const cli = (...a) => JSON.parse(execFileSync(py, ['-X', 'utf8', '-m', 'dlolib', '--home', home, '--json', ...a], { env, encoding: 'utf8' }));
    const txt = path.join(tmp(), '书.txt');
    fs.writeFileSync(txt, '这是一本编的书。\n\n'.repeat(120));
    assert.equal(cli('shelf', 'add', txt, '--title', '小书', '--author', '甲', '--rights', 'user-owned', '--by', 'owner').ok, true);
    assert.equal(cli('shelf', 'remove', '小书', '--by', 'sister').ok, true);
    const shelf = createShelfTrash({ dataHome: home, repo });
    const listed = shelf.list();
    assert.equal(listed.length, 1);
    assert.equal(listed[0].title, '小书');
    assert.equal(listed[0].removedBy, 'sister');
    assert.ok(listed[0].removedAt > Date.now() - 60e3);
    const w = world({ withShelf: false });
    const bin = createRecycleBin({ dir: w.dir, shelf, now: () => Date.now() });
    const item = bin.list('sister').items[0];
    assert.equal(item.kind, 'shelf');
    assert.equal(item.daysLeft, 30);
    // 还原（真命令行）→ 书架上有了；再拿下来
    const [s, o] = await bin.restore({ who: 'sister', id: item.id });
    assert.equal(s, 200, JSON.stringify(o));
    assert.equal(cli('shelf', 'list').length, 1);
    assert.equal(shelf.list().length, 0);
    // 书架上已经有同名的（重新收了一本同名的，核心不让重复）→ 先拿下来、再试着把另一本还原：核心拒绝，页面报出来
    assert.equal(cli('shelf', 'remove', '小书', '--by', 'sister').ok, true);
    assert.equal(cli('shelf', 'add', txt, '--title', '小书', '--author', '甲', '--rights', 'user-owned', '--by', 'owner').ok, false, '核心：回收站里有同名的就不让重新收');
    // 把回收站里的记录改成 40 天前 → 清理真删记录和正文
    const trashFile = path.join(home, 'shelf', 'trash.json');
    const trash = JSON.parse(fs.readFileSync(trashFile, 'utf8'));
    const bookId = trash.books[0].id;
    trash.books[0].removedAt = new Date(Date.now() - 40 * DAY).toISOString().replace(/\.\d+Z$/, 'Z');
    fs.writeFileSync(trashFile, JSON.stringify(trash));
    assert.ok(fs.existsSync(path.join(home, 'shelf', 'trash', `${bookId}.txt`)));
    const logs = [];
    const bin2 = createRecycleBin({ dir: w.dir, shelf, now: () => Date.now(), log: (m) => logs.push(m) });
    const pr = await bin2.purge();
    assert.equal(pr.byType.book, 1);
    assert.deepEqual(JSON.parse(fs.readFileSync(trashFile, 'utf8')).books, [], '记录真删了');
    assert.equal(fs.existsSync(path.join(home, 'shelf', 'trash', `${bookId}.txt`)), false, '正文真删了');
    assert.ok(!logs.join('').includes('小书'), '日志没有书名');
    // 命令行起不来：purge 不抛，shelfOk=false
    const broken = createRecycleBin({ dir: w.dir, shelf: createShelfTrash({ dataHome: home, repo, python: path.join(home, '不存在的python') }), now: () => Date.now() });
    assert.equal((await broken.purge()).shelfOk, false);
    ok('真的核心：shelf purge-trash 真删记录和正文、列出 / 还原走真命令行、命令行起不来不抛');
  }
}

// ⑦ 备份：只带 30 天内的、过一遍现有的脱敏和扫描（号码换代号、扫描干净）
{
  const memDir = path.join(tmp(), 'memory-recycle');
  let now = T0 - 40 * DAY;
  const rec = createMemoryRecycle({ dir: memDir, now: () => now });
  rec.put({ action: 'remove', key: 'group:111222333', category: 'activeTopic', removed: { activeTopics: [{ text: '四十天前的话题，不该进备份' }] } });
  now = T0 - 10 * DAY;
  rec.put({ action: 'clear', key: 'group:987654321', category: 'all', removed: { activeTopics: [{ text: '十天前的话题，群里 987654321 的人说的，联系 123456789' }], memberImpressions: { 'group:987654321': { 阿明: { traits: ['爱吃辣'] } }, 'private:123456789': { 小红: { traits: ['画画'] } } } } });
  now = T0 - DAY;
  rec.put({ action: 'remove', key: 'meme:sister', category: '梗本', removed: { memes: [{ id: 'm00000001', trigger: '姐姐的梗', meaning: '编的' }] } });
  const libHome = path.join(tmp(), 'lib');
  fs.mkdirSync(path.join(libHome, 'shelf'), { recursive: true });
  const iso = (ms) => new Date(ms).toISOString().replace(/\.\d+Z$/, 'Z');
  fs.writeFileSync(path.join(libHome, 'shelf', 'trash.json'), JSON.stringify({ books: [
    { id: 'b-old0000001', title: '四十天前拿下的书', removedAt: iso(T0 - 40 * DAY), removedBy: 'sister', bookmarks: [] },
    { id: 'b-new0000001', title: '昨天拿下的书', removedAt: iso(T0 - DAY), removedBy: 'sister', bookmarks: [{ note: '好看，QQ 123456789 推荐的' }], progress: { sister: 12 } }
  ] }));

  const outRoot = tmp();
  const outDir = path.join(outRoot, '状态');
  assert.equal(exportRecycleForBackup({ memoryDir: memDir, libraryHome: libHome, outDir, now: T0 }), 3, '两份记忆 / 梗 + 书架一个文件');
  const exported = fs.readdirSync(path.join(outDir, 'memory-recycle')).sort();
  assert.equal(exported.length, 2, '40 天前的没带');
  const shelfOut = JSON.parse(fs.readFileSync(path.join(outDir, '书架回收站.json'), 'utf8'));
  assert.deepEqual(shelfOut.books.map((b) => b.title), ['昨天拿下的书'], '书架也只带 30 天内的');
  assert.equal(exportRecycleForBackup({ memoryDir: path.join(outRoot, '没有'), outDir: path.join(outRoot, 'x'), now: T0 }), 0, '没有回收站就什么也不带');

  // 借备份脚本自己的脱敏和扫描（import 时不跑备份：BACKUP_HER_NO_MAIN=1；输出目录指到临时目录）
  const oldArgv = process.argv;
  process.env.BACKUP_HER_NO_MAIN = '1';
  process.argv = [oldArgv[0], oldArgv[1], '--out', outRoot];
  const backup = await import('./backup-her.mjs');
  process.argv = oldArgv;
  assert.equal(path.resolve(backup.BACKUP_OUT), path.resolve(outRoot));
  const aliases = new Map([['987654321', '群#1'], ['123456789', 'QQ#1'], ['111222333', '群#2']]);
  const before = fs.readFileSync(path.join(outDir, 'memory-recycle', exported.find((n) => readRecycle(path.join(outDir, 'memory-recycle'), n)?.key === 'group:987654321')), 'utf8');
  assert.ok(before.includes('987654321') && before.includes('123456789'), '脱敏前确实带着号码');
  assert.ok(backup.scan(aliases).length > 0, '没脱敏的话扫描会报残留号码');
  backup.redactTree(outRoot, aliases);
  backup.redactNames(outRoot, aliases);
  assert.deepEqual(backup.scan(aliases), [], '脱敏之后扫描干净');
  const all = [];
  (function walk(d) { for (const n of fs.readdirSync(d)) { const p = path.join(d, n);

 if (fs.statSync(p).isDirectory()) walk(p); else all.push(p); } })(outRoot);

  for (const f of all) { const t = fs.readFileSync(f, 'utf8'); assert.ok(!/987654321|123456789|111222333/.test(t), `${path.relative(outRoot, f)} 里没有号码了`); }

  const clearFile = exported.map((n) => path.join(outDir, 'memory-recycle', n)).find((f) => JSON.parse(fs.readFileSync(f, 'utf8')).action === 'clear');
  const redacted = JSON.parse(fs.readFileSync(clearFile, 'utf8'));
  assert.equal(redacted.key, 'group:群#1', '会话 key 里的号码换成代号');
  assert.ok(redacted.removed.activeTopics[0].text.includes('十天前的话题') && redacted.removed.activeTopics[0].text.includes('QQ#1'), '原话保留、号码换代号');
  assert.deepEqual(Object.keys(redacted.removed.memberImpressions).sort(), ['group:群#1', 'private:QQ#1'], '印象表的会话 key 也换了');
  assert.deepEqual(redacted.removed.memberImpressions['group:群#1'].阿明.traits, ['爱吃辣'], '印象内容原样');
  ok('备份：只带 30 天内的记忆 / 梗 / 书架记录，放在 状态/memory-recycle 和 状态/书架回收站.json，过脱敏（号码换代号）和扫描都干净');
}

// ⑧ 网页接口：没令牌 403（读和写都一样）；还原要 confirm:true；没接回收站 503
{
  const w = world();
  w.recycle.put({ action: 'remove', key: 'group:456', category: 'activeTopic', removed: { activeTopics: [{ text: '周末去爬山' }] } });
  const {id} = w.bin.list('fish').items[0];
  const make = (recycle) => createDaughtersConsole({ data: {}, live: null, publicDir: '', isAuthed: (req) => req.headers['x-console-token'] === 'tok', fish: {}, recycle });
  const call = async (c, method, pathname, { token = '', body = {} } = {}) => {
    let status = 200; let out = null;
    const handled = await c.handle({ req: { method, headers: token ? { 'x-console-token': token } : {} }, res: {}, url: new URL(`http://127.0.0.1${pathname}`), sendJson: (o, s = 200) => { status = s; out = o; }, readBody: async () => body });

    return { handled, status, out };
  };

  const c = make(w.bin);

  for (const [m, p, b] of [['GET', '/api/daughters/recycle?who=fish'], ['GET', '/api/daughters/recycle?who=sister'], ['POST', '/api/daughters/recycle-restore', { who: 'fish', id, confirm: true }]]) {
    const r = await call(c, m, p, { body: b });
    assert.equal(r.handled, true);
    assert.equal(r.status, 403, `${m} ${p} 没令牌要 403`);
    const bad = await call(c, m, p, { token: 'wrong', body: b });
    assert.equal(bad.status, 403, '令牌不对也是 403');
  }

  assert.equal(fs.existsSync(path.join(w.dir, id)), true, '没令牌的还原请求什么也没动');
  const list = await call(c, 'GET', '/api/daughters/recycle?who=fish', { token: 'tok' });
  assert.equal(list.status, 200);
  assert.equal(list.out.ok, true);
  assert.equal(list.out.items.length, 1);
  assert.equal((await call(c, 'GET', '/api/daughters/recycle?who=nobody', { token: 'tok' })).status, 400);
  assert.equal((await call(c, 'GET', '/api/daughters/recycle', { token: 'tok' })).status, 400);
  assert.equal((await call(c, 'POST', '/api/daughters/recycle', { token: 'tok' })).status, 405);
  assert.equal((await call(c, 'GET', '/api/daughters/recycle-restore', { token: 'tok' })).status, 405);
  const noConfirm = await call(c, 'POST', '/api/daughters/recycle-restore', { token: 'tok', body: { who: 'fish', id } });
  assert.equal(noConfirm.status, 400);
  assert.match(noConfirm.out.error, /confirm:true/);
  assert.equal((await call(c, 'POST', '/api/daughters/recycle-restore', { token: 'tok', body: { who: 'fish', id, confirm: 'true' } })).status, 400, 'confirm 要是布尔 true');
  assert.equal(w.social.getState('group:456').activeTopics.length, 0, '没确认的没有还原');
  const done = await call(c, 'POST', '/api/daughters/recycle-restore', { token: 'tok', body: { who: 'fish', id, confirm: true } });
  assert.equal(done.status, 200, JSON.stringify(done.out));
  assert.deepEqual(texts(w.social.getState('group:456').activeTopics), ['周末去爬山']);
  const conflict = await call(c, 'POST', '/api/daughters/recycle-restore', { token: 'tok', body: { who: 'fish', id, confirm: true } });
  assert.equal(conflict.status, 404, '已经还原过了');
  const none = make(null);
  assert.equal((await call(none, 'POST', '/api/daughters/recycle-restore', { token: 'tok', body: { who: 'fish', id, confirm: true } })).status, 503);
  assert.equal((await call(none, 'GET', '/api/daughters/recycle?who=fish', { token: 'tok' })).out.ok, false);
  ok('网页接口：没令牌 / 令牌不对 403（读写一样）、who 校验、还原要 confirm:true、已还原的 404、没接回收站不抛');
}

// ⑨ 页面和源码：页面有回收站这一块、写操作带 confirm、接口有闸门；这些字眼不进她们的说明
{
  const html = fs.readFileSync(path.join(ROOT, 'public', 'daughters.html'), 'utf8');

  for (const s of ['row-recycle', '/api/daughters/recycle-restore', '/api/daughters/recycle?who=', '还剩', '自动清', '还原', 'confirm: true']) assert.ok(html.includes(s), `页面里有「${s}」`);

  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML/.test(html), '不拼 HTML');
  const forbid = /\/api\/daughters\/recycle|recycle-restore|row-recycle/;

  for (const rel of ['src/mcp-snowluma-safe.js', 'src/mcp-web-search-safe.js', 'sister/qq-mcp.mjs', 'sister/persona.md', 'workspace/工具集.md', 'roles/DeepSeek小鲸鱼QQ群友主人的小女友版.md']) {
    assert.ok(!forbid.test(fs.readFileSync(path.join(ROOT, rel), 'utf8')), `${rel} 里没有回收站页面的字眼`);
  }

  const bridge = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  assert.match(bridge, /maybeRunDailyRecyclePurgeV2/, '桥接里挂了每天一次的清理');
  assert.match(bridge, /recycle: recycleBin/, '桥接把回收站递给了网页路由');
  const backupSrc = fs.readFileSync(path.join(ROOT, 'scripts', 'backup-her.mjs'), 'utf8');
  assert.match(backupSrc, /exportRecycleForBackup/, '备份脚本带上回收站');
  ok('页面和源码：回收站这一块、写操作带确认、桥接挂了每天清理、备份带上回收站，字眼不在给她们的说明里');
}

// ⑩ 端到端（审计台里的真桥接，临时 ROOT）：她清空记忆 → 回收站里看得到 → 还原 → 记忆回来；梗划掉再还原
{
  const h = await bridgeHarness();
  const server = h.startConsoleServer();

  try {
    if (!server.listening) await new Promise((resolve) => { server.once('listening', resolve); });

    const {port} = server.address();
    const call = (method, p, body, token = 'fixture-console-token') => new Promise((resolve, reject) => {
      const req = http.request({ host: '127.0.0.1', port, path: p, method, headers: { 'content-type': 'application/json', ...(token ? { 'x-console-token': token } : {}) } }, (res) => {
        let data = '';
        res.on('data', (c) => { data += c; });
        res.on('end', () => { try { resolve({ status: res.statusCode, body: JSON.parse(data) }); } catch { resolve({ status: res.statusCode, body: data }); } });
      });
      req.on('error', reject);
      req.setTimeout(5000, () => req.destroy(new Error('request hung')));
      req.end(body ? JSON.stringify(body) : undefined);
    });
    const g = h.getSocialV2State('group:456');
    g.activeTopics = [{ text: '周末去爬山', at: 1 }];
    g.pendingThoughts = [{ text: '想问阿明辣不辣', at: 3 }];
    g.memberImpressions = { 阿明: { traits: ['爱吃辣'] } };
    const clr = await call('POST', '/api/socialV2/memory-clear', { key: 'group:456' });
    assert.equal(clr.body.recycled, true, JSON.stringify(clr.body));
    assert.equal(g.activeTopics.length, 0);

    // 网页接口（真的路由 + 真的桥接令牌闸门）
    const noTok = await call('GET', '/api/daughters/recycle?who=fish', null, '');
    assert.ok([401, 403].includes(noTok.status), `没令牌被拦：${noTok.status}`);
    const list = await call('GET', '/api/daughters/recycle?who=fish');
    assert.equal(list.status, 200, JSON.stringify(list.body));
    assert.equal(list.body.items.length, 1);
    assert.match(list.body.items[0].how, /清空了记忆/);
    assert.equal((await call('GET', '/api/daughters/recycle?who=sister')).body.items.filter((i) => i.kind !== 'shelf').length, 0, '姐姐那边没有');
    const {id} = list.body.items[0];
    const noConfirm = await call('POST', '/api/daughters/recycle-restore', { who: 'fish', id });
    assert.equal(noConfirm.status, 400);
    assert.equal(g.activeTopics.length, 0);
    const done = await call('POST', '/api/daughters/recycle-restore', { who: 'fish', id, confirm: true });
    assert.equal(done.status, 200, JSON.stringify(done.body));
    assert.equal(done.body.restored, 3);
    assert.deepEqual(texts(g.activeTopics), ['周末去爬山']);
    assert.deepEqual(texts(g.pendingThoughts), ['想问阿明辣不辣']);
    assert.deepEqual([...g.memberImpressions.阿明.traits], ['爱吃辣']);
    assert.equal(h.recycleBin.list('fish').total, 0, '还原完回收站里没有了');

    // 梗：小鲸鱼的梗本划掉再还原
    h.fishMemeBook.learn(TING);
    h.fishMemeBook.forget('听雨的声音');
    assert.equal(h.fishMemeBook.list().length, 0);
    const ml = await call('GET', '/api/daughters/recycle?who=fish');
    assert.equal(ml.body.items[0].kind, 'meme');
    const mr = await call('POST', '/api/daughters/recycle-restore', { who: 'fish', id: ml.body.items[0].id, confirm: true });
    assert.equal(mr.status, 200, JSON.stringify(mr.body));
    assert.equal(h.fishMemeBook.list()[0].trigger, '听雨的声音');

    // 清理：每天一次的函数在 recycleBin.purge，没到期的不动
    const keep = await h.recycleBin.purge();
    assert.equal(keep.removed, 0);
    ok('端到端（审计台）：清空记忆 → 网页接口看得到 → 还原回来；梗划掉再还原；没令牌被拦、没 confirm 不动；清理不动没到期的');
  } finally {
    await new Promise((resolve) => { server.close(resolve); });
    await h.close();
  }
}

for (const d of tmpDirs) fs.rmSync(d, { recursive: true, force: true });

console.log(`\n回收站：${passed} 组全部通过`);
