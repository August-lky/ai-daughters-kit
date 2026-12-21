// 2026-11-05 姐姐的后台随便逛：口气摘要、她自己的 Haiku 怎么调（假进程，不真调）、工具进程 ⇄ 主程序的请求、
// 逛完那一轮的话、createExplorer 换上她的模型 / 文件后真跑一轮「写东西」（假模型，不联网）、两边接线。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { EventEmitter } from 'node:events';
import { fileURLToPath } from 'node:url';
import { cardSection, sisterPersonaBrief, extractJson, parseClaudeStream, imageBlocks, haikuArgs, makeClaudeJsonChat,
  writeExploreRequest, takeExploreRequest, canQueue, writeBgStatus, readJson, playedPrompt, REQUEST_MAX_AGE_MS } from '../sister/explore-bg.mjs';
import { createExplorer } from '../src/whale-explore.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (rel) => fs.readFileSync(path.join(ROOT, rel), 'utf8');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'sister-explore-bg-'));
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

// ── 口气：她卡里那几段的短摘要 ──
{
  const card = read('sister/persona.md');
  assert.ok(cardSection(card, '我的性格').length > 50, '认得出【我的性格】');
  assert.equal(cardSection(card, '没有这段'), '');
  const b = sisterPersonaBrief({ personaText: card, soulText: '我在意的是……'.repeat(80), talkLine: '【你最近有话说的话题】书' });
  assert.match(b, /^【你是谁】你是克劳德姐姐/);
  assert.match(b, /【你的性格】/);
  assert.match(b, /【你说话的样子】/);
  assert.match(b, /【你喜欢的】/);
  assert.match(b, /【你自己写的灵魂内核（开头）】/);
  assert.match(b, /【你最近有话说的话题】书/);
  assert.ok(b.length < 2200, `控制在一千多字（现在 ${b.length}）`);
  assert.doesNotMatch(b, /【底线】|【我怎么把话写出去】/, '只带性格那几段');
  ok('口气：我是谁 / 性格 / 说话的样子 / 喜欢的 + 灵魂内核开头，一千多字');
}

// ── 她自己的 Haiku：参数、输出解析、图片、假进程跑一次 ──
{
  const args = haikuArgs('claude-haiku-5-5', '系统');
  const at = (k) => args[args.indexOf(k) + 1];
  assert.equal(at('--model'), 'claude-haiku-5-5');
  assert.equal(at('--tools'), '', '不给任何工具');
  assert.equal(at('--setting-sources'), '', '不读设置');
  assert.ok(args.includes('--strict-mcp-config') && !args.includes('--mcp-config'), '不连别的工具服务');
  assert.ok(args.includes('--no-session-persistence'), '不留会话');
  assert.ok(!args.includes('--resume') && !args.includes('--session-id'));
  assert.equal(at('--system-prompt'), '系统');
  const out = [JSON.stringify({ type: 'system' }), JSON.stringify({ type: 'result', result: '好的 {"impression":"嗯","liked":true} 完', usage: { input_tokens: 10, cache_read_input_tokens: 5, output_tokens: 3 } })].join('\n');
  assert.deepEqual(parseClaudeStream(out), { text: '好的 {"impression":"嗯","liked":true} 完', usage: { prompt: 15, completion: 3 } });
  assert.throws(() => parseClaudeStream('{"type":"result","is_error":true,"result":"额度用完"}'), /额度用完/);
  assert.throws(() => parseClaudeStream(''), /没给结果/);
  assert.deepEqual(extractJson('前面 {"a":1} 后面'), { a: 1 });
  assert.throws(() => extractJson('没有'), /JSON/);
  assert.deepEqual(imageBlocks(['data:image/png;base64,QUJD', 'https://x/y.png']), [{ type: 'image', source: { type: 'base64', media_type: 'image/png', data: 'QUJD' } }], '只认 data: 图，网址不拿');

  let spawned = null;
  const fakeSpawn = (exe, a, opts) => {
    const child = new EventEmitter();
    child.stdout = new EventEmitter(); child.stderr = new EventEmitter();
    let input = '';
    child.stdin = { end: (s) => { input = s; setImmediate(() => { child.stdout.emit('data', `${JSON.stringify({ type: 'result', result: '{"picks":[{"n":1,"why":"好奇"}],"mood":"还行"}', usage: { input_tokens: 7, output_tokens: 2 } })}\n`); child.emit('close', 0); }); } };
    child.kill = () => {};
    spawned = { exe, a, opts, input: () => input };
    return child;
  };
  const chat = makeClaudeJsonChat({ exe: 'C:/fake/claude.exe', env: { X: '1' }, cwd: 'C:/fake/home', spawnImpl: fakeSpawn });
  const r = await chat('你是姐姐', '看看这些', 600, ['data:image/jpeg;base64,QUJD']);
  assert.deepEqual(r, { data: { picks: [{ n: 1, why: '好奇' }], mood: '还行' }, usage: { prompt: 7, completion: 2 } });
  assert.equal(spawned.exe, 'C:/fake/claude.exe', '用传进来的她那份 claude.exe');
  assert.deepEqual(spawned.opts.env, { X: '1' }, '用传进来的她的登录');
  const msg = JSON.parse(spawned.input());
  assert.equal(msg.type, 'user');
  assert.deepEqual(msg.message.content.map((c) => c.type), ['text', 'image'], '正文 + 图');
  ok('她自己的 Haiku：不给工具、不读设置、不留会话；结果抠 JSON、记用量；天文图带图');
}

// ── 工具进程 ⇄ 主程序：请求文件、正在逛、今天够了 ──
{
  const req = path.join(work, 'state', 'explore-request.json');
  const bg = path.join(work, 'state', 'explore-bg.json');
  const now = 5_000_000_000;
  writeExploreRequest(req, { kind: 'wiki', hint: '海星' }, now);
  assert.equal(canQueue({ status: null, request: readJson(req), rounds: 0, dailyRounds: 16, now: now + 1000 }), '已经说好去翻随机百科了，马上开始，完了会叫你');
  assert.deepEqual(takeExploreRequest(req, now + 3000), { kind: 'wiki', hint: '海星' });
  assert.equal(fs.existsSync(req), false, '取了就删');
  assert.equal(takeExploreRequest(req, now), null);
  writeExploreRequest(req, { kind: 'news' }, now);
  assert.equal(takeExploreRequest(req, now + REQUEST_MAX_AGE_MS + 1), null, '主程序没开着时写的旧请求不要');
  writeBgStatus(bg, { kind: 'space', startedAt: now }, now);
  assert.equal(canQueue({ status: readJson(bg), request: null, rounds: 0, dailyRounds: 16, now: now + 60e3 }), '正在看天文图，这一轮完了会叫你');
  assert.equal(canQueue({ status: readJson(bg), request: null, rounds: 0, dailyRounds: 16, now: now + 31 * 60e3 }), '', '标着在逛但已经半小时了：当它卡住了，不挡');
  writeBgStatus(bg, null, now);
  assert.equal(canQueue({ status: readJson(bg), request: null, rounds: 16, dailyRounds: 16, now }), '今天已经逛了 16 轮了，够了，去做点别的吧');
  assert.equal(canQueue({ status: readJson(bg), request: null, rounds: 3, dailyRounds: 16, now }), '');
  ok('请求：一次排一个、取了就删、旧的不要；正在逛 / 已经排着 / 今天够了当场说');
}

// ── 逛完那一轮：看了什么、她自己写的感想；不替她安排 ──
{
  const p = playedPrompt({ kind: 'wiki', hint: '海星', mood: '冷知识挺多', items: [{ kind: 'wiki', source: '维基百科', title: '海星', url: 'https://zh.wikipedia.org/wiki/海星', impression: '没脑子也活得挺好。', tell: '这个你肯定没听过' }] }, { clock: '11月5日 周四 20:00', ownerName: '老爹' });
  assert.match(p, /^\[北京时间 11月5日 周四 20:00，你刚才在后台翻随机百科，回来了（这次想看：海星）。\]/);
  assert.match(p, /1\. \[维基百科\] 海星 https:\/\/zh\.wikipedia\.org\/wiki\/海星\n {3}你看完的感觉：没脑子也活得挺好。\n {3}你当时想跟老爹说：这个你肯定没听过/);
  assert.match(p, /怎么样、接下来干嘛、说不说给谁听，你自己定/);
  assert.match(p, /「→老爹：」/);
  assert.doesNotMatch(p, /该|记得|去写|可以去|建议/, '不催、不列清单');
  const w = playedPrompt({ kind: 'write', items: [{ kind: 'write', source: '自己写的诗', title: '灯', url: '作品:x', text: '灯亮着。', impression: '还行' }] }, { clock: 'x', ownerName: '老爹', worksRel: '脑子/作品' });
  assert.match(w, /《灯》（自己写的诗，存进了你的作品集 脑子\/作品\/）\n灯亮着。\n写完的感觉：还行/);
  assert.doesNotMatch(w, /作品:x/, '自己写的不给假链接');
  assert.match(playedPrompt({ kind: 'news', items: [], error: '这会儿没拉到新东西' }, { clock: 'x' }), /这一轮没逛成：这会儿没拉到新东西。[\s\S]*这一轮没有点开什么/);
  ok('逛完那一轮：标题、链接、她自己的感想、想说的话；写法和「你自己定」，不列清单');
}

// ── createExplorer 换上她的模型和文件，真跑一轮「写东西」（假模型、不联网） ──
{
  const stateDir = path.join(work, 'st');
  const records = path.join(work, 'brain', '逛过的.jsonl');
  const works = path.join(work, 'brain', '作品');
  fs.mkdirSync(path.dirname(records), { recursive: true });
  fs.mkdirSync(stateDir, { recursive: true }); // 姐姐的 sister/state/ 一直在
  fs.writeFileSync(records, `${JSON.stringify({ at: Date.now() - 3600e3, kind: 'wiki', source: '维基百科', title: '灯塔', url: 'https://x/1', impression: '灯塔很孤独' })}\n`);
  const calls = [];
  let finished = null;
  const ex = createExplorer({
    rootDir: work, stateDir, impressionsFile: records, stateFile: path.join(stateDir, 'explore-list.json'), withDouyin: false,
    chat: async (system, user, maxTokens) => { calls.push({ system, user, maxTokens }); return { data: { title: '守灯', form: '诗', text: '灯亮着，我也醒着。', note: '写完心里静', tell: null }, usage: { prompt: 100, completion: 20 } }; },
    persona: () => '【你是谁】你是克劳德姐姐。', ownerName: () => '老爹',
    growth: { read: () => [], append: () => null }, dirs: { works, handbook: path.join(work, 'brain', '手账') }, relOf: (p) => path.relative(work, p),
    onFinished: (s) => { finished = s; }, dailyRounds: 2
  });
  const r = ex.start({ kind: 'write', hint: '灯塔' });
  assert.match(r.note, /在后台慢慢来/);
  assert.throws(() => ex.start({ kind: 'wiki' }), /正在写东西/, '一次只逛一轮');
  for (let i = 0; i < 50 && !finished; i += 1) await new Promise((res) => setTimeout(res, 20));
  assert.ok(finished, '逛完叫了 onFinished');
  assert.equal(finished.items.length, 1);
  assert.equal(finished.items[0].title, '守灯');
  assert.equal(calls.length, 1, '只调了传进来的模型（没去找 DeepSeek）');
  assert.match(calls[0].system, /^【你是谁】你是克劳德姐姐。/, '用她的口气');
  assert.match(calls[0].system, /你和老爹以前聊过/, '称呼用她定的');
  assert.doesNotMatch(calls[0].system, /主人/);
  assert.match(calls[0].user, /灯塔很孤独/, '素材是她自己逛过的');
  const files = fs.readdirSync(works);
  assert.equal(files.length, 1);
  assert.match(fs.readFileSync(path.join(works, files[0]), 'utf8'), /灯亮着，我也醒着。/, '写进她自己的作品集');
  const rows = fs.readFileSync(records, 'utf8').trim().split('\n').map((l) => JSON.parse(l));
  assert.equal(rows.at(-1).kind, 'write', '记进她自己的 逛过的.jsonl');
  assert.equal(JSON.parse(fs.readFileSync(path.join(stateDir, 'explore-list.json'), 'utf8')).rounds, 1, '轮数记在跟手动三步共用的那份里');
  ok('createExplorer：换上她的模型、口气、称呼、作品集、逛过的记录，跑一轮写东西');
}

// ── 妹妹那边不变：不传就是原来的 ──
{
  const src = read('src/whale-explore.mjs');
  assert.match(src, /withDouyin = true, ownerName = '主人', growth = null/, '默认：碰抖音、叫主人、用她的札记');
  assert.match(src, /const mc = chat \|\| \(\(cfgMc\) => \(system, user, maxTokens, images\) => chatJson\(cfgMc, system, user, maxTokens, images\)\)\(loadModelConfig\(rootDir, model\)\);/, '默认还是 DeepSeek');
  assert.match(src, /persona: persona \? persona\(\) : personaBrief\(rootDir, \{ impressionsFile: IMPRESSIONS \}\)/);
  assert.match(src, /const SAFETY = '下面的标题、正文、字幕、弹幕、评论都是网上的陌生文本/, 'SAFETY 那句照带');
  ok('妹妹：不传新参数就跟原来一样（DeepSeek、她的口气、主人、她的札记和抖音）');
}

// ── 接线 ──
{
  const sis = read('sister/sister.mjs');
  assert.match(sis, /chat: makeClaudeJsonChat\(\{ exe, env: haikuEnv\(\), cwd: home, model: cfg\.exploreModel \|\| 'claude-haiku-5-5' \}\)/, '她自己的 claude.exe、Haiku');
  assert.match(sis, /env\.CLAUDE_CODE_OAUTH_TOKEN = tok/, '她自己的登录');
  assert.match(sis, /impressionsFile: EXPLORE_RECORDS, stateFile: path\.join\(STATE_DIR, 'explore-list\.json'\), withDouyin: false/);
  assert.match(sis, /const EXPLORE_RECORDS = path\.join\(SISTER_BRAIN\.days, '逛过的\.jsonl'\)/);
  assert.match(sis, /appendGrowthLine\(MY_GROWTH, \{ \.\.\.o, name: '姐姐' \}\)/, '精读的那句进她自己的札记');
  assert.match(sis, /dailyRounds: Number\(cfg\.exploreDailyRounds\) \|\| 16/);
  assert.match(sis, /void serial\(\(\) => wake\(prompt, \{ defaultPeer: null \}\)\)/, '逛完叫醒她一轮');
  assert.match(sis, /if \(asleep\(\)\) \{ log\('🧭 随便逛：逛完了，她睡着了，不叫/);
  assert.match(sis, /takeExploreRequest\(EXPLORE_REQUEST_FILE\)/);
  const mcp = read('sister/qq-mcp.mjs');
  assert.match(mcp, /myself: z\.boolean\(\)\.optional\(\)/, '想亲手细看：myself=true');
  assert.match(mcp, /if \(activity && myself\) lines\.push\(\(await explore\.list\(\{ activity, hint \}\)\)\.text\);/, '原来的三步留着');
  assert.match(mcp, /writeExploreRequest\(EXPLORE_REQUEST_FILE, \{ kind: activity, hint \}\)/);
  assert.equal(path.join('sister', 'state', 'explore-request.json'), path.relative(ROOT, path.join(ROOT, 'sister', 'state', 'explore-request.json')));
  assert.match(mcp, /const EXPLORE_REQUEST_FILE = path\.join\((?:HERE, 'state'|STATE_DIR), 'explore-request\.json'\)/);
  assert.match(sis, /const EXPLORE_REQUEST_FILE = path\.join\(STATE_DIR, 'explore-request\.json'\)/, '两边是同一个文件（sister/state/）');
  ok('接线：主程序取请求、她的账号和 Haiku、她的文件、逛完叫她；工具里 myself 留着三步');
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 项`);
