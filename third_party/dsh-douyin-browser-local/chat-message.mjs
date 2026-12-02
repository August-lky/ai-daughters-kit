import { createHash } from 'node:crypto';

// 展示时间和 DOM 选择器会变化；核对真正的消息内容及媒体资源。
export function messageFingerprint(message) {
  const media=message.media?.type==='shared-comment'?null:message.media; // 2026-11-21 commentshare：分享评论补上的 media 不算进指纹（老消息不换号）
  // 本机补丁（2026-11-06，cardid）：分享卡片重新渲染时封面地址会变（封面也可能还没加载出来），算进指纹就被当成一条新消息、换了号，
  // 她手里的号就对不上了。有作者、标题、作品号的卡片不再算封面；什么都没有的才靠封面认。
  // 本机补丁（2026-11-07，cardfiber）：从卡片 React 数据补上的作品号、链接、标题（media.fromData）不算进指纹，
  // 算了所有老卡片都会换号，水位对不上。指纹只看页面上本来就有的。
  const fromData=new Set(media?.fromData??[]);
  const shown=key=>fromData.has(key)?null:media[key];
  const stableCard=media?.type==='shared-work'&&Boolean(shown('videoId')||shown('url')||shown('title')||media.author);
  const value=[message.sender||message.direction,message.kind||'text',message.text||'',media?{
    type:media.type,label:media.label,title:shown('title'),author:media.author,
    videoId:shown('videoId'),url:shown('url'),isPhotoGallery:media.isPhotoGallery,
    resources:stableCard?undefined:media.resources?.map(resource=>({resourceRef:resource.resourceRef,label:resource.label})),
  }:null];
  return createHash('sha256').update(JSON.stringify(value)).digest('hex');
}

// 2026-11-11 移植 1.4.6（watermark）：以下三个函数原样取自上游 chat-message.mjs。
// 用途：发送前/生成回复后核对私信「水位」时，容忍虚拟列表在顶上补载或移除旧历史（只要最新锚点在末尾、重叠部分内容一致、
// 多出来的都是 old-history / known-old-window 且不可回复），不再把「补载旧历史」当成「来了新消息」而放弃回复。
export const messageContent = messages => messages.map(message => ({ id: message.id, fingerprint: messageFingerprint(message) }));
export function messageWatermark(messages, evidence = {}) {
  const source = evidence.dayEvidence ?? evidence;
  return { content: messageContent(messages), chronology: source.chronology ?? 'unknown', latestEndVerified: messages.length > 0 && messages.every(message => message.latestEndVerified === true) && source.latestEndVerified !== false };
}

// 虚拟列表可以补载或移除旧前缀；最新锚点和全部连续重叠内容必须保留。
export function compareMessageWatermark(expected, messages, evidence = {}) {
  const source = evidence.dayEvidence ?? evidence, expectedContent = expected?.content;
  const invalidDirection = message => !['incoming', 'outgoing'].includes(message?.sender || message?.direction) || message?.sender && message?.direction && message.sender !== message.direction;
  const validContent = content => Array.isArray(content) && content.every(item => item && typeof item.id === 'string' && item.id.length > 0 && /^[a-f0-9]{64}$/.test(item.fingerprint ?? '')) && new Set(content.map(item => item.id)).size === content.length;
  if (!validContent(expectedContent) || !Array.isArray(messages) || messages.some(message => !message || typeof message.id !== 'string' || !message.id) || new Set(messages.map(message => message.id)).size !== messages.length) return { matches: false, diagnostic: { invalidWatermark: true } };
  const expectedIds = expectedContent.map(item => item.id), known = new Map(expectedContent.map(item => [item.id, item.fingerprint]));
  const actual = messageContent(messages), anchor = expectedIds.at(-1), anchorIndex = messages.findIndex(item => item.id === anchor);
  const currentLatestEndVerified = messages.length > 0 && messages.every(message => message.latestEndVerified === true) && source.latestEndVerified !== false;
  const diagnostic = { expectedCount: expectedIds.length, currentCount: messages.length, expectedLatestEndVerified: expected.latestEndVerified === true, currentLatestEndVerified, chronology: source.chronology ?? 'unknown', suffixOffset: messages.length <= expectedIds.length ? expectedIds.length - messages.length : null,
    latestAnchorPresent: anchorIndex >= 0, latestAnchorAtEnd: anchorIndex >= 0 && anchorIndex === messages.length - 1, latestAnchorFingerprintMatches: anchorIndex >= 0 && actual[anchorIndex].fingerprint === known.get(anchor), allOverlapContentMatches: actual.filter(item => known.has(item.id)).every(item => item.fingerprint === known.get(item.id)), unknownDirectionCount: messages.filter(invalidDirection).length,
    additionalCount: messages.filter(item => !known.has(item.id)).length, additionalClassifications: Object.fromEntries(['old-history', 'known-old-window', 'new-tail', 'ambiguous-new', 'baseline'].map(kind => [kind, messages.filter(item => !known.has(item.id) && item.arrivalClassification === kind).length])) };
  if (diagnostic.unknownDirectionCount) return { matches: false, diagnostic };
  if (JSON.stringify(actual) === JSON.stringify(expectedContent)) return { matches: true, diagnostic };
  if (!messages.length || expected.chronology !== 'oldest-first' || source.chronology !== 'oldest-first' || expected.latestEndVerified !== true || !currentLatestEndVerified || !diagnostic.latestAnchorAtEnd || !diagnostic.latestAnchorFingerprintMatches || !diagnostic.allOverlapContentMatches) return { matches: false, diagnostic };
  const firstOverlap = messages.findIndex(item => known.has(item.id)), expectedOffset = expectedIds.indexOf(messages[firstOverlap]?.id);
  if (firstOverlap < 0 || expectedOffset < 0) return { matches: false, diagnostic };
  const overlap = actual.slice(firstOverlap), prefix = messages.slice(0, firstOverlap);
  diagnostic.suffixOffset = expectedOffset; diagnostic.additionalPrefixCount = prefix.length;
  const matches = JSON.stringify(overlap) === JSON.stringify(expectedContent.slice(expectedOffset))
    && prefix.every(item => !known.has(item.id) && ['old-history', 'known-old-window'].includes(item.arrivalClassification) && item.eligibleForReply !== true);
  return { matches, diagnostic };
}

