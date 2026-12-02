// 新层的私信页（https://www.douyin.com/chat）读法，姐妹共用（11-05 晚，见 workspace/妈妈/方案-抖音重做-2026-11-05.md 第十七节）。
// 读页的几个函数直接用插件 chat-browser.mjs 里的 readContactDom / readConversationDom——妹妹现在就是用它们在 /chat 上读私信，
// 两边读法一致；11-14 换成新层时把插件那份挪过来即可。
// 这里只读：找已经开着的私信窗口（按窗口名字，不新开）、读会话列表和列表上的预览。不碰输入框、不点发送。
// openConversation（点开一个会话读全）会让抖音记成已读、对方看得到——影子期不用，11-14 她有了自己的号、换成真的时才用。

import crypto from 'node:crypto';
import os from 'node:os';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { Tab } from './cdp.js';

export const PLUGIN_CHAT_BROWSER = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-douyin-browser-local', 'chat-browser.mjs');

/** 插件的读页函数（只取纯 DOM 的两个）。file 只有测试会换。 */
export async function domReaders(file = PLUGIN_CHAT_BROWSER) {
  const m = await import(pathToFileURL(file).href);
  if (typeof m.readContactDom !== 'function' || typeof m.readConversationDom !== 'function') throw new Error('插件的私信读页函数找不到了（插件更新过？）');
  return { readContactDom: m.readContactDom, readConversationDom: m.readConversationDom };
}

/** 按窗口名字找已经开着的私信页；找不到返回 null（不新开）。 */
export async function findNamedTab(browser, name) {
  for (const info of await browser.pages()) {
    const { sessionId } = await browser.send('Target.attachToTarget', { targetId: info.targetId, flatten: true }, undefined, { timeoutMs: 5000 }).catch(() => ({}));
    if (!sessionId) continue;
    const current = await browser.send('Runtime.evaluate', { expression: 'window.name', returnByValue: true }, sessionId, { timeoutMs: 5000 }).then(r => r.result?.value).catch(() => '');
    await browser.send('Target.detachFromTarget', { sessionId }).catch(() => {});
    if (current === name) return Tab.attach(browser, info.targetId);
  }
  return null;
}

export const listConversations = (tab, readers) => tab.evaluate(readers.readContactDom);

/**
 * 会话列表上的预览（11-05 晚妈妈2：影子期对外零痕迹，不点开会话——点开会记成已读）。
 * 每一行：名字、最后一句的预览、时间、有没有未读、未读几条（读得到的话）。只读 DOM，不点。
 */
export function readPreviewDom() {
  const clean = value => (value ?? '').replace(/\s+/g, ' ').trim();
  const root = document.querySelector(':is([data-e2e="im-dialog"],.imContainer)');
  return [...(root?.querySelectorAll('[data-e2e="conversation-item"]') ?? [])].map((row, index) => {
    const badge = row.querySelector('[class*="unread"],[class*="Unread"],[data-e2e="unread-count"]');
    return {
      index,
      displayName: clean(row.querySelector('.conversationConversationItemtitle,[data-e2e="conversation-name"]')?.textContent),
      preview: clean(row.querySelector('.ConversationItemHinttextBox,[data-e2e="conversation-hint"]')?.textContent).slice(0, 300),
      time: clean(row.querySelector('.ConversationItemTagNextToTitletimeStr,[data-e2e="conversation-time"]')?.textContent),
      unread: Boolean(badge),
      unreadCount: Number(/\d+/.exec(badge?.textContent || '')?.[0]) || (badge ? 1 : 0),
      isGroup: Boolean(row.querySelector('[class*="GroupAvatar"],[data-e2e="group-avatar"]')),
    };
  });
}
export const listPreviews = (tab) => tab.evaluate(readPreviewDom);

/** 点开一个会话（按名字，必须唯一），等标题对上再读消息。只点会话那一行。 */
export async function openConversation(tab, readers, displayName, { timeoutMs = 10_000 } = {}) {
  const rows = await listConversations(tab, readers);
  const same = rows.filter(row => row.displayName === displayName);
  if (same.length !== 1) throw new Error(`会话列表里叫「${displayName}」的有 ${same.length} 个`);
  const current = await tab.evaluate(readers.readConversationDom).catch(() => null);
  if (current?.displayName !== displayName) {
    const at = await tab.evaluate(index => { const row = document.querySelectorAll('[data-e2e="conversation-item"]')[index]; if (!row) return null; row.scrollIntoView({ block: 'center' }); const r = row.getBoundingClientRect(); return { x: r.left + r.width / 2, y: r.top + r.height / 2 }; }, same[0].index);
    if (!at) throw new Error('会话那一行不见了');
    await tab.clickAt(at.x, at.y);
  }
  for (const end = Date.now() + timeoutMs; Date.now() < end;) {
    const conv = await tab.evaluate(readers.readConversationDom).catch(() => null);
    if (conv?.displayName === displayName && !conv.loading) return conv;
    await new Promise(resolve => setTimeout(resolve, 300));
  }
  throw new Error(`「${displayName}」的会话没打开`);
}

/** 一条消息的指纹（插件读出来的 nativeId 常是空的）：方向 + 种类 + 文字 + 时间 + 媒体标题。 */
export function messageKey(m) {
  return crypto.createHash('sha256').update(JSON.stringify([m.nativeId || '', m.direction, m.kind, m.text || '', m.timestamp || '', m.media?.title || m.media?.label || ''])).digest('hex').slice(0, 24);
}

/** 她最后一句之后对方发来的（消息按旧→新排）。 */
export function incomingAfterLastOutgoing(messages = []) {
  let last = -1;
  messages.forEach((m, i) => { if (m.direction === 'outgoing') last = i; });
  return messages.slice(last + 1).filter(m => m.direction === 'incoming');
}
