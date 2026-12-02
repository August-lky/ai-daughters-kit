// 写了没发出去的话（2026-11-22 老大：「要修这个问题」）。
// 11-22 早上 07:08 妹妹去睡前，在一个群的会话里写了「姐姐在火边睡沉了，我给她盖了条毯子」，二代模式不自动转发，这句只留在那个会话里；
// 当下整理只看发出去的话，别的会话（后来跟姐姐说话的那个）不知道，就说「毯子不是我盖的」，姐姐和老爹都对不上。
// 现在：写了没发的话落一份 <各自的 state>/unsaid-<who>.jsonl，当下整理把它当「你写了没发出去的」一起看——里面说做了的动作算真做了，可以记；想法不记。
// 两边共用（妹妹 src/bridge.js、姐姐 sister/sister.mjs）。只存最近的（约 300 行），不带号码。
import fs from 'node:fs';
import path from 'node:path';

const KEEP_LINES = 300;
const MAX_BYTES = 200 * 1024;
const LINE_CHARS = 200;

export const unsaidFile = (stateDir, who) => path.join(stateDir, `unsaid-${who}.jsonl`);

/** 去掉不算话的：心情行、睡觉 / 下次醒这类给程序看的行、只有「不回」的。剩下的压成一行，太长截短。没剩东西返回 ''。 */
export function cleanUnsaid(text) {
  const lines = String(text ?? '').split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/^(?:心情|去睡了|下次醒|睡到|陪看|醒来)[：:]/.test(l));
  const t = lines.join(' ').replaceAll(/\s+/g, ' ').trim();

  if (!t) return '';
  if (/^[[［(（]?\s*(?:不回|不说了|NO_?REPLY)\s*[\]］)）]?[。.]?$/i.test(t)) return '';
  if ([...t.replaceAll(/[\s\p{P}\p{S}]/gu, '')].length < 4) return '';

  return [...t].length > LINE_CHARS ? `${[...t].slice(0, LINE_CHARS - 1).join('')}…` : t;
}

/** 文件太大就只留最近 KEEP_LINES 行；收不短下次再收。 */
function trimFile(file) {
  try {
    if (fs.statSync(file).size <= MAX_BYTES) return;

    const keep = fs.readFileSync(file, 'utf8').split('\n').filter(Boolean).slice(-KEEP_LINES);
    fs.writeFileSync(file, `${keep.join('\n')}\n`);
  } catch { /* 下次再收 */ }
}

/** 记一条。place 是给当下整理看的地方名（照那边整理时用的写法），key 只给程序对地方用、不显示。返回记下的那条或 null。 */
export function appendUnsaid(stateDir, who, { at = Date.now(), place = '', key = '', text = '' } = {}) {
  try {
    const t = cleanUnsaid(text);

    if (!t) return null;

    const file = unsaidFile(stateDir, who);
    fs.mkdirSync(path.dirname(file), { recursive: true });
    const row = { at, place: String(place || ''), text: t };

    if (key) row.key = String(key);

    fs.appendFileSync(file, `${JSON.stringify(row)}\n`);
    trimFile(file);

    return row;
  } catch { return null; }
}

/** 读 sinceAt 之后（不含）的，旧的在前，最多 max 条。 */
export function readUnsaid(stateDir, who, sinceAt = 0, { max = 20 } = {}) {
  try {
    const rows = fs.readFileSync(unsaidFile(stateDir, who), 'utf8').split('\n').filter(Boolean)
      .map((l) => { try { return JSON.parse(l); } catch { return null; } })
      .filter((r) => r && Number(r.at) > sinceAt && r.text);

    return rows.slice(-max);
  } catch { return []; }
}

/** 给当下整理用的一行：「[07:08] 你（写了没发出去）：……」。hm 把毫秒换成北京时间的时分。 */
export const unsaidLine = (row, hm) => `[${hm(Number(row.at))}] 你（写了没发出去）：${row.text}`;
