// 相册（2026-11-02 老大：建共用相册「姐妹情深」放她们的合照，控制台「家」里能看相册，也能看两人各自的照片）。
//
// 三本：sisters=共享/姐妹情深/（两人的合照，拍照工具在照片里同时有姐妹俩时自动存一份进来）、
//       fish / sister=各自脑子「作品/照片/」（拍照工具原来就存在这儿）。
// 这个文件管两件事：
//   1. 拍照工具用的小零件：相册路径、读图片头里的像素尺寸；
//   2. 控制台用的只读相册：列出照片（缩略图要的信息 + 记录文字：时间、地点、谁拍谁）、按文件名取图。不写任何文件。
// 照片记录是 .md（photo.js 写的），旧的记录时间是本机时钟（当时快约 3 小时）写的，新的带「时钟：已校正」一行；
// 这里把旧的按时钟偏差换回北京时间再给网页。
//
// 2026-12-16 三妹白珑（who='sanmei'）：姐妹情深里也会有她（三人里两人以上同框就进，三个都在叫全家福）；记录的「画面里」写着有谁，这里照着念。
// 她自己那本「白珑的照片」（她脑子 作品/照片/）默认不列——控制台那边要加这一栏时 createPhotoAlbum 传 includeSanmei: true，worksOf('sanmei') 给她的作品目录。
import fs from 'node:fs';
import path from 'node:path';

export const ALBUM_NAME = '姐妹情深';
export const albumDir = (root) => path.join(root, '共享', ALBUM_NAME);
export const CLOCK_FIXED_MARK = '时钟：已校正';

const ALBUMS = Object.freeze([
  { key: 'sisters', name: ALBUM_NAME, note: '姐妹们的合照（两个以上一起入镜的）' },
  { key: 'fish', name: '妹妹的照片', note: '小鲸鱼拍的' },
  { key: 'sister', name: '姐姐的照片', note: '克劳德姐姐拍的' }
]);
export const SANMEI_ALBUM = Object.freeze({ key: 'sanmei', name: '白珑的照片', note: '白珑拍的' }); // 2026-12-16，includeSanmei 时才列
const WHO_NAME = { fish: '妹妹', sister: '姐姐', sanmei: '三妹', owner: '老大' };
const IMG_RE = /\.(jpg|png)$/i;
const NAME_OK = /^[^\\/:*?"<>|\u0000-\u001F]{1,120}\.(jpg|png)$/i;

/** 图片头里的像素尺寸：PNG / JPEG / WebP。认不出返回 null。只看头，不解码。 */
export function imageSize(buf) {
  try {
    if (!buf || buf.length < 24) return null;
    if (buf[0] === 0x89 && buf.subarray(1, 4).toString() === 'PNG') return { w: buf.readUInt32BE(16), h: buf.readUInt32BE(20) };
    if (buf[0] === 0xff && buf[1] === 0xd8) {
      let i = 2;

      while (i + 9 < buf.length) {
        if (buf[i] !== 0xff) { i += 1; continue; }

        const m = buf[i + 1];

        if (m === 0xff) { i += 1; continue; }

        if (m >= 0xc0 && m <= 0xcf && m !== 0xc4 && m !== 0xc8 && m !== 0xcc) return { w: buf.readUInt16BE(i + 7), h: buf.readUInt16BE(i + 5) };

        i += 2 + buf.readUInt16BE(i + 2);
      }

      return null;
    }

    if (buf.subarray(0, 4).toString() === 'RIFF' && buf.subarray(8, 12).toString() === 'WEBP') {
      const t = buf.subarray(12, 16).toString();

      if (t === 'VP8X') return { w: 1 + buf.readUIntLE(24, 3), h: 1 + buf.readUIntLE(27, 3) };
      if (t === 'VP8 ') return { w: buf.readUInt16LE(26) & 0x3f_ff, h: buf.readUInt16LE(28) & 0x3f_ff };
      if (t === 'VP8L') { const b = buf.readUInt32LE(21);

 return { w: (b & 0x3f_ff) + 1, h: ((b >> 14) & 0x3f_ff) + 1 }; }
    }
  } catch { /* 头不完整 */ }

  return null;
}

/** 拍照记录 .md → { kind, when, where, what, outfit, by, inFrame }。读不懂的字段留空。 */
export function parsePhotoMd(text) {
  const out = { kind: '', when: '', where: '', what: '', outfit: '', by: '', inFrame: '', fixed: false };
  const lines = String(text || '').replace(/^\uFEFF/, '').split(/\r?\n/);
  const head = /^#\s*(\S+)\s+(\d{4}-\d{2}-\d{2})\s+(\d{2}:\d{2})/.exec(lines[0] || '');

  if (head) { out.kind = head[1]; out.when = `${head[2]} ${head[3]}`; }

  const META = /^(拍照的人|画面里|衣服|在|时钟)：(.*)$/;
  let inWhat = false;
  const what = [];

  for (const line of lines.slice(1)) {
    const m = META.exec(line);

    if (m) {
      inWhat = false;

      switch (m[1]) {
      case '拍照的人': {
      out.by = /^(妹妹|小鲸鱼)/.test(m[2]) ? 'fish' : /^(姐姐|克劳德)/.test(m[2]) ? 'sister' : /^(三妹|白珑)/.test(m[2]) ? 'sanmei' : /^(老大|老爹)/.test(m[2]) ? 'owner' : ''; // 2026-11-10 老大自己拍的也算；12-16 白珑
      break;
      }

      case '画面里': {
      out.inFrame = m[2].trim();
      break;
      }

      case '衣服': {
      out.outfit = m[2].trim();
      break;
      }

      case '在': {
      out.where = m[2].trim();
      break;
      }

      case '时钟': { {
      out.fixed = /已校正/.test(m[2]);
      // No default
      }

      break;
      }
      }

      continue;
    }

    if (line.startsWith('画面：')) { inWhat = true; what.push(line.slice(3)); continue; }

    if (inWhat) what.push(line);
  }

  out.what = what.join('\n').trim();

  return out;
}

const pad = (n) => String(n).padStart(2, '0');
/** 'YYYY-MM-DD HH:mm'（当北京时间写的）减去 skewMs，再写回同样的格式。 */
function shiftWhen(when, skewMs) {
  const m = /^(\d{4})-(\d{2})-(\d{2}) (\d{2}):(\d{2})$/.exec(when || '');

  if (!m) return when || '';

  const ms = Date.UTC(+m[1], +m[2] - 1, +m[3], +m[4], +m[5]) - skewMs;
  const d = new Date(ms);

  return `${d.getUTCFullYear()}-${pad(d.getUTCMonth() + 1)}-${pad(d.getUTCDate())} ${pad(d.getUTCHours())}:${pad(d.getUTCMinutes())}`;
}

// 2026-11-18 老爹也能入镜：全家福、和老爹自拍、拍姐姐和老爹（老爹是她自己的叫法）
// 2026-12-16 白珑：拍谁的名字不止姐姐 / 妹妹了（拍三妹、拍大姐和二姐……），谁拍的也多了三妹
const SUBJECT_FROM_NAME = /-(自拍|合照|全家福|和[^-.]+?自拍|拍[^-.]+)(?:-(妹妹|姐姐|三妹)拍)?\.\w+$/;
const BY_FROM_NAME = { 妹妹: 'fish', 姐姐: 'sister', 三妹: 'sanmei' };
/**
 * 控制台的只读相册。
 * @param {{ root: string, worksOf: (who: 'fish'|'sister'|'sanmei') => string, skewMs?: () => number, includeSanmei?: boolean }} o worksOf：她脑子的「作品/」目录；
 *   includeSanmei：多列一本「三妹的照片」（key 'sanmei'，2026-12-16 加，默认不列）
 */
export function createPhotoAlbum({ root, worksOf, skewMs = () => 0, includeSanmei = false } = {}) {
  const ALL = includeSanmei ? [...ALBUMS, SANMEI_ALBUM] : ALBUMS;
  const own = (key) => key === 'fish' || key === 'sister' || (includeSanmei && key === 'sanmei');
  const dirOf = (key) => {
    if (key === 'sisters') return albumDir(root);
    if (own(key)) try { return path.join(worksOf(key), '照片'); } catch { return ''; }

    return '';
  };

  const sizeCache = new Map();
  const dims = (file, st) => {
    const ck = `${file}|${st.mtimeMs}|${st.size}`;

    if (sizeCache.has(ck)) return sizeCache.get(ck);

    let d = null;

    try {
      const fd = fs.openSync(file, 'r');

      try { const b = Buffer.alloc(Math.min(st.size, 262_144)); fs.readSync(fd, b, 0, b.length, 0); d = imageSize(b); } finally { fs.closeSync(fd); }
    } catch { /* 读不到就没有尺寸 */ }

    if (sizeCache.size > 2000) sizeCache.clear();

    sizeCache.set(ck, d);

    return d;
  };

  const skew = () => { try { return Number(skewMs()) || 0; } catch { return 0; } };

  function entryOf(key, dir, name) {
    const file = path.join(dir, name);
    let st;

    try { st = fs.statSync(file); } catch { return null; }

    let md = '';

    try { md = fs.readFileSync(file.replace(/\.\w+$/, '.md'), 'utf8'); } catch { /* 没有记录也列出来 */ }

    const p = parsePhotoMd(md);
    const sm = SUBJECT_FROM_NAME.exec(name);
    const subject = sm ? sm[1] : (p.kind || '自拍');
    const by = p.by || (own(key) ? key : (BY_FROM_NAME[sm?.[2]] || ''));
    const byName = WHO_NAME[by] || '';
    let what;

    if (subject === '合照') what = `${byName ? `${byName}拍的` : ''}${p.inFrame || '妹妹和姐姐'}的合照`; // 12-16：记录里写着画面里有谁（可能有三妹）
    else if (subject === '全家福') what = `${byName ? `${byName}拍的` : ''}全家福`;
    else if (/^和.+自拍$/.test(subject) || /^拍(姐姐|妹妹)和/.test(subject)) what = `${byName}${subject.replace(/^和(.+)自拍$/, '和$1的自拍')}`;
    else if (subject === '拍姐姐' || subject === '拍妹妹') what = `${byName || (subject === '拍姐姐' ? '妹妹' : '姐姐')}${subject}`;
    else if (subject.startsWith('拍')) what = `${byName}${subject}`; // 12-16：拍三妹、拍大姐和二姐……
    else if (p.inFrame && /三妹/.test(p.inFrame)) what = `${byName}自拍（${p.inFrame}都在画面里）`;
    else what = `${byName}自拍${p.inFrame && /妹妹.*姐姐|姐姐.*妹妹/.test(p.inFrame) ? '（姐妹俩都在画面里）' : ''}`;

    const stamp = /^(\d{4})(\d{2})(\d{2})-(\d{2})(\d{2})/.exec(name);
    const whenRaw = p.when || (stamp ? `${stamp[1]}-${stamp[2]}-${stamp[3]} ${stamp[4]}:${stamp[5]}` : '');
    const whenBj = p.fixed ? whenRaw : shiftWhen(whenRaw, skew());
    const d = dims(file, st);

    return {
      id: `${key}/${name}`, name, kind: subject, by, byName, subjectText: what,
      when: whenBj, whenRaw, clockFixed: p.fixed, where: p.where, text: p.what, outfit: p.outfit,
      w: d?.w || 0, h: d?.h || 0, bytes: st.size, hasRecord: Boolean(md)
    };
  }

  /** 每本相册各有几张（三本；includeSanmei 时四本）。 */
  function albums() {
    return ALL.map((a) => {
      let count = 0;
      const dir = dirOf(a.key);

      try { count = dir ? fs.readdirSync(dir).filter((n) => IMG_RE.test(n)).length : 0; } catch { /* 还没有这个文件夹 */ }

      return { ...a, count };
    });
  }

  /** 一本相册里的照片，新的在前。 */
  function list(key, { limit = 300 } = {}) {
    const meta = ALL.find((a) => a.key === key);

    if (!meta) return { ok: false, error: `album 要是 ${ALL.map((a) => a.key).join(' / ')}` };

    const dir = dirOf(key);
    let names = [];

    try { names = dir ? fs.readdirSync(dir).filter((n) => IMG_RE.test(n)) : []; } catch { /* 还没拍过 */ }

    const items = names.map((n) => entryOf(key, dir, n)).filter(Boolean)
      .sort((a, b) => (b.when || '').localeCompare(a.when || '') || b.name.localeCompare(a.name))
      .slice(0, Math.max(1, Math.min(1000, Number(limit) || 300)));

    return { ok: true, album: { ...meta, count: names.length }, albums: albums(), items, skewMs: skew() };
  }

  /** 取图：只认这三个文件夹里的 jpg / png，文件名不许带路径。返回绝对路径或 null。 */
  function imagePath(key, name) {
    const dir = dirOf(key);
    const n = String(name ?? '');

    if (!dir || !NAME_OK.test(n) || n.includes('..')) return null;

    const file = path.resolve(dir, n);

    if (path.dirname(file) !== path.resolve(dir)) return null;

    try { return fs.statSync(file).isFile() ? file : null; } catch { return null; }
  }

  return { albums, list, imagePath, dirOf };
}
