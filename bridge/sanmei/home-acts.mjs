// 白珑在家里做事（2026-12-16 入住）：她回话里写 do（最多 3 件），这里替她执行，结果下一回合递给她。
// 跟大姐、二姐用的是同一套家里的代码（src/home.js、kitchen.js、bathroom.js、activity.js、touch.js、wardrobe.js），who='sanmei'。
// 她拿不到 MCP 工具（Codex 那边要开 code mode 才行，开了就能跑代码，不开），所以走「她写 JSON → 程序做」这一条。
//
// 每一件：{ tool, args }，args 是一段 JSON 文字（参数跟姐姐们的同名工具一样）。做不了的给一句为什么，不抛出去。
//
// 2026-12-16 拍照（tool 'photo'）：args 同姐姐们的 take_photo（what、kind、scene、style、outfitUrl、outfitName、outfitFile、send、withDad），
// 调同一个 src/photo.js 的 takePhoto（who='sanmei'），额度跟姐姐们一样按人记。跟姐姐同框的进姐妹情深、同框的人记一条（src/photo-notice.js）。
// 发出去：她回话里的 send_image 只认那几张人设图（enum），发不了照片；runHomeActs 给了 sendImage(key, buffer) 就照姐姐们那样发到「这里」，
// 没给就只存着，结果里说清楚存在哪。
//
// 2026-12-16 老大「全部都接上」：大姐那一整套工具都给她（sanmei/tool-hub.mjs 起 sister/qq-mcp.mjs QQ_MCP_WHO=sanmei 和网页那份）。
// runHomeActs 给了 hub：do 里的工具名在 hub 里的（包括家里这七样，photo 就是 take_photo）一律转给 hub——跟大姐同一份代码，
// 比这里手写的全（home 的 robot / portrait / call、厨房带舌头、衣柜能拿图、拍照能 send=false 自己先看）；
// 这里手写的七样只在 hub 没接上（工具服务起不来、断了在重起）时兜底，两套不会同时做同一件。tool 写 help 看目录 / 某个工具的完整说明。
import fs from 'node:fs';
import path from 'node:path';
import { brainDirOf } from '../src/residents.js';
import { brainOf } from '../src/brains.js';
import { lookAround, sitDown, stopText, writeWatchLog, readWatchLog, writeFishLog, readFishLog, homeMoment, homeAircon, readWhere } from '../src/home.js';
import { goMaybeToilet, bathroomAction } from '../src/bathroom.js';
import { kitchenAction, kitchenNutritionAction } from '../src/kitchen.js';
import { tasteKitchen, tastedLine } from '../src/tongue.js'; // 2026-12-16 舌头：工具箱没起来、走这里的时候也尝（跟 qq-mcp 的 kitchen 一样最多等 3 秒）
import { activityAction } from '../src/activity.js';
import { touch } from '../src/touch.js';
import { wardrobeAction, placeAllows } from '../src/wardrobe.js';
import { cleanRoom } from '../src/chores.js';
import { trashAction } from '../src/trash.js';
import { bodyStatus } from '../src/body-status.js';
import { realNowMs, takePhoto } from '../src/photo.js';
import { noticeTogetherPhoto } from '../src/photo-notice.js';

const WHO = 'sanmei';
export const HOME_ACT_TOOLS = Object.freeze(['home', 'kitchen', 'bathroom', 'activity', 'touch', 'wardrobe', 'photo']);
/** do 里的叫法 → 工具服务里的名字（她的人设卡一直写 photo）。 */
export const TOOL_ALIASES = Object.freeze({ photo: 'take_photo' });
const MAX_ACTS = 3;
const CLIP = 1800; // 一件的结果最多递回这么多字，免得一回合塞太长

const clip = (s) => { const t = String(s ?? '').trim();

  return t.length > CLIP ? `${t.slice(0, CLIP)}……（后面略）` : t; };

function parseArgs(raw) {
  if (raw && typeof raw === 'object') return raw;

  const t = String(raw ?? '').trim();

  if (!t) return {};

  const j = JSON.parse(t);

  if (!j || typeof j !== 'object' || Array.isArray(j)) throw new Error('args 要写成一个 JSON 对象，比如 {"action":"look"}');

  return j;
}

/** 她的衣柜、当下那页在她的脑子目录里（跟姐妹俩一样的分法）。 */
function wardrobeMe(root) {
  const dir = brainDirOf(root, WHO);

  return { who: WHO, root, worksDir: path.join(dir, '作品'), selfNowFile: path.join(dir, '最近', '当下.json'), sibNowFile: brainOf('whale').nowFacts, room: readWhere(root, WHO)?.room || '' };
}

async function homeOne(root, a) {
  const action = String(a.action || 'look');
  const now = Date.now();

  if (action === 'go') {
    const r = goMaybeToilet(root, WHO, String(a.room || ''), { minutes: a.minutes, why: a.text });
    homeMoment(root, WHO, 'go', { room: r.room });

    return `${r.toiletText || `好，去${r.name}待一会儿了。`}${r.walk ? `\n${r.walk}` : ''}\n\n${lookAround(root, WHO, now)}`;
  }

  if (action === 'sit') { const r = sitDown(root, WHO, a.text, { minutes: a.minutes }); homeMoment(root, WHO, 'sit', { room: r.room, seat: r.seat });

    return `${r.line || `坐下了，在${r.name}的${r.seat}。`}${r.walk ? `\n${r.walk}` : ''}`; }

  if (action === 'stop') return stopText(root, WHO);
  if (action === 'body') return bodyStatus(root, WHO);
  if (action === 'clean') return cleanRoom(root, WHO, a.text, { now, skewMs: now - realNowMs(root) });
  if (action === 'trash') return trashAction(root, WHO, a.text).text;
  if (action === 'aircon') return homeAircon(root, WHO, a.text);
  if (action === 'log') { const r = writeWatchLog(root, WHO, a.text); homeMoment(root, WHO, 'watch_log');

    return `记进守灯日志了：「${r.line}」`; }

  if (action === 'read_log') { const l = readWatchLog(root, 12);

    return l.length > 0 ? l.join('\n') : '守灯日志还是空的'; }

  if (action === 'fishlog') { const r = writeFishLog(root, WHO, a.text);

    return `记进看鱼日记了：${r.line}`; }

  if (action === 'read_fishlog') { const l = readFishLog(root, 15);

    return l.length > 0 ? l.join('\n') : '看鱼日记还是空的'; }

  return lookAround(root, WHO, now);
}

const readJson = (f) => { try { return JSON.parse(fs.readFileSync(f, 'utf8').replace(/^\uFEFF/, '')); } catch { return null; } };

// 她没有 draw_picture，photo.js 里劝去画画的半句给她去掉
const forHer = (msg) => String(msg).replace('，先用 draw_picture 画一张吧', '').replace('（想画的话 draw_picture 随时能画）', '').replace('，今天先用 draw_picture 画吧', '');

const str = (v, n) => String(v ?? '').slice(0, n);

/** do photo 的 args → takePhoto 的参数（长度、枚举照姐姐们 take_photo 的限制）。 */
const photoArgs = (root, a) => ({
  root, who: WHO, worksDir: path.join(brainDirOf(root, WHO), '作品'),
  kind: ['selfie', 'together', 'them'].includes(a.kind) ? a.kind : 'selfie',
  what: str(a.what, 800), scene: str(a.scene, 200),
  style: ['casual', 'anime', 'real'].includes(a.style) ? a.style : 'casual',
  outfitUrl: str(a.outfitUrl, 1000), outfitName: str(a.outfitName, 20), outfitFile: str(a.outfitFile, 80), withDad: a.withDad === true
});

/** 发没发出去的那半句。 */
function sendWord({ sent, wantSend, noSend, place }) {
  if (sent) return '已经发到这里了。';
  if (wantSend) return '想发到这里，但没发成，照片还存着。';
  if (noSend) return '这张没发，先存着。';
  if (place) return '这张先存着：发照片的路还没接好（send_image 只能发那几张人设图，发不了这张）。';

  return '这张先存着（自己醒着的时候没有「这里」可发）。';
}

/** 拍照（2026-12-16）。deps.takePhoto / deps.notice 测试时换成假的；sendImage 是 sanmei.mjs 给的发图（没给就不发）。 */
async function photoOne(root, a, { place, allowed, houseIds = [], sendImage, deps = {} }) {
  const take = deps.takePhoto || takePhoto;
  const notice = deps.notice || noticeTogetherPhoto;
  const own = readJson(path.join(root, 'sanmei', 'config.json')) || {};
  const rootCfg = readJson(path.join(root, 'config.json')) || {};

  // 网上的衣服图要下载：只在老大私聊、小房子、自己醒着的时候（跟衣柜放衣服一样，群友不能让她去下东西）
  if (a.outfitUrl && !allowed) return '在别人的群里不从网上下衣服图；回小房子或者私聊里再拍，或者穿衣柜里的（outfitFile）。';

  const args = photoArgs(root, a);
  const r = await take(args, { cfg: rootCfg.photo || {}, wardrobeCfg: rootCfg.wardrobe || {} }).catch((error) => { throw new Error(forHer(error?.message ?? error)); });

  homeMoment(root, WHO, 'photo', { kind: args.kind });

  const wantSend = a.send !== false && Boolean(place) && typeof sendImage === 'function';
  let sent = false;

  if (wantSend) { try { await sendImage(place, r.buffer); sent = true; } catch { /* 下面说没发成 */ } }

  try {
    notice({ root, who: WHO, album: r.album, what: a.what, key: wantSend ? place : '', ok: wantSend ? sent : true, ids: { ownerId: String(own.ownerQQ || ''), residentIds: { fish: String(own.fishQQ || ''), sister: String(own.sisterQQ || '') }, houseIds: [...houseIds].map(String) } });
  } catch { /* 记不上不影响拍照 */ }

  const wore = r.outfit ? `（穿的是衣柜里的「${r.outfit}」）` : '';
  const where = `拍好了，存在 ${r.saved.rel.replaceAll('\\', '/')}${wore}；今天还能拍 ${r.left} 张。`;
  const album = r.album ? `跟姐姐同框，也存进了家里的相册「姐妹情深」（${path.basename(r.album.file)}），同框的姐姐会知道。` : '';

  return `${where}${album}${sendWord({ sent, wantSend, noSend: a.send === false, place })}`;
}

async function oneAct(root, tool, a, { place, houseIds, sendImage, deps }) {
  const allowed = placeAllows(place, [...houseIds || []]);

  switch (tool) {
    case 'home': { return homeOne(root, a);
    }

    case 'kitchen': {
      if (a.action === 'nutrition' || a.action === 'recipe') return kitchenNutritionAction(root, WHO, a, { stateDir: path.join(root, 'sanmei', 'state') });

      const said = kitchenAction(root, WHO, a);
      const tasted = await Promise.race([tasteKitchen(root, WHO, a, said), new Promise((r) => { setTimeout(() => r(null), 3000).unref?.(); })]).catch(() => null);

      return said + tastedLine(tasted);
    }

    case 'bathroom': { return bathroomAction(root, WHO, a);
    }

    case 'activity': { return activityAction(root, WHO, a, { allowed });
    }

    case 'touch': { return (await touch(root, { from: WHO, to: a.to || '', kind: a.kind, how: a.how, room: a.room })).text;
    }

    case 'wardrobe': { const r = await wardrobeAction(wardrobeMe(root), { action: a.action, name: a.name, take: a.take, note: a.note }, { allowed: a.action === 'look' || allowed, hasImage: false, now: realNowMs(root) });

      return r.text; }

    case 'photo': { return photoOne(root, a, { place, allowed, houseIds, sendImage, deps });
    }

    default: { throw new Error(`tool 填 ${HOME_ACT_TOOLS.join(' / ')}`);
    }
  }
}

/**
 * 做她写的那几件事。返回 [{ tool, args, ok, text }]（按顺序；一件失败不耽误下一件）。
 * place：她这回合是被哪儿叫醒的（在别人的群里不动衣柜、不出门这些规矩跟姐姐们一样）。
 * sendImage(key, buffer)：（可省，2026-12-16）拍照时把照片发到 place。deps：测试换假的 takePhoto / notice。
 * hub：（可省，2026-12-16）工具箱（tool-hub.mjs 的 createToolHub）；给了就按上面头注的规矩转过去，结果多一个 images（存好的图的路径）。
 */
export async function runHomeActs(list, { root, place = '', houseIds = [], log = () => {}, sendImage, deps, hub = null } = {}) {
  const out = [];

  for (const item of (Array.isArray(list) ? list : []).slice(0, MAX_ACTS)) {
    const tool = String(item?.tool || '').trim();
    let args = {};

    try {
      args = parseArgs(item?.args);

      if (tool === 'help') {
        out.push({ tool, args, ok: true, text: hub ? hub.help(args.name || args.tool || '') : `工具箱这会儿没接上，现在只做得了家里这几样：${HOME_ACT_TOOLS.join('、')}。`, images: [] });
        continue;
      }

      const viaHub = hub?.has(TOOL_ALIASES[tool] || tool) ? await hub.call(TOOL_ALIASES[tool] || tool, args) : null;

      // 服务断了在重起（down）时，家里那七样退回这里手写的做；别的工具就说没做成
      if (viaHub && !(viaHub.down && HOME_ACT_TOOLS.includes(tool))) {
        out.push({ tool, args, ok: viaHub.ok, text: viaHub.text, images: viaHub.images || [] });
        log(`${viaHub.ok ? '用了工具' : '工具没做成'}：${tool}${args.action ? ` ${args.action}` : ''}`);
        continue;
      }

      if (hub && !HOME_ACT_TOOLS.includes(tool)) throw new Error(`没有「${tool}」这个工具；do 写 {"tool":"help","args":"{}"} 看有哪些`);

      const text = clip(await oneAct(root, tool, args, { place, houseIds, sendImage, deps }));
      out.push({ tool, args, ok: true, text });
      log(`在家里做了：${tool} ${args.action || ''}`.trim());
    } catch (error) {
      out.push({ tool, args, ok: false, text: String(error?.message ?? error).slice(0, 300) });
      log(`家里的事没做成（${tool}）：${error?.message ?? error}`);
    }
  }

  return out;
}

/** 递回给她看的那一块（工具返回的图另外附在这回合后面）。 */
export function actsBlock(results) {
  if (!results?.length) return '';

  const pics = results.reduce((n, r) => n + (r.images?.length || 0), 0);

  return `[刚才做的事]\n${results.map((r) => `- ${r.tool}${r.args?.action ? ` ${r.args.action}` : ''}：${r.ok ? '' : '没做成，'}${r.text}${r.images?.length ? `（带了 ${r.images.length} 张图）` : ''}`).join('\n')}${pics ? `\n（这些结果里的图共 ${pics} 张，按顺序附在最后）` : ''}`;
}

