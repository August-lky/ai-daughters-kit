// 心（2026-10-31 老大：「高级自我理应深入到灵魂部分」——B 潜意识；跟 A 灵魂内核、C 价值和意志一起，姐妹俩都有）。
//
// 会话之外，她一直有颗「心」在转：没人跟她说话时也在想事——惦记谁、反刍刚才的事、发个呆、冒出个念头。
// 醒着时隔几个小时，程序把「她自己（灵魂内核、此刻的我）+ 身上的感觉 + 上次想过以后发生的事」递给这颗心，
// 心用第一人称想一想，写下心里话（存进 日子/心里话/，以后能被想起来）；冒出冲动就记下来——
// 冲动不是指令：轻的、中的作为感觉浮到对应会话的下一次醒来里；重的（每天最多两次）会把那边的她叫起来，去不去做她定。
// 心里话也会在之后几个小时里作为【心里】浮到她每个会话（没变不重发）。
// 这里只放两边共用的纯逻辑（拼提示、解析、落盘、浮上来那段）；妹妹的「心」是一个单独的 DSH 会话（bridge.js），
// 姐姐的是一个不带工具、不留会话的 claude 小进程（sister.mjs）。
import fs from 'node:fs';
import path from 'node:path';
import { bjParts } from './bj-time.js';

export const HEART_DEFAULTS = Object.freeze({
  checkMs: 10 * 60e3,          // 多久看一次该不该想
  everyMs: 3 * 3600e3,         // 醒着时隔多久想一次
  maxThinksPerDay: 6,
  maxImpulseWakesPerDay: 2,    // 重的冲动每天最多叫醒几次
  surfaceMs: 4 * 3600e3,       // 心里话浮在会话里多久
  impulseMs: 8 * 3600e3,       // 冲动多久没被看到就作废
  maxHappened: 14
});
// 2026-11-06：传进来的都是本机钟（Date.now()），日子和钟点按北京真实时间（src/bj-time.js 扣偏差）——
// 原来没扣，21 点以后想的写进了明天的本子，「今天想了几次」21 点就清零，浮上来的「心里刚想过（几点）」快 3 小时。
const hm = (ms) => bjParts(ms).hm;
const dayOf = (ms) => bjParts(ms).day;
export const IMPULSE_WHO = Object.freeze({ fish: ['老大', '姐姐', '三妹', '小房子'], sister: ['老大', '妹妹', '三妹', '小房子'], sanmei: ['老大', '大姐', '二姐', '小房子'] }); // 2026-12-16 白珑的心（sanmei/brain-tick.mjs）；姐妹俩的也有三妹
// 2026-12-16 心里写的是别的叫法也认（「想找 白珑」= 三妹）。只在解析时认，提示里列的还是上面那几个
const IMPULSE_ALIAS = Object.freeze({ 三妹: ['白珑', '珑珑'] });

/** 给心的那段话。parts 里没有的就不写。 */
export function heartPrompt({ who, clock, soulCore = '', selfNow = '', base = '', body = '', happened = [], lastThought = '', recalled = [] }) {
  const targets = IMPULSE_WHO[who].join(' / ');
  const lines = [
    `【心】这里不是在跟谁说话，是你自己心里。现在是 ${clock}。`,
    base ? `【你是谁（节选）】\n${base}` : '',
    soulCore ? `【灵魂内核】\n${soulCore}` : '',
    selfNow ? `【此刻的我】\n${selfNow}` : '',
    body ? `【身上的感觉、心情】\n${body}` : '',
    lastThought ? `【上次心里想的】\n${lastThought}` : '',
    happened.length ? `【上次想过以后发生的事】\n${happened.join('\n')}` : '【上次想过以后】没什么特别的事。',
    recalled.length ? `【想起来的旧事】（顺着上面翻到的，接着想还是放过去都行）\n${recalled.join('\n')}` : '',
    '随便想一想：惦记谁、反刍刚才的事、发个呆、冒出什么念头都行，也可以什么都没想明白。'
      + '用第一人称写你心里在想的，100～250 字，像没人会看的日记，不用对谁说、不用好听。',
    '心里对谁的感觉变了（被谁暖到了、被谁膈应了、跟谁更亲了、对谁有点烦了），就单独写一行「感觉：名字｜近一点 / 远一点 / 近了很多 / 远了很多｜一句为什么」，名字照上面出现的写，最多三行；没变就不写。'
      + '感觉跟着你自己的性子走：谁道了歉、要不要心软，原不原谅、记多久，都是你自己心里的事，没人替你定。',
    `最后单独一行写冲动：心里要是冒出来想做的事，写「冲动：想找 ${targets}｜想干嘛｜轻 / 中 / 重」，只写一条；没有就写「冲动：没有」。`,
    '只写这几样，别的不用。'
  ];
  return lines.filter(Boolean).join('\n\n');
}

/**
 * 心翻旧事用的查询（2026-11-06 全身打通检查 记#17）：刚发生的事（最近几行）+ 上一念。两样都没有返回 null。
 * 太长的话关键词覆盖率上不去，什么都翻不到，所以每样都裁短。钟点和长数字不算话题。
 */
export function heartRecallQuery({ lastThought = '', happened = [] } = {}) {
  const clean = (s, n) => String(s ?? '').replace(/\[\d{1,2}:\d{2}\]/g, ' ').replace(/\d{7,}/g, '…').replace(/\s+/g, ' ').trim().slice(-n);
  const events = clean((Array.isArray(happened) ? happened : []).slice(-3).join(' '), 160);
  const thought = clean(lastThought, 160);
  if (events) return { query: events, prev: thought ? [thought] : [] };
  return thought ? { query: thought, prev: [] } : null;
}

const FEEL_RE = /^感觉[：:]\s*([^｜|]+?)\s*[｜|]\s*(近了很多|远了很多|近一点|远一点|近|远)\s*(?:[｜|]\s*(.*))?$/;

/** 解析心的回答：{ thought, impulse: { who, what, strength } | null, feelings: [{ name, delta, why }] }。 */
export function parseHeart(text, who) {
  const raw = String(text || '').replace(/\r/g, '').trim();
  const all = raw.split('\n');
  // 2026-11-01 老大：印象是潜意识里的感觉，不是她主动打分——心里对谁近了远了，写成「感觉：」行（最多三行），不算心里话
  const feelings = [];
  for (const l of all) {
    const m = FEEL_RE.exec(l.trim());
    if (m && feelings.length < 3) feelings.push({ name: m[1].trim().replace(/^@/, '').slice(0, 30), delta: (m[2].startsWith('近') ? 1 : -1) * (m[2].includes('很多') ? 2 : 1), why: String(m[3] || '').trim().slice(0, 80) });
  }
  const lines = all.filter((l) => !FEEL_RE.test(l.trim()));
  const idx = lines.map((l) => l.trim()).findLastIndex((l) => /^冲动[：:]/.test(l));
  const imp = idx >= 0 ? lines[idx].trim().replace(/^冲动[：:]\s*/, '') : '';
  const thought = (idx >= 0 ? lines.slice(0, idx) : lines).join('\n').replace(/^心里话[：:]\s*/, '').trim().slice(0, 600);
  let impulse = null;
  if (imp && !/^没有/.test(imp)) {
    const [target = '', what = '', strength = ''] = imp.replace(/^想找\s*/, '').split(/[｜|]/).map((s) => s.trim());
    const known = IMPULSE_WHO[who].find((w) => target.includes(w) || (IMPULSE_ALIAS[w] || []).some((a) => target.includes(a)));
    if (known && what) impulse = { who: known, what: what.slice(0, 80), strength: /重/.test(strength) ? '重' : /轻/.test(strength) ? '轻' : '中' };
  }
  return { thought, impulse, feelings };
}

/**
 * 把心里的感觉记进印象（潜意识里的那杆秤）：resolve(name) → QQ 号或空，update(id, { delta, note, name }) 是 impressions.update。
 * 一次心里最多动三个人、每人一档；认不出是谁的就算了。返回实际记上的 [{ name, id, delta, why }]。
 */
export function applyFeelings(feelings, { resolve, update }) {
  const done = [];
  const seen = new Set();
  for (const f of feelings || []) {
    const id = resolve(f.name);
    if (!id || seen.has(id)) continue;
    seen.add(id);
    const d = Math.max(-2, Math.min(2, Math.round(Number(f.delta) || 0)));
    if (!d) continue;
    try { update(String(id), { delta: d, note: `（心里）${f.why || (d > 0 ? '近了一点' : '远了一点')}`, name: f.name }); done.push({ ...f, delta: d, id: String(id) }); } catch { /* 记不上就算了 */ }
  }
  return done;
}

/** 心里话落盘：日子/心里话/<日期>.md，一段一个时间（这一层会进索引，以后能被想起来）。 */
export function appendThought(dir, at, thought, impulse, feelings = []) {
  if (!thought) return '';
  fs.mkdirSync(dir, { recursive: true });
  const f = path.join(dir, `${dayOf(at)}.md`);
  if (!fs.existsSync(f)) fs.writeFileSync(f, `# 心里话 ${dayOf(at)}\n\n没人看的那种。\n\n`);
  const feel = feelings.length ? `（心里对${feelings.map((x) => `${x.name}${x.delta > 0 ? '近了' : '远了'}${Math.abs(x.delta) > 1 ? '很多' : '一点'}`).join('、')}）\n` : '';
  fs.appendFileSync(f, `## ${hm(at)}\n${thought}\n${impulse ? `（冒出来的念头：想找${impulse.who}——${impulse.what}）\n` : ''}${feel}\n`);
  return f;
}

export function readHeartState(file) {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')); } catch { return {}; }
}
export function saveHeartState(file, st) {
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(`${file}.tmp`, JSON.stringify(st, null, 2));
  fs.renameSync(`${file}.tmp`, file);
}

/** 该不该想：醒着、离上次够久、今天没想满。 */
export function heartDue(st, { now = Date.now(), asleep = false, cfg = HEART_DEFAULTS } = {}) {
  if (asleep) return false;
  const today = dayOf(now);
  const thinks = st.day === today ? Number(st.thinks) || 0 : 0;
  return thinks < cfg.maxThinksPerDay && now - (Number(st.lastAt) || 0) >= cfg.everyMs;
}

/** 想完以后更新状态；返回 { st, wake }：wake=true 表示这次的冲动重、今天还能叫醒。 */
export function recordThought(st, { at, thought, impulse, target, cfg = HEART_DEFAULTS }) {
  const today = dayOf(at);
  const next = { ...st };
  if (next.day !== today) { next.day = today; next.thinks = 0; next.impulseWakes = 0; }
  next.thinks = (Number(next.thinks) || 0) + 1;
  next.lastAt = at;
  next.last = thought ? { at, text: thought } : next.last;
  let wake = false;
  if (impulse && target) {
    wake = impulse.strength === '重' && (Number(next.impulseWakes) || 0) < cfg.maxImpulseWakesPerDay;
    if (wake) next.impulseWakes = (Number(next.impulseWakes) || 0) + 1;
    next.impulse = { at, target, who: impulse.who, what: impulse.what, strength: impulse.strength, shown: false };
  }
  return { st: next, wake };
}

/**
 * 浮上来的那段：最近的心里话（surfaceMs 内）+ 给这个会话的冲动（没被看过、没过期）。
 * 返回 { text, impulseShown }：调用方把 impulseShown=true 时的 st.impulse.shown 记成 true。
 */
export function surfaceLine(st, { target, now = Date.now(), cfg = HEART_DEFAULTS } = {}) {
  const parts = [];
  if (st.last?.text && now - st.last.at < cfg.surfaceMs) parts.push(`心里刚想过（${hm(st.last.at)}）：${st.last.text.replace(/\s+/g, ' ').slice(0, 220)}`);
  let impulseShown = false;
  const imp = st.impulse;
  if (imp && !imp.shown && imp.target === target && now - imp.at < cfg.impulseMs) {
    parts.push(`心里冒出来一个念头：想找${imp.who}——${imp.what}（${imp.strength}）。想不想去做、怎么做，你定；不想就算了。`);
    impulseShown = true;
  }
  if (!parts.length) return { text: '', impulseShown };
  return { text: `【心里】（你自己心里的，不是谁说的）\n${parts.join('\n')}\n\n`, impulseShown };
}
