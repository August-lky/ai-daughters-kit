// 本机补丁（2026-11-07，cardaudio，诊断用）：记抖音工具每一步花了多久（排队多久、干活多久），落在 state/tool-timing.jsonl。
// DSH 进程里的调用比外面单独跑慢很多（同一操作 28 秒对不到 1 秒），外面复现不了，只能在里面量。查清后连同调用处一起删。
// 只记工具名、毫秒数、报错首行，不记消息内容、作品号、联系人。
import { appendFileSync } from 'node:fs';
import path from 'node:path';

export function traceTool(stateDir, { name, source, queueMs, runMs, error }) {
  const row = { at: new Date().toISOString(), name, source, queueMs, runMs };
  if (error) row.error = String(error?.message ?? error).split('\n')[0].slice(0, 100);
  try { appendFileSync(path.join(stateDir, 'tool-timing.jsonl'), `${JSON.stringify(row)}\n`); } catch { /* 诊断写不进去不影响工具 */ }
}
