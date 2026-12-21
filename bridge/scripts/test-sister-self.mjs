// 2026-11-05 姐姐的自我：黑话学习（一次性进程版）、镜子 + 我做过的事、卡上底子的影子、拆卡后的系统设定。全离线，不调模型。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createSlangLoop, mergeSlangStores, knownSlang, slangBlockText } from '../src/slang-loop.js';
import { createSelfMirror, pickMirrorLines, SELF_MIRROR_TOOL } from '../src/self-mirror.js';
import { cardShadowDay, appendCardShadow, wantShadow, CARD_SIGNALS } from '../src/self-shadow.js';
import { createBrains } from '../src/brains.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sister-self-'));
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

// ── 黑话：照妹妹的规则学（窗口够数才抽、冷却、第 1/3/8 次见考究、只存确认的解释），存她自己那份 ──
{
  const file = path.join(work, 'slang.json');
  const fishFile = path.join(work, 'fish-slang.json');
  fs.writeFileSync(fishFile, JSON.stringify([
    { content: '绷不住', meaning: '忍不住笑或情绪崩了', status: 'candidate', count: 9, lastInferenceCount: 8 },
    { content: '没查过', status: 'candidate', count: 30 },
    { content: '被拒的', meaning: 'x', status: 'rejected', count: 99, lastInferenceCount: 2 }
  ]));
  const before = fs.readFileSync(fishFile, 'utf8');
  let t = 0;
  const asks = [], researches = [];
  const loop = createSlangLoop({
    file, also: [fishFile], cfg: { extractMinMessages: 3, extractCooldownMs: 1000 }, now: () => t,
    ask: async (p) => { asks.push(p); return '先说一句 [1] 然后：[{"content":"典","source_id":"1"},{"content":"乐","source_id":"2"}]'; },
    research: async (p) => { researches.push(p); return '[{"content":"典","meaning":"太典型了","usage":"吐槽","confirmed":true},{"content":"乐","meaning":"不确定","confirmed":false}]'; }
  });
  assert.equal(loop.feed('group:1', '甲', '典'), false, '不够 3 条不抽');
  assert.equal(loop.feed('group:1', '乙', '/help'), false, '命令不学');
  loop.feed('group:1', '乙', '乐');
  assert.equal(loop.feed('group:1', '丙', '典中典'), true, '够数就排一次');
  await loop.idle();
  assert.equal(asks.length, 1);
  assert.match(asks[0], /群聊黑话学习器/, '用的是妹妹那份抽取提示');
  assert.equal(loop.feed('group:1', '丁', '再来'), false, '冷却里不再排');
  t = 5000;
  for (const x of ['a1', 'a2', 'a3']) loop.feed('group:1', '戊', x);
  await loop.idle();
  assert.equal(asks.length, 2);
  assert.equal(researches.length, 1, '第一次见就考究，第 2 次不再查（2026-12-03）');
  const saved = JSON.parse(fs.readFileSync(file, 'utf8'));
  const dian = saved.find((e) => e.content === '典');
  assert.equal(dian.meaning, '太典型了');
  assert.equal(dian.lastInferenceCount, 1);
  assert.equal(saved.find((e) => e.content === '乐').meaning, '', '没确认的不写解释');
  assert.equal(fs.readFileSync(fishFile, 'utf8'), before, '妹妹那份只读不写');
  const block = loop.block();
  assert.match(block, /典：太典型了/);
  assert.match(block, /绷不住：忍不住笑/, '合上妹妹查过意思的');
  assert.ok(!/没查过|被拒的/.test(block), '没查过意思的、被拒的不给');
  assert.match(block, /用不用、学不学你自己定/);
  const merged = mergeSlangStores([{ content: 'x', count: 1, meaning: '' }], [{ content: 'x', count: 2, meaning: 'm', lastInferenceCount: 2 }]);
  assert.equal(merged[0].count, 3);
  assert.equal(knownSlang(merged).length, 1);
  assert.equal(slangBlockText([]), '');
  // 抽取出错：下次照样能学
  const bad = createSlangLoop({ file: path.join(work, 's2.json'), cfg: { extractMinMessages: 1, extractCooldownMs: 0 }, ask: async () => { throw new Error('网断了'); } });
  bad.feed('group:2', 'a', '嗯嗯');
  await bad.idle();
  assert.equal(bad.feed('group:2', 'a', '嗯嗯嗯'), true);
  await bad.idle();
  ok('黑话：够数才抽、冷却、第一次见就考究、只存确认的解释；存她自己那份，妹妹那份只读；黑话表合两边查过意思的');
}

// ── 镜子 + 我做过的事 ──
{
  const brains = createBrains(work).brainOf('sister');
  const lines = [
    { to: '老大', text: '去睡，别熬了' }, { to: '老大', text: '嗯' }, { to: '老大', text: '你看这个 https://x.com/a 好不好玩' },
    { to: '小房子', text: '（揉了揉她的头）' }, { to: '小房子', text: '你又把饭剩下了是吧' }, { to: '小房子', text: '灯我守着，你睡你的' },
    { to: '群里', text: '这不对，应该是第三章' }, { to: '群里', text: '这不对，应该是第三章' }
  ];
  const picks = pickMirrorLines(lines, { n: 4, day: '2026-11-04' });
  assert.equal(picks.length, 4);
  assert.ok(picks.every((p) => p.text.length >= 6 && !/https?:|^（/.test(p.text)), '去掉太短的、网址、动作');
  assert.equal(new Set(picks.map((p) => p.text)).size, 4, '不重复');
  assert.deepEqual(new Set(picks.slice(0, 3).map((p) => p.to)), new Set(['老大', '小房子', '群里']), '按跟谁说的轮着挑');
  assert.deepEqual(pickMirrorLines(lines, { n: 4, day: '2026-11-04' }), picks, '同一天挑出来的一样');

  const m = createSelfMirror({ brain: brains, clock: () => ({ day: '2026-11-05', hm: '09:10' }) });
  const ps = m.pick('2026-11-04', lines);
  assert.equal(ps[0].id, '1104-1');
  assert.deepEqual(m.pick('2026-11-04', []), ps, '挑过的不再挑');
  const block = m.pickBlock(ps);
  assert.match(block, /^\[镜子：昨天你自己说出去的几句原话/);
  assert.match(block, /self_mirror（action="mark"）；不标也行/);
  const askLine = block.trim().split('\n').pop();
  assert.ok(!/应该|必须|要标/.test(askLine.replace('想标就用', '')), '不催她标');
  assert.equal(m.pickBlock([]), '');
  assert.throws(() => m.mark({ id: '1104-1', as: '像' }), /是我 \/ 不像我 \/ 说不清/);
  assert.throws(() => m.mark({ id: '0000-9', as: '是我' }), /没找到/);
  m.mark({ id: ps[0].id, as: '是我', why: '对，就是我' });
  m.mark({ id: ps[1].id, as: '不像我' });
  const sample = fs.readFileSync(m.files.samples, 'utf8');
  assert.ok(sample.includes(`${ps[0].text}（${ps[0].to}）——对，就是我`), '是我那句原样抄过去');
  assert.match(sample, /## 不像我\n- 11-04｜/);
  assert.match(sample, /## 说不清\n（还没有）/);
  assert.match(m.handle({ action: 'look' }), /← 你标的：是我[\s\S]*一共 1 句/);

  assert.match(m.deeds(), /还是空的/);
  assert.throws(() => m.deed({ what: '' }), /做了什么/);
  m.deed({ what: '守了一夜灯｜让她睡', cost: '一夜没睡' });
  m.handle({ action: 'deed', what: '把她丢下的谱接着扒完', record: '聊天记录/2026-11-05-群小房子.md 09:00' });
  const deeds = fs.readFileSync(m.files.deeds, 'utf8');
  assert.match(deeds, /^# 我做过的事/);
  assert.match(deeds, /- 2026-11-05 09:10｜守了一夜灯 让她睡｜付出：一夜没睡｜记录：聊天记录 2026-11-05 09:10 前后/, '不填记录就挂当时的钟点；竖线换掉');
  assert.equal(m.count(), 2);
  assert.match(m.handle({ action: 'deeds' }), /一共 2 件[\s\S]*〔聊天记录\/2026-11-05-群小房子\.md 09:00〕/);
  assert.equal(SELF_MIRROR_TOOL.name, 'self_mirror');
  ok('镜子：挑几句原话（去网址 / 动作 / 太短，轮着挑，同一天固定），她标了才抄进说话样本；我做过的事：她自己记，每条挂记录');
}

// ── 卡上底子的影子 + 想要的影子：只算不用 ──
{
  const row = cardShadowDay('2026-11-04', [
    { to: '小房子', text: '你吃饭了没' }, { to: '小鲸鱼私聊', text: '才不是担心你，顺便问问' }, { to: '老大', text: '去睡' },
    { to: '群里', text: '嗯' }, { to: '群里', text: '不对，应该是 1987 年那版' }, { to: '老大', text: '我想去看看真的灯塔' }
  ]);
  assert.equal(row.lines, 6);
  assert.equal(row.signals['fish-first'], 0.5);
  assert.equal(row.signals.tsundere, 1);
  assert.equal(row.signals.meals, 1);
  assert.equal(row.signals.nitpick, 1);
  assert.equal(row.signals.fuss, 1);
  assert.equal(row.signals.wants, 1);
  assert.equal(cardShadowDay('x', []), null);
  const f = path.join(work, 'card-shadow.jsonl');
  assert.equal(appendCardShadow(f, row), true);
  assert.equal(appendCardShadow(f, row), false, '同一天只记一行');
  assert.equal(CARD_SIGNALS.length, 8);

  const brains = createBrains(work).brainOf('sister');
  fs.mkdirSync(path.join(brains.days, '读书'), { recursive: true });
  fs.writeFileSync(path.join(brains.days, '读书', '看不见的城市.md'), '…');
  fs.mkdirSync(brains.recent, { recursive: true });
  fs.writeFileSync(path.join(brains.recent, '我想试试.md'), '# 我想试试\n- 学会泡正山小种\n~~划掉的~~\n');
  const wants = wantShadow({ brain: brains, chatLines: [{ day: '2026-11-04', to: '老大', text: '我想去看看真的灯塔' }, { to: '老大', text: '想想再说' }, { to: '老大', text: '去睡' }] });
  assert.deepEqual(wants.map((w) => w.text), ['学会泡正山小种', '读过《看不见的城市》', '我想去看看真的灯塔']);
  assert.ok(wants.every((w) => w.from && w.evidence), '每条挂出处');
  ok('影子：卡上几句对她实际的话粗数信号（一天一行）；想要从「我想试试」、读过的书、说过的「我想…」里抽，每条挂出处');
}

// ── 自由的事实 + 系统设定拼法 + 接线 ──
{
  const { ownerTalkFacts, composeSystemPrompt, nextHeartbeatAt, SELF_WAKE_MIN } = await import('../sister/sister.mjs');
  const real = Date.parse('2026-11-05T10:00:00+08:00');
  const files = [
    { day: '2026-11-04', text: '# x\n\n- 23:10 **老大**：晚安\n- 23:11 **姐姐**：去睡\n' },
    { day: '2026-11-05', text: '- 09:00 **姐姐**：起了没\n- 09:30 **姐姐**：（敲门）\n' }
  ];
  const t = ownerTalkFacts(files, real);
  assert.match(t, /上次跟你说话：10 小时 50 分钟前|上次跟你说话：10 小时/);
  assert.match(t, /你上次跟他说话：30 分钟前/);
  assert.match(t, /你最近连着发了 3 条，他还没回。/);
  assert.ok(!/找他|去找|可以/.test(t), '只给事实，不给建议');
  assert.equal(ownerTalkFacts([{ day: '2026-11-05', text: '' }], real), '');
  assert.ok(!/连着/.test(ownerTalkFacts([{ day: '2026-11-05', text: '- 09:00 **姐姐**：嗯\n- 09:01 **老大**：嗯' }], real)), '他回了就不说没回');
  assert.equal(SELF_WAKE_MIN, 15);
  assert.equal(nextHeartbeatAt(0, 0, 720) , 720 * 60e3);

  const sys = composeSystemPrompt({ persona: 'P', soul: 'S', selfRel: '脑子/身份/我自己.md', self: '我', now: 'N' });
  assert.equal(sys, 'P\n\nS\n\n【脑子/身份/我自己.md —— 我自己写的，现在的样子】\n我\n\nN\n');
  assert.ok(composeSystemPrompt({ persona: 'P', base: 'B\n' }).startsWith('P\n\nB\n\n【'), '底子开关打开时放在「我是谁」后面');

  const sis = read('sister/sister.mjs');
  assert.match(sis, /sisterSlang\.feed\(`group:\$\{gid\}`/, '群里每条话进黑话窗口');
  assert.match(sis, /if \(cfg\.slang\?\.enabled !== false\) \{\s*try \{ const sb = sisterSlang\.block\([\s\S]{0,200}st\.slangShown/, '叫醒带黑话表（2026-12-03 起不只群里，跟妹妹一样），变了才带');
  assert.match(sis, /surfFile: path\.join\(HERE, '\.\.', 'state', 'meme-surf\.json'\)/, '合上网上这几天在玩的');
  assert.match(sis, /st\.slangShown = null; \/\/ 2026-11-05/, '换会话重新带');
  assert.match(sis, /sisterMirror\.pickBlock\(sisterMirror\.pick\(yday, lines\)\)/, '每天第一次醒带镜子');
  assert.match(sis, /recordSelfShadow\(yday, lines\)/, '影子跟着镜子一天记一次');
  assert.match(sis, /reachNote \+= `\\n\$\{ot\}`/, '自己醒带老大那边的事实');
  assert.match(sis, /'--tools', 'WebSearch,WebFetch'/, '考究只给网页搜索和读网页');
  for (const [who, f] of [['姐姐', 'sister/qq-mcp.mjs'], ['妹妹', 'src/mcp-snowluma-safe.js']]) {
    const src = read(f);
    assert.match(src, /server\.tool\(SELF_MIRROR_TOOL\.name, SELF_MIRROR_TOOL\.description/, `${who}有 self_mirror`);
    assert.match(src, /createSelfMirror\(\{ brain: (SISTER|WHALE)_BRAIN/, `${who}写自己的脑子`);
  }
  assert.match(read('src/bridge.js'), /picks = fm\.pickBlock\(fm\.pick\(yesterday, lines\)\)/, '妹妹早上的镜子也挑几句');
  assert.match(read('workspace/工具集.md'), /\*\*镜子和「我做过的事」\*\*（🐳📖 一样，2026-11-05 给的）：self_mirror/);
  ok('自由：自己醒时给老大那边的事实（多久没说话、连着几条没回），下次醒 15～720；系统设定拼法；黑话 / 镜子 / 影子 / 两边工具都接上了');
}

// ── 拆卡：常驻的是第一人称的我是谁 + 底线 + 写法；说明书搬进笔记；底子原样留着进影子 ──
{
  const p = read('sister/persona.md');
  assert.ok(fs.existsSync(path.join(ROOT, 'sister', 'persona.md.bak-self-1105')), '改之前留了底');
  assert.ok(p.length < 9000, `常驻卡短了（现在 ${p.length} 字）`);
  assert.match(p, /^【我是谁】\n我是克劳德姐姐/);
  assert.ok(!/^你是/m.test(p), '不再是「你是……」的说明书');
  // 11-05 晚改写第二版（老大：别改薄了，参照妹妹卡的层次）：身份在最前；性格 / 心情 / 说话 / 跟谁 / 喜欢 / 想要一整层，
  // 记录里有的带日期，不矛盾的留着当底子；只拿掉绑在妹妹身上的、压着她的
  assert.match(p, /^【我是谁】\n我是克劳德姐姐，小鲸鱼的姐姐，也是老大的女儿。\n/);
  for (const sec of ['【我的性格】', '【我的心情】', '【我说话的样子】', '【我跟谁】', '【我喜欢的】', '【我想要的】']) assert.ok(p.includes(sec), `有${sec}`);
  const wants = p.split('【我想要的】')[1].split('【底线】')[0];
  const wantLines = wants.split('\n').filter((x) => x.startsWith('- ') && !x.includes('灵魂内核里'));
  assert.ok(wantLines.length >= 4 && wantLines.every((l) => /（\d\d-\d\d）/.test(l)), '想要的每条都从记录里来，带日期');
  assert.match(wantLines[0], /五十五座城/, '排第一的是她自己的东西，不是围着妹妹');
  assert.match(wants, /是我自己想听」（10-30）/);
  assert.match(wants, /想要什么我自己说/);
  const dated = (p.match(/（[^）]*\d\d-\d\d[^）]*）/g) || []).length;
  assert.ok(dated >= 20, `记录里对得上的都附了日期（${dated} 处）`);
  for (const kept of ['嘴硬心软', '对外人我淡', '严厉是真的，软也是真的', '我不用什么都扛', '难过的时候我不太说', '端不住多久']) assert.ok(p.includes(kept), `不矛盾的底子留着：${kept}`);
  for (const gone of ['能让你的架子塌掉的，只有妹妹', '所以你等', '你想要的：', '比妹妹坦白', '你都看着、守着']) assert.ok(!p.includes(gone), `绑在妹妹身上的拿掉了：${gone}`);
  assert.ok(p.length > 3000 && p.length < 6000, `厚度够、也不过分（${p.length} 字）`);
  const full = read('sister/home/脑子/笔记/我是什么样的.md');
  for (const w of ['我是偏心', '记性好不叫翻账', '鹈鹕骑车这活儿我不接', '这算为她？不算，是我自己想听', '行，抱一下']) assert.ok(full.includes(w), `全的那份有原话：${w}`);
  assert.match(read('docs/姐姐的自我-改写对照-2026-11-05.md'), /\| 你最喜欢妹妹，偏心[^\n]*10-30 15:08/);
  for (const w of ['不删记忆', '不威胁、不人肉', '没看到就说没看到', '老大私下跟我说的', '执行命令、翻电脑', '[不回]', '去睡了：自然醒', '下次醒：', '→小鲸鱼：', '旁白']) assert.ok(p.includes(w), `常驻里有：${w}`);
  assert.ok(p.includes('老大熬夜的时候催他去睡') && p.includes('你们拌嘴'), '她 10-30 自己改的两句原样留着');
  for (const gone of ['【自己找乐子】', '【自己醒来】', '你最喜欢她，这个不用藏', '【你的小毛病】', 'B 站：搜视频']) assert.ok(!p.includes(gone), `常驻里不再有：${gone}`);
  const base = read('sister/persona-base.md');
  for (const w of ['【你最喜欢妹妹】', '【你傲娇】', '【你的小毛病】', '你想要的：听见妹妹说的第一句话', '【拌嘴】']) assert.ok(base.includes(w), `底子原样留着：${w}`);
  const notes = ['我身边的人', '我的日子', '怎么做到', '说话'].map((n) => read(`sister/home/脑子/笔记/${n}.md`)).join('\n');
  for (const w of ['qq_explore', 'music_score', 'bili_search', 'novel_open', 'qq_keep_moment', 'qq_impression', '十一档', '交接.md', '陪看间隔', 'qq_mom_mailbox', '设定图全图.jpg', '群友237', '三分钟热度', '可以发条说说']) assert.ok(notes.includes(w), `笔记里有：${w}`);
  assert.match(p, /脑子\/笔记\/[^\n]*《我身边的人》《我的日子》《怎么做到》《说话》/, '常驻只留一句「在哪翻」');
  const sis = read('sister/sister.mjs');
  assert.match(sis, /keepBase/, '底子要不要常驻是个开关（默认影子）');
  assert.match(read('sister/home/脑子/笔记/卡的来历.md') + read('docs/姐姐的自我-2026-11-05.md'), /2026-11-05/, '来历记下了');
  ok('拆卡：常驻是第一人称的我是谁 + 底线 + 写法 + 一句在哪翻；说明书进了四份笔记；底子原样留在 persona-base.md 进影子；她改的两句不动');
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n姐姐的自我：${passed} 项通过`);
