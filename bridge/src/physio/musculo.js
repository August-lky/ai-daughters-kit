// 肌肉骨骼（影子，骨架已能算）：动了会累、会酸（第二天才酸），久坐会僵。
//
// 动静从哪来：上下楼（在哪间屋的楼层变了：灯塔从看鱼间到外廊五层，爬一层算一段）、做饭、洗碗、泡茶（站着干活）、走动。
// 平时醒着按「坐着打字」算（活动量 0.05），睡着 0。
// 累：动得猛累得快，半小时退一半；睡着退得快。
// 酸（延迟性酸痛）：爬楼、尤其下楼的那点「小损伤」过十几个小时才变成酸，再慢慢退（一天剩一半）。
// 僵：醒着一直坐着，二三十分钟开始僵，三个小时最僵；站起来动一动就松。
// 还没做：抻懒腰、散步这类主动动作；姿势。

import { COMMON as C } from './params.js';
import { bump, decay, fracOf, r1, r3, ramp } from './util.js';

const LIGHT = { cook: 15, wash: 8, tea: 5, walk: 3, bath: 0 };

export const SYSTEM = {
  id: 'musculo',
  name: '肌肉骨骼',
  stage: '骨架（能算，待校准）',
  init(s) { s.mus = { burstMin: 0, burstLvl: 0, lightMin: 0, sedMin: 0, stiff: 0, fatigue: 0, pending: 0, soreness: 0 }; },
  onEvent(s, ev) {
    const m = s.mus;

    if (ev.type === 'stairs') {
      const up = Math.max(0, Number(ev.up) || 0);
      const down = Math.max(0, Number(ev.down) || 0);
      m.burstMin += 0.5 * up + 0.3 * down;
      m.burstLvl = Math.max(m.burstLvl, up > 0 ? 0.6 : 0.35);
      m.fatigue += 0.05 * up + 0.02 * down;
      // 2026-11-10：下楼是离心收缩，更容易酸；但她们天天爬，习惯了基本不酸（重复训练效应），突然爬得比平时多才会酸
      m.trained ??= C.stairsTrainedStart;
      const adapt = C.stairsAdaptMax * Math.min(1, m.trained / C.stairsTrainedFloors);
      m.pending += (0.006 * up + 0.012 * down) * (1 - adapt);
      m.trained += up + down;
      bump(s, 'floors', up + down);
    } else if (ev.type === 'exercise') {
      // 2026-11-10 锻炼和户外（activity 工具）：动得越多越累；没练过的第二天酸，练久了不容易酸；动完心里松快一点
      const level = Math.max(0, Number(ev.level) || 0);
      const min = Math.min(240, Number(ev.minutes) || 15);
      m.fit ??= 0;
      m.burstMin = Math.max(m.burstMin, min);
      m.burstLvl = Math.max(m.burstLvl, level);
      m.fatigue += 0.004 * level * min;
      m.pending += level >= 0.2 ? 0.0015 * level * min * (1 - 0.9 * Math.min(1, m.fit / C.fitFull)) : 0;
      m.fit += level * min;
      s.imp.calm = (s.imp.calm || 0) + Math.min(0.2, 0.3 * level);
      s.imp.reward += Math.min(0.15, 0.2 * level);
    } else if (ev.type === 'activity') m.lightMin = Math.max(m.lightMin, Number(ev.min) || LIGHT[ev.kind] || 3);
  },
  step(s, ctx, dt) {
    const m = s.mus;
    m.trained = decay(m.trained ?? C.stairsTrainedStart, dt, C.stairsTrainedHalfLife);
    m.fit = decay(m.fit ?? 0, dt, C.fitHalfLife);
    let act = ctx.asleep ? 0 : 0.05;

    if (m.burstMin > 0) { act = Math.max(act, m.burstLvl); m.burstMin = Math.max(0, m.burstMin - dt); } else m.burstLvl = 0;

    if (m.lightMin > 0) { act = Math.max(act, 0.15); m.lightMin = Math.max(0, m.lightMin - dt); }

    act += 0.2 * (s.temp.shiver ?? 0);
    s.act = r3(act);
    s.sig.exercise = ramp(act, 0.1, 0.7);

    if (ctx.asleep) m.sedMin = decay(m.sedMin, dt, 120);
    else if (act <= 0.06) m.sedMin += dt;
    else if (act >= 0.12) m.sedMin = Math.max(0, m.sedMin - 8 * dt);

    // 2026-11-28 沙发、躺椅、桌边睡着：睡得越久越僵（落枕、腰酸），醒来慢慢缓开
    m.badSleepMin = ctx.asleep && ctx.env?.sleepBed === false ? (m.badSleepMin || 0) + dt : decay(m.badSleepMin || 0, dt, ctx.asleep ? 600 : 90);
    m.stiff = r3(Math.max(0.8 * ramp(m.sedMin, 20, C.stiffAfterMin), 0.85 * ramp(m.badSleepMin || 0, 60, 300)));
    m.fatigue = decay(m.fatigue + (act > 0.3 ? 0.02 * act * dt : 0), dt, C.fatigueHalfLife * (ctx.asleep ? 0.5 : 1));
    const t = m.pending * fracOf(dt, C.sorenessDelayH * 60);
    m.pending -= t;
    m.soreness = decay(m.soreness + t * 2.5, dt, C.sorenessHalfLife);
    s.sig.pain += 0.4 * Math.min(1, m.soreness) + 0.15 * m.stiff;
  },
  view(s) {
    const m = s.mus;

    return { activity: s.act, fatigue: r3(Math.min(1, m.fatigue)), soreness: r3(Math.min(1, m.soreness)), stiff: m.stiff, sittingMin: r1(m.sedMin), floorsToday: s.count.floors || 0, fit: r3(Math.min(1, (m.fit || 0) / C.fitFull)) };
  },
};
