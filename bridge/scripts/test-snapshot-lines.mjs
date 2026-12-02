// 2026-11-11 唤醒快照一句一行（6.1 写法 B）：排出来的样子、一个不丢、能读回来、开关、两个读快照的程序新旧都认、真数据省多少。
// 只用临时目录和造的消息；「省多少」那组读隔离区 state/social-v2.json 的副本（只读），没有就跳过。跑：node scripts/test-snapshot-lines.mjs
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';
import { parseSnapshotLines, renderSnapshotLines, snapshotFromPrompt, snapshotLinesOn } from '../src/wake-snapshot-lines.js';
import { compactModelMessage } from '../src/qq-model-view.js';
import { extractSessionChat } from '../src/chatlog-backfill.js';
import { extractSessionEpisodes } from '../src/episode-extract.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const hm = (ms) => new Date(ms + 8 * 3600e3).toISOString().slice(11, 16);
const T = Date.parse('2026-11-11T03:03:00Z'); // 北京 11:03

const raw = [
  { seq: 37_522, messageId: '1631546423', sender: 'Valhalla', userId: '10096', text: '还有方言', plain: '还有方言', tail: '还有方言', time: T, isOwner: false, isSelf: false, quoteTargetIsSelf: false, media: [], hasMedia: false, forwardIds: [], hasForward: false, ownerLabel: '' },
  { seq: 37_523, messageId: '-1565732419', sender: '群友672', userId: '10044', text: '[引用 Valhalla：还有方言]正常', plain: '正常', tail: '正常', replyingTo: 'Valhalla（引用的是他的话，不是在找你；除非文字里 @ 了你）', time: T + 11e3, media: [], forwardIds: [] },
  { seq: 37_524, messageId: '777', sender: '老爹', userId: '1000000001', text: '第一行\n第二行', time: T + 20e3, isOwner: true, ownerLabel: '主人' },
  { seq: 37_525, messageId: '778', sender: '霞泽', userId: '42', text: '[图片]', time: T + 30e3, media: [{ kind: 'image', file: 'x.jpg', url: 'https://example.invalid/x', summary: '[动画表情]', subType: '1' }], hasMedia: true },
  { seq: 37_526, messageId: '779', sender: '小鲸鱼', userId: '9', text: '[表情包:小鲸鱼脸红]', time: T + 40e3, isSelf: true, sticker: { id: 'abc_0_0', desc: '小鲸鱼脸红', localNote: '' } },
  { seq: 37_527, messageId: '780', sender: '群友672', userId: '603712736', text: '我是另一个群友672', time: T + 50e3, forwardIds: ['fw1'], hasForward: true, weird: { a: 1 } },
  { seq: 37_528, messageId: '781', sender: 'Zeta', userId: '55', text: '@小鲸鱼 你看', quoteTargetIsSelf: true, time: T + 60e3, poke: { target: 'me' }, kind: 'notice' }
];
const msgs = raw.map((m) => compactModelMessage(m));
const packet = { messages: msgs.slice(0, 6), recent: [msgs[6]], unreadCount: 9, includedUnreadCount: 6, readThroughSeq: 37_527, partial: true, folded: { count: 2, fromSeq: 37_500, toSeq: 37_501, note: '这 2 条你之前看过了，只是还没标已读，这回不重复给。' } };

// ① 样子：一句一行、开头说一次谁是谁、消息号在〔〕里
{
  const text = renderSnapshotLines(packet, { hm });
  const lines = text.split('\n');
  assert.ok(lines[0].startsWith('（一句一行'), '开头说一次怎么读');
  assert.ok(lines.includes('#37522 11:03 Valhalla：还有方言 〔mid <用户ID>〕'), lines.join('\n'));
  assert.ok(/^谁=QQ：.*Valhalla=10096/.test(lines[1]));
  assert.ok(!lines[1].includes('群友672='), '一个名字两个号的不放开头');
  assert.ok(lines.some((l) => l.startsWith('新消息 6/9 条，读到 #37527，还没读完')));
  assert.ok(text.includes('#37523 11:03 群友672：[引用 Valhalla：还有方言]正常 〔mid -1565732419；引用：Valhalla（引用的是他的话，不是在找你；除非文字里 @ 了你）；QQ 10044〕'));
  assert.ok(text.includes('#37524 11:03 老爹：第一行 ↵ 第二行 〔mid 777；老大（主人）〕'), '换行不拆行，老大标记在');
  assert.ok(text.includes('〔mid 778；图 1（[动画表情]）〕'), '本地能取的图只说几张，文件和链接不带');
  assert.ok(text.includes('〔mid 779；你自己说的；表情 id abc_0_0〕'));
  assert.ok(text.includes('合并转发 fw1') && text.includes('其他 {"weird":{"a":1}}'), '认不出的字段原样带上');
  assert.ok(text.includes('刚才的几条（读过了，接上前文）：\n#37528 11:04 Zeta：@小鲸鱼 你看 〔mid 781；引用的是你的话；戳一戳 {"target":"me"}；类型 notice〕'));
  assert.ok(text.includes('折起来的 #37500～#37501'));
  ok('一句一行：消息号、读到哪、没读完、引用、老大、你自己、图、表情、转发、戳一戳、认不出的都在');
}

// ② 读回来：序号、消息号、谁、号、老大、你自己、引用、原文换行
{
  const back = parseSnapshotLines(renderSnapshotLines(packet, { hm }));
  assert.equal(back.messages.length, 6);
  assert.equal(back.recent.length, 1);
  const [a, b, c, , e, f] = back.messages;
  assert.deepEqual([a.seq, a.messageId, a.sender, a.userId, a.text], [37_522, '1631546423', 'Valhalla', '10096', '还有方言']);
  assert.equal(b.userId, '10044');
  assert.equal(f.userId, '603712736', '同名不同号的各认各的');
  assert.ok(b.replyingTo.startsWith('Valhalla'));
  assert.equal(c.isOwner, true);
  assert.equal(c.text, '第一行\n第二行');
  assert.equal(e.isSelf, true);
  assert.equal(back.recent[0].quoteTargetIsSelf, true);
  ok('读回来对得上：序号、消息号、号码、老大、你自己、引用、换行');
}

// ③ 家里那个会话：家里别处的几段也一句一行，读回来按处分开
{
  const fam = { ...packet, partial: false, family: [{ place: '小房子', key: 'group:10034', readThroughSeq: 900, messages: [compactModelMessage({ seq: 900, messageId: '9', sender: '姐姐', userId: '2', text: '我上来了', time: T })] }] };
  const text = renderSnapshotLines(fam, { hm });
  assert.ok(text.includes('【小房子】key=group:10034，读到 #900\n#900 11:03 姐姐：我上来了 〔mid 9〕'));
  const back = parseSnapshotLines(text);
  assert.equal(back.family.length, 1);
  assert.equal(back.family[0].key, 'group:10034');
  assert.equal(back.family[0].messages[0].text, '我上来了');
  assert.equal(back.messages.length, 6, '家里别处的不混进这里的新消息');
  ok('家里别处的几段：标着哪处、key、读到哪');
}

// ④ 开关：不写就关；family 只指家里那个会话；* 全开
{
  const home = 'private:1000000001';
  assert.equal(snapshotLinesOn({}, home, { familyHomeKey: home }), false);
  assert.equal(snapshotLinesOn({ wakeSnapshotLines: { enabled: false, keys: ['*'] } }, home), false);
  assert.equal(snapshotLinesOn({ wakeSnapshotLines: { enabled: true, keys: ['family'] } }, home, { familyHomeKey: home }), true);
  assert.equal(snapshotLinesOn({ wakeSnapshotLines: { enabled: true, keys: ['family'] } }, 'group:1', { familyHomeKey: home }), false);
  assert.equal(snapshotLinesOn({ wakeSnapshotLines: { enabled: true, keys: ['family'] } }, home, { familyHomeKey: '' }), false, '家里没合成一个会话时 family 不指谁');
  assert.equal(snapshotLinesOn({ wakeSnapshotLines: { enabled: true, keys: ['group:1'] } }, 'group:1'), true);
  assert.equal(snapshotLinesOn({ wakeSnapshotLines: { enabled: true, keys: ['*'] } }, 'group:2'), true);
  ok('开关：默认关；family = 家里那个会话；可按 key 或全开');
}

// ⑤ 唤醒正文里截出来：JSON 的照旧、一句一行的也认
{
  const tail = '\n以上消息已提供，无需重复查询；……';
  const j = snapshotFromPrompt(`【当前时间】x\n【本次消息快照】\n${JSON.stringify(packet)}${tail}`);
  assert.equal(j.messages.length, 6);
  const l = snapshotFromPrompt(`【当前时间】x\n【本次消息快照】\n${renderSnapshotLines(packet, { hm })}${tail}`);
  assert.equal(l.messages.length, 6);
  assert.equal(l.recent.length, 1);
  assert.equal(snapshotFromPrompt('没有快照'), null);
  ok('唤醒正文里新旧两种快照都截得出来');
}

// ⑥ 聊天记录回填、瞬间抽取：一句一行的快照读出来跟 JSON 的一样
{
  const OWNER = 'private:1000000001';
  const at = T + 120e3;
  const mk = (snapText) => [
    JSON.stringify({ type: 'session', version: 4 }),
    JSON.stringify({ type: 'user/message', seq: 1, time: at, data: { content: [{ type: 'text', text: `【当前时间】x\n【本次消息快照】\n${snapText}\n以上消息已提供` }] } })
  ];
  const own = { messages: [compactModelMessage({ seq: 1, messageId: '11', sender: '私聊', userId: '1000000001', text: '宝宝我下班啦，今天好想你', isOwner: true, time: T })], recent: [compactModelMessage({ seq: 0, messageId: '10', sender: '小鲸鱼', userId: '9', text: '等你回来', isSelf: true, time: T - 60e3 })] };
  const fromJson = extractSessionChat(mk(JSON.stringify(own)), { sessionKey: OWNER });
  const fromLines = extractSessionChat(mk(renderSnapshotLines(own, { hm })), { sessionKey: OWNER });
  const pick = (r) => ({ inc: r.incoming.map((m) => [m.sender, m.userId, m.isOwner, m.text, m.mid, m.seq]), self: (r.selfSeen || []).map((m) => [m.text, m.mid]) });
  assert.ok(fromJson.incoming.length === 1, JSON.stringify(Object.keys(fromJson)));
  assert.deepEqual(pick(fromLines).inc, pick(fromJson).inc, '对方的话一样');
  assert.deepEqual(pick(fromLines).self, pick(fromJson).self, '「我」说的一样');

  const tmp = fs.mkdtempSync(path.join(os.tmpdir(), 'snaplines-'));

  try {
    const run = (snapText, sid) => {
      const dir = path.join(tmp, 'sessions', sid);
      fs.mkdirSync(dir, { recursive: true });
      const rows = [{ type: 'session', version: 4, id: sid, agentPreset: 'qq-chat-v2' },
        { type: 'user/message', seq: 1, time: at, data: { content: [{ type: 'text', text: `【当前时间】x\n【本次消息快照】\n${snapText}\n以上消息已提供` }] } },
        { type: 'tool/call', seq: 2, time: at + 5e3, data: { turn: 1, step: 1, callId: 'c1', name: 'mcp__snowluma__qq_send_message', arguments: JSON.stringify({ key: OWNER, messages: ['宝宝我也好想你，抱抱'] }) } },
        { type: 'tool/result', seq: 3, time: at + 6e3, data: { turn: 1, step: 1, message: { role: 'tool', toolCallId: 'c1', content: [{ type: 'text', text: '{"ok":true}' }], isError: false } } }];
      fs.writeFileSync(path.join(dir, 'session.v4.jsonl.zstd'), zlib.zstdCompressSync(Buffer.from(`${rows.map((r) => JSON.stringify(r)).join('\n')}\n`)));

      return extractSessionEpisodes(sid, { sessionsDir: path.join(tmp, 'sessions'), ownerQQ: '1000000001', now: at + 3600e3 });
    };

    const ej = run(JSON.stringify(own), 'session-aaaaaaaa-0000-0000-0000-000000000001');
    const el = run(renderSnapshotLines(own, { hm }), 'session-aaaaaaaa-0000-0000-0000-000000000002');
    assert.ok(ej.episodes.length > 0, JSON.stringify(ej));
    assert.deepEqual(el.episodes.map((e) => e.them), ej.episodes.map((e) => e.them), '瞬间里「对方说的」一样');
  } finally { fs.rmSync(tmp, { recursive: true, force: true }); }

  ok('聊天记录回填、瞬间抽取：一句一行的快照读出来跟 JSON 的一样');
}

// ⑦ 真数据省多少（隔离区 social-v2.json 副本，只读）：每个会话最近 30 条
{
  const file = path.join(ROOT, 'state', 'social-v2.json');

  if (fs.existsSync(file)) {
    const s = JSON.parse(fs.readFileSync(file, 'utf8'));
    const convs = s.conversations || s;
    let before = 0, after = 0, n = 0;

    for (const c of Object.values(convs)) {
      const list = [...(c.recentMessages || [])].slice(-30).map((m) => compactModelMessage(m));

      if (list.length < 5) continue;

      const p = { messages: list, recent: [], unreadCount: list.length, includedUnreadCount: list.length, readThroughSeq: list.at(-1).seq, partial: false };
      before += JSON.stringify(p).length;
      after += renderSnapshotLines(p).length;
      n += 1;

      const back = parseSnapshotLines(renderSnapshotLines(p));
      assert.deepEqual(back.messages.map((m) => [m.seq, m.messageId ?? undefined]), list.map((m) => [m.seq, m.messageId ?? undefined]), '真消息读回来序号、消息号一个不错');
    }

    if (n) {
      assert.ok(after < before * 0.6, `真数据：${before} → ${after} 字`);
      ok(`真数据 ${n} 个会话：${before} → ${after} 字（少 ${Math.round(100 - (after / before) * 100)}%），序号消息号全对得上`);
    } else ok('真数据：没有够长的会话，跳过');
  } else ok('真数据：隔离区没有 social-v2.json，跳过');
}

// ⑧ 桥接接上了：开关开着走一句一行，关着照旧 JSON
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  assert.ok(src.includes("import { renderSnapshotLines, snapshotLinesOn } from './wake-snapshot-lines.js';\n"));
  assert.ok(/const snapLines = wakeSnapshot && snapshotLinesOn\(cfg, spKeyV2\(key\)/.test(src));
  assert.ok(src.includes('【本次消息快照】\\n${renderSnapshotLines(wakeSnapshot)}'));
  assert.ok(src.includes('} else if (wakeSnapshot) {\n        promptText += `\\n\\n【本次消息快照】\\n${JSON.stringify(wakeSnapshot)}'), '没开照旧 JSON');
  ok('桥接：开关开着一句一行，没开照旧 JSON');
}

// 2026-11-11 每句标方向：toWhom 进〔对象：…〕，读回来还原
{
  const snap = { key: 'group:1', unreadCount: 1, messages: [{ seq: 5, messageId: '77', sender: '老爹', text: '@姐姐 小克还看不到吗', toWhom: '在跟姐姐说', time: Date.UTC(2026, 10, 11, 3, 0), media: [] }] };
  const out = renderSnapshotLines(snap);
  assert.ok(out.includes('对象：在跟姐姐说'), out);
  assert.ok(!out.includes('其他'), '不落进「其他」');
  const back = parseSnapshotLines(out);
  assert.equal(back.messages[0].toWhom, '在跟姐姐说');
  ok('每句标方向：〔对象：…〕写进去、读回来');
}

console.log(`\n${passed} 组全过`);
