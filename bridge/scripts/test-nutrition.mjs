// 2026-11-27 营养数据表 + 查菜谱：表在、中文叫法认得、一道菜一人份算得像样、她写的用料优先、网上菜谱抽得出用料、厨房两个新动作、两边工具都有。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { loadTables, findIngredient, ingredientsIn, dishNutrition, nutritionLine, usesFromText, lookupRecipe, gramsOf } from '../src/nutrition.js';
import { ZH_FOODS } from '../src/nutrition-zh.js';
import { kitchenNutritionAction } from '../src/kitchen.js';

const ROOT = path.resolve(path.dirname(new URL(import.meta.url).pathname.replace(/^\/([A-Z]:)/, '$1')), '..');
let n = 0;
const t = async (name, fn) => { await fn(); n += 1; console.log('ok', name); };

await t('数据表：美国农业部 SR Legacy 七千多种都在；中文对照每一条都对上了', () => {
  const tb = loadTables(ROOT);
  assert.ok(Object.keys(tb.foods).length > 7000);
  assert.equal(tb.zh.length, ZH_FOODS.length, '中文食材每条都对上了 fdcId（没对上的跑 scripts/build-nutrition-table.mjs 会列出来）');
});

await t('认食材：叫法、含在长名字里的（冷冻虾仁 → 虾）；每 100 克数值像样', () => {
  assert.equal(findIngredient(ROOT, '西红柿').name, '番茄');
  assert.equal(findIngredient(ROOT, '冷冻虾仁').name, '虾');
  const egg = findIngredient(ROOT, '鸡蛋');
  assert.ok(egg.per100.kcal > 130 && egg.per100.kcal < 160 && egg.per100.protein > 11, JSON.stringify(egg.per100));
  assert.ok(findIngredient(ROOT, '米饭').per100.kcal > 110 && findIngredient(ROOT, '米饭').per100.kcal < 150);
  assert.deepEqual(ingredientsIn(ROOT, '小螃蟹姜葱卧蛋粥').map((i) => i.name).sort(), ['姜', '粥', '葱', '螃蟹', '鸡蛋'].sort());
  assert.equal(gramsOf(egg, 3, '个'), 150);
  assert.equal(gramsOf(findIngredient(ROOT, '五花肉'), 1, '斤'), 500);
});

await t('一道菜一人份：家常菜谱按份分（番茄炒蛋两百多千卡）；烤点心按块；她写的用料和份数优先', () => {
  const tomato = dishNutrition(ROOT, '番茄炒蛋');
  assert.equal(tomato.source, 'builtin');
  assert.ok(tomato.per.kcal > 150 && tomato.per.kcal < 350 && tomato.per.produce > 1, JSON.stringify(tomato.per));
  const scone = dishNutrition(ROOT, '司康');
  assert.ok(scone.per.kcal > 120 && scone.per.kcal < 300, `司康一块 ${scone.per.kcal}`);
  const own = dishNutrition(ROOT, '番茄炒蛋', { uses: [{ name: '番茄', qty: 2, unit: '个' }, { name: '鸡蛋', qty: 3, unit: '个' }, { name: '油', qty: 1, unit: '勺' }], portions: 2 });
  assert.equal(own.source, 'own');
  assert.equal(own.servings, 2);
  assert.match(nutritionLine(own), /按你写的用料算/);
  const combo = dishNutrition(ROOT, '白粥配水煮蛋');
  assert.ok(combo.per.protein > 5 && combo.per.kcal > 150, JSON.stringify(combo.per));
  assert.equal(dishNutrition(ROOT, '某种不认识的东西'), null);
});

await t('网上菜谱：从「食材清单」那段抽用料和克数；认不出的不要', () => {
  const uses = usesFromText(ROOT, '食材清单 加入采购清单 鸡胸肉 1块 、 盐 1g 、 料酒 2勺 、 胡萝卜 1根 、 尖椒 1个 、 神秘粉 3克');
  assert.deepEqual(uses.map((u) => u.name), ['鸡胸肉', '盐', '料酒', '胡萝卜', '青椒']);
  assert.equal(uses.find((u) => u.name === '胡萝卜').grams, 120);
});

await t('lookupRecipe：搜 → 打开结果页读用料 → 存缓存（一周内不重查）；打不开的跳过', async () => {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'nutri-'));
  fs.mkdirSync(path.join(root, 'data'), { recursive: true });
  fs.cpSync(path.join(ROOT, 'data', 'nutrition'), path.join(root, 'data', 'nutrition'), { recursive: true });
  let searched = 0, fetched = [];
  const search = async () => { searched += 1; return { results: [{ url: 'https://a.example/1', title: '鱼香肉丝的做法', snippet: '好吃' }, { url: 'https://b.example/2', title: '鱼香肉丝', snippet: '' }] }; };
  const fetchPage = async (u) => { fetched.push(u); return u.includes('a.example') ? { statusCode: 403, body: 'Just a moment' } : { statusCode: 200, body: '<div>用料</div><li>猪里脊 300克</li><li>木耳 10克</li><li>胡萝卜 1根</li><li>青椒 1个</li>' }; };
  try {
    const r = await lookupRecipe(root, '鱼香肉丝', { search, fetchPage, now: 1000 });
    assert.equal(r.source, 'web');
    assert.deepEqual(r.uses.map((u) => u.name), ['猪肉', '木耳', '胡萝卜', '青椒']);
    assert.ok(fetched.includes('https://a.example/1') && fetched.includes('https://b.example/2'), '打不开的跳过，接着试下一个');
    const again = await lookupRecipe(root, '鱼香肉丝', { search, fetchPage, now: 2000 });
    assert.equal(again.source, 'web');
    assert.ok(searched <= 2, '一周内不重查');
    assert.equal(dishNutrition(root, '鱼香肉丝').source, 'web');
  } finally { fs.rmSync(root, { recursive: true, force: true }); }
});

await t('厨房两个新动作：nutrition 说一份的营养和厨房里的蔬果；两边工具的 action 都有 nutrition、recipe', async () => {
  const said = await kitchenNutritionAction(ROOT, 'fish', { action: 'nutrition', name: '番茄炒蛋' }, { stateDir: '' });
  assert.match(said, /番茄炒蛋一份.*千卡/);
  for (const f of ['../src/mcp-snowluma-safe.js', '../sister/qq-mcp.mjs']) {
    const s = fs.readFileSync(new URL(f, import.meta.url), 'utf8');
    assert.ok(s.includes("'move', 'nutrition', 'recipe']") && s.includes('await kitchenNutritionAction('), f);
  }
});

await t('最常吃的按《中国食物成分表》覆盖（有数的用国内的，没数的沿用美国的）：北豆腐、粳米粥、小白菜', () => {
  const tofu = findIngredient(ROOT, '豆腐');
  assert.equal(tofu.cn, '豆腐(北)');
  assert.ok(tofu.per100.kcal < 110 && tofu.per100.protein > 11 && tofu.per100.protein < 14, JSON.stringify(tofu.per100));
  const zhou = findIngredient(ROOT, '白粥');
  assert.ok(zhou.per100.kcal < 60 && zhou.g >= 200, '粥按粳米粥算，一碗两百多克');
  const bok = findIngredient(ROOT, '青菜');
  assert.equal(bok.cn, '小白菜');
  assert.ok(Number.isFinite(bok.per100.fiber), '国内没给纤维的沿用美国的');
});

console.log(`营养数据表、查菜谱：${n} 组全过`);
