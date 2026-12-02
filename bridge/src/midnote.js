// 回合中途递一句话给姐姐（2026-10-30 老大私聊插队，见 sister/sister.mjs 的 nudgeOwnerWaiting）。
//
// 姐姐每一回合是一个 claude -p 进程，开跑时只给一次输入，中途没法再往里塞话。能做的是：她这一回合里调她的 QQ 工具
// （sister/qq-mcp.mjs）的时候，把这句话顺手附在工具的返回后面——跟小鲸鱼在 qq_wait_for_messages 的回执里收到留话是一个路数。
// 程序把话写进一个小文件，工具返回前取走（取走就删，一句话只递一次）；这一回合结束程序再清一次，免得下一回合捡到过期的。
// 没调工具的回合递不到，那就没递，老大的消息本来就排在下一个，不会丢。
//
// 纯文件操作，路径和时间都由调用方给。

import fs from 'node:fs';

/** 写一句要递的话（覆盖旧的）。返回是否写成。 */
export function putMidNote(file, text, { now = Date.now() } = {}) {
  const t = String(text ?? '').trim();

  if (!t) return false;

  try {
    const tmp = `${file}.${process.pid}.tmp`;

    fs.writeFileSync(tmp, JSON.stringify({ text: t, at: now }), 'utf8');
    fs.renameSync(tmp, file);

    return true;
  } catch {
    return false;
  }
}

/**
 * 取走要递的话（取走就删）。返回要附在工具返回后面的那段字（带前导空行），没有 / 过期了返回 ''。
 * 先把文件改名再读，两个工具同时调也只有一个拿到。
 */
export function takeMidNote(file, { now = Date.now(), maxAgeMs = 5 * 60e3 } = {}) {
  const mine = `${file}.taking.${process.pid}`;

  try {
    fs.renameSync(file, mine);
  } catch {
    return ''; // 没有（绝大多数时候）
  }

  let note = null;

  try { note = JSON.parse(fs.readFileSync(mine, 'utf8')); } catch { /* 读坏了就当没有 */ }

  try { fs.unlinkSync(mine); } catch { /* 已删 */ }

  return freshText(note, now, maxAgeMs);
}

/** 话还在有效期内就返回要附的那段字，不然 ''。 */
function freshText(note, now, maxAgeMs) {
  const text = typeof note?.text === 'string' ? note.text.trim() : '';

  return text && now - Number(note.at || 0) <= maxAgeMs ? `\n\n[顺带一句：${text}]` : '';
}

/** 清掉没递出去的（一回合结束时调）。 */
export function clearMidNote(file) {
  try { fs.unlinkSync(file); } catch { /* 本来就没有 */ }
}
