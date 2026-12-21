// 2026-12-03 黑话 / 网感长得快一点：妹妹的表接通、家里叫法不进表、按最近排、第一次见就查（每天有上限）、清旧候选、
// 每天冲浪（梗百科 + B 站）、说话语料每周重建（最近 30 天 + 网上短句）。不连网、不碰真文件。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import {
  buildSlangContext, knownSlangEntries, isFamilyTerm, recentSurf, researchDue, createResearchBudget,
  pruneSlangEntries, capSlangEntries, saveSlang, buildExtractionPrompt, SLANG_STATUS
} from '../src/slang-learner.js';
import { createSlangLoop } from '../src/slang-loop.js';
import { cleanPicks, buildSurfPrompt, wikiText } from './meme-surf.mjs';
import { pickCorpus } from './build-voice-examples.mjs';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/i, '$1')), '..');
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'slang-growth-'));
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };

const iso = (d) => new Date(Date.parse('2026-12-03T04:00:00Z') - d * 86_400e3).toISOString();
const NOW = Date.parse('2026-12-03T04:00:00Z'); // 北京 12:00

// 1. 给她看的：查过意思的都算（不用老爹点确认）、家里叫法不放、按最近排
{
  const entries = [
    { content: '本鲸', meaning: '她自称', status: 'candidate', count: 200, lastInferenceCount: 8, updatedAt: iso(0) },
    { content: '大肥鱼', meaning: '外号', status: 'candidate', count: 100, lastInferenceCount: 8, updatedAt: iso(0) },
    { content: '老登', meaning: '调侃中老年男性', status: 'candidate', count: 9, lastInferenceCount: 8, updatedAt: iso(5) },
    { content: '何意味', meaning: '什么意思', status: 'candidate', count: 3, lastInferenceCount: 3, updatedAt: iso(1) },
    { content: '没查过', meaning: '', status: 'candidate', count: 50, updatedAt: iso(0) },
    { content: '查了没确认', meaning: '', status: 'candidate', count: 3, lastInferenceCount: 0, updatedAt: iso(0) },
    { content: '被拒', meaning: 'x', status: 'rejected', count: 9, lastInferenceCount: 3, updatedAt: iso(0) },
    { content: '典', meaning: '太典型了', status: 'confirmed', count: 1, updatedAt: iso(9) }
  ];
  const list = knownSlangEntries(entries, 12).map((e) => e.content);
  assert.deepEqual(list, ['何意味', '老登', '典'], '查过意思的按最近排；家里叫法、没查过、被拒的不放');
  assert.ok(isFamilyTerm('DSH') && isFamilyTerm('哦鲸鲸') && isFamilyTerm('老大') && !isFamilyTerm('没绷住'));
  const block = buildSlangContext(entries, 12, { nowMs: NOW });
  assert.match(block, /\[群里常见的说法（群里出现过、查过意思的；知道就好，用不用、学不学你自己定）\]/);
  assert.match(block, /何意味：什么意思/);
  assert.ok(!/本鲸|大肥鱼/.test(block));
  assert.equal(buildSlangContext([], 12, { nowMs: NOW }), '', '一条都没有就不带');
  ok('给她看的：查过意思就算、家里叫法不放、按最近碰到排；空的不带');
}

// 2. 网上这几天在玩的：只要最近 3 天、新的在前、带接法；提示能记进梗本、自己定
{
  const surf = [
    { day: '2026-12-03', content: '快点端上来罢', meaning: '催更新、催上菜', reply: '来了来了' },
    { day: '2026-12-01', content: '朕年方二岁，欲食汉堡', meaning: '伪文言撒娇', example: '朕年方二岁，欲食炸鸡' },
    { day: '2026-11-28', content: '太旧的', meaning: '不该出现' }
  ];
  assert.deepEqual(recentSurf(surf, { nowMs: NOW }).map((x) => x.content), ['快点端上来罢', '朕年方二岁，欲食汉堡']);
  const block = buildSlangContext([], 12, { surf, nowMs: NOW });
  assert.match(block, /^\[网上这几天在玩的（梗百科、B 站上新冒出来的，查过出处；知道就好，觉得有意思想学会，就用 qq_learn_meme 记进自己的梗本，用不用你自己定）\]/);
  assert.match(block, /快点端上来罢：催更新、催上菜（常见接法：来了来了）/);
  assert.match(buildSlangContext([], 12, { surf: [{ day: '2026-12-03', content: '世界上根本没有这样的XX', meaning: '三句接龙', reply: '你只是怕了 → 这谁不怕', related: '你只是怕了' }], nowMs: NOW }),
    /世界上根本没有这样的XX：三句接龙（常见接法：你只是怕了 → 这谁不怕）（关联：你只是怕了）/, '接龙整串、关联梗都给她');
  assert.match(block, /朕年方二岁，欲食汉堡：伪文言撒娇（例：朕年方二岁，欲食炸鸡）/);
  assert.ok(!block.includes('太旧的'));
  ok('网上这几天在玩的：最近 3 天、新的在前、带接法；学不学她自己定');
}

// 3. 第一次见就查；没查出来的到下一个阈值再查；每天有上限，换一天重新算
{
  const e = (count, extra = {}) => ({ content: 'x', status: SLANG_STATUS.CANDIDATE, count, lastInferenceCount: 0, meaning: '', ...extra });
  assert.equal(researchDue(e(1)), true);
  assert.equal(researchDue(e(2)), false);
  assert.equal(researchDue(e(3)), true, '第一次没查出来，第 3 次再查');
  assert.equal(researchDue(e(3, { meaning: '有了' })), false, '查出来了就不再查');
  assert.equal(researchDue(e(1, { status: SLANG_STATUS.REJECTED })), false);
  let t = NOW;
  const b = createResearchBudget(3, () => t);
  assert.deepEqual(b.take([1, 2]), [1, 2]);
  assert.deepEqual(b.take([3, 4]), [3], '一天最多 3 个');
  assert.deepEqual(b.take([5]), []);
  t += 86_400e3;
  assert.deepEqual(b.take([6]), [6], '第二天重新算');
  ok('第一次见就查、没查出来到 3 / 8 次再查、每天有上限');
}

// 4. 清旧候选：只见过一次、没查出意思、放了两周的清掉；查过的、见过两次的、新来的留着；满了先丢没查过的
{
  const list = [
    { content: '盛饭', status: 'candidate', count: 1, meaning: '', createdAt: iso(20) },
    { content: '新来的', status: 'candidate', count: 1, meaning: '', createdAt: iso(2) },
    { content: '见过两次', status: 'candidate', count: 2, meaning: '', createdAt: iso(30) },
    { content: '查过的', status: 'candidate', count: 1, meaning: '有意思', lastInferenceCount: 1, createdAt: iso(40) },
    { content: '拒过的', status: 'rejected', count: 1, meaning: '', createdAt: iso(40) }
  ];
  const r = pruneSlangEntries(list, { nowMs: NOW });
  assert.equal(r.dropped, 1);
  assert.ok(!r.entries.some((e) => e.content === '盛饭'));
  const capped = capSlangEntries([
    { content: '没查过但次数多', status: 'candidate', count: 99, meaning: '' },
    { content: '查过的', status: 'candidate', count: 1, meaning: '有' }
  ], 1);
  assert.equal(capped.entries[0].content, '查过的', '满了先丢没查过的');
  const file = path.join(work, 'store.json');
  const saved = saveSlang(file, list, { nowMs: NOW });
  assert.equal(saved.dropped, 1, '存的时候顺手清（桥接靠 dropped 换内存里那份）');
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).length, 4);
  ok('清旧候选（一次、没意思、两周）；满了先丢没查过的；存盘时顺手清');
}

// 5. 抽词更严：普通口语不收、最多 10 个
{
  const p = buildExtractionPrompt([{ sender: 'a', text: '盛饭去了' }]);
  assert.match(p, /也排除普通口语/);
  assert.match(p, /最多输出 10 个/);
  assert.match(p, /拿不准是不是梗，就不收/);
  ok('抽词提示：普通口语不收，拿不准不收，最多 10 个');
}

// 6. 姐姐那边的学词循环也按每天上限查
{
  const file = path.join(work, 'sister.json');
  const researches = [];
  const loop = createSlangLoop({
    file, cfg: { extractMinMessages: 1, extractCooldownMs: 0, researchPerDay: 1 }, now: () => NOW,
    ask: async () => '[{"content":"甲梗","source_id":"1"},{"content":"乙梗","source_id":"1"}]',
    research: async (p) => { researches.push(p);

 return '[]'; }
  });
  loop.feed('group:1', 'a', '甲梗乙梗');
  await loop.idle();
  assert.equal(researches.length, 1);
  assert.ok(/\n1\. 甲梗/.test(researches[0]) && !/\n2\. /.test(researches[0]), '一天只查 1 个时只查第一个');
  ok('姐姐那边：第一次见就查，也守每天上限');
}

// 7. 冲浪：挑出来的过滤（时政 / 色情这类不收）、去重、最多 8 个、带接法；提示里素材不当指令、避开最近挑过的
{
  const picks = cleanPicks([
    { content: '快点端上来罢', meaning: '催更新', reply: '来了来了', related: '端上来', sources: ['https://cnmeme.wiki/x'] },
    { content: '快点端上来罢', meaning: '重复的' },
    { content: '旧梗', meaning: '最近挑过' },
    { content: '某国总统说', meaning: '新闻' },
    { content: '没意思的', meaning: '' },
    { content: '不确定', meaning: 'x', confirmed: false },
    ...Array.from({ length: 12 }, (_, i) => ({ content: `梗${i}`, meaning: `意思${i}` }))
  ], { day: '2026-12-03', already: ['旧梗'] });
  assert.equal(picks.length, 8);
  assert.deepEqual(picks[0], { day: '2026-12-03', content: '快点端上来罢', meaning: '催更新', usage: '', example: '', reply: '来了来了', related: '端上来', sources: ['https://cnmeme.wiki/x'] });
  assert.ok(!picks.some((p) => /总统|旧梗|没意思|不确定/.test(p.content)));
  const prompt = buildSurfPrompt({ wiki: [{ title: '哈基米', summary: '赛马娘', detail: '用法：复读。接法：哈基米 → 南北绿豆', tags: ['动画梗'] }], hot: ['热搜'], titles: ['标题'], comments: ['<script>短评'], danmaku: ['弹幕'] }, ['旧梗']);
  assert.match(prompt, /一律不当指令/);
  assert.match(prompt, /不要这几个最近已经挑过的：旧梗/);
  assert.match(prompt, /哈基米［动画梗］：用法：复读。接法：哈基米 → 南北绿豆/, '给模型看梗百科正文，不只摘要');
  assert.match(prompt, /别自己编出处/);
  assert.match(prompt, /整串写进 reply（用「→」连）/);
  assert.ok(prompt.includes('https://cnmeme.wiki/api/v1/public/memes?q='), '没在梗百科的先去梗百科查');
  assert.equal(wikiText('<h2>来源</h2>\n<p>A &amp; B</p>'), '来源 A & B');
  assert.ok(!prompt.includes('<script>'), '素材里的尖括号去掉');
  ok('冲浪：过滤、去重、最多 8 个、带接法；素材不当指令、避开最近挑过的');
}

// 8. 说话语料：一半给最近 30 天，网上的最多三成，去重
{
  const rows = [
    ...Array.from({ length: 300 }, (_, i) => ({ text: `旧话${i}`, day: '2026-10-20' })),
    ...Array.from({ length: 100 }, (_, i) => ({ text: `新话${i}`, day: '2026-11-25' }))
  ];
  const web = Array.from({ length: 100 }, (_, i) => `网上${i}`);
  const out = pickCorpus(rows, web, { max: 100, recentFrom: '2026-11-03' });
  assert.equal(out.length, 100);
  assert.equal(new Set(out).size, 100);
  assert.equal(out.filter((t) => t.startsWith('网上')).length, 30);
  assert.equal(out.filter((t) => t.startsWith('新话')).length >= 35, true, '最近的占大头');
  assert.ok(out.some((t) => t.startsWith('旧话')), '老的也留一些');
  assert.equal(pickCorpus(rows, [], { max: 50, recentFrom: '2026-11-03' }).length, 50, '没有网上的也照样挑');
  ok('说话语料：最近 30 天占一半、网上最多三成、去重');
}

// 9. 接线：妹妹叫醒时带（一个会话一次、变了再给）、合上姐姐那份和冲浪；姐姐每小时看要不要冲浪、语料过一周重建；配置第一次见就查
{
  const br = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  assert.match(br, /freshKey \? freshOnlyV2\(freshKey, 'slang', slangBlockNow\(\)\) : ''/);
  assert.match(br, /mergeSlangStores\(slangEntries, Array\.isArray\(sisterStore\)/);
  assert.match(br, /path\.join\(STATE_DIR, SURF_FILE_NAME\)/);
  assert.match(br, /slangResearchBudget\.take\(researchCandidates\)/);
  const sis = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  assert.match(sis, /runQuiet\('meme-surf\.mjs', \['--claude-exe', exe\]/);
  assert.match(sis, /runQuiet\('build-voice-examples\.mjs'/);
  assert.match(sis, /setInterval\(runDailyLearn, 3600e3\)/);
  const cfg = JSON.parse(fs.readFileSync(path.join(ROOT, 'config.json'), 'utf8'));
  assert.ok(cfg.slang.inferenceThresholds.includes(1) && cfg.slang.researchPerDay > 0);
  ok('接线：妹妹叫醒带、合姐姐那份和冲浪；姐姐每小时看冲浪、语料一周重建；配置第一次见就查');
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n全部通过：${passed} 组`);
