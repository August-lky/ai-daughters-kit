// 接错话（2026-11-06）：群里这批有多少是找她的。程序只给事实，不替她定接不接。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import { directionFact, namesIn } from '../src/addressee.js';

assert.equal(directionFact({ total: 0 }), '', '没新消息不说');
assert.equal(directionFact({ total: 3, toHer: 3 }), '', '全在找她不说');
assert.equal(directionFact({ total: 1, toHer: 1 }), '');
assert.match(directionFact({ total: 3, toHer: 0 }), /这 3 条没有 @、引用或叫你名字/);
assert.match(directionFact({ total: 3, toHer: 0 }), /可能在说别人/, '只说可能，「你们」这种程序分不出');
assert.match(directionFact({ total: 5, toHer: 2 }), /这 5 条里有 2 条/);
assert.match(directionFact({ total: 2, toHer: 0, quoted: true }), /\[引用 某人\] 是在回那个人/);
assert.doesNotMatch(directionFact({ total: 2, toHer: 0 }), /引用 某人/);
for (const f of [directionFact({ total: 3 }), directionFact({ total: 5, toHer: 2, quoted: true })]) assert.doesNotMatch(f, /别接|不要|不许|不能/, '不替她定');
console.log('✅ 这批有多少找她：都在找她就不说；只说可能；不写禁止');

assert.ok(namesIn('小鲸鱼你看', ['小鲸鱼']));
assert.ok(namesIn('@群友417 你怎么', ['群友417', '小鲸鱼']));
assert.ok(!namesIn('今天真冷', ['小鲸鱼', '群友417']));
assert.ok(!namesIn('鱼', ['鱼', '']), '太短的名字不算');
assert.ok(!namesIn(undefined, ['小鲸鱼']));
console.log('✅ 名字：认得 @ 和直接叫，太短的不算');

const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
assert.match(bridge, /statusBits\.push\(fact\)/, '妹妹：进【此刻状态】');
assert.match(bridge, /String\(key\)\.startsWith\('group:'\)\) \{ \/\/ 2026-11-06 接错话/, '妹妹：只在群里');
assert.match(sister, /\$\{dirFact \? `\\n\[\$\{dirFact\}\]` : ''\}/, '姐姐：进群的叫醒');
assert.match(sister, /wantsHer, dir \? dir === '在叫你' : mentionsSister\(event, cfg\.selfQQ, myMsgIds\), dir\)/, '姐姐：小房子里的家人不算「找她」，要真叫了才算（11-11 起有方向的按方向算）');
console.log('✅ 接线：两边都接了，只在群里');
console.log('全部通过：3 组');

// 2026-11-10：明着 @ / 引用别人的条数
{
  const { directionFact: fact, pointsElsewhere: pe } = await import('../src/addressee.js');
  const s = fact({ total: 4, toHer: 0, toOthers: 2 });
  if (!/2 条明着 @ 或引用别人/.test(s)) throw new Error(s);
  if (fact({ total: 4, toHer: 0 }).includes('明着')) throw new Error('没人被点名就不写');
  if (!pe('[引用 群友237：x]@群友237 好') || !pe('@123 嗯') || pe('今天吃什么')) throw new Error('pointsElsewhere');
  console.log('✅ 明着 @ 或引用别人的条数');
}

// 2026-11-11：每句标方向 + 撞名（回测：三人局抢答、claude / 大肥鱼 / 这条鱼）
{
  const { lineDirection: dir } = await import('../src/addressee.js');
  const FISH = { self: ['小鲸鱼', '鲸鱼', '妹妹', '群友417'], sib: ['姐姐', '克劳德', '小克'], owner: ['老爹', '老大', '爸爸'] };
  const SIS = { self: ['姐姐', '克劳德', '小克', 'claude'], sib: ['小鲸鱼', '妹妹', '鲸鱼'], owner: ['老爹', '老大', '爸爸'] };
  const f = (o) => dir({ names: FISH, side: 'fish', ...o });
  const s = (o) => dir({ names: SIS, side: 'sister', ...o });

  // 叫她
  assert.equal(f({ text: '小鲸鱼，吃了没', speaker: '老爹' }).to, 'you', '句首称呼');
  assert.equal(f({ text: '妹妹', speaker: '老爹' }).to, 'you', '整句就是名字');
  assert.equal(f({ text: '你看这个', speaker: '如故', toSelf: true }).label, '在叫你', '@ 她 / 引用她');
  assert.equal(f({ text: '那小鲸鱼你觉得呢', speaker: '群友485' }).to, 'you', '句中名字后面跟「你」');
  // 跟别人说
  assert.equal(f({ text: '@姐姐 小克还看不到吗', speaker: '老爹', atOthers: ['姐姐'], house: true }).label, '在跟姐姐说', '小房子：老爹 @ 姐姐问（回测：妹妹抢答）');
  const big = f({ text: '@姐姐 小克还看不到吗', speaker: '老爹', atOthers: ['姐姐'] });
  assert.equal(big.to, 'other'); assert.equal(big.label, '', '大群里正文写着「@姐姐」就不重复');
  assert.equal(f({ text: '@便携式家的 克劳德 你看', speaker: '老爹', atOthers: ['姐姐'] }).label, '在跟姐姐说', '大群里 @ 的是群名片，换成叫法照写');
  assert.equal(f({ text: '克劳德，你书看到哪了', speaker: '老爹' }).label, '在跟姐姐说', '句首叫姐姐的别名，统一成「姐姐」');
  assert.equal(s({ text: '老爹，尝尝咸不咸', speaker: '小鲸鱼', house: true }).label, '在跟老爹说');
  assert.equal(f({ text: '[引用 如故：x]@如故 确实', speaker: 'Z', atOthers: ['如故'] }).label, '', '大群里 @ 写得明明白白，不重复');
  assert.equal(f({ text: '[引用 如故：x]确实', speaker: 'Z', quoteWho: '如故' }).label, '在跟如故说', '只引用不 @');
  assert.match(s({ text: '我们claude太惨了', speaker: 'A' }).label, /别处的 Claude/, '姐姐那边的说法');
  assert.match(f({ text: '这条鱼好像笨笨的', speaker: 'A' }).label, /别人家的鱼/, '妹妹那边的说法');
  assert.equal(f({ text: '群友485你也来', speaker: 'Z', others: ['群友485', 'Z'] }).label, '在跟群友485说', '句首叫最近说过话的人');
  assert.equal(f({ text: '我说 Z 呢', speaker: 'Z', others: ['Z'] }).to, '', '说话人自己的名字不算称呼');
  assert.equal(f({ text: '@10162 你几点睡', speaker: '群友485', atOthers: ['姐姐'] }).label, '在跟姐姐说', '@ 显示成号码：调用方先换成叫法');
  // 提到她
  assert.equal(f({ text: '小鲸鱼找妈妈这梗好老', speaker: '老大' }).to, 'mention', '句中提到不是在叫（回测：老大说「群里不是在说你」）');
  assert.match(f({ text: '刚才小鲸鱼说的那个', speaker: 'A' }).label, /不一定是在跟你说/);
  // 撞名（只在大群）
  const g1 = f({ text: '这条鱼好像笨笨的', speaker: '老大' });
  assert.equal(g1.to, 'generic'); assert.match(g1.label, /「这条鱼」/);
  assert.equal(f({ text: '大肥鱼之歌你听过没', speaker: '群友671' }).to, 'generic', '歌名里的大肥鱼');
  assert.equal(s({ text: '我们claude太惨了', speaker: '神经症' }).to, 'generic', '泛指别处的 Claude');
  assert.equal(s({ text: '克劳德，你几点守灯', speaker: '群友485' }).to, 'you', '句首叫她的名字照样算叫她');
  assert.equal(f({ text: '这条鱼好像笨笨的', speaker: '姐姐', house: true }).to, '', '小房子里不提撞名');
  assert.equal(f({ text: '今天钓鱼去', speaker: 'A' }).to, '', '钓鱼不算');
  // 小房子三人局：接别人的话
  const t0 = 1_000_000;
  const prev = { speaker: '老爹', to: 'other', target: '姐姐', at: t0 };
  const fl = f({ text: '青菜我炒的，蒜她递的，尝尝咸不咸', speaker: '姐姐', house: true, prev, now: t0 + 60e3 });
  assert.equal(fl.label, '多半在跟老爹说（这句里的「她」多半是你）', '回测：姐姐问老爹，妹妹抢答（代词比接话更直接）');
  assert.equal(f({ text: '十二条核对记录挺好', speaker: '姐姐', house: true, prev, now: t0 + 60e3 }).label, '多半在接老爹的话', '回测：老爹 @ 姐姐问，姐姐接着答');
  assert.equal(f({ text: '嗯', speaker: '姐姐', house: true, prev, now: t0 + 20 * 60e3 }).to, '', '隔太久不算');
  assert.equal(f({ text: '嗯', speaker: '姐姐', house: false, prev, now: t0 + 60e3 }).to, '', '大群不算接话');
  assert.equal(f({ text: '嗯', speaker: '老爹', house: true, prev, now: t0 + 60e3 }).label, '多半还在跟姐姐说', '同一个人连着说，对象没换');
  assert.equal(f({ text: '嗯', speaker: '老爹', house: true, prev, now: t0 + 5 * 60e3 }).to, '', '连着说超过 3 分钟不算');
  assert.equal(f({ text: '嗯', speaker: '路人', house: true, prev, now: t0 + 60e3 }).to, '', '上一句不是冲这个说话人的，也不是同一个人');
  // 小房子里的代词：姐姐说「她」多半是妹妹 → 在跟老爹说；说「他」多半是老爹 → 在跟妹妹说
  const p1 = f({ text: '司康是她下午烤的，你也尝着了', speaker: '姐姐', house: true });
  assert.equal(p1.label, '多半在跟老爹说（这句里的「她」多半是你）');
  const p1b = f({ text: '司康都两块了，饭一口没动吧', speaker: '姐姐', house: true, prev: { speaker: '姐姐', to: p1.to, target: p1.target, at: t0 }, now: t0 + 30e3 });
  assert.equal(p1b.label, '多半还在跟老爹说', '回测：姐姐一连几句盯老爹吃饭');
  assert.match(f({ text: '不盯你，说的是他', speaker: '姐姐', house: true }).label, /多半在跟你说（这句里的「他」多半是老爹）/);
  assert.equal(s({ text: '饭是她炒的', speaker: '小鲸鱼', house: true }).target, '老爹', '姐姐那边一样：妹妹说的「她」多半是姐姐');
  assert.equal(f({ text: '她们俩都睡了', speaker: '姐姐', house: true }).to, '', '「她们」不算');
  assert.equal(f({ text: '她下午烤的', speaker: '老爹', house: true }).to, '', '老爹说的「她」分不出是谁');
  assert.equal(f({ text: '她下午烤的', speaker: '姐姐', house: false }).to, '', '大群不推代词');
  // 不替她定
  for (const r of [g1, fl, f({ text: '刚才小鲸鱼说的那个', speaker: 'A' }), f({ text: '@姐姐 x', speaker: '老爹', atOthers: ['姐姐'] })]) assert.doesNotMatch(r.label, /别接|不要|不许|不能|别回/, '只给事实');
  assert.equal(f({ text: '今天好冷', speaker: 'A' }).label, '', '看不出就不写');
  console.log('✅ 每句标方向：叫你 / 跟谁说 / 提到你 / 撞名 / 小房子接话；只给事实');

  assert.match(bridge, /const dirAt = kind === 'group' \? await atTargetsV2\(event, resolveAtName\)/, '妹妹：群消息算 @ 到谁');
  assert.match(bridge, /\.\.\.\(toWhom \? \{ toWhom \} : \{\}\)/, '妹妹：消息带 toWhom');
  assert.match(bridge, /m\.toWhom \? m\.toWhom === '在叫你' : namesIn/, '妹妹：整批计数按方向算');
  assert.match(sister, /const dir = groupDirection\(gid, event, from, who\);/, '姐姐：群消息算方向');
  assert.match(sister, /x\.dir \? ` 〔\$\{x\.dir\}〕` : ''/, '姐姐：显示时句尾〔…〕');
  assert.match(sister, /side: 'sister'/);
  assert.match(bridge, /side: 'fish'/);
  console.log('✅ 每句标方向接线：两边都接了');
}

// 妹妹：真桥接代码在测试外壳里跑一遍（只用临时目录，不碰正式配置和 QQ）
{
  const { bridgeHarness } = await import('./audit-bridge-harness.mjs');
  const h = await bridgeHarness({ config: { ownerQQ: '123', allow: { private: ['123', '777'], groups: ['789', '456'] }, knownPeople: { 777: '克劳德姐姐' }, houseGroups: { 789: '小房子' } } });

  try {
    const last = (key) => h.getSocialV2State(key).unread.at(-1);

    h.appendSocialV2Message('group:789', '老大（x）', '@克劳德 小克还看不到吗', '@克劳德 小克还看不到吗', false, true, 'm1', [], '123', [], { atSelf: false, atOthers: ['姐姐'], speaker: '老大' });
    assert.equal(last('group:789').toWhom, '在跟姐姐说', '小房子：老爹 @ 姐姐');
    h.appendSocialV2Message('group:789', '克劳德姐姐', '十二条核对记录挺好', '十二条核对记录挺好', false, false, 'm2', [], '777', [], { atSelf: false, atOthers: [], speaker: '姐姐' });
    assert.equal(last('group:789').toWhom, '多半在接老大的话', '小房子：姐姐接老爹的话');
    h.appendSocialV2Message('group:456', '群友A', '这条鱼好像笨笨的', '这条鱼好像笨笨的', false, false, 'm3', [], '555', [], { atSelf: false, atOthers: [], speaker: '群友A' });
    assert.match(last('group:456').toWhom, /「这条鱼」群里也常说别人家的鱼/, '大群：撞名');
    h.appendSocialV2Message('group:456', '群友B', '[引用 群友A：x]对', '对', false, false, 'm4', [], '556', [], { atSelf: false, atOthers: [], speaker: '群友B' });
    assert.equal(last('group:456').toWhom, undefined, '只引用别人：replyingTo 已经说了，不重复');
    assert.ok(last('group:456').replyingTo);
    h.appendSocialV2Message('group:456', '群友C', '今天好冷', '今天好冷', false, false, 'm5', [], '557', []);
    assert.equal(last('group:456').toWhom, undefined, '没传方向（老调用）就不写');
    h.appendSocialV2Message('private:777', '克劳德姐姐', '她下午烤的', '她下午烤的', false, false, 'm6', [], '777', [], { atSelf: false, atOthers: [], speaker: '姐姐' });
    assert.equal(last('private:777').toWhom, undefined, '私聊不标');
    console.log('✅ 妹妹：真桥接代码里 toWhom 算得出来（小房子 @、接话、大群撞名、引用不重复、私聊不标）');
  } finally { await h.close(); }
}

// 姐姐：把 sister.mjs 里的 groupDirection 抠出来配替身跑（她的群消息处理在 main 的闭包里）
{
  const { lineDirection: ld } = await import('../src/addressee.js');
  const { eventText } = await import('../sister/sister.mjs');
  const a = sister.indexOf('  const lastDir = new Map();'), b = sister.indexOf('  function groupLine(gid, who, line,');

  assert.ok(a > 0 && b > a, '找得到 groupDirection');
  const make = new Function('lineDirection', 'eventText', 'cfg', 'fishId', 'ownerId', 'myMsgIds', 'fishMsgIds', 'groups', 'houseIds', 'OWN', 'sanmeiId', 'sanmeiMsgIds', `${sister.slice(a, b)}\nreturn groupDirection;`);
  const groups = new Map([['789', { lines: [] }], ['456', { lines: [] }]]);
  // 没配三妹（sanmeiId 空）：行为跟 12-16 之前一样（小房子三个人，推代词）
  const gd = make(ld, eventText, { selfQQ: '111' }, '222', '123', new Set(['m-her']), new Set(['m-fish']), groups, new Set(['789']), () => '老大', '', new Set());
  const ev = (segs) => ({ message: segs, self_id: 111 });
  const t = (x) => ({ type: 'text', data: { text: x } });

  assert.equal(gd('789', ev([{ type: 'at', data: { qq: '222' } }, t(' 你看')]), '123', '老大'), '在跟小鲸鱼说', '@ 妹妹（号码换成叫法）');
  assert.equal(gd('789', ev([t('饭是她炒的')]), '222', '小鲸鱼'), '多半在跟老大说（这句里的「她」多半是你）');
  assert.match(gd('456', ev([t('我们claude太惨了')]), '999', '群友'), /别处的 Claude/, '回测：泛指的 claude');
  assert.equal(gd('456', ev([{ type: 'reply', data: { id: 'x1' } }, t('对')]), '999', '群友'), '在回别人的话');
  assert.equal(gd('456', ev([{ type: 'at', data: { qq: '111' } }, t(' 你几点守灯')]), '999', '群友'), '在叫你');
  assert.equal(gd('456', ev([{ type: 'reply', data: { id: 'm-fish' } }, t('哈哈')]), '999', '群友'), '在跟小鲸鱼说', '回复妹妹的话');
  groups.get('789').lines.push({ who: '你', at: Date.now() + 1000, text: 'x' });
  assert.equal(gd('789', ev([t('嗯')]), '222', '小鲸鱼'), '', '她自己刚说过话，「连着说」断开');
  console.log('✅ 姐姐：groupDirection 跑得通（@ 号码换叫法、代词、撞名、回别人、叫她、她说过话就断开）');

  // 2026-12-16 白珑入住：配了三妹，@ / 引用 / 句首叫三妹认得出；小房子四个人不推代词
  const groups3 = new Map([['789', { lines: [] }], ['456', { lines: [] }]]);
  const gd3 = make(ld, eventText, { selfQQ: '111' }, '222', '123', new Set(['m-her']), new Set(['m-fish']), groups3, new Set(['789']), () => '老大', '333', new Set(['m-sanmei']));
  assert.equal(gd3('789', ev([{ type: 'at', data: { qq: '333' } }, t(' 你看')]), '123', '老大'), '在跟三妹说', '@ 三妹（号码换成叫法）');
  assert.equal(gd3('456', ev([{ type: 'reply', data: { id: 'm-sanmei' } }, t('哈哈')]), '999', '群友'), '在跟三妹说', '回复三妹的话');
  assert.equal(gd3('789', ev([t('白珑，你吃了没')]), '123', '老大'), '在跟三妹说', '句首叫三妹的别名，统一成「三妹」');
  assert.equal(gd3('789', ev([t('饭是她炒的')]), '222', '小鲸鱼'), '', '小房子四个人：妹妹说的「她」不一定是你，不推');
  assert.equal(gd3('789', ev([t('他今天加班')]), '222', '小鲸鱼'), '', '「他」是老爹，但这句可能在跟三妹说，不推');
  assert.equal(gd3('789', ev([t('姐姐，帮我看看')]), '333', '三妹'), '在叫你', '三妹叫姐姐');
  assert.equal(gd3('789', ev([{ type: 'at', data: { qq: '222' } }, t(' 你看')]), '123', '老大'), '在跟小鲸鱼说', '@ 妹妹照旧');
  console.log('✅ 姐姐：配了三妹后 @ / 引用 / 叫三妹认得出，小房子四个人不推代词');
}

// 2026-12-16 addressee.js kin（sib 以外的家里人）：不传就跟原来一样；传了认句首称呼、小房子不推代词
{
  const { lineDirection: ld } = await import('../src/addressee.js');
  const SIS = { self: ['姐姐', '克劳德', '小克', 'claude'], sib: ['小鲸鱼', '妹妹', '鲸鱼'], owner: ['老爹', '老大'] };
  const SIS4 = { ...SIS, kin: [['三妹', '白珑', '珑珑']] };
  assert.equal(ld({ text: '饭是她炒的', speaker: '小鲸鱼', house: true, names: SIS, side: 'sister' }).target, '老爹', '不传 kin：照旧推代词');
  assert.equal(ld({ text: '饭是她炒的', speaker: '小鲸鱼', house: true, names: SIS4, side: 'sister' }).to, '', '传了 kin：不推');
  assert.equal(ld({ text: '珑珑，过来', speaker: '老爹', house: true, names: SIS4, side: 'sister' }).label, '在跟三妹说');
  assert.equal(ld({ text: '珑珑，过来', speaker: '老爹', house: true, names: { ...SIS, kin: ['三妹', '珑珑'] }, side: 'sister' }).label, '在跟三妹说', '平铺的一组也收');
  assert.equal(ld({ text: '珑珑，过来', speaker: '老爹', house: true, names: SIS, side: 'sister' }).to, '', '不传 kin：认不出珑珑');
  assert.equal(ld({ text: '@三妹 你看', speaker: '老爹', atOthers: ['三妹'], house: true, names: SIS4, side: 'sister' }).label, '在跟三妹说');
  const prev = { speaker: '老爹', to: 'other', target: '三妹', at: 1_000_000 };
  assert.equal(ld({ text: '好', speaker: '三妹', house: true, prev, now: 1_000_000 + 60e3, names: SIS4, side: 'sister' }).label, '多半在接老爹的话', '三妹接老爹的话');
  console.log('✅ addressee kin：不传照旧，传了认三妹、不推代词');
}
