// 心里的感觉（2026-11-26 老大「接着落地」）：关系和心智那层（mind-shadow.js 算的亲近、传染、走神、熟练）原来只进控制台，现在进她们醒时的提示。
//
// 两样东西，两边（bridge.js / sister.mjs）共用：
//   1. createMindFelt(stateDir, who).take({ key, sid, where })：「【这阵子】…」一段，变了才说，按会话各记各的（换了会话重新说一遍此刻有的）。
//      - 亲近 / 传染 / 熟练：读 <stateDir>/mind-<who>.json 的 felt（mind-shadow 每几分钟写一次，自带滞回和门槛）。
//      - 走神：读 <stateDir>/mind-<who>.state.json 的 wander.walks，两小时内串出的想法、这个会话还没说过的，说一句。
//        硬规矩「私聊只标注不过滤」：私聊来的片段照样说，前面标「私聊里的」（wander.js 自带的 wanderPromptLine 在群里会跳过私聊，不用它）。
//   2. peerBondLine(brainIndexDir, who, peers)：叫醒时「这个人」后面跟一句跟 TA 处得怎么样（亲近.json 里的熟悉、亲近、疙瘩、热乎）。
//      家里人只说疙瘩 / 热乎（亲不亲不用说）；外人按熟悉和亲近说一句。没这个人就不说。
// 只读，不写任何东西；读不到、太旧就不说，绝不抛。
import fs from 'node:fs';
import path from 'node:path';
import { personKeyOf } from './bonds.js';
import { stripDigits } from './mind-common.js';
import { soulWantsLine } from './soul-needs.js';
import { bondFeltParts } from './hormones.js';
import { ownerCall } from './home.js';

export const MIND_FELT = Object.freeze({
  staleMs: 30 * 60e3, // mind-shadow 五分钟一拍；半小时没更新就当读不到
  wanderMaxAgeMin: 120, // 两小时内串出的想法才算「刚才」
  keys: ['bonds', 'contagion', 'practice'],
  peerMax: 4, // 群里最多说几个人
});

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

const fresh = (f, now, ms) => { try { return now - fs.statSync(f).mtimeMs <= ms; } catch { return false; } };

const clean = (t) => stripDigits(String(t || '')).replace(/。$/, '').trim();
const short = (s, n = 24) => {
  const t = stripDigits(String(s || '')).replaceAll('…', '').replaceAll(/\s+/g, '');

  return t.length > n ? `${t.slice(0, n)}…` : t;
};

/** 两小时内最新一段串出来的想法：{ id, text }；没有就 null。私聊来的片段标「私聊里的」。 */
export function wanderThought(stateFile, { now = Date.now(), maxAgeMin = MIND_FELT.wanderMaxAgeMin } = {}) {
  const walks = readJson(stateFile)?.wander?.walks;

  if (!Array.isArray(walks)) return null;

  const w = walks.toReversed().find((x) => x?.thought?.pieces?.length >= 2 && now - Number(x.atMs) <= maxAgeMin * 60e3);

  if (!w) return null;

  const piece = (p) => `${p.private ? '私聊里的' : ''}「${short(p.label)}」`;
  const [a, b] = w.thought.pieces;
  const link = clean(w.thought.link?.label);

  return { id: w.id, text: `刚才发呆的时候想到${piece(a)}，又想到${piece(b)}${link ? `（${link}）` : ''}` };
}

/** 每个进程一个：take() 给这个会话一句「【这阵子】…」，变了才给；没有就 ''。 */
export function createMindFelt(stateDir, who, { cfg = MIND_FELT, brainDir = '' } = {}) {
  const told = new Map(); // `${key}|${sid}` → { felt: {k: text}, thoughts: Set }
  const snapFile = path.join(stateDir, `mind-${who}.json`);
  const stateFile = path.join(stateDir, `mind-${who}.state.json`);

  return {
    take({ key = '', sid = '', now = Date.now(), enabled = true } = {}) {
      if (!enabled || !fresh(snapFile, now, cfg.staleMs)) return '';

      const felt = readJson(snapFile)?.felt || {};
      const id = `${key}|${sid}`;
      const t = told.get(id) ?? { felt: {}, thoughts: new Set() };
      const parts = [];

      for (const k of cfg.keys) {
        const text = clean(felt[k]);

        if (text !== (t.felt[k] ?? '')) {
          t.felt[k] = text;

          if (text) parts.push(text);
        }
      }

      // 2026-11-26 灵魂 L6：需要 / 欲望 / 目标（brainDir 给了才读；日期会变，所以不过 stripDigits）
      if (brainDir) {
        let wants = '';

        try { wants = soulWantsLine(brainDir, { now }); } catch { /* 读不到就不说 */ }

        if (wants !== (t.felt.wants ?? '')) {
          t.felt.wants = wants;

          if (wants) parts.push(wants);
        }
      }

      // 2026-11-26 黏 / 想念（hormones.js bondFeltParts，门槛跟她自己平时比）：激素状态文件两分钟内更新过才读
      {
        let bond = '';

        try {
          const hf = path.join(stateDir, `hormones-${who}.json`);

          if (fresh(hf, now, 2 * 60e3)) {
            const hs = readJson(hf)?.hormones;
            const root = path.resolve(stateDir, who === 'sister' ? '../..' : '..');
            bond = bondFeltParts(hs, { owner: ownerCall(who, root) }).map((p) => p.text).join('；');
          }
        } catch { bond = ''; }

        if (bond !== (t.felt.bond ?? '')) {
          t.felt.bond = bond;

          if (bond) parts.push(bond);
        }
      }

      const th = wanderThought(stateFile, { now, maxAgeMin: cfg.wanderMaxAgeMin });

      if (th && !t.thoughts.has(th.id)) { t.thoughts.add(th.id); parts.push(`${th.text}。想说就说，不想就当没想起`); }

      told.set(id, t);

      if (told.size > 200) told.delete(told.keys().next().value);

      return parts.length > 0 ? `【这阵子】${parts.join('；')}\n\n` : '';
    },
  };
}

/** 跟一个人处得怎么样的一句（不带数字）；家里人只说疙瘩 / 热乎。 */
export function bondWords(p) {
  if (!p) return '';

  let extra = '';

  if (p.hurt >= 0.3) extra = '上回有点不愉快，心里还有点疙瘩';
  else if (p.glow >= 0.6) extra = '最近处得挺开心';

  if (p.kind === 'family') return extra;

  let base = '见过几回';

  if (p.fam < 0.2) base = '还不怎么熟';
  else if (p.close >= 0.6) base = '挺亲的';
  else if (p.close >= 0.4) base = '处得不错';
  else if (p.fam >= 0.5) base = '挺熟，就是没走得多近';

  return extra ? `${base}，${extra}` : base;
}

/**
 * 叫醒时「这个人」后面那句：peers = [{ name, owner?, sister? }]（name 是聊天记录里的叫法）。返回「（跟X…；跟Y…）」或 ''。
 * brainIndexDir 是她脑子的 .索引（亲近.json 在那儿）；ownerNames / sisterNames 跟 mind-shadow 认人的口径一样。
 */
export function peerBondLine(brainIndexDir, peers, { ownerNames = ['老大', '老爹', '主人'], sisterNames = [], max = MIND_FELT.peerMax } = {}) {
  const state = readJson(path.join(brainIndexDir, '亲近.json'))?.state;

  if (!state?.people) return '';

  const out = [];
  const seen = new Set();

  for (const peer of peers) {
    if (out.length >= max) break;

    const raw = String(peer?.name || '').trim();
    let key = personKeyOf(raw, { ownerNames, sisterNames }).key;

    if (peer?.owner) key = 'owner';
    else if (peer?.sister) key = 'sister';

    if (!raw && !peer?.owner && !peer?.sister) continue;
    if (seen.has(key)) continue;

    seen.add(key);
    const p = state.people[key];
    const words = bondWords(p);

    if (words) out.push(`跟${clean(p.name || raw) || raw}${words}`);
  }

  return out.length > 0 ? `（${out.join('；')}）` : '';
}
