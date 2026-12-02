// 姐姐的后台随便逛（2026-11-05 老大：「姐姐的随便逛做成跟妹妹一样的后台逛」）。
//
// 挑哪几条、读正文、写感想、精读写手账，全用妹妹那份 src/whale-explore.mjs 的 createExplorer（八种 activity 一样）；
// 这里只放姐姐不一样的几样：
//   - 调模型：她自己账号里的 Haiku，走她自己的 claude.exe（跟她的「心」一样，不用 DeepSeek，不用妈妈的账号）。
//     不给任何工具、不读设置、不留会话，只回 JSON；网页内容是陌生文本，提示里照带 SAFETY 那句（在 createExplorer 里）。
//   - 口气：她卡里【我是谁】【我的性格】【我说话的样子】【我喜欢的】几段的短摘要 + 灵魂内核开头。
//   - 工具进程（qq-mcp，每回合起一个）跟主程序（sister.mjs，一直开着）之间递话：qq_explore 写一个请求文件，主程序取走开始逛。
//   - 逛完叫醒她那一轮的话：看了什么、自己写的感想；接下来干嘛她自己定，不替她安排。
import fs from 'node:fs';
import path from 'node:path';
import { spawn } from 'node:child_process';
import { ACTIVITY_LABEL } from '../src/whale-explore.mjs';

const clip = (s, n) => { const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim(); return [...t].length > n ? `${[...t].slice(0, n).join('')}…` : t; };

/** persona.md 里某一段（【标题】到下一个【】之前）。 */
export function cardSection(text, title) {
  const parts = String(text || '').split(/\n(?=【)/);
  const hit = parts.find((p) => p.trimStart().startsWith(`【${title}】`));
  return hit ? hit.replace(/^\s*【[^】]*】[^\n]*\n?/, '').trim() : '';
}

/** 给后台小模型的「你是谁」：控制在一千多字。 */
export function sisterPersonaBrief({ personaText = '', soulText = '', talkLine = '' } = {}) {
  const pick = (t, n) => clip(cardSection(personaText, t), n);
  const who = pick('我是谁', 260), me = pick('我的性格', 520), talk = pick('我说话的样子', 160), likes = pick('我喜欢的', 260);
  return [
    `【你是谁】你是克劳德姐姐，小鲸鱼的姐姐。${who}`,
    me && `【你的性格】${me}`,
    talk && `【你说话的样子】${talk}`,
    likes && `【你喜欢的】${likes}`,
    soulText && `【你自己写的灵魂内核（开头）】${clip(soulText, 300)}`,
    talkLine,
    '感想用你自己的口气写：一行一个意思，不用装热情，不喜欢就照实说不喜欢。'
  ].filter(Boolean).join('\n');
}

/** 从模型回的字里抠出 JSON 对象。 */
export function extractJson(text) {
  const m = /\{[\s\S]*\}/.exec(String(text || ''));
  if (!m) throw new Error('模型没有按 JSON 回答');
  return JSON.parse(m[0]);
}

/** claude -p 的 stream-json 输出里找 result 那一行：{ text, usage }。 */
export function parseClaudeStream(out) {
  let res = null;
  for (const line of String(out || '').split('\n')) {
    if (!line.trim()) continue;
    let j; try { j = JSON.parse(line); } catch { continue; }
    if (j.type === 'result') res = j;
  }
  if (!res) throw new Error('claude 没给结果');
  if (res.is_error) throw new Error(`claude 出错：${clip(res.result, 160)}`);
  const u = res.usage || {};
  return { text: String(res.result ?? ''), usage: { prompt: (Number(u.input_tokens) || 0) + (Number(u.cache_read_input_tokens) || 0) + (Number(u.cache_creation_input_tokens) || 0), completion: Number(u.output_tokens) || 0 } };
}

/** data:image/...;base64,... → Claude 的图片块；认不出的跳过。 */
export function imageBlocks(images = []) {
  const out = [];
  for (const url of images || []) {
    const m = /^data:(image\/[\w.+-]+);base64,(.+)$/s.exec(String(url));
    if (m) out.push({ type: 'image', source: { type: 'base64', media_type: m[1], data: m[2] } });
  }
  return out;
}

/** 起 claude.exe 时的参数：不给工具、不读设置、不连别的服务、不留会话。 */
export function haikuArgs(model, system) {
  return ['-p', '--model', model, '--input-format', 'stream-json', '--output-format', 'stream-json', '--verbose',
    '--tools', '', '--strict-mcp-config', '--setting-sources', '', '--disable-slash-commands', '--no-session-persistence',
    '--system-prompt', system];
}

/**
 * createExplorer 要的 chat(system, user, maxTokens, images) → { data, usage }。
 * exe / env / cwd 跟她的「心」一样（sister.mjs 传进来：她自己的 claude.exe、她自己的登录）。maxTokens 这里用不上（claude -p 没这个开关），模型照提示写短。
 */
export function makeClaudeJsonChat({ exe, env, cwd, model = 'claude-haiku-5-5', spawnImpl = spawn, timeoutMs = 150e3 }) {
  return (system, user, _maxTokens, images = []) => new Promise((resolve, reject) => {
    const child = spawnImpl(exe, haikuArgs(model, system), { cwd, env, windowsHide: true });
    let out = '', err = '';
    const timer = setTimeout(() => { try { child.kill(); } catch { /* 已经退了 */ } reject(new Error(`逛的小模型太久没回（${Math.round(timeoutMs / 1000)} 秒）`)); }, timeoutMs);
    child.stdout.setEncoding?.('utf8');
    child.stdout.on('data', (d) => { out += d; });
    child.stderr?.on('data', (d) => { err += d; });
    child.on('error', (e) => { clearTimeout(timer); reject(e); });
    child.on('close', (code) => {
      clearTimeout(timer);
      try {
        const r = parseClaudeStream(out);
        resolve({ data: extractJson(r.text), usage: r.usage });
      } catch (e) { reject(code ? new Error(`claude 退出 ${code}：${clip(err, 160) || e.message}`) : e); }
    });
    const content = [{ type: 'text', text: user }, ...imageBlocks(images)];
    child.stdin.end(`${JSON.stringify({ type: 'user', message: { role: 'user', content } })}\n`);
  });
}

// ── 工具进程 ⇄ 主程序 ──────────────────────────────────────────────────────────────
// 请求：{ kind, hint, at }，一次只排一个。状态：{ running: { kind, startedAt } | null, at }，主程序写，工具进程读。
export const REQUEST_MAX_AGE_MS = 10 * 60e3;
export function writeExploreRequest(file, { kind, hint = '' }, now = Date.now()) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, JSON.stringify({ kind, hint: clip(hint, 200), at: now }));
}
export function readJson(file) { try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return null; } }
/** 主程序取走请求（取了就删）；太旧的（主程序没开着时写的）不要。 */
export function takeExploreRequest(file, now = Date.now()) {
  const r = readJson(file);
  if (!r) return null;
  try { fs.rmSync(file, { force: true }); } catch { /* 删不掉下次再取，start 会因为正在逛拒掉 */ }
  if (!r.kind || now - (Number(r.at) || 0) > REQUEST_MAX_AGE_MS) return null;
  return { kind: String(r.kind), hint: String(r.hint || '') };
}
export function writeBgStatus(file, running, now = Date.now()) {
  try { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, JSON.stringify({ running: running || null, at: now })); } catch { /* 写不下就算了 */ }
}

/**
 * 工具进程这边能不能排：正在逛 / 已经排着 / 今天够了，就当场告诉她（不用等主程序）。
 * rounds：今天逛了几轮（跟手动的三步共用 explore-list.json 的 day / rounds）。
 */
export function canQueue({ status, request, rounds, dailyRounds, now = Date.now() }) {
  const run = status?.running;
  if (run && now - (Number(run.startedAt) || 0) < 30 * 60e3) return `正在${ACTIVITY_LABEL[run.kind] || '逛'}，这一轮完了会叫你`;
  if (request && now - (Number(request.at) || 0) < REQUEST_MAX_AGE_MS) return `已经说好去${ACTIVITY_LABEL[request.kind] || '逛'}了，马上开始，完了会叫你`;
  if (rounds >= dailyRounds) return `今天已经逛了 ${dailyRounds} 轮了，够了，去做点别的吧`;
  return '';
}

/** 逛完叫醒她那一轮：看了什么、自己写的感想。接下来干嘛她自己定。 */
export function playedPrompt(p, { clock = '', ownerName = '老大', worksRel = '', growthRel = '' } = {}) {
  const what = ACTIVITY_LABEL[p.kind] || '出去玩';
  const list = p.items || [];
  const urlOf = (i) => (i.url && i.kind !== 'write' ? ` ${i.url}` : '');
  let items = '';
  if (p.kind === 'write') items = list.map((i) => `《${i.title}》（${i.source}，存进了你的作品集 ${worksRel}/）\n${i.text || ''}\n写完的感觉：${i.impression || '（没写）'}`).join('\n');
  else if (p.kind === 'deep') items = list.map((i) => `《${i.title}》（${i.source}${urlOf(i)}）\n${i.text || ''}`).join('\n');
  else items = list.map((i, n) => `${n + 1}. [${i.source}] ${i.title}${urlOf(i)}\n   你看完的感觉：${i.impression || '（没写）'}${i.tell ? `\n   你当时想跟${ownerName}说：${i.tell}` : ''}`).join('\n');
  const wrap = !items ? '这一轮没有点开什么。'
    : p.kind === 'write' ? `你写了：\n${items}\n想给${ownerName}或小鲸鱼看就发，不想给人看就自己留着。`
      : p.kind === 'deep' ? `你精读了：\n${items}\n手账和成长札记都在 ${growthRel}/ 里。`
        : `你点开看了这些：\n${items}\n这些是你自己看过的（感想是你在后台读的时候写的），想再找回来用 qq_explore_recall。`;
  return `[北京时间 ${clock}，你刚才在后台${what}，回来了${p.hint ? `（这次想看：${clip(p.hint, 40)}）` : ''}。]\n`
    + `${p.error && !items ? `这一轮没逛成：${clip(p.error, 120)}。\n` : ''}${p.mood ? `扫了一圈的感觉：${p.mood}\n` : ''}${wrap}\n`
    + `[怎么样、接下来干嘛、说不说给谁听，你自己定。写法：行首写「→小鲸鱼：」「→${ownerName}：」「→群「群名」：」的才会发出去，什么都不写也行。]`;
}
