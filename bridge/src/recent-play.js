// 姐姐的「最近在玩什么」（2026-10-30 老大：别偏心，妹妹醒来时有的，姐姐也要有）。
//
// 小鲸鱼那边（bridge.js 的 buildRecentPlayV2）每次唤醒会带一段「过去 24 小时你自己逛到 / 刷到、印象最深的几条」，
// 这样别人问她「刚才在干嘛」，她答得上来。姐姐原来没有这一段，换了会话、睡一觉就忘了自己刚逛过什么。
// 这里是姐姐的版本：读她自己的 逛过的.jsonl（qq_explore 记的）和读谱的记录（state/heard-music.jsonl 里 who=sister 的），
// 挑 24 小时内印象最深的 3 条，每条约 50 字，拼成一小段。纯函数，不读文件，调用方把行传进来。
// 只是给她看看自己刚才玩了什么，怎么聊、聊不聊都她自己定。

const KIND_LABEL = { news: '逛资讯', bili: '刷B站', music: '听歌', anime: '看番剧', wiki: '翻百科', space: '看天文图', write: '自己写的', deep: '精读' };

const clip = (s, n) => { const v = String(s ?? '').replace(/\s+/g, ' ').trim(); const a = [...v]; return a.length > n ? `${a.slice(0, n).join('')}…` : v; };

function hhmm(ms, skewMs) {
  const d = new Date(Number(ms) - Number(skewMs || 0) + 8 * 3600e3);
  return `${String(d.getUTCHours()).padStart(2, '0')}:${String(d.getUTCMinutes()).padStart(2, '0')}`;
}

function mmss(sec) {
  const s = Math.max(0, Math.floor(Number(sec) || 0));
  return `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`;
}

/** 同一个链接记过好几行（点开一行、写感想一行）：合成一条，感想别被空的盖掉。 */
export function mergeExploreRows(rows) {
  const byUrl = new Map();
  for (const r of Array.isArray(rows) ? rows : []) {
    if (!r || typeof r !== 'object') continue;
    const k = r.url || `${r.kind}:${r.title}:${r.at}`;
    const old = byUrl.get(k);
    byUrl.set(k, old ? { ...old, ...r, impression: r.impression || old.impression, liked: r.liked ?? old.liked, at: r.at || old.at } : r);
  }
  return [...byUrl.values()];
}

/**
 * @param {object} o
 * @param {object[]} o.exploreRows  逛过的.jsonl 的行
 * @param {object[]} o.heardRows    heard-music.jsonl 的行（只取 who=sister 的；at 是 ISO 字符串）
 * @param {number} o.now            主机毫秒
 * @param {number} [o.skewMs]       主机时钟快了多少毫秒
 * @param {number} [o.windowMs]
 * @param {number} [o.limit]
 * @param {number} [o.width]
 * @returns {string} 一小段话；没有可说的返回 ''
 */
export function sisterRecentPlay({ exploreRows = [], heardRows = [], now = Date.now(), skewMs = 0, windowMs = 24 * 3600e3, limit = 3, width = 50 } = {}) {
  const since = now - windowMs;
  const heard = (Array.isArray(heardRows) ? heardRows : [])
    .filter((r) => r && r.who === 'sister' && r.title)
    .map((r) => ({ ...r, ms: Date.parse(r.at) }))
    .filter((r) => Number.isFinite(r.ms) && r.ms >= since && r.ms <= now + 3600e3)
    .sort((a, b) => b.ms - a.ms)[0] || null;
  const explore = mergeExploreRows(exploreRows)
    .filter((r) => Number(r.at) >= since && Number(r.at) <= now + 3600e3 && String(r.impression || '').trim())
    .sort((a, b) => (Number(Boolean(b.liked)) - Number(Boolean(a.liked))) || (Number(b.at) - Number(a.at)))
    .slice(0, Math.max(0, limit - (heard ? 1 : 0)));
  const items = [
    ...explore.map((r) => ({ ms: Number(r.at), text: `  [${hhmm(r.at, skewMs)} ${KIND_LABEL[r.kind] || r.source || '外面'}] 《${clip(r.title, 24)}》${clip(r.impression, width)}` })),
    ...(heard ? [{ ms: heard.ms, text: `  [${hhmm(heard.ms, skewMs)} 读谱] 《${clip(heard.title, 24)}》（从 ${mmss(heard.start)} 起听了 ${Math.round(Number(heard.seconds) || 0)} 秒）` }] : [])
  ].sort((a, b) => a.ms - b.ms);
  if (!items.length) return '';
  return `[最近在玩什么：过去 24 小时你自己逛到、读过谱的几条（换了会话、睡醒时会再给你看一次）。别人问起你刚才在干嘛，照这个自然说就行；想翻回细节用 qq_explore_recall。\n${items.map((i) => i.text).join('\n')}\n]\n`;
}
