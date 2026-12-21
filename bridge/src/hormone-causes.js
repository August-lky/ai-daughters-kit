// 原因记录的「人话」（2026-10-31 Augusta：激素的涨落要有迹可循；方案 v2 1.1「原因记录」、11.y 小鲸鱼「哪天没精神，能知道是为什么」）。
//
// explainState(state, now)：读 lv2 的状态（src/hormones-lv2.js），按变量列出现在偏离基线最多的几项，每项列最近、贡献最大的几个原因，
// 带人话（「下午被冷落了两次」「连着三晚睡得晚，同样的事更往心里去」），也带数字（给控制台逐笔看「这次为什么涨了这么多」）。
// 纯函数：不读写文件。lv2 的水平本来就只由原因算出来（基线 + Σ 贡献），所以这里列的原因加起来就是偏移，不会有「说不清的那一截」。
//
// 文本的规矩（照 hormones.js 文件头和方案 1.1 / 3.1）：
// - 负面的事不点名老大 / 姐妹（「被冷落了两次」，不说「被老大冷落」）；群里的说「群里」；好事可以说是谁；
// - 睡眠只说「睡得晚 / 没睡够 / 欠了点觉」，不说是谁叫醒的；
// - 没有任何跟钱 / 花费有关的字。

import { LV2, PATHWAYS, lv2Breakdown, lv2Cfg, onsetHour, sleepNeedH, varsOf } from './hormones-lv2.js';
import { peerSlotsOf, slotOfLongKey } from './hormones.js';

const MIN = 60e3;
const HOUR = 60 * MIN;
const DAY = 24 * HOUR;
const r3 = (x) => Math.round(x * 1000) / 1000;

export const LABEL = Object.freeze({
  sleepPressure: '睡眠压力', longingOwner: '想老大', longingSister: '想{sister}', longingFish: '想{fish}', longingSanmei: '想{sanmei}', curiositySlow: '闲得想找新鲜的', curiosityImpulse: '好奇',
  stress: '压力', satisfaction: '满足', alert: '警觉', boredom: '无聊', createUrge: '创作冲动', pride: '成就感', grievance: '委屈', security: '被在乎',
});

const FACTOR = Object.freeze({
  strength: '强度', source: '谁的事', sense: '敏感度', habit: '适应', persona: '性格', sleepDebt: '缺觉', buffer: '缓冲', stressDamp: '压力压着', sat: '饱和',
  liking: '她的喜好', familiar: '见得多了', // 2026-11-06 五感（喜好 ×2^p：喜欢的正面感受放大，嫌的负面感受放大）
});

const CN = ['零', '一', '两', '三', '四', '五', '六', '七', '八', '九', '十'];

/** 小的整数说成汉字（两次、三晚）。 */
export const cn = (n) => (Number.isInteger(n) && n >= 0 && n <= 10 ? CN[n] : String(n));

const localDay = (ms, off) => Math.floor((ms + off * MIN) / DAY);
const localHour = (ms, off) => ((((ms + off * MIN) % DAY) + DAY) % DAY) / HOUR;

function dayPart(h) {
  if (h < 5) return '凌晨';
  if (h < 8) return '早上';
  if (h < 11) return '上午';
  if (h < 13) return '中午';
  if (h < 17) return '下午';
  if (h < 19) return '傍晚';

  return '晚上';
}

/** 「刚才 / 下午 / 昨天晚上 / 前天 / 前几天」。 */
export function whenText(at, now, off = LV2.utcOffsetMin) {
  if (now - at < 20 * MIN) return '刚才';

  const d = localDay(now, off) - localDay(at, off);

  if (d <= 0) return dayPart(localHour(at, off));
  if (d === 1) return `昨天${dayPart(localHour(at, off))}`;
  if (d === 2) return '前天';

  return '前几天';
}

/** 一段时长的说法：40 分钟、三个多小时、两天。 */
export function durText(ms) {
  const m = Math.max(0, Math.round(ms / MIN));

  if (m < 60) return `${m} 分钟`;

  if (m < 24 * 60) return `${cn(Math.floor(m / 60))}个多小时`;

  return `${cn(Math.floor(m / 1440))}天`;
}

// 2026-12-16 想念按人拆开：who 是格名（sister 原来那一格 / fish 白珑的二姐 / sanmei 姐姐们的三妹）；peerNames 给了就按它叫
const SLOT_DEFAULT = Object.freeze({ fish: '二姐', sanmei: '三妹' });
const nameOf = (who, persona, sisterName, peerNames) => {
  if (who === 'owner') return '老大';
  if (who === 'sister') return peerNames?.sister || sisterName || (persona === 'sister' ? '妹妹' : persona === 'sanmei' ? '大姐' : '姐姐');
  if (who === 'fish' || who === 'sanmei') return peerNames?.[who] || SLOT_DEFAULT[who];
  if (who === 'group') return '群友';

  return '';
};

/** 变量的名字（想念那几格换成那一位的叫法）。ctx：{ persona, sisterName, peerNames }。 */
const labelOf = (v, ctx) => (LABEL[v] || v).replace(/\{(sister|fish|sanmei)\}/, (_, k) => nameOf(k, ctx.persona, ctx.sisterName, ctx.peerNames));

/** 一组同类的事（同一条通路、同一段时间）的人话。负面的不点名家里人。 */
function pulseText(path, n, who, ctx) {
  if (path === 'seed') return '接上新模型时从老模型带过来的底子';

  const p = PATHWAYS[path];

  if (!p) return path;

  const negative = p.cls === 'social-' || p.cls === 'threat';
  const name = negative ? '' : nameOf(who, ctx.persona, ctx.sisterName, ctx.peerNames) || '人';
  const tpl = n > 1 ? p.sayN : p.say;
  const s = tpl.replace('{n}', cn(n)).replace('{who}', name);

  return negative && who === 'group' ? `群里${s}` : s;
}

function tonicText(c, now, ctx) {
  const endAt = c.ended || now;
  const dur = durText(endAt - c.from);
  const isPeer = c.var !== 'longingOwner' && peerSlotsOf(ctx.persona).some((s) => s.longKey === c.var);
  const sister = nameOf(isPeer ? slotOfLongKey(c.var, ctx.persona) : 'sister', ctx.persona, ctx.sisterName, ctx.peerNames);

  if (isPeer) return c.ended ? `之前${dur}没跟${sister}说上话攒的想念，还没落完` : `${dur}没跟${sister}说上话`; // 家里每一格（2026-12-16 按人拆开）

  switch (c.var) {
    case 'longingOwner': { return c.ended ? `之前${dur}没说上话攒的想念，还没落完` : `${dur}没跟老大说上话`;
    }

    case 'boredom': { return c.ended ? '醒着时攒的闲劲，睡着后在退' : `醒着闲了${dur}`;
    }

    case 'curiositySlow': { return c.ended ? '醒着时攒的「想找点新鲜的」，在退' : `闲了${dur}想找点新鲜的`;
    }

    case 'sleepPressure': { return c.ended ? '睡下了，困在退' : `醒了${dur}`;
    }

    default: { return `${dur}攒下的`;
    }
  }
}

const WEATHER_TEXT = { rain: '下雨天', gloom: '阴天', cold: '天冷', hot: '天热', clear: '天晴' };

function shiftText(c, state) {
  if (c.path === 'neglect') return c.target < 0 ? '发出去的话还没等到回音' : '之前等回音等得久，还没缓过来';

  if (c.path === 'weather') {
    const w = WEATHER_TEXT[state.weather] || '天气';

    return c.target >= 0 ? `${w}，心里敞亮点` : `${w}，心里有点闷`;
  }

  if (c.path === 'mood') {
    if (c.var === 'stress') return '心情本来就有点低落';
    if (c.var === 'satisfaction') return '心情本来就不错';
    if (c.var === 'createUrge') return '心里有起伏，想写点什么';
  }

  return c.path;
}

/**
 * 最近几晚的睡眠用人话说（不带钟点数字，不说是谁叫醒的）：「连着三晚睡得晚」「昨晚没睡够」「最近欠了点觉」，都不是返回 ''。
 * 「平时几点睡」用更早的记录算（最近三晚之外的中位数），不够就当 0:30。
 */
export function sleepPhrase(state, now = state.t, cfg) {
  const L = lv2Cfg(cfg);
  const S = L.sleep;
  const log = (state.sleep?.log || []).filter((e) => {
    const h = (e.wake - e.sleep) / HOUR;

    return h >= S.mainMinH && h <= S.mainMaxH && now - e.wake <= S.learnDays * DAY;
  }).sort((a, b) => a.wake - b.wake);

  if (log.length === 0) return (state.sleep?.debtH || 0) >= 0.5 ? '最近欠了点觉' : '';

  const older = log.slice(0, -3).map((e) => onsetHour(e.sleep, L.utcOffsetMin)).sort((a, b) => a - b);
  const usual = older.length >= S.minNights ? older[Math.floor(older.length / 2)] : S.defaultOnsetH;
  const need = sleepNeedH(log, now, L);
  const streak = (pred) => {
    let k = 0;

    for (let i = log.length - 1; i >= 0 && pred(log[i]); i -= 1) k += 1;

    return k;
  };

  const lastNight = now - log.at(-1).wake < 20 * HOUR;
  const late = lastNight ? streak((e) => onsetHour(e.sleep, L.utcOffsetMin) >= usual + S.lateByH) : 0;
  const short = lastNight ? streak((e) => (e.wake - e.sleep) / HOUR < need - S.shortByH) : 0;

  if (late >= 2) return `连着${cn(late)}晚睡得晚`;
  if (short >= 2) return `连着${cn(short)}晚没睡够`;
  if (late === 1) return '昨晚睡得晚';
  if (short === 1) return '昨晚没睡够';

  return (state.sleep?.debtH || 0) >= 0.5 ? '最近欠了点觉' : '';
}

/** 一个原因的人话（单条，不合并）。 */
function causeText(c, now, state, ctx) {
  if (c.type === 'tonic') return tonicText(c, now, ctx);
  if (c.type === 'shift') return shiftText(c, state);

  return `${whenText(c.at, now, ctx.off)}${pulseText(c.path, 1, c.who, ctx)}`;
}

/** 参与贡献的那几笔里，调节因子按贡献加权的平均（记录滚出去了的就不算）。 */
function avgFactor(items, recById, key) {
  let s = 0;
  let w = 0;

  for (const { cause, contrib } of items) {
    const f = recById.get(cause.rec)?.f?.[key];

    if (!Number.isFinite(f)) continue;

    s += f * Math.abs(contrib);
    w += Math.abs(contrib);
  }

  return w > 0 ? s / w : null;
}

/** 这一项为什么比平时更大 / 更小：缺觉放大、被缓冲、来多了反应淡、已经很高涨得慢。 */
function amplifiers(v, dir, pulses, recById, state, now, ctx) {
  const out = [];
  const debt = avgFactor(pulses, recById, 'sleepDebt');

  if (debt !== null && debt >= 1.05) {
    const sp = sleepPhrase(state, now, ctx.L) || '最近欠了点觉';
    out.push(v === 'satisfaction' && dir > 0 ? `${sp}，好事也更上头` : `${sp}，同样的事更往心里去`);
  }

  const buf = avgFactor(pulses, recById, 'buffer');

  if (buf !== null && buf <= 0.95) {
    const from = pulses.map((x) => recById.get(x.cause.rec)?.info?.warmFrom).find(Boolean);
    const warm = Math.max(0, ...pulses.map((x) => recById.get(x.cause.rec)?.info?.warmth ?? 0));
    out.push(warm >= 0.1 && from ? `刚跟${nameOf(from, ctx.persona, ctx.sisterName, ctx.peerNames)}待过，没那么往心里去` : '心里踏实，没那么往心里去');
  }

  const hab = avgFactor(pulses, recById, 'habit');

  if (hab !== null && hab <= 0.8) out.push('同样的事来多了，反应淡了');

  const sat = avgFactor(pulses, recById, 'sat');

  if (sat !== null && dir > 0 && sat <= 0.6) out.push('已经挺高了，再涨涨得慢');

  return out;
}

/**
 * 「现在为什么是这样」。返回：
 * { at, persona, vars: [{ var, label, level, base, offset, causes: [{ text, contrib, n, path, kind, who, at }], amplifiers, line }],
 *   lines: [人话], sleep: { debtH, needH, phrase }, recent: [最近几笔的明细] }
 * opts：top（每项列几个原因，默认 3）、minOffset（偏离多少才列，默认 0.03）、maxVars（最多列几项，默认 6）、recent（明细几笔，默认 12）、sisterName、
 * peerNames（2026-12-16 { 格: 叫法 }，家里每一格各叫各的）。
 */
export function explainState(state, now = state?.t, { top = 3, minOffset = 0.03, maxVars = 6, recent = 12, sisterName, peerNames, cfg } = {}) {
  const L = lv2Cfg(cfg);
  const ctx = { persona: state.persona, sisterName, peerNames, off: L.utcOffsetMin, L };
  const recById = new Map((state.records || []).map((r) => [r.id, r]));
  const vars = [];

  for (const v of varsOf(state.persona)) {
    const b = lv2Breakdown(state, v, now, L);
    const offset = b.raw - b.base;

    if (Math.abs(offset) < minOffset) continue;

    // 同一条通路、同一段时间、同一个人的几件事并成一句（「下午被冷落了两次」）
    const groups = new Map();

    for (const x of b.parts) {
      const c = x.cause;
      const key = c.type === 'pulse' ? `${c.path}|${whenText(c.at, now, ctx.off)}|${c.who || ''}` : `${c.type}|${c.id}`;
      const g = groups.get(key) || { key, cause: c, n: 0, contrib: 0, at: 0, items: [] };
      g.n += 1;
      g.contrib += x.contrib;
      g.at = Math.max(g.at, c.at || c.from || 0);
      g.items.push(x);
      groups.set(key, g);
    }

    const dir = Math.sign(offset);
    const list = [...groups.values()]
      .filter((g) => Math.abs(g.contrib) >= 0.005)
      .sort((a, b2) => Math.abs(b2.contrib) - Math.abs(a.contrib) || b2.at - a.at)
      .slice(0, top)
      .map((g) => ({
        text: g.cause.type === 'pulse' ? `${whenText(g.cause.at, now, ctx.off)}${pulseText(g.cause.path, g.n, g.cause.who, ctx)}` : causeText(g.cause, now, state, ctx),
        contrib: r3(g.contrib), n: g.n, path: g.cause.path, kind: g.cause.type, ...(g.cause.who ? { who: g.cause.who } : {}), at: g.at,
      }));
    const pulses = b.parts.filter((x) => x.cause.type === 'pulse' && Math.sign(x.contrib) === dir);
    const amps = amplifiers(v, dir, pulses, recById, state, now, ctx);
    const label = labelOf(v, ctx);
    // 往同一个方向推的放前面；往回拉的（比如委屈偏高时被夸了一下）单说「往回拉了一点」
    const same = list.filter((x) => Math.sign(x.contrib) === dir).map((x) => x.text);
    const back = list.filter((x) => Math.sign(x.contrib) !== dir).map((x) => x.text);
    const parts = [same.join('、'), back.length > 0 ? `${back.join('、')}，往回拉了一点` : '', ...amps].filter(Boolean);
    const line = `${label}${dir > 0 ? '偏高' : '偏低'}：${parts.join('；')}`;
    vars.push({ var: v, label, level: r3(Math.min(1, Math.max(0, b.raw))), base: r3(b.base), offset: r3(offset), causes: list, amplifiers: amps, line });
  }

  vars.sort((a, b) => Math.abs(b.offset) - Math.abs(a.offset));
  const shown = vars.slice(0, maxVars);
  const recs = (state.records || []).slice(-recent).reverse().map((r) => recordView(r, now, state, ctx));

  return {
    at: now, persona: state.persona, vars: shown, lines: shown.map((x) => x.line),
    sleep: { debtH: r3(state.sleep?.debtH || 0), needH: r3(sleepNeedH(state.sleep?.log || [], now, L)), phrase: sleepPhrase(state, now, L) },
    recent: recs,
  };
}

/** 一条原因记录给控制台看的样子：哪件事、哪条通路、各调节因子、变化前后、预计什么时候退回去。 */
export function recordView(r, now, state, { persona = state?.persona, sisterName, peerNames, off = LV2.utcOffsetMin } = {}) {
  const ctx = { persona, sisterName, peerNames, off };
  const sister = nameOf(r.who && r.who !== 'owner' && r.who !== 'group' ? r.who : 'sister', persona, sisterName, peerNames); // 2026-12-16 这一段是跟哪一位
  let text;

  switch (r.kind) {
  case 'pulse':
  case 'seed': {
  text = r.note || pulseText(r.path, 1, r.who, ctx); // 2026-11-06 五感的那几笔带着自己的一句（哪一感、什么、她说了什么、两层各多少）
  break;
  }

  case 'tonic': {
  text = `开始攒：${labelOf(r.var, ctx)}`;
  break;
  }

  case 'tonic-end': {
  text = `这一段结束（${{ msg_from_owner: '跟老大说上话', msg_from_sister: `跟${sister}说上话`, sleep: '睡下了' }[r.ev] || r.ev}），攒的在退`;
  break;
  }

  case 'split': { // 2026-12-16 想念按人拆开时补上的那一格
  text = `${labelOf(r.var, ctx)}：${r.note || '想念按人拆开'}`;
  break;
  }

  case 'shift': {
  text = shiftText({ path: r.path, var: r.var, target: r.target }, state || {});
  break;
  }

  case 'sleep': {
  text = `这一觉睡了约 ${Math.round(r.sleptH * 10) / 10} 小时（平时约 ${Math.round(r.needH * 10) / 10}），欠的觉 ${Math.round(r.before * 10) / 10} → ${Math.round(r.after * 10) / 10} 小时`;
  break;
  }

  default: { text = r.path;
  }
  }

  const factors = Object.entries(r.f || {}).filter(([, x]) => Math.abs(x - 1) >= 0.005).map(([k, x]) => `${FACTOR[k] || k} ×${Math.round(x * 100) / 100}`);

  return {
    id: r.id, at: r.at, when: whenText(r.at, now, off), kind: r.kind, ev: r.ev, path: r.path, var: r.var,
    label: r.var === 'sleepDebt' ? '欠的觉' : labelOf(r.var, ctx), text, raw: r.raw, amp: r.amp, before: r.before, after: r.after,
    factors, ...(r.backAt ? { backAt: r.backAt } : {}), ...(r.peakAt ? { peakAt: r.peakAt } : {}),
  };
}
