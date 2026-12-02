// 本机补丁（2026-11-12，ownerrelay）：老大「转回私聊会话再说」。
// douyin_chat_send 发给老爹（chat-policy 里 role=owner 的那位），又不是从老爹私聊那个会话发的（群里被定时叫醒时顺手问早之类），
// 先不发：原话记到 E:\qq-bridge\state\douyin-owner-relay.jsonl，桥接（src/douyin-owner-relay.js）攒一段带到老爹私聊那个会话、叫醒她，
// 那边看得到刚才聊到哪，发不发、怎么改由那边定。认不出是哪个会话、配置读不到、开关关了（config douyinOwnerRelay.enabled=false）就照旧直接发。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

export const QQ_ROOT = 'E:/qq-bridge';
const PLUGIN_STATE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'state');

const readJson = (file) => { try { return JSON.parse(fs.readFileSync(file, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };

/** 要不要转回去。返回 { relay: boolean, why, fromKey? }。 */
export function ownerRelayDecision({ recipientId, sessionId, root = QQ_ROOT, pluginState = PLUGIN_STATE }) {
  const owner = (readJson(path.join(pluginState, 'chat-policy.json'))?.allowlist || []).find((c) => c?.role === 'owner');

  if (!owner || owner.id !== recipientId) return { relay: false, why: 'not-owner' };

  const cfg = readJson(path.join(root, 'config.json'));

  if (cfg?.douyinOwnerRelay?.enabled === false) return { relay: false, why: 'off' };

  const sessions = readJson(path.join(root, 'state', 'sessions.json'))?.sessions;

  if (!cfg?.ownerQQ || !sessions || typeof sessions !== 'object') return { relay: false, why: 'no-config' };
  if (!sessionId) return { relay: false, why: 'no-session-id' };

  const home = sessions[`private:${cfg.ownerQQ}`];

  if (!home) return { relay: false, why: 'no-home' };
  if (sessionId === home) return { relay: false, why: 'home' };

  const fromKey = Object.entries(sessions).find(([, id]) => id === sessionId)?.[0] || '';

  if (!fromKey) return { relay: false, why: 'unknown-session' };

  return { relay: true, why: 'elsewhere', fromKey };
}

/** 记一行给桥接；返回给她的工具结果（没发，转回去了）。 */
export function relayToHome({ fromKey, recipientId, message, root = QQ_ROOT, now = Date.now() }) {
  fs.appendFileSync(path.join(root, 'state', 'douyin-owner-relay.jsonl'), `${JSON.stringify({ at: now, fromKey, recipientId, message: String(message || '') })}\n`);

  return { ok: true, sent: false, relayed: true, note: '这句先没在抖音发：跟老爹的话交给你跟他私聊的那个你，那边看得到你们刚才聊到哪，一会儿那边的你会看到原话，发不发、怎么改由那边定。' };
}

/** 判断记一笔（只有会话编号和结论，不记原话），装上后核对会话编号认不认得出来。 */
export function noteDecision(decision, sessionId, pluginState = PLUGIN_STATE) {
  try { fs.appendFileSync(path.join(pluginState, 'owner-relay.log'), `${JSON.stringify({ at: Date.now(), sessionId: String(sessionId || '').slice(0, 64), why: decision.why, fromKey: decision.fromKey ? decision.fromKey.split(':')[0] : '' })}\n`); } catch { /* 记不下就算了 */ }
}
