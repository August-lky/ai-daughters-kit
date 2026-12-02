// 控制台共用顶栏（2026-11-05，老大：各页顶栏不统一，有的全、有的缺东西）。
//
// 这一份是唯一的源头，样式在 public/theme-dark.css 的「共用顶栏」一节。
// 不用外链脚本：桥接的令牌闸门要请求头，脚本请求带不了。改完跑 node scripts/sync-theme.mjs，脚本会把它原样抄进每个页面 body 末尾那段带 data-site-nav 标记的 script 里。
//
// 用法（新页面，比如 3D 家要接）：
//   1. 把页面加进 scripts/sync-theme.mjs 的 THEME_PAGES，跑一遍脚本（主题和顶栏一起套上）；
//   2. 页面自己的顶栏容器加 data-site-bar 属性（没有就找 .bar / header.topbar，再没有就在 body 最前面新建一条）；
//   3. 页面特有的东西（看谁、按类型、收起详情……）照旧放在那个容器里，顶栏会把它们排在第二行（页内工具区）；
//      想让它们自己再单独占一行，就把它们包进 <div data-site-tools>。
//   4. 新页面要进全站入口，就在下面 PAGES 里按顺序加一行。
// 它做的事：顶栏第一行放站名和全站入口（同一套、同一个顺序，当前页高亮），最右是北京时间；
//   顶栏里原来那些指向全站页面的链接、页面标题、原来的时钟收起来（加 class，不删：页面脚本还在用它们的 id）。
// 链接是普通地址，令牌照现有做法：页面打开时地址里带的令牌存进本地存储，没带的由桥接那张输令牌的小页自动补上。这里不碰令牌。
(function () {
  'use strict';
  const SITE = '她们俩';
  // 当前在哪（衣柜是家页里的一节，换锚点时要重新算，所以每次现读）
  let path = '', view = '', hash = '';
  const where = () => { const u = new URL(location.href); path = u.pathname === '/brain3d/' ? '/brain3d/index.html' : u.pathname; view = u.searchParams.get('view') || ''; hash = u.hash; };
  where();
  /** 全站入口，按这个顺序；match 认出当前页（同一页里有两个入口时，更具体的那个高亮） */
  const PAGES = [
    { label: '控制台', href: '/', match: () => path === '/' || path === '/console.html' },
    { label: '人体', href: '/body.html', match: () => path === '/body.html' || path === '/organ.html' }, // 器官详情页算人体页底下的
    { label: '全部区块', href: '/daughters.html', match: () => path === '/daughters.html' && view !== 'clinic' },
    { label: '看病', href: '/daughters.html?view=clinic', match: () => path === '/daughters.html' && view === 'clinic' },
    { label: '大脑', href: '/brain.html' },
    { label: '3D 大脑', href: '/brain3d/index.html' },
    { label: '灵魂', href: '/soul.html' },
    { label: '开会', href: '/meeting.html' },
    { label: '家', href: '/home.html', match: () => path === '/home.html' && hash !== '#wardrobeCard' },
    { label: '衣柜', href: '/home.html#wardrobeCard', match: () => path === '/home.html' && hash === '#wardrobeCard' },
    { label: '3D 家', href: '/home3d.html' },
    { label: '图书馆', href: '/library.html' },
    { label: '棋', href: '/chess.html' },
    // 2026-12-01 老大：「在我们自家的控制网页里面增加候潮的按钮直接打开候潮」——服务器上的候潮家长页，新标签页打开（登录一次，令牌记在那边的浏览器里）
    { label: '候潮', href: 'https://houchao.example.com/', external: true, match: () => false },
  ];
  const SITE_PATHS = new Set(['/', '/console.html', ...PAGES.filter((p) => !p.external).map((p) => new URL(p.href, location.origin).pathname), '/brain3d/']);
  const isCurrent = (p) => (p.match ? p.match() : new URL(p.href, location.origin).pathname === path);

  function el(tag, props, kids) {
    const e = document.createElement(tag);
    for (const [k, v] of Object.entries(props || {})) { if (k === 'text') e.textContent = v; else e.setAttribute(k, v); }
    for (const k of kids || []) e.append(k);
    return e;
  }
  const isSiteLink = (a) => {
    if (!a.getAttribute('href') || a.closest('#siteNav')) return false;
    try { const u = new URL(a.href, location.href); return u.origin === location.origin && SITE_PATHS.has(u.pathname) && !u.hash.startsWith('#row-'); } catch { return false; }
  };
  const hide = (e) => e.classList.add('site-dup');

  function mount() {
    if (document.getElementById('siteNav')) return;
    let host = document.querySelector('[data-site-bar]') || document.querySelector('body > .bar, #app > .bar, header.bar, .bar, header.topbar');
    if (!host) { host = el('div', { class: 'bar', 'data-site-bar': '' }); document.body.prepend(host); }
    host.classList.add('site-bar-host');

    const links = PAGES.map((p) => el('a', { href: p.href, text: p.label, ...(p.external ? { target: '_blank', rel: 'noopener', title: '候潮（在服务器上，新标签页打开）' } : {}), ...(isCurrent(p) ? { 'aria-current': 'page' } : {}) }));
    const nav = el('nav', { id: 'siteNav', 'aria-label': '全站页面' }, [el('span', { class: 'site-name', text: SITE }), el('span', { class: 'site-links' }, links)]);
    host.prepend(nav);
    nav.after(el('span', { class: 'site-gap', 'aria-hidden': 'true' }));
    const clock = el('span', { id: 'siteClock', title: '北京时间' });
    host.append(clock);

    // 顶栏里原来的全站链接、页面标题、时钟、弹簧收起来；整组都是全站链接的那个容器也收起来
    for (const a of host.querySelectorAll('a')) if (isSiteLink(a)) hide(a);
    for (const box of host.querySelectorAll('nav, .seg')) {
      if (box.id === 'siteNav' || box.closest('#siteNav')) continue;
      const kids = [...box.children];
      if (kids.length && kids.every((k) => k.classList.contains('site-dup'))) hide(box);
    }
    for (const e of host.querySelectorAll(':scope > h1, :scope > .sp, #clockNote')) hide(e);
    // 控制台左边栏的「她们俩」那一组（全站入口已经在顶栏了）
    for (const a of document.querySelectorAll('.sidebar a.nav-item')) if (isSiteLink(a)) hide(a);
    for (const lab of document.querySelectorAll('.sidebar .nav-label')) if (lab.textContent.trim() === SITE) hide(lab);

    // 2026-11-06：本机钟快约 3 小时，北京时间要扣掉桥接量的偏差（/api/daughters/meta 的 skewMs）。
    // 请求头用页面自己的 tokenHeaders()（顶栏不碰令牌）；页面没有或读不到就按本机钟。
    let skew = 0;
    const loadSkew = async () => {
      try {
        let headers = {}; try { if (typeof tokenHeaders === 'function') headers = tokenHeaders() || {}; } catch { /* 页面没给 */ }
        const r = await fetch('/api/daughters/meta', { headers });
        const j = r.ok ? await r.json() : null;
        if (j && Number.isFinite(Number(j.skewMs))) skew = Number(j.skewMs);
      } catch { /* 读不到就按本机钟 */ }
    };
    const fmt = () => { const d = new Date(Date.now() - skew + 8 * 3600e3); const p = (n) => String(n).padStart(2, '0'); return `${p(d.getUTCHours())}:${p(d.getUTCMinutes())}:${p(d.getUTCSeconds())}`; };
    const tick = () => { clock.textContent = `北京时间 ${fmt()}`; };
    tick(); setInterval(tick, 1000);
    loadSkew(); setInterval(loadSkew, 10 * 60e3);
    // 顶栏多高（会折行）：给固定定位的页面用，var(--site-bar-h)
    const setH = () => document.documentElement.style.setProperty('--site-bar-h', `${Math.ceil(host.getBoundingClientRect().height)}px`);
    setH(); if (globalThis.ResizeObserver) new ResizeObserver(setH).observe(host);
    addEventListener('hashchange', () => { where(); PAGES.forEach((p, i) => { if (isCurrent(p)) links[i].setAttribute('aria-current', 'page'); else links[i].removeAttribute('aria-current'); }); });
  }

  if (document.readyState === 'loading') document.addEventListener('DOMContentLoaded', mount); else mount();
})();
