// QQ 黄豆表情（OneBot 的 face 段）：编号 → 中文名，小鲸鱼（src/bridge.js）和姐姐（sister/）共用。
//
// 为什么要有：face 段只带一个数字编号，SnowLuma 也不带名字（段里只有 id，骰子 / 猜拳多一个 resultId）。
// 姐姐以前直接写死成「[表情]」，小鲸鱼要靠网关现查、查不到只剩「[表情#编号]」。
// 现在先查本地对照表 src/qq-faces.json（来源和许可写在它的 _meta 里，由 scripts/build-qq-faces.mjs 生成），
// 查不到的编号保留「[表情#编号]」，由调用方决定要不要再去网关问一次（小鲸鱼会）。
//
// 名字优先级：消息段自带的名字（faceText / name / text / summary / raw.faceText）> 本地对照表 > 没有。
// 自带的名字也要压成一行、去掉方括号、限长：它会进模型上下文，不能让一条群消息借它伪造出新的提示词段落。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const TABLE_FILE = path.join(path.dirname(fileURLToPath(import.meta.url)), 'qq-faces.json');
const OWN_NAME_MAX = 20;
const DICE_ID = 358;

let cache = null;

function load() {
  if (cache) return cache;

  let raw = {};

  try { raw = JSON.parse(fs.readFileSync(TABLE_FILE, 'utf8').replace(/^\uFEFF/, '')); } catch { raw = {}; }

  const faces = raw && typeof raw.faces === 'object' && raw.faces ? raw.faces : {};
  const byName = new Map();

  // 重名的不同编号（微笑 14 / 452 之类）反查时取编号小的：对象键按数字升序排列，先到先得
  for (const [id, name] of Object.entries(faces)) {
    const key = nameKey(name);

    if (key && !byName.has(key)) byName.set(key, Number(id));
  }

  cache = { faces, byName, superIds: new Set(Array.isArray(raw.super) ? raw.super.map(Number) : []), meta: raw._meta ?? null };

  return cache;
}

/** 名字 → 比较用的 key：去掉斜杠 / 方括号 / 空白，转小写（doge、OK 不分大小写）。 */
function nameKey(name) {
  return String(name ?? '').replaceAll(/[\s/[\]【】［］]/g, '').toLowerCase();
}

/** 编号 → 数字；不是非负整数返回 -1。 */
function numericId(id) {
  const s = String(id ?? '').trim();

  return /^(?:0|[1-9]\d{0,9})$/.test(s) ? Number(s) : -1;
}

/** 消息段自带的名字压成一行：去控制字符 / 斜杠 / 方括号，限长；空的、「表情」「动画表情」这种泛称、纯数字不算名字。 */
export function cleanFaceOwnName(value) {
  const s = [...String(value ?? '')
    .replaceAll(/[\u0000-\u001F\u007F-\u009F\u200B-\u200F\u2028\u2029\uFEFF]/g, ' ')
    .replaceAll(/[[\]【】［］]/g, '')
    .replace(/^\s*\//, '')
    .replaceAll(/\s+/g, ' ')
    .trim()]
    .slice(0, OWN_NAME_MAX)
    .join('')
    .trim();

  return !s || /^(?:表情|动画表情|动态表情|图片|face)$/i.test(s) || /^\d+$/.test(s) ? '' : s;
}

/** 消息段里自带的名字（SnowLuma 目前不给；NapCat 一类网关会给 faceText / raw.faceText 等）。没有返回 ''。 */
export function faceOwnName(seg) {
  const d = seg?.data ?? {};
  const candidates = [d.faceText, d.face_text, d.name, d.text, d.summary, d.raw?.faceText, d.raw?.face_text, d.raw?.faceName];

  for (const c of candidates) {
    if (typeof c !== 'string') continue;

    const name = cleanFaceOwnName(c);

    if (name) return name;
  }

  return '';
}

/** 本地对照表里这个编号叫什么；查不到返回 ''。 */
export function faceTableName(id) {
  const n = numericId(id);

  return n < 0 ? '' : load().faces[String(n)] || '';
}

/** face 段（或只给编号）→ 中文名：消息自带的优先，其次本地表，都没有返回 ''。seg 可以不给。 */
export function faceName(id, seg = null) {
  return (seg ? faceOwnName(seg) : '') || faceTableName(id);
}

/** 骰子（358）的点数：resultId 是 1~6 才算，其它（含猜拳的结果，意思没核实过）不说。 */
function diceSuffix(id, seg) {
  if (numericId(id) !== DICE_ID) return '';

  const r = String(seg?.data?.resultId ?? '').trim();

  return /^[1-6]$/.test(r) ? ` ${r}点` : '';
}

/**
 * 给模型 / 聊天记录看的一小段字：认得的「[表情:捂脸]」，不认得的「[表情#264]」，连编号都没有就「[表情]」。
 * known：调用方自己另外查到的名字（比如网关现查的），本地和消息自带的都没有时才用。
 */
export function faceLabel(id, seg = null, known = '') {
  const name = faceName(id, seg) || cleanFaceOwnName(known);

  if (name) return `[表情:${name}${diceSuffix(id, seg)}]`;

  const n = numericId(id);

  // 编号只认纯数字：别让段里乱写的东西（带方括号、换行的）原样进到提示里
  return n < 0 ? '[表情]' : `[表情#${n}]`;
}

/** 名字 → 编号（反查，给将来「按名字发」用）：认「捂脸」「/捂脸」「[捂脸]」「doge」「OK」；找不到返回 null。 */
export function faceIdByName(name) {
  const id = load().byName.get(nameKey(name));

  return id === undefined ? null : id;
}

/** 这个编号是不是超级表情（动画大表情）。 */
export function isSuperFace(id) {
  return load().superIds.has(numericId(id));
}

/** 对照表的条数和来源说明（控制台 / 测试用）。 */
export function faceTableInfo() {
  const t = load();

  return { count: Object.keys(t.faces).length, meta: t.meta };
}

/** 把所有名字列出来（{ id, name }，按编号）。 */
export function listFaces() {
  return Object.entries(load().faces).map(([id, name]) => ({ id: Number(id), name }));
}

/** 测试用：重新读文件。 */
export function resetFaceTableCache() {
  cache = null;
}
