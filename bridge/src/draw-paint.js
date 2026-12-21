// 画画上色（2026-11-06 老大批的申请第一条，workspace/妈妈/申请-画画升级-2026-11-06.md）：
// 她照旧用 draw_picture 写 SVG / canvas 画草稿，草稿当参考图交给 Seedream（跟拍照同一个服务、同一把钥匙），
// 按她写的画法（水彩、油画、厚涂……）画成一幅完整的画。构图、位置、配色都跟着草稿走，模型只画笔触、光影、质感。
// 两个人同名同参数（draw_picture 的 paint）。每人每天 4 张，北京时间算，单独记在 state/paint-usage.json，不占拍照的 6 张；
// config 的 draw.paint 能改：{ enabled: false } 关掉，dailyLimit 改张数（妹妹在 config.json，姐姐在 sister/config.json）。
// 拍照是老大定稿的，这里只复用调 Seedream 的那段（src/seedream.js）和拍照那套「不叫妹妹 / 姐姐」的换词，不碰拍照的画风、模板、限额。
import fs from 'node:fs';
import path from 'node:path';
import { PHOTO_DEFAULTS, NAMES, LOOKS, neutralNames } from './photo.js';
import { readImageKey, seedreamGenerate, SeedreamError, mimeOf } from './seedream.js';
import { imageSize } from './photo-album.js';
import { DrawError } from './draw-picture.js';
import { createCanvas, loadImage } from '@napi-rs/canvas';
import { isResident } from './residents.js';

export const PAINT_DEFAULTS = Object.freeze({
  enabled: true,
  dailyLimit: 4,
  endpoint: PHOTO_DEFAULTS.endpoint,
  model: 'doubao-seedream-5-5-261028', // 2026-11-19 老大看了对比换 5.5（人更像、更快、更便宜）；拍照仍是定稿的 5.0
  jpegQuality: 92, // 5.5 回的是 2MB 多的 PNG，存之前转成 jpg
  size: 'auto', // auto = 跟草稿一样的比例，总像素 150 万左右；也可以写死成 "1440x1080" 这种
  timeoutMs: 240_000,
  optimizePrompt: false
});

export const PAINT_STYLE_MAX = 30;
export const PAINT_NOTE_MAX = 300;

/** 上色没成（没开、超额、没钥匙、接口出错）。话是给她看的；草稿照样存、照样能发。 */
export class PaintError extends DrawError {
  constructor(message, reason = '') {
    super(message, reason);
    this.name = 'PaintError';
  }
}

// 几种常见画法多写一句它长什么样（她写的别的画法原样用）
const STYLE_HINTS = {
  水彩: '透明水彩：颜色薄薄地一层层叠上去，边缘有水痕、自然晕开，留白透气，看得到水彩纸的纹理',
  油画: '油画：看得到笔触和颜料的厚度，颜色饱满，亮处厚涂、暗处薄而透',
  厚涂: '厚涂（数字绘画）：大块笔刷铺色，体积感强，光影明确，边缘有软有硬',
  铅笔: '铅笔 / 彩铅：细细的排线，纸面的颗粒感，下笔轻重有变化',
  彩铅: '彩色铅笔：细细的排线一层层叠色，纸面的颗粒感，下笔轻重有变化',
  版画: '版画：木刻或丝网的质感，色块平整，看得到刻痕和套色时轻微的错位',
  蜡笔: '蜡笔 / 油画棒：粗粗的笔触，颜色厚、带蜡质颗粒，纸纹从笔触缝里透出来',
  油画棒: '油画棒：粗粗的笔触，颜色厚、带蜡质颗粒，纸纹从笔触缝里透出来',
  素描: '素描：铅笔的黑白灰，排线和涂抹出明暗，看得到纸面颗粒和擦出来的高光',
  速写: '速写：几笔快速的铅笔或钢笔线条，线有轻重和停顿，留白多，不求画满',
  炭笔: '炭笔：浓黑的炭痕和抹开的灰调，粗犷有力，纸纹明显',
  钢笔: '钢笔画：细细的墨线，靠排线的疏密出明暗',
  漫画: '漫画：干净的线稿，平涂加简单的阴影块，像漫画书里的一格',
  水墨: '水墨：墨色有浓淡干湿，笔锋和飞白看得出来，宣纸上的晕染',
  国画: '国画：工笔或写意的笔墨，宣纸上的晕染，设色清雅'
};

const BJ = 8 * 3600e3;
const bjDay = (ms) => new Date(ms + BJ).toISOString().slice(0, 10);

/** 上色用的画布：auto 时跟草稿同比例、总像素约 150 万（宽高取 16 的倍数）；写死的 "宽x高" 原样用。 */
export function paintSize(width, height, size = 'auto') {
  if (size && size !== 'auto') return String(size);

  const w0 = Number(width) > 0 ? Number(width) : 1024;
  const h0 = Number(height) > 0 ? Number(height) : 768;
  const ratio = Math.min(4, Math.max(1 / 4, w0 / h0));
  const area = 1_500_000;
  const snap = (n) => Math.max(512, Math.round(n / 16) * 16);

  return `${snap(Math.sqrt(area * ratio))}x${snap(Math.sqrt(area / ratio))}`;
}

/** 素描、速写、炭笔、钢笔、线稿、黑白这类单色画法（写了「彩」「上色」的不算）：不照搬草稿的颜色，只照明暗。 */
export const isMonoStyle = (style) => /素描|速写|炭笔|炭精|钢笔|针管|线稿|黑白|单色/.test(style) && !/彩|上色/.test(style);

/** 拼给 Seedream 的话。who 是画画的人（fish / sister）。 */
export function buildPaintPrompt({ who, style, note = '', title = '', caption = '' }) {
  const s = String(style || '').trim().slice(0, PAINT_STYLE_MAX);
  const lines = [];
  lines.push(`图1是${NAMES[who] || '她'}自己画的一张草稿${title ? `，叫《${neutralNames(title)}》` : ''}。照着这张草稿，画成一幅完整的${s}作品。`);
  const colors = isMonoStyle(s)
    ? '这种画法本身是单色的：不照搬草稿的颜色，只照草稿的明暗——草稿里亮的地方亮、暗的地方暗。'
    : '草稿的配色就是这幅画的配色，色相不变，只加上明暗和细微的色彩变化。';
  lines.push(`构图跟草稿一模一样：画面里有什么、每样东西在哪、多大、朝哪边，都不挪、不改；${colors}`, `只把笔触、光影和质感画出来。画法：${STYLE_HINTS[s] || s}。`, '不加草稿里没有的人、动物和东西；草稿里没有字就不要加文字，不要签名、水印、边框。');

  if (note) lines.push(`想要的感觉（画里的「我」是${NAMES[who] || '她'}）：${neutralNames(String(note).slice(0, PAINT_NOTE_MAX))}`);
  if (caption) lines.push(`她对这幅画的一句话：${neutralNames(String(caption).slice(0, 200))}`);

  // 画到她们自己：沿用拍照那套叫法（蓝发女孩 / 橘发女孩，不叫妹妹 / 姐姐），再把长相点一句
  const said = neutralNames(`${title} ${caption} ${note}`);
  const people = Object.keys(NAMES).filter((k) => said.includes(NAMES[k]) || (k === who && /我/.test(`${note}${caption}`)));

  if (people.length > 0) lines.push(`画里要是有${people.map((k) => NAMES[k]).join('、')}：${people.map((k) => `${NAMES[k]}是${LOOKS[k]}`).join('；')}。都是少女，人的位置、姿势和大小照草稿。`);

  lines.push('画面比例跟草稿一样。');

  return lines.join('\n');
}

const usageFile = (root) => path.join(root, 'state', 'paint-usage.json');

/** 今天（北京时间）已经上色几张。 */
export function paintUsedToday(root, who, nowMs = Date.now()) {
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

/** PNG 转成 jpg（5.5 回的 PNG 一张 2MB 多，发 QQ、存画册都太大）；本来就是 jpg、或转不了，就原样用。 */
export async function toJpeg(buf, quality = PAINT_DEFAULTS.jpegQuality) {
  if (mimeOf(buf) !== 'image/png') return buf;

  try {
    const img = await loadImage(buf);
    const canvas = createCanvas(img.width, img.height);
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#ffffff'; // 透明的地方垫白，不然转出来是黑的
    ctx.fillRect(0, 0, img.width, img.height);
    ctx.drawImage(img, 0, 0);

    return await canvas.encode('jpeg', quality);
  } catch {
    return buf;
  }
}

const PAINT_ERRORS = {
  account: '上色的服务那边暂时停了（额度或账号的事，老大那边要去看一眼）。',
  sensitive: '服务那边觉得画里有不让画的东西，换个说法或者改改草稿再试。',
  'bad-image': '上色是上了，但取回来的图坏了，可以再试一次。'
};

/**
 * 拿草稿去上色。返回 { buffer, mime, size, left }；没成抛 PaintError（只有成了才记一张）。
 * nowMs 是真实时间（已经扣掉时钟偏差）。fetchImpl 可注入（测试用假的）。
 */
export async function paintPicture({ root, who, png, style, note = '', title = '', caption = '', width, height, cfg = {}, fetchImpl = fetch, nowMs = Date.now() }) {
  const c = { ...PAINT_DEFAULTS, ...cfg };

  if (!isResident(who) || !root) throw new PaintError('上色这会儿用不了（不知道是谁在画）。', 'no-who'); // 2026-12-16 住户表：白珑也能上色（每人每天各算各的）
  if (c.enabled === false) throw new PaintError('上色现在关着。', 'off');

  const limit = Number(c.dailyLimit) >= 0 ? Number(c.dailyLimit) : PAINT_DEFAULTS.dailyLimit;
  const used = paintUsedToday(root, who, nowMs);

  if (used >= limit) throw new PaintError(`今天已经上色 ${used} 张了（每天 ${limit} 张），明天再上色吧。`, 'limit');

  const key = readImageKey(root);

  if (!key) throw new PaintError('上色的服务还没接好（老大那边还没配好）。', 'no-key');

  const size = paintSize(width, height, c.size);
  let buf;

  try {
    buf = await seedreamGenerate({ key, endpoint: c.endpoint, model: c.model, prompt: buildPaintPrompt({ who, style, note, title, caption }), images: [png], size, timeoutMs: c.timeoutMs, optimizePrompt: c.optimizePrompt, fetchImpl });
  } catch (error) {
    if (!(error instanceof SeedreamError)) throw error;
    if (error.kind === 'network') throw new PaintError(`上色的服务这会儿连不上（${error.detail}），过一会儿再试。`, 'network');

    throw new PaintError(PAINT_ERRORS[error.kind] || `这张没上成色（${error.status}），过一会儿再试。`, error.kind);
  }

  if (!mimeOf(buf)) throw new PaintError(PAINT_ERRORS['bad-image'], 'bad-image');

  buf = await toJpeg(buf, c.jpegQuality);
  const mime = mimeOf(buf);
  countOne(root, who, nowMs);
  const px = imageSize(buf);

  return { buffer: buf, mime, size, width: px?.w || 0, height: px?.h || 0, left: Math.max(0, limit - used - 1) };
}
