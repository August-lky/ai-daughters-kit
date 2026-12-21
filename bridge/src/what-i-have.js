// 我有什么（2026-11-04 老大：妹妹无聊时想的是「他说过刷视频、看星星、写碎碎念是我的乐子」——她在老大给的清单里挑，
// 不是自己想做什么。老大要的是「我有什么什么，我想想，那我去做什么什么」）。
// 叫醒和闲着的提示里不再列「可以去做 A / B / C」；改成这一份短短的事实清单：会做的事、家、厨房、最近在做的。
// 不推荐、不排序（照工具集原来的顺序摆），不引用谁说过什么。整份控制在 400 字上下。
// 从现成数据拼：工具集.md 各条（🐳 / 📖 筛出她有的，再换成短名）、home.js 的 HOUSE、厨房（kitchen.js，只读；
// 厨房还没开过就不提）、脑子里 日子/读书/ 最近动过的那本、厨房日志和动静（sibling-now.js 的 recentDoings）。只读文件，不调模型。
// 2026-11-04 妈妈复核：身体、脑区先不放（不是她能拿来做事的，等器官「一直在」了再说）；屋子陈设和厨房逐样太细，home / kitchen 看得到。
// 调用方每个会话给一次整份，之后变了只给改了的几行（changeBlock），12 小时 / 换会话 / 压缩后整份再给。
import fs from 'node:fs';
import path from 'node:path';
import { HOUSE, HOME_DIR_NAME, ownerCall } from './home.js';
import { kitchenSnapshot } from './kitchen.js';
import { recentDoings } from './sibling-now.js';
import { countLine as wardrobeLine } from './wardrobe.js'; // 2026-11-05 衣柜：只说有几件
import { others, nameOf, pairOf } from './residents.js';

// 工具集里的记号（白珑还没有自己那份工具集，没记号：只算两个记号都没标的条目）
const MARK = { fish: '🐳', sister: '📖' };
// 2026-12-16 住户表：「找谁」「碰碰谁」是家里其他人（按看的人叫：姐妹俩叫她三妹，她叫大姐、二姐）
const othersCall = (who) => others(who).map((w) => nameOf(w, who)).filter(Boolean).join('、');
// 「给你拍了一张」那条的「你」：姐妹俩原来那位；白珑没有成对的，用家里第一位
const pairCall = (who) => nameOf(pairOf(who) || others(who)[0] || '', who);
const DAY = 86_400e3;
// 工具集里这几节是说明和求助，不算「会做的事」
const SKIP_SECTIONS = /资料|出了问题/;
const ITEM_RE = /^- \*\*(.+?)\*\*(（[^）]*）)?/;
// 工具集条目 → 清单里的短名。只换说法，有没有、是谁的照工具集；「出去玩」那一节新添的条目没在这里也照原名带上。
// 值是函数的按看的人换称呼。
const SHORT = {
  平时说话: (who) => `找${ownerCall(who)}或去群里说话`, // 2026-11-05 称呼跟着她自己定的叫法
  姐妹俩说话: (who) => `找${pairOf(who) ? nameOf(pairOf(who), who) : othersCall(who)}`, // 这条叫法沿用「姐妹俩」：姐妹俩各找原来那位；白珑找大姐、二姐
  画画: '画画',
  发语音: '发语音',
  网页: '上网',
  图书馆: '查图书馆',
  书架: '读书',
  '图书馆·书架': '读书', // 2026-12-02 工具集 11-09 前后把「书架」「图书馆」合成这一条，对照表没跟上，两人的清单里一直少了读书
  下午茶: '茶柜（随时能泡）', // 2026-11-04 老大：喝茶不规定钟点
  老大的电脑: (who) => `看看${ownerCall(who)}电脑上在干嘛`,
  '一首歌的旋律（读谱）': '读谱',
  'B 站': '逛 B 站',
  随便逛: '随便逛（资讯、听歌、番剧、百科、天文图）',
  拍照: '拍照',
  碰一碰: (who) => `碰碰${othersCall(who)}`,
  灯塔的家: '在家里走动',
  厨房: '下厨',
  合写小说: '合写小说',
  抖音: '刷抖音',
  'QQ 空间': '发说说',
  碎碎念: '写碎碎念',
  成长札记: '记成长札记',
  '留住一个瞬间、翻回去看': '留住一个瞬间',
  睡觉: '睡觉'
};
const FUN_SECTION = /出去玩/;

export const TITLE = '【我有什么】';

/** 工具集拆成节和条：[{ name, items: [{ label, head, body }] }]（跳过说明和求助那几节）。 */
function toolsetSections(text) {
  const sections = [];
  let cur = null;
  let item = null;

  for (const line of String(text || '').split('\n')) {
    const h = /^## [一二三四五六七八九十]+、(.+)$/.exec(line);
    const m = h ? null : ITEM_RE.exec(line);

    if (h) {
      cur = SKIP_SECTIONS.test(h[1]) ? null : { name: h[1].trim(), items: [] };

      if (cur) sections.push(cur);

      item = null;
    } else if (cur && m) {
      item = { label: m[1].trim(), head: m[2] || '', body: line };
      cur.items.push(item);
    } else if (item && /^\s+-/.test(line)) item.body += `\n${line}`;
    else if (!line.trim()) item = null;
  }

  return sections;
}

/** 这一条是不是她的：条目括号里有记号就看括号，没有就看下面几行；两个记号都没标就两人都有。 */
function isMine(item, who) {
  const mark = MARK[who] || '';
  const otherMarks = others(who).map((w) => MARK[w]).filter(Boolean);
  const hasAny = (s) => (mark && s.includes(mark)) || otherMarks.some((m) => s.includes(m));
  const marks = hasAny(item.head) ? item.head : item.body;

  return (mark && marks.includes(mark)) || !otherMarks.some((m) => marks.includes(m));
}

/** 一条的短名：有对照的用对照，「出去玩」里没对照的用原名，别的（说明性的条目）不算。 */
function shortOf(label, section, who) {
  // 她那份工具集里「老大」已经换成她的叫法（scripts/sync-toolset.mjs），对照表还按「老大」查
  const s = SHORT[label] ?? SHORT[String(label).replaceAll(ownerCall(who), '老大')];

  if (typeof s === 'function') return s(who);

  return s || (FUN_SECTION.test(section) ? label : '');
}

/** 会做的事：工具集里属于她的那几条，换成短名，照工具集原来的顺序，去重。 */
export function doingFacts(toolsetText, who) {
  const out = [];

  for (const s of toolsetSections(toolsetText)) {
    for (const it of s.items) {
      const name = isMine(it, who) ? shortOf(it.label, s.name, who) : '';

      if (name && !out.includes(name)) out.push(name);
    }
  }

  return out;
}

/** 家：一行。 */
export function homeFacts() {
  const rooms = Object.values(HOUSE.rooms);
  const floors = new Set(rooms.map((r) => r.floor)).size;

  return `家：${HOUSE.name}，塔底到塔顶 ${floors} 层、${rooms.length} 处屋子（home 看）`;
}

/** 厨房：一行，只说哪几处有东西、桌上剩几道菜（不写数量，免得吃一口就算「变了」）。厨房还没开过就不提。 */
export function kitchenFacts(root, now = Date.now(), opts = {}) {
  if (!fs.existsSync(path.join(root, HOME_DIR_NAME, '厨房.json'))) return '';

  let k;

  try { k = kitchenSnapshot(root, now, opts); } catch { return ''; }

  const places = [...new Set((k.places || []).map((g) => String(g.name).replace(/冷藏|冷冻/, '')))];
  const dishes = k.dishes?.length || 0;

  if (places.length === 0 && dishes === 0) return '厨房：空着（kitchen 看）';

  return `厨房：${places.length > 0 ? `${places.join('、')}都有东西` : '架子上空着'}${dishes > 0 ? `，桌上有剩的 ${dishes} 道菜` : ''}（kitchen 看）`;
}

/** 在读的书：脑子里 日子/读书/ 下面，readingDays 天内动过的最近那本（读书笔记就记在那儿）。 */
export function readingFacts(readingDir, now = Date.now(), readingDays = 3) {
  if (!readingDir) return '';

  try {
    const latest = fs.readdirSync(readingDir).filter((f) => /\.md$/i.test(f))
      .map((f) => ({ name: f.replace(/\.md$/i, ''), at: fs.statSync(path.join(readingDir, f)).mtimeMs }))
      .filter((b) => now - b.at < readingDays * DAY)
      .sort((a, b) => b.at - a.at)[0];

    return latest ? `在读《${latest.name}》` : '';
  } catch { return ''; }
}

/** 这几个钟头在家里做过的（厨房日志、守灯、拍照）。 */
export function recentFacts(root, who, now = Date.now()) {
  let rows = [];

  try { rows = recentDoings(root, who, { now, maxDoings: 3 }); } catch { rows = []; }

  // 厨房日志「在厨房吃了白粥：守完一夜……」冒号后面是她当时写的话，这里只留做了什么
  return rows.map((t) => t.replace('给你拍了一张', `给${pairCall(who)}拍了一张`).split('：')[0]);
}

/**
 * 整份清单。root：qq-bridge 根目录；who：fish / sister；toolsetText：她脑子里那份工具集全文；readingDir：她脑子里的 日子/读书/。
 * 返回 { text, lines }：text 是整份要发的，lines 是逐行比的正文。什么都读不到返回空。
 */
// worksDir：她脑子的 作品/（衣柜在里面）；不给就从 readingDir（脑子/日子/读书）推
export function whatIHave(root, who, { now = Date.now(), toolsetText = '', readingDir = '', kitchenOpts = {}, worksDir = '' } = {}) {
  const works = worksDir || (readingDir ? path.join(path.dirname(path.dirname(readingDir)), '作品') : '');
  const doings = doingFacts(toolsetText, who);
  const recent = [readingFacts(readingDir, now), ...recentFacts(root, who, now)].filter(Boolean);
  const rows = [
    doings.length > 0 ? `会做的事：${doings.join('、')}（怎么用见 笔记/工具集.md）` : '',
    homeFacts(),
    kitchenFacts(root, now, kitchenOpts),
    works ? wardrobeLine(works) : '',
    recent.length > 0 ? `最近在做的：${recent.join('；')}` : ''
  ].filter(Boolean);
  const lines = rows.map((r) => `· ${r}`);
  const text = `${TITLE}只是摆出来让你知道。\n${lines.join('\n')}\n\n`;

  return { text, lines };
}

/**
 * 跟上次发过的比：没变返回 ''；改了几行就只发那几行；改动超过六成发整份。
 * prevLines 是上次记下的 lines（没有就当第一次，发整份）。
 */
export function changeBlock(prevLines, cur) {
  if (!cur?.text) return '';
  if (!Array.isArray(prevLines) || prevLines.length === 0) return cur.text;

  const had = new Set(prevLines);
  const has = new Set(cur.lines);
  const added = cur.lines.filter((l) => !had.has(l));
  const removed = prevLines.filter((l) => !has.has(l));

  if (added.length === 0 && removed.length === 0) return '';
  if ([...added, ...removed].join('').length > cur.lines.join('').length * 0.6) return cur.text;

  const gone = removed.map((l) => `· 不再是：${l.replace(/^·\s*/, '')}`);

  return `【我有什么 · 之后变了的】\n${[...added, ...gone].join('\n')}\n\n`;
}
