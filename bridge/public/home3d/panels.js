// 3D 家：悬浮栏（2026-11-05 老大：点家具就在 3D 家页面里浮出来，不跳页）。
//   老爹在家：跟 2D 家页那一块一样——回家出门、留给你的、长桌上的菜、水槽、厨房里做点什么、字条、守灯日志、给她们掖被子摸摸头。
//   厨房的各处（长桌、冰箱、米缸、茶柜、灶台、案台、水槽）：那儿现在放着什么（接口 kitchen 的 places / dishes / sink / teasToday）。
//   书架：图书馆的书架（/api/shelf/list，只读）。衣柜：她的衣柜（/api/daughters/wardrobe，只读，图先带令牌取再用 blob 地址）。
//   守灯日志、床（她睡着时掖被子）、弧形矮桌（今天的下午茶）。
// 老爹要做的事都走 /api/daughters/home-act（跟 2D 家页同一个接口），点了按钮才发（confirm:true），做完刷新一遍。
// 全部 createElement + textContent。
import { NAMES } from './people.js';

const $ = (s) => document.querySelector(s);
const el = (tag, props = {}, ...kids) => {
  const e = document.createElement(tag);
  for (const [k, v] of Object.entries(props)) { if (k === 'text') e.textContent = v; else if (v != null) e.setAttribute(k, v); }
  for (const k of kids) if (k != null) e.append(k);
  return e;
};
const clear = (e) => { while (e.firstChild) e.removeChild(e.firstChild); return e; };
const BJ = 8 * 3600e3;
const hm = (ms) => (Number.isFinite(Number(ms)) ? new Date(Number(ms) + BJ).toISOString().slice(11, 16) : '');
/** 2026-11-11 老爹在上班 / 下班路上那句；out.at 是本机时间，按快照里 realNow - now 换成真实时间。 */
function ownerOutText(out, snap) {
  if (!out) return '你不在家';

  const at = hm(Number(out.at) + (Number(snap.realNow) - Number(snap.now) || 0));

  return out.out === 'work' ? `你在上班（${at} 去的）` : `你 ${at} 下班了，在回家路上`;
}
const SHORT = { fish: '妹妹', sister: '姐姐', sanmei: '三妹', owner: '你' };
const who2 = (w) => SHORT[w] || w;
const qtyOf = (it) => `${Math.round(Number(it.qty) * 100) / 100}${it.unit ? ` ${it.unit}` : ''}`;
const TIER = { top: '上层', middle: '中层', bottom: '下层' };
const TOUCH = [['pat_head', '摸摸头'], ['kiss_forehead', '亲亲额头'], ['kiss_cheek', '亲亲脸'], ['hug', '抱一下'], ['hold_hand', '牵手'], ['lean', '靠着坐会儿']];

/**
 * headers()：带令牌的请求头；getSnap()：此刻的家（接口 /api/daughters/home）；reload()：做完事刷新一遍。
 */
export function createPanels({ headers, getSnap, reload }) {
  const box = $('#panel');
  let current = null; // { kind, it }
  let token = 0; // 换了面板，旧的异步结果不要再画上来
  const blobs = new Map();

  function shell(title) {
    clear(box);
    const close = el('button', { type: 'button', text: '关上' });
    close.addEventListener('click', hide);
    box.append(el('div', { class: 'head' }, el('b', { text: title }), close));
    const body = el('div', { class: 'body' });
    const said = el('div', { class: 'said', 'aria-live': 'polite' });
    box.append(body, said);
    box.style.display = 'block';
    return { body, said };
  }
  function hide() { box.style.display = 'none'; current = null; token++; }
  const sec = (body, title) => body.append(el('div', { class: 'k', text: title }));
  const row = (...kids) => el('div', { class: 'oacts' }, ...kids);
  const input = (ph, size = 14) => el('input', { type: 'text', placeholder: ph, maxlength: '200', size: String(size) });
  function select(opts, value = '') { const s = el('select'); for (const [v, t] of opts) { const o = el('option', { value: v, text: t }); if (v === value) o.selected = true; s.append(o); } return s; }

  /** 老爹做一件事：发给 home-act，回一句话，刷新。 */
  function act(said, body, btnEl) {
    return async () => {
      if (btnEl) btnEl.disabled = true;
      said.textContent = '……';
      try {
        const res = await fetch('/api/daughters/home-act', { method: 'POST', headers: { ...headers(), 'Content-Type': 'application/json' }, body: JSON.stringify({ ...(typeof body === 'function' ? body() : body), confirm: true }) });
        const j = await res.json();
        said.textContent = j.text || j.error || (j.ok ? '好了' : '没做成');
      } catch (e) { said.textContent = `没做成：${e.message || e}`; }
      if (btnEl) btnEl.disabled = false;
      reload();
    };
  }
  const button = (said, text, body) => { const b = el('button', { type: 'button', text }); b.addEventListener('click', act(said, body, b)); return b; };

  // ── 几块共用的 ──
  function dishesBlock(body, said, k, { recipe = true } = {}) {
    const ds = k.dishes || [];
    if (!ds.length) { body.append(el('div', { class: 'small', text: '长桌上空着。' })); return; }
    const ul = el('ul');
    for (const d of ds) {
      const li = el('li', {}, el('b', { text: d.name }), el('span', { class: 'small', text: `　${who2(d.by)} ${hm(d.at)} 做的${d.portions > 1 ? `，${d.portions} ${d.unit || '份'}` : ''}${d.with?.length ? `，给${d.with.join('、')}留的` : ''}${d.forOwner ? '，留给你的' : ''}${d.heatedAt ? '（热过）' : ''}` }));
      if (d.how && recipe) li.append(el('div', { class: 'small', text: d.how })); // 怎么做的：点长桌时才看，老爹在家那块太长
      li.append(row(button(said, d.forOwner ? '吃一份' : '吃一口', { action: 'eat', what: d.name }), button(said, '热一热', { action: 'heat', what: d.name })));
      ul.append(li);
    }
    body.append(ul);
  }
  function placesBlock(body, k, ids) {
    const groups = (k.places || []).filter((g) => ids.includes(g.id));
    for (const g of groups) {
      sec(body, g.name);
      if (!g.items.length) { body.append(el('div', { class: 'small', text: '空的。' })); continue; }
      const ul = el('ul');
      for (const it of g.items) ul.append(el('li', {}, `${it.name}　${qtyOf(it)}`, el('span', { class: 'small', text: [it.freshText && it.fresh !== 'keeps' ? it.freshText : '', it.note].filter(Boolean).join(' · ') ? `　${[it.freshText && it.fresh !== 'keeps' ? it.freshText : '', it.note].filter(Boolean).join(' · ')}` : '' })));
      body.append(ul);
    }
  }
  function addHere(body, said, place) { // 往这儿添点东西
    const name = input('添什么', 10), qty = el('input', { type: 'number', min: '0', step: 'any', value: '1', style: 'width:5em' }), unit = input('单位', 4);
    body.append(row(name, qty, unit, button(said, '放进这儿', () => ({ action: 'kitchen', kitchen: { action: 'add', items: [{ name: name.value, qty: Number(qty.value) || 1, unit: unit.value, place }] } }))));
  }
  function teaBlock(body, said, snap) {
    const k = snap.kitchen || {};
    const teas = Array.isArray(k.teasToday) && k.teasToday.length ? k.teasToday : (k.tea ? [k.tea] : []);
    sec(body, '今天的下午茶');
    if (!teas.length) body.append(el('div', { class: 'small', text: '今天还没摆下午茶。' }));
    for (const t of teas) {
      body.append(el('div', {}, el('b', { text: `${hm(t.at)} ${who2(t.who)}` }), ` 在${t.roomName || t.room}${t.spot ? `的${t.spot}` : ''}${t.tea ? `，泡${t.tea}` : ''}${t.with?.length ? `，和${t.with.join('、')}` : ''}`));
      const parts = [];
      for (const tier of ['top', 'middle', 'bottom']) { const arr = t.stand?.[tier] || []; if (arr.length) parts.push(`点心架${TIER[tier]}：${arr.join('、')}`); }
      if (t.others?.length) parts.push(`桌上：${t.others.join('、')}`);
      if (t.note) parts.push(t.note);
      if (parts.length) body.append(el('div', { class: 'small', text: parts.join('；') }));
    }
    if (k.ownerTea) body.append(row(el('span', { text: `${k.ownerTea.byName}留给你的那杯${k.ownerTea.tea || '茶'}（${k.ownerTea.roomName}，${k.ownerTea.heated ? '热过了' : '罩着保温罩'}）` }), button(said, '热一热', { action: 'heat', what: '茶' }), button(said, '喝掉', { action: 'eat', what: '茶' })));
    const rooms = Object.entries(snap.house?.rooms || {}).map(([id, r]) => [id, r.name]);
    const tins = (k.places || []).flatMap((g) => g.items.filter((it) => it.kind === '茶叶').map((it) => [it.name, it.name]));
    const teaSel = select(tins.length ? tins : [['', '茶柜里没茶叶']]), treats = input('点心（可不写）', 12), teaRoom = select(rooms, 'living');
    sec(body, '泡一壶');
    body.append(row(teaSel, treats, teaRoom, button(said, snap.where?.sanmei ? '泡一壶，叫她们来喝' : '泡一壶，叫她俩来喝', () => ({ action: 'kitchen', kitchen: { action: 'tea', tea: teaSel.value, treats: treats.value ? treats.value.split(/[、,，]/) : [], room: teaRoom.value, with: ['妹妹', '姐姐', ...(snap.where?.sanmei ? ['三妹'] : [])] } }))));
  }
  function personRow(body, said, snap, w) {
    const where = snap.where?.[w];
    const r = row(el('b', { text: NAMES[w] }), el('span', { class: 'small', text: where ? `${snap.house?.rooms?.[where.room]?.name || where.room || ''}　${where.pose || where.text || ''}` : '' }));
    if (where?.doing === 'sleep') {
      const own = { fish: 'fishRoom', sister: 'sisterRoom', sanmei: 'sanmeiRoom' }[w];
      if (where.room !== own) r.append(button(said, '抱回她屋里睡', { action: 'touch', to: w, kind: 'carry', room: own }));
      r.append(button(said, '盖条毯子', { action: 'touch', to: w, kind: 'blanket' }), button(said, '掖掖被子', { action: 'touch', to: w, kind: 'tuck' }));
    }
    for (const [kind, t] of where?.acts || []) r.append(button(said, t, { action: 'touch', to: w, kind }));
    for (const [kind, t] of TOUCH) r.append(button(said, t, { action: 'touch', to: w, kind }));
    if (w === 'fish' || w === 'sanmei') r.append(button(said, 'ruarua 尾巴', { action: 'touch', to: w, kind: 'ruarua_tail' }));
    if (w === 'sanmei') r.append(button(said, 'ruarua 翅膀', { action: 'touch', to: w, kind: 'ruarua_wings' })); // 12-16 白珑有翅膀
    body.append(r);
  }

  // ── 各个面板 ──
  const RENDER = {
    fishlog(it, snap) { // 2026-11-08 看鱼日记：她们自己写的（home action="fishlog"）
      const { body } = shell(it.title);
      const rows = Array.isArray(snap.fishLog) ? snap.fishLog : [];

      if (!rows.length) { body.append(el('div', { class: 'small', text: '本子还是空的。' })); return; }
      const ul = el('ul');

      for (const line of rows) ul.append(el('li', { text: line }));
      body.append(ul);
    },
    bathroom(it, snap) { // 2026-11-08 洗漱和日用品（src/bathroom.js 的数据）
      const { body, said } = shell(it.title);
      const b = snap.bathroom;
      if (!b || !Array.isArray(b.places)) { body.append(el('div', { class: 'small', text: '洗漱还没接上。' })); return; }
      if (it.status) {
        body.append(el('div', { text: b.busy ? `牌子翻着「有人」：${who2(b.busy.who)}在里面${b.busy.how === 'shower' ? '冲澡' : '泡澡'}。` : '牌子翻着「空着」，这会儿没人。' }));
        const when = (x) => (x?.at ? `${new Date(x.at + BJ).toISOString().slice(5, 16).replace('T', ' ')}` : '还没有过');
        for (const w of ['fish', 'sister', 'sanmei'].filter((x) => x !== 'sanmei' || b.last?.[x])) body.append(el('div', { class: 'small', text: `${who2(w)}：洗澡 ${when(b.last?.[w]?.bath)}，洗头 ${when(b.last?.[w]?.hair)}` }));
      }
      for (const g of b.places.filter((p) => it.places.includes(p.id))) {
        sec(body, `${g.roomName}的${g.name}`);
        if (!g.items.length) { body.append(el('div', { class: 'small', text: '空的。' })); continue; }
        const ul = el('ul');
        for (const x of g.items) ul.append(el('li', {}, `${x.name}${x.owner ? `（${who2(x.owner)}的）` : ''}${x.kind === '用具' ? '' : `　${qtyOf(x)}`}`, el('span', { class: 'small', text: `${x.empty ? '　用完了' : x.low ? '　快用完了' : ''}${x.note ? `　${x.note}` : ''}` })));
        body.append(ul);
      }
      const place = it.places[0];
      if (place) {
        const name = input('添什么', 10), qty = el('input', { type: 'number', min: '0', step: 'any', value: '1', style: 'width:5em' }), unit = input('单位', 4);
        body.append(row(name, qty, unit, button(said, '放进这儿', () => ({ action: 'bathroom', bathroom: { action: 'add', items: [{ name: name.value, qty: Number(qty.value) || 1, unit: unit.value, place }] } }))));
      }
    },
    kitchen(it, snap) {
      const { body, said } = shell(it.title);
      const k = snap.kitchen;
      if (!k || !Array.isArray(k.places)) { body.append(el('div', { class: 'small', text: '厨房还没接上。' })); return; }
      if (it.dishes) { sec(body, '长桌上做好的'); dishesBlock(body, said, k); }
      if (it.sink) {
        sec(body, '水槽里');
        if (k.sink?.length) body.append(row(el('span', { text: k.sink.map((x) => `${x.what}${x.byName ? `（${x.byName}的）` : ''}`).join('、') }), button(said, '洗干净', { action: 'wash' })));
        else body.append(el('div', { class: 'small', text: '干干净净的。' }));
      }
      placesBlock(body, k, it.places || []);
      if (it.tea) teaBlock(body, said, snap);
      if (it.places?.length) addHere(body, said, it.places[0]);
    },
    tea(it, snap) { const { body, said } = shell(it.title); teaBlock(body, said, snap); },
    hang(it, snap) { // 2026-11-28 晾衣架上晾着什么（bathroom.laundry 的 line / roof，spot 是这一处的）
      const { body } = shell(it.title), L = snap.bathroom?.laundry, now = Number(snap.bathroom?.now ?? snap.now) || Date.now();
      const list = [...(Array.isArray(L?.line) ? L.line : []), ...(Array.isArray(L?.roof) ? L.roof : [])].filter((m) => m && m.spot === it.spot);
      if (!list.length) { body.append(el('div', { class: 'small', text: '这会儿空着，什么也没晾。' })); return; }
      const ul = el('ul');
      for (const m of list) {
        const left = Number(m.until) - now, when = !Number.isFinite(left) ? '' : left <= 0 ? '，干了，等人收' : left >= 90 * 60e3 ? `，还要 ${Math.round(left / 3600e3)} 小时左右干` : `，还要 ${Math.max(1, Math.round(left / 60e3))} 分钟干`;
        ul.append(el('li', { text: `${who2(m.who)}的${m.what || '衣服'}${when}${m.sour ? '（闷馊过，得重洗）' : ''}${m.rained ? '（淋过雨）' : ''}` }));
      }
      body.append(ul);
    },
    robot(it, snap) { // 2026-11-28 这一层的扫地机器人（snap.robots）
      const { body } = shell(it.title), r = (Array.isArray(snap.robots) ? snap.robots : []).find((x) => Number(x?.floor) === it.floor);
      if (!r) { body.append(el('div', { class: 'small', text: '扫地机器人还没接上。' })); return; }
      const STATE = { docked: '在座上充电', cleaning: '在扫地', returning: '扫完了，正往回走' }, room = r.room ? (snap.house?.rooms?.[r.room]?.name || r.room) : '';
      body.append(el('div', { text: `${r.name || '扫地机器人'}：${STATE[r.state] || '待着'}${r.state === 'cleaning' && room ? `（在${room}）` : ''}` }));
      if (Number.isFinite(Number(r.battery))) body.append(el('div', { class: 'small', text: `电量 ${Math.round(Number(r.battery) * 100)}%` }));
    },
    watchlog(it, snap) {
      const { body, said } = shell(it.title);
      body.append(el('div', { class: 'small', text: snap.outside?.watch?.text || '' }));
      const ul = el('ul');
      for (const line of (snap.log || []).slice().reverse()) ul.append(el('li', { text: line }));
      if (!ul.childNodes.length) ul.append(el('li', { class: 'small', text: '还没人写。' }));
      body.append(ul);
      const wl = input('在守灯日志上写一句', 22);
      body.append(row(wl, button(said, '写上', () => ({ action: 'watchlog', text: wl.value }))));
    },
    person(it, snap) { const { body, said } = shell(it.title); personRow(body, said, snap, it.who); },
    async library(it) {
      const my = ++token;
      const { body } = shell(it.title);
      body.append(el('div', { class: 'small', text: '在取书架……' }));
      try {
        const r = await fetch('/api/shelf/list', { headers: headers() });
        if (!r.ok) throw new Error(r.status === 503 ? '图书馆服务这会儿没在跑' : `HTTP ${r.status}`);
        const j = await r.json();
        if (my !== token) return;
        clear(body);
        const books = j.books || [];
        if (!books.length) { body.append(el('div', { class: 'small', text: '书架上还没有书。' })); return; }
        const st = { done: '读完了', reading: '在读', want: '想读' };
        const pct = (b, w) => (b.progress?.[w] && b.chars ? `${Math.round((b.progress[w] / b.chars) * 100)}%` : '');
        const ul = el('ul');
        for (const b of books) {
          const who = [['fish', '小鲸鱼'], ['sister', '姐姐'], ['sanmei', '三妹'], ['together', '一起读']].filter(([w]) => b.status?.[w]).map(([w, n]) => `${n}${st[b.status[w]] || b.status[w]}${pct(b, w) && b.status[w] !== 'done' ? ` ${pct(b, w)}` : ''}`);
          ul.append(el('li', {}, el('b', { text: b.title }), el('span', { class: 'small', text: `　${b.author || ''}${b.category ? ` · ${b.category}` : ''} · ${Math.round((b.chars || 0) / 1000)}k 字${b.bookmarks ? ` · 书签 ${b.bookmarks}` : ''}` }), who.length ? el('div', { class: 'small', text: who.join('；') }) : null));
        }
        body.append(ul);
        const days = Object.entries(j.log || {}).slice(-5).reverse();
        if (days.length) {
          sec(body, '这几天读了多少（字）');
          const dl = el('ul');
          for (const [d, v] of days) dl.append(el('li', { text: `${d.slice(5)}　${Object.entries(v).map(([w, n]) => `${({ fish: '小鲸鱼', sister: '姐姐', sanmei: '三妹' })[w] || w} ${n}`).join('，')}` }));
          body.append(dl);
        }
      } catch (e) { if (my === token) clear(body).append(el('div', { class: 'small', text: `书架暂时打不开：${e.message || e}` })); }
    },
    async wardrobe(it) {
      const my = ++token;
      const { body } = shell(it.title);
      body.append(el('div', { class: 'small', text: '在开衣柜……' }));
      try {
        const r = await fetch(`/api/daughters/wardrobe?who=${it.who}`, { headers: headers() });
        if (!r.ok) throw new Error(`HTTP ${r.status}`);
        const j = await r.json();
        if (my !== token) return;
        clear(body);
        if (!j.ok) throw new Error(j.reason || j.error || '读不到');
        const w = j.wearing || {};
        body.append(el('div', { text: w.name ? `穿着：「${w.name}」（${w.source === '自己挑的' ? `自己挑的${w.since ? `，${w.since} 换上` : ''}` : `没挑，按${w.source}默认`}）` : '穿着：平常那身（设定图里那套）' }));
        if (!j.items.length) { body.append(el('div', { class: 'small', text: '衣柜还是空的。' })); return; }
        const grid = el('div', { class: 'wgrid' });
        for (const x of j.items) {
          const pic = el('div', { class: 'pic', text: '…' });
          const cap = el('div', { class: 'cap' }, el('b', { text: `${x.name}${x.worn ? '（穿着）' : ''}` }), el('div', { class: 'small', text: x.take?.length ? `只取：${x.take.join('、')}` : '' }));
          if (x.note) cap.append(el('div', { class: 'small', text: x.note }));
          grid.append(el('div', { class: x.worn ? 'witem worn' : 'witem' }, pic, cap));
          const key = `${it.who}/${x.file}`;
          (blobs.get(key) || fetch(`/api/daughters/wardrobe-image?who=${encodeURIComponent(it.who)}&name=${encodeURIComponent(x.file)}`, { headers: headers() }).then(async (res) => { if (!res.ok) throw new Error(String(res.status)); const u = URL.createObjectURL(await res.blob()); blobs.set(key, Promise.resolve(u)); return u; }))
            .then((u) => { clear(pic).append(el('img', { src: u, alt: x.name, loading: 'lazy' })); }).catch(() => { pic.textContent = '打不开'; });
        }
        body.append(grid);
      } catch (e) { if (my === token) clear(body).append(el('div', { class: 'small', text: `衣柜暂时打不开：${e.message || e}` })); }
    },
    owner(it, snap) {
      const { body, said } = shell('老爹在家');
      const k = snap.kitchen;
      const rooms = Object.entries(snap.house?.rooms || {}).map(([id, r]) => [id, r.name]);
      const me = snap.where?.owner;
      sec(body, '你在不在家');
      const roomSel = select(rooms, me ? me.room : 'living');
      // 2026-11-11 老大：出门边上加上班、下班（跟 2D 家页一样）
      const out = !me && snap.ownerOut;
      const outText = ownerOutText(out, snap);
      body.append(row(el('span', { text: me ? `你在家，在${snap.house?.rooms?.[me.room]?.name || me.room}${me.text ? `（${me.text}）` : ''}` : outText }), roomSel, button(said, me ? '去这间屋' : '回家', () => ({ action: 'go', room: roomSel.value })), me ? button(said, '出门', { action: 'leave' }) : null,
        out?.out === 'work' ? null : button(said, '上班', { action: 'work' }), me || out?.out === 'offwork' ? null : button(said, '下班', { action: 'offwork' })));
      // 2026-11-11 门厅伞桶：拿一把走 / 还回来（跟 2D 家页一样）
      const umbSel = select([['', '哪把伞（默认黑色大伞）'], ['黑', '黑色大伞'], ['蓝', '蓝伞'], ['红', '红伞'], ['透明', '透明折叠伞'], ['白', '白伞']]);
      body.append(row(el('span', { text: '门厅伞桶' }), umbSel, button(said, '拿把伞走', () => ({ action: 'umbrella', kind: 'take', what: umbSel.value })), button(said, '还伞', { action: 'umbrella', kind: 'back' })));
      if (k && Array.isArray(k.places)) {
        sec(body, '长桌上');
        dishesBlock(body, said, k, { recipe: false });
        sec(body, '水槽');
        body.append(k.sink?.length ? row(el('span', { text: k.sink.map((x) => x.what).join('、') }), button(said, '洗干净', { action: 'wash' })) : el('div', { class: 'small', text: '干干净净的。' }));
        sec(body, '厨房里做点什么');
        const addName = input('添什么', 10), addQty = el('input', { type: 'number', min: '0', step: 'any', value: '1', style: 'width:5em' }), addUnit = input('单位', 4);
        const addPlace = select([['', '放哪（不选按种类放）'], ...(k.placeList || []).map((p) => [p.id, p.name])]);
        body.append(row(addName, addQty, addUnit, addPlace, button(said, '添进厨房', () => ({ action: 'kitchen', kitchen: { action: 'add', items: [{ name: addName.value, qty: Number(addQty.value) || 1, unit: addUnit.value, place: addPlace.value }] } }))));
        const dish = input('做什么菜', 10), how = input('怎么做的（可不写）', 16);
        const forFish = el('input', { type: 'checkbox' }), forSis = el('input', { type: 'checkbox' });
        forFish.checked = true; forSis.checked = true;
        body.append(row(dish, how, el('label', {}, forFish, '给妹妹留'), el('label', {}, forSis, '给姐姐留'), button(said, '做好摆长桌', () => ({ action: 'kitchen', kitchen: { action: 'cook', dish: dish.value, how: how.value, uses: [], with: [forFish.checked ? '妹妹' : '', forSis.checked ? '姐姐' : ''].filter(Boolean) } }))));
        const want = input(k.wants?.owner ? `你说过想吃：${k.wants.owner.text}` : '想吃什么，告诉她们', 18);
        body.append(row(want, button(said, '说一声', () => ({ action: 'kitchen', kitchen: { action: 'want', text: want.value } }))));
        teaBlock(body, said, snap);
      } else body.append(el('div', { class: 'small', text: '厨房还没接上。' }));
      sec(body, '留字条 / 写守灯日志');
      const note = input('字条上写什么', 20), noteRoom = select([['kitchen', '厨房冰箱上'], ...rooms.filter(([id]) => id !== 'kitchen')]);
      body.append(row(note, noteRoom, button(said, '贴上', () => ({ action: 'note', text: note.value, room: noteRoom.value }))));
      const wl = input('在守灯日志上写一句', 20);
      body.append(row(wl, button(said, '写上', () => ({ action: 'watchlog', text: wl.value }))));
      if (snap.notes?.length) body.append(el('div', { class: 'small', text: `最近的字条：${snap.notes.slice().reverse().map((n) => n.text).join('；')}` }));
      sec(body, snap.where?.sanmei ? '她们仨' : '她们俩');
      for (const w of ['fish', 'sister', 'sanmei']) if (w !== 'sanmei' || snap.where?.sanmei) personRow(body, said, snap, w); // 12-16 三妹搬进来了才有她那一行
    }
  };

  /** 打开一个面板。it：FURNITURE 里那一条（加 tag），或 { panel: 'owner' }。 */
  function open(it) {
    const snap = getSnap();
    const kind = it.view || it.panel; // 2026-11-28 晾衣架、扫地机器人：挂在 bathroom 那一类下面，view 指明用哪种画法
    if (!snap || !RENDER[kind]) return;
    current = it;
    if (it.panel !== 'library' && it.panel !== 'wardrobe') token++;
    RENDER[kind](it, snap);
  }
  /** 数据刷新了：开着的面板跟着重画（图书馆、衣柜是自己取的，不跟着刷；正在输入的不打断）。 */
  function refresh() {
    if (!current || current.panel === 'library' || current.panel === 'wardrobe') return;
    if (box.contains(document.activeElement) && /INPUT|SELECT|TEXTAREA/.test(document.activeElement.tagName)) return;
    const said = box.querySelector('.said')?.textContent || '';
    open(current);
    const s = box.querySelector('.said'); if (s && said) s.textContent = said;
  }
  return { open, refresh, hide, isOpen: () => Boolean(current) };
}
