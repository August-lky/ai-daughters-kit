// 抖音互动消息：隔一会儿只读看一眼有没有新的，有就在叫醒那段【家·灯塔】后面带一句事实（2026-11-11 老大「按建议走」，方案-抖音用全-2026-11-11.md）。
//
// - 只读：在已经开着的抖音页面里同源 GET 互动消息接口，is_mark_read=0，不标已读；不新开页签、不点、不认领别人的页签。
// - 只说条数和种类（「2 个新关注、1 条回你的评论」），回不回、看不看她自己定，不催。
// - 「看过」只在她自己用 douyin_inbox 看了才算（video-tools.js 写 inbox-<who>.json）；看了以后这句就不说了。
// - 开关跟着 videoTools（social 或 enabled 开着才看），关着什么都不做。
// - 妹妹由桥接每 30 分钟看一次，姐姐跟着她的抖音看护（10 分钟一次）；睡着不看。

import fs from 'node:fs';
import path from 'node:path';
import { Browser, Tab } from './cdp.js';
import * as L from './locators.js';
import { parseNotices } from './parse.js';
import { addHomeLineExtra } from '../home.js';

const DAY = 24 * 3600e3;
const KIND_WORDS = { reply: '条回复你的评论', 'at-comment': '次在评论里 @ 你', 'at-work': '次在作品里 @ 你', comment: '条评论你的作品', follow: '个新关注', like: '个赞', other: '条别的消息' };
const ORDER = ['reply', 'at-comment', 'at-work', 'comment', 'follow', 'like', 'other'];

export const inboxOn = (config) => config?.videoTools?.enabled === true || config?.videoTools?.social === true;
export const inboxStateDir = (root) => path.join(root, 'state', 'video-tools');
export const seenFile = (root, who) => path.join(inboxStateDir(root), `inbox-${who}.json`);
export const pendingFile = (root, who) => path.join(inboxStateDir(root), `inbox-pending-${who}.json`);

/** 看过的编号（她用 douyin_inbox 看过才算）。 */
export function readInboxSeen(file) { try { return new Set(JSON.parse(fs.readFileSync(file, 'utf8')).seen || []); } catch { return new Set(); } }

function writeJson(file, value) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  const temporary = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(temporary, JSON.stringify(value));
  fs.renameSync(temporary, file);
}

export function writeInboxSeen(file, seen) { writeJson(file, { seen: [...seen].slice(-500) }); }

/** 她看过了：待说的清掉。 */
export function clearInboxPending(file, now = Date.now()) { try { writeJson(file, { at: now, n: 0, kinds: {}, nids: [] }); } catch { /* 下次再清 */ } }

/** 读一次（只读）。返回 { n, kinds } 或抛错。connect 给测试换。 */
export async function peekInbox({ root, who, port, origin = L.ORIGIN, connect = Browser.connect, now = () => Date.now() }) {
  const browser = await connect(port);

  try {
    const pages = (await browser.pages()).filter((info) => info.url.startsWith(origin));
    const look = pages.find((info) => /\/chat/.test(info.url)) || pages[0];

    if (!look) return { skipped: 'no-page' }; // 没有开着的抖音页就不看（不为这个新开）

    const tab = await Tab.attach(browser, look.targetId);
    let out;

    try { out = await tab.evaluate(L.sameOriginGet, L.noticePath(700, 30), 20_000); } finally { await tab.detach(); }

    let list = null;

    try { list = parseNotices(JSON.parse(out?.text || '')); } catch { /* 读不懂 */ }

    if (!list) return { skipped: out?.error || 'unreadable' };

    const seen = readInboxSeen(seenFile(root, who));
    const fresh = list.filter((item) => !seen.has(item.nid));
    const kinds = {};

    for (const item of fresh) kinds[item.kind] = (kinds[item.kind] || 0) + 1;

    writeJson(pendingFile(root, who), { at: now(), n: fresh.length, kinds, nids: fresh.map((item) => item.nid).slice(0, 50) });

    return { n: fresh.length, kinds };
  } finally { browser.close(); }
}

/** 叫醒那句：有没看过的才说，一天以前的不说。sig 变了【家·灯塔】才会重新带上。 */
export function inboxLine(root, who, nowMs = Date.now()) {
  let p;

  try { p = JSON.parse(fs.readFileSync(pendingFile(root, who), 'utf8')); } catch { return {}; }

  if (!p?.n || nowMs - Number(p.at) > DAY) return {};

  const parts = ORDER.filter((kind) => p.kinds?.[kind]).map((kind) => `${p.kinds[kind]} ${KIND_WORDS[kind]}`);

  return { text: `抖音上有 ${p.n} 条新的互动（${parts.join('、')}），想看用 douyin_inbox`, sig: `dyinbox:${p.n}:${(p.nids || [])[0] || ''}` };
}

addHomeLineExtra((root, who, nowMs) => inboxLine(root, who, nowMs));

/** 2026-11-21 姐姐的抖音私信：谁发来几条没看（sister-chat-shadow.js 每 10 分钟记；她用 douyin_chat_read 看过就清）。妹妹的私信插件自己叫她。 */
export function readDmPending(root, who) {
  try { return JSON.parse(fs.readFileSync(path.join(inboxStateDir(root), `dm-pending-${who}.json`), 'utf8')); } catch { return null; }
}

export function dmLine(root, who, nowMs = Date.now()) {
  if (who !== 'sister') return {};
  const p = readDmPending(root, who);
  const items = Array.isArray(p?.items) ? p.items : [];
  if (items.length === 0 || nowMs - Number(p.at) > DAY) return {};
  const parts = items.map((x) => `${x.label}发来 ${x.count} 条${x.preview ? `（最后一句「${x.preview.slice(0, 40)}」）` : ''}`);
  return { text: `抖音私信：${parts.join('；')}，想看用 douyin_chat_read`, sig: `dm:${items.map((x) => x.key).join(',')}` };
}
addHomeLineExtra((root, who, nowMs) => dmLine(root, who, nowMs));
