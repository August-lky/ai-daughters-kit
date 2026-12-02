// 候潮岛的经历接回家里（2026-11-21 老大：「要接，本来就是她们的主会话」「应该显示在候潮岛上，之后她们在候潮上的哪儿，3d家上就同步显示在哪儿」）。
//
// 每分钟用她自己的钥匙读一次岛的事实接口（GET /v1/facts?since=<上次读到哪>，只读，不替她做任何事），每条事实落到家里：
//   · 在哪：进城、走到某处 → 在哪-<谁>.json 加 houchao：{ place 地方名字, placeId, x, y 候潮坐标, at }（3D 家按坐标把人放到候潮岛上）；
//     离开、走回灯塔家门口（porch）→ 去掉 houchao。她在家里做事（home go、厨房……）也算回家了（home.js applyGo 会去掉）。
//   · 身体：走了多少米 → 动静 houchao_walk（physio 当散步算）；在岛上时室内室外按地方算（physio/shadow.js envOf 读 houchao）。
//   · 记忆：每条都记一行动静 houchao（「在候潮走到海滩」「在候潮说话，妹妹听到了」……），「最近做了什么」、当下、经历库都从动静来；
//     她在岛上做的事本来就在她自己的主会话里，这里补的是家里和身体那边看得到。
// 第一次读（没有游标）只记下读到哪，不补以前的。岛没开 / 读不到就什么都不做。

import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import { HOME_DIR_NAME, goTo, homeMoment } from './home.js';
import { HOUCHAO_HOME, HOUCHAO_URL, houchaoKey } from './houchao-key.mjs';

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

function writeJson(f, v) {
  fs.mkdirSync(path.dirname(f), { recursive: true });
  fs.writeFileSync(`${f}.tmp`, JSON.stringify(v, null, 2));
  fs.renameSync(`${f}.tmp`, f);
}

/** 在屋里的地方（铺子、公共房子）：身体那边算室内。 */
const INDOOR_IDS = new Set(['townhall', 'post', 'library', 'teahouse', 'clinic', 'restaurant', 'store', 'bakery', 'florist', 'barber']);
const isIndoor = (placeId) => INDOOR_IDS.has(placeId) || /^house|^home|^lot/.test(String(placeId || ''));

let placeCache = null;

/** 地方名字 → { id, x, y }：名字和 id 从候潮的 world.ts 里认，坐标从 3D 版的 island-layout（SPOTS）来。读不到就是空的。 */
export async function placeIndex(home = HOUCHAO_HOME) {
  if (placeCache) return placeCache;

  const out = new Map();

  try {
    const src = fs.readFileSync(path.join(home, 'src', 'world.ts'), 'utf8');
    const { SPOTS = {} } = await import(pathToFileURL(path.join(home, 'public', 'world3d-island-layout.js')).href);

    for (const m of src.matchAll(/id: '([\w-]+)', name: '([^']+)'/g)) {
      const spot = SPOTS[m[1]];

      out.set(m[2], { id: m[1], ...(spot ? { x: spot.x, y: spot.y } : {}) });
    }
  } catch { /* 候潮那边读不到：只记名字 */ }

  placeCache = out;

  return out;
}

const names = (v) => (Array.isArray(v) ? v.join('、') : String(v || ''));

/** 一条事实 → 记一行的话（没有就是 ''）。 */
export function factText(f) {
  const d = f?.data || {};

  switch (f?.type) {
  case 'entered': return `去候潮了${d.place ? `（在${d.place}）` : ''}`;
  case 'left': return '从候潮回来了';
  case 'moved': return d.to ? `在候潮走到${d.to}` : '';
  case 'said': return `在候潮${d.place || ''}说了几句话${names(d.heard_by) ? `（${names(d.heard_by)}听到了）` : ''}`;
  case 'heard': return `在候潮${d.place || ''}听${d.from || '别人'}说话`;
  case 'mentioned': return `在候潮被${d.from || '别人'} @ 了`;
  case 'letter_received': return `在候潮收到${d.from || '别人'}的信`;
  case 'reply_received': return `在候潮贴的公告有${d.from || '别人'}回复了`;
  case 'notice_posted': return `在候潮贴了公告${d.title ? `《${String(d.title).slice(0, 20)}》` : ''}`;
  case 'money_received': return `在候潮收到${d.from || '别人'}给的 ${d.amount ?? ''}`.trim();
  case 'money_sent': return `在候潮付给${d.to || '别人'} ${d.amount ?? ''}`.trim();
  case 'drawer_shared': return `在候潮${d.from || '别人'}让她看了抽屉里的一条`;
  default: return '';
  }
}

/** 在哪：人在候潮的哪儿（place 名字）；porch 是灯塔家门口，算回家。 */
async function setIsland(root, who, place, now) {
  const idx = await placeIndex();
  const p = idx.get(place) || { id: '' };

  if (p.id === 'porch') { clearIsland(root, who, now, 'porch');

    return; }

  const f = path.join(root, HOME_DIR_NAME, `在哪-${who}.json`);
  const w = readJson(f) || {};

  writeJson(f, { ...w, at: now, houchao: { place, placeId: p.id, ...(Number.isFinite(p.x) ? { x: p.x, y: p.y } : {}), indoor: isIndoor(p.id), at: now, since: w.houchao?.since || now } });
}

function clearIsland(root, who, now, toRoom = '') {
  const f = path.join(root, HOME_DIR_NAME, `在哪-${who}.json`);
  const w = readJson(f);

  if (!w?.houchao) return;

  const { houchao, ...rest } = w;

  writeJson(f, rest);

  if (toRoom) { try { goTo(root, who, toRoom, { why: '从候潮回来', now, auto: true }); } catch { /* 挪不了就算了 */ } }
}

/** 一条事实落到家里。 */
export async function applyFact(root, who, f, now = Date.now()) {
  const d = f?.data || {};

  if (f.type === 'entered' && d.place) await setIsland(root, who, d.place, now);
  else if (f.type === 'moved' && d.to) {
    await setIsland(root, who, d.to, now);
    const m = Number(d.walked_m) || 0;

    if (m >= 20) homeMoment(root, who, 'houchao_walk', { meters: Math.round(m), minutes: Math.max(1, Math.round(m / 75)), to: d.to });
  } else if (f.type === 'left') clearIsland(root, who, now);

  const text = factText(f);

  if (text) homeMoment(root, who, 'houchao', { text, fact: f.type, seq: f.seq });
}

/**
 * 每分钟一拍。fetchImpl / now / home 给测试换。返回这拍落了几条（读不到是 -1）。
 * 游标在 state/houchao-facts-<谁>.json。
 */
export function createHouchaoLink({ root, who, stateDir, fetchImpl = fetch, url = HOUCHAO_URL, key = () => houchaoKey(who), log = () => {} }) {
  const cursorFile = path.join(stateDir, `houchao-facts-${who}.json`);
  let busy = false;

  async function tick(now = Date.now()) {
    if (busy) return 0;

    busy = true;

    try {
      const k = key();

      if (!k) return -1;

      const saved = readJson(cursorFile);
      const since = Number(saved?.since) || 0;
      let res;

      try { res = await fetchImpl(`${url}/v1/facts?since=${since}&limit=200`, { headers: { authorization: `Bearer ${k}` }, signal: AbortSignal.timeout(5000) }); } catch { return -1; }

      if (!res.ok) return -1;

      const facts = ((await res.json())?.result?.facts || []).filter((f) => Number(f.seq) > since).sort((a, b) => a.seq - b.seq);
      const top = facts.length ? Number(facts.at(-1).seq) : since;

      if (!saved) { writeJson(cursorFile, { since: top, at: now, baseline: true });

        return 0; } // 第一次：只记读到哪

      for (const f of facts) { try { await applyFact(root, who, f, now); } catch (error) { log(`[houchao] 落一条出错（不影响她）：${error?.message ?? error}`); } }

      if (facts.length) { writeJson(cursorFile, { since: top, at: now });
        log(`[houchao] ${who} 岛上 ${facts.length} 条：${facts.map((f) => f.type).join('、')}`); }

      return facts.length;
    } finally { busy = false; }
  }

  return { tick, cursorFile };
}
