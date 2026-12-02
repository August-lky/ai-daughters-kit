// 姐姐的抖音私信影子（老大 11-05 晚：「到时候账号给姐姐了再试吧，或者用影子去测试」；方案第十七节）。
// 跟着 sister-shadow.js 的看护每 10 分钟看一次她的私信窗口（9228，deepseek-douyin-sister-chat，停在 /chat）：
//   有未读的会话 → 只读会话列表上的预览（最后一句、未读几条；不点开——点开会记成已读，影子期对外零痕迹，11-05 晚妈妈2）
//   → 按「私信只放互关」过滤（config.douyin.people 里的老大 / 妹妹 / 朋友算互关）
//   → 放行的交给她回话的那条路生成一句（她的 claude.exe、她的人设 persona.md、她的模型）→ 只记下「她会回什么」，不发。
// 记在 logs/douyin-chat-shadow-sister.jsonl；每日小结写 workspace/妈妈/抖音影子/姐姐私信-<北京日期>.md。
// 陌生人的消息正文不记，只记来了几条、被挡了。生成回复每天有上限（config.douyin.sisterChatShadow.maxReplies，默认 8）。
// 预览只有最后一句，读不全就少记点。11-14 她有了自己的号、跟新层一起换成真的：那时才点开会话读全（chat.js openConversation）、把 reply 交给发送，过滤规则不变。DOUYIN_SISTER_CHAT_SHADOW=0 关。

import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { Browser } from './cdp.js';
import { bjDay, bjFormat } from '../bj-time.js';
import { SISTER, alive } from './sister-edge.js';
import { findNamedTab, listPreviews } from './chat.js';

const bjDate = (ms = Date.now()) => bjDay(ms); // 本机钟 → 北京真实日子（2026-11-06：原来一天回几条 21 点就清零）
const readJson = (file, fallback) => { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return fallback; } };

/** 这个会话名字是谁：老大 / 妹妹 / 朋友（都算互关，放行）；别的都当陌生人（挡）。 */
export function classify(name, config = {}) {
  const people = config?.douyin?.people || {};
  const same = (nick) => nick && String(nick).trim() === String(name).trim();
  if (same(people.owner?.nickname)) return { allowed: true, who: 'owner', label: '老大' };
  if (same(people.sisters?.fish?.nickname)) return { allowed: true, who: 'fish', label: '小鲸鱼' };
  const friend = (people.friends || []).find(f => same(f.nickname));
  if (friend) return { allowed: true, who: 'friend', label: friend.nickname };
  return { allowed: false, who: 'stranger', label: '陌生人', reason: '不是互关（私信只放互关的）' };
}

const textOf = (m) => m.text || (m.kind === 'emoji' ? '[表情]' : m.kind === 'video' ? `[分享了一个视频${m.media?.title ? `《${String(m.media.title).slice(0, 40)}》` : ''}]` : m.kind === 'image' ? '[图片]' : '[看不了的消息]');

/** 交给她回话的那条路时她看到的话（跟她平时收到消息的写法一样短；朋友带隐私那条）。 */
export function replyPrompt(who, messages, { partial = false, count = messages.length } = {}) {
  const lines = messages.map(m => `${who.label}：${textOf(m)}`).join('\n') + (partial ? `\n（一共 ${count} 条，这里只看得到最后一句）` : '');
  const privacy = who.who === 'friend' ? '\n（他是朋友，不是老大：老大的事、你住在哪、用什么模型工具都不说，联系方式不给。）' : '';
  return `【抖音私信】${who.label}在抖音私信里给你发来：\n${lines}${privacy}\n\n你会回什么？只写你要发出去的那句话（或几句），不要解释；不想回就只写「（不回）」。`;
}

function findClaudeExe(config) {
  if (config.claudeExe && fs.existsSync(config.claudeExe)) return config.claudeExe;
  const roots = [path.join(process.env.APPDATA || '', 'Claude', 'claude-code')];
  try { for (const d of fs.readdirSync(path.join(process.env.LOCALAPPDATA || '', 'Packages'))) if (/^Claude_/.test(d)) roots.push(path.join(process.env.LOCALAPPDATA, 'Packages', d, 'LocalCache', 'Roaming', 'Claude', 'claude-code')); } catch { /* 不是商店版 */ }
  const found = [];
  for (const root of roots) { try { for (const v of fs.readdirSync(root)) for (const h of fs.readdirSync(path.join(root, v))) { const p = path.join(root, v, h, 'claude.exe'); if (fs.existsSync(p)) found.push({ p, t: fs.statSync(p).mtimeMs }); } } catch { /* 这处没装 */ } }
  return found.sort((a, b) => b.t - a.t)[0]?.p || null;
}

/** 她那条路生成一句：她的 claude.exe（她自己的登录）、她的人设、她的模型；不带工具、不留会话。 */
export function sisterReply({ root, prompt, timeoutMs = 180_000, spawnImpl = spawn }) {
  const sisterDir = path.join(root, 'sister');
  const config = readJson(path.join(sisterDir, 'config.json'), {});
  const exe = findClaudeExe(config);
  if (!exe) return Promise.reject(new Error('找不到 claude.exe'));
  const env = { ...process.env };
  delete env.ANTHROPIC_API_KEY;
  if (config.proxy) Object.assign(env, { HTTPS_PROXY: config.proxy, HTTP_PROXY: config.proxy, NO_PROXY: 'localhost,127.0.0.1,::1' });
  try { const tok = fs.readFileSync(path.join(sisterDir, '.oauth-token'), 'utf8').trim(); if (tok) env.CLAUDE_CODE_OAUTH_TOKEN = tok; } catch { /* 用本机登录 */ }
  const cwd = path.join(sisterDir, 'state', 'douyin-chat-shadow');
  fs.mkdirSync(cwd, { recursive: true });
  const model = config.model || 'claude-opus-5-5';
  return new Promise((resolve, reject) => {
    const child = spawnImpl(exe, ['-p', '--model', model, '--output-format', 'text', '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
      '--system-prompt-file', path.join(sisterDir, 'persona.md')], { cwd, env, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { child.kill(); reject(new Error('生成太久了')); }, timeoutMs);
    child.stdout.on('data', d => { out += d; });
    child.stderr.on('data', d => { err += d; });
    child.on('error', e => { clearTimeout(timer); reject(e); });
    child.on('close', code => { clearTimeout(timer); if (code === 0) resolve({ text: out.trim().slice(0, 1000), model }); else reject(new Error(`claude 退出 ${code}：${err.slice(0, 160)}`)); });
    child.stdin.end(prompt);
  });
}

/** 看一次（只读列表预览，不点开会话）。返回这次记下的几条。reply / connect 给测试注入。 */
export async function chatShadowOnce({ root, config = {}, port = SISTER.port, name = SISTER.windows.chat, connect = Browser.connect, reply, now = Date.now, maxReplies } = {}) {
  const log = path.join(root, 'logs', 'douyin-chat-shadow-sister.jsonl');
  const stateFile = path.join(root, 'state', 'douyin-chat-shadow-sister.json');
  const st = readJson(stateFile, { seen: {}, replies: {} });
  const limit = Number(maxReplies ?? config?.douyin?.sisterChatShadow?.maxReplies) || 8;
  const out = [];
  const write = (value) => { const line = { at: new Date(now()).toISOString(), ...value }; out.push(line); fs.mkdirSync(path.dirname(log), { recursive: true }); fs.appendFileSync(log, `${JSON.stringify(line)}\n`); };
  if (!await alive(port)) { write({ type: 'chat.no_window', why: '她的抖音 Edge 没开' }); return out; }
  reply ??= (prompt) => sisterReply({ root, prompt });
  const browser = await connect(port);
  try {
    const tab = await findNamedTab(browser, name);
    if (!tab) { write({ type: 'chat.no_window', why: '私信窗口不在' }); return out; }
    try {
      const rows = (await listPreviews(tab)).filter(row => row.displayName && !row.isGroup);
      if (dmLive(config)) { writeDmPending(root, rows, config, now()); write({ type: 'chat.look', live: true, conversations: rows.length, unread: rows.filter(r => r.unread).length }); return out; } // 2026-11-21 真接上了：不再生成「她会回什么」，只记谁发来几条没看（她用 douyin_chat_read 自己看、自己回）
      for (const row of rows.filter(r => r.unread)) {
        const who = classify(row.displayName, config);
        const key = `${row.time}|${row.unreadCount}|${row.preview}`;
        if (st.seen[row.displayName] === key) continue; // 同一个预览看过了
        st.seen[row.displayName] = key;
        if (!who.allowed) { write({ type: 'chat.filtered', from: 'stranger', count: row.unreadCount, why: who.reason }); continue; }
        const text = row.preview || '[预览看不到内容]';
        const day = bjDate(now());
        const used = st.replies[day] || 0;
        const base = { from: who.who, name: who.label, count: row.unreadCount, received: [text.slice(0, 200)], partial: row.unreadCount > 1, source: 'preview' };
        if (used >= limit) { write({ type: 'chat.would_reply', ...base, skipped: `今天生成满 ${limit} 条了，只记收到` }); continue; }
        st.replies = { [day]: used + 1 };
        const started = now();
        try {
          const r = await reply(replyPrompt(who, [{ text }], { partial: row.unreadCount > 1, count: row.unreadCount }));
          write({ type: 'chat.would_reply', ...base, wouldReply: r.text, model: r.model, ms: now() - started, sent: false });
        } catch (error) { write({ type: 'chat.reply_error', ...base, message: String(error?.message ?? error).slice(0, 160) }); }
      }
      if (!out.length) write({ type: 'chat.look', conversations: rows.length, unread: rows.filter(r => r.unread).length });
    } finally { await tab.detach?.().catch(() => {}); }
  } finally { browser.close(); fs.mkdirSync(path.dirname(stateFile), { recursive: true }); fs.writeFileSync(stateFile, JSON.stringify(st)); }
  writeDaily({ root, log, day: bjDate(now()) });
  return out;
}

/** 每日小结：workspace/妈妈/抖音影子/姐姐私信-<北京日期>.md（每次看完重写当天这份）。陌生人只写条数。 */
export function writeDaily({ root, log, day }) {
  let lines = [];
  try { lines = fs.readFileSync(log, 'utf8').trim().split('\n').map(l => JSON.parse(l)).filter(l => bjDate(Date.parse(l.at)) === day); } catch { return null; }
  const looks = lines.filter(l => l.type === 'chat.look').length;
  const replies = lines.filter(l => l.type === 'chat.would_reply');
  const filtered = lines.filter(l => l.type === 'chat.filtered').reduce((n, l) => n + (l.count || 0), 0);
  const errors = lines.filter(l => l.type === 'chat.reply_error' || l.type === 'chat.no_window');
  const bj = (iso) => bjFormat(Date.parse(iso), 'HH:mm');
  const body = [
    `# 姐姐的抖音私信影子 · ${day}（北京时间）`, '',
    '只记「她会回什么」，一条都没发出去。说明见 workspace/妈妈/方案-抖音重做-2026-11-05.md 第十七节。', '',
    `- 看了 ${looks + replies.length + errors.length} 次；收到要回的 ${replies.length} 回；陌生人被挡 ${filtered} 条；出问题 ${errors.length} 次。`, '',
    ...replies.flatMap(r => [`## ${bj(r.at)} ${r.name}（${r.count} 条）`, ...r.received.map(t => `> ${t}`), '', r.wouldReply ? `她会回：${r.wouldReply}` : `（${r.skipped || '没生成'}）`, '']),
    ...(errors.length ? ['## 出的问题', ...errors.map(e => `- ${bj(e.at)} ${e.why || e.message || e.type}`), ''] : []),
  ].join('\n');
  const file = path.join(root, 'workspace', '妈妈', '抖音影子', `姐姐私信-${day}.md`);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, body);
  return file;
}

export const SISTER_CHAT_SHADOW_ON = () => process.env.DOUYIN_SISTER_CHAT_SHADOW !== '0';

/** 2026-11-21 老大「姐姐的功能全部接上」：她的抖音全套开着（videoTools.enabled 是 true 或名单里有姐姐），私信就是真的了。 */
export function dmLive(config = {}) {
  const v = config?.videoTools?.enabled;
  return v === true || (Array.isArray(v) && v.includes('sister'));
}

const LABEL = { owner: '老大', fish: '妹妹' };

/** 谁发来几条没看（只记互关的人；陌生人只记几个），给【家·灯塔】那句和叫醒用：state/video-tools/dm-pending-sister.json。 */
export function writeDmPending(root, rows, config, at = Date.now()) {
  const unread = rows.filter(r => r.unread);
  const items = [];
  let strangers = 0;
  for (const r of unread) {
    const who = classify(r.displayName, config);
    if (!who.allowed) { strangers += 1; continue; }
    items.push({ who: who.who, label: LABEL[who.who] || who.label, count: r.unreadCount || 1, preview: (r.preview || '').slice(0, 80), key: [r.displayName, r.time, r.unreadCount, r.preview].join('|') });
  }
  const file = path.join(root, 'state', 'video-tools', 'dm-pending-sister.json');
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ at, items, strangers }));
  return items;
}
