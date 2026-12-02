// 手上在做的事（2026-11-21 老大：「做事花时间的时候要模拟真实的动作，做这些动作也会有身体和心情还有精神的影响，
// 比如说心不在焉的时候切菜可能会切到手指」）。
//
// 每分钟看她手上在干什么（shadow.js 的 actOf 从「在哪」的 busy 和灶上那一步认出来：切、炒炸、煮、揉面、吃、洗碗、泡澡、冲澡、刷牙……），
// 再看她这会儿心在不在这儿（走神 lapse：困、欠觉、累、边做边回消息、压力大、心里有疙瘩、疼、饿、赶着做、病着），
// 算三样：
//   1. 身体：站着干活不算久坐、揉面擦洗费胳膊、站久了腿酸、炒菜炸东西一身油烟、闻着饭香更饿；
//   2. 心情：专心做的时候有那么点顺手的快乐，出岔子吓一跳、懊恼，疼；
//   3. 出岔子：跟伤口那边一样不掷骰子——走神时「手滑」的量攒得快，攒满出一次事；专心、熟练的时候攒得极慢（熟练度按做过多少分钟算）。
//      切到手、油星溅到手背、热水溅到手腕、揭锅盖被蒸汽燎、拿烤盘烫到手指、烫到舌尖、吃鱼卡刺、汤洒衣服上、洗碗摔了碗（捡碎片可能划手）、
//      洗澡滑了一下磕到膝盖、泡久了站起来眼前一黑、泡沫进眼睛、刷牙太用力牙龈出血、半夜迷糊去厕所踢到脚趾、边走边回消息撞到门框、炒菜走神炒糊了。
// 出的事记在 view 的 events（body-felt 递给她），要动厨房的（炒糊了、摔了碗、洒了）放在 sides 里，shadow 落到厨房再清掉。

import { ramp, clamp01, decay, r3, bump } from './util.js';
import { addWound } from './wounds.js';

/** 各种手上的事：站着干活、费不费胳膊、会出哪几样岔子（每分钟的底子，专心时只有底子的 0.15）。 */
export const ACT_KINDS = Object.freeze({
  knife: { stand: true, hazards: { cut: 0.04 } },
  fry: { stand: true, smoke: 1, hazards: { burn: 0.025, flaw: 0.02 } },
  boil: { stand: true, smoke: 0.3, hazards: { scald: 0.012 } },
  knead: { stand: true, arm: 0.25, hazards: {} },
  mix: { stand: true, hazards: { flaw: 0.008 } },
  dishes: { stand: true, arm: 0.12, hazards: { break: 0.02 } },
  microwave: { stand: true, hazards: { burn: 0.01 } },
  eat: { hazards: { tongue: 0.015, bone: 0.05, spill: 0.015 } }, // 2026-11-26 老大：烫舌 0.04 两人几乎天天烫，降到两三天一次
  tea: { hazards: { tongue: 0.008, spill: 0.01 } },
  shower: { stand: true, hazards: { slip: 0.006, eyes: 0.03 } },
  soak: { hazards: { slip: 0.002 } },
  brush: { stand: true, hazards: { gums: 0.02 } },
  face: { stand: true, hazards: { eyes: 0.02 } },
  toilet: { hazards: {} },
  walk: { stand: true, hazards: { bump: 0.012 } },
});
export const HOOD_SMOKE = 0.25; // 2026-11-30 油烟机抽走四分之三
const COOK_KINDS = new Set(['knife', 'fry', 'boil', 'knead', 'mix']);
const SKILL_FULL_MIN = 600;
const SMELL_KINDS = new Set(['fry', 'boil', 'mix', 'knife']);

/** 出一次事：伤口种类、部位、怎么回事（act 是这一分钟手上的事）。 */
const MISHAP = Object.freeze({
  cut: (a, n) => ({ wound: 'cut', site: n % 3 === 2 ? '左手中指' : '左手食指', text: `${a.what ? `${a.what}的时候` : '切菜的时候'}走了下神，刀一偏切到${n % 3 === 2 ? '左手中指' : '左手食指'}，冒了点血` }),
  burn: (a) => ({ wound: 'burn', site: '手背', text: a.kind === 'microwave' ? '从微波炉里端碗，碗边烫，烫了下手指' : `${a.what || '炒菜'}的时候油星溅到手背上，烫出一个小红点` }),
  scald: (a) => ({ wound: 'burn', site: '手腕', text: `${a.what || '煮东西'}的时候热水溅到手腕上，烫得一缩手` }),
  oven: () => ({ wound: 'burn', site: '右手手指', text: '从烤箱里拿烤盘，手套没戴好，烫到右手手指' }),
  steam: () => ({ wound: 'burn', site: '手腕', text: '揭锅盖的时候被蒸汽燎了一下手腕' }),
  tongue: (a) => ({ wound: 'burn', site: '舌尖', text: `${a.dish || '东西'}还烫着就往嘴里送，烫到舌尖了` }),
  bone: (a) => ({ text: `吃${a.dish || '鱼'}的时候卡了根小刺，咳了几下才弄出来`, acute: 0.35, distress: 0.12 }),
  spill: (a) => ({ text: `${a.dish ? `${a.dish}的汤汁` : '茶'}洒了点在衣服上`, distress: 0.06, side: { type: 'spill', what: a.dish || '' } }),
  break: (a, n) => ({ text: `洗碗手一滑，摔了${n % 2 ? '一只碗' : '一个盘子'}${n % 3 === 0 ? '，捡碎片的时候划了下手指' : ''}`, ...(n % 3 === 0 ? { wound: 'cut', site: '右手手指', sev: 0.1 } : {}), acute: 0.4, distress: 0.1, side: { type: 'break', what: n % 2 ? '碗' : '盘子' } }),
  slip: (a) => ({ wound: 'bruise', site: '膝盖', text: `${a.kind === 'soak' ? '跨出浴缸' : '冲澡'}的时候脚下一滑，膝盖磕了一下`, acute: 0.5 }),
  eyes: () => ({ text: '泡沫流进眼睛里，刺得睁不开，冲了好一会儿水', acute: 0.2, distress: 0.05 }),
  gums: () => ({ text: '刷牙刷得太用力，牙龈出了点血', distress: 0.04 }),
  bump: () => ({ wound: 'bruise', site: '胳膊肘', text: '边走边回消息，胳膊肘撞到门框上', acute: 0.35 }),
  standup: (a) => ({ text: `泡了${Math.round(a.soakMin || 20)}分钟，从浴缸里站起来眼前一黑，扶了下墙才站稳`, acute: 0.4, distress: 0.08 }),
  nightToilet: () => ({ wound: 'bruise', site: '脚趾', text: '迷迷糊糊去厕所，脚趾踢到门框，疼醒了一半', acute: 0.5 }),
  // 2026-11-30 老大「上下楼也是需要注意磕碰」：换楼层的时候（shadow 的 stairs 动静）按走神攒，下楼踩空比上楼磕小腿重一点
  stairDown: (a, n) => ({ wound: 'bruise', site: n % 2 ? '脚踝' : '膝盖', text: `${a.carry ? `抱着${a.carry}` : ''}下楼梯${a.carry ? '看不见脚下，' : '走了下神，'}踩空了一级，一把抓住扶手，${n % 2 ? '脚踝崴了一下' : '膝盖磕在台阶上'}`, acute: 0.55, distress: 0.08 }),
  stairUp: (a) => ({ wound: 'bruise', site: '小腿', text: `${a.carry ? `抱着${a.carry}` : ''}上楼梯没抬够脚，小腿磕在台阶边上`, acute: 0.45 }),
  flaw: (a) => ({ text: `做${a.dish || '菜'}的时候走神，${a.kind === 'fry' ? '锅里有点糊了' : '盐好像放多了'}`, distress: 0.1, side: { type: 'flaw', dishId: a.dishId || '', flaw: a.kind === 'fry' ? '有点糊' : '偏咸' } }),
});

const stateOf = (s) => (s.acts ||= { acc: {}, talk: 0, skill: {}, n: {}, events: [], sides: [], lapse: 0, why: [], standMin: 0, doing: '', flowMin: 0 });

/**
 * 2026-11-30 老大：「拿着刀在做菜，这个时候她们应该要知道自己应该专注，因为这是很危险的事情；上下楼也要注意磕碰」。
 * 危险的事（拿刀、热油、开水、上下楼）人会自己收着心：分心里收得住的那截（说着话、心事、疼、饿、赶）只剩一半，收不住的（困、欠觉、累、病）照旧。
 * 走神了她身上也觉得到（body-felt 的 danger：手里拿着刀，心有点飘）。
 */
export const DANGER_KINDS = new Set(['knife', 'fry', 'boil', 'stairs']);
const FIXED_LAPSE = new Set(['困', '欠觉', '累', '不舒服', '长期缺觉', '作息乱', '刚睡醒发懵']);
/** 做这件事时真正算进岔子的走神：危险的事收着心。 */
export const hazardLapse = (kind, l) => (DANGER_KINDS.has(kind) ? Math.min(0.9, (l.fixed ?? l.lapse) + 0.5 * (l.soft ?? 0)) : l.lapse);

/** 走神有多少（0～0.9）和主要原因。levels 是激素心理量（可空）。 */
export function lapseOf(s, levels, act = {}) {
  const lv = levels || {};
  const parts = [
    ['困', 0.35 * ramp(s.endo?.sleepy ?? 0, 0.5, 0.95)],
    ['欠觉', 0.2 * ramp(s.sig?.debtF ?? 0, 0.3, 1)],
    ['累', 0.15 * ramp(s.mus?.fatigue ?? 0, 0.4, 0.9)],
    // 2026-11-30 研究（Van Dongen / Belenky 2003）：长期缺觉自己不觉得多困，注意力、反应却一直差；作息乱、刚睡醒发懵也一样
    ['长期缺觉', 0.18 * ramp(s.sleep?.chronicH ?? 0, 1, 6)],
    ['作息乱', 0.08 * ramp(s.sleep?.misalignH ?? 0, 1, 6)],
    ['刚睡醒发懵', 0.2 * (s.sleep?.inertia ?? 0)],
    // 2026-11-27 老大：「她们生活在一起，互相聊天应该当做边说话边做事，分心的判断不能那么严苛」——原来 0.3（说两句就满），几乎一直占着
    ['边说话边做', 0.06 * Math.min(1, (stateOf(s).talk || 0) / 6)],
    ['压力大', 0.2 * ramp(Number(lv.stress) || 0, 0.4, 0.9)],
    ['心里有疙瘩', 0.15 * ramp(Number(lv.grievance) || 0, 0.4, 0.9)],
    // 2026-11-29 老大：妹妹又切了手——回放：切口没贴、发炎，伤口疼 0.36 好几天，光「疼」就让切手快 1.6 倍，疼→走神→再切成了圈。
    // 小磕小碰的疼（膝盖淤青、结了痂的口子）不怎么分心：0.2 以上才算，最多 0.1（原来 0.1 起算、0.4 就顶到 0.12）
    ['疼', 0.1 * ramp(s.wounds?.pain ?? 0, 0.2, 0.6)],
    ['饿', 0.1 * ramp(s.h?.ghrelin ?? 0, 0.7, 0.95)],
    ['赶着做', 0.15 * (act.hurry ? 1 : 0)],
    ['不舒服', 0.15 * ramp(s.imm?.inflam ?? 0, 0.3, 0.8)],
  ];
  const lapse = Math.min(0.9, parts.reduce((v, [, x]) => v + x, 0));
  // 2026-11-30 收不住的：困、欠觉、累、病着——知道危险也没用；别的（说着话、心事、疼、饿、赶）想收是收得住的
  const fixed = Math.min(lapse, parts.filter(([k]) => FIXED_LAPSE.has(k)).reduce((v, [, x]) => v + x, 0));

  return { lapse, fixed, soft: Math.max(0, lapse - fixed), why: parts.filter(([, x]) => x >= 0.03).sort((a, b) => b[1] - a[1]).slice(0, 3).map(([k]) => k) };
}

/** 一分钟里这样岔子攒多少（专心 0.15 倍，走神越厉害攒得越快，熟练了减半）。 */
// 2026-11-27 老大「受伤频率太高了确实扯」：两人 6 天各十四五处伤。专心时 0.15→0.05、走神那截 3→1.5，熟练了减到三成（原来一半）；
// 平常一两周出一次小岔子，累狠了、困得不行才多。
const rateOf = (base, lapse, skillF) => base * (0.05 + 1.5 * lapse * lapse) * (1 - 0.7 * skillF);

function fire(s, ctx, a, key, act) {
  const st = stateOf(s);
  st.n[key] = (st.n[key] || 0) + 1;
  const m = MISHAP[key](act, st.n[key]);
  const sev = Math.min(0.35, m.sev ?? (0.06 + 0.28 * st.lapse + (key === 'burn' ? 0.04 : 0)));

  if (m.wound) addWound(s, m.wound, sev, { at: ctx.realMs, site: m.site, how: m.text });

  s.imp.acute = (s.imp.acute || 0) + (m.acute ?? (m.wound ? 0.3 + sev : 0.15));
  s.imp.distress = (s.imp.distress || 0) + (m.distress ?? (m.wound ? 0.05 + 0.3 * sev : 0.03));

  if (m.side) st.sides.push({ ...m.side, at: ctx.realMs });

  st.events = [...st.events, { at: ctx.realMs, kind: key, text: m.text, ...(m.wound ? { wound: true } : {}) }].slice(-10);
  bump(s, 'mishap');
}

/** 身体：站着干活不算久坐；揉面、擦洗费胳膊；站久了腿酸；油烟；闻着饭香更饿（core 的 ghrelin 读 sig.cookSmell）。 */
function bodyLoad(s, st, kind, dt) {
  const K = ACT_KINDS[kind];

  if (s.mus && K.stand) s.mus.lightMin = Math.max(s.mus.lightMin || 0, dt);
  if (s.mus && K.arm) { s.mus.burstLvl = Math.max(s.mus.burstLvl || 0, K.arm); s.mus.burstMin = Math.max(s.mus.burstMin || 0, dt); }

  st.standMin = K.stand ? st.standMin + dt : decay(st.standMin, dt, 20);

  if (s.mus && st.standMin > 60) s.mus.fatigue = (s.mus.fatigue || 0) + 0.0008 * dt;
  // 2026-11-30 智能厨房：灶台后面的升降式油烟机跟灶联动，开火就抽，身上沾的油烟只剩四分之一
  if (K.smoke && s.skin) s.skin.dirt = clamp01((s.skin.dirt || 0) + 0.0015 * K.smoke * HOOD_SMOKE * dt);
  if (SMELL_KINDS.has(kind)) s.sig.cookSmell = Math.max(s.sig.cookSmell || 0, 1);
}

/** 心情：专心做饭过十分钟，有那么点顺手的快乐；走神做着不香。 */
function flow(s, st, kind, lapse, dt) {
  if (!COOK_KINDS.has(kind) || lapse >= 0.25) { st.flowMin = 0;

    return; }

  st.flowMin += dt;

  if (st.flowMin > 10) s.imp.reward += 0.004 * dt;
}

/** 这样岔子这会儿根本不会出（凉的不烫嘴、不是鱼不卡刺……）。 */
function noRisk(key, act, s, lapse) {
  switch (key) {
  case 'tongue': return !act.hot;
  case 'bone': return !act.fishy;
  case 'eyes': return act.kind === 'shower' && !act.hair;
  case 'gums': return lapse < 0.15; // 刷太用力是心里有事的时候
  case 'flaw': return !act.dishId;
  case 'bump': return (stateOf(s).talk || 0) < 6; // 边走边看手机才撞：2026-11-27 只有聊得特别投入（几分钟里说了一大串）才算
  default: return false;
  }
}

/** 2026-11-29 吃一堑长一智：刚切过手 / 烫过，同样的事接下来两天格外小心——刚出事时攒得只有三成，两天里慢慢回到平常。 */
const WARY_MS = 48 * 3600e3;
export function carefulAfter(st, key, nowMs) {
  const last = (st.events || []).filter((e) => e.kind === key).at(-1);
  const ago = last ? Number(nowMs) - Number(last.at) : Infinity;

  return ago >= 0 && ago < WARY_MS ? 0.3 + 0.7 * (ago / WARY_MS) : 1;
}

/** 出岔子：每样攒「手滑」的量，攒满出一次。 */
function hazards(s, ctx, st, act, dt) {
  const lapse = hazardLapse(act.kind, { lapse: st.lapse, fixed: st.lapseFixed, soft: st.lapseSoft });
  const skillF = Math.min(1, (st.skill[act.kind] || 0) / SKILL_FULL_MIN);

  for (const [key, base] of Object.entries(ACT_KINDS[act.kind].hazards)) {
    if (noRisk(key, act, s, lapse)) continue;

    const hungryRush = key === 'tongue' ? 1 + ramp(s.h?.ghrelin ?? 0, 0.6, 0.9) : 1;
    const wary = carefulAfter(st, key, ctx.realMs); // 2026-11-29 刚吃过这个亏，接下来一两天格外小心
    st.acc[key] = (st.acc[key] || 0) + rateOf(base, lapse, skillF) * hungryRush * wary * dt;

    if (st.acc[key] >= 1) { st.acc[key] -= 1; fire(s, ctx, st, key, act); }
  }
}

export const SYSTEM = {
  id: 'acts',
  name: '手上的事',
  stage: '已接（2026-11-21）',
  init(s) { stateOf(s); },
  onEvent(s, ev, ctx) {
    const st = stateOf(s);

    if (ev.type === 'talk') st.talk = (st.talk || 0) + (Number(ev.n) || 1);
    else if (ev.type === 'stairs' && !ctx.asleep) {
      // 一层一层算：下楼一层 0.06、上楼 0.045 的底子（困得发懵一百来层一次，睡够了专心走六七百层一次），乘走神（楼梯是危险的事，收着心）；抱着东西看不见脚下多一半；刚磕过两天内格外小心
      const l = lapseOf(s, ctx.levels, {}), L = hazardLapse('stairs', l), carry = String(ev.carry || '');
      const k = (0.05 + 1.5 * L * L) * (carry ? 1.5 : 1);

      for (const [key, floors, base] of [['stairDown', Number(ev.down) || 0, 0.06], ['stairUp', Number(ev.up) || 0, 0.045]]) {
        if (floors <= 0) continue;

        st.acc[key] = (st.acc[key] || 0) + base * floors * k * carefulAfter(st, key, ctx.realMs);

        if (st.acc[key] >= 1) { st.acc[key] -= 1; fire(s, ctx, st, key, { kind: 'stairs', carry }); }
      }
    }
    else if (ev.type === 'actOnce' && MISHAP[ev.kind]) {
      // 一下子的事（拿烤盘、揭锅盖、从浴缸站起来、半夜去厕所）：走神越厉害越容易，攒一大截
      const { lapse } = lapseOf(s, ctx.levels, ev);
      const extra = ev.kind === 'standup' ? 0.5 * ramp(Number(ev.soakMin) || 0, 15, 40) + 0.3 * ramp(s.endo?.sleepy ?? 0, 0.5, 0.9) : 0;
      const base = { oven: 0.35, steam: 0.3, standup: 0.25, nightToilet: 0.3 }[ev.kind] || 0.2;
      st.acc[ev.kind] = (st.acc[ev.kind] || 0) + base * (0.05 + 1.5 * lapse * lapse) * carefulAfter(st, ev.kind, ctx.realMs) + extra; // 2026-11-27 走神那截跟 rateOf 一起降；泡久了困着站起来眼前一黑是身体的事（extra），不降
      st.lapse = lapse;

      if (st.acc[ev.kind] >= 1) { st.acc[ev.kind] -= 1; fire(s, ctx, st, ev.kind, ev); }
    }
  },
  step(s, ctx, dt) {
    const st = stateOf(s);
    st.talk = decay(st.talk || 0, dt, 3);
    const act = ctx.asleep ? null : ctx.env?.act;
    const kind = act && ACT_KINDS[act.kind] ? act.kind : '';
    const { lapse, why, fixed, soft } = lapseOf(s, ctx.levels, act || {});
    st.lapse = lapse; st.why = why; st.lapseFixed = fixed; st.lapseSoft = soft;

    if (!kind) { st.doing = ''; st.standMin = decay(st.standMin, dt, 20); st.flowMin = 0;

      return; }

    st.doing = kind;
    st.skill[kind] = (st.skill[kind] || 0) + dt;
    bodyLoad(s, st, kind, dt);
    flow(s, st, kind, lapse, dt);
    hazards(s, ctx, st, { ...act, kind }, dt);
  },
  view(s) {
    const st = stateOf(s);

    return {
      doing: st.doing, attention: r3(1 - st.lapse), lapse: r3(st.lapse), why: st.why, standMin: Math.round(st.standMin),
      events: st.events.map((e) => ({ ...e })), skill: Object.fromEntries(Object.entries(st.skill).map(([k, v]) => [k, Math.round(v)])),
    };
  },
};

/** shadow 落完厨房以后清掉。 */
export function takeSides(s) {
  const st = stateOf(s);
  const out = st.sides;
  st.sides = [];

  return out;
}
