// 会话互通（DSH 插件，2026-10-31 老大同意）：小鲸鱼同时活在好几个 DSH 会话里，彼此不通。
// 桥接通过这里把「别处刚发生的事」放进她正在说话的那个会话（agent.inject，下一步就看到、不叫醒）；
// 急事用 agent.steer。路由和校验在 route.js，这里只接 DSH 的两个服务。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { createSessionLinkRoute, tokenReader } from './route.js';

export const name = 'dsh-session-link';
export const inject = ['webServer', 'agents'];

const DIAG = process.env.SESSION_LINK_DIAG ?? path.join(os.tmpdir(), 'dsh-session-link.log');
function diag(msg) {
  if (!DIAG) return;

  try { fs.appendFileSync(DIAG, `[${new Date().toISOString()}] ${msg}\n`); } catch { /* 日志写不进就算了 */ }
}

export function apply(ctx, config = {}) {
  const tokenFile = config.tokenFile || 'E:/qq-bridge/state/session-link-token';
  const route = createSessionLinkRoute({ getAgent: (id) => ctx.agents.get(id), readToken: tokenReader(tokenFile), log: diag });
  ctx.effect(() => ctx.webServer.register(route));
  diag(`启动：令牌文件 ${tokenFile}`);
}
