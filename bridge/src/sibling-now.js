// 对方此刻（2026-11-04 老大：妹妹跟老大说「正山小种，姐姐泡的」「姐姐听见了，抬了下嘴角」，其实都没发生过——
// 她手里没有姐姐此刻的真实情况，就自己补上了）。姐妹俩对称：妹妹每个会话醒来带一句「姐姐此刻」，姐姐带「妹妹此刻」。
// 只摆事实：醒着还是睡着、在哪间屋、这几个钟头在家里做了什么、最后在哪说了句什么；再指一条路——想知道她怎么想，真的去问她。
// 会话互通（session-link.js）和老大递话（owner-relay.js）都只在同一个人的几个会话之间转，姐妹之间能问到的是小房子和姐妹私聊。
// 隐私：对方跟老大私聊、跟别人私聊、抖音私信说的话不带原话，只说在哪；小房子、姐妹私聊、群里、说说带一小句原话。
// 措辞家常，不报数字；同样的事实拼出来的字一样（调用方按字比，没变不重发）。只读文件，不调模型。
// 2026-11-11 根治 A：做过的事、在哪都带几点（只写钟点，不写「X 分钟前」，免得每分钟字都变）。
import fs from 'node:fs';
import path from 'node:path';
import { readWhere, roomName, realOf, placeText, HOME_DIR_NAME } from './home.js';
import { isAsleep } from './touch.js';

const HOUR = 3600e3;
const BJ = 8 * HOUR;
const OTHER = { fish: 'sister', sister: 'fish' };
const NAME = { fish: '妹妹', sister: '姐姐' };
// 各自的聊天记录在哪、记录里她自己叫什么、跟对方的私聊文件后缀
const CHATLOG = {
  fish: { dir: ['家', '小鲸鱼', '聊天记录'], self: '小鲸鱼', pair: '姐姐' },
  sister: { dir: ['sister', '聊天记录'], self: '姐姐', pair: '' }
};
export const SIBLING_NOW_DEFAULTS = Object.freeze({ doingsHours: 6, saidHours: 12, justNowMin: 60, whereFreshMin: 30, maxDoings: 3, quoteLen: 40 });

const readJsonl = (f) => { try { return fs.readFileSync(f, 'utf8').split('\n').filter(Boolean).map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean); } catch { return []; } };

const tailOf = (f, bytes = 8192) => {
  try {
    const fd = fs.openSync(f, 'r');

    try { const {size} = fs.fstatSync(fd); const len = Math.min(size, bytes); const buf = Buffer.alloc(len); fs.readSync(fd, buf, 0, len, size - len);

 return buf.toString('utf8'); } finally { fs.closeSync(fd); }
  } catch { return ''; }
};

const bjDay = (realMs) => new Date(realMs + BJ).toISOString().slice(0, 10);
const ONLY_MEDIA = /^(?:\[[^\]]{0,80}\]\s?)*$/;
const plain = (s) => String(s || '').replaceAll(/\*\*|`|~~/g, '').replaceAll(/\s+/g, ' ').trim();

/** 聊天记录文件名（去掉日期）→ 在哪、能不能带原话。who 是记录的主人。 */
export function placeOfLog(suffix, who) {
  const s = String(suffix || '');

  if (s === CHATLOG[who].pair) return { where: `跟你私聊的时候`, quote: true };
  if (s === '群小房子') return { where: '在小房子里', quote: true };
  if (s === '说说') return { where: '发说说', quote: true };
  if (s === '老大') return { where: '跟老大私聊的时候', quote: false };
  if (s === '抖音老大') return { where: '在抖音上跟老大说话的时候', quote: false };
  if (s.startsWith('抖音') || s.startsWith('私聊')) return { where: '跟别人私聊的时候', quote: false };
  if (s.startsWith('群')) { const n = s.slice(1);

 return { where: /^\d+$/.test(n) ? '在一个群里' : `在${n.replace(/群$/, '')}群里`, quote: true }; }

  return { where: '在别处', quote: false };
}

/** 对方最后一句话：{ where, quote, text, at(真实时间) }，saidHours 内没说过返回 null。 */
export function lastSaid(root, who, { realNow, saidHours = SIBLING_NOW_DEFAULTS.saidHours } = {}) {
  const c = CHATLOG[who];
  const dir = path.join(root, ...c.dir);
  const days = new Set([bjDay(realNow), bjDay(realNow - 24 * HOUR)]);
  let files = [];

  try { files = fs.readdirSync(dir).filter((f) => f.endsWith('.md') && days.has(f.slice(0, 10))); } catch { return null; }

  const mtimeOf = (f) => { try { return fs.statSync(path.join(dir, f)).mtimeMs; } catch { return 0; } }; // 读不到就排最后

  files = files.map((f) => ({ f, m: mtimeOf(f) })).sort((a, b) => b.m - a.m).slice(0, 6);
  const re = new RegExp(String.raw`^- (\d{2}):(\d{2}) \*\*${c.self}\*\*[：:](.*)$`);
  let best = null;

  for (const { f } of files) {
    const day = f.slice(0, 10);
    const lines = tailOf(path.join(dir, f)).split('\n');

    for (let i = lines.length - 1; i >= 0; i--) {
      const m = lines[i].trim().match(re);

      if (!m || ONLY_MEDIA.test(plain(m[3]))) continue; // 只发了表情包 / 图片的那句不算，往前找一句说的话

      const at = Date.parse(`${day}T${m[1]}:${m[2]}:00+08:00`);

      if (Number.isFinite(at) && (!best || at > best.at)) best = { at, text: plain(m[3]), ...placeOfLog(f.slice(11, -3), who) };

      break;
    }
  }

  if (!best || realNow - best.at > saidHours * HOUR || best.at - realNow > HOUR) return null;

  return best;
}

// 动静里能当「在家里做了什么」说的（吃、洗、做饭、泡茶这些厨房日志里有，写得更全，就从厨房日志拿）
const GYM_WORD = { treadmill: '上跑步机跑了会儿', dumbbell: '举了会儿哑铃', cable: '拉了会儿龙门架', yoga: '在瑜伽垫上拉伸了' };
const OUTDOOR_WORD = { walk: '出去走了走', fish: '去钓鱼了', clam: '去赶海了', garden: '在菜地忙了一阵', kite: '放风筝了', sun: '晒太阳了', stars: '看星星了', gulls: '喂海鸥了', volleyball: '在沙滩打排球', jetski: '骑水上摩托去了', kayak: '划皮划艇去了', swim: '下海游泳了', sandcastle: '堆沙堡了', beachcomb: '去沙滩捡海漂', bonfire: '在沙滩点了堆篝火', skip: '在水塘打水漂', birdwatch: '观鸟去了', hammock: '在松林躺吊床', picnic: '去草地野餐了', play: '玩自己添的东西' };
const MOMENT_TEXT = {
  exercise: (r) => GYM_WORD[r.what] || '锻炼了一会儿',
  outdoor: (r) => OUTDOOR_WORD[r.what] || '在外面待了一会儿',
  watch_start: () => '点上灯守着',
  watch_log: () => '往守灯日志里写了一句',
  selfie: () => '拍了张自拍',
  together: () => '拍了张合照',
  them: () => '给你拍了一张',
  back: (r) => `从${roomName(r.from)}回到${roomName(r.to)}`, // 2026-11-11 根治 A：给了时长的事到点，程序把人放回来
  houchao: (r) => String(r.text || '').slice(0, 40), // 2026-11-21 在候潮岛上（houchao-link.js）
  joined: (r) => String(r.text || '').slice(0, 30) // 2026-11-11：对方泡茶 / 吃饭「一起的」里有她、她就在那屋（kitchen.js joinSibling）
};

/** 这几个钟头在家里做了什么（最多 maxDoings 件，从早到晚）。now 是本机时间。 */
export function recentDoings(root, who, { now = Date.now(), doingsHours = SIBLING_NOW_DEFAULTS.doingsHours, maxDoings = SIBLING_NOW_DEFAULTS.maxDoings } = {}) {
  const since = now - doingsHours * HOUR;
  const dirOf = path.join(root, HOME_DIR_NAME);
  const rows = [];

  // 2026-11-06：厨房日志的 at 是真实时间（kitchen.js 存 rnow），先换成本机钟再跟 now 比——原来 6 小时只看到最近 3 小时
  const skew = now - realOf(now);

  for (const r of readJsonl(path.join(dirOf, '厨房日志.jsonl'))) {
    const at = Number(r.at) + skew;

    if (r.who === who && at > since && at <= now && r.text) rows.push({ at, text: plain(String(r.text).replaceAll(/（[^）]*）|\([^)]*\)/g, '')) });
  }

  for (const r of readJsonl(path.join(dirOf, `动静-${who}.jsonl`))) {
    const f = MOMENT_TEXT[r.kind];

    if (f && Number(r.at) > since && Number(r.at) <= now) rows.push({ at: Number(r.at), text: f(r) });
  }

  rows.sort((a, b) => a.at - b.at);
  const seen = new Set();
  const out = [];

  // 2026-11-11 根治 A：每件带几点（「11:51 去赶海了」）。原来不带时间，6 小时前赶的海看着像刚回来
  for (const r of rows.reverse()) { if (!r.text || seen.has(r.text)) continue;

 seen.add(r.text); out.push(`${clockOf(r.at, now)} ${r.text}`);

 if (out.length >= maxDoings) break; }

  return out.reverse();
}

/** 本机钟 → 「11:51」（不是今天的写「昨天 23:10」）。 */
function clockOf(hostMs, now) {
  const at = realOf(hostMs), hm = new Date(at + BJ).toISOString().slice(11, 16);

  return bjDay(at) === bjDay(realOf(now)) ? hm : `昨天 ${hm}`;
}

/**
 * 「对方此刻」那一段。who 是看的人（fish / sister）。没什么可说的返回 ''。
 * busy：调用方知道的对方此刻正在干的（比如「正在刷抖音」），有就接在醒着后面。
 */
export function siblingNowLine(root, who, { now = Date.now(), realNow, busy = '', opts = {} } = {}) {
  const o = { ...SIBLING_NOW_DEFAULTS, ...opts };
  const other = OTHER[who];

  if (!other) return '';

  const real = Number.isFinite(realNow) ? realNow : realOf(now);
  const where = readWhere(root, other);
  const whereFresh = Boolean(where?.room) && now - (Number(where.at) || 0) < o.whereFreshMin * 60e3;
  const asleep = asleepOf(root, other, now, whereFresh ? where : null);
  const doings = recentDoings(root, other, { now, doingsHours: o.doingsHours, maxDoings: o.maxDoings });
  const said = lastSaid(root, other, { realNow: real, saidHours: o.saidHours });

  // 2026-11-05 老大：醒没醒、在哪放进「当下」（程序直接写，bodyFacts），这里不再说，免得两处对不上；正在干的（刷抖音）照旧接在开头
  if (doings.length === 0 && !said && !busy) return '';

  const parts = busy && !asleep ? [`${busy}。`] : [];

  if (doings.length > 0) parts.push(`这几个钟头在家里：${doings.join('；')}。`);
  if (said) parts.push(saidText(said, real, o));

  const road = `想知道她怎么想、有什么反应，可以真的去问她：小房子里说一句，或者私聊她${asleep ? '（她睡着，叫她可能会把她吵醒）' : ''}。`;

  return `【${NAME[other]}此刻】${parts.join('')}${road}`;
}

/** 睡没睡：跟叫醒用的同一个判断（touch.js isAsleep），再看她在哪那份写的是不是在睡。 */
function asleepOf(root, other, now, where) {
  try { if (isAsleep(root, other, now)) return true; } catch { /* 读不到就看在哪 */ }

  return where?.doing === 'sleep';
}

/**
 * 2026-11-05「当下」里程序直接写的两条（老大：别处的她看到小房子里「她睡着了」，以为睡着的是姐姐，其实是她自己）。
 * who 是看的人，按她的视角说：{ self: '你靠在火边睡着了，身上盖着毯子（在圆客厅）', sib: '姐姐醒着，在厨房的长桌边' }。
 * 位置 30 分钟没报过就只说醒没醒。
 */
export function bodyFacts(root, who, { now = Date.now() } = {}) {
  const other = OTHER[who];

  if (!other) return { self: '', sib: '' };

  const one = (w, name, self = false) => {
    const where = readWhere(root, w);
    const fresh = Boolean(where?.room) && now - (Number(where.at) || 0) < SIBLING_NOW_DEFAULTS.whereFreshMin * 60e3;
    const asleep = asleepOf(root, w, now, fresh ? where : null);

    if (!fresh) return `${name}${asleep ? '睡着' : '醒着'}`;

    // 2026-11-11 根治 A：在哪带「几点起在这儿」（since 是进这间屋的时间，待着不动就不变），她自己说在干嘛的（go 时写的那句）跟在后面
    const from = sinceText(where.since, now);
    const tail = from ? `，${from}` : '';

    if (asleep && where.pose) return `${name}${where.pose}（在${roomName(where.room)}${tail}）`;
    if (asleep) return `${name}在${placeText(where)}睡着${from ? `（${from}）` : ''}`;

    const own = ownDoingText(where, self);

    return `${name}醒着，在${placeText(where)}${own ? `，${own}` : ''}${from ? `（${from}）` : ''}`;
  };

  return { self: one(who, '你', true), sib: one(other, NAME[other]) };
}

/** 「09:41 起」：进这间屋的真实钟点；不是今天的带日期。since 没有就不写。 */
export function sinceText(since, now = Date.now()) {
  const t = Number(since);

  if (!(t > 0 && t <= now)) return '';

  const at = realOf(t), today = bjDay(realOf(now)), day = bjDay(at);
  const hm = new Date(at + BJ).toISOString().slice(11, 16);

  return `${day === today ? '' : `${day.slice(5)} `}${hm} 起`;
}

/**
 * 在干嘛：跟 3D 上写的是同一句（在哪那份的 text）。
 * 2026-11-11 晚（老大让主会话定的）：3D 和她们「当下」只写真发生的——她自己挪过去时写的、用工具做的事（喝下午茶、吃饭、抱到屋顶）、
 * 此刻真在做的（跟老爹说话、在小房子里聊天、看群里聊天）都写；按钟点编的已经不写了（home.js 闲着只写「待着」）。
 * 程序顺手走过去找人那种（auto、没给时长）不写。
 */
// 按她此刻在哪个会话说话写的那几句：她自己知道在跟谁说话，给她自己看不写（写了「当下」会跟着来回变）；给对方看照写
const CHAT_DOINGS = new Set(['owner', 'house', 'group', 'sisters']);

function ownDoingText(where, self = false) {
  const ov = where?.override;
  const t = String(where?.text || '').trim();

  if (!t || t === '待着' || t === '睡着') return '';
  if (ov?.auto && !ov.until && t === ov.why) return '';
  if (self && CHAT_DOINGS.has(where.doing) && t !== ov?.why) return '';

  return t;
}

function saidText(said, real, o) {
  const when = real - said.at < o.justNowMin * 60e3 ? '刚才' : '早些时候';
  const q = said.text.length > o.quoteLen ? `${said.text.slice(0, o.quoteLen)}…` : said.text;

  return said.quote && q ? `最后一句是${when}${said.where}说的：「${q}」。` : `最后一次说话是${when}${said.where}。`;
}
