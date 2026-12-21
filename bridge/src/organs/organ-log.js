// 器官记账的共用小件（2026-11-05 眼睛、声带做成正经器官时抽出来的）：一行一条的 jsonl 追加 / 读回、按进程认是谁、
// 只留指纹不留内容、出错原因去掉路径和号码。眼睛（eyes-organ.js）、声带（larynx-organ.js）共用，姐妹俩一套代码各存各的。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { bjDay, bjDayStartHost } from '../bj-time.js';

export const PROJECT_ROOT = path.join(path.dirname(fileURLToPath(import.meta.url)), '..', '..');
export const HOUR = 3600e3;
export const DAY = 864e5;

// 谁的器官：按起进程的脚本名认（跟 image-view.js 的新眼睛影子一样）；测试脚本认不出来就不记，不往真的 共享/ 里写。
const OWNER_BY_SCRIPT = { 'bridge.js': 'fish', 'mcp-snowluma-safe.js': 'fish', 'sister.mjs': 'sister', 'qq-mcp.mjs': 'sister' };
let target = null; // 测试用：setOrganTarget({ root, who }) 把记账指到临时目录

/** 测试用：把这个进程的器官记账指到 { root, who }；传 null 恢复按脚本名认。 */
export function setOrganTarget(t) { target = t && t.root && t.who ? { root: t.root, who: t.who } : null; }

/** 这个进程是谁的：{ root, who }；认不出（测试、别的脚本）返回 null。 */
export function processOwner(argv1 = process.argv[1], env = process.env) {
  if (target) return target;

  const base = path.basename(String(argv1 || ''));
  // 2026-12-16 白珑的工具进程也是 sister/qq-mcp.mjs（带 QQ_MCP_WHO=sanmei）：认成她，别记到大姐头上；她自己的 sanmei.mjs 也认她
  const who = base === 'qq-mcp.mjs' && String(env?.QQ_MCP_WHO ?? '').trim() === 'sanmei' ? 'sanmei' : base === 'sanmei.mjs' ? 'sanmei' : OWNER_BY_SCRIPT[base];

  return who ? { root: PROJECT_ROOT, who } : null;
}

/** 内容的指纹（10 位）：只用来把同一张图的「看」和「认字」两行对上，看不出原图。 */
export function fingerprint(x) {
  if (!x || (Buffer.isBuffer(x) && x.length === 0)) return '';

  return crypto.createHash('sha1').update(x).digest('hex').slice(0, 10);
}

/** 出错原因：去掉路径、链接、长串数字（号码），截短。 */
export function cleanReason(e, max = 60) {
  return String(e?.message ?? e ?? '')
    .replaceAll(/https?:\/\/\S+/gi, '…')
    .replaceAll(/[a-z]:[\\/][^\s，。；：「」()（）]*/gi, '…')
    .replaceAll(/(?:\/[\w.-]+){2,}/g, '…')
    .replaceAll(/\d{5,}/g, '…')
    .replaceAll(/\s+/g, ' ')
    .trim()
    .slice(0, max);
}

/** 追加一行；文件过了 maxBytes 就只留最后 keep 行。绝不抛，写不下返回 null。 */
export function appendRow(file, row, { maxBytes = 1024 * 1024, keep = 2000 } = {}) {
  try {
    fs.mkdirSync(path.dirname(file), { recursive: true });
    fs.appendFileSync(file, `${JSON.stringify(row)}\n`);

    if (fs.statSync(file).size > maxBytes) {
      const lines = fs.readFileSync(file, 'utf8').trim().split('\n');
      fs.writeFileSync(file, `${lines.slice(-keep).join('\n')}\n`);
    }

    return row;
  } catch { return null; }
}

/** 读回 since 以后的行（旧的在前）。读不到返回 []。 */
export function readRows(file, { since = 0, max = 3000 } = {}) {
  let text = '';

  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }

  const out = [];

  for (const line of text.trim().split('\n').slice(-max)) {
    if (!line) continue;

    try {
      const r = JSON.parse(line);

      if (r && Number(r.at) >= since) out.push(r);
    } catch { /* 坏的一行跳过 */ }
  }

  return out;
}

/** 身体核心此刻的样子（physio-<who>.json 的 now 和 at）；读不到 null。 */
export function physioNowOf(root, who) {
  // 2026-12-16 白珑的身体核心在 sanmei/state/（原来按妹妹的 state/ 找，声带、眼睛那份身体一直读不到）
  const file = who === 'sister' || who === 'sanmei' ? path.join(root, who, 'state', `physio-${who}.json`) : path.join(root, 'state', `physio-${who}.json`);

  try {
    const j = JSON.parse(fs.readFileSync(file, 'utf8'));

    return j?.now && typeof j.now === 'object' ? { now: j.now, at: Date.parse(j.at) || 0 } : null;
  } catch { return null; }
}

/**
 * 北京时间的「今天」从几点开始（本机是太平洋时区，按北京日界算「今天」）。
 * 2026-11-06：t 和行里的 at 都是本机钟（快约 3 小时），按北京真实日子的零点换回本机钟返回——原来没扣偏差，「今天」21 点就换了。
 */
export function bjDayStart(t = Date.now()) {
  return bjDayStartHost(bjDay(t));
}

export const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
/** 是个数就给数（可以再过一道 f），null / undefined / 空串 / 不是数给 null（+null 会变成 0，这里不让它变）。 */
export const numOrNull = (x, f = (v) => v) => (x === null || x === undefined || x === '' || !Number.isFinite(Number(x)) ? null : f(Number(x)));
export const num = (x, d = 0) => (Number.isFinite(+x) && x !== null && x !== '' ? +x : d);
export const r2 = (x) => Math.round(x * 100) / 100;
