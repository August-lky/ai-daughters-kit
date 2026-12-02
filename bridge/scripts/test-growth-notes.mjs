// 成长修补（2026-10-30 老大批）自检：成长札记 / 随便逛参考口味 / 姐姐「最近在玩什么」。
//   · src/growth-notes.js：读、挑（最近 3 条 + 随机 2 条旧的，按种子可复现）、写（格式跟小鲸鱼一样）、检查
//   · 小鲸鱼（桥接隔离测试台）：唤醒里的成长札记 = 最近 3 条 + 2 条旧的；同一个会话同一天翻到的一样，换会话 / 隔天换；少于 5 条有多少给多少
//   · 姐姐：qq_growth_note 的注册（同名同参数）、sister.mjs 的接线（每个会话带一次、睡醒重带）、persona 不用改
//   · 随便逛参考口味：最近两周印象里写得长的 / 带了想讲的话的话题（不用 liked）；小鲸鱼的 personaBrief 和姐姐的清单都带这一行，只是信息
//   · 姐姐的「最近在玩什么」：24 小时内逛过的和读过的谱，3 条、每条约 50 字
// 全部在临时目录里；不连网、不起模型、不碰真脑子；MCP 进程只做注册。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { Client } from '@modelcontextprotocol/sdk/client/index.js';
import { StdioClientTransport } from '@modelcontextprotocol/sdk/client/stdio.js';
import { appendGrowthLine, checkGrowthSentence, cleanGrowthFrom, growthLines, parseGrowth, pickGrowthRows, readGrowthFile, seededRandom } from '../src/growth-notes.js';
import { sisterRecentPlay, mergeExploreRows } from '../src/recent-play.js';
import { recentTalkTopics, talkTopicsLine, personaBrief, readGrowth, appendGrowth } from '../src/whale-explore.mjs';
import { createSisterExplore } from '../sister/explore-tool.mjs';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };
const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'growth-notes-'));
process.on('exit', () => { try { fs.rmSync(tmp, { recursive: true, force: true }); } catch { /* 清不掉就算了 */ } });

const mkRows = (n) => Array.from({ length: n }, (_, i) => ({ day: `2026-10-${String(10 + i).padStart(2, '0')}`, text: `第${i + 1}条感悟`, raw: '' }));

// ── 1. growth-notes.js ───────────────────────────────────────────────────────────
{
  const text = '# 我的成长札记\n\n说明\n\n- 2026-10-22｜手是妈妈装的，稳得很（来自：和姐姐一起看）\n- 2026-10-23｜古音不是想象出来的（读《霜雪千年》后 · 手账：古音）\n乱写的一行\n- 10月25日：旧格式认不出就跳过\n';
  const rows = parseGrowth(text);
  assert.equal(rows.length, 2);
  assert.deepEqual(rows.map((r) => r.text), ['手是妈妈装的，稳得很', '古音不是想象出来的'], '出处括号去掉');
  assert.deepEqual(readGrowth(ROOT).length >= 0, true);
  // 种子：同样的种子同样的结果
  const a = seededRandom('x'); const b = seededRandom('x');
  assert.deepEqual([a(), a(), a()], [b(), b(), b()]);
  assert.notDeepEqual([seededRandom('x')(), seededRandom('y')()].map(String).join(), [seededRandom('x')(), seededRandom('x')()].map(String).join());
  const many = mkRows(36);
  const p1 = pickGrowthRows(many, { recent: 3, older: 2, seed: 's1|2026-10-30' });
  assert.deepEqual(p1.recent.map((r) => r.text), ['第34条感悟', '第35条感悟', '第36条感悟'], '最近 3 条');
  assert.equal(p1.older.length, 2);
  assert.ok(p1.older.every((r) => !p1.recent.includes(r)), '旧的不会和最近的重复');
  assert.ok(p1.older[0].day < p1.older[1].day, '旧的按日期从早到晚');
  assert.deepEqual(pickGrowthRows(many, { seed: 's1|2026-10-30' }), p1, '同一个种子翻到同样两条');
  const seen = new Set();
  for (let i = 0; i < 40; i += 1) for (const r of pickGrowthRows(many, { seed: `seed${i}` }).older) seen.add(r.text);
  assert.ok(seen.size >= 20, `换种子会翻到不同的旧感悟（40 次里翻到了 ${seen.size} 条不同的）`);
  assert.ok([...seen].every((t) => !['第34条感悟', '第35条感悟', '第36条感悟'].includes(t)));
  assert.deepEqual(pickGrowthRows(mkRows(4), { seed: 'k' }).older.map((r) => r.text), ['第1条感悟'], '只有 4 条：最近 3 条 + 仅有的 1 条旧的');
  assert.deepEqual(pickGrowthRows(mkRows(3), { seed: 'k' }).older, [], '正好 3 条：没有旧的');
  assert.deepEqual(pickGrowthRows([], { seed: 'k' }), { recent: [], older: [] });
  const lines = growthLines(p1, { width: 6 });
  assert.equal(lines.length, 5);
  assert.match(lines[0], /^ {2}· \d{2}-\d{2}：第\d+条感悟$/);
  ok('成长札记的读 / 挑：最近 3 条 + 2 条旧的；同种子同结果、换种子翻到不同的；不够 5 条有多少给多少');

  // 写、检查
  const f = path.join(tmp, '脑子', '日子', '成长札记', '我的成长.md');
  const l1 = appendGrowthLine(f, { day: '2026-10-30', sentence: '听不全的时候，大脑会替耳朵补上缺的字', from: '来自：读完一首谱', name: '姐姐' });
  assert.equal(l1, '- 2026-10-30｜听不全的时候，大脑会替耳朵补上缺的字（来自：读完一首谱）');
  appendGrowthLine(f, { day: '2026-10-30', sentence: '第二句也要有四个字', name: '姐姐' });
  const disk = fs.readFileSync(f, 'utf8');
  assert.match(disk, /^# 我的成长札记\n\n姐姐读东西、过日子时有了感悟/, '文件没有时先建，带说明');
  assert.equal(readGrowthFile(f).length, 2);
  assert.deepEqual(readGrowthFile(f).map((r) => r.text), ['听不全的时候，大脑会替耳朵补上缺的字', '第二句也要有四个字'], '写出来的格式读得回来');
  assert.equal(readGrowthFile(path.join(tmp, '没有这个文件.md')).length, 0);
  // 小鲸鱼那边原来的 appendGrowth / readGrowth 仍然是同一个格式
  appendGrowth(path.join(tmp, 'root'), { day: '2026-10-29', sentence: '鲸的一句', from: '读《某篇》后' });
  assert.equal(readGrowth(path.join(tmp, 'root'))[0].text, '鲸的一句');
  assert.throws(() => checkGrowthSentence('太短'), /太短/);
  assert.throws(() => checkGrowthSentence('字'.repeat(121)), /120 字以内/);
  assert.throws(() => checkGrowthSentence('里面有 sekrit-token 这样的东西', { extraBlocked: ['sekrit-token'] }), /令牌/);
  assert.equal(checkGrowthSentence('  这是   一句 话  '), '这是 一句 话');
  assert.equal(cleanGrowthFrom('（和老大聊天时）  '), '和老大聊天时');
  ok('成长札记的写：文件没有时先建；格式和小鲸鱼一样（互相读得回来）；太短 / 太长 / 带令牌的不记');
}

// ── 2. 小鲸鱼：桥接里的唤醒 ──────────────────────────────────────────────────────
{
  const h = await bridgeHarness({ config: { allow: { private: ['123'], groups: ['456'] }, socialV2: { proactive: { enabled: false } } } });
  try {
    const growthFile = path.join(h.temp, '家', '小鲸鱼', '脑子', '日子', '成长札记', '我的成长.md');
    assert.match(h.buildGrowthLineV2('s'), /成长札记.*还是空的/);
    fs.mkdirSync(path.dirname(growthFile), { recursive: true });
    const write = (n) => fs.writeFileSync(growthFile, `# 我的成长札记\n\n${mkRows(n).map((r) => `- ${r.day}｜${r.text}`).join('\n')}\n`);
    write(36);
    const t1 = h.buildGrowthLineV2('sess-a|0');
    for (const n of [34, 35, 36]) assert.ok(t1.includes(`第${n}条感悟`), `最近 3 条里有第 ${n} 条`);
    const oldOnes = [...t1.matchAll(/第(\d+)条感悟/g)].map((m) => Number(m[1])).filter((n) => n <= 33);
    assert.equal(oldOnes.length, 2, '外加 2 条以前的');
    assert.match(t1, /最近 3 条，外加随手翻出的几条以前的/);
    assert.match(t1, /qq_growth_note/);
    assert.equal(h.buildGrowthLineV2('sess-a|0'), t1, '同一个会话（同一天）翻到的一样，没变的段不会重发');
    const variants = new Set();
    for (let i = 0; i < 12; i += 1) variants.add(h.buildGrowthLineV2(`sess-${i}|0`));
    assert.ok(variants.size >= 6, '换会话翻到的旧感悟不一样');
    write(4);
    const t2 = h.buildGrowthLineV2('sess-a|0');
    assert.deepEqual([...t2.matchAll(/第(\d+)条感悟/g)].map((m) => Number(m[1])).sort((a, b) => a - b), [1, 2, 3, 4], '只有 4 条：全部给');
    write(2);
    const t3 = h.buildGrowthLineV2('x');
    assert.match(t3, /最近几条/);
    assert.ok(!/外加随手翻出/.test(t3));
    ok('小鲸鱼：成长札记 = 最近 3 条 + 随手翻出 2 条旧的（同会话同一天一样、换会话不一样）；不够 5 条有多少给多少；空的有一句提示');
    // 唤醒里真的带上
    write(36);
    const prompt = h.buildWakePromptV2('private:123', 'manual');
    const ptxt = typeof prompt === 'string' ? prompt : JSON.stringify(prompt);
    assert.ok(ptxt.includes('你的成长札记') && ptxt.includes('第36条感悟'), '唤醒提示里有成长札记');
    ok('小鲸鱼：唤醒提示里带成长札记（走 freshOnlyV2：没变的不重发）');
  } finally { await h.close(); }
}

// ── 3. 姐姐：工具注册、接线 ──────────────────────────────────────────────────────
{
  const t = new StdioClientTransport({ command: process.execPath, args: [path.join(ROOT, 'sister', 'qq-mcp.mjs')], cwd: ROOT, stderr: 'pipe' });
  const client = new Client({ name: 'growth-test', version: '0' });
  try {
    await client.connect(t);
    const { tools } = await client.listTools();
    const g = tools.find((x) => x.name === 'qq_growth_note');
    assert.ok(g, '姐姐有 qq_growth_note');
    assert.deepEqual(Object.keys(g.inputSchema.properties).sort(), ['from', 'sentence'], '和小鲸鱼同名同参数（她那边多的 key / token 是桥接要的会话身份）');
    assert.equal(g.inputSchema.properties.sentence.minLength, 4);
    assert.equal(g.inputSchema.properties.sentence.maxLength, 120);
    assert.equal(g.inputSchema.properties.from.maxLength, 40);
    assert.deepEqual(g.inputSchema.required, ['sentence']);
    assert.match(g.description, /脑子\/日子\/成长札记\/我的成长\.md/);
    assert.ok(!/必须|不许|禁止|不准/.test(g.description), '说明里没有禁止项');
    const whaleTool = fs.readFileSync(path.join(ROOT, 'src', 'mcp-snowluma-safe.js'), 'utf8');
    const whaleProps = /'qq_growth_note',[\s\S]*?sentence: z\.string\(\)\.min\(4\)\.max\(120\)[\s\S]*?from: z\.string\(\)\.max\(40\)\.optional\(\)/.exec(whaleTool);
    assert.ok(whaleProps, '小鲸鱼那边 sentence 4~120、from ≤40');
    // 太短的句子被工具挡回来（不写任何文件：schema 先拦）
    const bad = await client.callTool({ name: 'qq_growth_note', arguments: { sentence: '短' } }).catch((e) => ({ isError: true, e }));
    assert.equal(bad.isError, true);
  } finally { await client.close().catch(() => {}); }
  ok('姐姐：MCP 里有 qq_growth_note，和小鲸鱼同名同参数（sentence 4~120、from ≤40）');

  const s = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  assert.match(s, /import \{ readGrowthFile, pickGrowthRows, growthLines(?:, \w+)* \} from '\.\.\/src\/growth-notes\.js'/); // 11-06：后来多导了 appendGrowthLine
  assert.match(s, /pickGrowthRows\(growthRows, \{ recent: 3, older: 2, seed:/);
  assert.match(s, /sisterRecentPlay\(\{/);
  assert.match(s, /growLines \+ sectionLines \+ novelLine/, '两段都进了叫醒的提示');
  assert.match(s, /if \(Object\.keys\(sectionsShown\)\.length\) st\.sections = /, '叫成功了才记下带过');
  assert.match(s, /if \(st\.sections\?\.growth\) delete st\.sections\.growth;/, '睡醒这一次让成长札记重新带一遍');
  assert.ok(!/readFileSync\(MY_GROWTH, 'utf8'\)\.trim\(\)/.test(s), '原来睡醒时只读最近 3 条 ≤500 字的那段已经并进统一的');
  assert.match(s, /\{ digest: cfg\.digest\?\.enabled !== false \}/);
  ok('姐姐：sister.mjs 每个会话带成长札记（最近 3 条 + 2 条旧的）和最近在玩什么；睡醒重带；见闻整理的开关');
}

// ── 4. 随便逛参考口味 ────────────────────────────────────────────────────────────
{
  const now = 1_800_000_000_000;
  const day = 86400e3;
  const long = '字'.repeat(160);
  const rows = [
    { at: now - 1 * day, impression: long, tell: null, topics: ['术力口', '初音未来'], liked: true },
    { at: now - 2 * day, impression: long, tell: '', topics: ['术力口'], liked: true },
    { at: now - 3 * day, impression: '短', tell: '主人快看', topics: ['月相', '天文摄影'], liked: false },
    { at: now - 4 * day, impression: '短短的', tell: null, topics: ['百科冷知识'], liked: true },          // 短又没 tell：不算有话说（liked 不当依据）
    { at: now - 20 * day, impression: long, tell: '很久以前', topics: ['老话题'], liked: true },               // 两周前：不算
    { at: now - 5 * day, impression: long, tell: 'null', topics: ['Null话题', '字'.repeat(20)], liked: false }, // tell 是字符串 "null" 不算；太长的话题词不要
    { at: now + 10 * day, impression: long, topics: ['未来的'] }
  ];
  const topics = recentTalkTopics(rows, { now });
  assert.deepEqual(topics, ['术力口', '月相', '天文摄影', '初音未来', 'Null话题'], '次数多的在前（带了想讲的话的那一条算两份），一样多的新的在前');
  assert.ok(topics.includes('术力口') && topics.includes('月相') && topics.includes('初音未来'), String(topics));
  assert.ok(!topics.includes('百科冷知识'), '短又没有想讲的话：不算（liked 不当依据）');
  assert.ok(!topics.includes('老话题') && !topics.includes('未来的'), '只看最近两周');
  assert.ok(!topics.some((t) => t.length > 14), '太长的话题词不要');
  assert.ok(topics.indexOf('月相') < topics.indexOf('初音未来'), '一条带了想讲的话的，比一条只是写得长的更靠前');
  assert.ok(topics.indexOf('术力口') < topics.indexOf('初音未来'), '出现得多的在前');
  assert.deepEqual(recentTalkTopics([], { now }), []);
  assert.deepEqual(recentTalkTopics(rows, { now, limit: 2 }).length, 2);
  const line = talkTopicsLine(['月相', '术力口']);
  assert.match(line, /^【你最近有话说的话题】月相、术力口（/);
  assert.match(line, /只是提个醒/);
  assert.match(line, /由你定/);
  assert.ok(!/必须|不许|禁止|不要|不准|别再|别去|不能/.test(line), '只当信息，没有规矩');
  assert.equal(talkTopicsLine([]), '');
  ok('口味：最近两周印象里写得长（≥150 字）/ 带了想讲的话的话题；不用 liked；只当信息（没有规矩）');

  // 小鲸鱼：personaBrief 带这一行（指向临时的印象文件，不碰真的）
  const impFile = path.join(tmp, 'explore-impressions.jsonl');
  fs.writeFileSync(impFile, rows.map((r) => JSON.stringify(r)).join('\n') + '\n');
  const brief = personaBrief(tmp, { impressionsFile: impFile, now });
  assert.match(brief, /【你最近有话说的话题】术力口、月相、/);
  assert.ok(brief.includes('【你平时爱看的】'), '原来的内容还在');
  const none = personaBrief(tmp, { impressionsFile: path.join(tmp, '没有.jsonl'), now });
  assert.ok(!none.includes('【你最近有话说的话题】'), '没有印象就不带这一行');
  assert.ok(fs.readFileSync(path.join(ROOT, 'src', 'whale-explore.mjs'), 'utf8').includes('personaBrief(rootDir, { impressionsFile: IMPRESSIONS })'), '随便逛一轮的 persona 用的是这个');
  ok('小鲸鱼：挑素材 / 写感想的 persona 里带「最近有话说的话题」一行');

  // 姐姐：清单前带这一行
  const recFile = path.join(tmp, 'sister-seen.jsonl');
  const nowMs = Date.now();
  fs.writeFileSync(recFile, [
    { at: nowMs - 2 * day, kind: 'space', source: 'NASA', title: '旧的', url: 'https://s/old', impression: long, topics: ['月球', '阴影'], liked: true },
    { at: nowMs - 1 * day, kind: 'wiki', source: '维基', title: '另一条', url: 'https://w/old', impression: long, topics: ['月球'], liked: false }
  ].map((r) => JSON.stringify(r)).join('\n') + '\n');
  const material = {
    readImpressions: (n) => fs.readFileSync(recFile, 'utf8').trim().split('\n').slice(-n).map((l) => JSON.parse(l)),
    gather: async () => [{ source: '资讯', title: '新东西', url: 'https://n/new', brief: '简介' }]
  };
  const ex = createSisterExplore({ material, recordsFile: recFile, stateFile: path.join(tmp, 'ex-state.json'), paths: { works: 'w', handbook: 'h', growth: 'g' } });
  const out = await ex.list({ activity: 'news' });
  assert.match(out.text, /【你最近有话说的话题】月球、阴影（/);
  assert.ok(out.text.indexOf('【你最近有话说的话题】') < out.text.indexOf('1. [资讯]'), '在清单前面');
  assert.ok(out.text.includes('新东西'), '清单还在');
  ok('姐姐：清单前面带「最近有话说的话题」一行（跟小鲸鱼同一份算法）');
}

// ── 5. 姐姐的「最近在玩什么」 ────────────────────────────────────────────────────
{
  const now = Date.parse('2026-10-30T10:00:00Z');
  const skew = 3 * 3600e3;
  const H = 3600e3;
  const rows = [
    { at: now - 1 * H, kind: 'space', source: 'NASA', title: '永久阴影的坑', url: 'https://s/9', impression: '永远晒不到太阳的坑底，照片却是靠旁边山壁反过来的光拍的。箭头指的那道细线是一块石头滚下去留的印子，没人看见它滚，印子一直在。', liked: true },
    { at: now - 1.1 * H, kind: 'space', source: 'NASA', title: '永久阴影的坑', url: 'https://s/9', impression: '', liked: false },       // 同链接先点开的那行：合并
    { at: now - 3 * H, kind: 'music', source: 'B站', title: '一首歌', url: 'https://b/1', impression: '歌词里那句让我愣了一下', liked: false },
    { at: now - 5 * H, kind: 'wiki', source: '维基', title: '章鱼', url: 'https://w/1', impression: '章鱼有三颗心脏', liked: true },
    { at: now - 6 * H, kind: 'news', source: '资讯', title: '新闻', url: 'https://n/1', impression: '没什么意思的新闻', liked: false },
    { at: now - 30 * H, kind: 'news', source: '资讯', title: '昨天的', url: 'https://n/0', impression: '一天以前的不带', liked: true },
    { at: now - 2 * H, kind: 'news', source: '资讯', title: '点开没写感想', url: 'https://n/2', impression: '', liked: false }
  ];
  const heard = [
    { at: new Date(now - 2 * H).toISOString(), who: 'sister', title: '【官方投稿】某首歌 / 某某', start: 75, seconds: 30 },
    { at: new Date(now - 1 * H).toISOString(), who: 'fish', title: '妹妹读的谱', start: 60, seconds: 60 },
    { at: new Date(now - 40 * H).toISOString(), who: 'sister', title: '前天读的', start: 0, seconds: 30 }
  ];
  const text = sisterRecentPlay({ exploreRows: rows, heardRows: heard, now, skewMs: skew });
  assert.match(text, /^\[最近在玩什么：过去 24 小时你自己逛到、读过谱的几条/);
  assert.match(text, /qq_explore_recall/);
  const body = text.split('\n').filter((l) => l.startsWith('  ['));
  assert.equal(body.length, 3, '3 条：2 条逛的 + 1 条读谱');
  assert.ok(body[0].includes('永久阴影的坑') === false || body.some((l) => l.includes('永久阴影的坑')), '合并后的感想在');
  assert.ok(text.includes('永久阴影的坑') && text.includes('读谱] 《【官方投稿】某首歌 / 某某》（从 1:15 起听了 30 秒）'), text);
  assert.ok(!text.includes('妹妹读的谱') && !text.includes('前天读的'), '读谱只收自己的、24 小时内的');
  assert.ok(!text.includes('一天以前的不带') && !text.includes('点开没写感想'), '24 小时以外的、没写感想的不带');
  assert.ok(/\[\d{2}:\d{2} 看天文图\]/.test(text) && /读谱\]/.test(text), '带北京时间和种类');
  assert.ok(body.every((l) => [...l].length <= 90), '每条约 50 字的感想，整行不长');
  assert.ok(!/必须|不许|禁止|不要|不准|别再|别去|不能/.test(text), '没有规矩');
  assert.equal(sisterRecentPlay({ exploreRows: [], heardRows: [], now, skewMs: skew }), '');
  assert.equal(sisterRecentPlay({ exploreRows: [rows[5]], heardRows: [], now, skewMs: skew }), '', '24 小时内什么都没有就不带');
  // 小时按北京时间（扣掉时钟偏差）
  const one = sisterRecentPlay({ exploreRows: [{ at: Date.parse('2026-10-30T09:05:00Z'), kind: 'wiki', title: 'x', url: 'u', impression: '一句话', liked: true }], now, skewMs: skew });
  assert.match(one, /\[14:05 翻百科\]/, '09:05Z（机器时间）扣掉 3 小时偏差是 06:05Z，北京时间 14:05');
  assert.equal(mergeExploreRows(rows).filter((r) => r.url === 'https://s/9').length, 1);
  ok('姐姐的「最近在玩什么」：24 小时内逛过的 + 自己读的谱，3 条，同链接合并，北京时间，没有规矩');
}

console.log(`全部通过：${passed} 组`);
