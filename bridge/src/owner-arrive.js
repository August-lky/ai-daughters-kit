// 老大在 QQ 说到家了 / 出门了，同步进「老爹在家」（2026-11-06 老大拍板，全身打通检查 身12）。
// 11-05 晚他说「我到家啦」但没点按钮，她们看到的还是不在家。
//
// 只认他本人的 QQ 号（调用方判），私聊和群都算；走跟控制台按钮一样的 ownerAct：一样记 老爹的动静，一样的时长。
// 误判的代价是她们又去开门，所以规则宁可漏也不多认：只认一个小句从头到尾就是这句话；漏了他点一下按钮就行。
// 桥接和姐姐两个进程都接，同一句两边都收到时靠占位文件只算一次。
import fs from 'node:fs';
import path from 'node:path';
import { HOME_DIR_NAME, ownerHere, ownerOut } from './home.js';
import { ownerAct } from './owner-home.js';

const TAIL = '(?:了|啦|咯|喽|啰|哦|喔|呀)';
// 整个小句就是这句话，前后不许有别的字：「快到家了」「还没到家」「你到家了吗」「洗漱完就出门了」「到家了再说」都对不上
const ARRIVE = [
  new RegExp(`^(?:我|我已经|已经|刚|刚刚|我刚|我刚刚|终于|我终于|总算|我总算|平安)?(?:到家|回到家)${TAIL}+$`),
  new RegExp(`^(?:我|我刚|我刚刚|刚|刚刚)到家${TAIL}*$`),
  // 「回来了」必须带「我」：光两个字可能是吃饭回来、回到电脑前，他还在外面她们就又去开门了
  new RegExp(`^(?:我|我已经|我刚|我刚刚)回来${TAIL}+$`),
];
const LEAVE = [
  new RegExp(`^(?:我|我已经|已经|我刚|我刚刚|刚|刚刚|我先|先)?出门${TAIL}+$`),
];
// 2026-11-11 上班 / 下班单独记（控制台也加了这两个按钮），原来「去上班了」算普通出门
const WORK = [
  new RegExp(`^(?:我|我已经|已经|我刚|我刚刚|刚|刚刚|我先|先)?(?:去上班|上班去)${TAIL}+$`),
];
const OFFWORK = [
  new RegExp(`^(?:我|我已经|已经|我刚|我刚刚|刚|刚刚|终于|我终于|总算|我总算)?下班${TAIL}+$`),
];
const SAID = Object.freeze({ arrive: ARRIVE, leave: LEAVE, work: WORK, offwork: OFFWORK });
const SAID_ACT = Object.freeze({ arrive: { action: 'go', room: 'living', why: '回家了' }, leave: { action: 'leave' }, work: { action: 'work' }, offwork: { action: 'offwork' } });
const SAID_WORD = Object.freeze({ arrive: '到家了', leave: '出门了', work: '去上班了', offwork: '下班了' });
// 这句话里只要沾上这些，整条都不算：假设的、说别的时候的、别人说的、反问的（「到家了，对吧」）
// 2026-11-11 老大：「伞我也可以拿走，具体看我们的聊天内容」——他说拿了 / 还了家里的伞，同步进门厅伞桶（raingear.js）。
// 跟上面一样只认整句：要带「了」这类完成的字（「带把伞」可能是叫她们带），哪把伞按颜色认，没说按黑色大伞、蓝、红、透明的顺序。
const UMB = '(?:一把|把|家里的|一把家里的)?(?:蓝|红|黑|透明|折叠|大|长柄|色|的)*伞';
const UMB_TAKE = [
  new RegExp(`^(?:我|我刚|刚|刚刚|我已经|已经)?(?:拿|带)(?:了|走了)${UMB}(?:走|出门|去上班|上班)?${TAIL}*$`),
  new RegExp(`^(?:我|我刚|刚|刚刚|我已经|已经)?(?:拿|带)${UMB}(?:走|出门|去上班|上班)?${TAIL}+$`),
  new RegExp(`^(?:我把|把)?${UMB}(?:我)?(?:拿|带)走${TAIL}+$`),
];
const UMB_BACK = [
  new RegExp(`^(?:我|我刚|刚|刚刚|我已经|已经)?(?:把)?${UMB}(?:还|放|拿|带|插)(?:回来|回去|回伞桶|回桶里|回家|进伞桶)${TAIL}+$`),
  new RegExp(`^(?:我|我刚|刚|刚刚)?(?:把)?${UMB}还(?:你们|给你们)?${TAIL}+$`),
];

/** 他说的是不是拿伞 / 还伞：{ kind: 'take' | 'back', which } 或 null。规矩同 ownerPresenceSaid。 */
export function ownerUmbrellaSaid(text, { hasReply = false } = {}) {
  if (hasReply) return null;

  const s = String(text ?? '').replaceAll(/\[[^\]]{0,40}\]/g, ' ').replaceAll(/@\S+/g, ' ').trim();

  if (!s || s.length > 30 || QUOTED.test(s) || NOT_NOW.test(s)) return null;

  const hit = new Map();

  for (const m of s.matchAll(/([^，。！？；,.!?;~～…\s]+)([，。！？；,.!?;~～…\s]*)/g)) {
    if (/[？?]/.test(m[2])) continue;
    if (UMB_TAKE.some((re) => re.test(m[1]))) hit.set('take', m[1]);
    if (UMB_BACK.some((re) => re.test(m[1]))) hit.set('back', m[1]);
  }

  if (hit.size !== 1) return null;

  const [kind, clause] = [...hit][0], c = /蓝/.test(clause) ? '蓝' : /红/.test(clause) ? '红' : /黑|大伞/.test(clause) ? '黑' : /透明|折叠/.test(clause) ? '透明' : '';

  return { kind, which: c };
}

const NOT_NOW = /如果|要是|假如|万一|的话|等我|等到|等下|等会|一会|待会|到时候|明天|昨天|昨晚|前天|那天|上次|之前|以前|每次|平时|听说|[他她]说|说[，,：:]|原话|对吧|是吧|对吗|是吗/;
const QUOTED = /[「」『』“”"《》]/;

/**
 * 他发的一句话 → 'arrive' | 'leave' | 'work'（上班）| 'offwork'（下班）| ''。纯函数。hasReply：这条引用了别人的话（不算）。
 * 问句（小句后面跟问号）不算；一条里又说到家又说出门，不知道算哪个，也不算。
 */
export function ownerPresenceSaid(text, { hasReply = false } = {}) {
  if (hasReply) return '';

  const s = String(text ?? '').replaceAll(/\[[^\]]{0,40}\]/g, ' ').replaceAll(/@\S+/g, ' ').trim();

  if (!s || s.length > 30 || QUOTED.test(s) || NOT_NOW.test(s)) return '';

  const hit = new Set();

  // 按标点切小句，带上它后面的标点（认问号）
  for (const m of s.matchAll(/([^，。！？；,.!?;~～…\s]+)([，。！？；,.!?;~～…\s]*)/g)) {
    if (/[？?]/.test(m[2])) continue;

    for (const [kind, res] of Object.entries(SAID)) if (res.some((re) => re.test(m[1]))) hit.add(kind);
  }

  return hit.size === 1 ? [...hit][0] : '';
}

/** 已经是他说的那个状态了（不再记一遍）。 */
function alreadyThere(root, kind, now) {
  const home = Boolean(ownerHere(root, now));

  if (kind === 'arrive') return home;
  if (kind === 'leave') return !home;

  return ownerOut(root, now)?.out === kind || (kind === 'offwork' && home);
}

const CLAIM_MS = 2 * 60e3;

/** 两个进程都收到同一句：先到的占位，后到的看到两分钟内的占位就不做了。占不了位（目录写不了）算没占到，宁可这次不同步。 */
function claim(root, kind, now) {
  const f = path.join(root, HOME_DIR_NAME, `.老爹同步-${kind}.claim`);

  try { fs.mkdirSync(path.dirname(f), { recursive: true }); } catch { return false; }

  for (let i = 0; i < 2; i += 1) {
    try { fs.closeSync(fs.openSync(f, 'wx')); fs.utimesSync(f, now / 1000, now / 1000);

 return true; } catch (error) {
      if (error?.code !== 'EEXIST') return false;

      try { if (now - fs.statSync(f).mtimeMs < CLAIM_MS) return false;

 fs.rmSync(f, { force: true }); } catch { return false; }
    }
  }

  return false;
}

/**
 * 他说了到家 / 出门就同步。已经是那个状态就不动（不多记动静，也不覆盖他点按钮选的屋子）。
 * 返回 { kind, done, why }（没说这种话返回 null）。绝不抛。act 测试时可换。
 */
export async function syncOwnerPresence(root, text, { hasReply = false, now = Date.now(), act = ownerAct, log = () => {} } = {}) {
  await syncOwnerUmbrella(root, text, { hasReply, now, act, log });

  try {
    const kind = ownerPresenceSaid(text, { hasReply });

    if (!kind) return null;

    if (alreadyThere(root, kind, now)) return { kind, done: false, why: 'already' };
    if (!claim(root, kind, now)) return { kind, done: false, why: 'claimed' };

    const res = await act(root, SAID_ACT[kind], { now });

    log(`[家] 老大在 QQ 说${SAID_WORD[kind]}，同步进老爹在家${res?.ok ? '' : `（没成：${res?.text ?? ''}）`}`);

    return { kind, done: Boolean(res?.ok), why: res?.ok ? '' : 'failed' };
  } catch (error) {
    log(`[家] 同步老爹在家出错：${error?.message ?? error}`);

    return null;
  }
}

/** 他说拿了 / 还了家里的伞就同步（两边进程都收到时只算一次）。返回 { kind, done } 或 null。绝不抛。 */
export async function syncOwnerUmbrella(root, text, { hasReply = false, now = Date.now(), act = ownerAct, log = () => {} } = {}) {
  try {
    const u = ownerUmbrellaSaid(text, { hasReply });

    if (!u) return null;
    if (!claim(root, `伞-${u.kind}`, now)) return { kind: u.kind, done: false, why: 'claimed' };

    const res = await act(root, { action: 'umbrella', do: u.kind, which: u.which }, { now });

    log(`[家] 老大在 QQ 说${u.kind === 'take' ? '拿了' : '还了'}伞，同步进门厅伞桶${res?.ok ? '' : `（没成：${res?.text ?? ''}）`}`);

    return { kind: u.kind, done: Boolean(res?.ok) };
  } catch (error) {
    log(`[家] 同步老爹拿伞出错：${error?.message ?? error}`);

    return null;
  }
}
