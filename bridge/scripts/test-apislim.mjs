// 2026-11-05 七之七 API 瘦身：qq_mark_read 一行、发消息顺手标已读、姐姐假警报比单回合、超 9 万两回合之间换、
// 想起 / 记忆插件按会话去重、妹妹唤醒几段变了才发、换会话线 25 万。只读源码和 state 里的旧数据，不碰活的进程。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { markReadLine, serializeModelData, wakeConfigBrief, createSendReadHint, SEND_READ_HINT } from '../src/qq-model-view.js';
import { estimateCostUsd, freshRecall, hardRotateTokensOf } from '../sister/sister.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const read = (p) => fs.readFileSync(path.join(ROOT, p), 'utf8');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`ok  ${m}`); };

// ── 1. qq_mark_read 一行 ──
{
  const wc = { mode: 'diving', infinite: true, sleepUntil: null, triggers: { atMention: true, nameMention: true, speakerIds: [], keywords: ['a', 'b'], question: true, poke: true, pokeOthers: false, anyMessage: false, probability: 0.005 }, batchWindowMs: 8000, wakeCount: 73, confirmedAt: 1, confirmedBy: 'mark_read' };
  const resp = { ok: true, key: 'group:1', markedCount: 3, unreadCount: 1, readThroughSeq: 120, wakeGuaranteed: true, wakeSafety: { hard: true, timed: false, soft: true, guaranteed: true, stale: false }, wakeConfig: wc, hint: '刚还有人在说话。' };
  const line = markReadLine(resp);
  assert.ok(!line.includes('\n'), '一行');
  assert.match(line, /^已读 3 条（到 #120），还剩 1 条未读。下次怎么醒：潜水、不定时；@ \/ 叫名字 \/ 提问 \/ 拍你 \/ 关键词 2 个 \/ 概率 0.5%。 刚还有人在说话。$/);
  assert.equal(wakeConfigBrief({ mode: 'active', infinite: false, sleepUntil: new Date(Date.now() + 30 * 60e3).toISOString(), triggers: { anyMessage: true } }), '活跃、还有约 30 分钟到点；任意消息');
  assert.match(markReadLine({ ...resp, wakeGuaranteed: false, hint: undefined }), /⚠ 现在没有能叫醒你的条件。$/);
  assert.equal(markReadLine({ ok: false, error: 'x' }), serializeModelData({ ok: false, error: 'x' }), '出错照原样');
  // 拿 state 里真的唤醒设置量一下
  let before = 0, after = 0, n = 0;
  try {
    const s = JSON.parse(read('state/social-v2.json'));
    for (const st of Object.values(s.conversations || {})) {
      if (!st?.wakeConfig) continue;
      const r = { ...resp, hint: undefined, wakeConfig: st.wakeConfig };
      before += serializeModelData(r).length; after += markReadLine(r).length; n += 1;
    }
  } catch { /* 没有 state 就只跑上面的 */ }
  ok(`qq_mark_read 返回压成一行${n ? `（${n} 个会话的真设置：平均 ${Math.round(before / n)} 字 → ${Math.round(after / n)} 字）` : ''}`);
}

// ── 2. 发消息顺手标已读（妹妹工具进程）──
{
  const src = read('src/mcp-snowluma-safe.js');
  assert.match(src, /import \{ serializeModelData, markReadLine, createSendReadHint \} from '\.\/qq-model-view\.js';/);
  assert.match(src, /'\/api\/socialV2\/mark-read', \{ method: 'POST', body: JSON\.stringify\(\{ key, throughSeq \}\)[^\n]*\n\s+return \{ content: \[\{ type: 'text', text: markReadLine\(data\) \+ sendReadHint\.onMark\(key\) \}\] \};/);
  const tool = (name) => src.slice(src.indexOf(`'${name}',`), src.indexOf(`'${name}',`) + 9000);
  const send = tool('qq_send_message'), sticker = tool('qq_send_sticker');
  for (const [s, api] of [[send, 'send-message'], [sticker, 'send-sticker']]) {
    assert.match(s, /markReadThroughSeq: z\.number\(\)\.int\(\)\.nonnegative\(\)[^\n]*\.optional\(\)\.describe\(MARK_ON_SEND_DESC\)/);
    assert.ok(s.indexOf(`'/api/socialV2/${api}'`) < s.indexOf('await markAfterSend(key, token, markReadThroughSeq, data)'), '先发再标');
  }
  const after = src.slice(src.indexOf('async function markAfterSend('), src.indexOf("  'qq_mark_read',"));
  assert.match(after, /if \(data\?\.ok === false\) return '';/, '没发成不标');
  assert.match(after, /'\/api\/socialV2\/mark-read'[\s\S]{0,120}throughSeq/);
  assert.match(after, /catch \(error\) \{ return `\\n（顺手标已读没成/, '标不上不影响已发的');
  const h = createSendReadHint({ windowMs: 30000, quietMs: 1800000 });
  assert.equal(h.onMark('a', 1000), '', '没发过不提');
  h.sent('a', 1000);
  assert.equal(h.onMark('a', 5000), SEND_READ_HINT, '发完马上单独标：提一句');
  h.sent('a', 6000);
  assert.equal(h.onMark('a', 7000), '', '半小时内不重复提');
  h.sent('b', 1000);
  assert.equal(h.onMark('b', 40000), '', '隔太久（等过消息）不算');
  h.sent('a', 1802000);
  assert.equal(h.onMark('a', 1810000), SEND_READ_HINT, '半小时后可以再提');
  assert.match(read('workspace/工具集.md'), /qq_send_message 或 qq_send_sticker 里顺手填 markReadThroughSeq/);
  const yml = path.join(os.homedir(), '.dsh', 'plugins', 'qq-agent-presets', 'presets', 'qq-chat-v2.patch.yml');
  if (fs.existsSync(yml)) assert.match(fs.readFileSync(yml, 'utf8'), /qq_send_sticker 时直接填 markReadThroughSeq/, '提示词写明');
  ok('发消息、发表情可选 markReadThroughSeq：发成了才标，标不上不影响已发的；发完马上单独标时提一句，半小时最多一次');
}

// ── 3. 姐姐假警报：比这一回合的 ──
{
  const src = read('sister/sister.mjs');
  assert.match(src, /costUsd: x\.total_cost_usd, turnUsd: runningUsd\(\),/);
  assert.match(src, /const turnUsd = Number\(r\.turnUsd \?\? r\.costUsd\);\n\s+if \(Number\(cfg\.costGuard\?\.maxUsdPerTurn \?\? 1\.5\) > 0 && turnUsd > /);
  let oldN = 0, newN = 0, turns = 0;
  try {
    const rows = read('sister/state/usage.jsonl').trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
      .filter((x) => Date.parse(x.t) > Date.now() - 48 * 3600e3);
    turns = rows.length;
    oldN = rows.filter((x) => Number(x.costUsd) > 1.5).length;
    newN = rows.filter((x) => estimateCostUsd(x.usage) > 1.5).length;
  } catch { /* 没有用量记录 */ }
  ok(`假警报：最近 48 小时 ${turns} 回合，旧算法报 ${oldN} 次，按单回合算报 ${newN} 次`);
}

// ── 4. 姐姐超 9 万在两回合之间换 ──
{
  assert.equal(hardRotateTokensOf({}), 90000);
  assert.equal(hardRotateTokensOf({ rotateHardAtTokens: 120000 }), 120000);
  assert.equal(hardRotateTokensOf({ rotateHardAtTokens: 0 }), 0);
  const src = read('sister/sister.mjs');
  const w = src.slice(src.indexOf('  async function wake(prompt,'), src.indexOf('  async function wake(prompt,') + 2500);
  assert.match(w, /if \(hardAt > 0 && st\.rotatePending && st\.rotatePrepShownAt && !st\.carryNext && st\.sessions\.main && Number\(st\.lastCtxTokens\) >= hardAt\) \{[\s\S]{0,200}st\.carryNext = rotateSession\('size'\);/);
  assert.ok(w.indexOf('rotateSession(\'size\')') < w.indexOf('const carry = st.carryNext') || !w.includes('const carry = st.carryNext'), '换在这一回合用 carry 之前');
  assert.ok(src.indexOf('const carry = st.carryNext') > src.indexOf("st.carryNext = rotateSession('size');\n      st.lastCtxTokens = 0;"), 'carry 在换之后读');
  assert.match(src, /function checkSessionTokens\(ctxTokens\) \{\n\s+st\.lastCtxTokens = Number\(ctxTokens\) \|\| 0;/);
  assert.match(src, /'--tools', '[^']*,ToolSearch', '--allowedTools'/, '姐姐的工具按需加载（2026-11-09）');
  let over = 0, all = 0;
  try {
    const rows = read('sister/state/usage.jsonl').trim().split('\n').map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter(Boolean)
      .filter((x) => Date.parse(x.t) > Date.now() - 48 * 3600e3 && x.ctxTokens);
    all = rows.length; over = rows.filter((x) => x.ctxTokens > 90000).length;
  } catch { /* 没有 */ }
  ok(`超 9 万：说过「要换了」之后下一回合开头就换${all ? `（最近 48 小时 ${over}/${all} 回合超过 9 万）` : ''}`);
}

// ── 5. 想起按会话去重（姐姐）──
{
  const shown = { sid: null, at: new Map() };
  const r = { lines: ['a', 'b'] };
  assert.deepEqual(freshRecall(r, shown, 's1', 1000).lines, ['a', 'b']);
  assert.equal(freshRecall(r, shown, 's1', 2000), null, '同会话 3 小时内全给过 → 不给');
  assert.deepEqual(freshRecall({ lines: ['b', 'c'] }, shown, 's1', 3000).lines, ['c']);
  assert.deepEqual(freshRecall(r, shown, 's1', 1000 + 3 * 3600e3).lines, ['a', 'b'], '过了 3 小时再给');
  assert.deepEqual(freshRecall(r, shown, 's2', 5000).lines, ['a', 'b'], '换会话清空');
  assert.equal(freshRecall(null, shown, 's2'), null);
  ok('姐姐的想起：同一会话 3 小时内给过的不再给，换会话清空');
}

// ── 6. 记忆插件按会话去重（妹妹，DSH 插件）──
{
  const f = path.join(os.homedir(), '.dsh', 'profiles', 'tauri', 'node_modules', 'dsh-fish-memory', 'lib', 'index.js');
  if (!fs.existsSync(f)) console.log('跳过 记忆插件：本机没有');
  else {
    const src = fs.readFileSync(f, 'utf8');
    assert.match(src, /会话已注入: new Map\(\)/);
    assert.match(src, /dedupeSelected\(selected, 会话去重表\(now\)\)/);
    const reset = src.slice(src.indexOf('if (原文 !== 线索.原文) {'), src.indexOf('if (原文 !== 线索.原文) {') + 400);
    assert.doesNotMatch(reset, /会话已注入 = /, '新回合不清会话级的表');
    // 拿最近 24 小时的召回记录重放一遍
    const { dedupeSelected } = await import(new URL('file:///' + path.join(path.dirname(f), 'recall-query.js').replace(/\\/g, '/')).href);
    const dir = path.join(os.homedir(), '.dsh', 'fish-memory');
    let tot = 0, fresh = 0, chars = 0, freshChars = 0;
    for (const name of fs.readdirSync(dir).filter((n) => n.endsWith('.json'))) {
      let d; try { d = JSON.parse(fs.readFileSync(path.join(dir, name), 'utf8')); } catch { continue; }
      const byId = new Map((d.memories || []).map((m) => [String(m.id), m]));
      const seen = new Map();
      for (const t of (d.traces || []).filter((x) => x.at > Date.now() - 24 * 3600e3).sort((a, b) => a.at - b.at)) {
        const table = { has: (id) => seen.has(id) && t.at - seen.get(id) < 3 * 3600e3, add: (id) => seen.set(id, t.at) };
        const rows = (t.picked || []).map((id) => ({ m: { id } }));
        const { fresh: kept } = dedupeSelected(rows, table);
        for (const r of rows) { tot += 1; chars += String(byId.get(String(r.m.id))?.text || '').length; }
        for (const r of kept) { fresh += 1; freshChars += String(byId.get(String(r.m.id))?.text || '').length; }
      }
    }
    ok(`记忆插件：会话级去重（3 小时）${tot ? `；最近 24 小时 ${tot} 条 → ${fresh} 条，正文约 ${chars} 字 → ${freshChars} 字` : ''}`);
  }
}

// ── 7. 妹妹唤醒：几段变了才发 + 25 万 ──
{
  const src = read('src/bridge.js');
  const b = src.slice(src.indexOf('  function buildWakePromptV2(key, reason) {'), src.indexOf('  function buildWakeReminderPromptV2(key) {'));
  assert.match(b, /const roleLine = freshOnlyV2\(key, 'role', /);
  assert.match(b, /const tokenLine = freshOnlyV2\(key, 'token', `【会话令牌】/);
  assert.match(b, /const elsewhereLine = elsewhereRaw \? freshOnlyV2\(key, 'elsewhere', elsewhereRaw\) : \(freshOnlyV2\(key, 'elsewhere', '-'\), ''\);/);
  assert.match(b, /【回复检查】\$\{key\}\\n原因：你刚刚发送过消息，现在回来检查是否有人回复。\\n\$\{freshOnlyV2\(key, 'replyCheckHint', `已有回复时/);
  assert.match(b, /原因：\$\{reason\}\\n\$\{freshOnlyV2\(key, 'wakeHint', `【行动前】[\s\S]*?【引用（提醒）】[\s\S]*?不用每轮都说话。`\)\}`;/);
  assert.match(b, /impressionLine = \(extra\.correctionText \|\| ''\) \+ \(extra\.recallBlock \|\| ''\) \+ freshOnlyV2\(key, 'impression', impressionLine\);/);
  const hint = b.match(/freshOnlyV2\(key, 'wakeHint', `([\s\S]*?)`\)\}`;/)[1];
  const rc = b.match(/freshOnlyV2\(key, 'replyCheckHint', `([\s\S]*?)`\)\}`;/)[1];
  const cfg = JSON.parse(read('config.json'));
  assert.equal(cfg.socialV2.ownerAutoMove.ctxTokens, 300000); // 2026-11-11 老大：老爹私聊（家里那个会话）30 万
  assert.equal(cfg.socialV2.groupAutoMove.ctxTokens, 250000);
  assert.match(src, /ctxLimit: Math\.max\(100000, Number\(c\.ctxTokens\) \|\| 250000\),/);
  ok(`唤醒：角色、令牌、此刻在别处、回复检查说明（${rc.length} 字）、唤醒末尾说明（${hint.length} 字）变了才发；群友印象原来就是；换会话线私聊 / 群都 25 万`);
}

console.log(`\n${passed} 组通过`);
