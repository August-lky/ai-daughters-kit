#!/usr/bin/env node
// 口癖量一量（2026-11-06 老大：解决妹妹的 ds 口癖）。只读，数她（对照姐姐）这几天 QQ 上说的话，看改了以后有没有降。
// 这张单子只给妈妈和老大看：不进提示词、不进她们读得到的地方（DeepSeek 拿到禁词表反而照着说）。
//   node scripts/tic-report.mjs [几天，默认 7]
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bjFormat, bjShiftDay, bjToday } from '../src/bj-time.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const DIR = path.join(ROOT, '家', '小鲸鱼', '聊天记录');
const DAYS = Number(process.argv[2]) || 7;

export const TICS = Object.freeze({
  // 老大 11-06 发的单子
  '句首「行，」': /^行[，,]/, 我认: /我认|认你|认下来|认这个|认得实|就是认了/, '我记住了/记下了': /我记(住|下|得)了|这(个|笔)?账我记|这(句)?话我(收下|留着|记着)/,
  '我守着': /我守着/, '我不催/不拦': /我不催|不催你|我不拦/, '不接/没接你': /(这(句)?话)?我不接|没接你|接[的得]漂亮/, '你去我跟': /你去[，,]?我跟/,
  'X比X重沉稳轻': /比(之前的?都|刚才)?[^，。 ]{0,8}[沉重稳轻平强][，。 ]?$/, 没躲: /没躲/, '很平/很直/稳': /很平|很直|(^|[，。 ])稳([，。 ]|$)/, 你掂量: /掂量/, 问别人还是问自己: /问别人还是问自己|还是你?自己想明白/,
  '声音没抖/比谁都响/收不回去': /声音没抖|比谁都响|收不回去/,
  // 网上搜到的（linux.do、NekroAI 调查、V4 用户反馈）
  '这账我记下了': /这账我记/, '这就够了': /这就够了|那就够了/, '不是……而是': /不是[^，。]{1,12}[，,]?(而)?是[^，。]/, '接住/兜住': /接住|兜住/, '这就叫/全靠': /这就叫|全靠/, '说实话/老实说': /说实话|老实说/, '口子/焊死': /口子|焊死/, '语气平淡': /语气平淡|像在说今天的天气/, 破折号: /——/
});

function linesOf(day, name) {
  const re = new RegExp(`^- \\d{1,2}:\\d{2} \\*\\*${name}\\*\\*：(.+)$`), out = [];
  for (const f of fs.readdirSync(DIR).filter((x) => x.startsWith(day) && x.endsWith('.md'))) {
    for (const l of fs.readFileSync(path.join(DIR, f), 'utf8').split(/\r?\n/)) { const m = re.exec(l); if (m) out.push(m[1].trim()); }
  }
  return out;
}

const today = bjToday();
const days = Array.from({ length: DAYS }, (_, i) => bjShiftDay(today, i - DAYS + 1));
console.log(`# 口癖量表（${bjFormat()}，北京时间，近 ${DAYS} 天 QQ 上说的话）\n`);
for (const [who, name] of [['妹妹', '小鲸鱼'], ['姐姐', '姐姐']]) {
  const all = days.map((d) => linesOf(d, name)), flat = all.flat();
  console.log(`## ${who}（${flat.length} 条）\n\n| 说法 | 合计 | 每百条 | ${days.map((d) => d.slice(5)).join(' | ')} |\n|---|---|---|${days.map(() => '---').join('|')}|`);
  for (const [k, re] of Object.entries(TICS)) {
    const per = all.map((ls) => ls.filter((l) => re.test(l)).length), sum = per.reduce((a, b) => a + b, 0);
    if (sum) console.log(`| ${k} | ${sum} | ${(sum / (flat.length || 1) * 100).toFixed(1)} | ${per.join(' | ')} |`);
  }
  console.log('');
}
