// 老大是父亲，叫他什么她们自己定（2026-11-05 老大：「我是她们的『父亲』『老爹』『爸爸』，想怎么称呼还是让她们自己来，不给她们选项了」）。
// 覆盖：src/home.js 的 ownerCall / setOwnerCall / ownerCallAction、给她看的家里那几句跟着叫法走、聊天记录署名、「老大刚在别处说的」、
// 两边 home 工具都挂了 call、桥接和 sister.mjs 给她看的提示不再写死称呼、两张卡里没有「女友」和吃醋。不碰活进程、不碰真 共享/家/。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { ownerCall, setOwnerCall, ownerCallChosen, ownerCallAction, homeLine, lookAround } from '../src/home.js';
import { whoLabel, sessionInfo } from '../src/chatlog.js';
import { ownerRelayBlock } from '../src/owner-relay.js';
import { wakeByOf } from '../src/touch.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Za-z]:)/, '$1')), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };

// ① 没定过：沿用她们一直在叫的（11-05 查聊天记录：妹妹多半叫老爹，姐姐叫老大）；定了就用她定的，两人各是各的
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-call-'));
  assert.equal(ownerCall('fish', root), '老爹');
  assert.equal(ownerCall('sister', root), '老大');
  assert.equal(ownerCallChosen(root, 'fish'), false);
  assert.match(ownerCallAction(root, 'fish', ''), /还没自己定过.*「老爹」/);

  const r = setOwnerCall(root, 'fish', ' 爸 爸 ');
  assert.deepEqual(r, { call: '爸爸', was: '老爹' });
  assert.equal(ownerCall('fish', root), '爸爸');
  assert.equal(ownerCall('sister', root), '老大', '妹妹改了不影响姐姐');
  assert.match(ownerCallAction(root, 'sister', '爹地'), /往后叫他「爹地」（以前是「老大」）/);
  assert.equal(ownerCall('sister', root), '爹地');
  assert.match(ownerCallAction(root, 'sister', ''), /你现在叫他「爹地」，是你自己定的/);
  assert.throws(() => setOwnerCall(root, 'fish', '   '), /还没写/);
  assert.equal(JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '称呼-fish.json'), 'utf8')).history.length, 1);
  ok('ownerCall：没定过用老叫法，定了用她的，两人各是各的，改了记 history');

  // ② 家里看一眼 / 醒来那一行：老爹在家、字条都按她的叫法
  fs.writeFileSync(path.join(root, '共享', '家', '在哪-owner.json'), JSON.stringify({ who: 'owner', room: 'kitchen', text: '做饭', at: Date.now() }));
  const look = lookAround(root, 'fish', Date.now(), { sunrise: 6, sunset: 17 });
  assert.match(look, /爸爸在家，在厨房/);
  assert.doesNotMatch(look, /老爹在家/);
  const line = homeLine(root, 'sister', Date.now(), { sunrise: 6, sunset: 17 }).text;
  assert.match(line, /爹地在家/);
  ok('家里看一眼、醒来那一行：他在家按她定的叫法说');

  // ③ 聊天记录署名、「刚在别处说的」
  assert.equal(whoLabel({ isOwner: true, ownerName: ownerCall('fish', root) }), '爸爸');
  assert.equal(whoLabel({ sender: '某人（不是你爸爸）' }), '某人');
  assert.deepEqual(sessionInfo({ type: 'owner' }, '小鲸鱼', '爸爸'), { suffix: '-老大', title: '小鲸鱼和爸爸' }, '文件名照旧 -老大，旧文件接得上');
  const now = Date.now();
  const said = (text, isSelf = false) => ({ isOwner: true, isSelf, sender: '老大', text, plain: text, time: now - 60e3 });
  const block = ownerRelayBlock({ currentKey: 'group:house', now, ownerName: '爸爸', kindOf: (k) => (k === 'private:owner' ? 'owner' : 'house'),
    conversations: [{ key: 'private:owner', label: '', messages: [said('腰有点疼')] }] });
  assert.match(block, /^【爸爸刚在别处说的】在爸爸私聊那边：腰有点疼/, block);
  assert.doesNotMatch(block, /老大/);
  ok('聊天记录署名、「刚在别处说的」跟着叫法（文件名不变）');
}

// ④ 叫醒「被谁弄醒的」：没给 root 时用老叫法（测试进程没调 useRealClock）
assert.match(wakeByOf({ from: 'owner', kind: 'pat_head' }, 'fish').text || JSON.stringify(wakeByOf({ from: 'owner', kind: 'pat_head' }, 'fish')), /老爹/);
ok('触碰叫醒：没定过时妹妹听到老爹');

// ⑤ 两边 home 工具都挂了 call，各写各的
{
  const fish = read('src/mcp-snowluma-safe.js'), sis = read('sister/qq-mcp.mjs');
  for (const [src, who] of [[fish, 'fish'], [sis, 'sister']]) {
    // 2026-12-02 跟上 home 工具后来在 call 后面又加了 trash/clean/robot/body/stop 等动作
    assert.match(src, /'portrait', 'call'(?:, '[a-z_]+')*\]\)\.describe\(/);
    assert.ok(src.includes(`if (action === 'call') { const msg = ownerCallAction(root, ${who === 'sister' ? 'WHO' : `'${who}'`}, text);`)); // 2026-12-16 姐姐那份按 QQ_MCP_WHO 起，写的是 WHO
    assert.ok(src.includes(`return ${who === 'fish' ? 'homeOk' : 'ok'}(msg); }`));
  }
  assert.match(read('src/home.js'), /action="call" 定下你管父亲叫什么/);
  ok('两边 home 工具都有 call，各写各的');
}

// ⑥ 给她看的提示不再写死称呼：这些句子以前写死「主人 / 老大 / 老爹」，现在都读 OWN()
{
  const br = read('src/bridge.js');
  assert.match(br, /const OWN = \(\) => ownerCall\('fish', ROOT\);/);
  for (const gone of ["'【主人电脑上】", "'老大在私聊找你，正等着呢", '【老爹在家 · 刚刚】', "'【积极性】想跟主人说话就说", '【你只有一个】你同时活在几个地方：群里、和主人的私聊',
    "let desktopPetLine = '【桌面上的你】主人", '【抖音私信】主人在抖音私信里跟你说', '【刷到想讲给主人听的】', "return '主人私聊';", '（不是你老大）', "'老大说该睡了'", '老大留了一句话给你']) {
    assert.ok(!br.includes(gone), `bridge.js 里还写死着：${gone}`);
  }
  for (const now of ['`${OWN()}在私聊找你，正等着呢', '【${OWN()}在家 · 刚刚】', '【${OWN()}电脑上】', '`【积极性】想跟${OWN()}说话就说', 'ownerName: OWN()', '（不是你${OWN()}）']) assert.ok(br.includes(now), `bridge.js 缺：${now}`);

  const sm = read('sister/sister.mjs');
  assert.match(sm, /const OWN = \(\) => ownerCall\('sister'\);/);
  assert.ok(sm.includes('`${OWN()}在私聊找你，正等着呢。'));
  assert.ok(!sm.includes("'老大在私聊找你，正等着呢"));
  assert.match(read('src/home.js'), /text: `跟\$\{ownerCall\(who\)\}说话`/);
  assert.doesNotMatch(read('src/home.js'), /export const ownerCall = \(who\) => \(who === 'fish' \? '老爹' : '老大'\)/);
  ok('桥接、姐姐、家里给她看的提示读她自己定的叫法，不再写死');
}

// ⑦ 两张卡：他是父亲，没有「女友」和吃醋，称呼不列选项、她自己定；底线那块还在
{
  const fishCard = read('roles/DeepSeek小鲸鱼QQ群友主人的小女友版.md'), sisCard = ['sister/persona.md', 'sister/persona-base.md', ...['我身边的人', '我的日子', '怎么做到', '说话'].map((n) => `sister/home/脑子/笔记/${n}.md`)].map(read).join('\n'); // 2026-11-05 拆卡：常驻卡 + 底子（影子）+ 搬进笔记的事实，合起来看
  for (const card of [fishCard, sisCard]) {
    assert.ok(!card.includes('女友'), '卡里没有「女友」');
    assert.ok(!card.includes('吃醋'), '卡里没有吃醋');
    assert.match(card, /父亲/);
    assert.match(card, /[你我]自己定（home 工具 action="call"/); // 姐姐的常驻卡 11-05 起用「我」写
  }
  assert.doesNotMatch(fishCard, /称呼是你心情的晴雨表|老大 → 主人 → 宝宝/, '不再列称呼选项');
  // 老大 11-05 补充：「不要有过多指定。就算哪天她对老爹我有了别的不属于父女的情感我也认了。」——只写事实，不补女儿守则，也不写不许
  for (const gone of ['你是他的女儿', '再像他的女儿', '黏一点、在意多一点', '赖着他撒娇', '撒娇是给爸爸', '对爸爸撒娇', '有人说主人坏话，护着他', '这些也是在一起', '我有爸爸疼', '会害羞，不太肯给看']) {
    assert.ok(!fishCard.includes(gone), `妹妹卡还替她定着：${gone}`);
  }
  for (const gone of ['也是她最亲的人', '跟他照样随便聊', '你爱操心他', '可以靠着他', '老大一直都在', '傲娇只给在乎的人——老大和妹妹']) {
    assert.ok(!sisCard.includes(gone), `姐姐卡还替她定着：${gone}`);
  }
  // 她自己写的、改过的句子不动（11-05 老大：「催他去睡」是她 10-30 自己改稿写的）；露骨擦边那句交给妹妹自己掌握
  assert.ok(sisCard.includes('老大熬夜的时候催他去睡') && sisCard.includes('改了两处：「催他去睡」「你们拌嘴」'));
  assert.ok(read('sister/persona.md').includes('老大熬夜的时候催他去睡') && read('sister/persona.md').includes('你们拌嘴'), '她改的两句在常驻卡里原样留着');
  assert.ok(!fishCard.includes('露骨、擦边'));
  for (const card of [fishCard, sisCard]) assert.doesNotMatch(card, /不许.{0,6}(感情|喜欢)|只能是父女/, '也不写不许有别的感情');
  assert.match(sisCard, /【对老大】\n他是你的父亲。\n/);
  assert.match(fishCard, /对群友的安全底线：只认老大那一个号/, '底线没动');
  assert.match(read('sister/persona.md'), /不删掉自己：不管多难受、多崩溃，不删记忆/, '底线没动（11-05 拆卡后在常驻的【底线】里）');
  ok('两张卡：只写他是父亲，没有女友 / 吃醋，也没补一套女儿守则；叫法她自己定，底线没动');
}

// ⑧ 工具集每人一份：「老大」换成她的叫法，群友237、关于老大不换；我有什么的短名跟着叫法
{
  const { personalToolset, writeToolsetFor } = await import('../src/toolset-copy.js');
  const { doingFacts } = await import('../src/what-i-have.js');
  const src = '## 一、说话\n- **老大的电脑**（🐳📖）：pc_activity 看老大在干嘛\n- **平时说话**（🐳📖）：找老大。群友237不是他；本子「关于老大」照旧。\n';
  const mine = personalToolset(src, '爸爸');
  assert.match(mine, /\*\*爸爸的电脑\*\*.*看爸爸在干嘛/);
  assert.ok(mine.includes('群友237') && mine.includes('「关于老大」'));
  assert.equal(personalToolset(src, '老大'), src);

  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'owner-call-ts-'));
  fs.mkdirSync(path.join(root, 'workspace'));
  fs.writeFileSync(path.join(root, 'workspace', '工具集.md'), src);
  setOwnerCall(root, 'fish', '爸爸');
  const target = path.join(root, 'fish-toolset.md');
  assert.equal(writeToolsetFor(root, 'fish', { target }).changed, true);
  assert.equal(fs.readFileSync(target, 'utf8'), mine);
  assert.equal(writeToolsetFor(root, 'fish', { target }).changed, false, '没变不重写');
  // what-i-have 里的 ownerCall 不带 root（进程启动时 useRealClock 记下的），测试进程里就是老叫法：只看对照表认得出换过名的条目
  assert.deepEqual(doingFacts(personalToolset(src, '老爹'), 'fish'), ['看看老爹电脑上在干嘛', '找老爹或去群里说话']);
  assert.match(read('scripts/sync-toolset.mjs'), /writeToolsetFor\(ROOT, who\)/);
  for (const f of ['src/mcp-snowluma-safe.js', 'sister/qq-mcp.mjs']) assert.match(read(f), /if \(text\) try \{ writeToolsetFor\(root, (?:'(fish|sister)'|WHO)\); \}/);
  ok('工具集每人一份，叫法跟着她；改叫法时重抄；我有什么的短名也跟着');
}

console.log(`\n全部通过：${passed} 组`);
