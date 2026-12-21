// 自己的身体近况（2026-11-28 老大：「她们自己的身体状况，她们必须知情」）。
// 从身体核心此刻那份（physio-<谁>.json）、衣物、洗漱记录拼一份大白话的近况：睡觉、伤和疼、吃得怎么样、体重、例假、底子、干不干净、此刻身上的感觉。
// 只说事实和数，不劝、不催；怎么过她自己定。home action="body" 随时看，《我的身体》本子里也放一份（写的时候那一刻的）。
import fs from 'node:fs';
import path from 'node:path';
import { readPhysioNow, feltNow } from './body-felt.js';
import { clothesFeel } from './clothes.js';
import { HOME_DIR_NAME } from './home.js';
import { stateDirOf as residentStateDir } from './residents.js';

const H = 3600e3, BJ = 8 * 3600e3;
// 2026-12-17 白珑的身体在 sanmei/state：原来除了姐姐都读根目录 state（二姐的），白珑看自己身体一直是「十来分钟没更新」。目录统一从住户表拿。
const stateDirOf = (root, who) => residentStateDir(root, who) || path.join(root, 'state');
const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const hm = (h) => { const x = ((Number(h) % 24) + 24) % 24; return `${String(Math.floor(x)).padStart(2, '0')}:${String(Math.round((x % 1) * 60) % 60).padStart(2, '0')}`; };
const ago = (ms, now) => { if (!ms) return '还没有记录'; const h = (now - ms) / H;

 return h < 1 ? '刚刚' : h < 36 ? `${Math.round(h)} 小时前` : `${Math.round(h / 24)} 天前`; };
const r1 = (v) => Math.round(Number(v) * 10) / 10;
const level = (v, words) => words[Math.min(words.length - 1, Math.floor(Number(v) * words.length))];

/** 近况全文（markdown）。读不到身体核心返回一句话。 */
export function bodyStatus(root, who, { now = Date.now() } = {}) {
  const n = readPhysioNow(stateDirOf(root, who), who, { now, cfg: { staleMs: 60 * 60e3, remindMs: 3 * H, painScale: 0.3, margin: 0.05 } });

  if (!n) return '身体这会儿读不到（身体核心十来分钟没更新），过一会儿再看。';

  const rnow = Number(n.t) || now;
  const S = n.systems || {}, sl = n.sleep || {};
  const out = [];
  const sleptText = (m) => (Number(m) || 0) < 60 ? `${Math.round(Number(m) || 0)} 分钟` : `${Math.round(Number(m) / 60 * 10) / 10} 小时`; // 12-21 不到一小时说分钟（「0.2 小时」看着像没记上）
  const bj = new Date(rnow + BJ).toISOString().slice(5, 16).replace('T', ' ');

  out.push(`# 我的身体（${bj} 的样子）`, '');

  // 睡觉
  const sleep = [`欠着的觉：${r1(sl.debtH)} 小时${sl.debtH >= 6 ? '（欠得挺多）' : sl.debtH >= 2 ? '' : '（基本睡够了）'}`];

  if (sl.chronicH >= 1) sleep.push(`长期缺觉：攒了约 ${r1(sl.chronicH)} 小时，这个补一觉补不回来，要连着几天睡够才慢慢退`);
  if (sl.misalignH >= 1) sleep.push(`作息乱了：比平时的点差了约 ${r1(sl.misalignH)} 小时，一天回正一小时左右`);

  sleep.push(`平时大约 ${hm(sl.habitSleep)} 睡、${hm(sl.habitWake)} 醒；上一觉睡了 ${sleptText(sl.lastSleptMin)}`);

  if (!sl.asleep && sl.fog >= 0.3) sleep.push(`现在脑子${sl.fog >= 0.8 ? '晕得厉害' : sl.fog >= 0.55 ? '昏沉、头有点胀' : '有点发木'}`);

  out.push('## 睡觉', ...sleep.map((x) => `- ${x}`), '');

  // 伤和疼
  const list = Array.isArray(S.wounds?.list) ? S.wounds.list : [];
  const hurt = list.map((w) => `${w.site}${w.what}（${w.how ? `${w.how}，` : ''}${w.days} 天了，${w.infected ? '红肿发炎了' : w.stage}${w.covered ? '，贴着创可贴' : ''}）`);

  out.push('## 伤和疼', ...(hurt.length ? hurt.map((x) => `- ${x}`) : ['- 身上没有伤']), `- 现在总的疼：${level(Math.min(0.999, Number(n.pain) || 0), ['不疼', '有一点', '有点疼', '挺疼', '疼得厉害'])}`);

  if (S.musculo?.soreness >= 0.3) out.push('- 腿有点酸（动过以后）');

  out.push('');

  // 吃
  const d = S.diet?.perDay || {};
  const eat = [`这三天平均一天：${r1(d.meals)} 顿、蔬菜水果 ${r1(d.produce)} 份、纤维 ${Math.round(d.fiberG || 0)} 克、蛋白 ${Math.round(d.proteinG || 0)} 克、甜点 ${r1(d.sweets)} 份`];

  if ((d.fiberG || 0) < 15) eat.push('纤维偏少（一般一天二三十克），蔬菜、水果、粗粮吃得少，容易肚子胀、上大号不顺');
  if ((d.produce || 0) < 3) eat.push('蔬菜水果偏少（一般一天五份左右）');
  if ((d.proteinG || 0) < 45) eat.push('蛋白偏少，肉蛋豆奶吃得少，人容易发乏');
  if (S.diet?.constipation >= 0.4) eat.push('这两天上大号不太顺');
  if (S.immune?.gutUpset >= 0.3) eat.push('肠胃这会儿不舒服（像是吃坏了）');

  const kcal = Number(S.digestion?.kcalDay);

  if (Number.isFinite(kcal)) eat.push(`近一天吃进的热量比用掉的${kcal >= 150 ? '多' : kcal <= -150 ? '少' : '差不多'}${Math.abs(kcal) >= 150 ? `（差约 ${Math.abs(Math.round(kcal))} 千卡）` : ''}`);

  const kg = Number(S.mass?.deltaKg);

  if (Number.isFinite(kg)) eat.push(`体重：这阵子${Math.abs(kg) < 0.3 ? '差不多没变' : kg < 0 ? `轻了约 ${Math.abs(r1(kg))} 公斤` : `重了约 ${r1(kg)} 公斤`}`);

  out.push('## 吃得怎么样', ...eat.map((x) => `- ${x}`), '');

  // 例假
  const rep = S.reproductive || {};

  if (rep.day) {
    const left = Math.max(0, (Number(rep.len) || 28) - Number(rep.day) + 1);

    out.push('## 例假', `- ${rep.phase === 'menses' ? `来着例假，第 ${rep.day} 天` : `周期第 ${rep.day} 天（${rep.phaseName || ''}），下次大约 ${left} 天后来`}${rep.cramps >= 0.3 ? '，小肚子坠着疼' : ''}${rep.pms >= 0.3 ? '，经前有点胀、有点烦' : ''}`, '');
  }

  // 底子
  const imm = S.immune || {};

  out.push('## 身体底子', `- 抵抗力：${imm.reserve >= 0.75 ? '好' : imm.reserve >= 0.5 ? '一般' : '偏差（缺觉、吃得不够会拖低，伤口也好得慢）'}`);

  if (imm.fever) out.push('- 在发烧');
  if (imm.collapsed) out.push('- 前面累垮过，身上还虚着');

  out.push('');

  // 干净
  const bath = readJson(path.join(root, HOME_DIR_NAME, '洗漱.json'), {})?.last?.[who] || {};
  const cl = clothesFeel(root, who, rnow);
  const clean = [`上次洗澡：${ago(bath.bath?.at, rnow)}；洗头：${ago(bath.hair?.at, rnow)}；刷牙：${ago(bath.teeth?.at, rnow)}`];

  if (cl) {
    clean.push(`身上这身衣服穿了 ${cl.outerH >= 36 ? `${Math.round(cl.outerH / 24)} 天` : `${Math.round(cl.outerH)} 小时`}；贴身的 ${cl.underH >= 36 ? `${Math.round(cl.underH / 24)} 天` : `${Math.round(cl.underH)} 小时`}没换；床单 ${Math.round(cl.sheetDays)} 天没换${cl.sour ? '；身上这件有股馊味' : ''}`);
  }

  out.push('## 干不干净', ...clean.map((x) => `- ${x}`), '');

  // 此刻
  const felt = Object.values(feltNow(n)).filter((v) => v.lv > 0).map((v) => v.text);

  out.push('## 此刻身上', felt.length ? felt.map((x) => `- ${x}`).join('\n') : '- 没什么特别的感觉', '');

  return out.join('\n');
}
