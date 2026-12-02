// 歌词雷达（src/lyric-radar.js，2026-10-30 老大：接梗的第一步）自检。
// 全部离线：网易云的搜索 / 歌词接口用假的 fetchText 回离线样本（歌名、歌手、歌词都是这里编的，不是真歌）；不连网、不碰真脑子。
// 覆盖：规整与子串匹配、什么样的话才会被拿去查（短、像歌词、不是问句 / 命令）、命中才附话（格式）、没把握不附、
//       缓存一天不重查、每分钟限速、超时 / 出错 / 返回的不是 JSON 都静默、同一句同一会话只附一次、她自己说的不附、
//       走 safe-fetch、不带 Cookie；桥接（隔离测试台）里别人的消息旁边真的附上了，聊天里的原话没变。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createLyricRadar, lyricCandidate, lyricContains, lrcPlainText, normalizeLyric } from '../src/lyric-radar.js';
import { bridgeHarness } from './audit-bridge-harness.mjs';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (m) => { passed += 1; console.log(`✅ ${m}`); };

// ── 离线样本（编的）──────────────────────────────────────────────────────────────
const LRC = [
  '[00:00.000] 作词 : 某某',
  '[00:01.000] 作曲 : 某某',
  '[00:12.100]窗外有一只白色的猫',
  '[00:16.300]在等一场不会来的雨',
  '[00:21.000]我把伞忘在了去年的夏天',
  '[00:25.500]你说 慢慢来 不要着急'
].join('\n');
const SONGS = [
  { id: 101, name: '示例之歌（伴奏）', artists: [{ name: '示例歌手' }] },
  { id: 102, name: '示例之歌', artists: [{ name: '示例歌手' }, { name: '另一位' }, { name: '第三位' }] },
  { id: 103, name: '别的歌', artists: [{ name: '别人' }] }
];
const LYRICS = { 101: LRC, 102: LRC, 103: '[00:01.000]完全不相干的一句\n[00:05.000]也不相干' };

function fakeNet({ lyrics = LYRICS, songs = SONGS, log = [] } = {}) {
  return async (url) => {
    log.push(url);
    if (url.startsWith('https://music.163.com/api/search/get/web')) return JSON.stringify({ result: { songs } });
    const m = /api\/song\/lyric\?id=(\d+)/.exec(url);
    if (m) return JSON.stringify({ lrc: { lyric: lyrics[m[1]] || '' } });
    throw new Error(`没有这个地址：${url}`);
  };
}

// ── 1. 规整与匹配 ────────────────────────────────────────────────────────────────
{
  assert.equal(normalizeLyric('  窗外，有一只 白色的猫~！ ABC '), '窗外有一只白色的猫abc');
  assert.equal(lrcPlainText(LRC).split('\n')[0], '窗外有一只白色的猫', '时间标记和署名行去掉');
  assert.ok(!/作词/.test(lrcPlainText(LRC)));
  assert.ok(lyricContains(LRC, '白色的猫 在等一场不会来的雨'), '跨行也认（两边都去掉空格标点）');
  assert.ok(lyricContains(LRC, '你说，慢慢来！不要着急'));
  assert.ok(!lyricContains(LRC, '黑色的猫在等一场不会来的雨'));
  assert.ok(!lyricContains(LRC, '猫'), '太短的不认');
  ok('规整掉空格标点做子串匹配；署名行和时间标记不参与');
}

// ── 2. 什么样的话才会被拿去查 ────────────────────────────────────────────────────
{
  assert.equal(lyricCandidate('窗外有一只白色的猫~ 在等一场不会来的雨~'), '窗外有一只白色的猫 在等一场不会来的雨', '带 ~ 的像歌词，~ 去掉再搜');
  assert.equal(lyricCandidate('我把伞忘在了去年的夏天 你说慢慢来'), '我把伞忘在了去年的夏天 你说慢慢来', '空格分成两小段的像诗句');
  assert.ok(lyricCandidate('在等一场不会来的雨♪'), '带 ♪');
  assert.ok(lyricCandidate('在等一场不会来的雨……'), '省略号收尾');
  for (const [text, why] of [
    ['今天好累啊真的不想上班了', '平常聊天，没有歌词的记号'],
    ['你在等一场不会来的雨吗~', '问句'],
    ['在等一场不会来的雨？', '问句'],
    ['帮我看一下这个~ 谢谢你啦', '命令'],
    ['/status 现在 怎么样', '指令'],
    ['快点来 吃饭了~~', '命令'],
    ['好的~', '太短'],
    ['这是一句非常非常长的话~ 长到已经超过了三十个字的上限所以肯定不是一句歌词吧对吧', '太长'],
    ['看这个 https://example.org/abc~ 不错', '带链接'],
    ['@小鲸鱼 在等一场不会来的雨~', '带 @'],
    ['[图片] 在等一场不会来的雨~', '夹着图'],
    ['第一行~\n第二行不会来的雨~', '多行'],
    ['hello world this is english~ yes', '不是汉字为主'],
    ['', '空'], [null, '空']
  ]) assert.equal(lyricCandidate(text), '', `${why}：${text}`);
  ok('只有短、单行、汉字为主、像歌词（~ / 空格分句 / 省略号）、不是问句命令的才会被拿去查');
}

// ── 3. 命中才附话；没把握不附 ────────────────────────────────────────────────────
{
  const log = [];
  const radar = createLyricRadar({ fetchText: fakeNet({ log }) });
  const note = await radar.noteFor('窗外有一只白色的猫~ 在等一场不会来的雨~', { sessionKey: 'g1' });
  assert.equal(note, '（这句像是 示例歌手/另一位《示例之歌》里的歌词）', '格式；伴奏版跳过；歌手最多两位');
  assert.ok(log[0].startsWith('https://music.163.com/api/search/get/web?s='), '先搜');
  assert.ok(log.every((u) => /^https:\/\/music\.163\.com\/api\/(search\/get\/web|song\/lyric)\?/.test(u)), '只访问这两个公开接口');
  assert.ok(!log.some((u) => /cookie|token|csrf|login/i.test(u)), '不带任何登录信息');
  assert.ok(!log.some((u) => u.includes('id=101')), '带「伴奏」的版本不去取歌词');
  assert.equal(await radar.noteFor('窗外有一只黑色的猫~ 在等一场不会来的雨~', { sessionKey: 'g1' }), '', '歌词里没有这句：不附');
  assert.deepEqual(Object.keys(radar.stats()).sort(), ['cacheSize', 'cached', 'errors', 'hits', 'limited', 'lookups', 'misses']);
  ok('命中：附「（这句像是 歌手《歌名》里的歌词）」；歌词里没有的不附；只用两个公开接口、不带登录信息');
}

// ── 4. 缓存、同一会话只附一次、她自己说的不附 ────────────────────────────────────
{
  const log = [];
  let t = 1_000_000;
  const radar = createLyricRadar({ fetchText: fakeNet({ log }), now: () => t });
  const say = '窗外有一只白色的猫~ 在等一场不会来的雨~';
  assert.ok(await radar.noteFor(say, { sessionKey: 'g1' }));
  const n1 = log.length;
  assert.equal(await radar.noteFor(say, { sessionKey: 'g1' }), '', '同一句在同一个会话里只附一次');
  assert.ok(await radar.noteFor(say, { sessionKey: 'g2' }), '换个会话再附一次');
  assert.equal(log.length, n1, '一天内查过的不重查（第二个会话用的是缓存）');
  assert.equal(await radar.noteFor(say, { sessionKey: 'g3', fromSelf: true }), '', '她自己说的不附');
  t += 25 * 3600e3;
  assert.ok(await radar.noteFor(say, { sessionKey: 'g4' }));
  assert.ok(log.length > n1, '过了一天缓存失效，会重查');
  ok('缓存一天；同一句同一会话只附一次；换会话还能附；她自己说的不附');
}

// ── 5. 每分钟限速 ────────────────────────────────────────────────────────────────
{
  const log = [];
  let t = 5_000_000;
  const radar = createLyricRadar({ fetchText: fakeNet({ log }), now: () => t, perMinute: 2 });
  const lines = ['这是第一句编的话~ 也许是歌词', '这是第二句编的话~ 也许是歌词', '这是第三句编的话~ 也许是歌词'];
  await radar.noteFor(lines[0], { sessionKey: 's' });
  await radar.noteFor(lines[1], { sessionKey: 's' });
  const before = log.length;
  assert.equal(await radar.noteFor(lines[2], { sessionKey: 's' }), '');
  assert.equal(log.length, before, '一分钟内超过次数的这一句直接放过，不联网、不排队');
  assert.equal(radar.stats().limited, 1);
  t += 61e3;
  await radar.noteFor(lines[2], { sessionKey: 's' });
  assert.ok(log.length > before, '过一分钟又能查了（限速放过的那句没被缓存成「没有」）');
  ok('每分钟最多查几句，超了直接放过');
}

// ── 6. 失败一律静默 ──────────────────────────────────────────────────────────────
{
  const say = '窗外有一只白色的猫~ 在等一场不会来的雨~';
  // 超时
  const slow = createLyricRadar({ fetchText: () => new Promise(() => {}), timeoutMs: 40 });
  const t0 = Date.now();
  assert.equal(await slow.noteFor(say, { sessionKey: 'a' }), '');
  assert.ok(Date.now() - t0 < 1500, '有超时，不会一直等');
  assert.equal(slow.stats().errors, 1);
  // 出错，并且两分钟内不重试
  let calls = 0; let t = 9_000_000;
  const bad = createLyricRadar({ fetchText: async () => { calls += 1; throw new Error('HTTP 403'); }, now: () => t });
  assert.equal(await bad.noteFor(say, { sessionKey: 'a' }), '');
  assert.equal(await bad.noteFor(say, { sessionKey: 'b' }), '');
  assert.equal(calls, 1, '出错的只记两分钟，期间不重试');
  t += 3 * 60e3;
  await bad.noteFor(say, { sessionKey: 'c' });
  assert.equal(calls, 2, '过了两分钟再试');
  // 被拦了，返回的不是 JSON / 没有歌曲
  for (const body of ['<html>请登录</html>', '{"code":-460,"msg":"cheating"}', '{"result":{}}', '']) {
    const r = createLyricRadar({ fetchText: async () => body });
    assert.equal(await r.noteFor(say, { sessionKey: 'a' }), '', `返回「${body.slice(0, 12)}」：当没查到`);
  }
  // 歌词接口失败也不抛
  const half = createLyricRadar({ fetchText: async (u) => { if (u.includes('/search/')) return JSON.stringify({ result: { songs: SONGS } }); throw new Error('boom'); } });
  assert.equal(await half.noteFor(say, { sessionKey: 'a' }), '');
  // 关掉
  const off = createLyricRadar({ fetchText: async () => { throw new Error('不该被调用'); }, enabled: false });
  assert.equal(await off.noteFor(say, { sessionKey: 'a' }), '');
  ok('超时、出错、被拦（不是 JSON）、歌词取不到、关掉：全部静默，不抛错');
}

// ── 7. 源码约束：走 safe-fetch、不记原话 ─────────────────────────────────────────
{
  const src = fs.readFileSync(path.join(ROOT, 'src', 'lyric-radar.js'), 'utf8');
  assert.match(src, /import \{ safeFetch \} from '\.\/safe-fetch\.js'/);
  assert.match(src, /await safeFetch\(url, 400000\)/);
  assert.ok(!/\bfetch\(/.test(src.replace(/safeFetch\(/g, '').replace(/fetchText\(/g, '')), '没有绕过 safe-fetch 的裸 fetch');
  assert.ok(!/log\([^)]*(query|text|sentence)/.test(src), '日志里不记原话');
  ok('走 safe-fetch；日志里不记原话');
}

// ── 8. 桥接（隔离测试台）：别人的消息旁边附上，聊天里的原话没变 ───────────────────
{
  const log = [];
  const h = await bridgeHarness({
    config: { allow: { private: ['123'], groups: ['456'] }, socialV2: { proactive: { enabled: false } } },
    globals: { createLyricRadar: (o) => createLyricRadar({ ...o, fetchText: fakeNet({ log }) }) }
  });
  try {
    h.setMode('reserved2');
    h.setSelfIdentity('小鲸鱼测试', '999');
    const KEY = 'group:456';
    const ev = (mid, text, uid = 555) => ({ self_id: 999, user_id: uid, group_id: 456, message_id: mid, message: [{ type: 'text', data: { text } }], raw_message: text, sender: { nickname: '阿猫', card: '' } });
    const st = () => h.getSocialV2State(KEY);
    const msg = (mid) => st().recentMessages.find((m) => m.messageId === String(mid));
    await h.handleIncoming('group', '456', ev(9001, '窗外有一只白色的猫~ 在等一场不会来的雨~'), h.cfg);
    assert.equal(msg(9001).text, '窗外有一只白色的猫~ 在等一场不会来的雨~ （这句像是 示例歌手/另一位《示例之歌》里的歌词）', '她看到的这条旁边附了一句');
    assert.equal(msg(9001).plain, '窗外有一只白色的猫~ 在等一场不会来的雨~', 'plain（指令 / 唤醒判断用的）不变');
    await h.handleIncoming('group', '456', ev(9002, '窗外有一只白色的猫~ 在等一场不会来的雨~', 777), h.cfg);
    assert.equal(msg(9002).text, '窗外有一只白色的猫~ 在等一场不会来的雨~', '同一句在同一个会话里只附一次（别人又发也不再附）');
    await h.handleIncoming('group', '456', ev(9003, '今天好累啊真的不想上班了'), h.cfg);
    assert.equal(msg(9003).text, '今天好累啊真的不想上班了', '平常聊天不附');
    const searches = log.filter((u) => u.includes('/search/')).length;
    assert.equal(searches, 1, '平常聊天不会被拿去查；查过的不重查');
    // 唤醒里带着
    const prompt = h.buildWakePromptV2(KEY, 'manual');
    assert.ok((typeof prompt === 'string' ? prompt : JSON.stringify(prompt)).includes('这句像是 示例歌手/另一位《示例之歌》里的歌词'), '唤醒里的消息行带上');
    ok('桥接：别人发的像歌词的话旁边附上了；plain 不变；同一会话不重复；平常聊天不查');
  } finally { await h.close(); }
}

// ── 9. 桥接 / 姐姐的接线（源码）──────────────────────────────────────────────────
{
  const b = fs.readFileSync(path.join(ROOT, 'src', 'bridge.js'), 'utf8');
  assert.match(b, /import \{ createLyricRadar \} from '\.\/lyric-radar\.js'/);
  assert.match(b, /await lyricRadar\.noteFor\(plainContent, \{ sessionKey: key \}\)/);
  const s = fs.readFileSync(path.join(ROOT, 'sister', 'sister.mjs'), 'utf8');
  assert.match(s, /import \{ createLyricRadar \} from '\.\.\/src\/lyric-radar\.js'/);
  assert.match(s, /lyricRadar\.noteFor\(eventText\(event\), \{ sessionKey: `group:\$\{gid\}` \}\)/);
  assert.match(s, /lyricRadar\.noteFor\(eventText\(event\), \{ sessionKey: from === fishId \? 'fish' : 'owner' \}\)/);
  assert.match(s, /chatLog\(who, ex\.logText \?\? line/, '姐姐的聊天记录仍记原话');
  const h = fs.readFileSync(path.join(ROOT, 'scripts', 'audit-bridge-harness.mjs'), 'utf8');
  assert.match(h, /createLyricRadar: \(\) =>/, '测试台里有桩，不联网');
  ok('接线：桥接和姐姐都在消息渲染处调雷达；聊天记录仍记原话；测试台有桩');
}

console.log(`全部通过：${passed} 组`);
