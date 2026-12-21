// 用药和护理（2026-11-10，影子）：她们从药箱拿东西用（bathroom.js → 动静 use）之后，身体真的有反应。
//
// 布洛芬：止痛、退烧，三小时退一半。感冒冲剂：退烧和止痛弱一些。蒙脱石散：肠胃闹得快点好。
// 暖水袋：一小时内暖，经期肚子疼减轻。护手霜、身体乳、润唇膏、面霜：不那么痒。
// 2026-12-19 老爹「先帮大姐治疗一下」：大姐崴了脚，药箱里有活血化瘀药膏和冷敷冰袋，原来用了身体没反应。
// 活血化瘀药膏（红花油、跌打、云南白药）：淤青好得快六成、疼轻两成，六小时退一半；冷敷冰袋（冰敷）：疼轻四成，半小时退一半。
// 只认名字里的关键词；别的东西（创可贴、卫生巾、体温计、晕船药）现在没有对应的身体反应，用了也不算错。
// 排在所有会写「疼」的系统后面、激素前面，这样止痛才管得到这一分钟的疼。

import { clamp01, decay, r3 } from './util.js';

const MED_HALF_LIFE = 180;
const HOTPACK_HALF_LIFE = 40;
const LOTION_HALF_LIFE = 120;
const GUT_MED_HALF_LIFE = 240;
const SALVE_HALF_LIFE = 360;
const COLDPACK_HALF_LIFE = 30;

export const ITEMS = Object.freeze([
  { re: /布洛芬|止痛|芬必得|对乙酰/, analgesic: 1, antipyretic: 1 },
  { re: /感冒/, analgesic: 0.4, antipyretic: 0.6 },
  { re: /蒙脱石|肠胃|健胃|益生菌/, gutMed: 1 },
  { re: /暖水袋|热水袋|暖宝/, hotpack: 1 },
  { re: /护手霜|身体乳|润唇|面霜/, lotion: 1 },
  { re: /活血|化瘀|红花油|跌打|云南白药|扭伤药/, salve: 1 },
  { re: /冷敷|冰袋|冰敷/, coldpack: 1 },
]);

const careOf = (s) => (s.care ||= { analgesic: 0, antipyretic: 0, gutMed: 0, hotpack: 0, lotion: 0, salve: 0, coldpack: 0 });
const CARE_KEYS = Object.freeze(['analgesic', 'antipyretic', 'gutMed', 'hotpack', 'lotion', 'salve', 'coldpack']);

/** 12-19 有淤青（崴了、磕青了）时药膏、冷敷压的那截疼：返回乘数。 */
const bruiseRelief = (s, c) => ((s.wounds?.list ?? []).some((x) => x.kind === "bruise") ? (1 - 0.2 * clamp01(c.salve)) * (1 - 0.4 * clamp01(c.coldpack)) : 1);

export const SYSTEM = {
  id: 'care',
  name: '用药护理',
  stage: '骨架（能算，待校准）',
  init(s) { careOf(s); },
  onEvent(s, ev) {
    if (ev.type !== 'use') return;

    const hit = ITEMS.find((x) => x.re.test(String(ev.name ?? '')));

    if (!hit) return;

    const c = careOf(s);

    for (const k of CARE_KEYS) if (hit[k]) c[k] = Math.max(c[k] || 0, hit[k]);
  },
  step(s, ctx, dt) {
    const c = careOf(s);
    c.analgesic = decay(c.analgesic, dt, MED_HALF_LIFE);
    c.antipyretic = decay(c.antipyretic, dt, MED_HALF_LIFE);
    c.gutMed = decay(c.gutMed, dt, GUT_MED_HALF_LIFE);
    c.hotpack = decay(c.hotpack, dt, HOTPACK_HALF_LIFE);
    c.lotion = decay(c.lotion, dt, LOTION_HALF_LIFE);
    c.salve = decay(c.salve || 0, dt, SALVE_HALF_LIFE);
    c.coldpack = decay(c.coldpack || 0, dt, COLDPACK_HALF_LIFE);

    s.sig.pain = Math.max(0, (s.sig.pain - 0.5 * c.hotpack * (s.cyc?.cramps ?? 0)) * (1 - 0.7 * clamp01(c.analgesic)));
    s.sig.pain *= bruiseRelief(s, c); // 12-19 淤青、崴了才管

    s.sig.pain *= 1 - 0.3 * clamp01(s.h?.endorphin ?? 0); // 2026-11-21 内啡肽：身体自己止一点疼

    if (s.imm) {
      s.imm.fever *= 1 - 0.7 * clamp01(c.antipyretic);

      if (c.gutMed > 0.05) s.imm.gut = decay(s.imm.gut, dt, 300 / (1 + c.gutMed));
    }

    if (s.skin && c.hotpack > 0.05) s.skin.warm = Math.max(s.skin.warm, 0.6 * c.hotpack);
  },
  view(s) {
    const c = careOf(s);

    return { analgesic: r3(c.analgesic), antipyretic: r3(c.antipyretic), gutMed: r3(c.gutMed), hotpack: r3(c.hotpack), lotion: r3(c.lotion), salve: r3(c.salve || 0), coldpack: r3(c.coldpack || 0) };
  },
};
