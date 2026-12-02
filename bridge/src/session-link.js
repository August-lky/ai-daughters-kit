// 会话互通（2026-10-31 老大同意）：她同时活在几个 DSH 会话里，醒来时有【你只有一个】的摘要，
// 但一个会话正在说话的这几分钟里，别处发生的事她不知道。DSH 0.2 有 agent.inject（放进下一步、不叫醒），
// 插件 plugins/dsh-session-link 把它开成一个本机口，这里是桥接这一头：
//   · ensureLinkToken：令牌文件（插件读同一个文件）；
//   · createSessionLink：投递，连不上就当没投（她醒来照旧看摘要）；
//   · pickLiveRows / liveSyncText：挑哪几句、怎么写。
// 只挑她自己在别处说的、老大说的、姐姐说的；正在跑的会话才投；每个会话一分钟最多一次、一次最多 6 句。
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';

export const LIVE_SYNC_DEFAULTS = Object.freeze({ everyMs: 15_000, minGapMs: 60_000, maxRows: 6, graceMs: 5000 });

export function ensureLinkToken(stateDir) {
  const file = path.join(stateDir, 'session-link-token');

  try {
    const t = fs.readFileSync(file, 'utf8').trim();

    if (/^[a-f0-9]{64}$/.test(t)) return t;
  } catch { /* 没有就新建 */ }

  const token = crypto.randomBytes(32).toString('hex');
  fs.writeFileSync(file, token, { mode: 0o600 });

  return token;
}

export function createSessionLink({ baseUrl, token, fetchImpl = fetch, timeoutMs = 3000 }) {
  const call = async (pathname, init = {}) => {
    const res = await fetchImpl(`${baseUrl}${pathname}`, {
      ...init,
      headers: { 'content-type': 'application/json', 'x-session-link-token': token, ...init.headers },
      signal: AbortSignal.timeout(timeoutMs)
    });
    const body = await res.json().catch(() => ({}));

    if (!res.ok || body.ok === false) throw new Error(body.error || `HTTP ${res.status}`);

    return body;
  };

  return {
    async state() { try { return await call('/state'); } catch (error) { return { ok: false, error: String(error?.message || error) }; } },
    /** 返回 { delivered, reason? }；插件没装、DSH 没起、超时都算 delivered:false。 */
    async deliver({ sessionId, id, text, summary, mode = 'inject', onlyIfRunning = true }) {
      try { return await call('/deliver', { method: 'POST', body: JSON.stringify({ sessionId, id, text, summary, mode, onlyIfRunning }) }); }
      catch (error) { return { ok: false, delivered: false, reason: 'unreachable', error: String(error?.message || error) }; }
    }
  };
}

/**
 * 从别的会话的行里挑要投的：不是当前会话、这一轮开始以后的（留 graceMs 余量）、她醒来时没看过的、这一轮没投过的，
 * 而且是她自己 / 老大 / 姐姐说的。rows 每项 { key, at, sig, line, self, owner, sister }，按时间排好。
 */
export function pickLiveRows(rows, { currentKey, since, seenSigs, sentSigs, maxRows = LIVE_SYNC_DEFAULTS.maxRows, graceMs = LIVE_SYNC_DEFAULTS.graceMs }) {
  const picked = rows.filter((r) => r && r.key !== currentKey && r.at >= since - graceMs
    && (r.self || r.owner || r.sister) && !seenSigs?.has(r.sig) && !sentSigs?.has(r.sig));

  return picked.slice(-maxRows);
}

/** rows 同上，labelOf(key) 给地方名。按地方分组，每组一行标题。 */
export function liveSyncText(rows, labelOf) {
  const groups = new Map();

  for (const r of rows) {
    if (!groups.has(r.key)) groups.set(r.key, []);

    groups.get(r.key).push(r.line);
  }

  const body = [...groups].map(([k, lines]) => `▸ ${labelOf(k)}\n${lines.map((l) => `  ${l}`).join('\n')}`).join('\n');

  return `【别处的你 · 刚刚】你在这边说话的这会儿，别处刚有了这些（都是你自己经历的，醒来时那段【你只有一个】里不会再重复）：\n${body}\n（知道就行，不用专门回应；跟这边有关再接着说。私聊里的事照旧是私事，别往这边的人那儿讲。）`;
}

export function liveSyncId(sessionId, rows) {
  const h = crypto.createHash('sha1').update(rows.map((r) => r.sig).join('\n')).digest('hex').slice(0, 16);

  return `live:${String(sessionId).slice(0, 40)}:${h}`;
}
