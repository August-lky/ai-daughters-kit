// 「没有找到抖音消息入口」根治（2026-11-05，imentry2）
// 只用假页面、假浏览器和临时目录：不连抖音专用 Edge（端口给 1），不碰真 state、不碰真 Edge。
import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { clickFailureDetail, findImEntry, describeEntryDiagnosis, readEntryDiagnosis, readChatBlockers, IM_ENTRY } from '../chat-browser.mjs';
import { ChatService } from '../chat-service.mjs';

// ── 假页面：im-entry 什么时候出现、页面在哪、窗口什么状态都由用例定 ──
function fakePage({ entryAfter = Infinity, fallbackAfter = Infinity, diagnosis = {}, blockers = {}, windowState = 'normal' } = {}) {
  const calls = [];
  let navigations = 0; // 回首页 / 刷新一次算一次；entryAfter 表示「第几次导航之后入口出现」
  const visibleWhen = (n) => () => navigations >= n;
  const loc = (isVisible) => ({ first: () => ({ isVisible: async () => isVisible(), click: async () => calls.push('click') }) });
  const page = {
    calls,
    locator(selector) {
      if (selector === IM_ENTRY) return loc(visibleWhen(entryAfter));
      if (selector === '#douyin-header, header') return { getByText: () => loc(visibleWhen(fallbackAfter)) };
      throw new Error(`没想到的选择器：${selector}`);
    },
    async evaluate(fn) {
      if (fn === readEntryDiagnosis) return { origin: 'https://www.douyin.com', path: '/', detail: false, readyState: 'complete', header: true, headerLabels: ['通知', '投稿'], entryCount: 0, entryVisible: false, width: 1652, height: 1078, ...diagnosis };
      if (fn === readChatBlockers) return { loginRequired: false, verificationRequired: false, ...blockers };
      throw new Error('没想到的 evaluate');
    },
    async goto(url) { calls.push(`goto ${url}`); navigations += 1; },
    async reload() { calls.push('reload'); navigations += 1; },
    async waitForTimeout() {},
    context: () => ({
      newCDPSession: async () => ({ send: async () => ({ targetInfo: { targetId: 't1' } }), detach: async () => {} }),
      browser: () => ({ newBrowserCDPSession: async () => ({
        send: async (method) => { if (method === 'Browser.getWindowForTarget') return { windowId: 7, bounds: { windowState } }; calls.push(`${method}`); return {}; },
        detach: async () => {},
      }) }),
    }),
  };
  return page;
}
const quick = { firstWait: 0, secondWait: 0 };

test('入口一开始就在：直接返回，不刷新、不回首页', async () => {
  const page = fakePage({ entryAfter: 0 });
  assert.ok(await findImEntry(page, quick));
  assert.deepEqual(page.calls, []);
});

test('在首页、顶栏在、入口没出来：刷新一次，出来了就成', async () => {
  const page = fakePage({ entryAfter: 1 });
  assert.ok(await findImEntry(page, quick));
  assert.deepEqual(page.calls, ['reload']);
});

test('停在视频详情 / 别的页面 / 顶栏没出来：回首页再找', async () => {
  for (const diagnosis of [{ detail: true }, { path: '/user/self' }, { header: false }, { origin: 'about:blank' }]) {
    const page = fakePage({ entryAfter: 1, diagnosis });
    assert.ok(await findImEntry(page, quick), JSON.stringify(diagnosis));
    assert.equal(page.calls.length, 1); assert.match(page.calls[0], /^goto https:\/\/www\.douyin\.com\//);
  }
});

test('窗口最小化：先还原窗口（不刷新）', async () => {
  const page = fakePage({ entryAfter: Infinity, fallbackAfter: Infinity, windowState: 'minimized' });
  await assert.rejects(findImEntry(page, quick), /没有找到抖音消息入口。（窗口最小化了.*试过还原窗口）/);
  assert.deepEqual(page.calls, ['Browser.setWindowBounds']);
});

test('data-e2e 改名了但顶栏还有「消息」：备选选择器能找到', async () => {
  const page = fakePage({ entryAfter: Infinity, fallbackAfter: 0 });
  assert.ok(await findImEntry(page, quick));
  assert.deepEqual(page.calls, []);
});

test('要登录 / 要验证：不瞎刷新，明说要人处理', async () => {
  for (const [blockers, word] of [[{ loginRequired: true }, '登录'], [{ verificationRequired: true }, '安全验证']]) {
    const page = fakePage({ blockers });
    await assert.rejects(findImEntry(page, quick), new RegExp(`没有找到抖音消息入口：抖音要求${word}，要人在专用窗口手动处理`));
    assert.deepEqual(page.calls, []);
  }
});

test('恢复一次还不行：报错里写清诊断（不含私信内容）', async () => {
  const page = fakePage({ diagnosis: { readyState: 'interactive', headerLabels: ['登录'] } });
  await assert.rejects(findImEntry(page, quick), (error) => {
    assert.match(error.message, /^没有找到抖音消息入口。（/);
    assert.match(error.message, /页面还在加载（interactive）/);
    assert.match(error.message, /掉登录/);
    assert.match(error.message, /试过刷新/);
    return true;
  });
});

test('诊断描述：窄窗口、入口在但看不见', () => {
  assert.match(describeEntryDiagnosis({ origin: 'https://www.douyin.com', path: '/', header: true, entryCount: 1, entryVisible: false, width: 800 }), /入口在但看不见.*窗口很窄（800px）/);
});

// ── 私信轮询：整页问题不按人暂停，入口回来自动接上 ──
const A = `conv:${'a'.repeat(64)}`, B = `conv:${'b'.repeat(64)}`;
function makeService(browserImpl) {
  const stateDir = fs.mkdtempSync(path.join(os.tmpdir(), 'chat-imentry2-'));
  const touched = [];
  const refuse = (name) => async () => { touched.push(name); throw new Error(`测试里不该碰：${name}`); };
  const browser = { port: 1, listContacts: refuse('listContacts'), readConversation: refuse('readConversation'), sendMessage: refuse('sendMessage'), ...browserImpl(touched) };
  const service = new ChatService({ browser, config: { apiKey: 'test-only' }, agent: {}, stateDir, outboundCoordinator: { run: async () => { throw new Error('测试里不该发送'); } } });
  service.policy = { version: 1, enabled: true, allowlist: [{ id: A, name: 'a', followed: true, isGroup: false }, { id: B, name: 'b', followed: true, isGroup: false }], dailyReplyLimit: 40 };
  service.watermarks = { version: 1, days: {}, contacts: { [A]: { status: 'ready', seen: [], context: [], unanswered: [] }, [B]: { status: 'ready', seen: [], context: [], unanswered: [] } } };
  return { service, stateDir, touched };
}
const events = (service) => fs.existsSync(service.logFile) ? fs.readFileSync(service.logFile, 'utf8').trim().split('\n').map((line) => JSON.parse(line)) : [];
const cleanup = ({ service, stateDir }) => { clearInterval(service.heartbeat); service.heartbeat = null; fs.rmSync(stateDir, { recursive: true, force: true }); };
const ENTRY_ERR = '没有找到抖音消息入口。（页面还在加载（interactive），顶栏有：通知/投稿，试过刷新）';

test('页面级错误：前 4 次不暂停人，只记一笔 chat.page_retry；第 5 次两个人都标成「因页面暂停」', () => {
  const ctx = makeService(() => ({}));
  const t0 = 1_000_000;
  for (let i = 0; i < 4; i++) assert.equal(ctx.service.notePageError(new Error(ENTRY_ERR), t0 + i * 15_000).paused, false);
  assert.equal(ctx.service.watermarks.contacts[A].status, 'ready');
  assert.equal(events(ctx.service).filter((e) => e.type === 'chat.page_retry').length, 1, '只记第一次');
  assert.equal(ctx.service.notePageError(new Error(ENTRY_ERR), t0 + 60_000).paused, true);
  for (const id of [A, B]) {
    const mark = ctx.service.watermarks.contacts[id];
    assert.equal(mark.status, 'paused'); assert.equal(mark.pausedBy, 'page');
    assert.match(mark.reason, /整个抖音页面的问题.*自动接上/);
  }
  assert.equal(events(ctx.service).filter((e) => e.type === 'contact.paused').length, 2);
  cleanup(ctx);
});

test('页面级失败超过 10 分钟就重新计', () => {
  const ctx = makeService(() => ({}));
  for (let i = 0; i < 4; i++) ctx.service.notePageError(new Error(ENTRY_ERR), i * 1000);
  assert.equal(ctx.service.notePageError(new Error(ENTRY_ERR), 11 * 60_000).paused, false);
  cleanup(ctx);
});

test('登录 / 验证类页面错误同时记 chat.needs_user（桥接会叫她）', () => {
  const ctx = makeService(() => ({}));
  ctx.service.notePageError(new Error('没有找到抖音消息入口：抖音要求登录，要人在专用窗口手动处理。'), 1000);
  assert.ok(events(ctx.service).some((e) => e.type === 'chat.needs_user'));
  cleanup(ctx);
});

test('因页面暂停的人：入口回来（listContacts 成功）就自动接上，记 contact.resumed + chat.recovered', async () => {
  const ctx = makeService((touched) => ({ listContacts: async (options) => { touched.push(['listContacts', options.verifyFollowing]); return { blocked: false, contacts: [] }; } }));
  ctx.service.notePageError(new Error(ENTRY_ERR), 0);
  for (let i = 1; i < 5; i++) ctx.service.notePageError(new Error(ENTRY_ERR), i);
  // 升级前留下的旧暂停（只有原因、没有 pausedBy）也算
  ctx.service.watermarks.contacts[B] = { status: 'paused', reason: '没有找到抖音消息入口。', pending: null, seen: ['m1'], context: [], unanswered: [] };
  assert.equal((await ctx.service.probePagePaused(undefined, 30_000)).probed, false, '不到一分钟不试');
  const result = await ctx.service.probePagePaused(undefined, 70_000);
  assert.deepEqual(result, { probed: true, resumed: 2 });
  assert.deepEqual(ctx.touched, [['listContacts', false]], '只打开私信面板，不核对关注列表');
  for (const id of [A, B]) { assert.equal(ctx.service.watermarks.contacts[id].status, 'ready'); assert.equal(ctx.service.watermarks.contacts[id].pausedBy, undefined); }
  assert.deepEqual(ctx.service.watermarks.contacts[B].seen, ['m1'], '水位不动');
  const types = events(ctx.service).map((e) => e.type);
  assert.equal(types.filter((t) => t === 'contact.resumed').length, 2);
  assert.ok(types.includes('chat.recovered'));
  cleanup(ctx);
});

test('有待发回复的、别的原因停的：不自动接上', async () => {
  const ctx = makeService((touched) => ({ listContacts: async () => { touched.push('listContacts'); return { blocked: false, contacts: [] }; } }));
  ctx.service.watermarks.contacts[A] = { status: 'paused', reason: '没有找到抖音消息入口。', pending: { phase: 'model' }, seen: [], context: [], unanswered: [] };
  ctx.service.watermarks.contacts[B] = { status: 'paused', reason: '指定联系人已变化或属于群聊，已停止操作。', seen: [], context: [], unanswered: [] };
  assert.deepEqual(await ctx.service.probePagePaused(undefined, 1e9), { probed: false, resumed: 0 });
  assert.deepEqual(ctx.touched, []);
  cleanup(ctx);
});

test('入口还是出不来：不接上，下一分钟再试', async () => {
  const ctx = makeService(() => ({ listContacts: async () => { throw new Error(ENTRY_ERR); } }));
  for (let i = 0; i < 5; i++) ctx.service.notePageError(new Error(ENTRY_ERR), i);
  assert.deepEqual(await ctx.service.probePagePaused(undefined, 70_000), { probed: true, resumed: 0 });
  assert.equal(ctx.service.watermarks.contacts[A].status, 'paused');
  cleanup(ctx);
});

const OPEN_ERR = '指定会话未成功打开，未读取正文或点击发送。';

test('暂时打不开被暂停的人：冷却 5 分钟后自动接上，水位不动；不到时间不试', async () => {
  const ctx = makeService((touched) => ({ listContacts: async () => { touched.push('listContacts'); return { blocked: false, contacts: [] }; } }));
  const pausedAt = 1_000_000;
  ctx.service.watermarks.contacts[A] = { status: 'paused', reason: OPEN_ERR, pausedAt, seen: ['m1'], context: [], unanswered: [] };
  ctx.service.watermarks.contacts[B] = { status: 'paused', reason: 'locator.evaluate: Timeout 10000ms exceeded.', pausedAt, seen: ['m2'], context: [], unanswered: [] };
  assert.deepEqual(await ctx.service.probePagePaused(undefined, pausedAt + 4 * 60_000), { probed: false, resumed: 0 });
  assert.deepEqual(ctx.touched, []);
  assert.deepEqual(await ctx.service.probePagePaused(undefined, pausedAt + 5 * 60_000), { probed: true, resumed: 2 });
  for (const [id, seen] of [[A, 'm1'], [B, 'm2']]) {
    const mark = ctx.service.watermarks.contacts[id];
    assert.equal(mark.status, 'ready'); assert.equal(mark.pausedAt, undefined); assert.deepEqual(mark.seen, [seen], '水位不动');
  }
  const log = events(ctx.service);
  assert.equal(log.filter((e) => e.type === 'contact.resumed').length, 2);
  assert.match(log.find((e) => e.type === 'contact.resumed').message, /冷却期/);
  assert.ok(log.some((e) => e.type === 'chat.recovered'), '桥接靠这条撤掉「被暂停」的提醒');
  cleanup(ctx);
});

test('暂时打不开的人有待发回复：不自动接上', async () => {
  const ctx = makeService((touched) => ({ listContacts: async () => { touched.push('listContacts'); return { blocked: false, contacts: [] }; } }));
  ctx.service.watermarks.contacts[A] = { status: 'paused', reason: OPEN_ERR, pausedAt: 0, pending: { phase: 'model' }, seen: [], context: [], unanswered: [] };
  assert.deepEqual(await ctx.service.probePagePaused(undefined, 1e9), { probed: false, resumed: 0 });
  assert.deepEqual(ctx.touched, []);
  cleanup(ctx);
});

test('poll 接线：连着 5 次打不开才暂停，记下暂停时间，诊断只进日志不进原因', async (t) => {
  try { if (JSON.parse(fs.readFileSync('E:/qq-bridge/state/sleep-state.json', 'utf8'))?.sleeping === true) return t.skip('她睡着时 poll 直接返回，测不了接线'); } catch { /* 读不到当醒着 */ }
  const ctx = makeService(() => ({ readConversation: async (id) => { if (id === B) return { contact: { id: B }, messages: [] }; const failure = new Error(OPEN_ERR); failure.detail = 'rows=2 marked=1 pingMs=5'; throw failure; } }));
  const watermarks = ctx.service.watermarks, policy = ctx.service.policy;
  ctx.service.acquire(); ctx.service.watermarks = watermarks; ctx.service.policy = policy;
  ctx.service.running = true; ctx.service.abort = new AbortController();
  for (let i = 0; i < 4; i++) { await ctx.service.poll(); assert.equal(ctx.service.watermarks.contacts[A].status, 'ready'); }
  await ctx.service.poll();
  const mark = ctx.service.watermarks.contacts[A];
  assert.equal(mark.status, 'paused'); assert.equal(mark.reason, OPEN_ERR, '给她看的原因不带诊断'); assert.ok(mark.pausedAt > 0);
  const log = events(ctx.service);
  assert.equal(log.find((e) => e.type === 'contact.retry').detail, 'rows=2 marked=1 pingMs=5');
  assert.equal(log.find((e) => e.type === 'contact.paused').detail, 'rows=2 marked=1 pingMs=5');
  ctx.service.running = false; ctx.service.release?.();
  cleanup(ctx);
});

test('点击失败诊断：去掉颜色和会话号，带上行数和回话耗时；页面不回话记 hung', async () => {
  const id = `conv:${'c'.repeat(64)}`;
  const error = new Error(`locator.click: Timeout 10000ms exceeded.\nCall log:\n\u001b[2m  - waiting for locator('[data-deepseek-chat-id="${id}"]')\u001b[22m`);
  const ok = await clickFailureDetail({ evaluate: async () => 'rows=3 marked=2' }, error);
  assert.match(ok, /^rows=3 marked=2 pingMs=\d+ /);
  assert.match(ok, /waiting for locator/);
  assert.ok(!ok.includes(id) && !ok.includes('\u001b'));
  assert.match(await clickFailureDetail({ evaluate: async () => { throw new Error('closed'); } }, error), /^state-unreadable /);
  assert.match(await clickFailureDetail({ evaluate: () => new Promise(() => {}) }, error), /^hung pingMs=\d+ /);
});

test('poll 接线：第一个人撞上整页问题，这一轮不再试第二个人，两个人都还是 ready', async (t) => {
  try { if (JSON.parse(fs.readFileSync('E:/qq-bridge/state/sleep-state.json', 'utf8'))?.sleeping === true) return t.skip('她睡着时 poll 直接返回，测不了接线'); } catch { /* 读不到当醒着 */ }
  const ctx = makeService((touched) => ({ readConversation: async (id) => { touched.push(id); throw new Error(ENTRY_ERR); } }));
  const watermarks = ctx.service.watermarks, policy = ctx.service.policy;
  ctx.service.acquire(); ctx.service.watermarks = watermarks; ctx.service.policy = policy;
  ctx.service.running = true; ctx.service.abort = new AbortController();
  await ctx.service.poll();
  assert.deepEqual(ctx.touched, [A], '只试了第一个人');
  assert.equal(ctx.service.watermarks.contacts[A].status, 'ready');
  assert.equal(ctx.service.watermarks.contacts[B].status, 'ready');
  assert.ok(events(ctx.service).some((e) => e.type === 'chat.page_retry'));
  assert.ok(!events(ctx.service).some((e) => e.type === 'contact.paused'));
  ctx.service.running = false; ctx.service.release?.();
  cleanup(ctx);
});

test('connect() 冷启动等入口不再直接抛 15 秒超时', () => {
  const core = fs.readFileSync(new URL('../core.mjs', import.meta.url), 'utf8');
  // 2026-11-05 晚 chatpage：私信页改开消息页（/chat），那里没有 im-entry，只顺手等 1 秒；等的是会话列表那栏
  assert.match(core, /locator\('\[data-e2e="im-entry"\]'\)\.waitFor\(\{state:'visible',timeout:1_000\}\)\.catch\(\(\)=>\{\}\)/);
  assert.match(core, /goto\('https:\/\/www\.douyin\.com\/chat'/);
  assert.doesNotMatch(core, /im-entry"\]'\)\.waitFor\(\{state:'visible',timeout:15_000\}\);/);
});

test('点入口：先等页面加载完；8 秒没开再点一次，晚开了就不再点', () => {
  const src = fs.readFileSync(new URL('../chat-browser.mjs', import.meta.url), 'utf8');
  const block = src.slice(src.indexOf("const entry = await findImEntry(page, { signal });"), src.indexOf('async verifyFollowing('));
  assert.match(block, /document\.readyState === 'complete'/);
  assert.ok(block.indexOf("readyState === 'complete'") < block.indexOf('await entry.click();'), '先等加载完再点');
  assert.match(block, /if \(!await dialog\.isVisible\(\)\.catch\(\(\) => false\)\) await entry\.click\(\);/);
  assert.equal((block.match(/await entry\.click\(\)/g) || []).length, 2, '最多点两次');
});
