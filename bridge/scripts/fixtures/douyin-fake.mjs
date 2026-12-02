// 抖音新层测试用的假页面（本地 http，结构照 11-05 真页面实看）：
// 推荐流 / 详情页 / 评论区（20 秒那种慢加载缩成 0.6 秒）/ 两段式输入框 / 输入后才冒出来的无字发布图标 /
// @ 联想（同名两个人）/ 混着「作者赞过」标签的正文 / 点赞收藏关注接口。
// mode 控制发评论的回执：ok | fail | hang（不回）| verify（页面弹验证）
// 2026-11-06 给 scripts/test-video-tools.mjs 加：主页 / 搜索页和它们的列表接口、评论点赞、推荐地址被跳到「精选」（state.jingxuan）。
import http from 'node:http';

export const SELF = { uid: '900', sec_uid: 'SEC_SELF', nickname: '小鲸鱼' };
export const OWNER = { uid: '100', sec_uid: 'SEC_OWNER', nickname: '老爹' };
const STRANGER = { uid: '300', sec_uid: 'SEC_S1', nickname: '路人甲' };
const TWIN = { uid: '301', sec_uid: 'SEC_S2', nickname: '老爹' }; // 跟老大同名的另一个人
const EMOJI = { uid: '302', sec_uid: 'SEC_S3', nickname: '红石🎵小屋' }; // 2026-11-12：昵称带表情（老大的就带）
const avatarOf = u => `/aweme/100x100/aweme-avatar/av-${u.uid}.jpeg`;

export function startFake() {
  const state = { mode: 'ok', liked: false, collected: false, follow: 0, published: [], nextCid: 7000, commentLiked: false, jingxuan: false };
  const video = id => ({ aweme_id: id, desc: `作品${id}的文案`, author: { ...STRANGER, follow_status: state.follow }, music: { title: '一首歌', author: '某人' }, video: { duration: 15000, play_addr: { url_list: ['https://example.invalid/v.mp4'] } }, statistics: { digg_count: 5, comment_count: 2 }, user_digged: state.liked ? 1 : 0, collect_stat: state.collected ? 1 : 0, create_time: 1 });
  const comments = id => [
    { cid: '5001', text: '第一条', user: STRANGER, aweme_id: id, digg_count: 1, reply_comment_total: 0, label_text: '作者赞过', user_digged: state.commentLiked ? 1 : 0 },
    { cid: '5002', text: '第二条', user: OWNER, aweme_id: id, digg_count: 0, reply_comment_total: 0 },
    ...state.published.filter(item => item.aweme_id === id),
  ];
  const json = (res, value) => { res.writeHead(200, { 'content-type': 'application/json' }); res.end(JSON.stringify(value)); };
  const server = http.createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    const body = await new Promise(resolve => { let data = ''; req.on('data', chunk => data += chunk); req.on('end', () => resolve(data)); });
    if (url.pathname === '/aweme/v1/web/aweme/detail/') return json(res, { status_code: 0, aweme_detail: video(url.searchParams.get('aweme_id')) });
    if (url.pathname === '/aweme/v1/web/comment/list/') return json(res, { status_code: 0, comments: comments(url.searchParams.get('aweme_id')), has_more: 0, cursor: 0, total: 2 });
    if (url.pathname === '/aweme/v1/web/comment/publish') {
      const input = JSON.parse(body || '{}');
      state.publishCalls = (state.publishCalls || 0) + 1; // 2026-11-06 点了几下发布（测「不重点」）
      if (state.mode === 'hang') return; // 不回执
      if (state.mode === 'fail') return json(res, { status_code: 2150, status_msg: '评论太频繁了' });
      const comment = { cid: String(state.nextCid++), text: input.text, user: SELF, aweme_id: input.aweme_id, reply_id: input.reply_id || '0', text_extra: input.mentions || [] };
      state.published.push(comment);
      return json(res, { status_code: 0, comment });
    }
    if (url.pathname === '/aweme/v1/web/commit/item/digg/') { state.liked = !state.liked; return json(res, { status_code: 0, is_digg: state.liked ? 1 : 0 }); }
    if (url.pathname === '/aweme/v1/web/aweme/collect/') { state.collected = !state.collected; return json(res, { status_code: 0 }); }
    if (url.pathname === '/aweme/v1/web/commit/follow/user/') { state.follow = state.follow ? 0 : 1; return json(res, { status_code: 0, follow_status: state.follow }); }
    if (url.pathname === '/aweme/v1/web/comment/digg') { state.commentLiked = !state.commentLiked; return json(res, { status_code: 0 }); }
    if (url.pathname === '/aweme/v1/web/user/profile/other/') return json(res, { status_code: 0, user: { ...STRANGER, sec_uid: url.searchParams.get('sec_user_id'), signature: '路人的签名', follower_count: 12, following_count: 3, aweme_count: 2, follow_status: state.follow, follower_status: 0 } });
    if (url.pathname === '/aweme/v1/web/aweme/post/') return json(res, { status_code: 0, aweme_list: [video('401'), video('402')] });
    if (url.pathname === '/aweme/v1/web/search/item/') return json(res, { status_code: 0, data: [{ aweme_info: video('501') }, { aweme_info: video('502') }] });
    if (url.pathname === '/aweme/v1/web/familiar/atlist/') return json(res, { status_code: 0, recently_at_user_list: [], user_list: [OWNER, TWIN, STRANGER, EMOJI].map(u => ({ ...u, avatar_thumb: { url_list: [`https://p3-pc.example.invalid${avatarOf(u)}?from=1`] } })) });
    // 2026-11-11 互动消息（结构照 11-11 两个号上实测的键：回复你评论的数据在 comment.comment 两层里，关注 / 点赞在 from_user）
    if (url.pathname === '/aweme/v1/web/notice/') {
      state.noticeCalls = (state.noticeCalls || 0) + 1;
      if (state.loggedOut) return json(res, { status_code: 8, status_msg: '用户未登录' });
      state.noticeMarkRead = url.searchParams.get('is_mark_read');
      if (!url.searchParams.get('group') || !url.searchParams.get('notice_group')) return json(res, { status_code: 5, notice_list_v2: [] });
      return json(res, { status_code: 0, has_more: 0, notice_list_v2: [
        { nid: 1, nid_str: 'n1', type: 31, create_time: 1794453000, has_read: false, aweme_id: '0', comment: { comment: { cid: '5001', text: '回你一句', aweme_id: '7700', user: STRANGER }, parent_id: '7000' } },
        { nid: 2, nid_str: 'n2', type: 33, create_time: 1794452000, has_read: false, aweme_id: '0', follow: { from_user: OWNER, content: '关注了你' } },
        { nid: 3, nid_str: 'n3', type: 34, create_time: 1794451000, has_read: true, aweme_id: '7700', digg: { from_user: [STRANGER, TWIN], aweme_id: '7700' } },
      ] });
    }
    // 2026-11-11 创作者中心发作品（照调研到的 2026 年页面：两段式上传 → 标题 → Slate 正文 → 自主声明弹窗 → 发布）
    if (url.pathname === '/web/api/media/aweme/create_v2/') { state.posts = state.posts || []; state.posts.push(JSON.parse(body || '{}')); return json(res, { status_code: 0, aweme_id: `88${state.posts.length}` }); }
    if (url.pathname.startsWith('/creator-micro/')) { res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' }); return res.end(creatorPage(url.pathname, state.creatorMode || 'ok')); }
    if (url.pathname === '/favicon.ico') { res.writeHead(404); return res.end(); }
    if (state.jingxuan && url.search === '?recommend=1') { res.writeHead(302, { location: '/jingxuan' }); return res.end(); }
    res.writeHead(200, { 'content-type': 'text/html; charset=utf-8' });
    res.end(listPage(url.pathname, state) || page(url.pathname, state.mode, state));
  });
  return new Promise(resolve => server.listen(0, '127.0.0.1', () => resolve({ server, state, origin: `http://127.0.0.1:${server.address().port}` })));
}

/** 创作者中心（假的）：mode = ok | login | draft | noai（声明里没有「内容由AI生成」）。 */
function creatorPage(pathname, mode) {
  if (pathname.includes('/content/manage')) return '<!doctype html><meta charset="utf-8"><body>作品管理 发布成功';
  if (mode === 'login') return '<!doctype html><meta charset="utf-8"><body>扫码登录 手机号登录';
  const options = (mode === 'noai' ? [] : ['内容由AI生成']).concat(['内容为个人观点或见解', '无需添加自主声明']);
  return `<!doctype html><meta charset="utf-8"><body style="font-size:16px">
    ${mode === 'draft' ? '<div>你还有上次未发布的图文 <button>继续编辑</button><button>放弃</button></div>' : ''}
    <div><input type="file" accept="image/png,image/jpeg,image/webp" multiple id="img"><input type="file" accept="video/mp4" id="vid"></div>
    <div id="form" style="display:none">
      <div id="added"></div>
      <input placeholder="添加作品标题" id="title" style="width:300px">
      <div contenteditable="true" data-slate-editor="true" id="ed" style="min-height:40px;width:300px;border:1px solid #ccc"></div>
      <div id="decl" style="width:200px;height:24px">请选择自主声明</div>
      <div>谁可以看 <label class="vis">公开</label> <label class="vis">好友可见</label> <label class="vis">仅自己可见</label></div>
      <button id="pub" style="width:80px;height:30px">发布</button>
      <div id="coverbox"></div>
    </div>
    <div id="vbox"></div>
    <div id="modal" class="declare-x9" style="display:none;width:700px">
      <div class="t-x9">对作品内容添加声明</div><div>可在作品发布前添加声明，帮助他人减少困惑</div>
      <div>移动端展示效果</div><div id="pv">作者声明：此处显示具体的声明内容</div>
      <div>请选择声明类型（单选）</div>
      ${options.map((t) => `<div class="row-x9" style="width:640px;height:40px"><span class="dot-x9" style="display:inline-block;width:16px;height:16px"></span><span>${t}</span></div>`).join('')}
      <button id="cancel">取消</button><button id="ok" disabled style="width:80px;height:30px">确定</button>
    </div>
    <script>
      let vis = '公开', chosen = '', declared = '';
      const img = document.getElementById('img'), form = document.getElementById('form'), modal = document.getElementById('modal'), ok = document.getElementById('ok'), decl = document.getElementById('decl');
      img.onchange = () => { form.style.display = ''; document.getElementById('added').innerText = '已添加' + img.files.length + '张图片 继续添加'; window.__files = [...img.files].map((f) => f.name); };
      // 视频：传完出现「重新上传」和能放的 <video>；没设封面点发布 → 「请设置封面后再发布」+ 推荐封面 → 确认弹窗 → 「暂不设置」
      let cover = false;
      document.getElementById('vid').onchange = () => {
        const f = document.getElementById('vid').files[0]; window.__files = [f.name];
        const v = document.createElement('video'); v.muted = true; v.preload = 'auto'; v.src = URL.createObjectURL(f); v.load(); document.getElementById('vbox').append(v);
        form.style.display = ''; document.getElementById('added').innerText = '上传中'; setTimeout(() => { document.getElementById('added').innerText = '重新上传'; }, 600);
      };
      const coverbox = document.getElementById('coverbox');
      const askCover = () => {
        coverbox.innerHTML = '请设置封面后再发布 <span class="recommendTitle-x">推荐封面</span><div class="recommendCover-abc" style="width:60px;height:60px;background:#888"></div>';
        coverbox.querySelector('[class^="recommendCover-"]').onclick = () => {
          const d = document.createElement('div'); d.setAttribute('role', 'dialog'); d.innerHTML = '是否确认应用此封面？<button style="width:60px;height:30px">确定</button>';
          d.querySelector('button').onclick = () => { d.remove(); cover = true; coverbox.innerHTML = '<button style="width:80px;height:30px">暂不设置</button>'; coverbox.querySelector('button').onclick = () => { coverbox.innerHTML = ''; }; };
          document.body.append(d);
        };
      };
      decl.onclick = () => { modal.style.display = ''; };
      for (const r of modal.querySelectorAll('.row-x9')) r.onclick = () => { modal.querySelectorAll('.dot-x9').forEach((x) => { x.className = 'dot-x9'; }); r.querySelector('.dot-x9').className = 'dot-x9 on-x9'; chosen = r.innerText.trim(); ok.disabled = false; document.getElementById('pv').innerText = '作者声明：' + chosen; decl.innerText = chosen; };
      ok.onclick = () => { modal.style.display = 'none'; declared = chosen; decl.innerText = chosen; };
      for (const l of document.querySelectorAll('label.vis')) l.onclick = () => { vis = l.innerText; document.querySelectorAll('label.vis').forEach((x) => { x.className = 'vis'; }); l.className = 'vis semi-radio-checked'; };
      document.getElementById('pub').onclick = async () => {
        if (window.__files && document.getElementById('vbox').children.length && !cover) { window.__coverAsked = (window.__coverAsked || 0) + 1; return askCover(); }
        await fetch('/web/api/media/aweme/create_v2/', { method: 'POST', body: JSON.stringify({ title: document.getElementById('title').value, text: document.getElementById('ed').innerText, declared, vis, files: window.__files, cover, coverAsked: window.__coverAsked || 0 }) });
        location.href = '/creator-micro/content/manage';
      };
    </script>`;
}

/** 主页、搜索页、精选页：只有导航和列表接口（主页多一个关注按钮），不放视频。 */
function listPage(pathname, state = {}) {
  const bar = '<div data-e2e="douyin-navigation"><a href="/?recommend=2">推荐</a><span data-e2e="im-entry">消息</span></div>';
  // 2026-11-12：slowHeader = 页面加载完了顶栏还要 1.5 秒才渲染出来（真主页就是这样，原来会被误判成没登录）
  const nav = state.slowHeader ? `<div id="navslot"></div><script>setTimeout(() => { document.getElementById('navslot').innerHTML = ${JSON.stringify(bar)}; }, 1500);</script>` : bar;
  const sec = pathname.startsWith('/user/') ? pathname.slice(6) : '';
  if (pathname === '/jingxuan') return `<!doctype html><meta charset="utf-8"><body>${nav}`;
  if (sec) return `<!doctype html><meta charset="utf-8"><body>${nav}<button id="follow">关注</button><script>
    fetch('/aweme/v1/web/user/profile/other/?sec_user_id=${sec}'); fetch('/aweme/v1/web/aweme/post/?sec_user_id=${sec}');
    document.getElementById('follow').onclick = () => fetch('/aweme/v1/web/commit/follow/user/', { method: 'POST', body: '{}' });
    </script>`;
  if (pathname.startsWith('/search/')) return `<!doctype html><meta charset="utf-8"><body>${nav}<script>fetch('/aweme/v1/web/search/item/');</script>`;
  return '';
}

function page(pathname, mode, state = {}) {
  const detail = /^\/video\/(\d+)/.exec(pathname)?.[1] || '';
  return `<!doctype html><meta charset="utf-8"><style>
  body{margin:0;width:1200px;font:14px sans-serif} .row{display:flex;gap:8px} [data-e2e="feed-item"]{height:600px;position:relative}
  .ptr{cursor:pointer} [data-e2e="comment-list"]{max-height:180px;overflow:auto} .mention-list{position:absolute;top:40px;left:0;background:#fff;border:1px solid #ccc}
  </style><body>
  <div data-e2e="douyin-navigation"><span data-e2e="im-entry">消息</span></div>
  ${mode === 'verify' ? '<div id="captcha_container" style="width:300px;height:120px">请完成安全验证</div>' : ''}
  <div id="feed"></div>
  <div id="side"></div>
  <script>
  const SELF=${JSON.stringify(SELF)}, detailId=${JSON.stringify(detail)};
  const api=(p,q={},body)=>fetch(p+'?'+new URLSearchParams(q),body?{method:'POST',body:JSON.stringify(body)}:{}).then(r=>r.json());
  let vids=['111','222','333'], cur=0;
  function feed(){
    const id=detailId||vids[cur];
    document.getElementById('feed').innerHTML='<div '+(detailId?'data-e2e="video-detail"':'data-e2e="slideList"')+'><div data-e2e="feed-item" '+(detailId?'':'data-e2e-vid="'+id+'"')+'>'+(detailId?'':'<div data-e2e="feed-active-video" data-e2e-vid="'+id+'"></div>')+'<video></video>'+
      '<div class="row"><span class="ptr" data-e2e="video-player-digg">赞</span><span class="ptr" data-e2e="video-player-collect">藏</span><span class="ptr" data-e2e="feed-follow-icon">+</span>'+(detailId?'':'<span class="ptr" data-e2e="feed-comment-icon">评</span>')+'</div>'+
      (detailId?'':'<span class="ptr" data-e2e="video-switch-next-arrow">下</span>')+'</div></div>';
    api('/aweme/v1/web/aweme/detail/',{aweme_id:id});
    const q=s=>document.querySelector(s);
    q('[data-e2e="video-player-digg"]').onclick=()=>api('/aweme/v1/web/commit/item/digg/',{},{aweme_id:id});
    q('[data-e2e="video-player-collect"]').onclick=()=>api('/aweme/v1/web/aweme/collect/',{},{aweme_id:id});
    q('[data-e2e="feed-follow-icon"]').onclick=()=>api('/aweme/v1/web/commit/follow/user/',{},{});
    if(!detailId){ q('[data-e2e="video-switch-next-arrow"]').onclick=()=>{cur++;feed();}; q('[data-e2e="feed-comment-icon"]').onclick=()=>comments(id); }
    else setTimeout(()=>comments(id),600);
  }
  function comments(id){
    const side=document.getElementById('side');
    side.innerHTML='<div data-e2e="comment-list" class="comment-mainContent"></div>${state.tall ? '<div style="height:2400px"></div>' : ''}<div><div class="comment-input-inner-container"><div><span>留下你的精彩评论吧</span></div><div class="commentInput-right-ct"><div><input type="file"><span class="ptr"><svg width="10" height="10"></svg></span><span class="ptr"><svg width="10" height="10"></svg></span></div></div></div></div>';
    api('/aweme/v1/web/comment/list/',{aweme_id:id}).then(r=>{ for(const c of r.comments) addRow(c); });
    const box=document.querySelector('.comment-input-inner-container');
    let replyTo='';
    window.__reply=cid=>{ replyTo=cid; box.firstElementChild.innerHTML='<span>回复 @某人</span>'; openEditor(); };
    function openEditor(){
      if(box.querySelector('[contenteditable]')) return;
      box.classList.add('comment-input-container-focus');
      const ed=document.createElement('div'); ed.className='public-DraftEditor-content'; ed.contentEditable='true'; ed.setAttribute('role','combobox'); ed.style.minHeight='20px'; ed.style.width='300px';
      const holder=box.firstElementChild; holder.append(ed); ed.focus();
      const mentions=[];
      ed.addEventListener('input',()=>{
        const right=box.querySelector('.commentInput-right-ct>div');
        let send=right.querySelector('.send-icon');
        if(ed.innerText.trim()&&!send){ send=document.createElement('span'); send.className='ptr send-icon'; send.innerHTML='<svg width="12" height="12"></svg>'; right.append(send);
          send.onclick=e=>{ if(!e.isTrusted) return; const text=ed.innerText.trim(); api('/aweme/v1/web/comment/publish',{},{aweme_id:id,text,reply_id:replyTo,mentions}).then(r=>{ if(r.status_code===0){ addRow(r.comment); ed.innerText=''; send.remove(); replyTo=''; const hint=box.firstElementChild.querySelector('span'); if(hint) hint.textContent='留下你的精彩评论吧'; } }); };
        }
        if(!ed.innerText.trim()&&send) send.remove();
        // 2026-11-12 照真页面：打「@」就出浮层（atBox），人从 familiar/atlist 来，每行头像 + 名字，行上没有链接和编号
        const m=/@([^\\s@]*)$/.exec(ed.innerText);
        document.querySelector('.atBox-outside-container')?.remove();
        if(m){ fetch('/aweme/v1/web/familiar/atlist/').then(r=>r.json()).then(j=>{ document.querySelector('.atBox-outside-container')?.remove(); const now=/@([^\s@]*)$/.exec(ed.innerText); if(!now||now[1]!==m[1]) return; // 晚到的回执：字已经变了就不画（真页面也不会留旧浮层）
          const outer=document.createElement('div'); outer.className='atBox-outside-container x1'; outer.style.cssText='position:absolute;top:40px;left:0;background:#fff;border:1px solid #ccc;z-index:20';
          const inner=document.createElement('div'); inner.className='atBox-inner-container x2'; outer.append(inner);
          for(const u of j.user_list) if(u.nickname.replace(/\\p{Extended_Pictographic}|\\s/gu,'').startsWith(m[1])){ const row=document.createElement('div'); row.className='QLx ptr'; row.innerHTML='<div><img width="20" height="20" src="'+u.avatar_thumb.url_list[0].replace('https://p3-pc.example.invalid','')+'"></div><div><span>'+u.nickname+'</span></div>';
            row.onclick=e=>{e.preventDefault(); ed.innerText=ed.innerText.replace(/@[^\\s@]*$/,'@'+u.nickname+' '); mentions.push({user_id:u.uid,sec_uid:u.sec_uid}); outer.remove(); ed.dispatchEvent(new Event('input'));}; inner.append(row); }
          box.append(outer); }); }
      });
    }
    box.firstElementChild.onclick=openEditor;
  }
  function addRow(c){
    const list=document.querySelector('[data-e2e="comment-list"]');
    const row=document.createElement('div'); row.innerHTML='<div data-e2e="comment-item"><div class="comment-item-avatar ptr"></div><div><div><div class="comment-item-info-wrap"><a href="//www.douyin.com/user/'+c.user.sec_uid+'">'+c.user.nickname+'</a><div data-e2e="video-comment-more"><div id="tooltip_'+c.cid+'">...</div></div></div><div><span>'+c.text+'</span>'+(c.label_text?'<div class="semi-tag"><span class="comment-item-tag-text">'+c.label_text+'</span></div>':'')+'</div><div><span class="ptr reply">回复</span> <span class="ptr comment-digg" style="display:inline-block;width:12px;height:12px"></span></div></div></div></div>';
    row.querySelector('.reply').onclick=()=>window.__reply(c.cid);
    row.querySelector('.comment-digg').onclick=()=>api('/aweme/v1/web/comment/digg',{},{cid:c.cid});
    list.append(row);
  }
  feed();
  </script>`;
}
