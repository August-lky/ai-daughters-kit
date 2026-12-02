// 五感 → 感受 → 激素（2026-11-06 老大批，影子）：纯函数这一半。读写文件、接线在 senses-shadow.js。
//
// 起因：看视频、听歌、闻到、尝到、被碰，要能带动对应的激素，而且一次次练出她们自己的感觉、情感和认知。
//
// 硬原则（灵魂系统老大 11-03 定的；11-06 老大补充：感受是她们自己的，看见小猫也可能觉得厌恶、害怕、烦）：
// **代码不替她们定感情，也不预设任何东西的好恶。** 每一感分两层，外加一层练出来的：
//   1. 先天的一小层（innate）：只认刺激本身的物理性质——突然、响、亮、快、浓、冷热、压得重不重、新不新 / 熟不熟。
//      **不认「这是什么东西」**：没有「小猫 → 可爱」「花香 → 舒服」「甜 → 想吃」「笑声 → 开心」这类写死的好恶。
//      L0 只有这几样：startle 一惊（突然、太冲）、arouse 被带起来（快、响、浓、辣）、comfort 身上舒服（温热、轻压，只按冷热和力度）、
//      avoid 身体上的躲（烫、冰、疼这类物理伤害，不是讨厌）、familiar 熟悉（见得多）、curious 新东西多看一眼（新不新）。量都很小，参数在 INNATE。
//   2. 她自己的评价（appraisal，主层）：正是负，**全由她自己的话定**，程序不判断内容。负面跟正面一样完整：
//      正面：暖（可爱、心化了）、开心好笑、被触动、平静和美、兴奋带劲、香好吃、好奇；
//      负面：厌恶（恶心、嫌弃、受不了）、害怕（惊、怕、躲）、烦（吵、腻、不想看）、难过、被冒犯。
//      各走各的激素路：厌恶、害怕走皮质醇、肾上腺素那一路，烦走皮质醇 + 去甲，被冒犯走皮质醇 + 肾上腺素 + 委屈，负面的一律不升催产素。
//      词表不另起一套：先过心情插件那七种情绪（mood.js 的 parseMoodLine：「有点 / 很」、「不 / 没」否定都照它），
//      再补感官专属说法（FEEL_WORDS）。心情词里「烦、生气、委屈」这几个分别归到烦、被冒犯（REROUTE），不混进难过。
//   3. 练出来的一层（learned）：她对这一类东西的喜好（见下面训练）。喜欢的会自己有点想凑近（多巴胺一点），
//      嫌惯了的会自己有点想躲（皮质醇一点）——这是她一次次的评价攒出来的，不是程序给的。
//   她没表态、也还没练出喜好的时候，只有先天那一小层。
//
// 训练（两个方向都要，不锁死）：
//   - 越熟越淡：同一个刺激反复来，反应变弱。短的照 hormones.js 的 habit（×0.7^最近次数，最低 0.25，90 分钟回一半）；
//     长的按具体对象算「见过多少回」（7 天回一半），只让先天那层变淡、并多一点「熟悉」。
//   - 喜好 p：每个对象一个，范围 -1～+1，**上下限对称**，起点 0（没有偏向）。
//     她每次的评价是正的就往 + 走，负的、或者跟不好的事连在一起就往 - 走；越靠边走得越慢，往回走的那一下反而快（能慢慢翻过来）。
//     下一次同类刺激：正面的感受 × 2^p、负面的感受 × 2^-p（p = +1 时正面加倍、负面减半；p = -1 反过来），
//     再加上练出来的那一层（p > 0 想凑近、p < 0 想躲，× |p|）。
//
// 激素：两份影子都动——
//   - 身体核心（src/physio/）的 13 种激素：imp 的六个通道（bond → 催产素、reward → 多巴胺、acute → 肾上腺素、
//     calm → 血清素、arouse → 去甲肾上腺素、distress → 皮质醇），见 FEEL_PHYSIO / INNATE_PHYSIO / LEARNED_PHYSIO；
//   - lv2（hormones-lv2.js）：sense-* 通路，每一笔带原因记录（哪一感、什么刺激、她说了什么、先天 / 评价 / 练出来的各多少、喜好、熟了）。
// 碰的先天那层，身体核心的皮肤已经按 TOUCHES 算了压觉和暖，这里不再往身体核心重复加，只记原因、只进 lv2。
//
// 纯函数：不读写文件、不碰网络、不调模型、没有随机数。

import { parseMoodLine } from './mood.js';
import { TOUCHES } from './physio/params.js';

const DAY = 86_400e3;
const HOUR = 3600e3;

const clamp = (x, lo, hi) => Math.min(hi, Math.max(lo, Number.isFinite(+x) ? +x : lo));
const clamp01 = (x) => clamp(x, 0, 1);
const r3 = (x) => Math.round(x * 1000) / 1000;

export const SENSES = Object.freeze(['see', 'hear', 'smell', 'taste', 'touch']);
export const SENSE_CN = Object.freeze({ see: '看', hear: '听', smell: '闻', taste: '尝', touch: '碰' });

// ── 参数（起点、待校准：11-14 拿一周影子数据跟老大一起看）────────────────────────────
export const SENSES_PARAMS = Object.freeze({
  note: '起点、待校准：第一版猜的数，不是量出来的',
  // 各感官第 2 层的总分量（闻一般没那么上心）
  gain: { see: 1, hear: 1, smell: 0.8, taste: 1, touch: 1 },
  // 短的「熟了」：照 hormones.js DEFAULTS.habit
  habit: { decay: 0.7, floor: 0.25, halfLifeMin: 90 },
  // 长的「见过多少回」：按具体对象，7 天回一半；只作用在先天那层，最低剩 0.5；熟悉最多 0.15
  familiar: { decay: 0.9, floor: 0.5, halfLifeDays: 7, calmMax: 0.15 },
  // 喜好 p：-1～+1，对称；rate 一步多大；learned = 练出来的想凑近 / 想躲在 |p| = 1 时多大
  liking: { bound: 1, rate: 0.08, minSignal: 0.1, learned: 0.15, badContextStress: 0.6, badContextShift: -0.2 },
  // 有分量的感官经历才写进经历流（L1）：第 2 层最强的那一样（乘过喜好）≥ 这个，或者她特意想讲 / 分享了
  experience: { minFeel: 0.5 },
  // 每个对象 key 最多几个
  maxKeys: 5,
});

/**
 * 第 2 层的几类感受：from = 心情插件的哪种情绪归到这一类；valence = 这一次给喜好的方向和分量。
 */
export const FEELS = Object.freeze({
  warm: { cn: '暖、亲近', from: ['sweet'], valence: 1 },
  fun: { cn: '开心、好笑', from: ['happy'], valence: 0.8 },
  moved: { cn: '被触动', from: ['heartache'], valence: 0.6 },
  calm: { cn: '平静、美', from: ['calm'], valence: 0.7 },
  hype: { cn: '兴奋、带劲', from: [], valence: 0.7 },
  tasty: { cn: '香、好吃', from: [], valence: 1 },
  curious: { cn: '好奇', from: [], valence: 0.3 },
  yuck: { cn: '厌恶、受不了', from: [], valence: -1 },
  scared: { cn: '害怕', from: ['worry'], valence: -0.8 },
  annoyed: { cn: '烦', from: [], valence: -0.7 },
  sad: { cn: '难过', from: ['sad'], valence: -0.5 },
  offended: { cn: '被冒犯', from: [], valence: -0.8 },
});
export const FEEL_KEYS = Object.freeze(Object.keys(FEELS));
export const isNegativeFeel = (k) => (FEELS[k]?.valence || 0) < 0;

/** 感官专属的补充说法（在心情词之外）。只看她自己写的话。 */
export const FEEL_WORDS = Object.freeze({
  warm: ['可爱', '好萌', '萌死', '心化', '化了', '软乎乎', '软软的', '毛茸茸', '想rua', '想摸', '好乖', '暖心', '温柔', '贴贴', '好暖', '暖暖的'],
  fun: ['好笑', '笑死', '笑疯', '哈哈', '绷不住', '乐死', '好逗', '逗死', '好玩', '笑出声', '笑喷', 'ww'],
  moved: ['感动', '泪目', '哭了', '看哭', '破防', '眼眶', '鼻子一酸', '鼻酸', '动容', '戳中', '戳到', '愣神', '心里一跳'],
  calm: ['好美', '真美', '漂亮', '壮观', '治愈', '宁静', '安静', '静下来', '舒缓', '好看'],
  hype: ['燃', '带感', '上头', '好听', '炸裂', '洗脑', '鸡皮疙瘩', '热血', '激动', '带劲', '爽', '过瘾'],
  tasty: ['好吃', '好香', '真香', '香喷喷', '馋', '下饭', '入味', '好喝', '回甘', '鲜得', '香得'],
  curious: ['好奇', '想知道', '想查', '想搞懂', '原来', '居然', '竟然', '没想到', '涨知识', '想听听', '想看看'],
  yuck: ['恶心', '嫌弃', '受不了', '讨厌', '难吃', '齁', '太腻', '好腻', '腻得', '臭', '刺鼻', '呛', '反胃', '难闻', '膈应', '倒胃口', '冲鼻', '难喝', '辣眼睛'],
  scared: ['吓', '恐怖', '瘆人', '毛骨悚然', '可怕', '惊悚', '一激灵', '躲', '不敢看', '发毛', '心慌'],
  annoyed: ['烦躁', '烦', '吵', '聒噪', '腻了', '看腻', '听腻', '不想看', '不想听', '不想碰', '闹心', '啰嗦', '刷屏', '无聊死'],
  sad: ['可惜', '遗憾', '唏嘘', '心里堵', '沉重', '惋惜'],
  offended: ['被冒犯', '冒犯', '不尊重', '太过分', '凭什么', '说教', '居高临下', '嘲笑', '讽刺', '生气', '憋屈', '委屈', '气人', '看不起', '被看扁'],
});
// 心情词里也有、但该归别的类的：过心情插件之前先抹掉，只由上面的感官说法来算（「烦」是烦，不是难过；「生气、委屈」是被冒犯）
const REROUTE = ['烦躁', '烦', '生气', '憋屈', '委屈'];
// 正面的话被否定：「不好吃 / 不好听 / 不好玩」算一点负面；「不可爱 / 不吓人」不算（没说喜欢也没说讨厌）
const NEG_FLIP = { tasty: 'yuck', hype: 'annoyed', fun: 'annoyed' };

// 修饰和否定：跟 mood.js 的 parseMoodLine 同一套
const MODIFIER_WEAK = /(有点|有些|一点|稍微|略微|略|微微|淡淡|还有点|多少有点)$/;
const MODIFIER_STRONG = /(很|特别|非常|超级|超|极其|[极太好]|真的很|满满|十分|格外|真)$/;
const NEGATION = /(不|没有|没|并不|不太|不怎么)$/;

/** 每类感受 → 身体核心的 imp 通道（感受强度 1 时）。负面的一律不升催产素。 */
export const FEEL_PHYSIO = Object.freeze({
  warm: { bond: 0.3, reward: 0.08 },
  fun: { reward: 0.25 },
  moved: { bond: 0.2, reward: 0.08, distress: 0.08 },
  calm: { calm: 0.3 },
  hype: { arouse: 0.3, reward: 0.12 },
  tasty: { reward: 0.2 },
  curious: { reward: 0.08, arouse: 0.05 },
  yuck: { distress: 0.2, acute: 0.12 },
  scared: { acute: 0.35, distress: 0.25, arouse: 0.1 },
  annoyed: { distress: 0.15, arouse: 0.12 },
  sad: { distress: 0.25 },
  offended: { distress: 0.22, acute: 0.1, arouse: 0.12 },
});

/** 先天 L0 → 身体核心的 imp 通道（L0 强度 1 时；实际 L0 都很小）。只有物理性质，没有好恶。 */
export const INNATE_PHYSIO = Object.freeze({
  startle: { acute: 0.4, arouse: 0.15 },
  arouse: { arouse: 0.35 },
  comfort: { calm: 0.2 },
  avoid: { distress: 0.15, acute: 0.1 },
  familiar: { calm: 0.15 },
  curious: { arouse: 0.06, reward: 0.05 },
});

/** 练出来的那一层 → 身体核心（|p| = 1 时再乘 liking.learned）。 */
export const LEARNED_PHYSIO = Object.freeze({
  approach: { reward: 1 },
  avoid: { distress: 0.8, acute: 0.3 },
});
export const IMP_KEYS = Object.freeze(['bond', 'reward', 'acute', 'calm', 'arouse', 'distress']);

/** lv2 的通路名：她的评价 sense-<感受>，先天 sense-0-<L0>，练出来的 sense-L-<方向>（effects 在 hormones-lv2.js 的 PATHWAYS 里）。 */
export const lv2PathOf = (k, layer) => (layer === 'innate' ? `sense-0-${k}` : (layer === 'learned' ? `sense-L-${k}` : `sense-${k}`));

// ── 第 2 层：她自己的话 → 几类感受 ──────────────────────────────────────────────

function scanOwnWords(s, out, hits) {
  for (const [k, words] of Object.entries(FEEL_WORDS)) {
    for (const w of words) {
      let from = 0;

      for (;;) {
        const i = s.indexOf(w, from);

        if (i === -1) break;

        from = i + w.length;

        // 长词已经算过的那一截不再算短词（「烦躁」里的「烦」）
        if (words.some((o) => o !== w && o.length > w.length && o.includes(w) && s.slice(Math.max(0, i - o.length), i + o.length).includes(o))) continue;

        const before = s.slice(Math.max(0, i - 4), i);

        if (NEGATION.test(before)) {
          const flip = NEG_FLIP[k];

          if (flip) { out[flip] = (out[flip] || 0) + 0.4; hits.push(`不${w}`); }

          continue;
        }

        const lead = before.replace(NEGATION, '');
        const amount = MODIFIER_WEAK.test(lead) ? 0.25 : (MODIFIER_STRONG.test(lead) ? 1 : 0.5);
        out[k] = (out[k] || 0) + amount;
        hits.push(w);
        break; // 同一个词一句里只算一次
      }
    }
  }
}

/**
 * 她自己的一段话 → { feel: {warm: 0～1, yuck: 0～1, …}, words: [认出的词], valence: -1～1 }。
 * 先过心情插件的七种情绪（parseMoodLine：12 分算满；「烦、生气、委屈」先抹掉，交给感官说法），再补感官专属说法。认不出就是空的。
 * sense 是尝 / 闻时，单说「甜」算描述味道，不算心里甜。
 */
export function appraiseWords(text, { sense } = {}) {
  const raw = String(text ?? '').replaceAll(/\s+/g, ' ').trim();
  const acc = {};
  const words = [];

  if (!raw) return { feel: {}, words, valence: 0 };

  for (const sentence0 of raw.split(/[。！？!?\n；;…]+/)) {
    const sentence = sentence0.replaceAll(/因为|由于/g, '，').trim();

    if (!sentence) continue;

    let forMood = sentence;

    for (const w of REROUTE) forMood = forMood.replaceAll(w, '，');

    // 尝、闻的时候「甜」是在说味道，不是心里甜（「甜蜜」还算）
    if (sense === 'taste' || sense === 'smell') forMood = forMood.replaceAll(/甜(?!蜜)/g, '，');

    const m = parseMoodLine(forMood);

    for (const [dim, v] of Object.entries(m?.dims || {})) {
      const k = FEEL_KEYS.find((f) => FEELS[f].from.includes(dim));

      if (k && v > 0) acc[k] = (acc[k] || 0) + v / 12;
    }

    for (const w of m?.matched || []) words.push(w);

    scanOwnWords(sentence.toLowerCase(), acc, words);
  }

  const feel = {};

  for (const [k, v] of Object.entries(acc)) if (v > 0.01) feel[k] = r3(clamp01(v));

  return { feel, words: [...new Set(words)].slice(0, 8), valence: valenceOf(feel) };
}

/** 这一次感受的好坏：Σ 强度 × 那一类的 valence，夹到 -1～1。 */
export function valenceOf(feel = {}) {
  let v = 0;

  for (const [k, s] of Object.entries(feel)) v += (FEELS[k]?.valence || 0) * s;

  return r3(clamp(v, -1, 1));
}

/** 把几份感受并起来（同一类取大的再加一点：两处都说了比一处说得重一点）。 */
export function mergeFeel(...list) {
  const out = {};

  for (const f of list) {
    for (const [k, v] of Object.entries(f || {})) {
      if (!(v > 0)) continue;

      out[k] = out[k] ? r3(clamp01(Math.max(out[k], v) + 0.25 * Math.min(out[k], v))) : r3(clamp01(v));
    }
  }

  return out;
}

// ── 第 1 层：先天的一小层（只认物理性质）──────────────────────────────────────

/** 先天的 L0 都很小：这里的数是「刺激强度 1 时」的。 */
export const INNATE = Object.freeze({
  see: { curious: 0.15 }, // 新东西多看一眼（新不新；刷到新东西的好奇另有 lv2 的 novelty 通路，这里只进身体核心）
  // 闻：只看有多浓（felt 0～10）——浓了被带起来，太冲一惊；不看是什么味
  smell: { arouse: 0.025, startleFrom: 7, startle: 0.04 },
  // 尝：只看多重（强度）、辣和麻（化学上的热和刺）、冷热；不看甜苦
  taste: { arouse: 0.02, spicy: 0.02, numb: 0.02, warmFrom: 40, warmTo: 70, warm: 0.06, scaldPer10: 0.08, coldBelow: 10, cold: 0.05 },
  // 碰：TOUCHES 里只用 press（压得重不重）和 warm（暖不暖）；不看是抱还是戳。睡着时突然被碰一惊
  touch: { comfort: 0.25, heavyFrom: 0.5, heavy: 0.1, asleepStartle: 0.15 },
  // 听歌：快、响、意外的音（突然）、紧张攒起来；重复 = 熟悉。不看「好不好听」
  music: { tempoLow: 80, tempoHigh: 170, arouse: 0.35, surprise: 0.03, tension: 0.02, familiar: 0.15 },
  // 听人说话（QQ 语音）：只看响不响、快不快、激不激动；不看是笑还是哭
  voice: { loudDb: 15, loud: 0.05, excited: 0.08 },
  // 周围的声音（海浪、雷这些）：只看响不响，够响才算（打雷、近处的汽笛）；不看是什么声音
  ambient: { feltMin: 2, arouse: 0.2 }, // 2026-11-20 校准：5 只有屋外的汽笛够得着，雨永远进不来；只认新响起来的，所以降到 2
});

/** 周围新响起来的一声：越响越提神。 */
export function innateAmbient(sound) {
  const V = INNATE.ambient;

  return Number(sound?.felt) >= V.feltMin ? { arouse: r3((V.arouse * Number(sound.felt)) / 10) } : {};
}

/** 看：只有新东西多看一眼。 */
export function innateSee() {
  return { ...INNATE.see };
}

/** 听歌：auditory.js 的 features → L0（arouse 快和响 / startle 意外的音 / familiar 重复）。返回 { innate, why }。 */
export function innateMusic(features) {
  const f = features && typeof features === 'object' ? features : {};
  const M = INNATE.music;
  const tempo = Number(f.rhythm?.tempo) || 0;
  const loud = clamp01(Number(f.dynamics?.loudRange) || 0);
  const tempoF = clamp01((tempo - M.tempoLow) / (M.tempoHigh - M.tempoLow));
  const builds = (Array.isArray(f.tension?.builds) ? f.tension.builds : []).filter((b) => Number(b?.peak) >= 0.6).length;
  const arouse = M.arouse * clamp01(0.65 * tempoF + 0.35 * loud) + Math.min(0.1, M.tension * builds);
  const surprised = (Array.isArray(f.expectation?.peaks) ? f.expectation.peaks : []).filter((p) => Number(p?.surprisal) >= 8).length;
  const startle = Math.min(0.12, M.surprise * surprised);
  const rep = f.repetition || {};
  const familiar = M.familiar * clamp01((rep.hookCandidate ? 0.5 : 0) + 2 * (Number(rep.coverage) || 0));
  const innate = {};

  if (arouse > 0.005) innate.arouse = r3(arouse);
  if (startle > 0.005) innate.startle = r3(startle);
  if (familiar > 0.005) innate.familiar = r3(familiar);

  return { innate, why: { tempo, loud: r3(loud), builds, surprised, hook: Boolean(rep.hookCandidate) } };
}

/** 听人说话（QQ 语音的音轨分析）：响、快、激动。 */
export function innateVoice(row) {
  const V = INNATE.voice;
  const s = `${(row?.facts || []).join(' ')} ${row?.color || ''}`;
  const innate = {};
  let arouse = 0;

  if (Number(row?.features?.loud?.rangeDb) >= V.loudDb) arouse += V.loud;
  if (/激动|喊|很快|偏快/.test(s)) arouse += V.excited;
  if (arouse > 0) innate.arouse = r3(arouse);

  return innate;
}

/** 闻：新闻到的味道（onset）只看多浓。返回 { innate, odors: [{odor, felt}] }。 */
export function innateSmell(row) {
  const S = INNATE.smell;
  const on = new Set(Array.isArray(row?.onset) ? row.onset : []);
  const odors = (Array.isArray(row?.smells) ? row.smells : []).filter((s) => s && on.has(s.odor)).map((s) => ({ odor: String(s.odor), felt: clamp(Number(s.felt) || 0, 0, 10) }));
  const max = Math.max(0, ...odors.map((o) => o.felt));
  const innate = {};

  if (max > 0) innate.arouse = r3(Math.min(0.25, S.arouse * max));
  if (max >= S.startleFrom) innate.startle = r3(S.startle * (max - S.startleFrom + 1));

  return { innate, odors };
}

/** 尝：多重、辣麻、冷热（tongue.js 的「尝过」那一行）。 */
export function innateTaste(row) {
  const t = row?.taste || {};
  const T = INNATE.taste;
  const strength = Number.isFinite(Number(row?.intensity)) ? Number(row.intensity) : Math.max(0, ...Object.values(t).map(Number).filter(Number.isFinite));
  const innate = {};
  let arouse = T.arouse * clamp(strength, 0, 10);
  const spicy = clamp(Number(t.spicy) || 0, 0, 10);

  arouse += T.numb * clamp(Number(t.numb) || 0, 0, 10);

  if (spicy > 2) innate.startle = r3(T.spicy * (spicy - 2));
  if (arouse > 0.005) innate.arouse = r3(Math.min(0.25, arouse));

  const temp = Number(row?.tempC);

  if (Number.isFinite(temp)) {
    if (temp >= T.warmFrom && temp <= T.warmTo) innate.comfort = T.warm; // 温热的下肚：身上舒服一点（只按温度）
    else if (temp > T.warmTo) { innate.avoid = r3(Math.min(0.2, T.scaldPer10 * (temp - T.warmTo) / 10)); innate.startle = r3((innate.startle || 0) + 0.05); } // 烫
    else if (temp < T.coldBelow) innate.startle = r3((innate.startle || 0) + T.cold); // 冰
  }

  return innate;
}

/** 碰：只用 TOUCHES 的 press（压得重不重）和 warm（暖不暖）；睡着时突然被碰一惊；没感觉到的打折。 */
export function innateTouch(row) {
  const T = INNATE.touch;
  const k = TOUCHES[String(row?.kind || 'other')] || TOUCHES.other;
  const felt = row?.asleep ? (row.felt === false ? 0.2 : 0.5) : 1;
  const innate = {};
  const comfort = T.comfort * k.warm * felt;

  if (comfort > 0.005) innate.comfort = r3(comfort);
  if (k.press >= T.heavyFrom) innate.arouse = r3(T.heavy * k.press * felt);
  if (row?.asleep && row.felt !== false) innate.startle = r3(T.asleepStartle * k.press);

  return innate;
}

// ── 训练：熟了、见过多少回、喜好 ─────────────────────────────────────────────

/** 一个计数按半衰期衰减到 now。c = { n, t }。 */
export function decayCount(c, now, halfLifeMs) {
  if (!c || !(c.n > 0)) return 0;

  const dt = Math.max(0, now - (Number(c.t) || now));

  return c.n * 2 ** (-dt / halfLifeMs);
}

/** 短的「熟了」（照 hormones.js 的 habit）：返回这一次的倍数（几个 key 取平均），并把计数 +1。改 hab。 */
export function habitStep(hab, keys, now, P = SENSES_PARAMS) {
  const H = P.habit;
  const hl = H.halfLifeMin * 60e3;
  let sum = 0;

  for (const k of keys) {
    const n = decayCount(hab[k], now, hl);
    sum += Math.max(H.floor, H.decay ** n);
    hab[k] = { n: r3(n + 1), t: now };
  }

  return keys.length > 0 ? r3(sum / keys.length) : 1;
}

/** 长的「见过多少回」：返回 { mult（先天那层乘它）, familiar（多出来的熟悉）}，计数 +1。改 fam。 */
export function familiarStep(fam, keys, now, P = SENSES_PARAMS) {
  const F = P.familiar;
  const hl = F.halfLifeDays * DAY;
  let mult = 0;
  let seen = 0;

  for (const k of keys) {
    const n = decayCount(fam[k], now, hl);
    mult += Math.max(F.floor, F.decay ** n);
    seen += 1 - F.decay ** n;
    fam[k] = { n: r3(n + 1), t: now };
  }

  if (keys.length === 0) return { mult: 1, familiar: 0 };

  return { mult: r3(mult / keys.length), familiar: r3(F.calmMax * seen / keys.length) };
}

/** 这几个 key 现在的喜好 p（平均，-1～+1；没见过的算 0）。likes: Map/obj key → p。 */
export function prefOf(likes, keys) {
  const get = (k) => (likes instanceof Map ? likes.get(k) : likes?.[k]);

  if (keys.length === 0) return 0;

  let s = 0;

  for (const k of keys) s += Number.isFinite(get(k)) ? get(k) : 0;

  return r3(s / keys.length);
}

/** 喜好 p → 第 2 层正面感受的倍数（负面的用它的倒数）：2^p，p = 0 是 1。 */
export const prefMult = (p) => r3(2 ** clamp(p, -1, 1));

/**
 * 喜好 p 往哪走：signal（-1～1）→ 新的 p。上下限对称（±bound）。
 * 往外走越靠边越慢（× (1 − p·方向)），往回走反而快一点——以前嫌、后来喜欢了，能慢慢翻过来，不锁死。
 */
export function nextPref(p, signal, P = SENSES_PARAMS) {
  const L = P.liking;
  const cur = clamp(Number.isFinite(p) ? p : 0, -L.bound, L.bound);
  const d = L.rate * clamp(signal, -1, 1);
  const room = 1 - Math.sign(d) * cur / L.bound;

  return r3(clamp(cur + d * room, -L.bound, L.bound));
}

/** 这一次给喜好的信号：评价的好坏 + 「喜欢」标记 / 分享 / 划走 + 当时是不是正难受（跟不好的事连在一起）。 */
export function likingSignal({ feel = {}, liked = null, action = '', context = {} } = {}, P = SENSES_PARAMS) {
  let s = valenceOf(feel);
  const why = [];

  if (liked === true) { s += 0.4; why.push('标了喜欢'); }
  else if (liked === false) { s -= 0.2; why.push('没标喜欢'); }

  if (action === 'share') { s += 0.3; why.push('分享了'); }
  else if (action === 'skip') { s -= 0.15; why.push('划走了'); }

  if (Number(context.stress) >= P.liking.badContextStress) { s += P.liking.badContextShift; why.push('当时正难受'); }

  if (Number(context.pain) >= 0.3) { s += P.liking.badContextShift; why.push('当时身上疼'); }

  return { signal: r3(clamp(s, -1, 1)), why };
}

// ── 合起来：一次感官刺激 → 三层 → 激素 ─────────────────────────────────────────

/**
 * 一次感官刺激的完整反应（纯函数；hab / fam 会被改：计一次数）。
 * stim = { sense, keys: [对象 key], innate: {L0}, said: '她说的话', feel?: 直接给的感受（已经认过词的）, liked?, action?, tell?, at }
 * likes：喜好 p 表；context：{ stress, pain }（当时的状态，给「跟不好的事连在一起」用）。
 * 返回 { innate（乘过熟了）, feel（乘过喜好和熟了）, learned, raw: { innate, feel }, pref, liking（= 2^p）, habit, familiar, physio,
 *        lv2: [{path, layer, k, amount}], signal（给喜好的）, words, total, weighty（够不够写进经历流）}
 */
export function respond(stim, { likes = {}, hab = {}, fam = {}, context = {}, P = SENSES_PARAMS } = {}) {
  const sense = SENSES.includes(stim?.sense) ? stim.sense : 'see';
  const now = Number(stim?.at) || 0;
  const keys = [...new Set((stim?.keys || []).filter(Boolean))].slice(0, P.maxKeys);
  const ap = stim?.said ? appraiseWords(stim.said, { sense }) : { feel: {}, words: [] };
  const rawFeel = mergeFeel(ap.feel, stim?.feel);
  const rawInnate = { ...stim?.innate };
  const habit = habitStep(hab, keys.length > 0 ? keys : [`${sense}·?`], now, P);
  const famR = familiarStep(fam, keys, now, P);
  const pref = prefOf(likes, keys);
  const liking = prefMult(pref);
  const gain = P.gain[sense] ?? 1;
  const innate = {};

  for (const [k, v] of Object.entries(rawInnate)) {
    const m = k === 'familiar' ? 1 : famR.mult;
    const x = v * m * habit;

    if (x > 0.001) innate[k] = r3(x);
  }

  if (famR.familiar > 0.001) innate.familiar = r3((innate.familiar || 0) + famR.familiar * habit);

  const feel = {};

  for (const [k, v] of Object.entries(rawFeel)) {
    const x = v * gain * habit * (isNegativeFeel(k) ? 1 / liking : liking);

    if (x > 0.001) feel[k] = r3(x);
  }

  // 练出来的那一层：她自己一次次的评价攒出来的偏向
  const learned = {};
  const lAmt = r3(P.liking.learned * Math.abs(pref) * habit);

  if (lAmt > 0.001) learned[pref > 0 ? 'approach' : 'avoid'] = lAmt;

  const physio = Object.fromEntries(IMP_KEYS.map((k) => [k, 0]));
  const add = (tbl, k, s) => { for (const [ch, a] of Object.entries(tbl[k] || {})) physio[ch] += a * s; };

  // 碰的先天那层：身体核心的皮肤已经按 TOUCHES 算过压觉和暖了，这里不重复
  if (sense !== 'touch') for (const [k, s] of Object.entries(innate)) add(INNATE_PHYSIO, k, s);

  for (const [k, s] of Object.entries(feel)) add(FEEL_PHYSIO, k, s);

  for (const [k, s] of Object.entries(learned)) add(LEARNED_PHYSIO, k, s);

  for (const k of IMP_KEYS) physio[k] = r3(physio[k]);

  const lv2 = [
    ...Object.entries(innate).filter(([k]) => !(sense === 'see' && k === 'curious')).map(([k, s]) => ({ path: lv2PathOf(k, 'innate'), layer: 'innate', k, amount: s })),
    ...Object.entries(feel).map(([k, s]) => ({ path: lv2PathOf(k), layer: 'feel', k, amount: s })),
    ...Object.entries(learned).map(([k, s]) => ({ path: lv2PathOf(k, 'learned'), layer: 'learned', k, amount: s })),
  ];
  const sig = likingSignal({ feel: rawFeel, liked: stim?.liked ?? null, action: stim?.action || '', context }, P);
  const said = Object.keys(rawFeel).length > 0 || stim?.liked != null || Boolean(stim?.action && stim.action !== 'stay');
  const maxFeel = Math.max(0, ...Object.values(feel));
  const total = r3(Object.values(physio).reduce((a, b) => a + Math.abs(b), 0));

  return {
    sense, keys, innate, feel, learned, raw: { innate: rawInnate, feel: rawFeel }, pref, liking, habit, familiar: famR, physio, lv2,
    signal: said && Math.abs(sig.signal) >= P.liking.minSignal ? sig : null, words: ap.words || [], total,
    weighty: maxFeel >= P.experience.minFeel || Boolean(stim?.tell) || stim?.action === 'share',
  };
}

/** 喜好表按这次的信号更新（改 likes），返回变了的 [{ key, p0, p }]。 */
export function applyLiking(likes, keys, signal, P = SENSES_PARAMS) {
  const out = [];

  if (!signal) return out;

  for (const k of keys) {
    const p0 = Number.isFinite(likes[k]) ? likes[k] : 0;
    const p = nextPref(p0, signal.signal, P);

    if (p !== p0) { likes[k] = p; out.push({ key: k, p0, p }); }
  }

  return out;
}

// ── 人话：原因记录、经历流 ──────────────────────────────────────────────────────

const clip = (s, n) => { const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim();

 return t.length > n ? `${t.slice(0, n)}…` : t; };

export const maskDigits = (s) => String(s ?? '').replaceAll(/\d{5,}/g, (m) => `${m.slice(0, 2)}…`);
export const signed = (p) => `${p > 0 ? '+' : ''}${p}`;

/** 刺激用一句话说：看「…」/ 听「…」/ 闻到海风 / 尝了红烧肉 / 被老大摸头。 */
export function stimText(sense, what) {
  const w = maskDigits(clip(what, 24));

  switch (sense) {
  case 'see': { return `看「${w}」`; }

  case 'hear': { return `听「${w}」`; }

  case 'smell': { return `闻到${w}`; }

  case 'taste': { return `尝了${w}`; }

  default: { return w; }
  }
}

export const INNATE_CN = Object.freeze({ startle: '一惊', arouse: '被带起来', comfort: '身上舒服', avoid: '身体上躲（烫冰疼）', familiar: '熟悉', curious: '新东西多看一眼' });
export const LEARNED_CN = Object.freeze({ approach: '练出来的想凑近', avoid: '练出来的想躲' });

/** 原因记录的一句（lv2 / 日志）：哪一感、什么刺激、她说了什么、先天多少、评价多少、练出来的多少、喜好、熟了。 */
export function causeNote(sense, what, r, said) {
  const parts = [`${SENSE_CN[sense] || sense}：${stimText(sense, what)}`];

  if (r.words.length > 0) parts.push(`她说「${clip(r.words.join('、'), 20)}」`);
  else if (said) parts.push('她没说什么感受');

  const inn = Object.entries(r.innate).map(([k, v]) => `${INNATE_CN[k] || k}${v}`).join(' ');
  const fe = Object.entries(r.feel).map(([k, v]) => `${FEELS[k]?.cn || k}${v}`).join(' ');
  const le = Object.entries(r.learned || {}).map(([k, v]) => `${LEARNED_CN[k] || k}${v}`).join(' ');
  parts.push(`先天 ${inn || '无'}；评价 ${fe || '无'}${le ? `；${le}` : ''}；喜好${signed(r.pref ?? 0)}（×${r.liking}）；熟了×${r.habit}`);

  return maskDigits(parts.join('，'));
}

/** 经历流（L1）里的一句：「看了『…』，觉得可爱」/「看了『…』，觉得嫌弃、不想看」。 */
export function experienceSummary(sense, what, r) {
  const verb = { see: '看了', hear: '听了', smell: '闻到', taste: '吃了', touch: '' }[sense] ?? '';
  const obj = sense === 'see' || sense === 'hear' ? `「${clip(what, 20)}」` : clip(what, 20);
  const top = Object.entries(r.feel).sort((a, b) => b[1] - a[1]).slice(0, 2).map(([k]) => FEELS[k]?.cn || k);
  const said = r.words.length > 0 ? `，觉得${clip(r.words.slice(0, 3).join('、'), 16)}` : (top.length > 0 ? `，觉得${top.join('、')}` : '');

  return maskDigits(clip(`${verb}${obj}${said}`, 80));
}

/** 北京时间的 'YYYY-MM-DD HH:MM'（realMs 已经扣掉时钟偏差）。 */
export function bjMinute(realMs) {
  return new Date(realMs + 8 * HOUR).toISOString().slice(0, 16).replace('T', ' ');
}
