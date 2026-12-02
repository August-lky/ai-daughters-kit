// 抖音新层：把页面自己的接口返回整理成我们用的样子。字段名按抖音网页版接口（第 0 步实测后核对）。

const str = value => (value === undefined || value === null ? '' : String(value));
const num = value => (Number.isFinite(Number(value)) ? Number(value) : 0);

export function person(user) {
  user = user || {}; // 11-12 姐姐 douyin_next 撞上 author: null（默认参数只管 undefined）
  return { uid: str(user.uid), secUid: str(user.sec_uid), nickname: str(user.nickname).slice(0, 60), ...(user.follow_status === undefined ? {} : { followStatus: num(user.follow_status) }) };
}

export function parseVideo(aweme) {
  aweme = aweme || {}; // 11-12 姐姐 douyin_next 撞上 author: null（默认参数只管 undefined）
  const stats = aweme.statistics || {};
  const play = aweme.video?.play_addr?.url_list || aweme.video?.bit_rate?.[0]?.play_addr?.url_list || [];

  return {
    id: str(aweme.aweme_id),
    desc: str(aweme.desc).slice(0, 2000),
    author: person(aweme.author),
    music: aweme.music ? { title: str(aweme.music.title).slice(0, 100), author: str(aweme.music.author).slice(0, 60) } : null,
    duration: Math.round(num(aweme.video?.duration ?? aweme.duration) / 1000),
    createTime: num(aweme.create_time),
    stats: { likes: num(stats.digg_count), comments: num(stats.comment_count), shares: num(stats.share_count), collects: num(stats.collect_count) },
    liked: Boolean(aweme.user_digged), collected: Boolean(aweme.collect_stat),
    isAd: Boolean(aweme.is_ads || aweme.raw_ad_data), isLive: Boolean(aweme.live_reason || aweme.room_id),
    playUrls: play.filter(url => /^https:\/\//.test(url)).slice(0, 3),
    // 2026-11-30 老大：姐姐打不开老爹私信里那条柴犬——是图文（几张照片配音乐），play_addr 只有配乐，没画面。图文的图在 aweme.images
    images: (Array.isArray(aweme.images) ? aweme.images : []).map((im) => (im?.url_list || im?.download_url_list || []).find((u) => /^https:\/\//.test(u))).filter(Boolean).slice(0, 12),
    isImagePost: (Array.isArray(aweme.images) && aweme.images.length > 0) || Number(aweme.aweme_type) === 68,
  };
}

export function parseDetail(json) {
  if (!json || json.status_code !== 0 && json.status_code !== undefined || !json.aweme_detail) return null;

  return parseVideo(json.aweme_detail);
}

export function parseFeed(json) {
  // 2026-11-06：搜索接口（待实测）按抖音网页版惯例是 data[].aweme_info，一起认
  const list = json?.aweme_list || json?.data?.map(item => item.aweme || item.aweme_info).filter(Boolean) || [];

  return list.map(parseVideo).filter(item => item.id);
}

export function parseComment(comment) {
  comment = comment || {}; // 11-12 姐姐 douyin_next 撞上 author: null（默认参数只管 undefined）
  return {
    cid: str(comment.cid),
    text: str(comment.text).slice(0, 1000),
    user: person(comment.user),
    likes: num(comment.digg_count),
    replies: num(comment.reply_comment_total),
    createTime: num(comment.create_time),
    replyTo: str(comment.reply_id && comment.reply_id !== '0' ? comment.reply_id : ''),
    replyToReply: str(comment.reply_to_reply_id && comment.reply_to_reply_id !== '0' ? comment.reply_to_reply_id : ''),
    mentions: (comment.text_extra || []).filter(item => item.user_id || item.sec_uid).map(item => ({ uid: str(item.user_id), secUid: str(item.sec_uid) })),
    authorLiked: Boolean(comment.is_author_digged),
    liked: Boolean(comment.user_digged), // 2026-11-06：她自己点没点过（douyin_like 给评论点赞前先看，不点反）
    label: str(comment.label_text).slice(0, 20),
    videoId: str(comment.aweme_id),
  };
}

export function parseComments(json) {
  if (!json || json.status_code && json.status_code !== 0) return null;

  return { comments: (json.comments || []).map(parseComment), hasMore: Boolean(json.has_more), cursor: num(json.cursor), total: num(json.total) };
}

/** 发评论 / 回复的回执：成了就有评论编号和作者编号；失败照抄抖音给的原因。 */
export function parsePublish(json) {
  if (!json) return { ok: false, reason: '没有回执' };
  if (json.status_code === 0 && json.comment?.cid) return { ok: true, comment: parseComment(json.comment) };

  return { ok: false, reason: str(json.status_msg || json.prompts || `抖音返回 ${json.status_code}`).slice(0, 200) };
}

/** 点赞 / 收藏 / 关注这类：status_code 为 0 就是成了。 */
export function parseAction(json) {
  if (!json) return { ok: false, reason: '没有回执' };
  if (json.status_code === 0) return { ok: true, ...(json.follow_status === undefined ? {} : { followStatus: num(json.follow_status) }), ...(json.is_digg === undefined ? {} : { liked: Boolean(json.is_digg) }) };

  return { ok: false, reason: str(json.status_msg || `抖音返回 ${json.status_code}`).slice(0, 200) };
}

// 2026-11-11 互动消息（notice_list_v2）。类型号对照 11-11 两个号上实测 + dsh-douyin-watch 的记录。
export const NOTICE_KIND = Object.freeze({ 31: 'reply', 33: 'follow', 34: 'like', 35: 'comment', 45: 'at-comment', 46: 'at-work' });

/** 一条互动消息：谁、哪种、哪条作品、说了什么、评论编号（能直接回）。回复你评论的那种，数据在 comment.comment 两层里。 */
export function parseNotice(item) {
  item = item || {}; // 11-12 姐姐 douyin_next 撞上 author: null（默认参数只管 undefined）
  const kind = NOTICE_KIND[item.type] || 'other';
  const out = { nid: str(item.nid_str || item.nid), type: num(item.type), kind, at: num(item.create_time), read: Boolean(item.has_read), user: person({}), count: 1, text: '', cid: '', parentId: '', videoId: '' };

  for (const key of ['comment', 'at', 'digg', 'follow', 'fans']) {
    const raw = item[key];

    if (!raw || typeof raw !== 'object') continue;

    let block = raw;

    for (let depth = 0; depth < 2 && block.comment && typeof block.comment === 'object'; depth++) block = block.comment;

    const from = Array.isArray(raw.from_user) ? raw.from_user : raw.from_user ? [raw.from_user] : [];
    out.user = person(block.user || block.user_info || from[0] || raw.user || raw.user_info || {});
    out.count = Math.max(1, from.length, num(raw.merge_count));

    if (kind !== 'follow' && kind !== 'like') out.text = str(block.text || '').trim().slice(0, 1000);

    out.cid = str(block.cid);
    out.parentId = str(raw.parent_id && raw.parent_id !== '0' ? raw.parent_id : '');
    out.videoId = str(block.aweme_id || raw.aweme_id || '');
    const schema = str(block.schema_url || raw.schema_url);
    const fromSchema = /aweme\/detail\/(\d+)/.exec(schema)?.[1];

    if (!out.videoId && fromSchema) out.videoId = fromSchema;
    if (!out.cid) out.cid = /[?&]cid=(\d+)/.exec(schema)?.[1] || '';

    break;
  }

  if (!out.videoId && item.aweme_id && item.aweme_id !== '0') out.videoId = str(item.aweme_id);
  if (kind === 'other') out.text = str(item.general_notice?.title || item.general_notice?.content).slice(0, 200);

  return out;
}

export function parseNotices(json) {
  if (!json || json.status_code && json.status_code !== 0) return null;

  return (json.notice_list_v2 || []).map(parseNotice).filter(item => item.nid);
}

/** 头像地址 → 文件名（@ 浮层的行和 atlist 接口对人用；实测 4/4 对得上）。 */
export function avatarKey(url) { return /\/([^/?]+)\.(?:jpe?g|png|webp|image)(?:\?|$)/i.exec(String(url || ''))?.[1] || ''; }

/** familiar/atlist：@ 浮层里那些人（2026-11-12 实测 user_list，另有 recently_at_user_list 等）。所有数组里像人的都收。 */
export function parseAtList(json) {
  if (!json || json.status_code && json.status_code !== 0) return [];

  const out = [];

  for (const arr of Object.values(json).filter(Array.isArray)) {
    for (const item of arr) {
      const u = item?.user || item?.user_info || item;

      if (!u || !(u.uid || u.sec_uid) || !u.nickname) continue;

      const avatars = ['avatar_thumb', 'avatar_medium', 'avatar_larger', 'avatar_168x168', 'avatar_300x300'].flatMap(k => u[k]?.url_list || []).map(avatarKey).filter(Boolean);
      out.push({ ...person(u), avatars: [...new Set(avatars)] });
    }
  }

  return out;
}

export function parseProfile(json) {
  const user = json?.user;

  if (!user) return null;

  return { ...person(user), signature: str(user.signature).slice(0, 300), followers: num(user.follower_count), following: num(user.following_count), works: num(user.aweme_count), followStatus: num(user.follow_status), followerStatus: num(user.follower_status) };
}
