// 3D 家：页面上的字（信息卡、名牌、人设图弹窗、按钮）。全部 createElement + textContent，不拼 HTML 字符串。
import { NAMES, RESIDENTS } from './people.js';
import { ICON } from './acting.js'; // 12-19 名牌前那个会动的小图标

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag);

 if (cls) e.className = cls; if (text != null) e.textContent = text;

 return e; };

const clear = (e) => { while (e.firstChild) e.firstChild.remove();

 return e; };

const clip = (s, n) => { const t = String(s || '').replaceAll(/\s+/g, ' ').trim();

 return t.length > n ? `${t.slice(0, n)}…` : t; };

const bjClock = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');

/** 把一个 CSS 动画类摘下再挂上，动画从头再放一遍（中间读一次尺寸让浏览器认这次摘下）。 */
function replay(e, cls) { e.classList.remove(cls); e.getBoundingClientRect(); e.classList.add(cls); }

/** 一组切换按钮：items [[值, 字]]，当前值 cur，点了回调 onPick(值)。 */
export function segment(host, items, cur, onPick) {
  for (const b of host.querySelectorAll('button')) b.remove();
  for (const [v, label] of items) {
    const b = el('button', v === cur ? 'on' : '', label);
    b.type = 'button';
    b.addEventListener('click', () => { for (const x of host.querySelectorAll('button')) x.classList.toggle('on', x === b);

 onPick(v); });
    host.append(b);
  }
}

export function banner(text) { const b = $('#banner'); b.style.display = text ? 'block' : 'none'; b.textContent = text || ''; }

/** 左下角的信息卡：此刻那片海。 */
export function renderInfo(snap, { active, realNow, roomName, onWho = null, following = null }) {
  const host = clear($('#info'));
  const tog = el('button', '', host.classList.contains('small') ? '展开' : '收起');
  tog.id = 'infoToggle'; tog.type = 'button';
  tog.addEventListener('click', () => { host.classList.toggle('small'); tog.textContent = host.classList.contains('small') ? '展开' : '收起'; });
  host.append(tog);
  const top = el('div'), box = el('div', 'more');
  host.append(top, box);
  let n = 0;
  const row = (k, v) => { if (!v) return;

 const r = el('div', 'row'); r.append(el('span', 'k', k), document.createTextNode(v)); (n++ < 3 ? top : box).append(r); };

  row('北京时间', bjClock(realNow));
  row('天气', snap.sky?.weather?.line || '');
  row('潮', snap.tide?.text || snap.outside?.tide || '');
  row('太阳', snap.sky?.sun?.text || '');
  row('月亮', snap.sky?.moon ? `${snap.sky.moon.phaseText}（亮着 ${Math.round((snap.sky.moon.illum || 0) * 100)}%）${snap.sky.moon.up ? `，在${snap.sky.moon.pos}` : '，还在地平线下面'}` : '');
  row('守灯', snap.outside?.watch?.text || '');
  const w = snap.where || {};

  for (const who of RESIDENTS) {
    if (!w[who]?.room) continue;

    row(NAMES[who], `${roomName(w[who].room)} · ${clip(w[who].pose || w[who].text, 40)}`);

    if (onWho) { const k = (n <= 3 ? top : box).lastChild?.firstChild; // 12-16 老大：点名字跟着她看（同名牌）

      if (k) { k.classList.add('who', who); k.classList.toggle('following', following === who); k.title = following === who ? '再点一次不跟了' : '点一下：去她那层，镜头跟着她'; k.addEventListener('click', () => onWho(who)); } }
  }

  if (w.owner?.room) row(NAMES.owner, `在家，${roomName(w.owner.room)}${w.owner.text ? ` · ${clip(w.owner.text, 30)}` : ''}`);

  const now = active;

  if (now.length > 0) {
    box.append(el('div', 'row', '此刻海上：'));
    const ul = el('ul');

    for (const e of now) ul.append(el('li', '', `${new Date(e.at + 8 * 3600e3).toISOString().slice(11, 16)} ${e.text}`));

    box.append(ul);
  }

  const ev = (snap.events || []).slice(-6).reverse();

  if (ev.length > 0) {
    const d = el('details');
    d.append(el('summary', '', '这几个钟头海上的事'));
    const ul = el('ul');

    for (const e of ev) ul.append(el('li', '', `${new Date(e.at + 8 * 3600e3).toISOString().slice(11, 16)} ${e.text}`));

    d.append(ul);
    box.append(d);
  }
}

/** 名牌：每人一个 DOM 小条，跟着 3D 位置走。 */
export function createTags(onPick) {
  const host = $('#tags');
  const tags = {};

  for (const who of [...RESIDENTS, 'owner']) {
    const t = el('div', `tag ${who}`);
    t.style.display = 'none';
    t.addEventListener('click', () => onPick(who));
    host.append(t);
    tags[who] = t;
  }

  const shown = {}; // 上回写的那句：换了才重写，重写时滑进来一下（CSS .fresh）
  /** act：acting.js 认出的动作，名牌前挂它的小图标、按它动（CSS .ic-*）。 */
  function set(who, { name, room, text, inside, act = '' }) {
    const sig = `${name}|${room}|${text || ''}|${act}`, t = tags[who];
    t.classList.toggle('inside', Boolean(inside));

    if (shown[who] === sig) return;

    const changed = shown[who] !== undefined && shown[who].split('|').slice(2).join('|') !== sig.split('|').slice(2).join('|');
    shown[who] = sig;
    clear(t);
    const [glyph, move] = ICON[act] || ICON.idle;

    if (who !== 'owner' || act !== 'idle') t.append(el('span', `ic ic-${move}`, glyph));

    t.append(el('b', '', name), document.createTextNode(` · ${room}`));

    if (text) t.append(el('span', 'd', ` · ${clip(text, 18)}`));
    if (changed) replay(t, 'fresh'); // 换了在做的事：名牌弹一下
  }

  /** 正在跟着谁：名牌描一圈边，提示再点一次退出。 */
  function follow(who) { for (const [w, t] of Object.entries(tags)) { t.classList.toggle('following', w === who); t.title = w === who ? '再点一次不跟了' : (w === 'owner' ? '' : '点一下：去她那层，镜头跟着她'); } }

  function place(who, xy, inside) { const t = tags[who];

 if (!xy) { t.style.display = 'none';

 return; }

 t.style.display = 'block'; t.style.left = `${xy[0]}px`; t.style.top = `${xy[1]}px`;

 if (inside != null) t.classList.toggle('inside', inside); }

  return { set, place, follow };
}

/**
 * 2026-12-19 聊天气泡：每人一个，挂在名牌上头。bubbleOf（acting.js）说冒才冒：刚说的那句一个字一个字打出来，
 * 跟别人私聊不带原话只冒「…」，还在聊没新话时不时冒个「…」在打字。sync 改字（字没变不动 DOM），place 每帧跟着名牌挪。
 */
export function createBubbles() {
  const host = $('#tags');
  const box = {};

  for (const who of RESIDENTS) {
    const b = el('div', `bubble ${who}`);
    const where = el('i', 'w'), txt = el('span', 'txt'), dots = el('span', 'dots');

    for (let i = 0; i < 3; i++) dots.append(el('em', '', '•'));

    b.append(where, txt, dots);
    b.style.display = 'none';
    host.append(b);
    box[who] = { b, where, txt, dots, sig: '', on: false };
  }

  function sync(who, bub) {
    const x = box[who];

    if (!x) return;
    if (!bub?.show) { if (x.on) { x.on = false; x.b.classList.remove('pop'); x.b.classList.add('gone'); }

 return; }

    const sig = `${bub.text}|${bub.typed}|${bub.dots}|${bub.where}`;

    if (!x.on) { x.on = true; x.b.classList.remove('gone'); replay(x.b, 'pop'); }

    if (sig === x.sig) return;

    x.sig = sig;
    x.where.textContent = bub.where || '';
    x.txt.textContent = bub.dots ? '' : bub.text.slice(0, bub.typed);
    x.b.classList.toggle('typing', Boolean(bub.dots) || bub.typed < bub.text.length);
    x.b.classList.toggle('only-dots', Boolean(bub.dots));
  }

  function place(who, xy) {
    const x = box[who];

    if (!x) return;
    if (!xy || (!x.on && !x.b.classList.contains('gone'))) { x.b.style.display = 'none';

 return; }

    x.b.style.display = 'block'; x.b.style.left = `${xy[0]}px`; x.b.style.top = `${xy[1]}px`;
  }

  for (const x of Object.values(box)) x.b.addEventListener('animationend', (e) => { if (e.animationName === 'bubbleOut') { x.b.classList.remove('gone'); x.b.style.display = 'none'; } });

  return { sync, place };
}

/** 剖开看时屋子的名牌：一屋一个小条，点了打开屋子卡。 */
export function createRoomTags(onPick) {
  const host = $('#tags');
  const pool = new Map();
  function sync(list, nameOf) {
    const want = new Set(list.map((r) => r.id));

    for (const [id, t] of pool) if (!want.has(id)) { t.remove(); pool.delete(id); }

    for (const { id } of list) {
      if (pool.has(id)) continue;

      const t = el('div', 'tag room', nameOf(id));
      t.addEventListener('click', () => onPick(id));
      host.append(t);
      pool.set(id, t);
    }
  }

  function place(id, xy) { const t = pool.get(id);

 if (!t) return; if (!xy) { t.style.display = 'none';

 return; }

 t.style.display = 'block'; t.style.left = `${xy[0]}px`; t.style.top = `${xy[1]}px`; }

  return { sync, place, ids: () => [...pool.keys()] };
}

const DRINK = /[茶汤奶汁酒浆饮]|糖水|咖啡|可可/; // 喝的说「喝掉」
let roomSaid = { id: '', text: '' }; // 刚点的那一下回的话：卡片每次刷新都重画，回话留着

/** 留给老爹、放在这间屋的（那杯茶、写了留给他的菜）：列出来带「热一热 / 喝掉、吃一份」（2026-12-20 老大：「大姐给我留的茶我没法喝」）。 */
function ownerShare(snap, id) {
  const k = snap?.kitchen || {};

  return [...teaRow(k.ownerTea, id), ...(k.dishes || []).filter((x) => x.forOwner && (x.room || 'kitchen') === id).map(dishRow)];
}

/** 留给他的那杯茶在这间屋就一行。 */
function teaRow(t, id) {
  if (!t || (t.room || 'living') !== id) return [];

  const state = t.heated ? '热过了' : '罩着保温罩';

  return [{ text: `${t.byName}留给你的那杯${t.tea || '茶'}（${state}）`, acts: [['热一热', { action: 'heat', what: '茶' }], ['喝掉', { action: 'eat', what: '茶' }]] }];
}

/** 留给他的一道菜（汤、糖水说「喝掉」）。 */
function dishRow(d) {
  const by = NAMES[d.by] || d.by, heated = d.heatedAt ? '（热过）' : '', eat = DRINK.test(d.name) ? '喝掉' : '吃一份';

  return { text: `${by}留给你的${d.name}${heated}`, acts: [['热一热', { action: 'heat', what: d.name }], [eat, { action: 'eat', what: d.name }]] };
}

/** 「留给你的」那一栏：点了交给 act（发给 home-act，回一句话）。 */
function ownerShareBlock(card, snap, id, act) {
  const rows = act ? ownerShare(snap, id) : [];

  if (rows.length === 0 && roomSaid.id !== id) return;

  card.append(el('div', 'k', '留给你的'));

  for (const r of rows) {
    const line = el('div', 'share', r.text);

    for (const [label, body] of r.acts) {
      const b = el('button', '', label);
      b.type = 'button';
      b.addEventListener('click', async () => {
        b.disabled = true;
        roomSaid = { id, text: '……' };
        roomSaid = { id, text: await act(body) };
        renderRoom(snap, id, act);
      });
      line.append(b);
    }

    card.append(line);
  }

  if (roomSaid.id === id && roomSaid.text) card.append(el('div', 'said', roomSaid.text));
}

/** 屋子卡：这间屋的固定陈设（HOUSE）+ 现在实际在这儿的（谁在、放着什么、贴着的字条，接口 roomsNow）。act：老爹做一件事（留给他的东西热、吃、喝）。 */
export function renderRoom(snap, id, act = null) {
  const card = $('#roomCard');

  if (!id) { card.style.display = 'none';

 return; }

  const room = snap?.house?.rooms?.[id];
  const now = snap?.roomsNow?.[id] || {};
  clear(card);
  const close = el('button', '', '关上');
  close.type = 'button';
  close.addEventListener('click', () => renderRoom(snap, '', act));
  const head = el('div', 'head');
  head.append(el('b', '', room?.name || id), close);
  card.append(head);
  const list = (title, items) => {
    if (items.length === 0) return;

    card.append(el('div', 'k', title));
    const ul = el('ul');

    for (const x of items) ul.append(el('li', '', x));

    card.append(ul);
  };

  list('固定陈设', room?.items || []);
  list('现在在这儿的', (now.people || []).map((p) => `${NAMES[p.who] || p.who}${p.text ? `：${clip(p.text, 40)}` : ''}`));
  list('现在放着', now.stuff || []);
  list('贴着的字条', (now.notes || []).map((n) => `「${clip(n, 60)}」`));
  ownerShareBlock(card, snap, id, act);

  if ((now.people || []).length === 0 && (now.stuff || []).length === 0 && (now.notes || []).length === 0) card.append(el('div', 'k', '这会儿屋里没人，也没多放什么。'));

  card.style.display = 'block';
}

/** 人设图弹窗：图要带令牌头取来，再用 blob 地址显示。 */
export function createPopup(fetchImage, { actsOf = () => [], doAct = async () => '' } = {}) {
  const pop = $('#pop');
  const actsBox = el('div', 'popActs'), actsSaid = el('div', 'where', '');

  pop.querySelector('.sheet').insertBefore(actsBox, $('#popPic'));
  actsBox.after(actsSaid);

  function showActs(who) {
    clear(actsBox);
    actsSaid.textContent = '';

    for (const [body, text] of actsOf(who)) {
      const b = el('button', '', text);

      b.type = 'button';
      b.addEventListener('click', async () => { b.disabled = true; actsSaid.textContent = '……';

 try { actsSaid.textContent = await doAct(body); } catch (error) { actsSaid.textContent = `没做成：${error.message || error}`; }

 b.disabled = false; showActs(who); actsSaid.dataset.keep = '1'; });
      actsBox.append(b);
    }
  }

  const close = () => { pop.classList.remove('open'); pop.setAttribute('aria-hidden', 'true'); };

  $('#popClose').addEventListener('click', close);
  pop.addEventListener('click', (e) => { if (e.target === pop) close(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  let lastUrl = '';
  async function show(who, kind) {
    const pic = clear($('#popPic'));
    pic.append(el('div', 'where', '在取图……'));

    try {
      const url = await fetchImage(who, kind);

      if (lastUrl) URL.revokeObjectURL(lastUrl);

      lastUrl = url;
      clear(pic);
      const img = el('img');
      img.alt = `${NAMES[who]}的人设图`;
      img.src = url;
      pic.append(img);
    } catch (error) { clear(pic).append(el('div', 'where', `图没取到：${error.message || error}`)); }
  }

  function open(who, whereText) {
    if (who === 'owner') return;

    $('#popName').textContent = NAMES[who];
    $('#popWhere').textContent = whereText || '';
    segment($('#popSeg'), [['sheet', '完整人设图'], ['q', 'Q 版三视图']], 'sheet', (k) => show(who, k));
    showActs(who);
    pop.classList.add('open'); pop.setAttribute('aria-hidden', 'false');
    show(who, 'sheet');
  }

  return { open };
}
