// 三妹的脑子·常驻版（2026-12-16）：老大说白珑在小房子里插不上话。
// 原来每回合起一次 `codex exec resume`，光启动、把会话读回来就要 5 秒左右；这里改成一直开着一个 `codex app-server`
// （stdio JSON-RPC），有消息时往里递一回合。对外跟 codex-engine.mjs 的 askCodex 一样，失败就退回 exec 那条路。
//
// 锁：app-server 没有 --ignore-user-config，会读老大的 ~/.codex/config.toml（全权限沙箱、max 思考、联网、
// 一堆 MCP、插件、提醒钩子、记忆）。登录是 ChatGPT 账号、刷新令牌会轮换，不能另建一份 CODEX_HOME 复制登录（会把老大踢下线），
// 所以在 exec 那组锁（lockConfigArgs）之外，把老大配置里多出来的逐项盖掉（OVERRIDES），每回合再按参数钉一遍沙箱和审批。
// 她这边只有我们这个程序是客户端：协议里的读写文件、跑命令那些请求只有客户端能发，模型发不了；
// 服务端反过来要审批的请求一律拒。实测记录在记忆 sanmei-gpt-1215.md。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import readline from 'node:readline';
import { askCodex, lockConfigArgs } from './codex-engine.mjs';

const OVERRIDES = [
  '-c', 'mcp_servers={}', '-c', 'notify=[]',
  '-c', 'memories.use_memories=false', '-c', 'memories.generate_memories=false',
  '-c', 'model_verbosity="medium"', '-c', 'service_tier="default"',
];

let server = null; // { child, rpc, notify, loaded:Set, key }
// mcp_servers={} 盖不掉老大配置里的工具服务（12-16 实测：33 个全在，node_repl、sharplens 等漏进了她的可用工具），
// 只能按名字一个个 enabled=false。名字从生效配置里读（有的来自插件、不在 config.toml），记下来下次起直接带上。
let mcpOff = [];
const mcpOffArgs = () => mcpOff.flatMap((n) => ['-c', `mcp_servers.${/^[\w-]+$/.test(n) ? n : JSON.stringify(n)}.enabled=false`]);

function startServer({ exe, model, effort, personaFile, workDir, log }) {
  const args = ['app-server', ...lockConfigArgs({ model, effort, personaFile }), ...OVERRIDES, ...mcpOffArgs()];
  const child = spawn(exe, args, { cwd: workDir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map();
  const listeners = new Set();
  let nextId = 1;
  let stderrTail = '';

  const s = { child, loaded: new Set(), key: `${exe}|${model}|${effort}|${personaFile}`, dead: false, listeners, stderrTail: () => stderrTail };
  const send = (obj) => { try { child.stdin.write(`${JSON.stringify(obj)}\n`); } catch { /* 进程没了，下面 exit 会处理 */ } };

  s.rpc = (method, params, timeoutMs = 60_000) => new Promise((resolve, reject) => {
    if (s.dead) { reject(new Error('常驻进程已经退了'));

 return; }

    const id = nextId++;
    const timer = setTimeout(() => { pending.delete(id); reject(new Error(`${method} 超时`)); }, timeoutMs);
    pending.set(id, { resolve, reject, timer });
    send({ id, method, params });
  });
  s.notify = (method, params) => send(params === undefined ? { method } : { method, params });

  readline.createInterface({ input: child.stdout }).on('line', (line) => {
    let m;

    try { m = JSON.parse(line); } catch { return; }

    if (m.id !== undefined && m.method) {
      // 服务端反过来问（审批、要用户输入之类）：一律不给
      send({ id: m.id, error: { code: -32_000, message: 'not allowed' } });
      log(`常驻 Codex 发来请求 ${m.method}，已拒`);

      return;
    }

    if (m.id !== undefined) {
      const p = pending.get(m.id);

      if (!p) return;

      pending.delete(m.id);
      clearTimeout(p.timer);
      m.error ? p.reject(new Error(String(m.error.message || JSON.stringify(m.error)).slice(0, 300))) : p.resolve(m.result);

      return;
    }

    for (const fn of listeners) fn(m);
  });
  child.stderr.on('data', (d) => { stderrTail = (stderrTail + d).slice(-4000); });

  const die = (why) => {
    if (s.dead) return;

    s.dead = true;

    for (const p of pending.values()) { clearTimeout(p.timer); p.reject(new Error(`常驻进程退了（${why}）`)); }

    pending.clear();

    for (const fn of listeners) fn({ method: '__dead__' });

    if (server === s) server = null;
  };

  child.on('exit', (code) => die(`退出码 ${code}`));
  child.on('error', (e) => die(e?.message ?? String(e)));

  return s;
}

export async function getServer(opts) {
  const key = `${opts.exe}|${opts.model}|${opts.effort}|${opts.personaFile}`;

  if (server && !server.dead && server.key === key) return server;

  if (server && !server.dead) { try { server.child.kill(); } catch { /* 已经退了 */ } }

  for (let attempt = 0; attempt < 2; attempt++) {
    const s = startServer(opts);
    server = s;
    await s.rpc('initialize', { clientInfo: { name: 'sanmei', title: '白珑', version: '1' } }, 60_000);
    s.notify('initialized');
    const bad = await lockProblems(s);

    if (bad.length === 0) { opts.log(`常驻 Codex 起来了（关掉 ${mcpOff.length} 个工具服务）`);

 return s; }

    try { s.child.kill(); } catch { /* 已经退了 */ }

    const more = bad.filter((b) => b.mcp).map((b) => b.mcp);

    if (attempt > 0 || more.length !== bad.length) throw new Error(`锁没上齐，不用常驻：${bad.map((b) => b.what).join('；')}`);

    mcpOff = [...new Set([...mcpOff, ...more])];
  }

  throw new Error('锁没上齐，不用常驻');
}

/** 起来后读生效配置核对锁：沙箱、审批、联网、思考、提醒钩子、记忆、工具服务。任何一项不对都不用常驻（fail closed）。 */
async function lockProblems(s) {
  const c = (await s.rpc('config/read', {}, 30_000))?.config || {};
  const bad = [];
  const want = { sandbox_mode: 'read-only', approval_policy: 'never', web_search: 'disabled', project_doc_max_bytes: 0 };

  for (const [k, v] of Object.entries(want)) if (c[k] !== v) bad.push({ what: `${k}=${JSON.stringify(c[k])}` });

  if (Array.isArray(c.notify) && c.notify.length > 0) bad.push({ what: 'notify 没盖掉' });

  if (c.memories?.use_memories || c.memories?.generate_memories) bad.push({ what: 'memories 没关' });

  for (const f of ['shell_tool', 'unified_exec', 'apps', 'plugins', 'code_mode_host', 'browser_use', 'computer_use', 'multi_agent']) if (c.features?.[f] !== false) bad.push({ what: `features.${f} 没关` });

  for (const [n, m] of Object.entries(c.mcp_servers || {})) if (m?.enabled !== false) bad.push({ what: `工具服务 ${n} 开着`, mcp: n });

  return bad;
}

const THREAD_LOCKS = (workDir, model) => ({ cwd: workDir, model, sandbox: 'read-only', approvalPolicy: 'never' });

/** 跑一回合：等 turn/completed，收最后一条回话和用量。 */
function runTurn(s, { threadId, prompt, images, schema, model, effort, workDir, timeoutMs, log }) {
  return new Promise((resolve, reject) => {
    let text = '', usage = null, turnId = null, done = false;
    const finish = (fn, v) => { if (done) return;

 done = true; clearTimeout(timer); s.listeners.delete(on); fn(v); };

    const on = (m) => {
      const p = m.params || {};

      if (m.method === '__dead__') return finish(reject, new Error('常驻进程半路退了'));

      if (p.threadId && p.threadId !== threadId) return;

      if (m.method === 'item/completed' && p.item?.type === 'agentMessage') text = p.item.text ?? text;
      else if (m.method === 'thread/tokenUsage/updated') usage = p.tokenUsage;
      else if (m.method === 'error' && !p.willRetry) log('常驻 Codex 报错：', JSON.stringify(p).slice(0, 300));
      else if (m.method === 'turn/completed' && (!turnId || p.turn?.id === turnId)) {
        const t = p.turn || {};

        if (t.status !== 'completed') return finish(reject, new Error(`回合没成（${t.status}）${t.error ? `：${JSON.stringify(t.error).slice(0, 300)}` : ''}`));

        finish(resolve, { text, usage });
      }
    };

    const timer = setTimeout(() => {
      log('Codex 超时，打断这回合');
      s.rpc('turn/interrupt', { threadId, turnId }, 10_000).catch(() => {});
      finish(reject, new Error('超时'));
    }, timeoutMs);

    s.listeners.add(on);
    const input = [{ type: 'text', text: prompt, text_elements: [] }, ...images.map((p) => ({ type: 'localImage', path: p }))];
    s.rpc('turn/start', { threadId, input, outputSchema: schema, model, effort, cwd: workDir, approvalPolicy: 'never', sandboxPolicy: { type: 'readOnly', networkAccess: false } }, 60_000)
      .then((r) => { turnId = r?.turn?.id ?? null; })
      .catch((error) => finish(reject, error));
  });
}

/**
 * 同 codex-engine.mjs 的 askCodex：返回 { ok, data, raw, threadId, usage, lastInput, error, ms, engine }。
 * usage.input_tokens 是会话累计（跟 exec 一样），lastInput 是这一回合的上下文大小（换会话看这个）。
 */
export async function askCodexResident(opts) {
  const { exe, prompt, schemaFile, personaFile, workDir, threadId = null, model = 'gpt-6.3-astra', effort = 'medium', images = [], timeoutMs = 300_000, log = () => {} } = opts;
  const t0 = Date.now();
  let tid = threadId;

  try {
    fs.mkdirSync(workDir, { recursive: true });
    const schema = JSON.parse(fs.readFileSync(schemaFile, 'utf8'));
    const s = await getServer({ exe, model, effort, personaFile, workDir, log });

    if (tid && !s.loaded.has(tid)) {
      await s.rpc('thread/resume', { threadId: tid, excludeTurns: true, ...THREAD_LOCKS(workDir, model) }, 120_000);
      s.loaded.add(tid);
    } else if (!tid) {
      const r = await s.rpc('thread/start', { threadSource: 'sanmei', ephemeral: false, ...THREAD_LOCKS(workDir, model) }, 120_000);
      tid = r?.thread?.id;
      s.loaded.add(tid);
    }

    const { text, usage } = await runTurn(s, { threadId: tid, prompt, images, schema, model, effort, workDir, timeoutMs, log });
    const total = usage?.total || {};
    const last = usage?.last || {};
    const base = { threadId: tid, usage: { input_tokens: total.inputTokens ?? 0, output_tokens: total.outputTokens ?? 0 }, lastInput: last.inputTokens ?? 0, ms: Date.now() - t0, engine: 'resident' };

    if (!String(text).trim()) return { ...base, ok: false, error: '没有回话' };

    try {
      return { ...base, ok: true, data: JSON.parse(text), raw: text };
    } catch {
      return { ...base, ok: false, error: '回话不是 JSON', raw: text };
    }
  } catch (error) {
    // 常驻这条路坏了（起不来、协议变了、半路退了）：这回合退回 exec，下回合再试着重起常驻
    log(`常驻 Codex 不行（${error?.message ?? error}），这回合退回 exec`);

    if (server && !server.dead && /退了|超时|起不来|协议/.test(String(error?.message))) { try { server.child.kill(); } catch { /* 已经退了 */ } }

    const r = await askCodex({ ...opts, threadId: tid });

    return { ...r, engine: 'exec' };
  }
}

/** 收工时关掉常驻进程。 */
export function stopResident() {
  if (server && !server.dead) { try { server.child.kill(); } catch { /* 已经退了 */ } }
}
