// 营养数据表（2026-11-27 老大：「保存一套数据表来存放食材或食物的营养价值」「多放一些，让她们可选的饭菜或食材面更广」）。
// 把 vendor/usda-sr-legacy/ 里美国农业部 FoodData Central「SR Legacy」（公有领域，约 7800 种食物）的 CSV
// 转成一份每 100 克可食部的营养表：data/nutrition/usda-sr-legacy.json。
// 再按 src/nutrition-zh.js 的中文食材对照（中文名 → 英文描述）查出 fdcId，没对上的列出来。
// 用法：node scripts/build-nutrition-table.mjs
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const SRC = path.join(ROOT, 'vendor', 'usda-sr-legacy', 'FoodData_Central_sr_legacy_food_csv_2018-04');
const OUT_DIR = path.join(ROOT, 'data', 'nutrition');
const NUTS = { 1008: 'kcal', 1003: 'protein', 1004: 'fat', 1005: 'carbs', 1079: 'fiber', 2000: 'sugar', 1093: 'sodium', 1087: 'calcium', 1089: 'iron', 1162: 'vitC', 1106: 'vitA' };

/** 一行 CSV（双引号包着、里面可能有逗号和成对的引号）。 */
function parseLine(line) {
  const out = [];
  let cur = '', q = false;

  for (let i = 0; i < line.length; i++) {
    const c = line[i];

    if (q) {
      if (c === '"' && line[i + 1] === '"') { cur += '"'; i++; } else if (c === '"') q = false; else cur += c;
    } else if (c === '"') q = true;
    else if (c === ',') { out.push(cur); cur = ''; } else cur += c;
  }

  out.push(cur);

  return out;
}

const rows = (file) => fs.readFileSync(path.join(SRC, file), 'utf8').split(/\r?\n/).slice(1).filter(Boolean).map(parseLine);
const cats = Object.fromEntries(rows('food_category.csv').map(([id, , d]) => [id, d]));
const foods = {};

for (const [id, , desc, cat] of rows('food.csv')) foods[id] = { d: desc, c: cats[cat] || '', n: {} };

for (const r of rows('food_nutrient.csv')) {
  const key = NUTS[r[2]];

  if (key && foods[r[1]]) foods[r[1]].n[key] = Math.round(Number(r[3]) * 100) / 100;
}

fs.mkdirSync(OUT_DIR, { recursive: true });
const table = {
  source: 'USDA FoodData Central, SR Legacy (2018-04), https://fdc.nal.usda.gov/ — public domain (CC0)',
  per: '100 g edible portion',
  units: { kcal: 'kcal', protein: 'g', fat: 'g', carbs: 'g', fiber: 'g', sugar: 'g', sodium: 'mg', calcium: 'mg', iron: 'mg', vitC: 'mg', vitA: 'µg RAE' },
  builtAt: new Date().toISOString(),
  foods,
};
fs.writeFileSync(path.join(OUT_DIR, 'usda-sr-legacy.json'), JSON.stringify(table));
console.log('食物', Object.keys(foods).length, '种 →', path.join(OUT_DIR, 'usda-sr-legacy.json'));

// 中文对照：英文描述 → fdcId
const { ZH_FOODS } = await import('../src/nutrition-zh.js');
const byDesc = new Map(Object.entries(foods).map(([id, f]) => [f.d.toLowerCase(), id]));
const zh = [], miss = [];

for (const it of ZH_FOODS) {
  const id = byDesc.get(it.usda.toLowerCase());

  if (!id) { miss.push(it); continue; }
  zh.push({ ...it, fdcId: Number(id) });
}

fs.writeFileSync(path.join(OUT_DIR, 'zh-foods.json'), JSON.stringify({ builtAt: table.builtAt, items: zh }, null, 1));
console.log('中文食材', zh.length, '种对上；没对上', miss.length);
for (const m of miss) console.log('  没对上：', m.zh[0], '→', m.usda);
