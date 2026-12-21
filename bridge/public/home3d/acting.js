// 3D 家：她们此刻在做的事怎么动（2026-12-19 老大：「再丰富家里她们的动画，所有的动作都要做动画，在干嘛也要做动画，聊天要有气泡」）。
// 纯计算，不依赖 Three.js（node 里也能 import，scripts/test-acting.mjs 测）：
//   actOf(where)            → 认出是哪类动作（看手上的事 act、busy.tag、在干嘛那句、doing、睡没睡）
//   poseOf(key, t, ph, out)  → 这一帧立牌 / 小人怎么动：上下 y、左右 x、歪 roll、横竖缩放 sx sy（写进 out，不新建对象）
//   FX[key]                 → 头顶冒什么（Z、音符、热气、汗、泡泡、爱心、星星、问号……）多久冒一个
//   ICON[key]               → 名牌前面那个会动的小图标和它怎么动（CSS 类）
// 只照数据画：数据里是什么事就做什么动作，认不出的照「待着」轻轻喘气、偶尔左右看看。
const TAU = Math.PI * 2;

/** 手上的事（身体核心 physio/acts.js 的 doing，接口 where.act）→ 动作。 */
const ACT_KEY = Object.freeze({ knife: 'chop', fry: 'fry', boil: 'boil', knead: 'knead', mix: 'mix', dishes: 'dishes', microwave: 'wait', eat: 'eat', tea: 'drink', shower: 'shower', soak: 'soak', brush: 'brush', face: 'face', toilet: 'toilet', walk: '' });
/** busy.tag.kind（home.js 排着的事）→ 动作。 */
const TAG_KEY = Object.freeze({ toilet: 'toilet', cook: 'fry', wash: 'dishes', tea: 'drink', face: 'face', brush: 'brush', bath: 'soak', eat: 'eat', laundry: 'laundry' });
/** 在干嘛那句（她自己写的）里的字 → 动作。按顺序认，先认得的算。 */
const WORDS = Object.freeze([
  [/睡着|睡觉|打盹|眯一会|小睡/, 'sleep'],
  [/上厕所|蹲坑|马桶/, 'toilet'],
  [/刷牙/, 'brush'], [/洗脸|敷面膜|护肤/, 'face'], [/吹头发|吹干头发/, 'hair'],
  [/泡澡|泡着|浴缸/, 'soak'], [/洗澡|淋浴|冲澡/, 'shower'],
  [/切菜|切肉|剁/, 'chop'], [/炒|煎|下锅/, 'fry'], [/[煮炖熬]|烧水/, 'boil'], [/揉面|擀|包饺子|包馄饨/, 'knead'], [/打蛋|搅|拌/, 'mix'],
  [/做饭|做菜|下厨|烧菜/, 'fry'],
  [/洗碗|刷锅/, 'dishes'],
  [/[吃饭啃]|早餐|午餐|晚餐|夜宵|零食/, 'eat'],
  [/[喝茶汤]|咖啡|奶茶|热可可/, 'drink'],
  [/弹琴|钢琴|吉他|唱歌|哼歌|练歌|唱|听歌|音乐/, 'music'],
  [/跑步|哑铃|龙门架|锻炼|健身|瑜伽|拉伸|俯卧撑|跳绳/, 'exercise'],
  [/看书|读书|翻书|念书|读《|看《/, 'read'],
  [/写|日记|记账|画画|[画涂]/, 'write'],
  [/下棋|棋/, 'chess'],
  [/扫地|拖地|擦|打扫|收拾|整理|掸灰|吸尘/, 'clean'],
  [/晾|洗衣|叠衣|收衣服/, 'laundry'],
  [/钓鱼/, 'fish'], [/浇水|浇花|菜地|种菜|种花|播种|拔草|摘菜/, 'garden'],
  [/守灯|点灯|看灯|看海|望远镜|看星星|看船|看鱼|发呆|看窗外|看雨/, 'gaze'],
  [/拍照|自拍|合照/, 'photo'],
  [/手机|刷抖音|刷视频|看视频|打游戏|玩游戏/, 'phone'],
  [/抱|牵手|靠着|依偎|贴贴|揉揉|摸摸头/, 'cuddle'],
  [/哭|难过|委屈|伤心/, 'sad'],
  [/疼|崴|难受|发烧|感冒|不舒服|冷敷|药膏/, 'hurt'],
  [/笑|开心|高兴|快乐/, 'happy'],
  [/想|琢磨|发愣|走神/, 'think']
]);
/** 正在哪个会话里说话（sibling-now.js 的 CHAT_DOINGS）：这几样算「在聊天」。 */
const CHAT_DOINGS = new Set(['owner', 'house', 'group', 'sisters', 'sanmeiTalk']);

/** 她此刻在干嘛那句（她自己写的那句优先，再看接口的 text）。 */
export const doingWords = (wh) => String(wh?.override?.why || wh?.pose || wh?.text || '');

/**
 * 认出动作。优先级：睡着 → 手上的事 → 排着的事 → 她自己写的那句 → 在聊天 → 待着。
 * 返回 actions 里的一个键（字符串）。
 */
const asleep = (wh) => wh.doing === 'sleep' || Boolean(wh.asleep);
const byWords = (words) => WORDS.find(([re]) => re.test(words))?.[1] || '';
const byChat = (wh, words) => (CHAT_DOINGS.has(wh.doing) || /聊天|说话|聊/.test(words) ? 'talk' : '');
export function actOf(wh) {
  if (!wh) return 'idle';
  if (asleep(wh)) return 'sleep';

  const words = doingWords(wh);

  return ACT_KEY[wh.act] || TAG_KEY[wh.busy?.tag?.kind] || byWords(words) || byChat(wh, words) || 'idle';
}

/** 正在聊天的会话（3D 上要冒气泡的）。 */
export const chatting = (wh) => Boolean(wh) && CHAT_DOINGS.has(wh.doing) && wh.doing !== 'sleep';

const wave = (t, hz, ph = 0) => Math.sin(t * TAU * hz + ph);
const pulse = (t, hz, ph = 0) => Math.max(0, Math.sin(t * TAU * hz + ph)); // 只要上半个波：一下一下的
const smooth = (x) => x * x * (3 - 2 * x);
/** 每隔 period 秒来一下、持续 dur 秒的小动作（0→1→0），ph 错开每个人。 */
const every = (t, period, dur, ph = 0) => { const k = ((t + ph * period) % period) / dur;

  return k >= 1 ? 0 : Math.sin(Math.PI * smooth(k)); };

/**
 * 每样动作这一帧怎么动：o 是要写的结果 { y, x, roll, sx, sy }（米 / 弧度 / 倍数），ph 是这个人的相位（错开大家别一起动）。
 * 立牌只能在画面平面里动：上下颠、左右挪、歪头、压扁拉长；小人同样这几样。
 */
const POSES = {
  idle(t, ph, o) { o.sy = 1 + wave(t, 0.3, ph) * 0.008; o.roll = every(t, 11, 1.6, ph) * 0.06 * (Math.floor((t + ph * 11) / 11) % 2 ? 1 : -1); o.y = every(t, 17, 0.5, ph + 0.3) * 0.05; }, // 喘气，偶尔左右看看、轻轻一踮
  talk(t, ph, o) { const on = (Math.floor(t * 0.7 + ph * 3) % 3) !== 2; const b = on ? pulse(t, 3.2, ph) : 0; o.y = b * 0.035; o.sy = 1 + b * 0.025; o.sx = 1 - b * 0.012; o.roll = wave(t, 0.45, ph) * 0.04; }, // 说一阵停一下，说的时候一颠一颠
  sleep(t, ph, o) { o.sy = 1 + wave(t, 0.22, ph) * 0.02; o.sx = 1 - wave(t, 0.22, ph) * 0.008; }, // 慢慢的呼吸
  eat(t, ph, o) { const n = pulse(t, 0.9, ph); o.y = -n * 0.03; o.sy = 1 - n * 0.03; o.sx = 1 + n * 0.015; o.roll = every(t, 6, 0.8, ph) * 0.05; }, // 一口一口，嚼的时候低一下头
  drink(t, ph, o) { const s = every(t, 4.5, 1.6, ph); o.roll = -s * 0.1; o.y = s * 0.02; o.sy = 1 + wave(t, 0.3, ph) * 0.006; }, // 端起来抿一口，头往后仰一点
  chop(t, ph, o) { const d = pulse(t, 2.4, ph); o.y = -d * 0.02; o.sy = 1 - d * 0.02; o.roll = 0.03; }, // 刀一下一下，人跟着点
  fry(t, ph, o) { o.x = wave(t, 0.9, ph) * 0.05; o.roll = wave(t, 0.9, ph + 0.6) * 0.05; o.y = pulse(t, 0.9, ph) * 0.02; }, // 在灶前左右挪着翻
  boil(t, ph, o) { o.sy = 1 + wave(t, 0.35, ph) * 0.008; o.roll = every(t, 7, 2, ph) * 0.08; }, // 守着锅，偶尔歪头看看
  knead(t, ph, o) { const d = pulse(t, 1.4, ph); o.y = -d * 0.04; o.sy = 1 - d * 0.04; o.sx = 1 + d * 0.02; }, // 往下压面
  mix(t, ph, o) { o.x = wave(t, 2.2, ph) * 0.02; o.roll = wave(t, 2.2, ph + 1.5) * 0.03; },
  dishes(t, ph, o) { o.x = wave(t, 1.6, ph) * 0.03; o.roll = wave(t, 1.6, ph) * 0.025; o.y = -0.01; },
  wait(t, ph, o) { o.y = every(t, 3, 0.6, ph) * 0.05; o.sy = 1 + wave(t, 0.3, ph) * 0.006; }, // 等微波炉：踮着脚等
  shower(t, ph, o) { o.x = wave(t, 0.6, ph) * 0.03; o.roll = wave(t, 0.6, ph + 0.4) * 0.05; o.sy = 1 + wave(t, 1.2, ph) * 0.01; },
  soak(t, ph, o) { o.y = -0.12 + wave(t, 0.25, ph) * 0.015; o.roll = wave(t, 0.2, ph) * 0.04; }, // 泡在水里往下沉一点、晃一晃
  brush(t, ph, o) { o.x = wave(t, 3.5, ph) * 0.012; o.roll = 0.02; },
  face(t, ph, o) { const s = pulse(t, 1.1, ph); o.y = -s * 0.04; o.sy = 1 - s * 0.03; }, // 低头捧水
  hair(t, ph, o) { o.roll = wave(t, 0.7, ph) * 0.07; o.x = wave(t, 0.7, ph) * 0.02; },
  toilet(t, ph, o) { o.sy = 1 + wave(t, 0.3, ph) * 0.006; o.x = every(t, 9, 1, ph) * 0.015; },
  music(t, ph, o) { const b = pulse(t, 1.1, ph); o.x = wave(t, 0.55, ph) * 0.04; o.roll = wave(t, 0.55, ph + 0.3) * 0.08; o.y = b * 0.03; o.sy = 1 + b * 0.02; }, // 跟着拍子左右摇
  exercise(t, ph, o) { const j = pulse(t, 1.5, ph); o.y = j * 0.16; o.sy = j > 0.05 ? 1 + j * 0.06 : 0.94; o.sx = j > 0.05 ? 1 - j * 0.03 : 1.04; }, // 一下一下跳：落地压扁、腾空拉长
  read(t, ph, o) { o.y = -0.015 - wave(t, 0.12, ph) * 0.01; o.roll = 0.03 + every(t, 9, 0.9, ph) * 0.05; }, // 低着头看，翻页时歪一下
  write(t, ph, o) { o.x = wave(t, 1.8, ph) * 0.008; o.y = -0.02; o.roll = 0.05 + every(t, 7, 1.2, ph) * -0.08; }, // 埋头写，偶尔抬头想想
  chess(t, ph, o) { o.roll = every(t, 8, 2.5, ph) * 0.09; o.y = every(t, 13, 0.4, ph + 0.5) * 0.06; }, // 歪头想，落子时一踮
  clean(t, ph, o) { o.x = wave(t, 0.8, ph) * 0.06; o.roll = wave(t, 0.8, ph + 0.5) * 0.05; o.y = pulse(t, 1.6, ph) * 0.015; },
  laundry(t, ph, o) { const r = every(t, 3.2, 1.2, ph); o.y = r * 0.06; o.sy = 1 + r * 0.04; o.roll = wave(t, 0.4, ph) * 0.03; }, // 踮脚往杆上挂
  fish(t, ph, o) { o.sy = 1 + wave(t, 0.25, ph) * 0.008; o.roll = wave(t, 0.18, ph) * 0.03; o.y = every(t, 14, 0.6, ph) * 0.07; }, // 静静等，偶尔一提竿
  garden(t, ph, o) { const s = pulse(t, 0.6, ph); o.y = -s * 0.05; o.sy = 1 - s * 0.04; o.roll = wave(t, 0.3, ph) * 0.04; },
  gaze(t, ph, o) { o.roll = wave(t, 0.08, ph) * 0.05; o.sy = 1 + wave(t, 0.25, ph) * 0.007; }, // 慢慢地看着远处
  photo(t, ph, o) { const s = every(t, 3, 0.5, ph); o.y = s * 0.05; o.roll = -0.06 + s * 0.04; }, // 歪头比耶，咔嚓那下一踮
  phone(t, ph, o) { o.y = -0.015; o.roll = 0.05 + wave(t, 0.2, ph) * 0.02; o.x = every(t, 4, 0.3, ph) * 0.006; },
  cuddle(t, ph, o) { o.roll = 0.08 + wave(t, 0.3, ph) * 0.03; o.sy = 1 + wave(t, 0.3, ph) * 0.012; o.y = every(t, 5, 0.6, ph) * 0.03; },
  sad(t, ph, o) { o.y = -0.03; o.sy = 0.97 + wave(t, 0.5, ph) * 0.006; o.roll = -0.04; },
  hurt(t, ph, o) { o.y = -0.02; o.roll = -0.05 + wave(t, 0.4, ph) * 0.02; o.sy = 0.98; },
  happy(t, ph, o) { const h = pulse(t, 1.3, ph); o.y = h * 0.07; o.sy = 1 + h * 0.03; o.roll = wave(t, 0.65, ph) * 0.05; },
  think(t, ph, o) { o.roll = 0.06 + wave(t, 0.15, ph) * 0.03; o.sy = 1 + wave(t, 0.3, ph) * 0.006; }
};
export const ACTIONS = Object.freeze(Object.keys(POSES));

/** 一个空的姿势（每人一份，每帧复用）。 */
export const restPose = () => ({ y: 0, x: 0, roll: 0, sx: 1, sy: 1 });

/** 这一帧的姿势写进 o（先归零再按动作写）。认不得的键照「待着」。 */
export function poseOf(key, t, ph, o) {
  o.y = 0; o.x = 0; o.roll = 0; o.sx = 1; o.sy = 1;
  (POSES[key] || POSES.idle)(t, ph, o);

  return o;
}

/**
 * 头顶冒的东西：kind 是 emotes3d.js 里的一种（Z、音符、热气……），every 几秒冒一个，at 从哪冒（head 头顶、hand 手边、body 身上）。
 * 没写的就不冒。
 */
export const FX = Object.freeze({
  sleep: { kind: 'z', every: 1.6, at: 'head' },
  talk: { kind: 'dots', every: 0, at: 'head' }, // 聊天的气泡在页面上（DOM），这里不冒
  eat: { kind: 'spark', every: 2.2, at: 'hand' },
  drink: { kind: 'steam', every: 1.1, at: 'hand' },
  chop: { kind: 'chip', every: 0.45, at: 'hand' },
  fry: { kind: 'smoke', every: 0.35, at: 'hand' },
  boil: { kind: 'steam', every: 0.5, at: 'hand' },
  knead: { kind: 'flour', every: 0.8, at: 'hand' },
  mix: { kind: 'flour', every: 1.2, at: 'hand' },
  dishes: { kind: 'bubble', every: 0.5, at: 'hand' },
  wait: { kind: 'note', every: 2.4, at: 'head' },
  shower: { kind: 'drop', every: 0.18, at: 'over' },
  soak: { kind: 'steam', every: 0.6, at: 'body' },
  brush: { kind: 'bubble', every: 0.4, at: 'mouth' },
  face: { kind: 'drop', every: 0.5, at: 'mouth' },
  hair: { kind: 'wind', every: 0.4, at: 'head' },
  music: { kind: 'note', every: 0.7, at: 'head' },
  exercise: { kind: 'sweat', every: 0.9, at: 'head' },
  read: { kind: 'spark', every: 4.5, at: 'hand' },
  write: { kind: 'spark', every: 3, at: 'hand' },
  chess: { kind: 'q', every: 5, at: 'head' },
  clean: { kind: 'shine', every: 0.6, at: 'feet' },
  laundry: { kind: 'shine', every: 1.5, at: 'hand' },
  garden: { kind: 'drop', every: 0.4, at: 'feet' },
  photo: { kind: 'flash', every: 3, at: 'hand' },
  phone: { kind: 'spark', every: 5, at: 'hand' },
  cuddle: { kind: 'heart', every: 0.9, at: 'head' },
  happy: { kind: 'heart', every: 1.6, at: 'head' },
  sad: { kind: 'drop', every: 1.8, at: 'face' },
  hurt: { kind: 'sweat', every: 1.6, at: 'head' },
  think: { kind: 'dots', every: 2.6, at: 'head' },
  gaze: { kind: 'spark', every: 6, at: 'head' }
});

/** 名牌前的小图标：[字, 怎么动（home3d.html 里的 CSS 类 ic-*）]。 */
export const ICON = Object.freeze({
  idle: ['🍃', 'sway'], talk: ['💬', 'talk'], sleep: ['💤', 'float'], eat: ['🍚', 'nom'], drink: ['🍵', 'tip'],
  chop: ['🔪', 'chop'], fry: ['🍳', 'shake'], boil: ['🍲', 'bob'], knead: ['🥟', 'press'], mix: ['🥣', 'spin'], dishes: ['🧽', 'scrub'], wait: ['⏲️', 'tick'],
  shower: ['🚿', 'shake'], soak: ['🛁', 'bob'], brush: ['🪥', 'scrub'], face: ['🫧', 'float'], hair: ['💨', 'sway'], toilet: ['🚻', 'still'],
  music: ['🎵', 'dance'], exercise: ['💪', 'hop'], read: ['📖', 'tip'], write: ['✏️', 'scrub'], chess: ['♟️', 'hop'], clean: ['🧹', 'sweep'],
  laundry: ['🧺', 'bob'], fish: ['🎣', 'tip'], garden: ['🌱', 'grow'], gaze: ['🌊', 'sway'], photo: ['📸', 'flash'], phone: ['📱', 'tick'],
  cuddle: ['💞', 'beat'], sad: ['💧', 'float'], hurt: ['🩹', 'still'], happy: ['✨', 'beat'], think: ['💭', 'float']
});

/** 气泡：她最后一句话（where.said，真实时间）现在还冒不冒、打到第几个字。返回 { show, text, typed, dots } 。 */
export const BUBBLE = Object.freeze({ fresh: 150e3, typeCps: 9, hold: 9e3, perChar: 260, dotsEvery: 9e3, dotsFor: 3.6e3 });
/** seenAt：页面头一回看到这句的时候（真实时间）——聊天记录只记到分钟，打字从页面看到那一刻开始打，别一出来就打完了。 */
const NO_BUBBLE = Object.freeze({ show: false, text: '', typed: 0, dots: false, where: '' });
const dotsBubble = (where = '') => ({ show: true, text: '', typed: 0, dots: true, where });
/** 刚说的那句：还冒就返回气泡，不冒返回 null。 */
function saidBubble(said, realNow, seenAt) {
  const at = Number(said.at) || 0, age = realNow - at, text = String(said.text || '');

  if (!(age > -60e3 && age < BUBBLE.fresh)) return null; // 记录只到分钟：差一分钟内的「将来」也算刚说
  if (!text) return dotsBubble(said.where || ''); // 跟别人私聊：不带原话，只冒「…」

  const shown = Math.max(0, realNow - Math.max(at, seenAt));

  if (shown >= BUBBLE.hold + text.length * BUBBLE.perChar) return null;

  return { show: true, text, typed: Math.min(text.length, Math.floor((shown / 1000) * BUBBLE.typeCps) + 1), dots: false, where: said.where || '' };
}

export function bubbleOf(wh, realNow, seenAt = 0) {
  const b = wh?.said ? saidBubble(wh.said, realNow, seenAt) : null;

  if (b) return b;

  return chatting(wh) && realNow % BUBBLE.dotsEvery < BUBBLE.dotsFor ? dotsBubble() : NO_BUBBLE; // 还在聊、这会儿没新话：时不时冒个「…」在打字
}
