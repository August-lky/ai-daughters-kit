// 伤口和愈合（2026-11-10，影子）：切到手、烫到、磕青、手冻裂，会疼，会慢慢好。
//
// 没有随机数（跟身体核心别处一样）：累了、欠觉、困得厉害时做饭和上下楼，「手滑」的量才会攒，攒满出一次事，平常睡够了不会受伤。
// 她自己拿创可贴贴，身上又没有记着的伤，就当她确实有个小口子（她说的算）。
// 愈合看底子：免疫底子好、睡够了好得快；贴了创可贴快一点，也不容易发炎；碘伏清过一次，发炎退一大截。
// 不贴又脏（好几天没洗澡）容易发炎，发炎了好得慢，也更疼。

import { bump, clamp01, r1, r3, ramp } from './util.js';

const HEAL_PER_DAY = 0.07;
const MAX_WOUNDS = 6;
const MIN_PER_DAY = 1440;
const COVER_LASTS_MIN = 1440;
// 2026-11-26 老大：嘴里的伤（烫到舌尖）不看身上脏不脏——口腔黏膜好得快（约是皮肤的 2.5 倍）、很少发炎；
// 只有很久没刷牙（skin.mouth 高）才慢慢发炎，嘴里清爽时已经发的炎一天左右退掉。
const MOUTH_HEAL_X = 2.5;
const isMouth = (x) => /舌|嘴|口腔|牙龈/.test(String(x.site || ''));
const SITE = Object.freeze({ cut: '手指', burn: '手背', bruise: '膝盖', chapped: '手' });
const NAME = Object.freeze({ cut: '切口', burn: '烫伤', bruise: '淤青', chapped: '皴裂' });
// 2026-11-21 身体接到她们身上：影子期记的伤（困着下楼磕的淤青、累着做饭的口子）她们没经历过、也不知道，接上时清掉一次（存档里没有 liveReset 的才清），
// 手滑、脚下不稳攒的量也归零。新建的状态带着 liveReset，不清（测试照常）。
const stateOf = (s) => (s.wounds ||= { list: [], kitchen: 0, stairs: 0, coldMin: 0, n: 0, healed: 0, liveReset: true });

function add(w, kind, sev, { covered = false, at = 0, site = '', how = '' } = {}) {
  if (w.list.length >= MAX_WOUNDS) return;

  w.list.push({ kind, site: site || SITE[kind] || '手', sev, at, coverLeft: covered ? COVER_LASTS_MIN : 0, inf: 0, ...(how ? { how: String(how).slice(0, 80) } : {}) });
  w.n += 1;
}

function fromUse(w, name, at, note = '') {
  if (/创可贴/.test(name)) {
    // 2026-11-27：贴在她说的那处（「左手中指」）；没说就贴最疼的那处没贴的口子。原来贴「第一处没贴的」，妹妹给中指贴的贴到了食指上
    const said = String(note || '');
    const cand = w.list.filter((x) => x.coverLeft <= 0 && x.kind !== 'bruise' && !isMouth(x)); // 2026-11-28 嘴里的、淤青贴不了创可贴（原来贴到了舌尖上）
    const open = cand.find((x) => x.site && said.includes(x.site)) || cand.sort((a, b) => b.sev * (1 + b.inf) - a.sev * (1 + a.inf))[0];

    if (open) open.coverLeft = COVER_LASTS_MIN;
    else if (!w.list.some((x) => x.kind !== 'bruise' && !isMouth(x))) add(w, 'cut', 0.12, { covered: true, at });
  } else if (/碘伏/.test(name)) for (const x of w.list) x.inf = Math.max(0, x.inf - 0.5);
}

/** 2026-11-21 手上的事出了岔子（acts.js）：记一处伤，带部位和怎么回事。 */
export function addWound(s, kind, sev, { at = 0, site = '', how = '' } = {}) {
  const w = stateOf(s);

  add(w, kind in SITE ? kind : 'cut', clamp01(Number(sev) || 0.2), { at, site, how });
  bump(s, 'hurt');
}

export const SYSTEM = {
  id: 'wounds',
  name: '伤口',
  stage: '骨架（能算，待校准）',
  init(s) { stateOf(s); },
  onEvent(s, ev, ctx) {
    const w = stateOf(s);

    if (ev.type === 'use') { fromUse(w, String(ev.name ?? ''), ctx.realMs, ev.note);

 return; }

    if (ev.type === 'wound') { add(w, ev.kind in SITE ? ev.kind : 'cut', clamp01(Number(ev.sev) || 0.2), { at: ctx.realMs });

 return; }

    // 2026-11-27：做饭出岔子只走 acts.js（每分钟看手上在切、在炒，11-21 起）。这里原来每做一顿饭再攒一份「手滑」，同一顿饭算了两遍，
    // 两人 6 天各伤了十四五处。
    // 2026-11-30 楼梯磕碰挪到 acts.js（按走神算、有怎么回事、抱着东西更容易）；这里不再另算，免得一层楼算两遍
    if (ev.type === 'stairs' && false) {
      w.stairs += 0.008 * ((Number(ev.up) || 0) + (Number(ev.down) || 0)); // 2026-11-26 0.12→0.03；2026-11-27 老大「受伤频率太高」再降到 0.008（欠觉时一百二十来层一次，姐姐 11-24 一天四块淤青）

      if (w.stairs >= 1) { w.stairs -= 1; add(w, 'bruise', 0.25, { at: ctx.realMs }); bump(s, 'hurt'); }
    }
  },
  step(s, ctx, dt) {
    const w = stateOf(s);

    if (w.liveReset !== true) { w.list = []; w.kitchen = 0; w.stairs = 0; w.pain = 0; w.liveReset = true; }

    w.coldMin = Math.max(0, w.coldMin + ((s.skin?.coldPain ?? 0) > 0.2 ? dt : -0.1 * dt));

    if (w.coldMin >= 90) { w.coldMin = 0; add(w, 'chapped', 0.1, { at: ctx.realMs }); }

    const speed = (0.5 + 0.5 * (s.imm?.reserve ?? 0.85)) * (1 - 0.3 * s.sig.debtF);
    let pain = 0, worst = 0; // 2026-11-20 校准：几处伤按最疼那处 + 其余三成，不线性相加（四处三天老淤青原来就疼 0.43）

    for (const x of w.list) {
      x.coverLeft = Math.max(0, x.coverLeft - dt);

      const mouth = isMouth(x);

      if (mouth) {
        const m = s.skin?.mouth ?? 0;
        x.inf = clamp01(m > 0.6 ? x.inf + ramp(m, 0.6, 1) * dt / (4 * MIN_PER_DAY) : x.inf - dt / MIN_PER_DAY);
      } else if (x.kind !== 'bruise') {
        // 2026-11-28 体检：原来发炎只涨不退（只有碘伏能退），妹妹左手食指口子快长好了还挂着 0.75 的炎。
        // 现在：没贴又脏才涨；贴着或身上干净，按免疫底子两到四天慢慢退
        const dirt = s.skin?.dirt ?? 0;
        const clean = x.coverLeft > 0 || dirt < 0.4;
        const fight = 0.5 + 0.5 * (s.imm?.reserve ?? 0.85);

        x.inf = clamp01(x.inf + (clean ? -fight : ramp(dirt, 0.4, 1)) * dt / (2 * MIN_PER_DAY));
      }

      x.sev -= HEAL_PER_DAY * speed * (mouth ? MOUTH_HEAL_X : 1) * (x.coverLeft > 0 ? 1.3 : 1) * (x.inf > 0.5 ? 0.6 : 1) * (x.kind === 'bruise' ? 1 + 0.6 * Math.min(1, s.care?.salve ?? 0) : 1) * dt / MIN_PER_DAY; // 12-19 抹了活血化瘀药膏淤青好得快
      const hurt = x.sev * (1 + x.inf);
      pain += hurt;
      worst = Math.max(worst, hurt);

      if (x.inf > 0.5) { s.sig.illness = Math.max(s.sig.illness, 0.2);

 if (s.imm) s.imm.infect += 0.0001 * dt; }
    }

    const left = w.list.filter((x) => x.sev > 0.01);
    w.healed += w.list.length - left.length;
    w.list = left;
    w.pain = Math.min(0.5, 0.8 * (worst + 0.3 * (pain - worst)));
    s.sig.pain += w.pain;
  },
  view(s) {
    const w = stateOf(s);

    return {
      pain: r3(w.pain || 0), open: w.list.length, healedTotal: w.healed,
      list: w.list.map((x) => ({ what: NAME[x.kind], site: x.site, sev: r3(x.sev), covered: x.coverLeft > 0, infected: x.inf > 0.5, stage: x.sev > 0.1 ? '还没长好' : '结痂了', at: x.at || 0 /* 2026-11-21 body-felt 认新伤用 */, ...(x.how ? { how: x.how } : {}), days: x.at ? r1((s.t - x.at) / 86_400e3) : 0 })),
    };
  },
};
