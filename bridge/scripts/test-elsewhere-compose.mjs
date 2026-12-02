// 「别处发生的事」第 0 步影子（2026-11-06）。纯函数 + audit-bridge-harness 的隔离桥接：
// 不碰活的 QQ / DSH / 配置 / 进程，日志都在临时目录。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  composeElsewhere, countFriendLeak, countPrivateUnmarked, createElsewhereShadow, createLedger, excerpt, keyOf, linkWithShadow, normalizeComposeConfig,
  ownerCheck, ownerRowsOf, parseRelay, parseShared, parseSibling, parseState, splitWakeSections, viaUnits
} from '../src/elsewhere-compose.js';
import { ownerVisitStats, renderSummary, replayFish, replaySister, summarize } from './elsewhere-shadow-report.mjs';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
let failed = 0;
async function test(name, run) {
  try { await run(); passed += 1; console.log('✅', name); } catch (error) { failed += 1; console.error('❌', name, error?.stack ?? error); }
}

const OWNER_KEY = 'private:1234567';
const SISTER_KEY = 'private:7777777';
const FRIEND_KEY = 'private:5555555';
const GROUP_KEY = 'group:4567890';
const HOUSE_KEY = 'group:7890123';
const MARK = '〔私聊里的，心里知道就好，别往外讲〕';

const snap = (msgs) => `【本次消息快照】\n${JSON.stringify({ messages: msgs.map((text) => ({ text })), recent: [] })}\n以上消息已提供。`;
const prompt = (parts) => `【当前时间】2026/11/6 21:00\n\n${parts.filter(Boolean).join('\n\n')}\n\n【此刻状态】未读 1 条\n\n【当前唤醒】活跃\n\n【唤醒】x\n原因：y`;
const DELTA = `【你只有一个 · 新的】别处这阵子新说的（之前给过的都在上面，不重复了）：
▸ **你现在正在这儿**（群4567890）
  这段是群里的（在场：路人）
  [21:00] 路人：今天这个雨下得真不小啊
▸ 小房子
  这段是小房子里的（在场：你、姐姐、老爹）
  [20:58] 老爹：吃完啦三个菜给我吃美了
  [20:58] 你：三个菜行我这一中午就等这句
▸ 跟老爹的私聊
  这段是跟老爹的私聊里的（在场：老爹、你）
  [20:59] 老爹：今天腰有点疼别跟别人说`;
const RELAY = `【老爹刚在别处说的】
· 在小房子：吃完啦三个菜给我吃美了。你在那边回过：「三个菜行我这一中午就等这句」
· 在老爹私聊那边：今天腰有点疼别跟别人说／晚上想吃红烧肉行不行。${MARK}
（只是让你知道，这边提不提、怎么接你自己定）`;
const STATE = `【你在别处刚经历的】
· 你在小房子答应了：三个菜行我这一中午就等这句
· 你在老大私聊时记下：记进本子了：老爹腰疼〔私聊里的，别往外讲〕
· 你在老大私聊答应了：明天提醒他贴膏药〔私聊里的，别往外讲〕
（都是你自己的事）`;
const ELSEWHERE = '【此刻在别处】你这会儿同时还在别的地方：老大私聊那边正在写碎碎念或日记，刚说了「我也爱你」（私聊里的，别往外讲）；小房子里刚说了「三个菜行我这一中午」。（只是让你知道，这边怎么做你自己定）';
const SIB = '【姐姐此刻】这几个钟头在家里：把饭热了。最后一句是刚才在小房子里说的：「我下去热咕噜肉汁给你拌饭」。想知道她怎么想、有什么反应，可以真的去问她：小房子里说一句，或者私聊她。';
const NOW = `【当下 · 之后变了的】（整份上面给过）
· 灯五点零二跟姐姐一块点上了（小房子，17:11；f637）
· 老爹今晚九点下班（主人，17:11；f634）${MARK}
· 不再是这样了：毯子已收好抱进灯室，和姐姐说好五点零二一块点灯（小房子，16:56；f632）
· 不再是这样了：城名由姐妹俩自己定，老爹答应先不跟姐姐说（主人，14:07；f564）${MARK}`;

// ── 配置 ──────────────────────────────────────────────
await test('开关：默认 shadow，写错回到 shadow；四个子开关默认关；on 现在不改提示（下面桥接那组实测）', () => {
  assert.deepEqual(normalizeComposeConfig(undefined), { mode: 'off', dedupe: false, pinOwner: false, dropHereRows: false, persistSeen: false });
  assert.equal(normalizeComposeConfig({ mode: 'off' }).mode, 'off');
  assert.equal(normalizeComposeConfig({ mode: 'on' }).mode, 'on');
  assert.equal(normalizeComposeConfig({ mode: '乱写' }).mode, 'off'); // 2026-11-26 老大不要别处合并：默认关
  assert.equal(normalizeComposeConfig({ dedupe: 'true' }).dedupe, false, '只认 true');
});

// ── 拆段 ──────────────────────────────────────────────
await test('拆提示：各段认得出，对方此刻只算标题那一行，私事的分寸不算进【你只有一个】', () => {
  const whole = `【你只有一个】你同时活在几个地方\n\n▸ 小房子\n  [20:58] 老爹：吃完啦\n\n对老爹可以亲近\n【私事的分寸】别往外讲`;
  const s = splitWakeSections(prompt([whole, RELAY, STATE, ELSEWHERE, `${SIB}\n[⚠ 小鲸鱼那边出问题了：xx]`, NOW, snap(['你好'])]));

  assert.equal(s.whole, true);
  assert.ok(s.shared.startsWith('【你只有一个】') && !s.shared.includes('私事的分寸'));
  assert.ok(s.relay.startsWith('【老爹刚在别处说的】'));
  assert.ok(s.state.startsWith('【你在别处刚经历的】'));
  assert.ok(s.elsewhere.startsWith('【此刻在别处】'));
  assert.ok(s.sibling.startsWith('【姐姐此刻】') && !s.sibling.includes('⚠'));
  assert.ok(s.rest.includes('⚠'), '⚠ 那句留在别处');
  assert.ok(s.nowDiff.startsWith('【当下 · 之后变了的】'));
  assert.ok(s.snapshot.startsWith('【本次消息快照】'));
  assert.equal(s.isWake, true);
  assert.equal(s.boot, false);
  assert.equal(splitWakeSections('【引导唤醒】x').boot, true);
});

await test('解析：地方块、老大的话、经历、对方此刻', () => {
  const { blocks } = parseShared(DELTA);

  assert.equal(blocks.length, 3);
  assert.equal(blocks[0].here, true);
  assert.equal(blocks[0].private, false);
  assert.equal(blocks[2].private, true);
  assert.equal(blocks[1].rows[1].self, true);
  const r = parseRelay(RELAY);

  assert.deepEqual(r[1].units, ['今天腰有点疼别跟别人说', '晚上想吃红烧肉行不行。']);
  assert.equal(r[1].marked, true);
  assert.equal(r[0].marked, false);
  assert.deepEqual(r[0].replies, ['三个菜行我这一中午就等这句']);
  assert.deepEqual(parseState(STATE).map((x) => x.kind), ['promise', 'learned', 'promise']);
  const sib = parseSibling(SIB);

  assert.equal(sib.quote, '我下去热咕噜肉汁给你拌饭');
  assert.match(sib.doings, /把饭热了/);
  assert.match(sib.road, /^想知道她怎么想/);
});

// ── 如果这么拼 ────────────────────────────────────────
await test('老大的话：重复的去掉，没重复的钉进【你只有一个】，一句都不丢，老大块没了', () => {
  const sections = splitWakeSections(prompt([DELTA, RELAY]));
  const c = composeElsewhere({ sections, ownerName: '老爹' });

  assert.equal(c.would.relay, '');
  assert.equal(c.n.relayUnits, 3);
  assert.equal(c.n.relayDup, 2);
  assert.match(c.would.shared, /晚上想吃红烧肉行不行/, '只有老大块里有的那句钉进去了');
  assert.match(c.would.shared, /▸ 在老爹私聊那边〔私聊里的/, '钉进去的私聊句标注写在地方名上');
  assert.equal(ownerCheck(['吃完啦三个菜给我吃美了', '今天腰有点疼别跟别人说', '晚上想吃红烧肉行不行'].map((text) => ({ text, here: false })), sections, c.would).ownerMissing, 0);
});

await test('去重只比同说话人：别人（或她自己）说了一样的话，老大那句不去；姐姐转述也不算', () => {
  const shared = '【你只有一个 · 新的】x\n▸ 小房子\n  [20:58] 你：吃完啦三个菜给我吃美了\n  [20:59] 克劳德姐姐：吃完啦三个菜给我吃美了';
  const relay = '【老爹刚在别处说的】在小房子：吃完啦三个菜给我吃美了。\n（只是让你知道）';
  const c = composeElsewhere({ sections: splitWakeSections(prompt([shared, relay])), ownerName: '老爹' });

  assert.equal(c.n.relayDup, 0);
  assert.match(c.would.shared, /老爹：吃完啦三个菜给我吃美了/);
});

await test('本房间的同一句不算重复：那是另一次说的，本房间的行又要去掉', () => {
  const shared = '【你只有一个 · 新的】x\n▸ **你现在正在这儿**（群1）\n  [20:58] 老爹：今天晚上我回去吃饭\n▸ 小房子\n  [20:58] 你：好';
  const relay = '【老爹刚在别处说的】在小房子：今天晚上我回去吃饭。\n（只是让你知道）';
  const sections = splitWakeSections(prompt([shared, relay]));
  const c = composeElsewhere({ sections, ownerName: '老爹' });

  assert.equal(c.n.relayDup, 0);
  assert.equal(ownerCheck([{ text: '今天晚上我回去吃饭', here: false }], sections, c.would).ownerMissing, 0);
});

await test('短句（规范化后不足 6 字）不去重', () => {
  const shared = '【你只有一个 · 新的】x\n▸ 小房子\n  [20:58] 老爹：好的呀';
  const relay = '【老爹刚在别处说的】在小房子：好的呀。\n（只是让你知道）';
  const c = composeElsewhere({ sections: splitWakeSections(prompt([shared, relay])), ownerName: '老爹' });

  assert.equal(c.n.relayDup, 0, '短句撞车的风险大，不比');
  assert.match(c.would.shared, /▸ 在小房子\n {2}老爹：好的呀/);
});

await test('被 8 句挤掉的老大的话也钉住，不占名额；候选里已经有的不重复', () => {
  const c = composeElsewhere({
    sections: splitWakeSections(prompt([DELTA, RELAY])),
    ownerName: '老爹',
    ownerCandidates: [{ text: '这句被挤掉了你要记得', place: '小房子', private: false }, { text: '吃完啦三个菜给我吃美了', place: '小房子', private: false }]
  });

  assert.match(c.would.shared, /▸ 小房子\n {2}老爹：这句被挤掉了你要记得/);
  assert.equal(c.would.shared.split('吃完啦三个菜给我吃美了').length, 2, '已经有的不再钉');
});

await test('答应的：重复的去，记下的（工具）全留，别的答应照留', () => {
  const c = composeElsewhere({ sections: splitWakeSections(prompt([DELTA, STATE])), ownerName: '老爹' });

  assert.equal(c.n.statePromise, 2);
  assert.equal(c.n.statePromiseDup, 1);
  assert.equal(c.n.stateLearned, 1);
  assert.ok(!c.would.state.includes('三个菜行我这一中午'));
  assert.match(c.would.state, /记进本子了/);
  assert.match(c.would.state, /明天提醒他贴膏药〔私聊里的/);
});

await test('此刻在别处：只留「正在干嘛」；只有「刚说了」的整处去掉；什么都不剩就没这一块；别处没有的那句记 uniq', () => {
  const c = composeElsewhere({ sections: splitWakeSections(prompt([DELTA, ELSEWHERE])) });

  assert.equal(c.would.elsewhere.trim(), '【此刻在别处】你这会儿同时还在别的地方：老大私聊那边正在写碎碎念或日记。（只是让你知道，这边怎么做你自己定）');
  assert.equal(c.n.elseSaid, 2);
  assert.equal(c.n.elseSaidUnique, 1, '「我也爱你」不在【你只有一个】里');
  assert.equal(c.removed.filter((x) => x.uniq).length, 1);
  const only = '【此刻在别处】你这会儿同时还在别的地方：小房子里刚说了「好」。（只是让你知道，这边怎么做你自己定）';

  assert.equal(composeElsewhere({ sections: splitWakeSections(prompt([only])) }).would.elsewhere, '');
});

await test('对方此刻：最后一句重复才去，指路那句每会话一次（账记着），家里做的照留', () => {
  const dup = '【你只有一个 · 新的】x\n▸ 小房子\n  [20:58] 克劳德姐姐：我下去热咕噜肉汁给你拌饭';
  const a = composeElsewhere({ sections: splitWakeSections(prompt([dup, SIB])) });

  assert.ok(!a.would.sibling.includes('最后一句'));
  assert.match(a.would.sibling, /把饭热了/);
  assert.match(a.would.sibling, /想知道她怎么想/, '第一次留着');
  const ledger = createLedger();

  ledger.roadShown = true;
  assert.ok(!composeElsewhere({ sections: splitWakeSections(prompt([SIB])), ledger }).would.sibling.includes('想知道她怎么想'));
  assert.match(composeElsewhere({ sections: splitWakeSections(prompt([SIB])) }).would.sibling, /最后一句是/, '没重复的最后一句留着');
});

await test('当下差异：插话递过的不再发，「不再是这样了」缩短到编号加前十几个字，私聊标注还在', () => {
  const ledger = createLedger();

  ledger.injNow.add(keyOf('灯五点零二跟姐姐一块点上了', 20));
  const c = composeElsewhere({ sections: splitWakeSections(prompt([NOW])), ledger });

  assert.ok(!c.would.nowDiff.includes('灯五点零二跟姐姐'));
  assert.match(c.would.nowDiff, /· 不再是这样了：f632 毯子已收好抱进灯室/);
  assert.match(c.would.nowDiff, /· 不再是这样了：f564 城名由姐妹俩自己定.*…〔私聊里的/);
  assert.equal(c.n.nowInj, 1);
  assert.ok(c.saved.nowRemoved > 0);
});

await test('本房间的行：新的里去掉、整份照带；不在快照里的数出来，她自己说的和递过的不算新', () => {
  const ledger = createLedger();
  const sections = splitWakeSections(prompt([DELTA, snap(['别的话'])]));
  const c = composeElsewhere({ sections, ledger });

  assert.ok(!c.would.shared.includes('今天这个雨下得真不小'));
  assert.equal(c.n.hereRows, 1);
  assert.equal(c.n.hereRowsNotInSnap, 1);
  assert.equal(c.n.hereRowsNotInSnapNew, 1);
  assert.ok(c.saved.hereRows > 0);
  assert.equal(composeElsewhere({ sections: splitWakeSections(prompt([DELTA, snap(['今天这个雨下得真不小啊'])])) }).n.hereRowsNotInSnap, 0);
  const whole = DELTA.replace('【你只有一个 · 新的】别处这阵子新说的（之前给过的都在上面，不重复了）：', '【你只有一个】你同时活在几个地方');

  assert.ok(composeElsewhere({ sections: splitWakeSections(prompt([whole])) }).would.shared.includes('今天这个雨下得真不小'), '整份不动');
  ledger.seen.add(keyOf('今天这个雨下得真不小啊', 10));
  assert.equal(composeElsewhere({ sections, ledger }).n.hereRowsNotInSnapNew, 0);
});

await test('「这段是……在场」：同一句这个会话给过就不再写', () => {
  const ledger = createLedger();
  const note = '  这段是小房子里的（在场：你、姐姐、老爹）';

  ledger.whoNotes.add(note);
  const c = composeElsewhere({ sections: splitWakeSections(prompt([DELTA])), ledger });

  assert.ok(!c.would.shared.includes(note));
  assert.equal(c.saved.whoNote, note.length + 1);
  assert.match(c.would.shared, /这段是跟老爹的私聊里的/, '没给过的还在');
});

await test('纯函数：不动传进来的账', () => {
  const ledger = createLedger('s', 0);

  composeElsewhere({ sections: splitWakeSections(prompt([DELTA, RELAY, STATE, ELSEWHERE, SIB, NOW])), ledger });
  assert.equal(ledger.seen.size, 0);
  assert.equal(ledger.roadShown, false);
  assert.equal(ledger.lastWakeAt, 0);
});

// ── 硬检查 ────────────────────────────────────────────
await test('ownerMissing：真丢了能查出来（这把尺子不是摆设）；图和表情不算；本房间的另算', () => {
  const sections = splitWakeSections(prompt([DELTA, RELAY]));
  const c = composeElsewhere({ sections, ownerName: '老爹' });
  const r = ownerCheck([{ text: '这句哪儿都没有的话啊', here: false }, { text: '吃完啦三个菜给我吃美了', here: false }, { text: '本房间说的这句快照里没有', here: true }], sections, c.would);

  assert.equal(r.ownerMissing, 1);
  assert.equal(r.ownerMissingNow, 1);
  assert.equal(r.ownerHereNotInSnap, 1);
  assert.deepEqual(r.samples, ['这句哪儿都没有的话啊']);
  // 如果拼错了（把重复的话丢了），ownerMissing 比 Now 大，报告里一眼看得出
  const broken = ownerCheck([{ text: '吃完啦三个菜给我吃美了', here: false }], sections, { ...c.would, shared: '', relay: '' });

  assert.equal(broken.ownerMissing, 1);
  assert.equal(broken.ownerMissingNow, 0);
  const rows = ownerRowsOf([[HOUSE_KEY, { recentMessages: [{ isOwner: true, text: '[图片]', plain: '[图片]', at: 5 }, { isOwner: true, isSelf: true, text: '她自己', at: 6 }, { isOwner: true, text: '他说的', at: 7 }] }]], OWNER_KEY);

  assert.deepEqual(rows, [{ text: '他说的', at: 7, here: false }]);
});

await test('privateUnmarked：私聊块现在只有「这段是」算没标（那道缝）；如果这么拼标在地方名上；现存的缝查得出来', () => {
  const sections = splitWakeSections(prompt([DELTA, RELAY, STATE, NOW]));
  const c = composeElsewhere({ sections, ownerName: '老爹' });

  assert.equal(countPrivateUnmarked(sections, 'group'), 1, '【你只有一个】那一行');
  assert.equal(countPrivateUnmarked(c.would, 'group'), 0);
  assert.equal(countPrivateUnmarked({ state: '· 你在老大私聊答应了：明天做' }, 'group'), 1);
  assert.equal(countPrivateUnmarked({ state: '· 你在姐姐私聊那边答应了：明天做' }, 'group'), 1, '方案之外查到的现存缝');
  assert.equal(countPrivateUnmarked({ state: '· 你在姐姐私聊那边答应了：明天做' }, 'sister'), 0, '她就在跟姐姐的私聊里');
  assert.equal(countPrivateUnmarked({ nowDiff: '· 老大到家了（主人，21:55；f491）' }, 'group'), 1);
  assert.equal(countPrivateUnmarked({ nowDiff: '· 老大到家了（主人，21:55；f491）' }, 'owner'), 0);
  assert.equal(countPrivateUnmarked({ sibling: '【姐姐此刻】最后一句是刚才跟老大私聊的时候说的：「x」。' }, 'group'), 1);
  assert.equal(countPrivateUnmarked({ sibling: '【姐姐此刻】最后一句是刚才跟你私聊的时候说的：「x」。' }, 'group'), 0, '她俩自己的私聊可以带');
  const inOwner = '【你只有一个 · 新的】x\n▸ 抖音私信（和老爹，在抖音上聊的）\n  [20:58] 老爹：抖音上说的话';

  assert.equal(countPrivateUnmarked({ shared: inOwner }, 'owner'), 0, '抖音上的老大和私聊里的是同一个人');
  assert.equal(countPrivateUnmarked({ shared: inOwner }, 'house'), 1);
});

await test('friendLeak：朋友私信的块或原文出现在老大私聊以外才算', () => {
  const block = '【你只有一个 · 新的】x\n▸ 抖音私信（和抖音上的朋友「阿明」，只有你和老爹知道，别拿到群里讲）\n  [20:58] 阿明：我最近失恋了别告诉别人';

  assert.equal(countFriendLeak(block, 'owner'), 0);
  assert.equal(countFriendLeak(block, 'group'), 1);
  assert.equal(countFriendLeak('【当下】· 阿明最近失恋了别告诉别人', 'group', ['阿明最近失恋了别告诉别人']), 1);
  assert.equal(countFriendLeak('【当下】· 今天下雨', 'group', ['阿明最近失恋了别告诉别人']), 0);
  assert.equal(countFriendLeak('【当下】· 嗯嗯', 'group', ['嗯嗯']), 0, '太短的不比');
  assert.equal(countPrivateUnmarked({ shared: block }, 'owner'), 0, '朋友那块本来就写着别拿到群里讲');
});

// ── 影子本体 ──────────────────────────────────────────
await test('记录：只有类别和短哈希，不写号码；被去掉的话留前 20 个字；时间是北京真实时间；账记在自己这儿', () => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'elsewhere-shadow-'));

  try {
    const shadow = createElsewhereShadow({ who: 'fish', root: dir, config: () => ({ mode: 'shadow' }), skewMs: () => 3 * 3600e3 });
    const at = Date.parse('2026-11-06T15:00:00Z');
    const longId = '【你只有一个 · 新的】x\n▸ 小房子\n  [20:58] 老爹：这是一句带着号码 1234567 的很长很长的话会被去掉';
    const relay = '【老爹刚在别处说的】在小房子：这是一句带着号码 1234567 的很长很长的话会被去掉。\n（只是让你知道）';
    const rec = shadow.noteWake({ key: OWNER_KEY, sid: 'sess-1', kind: 'house', reason: 'ownerIdle', text: prompt([longId, relay]), at, ownerName: '老爹' });
    const raw = fs.readFileSync(path.join(dir, 'logs', 'elsewhere-shadow-fish.jsonl'), 'utf8');

    assert.ok(!raw.includes('1234567') && !raw.includes('private:'), raw);
    assert.equal(rec.t, '2026-11-06T20:00:00.000+08:00', '本机 15:00 UTC 扣 3 小时，北京 20:00');
    assert.equal(rec.place, 'house');
    assert.equal(rec.removed[0].from, 'relay');
    assert.ok([...rec.removed[0].text].length <= 20);
    assert.ok(shadow.ledgerOf(OWNER_KEY).seen.size > 0);
    assert.equal(excerpt('号码 1234567 打码'), '号码 # 打码');
    shadow.noteWake({ key: OWNER_KEY, sid: 'sess-2', kind: 'house', text: prompt([SIB]), at: at + 1000 });
    assert.equal(shadow.ledgerOf(OWNER_KEY).sid, 'sess-2', '换会话账重来');
    assert.equal(shadow.ledgerOf(OWNER_KEY).seen.size, 0);
    assert.equal(shadow.ledgerOf(OWNER_KEY).roadShown, true);
    shadow.noteWake({ key: OWNER_KEY, sid: 'sess-2', comps: 1, kind: 'house', text: prompt([SIB]), at: at + 2000 });
    assert.equal(shadow.ledgerOf(OWNER_KEY).comps, 1, '压缩过账也重来');
  } finally { fs.rmSync(dir, { recursive: true, force: true }); }
});

await test('真本按时间滤：上次叫醒之前的、投递等待时才来的都不算；插话递过的不算丢', () => {
  const recs = [];
  const shadow = createElsewhereShadow({ who: 'fish', config: () => ({ mode: 'shadow' }), sink: (r) => recs.push(r) });
  const t0 = 1_000_000_000_000;
  const row = (text, at) => ({ text, at, here: false });

  shadow.noteWake({ key: OWNER_KEY, sid: 's', kind: 'owner', text: prompt([]), at: t0, ownerRows: [] });
  const rec = shadow.noteWake({
    key: OWNER_KEY, sid: 's', kind: 'owner', text: prompt([]), at: t0 + 60e3,
    ownerRows: [row('上次叫醒之前说的这句话', t0 - 1000), row('两次叫醒之间说的这句话', t0 + 1000), row('拼完之后才来的这句话啊', t0 + 61e3)]
  });

  assert.equal(rec.checks.ownerMissing, 1);
  assert.deepEqual(rec.missing, ['两次叫醒之间说的这句话']);
  shadow.noteVia({ key: OWNER_KEY, sid: 's', via: 'i', text: '【别处的你 · 刚刚】\n▸ 小房子\n  [12:00] 老爹：插话递过的这句话', at: t0 + 70e3 });
  const rec2 = shadow.noteWake({ key: OWNER_KEY, sid: 's', kind: 'owner', text: prompt([]), at: t0 + 80e3, ownerRows: [row('插话递过的这句话', t0 + 65e3)] });

  assert.equal(rec2.checks.ownerMissing, 0);
});

await test('off 不记也不写；出错全吞，只报三次；via 拆句子；session-link 投递成功才记、记账出错不影响投递', async () => {
  let wrote = 0;
  const off = createElsewhereShadow({ config: () => ({ mode: 'off' }), sink: () => { wrote += 1; } });

  assert.equal(off.active(), false);
  assert.equal(off.noteWake({ key: 'k', text: prompt([RELAY]) }), null);
  assert.equal(off.noteVia({ key: 'k', text: '  [12:00] 老爹：一句话一句话' }), null);
  assert.equal(wrote, 0);
  const errs = [];
  const bad = createElsewhereShadow({ config: () => ({ mode: 'shadow' }), sink: () => { throw new Error('磁盘满了'); }, onError: (m) => errs.push(m) });

  for (let i = 0; i < 5; i += 1) assert.equal(bad.noteWake({ key: 'k', text: prompt([RELAY]) }), null);
  assert.equal(errs.length, 3);
  assert.deepEqual(viaUnits('【别处的你 · 刚刚】x\n▸ 小房子\n  [12:00] 老爹：一句话').rows, ['一句话']);
  assert.deepEqual(viaUnits('在小房子，老大说：吃完了\n你在小房子答应了：明天做').rows, ['吃完了', '明天做']);
  assert.deepEqual(viaUnits('【当下 · 刚变了】\n· 灯点上了\n· 不再成立：灯灭了').now, ['灯点上了']);
  assert.deepEqual(viaUnits('发之前提一句，你在别处刚有新情况：在小房子，老大说：吃完了；你在小房子答应了：明天做。这几句还没发出去：照发就再发一次').rows, ['吃完了', '明天做']);
  const noted = [];
  const ok = linkWithShadow({ state: async () => 1, deliver: async () => ({ delivered: true }) }, (o) => noted.push(o.text));
  const no = linkWithShadow({ deliver: async () => ({ delivered: false, reason: 'x' }) }, (o) => noted.push(o.text));
  const boom = linkWithShadow({ deliver: async () => ({ delivered: true }) }, () => { throw new Error('x'); });

  assert.deepEqual(await ok.deliver({ text: '成' }), { delivered: true });
  assert.deepEqual(await no.deliver({ text: '没成' }), { delivered: false, reason: 'x' });
  assert.deepEqual(await boom.deliver({ text: '坏' }), { delivered: true });
  assert.deepEqual(noted, ['成']);
  assert.equal(await ok.state(), 1, '别的方法照旧');
});

// ── 报告 ──────────────────────────────────────────────
await test('报告：老大的话遍数单独数（现在 / 如果 / 到 0 回）；四类会话；重启整份；回放和日志用同一套', () => {
  const base = { kind: 'wake', p: 'p1', s: 's1', c: 0, place: 'house', at: 1000, whole: false, boot: false, chars: { total: 100, shared: 50, relay: 0, state: 0, elsewhere: 0, sibling: 0, nowFull: 0, nowDiff: 0, snapshot: 0 }, wouldTotal: 90, saved: {}, n: {}, checks: {}, kinds: ['house', 'owner', 'group', 'friend'] };
  const recs = [
    { ...base, ov: ['s:a', 'r:a', 's:z'], ow: ['s:a', 's:z'] },
    { ...base, at: 2000, ov: ['S:a', 'r:b'], ow: ['S:a', 'p:b'] },
    { kind: 'via', via: 'i', s: 's1', ov: ['i:a', 'i:c'] },
    { ...base, s: 's2', at: 3000, place: 'owner', ov: ['r:a'], ow: [] }
  ];
  const all = ownerVisitStats(recs);
  const onlyRelay = ownerVisitStats(recs, { universe: 'relay' });

  assert.equal(all.sentences, 5);
  assert.equal(onlyRelay.sentences, 3, 's1|a、s1|b、s2|a');
  assert.equal(all.droppedToZero, 1, 's2 那句一个都没留：这就是要拦的');
  assert.deepEqual(onlyRelay.distNow, { 0: 0, 1: 2, 2: 0, 3: 0, '4+': 1 });
  assert.equal(recs.filter((r) => r.kind === 'via').length, 1);
  const S = summarize(recs);

  assert.deepEqual(S.sessionKindMissing.sort(), ['别的私聊', '别的群'].sort());
  assert.deepEqual(S.fourKindsAbsent.sort(), ['别的私聊', '别的群'].sort());
  assert.match(renderSummary(S, { title: 't', samples: 0 }), /从有变到 0 回的 1（必须是 0）/);
  const restart = summarize([{ ...base, whole: true, chars: { ...base.chars, shared: 10 } }, { ...base, at: 1500, whole: true, chars: { ...base.chars, shared: 20 } }, { ...base, at: 1000 + 13 * 3600e3, whole: true, chars: { ...base.chars, shared: 30 } }]);

  assert.deepEqual([restart.restart.sharedN, restart.restart.sharedChars], [1, 20], '12 小时内又给整份才算重启');
  const rows = [
    { sid: 'a', at: 1, type: 'user', text: `${prompt([DELTA, RELAY])}\n\n【唤醒】group:4567890` },
    { sid: 'a', at: 2, type: 'user', text: '【别处的你 · 刚刚】x\n▸ 小房子\n  [12:00] 老爹：吃完啦三个菜给我吃美了' }
  ];
  const fish = replayFish(rows, { kindOf: () => 'group' });

  assert.deepEqual(fish.map((r) => r.kind), ['wake', 'via']);
  assert.equal(fish[0].n.relayUnits, 3);
  const sis = replaySister([{ f: 'x', at: 1, t: `${SIB.replace('姐姐此刻', '妹妹此刻')}\n${NOW}` }]);

  assert.equal(sis[0].chars.sibling > 0 && sis[0].chars.nowDiff > 0, true);
  assert.equal(sis[0].checks.privateUnmarked, 0, '姐姐看当下是老大私聊的视角');
  assert.deepEqual(sis[0].ov, [], '她的 ov 不混别的');
});

// ── 桥接（隔离）───────────────────────────────────────
const CONFIG = {
  ownerQQ: 1234567,
  allow: { private: ['1234567', '7777777', '5555555'], groups: ['4567890', '7890123'] },
  knownPeople: { 7777777: '克劳德姐姐', 5555555: '小明' },
  houseGroups: { 7890123: '小房子' },
  socialV2: { proactive: { enabled: false }, sticker: { enabled: false }, wake: { preSleepWaitEnabled: false, batchWindowMs: 1000 } }
};
const seed = (h, t) => {
  const push = (key, rows) => h.getSocialV2State(key).recentMessages.push(...rows);
  const msg = (sender, text, ago, extra = {}) => ({ sender, text, plain: text, time: t - ago * 60e3, at: t - ago * 60e3, isOwner: false, isSelf: false, seq: 0, ...extra });
  const owner = (text, ago) => msg('老爹', text, ago, { isOwner: true, userId: '1234567' });
  const self = (text, ago) => msg('我', text, ago, { isOwner: true, isSelf: true });

  push(HOUSE_KEY, [owner('吃完啦三个菜给我吃美了今天', 6), self('三个菜行我这一中午就等这句', 5), msg('克劳德姐姐', '我下去热咕噜肉汁给你拌饭', 4, { userId: '7777777' })]);
  push(OWNER_KEY, [owner('今天腰有点疼别跟别人说啊', 3), self('那你歇着别乱动了', 2)]);
  push(GROUP_KEY, [msg('路人甲', '今天这个雨下得真不小啊', 3, { userId: '4242424' })]);
  push(SISTER_KEY, [msg('克劳德姐姐', '私聊里说一句悄悄话给你', 3, { userId: '7777777' })]);
  push(FRIEND_KEY, [msg('小明', '小明私聊里说的一句话啊', 3, { userId: '5555555' })]);
};
const KEYS = [OWNER_KEY, HOUSE_KEY, GROUP_KEY, FRIEND_KEY, SISTER_KEY];
// 桥接里抖音状态目录是写死的真路径：这里换成假的（不读真的收件箱），顺便能测朋友私信
const DOUYIN_FILES = {
  'chat-policy.json': JSON.stringify({ allowlist: [{ id: 'dy-owner', role: 'owner', name: '老爹' }, { id: 'dy-friend', role: 'friend', name: '阿明' }] }),
  'chat-inbox.jsonl': () => [
    { at: Date.now() - 120e3, recipientId: 'dy-owner', name: '老爹', direction: 'incoming', text: '抖音上老爹说的这句话' },
    { at: Date.now() - 100e3, recipientId: 'dy-friend', name: '阿明', direction: 'incoming', text: '阿明私下说我最近失恋了' }
  ].map((x) => JSON.stringify(x)).join('\n')
};
const isolatedFs = () => {
  const hit = (p) => String(p).includes('dsh-douyin-browser-local');
  const gone = () => Object.assign(new Error('ENOENT'), { code: 'ENOENT' });

  return {
    ...fs,
    readFileSync(p, ...rest) {
      if (!hit(p)) return fs.readFileSync(p, ...rest);
      const v = DOUYIN_FILES[path.basename(String(p))];

      if (v === undefined) throw gone();

      return typeof v === 'function' ? v() : v;
    },
    statSync(p, ...rest) { if (hit(p)) throw gone(); return fs.statSync(p, ...rest); },
    existsSync(p) { return hit(p) ? path.basename(String(p)) in DOUYIN_FILES : fs.existsSync(p); }
  };
};
const logFile = (h) => path.join(h.temp, 'logs', 'elsewhere-shadow-fish.jsonl');
const readLog = (h) => (fs.existsSync(logFile(h)) ? fs.readFileSync(logFile(h), 'utf8').trim().split('\n').filter(Boolean).map((l) => JSON.parse(l)) : []);

async function withBridge(extra0, run) {
  const extra = { elsewhereCompose: { mode: 'shadow' }, ...extra0 }; // 2026-11-26 默认关了，这几组测影子本身
  const h = await bridgeHarness({ config: { ...CONFIG, ...extra }, globals: { fs: isolatedFs() } });

  try {
    h.setMode('reserved2');
    h.setSelfIdentity('小鲸鱼测试', '999');
    await run(h);
  } finally { await h.close(); }
}

const wakeAll = async (h, reason = 'ownerIdle') => { for (const key of KEYS) await h.deliverPrompt(key, '', { wakeReason: reason }); };
const promptsOf = (h) => h.calls.prompts.map((p) => p.content.map((c) => c.text ?? '').join('')).map((t) => t.replace(/\d+/g, '#').replace(/【会话令牌】\S+/g, '【会话令牌】').replace(/[0-9a-f]{8,}/g, '#'));

await test('桥接：真被接受的唤醒每类会话都进影子（妹妹每个会话都拿到），日志没有号码，提示里没影子的字', async () => {
  await withBridge({}, async (h) => {
    seed(h, Date.now());
    await wakeAll(h);
    const recs = readLog(h).filter((r) => r.kind === 'wake');

    assert.equal(recs.length, KEYS.length, JSON.stringify(recs.map((r) => r.place)));
    assert.deepEqual(recs.map((r) => r.place), ['owner', 'house', 'group', 'friend', 'sister']);
    const S = summarize(recs);

    assert.deepEqual(S.fourKindsAbsent, [], '老大私聊、小房子、别的群、别的私聊都有');
    assert.ok(recs.every((r) => r.who === 'fish' && /\+08:00$/.test(r.t) && r.chars.total > 500));
    const raw = fs.readFileSync(logFile(h), 'utf8');

    for (const secret of ['1234567', '4567890', '7890123', '7777777', '5555555', '4242424', 'fixture-only']) assert.ok(!raw.includes(secret), secret);
    assert.equal(S.checks.ownerMissing, 0, JSON.stringify(S.missing));
    assert.equal(S.checks.friendLeak, 0, '朋友私信只在老大私聊');
    assert.equal(S.checks.friendLeakNow, 0);
    const texts = h.calls.prompts.map((p) => p.content.map((c) => c.text ?? '').join(''));

    assert.ok(texts[0].includes('阿明私下说我最近失恋了'), '老大私聊看得到朋友私信');
    assert.ok(texts.slice(1).every((t) => !t.includes('阿明私下说')), '别处看不到');
    assert.ok(texts.slice(1).every((t) => t.includes('抖音上老爹说的这句话')), '抖音上老爹的话哪儿都看得到（owner-relay 读不到的这一路，真本里算上了）');
    for (const t of promptsOf(h)) assert.ok(!/elsewhere|影子|如果这么拼|控制台|花费/.test(t.replace(/qq_[a-z_]+/g, '')), '提示里没有影子的字');
  });
});

await test('桥接：记忆都通：私聊的话到别处的影子里照样在，只标注不过滤', async () => {
  await withBridge({}, async (h) => {
    seed(h, Date.now());
    await h.deliverPrompt(GROUP_KEY, '', { wakeReason: 'ownerIdle' });
    const text = h.calls.prompts[0].content.map((c) => c.text ?? '').join('');
    const sections = splitWakeSections(text);
    const c = composeElsewhere({ sections, ownerName: '老爹' });

    assert.match(c.would.shared, /今天腰有点疼别跟别人说啊/, '私聊的原话到群里的「如果」里还在');
    assert.match(c.would.shared, /跟老爹的私聊〔私聊里的/, '标注写在地方名上');
    assert.match(c.would.shared, /小明私聊里说的一句话啊/, '别的私聊也不过滤');
    assert.equal(countPrivateUnmarked(c.would, 'group'), 0);
  });
});

await test('桥接：提示被拒就不记；off 完全不写；on 现在也不改提示；off / shadow / on 三种提示一样（数字和令牌抹掉比）', async () => {
  const run = async (mode) => {
    let out;

    await withBridge(mode ? { elsewhereCompose: { mode } } : {}, async (h) => {
      seed(h, Date.now());
      await wakeAll(h);
      await wakeAll(h, 'replyCheck'); // 第二轮：真账（freshOnly、【你只有一个 · 新的】）照常起作用
      out = { prompts: promptsOf(h), log: readLog(h).length };
    });

    return out;
  };
  const off = await run('off');
  const shadow = await run('');
  const on = await run('on');

  assert.equal(off.log, 0);
  assert.equal(shadow.log, KEYS.length * 2);
  assert.equal(on.log, KEYS.length * 2, 'on 还没接，照影子跑');
  assert.deepEqual(shadow.prompts, off.prompts, 'shadow 跟 off 提示一字不差');
  assert.deepEqual(on.prompts, off.prompts, 'on 跟 off 提示一字不差');
  await withBridge({}, async (h) => {
    seed(h, Date.now());
    h.api.sessions.prompt = async () => ({ result: { ok: false, error: { code: 'x', message: 'y' } } });
    await h.deliverPrompt(GROUP_KEY, '', { wakeReason: 'ownerIdle' });
    assert.equal(readLog(h).length, 0, '没被接受的唤醒不算');
  });
});

await test('桥接：影子出错她照常被叫醒；不碰真账（第二次唤醒走的还是真账的「新的」）', async () => {
  const h = await bridgeHarness({
    config: CONFIG,
    globals: { fs: isolatedFs(), createElsewhereShadow: () => ({ active: () => true, noteWake() { throw new Error('影子炸了'); }, noteVia() { throw new Error('影子炸了'); } }) }
  });

  try {
    h.setMode('reserved2');
    seed(h, Date.now());
    const r = await h.deliverPrompt(GROUP_KEY, '', { wakeReason: 'ownerIdle' });

    assert.equal(r.ok, true);
    assert.equal(h.calls.prompts.length, 1);
    assert.deepEqual(await h.sessionLink.deliver({ sessionId: 'x', text: 't' }), { delivered: false, reason: 'test' });
  } finally { await h.close(); }
  await withBridge({}, async (h2) => {
    seed(h2, Date.now());
    await h2.deliverPrompt(GROUP_KEY, '', { wakeReason: 'ownerIdle' });
    const st = h2.getSocialV2State(GROUP_KEY);
    const board = JSON.stringify(st.boardSeen || {});

    h2.getSocialV2State(HOUSE_KEY).recentMessages.push({ sender: '老爹', userId: '1234567', isOwner: true, isSelf: false, text: '第二轮新说的这句话啊', plain: '第二轮新说的这句话啊', time: Date.now(), at: Date.now() });
    await h2.deliverPrompt(GROUP_KEY, '', { wakeReason: 'replyCheck' });
    const second = h2.calls.prompts[1].content.map((c) => c.text ?? '').join('');

    assert.match(second, /【你只有一个 · 新的】/);
    assert.match(second, /第二轮新说的这句话啊/);
    assert.ok(!second.includes('吃完啦三个菜给我吃美了今天'), '真账还在起作用：给过的不重发');
    assert.equal(JSON.stringify(st.boardSeen || {}), board);
    const recs = readLog(h2);

    assert.equal(recs.length, 2);
    assert.equal(recs[1].whole, false);
  });
});

await test('桥接：插话投递成功才记（同一个包装），记到对应会话；回合中途的也记；老大被插话递过的不算丢', async () => {
  const h = await bridgeHarness({
    config: { ...CONFIG, elsewhereCompose: { mode: 'shadow' } }, // 2026-11-26 默认关了，这组测影子本身
    globals: { fs: isolatedFs(), createSessionLink: () => ({ state: async () => ({ ok: true }), deliver: async (o) => ({ delivered: o.sessionId !== 'nope' }) }) }
  });

  try {
    h.setMode('reserved2');
    seed(h, Date.now());
    await h.deliverPrompt(GROUP_KEY, '', { wakeReason: 'ownerIdle' });
    const sid = h.state.sessions[GROUP_KEY];

    assert.equal((await h.sessionLink.deliver({ sessionId: sid, text: '【别处的你 · 刚刚】x\n▸ 小房子\n  [12:00] 老爹：这句是插话递进去的' })).delivered, true);
    assert.equal((await h.sessionLink.deliver({ sessionId: 'nope', text: '【别处的你 · 刚刚】x\n▸ 小房子\n  [12:00] 老爹：这句没递成' })).delivered, false);
    const via = readLog(h).filter((r) => r.kind === 'via');

    assert.equal(via.length, 1);
    assert.equal(via[0].via, 'i');
    assert.equal(via[0].place, 'group');
    assert.ok(h.elsewhereShadow.ledgerOf(GROUP_KEY).seen.has(keyOf('这句是插话递进去的', 10)));
    assert.ok(!h.elsewhereShadow.ledgerOf(GROUP_KEY).seen.has(keyOf('这句没递成', 10)));
  } finally { await h.close(); }
});

// ── 接线（源码）───────────────────────────────────────
await test('接线：只挂在投递成功之后；提示拼装函数里没有影子；import 行不带注释；姐姐跑成了才记、提示那行没动', () => {
  const bridge = fs.readFileSync(path.join(ROOT, 'src/bridge.js'), 'utf8');
  const sister = fs.readFileSync(path.join(ROOT, 'sister/sister.mjs'), 'utf8');
  const start = bridge.indexOf('  function buildWakePromptV2(key, reason) {');
  const end = bridge.indexOf('  function buildWakeReminderPromptV2(key) {');

  assert.ok(start > 0 && end > start);
  assert.ok(!/elsewhereShadow|noteElsewhere/.test(bridge.slice(start, end)), '拼提示的函数一个字没动');
  assert.ok(bridge.indexOf('accepted.result.ok') < bridge.indexOf('noteElsewhereShadowV2(key, opts.wakeReason, promptText, wakeBuiltAt)'));
  assert.ok(bridge.indexOf('commitSectionsV2(key); commitStateSeenV2(key);') < bridge.indexOf('noteElsewhereShadowV2(key, opts.wakeReason, promptText, wakeBuiltAt)'));
  assert.match(bridge, /^import \{ createElsewhereShadow, linkWithShadow, ownerRowsOf \} from '\.\/elsewhere-compose\.js';$/m);
  assert.match(sister, /^import \{ createElsewhereShadow \} from '\.\.\/src\/elsewhere-compose\.js';$/m);
  assert.match(sister, /prompt: carry \+ momNote \+ guardNote \+/, '提示那行照旧');
  assert.ok(sister.indexOf('r = await runClaude(proc, { onLine: liveLine') < sister.indexOf('sisterElsewhereShadow.noteWake('), '跑成了才记');
  assert.ok(sister.indexOf('st.sessions.main = r.sessionId;') < sister.indexOf('sisterElsewhereShadow.noteWake('));
  const harness = fs.readFileSync(path.join(ROOT, 'scripts/audit-bridge-harness.mjs'), 'utf8');

  assert.match(harness, /\.\.\.elsewhereComposeLib/);
});

console.log(failed ? `别处发生的事·影子：${passed} 项通过，${failed} 项失败` : `全部通过：${passed} 项`);
if (failed) process.exitCode = 1;
