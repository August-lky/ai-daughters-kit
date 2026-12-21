// 读数层（2026-11-10，影子，姐妹共用，方案见 workspace/妈妈/方案-脑区接线-2026-11-10.md 第四节）。
//
// 把神经图、激素、身体核心换算成少数几个稳定的读数，接线只读这一层：
//   慢不安（终纹床核 + 皮质醇）、慢心情（血清素 + 多巴胺 - 皮质醇 + 满足 - 委屈）、警觉（去甲肾上腺素）、疲劳（睡眠压力 + 欠觉）、好奇。
// 每个读数按她自己最近 14 天（醒着时）的百分位算，不用绝对值，这样姐妹性格不同也能共用一套门槛；攒够一天的样本之前百分位是 null。
//
// 只算只记：不进提示、不改行为、不调模型。每分钟算一次「如果接上，本来会怎么改」：
//   压着的事浮上来的概率、叫醒阈值的比例、路过群的概率、想说的身体感受、说完话有没有人接（期待落差）。
// 写到哪：state/brain-readout-<谁>.json（当前，记忆服务也读）、.jsonl（一分钟一行，留 30 天）、.state.json（百分位的样本，重启接着算）。
// 只有数字和固定的短句，没有聊天原文、号码。
import fs from 'node:fs';
import path from 'node:path';
import { bjStamp } from './hormone-shadow.js';
import { feltLine } from './hormones.js';
import { isResident } from './residents.js';

const MIN = 60e3;
const DAY = 86_400e3;
const clamp01 = (x) => (Number.isFinite(x) ? Math.min(1, Math.max(0, x)) : 0);
const clampTo = (x, lo, hi) => Math.min(hi, Math.max(lo, x));
const r3 = (x) => (Number.isFinite(x) ? Math.round(x * 1000) / 1000 : null);

export const READOUT_PARAMS = Object.freeze({
  samplesKeep: 2016, // 14 天，十分钟一个
  sampleEveryMs: 10 * MIN,
  minSamples: 144, // 攒够一天才出百分位
  emaHalfLifeMin: { anxiety: 45, mood: 180, alert: 4, fatigue: 30, curious: 30 },
  band: { on: 0.85, off: 0.7, holdMin: 10 },
  expectWindowMs: 15 * MIN,
  expectRate: 0.1,
});

const KEYS = Object.keys(READOUT_PARAMS.emaHalfLifeMin);
const SENT = Object.freeze({ sent_to_owner: 'owner', sent_to_sister: 'sister', sent_group: 'group' });
const REPLY = Object.freeze({ msg_from_owner: 'owner', msg_from_sister: 'sister', mentioned: 'group' });

/** 这一分钟的原始读数（0～1 上下）。任何来源读不到就当平常值，不抛。 */
export function rawOf({ act = {}, mods = {}, levels = {}, physio = null } = {}) {
  const n = (x, d) => (Number.isFinite(+x) && x !== null ? +x : d);
  const cort = n(mods.cortisol, 0.2);
  const S = n(physio?.sleep?.S, null);
  const debt = n(physio?.sleep?.debtH, null);

  return {
    anxiety: 0.6 * n(act.bnst, 0.05) + 0.4 * cort,
    mood: n(mods.serotonin, 0.5) + 0.5 * n(mods.dopamine, 0.3) - cort + 0.3 * (n(levels.satisfaction, 0.3) - n(levels.grievance, 0)),
    alert: n(mods.norepinephrine, 0.3),
    fatigue: S === null ? n(levels.sleepy, 0.2) : 0.6 * S + 0.4 * clamp01(n(debt, 0) / 6),
    curious: 0.5 * n(mods.dopamine, 0.3) + 0.5 * n(levels.curiosity, 0.2),
  };
}

/** 进出门槛分开、至少保持一会儿。band：{ high, since }。 */
export function nextBand(band, p, now, { on, off, holdMin } = READOUT_PARAMS.band) {
  const b = band || { high: false, since: now };

  if (p === null) return b;

  if (!b.high && p >= on) return { high: true, since: now };

  if (b.high && p <= off && now - b.since >= holdMin * MIN) return { high: false, since: now };

  return b;
}

/** 压着的事浮上来的概率：平常 0.35，最不安 0.5，最安稳 0.25。 */
export const wirePressedProb = (p) => (p === null ? 0.35 : r3(clampTo(0.35 + (p - 0.5) * 0.5, 0.25, 0.5)));
/** 叫醒阈值的比例：心里不安时睡得浅，最多差 15%。 */
export const wireWakeScale = (p) => (p === null ? 1 : r3(clampTo(1 - (p - 0.5) * 0.3, 0.85, 1.15)));
/** 路过群的概率比例：越警觉越想看一眼，最多差 30%。 */
export const wireLurkScale = (p) => (p === null ? 1 : r3(clampTo(1 + (p - 0.5) * 0.6, 0.7, 1.3)));

/** 一分钟的事件 → 说完话有没有人接。expect：{ peer: 期待 0～1 }，pending：{ peer: 发出时间 }。返回这一分钟的结果（改写传进来的两个对象）。 */
export function stepExpect(ev, now, expect, pending, { expectWindowMs: win, expectRate: rate } = READOUT_PARAMS) {
  const out = [];
  const settle = (peer, hit) => {
    const e = Number.isFinite(expect[peer]) ? expect[peer] : 0.6;
    const rpe = (hit ? 1 : 0) - e;
    expect[peer] = r3(e + rate * rpe);
    delete pending[peer];
    out.push({ peer, hit, rpe: r3(rpe) });
  };

  for (const t of ev || []) if (REPLY[t] && pending[REPLY[t]]) settle(REPLY[t], true);

  for (const [peer, at] of Object.entries(pending)) if (now - at > win) settle(peer, false);

  for (const t of ev || []) if (SENT[t] && !pending[SENT[t]]) pending[SENT[t]] = now;

  return out;
}

function readJson(f) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } }

function writeJsonAtomic(f, data) {
  const tmp = `${f}.tmp`;
  fs.writeFileSync(tmp, JSON.stringify(data));
  fs.renameSync(tmp, f);
}

function rank(sorted, x) {
  let lo = 0;
  let hi = sorted.length;

  while (lo < hi) {
    const m = (lo + hi) >> 1;

    if (sorted[m] < x) lo = m + 1; else hi = m;
  }

  return lo / sorted.length;
}

export function createBrainReadout({
  who, stateDir, skewMs = () => 0, clock = () => Date.now(), getNerves = () => null, getHormones = () => null, getPhysio = () => null,
  sisterName, keepDays = 30, minGapMs = 55e3, saveEveryMs = 10 * MIN, onError = () => {},
} = {}) {
  if (!isResident(who)) throw new Error(`who 只能是 fish、sister 或 sanmei：${who}`); // 2026-12-16 住户表：白珑也有读数层

  const P = READOUT_PARAMS;
  const curFile = path.join(stateDir, `brain-readout-${who}.json`);
  const logFile = path.join(stateDir, `brain-readout-${who}.jsonl`);
  const stFile = path.join(stateDir, `brain-readout-${who}.state.json`);
  const saved = readJson(stFile);
  const st = {
    ema: saved?.ema || {}, samples: saved?.samples || {}, band: saved?.band || {}, lastSampleAt: saved?.lastSampleAt || 0,
    expect: saved?.expect || {}, pending: saved?.pending || {}, feltPrev: saved?.feltPrev || null, logDay: saved?.logDay || '',
  };
  let lastTick = 0;
  let lastSave = 0;
  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };

  const safe = (fn) => { try { return fn(); } catch { return null; } };

  function rotate(day) {
    if (!st.logDay || st.logDay === day) return;

    const base = logFile.replace(/\.jsonl$/, '');

    if (fs.existsSync(logFile)) fs.renameSync(logFile, `${base}.${st.logDay}.jsonl`);

    const cutoff = new Date(Date.parse(`${day}T00:00:00Z`) - keepDays * DAY).toISOString().slice(0, 10);

    for (const f of fs.readdirSync(stateDir)) {
      const m = f.startsWith(`${path.basename(base)}.`) && f.match(/\.(\d{4}-\d{2}-\d{2})\.jsonl$/);

      if (m && m[1] < cutoff) { try { fs.unlinkSync(path.join(stateDir, f)); } catch { /* 下次再删 */ } }
    }
  }

  return {
    who, curFile, logFile,
    /** 每分钟一次。ev：这一分钟神经影子记下的事件类型。返回写下的那一行（没到时间返回 null）。绝不抛。 */
    tick({ ev = [] } = {}, now = clock()) {
      try {
        if (lastTick && now - lastTick < minGapMs) return null;

        const dt = lastTick ? (now - lastTick) / MIN : 1;
        lastTick = now;
        const nerves = safe(getNerves);
        const horm = safe(getHormones);
        const physio = safe(getPhysio);
        const act = Object.fromEntries(Object.entries(nerves?.nodes || {}).map(([k, v]) => [k, v?.a]));
        const raw = rawOf({ act, mods: nerves?.mods || {}, levels: horm?.levels || {}, physio });
        const asleep = Boolean(nerves?.asleep ?? horm?.asleep);

        for (const k of KEYS) {
          const a = 1 - 2 ** (-dt / P.emaHalfLifeMin[k]);
          st.ema[k] = Number.isFinite(st.ema[k]) ? st.ema[k] + (raw[k] - st.ema[k]) * a : raw[k];
        }

        const pct = {};

        for (const k of KEYS) {
          const s = st.samples[k] || [];
          pct[k] = s.length >= P.minSamples ? r3(rank([...s].sort((x, y) => x - y), st.ema[k])) : null;
        }

        if (!asleep && now - st.lastSampleAt >= P.sampleEveryMs) {
          for (const k of KEYS) {
            const s = (st.samples[k] ||= []);
            s.push(r3(st.ema[k]));

            if (s.length > P.samplesKeep) s.splice(0, s.length - P.samplesKeep);
          }

          st.lastSampleAt = now;
        }

        for (const k of ['anxiety', 'alert']) st.band[k] = nextBand(st.band[k], pct[k], now);

        const felt = horm?.hormones && !asleep ? safe(() => feltLine(horm.hormones, st.feltPrev, undefined, { sisterName })) : null;
        const feltChanged = felt && felt.line !== (st.feltPrev?.line || '');

        if (felt) st.feltPrev = felt;

        const expectOut = stepExpect(ev, now, st.expect, st.pending);
        const wires = {
          pressedProb: wirePressedProb(pct.anxiety),
          wakeScale: wireWakeScale(pct.anxiety),
          lurkScale: wireLurkScale(pct.alert),
          ...(feltChanged ? { felt: felt.line } : {}),
          ...(expectOut.length > 0 ? { expect: expectOut } : {}),
        };
        const stamp = bjStamp(now - skew());
        const line = {
          at: new Date(now).toISOString(), bj: `${stamp.day} ${stamp.hm}`, day: stamp.day, asleep,
          ema: Object.fromEntries(KEYS.map((k) => [k, r3(st.ema[k])])), pct,
          high: { anxiety: Boolean(st.band.anxiety?.high), alert: Boolean(st.band.alert?.high) }, wires,
        };

        fs.mkdirSync(stateDir, { recursive: true });
        rotate(stamp.day);
        fs.appendFileSync(logFile, `${JSON.stringify(line)}\n`);
        st.logDay = stamp.day;
        writeJsonAtomic(curFile, { v: 1, who, ...line, t: now });

        if (now - lastSave >= saveEveryMs) { writeJsonAtomic(stFile, st); lastSave = now; }

        return line;
      } catch (error) { try { onError(error); } catch { /* 不管 */ }

        return null; }
    },
    snapshot() { return readJson(curFile); },
    save() { try { writeJsonAtomic(stFile, st); } catch (error) { onError(error); } },
  };
}
