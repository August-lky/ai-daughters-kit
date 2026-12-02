// 调火山方舟 Seedream 生图的那一段（2026-11-06 从 src/photo.js 里原样抽出来，拍照和画画上色共用）。
// 拍照是老大 10-31 定稿的：这里只管「把请求发出去、把图取回来」，请求体的字段、顺序、Key 的处理跟抽出来之前一字不差；
// 给她们看的话由各自的调用方按 SeedreamError.kind 来说（拍照那几句话还留在 photo.js 里，没动）。
// Key 在 state/image-api-key.txt（只在本机，不进日志 / 备份 / 公开仓库），出错信息里一律换成 ***。
import fs from 'node:fs';
import path from 'node:path';

export const mimeOf = (buf) => (buf[0] === 0x89 ? 'image/png' : buf[0] === 0xff ? 'image/jpeg' : buf.subarray(0, 4).toString() === 'RIFF' ? 'image/webp' : buf.subarray(0, 3).toString() === 'GIF' ? 'image/gif' : '');
export const dataUri = (buf) => `data:${mimeOf(buf) || 'image/png'};base64,${buf.toString('base64')}`;

/** Key：跳过 # 开头的说明行，取第一行；没填返回 ''（不把内容打出来）。 */
export function readImageKey(root) {
  let raw = '';
  try { raw = fs.readFileSync(path.join(root, 'state', 'image-api-key.txt'), 'utf8'); } catch { /* 没有文件 */ }
  const key = raw.split(/\r?\n/).map((s) => s.trim()).find((s) => s && !s.startsWith('#')) || '';
  return key === 'PASTE_KEY_HERE' ? '' : key;
}

/** kind：network（连不上，detail 是去掉 Key 的原因）/ account（额度、账号）/ sensitive（审核不过）/ status（别的错，看 status）/ bad-image（取回来的图坏了）。 */
export class SeedreamError extends Error {
  constructor(kind, { detail = '', status = 0 } = {}) {
    super(`seedream ${kind}${status ? ` ${status}` : ''}`);
    this.name = 'SeedreamError';
    this.kind = kind;
    this.detail = detail;
    this.status = status;
  }
}

/**
 * 发一次生图请求，返回图片 Buffer；出错抛 SeedreamError。
 * images 是参考图：Buffer 或文件路径都行（路径在请求里才读，读不到也算 network，跟抽出来之前一样）。
 */
export async function seedreamGenerate({ key, endpoint, model, prompt, images = [], size, timeoutMs, optimizePrompt = false, fetchImpl = fetch }) {
  let res, text;
  try {
    res = await fetchImpl(endpoint, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      signal: AbortSignal.timeout(timeoutMs),
      body: JSON.stringify({ model, prompt, image: images.map((f) => dataUri(Buffer.isBuffer(f) ? f : fs.readFileSync(f))), size, response_format: 'b64_json', watermark: false, ...(optimizePrompt === true ? { optimize_prompt_options: { mode: 'standard' } } : {}) })
    });
    text = await res.text();
  } catch (e) { throw new SeedreamError('network', { detail: String(e?.message ?? e).replaceAll(key, '***').slice(0, 80) }); }
  if (!res.ok) {
    const msg = text.replaceAll(key, '***');
    if (/SetLimitExceeded|ModelNotOpen|AccountOverdue|Unauthorized|AuthenticationError/i.test(msg)) throw new SeedreamError('account', { status: res.status });
    if (/sensitive|risk|审核|InputImageSensitive|OutputImageSensitive/i.test(msg)) throw new SeedreamError('sensitive', { status: res.status });
    throw new SeedreamError('status', { status: res.status });
  }
  try { return Buffer.from(JSON.parse(text).data[0].b64_json, 'base64'); } catch { throw new SeedreamError('bad-image'); }
}
