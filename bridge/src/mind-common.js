// 「关系和心智」几个器官（亲近 bonds / 传染 contagion / 走神 wander / 熟练 practice）共用的小工具。
//
// 2026-10-30 老大批准（妈妈派的帮手做）：这一批只做影子——只算、只记录，不改变她们的任何行为，不调模型，不花钱。
// 这里全是纯函数，不读写文件（读写在 mind-shadow.js）。
//
// 隐私：给控制台和日志的东西都过 maskDigits（五位以上的数字抹成「…」，QQ 号、群号不出去）；
// 体感句再过一道 stripDigits（一个数字都不留，跟激素的感受句同一个规矩）。
//
// 神经通路图的数据格式（各模块导出 NODES / EDGES，以后由 src/nerves.js 注册，见 validateWiring）：
//   NODE = { id, name, area, kind, module }
//     id：英文小写（同一个脑区在不同模块里用同一个 id，比如 amygdala，注册时合并）；
//     kind：'region' 脑区 | 'nucleus' 核团 | 'modulator' 神经调质（走广播）| 'organ' 器官 | 'sense' 感觉入口
//   EDGE = { id, from, to, path, signal, delayMs, sign, weight, mode, module }
//     path：人话的通路名（「下丘脑 → 伏隔核」）；signal：这条线上传的是什么；
//     delayMs：大约多久到（毫秒，快路几十～几百，调质广播几秒）；sign：'excite' 兴奋 | 'inhibit' 抑制；
//     weight：0～1 的强弱；mode：'point' 点对点 | 'broadcast' 广播（调质）。

const DIGITS_RE = /[0-9０-９]/g;

export const clamp01 = (x) => Math.min(1, Math.max(0, Number.isFinite(+x) ? +x : 0));
export const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(+x) ? +x : lo));
export const r3 = (x) => Math.round((Number(x) || 0) * 1000) / 1000;
export const r2 = (x) => Math.round((Number(x) || 0) * 100) / 100;
export const MIN = 60e3;
export const HOUR = 3600e3;
export const DAY = 24 * HOUR;

/** 过了 dtMs，按半衰期 halfLifeMs 往 target 回落一段。 */
export function relaxTo(value, target, dtMs, halfLifeMs) {
  if (!(dtMs > 0) || !(halfLifeMs > 0)) return value;

  return target + (value - target) * 0.5 ** (dtMs / halfLifeMs);
}

/** 五位以上的数字（QQ 号、群号）抹成「…」。时间戳不该进到要给人看的字符串里，进了也一起抹。 */
export function maskDigits(text) {
  return String(text ?? '').replaceAll(/[0-9０-９]{5,}/g, '…');
}

/** 一个数字都不留（体感句用）。 */
export function stripDigits(text) {
  return String(text ?? '').replaceAll(DIGITS_RE, '').replaceAll(/\s{2,}/g, ' ').trim();
}

/** 字符串里有没有数字（测试和体感句的自检用）。 */
export const hasDigit = (text) => /[0-9０-９]/.test(String(text ?? ''));

/** 短的指纹（拿来当键，不可读）。只用 a～p 十六个字母，不含数字——这样指纹本身不会被当成号码抹掉，也不会被误认成号码。 */
export function hashKey(text) {
  let h1 = 0x81_1c_9d_c5;
  let h2 = 7;

  for (const ch of String(text ?? '')) {
    const c = ch.codePointAt(0);
    h1 = Math.imul(h1 ^ c, 16_777_619) >>> 0;
    h2 = (Math.imul(h2, 31) + c) >>> 0;
  }

  const hex = `${h1.toString(16).padStart(8, '0')}${h2.toString(16).padStart(8, '0')}`;

  return hex.replaceAll(/[0-9a-f]/g, (d) => 'abcdefghijklmnop'[Number.parseInt(d, 16)]);
}

/**
 * 显示名清理：去掉换行、星号、首尾空白；整个是数字（聊天记录没名字时会用 QQ 号）就换成 fallback；
 * 里面夹的长数字抹掉。返回 { name, numeric }。
 */
export function displayName(raw, fallback = '一位没留名字的') {
  const s = String(raw ?? '').replaceAll(/[\r\n\t*]/g, '').trim();

  if (!s) return { name: fallback, numeric: false };
  if (/^[0-9０-９\s]+$/.test(s)) return { name: fallback, numeric: true };

  return { name: maskDigits(s).slice(0, 30), numeric: false };
}

/** 体感句里怎么叫这个人：去掉所有数字；去完是空的就叫 fallback。 */
export function feltName(name, fallback = '一位群友') {
  const s = stripDigits(name).replaceAll('…', '').trim();

  return s || fallback;
}

/** 可复现的随机数（xorshift32），state() 存盘、下次接着抽。 */
export function makeRng(seed = 1) {
  let s = (Number(seed) >>> 0) || 0x9e_37_79_b9;
  const next = () => {
    s ^= s << 13; s >>>= 0;
    s ^= s >>> 17;
    s ^= s << 5; s >>>= 0;

    return s / 4_294_967_296;
  };

  return { next, state: () => s };
}

/** 按权重抽一个下标（权重全 0 返回 -1）。 */
export function pickWeighted(weights, rnd) {
  const total = weights.reduce((a, w) => a + (Math.max(w, 0)), 0);

  if (!(total > 0)) return -1;

  let x = rnd() * total;

  for (const [i, weight] of weights.entries()) {
    const w = Math.max(weight, 0);

    if (x < w) return i;

    x -= w;
  }

  return weights.length - 1;
}

/** 真实毫秒 → 北京时间 { day, hm, text: 'MM-DD HH:mm' }（用 UTC 函数，跟本机时区无关）。 */
export function bjOf(realMs) {
  if (!Number.isFinite(+realMs) || +realMs <= 0) return { day: '', hm: '', text: '' };

  const iso = new Date(+realMs + 8 * HOUR).toISOString();

  return { day: iso.slice(0, 10), hm: iso.slice(11, 16), text: `${iso.slice(5, 10)} ${iso.slice(11, 16)}` };
}

/** 北京日期（YYYY-MM-DD）+ 钟点（HH:mm）→ 真实毫秒。认不出返回 NaN。 */
export function realMsOfBj(day, hm) {
  const d = String(day ?? '').match(/^(\d{4})-(\d{2})-(\d{2})$/);
  const t = String(hm ?? '').match(/^(\d{1,2}):(\d{2})$/);

  if (!d || !t) return Number.NaN;

  return Date.UTC(+d[1], +d[2] - 1, +d[3], +t[1], +t[2]) - 8 * HOUR;
}

/** 关键词命中个数（前一个字是「不 / 没 / 别 / 非」当否定，不算；跟 hormones.js 的 countHits 同一个口径）。 */
export function countHits(s, words) {
  let n = 0;

  for (const w of words) {
    let from = 0;

    for (;;) {
      const i = s.indexOf(w, from);

      if (i === -1) break;

      if (!(i > 0 && '不没别非'.includes(s[i - 1]))) { n += 1; break; }

      from = i + w.length;
    }
  }

  return n;
}

/** 对象深拷贝（状态都是纯 JSON）。 */
export const clone = (o) => JSON.parse(JSON.stringify(o));

const NODE_KINDS = new Set(['region', 'nucleus', 'modulator', 'organ', 'sense']);

/**
 * 检查一份 NODES / EDGES 是不是合格式：节点 id 唯一、字段齐；边的两头都在节点里（或在 externalIds 里——
 * 别的模块的节点）、延迟是正数、sign 是 excite / inhibit、权重 0～1、mode 是 point / broadcast。
 * 返回问题列表（空 = 合格）。
 */
export function validateWiring(nodes, edges, externalIds = []) {
  const problems = [];
  const ids = new Set();

  for (const n of Array.isArray(nodes) ? nodes : []) {
    if (!n || typeof n.id !== 'string' || !/^[a-z][a-z0-9_]*$/.test(n.id)) problems.push(`节点 id 不对：${n?.id}`);
    if (ids.has(n?.id)) problems.push(`节点 id 重复：${n.id}`);

    ids.add(n?.id);

    if (!n?.name || !n?.area) problems.push(`节点缺名字或部位：${n?.id}`);
    if (!NODE_KINDS.has(n?.kind)) problems.push(`节点 kind 不对：${n?.id} ${n?.kind}`);
    if (!n?.module) problems.push(`节点缺 module：${n?.id}`);
  }

  const known = new Set([...ids, ...externalIds]);
  const edgeIds = new Set();

  for (const e of Array.isArray(edges) ? edges : []) {
    if (!e?.id || edgeIds.has(e.id)) problems.push(`边 id 缺或重复：${e?.id}`);

    edgeIds.add(e?.id);

    if (!known.has(e?.from) || !known.has(e?.to)) problems.push(`边的两头不在节点里：${e?.id}`);
    if (!(Number.isFinite(e?.delayMs) && e.delayMs > 0)) problems.push(`延迟不对：${e?.id}`);
    if (e?.sign !== 'excite' && e?.sign !== 'inhibit') problems.push(`兴奋 / 抑制不对：${e?.id}`);
    if (!(Number.isFinite(e?.weight) && e.weight >= 0 && e.weight <= 1)) problems.push(`权重不对：${e?.id}`);
    if (e?.mode !== 'point' && e?.mode !== 'broadcast') problems.push(`mode 不对：${e?.id}`);
    if (!e?.path || !e?.signal) problems.push(`缺通路名或信号：${e?.id}`);
  }

  return problems;
}

/** 造一条边（id = 模块:起点>终点）。 */
export function edge(module, from, to, { path, signal, delayMs, sign = 'excite', weight = 0.5, mode = 'point' }) {
  return Object.freeze({ id: `${module}:${from}>${to}`, from, to, path, signal, delayMs, sign, weight, mode, module });
}

/**
 * 聊天记录里的「[引用 某人：原话]」：拆成被引用的人和正文（引用里套着 [图片] 这类也认得）。
 * 返回 { quoted: '某人' | '', body }。判断好坏只看正文，免得把别人的原话算到这个人头上。
 */
export function splitQuote(text) {
  const s = String(text ?? '');

  if (!s.startsWith('[引用 ')) return { quoted: '', body: s };

  let depth = 0;

  for (let i = 0; i < s.length; i += 1) {
    if (s[i] === '[') depth += 1;
    else if (s[i] === ']') {
      depth -= 1;

      if (depth === 0) {
        const head = s.slice(4, i);
        const m = head.match(/^([^：:]{1,40})[：:]/);

        return { quoted: m ? m[1].trim() : '', body: s.slice(i + 1) };
      }
    }
  }

  return { quoted: '', body: s };
}
