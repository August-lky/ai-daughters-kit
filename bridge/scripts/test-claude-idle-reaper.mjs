// 闲置释放：怎么算空闲、绝不碰的名单。kill 默认是会抛错的假函数，进程号全是假的，碰不到真进程。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { assertKillable, busySessions, DEFAULT_CONFIG, descendantsOf, findMetaFile, isDesktopSessionRoot, isNeverKill, judgeEntry, judgeMeta, judgeProcesses, lastActivityMs, releaseSession, runOnce, summaryLine } from './claude-idle-reaper.mjs';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

const NOW = 1_800_000_000_000;
const HOURS = 3_600_000;
const FAKE_BASE = 900_000_000; // 真实系统里不会有这么大的进程号
const SESSION = 'local_aaaaaaaa-0000-0000-0000-000000000001';
const START = '134384000000000000';

const appMain = { pid: FAKE_BASE, ppid: 1, name: 'claude.exe', cmd: String.raw`"C:\Program Files\WindowsApps\Claude_3\app\Claude.exe" `, start: '1', mem: 0 };
const sessionProc = { pid: FAKE_BASE + 1, ppid: FAKE_BASE, name: 'claude.exe', cmd: String.raw`C:\Users\x\AppData\Roaming\Claude\claude-code\2\claude.exe --output-format stream-json --verbose --input-format stream-json --resume=abc`, start: START, mem: 600 * 1024 * 1024 };
const child = (n, name, cmd, ppid = sessionProc.pid) => ({ pid: FAKE_BASE + 100 + n, ppid, name, cmd, start: `${5000 + n}`, mem: 100 * 1024 * 1024 });

const REAL_MCP = [
  child(1, 'dotnet.exe', String.raw`dotnet C:\Users\x\mcp-tools\sharplens-patched\SharpLensMcp.dll`),
  child(2, 'node.exe', String.raw`C:\x\node.exe C:\x\node_modules\smart-code-reviewer-mcp\dist\index.js`),
  child(3, 'cmd.exe', 'cmd /c npx -y code-review-mcp'),
  child(4, 'cmd.exe', 'cmd /c npx -y agent-quality-loop'),
  child(5, 'codebase-memory-mcp.exe', 'C:/x/codebase-memory-mcp.exe'),
  child(6, 'conhost.exe', String.raw`\??\C:\Windows\system32\conhost.exe 0x4`),
  child(7, 'uvx.exe', 'uvx windows-mcp serve'),
  child(8, 'uvx.exe', 'uvx --from git+https://gitee.com/xt765/mcp_documents_reader --with mcp<2 mcp_documents_reader'),
  child(9, 'cmd.exe', String.raw`C:\Windows\system32\cmd.exe /d /s /c "npx ^"-y^" ^"metavr^" ^"mcp^" ^"server^""`),
  child(10, 'relay_win.exe', String.raw`C:\x\.unity\relay\relay_win.exe --mcp --project-path E:\MyGame`),
  child(11, 'cmd.exe', 'cmd /c mcp-codebase-intelligence'),
];

const goodEntry = (over = {}) => ({ pid: sessionProc.pid, sessionId: 'cli-1', cwd: String.raw`E:\x`, kind: 'interactive', entrypoint: 'claude-desktop', hostSessionId: SESSION, status: 'idle', statusUpdatedAt: NOW - 5 * HOURS, procStart: START, ...over });
const goodMeta = (over = {}) => ({ title: '测试会话', lastActivityAt: NOW - 5 * HOURS, lastTurnEdgeAt: NOW - 5 * HOURS, ...over });
const throwingKill = (pid) => { throw new Error(`这条用例不该结束进程：${pid}`); };

function fakeDeps(over = {}) {
  const procs = over.procs ?? [appMain, sessionProc, ...REAL_MCP];

  return {
    now: () => NOW,
    readConfig: () => ({}),
    readEntries: () => [goodEntry()],
    readEntry: () => goodEntry(),
    readMeta: () => goodMeta(),
    hasHeldInput: () => false,
    readActivity: () => ({ mtimeMs: NOW - 5 * HOURS, hasCron: false }),
    listProcesses: async () => procs,
    selfChain: () => new Set(),
    kill: throwingKill,
    sleep: async () => {},
    log: () => {},
    ...over,
  };
}

async function expectKeep(over, pattern) {
  const { rows } = await runOnce(fakeDeps(over));
  assert.equal(rows.length, 1);
  assert.equal(rows[0].release, false, `应该不动，实际：${rows[0].reason}`);
  assert.match(rows[0].reason, pattern);
}

{
  assert.equal(judgeEntry(goodEntry(), DEFAULT_CONFIG), null);

  for (const status of ['busy', 'waiting', undefined]) assert.match(judgeEntry(goodEntry({ status }), DEFAULT_CONFIG), /状态是/);

  assert.match(judgeEntry(goodEntry({ waitingFor: 'approve Bash' }), DEFAULT_CONFIG), /等人/);
  assert.match(judgeEntry(goodEntry({ needs: '要确认' }), DEFAULT_CONFIG), /等人/);
  assert.match(judgeEntry(goodEntry({ tempo: 'blocked' }), DEFAULT_CONFIG), /等人/);
  assert.match(judgeEntry(goodEntry({ spare: true }), DEFAULT_CONFIG), /后台任务/);
  assert.match(judgeEntry(goodEntry({ statusUpdatedAt: undefined }), DEFAULT_CONFIG), /拿不准/);
  assert.match(judgeEntry(goodEntry({ entrypoint: 'sdk-cli' }), DEFAULT_CONFIG), /不是桌面/);
  assert.match(judgeEntry(goodEntry(), { excludeSessions: [SESSION] }), /排除/);
  ok('CLI 状态：只有 idle 且没有等人、后台的信号才算');
}

{
  assert.equal(judgeMeta(goodMeta()), null);
  assert.match(judgeMeta(null), /拿不准/);
  const waiting = [
    { turnWrapUp: { needsUser: '要不要上传' } },
    { postTurnSummary: { status_category: 'blocked' } },
    { postTurnSummary: { status_category: 'need_input' } },
    { postTurnSummary: { status_category: 'completed', needs_action: '头显实测' } },
    { interruptedAwaitingPerson: true },
  ];

  for (const m of waiting) assert.match(judgeMeta(goodMeta(m)), /等老大/);
  for (const m of [{ scheduledTaskId: 't' }, { dispatchParentId: 'p' }, { remoteControlSpawn: {} }, { remoteControlUserEnabled: true }, { steeredByRemoteClient: true }, { pendingLoopWakeup: {} }, { activeCronJobs: { a: 1 } }, { isArchived: true }, { sendsHeldAfterError: [1] }]) {
    assert.ok(judgeMeta(goodMeta(m)), `应该不动：${JSON.stringify(m)}`);
  }

  assert.equal(judgeMeta(goodMeta({ postTurnSummary: { status_category: 'review_ready' } })), null);
  // --loose（老大手动叫清理）：手动开过、等老大回答的也放；计划任务、手机开的、定时唤醒照旧不动
  assert.equal(judgeMeta(goodMeta({ remoteControlUserEnabled: true }), { loose: true }), null);
  assert.equal(judgeMeta(goodMeta({ turnWrapUp: { needsUser: true } }), { loose: true }), null);
  assert.ok(judgeMeta(goodMeta({ scheduledTaskId: 'x' }), { loose: true }));
  assert.ok(judgeMeta(goodMeta({ remoteControlSpawn: true }), { loose: true }));
  ok('元数据：等老大回答、计划任务、手机开的、定时唤醒都不动');
}

{
  const entry = goodEntry({ statusUpdatedAt: NOW - HOURS });
  assert.equal(lastActivityMs(entry, goodMeta({ lastFocusedAt: NOW - 1000 }), 0), NOW - 1000);
  assert.equal(lastActivityMs(entry, goodMeta(), NOW - 2000), NOW - 2000);
  await expectKeep({ readEntries: () => [goodEntry({ statusUpdatedAt: NOW - HOURS })] }, /才闲 60 分钟/);
  await expectKeep({ readActivity: () => ({ mtimeMs: NOW - 60_000, hasCron: false }) }, /才闲 1 分钟/);
  await expectKeep({ readMeta: () => goodMeta({ lastFocusedAt: NOW - 60_000 }) }, /才闲 1 分钟/);
  await expectKeep({ readActivity: () => null }, /拿不准/);
  await expectKeep({ readActivity: () => ({ mtimeMs: 0, hasCron: true }) }, /定时任务/);
  await expectKeep({ hasHeldInput: () => true }, /没发出去/);
  await expectKeep({ readConfig: () => ({ idleMinutes: 600 }) }, /才闲 300 分钟/);
  ok('门槛：最新的活动时间算数（状态、会话记录、子代理、后台任务、点开过），门槛可配');
}

{
  const atLimit = await runOnce(fakeDeps({ readEntries: () => [goodEntry({ statusUpdatedAt: NOW - 2 * HOURS })], readEntry: () => goodEntry({ statusUpdatedAt: NOW - 2 * HOURS }), readMeta: () => goodMeta({ lastActivityAt: 0, lastTurnEdgeAt: 0 }), readActivity: () => ({ mtimeMs: 0, hasCron: false }) }), { dryRun: true });
  assert.equal(atLimit.rows[0].release, true);
  ok('刚好到默认 2 小时门槛才算闲够');
}

{
  const entries = [goodEntry(), goodEntry({ hostSessionId: 'local_child', status: 'busy' })];
  const metas = { local_child: { spawnedFrom: { sessionId: 'local_mid', sideSession: true } }, local_mid: { spawnedFrom: { sessionId: SESSION, sideSession: true } } };
  const busy = busySessions(entries, (id) => metas[id]);
  assert.deepEqual([...busy].sort(), [SESSION, 'local_child', 'local_mid'].sort());
  const { rows } = await runOnce(fakeDeps({ readEntries: () => entries, readMeta: (id) => metas[id] ?? goodMeta() }));
  assert.match(rows.find((r) => r.sessionId === SESSION).reason, /子会话还在跑/);
  ok('子会话还在跑：一路往上的发起者都不动');
}

{
  for (const proc of [
    { name: 'DSH Tauri.exe', cmd: 'x' }, { name: 'deepseek-harness-desktop.exe', cmd: 'x' }, { name: 'msedge.exe', cmd: '--remote-debugging-port=9227' },
    { name: 'msedge.exe', cmd: '--remote-debugging-port=9228' }, { name: 'QQ.exe', cmd: 'x' }, { name: 'QQEX.exe', cmd: 'x' }, { name: 'Unity.exe', cmd: 'x' },
    { name: 'Unity Hub.exe', cmd: 'x' }, { name: 'relay_win.exe', cmd: 'relay_win.exe --mcp' }, { name: 'node.exe', cmd: 'node src/bridge.js' },
    { name: 'node.exe', cmd: String.raw`node E:\qq-bridge\src\bridge.js` }, { name: 'node.exe', cmd: 'node sister/sister.mjs' }, { name: 'node.exe', cmd: 'node sister/qq-mcp.mjs' },
    { name: 'node.exe', cmd: String.raw`node C:\Users\x\.dsh\profiles\tauri\browser-host.mjs` }, { name: 'node.exe', cmd: String.raw`node E:\SnowLuma\index.mjs` },
    { name: 'python.exe', cmd: 'python service.py' }, { name: 'python.exe', cmd: String.raw`python -X utf8 -m dlolib --home E:\qq-bridge\library` }, { name: 'python.exe', cmd: String.raw`python E:\qq-bridge\brain\meme_pinyin.py` },
  ]) {
    const named = { pid: 7, start: '1', ...proc };
    assert.equal(isNeverKill(named), true, `${proc.name} ${proc.cmd}`);
    assert.throws(() => assertKillable(named, [named]), /绝不碰/);
  }

  assert.equal(isNeverKill({ name: 'node.exe', cmd: String.raw`node C:\npm-cache\code-review-mcp\dist\index.js` }), false);
  assert.throws(() => assertKillable({ pid: 8, start: '1', name: 'node.exe', cmd: 'x' }, []), /不在会话进程树里/);
  assert.throws(() => assertKillable({ pid: 8, start: '2', name: 'node.exe', cmd: 'x' }, [{ pid: 8, start: '1', name: 'node.exe', cmd: 'x' }]), /不在会话进程树里/);
  ok('绝不碰的名单：DSH、桥接、姐姐、两个 Edge、browser-host、SnowLuma、QQ、Unity、relay_win、记忆/语音/图书馆；进程号被复用也拒绝');
}

{
  for (const bad of [
    child(20, 'msedge.exe', 'msedge --remote-debugging-port=9227'),
    child(21, 'node.exe', String.raw`node E:\qq-bridge\src\bridge.js`),
    child(22, 'python.exe', 'python service.py', REAL_MCP[0].pid),
    child(23, 'Unity.exe', 'Unity.exe -projectPath x', REAL_MCP[2].pid),
  ]) {
    await expectKeep({ procs: [appMain, sessionProc, ...REAL_MCP, bad] }, /不能碰/);
  }

  await expectKeep({ procs: [appMain, sessionProc, ...REAL_MCP, child(24, 'bash.exe', String.raw`"C:\Program Files\Git\bin\bash.exe" -c "sleep 999"`)] }, /有命令在跑/);
  await expectKeep({ procs: [appMain, sessionProc, ...REAL_MCP, child(25, 'powershell.exe', 'powershell -File x.ps1', REAL_MCP[1].pid)] }, /有命令在跑/);
  await expectKeep({ procs: [appMain, sessionProc, ...REAL_MCP, child(26, 'cmd.exe', 'cmd.exe /d /s /c ""chcp.com" 65001 >nul & powershell.exe -c mcp"')] }, /不认识/);
  await expectKeep({ procs: [appMain, sessionProc, ...REAL_MCP, child(27, 'python.exe', 'python train.py')] }, /不认识/);
  const allowed = await runOnce(fakeDeps({ readConfig: () => ({ extraMcpPatterns: [String.raw`train\.py`] }), procs: [appMain, sessionProc, child(27, 'python.exe', 'python train.py')] }), { dryRun: true });
  assert.equal(allowed.rows[0].release, true);
  ok('进程树里有不能碰的、有命令在跑、有不认识的子进程：整个会话不动');
}

{
  const sisterParent = { pid: FAKE_BASE + 2, ppid: 1, name: 'node.exe', cmd: 'node sister.mjs', start: '2', mem: 0 };
  const sisterClaude = { pid: FAKE_BASE + 3, ppid: sisterParent.pid, name: 'claude.exe', cmd: String.raw`C:\Packages\Claude\claude.exe -p --model x --output-format stream-json --input-format stream-json`, start: START, mem: 0 };
  assert.equal(isDesktopSessionRoot(sisterClaude, [sisterParent, sisterClaude]), false);
  assert.equal(isDesktopSessionRoot({ ...sisterClaude, cmd: sessionProc.cmd }, [sisterParent, sisterClaude]), false);
  assert.equal(isDesktopSessionRoot(sessionProc, [appMain, sessionProc]), true);
  const renderer = { ...appMain, pid: FAKE_BASE + 4, cmd: 'Claude.exe --type=renderer' };
  assert.equal(isDesktopSessionRoot({ ...sessionProc, ppid: renderer.pid }, [renderer]), false);
  assert.match(judgeProcesses(goodEntry(), [sessionProc], new Set(), DEFAULT_CONFIG).reason, /不是桌面程序/);
  await expectKeep({ readEntries: () => [goodEntry({ procStart: '134384999999999999' })] }, /被复用/);
  await expectKeep({ selfChain: () => new Set([sessionProc.pid]) }, /本脚本/);
  await expectKeep({ procs: [appMain] }, /已经没了/);
  ok('姐姐的 claude.exe、进程号复用、脚本所在的会话都不算目标');
}

{
  const never = await runOnce(fakeDeps({ readConfig: () => ({ enabled: false }) }));
  assert.equal(never.disabled, true);
  const dry = await runOnce(fakeDeps(), { dryRun: true });
  assert.equal(dry.rows[0].release, true);
  assert.equal(dry.rows[0].processes, undefined);
  const other = await runOnce(fakeDeps(), { only: 'local_other' });
  assert.deepEqual(other.rows, []);
  const changed = await runOnce(fakeDeps({ readEntry: () => goodEntry({ status: 'busy' }) }));
  assert.match(changed.rows[0].reason, /动手前状态变了/);
  const gone = await runOnce(fakeDeps({ readEntry: () => null }));
  assert.match(gone.rows[0].reason, /动手前状态变了/);
  ok('关掉、只看不动、--only、动手前状态变了：都走不到 kill');
}

{
  const crash = await runOnce(fakeDeps({ listProcesses: async () => { throw new Error('WMI 超时'); } }));
  assert.equal(crash.rows[0].release, false);
  assert.match(crash.rows[0].reason, /出错，不动/);
  ok('查进程出错：不动，写日志');
}

{
  const killed = [];
  const logs = [];
  const survivor = REAL_MCP[2];
  const relay = REAL_MCP[9];
  const grand = child(30, 'node.exe', String.raw`node C:\npm-cache\code-review-mcp\dist\index.js`, survivor.pid);
  const before = [appMain, sessionProc, ...REAL_MCP, grand];
  let round = 0;
  const { rows } = await runOnce(fakeDeps({
    procs: before,
    listProcesses: async () => (round++ === 0 ? before : [appMain, survivor, grand, relay]),
    kill: (pid) => killed.push(pid),
    log: (l) => logs.push(l),
  }));
  assert.equal(rows[0].release, true);
  assert.deepEqual(killed, [sessionProc.pid, survivor.pid, grand.pid]);
  assert.ok(!killed.includes(relay.pid));
  assert.ok(!killed.includes(appMain.pid));
  assert.equal(rows[0].relayLeft, 1);
  assert.equal(logs.length, 1);
  assert.ok(logs[0].includes(SESSION) && logs[0].includes('闲了 300 分钟') && /private=\d+MB/.test(logs[0]));
  ok('释放：先结束 claude.exe，再收不理 stdin 的残留，relay_win 和桌面程序不碰，日志写清楚');
}

{
  const reused = child(40, 'node.exe', 'node mcp.js');
  const killed = [];
  await releaseSession({ root: sessionProc, tree: [reused] }, {
    kill: (pid) => killed.push(pid),
    sleep: async () => {},
    listProcesses: async () => [{ ...reused, start: 'changed' }],
  });
  assert.deepEqual(killed, [sessionProc.pid]);
  assert.deepEqual(descendantsOf([appMain, sessionProc, reused], appMain.pid).map((p) => p.pid), [sessionProc.pid, reused.pid]);
  ok('残留的进程号被别的进程复用：不结束');
}

{
  const a = child(50, 'node.exe', 'node mcp-a.js');
  const b = child(51, 'node.exe', 'node mcp-b.js');
  const killed = [];
  const result = await releaseSession({ root: sessionProc, tree: [a, b] }, {
    kill: (pid) => {
      if (pid === a.pid) throw new Error('taskkill: not found');

      killed.push(pid);
    },
    sleep: async () => {},
    listProcesses: async () => [a, b],
  });
  assert.deepEqual(killed, [sessionProc.pid, b.pid]);
  assert.equal(result.swept, 1);
  const logs = [];
  const { rows } = await runOnce(fakeDeps({ kill: (pid) => { throw new Error(`结束 ${pid} 失败`); }, log: (l) => logs.push(l) }));
  assert.equal(rows[0].release, false);
  assert.match(rows[0].reason, /出错，不动/);
  assert.match(logs[0], /^error /);
  ok('残留已自己退了：跳过接着收；claude.exe 本体结束失败才算没释放');
}

{
  // 计划任务不在 MSIX 打包环境里：%APPDATA% 不重定向，元数据只在 Packages\Claude_*\LocalCache\Roaming 下
  const home = fs.mkdtempSync(path.join(os.tmpdir(), 'idle-reaper-test-'));
  const env = { LOCALAPPDATA: path.join(home, 'Local'), APPDATA: path.join(home, 'Roaming') };
  const write = (base, id, mtime) => {
    const dir = path.join(base, 'Claude', 'claude-code-sessions', 'acc', 'org');
    fs.mkdirSync(dir, { recursive: true });
    const file = path.join(dir, `${id}.json`);
    fs.writeFileSync(file, '{}');
    fs.utimesSync(file, mtime, mtime);

    return file;
  };

  const packaged = path.join(env.LOCALAPPDATA, 'Packages', 'Claude_abc', 'LocalCache', 'Roaming');

  try {
    assert.equal(findMetaFile('local_x', env), null);
    const inPackage = write(packaged, 'local_x', new Date(2000));
    assert.equal(findMetaFile('local_x', env), inPackage);
    write(env.APPDATA, 'local_x', new Date(1000));
    assert.equal(findMetaFile('local_x', env), inPackage);
    const onlyRoaming = write(env.APPDATA, 'local_y', new Date(1000));
    assert.equal(findMetaFile('local_y', env), onlyRoaming);
    assert.equal(findMetaFile('local_z', env), null);
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }

  ok('元数据：打包目录和 %APPDATA% 都找，同一个会话取最新的，找不到才算拿不准');
}

{
  const rows = [{ release: true, reason: '闲了 130 分钟' }, { release: false, reason: '找不到会话元数据，拿不准' }, { release: false, reason: '出错，不动：x' }, { release: false, reason: '才闲 3 分钟' }];
  assert.equal(summaryLine(rows), 'run checked=4 released=1 uncertain=2');
  assert.match(summaryLine(rows, { before: { commitUsedGB: '120' }, after: { commitUsedGB: '100' } }), /released=1 uncertain=2 before=\{"commitUsedGB":"120"\} after=\{"commitUsedGB":"100"\}$/);
  ok('每轮一行日志：拿不准的数量看得出来');
}

{
  // 第一个会话判完时钟已过 7 分钟：第二个不再判、不再动手，留给下一轮
  let clock = NOW;
  const { rows } = await runOnce(fakeDeps({
    now: () => clock,
    readEntries: () => [goodEntry({ hostSessionId: 'local_a' }), goodEntry({ hostSessionId: 'local_b', pid: 900_000_099 })],
    readActivity: () => { clock = NOW + 7 * 60_000;

 return { mtimeMs: NOW - 5 * HOURS, hasCron: true }; },
  }));
  assert.match(rows[0].reason, /定时任务/);
  assert.equal(rows[1].release, false);
  assert.match(rows[1].reason, /时间到了/);
  ok('一轮超时后不再放新的会话');
}

// 2026-11-11：桌面程序搬到 %LOCALAPPDATA%\Claude-Data\<档案>\claude-code-sessions 以后也找得到
{
  const local = fs.mkdtempSync(path.join(os.tmpdir(), 'reaper-data-'));
  const env = { LOCALAPPDATA: local, APPDATA: path.join(local, 'none') };
  assert.equal(findMetaFile('local_y', env), null);
  const dir = path.join(local, 'Claude-Data', 'claude_abc', 'claude-code-sessions', 'acct', 'org');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, 'local_y.json');
  fs.writeFileSync(file, '{"isArchived":false}');
  assert.equal(findMetaFile('local_y', env), file);
  fs.rmSync(local, { recursive: true, force: true });
  ok('桌面程序新的数据位置（Claude-Data）里的会话元数据也找得到');
}

console.log(`\n全部通过：${passed} 组`);
