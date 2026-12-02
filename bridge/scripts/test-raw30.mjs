// 2026-11-05 七之十：换会话带最后约 30 轮原话（src/past-life.js lastTurnsBlock；姐姐 sister.mjs chatlogLastTurns）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { lastTurnsBlock } from '../src/past-life.js';
import { chatlogLastTurns, handoffBlock } from '../sister/sister.mjs';

let passed = 0;
const ok = (name) => { passed++; console.log(`✅ ${name}`); };

// ── 1. 分轮、取最后 n 轮、逐字 ──
{
  const rows = [];
  for (let i = 1; i <= 40; i += 1) { rows.push({ self: false, line: `甲：问${i}` }); rows.push({ self: true, line: `你：答${i}` }); }
  const r = lastTurnsBlock(rows, { turns: 30 });
  assert.equal(r.turns, 30);
  assert.equal(r.lines, 60);
  assert.ok(r.text.includes('甲：问11\n你：答11') && !r.text.includes('问10\n'), '从第 11 轮开始，原样');
  assert.ok(r.text.includes('更早的 10 轮没放'));
  assert.ok(r.text.startsWith('【换会话前最后说的话（原话）】'));
  ok('一轮 = 别人几句 + 她几句；取最后 30 轮，原话不动');
}

// ── 2. 大群：别人只留她开口前 6 句；最后一轮只有别人说也算 ──
{
  const rows = [...Array.from({ length: 20 }, (_, i) => ({ self: false, line: `群友：闲聊${i}` })), { self: true, line: '你：我来了' }, { self: false, line: '群友：欢迎' }];
  const r = lastTurnsBlock(rows);
  assert.equal(r.turns, 2);
  assert.ok(r.text.includes('（前面还有 14 句别人说的，没放）'));
  assert.ok(!r.text.includes('闲聊13') && r.text.includes('闲聊14') && r.text.includes('群友：欢迎'));
  ok('大群互聊：每轮只留她开口前 6 句，标出丢了几句');
}

// ── 3. 截短、图片只留描述、令牌打码、总长封顶 ──
{
  const tok = 'a'.repeat(48);
  const r = lastTurnsBlock([
    { self: false, line: `甲：${'长'.repeat(500)}` },
    { self: false, line: '甲：[Image: source: C:\\Users\\x\\images\\1.jpg] 看这个' },
    { self: false, line: `甲：令牌 ${tok}` },
    { self: false, line: `甲：https://example.com/${'p'.repeat(60)}` },
    { self: true, line: '你：[表情包:小鲸鱼脸红]' },
  ]);
  assert.ok(!r.text.includes('长'.repeat(200)) && r.text.includes('…'));
  assert.ok(r.text.includes('甲：[图片] 看这个') && !r.text.includes('C:\\Users'));
  assert.ok(r.text.includes('〔令牌〕') && !r.text.includes(tok));
  assert.ok(r.text.includes('〔链接〕'));
  assert.ok(r.text.includes('[表情包:小鲸鱼脸红]'), '表情包描述留着');
  const many = Array.from({ length: 60 }, (_, i) => ({ self: i % 2 === 1, line: `${i % 2 ? '你' : '甲'}：${'字'.repeat(180)}` }));
  const capped = lastTurnsBlock(many, { maxChars: 4000 });
  assert.ok([...capped.text].length <= 4000 + 120, `封顶：${[...capped.text].length}`);
  assert.ok(capped.turns < 30 && capped.turns > 5);
  assert.deepEqual(lastTurnsBlock([]), { text: '', turns: 0, lines: 0, chars: 0 });
  ok('长消息截短、本地图片路径/长链接去掉、令牌打码、4000 字封顶从旧的丢');
}

// ── 4. 姐姐：聊天记录各处按时间并起来，说说不算，只看最近两天 ──
{
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'raw30-'));
  const w = (f, lines) => fs.writeFileSync(path.join(dir, f), `# 头\n\n${lines.join('\n')}\n`);
  w('2026-11-03.md', ['- 09:00 **小鲸鱼**：太早了']);
  w('2026-11-04-老大.md', ['- 23:00 **老大**：晚安', '- 23:01 **姐姐**：晚安']);
  w('2026-11-05.md', ['- 10:00 **小鲸鱼**：早', '- 10:01 **姐姐**：早呀']);
  w('2026-11-05-群小房子.md', ['- 10:00 **小鲸鱼**：来了']);
  w('2026-11-05-说说.md', ['- 10:02 **姐姐**：说说不算']);
  const r = chatlogLastTurns(dir);
  assert.ok(!r.text.includes('太早了') && !r.text.includes('说说不算'));
  const t = r.text;
  assert.ok(t.indexOf('[11-04 23:00 老大私聊] 老大：晚安') < t.indexOf('[11-04 23:01 老大私聊] 你：晚安'));
  // 同一分钟、不同地方的先后从记录里看不出来，只要求都在 10:01 那句前面
  for (const s of ['[11-05 10:00 小鲸鱼私聊] 小鲸鱼：早', '[11-05 10:00 群小房子] 小鲸鱼：来了']) assert.ok(t.includes(s) && t.indexOf(s) < t.indexOf('[11-05 10:01 小鲸鱼私聊] 你：早呀'), s);
  assert.equal(r.turns, 2);
  assert.deepEqual(chatlogLastTurns(path.join(dir, '没有')), { text: '', turns: 0, lines: 0, chars: 0 });
  fs.rmSync(dir, { recursive: true, force: true });
  ok('姐姐：最近两天的聊天记录按时间并起来、标在哪说的；说说不算');
}

// ── 5. 姐姐交接去重：有最后 30 轮就不带分人的那几句 ──
{
  const recent = [{ who: '老大', lines: ['- 21:00 **老大**：分人那句'] }];
  const b = handoffBlock({ recent, lastTurns: '[换会话前最后说的话（原话，各处的按时间排）]\n老大：晚安', reason: 'size' });
  assert.ok(b.includes('老大：晚安') && !b.includes('分人那句') && !b.includes('[最近和老大的聊天'));
  assert.ok(handoffBlock({ recent, reason: 'size' }).includes('分人那句'), '没有 30 轮时照旧');
  ok('姐姐交接：30 轮替掉原来分人的 12 句，不重复');
}

// ── 6. 接线 ──
{
  const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
  const a = bridge.indexOf('function buildMoveHandoffV2(');
  const seg = bridge.slice(a, bridge.indexOf('\n  }\n', a));
  // 2026-12-02 跟上 11-22 改动：家里那个会话把老爹私聊 + 小房子 + 姐姐私聊几处并起来按时间排，别的会话还是只取自己这个 key
  assert.ok(seg.includes(': [key];') && seg.includes('famKeys.flatMap((k) => (getSocialV2State(k).recentMessages') && seg.includes('const lastTurns = lastTurnsBlock(lastRows.map('), '妹妹按会话 key 取（每个会话各带各的）');
  assert.ok(!seg.includes('handoffFocusLines(') && !seg.includes('【这里最近的聊天'), '原来的 40 句不再带');
  const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
  assert.ok(sister.includes('const lt = chatlogLastTurns(CHATLOG_DIR);'));
  assert.ok(sister.includes('trail, lastTurns });'));
  ok('接线：妹妹 buildMoveHandoffV2、姐姐 rotateSession');
}

console.log(`\n${passed} 组通过`);
