// 2026-11-09 老大省消耗：她收尾之后，模型还要带着全部上下文再空跑一步才算结束（一周约 2900 步，占她上下文量四分之一）。
// 这一步全是收尾动作、结果干净、也没有新消息递进来时，DSH 的 agent/pre-step 直接不进下一步（回合记为 blocked，桥接按无文本回合处理）。
// 还有未读、桥接附了提醒、发送被压住、任何一个工具出错，都照常让她再想一步。
// 关掉：建 ~/.dsh/qq-turn-close.off，下一步起生效，不用重启。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const OFF_FILE = path.join(os.homedir(), '.dsh', 'qq-turn-close.off');
const PREFIX = 'mcp__snowluma__';
const READ_LINE_RE = /^已读 \d+ 条(?:（到 #\d+）)?，还剩 0 条未读。(?:下次怎么醒：[^。⚠]*。)?$/;
const SEND_READ_NUDGE_RE = /（下回说完就不等的话[^）]*）$/;
const NEEDS_LOOK = ['held', 'heldHint', 'hint', 'newWhileTyping', 'newWhileTypingHint', 'newSinceThinking', 'preSendCheck'];

const parse = (text) => { try { return JSON.parse(text); } catch { return null; } };
const present = (v) => (Array.isArray(v) ? v.length > 0 : v !== undefined && v !== null && v !== false && v !== '' && v !== 0);
const cleanRead = (line) => READ_LINE_RE.test(String(line ?? '').replace(SEND_READ_NUDGE_RE, '').trim());
const cleanSend = (data) => !!data && data.ok === true && !present(data.failed) && !NEEDS_LOOK.some((k) => present(data[k]));

function closeOfSend(args, lines) {
  if (!cleanSend(parse(lines[0]))) return 'open';
  if (args?.markReadThroughSeq === undefined) return 'neutral';

  return lines.length === 2 && cleanRead(lines[1]) ? 'close' : 'open';
}

function closeOfWakeConfig(args, data) {
  const clean = args?.throughSeq !== undefined && data?.ok === true && data.unreadCount === 0 && !present(data.hint) && data.wakeSafety?.guaranteed !== false;

  return clean ? 'close' : 'open';
}

/**
 * 一个工具结果对「这一轮能不能结束」的意见：
 * close = 这个动作就是收尾且结果干净；neutral = 发了话但没收尾，配上同一步的收尾动作也可以结束；open = 她还得看一眼。
 */
export function closeVerdict(name, args, text, isError = false) {
  const full = String(name ?? '');

  if (isError || !full.startsWith(PREFIX)) return 'open';

  const tool = full.slice(PREFIX.length), body = String(text ?? '').trim();

  if (tool === 'qq_mark_read') return cleanRead(body) ? 'close' : 'open';
  if (tool === 'qq_send_message' || tool === 'qq_send_sticker') return closeOfSend(args, body.split('\n'));
  if (tool === 'qq_set_wake_config') return closeOfWakeConfig(args, parse(body));

  return 'open';
}

const textOf = (result) => (Array.isArray(result?.content) ? result.content : []).map((b) => (typeof b?.text === 'string' ? b.text : '')).join('');
const argsOf = (raw) => (typeof raw === 'string' ? parse(raw) : raw);

/** 记下这一步各工具的意见；下一步开始前决定要不要进。 */
export function createTurnClose({ isOff = () => fs.existsSync(OFF_FILE) } = {}) {
  const steps = new WeakMap();

  return {
    onResult(exec, result) {
      if (!exec?.agent || exec.parent) return;

      const s = steps.get(exec.agent) ?? { close: 0, open: 0 };
      const v = closeVerdict(exec.name, argsOf(exec.arguments), textOf(result), result?.isError === true);

      if (v === 'close') s.close += 1;
      if (v === 'open') s.open += 1;

      steps.set(exec.agent, s);
    },
    /** 该结束就返回 true。每步都清掉记录。 */
    shouldStop({ agent, step, messages }) {
      const s = agent ? steps.get(agent) : undefined;

      if (agent) steps.delete(agent);

      return !!s && s.close > 0 && s.open === 0 && step > 1 && (messages?.length ?? 0) === 0 && !isOff();
    }
  };
}

export function installTurnClose(ctx) {
  const close = createTurnClose();

  ctx.on('tools/result', (exec, result) => { close.onResult(exec, result); });
  ctx.on('agent/pre-step', (payload, next) => (close.shouldStop(payload) ? Promise.resolve({ kind: 'reject' }) : next()));
}
