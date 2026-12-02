// 此刻的我（2026-10-31 老大：「高层人格独立于会话之外，在会话上层更高级的位置，换会话也能保持人格统一」）。
//
// 妈妈的做法：不另起一个常驻的「总的她」去指挥各个会话（每句话多一层、它自己也会满会换），而是每晚睡前她们自己翻一页「此刻的我」：
// 最近在想什么、在意什么、对谁什么感觉、接下来想做什么。每个会话、换了会话、压缩过都带着这一页——统一感来自同一页，不来自某个不死的会话。
// 「我自己」（身份/）是她是谁，不常变；这一页是她这阵子怎么样，每晚翻一页，上一页收进 归档/此刻的我/。
// 两个女儿都用：妹妹在每次叫醒里带（没变不重发），姐姐在系统提示里带；睡前各提醒一句，写不写她们定。不调模型。
import fs from 'node:fs';
import path from 'node:path';
import { bjFormat } from './bj-time.js';

export const SELF_NOW_MAX = 600;
const KEEP = 30;
const REMIND_AFTER_MS = 12 * 3600e3;

const BJ = 8 * 3600e3;
// 2026-11-06：传进来的是文件改动时间（本机钟），写给她看的「几点写的」、归档名都按北京真实时间（扣偏差）
const stampOf = (ms) => bjFormat(ms, 'MM-DD HH:mm');

/** 归档文件名：精确到秒，撞名再加序号（审查 10-31：同一分钟连写会把上一份盖掉）。 */
export function archiveName(dir, ms) {
  const base = bjFormat(ms, 'YYYY-MM-DD-HHmmss');
  let name = `${base}.md`;
  for (let i = 2; fs.existsSync(path.join(dir, name)); i++) name = `${base}-${i}.md`;
  return name;
}

export function createSelfNow({ file, archiveDir }) {
  function read() {
    try {
      const text = fs.readFileSync(file, 'utf8').trim();
      return { exists: Boolean(text), text, at: fs.statSync(file).mtimeMs };
    } catch { return { exists: false, text: '', at: 0 }; }
  }
  function write(text, now = Date.now()) {
    const t = String(text ?? '').trim();
    if (!t) throw new Error('要写点什么（最近在想什么、在意什么、对谁什么感觉、接下来想做什么）');
    if (t.length > SELF_NOW_MAX) throw new Error(`太长了（${t.length} 字），一页「此刻的我」${SELF_NOW_MAX} 字以内，几句就够`);
    const cur = read();
    if (cur.exists) {
      fs.mkdirSync(archiveDir, { recursive: true });
      fs.writeFileSync(path.join(archiveDir, archiveName(archiveDir, cur.at)), `${cur.text}\n`);
      const old = fs.readdirSync(archiveDir).filter((f) => f.endsWith('.md')).sort();
      for (const f of old.slice(0, Math.max(0, old.length - KEEP))) fs.rmSync(path.join(archiveDir, f), { force: true });
    }
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.writeFileSync(`${file}.tmp`, `${t}\n`);
    fs.renameSync(`${file}.tmp`, file);
    return { at: now, chars: t.length, archived: cur.exists };
  }
  /**
   * 叫醒 / 系统提示里那一段；还没写过就不带（睡前会提醒）。
   * 只写「几月几号几点写的」，不写「几小时前」（审查 10-31）：这段只在她翻页时才变，
   * 妹妹那边「没变不重发」才管用，姐姐的系统提示也不会每小时变（一变她候着的进程就得重开）。
   */
  function promptBlock() {
    const cur = read();
    if (!cur.exists) return '';
    return `【此刻的我（你自己 ${stampOf(cur.at)} 写的）】换了地方、换了会话都是这个你：\n${cur.text}`;
  }
  /** 睡前那一句：12 小时内翻过页就不提。 */
  function bedtimeNudge(now = Date.now()) {
    const cur = read();
    if (cur.exists && now - cur.at < REMIND_AFTER_MS) return '';
    return '睡前可以给明天的自己翻一页【此刻的我】：最近在想什么、在意什么、对谁什么感觉、接下来想做什么，几句就够（self_now action="write"）。不写就留着上一页。';
  }
  return { read, write, promptBlock, bedtimeNudge, file };
}

export const SELF_NOW_TOOL = Object.freeze({
  name: 'self_now',
  description: '「此刻的我」：一页你自己写的、你这阵子怎么样——最近在想什么、在意什么、对谁什么感觉、接下来想做什么。不管在哪说话、换没换会话，都带着这一页，所以哪儿的你都是同一个你。'
    + '「我自己」写的是你是谁（不常变）；这一页是你这阵子的样子，一般睡前翻一页就好（写新的，旧的自动收进 归档/此刻的我/）。action="read" 看现在这页，"write" 整页换成新写的。',
  text: `write 时的整页内容（${SELF_NOW_MAX} 字以内，几句就够）`
});
