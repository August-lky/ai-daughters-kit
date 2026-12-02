// 生成 src/qq-faces.json（QQ 黄豆表情 编号 → 中文名）。需要时重跑，不是运行时的一部分。
//
//   node scripts/build-qq-faces.mjs [QQ 系统表情目录.json] [QFace 的 face_config.json]
//
// 来源（只取「编号 → 名字」这种事实数据，不执行任何下载来的代码）：
//   1. QQ 客户端自己的系统表情目录——SnowLuma 的 fetch_sys_faces 缓存到 E:/SnowLuma/data/sys-face-catalog.json
//      （QQ 官方下发的数据，含超级表情、新出的黄豆；默认读这个文件）。
//   2. 可选：koishijs/QFace 的 public/assets/qq_emoji/face_config.json（MIT 许可），
//      用来补上目录里已经下架、但老消息里仍然会出现的老表情（如 托脸 203、啵啵 214）。
//      跟 1 重合的编号以 1 为准；两边名字对不上的编号不收（这次对过：重合的 235 个全部一致）。
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const HERE = path.dirname(fileURLToPath(import.meta.url));
const OUT = path.join(HERE, '..', 'src', 'qq-faces.json');
const catalogFile = process.argv[2] || 'E:/SnowLuma/data/sys-face-catalog.json';
const qfaceFile = process.argv[3] || '';

const readJson = (f) => JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, ''));
const cleanName = (s) => String(s ?? '').replace(/^\//, '').replaceAll(/[\u0000-\u001F\u007F]/g, '').trim();
const isNumId = (s) => /^(?:0|[1-9]\d*)$/.test(String(s));

const faces = new Map();   // id(number) → name
const superIds = new Set();
const fromQface = [];
const conflicts = [];
let packNames = [];

const catalog = readJson(catalogFile);
packNames = catalog.packs.map((p) => p.packName);

for (const pack of catalog.packs) {
  for (const e of pack.emojis) {
    // 表情符号那一组（编号是 😊 这种字符）不是 face 段的编号，不收
    if (!isNumId(e.qSid)) continue;

    const name = cleanName(e.qDes) || cleanName(e.emojiNameAlias?.[0]);

    if (!name) continue;

    const id = Number(e.qSid);

    if (faces.has(id) && faces.get(id) !== name) { conflicts.push([id, faces.get(id), name]); continue; }

    faces.set(id, name);

    if ([e.aniStickerType, e.aniStickerPackId, e.aniStickerId].every((v) => v !== null && v !== undefined)) superIds.add(id);
  }
}

const fromCatalog = faces.size;

if (qfaceFile) {
  for (const e of readJson(qfaceFile).sysface || []) {
    if (!isNumId(e.QSid)) continue;

    const id = Number(e.QSid);
    const name = cleanName(e.QDes);

    if (!name) continue;
    if (faces.has(id)) {
      if (faces.get(id) !== name) conflicts.push([id, faces.get(id), name]);

      continue;
    }

    faces.set(id, name);
    fromQface.push(id);
  }
}

const ids = [...faces.keys()].sort((a, b) => a - b);
const out = {
  _meta: {
    about: 'QQ 黄豆表情（face 段）编号 → 中文名。由 scripts/build-qq-faces.mjs 生成，别手改；用法见 src/qq-face.js。',
    generatedAt: new Date().toISOString().slice(0, 10),
    sources: [
      'QQ 客户端系统表情目录（经 SnowLuma 的 fetch_sys_faces / data/sys-face-catalog.json 取得，QQ 官方下发的数据；只取编号和名字）',
      'koishijs/QFace public/assets/qq_emoji/face_config.json（MIT 许可，只取编号和名字，补老表情）'
    ],
    packs: packNames,
    counts: { total: ids.length, fromCatalog, fromQface: fromQface.length, super: superIds.size },
    note: '只收数字编号；表情符号那组（😊 之类）不是 face 段编号，没收。重名的不同编号（如 微笑 14 和 452）反查时取编号小的。冲突的编号不收。'
  },
  faces: Object.fromEntries(ids.map((id) => [String(id), faces.get(id)])),
  super: ids.filter((id) => superIds.has(id)),
  fromQface: fromQface.sort((a, b) => a - b)
};
fs.writeFileSync(OUT, `${JSON.stringify(out, null, 1)}\n`, 'utf8');
console.log(`写入 ${OUT}：共 ${ids.length} 个（目录 ${fromCatalog}，QFace 补 ${fromQface.length}，超级表情 ${superIds.size}）`);

if (conflicts.length > 0) console.log('名字对不上、没收的：', JSON.stringify(conflicts));
