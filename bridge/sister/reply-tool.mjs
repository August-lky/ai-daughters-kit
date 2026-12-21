// 2026-12-17 晚 大姐的回话工具 reply（老大选的「换成回话工具」）。12-18 起不再登记（工具参数一样出错字，改回正文 <回话> 块），这里只剩 sister.mjs 兜底认旧会话里的 reply 用的名字和合并。
//
// 早上的分栏用的是 claude -p --json-schema：Claude Code 让模型按格式硬生成（受约束的解码），长会话里中文会按字节拼错——
// 皎→皅、咬→咆、钟→铟、晒→敂、墩→墮、炖→烖、炒→烒（两个字的编码只差最后一两个字节）。当天 03:26 起她自己认了二十来个错字，
// 全在分栏那一路；同一天她调别的工具写的中文（109 次、3240 个汉字）一个错字都没有，改之前也从没有过。
// 所以改成一个普通的 MCP 工具：栏目不变（replies / to_others / note / mood / 下次醒 / 去睡 / 陪看），她最后调一次 reply 交回话；
// 工具服务不做事，只回一句「交了」；sister.mjs 从事件流里把参数捡出来，跟早上一样交给 structuredToRaw → routeReply。
// 工具带 _meta「anthropic/alwaysLoad」：她的 MCP 工具平时按需加载（要先 ToolSearch），这个一直挂在手边。
// 这里只放栏目说明和合并，sister.mjs（读）和 qq-mcp.mjs（登记工具）共用一份。

export const REPLY_TOOL_NAME = 'reply';
export const REPLY_TOOL = `mcp__sister-qq__${REPLY_TOOL_NAME}`;

export const REPLY_TOOL_DESC = '交这一轮的回话：每一轮最后调一次。只有 replies 和 to_others 会发出去，note 是给你自己记的，不会发出去。'
  + '交完这一轮就说完了，后面不用再写字（写了也不会发）。';

export const REPLY_FIELD_DESC = Object.freeze({
  replies: '发给找你的这一处的话，一条就是 QQ 上一条消息（对同一处最多 3 条）。不想回就给空的 []。自己醒、没人找你的时候这一栏发不出去，用 to_others。',
  to_others: '想跟别处说的话：to 写 小鲸鱼、三妹、老大，或者 群「群名」；发说说写 说说，评她最新那条说说写 评论',
  to: '小鲸鱼、三妹、老大，或者 群「群名」；说说、评论',
  text: '要说的话',
  note: '给自己记的：刚做了什么、为什么不接话、接下来打算干嘛。只有你自己看得到，不会发出去。',
  mood: '想调心情就写「……，因为……」，不写也行',
  next_wake_min: '下次醒（几分钟后），不写就不约',
  sleep: '去睡：自然醒、一个钟点或几小时；不睡就别写',
  cowatch_every_min: '陪看间隔（分钟）',
  cowatch_pause_min: '先不跟着看（分钟）'
});

/** 工具的参数（zod 由调用方给，免得这里多一份依赖）。数字也认字符串，免得她写成 "20" 就报错。 */
export function replyShape(z) {
  const num = z.union([z.number(), z.string()]).optional();
  const d = REPLY_FIELD_DESC;

  return {
    replies: z.array(z.string()).describe(d.replies),
    to_others: z.array(z.object({ to: z.string().describe(d.to), text: z.string().describe(d.text) })).optional().describe(d.to_others),
    note: z.string().optional().describe(d.note),
    mood: z.string().optional().describe(d.mood),
    next_wake_min: num.describe(d.next_wake_min),
    sleep: z.string().optional().describe(d.sleep),
    cowatch_every_min: num.describe(d.cowatch_every_min),
    cowatch_pause_min: num.describe(d.cowatch_pause_min)
  };
}

const arr = (v) => (Array.isArray(v) ? v : []);

/** 一轮里调了不止一次：要发的话接起来，note 接起来，别的以后一次为准。 */
export function mergeReply(prev, next) {
  if (!next || typeof next !== 'object') return prev;
  if (!prev) return { ...next };

  const notes = [prev.note, next.note].map((x) => String(x ?? '').trim()).filter(Boolean);

  return {
    ...prev,
    ...Object.fromEntries(Object.entries(next).filter(([, v]) => v !== undefined && v !== null && v !== '')),
    replies: [...arr(prev.replies), ...arr(next.replies)],
    to_others: [...arr(prev.to_others), ...arr(next.to_others)],
    ...(notes.length > 0 ? { note: notes.join(' / ') } : {})
  };
}
