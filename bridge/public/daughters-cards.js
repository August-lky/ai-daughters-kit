// 全部区块页（daughters.html）和器官详情页（organ.html）共用的小工具、卡片框架和各块的画法（2026-11-11 从 daughters.html 原样抽出来）。
// 唯一源头是这个文件：改完跑 node scripts/sync-daughters-cards.mjs，原样抄进两页的 <script data-daughters-cards>。
// 不用 <script src>：桥接的令牌闸门要请求头，脚本请求带不了（同 nav.js）。这里的顶层声明两页后面的脚本直接用，后面的脚本别再声明同名的。
'use strict';
// ───────────────────────── 小工具 ─────────────────────────
const store = {
  get(k){ try { return localStorage.getItem(k); } catch { return null; } },
  set(k, v){ try { localStorage.setItem(k, v); } catch { /* 读不到存储也能用 */ } },
  del(k){ try { localStorage.removeItem(k); } catch { /* 同上 */ } }
};
(function(){ // ?token= 进来存起来并从地址栏抹掉（同 console.html）
  const qs = new URLSearchParams(location.search);
  const t = qs.get('token');
  if (t) { store.set('consoleToken', t); qs.delete('token'); history.replaceState({}, '', location.pathname + (qs.toString() ? '?' + qs : '') + location.hash); }
})();
const tokenHeaders = () => { const t = store.get('consoleToken'); return t ? {'x-console-token': t} : {}; };

const h = (tag, a, ...kids) => {
  const el = document.createElement(tag);
  if (a) for (const [k, v] of Object.entries(a)) {
    if (v == null || v === false) continue;
    if (k === 'class') el.className = v;
    else if (k === 'text') el.textContent = v;
    else if (k === 'style') el.style.cssText = v;
    else if (k.startsWith('on')) el.addEventListener(k.slice(2), v);
    else el.setAttribute(k, v === true ? '' : v);
  }
  for (const kid of kids.flat(3)) { if (kid == null || kid === false) continue; el.append(kid.nodeType ? kid : document.createTextNode(String(kid))); }
  return el;
};
const NS = 'http://www.w3.org/2000/svg';
const sv = (tag, a, ...kids) => {
  const el = document.createElementNS(NS, tag);
  if (a) for (const [k, v] of Object.entries(a)) if (v != null) el.setAttribute(k, v);
  for (const kid of kids.flat()) if (kid != null) el.append(kid.nodeType ? kid : document.createTextNode(String(kid)));
  return el;
};
const clear = (el) => { while (el.firstChild) el.removeChild(el.firstChild); return el; };
const $ = (s, r = document) => r.querySelector(s);
// 2026-12-15 加了三妹（sanmei，GPT 做的，程序在 sanmei/）：第一步只接了 QQ 聊天，没有身体、激素、家、睡眠。
// 2026-12-16 白珑有身体了（sanmei/body-tick.mjs）：身体和心情、各器官、睡眠、在外面玩跟姐妹俩一样去拉、一样画；
// 她确实没有来源的块（抖音、余温、看病、舌头……）后端回一句具体原因，这里照常显示成灰字。没有的只剩实时流（NO_LIVE）、操作按钮、回收站。
const WHO = ['fish', 'sister', 'sanmei'];
const NAME = {fish: '小鲸鱼', sister: '克劳德', sanmei: '白珑'}; // 2026-12-16 老大：按钮和标题用她们自己的名字；三妹改了 QQ 昵称会跟着换（见 renderSanmeiNow）
const ICON = {fish: '🐳', sister: '📖', sanmei: '🐉'};
const NO_LIVE = {sanmei: '白珑没有实时流：她用本机 Codex，想的过程不采集；想了几回、成没成看上面和「运行情况」。'}; // 谁没有实时流（同后端 src/daughters-sanmei.js 的 SANMEI_WHY.live）
const BODY_WHO = WHO.slice(); // 有身体的（器官详情页认这几位；2026-12-16 白珑也有了）

let SKEW = 0; // 本机时钟比真实时间快多少毫秒（meta 里给）
const bjParts = (ms) => {
  const d = new Date(ms - SKEW + 8 * 3600e3);
  return {y: d.getUTCFullYear(), mo: d.getUTCMonth() + 1, d: d.getUTCDate(), h: d.getUTCHours(), mi: d.getUTCMinutes(), s: d.getUTCSeconds()};
};
const p2 = (n) => String(n).padStart(2, '0');
const fmtTime = (ms) => { if (!ms) return '—'; const p = bjParts(ms); return `${p2(p.h)}:${p2(p.mi)}`; };
const fmtTimeS = (ms) => { if (!ms) return '—'; const p = bjParts(ms); return `${p2(p.h)}:${p2(p.mi)}:${p2(p.s)}`; };
const fmtDT = (ms) => { if (!ms) return '—'; const p = bjParts(ms); const today = bjParts(Date.now()); return (p.d === today.d && p.mo === today.mo ? '' : `${p.mo}月${p.d}日 `) + `${p2(p.h)}:${p2(p.mi)}`; };
const dur = (ms) => {
  const m = Math.round(Math.abs(ms) / 60e3);
  if (m < 1) return '不到 1 分钟';
  if (m < 90) return `${m} 分钟`;
  const hh = m / 60;
  return hh < 48 ? `${hh.toFixed(1).replace(/\.0$/, '')} 小时` : `${Math.round(hh / 24)} 天`;
};
const ago = (ms) => (ms ? `${dur(Date.now() - ms)}前` : '—');
const until = (ms) => (ms ? (ms > Date.now() ? `还有 ${dur(ms - Date.now())}` : '已经过了') : '');
const num = (v, d = 2) => (Number.isFinite(+v) ? (+v).toFixed(d).replace(/\.?0+$/, '') : '—');
const unavail = (r, fallback = '暂时读不到') => h('div', {class: 'dim', text: (r && r.reason) || fallback});

// ───────────────────────── 请求 ─────────────────────────
function banner(msg) { const b = $('#banner'); if (!msg) { b.style.display = 'none'; return; } b.style.display = 'block'; clear(b).append(msg + ' ', h('a', {href: '#', text: '重新填令牌', onclick: (e) => { e.preventDefault(); askToken(); }})); }
function askToken() { const t = prompt('请输入访问令牌：'); if (t) { store.set('consoleToken', t.trim()); location.reload(); } }
async function api(path, body) {
  try {
    const res = await fetch(path, body ? {method: 'POST', headers: {'content-type': 'application/json', ...tokenHeaders()}, body: JSON.stringify(body)} : {headers: tokenHeaders()});
    if (res.status === 403 || res.status === 401) { banner('令牌没填或不对。'); return {ok: false, reason: '暂时读不到：令牌不对', status: res.status}; }
    banner('');
    const j = await res.json().catch(() => null);
    return j || {ok: false, reason: `暂时读不到：回了 ${res.status}`};
  } catch (e) { return {ok: false, reason: '暂时读不到：连不上桥接（它可能在重启）'}; }
}

// ───────────────────────── 卡片框架 ─────────────────────────
function card(who, title) {
  const meta = h('span', {class: 'meta'});
  const body = h('div', {class: 'cbody'});
  const el = h('section', {class: 'card'}, h('div', {class: 'chead'}, h('h2', {}, h('span', {class: 'who-' + who, text: `${ICON[who]} ${NAME[who]}`}), ` · ${title}`), meta), body);
  return {el, body, setMeta(src, at) { meta.textContent = [src ? `来源：${src}` : '', at ? `更新于 ${fmtTime(at)}` : ''].filter(Boolean).join(' · '); }};
}
function mkRow(id, build) { // 一行一人一张卡（小鲸鱼 | 姐姐 | 三妹）；三位时加 cols-3，样式里排三栏
  const row = h('div', {class: 'row' + (WHO.length > 2 ? ' cols-' + WHO.length : ''), id});
  const cards = {};
  for (const who of WHO) { const c = build(who); cards[who] = c; row.append(h('div', {class: 'cell', 'data-who': who}, c.el)); }
  return {row, cards};
}

// ───────────────────────── 图（内联 SVG） ─────────────────────────
function lineChart({series, t0, t1, y0 = 0, y1 = 1, marks = [], bands = [], base = null, W = 640, H = 170, yFmt = (v) => num(v, 1)}) {
  const L = 34, R = 8, T = 8, B = 20;
  const x = (t) => L + (W - L - R) * Math.max(0, Math.min(1, (t - t0) / (t1 - t0 || 1)));
  const y = (v) => T + (H - T - B) * (1 - Math.max(0, Math.min(1, (v - y0) / (y1 - y0 || 1))));
  const s = sv('svg', {class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img'});
  for (const b of bands) s.append(sv('rect', {x: x(b[0]), y: T, width: Math.max(1, x(b[1]) - x(b[0])), height: H - T - B, fill: 'currentColor', opacity: '.07'}));
  for (let i = 0; i <= 4; i++) {
    const v = y0 + (y1 - y0) * i / 4;
    s.append(sv('line', {x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'currentColor', opacity: '.12'}), sv('text', {x: L - 4, y: y(v) + 3, 'text-anchor': 'end'}, yFmt(v)));
  }
  // x 轴：每 4 小时一个刻度（按北京时间整点）
  const startBj = t0 - SKEW + 8 * 3600e3;
  let tick = Math.ceil(startBj / (4 * 3600e3)) * 4 * 3600e3 - 8 * 3600e3 + SKEW;
  for (; tick <= t1; tick += 4 * 3600e3) s.append(sv('line', {x1: x(tick), x2: x(tick), y1: T, y2: H - B, stroke: 'currentColor', opacity: '.1'}), sv('text', {x: x(tick), y: H - 6, 'text-anchor': 'middle'}, fmtTime(tick)));
  if (base !== null) s.append(sv('line', {x1: L, x2: W - R, y1: y(base), y2: y(base), stroke: 'currentColor', opacity: '.35', 'stroke-dasharray': '4 3'}));
  for (const m of marks) s.append(sv('line', {x1: x(m.t), x2: x(m.t), y1: T, y2: H - B, stroke: m.color || '#c0562b', 'stroke-width': 1.2, 'stroke-dasharray': '2 2', opacity: '.75'}, sv('title', {}, m.label || '')));
  for (const se of series) {
    const pts = se.points.filter((p) => p[1] != null && Number.isFinite(+p[1]));
    if (pts.length === 0) continue;
    const d = pts.map((p, i) => `${i ? 'L' : 'M'}${x(p[0]).toFixed(1)},${y(p[1]).toFixed(1)}`).join('');
    s.append(sv('path', {d, fill: 'none', stroke: se.color, 'stroke-width': se.w || 1.6, 'stroke-linejoin': 'round'}, sv('title', {}, se.name || '')));
    if (pts.length === 1) s.append(sv('circle', {cx: x(pts[0][0]), cy: y(pts[0][1]), r: 2.5, fill: se.color}));
  }
  // 2026-11-01 老大：「鼠标放上去也没有任何东西出来」——虚线只有 1 像素、又被曲线盖着，几乎指不中。
  // 每条标记上面再盖一条 12 像素宽的透明线（画在曲线之后），指上去马上浮出说明，不等浏览器自带提示的延迟
  for (const m of marks) {
    const hit = sv('line', {x1: x(m.t), x2: x(m.t), y1: T, y2: H - B, stroke: 'transparent', 'stroke-width': 12, 'pointer-events': 'stroke', style: 'cursor:help'}, sv('title', {}, m.label || ''));
    hit.addEventListener('mouseenter', (ev) => chartTip(m.label, ev));
    hit.addEventListener('mousemove', (ev) => chartTip(m.label, ev));
    hit.addEventListener('mouseleave', () => chartTip(''));
    s.append(hit);
  }
  return s;
}
function chartTip(text, ev) {
  let tip = document.getElementById('chartTip');
  if (!tip) { tip = h('div', {id: 'chartTip', class: 'chart-tip'}); document.body.append(tip); }
  if (!text) { tip.style.display = 'none'; return; }
  tip.textContent = text;
  tip.style.display = 'block';
  tip.style.left = `${Math.min(ev.clientX + 12, innerWidth - tip.offsetWidth - 8)}px`;
  tip.style.top = `${ev.clientY + 14}px`;
}
const PALETTE = ['#2a9d8f', '#e07a3a', '#7b61c9', '#c0392b', '#3f7fbf', '#8a9a3c', '#d1578f', '#6b776f', '#b7791f', '#2f6f4f', '#a35d3c', '#4b4bb5', '#17a2b8', '#a0522d'];

// ───────────────────────── 各块的画法 ─────────────────────────
const DATA = {fish: {}, sister: {}, sanmei: {}}; // 最近一次拿到的数据
let META = null;

// 1. 此刻
const LIVE = {fish: null, sister: null, sanmei: null};
/** 2026-12-15 三妹的「此刻」：在不在线、最近活动、昵称签名心情、模型、最近一小时想了几回、最近 15 条聊天（按会话分，只标私聊 / 群，不带号码）。 */
function renderSanmeiNow(c) {
  const d = DATA.sanmei.now;
  const b = clear(c.nowBody);
  if (!d || d.ok === false) { b.append(unavail(d, d && d.reason)); return; }
  const on = d.online || {};
  const kv = h('dl', {class: 'kv'});
  kv.append(h('dt', {text: '在不在线'}), h('dd', {}, h('span', {class: 'badge ' + (on.ok === true ? 'ok' : on.ok === false ? 'bad' : 'warn'), text: on.ok === true ? '在线' : on.ok === false ? '不在线' : '说不准'}), on.reason ? h('span', {class: 'dim', text: ' ' + on.reason}) : null));
  // 2026-12-16 白珑有身体了：醒着还是睡着（她身体按困意和闲着算的）、在家里哪
  if (typeof d.awake === 'boolean') {
    const sl = d.sleep;
    const wk = d.woke && d.woke.at && Date.now() - d.woke.at < 3 * 3600e3 ? `（${fmtTime(d.woke.at)} ${d.woke.why || '醒了'}${d.woke.from ? `，${fmtTime(d.woke.from)} 睡着的` : ''}）` : '';
    kv.append(h('dt', {text: '状态'}), h('dd', {}, h('span', {class: 'badge ' + (d.awake ? 'ok' : 'sleep'), text: d.awake ? '醒着' : '睡着'}),
      !d.awake && sl ? ` ${sl.reason || '睡着'}，从 ${fmtDT(sl.since)} 起（${ago(sl.since)}）；睡够了、憋醒了或有人找她就醒` : (d.awake && wk ? h('span', {class: 'dim', text: ' ' + wk}) : null)));
  }
  const hm = d.home;
  if (hm) kv.append(h('dt', {text: '在家里'}), h('dd', {}, hm.ok ? [hm.place || '—', hm.text && hm.text !== hm.place ? ` · ${hm.text}` : '', hm.busy ? h('span', {class: 'badge warn', style: 'margin-left:6px', text: `${hm.busy.what}，到 ${fmtTime(hm.busy.until)}`}) : null, hm.at ? h('span', {class: 'dim', text: `（${ago(hm.at)}报的）`}) : null] : h('span', {class: 'dim', text: hm.reason || '暂时读不到'})));
  kv.append(h('dt', {text: '最近活动'}), h('dd', {text: d.lastActiveAt ? `${fmtDT(d.lastActiveAt)}（${ago(d.lastActiveAt)}）` : '还没有'}));
  if (d.startedAt) kv.append(h('dt', {text: '这次起来'}), h('dd', {text: `${fmtDT(d.startedAt)}（${ago(d.startedAt)}）`}));
  const pf = d.profile || {};
  if (pf.nickname && pf.nickname !== NAME.sanmei) { // 她自己改了名字：按钮跟着换
    NAME.sanmei = pf.nickname;
    document.querySelectorAll('button[data-m="sanmei"]').forEach((el) => { el.textContent = pf.nickname; });
  }
  kv.append(h('dt', {text: '昵称'}), h('dd', {text: pf.nickname || '—'}));
  kv.append(h('dt', {text: '签名'}), h('dd', {}, pf.signature ? pf.signature : h('span', {class: 'dim', text: '（空的）'})));
  kv.append(h('dt', {text: '心情'}), h('dd', {}, pf.mood ? pf.mood : h('span', {class: 'dim', text: '（还没记）'})));
  kv.append(h('dt', {text: '模型'}), h('dd', {text: `${d.model || '—'} · 思考强度 ${d.effort || '—'}`}));
  const hr = (d.thinks && d.thinks.hour) || {};
  kv.append(h('dt', {text: '最近一小时'}), h('dd', {text: `想好了 ${hr.done || 0} 回，没想出来 ${hr.failed || 0} 回${hr.skipped ? `，到上限没回 ${hr.skipped} 回` : ''}${d.maxCallsPerHour ? `（一小时最多 ${d.maxCallsPerHour} 回）` : ''}`}));
  b.append(kv);
  const ch = d.chats || {};
  b.append(h('div', {class: 'sub', text: `最近的聊天（最近 ${ch.count || 0} 条，按会话分，新的会话在上）`}));
  if (!(ch.sessions || []).length) { b.append(h('div', {class: 'dim small', text: '还没有聊天记录'})); return; }
  b.append(h('div', {class: 'scroll'}, ch.sessions.map((s) => h('div', {class: 'box small'},
    h('div', {}, h('span', {class: 'badge' + (s.kind === 'private' ? ' ok' : ''), text: s.kind === 'private' ? '私聊' : s.kind === 'group' ? '群' : '别处'}), ' ', h('b', {text: s.label || '—'}), h('span', {class: 'dim', text: s.lastAt ? `  · ${ago(s.lastAt)}` : ''})),
    (s.messages || []).map((m) => h('div', {class: m.silent ? 'dim' : ''}, h('span', {class: 'dim', text: fmtTime(m.at) + '  '}), m.me ? h('b', {text: m.who + '：'}) : (m.who + '：'), m.text))))));
  b.append(h('div', {class: 'dim small', style: 'margin-top:4px', text: 'QQ 号、群号不显示；群用四位代号区分，文字里五位以上的数字串都打了码。'}));
}
function renderNow(who, c) {
  if (who === 'sanmei') { renderSanmeiNow(c); return; } // 2026-12-15 三妹的此刻单独画
  const d = DATA[who].now;
  const b = c.nowBody;
  clear(b);
  if (!d || d.ok === false) { b.append(unavail(d, d && d.reason)); return; }
  const sleeping = d.awake === false;
  const nextWake = d.nextOwnerWakeAt || d.nextHeartbeatAt || 0;
  const kv = h('dl', {class: 'kv'});
  kv.append(h('dt', {text: '状态'}), h('dd', {}, h('span', {class: 'badge ' + (sleeping ? 'sleep' : 'ok'), text: sleeping ? '睡着' : '醒着'}),
    sleeping && d.sleep ? (d.sleep.natural ? ' 睡到自然醒（最长到 ' + fmtDT(d.sleep.until) + '）' + (d.sleep.reason ? ` · ${d.sleep.reason}` : '') : ` 睡到 ${fmtDT(d.sleep.until)}（${until(d.sleep.until)}）${d.sleep.reason ? ` · ${d.sleep.reason}` : ''}`) : '',
    d.paused ? h('span', {class: 'badge warn', style: 'margin-left:6px', text: '桥接暂停中'}) : null,
    d.live === false ? h('span', {class: 'badge warn', style: 'margin-left:6px', text: '她的进程没回应，下面是存档里的状态'}) : null));
  kv.append(h('dt', {text: '下次自己醒'}), h('dd', {text: nextWake ? `${fmtDT(nextWake)}（${until(nextWake) || ago(nextWake)}）` : '暂时读不到（还没排上）'}));
  const cur = d.current;
  kv.append(h('dt', {text: '此刻在'}), h('dd', {}, cur ? [cur.label || cur.key || '—', cur.busy ? h('span', {class: 'badge warn', style: 'margin-left:6px', text: cur.busyReason || '这一轮还没说完'}) : h('span', {class: 'dim', text: '（闲着）'}), cur.since ? h('span', {class: 'dim', text: ` · 从 ${fmtTime(cur.since)} 起`}) : null] : h('span', {class: 'dim', text: '没有正在跑的会话'})));
  if (d.resting) kv.append(h('dt', {text: '歇着'}), h('dd', {text: `她那边刚出过错，歇到 ${fmtTime(d.resting.until)}`}));
  b.append(kv);
  const q = d.queued || {};
  const qs = [];
  for (const n of q.wakeNotes || []) qs.push(`留话${n.label ? `（${n.label}）` : ''}：${n.text}`);
  for (const w of q.pendingWakes || []) qs.push(`排队的唤醒（${w.label || w.key}）：${(w.reasons || []).join('、') || '等着'}`);
  if (q.held) qs.push(`压着没发的（${q.held.to}）：${q.held.lines.join(' / ')}`);
  if (q.note) qs.push(`存档里的妈妈留言：${q.note}`);
  b.append(h('div', {class: 'sub', text: '排队中的'}), qs.length ? h('div', {class: 'box small'}, qs.map((t) => h('div', {text: t}))) : h('div', {class: 'dim small', text: '没有排队的留话和唤醒'}));
  if (Array.isArray(d.sessions) && d.sessions.length) {
    b.append(h('div', {class: 'sub', text: '各会话'}));
    const tb = h('table', {}, h('tr', {}, ['会话', '状态', '最近回复', '未读', '下次自己醒'].map((t) => h('th', {text: t}))));
    for (const s of d.sessions.slice(0, 8)) tb.append(h('tr', {}, h('td', {text: s.label || s.key}), h('td', {text: s.busy ? (s.busyReason || '忙') : '闲'}), h('td', {text: s.lastAiReplyAt ? ago(s.lastAiReplyAt) : '—'}), h('td', {text: String(s.unread || 0)}), h('td', {text: s.proactiveDueAt ? fmtTime(s.proactiveDueAt) : '—'})));
    b.append(tb);
  }
}
function buildLive(who) {
  if (NO_LIVE[who]) return h('div', {class: 'dim small', style: 'margin-top:8px', text: NO_LIVE[who]}); // 2026-12-15 三妹
  const state = h('span', {class: 'dim', text: '连接中…'});
  const follow = h('input', {type: 'checkbox', checked: true});
  const list = h('div', {class: 'livelist'});
  const pins = h('div', {class: 'pins'});
  const L = {who, entries: [], nodes: new Map(), dirty: new Set(), list, state, follow, pins, stop: false};
  list.addEventListener('scroll', () => { const atEnd = list.scrollHeight - list.scrollTop - list.clientHeight < 30; if (!atEnd && follow.checked) follow.checked = false; else if (atEnd && !follow.checked) follow.checked = true; });
  const head = h('div', {class: 'livehead'}, h('b', {text: who === 'sister' ? '说出口的话 · 工具 · 正在想' : '思考 · 文字 · 工具'}), state, h('span', {class: 'sp'}), h('label', {class: 'small'}, follow, ' 跟着滚'), h('button', {class: 'ghost small', type: 'button', text: '清空显示', onclick: () => { L.entries = []; L.nodes.clear(); clear(list); renderPins(L); }}));
  LIVE[who] = L;
  return h('div', {}, h('div', {class: 'sub', text: '实时'}), pins, h('div', {class: 'live'}, head, list), who === 'sister' ? h('div', {class: 'dim small', style: 'margin-top:4px', text: '姐姐这一栏只显示她说出口的话、调了什么工具和成败、「正在想」多久；她的思考内容不采集。'}) : h('div', {class: 'dim small', style: 'margin-top:4px', text: '思考是 DeepSeek 公开返回的推理；只放内存里，桥接一重启就清空，不落盘。'}));
}
function entryEl(e) {
  const t = h('span', {class: 't', text: fmtTimeS(e.t)});
  switch (e.kind) {
    case 'turn-start': return h('div', {class: 'ent div'}, t, '开始一轮', e.label ? ` · ${e.label}` : '');
    case 'turn-end': return h('div', {class: 'ent div'}, t, `这一轮结束${e.text ? `（${e.text}）` : ''}`);
    case 'think': return h('div', {class: 'ent think'}, t, h('b', {text: '思考'}), e.open ? h('span', {class: 'dim small', text: ' …还在想'}) : null, h('span', {class: 'txt', text: e.text || ''}));
    case 'thinking': {
      const el = h('div', {class: 'ent thinking' + (e.open ? ' open' : ''), 'data-t': e.t}, t, h('span', {class: 'thk', text: e.open ? `正在想…（已 ${Math.max(0, Math.round((Date.now() - e.t) / 1000))} 秒）` : `想了 ${e.secs ?? 0} 秒`}));
      return el;
    }
    case 'text': return h('div', {class: 'ent text'}, t, h('b', {text: '写下 '}), h('span', {class: 'txt', text: e.text || ''}));
    case 'tool-call': return h('div', {class: 'ent tool'}, t, h('span', {class: 'nm', text: e.name || e.fullName || '工具'}), e.send ? h('span', {class: 'dim small', text: ' 发送'}) : null, ' ', h('span', {class: 'args', text: e.args || ''}),
      e.done ? h('span', {class: 'st ' + (e.ok ? 'okc' : 'badc'), text: e.ok ? '成功' : '失败'}) : h('span', {class: 'st run', text: '进行中…'}));
    case 'tool-result': return e.ok ? null : h('div', {class: 'ent err'}, t, `${e.name || '工具'} 失败${e.text ? `：${e.text}` : ''}`);
    case 'sent': return h('div', {class: 'ent sent'}, t, h('b', {text: '发出 '}), e.to ? h('span', {class: 'dim small', text: `→ ${e.to} `}) : null, h('span', {class: 'txt', text: e.text || ''}));
    case 'unsaid': return h('div', {class: 'ent unsaid'}, t, h('b', {text: '没说出口 '}), h('span', {class: 'txt', text: e.text || ''}));
    default: return h('div', {class: 'ent note'}, t, e.text || e.kind);
  }
}
function renderPins(L) {
  clear(L.pins);
  const last = (k) => { for (let i = L.entries.length - 1; i >= 0; i--) if (L.entries[i].kind === k) return L.entries[i]; return null; };
  const s = last('sent'), u = last('unsaid');
  L.pins.append(s ? h('div', {class: 'pin s'}, h('span', {class: 'dim small', text: `刚发出 ${fmtTimeS(s.t)}${s.to ? ` → ${s.to}` : s.label ? ` · ${s.label}` : ''}：`}), s.text) : h('div', {class: 'pin s dim small', text: '刚发出的消息：这次连上以后还没有'}),
    u ? h('div', {class: 'pin u'}, h('span', {class: 'dim small', text: `没说出口 ${fmtTimeS(u.t)}：`}), u.text) : h('div', {class: 'pin u dim small', text: '没说出口的：这次连上以后还没有'}));
}
function placeEntry(L, e) {
  const el = entryEl(e);
  const old = L.nodes.get(e.id);
  if (old) { if (el) old.replaceWith(el); else old.remove(); } else if (el) L.list.append(el);
  if (el) L.nodes.set(e.id, el); else L.nodes.delete(e.id);
}
let rafPending = false;
function flushLive() {
  rafPending = false;
  for (const who of WHO) {
    const L = LIVE[who]; if (!L) continue;
    for (const id of L.dirty) { const e = L.entries.find((x) => x.id === id); if (e) placeEntry(L, e); }
    L.dirty.clear();
    while (L.entries.length > 400) { const o = L.entries.shift(); L.nodes.get(o.id)?.remove(); L.nodes.delete(o.id); }
    if (L.follow.checked) L.list.scrollTop = L.list.scrollHeight;
  }
}
const scheduleFlush = () => { if (!rafPending) { rafPending = true; requestAnimationFrame(flushLive); } };
function liveEvent(who, ev, data) {
  const L = LIVE[who];
  if (ev === 'snapshot') { L.entries = (data.entries || []).slice(-400); L.nodes.clear(); clear(L.list); for (const e of L.entries) placeEntry(L, e); renderPins(L); if (L.follow.checked) L.list.scrollTop = L.list.scrollHeight; return; }
  if (ev === 'add') { L.entries.push(data); L.dirty.add(data.id); if (data.kind === 'sent' || data.kind === 'unsaid') renderPins(L); scheduleFlush(); return; }
  const e = L.entries.find((x) => x.id === data.id);
  if (!e) return;
  if (ev === 'delta') { e.text = data.full !== undefined ? data.full : (e.text || '') + data.text; L.dirty.add(e.id); scheduleFlush(); }
  else if (ev === 'update') { Object.assign(e, data); L.dirty.add(e.id); scheduleFlush(); }
}
async function connectLive(who) { // 用 fetch 读 SSE：令牌放请求头，不放地址栏
  const L = LIVE[who];
  if (!L) return; // 2026-12-15 没有实时区的（三妹）不连
  while (!L.stop) {
    let wait = 3000;
    try {
      L.state.textContent = '连接中…';
      const res = await fetch(`/api/live/${who}`, {headers: tokenHeaders()});
      if (!res.ok || !res.body) { L.state.textContent = res.status === 403 ? '令牌不对' : `连不上（${res.status}）`; wait = 8000; }
      else {
        L.state.textContent = '已连上';
        const reader = res.body.getReader(); const dec = new TextDecoder(); let buf = '';
        for (;;) {
          const {value, done} = await reader.read();
          if (done) break;
          buf += dec.decode(value, {stream: true});
          let i;
          while ((i = buf.indexOf('\n\n')) >= 0) {
            const block = buf.slice(0, i); buf = buf.slice(i + 2);
            let ev = 'message'; let data = '';
            for (const line of block.split('\n')) { if (line.startsWith('event:')) ev = line.slice(6).trim(); else if (line.startsWith('data:')) data += line.slice(5).trim(); }
            if (!data) continue;
            let obj; try { obj = JSON.parse(data); } catch { continue; }
            if (ev === 'offline') { L.state.textContent = obj.reason || '她的进程没有回应'; wait = 8000; } else liveEvent(who, ev, obj);
          }
        }
        if (L.state.textContent === '已连上') L.state.textContent = '断开了，重连中…';
      }
    } catch { L.state.textContent = '断开了，重连中…'; }
    await new Promise((r) => setTimeout(r, wait));
  }
}
setInterval(() => { // 「正在想（已 N 秒）」每秒走字
  for (const el of document.querySelectorAll('.ent.thinking.open')) { const t = +el.getAttribute('data-t'); const s = $('.thk', el); if (s) s.textContent = `正在想…（已 ${Math.max(0, Math.round((Date.now() - t) / 1000))} 秒）`; }
}, 1000);

// 2. 身体和心情
function barRow(name, v, max, fmt) { return h('div', {class: 'bar1'}, h('span', {class: 'nm', text: name}), h('span', {class: 'tr'}, h('span', {class: 'fl', style: `display:block;width:${Math.max(0, Math.min(1, v / max)) * 100}%`})), h('span', {class: 'vl', text: fmt ? fmt(v) : num(v)})); }
const HIDE_HORMONE = {fish: new Set(), sister: new Set(), sanmei: new Set()};
const DEFAULT_ON = ['sleepy', 'longingOwner', 'longingSister', 'longingFish', 'longingSanmei', 'stress', 'security', 'boredom', 'curiosity']; // 2026-12-16 想念按人拆开：家里每一位各一条线
function renderBody(who, c) {
  const d = DATA[who].body;
  const b = clear(c.body);
  if (!d) { b.append(unavail(null)); return; }
  const m = d.mood || {};
  b.append(h('div', {class: 'sub', 'data-sec': 'mood', text: '心情'}));
  if (!m.ok) b.append(unavail(m));
  else {
    b.append(h('div', {style: 'display:flex;gap:16px;align-items:center;flex-wrap:wrap'}, h('div', {}, h('div', {class: 'big', text: String(m.score)}), h('div', {class: 'dim small', text: `${m.word}（平常 ${m.base}）`})),
      h('div', {class: 'bars', style: 'flex:1;min-width:220px'}, (m.dims || []).map((x) => barRow(x.name, x.value, 10)))));
    if (m.reason) b.append(h('div', {class: 'felt', text: m.reason}));
    const now = Date.now(); const pts = (m.curve || []).map((p) => [p.at, p.mood]);
    if (pts.length >= 2) b.append(lineChart({series: [{name: '心情', color: 'var(--accent)', points: pts}], t0: Math.max(now - 24 * 3600e3, pts[0][0] - 600e3), t1: now, y0: 0, y1: 100, base: m.base, yFmt: (v) => String(Math.round(v)), H: 140}));
    if ((m.recent || []).length) b.append(h('details', {}, h('summary', {class: 'small dim', text: `最近 ${m.recent.length} 次变化`}), h('div', {class: 'box small'}, m.recent.map((r) => h('div', {}, `${fmtDT(r.at)}  ${r.mood}（${r.delta > 0 ? '+' : ''}${r.delta}）${r.reason ? `  ${r.reason}` : ''}`)))));
    c.mood.setMeta(m.source, m.updatedAt);
  }
  const hm = d.hormones || {};
  b.append(h('div', {class: 'sub', 'data-sec': 'hormone', text: '激素'}));
  if (!hm.ok) { b.append(unavail(hm)); return; }
  b.append(h('div', {class: 'small'}, h('span', {class: 'badge ' + (hm.enabled ? 'ok' : 'warn'), text: hm.enabled ? (who === 'sanmei' ? '在用：她身上的感觉、困不困按它算' : '在用：想找人、犯困、自然醒都按它') : '关着'}), hm.asleep ? ' · 现在在睡' : ''));
  if (hm.felt) b.append(h('div', {class: 'felt', text: `她现在的感受句：${hm.felt}`}));
  b.append(h('div', {class: 'dim small', text: '心里的量（不是真激素，是程序按她碰到的事算的「想念、委屈、好奇」这些；11-26 起按 lv2 算）。鼠标停在名字上看说明。'}));
  b.append(h('div', {class: 'bars'}, (hm.keys || []).map((k) => { const row = barRow(k.name, hm.now[k.key] ?? 0, 1, (v) => num(v, 2)); if (k.what) row.title = k.what; return row; })));
  if ((hm.keys || []).some((k) => k.what)) b.append(h('details', {}, h('summary', {class: 'small dim', text: '这几样各是什么'}), h('div', {class: 'box small'}, hm.keys.filter((k) => k.what).map((k) => h('div', {}, h('b', {text: k.name + '：'}), k.what)))));
  if ((hm.body || []).length) {
    b.append(h('div', {class: 'sub', 'data-sec': 'hormone-body', text: '身体里的激素（身体核心算的，相对水平 0～1，0.5 左右算平常）'}));
    b.append(h('div', {class: 'box small'}, hm.body.map((x) => h('div', {class: 'organ-item'},
      h('div', {class: 'organ-head'}, h('b', {text: x.name}), h('span', {class: 'dim small', text: pcn(x.v)})),
      h('div', {text: '管什么：' + x.what}),
      (x.why || []).length ? h('div', {class: 'dim', text: '现在为什么：' + x.why.map((w) => `${w.k} ${w.v > 0 ? '+' : ''}${num(w.v, 2)}`).join('、')}) : null))));
  }
  const now = Date.now(); const hid = HIDE_HORMONE[who];
  const keys = hm.keys || [];
  if (!c.hormInit) { c.hormInit = true; for (const k of keys) if (!DEFAULT_ON.includes(k.key)) hid.add(k.key); }
  const legend = h('div', {class: 'legend'});
  const chartBox = h('div', {});
  const drawChart = () => {
    clear(chartBox);
    const series = keys.map((k, i) => ({key: k.key, name: k.name, color: PALETTE[i % PALETTE.length], points: (hm.points || []).map((p) => [p.t, p.lv[k.key]])})).filter((s) => !hid.has(s.key));
    const bands = []; let from = null;
    for (const p of hm.points || []) { if (p.asleep && from === null) from = p.t; if (!p.asleep && from !== null) { bands.push([from, p.t]); from = null; } }
    if (from !== null) bands.push([from, now]);
    const first = (hm.points && hm.points.length) ? hm.points[0].t : now - 24 * 3600e3;
    chartBox.append(lineChart({series, t0: Math.max(now - 24 * 3600e3, first - 600e3), t1: now, marks: (hm.would || []).map((w) => ({t: w.t, label: `${fmtTime(w.t)} 冒出来：${w.what.join('、')}`})), bands, H: 190}));
  };
  keys.forEach((k, i) => legend.append(h('button', {type: 'button', class: hid.has(k.key) ? 'off' : '', onclick: (ev) => { if (hid.has(k.key)) hid.delete(k.key); else hid.add(k.key); ev.currentTarget.classList.toggle('off'); drawChart(); }}, h('i', {style: `background:${PALETTE[i % PALETTE.length]}`}), k.name)));
  b.append(legend, chartBox);
  drawChart();
  b.append(h('div', {class: 'dim small', text: '灰底是睡着的时段；橙色虚线是冲动冒出来的时刻（鼠标放上去看是什么）。' + (who === 'sanmei' ? '白珑这边冲动只记下来，不叫醒她（她的程序没接激素唤醒）。' : '11-21 起这些冲动会真叫醒她，去不去、做不做她自己定。')}));
  if ((hm.would || []).length) b.append(h('details', {}, h('summary', {class: 'small dim', text: `冲动冒出来 ${hm.would.length} 次`}), h('div', {class: 'box small'}, hm.would.slice().reverse().map((w) => h('div', {}, `${fmtDT(w.t)}  冒出来：${w.what.join('、')}${w.felt ? `  （${w.felt}）` : ''}`)))));
  if (hm.summary) b.append(h('details', {}, h('summary', {class: 'small dim', text: '今天的小结'}), h('pre', {class: 'box small txt', text: hm.summary})));
  c.horm.setMeta(hm.source, hm.updatedAt);
}

// 3. 记忆和成长
const MEM_TAB = {fish: 'recall', sister: 'recall', sanmei: 'recall'};
const MEM_TABS = [['recall', '最近想起'], ['moments', '瞬间'], ['sticky', '便签'], ['self', 'self'], ['rambling', '碎碎念'], ['diary', '日记'], ['growth', '成长札记'], ['impressions', '印象'], ['handoff', '交接'], ['novels', '《半只耳朵》']];
function textBox(r, empty) { if (!r || !r.ok) return unavail(r, empty); return h('div', {}, h('div', {class: 'dim small', text: `${r.name ? r.name + ' · ' : ''}最后改动 ${fmtDT(r.mtime)}`}), h('pre', {class: 'box txt', text: r.text})); }
/** 2026-12-15 三妹的「记忆」：只有她自己记的本子（sanmei/state/本子.md），最近的在上。 */
function renderSanmeiMemory(c) {
  const d = DATA.sanmei.memory;
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(h('div', {class: 'sub', text: '她的本子（她自己记的，最近的在上）'}));
  b.append(h('div', {class: 'dim small', text: `共 ${d.count || 0} 条${d.mtime ? ` · 最后改动 ${fmtDT(d.mtime)}` : ''}${d.truncated ? ' · 只显示最近 400 条' : ''}`}));
  if (!(d.newestFirst || []).length) { b.append(h('div', {class: 'dim', text: d.note || '本子还是空的'})); return; }
  b.append(h('div', {class: 'box small', style: 'max-height:420px'}, d.newestFirst.map((l) => h('div', {text: l}))));
}
function renderMemory(who, c) {
  if (who === 'sanmei') { renderSanmeiMemory(c); return; } // 2026-12-15
  const d = DATA[who].memory;
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  const tabs = h('div', {class: 'tabs'});
  const area = h('div', {});
  const draw = () => {
    clear(area);
    const tab = MEM_TAB[who];
    for (const x of tabs.children) x.setAttribute('aria-pressed', String(x.dataset.k === tab));
    if (tab === 'recall') {
      area.append(h('div', {class: 'dim small', text: '「可能想起的」：她那一轮被提醒的几条（来自检索服务的记录）'}));
      area.append(!d.recall.length ? h('div', {class: 'dim', text: '还没有记录'}) : h('div', {class: 'scroll'}, d.recall.map((r) => h('div', {class: 'box small'}, h('div', {}, h('b', {text: fmtDT(r.at)}), `  ${r.mode === 'group' ? '群里' : '私聊'} · 用这句找：`, r.q), r.picks.map((p) => h('div', {class: 'dim'}, `· ${p.label}（${num(p.score, 2)}）${p.preview}`))))));
    } else if (tab === 'moments') {
      area.append(!d.moments.length ? h('div', {class: 'dim', text: '还没有瞬间'}) : h('div', {class: 'scroll'}, d.moments.map((m) => h('div', {class: 'box small'}, h('div', {}, h('b', {text: fmtDT(m.at)}), `  ${m.who || ''}${m.tags && m.tags.length ? '  #' + m.tags.join(' #') : ''}${m.source ? `  [${m.source}]` : ''}`), m.them ? h('div', {class: 'dim', text: `对方：${m.them}`}) : null, m.me ? h('div', {class: 'dim', text: `我：${m.me}`}) : null, m.inner ? h('div', {text: `心里：${m.inner}`}) : null, m.felt ? h('div', {text: `感受：${m.felt}`}) : null))));
    } else if (tab === 'sticky') area.append(textBox(d.sticky));
    else if (tab === 'self') {
      const s = d.self;
      if (!s.ok) { area.append(unavail(s)); return; }
      let mode = 'text';
      const inner = h('div', {});
      const drawSelf = () => {
        clear(inner);
        if (mode === 'diff') inner.append(!s.hasBackup ? h('div', {class: 'dim', text: '没有找到上一版备份，没法做对比'}) : h('div', {class: 'box diff'}, s.diff.length ? s.diff.map((x) => h('div', {class: x.t === '+' ? 'a' : x.t === '-' ? 'd' : '', text: `${x.t === ' ' ? '  ' : x.t + ' '}${x.s ?? x.text ?? ''}`})) : h('div', {class: 'dim', text: '和上一版一样'})));
        else inner.append(h('pre', {class: 'box txt', style: 'max-height:340px', text: s.text}));
      };
      area.append(h('div', {class: 'small'}, h('span', {class: 'dim', text: `${s.source} · 最后改动 ${fmtDT(s.mtime)}${s.hasBackup ? ` · 上一版 ${fmtDT(s.prevMtime)}` : ' · 没有备份'}`}), '  ', h('button', {class: 'ghost small', type: 'button', text: '全文', onclick: () => { mode = 'text'; drawSelf(); }}), ' ', h('button', {class: 'ghost small', type: 'button', text: '和上一版对比', onclick: () => { mode = 'diff'; drawSelf(); }})), inner);
      drawSelf();
    } else if (tab === 'rambling') area.append(textBox(d.rambling));
    else if (tab === 'diary') area.append(textBox(d.diary));
    else if (tab === 'growth') area.append(!d.growth.ok ? unavail(d.growth) : h('div', {}, h('div', {class: 'dim small', text: `最后改动 ${fmtDT(d.growth.mtime)}`}), h('div', {class: 'box small'}, d.growth.lines.map((l) => h('div', {text: l})))));
    else if (tab === 'impressions') area.append(!d.impressions.ok ? unavail(d.impressions) : h('div', {}, h('div', {class: 'dim small', text: `共 ${d.impressions.count} 个人（号码只显示末四位）`}), h('table', {}, h('tr', {}, ['谁', '分', '最近一笔', '改于'].map((t) => h('th', {text: t}))), d.impressions.list.map((p) => h('tr', {}, h('td', {text: p.name || p.uid}), h('td', {text: String(p.score)}), h('td', {text: p.note}), h('td', {text: fmtDT(p.updatedAt)}))))));
    else if (tab === 'handoff') area.append(textBox(d.handoff));
    else if (tab === 'novels') area.append(!d.novels.ok ? unavail(d.novels) : (!d.novels.books.length ? h('div', {class: 'dim', text: '还没有合写的书'}) : h('div', {}, d.novels.books.map((bk) => h('div', {class: 'box small'}, h('div', {}, h('b', {text: bk.book}), bk.error ? `（${bk.error}）` : `  写到第 ${bk.sections} 节，共 ${bk.entries} 条，最后改动 ${fmtDT(bk.mtime)}`), (bk.last || []).map((e) => h('div', {class: 'dim'}, `${e.author || ''} ${e.time || ''}：${e.text}`)))))));
  };
  for (const [k, name] of MEM_TABS) tabs.append(h('button', {type: 'button', 'data-k': k, text: name, onclick: () => { MEM_TAB[who] = k; draw(); }}));
  b.append(tabs, area);
  draw();
}

// 4. 在外面玩
function listBox(rows, fmt, empty = '还没有') { return !rows || !rows.length ? h('div', {class: 'dim small', text: empty}) : h('div', {class: 'box small'}, rows.map((r) => h('div', {}, fmt(r)))); }
function renderOutside(who, c) {
  const d = DATA[who].outside;
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(h('div', {class: 'sub', text: '抖音'}));
  const dy = d.douyin;
  if (!dy || !dy.ok) b.append(h('div', {class: 'dim small', text: dy && dy.reason ? dy.reason : '暂时读不到'}));
  else {
    b.append(h('div', {class: 'small'}, h('span', {class: 'badge ' + (dy.running ? 'ok' : ''), text: dy.running ? '正在刷' : '没在刷'}), ` 状态：${dy.status || '—'}`, dy.lastError ? `  · 上次出错：${dy.lastError}` : '', h('span', {class: 'dim', text: `  · 状态文件 ${ago(dy.watchUpdated)}更新`})));
    if (dy.lastTell) b.append(h('div', {class: 'felt', text: `想讲给老大的：${dy.lastTell}`}));
    b.append(h('div', {class: 'sub', text: '刷到什么（最近）'}), listBox(dy.events, (e) => `${fmtDT(e.at)}  ${e.text}`));
    b.append(h('div', {class: 'sub', text: '她攒着想讲的'}), listBox(dy.tells, (e) => `${fmtDT(e.at)}  《${e.title}》${e.author ? ` ${e.author}` : ''}：${e.tell}`));
    b.append(h('div', {class: 'sub', text: '抖音私信和评论'}), listBox(dy.chat, (e) => `${fmtDT(e.at)}  ${e.type || ''} ${e.text}`));
  }
  b.append(h('div', {class: 'sub', text: '随便逛'}), !d.explore.ok ? unavail(d.explore) : listBox(d.explore.list, (e) => `${fmtDT(e.at)}  [${e.kind || ''}] ${e.title}${e.why ? `（${e.why}）` : ''}${e.impression ? ` —— ${e.impression}` : ''}`));
  b.append(h('div', {class: 'sub', text: 'B 站'}), !d.bili.ok ? unavail(d.bili) : listBox(d.bili.list, (e) => `${fmtDT(e.at)}  ${e.kind || ''} ${e.title}${e.up ? ` · ${e.up}` : ''}${e.bvid ? ` · ${e.bvid}` : ''}`));
  b.append(h('div', {class: 'sub', text: '看老大电脑截到的屏幕'}), d.shots && d.shots.list && d.shots.list.length ? listBox(d.shots.list, (e) => `${fmtDT(e.at)}  ${e.name}`) : h('div', {class: 'dim small', text: (d.shots && d.shots.note) || '还没有存档'}));
}

// 4b. 器官块（耳朵……）：后端 organs 登记一项，这里 ORGAN_VIEWS 加一项画法。数据是 { ok, list, note, ... }，读不到显示「暂时读不到」。
const IMG_CACHE = new Map(); // 图片名 → Promise<blob 地址 | null>（请求要带令牌头，所以不能直接 <img src>）
function loadImage(name) {
  if (!IMG_CACHE.has(name)) {
    if (IMG_CACHE.size > 30) { const k = IMG_CACHE.keys().next().value; IMG_CACHE.get(k).then((u) => { if (u) URL.revokeObjectURL(u); }); IMG_CACHE.delete(k); }
    const pr = fetch('/api/daughters/ear-image?name=' + encodeURIComponent(name), {headers: tokenHeaders()}).then((r) => (r.ok ? r.blob() : null)).then((b) => (b ? URL.createObjectURL(b) : null)).catch(() => null);
    IMG_CACHE.set(name, pr);
    pr.then((u) => { if (!u && IMG_CACHE.get(name) === pr) IMG_CACHE.delete(name); }); // 没取到不记着，下次还会再试
  }
  return IMG_CACHE.get(name);
}
function openBigImage(url, title) {
  const dlg = $('#imgDlg'); $('#imgBig').src = url; $('#imgDlgTitle').textContent = title || '';
  $('#imgNo').onclick = () => dlg.close(); dlg.onclick = (e) => { if (e.target === dlg) dlg.close(); };
  if (dlg.showModal) dlg.showModal();
}
const EAR_OPEN = new Set(); // 「展开」的细节记下来，页面每分钟重画也不会合上
function earDetails(key, summary, content) {
  const d = h('details', {}, h('summary', {class: 'small dim', text: summary}), content);
  if (EAR_OPEN.has(key)) d.open = true;
  d.addEventListener('toggle', () => { if (d.open) EAR_OPEN.add(key); else EAR_OPEN.delete(key); });
  return d;
}
function earNums(n) {
  const box = h('div', {class: 'nums'});
  if (!n) { box.append(h('span', {class: 'dim small', text: '这条记录里没有数字'})); return box; }
  const chip = (cls, label, ...vals) => box.append(h('span', {class: 'chip ' + cls}, label, ' ', ...vals.map((v, i) => [i ? ' / ' : '', h('b', {text: v == null ? '—' : String(v)})])));
  const pc = (v) => (v == null ? null : Math.round(v * 100) + '%');
  if (n.surprise) chip('key', '意外度 均/峰', n.surprise.mean, n.surprise.max);
  if (n.tension) chip('key', '紧张度 均/峰', n.tension.mean, n.tension.max);
  if (n.surprise) chip('', '意外点', n.surprise.peaks, '落回 ' + (pc(n.surprise.resolvedShare) ?? '—'));
  if (n.tension) chip('', '落地', n.tension.resolutions + ' 次', '收束 ' + n.tension.cadences);
  if (n.rhythm) chip('', '节奏', (n.rhythm.tempo ?? '—') + ' BPM', '切分 ' + (pc(n.rhythm.syncopationShare) ?? '—'), '弱拍重 ' + (pc(n.rhythm.weakAccentShare) ?? '—'));
  if (n.consonance) chip('', '协和 和弦内/碰音', pc(n.consonance.chordToneShare), pc(n.consonance.clashShare));
  if (n.leap) chip('', '最大跳', (n.leap.maxSemitones ?? '—') + ' 半音', '跳占 ' + (pc(n.leap.leapShare) ?? '—'));
  if (n.dynamics) chip('', '响度起伏', n.dynamics.loudRange);
  return box;
}
const ENGINE_NAME = {gpu: '显卡', cpu: 'CPU'};
function renderEar(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(h('div', {class: 'dim small', text: '她俩读谱时听到的材料，和她听完以后说的话放在一起，用来调参。意外度 = 按前面的音猜下一个音猜不中的程度；紧张度 = 和弦离主和弦有多远（0 到 1）。'}));
  if (!d.list || !d.list.length) { b.append(h('div', {class: 'dim', style: 'margin-top:8px', text: d.note || '还没有听过的歌'})); return; }
  b.append(h('div', {class: 'dim small', style: 'margin:4px 0', text: `共 ${d.total} 首，显示最近 ${d.list.length} 首`}));
  for (const it of d.list) {
    const key = who + '|' + it.at;
    const thumb = h('div', {class: 'thumb none', text: it.image.state === 'gone' ? '图已清理' : '这次没有图'});
    if (it.image.state === 'ok') {
      thumb.textContent = '载入中…';
      loadImage(it.image.name).then((url) => {
        if (!url) { thumb.className = 'thumb none'; thumb.textContent = '图已清理'; return; }
        thumb.className = 'thumb'; thumb.title = '点开看大图'; clear(thumb).append(h('img', {src: url, alt: '旋律图', loading: 'lazy'}));
        thumb.onclick = () => openBigImage(url, it.title + '  ' + fmtDT(it.at));
      });
    }
    const said = it.said || {};
    const saidBox = h('div', {});
    saidBox.append(h('div', {class: 'sub', text: '她听完说了什么'}));
    if (!said.ok) saidBox.append(h('div', {class: 'dim small', text: said.reason || '还没找到她说的'}));
    else if (!said.list.length) saidBox.append(h('div', {class: 'dim small', text: '还没找到她说的'}));
    else for (const m of said.list) saidBox.append(h('div', {class: 'said'}, h('span', {class: 'who', text: m.hm + ' · ' + m.session}), m.text));
    const seg = it.seconds ? `${it.start || 0}–${(it.start || 0) + it.seconds} 秒` : '';
    b.append(h('div', {class: 'organ-item'},
      h('div', {class: 'organ-head'}, h('b', {text: '《' + (it.title || '—') + '》'}), h('span', {class: 'dim small', text: fmtDT(it.at)}), h('span', {class: 'chip', text: it.sourceLabel}),
        h('span', {class: 'dim small', text: [seg, it.took != null ? `用时 ${it.took} 秒` : '', it.engine ? '引擎 ' + (ENGINE_NAME[it.engine] || it.engine) : ''].filter(Boolean).join(' · ')})),
      h('div', {class: 'organ-main'}, thumb, h('div', {class: 'organ-side'}, earNums(it.numbers), saidBox)),
      it.facts && it.facts.length ? earDetails(key + '|facts', `听觉通路 ${it.facts.length} 行`, h('div', {class: 'box small'}, it.facts.map((f) => h('div', {text: f})))) : null,
      it.ear ? earDetails(key + '|ear', '本机耳朵的描述', h('pre', {class: 'box small txt', text: it.ear})) : null));
  }
}
// 4c. 新器官块（2026-10-30）：身体 vitals / 神经 nerves / 关系 bonds / 睡眠和梦 sleep。数据都是 { ok, ... }，读不到显示原因（缺文件时是「还没有数据（刚接上，重启后开始记）」）。
const int0 = (v) => (v == null || !Number.isFinite(+v) ? '—' : String(Math.round(+v))); // 整数（页面自带的 num(v, 0) 会把 60 吃成 6）
const pcn = (v) => (v == null ? '—' : Math.round(v * 100) + '%');
const sgn = (v, d = 2) => (v == null ? '—' : (v > 0 ? '+' : '') + num(v, d));
function obar(name, v, max, o = {}) { // 带名字的进度条；o.color 填充色，o.fmt 数字怎么写，o.wide 名字栏宽一点
  const f = v == null ? 0 : Math.max(0, Math.min(1, v / max));
  return h('div', {class: 'bar1' + (o.wide ? ' wide' : ''), title: o.title || ''}, h('span', {class: 'nm', text: name}),
    h('span', {class: 'tr'}, h('span', {class: 'fl', style: `display:block;width:${f * 100}%${o.color ? ';background:' + o.color : ''}`})), h('span', {class: 'vl', text: o.fmt ? o.fmt(v) : (v == null ? '—' : num(v, 2))}));
}
function organStamp(d, staleNote) {
  const box = h('div', {class: 'dim small', style: 'margin-bottom:6px'}, `${d.source || ''} · 快照 ${fmtDT(d.updatedAt)}（${ago(d.updatedAt)}）`);
  if (d.stale) box.append(h('span', {class: 'badge warn', style: 'margin-left:6px', text: staleNote || '好久没更新了，可能没开'}));
  return box;
}
function spark(vals, o = {}) { // 小折线（不带坐标轴）：左上最大值、左下最小值，最后一点画个圆
  const W = o.W || 260, H = o.H || 54, v = (vals || []).map((x) => (x == null ? null : +x));
  const real = v.filter((x) => x != null);
  if (real.length < 2) return h('div', {class: 'dim small', text: '曲线还没攒够（每分钟记一点）'});
  const lo = o.min != null ? o.min : Math.min(...real), hi = o.max != null ? o.max : Math.max(...real), span = hi - lo || 1;
  const x = (i) => 4 + (W - 8) * i / (v.length - 1), y = (val) => 6 + (H - 12) * (1 - (val - lo) / span);
  let d = '', pen = false;
  v.forEach((val, i) => { if (val == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i).toFixed(1)},${y(val).toFixed(1)}`; pen = true; });
  const last = v.length - 1 - [...v].reverse().findIndex((q) => q != null);
  const s = sv('svg', {class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img', style: `max-width:${Math.round(W * 1.4)}px`});
  s.append(sv('line', {x1: 4, x2: W - 4, y1: H - 6, y2: H - 6, stroke: 'currentColor', opacity: '.12'}), sv('path', {d, fill: 'none', stroke: o.color || 'var(--accent)', 'stroke-width': 1.6, 'stroke-linejoin': 'round'}),
    sv('circle', {cx: x(last), cy: y(v[last]), r: 2.6, fill: o.color || 'var(--accent)'}), sv('text', {x: 4, y: 9}, int0(hi)), sv('text', {x: 4, y: H - 8}, int0(lo)));
  return s;
}
function multiCurve(list, endAt, o = {}) { // 几条 0～1 的曲线叠在一起；横轴是最近两小时（每分钟一点）
  const W = o.W || 560, H = o.H || 150, L = 30, R = 8, T = 8, B = 20;
  const n = Math.max(0, ...list.map((s) => s.vals.length));
  if (n < 2) return h('div', {class: 'dim small', text: '曲线还没攒够（每分钟记一点）'});
  const x = (i, len) => L + (W - L - R) * (i + (n - len)) / (n - 1), y = (val) => T + (H - T - B) * (1 - Math.max(0, Math.min(1, val)));
  const s = sv('svg', {class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img'});
  for (let i = 0; i <= 4; i++) s.append(sv('line', {x1: L, x2: W - R, y1: y(i / 4), y2: y(i / 4), stroke: 'currentColor', opacity: '.12'}), sv('text', {x: L - 4, y: y(i / 4) + 3, 'text-anchor': 'end'}, num(i / 4, 2)));
  for (let k = 0; k * 30 < n; k++) { const i = n - 1 - k * 30; s.append(sv('line', {x1: x(i, n), x2: x(i, n), y1: T, y2: H - B, stroke: 'currentColor', opacity: '.1'}), sv('text', {x: x(i, n), y: H - 6, 'text-anchor': k === 0 ? 'end' : 'middle'}, fmtTime(endAt - k * 30 * 60e3))); }
  for (const se of list) {
    let d = '', pen = false;
    se.vals.forEach((val, i) => { if (val == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i, se.vals.length).toFixed(1)},${y(val).toFixed(1)}`; pen = true; });
    if (d) s.append(sv('path', {d, fill: 'none', stroke: se.color, 'stroke-width': 1.6, 'stroke-linejoin': 'round'}, sv('title', {}, se.name)));
  }
  return s;
}
const TREND_NAME = {rising: '在往上走', falling: '在往下降', steady: '平稳'};
const PHASE_NAME = {well: '没事', onset: '正在起来', sick: '难受着', recovering: '在缓过来'};
const CAN_NAME = {replay: '回放整理记忆', dream: '做梦', wander: '走神', focus: '专心', interrupt: '容易被打断'};
const BAND_NAME = {delta: 'δ 深睡', theta: 'θ 犯困', alpha: 'α 放松', beta: 'β 专注', gamma: 'γ 高频'};
const ORGAN_NAME = {wave: '脑电波', heart: '心率', load: '长期负荷', energy: '精力', sick: '不适'};

function renderVitals(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(organStamp(d, '好久没更新了（可能没开，或这个进程没在跑）'));
  const w = d.wave || {}, ht = d.heart || {}, ld = d.load || {}, en = d.energy || {}, sk = d.sick || {}, rec = d.recent || {};
  const cols = h('div', {class: 'org-cols'});
  cols.append(h('div', {class: 'org-col', 'data-sec': 'heart'}, h('div', {class: 'sub', text: '心率'}),
    h('div', {style: 'display:flex;align-items:baseline;gap:6px'}, h('span', {class: 'big', text: ht.bpm == null ? '—' : String(ht.bpm)}), h('span', {class: 'dim', text: '次/分'}), d.asleep ? h('span', {class: 'badge sleep', text: '睡着'}) : null),
    h('div', {class: 'dim small', text: `心里的紧绷 ${pcn(ht.arousal)}　心率变异 ${ht.hrvMs == null ? '—' : ht.hrvMs + ' 毫秒'}　慢性紧张 ${pcn(ht.chronic)}`}),
    h('div', {class: 'dim small', style: 'margin-top:4px', text: '最近两小时（每分钟一点）'}), spark(rec.bpm, {color: 'var(--bad)'})));
  const bands = h('div', {});
  for (const k of ['delta', 'theta', 'alpha', 'beta', 'gamma']) bands.append(obar(BAND_NAME[k], (w.bands || {})[k], 1, {fmt: pcn, wide: true, color: k === w.stage || (w.stage === 'rem' && k === 'theta') ? 'var(--accent)' : 'var(--muted)'}));
  const can = h('div', {class: 'chips', style: 'margin-top:4px'});
  for (const k of Object.keys(CAN_NAME)) can.append(h('span', {class: 'chip', title: w.can && w.can[k] == null ? '没有数据' : ''}, h('span', {class: 'dot ' + (w.can && w.can[k] ? 'ok' : '')}), CAN_NAME[k]));
  cols.append(h('div', {class: 'org-col', 'data-sec': 'wave'}, h('div', {class: 'sub', text: '脑电波'}),
    h('div', {}, h('span', {class: 'badge ' + (w.stage === 'delta' || w.stage === 'rem' ? 'sleep' : 'ok'), text: w.label || '—'}), h('span', {class: 'dim small', text: w.stageMin == null ? '' : `　在这个状态 ${int0(w.stageMin)} 分钟`})),
    bands, h('div', {class: 'dim small', style: 'margin-top:4px', text: '现在能做的事（绿点 = 现在可以）：'}), can));
  b.append(cols);
  b.append(h('div', {class: 'sub', 'data-sec': 'load', text: '长期负荷 · 精力 · 不适'}));
  const bp = ld.bp ? `${ld.bp.sys}/${ld.bp.dia}` : '—';
  b.append(obar('长期负荷', ld.load, 1, {fmt: (v) => num(v, 2), wide: true, color: ld.load > 0.7 ? 'var(--bad)' : ld.load > 0.45 ? 'var(--warn)' : 'var(--accent)'}),
    h('div', {class: 'dim small', style: 'margin:0 0 6px 0', text: `模拟血压 ${bp}（收缩压/舒张压）　趋势：${TREND_NAME[(ld.trend || {}).label] || (ld.trend || {}).label || '—'}${ld.trend && ld.trend.perDay != null ? `（每天 ${sgn(ld.trend.perDay, 2)}）` : ''}${ld.days != null ? `　已记 ${num(ld.days, 1)} 天` : ''}`}));
  b.append(h('div', {'data-sec': 'energy'}, obar('精力', en.energy, 1, {fmt: (v) => num(v, 2), wide: true, color: en.energy < 0.25 ? 'var(--bad)' : 'var(--ok)'}),
    h('div', {class: 'dim small', style: 'margin:0 0 6px 0', text: en.tired ? '精力偏低，累着' : ''})));
  b.append(h('div', {'data-sec': 'sick'}, obar('不适', sk.discomfort, 1, {fmt: (v) => num(v, 2), wide: true, color: sk.discomfort > 0.5 ? 'var(--bad)' : sk.discomfort > 0.2 ? 'var(--warn)' : 'var(--accent)'}),
    h('div', {class: 'dim small', style: 'margin:0 0 6px 0'}, `阶段：${PHASE_NAME[sk.phase] || sk.phase || '—'}　`, (sk.causes || []).length ? '病因：' + sk.causes.map((x) => `${x.label}${x.level != null ? '（' + num(x.level, 2) + '）' : ''}`).join('、') : '病因：没有', sk.netDown ? '　（网断着）' : '')));
  b.append(h('div', {class: 'sub', 'data-sec': 'felt', text: '各器官的体感句'}));
  const fl = Object.entries(d.felt || {}).filter(([, t]) => t);
  b.append(fl.length ? h('div', {}, fl.map(([k, t]) => h('div', {class: 'felt'}, h('span', {class: 'dim small', text: (ORGAN_NAME[k] || k) + '：'}), t))) : h('div', {class: 'dim small', text: '现在没有说得出口的体感（都平平的）'}));
  b.append(h('div', {class: 'sub', text: '精力 · 不适 · 激动度（最近两小时）'}));
  const lg = [{name: '精力', color: 'var(--ok)', vals: rec.energy || []}, {name: '不适', color: 'var(--bad)', vals: rec.discomfort || []}, {name: '激动度', color: 'var(--think)', vals: rec.arousal || []}];
  b.append(h('div', {class: 'legend'}, lg.map((s) => h('span', {class: 'chip'}, h('i', {style: `background:${s.color};width:9px;height:9px;border-radius:2px;display:inline-block`}), s.name))), multiCurve(lg, rec.endAt || d.updatedAt));
}

function renderNerves(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(organStamp(d));
  b.append(h('div', {class: 'dim small', text: '神经通路图是个示意：脑区 / 器官当节点，信号沿着线传；学来的线是「某个特征 → 某个感受节点」反复一起出现后变粗的联想。只记录，不影响她做事。'}));
  b.append(h('div', {class: 'sub', text: '7 种神经调质'}));
  b.append(d.mods && d.mods.length ? h('div', {class: 'bars w2'}, d.mods.map((m) => obar(m.name, m.value, 1, {wide: true}))) : h('div', {class: 'dim small', text: '没有调质数据'}));
  b.append(h('div', {class: 'sub', text: '调质对照：原来的心理量 vs 身体核心激素'}));
  b.append(d.modsCompare && d.modsCompare.length ? h('div', {class: 'box small'}, [
    h('div', {class: 'dim', text: '同一种调质算两份：「原来」是 hormones.js 的心理量换算的，「身体核心」是身体核心的激素换算的。11-23 起神经图用的是「身体核心」那份（读不到才回「原来」），「原来」那份照旧并排记着对照。'}),
    ...d.modsCompare.map((m) => h('div', {}, `${m.name}　原来 ${num(m.old, 2)}　身体核心 ${num(m.physio, 2)}　差 ${m.old == null || m.physio == null ? '—' : (m.physio - m.old >= 0 ? '+' : '') + num(m.physio - m.old, 2)}`))
  ]) : h('div', {class: 'dim small', text: '还没有身体核心那份（神经图要重启后才记它）'}));
  b.append(h('div', {class: 'sub', text: '学来的强连线（前 10，按粗细）'}));
  b.append(d.learned && d.learned.length ? h('div', {class: 'box small'}, d.learned.map((l) => h('div', {}, `${l.feat} → ${l.toName}（粗细 ${num(l.w, 2)}，强化过 ${l.n == null ? '—' : l.n} 次）`))) : h('div', {class: 'dim small', text: '还没学到线'}));
  b.append(h('div', {class: 'sub', text: '活动度最高的 8 个节点'}));
  b.append(d.top && d.top.length ? h('div', {class: 'bars w2'}, d.top.map((t) => obar(t.name, t.a, 1, {wide: true, title: `${t.group ? t.group + ' · ' : ''}平时 ${t.base == null ? '—' : num(t.base, 2)}${t.inh ? '，被压着 ' + num(t.inh, 2) : ''}`}))) : h('div', {class: 'dim small', text: '没有节点数据'}));
  b.append(h('div', {class: 'sub', text: '最近的脉冲（新的在前，最多 20 条）'}));
  b.append(d.pulses && d.pulses.length ? h('div', {class: 'box small scroll', style: 'max-height:260px'}, d.pulses.map((p) => h('div', {},
    h('span', {class: 'dim', text: fmtTimeS(p.at) + '  '}), `${p.fromName} → ${p.toName}　强度 ${num(p.s, 2)}　`, h('span', {class: 'badge ' + (p.sign < 0 ? 'sleep' : 'ok'), text: p.sign < 0 ? '抑制' : '兴奋'}), p.src || p.cond ? h('span', {class: 'dim', text: `　来源：${[p.src, p.cond ? '学来的线' : ''].filter(Boolean).join('、')}`}) : null))) : h('div', {class: 'dim small', text: '最近没有脉冲'}));
  b.append(h('div', {class: 'sub', text: '通路图（亮的是活跃节点，线是最近的脉冲）'}));
  b.append(nerveGraph(d));
}
function nerveGraph(d) {
  const g = d.graph || {};
  if (!g.nodes || !g.nodes.length) return h('div', {class: 'dim small', text: d.hasTopology ? '没有节点坐标' : '还没有通路结构文件（nerves-topology，重启后会有），画不出图'});
  const pos = new Map(g.nodes.map((n) => [n.id, n.xy])), top = new Set(g.top || []);
  const s = sv('svg', {class: 'ngraph', viewBox: '0 0 100 104', role: 'img'});
  (g.lines || []).forEach((l, i) => { // 新的在前：越新越实
    const a = pos.get(l.from), z = pos.get(l.to); if (!a || !z) return;
    s.append(sv('line', {x1: a[0], y1: a[1], x2: z[0], y2: z[1], stroke: l.sign < 0 ? 'var(--think)' : 'var(--warn)', 'stroke-width': (0.25 + 1.1 * (l.s || 0)).toFixed(2), opacity: (0.85 - i * 0.05).toFixed(2), 'stroke-linecap': 'round'}));
  });
  for (const n of g.nodes) {
    const lit = n.a != null && n.base != null && n.a - n.base >= 0.05, hot = top.has(n.id);
    s.append(sv('circle', {cx: n.xy[0], cy: n.xy[1], r: (lit || hot ? 1.1 + 2.4 * Math.max(0, Math.min(1, n.a || 0)) : 0.9).toFixed(2), fill: lit || hot ? 'var(--accent)' : 'var(--muted)', opacity: lit || hot ? '0.9' : '0.35'}, sv('title', {}, `${n.name}（${n.group}）活动度 ${n.a == null ? '—' : num(n.a, 2)}`)));
    if (hot) s.append(sv('text', {x: n.xy[0] + (n.xy[0] > 70 ? -2.2 : 2.2), y: n.xy[1] + 1, class: 'ng-t', 'text-anchor': n.xy[0] > 70 ? 'end' : 'start'}, n.name));
  }
  s.append(sv('text', {x: 1, y: 102.5, class: 'ng-t'}, '橙线 = 兴奋　紫线 = 抑制　线越粗信号越强'));
  return h('div', {class: 'ngbox'}, s);
}

function renderBonds(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(organStamp(d, '好久没更新了（心智每 5 分钟记一次，可能没开）'));
  const felts = Object.values(d.felt || {}).filter(Boolean);
  if (felts.length) b.append(h('div', {}, felts.map((t) => h('div', {class: 'felt', text: t}))));
  b.append(h('div', {class: 'sub', 'data-sec': 'people', text: `亲近度（最亲的前 8 位，共 ${d.totalPeople == null ? '—' : d.totalPeople} 位；只显示名字）`}));
  if (!d.people.length) b.append(h('div', {class: 'dim small', text: '还没有亲近度记录'}));
  for (const p of d.people) b.append(h('div', {class: 'organ-item'}, h('div', {class: 'organ-head'}, h('b', {text: p.name}), p.kind === 'family' ? h('span', {class: 'chip', text: '家人'}) : null, h('span', {class: 'dim small', text: `${p.count == null ? '' : '说过 ' + p.count + ' 句　'}${p.lastAt ? '最近 ' + p.lastAt : ''}`})),
    obar('亲近', p.closeness, 1, {wide: true}), obar('信任', p.trust, 1, {wide: true, color: 'var(--ok)'}), obar('疙瘩', p.hurt, 1, {wide: true, color: 'var(--bad)'}),
    p.felt ? h('div', {class: 'felt', text: p.felt}) : null));
  b.append(h('div', {class: 'sub', text: '群里的气氛（对她的推动）'}));
  if (!d.groups.length) b.append(h('div', {class: 'dim small', text: '还没有群的气氛记录'}));
  for (const g of d.groups) b.append(h('div', {class: 'organ-item'}, h('div', {class: 'organ-head'}, h('b', {text: g.name}), h('span', {class: 'chip', text: g.label || '—'}), h('span', {class: 'dim small', text: `${g.n == null ? '' : '近期 ' + g.n + ' 条'}${g.speakers == null ? '' : '，' + g.speakers + ' 人说话'}`})),
    h('div', {class: 'bars w2'}, obar('开心', g.joy, 1, {wide: true, color: 'var(--ok)'}), obar('戾气', g.hostility, 1, {wide: true, color: 'var(--bad)'}), obar('热闹', g.liveliness, 1, {wide: true, color: 'var(--warn)'}), obar('平静', g.calm, 1, {wide: true})),
    h('div', {class: 'dim small', text: `对她的推动：心情 ${sgn(g.push.valence)}　激动 ${sgn(g.push.arousal)}　（正数 = 往好 / 往兴奋带）`})));
  const w = d.wander || {};
  b.append(h('div', {class: 'sub', text: '走神'}), h('div', {class: 'small'}, `今天走神 ${w.today == null ? '—' : w.today} 次　下次约 ${w.nextAt || '—'}`));
  b.append(w.lastThought ? h('div', {class: 'felt'}, h('div', {class: 'dim small', text: `最近一次串出的想法（${w.lastThought.at}）`}), w.lastThought.line || w.lastThought.pieces.map((x) => x.label).join(' → '), w.lastThought.pieces.some((x) => x.private) ? h('span', {class: 'chip', style: 'margin-left:6px', text: '含私聊'}) : null) : h('div', {class: 'dim small', text: '还没有串出过想法'}));
  b.append(w.walks && w.walks.length ? h('div', {class: 'box small'}, w.walks.map((k) => h('div', {}, h('span', {class: 'dim', text: k.at + '  '}), (k.steps || []).map((s, i) => [i ? ` →${s.via ? '（' + s.via + '）' : ''} ` : '', s.label || '…', s.private ? '（私聊）' : '']), k.thought ? h('span', {class: 'dim', text: '　✦ 串出了想法'}) : null))) : h('div', {class: 'dim small', text: '还没有游走过'}));
  b.append(h('div', {class: 'sub', 'data-sec': 'practice', text: '熟能生巧'}));
  b.append(d.skills.length ? h('div', {}, d.skills.map((s) => h('div', {style: 'margin-bottom:4px'}, obar(s.label || s.skill, s.level, 1, {wide: true, title: `最高到过 ${s.peak == null ? '—' : num(s.peak, 2)}　${s.sessions == null ? '' : s.sessions + ' 回'}${s.calls == null ? '' : '，' + s.calls + ' 次'}`}), s.felt ? h('div', {class: 'dim small', style: 'margin-left:7.5em', text: s.felt + (s.lastAt ? `　最近 ${s.lastAt}` : '')}) : null))) : h('div', {class: 'dim small', text: '还没有技能记录'}));
}

function memItem(x) { return h('div', {}, h('b', {text: num(x.strength, 2) + ' '}), x.label, h('span', {class: 'dim', text: `（${x.kind || '—'}${x.private ? '·私聊' : ''}）`}), x.brief && x.brief !== x.label ? h('span', {class: 'dim', text: ' ' + x.brief}) : null, x.recalls || x.replays || x.offered ? h('span', {class: 'dim', text: `　用上 ${x.recalls || 0} 次，回放 ${x.replays || 0} 次${x.offered ? `，递过去没用上 ${x.offered} 次` : ''}`}) : null); }
function renderStrength(s) {
  if (!s || !s.ok) return unavail(s);
  const mx = Math.max(1, ...(s.bins || []).map((x) => x.n || 0));
  const hist = h('div', {class: 'hist'}, (s.bins || []).map((x) => h('div', {class: 'hcol', title: `强度 ${x.from}–${x.to}：${x.n} 块`}, h('div', {class: 'hn', text: String(x.n)}), h('div', {class: 'hbar', style: `height:${Math.max(2, Math.round(56 * (x.n || 0) / mx))}px`}), h('div', {class: 'hl dim', text: `${x.from}–${x.to}`}))));
  // 2026-11-05（七之九）：「接没接进想起排序」按服务的真值显示（以前后端写死成没接）；想起只算她用上的
  const wired = s.wiredIntoRecall == null ? null : h('span', {class: 'badge ' + (s.wiredIntoRecall ? 'ok' : 'warn'), text: s.wiredIntoRecall ? '强度已接进想起排序' : '强度没接进想起排序'});
  const u = s.usage;
  const usage = u ? h('div', {class: 'small'}, `想起：她用上 ${u.used} 次、自己搜 ${u.self} 次（这两种才加固）；递过去没用上 ${u.offered} 次（不加固）；睡眠回放 ${u.replay} 次`) : null;
  return h('div', {}, s.note ? h('div', {class: 'dim small', text: s.note}) : null,
    h('div', {class: 'small'}, wired, wired ? ' ' : '', `共 ${s.total} 块记忆，平均强度 ${num(s.avg, 2)}；用上 / 回放加固过 ${s.reinforced == null ? '—' : s.reinforced} 块；被说「记错了」降过权 ${s.demoted == null ? '—' : s.demoted} 块`),
    usage,
    hist, (s.byLayer || []).length ? h('div', {class: 'chips', style: 'margin:4px 0'}, s.byLayer.map((k) => h('span', {class: 'chip', text: `${k.layer}${k.halfLife == null ? '（不淡）' : '（半衰期 ' + k.halfLife + ' 天）'} ${k.n} 块·均 ${num(k.avg, 2)}`}))) : null,
    (s.byKind || []).length ? h('div', {class: 'chips', style: 'margin:4px 0'}, s.byKind.map((k) => h('span', {class: 'chip', text: `${k.kind} ${k.n} 块·均 ${num(k.avg, 2)}`}))) : null,
    ...[['最强的 5 条', s.strongest], ['最弱的 5 条', s.weakest], ['被加固最多的 5 条', s.mostReinforced]].map(([t, l]) => (l && l.length ? h('div', {}, h('div', {class: 'sub', text: t}), h('div', {class: 'box small'}, l.map(memItem))) : null)));
}
function renderReport(r) {
  if (!r || !r.ok) return unavail(r);
  const k = r.counts || {};
  const chips = h('div', {class: 'chips', style: 'margin:4px 0'}, h('span', {class: 'chip key', text: `加固 ${k.reinforced == null ? '—' : k.reinforced} 条`}), k.reviewed == null ? null : h('span', {class: 'chip', text: `温习旧事 ${k.reviewed} 条`}), h('span', {class: 'chip', text: `可合并 ${k.mergeGroups == null ? '—' : k.mergeGroups} 组`}), h('span', {class: 'chip', text: `该淡化 ${k.fade == null ? '—' : k.fade} 条`}),
    k.demoted ? h('span', {class: 'chip', text: `记错降权 ${k.demoted} 条`}) : null, h('span', {class: 'chip', text: `候选 ${k.candidates == null ? '—' : k.candidates} 块`}));
  const fd = r.fade || {};
  return h('div', {}, h('div', {class: 'small'}, `${r.atText || '—'} 这一觉（${r.sleepId}）　整理的是 ${r.window.sinceText || '?'} 到 ${r.window.untilText || '?'} 的事　平均强度 ${r.strength.before == null ? '—' : num(r.strength.before, 3)} → ${r.strength.after == null ? '—' : num(r.strength.after, 3)}`), chips,
    h('div', {class: 'dim small', text: r.dryRun ? '这一步的合并、挪走还只是列出来，没真动记忆；旧聊天真退出想起走的是 11-26 起的「睡着时整合」（写进 日子/整合/）。' : ''}),
    r.reinforced.length ? h('div', {}, h('div', {class: 'sub', text: '加固了哪些（前几条）'}), h('div', {class: 'box small'}, r.reinforced.map((x) => h('div', {}, `${num(x.before, 2)} → ${num(x.after, 2)}　${x.label}`, h('span', {class: 'dim', text: `（${x.kind}${x.private ? '·私聊' : ''}${x.emotion ? '·' + x.emotion : ''}）`}))))) : null,
    (r.reviewed || []).length ? h('div', {}, h('div', {class: 'sub', text: '温习了哪些快淡了的旧事'}), h('div', {class: 'box small'}, r.reviewed.map((x) => h('div', {}, `${num(x.before, 2)} → ${num(x.after, 2)}　${x.label}`, h('span', {class: 'dim', text: `（${x.kind}${x.private ? '·私聊' : ''}${x.emotion ? '·' + x.emotion : ''}）`}))))) : null,
    h('div', {class: 'sub', text: `可合并的${r.merge.length ? '（前 ' + r.merge.length + ' 组）' : ''}`}),
    r.merge.length ? h('div', {}, r.merge.map((g) => h('div', {class: 'box small'}, h('div', {class: 'dim', text: `${g.size} 段，相似度 ${num(g.minCos, 2)}–${num(g.maxCos, 2)}　${g.note}`}), g.members.map((m) => h('div', {}, m.keep ? h('b', {text: '留 '}) : h('span', {class: 'dim', text: '并 '}), m.label, h('span', {class: 'dim', text: `（${m.kind}${m.private ? '·私聊' : ''}）`}), m.brief ? h('span', {class: 'dim', text: ' ' + m.brief}) : null))))) : h('div', {class: 'dim small', text: '这次没有可合并的'}),
    h('div', {class: 'sub', text: `该淡化的（强度低于 ${fd.threshold == null ? '—' : num(fd.threshold, 2)}、很久没被想起）`}),
    fd.items && fd.items.length ? h('div', {class: 'box small'}, fd.items.map((x) => h('div', {}, h('b', {text: num(x.strength, 2) + ' '}), x.label, h('span', {class: 'dim', text: `（${x.kind}${x.private ? '·私聊' : ''}${x.ageDays == null ? '' : '，' + x.ageDays + ' 天前'}）`}), x.brief ? h('span', {class: 'dim', text: ' ' + x.brief}) : null))) : h('div', {class: 'dim small', text: '这次没有该淡化的'}),
    fd.demoted && fd.demoted.length ? h('div', {class: 'box small'}, h('div', {class: 'dim', text: '老大说记错过的（等她把本子改对）'}), fd.demoted.map((x) => h('div', {text: x.label + (x.brief ? ' ' + x.brief : '')}))) : null);
}
function renderDreams(ds) {
  if (!ds || !ds.ok) return unavail(ds);
  if (!ds.list.length) return h('div', {class: 'dim small', text: ds.note || '还没有做过梦'});
  const box = h('div', {});
  if (ds.from === 'file') box.append(h('div', {class: 'dim small', text: '（记忆服务没回应，这几个梦是直接从文件里读的）'}));
  for (const d of ds.list) box.append(h('div', {class: 'organ-item'},
    h('div', {class: 'organ-head'}, h('b', {text: d.atText || d.sleepId}), h('span', {class: 'chip', text: '基调 ' + (d.toneText || '—') + (d.tone == null ? '' : '（' + sgn(d.tone, 2) + '）')}),
      h('span', {class: 'badge ' + (d.shown ? 'ok' : 'warn'), text: d.shown ? '已经告诉她了' : '还没告诉她'})),
    d.emotions.length ? h('div', {class: 'chips', style: 'margin:4px 0'}, h('span', {class: 'dim small', text: '情绪：'}), d.emotions.map((e) => h('span', {class: 'chip', text: e.n > 1 ? `${e.label} ×${e.n}` : e.label}))) : null,
    d.elements.length ? h('div', {class: 'chips', style: 'margin:4px 0'}, h('span', {class: 'dim small', text: '元素：'}), d.elements.map((e) => h('span', {class: 'chip', title: e.kind, text: e.word}))) : null,
    h('div', {class: 'dim small', text: '拼自这几段记忆：'}),
    h('div', {class: 'box small'}, d.fragments.map((f) => h('div', {}, f.private ? h('span', {class: 'badge sleep', style: 'margin-right:4px', text: '私聊'}) : null, f.label, h('span', {class: 'dim', text: `（${f.kind || '—'}${f.when ? '·' + f.when : ''}${f.emotion ? '·' + f.emotion : ''}${f.today ? '·当天' : ''}）`}), f.brief ? h('span', {class: 'dim', text: ' ' + f.brief}) : null)))));
  if (ds.shownKnown === false) box.append(h('div', {class: 'dim small', text: '（还没有“已经告诉她哪些梦”的记录，所以都算还没告诉她）'}));
  return box;
}
// 睡眠阶段与叫醒阈值（2026-10-31 做；11-02 起叫醒真按这个阈值，11-20 校准确认；后端 src/sleep-stages.js 存的快照，src/daughters-organs.js 的 stages 字段）
const STAGE_COLOR = {W: 'var(--warn)', REM: 'var(--think)', N1: '#b6c8ec', N2: '#7b95d6', N3: '#3d4c9a'};
const STAGE_ROW = {W: 0, REM: 1, N1: 2, N2: 3, N3: 4};
const STAGE_NAME = {W: '短暂醒来', N1: 'N1 入睡', N2: 'N2 浅睡', N3: 'N3 深睡', REM: 'REM 做梦'};
const STAGE_WHY = {'must-urgent': '急事必醒', 'must-triple': '连叫三声必醒', over: '过了阈值', under: '没到阈值'};
function hypnogram(night) { // 睡眠阶段图：横轴是入睡后的分钟（标北京时间），纵轴 醒 / REM / N1 / N2 / N3；圆点是睡着时来的消息（实心 = 按阶段会醒，空心 = 不会醒，红圈 = 实际叫醒了）
  const W = 560, L = 36, R = 8, T = 6, RH = 15, H = T + RH * 5 + 30;
  const span = Math.max(480, Math.ceil((night.elapsedMin || 0) / 60) * 60 + 60);
  const x = (t) => L + (W - L - R) * Math.min(1, Math.max(0, t) / span);
  const s = sv('svg', {class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img'});
  for (const k of ['W', 'REM', 'N1', 'N2', 'N3']) s.append(sv('text', {x: L - 4, y: T + STAGE_ROW[k] * RH + 11, 'text-anchor': 'end'}, k), sv('line', {x1: L, x2: W - R, y1: T + STAGE_ROW[k] * RH + RH / 2, y2: T + STAGE_ROW[k] * RH + RH / 2, stroke: 'currentColor', opacity: '.07'}));
  for (let m = 0; m <= span; m += 60) s.append(sv('line', {x1: x(m), x2: x(m), y1: T, y2: T + RH * 5, stroke: 'currentColor', opacity: '.1'}), sv('text', {x: x(m), y: T + RH * 5 + 12, 'text-anchor': 'middle'}, fmtTime((night.onsetAt || 0) + m * 60e3)));
  for (const [st, a, z] of night.segments || []) s.append(sv('rect', {x: x(a).toFixed(1), y: T + STAGE_ROW[st] * RH + 2, width: Math.max(1, x(z) - x(a)).toFixed(1), height: RH - 4, rx: 2, fill: STAGE_COLOR[st]}, sv('title', {}, `${STAGE_NAME[st]}　入睡后 ${int0(a)}–${int0(z)} 分钟`)));
  const nowX = x(night.elapsedMin || 0);
  s.append(sv('line', {x1: nowX, x2: nowX, y1: T, y2: T + RH * 5, stroke: 'var(--bad)', 'stroke-width': 1.4, 'stroke-dasharray': '3 2'}), sv('text', {x: nowX, y: H - 2, 'text-anchor': 'middle'}, '现在'));
  for (const m of night.marks || []) {
    if (m.t == null) continue;
    s.append(sv('circle', {cx: x(m.t), cy: T + RH * 5 + 22, r: 3, fill: m.would ? 'var(--ok)' : 'none', stroke: m.would ? 'var(--ok)' : 'currentColor', opacity: m.would ? '1' : '.5'}, sv('title', {}, `入睡后 ${int0(m.t)} 分钟：${m.src}，${m.would ? '按阶段会醒' : '按阶段不会醒'}，${m.actual === true ? '实际叫醒了' : (m.actual === false ? '实际没叫醒' : '实际不详')}`)));
    if (m.actual === true) s.append(sv('circle', {cx: x(m.t), cy: T + RH * 5 + 22, r: 6, fill: 'none', stroke: 'var(--bad)', 'stroke-width': 1.4}));
  }
  return s;
}
// 小表格（睡眠阶段、说话队列都用；2026-11-11 从全部区块页后半段挪过来，器官页的睡眠卡也要）
function tbl(heads, rows) { return h('div', {class: 'scroll', style: 'max-height:260px'}, h('table', {}, h('tr', {}, heads.map((t) => h('th', {text: t}))), rows)); }
function renderStages(d) {
  const box = h('div', {class: 'organ-item', 'data-sec': 'stages'});
  box.append(h('div', {class: 'sub', style: 'margin-top:0', text: '睡眠阶段与叫醒阈值（在用：叫不叫得醒按这个阈值算）'}));
  box.append(h('div', {class: 'dim small', text: '对应人体部位：脑干网状激活系统（觉醒）、下丘脑腹外侧视前核 VLPO（「睡眠开关」）、松果体（褪黑素）、腺苷（睡眠压力）。依据：睡眠周期约 90 分钟；前半夜深睡（N3）多、后半夜快速眼动（REM）多；浅睡一叫就醒，深睡要大得多的动静才醒，睡眠压力越高越难叫醒；深睡被叫醒会迷糊一阵（睡眠惯性），REM 醒来多半记得梦。这块只给老大看，不影响她醒不醒，也不会出现在她的提示里；校准日（约 11-13）看数据再决定开不开。'}));
  if (!d || d.ok === false) { box.append(unavail(d)); return box; }
  box.append(organStamp(d, '好久没更新了（可能没开，或这个进程没在跑）'));
  if (d.enabled === false) box.append(h('div', {class: 'dim small', text: '（config 里把 sleepStages.enabled 关了，快照不会更新）'}));
  const n = d.now || {};
  if (n.asleep) {
    box.append(h('div', {}, h('span', {class: 'badge sleep', text: STAGE_NAME[n.stage] || n.label || '—'}), h('span', {class: 'dim small', text: `　入睡后 ${int0(n.tMin)} 分钟，第 ${n.cycle == null ? '—' : n.cycle + 1} 个周期，这个阶段已 ${int0(n.stageMin)} 分钟，约 ${int0(n.nextChangeMin)} 分钟后换成 ${STAGE_NAME[n.nextStage] || '—'}`})));
    box.append(h('div', {class: 'dim small', text: `现在的叫醒阈值 ${num(n.thr, 2)}（参考：老大一条普通私聊的分量 0.55，叫名字 / 醒醒再加，急事必醒；群里闲聊一条才 0.03）${n.actualWoken ? '　（这一晚已经被叫醒了，记到这里为止）' : ''}`}));
  } else box.append(h('div', {}, h('span', {class: 'badge ok', text: '醒着'}), h('span', {class: 'dim small', text: '　按睡眠阶段算是醒着；下面是现在的褪黑素和睡眠压力'})));
  box.append(obar('褪黑素', n.melatonin, 1, {fmt: (v) => num(v, 2), wide: true, color: 'var(--think)', title: '松果体：入夜升、后半夜到顶、清晨降（按北京时间钟点画的曲线）'}),
    obar('睡眠压力', n.pressure, 1, {fmt: (v) => num(v, 2), wide: true, color: 'var(--warn)', title: '腺苷：醒得越久越高，睡着后慢慢回落；入睡时取激素里的睡眠压力'}));
  if (n.hormonePressure != null) box.append(h('div', {class: 'dim small', text: `（激素那边的睡眠压力现在是 ${num(n.hormonePressure, 2)}，这里的是按两过程模型自己回落的）`}));
  const nt = d.night;
  if (nt) {
    box.append(h('div', {class: 'sub', text: `今晚的时间线（${nt.onsetBj || '—'} 入睡，已睡 ${dur(nt.elapsedMin * 60e3)}，入睡压力 ${num(nt.pressure0, 2)}，来源：${nt.source === 'hormone' ? '激素' : (nt.source === 'awake-hours' ? '按醒了多久估' : '默认值')}）`}), hypnogram(nt));
    const t = nt.totals || {}, f = nt.firstHalf || {}, s2 = nt.secondHalf || {};
    box.append(h('div', {class: 'dim small', text: `到现在：N1 ${int0(t.N1)} · N2 ${int0(t.N2)} · 深睡 ${int0(t.N3)} · REM ${int0(t.REM)} · 短暂醒 ${int0(t.W)} 分钟　前半 深睡 ${int0(f.N3)} / REM ${int0(f.REM)}，后半 深睡 ${int0(s2.N3)} / REM ${int0(s2.REM)}`}));
    box.append(nt.cycles && nt.cycles.length ? tbl(['周期', '从', '到', 'N1', 'N2', '深睡', 'REM', '醒'], nt.cycles.map((c) => h('tr', {}, [c.k == null ? '—' : c.k + 1, int0(c.start), int0(c.end), int0(c.N1), int0(c.N2), int0(c.N3), int0(c.REM), int0(c.W)].map((v) => h('td', {text: String(v)}))))) : null);
  } else if (d.lastNight) {
    const l = d.lastNight, t = l.totals || {}, f = l.firstHalf || {}, s2 = l.secondHalf || {};
    box.append(h('div', {class: 'sub', text: `上一晚（${l.onsetBj || '—'} → ${l.endBj || '—'}，睡了 ${dur((l.sleptMin || 0) * 60e3)}，${String(l.reason).startsWith('called') ? '被叫醒的' : '自己醒的'}）`}),
      h('div', {class: 'dim small', text: `${l.cycles || 0} 个周期：N1 ${int0(t.N1)} · N2 ${int0(t.N2)} · 深睡 ${int0(t.N3)} · REM ${int0(t.REM)} · 短暂醒 ${int0(t.W)} 分钟　前半 深睡 ${int0(f.N3)} / REM ${int0(f.REM)}，后半 深睡 ${int0(s2.N3)} / REM ${int0(s2.REM)}　睡着时来过 ${int0(l.stim)} 条消息，按阶段会醒 ${int0(l.would)} 次，实际叫醒 ${int0(l.actual)} 次`}));
  } else box.append(h('div', {class: 'dim small', text: '还没有睡过觉的记录（她睡一觉之后才有时间线）'}));
  const rows = (d.stats && d.stats.rows) || [];
  box.append(h('div', {class: 'sub', text: `按来源的统计（从 ${fmtDT(d.stats && d.stats.since)} 起，共 ${int0(d.stats && d.stats.nights)} 晚）——校准日看：按阶段会醒的比例、老大私聊被「延迟」的次数和最长多久`}));
  box.append(rows.length ? tbl(['来源', '条数', '按阶段会醒', '实际叫醒', '一致', '没醒时要等多久才醒（次 / 平均 / 最长）'], rows.map((r) => h('tr', {}, [
    r.label, int0(r.n), `${int0(r.would)}（${r.n ? Math.round(100 * r.would / r.n) + '%' : '—'}）`, int0(r.actual), r.known ? `${int0(r.agree)}/${int0(r.known)}` : '—',
    r.delayed || r.delayNever ? `${int0(r.delayed)} 次 / ${r.delayAvg == null ? '—' : num(r.delayAvg, 1) + ' 分'} / ${r.delayMax == null ? '—' : num(r.delayMax, 0) + ' 分'}${r.delayNever ? `，另有 ${int0(r.delayNever)} 次睡到天亮都不会醒` : ''}` : '—'].map((v) => h('td', {text: String(v)}))))) : h('div', {class: 'dim small', text: '睡着时还没来过消息'}));
  box.append(h('div', {class: 'sub', text: '最近几次（新的在前）：按阶段会不会醒 vs 实际'}));
  box.append((d.recent || []).length ? h('div', {class: 'box small'}, d.recent.map((x) => h('div', {},
    h('span', {class: 'dim', text: fmtTimeS(x.at) + '  '}), `${x.label} · ${STAGE_NAME[x.stage] || '—'}　分量 ${num(x.s, 2)}${x.A != null && x.A !== x.s ? `（叠加 ${num(x.A, 2)}）` : ''} / 阈值 ${num(x.thr, 2)}　`,
    h('span', {class: 'badge ' + (x.would ? 'ok' : 'sleep'), text: x.would ? '会醒' : '不会醒'}), h('span', {class: 'dim', text: `（${STAGE_WHY[x.why] || x.why}）　实际：`}),
    x.actual === null ? h('span', {class: 'dim', text: '不详'}) : h('span', {class: 'badge ' + (x.actual ? 'warn' : 'ok'), text: x.actual ? '叫醒了' : '没叫醒'}),
    !x.would && x.delayMin != null ? h('span', {class: 'dim', text: `　要再睡 ${int0(x.delayMin)} 分钟才会碰上浅睡看到`}) : null, x.flags && x.flags.length ? h('span', {class: 'dim', text: `　${x.flags.map((f) => ({name: '叫了名字', summon: '喊醒', urgent: '说急'}[f] || f)).join('、')}`}) : null))) : h('div', {class: 'dim small', text: '睡着时还没来过消息'}));
  return box;
}
function renderSleep(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(renderStages(d.stages));
  b.append(h('div', {class: 'dim small', style: 'margin-top:10px', text: '睡着时记忆服务会整理一次：把当天重要的加固，找出差不多的、该淡的；快速眼动时拼出梦。这一步只列不改她的记忆；11-26 起另有「睡着时整合」真把很久没想起的旧聊天退出想起（经历概括过的直接退，没概括的先按天写两三句进 日子/整合/）。'}));
  b.append(h('div', {class: 'sub', text: '记忆强度'}), renderStrength(d.strength));
  b.append(h('div', {class: 'sub', text: '最近一次睡眠整理'}), renderReport(d.report));
  b.append(h('div', {class: 'sub', text: '最近的梦'}), renderDreams(d.dreams));
}

// 为什么（2026-10-31 lv2 原因记录，11-26 接上；后端 src/daughters-organs.js 的 causes，数据是 src/hormone-causes.js 的 explainState）
function renderCauses(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(organStamp(d, '好久没更新了（每分钟记一次，可能没开或还没重启）'));
  if (d.note) b.append(h('div', {class: 'dim small', text: d.note}));
  const sl = d.sleep || {};
  b.append(h('div', {class: 'small', style: 'margin:4px 0'}, `睡眠：${sl.phrase || '没什么异常'}　欠的觉约 ${num(sl.debtH, 1)} 小时（她平时睡约 ${num(sl.needH, 1)} 小时）`));
  b.append(h('div', {class: 'sub', text: '现在为什么是这样（偏离基线最多的几项）'}));
  if (!d.vars.length) b.append(h('div', {class: 'dim small', text: '各项都在基线附近，没有要说的原因'}));
  for (const v of d.vars) b.append(h('div', {class: 'organ-item'},
    h('div', {class: 'organ-head'}, h('b', {text: v.label}), h('span', {class: 'dim small', text: `${num(v.level, 2)}（基线 ${num(v.base, 2)}，${v.offset > 0 ? '+' : ''}${num(v.offset, 3)}）`})),
    h('div', {class: 'small'}, v.causes.map((x) => h('div', {}, `· ${x.text}`, h('span', {class: 'dim', text: `　${x.contrib > 0 ? '+' : ''}${num(x.contrib, 3)}`})))),
    v.amplifiers.length ? h('div', {class: 'felt', text: v.amplifiers.join('；')}) : null));
  b.append(h('div', {class: 'sub', text: '最近几笔（哪件事 → 哪一项 → 调节因子 → 变化前后 → 大约几点退回去）'}));
  b.append(d.recent.length ? h('div', {class: 'box small'}, d.recent.map((x) => h('div', {}, h('span', {class: 'dim', text: x.when + '  '}), `${x.text} → ${x.label} `,
    x.amp == null ? null : h('b', {text: (x.amp > 0 ? '+' : '') + num(x.amp, 3)}),
    h('span', {class: 'dim', text: `　${num(x.before, 2)} → ${num(x.after, 2)}${x.factors.length ? '　' + x.factors.join('、') : ''}${x.backAt ? '　约 ' + x.backAt + ' 退回' : ''}`})))) : h('div', {class: 'dim small', text: '还没有记录'}));
}

// 4d. 舌头、耳朵听语音（2026-11-05 做；听语音语气 11-08 转正，舌头 11-21 接上）
const TASTE_CN = {sweet: '甜', sour: '酸', bitter: '苦', salty: '咸', umami: '鲜', spicy: '辣', numb: '麻', astringent: '涩', cool: '凉'};
const KIND_CN = {'cook-taste': '做菜时尝', eat: '吃', tea: '下午茶'};
function renderTongue(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(h('div', {class: 'dim small', text: `在用：厨房里一吃、一喝、做菜一尝，舌头自己算这一口的味道（0–10，相互作用和冷热都算过），回话后面接一句「嘴里尝到：…」。网上查过 ${d.looked} 样，没查到 ${d.lookedEmpty} 样。`}));
  for (const r of d.recent || []) {
    const bars = Object.keys(TASTE_CN).filter((k) => (r.taste || {})[k] >= 0.5).map((k) => obar(TASTE_CN[k], r.taste[k], 10, {fmt: (v) => num(v, 1)}));
    b.append(h('div', {class: 'organ-item'},
      h('div', {class: 'organ-head'}, h('b', {text: r.what}), h('span', {class: 'chip', text: KIND_CN[r.kind] || r.kind}), h('span', {class: 'dim small', text: fmtDT(r.at) + (r.mood ? ` · 当时心情 ${r.mood.v}${r.mood.top ? '（' + r.mood.top + '）' : ''}` : '')})),
      h('div', {class: 'felt', text: r.sentence}),
      (r.sips || []).length ? h('div', {class: 'box small'}, r.sips.map((s) => h('div', {}, h('b', {text: s.what + '：'}), s.sentence))) : null,
      bars.length ? h('div', {}, bars) : null,
      (r.unknown || []).length ? h('div', {class: 'dim small', text: '认不得、先按名字猜的：' + r.unknown.join('、')}) : null));
  }
  const foods = (d.palate && d.palate.foods) || [];
  if (foods.length) {
    b.append(h('div', {class: 'sub', text: '吃过的（只记次数和当时心情，喜不喜欢以后从这里长）'}));
    b.append(h('div', {class: 'box small'}, foods.map((f) => h('div', {}, `${f.name} × ${f.times}`, h('span', {class: 'dim', text: f.moods.length ? `　心情 ${f.moods.join(' / ')}` : ''})))));
  }
}
function renderVoice(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(h('div', {class: 'dim small', text: '在用：每条 QQ 语音除了转成字，耳朵还量语速、停顿、音高起伏、轻重、笑 / 叹气 / 哽咽，她看到的字后面接一句「声音听着：…」。'}));
  for (const r of d.list || []) {
    b.append(h('div', {class: 'organ-item'},
      h('div', {class: 'organ-head'}, h('span', {class: 'dim small', text: fmtDT(r.at) + (r.seconds ? ` · ${r.seconds} 秒` : '')}), r.color ? h('span', {class: 'chip', text: r.color.replace(/（机器量的，不一定准）$/, '')}) : null),
      h('div', {class: 'said', text: '她看到的：' + r.line}),
      r.error ? h('div', {class: 'dim small', text: '没听成：' + r.error}) : h('div', {class: 'box small'}, (r.facts || []).map((f) => h('div', {text: f})))));
  }
}

// 4e. 眼睛、声带、鼻子（2026-11-05，src/organs/；看和说本来就在用，这里是记录；眼睛花、嗓子累 11-23 进「身上」；动图视频 11-27 改走新眼睛；鼻子 11-20 起新冒出来的味道醒来说一句）
const LOOK_KIND_CN = {image: '聊天的图', anim: '动图', video: '视频', file: '家里的文件'};
const LOOK_WHY_CN = {too_big: '太大', download: '下载失败', extract: '抽帧失败', format: '格式不对', empty: '没画面', other: '别的原因'};
const READ_MATCH_CN = {book: '对上梗本', library: '对上图书馆', search: '提醒可以去查'};
const VOICE_SRC_CN = {synth: '现场合成', cache: '合成过的同一句', edge: '备用合成音', library: '语音库里的'};
const VOICE_BLOCK_CN = {hour: '一小时上限', minute: '一分钟上限', hold: '发前看一眼压住了', peek: '发前看一眼压住了', off: '语音关着'};
const tally = (o, names) => Object.entries(o || {}).filter(([, n]) => n > 0).map(([k, n]) => `${names[k] || k} ${n}`).join('、');
const secs = (ms) => (ms == null ? '—' : `${num(ms / 1000, 1)} 秒`);
function renderEyes(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  const t = d.today || {}; const rd = t.read || {}; const sh = t.shadow; const bd = d.body || {};
  b.append(h('div', {class: 'dim small', text: '看图、动图、视频、家里的文件、认图里的字，每看一回记一笔（只记种类、看清没有、快慢，不记图里的字和号码）。'}));
  b.append(h('div', {class: 'box small'},
    h('div', {text: `今天看了 ${t.looks} 回，看清 ${t.clear} 回（${pcn(t.clearRate)}）：${tally(t.byKind, LOOK_KIND_CN) || '—'}`}),
    t.unclear ? h('div', {text: '没看清：' + tally(t.blurred, LOOK_WHY_CN)}) : null,
    h('div', {text: `认字：认过 ${rd.tried || 0} 张，认出字 ${rd.gotText || 0} 张${tally(rd.matched, READ_MATCH_CN) ? '，' + tally(rd.matched, READ_MATCH_CN) : ''}`}),
    h('div', {text: `快慢：平均 ${secs(t.avgMs)}${t.slow ? `，${t.slow} 回超过 5 秒` : ''}`}),
    sh ? h('div', {text: `11-27 前背地里比过（之后动图、视频都改走新眼睛，按原比例、只留画面换了的帧）：老路平均 ${sh.oldTokens} token，新眼睛 ${sh.newTokens} token（省 ${pcn(sh.saved)}，${sh.n} 回）`}) : null));
  b.append(h('div', {class: 'sub', text: '身体（11-23 起进「身上」那句）'}));
  b.append(...[bd.closed ? h('div', {class: 'dim small', text: '睡着了，闭着眼'}) : obar('眼睛花', bd.blur, 1, {fmt: pcn}), bd.closed ? null : obar('眼睛酸', bd.strain, 1, {fmt: pcn}), (bd.why || []).length ? h('div', {class: 'dim small', text: '因为' + bd.why.join('、')}) : null].filter(Boolean));
  b.append(h('div', {class: 'sub', text: '最近十回'}));
  b.append((d.recent || []).length ? h('div', {class: 'box small'}, d.recent.map((r) => h('div', {text: `${fmtDT(r.at)}　${LOOK_KIND_CN[r.kind] || r.kind}　${r.clear ? '看清了' : '没看清（' + (LOOK_WHY_CN[r.why] || r.why || '—') + '）'}${r.frames ? `　${r.frames} 帧` : ''}　${secs(r.ms)}`}))) : h('div', {class: 'dim small', text: '还没看过'}));
}
function renderLarynx(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  const t = d.today || {}; const lim = d.limit || {}; const bd = d.body || {};
  b.append(h('div', {class: 'dim small', text: '每发一条语音记一笔（只记几个字、几秒，不记原话和号码）。'}));
  b.append(h('div', {class: 'box small'},
    h('div', {text: `今天说了 ${t.said} 句、${num(t.seconds, 0)} 秒（试了 ${t.tries} 次）`}),
    lim.perHour ? h('div', {text: `这一小时还能说 ${lim.remainingHour} / ${lim.perHour} 句${lim.scope === 'session' ? '（妹妹按会话算，这里取最紧的那个）' : '（姐姐按人算）'}${lim.perMinute ? `；这一分钟还能说 ${lim.remainingMinute} / ${lim.perMinute}` : ''}`}) : null,
    h('div', {text: '声音从哪来：' + (tally(t.bySource, VOICE_SRC_CN) || '—')}),
    h('div', {text: t.verified ? `回读查到落地 ${t.verified.ok} / ${t.verified.checked}` : '不回读（姐姐那边发完不查）'}),
    tally(t.blocked, VOICE_BLOCK_CN) ? h('div', {text: '被挡：' + tally(t.blocked, VOICE_BLOCK_CN)}) : null,
    t.failed ? h('div', {text: `没发成 ${t.failed} 句`}) : null,
    h('div', {text: `合成服务：平均等 ${secs(t.avgWaitMs)}，最久 ${secs(t.maxWaitMs)}${t.coldStarts ? `，冷启动 ${t.coldStarts} 回` : ''}`})));
  b.append(h('div', {class: 'sub', text: '身体（11-23 起进「身上」那句）'}));
  b.append(...[obar('嗓子累', bd.tired, 1, {fmt: pcn}), obar('嗓子哑', bd.hoarse, 1, {fmt: pcn}), (bd.why || []).length ? h('div', {class: 'dim small', text: '因为' + bd.why.join('、')}) : null].filter(Boolean));
  b.append(h('div', {class: 'sub', text: '最近十句'}));
  b.append((d.recent || []).length ? h('div', {class: 'box small'}, d.recent.map((r) => h('div', {text: `${fmtDT(r.at)}　${VOICE_SRC_CN[r.source] || r.source}${r.chars ? `　${r.chars} 个字` : ''}${r.seconds ? `　${r.seconds} 秒` : ''}　${r.sent ? (r.verified === true ? '发出去了，查到落地' : r.verified === false ? '发出去了，没查到落地' : '发出去了') : (VOICE_BLOCK_CN[r.blocked] ? '被挡：' + VOICE_BLOCK_CN[r.blocked] : '没发成' + (r.error ? '：' + r.error : ''))}${r.waitMs != null ? `　等了 ${secs(r.waitMs)}` : ''}${r.warm === false ? '（服务刚拉起来）' : ''}`}))) : h('div', {class: 'dim small', text: '还没开过口'}));
}
const SMELL_FROM_CN = (src) => { const [k, v] = String(src || '').split(':'); return {weather: '外面的天气', fire: '客厅壁炉', mouth: '嘴里（后鼻腔）', room: '屋里的陈设', food: v || '厨房', person: v === 'sister' ? '姐姐身上' : v === 'fish' ? '妹妹身上' : '身上'}[k] || ''; };
function renderNose(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  const n = d.now || {};
  b.append(h('div', {class: 'dim small', text: '在用：每分钟算一遍闻到什么（在哪间屋、厨房和茶、天气、刚抱过的人），同一个味道闻久了会淡。新冒出来、够浓的味道（焦香、饭香这类，闻惯的海风不算），她醒来时说一句「刚感觉到」。'}));
  b.append(h('div', {class: 'sub', text: `现在（${fmtDT(n.at)}，${n.outdoors ? '在外面' : '在屋里'}${n.asleep ? '，睡着' : ''}${d.stale ? '，有一阵没更新了' : ''}）`}));
  const sm = n.smells || [];
  b.append(sm.length ? h('div', {}, sm.map((x) => obar(x.odor, x.felt, 10, {fmt: (v) => `${num(v, 1)}${x.felt < x.conc * 0.6 ? `（本来 ${num(x.conc, 1)}，闻惯了）` : ''}`, wide: true, title: (x.from || []).map(SMELL_FROM_CN).filter(Boolean).join('、')}))) : h('div', {class: 'dim small', text: '这会儿没闻到什么'}));
  if (sm.length) b.append(h('div', {class: 'dim small', text: '从哪来：' + sm.slice(0, 4).map((x) => `${x.odor} ← ${(x.from || []).map(SMELL_FROM_CN).filter(Boolean).join('、')}`).join('；')}));
  const td = d.today || {};
  b.append(h('div', {class: 'sub', text: `今天闻到过 ${td.kinds || 0} 种`}));
  if ((td.strongest || []).length) b.append(h('div', {class: 'box small', text: '最浓的：' + td.strongest.map((x) => `${x.odor} ${num(x.felt, 1)}`).join('、')}));
  b.append(h('div', {class: 'sub', text: '最近新闻到的'}));
  b.append((d.recent || []).length ? h('div', {class: 'box small'}, d.recent.map((r) => h('div', {text: `${fmtDT(r.at)}　${(r.onset || []).join('、')}`}))) : h('div', {class: 'dim small', text: '还没有'}));
}

// 4f. 海马体（2026-11-06，brain/hippocampus.py → 记忆服务 /hippocampus/status；src/organs/hippocampus-organ.js）：记、想起、睡觉整理、存，四块各一节。只看。
const HIPPO_LAYER_ORDER = ['当下', '经历', '模式', '信念', '身份'];
const kb = (n) => (n == null ? '—' : n >= 1048576 ? `${num(n / 1048576, 1)} MB` : `${Math.round(n / 1024)} KB`);
function renderHippocampus(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  const sv = d.service || {};
  if (d.from === 'service') b.append(h('div', {class: 'dim small', text: `记忆服务在${sv.ready === false ? '，索引还在建' : ''}（${sv.chunks == null ? '—' : Math.round(sv.chunks)} 块${sv.uptimeS != null ? `，起来 ${num(sv.uptimeS / 3600, 1)} 小时` : ''}）。只读：记、存、想起、睡觉整理各在哪，见方案 workspace/妈妈/方案-海马体-2026-11-06.md。`}));
  else b.append(h('div', {class: 'felt', text: `记忆服务没开，她这会儿想不起事。${sv.reason || ''}${d.from === 'snapshot' ? `下面是 ${fmtDT(d.snapshotAt)} 存下的样子。` : ''}`}));
  const lv = d.live;
  if (lv) b.append(h('div', {class: 'box small', text: `现数的：今天记下瞬间 ${lv.moments} 段，递过去 ${lv.offered} 回，自己搜 ${lv.self} 回`}));
  if (d.from === 'files') return;
  const e = d.encode || {}; const m = e.moments || {}; const ex = e.experiences || {}; const et = ex.today || {};
  b.append(h('div', {class: 'sub', text: '记'}));
  b.append(h('div', {class: 'box small'},
    h('div', {text: `今天记下瞬间 ${m.today ?? '—'} 段${tally(m.byPlace, {}) ? '（' + tally(m.byPlace, {}) + '）' : ''}，一共 ${m.total ?? '—'} 段${m.lastAt ? `，最近一段 ${fmtDT(m.lastAt)}` : ''}`}),
    h('div', {text: `经历库：今天新记 ${et.add ?? 0}、改说法 ${et.update ?? 0}、合并 ${et.merge ?? 0}；现有经历 ${ex.total ?? '—'} 条、这段日子 ${ex.scenes ?? '—'} 段、模式 ${ex.patterns ?? '—'} 条、信念 ${ex.beliefs ?? '—'} 条`})));
  const r = d.recall || {}; const u = r.used;
  b.append(h('div', {class: 'sub', text: '想起'}));
  b.append(h('div', {class: 'box small'},
    h('div', {text: `今天叫醒时递过去 ${(r.offered || {}).calls ?? 0} 回（${(r.offered || {}).picks ?? 0} 段），什么都没想起 ${(r.offered || {}).nothing ?? 0} 回；她自己搜 ${(r.self || {}).calls ?? 0} 回`}),
    u ? h('div', {text: `递过去的她回话里用上 ${u.used} / ${u.judged} 段（${pcn(u.rate)}）${u.waiting ? `，${u.waiting} 段刚递过去还没判` : ''}；今天睡眠回放 ${u.replay} 段`}) : h('div', {class: 'dim', text: '用上没有：这回没判（服务没开或轻量模式）'})));
  const cs = d.consolidate || {}; const ls = cs.lastSleep; const st = cs.strength;
  b.append(h('div', {class: 'sub', text: '睡觉整理'}));
  b.append(ls ? h('div', {class: 'box small', text: `最近一觉（${ls.sleepId}，${fmtDT(ls.at)}）：加固 ${ls.reinforced}、温习 ${ls.reviewed}、可合并 ${ls.mergeGroups} 组、该淡化 ${ls.fade}、梦 ${ls.dreams} 段；平均强度 ${num(ls.avgBefore, 3)} → ${num(ls.avgAfter, 3)}`}) : h('div', {class: 'dim small', text: '还没整理过'}));
  if (st) {
    b.append(obar('平均记得牢', st.avg, 1, {fmt: pcn, wide: true}));
    const bl = st.byLayer || {};
    const layers = HIPPO_LAYER_ORDER.filter((k) => bl[k]);
    b.append(...layers.map((k) => obar(k, bl[k].avg, 1, {fmt: pcn, wide: true, title: bl[k].halfLife ? `半衰期 ${bl[k].halfLife} 天` : '不衰减'})));
    b.append(h('div', {class: 'dim small', text: '各层：' + layers.map((k) => `${k} ${bl[k].n} 块（${bl[k].halfLife ? `半衰期 ${bl[k].halfLife} 天` : '不衰减'}）`).join('、')}));
    b.append(h('div', {class: 'dim small', text: `加固过 ${st.reinforced ?? '—'} 块，快淡了（< 20%）${st.weak ?? '—'} 块${st.usage ? `；历来用上 ${st.usage.used}、自己搜 ${st.usage.self}、递过去没用上 ${st.usage.offered}、回放 ${st.usage.replay}` : ''}`}));
  }
  const so = d.store || {}; const db = so.db || {}; const cp = so.compare || {};
  b.append(h('div', {class: 'sub', text: '存'}));
  b.append(h('div', {class: 'box small'},
    h('div', {text: `她的本子 ${(so.notebooks || {}).files ?? '—'} 本 ${kb((so.notebooks || {}).bytes)}（她自己写、自己改，是真本）；聊天记录 ${(so.chatLogs || {}).files ?? '—'} 份 ${kb((so.chatLogs || {}).bytes)}；向量索引 ${kb((so.vectors || {}).bytes)}`}),
    db.exists ? h('div', {text: `记忆库（家里人共用一个文件）${kb(db.bytes)}${db.memories ? `；她的记忆 ${db.memories.active} 条（从本子里消失的 ${db.memories.gone} 条留着历史）` : ''}${db.eventsToday != null ? `；今天的事件 ${db.eventsToday} 条` : ''}`}) : h('div', {class: 'dim', text: '记忆库还没建'}),
    db.eventsTodayByKind ? h('div', {class: 'dim', text: Object.entries(db.eventsTodayByKind).map(([k, n]) => `${k} ${n}`).join('、')}) : null,
    (cp.fixed || {}).n ? h('div', {text: `修过之后量的 ${cp.fixed.n} 次：第一条对上 ${pcn(cp.fixed.top1Same)}，递过去的重合 ${pcn(cp.fixed.recallOverlap)}`}) : null,
    (cp.usage || {}).differ ? h('div', {text: `两边挑的不一样 ${cp.usage.differ} 回，她用上的：老的 ${cp.usage.old.used} / ${cp.usage.old.picks} 段（其中真递给她的 ${cp.usage.old.usedOffered} / ${cp.usage.old.offered}），新的 ${cp.usage.new.used} / ${cp.usage.new.picks} 段（其中真递给她的 ${cp.usage.new.usedOffered} / ${cp.usage.new.offered}）`}) : null,
    cp.all ? h('div', {text: `双轨对比（新库挑的 vs 现在想起的）：全部 ${cp.all.n} 次，第一条对上 ${pcn(cp.all.top1Same)}；最近两天 ${(cp.recent || {}).n ?? 0} 次，第一条对上 ${pcn((cp.recent || {}).top1Same)}，递过去的重合 ${pcn((cp.recent || {}).recallOverlap)}${cp.running ? '' : '（一天没有新对比了）'}`}) : null));
}

// 看病记录（2026-11-05，src/clinic.js 写的 共享/看病记录.jsonl）：姐姐体检、看病、妹妹说不舒服，一条一行，新的在前
const CLINIC_KIND = {action: '看病', checkup: '体检', unwell: '说不舒服'};
const CLINIC_DELIVERED = {inject: '递给正在说话的姐姐', wake: '叫醒了姐姐', fallback: '姐姐没接上，写信给妈妈、发 QQ 给老大'};
// 心里的余温（2026-11-05 做、11-23 接上，src/afterglow.js 的 afterglowOrgan）：还没淡的、刚淡掉的、递给她的。只看。
const AG_KIND = {wake: '醒来会带', push: '会递给正在说话的'};
function renderAfterglow(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(h('div', {class: 'dim small', text: `在用（11-23 起）：聊完一件事那份心情记一条，按强度慢慢淡（强度 1 / 2 / 3 半衰期约 1.5 / 6 / 24 小时）。还没淡的会进她的提示，也会递给正在说话的她；共记过 ${d.total} 条。`}));
  const item = (r) => h('div', {class: 'organ-item'},
    h('div', {class: 'organ-head'}, h('b', {text: r.what}), h('span', {class: 'chip', text: `强度 ${r.strength} · 剩 ${num(r.warm, 2)}`}), h('span', {class: 'dim small', text: fmtDT(r.at) + (r.where ? ' · ' + r.where : '') + (r.source ? ' · 来自' + r.source : '') + (r.n > 1 ? ` · 合并 ${r.n} 次` : '')})),
    h('div', {class: 'felt', text: r.felt}));
  b.append(h('div', {class: 'sub', text: '还没淡的'}));
  if ((d.alive || []).length) d.alive.forEach((r) => b.append(item(r))); else b.append(h('div', {class: 'dim small', text: '现在心里没有挂着的'}));
  if ((d.would || []).length) {
    b.append(h('div', {class: 'sub', text: '递给她的（最近几段）'}));
    b.append(h('div', {class: 'box small'}, d.would.map((w) => h('div', {}, h('span', {class: 'dim', text: `${fmtDT(w.at)} ${AG_KIND[w.kind] || w.kind}${w.place ? '（' + w.place + '）' : ''}：`}), h('div', {style: 'white-space:pre-wrap', text: w.text.trim()})))));
  }
  if ((d.faded || []).length) { b.append(h('div', {class: 'sub', text: '刚淡掉的'})); b.append(h('div', {class: 'box small'}, d.faded.map((r) => h('div', {text: `${fmtDT(r.at)}　${r.what}：${r.felt}`})))); }
}
function renderClinic(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(h('div', {class: 'dim small', text: (d.enabled ? '' : '还没开。') + '姐姐能给自己和妹妹体检、看病（四个动作：重开抖音私信窗口、叫醒记忆服务、清掉卡住的锁、重开QQ工具进程）；妹妹不舒服就找姐姐。没看好会自动给妈妈写信、给老大发 QQ。'}));
  if (!(d.list || []).length) { b.append(h('div', {class: 'dim small', text: '还没有看病记录'})); return; }
  for (const r of d.list) {
    const tag = r.kind === 'action' ? (r.skipped ? '看着是好的，没动' : r.healed ? '好了' : '没好') : r.kind === 'unwell' ? (CLINIC_DELIVERED[r.delivered] || r.delivered) : '';
    b.append(h('div', {class: 'organ-item'},
      h('div', {class: 'organ-head'}, h('b', {text: (CLINIC_KIND[r.kind] || r.kind) + (r.action ? '：' + r.action : '')}), tag ? h('span', {class: 'chip', text: tag}) : null, h('span', {class: 'dim small', text: fmtDT(r.at) + (r.by === 'sister' && who === 'fish' ? ' · 姐姐给看的' : '')})),
      r.what ? h('div', {class: 'said', text: '她说：' + r.what}) : null,
      r.did ? h('div', {text: '做了：' + r.did + (r.undone ? '；' + r.undone : '')}) : null,
      h('div', {class: 'dim small', text: [r.before && '之前：' + r.before, r.after && '之后：' + r.after, r.summary && '体检：' + r.summary].filter(Boolean).join('　')})));
  }
}

// 身体核心（2026-11-05 做，11-21 接到她们身上；后端 src/daughters-organs.js 的 core，数据是 src/physio/ 存的 physio-<who>.json）。
// 每个系统一张小卡（一条曲线 + 几个数），下面是 13 种激素和最近一天的曲线。
function coreCurve(list, endAt, stepMs, o = {}) { // 几条曲线叠在一起；横轴按 stepMs 一点；o.min / o.max 纵轴范围
  const W = o.W || 560, H = o.H || 140, L = 34, R = 8, T = 8, B = 20;
  const n = Math.max(0, ...list.map((s) => s.vals.length));
  if (n < 2) return h('div', {class: 'dim small', text: '曲线还没攒够（每分钟记一点）'});
  const lo = o.min ?? 0, hi = o.max ?? 1, span = hi - lo || 1;
  const x = (i, len) => L + (W - L - R) * (i + (n - len)) / (n - 1), y = (val) => T + (H - T - B) * (1 - Math.max(0, Math.min(1, (val - lo) / span)));
  const s = sv('svg', {class: 'chart', viewBox: `0 0 ${W} ${H}`, role: 'img'});
  for (let i = 0; i <= 4; i++) { const v = lo + span * i / 4; s.append(sv('line', {x1: L, x2: W - R, y1: y(v), y2: y(v), stroke: 'currentColor', opacity: '.12'}), sv('text', {x: L - 4, y: y(v) + 3, 'text-anchor': 'end'}, num(v, 1))); }
  const every = Math.max(1, Math.round((o.tickMs || 3 * 3600e3) / stepMs));
  for (let k = 0; k * every < n; k++) { const i = n - 1 - k * every; s.append(sv('line', {x1: x(i, n), x2: x(i, n), y1: T, y2: H - B, stroke: 'currentColor', opacity: '.1'}), sv('text', {x: x(i, n), y: H - 6, 'text-anchor': k === 0 ? 'end' : 'middle'}, fmtTime(endAt - k * every * stepMs))); }
  for (const se of list) {
    let d = '', pen = false;
    se.vals.forEach((val, i) => { if (val == null) { pen = false; return; } d += `${pen ? 'L' : 'M'}${x(i, se.vals.length).toFixed(1)},${y(val).toFixed(1)}`; pen = true; });
    if (d) s.append(sv('path', {d, fill: 'none', stroke: se.color, 'stroke-width': 1.6, 'stroke-linejoin': 'round', 'stroke-dasharray': se.dash || ''}, sv('title', {}, se.name)));
  }
  return s;
}
function coreLegend(list) { return h('div', {class: 'legend'}, list.map((s) => h('span', {class: 'chip'}, h('i', {style: `background:${s.color}`}), s.name))); }
const CORE_HOR_COLOR = {cortisol: 'var(--warn)', melatonin: 'var(--think)', insulin: 'var(--ok)', ghrelin: 'var(--accent2)', oxytocin: 'var(--sis)', adrenaline: 'var(--bad)', serotonin: 'var(--fish)', dopamine: 'var(--accent)'};
const CORE_EV_NAME = {eat: '吃', drink: '喝', touch: '被碰', activity: '干活', stairs: '上下楼', talk: '说话', mind: '心里一下', spoiled: '吃坏了', sing: '唱歌'};
const CORE_KIND_NAME = {hug: '抱', kiss_cheek: '亲脸颊', kiss_forehead: '亲额头', pat_head: '摸头', hold_hand: '牵手', poke: '戳', lean: '靠着', tuck: '掖被子', nudge: '推肩膀', shake: '摇', carry: '抱回屋', blanket: '盖毯子', ruarua_tail: 'ruarua 尾巴', ruarua_wings: 'ruarua 翅膀', other: '别的碰法', cook: '做饭', wash: '洗碗', tea: '泡茶', walk: '走动', bath: '泡澡', praised: '被夸', scolded: '被凶', comforted: '被安慰', novelty: '新鲜事', explored: '逛了逛', created: '写了东西', topic: '聊到兴趣', coquette: '被撒娇', cold: '被冷落', hushed: '被说别吵', misunderstood: '被误会', interrupted: '被打断'};
const coreKind = (k) => CORE_KIND_NAME[k] || k;
function renderCore(who, c, d) {
  const b = clear(c.body);
  if (!d || d.ok === false) { b.append(unavail(d)); return; }
  b.append(organStamp(d, '好久没更新了（可能没开，或这个进程没在跑）'));
  b.append(h('div', {class: 'dim small', text: '在用（11-21 接上）：饿、渴、冷热、累、疼、困、上厕所、例假、自然醒，她身上的感觉都从这里来。激素是相对水平（0～1，0.5 左右算平常），不是化验单数值。卡片右上角写着这个系统做到哪了。'}));
  const n = d.now || {}, sy = n.systems || {}, ms = (d.minute || {}).series || {}, sl = n.sleep || {};
  const chips = h('div', {class: 'chips', style: 'margin:6px 0'});
  const chip = (label, v) => chips.append(h('span', {class: 'chip'}, label + ' ', h('b', {text: v})));
  chips.append(h('span', {class: 'badge ' + (sl.asleep ? 'sleep' : 'ok'), text: sl.asleep ? '睡着' : '醒着'}));
  chip('血糖', `${num(n.glucose, 1)} mmol/L`); chip('体温', `${num((n.temp || {}).core, 2)}°C`); chip('手', `${num((n.temp || {}).hand, 1)}°C`);
  chip('心率', int0(n.hr)); chip('血压', `${int0((n.bp || {}).sys)}/${int0((n.bp || {}).dia)}`); chip('呼吸', `${num((n.resp || {}).rate, 1)} 次/分`);
  chip('缺水', `${int0((n.water || {}).deficit)} 毫升`); chip('睡眠债', `${num(sl.debtH, 1)} 小时`); chip('作息', `${num(sl.habitSleep, 1)} 点睡 · ${num(sl.habitWake, 1)} 点起`);
  b.append(chips);
  const grid = h('div', {class: 'org-cols'});
  const sysCard = (id, lines, chart) => {
    const v = sy[id] || {};
    grid.append(h('div', {class: 'org-col', 'data-sec': 'core-' + id, style: 'border:1px solid var(--line);border-radius:8px;padding:6px 8px'},
      h('div', {style: 'display:flex;justify-content:space-between;gap:6px'}, h('b', {text: v.name || id}), h('span', {class: 'dim small', text: v.stage || ''})),
      chart || null, h('div', {class: 'small'}, lines.filter(Boolean).map((t) => h('div', {text: t})))));
  };
  const dg = sy.digestion || {}, ci = sy.circulation || {}, rs = sy.respiration || {}, ur = sy.urinary || {}, en = sy.endocrine || {}, rp = sy.reproductive || {}, sk = sy.skin || {}, mu = sy.musculo || {}, im = sy.immune || {};
  sysCard('digestion', [`胃里 ${int0(dg.stomachMl)} 毫升（饱 ${pcn(dg.full)}${dg.stretched > 0.2 ? '，撑' : ''}）· 饿 ${pcn(dg.hunger)}`, `肝糖原 ${int0(dg.liverGlycogen)} 克 · 大肠 ${pcn(dg.colon)} · 近一天热量 ${int0(dg.kcalDay)} 千卡`, dg.mealHoursAgo == null ? '还没记到吃饭' : `上一顿 ${num(dg.mealHoursAgo, 1)} 小时前`, dg.upset > 0.1 ? `肠胃闹着 ${pcn(dg.upset)}` : ''],
    h('div', {}, h('div', {class: 'dim small', text: '血糖（最近四小时）'}), spark(ms.glucose, {color: 'var(--ok)', min: 3, max: 9})));
  sysCard('circulation', [`血压 ${int0(ci.sys)}/${int0(ci.dia)} · 手脚血流 ${pcn(ci.perfusion)}`, `体温 ${num(ci.core, 2)}（设定点 ${num(ci.setpoint, 2)}）· 身边 ${num(ci.around, 1)}°C`, `手 ${num(ci.hand, 1)}°C · 脚 ${num(ci.foot, 1)}°C${ci.shiver > 0.05 ? ' · 发抖' : ''}${ci.sweat > 0.1 ? ' · 出汗' : ''}`],
    h('div', {}, h('div', {class: 'dim small', text: '心率（最近四小时）'}), spark(ms.hr, {color: 'var(--bad)'})));
  sysCard('respiration', [`呼吸 ${num(rs.rate, 1)} 次/分 · 血氧 ${num(rs.spo2, 1)}%`, `一口气 ${pcn(rs.air)}${rs.breathless ? '（喘）' : ''} · 叹气每小时 ${num(rs.sighsPerHour, 0)} 次，今天 ${int0(rs.sighsToday)} 次`],
    h('div', {}, h('div', {class: 'dim small', text: '呼吸频率（最近四小时）'}), spark(ms.resp, {color: 'var(--accent)'})));
  sysCard('urinary', [`缺水 ${int0(ur.deficitMl)} 毫升 · 渴 ${pcn(ur.thirst)}`, `膀胱 ${int0(ur.bladderMl)} 毫升（想去 ${pcn(ur.urge)}）· 今天上了 ${int0(ur.peeToday)} 次${ur.nightUrge ? ` · 夜里憋醒 ${ur.nightUrge} 次` : ''}`],
    h('div', {}, h('div', {class: 'dim small', text: '膀胱（最近四小时）'}), spark(ms.bladder, {color: 'var(--warn)', min: 0, max: 450})));
  const pin = en.pineal || {};
  const sleepyList = [{name: '松果体算的困', color: 'var(--think)', vals: ms.sleepy || []}, {name: 'lv2 的困', color: 'var(--muted)', vals: ms.lv2Sleepy || [], dash: '4 3'}];
  sysCard('endocrine', [`松果体的困 ${pcn(pin.sleepy)} · lv2 的困 ${pcn(pin.lv2Sleepy)} · 睡眠压力 ${pcn(pin.sleepPressure)}`, `垂体：促肾上腺 ${pcn((en.pituitary || {}).acth)} · 抗利尿 ${pcn((en.pituitary || {}).adh)} · 促甲状腺 ${pcn((en.thyroid || {}).tsh)}`],
    h('div', {}, coreLegend(sleepyList), coreCurve(sleepyList, (d.minute || {}).endAt, 60e3, {H: 90, W: 300, tickMs: 3600e3})));
  sysCard('reproductive', [`第 ${int0(rp.day)} / ${int0(rp.len)} 天 · ${rp.phaseName || '—'} · 体温 +${num(rp.tempShift, 2)}`, `生活方式负担 ${pcn(rp.lifestyleLoad)}（三成以下经期不疼）· 疼 ${pcn(rp.cramps)} · 经前不适 ${pcn(rp.pms)}`],
    h('div', {}, obar('雌激素', rp.estrogen, 1, {fmt: pcn, color: 'var(--sis)'}), obar('孕激素', rp.progesterone, 1, {fmt: pcn, color: 'var(--think)'})));
  sysCard('skin', [`压 ${pcn(sk.pressure)} · 被碰的暖 ${pcn(sk.warmTouch)} · 盖着 ${pcn(sk.covered)}${sk.lastTouch ? ` · 上一次：${coreKind(sk.lastTouch)}` : ''}`, `今天被碰 ${int0(sk.touchedToday)} 次`],
    h('div', {}, ['cold', 'hot', 'goosebumps', 'itch', 'coldPain'].map((k) => obar({cold: '冷', hot: '热', goosebumps: '鸡皮疙瘩', itch: '痒', coldPain: '冻得疼'}[k], sk[k], 1, {fmt: pcn, wide: true}))));
  sysCard('musculo', [`今天上下楼 ${int0(mu.floorsToday)} 层 · 坐着 ${int0(mu.sittingMin)} 分钟`],
    h('div', {}, obar('累', mu.fatigue, 1, {fmt: pcn}), obar('酸', mu.soreness, 1, {fmt: pcn, color: 'var(--warn)'}), obar('僵', mu.stiff, 1, {fmt: pcn, color: 'var(--muted)'}), h('div', {class: 'dim small', text: '活动量（最近四小时）'}), spark(ms.act, {color: 'var(--accent2)', min: 0, max: 1})));
  sysCard('immune', [`${im.phase || '—'} · 冷量 ${int0(im.chill)} / ${int0(im.chillThreshold)}`, `感冒 ${pcn(im.infection)} · 发炎 ${pcn(im.inflammation)}${im.fever > 0.05 ? ` · 发烧 +${num(im.fever, 1)}°C` : ''} · 肠胃 ${pcn(im.gutUpset)}`],
    h('div', {}, obar('底子', im.reserve, 1, {fmt: pcn, color: im.reserve < 0.7 ? 'var(--warn)' : 'var(--ok)'})));
  const ma = sy.mass || {}, wo = sy.wounds || {}, ca = sy.care || {};
  const kg = (v) => `${Number(v) >= 0 ? '+' : ''}${num(v, 2)} 公斤`;
  sysCard('mass', [`比平常 ${kg(ma.deltaKg)} · 称出来 ${kg(ma.scaleDeltaKg)}（含水和吃下去的）`, `这周的走势 ${kg(ma.trendKg)}`]);
  // 2026-11-27 吃得怎么样（physio/diet.js）：这三天大概一天吃了多少，营养跟不跟得上，肚子、胃、乏
  const di = sy.diet || {}, dp = di.perDay || {};
  if (sy.diet) sysCard('diet', [`一天大约：纤维 ${num(dp.fiberG, 1)} 克（要 25 上下）· 蔬果 ${num(dp.produce, 1)} 份 · 蛋白 ${int0(dp.proteinG)} 克 · 甜点 ${num(dp.sweets, 1)} · ${num(dp.meals, 1)} 顿`, `营养跟不上 ${pcn(di.nutri)} · 发乏 ${pcn(di.malaise)}`, `肚子胀 ${pcn(di.constipation)}（${num(di.sinceBowelH, 0)} 小时没上大号）· 胃不舒服 ${pcn(di.gastric)}`]);
  sysCard('wounds', [(wo.list || []).length ? `现在 ${int0(wo.open)} 处 · 疼 ${pcn(wo.pain)}` : '现在没有伤', ...(wo.list || []).map((x) => `${x.site}${x.what}：${x.stage}${x.covered ? '，贴着' : ''}${x.infected ? '，发炎了' : ''}`), `好了的 ${int0(wo.healedTotal)} 处`]);
  sysCard('care', [`止痛 ${pcn(ca.analgesic)} · 退烧 ${pcn(ca.antipyretic)} · 肠胃药 ${pcn(ca.gutMed)}`, `暖水袋 ${pcn(ca.hotpack)} · 护肤 ${pcn(ca.lotion)}`]);
  b.append(grid);
  b.append(h('div', {class: 'sub', 'data-sec': 'core-hormones', text: '主激素（相对水平；鼠标停在条上看管什么、现在为什么）'}));
  const hor = n.hormones || {};
  b.append(h('div', {class: 'bars w2'}, Object.entries(hor).map(([k, x]) => {
    const why = (x.why || []).map((w) => `${w.k} ${w.v > 0 ? '+' : ''}${num(w.v, 2)}`).join('、');
    return obar(x.name || k, x.v, 1, {fmt: pcn, wide: true, title: `${x.what ? '管什么：' + x.what + '；' : ''}现在：${why || '平常'}`, color: CORE_HOR_COLOR[k]});
  })));
  // 2026-11-27 老大「激素页没有详细的如催产素这样的激素说明」：每种激素一块，直接展开：哪里分泌、管什么、什么让它升降、高了低了怎样、在她身上接到哪儿、现在为什么
  if (Object.values(hor).some((x) => x.about)) {
    const ROWS = [['from', '哪里来'], ['does', '管什么'], ['up', '什么让它升'], ['down', '什么让它降'], ['high', '高了会'], ['low', '低了会'], ['wired', '在她身上接到']];
    b.append(h('div', {class: 'sub', 'data-sec': 'hormone-about', text: '每种激素是什么（点名字收起 / 展开）'}));
    b.append(h('div', {class: 'hormone-about'}, Object.entries(hor).filter(([, x]) => x.about).map(([k, x]) => {
      const why = (x.why || []).filter((w) => Math.abs(w.v) >= 0.005).map((w) => `${w.k} ${w.v > 0 ? '+' : ''}${num(w.v, 2)}`).join('、');
      return h('details', {open: true, style: 'margin:6px 0;padding:6px 10px;border-radius:8px;background:var(--chip)'},
        h('summary', {}, h('b', {text: x.name || k}), h('span', {class: 'dim small', text: `　现在 ${pcn(x.v)}${why ? '　·　现在为什么：' + why : ''}`})),
        h('div', {class: 'small', style: 'margin-top:4px;line-height:1.6'}, ROWS.filter(([f]) => x.about[f]).map(([f, label]) => h('div', {}, h('span', {class: 'dim', text: label + '：'}), x.about[f]))));
    })));
  } else if (Object.values(hor).some((x) => x.what)) b.append(h('details', {}, h('summary', {class: 'small dim', text: '每种激素管什么'}), h('div', {class: 'box small'}, Object.entries(hor).filter(([, x]) => x.what).map(([k, x]) => h('div', {}, h('b', {text: (x.name || k) + '：'}), x.what)))));
  const ds = (d.daily || {}).series || {};
  const dayList = ['cortisol', 'melatonin', 'insulin', 'ghrelin', 'oxytocin', 'serotonin'].map((k) => ({name: (hor[k] || {}).name || k, color: CORE_HOR_COLOR[k], vals: ds[k] || []}));
  b.append(h('div', {class: 'sub', text: '最近一天的激素（每十分钟一点）'}), coreLegend(dayList), coreCurve(dayList, (d.daily || {}).endAt, 600e3));
  const tList = [{name: '核心体温', color: 'var(--bad)', vals: ds.core || []}];
  b.append(h('div', {class: 'sub', text: '最近一天的核心体温'}), coreCurve(tList, (d.daily || {}).endAt, 600e3, {min: 35.8, max: 38, H: 110}));
  const evs = d.events || [];
  b.append(h('div', {class: 'sub', text: '最近记到的事'}));
  b.append(evs.length ? h('div', {class: 'box small'}, [...evs].reverse().map((e) => h('div', {text: `${fmtTime(e.at)}　${CORE_EV_NAME[e.type] || e.type}${e.giver ? '（她碰别人）' : ''}${e.what ? '：' + coreKind(e.what) : ''}`}))) : h('div', {class: 'dim small', text: '还没记到吃喝、被碰、上下楼这些事'}));
}

const ORGAN_VIEWS = {
  ear: {title: '耳朵', render: renderEar},
  voice: {title: '耳朵听语音（语气）', nav: '听语音', render: renderVoice},
  clinic: {title: '看病记录', nav: '看病', render: renderClinic},
  afterglow: {title: '心里的余温', nav: '余温', render: renderAfterglow},
  tongue: {title: '舌头（味道）', nav: '舌头', render: renderTongue},
  eyes: {title: '眼睛（看图 · 认字）', nav: '眼睛', render: renderEyes},
  larynx: {title: '声带（发语音）', nav: '声带', render: renderLarynx},
  nose: {title: '鼻子（嗅觉）', nav: '鼻子', render: renderNose},
  hippocampus: {title: '海马体（记 · 想起 · 睡觉整理 · 存）', nav: '海马体', render: renderHippocampus},
  vitals: {title: '身体（心率 · 脑电波 · 负荷）', nav: '身体', render: renderVitals},
  core: {title: '身体核心（生理层 · 九个系统）', nav: '身体核心', render: renderCore},
  nerves: {title: '神经（调质 · 通路）', nav: '神经', render: renderNerves},
  bonds: {title: '关系（亲近 · 气氛 · 走神 · 熟练）', nav: '关系', render: renderBonds},
  causes: {title: '为什么（心里那几样的原因记录）', nav: '为什么', render: renderCauses},
  sleep: {title: '睡眠和梦', nav: '睡眠和梦', render: renderSleep}
};
const ORGAN_KEYS = Object.keys(ORGAN_VIEWS);
