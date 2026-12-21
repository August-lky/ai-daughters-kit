// 控制台「灵魂」页的数据（2026-10-31 老大：「灵魂层在控制台是不是也要做个页面出来」；页面 public/soul.html）。
// 只读：两个女儿各自的灵魂内核、灵魂的变化（为什么改）、此刻的我、心（最近的心里话、这会儿浮着的念头、今天想了几次、下次大概什么时候想）。
// 内容都是她们自己写的，这里原样给，不改、不总结。不调模型。
import fs from 'node:fs';
import path from 'node:path';
import { createSoulCore } from './soul-core.js';
import { createSelfNow } from './self-now.js';
import { readHeartState, HEART_DEFAULTS } from './heart.js';
import { bjParts } from './bj-time.js';
import { soulLayersView } from './soul-report.js'; // 2026-11-06 灵魂后几层（影子）：L0、经历流、L2、L6 的一页数
import { RESIDENTS, brainDirOf } from './residents.js';

/** 2026-12-16 白珑不在 brains.json 里：照脑子的固定结构拼这一页用到的几处（sanmei/home/脑子）。 */
function residentLiteBrain(root, who) {
  const dir = brainDirOf(root, who);
  const j = (...p) => path.join(dir, ...p);

  return { dir, self: j('身份', 'self.md'), soulCore: j('身份', '灵魂内核.md'), soulCoreArchive: j('归档', '灵魂内核'), soulChanges: j('日子', '灵魂的变化.md'), selfNow: j('最近', '此刻的我.md'), selfNowArchive: j('归档', '此刻的我'), thoughtsDir: j('日子', '心里话') };
}

// 2026-11-06：now 是本机钟，心里话的本子按北京真实日子起名（跟 heart.js 一样扣偏差）。
const dayOf = (ms) => bjParts(ms).day;

/** 最近几段心里话（今天和昨天的 md，按「## 时:分」切段，新的在后）。 */
export function recentThoughts(dir, now = Date.now(), n = 6) {
  const out = [];

  for (const day of [dayOf(now - 86_400e3), dayOf(now)]) {
    let text = '';

    try { text = fs.readFileSync(path.join(dir, `${day}.md`), 'utf8'); } catch { continue; }

    for (const part of text.split(/^## /m).slice(1)) {
      const [time, ...rest] = part.split('\n');
      const body = rest.join('\n').trim();

      if (body) out.push({ day, time: time.trim(), text: body });
    }
  }

  return out.slice(-n);
}

function readText(file) {
  try { return { text: fs.readFileSync(file, 'utf8').trim(), at: fs.statSync(file).mtimeMs }; } catch { return { text: '', at: 0 }; }
}

/**
 * brainOf：src/brains.js 的 brainOf；heartFiles：{ fish, sister } 心的状态文件；heartCfg：{ fish, sister } 各自的频率。
 * 2026-12-16 白珑：给了 root（项目根）才带上 sanmei 那一份（她的脑子按住户表拼；heartFiles.sanmei 不给就是没有心的记录）。
 */
export function soulSnapshot({ brainOf, heartFiles, heartCfg = {}, now = Date.now(), root = '' }) {
  const one = (who) => {
    const b = RESIDENTS[who]?.brainId ? brainOf(RESIDENTS[who].brainId) : residentLiteBrain(root, who);
    const soul = createSoulCore({ file: b.soulCore, archiveDir: b.soulCoreArchive, changeLog: b.soulChanges }).read();
    const selfNow = createSelfNow({ file: b.selfNow, archiveDir: b.selfNowArchive }).read();
    const base = readText(b.self);
    const changes = (() => { try { return fs.readFileSync(b.soulChanges, 'utf8').split('\n').filter((l) => l.startsWith('- ')).slice(-12).map((l) => l.slice(2)); } catch { return []; } })();
    const hs = readHeartState(heartFiles[who]);
    const cfg = { ...HEART_DEFAULTS, ...heartCfg[who] };
    const today = dayOf(now);

    return {
      soul: { text: soul.text, at: soul.at },
      changes,
      selfNow: { text: selfNow.text, at: selfNow.at },
      self: { text: base.text.slice(0, 1200), at: base.at },
      layers: b.dir ? soulLayersView(b.dir, { nowReal: bjParts(now).realMs }) : null,
      heart: {
        thinksToday: hs.day === today ? Number(hs.thinks) || 0 : 0,
        maxPerDay: cfg.maxThinksPerDay,
        lastAt: Number(hs.lastAt) || 0,
        nextAt: hs.lastAt ? Number(hs.lastAt) + cfg.everyMs : 0,
        impulse: hs.impulse && now - hs.impulse.at < cfg.impulseMs ? { who: hs.impulse.who, what: hs.impulse.what, strength: hs.impulse.strength, at: hs.impulse.at, shown: Boolean(hs.impulse.shown) } : null,
        thoughts: recentThoughts(b.thoughtsDir, now)
      }
    };
  };

  return { ok: true, now, fish: one('fish'), sister: one('sister'), ...(root ? { sanmei: one('sanmei') } : {}) };
}
