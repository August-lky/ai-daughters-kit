// 营养（2026-11-27 老大：「保存一套数据表来存放食材或食物的营养价值」「让她们可选的饭菜或食材面更广」
// 「给她们加上联网搜索菜谱，她们想做什么菜的时候实时更新营养，好让她们自己决定到底吃什么」）。
//
// 数据：data/nutrition/usda-sr-legacy.json（美国农业部 SR Legacy，约 7800 种，每 100 克可食部，公有领域）
//      + data/nutrition/zh-foods.json（src/nutrition-zh.js 的中文食材对照，scripts/build-nutrition-table.mjs 生成）。
// 一道菜一人份的营养，用料按这个顺序找：
//   1. 她做的时候写的用料（kitchen cook 的 uses，存在那道菜上，按做了几份分）
//   2. 舌头的内置菜谱（tongue.js builtinRecipe）
//   3. 网上查到的菜谱用料（lookupRecipe 查过的，存在 共享/营养/菜谱.json）
//   4. 菜名里认得出的食材，各按「一个人一顿大概放多少」算（最粗，会说明是估的）
// 只给事实（多少千卡、蛋白、纤维、几份蔬果……），吃什么她们自己定。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { builtinRecipe } from './tongue.js';

export const NUTRITION_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..'); // 身体核心这种不知道项目根的地方用

const cache = new Map();
const readJson = (f, d = null) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };
const writeJson = (f, v) => { fs.mkdirSync(path.dirname(f), { recursive: true }); fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 1)); fs.renameSync(`${f}.tmp`, f); };
const r1 = (x) => Math.round((Number(x) || 0) * 10) / 10;
const clip = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);

export const NUTRIENTS = Object.freeze(['kcal', 'protein', 'fat', 'carbs', 'fiber', 'sugar', 'sodium', 'calcium', 'iron', 'vitC', 'vitA']);
const PRODUCE = new Set(['veg', 'fruit', 'fungus']);
const PRODUCE_SERVING_G = 80; // 一份蔬菜水果按 80 克算（膳食指南常用的一份）
const SERVING_G = 250; // 一盘菜一个人大概吃多少克（不算汤水、油盐）；菜谱是一整盘的就按这个分份
export const recipeFile = (root) => path.join(root || NUTRITION_ROOT, '共享', '营养', '菜谱.json');

/** 读数据表（按 root 缓存）：{ foods: fdcId → { d, c, n }, zh: [{ zh:[], cat, g, piece, fdcId }], names: [[叫法, 那一条]]（长的在前） }。 */
export function loadTables(root = NUTRITION_ROOT) {
  root ||= NUTRITION_ROOT;
  if (cache.has(root)) return cache.get(root);

  const dir = path.join(root, 'data', 'nutrition');
  const usda = readJson(path.join(dir, 'usda-sr-legacy.json'), { foods: {} });
  const zh = readJson(path.join(dir, 'zh-foods.json'), { items: [] }).items || [];
  const names = [];

  for (const it of zh) for (const n of it.zh) names.push([n, it]);
  names.sort((a, b) => b[0].length - a[0].length);
  // 2026-11-27 老大「校对常吃的」：最常吃的三十几样按中国疾控营养与健康所《中国食物成分表》在线平台的数覆盖（有数的项用国内的，没数的沿用美国农业部的）
  const cn = readJson(path.join(dir, 'cn-overrides.json'), { items: {} });
  const t = { foods: usda.foods || {}, zh, names, source: usda.source || '', cn: cn.items || {}, cnSource: cn.source || '' };

  cache.set(root, t);

  return t;
}

/** 一样食材 → { name, cat, g, piece, per100 } 或 null。先整名对上，再找名字里含着的最长的叫法（「冷冻虾仁」→ 虾仁）。 */
export function findIngredient(root, name) {
  const t = loadTables(root);
  const s = clip(name, 40).replaceAll(/[（(].*?[)）]/g, '');

  if (!s) return null;
  const hit = t.names.find(([n]) => n === s) || t.names.find(([n]) => s.includes(n));

  if (!hit) return null;
  const it = hit[1];
  const f = t.foods[it.fdcId];

  if (!f) return null;
  const cn = t.cn[it.zh[0]];
  const per100 = cn ? { ...f.n, ...Object.fromEntries(Object.entries(cn.per100 || {}).filter(([, v]) => Number.isFinite(v))) } : f.n;

  return { name: it.zh[0], said: hit[0], cat: it.cat, g: cn?.g || it.g, piece: it.piece || 0, per100, usda: f.d, ...(cn ? { cn: cn.cnName } : {}) };
}

/** 名字里认得出的几样食材（不重复，长的优先、被长的盖住的短的不算）。 */
export function ingredientsIn(root, name) {
  const t = loadTables(root);
  let s = clip(name, 60);
  const out = [];

  for (const [n, it] of t.names) {
    if (!s.includes(n)) continue;
    if (!out.some((o) => o.it === it)) out.push({ n, it });
    s = s.replaceAll(n, '　');
  }

  return out.map(({ n }) => findIngredient(root, n)).filter(Boolean);
}

const UNIT_G = { 克: 1, g: 1, 千克: 1000, 公斤: 1000, kg: 1000, 斤: 500, 两: 50, 毫升: 1, ml: 1, 升: 1000, l: 1000, 勺: 10, 汤勺: 15, 汤匙: 15, 大勺: 15, 小勺: 5, 茶匙: 5, 碗: 200, 杯: 250, 盒: 250, 袋: 200, 瓶: 300, 罐: 330, 把: 50, 小把: 20, 撮: 2, 片: 15, 块: 50, 瓣: 4, 滴: 0.05 };
const PIECE = /^(个|只|根|颗|条|枚|粒|头|朵|株|棵|份|张)$/;

/** 用了多少（qty + unit）→ 克。认不出单位按「一个人一顿大概放多少」。 */
export function gramsOf(ing, qty, unit) {
  const q = Number(qty);
  const u = clip(unit, 6).toLowerCase();

  if (!(q > 0)) return ing.g;
  if (Object.hasOwn(UNIT_G, u)) return q * UNIT_G[u];
  if (PIECE.test(u) || !u) return q * (ing.piece || (u ? ing.g : (q > 20 ? 1 : ing.g)));

  return q * ing.g;
}

/**
 * 用料表 → 合计营养：{ grams, total:{…}, produceG, cats:{…}, known:[…], unknown:[…] }。
 * uses：[{ name, qty?, unit?, grams? }]。
 */
export function sumUses(root, uses = []) {
  const total = Object.fromEntries(NUTRIENTS.map((k) => [k, 0]));
  const cats = {};
  const known = [], unknown = [];
  let grams = 0, produceG = 0, allG = 0, wetG = 0;

  for (const u of Array.isArray(uses) ? uses : []) {
    const ing = findIngredient(root, u?.name);

    if (!ing) { if (u?.name) unknown.push(clip(u.name, 20)); continue; }
    const g = Number(u.grams) > 0 ? Number(u.grams) : gramsOf(ing, u.qty, u.unit);

    if (!(g > 0)) continue;
    for (const k of NUTRIENTS) total[k] += (Number(ing.per100[k]) || 0) * g / 100;
    cats[ing.cat] = (cats[ing.cat] || 0) + g;
    if (ing.cat !== 'condiment' && ing.cat !== 'oil' && ing.cat !== 'drink') grams += g;
    wetG += g; // 2026-11-28 连喝的一起的总重（消化那边算一份里有多少水）
    if (ing.cat !== 'drink') allG += g; // 连黄油、糖一起的总重（烤点心按这个分块）
    if (PRODUCE.has(ing.cat)) produceG += g;
    known.push({ name: ing.name, grams: Math.round(g), cat: ing.cat });
  }

  return { grams, allG, wetG, total, produceG, cats, known, unknown };
}

/** 一整盘菜谱够几个人吃：按一人一顿 SERVING_G 克，肉（含禽、水产）按一人 150 克，取大的。 */
function servingsOf(sum, how = '') {
  const meat = (sum.cats.meat || 0) + (sum.cats.poultry || 0) + (sum.cats.seafood || 0);
  // 烤的点心（司康、蛋糕、饼干）连黄油和糖的整炉重量按一块 / 一小份六十克上下分
  if (/烤/.test(String(how))) return Math.max(1, Math.round((sum.allG || sum.grams) / 60));

  return Math.max(1, Math.round(sum.grams / SERVING_G), Math.round(meat / 150));
}

/** 一道菜的用料从哪来（见文件头的四步）。 */
export function usesOf(root, dish, { uses = null, portions = 0 } = {}) {
  if (Array.isArray(uses) && uses.length > 0) return { uses, portions: Number(portions) || 0, source: 'own' };

  const b = builtinRecipe(dish);

  if (b) return { uses: b.uses, portions: 0, source: 'builtin', how: b.how };
  const webOf = (name) => readJson(recipeFile(root), { items: {} }).items?.[clip(name, 40)];
  const web = webOf(dish);

  if (web?.uses?.length) return { uses: web.uses, portions: 0, source: 'web' };

  // 组合的（「白粥配水煮蛋」「司康配草莓果酱」）：拆开，每段先找菜谱（按一人份折），再按名字里的食材；炒、煎、炸的加一勺油
  const parts = String(dish || '').split(/配|加|和|夹|\+|、|，|,/).map((x) => x.trim()).filter(Boolean);
  const out = [];
  let anyRecipe = false;

  for (const p of parts.length > 1 ? parts : [dish]) {
    const r = builtinRecipe(p) || (webOf(p)?.uses?.length ? webOf(p) : null);

    if (r && parts.length > 1) {
      const sum = sumUses(root, r.uses);
      const k = 1 / servingsOf(sum, r.how);

      for (const u of r.uses) out.push({ name: u.name, grams: (Number(u.grams) || 0) * k });
      anyRecipe = true;
      continue;
    }
    for (const i of ingredientsIn(root, p)) if (!out.some((o) => o.name === i.name)) out.push({ name: i.name });
  }

  if (out.length > 0 && /炒|煎|炸|爆|煸/.test(String(dish)) && !out.some((o) => /油/.test(o.name))) out.push({ name: '油', grams: 10 });

  return out.length > 0 ? { uses: out, portions: 1, source: anyRecipe ? 'builtin' : 'name' } : { uses: [], portions: 1, source: 'none' };
}

/**
 * 一道菜一人份的营养：{ dish, source, servings, per:{ kcal, protein, …, produce（几份蔬果）}, known, unknown } 或 null（一样都认不出）。
 * portions 不知道时：一整盘菜谱按每人 SERVING_G 克分份。
 */
export function dishNutrition(root, dish, opts = {}) {
  const u = usesOf(root, dish, opts);
  const s = sumUses(root, u.uses);

  if (s.known.length === 0) return null;
  const servings = u.portions > 0 ? u.portions : servingsOf(s, u.how || opts.how || '');
  const per = Object.fromEntries(NUTRIENTS.map((k) => [k, s.total[k] / servings]));

  per.produce = s.produceG / servings / PRODUCE_SERVING_G;
  per.g = (s.wetG || 0) / servings;

  return { dish: clip(dish, 40), source: u.source, servings, per, known: s.known, unknown: s.unknown, cats: s.cats };
}

const SOURCE_WORD = { own: '按你写的用料算', builtin: '按家常做法的用料算', web: '按网上查到的用料算', name: '没有用料，按菜名里的食材估的', none: '' };

/** 给她看的一句：一份大约多少千卡、蛋白、纤维、几份蔬果，从哪算的。 */
export function nutritionLine(n) {
  if (!n) return '';
  const p = n.per;
  const bits = [`${Math.round(p.kcal)} 千卡`, `蛋白 ${r1(p.protein)} 克`, `脂肪 ${r1(p.fat)} 克`, `碳水 ${r1(p.carbs)} 克`, `纤维 ${r1(p.fiber)} 克`];

  if (p.produce >= 0.2) bits.push(`蔬菜水果约 ${r1(p.produce)} 份`);
  if (p.vitC >= 15) bits.push(`维生素 C ${Math.round(p.vitC)} 毫克`);
  if (p.calcium >= 150) bits.push(`钙 ${Math.round(p.calcium)} 毫克`);
  if (p.sodium >= 800) bits.push(`钠 ${Math.round(p.sodium)} 毫克（偏咸）`);

  return `${n.servings > 1 ? `一份（这些够 ${n.servings} 份）` : '一份'}大约：${bits.join('，')}（${SOURCE_WORD[n.source]}${n.unknown?.length ? `；${n.unknown.slice(0, 3).join('、')}没算进去` : ''}）`;
}

// ── 联网查菜谱 ─────────────────────────────────────────────────────────────
const AMOUNT_RE = /([一-龥]{1,8})\s*[：:]?\s*(\d+(?:\.\d+)?)\s*(克|g|G|千克|公斤|斤|两|毫升|ml|ML|个|只|根|颗|条|枚|片|瓣|块|勺|汤匙|大勺|小勺|茶匙|碗|杯|把)/g;
const pending = new Map();

/** 网上搜到的文字里抽用料：「番茄 2个」「鸡蛋3个」「五花肉500克」。认不出的食材不要。 */
export function usesFromText(root, text) {
  const seen = new Map();

  for (const m of String(text || '').matchAll(AMOUNT_RE)) {
    const ing = findIngredient(root, m[1]);

    if (!ing || seen.has(ing.name)) continue;
    const g = gramsOf(ing, Number(m[2]), m[3]);

    if (g > 0 && g < 3000) seen.set(ing.name, { name: ing.name, grams: Math.round(g) });
  }

  return [...seen.values()];
}

/**
 * 联网查一道菜的做法和用料（项目自己的安全搜索 src/web-search.js）。查过的存 共享/营养/菜谱.json，同一道菜一周内不重查。
 * 返回 { dish, uses, notes:[{title, snippet}], at, source:'web'|'web-empty'|'web-error' }。
 */
export async function lookupRecipe(root, dish, { search, fetchPage, now = Date.now(), force = false } = {}) {
  const key = clip(dish, 40);

  if (!key) return null;
  const file = recipeFile(root);
  const had = readJson(file, { items: {} }).items?.[key];

  if (!force && had && now - (had.at || 0) < 7 * 86400e3 && had.source !== 'web-error') return had;
  if (pending.has(key)) return pending.get(key);

  const job = (async () => {
    let rec;

    try {
      const doSearch = search || (async (q) => (await import('./web-search.js')).webSearch(q, { root }));
      const getPage = fetchPage || (async (u) => (await import('./safe-fetch.js')).safeFetch(u, 120000, { timeoutMs: 12000 }));
      const results = [];

      for (const q of [`${key} 豆果美食 用料`, `${key} 做法 用料`]) {
        try { for (const r of (await doSearch(q))?.results || []) if (r?.url && !results.some((x) => x.url === r.url)) results.push(r); } catch { /* 换下一个说法 */ }
        if (results.length >= 6) break;
      }

      let uses = [];
      let from = '';

      // 摘要里多半没写用量：挨个打开前几个结果页读「用料 / 食材」那一段（打不开、有人机验证的就跳过，不绕过）
      for (const r of results.slice(0, 6)) {
        if (/xiaohongshu|zhihu|douyin|bilibili/.test(r.url)) continue;
        try {
          const page = await getPage(r.url);

          if (Number(page?.statusCode) !== 200) continue;
          const plain = String(page.body || '').replaceAll(/<script[\s\S]*?<\/script>|<style[\s\S]*?<\/style>/g, ' ').replaceAll(/<[^>]+>/g, ' ').replaceAll(/&nbsp;|\s+/g, ' ');
          const i = plain.search(/食材清单|用料|食材|主料|原料/);
          const got = i >= 0 ? usesFromText(root, plain.slice(i, i + 900)) : [];

          if (got.length >= 3) { uses = got; from = r.url; break; }
        } catch { /* 下一个 */ }
      }

      const host = (u) => { try { return new URL(u).hostname; } catch { return ''; } };

      rec = { at: now, source: uses.length >= 3 ? 'web' : 'web-empty', uses: uses.length >= 3 ? uses : [], from: host(from), notes: results.slice(0, 3).map((r) => ({ title: clip(r.title, 40), snippet: clip(r.snippet, 160), site: host(r.url) })) };
    } catch (error) {
      rec = { at: now, source: 'web-error', uses: [], notes: [], error: clip(error?.message ?? error, 80) };
    }

    const fresh = readJson(file, { v: 1, items: {} });
    fresh.items = { ...fresh.items, [key]: rec };
    writeJson(file, fresh);

    return { dish: key, ...rec };
  })().finally(() => pending.delete(key));

  pending.set(key, job);

  return job;
}
