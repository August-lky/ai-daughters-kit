// 动起来和在一起（2026-11-21 老大：「活动对身体和心理的影响」——出去散步让人安心、姐妹俩一起玩开心分泌催产素、
// 锻炼让人愉悦、练过头身体进保护机制闷闷不乐没精神）。
//
// 每分钟：
//   - 在外面（户外的屋子）醒着：心里慢慢松下来（→ 平静 → 血清素、压皮质醇），走着比坐着多一点；晒太阳的血清素 core 里本来就有。
//   - 跟姐妹 / 老爹待在同一间屋、对方醒着：一点点亲近（→ 催产素）；一起做事（动静里的 joined / together）多一笔，还会笑（→ 内啡肽）。
//   - 锻炼：动了一阵（二十分钟往上、中等强度）才有内啡肽（跑者的那阵舒坦）；单次过量、几天里练得超过底子能扛的，攒「练过头」，
//     到了就进保护：皮质醇高、多巴胺和血清素低、内啡肽出不来、累得快恢复得慢——闷闷不乐、提不起精神；歇两三天退掉。
//   - 内啡肽另外几路：辣完（meal.js 的 spicy）、疼（身体自己止疼一点）。它压疼（care.js 后面再乘）、让人松快。
// 只算身体；她们看到的话由 src/body-felt.js 读 view。
import { COMMON as C } from './params.js';
import { clamp01, decay, r3, ramp } from './util.js';

const num = (v) => Number(v) || 0;

export const ACTIVE = Object.freeze({
  outdoorCalm: 0.003, // 在外面每分钟往平静里放（走着翻倍）
  togetherBond: 0.003, // 同屋每分钟往亲近里放（老爹在也算）
  joinBond: 0.15, joinReward: 0.1, joinLaugh: 0.25, // 一起做事那一下
  strainHalfLifeMin: 36 * 60, // 练过头攒的量，一天半淡一半
  overFrom: 1.6, overFull: 3.2, // 攒到多少开始进保护、多少到顶
  exHalfLifeMin: 60, // 「刚动了一阵」的量，一小时淡一半
});

/**
 * 每样活动（activity 工具记的 what，动静 outdoor / exercise）对心里的那一份，按半小时一份算（最多一份半）：
 * calm 松下来、静下来（→ 血清素、压皮质醇）；reward 好玩、有收获（→ 多巴胺）；arouse 带劲、兴奋（→ 去甲肾上腺素）；
 * acute 刺激、一激灵（→ 肾上腺素）；laugh 笑、玩疯了（→ 内啡肽）。身体那份（累、酸、出汗、冷热）照旧由 musculo / skin / 环境算。
 */
export const ACT_MIND = Object.freeze({
  treadmill: { reward: 0.08 }, dumbbell: { reward: 0.08 }, cable: { reward: 0.08 }, yoga: { calm: 0.25 },
  walk: { calm: 0.15 }, bike: { reward: 0.15, arouse: 0.1 }, kayak: { calm: 0.1, reward: 0.15 }, swim: { arouse: 0.15, calm: 0.1 },
  fish: { calm: 0.3, reward: 0.1 }, clam: { calm: 0.15, reward: 0.15 }, garden: { calm: 0.25, reward: 0.15 }, beachcomb: { calm: 0.2, reward: 0.1 },
  sun: { calm: 0.25 }, hammock: { calm: 0.35 }, stars: { calm: 0.3, reward: 0.15 }, telescope: { calm: 0.1, reward: 0.2 },
  gulls: { calm: 0.15, reward: 0.1 }, birdwatch: { calm: 0.25, reward: 0.1 }, bonfire: { calm: 0.25, reward: 0.15 },
  kite: { reward: 0.25, arouse: 0.1 }, skip: { reward: 0.2 }, sandcastle: { reward: 0.2, calm: 0.1 }, picnic: { reward: 0.2, calm: 0.15 },
  play: { reward: 0.25, laugh: 0.2 }, volleyball: { reward: 0.3, arouse: 0.15, laugh: 0.2 }, jetski: { reward: 0.3, arouse: 0.35, acute: 0.15, laugh: 0.15 },
});

/**
 * 坐着做的事（src/hobby-moments.js 记的 hobby）：心里那份照上面的通道，另有 eyes（盯着看，眼睛累的权重）。
 * 弹琴、画画、写东西是自己做出来的（专注、有成就）；读书静；刷视频新鲜但越刷越淡、刷久了脑子木；下棋总是跟人一起，带劲、会笑、亲近。
 */
export const HOBBY_MIND = Object.freeze({
  piano: { calm: 0.2, reward: 0.25, eyes: 0.2 },
  read: { calm: 0.25, reward: 0.1, eyes: 0.6 },
  draw: { calm: 0.2, reward: 0.25, eyes: 0.5 },
  write: { calm: 0.15, reward: 0.2, eyes: 0.6 },
  music: { calm: 0.2, reward: 0.15, eyes: 0 },
  video: { reward: 0.15, arouse: 0.1, eyes: 1 },
  chess: { reward: 0.2, arouse: 0.15, laugh: 0.1, bond: 0.1, eyes: 0.3 },
});

/** 一样坐着的事按时长给身体和心里的那份；刷视频越刷越淡。 */
export function applyHobby(s, kind, minutes) {
  const t = HOBBY_MIND[String(kind || '')];

  if (!t) return;

  const a = s.active;
  const min = Math.min(60, Math.max(1, num(minutes)));
  const fade = kind === 'video' ? 1 / (1 + num(a.binge) / 60) : 1; // 刷久了同样一条没那么好玩
  const k = (min / 30) * fade;

  for (const ch of ['calm', 'reward', 'arouse', 'bond']) if (t[ch]) s.imp[ch] = num(s.imp[ch]) + t[ch] * k;
  if (t.laugh) a.laugh = num(a.laugh) + t.laugh * k;

  a.eyes = num(a.eyes) + t.eyes * min;
  if (kind === 'video') a.binge = num(a.binge) + min;
}

/** 一样活动按时长给心里的那份（加到 imp 上，laugh 加到 active.laugh）。 */
export function applyActMind(s, kind, minutes) {
  const t = ACT_MIND[String(kind || '')];

  if (!t) return;

  const k = Math.min(1.5, Math.max(0.2, num(minutes) / 30));

  for (const ch of ['calm', 'reward', 'arouse', 'acute']) if (t[ch]) s.imp[ch] = num(s.imp[ch]) + t[ch] * k;

  if (t.laugh) s.active.laugh = num(s.active.laugh) + t.laugh * k;
}

export const SYSTEM = {
  id: 'active',
  name: '动起来和在一起',
  stage: '已做（2026-11-21 接上）',
  init(s) { s.active = { strain: 0, ex: 0, laugh: 0, outMin: 0, togetherMin: 0 }; },
  onEvent(s, ev) {
    const a = (s.active ||= { strain: 0, ex: 0, laugh: 0, outMin: 0, togetherMin: 0 });

    if (ev.type === 'exercise') {
      const level = Math.max(0, num(ev.level));
      const min = Math.min(240, num(ev.minutes) || 15);
      const fit = clamp01(num(s.mus?.fit) / C.fitFull);
      const cap = 30 * (0.6 + fit); // 这身底子一次能扛的「强度 × 分钟」

      a.ex += level * min / 30; // 动了一阵：中等强度二十分钟差不多 0.3
      a.strain += (level * min) / cap + Math.max(0, (level * min - 1.5 * cap) / cap); // 一次超过一倍半另外算重
      applyActMind(s, ev.kind, min);
    } else if (ev.type === 'bath') {
      // 泡澡 / 冲澡：热水把身子泡松（僵没了、酸轻一点），心里松下来，过一阵犯困
      const soak = /泡|bath|tub/.test(String(ev.how || '')) ? 1 : 0.6;

      s.imp.calm = num(s.imp.calm) + 0.25 * soak;

      if (s.mus) { s.mus.stiff = 0; s.mus.sedMin = 0; s.mus.soreness = num(s.mus.soreness) * (1 - 0.25 * soak); }

      a.drowsy = Math.min(1, num(a.drowsy) + 0.3 * soak);
    } else if (ev.type === 'activity' && ev.kind === 'tea') {
      s.imp.calm = num(s.imp.calm) + 0.1; // 泡一壶茶坐下来
    } else if (ev.type === 'activity' && ev.kind === 'cook') {
      s.imp.reward += 0.08; s.imp.calm = num(s.imp.calm) + 0.05; // 做出一样东西
    } else if (ev.type === 'hobby') {
      applyHobby(s, ev.kind, ev.minutes);
    } else if (ev.type === 'together') {
      s.imp.bond += ACTIVE.joinBond;
      s.imp.reward += ACTIVE.joinReward;
      a.laugh += ACTIVE.joinLaugh;
    }
  },
  step(s, ctx, dt) {
    const a = (s.active ||= { strain: 0, ex: 0, laugh: 0, outMin: 0, togetherMin: 0 });
    const env = ctx.env || {};
    const awake = !ctx.asleep;
    const moving = num(s.act) > 0.1;

    if (awake && env.outdoors) { s.imp.calm = num(s.imp.calm) + ACTIVE.outdoorCalm * (moving ? 2 : 1) * dt; a.outMin += dt; } else a.outMin = decay(a.outMin, dt, 60);

    const together = awake ? clamp01(num(env.together)) : 0;

    if (together > 0) { s.imp.bond += ACTIVE.togetherBond * together * dt; a.togetherMin += dt; } else a.togetherMin = decay(a.togetherMin, dt, 60);

    a.strain = decay(a.strain, dt, ACTIVE.strainHalfLifeMin * (ctx.asleep ? 0.7 : 1)); // 睡觉恢复得快一点
    a.ex = decay(a.ex, dt, ACTIVE.exHalfLifeMin);
    a.laugh = decay(a.laugh, dt, 20);
    a.drowsy = decay(num(a.drowsy), dt, 60);
    a.eyes = decay(num(a.eyes), dt, ctx.asleep ? 20 : 60); // 闭眼歇得快
    a.binge = decay(num(a.binge), dt, 90);
    s.sig.eyes = ramp(a.eyes, 30, 90);
    s.sig.binge = ramp(a.binge, 40, 110);

    const over = ramp(a.strain, ACTIVE.overFrom, ACTIVE.overFull);

    s.sig.overtrain = over;
    s.sig.endoDrive = clamp01(ramp(a.ex, 0.15, 0.6) * (1 - 0.8 * over) + 0.5 * num(s.meal?.spicy) + a.laugh + 0.15 * clamp01(s.sig.pain));
    s.sig.outdoors = awake && env.outdoors ? 1 : 0;
    s.sig.together = together;

    if (over > 0 && s.mus) s.mus.fatigue = Math.min(1, num(s.mus.fatigue) + 0.0008 * over * dt); // 保护：一直觉得累
  },
  view(s) {
    const a = s.active || {};

    return { eyes: r3(s.sig?.eyes || 0), binge: r3(s.sig?.binge || 0), drowsy: r3(a.drowsy || 0), strain: r3(a.strain || 0), overtrain: r3(s.sig?.overtrain || 0), exercised: r3(a.ex || 0), outdoorMin: Math.round(a.outMin || 0), togetherMin: Math.round(a.togetherMin || 0), together: r3(s.sig?.together || 0) };
  },
};
