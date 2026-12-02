// 自己这个 QQ 号的收藏表情（2026-10-31 主人：姐姐在收藏表情上跟妹妹一样）。
//
// 小鲸鱼那边由桥接（src/bridge.js 的 syncStickerLibrary / collectStickerV2 / addStickerV2 / sticker-image 接口）经 SnowLuma 做；
// 姐姐没有桥接，直接用她自己号的 OneBot 连接。这里把姐姐用的那一套抽成可测的一块：
//   - 同步：fetch_custom_face_detail → 合并进本地库（字段、合并规则跟小鲸鱼共用 src/sticker-lib.js）
//   - 收藏：add_custom_face（只发 base64，绝不把外面的地址交给协议端自己去下）→ 有备注再 modify_custom_face
//   - 存图：网络地址只走 src/safe-fetch.js 的 safeFetchBuffer（内网 / 本机地址、非 http(s)、非图片一律拒）
//   - 看图 / 发送：表情的图片地址同样走 safeFetchBuffer
// 保护照小鲸鱼的 socialV2.sticker.collect 来，取得更紧：每分钟 / 每小时 / 每天都有上限（收藏和存图合算），
// 先占名额、失败退回（跟桥接一样防并发绕过）；图片只认 PNG / JPEG / GIF / WebP，有大小和像素上限。
// 报错都是一句能直接念给她听的话。call 是「动作名 + 参数 → data，失败抛错」的 OneBot 调用（测试时换成假的）。
import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';
import { bjDay as bjRealDay } from './bj-time.js';
import { safeFetchBuffer, looksLikeImageBuffer } from './safe-fetch.js';
import { imageSize, viewImage, DOWNLOAD_MAX_BYTES } from './image-view.js';
import { shrinkGif } from './image-shrink.js';
import {
  loadStickerStore, saveStickerStore, mergeStickerLibrary, findSticker, formatStickerList, markStickerUsed, sanitizeStickerText
} from './sticker-lib.js';

/**
 * 收藏 / 存图次数上限（两样合算）。小鲸鱼的配置是每分钟 5（示例配置 2）、每小时 10、不限天；这里取两边最紧的，并加了每天的上限。
 * 配置只能往更紧里调（见 resolveLimits）。
 */
export const OWN_STICKER_LIMITS = Object.freeze({ perMinute: 2, perHour: 10, perDay: 20 });
/** 存进收藏的单张图最大字节（2026-11-10 老大：原来 5MB，大一点的 GIF 存不了；现在跟看图的下载上限一样，QQ 真不收再压小重试）。 */
export const STICKER_MAX_BYTES = DOWNLOAD_MAX_BYTES;
/** 单张图最大像素（防图片炸弹；小鲸鱼看图那边是 6400 万，存表情用不着那么大）。 */
export const STICKER_MAX_PIXELS = 25_000_000;
/** 发送 / 看图时下载表情原图的上限（2026-11-10：原来 10MB，收藏里更大的动图发不出去也看不了）。 */
export const STICKER_FETCH_MAX_BYTES = DOWNLOAD_MAX_BYTES;
export const REMARK_MAX_CHARS = 20; // 跟小鲸鱼 socialV2.sticker.collect.maxRemarkChars 一样
const SYNC_COUNT = 100;             // 跟小鲸鱼 socialV2.sticker.maxListCount 一样
const SYNC_TTL_MS = 60e3;           // 跟小鲸鱼 socialV2.sticker.syncTtlMs 一样
const FETCH_TIMEOUT_MS = 40e3;
const MB = (n) => `${(n / 1024 / 1024).toFixed(n >= 10 * 1024 * 1024 ? 0 : 1)}MB`;

/** 配置只能更紧：每项取「配置值」和默认值里小的那个（非正数 / 不是数字就用默认）。 */
export function resolveLimits(overrides = {}) {
  const out = {};

  for (const [k, def] of Object.entries(OWN_STICKER_LIMITS)) {
    const n = Number(overrides?.[k]);
    out[k] = Number.isFinite(n) && n > 0 ? Math.min(def, Math.floor(n)) : def;
  }

  return out;
}

/** 北京时间的日期（YYYY-MM-DD），每天的上限按这个算。 */
export const bjDay = (ms) => bjRealDay(ms); // 存的是本机钟，一天几张按北京真实日子（2026-11-06：原来 21 点就清零）

/** 「#12345」「12345」「-913505738」→ 数字（QQ 的消息号可以是负数，2026-11-09 姐姐收表情被拦）；不是非零整数就给 null。 */
export function parseMessageId(raw) {
  const s = String(raw ?? '').trim().replace(/^#/, '');

  return /^-?[1-9]\d{0,19}$/.test(s) ? Number(s) : null;
}

/** 把下载 / 校验的报错换成一句人话。 */
export function plainFetchError(error, maxBytes = STICKER_MAX_BYTES) {
  const m = String(error?.message ?? error ?? '');

  if (error?.code === 'TOO_LARGE' || /超过大小限制|太大/.test(m)) return `这张图太大了，收藏表情最大 ${MB(maxBytes)}`;
  if (/内网|本机/.test(m)) return '这个地址指向内网或本机，不能从那里取图，换一个网上的图片地址';
  if (/URL 无效|仅允许 http/.test(m)) return '这个地址不对，要 http:// 或 https:// 开头的网上图片地址';
  if (/凭据/.test(m)) return '这个地址里带了账号密码，换一个普通的图片地址';
  if (/不是有效图片|不是可识别的图片/.test(m)) return '那个地址给的不是图片（只认 PNG / JPG / GIF / WebP）';

  const http = m.match(/HTTP (\d{3})/);

  if (http) return `那个地址打不开（对方回了 ${http[1]}），换一个试试`;
  if (/域名解析|没有解析结果|公共 DNS|没有可用地址/.test(m)) return '这个网址找不到（网址写错了，或者网络不通）';
  if (/超时|timeout/i.test(m)) return '图片下得太慢，超时了，过一会儿再试';
  if (/重定向/.test(m)) return '那个地址绕来绕去跳了太多次，换一个直接的图片地址';

  return `图片没取下来（${m.slice(0, 80) || '不知道为什么'}）`;
}

class StickerError extends Error {}
const say = (text) => new StickerError(text);

/**
 * base64 → Buffer。容忍「data:image/png;base64,」前缀和换行；解码前先按长度估大小，太大的不解。
 */
export function decodeBase64Image(raw, maxBytes = STICKER_MAX_BYTES) {
  let s = String(raw ?? '').trim().replace(/^data:[^;,]*;base64,/i, '').replace(/^base64:\/\//i, '').replaceAll(/\s+/g, '');

  if (!s) throw say('base64 是空的');
  if (!/^[\w+/-]+={0,2}$/.test(s)) throw say('base64 里有不该有的字符，是不是没复制全');

  const approx = Math.floor((s.length * 3) / 4);

  if (approx > maxBytes + 3) throw say(`这张图太大了（约 ${MB(approx)}），收藏表情最大 ${MB(maxBytes)}`);

  s = s.replaceAll('-', '+').replaceAll('_', '/');

  return Buffer.from(s, 'base64');
}

/** 存进收藏前最后把一道关：是图、不太大、像素不离谱。通过返回 null，不通过返回一句话。 */
export function checkStickerImage(buf, { maxBytes = STICKER_MAX_BYTES, maxPixels = STICKER_MAX_PIXELS } = {}) {
  if (!buf?.length) return '图片是空的';
  if (!looksLikeImageBuffer(buf)) return '这不是图片（只认 PNG / JPG / GIF / WebP）';
  if (buf.length > maxBytes) return `这张图太大了（${MB(buf.length)}），收藏表情最大 ${MB(maxBytes)}`;

  const dims = imageSize(buf);

  if (dims && dims.width * dims.height > maxPixels) return `这张图尺寸太大了（${dims.width}×${dims.height}），存不了`;

  return null;
}

const entryLabel = (e) => e?.desc || e?.localNote || e?.id || '';

/**
 * @param {object} o
 * @param {(action:string, params?:object)=>Promise<any>} o.call  OneBot 调用：成功返回 data，失败抛错
 * @param {string} o.file        本地表情库（跟小鲸鱼的分开：姐姐是 sister/state/stickers.json）
 * @param {string} o.quotaFile   收藏 / 存图的次数记录（姐姐是 sister/state/sticker-collect.json）
 * @param {Function} [o.fetchBuffer]  默认 safeFetchBuffer（带内网防护）；测试可以换
 * @param {object} [o.limits]    只能往更紧里调
 * @param {Function} [o.now]
 * @param {Function} [o.view]    看图处理（默认 image-view.js 的 viewImage：动图抽帧拼图、大图缩小）
 * @param {Function} [o.log]
 * @param {Function} [o.shrink]  QQ 没收下时把动图压小（默认 shrinkGif，动画留着）
 */
export function createOwnStickers({
  call, file, quotaFile, fetchBuffer = safeFetchBuffer, limits = {}, now = Date.now, view = viewImage, log = () => {},
  maxBytes = STICKER_MAX_BYTES, shrink = shrinkGif
} = {}) {
  if (typeof call !== 'function') throw new Error('createOwnStickers 需要 call');
  if (!file || !quotaFile) throw new Error('createOwnStickers 需要 file 和 quotaFile');

  const lim = resolveLimits(limits);
  let cache = { at: 0, entries: null };
  let storeWritable = true;

  function loadLocal() {
    try { const e = loadStickerStore(file); storeWritable = true;

 return e; } catch (error) {
      // 库文件坏了：照小鲸鱼那边的规矩，只读不写，绝不拿空库盖掉
      storeWritable = false;
      log(`[own-stickers] ${error?.message ?? error}`);

      return [];
    }
  }

  function saveLocal(entries) {
    if (!storeWritable) return;

    try { saveStickerStore(file, entries); } catch (error) { log(`[own-stickers] 存表情库失败：${error?.message ?? error}`); }
  }

  /** 同步一次 QQ 上的收藏；拉不到就用本地的（不报错）。 */
  async function sync(force = false) {
    if (!force && cache.entries && now() - cache.at < SYNC_TTL_MS) return cache.entries;

    let entries = loadLocal();

    try {
      const fetched = await call('fetch_custom_face_detail', { count: SYNC_COUNT });

      // 只有拿到数组才合并；拿到别的不能当成「全删了」把本地清空
      if (Array.isArray(fetched)) {
        entries = mergeStickerLibrary(entries, fetched, { complete: fetched.length < SYNC_COUNT });
        saveLocal(entries);
      } else log('[own-stickers] fetch_custom_face_detail 返回的不是数组，没合并');
    } catch (error) { log(`[own-stickers] 同步收藏表情失败：${error?.message ?? error}`); }

    cache = { at: now(), entries };

    return entries;
  }

  /** 按备注 / id / md5 找一张；本地没有就强制同步一次再找（可能刚在别处收藏的）。 */
  async function resolve(ref) {
    const r = String(ref ?? '').trim();

    if (!r) throw say('stickerId 是空的：填备注文字、id 或 md5');

    let hit = findSticker(await sync(false), r);

    if (!hit) hit = findSticker(await sync(true), r);
    if (!hit) throw say(`找不到「${r}」：备注写全一点，或者先用 qq_list_stickers 看看`);

    return hit;
  }

  async function list({ query = '', count = 30, refresh = false } = {}) {
    const entries = await sync(refresh === true);

    return formatStickerList(entries, query || '', Math.max(1, Math.min(SYNC_COUNT, Number(count) || 30)));
  }

  /** 一张收藏表情的原图字节。 */
  async function imageOf(ref) {
    const entry = await resolve(ref);

    if (!entry.url) throw say('这张表情没有能取的图片地址，刷新一下（qq_list_stickers refresh=true）再试');

    let got;

    try { got = await fetchBuffer(entry.url, STICKER_FETCH_MAX_BYTES, { timeoutMs: FETCH_TIMEOUT_MS }); } catch (error) { throw say(plainFetchError(error, STICKER_FETCH_MAX_BYTES)); }

    if (!got?.buffer?.length || !looksLikeImageBuffer(got.buffer)) throw say('这张表情的图取下来不是图片，过一会儿再试');

    return { entry, buffer: got.buffer };
  }

  /** 给她看：动图抽帧拼图、大图缩小（viewImage 不抛错，失败给 reason）。 */
  async function look(ref) {
    const { entry, buffer } = await imageOf(ref);
    const v = await view(buffer);

    if (!v?.ok) throw say(v?.reason || '这张看不了');

    return { entry, image: v };
  }

  /**
   * 发一张收藏表情：send(segments) 由调用方给（姐姐是 send_private_msg / send_group_msg）；reply 是放在前面的引用段。
   * 发完记一次用过。返回 { entry, label, result }。
   */
  async function send(ref, { send: sendFn, reply = [], context = 'sticker' } = {}) {
    if (typeof sendFn !== 'function') throw new Error('send 需要 send 函数');

    const { entry, buffer } = await imageOf(ref);
    const result = await sendFn([...reply, { type: 'image', data: { file: `base64://${buffer.toString('base64')}` } }]);
    markUsed(entry.id, context);

    return { entry, label: entryLabel(entry), result };
  }

  /** 发出去之后记一次「用过」。 */
  function markUsed(id, context = 'sticker') {
    try {
      const base = cache.entries || loadLocal();
      const used = markStickerUsed(base, id, context);

      if (used.entry) { saveLocal(used.entries); cache = { at: cache.at || now(), entries: used.entries }; }

      return used.entry;
    } catch { return null; } // 记不下用过几次无所谓
  }

  // ── 次数上限：收藏和存图合算，先占后退 ───────────────────────────────────
  function readTimes() {
    try {
      const j = JSON.parse(fs.readFileSync(quotaFile, 'utf8'));

      return Array.isArray(j?.times) ? j.times.filter((t) => Number.isFinite(t)) : [];
    } catch { return []; }
  }

  function writeTimes(times) {
    const keep = times.filter((t) => now() - t < 2 * 86_400e3).slice(-500);
    fs.mkdirSync(path.dirname(quotaFile), { recursive: true });
    const tmp = `${quotaFile}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.tmp`;

    try { fs.writeFileSync(tmp, JSON.stringify({ times: keep })); fs.renameSync(tmp, quotaFile); } catch (error) { try { fs.unlinkSync(tmp); } catch { /* 没留下 */ }

 throw error; }
  }

  function quota() {
    const t = now(), day = bjDay(t), times = readTimes();

    return {
      minute: times.filter((x) => t - x < 60e3).length,
      hour: times.filter((x) => t - x < 3600e3).length,
      today: times.filter((x) => bjDay(x) === day).length,
      limits: { ...lim }
    };
  }

  function reserve() {
    const q = quota();

    if (q.today >= lim.perDay) throw say(`今天已经收了 ${q.today} 张，到今天的上限（${lim.perDay} 张）了，明天再收`);
    if (q.hour >= lim.perHour) throw say(`这一小时已经收了 ${q.hour} 张，歇一会儿再收`);
    if (q.minute >= lim.perMinute) throw say('收得太快了，等一分钟再收');

    const stamp = now();
    writeTimes([...readTimes(), stamp]);

    return stamp;
  }

  function release(stamp) {
    try {
      const times = readTimes();
      const i = times.lastIndexOf(stamp);

      if (i !== -1) { times.splice(i, 1); writeTimes(times); }
    } catch { /* 退不回去就当用掉一次 */ }
  }

  /**
   * 存进收藏：getBuffer() 拿图（可能下载），校验后 add_custom_face，有备注再 modify_custom_face。
   * 先占名额，任何一步失败都退回。返回 { emojiId, remark, entry, bytes, remarkSaved }。
   */
  async function saveToFaces(getBuffer, remark = '') {
    const stamp = reserve();

    try {
      const buf = await getBuffer();
      const bad = checkStickerImage(buf, { maxBytes });

      if (bad) throw say(bad);

      const addFace = (bytes) => call('add_custom_face', { file: `base64://${bytes.toString('base64')}` });
      let added;

      try { added = await addFace(buf); } catch (error) {
        log(`[own-stickers] add_custom_face 失败（${buf.length} 字节）：${error?.message ?? error}`);

        const small = await Promise.resolve(shrink(buf)).catch(() => null); // 表情 id 按内容算，重试不会多存一张

        if (!small?.buffer) throw say('QQ 那边没收下这张（可能收藏满了，或者这张图 QQ 不认），过一会儿再试');

        try { added = await addFace(small.buffer); } catch (again) {
          log(`[own-stickers] 压小后还是没收下（${small.buffer.length} 字节）：${again?.message ?? again}`);
          throw say('QQ 那边没收下这张（压小了也不行，可能收藏满了），过一会儿再试');
        }
      }

      const emojiId = String(added?.emoji_id ?? '').trim();

      if (!emojiId) throw say('QQ 那边说收了，但没给编号，刷新一下列表看看有没有');

      const note = sanitizeStickerText(remark, REMARK_MAX_CHARS);
      let remarkSaved = false;

      if (note) {
        try { await call('modify_custom_face', { emoji_id: emojiId, desc: note }); remarkSaved = true; } catch (error) {
          log(`[own-stickers] 收藏成功但备注失败 ${emojiId}：${error?.message ?? error}`);
        }
      }

      const entries = await sync(true);

      return { emojiId, remark: note, remarkSaved, bytes: buf.length, entry: findSticker(entries, emojiId) };
    } catch (error) {
      release(stamp);
      throw error;
    }
  }

  /** 从网络地址或 base64 存（qq_add_sticker）。 */
  async function addFromSource({ url, base64 } = {}, remark = '') {
    const hasUrl = Boolean(String(url ?? '').trim()), hasB64 = Boolean(String(base64 ?? '').trim());

    if (hasUrl === hasB64) throw say('url 和 base64 填一个（网上图片地址，或者图片的 base64）');
    if (hasB64) {
      const buf = decodeBase64Image(base64, maxBytes); // 太大 / 不是 base64 不占名额
      const bad = checkStickerImage(buf, { maxBytes }); // 不是图 / 太大的先说，不占名额

      if (bad) throw say(bad);

      return saveToFaces(async () => buf, remark);
    }

    return saveToFaces(async () => {
      try { return (await fetchBuffer(String(url).trim(), maxBytes, { timeoutMs: FETCH_TIMEOUT_MS })).buffer; } catch (error) { throw say(plainFetchError(error, maxBytes)); }
    }, remark);
  }

  return { sync, list, resolve, imageOf, look, send, markUsed, quota, saveToFaces, addFromSource, limits: lim };
}

export { StickerError };
