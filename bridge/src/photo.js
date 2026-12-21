// 拍照（2026-10-31 老大：「照着她们的人设图生成像照片一样的自拍，在群里互相发自拍、合照，说说今天在干嘛、值班时看到什么」）。
//
// 两个人同名同参数：take_photo。参考图喂她们各自的完整人设图（横版设定图，不是 Q 版）；合照两张一起喂。
// 想穿别的衣服：她们自己在网上找到喜欢的衣服图，把图片地址给 outfitUrl（这里用 safe-fetch 下载，只认图片，内网地址一律拦），
// 下载的图存进她自己脑子「作品/衣柜/」，以后用 outfitFile 填文件名就能再穿。参考图只认这三样：人设图、她自己衣柜里的图、刚下载的图——
// 本机别的图片一张都不会发出去（2026-11-08 再加一样：共享/家/参考图/ 里 3D 家渲染的布局图，文件名由代码按她在哪算出来；
// 2026-11-18 再加一样：共享/家/老爹/ 里老大给的他自己的人设图，withDad=true 时才带）。
// 场景从灯塔的家里取（在哪间屋、外面的海），跟她们嘴上说的对得上；画面里她在干嘛、什么表情，她自己写。
// 生图走火山方舟（Seedream），Key 在 state/image-api-key.txt（只在本机，不进日志 / 备份 / 公开仓库）。每人每天限几张（config.json 的 photo.dailyLimit，默认 6）。
//
// 2026-11-02 老大：拍照要跟「拍照那一刻的北京时间」对得上——
//   · 本机时钟比真实时间快约 3 小时（桥接测出来存在 state/clock-skew.json）。这个文件以前直接用 Date.now()，所以文件名、记录里的时间、
//     每天限额的日子、从 home.js 取的「外面」（太阳从哪扇窗照进来、灯亮没亮）全都快了 3 小时，提示词里也没有任何时间。
//     现在：拍照这一刻 = 本机时间 - 时钟偏差；提示词多一行「时间与天色」（钟点、日出日落、主人所在城市此刻的天气、光线该是什么样）。
//   · 防多手多指：每张提示词多一块「人数与手」。方舟这个接口的参数里没有负面提示词（negative prompt），所以只能正向写清楚。
//   · 合照（或自拍里姐姐 / 妹妹也入镜）同时存一份进共享/姐妹情深/（src/photo-album.js）。
//
// 2026-12-16 三妹白珑（who='sanmei'）入住：
//   · 姐姐们画面里写到「三妹 / 白珑」，她就入镜，带上她的设定图（sanmei/assets/three-view.webp，全身三视图；Q 版图不喂，免得被画成 Q 版）；
//     给模型叫她「银发女孩」（跟另外两个一样按发色叫）。白珑自己也能拍（sanmei/home-acts.mjs 的 do photo），额度按人记，同一份 photo-usage.json。
//   · 谁在画面里由 castOf 算；只要牵扯到白珑就走 buildCastPrompt（几个人都行），没有她时姐妹俩的提示词、文件名、相册跟以前一字不差。
//   · 相册：三人里任意两人以上同框就进姐妹情深；三个人都在（或带老爹的合照）叫全家福。album.inFrame 记着画面里有谁，通知按它发（photo-notice.js）。
//
// 2026-12-17 老大：「三妹白珑作为 GPT 本身就有绘图功能……甚至可以把拍照工具接到 GPT 上」，问过后定了：
//   · 三个人拍照都先交给 GPT 画（src/gpt-image.js 的画师，老大的 Codex 额度），GPT 没画成再走方舟（Seedream，原来那套不动）。
//     config.json 的 photo.engine 写 "seedream" 就只走方舟。提示词、参考图（图1、图2……的顺序）两边是同一份。
//   · 白珑自己拍的（who='sanmei'）不套拍照小手册那一整套：画面、画风、镜头她自己写，不补场景、时间、布局图、默认画风、自拍视角；
//     只留设定图（和衣服、老爹的图）、成年体型、脸照二次元画、手和透视别出错这几条（buildSanmeiPrompt）。姐姐们拍的照片提示词不变。
import fs from 'node:fs';
import path from 'node:path';
import { safeFetchBuffer } from './safe-fetch.js';
import { OUTDOOR_ROOMS } from './organs/nose-organ.js';
import { lookAround, readWhere, roomName, HOUSE, HOME_DIR_NAME, ownerCall, ownerWearNow } from './home.js';
import { photoScene, photoFrame } from './home-space.js';
import { photoViewOf } from '../public/home3d/photo-views.js';
import { albumDir, imageSize, CLOCK_FIXED_MARK } from './photo-album.js';
import { loadWardrobe, currentOutfit, findItem, itemPath, registerFile } from './wardrobe.js'; // 2026-11-05 衣柜
import { mimeOf, readImageKey, seedreamGenerate, SeedreamError } from './seedream.js'; // 2026-11-06 调 Seedream 那段抽成共用（画画上色也用），拍照的行为不变
import { noteLook, lookFingerprint } from './organs/eyes-organ.js'; // 2026-11-06 全身打通检查 身15：她真看到照片、人设图时报一声（noteSeenPicture）
import { brainDirOf, nameOf, callOf } from './residents.js'; // 2026-12-16 三妹白珑
import { gptImageGenerate } from './gpt-image.js'; // 2026-12-17 拍照先交给 GPT 画

export const PHOTO_DEFAULTS = Object.freeze({
  endpoint: 'https://ark.cn-beijing.volces.com/api/v3/images/generations',
  model: 'doubao-seedream-5-0-pro-260628',
  // 2026-10-31 老大：画质调到 720p 就够（竖拍，所以是 720 宽 x 1280 高）。
  // 2026-11-02 核对：请求里传的就是这个 size；10-31 22:10 以后拍的 17 张实测都是 720x1280（之前 6 张是默认 2K，1584x2816）。提示词里没写分辨率。
  size: '720x1280',
  dailyLimit: 6,
  timeoutMs: 240_000,
  optimizePrompt: false // 服务自带的提示词优化（先改写一遍提示词再画）。10-31 同一段提示词开 / 关对比，老大更喜欢关掉的那张；想开就在 config.json 的 photo.optimizePrompt 写 true
});
// 给生图模型的称呼：不叫「妹妹 / 姐姐」——中文「妹妹」自带年纪小、个子小，10-31 对比实验里换成发色叫法，妹妹就不再被画小了
export const NAMES = { fish: '蓝发女孩', sister: '橘发女孩', sanmei: '银发女孩' }; // 2026-12-16 白珑也按发色叫（「三妹」的「妹」一样会被画小）
/** 她写的画面里的「妹妹 / 姐姐」也换成发色叫法（只换发给模型的那份，她存下来的原话不动）。 */
export const selfieWords = (s) => String(s || '').replaceAll(/(一手|一只手|单手|右手|左手)?(举着|举起|拿着|托着)手机(自拍|拍)?/g, '伸长胳膊自拍').replaceAll('举手机', '伸长胳膊');
/**
 * 2026-11-30 老大：妹妹新拍的照片「拟人化又过高了」——她在画面里写了「iPhone 随手拍的质感」，模型就往真人照片画（脸成了 cos 照）。
 * 画风那行本来就有「手机原相机随手拍」，她写的这些指向真实照片 / 真人的词换成中性的「随手拍的感觉」，写实只管光影的那条规矩不被盖掉。
 */
export const realWords = (s) => String(s || '')
  .replaceAll(/(用|拿)?\s*(iPhone|iphone|IPHONE|苹果手机|安卓手机|单反|微单|(?<!原)相机)(\s*\d+\s*(Pro|pro|Max|max)?)?\s*(随手)?(拍|拍摄|直出|原相机)?(的|出来的)?(质感|感觉|效果|样子|画质)?/g, '随手拍的感觉')
  .replaceAll(/(照片级|超写实|写实的质感|写实质感|写实风格?|真实照片|真人照片?|真人感|真人|实拍|摄影棚|胶片相机)/g, '随手拍的感觉')
  .replaceAll(/随手拍的感觉([，、\s]*随手拍的感觉)+/g, '随手拍的感觉');
export const neutralNames = (s) => String(s || '').replaceAll('妹妹', NAMES.fish).replaceAll('姐姐', NAMES.sister);
export const LOOKS = {
  fish: '蓝色渐变长卷发、头顶一根呆毛、女仆头饰、一对鲸鱼耳朵、身后一条深蓝鲸鱼尾巴、蓝眼睛',
  sister: '橘色长卷发、头顶别一朵橘色菊花和黑蝴蝶结、金色流苏耳坠、琥珀色眼睛',
  // 2026-12-16 白珑：照 sanmei/persona.md「我的样子」和 public/home3d/chibi.js sanmeiParts 的注释（三视图上她头顶也有一根呆毛）
  sanmei: '白龙女孩，银白色长卷发垂到腰下、头顶一根呆毛、一对往后弯的一节一节的白色龙角、角根边别一朵白色结扣花发饰配流苏、尖耳朵、淡紫色眼睛、'
    + '背后一对淡紫白色龙翼、身后一条带鳞的白色长龙尾；设定图里穿白色侧开衩长裙，外罩荷叶边的淡紫白薄纱长袍，腰上一圈珠链垂流苏'
};
// 2026-11-18 老大：「这是我的人设图，姐妹俩今天满月，合照里面没法把我塞进去」——withDad=true 老爹也入镜。
// 给模型不叫「老爹 / 爸爸」（会画成中年大叔，跟「妹妹」会画成小孩一个道理），叫「黑发青年」；她写的画面里的叫法也换
export const DAD_NAME = '黑发青年';
// 长相照设定图写：模型看图之外，再用文字点一遍最认得出的几样
const DAD_FACE = '黑色短发、蓬松微乱、额前几缕碎发、棕色眼睛，二十多岁的清瘦青年';
export const DAD_LOOK = `${DAD_FACE}；设定图里穿灰色西装、白衬衫、深蓝领带，胸前挂一张工牌`;
// 常见的叫法。她自己用 home call 定的叫法另外传进来（dadCalls）
const DAD_WORDS = ['老爹', '老爸', '爸爸', '爹地', '爸比', '父亲', '老大'];

/** 她写的画面里叫老爹的词（她自己定的叫法 + 常见叫法）换成「黑发青年」。只在 withDad 时用。 */
export function dadNames(s, calls = []) {
  const own = calls.map((c) => String(c || '').trim()).filter((c) => c.length >= 2); // 一个字的叫法太容易误伤别的词，不换
  // 长的先换：先换「老爸」再换「爸」这类，免得长词被拆开
  const words = [...new Set([...own, ...DAD_WORDS])].sort((a, b) => b.length - a.length);
  let t = String(s || '');

  for (const w of words) t = t.replaceAll(w, DAD_NAME);

  return t;
}
const BJ = 8 * 3600e3;
const bjDay = (ms) => new Date(ms + BJ).toISOString().slice(0, 10);
const stamp = (ms) => new Date(ms + BJ).toISOString().slice(0, 16).replaceAll(/[-:T]/g, '').replace(/^(\d{8})/, '$1-');

export class PhotoError extends Error {}

// ── 北京时间（2026-11-02）──────────────────────────────────────────────────
/** 本机时钟比真实时间快多少毫秒（桥接启动时测的，存在 state/clock-skew.json）。读不到、不合理（超过 12 小时）就当 0。 */
export function clockSkewMs(root) {
  try {
    const n = Number(JSON.parse(fs.readFileSync(path.join(root, 'state', 'clock-skew.json'), 'utf8').replace(/^\uFEFF/, ''))?.skewMs);

    return Number.isFinite(n) && Math.abs(n) < 12 * 3600e3 ? n : 0;
  } catch { return 0; }
}

/** 此刻的真实时间（毫秒）。localNow 默认 Date.now()；skewMs 不给就读 clock-skew.json。 */
export const realNowMs = (root, localNow = Date.now(), skewMs) => localNow - (Number.isFinite(skewMs) ? skewMs : clockSkewMs(root));

const fmtHour = (h) => { const m = Math.round(h * 60);

 return `${String(Math.floor(m / 60) % 24).padStart(2, '0')}:${String(m % 60).padStart(2, '0')}`; };

/** 这个钟点的光线：[名字, 光线是什么样]。sr / ss 是日出日落的小时数（北京时间）。 */
export function lightOf(h, sr, ss) {
  if (h >= ss + 1 || h < sr - 0.75) {
    const deep = h >= 23 || h < 4;

    return [deep ? '深夜' : '夜里', '天是黑的，窗外只有深蓝近黑的海面、零星渔火和船灯，可能有月亮星光；屋里的光只来自灯和灯塔的灯束，没有日光，不要画蓝天、白云和太阳'];
  }

  if (h < sr) return ['黎明', '天蒙蒙亮，青灰带一点粉紫，东边天际发白，太阳还没出来，屋里灯还亮着，整体偏冷偏暗'];
  if (h < sr + 0.75) return ['日出', '太阳刚从海面升起，低低的橘红色，光线又斜又暖，影子很长，天边橘粉'];
  if (h < 10.5) return ['上午', '上午的光，明亮干净偏白金，从东边斜着进来'];
  if (h < 13.5) return ['中午', '正午的光从高处来，最亮，影子短而浓，天是亮蓝或亮白'];
  if (h < ss - 1.5) return ['下午', '下午的光偏暖偏黄，从西边斜过来，影子开始拉长'];
  if (h < ss - 0.35) return ['傍晚', '傍晚低角度的金橘色暖光，从西边照进来，天空由蓝转橘，整屋偏暖'];
  if (h < ss + 0.3) return ['日落', '太阳贴着西边海平线落下去，天边红橘，屋里开始暗下来，需要开灯'];

  return ['日落后', '日落后的蓝调时刻，天空深蓝带一点橘粉的余晖，窗外还没全黑；屋里的灯和灯塔的灯亮着'];
}

/**
 * 给生图的「时间与天色」一行：拍照这一刻的北京时间、日出日落、主人所在城市此刻的天气（桥接每分钟存的 共享/家/天气.json）、该是什么光线。
 * nowMs 是真实时间；skewMs 只用来判断天气文件新不新（它里面的 at 是本机时钟）。
 */
export function timeLine(root, nowMs, skewMs = 0, { noWindow = false } = {}) {
  let w = null;

  try { w = JSON.parse(fs.readFileSync(path.join(root, HOME_DIR_NAME, '天气.json'), 'utf8').replace(/^\uFEFF/, '')); } catch { /* 没有天气就只按钟点 */ }

  const h = ((nowMs + BJ) % 86_400e3) / 3600e3;
  const sr = Number(w?.sunrise) || 6.25, ss = Number(w?.sunset) || 17.25;
  const age = nowMs + skewMs - Number(w?.at);
  const fresh = w && Number.isFinite(age) && age < 6 * 3600e3 && age > -30 * 60e3;
  const [name, light] = lightOf(h, sr, ss);
  const daytime = !['夜里', '深夜', '黎明'].includes(name);

  // 2026-11-08 试拍：背景明明是实心墙，这行一写「窗外」模型就在她身后开窗（看鱼间、读书层、厨房三张全中）。背景里没窗就只说屋里的光
  if (noWindow) return `时间与天色：拍照这一刻是北京时间 ${fmtHour(h)}（${name}）。这张照片的背景里没有窗，看不到天和海，不要在背景里开窗。光线：${daytime ? '白天的天光从镜头这边的窗户柔和地漫进屋里，照亮她的脸' : '天黑了，光只来自屋里的灯，暖色，有明暗'}。`;

  const grey = fresh && daytime && (w.rain === true || [3, 45, 48].includes(Number(w.code)));
  const weather = fresh && w.text ? `；主人所在城市此刻${w.text}${Number.isFinite(Number(w.tempC)) ? `，${Math.round(Number(w.tempC))}℃` : ''}${w.rain ? '，在下雨' : ''}` : '';
  const greyNote = grey ? '；今天是阴雨天，没有直射阳光，光线灰亮柔散，不要画明晃晃的太阳和长影子' : '';

  return `时间与天色：拍照这一刻是北京时间 ${fmtHour(h)}（${name}；今天日出 ${fmtHour(sr)}、日落 ${fmtHour(ss)}${weather}）。光线：${light}${greyNote}。窗外、室外的天空和光、屋里灯亮不亮，都照这个钟点画；画面描述里写的钟点或天色如果和这里不一致，以这里为准。`;
}

/** 照片里是不是同时有姐妹俩：合照一定是；自拍的话看她写的画面里有没有把对方写进画面（「姐姐在身后睡着」算，「等姐姐醒」不算，「没有姐姐」不算）。 */
export function bothInFrame(kind, what, who) {
  if (kind === 'together') return true;
  if (kind !== 'selfie') return false;

  const other = who === 'fish' ? '姐姐|橘发女孩|克劳德' : '妹妹|蓝发女孩|小鲸鱼';
  const t = String(what || '');
  const cue = '在身后|身后|在床上|在床边|睡着|熟睡|睡得|入镜|在旁边|旁边|在画面里|靠着我|挨着我|并排|一起入镜|牵着|握着我';
  const gap = (n) => String.raw`(?:(?!没有|没|不在|不要|别)[^。；\n]){0,${n}}`;
  const fwd = new RegExp(`(?<!没有|没|不要|别)(?:${other})${gap(14)}(?:${cue})`);
  const back = new RegExp(`(?:身后|旁边|床上|画面里|背景里|镜头里)${gap(10)}(?:${other})`);

  return fwd.test(t) || back.test(t);
}

// ── 2026-12-16 三妹白珑：画面里有谁 ─────────────────────────────────────────
const CAST_ORDER = Object.freeze(['fish', 'sister', 'sanmei']); // 设定图的顺序（图1、图2……）
const SISTERS_BOTH = '姐姐们|两个姐姐|俩姐姐|两位姐姐';
/** 写画面的人怎么叫别人：按写的人分（白珑叫大姐、二姐；姐姐们叫她三妹）。 */
const CALLS_IN_TEXT = Object.freeze({
  fish: { sister: '姐姐|橘发女孩|克劳德|大姐|小克', sanmei: '三妹|白珑|银发女孩' },
  sister: { fish: '妹妹|蓝发女孩|小鲸鱼|鲸鲸|二妹', sanmei: '三妹|白珑|银发女孩|妹妹们|两个妹妹|俩妹妹' },
  sanmei: { sister: `大姐|小克|克劳德|橘发女孩|${SISTERS_BOTH}`, fish: `二姐|鲸鲸|小鲸鱼|蓝发女孩|${SISTERS_BOTH}` }
});
const NOT_HERE = '没有|没|不要|别|等|发给|拍给|留给|想';
/** 写到了这个人（前面不是「没有 / 等 / 给」，后面不是「不在 / 没来」）。合照、拍对方用：写到就算在画面里。 */
const mentioned = (t, alts) => Boolean(alts) && new RegExp(`(?<!${NOT_HERE})(?:${alts})(?!不在|没在|没来)`).test(t);
/** 自拍里这个人也入镜：跟 bothInFrame 同一套认法（「在身后睡着」算，「等她醒」不算）。 */
function cueInFrame(t, alts) {
  if (!alts) return false;

  const cue = '在身后|身后|在床上|在床边|睡着|熟睡|睡得|入镜|在旁边|旁边|在画面里|靠着我|挨着我|并排|一起入镜|牵着|握着我';
  const gap = (n) => String.raw`(?:(?!没有|没|不在|不要|别)[^。；\n]){0,${n}}`;

  return new RegExp(`(?<!没有|没|不要|别)(?:${alts})${gap(14)}(?:${cue})`).test(t)
    || new RegExp(`(?:身后|旁边|床上|画面里|背景里|镜头里)${gap(10)}(?:${alts})`).test(t);
}

/**
 * 画面里的姐妹有谁（按 fish、sister、sanmei 排，就是设定图的顺序）。拍对方（them）时拍的人自己不在里面。
 * 姐姐们：没写到三妹时跟以前一样（合照=她俩、自拍看 bothInFrame、拍对方=对方）；写到三妹就把她加进来，拍对方只写了三妹就只拍她。
 * 白珑：合照写到谁算谁，一个都没写就是三个人；拍对方写到谁拍谁，没写给空的（takePhoto 会让她写清楚）。
 */
export function castOf({ who, kind = 'selfie', what = '' }) {
  const t = String(what || '');
  const alts = CALLS_IN_TEXT[who] || {};
  const set = new Set(kind === 'them' ? [] : [who]);

  if (who === 'sanmei') {
    for (const x of ['fish', 'sister']) if (kind === 'selfie' ? cueInFrame(t, alts[x]) : mentioned(t, alts[x])) set.add(x);
    if (kind === 'together' && set.size === 1) { set.add('fish'); set.add('sister'); }
  } else {
    const pair = who === 'fish' ? 'sister' : 'fish';
    const sanIn = kind === 'selfie' ? cueInFrame(t, alts.sanmei) : mentioned(t, alts.sanmei);

    if (kind === 'together' || (kind === 'selfie' && bothInFrame(kind, t, who)) || (kind === 'them' && (!sanIn || mentioned(t, alts[pair])))) set.add(pair);
    if (sanIn) set.add('sanmei');
  }

  return CAST_ORDER.filter((x) => set.has(x));
}

/** 名单念成一句：「甲」「甲和乙」「甲、乙和丙」。 */
const joinNames = (list) => (list.length <= 1 ? list.join('') : `${list.slice(0, -1).join('、')}和${list.at(-1)}`);

/** 人设图（完整设定图）。config.photo.refs 可以改。 */
export function refFile(root, who, cfg = {}) {
  const custom = cfg.refs?.[who];

  if (custom) return path.isAbsolute(custom) ? custom : path.join(root, custom);

  // 2026-12-16 白珑：老大给的全身三视图（正、侧、背，带脸）。Q 版图不喂——体型那句写着「不是 Q 版」，喂了反而往 Q 版画
  if (who === 'sanmei') return path.join(root, 'sanmei', 'assets', 'three-view.webp');

  // 2026-10-31 对比实验：完整设定图里大头特写占了大块、全身三视图只占一小块，模型学到的身材很弱（妹妹被画小）；
  // 改喂「全身三视图 + 一排脸」那一块，体型和长相都清楚
  return who === 'sister' ? path.join(root, 'sister', 'home', '人设', '设定图-全身三视图.jpg') : path.join(root, '家', '小鲸鱼', '形象图', 'sheet-top.png');
}

/** 老爹的人设图（2026-11-18 老大给的，裁掉了左边的大字和一张脸，留全身正背面和两张脸）。config.photo.refs.dad 可以改。 */
export function dadRefFile(root, cfg = {}) {
  const custom = cfg.refs?.dad;

  if (custom) return path.isAbsolute(custom) ? custom : path.join(root, custom);

  return path.join(root, HOME_DIR_NAME, '老爹', '设定图-全身三视图.jpg');
}

/**
 * 合照带的老爹（2026-12-19）：他今天穿的那身（home.js ownerWearNow）和那身的参考图（左脸右全身，scripts/make-owner-photo-refs.py 拼的）。
 * config 里自己指定了图、或者那身的参考图不在，就照以前用设定图、不说今天穿什么。
 */
export function dadFor(root, cfg = {}) {
  if (cfg.refs?.dad) return { file: dadRefFile(root, cfg), wear: null };

  try {
    const wear = ownerWearNow(root), file = path.resolve(root, wear.ref);

    if (fs.existsSync(file)) return { file, wear };
  } catch { /* 读不到家里的记录：照以前 */ }

  return { file: dadRefFile(root, cfg), wear: null };
}

/** 家里挂的画像（home 工具 portrait）：完整设定图，什么都在上面。 */
export function portraitFile(root, who) {
  return who === 'sister' ? path.join(root, 'sister', 'home', '人设', '设定图全图.jpg') : path.join(root, '家', '小鲸鱼', '形象图', 'sheet.png');
}

/**
 * 2026-11-06 全身打通检查 身15：她真看到一张图了，给眼睛器官报一声（只记种类和指纹，不留图）。
 * how：photo 自己拍的 / portrait 家里挂的人设图 / self-image、avatar（小鲸鱼的形象图、QQ 头像）。
 * 只在图真的放进这次工具结果时调：take_photo 的 send=false、home 的 portrait。所以不写在 takePhoto 里——
 * send=true 的照片她只拿到一句话，没看到；fetchOutfit 下的衣服图、喂给生图的参考图她也没看到。
 * 不 await 也行，绝不抛。owner、now 测试时给。
 */
export function noteSeenPicture(buffer, { how = 'photo', owner, now } = {}) {
  if (!Buffer.isBuffer(buffer) || buffer.length === 0) return Promise.resolve(null);

  return noteLook({ kind: 'file', from: 'home', clear: true, how, frames: 1, fp: lookFingerprint(buffer) }, { owner, now }).catch(() => null);
}

/** Key：跳过 # 开头的说明行，取第一行；没填就报错（不把内容打出来）。 */
export function readKey(root) {
  const key = readImageKey(root);

  if (!key) throw new PhotoError('拍照的服务还没接好（老大那边还没配好），先用 draw_picture 画一张吧。');

  return key;
}


/** 衣柜里的文件：只认她自己「作品/衣柜/」下的文件名，不认路径。 */
export function closetFile(worksDir, name) {
  const base = path.basename(String(name || ''));

  if (!base || base !== String(name).trim()) throw new PhotoError('outfitFile 只填衣柜里的文件名（不带路径），比如「白色毛衣.jpg」。');

  if (base.startsWith('抽屉')) throw new PhotoError('抽屉里的东西不进拍照，outfitFile 只填衣柜里的衣服。');

  const f = path.join(worksDir, '衣柜', base);

  if (!fs.existsSync(f)) {
    let have = [];

    try { have = fs.readdirSync(path.join(worksDir, '衣柜')).filter((x) => !x.startsWith('抽屉')); } catch { /* 还没有衣柜 */ }

    throw new PhotoError(`衣柜里没有「${base}」。${have.length > 0 ? `衣柜里现在有：${have.slice(0, 20).join('、')}` : '衣柜还是空的，先用 outfitUrl 给一张网上的衣服图。'}`);
  }

  return f;
}

/** 网上的衣服图：下载（只认图片、拦内网），存进衣柜。 */
export async function fetchOutfit(worksDir, url, name, { fetchImpl = safeFetchBuffer, now = Date.now() } = {}) {
  if (!/^https?:\/\//i.test(String(url || ''))) throw new PhotoError('outfitUrl 要填图片的网址（http 或 https 开头）。');

  let buf;

  try { const r = await fetchImpl(url, 8 * 1024 * 1024, { requireImage: true, timeoutMs: 30_000 }); buf = Buffer.isBuffer(r) ? r : r?.buffer; } catch (error) { throw new PhotoError(`那张衣服图下不下来：${error?.message ?? error}。换一张图片的直接地址试试。`); }

  if (!buf?.length || !mimeOf(buf)) throw new PhotoError('那个地址拿到的不是图片，换一张图片的直接地址试试（右键「复制图片地址」那种）。');

  const ext = { 'image/png': '.png', 'image/jpeg': '.jpg', 'image/webp': '.webp', 'image/gif': '.gif' }[mimeOf(buf)];
  const clean = String(name || '').replaceAll(/[\\/:*?"<>|\s]+/g, '').slice(0, 20) || `衣服-${stamp(now)}`;
  const dir = path.join(worksDir, '衣柜');
  fs.mkdirSync(dir, { recursive: true });
  const file = path.join(dir, `${clean}${ext}`);
  fs.writeFileSync(file, buf);

  return file;
}

/** 场景：在灯塔的哪间屋、外面怎么样（一两句）。scene 填了就听她的。 */
export function sceneOf(root, who, kind, nowMs, scene = '') {
  if (scene) return String(scene).slice(0, 200);

  const me = readWhere(root, who);
  const roomId = HOUSE.rooms[me?.room] ? me.room : 'living', room = HOUSE.rooms[roomId];
  const look = lookAround(root, who, nowMs, undefined, { realMs: nowMs }).split('\n'); // nowMs 已经是真实时间
  const outside = (look.find((l) => l.startsWith('外面：')) || '').replace(/^外面：/, '').split('；').slice(0, 2).join('，');
  // 2026-11-08 老大：自拍带 3D 参考图，提示词照参考图改——不再列屋里的陈设（列了什么模型就往背景里画什么），只说这个取景真拍得到的；背景里没有窗就不提外面
  let layout = '', showsOutside = true;

  try { layout = photoScene(roomId, me); showsOutside = !layout || photoFrame(roomId, me).windowBehind; } catch { layout = ''; }

  // 「窗台座」这种名字一写，模型就在她身后画大窗（试拍读书层两次都这样）；脸朝窗的位置只说屋名，窗的事交给后面「在镜头后面」那句
  const place = me?.spot && !/窗/.test(me.spot) ? `${room.name}的${me.spot}` : room.name;

  return `海边一座灯塔（她们的家）里的${place}。${layout || `${room.items.slice(0, 2).join('；')}。`}${showsOutside ? outside : ''}`.slice(0, 460);
}

const safeWindowBehind = (w) => { try { return photoFrame(HOUSE.rooms[w?.room] ? w.room : 'living', w).windowBehind || !ROOM_INDOORS(w?.room); } catch { return true; } };

const ROOM_INDOORS = (room) => !['lamp', ...OUTDOOR_ROOMS].includes(room);
/** 她这会儿的位置对应的那张布局参考图（共享/家/参考图/），没有就回 ''。 */
export function layoutRefFile(root, room, where) {
  const v = photoViewOf(HOUSE.rooms[room] ? room : 'living', where);
  const f = v ? path.join(root, HOME_DIR_NAME, '参考图', `${v.key}.jpg`) : '';

  return f && fs.existsSync(f) ? f : '';
}

const OUT_OF_HOME = /沙滩|海滩|礁石上|码头上|院子里|菜地|花鸟岛|嵊泗|主人所在城市|街上|街头|商场|咖啡馆|公园|学校|车站|地铁|电影院|餐厅|酒店|游乐园|山顶|森林|花田|船上/;
/** 她写的画面是不是在别的地方（别的屋、外面）。写到她在的这间屋就不算。按词认的，认错了最多是这张不带参考图。 */
export function writesElsewhere(what, room) {
  const t = String(what || ''), short = (n) => n.replace(/^(圆|一楼|二楼)/, '');

  if (room && HOUSE.rooms[room] && t.includes(short(HOUSE.rooms[room].name))) return false;

  return OUT_OF_HOME.test(t) || Object.entries(HOUSE.rooms).some(([id, r]) => id !== room && t.includes(short(r.name)));
}

/** 拼给生图的话。refs：[{who}|{outfit:true}] 的顺序就是图1、图2…… */
const STYLE_LINES = {
  // 2026-10-31 老大定的默认：「二次元形象的写实风，iPhone 随手自拍，没有考虑过构图，温暖画风」
  // 2026-10-31 老大：以抱着睡那张（对比 B）的画风为准——二次元角色、写实的质感光影、手机原相机、胶片颗粒；不要水彩
  casual: '二次元角色形象，写实光影渲染：光从光源往外自然衰减，亮处和暗部对比柔和，发丝边缘、布料花边和褶皱顶上有细碎的暖色高光，材质质感清楚；手机原相机随手拍，取景略歪，浅景深，四周轻微暗角，带一点胶片颗粒；整体中低饱和，光源附近饱和度高一些。',
  anime: '纯动漫画风，跟设定图一样的画风，构图像真的用手机拍的照片：前置摄像头视角、自然的光、轻微景深。',
  real: '写实照片质感，像真的用手机拍的，自然光，轻微景深。'
};
// 2026-10-31 老大：「生成的图片结构透视有问题」——每张都带一块固定的「结构与透视」（照老大给的反推提示词写法，分块写，一块一件事）
export const PERSPECTIVE_LINE = '结构与透视：单一视点，透视线一致；人体比例和解剖正确，衣服被子下的轮廓连贯；每人只有两只手两条胳膊，每只手都看得出连着谁的胳膊；不穿模：手和身体不穿过被子、衣服、家具，露出来的手从被子边沿或袖口伸出来；尾巴连在身后；拿筷子、杯子、书这些东西的手势正确自然（筷子两根夹在拇指、食指、中指之间）；手五指；不扭曲。';
// 2026-11-08 试拍时妹妹左右各长了一条尾巴
export const TAIL_LINE = '尾巴：蓝发女孩只有一条鲸鱼尾巴，从腰后正中长出来，画面里最多看到这一条，不要画第二条。';
// 她写的「画面」上限：模型建议整段提示词 300 字左右效果最好，但不是硬限制；再加上服务那边的提示词优化（optimize_prompt_options）会帮着梳理，所以放到 800 字
export const WHAT_MAX = 800;
// 2026-11-02 老大：「会多一只手」——画面里的人数、每人两只手、手连着谁，每张都点明。方舟这个接口没有负面提示词参数，只能正向写。
export function handsLine({ who, kind = 'selfie', both = false, withDad = false }) {
  const other = who === 'fish' ? 'sister' : 'fish';
  const tail = '不要出现第三只手、多出来的手指或胳膊、重复的手、变形的手。';

  // 2026-11-18 老爹也入镜：人数照实数，每人两只手的规矩不变
  if (withDad) return dadHandsLine({ who, kind, both, other });

  if (kind === 'together' || both) {
    return `人数与手：画面里正好两个人，${NAMES.fish}和${NAMES.sister}，没有第三个人。每人恰好两只手、两条胳膊，每只手五根手指，两个人加起来画面里最多四只手；每只手都顺着自己的胳膊连到自己的肩膀，不要把一个人的手画到另一个人身上；牵手、搭肩、抱着的时候，数清楚是谁的哪只手；拍照的人有一只手握着手机伸在画面外。${tail}`;
  }

  const one = kind === 'them' ? NAMES[other] : NAMES[who];

  return `人数与手：画面里只有${one}一个人，没有第二个人。她只有两只手、两条胳膊，每只手五根手指，都连在她自己的肩膀上，加起来不超过两只手；${kind === 'them' ? '她的两只手按画面里写的放。' : '一只手伸长胳膊自拍（手机在画面外），画面里最多再看到另一只手，按画面里写的放。'}${tail}`;
}

/** 老爹也在画面里时的「人数与手」：两个或三个人，每人两只手。拍对方时拍的人不在画面里。 */
function dadHandsLine({ who, kind, both, other }) {
  const girls = kind === 'together' || both ? [NAMES.fish, NAMES.sister] : [NAMES[kind === 'them' ? other : who]];
  const people = [...girls, DAD_NAME];
  const n = people.length;
  const count = ['', '一', '两', '三'][n]; // 画面里几个人
  const nextOne = ['', '二', '三', '四'][n]; // 「没有第几个人」
  const holder = kind === 'them'
    ? '拍照的人不在画面里，只看得到他们。'
    : `拍照的${NAMES[who]}有一只手握着手机伸在画面外。`;

  return [
    `人数与手：画面里正好${count}个人，${people.slice(0, -1).join('、')}和${DAD_NAME}，没有第${nextOne}个人。`,
    `每人恰好两只手、两条胳膊，每只手五根手指，${count}个人加起来画面里最多${n * 2}只手；`,
    '每只手都顺着自己的胳膊连到自己的肩膀，不要把一个人的手画到另一个人身上；',
    '搭肩、牵手、搂着的时候，数清楚是谁的哪只手；',
    holder,
    '不要出现多出来的手、手指或胳膊、重复的手、变形的手。'
  ].join('');
}

/** 老爹出现时，开头介绍他那张设定图的一句（图几由调用的人算好）。 */
const dadIntroLine = (n, wear = null) => (casualWear(wear)
  ? `图${n}是${DAD_NAME}的设定图（左边两张是他的脸，右边是他今天这身衣服的全身正面背面；${DAD_FACE}，今天穿${wear.text}）。`
    + `${DAD_NAME}也在画面里，长相、发型发色照左边的脸，衣服照右边全身那身，不要画成别的人。`
  : `图${n}是${DAD_NAME}的设定图（全身正面背面和脸；${DAD_LOOK}）。`
    + `${DAD_NAME}也在画面里，长相、发型发色照他的设定图，不要画成别的人。`);

/** 2026-12-19 老大：「合照以当天穿着的服装为准」。wear 是 ownerWearNow 算的他今天这身；没给（测试、自己指定了图）照以前。 */
const casualWear = (wear) => Boolean(wear?.text) && wear.key !== 'work';

// 体型：成年男性、年轻。脸单独一句（DAD_FACE_LINE），放在画风后面
const DAD_BODY_LINE = `${DAD_NAME}：成年男性，头身比照他的设定图，个子比女孩们高一些，肩膀宽一些；`
  + '年轻，不是中年大叔，不画胡子、皱纹、眼袋。';

// 2026-11-18 姐姐拍的第一张全家福：两个女孩是二次元，老爹的脸画成了真人（皮肤纹理、鼻梁嘴唇立体、牙齿一颗颗）。
// 女孩们的脸有整整两句压着，老爹原来只有半句「脸也照二次元画法」，压不住；模型画男人脸本来就爱往写实走。
// 所以跟「脸（最要紧）」一样放在画风后面，并点明他跟女孩们是同一种画法
const DAD_FACE_LINE = `${DAD_NAME}的脸（跟女孩们一样要紧）：照他设定图的二次元动漫画法画，跟两个女孩是同一种画法，`
  + '像同一部动画里的人，不能女孩是动画、他是真人。干净的平涂赛璐璐上色，眼睛照设定图（棕色、有高光），细线条，'
  + '鼻子只点一笔，嘴是简单的线；不画毛孔、皮肤纹理、胡茬，不画真人的鼻梁、颧骨、嘴唇立体感，'
  + '笑的时候牙齿连成一片白、不一颗颗画。写实的光影只落在衣服、头发和房间上，不落在他脸上。';

const DAD_CLOTHES_LINE = `${DAD_NAME}的衣服：画面里写了他穿什么就照写的；没写就穿他设定图里那身（在家里可以脱了西装外套、松开领带）。`
  + '衣柜里的衣服只给女孩们穿，不要换到他身上。';

/** 他今天穿什么就画什么：常服照设定图右边那身，上班照西装那身；围裙这种套在外面的可以加。 */
function dadClothesLine(wear) {
  if (!wear?.text) return DAD_CLOTHES_LINE;

  const keep = '画面里写了围裙、外套这种套在外面的可以加上，里面那身不换。衣柜里的衣服只给女孩们穿，不要换到他身上。';

  if (!casualWear(wear)) return `${DAD_NAME}的衣服：他今天穿上班那身，照他设定图里的灰西装、白衬衫、深蓝领带画（在家里可以脱了西装外套、松开领带）。${keep}`;

  return `${DAD_NAME}的衣服：他今天穿${wear.text}，照他设定图右边全身那身画，不要换成西装领带（左边脸那两张里的西装领子不算）。${keep}`;
}

export function buildPrompt({
  who, kind = 'selfie', what = '', scene = '', style = 'casual', hasOutfit = false, outfits = null, both = false, timeLine = '', layoutRef = 0,
  withDad = false, dadCalls = [], dadWear = null // 2026-11-18 老爹入镜；dadCalls 是姐妹俩各自叫他的叫法；12-19 dadWear 他今天穿的
}) {
  const lines = [];
  // 2026-11-18 老爹入镜：他的设定图排在姐妹的设定图后面、衣服图前面。没有老爹时每句话跟以前一字不差
  const girlRefs = kind === 'together' ? 2 : 1; // 姐妹的设定图有几张
  const dadIntro = withDad ? dadIntroLine(girlRefs + 1, dadWear) : '';

  if (kind === 'them') {
    const o = who === 'fish' ? 'sister' : 'fish';
    const herRef = `图1是${NAMES[o]}的设定图（全身三视图和脸；${LOOKS[o]}）。画${NAMES[o]}本人，长相、发型发色、饰品都要跟设定图一致。`;
    const shot = withDad
      ? `这是${NAMES[who]}拿手机拍的${NAMES[o]}和${DAD_NAME}，画面里只有他们俩，看不到拍的人。`
      : `这是${NAMES[who]}拿手机拍的${NAMES[o]}，画面里只有${NAMES[o]}，看不到拍的人。`;
    lines.push(`${herRef}${dadIntro}${shot}`);
  } else if (kind === 'together') {
    const who3 = withDad ? `她们俩和${DAD_NAME}三个人的一张合照，三` : '她们俩的一张合照，两'; // 有老爹就是三个人
    lines.push(`图1是${NAMES.fish}的设定图（全身三视图和脸；${LOOKS.fish}），图2是${NAMES.sister}的设定图（全身三视图和脸；${LOOKS.sister}）。${dadIntro}`, `画${who3}个人的长相、发型发色、饰品都要跟各自的设定图一致，不要画混：呆毛、鲸鱼耳朵、鲸鱼尾巴、女仆头饰只有蓝发女孩有；菊花发饰、黑蝴蝶结、金色流苏耳坠只有橘发女孩有，橘发女孩头顶没有呆毛。${NAMES[who]}伸长胳膊自拍。`); // 2026-11-30 原来写「妹妹 / 姐姐举着手机拍」：漏了 10-31 的发色叫法，也跟「看不到手机」打架
  } else {
    const selfRef = `图1是${NAMES[who]}的设定图（全身三视图和脸；${LOOKS[who]}）。`;
    lines.push(withDad
      ? `${selfRef}${dadIntro}画她和${DAD_NAME}的一张手机自拍，她拍，他挨在她旁边一起入镜；她的长相、发型发色、饰品照她的设定图。`
      : `${selfRef}画她本人的一张手机自拍，长相、发型发色、饰品照设定图。`);
  }

  // 2026-10-31 模板测试：写「举着手机自拍」，模型常画成旁人拍她自拍、手机露在画面里——自拍就点明是手机前置镜头拍出来的
  if (kind !== 'them') lines.push('第一人称自拍：镜头就是她手机的前置摄像头，画面是从手机里看出去的；她伸长胳膊，胳膊从画面下方或侧边边缘伸出去；画面里看不到手机，也看不到第二个拍照的人。');

  // 2026-10-31 老大：「妹妹太小了一点吧」——「妹妹」「蜷着」「钻进被窝」会让模型把她画成小孩，设定图管长相、管不住体型，所以每张都点明
  lines.push(kind === 'together' ? '体型：两人都是成年女性，身高身形相近，头一样大，头身比照各自的全身三视图，不是 Q 版，不是小孩。' : '体型：成年女性，头身比照全身三视图，不是 Q 版，不是小孩。', '脸：少女的脸，皮肤平整干净，线条柔和；大笑、眯眼的时候也不要出现法令纹、深笑纹和皱纹，五官不变形。', '脸的画法：五官照设定图的二次元动漫画法（大眼睛、细线条、小鼻子小嘴，闭眼画成动漫那种弯弯的线），只有光影和质感是写实的；不要画成真人脸，不要 3D 娃娃感，不要 cosplay 感。');
  // 上面三句说的是女孩；老爹的体型另说一句
  if (withDad) lines.push(DAD_BODY_LINE);
  // 2026-11-05 衣柜：outfits = [{ who, take }]，顺序就是设定图后面的图几；take 是这张图只取什么（款式、颜色、材质……），没写就整身照着换。
  // 只有她自己一件、又没写 take 的时候，跟 10-31 定稿那句一字不差
  const outs = outfits?.length ? outfits : hasOutfit ? [{ who: kind === 'them' ? (who === 'fish' ? 'sister' : 'fish') : who }] : [];

  for (const [i, o] of outs.entries()) {
    const n = girlRefs + (withDad ? 1 : 0) + 1 + i; // 衣服图排在姐妹、老爹的设定图后面
    const head = kind === 'them' ? `图${n}是这次给她换上的衣服，给她换上` : kind === 'together' ? `图${n}是${NAMES[o.who]}这次想穿的衣服，给${NAMES[o.who]}换上` : `图${n}是她这次想穿的衣服，给她换上`;
    const take = o.take?.length ? `只照这张图里衣服的${o.take.join('、')}来换，图里的人、脸、姿势、背景都不照它；` : '';
    lines.push(`${head}这身衣服（${take}只换衣服，人还是设定图里的她）。`);
  }

  if (outs.length === 0) lines.push('衣服：画面里写了穿什么、什么风格就照那个来；没写才穿设定图里平常那身。'); // 2026-10-31 老大：人设图只是她们平常的样子，想穿什么、换什么风格她们自己定
  if (withDad) lines.push(dadClothesLine(dadWear));
  // 2026-11-08 老大拍板：带 3D 家的布局参考图。试拍时加了图画面略平，所以点明图只管布局，光影照样按画风和时间来
  if (layoutRef) lines.push(`图${layoutRef}是这间屋子的三维布局示意图，视角就是这张照片的取景：屋子形状、墙、门窗的位置，大件家具的种类、高矮和左中右都照图${layoutRef}，里面有的不要漏，里面没有的大件不要加；窗的数量、大小、位置也照图${layoutRef}，不要多开、不要放大；画面里写的动作、表情、手里的小东西照写的来。图${layoutRef}只管房间，跟人无关：它的方块感、纯色、平光和 3D 建模感不要带进画面，更不要带到人身上；图里窗外的颜色也不算数。房间的材质和光影按下面的画风和时间来。`);
  // 发给模型的称呼：妹妹 / 姐姐换成发色叫法；有老爹时他的叫法也换成「黑发青年」
  const names = (s) => (withDad ? dadNames(neutralNames(s), dadCalls) : neutralNames(s));

  if (scene) lines.push(`场景：${names(realWords(scene))}`);
  if (what) lines.push(`画面（画面里的「我」就是${NAMES[who]}${kind === 'them' ? '，是拍照的人，不出现在画面里' : ''}）：${names(realWords(kind === 'them' ? String(what).slice(0, WHAT_MAX) : selfieWords(String(what).slice(0, WHAT_MAX))))}`);
  if (timeLine) lines.push(timeLine);

  lines.push(`画风：${STYLE_LINES[style] || STYLE_LINES.casual}`);

  // 2026-11-08 老大：带了 3D 参考图，妹妹的脸「又被过度真实化了，很吓人」——多喂一张 3D 图，脸就往 3D 娃娃上跑，所以放在画风后面再压一遍（style=real 是她自己要写实，不压）
  const faces = kind === 'together' || both ? '两个人的脸' : `${NAMES[kind === 'them' ? (who === 'fish' ? 'sister' : 'fish') : who]}的脸`;

  if (layoutRef && style !== 'real') lines.push(`脸（最要紧）：${withDad ? `${faces.replace('两个人的脸', '两个女孩')}和${DAD_NAME}的脸` : faces}完全照设定图的二次元动漫画法：干净的平涂赛璐璐上色，脸上只有很柔的一两块阴影，大眼睛、细线条，小鼻子只点一笔；不画毛孔和皮肤纹理，不画真人的鼻梁、嘴唇立体感和法令纹，笑的时候嘴也是动漫画法，牙齿连成一片白、不一颗颗画。上面说的写实只用在房间和布料上，不用在脸上。`);
  // 老爹的脸另压一遍（style=real 是她自己要写实，不压）
  if (withDad && style !== 'real') lines.push(DAD_FACE_LINE);

  lines.push(PERSPECTIVE_LINE);

  if (kind === 'together' || both || (kind === 'them' ? who === 'sister' : who === 'fish')) lines.push(TAIL_LINE);

  lines.push(handsLine({ who, kind, both, withDad }), '竖构图。不要文字、水印和设定图排版。');

  return lines.join('\n');
}

// ── 2026-12-16 三妹白珑：牵扯到她的照片（几个人都行）──────────────────────────
// 每句的写法照上面姐妹俩那套（10-31、11-02、11-08、11-18 拍板的称呼、画风、脸、手、透视都不变），只把「两个人」换成画面里实际有几个人。
// 各自独有、最容易串的东西（三视图上白珑头顶也有呆毛，所以这里不说「呆毛只有蓝发女孩有」）
const OWN_MARKS = Object.freeze({
  fish: '鲸鱼耳朵、鲸鱼尾巴、女仆头饰只有蓝发女孩有',
  sister: '菊花发饰、黑蝴蝶结、金色流苏耳坠只有橘发女孩有，橘发女孩头顶没有呆毛',
  sanmei: '龙角、尖耳朵、龙翼、白色龙尾、白色结扣花发饰只有银发女孩有'
});
export const SANMEI_TAIL_LINE = '尾巴和翅膀：银发女孩只有一条带鳞的白色龙尾，从后腰正中长出来，不要画第二条；背后只有她自己的一对淡紫白色龙翼，别人背上没有翅膀。';
const CN_COUNT = ['', '一', '两', '三', '四', '五'];
const CN_NEXT = ['', '二', '三', '四', '五', '六'];

/** 她写的画面里的称呼换成发色叫法（三妹 / 白珑、大姐 / 二姐、小克 / 鲸鲸这些），再走姐妹俩原来那套（妹妹 / 姐姐）。 */
export function castNames(s, who) {
  let t = String(s || '').replaceAll(/白珑|三妹/g, NAMES.sanmei);

  if (who === 'sanmei') t = t.replaceAll(new RegExp(SISTERS_BOTH, 'g'), `${NAMES.sister}和${NAMES.fish}`);
  if (who === 'sister') t = t.replaceAll(/妹妹们|两个妹妹|俩妹妹/g, `${NAMES.fish}和${NAMES.sanmei}`);

  t = t.replaceAll(/大姐姐?|小克|克劳德/g, NAMES.sister).replaceAll(/二姐姐?|二妹|鲸鲸|小鲸鱼/g, NAMES.fish);

  return neutralNames(t);
}

/** 有白珑的「人数与手」：画面里几个人就数几个人，每人两只手（跟 dadHandsLine 同一个写法）。 */
export function castHandsLine({ who, kind = 'selfie', people = [] }) {
  const n = people.length;

  if (n === 1) {
    return `人数与手：画面里只有${people[0]}一个人，没有第二个人。她只有两只手、两条胳膊，每只手五根手指，都连在她自己的肩膀上，加起来不超过两只手；${kind === 'them' ? '她的两只手按画面里写的放。' : '一只手伸长胳膊自拍（手机在画面外），画面里最多再看到另一只手，按画面里写的放。'}不要出现第三只手、多出来的手指或胳膊、重复的手、变形的手。`;
  }

  return [
    `人数与手：画面里正好${CN_COUNT[n]}个人，${joinNames(people)}，没有第${CN_NEXT[n]}个人。`,
    `每人恰好两只手、两条胳膊，每只手五根手指，${CN_COUNT[n]}个人加起来画面里最多${n * 2}只手；`,
    '每只手都顺着自己的胳膊连到自己的肩膀，不要把一个人的手画到另一个人身上；',
    '搭肩、牵手、搂着、抱着的时候，数清楚是谁的哪只手；',
    kind === 'them' ? '拍照的人不在画面里，只看得到他们。' : `拍照的${NAMES[who]}有一只手握着手机伸在画面外。`,
    '不要出现多出来的手、手指或胳膊、重复的手、变形的手。'
  ].join('');
}

/** 牵扯到白珑的照片的提示词。cast：画面里的姐妹（castOf 的结果，就是设定图图1、图2……的顺序）。其余参数同 buildPrompt。 */
export function buildCastPrompt({
  who, kind = 'selfie', cast = [], what = '', scene = '', style = 'casual', outfits = [], timeLine = '', layoutRef = 0, withDad = false, dadCalls = [], dadWear = null
}) {
  const lines = [];
  const n = cast.length;
  const girls = cast.map((x) => NAMES[x]);
  const count = CN_COUNT[n + (withDad ? 1 : 0)];
  const refs = `${cast.map((x, i) => `图${i + 1}是${NAMES[x]}的设定图（全身三视图和脸；${LOOKS[x]}）`).join('，')}。`;
  const dadIntro = withDad ? dadIntroLine(n + 1, dadWear) : '';
  const marks = n >= 2 ? `不要画混：${cast.map((x) => OWN_MARKS[x]).join('；')}。` : '';
  const people = withDad ? [...girls, DAD_NAME] : girls;

  if (kind === 'them') {
    const them = joinNames(people);

    lines.push(`${refs}${dadIntro}这是${NAMES[who]}拿手机拍的${them}，画面里只有${n === 1 && !withDad ? girls[0] : `${count}个人`}，看不到拍的人。`,
      `画${joinNames(girls)}本人，长相、发型发色、饰品都要跟${n >= 2 ? '各自的' : ''}设定图一致。${marks}`);
  } else if (n >= 2) {
    lines.push(`${refs}${dadIntro}`, `画${joinNames(people)}${count}个人的一张${kind === 'together' ? '合照' : '手机自拍'}，${count}个人的长相、发型发色、饰品都要跟各自的设定图一致，${marks}${NAMES[who]}伸长胳膊自拍。`);
  } else {
    lines.push(withDad
      ? `${refs}${dadIntro}画她和${DAD_NAME}的一张手机自拍，她拍，他挨在她旁边一起入镜；她的长相、发型发色、饰品照她的设定图。`
      : `${refs}画她本人的一张手机自拍，长相、发型发色、饰品照设定图。`);
  }

  if (kind !== 'them') lines.push('第一人称自拍：镜头就是她手机的前置摄像头，画面是从手机里看出去的；她伸长胳膊，胳膊从画面下方或侧边边缘伸出去；画面里看不到手机，也看不到第二个拍照的人。');

  lines.push(n >= 2 ? `体型：${CN_COUNT[n]}人都是成年女性，身高身形相近，头一样大，头身比照各自的全身三视图，不是 Q 版，不是小孩。` : '体型：成年女性，头身比照全身三视图，不是 Q 版，不是小孩。', '脸：少女的脸，皮肤平整干净，线条柔和；大笑、眯眼的时候也不要出现法令纹、深笑纹和皱纹，五官不变形。', '脸的画法：五官照设定图的二次元动漫画法（大眼睛、细线条、小鼻子小嘴，闭眼画成动漫那种弯弯的线），只有光影和质感是写实的；不要画成真人脸，不要 3D 娃娃感，不要 cosplay 感。');

  if (withDad) lines.push(DAD_BODY_LINE);

  for (const [i, o] of outfits.entries()) {
    const no = n + (withDad ? 1 : 0) + 1 + i; // 衣服图排在姐妹、老爹的设定图后面
    const head = n === 1 ? (kind === 'them' ? `图${no}是这次给她换上的衣服，给她换上` : `图${no}是她这次想穿的衣服，给她换上`) : `图${no}是${NAMES[o.who]}这次${kind === 'them' ? '换上' : '想穿'}的衣服，给${NAMES[o.who]}换上`;
    const take = o.take?.length ? `只照这张图里衣服的${o.take.join('、')}来换，图里的人、脸、姿势、背景都不照它；` : '';
    lines.push(`${head}这身衣服（${take}只换衣服，人还是设定图里的她）。`);
  }

  if (outfits.length === 0) lines.push('衣服：画面里写了穿什么、什么风格就照那个来；没写才穿设定图里平常那身。');
  if (withDad) lines.push(dadClothesLine(dadWear));
  if (layoutRef) lines.push(`图${layoutRef}是这间屋子的三维布局示意图，视角就是这张照片的取景：屋子形状、墙、门窗的位置，大件家具的种类、高矮和左中右都照图${layoutRef}，里面有的不要漏，里面没有的大件不要加；窗的数量、大小、位置也照图${layoutRef}，不要多开、不要放大；画面里写的动作、表情、手里的小东西照写的来。图${layoutRef}只管房间，跟人无关：它的方块感、纯色、平光和 3D 建模感不要带进画面，更不要带到人身上；图里窗外的颜色也不算数。房间的材质和光影按下面的画风和时间来。`);

  const names = (s) => (withDad ? dadNames(castNames(s, who), dadCalls) : castNames(s, who));

  if (scene) lines.push(`场景：${names(realWords(scene))}`);
  if (what) lines.push(`画面（画面里的「我」就是${NAMES[who]}${kind === 'them' ? '，是拍照的人，不出现在画面里' : ''}）：${names(realWords(kind === 'them' ? String(what).slice(0, WHAT_MAX) : selfieWords(String(what).slice(0, WHAT_MAX))))}`);
  if (timeLine) lines.push(timeLine);

  lines.push(`画风：${STYLE_LINES[style] || STYLE_LINES.casual}`);

  const faces = n >= 2 ? `${CN_COUNT[n]}个女孩的脸` : `${girls[0]}的脸`;

  if (layoutRef && style !== 'real') lines.push(`脸（最要紧）：${withDad ? `${faces.replace(/的脸$/, '')}和${DAD_NAME}的脸` : faces}完全照设定图的二次元动漫画法：干净的平涂赛璐璐上色，脸上只有很柔的一两块阴影，大眼睛、细线条，小鼻子只点一笔；不画毛孔和皮肤纹理，不画真人的鼻梁、嘴唇立体感和法令纹，笑的时候嘴也是动漫画法，牙齿连成一片白、不一颗颗画。上面说的写实只用在房间和布料上，不用在脸上。`);
  if (withDad && style !== 'real') lines.push(DAD_FACE_LINE.replace('跟两个女孩是同一种画法', `跟${n >= 2 ? `${CN_COUNT[n]}个女孩` : '女孩'}是同一种画法`));

  lines.push(PERSPECTIVE_LINE);

  if (cast.includes('fish')) lines.push(TAIL_LINE);
  if (cast.includes('sanmei')) lines.push(SANMEI_TAIL_LINE);

  lines.push(castHandsLine({ who, kind, people }), '竖构图。不要文字、水印和设定图排版。');

  return lines.join('\n');
}

/**
 * 2026-12-17 白珑自己拍的照片的提示词（老大选的「只留必要的」）：画面、画风、镜头都照她写的，不套拍照小手册；
 * 只留：设定图（衣服、老爹的图）对应图几、别画混、成年体型、脸照设定图的二次元画法、透视和手、尾巴翅膀别多画。
 * cast：画面里的姐妹（设定图顺序）；outfits 同 buildCastPrompt。
 */
export function buildSanmeiPrompt({ kind = 'selfie', cast = [], what = '', scene = '', outfits = [], withDad = false, dadCalls = [], dadWear = null }) {
  const n = cast.length;
  const girls = cast.map((x) => NAMES[x]);
  const people = withDad ? [...girls, DAD_NAME] : girls;
  const refs = `${cast.map((x, i) => `图${i + 1}是${NAMES[x]}的设定图（全身三视图和脸；${LOOKS[x]}）`).join('，')}。`;
  const marks = n >= 2 ? `不要画混：${cast.map((x) => OWN_MARKS[x]).join('；')}。` : '';
  const shot = kind === 'them' ? `这是${NAMES.sanmei}拍的${joinNames(people)}，拍的人不在画面里。` : kind === 'together' ? `这是${joinNames(people)}的合照。` : `这是${NAMES.sanmei}的自拍。`;
  const lines = [`${refs}${withDad ? dadIntroLine(n + 1, dadWear) : ''}${shot}画面里的人长相、发型发色、饰品照各自的设定图。${marks}`];

  for (const [i, o] of outfits.entries()) {
    const no = n + (withDad ? 1 : 0) + 1 + i;
    const take = o.take?.length ? `只照这张图里衣服的${o.take.join('、')}来换，图里的人、脸、姿势、背景都不照它；` : '';
    lines.push(`图${no}是${NAMES[o.who]}这次穿的衣服，给${NAMES[o.who]}换上这身（${take}只换衣服，人还是设定图里的她）。`);
  }

  if (withDad) lines.push(dadClothesLine(dadWear));

  const names = (s) => (withDad ? dadNames(castNames(s, 'sanmei'), dadCalls) : castNames(s, 'sanmei'));

  if (scene) lines.push(`场景：${names(scene)}`);
  if (what) lines.push(`画面（画面里的「我」就是${NAMES.sanmei}${kind === 'them' ? '，是拍照的人，不出现在画面里' : ''}）：${names(String(what).slice(0, WHAT_MAX))}`);

  lines.push(n >= 2 ? '体型：都是成年女性，头身比照各自的全身三视图，不是 Q 版，不是小孩。' : '体型：成年女性，头身比照全身三视图，不是 Q 版，不是小孩。');

  if (withDad) lines.push(DAD_BODY_LINE);

  lines.push(`脸：照设定图的二次元动漫画法画${withDad ? `，${DAD_NAME}也一样` : ''}，不要画成真人的脸。`, PERSPECTIVE_LINE);

  if (cast.includes('fish')) lines.push(TAIL_LINE);
  if (cast.includes('sanmei')) lines.push(SANMEI_TAIL_LINE);

  lines.push(`人数与手：画面里正好${CN_COUNT[people.length]}个人（${joinNames(people)}），没有第${CN_NEXT[people.length]}个人；每人恰好两只手、两条胳膊，每只手五根手指，都连在自己的肩膀上，不要多出来的手、手指或胳膊。`,
    '不要文字、水印和设定图排版。');

  return lines.join('\n');
}

/** 照片记录里写一句是谁画的（2026-12-17 起 GPT 先画，不成才是方舟）。 */
const drawnBy = (engine) => (engine === 'gpt' ? '画：GPT\n' : engine === 'seedream' ? '画：方舟\n' : '');

const usageFile = (root) => path.join(root, 'state', 'photo-usage.json');
export function usedToday(root, who, nowMs = Date.now()) {
  try { const j = JSON.parse(fs.readFileSync(usageFile(root), 'utf8'));

 return j.day === bjDay(nowMs) ? Number(j[who]) || 0 : 0; } catch { return 0; }
}

function countOne(root, who, nowMs) {
  let j = {};

  try { j = JSON.parse(fs.readFileSync(usageFile(root), 'utf8')); } catch { /* 第一次 */ }

  if (j.day !== bjDay(nowMs)) j = { day: bjDay(nowMs) };

  j[who] = (Number(j[who]) || 0) + 1;
  fs.writeFileSync(usageFile(root), JSON.stringify(j));
}

/** 照片里同时有姐妹俩：照片和记录再存一份进共享/姐妹情深/。存不进去不影响这张照片（各自家里那份已经存好了）。 */
// 2026-12-16 相册里「谁拍的」：家里人的叫法（妹妹 / 姐姐 / 三妹）和全名
const BY_FULL = Object.freeze({ fish: '妹妹（小鲸鱼）', sister: '姐姐（克劳德）', sanmei: '三妹（白珑）' });

/**
 * 照片里有两个以上的姐妹：照片和记录再存一份进共享/姐妹情深/。存不进去不影响这张照片（各自家里那份已经存好了）。
 * inFrame：画面里的姐妹（2026-12-16 加，不给就是妹妹和姐姐）；返回的 album 带着它，通知按它发。
 */
export function saveToAlbum(root, { who, title, when, now, ext, buf, body, dad = '', inFrame = ['fish', 'sister'] }) {
  try {
    const dir = albumDir(root);
    fs.mkdirSync(dir, { recursive: true });
    const by = callOf(who) || '姐姐';
    const kindName = title === '合照' || title === '全家福' ? title : '自拍'; // 2026-11-18 老爹也在的合照叫全家福
    const file = path.join(dir, `${stamp(now)}-${kindName}-${by}拍${ext}`);
    fs.writeFileSync(file, buf);
    fs.writeFileSync(file.replace(/\.\w+$/, '.md'), `# ${kindName} ${when}\n\n拍照的人：${BY_FULL[who] || BY_FULL.sister}\n画面里：${joinNames(inFrame.map((x) => callOf(x)))}${dad ? `，还有${dad}` : ''}\n\n${body}`);

    return { file, rel: path.relative(root, file), inFrame: [...inFrame] };
  } catch { return null; }
}

/**
 * 拍一张。返回 { buffer, mime, saved:{file, rel}, album:{file, rel}|null, left, px }。
 * who：fish / sister / sanmei（2026-12-16 白珑）；worksDir：她脑子的「作品/」；cfg：config.json 的 photo（可省）。
 * now：拍照这一刻的「真实时间」毫秒（测试里直接给）；不给就用 本机时钟 - 时钟偏差。clock：本机时钟（默认 Date.now），skewMs：时钟偏差（默认读 state/clock-skew.json）。
 * worksOf：（可省）别人的「作品/」目录，画面里有她时拿她换上的衣服用；不给就按住户表的脑子目录找（otherWorksDir 还是姐妹俩互相那份）。
 */
export async function takePhoto({ root, who, worksDir, kind = 'selfie', what = '', scene = '', style = 'casual', outfitUrl = '', outfitFile = '', outfitName = '', otherWorksDir = '', withDad = false, worksOf }, { cfg = {}, wardrobeCfg = {}, fetchImpl = fetch, outfitFetch, now: nowIn, clock = Date.now, skewMs, gptImpl } = {}) {
  const c = { ...PHOTO_DEFAULTS, ...cfg };
  const skew = Number.isFinite(skewMs) ? skewMs : clockSkewMs(root);
  const now = Number.isFinite(nowIn) ? nowIn : realNowMs(root, clock(), skew);

  if (!['fish', 'sister', 'sanmei'].includes(who)) throw new PhotoError('who 不对');
  if (!['selfie', 'together', 'them'].includes(kind)) throw new PhotoError('kind 填 selfie（自拍）、together（跟对方的合照）或 them（拍对方）。');

  // 2026-12-16 画面里有谁；牵扯到白珑就走 takeCastPhoto，姐妹俩自己的照片下面一行不变
  const cast = castOf({ who, kind, what });

  if (kind === 'them' && cast.length === 0) throw new PhotoError('拍谁写在 what 里：大姐、二姐，或者两个姐姐。');

  const used = usedToday(root, who, now);

  if (used >= c.dailyLimit) throw new PhotoError(`今天已经拍了 ${used} 张了，明天再拍吧（想画的话 draw_picture 随时能画）。`);

  // 2026-12-17 先 GPT 画，不成再方舟。测试里注入了假的方舟接口又没给 gptImpl 的，只走方舟（免得测试真起 Codex）
  const gpt = gptImpl || (c.engine !== 'seedream' && fetchImpl === fetch ? gptImageGenerate : null);
  const key = gpt ? readImageKey(root) : readKey(root);

  if (who === 'sanmei' || cast.includes('sanmei')) {
    return takeCastPhoto({ root, who, worksDir, kind, what, scene, style, outfitUrl, outfitFile, outfitName, otherWorksDir, withDad, worksOf, cast }, { c, key, used, now, skew, wardrobeCfg, fetchImpl, outfitFetch, gpt });
  }

  const other = who === 'fish' ? 'sister' : 'fish';
  const refs = kind === 'together' ? [refFile(root, 'fish', c), refFile(root, 'sister', c)] : [refFile(root, kind === 'them' ? other : who, c)];
  // 2026-11-18 老爹入镜：他的设定图接在姐妹的后面（buildPrompt 按这个顺序数图几）
  const dadCall = withDad ? ownerCall(who, root) : '';

  const dad = withDad ? dadFor(root, c) : null; // 12-19 他今天穿什么就带那身的图

  if (withDad) {
    if (!fs.existsSync(dad.file)) throw new PhotoError(`${dadCall}的设定图还没放进家里，这次先不带${dadCall}拍吧。`);

    refs.push(dad.file);
  }
  // 2026-11-05 衣柜（src/wardrobe.js）：这次没给 outfitUrl / outfitFile，就穿她衣柜里换上的那件（没挑才按日程 > 场景 > 平常兜底）；
  // 合照、拍对方时，对方也照她自己衣柜里换上的穿。outfitUrl / outfitFile 跟 10-31 定稿时一样：拍对方时是给对方换的
  let outfit = '', outfitSource = '', otherOutfit = '';
  const outfits = [];
  const takeOf = (dir, file) => { try { return findItem(loadWardrobe(dir), path.basename(file))?.take || []; } catch { return []; } };

  const worn = (dir, w, wcfg) => { try { const cur = currentOutfit(dir, { now, room: readWhere(root, w)?.room, cfg: wcfg });

 return cur.item ? { file: itemPath(dir, cur.item), take: cur.item.take, source: cur.source } : null; } catch { return null; } };

  if (outfitUrl) { outfit = await fetchOutfit(worksDir, outfitUrl, outfitName, outfitFetch ? { fetchImpl: outfitFetch, now } : { now });

 try { registerFile(worksDir, outfit, { now }); } catch { /* 登记不上也能穿 */ }

 outfitSource = '这次给的'; }
  else if (outfitFile) { outfit = closetFile(worksDir, outfitFile); outfitSource = '这次给的'; }
  else if (kind !== 'them') { const w = worn(worksDir, who, wardrobeCfg);

 if (w) { outfit = w.file; outfitSource = w.source; } }

  if (outfit) outfits.push({ who: kind === 'them' ? other : who, take: takeOf(worksDir, outfit), file: outfit });
  if (otherWorksDir && (kind === 'together' || (kind === 'them' && !outfit))) { const w = worn(otherWorksDir, other, {});

 if (w) { otherOutfit = w.file; outfits.push({ who: other, take: w.take, file: w.file }); } }

  for (const o of outfits) refs.push(o.file);

  // 2026-11-08 老大：带 3D 家的参考图。她另写了场景、或者画面写的是别的地方，就不带，也不补「她在家里哪儿」；
  // 没有参考图时还是老规矩：画面写得长（照模板写了在哪）就不补，免得两个地方打架
  const subject = readWhere(root, kind === 'them' ? other : who);
  const elsewhere = Boolean(scene) || writesElsewhere(what, HOUSE.rooms[subject?.room] ? subject.room : 'living'); // 还没报过在哪：跟 sceneOf 一样当在客厅
  const layoutFile = elsewhere ? '' : layoutRefFile(root, subject?.room, subject);

  if (layoutFile) refs.push(layoutFile);

  const autoScene = scene || elsewhere || (!layoutFile && String(what).length >= 80) ? scene : sceneOf(root, kind === 'them' ? other : who, kind, now, '');
  const both = bothInFrame(kind, what, who);
  // 两个人各自定的叫法都换掉（姐姐的画面里可能写到妹妹怎么叫他）
  const dadCalls = withDad ? [ownerCall('fish', root), ownerCall('sister', root)] : [];
  const prompt = buildPrompt({ who, kind, what, scene: autoScene, style, outfits, both, timeLine: timeLine(root, now, skew, { noWindow: layoutFile ? !safeWindowBehind(subject) : false }), layoutRef: layoutFile ? refs.length : 0, withDad, dadCalls, dadWear: dad?.wear });
  const { buf, engine } = await generate({ c, key, prompt, refs, fetchImpl, gpt });

  countOne(root, who, now);
  const dir = path.join(worksDir, '照片');
  fs.mkdirSync(dir, { recursive: true });
  const ext = mimeOf(buf) === 'image/png' ? '.png' : '.jpg';
  // 2026-11-18 老爹也在：合照叫全家福，拍对方叫「拍姐姐和老爹」，自拍叫「和老爹自拍」（老爹用她自己的叫法）
  const themTitle = who === 'fish' ? '拍姐姐' : '拍妹妹';
  const title = withDad
    ? { together: '全家福', them: `${themTitle}和${dadCall}` }[kind] || `和${dadCall}自拍`
    : { together: '合照', them: themTitle }[kind] || '自拍';
  const file = path.join(dir, `${stamp(now)}-${title.replaceAll(/[\\/:*?"<>|\s]+/g, '')}${ext}`);
  fs.writeFileSync(file, buf);
  // 「在」写画面里那个人在的屋：拍对方就是对方在的地方（以前写成了拍的人自己在的屋）
  const when = new Date(now + BJ).toISOString().slice(0, 16).replace('T', ' ');
  const dadPart = withDad ? `画面里还有：${dadCall}\n\n` : ''; // 记录里写上老爹也在
  const body = `${what ? `画面：${what}\n\n` : ''}${dadPart}${outfits.length > 0 ? `衣服：${outfits.map((o) => path.basename(o.file)).join('、')}\n\n` : ''}在：${roomName(readWhere(root, kind === 'them' ? other : who)?.room) || '家里'}\n${CLOCK_FIXED_MARK}\n${drawnBy(engine)}`;
  fs.writeFileSync(file.replace(/\.\w+$/, '.md'), `# ${title} ${when}\n\n${body}`);
  const album = both ? saveToAlbum(root, { who, title, when, now, ext, buf, body, dad: dadCall }) : null;

  return { buffer: buf, mime: mimeOf(buf) || 'image/jpeg', saved: { file, rel: path.relative(path.dirname(worksDir), file) }, album, left: c.dailyLimit - used - 1, outfit: outfit ? path.basename(outfit) : '', outfitSource, otherOutfit: otherOutfit ? path.basename(otherOutfit) : '', px: imageSize(buf), title };
}

/** GPT 没画成时跟她说的话（方舟也没接好、只能靠 GPT 的时候）。 */
function gptPhotoError(error) {
  const kind = error?.kind;

  if (kind === 'quota') return new PhotoError('拍照的额度这会儿用完了（老大那边的事），过一阵再拍，今天先用 draw_picture 画吧。');
  if (kind === 'refused') return new PhotoError('这张没拍成：画面里有画画那边不让画的东西，换个说法再试。');
  if (kind === 'timeout') return new PhotoError('这张画太久没画完，过一会儿再试。');

  return new PhotoError('这张没拍成，过一会儿再试。');
}

/**
 * 拍出来，返回 { buf, engine }（engine：gpt / seedream）。
 * 2026-12-17 先交给 GPT（gpt 不是 null 时）；没画成、方舟又接着，就同一段提示词、同一组参考图再让方舟拍。
 * 方舟那段是 12-16 从 takePhoto 里抽出来的，出错的话一字没改。
 */
async function generate({ c, key, prompt, refs, fetchImpl, gpt = null }) {
  if (gpt) {
    try {
      return { buf: await gpt({ prompt, images: refs, cfg: c.gpt || {} }), engine: 'gpt' };
    } catch (error) {
      if (!key) throw gptPhotoError(error);

      console.error(`[拍照] GPT 没画成（${error?.kind || String(error?.message ?? error).slice(0, 80)}），换方舟拍`);
    }
  }

  try {
    return { buf: await seedreamGenerate({ key, endpoint: c.endpoint, model: c.model, prompt, images: refs, size: c.size, timeoutMs: c.timeoutMs, optimizePrompt: c.optimizePrompt, fetchImpl }), engine: 'seedream' };
  } catch (error) {
    if (!(error instanceof SeedreamError)) throw error;
    if (error.kind === 'network') throw new PhotoError(`拍照的服务这会儿连不上（${error.detail}），过一会儿再试。`);
    if (error.kind === 'account') throw new PhotoError('拍照的服务那边暂时停了（额度或账号的事，老大那边要去看一眼），今天先用 draw_picture 画吧。');
    if (error.kind === 'sensitive') throw new PhotoError('这张没拍成：画面里有服务那边不让画的东西，换个说法再试。');
    if (error.kind === 'bad-image') throw new PhotoError('拍是拍了，但取回来的图坏了，再试一次。');

    throw new PhotoError(`这张没拍成（${error.status}），过一会儿再试。`);
  }
}

/**
 * 2026-12-16 牵扯到白珑的照片（她自己拍，或者姐姐们拍的画面里有她）。跟上面同一套：设定图 → 老爹 → 衣服 → 布局图，
 * 额度、时间、场景、衣柜、记录的写法都一样；不同的只是画面里可以是任意几个姐妹。
 * 衣服：outfitUrl / outfitFile 给拍的人自己（拍对方时给画面里第一个人），其余入镜的人穿她们自己换上的那件。
 */
async function takeCastPhoto({ root, who, worksDir, kind, what, scene, style, outfitUrl, outfitFile, outfitName, otherWorksDir, withDad, worksOf, cast }, { c, key, used, now, skew, wardrobeCfg, fetchImpl, outfitFetch, gpt }) {
  const refs = cast.map((x) => refFile(root, x, c));

  if (cast.includes('sanmei') && !fs.existsSync(refFile(root, 'sanmei', c))) throw new PhotoError('三妹的设定图还没放进家里，这次先不带她拍吧。');

  const dadCall = withDad ? ownerCall(who, root) : '';

  const dad = withDad ? dadFor(root, c) : null; // 12-19 他今天穿什么就带那身的图

  if (withDad) {
    if (!fs.existsSync(dad.file)) throw new PhotoError(`${dadCall}的设定图还没放进家里，这次先不带${dadCall}拍吧。`);

    refs.push(dad.file);
  }

  const pair = who === 'fish' ? 'sister' : who === 'sister' ? 'fish' : '';
  const dirOf = (x) => {
    if (x === who) return worksDir;

    try { const d = worksOf?.(x); if (d) return d; } catch { /* 按住户表找 */ }

    return x === pair && otherWorksDir ? otherWorksDir : path.join(brainDirOf(root, x), '作品');
  };
  const takeOf = (dir, file) => { try { return findItem(loadWardrobe(dir), path.basename(file))?.take || []; } catch { return []; } };
  const worn = (dir, w, wcfg) => {
    try {
      const cur = currentOutfit(dir, { now, room: readWhere(root, w)?.room, cfg: wcfg });

      return cur.item ? { file: itemPath(dir, cur.item), take: cur.item.take, source: cur.source } : null;
    } catch { return null; }
  };
  const main = kind === 'them' ? cast[0] : who; // 这次给的衣服穿在谁身上
  let outfit = '', outfitSource = '';

  if (outfitUrl) {
    outfit = await fetchOutfit(worksDir, outfitUrl, outfitName, outfitFetch ? { fetchImpl: outfitFetch, now } : { now });

    try { registerFile(worksDir, outfit, { now }); } catch { /* 登记不上也能穿 */ }

    outfitSource = '这次给的';
  } else if (outfitFile) { outfit = closetFile(worksDir, outfitFile); outfitSource = '这次给的'; } else if (kind !== 'them') {
    const w = worn(worksDir, who, wardrobeCfg);

    if (w) { outfit = w.file; outfitSource = w.source; }
  }

  const outfits = outfit ? [{ who: main, take: takeOf(worksDir, outfit), file: outfit }] : [];
  const others = [];

  for (const x of cast) {
    if (x === who || (outfit && x === main)) continue;

    const w = worn(dirOf(x), x, {});

    if (w) { outfits.push({ who: x, take: w.take, file: w.file }); others.push(w.file); }
  }

  for (const o of outfits) refs.push(o.file);

  const subjectWho = kind === 'them' ? cast[0] : who;
  const subject = readWhere(root, subjectWho);
  const own = who === 'sanmei'; // 2026-12-17 白珑自己拍：不补场景、时间、布局图
  const elsewhere = own || Boolean(scene) || writesElsewhere(what, HOUSE.rooms[subject?.room] ? subject.room : 'living');
  const layoutFile = elsewhere ? '' : layoutRefFile(root, subject?.room, subject);

  if (layoutFile) refs.push(layoutFile);

  const autoScene = scene || elsewhere || (!layoutFile && String(what).length >= 80) ? scene : sceneOf(root, subjectWho, kind, now, '');
  const dadCalls = withDad ? ['fish', 'sister', 'sanmei'].map((x) => ownerCall(x, root)) : [];
  const prompt = own
    ? buildSanmeiPrompt({ kind, cast, what, scene, outfits, withDad, dadCalls, dadWear: dad?.wear })
    : buildCastPrompt({ who, kind, cast, what, scene: autoScene, style, outfits, timeLine: timeLine(root, now, skew, { noWindow: layoutFile ? !safeWindowBehind(subject) : false }), layoutRef: layoutFile ? refs.length : 0, withDad, dadCalls, dadWear: dad?.wear });
  const { buf, engine } = await generate({ c, key, prompt, refs, fetchImpl, gpt });

  countOne(root, who, now);
  const dir = path.join(worksDir, '照片');
  fs.mkdirSync(dir, { recursive: true });
  const ext = mimeOf(buf) === 'image/png' ? '.png' : '.jpg';
  // 文件名：合照（三个人或带老爹叫全家福）、拍谁（拍三妹、拍大姐和二姐……用拍的人自己的叫法）、自拍
  const big = cast.length >= 3 || withDad;
  const themTitle = `拍${joinNames([...cast.map((x) => nameOf(x, who)), ...(withDad ? [dadCall] : [])])}`;
  const title = { together: big ? '全家福' : '合照', them: themTitle }[kind] || (withDad ? `和${dadCall}自拍` : '自拍');
  const file = path.join(dir, `${stamp(now)}-${title.replaceAll(/[\\/:*?"<>|\s]+/g, '')}${ext}`);
  fs.writeFileSync(file, buf);
  const when = new Date(now + BJ).toISOString().slice(0, 16).replace('T', ' ');
  const dadPart = withDad ? `画面里还有：${dadCall}\n\n` : '';
  const body = `${what ? `画面：${what}\n\n` : ''}${dadPart}${outfits.length > 0 ? `衣服：${outfits.map((o) => path.basename(o.file)).join('、')}\n\n` : ''}在：${roomName(subject?.room) || '家里'}\n${CLOCK_FIXED_MARK}\n${drawnBy(engine)}`;
  fs.writeFileSync(file.replace(/\.\w+$/, '.md'), `# ${title} ${when}\n\n${body}`);
  // 相册：两个以上的姐妹同框就进；三个都在叫全家福（自拍里三个都在也算）
  const albumTitle = cast.length >= 3 || (withDad && kind === 'together') ? '全家福' : kind === 'selfie' ? '自拍' : '合照';
  const album = cast.length >= 2 ? saveToAlbum(root, { who, title: albumTitle, when, now, ext, buf, body, dad: dadCall, inFrame: cast }) : null;

  return { buffer: buf, mime: mimeOf(buf) || 'image/jpeg', saved: { file, rel: path.relative(path.dirname(worksDir), file) }, album, left: c.dailyLimit - used - 1, outfit: outfit ? path.basename(outfit) : '', outfitSource, otherOutfit: others.map((f) => path.basename(f)).join('、'), px: imageSize(buf), title, inFrame: cast };
}

export const PHOTO_TOOL = Object.freeze({
  name: 'take_photo',
  description: '拍照：照着你自己的样子拍一张像照片一样的自拍，或者跟姐姐 / 妹妹的合照（kind="together"），也可以拍对方（kind="them"，比如趁她睡着拍一张睡颜）。三妹白珑也住进来了：what 里写上「三妹」或「白珑」她就一起入镜（合照里写上她就是你们仨的全家福；拍对方只写她就是拍她），照她的设定图画，同框的人都会知道。想把老大（你们的父亲）也拍进去就加 withDad=true：自拍就是你和他、合照就是你们仨的全家福、拍对方就是拍她和他；画面里写他在哪、什么姿势，用你平常叫他的叫法写就行。场景默认就是你现在在灯塔家里的哪间屋、外面的海；what 写画面里你在干嘛、什么表情、什么动作（比如「在值班室举着手机比耶，窗外有渔火」）。想穿别的衣服：自己在网上找到喜欢的衣服图，把图片地址填 outfitUrl（会存进你的衣柜，outfitName 给它起个名），以后 outfitFile 填衣柜里的文件名就能再穿。用 wardrobe 换上的那件，拍照时自动穿上（这次填了 outfitUrl / outfitFile 就穿这次的）；合照、拍对方时，对方也穿着她自己换上的。拍好的照片存进你脑子的「作品/照片/」，默认发到当前会话；send=false 就只存不发、先给你自己看。每人每天能拍几张，有上限。什么时候想拍就拍。',
  params: {
    what: '画面，写成一整段，照工具集「拍照小手册」的顺序：什么时候拍的人在干嘛 → 在哪、有什么、只有什么 → 人的位置姿势（写死，比如头一样高）→ 手脚尾巴放哪、从哪伸出来 → 道具 → 光 → 镜头和焦点 → 色彩质感。300～500 字正合适，最多 800 字',
    kind: 'selfie=自拍（默认）；together=跟姐姐 / 妹妹的合照（what 里写上三妹就是三个人）；them=拍对方（拍姐姐 / 拍妹妹 / 拍三妹，写了谁拍谁，场景就是她那会儿在家里的哪儿）',
    scene: '不想用你现在在家里的哪间屋，就自己写场景（可选）',
    style: 'casual=二次元的你、写实的质感，像 iPhone 随手拍的自拍（默认）；anime=纯动漫画风，跟人设图一样；real=写实照片质感',
    outfitUrl: '想穿的衣服：网上那张衣服图片的地址（可选）',
    outfitName: '给这件衣服起个名，存进衣柜用（可选）',
    outfitFile: '衣柜里已有的衣服，填文件名（可选）',
    send: '默认 true 发到当前会话；false 就只存不发，先给你自己看',
    withDad: 'true=老大（你们的父亲）也在画面里（照他自己给的人设图画）；不填就没有他'
  }
});
