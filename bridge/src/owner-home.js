// 老爹在家（2026-11-03 老大：「为我在家里添加上一些交互，让我可以参与到她们的生活当中。比如现在，我得去把茶放到微波炉里热一热然后喝掉，
// 再帮她们把放在水槽里的脏碗啥的洗干净，最后帮她们把被子掖一掖」；同天：「只有这么一点简单的互动会不会太少了？厨房也是……怎么我还添加不了」）。
//
// 控制台「家」页上老爹做的事，落到跟姐妹俩同一套家里，跟她俩用的是同一套函数、同一份 共享/家/：
//   厨房（kitchen.js）：她俩能做的老爹都能做——添东西、做菜、吃、摆下午茶、热一热、洗碗、扔东西、说想吃什么；
//   在家（home.js）：回家待在哪间屋、出门；留字条；写守灯日志；
//   碰一碰（touch.js）：掖被子、摸摸头、亲额头、抱一下、牵手、靠着……不给能把人弄醒的碰法。
// 她们去厨房看、看一眼家里、醒来时都知道；睡着没感觉到的，只会发现被子被掖好了。不调模型、不花钱；两个人都一样。
import { kitchenAction, ownerTakeAway } from './kitchen.js';
import { bathroomAction } from './bathroom.js';
import { activityAction } from './activity.js';
import { ownerUmbrella } from './raingear.js';
import fs from 'node:fs';
import path from 'node:path';
import { goTo, ownerLeave, writeOwnerNote, writeWatchLog, roomName, HOUSE, HOME_DIR_NAME, ownerHere, ownerCall, realOf } from './home.js';
import { touch, TOUCH_KINDS, touchLacks, touchVerb } from './touch.js';
import { OUTDOOR_TOUCH } from './owner-acts.js';

export const OWNER_TOUCH_KINDS = Object.freeze(['tuck', 'blanket', 'carry', 'pat_head', 'kiss_forehead', 'kiss_cheek', 'hug', 'hold_hand', 'lean', 'ruarua_tail', 'ruarua_wings', ...Object.keys(OUTDOOR_TOUCH)]); // 12-16 白珑的翅膀
// 2026-11-05 老大：「我正在群里和她们聊天，顺势摸了摸头，激活的却是私聊」——老爹 10 分钟内在哪跟她说过话，动静就递到哪；没有才去老爹私聊。
export const OWNER_TALK_WINDOW_MS = 10 * 60e3;
/** last：{ key, at } 老爹最近一次说话的地方；fallback：老爹私聊。 */
export const ownerTalkTarget = (last, fallback, now = Date.now(), windowMs = OWNER_TALK_WINDOW_MS) => (last?.key && now - Number(last.at || 0) <= windowMs ? last.key : fallback);
export const OWNER_KITCHEN_ACTIONS = Object.freeze(['look', 'add', 'cook', 'eat', 'tea', 'heat', 'wash', 'discard', 'want']);
export const OWNER_ACTIVITY_ACTIONS = Object.freeze(['look', 'walk', 'fish', 'clam', 'garden', 'kite', 'sun', 'stars', 'gulls', 'volleyball', 'jetski', 'kayak', 'swim', 'sandcastle', 'beachcomb', 'bonfire', 'skip', 'birdwatch', 'hammock', 'picnic', 'play']);
const OWNER_ACTIVITY_WORD = Object.freeze({ walk: '出去走了走', fish: '去钓鱼了', clam: '去赶海了', garden: '在菜地忙了一阵', kite: '在草地上放风筝', sun: '在外面晒太阳', stars: '在外廊看星星', gulls: '在码头喂海鸥', volleyball: '在沙滩上打排球', jetski: '骑水上摩托去了', kayak: '划皮划艇去了', swim: '下海游泳了', sandcastle: '在沙滩上堆沙堡', beachcomb: '在沙滩上捡海漂', bonfire: '在沙滩上点了堆篝火', skip: '在水塘边打水漂', birdwatch: '观鸟去了', hammock: '在松林里躺吊床', picnic: '在草地上野餐', play: '玩起了家里添的东西' });

const clip = (s, n) => String(s ?? '').replaceAll(/\s+/g, ' ').trim().slice(0, n);
const okText = (text) => ({ ok: true, text });

/**
 * body：
 *   { action: 'kitchen', kitchen: { action, ...kitchen 工具的参数 } }
 *   { action: 'heat' | 'eat', what } / { action: 'wash' }（家页上的快捷按钮，等于 kitchen 的同名动作）
 *   { action: 'go', room, why? } / { action: 'leave' }
 *   { action: 'note', text, room? } / { action: 'watchlog', text }
 *   { action: 'touch', to: 'fish' | 'sister' | 'sanmei', kind }（2026-12-16 白珑也碰得到：touch.js 认住户表）
 *   { action: 'activity', activity: { action, where?, do?, crop?, dish?, name?, minutes?, count? } }（岛上玩，跟她们同一套）
 *   { action: 'umbrella', do|kind: 'take' | 'back', which|what? }（门厅伞桶里拿一把伞走 / 还回来；which：蓝、红、黑、透明，不填拿黑色大伞）
 * 返回 { ok, text }；做不了的返回 ok:false 和一句原因（不抛）。touchImpl 可注入（测试里不等对方判醒）。
 */
async function doOwnerAct(root, body = {}, { touchImpl = touch, waitWakeMs = 6000, now } = {}) {
  const opts = now ? { now } : {};
  const at = now || Date.now();

  try {
    switch (body.action) {
      case 'bathroom': { // 2026-11-08 老爹在 3D 家里往洗漱那边添东西（只能添）
        const b = body.bathroom && typeof body.bathroom === 'object' ? body.bathroom : {};

        if (b.action !== 'add') return { ok: false, text: '洗漱这边只能添东西' };

        return okText(bathroomAction(root, 'owner', b, opts));
      }

      case 'activity': { // 2026-11-10 老爹也能在岛上玩：跟她们同一套规则、同一份记录
        const a = body.activity && typeof body.activity === 'object' && !Array.isArray(body.activity) ? body.activity : {};

        if (!OWNER_ACTIVITY_ACTIONS.includes(a.action)) return { ok: false, text: `能玩的：${OWNER_ACTIVITY_ACTIONS.join(' / ')}` };

        const args = { action: a.action, where: clip(a.where, 20) || undefined, do: clip(a.do, 12) || undefined, crop: clip(a.crop, 8) || undefined, dish: clip(a.dish, 40) || undefined, name: clip(a.name, 20) || undefined, minutes: Number(a.minutes) || undefined, count: Number(a.count) || undefined };

        return okText(activityAction(root, 'owner', args, opts));
      }

      case 'umbrella': { // 2026-11-11 老大：「伞我也可以拿走」
        const verb = body.do || body.kind; // 控制台只转 kind / what 这几个字段

        if (!['take', 'back'].includes(verb)) return { ok: false, text: '伞只能 take（拿走）或 back（还回来）' };

        return okText(ownerUmbrella(root, verb, clip(body.which || body.what, 10), opts.now ? realOf(opts.now) : undefined).replace('{老爹}', '你'));
      }

      case 'kitchen': {
        const k = body.kitchen && typeof body.kitchen === 'object' ? body.kitchen : {};

        if (!OWNER_KITCHEN_ACTIONS.includes(k.action)) return { ok: false, text: `厨房里能做的：${OWNER_KITCHEN_ACTIONS.join(' / ')}` };

        return okText(kitchenAction(root, 'owner', k, opts));
      }

      case 'heat': { return okText(kitchenAction(root, 'owner', { action: 'heat', name: clip(body.what, 40) }, opts)); }

      case 'eat': { return okText(kitchenAction(root, 'owner', { action: 'eat', name: clip(body.what, 40) }, opts)); }

      case 'wash': { return okText(kitchenAction(root, 'owner', { action: 'wash' }, opts)); }

      // 2026-12-04 门厅里给他备的东西（保温杯、路上吃的蛋）他拿走了：QQ 说「都拿上了」「保温杯拿走啦」由 owner-arrive.js 同步过来
      case 'take': { const r = ownerTakeAway(root, { what: clip(body.what, 30) }, opts);

 return { ok: r.taken.length > 0, text: r.text }; }

      case 'go': {
        const room = clip(body.room, 20);

        if (!Object.hasOwn(HOUSE.rooms, room)) return { ok: false, text: `没有这间屋：${room}` };

        goTo(root, 'owner', room, { minutes: 180, why: clip(body.why, 40) || '回家了', now: at });

        return okText(`你回到家，在${roomName(room)}。`);
      }

      case 'leave': { ownerLeave(root, at);

 return okText('你出门了。'); }

      // 2026-11-11 老大要的上班 / 下班：也是不在家，叫醒她俩时说「在上班」「下班了在路上」；到家还是点回家
      case 'work': { ownerLeave(root, at, 'work');

 return okText('你上班去了。'); }

      case 'offwork': { ownerLeave(root, at, 'offwork');

 return okText('你下班了，在回家路上。到家了点「回家」。'); }

      case 'note': {
        const room = clip(body.room, 20) || 'kitchen';
        const note = writeOwnerNote(root, body.text, room, at);
        goTo(root, 'owner', room, { minutes: 30, why: '留了张字条', now: at });

        return okText(`你在${room === 'kitchen' ? '厨房冰箱上' : roomName(room)}贴了张字条：「${note.text}」`);
      }

      case 'watchlog': { const r = writeWatchLog(root, 'owner', body.text, at);

 return okText(`你在守灯日志上写了一句：「${r.line}」`); }

      case 'touch': {
        if (!OWNER_TOUCH_KINDS.includes(body.kind)) return { ok: false, text: `碰法只认：${OWNER_TOUCH_KINDS.join(' / ')}` };
        if (touchLacks(body.kind, body.to)) return { ok: false, text: touchLacks(body.kind, body.to) }; // 12-16 尾巴二姐、白珑有，翅膀只有白珑

        const r = await touchImpl(root, { from: 'owner', to: body.to, kind: body.kind, room: clip(body.room, 20), waitWakeMs, ...(now ? { now } : {}) });

        return { ok: true, text: r.text, woke: Boolean(r.event?.woke), touchEvent: r.event || null };
      }

      default: { return { ok: false, text: '不认识这个动作' }; }
    }
  } catch (error) { return { ok: false, text: clip(error?.message ?? error, 160) }; }
}

// ── 老爹的动静（2026-11-03 老大：「对她们姐妹俩醒着的时候如果做交互她们没有反应」）─────────────────────
// 老爹做的每一件事记一条动静（共享/家/老爹的动静.jsonl）。她俩那边（桥接、sister.mjs）每两秒看一眼：
// 醒着的就马上知道（妹妹递进正在说话的会话或叫醒老爹私聊那边，姐姐叫醒一轮），回不回、怎么回她自己定；睡着的不叫，醒来照旧看得见。
// 文字里的 {老爹} 换成各自的叫法（妹妹叫老爹，姐姐叫老大）。
const eventsFile = (root) => path.join(root, HOME_DIR_NAME, '老爹的动静.jsonl');
const OWNER_TOKEN = '{老爹}';

export function appendOwnerEvent(root, ev, now = Date.now()) {
  const row = { id: `o${now}${Math.random().toString(36).slice(2, 6)}`, at: now, to: ev.to || 'both', kind: clip(ev.kind, 20), text: clip(ev.text, 200), ...(ev.touchId ? { touchId: ev.touchId } : {}) };
  fs.mkdirSync(path.dirname(eventsFile(root)), { recursive: true });
  fs.appendFileSync(eventsFile(root), `${JSON.stringify(row)}\n`);

  return row;
}

/**
 * 2026-11-13 老大：「摸完头马上又亲一下额头会被识别两次」——老爹连着做的几下攒成一段再递：最后一下之后 quietMs 没新的才递，
 * 从第一下算最多等 maxMs（一直点个不停也不至于一直憋着）。两边（桥接、sister.mjs）用同一个。
 */
// 11-13 量过：老爹添东西一件隔 10～31 秒、吃一份隔 5～22 秒，所以等 45 秒没新的，最多 3 分钟
export const OWNER_EV_BATCH = Object.freeze({ quietMs: 45e3, maxMs: 180e3 });
export function ownerEventBatcher(flush, { quietMs = OWNER_EV_BATCH.quietMs, maxMs = OWNER_EV_BATCH.maxMs, setT = setTimeout, clearT = clearTimeout, now = () => Date.now() } = {}) {
  let timer = null, first = 0;

  return {
    poke() {
      const t = now();

      if (!first) first = t;
      if (timer) clearT(timer);

      timer = setT(() => { timer = null; first = 0; flush(); }, Math.max(0, Math.min(quietMs, first + maxMs - t)));
      timer?.unref?.();
    },
    get pending() { return Boolean(timer); }
  };
}

/** 这几条里碰她的那下她已经知道了（醒来那段【碰到你的】里给过）就去掉，别再说一遍。knownIds：touch.js 的 knownTouchIds。 */
export const notYetKnown = (evs, knownIds) => evs.filter((e) => !e.touchId || !knownIds.has(e.touchId));

/** 挨着的同一类合成一句：「{老爹}往厨房添了里脊」「…添了菠萝」→「{老爹}往厨房添了里脊、菠萝」（吃了几样也一样）。 */
const MERGE_HEAD = /^(\{老爹\}(?:往厨房添了|吃了|洗了|热了))(.+)$/;
export function mergeOwnerEvents(evs) {
  const out = [];

  for (const e of evs) {
    const m = MERGE_HEAD.exec(String(e.text || '')), last = out.at(-1), lm = last && MERGE_HEAD.exec(String(last.text || ''));

    if (m && lm && lm[1] === m[1] && last.kind === e.kind && !e.touchId && !last.touchId) out[out.length - 1] = { ...last, text: `${last.text}、${m[2]}`, at: e.at, id: e.id };
    else out.push(e);
  }

  return out;
}

/** sinceAt 以后、给 who 的动静（最多 20 条）。 */
export function readOwnerEvents(root, who, sinceAt = 0) {
  let rows = [];

  try { rows = fs.readFileSync(eventsFile(root), 'utf8').trim().split('\n').filter(Boolean).slice(-80).map((l) => JSON.parse(l)); } catch { rows = []; }

  return rows.filter((e) => Number(e.at) > sinceAt && (e.to === 'both' || e.to === who)).slice(-40); // 11-13 一口气添十几样也装得下
}

/** 一条动静给 who 看的样子。 */
export const ownerEventLine = (ev, who) => String(ev?.text || '').replaceAll(OWNER_TOKEN, ownerCall(who));

const FAILED_RE = /没有|没找到|还没写|空的|不认识/;
const itemsText = (items) => (Array.isArray(items) ? items : [items]).map((x) => clip(x?.name ?? x, 20)).filter(Boolean).slice(0, 5).join('、');

/** 老爹做的这件事，在她俩那边是什么动静（没什么好说的返回 null）。 */
export function ownerEventOf(body = {}, res = {}, { wasHome = true } = {}) {
  const O = OWNER_TOKEN;

  if (!res.ok || FAILED_RE.test(String(res.text || '').slice(0, 30))) return null;

  const k = body.action === 'kitchen' ? (body.kitchen || {}) : { ...body, name: body.what };

  switch (body.action === 'kitchen' ? k.action : body.action) {
    case 'add': { const t = itemsText(k.items);

 return t ? { kind: 'kitchen', text: `${O}往厨房添了${t}` } : null; }

    case 'cook': { const withText = Array.isArray(k.with) && k.with.length > 0 ? '，说给你们留着' : '';

 return k.dish ? { kind: 'kitchen', text: `${O}在灶台边做了${clip(k.dish, 30)}${withText}` } : null; }

    case 'tea': { const tea = clip(k.tea, 20) || '茶';

 return { kind: 'kitchen', text: `${O}在${roomName(clip(k.room, 20) || 'living') || '圆客厅'}泡了一壶${tea}，叫你们去喝` }; }

    case 'eat': { const n = clip(k.name || k.dish, 30);

 return n ? { kind: 'kitchen', text: /茶/.test(n) ? `${O}把你们留给他的茶喝了` : `${O}吃了${n}` } : null; }

    case 'heat': { const n = clip(k.name || k.dish, 30);

 return n ? { kind: 'kitchen', text: `${O}热了${n}` } : null; }

    case 'wash': { return { kind: 'kitchen', text: `${O}把水槽里的碗碟都洗了` }; }

    case 'discard': { const n = clip(k.name, 30);

 return n ? { kind: 'kitchen', text: `${O}把${n}扔了` } : null; }

    case 'want': { const t = clip(k.text, 60);

 return t ? { kind: 'kitchen', text: `${O}说他想吃：${t}` } : null; }

    case 'go': { const r = roomName(clip(body.room, 20));

 return { kind: 'home', text: wasHome ? `${O}去了${r}` : `${O}回家了，在${r}` }; }

    case 'leave': { return { kind: 'home', text: `${O}出门了` }; }

    case 'work': { return { kind: 'home', text: `${O}上班去了` }; }

    case 'offwork': { return { kind: 'home', text: `${O}下班了，在回家路上` }; }

    case 'take': { return { kind: 'home', text: `${O}${String(res.text || '').replace(/^你/, '')}` }; }

    case 'umbrella': { const t = String(res.text || '').replace(/^你/, '');

 return t ? { kind: 'home', text: `${O}${t}` } : null; }

    case 'activity': { const w = OWNER_ACTIVITY_WORD[body.activity?.action];

 return w ? { kind: 'home', text: `${O}${w}` } : null; }

    case 'note': { const room = clip(body.room, 20) || 'kitchen';

 return { kind: 'note', text: `${O}在${room === 'kitchen' ? '厨房冰箱上' : roomName(room)}贴了张字条：「${clip(body.text, 120)}」` }; }

    case 'watchlog': { return { kind: 'note', text: `${O}在守灯日志上写了一句：「${clip(body.text, 120)}」` }; }

    case 'touch': {
      const te = res.touchEvent;

      if (!te || te.asleep) return null; // 睡着的不叫，醒来走【碰到你的】

      const verb = touchVerb(body.kind, body.to) || '碰了碰你';

      return { kind: 'touch', to: body.to, touchId: te.id, text: `${O}走过来，${verb}` };
    }

    default: { return null; }
  }
}

/** 控制台「老爹在家」的入口：做这件事，再记一条动静（她俩醒着的马上知道）。返回 { ok, text, ... }。 */
export async function ownerAct(root, body = {}, opts = {}) {
  const at = opts.now || Date.now();
  const wasHome = Boolean(ownerHere(root, at));
  const res = await doOwnerAct(root, body, opts);

  try { const ev = ownerEventOf(body, res, { wasHome });

 if (ev) appendOwnerEvent(root, ev, at); } catch { /* 记不下动静不影响这件事本身 */ }

  return res;
}
