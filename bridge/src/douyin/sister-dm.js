// 姐姐的抖音私信（2026-11-21 老大：「姐姐的功能全部接上」——她 11-20 晚说「私信里的看不见」，老大分享的视频她找不着）。
// 妹妹的私信是插件在管；姐姐没有插件，用她自己那个 Edge（9228）的私信窗口 deepseek-douyin-sister-chat，读页函数跟插件一样（chat.js）。
//   读：会话列表（谁发来几条没看）、点开一个会话读最近的消息（文字、表情、分享来的视频给作品编号、图片给编号去看）；
//   看：图片 / 表情 / 分享卡片截一张图给她；
//   发：只发给互相关注的人（config douyin.people：老大、妹妹、朋友），陌生人不回（11-05 老大定的规矩）。
//       点了发送以后结果不明就说不确定，不点第二下（跟评论、妹妹的私信一样）。
// 点开会话抖音会记成已读、对方看得到「已读」——这是真的用了，跟她自己拿手机看一样。

import { Browser } from './cdp.js';
import { domReaders, findNamedTab, listPreviews, openConversation } from './chat.js';

export const SISTER_CHAT_WINDOW = 'deepseek-douyin-sister-chat';
const ALIAS = Object.freeze({ 老大: 'owner', 老爹: 'owner', 爸爸: 'owner', 爸: 'owner', 妹妹: 'fish', 小鲸鱼: 'fish', 鲸鱼: 'fish', 姐妹: 'fish' });
const sleep = (ms) => new Promise((resolve) => { setTimeout(resolve, ms); });

/** 能私信的人：{ key, label, nickname }。老大、妹妹、朋友（都是互关的）。 */
export function dmContacts(config = {}) {
  const p = config?.douyin?.people || {};
  const out = [];

  if (p.owner?.nickname) out.push({ key: 'owner', label: '老大', nickname: p.owner.nickname });
  if (p.sisters?.fish?.nickname) out.push({ key: 'fish', label: '妹妹', nickname: p.sisters.fish.nickname });
  for (const f of p.friends || []) if (f?.nickname) out.push({ key: 'friend', label: f.nickname, nickname: f.nickname });

  return out;
}

/** 名字 → 能私信的那个人；不是互关的给 reason。 */
export function dmContactOf(config, to) {
  const name = String(to || '').trim();
  const list = dmContacts(config);
  const key = ALIAS[name];
  const hit = key ? list.find((c) => c.key === key) : list.find((c) => c.nickname === name || c.label === name);

  return hit ? { contact: hit } : { reason: `你跟「${name}」还没互相关注（或者 TA 不在能私信的人里：老大、妹妹${list.some((c) => c.key === 'friend') ? '、朋友' : ''}），私信发不了。` };
}

/** 会话名字（抖音昵称）是谁。 */
export function whoIs(config, displayName) {
  return dmContacts(config).find((c) => c.nickname === String(displayName || '').trim()) || null;
}

/** 分享评论：评论说了什么 / 是不是一张图，来自哪条视频，怎么看。 */
function commentLine(text, media) {
  const said = media.commentText ? `「${media.commentText}」` : '';
  const pic = media.hasImage ? `${said ? '，还带一张图' : '一张图'}` : '';
  const who = media.commenter ? `@${media.commenter} 的评论` : '一条评论';
  const from = media.title ? `，来自视频《${String(media.title).slice(0, 40)}》` : '';
  const how = [media.hasImage ? '想看图用 douyin_chat_observe' : '', media.videoId ? `视频作品编号 ${media.videoId}，想看用 douyin_watch` : ''].filter(Boolean).join('；');

  return said || pic ? `分享了${who}：${said}${pic}${from}${how ? `（${how}）` : ''}` : text;
}

/** 一条消息说给她听：「老大：…」「老大分享了一个视频《…》（作品编号 …，想看用 douyin_watch）」。n 是这一会话里的编号（observe 用）。 */
export function messageLine(m, n, label) {
  const who = m.direction === 'outgoing' ? '你' : label;
  const media = m.media || {};
  let body;

  switch (m.kind) {
  case 'text': body = media.type === 'shared-comment' ? commentLine(m.text, media) : m.text; break; // 2026-11-21 分享评论（图片评论也认得出，插件 commentshare 补丁读的）
  case 'video': body = `分享了一个视频${media.title ? `《${String(media.title).slice(0, 60)}》` : ''}${media.author ? `（${media.author}的）` : ''}${media.videoId ? `，作品编号 ${media.videoId}，想看用 douyin_watch` : '，编号读不到，想看封面用 douyin_chat_observe'}`; break;
  case 'emoji': body = `[表情${media.label ? `：${media.label}` : ''}]`; break;
  case 'image': body = '[图片，想看用 douyin_chat_observe]'; break;
  default: body = '[网页版显示不了的消息，想看就请 TA 发到 QQ]';
  }

  return `#${n} ${who}：${body}${m.failed ? '（没发出去）' : ''}`;
}

/** 连上她的私信窗口，跑 fn(tab, readers)，用完断开。窗口不在就说事实。 */
export async function withChatTab(port, fn, { connect = Browser.connect, name = SISTER_CHAT_WINDOW, readersFile } = {}) {
  let browser;

  try { browser = await connect(port); } catch { return { error: '你的抖音窗口这会儿连不上（Edge 没开着？）。' }; }

  try {
    const tab = await findNamedTab(browser, name);

    if (!tab) return { error: '你的抖音私信窗口不在（可能被关了），这会儿看不了。' };

    try { return await fn(tab, await domReaders(readersFile)); } finally { await tab.detach?.(); }
  } finally { browser.close(); }
}

/** 会话列表：能私信的人的会话（谁、没看几条、最后一句），陌生人只说几个。 */
export async function dmList(tab, config) {
  const rows = (await listPreviews(tab)).filter((r) => r.displayName && !r.isGroup);
  const known = [], strangers = [];

  for (const r of rows) {
    const c = whoIs(config, r.displayName);

    if (c) known.push({ ...r, label: c.label });
    else strangers.push(r);
  }

  return { known, strangers };
}

/** 点开一个会话，读最近 limit 条（旧→新，带编号）。 */
export async function dmRead(tab, readers, contact, { limit = 20 } = {}) {
  const conv = await openConversation(tab, readers, contact.nickname);
  const all = conv.messages || [];
  const start = Math.max(0, all.length - limit);

  return { messages: all.slice(start).map((m, i) => ({ ...m, n: start + i + 1 })), total: all.length };
}

/** 截第 n 条（1 起，按读到的顺序）消息那一块的图。返回 { png } 或 { error }。 */
export async function dmShot(tab, readers, contact, n) {
  const conv = await openConversation(tab, readers, contact.nickname);
  const m = (conv.messages || [])[n - 1];

  if (!m) return { error: `这个会话里没有第 ${n} 条。` };

  const rect = await tab.evaluate((pos, newestFirst) => {
    const nodes = [...document.querySelectorAll(':is([data-e2e="im-dialog"],.imContainer) [data-e2e="msg-item-content"]')];
    const node = newestFirst ? nodes[nodes.length - 1 - pos] : nodes[pos];

    if (!node) return null;

    node.scrollIntoView({ block: 'center' });
    const r = node.getBoundingClientRect();

    return { x: Math.max(0, r.left), y: Math.max(0, r.top), width: Math.min(r.width, innerWidth), height: Math.min(r.height, innerHeight) };
  }, n - 1, conv.sourceDomOrder === 'newest-first');

  if (!rect || rect.width < 4 || rect.height < 4) return { error: '那条消息在页面上找不到了。' };

  await sleep(300);
  const shot = await tab.send('Page.captureScreenshot', { format: 'png', clip: { ...rect, scale: 1 } });

  return { png: shot.data, kind: m.kind };
}

const editorRect = () => {
  const list = [...document.querySelectorAll(':is([data-e2e="im-dialog"],.imContainer) [data-e2e="msg-input"] [contenteditable="true"]')];

  if (list.length !== 1) return null;

  const r = list[0].getBoundingClientRect();

  return { x: r.left + Math.min(40, r.width / 2), y: r.top + r.height / 2, draft: (list[0].innerText || '').replace(/​/g, '').trim() };
};
const sendRect = () => {
  const list = [...document.querySelectorAll(':is([data-e2e="im-dialog"],.imContainer) :is(.e2e-send-msg-btn,[data-e2e="send-msg-btn"])')].filter((b) => b.getBoundingClientRect().width > 0);

  if (list.length !== 1) return null;

  const r = list[0].getBoundingClientRect();

  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
};

/**
 * 发一句文字。返回 { status: 'sent' | 'not-sent' | 'uncertain', reason? }。
 * 输入框里有她没发的草稿就不动（不替她删）；填进去回读对不上不点；点了以后等它出现在会话里，等不到就是不确定。
 */
export async function dmSend(tab, readers, contact, text, { waitMs = 10_000 } = {}) {
  const msg = String(text || '').trim();

  if (!msg) return { status: 'not-sent', reason: '私信不能为空。' };

  const before = await openConversation(tab, readers, contact.nickname);
  const outBefore = (before.messages || []).filter((m) => m.direction === 'outgoing').length;
  const ed = await tab.evaluate(editorRect);

  if (!ed) return { status: 'not-sent', reason: '找不到私信的输入框。' };
  if (ed.draft) return { status: 'not-sent', reason: `输入框里还有一句没发的「${ed.draft.slice(0, 30)}」，没动它。` };

  await tab.clickAt(ed.x, ed.y);
  await tab.insertText(msg);
  await sleep(300);
  const filled = await tab.evaluate(editorRect);

  if (!filled || filled.draft.replace(/\s+/g, '') !== msg.replace(/\s+/g, '')) return { status: 'not-sent', reason: '字填进去回读对不上，没点发送（输入框里可能留了半句）。' };

  const btn = await tab.evaluate(sendRect);

  if (!btn) return { status: 'not-sent', reason: '找不到发送按钮，没发（输入框里留着那句）。' };

  await tab.clickAt(btn.x, btn.y);

  return waitOutgoing(tab, readers, outBefore, msg, waitMs);
}

/** 点了发送以后：等她那句出现在会话里（抖音确认了才算），红色感叹号是没发出去，等不到是不确定（不点第二下）。 */
async function waitOutgoing(tab, readers, outBefore, msg, waitMs) {
  const same = (m) => (m.text || '').replace(/\s+/g, '') === msg.replace(/\s+/g, '');

  for (const end = Date.now() + waitMs; Date.now() < end;) {
    await sleep(500);
    const conv = await tab.evaluate(readers.readConversationDom).catch(() => null);
    const mine = (conv?.messages || []).filter((m) => m.direction === 'outgoing').slice(outBefore).find(same);

    if (mine?.failed) return { status: 'not-sent', reason: '抖音说没发出去（消息旁边是红色感叹号）。' };
    if (mine && !mine.pending && mine.serverConfirmed !== false) return { status: 'sent' };
  }

  return { status: 'uncertain', reason: '点了发送，可没等到它出现在会话里。先 douyin_chat_read 看一眼，别急着重发。' };
}

/** video-tools 的 relay（跟妹妹插件那份一样的样子）：send(联系人, 话)、forward(联系人, 视频地址)。 */
export function sisterRelay({ port, config, connect } = {}) {
  const run = (key, fn) => withChatTab(port, async (tab, readers) => {
    const c = dmContacts(config).find((x) => x.nickname === key || x.key === key);

    return c ? fn(tab, readers, c) : { status: 'not-sent', reason: '这个人不在能私信的人里。' };
  }, { connect }).then((r) => (r?.error ? { status: 'not-sent', reason: r.error } : r));

  return {
    send: (key, message) => run(key, (tab, readers, c) => dmSend(tab, readers, c, message)),
    // 网页版私信框里转不了卡片：发视频链接，对方点开就是那条
    forward: (key, url) => run(key, (tab, readers, c) => dmSend(tab, readers, c, url)).then((r) => (r.status === 'sent' ? { ...r, asLink: true } : r)),
  };
}
