// 熟能生巧（程序性记忆）（2026-10-30 老大批准，影子期：只算、只记录，不改变她们的任何行为，不调模型）。
//
// 对应人体：基底节（纹状体：哪套动作做得多，就越来越顺手、不用想）+ 小脑（把动作磨顺、少出错）。
// 依据：练习的幂律（Newell & Rosenbloom 1981：越练进步越小）、技能的「认知 → 联结 → 自动化」三段（Fitts & Posner 1967）、
// 久不练会退步但不会退回零（「再学一遍更快」的节省效应，Ebbinghaus 1885）。
//
// 做法：
//   - 从工具调用记录里按工具名认出她在做哪类事（skillOf）：读谱、写书、刷抖音、随便逛、发说说、搜索、写东西、发表情、发语音；
//     妹妹的在 state/tool-calls.jsonl（和轮转出来的 .1），姐姐的在 sister/state/sister.log 里「用了工具：」那些行（读在 mind-shadow.js）；
//   - 一「回」练习 = 同一类事 20 分钟内的几次调用（一回里多用几次只多算一点，最多算到 1.75 回）；
//   - 每回：熟练度 += 学习率 × (1 − 熟练度) × 这回的分量 —— 越熟涨得越慢；
//   - 久不练：熟练度往「地板」回落（地板 = 练到过的最高水平 × 0.35，练得越多回落越慢：半衰期 × (1 + 0.5·ln(1+回数))）。
//   - 体感句只说「这个我熟」「有点生疏了」「慢慢上手了」这类，不带数字。

import {
  DAY, MIN, clamp01, clone, edge, r3, bjOf,
} from './mind-common.js';

const MODULE = 'practice';

/** 技能表：id → 中文名。 */
export const SKILLS = Object.freeze({
  score: '读谱', novel: '写书', douyin: '刷抖音', explore: '随便逛', qzone: '发说说', search: '搜索', writing: '写东西', sticker: '发表情', voice: '发语音', reading: '读书', // 2026-10-30 图书馆：读书（shelf_read / shelf_bookmark）
});

/** 性格：lr 学习率、forgetHalfDays 回落半衰期（天）、floorShare 地板占最高水平的份。 */
export const PRACTICE_PERSONAS = Object.freeze({
  fish: { lr: 0.08, forgetHalfDays: 7, floorShare: 0.35 },
  sister: { lr: 0.06, forgetHalfDays: 12, floorShare: 0.4 },
});

export const PRACTICE_DEFAULTS = Object.freeze({
  sessionGapMs: 20 * MIN, // 同一类事 20 分钟内的几次调用算一回
  extraPerCall: 0.25, // 一回里每多用一次多算这么多
  maxSessionWeight: 1.75,
  felt: { maxLines: 2, skilled: 0.6, rustyDrop: 0.12, learning: 0.25 },
});

const base = (name) => String(name ?? '').split('__').pop();

/** 工具名 → 技能 id（认不出返回 ''）。name 可以带 mcp__xxx__ 前缀。 */
export function skillOf(name) {
  const n = base(name);

  if (/^music_score$|^score_|_score$/.test(n)) return 'score';
  if (n.startsWith('novel_')) return 'novel';
  if (n.startsWith('douyin_')) return 'douyin';
  if (/^(qq_explore|bili_video|bili_debrief|bili_watch|bili_hot|explore_)/.test(n)) return 'explore';
  if (/^(qq_post_qzone|qq_qzone_post|qq_comment_qzone|qq_qzone_comment)$/.test(n)) return 'qzone';
  if (/^(web_search|WebSearch|WebFetch|bili_search|web_fetch)$/.test(n)) return 'search';
  if (/^(rambling_append|qq_growth_note|Write|Edit|MultiEdit|memory_append)$/.test(n)) return 'writing';
  if (/^(qq_send_sticker|qq_send_fish_sticker)$/.test(n)) return 'sticker';
  if (/^qq_send_voice$/.test(n)) return 'voice';
  if (/^(shelf_read|shelf_bookmark)$/.test(n)) return 'reading';

  return '';
}

/** 妹妹的工具记录（tool-calls.jsonl 的一行）→ { tool, hostMs }（不是调用行返回 null）。 */
export function parseFishToolLine(line) {
  try {
    const j = JSON.parse(line);

    if (j?.type !== 'call' || !j.tool) return null;

    const t = Date.parse(j.time);

    return Number.isFinite(t) ? { tool: String(j.tool), hostMs: t } : null;
  } catch { return null; }
}

/** 姐姐的日志（sister.log 的一行「[ISO] 用了工具：a、b」）→ [{ tool, hostMs }]（不是这种行返回 []）。 */
export function parseSisterToolLine(line) {
  const m = String(line ?? '').match(/^\[([^\]]+)\]\s*用了工具：(.+)$/);

  if (!m) return [];

  const t = Date.parse(m[1]);

  if (!Number.isFinite(t)) return [];

  return m[2].split('、').map((s) => s.trim()).filter(Boolean).map((tool) => ({ tool, hostMs: t }));
}

const cfgOf = (persona, cfg) => ({ ...PRACTICE_DEFAULTS, ...(PRACTICE_PERSONAS[persona] || PRACTICE_PERSONAS.fish), ...cfg?.[persona], felt: { ...PRACTICE_DEFAULTS.felt, ...cfg?.felt } });

const freshSkill = (at) => ({ level: 0, peak: 0, sessions: 0, calls: 0, lastAt: 0, sessionAt: 0, sessionW: 0, t: at });

/** 新状态。arg：{ now, persona }。 */
export function createState(cfg, arg = {}) {
  const { now = Date.now(), persona = 'fish' } = arg || {};

  return { v: 1, kind: 'practice', persona: PRACTICE_PERSONAS[persona] ? persona : 'fish', t: now, skills: {} };
}

function forget(s, to, c) {
  const dt = to - s.t;

  if (!(dt > 0)) return;

  const quiet = to - Math.max(s.t, s.lastAt || s.t);

  if (quiet > 0 && s.level > 0) {
    const floor = s.peak * c.floorShare;
    const half = c.forgetHalfDays * DAY * (1 + 0.5 * Math.log(1 + s.sessions));
    s.level = floor + (s.level - floor) * 0.5 ** (quiet / half);
  }

  s.t = to;
}

/**
 * 推进到 now，吃掉 events（[{ skill, at }] 或 [{ tool, at }]，at 是真实毫秒）。返回新状态（不改传进来的）。
 * 同一类事 sessionGapMs 内的调用算同一回：第一次按一回算，之后每次只补 extraPerCall（一回最多 maxSessionWeight）。
 */
export function step(state, { now = Date.now(), events = [] } = {}, cfg) {
  const st = clone(state);
  const c = cfgOf(st.persona, cfg);
  const list = (Array.isArray(events) ? events : [])
    .map((e) => ({ skill: e?.skill || skillOf(e?.tool), at: Math.min(Number(e?.at), now) }))
    .filter((e) => e.skill && SKILLS[e.skill] && Number.isFinite(e.at))
    .sort((a, b) => a.at - b.at);

  for (const ev of list) {
    const s = st.skills[ev.skill] || (st.skills[ev.skill] = freshSkill(ev.at));
    forget(s, Math.max(s.t, ev.at), c);

    let w;

    if (s.sessionAt && ev.at - s.lastAt <= c.sessionGapMs) {
      const room = Math.max(0, c.maxSessionWeight - s.sessionW);
      w = Math.min(c.extraPerCall, room);
      s.sessionW += w;
    } else {
      w = 1;
      s.sessionAt = ev.at;
      s.sessionW = 1;
      s.sessions += 1;
    }

    s.calls += 1;
    s.level = clamp01(s.level + c.lr * (1 - s.level) * w);
    s.peak = Math.max(s.peak, s.level);
    s.lastAt = ev.at;
  }

  for (const s of Object.values(st.skills)) forget(s, Math.max(s.t, now), c);

  st.t = Math.max(st.t, now);

  return st;
}

/** 一项的体感：不带数字。 */
export function skillFeel(s, now, cfg, persona = 'fish') {
  const c = cfgOf(persona, cfg);
  const f = c.felt;
  const rusty = s.peak - s.level >= f.rustyDrop && now - s.lastAt > 3 * DAY;

  if (s.level >= f.skilled && !rusty) return '这个我熟';
  if (rusty && s.peak >= f.learning) return '有点生疏了';
  if (s.level >= f.learning) return '慢慢上手了';
  if (s.sessions > 0) return '刚开始摸';

  return '还没试过';
}

/** 给控制台的快照：{ persona, at, best, skills: [{ skill, label, level, peak, sessions, calls, lastAt, felt }] }（按熟练度排）。 */
export function snapshot(state, cfg, { now = state?.t ?? Date.now() } = {}) {
  const st = step(state, { now }, cfg);
  const skills = Object.entries(st.skills).map(([skill, s]) => ({
    skill, label: SKILLS[skill] || skill, level: r3(s.level), peak: r3(s.peak), sessions: s.sessions, calls: s.calls, lastAt: bjOf(s.lastAt).text, felt: skillFeel(s, now, cfg, st.persona),
  }));

  skills.sort((a, b) => b.level - a.level);

  return { persona: st.persona, at: bjOf(now).text, best: skills[0]?.label || '', skills };
}

/** 体感句：最熟的一项「这个我熟」+ 一项「有点生疏了」（或「慢慢上手了」），最多两句；不出现数字。返回 { line, active, shown }。 */
export function feltLine(state, prev, cfg, { now = state?.t ?? Date.now() } = {}) {
  const st = step(state, { now }, cfg);
  const rows = Object.entries(st.skills).map(([k, s]) => ({ k, s, feel: skillFeel(s, now, cfg, st.persona) }));
  const pick = [];
  const skilled = rows.filter((r) => r.feel === '这个我熟').sort((a, b) => b.s.level - a.s.level)[0];
  const rusty = rows.filter((r) => r.feel === '有点生疏了').sort((a, b) => (b.s.peak - b.s.level) - (a.s.peak - a.s.level))[0];
  const learning = rows.filter((r) => r.feel === '慢慢上手了').sort((a, b) => b.s.lastAt - a.s.lastAt)[0];

  if (skilled) pick.push(skilled);
  if (rusty) pick.push(rusty);
  else if (learning) pick.push(learning);

  const shown = pick.slice(0, cfgOf(st.persona, cfg).felt.maxLines);
  const line = shown.map((r) => `${SKILLS[r.k]}${r.feel}。`).join('');

  return { line, active: rows.filter((r) => r.feel !== '还没试过').map((r) => `${r.k}:${r.feel}`), shown: shown.map((r) => r.k) };
}

// ── 神经通路图（以后由 src/nerves.js 注册）──────────────────────────────────

export const NODES = Object.freeze([
  { id: 'pfc', name: '前额叶', area: '前额叶皮层（刚开始做的时候得一步步想着）', kind: 'region', module: MODULE },
  { id: 'striatum', name: '纹状体', area: '基底节·纹状体（做熟了的那套动作，不用想就出来）', kind: 'nucleus', module: MODULE },
  { id: 'cerebellum', name: '小脑', area: '小脑（把动作磨顺、少出错）', kind: 'region', module: MODULE },
  { id: 'thalamus', name: '丘脑', area: '丘脑（动作经这里回到皮层）', kind: 'nucleus', module: MODULE },
  { id: 'motor', name: '运动皮层', area: '运动皮层（真的去做）', kind: 'region', module: MODULE },
  { id: 'snc', name: '黑质', area: '中脑黑质致密部（多巴胺：做成了，这套动作加固）', kind: 'nucleus', module: MODULE },
  { id: 'dopamine', name: '多巴胺', area: '神经调质（黑质投射到纹状体：做成了，这套动作加固）', kind: 'modulator', module: MODULE },
].map(Object.freeze));

export const EDGES = Object.freeze([
  edge(MODULE, 'pfc', 'striatum', { path: '前额叶 → 纹状体', signal: '想着做（越熟这条用得越少）', delayMs: 300, weight: 0.5 }),
  edge(MODULE, 'striatum', 'thalamus', { path: '纹状体 → 丘脑', signal: '选中这套动作（经苍白球去抑制）', delayMs: 200, weight: 0.5 }),
  edge(MODULE, 'cerebellum', 'thalamus', { path: '小脑 → 丘脑', signal: '把动作磨顺', delayMs: 100, weight: 0.5 }),
  edge(MODULE, 'thalamus', 'motor', { path: '丘脑 → 运动皮层', signal: '去做', delayMs: 50, weight: 0.5 }),
  edge(MODULE, 'snc', 'dopamine', { path: '黑质 → 多巴胺', signal: '做成了', delayMs: 500, weight: 0.4 }),
  edge(MODULE, 'dopamine', 'striatum', { path: '多巴胺 → 纹状体', signal: '这套动作加固（习惯）', delayMs: 3000, weight: 0.4, mode: 'broadcast' }),
]);

/** 一回练习会点亮哪几条通路：越熟，前额叶那条越弱、纹状体那条越强。 */
export function pulsesOf(level) {
  const lv = clamp01(level);

  return [
    { edge: `${MODULE}:pfc>striatum`, strength: r3(1 - 0.7 * lv) },
    { edge: `${MODULE}:striatum>thalamus`, strength: r3(0.3 + 0.7 * lv) },
    { edge: `${MODULE}:cerebellum>thalamus`, strength: r3(0.3 + 0.7 * lv) },
    { edge: `${MODULE}:dopamine>striatum`, strength: 0.4 },
  ];
}
