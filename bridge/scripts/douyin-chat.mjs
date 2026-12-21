#!/usr/bin/env node
// 抖音私信自动回复：重启后核对它真在跑，走插件设置页同样的接口。给 scripts/restart-dsh.sh 用：
//   node scripts/douyin-chat.mjs ensure  → chat-autostart.json 想开（wanted 不是 false）时，确认回复进程心跳新鲜；
//        不新鲜就等旧锁心跳过 60 秒（插件按这条线判死锁），再 /chat/start，等它真跑起来再退出。
// 2026-10-31：重启后 chat-loop.lock 停在旧心跳（12:27:33），进程号却还活着，自启动报「另一个入口已经运行」，
//   私信一直没人回，手动删锁才好。插件 chat-service.mjs 已加死锁判断（本机补丁 stalechat），这里是重启后的兜底核对。
// 测试用环境变量：DOUYIN_BASE、DOUYIN_CHAT_AUTOSTART、DOUYIN_CHAT_TIMEOUT_MS、DOUYIN_CHAT_POLL_MS。
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

const BASE = process.env.DOUYIN_BASE || 'http://127.0.0.1:3080/api/douyin-browser';
const AUTOSTART = process.env.DOUYIN_CHAT_AUTOSTART || path.join(os.homedir(), '.dsh/profiles/tauri/node_modules/dsh-douyin-browser-local/state/chat-autostart.json');
const TIMEOUT_MS = Number(process.env.DOUYIN_CHAT_TIMEOUT_MS) || 5 * 60_000;
const POLL_MS = Number(process.env.DOUYIN_CHAT_POLL_MS) || 5000;
// 2026-12-07 老爹：抖音 Edge 刷了才开。Edge 没开着就不替她开私信（私信跟着 Edge 走，她刷的时候插件自己开）。测试给 DOUYIN_EDGE_PORT=skip 跳过这一查。
const EDGE_PORT = process.env.DOUYIN_EDGE_PORT || '9227';
async function edgeUp() {
  if (EDGE_PORT === 'skip') return true;
  for (const host of ['127.0.0.1', '[::1]']) {
    try { if ((await fetch(`http://${host}:${EDGE_PORT}/json/version`, { signal: AbortSignal.timeout(2000) })).ok) return true; } catch { /* 换个地址再问 */ }
  }
  return false;
}
const STALE_MS = 60_000; // 跟插件 chat-service.mjs 的 STALE_HEARTBEAT_MS 一致
const RETRY_START_MS = 45_000; // 两次 /chat/start 至少隔这么久，别一直戳

const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });
async function state() {
  const response = await fetch(`${BASE}/state`, { signal: AbortSignal.timeout(10_000) });
  return response.json();
}
// 默认想开（跟插件 chatAutostart.wanted() 一样）：读不到也算想开，主人明确停过（wanted:false）才不管。
const wanted = () => { try { return JSON.parse(fs.readFileSync(AUTOSTART, 'utf8')).wanted !== false; } catch { return true; } };
const heartbeatAge = (worker) => { const beat = Date.parse(worker?.heartbeatAt); return Number.isFinite(beat) ? Date.now() - beat : Infinity; };
function describeLock(worker, age) {
  if (!worker) return '没有回复进程';
  return Number.isFinite(age) ? `旧锁心跳停了 ${Math.round(age / 1000)} 秒` : '旧锁心跳读不出时间';
}

/** 发一次 /chat/start，返回给人看的结果。 */
async function startChat(token) {
  try {
    const response = await fetch(`${BASE}/chat/start`, { method: 'POST', headers: { 'content-type': 'application/json', 'x-douyin-settings-token': token }, body: '{}', signal: AbortSignal.timeout(120_000) });
    const body = await response.json().catch(() => ({}));
    return response.ok ? '/chat/start 已发' : `/chat/start ${response.status}：${body.error || ''}`;
  } catch (error) { return `/chat/start 没应答（${error.message}）`; }
}

/** 看一眼现状：ok=在跑；wait=有活着的持有者、心跳没到死锁线；start=该开了。 */
function judge(chat) {
  const worker = chat?.worker, age = heartbeatAge(worker);
  if (chat?.running && worker?.heartbeatFresh) return { verdict: 'ok' };
  // 锁的持有者活着、心跳还没到死锁线：正在启动 / 停止，或者自启动还在重试，先等。
  if (worker?.alive && age < STALE_MS) return { verdict: 'wait', note: `锁心跳 ${Math.round(age / 1000)} 秒前（${worker.status || '?'}），等着` };
  return { verdict: 'start', note: describeLock(worker, age) };
}

async function ensure() {
  if (!wanted()) { console.log('私信自动回复：主人停过，不自动开'); return; }
  if (!(await edgeUp())) { console.log('私信自动回复：抖音 Edge 没开着（她没在刷），不替她开'); return; }
  const deadline = Date.now() + TIMEOUT_MS;
  let lastStartAt = 0, lastNote = '';
  while (Date.now() < deadline) {
    let s;
    try { s = await state(); } catch (error) { lastNote = `DSH 还没应答（${error.message}）`; await sleep(POLL_MS); continue; }
    const { verdict, note } = judge(s.chat);
    if (verdict === 'ok') { console.log('私信自动回复：在跑，心跳新鲜'); return; }
    if (verdict === 'wait') lastNote = note;
    else if (Date.now() - lastStartAt >= RETRY_START_MS) {
      lastStartAt = Date.now();
      lastNote = await startChat(s.token);
      console.log(`私信自动回复：${note}，${lastNote}`);
    }
    await sleep(POLL_MS);
  }
  console.log(`私信自动回复：没接上（${lastNote || '超时'}）`);
  process.exitCode = 1;
}

const cmd = process.argv[2];
if (cmd === 'ensure') await ensure();
else { console.log('用法：node scripts/douyin-chat.mjs ensure'); process.exitCode = 2; }
