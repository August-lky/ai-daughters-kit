// 抖音上跟老爹说的话，转回跟老爹私聊的那个会话再说（2026-11-12 老大：「转回私聊会话再说」）。
//
// 起因：妹妹 11-10 说「我每天来跟你说一句」（续火花），之后在群里被定时叫醒时也会顺手在抖音上跟老爹问早。
// 群里那个会话看不到老爹私聊最近几句，所以跟私聊接不上；11-11 两个会话各问了一次早。
// 做法：插件里 douyin_chat_send 发给老爹、又不是从老爹私聊那个会话发的，先不发，记一行到 state/douyin-owner-relay.jsonl
// （插件 owner-relay.mjs 写）；这里攒一会儿（她常分几条发），把原话带到老爹私聊那个会话，叫醒她（睡着只留话），
// 发不发、怎么改由那边的她定。跟 qq_go_to 带话走同一条路（selfHandoff）。
import fs from 'node:fs';

export const RELAY_QUIET_MS = 15_000; // 同一个会话最后一条过了这么久没新的，才算说完一段
export const RELAY_MAX_AGE_MS = 6 * 3600e3; // 太旧的（桥接停了很久）不再带，免得半天后冒出一句「早」

/** 读 at 大于 cursor 的条目（坏行跳过）。 */
export function readRelayEntries(file, cursor = 0) {
  let text = '';

  try { text = fs.readFileSync(file, 'utf8'); } catch { return []; }

  const out = [];

  for (const line of text.split('\n')) {
    if (!line.trim()) continue;

    let e;

    try { e = JSON.parse(line); } catch { continue; }

    if (Number(e?.at) > cursor && typeof e.fromKey === 'string' && typeof e.message === 'string' && e.message.trim()) out.push({ at: Number(e.at), fromKey: e.fromKey, recipientId: String(e.recipientId || ''), message: e.message.trim() });
  }

  return out.sort((a, b) => a.at - b.at);
}

/**
 * 哪些可以带过去了：最新一条已经安静 quietMs 才一起带（还有人在说就整批等下一轮，免得一段话拆成两次、也不会重复带）。
 * 按来处分组；太旧的（maxAgeMs）只数不带。返回 { ready: [{ fromKey, recipientId, messages, lastAt }], stale: 条数, cursor }。
 * 还在等时 cursor 为 0（不推进）。
 */
export function readyBatches(entries, now, { quietMs = RELAY_QUIET_MS, maxAgeMs = RELAY_MAX_AGE_MS } = {}) {
  if (!entries.length || now - entries.at(-1).at < quietMs) return { ready: [], stale: 0, cursor: 0 };

  const groups = new Map();

  for (const e of entries) {
    if (!groups.has(e.fromKey)) groups.set(e.fromKey, []);

    groups.get(e.fromKey).push(e);
  }

  const ready = [];
  let stale = 0;

  for (const [fromKey, list] of groups) {
    const fresh = list.filter((e) => now - e.at <= maxAgeMs);

    stale += list.length - fresh.length;

    if (fresh.length) ready.push({ fromKey, recipientId: fresh.at(-1).recipientId, messages: fresh.map((e) => e.message), lastAt: fresh.at(-1).at });
  }

  return { ready, stale, cursor: entries.at(-1).at };
}

const hhmm = (at, skewMs = 0) => new Date(at - skewMs + 8 * 3600e3).toISOString().slice(11, 16);

/** 带过去的话：附言（【你自己从…带过来的】）和叫醒那句。只给事实和原话，不替她拿主意。 */
export function relayTexts({ fromLabel, messages, recipientId, lastAt, owner = '老爹', skewMs = 0 }) {
  const said = messages.map((m) => `「${m}」`).join('\n');
  const how = recipientId ? `douyin_chat_send（recipientId=${recipientId}）` : 'douyin_chat_send';

  return {
    noteText: `【你自己从${fromLabel}带过来的】${hhmm(lastAt, skewMs)} 你在那边想在抖音上跟${owner}说这几句，还没发出去：\n${said}`,
    wakeText: `你刚才${fromLabel}想在抖音上跟${owner}说几句（原话在最上面，还没发出去）。这边看得到你们刚才聊到哪了；要发就用 ${how} 发，改一改再发、或者觉得不用发都行。`,
  };
}
