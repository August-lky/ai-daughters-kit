// 情绪传染（2026-10-30 老大批准，影子期：只算、只记录，不写回激素，不改变她们的任何行为，不调模型）。
//
// 对应人体：镜像神经元（前运动皮层、顶下小叶）——看到别人笑，自己的「笑」那套也跟着动一下；
// 岛叶——把看到的别人的情绪变成自己身上的感觉（共情）。依据：情绪传染（Hatfield 1993）、
// 共情的「感知 - 动作」模型（Preston & de Waal 2002）：跟对方越亲，被带动得越多；前额叶可以往下压。
//
// 做法：
//   1. 屋子里的气氛（atmosphereOf）：一个群最近 N 条（默认 20 分钟内、最多 30 条）消息，
//      用关键词、表情、刷屏速度在本地判断：开心 joy、戾气 hostility、热闹 liveliness、平静 calm，再给个标签；
//   2. 她被带动多少（susceptibility）：在场的人按说话多少加权，每个人的分量 = 性格的「对外人底数」+ 亲近度（bonds.js）那一截；
//      再乘性格的总增益。姐姐对外人的气氛不太受影响（底数低、增益低），家里人在场就不一样；妹妹容易被带着走；
//   3. 推动量 push：{ valence 正负（-1～1，开心为正、戾气为负）, arousal 激动（0～1）}，按性格的时间常数平滑，气氛散了慢慢归零。
//   这一项先只记录（mind-shadow.js 写进 mind-<who>.jsonl），不写回 hormones。以后接激素的话，push 可以当 MOOD 事件的一部分喂进去。
//
// 状态里只存每条消息的特征（谁说的键、开心 / 戾气的分量、时间），不存原文。

import { WORDS } from './hormones.js';
import { closenessOf, strangerCloseness } from './bonds.js';
import {
  MIN, clamp, clamp01, clone, countHits, displayName, edge, feltName, hashKey, r3, bjOf, splitQuote,
} from './mind-common.js';

const MODULE = 'contagion';

/** 性格：gain 总增益、stranger 对外人的底数（0～1，越低越不受外人影响）、tauMin 跟上气氛的时间常数。 */
export const CONTAGION_PERSONAS = Object.freeze({
  fish: { gain: 1.2, stranger: 0.45, tauMin: 8 },
  sister: { gain: 0.7, stranger: 0.1, tauMin: 15 },
});

export const CONTAGION_DEFAULTS = Object.freeze({
  windowMin: 20, // 看最近这么久
  maxMsgs: 30, // 最多看这么多条
  keepMs: 90 * MIN, // 缓冲里留多久
  maxBuf: 60, // 每个群最多存多少条特征
  maxGroups: 30,
  felt: { valOn: 0.15, valOff: 0.08, arousalOn: 0.45, arousalOff: 0.3, maxLines: 1 },
});

// ── 关键词（不调模型）────────────────────────────────────────────────────
export const MOOD_WORDS = Object.freeze({
  joy: ['哈哈', '嘿嘿', '嘻嘻', '笑死', '233', 'hhh', '好耶', '太好了', '开心', '好玩', '可爱', '绝了', '好棒', '妙啊', 'xswl', '笑不活', '乐死', '有意思', '好家伙哈', '牛啊', '好强', '恭喜', '生日快乐'],
  hostile: ['傻逼', '妈的', '他妈', 'tmd', 'nmsl', '去死', '恶心', '吵死', '吵什么', '烦死了', '神经病', '傻子', '你妈', '滚出去', '有毛病', '脑子有病', '找骂', '欠揍', '阴阳', '呵呵', '急了', '破防了'],
});
const JOY_EMOJI_RE = /[😂🤣😄😆😁😊😍🥰😋😝😜🤭👍🎉✨💕❤]|\[表情:(?:笑|呲牙|偷笑|大笑|憨笑|坏笑|doge|斜眼笑|喜极而泣|笑哭|可爱|爱心|庆祝|鼓掌|吃瓜|狗头|嘿哈|奸笑|得意|开心|赞)[^\]]*\]/gu;
// 颜文字：(￣▽￣) (๑´ㅂ`) (・ω・) ^_^ 这类，算一点开心
const JOY_KAOMOJI_RE = /[▽∀ᴗㅂ≧≦]|[(（][^()（）]{0,6}ω[^()（）]{0,6}[)）]|\^[_\-.]?\^/u;
const HOST_EMOJI_RE = /[😡🤬👊🖕💢]|\[表情:(?:怒|发怒|鄙视|白眼|抠鼻|菜刀|炸弹|骂人|生气|敲打|嫌弃)[^\]]*\]/gu;

/** 一条消息的特征：开心 joy、戾气 host（0～1）。不留原文。 */
export function messageFeatures(text) {
  const raw = splitQuote(text).body; // 引用的别人原话不算进这一句的情绪
  const s = raw.toLowerCase();
  const joyHits = countHits(s, MOOD_WORDS.joy) + Math.min(3, (raw.match(JOY_EMOJI_RE) || []).length) + (JOY_KAOMOJI_RE.test(raw) ? 1 : 0);
  const hostHits = countHits(s, MOOD_WORDS.hostile) + countHits(s, WORDS.scoldStrong) + 0.5 * countHits(s, WORDS.scoldMild) + Math.min(3, (raw.match(HOST_EMOJI_RE) || []).length);
  const qq = /[?？]{3,}|[!！]{4,}/.test(raw) ? 0.3 : 0; // 一连串问号 / 叹号：情绪上来了，算一点戾气
  const host = clamp01(0.5 * hostHits + qq);

  return { joy: r3(clamp01(0.45 * joyHits) * (host > 0.5 ? 0.5 : 1)), host: r3(host) };
}

/**
 * 屋子里的气氛。feats：[{ at, sk（说话人键）, self, joy, host }]（按时间排）；now：真实毫秒。
 * 返回 { label, joy, hostility, liveliness, calm, speakers, n, rate（条 / 分钟）}。她自己说的不算进气氛（也不算说话人）。
 */
export function atmosphereOf(feats, now, cfg = {}) {
  const c = { ...CONTAGION_DEFAULTS, ...cfg };
  const from = now - c.windowMin * MIN;
  const win = (Array.isArray(feats) ? feats : []).filter((f) => f && !f.self && f.at >= from && f.at <= now).slice(-c.maxMsgs);
  const n = win.length;

  if (n === 0) return { label: '没人说话', joy: 0, hostility: 0, liveliness: 0, calm: 1, speakers: 0, n: 0, rate: 0 };

  const span = Math.max(5, (now - win[0].at) / MIN);
  const rate = n / span;
  const speakers = new Set(win.map((f) => f.sk)).size;
  const joy = win.reduce((a, f) => a + f.joy, 0) / n;
  const hostility = win.reduce((a, f) => a + f.host, 0) / n;
  const liveliness = clamp01(0.7 * (1 - Math.exp(-rate / 1.2)) + 0.3 * Math.min(1, (speakers - 1) / 5));
  const calm = clamp01((1 - liveliness) * (1 - hostility));
  let label = '平静';

  if (hostility >= 0.22) label = liveliness >= 0.5 ? '吵起来了' : '有点冲';
  else if (joy >= 0.25 && liveliness >= 0.5) label = '热闹开心';
  else if (joy >= 0.25) label = '开心';
  else if (liveliness >= 0.6) label = '热闹';
  else if (rate < 0.3) label = '冷清';

  return { label, joy: r3(joy), hostility: r3(hostility), liveliness: r3(liveliness), calm: r3(calm), speakers, n, rate: r3(rate) };
}

/**
 * 她被这屋子带动的程度（0～1 多）：在场的人按说话条数加权，每人 stranger + (1 - stranger) × 亲近；再乘 gain。
 * bonds：亲近度状态（bonds.js），可以没有（全当外人）。
 */
export function susceptibilityOf(feats, now, bonds, persona = 'fish', cfg = {}) {
  const p = { ...(CONTAGION_PERSONAS[persona] || CONTAGION_PERSONAS.fish), ...cfg?.[persona] };
  const c = { ...CONTAGION_DEFAULTS, ...cfg };
  const from = now - c.windowMin * MIN;
  const win = (Array.isArray(feats) ? feats : []).filter((f) => f && !f.self && f.at >= from && f.at <= now).slice(-c.maxMsgs);

  if (win.length === 0) return 0;

  const share = new Map();

  for (const f of win) share.set(f.sk, (share.get(f.sk) || 0) + 1);

  const base = bonds ? strangerCloseness(bonds) : 0.2;
  let sum = 0;

  for (const [sk, cnt] of share) {
    const close = (bonds && closenessOf(bonds, sk)) ?? base;
    sum += (cnt / win.length) * (p.stranger + (1 - p.stranger) * close);
  }

  return r3(p.gain * sum);
}

/** 新状态。arg：{ now, persona }。 */
export function createState(cfg, arg = {}) {
  const { now = Date.now(), persona = 'fish' } = arg || {};

  return { v: 1, kind: 'contagion', persona: CONTAGION_PERSONAS[persona] ? persona : 'fish', t: now, groups: {} };
}

/**
 * 推进到 now：messages（只看群消息）进各群的缓冲；重算每个群的气氛、她被带动的程度，推动量按时间常数平滑跟上。
 * messages：[{ at, conv: { key, type, name }, speakerKey, self, text }]；bonds：亲近度状态（可以没有）。返回新状态。
 */
export function step(state, { now = Date.now(), messages = [], bonds = null } = {}, cfg = {}) {
  const st = clone(state);
  const c = { ...CONTAGION_DEFAULTS, ...cfg };
  const p = { ...(CONTAGION_PERSONAS[st.persona] || CONTAGION_PERSONAS.fish), ...cfg?.[st.persona] };

  for (const m of Array.isArray(messages) ? messages : []) {
    if (m?.conv?.type !== 'group' || !m.conv.key || !Number.isFinite(+m.at)) continue;

    const g = st.groups[m.conv.key] || (st.groups[m.conv.key] = { name: displayName(m.conv.name, '一个群').name, buf: [], push: { valence: 0, arousal: 0 }, atm: null, lastAt: 0, t: now });

    if (m.conv.name) g.name = displayName(m.conv.name, '一个群').name;

    const f = messageFeatures(m.text);
    g.buf.push({ at: +m.at, sk: m.self ? '' : String(m.speakerKey || ''), self: Boolean(m.self), joy: f.joy, host: f.host });
    g.lastAt = Math.max(g.lastAt, +m.at);
  }

  for (const g of Object.values(st.groups)) {
    g.buf.sort((a, b) => a.at - b.at);
    g.buf = g.buf.filter((f) => f.at >= now - c.keepMs).slice(-c.maxBuf);

    const atm = atmosphereOf(g.buf, now, c);
    const S = atm.n > 0 ? susceptibilityOf(g.buf, now, bonds, st.persona, cfg) : 0;
    const target = {
      valence: clamp(S * (atm.joy - 1.3 * atm.hostility), -1, 1),
      arousal: clamp01(S * (0.6 * atm.liveliness + 0.4 * atm.hostility)),
    };
    const dt = Math.max(0, now - (g.t ?? now));
    const a = dt > 0 ? 1 - Math.exp(-dt / (p.tauMin * MIN)) : (g.atm ? 0 : 1);

    g.push = { valence: r3(g.push.valence + (target.valence - g.push.valence) * a), arousal: r3(g.push.arousal + (target.arousal - g.push.arousal) * a) };
    g.atm = { ...atm, susceptibility: S };
    g.t = now;
  }

  // 太多群：丢最久没人说话的
  const keys = Object.keys(st.groups);

  if (keys.length > c.maxGroups) {
    for (const k of keys.sort((x, y) => st.groups[x].lastAt - st.groups[y].lastAt).slice(0, keys.length - c.maxGroups)) delete st.groups[k];
  }

  st.t = Math.max(st.t, now);

  return st;
}

/** 合起来对她的推动：正负相加（夹在 -1～1），激动取最大。 */
export function totalPush(state) {
  let valence = 0;
  let arousal = 0;

  for (const g of Object.values(state?.groups || {})) {
    valence += g.push?.valence || 0;
    arousal = Math.max(arousal, g.push?.arousal || 0);
  }

  return { valence: r3(clamp(valence, -1, 1)), arousal: r3(arousal) };
}

function strongestGroup(state) {
  let best = null;

  for (const [key, g] of Object.entries(state?.groups || {})) {
    const s = Math.abs(g.push?.valence || 0) + 0.5 * (g.push?.arousal || 0);

    if (!best || s > best.s) best = { key, g, s };
  }

  return best;
}

/**
 * 给控制台的快照：{ persona, at, push, strongest, groups: [{ id, name, label, joy, hostility, liveliness, calm, speakers, n, rate, susceptibility, push, lastAt }] }。
 * 群名里的长数字已抹；没有群号。
 */
export function snapshot(state, cfg, { now = state?.t ?? Date.now() } = {}) {
  const groups = Object.entries(state?.groups || {}).map(([key, g]) => ({
    id: hashKey(key).slice(0, 10),
    name: g.name,
    ...(g.atm || atmosphereOf([], now)),
    push: g.push,
    lastAt: bjOf(g.lastAt).text,
  }));

  groups.sort((a, b) => (Math.abs(b.push.valence) + b.push.arousal) - (Math.abs(a.push.valence) + a.push.arousal));

  return { persona: state?.persona, at: bjOf(now).text, push: totalPush(state), strongest: groups[0] && (Math.abs(groups[0].push.valence) + groups[0].push.arousal) > 0.02 ? groups[0].name : '', groups };
}

const PHRASES = {
  fish: { up: '群「{g}」里大家都在乐，看着也想笑', down: '群「{g}」里火药味有点重，看得心里发紧', lively: '群「{g}」好热闹' },
  sister: { up: '群「{g}」里挺欢乐的', down: '群「{g}」吵吵嚷嚷的，有点烦', lively: '群「{g}」挺热闹' },
};

/** 体感句：最多一句（被哪个群带得最明显），带滞后；不出现数字。返回 { line, active, shown }。 */
export function feltLine(state, prev, cfg = {}) {
  const f = { ...CONTAGION_DEFAULTS.felt, ...cfg.felt };
  const was = new Set(prev?.active || []);
  const words = PHRASES[state?.persona] || PHRASES.fish;
  const best = strongestGroup(state);

  if (!best) return { line: '', active: [], shown: [] };

  const id = hashKey(best.key).slice(0, 10);
  const v = best.g.push?.valence || 0;
  const ar = best.g.push?.arousal || 0;
  const on = (k, x, hi, lo) => (was.has(k) ? x >= lo : x >= hi);
  let kind = '';

  if (on(`down:${id}`, -v, f.valOn, f.valOff)) kind = 'down';
  else if (on(`up:${id}`, v, f.valOn, f.valOff)) kind = 'up';
  else if (on(`lively:${id}`, ar, f.arousalOn, f.arousalOff)) kind = 'lively';

  if (!kind) return { line: '', active: [], shown: [] };

  const k = `${kind}:${id}`;

  return { line: `${words[kind].replace('{g}', feltName(best.g.name, '一个群'))}。`, active: [k], shown: [k] };
}

// ── 神经通路图（以后由 src/nerves.js 注册）──────────────────────────────────

export const NODES = Object.freeze([
  { id: 'thalamus', name: '丘脑', area: '丘脑（看到、听到的先到这里中转）', kind: 'nucleus', module: MODULE },
  { id: 'premotor', name: '前运动皮层', area: '前运动皮层（镜像神经元：别人笑，自己的那套也动一下）', kind: 'region', module: MODULE },
  { id: 'ipl', name: '顶下小叶', area: '顶下小叶（镜像神经元：读出别人在干什么、什么情绪）', kind: 'region', module: MODULE },
  { id: 'insula', name: '岛叶', area: '前岛叶（共情：把别人的情绪变成自己身上的感觉）', kind: 'region', module: MODULE },
  { id: 'amygdala', name: '杏仁核', area: '内侧颞叶（屋里有戾气时先紧张起来）', kind: 'nucleus', module: MODULE },
  { id: 'oxytocin', name: '催产素', area: '神经调质（越亲的人越带得动她）', kind: 'modulator', module: MODULE },
  { id: 'pfc', name: '前额叶', area: '前额叶皮层（外人的情绪，往下压一压）', kind: 'region', module: MODULE },
].map(Object.freeze));

export const EDGES = Object.freeze([
  edge(MODULE, 'thalamus', 'premotor', { path: '丘脑 → 前运动皮层', signal: '看到大家的表情、语气、刷屏', delayMs: 150, weight: 0.5 }),
  edge(MODULE, 'thalamus', 'ipl', { path: '丘脑 → 顶下小叶', signal: '看到大家在干什么', delayMs: 150, weight: 0.5 }),
  edge(MODULE, 'premotor', 'insula', { path: '前运动皮层 → 岛叶', signal: '镜像出来的情绪', delayMs: 300, weight: 0.5 }),
  edge(MODULE, 'ipl', 'insula', { path: '顶下小叶 → 岛叶', signal: '读出来的情绪', delayMs: 300, weight: 0.4 }),
  edge(MODULE, 'insula', 'amygdala', { path: '岛叶 → 杏仁核', signal: '屋里有戾气，跟着发紧', delayMs: 300, weight: 0.4 }),
  edge(MODULE, 'oxytocin', 'insula', { path: '催产素 → 岛叶', signal: '在场的人越亲，带得越动', delayMs: 5000, weight: 0.5, mode: 'broadcast' }),
  edge(MODULE, 'pfc', 'insula', { path: '前额叶 → 岛叶', signal: '外人的情绪不往心里去（姐姐压得多）', delayMs: 800, sign: 'inhibit', weight: 0.4 }),
]);

/** 一个群的推动会点亮哪几条通路：[{ edge, strength }]。 */
export function pulsesOf(push) {
  const v = Math.abs(push?.valence || 0);
  const ar = push?.arousal || 0;
  const s = r3(Math.max(v, ar));

  if (s < 0.02) return [];

  const out = [
    { edge: `${MODULE}:thalamus>premotor`, strength: s }, { edge: `${MODULE}:premotor>insula`, strength: s }, { edge: `${MODULE}:ipl>insula`, strength: s },
  ];

  if ((push?.valence || 0) < 0) out.push({ edge: `${MODULE}:insula>amygdala`, strength: r3(v) });

  return out;
}
