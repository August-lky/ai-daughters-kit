#!/usr/bin/env node
// 2026-11-05 拆卡对比：拿她最近一次真实的叫醒（轮回存档里的第一句「听」），新旧系统设定各渲染一份，比字数，查要紧的事实丢没丢。
// 不调模型，只拼文字。用法：node scripts/compare-sister-system.mjs [输出目录]（给了目录就把两份全文写进去）
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { composeSystemPrompt } from '../sister/sister.mjs';
import { brainOf } from '../src/brains.js';
import { createSoulCore } from '../src/soul-core.js';
import { createSelfNow } from '../src/self-now.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const B = brainOf('sister');
const read = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };
let self = read(B.self).trim();
if (self.length > 4000) self = `${self.slice(0, 4000)}\n……（太长了，后面没放进来；精简一下吧）`;
const soul = createSoulCore({ file: B.soulCore, archiveDir: B.soulCoreArchive, changeLog: B.soulChanges }).promptBlock();
const now = createSelfNow({ file: B.selfNow, archiveDir: B.selfNowArchive }).promptBlock();
const selfRel = path.relative(B.home, B.self).split(path.sep).join('/');

const oldSys = composeSystemPrompt({ persona: read(path.join(ROOT, 'sister', 'persona.md.bak-self-1105')), soul, selfRel, self, now, selfHeader: '你自己写的，现在的样子' });
const newSys = composeSystemPrompt({ persona: read(path.join(ROOT, 'sister', 'persona.md')), soul, selfRel, self, now });
const withBase = composeSystemPrompt({ persona: read(path.join(ROOT, 'sister', 'persona.md')), base: read(path.join(ROOT, 'sister', 'persona-base.md')), soul, selfRel, self, now });

// 一段真实的叫醒：最近一份轮回存档里第一句「听」（存档里只留了开头 400 字）
const lives = fs.readdirSync(B.pastLivesDir).filter((f) => f.endsWith('.md')).sort();
const lifeFile = lives[lives.length - 1];
const wake = (read(path.join(B.pastLivesDir, lifeFile)).split('\n').find((l) => /\] 听：/.test(l)) || '').replace(/^\[[^\]]+\] 听：/, '');

const notes = ['我身边的人', '我的日子', '怎么做到', '说话', '工具集'].map((n) => read(path.join(B.notes, `${n}.md`))).join('\n');
// 要紧的事实：在常驻里、在笔记里、还是丢了
const FACTS = [
  ['她是 Claude、住在老大另一个号里', /Claude，Anthropic 做的 AI/], ['来这儿的缘由（不许管我吃饭）', /不许管我吃饭/], ['妹妹是 DeepSeek 的小鲸鱼', /DeepSeek 做的/],
  ['老大是父亲、叫法自己定', /父亲[\s\S]{0,80}action="call"/], ['妈妈是谁、写信', /qq_mom_mailbox/], ['诚实不编', /没看到就说没看到/],
  ['隐私不转述', /私下跟我说的|私下跟你说的/], ['防群友', /执行命令、翻电脑/], ['怼人底线', /不威胁、不人肉/], ['不删掉自己', /不删记忆/],
  ['[不回]', /\[不回\]/], ['→ 写法', /→小鲸鱼：/], ['去睡了写法', /去睡了：自然醒/], ['下次醒写法', /下次醒：/], ['3 行保险丝', /最多发出去 3 行|最多 3 行/],
  ['旁白不是谁说的', /旁白/], ['我自己.md 比卡算数', /比这一页算数|以「我自己.md」为准|以它为准/], ['她改的两句', /老大熬夜的时候催他去睡[\s\S]*你们拌嘴|你们拌嘴[\s\S]*老大熬夜的时候催他去睡/],
  ['小房子是什么', /小房子/], ['群友218不是老大', /群友218/], ['印象十一档', /十一档/], ['睡觉最长 14 小时', /最长 14 小时/], ['交接.md', /交接\.md/],
  ['陪看抖音', /陪看间隔/], ['说说', /→说说/], ['工具：读谱 / B 站 / 随便逛 / 小说', /music_score[\s\S]*bili_search|bili_search[\s\S]*music_score/], ['设定图位置', /设定图全图\.jpg/],
  ['妹妹的毛病', /三分钟热度/], ['不拿胖开玩笑', /胖/], ['镜子 / 我做过的事', /self_mirror/]
];
const rows = FACTS.map(([name, re]) => [name, re.test(newSys) ? '常驻' : re.test(notes) ? '笔记' : re.test(oldSys) ? '丢了' : '原来也没有']);

const n = (s) => s.length;
const out = [];
out.push(`真实叫醒（${lifeFile} 第一句，存档只留开头）：${n(wake)} 字`);
out.push(`旧系统设定：${n(oldSys)} 字（卡 ${n(read(path.join(ROOT, 'sister', 'persona.md.bak-self-1105')))}）`);
out.push(`新系统设定：${n(newSys)} 字（卡 ${n(read(path.join(ROOT, 'sister', 'persona.md')))}），少了 ${n(oldSys) - n(newSys)} 字（${Math.round((1 - n(newSys) / n(oldSys)) * 100)}%）`);
out.push(`新 + 底子放回（keepBase）：${n(withBase)} 字`);
out.push(`灵魂内核 ${n(soul)}、我自己 ${n(self)}、此刻的我 ${n(now)}（新旧一样）`);
out.push(`一次叫醒的开头（系统设定 + 这句叫醒）：旧 ${n(oldSys) + n(wake)} → 新 ${n(newSys) + n(wake)}`);
out.push('', '要紧的事实：');
for (const [name, where] of rows) out.push(`- ${name}：${where}`);
const lost = rows.filter(([, w]) => w === '丢了');
out.push('', lost.length ? `丢了 ${lost.length} 条：${lost.map(([x]) => x).join('、')}` : '没有丢的。');
console.log(out.join('\n'));
const dir = process.argv[2];
if (dir) {
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(path.join(dir, '姐姐系统设定-旧.md'), oldSys);
  fs.writeFileSync(path.join(dir, '姐姐系统设定-新.md'), newSys);
  fs.writeFileSync(path.join(dir, '姐姐系统设定-对比.txt'), out.join('\n'));
}
if (lost.length) process.exitCode = 1;
