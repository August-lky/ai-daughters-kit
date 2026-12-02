// 「老大刚在别处说的」（2026-10-30 妈妈：会话之间同步老大的话）。
//
// 为什么要有：10-30 中午老大在小房子说「吃完啦，三个菜给我吃美了」，群里的她知道了；几分钟后私聊里的她还在说「快去打饭吧」。
// 原来的【你只有一个】（bridge.js buildSharedMemoryV2）每个会话只给最后 30 条——小房子里姐姐和她你一句我一句，五分钟就四十多条，
// 老大那句被挤出去了；碰上换新会话（搬家）那一下，就再也没给到。这里单独挑出「老大在别的会话里说的话」，不跟别人的话抢名额。
//
// 范围：自上次叫醒这个会话之后（最多回看 12 小时，2026-11-01 从 90 分钟放宽），老大在**其他**会话里说的，最多 8 条，每条限长；可以带上她自己在那边的回应。
// 隐私（跟 elsewhere.js 一致）：
//   · 2026-11-01 老大纠正（记忆是通的）：老大私聊的话也带原话，到别处标「私聊里的，别往外讲」；
//   · 别处是群、这里是老大私聊：带原话，附上她在那边回的一两句；
//   · 别处是群、这里是别的群 / 别人的私聊：一句概括，只带老大原话里的短句，不带别人的话。
// 措辞家常。2026-11-10 起桥接传 clock，每句前面带几点说的（老大 21:53 说「我回来啦」，22:00 醒来的她当成刚进门）；不传 clock 就不带。
//
// 纯函数，方便测试：ownerRelay(input) → { items, privateMention }；ownerRelayBlock(input) → 带标题和换行的一整块（没有就 ''）。

export const OWNER_RELAY_DEFAULTS = Object.freeze({
  windowMs: 12 * 3600e3, // 最多回看多久（2026-11-01：90 分钟→12 小时。老大 17:12 在小房子说「剪完了、寸头」，私聊里的她 19:01 才醒，差 109 分钟没带到，还在问「剪完回家没」；起点本来就是上次叫醒这个会话，不会重复）
  max: 8,              // 老大的话最多几条（2026-11-01：6→8）
  clipOwner: 40,       // 带原话时每条多长
  clipReply: 28,       // 她的回应每句多长
  clipBrief: 18,       // 别的群里只带短句
  repliesPerPlace: 2,  // 每处最多带她几句回应
  ownerName: '老大'    // 2026-11-05：给她看的字里怎么叫他（跟着她自己定的叫法，桥接传进来）
});

const clip = (s, n) => {
  const t = String(s ?? '').replaceAll(/\s+/g, ' ').trim();

  return t.length > n ? `${t.slice(0, n - 1)}…` : t;
};

const atOf = (m) => Number(m?.at ?? m?.time ?? 0);

/** 一条消息给人看的话：去掉引用头，只剩空白的不算。 */
export function relayText(m) {
  const plain = String(m?.plain ?? '').trim();
  const text = String(m?.text ?? '').trim();
  const t = (plain || text.replace(/^\[引用 [^\]]*\]\s*/, '')).replaceAll(/\s+/g, ' ').trim();

  if (/^\[图片\]$/.test(t)) return '（发了张图）';
  if (/^\[(表情|表情包)[^\]]*\]$/.test(t)) return '（发了个表情）';

  return t;
}

/** 默认的「老大说的」：桥接给老大的消息打了 isOwner，但她自己发的也带 isOwner（ownerLabel 是「我」），所以要排掉 isSelf。 */
export const isOwnerMessage = (m) => Boolean(m && m.isOwner && !m.isSelf && !m.isSystem);

/**
 * @param {object} o
 * @param {string} o.currentKey 本会话（它自己的消息不带）
 * @param {number} [o.now]
 * @param {number} [o.sinceAt] 上次叫醒本会话的时间（0 = 不知道，就按回看窗口）
 * @param {Array<{key:string,label?:string,messages?:Array<object>}>} [o.conversations] 各会话（messages 用 social-v2 的 recentMessages 格式）
 * @param {(key:string)=>'owner'|'sister'|'house'|'group'|'friend'} [o.kindOf] 会话是哪一类（跟 elsewhere.js 同一套）
 * @param {(m:object)=>boolean} [o.isOwner] 哪条是老大说的
 */
export function ownerRelay({
  currentKey = '', now = Date.now(), sinceAt = 0, conversations = [], kindOf = () => 'group', isOwner = isOwnerMessage,
  windowMs = OWNER_RELAY_DEFAULTS.windowMs, max = OWNER_RELAY_DEFAULTS.max
} = {}) {
  const since = Math.max(Number(sinceAt) || 0, now - windowMs);
  const picked = [];
  let privateMention = false;

  for (const c of conversations) {
    if (!c?.key || c.key === currentKey) continue;

    const kind = kindOf(c.key);
    const msgs = (Array.isArray(c.messages) ? c.messages : []).filter((m) => m && Number.isFinite(atOf(m))).sort((a, b) => atOf(a) - atOf(b));

    for (let i = 0; i < msgs.length; i++) {
      const m = msgs[i];
      const at = atOf(m);

      if (at <= since || at > now + 5000 || !isOwner(m)) continue;

      const text = relayText(m);

      if (!text) continue;

      // 2026-11-01 老大纠正（记忆是通的，私聊只标注不过滤）：老大私聊里的话也带原话，到别处标一句「私聊里的」（见 ownerRelayBlock）
      if (kind === 'owner') privateMention = true;

      // 她在那边紧接着回的第一句（下一条老大的话之前）
      let reply = '';

      for (let j = i + 1; j < msgs.length; j++) {
        if (isOwner(msgs[j])) break;
        if (msgs[j].isSelf && relayText(msgs[j])) { reply = relayText(msgs[j]); break; }
      }

      picked.push({ key: c.key, kind, label: String(c.label || ''), at, text, reply });
    }
  }

  picked.sort((a, b) => a.at - b.at);

  // 超过上限时先让掉没什么内容的（只发了张图 / 表情、「好」「嗯」这种一两个字的），再留最近的。
  // 10-30 那次：老大「吃完啦」之后又说了六句（其中一张图），只按最近六条截，最要紧的那句反而被挤掉。
  let pool = picked;

  if (pool.length > max) {
    const meaty = pool.filter((it) => !/^（发了/.test(it.text) && [...it.text.replace(/[\s~～。！？!?，,.…]/g, '')].length > 2);

    if (meaty.length >= max) pool = meaty;
    else {
      const thin = new Set(pool.filter((it) => !meaty.includes(it)).slice(-(max - meaty.length)));

      pool = pool.filter((it) => meaty.includes(it) || thin.has(it));
    }
  }

  return { items: pool.slice(-max), privateMention };
}

/** 别处在哪（给人看的叫法，不带群号）。 */
export function relayPlace(item, ownerName = '老大') {
  if (item.kind === 'owner') return `${ownerName}私聊那边`;
  if (item.kind === 'house') return item.label || '小房子';
  if (item.kind === 'sister') return '姐姐私聊那边';
  if (item.kind === 'friend') return item.label ? `${item.label}的私聊那边` : '别人的私聊那边';

  return item.label ? `「${clip(item.label, 14)}」群里` : '另一个群里';
}

/** 带标题和换行的一整块；没有可说的返回 ''。参数同 ownerRelay，另加 clip 长度。 */
export function ownerRelayBlock(input = {}) {
  const o = { ...OWNER_RELAY_DEFAULTS, ...input };
  const { items, privateMention } = ownerRelay(o);
  const currentKind = (o.kindOf || (() => 'group'))(o.currentKey || '');
  // 2026-11-01 老大纠正：记忆是通的——哪个会话都带原话和她的回应；老大私聊里来的，在别处标一句（只标注，不过滤）
  const fullView = true;
  const inOwner = currentKind === 'owner';
  const lines = [];

  // 按地方归拢，地方的先后按该处最后一句的时间
  const places = new Map();

  for (const it of items) {
    if (!places.has(it.key)) places.set(it.key, []);
    places.get(it.key).push(it);
  }

  const ordered = [...places.values()].sort((a, b) => a[a.length - 1].at - b[b.length - 1].at);

  for (const list of ordered) {
    const place = relayPlace(list[0], o.ownerName);

    if (fullView) {
      const said = list.map((it) => `${o.clock ? `${o.clock(it.at)} ` : ''}${clip(it.text, o.clipOwner)}`).join('／');
      const replies = [...new Set(list.map((it) => it.reply).filter(Boolean))].slice(0, o.repliesPerPlace).map((r) => `「${clip(r, o.clipReply)}」`);

      const privateMark = list[0].kind === 'owner' && !inOwner ? '〔私聊里的，心里知道就好，别往外讲〕' : '';
      lines.push(`在${place}：${said}${/[。！？!?…~～]$/.test(said) ? '' : '。'}${replies.length ? `你在那边回过：${replies.join('')}` : ''}${privateMark}`);
    } else {
      // 别的群 / 别人的私聊：只带老大最近一句里的短句，不带她和别人的话
      const last = list[list.length - 1];

      lines.push(`${o.ownerName}在${place}说过：${clip(last.text, o.clipBrief)}`);
    }
  }

  // （原来这里只说「老大在私聊那边也跟你说过话」——11-01 起私聊的原话也带上了，不再需要）

  if (!lines.length) return '';

  return `【${o.ownerName}刚在别处说的】${lines.length === 1 ? lines[0] : `\n${lines.map((l) => `· ${l}`).join('\n')}`}\n（只是让你知道，这边提不提、怎么接你自己定）\n\n`;
}
