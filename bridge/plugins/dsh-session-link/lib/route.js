// 会话互通的 HTTP 口（2026-10-31 老大同意）。只做一件事：把桥接给的一句话放进某个活着的 DSH 会话。
//
//   POST /api/session-link/deliver   头 x-session-link-token
//     { sessionId, id, text, summary?, mode: 'inject' | 'steer', onlyIfRunning? }
//     → { ok, delivered, reason?, status? }
//   GET  /api/session-link/state     同样要令牌 → { ok, version, delivered }
//
// inject：放进她「下一步」的上下文，不叫醒（正在跑的会话下一步就看到；闲着的等下次醒来）。
// steer：塞进下一步并且叫醒——只给急事用。
// 只认本机来源 + 令牌（令牌文件由桥接写，插件每次重读）；同一个 id 只投一次。
import fs from 'node:fs';
import { timingSafeEqual } from 'node:crypto';

export const PREFIX = '/api/session-link';
export const VERSION = '0.1.0';
const SUMMARY_MAX = 120; // DSH 的 CONTEXT_SUMMARY_MAX_CHARS
const TEXT_MAX = 4000;
const BODY_MAX = 16 * 1024;

function send(res, status, body) {
  res.statusCode = status;
  res.setHeader('content-type', 'application/json; charset=utf-8');
  res.setHeader('cache-control', 'no-store');
  res.end(JSON.stringify(body));
}

function readBody(req) {
  return new Promise((resolve, reject) => {
    let size = 0;
    const chunks = [];
    req.on('data', (c) => {
      size += c.length;

      if (size > BODY_MAX) { reject(Object.assign(new Error('内容太长'), { status: 413 })); req.destroy();

 return; }

      chunks.push(c);
    });
    req.on('end', () => {
      try { resolve(JSON.parse(Buffer.concat(chunks).toString('utf8') || '{}')); }
      catch { reject(Object.assign(new Error('不是 JSON'), { status: 400 })); }
    });
    req.on('error', reject);
  });
}

function deepFreeze(value) {
  if (value && typeof value === 'object' && !Object.isFrozen(value)) {
    Object.freeze(value);

    for (const v of Object.values(value)) deepFreeze(v);
  }

  return value;
}

/** 令牌文件按 mtime 缓存；读不到就是没有令牌（所有写请求都拒）。 */
export function tokenReader(file) {
  let cache = { mtimeMs: -1, token: '' };

  return () => {
    try {
      const st = fs.statSync(file);

      if (st.mtimeMs !== cache.mtimeMs) cache = { mtimeMs: st.mtimeMs, token: fs.readFileSync(file, 'utf8').trim() };

      return cache.token;
    } catch { return ''; }
  }
}

function tokenOk(supplied, token) {
  if (!token || typeof supplied !== 'string') return false;
  const a = Buffer.from(supplied), b = Buffer.from(token);
  // 按字节比长度（审查 10-31：带非 ASCII 字符时字符数相等、字节数不等，timingSafeEqual 会抛错）
  return a.length === b.length && timingSafeEqual(a, b);
}

/** 投进去的那条消息：DSH 的 UserMessage。source 用自己的 kind（消费方遇到不认识的 kind 会跳过），form=notice 在 DSH 界面上显示成一行。 */
export function linkMessage({ id, text, summary }) {
  const one = String(summary || text).replaceAll(/\s+/g, ' ').trim();

  return deepFreeze({
    id: `session-link:${id}`,
    role: 'user',
    content: [{ type: 'text', text }],
    source: { kind: 'session-link', form: 'notice', summary: one.length > SUMMARY_MAX ? `${one.slice(0, SUMMARY_MAX - 1)}…` : one }
  });
}

const LOCAL_HOST = /^(?:127\.0\.0\.1|localhost|\[::1\])(?::\d+)?$/;
const fail = (status, error) => ({ status, body: { ok: false, error } });

/** 来源不对就返回 { status, body }：只认本机、不认网页、令牌要对。 */
function rejectSource(req, readToken) {
  const { host } = req.headers;

  if (!host || !LOCAL_HOST.test(host)) return fail(403, '只接受本机来源');
  if (req.headers.origin || ['cross-site', 'same-site'].includes(req.headers['sec-fetch-site'])) return fail(403, '不接受网页发来的请求');
  if (!tokenOk(req.headers['x-session-link-token'], readToken())) return fail(403, '令牌不对');

  return null;
}

function modeOf(value) {
  if (value === 'steer') return 'steer';
  if (value === 'inject' || value === undefined) return 'inject';

  return '';
}

/** 投递的输入：不对返回 { error }，对了返回整理好的字段。 */
export function parseDeliver(input) {
  const sessionId = typeof input.sessionId === 'string' ? input.sessionId : '';
  const id = typeof input.id === 'string' ? input.id : '';
  const text = typeof input.text === 'string' ? input.text.trim() : '';
  const mode = modeOf(input.mode);

  if (!sessionId || sessionId.length > 128) return { error: 'sessionId 不对' };
  if (!/^[\w:.-]{1,120}$/.test(id)) return { error: 'id 只能是字母数字和 _:.-，120 字以内' };
  if (!text || text.length > TEXT_MAX) return { error: `text 要有内容，${TEXT_MAX} 字以内` };
  if (!mode) return { error: 'mode 只能是 inject 或 steer' };

  return { sessionId, id, text, mode, summary: input.summary, onlyIfRunning: Boolean(input.onlyIfRunning) };
}

/**
 * @param getAgent  (sessionId) => DSH Agent | undefined（ctx.agents.get）
 * @param readToken () => string
 */
export function createSessionLinkRoute({ getAgent, readToken, log = () => {} }) {
  const delivered = new Set();
  const remember = (id) => {
    delivered.add(id);

    if (delivered.size > 2000) delivered.delete(delivered.values().next().value);
  };

  const deliver = ({ sessionId, id, text, mode, summary, onlyIfRunning }) => {
    const msgId = `session-link:${id}`;

    if (delivered.has(msgId)) return { ok: true, delivered: true, duplicate: true };

    const agent = getAgent(sessionId);

    if (!agent) return { ok: true, delivered: false, reason: 'not-live' };
    if (onlyIfRunning && agent.status !== 'running') return { ok: true, delivered: false, reason: 'idle', status: agent.status };

    const pending = [...(agent.inbox?.nextTurn ?? []), ...(agent.inbox?.nextStep ?? [])];

    if (pending.some((m) => m?.id === msgId)) { remember(msgId); return { ok: true, delivered: true, duplicate: true }; }

    agent[mode](linkMessage({ id, text, summary }));
    remember(msgId); // 投成了才记（审查 10-31：先记的话投递抛错时这个 id 就作废了，桥接重试会被当成已投）
    log(`${mode} → ${sessionId.slice(0, 8)}… ${text.length} 字`);

    return { ok: true, delivered: true, status: agent.status };
  };

  return {
    kind: 'prefix',
    path: PREFIX,
    async handler(req, res) {
      try {
        const rejected = rejectSource(req, readToken);

        if (rejected) return send(res, rejected.status, rejected.body);

        const url = new URL(req.url, `http://${req.headers.host}`);

        if (req.method === 'GET' && url.pathname === `${PREFIX}/state`) return send(res, 200, { ok: true, version: VERSION, delivered: delivered.size });
        if (req.method !== 'POST' || url.pathname !== `${PREFIX}/deliver`) return send(res, 404, { ok: false, error: '没有这个地址' });

        const raw = await readBody(req);
        const input = parseDeliver(raw && typeof raw === 'object' && !Array.isArray(raw) ? raw : {}); // body 是 null / 数组时当空的（审查 10-31）

        if (input.error) return send(res, 400, { ok: false, error: input.error });

        return send(res, 200, deliver(input));
      } catch (error) {
        return send(res, error?.status || 500, { ok: false, error: String(error?.message || error) });
      }
    }
  };
}
