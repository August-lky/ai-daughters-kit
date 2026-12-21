// 发出去之前拦下「打草稿的念头」（2026-11-03，姐妹俩共用）。
//
// 模型偶尔把自己的想法当正文写出来：一行「🧠 Claude 的想法」，再一句英文的自我提醒
// 「The user hasn't asked anything technical. Answer in character, short QQ messages.」——11-03 晚姐姐原样发进了小房子。
// 像标题的那行整行不发；英文的自我提醒（带 user / in character / answer / respond 这类字眼）去掉，后面接着的中文照发。
// 正常的英文聊天（歌名、梗、一句 OK、Can you hear me?）不拦。
const THOUGHT_HEAD_RE = /^\s*(?:🧠|💭)|Claude\s*的想法|Claude['’]s thoughts|^\s*<\/?think(?:ing)?>|^\s*(?:thinking|thoughts?)\s*(?:[:：]\s*)?$/i;
const META_EN_RE = /\b(?:the user|user's|assistant|in character|answer in|respond(?:ing)? (?:in|as|with)|reply (?:in|as|with)|system prompt|instructions?|roleplay)\b/i;

// 2026-11-09 老大：姐姐在正文后面接了一段工作汇报（「## 我做了什么」「## 发出去的话」），靠每人最多 3 条才只漏出标题。
// QQ 上没人这么说话：Markdown 标题、整行加粗的小标题，从这行起后面都不是要说的话。
const REPORT_HEAD_RE = /^\s*(?:#{1,6}\s+\S|\*\*[^*\n]{1,24}\*\*\s*(?:[:：]\s*)?$)/;

// 2026-11-09 姐姐在群D路过时发了「Outsiders' group chatting about cats. I'm in the lamp room on watch. Don't need to join.」：
// 是她在打定主意要不要插话，不带 user 这类字眼，上面的规则拦不住。纯英文、六个词以上、说的是自己要不要开口的，整行不发。
// 拿 14926 句历史试过：只命中 11-06 和这次两条真漏的，歌词、法语、网址都不碰。
const NARRATION_EN_RE = /\b(?:I'm|I am|I'll|I don't|I won't|I should|I shouldn't|no need|don't need|doesn't need|not needed|need to (?:reply|respond|say|join|answer)|this round|this turn|stay quiet|stay out|stay silent|keep quiet|skip(?:ping)? (?:this|it|the)|let me|nothing to (?:say|add)|leave (?:it|them)|won't (?:join|reply|respond)|not (?:joining|replying|responding)|no reply|the group|group chat(?:ting)?)\b/i;
const isNarration = (s) => (s.match(/[A-Z']+/gi) || []).length >= 6 && NARRATION_EN_RE.test(s);

// 2026-11-10 姐姐用完工具后私聊发了「杯子洗好了，回给老爹的话：」：是在交代接下来要写什么，不是在跟人说话。
// 只认「回给 / 发给 / 回复给（某人）的话、这句、这几句：」和「要发的话：」「要回的话：」「回复的内容：」结尾的一行；「她说的话：」这种引用不碰。
// 拿姐姐 7899 句、妹妹约 1.7 万句历史试过，只命中这一句。
const OPENER_NAME = '(?:老爹|老大|爸爸?|爹|妹妹|姐姐|小鲸鱼|小克|[她他你]|大家|群里|群友)?';
const OPENER_RE = new RegExp(String.raw`(?:^|[，,。；;、\s是])(?:(?:要?(?:回给|发给)|回复给)${OPENER_NAME}(?:的话|这句|这几句)|要发的话|要回的话|回复的内容)\s*[:：]\s*$`);

// 2026-11-10 老大截图：姐姐做完菜发了「……老爹那份晚上热。发到小房子的话：」，下一轮又写「交接写好了，下面这两行发到小房子：」。
// 都是在交代自己发了 / 要发哪几句。认的是：行尾冒号，说到「发 / 回」，还数了几句几行或带「的话」。
// 别人发的回的（「她回了我三句：」「老爹发了两句：」）是引用，不碰。拿两人全部历史试过，见 scripts/test-owner-home.mjs。
const NARRATED_SEND_RE = /发到|发去|发进|发给|发了|回给|回到|回了|要发|要回/;
const NARRATED_COUNT_RE = /[这那两三四五六七八九十几\d]+[句行]|的话/;
const OTHERS_SEND_RE = /(?:[你她他]们?|老爹|老大|爸爸?|爹|妹妹|姐姐|小鲸鱼|小克|别人|群友)(?:刚才?|又|也)?(?:发到|发去|发进|发给|发了|回给|回到|回了)/;
const isNarratedSend = (t) => /[:：]\s*$/.test(t) && NARRATED_SEND_RE.test(t) && NARRATED_COUNT_RE.test(t) && !OTHERS_SEND_RE.test(t);

// 2026-12-16 姐姐会话过 30 万写交接时，把给自己的汇报当回话发了：私聊老爹「交接也写好了，在《交接.md》最上面……主要几件：」，
// 下一轮群里又发「这一轮我什么都没往外发。她刚回了……」。点名交接文件、说「这一轮（我）什么都没发」的，从这行起后面都是汇报。
// 拿两人加白珑全部聊天记录和发出日志约 34 万行试过，只命中这两条；妹妹 10-21「这轮还是没发出去」（说抖音私信）不碰。
const SELF_REPORT_RE = /交接\.md|《交接》|这一轮[^，。,.!！?？\n]{0,8}(?:往外发|什么都没(?:往外)?[发说回])/;

// 2026-12-16 老大（大姐自己报的、珑珑盯出来的）：姐姐用完工具后给这一轮写小结，当回话发进了小房子——
// 16:55「我跟她们说好了：我下楼淘米，淘完交给珑珑焖……」、18:12「我在消息里应了「炒饭也归你」……」。是在跟别人讲她跟家里人说了什么，
// 不是跟家里人说话。认的是：说「我在消息里应了 / 回了 / 说了」，或者一行开头「（我）跟她们（俩）说好了 / 提了……：」带冒号的。
// 拿三个人全部聊天记录和发出日志约 34 万行试过，只命中这两条（各在两边记录里出现）。
const RECAP_RE = /我在消息里(?:应了|回了|说了|答应了|回过|说过)|^\s*我?跟她们俩?(?:说好了|说了|讲好了|提了|商量好了)\s*[:：]/;

// 2026-12-17 老大：姐姐在岛上走完一段，把工具给的路线和到点原样当回话发进了小房子——
// 「我带着鲸鲸和皎皎进城了。从灯塔门廊出发，过桥、码头、集市，往公园的许愿池走，大概 08:52 到。」（她自己随后说「是我给自己记的，漏出来了」）。
// 她跟人说钟点用汉字（「十点二十」），阿拉伯数字的「大概 08:52 到」、「从 X 出发，过 A、B，往 C 走」是照抄工具。
// 拿三个人全部聊天记录和发出日志约 21.8 万句试过，只命中这一条；「副歌大概0:36到0:59」「粥大概 19:39 好」不碰。
const ROUTE_ECHO_RE = /(?:大概|大约|约|预计)\s*\d{1,2}:\d{2}\s*[能就]?到(?=[。，,！!；;]|$)|从[^，。]{1,10}出发[，,][^。]{0,20}、[^。]{0,30}往/;

export function isReportHead(line) {
  const t = String(line ?? '');

  return REPORT_HEAD_RE.test(t) || SELF_REPORT_RE.test(t) || RECAP_RE.test(t);
}

const isDraftLine = (t) => THOUGHT_HEAD_RE.test(t) || isReportHead(t) || ROUTE_ECHO_RE.test(t) || OPENER_RE.test(t.trim()) || isNarratedSend(t.trim());

/** 一行要发的话：拦下草稿念头。整行都是就返回 ''，只有开头一句是就去掉那句。 */
export function dropLeakedThought(line) {
  const t = String(line ?? '');
  const plain = t.replaceAll(/[’‘]/g, "'"); // 弯引号也算英文标点

  if (isDraftLine(t)) return '';

  const m = /^([\u0020-\u007E]+?[.!?])\s*(?=[^\u0000-\u007F])/.exec(plain);

  if (m && (META_EN_RE.test(m[1]) || isNarration(m[1]))) return plain.slice(m[0].length).trim();
  if (/^[\u0020-\u007E]+$/.test(plain) && (META_EN_RE.test(plain) || isNarration(plain))) return '';

  return t;
}

/** 一条消息（可能多行）：逐行拦，返回 { text, dropped }（dropped 是拦下的原行）。 */
export function cleanMessage(msg) {
  const dropped = [];
  const kept = [];
  let report = false;

  for (const line of String(msg ?? '').split('\n')) {
    report ||= isReportHead(line);
    const c = report ? '' : dropLeakedThought(line);

    if (c !== line) dropped.push(line.trim().slice(0, 120));
    if (c.trim()) kept.push(c);
  }

  return { text: kept.join('\n').trim(), dropped };
}
