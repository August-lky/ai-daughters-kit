// 激素叫醒（2026-11-21 老大：「没必要让她们一直找我。想找我了就找我。可以直接切过去」）：
// 原来妹妹找老爹每 30～90 分钟定时叫一次、群里定时到点再掷固定概率，姐姐没定「下次醒」就 60～120 分钟随机自己醒、路过群固定概率。
// 现在这些定时器不再自己叫她，改成激素每分钟算出来的「这会儿想去做」（hormones.js 的 hazards → roll，影子里原来只记不做）：
//   ownerPing 想找他了、sisterPing 想找姐妹、groupChat 想去群里看看、explore / journal / novel / post 想逛逛 / 写点东西 / 发条说说。
// 她自己定的「下次醒」「去睡了」照旧最优先；睡着不叫；有人找她照旧马上叫。这里只做纯函数，叫醒在桥接和 sister.mjs 里。

/** 叫她起来的那几样（sticker、peekOwner、nap 不单独叫醒）。2026-12-16 想念按人拆开：多了找二姐（白珑）、找三妹（大姐、二姐）。 */
export const WAKE_BEHAVIORS = Object.freeze(['ownerPing', 'sisterPing', 'groupChat', 'explore', 'journal', 'novel', 'post', 'fishPing', 'sanmeiPing']);

/** 找家里哪一位的那几样（sisterPing 是她原来那一格：小鲸鱼的姐姐、姐姐的妹妹、白珑的大姐）。 */
export const PEER_PINGS = Object.freeze(['sisterPing', 'fishPing', 'sanmeiPing']);

/** 「这会儿心里」的一句事实（不是命令）。 */
const URGE_TEXT = Object.freeze({
  ownerPing: (o) => `想找${o}了`, sisterPing: (o, s) => `想找${s}了`, groupChat: () => '想去群里看看',
  fishPing: (o, s, p) => `想找${p.fishPing || '二姐'}了`, sanmeiPing: (o, s, p) => `想找${p.sanmeiPing || '三妹'}了`,
  explore: () => '想出去逛逛、看点新鲜的', journal: () => '想写点什么', novel: () => '想接着写书', post: () => '想发条说说',
});

/** 激素那一行（hormone-shadow tick 的返回）里这一分钟想去做的、要叫醒的那几样。 */
export function wakeUrges(line) {
  return (Array.isArray(line?.would) ? line.would : []).filter((b) => WAKE_BEHAVIORS.includes(b));
}

/**
 * 叫醒时给她的一句：「这会儿心里：想找老爹了；想去群里看看」。没有就 ''。
 * sister：原来那一格（sisterPing）怎么叫；peers：{ fishPing: '二姐', sanmeiPing: '三妹' } 新加的那格怎么叫（2026-12-16）。
 */
export function urgeLine(urges, { owner = '老大', sister = '姐姐', peers = {} } = {}) {
  const parts = [...new Set(urges)].map((b) => URGE_TEXT[b]?.(owner, sister, peers || {})).filter(Boolean);

  return parts.length > 0 ? `这会儿心里：${parts.join('；')}。` : '';
}

/** 激素开着、config 没关激素叫醒。 */
export function hormoneWakeOn(cfg, hormoneEnabled = true) {
  return hormoneEnabled && cfg?.hormoneWake?.enabled !== false;
}

/**
 * 姐姐：路过群的概率按激素「想去群里看看」——这一分钟的 groupChat 概率换成「半小时里会想去」的概率，夹在 0.05～0.9。
 * 激素读不到返回 null（调用方照旧）。
 */
export function lurkChanceFromHormone(line, { windowMin = 30 } = {}) {
  const p = Number(line?.p?.groupChat);

  if (!Number.isFinite(p)) return null;

  return Math.min(0.9, Math.max(0.05, 1 - (1 - Math.min(1, Math.max(0, p))) ** windowMin));
}
