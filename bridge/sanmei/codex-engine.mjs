// 三妹的脑子：本机商店版 Codex（老大 Codex 账号的额度，跟他自己用的是同一个登录）。
// 2026-12-15 老大定：gpt-6.3-astra、medium；同晚又定「能跟小克一样就一样」——所以跟小克一样只有一个会话：
// 第一次 `codex exec` 开会话（存档在 ~/.codex，来源标 sanmei），之后每回合 `codex exec resume <会话号>` 接着说。
//
// 为什么这么多开关：群友能跟她说话，她不能有翻电脑、跑命令、改文件、开浏览器、叫别的助手的本事。
//   · --ignore-user-config：不读老大的 config.toml（里面接了一堆 MCP、插件）；登录仍用 CODEX_HOME 里那份。
//   · --disable …：shell、unified_exec、apps、plugins、computer_use、browser_use、view_image…全关。
//   · web_search=disabled、project_doc_max_bytes=0：不上网、不读项目里的 AGENTS.md。
//   · model_instructions_file：把 Codex 自带的「编程助手」系统提示换成她自己的卡。
// 剩下没法关的：老大的全局 ~/.codex/AGENTS.md 仍会被带上（它跟登录在同一个目录，拆不开；复制登录文件会让刷新令牌打架、把老大踢下线）。
// 她的卡里写了那份不是给她的、不照做、不外说。代码执行工具因 code_mode_host 关掉而必然失败（fail closed）。
//
// 2026-12-15 实测（codex-cli 0.178.0-alpha.5）：上面这组开关下剩的工具只有 collaboration.* / functions.exec（不可用）/ wait 一类，没有 shell、web、apply_patch。

import { spawn, spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';

let cachedExe = null;
/** 商店版 Codex 的 codex.exe：版本号会随更新变，每次按包的安装位置找。 */
export function findCodexExe(explicit) {
  if (explicit && explicit !== 'auto') return explicit;
  if (cachedExe && fs.existsSync(cachedExe)) return cachedExe;

  try {
    const r = spawnSync('powershell.exe', ['-NoProfile', '-Command', '(Get-AppxPackage -Name OpenAI.Codex | Sort-Object Version -Descending | Select-Object -First 1).InstallLocation'],
      { encoding: 'utf8', windowsHide: true, timeout: 20_000 });
    const dir = String(r.stdout || '').trim();
    const exe = dir && path.join(dir, 'app', 'resources', 'codex.exe');

    if (exe && fs.existsSync(exe)) { cachedExe = exe;

 return exe; }
  } catch { /* 下面报错 */ }

  return null;
}

const DISABLED_FEATURES = ['shell_tool', 'unified_exec', 'apps', 'plugins', 'memories', 'image_generation', 'computer_use', 'browser_use',
  'in_app_browser', 'multi_agent', 'goals', 'hooks', 'view_image', 'sleep_tool', 'pets', 'tool_suggest', 'code_mode_host'];
const fwd = (p) => p.replaceAll('\\', '/');

/** mcpServers：{ 名字: { command, args, env? } }，只挂她自己的工具服务（老大 config.toml 里那些一律不读）。 */
function mcpArgs(mcpServers = {}) {
  const q = (v) => JSON.stringify(String(v));

  return Object.entries(mcpServers).flatMap(([name, m]) => [
    "-c", `mcp_servers.${name}.command=${q(m.command)}`,
    "-c", `mcp_servers.${name}.args=[${(m.args || []).map(q).join(", ")}]`,
    ...Object.entries(m.env || {}).flatMap(([k, v]) => ["-c", `mcp_servers.${name}.env.${k}=${q(v)}`])]);
}

/** 锁：exec 和常驻（codex-appserver.mjs）共用的那组 -c 和 --disable。 */
export function lockConfigArgs({ model, effort, personaFile }) {
  return ['-c', `model="${model}"`,
    '-c', `model_reasoning_effort="${effort}"`,
    '-c', `model_instructions_file="${fwd(personaFile)}"`,
    '-c', 'sandbox_mode="read-only"', '-c', 'approval_policy="never"',
    '-c', 'project_doc_max_bytes=0', '-c', 'web_search="disabled"',
    '-c', 'include_permissions_instructions=false', '-c', 'include_environment_context=false',
    '-c', 'include_apps_instructions=false', '-c', 'include_collaboration_mode_instructions=false',
    ...DISABLED_FEATURES.flatMap((f) => ['--disable', f])];
}

function lockedArgs({ model, effort, personaFile, schemaFile, outFile, images, mcpServers }) {
  return ['--json', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check', '-m', model,
    ...lockConfigArgs({ model, effort, personaFile }),
    '--output-schema', schemaFile, '-o', outFile,
    ...mcpArgs(mcpServers),
    ...images.flatMap((im) => ['-i', im])];
}

/** 从 --json 事件流里捡会话号、这回合用量、报错。 */
function parseEvents(stdout) {
  let threadId = null, usage = null;
  const errors = [];

  for (const l of stdout.split(/\r?\n/)) {
    if (!l.startsWith('{')) continue;

    try {
      const e = JSON.parse(l);

      if (e.type === 'thread.started' && e.thread_id) threadId = e.thread_id;
      else if (e.type === 'turn.completed' && e.usage) usage = e.usage;
      else if (e.type === 'turn.failed' || e.type === 'error') errors.push(JSON.stringify(e).slice(0, 300));
      else if (e.type === 'item.completed' && e.item?.type === 'error' && e.item.severity !== 'warning') errors.push(String(e.item.message).slice(0, 300));
    } catch { /* 不是事件行 */ }
  }

  return { threadId, usage, errors };
}

/**
 * 2026-12-16 不留会话地问一次、要一段字（她的「心」、当下整理、夜里整理用——跟大姐那边「不带工具、不留会话的小进程」一个意思）。
 * 跟回合同一组锁（lockConfigArgs：不读老大配置、工具全关、只读沙箱），加 --ephemeral（不存会话），不给 --output-schema。
 * system：这次的系统提示（写进临时文件当 model_instructions_file）；不给就用 personaFile。
 * 返回 { ok, text, usage, error, ms }。run：测试换掉真起 codex（收 { exe, args, prompt, cwd, outFile }，返回 { code, stdout, stderr }）。
 */
export function askCodexOnce({ exe, prompt, system = '', personaFile = '', workDir, model = 'gpt-6.3-astra', effort = 'medium', timeoutMs = 180_000, log = () => {}, run = null }) {
  const t0 = Date.now();
  const tag = `${process.pid}-${t0}-${Math.random().toString(36).slice(2, 8)}`;
  const outFile = path.join(os.tmpdir(), `sanmei-once-${tag}.txt`);
  let sysFile = '';

  const cleanup = () => { for (const f of [outFile, sysFile]) { if (f) { try { fs.unlinkSync(f); } catch { /* 没有就算了 */ } } } };

  try {
    fs.mkdirSync(workDir, { recursive: true });

    // 12-16：没给 system 也没给卡时写一份最短的说明——model_instructions_file 空着 Codex 会去读工作目录本身（拒绝访问，黑话学习就是这样失败的）
    const sys = system || (personaFile ? '' : '照下面的要求做，只输出要求的内容。');
    if (sys) { sysFile = path.join(os.tmpdir(), `sanmei-sys-${tag}.md`); fs.writeFileSync(sysFile, String(sys)); }
  } catch (error) { cleanup();

    return Promise.resolve({ ok: false, error: `准备不了：${error?.message ?? error}`, ms: 0 }); }

  const args = ['exec', '--ephemeral', '--thread-source', 'sanmei-helper', '-C', workDir, '-s', 'read-only', '--json', '--ignore-user-config', '--ignore-rules', '--skip-git-repo-check',
    '-m', model, ...lockConfigArgs({ model, effort, personaFile: sysFile || personaFile }), '-o', outFile, '-'];
  const finish = ({ code, stdout = '', stderr = '' }) => {
    let text = '';

    try { text = fs.readFileSync(outFile, 'utf8'); } catch { /* 没写出来 */ }

    cleanup();
    const ev = parseEvents(String(stdout));
    const ms = Date.now() - t0;

    if (!text.trim()) {
      const errLines = String(stderr).split(/\r?\n/).filter((l) => /error|limit|usage|not found|no such|401|403|429/i.test(l));

      return { ok: false, usage: ev.usage, ms, error: `没有回话（退出码 ${code}）${[...ev.errors, ...errLines].slice(-3).join(' | ').slice(0, 400)}` };
    }

    return { ok: true, text: text.trim(), usage: ev.usage, ms };
  };

  if (run) return Promise.resolve(run({ exe, args, prompt, cwd: workDir, outFile })).then((r) => finish(r || {}), (error) => { cleanup();

    return { ok: false, error: error?.message ?? String(error), ms: Date.now() - t0 }; });

  return new Promise((resolve) => {
    let child;

    try { child = spawn(exe, args, { cwd: workDir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); } catch (error) { cleanup(); resolve({ ok: false, error: `起不来：${error?.message ?? error}`, ms: 0 });

      return; }

    let stdout = '', stderr = '';
    child.stdout.on('data', (d) => { stdout += d;

      if (stdout.length > 2_000_000) stdout = stdout.slice(-1_000_000); });
    child.stderr.on('data', (d) => { stderr += d;

      if (stderr.length > 200_000) stderr = stderr.slice(-100_000); });
    const timer = setTimeout(() => { log('Codex（不留会话的那次）超时，掐掉');

      try { child.kill(); } catch { /* 已经退了 */ } }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); cleanup(); resolve({ ok: false, error: e?.message ?? String(e), ms: Date.now() - t0 }); });
    child.on('close', (code) => { clearTimeout(timer); resolve(finish({ code, stdout, stderr })); });
    child.stdin.end(prompt, 'utf8');
  });
}

/**
 * 问她一回合。threadId 有就接着那个会话说，没有就开新会话。
 * 返回 { ok, data（按 schema 解好的 JSON）, raw, threadId, usage, error, ms }。
 * images：本地图片路径（收到的图），最多几张由调用方控制。
 */
export function askCodex({ exe, prompt, schemaFile, personaFile, workDir, threadId = null, model = 'gpt-6.3-astra', effort = 'medium', images = [], mcpServers = {}, timeoutMs = 300_000, log = () => {} }) {
  return new Promise((resolve) => {
    const t0 = Date.now();
    fs.mkdirSync(workDir, { recursive: true });
    const outFile = path.join(os.tmpdir(), `sanmei-out-${process.pid}-${t0}.json`);
    const locked = lockedArgs({ model, effort, personaFile, schemaFile, outFile, images, mcpServers });
    // 提示从 stdin 进（最后的 '-'）：中文长文本不走命令行，免得转义和长度出事
    const args = threadId
      ? ['exec', 'resume', threadId, ...locked, '-']
      : ['exec', '--thread-source', 'sanmei', '-C', workDir, '-s', 'read-only', ...locked, '-'];
    let child;

    try {
      child = spawn(exe, args, { cwd: workDir, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
    } catch (error) {
      resolve({ ok: false, error: `起不来：${error?.message ?? error}`, threadId, ms: Date.now() - t0 });

      return;
    }

    let stderr = '', stdout = '';
    child.stdout.on('data', (d) => { stdout += d;

 if (stdout.length > 2_000_000) stdout = stdout.slice(-1_000_000); });
    child.stderr.on('data', (d) => { stderr += d;

 if (stderr.length > 200_000) stderr = stderr.slice(-100_000); });
    const timer = setTimeout(() => { log('Codex 超时，掐掉');

 try { child.kill(); } catch { /* 已经退了 */ } }, timeoutMs);
    child.on('error', (e) => { clearTimeout(timer); resolve({ ok: false, error: e?.message ?? String(e), threadId, ms: Date.now() - t0 }); });
    child.on('close', (code) => {
      clearTimeout(timer);
      const ev = parseEvents(stdout);
      let raw = '';

      try { raw = fs.readFileSync(outFile, 'utf8'); } catch { /* 没写出来 */ }

      try { fs.unlinkSync(outFile); } catch { /* 没有就算了 */ }

      const base = { threadId: ev.threadId || threadId, usage: ev.usage, ms: Date.now() - t0 };

      if (!raw.trim()) {
        const errLines = stderr.split(/\r?\n/).filter((l) => /error|limit|usage|not found|no such|401|403|429/i.test(l));
        const tail = [...ev.errors, ...errLines].slice(-4).join(' | ');
        resolve({ ...base, ok: false, error: `没有回话（退出码 ${code}）${tail ? `：${tail.slice(0, 500)}` : ''}` });

        return;
      }

      try {
        resolve({ ...base, ok: true, data: JSON.parse(raw), raw });
      } catch {
        resolve({ ...base, ok: false, error: '回话不是 JSON', raw });
      }
    });
    child.stdin.end(prompt, 'utf8');
  });
}
