import { createHash } from 'node:crypto';
import { readFileSync, writeFileSync } from 'node:fs';
import { BrowserController, frontIfStalled } from './core.mjs?v=9';
import { messageFingerprint, messageWatermark, compareMessageWatermark } from './chat-message.mjs';
import { MessageIdentityTracker } from './message-tracker.mjs';
// 本机补丁（2026-10-24，avatar）：头像只比文件名本体（去路径、去扩展名）。会话列表和标题栏给的头像链接
// 前缀、格式可能不同（jpeg/webp），原来一不同就判成「不是同一个人」并暂停联系人——群友461那个会话就这样被卡过两次。
const avatarKey = (value) => String(value || '').split('/').pop().replace(/\.[a-z0-9]+$/i, '');
const sameAvatar = (a, b) => avatarKey(a) === avatarKey(b);
// 本机补丁（2026-10-24，settle）：私信弹窗盖在刷视频的同一个页面上，切到下一条视频时弹窗会重渲染，
// 标题栏会闪一下（读到 0 个或 2 个）。打开会话后的身份确认改成：对不上就每 0.25 秒再读，最多等 3 秒，一直不对才算失败。
async function settledIdentity(page, contact, timeoutMs = 3000) {
  const ok = (id) => id.displayName === contact.displayName && sameAvatar(id.avatar, contact.avatar);
  let identity = await page.evaluate(readChatIdentityDom);
  for (const end = Date.now() + timeoutMs; !ok(identity) && Date.now() < end;) {
    await page.waitForTimeout(250);
    identity = await page.evaluate(readChatIdentityDom);
  }
  return identity;
}
export { MessageIdentityTracker } from './message-tracker.mjs';

const HOME = 'https://www.douyin.com/?recommend=1&from_nav=1';
// ⚠ 本机补丁（2026-11-05 晚，chatpage，备份 chat-browser.mjs.bak-chatpage-1105）：老大「妹妹的私信页改成和姐姐一样，进 douyin.com/chat，
// 不要在视频页打开的私信」。私信改在消息页（/chat）上做：会话列表、消息、输入框跟弹出面板是同一套组件，
// 只是外框（.imContainer）、标题栏（RightPanelHeader…）、会话区（componentsRightPanelwrapper）名字不同，上面的选择器两种都认。
export const CHAT = 'https://www.douyin.com/chat';
const hash = value => createHash('sha256').update(value).digest('hex');
const stop = signal => signal?.throwIfAborted();
const readableDraft = value => value.replace(/[\u200B-\u200F\u202A-\u202E\u2060-\u206F\uFEFF]/g, '').trim();
// ⚠ 本机补丁（2026-10-21）：私信输入框"被草稿占用"。
// 抖音的私信输入框有自己的内部文字模型。原来失败后用 element.textContent='' 清空，只清掉了页面上看得到的字，
// 内部模型里还留着；下一次 fill 会接在旧字后面（实测：填"甲行"→这样清→再填"乙行"，框里变成"甲行\n乙行"），
// 回读对不上 → 又失败 → 残留越攒越多，之后每次发送都报"当前会话已有草稿"。
// 现在：① 用键盘全选 + 退格清空（编辑器认这个）；② 填写前先这样清一次，把看不见的残留冲掉；
// ③ 框里已有的字如果全是插件自己之前没发出去的，直接清掉再发；有别的内容（可能是人写的）才照旧停下保留。
const OWN_DRAFTS_FILE = new URL('./state/chat-own-drafts.json', import.meta.url);
const ownDrafts = (() => { try { return new Set(JSON.parse(readFileSync(OWN_DRAFTS_FILE, 'utf8'))); } catch { return new Set(); } })();
const rememberOwnDraft = text => {
  ownDrafts.add(readableDraft(text));
  try { writeFileSync(OWN_DRAFTS_FILE, JSON.stringify([...ownDrafts].slice(-50))); } catch { /* 记不下来最多下次当成人写的草稿 */ }
};
const isOwnDraft = text => {
  const lines = readableDraft(text).split('\n').map(readableDraft).filter(Boolean);
  // 2026-10-24：打字打到一半页面被切走，留下的是半句——只要是插件写过的某句话的一部分，也算自己的（去掉空白再比）
  const squash = value => readableDraft(value).replace(/\s+/g, '');
  return lines.length > 0 && lines.every(line => ownDrafts.has(line) || [...ownDrafts].some(own => own.split('\n').map(readableDraft).includes(line) || (squash(line).length >= 2 && squash(own).includes(squash(line)))));
};
async function clearEditorByKeyboard(page, editor) {
  await editor.click({ timeout: 3000 });
  await page.keyboard.press('Control+A');
  await page.keyboard.press('Backspace');
  await page.waitForTimeout(150);
  return !readableDraft(await editor.innerText());
}
const localDay = value => new Intl.DateTimeFormat('en-CA', { timeZone: 'Asia/Shanghai', year: 'numeric', month: '2-digit', day: '2-digit' }).format(new Date(value));

export function analyzeConversationDay(snapshot, { now = Date.now, confirmedHistory = [] } = {}) {
  const current = typeof now === 'function' ? now() : now, today = localDay(current);
  const recipientId = snapshot?.conversation?.id || snapshot?.contact?.id;
  if (typeof recipientId === 'string' && recipientId.trim() && confirmedHistory.some(item => item?.confirmed === true && item.recipientId === recipientId && typeof item.messageId === 'string' && item.messageId.trim() && item.date === today && Number.isFinite(Date.parse(item.at)) && localDay(Date.parse(item.at)) === today && Date.parse(item.at) <= current)) return { status: 'already-sent', reason: '共同账本已确认今天向这位好友发过消息。' };
  const evidence = snapshot?.dayEvidence;
  if (snapshot?.blocked || snapshot?.loginRequired || snapshot?.verificationRequired || !recipientId || !Array.isArray(snapshot.messages) || !evidence?.latestEndVerified || evidence.chronology !== 'oldest-first' || !Number.isFinite(Date.parse(evidence.observedAt)) || localDay(Date.parse(evidence.observedAt)) !== today || Date.parse(evidence.observedAt) > current || current - Date.parse(evidence.observedAt) > 60_000) return { status: 'date-unknown', reason: '会话最新端、日期或快照时效尚未核实。' };
  const messages = snapshot.messages;
  if (messages.some(item => !['incoming', 'outgoing'].includes(item.sender || item.direction) || item.pending || item.failed)) return { status: 'date-unknown', reason: '会话含方向不明或未确认的消息，未自动问候。' };
  const dayOf = item => {
    if (item.dateEvidence?.kind === 'unknown') return null;
    const raw = String(item.dateEvidence?.raw ?? item.sentAt ?? item.timestamp ?? '').trim();
    if (/^今天(?:\s|$)/.test(raw)) return today;
    const date = /^(\d{4})[-/年](\d{1,2})[-/月](\d{1,2})(?:日)?(?:$|[ T\s])/.exec(raw);
    if (!date) return null;
    const padded = `${date[1]}-${date[2].padStart(2, '0')}-${date[3].padStart(2, '0')}`;
    if (!Number.isFinite(Date.parse(padded + 'T00:00:00+08:00')) || localDay(Date.parse(padded + 'T00:00:00+08:00')) !== padded) return null;
    if (/T.*(?:Z|[+-]\d\d:\d\d)$/.test(raw)) return Number.isFinite(Date.parse(raw)) ? localDay(Date.parse(raw)) : null;
    return padded;
  };
  if (messages.some(item => (item.sender || item.direction) === 'outgoing' && dayOf(item) === today)) return { status: 'already-sent', reason: '当前会话已读到今天真实发出的消息。' };
  const outgoing = messages.findLastIndex(item => (item.sender || item.direction) === 'outgoing');
  if (messages.slice(outgoing + 1).some(item => (item.sender || item.direction) === 'incoming')) return { status: 'pending-incoming', reason: '对方有待回复消息，优先交给聊天回复。' };
  if (!messages.length && evidence.emptyTodayVerified === true) return { status: 'eligible', reason: '当前最新会话明确显示今天尚无消息。' };
  if (outgoing >= 0) {
    const date = dayOf(messages[outgoing]);
    if (date && date < today) return { status: 'eligible', reason: '已核对最新端，最近发出消息的明确日期早于今天。' };
  }
  return { status: 'date-unknown', reason: '没有足够日期证据判断今天是否发过消息。' };
}

// 只采集会话身份和未读标识，不读取预览或其他会话正文。
export function readContactDom() {
  const clean = value => (value ?? '').replace(/\s+/g, ' ').trim();
  const resource = value => { try { return new URL(value, location.href).pathname.replace(/~[^/]*/g, '').replace(/\/[0-9]+x[0-9]+\//g, '/'); } catch { return ''; } };
  const dialog = document.querySelector(':is([data-e2e="im-dialog"],.imContainer)');
  return [...(dialog?.querySelectorAll('[data-e2e="conversation-item"]') ?? [])].map((row, index) => ({
    index,
    displayName: clean(row.querySelector('.conversationConversationItemtitle,[data-e2e="conversation-name"]')?.textContent),
    nativeId: row.getAttribute('data-conversation-id') || row.getAttribute('data-conversation-short-id') || null,
    avatar: resource(row.querySelector('.commonIMAvataravatarContainer img,img:not(.commonStreakicon)')?.getAttribute('src')),
    unread: Boolean(row.querySelector('[class*="unread"],[class*="Unread"],[data-e2e="unread-count"]')),
    isGroup: Boolean(row.querySelector('[class*="GroupAvatar"],[data-e2e="group-avatar"]')),
  }));
}

// ⚠ 本机补丁（2026-11-06，contactscroll，备份 chat-browser.mjs.bak-contactscroll-1106）：群友461从联系人列表「掉」，报「指定联系人已变化」后停住。
// select 要找的人这一屏没有时，先从头往下滚着找（等列表刷出来、懒加载、只渲染一屏三种都顾到），再算找不到。最多滚 CONTACT_SCROLL_STEPS 步；
// 点完或没找到都滚回原位。只动会话列表那一栏的 scrollTop，不点任何东西；不要找人的 listContacts 一下都不滚。
// 只在假页面测过（scripts/test-contact-scroll.mjs），真列表没测。插件一更新要重打。
const CONTACT_SCROLL_STEPS = 40, CONTACT_SCROLL_WAIT_MS = 250, CONTACT_SCROLL_IDLE = 4;
export function contactListScroll({ top, by } = {}) {
  const dialog = document.querySelector(':is([data-e2e="im-dialog"],.imContainer)');
  let box = dialog?.querySelector('[data-e2e="conversation-item"]')?.parentElement;
  const scrollable = e => e.scrollHeight > e.clientHeight + 1 && /auto|scroll/.test(getComputedStyle(e).overflowY);
  while (box && box !== dialog && !scrollable(box)) box = box.parentElement;
  if (!box || !scrollable(box)) return null;
  if (typeof top === 'number') box.scrollTop = top;
  if (typeof by === 'number') box.scrollTop += Math.max(40, box.clientHeight * by);
  return { top: box.scrollTop, height: box.scrollHeight };
}
const contactIdOf = row => `conv:${hash(row.nativeId ? `native:${row.nativeId}` : `${row.displayName}\0${row.avatar}`)}`;
/** 点联系人行失败时的诊断：Playwright 日志末尾（去掉会话号）、此刻有几行、几行带标记、页面多久回话。3 秒不回话就记 hung。 */
export async function clickFailureDetail(page, error) {
  const log = String(error?.message ?? error).replace(/\u001b\[[0-9;]*m/g, '').replace(/conv:[a-f0-9]{64}/g, 'conv:…').replace(/\s+/g, ' ').slice(-200);
  const started = Date.now();
  const state = await Promise.race([
    page.evaluate(() => { const rows = [...document.querySelectorAll('[data-e2e="conversation-item"]')]; return `rows=${rows.length} marked=${rows.filter(row => row.getAttribute('data-deepseek-chat-id')).length}`; }).catch(() => 'state-unreadable'),
    new Promise(resolve => { setTimeout(() => resolve('hung'), 3000).unref?.(); }),
  ]);
  return `${state} pingMs=${Date.now() - started} ${log}`;
}
async function scrollToContact(page, signal, want) {
  const start = await page.evaluate(contactListScroll, {});
  const home = start?.top ?? 0;
  const restore = () => page.evaluate(contactListScroll, { top: home }).then(() => {}, () => {});
  try {
    let last = start?.top > 0 ? await page.evaluate(contactListScroll, { top: 0 }) : start;
    let rows = [], idle = 0;
    for (let step = 0; step < CONTACT_SCROLL_STEPS && idle < CONTACT_SCROLL_IDLE; step += 1) {
      await page.waitForTimeout(CONTACT_SCROLL_WAIT_MS);
      stop(signal);
      const seen = rows.length;
      rows = await page.evaluate(readContactDom);
      if (rows.every(row => row.displayName && (row.nativeId || row.avatar)) && rows.some(row => contactIdOf(row) === want)) return restore;
      const before = last;
      last = await page.evaluate(contactListScroll, { by: 0.8 });
      idle = last?.top !== before?.top || last?.height !== before?.height || rows.length !== seen ? 0 : idle + 1;
    }
  } catch (error) { await restore(); throw error; }
  await restore();
  return null;
}

export function readChatBlockers() {
  const visible = e => { const r = e.getBoundingClientRect(); const s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const labels = [...document.querySelectorAll('body *')].filter(e => !e.childElementCount && visible(e) && !e.closest(':is([data-e2e="im-dialog"],.imContainer),[data-e2e="conversation-item"]'));
  return {
    loginRequired: labels.some(e => /扫码登录|验证码登录|登录后即可|手机扫码登录/.test(e.textContent)),
    verificationRequired: labels.some(e => /请完成下方验证|请完成验证|安全验证|拖动滑块/.test(e.textContent)),
  };
}

// ⚠ 本机补丁（2026-11-05，imentry2，备份 chat-browser.mjs.bak-imentry2-1105）：「没有找到抖音消息入口」。
// 11-05 她睡醒那一下（12:00 北京），专用 Edge 刚冷启动，私信这边先把空白页带回推荐页、等入口 15 秒，
// 桥接的 /browser/open 又同时认领了同一页。实测冷启动后入口要在页面「可交互」之后再过 ~10 秒才出来，
// 机器忙时更久；原来等 20 秒没出来就直接抛这句、联系人当场暂停，之后再也不回头看（两个人一起停了一下午）。
// 现在找不到时先看清楚页面在哪、什么状态（只读顶栏短标签，不读私信内容），再按情况恢复一次：
// 登录 / 验证 → 明说要人处理；窗口最小化 → 还原；不在首页或顶栏没出来 → 回首页；在首页 → 刷新；然后再等 30 秒。
// 选择器加一个备选：顶栏里只写着「消息 / 私信」的那一项（data-e2e 改名时还能点到；点完照旧要等 im-dialog 出来才算数）。
export const IM_ENTRY = '[data-e2e="im-entry"]';
export function readEntryDiagnosis() {
  const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && s.display !== 'none'; };
  const header = document.querySelector('#douyin-header') || document.querySelector('header');
  const headerLabels = header ? [...new Set([...header.querySelectorAll('*')].filter(e => !e.childElementCount && visible(e)).map(e => e.textContent.trim()).filter(t => t && t.length <= 6))].slice(0, 16) : [];
  const entries = [...document.querySelectorAll('[data-e2e="im-entry"]')];
  return { origin: location.origin, path: location.pathname, detail: /[?&]modal_id=/.test(location.search), readyState: document.readyState, visibility: document.visibilityState,
    header: Boolean(header), headerLabels, entryCount: entries.length, entryVisible: entries.some(visible), width: innerWidth, height: innerHeight };
}
/** 把诊断压成一句给 chat-events / 桥接看的话。 */
export function describeEntryDiagnosis(d = {}) {
  const parts = [];
  if (d.windowState && d.windowState !== 'normal') parts.push(`窗口${{ minimized: '最小化了', maximized: '最大化', fullscreen: '全屏' }[d.windowState] || d.windowState}`);
  if (d.origin && d.origin !== 'https://www.douyin.com') parts.push('页面不在抖音');
  else if (d.detail) parts.push('停在视频详情');
  else if (d.path && d.path !== '/') parts.push(`页面在 ${d.path.slice(0, 30)}`);
  if (d.readyState && d.readyState !== 'complete') parts.push(`页面还在加载（${d.readyState}）`);
  if (d.header === false) parts.push('顶栏没出来');
  else if (d.entryCount > 0 && !d.entryVisible) parts.push('入口在但看不见');
  else if (d.header) parts.push(d.headerLabels?.includes('登录') ? '顶栏只有「登录」，像是掉登录了' : `顶栏有：${(d.headerLabels || []).slice(0, 8).join('/') || '空'}`);
  if (d.width && d.width < 1000) parts.push(`窗口很窄（${d.width}px）`);
  if (d.recovered) parts.push(`试过${d.recovered}`);
  return parts.join('，');
}
async function pageWindowState(page) {
  try {
    const pageSession = await page.context().newCDPSession(page);
    const { targetInfo } = await pageSession.send('Target.getTargetInfo');
    await pageSession.detach().catch(() => {});
    const browserSession = await page.context().browser().newBrowserCDPSession();
    try {
      const { windowId, bounds } = await browserSession.send('Browser.getWindowForTarget', { targetId: targetInfo.targetId });
      return { windowId, state: bounds?.windowState || 'normal', restore: () => browserSession.send('Browser.setWindowBounds', { windowId, bounds: { windowState: 'normal' } }) , detach: () => browserSession.detach().catch(() => {}) };
    } catch (error) { await browserSession.detach().catch(() => {}); throw error; }
  } catch { return null; }
}
async function waitEntry(page, timeout, signal) {
  const primary = page.locator(IM_ENTRY);
  const fallback = page.locator('#douyin-header, header').getByText(/^(消息|私信)$/);
  for (const end = Date.now() + timeout; ;) {
    stop(signal);
    if (await primary.first().isVisible().catch(() => false)) return primary.first();
    if (await fallback.first().isVisible().catch(() => false)) return fallback.first();
    if (Date.now() >= end) return null;
    await page.waitForTimeout(500);
  }
}
const throwIfBlocked = (flags) => { if (flags.loginRequired || flags.verificationRequired) throw new Error(`没有找到抖音消息入口：抖音要求${flags.verificationRequired ? '安全验证' : '登录'}，要人在专用窗口手动处理。`); };
/** 找私信入口；找不到时诊断、恢复一次再找。还找不到就抛「没有找到抖音消息入口。（诊断）」。 */
export async function findImEntry(page, { signal, firstWait = 20_000, secondWait = 30_000, home = HOME } = {}) {
  let entry = await waitEntry(page, firstWait, signal);
  if (entry) return entry;
  const diagnosis = await page.evaluate(readEntryDiagnosis).catch(() => ({}));
  const flags = await page.evaluate(readChatBlockers).catch(() => ({}));
  throwIfBlocked(flags);
  const win = await pageWindowState(page);
  diagnosis.windowState = win?.state;
  const steps = [];
  if (win?.state === 'minimized') { await win.restore().catch(() => {}); steps.push('还原窗口'); }
  await win?.detach();
  stop(signal);
  if (diagnosis.origin !== 'https://www.douyin.com' || diagnosis.detail || diagnosis.path !== '/' || !diagnosis.header) {
    await page.goto(home, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {}); steps.push('回首页');
  } else if (!steps.length) { await page.reload({ waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {}); steps.push('刷新'); }
  entry = await waitEntry(page, secondWait, signal);
  if (entry) return entry;
  const after = await page.evaluate(readEntryDiagnosis).catch(() => diagnosis);
  const blockedAfter = await page.evaluate(readChatBlockers).catch(() => ({}));
  throwIfBlocked(blockedAfter);
  throw new Error(`没有找到抖音消息入口。（${describeEntryDiagnosis({ ...after, windowState: diagnosis.windowState, recovered: steps.join('、') })}）`);
}

export function readConversationDom() {
  const clean = value => (value ?? '').trim();
  const resource = value => { try { return new URL(value, location.href).pathname.replace(/~[^/]*/g, '').replace(/\/[0-9]+x[0-9]+\//g, '/'); } catch { return ''; } };
  const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && s.visibility !== 'hidden' && s.display !== 'none'; };
  const dialog = document.querySelector(':is([data-e2e="im-dialog"],.imContainer)');
  const headers = [...(dialog?.querySelectorAll('.StackLayoutStackChatHeaderuser,.RightPanelHeaderuser,[data-e2e="chat-header"]') ?? [])].filter(visible);
  const header = headers.length === 1 ? headers[0] : null;
  const root = header?.closest('.StackLayoutpagespageRoot,.componentsRightPanelwrapper,[data-e2e="chat-page"]');
  const displayName = clean(header?.querySelector('.StackLayoutStackChatHeadertitle,.RightPanelHeadertitle,[data-e2e="chat-title"]')?.textContent);
  const avatar = resource(header?.querySelector('img')?.getAttribute('src'));
  let timestamp = null;
  const messages = [];
  const nodes = root?.querySelectorAll('.MessageBoxTimetimeLayout,time,[data-e2e="msg-item-content"]') ?? [];
  const list = root?.querySelector('.messageMessageListlist');
  let newestFirst = false, chronologySource = list ? 'message-list-order-unverified' : 'dom-order';
  if (list) {
    const style = getComputedStyle(list);
    let verticallyFlipped = false;
    try { verticallyFlipped = style.transform !== 'none' && new DOMMatrix(style.transform).d < 0; } catch {}
    newestFirst = verticallyFlipped || style.flexDirection === 'column-reverse';
    if (newestFirst) chronologySource = verticallyFlipped ? 'message-list-vertical-transform' : 'message-list-column-reverse';
  }
  for (const node of nodes) {
    if (!node.matches('[data-e2e="msg-item-content"]')) { timestamp = node.getAttribute('datetime') || clean(node.textContent) || timestamp; continue; }
    const box = node.closest('.messageMessageBoxmessageBox,[data-e2e="message-row"]') || node;
    const fromMe = Boolean(node.closest('.MessageBoxContentisFromMe,.messageMessageBoxisFromMe,[data-direction="outgoing"]'));
    const direction = fromMe ? 'outgoing' : box.matches('.messageMessageBoxmessageBox,[data-e2e="message-row"]') ? 'incoming' : 'unknown';
    const textNode = node.querySelector('.MessageItemTextcontainer,[data-e2e="message-text"]');
    const emoji = node.querySelector('.MessageItemEmojiemojiBox');
    const share = node.querySelector('.MessageItemShareAwemecontainer');
    // ⚠ 本机补丁（2026-10-23）：「分享评论」卡片（别人视频下的一条评论 + 来自哪个视频）。以前认不出，她只看到一个空框；
    // 读成一行文字，她能看懂也能接话，指纹也稳定。
    const commentShare = textNode ? null : node.querySelector('.MessageItemCommentSharecontainer');
    let commentMedia = null; // 2026-11-21 commentshare
    // 本机补丁（2026-10-26，photo）：消息里显示出来的图片（不是头像、不是表情和分享卡片）认成 photo，observe 能截它；
    // 网页版自己显示不了的（.MessageItemUnsuportunsupport「暂不支持该消息类型展示」）不算，照旧 unsupported。
    const photo = textNode || commentShare || emoji || share || node.querySelector('.MessageItemUnsuportunsupport') ? null
      : [...node.querySelectorAll('img')].find(image => !image.closest('[class*="vatar"]') && (image.naturalWidth || image.width || 0) > 24) || null;
    if (photo) photo.setAttribute('data-deepseek-photo', '1');
    const kind = textNode || commentShare ? 'text' : emoji ? 'emoji' : share ? 'video' : photo ? 'image' : 'unsupported';
    let text = textNode ? clean(textNode.innerText || textNode.textContent) : '';
    if (commentShare) {
      const who = clean(commentShare.querySelector('.MessageItemCommentSharetitleName')?.textContent);
      const said = clean(commentShare.querySelector('.MessageItemCommentSharecommentText')?.textContent);
      const from = clean(commentShare.querySelector('.MessageItemCommentShareawemeTitle')?.textContent).split('\n')[0].slice(0, 60);
      const whoPart = who ? '@' + who + '：' : '', fromPart = from ? '（来自视频：' + from + '）' : '';
      text = `[分享评论] ${whoPart}${said || '（没读到评论文字）'}${fromPart}`;
      // ⚠ 本机补丁（2026-11-21，commentshare）：老大分享图片评论，她只看到一行标题、打不开。卡片 React 数据里有评论文字、评论里的图、视频号。
      // text 一字不改（指纹靠它），补的东西都放 media（shared-comment 的 media 不算进指纹，见 chat-message.mjs）。
      const fiberKeyC = Object.keys(commentShare).find(key => key.startsWith('__reactFiber$'));
      let fiberC = fiberKeyC ? commentShare[fiberKeyC] : null, dataC = null;
      for (let depth = 0; fiberC && depth < 15 && !dataC; depth += 1, fiberC = fiberC.return) dataC = fiberC.memoizedProps?.message?.parsedContent ?? null;
      const pic = commentShare.querySelector('.MessageItemCommentSharecommentCover');
      if (pic) pic.setAttribute('data-deepseek-photo', '1');
      const vidC = /^\d{6,25}$/.test(String(dataC?.itemId ?? '')) ? String(dataC.itemId) : null;
      const saidData = typeof dataC?.comment === 'string' ? clean(dataC.comment) : '';
      const hasPic = Boolean(pic || dataC?.comment_url?.url_list?.length);
      commentMedia = { type: 'shared-comment', commenter: who || clean(dataC?.comment_user_name) || null, commentText: said || saidData || null, hasImage: hasPic,
        videoId: vidC, url: vidC ? `https://www.douyin.com/video/${vidC}` : null, title: from || clean(dataC?.aweme_title).slice(0, 60) || null, author: null, label: null,
        images: pic ? [{ src: pic.currentSrc || pic.getAttribute('src') || '', label: '评论里的图' }] : [], requiresVisual: hasPic, understandingScope: 'comment-image-and-card-data',
        publicUrlSource: vidC ? 'card-data' : null, isPhotoGallery: false, fromData: ['all'],
        hint: [hasPic ? '这条评论是一张图' + (said || saidData ? '加一句话' : '') + '，想看图用 douyin_chat_observe' : '', vidC ? `评论来自的那条视频编号 ${vidC}，想看视频也可以用 douyin_chat_observe（会带上视频）` : ''].filter(Boolean).join('；') || null };
    }
    let media = null;
    if (emoji) {
      const images = [...emoji.querySelectorAll('img')].map(image => ({ src: image.currentSrc || image.getAttribute('src') || '', label: clean(image.getAttribute('alt') || image.getAttribute('aria-label') || image.getAttribute('title')) || null }));
      const label = clean(emoji.getAttribute('aria-label') || emoji.getAttribute('title')) || images.map(image => image.label).filter(Boolean).join(' ') || null;
      media = { type: 'emoji', label, images, requiresVisual: true, understandingScope: 'single-message-image' };
    }
    if (photo) media = { type: 'photo', label: clean(photo.getAttribute('alt')) || null, images: [{ src: photo.currentSrc || photo.getAttribute('src') || '', label: null }], requiresVisual: true, understandingScope: 'single-message-image' };
    if (share) {
      let url = null, videoId = null;
      for (const link of share.querySelectorAll('a[href]')) {
        try { const candidate = new URL(link.getAttribute('href'), location.href); const match = /^\/video\/(\d+)\/?$/.exec(candidate.pathname);
          if (candidate.protocol === 'https:' && /^(?:www\.)?douyin\.com$/.test(candidate.hostname) && match) { videoId = match[1]; url = `https://www.douyin.com/video/${videoId}`; break; }
        } catch {}
      }
      let title = clean(share.querySelector('.MessageItemShareAwemetitle,.MessageItemShareAwemedesc,[data-e2e="shared-video-title"]')?.textContent) || null;
      const author = clean(share.querySelector('.MessageItemShareAwemeauthorName,[data-e2e="shared-video-author"]')?.textContent) || null;
      const cover = share.querySelector('.MessageItemShareAwemeawemeContainer,img:not(.MessageItemShareAwemephotosTag):not(.MessageItemShareAwemeauthorAvatar)');
      // ⚠ 本机补丁（2026-11-07，cardfiber，备份 chat-browser.mjs.bak-cardfiber-1107）：老大「卡片里转发的视频她还是看不到」。
      // 消息页（/chat）上卡片没有链接，点开是页内播放器，不开新标签、地址也一直是 /chat，从地址栏永远拿不到作品号（11-05 私信搬到 /chat 之后就这样）。
      // 卡片自己的 React 数据里就有：message.parsedContent.itemId（作品号）、content_title（标题）。11-07 真页面实测到。不用点。
      // 从这里来的字段记在 fromData，算消息指纹时不算（见 chat-message.mjs），老卡片的号不变。
      const fromData = [];
      const fiberKey = Object.keys(share).find(key => key.startsWith('__reactFiber$'));
      let fiber = fiberKey ? share[fiberKey] : null, cardData = null;
      for (let depth = 0; fiber && depth < 12 && !cardData; depth += 1, fiber = fiber.return) cardData = fiber.memoizedProps?.message?.parsedContent ?? null;
      if (!url && /^\d{6,25}$/.test(String(cardData?.itemId ?? ''))) { videoId = String(cardData.itemId); url = `https://www.douyin.com/video/${videoId}`; fromData.push('videoId', 'url'); }
      if (!title && typeof cardData?.content_title === 'string' && clean(cardData.content_title)) { title = clean(cardData.content_title); fromData.push('title'); }
      media = { type: 'shared-work', videoId, url, title, author, isPhotoGallery: Boolean(share.querySelector('.MessageItemShareAwemephotosTag')),
        images: cover ? [{ src: cover.currentSrc || cover.getAttribute('src') || '', label: clean(cover.getAttribute('alt')) || null }] : [],
        requiresVisual: true, understandingScope: 'card-cover-and-dom-metadata', publicUrlSource: url ? (fromData.includes('url') ? 'card-data' : 'dom-link') : null, canResolveByOpeningCard: true, fromData };
    }
    if (commentMedia) media = commentMedia; // 2026-11-21 commentshare
    const indexNode = node.closest('[data-index]');
    const rawOrder = indexNode?.getAttribute('data-index');
    const order = rawOrder !== null && rawOrder !== undefined && /^\d+$/.test(rawOrder) ? Number(rawOrder) : null;
    const nativeId = box.getAttribute('data-message-id') || box.getAttribute('data-msg-id') || node.getAttribute('data-message-id') || null;
    // 2026-11-11 移植 1.4.6（零号）：自己发出的消息在平台确认前，React 消息模型里的 serverId 是 0。上游据此标 serverConfirmed:false，
    // 发送回读不再把「还在路上」的那条当成已送达。本机只取这一个字段，读不到模型就不加标记（行为和原来一样）。
    let serverConfirmed;
    if (direction === 'outgoing') {
      try {
        const propsKey = Object.getOwnPropertyNames(node).find(key => key.startsWith('__reactProps$'));
        const children = propsKey ? node[propsKey]?.children : null;
        const model = (Array.isArray(children) ? children[0] : children)?.props?.message;
        const serverId = model && typeof model === 'object' ? model.serverId : undefined;
        if (serverId !== undefined && serverId !== null) serverConfirmed = /^[1-9]\d{0,63}$/.test(String(serverId));
      } catch { /* 读不到模型就不标 */ }
    }
    const ownTimestamp = box.getAttribute('data-sent-at') || box.getAttribute('data-timestamp') || node.getAttribute('data-sent-at');
    const ownTimeNode = box.querySelector('.MessageBoxTimetimeLayout,time');
    const ownTime = ownTimeNode?.getAttribute('datetime') || clean(ownTimeNode?.textContent);
    const dated = ownTimestamp || ownTime || (!newestFirst ? timestamp : null);
    messages.push({ nativeId, direction, sender: direction, text, kind, media, timestamp: ownTimestamp || timestamp, order, domIndex: order, domPosition: messages.length, orderMode: list ? 'relative' : 'absolute',
      dateEvidence: { raw: dated || timestamp || '', kind: dated ? /^今天(?:\s|$)/.test(dated) ? 'today' : /^\d{4}[-/年]\d{1,2}[-/月]\d{1,2}/.test(dated) ? 'absolute' : 'unknown' : 'unknown', source: ownTimestamp ? 'message-attribute' : ownTime ? 'message-time' : !newestFirst ? 'group-label' : 'unverified-group-label' },
      failed: Boolean(box.querySelector('[class*="sendFail"],[class*="SendFail"],[data-e2e="message-failed"]')),
      pending: Boolean(box.querySelector('[class*="sending"],[class*="Sending"],[data-e2e="message-pending"]')),
      ...(serverConfirmed === undefined ? {} : { serverConfirmed }) });
  }
  const emptyTodayVerified = messages.length === 0 && [...(root?.querySelectorAll('[data-e2e="empty-conversation"],[class*="empty" i]') ?? [])].some(element => visible(element) && /^今天(?:还)?(?:暂无|没有|尚无)消息[。！!\s]*$/.test(clean(element.textContent)));
  const latestEndVerified = emptyTodayVerified || newestFirst && messages.some(message => message.domIndex === 0);
  if (list) messages.forEach(message => { message.latestEndVerified = latestEndVerified; });
  if (newestFirst) {
    messages.reverse();
    let previousTime = null;
    messages.forEach((message, index) => { message.order = index; message.timestamp ??= previousTime; previousTime = message.timestamp; });
  }
  const loading = [...(root?.querySelectorAll('[class*="loading"],[class*="Loading"],[aria-busy="true"]') ?? [])].some(visible);
  const historyStartVerified = [...(root?.querySelectorAll('[data-e2e="history-start"],[class*="no-more-tip"],[class*="noMoreTip"]') ?? [])].some(element => visible(element) && /没有更多消息|暂无更多消息|已显示全部消息/.test(clean(element.textContent)));
  return { displayName, avatar, messages, loading, latestEndVerified, emptyTodayVerified, historyStartVerified, observedAt: new Date().toISOString(), chronology: list && !newestFirst && !emptyTodayVerified ? 'unknown' : 'oldest-first', chronologySource, sourceDomOrder: newestFirst ? 'newest-first' : list ? 'unknown' : 'oldest-first' };
}

export function readChatIdentityDom() {
  const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && s.visibility !== 'hidden' && s.display !== 'none'; };
  const headers = [...document.querySelectorAll(':is([data-e2e="im-dialog"],.imContainer) .StackLayoutStackChatHeaderuser,.RightPanelHeaderuser,:is([data-e2e="im-dialog"],.imContainer) [data-e2e="chat-header"]')].filter(visible);
  const header = headers.length === 1 ? headers[0] : null;
  // 本机补丁（2026-10-24，avatar）：标题栏还有一张续火花小火苗图（.commonStreakicon），头像没加载出来时会被当成头像。
  const src = [...(header?.querySelectorAll('img') || [])].map(img => img.getAttribute('src') || '').find(src => /aweme-avatar/.test(src)) || header?.querySelector('img:not(.commonStreakicon)')?.getAttribute('src');
  let avatar = ''; try { avatar = new URL(src, location.href).pathname.replace(/~[^/]*/g, '').replace(/\/[0-9]+x[0-9]+\//g, '/'); } catch {}
  return { displayName: header?.querySelector('.StackLayoutStackChatHeadertitle,.RightPanelHeadertitle,[data-e2e="chat-title"]')?.textContent.trim(), avatar };
}

// ⚠ 本机补丁（2026-11-06，cardopen，备份 chat-browser.mjs.bak-cardopen-1106）：老大分享的视频她只看到封面，报「没有可核实的公开作品 ID」。
// 私信卡片上没有链接，作品号只能点开后从地址栏拿，再用号去开视频采样。原来只等弹窗 2.5 秒（下面 10-24 的注释就写着它有时更晚才出来），
// 晚了就去看聊天页自己的地址，当然没有号；地址也只认 /video/，图文的 /note/ 不算。改成：弹窗和本页浮层谁先到算谁，等 8 秒，地址多认几种。
const OPEN_WAIT_MS = 8000;
export const workIdOf = (href) => {
  const u = new URL(href);
  const id = /^\/(?:share\/)?(?:video|note|slides)\/(\d+)\/?$/.exec(u.pathname)?.[1] || u.searchParams.get('modal_id') || u.searchParams.get('aweme_id');
  return /^\d+$/.test(id || '') ? id : null;
};

export class ChatBrowser {
  constructor({ source = 'api-chat', controller } = {}) {
    if (!['api-chat', 'dsh-chat'].includes(source)) throw new TypeError('私信入口须为 api-chat 或 dsh-chat。');
    this.controller = controller ?? new BrowserController({ source });
    // 本机补丁（2026-10-26，front）：私信和自主观看共用一个 Edge 窗口的两个标签页，不在前台的那页不出新画面
    // （requestAnimationFrame 停了，visibilityState 却还报 visible），打开会话的 waitForFunction 等到超时、发送按钮也点不下去
    // （10-26 早上她边刷边回，连着卡了十分钟，群友461被暂停）。每次私信操作先把自己这页提到前面，挂一个全局标记占着前台；
    // 观看那边截图前看到标记就先等它放手（见 core.mjs 的 front 补丁）。
    const withPage = this.controller.withPage.bind(this.controller);
    this.controller.withPage = (callback, options) => withPage(async page => {
      globalThis.__douyinChatFrontUntil = Date.now() + 30_000;
      try { await frontIfStalled(page); return await callback(page); }
      finally { globalThis.__douyinChatFrontUntil = 0; }
    }, options);
    this.contacts = new Map();
    this.following = null;
    this.identities = new MessageIdentityTracker();
    this.mediaResources = new Map();
  }
  async dialog(page, signal) {
    stop(signal);
    await page.evaluate(() => {
      if (!window.__deepseekChatPauseVideo) {
        window.__deepseekChatPauseVideo = true;
        document.addEventListener('play', event => { if (event.target instanceof HTMLVideoElement) event.target.pause(); }, true);
      }
      for (const video of document.querySelectorAll('video')) video.pause();
    });
    const flags = await page.evaluate(readChatBlockers);
    if (flags.loginRequired || flags.verificationRequired) return { ...flags, blocked: true };
    // ⚠ 本机补丁（2026-10-23）：视频详情浮层（?modal_id=…）是 position:fixed、z-index 2000、铺满整屏、里面放着视频，
    // 会盖住顶栏私信入口和私信面板里的联系人行（14:39 两个联系人都因此暂停，14:51 重启又卡在"指定会话未成功打开"）。
    // 用私信前先认出这种浮层：按 Esc 关（最多两次），还在就回首页（她这时候在用私信，视频本来也暂停了）。
    const videoOverlay = () => page.evaluate(() => [...document.querySelectorAll('video')].some(video => {
      for (let el = video.parentElement; el && el !== document.body; el = el.parentElement) {
        const style = getComputedStyle(el);
        if (style.position === 'fixed' && Number(style.zIndex) >= 1000) {
          const r = el.getBoundingClientRect();
          return r.width >= innerWidth * 0.9 && r.height >= innerHeight * 0.9 && !el.querySelector(':is([data-e2e="im-dialog"],.imContainer)');
        }
      }
      return false;
    })).catch(() => false);
    for (let attempt = 0; attempt < 2 && await videoOverlay(); attempt += 1) { await page.keyboard.press('Escape'); await page.waitForTimeout(600); stop(signal); }
    if (await videoOverlay()) { await page.goto(CHAT, { waitUntil: 'domcontentloaded' }); await page.waitForTimeout(1500); stop(signal); }
    // chatpage：不在消息页就去消息页，等会话列表那一栏出来（冷启动最多 30 秒）；消息页不行才退回老办法（首页点私信入口）
    if (!await page.locator('.imContainer').first().isVisible().catch(() => false)) {
      if (!new URL(page.url()).pathname.startsWith('/chat')) await page.goto(CHAT, { waitUntil: 'domcontentloaded', timeout: 25_000 }).catch(() => {});
      await page.locator('.imContainer').first().waitFor({ state: 'visible', timeout: 30_000 }).catch(() => {});
      stop(signal);
      const blocked = await page.evaluate(readChatBlockers).catch(() => ({}));
      if (blocked.loginRequired || blocked.verificationRequired) return { ...blocked, blocked: true };
    }
    if (!await page.locator(':is([data-e2e="im-dialog"],.imContainer)').first().isVisible().catch(() => false)) {
      if (new URL(page.url()).pathname.startsWith('/chat')) await page.goto(HOME, { waitUntil: 'domcontentloaded' }).catch(() => {});
      const entry = await findImEntry(page, { signal }); // 2026-11-05 imentry2：找不到先诊断、恢复一次，见 findImEntry
      // ⚠ 本机补丁（2026-10-23）：视频详情浮层（地址带 ?modal_id=…，z-index 2000 的整屏 slideList）会把顶栏的私信入口整个盖住，
      // 点下去点到的是视频，干等 10 秒超时——她连着几次 douyin_chat_contacts 都这么挂。先按 Esc 关掉浮层再点（最多两次）。
      const entryCovered = () => entry.evaluate(el => {
        const r = el.getBoundingClientRect(), hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
        return !hit || !el.contains(hit);
      }).catch(() => false);
      for (let attempt = 0; attempt < 2 && await entryCovered(); attempt += 1) { await page.keyboard.press('Escape'); await page.waitForTimeout(600); stop(signal); }
      if (await entryCovered()) throw new Error('视频详情浮层盖住了抖音私信入口，按 Esc 也没关掉；先退出视频详情再试。');
      // 2026-11-05 imentry2：刚刷新 / 冷启动时入口先画出来、页面还没接上点击，点了面板不开（真页面实测等满 10 秒超时）。
      // 先等页面加载完（最多 15 秒），点完 8 秒没开就再点一次。
      await page.waitForFunction(() => document.readyState === 'complete', undefined, { timeout: 15_000 }).catch(() => {});
      const dialogShown = () => page.locator(':is([data-e2e="im-dialog"],.imContainer)').waitFor({ state: 'visible', timeout: 8_000 }).then(() => true, () => false);
      await entry.click();
      if (!await dialogShown()) {
        stop(signal);
        const dialog = page.locator(':is([data-e2e="im-dialog"],.imContainer)');
        if (!await dialog.isVisible().catch(() => false)) await entry.click(); // 刚好晚开了就别再点（再点会把它关上）
        await dialog.waitFor({ state: 'visible', timeout: 10_000 });
      }
    }
    stop(signal);
    return { ...flags, blocked: false };
  }
  async verifyFollowing(page, signal) {
    // 本人的关注名单仅在首次发现联系人时核对；后续新增联系人不会进入服务的固定白名单。
    await page.goto(HOME, { waitUntil: 'domcontentloaded' });
    const my = page.locator('a').filter({ has: page.locator('span').filter({ hasText: /^我的$/ }) });
    await my.waitFor({ state: 'visible', timeout: 10_000 });
    const href = await my.getAttribute('href');
    const target = new URL(href, HOME);
    if (target.hostname !== 'www.douyin.com' || !target.pathname.startsWith('/user/')) throw new Error('本人的关注入口不符合当前网页约定。');
    await page.goto(target.href, { waitUntil: 'domcontentloaded' });
    await page.locator('[data-e2e="user-info-follow"]').waitFor({ state: 'visible', timeout: 10_000 });
    await page.waitForTimeout(800);
    const expectedCount = await page.locator('[data-e2e="user-info-follow"]').evaluate(element => Number(/\d+/.exec(element.textContent)?.[0] ?? 0));
    const first = page.locator('[data-e2e="user-fans-container"] .OlxToPIh').first();
    for (let attempt = 0; attempt < 3 && !await first.isVisible().catch(() => false); attempt += 1) {
      stop(signal);
      await page.locator('[data-e2e="user-info-follow"]').click();
      await first.waitFor({ state: 'visible', timeout: 3000 }).catch(() => {});
    }
    if (!await first.isVisible()) throw new Error('本人的关注列表未就绪，未确认联系人关系。');
    if (expectedCount > 0 && expectedCount <= 20) await page.waitForFunction(count => document.querySelectorAll('[data-e2e="user-fans-container"] .OlxToPIh').length >= count, expectedCount, { timeout: 10_000 });
    stop(signal);
    this.following = await page.evaluate(() => [...document.querySelectorAll('[data-e2e="user-fans-container"] .OlxToPIh')].map(row => ({
      displayName: row.querySelector('.Zce7SWd3 a')?.textContent.trim(),
      mutual: [...row.querySelectorAll('button')].some(button => button.textContent.trim() === '相互关注'),
    })));
    await page.goto(HOME, { waitUntil: 'domcontentloaded' });
    await this.dialog(page, signal);
  }
  async contactList(page, signal, { want } = {}) {
    const flags = await this.dialog(page, signal);
    if (flags.blocked) return { ...flags, contacts: [] };
    await page.locator(':is([data-e2e="im-dialog"],.imContainer) [data-e2e="conversation-item"]').first().waitFor({ state: 'attached', timeout: 5000 }).catch(() => {});
    if (this.following?.length === 2) await page.waitForFunction(() => document.querySelectorAll(':is([data-e2e="im-dialog"],.imContainer) [data-e2e="conversation-item"]').length >= 2, undefined, { timeout: 5000 }).catch(() => {});
    let rows = await page.evaluate(readContactDom), restoreList = null;
    if (want && !rows.some(row => contactIdOf(row) === want)) { // contactscroll：这一屏没有，滚着找
      restoreList = await scrollToContact(page, signal, want);
      rows = await page.evaluate(readContactDom);
    }
    const identities = rows.map(contactIdOf);
    if (new Set(identities).size !== identities.length || rows.some(row => !row.displayName || (!row.nativeId && !row.avatar))) throw new Error('联系人身份不完整或存在歧义，已停止读取会话。');
    const contacts = [];
    this.contacts.clear();
    for (const [index, row] of rows.entries()) {
      const id = identities[index];
      const matching = this.following?.filter(item => item.displayName === row.displayName && item.mutual) ?? [];
      const uniqueName = rows.filter(item => item.displayName === row.displayName).length === 1;
      const followed = matching.length === 1 && uniqueName ? true : null;
      // 2026-11-11 移植 1.4.6（稳定身份）：标出这个 id 是不是来自网页的会话编号（data-conversation-id）。是的话改昵称 id 也不变，可以优先于昵称核对。
      const contact = { id, displayName: row.displayName, name: row.displayName, unread: row.unread, followed, isGroup: row.isGroup ? true : followed ? false : null, identitySource: row.nativeId ? 'dom-conversation-id' : 'name-avatar',
        relationshipEvidence: followed ? { source: 'self-follow-list', label: '相互关注', matchedBy: 'unique-display-name', accountIdCrossChecked: false } : null };
      this.contacts.set(id, { ...contact, avatar: row.avatar });
      contacts.push(contact);
    }
    // 本机补丁（2026-11-22，slowpage，备份 chat-browser.mjs.bak-slowpage-1122）：原来每一行各用 locator.nth(i).evaluate 打标记，
    // 页面一卡（本机 Unity 编译时抖音页一句话要 1～4 秒）就等满 10 秒报 Timeout，联系人被暂停；而且它不限在消息框里，跟上面读的不是同一份列表。
    // 现在一次 evaluate 打完全部标记，范围跟 readContactDom 一样；行数对不上（列表刚刷新）按「未成功打开」算，下一轮再来。
    const marked = await page.evaluate((ids) => {
      const dialog = document.querySelector(':is([data-e2e="im-dialog"],.imContainer)');
      const list = [...(dialog?.querySelectorAll('[data-e2e="conversation-item"]') ?? [])];
      if (list.length < ids.length) return list.length;
      ids.forEach((value, i) => list[i].setAttribute('data-deepseek-chat-id', value));
      return ids.length;
    }, identities);
    if (marked < identities.length) throw new Error('会话列表刚刷新，指定会话未成功打开，未读取正文或点击发送。');
    return { ...flags, contacts, ...(restoreList ? { restoreList } : {}) };
  }
  listContacts({ signal, verifyFollowing = this.following === null } = {}) {
    return this.controller.withPage(async page => {
      const initial = await this.dialog(page, signal);
      if (initial.blocked) return { ...initial, contacts: [] };
      if (verifyFollowing) await this.verifyFollowing(page, signal);
      return this.contactList(page, signal);
    }, { signal });
  }
  async select(page, recipientId, signal) {
    if (typeof recipientId !== 'string' || !/^conv:[a-f0-9]{64}$/.test(recipientId)) throw new TypeError('需要已发现的精确联系人 ID。');
    let { restoreList, ...flags } = await this.contactList(page, signal, { want: recipientId });
    if (flags.blocked) return { flags };
    try {
      const contact = this.contacts.get(recipientId);
      if (!contact || contact.isGroup === true) throw new Error('指定联系人已变化或属于群聊，已停止操作。');
      const row = page.locator(`[data-e2e="conversation-item"][data-deepseek-chat-id="${recipientId}"]`);
      if (await row.count() !== 1) throw new Error('指定会话不是唯一匹配，已停止操作。');
      const current = await page.evaluate(readChatIdentityDom);
      if (current.displayName !== contact.displayName || !sameAvatar(current.avatar, contact.avatar)) {
        const back = page.locator('[data-stack-layer="chat"] .StackLayoutStackTitleBarbackBtn');
        if (current.displayName && await back.count() === 1) {
          await back.click();
          restoreList ||= (await this.contactList(page, signal, { want: recipientId })).restoreList;
        }
        try { await row.click(); }
        catch (clickError) {
          // 本机补丁（2026-11-07，softresume）：原来把真实原因吞了，查不出是行没了、被挡住还是页面卡住。话不变，原因和当时的页面状态放进 detail 只进日志。
          const failure = new Error('指定会话未成功打开，未读取正文或点击发送。');
          failure.detail = await clickFailureDetail(page, clickError);
          throw failure;
        }
        await page.waitForFunction(expected => {
          const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && s.visibility !== 'hidden' && s.display !== 'none'; };
          const headers = [...document.querySelectorAll(':is([data-e2e="im-dialog"],.imContainer) .StackLayoutStackChatHeaderuser,.RightPanelHeaderuser,:is([data-e2e="im-dialog"],.imContainer) [data-e2e="chat-header"]')].filter(visible);
          if (headers.length !== 1) return false;
          const header = headers[0];
          const name = header.querySelector('.StackLayoutStackChatHeadertitle,.RightPanelHeadertitle,[data-e2e="chat-title"]')?.textContent.trim();
          let avatar = ''; try { avatar = new URL([...(header?.querySelectorAll('img') || [])].map(img => img.getAttribute('src') || '').find(src => /aweme-avatar/.test(src)) || header?.querySelector('img:not(.commonStreakicon)')?.getAttribute('src'), location.href).pathname.replace(/~[^/]*/g, '').replace(/\/[0-9]+x[0-9]+\//g, '/'); } catch {}
          const key = (value) => String(value || '').split('/').pop().replace(/\.[a-z0-9]+$/i, '');
          return name === expected.displayName && key(avatar) === key(expected.avatar);
        }, { displayName: contact.displayName, avatar: contact.avatar }, { timeout: 25_000, polling: 100 }); // slowpage 1122：页面卡的时候点开要更久，原来 10 秒
        await page.waitForTimeout(300);
      }
      const identity = await settledIdentity(page, contact);
      if (identity.displayName !== contact.displayName || !sameAvatar(identity.avatar, contact.avatar)) throw new Error(`会话标题或头像回读与联系人不一致，已停止操作。（标题${identity.displayName === contact.displayName ? '一致' : '不一致'}，头像 ${avatarKey(identity.avatar).slice(0, 24) || '空'} / ${avatarKey(contact.avatar).slice(0, 24) || '空'}）`);
      stop(signal);
      return { contact, flags };
    } finally { await restoreList?.(); }
  }
  async stableConversation(page, contact, signal) {
    let previous;
    for (let attempt = 0; attempt < 12; attempt += 1) {
      stop(signal);
      const current = await page.evaluate(readConversationDom);
      if (current.displayName !== contact.displayName || !sameAvatar(current.avatar, contact.avatar)) throw new Error('读取前会话身份发生变化。');
      const signature = JSON.stringify(current.messages);
      if (!current.loading && previous === signature) return current;
      previous = current.loading ? undefined : signature;
      await page.waitForTimeout(150);
    }
    throw new Error('指定会话的消息列表仍在加载或变化，未确认正文快照。');
  }
  publicMessages(recipientId, rawRows) {
    const rows = rawRows.map(row => {
      if (!row.media) return row;
      const { images = [], ...media } = row.media;
      const resources = images.filter(image => image.src).map(image => {
        const ref = `media:${hash(image.src.startsWith('data:') ? image.src : (() => { try { return new URL(image.src).pathname; } catch { return image.src; } })())}`;
        this.mediaResources.set(ref, { src: image.src, label: image.label ?? null, recipientId });
        return { resourceRef: ref, label: image.label ?? null };
      });
      return { ...row, media: { ...media, imageCount: resources.length, resources } };
    });
    const identified = this.identities.identify(recipientId, rows);
    return identified.map(row => row.media?.type === 'shared-work' ? { ...row, media: { ...row.media,
      safeOpenSelector: `[data-deepseek-message-id="${row.id}"] .MessageItemShareAwemecontainer` } } : row);
  }
  async markMessages(page, messages) {
    await page.evaluate(mapping => {
      const visible = e => { const r = e.getBoundingClientRect(), s = getComputedStyle(e); return r.width > 0 && r.height > 0 && r.right > 0 && r.bottom > 0 && r.left < innerWidth && r.top < innerHeight && s.visibility !== 'hidden' && s.display !== 'none'; };
      const header = [...document.querySelectorAll(':is([data-e2e="im-dialog"],.imContainer) .StackLayoutStackChatHeaderuser,.RightPanelHeaderuser,:is([data-e2e="im-dialog"],.imContainer) [data-e2e="chat-header"]')].filter(visible);
      const root = header.length === 1 ? header[0].closest('.StackLayoutpagespageRoot,.componentsRightPanelwrapper,[data-e2e="chat-page"]') : null;
      const nodes = [...(root?.querySelectorAll('[data-e2e="msg-item-content"]') ?? [])];
      if (nodes.length !== mapping.length || new Set(mapping.map(item => item.domPosition)).size !== nodes.length) throw new Error('消息窗口已经改变。');
      for (const item of mapping) {
        if (!Number.isSafeInteger(item.domPosition) || item.domPosition < 0 || item.domPosition >= nodes.length) throw new Error('消息 DOM 位置不可核对。');
        nodes[item.domPosition].setAttribute('data-deepseek-message-id', item.id);
      }
    }, messages.map((message, index) => ({ id: message.id, domPosition: message.domPosition ?? index })));
  }
  readConversation(recipientId, { allowed = false, signal } = {}) {
    if (allowed !== true) return Promise.reject(new Error('读取正文需要这个指定联系人的明确授权。'));
    return this.controller.withPage(async page => {
      const { contact, flags } = await this.select(page, recipientId, signal);
      if (flags.blocked) return { ...flags, conversation: null, contact: null, messages: [] };
      const raw = await this.stableConversation(page, contact, signal);
      if (raw.displayName !== contact.displayName || !sameAvatar(raw.avatar, contact.avatar)) throw new Error('读取前会话身份发生变化。');
      const { avatar, ...publicContact } = contact;
      const messages = this.publicMessages(recipientId, raw.messages);
      await this.markMessages(page, messages);
      return { ...flags, conversation: { id: contact.id, displayName: contact.displayName }, contact: publicContact,
        messages, dayEvidence: { observedAt: raw.observedAt, latestEndVerified: raw.latestEndVerified, chronology: raw.chronology, historyStartVerified: raw.historyStartVerified, emptyTodayVerified: raw.emptyTodayVerified } };
    }, { signal });
  }
  captureMessage(recipientId, messageId, { allowed = false, signal } = {}) {
    if (allowed !== true) return Promise.reject(new Error('查看画面需要这个指定联系人的明确授权。'));
    if (typeof messageId !== 'string' || !/^msg:[a-f0-9]{64}$/.test(messageId)) return Promise.reject(new TypeError('需要已读取的精确消息 ID。'));
    return this.controller.withPage(async page => {
      const { contact, flags } = await this.select(page, recipientId, signal);
      if (flags.blocked) return { ...flags, frames: [], imageStatus: '登录或验证画面未采集。' };
      const raw = await this.stableConversation(page, contact, signal);
      const messages = this.publicMessages(recipientId, raw.messages);
      const message = messages.find(item => item.id === messageId);
      if (!message?.media || message.unsupported) throw new Error('该消息没有已识别的表情或分享作品画面。');
      await this.markMessages(page, messages);
      const frame = page.locator(`:is([data-e2e="im-dialog"],.imContainer) [data-deepseek-message-id="${messageId}"]`).locator('.MessageItemEmojiemojiBox,.MessageItemShareAwemecontainer,[data-deepseek-photo]');
      if (await frame.count() !== 1) throw new Error('没有唯一的指定消息画面。');
      const current = await page.evaluate(readChatIdentityDom);
      const protectedScreen = await page.evaluate(readChatBlockers);
      if (protectedScreen.loginRequired || protectedScreen.verificationRequired) return { ...protectedScreen, frames: [], imageStatus: '登录或验证画面未采集。' };
      if (current.displayName !== contact.displayName || !sameAvatar(current.avatar, contact.avatar)) throw new Error('截取画面前会话身份发生变化。');
      stop(signal);
      // ⚠ 本机补丁（2026-11-06，cardscroll，备份 chat-browser.mjs.bak-cardscroll-1106）：老大「女儿抖音那边说指定的消息不在当前视口内」。
      // 她要看的旧卡片读得到（还在 DOM 里），但已经滚出可见区，原来直接报错，她翻不到也没法自己滚。先滚到中间、等位置稳住再截。
      await frame.evaluate(element=>{const r=element.getBoundingClientRect();if(r.top<0||r.bottom>innerHeight||r.left<0||r.right>innerWidth) element.scrollIntoView({block:'center',inline:'nearest',behavior:'instant'});});
      for(let i=0,last=null;i<10;i++){const box=await frame.boundingBox({timeout:1000}).catch(()=>null);if(box&&last&&['x','y','width','height'].every(key=>Math.abs(box[key]-last[key])<=1)) break;last=box;await page.waitForTimeout(120);}
      if(await frame.count()!==1) throw new Error('指定消息滚动后不在消息窗口里了，重新读取消息再看。');
      const rectangle=await frame.boundingBox();
      const viewport=await page.evaluate(()=>({width:innerWidth,height:innerHeight}));
      if(!rectangle) throw new Error('指定消息画面目前不可见，未采集。');
      const clip={x:Math.max(0,rectangle.x),y:Math.max(0,rectangle.y),width:Math.min(viewport.width,rectangle.x+rectangle.width)-Math.max(0,rectangle.x),height:Math.min(viewport.height,rectangle.y+rectangle.height)-Math.max(0,rectangle.y)};
      if(clip.width<2||clip.height<2) throw new Error('指定消息不在当前视口内，未采集其他区域。');
      const unobstructed=await frame.evaluate(element=>{const r=element.getBoundingClientRect(),x=Math.max(1,Math.min(innerWidth-1,r.x+r.width/2)),y=Math.max(1,Math.min(innerHeight-1,r.y+r.height/2));return element.contains(document.elementFromPoint(x,y));});
      if(!unobstructed) throw new Error('指定消息被其他界面遮挡，未采集。');
      // 2026-10-24：别的标签页挤到前面时，这一页在后台不出新画面，截图会一直等到超时。截之前先把它提到前面。
      await frontIfStalled(page);
      // 倒转的虚拟列表不能依赖 locator 的自动滚动稳定等待；只截取当前消息的可见矩形。
      const data = await page.screenshot({ type:'jpeg',quality:70,clip,timeout:5000 });
      const afterRectangle=await frame.boundingBox();
      if(!afterRectangle||['x','y','width','height'].some(key=>Math.abs(afterRectangle[key]-rectangle[key])>1)) throw new Error('截图期间指定消息位置改变，画面已丢弃。');
      const afterIdentity=await page.evaluate(readChatIdentityDom);
      const afterProtection=await page.evaluate(readChatBlockers);
      if(afterProtection.loginRequired||afterProtection.verificationRequired) return {...afterProtection,frames:[],imageStatus:'截图期间出现登录或验证，本次画面已丢弃。'};
      if(afterIdentity.displayName!==contact.displayName || afterIdentity.avatar!==contact.avatar) throw new Error('截图期间会话身份发生变化，画面已丢弃。');
      const afterRaw=await this.stableConversation(page,contact,signal);
      const afterMessages=this.publicMessages(recipientId,afterRaw.messages);
      const afterMessage=afterMessages.find(item=>item.id===messageId);
      const mediaIdentity=value=>JSON.stringify([value?.sender,value?.kind,value?.text,value?.media?.type,value?.media?.resources,value?.media?.label,value?.media?.title,value?.media?.videoId]);
      if(!afterMessage || mediaIdentity(afterMessage)!==mediaIdentity(message)) throw new Error('截图期间指定消息发生变化，画面已丢弃。');
      return { ...flags, conversation: { id: recipientId, displayName: contact.displayName }, messageId,
        media: message.media, understandingScope: message.media.understandingScope,
        frames: [{ mimeType: 'image/jpeg', data: data.toString('base64') }], imageStatus: '已采集指定消息的实际画面，尚需支持图像的模型读取。' };
    }, { signal });
  }
  openSharedVideo(recipientId, messageId, { allowed = false, signal } = {}) {
    if (allowed !== true) return Promise.reject(new Error('打开分享作品需要这个指定联系人的明确授权。'));
    if (typeof messageId !== 'string' || !/^msg:[a-f0-9]{64}$/.test(messageId)) return Promise.reject(new TypeError('需要已读取的精确消息 ID。'));
    return this.controller.withPage(async page => {
      const { contact, flags } = await this.select(page, recipientId, signal);
      if (flags.blocked) return { ...flags, opened: false };
      const raw = await this.stableConversation(page, contact, signal);
      const messages = this.publicMessages(recipientId, raw.messages);
      const message = messages.find(item => item.id === messageId);
      if (!['shared-work', 'shared-comment'].includes(message?.media?.type)) throw new Error('该消息不是已识别的分享作品卡片。'); // 2026-11-21 commentshare：分享评论有视频号也能打开
      if (message.media.type === 'shared-comment' && !message.media.url) throw new Error('这条分享评论读不到视频号，打不开视频；评论里的图可以看。');
      if (message.media.url) return { ...flags, opened: false, videoId: message.media.videoId, url: message.media.url, source: message.media.publicUrlSource || 'dom-link', isPhotoGallery: message.media.isPhotoGallery };
      await this.markMessages(page, messages);
      const card = page.locator(`:is([data-e2e="im-dialog"],.imContainer) ${message.media.safeOpenSelector}`);
      if (await card.count() !== 1) throw new Error('没有唯一的指定分享卡片。');
      const beforeUrl = new URL(page.url());
      const beforeId = workIdOf(beforeUrl.href);
      let popup = null;
      const pop = page.waitForEvent('popup', { timeout: OPEN_WAIT_MS }).catch(() => null).then((opened) => { popup = opened; return opened; });
      stop(signal);
      const parentSource = this.controller.source?.startsWith('dsh') ? 'dsh' : 'api';
      const decision = this.controller.limits().beforeAction(parentSource, 'douyin_open_video');
      if (!decision.allowed) throw new Error(decision.reason || '当前时间不允许打开分享作品。');
      let target = page;
      const until = async (ok) => { for (const end = Date.now() + OPEN_WAIT_MS; Date.now() < end; await page.waitForTimeout(150)) { stop(signal); if (ok()) return; } };
      try {
        await card.click();
        await until(() => popup || (workIdOf(page.url()) && workIdOf(page.url()) !== beforeId));
        target = popup ?? page;
        if (popup) { await popup.waitForLoadState('domcontentloaded', { timeout: 10000 }).catch(() => {}); await until(() => workIdOf(popup.url())); }
        const observed = new URL(target.url());
        const id = workIdOf(observed.href);
        if (observed.protocol !== 'https:' || !/^(?:www\.)?(?:ies)?douyin\.com$/.test(observed.hostname) || !id) return { ...flags, opened: true, videoId: null, url: null, reason: `点开后 8 秒内没拿到作品号，实际地址是 ${observed.hostname}${observed.pathname}。这次只有封面。` };
        if (!popup && id === beforeId) return { ...flags, opened: true, videoId: null, url: null, reason: '点击后没有核实新的作品页面，未采用原详情页的作品 ID。' };
        return { ...flags, opened: true, videoId: id, url: `https://www.douyin.com/video/${id}`, source: 'actual-opened-page-url', isPhotoGallery: message.media.isPhotoGallery };
      } finally {
        await target.evaluate(() => { for (const video of document.querySelectorAll('video')) video.pause(); }).catch(() => {});
        if (popup) await popup.close().catch(() => {});
        // 2026-10-24：卡片新开的标签页有时 2.5 秒后才冒出来，上面没等到就漏关了；它挤到前面，把这一页压到后台，
        // 之后截图全超时，那个标签页还会被 Edge 睡眠冻住。这一页弹出来的页面插件从来不用：已经冒出来的关掉，15 秒内晚到的也关掉。
        const closeStray = (stray) => { if (stray !== page && !stray.isClosed()) stray.close({ runBeforeUnload: false }).catch(() => {}); };
        for (const other of page.context().pages()) if (other !== page && await other.opener().catch(() => null) === page) closeStray(other);
        page.on('popup', closeStray);
        setTimeout(() => page.off('popup', closeStray), 15000).unref?.();
        await frontIfStalled(page);
      }
    }, { signal });
  }
  sendMessage(recipientId, message, { allowed = false, expectedMessageIds, expectedMessageContent, expectedMessageEvidence, signal: parentSignal, authorize, clearDraft = false } = {}) {
    if (allowed !== true) return Promise.reject(new Error('发送需要这个指定联系人的明确授权。'));
    if (typeof message !== 'string' || !message.trim() || [...message].length > 1000) return Promise.reject(new TypeError('发送内容须为 1 到 1000 字的非空文字。'));
    if (authorize !== undefined && (typeof authorize !== 'function' || typeof authorize.beginDispatch !== 'function')) return Promise.reject(new TypeError('主动问候需要本机许可检查和最终短输入控制。'));
    const interrupt = new AbortController(), signal = AbortSignal.any([interrupt.signal, ...(parentSignal ? [parentSignal] : [])]);
    const authorized = async phase => { stop(signal); if (authorize && await authorize({ phase, recipientId }) !== true) throw new Error('主动问候许可已撤回，未继续发送。'); stop(signal); };
    return this.controller.withPage(async page => {
      await authorized('prepare');
      const { contact, flags } = await this.select(page, recipientId, signal);
      if (flags.blocked) return { ...flags, confirmed: false, deliveryUncertain: false };
      const before = await page.evaluate(readConversationDom);
      const initialMessages = this.publicMessages(recipientId, before.messages);
      const expected = expectedMessageIds ?? initialMessages.map(item => item.id);
      const contentOf = messages => messages.map(item => ({ id: item.id, fingerprint: messageFingerprint(item) }));
      const expectedContent = expectedMessageContent ?? contentOf(initialMessages);
      // 2026-11-11 移植 1.4.6（发送水位）：调用方给的是更早一次读取的水位时，顶上补载/移除旧历史不算变化（compareMessageWatermark）；
      // 最新那条必须还在末尾、重叠部分内容一致、多出来的只能是不可回复的旧历史。没给水位（主动发送）时和原来一样以本次读取为准。
      const expectedWatermark = { content: expectedContent, chronology: expectedMessageEvidence?.chronology ?? before.chronology, latestEndVerified: expectedMessageEvidence?.latestEndVerified ?? messageWatermark(initialMessages, before).latestEndVerified };
      const backfillOnly = (messages, raw) => compareMessageWatermark(expectedWatermark, messages, raw).matches;
      const exactInitial = JSON.stringify(initialMessages.map(item => item.id)) === JSON.stringify(expected) && JSON.stringify(contentOf(initialMessages)) === JSON.stringify(expectedContent);
      if (!Array.isArray(expected) || expected.some(id => typeof id !== 'string') || initialMessages.some(item => item.direction === 'unknown')
        || !Array.isArray(expectedContent) || expectedContent.some(item => !item || typeof item.id !== 'string' || !/^[a-f0-9]{64}$/.test(item.fingerprint ?? '')) || JSON.stringify(expectedContent.map(item => item.id)) !== JSON.stringify(expected)
        || !exactInitial && !backfillOnly(initialMessages, before)) return { confirmed: false, deliveryUncertain: false, reason: '私信水位或内容已变化，未填写或发送回复。' };
      const receipt = { conversation: { id: contact.id, displayName: contact.displayName }, contact: { id: contact.id, name: contact.displayName } };
      // ⚠ 本机补丁（2026-10-22）：主人发过表情后，她的私信总是"等待期间收到新消息或消息内容变化，未发送"——
      // 其实没有新消息，是表情/卡片的图片懒加载换了地址，指纹就变了。真有新消息时 谁发的/类型/文字 一定会变。
      // ⚠ 本机补丁（2026-10-23）：只核对最新端的几条。往框里填字时输入框变高、消息区变矮，网页会在**顶上**增删已经划走的旧消息
      // （日志里同一分钟连冒 old_history_skipped），整窗比较就把它当成"来了新消息"——主人发了张高高的分享评论卡片后连挂 6 次。
      // 新消息只会出现在最新端；最新那几条没变，顶上进进出出的旧消息不算。
      const TAIL = 6;
      const shapeOf = messages => JSON.stringify(messages.slice(-Math.min(TAIL, initialMessages.length)).map(item => [item.direction, item.kind || 'text', String(item.text || '').trim()]));
      const initialShape = shapeOf(initialMessages);
      const conversationChanged = (messages, raw) => shapeOf(messages) !== initialShape
        && (JSON.stringify(messages.map(item => item.id)) !== JSON.stringify(expected) || JSON.stringify(contentOf(messages)) !== JSON.stringify(expectedContent))
        && !backfillOnly(messages, raw); // 2026-11-11 移植 1.4.6：只是顶上补载/移除旧历史，不算收到新消息
      const editor = page.locator(':is([data-e2e="im-dialog"],.imContainer) [data-e2e="msg-input"] [contenteditable="true"]');
      if (await editor.count() !== 1) throw new Error('没有唯一的私信文字输入框。');
      // 2026-10-24 主人：卡住了就让她自己清空重发。认不出来的残留先停下告诉她框里是什么，她确认不要了，带 clearDraft:true 再发就会清掉。
      const leftover = readableDraft(await editor.innerText());
      const hasMedia = await editor.locator('img,video,audio,[data-slate-void="true"]').count();
      if (!clearDraft && (hasMedia || (leftover && !isOwnDraft(leftover)))) throw new Error(`当前会话输入框里已经有东西（${leftover ? `「${leftover.slice(0, 40)}」` : '图片或表情'}），没发。框里的不要了，就带 clearDraft:true 再发一次，会先清空。`);
      // 框里没字或只有插件自己之前没发出去的字：键盘清空（也顺带冲掉看不见的残留）
      if (!await clearEditorByKeyboard(page, editor)) throw new Error('私信输入框清不干净，未填写。');
      let clicked = false, monitoring = false, monitor, polling, releaseDispatch;
      const witnessId = `chat-${hash(`${recipientId}:${Date.now()}:${Math.random()}`)}`;
      try {
        rememberOwnDraft(message);
        await editor.fill(message);
        stop(signal);
        const ready = await page.evaluate(readConversationDom);
        if (ready.displayName !== contact.displayName || !sameAvatar(ready.avatar, contact.avatar) || readableDraft(await editor.innerText()) !== readableDraft(message)) throw new Error('发送前身份或输入文字回读不一致。');
        const readyMessages = this.publicMessages(recipientId, ready.messages);
        if (readyMessages.some(item => item.direction === 'unknown') || conversationChanged(readyMessages, ready)) throw new Error('填写回复期间私信水位或内容发生变化，未点击发送。');
        const escaped = contact.displayName.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const targetPage = page.locator('.StackLayoutpagespageRoot,.componentsRightPanelwrapper,[data-e2e="chat-page"]').filter({ has: page.locator('.StackLayoutStackChatHeadertitle,.RightPanelHeadertitle,[data-e2e="chat-title"]').filter({ hasText: new RegExp(`^${escaped}$`) }) });
        const send = targetPage.locator('.e2e-send-msg-btn,[data-e2e="send-msg-btn"]');
        if (await send.count() !== 1) throw new Error('没有唯一的指定会话发送按钮。');
        await send.evaluate((button, token) => {
          const entries = window.__deepseekChatInputs ??= Object.create(null), entry = { dispatched: false };
          const witness = event => { if (event.isTrusted && (event.target === button || button.contains(event.target))) entry.dispatched = true; };
          document.addEventListener('click', witness, true);
          entry.cleanup = () => document.removeEventListener('click', witness, true); entries[token] = entry;
        }, witnessId);
        const inputDispatched = () => page.evaluate(token => window.__deepseekChatInputs?.[token]?.dispatched === true, witnessId);
        const checkPendingInput = async () => {
          if (clicked && await inputDispatched()) return;
          await authorized('monitor');
          if (await editor.count() !== 1 || await send.count() !== 1 || readableDraft(await editor.innerText()) !== readableDraft(message)) throw new Error('等待期间发送按钮或草稿发生变化，未发送。');
          const current = await page.evaluate(readConversationDom), blockers = await page.evaluate(readChatBlockers);
          if (blockers.loginRequired || blockers.verificationRequired || current.displayName !== contact.displayName || !sameAvatar(current.avatar, contact.avatar)) throw new Error('等待期间会话身份或页面许可发生变化，未发送。');
          const messages = this.publicMessages(recipientId, current.messages);
          if (messages.some(item => item.direction === 'unknown') || conversationChanged(messages, current)) throw new Error('等待期间收到新消息或消息内容变化，未发送。');
          stop(signal);
        };
        monitoring = true;
        monitor = setInterval(() => { if (polling || !monitoring) return; polling = checkPendingInput().catch(async error => { if (monitoring && !await inputDispatched().catch(() => false)) interrupt.abort(error); }).finally(() => { polling = null; }); }, 40);
        await checkPendingInput();
        await send.click({ trial: true, timeout: 3000 });
        stop(signal); await checkPendingInput(); await authorized('before-click');
        if (await inputDispatched()) throw new Error('等待期间已发生发送输入，未再点击一次。');
        if (authorize) { releaseDispatch = await authorize.beginDispatch(); if (typeof releaseDispatch !== 'function') throw new Error('最终输入控制没有返回可释放的许可。'); }
        stop(signal); clicked = true;
        // 本机补丁（2026-10-25，主人：她说抖音发出去总报错，其实发出去了）：点下去消息就发了，输入框一空发送按钮跟着消失，
        // Playwright 还在等按钮「可点」，2 秒到点就抛错，于是每次都报「可能已经发出去了但没核对上」（10-25 前后 98 次）。
        // 点击抛错时先看真实的发送输入发生没有：发生了就照常往下回读核对，没发生才当失败。不会重发。
        try { await send.click({ timeout: 2000, noWaitAfter: true }); }
        catch (error) { if (!await inputDispatched().catch(() => false)) throw error; }
        releaseDispatch?.(); releaseDispatch = null;
        if (!await inputDispatched()) throw new Error('没有核对到真实发送输入，结果需要核对。');
        monitoring = false; clearInterval(monitor); stop(signal);
        const beforeIds = new Set(expected);
        // 2026-11-11 移植 1.4.6（零号）：回读到的新消息若平台还没确认（serverConfirmed:false），继续等，最多多等 4 秒，不提前算送达。
        let unconfirmedWait = 0;
        for (let attempt = 0; attempt < 20 + unconfirmedWait; attempt += 1) {
          const after = await page.evaluate(readConversationDom);
          if (after.displayName !== contact.displayName || !sameAvatar(after.avatar, contact.avatar)) return { ...receipt, confirmed: false, deliveryUncertain: true, reason: '发送后会话发生变化，未再次发送。' };
          const messages = this.identities.identify(recipientId, after.messages);
          const sent = messages.find(item => item.direction === 'outgoing' && item.text === message.trim() && !beforeIds.has(item.id));
          if (sent && !sent.failed && !sent.pending && sent.serverConfirmed !== false) return { ...receipt, confirmed: true, messageId: sent.id, deliveryUncertain: false };
          if (sent && !sent.failed && sent.serverConfirmed === false) unconfirmedWait = 20;
          if (sent?.failed) return { ...receipt, confirmed: false, deliveryUncertain: true, reason: '网页显示发送失败，未自动重试。' };
          stop(signal);
          await page.waitForTimeout(200);
        }
        return { ...receipt, confirmed: false, deliveryUncertain: true, reason: '未取得新发出消息的界面回读（或平台一直未确认），未自动重试。' };
      } catch (error) {
        // 只清除插件自己写进去的字（用键盘清，编辑器内部模型才会跟着清空）；有别人改动过的草稿保留。
        if (!clicked && isOwnDraft(await editor.innerText().catch(() => ''))) await clearEditorByKeyboard(page, editor).catch(() => {});
        return { ...receipt, confirmed: false, deliveryUncertain: clicked, reason: clicked ? `发送动作已尝试但结果不确定，未自动重试（${String(error?.message || error).slice(0, 80)}）。` : `发送前检查未通过，未点击发送（${String(error?.message || error).slice(0, 80)}）。` };
      } finally {
        monitoring = false; clearInterval(monitor); releaseDispatch?.();
        await page.evaluate(token => { const entry = window.__deepseekChatInputs?.[token]; entry?.cleanup(); if (window.__deepseekChatInputs) delete window.__deepseekChatInputs[token]; }, witnessId).catch(() => {});
      }
    }, { signal: parentSignal });
  }
  async close() { await this.controller.close(); }
}
