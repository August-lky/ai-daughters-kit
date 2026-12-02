// Claude 桌面会话的闲置释放：会话闲够久了就结束它的进程和 MCP，会话和记录都留着，下次打开自动 --resume。
// 状态来自 CLI 写的 ~/.claude/sessions/<pid>.json 和桌面程序的会话元数据；拿不准一律不动。
// 用法：node scripts/claude-idle-reaper.mjs once|status|install|uninstall|on|off [--dry-run] [--only <会话id>] [--idle-minutes N] [--loose]
// --loose：老大手动叫清理时用，「老大手动开过 / 在等老大回答」的闲置会话也放（计划任务不带）。
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';

const SCRIPT_DIR = path.dirname(fileURLToPath(import.meta.url));
const CONFIG_FILE = path.join(SCRIPT_DIR, 'claude-idle-reaper.config.json');
const LOG_FILE = path.join(SCRIPT_DIR, '..', 'logs', 'claude-idle-reaper.log');
const VBS_FILE = path.join(SCRIPT_DIR, 'claude-idle-reaper-hidden.vbs');
const TASK_NAME = 'ClaudeIdleReaper';
const LOG_MAX_BYTES = 1024 * 1024;
const TRANSCRIPT_MAX_BYTES = 256 * 1024 * 1024;
const SETTLE_MS = 6000; // 大多数 MCP 在 stdin 关掉后几秒内自己退
const RUN_BUDGET_MS = 6 * 60_000; // 到点不再放新的，留给下一轮，不等计划任务硬杀（它只杀 wscript，node 会变孤儿接着跑）
const START_SLACK_TICKS = 20_000n; // procStart 和 WMI 的启动时间精度不同，差 2 毫秒内算同一个进程

export const DEFAULT_CONFIG = { enabled: true, idleMinutes: 120, excludeSessions: [], extraMcpPatterns: [] };

// 绝不结束的进程。只有会话自己进程树里的进程才可能被结束，这份名单是再加一道闸。
const NEVER_KILL_NAME = /^(?:DSH Tauri|deepseek-harness-desktop|msedge|msedgewebview2|Unity.*|QQ.*|relay_win|SnowLuma.*)\.exe$/i;
const NEVER_KILL_CMD = /bridge\.js|sister\.mjs|qq-mcp\.mjs|browser-host|remote-debugging-port=922[78]|snowluma|service\.py|qq-bridge|dlolib|[\\/]\.dsh[\\/]/i;
const SHELL_NAME = /^(?:bash|sh|powershell|pwsh)\.exe$/i;
const SHELL_CMD = /powershell|pwsh|bash\.exe|chcp/i;
const MCP_CMD = [/\bnpx\b.*-y/i, /mcp/i];

const lower = (s) => String(s ?? '').toLowerCase();

export function isNeverKill(proc) {
  return NEVER_KILL_NAME.test(proc.name ?? '') || NEVER_KILL_CMD.test(proc.cmd ?? '');
}

// 会话自带的 relay_win --mcp 是 MCP，会随 stdin 关闭自己退；它可以在树里，但脚本不结束它。
function isOwnRelay(proc) {
  return lower(proc.name) === 'relay_win.exe' && /--mcp\b/.test(proc.cmd ?? '');
}

function isKnownMcpChild(proc, cfg) {
  if (lower(proc.name) === 'conhost.exe' || isOwnRelay(proc)) return true;

  const cmd = proc.cmd ?? '';

  if (SHELL_CMD.test(cmd)) return false;

  const extra = (cfg.extraMcpPatterns ?? []).map((p) => new RegExp(p, 'i'));

  return [...MCP_CMD, ...extra].some((re) => re.test(cmd));
}

export function descendantsOf(procs, rootPid) {
  const out = [];
  const queue = [rootPid];
  const seen = new Set(queue);

  while (queue.length > 0) {
    const parent = queue.shift();

    for (const p of procs) {
      if (p.ppid === parent && !seen.has(p.pid)) {
        seen.add(p.pid);
        out.push(p);
        queue.push(p.pid);
      }
    }
  }

  return out;
}

// 姐姐的 claude.exe 是 sister.mjs 带的（-p），桌面会话的父进程是桌面程序主进程。
export function isDesktopSessionRoot(proc, procs) {
  const cmd = proc?.cmd ?? '';

  if (lower(proc?.name) !== 'claude.exe' || !/--input-format stream-json/.test(cmd) || /\s-p\s/.test(cmd)) return false;

  const parent = procs.find((p) => p.pid === proc.ppid);

  return lower(parent?.name) === 'claude.exe' && !/--type=|claude-code|stream-json/.test(parent?.cmd ?? '');
}

function startMatches(procStart, start) {
  try {
    const diff = BigInt(procStart) - BigInt(start);

    return (diff < 0n ? -diff : diff) <= START_SLACK_TICKS;
  } catch {
    return false;
  }
}

const ENTRY_KEEP = [
  [(e) => e.entrypoint !== 'claude-desktop' || e.kind !== 'interactive' || !(e.hostSessionId ?? '').startsWith('local_'), () => '不是桌面会话'],
  [(e, cfg) => (cfg.excludeSessions ?? []).includes(e.hostSessionId), () => '配置里排除了'],
  [(e) => e.status !== 'idle', (e) => `状态是 ${e.status ?? '未知'}`],
  [(e) => e.waitingFor || e.needs || e.tempo === 'blocked', () => '在等人'],
  [(e) => e.spare || e.jobId || e.parkedJobId, () => '后台任务进程'],
  [(e) => !Number.isFinite(e.statusUpdatedAt), () => '状态时间缺失，拿不准'],
];

// CLI 状态这一层：返回不动的理由，能动返回 null。
export function judgeEntry(entry, cfg) {
  const hit = ENTRY_KEEP.find(([test]) => test(entry, cfg));

  return hit ? hit[1](entry) : null;
}

const META_KEEP = [
  [(m) => m.isArchived, '已归档'],
  [(m) => m.turnWrapUp?.needsUser, '在等老大回答', 'loose'],
  [(m) => ['blocked', 'need_input'].includes(m.postTurnSummary?.status_category), '在等老大处理', 'loose'],
  [(m) => m.postTurnSummary?.needs_action, '在等老大处理', 'loose'],
  [(m) => m.interruptedAwaitingPerson, '被打断时正在等老大', 'loose'],
  [(m) => m.scheduledTaskId || m.dispatchParentId || m.dispatchParentOrigin, '计划任务或派发来的会话'],
  [(m) => m.remoteControlSpawn || m.remoteControlDescendant, '从手机或网页开的会话'],
  [(m) => m.remoteControlUserEnabled || m.remoteControlUserRequested || m.steeredByRemoteClient, '老大手动开过或用过远程控制', 'loose'],
  [(m) => m.pendingLoopWakeup || Object.keys(m.activeCronJobs ?? {}).length > 0, '有定时唤醒'],
  [(m) => (m.sendsHeldAfterError?.length ?? 0) > 0, '有积压的消息'],
];

// loose（老大手动叫清理时用 --loose）：标了 loose 的几条不拦，闲够了照样放。
export function judgeMeta(meta, { loose = false } = {}) {
  if (!meta) return '找不到会话元数据，拿不准';

  const hit = META_KEEP.find(([test, , tag]) => !(loose && tag === 'loose') && test(meta));

  return hit ? hit[1] : null;
}

// 进程这一层：要么返回 { reason }，要么返回能结束的 { root, tree }。
export function judgeProcesses(entry, procs, selfChain, cfg) {
  const root = procs.find((p) => p.pid === entry.pid);

  if (!root) return { reason: '进程已经没了' };
  if (!startMatches(entry.procStart, root.start)) return { reason: '进程号对不上（可能被复用），拿不准' };
  if (!isDesktopSessionRoot(root, procs)) return { reason: '不是桌面程序带起来的会话进程' };
  if (selfChain.has(root.pid)) return { reason: '本脚本就跑在这个会话里' };

  const tree = descendantsOf(procs, root.pid);
  const blocked = tree.find((p) => isNeverKill(p) && !isOwnRelay(p));

  if (blocked) return { reason: `进程树里有不能碰的进程：${blocked.name}` };

  const shell = tree.find((p) => SHELL_NAME.test(p.name ?? ''));

  if (shell) return { reason: `有命令在跑：${shell.name}` };

  const unknown = tree.filter((p) => p.ppid === root.pid).find((p) => !isKnownMcpChild(p, cfg));

  if (unknown) return { reason: `有不认识的子进程：${unknown.name}` };

  return { root, tree };
}

export function lastActivityMs(entry, meta, fileMtimeMs) {
  const metaTimes = ['lastActivityAt', 'lastTurnEdgeAt', 'latestUserFrameAt', 'lastFocusedAt'].map((k) => meta?.[k] ?? 0);

  return Math.max(entry.statusUpdatedAt ?? 0, fileMtimeMs ?? 0, ...metaTimes);
}

// 还在跑的会话和它往上的发起者都算在等子会话，不释放。
export function busySessions(entries, readMeta) {
  const busy = new Set();

  for (const e of entries) {
    if (e.status === 'idle' || !e.hostSessionId) continue;

    let id = e.hostSessionId;

    for (let depth = 0; id && depth < 8 && !busy.has(id); depth++) {
      busy.add(id);
      const from = readMeta(id)?.spawnedFrom;
      id = from?.sideSession ? from.sessionId : null;
    }
  }

  return busy;
}

export function assertKillable(proc, tree) {
  if (!tree.some((p) => p.pid === proc.pid && p.start === proc.start)) throw new Error(`拒绝结束：${proc.pid} 不在会话进程树里`);
  if (isNeverKill(proc)) throw new Error(`拒绝结束：${proc.name} 在绝不碰的名单里`);
}

// 只结束 claude.exe 本体（不带 /T），等 MCP 自己退；剩下不理 stdin 的逐个结束，relay_win 不动。
export async function releaseSession({ root, tree }, deps) {
  const all = [root, ...tree];
  assertKillable(root, all);
  deps.kill(root.pid);
  await deps.sleep(SETTLE_MS);
  const now = await deps.listProcesses();
  const survivors = tree.filter((p) => now.some((n) => n.pid === p.pid && n.start === p.start));
  const relayLeft = survivors.filter(isNeverKill);
  const swept = survivors.filter((p) => !isNeverKill(p));

  let sweptCount = 0;

  for (const p of swept) {
    assertKillable(p, all);

    try {
      deps.kill(p.pid);
      sweptCount++;
    } catch {
      // 上一个残留结束时，它的子进程常常跟着退了，taskkill 找不到不算错
    }
  }

  const privateMB = Math.round(all.reduce((sum, p) => sum + (p.mem ?? 0), 0) / 1024 / 1024);

  return { privateMB, processes: all.length, swept: sweptCount, relayLeft: relayLeft.length };
}

function judgeBeforeProcesses(entry, ctx, now) {
  const reason = judgeEntry(entry, ctx.cfg);

  if (reason) return { reason };

  const meta = ctx.deps.readMeta(entry.hostSessionId);
  const metaReason = judgeMeta(meta, { loose: ctx.cfg.loose === true });

  if (metaReason) return { reason: metaReason, meta };
  if (ctx.busy.has(entry.hostSessionId)) return { reason: '它的子会话还在跑', meta };
  if (ctx.deps.hasHeldInput(entry.hostSessionId)) return { reason: '有没发出去的消息', meta };

  const files = ctx.deps.readActivity(entry);

  if (!files) return { reason: '找不到会话记录，拿不准', meta };

  const idleMs = now - lastActivityMs(entry, meta, files.mtimeMs);

  if (idleMs < ctx.cfg.idleMinutes * 60_000) return { reason: `才闲 ${Math.round(idleMs / 60_000)} 分钟`, meta };
  if (files.hasCron) return { reason: '会话里建过定时任务', meta };

  return { meta, idleMinutes: Math.round(idleMs / 60_000) };
}

async function handleEntry(entry, ctx) {
  const row = { sessionId: entry.hostSessionId, pid: entry.pid, release: false };
  const pre = judgeBeforeProcesses(entry, ctx, ctx.deps.now());
  row.title = pre.meta?.title;

  if (pre.reason) return { ...row, reason: pre.reason };

  const procs = await ctx.deps.listProcesses();
  const judged = judgeProcesses(entry, procs, ctx.deps.selfChain(procs), ctx.cfg);

  if (judged.reason) return { ...row, reason: judged.reason };

  const why = `闲了 ${pre.idleMinutes} 分钟`;

  if (ctx.dryRun) return { ...row, release: true, reason: why };

  const fresh = ctx.deps.readEntry(entry.pid);

  if (!fresh || fresh.status !== 'idle' || fresh.statusUpdatedAt !== entry.statusUpdatedAt) return { ...row, reason: '动手前状态变了' };

  const result = await releaseSession(judged, ctx.deps);
  ctx.deps.log(`released ${row.sessionId} 「${row.title ?? ''}」 ${why} private=${result.privateMB}MB processes=${result.processes} swept=${result.swept} relayLeft=${result.relayLeft} pid=${entry.pid}`);

  return { ...row, release: true, reason: why, ...result };
}

export async function runOnce(deps, opts = {}) {
  const cfg = { ...DEFAULT_CONFIG, ...deps.readConfig(), ...opts.overrides };

  if (!cfg.enabled && !opts.dryRun) return { disabled: true, rows: [] };

  const entries = deps.readEntries();
  const ctx = { cfg, deps, dryRun: Boolean(opts.dryRun), busy: busySessions(entries, deps.readMeta) };
  const rows = [];
  const started = deps.now();

  for (const entry of entries) {
    if (entry.entrypoint !== 'claude-desktop') continue;
    if (opts.only && entry.hostSessionId !== opts.only) continue;

    if (deps.now() - started > RUN_BUDGET_MS) {
      rows.push({ sessionId: entry.hostSessionId, pid: entry.pid, release: false, reason: '这轮时间到了，下轮再看' });
      continue;
    }

    try {
      rows.push(await handleEntry(entry, ctx));
    } catch (error) {
      deps.log(`error ${entry.hostSessionId}: ${error.message}`);
      rows.push({ sessionId: entry.hostSessionId, pid: entry.pid, release: false, reason: `出错，不动：${error.message}` });
    }
  }

  return { rows };
}

// —— 下面是碰真实文件和进程的部分，测试不用 ——

function readJson(file) {
  try {
    return JSON.parse(fs.readFileSync(file, 'utf8'));
  } catch {
    return null;
  }
}

function isAlive(pid) {
  try {
    process.kill(pid, 0);

    return true;
  } catch {
    return false;
  }
}

// 这个脚本能结束进程，系统程序都用绝对路径，不走 PATH。
const SYSTEM32 = path.join(process.env.SystemRoot ?? String.raw`C:\Windows`, 'System32');

function powershell(script, timeout = 180_000) {
  const full = `[Console]::OutputEncoding=[Text.Encoding]::UTF8;${script}`;

  return execFileSync(path.join(SYSTEM32, 'WindowsPowerShell', 'v1.0', 'powershell.exe'), ['-NoProfile', '-NonInteractive', '-Command', full], { encoding: 'utf8', timeout, maxBuffer: 128 * 1024 * 1024, windowsHide: true });
}

function listProcessesReal() {
  const out = powershell("Get-CimInstance Win32_Process | Where-Object {$_.CreationDate} | ForEach-Object { [pscustomobject]@{pid=[int]$_.ProcessId;ppid=[int]$_.ParentProcessId;name=$_.Name;cmd=$_.CommandLine;start=$_.CreationDate.ToFileTimeUtc().ToString();mem=[int64]$_.PrivatePageCount} } | ConvertTo-Json -Compress");

  return JSON.parse(out);
}

function memoryReal() {
  const out = powershell('$o=Get-CimInstance Win32_OperatingSystem; "{0:N1} {1:N1}" -f ($o.FreePhysicalMemory/1MB),(($o.TotalVirtualMemorySize-$o.FreeVirtualMemory)/1MB)');
  const [physFreeGB, commitUsedGB] = out.trim().split(' ');

  return { physFreeGB, commitUsedGB };
}

function subdirs(dir) {
  try {
    return fs.readdirSync(dir, { withFileTypes: true }).filter((d) => d.isDirectory()).map((d) => d.name);
  } catch {
    return [];
  }
}

// Claude 是 MSIX 打包版，元数据真正放在 Packages\Claude_*\LocalCache\Roaming 下。
// 打包环境里读 %APPDATA% 会被重定向过去，计划任务不在打包环境里，读不到，所以两处都找。
// 2026-11-11：桌面程序更新后搬到了 %LOCALAPPDATA%\Claude-Data\<档案>\claude-code-sessions，旧的两处都找不到，
// 25 个会话里 20 个「找不到会话元数据，拿不准」，一个都没释放（那天抖音浏览器因为整机内存满连着超时）。新旧都找。
export function sessionRoots(env = process.env) {
  const packages = path.join(env.LOCALAPPDATA ?? '', 'Packages');
  const packaged = subdirs(packages).filter((name) => name.startsWith('Claude_')).map((name) => path.join(packages, name, 'LocalCache', 'Roaming'));
  const dataHome = path.join(env.LOCALAPPDATA ?? '', 'Claude-Data');
  const profiles = subdirs(dataHome).map((name) => path.join(dataHome, name, 'claude-code-sessions'));

  return [...profiles, ...[...packaged, env.APPDATA ?? ''].map((base) => path.join(base, 'Claude', 'claude-code-sessions'))];
}

export function findMetaFile(id, env = process.env) {
  let best = null;

  for (const root of sessionRoots(env)) {
    for (const account of subdirs(root)) {
      for (const org of subdirs(path.join(root, account))) {
        const file = path.join(root, account, org, `${id}.json`);
        const stat = fs.statSync(file, { throwIfNoEntry: false });

        if (stat && (!best || stat.mtimeMs > best.mtimeMs)) best = { file, mtimeMs: stat.mtimeMs };
      }
    }
  }

  return best?.file ?? null;
}

function newestMtime(dir, depth = 3) {
  let newest = 0;
  let items = [];

  try {
    items = fs.readdirSync(dir, { withFileTypes: true });
  } catch {
    return 0;
  }

  for (const item of items) {
    const p = path.join(dir, item.name);

    if (!item.isDirectory()) newest = Math.max(newest, fs.statSync(p, { throwIfNoEntry: false })?.mtimeMs ?? 0);
    else if (depth > 0) newest = Math.max(newest, newestMtime(p, depth - 1));
  }

  return newest;
}

const slugOf = (cwd) => String(cwd ?? '').replaceAll(/[^a-z0-9]/gi, '-');

function findTranscript(entry) {
  const projects = path.join(os.homedir(), '.claude', 'projects');
  const direct = path.join(projects, slugOf(entry.cwd), `${entry.sessionId}.jsonl`);

  if (fs.existsSync(direct)) return direct;

  for (const dir of fs.readdirSync(projects)) {
    const file = path.join(projects, dir, `${entry.sessionId}.jsonl`);

    if (fs.existsSync(file)) return file;
  }

  return null;
}

// 会话记录、子代理记录、后台任务输出，最新的那个修改时间。CronCreate 只在内存里，只能从记录里看。
function readActivityReal(entry) {
  const transcript = findTranscript(entry);

  if (!transcript) return null;

  const stat = fs.statSync(transcript);
  const sub = newestMtime(path.join(path.dirname(transcript), entry.sessionId));
  const tasks = newestMtime(path.join(os.tmpdir(), 'claude', slugOf(entry.cwd), entry.sessionId, 'tasks'));
  const hasCron = stat.size > TRANSCRIPT_MAX_BYTES || fs.readFileSync(transcript, 'latin1').includes('"name":"CronCreate"');

  return { mtimeMs: Math.max(stat.mtimeMs, sub, tasks), hasCron };
}

function readEntryReal(pid) {
  const entry = readJson(path.join(os.homedir(), '.claude', 'sessions', `${pid}.json`));

  return entry && entry.pid === pid && isAlive(pid) ? entry : null;
}

function readEntriesReal() {
  const dir = path.join(os.homedir(), '.claude', 'sessions');
  const pids = fs.readdirSync(dir).map((f) => /^(\d+)\.json$/.exec(f)?.[1]).filter(Boolean).map(Number);

  return pids.map(readEntryReal).filter(Boolean);
}

function selfChainReal(procs) {
  const chain = new Set();
  let cur = process.pid;

  while (cur && !chain.has(cur)) {
    chain.add(cur);
    cur = procs.find((p) => p.pid === cur)?.ppid;
  }

  return chain;
}

function logReal(line) {
  fs.mkdirSync(path.dirname(LOG_FILE), { recursive: true });

  if ((fs.statSync(LOG_FILE, { throwIfNoEntry: false })?.size ?? 0) > LOG_MAX_BYTES) fs.renameSync(LOG_FILE, `${LOG_FILE}.1`);

  fs.appendFileSync(LOG_FILE, `${new Date().toISOString()} ${line}\n`);
}

function realDeps() {
  return {
    now: () => Date.now(),
    readConfig: () => readJson(CONFIG_FILE) ?? {},
    readEntries: readEntriesReal,
    readEntry: readEntryReal,
    readMeta: (id) => { const f = findMetaFile(id);

 return f ? readJson(f) : null; },
    hasHeldInput: (id) => { const f = findMetaFile(id);

 return Boolean(f) && fs.existsSync(path.join(path.dirname(f), 'waiting-input', `${id}.json`)); },
    readActivity: readActivityReal,
    listProcesses: async () => listProcessesReal(),
    selfChain: selfChainReal,
    kill: (pid) => execFileSync(path.join(SYSTEM32, 'taskkill.exe'), ['/PID', String(pid), '/F'], { stdio: 'ignore', windowsHide: true }),
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    log: logReal,
  };
}

function setEnabled(enabled) {
  const cfg = { ...DEFAULT_CONFIG, ...readJson(CONFIG_FILE), enabled };
  fs.writeFileSync(CONFIG_FILE, `${JSON.stringify(cfg, null, 2)}\n`);
  console.log(`已${enabled ? '打开' : '关掉'}：${CONFIG_FILE}`);
}

function install() {
  if (!fs.existsSync(CONFIG_FILE)) setEnabled(true);

  // 计划任务默认优先级 7（低于正常）：机器越卡越抢不到 CPU，正好是最需要释放的时候。5 是正常。
  powershell(`$a=New-ScheduledTaskAction -Execute 'wscript.exe' -Argument '"${VBS_FILE}"';$t=New-ScheduledTaskTrigger -Once -At (Get-Date) -RepetitionInterval (New-TimeSpan -Minutes 10);$s=New-ScheduledTaskSettingsSet -AllowStartIfOnBatteries -DontStopIfGoingOnBatteries -StartWhenAvailable -MultipleInstances IgnoreNew -Priority 5 -ExecutionTimeLimit (New-TimeSpan -Minutes 15);Register-ScheduledTask -TaskName '${TASK_NAME}' -Action $a -Trigger $t -Settings $s -Force | Out-Null`);
  console.log(`已加计划任务 ${TASK_NAME}，每 10 分钟查一次。撤销：node scripts/claude-idle-reaper.mjs uninstall`);
}

function uninstall() {
  powershell(`Unregister-ScheduledTask -TaskName '${TASK_NAME}' -Confirm:$false`);
  console.log(`已删计划任务 ${TASK_NAME}。脚本和日志还在。`);
}

function parseArgs(argv) {
  const only = argv.includes('--only') ? argv[argv.indexOf('--only') + 1] : undefined;
  const minutes = argv.includes('--idle-minutes') ? Number(argv[argv.indexOf('--idle-minutes') + 1]) : undefined;

  return { only, dryRun: argv.includes('--dry-run'), overrides: { ...(Number.isFinite(minutes) ? { idleMinutes: minutes } : {}), ...(argv.includes('--loose') ? { loose: true } : {}) } };
}

function printRows(rows) {
  for (const r of rows) console.log(`${r.release ? '释放' : '不动'}  ${r.sessionId}  ${r.reason}  「${r.title ?? ''}」`);
}

// 每轮都留一行：全都“拿不准”时一个也不会放，日志里得看得出来。
export function summaryLine(rows, memory) {
  const released = rows.filter((r) => r.release).length;
  const uncertain = rows.filter((r) => /拿不准|出错/.test(r.reason ?? '')).length;
  const mem = memory ? ` before=${JSON.stringify(memory.before)} after=${JSON.stringify(memory.after)}` : '';

  return `run checked=${rows.length} released=${released} uncertain=${uncertain}${mem}`;
}

// 没有闲够的会话时不起 PowerShell：Claude 没开的时候只读几个文件就退。内存也是真要动手时才量。
async function runAndLog(opts) {
  const deps = realDeps();
  let before = null;
  const realKill = deps.kill;
  deps.kill = (pid) => {
    before ??= memoryReal();
    realKill(pid);
  };

  console.log('正在检查空闲会话，结果跑完才显示，每释放一个大约要 1 分钟，窗口先别关……');

  const { rows, disabled } = await runOnce(deps, opts);

  if (disabled) console.log('已关掉（配置 enabled=false），什么都没做。');

  printRows(rows);

  if (!opts.dryRun && !disabled && rows.length > 0) deps.log(summaryLine(rows, before && { before, after: memoryReal() }));

  console.log(`跑完了：检查 ${rows.length} 个，释放 ${rows.filter((r) => r.release).length} 个。`);
}

async function main(argv) {
  const [command = 'once', ...rest] = argv;
  const opts = parseArgs(rest);
  const actions = {
    once: () => runAndLog(opts),
    status: () => runAndLog({ ...opts, dryRun: true }),
    install,
    uninstall,
    on: () => setEnabled(true),
    off: () => setEnabled(false),
  };

  if (!actions[command]) throw new Error(`不认识的命令：${command}`);

  await actions[command]();
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  main(process.argv.slice(2)).catch((error) => {
    logReal(`fatal ${error.message}`);
    console.error(error.message);
    process.exitCode = 1;
  });
}
