// 2026-11-05 姐姐会话瘦身 + 候着的进程按下一轮最可能的力度起。全离线：只测纯函数和 sister.mjs 里的接线。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { sectionDelta, predictWarmEffort, GROUP_IMPRESSIONS_RE, IMPRESSIONS_TAIL } from '../sister/sister.mjs';
import { createImpressions } from '../src/impressions.js';
import os from 'node:os';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log(`✅ ${name}`); };
const T = '【当下 · 之后变了的】（整份上面给过）';
const head = '【当下】（你心里记着的「现在是什么情况」）\n';

// ── 当下：第一次整份，没变不带，变了只给改了的几行 ──
{
  const now = 1_000_000_000;
  const v1 = `${head}· 妹妹醒着，在露台（18:19；f394）\n· 你醒着，在灯室（17:50；f390）\n· 答应七点前泡茶（18:39；f396）\n\n`;
  const a = sectionDelta(null, v1, { now, title: T });
  assert.equal(a.text, v1, '第一次整份');
  assert.deepEqual(a.next, { text: v1, at: now });
  const b = sectionDelta(a.next, v1, { now: now + 60e3, title: T });
  assert.equal(b.text, '', '没变不带');
  assert.equal(b.next, a.next);
  const v2 = v1.replace('· 妹妹醒着，在露台（18:19；f394）', '· 妹妹睡着了，在卧室（18:50；f398）');
  const c = sectionDelta(b.next, v2, { now: now + 120e3, title: T });
  assert.equal(c.text, `${T}\n· 妹妹睡着了，在卧室（18:50；f398）\n· 不再是这样了：妹妹醒着，在露台（18:19；f394）\n\n`, '只给变了的那条 + 不再是的那条');
  assert.equal(c.next.at, now, '只给了变了的：整份的时间不动');
  assert.equal(c.next.text, v2);
  assert.equal(sectionDelta(c.next, v2, { now: now + 12 * 3600e3, title: T }).text, v2, '隔 12 小时整份再给');
  const v3 = `${head}· 全换了一条（19:00；f400）\n\n`;
  assert.equal(sectionDelta(c.next, v3, { now: now + 180e3, title: T }).text, v3, '改了超过六成就整份给');
  assert.deepEqual(sectionDelta(c.next, '', { now, title: T }), { text: '', next: c.next }, '没有当下：不带，记的不动');
  ok('当下：第一次整份、没变不带、变了只给改的几行、12 小时 / 改得多整份');
}

// ── 候着的力度：近 10 分钟有人找她的回合里最多的那种 ──
{
  const now = 10_000_000;
  const turn = (minAgo, eff, peer = 'group:1') => ({ at: now - minAgo * 60e3, eff, peer });
  assert.equal(predictWarmEffort([], { now, fallback: 'medium' }), 'medium', '没记录用原来的');
  assert.equal(predictWarmEffort([turn(5, 'high', 'fish'), turn(4, 'low'), turn(3, 'low'), turn(2, 'low'), turn(1, 'high', 'fish')], { now }), 'low', '多的那种');
  assert.equal(predictWarmEffort([turn(5, 'low'), turn(1, 'high', 'fish')], { now }), 'high', '一样多取近的');
  assert.equal(predictWarmEffort([turn(30, 'high', 'fish'), turn(25, 'high', 'fish')], { now, fallback: 'low' }), 'low', '十分钟以前的不算');
  assert.equal(predictWarmEffort([turn(2, 'high', ''), turn(1, 'high', '')], { now, fallback: 'low' }), 'low', '自己醒的回合不算「有人找她」');
  assert.equal(predictWarmEffort([turn(1, 'low')], { now, selfChain: true, selfEffort: 'high' }), 'high', '自己醒正连着几轮：按自己醒的力度起');
  ok('候着的力度：近 10 分钟有人找她里最多的、一样多取近的、连着自己醒按 high');
}

// ── 群里那几行印象：认得出 groupImpressions 拼的那段 ──
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'sister-slim-'));
  const im = createImpressions(path.join(dir, 'imp.json'));
  im.update('12345', { delta: 2, note: '人挺好', name: '阿明' });
  const b = im.block(['12345'], { nameOf: () => '阿明' });
  assert.ok(b, '有印象');
  const prompt = `[北京时间 19:00，群「小房子」有人叫你]\n最近群里：\n- 阿明：在吗\n${b}${IMPRESSIONS_TAIL}`;
  const hit = GROUP_IMPRESSIONS_RE.exec(prompt);
  assert.ok(hit, '认得出');
  assert.equal(prompt.replace(hit[0], ''), '[北京时间 19:00，群「小房子」有人叫你]\n最近群里：\n- 阿明：在吗', '拿掉以后群里的话一字不少');
  assert.equal(GROUP_IMPRESSIONS_RE.exec('[你对他的印象]\n- 小鲸鱼：很亲'), null, '私聊那句「你对他的印象」不动');
  fs.rmSync(dir, { recursive: true, force: true });
  ok('印象：认得出群里那段，拿掉时别的字不动');
}

// ── sister.mjs 接线 ──
{
  const src = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  assert.match(src, /sectionDelta\(prevNow, nt, \{ title: '【当下 · 之后变了的】（整份上面给过）' \}\)/);
  assert.match(src, /st\.nowShown\.sid === \(st\.sessions\.main \|\| ''\)/, '记的是哪个会话给过的');
  assert.match(src, /if \(nowPending\) st\.nowShown = \{ \.\.\.nowPending, sid: r\.sessionId \}/, '跑成了才记');
  assert.match(src, /st\.nowShown = null; st\.nowShownText = null;/, '换会话清掉');
  assert.match(src, /moodLine = sectionOnce\('mood', moodLine\) \+ moodHint;/, '心情没变不重发，许可那句照旧');
  assert.match(src, /sectionOnce\(`imp:\$\{defaultPeer\}`, impHit\[0\]\)/, '印象按群分开记');
  // 2026-12-02 跟上 11-26 「想起经历过的」expRecallBlock 接在 recallBlock 后面
  assert.match(src, /\+ recallBlock(?: \+ expRecallBlock)? \+ promptBody, images/);
  assert.match(src, /for \(const v of Object\.values\(sectionsShown\)\) v\.sid = r\.sessionId \|\| v\.sid;/, '新会话第一轮记真的会话号');
  assert.match(src, /startClaude\(predictWarmEffort\(recentTurns, \{ fallback: lastReplyEffort, selfChain: !!st\.selfChain/);
  assert.match(src, /recentTurns\.push\(\{ at: Date\.now\(\), eff, peer: defaultPeer \|\| '' \}\)/);
  const sys = src.slice(src.indexOf('function buildSystemFile()'), src.indexOf('function buildSystemFile()') + 1200);
  assert.doesNotMatch(sys, /whatIHave|renderNow|mood\.line/, '系统设定里没带会常变的段落');
  ok('sister.mjs：当下按会话记、跑成才记，心情 / 印象没变不带，候着的按预测力度起');
}

console.log(`\n全部通过：${passed} 项`);
