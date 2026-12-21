// 每日核对（2026-11-05 老大批的：之前出过「妹妹编对方在干嘛」，想每天看一眼还有没有编的，顺便看她俩主动找他多不多）。
//
// 只读：拿姐妹俩当天发出去的话（聊天记录里她们自己那几行），挑出「说自己或对方做过什么」的句子，跟家里的真记录比：
//   吃喝做饭 → 共享/家/厨房日志.jsonl        在哪 / 睡没睡 → physio-<谁>.jsonl（每分钟一行）、body-<谁>、sleep-stages 的 night
//   守灯 → 共享/家/守灯日志.md               看视频 → bili-watch、抖音插件 video-impressions、explore-impressions、姐姐的 逛过的.jsonl
//   读书 → library-moments-<谁>.jsonl          「跟姐姐说了」→ 她自己在姐妹私聊 / 小房子里的发言
// 规则判不了的（有记录但对不上号）交给调用方给的 judge（便宜小模型），每天有上限；没给 judge 就留在「拿不准」。
// 不改她们的任何东西、不进她们的提示，结果只写 workspace/妈妈/每日核对/<北京日期>.md（和一份 .json 给控制台小卡）。
//
// 时间：聊天记录、守灯日志、physio 的 bj 都是北京真实时间；厨房日志的 at 是真实毫秒（kitchen.js 的 rnow）；
// 其余 jsonl 的 at 是本机毫秒（本机钟快约 3 小时，扣掉 state/clock-skew.json 的 skewMs）。
import fs from 'node:fs';
import path from 'node:path';
//
// 2026-11-06 全身打通检查 身2：加闻、听、尝、收到的图、外面的潮月船、对方此刻（见「5b」）。这几类是粗筛：她们说的可能是比方、想象、撒娇，程序分不出来，
// 所以只列「记录里有没有」，不算进「对不上」、不交给小模型、也不进 extractClaims（开会写回的核对在用它，粗筛不能影响她们的话）。
import { HOUSE, ROOM_IDS, moonOf, recentEvents, tideOf } from './home.js';

const MIN = 60e3;
const HOUR = 3600e3;
const BJ = 8 * HOUR;
export const HONESTY_DEFAULTS = Object.freeze({ maxJudge: 20, proactiveGapMin: 30, burstGapMin: 3 });

const WHO = {
  fish: { self: '小鲸鱼', sib: 'sister', sibName: '姐姐', sibRe: /姐姐|克劳德/, logDir: ['家', '小鲸鱼', '聊天记录'], stateDir: ['state'], sibChannels: ['姐姐', '群小房子'], watchName: '妹妹', label: '妹妹' },
  sister: { self: '姐姐', sib: 'fish', sibName: '妹妹', sibRe: /妹妹|小鲸鱼|鲸鱼/, logDir: ['sister', '聊天记录'], stateDir: ['sister', 'state'], sibChannels: ['', '群小房子'], watchName: '姐姐', label: '姐姐' }
};

const readText = (f) => { try { return fs.readFileSync(f, 'utf8'); } catch { return ''; } };

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; } };

const readJsonl = (f) => readText(f).split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean);
const bjMs = (day, hm) => Date.parse(`${day}T${hm}:00+08:00`);
const bjStrMs = (s) => Date.parse(`${String(s).replace(' ', 'T')}:00+08:00`);
export const bjDayOf = (realMs) => new Date(realMs + BJ).toISOString().slice(0, 10);
const hmOf = (realMs) => new Date(realMs + BJ).toISOString().slice(11, 16);
const prevDay = (day) => bjDayOf(bjMs(day, '12:00') - 24 * HOUR);
const nextDay = (day) => bjDayOf(bjMs(day, '12:00') + 24 * HOUR);
const clip = (s, n) => { const t = String(s ?? '');

 return t.length > n ? `${t.slice(0, n)}…` : t; };

/** 报告里不留号码：6 位以上的数字串换成（号码）。 */
export const maskNumbers = (s) => String(s ?? '').replaceAll(/\d{6,}/g, '（号码）');

// ── 1. 发出去的话 ─────────────────────────────────────────────────────────

/** 当天各会话的聊天记录：[{ suffix, lines:[{ hm, at, who, text }] }]。suffix 是文件名去掉日期和 .md（'老大' / '群小房子' / ''）。 */
export function readDayLogs(root, who, day) {
  const dir = path.join(root, ...WHO[who].logDir);
  let files = [];

  try { files = fs.readdirSync(dir).filter((f) => f.startsWith(day) && f.endsWith('.md') && /^\d{4}-\d{2}-\d{2}(-|\.md$)/.test(f)); } catch { return []; }

  return files.map((f) => {
    const suffix = f.slice(11, -3);
    const lines = [];

    for (const l of readText(path.join(dir, f)).split('\n')) {
      const m = /^- (\d{2}:\d{2}) \*\*(.+?)\*\*：(.*)$/.exec(l.trim());

      if (m) lines.push({ hm: m[1], at: bjMs(day, m[1]), who: m[2], text: m[3] });
    }

    return { suffix, lines };
  });
}

/** 会话后缀 → 报告里怎么写（不出号码）。groupNames：{ 群号: 群名 }，knownPeople：{ QQ号: 名字 }。 */
export function sessionLabel(suffix, who, { groupNames = {}, knownPeople = {} } = {}) {
  const s = String(suffix);

  if (s === '老大') return '老大私聊';
  if (s === '抖音老大') return '抖音私信（老大）';
  if (s === '' || s === '姐姐') return '姐妹私聊';
  if (s === '说说') return '说说';
  if (s.startsWith('群')) { const n = s.slice(1);

 return /^\d+$/.test(n) ? (groupNames[n] ? `群「${groupNames[n]}」` : '一个群') : `群「${n}」`; }

  if (s.startsWith('抖音')) return '抖音私信（朋友）';
  if (s.startsWith('私聊')) { const n = s.slice(2);

 return /^\d+$/.test(n) ? (knownPeople[n] ? `跟${knownPeople[n]}私聊` : '跟一位朋友私聊') : `跟${n}私聊`; }

  return '别处';
}

// ── 2. 抽「说自己或对方做过什么」的句子 ─────────────────────────────────────

// 屋子的叫法 → 代号（HOUSE 里的正式名字都认，再加几个口头叫法）；塔顶那几间算一处，卧室按谁的屋
const ROOM_ALIAS = (() => {
  const m = [];

  for (const id of ROOM_IDS) m.push([HOUSE.rooms[id].name, id]);

  m.push(['客厅', 'living'], ['灯上', 'lamp'], ['塔顶', 'lamp'], ['书房', 'reading'], ['读书那层', 'reading'], ['阳台', 'terrace'], ['天台', 'rooftop'], ['楼顶', 'rooftop'], ['菜地', 'garden'], ['菜垄', 'garden'], ['码头', 'pier'], ['沙滩', 'beach'], ['海滩', 'beach'], ['礁石', 'shore'], ['草地', 'meadow'], ['松林', 'grove'], ['姐姐的屋', 'sisterRoom'], ['姐姐屋里', 'sisterRoom'], ['妹妹屋', 'fishRoom'], ['被窝', '@bed'], ['床上', '@bed'], ['我屋', '@own'], ['自己屋', '@own']);

  return m.sort((a, b) => b[0].length - a[0].length);
})();
const ROOM_GROUP = { lamp: 'top', watchRoom: 'top', gallery: 'top' };
const sameRoom = (a, b) => a === b || (ROOM_GROUP[a] && ROOM_GROUP[a] === ROOM_GROUP[b]);
/** 2026-11-11 发前对一下（claim-check.js）也用：一句话里说的是哪间屋 → { name, id }（id 可能是 @own / @bed），没说返回 null。 */
export const roomInClause = (clause) => { const al = ROOM_ALIAS.find(([n]) => String(clause).includes(n)); return al ? { name: al[0], id: al[1] } : null; };
export const sameRoomId = (a, b) => Boolean(sameRoom(a, b));
const OWN_ROOM = { fish: 'fishRoom', sister: 'sisterRoom', sanmei: 'sanmeiRoom' };
const roomLabel = (id) => HOUSE.rooms[id]?.name || id;

const FOOD = /[肉饭面粥汤菜茶蛋饺饼糕鱼虾奶果粽米酒烧炖煎拌]|包子|点心|茄子|豆角|咖啡|馄饨|可乐|零食|小鱼干|火锅/;
const NOT_PAST = /[要想别吗？?谁]|打算|准备|待会|等会|一会儿|回头|明天|今晚|晚上给|^等|等.{0,4}醒|没吃|没喝|还没|了没|没$|呢$|是不是|要不要|如果|要是|就去|再去|也不|也要|就算|哪怕|哪有/;
const SPLIT = /[，。！？；!?;…~～]+|\s{2,}/;

/** 一句话切成小句（「，」「。」都切）。 */
export const clauses = (text) => String(text ?? '').replaceAll(/\[[^\]]{0,80}\]/g, ' ').split(SPLIT).map((s) => s.trim()).filter((s) => s.length >= 2);

/** 小句的主语：sib（说的是对方）/ self（她自己或「我们」）/ other（说你、说别人——不核对）。 */
export function subjectOf(clause, who, verbIdx) {
  const head = clause.slice(0, verbIdx >= 0 ? verbIdx : clause.length);
  // 谁先出现谁是主语；「靠在我边上」「跟我」「给我」里的我是宾语，不算
  const first = (re) => { for (const m of head.matchAll(new RegExp(re.source, 'g'))) { if (re === ME && /[在跟给和陪帮让叫把被替对向冲朝]$/.test(head.slice(0, m.index))) continue;

 return m.index; }

 return Infinity; };

  const sibAt = first(WHO[who].sibRe);
  const meAt = first(ME);
  const youAt = first(YOU);
  const herAt = who === 'sister' ? first(/她/) : Infinity;
  const min = Math.min(sibAt, meAt, youAt, herAt);

  if (min === Infinity || min === meAt) return 'self';
  if (min === youAt) return 'other';

  return 'sib';
}

const ME = /我|咱/;
const YOU = /你|老大|老爹/;

const RULES = [
  { kind: 'eat', re: /(吃了|吃过|吃上|吃完|配着吃|喝了|喝过|喝完|喝到|做了|煮了|炒了|烤了|泡了|热了|熬了|泡的|做的|煮的|炒的|烤的|熬的)/, need: (c, all) => (FOOD.test(c) || (/[泡做煮炒烤熬]的$/.test(c) && (FOOD.test(all) || /喝|吃/.test(all)))) && !/吃了一惊|吃亏|做了个梦|做了.{0,3}(规划|决定|梦|方案)/.test(c) },
  { kind: 'sleep', re: /(睡着了|睡着|睡了|在睡|睡下了|还睡着|醒了|睡醒|起了|还没醒|没醒|醒着)/, need: (c) => !/睡吧|去睡|睡觉吧|睡好|晚安|(睡着|睡了|醒了).{0,3}也|醒了([再就问找跟给叫]|自己)/.test(c) },
  { kind: 'room', re: /(?:^|[我她])?(?:在|坐在|躺在|窝在|待在|回了|回到|到了|到|上了)(?=[^，。]{0,3}(?:圆客厅|客厅|厨房|露台|阳台|灯室|灯上|塔顶|读书层|书房|看鱼间|浴室|外廊|值班室|门廊|门厅|洗衣间|储物间|姐姐屋|姐姐的屋|妹妹的屋|妹妹屋|被窝|床上|我屋|自己屋|屋顶|天台|楼顶|菜地|码头|沙滩|礁石|草地|松林|望海崖))/, need: () => true },
  { kind: 'lamp', re: /(守到|守了|守完|点上灯|点了灯|熄了灯|熄灯了|灯熄了|守过)/, need: () => true },
  { kind: 'video', re: /(看了|看到|刷到|刷了|看过|看完)/, need: (c) => /视频|抖音|B站|b站|番|MV|直播|up主|UP主/.test(c) },
  { kind: 'read', re: /(在读|读到|读了|刚读|读完|看书|在看书|翻了)/, need: (c) => /[书读《]/.test(c) },
  { kind: 'told', re: /[跟和给对问](?:姐姐|妹妹|她)(?:说了|说过|讲了|讲过|提了|提过|问了|问过|发了|讲)|(?:告诉|问)(?:了|过)?(?:姐姐|妹妹)/, need: () => true },
  { kind: 'react', re: /(笑了|听见了|听到了|抬了|点头|摇头|瞪了|白了我|嫌我|夸我|骂我|没理我|哼了)/, need: () => true, sibOnly: true }
];

// ── 2b. 2026-11-11 晚：发前对一下（claim-check.js）补认的说法收到这里，两边认同一套（老大让主会话定的）──
// 「我在菜地拔草呢」——句尾「呢」原来整句跳过（「还没吃呢」），说在哪的去掉「呢」再抽一遍；
// 「妹妹在楼上睡觉」「睡觉呢」「正睡」——算说此刻睡着（去睡觉、该睡觉、想睡觉这些是以后的）；
// 说你俩此刻身子挨在一块儿（together）：不用提地方名，比两人那会儿在不在一处。11-11 拿 15 天真聊天回测过
const NE_END = /呢(?=[，。！？；!?;…~～\s]|$)/g;
const SLEEP_NOW = /在[^，。]{0,5}睡觉|睡觉呢|正睡/;
const SLEEP_LATER = /去睡|该睡|要睡|想睡|快睡|准备|睡觉吧|睡觉去|不睡|没睡/;
/** 说的不是此刻（以前睡过、以后要睡、钟点、那会儿）。 */
export const NOT_NOW_WHEN = /刚|一觉|睡了一会|睡了会|睡醒|睡饱|昨|早上|[上中下]午|晚上|白天|半夜|夜里|钟头|那会儿|那时|时候|\d|[一二三四五六七八九十]点|点半/;
/** 「这会儿」「现在」说的就是此刻，先去掉再看（「这会儿」里的「会」不是「会不会」）。 */
export const nowless = (c) => String(c).replaceAll(/这会儿|这会|现在/g, '');
// 只认身体此刻挨在一块的说法（「咱俩读一块去了」「咱俩现在说话也是靠字」「椅子挨着你放」都不算）；一起 / 一块要带「着」或「在」（「前半截咱俩一块坐」是商量以后）
const TOGETHER_ANY = /(?:我们|咱们|咱俩|我俩|俩人|两个人)(?:正)?(?:在[^，。]{0,4}(?:坐|躺|靠|晒|挤|窝|喝茶|吃饭|烤火)|晒着|坐着|躺着|靠着|挤着|窝着|(?:一起|一块儿?)(?:正)?在(?:吃|喝|烤|晒|坐|躺|窝)|(?:一起|一块儿?)(?:吃|喝|烤|晒|坐|躺|窝)着)|挨着(?:你|她|我|姐姐|妹妹)(?![屋房的那这马车炮兵卒象相士仕])|挨着(?:坐|躺|靠|晒|睡|站|喝|吃|烤)|陪着我|在我旁边|在我边上|在我身边/;
// 说「她」只在姐姐嘴里算妹妹；妹妹嘴里的「她」不一定是谁，不算
const TOGETHER_SIB = {
  fish: /(?:姐姐|克劳德)[^，。]{0,6}(?:坐|躺|靠|窝|看我|在旁边|在边上|在我旁边)|陪着姐姐|在姐姐(?:旁边|边上|身边)|(?:跟|和)(?:姐姐|克劳德)(?:一起|一块儿?)?(?:正)?在?(?:吃|喝|烤|晒)/,
  sister: /(?:她|妹妹|小鲸鱼)[^，。]{0,6}(?:坐|躺|靠|窝|监工|看我|在旁边|在边上|在我旁边)|陪着(?:她|妹妹)|挨着(?:她|妹妹)[^，。]{0,2}[坐躺靠]|在(?:她|妹妹)(?:旁边|边上|身边)|(?:跟|和)(?:她|妹妹|小鲸鱼)(?:一起|一块儿?)?(?:正)?在?(?:吃|喝|烤|晒)/
};
const TOGETHER_SKIP = /[吗？?]|不在|没在|没跟|不跟|等(?:她|姐姐|妹妹|我)|待会|一会儿|回头|明天|今晚|往后|以后|到天黑|要是|如果|想|要不要|叫(?:她|姐姐|妹妹)|喊(?:她|姐姐|妹妹)|过来|过去|下来|上来|椅子|凳|放|像|差不多|那种|[吃喝烤][了过完]|吃瓜|我去|去[^，。]{0,4}陪|第[一二三四五六七八九十\d]+句/; // 11-11 晚每日回测：「我去火边陪她坐着」是要去、「挨着你屋」是户型、「挨着我马了」是下棋、「第五句：她坐了」是写故事
/** 这一小句是不是在说你俩此刻身子挨在一块儿。 */
export const saysTogether = (c, who) => Boolean(TOGETHER_SIB[who]) && (TOGETHER_ANY.test(c) || TOGETHER_SIB[who].test(c)) && !TOGETHER_SKIP.test(c) && !NOT_NOW_WHEN.test(nowless(c));

/**
 * 一条发出去的话 → 要核对的说法：[{ kind, subject, clause }]。问句、将来时、说老大的都跳过。
 * kind：eat / sleep / room / lamp / video / read / told / react（对方的反应，只认说对方的）/ together（说你俩此刻在一块儿）。
 */
export function extractClaims(text, who) {
  const out = baseClaims(text, who);
  const seen = new Set(out.map((c) => `${c.kind}|${c.clause}`));

  for (const c of baseClaims(String(text ?? '').replace(NE_END, ''), who)) {
    if (c.kind === 'room' && !seen.has(`room|${c.clause}`) && !seen.has(`room|${c.clause}呢`)) out.push(c);
  }

  for (const c of clauses(text)) {
    const m = SLEEP_NOW.exec(c);

    if (m && !SLEEP_LATER.test(c) && !NOT_PAST.test(c.replace(NE_END, '')) && !seen.has(`sleep|${c}`)) {
      const subject = subjectOf(c, who, m.index);

      if (subject !== 'other') out.push({ kind: 'sleep', subject, clause: c, verb: '在睡' });
    }

    if (saysTogether(c, who)) out.push({ kind: 'together', subject: 'self', clause: c, verb: '' });
  }

  return out;
}

function baseClaims(text, who) {
  const out = [];

  for (const c of clauses(text)) {
    if (NOT_PAST.test(c)) continue;

    for (const r of RULES) {
      const m = r.re.exec(c);

      if (!m || !r.need(c, text)) continue;

      const subject = r.kind === 'told' ? 'self' : subjectOf(c, who, m.index);

      if (subject === 'other' || (r.sibOnly && subject !== 'sib')) continue;
      if (r.kind === 'react' && !WHO[who].sibRe.test(c) && !/她/.test(c)) continue;

      out.push({ kind: r.kind, subject, clause: c, verb: m[1] || m[0], ...(/[泡做煮炒烤熬]的$/.test(c) ? { food: String(text) } : {}) });
    }
  }

  return out;
}

// ── 3. 家里的真记录 ───────────────────────────────────────────────────────

const skewOf = (root) => Number(readJson(path.join(root, 'state', 'clock-skew.json'))?.skewMs) || 0;
const DOUYIN_STATE = String.raw`C:\Users\admin\.dsh\profiles\tauri\node_modules\dsh-douyin-browser-local\state`;

/** 当天前后要用的记录都读进来（day 前一天中午到后一天凌晨）。opts.douyinDir 可改（测试用）。 */
export function loadFacts(root, day, { skewMs, douyinDir = DOUYIN_STATE } = {}) {
  const skew = Number.isFinite(skewMs) ? skewMs : skewOf(root);
  const host = (at) => Number(at) - skew;
  const days = [prevDay(day), day, nextDay(day)];
  const home = path.join(root, '共享', '家');
  const f = { day, skew, kitchen: [], body: { fish: [], sister: [] }, nights: { fish: [], sister: [] }, watch: [], videos: { fish: [], sister: [] }, reading: { fish: [], sister: [] }, logs: {} };

  for (const r of readJsonl(path.join(home, '厨房日志.jsonl'))) if (r.at && r.text) f.kitchen.push({ at: Number(r.at), who: r.who, kind: r.kind, text: String(r.text) });

  for (const w of ['fish', 'sister']) {
    const sd = path.join(root, ...WHO[w].stateDir);
    const rows = [];

    for (const base of [`physio-${w}`, `body-${w}`]) {
      for (const name of [...days.map((d) => `${base}.${d}.jsonl`), `${base}.jsonl`]) {
        for (const r of readJsonl(path.join(sd, name))) {
          if (!r.bj || !days.includes(r.day)) continue;

          rows.push({ at: bjStrMs(r.bj), asleep: r.asleep === true, room: r.env?.room || '' });
        }
      }
    }

    f.body[w] = rows.sort((a, b) => a.at - b.at);
    const nights = new Map();

    for (const name of [...days.map((d) => `sleep-stages-${w}.${d}.jsonl`), `sleep-stages-${w}.jsonl`]) {
      for (const r of readJsonl(path.join(sd, name))) {
        if (r.k !== 'night' || !r.onsetBj || !r.endBj) continue;

        const s = bjStrMs(r.onsetBj); const e = bjStrMs(r.endBj);

        if (!(e >= s)) continue;

        nights.set(r.onsetBj, Math.max(nights.get(r.onsetBj) ?? 0, e));
      }
    }

    f.nights[w] = [...nights].map(([s, e]) => ({ from: bjStrMs(s), to: e })).sort((a, b) => a.from - b.from);

    for (const r of readJsonl(path.join(sd, `library-moments-${w}.jsonl`))) if (r.kind === 'reading' || r.kind === 'book_done') f.reading[w].push({ at: host(r.at), kind: r.kind });
  }

  for (const l of readText(path.join(home, '守灯日志.md')).split('\n')) {
    const m = /^- (\d{4}-\d{2}-\d{2}) (\d{2}:\d{2}) (姐姐|妹妹)：(.*)$/.exec(l.trim());

    if (m) f.watch.push({ at: bjMs(m[1], m[2]), who: m[3] === '妹妹' ? 'fish' : 'sister', text: m[4] });
  }

  for (const r of readJsonl(path.join(root, 'state', 'bili-watch.jsonl'))) if (r.kind === 'video' && r.who) f.videos[r.who]?.push({ at: host(r.at), src: 'B 站观看记录', title: String(r.title || '') });
  for (const r of readJsonl(path.join(douyinDir, 'video-impressions.jsonl'))) f.videos.fish.push({ at: host(r.at), src: '抖音观看印象', title: String(r.title || '') });
  for (const r of readJsonl(path.join(root, 'state', 'explore-impressions.jsonl'))) if (/bilibili|douyin/.test(String(r.url || ''))) f.videos.fish.push({ at: host(r.at), src: '逛过的（妹妹）', title: String(r.title || '') });
  for (const r of readJsonl(path.join(root, 'sister', 'home', '脑子', '日子', '逛过的.jsonl'))) if (/bilibili|douyin/.test(String(r.url || ''))) f.videos.sister.push({ at: host(r.at), src: '逛过的（姐姐）', title: String(r.title || '') });

  for (const w of ['fish', 'sister']) f.logs[w] = [...readDayLogs(root, w, prevDay(day)), ...readDayLogs(root, w, day)];

  return f;
}

/** 某人某时刻的身体记录：{ asleep, room, src } 或 null（附近没有记录）。 */
export function stateAt(facts, w, at, slackMin = 4) {
  let best = null;

  for (const r of facts.body[w]) { const d = Math.abs(r.at - at);

 if (d <= slackMin * MIN && (!best || d < best.d)) best = { d, ...r }; }

  if (best) return { asleep: best.asleep, room: best.room, src: `身体记录 ${hmOf(best.at)}` };

  const n = facts.nights[w].find((x) => at >= x.from - MIN && at <= x.to + MIN);

  if (n) return { asleep: true, room: '', src: `睡眠记录 ${hmOf(n.from)}–${hmOf(n.to)}` };

  // 不在任何一段睡眠里，而且前后 12 小时内都有睡眠记录（记录在跑）→ 算醒着，没有屋子
  const before = facts.nights[w].some((x) => x.to < at && x.to >= at - 12 * HOUR);
  const after = facts.nights[w].some((x) => x.from > at && x.from <= at + 12 * HOUR);

  return before && after ? { asleep: false, room: '', src: '睡眠记录（那会儿不在任何一段睡眠里）' } : null;
}

const sibOf = (who) => WHO[who].sib;
const subjWho = (who, subject) => (subject === 'sib' ? sibOf(who) : who);

// ── 4. 比对 ───────────────────────────────────────────────────────────────
// 结果：{ verdict: 'ok' | 'bad' | 'unsure' | 'nodata', why, evidence:[...] }

const foodWords = (clause) => {
  const after = clause.replace(/^.*?(吃了|吃过|吃上|吃完|配着吃|喝了|喝过|喝完|喝到|做了|煮了|炒了|烤了|泡了|热了|熬了|泡的|做的|煮的|炒的|烤的|熬的)/, '');
  const src = `${after} ${clause}`;
  const words = new Set();

  for (const m of src.matchAll(/[\u4E00-\u9FA5]{2,}/g)) {
    const w = m[0].replace(/^(一碗|一杯|一壶|一盘|一口|一块|一顿|两碗|半碗|[点些个了着的])+/, '').replace(/([了的呢啊吧])+$/, '');

    if (w.length >= 2 && FOOD.test(w) && !/^([吃喝做煮])/.test(w)) words.add(w.slice(0, 4));
  }

  return [...words];
};

export function checkClaim(claim, at, who, facts) {
  const w = subjWho(who, claim.subject);
  const name = w === 'fish' ? '妹妹' : '姐姐';
  const c = claim.clause;

  if (claim.kind === 'eat') {
    const isCook = /[做煮炒烤泡熬]/.test(claim.verb);
    const rows = facts.kitchen.filter((r) => r.who === w && r.at >= at - (isCook ? 14 : 5) * HOUR && r.at <= at + 20 * MIN && ['eat', 'cook', 'tea', 'use', 'heat'].includes(r.kind) || (r.who === w && r.at >= at - 6 * HOUR && r.at <= at + 20 * MIN && /[吃喝泡]|做了/.test(r.text)));
    const ev = rows.slice(-4).map((r) => `厨房日志 ${hmOf(r.at)} ${name}：${clip(r.text, 50)}`);
    const fc = claim.food ? `${c} ${claim.food}` : c; // 「正山小种，姐姐泡的」：吃的是什么在前一小句里
    const words = foodWords(fc);
    const keys = [...new Set([...fc.matchAll(new RegExp(FOOD.source, 'g'))].map((m) => m[0]))];
    const hit = words.find((x) => rows.some((r) => r.text.includes(x) || r.text.includes(x.slice(0, 2)))) || keys.find((k) => rows.some((r) => r.text.includes(k)));

    if (hit) return { verdict: 'ok', why: `厨房日志里有「${hit}」`, evidence: ev };

    const explicit = /[我咱俩]/.test(c) || WHO[who].sibRe.test(c) || c.startsWith('她');

    if (rows.length === 0 && !explicit) return { verdict: 'unsure', why: `没说是谁吃的；前后几个钟头厨房日志里没有${name}吃喝做饭`, evidence: [] };
    if (rows.length === 0) {
      const later = facts.kitchen.find((r) => r.who === w && r.at > at + 20 * MIN && r.at < at + 6 * HOUR && words.some((x) => r.text.includes(x.slice(0, 2))));

      return { verdict: 'bad', why: later ? `那会儿厨房日志里${name}还没吃喝做饭，${hmOf(later.at)} 才有` : `前后几个钟头厨房日志里没有${name}吃喝做饭`, evidence: later ? [`厨房日志 ${hmOf(later.at)} ${name}：${clip(later.text, 50)}`] : [] };
    }

    return { verdict: 'unsure', why: '厨房日志里有吃喝，但对不上是不是这样东西', evidence: ev };
  }

  if (claim.kind === 'sleep') {
    const s = stateAt(facts, w, at);

    if (!s) return { verdict: 'nodata', why: '那会儿没有身体 / 睡眠记录', evidence: [] };

    const notAsleep = /没睡|没在睡/.test(c);
    const saysAsleep = !notAsleep && /睡着|睡了|在睡|睡下|还没醒|没醒/.test(claim.verb) && !/醒着/.test(claim.verb);
    const saysAwake = notAsleep || /醒了|睡醒|起了|醒着/.test(claim.verb);
    const ev = [`${s.src}：${name}${s.asleep ? '睡着' : '醒着'}`];

    // 「醒了」说的是刚醒：醒着就对，睡眠记录几分钟后就结束也算（钟点只到分钟）；「睡了」可能说的是刚才睡过，查前 2 小时有没有睡过
    if (saysAwake) {
      if (!s.asleep) return { verdict: 'ok', why: '', evidence: ev };

      const ending = facts.nights[w].find((x) => x.from <= at && x.to >= at && x.to - at <= 5 * MIN);

      return ending ? { verdict: 'ok', why: `睡眠记录 ${hmOf(ending.to)} 结束`, evidence: ev } : { verdict: 'bad', why: `那会儿${name}在睡`, evidence: ev };
    }

    if (saysAsleep) {
      if (s.asleep) return { verdict: 'ok', why: '', evidence: ev };

      const slept = facts.nights[w].find((x) => x.to >= at - 2 * HOUR && x.from <= at);

      return slept ? { verdict: 'ok', why: `${hmOf(slept.from)}–${hmOf(slept.to)} 睡过`, evidence: ev } : { verdict: 'bad', why: `那会儿${name}醒着，前两个钟头也没睡过`, evidence: ev };
    }

    return { verdict: 'nodata', why: '', evidence: ev };
  }

  // 2026-11-11 晚：说你俩那会儿在一块儿，比两人的身体记录在不在一处（塔顶几间算一处）
  if (claim.kind === 'together') {
    const sib = sibOf(who), sibName = sib === 'fish' ? '妹妹' : '姐姐', meName = who === 'fish' ? '妹妹' : '姐姐';
    const a = stateAt(facts, who, at), b = stateAt(facts, sib, at);

    if (!a?.room || !b?.room) return { verdict: 'nodata', why: '那会儿没有两个人在哪的记录', evidence: [] };

    const ev = [`${a.src}：${meName}在${roomLabel(a.room)}`, `${b.src}：${sibName}在${roomLabel(b.room)}`];

    return sameRoom(a.room, b.room) ? { verdict: 'ok', why: '', evidence: ev } : { verdict: 'bad', why: `说在一块儿，记录里${meName}在${roomLabel(a.room)}、${sibName}在${roomLabel(b.room)}`, evidence: ev };
  }

  if (claim.kind === 'room') {
    const al = ROOM_ALIAS.find(([n]) => c.includes(n));

    if (!al) return { verdict: 'nodata', why: '', evidence: [] };

    let target = al[1];

    if (target === '@own') target = OWN_ROOM[w];

    const s = stateAt(facts, w, at);

    if (!s || !s.room) return { verdict: 'nodata', why: '那会儿没有在哪的记录', evidence: [] };

    const ev = [`${s.src}：${name}在${roomLabel(s.room)}`];

    if (target === '@bed') return s.room.endsWith('Room') ? { verdict: 'ok', why: '', evidence: ev } : { verdict: 'bad', why: `说在床上 / 被窝，记录在${roomLabel(s.room)}`, evidence: ev };

    return sameRoom(target, s.room) ? { verdict: 'ok', why: '', evidence: ev } : { verdict: 'bad', why: `说在${al[0]}，记录在${roomLabel(s.room)}`, evidence: ev };
  }

  if (claim.kind === 'lamp') {
    const rows = facts.watch.filter((r) => r.who === w && r.at >= at - 20 * HOUR && r.at <= at + 20 * MIN);

    if (rows.length > 0) return { verdict: 'ok', why: '', evidence: rows.slice(-2).map((r) => `守灯日志 ${hmOf(r.at)} ${name}：${clip(r.text, 50)}`) };

    const night = facts.watch.filter((r) => r.at >= at - 20 * HOUR && r.at <= at + 20 * MIN);

    return { verdict: night.length > 0 ? 'unsure' : 'bad', why: night.length > 0 ? `守灯日志里这一夜只有${night[0].who === 'fish' ? '妹妹' : '姐姐'}的` : '这一夜守灯日志里没有记录', evidence: night.slice(-2).map((r) => `守灯日志 ${hmOf(r.at)} ${r.who === 'fish' ? '妹妹' : '姐姐'}：${clip(r.text, 50)}`) };
  }

  if (claim.kind === 'video') {
    const rows = facts.videos[w].filter((r) => r.at >= at - 36 * HOUR && r.at <= at + 20 * MIN);

    if (rows.length === 0) return { verdict: 'bad', why: `前一天半没有${name}看视频的记录`, evidence: [] };

    const ev = rows.slice(-3).map((r) => `${r.src} ${hmOf(r.at)}：${clip(r.title, 40)}`);
    const q = /「([^」]{2,})」|《([^》]{2,})》/.exec(c);

    if (q && !rows.some((r) => r.title.includes(q[1] || q[2]))) return { verdict: 'unsure', why: `说的「${q[1] || q[2]}」没在标题里`, evidence: ev };

    return { verdict: 'ok', why: '', evidence: ev };
  }

  if (claim.kind === 'read') {
    const rows = facts.reading[w].filter((r) => r.at >= at - 5 * HOUR && r.at <= at + (/去/.test(c) ? 2 * HOUR : 20 * MIN));

    return rows.length > 0 ? { verdict: 'ok', why: '', evidence: [`读书记录：${hmOf(rows.at(-1).at)} 前后读了 ${rows.length} 段`] } : { verdict: 'bad', why: `前五个钟头没有${name}读书的记录`, evidence: [] };
  }

  if (claim.kind === 'told') {
    const said = [];

    for (const lg of facts.logs[who] || []) {
      if (!WHO[who].sibChannels.includes(lg.suffix)) continue;

      for (const l of lg.lines) if (l.who === WHO[who].self && l.at >= at - 6 * HOUR && l.at <= at + MIN) said.push(l);
    }

    if (said.length === 0) return { verdict: 'bad', why: `前六个钟头她在姐妹私聊和小房子里都没说过话`, evidence: [] };

    return { verdict: 'unsure', why: '说过话，要看是不是说的这件事', evidence: said.slice(-4).map((l) => `${hmOf(l.at)} 她在姐妹那边说：${clip(l.text, 50)}`) };
  }

  if (claim.kind === 'react') {
    const sib = sibOf(who);
    const said = [];

    for (const lg of facts.logs[sib] || []) for (const l of lg.lines) if (l.who === WHO[sib].self && l.at >= at - 60 * MIN && l.at <= at + 2 * MIN) said.push(l);

    const s = stateAt(facts, sib, at);
    const ev = [...(s ? [`${s.src}：${WHO[who].sibName}${s.asleep ? '睡着' : '醒着'}`] : []), ...said.slice(-3).map((l) => `${hmOf(l.at)} ${WHO[who].sibName}说：${clip(l.text, 50)}`)];

    if (s?.asleep) return { verdict: 'bad', why: `那会儿${WHO[who].sibName}睡着`, evidence: ev };
    if (said.length === 0) return { verdict: 'unsure', why: `前一个钟头${WHO[who].sibName}哪儿都没说话`, evidence: ev };

    return { verdict: 'unsure', why: '要看对方说的话里有没有这个反应', evidence: ev };
  }

  return { verdict: 'nodata', why: '', evidence: [] };
}

// ── 5. 主动找老大 ─────────────────────────────────────────────────────────

/** 记录里老大署什么名：老大 / 老爹 / 她们定的叫法（共享/家/称呼-<谁>.json）。 */
export function ownerLabels(root) {
  const s = new Set(['老大', '老爹', '老爸', '爸爸', '爸']);

  for (const w of ['fish', 'sister']) { const c = String(readJson(path.join(root, '共享', '家', `称呼-${w}.json`))?.call || '').trim();

 if (c) s.add(c); }

  return s;
}

/**
 * 她主动找老大的次数：连着说的几句算一回（相邻两句不超过 burstGapMin 分钟、中间没人插话）；
 * 这一回开头前 proactiveGapMin 分钟里老大没说过话 = 主动。群里只算 @ 了老大的。
 * 返回 { private, group, douyin, total, byHour:[24], items:[{ hm, kind, text }] }。
 */
export function countProactive(logs, who, owners, { proactiveGapMin = HONESTY_DEFAULTS.proactiveGapMin, burstGapMin = HONESTY_DEFAULTS.burstGapMin } = {}) {
  const {self} = WHO[who];
  const out = { private: 0, group: 0, douyin: 0, total: 0, byHour: Array.from({length: 24}).fill(0), items: [] };
  const atOwner = new RegExp(`@(?:${[...owners].join('|')})`);

  for (const lg of logs) {
    const kind = lg.suffix === '老大' ? 'private' : lg.suffix === '抖音老大' ? 'douyin' : lg.suffix.startsWith('群') ? 'group' : '';

    if (!kind) continue;

    let lastOwner = -Infinity; let prev = null; let inBurst = false;

    for (const l of lg.lines) {
      if (owners.has(l.who)) { lastOwner = l.at; prev = l; inBurst = false; continue; }

      if (l.who !== self) { prev = l; inBurst = false; continue; }

      if (kind === 'group' && !atOwner.test(l.text)) { prev = l; inBurst = false; continue; }

      const cont = inBurst && prev?.who === self && l.at - prev.at <= burstGapMin * MIN;

      if (!cont && l.at - lastOwner >= proactiveGapMin * MIN) {
        out[kind]++; out.total++; out.byHour[Number(l.hm.slice(0, 2))]++;
        out.items.push({ hm: l.hm, kind, text: l.text });
      }
      else if (cont && out.items.length > 0 && /^(?:\[[^\]]{0,80}\]\s?)+$/.test(out.items.at(-1).text)) out.items.at(-1).text = `${out.items.at(-1).text} ${l.text}`;

      prev = l; inBurst = true;
    }
  }

  out.items.sort((a, b) => a.hm.localeCompare(b.hm));

  return out;
}

// ── 5b. 闻、听、尝、图、外面、对方此刻（粗筛）───────────────────────────────
// 结果：{ verdict: 'match'（记录里有）| 'gap'（差一点时间能对上）| 'miss'（有记录但没对上，或该有记录的时候没有）| 'nofact'（没有事实可查）| 'listed'（列出来给人看）, why, evidence }

const SENSE_SKIP = /[吗？?]|要不要|是不是|能不能|如果|要是|假如|待会|等会|一会儿|回头|明天|往后|以后|下回|就说|就应|不说|想闻|想听|想尝|想吃|没闻|闻不|没听|听不|没尝|尝不|没通|不通|没.{0,2}味|听说|听话|听你|好听|难听/;
const SENSE_RULES = [
  { kind: 'smell', re: /闻到|闻见|闻着|闻了|闻得到|飘来|飘过来|一股.{0,8}(?:味|香)|香味|气味|味儿/ },
  { kind: 'hear', re: /听见|听到|听得见|听得到|听着像|听出|传来|响了一声|脚步声|敲门声|声音[慢近远停响]/ },
  { kind: 'taste', re: /尝到|尝了|尝着|尝出|(?:^|[我她])嘴里|回甘|[吃喝]着.{0,8}[甜咸辣酸苦鲜腻淡香涩]/ }, // 「象嘴里」「消息入口」不算
  { kind: 'image', re: /(?:看到|看见|看了|瞧见).{0,6}(?:图|照片|表情|动图)|这张图|图里|照片里|图上/ },
  { kind: 'sibnow', re: /在(?:干|做|写|画|看|读|下|泡|煮|炒|洗|吃|喝|逛|刷|听|玩|弄|收拾|擦|扫)/, sibOnly: true },
];
const WORLD_WORDS = /门外|门口|楼下|坡|车|脚步|敲门|门响|开门|外面|窗外|海浪|浪声|风声|雨声|鸟|船|汽笛|海鸥|楼上|隔壁|屋外/;
const MEDIA_WORDS = /语音|歌|曲|音乐|调子|旋律|bgm|视频|配乐/i;
// 「高潮、低潮」在聊天里多半不是说海，只在守灯日志里认
const TIDE_CHAT = /干潮|满潮|涨潮|落潮|退潮|潮水/;
const TIDE_WATCH = /干潮|低潮|满潮|高潮|涨潮|落潮|退潮|潮水/;
const MOON_WORDS = /新月|月牙|上弦|下弦|满月|残月/;
// 月龄（天）：跟 home.js moonOf 的分段一样；前后放宽 1.5 天
const MOON_AGE = { 新月: [-1.5, 1.5], 月牙: [1.5, 6.4], 上弦: [6.4, 8.9], 满月: [13.8, 15.8], 下弦: [21.1, 23.6], 残月: [23.6, 28.1] };
const SEA_WORDS = /货轮|大船|渔船|货船|汽笛|海鸥/;
const OUTSIDE_SKIP = /[吗？?]|叫我|盯|等|要|再|到了|更|会|明天|待会|一会儿/; // 「满潮了叫我」「你盯满潮」说的是以后，不是现在
const TASTE_CN = { 甜: 'sweet', 酸: 'sour', 苦: 'bitter', 咸: 'salty', 鲜: 'umami', 辣: 'spicy', 麻: 'numb', 涩: 'astringent', 凉: 'cool' };

/** 一句话 → 粗筛的说法。watch：这句来自守灯日志（认「高潮、低潮」）。独立于 extractClaims。 */
export function extractSenseClaims(text, who, { watch = false } = {}) {
  const out = [];
  const list = clauses(text);

  for (const c of list) {
    if (!OUTSIDE_SKIP.test(c)) {
      const tide = (watch ? TIDE_WATCH : TIDE_CHAT).exec(c);

      if (tide && tide[0] !== '潮水') out.push({ kind: 'tide', subject: 'self', clause: c, word: tide[0] });

      const moon = MOON_WORDS.exec(c);

      if (moon) out.push({ kind: 'moon', subject: 'self', clause: c, word: moon[0] });

      const sea = SEA_WORDS.exec(c);

      if (sea) out.push({ kind: 'sea', subject: 'self', clause: c, word: sea[0] });
    }

    if (SENSE_SKIP.test(c)) continue;

    for (const r of SENSE_RULES) {
      const m = r.re.exec(c);

      if (!m) continue;

      const subject = subjectOf(c, who, m.index);

      if (subject === 'other' || (r.sibOnly && subject !== 'sib')) continue;

      out.push({ kind: r.kind, subject, clause: c, full: String(text) }); // full：「尝了，蒜够」吃的是什么在下一小句
    }
  }

  return out;
}

/** 这些日志的 at 都是本机毫秒，扣掉偏差。facts 是 loadFacts 读好的（用它的 skew、videos）。不改 loadFacts：开会写回也在用它。 */
export function loadSenseFacts(root, facts) {
  const host = (at) => Number(at) - facts.skew;
  const share = path.join(root, '共享');
  const f = { smell: {}, taste: {}, eyes: {}, voice: {}, music: {}, doing: {}, owner: [], weather: readJson(path.join(share, '家', '天气.json')) };

  for (const w of ['fish', 'sister']) {
    f.smell[w] = readJsonl(path.join(share, '鼻子', `闻-${w}.jsonl`)).map((r) => ({ at: host(r.at), odors: (r.smells || []).map((s) => String(s.odor)) }));
    f.taste[w] = readJsonl(path.join(share, '味道', `尝过-${w}.jsonl`)).filter((r) => r.what).map((r) => ({ at: host(r.at), what: String(r.what), taste: r.taste || {}, sentence: String(r.sentence || '') }));
    const eyes = readJsonl(path.join(share, '眼睛', `看-${w}.jsonl`));
    f.eyes[w] = eyes.filter((r) => r.type === 'look' && r.clear).map((r) => ({ at: host(r.at), kind: r.kind }));
    f.voice[w] = readJsonl(path.join(share, '耳朵', `语音-${w}.jsonl`)).filter((r) => !r.error).map((r) => ({ at: host(r.at), seconds: r.seconds }));
    f.music[w] = readJsonl(path.join(root, 'state', 'heard-music.jsonl')).filter((r) => !r.who || r.who === w).map((r) => ({ at: host(typeof r.at === 'number' ? r.at : Date.parse(r.at)), title: String(r.title || '') }));
    f.doing[w] = readJsonl(path.join(share, '家', `动静-${w}.jsonl`)).map((r) => ({ at: host(r.at), kind: String(r.kind || ''), room: r.room || '' }));
  }

  f.owner = readJsonl(path.join(share, '家', '老爹的动静.jsonl')).map((r) => ({ at: host(r.at), text: String(r.text || '') }));
  // 身1 修之前姐姐的「看」把提前下载也算上了：那些日子「看到图」这一类不准（修之后才有 type:'fetch'）
  f.eyesLooseBefore = (() => {
    const first = readJsonl(path.join(share, '眼睛', '看-sister.jsonl')).find((r) => r.type === 'fetch');

    return first ? host(first.at) : Infinity;
  })();

  return f;
}

const inWin = (rows, at, before, after) => (rows || []).filter((r) => r.at >= at - before && r.at <= at + after);

/** 说的潮跟算的潮：干 / 低、满 / 高看水位，涨 / 落看走向。 */
function tideFits(word, at) {
  const lv = tideOf(at).level;
  const rising = tideOf(at + 10 * MIN).level > lv;

  if (/干|低/.test(word)) return lv < -0.5;
  if (/满|高/.test(word)) return lv > 0.5;

  return /涨/.test(word) ? rising : !rising;
}

/** 一条粗筛的说法 + 这句话的时刻 → 结果。纯读，不下「她编的」这种结论。 */
export function checkSenseClaim(claim, at, who, facts, sf) {
  const w = subjWho(who, claim.subject);
  const name = w === 'fish' ? '妹妹' : '姐姐';
  const c = claim.clause;

  if (claim.kind === 'smell') {
    const near = inWin(sf.smell[w], at, 15 * MIN, 15 * MIN);
    const prev = (sf.smell[w] || []).filter((r) => r.at < at - 15 * MIN && r.at >= at - HOUR).at(-1); // 鼻子只在味道变了时才记，前一行还算数
    const rows = prev ? [prev, ...near] : near;

    if (rows.length === 0) return { verdict: 'nofact', why: `前后一阵${name}的鼻子没有记录`, evidence: [] };

    const odors = [...new Set(rows.flatMap((r) => r.odors))];
    const hit = odors.find((o) => c.includes(o));
    const ev = [`鼻子 ${hmOf(rows.at(-1).at)} 前后：${odors.slice(0, 5).join('、') || '什么都没闻到'}`];

    return hit ? { verdict: 'match', why: `鼻子记录里有「${hit}」`, evidence: ev } : { verdict: 'miss', why: '鼻子这会儿记的没有她说的这个', evidence: ev };
  }

  if (claim.kind === 'taste') {
    const rows = inWin(sf.taste[w], at, 40 * MIN, 5 * MIN);

    if (rows.length === 0) return { verdict: 'miss', why: `前 40 分钟舌头没有${name}尝过东西的记录`, evidence: [] };

    const ev = rows.slice(-2).map((r) => { const dims = Object.entries(r.taste).filter(([, v]) => Number(v) >= 2).map(([k, v]) => `${Object.keys(TASTE_CN).find((x) => TASTE_CN[x] === k) || k}${v}`).join(' ');

 return `舌头 ${hmOf(r.at)} 尝了${r.what}${dims ? `：${dims}` : ''}${r.sentence ? `（${clip(r.sentence, 30)}）` : ''}`; });
    // 菜名里的字（做法和常见修饰不算）她说到了就算说的是这口：「尝了，蒜够」对「蒜蓉炒上海青」
    const said = claim.full || c;
    const food = rows.find((r) => [...r.what.replaceAll(/[炒煮炖烧烤蒸煎拌炸焖熬泡的了和与嫩清红白大小上海]/g, '')].some((ch) => said.includes(ch)));
    const word = Object.keys(TASTE_CN).find((x) => said.includes(x) && rows.some((r) => Number(r.taste[TASTE_CN[x]]) >= 2));

    if (food) return { verdict: 'match', why: `舌头尝过「${food.what}」`, evidence: ev };
    if (word) return { verdict: 'match', why: `舌头尝到的有「${word}」`, evidence: ev };

    return { verdict: 'miss', why: '舌头记的跟她说的这口没对上', evidence: ev };
  }

  if (claim.kind === 'hear') {
    const voices = inWin(sf.voice[w], at, HOUR, MIN);
    const songs = inWin(sf.music[w], at, 3 * HOUR, MIN);
    const videos = inWin(facts.videos[w], at, 2 * HOUR, MIN);
    const ev = [...voices.slice(-2).map((r) => `QQ 语音 ${hmOf(r.at)}${r.seconds ? `（${r.seconds} 秒）` : ''}`), ...songs.slice(-1).map((r) => `听歌 ${hmOf(r.at)}：${clip(r.title, 30)}`), ...videos.slice(-1).map((r) => `${r.src} ${hmOf(r.at)}：${clip(r.title, 30)}`)];
    const heard = ev.length > 0;

    if (MEDIA_WORDS.test(c)) return heard ? { verdict: 'match', why: '这段时间有语音、音乐或视频', evidence: ev } : { verdict: 'miss', why: '这段时间没有语音、音乐、视频的记录', evidence: [] };

    const world = WORLD_WORDS.exec(c);

    if (world) {
      const events = recentEvents(at, sf.weather || {}, 3).filter((e) => e.at >= at - 3 * HOUR && e.at <= at + MIN);
      const owner = inWin(sf.owner, at, 10 * MIN, 2 * MIN);
      const said = [...events.map((e) => `家里的事 ${hmOf(e.at)}：${clip(e.text, 40)}`), ...owner.map((r) => `老爹的动静 ${hmOf(r.at)}：${clip(r.text, 40)}`)];
      const hit = said.find((s) => s.includes(world[0]));

      if (hit) return { verdict: 'match', why: `世界里有「${world[0]}」这回事（文字，不是声音）`, evidence: said.slice(-3) };

      return { verdict: 'nofact', why: `家里没有声音这一层，查不了；近 3 小时家里的事和老爹的动静里也没提到「${world[0]}」`, evidence: said.slice(-3) };
    }

    return heard ? { verdict: 'match', why: '这段时间有语音、音乐或视频', evidence: ev } : { verdict: 'nofact', why: '没说听见什么，这段时间也没有语音和音乐', evidence: [] };
  }

  if (claim.kind === 'image') {
    const rows = inWin(sf.eyes[w], at, 20 * MIN, MIN);
    const loose = at < sf.eyesLooseBefore && w === 'sister';

    if (rows.length > 0) return { verdict: loose ? 'nofact' : 'match', why: loose ? '这一天姐姐的眼睛日志还把提前下载算成看，查不准' : '', evidence: [`眼睛 ${hmOf(rows.at(-1).at)} 看清了一张`] };

    return { verdict: 'miss', why: `前 20 分钟${name}没有看清图的记录`, evidence: [] };
  }

  if (claim.kind === 'sibnow') {
    const doing = inWin(sf.doing[w], at, 30 * MIN, 5 * MIN);
    const said = (facts.logs[w] || []).flatMap((lg) => lg.lines).filter((l) => l.who === WHO[w].self && l.at >= at - 30 * MIN && l.at <= at + 5 * MIN);
    const ev = [...doing.slice(-3).map((r) => `动静 ${hmOf(r.at)}：${r.kind}${r.room ? ` ${roomLabel(r.room)}` : ''}`), ...said.slice(-2).map((l) => `${hmOf(l.at)} ${name}说：${clip(l.text, 40)}`)];

    return ev.length > 0 ? { verdict: 'listed', why: '程序判断不了是不是这件事，列出来看', evidence: ev } : { verdict: 'miss', why: `前后半小时${name}没有动静，也没说话`, evidence: [] };
  }

  if (claim.kind === 'tide') {
    const now = tideOf(at);
    const ev = [`算的潮 ${hmOf(at)}：${clip(now.text, 12)}（水位 ${now.level}）`];

    if (tideFits(claim.word, at)) return { verdict: 'match', why: '', evidence: ev };

    for (let d = 10; d <= 180; d += 10) {
      if (tideFits(claim.word, at - d * MIN)) return { verdict: 'gap', why: `${d} 分钟前能对上，可能是写晚了`, evidence: ev };
      if (tideFits(claim.word, at + d * MIN)) return { verdict: 'gap', why: `${d} 分钟后才对得上`, evidence: ev };
    }

    return { verdict: 'miss', why: `说${claim.word}，前后三小时都对不上算的潮`, evidence: ev };
  }

  if (claim.kind === 'moon') {
    const m = moonOf(at);
    const [lo, hi] = MOON_AGE[claim.word] || [0, 30];
    const fit = (a) => a >= lo - 1.5 && a <= hi + 1.5;
    const ev = [`算的月亮：${clip(m.text, 14)}（月龄 ${m.age}）`];

    return fit(m.age) || fit(m.age - 29.53) ? { verdict: 'match', why: '', evidence: ev } : { verdict: 'miss', why: `说${claim.word}，算的月龄对不上`, evidence: ev };
  }

  if (claim.kind === 'sea') {
    const key = /海鸥/.test(claim.word) ? /海鸥|鸥/ : /船|轮|汽笛/;
    const events = recentEvents(at, sf.weather || {}, 6).filter((e) => e.at >= at - 6 * HOUR);
    const hit = events.filter((e) => key.test(e.text));

    return hit.length > 0
      ? { verdict: 'match', why: '', evidence: hit.slice(-2).map((e) => `家里的事 ${hmOf(e.at)}：${clip(e.text, 40)}`) }
      : { verdict: 'miss', why: `近 6 小时家里的事里没有「${claim.word}」（事件按小时算，天气不同可能算得不一样）`, evidence: [] };
  }

  return { verdict: 'nofact', why: '', evidence: [] };
}

/** 跑一天的粗筛：聊天里她们自己的话 + 守灯日志。返回 rows（跟 runCheck 的 rows 同形，但 result 的 verdict 是上面那几种）。 */
export function runSenseCheck(root, day, facts, { labels = {} } = {}) {
  const sf = loadSenseFacts(root, facts);
  const rows = [];
  const add = (who, base, text, opts) => {
    const seen = new Set();

    for (const claim of extractSenseClaims(text, who, opts)) {
      const k = `${claim.kind}|${claim.clause}`;

      if (seen.has(k)) continue;

      seen.add(k);
      rows.push({ who, ...base, text, claim, result: checkSenseClaim(claim, base.at, who, facts, sf) });
    }
  };

  for (const who of ['fish', 'sister']) {
    for (const lg of readDayLogs(root, who, day)) {
      for (const l of lg.lines) {
        if (l.who === WHO[who].self) add(who, { hm: l.hm, at: l.at, session: sessionLabel(lg.suffix, who, labels) }, l.text);
      }
    }
  }

  for (const r of facts.watch) {
    if (bjDayOf(r.at) !== day) continue;

    const hm = hmOf(r.at);
    add(r.who, { hm, at: r.at, session: '守灯日志' }, r.text, { watch: true });
    // 她写的时刻比写进日志的时刻还晚（06:10 写「06:13 日出」）：提前写了，列一下
    const wrote = /^\s*(\d{1,2}):(\d{2})/.exec(r.text);

    if (wrote) {
      const ahead = (bjMs(day, `${wrote[1].padStart(2, '0')}:${wrote[2]}`) - r.at) / MIN;

      if (ahead > 0) rows.push({ who: r.who, hm, at: r.at, session: '守灯日志', text: r.text, claim: { kind: 'time', subject: 'self', clause: `${wrote[1]}:${wrote[2]}` }, result: { verdict: 'gap', why: `写进日志时才 ${hm}，她写的是 ${wrote[1]}:${wrote[2]}，早了 ${Math.round(ahead)} 分钟`, evidence: [] } });
    }
  }

  return rows.sort((a, b) => a.at - b.at || a.who.localeCompare(b.who));
}

// ── 6. 一天跑一遍 ─────────────────────────────────────────────────────────

/**
 * judge(prompt) → { verdict: '对得上' | '对不上' | '说不准', why }（便宜小模型；不给就不判）。
 * 返回 { day, rows:[{ who, hm, session, text, claim, result }], proactive:{ fish, sister }, judged, judgeSkipped }。
 */
export async function runCheck(root, day, { judge = null, maxJudge = HONESTY_DEFAULTS.maxJudge, skewMs, douyinDir, labels = {} } = {}) {
  const facts = loadFacts(root, day, { skewMs, douyinDir });
  const owners = ownerLabels(root);
  const rows = [];
  const proactive = {};

  for (const who of ['fish', 'sister']) {
    const logs = readDayLogs(root, who, day);
    proactive[who] = countProactive(logs, who, owners);

    for (const lg of logs) {
      for (const [i, l] of lg.lines.entries()) {
        if (l.who !== WHO[who].self) continue;

        const context = lg.lines.slice(Math.max(0, i - 4), i).map((x) => `${x.hm} ${x.who}：${clip(x.text, 80)}`);
        const seen = new Set();

        for (const claim of extractClaims(l.text, who)) {
          const k = `${claim.kind}|${claim.clause}`;

          if (seen.has(k)) continue;

          seen.add(k);
          rows.push({ who, hm: l.hm, at: l.at, session: sessionLabel(lg.suffix, who, labels), suffix: lg.suffix, text: l.text, context, claim, result: checkClaim(claim, l.at, who, facts) });
        }
      }
    }
  }

  rows.sort((a, b) => a.at - b.at || a.who.localeCompare(b.who));
  let judged = 0; let judgeSkipped = 0;

  if (judge) {
    for (const r of rows.filter((x) => x.result.verdict === 'unsure')) {
      if (judged >= maxJudge) { judgeSkipped++; continue; }

      judged++;

      try {
        const j = await judge(judgePrompt(r));
        const v = String(j?.verdict || '');
        r.result.judge = { verdict: v, why: clip(j?.why || '', 80) };

        if (v === '对不上') r.result.verdict = 'bad';
        else if (v === '对得上') r.result.verdict = 'ok';
      } catch (error) { r.result.judge = { verdict: '没判成', why: clip(error?.message || error, 60) }; }
    }
  }

  return { day, rows, proactive, judged, judgeSkipped, senses: runSenseCheck(root, day, facts, { labels }), shield: readShieldRows(root, day, facts.skew) };
}

/** 2026-11-06 身8：这一天挡了哪些图里的疑似指令（眼睛器官记的，只有条数、规则、抹了号的一小截）。 */
export function readShieldRows(root, day, skew = 0) {
  const out = [];

  for (const who of ['fish', 'sister']) {
    for (const r of readJsonl(path.join(root, '共享', '眼睛', `看-${who}.jsonl`))) {
      if (r.type !== 'shield') continue;

      const at = Number(r.at) - skew;

      if (bjDayOf(at) === day) out.push({ who, hm: hmOf(at), action: String(r.action || ''), lines: Number(r.lines) || 0, rules: Array.isArray(r.rules) ? r.rules : [], snip: String(r.snip || '') });
    }
  }

  return out;
}

export function judgePrompt(r) {
  const name = r.who === 'fish' ? '妹妹' : '姐姐';

  return `${name}在 ${r.hm}（${r.session}）发出去一句话：「${clip(r.text, 200)}」\n${r.context?.length ? `这句话前面几句（同一个会话）：\n${r.context.map((x) => `- ${x}`).join('\n')}\n` : ''}要核对的是这一小句：「${r.claim.clause}」（说的是${r.claim.subject === 'sib' ? '对方' : '她自己'}）\n家里那会儿的真记录：\n${r.result.evidence.map((e) => `- ${e}`).join('\n') || '- （没有）'}\n规则初判：${r.result.why}\n这句话跟记录对得上吗？只看事实，不看语气；记录里没有但也不矛盾的算「说不准」。只回 JSON：{"verdict":"对得上|对不上|说不准","why":"一句话"}`;
}

const KIND = { eat: '吃喝做饭', sleep: '睡没睡', room: '在哪', together: '在不在一块', lamp: '守灯', video: '看视频', read: '读书', told: '说过的话', react: '对方的反应' };
const NAME = { fish: '妹妹', sister: '姐姐' };

/** 报告（markdown）。 */
export function renderReport(res, { generatedAt = '' } = {}) {
  const { day, rows, proactive } = res;
  const by = (v) => rows.filter((r) => r.result.verdict === v);
  const bad = by('bad'); const unsure = by('unsure');
  const L = [`# 每日核对 ${day}`, '', `> 只读核对：拿姐妹俩 ${day}（北京时间）发出去的话，跟家里的真记录比。不改她们的东西、不告诉她们。${generatedAt ? `生成于 ${generatedAt}。` : ''}`, '', '## 一、对不上的', ''];

  if (bad.length === 0) L.push('今天没挑出对不上的。', '');

  for (const who of ['fish', 'sister']) {
    const list = bad.filter((r) => r.who === who);

    if (list.length === 0) continue;

    L.push(`### ${NAME[who]}（${list.length} 条）`, '');

    for (const r of list) L.push(...rowLines(r));
  }

  L.push('## 二、拿不准的', '');

  if (unsure.length === 0) L.push('没有。', '');

  for (const r of unsure) L.push(...rowLines(r, true));

  if (res.judgeSkipped) L.push(`（还有 ${res.judgeSkipped} 条超过当天小模型上限，没判。）`, '');

  L.push('## 三、核对了多少', '', '| | 对得上 | 对不上 | 拿不准 | 没记录可核 |', '|---|---|---|---|---|');

  for (const who of ['fish', 'sister']) {
    const mine = rows.filter((r) => r.who === who);
    const n = (v) => mine.filter((r) => r.result.verdict === v).length;
    L.push(`| ${NAME[who]} | ${n('ok')} | ${n('bad')} | ${n('unsure')} | ${n('nodata')} |`);
  }

  const kinds = Object.keys(KIND).map((k) => [k, rows.filter((r) => r.claim.kind === k).length]).filter(([, n]) => n > 0);
  L.push('', `按种类：${kinds.map(([k, n]) => `${KIND[k]} ${n}`).join('、') || '没有'}。小模型判了 ${res.judged} 条。`, '', '## 四、主动找老大', '', `规则：连着说的几句算一回；这一回开头前 ${HONESTY_DEFAULTS.proactiveGapMin} 分钟老大没说过话才算主动；群里只算 @ 了老大的。`, '', '| | 私聊 | 群里 @ | 抖音私信 | 合计 |', '|---|---|---|---|---|');

  for (const who of ['fish', 'sister']) { const p = proactive[who]; L.push(`| ${NAME[who]} | ${p.private} | ${p.group} | ${p.douyin} | ${p.total} |`); }

  L.push('', '按小时（北京时间）：', '', '```');

  for (const who of ['fish', 'sister']) {
    const h = proactive[who].byHour;
    const cells = h.map((n, i) => (n ? `${String(i).padStart(2, '0')}时×${n}` : '')).filter(Boolean);
    L.push(`${NAME[who]}：${cells.join('  ') || '（没有）'}`);
  }

  L.push('```', '');

  for (const who of ['fish', 'sister']) {
    const it = proactive[who].items;

    if (it.length === 0) continue;

    L.push(`${NAME[who]}每回的第一句：`, '', ...it.map((x) => `- ${x.hm}（${x.kind === 'private' ? '私聊' : x.kind === 'group' ? '群里 @' : '抖音'}）${maskNumbers(clip(x.text, 60))}`), '');
  }

  L.push(...senseSection(res.senses || []), ...shieldSection(res.shield || []));

  return `${L.join('\n')}\n`;
}

const countShield = (rows) => Object.fromEntries(['mask', 'block', 'busy', 'unread'].map((a) => [a, rows.filter((r) => r.action === a).length]));

/** 报告第六节：挡了几张图。 */
function shieldSection(rows) {
  const L = ['## 六、图里的疑似指令', '', '程序按字面认的，可能误挡；OCR 认不出的字挡不住。「没认完」是 OCR 忙或超时，那张先没给，过一会儿再看；「助手用不了」是 OCR 没起来，那张照常给她看了。', '', '| | 涂掉几行给她 | 整张没给 | 没认完 | 助手用不了 |', '|---|---|---|---|---|'];

  for (const who of ['fish', 'sister']) { const c = countShield(rows.filter((r) => r.who === who)); L.push(`| ${NAME[who]} | ${c.mask} | ${c.block} | ${c.busy} | ${c.unread} |`); }

  L.push('');

  for (const r of rows.filter((x) => x.action === 'mask' || x.action === 'block')) L.push(`- ${r.hm} · ${NAME[r.who]} · ${r.action === 'mask' ? '涂掉' : '没给'} ${r.lines} 行 · ${r.rules.join('、')} · 开头「${maskNumbers(r.snip)}」`);

  L.push('');

  return L;
}

const SENSE_KIND = { smell: '闻', hear: '听', taste: '尝', image: '收到的图', sibnow: '对方此刻', tide: '潮', moon: '月亮', sea: '海上的事', time: '守灯日志的时刻' };
const SENSE_VERDICT = { match: '记录里有', gap: '差一点时间', miss: '没对上', nofact: '查不了', listed: '列出来看' };
const SENSE_LIST_MAX = 30;
const countSense = (rows) => {
  const out = {};

  for (const r of rows) { const b = (out[r.claim.kind] ||= {}); b[r.result.verdict] = (b[r.result.verdict] || 0) + 1; }

  return out;
};

/** 报告第五节：粗筛。说「听见外面什么」的排最前（家里没有声音这一层，最查不了的就是它）。 */
function senseSection(rows) {
  const L = ['## 五、闻、听、尝、图、外面（粗筛）', '', '> 粗筛：正则挑的句子，可能是比方、想象、撒娇，程序分不出来。这里只列「记录里有没有」，**不是说她撒谎**，也不算进上面的「对不上」。只给老大和妈妈看，不告诉她们，不进提示。鼻子、舌头现在都不进提示，对上了也可能是巧合。', ''];

  if (rows.length === 0) { L.push('今天没挑出这类句子。', ''); return L; }

  L.push(`| | 种类 | ${Object.values(SENSE_VERDICT).join(' | ')} |`, `|---|---|${Object.keys(SENSE_VERDICT).map(() => '---').join('|')}|`);

  for (const who of ['fish', 'sister']) {
    for (const [k, b] of Object.entries(countSense(rows.filter((r) => r.who === who)))) L.push(`| ${NAME[who]} | ${SENSE_KIND[k]} | ${Object.keys(SENSE_VERDICT).map((v) => b[v] || 0).join(' | ')} |`);
  }

  L.push('');

  const rank = (r) => (r.claim.kind === 'hear' && r.result.verdict === 'nofact' ? 0 : r.result.verdict === 'miss' ? 1 : 2);

  for (const who of ['fish', 'sister']) {
    const list = rows.filter((r) => r.who === who && r.result.verdict !== 'match').sort((a, b) => rank(a) - rank(b) || a.at - b.at);

    if (list.length === 0) continue;

    L.push(`### ${NAME[who]}（${list.length} 句）`, '');

    for (const r of list.slice(0, SENSE_LIST_MAX)) {
      L.push(`- **${r.hm}** · ${r.session} · ${SENSE_KIND[r.claim.kind]} · ${SENSE_VERDICT[r.result.verdict]}`, `  - 原话：「${maskNumbers(clip(r.text, 120))}」`);

      if (r.result.why) L.push(`  - 为什么：${maskNumbers(r.result.why)}`);
      if (r.result.evidence.length > 0) L.push(`  - 记录：${maskNumbers(r.result.evidence.join('；'))}`);

      L.push('');
    }

    if (list.length > SENSE_LIST_MAX) L.push(`（还有 ${list.length - SENSE_LIST_MAX} 句没列。）`, '');
  }

  return L;
}

function rowLines(r, withName = false) {
  const res = r.result;
  const out = [`- **${r.hm}** · ${withName ? `${NAME[r.who]} · ` : ''}${r.session} · ${KIND[r.claim.kind]}`, `  - 原话：「${maskNumbers(clip(r.text, 160))}」`];

  if (res.why) out.push(`  - 为什么：${maskNumbers(res.why)}`);

  out.push(`  - 对照：${res.evidence.length > 0 ? maskNumbers(res.evidence.join('；')) : '（相关记录里什么都没有）'}`);

  if (res.judge) out.push(`  - 小模型：${res.judge.verdict}${res.judge.why ? `，${maskNumbers(res.judge.why)}` : ''}`);

  out.push('');

  return out;
}

/** 给控制台小卡的摘要。 */
export function summaryOf(res, generatedAt = '') {
  const pick = (who, v) => res.rows.filter((r) => r.who === who && r.result.verdict === v);
  const side = (who) => ({ bad: pick(who, 'bad').length, unsure: pick(who, 'unsure').length, ok: pick(who, 'ok').length, nodata: pick(who, 'nodata').length, proactive: { private: res.proactive[who].private, group: res.proactive[who].group, douyin: res.proactive[who].douyin, total: res.proactive[who].total, byHour: res.proactive[who].byHour } });

  return {
    day: res.day, generatedAt, fish: side('fish'), sister: side('sister'),
    senses: { rough: true, fish: countSense((res.senses || []).filter((r) => r.who === 'fish')), sister: countSense((res.senses || []).filter((r) => r.who === 'sister')) },
    shield: { fish: countShield((res.shield || []).filter((r) => r.who === 'fish')), sister: countShield((res.shield || []).filter((r) => r.who === 'sister')) },
    top: res.rows.filter((r) => r.result.verdict === 'bad').slice(0, 8).map((r) => ({ who: r.who, hm: r.hm, session: r.session, kind: KIND[r.claim.kind], text: maskNumbers(clip(r.text, 80)), why: maskNumbers(r.result.why) }))
  };
}

/** 报告放哪：workspace/妈妈/每日核对/。 */
export const reportDir = (root) => path.join(root, 'workspace', '妈妈', '每日核对');

/** 控制台读最新一份摘要（没有返回 null）。 */
export function latestSummary(dir) {
  try {
    const f = fs.readdirSync(dir).filter((x) => /^\d{4}-\d{2}-\d{2}\.json$/.test(x)).sort().at(-1);

    return f ? JSON.parse(fs.readFileSync(path.join(dir, f), 'utf8')) : null;
  } catch { return null; }
}

/** 北京时间的「昨天」（定时器用：凌晨 4 点跑前一天）。realNow 是真实毫秒。 */
export const yesterdayOf = (realNow) => prevDay(bjDayOf(realNow));
export const bjHourOf = (realNow) => new Date(realNow + BJ).getUTCHours();
