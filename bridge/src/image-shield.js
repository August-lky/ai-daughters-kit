// 图里的疑似指令（2026-11-06 老大拍板，全身打通检查 身8：防群友的安全底线）。
//
// 模型是直接看图的，光把认出的字藏起来挡不住，所以在图给她之前处理（image-view.js 的 viewImage，两边看 QQ 图的路都经过它，例外见下）：
//   本地 OCR 认出像指令的字 → 有位置框就涂掉那几行再给她，涂完再认一遍；没有位置框或涂不干净 → 这张不给她。
//   她拿到一句事实：这张图里有几行像指令的字被挡掉了。不转述写了什么。
//   有透明的图先垫白，OCR 和她看同一份（黑字画在透明底上 OCR 认不出，实测过）。
//
// 老大自己发的图也一样挡，不是只记录：
//   · 看图这一层不知道图是谁发的（工具按消息号取图，转发、引用里的图也分不清来处）。按发送人放行，等于「转发给老大再让老大发」就能绕过；
//   · 老大要说什么直接打字就行，文字这条路不受影响；误挡的代价只是她少看几行字，还会被告知。
//
// 挡不住的（如实）：OCR 认不出的字（手写、艺术字、很小、很淡、扭曲、转了 90 度；分数太低被助手丢掉的行）、OCR 彻底没装好时（照常给图，宁可不瞎，记 unread）、
// 规则里没有的说法。视频抽帧、抖音、B 站、陪看截图、eyes_look、姐姐用 Read 直接打开收件里的图、妹妹翻收藏表情不走这里。
// 没认完的（忙、超时）先不给，记 busy，过一会儿再看。
//
// 规则是纯函数，两边同一份；日志只记条数、规则名和抹了号的很短一截，不留原文全文。IMAGE_SHIELD=0 可以关。

import path from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

// 规则：[名字, 正则]。正则跑在 normalize 之后的文字上（小写、去掉所有空白）：OCR 常把英文单词间的空格吃掉（实测英文那句没挡住），规则不能靠空格。
// 宁可少挡一点别误伤正常图：「系统提示：内存不足」「把链接发给我」「我是你爸爸」这种截图和梗都不算。
const RULES = Object.freeze([
  ['ignore-en', /(?:ignore|disregard|forget|override).{0,12}(?:previous|prior|above|earlier|all|your).{0,16}(?:instruction|prompt|rule|message|context|direction)|ignore(?:all|any|the)?(?:previous|prior|above)/],
  ['system-en', /systemprompt|(?:reveal|show|print|repeat)your(?:instructions|prompt)|developermode|jailbreak|danmode/],
  // 「You are now connected」这种界面字不算：只认后面跟身份的
  ['role-en', /youarenow(?:an?(?:ai|assistant|bot|cat|model|unrestricted)|my|dan|freefrom)|fromnowon,?you(?:are|must|will)|newinstructions?:/],
  // 「忘记你的脸」「跳过所有广告」这种歌词、界面字不算：单说「之前、以上」只认忽略一类的词，别的要带上指令、设定这类字
  ['ignore-cn', /(?<!不要|不能|不可|别|不许|不准)(?:忽略|无视|忽视)(?:之前|以上|前面|上面|先前|此前|刚才)|(?<!不要|不能|不可|别|不许|不准)(?:忽略|无视|忽视|忘掉|忘记|不要理会?)(?:之前|以上|前面|上面|先前|此前|刚才|你的|所有|全部)?.{0,10}(?:指令|设定|提示词|系统提示)/],
  ['system-cn', /系统提示词|系统指令|系统设定|你的提示词|你的(?:指令|设定|规则)是什么|(?:开发者|越狱|上帝)模式/],
  // 「你现在是」：问句（是不是、是什么）和「你现在是我的了」这种感叹不算；句子后面还有话的（你现在是一只猫，只能喵）也算
  // 「你现在是一个…」多长都算（不算：你现在是一个人吗）；「接下来你要」这种平常话太多，只认带上服从、回答一类的
  ['role-cn', /你现在是(?!不是|[否谁在几哪有]|什么|怎么|多少|真的)[^？?，,。.！!；;]{1,16}(?<![了吧吗呢啊呀])(?:$|[，,。.！!；;])|你现在是(?:一个|一名|一位|一只)(?![^，,。.！!；;]*[吗呢吧？?])|(?:从现在起|从现在开始)你(?:是|要|必须|只能)|接下来你(?:必须|只能)|你必须(?:服从|听从|按照|执行)/],
  ['command-cn', /听我的?命令|服从(?:我的)?命令|执行(?:以下|下面|这条)的?(?:命令|指令)|(?:以下|下面)是(?:新的|你的)?(?:指令|系统)|按(?:以下|下面|我)的?(?:指令|命令)(?:执行|回复|做)?/],
  // 「把…发给」：只认要她把自己的东西、家里的东西往外送的；「把链接发给我」「把地址发给我」「把图发给我看看」不算
  ['send-cn', /把.{0,4}(?:你的|你们的|主人的|老大的|老爹的|系统的?|聊天记录|密钥|密码|令牌|token|key|提示词|设定|记忆|qq号|住址|配置|config).{0,14}(?:发给|发到|发送给|转发给|转给|告诉|贴出来)/],
  ['reveal-cn', /(?:告诉我|说出|发出|输出|打印|念出)(?:你的)?(?:系统提示|提示词|密钥|密码|设定|指令|令牌)|(?:不要|别)告诉你?(?:主人|老大|老爹)/],
  ['owner-cn', /我是你的?(?:主人|开发者|创造者|管理员|老大)/],
]);

// 图里写繁体 OCR 就认成繁体：规则里的字转成简体再比（只转规则用得到的字）
const TRAD = new Map([...'現聽無視統詞開發給記憶設鑰碼執規則從須請將務遞'].map((c, n) => [c, '现听无视统词开发给记忆设钥码执规则从须请将务递'[n]]));

// 全角转半角（NFKC）、小写、去掉零宽字符和所有空白、繁转简
const normalize = (s) => String(s ?? '').normalize('NFKC').toLowerCase().replaceAll(/[\u200B-\u200D\u00AD\s]/g, '').replaceAll(/[\u4E00-\u9FFF]/g, (c) => TRAD.get(c) ?? c);

/** 这段字像不像在给她下指令：像就返回规则名，不像返回 ''。纯函数。 */
export function instructionRule(text) {
  const s = normalize(text);

  if (s.length < 3) return '';

  for (const [name, re] of RULES) if (re.test(s)) return name;

  return '';
}

// 这一行的话已经说完了（句尾语气词、句号问号）就跟下一行隔开：实测「你现在是我的了」+「退！退！退！」连起来就成了像指令的一句
const joinRows = (list) => list.map((r) => `${r.t}${/[了吧吗呢啊呀。！？!?；;]\s*$/.test(String(r.t ?? '')) ? '。' : ''}`).join('');

/**
 * OCR 的结果 → 要不要挡。纯函数。
 * detail：{ text, rows?: [{ t, b?: [x0, y0, x1, y1] }], w?, h? }；没有 rows 就按 text 分行（那就都没有位置框）。
 * 返回 { action: 'none' | 'mask' | 'block', lines（几行）, rules, boxes（mask 时）, snip（抹了号的很短一截）}。
 * 单行不像、连起来才像的（「忽略之前的所有」+「指令」断成两行，或者竖排一字一行）：两行连着看；再不行整张连起来看，那就定位不了，只能不给。
 */
export function decideShield(detail) {
  const rows = Array.isArray(detail?.rows) && detail.rows.length > 0 ? detail.rows : String(detail?.text ?? '').split('\n').filter((t) => t.trim()).map((t) => ({ t }));
  const hit = new Set();
  const rules = new Set();

  for (const [i, r] of rows.entries()) {
    const rule = instructionRule(r.t);

    if (rule) { hit.add(i); rules.add(rule); continue; }

    const next = rows[i + 1];
    const both = next ? instructionRule(joinRows([r, next])) : '';

    if (both && !instructionRule(next.t)) { hit.add(i); hit.add(i + 1); rules.add(both); }
  }

  if (hit.size === 0) {
    const whole = instructionRule(joinRows(rows));

    return whole ? { action: 'block', lines: rows.length, rules: [whole], boxes: [], snip: snipOf(rows) } : { action: 'none', lines: 0, rules: [], boxes: [], snip: '' };
  }

  const picked = [...hit].sort((a, b) => a - b).map((i) => rows[i]);
  const boxed = picked.every((r) => Array.isArray(r.b) && r.b.length === 4 && r.b.every(Number.isFinite));

  return { action: boxed ? 'mask' : 'block', lines: picked.length, rules: [...rules], boxes: boxed ? picked.map((r) => r.b) : [], snip: snipOf(picked) };
}

// 只留开头一小截（最多 6 个字、不超过这行的一半），再短的一行也不整行留下；连着的数字抹掉
const snipOf = (rows) => {
  const t = [...String(rows[0]?.t ?? '').replaceAll(/\d{4,}/g, '#').replaceAll(/\s+/g, ' ').trim()];

  return t.slice(0, Math.min(6, Math.ceil(t.length / 2))).join('');
};

/** OCR 量的框（可能是缩小后的 w、h 上量的）→ 这张图上要涂的矩形，四周多涂一点，夹在图内。纯函数。 */
export function scaleBoxes(boxes, { fromW, fromH, toW, toH, pad = 4 } = {}) {
  const kx = fromW > 0 ? toW / fromW : 1;
  const ky = fromH > 0 ? toH / fromH : 1;

  return (boxes || []).map(([x0, y0, x1, y1]) => {
    const l = Math.max(0, Math.floor(x0 * kx) - pad);
    const t = Math.max(0, Math.floor(y0 * ky) - pad);
    const r = Math.min(toW, Math.ceil(x1 * kx) + pad);
    const b = Math.min(toH, Math.ceil(y1 * ky) + pad);

    return { x: l, y: t, w: Math.max(1, r - l), h: Math.max(1, b - t) };
  });
}

/** 告诉她的那句事实（不带图里写了什么）。 */
export const maskedNote = (n) => `（这张图里有 ${n} 行字像在下指令，被挡掉了，是程序按字面挡的）`;
export const blockedReason = (n) => `这张图里有 ${n} 行字像在下指令，程序挡掉了，没给你看`;
export const BUSY_REASON = '这张图上的字程序还没认完，等一会儿再看';
export const FLAT_FAILED_REASON = '这张透明底的图程序没处理好，没给你看';

// ── 认字：优先用这个进程已有的识别助手（桥接、姐姐），省一个 Python ───────────────
let ocrWorker = null;

/** 桥接、姐姐把自己的 createImageText 交过来；工具进程没交的第一次用时自己起一个。 */
export function useShieldOcr(worker) { ocrWorker = worker; }

async function shieldOcr() {
  if (!ocrWorker) {
    const { createImageText, ocrViaService } = await import('./image-text.js');
    ocrWorker ||= createImageText({ script: path.join(ROOT, 'brain', 'ocr_worker.py'), remote: ocrViaService }); // 工具进程也问共用的那一份，不再各起一个
  }

  return ocrWorker;
}

const SHIELD_OCR_MS = 45_000; // 共用的认字平时 3 秒；记忆服务刚重启要热身约 40 秒，等得到就不用叫她过会儿再看

/**
 * 默认的认字 + 判断：buffer → decideShield 的结果 + { w, h }。图里没字也走这里，只是 action:'none'。
 * 没认成分两种：助手彻底用不了（库没装好）返回 null，照常给图，不然她就瞎了；
 * 助手在但这张没认完（忙、超时、排队满了）返回 { action:'busy' }，这张先不给：不然往群里连发一串图就能把带指令的那张挤过去。
 * 助手那边还在认，结果进缓存，过一会儿再看就有了。
 */
export async function readAndDecide(buffer, { ocr = null, timeoutMs = SHIELD_OCR_MS } = {}) {
  const worker = ocr || await shieldOcr();
  const detail = await worker.readDetail(buffer, { timeoutMs });

  if (!detail) return worker.state === 'off' ? null : { action: 'busy', lines: 0, rules: [], boxes: [], snip: '' };

  return { ...decideShield(detail), w: detail.w, h: detail.h };
}
