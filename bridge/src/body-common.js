// 身体层公用的小工具（2026-10-30 老大批准、妈妈派的帮手写：脑电波 / 心率 / 长期负荷 / 精力 / 生病 五个器官共用）。
//
// 只有纯函数：不读写文件、不碰网络、不调模型。五个器官都照 hormones.js 的写法——
// 状态是一个普通对象，step 返回新状态、不改传进来的；性格参数是一张「倍数表」（gain / halfLife / …，没写的项当 1）。
//
// 身体层的事件口径（body-shadow.js 从激素日志、工具日志、健康记录里翻出来，测试里直接喂）：
//   { type, from?: 'owner'|'sister'|'group', n?: 次数, strength?: 0～1, kind?: 写了什么, tokens?: 对话有多长 }
// type 见 BODY_EVENTS。没有任何跟钱 / 花费有关的事件（花费不进身体，跟激素一样）。

/** 身体层认得的事件类型。 */
export const BODY_EVENTS = Object.freeze({
  SLEEP: 'sleep', // 睡下了
  WAKE: 'wake', // 醒了
  MSG: 'msg', // 收到一条消息：{ from }（群里的用 group_burst 计条数，不逐条记）
  GROUP_BURST: 'group_burst', // 这一分钟群里来了几条：{ n }
  MENTIONED: 'mentioned', // 被 @、被叫名字
  SENT: 'sent', // 她发出去一条：{ to }
  PRAISED: 'praised', // 被夸：{ from }
  SCOLDED: 'scolded', // 被凶 / 有人冲她：{ from }
  HUSHED: 'hushed', // 被说别吵
  COLD: 'cold', // 被冷落 / 敷衍：{ from }
  COMFORTED: 'comforted', // 被安慰 / 道歉：{ from }
  COQUETTE: 'coquette', // 被撒娇（主要是妹妹对姐姐）：{ from }
  MISUNDERSTOOD: 'misunderstood',
  INTERRUPTED: 'interrupted',
  TOPIC: 'topic', // 聊到她的兴趣
  NOVELTY: 'novelty', // 看到新东西
  EXPLORED: 'explored', // 去逛过了
  CREATED: 'created', // 写了东西：{ kind: tidbit|diary|novel|work }
  POSTED: 'posted',
  TOOL_CALL: 'tool_call', // 用了工具：{ n, name? }
  TURN: 'turn', // 想了一步（模型的一步 / 一轮）：{ n?, tokens? }
  SCORE_READ: 'score_read', // 读谱 / 听歌（很费脑子）
  TOOL_FAIL: 'tool_fail', // 工具出错：{ n }
  SEND_FAIL: 'send_fail', // 消息发不出去
  MODEL_ERROR: 'model_error', // 脑子那边（模型）报错
  NET_DOWN: 'net_down', // 网断了 / QQ 连不上
  NET_UP: 'net_up', // 连回来了
  NET_GLITCH: 'net_glitch', // 网抖了一下
  CONTEXT: 'context', // 眼前这段对话有多长：{ tokens }
});

export const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
export const clampTo = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
export const num = (x, d = 0) => (x !== null && x !== '' && Number.isFinite(+x) ? +x : d);
export const r3 = (x) => Math.round(num(x) * 1000) / 1000;
export const r1 = (x) => Math.round(num(x) * 10) / 10;
export const lerp = (a, b, t) => a + (b - a) * clamp01(t);
export const smooth = (x) => { const t = clamp01(x);

 return t * t * (3 - 2 * t); };

/** 按半衰期往目标回落：dtMin 分钟后离目标的距离剩 0.5^(dt/半衰期)。 */
export function relax(x, target, dtMin, halfLifeMin) {
  if (!(halfLifeMin > 0) || !(dtMin > 0)) return x;

  return target + (x - target) * 0.5 ** (dtMin / halfLifeMin);
}

/** 饱和叠加：x 在 0～1 之间，再来一下 a，越接近 1 涨得越少。a 可以是负的（往下拉）。 */
export function bump(x, a) {
  if (a >= 0) return 1 - (1 - clamp01(x)) * (1 - clamp01(a));

  return clamp01(x) * (1 - clamp01(-a));
}

/**
 * 性格倍数表的读法（跟 hormones.js 的 personaOf 一样）：表里有这一项用它，没有用 all，再没有就是 1。
 * table：比如 PERSONAS.fish.gain；返回 (k) => 倍数。
 */
export function picker(table) {
  return (k) => {
    const v = table?.[k];

    if (Number.isFinite(v)) return v;

    return Number.isFinite(table?.all) ? table.all : 1;
  };
}

/** 按名字取性格（认不得的当 default）。 */
export function personaName(personas, name) {
  return typeof name === 'string' && personas[name] ? name : 'default';
}

/** 带滞后的开关：开着时降到 off 以下才关，关着时超过 on 才开。 */
export function hysteresis(wasOn, value, on, off) {
  return wasOn ? value >= off : value >= on;
}

/** 体感句里不许有数字（阿拉伯数字、全角数字、百分号）。 */
export const DIGIT_RE = /[0-9０-９%％]/;

/** 一组事件里某类的次数（带 n 的按 n 算）。 */
export function countOf(events, type) {
  let n = 0;

  for (const e of events || []) if (e && e.type === type) n += Number.isFinite(+e.n) && +e.n > 0 ? +e.n : 1;

  return n;
}

// ── 神经通路图的数据表格式（给 src/nerves.js 注册用）──────────────────────────
//
// 每个器官模块导出 NODES / EDGES（以及可选的 MODULATES，走激素那层广播）：
//   NODE    { id, name, part, kind, module }
//           id 全小写英文，跨模块同一个部位用同一个 id（比如 amygdala、hypothalamus、brainstem），注册时按 id 去重；
//           kind ∈ NODE_KINDS；part 是对应的人体部位（中文），module 是哪个器官模块。
//   EDGE    { from, to, delayMs, sign, weight, signal, note }
//           sign ∈ 'excite' | 'inhibit'；weight 0～1；delayMs 是这条通路的快慢（毫秒，≥0）；signal 是传的是什么。
//   MODULATE{ from, channel, sign, weight, note }  ——不点对点，往广播层（皮质醇、去甲肾上腺素、炎症因子……）里推。

export const NODE_KINDS = Object.freeze(['region', 'nucleus', 'organ', 'gland', 'nerve', 'immune', 'clock']);

/** 检查一份 NODES / EDGES / MODULATES 的格式。返回问题列表（空 = 没问题）。knownIds：别的模块已经有的节点 id（通路可以连过去）。 */
export function checkGraph({ NODES = [], EDGES = [], MODULATES = [] } = {}, knownIds = []) {
  const bad = [];
  const ids = new Set(knownIds);

  for (const n of NODES) {
    if (!n || typeof n.id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(n.id)) bad.push(`节点 id 不对：${JSON.stringify(n?.id)}`);
    if (!n?.name || !n?.part || !n?.module) bad.push(`节点 ${n?.id} 缺 name / part / module`);
    if (!NODE_KINDS.includes(n?.kind)) bad.push(`节点 ${n?.id} 的 kind 不对：${n?.kind}`);

    ids.add(n?.id);
  }

  for (const e of EDGES) {
    const tag = `${e?.from}→${e?.to}`;

    if (!ids.has(e?.from) || !ids.has(e?.to)) bad.push(`通路 ${tag} 连到不存在的节点`);
    if (!['excite', 'inhibit'].includes(e?.sign)) bad.push(`通路 ${tag} 的 sign 不对`);
    if (!(Number.isFinite(e?.weight) && e.weight >= 0 && e.weight <= 1)) bad.push(`通路 ${tag} 的 weight 不在 0～1`);
    if (!(Number.isFinite(e?.delayMs) && e.delayMs >= 0)) bad.push(`通路 ${tag} 的 delayMs 不对`);
    if (!e?.signal) bad.push(`通路 ${tag} 缺 signal`);
  }

  for (const m of MODULATES) {
    if (!ids.has(m?.from)) bad.push(`广播 ${m?.from}→${m?.channel} 的来源不存在`);
    if (!m?.channel || !['excite', 'inhibit'].includes(m?.sign) || !(m?.weight >= 0 && m?.weight <= 1)) bad.push(`广播 ${m?.from}→${m?.channel} 格式不对`);
  }

  return bad;
}
