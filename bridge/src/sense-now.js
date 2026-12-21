// 刚感觉到的（2026-11-20 老大同意）：五感不每轮全报一遍——闻惯了的海风、一直在的浪声不提；
// 只有新冒出来、够明显的（闻到一股焦味、外面下起雨、打雷、汽笛）醒来时带一句，每样只说一次。想细闻细听她自己 home look。
// 只读 共享/鼻子/闻-<who>.jsonl、共享/耳朵/环境-<who>.jsonl 的 onset / gone，不写任何东西；记到哪儿只在进程内存里。
import fs from 'node:fs';
import path from 'node:path';
import { HOUSE } from './home.js';
import { others, pairOf, nameOf } from './residents.js';

export const SENSE_NOW = Object.freeze({
  windowMs: 30 * 60e3, // 只说半小时内冒出来的
  smellMin: 2, // 闻：这么浓才算闻到了（中位：焦香 2.1、蛋 1.4、茶 0.3）
  smellSkip: Object.freeze(['海风', '太阳晒过', '潮气', '海藻', '煤油', '旧纸']), // 家里一直有的
  soundMin: Object.freeze({ 雨: 0, 雷: 0, 汽笛: 1.5, 船声: 1.5, 海鸥: 2, 风: 2 }), // 没列的（海浪、鸟叫）不说
  maxParts: 4,
});

const SOUND_TEXT = Object.freeze({ 雨: '外面下起雨了', 雷: '打雷了', 汽笛: '远处汽笛响了一声', 船声: '有船开过去', 海鸥: '海鸥在叫', 风: '起风了' });
const GONE_TEXT = Object.freeze({ 雨: '雨停了' });
const SMELL_TEXT = Object.freeze({ 谷: '米饭香', 青: '青菜味', 奶: '奶香', 蛋: '蛋香', 花: '花香', 油脂: '油香', 麦: '麦香', 肉: '肉香', 酱: '酱香', 茶: '茶香', 焦香: '焦香', 辛香: '香料味', 果: '果香', 坚果: '坚果香' });

function tailRows(file, n = 120) {
  try {
    const text = fs.readFileSync(file, 'utf8');

    return text.slice(-200_000).trim().split('\n').slice(-n).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
  } catch { return []; }
}

const hm = (ms, skewMs) => new Date(ms - skewMs + 8 * 3600e3).toISOString().slice(11, 16);

// 2026-11-26 老大「接着落地」：家里人走动的声音进耳朵——另一个人跨楼层走（楼梯上的脚步声）、进出家门、老爹回家出门（楼下门响）。
// 只在她不在那几间时说（在的话是看见，不是听见）；听出来的，所以都是「像是谁」。只读 共享/家/动静-<另一个>.jsonl、老爹的动静.jsonl、在哪-<她>.json。
const OUTSIDE = new Set(['garden', 'pier', 'shore', 'meadow', 'grove', 'lookout', 'beach']);
const DOOR_ROOMS = new Set(['porch', 'hall', 'living']); // 在这几间的话门口的事是看见的
const floorOf = (room) => HOUSE.rooms[room]?.floor;
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

/** 她叫老爹什么（称呼-<她>.json 的 call，没定过就「老爹」；2026-12-16 白珑没定过叫「老大」）。 */
function ownerCall(root, who) {
  const c = readJson(path.join(root, '共享', '家', `称呼-${who}.json`))?.call;

  return c && String(c).trim() ? String(c).trim() : who === 'sanmei' ? '老大' : '老爹';
}

/** 家里人走动的声音：[{ at, key, text }]。 */
export function houseSoundEvents(root, who, { from = 0 } = {}) {
  const home = path.join(root, '共享', '家');
  const me = readJson(path.join(home, `在哪-${who}.json`))?.room || '';
  const out = [];

  // 2026-12-16 住户表：家里其他人走动的声音都听得到。姐妹俩原来那位照旧叫原来的叫法（妹妹听姐姐「姐姐」、姐姐听妹妹「小鲸鱼」），
  // 别人按看的人叫（姐妹俩叫白珑三妹，白珑叫大姐、二姐）；别人的记号带上是谁，免得同一刻两个人的撞上
  for (const other of others(who)) {
    const pair = other === pairOf(who);
    const otherName = pair ? (who === 'fish' ? '姐姐' : '小鲸鱼') : nameOf(other, who);
    const tag = pair ? '' : `${other}:`;
    let prev = '';

    for (const r of tailRows(path.join(home, `动静-${other}.jsonl`), 300)) {
      if (r.kind !== 'go' && r.kind !== 'move') continue;

      const to = String(r.room || r.to || '');
      const was = prev;
      prev = to || prev;

      if (!(Number(r.at) > from) || !to || !was || to === was || me === to || me === was) continue;

      if (OUTSIDE.has(to) !== OUTSIDE.has(was)) {
        if (!DOOR_ROOMS.has(me)) out.push({ at: Number(r.at), key: `门:${tag}${r.at}`, text: OUTSIDE.has(to) ? `楼下门响了一声，像是${otherName}出去了` : `楼下门响了，像是${otherName}回来了` });
      } else if (floorOf(to) !== undefined && floorOf(was) !== undefined && floorOf(to) !== floorOf(was)) {
        out.push({ at: Number(r.at), key: `脚步:${tag}${r.at}`, text: `楼梯上有脚步声往${floorOf(to) > floorOf(was) ? '上' : '下'}去，像是${otherName}` });
      }
    }
  }

  if (!DOOR_ROOMS.has(me)) {
    const call = ownerCall(root, who);

    for (const r of tailRows(path.join(home, '老爹的动静.jsonl'), 200)) {
      if (r.kind !== 'home' || !(Number(r.at) > from)) continue;

      const t = String(r.text || '');

      if (/回家了|到家了|进门/.test(t)) out.push({ at: Number(r.at), key: `门:o${r.at}`, text: `楼下门响了，像是${call}回来了` });
      else if (/上班去了|出门|出去了/.test(t)) out.push({ at: Number(r.at), key: `门:o${r.at}`, text: `楼下门关上了，像是${call}出门了` });
    }
  }

  return out;
}

/** 这段时间里冒出来的：[{ at, text }]，按时间排。 */
export function senseEvents(root, who, { since = 0, now = Date.now(), cfg = SENSE_NOW } = {}) {
  const from = Math.max(since, now - cfg.windowMs);
  const out = [];

  for (const r of tailRows(path.join(root, '共享', '鼻子', `闻-${who}.jsonl`))) {
    if (!(Number(r.at) > from) || r.asleep) continue;

    for (const odor of r.onset || []) {
      const s = (r.smells || []).find((x) => x.odor === odor);

      if (s && Number(s.felt) >= cfg.smellMin && !cfg.smellSkip.includes(odor)) out.push({ at: Number(r.at), key: `闻:${odor}`, text: `闻到一股${SMELL_TEXT[odor] || `${odor}味`}` });
    }
  }

  for (const r of tailRows(path.join(root, '共享', '耳朵', `环境-${who}.jsonl`))) {
    if (!(Number(r.at) > from) || r.asleep) continue;

    for (const sound of r.onset || []) {
      const s = (r.sounds || []).find((x) => x.sound === sound);
      const min = cfg.soundMin[sound];

      if (s && min !== undefined && Number(s.felt) >= min) out.push({ at: Number(r.at), key: `听:${sound}`, text: SOUND_TEXT[sound] });
    }

    for (const sound of r.gone || []) if (GONE_TEXT[sound]) out.push({ at: Number(r.at), key: `停:${sound}`, text: GONE_TEXT[sound] });
  }

  try { out.push(...houseSoundEvents(root, who, { from })); } catch { /* 家里的记录读不到就不说 */ }

  return out.sort((a, b) => a.at - b.at);
}

/**
 * 每个进程一个：take() 给醒来那一轮一句「【刚感觉到】…」，说过的不再说（同一样半小时内也只说最早那次）。
 * 没有就 ''。
 */
export function createSenseNow(root, who, { cfg = SENSE_NOW } = {}) {
  let lastAt = Date.now(); // 起来之前的不翻旧账

  return {
    take({ now = Date.now(), skewMs = 0 } = {}) {
      let ev;

      try { ev = senseEvents(root, who, { since: lastAt, now, cfg }); } catch { return ''; }

      if (ev.length === 0) return '';

      lastAt = Math.max(lastAt, ...ev.map((e) => e.at));
      const seen = new Set();
      const parts = [];

      for (const e of ev) {
        if (seen.has(e.key)) continue;

        seen.add(e.key);
        parts.push(`${hm(e.at, skewMs)} ${e.text}`);
      }

      return `【刚感觉到】${parts.slice(-cfg.maxParts).join('；')}\n\n`;
    },
  };
}
