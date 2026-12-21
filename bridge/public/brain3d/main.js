// 3D 大脑页（2026-11-05）的界面：取数据、左右两块面板、切换姐妹俩、点一个点看那段记忆。一律 textContent / createElement，不拼 HTML。
// 皮层网格的署名（Anderson Winkler，CC BY-SA 3.0）在页面底下和 index.html 的注释里。
import { BrainScene, isMobile } from './scene.js';
import { decodeGraph, selectWindow, topLinks, regionActivity, stats, beliefPoints } from './data.js';
import { REGION_IDS, REGION_SITES } from './regions.js';

const $ = (s) => document.querySelector(s);
const WHO_OF = { whale: 'fish', sister: 'sister', sanmei: 'sanmei' }; // 12-16 白珑（三妹）也进来          // 记忆服务叫 whale，身体那边叫 fish
const NAME_OF = { whale: '小鲸鱼', sister: '姐姐', sanmei: '白珑' };
const ACTIVITY_REFRESH_MS = 30_000;                             // 「刚想起」「脑区亮不亮」每 30 秒刷一次（图本身 45 秒缓存）
const tokenHeaders = () => { let t = globalThis.__brain3dToken;

 try { t ||= localStorage.getItem('consoleToken'); } catch { /* 没存储 */ }

 return t ? { 'x-console-token': t } : {}; };

function el(tag, props = {}, ...kids) {
  const e = document.createElement(tag);

  for (const [k, v] of Object.entries(props)) { if (k === 'style') Object.assign(e.style, v); else if (k === 'text') e.textContent = v; else e.setAttribute(k, v); }

  for (const k of kids) if (k != null) e.append(k);

  return e;
}

const clear = (node) => { while (node.firstChild) node.firstChild.remove();

 return node; };

function status(msg, err = false) { const s = $('#status'); s.textContent = msg || ''; s.style.display = msg ? 'block' : 'none'; s.classList.toggle('err', err); }

function fmtTime(ms) {
  if (!ms) return '没记时间';

  try { return new Date(ms).toLocaleString('zh-CN', { timeZone: 'Asia/Shanghai', hour12: false, year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' }); } catch { return new Date(ms).toISOString(); }
}

async function getJson(url) {
  const r = await fetch(url, { headers: tokenHeaders(), cache: 'no-store' });
  let j = null;

 try { j = await r.json(); } catch { /* 下面报 */ }

  if (r.status === 401 || r.status === 403) throw new Error('令牌不对：从控制台的链接重新打开这一页');
  if (!r.ok || !j || j.ok === false) throw new Error(j?.error || `HTTP ${r.status}`);

  return j;
}

async function getBuffer(name) {
  const r = await fetch(`/brain3d/cortex/${name}`, { headers: tokenHeaders() });

  if (r.status === 404) throw new Error('皮层网格不在本机：请自行下载 memory-brain 仓库 dsh/dafeiyu-3d-brain/cortex/（Anderson Winkler，CC BY-SA 3.0），放到 third_party/dafeiyu-3d-brain/cortex/');
  if (!r.ok) throw new Error(`皮层网格取不到（${name}：HTTP ${r.status}）`);

  return r.arrayBuffer();
}

// 2026-11-10 老大：「读不到记忆：记忆服务没有回应」。记忆多了，图过期后重算要 17～30 秒，控制台等不够就报错；记忆服务其实还在算，算完会存一会儿，隔两秒再要一次就拿到了
const GRAPH_RETRIES = 3, GRAPH_RETRY_MS = 2000;

async function getGraphJson(url, seq) {
  for (let tries = 0; ; tries++) {
    try { return await getJson(url); } catch (error) {
      if (tries >= GRAPH_RETRIES || seq !== state.seq || !/没有回应/.test(error.message)) throw error;
      status('记忆比较多，还在整理，再等一下…');
      await new Promise((r) => { setTimeout(r, GRAPH_RETRY_MS); });
    }
  }
}

const qp = new URLSearchParams(location.search);
const state = { brain: ({ sister: 'sister', sanmei: 'sanmei' })[qp.get('brain') || qp.get('who')] || 'whale', all: false, raw: null, view: null, scene: null, timer: 0, seq: 0, beliefs: null, activeBelief: '' };

function renderLeft(view, act, meta) {
  const s = stats(view.nodes, view.links, meta);
  $('#nNodes').textContent = String(s.nodes);
  $('#nLinks').textContent = `画了 ${view.drawn} 条最强的线`;
  $('#window').textContent = state.all ? '远的也在（点多了可能会卡）' : `先给最近 30 天和重要的（全部 ${state.raw.nodes.length} 个点里挑的）`;
  const types = clear($('#types'));

  for (const t of s.types) types.append(el('div', { class: 'row' }, el('span', { class: 'sw', style: { background: t.color } }), el('span', { text: t.label }), el('span', { class: 'n', text: String(t.count) })));

  const regions = clear($('#regions'));
  const byId = Object.fromEntries((meta.regions || []).map((r) => [r.id, r]));
  const order = [...REGION_IDS].sort((a, b) => (act[b]?.level || 0) - (act[a]?.level || 0));

  for (const rid of order) {
    const r = byId[rid], a = act[rid];

 if (!a || !a.count) continue;

    const why = rid === 'amygdala' && a.swing > 0.2 && a.swing >= a.level - 0.001 ? '心情起伏' : a.recalled ? `刚想起 ${a.recalled}` : '';
    const bar = el('span', { class: 'bar-in' }, el('i', { style: { width: `${Math.round(a.level * 100)}%`, background: r?.color || '#46dfff' } }));
    regions.append(el('div', { class: 'row', title: `${r?.name || rid}：${r?.holds || ''}。挂在${REGION_SITES[rid]?.where || '皮层'}` },
      el('span', { class: 'sw', style: { background: r?.color || '#46dfff' } }), el('span', { text: r?.name || rid, style: { minWidth: '72px' } }), bar,
      el('span', { class: 'n', text: why || String(a.count) })));
  }
}

async function renderBody() {
  const box = $('#body'), who = WHO_OF[state.brain], {seq} = state;

  try {
    const j = await getJson(`/api/daughters/summary?who=${who}`);

    if (seq !== state.seq) return;

    clear(box);
    const line = (label, value, note) => box.append(el('div', { class: 'row' }, el('span', { class: 'muted', text: label, style: { minWidth: '40px' } }), el('span', { text: value }), note ? el('span', { class: 'n', text: note }) : null));

    if (j.state?.ok) line('此刻', j.state.label || '—', j.state.doing ? String(j.state.doing).slice(0, 16) : '');
    if (j.mood?.ok) { line('心情', `${j.mood.word || '—'} ${j.mood.score ?? ''}`);

 if (j.mood.reason) box.append(el('div', { class: 'muted', text: String(j.mood.reason).slice(0, 80) })); }

    if (j.stress?.ok) line('压力', `${Math.round((j.stress.level || 0) * 100)}%`, j.stress.felt ? String(j.stress.felt).slice(0, 14) : '');
    if (j.heart?.ok) line('心率', `${j.heart.bpm ?? '—'} 次/分`);
    if (j.wave?.ok) line('脑电', j.wave.label || '—');
    if (j.energy?.ok) line('精力', `${Math.round((j.energy.value || 0) * 100)}%`, j.energy.felt ? String(j.energy.felt).slice(0, 14) : '');

    for (const k of ['digestion', 'circulation', 'endocrine']) { const o = j.organs?.[k];

 if (o?.ok && o.note) box.append(el('div', { class: 'muted', text: o.note })); }

    if (!box.firstChild) box.append(el('span', { class: 'muted', text: '还没有数据' }));
  } catch (error) { if (seq === state.seq) clear(box).append(el('span', { class: 'muted', text: `读不到：${error.message}` })); }
}

async function showDetail(i) {
  const box = $('#detail');

  if (i < 0 || !state.view) { clear(box).append(document.createTextNode('点脑子上的一个点，看那段记忆。')); box.className = 'muted';

 return; }

  const n = state.view.nodes[i], {seq} = state, {meta} = state.raw;
  const region = (meta.regions || []).find((r) => r.id === n.region);
  const card = el('div', { class: 'card' }, el('div', { class: 't', text: n.label || '（没有标题）' }),
    el('div', {}, el('span', { class: 'chip', text: n.typeLabel || n.type }), region ? el('span', { class: 'chip', text: region.name }) : null,
      n.emotion ? el('span', { class: 'chip', text: (meta.emotions || []).find((e) => e.id === n.emotion)?.label || n.emotion }) : null,
      n.private ? el('span', { class: 'chip priv', text: n.scope === 'friend' ? '抖音朋友私下说的' : '私聊里的' }) : null,
      n.sharedId && n.sharedBoth && state.brain !== 'sanmei' ? sharedChip(n) : null, // 共用号是姐妹俩那一套，白珑没有
      Number.isFinite(n.strength) ? el('span', { class: 'chip', title: '记忆强度：会随时间淡，用上、睡眠回放会加固', text: `牢 ${Math.round(n.strength * 100)}%${n.usedCount ? ` · 用上 ${n.usedCount} 回` : ''}` }) : null),
    el('div', { class: 'muted', text: `${fmtTime(n.at)} · ${n.source || ''}` }), el('div', { class: 'txt', text: n.summary || '' }));
  clear(box).append(card); box.className = '';

  try {
    const d = await getJson(`/api/brain/graph/node?brain=${state.brain}&id=${encodeURIComponent(n.id)}`);

    if (seq !== state.seq) return;

    const full = d.node || d;

    if (full.text) card.querySelector('.txt').textContent = full.text;
    if (Array.isArray(full.neighbors) && full.neighbors.length > 0) {
      card.append(el('div', { class: 'muted', text: '连着：', style: { marginTop: '6px' } }));

      for (const nb of full.neighbors.slice(0, 8)) {
        const k = state.view.nodes.findIndex((x) => x.id === nb.id);
        const chip = el('span', { class: 'chip', text: nb.label, title: k === -1 ? '这个点不在现在画的里面' : '点一下跳过去', style: { cursor: k === -1 ? 'default' : 'pointer' } });

        if (k !== -1) chip.addEventListener('click', () => { state.scene.select(k); showDetail(k); });

        card.append(chip);
      }
    }
  } catch { /* 全文取不到就看摘要 */ }
}

/** 姐妹共用事件号（记#21）：两边都记着这一段。点一下去对方的脑子，亮对方同号的点。只认号，内容各记各的。 */
function sharedChip(n) {
  const other = state.brain === 'sister' ? 'whale' : 'sister';
  const chip = el('span', { class: 'chip', title: `共用号 ${n.sharedId}：这段${NAME_OF[other]}也记了，各记各的。点一下去她那边`, text: `${NAME_OF[other]}也记着这段`, style: { cursor: 'pointer' } });
  chip.addEventListener('click', () => { state.jumpShared = n.sharedId; document.querySelector(`[data-brain=${other}]`)?.click(); });
  return chip;
}

function landShared() {
  if (!state.jumpShared) return;
  const id = state.jumpShared;
  state.jumpShared = '';
  const hits = state.view.nodes.flatMap((x, i) => (x.sharedId === id ? [i] : []));
  if (hits.length > 0) { state.scene.select(hits[0]); showDetail(hits[0]); state.scene.setLit(new Map(hits.map((i) => [i, 'support'])), []); }
}

const ABOUT_WORD = { person: '对人', self: '对自己', world: '对世界' };
const SCOPE_WORD = { private: '私聊里的', friend: '抖音朋友私下说的' };

/** 信念那一块：程序从经历算的（11-26 起有变化时判定门递她一句），点一条，脑子上亮起撑它的点；再点一下取消。 */
function renderBeliefs() {
  const box = clear($('#beliefs')), data = state.beliefs, list = data?.beliefs || [];
  box.className = '';

  if (list.length === 0) { box.className = 'muted'; box.append(document.createTextNode('还没有信念：每周整理一回，经历够了才长出来。')); state.scene.setLit(null);

 return; }

  box.append(el('div', { class: 'muted', text: `程序从${NAME_OF[state.brain]}的经历里算的，不是她写的；11-26 起判定门看出变化时，会在家里人跟前递她一句。${list.length} 条${data.asOf ? `，${data.asOf} 算的` : ''}。点一条，脑子上亮起它的经历和出处。` }));
  let group = '', active = null;

  for (const b of list) {
    if (b.about !== group) { group = b.about; box.append(el('div', { class: 'bgroup', text: ABOUT_WORD[group] || group })); }

    const on = b.id === state.activeBelief;
    const who = b.target ? `${b.target} · ` : '';
    const btn = el('button', { type: 'button', class: 'belief', 'aria-pressed': String(on) }, document.createTextNode(b.text),
      el('span', { class: 'meta', text: `${who}${b.aspect} · 把握 ${b.confidence} · 撑 ${b.basis?.support ?? 0} 反 ${b.basis?.against ?? 0}${SCOPE_WORD[b.scope] ? ` · ${SCOPE_WORD[b.scope]}` : ''}` }));
    btn.addEventListener('click', () => { state.activeBelief = on ? '' : b.id; renderBeliefs(); });
    box.append(btn);

    if (on) { active = b; box.append(beliefDetail(b)); }
  }

  if (!active) { state.activeBelief = ''; state.scene.setLit(null); }
}

/** 点开的那条：亮起它的经历和出处（真连线），列出它的经历。图上没有经历点（记忆服务还没重启）就写明，不猜。 */
function beliefDetail(b) {
  const found = beliefPoints(b, state.view.nodes, state.view.links);
  state.scene.setLit(found.lit, found.pairs);
  const box = el('div', {}, el('div', { class: 'muted', text: found.matched ? `${found.evidence.length} 条经历都在脑子上${found.matched < found.evidence.length ? `（有 ${found.evidence.length - found.matched} 条还没进图）` : ''}。大点是经历（金色撑，红色反），小点是它出处的聊天块和瞬间，线是按「文件 + 行」真连着的。` : '图上还没有经历点：记忆服务重启后才有。' }));
  for (const p of b.patterns || []) box.append(el('div', { class: 'muted', text: `模式：${p.who} ${p.does} → ${p.me}（${p.count} 次）` }));
  for (const ev of found.evidence) {
    const row = el('div', { class: `ev${ev.side === 'against' ? ' against' : ''}` }, document.createTextNode(`${ev.side === 'against' ? '反：' : ''}${ev.summary}`));
    const scope = SCOPE_WORD[ev.scope] || '';
    row.append(el('span', { class: 'meta', text: `${(ev.times || []).at(-1)?.slice(5) || ''}${scope ? ` · ${scope}` : ''}${ev.node >= 0 && !ev.linked.length ? ' · 出处没有块（轮回或还没进索引）' : ''}` }));
    if (ev.node >= 0) {
      const go = el('button', { type: 'button', text: '看这条' });
      go.addEventListener('click', () => { state.scene.select(ev.node); showDetail(ev.node); });
      row.append(go);
    }
    ev.linked.forEach((t, k) => {
      const go = el('button', { type: 'button', title: state.view.nodes[t]?.label || '', text: `出处 ${k + 1}` });
      go.addEventListener('click', () => { state.scene.select(t); showDetail(t); });
      row.append(go);
    });
    box.append(row);
  }
  return box;
}

async function loadBeliefs() {
  const {seq} = state, box = $('#beliefs');

  try {
    const j = await getJson(`/api/daughters/beliefs?who=${WHO_OF[state.brain]}`);

    if (seq !== state.seq) return;

    state.beliefs = j;
    renderBeliefs();
  } catch (error) {
    if (seq !== state.seq) return;

    state.beliefs = null; state.scene.setLit(null);
    box.className = 'muted'; clear(box).append(document.createTextNode(/not found/.test(error.message) ? '信念的接口要桥接重启后才有。' : `读不到信念：${error.message}`));
  }
}

function buildView() {
  const win = selectWindow(state.raw.graph, { all: state.all });
  const drawn = topLinks(win.links, win.nodes.length);

  return { ...win, drawn: drawn.length, top: drawn };
}

async function load() {
  const seq = ++state.seq;
  status(`正在取${NAME_OF[state.brain]}的记忆…`);

  for (const b of document.querySelectorAll('[data-brain]')) b.setAttribute('aria-pressed', String(b.dataset.brain === state.brain));

  try {
    const g = await getGraphJson(`/api/brain/graph?brain=${state.brain}&compact=1${state.all ? '&limit=0' : ''}`, seq);

    if (seq !== state.seq) return;

    const meta = { types: g.types, regions: g.regions, emotions: g.emotions };
    state.raw = { graph: decodeGraph(g), nodes: g.nodes, meta };
    state.view = buildView();
    const act = regionActivity(state.view.nodes, state.raw.graph.now, REGION_IDS, { recent: state.raw.graph.recent });
    state.scene.setGraph({ nodes: state.view.nodes, links: state.view.top, now: state.raw.graph.now, recent: state.raw.graph.recent, ...meta });
    state.scene.setAllLinks(state.view.links);
    state.scene.setActivity(act);
    renderLeft(state.view, act, meta);
    showDetail(-1);
    await loadBeliefs();
    landShared();

    if (state.scene.cortexReady) status('');
  } catch (error) { if (seq === state.seq) status(`读不到记忆：${error.message}`, true); }

  renderBody();
}

/** 只刷「刚想起」和脑区亮度（图 45 秒缓存，记忆服务那边不重算） */
async function refreshActivity() {
  if (document.visibilityState !== 'visible' || !state.view) return;

  try {
    const g = await getJson(`/api/brain/graph?brain=${state.brain}&compact=1&recentOnly=1`);
    const recent = new Set((g.recent || []).map(String));
    const act = regionActivity(state.view.nodes, Number(g.generatedAt) || Date.now(), REGION_IDS, { recent });
    state.scene.setActivity(act); renderLeft(state.view, act, state.raw.meta);
  } catch { /* 下次再试 */ }
}

function main() {
  const tip = $('#tip');
  state.scene = new BrainScene($('#cortex'), {
    fetchBuffer: getBuffer,
    onStatus: (s) => { if (s.state === 'error') status(s.message, true); else if (s.state === 'ready') { if (state.view) status(''); } else status(s.message); },
    onPick: (i) => showDetail(i),
    onHover: (i, e) => {
      if (i < 0 || !state.view) { tip.style.display = 'none';

 return; }

      const n = state.view.nodes[i];
      tip.textContent = `${n.typeLabel || n.type} · ${n.label}`; tip.style.display = 'block';
      tip.style.left = `${Math.min(e.clientX + 14, innerWidth - 310)}px`; tip.style.top = `${Math.max(8, e.clientY - 34)}px`;
    },
  });
  globalThis.__brain3d = state.scene; // 开发时看帧率：__brain3d.fps
  const bloomBtn = $('#bloomBtn'); bloomBtn.setAttribute('aria-pressed', String(!isMobile()));
  bloomBtn.addEventListener('click', () => { const on = bloomBtn.getAttribute('aria-pressed') !== 'true'; bloomBtn.setAttribute('aria-pressed', String(on)); state.scene.setBloom(on); });

  for (const b of document.querySelectorAll('[data-brain]')) b.addEventListener('click', () => {
    if (b.dataset.brain === state.brain) return;

    state.brain = b.dataset.brain; state.activeBelief = ''; const qs = new URLSearchParams(location.search); qs.set('brain', state.brain); history.replaceState({}, '', `${location.pathname}?${qs}`);
    $('#to2d').href = `/brain.html?who=${state.brain}`; load();
  });

  $('#to2d').href = `/brain.html?who=${state.brain}`;

  for (const b of document.querySelectorAll('[data-color]')) b.addEventListener('click', () => {
    for (const x of document.querySelectorAll('[data-color]')) x.setAttribute('aria-pressed', String(x === b));

 state.scene.setColorBy(b.dataset.color);
  });

  const allBtn = $('#allBtn');
  allBtn.addEventListener('click', () => { state.all = !state.all; allBtn.setAttribute('aria-pressed', String(state.all)); load(); });

  for (const [btn, panel] of [['#toggleL', '#left'], ['#toggleR', '#right']]) $(btn).addEventListener('click', () => { const p = $(panel), open = !p.classList.contains('open');

 for (const x of document.querySelectorAll('.panel')) x.classList.remove('open');

 p.classList.toggle('open', open); });

  const fps = $('#fps');
  setInterval(() => { fps.textContent = state.scene.fps ? `${state.scene.fps} 帧/秒` : ''; }, 1000);
  state.timer = setInterval(refreshActivity, ACTIVITY_REFRESH_MS);
  load();
}

try {
  const probe = document.createElement('canvas');

  if (probe.getContext('webgl2') || probe.getContext('webgl')) {main();}
  else {status('这个浏览器或显卡不支持 WebGL，3D 跑不起来；点左上「2D 大脑」看平面版。', true);}
} catch (error) { status(`三维画面起不来：${error.message}。点左上「2D 大脑」看平面版。`, true); }
