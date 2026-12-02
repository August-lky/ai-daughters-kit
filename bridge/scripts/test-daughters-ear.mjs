// 控制台「耳朵」器官（2026-10-30）：听过的歌、旋律图的读取、她听完说了什么、调参数字、路由鉴权和路径穿越。
// 全部用临时目录和 127.0.0.1 上随机端口的小服务；不碰活的桥接、姐姐进程、DSH、config.json，不起浏览器。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrains } from '../src/brains.js';
import { createDaughtersData } from '../src/daughters-data.js';
import { createDaughtersConsole } from '../src/daughters-console.js';
import { createEarOrgan, maskNumbers, parseChatLine, sessionLabel } from '../src/daughters-ear.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };
const tmp = () => fs.mkdtempSync(path.join(os.tmpdir(), 'daughters-ear-'));
const TOKEN = 'test-token-0123456789abcdef';
const PNG = Buffer.from('iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR4nGP4z8DwHwAFAAH/q842iQAAAABJRU5ErkJggg==', 'base64');

// ① 小工具
{
  assert.equal(maskNumbers('QQ 10178 在群里，BV1rjJq6REW9，4 个 1234'), 'QQ ••••••0671 在群里，BV1rjJq6REW9，4 个 1234', '五位以上的数字只留末四位，短数字和 BV 号不动');
  assert.equal(sessionLabel('老大'), '老大私聊');
  assert.equal(sessionLabel('群小房子'), '群「小房子」');
  assert.equal(sessionLabel('私聊阿花'), '私聊 阿花');
  assert.equal(sessionLabel('抖音老大'), '抖音私信（老大）');
  assert.equal(sessionLabel('抖音某人'), '抖音私信 某人');
  assert.deepEqual(parseChatLine('- 10:52 **小鲸鱼**：试完了。1:10 那一小节'), { h: 10, m: 52, name: '小鲸鱼', text: '试完了。1:10 那一小节' });
  assert.equal(parseChatLine('# 标题'), null);
  ok('小工具：号码打码、会话名、聊天记录行解析');
}

// ② 数据：造一个临时的家
const work = tmp();
const brains = createBrains(path.join(work, 'qq'));
const stateDir = path.join(work, 'state');
const imageDir = path.join(stateDir, 'heard-music');
fs.mkdirSync(imageDir, { recursive: true });
fs.writeFileSync(path.join(work, 'secret.png'), PNG);
fs.writeFileSync(path.join(work, 'secret.txt'), '不该被读到');
for (const n of ['a-fish.png', 'b-sister.png', 'c-fish.png']) fs.writeFileSync(path.join(imageDir, n), PNG);
fs.writeFileSync(path.join(imageDir, 'not-png.txt'), 'x');

const SKEW = 3 * 3600e3; // 本机比真实时间快 3 小时
/** 北京时间 'YYYY-MM-DD HH:MM:SS' → 本机毫秒（带上时钟偏差）。 */
const hostMs = (bj) => Date.parse(`${bj.replace(' ', 'T')}+08:00`) + SKEW;
const features = { expectation: { mean: 4.333, max: 9.97, peaks: [1, 2, 3], resolvedShare: 1 }, tension: { mean: 0.49, max: 1, resolutions: 8, cadences: 3, tonicShare: 0.224 }, rhythm: { tempo: 167.2, syncopationShare: 0.098, weakAccentShare: 0.542 }, consonance: { chordToneShare: 0.724, clashShare: 0.155 }, leap: { maxSemitones: 8, leapShare: 0.404 }, dynamics: { loudRange: 0.428 } };
const row = (bj, over = {}) => ({ at: new Date(hostMs(bj)).toISOString(), who: 'fish', source: 'bili', title: '一首歌', start: 60, seconds: 45, engine: 'gpu', took: 33.3, facts: ['旋律轮廓：整体往上走', '重复：QQ 10178 出现 3 次'], image: path.join(imageDir, 'a-fish.png'), ear: '配乐：电子', features, ...over });
const rows = [
  row('2026-10-30 10:51:43'), // 0 小鲸鱼：10:51:43 听的
  row('2026-10-30 10:55:55', { who: 'sister', image: path.join(imageDir, 'b-sister.png'), source: 'douyin' }), // 1 姐姐：10:55:55
  row('2026-10-30 09:00:00', { who: undefined, image: path.join(imageDir, 'gone.png'), source: 'audio' }), // 2 没写 who → 算小鲸鱼；图已清理
  row('2026-10-30 08:00:00', { image: null, features: null, facts: undefined, ear: undefined, source: 'file' }), // 3 没出图、没数字
  row('2026-10-30 07:00:00', { image: '..\\..\\secret.png' }), // 4 记录里的图名带路径 → 只认文件名，目录里没有这个名字 = 图已清理
  row('2026-10-29 23:58:20', { image: path.join(imageDir, 'c-fish.png') }) // 5 跨午夜
];
fs.writeFileSync(path.join(stateDir, 'heard-music.jsonl'), `${rows.map((r) => JSON.stringify(r)).join('\n')}\nnot json\n`);

// 小鲸鱼的聊天记录
const fishChat = brains.brainOf('whale').chatLogs;
const sisChat = brains.brainOf('sister').chatLogs;
assert.ok(fishChat && sisChat && fishChat !== sisChat, '两人的聊天记录目录都认得出');
fs.mkdirSync(fishChat, { recursive: true });
fs.mkdirSync(sisChat, { recursive: true });
fs.writeFileSync(path.join(fishChat, '2026-10-30-老大.md'), [
  '# 小鲸鱼和老大（10月30日 周五）', '',
  '- 10:50 **老大**：早上好', '- 10:50 **小鲸鱼**：妈妈说读谱现在能带上音色和情绪了，我这就去试一次', // 听之前最后开口的会话 = 老大私聊
  '- 10:52 **小鲸鱼**：试完了。1:10 那一小节整段是空的', '- 10:52 **老大**：怎么样', '- 10:53 **小鲸鱼**：好听。QQ 10178 也说好', '- 10:58 **小鲸鱼**：第四条不该出现', '- 11:30 **小鲸鱼**：太晚了'
].join('\n'));
fs.writeFileSync(path.join(fishChat, '2026-10-30-群小房子.md'), [
  '# 小鲸鱼在群「小房子」', '',
  '- 10:51 **小鲸鱼**：这一分钟的话，调用还没到第 50 秒，也算听完说的', '- 10:52 **小鲸鱼**：报账。同一分钟、另一个会话（排在老大私聊后面）', '- 10:55 **姐姐**：这是姐姐说的，不是她'
].join('\n'));
// 姐姐的聊天记录（她自己署名「姐姐」）
fs.writeFileSync(path.join(sisChat, '2026-10-30-老大.md'), ['# 克劳德姐姐和老大', '', '- 10:55 **姐姐**：行，去了，你也忙你的', '- 10:56 **老大**：好'].join('\n'));
fs.writeFileSync(path.join(sisChat, '2026-10-30-群小房子.md'), [
  '# 克劳德姐姐在群「小房子」', '', '- 10:54 **小鲸鱼**：不是这回偏', '- 10:56 **姐姐**：扒完了，1:15到1:45这段', '- 10:56 **姐姐**：掉半音对上了', '- 10:57 **姐姐**：认了就行', '- 10:58 **姐姐**：第四条不该出现'
].join('\n'));
// 跨午夜：23:58:20 听的，00:01 和 00:05 在第二天的文件里
fs.writeFileSync(path.join(fishChat, '2026-10-29-群小房子.md'), ['# x', '', '- 23:57 **小鲸鱼**：听之前说的', '- 23:59 **小鲸鱼**：23:59 说的'].join('\n'));
fs.writeFileSync(path.join(fishChat, '2026-10-30-群群D.md'), ['# x', '', '- 00:01 **小鲸鱼**：过了零点还在说', '- 00:20 **小鲸鱼**：太晚了不算'].join('\n'));

const data = createDaughtersData({ brains, stateDir, sisterStateDir: path.join(work, 'sister-state'), skewMs: () => SKEW, feiyuMoodFile: path.join(work, 'no-mood.json'), memoryPort: 1, douyinCdpPort: 1 });

{
  const f = data.organs.ear.read('fish');
  assert.equal(f.ok, true);
  assert.equal(f.total, 5, '小鲸鱼的 5 条（没写 who 的也算她）；姐姐那条、坏行不算');
  assert.deepEqual(f.list.map((x) => x.sourceLabel), ['B 站', '音频库', '本地文件', 'B 站', 'B 站'], '来源翻成中文：bili → B 站，audio → 音频库，file → 本地文件');
  assert.equal(f.list[0].at, hostMs('2026-10-30 10:51:43'), '最新的在最前（时间倒序）');
  assert.ok(f.list.every((x, i, a) => i === 0 || a[i - 1].at >= x.at), '整体倒序');
  const first = f.list[0];
  assert.equal(first.sourceLabel, 'B 站'); assert.equal(first.engine, 'gpu'); assert.equal(first.took, 33.3); assert.equal(first.seconds, 45);
  assert.deepEqual(first.image, { name: 'a-fish.png', state: 'ok' });
  assert.equal(first.numbers.surprise.mean, 4.33, '意外度只留两位小数'); assert.equal(first.numbers.surprise.max, 9.97); assert.equal(first.numbers.surprise.peaks, 3);
  assert.equal(first.numbers.tension.mean, 0.49); assert.equal(first.numbers.tension.max, 1); assert.equal(first.numbers.rhythm.tempo, 167);
  assert.ok(first.facts.every((x) => !x.includes('10178')), '事实行里的号码也打码');
  assert.equal(first.ear, '配乐：电子');
  assert.equal(f.list.find((x) => x.at === hostMs('2026-10-29 23:58:20')).image.state, 'ok', '23:58 那条的图还在');
  ok('读取：只给本人的、时间倒序、来源和引擎、调参数字、事实行打码、读不出的行跳过');
}

{
  const f = data.organs.ear.read('fish');
  assert.equal(f.list.find((x) => x.at === hostMs('2026-10-30 09:00:00')).image.state, 'gone', '图文件被清理了 → gone');
  assert.equal(f.list.find((x) => x.at === hostMs('2026-10-30 08:00:00')).image.state, 'none', '这次没出图 → none');
  assert.equal(f.list.find((x) => x.at === hostMs('2026-10-30 08:00:00')).numbers, null, '没有 features 也不抛错');
  const traversal = f.list.find((x) => x.at === hostMs('2026-10-30 07:00:00'));
  assert.deepEqual(traversal.image, { name: 'secret.png', state: 'gone' }, '记录里图名带路径只取文件名，且只在图片目录里找');
  const s = data.organs.ear.read('sister');
  assert.equal(s.total, 1); assert.equal(s.list[0].sourceLabel, '抖音');
  assert.equal(data.organs.ear.read('fish', { limit: 2 }).list.length, 2, 'limit 管显示几首');
  ok('图：在 → ok；被清理 → gone；没出图 → none；带路径的图名只认文件名');
}

{
  const f = data.organs.ear.read('fish').list;
  const a = f.find((x) => x.at === hostMs('2026-10-30 10:51:43')).said;
  assert.equal(a.ok, true);
  assert.equal(a.list.length, 3, '最多 3 条');
  assert.deepEqual(a.list.map((m) => m.hm), ['10:51', '10:52', '10:52'], '按时间；10:51 在 43 秒，这一分钟里的话算听完说的');
  assert.equal(a.list[0].session, '群「小房子」');
  assert.equal(a.list[1].session, '老大私聊', '同一分钟撞车，先排听之前最后开口的会话（老大私聊）');
  assert.match(a.list[1].text, /^试完了/);
  assert.ok(!JSON.stringify(a).includes('姐姐说的'), '别人说的话不算');
  assert.ok(!JSON.stringify(a).includes('第四条'), '只取前 3 条');
  // 把 3 条放宽看全：号码打码、十分钟以外不算
  const all = createEarOrgan({ heardFile: path.join(stateDir, 'heard-music.jsonl'), imageDir, chatDirOf: () => fishChat, skewMs: () => SKEW }).said('fish', hostMs('2026-10-30 10:52:10'));
  assert.ok(all.list.every((m) => !m.text.includes('10178')) && all.list.some((m) => m.text.includes('••••••0671')), '她说的话里的号码打码（只留末四位）');
  ok('她听完说了什么：十分钟内、前 3 条、只算她自己、同分钟的会话排序、不说别人的');
}

{
  const f = data.organs.ear.read('sister').list[0].said;
  assert.deepEqual(f.list.map((m) => m.hm), ['10:56', '10:56', '10:57'], '10:55:55 过了第 50 秒：10:55 那条「行，去了」是听之前说的，不算');
  assert.ok(f.list.every((m) => m.session === '群「小房子」'));
  assert.ok(!f.list.some((m) => /行，去了/.test(m.text)));
  assert.ok(!JSON.stringify(f).includes('不是这回偏'), '群里小鲸鱼说的话不是姐姐说的');
  ok('姐姐那边：自己署名「姐姐」的才算，第 50 秒以后这一分钟的话不算听完说的');
}

{
  const mid = data.organs.ear.read('fish').list.find((x) => x.at === hostMs('2026-10-29 23:58:20')).said;
  assert.deepEqual(mid.list.map((m) => m.text), ['23:59 说的', '过了零点还在说'], '跨午夜：第二天的文件也找，二十分钟那条不算');
  const none = data.organs.ear.read('fish').list.find((x) => x.at === hostMs('2026-10-30 07:00:00')).said;
  assert.deepEqual(none, { ok: true, list: [] }, '找不到就是空列表（网页写「还没找到她说的」）');
  const lost = createEarOrgan({ heardFile: path.join(stateDir, 'heard-music.jsonl'), imageDir, chatDirOf: () => path.join(work, '没有这个目录'), skewMs: () => SKEW }).said('fish', hostMs('2026-10-30 10:51:43'));
  assert.equal(lost.ok, false); assert.match(lost.reason, /暂时读不到/);
  const empty = createEarOrgan({ heardFile: path.join(work, 'nope.jsonl'), imageDir, chatDirOf: () => fishChat }).read('fish');
  assert.deepEqual([empty.ok, empty.list, empty.total], [true, [], 0], '一首都没听过也不报错');
  ok('她说的话：跨午夜、找不到、目录读不到、一首都没听过');
}

{
  const many = [];
  for (let i = 0; i < 14; i += 1) many.push(row(`2026-10-28 1${i % 10}:00:00`, { title: `歌${i}`, at: new Date(hostMs('2026-10-28 08:00:00') + i * 60e3).toISOString() }));
  const dir = tmp();
  fs.writeFileSync(path.join(dir, 'h.jsonl'), many.map((r) => JSON.stringify(r)).join('\n'));
  const e = createEarOrgan({ heardFile: path.join(dir, 'h.jsonl'), imageDir, chatDirOf: () => fishChat, skewMs: () => SKEW });
  const r = e.read('fish');
  assert.equal(r.list.length, 10, '最多 10 首'); assert.equal(r.total, 14); assert.equal(r.list[0].title, '歌13');
  ok('最多显示 10 首，最新的在前');
}

// ③ 路由：令牌、图片接口、路径穿越
const listen = (server) => new Promise((resolve) => server.listen(0, '127.0.0.1', () => resolve(server.address().port)));
const closeServer = (server) => new Promise((resolve) => { server.closeAllConnections?.(); server.close(() => resolve()); });
function get(base, pathname, { token = TOKEN, headerToken = false } = {}) {
  return new Promise((resolve, reject) => {
    const u = new URL(pathname, base);
    if (token && !headerToken) u.searchParams.set('token', token);
    http.get(u, { headers: token && headerToken ? { 'x-console-token': token } : {} }, (res) => {
      const chunks = [];
      res.on('data', (c) => chunks.push(c));
      res.on('end', () => {
        const buf = Buffer.concat(chunks);
        let json = null;
        try { json = JSON.parse(buf.toString('utf8')); } catch { /* 不是 JSON */ }
        resolve({ status: res.statusCode, headers: res.headers, buf, json });
      });
    }).on('error', reject);
  });
}
fs.mkdirSync(path.join(work, 'public'), { recursive: true });
fs.writeFileSync(path.join(work, 'public', 'daughters.html'), '<!doctype html><title>她们俩</title>');
fs.writeFileSync(path.join(work, 'public', 'brain.html'), '<!doctype html><title>大脑</title>');
const dc = createDaughtersConsole({
  data, live: { serve() {}, stats: () => ({}) }, publicDir: path.join(work, 'public'), memoryPort: 1,
  isAuthed: (rq, url) => String(url.searchParams.get('token') ?? rq.headers['x-console-token'] ?? '') === TOKEN,
  fish: { hormonesEnabled: () => false, online: () => ({}), context: () => [], now: () => ({}) },
  sister: { port: 1, token: () => TOKEN, stateDir: path.join(work, 'sister-state'), configFile: path.join(work, 'none.json') }
});
const server = http.createServer(async (rq, rs) => {
  const url = new URL(rq.url, 'http://127.0.0.1');
  const sendJson = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(obj)); };
  if (!(await dc.handle({ req: rq, res: rs, url, sendJson, readBody: async () => ({}), headers: { 'Content-Security-Policy': "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'" } }))) sendJson({ ok: false, error: 'nope' }, 404);
});
const base = `http://127.0.0.1:${await listen(server)}`;

try {
  for (const p of ['/api/daughters/ear?who=fish', '/api/daughters/ear-image?name=a-fish.png']) {
    assert.equal((await get(base, p, { token: '' })).status, 403, `没带令牌：${p}`);
    assert.equal((await get(base, p, { token: 'wrong-token-wrong-token' })).status, 403, `令牌不对：${p}`);
  }
  const j = await get(base, '/api/daughters/ear?who=fish', { headerToken: true });
  assert.equal(j.status, 200); assert.equal(j.json.ok, true); assert.equal(j.json.list.length, 5);
  assert.equal((await get(base, '/api/daughters/ear?who=sister')).json.list.length, 1);
  assert.equal((await get(base, '/api/daughters/ear?who=nobody')).status, 400, 'who 要是 fish 或 sister');
  assert.equal((await get(base, '/api/daughters/nerve?who=fish')).status, 404, '没登记的器官 404');
  assert.equal((await get(base, '/api/daughters/__proto__?who=fish')).status, 404, '原型链上的名字不当器官');
  const meta = (await get(base, '/api/daughters/meta')).json;
  assert.deepEqual(meta.organs.find((o) => o.key === 'ear'), { key: 'ear', title: '耳朵' }, 'meta 里列出登记了的器官（2026-10-30 之后还有 vitals / nerves / bonds / sleep，各自的测试在 test-daughters-organs.mjs）');
  ok('路由：耳朵接口要令牌（头或 ?token=），who 校验，没登记的器官 404，meta 列出器官');

  const img = await get(base, '/api/daughters/ear-image?name=a-fish.png');
  assert.equal(img.status, 200); assert.equal(img.headers['content-type'], 'image/png'); assert.deepEqual(img.buf, PNG);
  assert.equal((await get(base, '/api/daughters/ear-image?name=gone.png')).status, 404, '文件被清理了 → 404');
  for (const bad of ['../secret.png', '..%2Fsecret.png', '..\\secret.png', '%2e%2e/secret.png', 'sub/a-fish.png', 'a-fish.png%00.png', 'not-png.txt', '../secret.txt', '', '/etc/passwd', 'C:\\Windows\\win.ini']) {
    const r = await get(base, `/api/daughters/ear-image?name=${bad}`);
    assert.ok(r.status === 404 && !r.buf.equals(PNG) && !r.buf.toString().includes('不该被读到'), `图片接口不能跳出图片目录：${bad}`);
  }
  assert.equal((await get(base, '/api/daughters/ear-image')).status, 404, '没给文件名');
  assert.equal(data.earImagePath('a-fish.png'), path.join(imageDir, 'a-fish.png'));
  assert.equal(data.earImagePath('../secret.png'), null);
  const pg = await get(base, '/daughters.html');
  assert.equal(pg.status, 200);
  assert.match(pg.headers['content-security-policy'], /img-src 'self' blob:/, '她们俩的页面放行 blob 图片（图片是带令牌头取来的）');
  assert.match(pg.headers['content-security-policy'], /script-src 'self' 'unsafe-inline'/, '脚本的策略不变');
  assert.doesNotMatch((await get(base, '/brain.html')).headers['content-security-policy'] || '', /blob:/, '别的页面不放宽');
  ok('图片接口：只读图片目录里的 png，路径穿越、非 png、被清理的都是 404；页面的内容安全策略只多放行 img blob');
} finally { await closeServer(server); }

// ④ 页面和源码
{
  const html = fs.readFileSync(path.join(ROOT, 'public', 'daughters.html'), 'utf8');
  assert.match(html, /ORGAN_VIEWS\s*=\s*\{[\s\S]*?ear:\s*\{/, '页面有器官登记表，耳朵是其中一项');
  assert.match(html, /\/api\/daughters\/ear-image\?name=[\s\S]{0,300}tokenHeaders\(\)/, '图片请求带令牌头，不把令牌放进地址');
  assert.match(html, /图已清理/); assert.match(html, /还没找到她说的/); assert.match(html, /她听完说了什么/); assert.match(html, /意外度/); assert.match(html, /紧张度/);
  assert.ok(!/innerHTML\s*=/.test(html.slice(html.indexOf('4b. 器官块'), html.indexOf('5. 运行情况'))), '耳朵这一块不拼 HTML，全用 textContent');
  const earSrc = fs.readFileSync(path.join(ROOT, 'src', 'daughters-ear.js'), 'utf8');
  assert.ok(!/writeFile|appendFile|rmSync|unlink|rename|mkdir/.test(earSrc), '耳朵模块只读，不写任何文件');
  assert.ok(!/from\s+['"]\.\/(bridge|score|auditory)\.js['"]/.test(earSrc), '耳朵模块不依赖桥接 / 读谱程序，单独能测');
  ok('页面和源码：器官登记表、图片请求带令牌头、不拼 HTML、模块只读');
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${passed} 组全部通过`);
