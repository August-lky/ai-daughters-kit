// 说梗难为情·影子（2026-11-06）：说出口之后身上那一下。只算、只记：不进提示、不改行为，11-14 校准才谈接不接。
//
// 从哪读：<她的脑子>/感官/说梗.jsonl（meme-shy.js 记的，这份是真的；从上次读到的地方接着读，第一次起不回放历史）。
// 动的两份影子，都是 s > 0 才动（空着、0、姐姐当着妹妹都是 0，什么都不发生）：
//   - lv2：tick() 返回 { type: 'shy', … }，hormone-feed 交给 hormone-shadow 的 recordLv2（**只进 lv2，不进老模型**，老模型的读数有活路径在用）；
//     原因记录的 note 写她给的几分、当着谁、第几回、当时什么样；不进「找老大 / 找姐妹」的发生率（lv2 不算发生率）。
//   - 身体核心：这里写的 state/meme-shy-<who>.jsonl 每行带 s、halfLife，physio/shadow.js 取走变成脸热（skin）和心跳（circulation）。
// 那一行的 feel 是校准后会给她看的感受句，现在只记着，给校准时看。
import fs from 'node:fs';
import path from 'node:path';
import { createBrains } from './brains.js';
import { RESIDENTS, isResident, brainDirOf } from './residents.js';
import { SHY_SAID_DIR, SHY_SAID_NAME, shyFeelText, shyPersona } from './meme-shy.js';
import { tailLines } from './senses-shadow.js';

const MIN = 60e3;
const clamp = (x, a, b) => Math.min(b, Math.max(a, x));
const AUDIENCE_CN = { owner: '老大', sister: '姐妹', house: '小房子', group: '群里', other: '别人' };

/** 当时的状态（lv2 的压力，读不到当平常）→ 倍数和一句话。 */
export function shyMood(stress) {
  if (!Number.isFinite(stress)) return { mult: 1, text: '平常' };

  const mult = Math.round(clamp(1 + 0.6 * (stress - 0.25), 0.85, 1.2) * 100) / 100;
  let text = '平常';

  if (mult >= 1.08) text = '绷着';
  else if (mult <= 0.92) text = '松着';

  return { mult, text };
}

/** 说梗.jsonl 的一行 → 影子那一行和 lv2 事件；没反应的返回 null。 */
export function shyShadowOf(row, { who = 'fish', stress, owner = '老大' } = {}) {
  const felt = Number(row?.s);

  if (!felt || felt <= 0) return null; // 空着、0、姐姐当着妹妹

  const P = shyPersona(who);
  const mood = shyMood(stress);
  const s = Math.round(Math.min(1, felt * mood.mult) * 1000) / 1000;
  const note = `她给 ${row.shy} 分·当着${AUDIENCE_CN[row.audience] || '别处'}·第 ${row.nth} 回·说多了淡到 ${row.desens}·当时${mood.text}`;

  return {
    line: { at: Number(row.at), time: row.time, id: row.id, trigger: row.trigger, shy: row.shy, audience: row.audience, nth: row.nth, since: row.since, weight: row.weight, desens: row.desens, mood: mood.text, moodMult: mood.mult, s, riseMin: P.riseMin, halfLife: P.halfLifeMin, feel: shyFeelText(row, { owner, who, minutes: 2 }), note },
    event: { type: 'shy', at: Number(row.at), s, rise: P.riseMin, halfLife: P.halfLifeMin, note },
  };
}

/** 一个人的影子。tick() 绝不抛，返回这一分钟要交给 lv2 的事件。 */
export function createShyShadow({ who, root, stateDir, clock = () => Date.now(), getContext = () => ({}), onError = () => {}, maxAgeMs = 30 * MIN, saidFile } = {}) {
  if (!isResident(who)) throw new Error(`who 只能是 fish、sister 或 sanmei：${who}`);

  // 2026-12-16 住户表：白珑不在 brains.json 里，脑子目录用住户表登记的 sanmei/home/脑子
  const brainDir = RESIDENTS[who].brainId ? createBrains(root).brainOf(RESIDENTS[who].brainId).dir : brainDirOf(root, who);
  const said = saidFile || path.join(brainDir, SHY_SAID_DIR, SHY_SAID_NAME);
  const stateFile = path.join(stateDir, `meme-shy-${who}.json`);
  const logFile = path.join(stateDir, `meme-shy-${who}.jsonl`);
  let pos = null;

  try { pos = JSON.parse(fs.readFileSync(stateFile, 'utf8')).pos ?? null; } catch { /* 第一次起 */ }

  /** 新读到的几行 → 影子；停了很久才起来的，不补身上那一下。 */
  const shadowsOf = (rows) => rows
    .filter(({ row }) => row && clock() - Number(row.at) <= maxAgeMs)
    .map(({ row }) => shyShadowOf(row, { who, stress: getContext()?.stress }))
    .filter(Boolean);

  return {
    logFile,
    tick() {
      try {
        const r = tailLines(said, pos);
        const changed = JSON.stringify(r.pos) !== JSON.stringify(pos);
        const found = shadowsOf(r.rows);
        pos = r.pos;

        if (found.length > 0 || changed) fs.mkdirSync(stateDir, { recursive: true });
        if (found.length > 0) fs.appendFileSync(logFile, found.map((x) => `${JSON.stringify(x.line)}\n`).join(''));
        if (changed) fs.writeFileSync(stateFile, JSON.stringify({ pos }));

        return found.map((x) => x.event);
      } catch (error) {
        onError(error);

        return [];
      }
    },
  };
}
