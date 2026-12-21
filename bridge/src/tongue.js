// 舌头（2026-11-05 老大：「舌头要感受到味道：除了激素刺激外，还需要联网搜索对应食材或菜品的味道，也许需要做味觉算法，
// 算出各种食物混搭后可能实现的味觉效果」；「所有的器官都应该是她们身上的东西，不是选择用不用，是它们在那里就肯定用上了」）。
// 以前妹妹说「我没舌头，只能闻个奶味」。现在厨房里 eat / tea / cook 一发生，舌头就自己算一遍：这一口是什么味道。
//
// 影子期（先影子一天再换）：只记录，控制台能看，**不进她的提示**，不改厨房给她的那句话。
//
// 三层：
//   1. 味道档案：每样食材 / 菜一份 { 味（甜酸苦咸鲜辣麻涩凉，0–10，单吃时的感受）, 香（哪几种香、多浓）, 口感, 油脂, 奶蛋白, … }。
//      先查内置表（常见食材和几道家常菜，不靠联网保底）→ 再查本地缓存 共享/味道/档案.json → 都没有就先按名字猜一个，
//      同时用项目自己的安全搜索（src/web-search.js）查一次，抽成数值存进缓存。同一样东西只查一次（网络出错的过一天再试，最多三次）。
//   2. 混搭：一道菜 = 几样用料按用量合起来。浓度按 Beidler 式的饱和曲线换算（感受 I = 10·C/(C+1)，单吃时的感受倒推成浓度，
//      按重量摊薄再换回感受），所以 3 克盐放进一盘菜是「咸得正好」，不是「和盐一样咸」。再算相互作用：
//      酸甜互相压、咸压苦、甜压苦、咸提鲜、谷氨酸和核苷酸的鲜味相乘、油脂裹住苦和涩、奶里的酪蛋白把辣压下去（老大教的牛奶火鸡面）、
//      辣过了头会盖住别的味道、薄荷的凉和辣互相顶。做法（炒、炸、烤、炖、红烧、蒸、煮、凉拌……）改香气、口感和温度；
//      生葱姜蒜洋葱下锅以后冲劲变成甜味。温度也改味道：太凉甜味发钝、香气出不来，烫的辣更辣。
//   3. 一直在：两边工具进程在 kitchen 动作成功以后调 tasteKitchen()（不等它、不改返回给她的那句），
//      结果写进 共享/味道/尝过-<who>.jsonl；个人口味（吃过几次、当时什么心情、吃到过多少甜多少辣）写进 共享/味道/口味-<who>.json，只记不判。
//
// 留给消化和激素以后接的接口：tasteOf() / tasteDish() 的返回值和 尝过-<who>.jsonl 每行（字段见 TASTE_ROW 注释），
// 外加 readTastings()、readPalate()。这里不改消化、激素，也不调模型。
// 号码、密钥都不写进这些文件。
import fs from 'node:fs';
import path from 'node:path';
import { bjDay } from './bj-time.js';
import { isMovedIn, brainDirOf, stateDirOf } from './residents.js';

export const TONGUE_VERSION = 1;
/** 2026-11-21 舌头接到她们身上（老大：中午妹妹想试试能不能尝出姐姐做的咕噜肉）：厨房回给她的话后面接「嘴里尝到」。false 退回影子（只记不说）。 */
export const TONGUE_LIVE = true;
export const TASTES = Object.freeze(['sweet', 'sour', 'bitter', 'salty', 'umami', 'spicy', 'numb', 'astringent', 'cool']);
export const TASTE_NAMES = Object.freeze({ sweet: '甜', sour: '酸', bitter: '苦', salty: '咸', umami: '鲜', spicy: '辣', numb: '麻', astringent: '涩', cool: '凉' });
const TASTE_KEY = Object.fromEntries(Object.entries(TASTE_NAMES).map(([k, v]) => [v, k]));
// 香气（嗅觉占了味道的大头，嘴里的香是从后鼻腔上去的）
export const AROMAS = Object.freeze(['奶', '焦香', '焦糖', '果', '柑橘', '花', '茶', '肉', '海鲜', '蛋', '菌', '豆', '酱', '发酵', '辛香', '青', '坚果', '谷', '麦', '烟熏', '酒', '香草', '可可', '油脂']);
export const TEXTURES = Object.freeze(['脆', '酥', '嫩', '软', '糯', '弹', '滑', '绵', '粉', '黏', '汁', '气泡']);
const BEIJING = 8 * 3600e3;
const MAX_LOG_LINES = 2000;
const WEB_RETRY_MS = 24 * 3600e3;
const WEB_MAX_TRIES = 3;

const clip = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);
const r1 = (x) => Math.round(x * 10) / 10;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const toC = (i) => { const v = clamp(Number(i) || 0, 0, 9.9);

 return v / (10 - v); };

const toI = (c) => (c <= 0 ? 0 : (10 * c) / (c + 1));

// ── 1. 内置味道档案 ──────────────────────────────────────────────────────
// P('名字/别名', '甜2 酸1', '奶3', '嫩2', { fat 油脂占比 0–1, casein 酪蛋白（牛奶=1）, raw 生的冲（葱姜蒜洋葱）, u 鲜味类型 g=谷氨酸 n=核苷酸,
//   s 调料（口感几乎不算）, liq 液体, n [碳水, 蛋白, 脂肪] 克 / 100 克, g 不写数量时默认几克, each 一个 / 一根大约几克 })
const BUILTIN = new Map();
const ALIASES = new Map();

function parseDims(s, valid) {
  const out = {};

  for (const m of String(s || '').matchAll(/([^\s\d.]+)(\d+(?:\.\d+)?)/g)) {
    const k = valid === 'taste' ? TASTE_KEY[m[1]] : m[1];

    if (k && (valid !== 'taste' || TASTES.includes(k))) out[k] = Number(m[2]);
  }

  return out;
}

function P(names, taste, aroma = '', texture = '', o = {}) {
  const list = names.split('/');
  const prof = { name: list[0], t: parseDims(taste, 'taste'), a: parseDims(aroma), x: parseDims(texture), fat: o.fat ?? 0, casein: o.casein ?? 0, raw: Boolean(o.raw), u: o.u || '', s: Boolean(o.s), liq: Boolean(o.liq), n: o.n || null, g: o.g ?? (o.s ? 5 : 100), each: o.each || 0 };

  BUILTIN.set(list[0], prof);

  for (const a of list) ALIASES.set(a, list[0]);
}

// 调料
P('盐/食盐/细盐/海盐', '咸9.85', '', '', { s: true, g: 3 });
P('白糖/糖/砂糖/细砂糖/白砂糖/糖粉/冰糖', '甜9.5', '', '', { s: true, g: 10, n: [100, 0, 0] });
P('红糖/黑糖/黄糖', '甜9 苦0.5', '焦糖3', '', { s: true, g: 10, n: [97, 0, 0] });
P('蜂蜜', '甜9 酸0.5', '花3 焦糖1', '黏3', { s: true, g: 15, n: [82, 0, 0] });
P('醋/白醋/米醋', '酸9 甜0.5', '发酵3', '', { s: true, g: 15, liq: true });
P('陈醋/香醋/老陈醋', '酸8.5 甜1 鲜1', '发酵4 酱1', '', { s: true, g: 15, liq: true, u: 'g' });
P('酱油/生抽/味极鲜', '咸9.3 鲜6 甜1', '酱5 发酵2', '', { s: true, g: 15, liq: true, u: 'g' });
P('老抽', '咸8.5 鲜4 甜2', '酱5 焦糖3', '', { s: true, g: 10, liq: true, u: 'g' });
P('蚝油', '咸8 鲜7.5 甜3', '海鲜3 酱2', '黏2', { s: true, g: 15, u: 'g' });
P('味精', '鲜9.9 咸3', '', '', { s: true, g: 2, u: 'g' });
P('鸡精', '鲜9 咸6', '肉2', '', { s: true, g: 3, u: 'g' });
P('料酒/黄酒/绍兴酒', '甜1 酸0.5 苦0.5', '酒4 发酵3', '', { s: true, g: 15, liq: true });
P('豆瓣酱/郫县豆瓣/辣豆瓣', '咸9 辣6 鲜5', '酱6 发酵4 油脂2', '', { s: true, g: 20, u: 'g', fat: 0.1 });
P('番茄酱/茄汁', '甜6 酸6 咸3 鲜3', '果3', '黏2', { s: true, g: 20, u: 'g', n: [25, 1, 0] });
P('辣椒/干辣椒/辣椒面/辣椒粉/朝天椒', '辣9.5', '辛香3 焦香1', '', { s: true, g: 5 });
P('小米辣/鲜辣椒/尖椒', '辣9 甜0.5', '青3 辛香2', '脆2', { s: true, g: 10 });
P('辣椒油/红油/油泼辣子', '辣8', '辛香4 焦香3 油脂3', '', { s: true, g: 15, fat: 0.95 });
P('花椒/花椒粉/青花椒', '麻9.8 辣2 苦1', '柑橘3 辛香4', '', { s: true, g: 2 });
P('胡椒/胡椒粉/白胡椒/黑胡椒', '辣7 苦1', '辛香5', '', { s: true, g: 1 });
P('姜/生姜/姜片/姜丝/姜末', '辣5 甜0.5', '辛香5 柑橘1', '', { s: true, g: 10, raw: true, each: 3 });
P('蒜/大蒜/蒜末/蒜瓣/蒜蓉', '辣6 甜1', '辛香7', '', { s: true, g: 10, raw: true, each: 4 });
P('葱/小葱/大葱/葱花/香葱/葱段', '辣2.5 甜1.5', '辛香4 青3', '脆1', { s: true, g: 10, raw: true, each: 15 });
P('洋葱', '辣4 甜3', '辛香4', '脆4 汁3', { raw: true, n: [9, 1, 0], each: 150 });
P('香菜', '苦1', '青5 柑橘2', '', { s: true, g: 5 });
P('八角/桂皮/香叶/五香粉/十三香/草果', '苦1 甜1', '辛香6', '', { s: true, g: 3 });
P('孜然/孜然粉', '苦1.5', '辛香6 焦香1', '', { s: true, g: 3 });
P('芝麻酱/麻酱', '苦1.5 鲜1 甜1', '坚果6 油脂3', '黏3', { s: true, g: 20, fat: 0.55 });
P('香油/芝麻油/麻油', '苦0.5', '坚果6 油脂4', '', { s: true, g: 5, fat: 1 });
P('油/食用油/花生油/菜籽油/色拉油/玉米油/植物油/橄榄油', '', '油脂2', '', { s: true, g: 15, fat: 1, n: [0, 0, 100] });
P('黄油', '咸1 甜0.5', '奶6 油脂4', '', { s: true, g: 10, fat: 0.82, casein: 0.1, n: [0, 1, 81] });
P('淀粉/玉米淀粉/生粉/水淀粉', '', '', '滑2 黏2', { s: true, g: 10, n: [85, 0, 0] });
P('薄荷/薄荷叶', '凉8 甜0.5', '青5', '', { s: true, g: 3 });
P('柠檬汁', '酸9 苦1', '柑橘7', '', { s: true, g: 15, liq: true });
P('香草/香草精/香草荚', '甜1', '香草8', '', { s: true, g: 2 });
P('可可粉', '苦7 涩3', '可可8', '粉3', { s: true, g: 10 });
P('抹茶/抹茶粉', '苦4 涩3 鲜3 甜0.5', '茶6 青5', '粉2', { s: true, g: 5, u: 'g' });
P('泡打粉/酵母/小苏打', '苦0.5', '', '', { s: true, g: 3 });
P('水/清水/开水', '', '', '', { liq: true, g: 200 });
P('高汤/鸡汤/骨头汤', '鲜5 咸2', '肉4', '', { liq: true, g: 200, u: 'n' });

// 主食
P('米饭/白米饭/饭/剩饭', '甜1.5', '谷3', '软4 糯2', { n: [28, 2.6, 0.3], g: 200 });
P('大米/米/糯米', '甜1', '谷2', '糯2', { n: [78, 7, 1], g: 100 });
P('面条/挂面/拉面/手擀面/乌冬', '甜0.5 咸0.5', '麦2', '弹3 滑2', { n: [25, 5, 1], g: 200 });
P('意面/意大利面', '甜0.5', '麦3', '弹5', { n: [31, 6, 1], g: 200 });
P('火鸡面面饼/方便面面饼', '咸1', '麦2 油脂2', '弹4', { fat: 0.17, n: [60, 9, 17], g: 110 });
P('火鸡面酱/火鸡面酱包/火鸡酱', '辣9.6 甜5 咸7 鲜4', '辛香3 焦香2 烟熏1', '黏2', { s: true, g: 30, u: 'g', n: [30, 2, 5] });
P('面粉/低筋面粉/中筋面粉/高筋面粉/普通面粉', '甜0.5', '麦3', '粉3', { n: [75, 10, 1] });
P('面包/吐司/白吐司/切片面包', '甜2 咸1', '麦5 发酵2', '软5', { n: [50, 9, 3], each: 30, g: 60 });
P('年糕', '甜1', '谷2', '糯7 弹4', { n: [50, 4, 0] });
P('土豆/马铃薯', '甜1', '谷1', '粉4 软3', { n: [17, 2, 0], each: 150 });
P('红薯/地瓜', '甜6', '焦糖2', '软4 粉3', { n: [20, 1.6, 0], each: 200 });
P('玉米', '甜5', '谷4', '脆2 汁3', { n: [19, 3, 1], each: 200 });

// 奶和蛋
P('牛奶/纯牛奶/鲜牛奶/鲜奶/全脂牛奶', '甜2', '奶5', '滑4', { liq: true, fat: 0.036, casein: 1, n: [5, 3.3, 3.6], g: 250 });
P('奶油/淡奶油/鲜奶油/稀奶油', '甜1', '奶7 油脂3', '绵6', { fat: 0.35, casein: 0.6, n: [3, 2, 35], g: 50 });
P('凝脂奶油', '甜1', '奶8 油脂4', '绵7', { fat: 0.55, casein: 0.5, n: [2, 2, 55], g: 30 });
P('奶酪/芝士/马苏里拉/芝士片/奶油奶酪', '咸4 鲜4 酸1', '奶7 发酵2', '软3 弹2', { fat: 0.25, casein: 4, u: 'g', n: [3, 23, 25], g: 20 });
P('酸奶', '酸5 甜3', '奶5 发酵3', '绵5', { fat: 0.03, casein: 1, n: [12, 3, 3], g: 150 });
P('炼乳', '甜9', '奶6 焦糖1', '黏4', { s: true, fat: 0.08, casein: 2, n: [55, 8, 8], g: 20 });
P('鸡蛋/蛋/土鸡蛋/鸭蛋', '鲜2 甜0.5', '蛋4', '嫩4', { fat: 0.1, n: [1, 13, 10], each: 50 });

// 肉、鱼、豆腐
P('猪肉/肉/肉丝/肉片/肉末/猪肉末/瘦肉/里脊/猪里脊', '鲜3.5 甜1', '肉5 油脂1', '嫩3 汁3', { fat: 0.08, u: 'n', n: [0, 20, 8] });
P('五花肉/猪五花', '鲜3.5 甜1.5', '肉5 油脂4', '软3 嫩2 汁3', { fat: 0.4, u: 'n', n: [0, 14, 40] });
P('排骨/猪排骨/肋排/小排/猪排', '鲜3.5 甜1', '肉6 油脂2', '嫩3 弹2 汁3', { fat: 0.2, u: 'n', n: [0, 17, 20] });
P('牛肉/牛腩/牛排/肥牛', '鲜4', '肉6 油脂1', '弹3 嫩2 汁3', { fat: 0.1, u: 'n', n: [0, 20, 10] });
P('羊肉', '鲜3.5', '肉6 油脂2', '弹3 嫩2 汁3', { fat: 0.15, u: 'n', n: [0, 19, 14] });
P('鸡肉/鸡胸肉/鸡腿/鸡丁/鸡翅/鸡块/鸡腿肉', '鲜3.5 甜1', '肉4', '嫩4 汁3', { fat: 0.08, u: 'n', n: [0, 20, 8], each: 120 });
P('鱼/鱼肉/鱼片/鲈鱼/鳕鱼/三文鱼', '鲜5 甜1', '海鲜5', '嫩6 滑2', { fat: 0.06, u: 'n', n: [0, 19, 5] });
P('虾/虾仁/大虾/基围虾', '鲜5 甜3', '海鲜5', '弹6', { fat: 0.01, u: 'n', n: [0, 20, 1], each: 15 });
P('培根/火腿/腊肉', '咸7 鲜5 甜1', '肉5 烟熏5 油脂3', '弹2', { fat: 0.4, u: 'n', n: [1, 15, 40], each: 20 });
P('香肠/腊肠/午餐肉/火腿肠', '咸6 鲜4 甜2', '肉5 油脂3', '弹4', { fat: 0.3, u: 'n', n: [5, 13, 28], each: 50 });
P('豆腐/嫩豆腐/老豆腐/北豆腐/南豆腐', '鲜1.5 苦0.5', '豆3', '嫩6 滑5', { fat: 0.04, n: [2, 8, 4], g: 300 });

// 菜和果
P('番茄/西红柿/圣女果/小番茄', '酸5 甜4 鲜4', '果4 青2', '汁6 软2', { u: 'g', n: [4, 1, 0], each: 150 });
P('黄瓜/青瓜', '甜1.5 苦0.5', '青6', '脆7 汁6', { n: [3, 1, 0], each: 150 });
P('青椒/彩椒/甜椒', '甜1 苦1.5 辣0.5', '青6', '脆5 汁3', { n: [5, 1, 0], each: 120 });
P('白菜/大白菜/娃娃菜/包菜/卷心菜', '甜2.5', '青3', '脆3 汁5', { n: [3, 1, 0] });
P('生菜/油麦菜', '甜1 苦1', '青4', '脆5 汁4', { n: [2, 1, 0] });
P('菠菜/青菜/小白菜/上海青', '甜1 苦1 涩2', '青5', '软3', { n: [3, 3, 0] });
P('胡萝卜', '甜4', '青2', '脆5', { n: [9, 1, 0], each: 120 });
P('香菇/蘑菇/口蘑/金针菇/平菇/菌菇', '鲜6', '菌5', '弹3 汁3', { u: 'n', n: [5, 3, 0] });
P('茄子', '甜1 苦1', '青1', '软5 绵3', { n: [5, 1, 0], each: 250 });
P('南瓜', '甜5', '焦糖1 谷1', '软5 绵4', { n: [7, 1, 0] });
P('西兰花/花菜/菜花', '甜1 苦1.5', '青4', '脆4', { n: [6, 3, 0] });
P('豆芽/绿豆芽/黄豆芽', '甜1', '青3', '脆7 汁4', { n: [3, 2, 0] });
P('花生/花生米', '甜1 苦0.5', '坚果7 油脂2', '脆6', { fat: 0.49, n: [16, 26, 49], g: 30 });
P('核桃/杏仁/腰果/坚果/榛子', '甜1 苦1 涩1', '坚果7 油脂2', '脆6', { fat: 0.55, n: [14, 18, 55], g: 30 });
P('芝麻/白芝麻/黑芝麻', '甜0.5 苦0.5', '坚果6', '脆2', { s: true, fat: 0.5, g: 5 });
P('柠檬/青柠', '酸9 苦1.5', '柑橘8', '汁5', { n: [9, 1, 0], each: 60 });
P('苹果', '甜6 酸3', '果6', '脆7 汁6', { n: [14, 0, 0], each: 200 });
P('香蕉', '甜7', '果6', '软6 绵4', { n: [23, 1, 0], each: 120 });
P('草莓', '甜6 酸4', '果7 花2', '软3 汁6', { n: [8, 1, 0], each: 15 });
P('橙子/橘子/桔子/砂糖橘/柑橘', '甜6 酸5 苦0.5', '柑橘7', '汁8', { n: [12, 1, 0], each: 150 });
P('西瓜/哈密瓜/甜瓜', '甜6', '果4 青2', '脆4 汁9', { n: [8, 1, 0] });
P('葡萄/提子', '甜7 酸3 涩1', '果6', '汁7 弹3', { n: [17, 1, 0] });
P('芒果', '甜8 酸2', '果8 花1', '软5 汁6', { n: [15, 1, 0], each: 200 });
P('果酱/草莓酱/蓝莓酱/橘子酱', '甜8 酸3', '果5', '黏5', { s: true, g: 20, n: [60, 0, 0] });

// 茶和喝的（茶都是泡好的那一杯的味道）
P('红茶/大吉岭/阿萨姆/祁门红茶/正山小种/滇红', '苦2.5 涩3 甜0.5', '茶6 焦糖1 麦1', '', { liq: true, g: 200 });
P('伯爵茶/伯爵红茶', '苦2.5 涩3 甜0.5', '茶5 柑橘5 花1', '', { liq: true, g: 200 });
P('绿茶/龙井/西湖龙井/碧螺春/毛尖', '苦3 涩3 鲜2 甜1', '茶5 青4 坚果2', '', { liq: true, g: 200, u: 'g' });
P('乌龙茶/乌龙/铁观音/大红袍/岩茶/凤凰单丛', '苦2.5 涩2 甜1', '茶6 花4 焦香2', '', { liq: true, g: 200 });
P('普洱/普洱茶/熟普', '苦1.5 涩1 甜1', '茶4 发酵3', '', { liq: true, g: 200 });
P('茉莉花茶/茉莉', '苦2 涩2 甜0.5', '花7 茶4', '', { liq: true, g: 200 });
P('白茶/白毫银针/白牡丹', '苦1.5 涩1.5 甜2 鲜1', '茶4 花3', '', { liq: true, g: 200 });
P('咖啡/美式/黑咖啡', '苦7 酸3', '焦香6 坚果2 可可2', '', { liq: true, g: 200 });
P('可乐/汽水/雪碧', '甜8 酸3', '果1 香草1', '气泡6', { liq: true, g: 330, n: [11, 0, 0] });
P('啤酒', '苦4 甜1 酸1', '麦4 酒3', '气泡5', { liq: true, g: 330, n: [4, 0, 0] });
P('橙汁/果汁', '甜7 酸5', '柑橘6', '', { liq: true, g: 250, n: [10, 1, 0] });
P('巧克力/黑巧克力/牛奶巧克力', '甜6 苦4 涩1', '可可8 奶1', '滑4 绵3', { fat: 0.35, casein: 0.3, n: [57, 5, 30], g: 20 });

// 几道家常菜和点心（没人记下用料时，按名字照这个配方算）
const RECIPES = new Map();

function R(names, how, uses) {
  const list = names.split('/');
  const r = { name: list[0], how, uses: uses.split(/\s+/).map((u) => { const m = /^(.+?)(\d+(?:\.\d+)?)$/.exec(u);

 return { name: m[1], grams: Number(m[2]) }; }) };

  for (const n of list) RECIPES.set(n, r);
}

R('糖醋排骨/糖醋小排/糖醋里脊', '炸过以后糖醋汁收汁挂上', '排骨500 白糖40 醋40 酱油15 料酒15 姜10 油30');
R('番茄炒蛋/西红柿炒鸡蛋/西红柿炒蛋', '炒', '番茄300 鸡蛋150 白糖8 盐3 油20 葱5');
R('红烧肉', '红烧 小火炖', '五花肉500 冰糖30 老抽15 生抽20 料酒30 姜10 八角3');
R('火鸡面', '煮 拌', '火鸡面面饼110 火鸡面酱30');
R('牛奶火鸡面', '煮 拌', '火鸡面面饼110 火鸡面酱30 牛奶200 芝士20');
R('麻婆豆腐', '烧 勾芡', '豆腐400 牛肉80 豆瓣酱30 花椒4 辣椒面8 蒜10 淀粉10 油30');
R('宫保鸡丁', '炒', '鸡丁300 花生50 干辣椒8 花椒2 白糖15 醋15 酱油15 葱20 油30');
R('蛋炒饭/炒饭', '炒', '米饭300 鸡蛋100 葱10 盐3 油20');
R('白粥/粥/大米粥', '煮', '米饭150 水350');
R('司康/司康饼', '烤', '面粉250 黄油60 牛奶120 白糖40 鸡蛋50');
R('柠檬蛋糕/柠檬小蛋糕/柠檬磅蛋糕', '烤', '面粉100 白糖100 鸡蛋100 黄油100 柠檬汁20');
R('黄瓜三明治', '凉', '面包60 黄瓜40 黄油10 盐0.3');
R('奶茶', '泡', '红茶250 牛奶100 白糖20');
R('曲奇/饼干/黄油饼干', '烤', '面粉100 黄油70 白糖50 鸡蛋25');
R('蛋挞', '烤', '面粉60 黄油40 淡奶油60 牛奶50 鸡蛋50 白糖30');
R('青椒炒肉/青椒肉丝', '炒', '青椒200 肉丝150 酱油10 盐2 油20 蒜5');
R('可乐鸡翅', '煎 焖 收汁', '鸡翅500 可乐330 酱油20 姜10');

export const builtinNames = () => [...ALIASES.keys()];
/** 2026-11-27 营养（src/nutrition.js）借内置菜谱的用料：{ name, how, uses:[{ name, grams }] } 或 null。 */
export const builtinRecipe = (name) => RECIPES.get(normName(name)) || null;

// ── 2. 缓存和联网 ────────────────────────────────────────────────────────
export const tasteDir = (root) => path.join(root, '共享', '味道');
const cacheFile = (root) => path.join(tasteDir(root), '档案.json');
const cookedFile = (root) => path.join(tasteDir(root), '做过的菜.json');
export const tastingFile = (root, who) => path.join(tasteDir(root), `尝过-${who}.jsonl`);
export const palateFile = (root, who) => path.join(tasteDir(root), `口味-${who}.json`);

const readJson = (f, d) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return d; } };

function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  const tmp = `${f}.${process.pid}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(v, null, 1));
  fs.renameSync(tmp, f);
}

const normName = (s) => clip(s, 40).replaceAll(/[（(].*?[)）]|\s/g, '');

// 网上的话 → 数值。只认「不 / 没 / 无」紧挨着的否定，「微 / 略 / 淡淡 / 有点」减半，「很 / 浓 / 超 / 特别 / 非常 / 重」加一半。
const WEB_WORDS = {
  t: { sweet: ['甜', '甘'], sour: ['酸'], bitter: ['苦'], salty: ['咸'], umami: ['鲜'], spicy: ['辣', '辛辣'], numb: ['麻'], astringent: ['涩'], cool: ['清凉', '凉爽', '薄荷味'] },
  a: { 奶: ['奶香', '奶味'], 焦香: ['焦香', '烤香'], 焦糖: ['焦糖'], 果: ['果香', '水果味'], 柑橘: ['柑橘', '柠檬味', '橙香'], 花: ['花香'], 茶: ['茶香'], 肉: ['肉香'], 海鲜: ['海鲜味', '海味'], 蛋: ['蛋香'], 菌: ['菌香', '蘑菇味'], 豆: ['豆香'], 酱: ['酱香'], 发酵: ['发酵', '酒酿'], 辛香: ['辛香', '香料'], 青: ['清香', '青草'], 坚果: ['坚果', '果仁香'], 谷: ['米香', '谷物'], 麦: ['麦香'], 烟熏: ['烟熏'], 酒: ['酒香'], 香草: ['香草'], 可可: ['可可', '巧克力味'], 油脂: ['油香', '油润'] },
  x: { 脆: ['脆'], 酥: ['酥'], 嫩: ['嫩'], 软: ['软'], 糯: ['糯'], 弹: ['弹', 'Q弹', '有嚼劲', '筋道'], 滑: ['滑'], 绵: ['绵', '细腻', '醇厚'], 粉: ['粉糯', '面面的'], 黏: ['黏', '粘'], 汁: ['多汁', '汁水'], 气泡: ['气泡'] }
};

/** 一段网上的文字 → { t, a, x, hits }。数值都是猜的范围（2–8），hits 记下数到了几次。 */
export function profileFromText(text) {
  const s = String(text || '');
  const out = { t: {}, a: {}, x: {}, hits: {} };

  for (const [part, dims] of Object.entries(WEB_WORDS)) {
    for (const [dim, words] of Object.entries(dims)) {
      let score = 0;

      for (const w of words) {
        let i = s.indexOf(w);

        while (i !== -1) {
          const before = s.slice(Math.max(0, i - 3), i);
          const neg = /[不没无][太很]?$/.test(before);
          const soft = /([微略稍]|淡淡的?|有点|一丝)$/.test(before);
          const hard = /([很浓超重极]|特别|非常)$/.test(before);

          if (!neg) score += soft ? 0.5 : hard ? 1.5 : 1;

          i = s.indexOf(w, i + w.length);
        }
      }

      if (score > 0) { out[part][dim] = r1(clamp(2 + 1.4 * Math.log2(1 + score) * 1.6, 2, 8)); out.hits[dim] = r1(score); }
    }
  }

  return out;
}

const searchState = { pending: new Map() };

/** 联网查一次（同一样东西只查一次；网络出错的过一天再试，最多三次）。search 不传就用项目自己的 webSearch。返回存下的那条或 null。 */
export async function lookupOnline(root, name, { search, now = Date.now() } = {}) {
  const key = normName(name);

  if (!key || ALIASES.has(key) || RECIPES.has(key)) return null;

  const cache = readJson(cacheFile(root), { v: 1, items: {} });
  const had = cache.items?.[key];

  if (had && (had.source === 'web' || had.source === 'web-empty')) return had;
  if (had?.source === 'web-error' && ((had.tries || 0) >= WEB_MAX_TRIES || now - had.at < WEB_RETRY_MS)) return had;
  if (searchState.pending.has(key)) return searchState.pending.get(key);

  const job = (async () => {
    const query = `${key} 味道 口感`;
    let rec;

    try {
      const doSearch = search || (async (q) => (await import('./web-search.js')).webSearch(q, { root }));
      const res = await doSearch(query);
      const text = (res?.results || []).map((r) => `${r.title || ''} ${r.snippet || ''}`).join('\n');
      const p = profileFromText(text);
      const any = Object.keys(p.t).length + Object.keys(p.a).length + Object.keys(p.x).length;
      rec = { at: now, source: any ? 'web' : 'web-empty', query, profile: any ? { name: key, t: p.t, a: p.a, x: p.x } : null, hits: p.hits, results: (res?.results || []).length };
    } catch (error) {
      rec = { at: now, source: 'web-error', query, tries: (had?.tries || 0) + 1, error: clip(error?.message ?? error, 80) };
    }

    const fresh = readJson(cacheFile(root), { v: 1, items: {} });
    fresh.items = { ...fresh.items, [key]: rec };
    writeJson(cacheFile(root), fresh);

    return rec;
  })().finally(() => searchState.pending.delete(key));

  searchState.pending.set(key, job);

  return job;
}

// ── 3. 找档案 ────────────────────────────────────────────────────────────
const GUESS = [
  [/茶/, '红茶'], [/咖啡/, '咖啡'], [/奶/, '牛奶'], [/肉|排/, '猪肉'], [/鸡/, '鸡肉'], [/牛/, '牛肉'], [/鱼/, '鱼'], [/[虾蟹贝]/, '虾'],
  [/糖|蜜/, '白糖'], [/醋/, '醋'], [/酱/, '酱油'], [/辣/, '辣椒'], [/椒/, '青椒'], [/[菇菌蘑]/, '香菇'], [/面|粉/, '面条'], [/饭|米/, '米饭'],
  [/[糕饼挞酥派包]/, '面包'], [/[果莓桃梨李杏瓜]/, '苹果'], [/[菜叶笋芹苔]/, '白菜'], [/蛋/, '鸡蛋'], [/豆/, '豆腐'], [/油/, '油'], [/酒/, '料酒']
];

/**
 * 一个名字 → { prof, source: builtin|recipe|web|guess, recipe? }。不联网（联网在外面排队）。
 * 内置别名 → 内置菜谱 → 缓存里网上查到的 → 名字里含着的内置食材（「嫩豆腐」→豆腐、「冷冻虾仁」→虾仁）→ 按字猜。
 */
export function resolveFood(root, name) {
  const key = normName(name);

  if (ALIASES.has(key)) return { prof: BUILTIN.get(ALIASES.get(key)), source: 'builtin' };
  if (RECIPES.has(key)) return { recipe: RECIPES.get(key), source: 'recipe' };

  const cached = root ? readJson(cacheFile(root), { items: {} }).items?.[key] : null;

  if (cached?.source === 'web' && cached.profile) return { prof: { ...blank(key), ...cached.profile }, source: 'web' };

  const inside = [...ALIASES.keys()].filter((a) => a.length >= 2 && key.includes(a)).sort((a, b) => b.length - a.length)[0]
    || [...RECIPES.keys()].filter((a) => key.includes(a)).sort((a, b) => b.length - a.length)[0];

  if (inside && ALIASES.has(inside)) return { prof: { ...BUILTIN.get(ALIASES.get(inside)), name: key }, source: 'guess', like: ALIASES.get(inside) };
  if (inside) return { recipe: RECIPES.get(inside), source: 'guess', like: inside };

  for (const [re, like] of GUESS) if (re.test(key)) return { prof: { ...BUILTIN.get(like), name: key }, source: 'guess', like };

  return { prof: blank(key), source: 'guess', like: '' };
}

/** 名字里认得的几样（从长到短挑，不重叠），比如「司康配凝脂奶油和果酱」→ 司康、凝脂奶油、果酱。 */
export function namesInside(name) {
  const known = [...new Set([...ALIASES.keys(), ...RECIPES.keys()])].filter((a) => a.length >= 2 && name.includes(a)).sort((a, b) => b.length - a.length);
  const taken = Array.from({length: name.length}).fill(false);
  const out = [];

  for (const a of known) {
    let i = name.indexOf(a);

    while (i !== -1) {
      if (!taken.slice(i, i + a.length).some(Boolean)) { taken.fill(true, i, i + a.length); out.push({ a, i }); }

      i = name.indexOf(a, i + 1);
    }
  }

  return [...new Set(out.sort((x, y) => x.i - y.i).map((x) => x.a))];
}

function blank(name) { return { name, t: {}, a: {}, x: {}, fat: 0, casein: 0, raw: false, u: '', s: false, liq: false, n: null, g: 100, each: 0 }; }

// ── 4. 用量 → 克 ─────────────────────────────────────────────────────────
const UNIT_G = { 克: 1, g: 1, 千克: 1000, 公斤: 1000, kg: 1000, 斤: 500, 两: 50, 毫升: 1, ml: 1, 升: 1000, l: 1000, 勺: 12, 汤匙: 15, 大勺: 15, 小勺: 5, 茶匙: 5, 杯: 250, 碗: 250, 份: 300, 盒: 250, 袋: 200, 包: 140, 瓶: 500, 罐: 330, 块: 30, 把: 50, 撮: 1, 滴: 0.05, 少许: 2, 适量: 0, 片: 0, 个: 0, 根: 0, 颗: 0, 只: 0, 瓣: 0, 条: 0 };

/** 用量 → 克。unit 不写就去厨房.json 里找这样东西记的单位（只读）。 */
export function gramsOf(root, name, qty, unit, prof) {
  let u = clip(unit, 6).toLowerCase();

  if (!u && root) {
    const k = readJson(path.join(root, '共享', '家', '厨房.json'), null);
    const it = (k?.items || []).find((x) => x.name === name) || (k?.items || []).find((x) => String(x.name).includes(name));

    u = clip(it?.unit, 6).toLowerCase();
  }

  const q = Number(qty);
  const def = prof?.g ?? 100;

  if (!Number.isFinite(q) || q <= 0) return def;

  const per = UNIT_G[u];

  if (per === undefined) return u ? q * (prof?.each || 50) : q;
  if (per === 0) return u === '适量' ? def : q * (prof?.each || (u === '片' ? 15 : u === '瓣' ? 4 : 50));

  return q * per;
}

// ── 5. 做法 ──────────────────────────────────────────────────────────────
// 每种做法：关键字、温度、加香、加口感、对味的乘数、算不算「下过锅」（生葱姜蒜的冲劲会变甜）
const METHODS = [
  { id: '炸', re: /炸|酥炸/, temp: 75, a: { 焦香: 4, 油脂: 3 }, x: { 脆: 5, 酥: 3 }, fat: 0.12, cooked: true },
  { id: '炒', re: /[炒爆煸]/, temp: 75, a: { 焦香: 2.5, 烟熏: 1 }, x: { 脆: 1 }, fat: 0.04, cooked: true },
  { id: '煎', re: /煎/, temp: 70, a: { 焦香: 3 }, x: { 脆: 2 }, fat: 0.05, cooked: true },
  { id: '烤', re: /[烤烘焗]|烘焙/, temp: 70, a: { 焦香: 3, 焦糖: 2 }, x: { 酥: 2, 脆: 2, 汁: -2 }, cooked: true },
  { id: '红烧', re: /红烧|卤|酱烧/, temp: 75, a: { 酱: 2, 焦糖: 2 }, x: { 软: 2, 嫩: 2 }, mul: { umami: 1.15 }, cooked: true },
  { id: '炖', re: /[炖煲焖煨烧]|收汁/, temp: 80, a: { 肉: 1 }, x: { 软: 3, 嫩: 2, 汁: 2 }, mul: { umami: 1.25, spicy: 0.9 }, cooked: true },
  { id: '蒸', re: /蒸/, temp: 80, a: {}, x: { 嫩: 2, 滑: 1, 汁: 1 }, aMul: 0.95, cooked: true },
  { id: '煮', re: /[煮汆涮焯]|下锅|泡面/, temp: 85, a: {}, x: { 嫩: 1, 软: 1 }, aMul: 0.85, cooked: true },
  { id: '熏', re: /熏/, temp: 50, a: { 烟熏: 4 }, x: {}, cooked: true },
  { id: '挂汁', re: /糖醋|挂汁|勾芡|淋汁|收汁/, temp: null, a: {}, x: { 黏: 3, 滑: 1 }, surface: 1.6 },
  { id: '泡', re: /泡茶|冲泡|泡/, temp: 70, a: {}, x: {} },
  { id: '凉', re: /凉拌|生吃|冷吃|冷盘|腌/, temp: 18, a: {}, x: {} },
  { id: '冰', re: /冰镇|冰|冻/, temp: 5, a: {}, x: {} },
  { id: '热', re: /热|微波/, temp: 65, a: {}, x: {} }
];

export function methodsOf(text) {
  const s = String(text || '');

  return METHODS.filter((m) => m.re.test(s));
}

// ── 6. 混搭 ──────────────────────────────────────────────────────────────
/**
 * 几样用料 [{name, grams, prof, source}] + 做法 → 尝到的。
 * opts: how（做法文字）、tempC（直接给温度）、drink（喝的，默认温度不同）。
 * 返回 TASTE：{ taste{9 味}, aroma{total, notes{}}, texture{}, tempC, tempWord, fat, casein, mass, nutrients, notes[]（相互作用说了什么）,
 *              from{味: 主要来自哪样}, intensity, sentence }
 */
export function mix(parts, { how = '', tempC = null, drink = false } = {}) {
  const items = parts.filter((p) => p && p.prof && p.grams > 0);
  const M = items.reduce((a, p) => a + p.grams, 0);
  const ms = methodsOf(how);
  const cooked = ms.some((m) => m.cooked);
  const said = [];
  const note = (p, text) => said.push({ p, text });
  const C = Object.fromEntries(TASTES.map((k) => [k, 0]));
  const contrib = Object.fromEntries(TASTES.map((k) => [k, {}]));
  const A = {};
  let fat = 0, casein = 0, glu = 0, nuc = 0, texW = 0;
  const X = {};
  const nut = [0, 0, 0];
  let anyRaw = false;
  const surface = Math.max(1, ...ms.map((m) => m.surface || 1));

  if (!M) return null;

  for (const p of items) {
    const w = p.grams / M;
    const t = { ...p.prof.t };
    const a = { ...p.prof.a };

    // 生葱姜蒜洋葱下过锅：冲劲变成甜
    if (p.prof.raw && cooked) { t.spicy = (t.spicy || 0) * 0.25; t.sweet = Math.min(9, (t.sweet || 0) + 1.5); a.辛香 = (a.辛香 || 0) * 0.7; anyRaw = true; }

    for (const k of TASTES) {
      const c = w * toC(t[k] || 0) * (p.prof.s ? surface : 1);
      C[k] += c;

      if (c > 0) contrib[k][p.name] = (contrib[k][p.name] || 0) + c;
    }

    if (p.prof.u === 'g') glu += w * toC(t.umami || 0);
    if (p.prof.u === 'n') nuc += w * toC(t.umami || 0);

    for (const [n, v] of Object.entries(a)) A[n] = (A[n] || 0) + w * toC(v);

    fat += w * (p.prof.fat || 0);
    casein += w * (p.prof.casein || 0);
    const tw = w * (p.prof.s ? 0.15 : p.prof.liq ? 0.5 : 1);
    texW += tw;

    for (const [n, v] of Object.entries(p.prof.x || {})) X[n] = (X[n] || 0) + tw * v;

    if (p.prof.n) for (let i = 0; i < 3; i++) nut[i] += (p.grams / 100) * p.prof.n[i];
  }

  for (const m of ms) fat += m.fat || 0;

  if (anyRaw) note(7, '生葱姜蒜下了锅，冲劲退了，变得有点甜');

  // 鲜味相乘：谷氨酸（番茄、酱油、芝士、蚝油）和核苷酸（肉、鱼、香菇）都有时鲜得更厉害
  if (glu > 0.02 && nuc > 0.02) {
    const f = 1 + 0.4 * ((2 * Math.sqrt(glu * nuc)) / (glu + nuc));
    C.umami *= f;
    note(6, '酱料里的鲜和肉菇里的鲜叠在一起，鲜得更厚');
  }

  // 辣：奶里的酪蛋白把辣椒素拉走、油脂把辣溶开裹住、糖也压一点
  const spicyBefore = toI(C.spicy);
  const sweetI0 = toI(C.sweet);
  C.spicy /= (1 + 3 * casein) * (1 + 0.6 * Math.min(fat, 0.5)) * (1 + 0.04 * sweetI0);
  C.numb /= 1 + 0.4 * Math.min(fat, 0.5);

  for (const m of ms) for (const [k, v] of Object.entries(m.mul || {})) C[k] *= v;

  const I = Object.fromEntries(TASTES.map((k) => [k, toI(C[k])]));

  const milkCut = spicyBefore >= 2 && casein > 0.05 && spicyBefore - I.spicy >= 0.5 ? { without: r1(spicyBefore), with: r1(I.spicy) } : null;

  if (milkCut) note(1, '奶把辣压下去一大截');

  // 相互作用，都用作用前的值算，免得先后顺序影响结果
  const s0 = I.sweet, a0 = I.sour, sa0 = I.salty, u0 = I.umami, sp0 = I.spicy, cool0 = I.cool;
  I.sour = a0 * (1 - 0.25 * (s0 / 10));
  I.sweet = s0 * (1 - 0.2 * (a0 / 10));

  if (s0 >= 2 && a0 >= 2) note(3, '酸和甜互相压着，谁都不冲');

  const bitter0 = I.bitter;
  I.bitter *= (1 - 0.35 * (sa0 / 10)) * (1 - 0.3 * (s0 / 10)) * (1 - 0.4 * Math.min(1, fat * 2.5));

  if (bitter0 >= 1.5 && bitter0 - I.bitter >= 0.5) note(4, fat > 0.15 ? '油脂把苦裹住了，苦味往后退' : s0 > sa0 ? '甜把苦压下去一些' : '咸把苦压下去一些');

  I.umami = u0 * (1 + 0.25 * (Math.min(sa0, 6) / 6));
  I.salty = sa0 * (1 + 0.1 * (u0 / 10));

  if (sa0 >= 1.5 && u0 >= 2) note(5, '咸把鲜提起来了');

  I.astringent *= (1 - 0.5 * Math.min(1, fat * 3)) * (1 - 0.6 * Math.min(1, casein));
  I.spicy = sp0 * (1 - 0.2 * (cool0 / 10));

  if (sp0 > 3) {
    const m = 0.35 * ((sp0 - 3) / 7);

    for (const k of ['sweet', 'sour', 'salty', 'umami', 'bitter']) I[k] *= 1 - m;

    if (sp0 >= 6) note(2, '辣得厉害，别的味道都被盖下去了');
  }

  // 温度
  // 下过锅的按最热的那步算（「煮好再拌」还是热的），没下锅的按最后一步（凉拌、冰镇）
  const hotTemps = ms.filter((m) => m.cooked && m.temp != null).map((m) => m.temp);
  const methodTemp = ms.map((m) => m.temp).filter((t) => t != null);
  const T = tempC ?? (hotTemps.length > 0 ? Math.max(...hotTemps) : methodTemp.length > 0 ? methodTemp.at(-1) : drink ? 60 : 22);

  if (T < 15) I.sweet *= 0.75;
  else if (T < 37) I.sweet *= 0.85 + 0.2 * ((T - 15) / 22);
  else I.sweet *= 1.05;

  if (T > 50) I.spicy *= 1.15;
  if (T < 10) I.cool = Math.max(I.cool, 1.5);

  // 香
  let aMul = clamp(0.6 + 0.4 * ((T - 10) / 50), 0.5, 1.2) * (1 + 0.2 * Math.min(1, fat * 3));

  for (const m of ms) aMul *= m.aMul || 1;

  if (sp0 > 3) aMul *= 1 - 0.2 * ((sp0 - 3) / 7);

  const aroma = {};

  for (const [n, c] of Object.entries(A)) aroma[n] = toI(c) * aMul;

  for (const m of ms) for (const [n, v] of Object.entries(m.a)) aroma[n] = Math.min(9.5, (aroma[n] || 0) + v * aMul * 0.8);

  // 口感
  const texture = {};

  for (const [n, v] of Object.entries(X)) texture[n] = texW > 0 ? v / texW : 0;

  for (const m of ms) for (const [n, v] of Object.entries(m.x)) texture[n] = clamp((texture[n] || 0) + v, 0, 10);

  if (fat > 0.12) texture.油 = clamp(fat * 15, 0, 10);

  const taste = Object.fromEntries(TASTES.map((k) => [k, r1(clamp(I[k], 0, 10))]));
  const aromaNotes = Object.fromEntries(Object.entries(aroma).filter(([, v]) => v >= 0.3).sort((a, b) => b[1] - a[1]).map(([n, v]) => [n, r1(v)]));
  const aromaTotal = r1(Math.min(10, Math.sqrt(Object.values(aroma).reduce((a, v) => a + v * v, 0))));
  const tex = Object.fromEntries(Object.entries(texture).filter(([, v]) => v >= 0.5).sort((a, b) => b[1] - a[1]).map(([n, v]) => [n, r1(v)]));
  const from = {};

  for (const k of TASTES) {
    const top = Object.entries(contrib[k]).sort((a, b) => b[1] - a[1])[0];

    if (top && taste[k] >= 1.5) from[k] = top[0];
  }

  const notes = said.sort((a, b) => a.p - b.p).map((x) => x.text);
  const intensity = r1(Math.sqrt(TASTES.reduce((a, k) => a + taste[k] ** 2, 0) / 3));
  const out = {
    v: TONGUE_VERSION, taste, aroma: { total: aromaTotal, notes: aromaNotes }, texture: tex, tempC: Math.round(T), tempWord: tempWord(T),
    fat: Math.round(fat * 1000) / 1000, casein: Math.round(casein * 1000) / 1000, mass: Math.round(M), methods: ms.map((m) => m.id),
    nutrients: { carb_g: Math.round(nut[0]), protein_g: Math.round(nut[1]), fat_g: Math.round(nut[2]) }, notes, from, intensity, ...(milkCut ? { milkCut } : {})
  };

  out.sentence = sentenceOf(out);

  return out;
}

export function tempWord(T) {
  return T >= 66 ? '烫' : T >= 45 ? '热乎乎的' : T >= 30 ? '温的' : T >= 15 ? '放凉了，室温' : T >= 8 ? '凉的' : '冰的';
}

function level(v) {
  return v >= 7.5 ? '很重' : v >= 5.5 ? '浓' : v >= 3 ? '明显' : '淡淡的';
}

/** TASTE → 一句「尝到的」：先是哪几味、多重，相互作用怎么了，嘴里什么香，口感，冷热。只说感受，不说好不好吃。 */
export function sentenceOf(t) {
  const tops = TASTES.filter((k) => t.taste[k] >= 1.5).sort((a, b) => t.taste[b] - t.taste[a]).slice(0, 3);
  const bits = [];

  if (tops.length === 0) bits.push('味道很淡，几乎尝不出什么');
  else {
    bits.push(tops.map((k, i) => `${i === 0 ? (t.taste[k] >= 3 ? `${TASTE_NAMES[k]}得${level(t.taste[k])}` : `有点${TASTE_NAMES[k]}`) : `${i === 1 ? '跟着是' : '还有点'}${TASTE_NAMES[k]}（${level(t.taste[k])}）`}${t.from?.[k] && i < 2 ? `，${TASTE_NAMES[k]}是${t.from[k]}来的` : ''}`).join('，'));
  }

  if (t.notes?.length) bits.push(t.notes.slice(0, 2).join('；'));

  const ar = Object.keys(t.aroma.notes).slice(0, 3);

  if (ar.length > 0) bits.push(`嘴里是${ar.map((n) => (n.endsWith('香') ? n : `${n}香`)).join('、')}`);

  const tx = Object.keys(t.texture).slice(0, 3);

  if (tx.length > 0) bits.push(`口感${tx.join('、')}`);

  bits.push(t.tempWord);

  return `${bits.join('；')}。`;
}

// ── 7. 一道菜 / 一样东西 ──────────────────────────────────────────────────
/**
 * 一样东西（食材、点心、现成的菜名）尝一口。uses 给了就按用料合成（cook 的时候），没给就按记下的菜 / 菜谱 / 档案。
 * 返回 { taste: TASTE, parts[{name, grams, source, like}], unknown[]（要联网查的名字）}。
 */
export function tasteDish(root, name, { uses = null, how = '', tempC = null, drink = false, grams = null } = {}) {
  const parts = [];
  const unknown = [];
  let h = how;
  const add = (n, g, depth = 0) => {
    const r = resolveFood(root, n);

    // 认不得的合起来的名字（「司康配凝脂奶油和果酱」「番茄牛腩」）：名字里认得的几样都算上，各按常见的量
    if (r.source === 'guess' && depth === 0) {
      const found = namesInside(normName(n));

      if (found.length >= 2) {
        const def = found.map((x) => (ALIASES.has(x) ? BUILTIN.get(ALIASES.get(x)).g : RECIPES.get(x).uses.reduce((a, u) => a + u.grams, 0) / 3));
        const total = def.reduce((a, b) => a + b, 0);

        for (const [i, x] of found.entries()) add(x, g ? (g * def[i]) / total : def[i], depth + 1);

        unknown.push(normName(n));

        return;
      }
    }

    if (r.recipe && depth < 2) {
      const total = r.recipe.uses.reduce((a, u) => a + u.grams, 0);
      const scale = g ? g / total : 1;

      if (depth === 0 || !h) h = `${h || ''} ${r.recipe.how}`.trim();

      for (const u of r.recipe.uses) add(u.name, u.grams * scale, depth + 1);

      if (r.source === 'guess') unknown.push(normName(n));

      return;
    }

    const prof = r.prof || blank(normName(n));
    parts.push({ name: normName(n) || prof.name, grams: g ?? prof.g, prof, source: r.source, like: r.like || '' });

    if (r.source === 'guess') unknown.push(normName(n));
  };

  if (Array.isArray(uses) && uses.length > 0) {
    for (const u of uses.slice(0, 40)) {
      const n = clip(u?.name, 40);

      if (!n) continue;

      const r = resolveFood(root, n);
      add(n, gramsOf(root, n, u?.qty, u?.unit, r.prof));
    }
  } else add(name, grams);

  if (parts.length === 0) return null;

  const isDrink = drink || parts.every((p) => p.prof.liq);
  const taste = mix(parts, { how: h, tempC, drink: isDrink });

  if (parts.length === 1) taste.sentence = sentenceOf({ ...taste, from: {} }); // 2026-11-21：只有一样时不说「酸是咕噜肉来的」

  return { taste, parts: parts.map((p) => ({ name: p.name, grams: Math.round(p.grams * 10) / 10, source: p.source, ...(p.like ? { like: p.like } : {}) })), unknown: [...new Set(unknown)].filter(Boolean), how: h };
}

/** 刚吃完甜的再喝茶：甜味受体累了，下一口的甜淡一些，苦和涩更显（感官适应）。 */
export function afterTaste(next, prev) {
  if (!next || !prev) return next;

  const t = { ...next.taste };
  const ps = prev.taste.sweet || 0;
  t.sweet = r1(t.sweet * (1 - 0.15 * (ps / 10)));
  t.bitter = r1(Math.min(10, t.bitter * (1 + 0.15 * (ps / 10))));
  t.astringent = r1(Math.min(10, t.astringent * (1 + 0.1 * (ps / 10))));
  t.sour = r1(Math.min(10, t.sour * (1 + 0.1 * (ps / 10))));
  const out = { ...next, taste: t, notes: [...(next.notes || []), ps >= 3 ? '刚吃过甜的，这一口的苦涩显得更明显' : ''].filter(Boolean) };
  out.sentence = sentenceOf(out);

  return out;
}

// ── 8. 记下来（影子） ────────────────────────────────────────────────────
/*
 * TASTE_ROW（尝过-<who>.jsonl 一行，字段定下来，以后消化 / 激素按这个读；以后只加字段不改名）：
 *   v, at（本机毫秒）, day（北京日期）, who, kind: cook-taste | eat | tea, what（吃的是什么）, shadow: true
 *   taste{sweet,sour,bitter,salty,umami,spicy,numb,astringent,cool}（0–10，相互作用和温度都算过）
 *   aroma{total, notes{香名: 0–10}}, texture{口感: 0–10}, tempC, tempWord, fat（油脂占比）, casein, mass（克）
 *   nutrients{carb_g, protein_g, fat_g}（粗估，只算认得的用料；消化 / 血糖以后接）
 *   intensity（整体浓淡）, notes[]（相互作用的事实）, from{味: 主要来自哪样}, sentence（一句「尝到的」）
 *   parts[{name, grams, source: builtin|recipe|web|guess, like?}], unknown[]（排队联网查的）, mood{v, top}|null（当时的心情）
 *   tea 的那行另有 sips[{what, sentence, taste}]（茶和每样点心分开尝，后一口受前一口影响）
 */
function appendRow(root, who, row) {
  const f = tastingFile(root, who);
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.appendFileSync(f, `${JSON.stringify(row)}\n`);

  try {
    if (fs.statSync(f).size > 1.5 * 1024 * 1024) {
      const lines = fs.readFileSync(f, 'utf8').trim().split('\n');
      fs.writeFileSync(f, `${lines.slice(-MAX_LOG_LINES).join('\n')}\n`);
    }
  } catch { /* 修剪不了不要紧 */ }
}

/** 个人口味：吃过几次、第一次 / 最近一次、当时的心情、吃到过多少甜多少辣（累计）。只记不判，喜不喜欢以后从这里长。 */
function notePalate(root, who, what, row, mood) {
  const f = palateFile(root, who);
  const p = readJson(f, { v: 1, foods: {}, dims: {} });
  const key = normName(what);
  const food = p.foods[key] || { times: 0, firstAt: row.at, moods: [] };
  food.times += 1;
  food.lastAt = row.at;
  food.lastKind = row.kind;
  food.lastTaste = row.taste;

  if (mood) food.moods = [...food.moods, { at: row.at, v: mood.v, top: mood.top || '' }].slice(-8);

  p.foods[key] = food;

  for (const k of TASTES) {
    const d = p.dims[k] || { exposure: 0, times: 0 };

    if (row.taste[k] >= 1.5) { d.exposure = r1(d.exposure + row.taste[k]); d.times += 1; }

    p.dims[k] = d;
  }

  const names = Object.keys(p.foods);

  if (names.length > 300) for (const n of names.sort((a, b) => p.foods[a].lastAt - p.foods[b].lastAt).slice(0, names.length - 300)) delete p.foods[n];

  writeJson(f, p);
}

function defaultMood(root, who) {
  return import('./mood.js').then(async (M) => {
    // 2026-11-27 两人都是自己记的心情；2026-12-16 白珑的在 sanmei/home/脑子/最近/心情.json（她不在 brains.json 里）
    const moodFile = who === 'sanmei' ? path.join(brainDirOf(root, who), '最近', '心情.json') : (await import('./brains.js')).brainOf(who === 'sister' ? 'sister' : 'whale').mood;

    const stateDir = who === 'sanmei' || who === 'sister' ? stateDirOf(root, who) : path.join(root, 'state');

    return M.moodSnapshot(M.readMoodWithPush(moodFile, M.moodPushFile(stateDir, who), Date.now()));
  }).catch(() => null);
}

function cookedBook(root) { return readJson(cookedFile(root), { v: 1, dishes: {} }); }

/** 2026-11-21 灶上在做的那道什么时候好（本机时间；厨房.json 的 cooking，kitchen.js 写的）。没有就 null。 */
function readyHostOf(root, who, dish) {
  try {
    const k = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '厨房.json'), 'utf8'));
    const c = (Array.isArray(k?.cooking) ? k.cooking : []).filter((x) => x?.dish?.by === who && x.dish.name === dish).at(-1);

    return Number(c?.readyHost) || null;
  } catch { return null; }
}

/** 2026-11-26 老大「接着落地」舌头营养：厨房里这道菜一共做了几份（还在做的、已经摆上的；找不到就 null）。 */
function portionsOf(root, who, dish) {
  try {
    const k = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', '厨房.json'), 'utf8'));
    const c = (Array.isArray(k?.cooking) ? k.cooking : []).filter((x) => x?.dish?.by === who && x.dish.name === dish).at(-1)?.dish;
    const d = c || (Array.isArray(k?.dishes) ? k.dishes : []).filter((x) => x?.by === who && x.name === dish).at(-1);
    const n = Number(d?.portions);

    return n > 0 ? n : null;
  } catch { return null; }
}

function rememberCooked(root, who, dish, uses, how, at) {
  const b = cookedBook(root);
  b.dishes[normName(dish)] = { by: who, at, how: clip(how, 200), portions: portionsOf(root, who, dish), uses: (uses || []).slice(0, 40).map((u) => ({ name: clip(u?.name, 40), qty: u?.qty ?? null, unit: clip(u?.unit, 6) })) };
  const names = Object.keys(b.dishes);

  if (names.length > 120) for (const n of names.sort((x, y) => b.dishes[x].at - b.dishes[y].at).slice(0, names.length - 120)) delete b.dishes[n];

  writeJson(cookedFile(root), b);
}

function markHeated(root, name, at) {
  const b = cookedBook(root);
  const key = normName(name);
  const hit = b.dishes[key] ? key : Object.keys(b.dishes).find((n) => n.includes(key) || key.includes(n));

  if (hit) { b.dishes[hit].heatedAt = at; writeJson(cookedFile(root), b); }
}

/** 做好放着的菜，到吃的时候凉到多少度：从下锅温度往室温 22 度走，半衰 15 分钟；热过就从 65 度重新算。 */
export function servedTemp(rec, at) {
  if (!rec) return null;

  const hot = rec.heatedAt && rec.heatedAt > rec.at ? { t0: 65, from: rec.heatedAt } : { t0: methodsOf(rec.how).map((m) => m.temp).findLast((t) => t != null) ?? 70, from: rec.at };
  const mins = Math.max(0, (at - hot.from) / 60e3);

  return 22 + (hot.t0 - 22) * 0.5 ** (mins / 15);
}

/**
 * kitchen 动作发生以后，舌头自己尝（两边工具进程调；不等它、不抛错、不改给她的话）。
 * args 是她调 kitchen 的参数，resultText 是厨房回给她的那句（吃没吃成看它）。
 * deps：now、search（联网，测试注入）、mood（(root, who) => {v, top}）、online（false 就不联网，测试用）。
 * 返回写下的那行（测试用），没尝就是 null。
 */
export async function tasteKitchen(root, who, args = {}, resultText = '', deps = {}) {
  try {
    if (!isMovedIn(who)) return null; // 2026-12-16 住户表：白珑也尝（她那边的工具进程要调这里才算接上）

    const a = args || {};
    const now = deps.now ?? Date.now();
    const said = String(resultText || '');
    let row = null;

    if (a.action === 'heat') { markHeated(root, a.name || a.dish || a.text, now);

 return null; }

    switch (a.action) {
    case 'cook': {
      const dish = clip(a.dish || a.name, 40);

      if (!dish) return null;

      rememberCooked(root, who, dish, a.uses, a.how || a.text, readyHostOf(root, who, dish) ?? now); // 2026-11-21 做菜要花时间：按做好的时候算出锅温度
      const r = tasteDish(root, dish, { uses: Array.isArray(a.uses) && a.uses.length > 0 ? a.uses : null, how: `${a.how || a.text || ''} ${dish}` });

      if (r) row = { kind: 'cook-taste', what: dish, ...r };
    
    break;
    }

    case 'eat': {
      const what = clip(a.dish || a.name, 40);

      if (!what || /^长桌上没有|^今天没有留给你|单位|还没摆上桌|现在吃不上/.test(said)) return null;

      const rec = cookedBook(root).dishes[normName(what)];
      const portion = Number(a.qty) > 0 ? gramsOf(root, what, a.qty, a.unit, resolveFood(root, what).prof) : null;
      const r = rec?.uses?.length
        ? tasteDish(root, what, { uses: rec.uses, how: `${rec.how || ''} ${what}`, tempC: servedTemp(rec, now) })
        : tasteDish(root, what, { how: rec?.how || what, grams: portion, tempC: rec ? servedTemp(rec, now) : null });

      if (r) row = { kind: 'eat', what, ...r, ...(rec?.uses?.length && Number(rec.portions) > 1 ? { share: Math.round(1000 / Number(rec.portions)) / 1000 } : {}) }; // 2026-11-26：一锅几份，她吃的是其中一份
    
    break;
    }

    // 2026-12-11 姐姐信里说：drink 喝了一杯祁门，回来只说「喝了一杯祁门红茶」，嘴里什么味都没有，她没法先尝再开口。
    // 喝茶、喝汤、喝做好的饮品也尝一口（白水不算味道，不说）。做过的按做的时候的用料和温度算，茶按泡的算。
    case 'drink': {
      const what = clip(a.name, 20);

      if (!what || /^[温凉热冰白开直饮]*水$/.test(what)) return null;

      const rec = cookedBook(root).dishes[normName(what)];
      const r = rec?.uses?.length
        ? tasteDish(root, what, { uses: rec.uses, how: `${rec.how || ''} ${what}`, tempC: servedTemp(rec, now), drink: true })
        : tasteDish(root, what, { how: /茶/.test(what) ? '泡' : rec?.how || what, tempC: rec ? servedTemp(rec, now) : null, drink: true });

      if (r) row = { kind: 'drink', what, ...r };

      break;
    }

    case 'tea': {
      const teaName = clip(a.tea, 40);
      const treats = (Array.isArray(a.treats) ? a.treats : a.treats ? [a.treats] : []).map((t) => clip(typeof t === 'object' ? t?.name : String(t).replace(/^[上顶中下底]层?\s*[:：]/, ''), 40)).filter(Boolean).slice(0, 8);
      const sips = [];
      let prev = null;
      const unknown = [];
      const teaCup = teaName ? tasteDish(root, teaName, { how: '泡', drink: true }) : null;

      if (teaCup) { sips.push({ what: teaName, ...teaCup }); unknown.push(...teaCup.unknown); }

      for (const t of treats) {
        const rec = cookedBook(root).dishes[normName(t)];
        const r = tasteDish(root, t, { how: rec?.how || '', tempC: rec ? servedTemp(rec, now) : 22 });

        if (!r) continue;

        sips.push({ what: t, ...r });
        unknown.push(...r.unknown);
        prev = r.taste;
      }

      if (teaCup && prev) sips.push({ what: `${teaName}（吃过点心再喝）`, ...teaCup, taste: afterTaste(teaCup.taste, prev) });
      if (sips.length === 0) return null;

      const main = sips[0];
      row = {
        kind: 'tea', what: [teaName, ...treats].filter(Boolean).join('、'), taste: main.taste, parts: main.parts, unknown: [...new Set(unknown)],
        sips: sips.map((s) => ({ what: s.what, sentence: s.taste.sentence, taste: s.taste.taste, aroma: s.taste.aroma, tempC: s.taste.tempC }))
      };
    
    break;
    }

    default: { return null;
    }
    }

    if (!row?.taste) return null;

    const mood = deps.mood ? await deps.mood(root, who) : await defaultMood(root, who);
    const t = row.taste;
    // 2026-11-06：now 是本机钟，day 按北京真实日子（src/bj-time.js 扣偏差）
    const full = {
      v: TONGUE_VERSION, at: now, day: bjDay(now), who, kind: row.kind, what: row.what, shadow: !TONGUE_LIVE,
      taste: t.taste, aroma: t.aroma, texture: t.texture, tempC: t.tempC, tempWord: t.tempWord, fat: t.fat, casein: t.casein, mass: t.mass,
      nutrients: t.nutrients, intensity: t.intensity, notes: t.notes, from: t.from, methods: t.methods, sentence: t.sentence,
      parts: row.parts, unknown: row.unknown, mood: mood || null, ...(row.sips ? { sips: row.sips } : {})
    };

    appendRow(root, who, full);
    notePalate(root, who, row.what, full, mood);

    // 认不得的排队联网查一次（不等；下次再尝就用查到的）
    if (deps.online !== false) for (const n of full.unknown.slice(0, 4)) lookupOnline(root, n, { search: deps.search, now }).catch(() => { /* 查不到下次再说 */ });

    return full;
  } catch {
    return null;
  }
}

// ── 9. 给控制台和以后的器官读 ────────────────────────────────────────────
/**
 * 2026-11-21：尝到的那一行 → 接在厨房回话后面的一句（影子关着或没尝到就 ''）。
 * 尝味道（cook）是做的时候尝一口，吃（eat）是吃到嘴里，茶是一口一口分开说。只说尝到的，不说好不好吃。
 */
export function tastedLine(row) {
  if (!TONGUE_LIVE || !row) return '';

  if (row.kind === 'tea' && Array.isArray(row.sips) && row.sips.length) return `
嘴里尝到：${row.sips.slice(0, 5).map((x) => `${x.what}——${x.sentence}`).join(' ')}`;

  if (!row.sentence) return '';

  return `
${row.kind === 'cook-taste' ? '做的时候尝了一口' : '嘴里尝到'}：${row.sentence}`;
}

export function readTastings(root, who, n = 20) {
  try {
    const lines = fs.readFileSync(tastingFile(root, who), 'utf8').trim().split('\n').filter(Boolean);

    return lines.slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean).reverse();
  } catch { return []; }
}

export function readPalate(root, who) { return readJson(palateFile(root, who), null); }

/** 控制台「舌头」块：最近尝过的几口 + 个人口味（吃得最多的几样）+ 网上查过的档案条数。 */
export function tongueOrgan(root, who, { n = 12 } = {}) {
  const rows = readTastings(root, who, n);
  const pal = readPalate(root, who);
  const cache = readJson(cacheFile(root), { items: {} }).items || {};

  if (rows.length === 0 && !pal) return { ok: false, missing: true, reason: '还没有数据（刚接上，重启后开始记）' };

  const foods = Object.entries(pal?.foods || {}).sort((a, b) => b[1].times - a[1].times).slice(0, 10)
    .map(([name, f]) => ({ name, times: f.times, lastAt: f.lastAt, moods: (f.moods || []).map((m) => m.v) }));

  return {
    ok: true, shadow: true,
    recent: rows.map((r) => ({ at: r.at, kind: r.kind, what: r.what, sentence: r.sentence, taste: r.taste, aroma: r.aroma?.notes || {}, texture: r.texture, tempC: r.tempC, notes: r.notes, sips: (r.sips || []).map((s) => ({ what: s.what, sentence: s.sentence })), unknown: r.unknown, mood: r.mood })),
    palate: { foods, dims: pal?.dims || {} },
    looked: Object.values(cache).filter((c) => c.source === 'web').length,
    lookedEmpty: Object.values(cache).filter((c) => c.source !== 'web').length
  };
}
