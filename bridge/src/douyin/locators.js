// 抖音新层：所有「在页面上找东西」的地方都在这一个文件里。抖音改版只改这里。
// 来源：11-05 真页面只读实看 + 插件 10-21～10-31 的补丁注释（方案-抖音重做-2026-11-05.md 第一、二节）。
// 下面的函数都在页面里跑（Tab.evaluate 序列化过去），不能引用外面的变量。

// origin 只有测试会换成本地假页面；线上一律是 https://www.douyin.com
export const ORIGIN = 'https://www.douyin.com';
export const homeUrl = (origin = ORIGIN) => `${origin}/?recommend=1`;
export const videoUrl = (id, origin = ORIGIN) => `${origin}/video/${id}`;
export const userUrl = (secUid, origin = ORIGIN) => `${origin}/user/${secUid}`;
// 11-05 实测：网页版消息页，直接列出会话（conversation-item）
export const chatUrl = (origin = ORIGIN) => `${origin}/chat`;
// 2026-11-06 douyin_next 的 search:关键词（地址待实测）
export const searchUrl = (keyword, origin = ORIGIN) => `${origin}/search/${encodeURIComponent(keyword)}?type=video`;
// 2026-11-11 互动消息：网页版没有通知中心页，只能在抖音的页面里同源读这个接口。group 和 notice_group 都要给（缺一个回 status_code=5），
// min_time=0 才有历史，is_mark_read=0 只读不标已读。700 是全部（401 / 960 实测同样内容）。参考 MIT 项目 miqian-nomad/dsh-douyin-watch 的 notice-read。
export const selfUrl = (origin = ORIGIN) => `${origin}/user/self`;
export const noticePath = (group = 700, count = 20) => `/aweme/v1/web/notice/?device_platform=webapp&aid=6383&channel=channel_pc_web&pc_client_type=1&is_new_notice=1&is_mark_read=0&count=${count}&min_time=0&group=${group}&notice_group=${group}`;

/** 页面里同源 GET（带页面自己的 cookie 和签名），拿回原文。超时 / 出错给 error。 */
export async function sameOriginGet(url, timeoutMs) {
  if (!/^\/aweme\//.test(url)) return { error: 'only-aweme' };

  const ctl = new AbortController();
  const timer = setTimeout(() => ctl.abort(), timeoutMs);

  try { const r = await fetch(url, { credentials: 'include', signal: ctl.signal });

    return { http: r.status, text: await r.text() }; } catch (error) { return { error: String(error?.name || error).slice(0, 80) }; } finally { clearTimeout(timer); }
}

// 页面自己的接口。读和核对都看这些返回，不靠认 DOM。
// ⚠ 带「待实测」的路径是按抖音网页版惯例写的，第 0 步实测后改成实际看到的。
export const API = {
  detail: /\/aweme\/v1\/web\/aweme\/detail\//,                 // 11-05 实测到
  feed: /\/aweme\/v\d\/web\/(?:tab\/feed|feed|module\/feed)\//,  // 待实测
  comments: /\/aweme\/v1\/web\/comment\/list\/(?!reply)/, // 11-05 实测到（cid、text、user.uid / sec_uid、reply_id、text_extra、label_text）
  replies: /\/aweme\/v1\/web\/comment\/list\/reply\//,           // 待实测
  publish: /\/aweme\/v1\/web\/comment\/publish/, // 11-05 第 0 步实测到（POST aweme_id、text、text_extra；回执 comment.cid / user / reply_id）
  digg: /\/aweme\/v1\/web\/commit\/item\/digg\//,               // 待实测
  commentDigg: /\/aweme\/v1\/web\/comment\/digg/,               // 待实测
  collect: /\/aweme\/v1\/web\/aweme\/collect\//,                // 待实测
  follow: /\/aweme\/v1\/web\/commit\/follow\/user\//,           // 待实测
  profile: /\/aweme\/v1\/web\/user\/profile\/other\//,          // 11-05 晚姐姐的号上实测到路径
  search: /\/aweme\/v1\/web\/(?:search\/item|general\/search\/single)\//, // 待实测（2026-11-06 douyin_next 的 search:）
  userPosts: /\/aweme\/v1\/web\/aweme\/post\//,
  atlist: /\/aweme\/v1\/web\/familiar\/atlist\//,               // 2026-11-12 实测：@ 浮层的人从这儿来（user_list 里有 uid / sec_uid / nickname / 头像）                 // 待实测（2026-11-06 douyin_next 的 user:）
};

/** 页面级的状况：没登录、要验证、不在抖音、还没加载完。 */
export function pageFlags(origin) {
  const text = (document.body?.innerText || '').slice(0, 20_000);
  // 11-05 第 0 步：原来全文找「验证码」三个字，评论区 / 热搜里出现这三个字就误判成要验证。
  // 现在只认看得见、有一定大小的验证组件，或者看得见的弹层里写着验证的话；命中哪条记在 verifyBy 里。
  const shown = el => { const r = el.getBoundingClientRect(), s = getComputedStyle(el); return r.width > 80 && r.height > 40 && s.display !== 'none' && s.visibility !== 'hidden' && Number(s.opacity) > 0.1; };
  const widget = [...document.querySelectorAll('[id*="captcha" i],[class*="captcha" i],[class*="verify-bar" i],iframe[src*="verify" i]')].find(shown);
  const overlay = [...document.querySelectorAll('[role="dialog"],[class*="modal" i],[class*="mask" i]')].find(el => shown(el) && !el.closest('[data-e2e="comment-list"]') && /拖动滑块|请完成安全验证|输入验证码|安全验证/.test((el.innerText || '').slice(0, 500)));
  const verifyBy = widget ? `组件 ${widget.tagName.toLowerCase()}#${widget.id || ''}.${String(widget.className).slice(0, 30)}` : overlay ? '弹层文字' : '';

  return {
    url: location.href,
    onDouyin: location.origin === origin,
    ready: document.readyState,
    // 消息页（/chat）上没有 im-entry：没有登录按钮、页面上也没有「登录」字样就算登着（11-05 晚姐姐睡着只剩私信页，误记成没登录）
    loggedIn: !document.querySelector('[data-e2e="login-button"]') && (Boolean(document.querySelector('[data-e2e="im-entry"]')) || (location.pathname.startsWith('/chat') && !/登录/.test(text.slice(0, 3000)))),
    verify: Boolean(verifyBy),
    loginButton: Boolean(document.querySelector('[data-e2e="login-button"]')), // 2026-11-12：看得见登录按钮才算确实没登录
    verifyBy,
    loading: /视频数据加载中/.test(text),
  };
}

/** 当前正在看的那条：推荐流看 feed-active-video，详情页看地址。 */
export function currentVideo() {
  const active = document.querySelector('[data-e2e="feed-active-video"]');
  const vid = active?.dataset.e2eVid || /^\/video\/(\d+)/.exec(location.pathname)?.[1] || '';
  const video = (active || document).querySelector('video');

  return { vid, readyState: video?.readyState ?? 0, time: video ? Math.round(video.currentTime) : 0, duration: video ? Math.round(video.duration || 0) : 0, detailPage: Boolean(document.querySelector('[data-e2e="video-detail"]')) };
}

/** 视口里、点得到、属于这条作品的那个按钮的中心。kind: comment | digg | collect | share | follow | next | prev */
export function actionButton(kind, vid) {
  const selector = {
    comment: '[data-e2e="feed-comment-icon"]', digg: '[data-e2e="video-player-digg"]', collect: '[data-e2e="video-player-collect"]',
    share: '[data-e2e="video-player-share"]', follow: '[data-e2e="feed-follow-icon"]',
    next: '[data-e2e="video-switch-next-arrow"]', prev: '[data-e2e="video-switch-prev-arrow"]',
  }[kind];

  if (!selector) return null;

  const hits = [];

  for (const el of document.querySelectorAll(selector)) {
    const r = el.getBoundingClientRect();

    if (!(r.width > 0 && r.height > 0 && r.top >= 0 && r.bottom <= innerHeight && r.left >= 0 && r.right <= innerWidth)) continue;

    const x = r.left + r.width / 2, y = r.top + r.height / 2, hit = document.elementFromPoint(x, y);

    if (!hit || !(hit === el || el.contains(hit))) continue; // 被弹层盖住的不算（10-30 的坑）

    const owner = el.closest('[data-e2e-vid]')?.dataset.e2eVid || '';
    const score = (vid && owner === vid ? 4 : 0) + (el.closest('[data-e2e="video-detail"],[class*="modal-video-container"]') ? 2 : 0);
    hits.push({ x, y, score, owner });
  }

  hits.sort((a, b) => b.score - a.score);
  const best = hits[0];

  if (!best || (vid && best.owner && best.owner !== vid)) return null;

  return { x: best.x, y: best.y, candidates: hits.length };
}

/** 评论输入框：占位框（两段式的第一段）或者已经出来的 DraftJS 编辑器。 */
export function commentInput() {
  const boxes = [...document.querySelectorAll('.comment-input-inner-container')];
  let box = boxes.find(el => { const r = el.getBoundingClientRect();

 return r.width > 0 && r.height > 0 && r.top < innerHeight && r.bottom > 0; });

  // 2026-11-12 妹妹「评论框不出来」：详情页的评论框在评论区最下面，页面一长就在视口外（实测 top=2211、视口 988），原来只认视口里的，干等 20 秒。
  // 只在详情页（只有这一条作品）滚过去；推荐流里不滚——那里视口外的框是别的作品的（10-21 三个评论图标那次）。
  if (!box && document.querySelector('[data-e2e="video-detail"]')) {
    const only = boxes.find(el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; });

    if (only) { only.scrollIntoView({ block: 'center' }); box = only; }
  }

  if (!box) return { found: false };

  const editor = box.querySelector('.public-DraftEditor-content[contenteditable="true"],[contenteditable="true"]');
  const target = editor || box.firstElementChild || box;
  const r = target.getBoundingClientRect();
  const reply = /回复\s*[@＠]/.test(box.innerText || '') || Boolean(box.closest('[class*="reply" i]'));

  return { found: true, editing: Boolean(editor), focused: Boolean(editor) && (document.activeElement === editor || editor.contains(document.activeElement)), text: editor ? editor.innerText.replaceAll(/[\u200B-\u200F\uFEFF]/g, '').trim() : '', reply, x: r.left + Math.min(r.width / 2, 60), y: r.top + r.height / 2 };
}

/** 输入前：给输入区里现有的可点元素打记号（发布键要输入后才冒出来，没文字）。 */
export function markInputArea() {
  const box = document.querySelector('.comment-input-inner-container')?.parentElement;

  if (!box) return 0;

  let n = 0;

  for (const el of box.querySelectorAll('*')) { const r = el.getBoundingClientRect();

 if (r.width > 0 && r.height > 0) { el.dataset.mamaPre = '1'; n++; } }

  return n;
}

/** 输入后：新冒出来、可点、不在编辑器里、最外层的那个就是发布键。排除 @ 联想、表情面板、图片上传。 */
export function sendButton() {
  const box = document.querySelector('.comment-input-inner-container')?.parentElement;

  if (!box) return { count: 0 };

  const visible = el => { const r = el.getBoundingClientRect();

 return r.width > 0 && r.height > 0; };

  const labelled = [...box.querySelectorAll('button,[role="button"]')].filter(el => visible(el) && /^(发布|发送|发表评论|发布评论)$/.test(el.innerText.trim()));
  const fresh = labelled.length > 0 ? labelled : [...box.querySelectorAll('*')].filter(el => !Object.hasOwn(el.dataset, 'mamaPre') && visible(el) && !el.closest('[contenteditable="true"]') && !el.closest('[class*="mention" i],[class*="emoji" i],[class*="suggest" i],[role="listbox"],[class*="atBox" i]') && el.tagName !== 'INPUT' && (getComputedStyle(el).cursor === 'pointer' || el.tagName.toLowerCase() === 'svg'));
  const outer = fresh.filter(el => !fresh.some(other => other !== el && other.contains(el)));

  if (outer.length !== 1) return { count: outer.length };

  let r = outer[0].getBoundingClientRect();

  // 2026-11-12：详情页长的时候发布键可能在视口外，点坐标会点空（真鼠标点只认视口里的）
  if (r.top < 0 || r.bottom > innerHeight) { outer[0].scrollIntoView({ block: 'center' }); r = outer[0].getBoundingClientRect(); }

  return { count: 1, x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** @ 联想列表里的候选：昵称和主页链接里的 sec_uid。 */
export function mentionCandidates() {
  const shown = el => { const r = el.getBoundingClientRect(); return r.width > 0 && r.height > 0; };
  const items = [];

  // 2026-11-12 实测新版：浮层是 atBox-outside-container > atBox-inner-container，每行一个头像 + 名字，行上没有主页链接、没有编号。
  // 编号靠头像对 familiar/atlist 接口（page.js 里对），这里给出每行的名字、头像文件名和位置。
  const avatarKey = src => /\/([^/?]+)\.(?:jpe?g|png|webp|image)(?:\?|$)/i.exec(src || '')?.[1] || '';
  const firstLine = el => (el.innerText || '').trim().split(/\n/)[0].slice(0, 40);

  for (const at of document.querySelectorAll('[class*="atBox-inner-container"]')) {
    if (!shown(at)) continue;

    const seen = new Map();

    for (const el of at.querySelectorAll('*')) {
      const img = el.querySelector('img');

      if (!img || !shown(el) || !firstLine(el) || el.querySelectorAll('img').length !== 1) continue;

      const key = `${avatarKey(img.src)}|${firstLine(el)}`;
      const r = el.getBoundingClientRect();
      const old = seen.get(key);

      if (!old || r.width * r.height > old.area) seen.set(key, { area: r.width * r.height, item: { name: firstLine(el), secUid: '', uid: '', avatar: avatarKey(img.src), x: r.left + r.width / 2, y: r.top + r.height / 2 } });
    }

    items.push(...[...seen.values()].map(v => v.item));
  }

  if (items.length > 0) return items;

  // 旧版（11-05 时的样子）：mention / suggest / listbox，行里带主页链接
  const lists = [...document.querySelectorAll('[class*="mention" i],[class*="suggest" i],[role="listbox"]')].filter(shown);

  for (const list of lists) for (const item of list.querySelectorAll('[role="option"],li,[class*="item" i]')) {
    const r = item.getBoundingClientRect();

    if (!(r.width > 0 && r.height > 0)) continue;

    const href = item.querySelector('a[href*="/user/"]')?.getAttribute('href') || item.dataset.secUid || '';
    items.push({ name: (item.innerText || '').trim().split('\n')[0].slice(0, 40), secUid: /user\/([^?/]+)/.exec(href)?.[1] || item.dataset.secUid || '', uid: item.dataset.uid || '', avatar: '', x: r.left + r.width / 2, y: r.top + r.height / 2 });
  }

  return items;
}

/** 接口没回来时的退路：从 DOM 读评论。编号在「更多」菜单的 tooltip_<编号>，正文去掉「作者赞过」这类小标签。 */
export function commentRowsDom() {
  const rows = [];

  for (const row of document.querySelectorAll('[data-e2e="comment-item"]')) {
    const r = row.getBoundingClientRect();

 if (!(r.width > 0 && r.height > 0)) continue;

    const cid = row.querySelector('[id^="tooltip_"]')?.id.replace(/^tooltip_/, '') || row.dataset.commentId || '';
    const info = row.querySelector('.comment-item-info-wrap');
    const body = info?.nextElementSibling;
    let text = '';

    if (body) { const clone = body.cloneNode(true);

 for (const n of clone.querySelectorAll('.semi-tag,[class*="comment-item-tag"]')) n.remove();

 text = clone.innerText.trim(); }

    const href = info?.querySelector('a[href*="/user/"]')?.getAttribute('href') || '';
    rows.push({ cid: /^\d{1,64}$/.test(cid) ? cid : '', text, nickname: (info?.querySelector('a')?.innerText || '').trim(), secUid: /user\/([^?/]+)/.exec(href)?.[1] || '' });
  }

  return rows;
}

/** 某条评论行里的「回复」按钮。 */
export function replyButton(cid) {
  const row = document.getElementById(`tooltip_${cid}`)?.closest('[data-e2e="comment-item"]');

  if (!row) return null;

  const button = [...row.querySelectorAll('span,div')].find(el => el.children.length === 0 && el.innerText.trim() === '回复');

  if (!button) return null;

  row.scrollIntoView({ block: 'center' });
  const r = button.getBoundingClientRect();

  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** 某条评论行里的赞图标（2026-11-06，class 待实测）。 */
export function commentLikeButton(cid) {
  const row = document.getElementById(`tooltip_${cid}`)?.closest('[data-e2e="comment-item"]');

  if (!row) return null;

  const button = row.querySelector('[class*="digg" i],[class*="like" i]');

  if (!button) return null;

  row.scrollIntoView({ block: 'center' });
  const r = button.getBoundingClientRect();

  return r.width > 0 && r.height > 0 ? { x: r.left + r.width / 2, y: r.top + r.height / 2 } : null;
}

/** 主页上的关注按钮（2026-11-06，待实测；douyin_follow 关注的不是当前这条的作者时用）。 */
export function profileFollowButton() {
  const button = [...document.querySelectorAll('button,[role="button"]')].find(el => { const r = el.getBoundingClientRect();

    return r.width > 0 && r.height > 0 && /^(关注|回关|已关注|相互关注|互相关注)$/.test((el.innerText || '').trim()); });

  if (!button) return null;

  const r = button.getBoundingClientRect();

  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** 左栏「推荐」。11-05 实看：推荐地址有时被抖音跳到「精选」，那页没有正在放的视频，要点这个回推荐流（方案十四「待补」）。 */
export function recommendNav() {
  const item = [...document.querySelectorAll('[data-e2e="douyin-navigation"] a,[data-e2e="douyin-navigation"] [role="link"],[data-e2e="douyin-navigation"] div,[data-e2e="douyin-navigation"] span')].find(el => { const r = el.getBoundingClientRect();

    return r.width > 0 && r.height > 0 && (el.innerText || '').trim() === '推荐'; });

  if (!item) return null;

  const r = item.getBoundingClientRect();

  return { x: r.left + r.width / 2, y: r.top + r.height / 2 };
}

/** 评论区滚一屏（让页面去取下一页评论）。 */
export function scrollComments() {
  const list = document.querySelector('[data-e2e="comment-list"]');
  let el = list;

 while (el && el !== document.body && !(el.scrollHeight > el.clientHeight + 10 && /auto|scroll/.test(getComputedStyle(el).overflowY))) el = el.parentElement;

  (el && el !== document.body ? el : document.scrollingElement).scrollBy(0, 900);

  return Boolean(list);
}

/** 让视频安静：静音（声音从文件里听，不从扬声器出）。 */
export function muteAll() { for (const v of document.querySelectorAll('video,audio')) { v.muted = true; }

 return true; }
