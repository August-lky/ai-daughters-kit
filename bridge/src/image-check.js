// 发图前验货 + 找「她刚截的浏览器画面」（2026-10-30 妈妈信箱 M18）。
//
// 她报：用 qq_send_image 的 base64 发图，工具回「已发送」，群里却打不开。原因是 sendImageV2 只做了
// Buffer.from(base64) 和非空、大小两项检查：
//   · 数据前面带了 `data:image/jpeg;base64,` 前缀，Node 会把前缀里的字母也当成数据解，文件头就坏了；
//   · 一万多个字符手抄进工具参数，抄错几个字或抄短一截，Node 遇到非法字符只会跳过，不报错。
// 两种都落成「发出去了但是坏的」。这里先把前缀和空白去掉，再看文件头、看结尾，不对就直接说，不再假装成功。
// 说明：数据中间抄错几个字，文件头和结尾都还对，这里查不出来（本机没有能完整解码的库）；治本靠 qq_send_browser_shot。
//
// 另外：qq_send_browser_shot 原来只扫 <DSH>/.playwright-mcp。实测（2026-10-30）browser_take_screenshot
// 带 filename 时（比如 wangfei-300.jpeg）图存在 DSH 程序目录本身（%APPDATA%\dsh-tauri\dependencies\dsh\），
// 不带 filename 才进 .playwright-mcp\page-<时间>.jpeg，所以她刚截的那张一直没被看到。
// 这里把两处都扫上，并且按 dependencies 下所有 dsh* 目录去扫（DSH 升级换目录名也能跟上）。纯函数 / 只读，不写任何文件。
import fs from 'node:fs';
import path from 'node:path';

/** 拒收时给她看的话（家常话，告诉她下一步怎么办）。 */
export const BAD_IMAGE_TEXT = '图片数据不完整或不是图片，可能是抄的时候抄错了';

class ImageCheckError extends Error {
  constructor(reason) {
    super(BAD_IMAGE_TEXT);
    this.name = 'ImageCheckError';
    this.reason = reason; // 给日志和测试看的细分原因，不给她看
  }
}

/** 去掉 `data:...;base64,` 前缀和所有空白；base64url 的 - _ 换回 + /。 */
export function cleanBase64(raw) {
  let s = String(raw ?? '').trim();
  const m = /^data:[^,]{0,200}?;base64,/i.exec(s);

  if (m) s = s.slice(m[0].length);

  return s.replaceAll(/\s+/g, '').replaceAll('-', '+').replaceAll('_', '/');
}

/** 尾巴上（最后 n 字节里）有没有 JPEG 结束标记 FF D9。 */
function jpegHasEnd(buf, n = 32) {
  // 压缩数据里的 FF 后面只会跟 00（填充）或 D0–D7（重启标记），FF D9 只会出现在真正的结尾；
  // 有的编码器会在结尾后补几个字节，所以看最后一小段，而不是死盯最后两个字节。
  for (let i = buf.length - 2; i >= Math.max(2, buf.length - n); i -= 1) if (buf[i] === 0xff && buf[i + 1] === 0xd9) return true;

  return false;
}

/** 认文件头：返回 'jpeg' | 'png' | 'gif' | 'webp' | 'bmp' | ''。 */
export function sniffImage(buf) {
  if (!buf || buf.length < 12) return '';
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) return 'jpeg';
  if (buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47) return 'png';
  if (buf.toString('ascii', 0, 4) === 'GIF8') return 'gif';
  if (buf.toString('ascii', 0, 4) === 'RIFF' && buf.toString('ascii', 8, 12) === 'WEBP') return 'webp';
  if (buf[0] === 0x42 && buf[1] === 0x4d) return 'bmp';

  return '';
}

/**
 * 核对一段 base64 是不是一张完整的图。通过返回 { buffer, format }；不通过抛错，message 是 BAD_IMAGE_TEXT，
 * error.reason 是细分原因（not-base64 / not-image / jpeg-truncated / png-truncated / webp-truncated / bmp-truncated）。
 * 空的单独报「图片数据为空」。maxBytes 给了就顺带查大小。
 */
export function checkImageBase64(raw, { maxBytes = 0 } = {}) {
  const s = cleanBase64(raw);

  if (!s) throw new Error('图片数据为空');
  // 只认标准字母表；中间夹了别的字符（抄错、混进中文标点）直接拒，不让 Node 悄悄跳过
  if (!/^[A-Z0-9+/]+={0,2}$/i.test(s) || s.length % 4 === 1) throw new ImageCheckError('not-base64');

  const buffer = Buffer.from(s, 'base64');

  if (buffer.length === 0) throw new Error('图片数据为空');
  if (maxBytes > 0 && buffer.length > maxBytes) throw new Error(`图片超过大小上限（${Math.round(maxBytes / 1024 / 1024)}MB）`);

  const format = sniffImage(buffer);

  if (!format) throw new ImageCheckError('not-image');
  if (format === 'jpeg' && !jpegHasEnd(buffer)) throw new ImageCheckError('jpeg-truncated');
  // PNG 最后一块固定是 IEND；看最后 32 字节里有没有（抄短一截就没了）
  if (format === 'png' && buffer.subarray(Math.max(0, buffer.length - 32)).indexOf('IEND', 0, 'ascii') < 0) throw new ImageCheckError('png-truncated');
  // WebP / BMP 头里写着总长度，实际比它短就是缺了一截
  if (format === 'webp' && buffer.length < buffer.readUInt32LE(4) + 8) throw new ImageCheckError('webp-truncated');
  if (format === 'bmp' && buffer.length >= 6 && buffer.readUInt32LE(2) > buffer.length) throw new ImageCheckError('bmp-truncated');

  return { buffer, format };
}

// ── 找她刚截的浏览器画面 ────────────────────────────────────────────────────

/** DSH 的程序目录都在这下面（dependencies\dsh、升级后可能是 dsh-xxx）。 */
export function defaultDshDependenciesDir(env = process.env) {
  const appData = String(env?.APPDATA || '').trim() || String.raw`C:\Users\admin\AppData\Roaming`;

  return path.join(appData, 'dsh-tauri', 'dependencies');
}

/**
 * 要扫的截图目录：配置里写的 + dependencies 下每个 dsh* 目录本身（带 filename 截的落在这）
 * + 它的 .playwright-mcp（不带 filename 截的落在这）。只扫这几层，不往下递归，不扫别的程序的目录。
 */
export function browserShotDirs({ dependenciesDir = defaultDshDependenciesDir(), configured = [] } = {}) {
  const dirs = [];

  for (const d of [configured].flat()) { const t = String(d ?? '').trim();

 if (t) dirs.push(t); }

  let names = [];

  try { names = fs.readdirSync(dependenciesDir, { withFileTypes: true }).filter((e) => e.isDirectory() && /^dsh/i.test(e.name)).map((e) => e.name).sort(); } catch { /* 目录不在就只用下面的默认 */ }

  if (!names.includes('dsh')) names.unshift('dsh'); // 读不到目录时也把老位置写上，报错时能看到扫过哪

  for (const n of names) {
    const base = path.join(dependenciesDir, n);
    dirs.push(path.join(base, '.playwright-mcp'), base);
  }

  return [...new Set(dirs)];
}

/** 这些目录里最新的一张图（png / jpg / jpeg / webp，只看这一层）。没有返回 null。 */
export function findLatestImage(dirs) {
  let best = null;

  for (const dir of dirs) {
    let names = [];

    try { names = fs.readdirSync(dir); } catch { continue; }

    for (const name of names) {
      if (!/\.(?:png|jpe?g|webp)$/i.test(name)) continue;

      const full = path.join(dir, name);

      try {
        const st = fs.statSync(full);

        if (!st.isFile()) continue;
        if (!best || st.mtimeMs > best.mtimeMs) best = { full, mtimeMs: st.mtimeMs, size: st.size };
      } catch { /* 读不到的跳过 */ }
    }
  }

  return best;
}
