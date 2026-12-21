// 本机补丁（2026-10-24，softpause）：读私信时和刷视频抢页面导致的暂时性错误
// 2026-10-31：「指定联系人已变化或属于群聊」也算——会话列表一时没加载全（刷视频切页面时），白名单里的人在列表里暂时找不到；
//   这一步在发送之前就停了，重读不会发错人。10 分钟内连着 5 次找不到才真暂停（真换了人 / 真是群聊照样停）。
const TRANSIENT_READ_ERROR = /指定联系人已变化或属于群聊|消息窗口已经改变|会话身份发生变化|未成功打开|标题或头像回读|Timeout \d+ms exceeded|不是唯一匹配|没有唯一|位置改变|Target closed|Execution context was destroyed|画面已丢弃/;
// 她睡着没有（桥接的 sleep-state.json；读不到就当醒着，照常看私信）
const SLEEP_STATE_FILE = 'D:/qq-bridge/state/sleep-state.json';
// 本机补丁（2026-12-07，ondemand，备份 .bak-ondemand-1207）：老爹「刷抖音了才打开 Edge」。她闲着时插件写 state/edge-parked.json（见 dsh-plugin.mjs），
// 这时私信服务照常算「在跑」（不停、不重建基线：闲着时来的私信，她下次刷抖音时照常发现、照常回），只是不去碰浏览器（碰了就会把 Edge 拉起来）。
export function parkedNow(stateDir) { try { return JSON.parse(fs.readFileSync(path.join(stateDir, 'edge-parked.json'), 'utf8'))?.parked === true; } catch { return false; } }
function asleepNow() { try { return JSON.parse(fs.readFileSync(SLEEP_STATE_FILE, 'utf8'))?.sleeping === true; } catch { return false; } }
/** 10 分钟内第几次；没到 5 次返回 true（这次先不暂停）。 */
function softRetry(mark, now = Date.now()) {
  mark.transientFails = (mark.transientFails || []).filter((t) => now - t < 10 * 60 * 1000).concat(now);
  return mark.transientFails.length < 5;
}
// ⚠ 本机补丁（2026-11-05，imentry2，备份 chat-service.mjs.bak-imentry2-1105）：整个抖音页面的问题（消息入口出不来、
// 页签离开抖音、专用 Edge 没起来 / 连不上）不是哪个人的会话坏了。原来按联系人算：第一个人撞上记一笔，第二个人
// 「没有找到抖音消息入口」不在暂时性名单里当场暂停，下一轮第一个人也停——两个人一起停住，之后再也不回头看，
// 只能重启 DSH（11-05 12:01 北京那次）。现在：
//   · 页面级错误按「整页」计数（10 分钟内），一轮里撞上就不再挨个试别的联系人，等下一轮；
//   · 攒够 PAGE_FAIL_LIMIT 次才把白名单里还在 ready 的人标成「因页面暂停」（pausedBy: 'page'），原因写清楚；
//   · 因页面暂停的人，每 PAGE_PROBE_MS 打开一次私信面板试试，入口回来了就自动接上（水位不动，期间来的私信照常发现），
//     记 contact.resumed + chat.recovered（桥接见到 chat.recovered 会撤掉「被暂停」的提醒）。
// 2026-11-05 晚（chatpage）：「Target page, context or browser has been closed」也是整页的事（14:27 DSH 重启时 Edge 跟着关了，两个人一起停住），算进来，入口回来就自动接上
const PAGE_LEVEL_ERROR = /没有找到抖音消息入口|专用标签页已离开抖音|专用浏览器启动|无法连接本工具的专用 Edge|调试连接等候|Target page, context or browser has been closed/;
const PAGE_FAIL_LIMIT = 5, PAGE_FAIL_WINDOW_MS = 10 * 60 * 1000, PAGE_PROBE_MS = 60_000;
/** 记一次页面级失败，返回 10 分钟内一共几次。 */
function pageFail(state, now = Date.now()) {
  state.pageFails = (state.pageFails || []).filter((t) => now - t < PAGE_FAIL_WINDOW_MS).concat(now);
  return state.pageFails.length;
}
/** 这个人是不是因为整页的问题停的（新标记 pausedBy:'page'，或升级前留下的同类原因）。有待发回复的不算，那得人看。 */
function pagePaused(mark) {
  return mark?.status === 'paused' && !mark.pending && (mark.pausedBy === 'page' || PAGE_LEVEL_ERROR.test(String(mark.reason || '')));
}
// 本机补丁（2026-11-07，softresume，备份 chat-service.mjs.bak-softresume-1107）：11-07 08:12、08:19（UTC）两个人连着 5 次「未成功打开」被暂停，
// 页面几分钟后就好了，人却一直停着，只能重启；重启又重建基线，把暂停期间的新私信当旧消息跳过。这类错误发生在读会话之前、没有待发回复，
// 冷却后自动接上（水位不动，期间的私信照常发现）。身份类错误（换了人、不唯一）不在这里，照旧等人看。
const SOFT_RESUMABLE_ERROR = /未成功打开|Timeout \d+ms exceeded/;
const SOFT_RESUME_MS = 5 * 60 * 1000;
function softPausedDue(mark, now = Date.now()) {
  return mark?.status === 'paused' && !mark.pending && SOFT_RESUMABLE_ERROR.test(String(mark.reason || '')) && now - (mark.pausedAt || 0) >= SOFT_RESUME_MS;
}
import fs from 'node:fs';
import path from 'node:path';
import { resolveRuntimePaths } from './runtime-paths.mjs';
import { randomUUID } from 'node:crypto';
import { ChatAgent } from './chat-agent.mjs?v=9';
import { loadApiConfig, redact } from './api-agent.mjs';
import { messageFingerprint, messageWatermark, compareMessageWatermark } from './chat-message.mjs';
import { OutboundCoordinator } from './outbound-send.mjs';
import { bumpChatPriority } from './chat-priority.mjs';
import { traceTool } from './tool-timing.mjs';
// 2026-11-07 cardear：卡片视频最多听 12 秒，至少 8 秒才值得听；给读谱留 20 秒（快速模式十几秒的片段约 10 秒）
const CARD_HEAR_SECONDS=12,CARD_HEAR_MIN_SECONDS=8,CARD_SCORE_RESERVE_MS=20000;

const basePolicy = () => ({ version: 1, enabled: false, allowlist: [], dailyReplyLimit: 40 });
const dayKey = () => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date());
const load = (file, fallback) => fs.existsSync(file) ? JSON.parse(fs.readFileSync(file, 'utf8')) : fallback;
const alive = (pid) => { if (!Number.isSafeInteger(pid) || pid < 1) return false; try { process.kill(pid, 0); return true; } catch (error) { return error.code === 'EPERM'; } };
const STALE_HEARTBEAT_MS = 60_000; // 本机补丁 2026-10-31（stalechat）：锁 / guard 超过这么久没动就当死锁，见 worker()
function save(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); const temporary = `${file}.${process.pid}.tmp`; fs.writeFileSync(temporary, JSON.stringify(value, null, 2), { mode: 0o600 }); fs.renameSync(temporary, file); }
function initialize(file, value) { fs.mkdirSync(path.dirname(file), { recursive: true }); let descriptor; try { descriptor = fs.openSync(file, 'wx', 0o600); } catch (error) { if (error.code === 'EEXIST') return; throw error; } try { fs.writeFileSync(descriptor, JSON.stringify(value, null, 2)); } finally { fs.closeSync(descriptor); } }
function recentEvents(file) {
  if (!fs.existsSync(file)) return [];
  const descriptor = fs.openSync(file, 'r');
  try { const size = fs.fstatSync(descriptor).size; const length = Math.min(size, 65_536); const buffer = Buffer.alloc(length); fs.readSync(descriptor, buffer, 0, length, size - length); const lines = buffer.toString('utf8').split('\n'); if (size > length) lines.shift(); return lines.filter(Boolean).flatMap((line) => { try { return [JSON.parse(line)]; } catch { return []; } }).slice(-30); }
  finally { fs.closeSync(descriptor); }
}
// ⚠ 本机补丁（2026-11-05，mutual，备份 chat-service.mjs.bak-five-1105；插件更新会覆盖，要重打，见 D:\qq-bridge\workspace\问题清单.md）：
// 老大定：陌生人不能私信，只有互相关注的才行。原来白名单只认 followed（我关注了对方），单向关注也能进。
// 现在新进白名单的人必须带 mutual:true（configure 只在浏览器读到「相互关注」时才写）；老大（role: owner）和已在名单里的朋友（role: friend）照旧放行。
const mutualOk = (item) => item.mutual === true || item.role === 'owner' || item.role === 'friend';
function validatePolicy(policy) {
  if (!Number.isSafeInteger(policy.dailyReplyLimit) || policy.dailyReplyLimit < 1 || policy.dailyReplyLimit > 200) throw new Error('私信每日请求上限须在 1 至 200 之间。');
  // ⚠ 本机补丁（2026-11-05 晚，three，备份 chat-service.mjs.bak-three-1105）：老大「把克劳德（姐姐的抖音号）加进私信白名单」，上限 2 → 3；互相关注那条照旧
  if (!Array.isArray(policy.allowlist) || policy.allowlist.length > 3 || new Set(policy.allowlist.map((item) => item.id)).size !== policy.allowlist.length) throw new Error('白名单最多三个不同联系人。');
  for (const item of policy.allowlist) if (typeof item.id !== 'string' || !item.id || item.id.length > 500 || item.followed !== true || item.isGroup !== false || !item.verifiedAt) throw new Error('白名单联系人必须已有关注关系与非群聊核对记录。');
  if (!policy.allowlist.every(mutualOk)) throw new Error('白名单联系人必须是互相关注的（陌生人、单向关注不能私信）。');
  return policy;
}
// 本机补丁（2026-11-06，cardid）：一张卡片是什么（号变了也认得出）。有作者、标题、作品号就看这些，什么都没有才看封面。
function cardKey(media) {
  const meta=[media.videoId,media.url,media.title,media.author,media.label];
  return JSON.stringify([media.type,...(meta.some(Boolean)?meta:(media.resources??[]).map(item=>item.resourceRef))]);
}
function messagesOf(snapshot) {
  if (snapshot?.loginRequired || snapshot?.verificationRequired || snapshot?.blocked) throw new Error('抖音私信需要手动登录、验证或解除页面限制。');
  if (!Array.isArray(snapshot?.messages)) throw new Error('没有读到可靠的私信消息列表。');
  const messages = snapshot.messages.map((message) => ({ ...structuredClone(message), sender: message.sender || message.direction }));
  if (messages.some((message) => typeof message.id !== 'string' || !message.id || !['incoming', 'outgoing', 'unknown'].includes(message.sender))) throw new Error('私信消息缺少稳定 ID 或方向，未回复。');
  return messages;
}

// 沿用视频工具的本机配置与直接 API 请求；私信状态及正文只写本机 state。
export class ChatService {
  constructor({ browser, config = loadApiConfig(), agent = new ChatAgent({ config }), stateDir = resolveRuntimePaths().stateDir, pollIntervalMs = 15_000, outboundCoordinator } = {}) {
    if (!browser?.listContacts || !browser?.readConversation || !browser?.sendMessage) throw new Error('缺少私信浏览器控制器。');
    Object.assign(this, { browser, config, agent, stateDir, pollIntervalMs });
    this.outbound = outboundCoordinator ?? new OutboundCoordinator({ stateDir, source: browser.controller?.source === 'dsh-chat' ? 'dsh' : 'api' });
    this.policyFile = path.join(stateDir, 'chat-policy.json');
    this.watermarkFile = path.join(stateDir, 'chat-watermarks.json');
    this.logFile = path.join(stateDir, 'chat-events.jsonl');
    this.lockFile = path.join(stateDir, 'chat-loop.lock'); this.stopFile = path.join(stateDir, 'chat-stop.request.json'); this.guardFile = path.join(stateDir, 'chat-control.guard');
    this.policy = validatePolicy(load(this.policyFile, basePolicy()));
    this.watermarks = load(this.watermarkFile, { version: 1, contacts: {}, days: {} });
    this.running = false; this.busy = false; this.timer = null; this.abort = null; this.starting = null; this.runId = null; this.heartbeat = null; this.ownershipLost = false;
    this.events = [];
    this.cardMemo = new Map(); // 读到过的表情和卡片：号 → { recipientId, key }（cardid）
    if (!fs.existsSync(this.watermarkFile)) initialize(this.watermarkFile, this.watermarks);
    if (!fs.existsSync(this.policyFile)) initialize(this.policyFile, this.policy);
  }

  // 本机补丁（2026-10-24，chatwatch）：后台查私信出错原来被 .catch(() => {}) 整个吞掉——遇到登录/验证码时，
  // 主人的抖音私信就一直收不到，她和主人都不知道。现在按类型记进 chat-events（同一种问题 30 分钟只记一次），
  // 桥接看到 chat.needs_user 会叫醒她；恢复后记一条 chat.recovered。
  notePollError(error) {
    const message = String(error?.message || error || '未知错误').slice(0, 200);
    const type = /登录|验证|限制|手动处理/.test(message) ? 'chat.needs_user' : 'chat.poll_error';
    const now = Date.now(), last = this.pollIssue;
    if (last && last.type === type && now - last.at < 30 * 60 * 1000) return;
    this.pollIssue = { type, at: now };
    try { this.log(type, { message }); } catch { /* 记不下来下一轮再试 */ }
  }
  notePollOk() {
    if (this.pollIssue?.type === 'chat.needs_user') { try { this.log('chat.recovered', { message: '抖音私信后台恢复正常。' }); } catch { /* 下一轮再记 */ } }
    this.pollIssue = null;
  }
  // 2026-11-05 imentry2：页面级失败（见文件头 PAGE_LEVEL_ERROR）。前几次只记一笔等下一轮；攒够了把还 ready 的人标成「因页面暂停」。
  notePageError(error, now = Date.now()) {
    const message = redact(String(error?.message || error || '未知错误').slice(0, 200), [this.config?.apiKey]);
    const count = pageFail(this, now);
    if (/登录|验证/.test(message)) this.notePollError(new Error(message)); // 要人处理的照旧叫 chat.needs_user，桥接会叫醒她
    if (count < PAGE_FAIL_LIMIT) {
      if (count === 1) this.log('chat.page_retry', { message: `${message} 先等下一轮再看（整页的问题，不算哪个人的）。` });
      return { paused: false, count };
    }
    const reason = `${message} 10 分钟里连着 ${count} 次，是整个抖音页面的问题、不是这个人的会话；先停着，每分钟看一次，入口回来就自动接上。`;
    for (const contact of this.policy.allowlist) {
      const mark = this.watermarks.contacts[contact.id];
      if (!mark || mark.status !== 'ready' || mark.pending) continue;
      mark.status = 'paused'; mark.pausedBy = 'page'; mark.reason = reason;
      this.log('contact.paused', { recipientId: contact.id, message: reason });
    }
    this.persist(); this.pageFails = []; this.pageProbeAt = now;
    return { paused: true, count };
  }
  async probePagePaused(signal, now = Date.now()) {
    const waiting = this.policy.allowlist.filter((contact) => pagePaused(this.watermarks.contacts[contact.id]) || softPausedDue(this.watermarks.contacts[contact.id], now));
    if (!waiting.length || now - (this.pageProbeAt || 0) < PAGE_PROBE_MS) return { probed: false, resumed: 0 };
    this.pageProbeAt = now;
    let result;
    try { result = await this.browser.listContacts({ signal, verifyFollowing: false }); }
    catch (error) { if (!signal?.aborted) this.notePollError(error); return { probed: true, resumed: 0 }; }
    if (result?.blocked) return { probed: true, resumed: 0 };
    for (const contact of waiting) {
      const mark = this.watermarks.contacts[contact.id];
      const message = mark.pausedBy === 'page' ? '私信入口回来了，自动接上；停着这段时间的私信下一轮照常发现。' : '暂时打不开的会话过了冷却期，自动接上；停着这段时间的私信下一轮照常发现。';
      mark.status = 'ready'; mark.reason = ''; delete mark.pausedBy; delete mark.pausedAt; delete mark.transientFails;
      this.log('contact.resumed', { recipientId: contact.id, message });
    }
    this.persist(); this.pageFails = [];
    this.log('chat.recovered', { message: '抖音私信入口恢复，暂停的联系人已自动接上。' });
    this.pollIssue = null;
    return { probed: true, resumed: waiting.length };
  }
  log(type, value = {}) {
    const event = redact({ at: new Date().toISOString(), type, ...value }, [this.config?.apiKey]);
    fs.mkdirSync(this.stateDir, { recursive: true });
    fs.appendFileSync(this.logFile, `${JSON.stringify(event)}\n`, { mode: 0o600 });
    this.events.push(event); if (this.events.length > 100) this.events.shift();
  }
  persist() { if (this.ownershipLost) throw new Error('回复进程已失去锁，未覆盖其他入口的水位。'); if (this.runId) this.assertOwned(); save(this.watermarkFile, this.watermarks); }
  control(action) {
    fs.mkdirSync(this.stateDir, { recursive: true });
    const token = randomUUID(); let descriptor;
    // 本机补丁 2026-10-31（stalechat）：这个 guard 只在同步代码里拿一下就放（毫秒级），持有者崩了才会留下；
    // 留下了心跳和开始都会一直「另一个入口正在更新回复锁」。超过 60 秒当死锁放掉。
    try { if (Date.now() - fs.statSync(this.guardFile).mtimeMs > STALE_HEARTBEAT_MS) fs.unlinkSync(this.guardFile); } catch { /* 没有 guard 或已被释放 */ }
    try { descriptor = fs.openSync(this.guardFile, 'wx', 0o600); }
    catch (error) { if (error.code === 'EEXIST') throw Object.assign(new Error('另一个入口正在更新回复锁，或控制锁需要人工核对；未自动删除控制锁。'), { code: 'CHAT_CONTROL_BUSY' }); throw error; }
    try { fs.writeFileSync(descriptor, JSON.stringify({ pid: process.pid, token, createdAt: new Date().toISOString() })); }
    finally { fs.closeSync(descriptor); }
    try { return action(); }
    finally { const current = load(this.guardFile, null); if (current?.token === token && current.pid === process.pid) fs.unlinkSync(this.guardFile); }
  }
  loseOwnership() {
    if (this.ownershipLost) return;
    this.ownershipLost = true; this.running = false;
    clearInterval(this.timer); clearInterval(this.heartbeat); this.timer = null; this.heartbeat = null;
    this.abort?.abort(new Error('回复进程已失去 worker 锁，已停止操作。'));
    this.runId = null;
    this.log('worker.ownership_lost', { message: '已停止旧入口，不改新入口的锁、配置或水位。' });
  }
  assertOwned() { const worker = this.worker(); if (!this.runId || worker?.owned !== true || worker.pid !== process.pid) { this.loseOwnership(); throw new Error('回复进程已失去 worker 锁，未继续操作。'); } return worker; }
  // 本机补丁 2026-10-31（stalechat，备份 chat-service.mjs.bak-stalechat-1031）：进程号还在不等于回复进程还在——锁里记的是 DSH 主进程，
  // 重启后这个进程号还活着（或被别的进程复用），心跳却早就停了，/chat/start 一直报「另一个入口已经运行」（10-31 锁停在 12:27:33，手动删锁才好）。
  // 心跳每秒刷一次，超过 60 秒没动就当死锁：alive=false、stale=true，下次开始时清掉（跟 core.mjs / watch-mode.mjs 的死锁补丁同一个思路）。
  worker() {
    try {
      const worker = load(this.lockFile, null); if (!worker) return null;
      const beat = Date.parse(worker.heartbeatAt), age = Date.now() - (Number.isFinite(beat) ? beat : fs.statSync(this.lockFile).mtimeMs), pidAlive = alive(worker.pid);
      return { ...worker, alive: pidAlive && age < STALE_HEARTBEAT_MS, pidAlive, stale: age >= STALE_HEARTBEAT_MS, heartbeatFresh: age < 10_000, owned: worker.runId === this.runId };
    }
    catch { return fs.existsSync(this.lockFile) ? { alive: Date.now() - fs.statSync(this.lockFile).mtimeMs < 30_000, owned: false, status: 'starting', note: '锁文件尚未写完，暂不启动第二个回复进程。' } : null; }
  }
  acquire() {
    this.control(() => {
      const existing = this.worker();
      if (existing?.alive) throw new Error('另一个入口已经运行私信自动回复；请使用状态或停止工具。');
      if (existing) {
        // 本机补丁 2026-10-31（stalechat）：清死锁时记一笔，事后查得到是谁留下的。
        if (existing.stale) this.log('worker.stale_lock_cleared', { pid: existing.pid, runId: existing.runId, heartbeatAt: existing.heartbeatAt, message: '旧锁心跳超过 60 秒没动，当死锁清掉。' });
        fs.unlinkSync(this.lockFile);
      }
      const descriptor = fs.openSync(this.lockFile, 'wx', 0o600);
      this.runId = randomUUID(); this.ownershipLost = false;
      try { fs.writeFileSync(descriptor, JSON.stringify({ pid: process.pid, runId: this.runId, heartbeatAt: new Date().toISOString(), status: 'starting' })); }
      finally { fs.closeSync(descriptor); }
      this.watermarks = load(this.watermarkFile, { version: 1, contacts: {}, days: {} });
      for (const mark of Object.values(this.watermarks.contacts)) if (mark.status === 'inflight') { mark.status = 'delivery-uncertain'; mark.reason = '上次进程在发送确认前结束，请人工核对。'; }
      this.persist();
    });
    this.heartbeat = setInterval(() => {
      try {
        this.assertOwned();
        const request = load(this.stopFile, null);
        if (request?.targetRunId === this.runId && (this.running || this.starting)) this.stop();
        if (this.runId) this.control(() => { this.assertOwned(); save(this.lockFile, { pid: process.pid, runId: this.runId, heartbeatAt: new Date().toISOString(), status: this.running ? 'running' : this.starting ? 'starting' : 'stopping' }); });
        if (!this.running && !this.busy && !this.starting) this.release();
      } catch (error) { if (error.code !== 'CHAT_CONTROL_BUSY') this.log('worker.control_error', { message: error.message }); }
    }, 1000); this.heartbeat.unref?.();
  }
  release() {
    if (!this.runId || this.busy || this.starting) return;
    try { this.control(() => { this.assertOwned(); const policy = validatePolicy(load(this.policyFile, this.policy)); policy.enabled = false; save(this.policyFile, policy); fs.unlinkSync(this.lockFile); }); }
    catch (error) { if (error.code === 'CHAT_CONTROL_BUSY') return; if (this.ownershipLost) return; throw error; }
    clearInterval(this.heartbeat); this.heartbeat = null; this.runId = null;
  }
  state() {
    const worker = this.worker();
    if (!worker?.owned) { this.policy = validatePolicy(load(this.policyFile, this.policy)); this.watermarks = load(this.watermarkFile, this.watermarks); this.events = recentEvents(this.logFile); }
    return { running: this.running || Boolean(worker?.alive && worker.status === 'running'), starting: Boolean(this.starting || worker?.status === 'starting'), busy: this.busy, worker, coordination: { protocol: 'guard-v1', guardPresent: fs.existsSync(this.guardFile) }, pollSeconds: this.pollIntervalMs / 1000, replyTokens: this.agent.replyTokens ?? 512, policy: this.policy, daily: { date: dayKey(), requests: this.watermarks.days[dayKey()] ?? 0, limit: this.policy.dailyReplyLimit }, contacts: Object.entries(this.watermarks.contacts).filter(([id]) => this.policy.allowlist.some((item) => item.id === id)).map(([id, mark]) => ({ id, status: mark.status, reason: mark.reason || '', pending: mark.pending || null, unanswered: mark.unanswered || [], lastCheckedAt: mark.lastCheckedAt })), events: this.events.slice(-30) };
  }
  async listContacts({ signal } = {}) { return this.browser.listContacts({ verifyFollowing: false, signal }); }
  async readConversation(id, { signal } = {}) {
    const policy = validatePolicy(load(this.policyFile, this.policy));
    if (!policy.allowlist.some((item) => item.id === id)) throw new Error('联系人不在已核对白名单，未读取私信。');
    const snapshot = await this.browser.readConversation(id, { allowed: true, signal });
    for (const item of Array.isArray(snapshot?.messages) ? snapshot.messages : []) {
      if (!item?.media || !item.id) continue;
      this.cardMemo.delete(item.id);
      this.cardMemo.set(item.id, { recipientId: id, key: cardKey(item.media) });
    }
    while (this.cardMemo.size > 500) this.cardMemo.delete(this.cardMemo.keys().next().value);
    return snapshot;
  }
  async videoInspector() {
    this.inspectorPromise??=import('./core.mjs?v=9').then(({BrowserController})=>new BrowserController({source:this.browser.controller?.source==='dsh-chat'?'dsh':'api'}));
    return this.inspectorPromise;
  }
  // 2026-11-07 cardear：录卡片视频一段实际声音（页面里的 video 音轨，跟 douyin_listen 一样），交给 qq-bridge 的读谱快速模式；
  // 读谱里同时跑本机耳朵。全在本机，不往外发。返回 {card, seconds} 或 {error}。
  async hearSharedWork(inspector,{signal,deadline,title=''}) {
    const media=await inspector.getMediaAdapter();
    if(!(await media.settings()).enabled) return {error:'音频开关关着，这次没听声音。'};
    const seconds=Math.min(CARD_HEAR_SECONDS,Math.floor((deadline-Date.now()-CARD_SCORE_RESERVE_MS)/1000));
    if(seconds<CARD_HEAR_MIN_SECONDS) return {error:'打开视频用的时间太长，这次没来得及听声音。'};
    const recorded=await inspector.recordAudioTrack(seconds);
    signal?.throwIfAborted();
    const directory=resolveRuntimePaths().mediaCaptureDir;fs.mkdirSync(directory,{recursive:true});
    const target=path.join(directory,`${randomUUID()}-card.webm`);fs.writeFileSync(target,Buffer.from(recorded.data,'base64'));
    let timer;
    try {
      const {scoreFile}=await import('file:///D:/qq-bridge/src/score.js');
      const left=Math.max(1000,deadline-Date.now());
      const late=new Promise((_,reject)=>{timer=setTimeout(()=>reject(new Error('听得太慢，超时了')),left);});
      const r=await Promise.race([scoreFile(target,{title:String(title).slice(0,60),start:0,seconds,separate:false,image:false,who:'fish',source:'douyin-card',deadline:Date.now()+left}),late]);
      return {card:r.card,seconds};
    } finally {clearTimeout(timer);try{fs.unlinkSync(target);}catch{}}
  }
  async observeMessage(id,messageId,{signal,includeWork=true}={}) {
    const startedAt=Date.now(); // 2026-11-07 cardear：听声音按整个工具 90 秒倒排（见 hearSharedWork）
    // 2026-11-07 cardaudio：诊断，量每一步（见 tool-timing.mjs）
    const step=async(name,run)=>{const started=Date.now();try{const value=await run();traceTool(this.stateDir,{name:`chat_observe:${name}`,source:'chat',queueMs:0,runMs:Date.now()-started});return value;}catch(error){traceTool(this.stateDir,{name:`chat_observe:${name}`,source:'chat',queueMs:0,runMs:Date.now()-started,error});throw error;}};
    const snapshot=await step('read',()=>this.readConversation(id,{signal}));
    const messages=messagesOf(snapshot);
    let message=messages.find(item=>item.id===messageId);
    // 本机补丁（2026-11-06，cardid，老大报的）：号对不上原来也报「没有可识别的卡片」，她拿着旧号试了三回都这句，只能去找老大。
    // 号换了就按卡片内容在窗口里认回来；真认不回来就照实说是怎么回事、下一步怎么办。
    if(!message) {
      const memo=this.cardMemo.get(messageId);
      const same=memo?.recipientId===id?messages.filter(item=>item.media&&cardKey(item.media)===memo.key):[];
      if(!same.length) throw new Error(memo?'这张卡片已经不在私信窗口最近的消息里了，翻不到。可以先用 douyin_chat_read 看看现在读得到哪些，或者请对方再发一次。':'这个消息号已经对不上了（聊天窗口刷新后号会换）。先用 douyin_chat_read 重新读一遍，拿新的 messageId 再看。');
      message=same.at(-1);
      messageId=message.id;
    }
    if(!message.media || message.unsupported) throw new Error('指定消息没有可识别的表情或作品卡片。');
    if(typeof this.browser.captureMessage!=='function') throw new Error('私信画面适配尚未加载，请重新加载插件。');
    // 本机补丁（2026-11-07，cardshot，备份 chat-service.mjs.bak-cardshot-1107）：11-07 05:17 真碰到：页面正常，只是封面截图 5 秒超时，作品号明明有了，她连视频也看不成。
    // 分享作品有链接时，封面截不到就接着看视频，照实说封面没截到；登录、验证这些拦路的照旧停。
    let captured,coverMissing=false;
    try { captured=await step('card',()=>this.browser.captureMessage(id,messageId,{allowed:true,signal})); }
    catch(error) {
      signal?.throwIfAborted();
      if(!includeWork||!['shared-work','shared-comment'].includes(message.media.type)||!message.media.url) throw error; // 2026-11-21 commentshare
      coverMissing=true;
      captured={conversation:{id},messageId,media:message.media,understandingScope:message.media.understandingScope,frames:[]};
    }
    if(captured.loginRequired||captured.verificationRequired||(!coverMissing&&!captured.frames?.length)) throw new Error('没有取得指定消息的画面，请核对登录或验证。');
    const result={...captured,messageId,frames:captured.frames.slice(0,1)};
    if(includeWork && ['shared-work','shared-comment'].includes(message.media.type) && message.media.url) { // 2026-11-21 commentshare：分享评论也去看它来自的视频
      const inspector=await this.videoInspector();
      // 本机补丁（2026-11-07，cardfiber）：10-21 主人定的「她想看就自己开一轮」，这里漏了：轮次过期就只给封面，点开卡片本身又不开新一轮。和 checkVideoLimits 一样先开。
      const limits=inspector.limits().ensureSession(inspector.source)??inspector.limits().state();
      if(!limits.allowed) {result.note=`当前只读取分享卡片封面和网页元数据，未播放作品：${limits.reason}`;return result;}
      try {
        const resolved=await step('resolve',()=>this.browser.openSharedVideo(id,messageId,{allowed:true,signal}));
        result.sharedWork=resolved;
        if(!resolved.url) {result.note=resolved.reason||'分享作品链接未核实，只读取卡片。';return result;}
        if(resolved.isPhotoGallery===true) {result.note='分享的是图文作品；本次只读取卡片封面及核实公开链接，没有播放视频。';return result;}
        await inspector.execute('douyin_open_video',{url:resolved.url},{signal});
        const observed=await inspector.execute('douyin_observe',{seconds:3},{signal,noAudio:true});
        if(observed.state?.video?.id!==resolved.videoId || observed.observation?.videoId!==resolved.videoId) throw new Error('作品采样身份与分享消息不一致。');
        result.frames.push(...(observed.frames??[]).slice(0,3));
        result.sharedWork={...resolved,state:observed.state,observation:observed.observation};
        result.understandingScope='card-cover-and-three-second-video-sampling';
        // 本机补丁（2026-11-07，openednote）：她把 opened:false 读成「卡片没打开」。有作品号时本来就不点卡片，这里说清楚。
        const howOpened=resolved.opened===false?'这次没点卡片，是用卡片里的作品号直接打开的视频，所以 sharedWork.opened 是 false，不是没打开。':'';
        result.note=(coverMissing?'卡片封面这次没截到，这些都是实际作品三秒内的采样；没有音频，不代表看完整条作品。':'第一张是分享卡片，其余是实际作品三秒内的采样；没有音频，不代表看完整条作品。')+howOpened;
        // 本机补丁（2026-11-07，cardear，备份 chat-service.mjs.bak-cardear-1107）：老大「接上耳朵」。11-07 她看主人转来的音符盒视频，
        // 只有画面和字幕，听不出旋律。这里趁视频还在放，录一段实际声音交给本机耳朵：旋律、和弦、调、快慢、歌词和别的声音。
        // 音频开关关着、录不到、时间不够都只少这一段，画面照旧。
        const heard=await step('hear',()=>this.hearSharedWork(inspector,{signal,deadline:startedAt+80000,title:resolved.title||observed.state?.video?.title||''})).catch((error)=>({error:`这次没听成：${String(error?.message||error).slice(0,120)}`}));
        if(heard.card) {result.heard=heard.card;result.note=result.note.replace('没有音频','声音另外听了一段（见 heard）');}
        else if(heard.error) result.note+=heard.error;
        await inspector.execute('douyin_pause',{}, {signal});
      }catch(error) {signal?.throwIfAborted();result.note=`${coverMissing?'卡片封面没截到':'分享卡片已读取'}，作品观察未完成：${redact(error.message,[this.config.apiKey])}`;await inspector.pauseForLimits().catch(()=>{});}
    }
    return result;
  }

  async configure({ recipientIds, dailyReplyLimit = this.policy.dailyReplyLimit } = {}) {
    if (this.running || this.starting || this.busy || this.worker()?.alive) throw new Error('请先停止私信自动回复，再修改白名单或预算。');
    if (!Array.isArray(recipientIds) || recipientIds.length > 3 || recipientIds.some((id) => typeof id !== 'string')) throw new Error('请选择最多三个已关注联系人。'); // 2026-11-05 晚 three
    const result = await this.browser.listContacts({ verifyFollowing: false });
    if (result.blocked || result.loginRequired || result.verificationRequired) throw new Error('请在专用 Edge 完成登录或验证。');
    const allowlist = recipientIds.map((id) => {
      const contact = result.contacts?.find((item) => item.id === id);
      if (!contact || contact.followed !== true || contact.isGroup !== false) throw new Error('所选联系人尚未核对为已关注的个人联系人。');
      return { id, name: contact.name || contact.displayName || '联系人', followed: true, mutual: contact.relationshipEvidence?.label === '相互关注', isGroup: false, verifiedAt: new Date().toISOString(), relationshipEvidence: contact.relationshipEvidence || '浏览器关系回读' };
    });
    const policy = validatePolicy({ version: 1, enabled: false, allowlist, dailyReplyLimit });
    this.acquire();
    try { this.control(() => { this.assertOwned(); this.policy = policy; save(this.policyFile, this.policy); }); this.log('policy.updated', { recipientIds, dailyReplyLimit }); }
    finally { this.release(); }
    return this.state();
  }

  async start({ schedule = true, signal } = {}) {
    signal?.throwIfAborted();
    if (this.running) return this.state();
    if (this.starting) return this.starting;
    this.starting = this.begin(schedule, signal);
    try { return await this.starting; } finally { this.starting = null; if (!this.running) this.release(); }
  }
  setReplyProvider(provider) {
    if (provider !== undefined && typeof provider !== 'function') throw new TypeError('私信回复提供器必须是本机函数。');
    if (this.running || this.starting || this.busy) throw new Error('请先停止私信自动回复，再修改回复提供器。');
    this.agent.replyProvider = provider;
  }
  async begin(schedule, externalSignal) {
    if (!this.config?.apiKey && typeof this.agent.replyProvider !== 'function') throw new Error('没有找到 DeepSeek API Key。');
    // 本机补丁 2026-10-31（stalechat）：拿不到锁原来什么都不记，restart-dsh.sh 干等 4 分钟也等不到 started / start_failed。
    try { this.acquire(); } catch (error) { this.log('service.start_failed', { message: error.message }); throw error; }
    this.policy = validatePolicy(load(this.policyFile, this.policy));
    if (!this.policy.allowlist.length) throw new Error('请先保存核对后的白名单。');
    this.abort = new AbortController(); this.asleepPageAt = 0; // chatkeep：重开以后睡着也马上把私信页挂上
    const externalAbort = () => this.abort.abort(externalSignal.reason || new Error('启动任务已停止。'));
    if (externalSignal?.aborted) externalAbort(); else externalSignal?.addEventListener('abort', externalAbort, { once: true });
    const signal = this.abort.signal;
    try {
      // ⚠ 本机补丁（2026-10-21）：不再靠"读关注列表"确认白名单关系。
      //
      // 上游用 verifyFollowing:true 读抖音的"我的关注"，但抖音改版后那个容器
      // （user-fans-container）不存在了，读出永远为空，followed / isGroup 全变 null，
      // 于是每次 douyin_chat_start 都报「白名单关系当前未确认，未启用自动回复」
      // —— 自动回复从装好到现在一次都没起来过。
      //
      // 这是同一根因的**第三处**（另外两处：video-forward 的收件人核对、设置页的勾选）。
      // 白名单本身仍由 validatePolicy 把关（followed===true / isGroup===false 写在策略里），
      // 这里只保留能可靠读到的**姓名比对**，防止会话 id 对应到了别人。
      const contacts = await this.browser.listContacts({ signal, verifyFollowing: false }); signal.throwIfAborted();
      if (contacts.blocked || contacts.loginRequired || contacts.verificationRequired) throw new Error('抖音私信页面需要手动处理。');
      for (const contact of this.policy.allowlist) {
        const current = contacts.contacts?.find((item) => item.id === contact.id);
        // 2026-11-11 移植 1.4.6（稳定身份优先于昵称）：会话 id 来自网页的会话编号（identitySource=dom-conversation-id）时，
        // 对方改了昵称 id 也不变，是同一个会话；只记一笔 contact.renamed，不再整套私信起不来（10-25～11-05 共 71 次 start_failed 就是这句）。
        // id 由「昵称+头像」算出来的（没有会话编号），改名后 id 就找不到了，照旧报错。白名单文件里的名字不自动改。
        const renamedStable = current && current.identitySource === 'dom-conversation-id' && current.isGroup !== true && current.name && contact.name && current.name !== contact.name;
        if (!current || (current.name && contact.name && current.name !== contact.name && !renamedStable)) throw new Error('白名单联系人的当前身份与固定名单不一致，未启用自动回复。');
        if (renamedStable) this.log('contact.renamed', { recipientId: contact.id, message: '会话编号没变、昵称变了，按同一个会话继续；白名单里的名字没有自动改。' });
        const old = this.watermarks.contacts[contact.id];
        if (['inflight', 'delivery-uncertain'].includes(old?.status)) throw new Error('有发送未确认的联系人，请先人工核对并解除暂停。');
        const snapshot = await this.browser.readConversation(contact.id, { allowed: true, signal }); signal.throwIfAborted();
        const messages = messagesOf(snapshot);
        if ((snapshot.contact?.id || snapshot.conversation?.id) !== contact.id) throw new Error('私信会话身份回读不一致，未启用。');
        const unanswered = [...(old?.unanswered || [])];
        if (old?.pending?.incoming?.length && old.pending.phase !== 'handled-by-user') { unanswered.push({ ...old.pending, skippedAt: new Date().toISOString(), reason: '重新启动时设为旧消息基线，不自动补发，请人工处理。' }); this.log('baseline.skipped_pending', { recipientId: contact.id, pending: old.pending, message: '未答消息保留在本机清单，不自动补发。' }); }
        this.watermarks.contacts[contact.id] = { status: 'ready', seen: messages.map((item) => item.id).slice(-2000), context: [], unanswered: unanswered.slice(-60), startedAt: new Date().toISOString(), lastCheckedAt: new Date().toISOString() };
      }
      this.persist(); signal.throwIfAborted();
      this.control(() => { this.assertOwned(); this.policy.enabled = true; save(this.policyFile, this.policy); save(this.lockFile, { pid: process.pid, runId: this.runId, heartbeatAt: new Date().toISOString(), status: 'running' }); }); this.running = true;
      this.log('service.started', { message: '已建立现有消息基线，只回复此后新收到的私信。' });
      if (schedule) { this.timer = setInterval(() => void this.poll().then(() => this.notePollOk(), (error) => this.notePollError(error)), this.pollIntervalMs); this.timer.unref?.(); }
      return this.state();
    } catch (error) { this.running = false; this.policy.enabled = false; this.log('service.start_failed', { message: error.message }); throw error; }
    finally { externalSignal?.removeEventListener('abort', externalAbort); }
  }
  stop() {
    if (this.ownershipLost) return this.state();
    const worker = this.worker();
    if (this.runId && worker?.owned !== true) { this.loseOwnership(); return this.state(); }
    if (worker?.alive && !worker.owned) {
      if (!worker.runId) throw new Error('另一个入口正在取得锁，请稍后停止。');
      save(this.stopFile, { targetRunId: worker.runId, requestId: randomUUID(), requestedAt: new Date().toISOString() });
      return { ...this.state(), stopping: true, message: '已向当前回复进程发送停止请求。' };
    }
    this.running = false; clearInterval(this.timer); this.timer = null; this.abort?.abort(new Error('用户停止私信自动回复。')); this.policy.enabled = false; this.log('service.stopped'); this.release(); return this.state();
  }
  resumeContact(id) {
    if (this.running || this.starting || this.busy || this.worker()?.alive) throw new Error('请先停止自动回复，再人工解除联系人暂停。');
    this.acquire();
    try { this.control(() => { this.assertOwned(); this.policy = validatePolicy(load(this.policyFile, this.policy)); this.watermarks = load(this.watermarkFile, this.watermarks);
      if (!this.policy.allowlist.some((item) => item.id === id)) throw new Error('联系人不在白名单。');
      const mark = this.watermarks.contacts[id]; if (mark) { mark.status = 'ready'; mark.reason = ''; this.persist(); }
    }); this.log('contact.manually_resolved', { recipientId: id, message: '用户确认已核对发送结果；下次启动将重新建立基线，不重发旧消息。' }); }
    finally { this.release(); }
    return this.state();
  }

  async deliverReply(contact, mark, reply, latest, signal, evidence = {}) {
    // 2026-11-11 移植 1.4.6（发送水位）：带上读取时的时间顺序和最新端证据，重读时顶上补载旧历史不算变化。
    const expectedWatermark = messageWatermark(latest, evidence), expectedContent = expectedWatermark.content;
    let entered = false, delivery;
    try {
      delivery = await this.outbound.run({ recipientId: contact.id, purpose: 'reply', signal }, async () => {
        signal.throwIfAborted(); this.assertOwned();
        const current = await this.browser.readConversation(contact.id, { allowed: true, signal });
        const messages = messagesOf(current);
        if ((current.contact?.id || current.conversation?.id) !== contact.id || !compareMessageWatermark(expectedWatermark, messages, current).matches) {
          mark.pending.phase = 'superseded'; this.persist();
          return { confirmed: false, deliveryUncertain: false, superseded: true };
        }
        entered = true; mark.status = 'inflight'; mark.pending = { ...mark.pending, phase: 'sending', text: reply.text, at: new Date().toISOString() }; this.persist();
        return this.browser.sendMessage(contact.id, reply.text, { allowed: true, signal, expectedMessageIds: latest.map(item => item.id), expectedMessageContent: expectedContent, expectedMessageEvidence: { chronology: expectedWatermark.chronology, latestEndVerified: expectedWatermark.latestEndVerified } });
      });
    } catch (error) {
      if (!entered && error.beforeDelivery && error.code === 'OUTBOUND_BUSY') {
        mark.status = 'ready'; mark.pending = { ...mark.pending, phase: 'outbound-wait', generatedText: reply.text, expectedContent, usage: reply.usage, at: new Date().toISOString() }; this.persist(); this.log('reply.waiting_for_sender', { recipientId: contact.id }); return;
      }
      if (!entered) throw error;
      mark.status = 'delivery-uncertain'; mark.reason = '发送中断或失败，需人工核对；不会自动重发。'; this.persist(); this.log('delivery.uncertain', { recipientId: contact.id, message: error.message }); return;
    }
    if (delivery?.superseded) { this.log('reply.superseded', { recipientId: contact.id }); return; }
    if (delivery?.confirmed !== true || typeof delivery.messageId !== 'string' || !delivery.messageId.trim()) { mark.status = 'delivery-uncertain'; mark.reason = '未取得发送确认，需人工核对；不会自动重发。'; this.persist(); this.log('delivery.uncertain', { recipientId: contact.id }); return; }
    mark.status = 'ready'; mark.reason = ''; mark.context.push({ id: delivery.messageId, sender: 'outgoing', text: reply.text }); mark.context = mark.context.slice(-12);
    mark.seen.push(delivery.messageId); delete mark.pending; this.persist();
    this.log('reply.sent', { recipientId: contact.id, text: reply.text, messageId: delivery.messageId, usage: reply.usage });
  }

  // ⚠ 本机补丁（2026-10-21，非上游代码）：主动给白名单好友发一条私信。
  //
  // 上游只有两路发消息：deliverReply（必须先收到消息）和 spark-service（续火花，
  // 每天最多 2 条且内容是问候）。她想"刷到好玩的就发给主人"做不到，这里补上。
  //
  // 三道闸：
  //   ① 只对已核对的白名单联系人（和自动回复共用同一份，没法临时加人）
  //   ② 自动回复正在跑时拒绝 —— 两条路同时发会乱序
  //   ③ 防失控熔断：每小时 120 条 / 24 小时 1000 条（不是给她的限制，只拦程序 bug 刷屏；见下）
  //
  // 昨天踩过的两个坑这里都避开了：
  //   · 不调 this.assertOwned() —— 那是回复 worker 的锁，主动发送不经过 worker，一调必抛错
  //   · 额度在**发送成功后**才记 —— 失败不占额度，否则三次失败就把额度吃干
  async sendNow(recipientId, text, { signal, clearDraft = false } = {}) {
    const clean = String(text ?? '').trim();
    if (!clean) throw new Error('说什么呢？消息不能为空。');
    if ([...clean].length > 1000) throw new Error('太长了（抖音单条上限 1000 字）。想说的多就分成几条发。');
    // 本机补丁（2026-10-21）：转交模式下服务只收不发，不会和她抢着发，所以运行中也允许她发。
    if ((this.running || this.starting === true) && !this.relayMode()) throw new Error('自动回复正在运行，先停止它再主动发。');
    const contact = this.policy.allowlist.find(item => item.id === recipientId);
    if (!contact) throw new Error('联系人不在已核对的白名单里。先用 douyin_chat_contacts 查 id。');

    const budgetFile = path.join(this.stateDir, 'chat-send-budget.json');
    const now = Date.now();
    // 本机补丁（2026-10-23，主人要求）：不对她做硬性频率限制——风控风险已经在工具说明里告诉她，发多快她自己定。
    // 这里只留一个"熔断器"，数值大到正常聊天碰不到，只为了程序出 bug 死循环刷屏时能停下来。
    const HOUR = 3600000, DAY = 24 * HOUR, MAX_HOUR = 120, MAX_DAY = 1000;
    let recent = [];
    // 只检查额度，不记录 —— 记录放在发送成功之后
    this.control(() => {
      const raw = load(budgetFile, { sent: [] });
      recent = (Array.isArray(raw?.sent) ? raw.sent : []).filter(t => Number.isFinite(t) && now - t < DAY && t <= now);
      const lastHour = recent.filter(t => now - t < HOUR).length;
      if (lastHour >= MAX_HOUR) throw new Error('这一小时已经发 ' + lastHour + ' 条了，触发了防失控熔断（' + MAX_HOUR + ' 条/小时，正常聊天碰不到这个数）。');
      if (recent.length >= MAX_DAY) throw new Error('24 小时内已经发 ' + recent.length + ' 条了，触发了防失控熔断（' + MAX_DAY + ' 条/天）。');
    });

    signal?.throwIfAborted();
    this.log('chat.proactive_send', { recipientId, text: clean.slice(0, 60) });
    const result = await this.browser.sendMessage(contact.id, clean, { allowed: true, signal, clearDraft: clearDraft === true });
    // ⚠ 本机补丁（2026-10-21）：以前这里不看结果，发送前检查没过、根本没点发送，也回 sent:true，
    // 她以为发出去了，主人其实没收到（21:08 那两句就是这样，字还留在输入框里）。
    if (result?.confirmed !== true) {
      this.log('chat.proactive_send_failed', { recipientId, deliveryUncertain: Boolean(result?.deliveryUncertain), reason: result?.reason ?? null });
      if (result?.deliveryUncertain) throw new Error(`可能已经发出去了但没核对上（${result.reason || '结果不确定'}），别重发，先用 douyin_chat_read 看一眼。`);
      throw new Error(`没发出去：${String(result?.reason || '发送前检查未通过').replace(/。$/, '')}。可以过几秒再试一次。`);
    }

    // 发送成功才记额度
    this.control(() => {
      const raw = load(budgetFile, { sent: [] });
      const kept = (Array.isArray(raw?.sent) ? raw.sent : []).filter(t => Number.isFinite(t) && now - t < DAY);
      save(budgetFile, { sent: [...kept, now] });
    });

    return {
      sent: true,
      recipientId,
      name: contact.name,
      text: clean,
      messageId: result?.messageId ?? null,
      budget: {
        usedInLastHour: recent.filter(t => now - t < HOUR).length + 1, limitPerHour: MAX_HOUR,
        usedInLastDay: recent.length + 1, limitPerDay: MAX_DAY
      }
    };
  }

  relayMode() { try { return JSON.parse(fs.readFileSync(path.join(this.stateDir, 'chat-relay.json'), 'utf8')).enabled !== false; } catch { return true; } }

  async keepPageWhileAsleep(now = Date.now()) {
    if (now - (this.asleepPageAt || 0) < 5 * 60_000) return false;
    this.asleepPageAt = now; this.busy = true;
    try { await this.browser.controller.withPage(async () => {}, { signal: this.abort.signal }); return true; }
    catch (error) { this.log('chat.asleep_page', { message: `私信页没挂上，5 分钟后再试：${String(error?.message ?? error).slice(0, 120)}` }); return false; }
    finally { this.busy = false; }
  }

  async poll() {
    if (!this.running || this.busy) return;
    // ⚠ 本机补丁 2026-10-31（sleep-offline，备份 chat-service.mjs.bak-sleepoffline-1031）：老大：她睡着了，抖音上也别挂着在线。
    // 睡着时不去看私信（看私信要把抖音页面打开）；这段时间来的私信，醒了第一轮照常发现、照常转交，不丢。
    // 2026-11-05 晚（chatkeep，备份 chat-service.mjs.bak-chatkeep-1105）：老大「私信窗口一直挂着收消息」。睡着照旧不看不回，
    // 但每 5 分钟确认一次私信页还在抖音上（Edge 被看门程序重开过、页没了就重新打开），只开页，不读会话。
    if (asleepNow()) { if (!this.asleepNoted) { this.asleepNoted = true; this.log('chat.asleep', { message: '她睡着了，先不看私信，醒了再看；私信页挂着。' }); } await this.keepPageWhileAsleep(); return; }
    this.asleepNoted = false;
    if (parkedNow(this.stateDir)) { if (!this.parkedNoted) { this.parkedNoted = true; this.log('chat.parked', { message: '她这会儿没在刷抖音，Edge 关着；私信等她刷的时候再看。' }); } return; }
    this.parkedNoted = false;
    this.assertOwned();
    this.busy = true; const signal = this.abort.signal;
    try {
      await this.probePagePaused(signal); // 2026-11-05 imentry2：因整页问题停的人，入口回来了就接上
      for (const contact of this.policy.allowlist) {
        signal.throwIfAborted(); this.assertOwned(); const mark = this.watermarks.contacts[contact.id];
        if (!mark || mark.status !== 'ready') continue;
        try {
          const snapshot = await this.browser.readConversation(contact.id, { allowed: true, signal }); signal.throwIfAborted();
          if ((snapshot.contact?.id || snapshot.conversation?.id) !== contact.id) throw new Error('会话身份回读不一致。');
          if (mark.pending?.phase === 'outbound-wait') {
            const latest = messagesOf(snapshot), content = latest.map(item => ({ id: item.id, fingerprint: messageFingerprint(item) }));
            if (JSON.stringify(content) === JSON.stringify(mark.pending.expectedContent)) {
              await this.deliverReply(contact, mark, { text: mark.pending.generatedText, usage: mark.pending.usage }, latest, signal); continue;
            }
            mark.pending.phase = 'superseded'; this.persist();
          }
          const messages = messagesOf(snapshot); const seen = new Set(mark.seen);
          const discovered = messages.filter((item) => !seen.has(item.id));
          const oldHistory = discovered.filter((item) => ['baseline', 'known-old-window', 'old-history'].includes(item.arrivalClassification));
          const fresh = discovered.filter((item) => !oldHistory.includes(item));
          if (this.relayMode()) for (const item of fresh) if (item.sender === 'unknown') item.sender = 'incoming';
          if (fresh.some((item) => item.sender === 'unknown')) { mark.pending = { phase: 'unclassified', incoming: fresh.map((item) => ({ id: item.id, sender: item.sender, text: item.text || '' })), at: new Date().toISOString() }; throw new Error('新消息方向未确认，联系人已暂停，消息未计入已处理水位。'); }
          mark.seen = [...seen, ...discovered.map((item) => item.id)].slice(-2000); mark.lastCheckedAt = new Date().toISOString(); this.persist();
          if (oldHistory.length) this.log('message.old_history_skipped', { recipientId: contact.id, messageIds: oldHistory.map((item) => item.id), message: '已知旧窗口或加载的历史行只更新水位，不回复。' });
          // ⚠ 本机补丁（2026-10-21，主人要求）：转交模式（默认开，state/chat-relay.json {"enabled":false} 可关回代理 AI）。
          // 主人：「已经给她添加了直接从抖音回复我消息的功能，而不是使用这个代理人格 AI」。
          // 所以这里只负责"发现新私信"：双方的新消息（含她自己发的、分享出去的卡片）都记进 chat-inbox.jsonl，
          // bridge 读到主人发来的就叫醒她，她用 douyin_chat_send 自己回；同时进她的共享时间线。
          if (this.relayMode()) {
            const records = fresh.filter(item => ['incoming', 'outgoing'].includes(item.sender)).map(item => ({
              at: Date.now(), recipientId: contact.id, name: contact.name, direction: item.sender, messageId: item.id,
              text: (typeof item.text === 'string' ? item.text.trim().slice(0, 500) : '') + (item.media?.type === 'shared-comment' && item.media.hint ? `（${item.media.hint}）` : ''), // 2026-11-21 commentshare：转给她的那条带上评论是图、视频号、怎么看
              ...(item.media ? { media: { type: item.media.type ?? null, title: item.media.title ?? null, author: item.media.author ?? null, label: item.media.label ?? null } } : {}),
              ...(item.unsupported === true ? { unsupported: true } : {}),
            }));
            if (records.length) {
              try { for (const record of records) fs.appendFileSync(path.join(this.stateDir, 'chat-inbox.jsonl'), JSON.stringify(record) + '\n'); } catch { /* 记不下来下一轮也不会重发，只是 bridge 看不到 */ }
              this.log('message.relayed', { recipientId: contact.id, incoming: records.filter(r => r.direction === 'incoming').length, outgoing: records.filter(r => r.direction === 'outgoing').length });
              if (records.some(r => r.direction === 'incoming')) bumpChatPriority(this.stateDir);
            }
            mark.context = [...mark.context, ...fresh.filter(item => ['incoming', 'outgoing'].includes(item.sender))].slice(-12); delete mark.pending; this.persist();
            continue;
          }
          if (!fresh.length) continue;
          const supported=item=>item.unsupported!==true && (item.media && ['emoji','shared-work'].includes(item.media.type) || (!item.kind||item.kind==='text') && (!item.type||item.type==='text') && typeof item.text==='string' && item.text.trim());
          const unsupported = fresh.filter((item) => item.sender === 'incoming' && !supported(item));
          if (unsupported.length) this.log('message.unsupported', { recipientId: contact.id, messageIds: unsupported.map((item) => item.id), message: '图片、语音、撤回等非文本消息未理解，已跳过。' });
          mark.context = [...mark.context, ...fresh.filter((item) => ['incoming', 'outgoing'].includes(item.sender) && !unsupported.includes(item) && supported(item))].slice(-12); this.persist();
          const incoming = fresh.filter((item) => item.sender === 'incoming' && !unsupported.includes(item));
          if (!incoming.length) { if (fresh.some((item) => item.sender === 'outgoing') && mark.pending?.phase === 'superseded') { mark.pending.phase = 'handled-by-user'; this.persist(); this.log('reply.handled_by_user', { recipientId: contact.id }); } continue; }
          if (incoming.some((item) => item.eligibleForReply !== true)) { mark.pending = { phase: 'unqualified', incoming: incoming.map((item) => ({ id: item.id, text: item.text })), at: new Date().toISOString() }; throw new Error('新消息尚未取得可靠的新到达资格，联系人已暂停。'); }
          const lastIncoming = messages.findLastIndex((item) => incoming.some((freshItem) => freshItem.id === item.id));
          if (messages.slice(lastIncoming + 1).some((item) => item.sender === 'outgoing')) { this.log('message.handled_by_user', { recipientId: contact.id, messageIds: incoming.map((item) => item.id) }); mark.pending = { phase: 'handled-by-user', incoming: incoming.map((item) => ({ id: item.id, text: item.text })), at: new Date().toISOString() }; this.persist(); continue; }
          const date = dayKey();
          if ((this.watermarks.days[date] ?? 0) >= this.policy.dailyReplyLimit) { mark.status = 'budget-paused'; mark.reason = '已达到每日模型请求上限；旧消息不自动补发。'; mark.pending = { phase: 'budget', incoming: incoming.map((item) => ({ id: item.id, text: item.text })), at: new Date().toISOString() }; this.persist(); this.log('budget.reached', { recipientId: contact.id }); continue; }
          const mediaObservations=[];
          if(incoming.some(item=>item.media)) {mark.pending={phase:'observing',incoming:incoming.map(item=>({id:item.id,text:item.text,kind:item.kind,media:item.media})),at:new Date().toISOString()};this.persist();}
          for(const item of incoming.filter(item=>item.media)) {
            if(mediaObservations.reduce((count,entry)=>count+entry.frames.length,0)>=4) throw new Error('同时收到的媒体消息超过本次四张采样预算，联系人已暂停，请人工查看。');
            const observed=await this.observeMessage(contact.id,item.id,{signal});
            const remaining=4-mediaObservations.reduce((count,entry)=>count+entry.frames.length,0);
            mediaObservations.push({...observed,frames:observed.frames.slice(0,remaining)});
          }
          this.watermarks.days[date] = (this.watermarks.days[date] ?? 0) + 1;
          mark.pending = { phase: 'model', incoming: incoming.map((item) => ({ id: item.id, text: item.text })), at: new Date().toISOString() }; this.persist();
          this.log('message.received', { recipientId: contact.id, messages: incoming.map((item) => ({ id: item.id, text: item.text })) });
          const reply = await this.agent.reply({ messages: mark.context, mediaObservations, signal, contact }); signal.throwIfAborted();
          mark.pending.generatedText = reply.text; this.persist();
          // 生成期间若用户已经回复，或对方又发消息，跳过本次发送。
          const latestSnapshot = await this.browser.readConversation(contact.id, { allowed: true, signal }); signal.throwIfAborted();
          if ((latestSnapshot.contact?.id || latestSnapshot.conversation?.id) !== contact.id) throw new Error('发送前会话身份回读不一致。');
          const latest = messagesOf(latestSnapshot);
          if (latest.some((item) => item.sender === 'unknown') || incoming.some((item) => !latest.some((current) => current.id === item.id && current.sender === 'incoming' && messageFingerprint(current)===messageFingerprint(item)))) { mark.pending.phase = 'superseded'; mark.pending.readback = latest.filter((item) => incoming.some((before) => before.id === item.id)).map((item) => ({ id: item.id, sender: item.sender, kind: item.kind, text: item.text })); throw new Error('待回复消息在生成期间被撤回、改动或方向不明，未发送。'); }
          // 2026-11-11 移植 1.4.6（补载旧历史）：原来只要窗口里出现水位外的号就算「被新消息顶掉」，虚拟列表在顶上补载旧历史也会触发，
          // 回复一次次作废、对方的话一直没人回。现在按上游 compareMessageWatermark：最新锚点仍在末尾、重叠内容一致、多出来的只是旧历史，就照常发；
          // 补载的旧历史只记进水位（seen），不回复。真有新消息或人工回复仍然作废本次。
          if (latest.some((item) => !mark.seen.includes(item.id))) {
            if (!compareMessageWatermark(messageWatermark(messages, snapshot), latest, latestSnapshot).matches) { mark.pending.phase = 'superseded'; mark.pending.reason = '生成期间到达新消息或人工回复，本次未发送。'; this.persist(); this.log('reply.superseded', { recipientId: contact.id }); continue; }
            const backfilled = latest.filter((item) => !mark.seen.includes(item.id)).map((item) => item.id);
            mark.seen = [...mark.seen, ...backfilled].slice(-2000); this.persist();
            this.log('message.old_history_skipped', { recipientId: contact.id, messageIds: backfilled, message: '生成期间补载的旧历史只更新水位，不作废这次回复。' });
          }
          await this.deliverReply(contact, mark, reply, latest, signal, latestSnapshot);
        } catch (error) {
          if (mark.status === 'inflight') { mark.status = 'delivery-uncertain'; mark.reason = '发送被中断，需要人工核对。'; }
          // 2026-11-05 imentry2：整页的问题（见 PAGE_LEVEL_ERROR）先认，不按这个人算。这一轮别的人也不用试了，break 等下一轮。
          else if (!signal.aborted && !mark.pending && PAGE_LEVEL_ERROR.test(String(error?.message || ''))) {
            this.notePageError(error);
            break;
          }
          // 本机补丁（2026-10-24，softpause）：刷视频和收私信共用一个页面，切视频时会撞上「消息窗口已经改变」、截图超时、
          // 标题栏一闪这类暂时性冲突。原来撞一次就把联系人暂停，得重启或主人手动点开才恢复。现在：没有正在生成的回复时，
          // 这类错误先记一笔、下一轮（15 秒后）再读；10 分钟内攒够 5 次才真暂停。
          else if (!signal.aborted && !mark.pending && TRANSIENT_READ_ERROR.test(String(error?.message || '')) && softRetry(mark)) {
            this.persist(); if ((mark.transientFails || []).length === 1) this.log('contact.retry', { recipientId: contact.id, message: redact(String(error.message).slice(0, 160), [this.config?.apiKey]), ...(error.detail ? { detail: error.detail } : {}) });
            continue; // 2026-10-24：没暂停就别往下走——以前这里落到下面那行，照样写一条 contact.paused，桥接据此误报「私信被暂停」
          }
          else { mark.status = 'paused'; mark.reason = signal.aborted ? '用户停止时有未答消息，已保留在本机，未发送。' : redact(error.message, [this.config?.apiKey]); mark.pausedAt = Date.now(); if (signal.aborted && mark.pending) mark.pending.phase = 'stopped-before-send'; }
          this.persist(); if (!signal.aborted) this.log('contact.paused', { recipientId: contact.id, message: mark.reason, ...(error.detail ? { detail: error.detail } : {}) });
        }
      }
    } finally { this.busy = false; if (!this.running) this.release(); }
  }
  async close() { if (this.runId) this.stop(); while (this.busy || this.starting) await new Promise((resolve) => setTimeout(resolve, 20)); await this.browser.close?.(); if(this.inspectorPromise) await this.inspectorPromise.then(inspector=>inspector.close()).catch(()=>{}); }
}
