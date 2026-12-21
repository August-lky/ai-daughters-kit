// 做法本（2026-12-03 老大同意）：她们自己记「这件事下次怎么做」——什么时候用、步骤、踩过的坑。姐妹俩同一套，内容全是她们自己写的。
// 一条一个文件：<脑子>/笔记/做法/<标题>.md。醒来只带标题清单（最近 14 天用过的，最多 15 条，按最近用过排），全文用 howto_view 翻。
// 30 天没碰的挪进 笔记/做法/收起来/，只挪不删；howto_view 照样翻得到，翻了就挪回来。
// 「用过」= 写、改、翻；记在 state/howto-used-<who>.json（不放脑子里，免得记忆索引把它当本子）。文件被手改过也算（看修改时间）。
// 由 src/self-book.js 的 my_notebook 工具调用（howto_add / howto_view / howto_patch），醒来那行也由 selfBookWakeLine 一起带。
import fs from 'node:fs';
import path from 'node:path';
import { RESIDENTS, isResident } from './residents.js';

export const HOWTO_LIMITS = Object.freeze({ title: 30, when: 200, steps: 2000, pitfalls: 1000, old: 2000, new: 2000, max: 200 });
export const HOWTO_WAKE_MAX = 15;
const DAY = 86_400e3, FRESH_DAYS = 14, STOW_DAYS = 30, STOW = '收起来';

// 2026-12-16 住户表：各人的脑子目录（白珑在 sanmei/home/脑子）；不认识的照老样子当姐姐
const brainOfWho = (who) => (isResident(who) ? RESIDENTS[who].brainDir.split('/') : ['sister', 'home', '脑子']);

export const howtoDir = (root, who) => path.join(root, ...brainOfWho(who), '笔记', '做法');
const stowDir = (root, who) => path.join(howtoDir(root, who), STOW);
const usedFile = (root, who) => path.join(root, 'state', `howto-used-${who}.json`);

const one = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);
const block = (s, n) => String(s ?? '').replaceAll('\r\n', '\n').replaceAll(/[\u0000-\u0008\v\f\u000E-\u001F\u007F]/g, '').trim().slice(0, n);

/** 标题当文件名：去掉文件名里不能有的字符和开头的点。 */
export function howtoTitle(s) {
  return one(s, HOWTO_LIMITS.title).replaceAll(/[\\/:*?"<>|]/g, '').replace(/^\.+/, '').trim();
}

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}

const readJson = (file, dflt) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return dflt; } };

const listIn = (dir) => { try { return fs.readdirSync(dir).filter((f) => f.endsWith('.md')).map((f) => f.slice(0, -3)); } catch { return []; } };

const mtime = (file) => { try { return fs.statSync(file).mtimeMs; } catch { return 0; } };

/** 所有条目：{ title, file, stowed, last }。last = 最近一次用过（记录和文件修改时间取晚的）。 */
export function howtoEntries(root, who) {
  const used = readJson(usedFile(root, who), {}), out = [];

  for (const [dir, stowed] of [[howtoDir(root, who), false], [stowDir(root, who), true]]) {
    for (const title of listIn(dir)) {
      const file = path.join(dir, `${title}.md`);

      out.push({ title, file, stowed, last: Math.max(Number(used[title]) || 0, mtime(file)) });
    }
  }

  return out;
}

function markUsed(root, who, title, rnow) {
  const file = usedFile(root, who), used = readJson(file, {});

  used[title] = rnow;

  try { writeAtomic(file, JSON.stringify(used)); } catch { /* 记不下顶多早几天收起来 */ }
}

/** 30 天没碰的挪进 收起来/（只挪不删）。返回挪了几条。 */
export function stowOld(root, who, rnow) {
  let n = 0;

  for (const e of howtoEntries(root, who)) {
    if (e.stowed || rnow - e.last < STOW_DAYS * DAY) continue;

    const to = path.join(stowDir(root, who), `${e.title}.md`);

    try {
      fs.mkdirSync(path.dirname(to), { recursive: true });

      if (fs.existsSync(to)) continue; // 收起来里已有同名的就不动，免得盖掉

      fs.renameSync(e.file, to);
      n += 1;
    } catch { /* 挪不动下次再说 */ }
  }

  return n;
}

/** 按标题找：先找一模一样的，再找包含的（只有一条包含才算）。 */
function findEntry(root, who, raw) {
  const want = howtoTitle(raw), all = howtoEntries(root, who);

  if (!want) return { all };

  const exact = all.find((e) => e.title === want);

  if (exact) return { hit: exact, all };

  const near = all.filter((e) => e.title.includes(want) || want.includes(e.title));

  return near.length === 1 ? { hit: near[0], all } : { all, near };
}

function bring(root, who, e) {
  if (!e.stowed) return e.file;

  const to = path.join(howtoDir(root, who), `${e.title}.md`);

  fs.renameSync(e.file, to);

  return to;
}

const page = (t, a) => {
  const parts = [`# ${t}`, ''];

  if (a.when) parts.push(`什么时候用：${a.when}`, '');

  parts.push('步骤：', a.steps, '');

  if (a.pitfalls) parts.push('踩过的坑：', a.pitfalls, '');

  return `${parts.join('\n')}`;
};

export const HOWTO_ACTIONS = Object.freeze({
  howto_add(root, who, a, rnow) {
    const title = howtoTitle(a.title), steps = block(a.steps, HOWTO_LIMITS.steps);

    if (!title) throw new Error('title 写这条做法叫什么（短一点，比如「煎蛋不粘锅」）。');
    if (!steps) throw new Error('steps 写怎么做。');

    const { all } = findEntry(root, who, title);

    if (all.some((e) => e.title === title)) throw new Error(`已经有「${title}」了，要改用 howto_patch（old 填原来的字，new 填新的）。`);
    if (all.filter((e) => !e.stowed).length >= HOWTO_LIMITS.max) throw new Error(`做法本最多 ${HOWTO_LIMITS.max} 条。`);

    writeAtomic(path.join(howtoDir(root, who), `${title}.md`), page(title, { when: one(a.when, HOWTO_LIMITS.when), steps, pitfalls: block(a.pitfalls, HOWTO_LIMITS.pitfalls) }));
    markUsed(root, who, title, rnow);

    return `记进做法本了：「${title}」。`;
  },
  howto_view(root, who, a, rnow) {
    stowOld(root, who, rnow);

    if (!howtoTitle(a.title)) {
      const all = howtoEntries(root, who), on = all.filter((e) => !e.stowed).sort((x, y) => y.last - x.last), off = all.filter((e) => e.stowed);

      if (all.length === 0) return '做法本还空着。';

      const stowed = off.length > 0 ? `\n收起来的 ${off.length} 条：${off.map((e) => e.title).join('、')}` : '';

      return `做法本 ${on.length} 条：${on.map((e) => e.title).join('、') || '（没有）'}${stowed}\n（title 填标题看全文）`;
    }

    const { hit, near } = findEntry(root, who, a.title);

    if (!hit) throw new Error(near?.length > 1 ? `有好几条像：${near.map((e) => e.title).join('、')}，title 写全一点。` : '没找到这条（不填 title 看全部标题）。');

    const file = bring(root, who, hit);

    markUsed(root, who, hit.title, rnow);

    return `${hit.stowed ? '（从收起来里拿回来了）\n' : ''}${fs.readFileSync(file, 'utf8').trim()}`;
  },
  howto_patch(root, who, a, rnow) {
    const { hit, near } = findEntry(root, who, a.title);

    if (!hit) throw new Error(near?.length > 1 ? `有好几条像：${near.map((e) => e.title).join('、')}，title 写全一点。` : '没找到这条，新的用 howto_add。');

    const old = block(a.old, HOWTO_LIMITS.old), neu = block(a.new, HOWTO_LIMITS.new);

    if (!old) throw new Error('old 填要换掉的原文（先 howto_view 看一眼），new 填换成什么；new 不填就是删掉这段。');

    const file = bring(root, who, hit), text = fs.readFileSync(file, 'utf8').replaceAll('\r\n', '\n'), at = text.indexOf(old);

    if (at === -1) throw new Error('原文里没找到 old 那段，先 howto_view 看一眼再抄。');
    if (text.includes(old, at + old.length)) throw new Error('old 那段出现了不止一次，多抄几个字让它只对上一处。');

    writeAtomic(file, text.slice(0, at) + neu + text.slice(at + old.length));
    markUsed(root, who, hit.title, rnow);

    return `改好了：「${hit.title}」。`;
  },
});

/** 醒来带的标题清单：14 天内用过的，最多 15 条，按最近用过排。没有就空串。 */
export function howtoWakeLine(root, who, rnow) {
  stowOld(root, who, rnow);

  const fresh = howtoEntries(root, who).filter((e) => !e.stowed && rnow - e.last < FRESH_DAYS * DAY).sort((x, y) => y.last - x.last).slice(0, HOWTO_WAKE_MAX);

  return fresh.length > 0 ? `[你的做法本（要用哪条，my_notebook howto_view 翻全文）：${fresh.map((e) => e.title).join('；')}]` : '';
}

export function howtoCount(root, who) {
  const all = howtoEntries(root, who);

  return { on: all.filter((e) => !e.stowed).length, off: all.filter((e) => e.stowed).length };
}
