// 印象（src/impressions.js）：十一档（2026-11-01 老大：到厌恶、恨）、厌恶及以下才不叫醒、深的淡得慢、道歉不自动加分、
// 旧七档的记录按原意挪过来、豁免、在场的人才显示、两个进程共用文件。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createImpressions, apologizing, effectiveScore, migrateEntry, LEVELS, LEVEL_TEXT, IGNORE_AT } from '../src/impressions.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'imp-'));
const file = path.join(dir, 'impressions.json');
const T = 1_800_000_000_000;
const DAY = 86400e3;

// ① 十一档、到底、无视、豁免
{
  assert.equal(Object.keys(LEVELS).length, 11);
  assert.equal(LEVELS['-5'], '恨'); assert.equal(LEVELS['-4'], '厌恶'); assert.equal(LEVELS['5'], '很亲');
  assert.match(LEVEL_TEXT, /^-5 恨、-4 厌恶、-3 讨厌/);
  assert.equal(IGNORE_AT, -4);
  const im = createImpressions(file, { exempt: ['10100'] });
  assert.throws(() => im.update('abc', { delta: -1 }), /QQ 号/);
  im.update('10061', { delta: -3, note: '骂小鲸鱼是破AI', name: '群友521', now: T });
  assert.equal(im.scoreOf('10061', T), -3);
  assert.equal(im.ignored('10061', T), false, '讨厌还会被叫醒');
  im.update('10061', { delta: -9, note: '又来挑衅', now: T });
  assert.equal(im.scoreOf('10061', T), -5, '最多到 -5 恨');
  assert.equal(im.ignored('10061', T), true, '厌恶、恨就不叫醒');
  im.update('10100', { score: -5, now: T });
  assert.equal(im.ignored('10100', T), false, '老大永远不会被无视（印象照记）');
  im.update('111111111', { score: 4, note: '一起打音游', now: T });
  assert.equal(im.scoreOf('111111111', T), 4);
  ok('十一档：最多到恨；厌恶及以下才不叫醒；老大豁免');
}

// ② 慢慢淡：厌恶、恨三周一档，讨厌以内一周一档，最多回到一般；好印象不掉；道歉不自动加分
{
  const im = createImpressions(file);
  assert.equal(im.scoreOf('10061', T + 20 * DAY), -5, '恨三周才淡一档');
  assert.equal(im.scoreOf('10061', T + 21 * DAY), -4);
  assert.equal(im.scoreOf('10061', T + 42 * DAY), -3, '厌恶也是三周');
  assert.equal(im.ignored('10061', T + 42 * DAY), false, '淡到讨厌就又会叫醒');
  assert.equal(im.scoreOf('10061', T + 49 * DAY), -2, '讨厌以内一周一档');
  assert.equal(im.scoreOf('10061', T + 200 * DAY), 0, '最多回到一般');
  assert.equal(im.scoreOf('111111111', T + 200 * DAY), 4, '好印象不会自己掉');
  assert.equal(apologizing('对不起啊刚才说过分了'), true);
  assert.equal(im.scoreOf('10061', T + DAY), -5, '道歉这件事本身不改分——原不原谅她自己定');
  im.update('10061', { delta: 1, note: '（心里）他道歉了，有点心软', now: T + 21 * DAY });
  assert.equal(im.scoreOf('10061', T + 21 * DAY), -3, '她心里软了一档：从淡过的 -4 再 +1');
  assert.equal(effectiveScore(null), 0);
  ok('深的淡得慢；好印象不掉；道歉不自动加分，心软了才加');
}

// ③ 旧七档的记录按原意挪过来（只挪一次）
{
  const old = { '1': { score: -3, notes: [] }, '2': { score: -2 }, '3': { score: -1 }, '4': { score: 0 }, '5': { score: 1 }, '6': { score: 2 }, '7': { score: 3 } };
  const moved = Object.fromEntries(Object.entries(old).map(([k, v]) => { const x = { ...v }; migrateEntry(x); return [k, x.score]; }));
  assert.deepEqual(moved, { '1': -4, '2': -3, '3': -2, '4': 0, '5': 2, '6': 3, '7': 4 });
  const x = { score: -2 }; migrateEntry(x); migrateEntry(x);
  assert.equal(x.score, -3, '标了 v:2 不会再挪');
  const f2 = path.join(dir, 'old.json');
  fs.writeFileSync(f2, JSON.stringify({ '10267': { score: -2, name: '群友200', notes: [{ at: T, text: '骂我' }], updatedAt: T } }));
  const im = createImpressions(f2);
  assert.equal(im.scoreOf('10267', T), -3, '老「讨厌」(-2) 还是「讨厌」(-3)');
  assert.equal(JSON.parse(fs.readFileSync(f2, 'utf8'))['10267'].v, 2, '挪过的写回文件');
  ok('旧七档挪到十一档：懒得理→厌恶、讨厌→讨厌……只挪一次，写回文件');
}

// ④ 在场的人才显示
{
  const im = createImpressions(file);
  im.update('333333333', { score: -5, name: '阿某', note: '一直骂妹妹', now: T });
  const b = im.block(['10061', '111111111', '333333333', '999999999'], { now: T + 21 * DAY });
  assert.ok(b.includes('群友521（10061）：讨厌') && b.includes('有点心软'), b);
  assert.ok(/阿某（333333333）：厌恶（过了一阵，没那么气了）.*不想搭理他/.test(b), '恨淡成厌恶，照样不叫醒');
  assert.ok(b.includes('（111111111）：很喜欢'));
  assert.ok(!b.includes('999999999'), '没印象的人不写');
  assert.equal(im.block(['999999999']), '');
  ok('只显示在场、有印象的人；厌恶及以下注明不会叫醒');
}

// ⑤ 另一个进程改了文件，这边读得到
{
  const a = createImpressions(file);
  const b = createImpressions(file);
  a.get('111111111');
  b.update('222222222', { score: -1, note: '刷屏', now: T });
  assert.equal(a.scoreOf('222222222', T), -1, '别的进程写的能读到');
  ok('两个进程共用一个文件不打架');
}

fs.rmSync(dir, { recursive: true, force: true });
console.log(`全部通过：${passed} 组`);
