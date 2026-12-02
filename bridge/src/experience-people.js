// 人名对照（全身打通检查 记#7，2026-11-06）：同一个人在印象（按 QQ 号）、亲近（owner / 名: / 号#）、L1 的 who（自由文字）、信念的 target 里写法不一样，
// 这里只读地转成一个 id。**读的时候转换，不改她们写的字**：转出来的只在内存里用，不写回任何文件，也不写号码。
// id：'owner' | 'fish' | 'sister' | 'person:<名字>'（认识的人，QQ 号也认）| 'name:<原样>'（不认识的写法）；她、对方这种指不出是谁的 id 是 null。
// 别名在 src/experience-people.json（brain/graph.py 读同一份）。
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { maskDigits } from './experience.js';

const DATA = createRequire(import.meta.url)('./experience-people.json');
const FAMILY = Object.freeze(['owner', 'fish', 'sister']);
const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return {}; } };

/** 信念那一步数次数用的别名表（{ 正名: [别名…] }）：跟这张表同一个来源。who：'whale' | 'sister'。 */
export function beliefAliases(who) {
  const owner = DATA.owner.aliases.filter((a) => a !== '老大');
  const fish = who === 'whale';
  const self = fish ? DATA.fish : DATA.sister;
  const peer = fish ? DATA.sister : DATA.fish;

  return { 老大: owner, [peer.canon]: peer.aliases.filter((a) => a !== peer.canon), 我自己: [...self.aliases, ...DATA.selfWords.filter((w) => w === '我')] };
}

/**
 * who：'fish' | 'sister'（谁的脑子：决定「我」是谁）。config：{ ownerQQ, fishQQ, sisterQQ, knownPeople: { QQ号: 名字 } }，不给就从 root 读两份 config。
 * 返回 { resolve(写法) → { id, canon, self, raw }, normalize(写法列表) → 去重后的 resolve 结果, impressionKey(id), bondKey(id) }。
 */
export function createPeopleTable({ who, root = '', config = null }) {
  const cfg = config || (() => {
    const c = readJson(path.join(root, 'config.json'));
    const s = readJson(path.join(root, 'sister', 'config.json'));

    return { ownerQQ: c.ownerQQ ?? s.ownerQQ, fishQQ: s.fishQQ, sisterQQ: s.selfQQ, knownPeople: c.knownPeople || {} };
  })();
  const byAlias = new Map();

  for (const id of FAMILY) for (const a of DATA[id].aliases) byAlias.set(a.toLowerCase(), id);

  const qqOf = { owner: String(cfg.ownerQQ ?? ''), fish: String(cfg.fishQQ ?? ''), sister: String(cfg.sisterQQ ?? '') };
  const idOfQQ = new Map(Object.entries(qqOf).filter(([, q]) => q).map(([id, q]) => [q, id]));
  const known = new Map(Object.entries(cfg.knownPeople || {}).map(([q, n]) => [String(q), String(n)]));
  const knownNames = new Set(known.values());
  const pronouns = new Set(DATA.pronouns);
  const selfWords = new Set(DATA.selfWords);

  function resolve(raw) {
    const t = String(raw ?? '').trim();

    if (selfWords.has(t)) return { id: who, canon: DATA[who].canon, self: true, raw: t };
    if (!t || pronouns.has(t)) return { id: null, canon: maskDigits(t), self: false, raw: t };

    const family = byAlias.get(t.toLowerCase()) || idOfQQ.get(t);

    if (family) return { id: family, canon: DATA[family].canon, self: family === who, raw: t };

    const name = known.get(t) || t;

    return { id: known.has(t) || knownNames.has(t) ? `person:${maskDigits(name)}` : `name:${maskDigits(t)}`, canon: maskDigits(name), self: false, raw: t };
  }

  return {
    resolve,
    normalize: (list) => {
      const seen = new Set();

      return (list || []).map(resolve).filter((p) => { const k = p.id || `?${p.raw}`;

        if (seen.has(k)) return false;

        seen.add(k);

        return true; });
    },
    /** 印象按 QQ 号存：这个人在印象里的键（只在内存里比，不写出来）。 */
    impressionKey: (id) => qqOf[id] || [...known].find(([, n]) => `person:${maskDigits(n)}` === id)?.[0] || '',
    /** 亲近（src/bonds.js）的键：老大 owner，姐妹互相 sister，别人 名:<名字>。 */
    bondKey: (id) => (id === 'owner' ? 'owner' : FAMILY.includes(id) ? (id === who ? '' : 'sister') : String(id ?? '').replace(/^(person|name):/, '名:')),
  };
}
