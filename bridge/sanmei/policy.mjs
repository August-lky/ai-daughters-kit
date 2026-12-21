// 三妹回谁、群里什么时候开口：老大 12-15「姐妹俩啥样她就啥样」，照着大姐 sister.mjs 的规矩来（简化版）。
//   私聊：只回老大和两个姐姐（大姐 sister.mjs:3157 同款：别人私聊一律不理）。
//   群：跟姐姐们同一份白名单（直接读 sister/config.json 的 groups，姐姐们的名单改了她跟着变；自己 config.groups 里可以再加）。
//   群里开口：@ 她 / 回复她 / 叫到她的名字；小房子里老大说话、姐姐们喊到她的唤醒词（2026-12-17 起，原来姐姐们每句都叫）；别的时候潜水，攒够 12 条、隔 20 分钟以上按 0.35 起的概率路过冒一句
//   （大姐 maybeLurk 同款，没接激素）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const SISTER_CFG = path.join(HERE, '..', 'sister', 'config.json');

let sisterCfgCache = { at: 0, v: null };
function sisterCfg() {
  if (Date.now() - sisterCfgCache.at < 60e3 && sisterCfgCache.v) return sisterCfgCache.v;

  try { sisterCfgCache = { at: Date.now(), v: JSON.parse(fs.readFileSync(SISTER_CFG, 'utf8')) }; } catch { /* 读不到就用上回的 */ }

  return sisterCfgCache.v || {};
}

export function privateAllowed({ cfg, uid }) {
  return [cfg.ownerQQ, cfg.sisterQQ, cfg.fishQQ].map(String).includes(String(uid));
}

export function groupIds(cfg) {
  const s = sisterCfg();

  return new Set([...(s.groups || []), ...Object.keys(cfg.groups || {})].map(String));
}

export function houseIds(cfg) {
  const s = sisterCfg();

  return new Set([...(s.houseGroups || []), ...(cfg.houseGroups || [])].map(String));
}

export function groupAllowed({ cfg, gid }) {
  return groupIds(cfg).has(String(gid));
}

const lurk = new Map(); // gid → { lastLurkAt, misses }
/**
 * 这条群消息要不要叫醒她：返回给她看的理由（字符串），不叫就返回 null。
 * 路过冒泡由这里按概率决定；hist 是这个群最近的记录（含她自己说的）。
 */
export function groupShouldWake({ cfg, gid, uid, called, isSibling, family, hist, selfId, follow = false }) {
  const L = { lurkMinMsgs: 12, lurkGapMin: 20, ...cfg.limits };
  const who = family.get(String(uid));

  const house = houseIds(cfg).has(String(gid));

  if (called) return house ? (follow ? `小房子里${who || '家里人'}接着你的话说了。` : `小房子里${who || '家里人'}叫你。`) : `群里有人叫你（${who || '一个群友'}）。`;
  // 2026-12-17 老大：小房子里老爹说话照叫；姐姐们说话只有叫到你（唤醒词 / @ / 回复你）才叫，没叫到的由 sanmei.mjs 的 15 分钟保底看一眼，不走下面的潜水
  if (house && String(uid) === String(cfg.ownerQQ)) return `小房子里${who}说话了。`;
  if (house && isSibling) return null;

  // 潜水：上回说话/看过之后攒够 N 条，离上回路过够久，按概率冒一句
  const since = hist.length - 1 - hist.findLastIndex((x) => x.uid === selfId);
  const st = lurk.get(gid) || { lastLurkAt: 0, misses: 0 };

  if (since < L.lurkMinMsgs || Date.now() - st.lastLurkAt < L.lurkGapMin * 60e3) return null;

  const chance = Math.min(0.9, 0.35 + 0.12 * st.misses);

  if (Math.random() >= chance) {
    st.misses += 1;
    st.lastLurkAt = Date.now() - L.lurkGapMin * 30e3; // 没停就过半个间隔再看
    lurk.set(gid, st);

    return null;
  }

  lurk.set(gid, { lastLurkAt: Date.now(), misses: 0 });

  return '你路过这个群看了一眼（没人叫你）。想插一句就说，没兴趣就 replies 给空的，接着潜水。';
}
