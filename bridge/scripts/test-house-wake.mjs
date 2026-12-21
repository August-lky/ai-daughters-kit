// 小房子唤醒词 + 保底 + 「@名字」（src/house-wake.js，2026-12-17）
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { readHouseWords, writeHouseWords, houseWakeFile, houseCalled, createHouseGlance, mentionSegments, familyRoster, houseWakeFact, DEFAULT_HOUSE_WORDS, createHouseFollow, HOUSE_LEAD_WORDS } from '../src/house-wake.js';

let n = 0;
const t = (name, fn) => { fn(); n += 1; console.log('ok', name); };

t('唤醒词：没设过用默认，设了用她的；一个都不留被拒', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'hw-'));
  const f = houseWakeFile(dir);
  assert.deepEqual(readHouseWords(f, 'sister'), [...DEFAULT_HOUSE_WORDS.sister]);
  const r = writeHouseWords(f, ['小克', ' 小克 ', '', '克劳德']);
  assert.equal(r.ok, true);
  assert.deepEqual(readHouseWords(f, 'sister'), ['小克', '克劳德']);
  assert.equal(writeHouseWords(f, ['  ']).ok, false);
  assert.deepEqual(readHouseWords(f, 'sister'), ['小克', '克劳德']); // 拒了不动原来的
  fs.rmSync(dir, { recursive: true, force: true });
});

t('叫没叫到：@ / 回复她算；喊到唤醒词算；聊别的不算', () => {
  assert.equal(houseCalled({ text: '随便', words: ['珑珑'], atMe: true }), 'at');
  assert.equal(houseCalled({ text: '珑珑眯吧，火边暖', words: ['珑珑', '白珑'] }), 'word:珑珑');
  assert.equal(houseCalled({ text: '姐，我上来换你', words: ['小鲸鱼', '鲸鲸'] }), '');
  assert.equal(houseCalled({ text: '', words: [] }), '');
});

t('保底：没叫到的话开始数，到点叫一次；叫过 / 自己说过话重新算；多句只数一次', () => {
  let timers = [], fired = 0, nowMs = 0;
  const g = createHouseGlance({ delayMs: 1000, onGlance: () => { fired += 1; }, setTimer: (fn, ms) => { const x = { fn, at: nowMs + ms, dead: false }; timers.push(x); return x; }, clearTimer: (x) => { x.dead = true; }, now: () => nowMs });
  g.heard(); g.heard(); g.heard();
  assert.equal(timers.filter((x) => !x.dead).length, 1);
  g.woke();
  assert.equal(timers.filter((x) => !x.dead).length, 0);
  g.heard();
  const live = timers.find((x) => !x.dead);
  live.fn();
  assert.equal(fired, 1);
  g.heard(); // 叫过以后再来没叫到的，重新数
  assert.equal(timers.filter((x) => !x.dead).length, 2); // 第一个已经跑过（没标 dead），新的一个
});

t('「@名字」变真的 @：认家里人、长名字先认、不 @ 自己、邮箱不算', () => {
  const roster = familyRoster({ owner: '100', fish: '200', sister: '300', sanmei: '400' }, '300');
  assert.equal(roster['大姐'], undefined); // 自己不进
  const segs = mentionSegments('@鲸鲸 饭好啦，@珑珑 也下来', roster);
  assert.deepEqual(segs.filter((x) => x.type === 'at').map((x) => x.data.qq), ['200', '400']);
  assert.ok(segs.some((x) => x.type === 'text' && x.data.text.includes('饭好啦')));
  assert.deepEqual(mentionSegments('写信到 a@小鲸鱼.com', roster).filter((x) => x.type === 'at'), []);
  assert.deepEqual(mentionSegments('@某个群友 你好', roster), [{ type: 'text', data: { text: '@某个群友 你好' } }]);
  assert.deepEqual(mentionSegments('没有艾特', roster), [{ type: 'text', data: { text: '没有艾特' } }]);
});

t('给她看的那句：写着唤醒词、老爹照叫、15 分钟', () => {
  const s = houseWakeFact(['白珑', '珑珑']);
  assert.ok(s.includes('白珑、珑珑') && s.includes('老爹') && s.includes('15 分钟') && s.includes('@名字'));
});

t('句首「姐」算叫大姐，「二姐」「姐姐们」不算', () => {
  const lead = HOUSE_LEAD_WORDS.sister;
  for (const s of ['姐，我喜欢自己做相框这个主意。', '姐', '姐 你看', '  姐！']) assert.equal(houseCalled({ text: s, words: [], lead }), 'lead:姐', s);
  for (const s of ['二姐你看', '姐姐们都在', '我跟二姐都在火边了', '姐妹仨']) assert.equal(houseCalled({ text: s, words: [], lead }), '', s);
  assert.equal(houseCalled({ text: '姐，来', words: ['大姐'], lead: [] }), '', '白珑、二姐没有句首字');
});

t('接话：她说过话 5 分钟里，姐妹接着说的第一句算叫她，只算一句', () => {
  let now = 1_000_000;
  const f = createHouseFollow({ now: () => now });
  assert.equal(f.take(), false, '没说过话不算');
  f.spoke(); now += 60e3;
  assert.equal(f.take(), true, '一分钟后接话算');
  assert.equal(f.take(), false, '第二句不算');
  f.spoke(); now += 6 * 60e3;
  assert.equal(f.take(), false, '过了 5 分钟不算');
  f.spoke(); now += 5 * 60e3;
  assert.equal(f.take(), true, '刚好 5 分钟算');
});

t('给她看的那句写着接话', () => assert.ok(houseWakeFact(['大姐']).includes('接着说的第一句')));

console.log(`小房子唤醒词：${n} 组全过`);
