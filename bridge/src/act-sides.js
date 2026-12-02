// 手上的事出的岔子落到厨房（2026-11-21，physio/acts.js 算出来、physio/shadow.js 每分钟调）：
//   flaw  炒菜走神：灶上那道（或刚做好的）记上「有点糊」「偏咸」，看厨房、吃的时候都看得到；
//   break 洗碗摔了：厨房里的碗 / 盘子少一个，记一笔；
//   spill 汤汁、茶洒到衣服上：记一笔。
// 只读写 共享/家/厨房.json 和 厨房日志.jsonl，格式跟 kitchen.js 一样。绝不抛。

import fs from 'node:fs';
import path from 'node:path';

const HOME = path.join('共享', '家');
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function writeJson(f, v) {
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

const BREAK_RE = Object.freeze({ 碗: /碗/, 盘子: /[盘碟]/ });

/** 炒糊了 / 偏咸：记在那道菜上（灶上的或刚摆上桌的），已经记过的不重复。 */
function onFlaw(k, x) {
  const c = (k.cooking || []).find((e) => e.id === x.dishId);
  const d = c ? c.dish : (k.dishes || []).find((e) => e.id === x.dishId);

  if (!d || d.flaw) return null;

  d.flaw = String(x.flaw || '').slice(0, 10);

  return `做${d.name}的时候走神，${d.flaw}了`;
}

/** 摔了碗 / 盘子：厨房里那样少一个（茶具不算）。 */
function onBreak(k, x) {
  const re = BREAK_RE[x.what] || /碗/;
  const it = (k.items || []).find((e) => re.test(e.name) && Number(e.qty) > 0 && !/茶/.test(e.name));

  if (it) {
    it.qty = Number(it.qty) - 1;

    if (it.qty <= 0) k.items = k.items.filter((e) => e !== it);
  }

  const one = x.what === '盘子' ? '一个盘子' : '一只碗';

  return it ? `洗碗时摔了${one}（${it.name}少了一个）` : `洗碗时摔了${one}`;
}

/** 洒了：只记一笔。 */
const onSpill = (k, x) => (x.what ? `${x.what}的汤汁洒了点在衣服上` : '茶洒了点在衣服上');

const HANDLERS = Object.freeze({ flaw: onFlaw, break: onBreak, spill: onSpill });

/** 落一批。返回落下了几样（测试用）。 */
export function applyActSides(root, who, sides = []) {
  if (!Array.isArray(sides) || sides.length === 0) return 0;

  try {
    const f = path.join(root, HOME, '厨房.json');
    const k = readJson(f);

    if (!k || typeof k !== 'object') return 0;

    const logs = sides.map((x) => ({ x, text: HANDLERS[x?.type]?.(k, x) })).filter((l) => l.text).map(({ x, text }) => ({ at: x.at, who, kind: x.type, text }));

    if (logs.length === 0) return 0;

    writeJson(f, k);
    fs.appendFileSync(path.join(root, HOME, '厨房日志.jsonl'), logs.map((l) => `${JSON.stringify(l)}\n`).join(''));

    return logs.length;
  } catch { return 0; }
}
