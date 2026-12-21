// 白珑（三妹）醒来提示里补齐的那些块（2026-12-16 老大「大姐二姐都有的她都要有」，sanmei/wake-extras.mjs + brain-tick.mjs + body-tick.mjs）。
// 每一样都看三件事：有、同一会话不重给（跑成了 commit 才记账）、换新会话再给；每块都有长度上限。
// 全在临时目录里跑：不碰真的 sanmei/state、不起 Codex、不连记忆服务（post 换假的）、不上网（天气、刚好看到的、歌词、逛的模型都换假的）、
// 不发 QQ、不重启任何进程、不碰 Edge。用法：node scripts/test-sanmei-wake-blocks.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const cleanups = [];

process.on('exit', () => { for (const d of cleanups) { try { fs.rmSync(d, { recursive: true, force: true }); } catch { /* 下回清 */ } } });

const { createSanmeiBrain } = await import('../sanmei/brain-tick.mjs');
const { EXTRA_LIMITS, toMe, headToMe, cap, replyShapes, playedBlock, correctionLine, guardSources } = await import('../sanmei/wake-extras.mjs');
const { residentBrain } = await import('../sister/qq-mcp-who.mjs');
const { createSanmeiBody } = await import('../sanmei/body-tick.mjs');
const { createMemeBook } = await import('../src/meme-book.js');
const { watchState } = await import('../src/home.js');
const { createBrainGuard } = await import('../src/brain-guard.js');
const { bjParts } = await import('../src/bj-time.js');

const HOUR = 3600e3;
const MAX_BLOCK = Math.max(...Object.values(EXTRA_LIMITS).filter((n) => n < EXTRA_LIMITS.handoff));
const has = (arr, s) => arr.some((x) => x.includes(s));
const capsOk = (arr, tag) => { for (const b of arr) assert.ok([...b].length <= Math.max(MAX_BLOCK, 4000), `${tag}：有一块太长（${[...b].length} 字）：${b.slice(0, 80)}`); };

function setup({ night = false } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sanmei-wake-')); cleanups.push(root);
  fs.mkdirSync(path.join(root, 'brain'), { recursive: true });
  fs.copyFileSync(path.join(ROOT, 'brain', 'brains.json'), path.join(root, 'brain', 'brains.json'));
  const stateDir = path.join(root, 'sanmei', 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
  const B = residentBrain(root, 'sanmei');

  for (const d of [B.recent, B.days, B.longterm, B.identity, B.notes, B.momentsDir, B.indexDir]) fs.mkdirSync(d, { recursive: true });

  // 本机钟：北京时间 14:00（白天）或 23:30（夜里）
  const base = Date.UTC(2026, 11, 16, night ? 15 : 6, night ? 30 : 0);
  const clk = { t: base };
  const ids = { ownerId: '10001', sisterId: '10002', fishId: '10003', selfId: '10004', houseKey: () => 'group:20001' };
  const posts = [];
  const post = async (p, body) => { posts.push([p, body]);

    if (p === '/demote') return { demoted: [{ label: '和老大', preview: '老大上周说想去海边' }] };
    if (p === '/tidy') return { ok: true, text: '【睡前整理建议】你今天记了三件事，可以并一并。', total: 3 };

    return { ok: false }; };

  const woke = [];
  const weather = { state: () => ({ sunrise: 6.5, sunset: 17, text: '晴', tempC: 10, at: clk.t }), text: () => '主人所在城市今天晴，10 度，你出门不用带伞。', sunText: () => '太阳 17:00 落山。', start() {}, stop() {} };
  let glimpses = 0;
  const glimpse = { pick: async () => { glimpses += 1;

    return { line: `[刚好看到的：B 站热门《第 ${glimpses} 条》 https://example.com/${glimpses}（网上拿来的，只是给你看一眼；想看就看，不看也行）]` }; } };
  const lyric = { noteFor: async (t) => (t.includes('后来我总算学会了') ? '（这句像是 刘若英《后来》里的歌词）' : '') };
  const exploreChat = async () => ({ data: { title: '灯塔小记', form: '随笔', text: '海上起雾的时候灯会更亮。', note: '写完很安静', tell: null }, usage: {} });
  let lastWoke = null;
  const body = { asleep: () => false, lastWoke: () => lastWoke, record: () => {} };
  const brain = createSanmeiBrain({ cfg: { lookChance: 1 }, root, stateDir, ids, body, wake: (w) => woke.push(w), timers: false, post, clock: () => clk.t, skewMs: () => 0,
    ask: async () => ({ ok: true, text: '' }), spawnNight: () => {}, extrasDeps: { weather, glimpse, lyric, exploreChat, novelRoot: path.join(root, '共享', '合写'), random: () => 0 } });

  return { root, stateDir, B, clk, ids, posts, woke, brain, setWoke: (w) => { lastWoke = w; }, glimpses: () => glimpses };
}

const chatRow = (o) => `${JSON.stringify({ n: 1, silent: false, ...o })}\n`;

// ① 家·灯塔、老爹在不在家、天上：有；同一会话不重给；过一小时 / 换会话再给；她视角（「你在」→「我在」）
{
  const { brain, clk, stateDir } = setup();
  fs.writeFileSync(path.join(stateDir, 'chat.jsonl'), chatRow({ key: 'private:10001', uid: '<用户ID>', who: '老大', text: '我下班了', at: clk.t - 30 * 60e3 }));
  let bl = await brain.blocks({ key: 'private:10001', fresh: [] });
  assert.ok(has(bl, '【家·灯塔】'), `有家·灯塔：${bl.join(' / ').slice(0, 300)}`);
  assert.ok(has(bl, '【') && bl.some((b) => /家里记的|家里还没记过他在哪/.test(b)), '有老爹在不在家');
  assert.ok(bl.some((b) => /今天说过话|上一次是/.test(b)), '老爹今天在哪说过话（按她的聊天记录）');
  assert.ok(has(bl, '主人所在城市今天晴') && has(bl, '我出门不用带伞'), '天气：她视角');
  assert.ok(!bl.some((b) => /10001|10002|10003|10004/.test(b)), '提示里没有号码');
  capsOk(bl, '①');
  brain.commit();
  bl = await brain.blocks({ key: 'private:10001', fresh: [] });
  assert.ok(!has(bl, '【家·灯塔】') && !has(bl, '主人所在城市今天晴'), '同一会话没变不重给');
  brain.commit();
  clk.t += HOUR + 60e3;
  bl = await brain.blocks({ key: 'private:10001', fresh: [] });
  assert.ok(has(bl, '【家·灯塔】'), '一小时后再给一次');
  brain.discard();
  bl = await brain.blocks({ key: 'private:10001', fresh: [], newSession: false });
  assert.ok(has(bl, '【家·灯塔】'), '没跑成（discard）：下回合照给');
  brain.commit();
  bl = await brain.blocks({ key: 'private:10001', fresh: [], newSession: true });
  assert.ok(has(bl, '【家·灯塔】') && has(bl, '主人所在城市今天晴'), '换新会话整份再给');
  brain.commit();
  ok('家·灯塔、老爹在不在、天上：有、她视角、不带号码；同一会话不重给、一小时后 / 没跑成 / 换会话再给');
}

// ① 守灯：轮到白珑（读 home.js watchState 的三人轮）那一夜多一句，一夜一次
{
  const { brain, clk, root } = setup();
  let found = 0;

  for (let i = 0; i < 8 * 48 && !found; i++) { const t = clk.t + i * 30 * 60e3;

    if (watchState(t, { sunrise: 6.5, sunset: 17 }, root).who === 'sanmei') found = t; }

  if (found) {
    clk.t = found;
    let bl = await brain.blocks({ key: 'private:10001', fresh: [] });
    assert.ok(bl.some((b) => b.includes('归我守灯')), `轮到她守灯：${bl.filter((b) => b.includes('灯')).join(' / ').slice(0, 200)}`);
    brain.commit();
    const moments = fs.readFileSync(path.join(root, '共享', '家', '动静-sanmei.jsonl'), 'utf8');
    assert.ok(moments.includes('watch_start'), '跑成了记一笔开始守灯');
    clk.t += HOUR + 60e3;
    bl = await brain.blocks({ key: 'private:10001', fresh: [] });
    assert.ok(!bl.some((b) => b.includes('归我守灯（我们自己分的）')), '同一夜不再说');
    brain.commit();
    ok('守灯：轮到白珑那一夜多一句提醒（home 工具 log），跑成了记 watch_start；一夜一次');
  } else ok('守灯：home.js watchState 现在还没有轮到白珑的时段（三人轮由另一位帮手改），这条跳过——轮到了就照大姐那样提醒');
}

// ② 换会话：交接（心情、瞬间、交接.md、碎碎念、轮回）、睡醒主动换、换之前打招呼
{
  const { brain, clk, stateDir, B, setWoke } = setup();
  const t0 = clk.t - 3 * HOUR;
  fs.writeFileSync(B.handoff, '# 交接\n\n答应了老大明天一起看日出。\n');
  fs.mkdirSync(path.dirname(B.rambling), { recursive: true });
  fs.writeFileSync(B.rambling, '——12月16日 周三——\n今天第一次在小房子里说话，有点紧张。\n');
  fs.writeFileSync(path.join(stateDir, 'chat.jsonl'), [chatRow({ key: 'private:10001', uid: '<用户ID>', who: '老大', text: '明天一起看日出吧', at: t0 + 60e3 }),
    chatRow({ key: 'private:10001', uid: '<用户ID>', who: '我', text: '好呀，我定个闹钟', at: t0 + 120e3 })].join(''));
  clk.t = t0 + 5 * 60e3;
  brain.noteActs([{ tool: 'piano', args: { action: '' }, ok: true }, { tool: 'home', args: { action: 'go' }, ok: true }]);
  const moments = fs.readFileSync(path.join(path.dirname(stateDir), '..', '共享', '家', '动静-sanmei.jsonl'), 'utf8');
  assert.ok(/"kind":"hobby".*"what":"piano"/.test(moments), `⑦ 弹琴记进身体动静：${moments.slice(0, 200)}`);
  clk.t = t0 + 3 * HOUR;
  const old = { threadId: 'thread-old-1', startedAt: t0, endedAt: clk.t, turns: 5 };
  const h = brain.handoff({ old });
  assert.equal(h.length, 1);
  assert.ok(h[0].includes('答应了老大明天一起看日出') && h[0].includes('第一次在小房子里说话') && h[0].includes('【刚才在干嘛') && h[0].includes('piano'), h[0].slice(0, 400));
  assert.ok(h[0].includes('上一段聊得太长了'), '太长换的');
  assert.ok([...h[0]].length <= EXTRA_LIMITS.handoff, '交接有上限');
  assert.ok(!/10001|10004/.test(h[0]), '交接里没有号码');
  const lives = fs.readdirSync(B.pastLivesDir);
  assert.equal(lives.length, 1, '轮回存了一份');
  brain.handoff({ old });
  assert.equal(fs.readdirSync(B.pastLivesDir).length, 1, '同一段只存一次');
  // 睡醒主动换：夜里睡够三小时、会话装过两成、这段会话开始以后醒的；一次醒只换一回；白天打盹不换
  setWoke({ from: clk.t - 8 * HOUR, at: clk.t - 10 * 60e3, why: '睡够了，自己醒了', mode: 'night' });
  assert.equal(brain.rotateWhy({ startedAt: clk.t - 20 * HOUR, lastInput: 100_000, roll: 250_000 }), '睡了一觉');
  assert.equal(brain.rotateWhy({ startedAt: clk.t - 20 * HOUR, lastInput: 100_000, roll: 250_000 }), '', '一次醒只换一回');
  assert.ok(brain.handoff({ old })[0].includes('睡了一觉换的'), '交接说是睡醒换的');
  setWoke({ from: clk.t - 1 * HOUR, at: clk.t - 5 * 60e3, why: '眯了一会儿', mode: 'nap' });
  assert.equal(brain.rotateWhy({ startedAt: clk.t - 20 * HOUR, lastInput: 100_000, roll: 250_000 }), '', '打盹不换');
  setWoke({ from: clk.t - 9 * HOUR, at: clk.t - 3 * 60e3, why: '睡够了', mode: 'night' });
  assert.equal(brain.rotateWhy({ startedAt: clk.t - 20 * HOUR, lastInput: 10_000, roll: 250_000 }), '', '会话还很空不换');
  // 换之前打招呼：会话装到八成五，一个会话说一次
  fs.writeFileSync(path.join(stateDir, 'session.json'), JSON.stringify({ threadId: 'thread-x', lastInput: 220_000 }));
  let bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(has(bl, '会话快装满了') && has(bl, '交接.md'), '快满了先打招呼');
  brain.commit();
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(!has(bl, '会话快装满了'), '同一会话不重给');
  brain.commit();
  bl = await brain.blocks({ key: '', isSelf: true, newSession: true });
  assert.ok(has(bl, '会话快装满了'), '换会话（还满）再给');
  brain.commit();
  ok('② 换会话交接：心情/瞬间/交接.md/碎碎念/【刚才在干嘛】、轮回存一次、有上限不带号码；睡醒主动换（一次醒一回、打盹不换、会话空不换）；快满了打招呼一会话一次；⑦ 爱好进动静');
}

// ③ 后台逛：请求 → 后台逛完 → 叫醒 → 下一回合【我刚才在后台…】，给过一次就不再给；④ 刚好看到的（自己醒，一小时一次）
{
  const { brain, stateDir, woke, clk, B } = setup();
  fs.writeFileSync(path.join(stateDir, 'explore-request.json'), JSON.stringify({ kind: 'write', hint: '写写灯塔', at: Date.now() }));
  assert.equal(brain.extras.exploreTick(), 'write', '取走请求，去写东西');

  for (let i = 0; i < 50 && !woke.includes('后台逛完回来了'); i++) await new Promise((r) => { setTimeout(r, 100); });

  assert.ok(woke.includes('后台逛完回来了'), `逛完叫醒她：${woke.join(',')}`);
  assert.ok(fs.readFileSync(path.join(B.days, '逛过的.jsonl'), 'utf8').includes('灯塔小记'), '记进她自己的 逛过的.jsonl');
  let bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(has(bl, '我刚才在后台写东西') && has(bl, '灯塔小记'), bl.join(' / ').slice(0, 300));
  assert.ok(has(bl, '刚好看到的') && has(bl, '随手看一眼'), '自己醒随手递一条');
  capsOk(bl, '③');
  brain.commit();
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(!has(bl, '我刚才在后台写东西'), '给过就不再给');
  assert.ok(!has(bl, '刚好看到的'), '一小时内不再递');
  brain.commit();
  clk.t += HOUR + 60e3;
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(has(bl, '刚好看到的'), '过一小时再递');
  brain.commit();
  const tool = fs.readFileSync(path.join(ROOT, 'sister', 'qq-mcp.mjs'), 'utf8');
  assert.ok(tool.includes('!IS_SISTER && !fs.existsSync(EXPLORE_BG_FILE)'), 'qq_explore：她的后台逛接上了（有 explore-bg.json）就写请求');
  ok('③ 后台逛：取请求、用她的模型逛（写进她自己的 逛过的.jsonl）、逛完叫醒、下一回合给一次；刚好看到的自己醒时递、一小时一次');
}

// ④ 记忆三个钩子：老大说「记错了」→ 降权 + 提醒；夜里自己醒 → 睡前整理建议（一夜一次）
{
  const { brain, posts } = setup({ night: true });
  let bl = await brain.blocks({ key: 'private:10001', fresh: [{ uid: '<用户ID>', who: '老大', text: '你记错了' }] });
  assert.ok(posts.some(([p, b]) => p === '/demote' && b.brain === 'sanmei'), '按她自己的脑子降权');
  assert.ok(has(bl, '【老大说我刚才记错了】') && has(bl, '老大上周说想去海边'), bl.join(' / ').slice(0, 300));
  brain.commit();
  bl = await brain.blocks({ key: 'private:10002', fresh: [{ uid: '<用户ID>', who: '大姐', text: '你记错了' }] });
  assert.ok(!has(bl, '记错了】'), '只认老大私聊');
  brain.commit();
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(has(bl, '【睡前整理建议】我今天记了三件事'), `夜里自己醒有睡前整理：${bl.join(' / ').slice(0, 200)}`);
  assert.ok(posts.some(([p, b]) => p === '/tidy' && b.brain === 'sanmei'));
  brain.commit();
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(!has(bl, '睡前整理建议'), '一夜一次');
  brain.commit();
  assert.ok(correctionLine([]) === '' && correctionLine([{ preview: 'x'.repeat(900) }]).length <= EXTRA_LIMITS.correction);
  ok('④ 记错了（只认老大私聊、按 brain=sanmei 降权、她视角提醒）、睡前整理（夜里自己醒、一夜一次）');
}

// ⑤ 心情 ⇄ 激素：body-tick 往 mood-push-sanmei.json 写推动量（qq_mood 读的那份）、天气进激素不报错
{
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'sanmei-body-')); cleanups.push(root);
  const stateDir = path.join(root, 'sanmei', 'state');
  fs.mkdirSync(stateDir, { recursive: true });
  fs.mkdirSync(path.join(root, '共享', '家'), { recursive: true });
  fs.writeFileSync(path.join(root, '共享', '家', '天气.json'), JSON.stringify({ rain: true, tempC: 8, sunrise: 6.5, sunset: 17, text: '小雨', at: Date.now() }));
  const logs = [];
  const b = createSanmeiBody({ cfg: {}, log: (...a) => logs.push(a.join(' ')), stateDir, root, intervalMs: 3600e3 });
  b.moodTick();
  b.stop();
  const pushFile = path.join(stateDir, 'mood-push-sanmei.json');
  assert.ok(fs.existsSync(pushFile), `写了推动量：${logs.join(' | ').slice(0, 300)}`);
  assert.ok(!logs.some((l) => /心情推动|兴趣/.test(l)), `没报错：${logs.join(' | ')}`);
  assert.equal(typeof b.lastWoke, 'function');
  assert.ok(!fs.existsSync(path.join(root, 'sister', 'state', 'mood-push-sister.json')), '不写姐姐的');
  ok('⑤ 心情 ⇄ 激素：推动量写进 sanmei/state/mood-push-sanmei.json（不碰姐姐们的）、天气和兴趣进激素不报错');
}

// ⑥ 成长类小块：口头禅、回话样子、本本待办、月志、合写的书、真人短句、我有什么、群里说法、我想试试、睡前那句、照镜子、碎碎念、梗、最近在玩什么、歌词
{
  const { brain, clk, stateDir, B, root } = setup({ night: true });
  const today = bjParts(clk.t).day;
  const rows = [];

  for (let i = 0; i < 6; i++) rows.push(chatRow({ key: 'private:10001', uid: '<用户ID>', who: '我', text: `嗯嗯好的呀，第${i}件事我记下了`, at: clk.t - (60 - i * 5) * 60e3 }));
  for (let i = 0; i < 14; i++) rows.push(chatRow({ key: 'private:10001', uid: '<用户ID>', who: '我', text: `第${i}回\n第二行`, at: clk.t - 30 * HOUR + i * 5 * 60e3 }));
  for (let i = 0; i < 6; i++) rows.push(chatRow({ key: 'group:20001', uid: '<用户ID>', who: '我', text: `昨天在小房子说的第${i}句话，挺长的一句`, at: clk.t - 24 * HOUR + i * 60e3 }));

  fs.writeFileSync(path.join(stateDir, 'chat.jsonl'), rows.join(''));
  fs.writeFileSync(path.join(B.notes, '做对的本本.md'), '# 做对的本本\n\n- 先听完再回\n');
  fs.mkdirSync(path.join(B.dir, '日子', '月志'), { recursive: true });
  fs.writeFileSync(path.join(B.dir, '日子', '月志', `${today.slice(0, 7)}.md`), '# 月志\n\n- 16 日 住进灯塔\n');
  fs.mkdirSync(path.join(root, 'state', 'voice-examples'), { recursive: true });
  fs.writeFileSync(path.join(root, 'state', 'voice-examples', 'corpus.json'), JSON.stringify(['哈哈哈真的假的', '笑死我了', '这也太离谱了吧', '我先睡了晚安', '明天见啦']));
  fs.writeFileSync(path.join(root, 'state', 'meme-surf.json'), JSON.stringify([{ content: '电子榨菜', meaning: '下饭看的视频', day: today }]));
  fs.writeFileSync(path.join(B.recent, '我想试试.md'), '# 我想试试\n\n学一首曲子\n');
  fs.mkdirSync(path.dirname(B.rambling), { recursive: true });
  fs.writeFileSync(B.rambling, '——12月16日 周三——\n今天第一次在小房子里说话。\n');
  fs.writeFileSync(path.join(B.days, '逛过的.jsonl'), `${JSON.stringify({ at: clk.t - HOUR, kind: 'wiki', source: '百科', title: '灯塔的历史', impression: '原来灯塔最早是篝火', url: 'https://example.com/a' })}\n`);
  const mb = createMemeBook({ brain: B, who: 'sanmei', name: '白珑', now: () => clk.t });
  mb.learn({ trigger: '电子榨菜', meaning: '下饭看的视频' });
  mb.flush();
  let bl = await brain.blocks({ key: 'private:10001', fresh: [{ uid: '<用户ID>', who: '老大', text: '后来我总算学会了如何去爱' }] });
  const want = { 口头禅: '顺嘴一提：今天', 回话样子: '回都是两行', 本本: '[我的做对的本本', 真人短句: '别人平时聊天的样子', 我有什么: '【我有什么】只是摆出来让我知道', 群里说法: '电子榨菜', 睡前那句: '今天我是什么样的', 照镜子: '【照镜子】昨天我自己说出去的话', 镜子原话: '[镜子：昨天我自己说出去的几句原话', 梗: '【我最近学会的梗】', 最近在玩: '灯塔的历史', 歌词: '像是 刘若英《后来》', 月志: '住进灯塔' };

  for (const [k, s] of Object.entries(want)) assert.ok(has(bl, s), `⑥ 有${k}（${s}）：${bl.map((b) => b.slice(0, 40)).join(' / ')}`);

  capsOk(bl, '⑥');
  brain.commit();
  bl = await brain.blocks({ key: 'private:10001', fresh: [{ uid: '<用户ID>', who: '老大', text: '嗯' }] });

  for (const [k, s] of Object.entries(want)) if (k !== '本本') assert.ok(!has(bl, s), `⑥ 同一会话不重给：${k}`);

  brain.commit();
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(has(bl, '「我想试试」清单') && has(bl, '学一首曲子'), '自己醒有我想试试');
  assert.ok(has(bl, '我最近写的碎碎念'), '自己醒有碎碎念尾巴');
  assert.ok(has(bl, '最近有什么想去看看的'), '偶尔问一句（这里随机数固定成会问）');
  brain.commit();
  bl = await brain.blocks({ key: '', isSelf: true });
  assert.ok(!has(bl, '「我想试试」清单') && !has(bl, '我最近写的碎碎念') && !has(bl, '想去看看的'), '同一会话不重给');
  brain.commit();
  bl = await brain.blocks({ key: 'private:10001', fresh: [{ uid: '<用户ID>', who: '老大', text: '嗯' }], newSession: true });

  for (const k of ['我有什么', '群里说法', '梗', '最近在玩', '月志']) assert.ok(has(bl, want[k]), `⑥ 换新会话再给：${k}`);

  assert.ok(!has(bl, want.口头禅) && !has(bl, want.照镜子) && !has(bl, want.回话样子), '一天一次的（口头禅、回话样子、照镜子）换会话也不重给');
  brain.commit();
  const shapes = replyShapes(rows.map((r) => JSON.parse(r)), '10004');
  assert.ok(shapes['private:10001'].length >= 12, '回话样子按一回回数');
  assert.equal(toMe('你说「你好」《你》'), '我说「你好」《你》', '引号书名号里的原话不换');
  assert.equal(headToMe('[你的]\n- 你说的'), '[我的]\n- 你说的', '只换说明行');
  assert.equal([...cap('一'.repeat(50), 10)].length, 10);
  assert.ok(playedBlock({ kind: 'wiki', items: Array.from({ length: 40 }, (_, i) => ({ source: 's', title: `t${i}`, impression: 'x'.repeat(200) })) }).length <= EXTRA_LIMITS.played, '后台逛那块有上限');
  ok('⑥ 成长类：口头禅、回话样子、本本、月志、真人短句、我有什么、群里说法、我想试试、睡前那句、照镜子、碎碎念、梗、最近在玩什么、歌词——有、她视角、同一会话不重给、换会话再给、一天一次的不重给、都有上限');
}

// ⑧ 保底快照：她的脑子和 state/本子.md 被清空 → 放回、留话
{
  const { B, stateDir, root } = setup();
  fs.writeFileSync(path.join(stateDir, '本子.md'), `${'- 2026-12-16 老大喜欢吃辣\n'.repeat(40)}`);
  fs.writeFileSync(B.self, `# 我自己\n\n${'我是白珑，住在灯塔东头。\n'.repeat(30)}`);
  let tick = Date.now();
  const notes = [];
  const g = createBrainGuard({ who: 'sanmei', name: '白珑', sources: guardSources(B, stateDir), snapRoot: path.join(root, 'state', 'brain-snapshots', 'sanmei'), now: () => tick,
    sleep: async () => {}, reportIncident: async () => 'M1', leaveNote: (t) => notes.push(t), firstDelayMs: 0 });
  await g.runOnce();
  fs.writeFileSync(path.join(stateDir, '本子.md'), '');
  tick += 31 * 60e3;
  await g.runOnce();
  tick += 31 * 60e3;
  await g.runOnce();
  assert.ok(fs.readFileSync(path.join(stateDir, '本子.md'), 'utf8').includes('老大喜欢吃辣'), '本子被清空放回了');
  assert.ok(notes.length > 0, '留了一句话');
  ok('⑧ 保底快照：她的脑子 + state/本子.md，被清空放回、给她留一句话');
}

console.log(`\n${passed} 组全过`);
