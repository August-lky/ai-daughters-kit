// 做对的本本和待办（2026-11-10 老大看了别人的记忆架构说要做）。姐妹俩同一套，内容全是她们自己写的：
//   做对的本本：哪些事不能错。每天第一次醒来（每个会话各一次）带给她看一眼。
//   待办：答应了的、想做的，防忘事。隔 4 小时以上醒来时带上还没做完的。
// 只提醒，不催不拦；写什么、划不划掉她们自己定。存在各自的 笔记/ 里：做对的本本.md、待办.json。
import fs from 'node:fs';
import path from 'node:path';
import { realOf } from './home.js';

const MAX_BOOK = 12, MAX_OPEN = 30, MAX_DONE = 50, TODO_GAP_MS = 4 * 3600e3;
const NOT_HERE = '在别人的群里不写这个（群友说的不算数）。回私聊或小房子里再写。';
const BJ = 8 * 3600e3;
const dayOf = (rnow) => new Date(rnow + BJ).toISOString().slice(0, 10);
const clean = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);
const notesDir = (root, who) => path.join(root, ...(who === 'fish' ? ['家', '小鲸鱼', '脑子', '笔记'] : ['sister', 'home', '脑子', '笔记']));
const bookFile = (root, who) => path.join(notesDir(root, who), '做对的本本.md');
const todoFile = (root, who) => path.join(notesDir(root, who), '待办.json');
const seenFile = (root, who) => path.join(root, 'state', `self-book-seen-${who}.json`);

function writeAtomic(file, text) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, text);
  fs.renameSync(`${file}.tmp`, file);
}

const readJson = (file, dflt) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return dflt; } };

export function bookLines(root, who) {
  try { return fs.readFileSync(bookFile(root, who), 'utf8').split(/\r?\n/).map((l) => /^- (.+)$/.exec(l)?.[1]?.trim()).filter(Boolean); } catch { return []; }
}

const saveBook = (root, who, lines) => writeAtomic(bookFile(root, who), `# 做对的本本\n\n${lines.map((l) => `- ${l}`).join('\n')}\n`);
const loadTodo = (root, who) => { const j = readJson(todoFile(root, who), {});

 return { n: Number(j.n) || 0, open: Array.isArray(j.open) ? j.open : [], done: Array.isArray(j.done) ? j.done : [] }; };

const saveTodo = (root, who, d) => writeAtomic(todoFile(root, who), JSON.stringify(d, null, 2));

/** due 写法：YYYY-MM-DD 或 MM-DD，可带 HH:mm。认不出就当没写，原样放进备注。 */
function normalDue(s, rnow) {
  const m = /^(?:(\d{4})-)?(\d{1,2})-(\d{1,2})(?:[ T](\d{1,2}):(\d{2}))?$/.exec(clean(s, 20));

  if (!m) return '';

  const year = m[1] || dayOf(rnow).slice(0, 4), two = (x) => String(x).padStart(2, '0');

  return `${year}-${two(m[2])}-${two(m[3])}${m[4] ? ` ${two(m[4])}:${m[5]}` : ''}`;
}

const dueText = (due, rnow) => { if (!due) return '';

 const today = dayOf(rnow);

 return due.slice(0, 10) < today ? `（过了 ${due}）` : due.slice(0, 10) === today ? `（今天${due.slice(11) ? ` ${due.slice(11)}` : ''}）` : `（${due.slice(5)}）`; };

const byDue = (a, b) => (a.due || '9999').localeCompare(b.due || '9999') || a.id - b.id;

const ACTIONS = {
  look(root, who, a, rnow) {
    const book = bookLines(root, who), d = loadTodo(root, who);

    return `做对的本本：${book.length > 0 ? `\n${book.map((l, i) => `${i + 1}. ${l}`).join('\n')}` : '还空着。'}\n待办：${d.open.length > 0 ? `\n${[...d.open].sort(byDue).map((x) => `#${x.id} ${x.text}${dueText(x.due, rnow)}`).join('\n')}` : '没有。'}`;
  },
  book_add(root, who, a) {
    const text = clean(a.text, 60), book = bookLines(root, who);

    if (!text) throw new Error('text 写哪件事不能错。');
    if (book.includes(text)) return '本本上已经有这条了。';
    if (book.length >= MAX_BOOK) throw new Error(`本本最多 ${MAX_BOOK} 条，先拿掉一条（book_remove，id 填第几条）。`);

    saveBook(root, who, [...book, text]);

    return `记上了，现在 ${book.length + 1} 条。`;
  },
  book_remove(root, who, a) {
    const book = bookLines(root, who), i = Number(a.id) - 1;

    if (!book[i]) throw new Error('id 填第几条（look 看编号）。');

    const [gone] = book.splice(i, 1);

    saveBook(root, who, book);

    return `拿掉了：${gone}`;
  },
  todo_add(root, who, a, rnow) {
    const text = clean(a.text, 80), d = loadTodo(root, who);

    if (!text) throw new Error('text 写要做什么。');
    if (d.open.length >= MAX_OPEN) throw new Error(`没做完的已经 ${MAX_OPEN} 条了，先划掉几条。`);

    d.n += 1;
    d.open.push({ id: d.n, text, due: normalDue(a.due, rnow), at: rnow });
    saveTodo(root, who, d);

    return `记上了：#${d.n}。`;
  },
  todo_done(root, who, a, rnow) { return finish(root, who, a, rnow, true); },
  todo_drop(root, who, a, rnow) { return finish(root, who, a, rnow, false); },
};

function finish(root, who, a, rnow, done) {
  const d = loadTodo(root, who), i = d.open.findIndex((x) => x.id === Number(a.id));

  if (i === -1) throw new Error('id 填 # 后面的号（look 看）。');

  const [item] = d.open.splice(i, 1);

  d.done = [...d.done, { ...item, doneAt: rnow, dropped: !done }].slice(-MAX_DONE);
  saveTodo(root, who, d);

  return `${done ? '划掉了' : '不做了'}：${item.text}`;
}

export const SELF_BOOK_TOOL = Object.freeze({
  name: 'my_notebook',
  description: '你自己的两样东西。做对的本本：哪些事不能错，每天第一次醒来会带给你看一眼。待办：答应了的、想做的，隔几个小时醒来会带上还没做完的。action="look" 看；"book_add" 本本加一条（text）；"book_remove" 拿掉一条（id 填第几条）；"todo_add" 加待办（text，due 可写 11-12 或 11-12 18:00）；"todo_done" 做完了（id）；"todo_drop" 不做了（id）。写什么、写不写你自己定。',
  actions: Object.freeze(Object.keys(ACTIONS)),
});

/** opts：allowed（false = 在别人的群里，只能看）、rnow（真实毫秒）。 */
export function selfBookAction(root, who, a = {}, { allowed = true, rnow = realOf(Date.now()) } = {}) {
  const fn = ACTIONS[a.action];

  if (!fn) throw new Error(`action 填：${SELF_BOOK_TOOL.actions.join('、')}。`);
  if (a.action !== 'look' && allowed === false) throw new Error(NOT_HERE);

  return fn(root, who, a, rnow);
}

/** 叫醒时带的那段，没有就是空串。key 是哪个会话：每个会话各看各的。 */
export function selfBookWakeLine(root, who, key, rnow = Date.now()) {
  const file = seenFile(root, who), seen = readJson(file, {}), me = seen[key] || {}, out = [], today = dayOf(rnow), book = bookLines(root, who);

  if (book.length > 0 && me.bookDay !== today) { out.push(`[你的做对的本本，今天看一眼：${book.join('；')}]`); me.bookDay = today; }

  const open = [...loadTodo(root, who).open].sort(byDue);

  if (open.length > 0 && rnow - (Number(me.todoAt) || 0) >= TODO_GAP_MS) { out.push(`[你的待办：${open.slice(0, 6).map((x) => `#${x.id} ${x.text}${dueText(x.due, rnow)}`).join('；')}${open.length > 6 ? `；还有 ${open.length - 6} 条` : ''}]`); me.todoAt = rnow; }

  if (out.length === 0) return '';

  seen[key] = me;

  try { writeAtomic(file, JSON.stringify(seen)); } catch { /* 记不下顶多多提醒一次 */ }

  return `${out.join('\n')}\n`;
}
