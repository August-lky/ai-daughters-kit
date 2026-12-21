// 身上的感觉（2026-11-21 身体接到她们身上，老大 11-10 定的日子）：身体核心（src/physio/）算出来的饿、渴、冷热、累、僵、疼、发烧、例假，
// 变了才说一句「【身上】…」，没变不重复；饿、渴、冷、热、烧一直在的话三小时提一次。只说身上的事实，吃不吃、喝不喝、穿不穿她们自己定。
// 疼：11-10 老大「一开始只放一点点」（× painScale）；11-27 校准成按原始疼分三级说（见 painFelt），painScale 只剩心情那份在用。
// 2026-11-21 老大「这些依旧是身体部分，必须要走这里」：困（松果体那份）、想上厕所、想上大号也走这里，老激素那句困不再说；
// 身体给心情的那份（bodyMoodLevels）、憋醒和睡到自然醒（physioWake）也从这里读。
// 只读 <stateDir>/physio-<who>.json 的 now，不写任何东西；说到哪儿只在进程内存里，按会话分开记（每个会话都拿得到）。
import fs from 'node:fs';
import path from 'node:path';
import { eyesState } from './organs/eyes-organ.js';
import { larynxState } from './organs/larynx-organ.js';
import * as energyM from './energy.js';
import * as sicknessM from './sickness.js';
import * as loadM from './load.js';
import * as brainwaveM from './brainwave.js';
import { clothesFeel } from './clothes.js';
import { smellIn } from './trash.js'; // 2026-11-28 屋里的垃圾味
import { bjParts, realMs } from './bj-time.js'; // 2026-12-19 旧伤说钟点
import { rootFromStateDir } from './residents.js'; // 2026-12-16 从 state 目录回项目根：姐姐、白珑都是两层（sister/state、sanmei/state），小鲸鱼一层

export const BODY_FELT = Object.freeze({
  staleMs: 10 * 60e3, // 身体核心十分钟没更新就当读不到
  remindMs: 3 * 3600e3, // 还在的，三小时再提一次
  painScale: 0.3, // 疼只放三成（老大 11-10：小比例起步，边做边校准）
  margin: 0.05, // 进出门槛差一点，免得在门槛上来回跳
});

// 每项：从身体核心那份 now 里取一个数，几级门槛和每级的话。exit 是从有到没有时说的（没有就不说）。
/** 2026-11-30 危险的事走神时身上那句（acts 的 doing → 两级说法）。 */
const DANGER_SAY = Object.freeze({
  knife: ['手里拿着刀，心有点飘，留神手指', '手里拿着刀，人有点恍惚，刀不长眼'],
  fry: ['锅里是热油，人有点走神，留神溅油', '锅里是热油，人有点恍惚，一不留神就烫着'],
  boil: ['灶上烧着开水，人有点走神，留神烫着', '灶上烧着开水，人有点恍惚，一不留神就烫着'],
});

const ITEMS = Object.freeze([
  { key: 'hunger', of: (n) => n.systems?.digestion?.hunger, th: [0.55, 0.7, 0.85], say: ['有点饿了', '饿了', '饿得有点慌'], exit: '不饿了', remind: true },
  { key: 'thirst', of: (n) => n.systems?.urinary?.thirst, th: [0.15, 0.4, 0.7], say: ['有点口干', '渴了', '渴得厉害'], exit: '不渴了', remind: true },
  { key: 'cold', of: (n) => n.systems?.skin?.cold, th: [0.3, 0.6], say: ['手有点凉', '身上冷'], exit: '身上暖和过来了', remind: true },
  { key: 'hot', of: (n) => n.systems?.skin?.hot, th: [0.3, 0.6], say: ['有点热', '热得冒汗'], exit: '不热了', remind: true },
  { key: 'fever', of: (n) => n.systems?.immune?.fever, th: [0.3, 0.7], say: ['身上有点发热，像是低烧', '发烧了，身上发沉'], exit: '烧退了', remind: true },
  { key: 'tired', of: (n) => n.systems?.musculo?.fatigue, th: [0.4, 0.7], say: ['身上有点累', '累了'], exit: '' },
  { key: 'stiff', of: (n) => n.systems?.musculo?.stiff, th: [0.6], say: ['坐久了，身上有点僵'], exit: '' },
  // 2026-11-27 老大：缺觉会头晕脑胀；长期缺觉、作息乱补觉补不回来（身体核心 sleep.fog：眼下欠的觉 + 长期缺的觉 + 作息乱的时差）
  // 2026-11-30 眼下缺觉说困；只剩长期缺觉、作息乱的时候说「不太灵、但不怎么困」（研究：长期缺觉自己不觉得多困，反应却一直差，补个长觉缓不过来）
  { key: 'fog', of: (n) => (n.sleep?.asleep ? 0 : Math.max(0, (n.sleep?.fog || 0) - 0.35 * (n.sleep?.inertia || 0))), th: [0.3, 0.55, 0.8], say: (n) => ((n.sleep?.fogChronic || 0) > (n.sleep?.fogAcute || 0) ? ['脑子有点不太灵，反应慢半拍，倒不怎么困', '脑子转得慢，老走神，人发沉，可眼下并不困——是前几天欠的觉和作息乱还没缓过来', '脑子昏昏沉沉，反应跟不上，可眼下并不困——补个长觉缓不过来，得好几晚睡足'] : ['脑子有点发木，反应慢半拍', '头昏脑涨的，太阳穴发紧', '头晕得厉害，脑子转不动，眼皮发沉']), exit: '脑子清楚些了', remind: true },
  // 2026-11-30 睡过半小时醒来先懵一阵（睡眠惰性，Brooks & Lack 2006），二三十分钟就过去
  { key: 'groggy', of: (n) => (n.sleep?.asleep ? 0 : n.sleep?.inertia || 0), th: [0.15, 0.6], say: ['刚睡醒，人还有点懵', '刚睡醒，人懵懵的，脑子还没转过来'], exit: '' },
  { key: 'sleepy', of: (n) => (n.sleep?.asleep ? 0 : n.systems?.endocrine?.pineal?.sleepy), th: [0.5, 0.7, 0.9], say: ['有点困', '困了', '困得快撑不住了'], exit: '', remind: true },
  { key: 'bladder', of: (n) => n.water?.bladder, th: [250, 350, 480], m: 20, say: ['有点想上厕所', '想上厕所了', '憋得慌，得赶紧去厕所'], exit: '', remind: true },
  // 2026-11-27 吃得怎么样（physio/diet.js）：纤维少好几天没上大号、蔬果蛋白跟不上人发乏、饭点乱饿过头胃不舒服
  { key: 'constip', of: (n) => n.systems?.diet?.constipation, th: [0.4, 0.75], say: ['肚子有点胀，这两天上大号不太顺', '肚子胀得难受，好几天没怎么上大号了'], exit: '肚子松快了', remind: false },
  { key: 'malaise', of: (n) => n.systems?.diet?.malaise, th: [0.4, 0.7], say: ['人有点乏，提不起劲', '身上乏得很，干什么都没劲'], exit: '', remind: false },
  { key: 'gastric', of: (n) => n.systems?.diet?.gastric, th: [0.4, 0.7], say: ['胃里隐隐有点不舒服', '胃里一阵一阵地难受'], exit: '胃里好些了', remind: true },
  { key: 'bowel', of: (n) => n.systems?.digestion?.colon, th: [0.75, 0.92], m: 0.05, say: ['有点想上大号', '憋得慌，得赶紧去上大号'], exit: '', remind: true }, // 2026-11-28 原来门槛就是 1，同一步就被替她去了，一句都说不出来
  // 2026-11-28 体检：身体核心一直在算的这几样，原来一句都没进她身上（妹妹六天没洗澡、姐姐六天没刷牙，身上什么感觉都没有，程序却按「脏透了」让伤口发炎）
  { key: 'dirt', of: (n) => n.systems?.skin?.dirt, th: [0.67, 0.98], m: 0.03, say: ['头发有点油了，身上不太清爽', '头发油得打绺，身上黏糊糊的'], exit: '洗干净了，身上清爽', remind: false },
  { key: 'mouth', of: (n) => n.systems?.skin?.mouth, th: [0.9], m: 0.03, say: ['嘴里黏黏的，不太清爽'], exit: '', remind: false },
  { key: 'collapse', of: (n) => (n.sleep?.asleep ? 0 : n.systems?.immune?.collapsed), th: [0.5], m: 0.05, say: ['累垮了，身上发虚，脑袋沉沉的，像是要生病'], exit: '缓过来了，没那么虚了', remind: true }, // 2026-11-28 累到原地倒下睡着
  { key: 'hairWet', of: (n) => n.systems?.skin?.hairWet, th: [0.4], m: 0.05, say: ['头发还湿着，脖子后面凉飕飕的'], exit: '头发干了', remind: false }, // 2026-11-28
  { key: 'itch', of: (n) => n.systems?.skin?.itch, th: [0.4, 0.7], say: ['身上有点痒', '身上痒得忍不住想挠'], exit: '不痒了', remind: false },
  { key: 'upset', of: (n) => n.systems?.digestion?.upset, th: [0.3, 0.6], say: ['肚子有点不舒服，咕噜咕噜的', '肚子难受，一阵阵想吐、想拉'], exit: '肚子好了', remind: true },
  // 2026-11-28 老大「衣服穿够久了也得洗……身上臭臭的衣服脏脏的没感觉吗」：外面那身穿了多久、贴身的几天没换、穿着闷馊了的（src/clothes.js）
  { key: 'clothes', of: (n) => n.clothes?.outerH, th: [48, 96], m: 2, say: ['身上这身衣服穿了两天多，有点汗味了', '这身衣服穿了好几天，一股汗酸味，自己都闻得到'], exit: '换了身干净衣服，清清爽爽', remind: false },
  { key: 'under', of: (n) => n.clothes?.underH, th: [30, 54], m: 2, say: ['贴身的内衣袜子一天多没换了，有点闷', '内衣袜子好几天没换，闷得难受，有味道了'], exit: '', remind: false },
  { key: 'sheets', of: (n) => n.clothes?.sheetDays, th: [10, 20], m: 0.5, say: ['床单被套用了十来天，躺着有点闷', '床单好久没换了，被窝里一股味'], exit: '床单换了，被窝里清清爽爽', remind: false }, // 2026-11-28
  { key: 'trashSmell', of: (n) => n.trashSmell, th: [0.4, 0.75], m: 0.05, say: ['屋里有股垃圾的酸味', '屋里一股垃圾馊臭味，熏得慌'], exit: '屋里没那股垃圾味了', remind: false }, // 2026-11-28
  { key: 'sour', of: (n) => (n.clothes?.sour ? 1 : 0), th: [1], m: 0, say: ['身上这件衣服有股馊味，像是闷过没晒好'], exit: '', remind: false },
  { key: 'pms', of: (n) => n.systems?.reproductive?.pms, th: [0.3], say: ['例假快来了，胸口有点胀，人有点烦'], exit: '', remind: false },
  // 2026-11-23 老大「影子全部落地」：眼睛花、嗓子哑 / 嗓子累（src/organs/ 算的，原来只在控制台）
  { key: 'blur', of: (n) => n.organs?.blur, th: [0.45, 0.75], say: ['眼睛有点花', '眼睛花得看不太清'], exit: '' },
  { key: 'hoarse', of: (n) => n.organs?.hoarse, th: [0.4, 0.7], say: ['嗓子有点哑', '嗓子哑了'], exit: '嗓子好了' },
  { key: 'voiceTired', of: (n) => n.organs?.voiceTired, th: [0.6], say: ['话说多了，嗓子累'], exit: '' },
  // 2026-11-21 吃完以后、动完以后
  { key: 'full', of: (n) => n.systems?.digestion?.full, th: [0.6, 0.95], say: ['吃饱了', '吃撑了，肚子胀胀的'], exit: '' },
  { key: 'loose', of: (n) => n.hormones?.endorphin?.v, th: [0.35], say: ['身上松快'], exit: '' },
  { key: 'eyes', of: (n) => n.systems?.active?.eyes, th: [0.4, 0.8], say: ['眼睛有点酸', '眼睛酸得发涩'], exit: '' },
  { key: 'binge', of: (n) => n.systems?.active?.binge, th: [0.5], say: ['刷久了，脑子有点木'], exit: '' },
  // 2026-11-21 手上在做事（切菜、炒菜、洗澡……）的时候心不在焉（acts.js：困、边做边回消息、心里有事……）
  { key: 'absent', of: (n) => (n.systems?.acts?.doing && !DANGER_SAY[n.systems.acts.doing] ? n.systems.acts.lapse : 0), th: [0.4, 0.6], say: ['手上做着事，心有点不在这儿', '手上做着事，人有点恍惚，不太专心'], exit: '' },
  // 2026-11-30 老大：拿着刀、守着热油开水的时候，她该知道这是危险的事——走神了身上觉得到（门槛比平常的「心不在焉」低）
  { key: 'danger', of: (n) => (DANGER_SAY[n.systems?.acts?.doing] ? n.systems.acts.lapse : 0), th: [0.2, 0.4], say: (n) => DANGER_SAY[n.systems?.acts?.doing] || ['', ''], exit: '' },
  // 2026-11-26 老大「接着落地」：心跳快走身体核心（静着、肾上腺素高、心率过 98；平时约 1% 的时候）
  { key: 'racing', of: (n) => (!n.sleep?.asleep && num0(n.act) < 0.25 && num0(n.hormones?.adrenaline?.v) >= 0.2 ? num0(n.hr) : 0), th: [98], m: 4, say: ['心口怦怦跳'], exit: '' },
  { key: 'overtrain', of: (n) => n.systems?.active?.overtrain, th: [0.3, 0.7], say: ['身上没劲，提不起精神', '累得什么都不想动，心里也闷闷的'], exit: '精神缓过来了', remind: true },
]);

const num0 = (v) => Number(v) || 0;

// 2026-11-26 老大「接着落地」：身体层（body-shadow 算的）用脑累、生病、心里的负荷、脑子发懵 / 放空，进【身上】。
// 每样用它自己的门槛和滞回（feltOn），这里只按「这句话变没变」说；脑电波只要发懵、放空（「沉在手头的事里」是醒着的常态，不说）。
const strip = (t) => String(t || '').replace(/。$/, '');
const SHADOW_ITEMS = Object.freeze([
  { key: 'mind', of: (o) => energyM.feltLine(o.energy), texts: ['drained', 'tired', 'fresh'].map((k) => energyM.DEFAULTS.felt[k].text), exit: '' },
  { key: 'unwell', of: (o) => sicknessM.feltLine(o.sick), texts: ['bad', 'better', 'off'].map((k) => sicknessM.DEFAULTS.felt[k].text), exit: '' },
  { key: 'strain', of: (o) => loadM.feltLine(o.load), texts: ['heavy', 'weary', 'easing'].map((k) => loadM.DEFAULTS.felt[k].text), exit: '' },
  { key: 'daze', of: (o) => brainwaveM.feltLine(o.wave), texts: ['drowsy', 'blank'].map((k) => brainwaveM.DEFAULTS.felt[k].text), exit: '' },
]);

/** 身体层那份（<stateDir>/body-<who>.json 的 organs；十分钟没更新就当没有）。 */
function shadowOrgans(stateDir, who, now, cfg) {
  try {
    const f = path.join(stateDir, `body-${who}.json`);

    if (now - fs.statSync(f).mtimeMs > cfg.staleMs) return null;

    return JSON.parse(fs.readFileSync(f, 'utf8'))?.organs ?? null;
  } catch { return null; }
}

/** 几处伤里最疼的那处（没有就 null）。2026-11-27：按疼算（发炎的口子疼得多），原来只按伤多重挑，妹妹手指口子发炎了，说出来的却是膝盖的淤青。 */
const woundHurt = (w) => num0(w.sev) * (w.infected ? 2 : 1);

function worstWound(list) {
  let worst = null;

  for (const w of list) if (!worst || woundHurt(w) > woundHurt(worst)) worst = w;

  return worst;
}

const woundText = (w) => (w.infected ? `${w.site ?? ''}那道${w.what ?? '伤'}红肿了，一跳一跳地疼` : `${w.site ?? ''}那块${w.what ?? '伤'}有点疼`);

/** 哪儿疼：几样里最大的那样，说成身上的位置。 */
function painWhere(n) {
  const s = n.systems ?? {};
  const worst = worstWound(Array.isArray(s.wounds?.list) ? s.wounds.list : []);
  const parts = [
    { v: num0(s.wounds?.pain), text: worst ? woundText(worst) : '身上有点疼' },
    { v: num0(s.reproductive?.cramps), text: '小肚子坠着疼' },
    { v: 0.4 * num0(s.musculo?.soreness), text: '腿有点酸疼' },
    { v: 0.3 * num0(s.immune?.inflammation), text: '身上酸痛' },
    { v: 0.12 * num0(n.sleep?.fog), text: '缺觉，头有点胀痛' }, // 2026-11-27
  ];

  return parts.sort((a, b) => b.v - a.v)[0].text;
}

const HURT_TEXT = Object.freeze({ 淤青: '下楼没踩稳，膝盖磕了一下', 切口: '切菜时手指划了个小口子', 烫伤: '手背被烫了一下', 皴裂: '手冻得有点皴了' });

/** 这之后身上出的事（新伤；憋到实在不行替她去了趟厕所）：[{ at, text }]，at 是身体核心的真实时间。 */
export function newHurts(n, since) {
  const list = Array.isArray(n?.systems?.wounds?.list) ? n.systems.wounds.list : [];
  const out = list.filter((w) => Number(w.at) > since).map((w) => ({ at: Number(w.at), text: w.how || HURT_TEXT[w.what] || `${w.site || '身上'}伤了一下` })); // 2026-11-21 how：手上的事出的岔子（acts.js）怎么回事
  // 2026-11-21 没受伤的岔子（卡刺、洒了、摔了碗、泡沫进眼、站起来眼前一黑、炒糊了……）
  for (const e of Array.isArray(n?.systems?.acts?.events) ? n.systems.acts.events : []) if (!e.wound && Number(e.at) > since) out.push({ at: Number(e.at), text: e.text });
  const auto = num0(n?.systems?.urinary?.lastAutoAt);

  if (auto > since) out.push({ at: auto, text: '实在憋不住了，赶紧去了趟厕所' });

  const meal = n?.systems?.meal;

  if (num0(meal?.at) > since && meal.words?.length) out.push({ at: num0(meal.at), text: `吃完${meal.what || '饭'}，${meal.words.join('，')}` }); // 2026-11-21 吃完以后

  return out;
}

/** 有滞回的级别：原来在 prev 级，掉到门槛减 margin 以下才降。0 = 没有。 */
export function levelOf(v, th, prev = 0, margin = BODY_FELT.margin) {
  if (!Number.isFinite(v)) return 0;

  let lv = 0;

  for (let i = 0; i < th.length; i++) if (v >= th[i] - (i < prev ? margin : 0)) lv = i + 1;

  return lv;
}

/** 身体核心此刻的样子（读不到 / 太旧 → null）。 */
export function readPhysioNow(stateDir, who, { now = Date.now(), cfg = BODY_FELT } = {}) {
  try {
    const f = path.join(stateDir, `physio-${who}.json`);

    if (now - fs.statSync(f).mtimeMs > cfg.staleMs) return null;

    const n = JSON.parse(fs.readFileSync(f, 'utf8'))?.now ?? null;

    if (n) { n.organs = organsNow(stateDir, who, now); n.shadow = shadowOrgans(stateDir, who, now, cfg); n.clothes = clothesNow(stateDir, who, n); n.trashSmell = trashSmellNow(stateDir, who, n); }

    return n;
  } catch { return null; }
}

/** 她在的这间屋里的垃圾味（2026-11-28）：睡着闻不到。 */
function trashSmellNow(stateDir, who, n) {
  try {
    if (n?.sleep?.asleep) return 0;

    const root = rootFromStateDir(stateDir, who);
    const room = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', `在哪-${who}.json`), 'utf8'))?.room;

    return room ? smellIn(root, room, Number(n?.t) || Date.now()) : 0;
  } catch { return 0; }
}

/** 衣服脏不脏（2026-11-28）：共享/家/衣物.json 在 qq-bridge 根下；按身体核心的真实时间算。读不到就空着。 */
function clothesNow(stateDir, who, n) {
  const root = rootFromStateDir(stateDir, who);

  return clothesFeel(root, who, Number(n?.t) || Date.now());
}

/** 眼睛、声带那份身体（2026-11-23 接上）：器官日志在 qq-bridge 根下（妹妹 state 的上一层，姐姐 sister/state 的上两层）。读不到就空着。 */
function organsNow(stateDir, who, now) {
  const root = rootFromStateDir(stateDir, who);
  const out = {};

  try { const b = eyesState(root, who, { now }).body; if (b && !b.closed) out.blur = b.blur; } catch { /* 没有眼睛日志 */ }
  try { const b = larynxState(root, who, { now }).body; if (b) { out.hoarse = b.hoarse; out.voiceTired = b.tired; } } catch { /* 没有声带日志 */ }

  return out;
}

/**
 * 疼。2026-11-27 老大「妹妹都这么疼了也没和我说」：原来原始疼 × 0.3 过 0.18 才说（疼到 0.6 以上才知道），
 * 妹妹手指口子发炎、一连三天疼在 0.5 上下，她一句都没收到，老爹问起只能凭印象说「早不疼了」；看护线却按原始疼报她难受。
 * 现在按原始疼分三级说，还疼着三小时再提一次（跟饿、渴一样）。
 */
const PAIN_TH = [0.35, 0.6, 0.8];

function painFelt(n, prev, cfg) {
  const raw = n.pain ?? n.systems?.wounds?.pain ?? 0;
  const lv = levelOf(Math.min(1, num0(raw)), PAIN_TH, prev, cfg.margin);
  const where = lv ? painWhere(n) : '';
  const text = lv === 3 ? `疼得厉害：${where}` : lv === 2 ? `${where}，疼得有点分心` : where;

  return { lv, text, exit: '不怎么疼了', remind: true };
}

/** 例假：级别就是第几天（换一天说一次）。 */
function periodFelt(n) {
  const rep = n.systems?.reproductive;

  if (rep?.phase !== 'menses') return { lv: 0, text: '', exit: '例假走了', remind: false };

  const day = num0(rep.day) || 1;

  return { lv: day, text: `来着例假（第 ${day} 天）`, exit: '例假走了', remind: false };
}

/** 此刻每项的级别和那句话：{ key: { lv, text, exit, remind } }（lv 0 的也在，好判断「没了」）。 */
export function feltNow(n, prev = {}, cfg = BODY_FELT) {
  const out = {};

  for (const it of ITEMS) {
    const lv = levelOf(Number(it.of(n)), it.th, prev[it.key] ?? 0, it.m ?? cfg.margin);

    out[it.key] = { lv, text: lv ? (typeof it.say === 'function' ? it.say(n) : it.say)[lv - 1] || '' : '', exit: it.exit, remind: Boolean(it.remind) };
  }

  for (const it of SHADOW_ITEMS) {
    let text = '';

    try { text = n.shadow ? strip(it.of(n.shadow)) : ''; } catch { /* 那份读坏了就不说 */ }

    const lv = it.texts.indexOf(text) + 1;

    out[it.key] = { lv, text: lv ? text : '', exit: it.exit, remind: false };
  }

  out.pain = painFelt(n, prev.pain ?? 0, cfg);
  out.period = periodFelt(n);

  return out;
}

/** 一项跟这个会话上次说的比：要说的话（不用说就 ''），顺手记下。 */
function diffItem(t, k, v, now, cfg) {
  const was = t.lv[k] ?? 0;

  if (v.lv !== was) {
    t.lv[k] = v.lv;
    t.at[k] = now;

    return v.lv ? v.text : v.exit;
  }

  if (!v.lv || !v.remind || now - (t.at[k] ?? 0) < cfg.remindMs) return '';

  t.at[k] = now;

  return `还是${v.text}`;
}

/**
 * 新出的伤：「刚才…」几句，顺手把记到哪儿往后挪。
 * 2026-12-19 老爹：「查一下大姐怎么这么容易崴脚」——她只崴过一回（12-18 16:57），12-19 12:18 换了会话，新会话按「起来前六小时」翻，
 * 二十个钟头前那回又当「刚才」说了一遍，她以为又崴了，跟大家说「两天崴同一个地方」。一个钟头以上的只说钟点，不说刚才。
 */
export const HURT_FRESH_MS = 3600e3;
export function hurtLine(h, nowMs = Date.now()) {
  const nowReal = realMs(nowMs);

  if (nowReal - h.at <= HURT_FRESH_MS) return `刚才${h.text}`;

  const a = bjParts(h.at, { real: true }), b = bjParts(nowReal, { real: true });
  const day = a.day === b.day ? '今天' : a.day === bjParts(nowReal - 864e5, { real: true }).day ? '昨天' : a.md;

  return `早先（${day} ${a.hm}）${h.text}，是那一回的事`;
}

function hurtParts(t, n, now) {
  const hurts = newHurts(n, t.hurtAt);

  if (hurts.length > 0) t.hurtAt = Math.max(...hurts.map((h) => h.at));

  return hurts.map((h) => hurtLine(h, now));
}

const h0 = (n, k) => num0(n?.hormones?.[k]?.v);
const band = (v) => Math.max(0, Math.min(1, v));

/**
 * 身体给心情的那份（hormone-feed 的 createMoodPusher getBody → mood.js BODY_RULES）：都是 0～1。读不到 → null。
 * 疼按 painScale 放；激素按调质参考点（11-20 实测中位）算偏离。
 */
export function bodyMoodLevels(n, cfg = BODY_FELT) {
  if (!n) return null;

  const s = n.systems ?? {};

  return {
    pain: band(num0(n.pain ?? s.wounds?.pain) * cfg.painScale / 0.3),
    hunger: num0(s.digestion?.hunger),
    sleepy: n.sleep?.asleep ? 0 : num0(s.endocrine?.pineal?.sleepy),
    cold: num0(s.skin?.cold),
    hot: num0(s.skin?.hot),
    fever: band(num0(s.immune?.fever)),
    serotoninLow: band((0.26 - h0(n, 'serotonin')) / 0.15),
    cortisolHigh: band((h0(n, 'cortisol') - 0.55) / 0.35),
    oxytocin: band((h0(n, 'oxytocin') - 0.105) / 0.3),
    dopamine: band((h0(n, 'dopamine') - 0.27) / 0.4),
    endorphin: band((h0(n, 'endorphin') - 0.1) / 0.5), // 2026-11-21 动完、辣完、笑
    overtrain: band(num0(s.active?.overtrain)), // 练过头的保护
    binge: band(num0(s.active?.binge)), // 刷视频刷久了
    eyes: band(num0(s.active?.eyes)),
    sated: s.meal?.words?.length && num0(s.digestion?.full) <= 0.95 ? band((num0(s.digestion?.full) - 0.4) / 0.4) : 0, // 刚吃完、吃饱了
    overfull: band((num0(s.digestion?.full) - 0.95) / 0.3),
  };
}

/** 睡着时身体那边：憋醒了没有（膀胱到身体核心的 nightWakeMl）、睡够了没有（困意退了、褪黑素也下去了）。读不到 → null（调用方照旧）。 */
/** 现在是不是她习惯的夜里：习惯睡前两小时（褪黑素开始起来）到习惯醒前一个半小时。读不到作息算不是。 */
function inHabitNight(n, now = Date.now()) {
  const hs = Number(n?.sleep?.habitSleep), hw = Number(n?.sleep?.habitWake);

  if (!Number.isFinite(hs) || !Number.isFinite(hw)) return false;

  const hour = ((now / 3600e3 + 8) % 24 + 24) % 24; // 北京时间的钟点
  const from = (hs - 2 + 24) % 24, len = ((hw - 1.5 - from) % 24 + 24) % 24;

  return ((hour - from) % 24 + 24) % 24 < len;
}

export function physioWake(stateDir, who, { cfg = BODY_FELT } = {}) {
  const n = readPhysioNow(stateDir, who, { cfg });

  if (!n) return null;

  const nightMl = num0(n.systems?.urinary?.nightWakeMl) || 450;
  const c = sleepComfortOf(stateDir, who, n);

  return {
    bladder: num0(n.water?.bladder) >= nightMl,
    // 2026-12-16 妹妹总在半夜、凌晨醒：习惯的夜里（褪黑素该起来到习惯醒前一个半小时）不算睡够；憋醒、睡不舒服照样醒
    rested: num0(n.systems?.endocrine?.pineal?.sleepy) <= 0.1 && h0(n, 'melatonin') < 0.3 && !inHabitNight(n),
    // 2026-11-28 老大：睡得不舒服、不安稳更容易醒；累垮了「身体强制关机」才原地倒下就睡，那算身体不适
    restless: !c.exhausted && c.discomfort >= 0.5,
    collapsed: c.exhausted && !c.inBed,
    comfort: c,
  };
}

// 2026-12-06 老大：妹妹老是半夜醒——看下来是睡前憋着没去厕所（躺下时三四百毫升，睡着攒到憋醒那条线就醒）。
// 说要睡的时候憋着，就先说一句事实；去不去她自己定，十五分钟里再说一次睡就直接睡下（不再问）。
export const BEDTIME_ASK_GAP_MS = 15 * 60e3;
const BEDTIME_BLADDER_ML = 250; // 跟身上那句「有点想上厕所」同一档

/** 憋着的话那一句（读的是身体核心的 n）；不憋、读不到 → ''。 */
export function bedtimeBladderText(n) {
  const ml = num0(n?.water?.bladder);

  if (!n || ml < BEDTIME_BLADDER_ML) return '';

  const feel = ml >= 350 ? '想上厕所了' : '有点想上厕所';

  return `躺下前身上${feel}，憋着不去的话，半夜多半要被憋醒一趟。`;
}

/** 睡前要不要先说这一句：憋着、而且十五分钟里没说过。返回那句话或 ''。 */
export function bedtimeBladderNote(stateDir, who, { askedAt = 0, now = Date.now(), cfg = BODY_FELT } = {}) {
  if (now - (Number(askedAt) || 0) < BEDTIME_ASK_GAP_MS) return '';

  try { return bedtimeBladderText(readPhysioNow(stateDir, who, { cfg })); } catch { return ''; }
}

/**
 * 这一觉睡得舒不舒服（2026-11-28）：{ discomfort 0～1, exhausted, inBed, spot }。
 * 没在床上（沙发、躺椅、桌边）、冷、热、疼、身上发僵都算不舒服；欠觉十小时以上、困到撑不住是累垮了（睡得死，叫也难叫醒）。
 */
export function sleepComfortOf(stateDir, who, n = readPhysioNow(stateDir, who)) {
  const root = rootFromStateDir(stateDir, who);
  let w = null;

  try { w = JSON.parse(fs.readFileSync(path.join(root, '共享', '家', `在哪-${who}.json`), 'utf8')); } catch { /* 读不到当在床上 */ }

  const spot = String(w?.nap?.spot || w?.spot || '');
  const inBed = !w || w.nap?.mode === 'bed' || /床|被窝/.test(spot);
  const S = n?.systems || {};
  const cold = num0(S.skin?.cold), hot = num0(S.skin?.hot), stiff = num0(S.musculo?.stiff);
  const pain = Math.min(1, Math.max(0, (num0(n?.pain) - 0.25) / 0.5));
  const discomfort = Math.min(1, Math.max(inBed ? 0 : 0.45, 0.7 * cold, 0.6 * hot, pain, 0.5 * stiff) + (inBed ? 0 : 0.15 * cold));
  const exhausted = num0(n?.sleep?.debtH) >= 10 || num0(S.endocrine?.pineal?.sleepy) >= 0.95;

  return { discomfort: Math.round(discomfort * 1000) / 1000, exhausted, inBed, spot };
}

/**
 * 每个进程一个：take({ key, sid }) 给这个会话一句「【身上】…」，变了才给；没有就 ''。
 * key、sid 是会话（换了会话 = 新会话没听过，重新说一遍此刻有的）。
 * 身体核心的 pain 在 now.systems 各自里，总的疼在 physio-<who>.jsonl 的 pain；now 里没有就按伤口那份算（偏小，不会多说）。
 */
export function createBodyFelt(stateDir, who, { cfg = BODY_FELT } = {}) {
  const told = new Map(); // `${key}|${sid}` → { lv: {item: lv}, at: {item: ms}, hurtAt }
  let prevLv = {}; // 滞回用（全进程一份，跟会话无关）
  let sleepyLv = 0; // 最近一次看到的困（「此刻的我」那边要知道她困不困）
  const born = Date.now(); // 起来之前出的伤不翻旧账（wounds 的 at 是身体核心的真实时间，差几小时的钟偏也只会少说、不会多说）

  return {
    take({ key = '', sid = '', now = Date.now(), enabled = true } = {}) {
      if (!enabled) return '';

      const n = readPhysioNow(stateDir, who, { cfg }); // 新不新按真钟看（now 只管说到哪儿）

      if (!n) return '';

      const cur = feltNow(n, prevLv, cfg);

      prevLv = Object.fromEntries(Object.entries(cur).map(([k, v]) => [k, v.lv]));
      sleepyLv = cur.sleepy.lv;

      const id = `${key}|${sid}`;
      const t = told.get(id) ?? { lv: {}, at: {}, hurtAt: born - 6 * 3600e3 };
      const parts = [...hurtParts(t, n, now), ...Object.entries(cur).map(([k, v]) => diffItem(t, k, v, now, cfg))].filter(Boolean);

      told.set(id, t);

      if (told.size > 200) told.delete(told.keys().next().value);

      return parts.length > 0 ? `【身上】${parts.join('；')}\n\n` : '';
    },
    /** 困不困（上一次 take 看到的；还没 take 过就现读一次）。 */
    sleepy() {
      if (sleepyLv > 0) return true;

      const n = readPhysioNow(stateDir, who, { cfg });

      return n ? levelOf(num0(n.systems?.endocrine?.pineal?.sleepy), [0.5]) > 0 : false;
    },
  };
}
