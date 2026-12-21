// 白珑（三妹，sanmei/）收控制台操作的口子（2026-12-16）。
//
// 姐姐有本地小服务（sister/live-server.mjs 的 /action），妹妹走桥接；白珑的程序没开端口，就用她 state 目录里的两个文件：
//   · 留言：控制台「留话」直接追加进 sanmei/state/留言.jsonl（一行 {at, from, text}，她的程序下回合拿给她看，原来就有）；
//   · 叫醒 / 让她睡：追加进 sanmei/state/控制台指令.jsonl（一行 {id, at, action, hours?}），她的程序每几秒看一眼，做完把结果写进
//     sanmei/state/控制台指令-结果.jsonl（{id, at, ok, message}）；控制台等一小会儿，等到了就把结果回给页面，没等到就说「她的程序没回应」。
// 十分钟前的指令不做（程序没开着时点的「叫醒」，等她几个钟头后起来再叫一次没意思）。号码、令牌一概不经过这里。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

export const SANMEI_OPS = Object.freeze({ maxAgeMs: 10 * 60e3, keep: 200, waitMs: 12e3, pollMs: 400, noteMax: 500 });
export const SANMEI_OP_ACTIONS = Object.freeze(['wake', 'sleep']);

export const sanmeiInboxFile = (stateDir) => path.join(stateDir, '留言.jsonl');
export const sanmeiOpsFile = (stateDir) => path.join(stateDir, '控制台指令.jsonl');
export const sanmeiOpsDoneFile = (stateDir) => path.join(stateDir, '控制台指令-结果.jsonl');

function readJsonl(file) {
  try { return fs.readFileSync(file, 'utf8').split(/\r?\n/).filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; }
}

function appendJsonl(file, row, keep = SANMEI_OPS.keep) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const rows = [...readJsonl(file), row].slice(-keep);
  fs.writeFileSync(`${file}.tmp`, `${rows.map((r) => JSON.stringify(r)).join('\n')}\n`);
  fs.renameSync(`${file}.tmp`, file);
}

/** 留一句话给她（控制台的「留话」、妈妈回信都走这里）。返回写进去的那行。 */
export function appendSanmeiNote(stateDir, { from = '老大', text = '', now = Date.now() } = {}) {
  const t = String(text ?? '').replaceAll('\u0000', '').trim().slice(0, SANMEI_OPS.noteMax);

  if (!t) throw new Error('留话不能是空的');

  const row = { at: now, from: String(from || '家里人').slice(0, 20), text: t };
  fs.mkdirSync(stateDir, { recursive: true });
  fs.appendFileSync(sanmeiInboxFile(stateDir), `${JSON.stringify(row)}\n`);

  return row;
}

/** 控制台递一条叫醒 / 让她睡。返回 { id }。 */
export function postSanmeiOp(stateDir, { action, hours, now = Date.now() } = {}) {
  if (!SANMEI_OP_ACTIONS.includes(action)) throw new Error(`白珑这边只接 ${SANMEI_OP_ACTIONS.join(' / ')}`);

  const row = { id: crypto.randomBytes(6).toString('hex'), at: now, action, ...(action === 'sleep' ? { hours: Math.min(14, Math.max(0.5, Number(hours) || 0)) } : {}) };
  appendJsonl(sanmeiOpsFile(stateDir), row);

  return { id: row.id };
}

/** 她的程序取还没做的指令（做过的、太旧的不给；太旧的顺手记成「过期没做」）。 */
export function takeSanmeiOps(stateDir, { now = Date.now() } = {}) {
  const done = new Set(readJsonl(sanmeiOpsDoneFile(stateDir)).map((r) => r.id));
  const fresh = [];

  for (const op of readJsonl(sanmeiOpsFile(stateDir))) {
    if (!op?.id || done.has(op.id)) continue;

    if (now - (Number(op.at) || 0) > SANMEI_OPS.maxAgeMs) { finishSanmeiOp(stateDir, op.id, { ok: false, message: '过了十分钟才看到，这条没做' }, { now }); continue; }

    if (SANMEI_OP_ACTIONS.includes(op.action)) fresh.push(op);
  }

  return fresh;
}

/** 她的程序做完一条，记结果。 */
export function finishSanmeiOp(stateDir, id, { ok = true, message = '' } = {}, { now = Date.now() } = {}) {
  appendJsonl(sanmeiOpsDoneFile(stateDir), { id, at: now, ok: Boolean(ok), message: String(message || '').slice(0, 200) });
}

/** 控制台那边等结果：等到了返回 { ok, message }，等不到返回 null。 */
export async function waitSanmeiOp(stateDir, id, { waitMs = SANMEI_OPS.waitMs, pollMs = SANMEI_OPS.pollMs } = {}) {
  const until = Date.now() + waitMs;

  for (;;) {
    const r = readJsonl(sanmeiOpsDoneFile(stateDir)).find((x) => x.id === id);

    if (r) return { ok: r.ok, message: r.message };
    if (Date.now() >= until) return null;

    await new Promise((res) => { setTimeout(res, pollMs); });
  }
}
