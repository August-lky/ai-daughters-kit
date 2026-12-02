// 轮回（2026-11-01 老大：同好「索琳」的做法——人格放最高层；记忆单独分一个「轮回」区，放最近一段时间的原文、工具调用，换会话时读它接上）。
//
// 我们原来的搬家交接只带聊天原文（最近 3 小时 / 200 句），不知道她刚才调过什么工具、做到哪一步，新会话接得上话、接不上手上的事。补两样：
//   · 交接里加【刚才在干嘛】：旧会话最后二三十次工具调用，一行一个（名字 + 打过码的要点），加她最后几段写了没发出去的话；
//   · 旧会话整段（聊天 + 工具调用）存进 脑子/归档/轮回/，她觉得接不上时用 past_life 自己翻（归档不进索引，不会被乱想起来）。
// **不带思考原文**（DeepSeek 的 reasoning）——老规矩「思考原文不落盘」；工具参数里像令牌的字段一律打码（maskArgs）。
// 隐私（2026-11-01 老大纠正：记忆是通的）：每份轮回记着是哪个会话的；哪儿的她都能翻全部，在别处翻私聊那段时标「私聊里的，别往外讲」。
import fs from 'node:fs';
import path from 'node:path';
import { maskArgs } from './live-buffer.js';

const BJ = 8 * 3600e3;
const hmOf = (ms) => new Date(ms + BJ).toISOString().slice(11, 16);
const stampOf = (ms) => new Date(ms + BJ).toISOString().slice(0, 16).replace('T', '-').replace(':', '');
const SEND_TOOLS = /^(qq_send_message|qq_reply|qq_send_voice|qq_send_image|qq_send_sticker|qq_send_face)$/;
const NOISE_TOOLS = /^(qq_mark_read|qq_wait_for_messages|qq_get_unread_messages|qq_set_wake_config)$/; // 收尾、等消息这类不算「在干嘛」
export const LIFE_MAX_BYTES = 300 * 1024;
const KEY_LINE = /^<!-- key: (\S+) -->$/m;

const short = (s, n) => { const t = String(s ?? '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n - 1)}…` : t; };
function parseArgs(raw) { if (raw && typeof raw === 'object') return raw; try { return JSON.parse(String(raw || '{}')); } catch { return {}; } }

/**
 * 从会话存档的行（JSON 字符串）里取「一辈子」：[{ at, kind: 'tool' | 'said' | 'wrote' | 'heard', name?, text }]，按时间。
 * heard：别人说的（来自 extractSessionChat 的 incoming，调用方传进来）；said：她用发送工具发的；wrote：她写了的字（不是思考）；tool：别的工具。
 */
export function extractLife(lines, { incoming = [] } = {}) {
  const out = incoming.map((m) => ({ at: Number(m.at) || 0, kind: 'heard', text: `${m.sender || '对方'}：${short(m.text, 300)}` }));
  for (const l of lines) {
    let j; try { j = JSON.parse(l); } catch { continue; }
    const at = Number(j.time) || 0;
    if (j.type === 'tool/call') {
      const name = String(j.data?.name || '').replace(/^mcp__[\w-]+__/, '');
      if (!name) continue;
      const args = parseArgs(j.data?.arguments);
      if (SEND_TOOLS.test(name)) { out.push({ at, kind: 'said', name, text: short(args.text ?? args.message ?? args.caption ?? `（${name}）`, 300) }); continue; }
      const masked = maskArgs(JSON.stringify(Object.fromEntries(Object.entries(args).filter(([k]) => !/^(key|token)$/.test(k)))), 140);
      out.push({ at, kind: 'tool', name, text: masked === '{}' ? '' : masked });
    } else if (j.type === 'assistant/message') {
      const blocks = j.data?.message?.content || [];
      const text = blocks.filter((b) => b?.type === 'text').map((b) => b.text).join('').trim(); // 只要她写的字，思考（reasoning）不要
      if (text) out.push({ at, kind: 'wrote', text: short(text, 400) });
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * 姐姐那边（Claude Code 的会话 jsonl）：assistant 的 text = 她说的（她直接写字就是说话），tool_use = 做；user 的 text = 递给她的那一句（截短）。
 * thinking 块不要（跟妹妹一样，思考不落盘）。
 */
export function extractClaudeLife(lines) {
  const out = [];
  for (const l of lines) {
    let j; try { j = JSON.parse(l); } catch { continue; }
    if (j.type !== 'assistant' && j.type !== 'user') continue;
    const at = Date.parse(j.timestamp || '') || 0;
    const content = j.message?.content;
    const blocks = Array.isArray(content) ? content : typeof content === 'string' ? [{ type: 'text', text: content }] : [];
    for (const b of blocks) {
      if (j.type === 'user' && b.type === 'text' && b.text) out.push({ at, kind: 'heard', text: short(b.text, 200) });
      else if (j.type === 'assistant' && b.type === 'text' && b.text?.trim()) out.push({ at, kind: 'said', text: short(b.text, 300) });
      else if (j.type === 'assistant' && b.type === 'tool_use') {
        const name = String(b.name || '').replace(/^mcp__[\w-]+__/, '');
        const input = b.input && typeof b.input === 'object' ? Object.fromEntries(Object.entries(b.input).filter(([k]) => !/^(key|token)$/.test(k))) : {};
        if (SEND_TOOLS.test(name) || name === 'qq_send') out.push({ at, kind: 'said', name, text: short(input.text ?? input.message ?? `（${name}）`, 300) });
        else { const masked = maskArgs(JSON.stringify(input), 140); out.push({ at, kind: 'tool', name, text: masked === '{}' ? '' : masked }); }
      }
    }
  }
  return out.sort((a, b) => a.at - b.at);
}

/**
 * 交接里那段【刚才在干嘛】：最后 n 次工具调用 + 最后几段写了没发的（收尾、等消息这类不算）。
 * merge（2026-11-05 妹妹交接瘦身，默认关，姐姐那边不变）：相邻同名同参数的并成一行「×N」（时间是最后那次），再取最后 n 行。
 */
export function trailBlock(life, { tools = 25, wrote = 3, pastLife = true, skewMs = 0, merge = false } = {}) {
  let calls = life.filter((e) => e.kind === 'tool' && !NOISE_TOOLS.test(e.name)).map((e) => ({ ...e, times: 1 }));
  if (merge) {
    const merged = [];
    for (const e of calls) {
      const prev = merged[merged.length - 1];
      if (prev && prev.name === e.name && prev.text === e.text) { prev.times += 1; prev.at = e.at; } else merged.push(e);
    }
    calls = merged;
  }
  calls = calls.slice(-tools);
  const lastSaidAt = Math.max(0, ...life.filter((e) => e.kind === 'said').map((e) => e.at));
  const unsent = life.filter((e) => e.kind === 'wrote' && e.at > lastSaidAt).slice(-wrote);
  if (!calls.length && !unsent.length) return '';
  const lines = calls.map((e) => `  [${hmOf(e.at - skewMs)}] ${e.name}${e.text ? ` ${e.text}` : ''}${e.times > 1 ? ` ×${e.times}` : ''}`);
  return '【刚才在干嘛（旧会话最后调过的工具，一行一个）】\n'
    + (lines.length ? `${lines.join('\n')}\n` : '')
    + (unsent.length ? `最后写了、还没说出口的：\n${unsent.map((e) => `  「${e.text}」`).join('\n')}\n` : '')
    + `手上要是有做到一半的事（读书、写东西、拍照、改设置……），从这里接着做${pastLife ? '；想看更全的，用 past_life 翻上一段（同一个地方的）' : ''}。\n`;
}

/**
 * 2026-11-05 老大（七之十）：换会话时带上最后约 30 轮原话，逐字，标清楚是上一个会话最后说的。姐妹俩共用。
 * rows：按时间排好的 [{ self, line }]，line 是已经格式化好的一句（时间、谁、原话）。
 * 一轮 = 别人连着说的几句 + 她接着说的几句；别人那几句只留她开口前最后 othersPerTurn 句（大群里互聊太多）。
 * 每句超过 lineChars 截短；图片只留描述（本地路径、长链接去掉）；令牌打码。总长超过 maxChars 从最旧的轮丢。
 * 返回 { text, turns, lines, chars }；没有就 text 为 ''。
 */
export function lastTurnsBlock(rows, { turns = 30, maxChars = 4000, lineChars = 200, othersPerTurn = 6, title = '【换会话前最后说的话（原话）】', tail = '' } = {}) {
  const clean = (s) => short(String(s ?? '')
    .replace(/\[Image: source: [^\]]*\]/gi, '[图片]')
    .replace(/[A-Za-z]:\\[^\s\]」）]+\.(?:jpe?g|png|gif|webp)/gi, '〔图片〕')
    .replace(/https?:\/\/\S{40,}/g, '〔链接〕')
    .replace(/(?<![A-Za-z0-9])[0-9a-f]{48}(?![A-Za-z0-9])/g, '〔令牌〕'), lineChars);
  const all = [];
  let cur = null;
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || !String(r.line ?? '').trim()) continue;
    if (!cur || (!r.self && cur.self.length)) { cur = { others: [], self: [] }; all.push(cur); }
    (r.self ? cur.self : cur.others).push(clean(r.line));
  }
  const render = (t) => [...(t.others.length > othersPerTurn ? [`  （前面还有 ${t.others.length - othersPerTurn} 句别人说的，没放）`] : []), ...t.others.slice(-othersPerTurn), ...t.self];
  let picked = all.slice(-turns).map(render);
  const size = (p) => [...p.flat().join('\n')].length;
  while (picked.length > 1 && size(picked) > maxChars) picked = picked.slice(1);
  if (!picked.length) return { text: '', turns: 0, lines: 0, chars: 0 };
  const body = picked.flat().join('\n');
  const text = `${title}\n（换会话前最后 ${picked.length} 轮，一字没改，只有太长的截短了${all.length > picked.length ? `；更早的 ${all.length - picked.length} 轮没放` : ''}）\n${body}${tail ? `\n${tail}` : ''}`;
  return { text, turns: picked.length, lines: picked.flat().length, chars: [...text].length };
}

/** 存一份轮回：脑子/归档/轮回/<时间>-<地方>.md，超过上限从最旧的丢。返回文件名。 */
export function writeLife(dir, { key, label = '', sid = '', life, at = Date.now(), skewMs = 0 }) {
  if (!life.length) return '';
  fs.mkdirSync(dir, { recursive: true });
  const tag = { heard: '听', said: '说', wrote: '写', tool: '做' };
  const real = (ms) => ms - skewMs; // 本机时钟快约 3 小时（state/clock-skew.json）：时间戳（jsonl 里的、写入时刻）都换回真实时间再显示
  // 2026-11-04：她写的、听到的话里夹着唤醒提示的【会话令牌】（48 位十六进制），原样存进了轮回，备份扫描扫到就停了；存的时候打码
  let rows = life.map((e) => `[${new Date(real(e.at) + BJ).toISOString().slice(5, 16).replace('T', ' ')}] ${tag[e.kind]}${e.name && e.kind === 'tool' ? ` ${e.name}` : ''}${e.text ? `：${e.text}` : ''}`.replace(/(?<![A-Za-z0-9])[0-9a-f]{48}(?![A-Za-z0-9])/g, '〔令牌〕'));
  const head = `# 轮回：${label || key}（${new Date(real(at) + BJ).toISOString().slice(0, 16).replace('T', ' ')} 换下来的那一段）\n<!-- key: ${key} -->\n<!-- sid: ${sid} -->\n\n听 = 别人说的，说 = 你发出去的，写 = 你写了的字，做 = 你调的工具。没有思考原文。\n\n`;
  while (rows.length > 1 && Buffer.byteLength(head + rows.join('\n')) > LIFE_MAX_BYTES) rows = rows.slice(Math.ceil(rows.length / 10));
  const name = `${stampOf(real(at))}-${String(label || key).replace(/[\\/:*?"<>|\s]/g, '').slice(0, 30)}.md`;
  fs.writeFileSync(path.join(dir, name), `${head}${rows.join('\n')}\n`);
  return name;
}

/**
 * 能翻哪些：2026-11-01 老大纠正（记忆是通的）——哪个会话的她都能翻全部；只是在别处翻私聊那段时标一句。新的在前。
 * ownerKey 留着不用（以前用来限制只有老大私聊能翻全部）。
 */
export function listLives(dir, { key = '', ownerKey = '' } = {}) {
  void key; void ownerKey;
  let names = [];
  try { names = fs.readdirSync(dir).filter((n) => n.endsWith('.md')).sort().reverse(); } catch { return []; }
  return names.map((name) => {
    let k = '';
    try { k = KEY_LINE.exec(fs.readFileSync(path.join(dir, name), 'utf8').slice(0, 400))?.[1] || ''; } catch { /* 读不到 */ }
    return { name, key: k };
  }).filter((x) => x.key);
}

/** 翻一份：from 从第几个字开始，chars 一次多少字（最多 4000）。在别处翻私聊那段，开头标一句「私聊里的，别往外讲」。 */
export function readLife(dir, { name, key = '', ownerKey = '', from = 0, chars = 3000 }) {
  const hit = listLives(dir).find((x) => x.name === name);
  if (!hit) throw new Error('没有这一段；先 action="list" 看看有哪些');
  const text = fs.readFileSync(path.join(dir, name), 'utf8');
  const n = Math.min(4000, Math.max(200, Number(chars) || 3000));
  const start = Math.max(0, Math.min(text.length, Number(from) || 0));
  const part = text.slice(start, start + n);
  const mark = hit.key.startsWith('private:') && hit.key !== key && key !== ownerKey ? '〔这一段是私聊里的，心里知道就好，别往外讲〕\n' : '';
  return { text: mark + part, from: start, next: start + part.length < text.length ? start + part.length : null, total: text.length };
}

export const PAST_LIFE_TOOL = Object.freeze({
  name: 'past_life',
  description: '轮回：每次换新会话（搬家），旧会话整段（别人说的、你发的、你写了的、你调的工具，没有思考原文）都存进 脑子/归档/轮回/。'
    + '新会话开头的交接里有【刚才在干嘛】；觉得还是接不上——比如做到一半的事想不起做到哪了——就用这个翻上一段。'
    + 'action="list" 看有哪几段（哪儿换下来的都在，私聊那段在别处翻会标一句别往外讲）；"read" 翻一段（name 填 list 里的名字，from 从第几个字开始，一次最多 4000 字，返回里有下一段从哪开始）。',
  key: '会话 key（你现在在哪个会话，唤醒提示里【会话令牌】那一行有）'
});
