// 「人体总览页」（public/body.html，2026-10-30 老大）的测试：
//   ① 汇总接口 /api/daughters/summary 要令牌（头或 ?token=），who 校验；
//   ② 缺数据不报错：什么都没有也是 200，每一项说「还没有数据」，器官点灰掉；buildSummary 喂乱七八糟的输入也不抛错；
//   ③ 号码一律打码（心情的理由、体感句、此刻的会话名里的五位以上数字）；
//   ④ 剪影文件存在、是 PNG（带透明通道）、比例对；做剪影的脚本在；
//   ⑤ 静态路由：/body.html、/body/<图>.png 要令牌、CSP 放行 blob 图片、路径穿越和别的后缀拿不到；
//   ⑥ 器官点的颜色逻辑（心率快 → 偏红、不适高 → 闪、睡着 → 睡眠色、心情没数据不能算成「很差」）；
//   ⑦ 页面源码约束：不拼 HTML、不引外部库、手机宽度样式、导航三项、点位表里的器官都有数据、点进去的块和小节在 daughters.html 里真的存在、brain.html 认 ?who=。
// 全部用临时目录里造的假数据 + 127.0.0.1 随机端口；不碰活的桥接 / 姐姐 / DSH / 记忆服务 / config.json，不起浏览器。
import assert from 'node:assert/strict';
import fs from 'node:fs';
import http from 'node:http';
import os from 'node:os';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createBrains } from '../src/brains.js';
import { createDaughtersData } from '../src/daughters-data.js';
import { createDaughtersConsole, isDaughtersPage, isDaughtersPath } from '../src/daughters-console.js';
import { buildSummary, ORGANS_NOT_ON_PAGE_YET } from '../src/daughters-organs.js';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
let passed = 0;
const ok = (name) => { passed += 1; console.log('✅', name); };

const TOKEN = 'test-token-0123456789abcdef';
const NUM = '10200'; // 假号码，用来查打码
const T0 = Date.now();
const write = (file, data) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, typeof data === 'string' ? data : JSON.stringify(data)); };

const strings = (v, out = []) => {
  if (typeof v === 'string') out.push(v);
  else if (Array.isArray(v)) for (const x of v) strings(x, out);
  else if (v && typeof v === 'object') for (const [k, x] of Object.entries(v)) { out.push(k); strings(x, out); }

  return out;
};

const noRawNumber = (v, what) => assert.ok(strings(v).every((s) => !/\d{5,}/.test(s)), `${what}：字符串里不能留五位以上的数字`);

// ── 假数据：小鲸鱼有身体 / 心情 / 激素 / 神经 / 关系 / 听过的歌，姐姐什么都没有 ─────────────────
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'body-page-'));
const brains = createBrains(path.join(work, 'qq'));
const stateDir = path.join(work, 'state');
const sisterState = path.join(work, 'sister-state');
fs.mkdirSync(stateDir, { recursive: true });
fs.mkdirSync(sisterState, { recursive: true });
const moodFile = path.join(work, 'mood.json');

const bodySnap = {
  v: 1, who: 'fish', at: new Date(T0).toISOString(),
  now: {
    wave: { asleep: false, stage: 'beta', label: 'β 专注', stageMin: 25.4, bands: { delta: 0.05, theta: 0.1, alpha: 0.2, beta: 0.55, gamma: 0.1 }, can: { replay: false, dream: false, wander: false, focus: true, interrupt: false } },
    heart: { bpm: 104, arousal: 0.72, hrvMs: 40, chronic: 0.3, recoveryMin: 12 },
    load: { load: 0.72, bp: { sys: 132, dia: 86 }, trend: { perDay: 0.05, label: 'rising' }, days: 5 },
    energy: { energy: 0.12, idleMin: 2, tired: true },
    sick: { discomfort: 0.62, inflame: 0.4, phase: 'sick', causes: [{ key: 'tool', label: '工具老出错', level: 0.5 }], netDown: false }
  },
  recent: {}
};
write(path.join(stateDir, 'body-fish.json'), bodySnap);
write(path.join(stateDir, 'body-fish.jsonl'), `${JSON.stringify({ at: new Date(T0).toISOString(), felt: { wave: '脑子绷得紧紧的。', heart: `心跳咚咚的，像${NUM}号窗口一直在响。`, load: '', energy: '', sick: '' } })}\n`);
write(path.join(stateDir, 'hormones-fish.jsonl'), `${JSON.stringify({ at: new Date(T0).toISOString(), asleep: false, lv: { stress: 0.8, sleepy: 0.2 }, felt: '有点紧张', would: [] })}\n`);
write(path.join(stateDir, 'nerves-fish.json'), { v: 1, who: 'fish', t: T0, asleep: false, at: new Date(T0).toISOString(), nodes: { amygdala: { a: 0.8, g: 1, inh: 0 } }, mods: { cortisol: 0.7, dopamine: 0.3 }, pulses: [], learned: [], inFlight: [] });
write(path.join(stateDir, 'nerves-topology-fish.json'), { nodes: [{ id: 'amygdala', label: '杏仁核（一紧）', group: '边缘', base: 0.1, xy: [50, 50] }], modulators: [] });
write(path.join(stateDir, 'mind-fish.json'), {
  v: 1, who: 'fish', updatedAt: new Date(T0).toISOString(),
  bonds: { count: 2, people: [{ id: 'abcdefghij', name: '老大', kind: 'family', closeness: 0.9, trust: 0.8, hurt: 0, count: 100, felt: '' }] },
  contagion: { groups: [] }, wander: {}, practice: { best: '读谱', skills: [{ skill: 'score', label: '读谱', level: 0.7 }] }, felt: {}
});
write(path.join(stateDir, 'heard-music.jsonl'), `${JSON.stringify({ at: new Date(T0 - 3600e3).toISOString(), who: 'fish', source: 'bili', title: '测试曲', features: {}, facts: [], ear: '' })}\n`);
write(moodFile, { mood: 38, dims: { worry: 5 }, updatedAt: T0, lastReason: `被问住了好几次，群${NUM}里一直在催`, timeline: [] });

const data = createDaughtersData({ brains, stateDir, sisterStateDir: sisterState, skewMs: () => 0, feiyuMoodFile: moodFile, memoryPort: 1, douyinCdpPort: 1 });
const CSP = "default-src 'self'; script-src 'self' 'unsafe-inline'; style-src 'self' 'unsafe-inline'";
const dc = createDaughtersConsole({
  data, live: { serve() {}, stats: () => ({}) }, publicDir: path.join(ROOT, 'public'), memoryPort: 1,
  isAuthed: (rq, url) => String(url.searchParams.get('token') ?? rq.headers['x-console-token'] ?? '') === TOKEN,
  fish: { hormonesEnabled: () => true, online: () => ({}), context: () => [], now: () => ({ awake: true, current: { label: `群${NUM}`, busy: true, busyReason: '正在回话' } }) },
  sister: { port: 1, token: () => TOKEN, stateDir: sisterState, configFile: path.join(work, 'none.json') }
});
const server = http.createServer(async (rq, rs) => {
  const url = new URL(rq.url, 'http://127.0.0.1');
  const sendJson = (obj, status = 200) => { rs.writeHead(status, { 'content-type': 'application/json; charset=utf-8' }); rs.end(JSON.stringify(obj)); };

  if (!(await dc.handle({ req: rq, res: rs, url, sendJson, readBody: async () => ({}), headers: { 'Content-Security-Policy': CSP } }))) sendJson({ ok: false, error: 'nope' }, 404);
});
const listen = (s) => new Promise((resolve) => s.listen(0, '127.0.0.1', () => resolve(s.address().port)));
const closeServer = (s) => new Promise((resolve) => { s.closeAllConnections?.(); s.close(() => resolve()); });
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

const base = `http://127.0.0.1:${await listen(server)}`;

try {
  // ① 令牌和 who 校验
  {
    const p = '/api/daughters/summary?who=fish';
    assert.equal((await get(base, p, { token: '' })).status, 403, '没带令牌');
    assert.equal((await get(base, p, { token: 'wrong-token-wrong-token' })).status, 403, '令牌不对');
    const viaHeader = await get(base, p, { headerToken: true });
    assert.equal(viaHeader.status, 200, '头里带令牌');
    assert.equal(viaHeader.json.ok, true);
    assert.equal((await get(base, p)).status, 200, '?token= 也行');
    assert.equal((await get(base, '/api/daughters/summary?who=nobody')).status, 400, 'who 校验');
    assert.equal((await get(base, '/api/daughters/summary')).status, 400, '没给 who');
    assert.equal((await get(base, '/api/daughters/summary?who=fish', { token: '' })).json.ok, false, '没令牌的返回里没有数据');
    assert.ok(isDaughtersPath('/body.html') && isDaughtersPath('/body/fish-silhouette.png') && isDaughtersPage('/body.html'), '桥接的令牌闸门认得 body 页和剪影图（没令牌回 403 / 令牌小页）');
    assert.ok(!isDaughtersPage('/body/fish-silhouette.png'), '剪影图不算页面（没令牌给 JSON 的 403，不是令牌小页）');
    ok('汇总接口要令牌（头或 ?token=），who 校验，body 页和剪影也在令牌闸门里');
  }

  // ② 数据都有的时候
  {
    const s = (await get(base, '/api/daughters/summary?who=fish')).json;
    assert.deepEqual([s.ok, s.who], [true, 'fish']);
    assert.equal(s.state.label, '醒着'); assert.equal(s.state.busy, true);
    assert.equal(s.mood.score, 38); assert.ok(s.mood.reason.includes('被问住'));
    assert.equal(s.stress.level, 0.8); assert.equal(s.stress.cortisol, 0.7, '压力 = 激素里的压力，皮质醇取神经里的调质');
    assert.equal(s.heart.bpm, 104); assert.equal(s.wave.label, 'β 专注');
    assert.equal(s.energy.value, 0.12); assert.equal(s.sick.value, 0.62); assert.equal(s.load.value, 0.72); assert.deepEqual(s.load.bp, { sys: 132, dia: 86 });

    for (const k of ['brain', 'ear', 'heart', 'wave', 'adrenal', 'forehead', 'sick', 'mood', 'hormone', 'nerves', 'bonds', 'practice', 'sleep']) assert.equal(s.organs[k].ok, true, `${k} 有数据`);

    assert.equal(s.organs.ear.note.includes('测试曲'), true);
    ok('数据齐的时候：心情 / 压力（含皮质醇）/ 心率 / 脑电波 / 精力 / 不适 / 长期负荷 / 醒着睡着 / 此刻，每个器官点都有数据');
  }

  // ③ 缺数据不报错（姐姐什么文件都没有）
  {
    const r = await get(base, '/api/daughters/summary?who=sister');
    assert.equal(r.status, 200, '缺数据是 200 不是报错');
    const s = r.json;
    assert.equal(s.ok, true);

    for (const k of ['mood', 'stress', 'heart', 'wave', 'energy', 'sick', 'load']) { assert.equal(s[k].ok, false, `${k}：没数据`); assert.ok(s[k].reason, `${k}：有原因`); }

    for (const [k, o] of Object.entries(s.organs)) {
      if (k === 'brain') { assert.equal(o.ok, true, '大脑点永远能点（记忆图谱不靠身体快照）'); continue; }

      assert.equal(o.ok, false, `${k} 灰掉`); assert.equal(o.tone, 'none'); assert.match(o.note, /还没有/, `${k}：悬停写「还没有数据」一类的话`);
    }

    assert.equal(s.state.live, false, '姐姐进程没回应');

    // 乱七八糟的输入也不抛错
    for (const bad of [undefined, null, {}, { who: 'fish' }, { who: 'fish', now: 'x', mood: 5, vitals: { ok: true }, nerves: { ok: true, top: 'x' }, bonds: { ok: true, people: 'x', skills: 3 }, ear: { ok: true, total: 'x' } },
      { who: 'fish', vitals: { ok: true, heart: {}, wave: {}, energy: {}, sick: {}, load: {}, felt: {} } }, { who: 'fish', mood: { ok: true, score: null } }]) {
      let out;

      assert.doesNotThrow(() => { out = buildSummary(bad ?? undefined); }, `喂 ${JSON.stringify(bad)} 不抛错`);
      assert.equal(out.ok, true);
    }

    assert.equal(buildSummary({ who: 'fish', mood: { ok: true, score: null } }).organs.mood.ok, false, '心情分数读不出来不能当 0 分算成「很差」');
    ok('缺数据：姐姐什么文件都没有也是 200，每一项「还没有数据」、器官点灰掉（大脑除外）；buildSummary 喂空的 / 乱的输入都不抛错');
  }

  // ④ 号码打码
  {
    for (const who of ['fish', 'sister', 'sanmei']) noRawNumber((await get(base, `/api/daughters/summary?who=${who}`)).json, `汇总（${who}）`);

    const s = (await get(base, '/api/daughters/summary?who=fish')).json;
    assert.ok(s.state.doing.includes('••••••0671'), '此刻的会话名里的号码打码，只留末四位');
    assert.ok(s.mood.reason.includes('••••••0671'), '心情的理由里的号码打码');
    assert.ok(s.organs.heart.note.includes('••••••0671') && s.heart.felt.includes('••••••0671'), '体感句里的号码打码');
    assert.ok(!JSON.stringify(buildSummary({ who: 'fish', mood: { ok: true, score: 50, word: `x${NUM}`, reason: `y${NUM}` } })).includes(NUM), '直接调 buildSummary 也打码');
    ok('号码打码：心情理由、体感句、此刻的会话名里五位以上的数字只留末四位');
  }

  // ⑤ 静态路由
  {
    const page = await get(base, '/body.html', { headerToken: true });
    assert.equal(page.status, 200); assert.match(page.headers['content-type'], /text\/html/); assert.ok(page.buf.toString('utf8').includes('人体'));
    assert.match(page.headers['content-security-policy'] || '', /img-src 'self' blob:/, '人体页的 CSP 放行 blob 图片（剪影图带令牌头取来再用 blob 地址）');
    assert.match((await get(base, '/daughters.html')).headers['content-security-policy'] || '', /blob:/, '长页面原来就放行');
    assert.doesNotMatch((await get(base, '/brain.html')).headers['content-security-policy'] || '', /blob:/, '别的页面不放宽');
    assert.equal((await get(base, '/body.html', { token: '' })).status, 403, '页面要令牌');

    for (const who of ['fish', 'sister', 'sanmei']) {
      const img = await get(base, `/body/${who}-silhouette.png`, { headerToken: true });
      assert.equal(img.status, 200, `${who} 剪影能取到`); assert.equal(img.headers['content-type'], 'image/png');
      assert.equal(img.buf.length, fs.statSync(path.join(ROOT, 'public', 'body', `${who}-silhouette.png`)).size);
      assert.equal((await get(base, `/body/${who}-silhouette.png`, { token: '' })).status, 403, `${who} 剪影要令牌`);
    }

    for (const bad of ['/body/nope.png', '/body/fish-silhouette.html', '/body/sub/fish-silhouette.png', '/body/.hidden.png', '/body/', '/body/..%2Fdaughters.html', '/body/%2e%2e/%2e%2e/config.json', '/body/fish-silhouette.png%00.png']) {
      const r = await get(base, bad);
      assert.ok([400, 403, 404].includes(r.status) && r.headers['content-type'] !== 'image/png', `${bad} 拿不到（${r.status}）`);
    }

    assert.equal((await get(base, '/api/daughters/meta')).json.links.body, '/body.html', 'meta 里有人体页的入口');
    ok('静态路由：/body.html 和 /body/<图>.png 要令牌，CSP 只给人体页和长页面放行 blob 图片，路径穿越 / 别的后缀 / 子目录拿不到');
  }
} finally { await closeServer(server); }

// ⑥ 颜色逻辑
{
  const full = (over = {}) => ({
    ok: true, asleep: false, updatedAt: T0, stale: false,
    heart: { bpm: 70, arousal: 0.2 }, wave: { stage: 'alpha', label: 'α 放松', stageMin: 5 }, energy: { energy: 0.7, tired: false },
    sick: { discomfort: 0.05, phase: 'well', causes: [] }, load: { load: 0.2, bp: { sys: 110, dia: 70 }, trend: { label: 'steady' } }, felt: {}, ...over
  });
  const o = (vitals, extra = {}) => buildSummary({ who: 'fish', vitals, ...extra }).organs;

  assert.equal(o(full()).heart.tone, 'ok');
  assert.equal(o(full({ heart: { bpm: 90, arousal: 0.5 } })).heart.tone, 'warn');
  assert.equal(o(full({ heart: { bpm: 110, arousal: 0.9 } })).heart.tone, 'hot', '心率高偏红');
  assert.equal(o(full({ sick: { discomfort: 0.3, phase: 'onset', causes: [] } })).sick.tone, 'warn');
  const hotSick = o(full({ sick: { discomfort: 0.7, phase: 'sick', causes: [] } })).sick;
  assert.deepEqual([hotSick.tone, hotSick.pulse], ['hot', true], '不适高闪一下');
  assert.notEqual(o(full()).sick.pulse, true);
  assert.equal(o(full({ asleep: true })).sleep.tone, 'sleep'); assert.equal(o(full({ asleep: true })).wave.tone, 'sleep', '睡着是睡眠色');
  assert.equal(o(full({ load: { load: 0.8, bp: null, trend: {} } })).adrenal.tone, 'hot', '长期负荷高偏红');
  assert.equal(o(full({ energy: { energy: 0.1, tired: true } })).forehead.tone, 'hot', '精力很低偏红');
  assert.equal(o(full({ energy: { energy: 0.25, tired: true } })).forehead.tone, 'warn');
  assert.equal(buildSummary({ who: 'fish', mood: { ok: true, score: 80, word: '开心' } }).organs.mood.tone, 'warm');
  assert.equal(buildSummary({ who: 'fish', mood: { ok: true, score: 20, word: '低落' } }).organs.mood.tone, 'hot');
  assert.equal(buildSummary({ who: 'fish', hormones: { ok: true, now: { stress: 0.9 } } }).organs.hormone.tone, 'hot', '压力高偏红');
  assert.equal(buildSummary({ who: 'fish', now: { ok: true, awake: false, sleep: { until: 123 } } }).state.label, '睡着');
  assert.equal(buildSummary({ who: 'fish', vitals: full({ asleep: true }) }).state.label, '睡着', '没有「此刻」时用身体快照判断睡着还是醒着');
  const lvls = Object.values(buildSummary({ who: 'fish', vitals: full(), hormones: { ok: true, now: { stress: 3 } } }).organs).map((x) => x.level).filter((x) => x !== null);
  assert.ok(lvls.every((x) => x >= 0 && x <= 1), 'level 都在 0～1 里（超出的收回来）');
  ok('颜色逻辑：心率 / 负荷 / 精力 / 压力 / 心情偏红偏暖，不适高会闪，睡着是睡眠色，level 收在 0～1');

  // 2026-11-05 身体核心九个系统 + 舌头 + 听语音也算进汇总
  const coreNow = (sys = {}, over = {}) => ({ ok: true, now: { glucose: 5.2, hr: 70, temp: { core: 36.9 }, sleep: { asleep: false }, ...over,
    systems: { digestion: { hunger: 0.2, stomachMl: 100 }, urinary: { urge: 0.2, thirst: 0.1, deficitMl: 0 }, respiration: { rate: 14, spo2: 98, air: 1 }, circulation: { hr: 70, sys: 110, dia: 70, core: 36.9, hand: 33 },
      skin: { cold: 0, hot: 0, warmTouch: 0 }, immune: { phase: '没事', reserve: 0.9 }, reproductive: { day: 8, len: 28, cramps: 0, pms: 0 }, musculo: { fatigue: 0.1, soreness: 0 }, endocrine: { adrenal: { cortisol: 0.4 }, pineal: { sleepy: 0.2 } }, ...sys } } });
  const co = (core, extra = {}) => buildSummary({ who: 'fish', core, ...extra }).organs;
  const NEW = ['core', 'digestion', 'urinary', 'respiration', 'circulation', 'skin', 'immune', 'reproductive', 'musculo', 'endocrine', 'tongue', 'voice'];
  assert.deepEqual(NEW.map((k) => co(undefined)[k].tone), NEW.map(() => 'none'), '没数据才灰');
  const calm = co(coreNow());
  assert.ok(NEW.slice(0, 10).every((k) => calm[k].ok && calm[k].tone === 'ok'), '平常都是 ok');
  assert.ok(NEW.slice(1, 10).every((k) => co(coreNow({}, { sleep: { asleep: true } }))[k].tone === 'sleep'), '睡着又没事是睡眠色');
  assert.equal(co(coreNow({ circulation: { core: 38.4, hr: 90, sys: 110 } })).circulation.tone, 'hot', '发烧偏红');
  assert.equal(co(coreNow({ respiration: { rate: 22, spo2: 90, air: 0.2, breathless: true } })).respiration.tone, 'hot', '血氧低偏红');
  assert.equal(co(coreNow({ digestion: { hunger: 0.8 } })).digestion.tone, 'warn', '很饿要注意');
  assert.equal(co(coreNow({}, { glucose: 3.5 })).digestion.tone, 'hot', '低血糖偏红');
  const sickSys = co(coreNow({ immune: { phase: '病着', inflammation: 0.6, fever: 1.2, reserve: 0.4 } }));
  assert.deepEqual([sickSys.immune.tone, sickSys.immune.pulse, sickSys.core.tone], ['hot', true, 'hot'], '病着闪一下，核心总点跟着最差的那个');
  assert.equal(co(coreNow({ skin: { cold: 0, hot: 0, warmTouch: 0.6 } })).skin.tone, 'warm', '被抱着偏暖');
  assert.equal(co(coreNow({ musculo: { fatigue: 0.2, soreness: 0.7 } })).musculo.tone, 'hot', '很酸偏红');
  assert.equal(co(coreNow({ skin: undefined })).skin.tone, 'none', '缺哪个系统哪个灰');
  const sense = co(undefined, { tongue: { ok: true, recent: [{ what: '米饭', unknown: [] }] }, voice: { ok: true, list: [{ seconds: 5, error: '没听清' }] } });
  assert.deepEqual([sense.tongue.tone, sense.voice.tone], ['ok', 'warn'], '舌头有记录就亮，语音没听成标注意');
  assert.equal(co(undefined, { tongue: { ok: true, recent: [] } }).tongue.ok, false);
  ok('新器官进汇总：身体核心九个系统、核心总点、舌头、听语音按真实状态变色，没数据才灰');
}

// ⑦ 剪影文件
{
  const pngInfo = (file) => {
    const b = fs.readFileSync(file);
    assert.equal(b.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${path.basename(file)} 是 PNG`);
    assert.equal(b.subarray(12, 16).toString('latin1'), 'IHDR');

    return { w: b.readUInt32BE(16), h: b.readUInt32BE(20), bitDepth: b[24], colorType: b[25], size: b.length };
  };

  for (const who of ['fish', 'sister', 'sanmei']) {
    const f = path.join(ROOT, 'public', 'body', `${who}-silhouette.png`);
    assert.ok(fs.existsSync(f), `${who} 剪影存在`);
    const i = pngInfo(f);
    assert.equal(i.colorType, 6, '带透明通道的 RGBA（背景透明）'); assert.equal(i.bitDepth, 8);
    assert.ok(i.h >= 600 && i.h / i.w > 1.4 && i.h / i.w < 3, `${who} 是竖的全身像（${i.w}x${i.h}）`);
    assert.ok(i.size > 20_000 && i.size < 2_000_000, '大小合理（不是空图，也不会把页面拖慢）');
  }

  const script = fs.readFileSync(path.join(ROOT, 'scripts', 'make-silhouettes.py'), 'utf8');
  assert.ok(/from PIL import/.test(script) && /import numpy/.test(script) && !/import (cv2|scipy|skimage)/.test(script), '只用 Pillow + numpy');
  assert.ok(/fish-silhouette|-silhouette\.png/.test(script) && script.includes('SOURCES'), '脚本里有设定图来源表，换设定图能重跑');
  ok('剪影：两张 PNG 都在、带透明通道、竖的全身比例；生成脚本在、只用 Pillow + numpy');
}

function ORGAN_KEYS_OK(all, k) { return new RegExp(`^  ${k}: \{title:`, 'm').test(all); }

// ⑧ 页面和源码
{
  const body = fs.readFileSync(path.join(ROOT, 'public', 'body.html'), 'utf8');
  const all = fs.readFileSync(path.join(ROOT, 'public', 'daughters.html'), 'utf8');
  const brain = fs.readFileSync(path.join(ROOT, 'public', 'brain.html'), 'utf8');
  const script = body.slice(body.indexOf('<script>'));

  assert.ok(!/innerHTML|outerHTML|insertAdjacentHTML|document\.write/.test(script), '人体页不拼 HTML，全用 textContent / createElement');
  assert.ok(!/<script[^>]+src=|<link[^>]+href=["']https?:|https?:\/\/(?!www\.w3\.org|houchao\.example\.com\/)/.test(body), '不引外部库、不连外网'); // 候潮按钮（nav.js，2026-12-01）是点了才去的链接，不算连外网
  assert.match(body, /name="viewport"/); assert.match(body, /@media \(max-width:640px\)/, '手机宽度单独的样式（上下排）');
  assert.match(body, /:root\[data-theme="dark"\]/, '深色主题变量'); assert.match(body, /prefers-reduced-motion/, '减少动效时不闪不跳');
  assert.match(body, /<a href="\/body\.html" aria-current="page">人体<\/a><a href="\/daughters\.html"[^>]*>全部区块<\/a><a href="\/brain\.html"[^>]*>大脑<\/a>/, '顶部导航：人体｜全部区块｜大脑');
  assert.match(all, /<a href="\/body\.html"[^>]*>人体<\/a><a href="\/daughters\.html"[^>]*aria-current="page">全部区块<\/a><a href="\/brain\.html"[^>]*>大脑<\/a>/, '长页面的导航也是这三项');
  assert.ok(all.includes('href="/body.html">← 人体'), '长页面单看一块时顶上有「← 人体」');
  assert.match(brain, /href="\/body\.html"[^>]*>← 人体/, '大脑页能回人体'); assert.match(brain, /qs\.get\('who'\)/, '大脑页认 ?who=');
  assert.ok(body.includes('summary?who='), '页面用汇总接口'); assert.match(body, /30000/, '每 30 秒刷新一次');
  assert.ok(!/(^|[^-])(console\.(log|debug))/.test(script), '不留调试输出');

  // 点位表里的东西都对得上
  const organsSrc = body.slice(body.indexOf('const ORGANS = ['), body.indexOf('const hrefOf'));
  const entries = [...organsSrc.matchAll(/\{key: '(\w+)'[^\n]*\}/g)].map((m) => ({ key: m[1], line: m[0], view: /view: '(\w+)'/.exec(m[0])?.[1], sec: /sec: '(\w+)'/.exec(m[0])?.[1], brain: /brain: true/.test(m[0]) }));
  // 2026-11-05 眼睛、声带：后端先做好，人体页的点等前端卡片加了再对（ORGANS_NOT_ON_PAGE_YET 列着的跳过）
  const summaryKeys = Object.keys(buildSummary({ who: 'fish' }).organs).filter((k) => !ORGANS_NOT_ON_PAGE_YET.includes(k));
  const rowIds = new Set([...all.matchAll(/mkRow\('row-(\w+)'/g)].map((m) => m[1]));

  for (const k of Object.keys({ ear: 1, vitals: 1, nerves: 1, bonds: 1, sleep: 1 })) rowIds.add(k); // 器官块的行是循环里按 ORGAN_VIEWS 建的

  assert.ok(entries.length >= 12, `点位表里至少 12 个器官（现在 ${entries.length}）`);

  for (const e of entries) {
    assert.match(e.line, /pos: \{fish: \[\d+, \d+\], sister: \[\d+, \d+\], sanmei: \[\d+, \d+\]\}/, `${e.key} 三个人都有点位`);

    if (e.brain) continue;

    assert.ok(rowIds.has(e.view), `${e.key} 点进去的块 ${e.view} 在 daughters.html 里存在`);

    if (e.sec) assert.ok(all.includes(`'data-sec': '${e.sec}'`), `${e.key} 的小节 ${e.sec} 在 daughters.html 里有 data-sec`);
  }

  // 2026-11-05：身体类的块归到人体页签——额外入口（ORGANS_MORE）都指向 daughters.html 里存在的块，长页面里把它们藏起来
  const moreSrc = body.slice(body.indexOf('const ORGANS_MORE = ['), body.indexOf('const ORGANS_ALL'));
  const more = [...moreSrc.matchAll(/\{key: '(\w+)'[^\n]*\}/g)].map((m) => ({ key: m[1], view: /view: '(\w+)'/.exec(m[0])?.[1], sec: /sec: '([\w-]+)'/.exec(m[0])?.[1], line: m[0] }));
  assert.ok(more.length >= 11, '额外入口：舌头、听语音、身体核心各系统');
  assert.deepEqual([...entries, ...more].map((e) => e.key).sort(), [...summaryKeys].sort(), '两张点位表合起来和汇总接口给的器官一一对上（2026-11-05 新器官也进了汇总，不再全灰）');
  for (const e of more) {
    assert.match(e.line, /pos: \{fish: \[\d+, \d+\], sister: \[\d+, \d+\], sanmei: \[\d+, \d+\]\}/, `${e.key} 三个人都有点位`);
    assert.ok(['tongue', 'voice', 'core', 'eyes', 'larynx', 'nose', 'hippocampus'].includes(e.view) && ORGAN_KEYS_OK(all, e.view), `${e.key} 点进去的块 ${e.view} 在 daughters.html 里存在`);
    if (e.sec) assert.ok(/^core-(digestion|circulation|respiration|urinary|endocrine|reproductive|skin|musculo|immune)$/.test(e.sec) && all.includes("'data-sec': 'core-' + id"), `${e.key} 的小节 ${e.sec} 对得上身体核心的系统卡`);
  }
  assert.match(all, /body:not\(\.view-one\) \.row\.organ-only\{display:none\}/, '全部区块里藏着归到人体页签的块');
  assert.match(all, /BODY_TAB_KEYS = \['ear', 'voice', 'tongue', 'eyes', 'larynx', 'nose', 'hippocampus', 'vitals', 'core', 'nerves', 'sleep'\]/, '归到人体页签的块：耳朵 听语音 舌头 眼睛 声带 鼻子 海马体 身体 身体核心 神经 睡眠和梦');
  assert.ok(all.includes("R.body.row.classList.add('organ-only')") && !all.includes('<a href="#row-body">'), '身体和心情（心情、激素）也归到人体页：DOM 保留、长页面藏起来、跳转条里没有');
  // 器官详情区（2026-11-05 老大：直接列在下面，不用一个个点进去）
  assert.ok(body.includes("class: 'details'") && body.includes('id="detBtn"') && body.includes('收起详情') && body.includes('展开详情'), '每个人下面有器官详情区，顶栏有收起 / 展开开关');
  assert.ok(body.includes('body-details') && /try \{ localStorage\.setItem/.test(body) && /try \{ return localStorage\.getItem/.test(body), '开关记在 localStorage，读写有 try/catch');
  for (const k of ['vitals', 'body', 'causes', 'core', 'nerves', 'bonds', 'sleep', 'ear', 'tongue', 'voice']) assert.ok(body.includes("'" + k + "'"), '详情区用现有接口 ' + k);
  assert.ok(body.includes('/api/daughters/${k}?who=${who}') && body.includes('DET_KINDS.slice(i, i + 3)'), '详情接口分批拉，每批最多 3 个');
  for (const key of ['mood', 'hormone', 'sleep', 'tongue', 'voice', 'core', 'digestion', 'musculo', 'eyes', 'larynx', 'nose', 'hippocampus']) assert.ok(new RegExp('^  ' + key + ': \\[', 'm').test(body), '详情区有 ' + key + ' 这一块');
  // 2026-11-05 眼睛、声带、鼻子：点在脸上和喉咙，卡的数据走各自的接口；脸上挤，每个点跟别的点隔开（缩到页面上不叠在一起）
  for (const key of ['eyes', 'larynx', 'nose', 'hippocampus']) { // 2026-11-06 海马体：点在头里，卡走 /api/daughters/hippocampus
    assert.ok(more.some((e) => e.key === key && e.view === key), `${key} 有点、点进去是自己那块`);
    assert.ok(new RegExp(`const DET_KINDS = \\[[^\\]]*'${key}'`).test(body), `${key} 的卡会去拉 /api/daughters/${key}`);
    assert.ok(new RegExp(`^const BODY_TAB_KEYS = \\[[^\\]]*'${key}'`, 'm').test(all), `${key} 在完整页里归到人体页签`);
  }
  for (const who of ['fish', 'sister', 'sanmei']) {
    const pts = [...entries, ...more].map((e) => ({ key: e.key, p: JSON.parse(new RegExp(`${who}: (\\[\\d+, \\d+\\])`).exec(e.line)[1]) }));
    for (const key of ['eyes', 'larynx', 'nose', 'hippocampus']) {
      const me = pts.find((x) => x.key === key);
      for (const o of pts) if (o.key !== key) assert.ok(Math.hypot(me.p[0] - o.p[0], me.p[1] - o.p[1]) >= 34, `${who} 的 ${key} 跟 ${o.key} 隔得开`);
    }
  }
  // 2026-11-06：完整页按 ?view= 认块，名字长短有限制（hippocampus 11 个字母，原来只收 10 个，点「完整页 →」打开的是全部区块）
  const viewRe = new RegExp(/const VIEW = \/(\^\[a-z\]\{\d+,\d+\}\$)\//.exec(all)[1]);
  for (const e of [...entries, ...more]) if (e.view) assert.ok(viewRe.test(e.view), `${e.key} 的完整页 view=${e.view} 过得了 daughters.html 认块的规则`);
  // 2026-11-06 海马体：完整页四节（记 / 想起 / 睡觉整理 / 存），人体页的卡和完整页都会说出「记忆服务没开」
  assert.ok(/function renderHippocampus\(/.test(all) && /hippocampus: \{title: '海马体[^\n]*render: renderHippocampus\}/.test(all), '完整页有海马体那一块');
  for (const t of ["text: '记'", "text: '想起'", "text: '睡觉整理'", "text: '存'"]) assert.ok(all.includes(t), `海马体完整页有「${t}」一节`);
  assert.ok(all.includes('记忆服务没开，她这会儿想不起事') && body.includes('记忆服务没开，她这会儿想不起事'), '服务断了两页都说出来，不悄悄空着');
  assert.ok(all.includes('if (BODY_TAB_KEYS.includes(k)) continue;'), '跳转条里不放这些块');
  // 2026-11-05 老大：点器官在本页滚到那个人的那张卡并亮一下；右侧小目录（回到顶部、拉到最底、滚动高亮、窄屏收成按钮）；卡上「完整页 →」照旧去完整页
  assert.ok(/class: 'dot t-none'[^\n]*href: `#\$\{cardId\(who, o\.key\)\}`[^\n]*onclick: \(e\) => goCard\(who, o\.key, e\)/.test(body), '人形图上的点：本页滚到卡，不跳全部区块');
  assert.ok(/chips\[o\.key\] = h\('a', \{class: 't-none', href: `#\$\{cardId\(who, o\.key\)\}`, onclick: \(e\) => goCard\(who, o\.key, e\)\}/.test(body), '器官一览：本页滚到卡');
  assert.ok(body.includes("h('a', {href: hrefOf(o, who), text: '完整页 →'})"), '卡右上角「完整页 →」照旧去完整页');
  // 2026-11-05 老大：「完整页 →」是这个器官的详细状态页（只显示那一块 + 原因），顶上只有一个「← 返回身体」
  // 2026-11-11 老大：「完整页 →」改去器官自己的详情页 organ.html（大脑还是 brain.html）；全部区块页的 ?view=&from=body 留着兼容旧书签
  assert.ok(body.includes('const hrefOf = (o, who) => (o.brain ? `/brain.html?who=${who}` : `/organ.html?who=${who}&organ=${o.key}`);'), '完整页去器官详情页 organ.html');
  assert.ok(all.includes("const FROM_BODY = QS.get('from') === 'body';") && all.includes("(VIEW && FROM_BODY ? ' from-body' : '')"), '长页面认 from=body');
  assert.ok(all.includes('body.from-body .bar,body.from-body #viewName,body.from-body #showAll{display:none !important}'), '详细状态页顶上不放全站顶栏、看谁切换、「显示全部区块」');
  assert.ok(all.includes("$('#backBody').textContent = '← 返回身体'") && all.includes('id="backBody"'), '顶上只留「← 返回身体」');
  assert.ok(/const WHY_VIEWS = \['body', 'vitals', 'core', 'nerves'\]/.test(all) && all.includes("document.getElementById('row-causes').classList.add('is-target')"), '身体类的详细页下面接「为什么」（原因记录）');
  assert.ok(body.includes("'data-organ': o.key, id: cardId(who, o.key)") && body.includes('return `card-${who}-${key}`'), '每张卡有按人区分的 id（并排时滚到对应那一边）');
  assert.ok(/function goCard[\s\S]{0,200}if \(!detOn\(\)\) setDetails\(true\)/.test(body) && body.includes("classList.add('flash')") && /@keyframes cardFlash/.test(body), '详情收起着先展开；卡亮一下');
  assert.ok(body.includes('scroll-margin-top:calc(var(--site-bar-h') , '滚过去不被顶栏挡住');
  assert.ok(body.includes("text: '↑ 回到顶部'") && body.includes("text: '↓ 拉到最底'"), '小目录最上「回到顶部」、最下「拉到最底」');
  assert.ok(body.includes('new IntersectionObserver') && body.includes("a.classList.toggle('on'"), '滚动时当前看到的那项高亮');
  assert.ok(body.includes("class: 'toc-tabs'") && body.includes('body.mode-fish .toc-tabs,body.mode-sister .toc-tabs,body.mode-sanmei .toc-tabs{display:none}'), '并排时目录能切小鲸鱼 / 姐姐 / 白珑，只看一位时跟着那一位');
  assert.match(body, /@media \(max-width:1399px\)\{\.toc\{display:none[^}]*\}\.toc\.open\{display:flex\}\.toc-fab\{display:block\}\}/, '窄屏收成一个「目录」按钮');
  assert.ok(body.includes('.dcard.flash{animation:none}') || body.includes('.zzz,.dcard.flash{animation:none}'), '减少动效时卡不闪');

  const need = { 大脑: 'brain', 耳朵: 'ear', 心脏: 'heart', 脑电波: 'wave', 肾上腺: 'adrenal', 精力: 'forehead', 心情: 'mood', 激素: 'hormone', 神经通路: 'nerves', 亲近度: 'bonds', 睡眠: 'sleep', 生病: 'sick', 熟能生巧: 'practice' };

  for (const [name, key] of Object.entries(need)) assert.ok(entries.some((e) => e.key === key && e.line.includes(name)), `点位表里有「${name}」`);

  // 点位都落在图里
  const IMG = { fish: { w: 411, h: 900 }, sister: { w: 506, h: 900 }, sanmei: { w: 625, h: 900 } }; // 2026-12-16 白珑

  for (const e of entries) {
    for (const who of ['fish', 'sister', 'sanmei']) {
      const m = new RegExp(String.raw`${who}: \[(\d+), (\d+)\]`).exec(e.line);
      assert.ok(+m[1] > 0 && +m[1] < IMG[who].w && +m[2] > 0 && +m[2] < IMG[who].h, `${e.key} 在 ${who} 的图里面`);
    }
  }

  // 图的实际尺寸要跟页面里写的 IMG 一致
  for (const who of ['fish', 'sister', 'sanmei']) {
    const b = fs.readFileSync(path.join(ROOT, 'public', 'body', `${who}-silhouette.png`));
    assert.deepEqual([b.readUInt32BE(16), b.readUInt32BE(20)], [IMG[who].w, IMG[who].h], `${who} 剪影尺寸跟 body.html 里的 IMG 一致（重做剪影后要对一下点位）`);
    assert.ok(body.includes(`${who}: {w: ${IMG[who].w}, h: ${IMG[who].h}}`));
  }

  // 长页面的「只看一块」
  assert.match(all, /QS\.get\('view'\)/); assert.match(all, /QS\.get\('who'\)/); assert.match(all, /body\.view-one \.row\.is-target/);
  ok('页面和源码：不拼 HTML、不引外部库、手机宽度和深色、导航三项、点位表跟汇总接口对得上、点进去的块和小节真的存在、点位都在图里、剪影尺寸对得上、长页面能只看一块');
}

fs.rmSync(work, { recursive: true, force: true });
console.log(`\n${passed} 组全部通过`);
