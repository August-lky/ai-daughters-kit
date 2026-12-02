// 3D 家：页面上的字（信息卡、名牌、人设图弹窗、按钮）。全部 createElement + textContent，不拼 HTML 字符串。
import { NAMES } from './people.js';

const $ = (s) => document.querySelector(s);
const el = (tag, cls, text) => { const e = document.createElement(tag); if (cls) e.className = cls; if (text != null) e.textContent = text; return e; };
const clear = (e) => { while (e.firstChild) e.removeChild(e.firstChild); return e; };
const clip = (s, n) => { const t = String(s || '').replace(/\s+/g, ' ').trim(); return t.length > n ? `${t.slice(0, n)}…` : t; };
const bjClock = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(5, 16).replace('T', ' ');

/** 一组切换按钮：items [[值, 字]]，当前值 cur，点了回调 onPick(值)。 */
export function segment(host, items, cur, onPick) {
  for (const b of [...host.querySelectorAll('button')]) b.remove();
  for (const [v, label] of items) {
    const b = el('button', v === cur ? 'on' : '', label);
    b.type = 'button';
    b.addEventListener('click', () => { for (const x of host.querySelectorAll('button')) x.classList.toggle('on', x === b); onPick(v); });
    host.appendChild(b);
  }
}

export function banner(text) { const b = $('#banner'); b.style.display = text ? 'block' : 'none'; b.textContent = text || ''; }

/** 左下角的信息卡：此刻那片海。 */
export function renderInfo(snap, { active, realNow, roomName }) {
  const host = clear($('#info'));
  const tog = el('button', '', host.classList.contains('small') ? '展开' : '收起');
  tog.id = 'infoToggle'; tog.type = 'button';
  tog.addEventListener('click', () => { host.classList.toggle('small'); tog.textContent = host.classList.contains('small') ? '展开' : '收起'; });
  host.appendChild(tog);
  const top = el('div'), box = el('div', 'more');
  host.append(top, box);
  let n = 0;
  const row = (k, v) => { if (!v) return; const r = el('div', 'row'); r.append(el('span', 'k', k), document.createTextNode(v)); (n++ < 3 ? top : box).appendChild(r); };
  row('北京时间', bjClock(realNow));
  row('天气', snap.sky?.weather?.line || '');
  row('潮', snap.tide?.text || snap.outside?.tide || '');
  row('太阳', snap.sky?.sun?.text || '');
  row('月亮', snap.sky?.moon ? `${snap.sky.moon.phaseText}（亮着 ${Math.round((snap.sky.moon.illum || 0) * 100)}%）${snap.sky.moon.up ? `，在${snap.sky.moon.pos}` : '，还在地平线下面'}` : '');
  row('守灯', snap.outside?.watch?.text || '');
  const w = snap.where || {};
  for (const who of ['fish', 'sister']) if (w[who]?.room) row(NAMES[who], `${roomName(w[who].room)} · ${clip(w[who].pose || w[who].text, 40)}`);
  if (w.owner?.room) row(NAMES.owner, `在家，${roomName(w.owner.room)}${w.owner.text ? ` · ${clip(w.owner.text, 30)}` : ''}`);
  const now = active;
  if (now.length) {
    box.appendChild(el('div', 'row', '此刻海上：'));
    const ul = el('ul');
    for (const e of now) ul.appendChild(el('li', '', `${new Date(e.at + 8 * 3600e3).toISOString().slice(11, 16)} ${e.text}`));
    box.appendChild(ul);
  }
  const ev = (snap.events || []).slice(-6).reverse();
  if (ev.length) {
    const d = el('details');
    d.appendChild(el('summary', '', '这几个钟头海上的事'));
    const ul = el('ul');
    for (const e of ev) ul.appendChild(el('li', '', `${new Date(e.at + 8 * 3600e3).toISOString().slice(11, 16)} ${e.text}`));
    d.appendChild(ul);
    box.appendChild(d);
  }
}

/** 名牌：每人一个 DOM 小条，跟着 3D 位置走。 */
export function createTags(onPick) {
  const host = $('#tags');
  const tags = {};
  for (const who of ['fish', 'sister', 'owner']) {
    const t = el('div', `tag ${who}`);
    t.style.display = 'none';
    t.addEventListener('click', () => onPick(who));
    host.appendChild(t);
    tags[who] = t;
  }
  function set(who, { name, room, text, inside }) {
    const t = clear(tags[who]);
    t.classList.toggle('inside', Boolean(inside));
    t.append(el('b', '', name), document.createTextNode(` · ${room}`));
    if (text) t.append(el('span', 'd', ` · ${clip(text, 18)}`));
  }
  function place(who, xy, inside) { const t = tags[who]; if (!xy) { t.style.display = 'none'; return; } t.style.display = 'block'; t.style.left = `${xy[0]}px`; t.style.top = `${xy[1]}px`; if (inside != null) t.classList.toggle('inside', inside); }
  return { set, place };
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
      host.appendChild(t);
      pool.set(id, t);
    }
  }
  function place(id, xy) { const t = pool.get(id); if (!t) return; if (!xy) { t.style.display = 'none'; return; } t.style.display = 'block'; t.style.left = `${xy[0]}px`; t.style.top = `${xy[1]}px`; }
  return { sync, place, ids: () => [...pool.keys()] };
}

/** 屋子卡：这间屋的固定陈设（HOUSE）+ 现在实际在这儿的（谁在、放着什么、贴着的字条，接口 roomsNow）。 */
export function renderRoom(snap, id) {
  const card = $('#roomCard');
  if (!id) { card.style.display = 'none'; return; }
  const room = snap?.house?.rooms?.[id];
  const now = snap?.roomsNow?.[id] || {};
  clear(card);
  const close = el('button', '', '关上');
  close.type = 'button';
  close.addEventListener('click', () => renderRoom(snap, ''));
  const head = el('div', 'head');
  head.append(el('b', '', room?.name || id), close);
  card.appendChild(head);
  const list = (title, items) => {
    if (!items.length) return;
    card.appendChild(el('div', 'k', title));
    const ul = el('ul');
    for (const x of items) ul.appendChild(el('li', '', x));
    card.appendChild(ul);
  };
  list('固定陈设', room?.items || []);
  list('现在在这儿的', (now.people || []).map((p) => `${NAMES[p.who] || p.who}${p.text ? `：${clip(p.text, 40)}` : ''}`));
  list('现在放着', now.stuff || []);
  list('贴着的字条', (now.notes || []).map((n) => `「${clip(n, 60)}」`));
  if (!(now.people || []).length && !(now.stuff || []).length && !(now.notes || []).length) card.appendChild(el('div', 'k', '这会儿屋里没人，也没多放什么。'));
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
      b.addEventListener('click', async () => { b.disabled = true; actsSaid.textContent = '……'; try { actsSaid.textContent = await doAct(body); } catch (e) { actsSaid.textContent = `没做成：${e.message || e}`; } b.disabled = false; showActs(who); actsSaid.dataset.keep = '1'; });
      actsBox.appendChild(b);
    }
  }
  const close = () => { pop.classList.remove('open'); pop.setAttribute('aria-hidden', 'true'); };
  $('#popClose').addEventListener('click', close);
  pop.addEventListener('click', (e) => { if (e.target === pop) close(); });
  addEventListener('keydown', (e) => { if (e.key === 'Escape') close(); });
  let lastUrl = '';
  async function show(who, kind) {
    const pic = clear($('#popPic'));
    pic.appendChild(el('div', 'where', '在取图……'));
    try {
      const url = await fetchImage(who, kind);
      if (lastUrl) URL.revokeObjectURL(lastUrl);
      lastUrl = url;
      clear(pic);
      const img = el('img');
      img.alt = `${NAMES[who]}的人设图`;
      img.src = url;
      pic.appendChild(img);
    } catch (e) { clear(pic).appendChild(el('div', 'where', `图没取到：${e.message || e}`)); }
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
