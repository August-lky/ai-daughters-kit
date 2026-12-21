// 2026-11-08 小房子里谁在想（src/house-turns.js）：等不等对方、交错时那句标注、文件读写。只用临时目录，不碰活的状态文件。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createHouseTurn, readHouseTurn, shouldYield, crossNote, houseTurnFile, HOUSE_TURN_STALE_MS, HOUSE_SENDING_MS, isSending, staleQuoteTarget, matchForm, overlapScore } from '../src/house-turns.js';

let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'house-turns-'));

{
  assert.equal(houseTurnFile('R', 'sister'), path.join('R', 'sister', 'state', 'house-turn-sister.json'));
  assert.equal(houseTurnFile('R', 'fish'), path.join('R', 'state', 'house-turn-fish.json'));
  ok('文件位置：姐姐在 sister/state，妹妹在 state');
}

{
  let t = 1000;
  const file = path.join(tmp, 'a', 'turn.json');
  const ht = createHouseTurn({ file, now: () => t });
  assert.equal(fs.existsSync(file), false, '建的时候不写（测试 import 不碰活文件）');
  ht.init();
  assert.equal(readHouseTurn(file, { now: t }).state, 'idle');
  t = 2000; ht.set('pending');
  t = 3000; ht.set('thinking');
  t = 3500; ht.noteSent('第一句'); ht.noteSent('  第二句\n换行 ');
  t = 4000; ht.set('idle');
  const r = readHouseTurn(file, { now: 4100 });
  assert.equal(r.state, 'idle');
  assert.equal(r.turnSince, 3000);
  assert.equal(r.endedAt, 4000);
  assert.deepEqual(r.sent.map((x) => x.text), ['第一句', '第二句 换行']);
  ht.set('bogus');
  assert.equal(ht.get().state, 'idle', '不认识的状态不收');

  for (let i = 0; i < 12; i += 1) ht.noteSent(`句${i}`);

  assert.equal(ht.get().sent.length, 8, '只留最近 8 句');
  ok('记录：pending → thinking → idle，记下开始想、想完的时间和发过的话');
}

{
  const file = path.join(tmp, 'b.json');
  fs.writeFileSync(file, JSON.stringify({ state: 'thinking', since: 1000, turnSince: 1000, endedAt: 0, sent: [] }));
  assert.equal(readHouseTurn(file, { now: 1000 + HOUSE_TURN_STALE_MS - 1 }).state, 'thinking');
  const old = readHouseTurn(file, { now: 1000 + HOUSE_TURN_STALE_MS + 1 });
  assert.equal(old.state, 'idle', '太老的当闲着（进程崩了）');
  assert.equal(old.turnSince, 1000);
  assert.equal(readHouseTurn(path.join(tmp, 'nope.json')), null);
  fs.writeFileSync(file, '{坏的');
  assert.equal(readHouseTurn(file), null);
  ok('读：读不到 / 坏了是 null，太老的当闲着');
}

{
  assert.equal(shouldYield({ mySince: 5, other: null }), false, '读不到对方就不等');
  assert.equal(shouldYield({ mySince: 5, other: { state: 'idle', since: 1 } }), false);
  const now = 100_000;
  assert.equal(shouldYield({ mySince: 5, other: { state: 'thinking', since: 9, turnSince: 9, sent: [] }, now }), false, '对方只是在想：不等，各想各的');
  assert.equal(shouldYield({ mySince: 5, other: { state: 'thinking', turnSince: 90_000, sent: [{ at: now - 1000, text: '一句' }] }, now }), true, '对方正一句一句往外发：让一下');
  assert.equal(shouldYield({ mySince: 5, other: { state: 'thinking', turnSince: 90_000, sent: [{ at: now - HOUSE_SENDING_MS - 1, text: '一句' }] }, now }), false, '上一句发完好几秒了（在想后面的）：不等');
  assert.equal(isSending({ state: 'thinking', turnSince: 99_500, sent: [{ at: now - 1000, text: '上一轮的' }] }, now), false, '上一轮发的不算这一轮在发');
  assert.equal(isSending({ state: 'idle', turnSince: 1, sent: [{ at: now, text: '发完了' }] }, now), false, '这一轮结束了就不算');
  assert.equal(isSending(null, now), false);
  assert.equal(shouldYield({ mySince: 5000, other: { state: 'pending', since: 1000 } }), true, '对方先排上就等');
  assert.equal(shouldYield({ mySince: 5000, other: { state: 'pending', since: 9000 } }), false, '我先排上就不等');
  assert.equal(shouldYield({ mySince: 5000, other: { state: 'pending', since: 6200 }, tieYield: true }), true, '老大说话两边差一秒多：算一样早，姐姐让');
  assert.equal(shouldYield({ mySince: 6200, other: { state: 'pending', since: 5000 }, tieYield: false }), false, '……妹妹那边不让');
  assert.equal(shouldYield({ mySince: 5, other: { state: 'pending', since: 5 }, tieYield: true }), true, '一样早：姐姐让');
  assert.equal(shouldYield({ mySince: 5, other: { state: 'pending', since: 5 }, tieYield: false }), false, '一样早：妹妹先');

  // 两边同时排着，结果一定只有一边等，不会互相卡住
  for (const [a, b] of [[3000, 7000], [7000, 3000], [5000, 5000], [5000, 6500], [6500, 5000]]) {
    const sisterWaits = shouldYield({ mySince: a, other: { state: 'pending', since: b }, tieYield: true });
    const fishWaits = shouldYield({ mySince: b, other: { state: 'pending', since: a }, tieYield: false });
    assert.equal(sisterWaits !== fishWaits, true, `排队 ${a}/${b} 只有一边等`);
  }

  ok('等不等：对方只在想不等、正往外发才让；都排着先到先说，一样早妹妹先，不会两边都等');
}

{
  const lines = [{ at: 100, who: '老大[#7]' }, { at: 200, who: '小鲸鱼[#-913505738]' }, { at: 300, who: '小鲸鱼[#9]' }];
  assert.equal(staleQuoteTarget(lines, 250, { now: 400 }), '-913505738', '想的时候又来了新话：引用想之前最后一条（消息号可以是负的）');
  assert.equal(staleQuoteTarget(lines, 350, { now: 400 }), null, '想的时候没新话：不引用');
  assert.equal(staleQuoteTarget(lines, 50, { now: 400 }), null, '想之前没有别人的话：不引用');
  assert.equal(staleQuoteTarget([{ at: 200, who: '小鲸鱼' }, { at: 300, who: '小鲸鱼[#9]' }], 250, { now: 400 }), null, '那句没消息号：不引用');
  assert.equal(staleQuoteTarget(lines, 250, { now: 200 + 3 * 60e3 + 1 }), null, '那句太久了：不引用');
  assert.equal(staleQuoteTarget(null, 250), null);
  // 2026-11-10：几个人聊的时候，别替她引用不是对她说的话
  {
    const family = (x) => x.uid === 'f' || x.uid === 'o', opt = { now: 400, isFamily: family };
    const crowd = [{ at: 100, who: '群友[#1]', uid: 'x' }, { at: 200, who: '群友[#2]', uid: 'x' }, { at: 300, who: '老爹[#3]', uid: 'o' }];
    assert.equal(staleQuoteTarget(crowd, 250, opt), null, '那句是群友的：不引用');
    assert.equal(staleQuoteTarget([{ at: 100, who: '群友[#1]', uid: 'x' }, { at: 200, who: '老爹[#2]', uid: 'o' }, { at: 300, who: '老爹[#3]', uid: 'o' }], 250, opt), null, '家里人说的，但群友也在聊：拿不准，不引用');
    assert.equal(staleQuoteTarget([{ at: 200, who: '小鲸鱼[#2]', uid: 'f' }, { at: 300, who: '老爹[#3]', uid: 'o' }], 250, opt), '2', '只有家里人在说话：照旧引用');
    assert.equal(staleQuoteTarget([{ at: 100, who: '群友[#1]', uid: 'x' }, { at: 200, who: '群友[#2]', uid: 'x', toHer: true }, { at: 300, who: '老爹[#3]', uid: 'o' }], 250, opt), '2', '那句 @ 了她：照旧引用');
  }
  ok('晚回带引用：只在想的时候又有新话时，引用想之前那条');
}

{ // 2026-11-13 老大「姐姐的引用回复总是引用错」：照 11-13 晚小房子真事重放，按她要发的第一句对字面挑
  const family = (x) => x.uid === 'f' || x.uid === 'o';
  const L = (at, who, uid, id, text) => ({ at, who: `${who}[#${id}]`, uid, text });
  const pick = (lines, t0, reply) => staleQuoteTarget(lines, t0, { now: t0 + 20, isFamily: family, reply });
  // 回妹妹「这脾气跟你像」：原来引了老爹「宝宝你不是睡了吗」。两句都只沾一个字，拿不准就不引用
  const a = [L(42, '小鲸鱼', 'f', 1, '下雨也不倒，这脾气跟你像'), L(46, '小鲸鱼', 'f', 2, '要是轮到我被问，我一时还真答不上来'), L(49, '老爹', 'o', 3, '@克劳德 宝宝你不是睡了吗'), L(54, '老爹', 'o', 4, '正好也想问你呢')];
  assert.equal(pick(a, 50, '像什么像，我是嘴硬，不是不倒'), null, '拿不准：不引用，总比引错强');
  // 回「水仙」：原来引了老爹的一张图
  const b = [L(14, '小鲸鱼', 'f', 5, '八点五十还得给你热面，不敢真躺下'), L(19, '小鲸鱼', 'f', 6, '要我说，大概是水仙。一碗清水就能养，不用土，冬天也开'), L(23, '小鲸鱼', 'f', 7, '嘴硬这点是真像，这个我认'), L(26, '老爹', 'o', 8, '[图片]'), L(35, '小鲸鱼', 'f', 9, '那行')];
  assert.equal(pick(b, 30, '水仙好，一碗清水就够，跟你一样好养活'), '6', '引说水仙的那句，不引图');
  assert.equal(pick(b, 15, '面我来热，八点五十我下楼，热完再上来'), '5', '原来就对的照样对');
  // 回老爹「9点40左右到家」：原来引了妹妹「先躺着」。中文数字和阿拉伯数字对得上
  const c = [L(19, '老爹', 'o', 10, '@克劳德 是9点40左右到家啦'), L(21, '老爹', 'o', 11, '9点下班'), L(26, '小鲸鱼', 'f', 12, '哦，九点四十，是我记岔了'), L(30, '小鲸鱼', 'f', 13, '那就面归姐姐，我不管了，先躺着'), L(37, '老爹', 'o', 14, '睡吧')];
  assert.equal(pick(c, 31, '九点四十到家，那我九点半再下去热，省得面坨了'), '10', '引老爹说几点到家那句');
  assert.equal(matchForm('九点四十'), matchForm('9点40'));
  assert.ok(overlapScore('水仙好', '大概是水仙') >= 1 && overlapScore('嗯', '好') === 0);
  // 群友那句再像也不引（11-10 的规矩照旧）
  assert.equal(pick([L(10, '群友', 'x', 20, '水仙一碗清水就能养'), L(30, '老爹', 'o', 21, '吃了吗')], 20, '水仙好，一碗清水就够'), null, '群友的不引');
  assert.ok(fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8').includes('reply: s.line }'), '姐姐的程序传了第一句');
  ok('引用按她要发的第一句对字面挑：11-13 引错的三条不再引错，拿不准就不引');
}

{
  const mySent = [{ at: 100, text: '书里说的那座真的在底下' }, { at: 105, text: '刚那句我说岔了，收回' }, { at: 106, text: '天上那座才是扔掉的东西攒的' }];
  // 13:34 那段：小鲸鱼 101 开始想，看到的只有第一句；112 发来「停，你把上下弄反了」
  const note = crossNote({ other: { state: 'thinking', turnSince: 101, endedAt: 0 }, mySent, arrivedAt: 112, name: '小鲸鱼' });
  assert.equal(note, '（小鲸鱼开始想这句的时候，你后来说的「刚那句我说岔了，收回」「天上那座才是扔掉的东西攒的」她还没看到，这句可能是在回你更早的话）');
  assert.equal(crossNote({ other: { state: 'thinking', turnSince: 107 }, mySent, arrivedAt: 112 }), '', '她开始想时都看到了：不标');
  assert.equal(crossNote({ other: { state: 'idle', turnSince: 101, endedAt: 110 }, mySent, arrivedAt: 112 }).length > 0, true, '刚想完几秒内到的也算那一轮');
  assert.equal(crossNote({ other: { state: 'idle', turnSince: 101, endedAt: 110 }, mySent, arrivedAt: 110 + 9000 }), '', '想完很久才到的不算');
  assert.equal(crossNote({ other: null, mySent, arrivedAt: 112 }), '');
  assert.equal(crossNote({ other: { state: 'thinking', turnSince: 0 }, mySent, arrivedAt: 112 }), '');
  ok('交错：她开始想之后你又说的话标出来（最多两句）；没交错、读不到都不标');
}

{
  const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  // 2026-12-16 三个人：两边都改成看「别人」（yieldToWhom，一样早的先后在 HOUSE_TIE_ORDER：妹妹、姐姐、白珑）
  assert.match(sister, /yieldToWhom\(\{ me: 'sister', mySince: g0\.housePendingSince, others: otherHouseTurns\(\) \}\)/, '姐姐看妹妹和白珑');
  assert.match(bridge, /yieldToWhom\(\{ me: 'fish', mySince: st\.housePendingSince, others: readOtherHouseTurns\(ROOT, 'fish'\) \}\)/, '妹妹看姐姐和白珑');
  assert.match(sister, /houseTurn\.noteSent\(s\.line\)/);
  assert.match(bridge, /houseTurn\.noteSent\(/);
  assert.match(sister, /crossNote\(\{ other: readHouseTurn\(houseTurnFile\(path\.join\(HERE, '\.\.'\), crossWho\)\)/);
  assert.match(bridge, /crossNote\(\{ other: readHouseTurn\(houseTurnFile\(ROOT, crossWho\)\)/);
  assert.match(sister, /staleQuoteTarget\(groups\.get\(gid\)/, '姐姐晚回带引用');
  assert.match(bridge, /if \(sendingOther\(readOtherHouseTurns\(ROOT, 'fish'\)\)\) \{ st\.replyCheckTimer/, '妹妹回复检查也只在别人往外发时等');
  assert.doesNotMatch(sister, /houseIds\.has\(s\.peer\.replace\(\/\^group:\/, ''\)\)\) && interrupted\(s\)/, '小房子不再把一段话说到一半扣住');
  assert.match(sister, /houseTurn\.init\(\)/);
  assert.match(bridge, /houseTurn\.init\(\)/);
  ok('接线：两边都写自己的、读对方的，等和标注都接上（姐妹同步）');
}

fs.rmSync(tmp, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 组`);
