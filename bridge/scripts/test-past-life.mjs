// 轮回（src/past-life.js）：抽聊天 + 工具调用、不带思考原文、令牌打码；【刚才在干嘛】；存档按会话分、哪儿的她都能翻全部（私聊那段在别处标一句）；接线。
// 最后一组拿她真实的会话存档只读跑一遍（找不到就跳过并说明）。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { extractLife, extractClaudeLife, trailBlock, writeLife, listLives, readLife } from '../src/past-life.js';
import { decodeZstdLines, extractSessionChat } from '../src/chatlog-backfill.js';

let passed = 0;
const ok = (n) => { passed++; console.log(`✅ ${n}`); };
const t0 = Date.UTC(2026, 9, 31, 12);
const ev = (type, data, dt) => JSON.stringify({ type, time: t0 + dt, data });
const lines = [
  ev('tool/call', { name: 'mcp__snowluma__shelf_read', arguments: JSON.stringify({ book: '小王子', token: 'SECRET-TOKEN-123', key: 'group:1' }) }, 1000),
  ev('assistant/message', { message: { content: [{ type: 'reasoning', text: '思考原文不能落盘' }, { type: 'text', text: '读到狐狸那章了' }] } }, 2000),
  ev('tool/call', { name: 'mcp__snowluma__qq_send_message', arguments: JSON.stringify({ text: '我在读小王子', token: 'x' }) }, 3000),
  ev('tool/call', { name: 'mcp__snowluma__qq_mark_read', arguments: '{}' }, 3500),
  ev('tool/call', { name: 'mcp__snowluma__take_photo', arguments: JSON.stringify({ what: '在火边看书', apiKey: 'sk-abc' }) }, 4000),
  ev('assistant/message', { message: { content: [{ type: 'text', text: '拍好了等会儿发' }] } }, 5000)
];
const life = extractLife(lines, { incoming: [{ at: t0 + 500, sender: '老大', text: '在干嘛' }] });
const all = JSON.stringify(life);
assert.ok(!all.includes('思考原文不能落盘'), '不带思考原文');
assert.ok(!all.includes('SECRET-TOKEN-123') && !all.includes('sk-abc'), '令牌、密钥打码或去掉');
assert.deepEqual(life.map((e) => e.kind), ['heard', 'tool', 'wrote', 'said', 'tool', 'tool', 'wrote']);
assert.equal(life[3].text, '我在读小王子');
ok('抽：听 / 做 / 写 / 说，按时间；不带思考原文，令牌密钥不出现');

const trail = trailBlock(life);
assert.match(trail, /^【刚才在干嘛（旧会话最后调过的工具，一行一个）】/);
assert.match(trail, /shelf_read \{"book":"小王子"\}/);
assert.match(trail, /take_photo/);
assert.doesNotMatch(trail, /qq_mark_read/, '收尾的不算');
assert.match(trail, /最后写了、还没说出口的：\n {2}「拍好了等会儿发」/);
assert.doesNotMatch(trail, /读到狐狸那章了/, '已经说过话以前写的不算「没说出口」');
assert.equal(trailBlock([]), '');
ok('【刚才在干嘛】：最后调过的工具 + 说完话以后写了没发的；收尾工具不算');

const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'life-'));
const a = writeLife(dir, { key: 'group:1', label: '小房子', sid: 's1', life, at: t0 });
writeLife(dir, { key: 'private:9', label: '老大', sid: 's2', life, at: t0 + 60e3 });
assert.match(a, /^2026-10-31-2000-小房子\.md$/);
assert.equal(listLives(dir, { key: 'group:1', ownerKey: 'private:9' }).length, 2, '记忆是通的（11-01）：群里的她也看得到全部');
const privName = listLives(dir).find((x) => x.key === 'private:9').name;
assert.match(readLife(dir, { name: privName, key: 'group:1', ownerKey: 'private:9' }).text, /^〔这一段是私聊里的，心里知道就好，别往外讲〕\n# 轮回：老大/, '在群里翻私聊那段：能翻，开头标一句');
assert.doesNotMatch(readLife(dir, { name: privName, key: 'private:9', ownerKey: 'private:9' }).text, /〔这一段是私聊里的/, '在那个私聊里翻不用标');
const r = readLife(dir, { name: a, key: 'group:1', chars: 200 });
assert.match(r.text, /^# 轮回：小房子/); assert.ok(r.next > 0 && r.total > 0);
assert.match(readLife(dir, { name: a, key: 'group:1', from: r.next, chars: 4000 }).text, /做 take_photo/);
fs.rmSync(dir, { recursive: true, force: true });
ok('存档：按会话分；群里翻不到私聊的，老大私聊能翻全部；分段读');

const bridge = fs.readFileSync(new URL('../src/bridge.js', import.meta.url), 'utf8');
const mcp = fs.readFileSync(new URL('../src/mcp-snowluma-safe.js', import.meta.url), 'utf8');
assert.ok(bridge.includes('mv.trail = trailBlock(life, { skewMs: clockSkewMs, tools: 8, merge: true })') && bridge.includes('if (mv.trail) parts.push(mv.trail.trim())'), '搬家时存轮回、交接带【刚才在干嘛】');
assert.ok(mcp.includes('PAST_LIFE_TOOL.name,'), '妹妹有 past_life');
const sister = fs.readFileSync(new URL('../sister/sister.mjs', import.meta.url), 'utf8');
const sisMcp = fs.readFileSync(new URL('../sister/qq-mcp.mjs', import.meta.url), 'utf8');
assert.ok(sister.includes('extractClaudeLife(fs.readFileSync(sessionFileOf(old, home)') && sister.includes("writeLife(SISTER_BRAIN.pastLivesDir, { key: 'main'") && sister.includes('rambling, trail, lastTurns });'), '姐姐换会话：存轮回、交接带【刚才在干嘛】');
assert.ok(sisMcp.includes('PAST_LIFE_TOOL.name,'), '姐姐也有 past_life');
assert.doesNotMatch(trailBlock(life, { pastLife: false }), /past_life/);
ok('接线：两边换会话都存轮回 + 交接带【刚才在干嘛】；两边都有 past_life');

// 姐姐的会话格式（Claude Code jsonl）：thinking 不要
const cl = [
  JSON.stringify({ type: 'user', timestamp: '2026-10-31T12:00:00Z', message: { content: [{ type: 'text', text: '小鲸鱼：姐姐在吗' }] } }),
  JSON.stringify({ type: 'assistant', timestamp: '2026-10-31T12:00:05Z', message: { content: [{ type: 'thinking', thinking: '姐姐的思考不能落盘' }, { type: 'text', text: '在' }, { type: 'tool_use', name: 'mcp__sister-qq__shelf_read', input: { book: '夜航西飞', token: 'T0K' } }] } })
];
const cLife = extractClaudeLife(cl);
assert.deepEqual(cLife.map((e) => e.kind), ['heard', 'said', 'tool']);
assert.ok(!JSON.stringify(cLife).includes('姐姐的思考不能落盘') && !JSON.stringify(cLife).includes('T0K'));
ok('姐姐的会话：听 / 说 / 做，thinking 不要、令牌不出现');

const real = path.join(os.homedir(), '.dsh', 'sessions', '--E-qq-bridge-state-agents--');
const sid = fs.existsSync(real) ? fs.readdirSync(real).find((d) => fs.existsSync(path.join(real, d, 'session.v4.jsonl.zstd'))) : null;
if (!sid) { console.log('（跳过：这台机器上没有她的会话存档，真数据那组没跑）'); }
else {
  const rl = decodeZstdLines(fs.readFileSync(path.join(real, sid, 'session.v4.jsonl.zstd')));
  const reasoning = rl.map((l) => { try { return JSON.parse(l); } catch { return null; } }).filter((j) => j?.type === 'assistant/message')
    .flatMap((j) => (j.data?.message?.content || []).filter((b) => b.type === 'reasoning' && String(b.text || '').length > 40).map((b) => String(b.text).slice(0, 40)));
  const rlife = extractLife(rl, { incoming: extractSessionChat(rl).incoming });
  const blob = JSON.stringify(rlife);
  assert.ok(rlife.length > 0, '真存档抽得出东西');
  assert.ok(reasoning.every((s) => !blob.includes(s)), '真存档：思考原文一句都不在里面');
  ok(`真存档只读跑一遍：抽出 ${rlife.length} 条，核对了 ${reasoning.length} 段思考原文都不在里面`);
}
console.log(`全部通过：${passed} 组`);
