// 2026-11-05 插话发前看一眼（姐妹俩同一套，妹妹 src/bridge.js preSendHoldV2，姐姐 sister/sister.mjs 投递那段 + sister/qq-mcp.mjs qq_send / qq_send_voice）。
// 只在群里（含小房子）：她想好一句要发，从她开始想到现在群里又来了别人的话，且明显跟她要说的有关 → 这一次先不发，把那几条给她看，照发 / 改 / 不发她自己定。
// 这里只判「要不要给她看」和拼事实，不判她该不该说。没有新消息、或只是一两句不相干的短话（「哈哈」）就直接发，不多花一轮。

/** 两句话的相似度（按相邻两个字的组合比，0~1）。 */
export function similarity(a, b) {
  const grams = (s) => {
    const t = [...String(s ?? '').replace(/[\s\p{P}\p{S}]/gu, '')];
    const out = new Map();
    for (let i = 0; i + 1 < t.length; i++) { const g = t[i] + t[i + 1]; out.set(g, (out.get(g) || 0) + 1); }
    return out;
  };
  const x = grams(a), y = grams(b);
  let nx = 0, ny = 0, both = 0;
  for (const v of x.values()) nx += v;
  for (const v of y.values()) ny += v;
  if (!nx || !ny) return 0;
  for (const [g, v] of x) both += Math.min(v, y.get(g) || 0);
  return (2 * both) / (nx + ny);
}

const bare = (s) => String(s ?? '').replace(/^\[引用 [^\]]*\]\s*/, '').replace(/\[(?:图片|表情|动画表情)[^\]]*\]/g, '').replace(/\s+/g, '');

/**
 * 新来的几条要不要给她看一眼。
 * fresh：她开始想之后别人说的话，[{ text, sender?, toMe? }]（toMe = @ 她 / 回复她 / 叫她名字）。
 * draft：她要发的几句（文字）。语音拿不到字就传 []。
 * 返回 null = 直接发；否则 { show, reasons }：show 是要给她看的那几条（最多 max 条，取最后几条），reasons 是几句事实。
 */
export function peekBeforeSend(fresh, draft = [], { max = 5, manyAt = 2, sameAt = 0.5, minLen = 6 } = {}) {
  const list = (Array.isArray(fresh) ? fresh : []).filter((m) => m && bare(m.text));
  if (!list.length) return null;
  const lines = (Array.isArray(draft) ? draft : [draft]).map(bare).filter(Boolean);
  const reasons = [];
  const toMe = list.filter((m) => m.toMe);
  if (toMe.length) reasons.push(`${toMe.length} 条在叫你 / 回你`);
  const same = list.filter((m) => lines.some((l) => similarity(bare(m.text), l) >= sameAt));
  if (same.length) reasons.push(`有 ${same.length} 句跟你要说的很像`);
  const meaty = list.filter((m) => [...bare(m.text)].length >= minLen);
  if (!reasons.length && meaty.length < manyAt && list.length < manyAt + 1) return null; // 一两句不相干的短话：直接发
  return { show: list.slice(-max), reasons };
}

/** 给她看的那段话（只给事实，发不发她定）。where：「群里」/「小房子里」。 */
export function peekHint(n, where = '群里', { voice = false } = {}) {
  const unsent = voice ? '这条语音还没发出去' : '这几句还没发出去';
  return `你想好要说的之后，${where}又来了 ${n} 条（见下面）。${unsent}：照发就再发一次，想改就改，不发也行，你自己定。`;
}
